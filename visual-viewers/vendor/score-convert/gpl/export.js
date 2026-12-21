// SPDX-License-Identifier: GPL-3.0-or-later
// Exporters: .hmpscore lines -> NoteWorthy Composer text (.nwctxt) and MusicXML (partwise, one part per staff).
// Interface: exportLines(lines, toExt) -> async generator of output text lines. Written fresh for HMP from the public format descriptions.
// Limits (documented in README): the .nwctxt export keeps voice 1 plus a voice 2 that starts together with a voice-1 note or rest (Dur2/Pos2,
// RestChord); a voice 2 note that starts inside a longer voice-1 note, and voices 3+, cannot be written in NWC. Slurs are written as a Slur flag
// (direction as Opts); nested/dashed/phrase slurs do not exist in the model. Lyrics are written as one text line per verse. The whole .hmpscore input is held as a list of lines (export is meant for scores that fit in memory).
import { ConvertError, BAD_FILE, WHOLE, TPQ, newUpgrader } from './common.js';
import { nwcHash, nwcSegs } from './nwctxt.js';

// clef id -> {base, line, oct, mid}; same rules as clefInfo() in visual-viewers/score/score-model.mjs (copied: this module is self-contained)
function clefInfo(c) {
  const m = /^(g|f|c|t|p|tab|n)([1-5])?([+-](?:8|15))?$/.exec(c || 'g') || [0, 'g'];
  const raw = m[1], oct = m[3] ? +m[3] : 0, line = raw === 't' && !m[2] ? 4 : m[2] ? +m[2] : { g: 2, f: 4, c: 3, p: 3, tab: 3, n: 3 }[raw];
  const base = raw === 't' ? 'c' : raw, sign = { g: 32, f: 24, c: 28 }[base];
  const shift = oct === 8 ? 7 : oct === -8 ? -7 : oct === 15 ? 14 : oct === -15 ? -14 : 0;
  return { base, line, oct, mid: sign === undefined ? 34 : sign + (3 - line) * 2 + shift };
}

const STEP_IDX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const SHARPS = ['F#', 'C#', 'G#', 'D#', 'A#', 'E#', 'B#'], FLATS = ['Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Fb'];
const ALT_OF = { '': 0, n: 0, '#': 1, b: -1, x: 2, '##': 2, bb: -2 };
const evTicks = e => { if (e.gr || e.k === 'o' || e.k === 'x') return 0; let t = WHOLE / (e.d || 4); t = t * (2 - 1 / (1 << (e.dt || 0))); if (e.tp) t = t * e.tp[1] / e.tp[0]; return Math.round(t); };
function parsePitch(s) {
  const m = /^([A-G])(bb|b|n|x|##|#)?(-?\d)$/.exec(s);
  if (!m) return { step: 0, alt: 0, oct: 4 };
  return { step: STEP_IDX[m[1]], letter: m[1], alt: ALT_OF[m[2] || ''], oct: +m[3] };
}
const clefOf = c => clefInfo(c);
function keyAlters(f) {
  const a = [0, 0, 0, 0, 0, 0, 0], sh = [3, 0, 4, 1, 5, 2, 6], fl = [6, 2, 5, 1, 4, 0, 3];
  if (f > 0) for (let i = 0; i < f; i++) a[sh[i]] = 1; else for (let i = 0; i < -f; i++) a[fl[i]] = -1;
  return a;
}

function readScore(lines) {
  let hdr = null; const staves = []; const measures = []; const up = newUpgrader();   // old files (tpq 960) are scaled to the current tick resolution
  for (const raw of lines) {
    const s = raw.trim(); if (!s || s[0] !== '{') continue;
    let o; try { o = up(JSON.parse(s)); } catch { continue; }
    if (o.hmpscore !== undefined) hdr = o; else if (o.staff !== undefined && o.v === undefined) staves.push(o); else if (o.m !== undefined) measures.push(o);
  }
  if (!hdr || !staves.length) throw new ConvertError(BAD_FILE);
  return { hdr, staves, measures };
}

// Walk measures and keep the running state; calls back with (m, state, changes).
function* walk(sc, staffIdx) {
  let ts = [4, 4], ks = 0, tmp = 120, cl = sc.staves[staffIdx].clef || 'g';
  for (const m of sc.measures) {
    const ch = {};
    if (m.ts && (m.ts[0] !== ts[0] || m.ts[1] !== ts[1] || m.m === 0)) { ts = m.ts; ch.ts = ts; }
    if (m.ks !== undefined && (m.ks !== ks || m.m === 0)) { ks = m.ks; ch.ks = ks; }
    if (m.tmp && (m.tmp !== tmp || m.m === 0)) { tmp = m.tmp; ch.tmp = tmp; }
    if (m.cl && m.cl[staffIdx] !== undefined && (m.cl[staffIdx] !== cl || m.m === 0)) { cl = m.cl[staffIdx]; ch.cl = cl; }
    if (m.m === 0) { ch.ts = ts; ch.ks = ks; ch.cl = cl; }
    yield { m, ts, ks, tmp, cl, ch, voices: (m.v && m.v[staffIdx]) || [[]] };
  }
}

// ------------------------------------------------------------------ .nwctxt
const NWC_CLEF = { g: 'Treble', f: 'Bass', c: 'Alto', t: 'Tenor', p: 'Percussion' };
const MID = { g: 34, f: 22, c: 28, t: 26, p: 34 };
const DUR_NAME = { 1: 'Whole', 2: 'Half', 4: '4th', 8: '8th', 16: '16th', 32: '32nd', 64: '64th' };
const q = s => '"' + String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\|/g, '\\|') + '"';
const keyName = f => (f > 0 ? SHARPS.slice(0, f) : FLATS.slice(0, -f)).join(',');

const NWC_FLOW = { coda: 'Coda', segno: 'Segno', fine: 'Fine', tocoda: 'ToCoda', dc: 'DC', dcalcoda: 'DCalCoda', dcalfine: 'DCalFine', ds: 'DS', dsalcoda: 'DSalCoda', dsalfine: 'DSalFine', capo: 'Capo' };
const NWC_BAR = { final: 'SectionClose', double: 'Double', dashed: 'BrokenSingle', invisible: 'Transparent', none: 'Transparent', heavy: 'SectionClose', 'light-heavy': 'SectionClose' };
const TUP_NAME = { '3:2': 'Triplet', '4:3': 'Quad', '5:4': 'Quint', '6:4': 'Sext', '7:4': 'Sept' };
const NWC_ART = { stac: 'Staccato', acc: 'Accent', ten: 'Tenuto', marc: 'Marcato', stacc: 'Staccatissimo', fer: 'Fermata', 'fer-short': 'Fermata', 'fer-long': 'Fermata', trill: 'Trill', mord: 'Mordent', turn: 'Turn', trem1: 'Tremolo', portato: 'Tenuto' };
const NWC_HEAD = { x: 'x', 'circle-x': 'X', diamond: 'z', 'tri-up': 'y' };
const NWC_ENDBAR = { final: 'Section Close', single: 'Single', double: 'Double', none: 'Open' };
function keySig(m, fifths) {
  if (m && m.ka) { const L = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], out = []; m.ka.forEach((a, i) => { if (a) out.push(L[i] + (a > 0 ? '#' : 'b')); }); return out.join(','); }
  return keyName(fifths);
}

// Lossless passthrough helpers (see FORMAT.md "nwc"): raw "Key:value" segments kept from the source .nwctxt are appended to the regenerated line.
const rsg = a => a && a.length ? '|' + a.join('|') : '';
const sKey = s => { const k = s.indexOf(':'); return k < 0 ? s : s.slice(0, k); };
function mergeRaw(gen, raws) { if (!raws || !raws.length) return gen; const have = new Set(nwcSegs(gen).map(sKey)); return gen + rsg(raws.filter(r => !have.has(sKey(r)))); }
const BARS_NATIVE = { double: 'double', final: 'final', 'repeat-end': 'repend', section: 'double', dashed: 'dashed', invisible: 'invisible', none: 'none' };
function sigAlt(sig) { const a = [0, 0, 0, 0, 0, 0, 0]; for (const t of String(sig || '').split(',')) { const m = /^([A-G])([#b]?)$/.exec(t.trim()); if (m) a[STEP_IDX[m[1]]] = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0; } return a; }
const BASE_NAMES = { 1: 'Whole', 2: 'Half', 4: 'Quarter', 8: 'Eighth', 16: '16th' };
// Tempo base: in .nwctxt-derived scores an absent/default `Base` stays absent (the raw segment is kept in the bag)
function tempoBase(base, dots, resid, nwcMode) {
  const name = (BASE_NAMES[base || 4] || 'Quarter') + (dots ? ',Dotted' : '');
  if (!nwcMode) return ['|Base:' + name, resid];
  if ((base || 4) !== 4 || dots) return ['|Base:' + name, (resid || []).filter(x => sKey(x) !== 'Base')];
  return ['', resid];
}
const unqs = v => v.length > 1 && v[0] === '"' ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v;
// `Style:` value: keep the source quoting while the text is unchanged
function styleSeg(native, resid) { const raw = segVal(resid, 'Style'); const rest = (resid || []).filter(x => sKey(x) !== 'Style'); return raw !== undefined && unqs(raw) === String(native) ? ['|Style:' + raw, rest] : ['|Style:' + q(native), rest]; }
const segVal = (segs, key) => { for (const s of segs || []) if (sKey(s) === key) return s.slice(key.length + 1); return undefined; };

const diaOfS = s => { const p = parsePitch(s); return p.oct * 7 + p.step; };
function* exportNwctxt(sc) {
  yield* exportNwctxtBody(sc);
  if (sc.hdr.nwc) yield '!NoteWorthyComposer-End';
}
function* exportNwctxtBody(sc) {
  yield '!NoteWorthyComposer(2.75)';
  const h = sc.hdr;
  if (h.nwc && h.nwc.ed) yield '|Editor' + rsg(h.nwc.ed);
  yield `|SongInfo|Title:${q(h.title)}|Author:${q(h.composer)}|Lyricist:${q(h.lyricist)}|Copyright1:${q(h.copyright1 ?? h.copyright)}|Copyright2:${q(h.copyright2)}${h.comments ? `|Comments:${q(h.comments)}` : ''}`;
  const pg = h.page;
  if (pg) {
    if (h.nwc && h.nwc.pg && h.nwc.h === nwcHash(pg)) yield '|PgSetup' + rsg(h.nwc.pg); else yield `|PgSetup|StaffSize:${pg.staffpt ?? 16}|Zoom:${pg.zoom ?? 4}|TitlePage:${pg.firstpage === 'none' ? 'N' : 'Y'}|JustifySystems:${pg.just === 0 ? 'N' : 'Y'}|BarNumbers:${pg.num === 'none' ? 'None' : pg.num === 'system' ? 'EverySystem' : 'None'}|StartingBar:${pg.numstart ?? 1}`;
  }
  for (const [k, f] of Object.entries(h.fonts || {})) yield `|Font|Style:${k}|Typeface:${q(f.face)}|Size:${f.size || 10}|Bold:${f.b ? 'Y' : 'N'}|Italic:${f.i ? 'Y' : 'N'}|CharSet:${f.cs || 0}`;
  for (const w of h.words || []) if (w.raw) yield '|User' + Object.entries(w.raw).map(([k, v]) => `|${k}:${q(v)}`).join('');
  { const pg = h.page; if (pg) {
    if (h.nwc && h.nwc.pm && h.nwc.h === nwcHash(pg)) yield '|PgMargins' + rsg(h.nwc.pm); else if (pg.ml !== undefined || pg.mt !== undefined) yield `|PgMargins|Left:${((pg.ml ?? 12.7) / 25.4).toFixed(3)}|Top:${((pg.mt ?? 12.7) / 25.4).toFixed(3)}|Right:${((pg.mr ?? 12.7) / 25.4).toFixed(3)}|Bottom:${((pg.mb ?? 12.7) / 25.4).toFixed(3)}|Mirror:${pg.mirror ? 'Y' : 'N'}`;
  } }
  for (let si = 0; si < sc.staves.length; si++) {
    const st = sc.staves[si];
    const sn = st.nwc, sameSt = !!sn && sn.h === nwcHash((({ nwc, ...r }) => r)(st));
    const stAdd = `|AddStaff|Name:${q(st.nwcName || st.name)}${st.nwcName ? `|Label:${q(st.name)}` : ''}${st.abbr ? `|LabelAbbr:${q(st.abbr)}` : ''}|Group:${q(st.group || 'Standard')}`;
    if (sameSt) yield '|AddStaff' + rsg(sn.a); else yield mergeRaw(stAdd, sn && sn.a);
    const join = st.join || (st.brace ? 'brace' : '');
    let stProp = `|StaffProperties|EndingBar:${NWC_ENDBAR[st.endbar] || 'Section Close'}|Visible:${st.vis === 0 ? 'N' : 'Y'}|BoundaryTop:${st.bt ?? 12}|BoundaryBottom:${st.bb ?? 12}|Lines:${st.lines ?? 5}|Style:${st.style === 'upper' ? 'Upper Staff' : st.style === 'lower' ? 'Lower Staff' : 'Standard'}${join && join !== 'none' ? `|WithNextStaff:${{ brace: 'Brace', bracket: 'Bracket', bracebracket: 'Bracket,Brace' }[join] || 'Bracket'}${st.connect ? ',ConnectBars' : ''}` : ''}${st.layer ? `|Layer:${q(st.layer)}` : ''}${st.mute ? '|Muted:Y' : ''}`;
    let stInst = `|StaffInstrument|Name:${q(st.inst || '')}|Patch:${st.prog | 0}|Trans:${st.trans | 0}${st.dynvel ? `|DynVel:${st.dynvel.join(',')}` : ''}${st.bank !== undefined ? `|Bank:${st.bank}` : ''}${st.pan !== undefined && st.pan !== 64 ? `|Pan:${st.pan}` : ''}${st.vol !== undefined && st.vol !== 100 ? `|Vol:${st.vol}` : ''}${st.ch !== undefined && !(sn && sn.p && sn.p.some(p => segVal(p, 'Channel') !== undefined)) ? `|Channel:${st.ch + 1}` : ''}`;
    if (sameSt) { for (const p of sn.p) yield '|StaffProperties' + rsg(p); if (sn.i) yield '|StaffInstrument' + rsg(sn.i); }
    else {
      if (sn) { const all = sn.p.flat(), nat = []; if (segVal(all, 'Muted') !== undefined && !st.mute) nat.push('Muted:N'); if (segVal(all, 'Volume') !== undefined) nat.push('Volume:' + (st.vol ?? 127)); if (segVal(all, 'StereoPan') !== undefined) nat.push('StereoPan:' + (st.pan ?? 64)); if (segVal(all, 'Channel') !== undefined) nat.push('Channel:' + ((st.ch ?? 0) + 1)); stProp += rsg(nat); stProp = mergeRaw(stProp, all); stInst = mergeRaw(stInst, sn.i); }
      yield stProp; yield stInst;
    }
    // pass 1: lyric lines (one text per verse)
    const verses = []; let prevTie = false, tiedSet = null;
    for (const w of walk(sc, si)) {
      const voice = w.voices[0] || [];
      for (const e of voice) {
        if (e.k !== 'n' && e.k !== 'c') { if (e.k === 'r') { prevTie = false; tiedSet = null; } continue; }
        if (e.gr) continue;
        const pn = e.k === 'n' ? [e.p] : e.p;
        const stop = tiedSet ? pn.some(p => tiedSet.has(p)) : prevTie;
        if (e.nolyric) { prevTie = false; tiedSet = null; continue; }
        if (!stop) {
          const ly = e.ly === undefined ? [] : Array.isArray(e.ly) ? e.ly : [e.ly];
          const nv = Math.max(verses.length, ly.length);
          for (let v = 0; v < nv; v++) { (verses[v] ||= []).push(ly[v] || '_'); }
          for (let v = ly.length; v < verses.length; v++) verses[v].push('_');
        }
        const ndT = e.k === 'c' && !e.tie && e.nd ? pn.filter((p, k) => e.nd[k] && e.nd[k].tie) : null;   // a tie on single heads of a chord
        if (ndT && ndT.length) { prevTie = true; tiedSet = new Set(ndT); } else { prevTie = !!e.tie; tiedSet = e.tie ? new Set(e.nwc && e.nwc.ptk ? [...pn].sort((a, b) => diaOfS(a) - diaOfS(b)).filter((p, j) => String(e.nwc.ptk[j] || '').includes('^')) : pn) : null; }
      }
    }
    for (let v = 0; v < verses.length && v < 8; v++) {
      const arr = verses[v];
      while (arr.length && arr[arr.length - 1] === '_') arr.pop();
      if (!arr.length) continue;
      let txt = '';
      for (const t of arr) txt += (txt && !txt.endsWith('-') ? ' ' : '') + t.replace(/_$/, '');
      yield `|Lyric${v + 1}|Text:${q(txt)}`;
    }
    // pass 2: music
    let slurOpen = false, slurOpen2 = false, hpKind = '', skAlt = [0, 0, 0, 0, 0, 0, 0], skCl = st.clef || 'g';
    if (verses.length || st.lyalign) yield sn && sn.l && sn.lh === (st.lyalign || '') ? '|Lyrics' + rsg(sn.l) : `|Lyrics|Placement:Bottom|Align:${st.lyalign || 'Standard Rules'}|Offset:0`;
    for (const w of walk(sc, si)) {
      const { m, ch } = w;
      const nwm = m.nwc && m.nwc[si], nwcMode = !!sc.hdr.nwc;
      const anyHas = kk => nwcMode && m.nwc && Object.values(m.nwc).some(e => e[kk] !== undefined);
      const want = (kk, changed) => nwcMode ? (!!nwm && nwm[kk] !== undefined) || (!anyHas(kk) && changed && m.m > 0) : changed;
      if (want('c', ch.cl !== undefined)) { const ci = clefInfo(ch.cl ?? w.cl); skCl = ch.cl ?? w.cl; yield `|Clef|Type:${NWC_CLEF[ci.base === 'c' && ci.line === 4 ? 't' : ci.base] || 'Treble'}${ci.oct ? `|OctaveShift:Octave ${ci.oct > 0 ? 'Up' : 'Down'}` : ''}` + rsg(nwm && nwm.c); }
      if (nwcMode ? want('k', ch.ks !== undefined || !!m.ka) : (ch.ks !== undefined || m.ka)) {
        const kk = nwm && nwm.k && nwm.k.g === w.ks ? nwm.k.s : null;
        if (kk) { yield '|Key' + rsg(kk); skAlt = sigAlt(segVal(kk, 'Signature')); } else { yield `|Key|Signature:${keySig(m, ch.ks ?? w.ks)}|Tonic:${m.kt || 'C'}`; skAlt = m.ka || keyAlters(w.ks); }
      }
      if (want('t', ch.ts !== undefined)) { const tn = nwm && nwm.t, tg = tn && !Array.isArray(tn) ? tn : null, cur = ch.ts ?? w.ts; yield (tg && tg.g[0] === cur[0] && tg.g[1] === cur[1] ? `|TimeSig|Signature:${tg.s}` : `|TimeSig|Signature:${m.tsd === 'c' ? 'Common' : m.tsd === 'cut' ? 'AllaBreve' : cur[0] + '/' + cur[1]}`) + rsg(tg ? tg.r : tn); }
      if (want('p', ch.tmp !== undefined)) { const [bseg, pres] = tempoBase(m.tmpb, m.tmpd, nwm && nwm.p, nwcMode); yield `|Tempo|Tempo:${m.tmpn ?? ch.tmp ?? w.tmp}${bseg}${m.tmpt ? `|Text:${q(m.tmpt)}` : ''}` + rsg(pres); }
      if (m.rs) { if (!nwcMode) yield `|Bar|Style:${m.master ? 'MasterRepeatOpen' : 'LocalRepeatOpen'}`;
        else if (nwm && nwm.bo) { if (m.m === 0) yield '|Bar' + (nwm.bo.s ? `|Style:${nwm.bo.s}` : '') + rsg(nwm.bo.r); }
        else if (!anyHas('bo')) yield `|Bar|Style:${m.master ? 'MasterRepeatOpen' : 'LocalRepeatOpen'}`; }
      if (m.end && (!nwcMode || (nwm && nwm.e !== undefined) || !anyHas('e'))) yield `|Ending|Endings:${m.end.join(',')}${m.endt ? `|Text:${q(m.endt)}` : ''}` + rsg(nwm && nwm.e);
      for (const f of m.fl || []) if (NWC_FLOW[f]) yield `|Flow|Style:${NWC_FLOW[f]}`;
      let kalt = nwcMode ? skAlt : (m.ka || keyAlters(w.ks)); const acc = new Map();
      let mid = clefInfo(nwcMode ? skCl : w.cl).mid;
      const voices = w.voices;
      const voice = voices[0] || [];
      const v2 = new Map(); // voice 2 events by start tick, written as Dur2/Pos2 of a chord that starts at the same time
      for (const vx of voices.slice(1)) { let t = 0; for (const e of vx) { if ((e.k === 'n' || e.k === 'c') && !e.gr) { if (e.sl === 1) slurOpen2 = true; else if (e.sl === -1) slurOpen2 = false; e._sl2 = slurOpen2; if (!v2.has(t)) v2.set(t, e); } t += evTicks(e); } }
      let pos0 = 0, trip = 0, lastTp = '';
      const diaOf = s => { const p = parsePitch(s); return p.oct * 7 + p.step; };
      const posOf = (e, mapAcc) => (e.k === 'n' ? [e.p] : e.p).map((ps, k) => [ps, k]).sort((a, b) => diaOf(a[0]) - diaOf(b[0])).map(([ps, k], j) => {
        const p = parsePitch(ps), dia = p.oct * 7 + p.step, pos = dia - mid;
        const cur = acc.has(dia) ? acc.get(dia) : kalt[p.step];
        let prefix = '';
        const rawT = e.nwc && e.nwc.ptk && e.nwc.ptk[j], rm = rawT && /^([#bnxv]*)(-?\d+)(.*)$/.exec(rawT);
        if (rm && +rm[2] === pos && (rm[1] ? ({ '#': 1, b: -1, n: 0, x: 2, v: -2 })[rm[1].slice(-1)] === p.alt : p.alt === cur) && (!rm[3].includes('^') || e.tie || (e.nd && e.nd[k] && e.nd[k].tie))) { if (rm[1] && mapAcc) acc.set(dia, p.alt); return rawT; }
        if (p.alt !== cur) { prefix = { 0: 'n', 1: '#', '-1': 'b', 2: 'x', '-2': 'v' }[p.alt] || ''; if (mapAcc) acc.set(dia, p.alt); }
        const hd = (e.nd && e.nd[k] && e.nd[k].hd) || e.hd;
        return prefix + pos + (NWC_HEAD[hd] || '') + (e.tie || (e.nd && e.nd[k] && e.nd[k].tie) ? '^' : '');
      });
      const durOf = e => {
        let dur = DUR_NAME[e.k === 'r' && e.full && nwcMode ? 1 : e.d || 4] || '4th';   // a full-bar rest is a whole rest in NWC whatever the bar length (the model stores it with the bar's own length)
        if (e.dt === 1 && !(e.k === 'r' && e.full && nwcMode)) dur += ',Dotted'; else if (e.dt === 2 && !(e.k === 'r' && e.full && nwcMode)) dur += ',DblDotted';
        if (e.tp) { const key = e.tp[0] + ':' + e.tp[1], nm = TUP_NAME[key]; if (nm) { const role = e.tg ? { s: 'First', m: 'Mid', e: 'End' }[e.tg] : (key !== lastTp ? 'First' : (trip % e.tp[0] === e.tp[0] - 1 ? 'End' : 'Mid')); if (!e.tg) trip = key !== lastTp ? 1 : trip + 1; dur += `,${nm}${role === 'Mid' ? '' : '=' + role}`; lastTp = key; } } else { trip = 0; lastTp = ''; }
        if (e.gr) dur += ',Grace';
        if (e.nwc && e.nwc.d) dur += ',' + e.nwc.d;
        return dur;
      };
      for (const e of voice) {
        if (nwcMode && e.k === 'r' && (e.np || (nwm && nwm.em))) continue;
        if (e.k === 'x') { if (e.txt) yield `|Text${(() => { const rt = segVal(e.nwc, 'Text'); return rt !== undefined && unqs(rt) === e.txt ? '|Text:' + rt : '|Text:' + q(e.txt); })()}${e.font ? `|Font:${e.font}` : ''}${e.y !== undefined ? `|Pos:${e.y}` : e.pos === 'b' ? '|Pos:-8' : ''}${e.just ? `|Justify:${{ l: 'Left', c: 'Center', r: 'Right' }[e.just] || 'Left'}` : ''}` + rsg(e.nwc && e.nwc.filter(x => sKey(x) !== 'Text')); continue; }
        if (e.k === 'o') {
          const y = e.y !== undefined ? `|Pos:${e.y}` : '', RS = rsg(e.nwc);
          switch (e.t) {
            case 'tempo': if (e.bpm) { const [bseg, pres] = tempoBase(e.base, e.bd, e.nwc, nwcMode); yield `|Tempo|Tempo:${e.bpm}${bseg}${e.txt ? `|Text:${q(e.txt)}` : ''}` + rsg(pres); } else { const [ss, pr] = styleSeg(e.txt || ({ rit: 'Ritardando', accel: 'Accelerando' }[e.var] || 'Rubato'), e.nwc); yield '|TempoVariance' + ss + (e.delay ? `|Delay:${e.delay}` : '') + rsg(pr); } break;
            case 'breath': { const [ss, pr] = styleSeg('Breath Mark', e.nwc); yield '|TempoVariance' + ss.replace('"Breath Mark"', 'Breath Mark') + rsg(pr); break; }
            case 'fermata': { const [ss, pr] = styleSeg('Fermata', e.nwc); yield '|TempoVariance' + ss.replace('"Fermata"', 'Fermata') + (e.delay ? `|Delay:${e.delay}` : '') + rsg(pr); break; }
            case 'dyn': if (e.v) yield `|Dynamic|Style:${e.v}${y}` + rsg(e.dnwc); break;
            case 'expr': if (e.style === 'dynvar') { const [ss, pr] = styleSeg(e.txt, e.nwc); yield '|DynamicVariance' + ss + y + rsg(pr); } else if (e.txt) yield `|Text|Text:${q(e.txt)}${y}` + RS; break;
            case 'pstyle': { const [ss, pr] = styleSeg(e.style || '', e.nwc); yield '|PerformanceStyle' + ss + y + rsg(pr); break; }
            case 'flow': if (NWC_FLOW[e.f]) yield `|Flow|Style:${NWC_FLOW[e.f]}${y}` + RS; break;
            case 'mpc': { const [ss, pr] = styleSeg(e.nwcStyle || (typeof e.cc === 'number' ? 'Controller' : e.cc === 'pb' ? 'Pitch Bend' : e.cc === 'pc' ? 'Patch' : 'Aftertouch'), e.nwc); yield '|MPC' + ss + (typeof e.cc === 'number' ? `|Controller:${e.cc}` : '') + `|Value:${e.val ?? 0}` + (e.y !== undefined ? y : '') + rsg(pr); break; }
            case 'pedalpt': yield '|SustainPedal' + (nwcMode && e.s === 'down' ? '' : `|Status:${e.s === 'up' ? 'Released' : 'Down'}`) + RS; break;
            case 'instr': yield `|Instrument${e.name !== undefined || !nwcMode ? `|Name:${q(e.name || '')}` : ''}|Patch:${e.prog | 0}${e.bank !== undefined ? `|Bank:${e.bank}` : ''}${e.pan !== undefined ? `|Pan:${e.pan}` : ''}${e.vol !== undefined ? `|Vol:${e.vol}` : ''}${e.trans !== undefined ? `|Trans:${e.trans}` : ''}` + RS; break;
            case 'key': { const raw = e.nwc, al = raw ? sigAlt(segVal(raw, 'Signature')) : null; if (raw && !e.ka && al.reduce((a, b) => a + b, 0) === (e.ks | 0)) { yield '|Key' + rsg(raw); skAlt = al; } else { yield `|Key|Signature:${keySig(e, e.ks | 0)}|Tonic:C`; skAlt = e.ka || keyAlters(e.ks | 0); } kalt = skAlt; break; }
            case 'time': if (e.ts) yield `|TimeSig|Signature:${e.tsd === 'c' ? 'Common' : e.tsd === 'cut' ? 'AllaBreve' : e.ts[0] + '/' + e.ts[1]}` + (e.nwc ? rsg(e.nwc.filter(x => sKey(x) !== 'Signature')) : ''); break;
            case 'clef': if (e.c) { const c = typeof e.c === 'string' ? (ci2 => ({ sign: { g: 'G', f: 'F', c: 'C', p: 'percussion' }[ci2.base] || 'G', line: ci2.line, oct: Math.sign(ci2.oct) }))(clefInfo(e.c)) : e.c, b = c.sign === 'F' ? 'f' : c.sign === 'C' ? (c.line === 4 ? 't' : 'c') : c.sign === 'percussion' ? 'p' : 'g'; skCl = b + (c.oct && b !== 'p' ? (c.oct > 0 ? '+8' : '-8') : ''); mid = clefInfo(skCl).mid; yield `|Clef|Type:${NWC_CLEF[b]}${c.oct && b !== 'p' ? `|OctaveShift:Octave ${c.oct > 0 ? 'Up' : 'Down'}` : ''}` + rsg(e.nwc); } break;
            case 'unk': if (e.src === 'nwctxt' && e.raw) yield e.raw; break;
            default: break;
          }
          continue;
        }
        if (e.dyn) yield `|Dynamic|Style:${e.dyn}${e.dyp !== undefined ? `|Pos:${e.dyp}` : ''}` + rsg(e.dnwc);
        let dur = durOf(e);
        const opts = [];
        if (e.sl === 1) slurOpen = true; else if (e.sl === -1) slurOpen = false;
        if (slurOpen && e.k !== 'r' && !(e.nwc && e.nwc.os)) { dur += ',Slur'; }
        const arts = [...new Set((e.ar || []).map(a => NWC_ART[a]).filter(Boolean))];
        if (e.st) opts.push('Stem=' + ({ u: 'Up', d: 'Down', n: 'None' }[e.st] || 'Up'));
        if (e.bs) opts.push('Beam=' + ({ s: 'First', m: 'Mid', e: 'End', n: 'None' }[e.bs] || 'First'));
        if (e.sld) opts.push('Slur=' + (e.sld === 'u' ? 'Upward' : 'Downward'));
        if (e.tied) opts.push('Tie=' + (e.tied === 'u' ? 'Upward' : 'Downward'));
        if (e.hp === '<') { hpKind = 'Crescendo'; opts.push('Crescendo=Begin'); } else if (e.hp === '>') { hpKind = 'Diminuendo'; opts.push('Diminuendo=Begin'); } else if (e.hp === 'e') opts.push((hpKind || 'Crescendo') + '=End');
        if (e.nolyric) opts.push('Lyric=Never');
        if (e.ply && e.ply.mute) opts.push('Muted');
        if (e.nwc && e.nwc.o) opts.push(e.nwc.o);
        for (const a of arts) dur += ',' + a;
        const optS = (opts.length ? `|Opts:${opts.join(',')}` : '') + rsg(e.nwc && e.nwc.r);
        if (e.k === 'r') {
          const mate = v2.get(pos0);
          if (mate && !e.gr) { v2.delete(pos0); yield `|RestChord|Dur:${dur}|Dur2:${durOf(mate)}${mate._sl2 ? ',Slur' : ''}|Pos2:${posOf(mate, false).join(',')}${optS}`; } else yield `|Rest|Dur:${dur}${e.pos ? `|Pos:${e.pos}` : ''}${optS}`;
          pos0 += evTicks(e); continue;
        }
        const ps = posOf(e, true);
        let extra = '';
        const mate = v2.get(pos0);
        if (mate && !e.gr) { v2.delete(pos0); extra = `|Dur2:${durOf(mate)}${mate._sl2 ? ',Slur' : ''}|Pos2:${posOf(mate, false).join(',')}`; }
        yield (e.k === 'n' ? `|Note|Dur:${dur}|Pos:${ps[0]}` : `|Chord|Dur:${dur}|Pos:${ps.join(',')}`) + extra + optS;
        pos0 += evTicks(e);
      }
      for (const f of m.fl2 || []) if (NWC_FLOW[f]) yield `|Flow|Style:${NWC_FLOW[f]}`;
      const sb = m.sb ? '|SysBreak:Y' : '';
      const barGen = m.bar === 'repend' || m.bar === 'repboth' ? `|Bar|Style:${m.master ? 'MasterRepeatClose' : 'LocalRepeatClose'}|Repeat:${m.rep || 2}${sb}` : NWC_BAR[m.bar] ? `|Bar|Style:${m.barv === 'dashed-double' ? 'BrokenDouble' : NWC_BAR[m.bar]}${sb}` : `|Bar|${sb ? sb.slice(1) : ''}`;
      if (!nwcMode) yield barGen;
      else {
        const nb = nwm && nwm.b;
        if (nb && nb.g === (m.bar || null)) yield '|Bar' + (nb.s ? `|Style:${nb.s}` : '') + (nb.rp !== undefined ? `|Repeat:${m.rep || nb.rp}` : '') + rsg(nb.r);
        else if ((m.bar || m.sb) && !anyHas('b') || nb) yield barGen;
        for (const x of (nwm && nwm.xb) || []) yield '|Bar' + (x.s ? `|Style:${x.s}` : '') + rsg(x.r);
        const nm = sc.measures[m.m + 1], nbo = nm && nm.rs && nm.nwc && nm.nwc[si] && nm.nwc[si].bo;
        if (nbo) yield '|Bar' + (nbo.s ? `|Style:${nbo.s}` : '') + rsg(nbo.r);
      }
    }
  }
}

// ------------------------------------------------------------------ MusicXML
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const XML_TYPE = { 0.125: 'maxima', 512: '512th', 1024: '1024th', 2048: '1024th', 4096: '1024th', 0.25: 'long', 0.5: 'breve', 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th', 128: '128th', 256: '256th' };
const XML_HEAD = { x: 'x', diamond: 'diamond', 'diamond-open': 'diamond', 'tri-up': 'triangle', 'tri-down': 'inverted triangle', slash: 'slash', square: 'square', 'circle-x': 'circle-x', plus: 'cross', none: 'none', 'back-slash': 'back slashed', slashed: 'slashed' };
const XML_ART = { stac: ['articulations', 'staccato'], acc: ['articulations', 'accent'], ten: ['articulations', 'tenuto'], marc: ['articulations', 'strong-accent'], stacc: ['articulations', 'staccatissimo'], portato: ['articulations', 'detached-legato'], breath: ['articulations', 'breath-mark'], caesura: ['articulations', 'caesura'], stress: ['articulations', 'stress'], unstress: ['articulations', 'unstress'], trill: ['ornaments', 'trill-mark'], mord: ['ornaments', 'mordent'], 'mord-inv': ['ornaments', 'inverted-mordent'], turn: ['ornaments', 'turn'], 'turn-inv': ['ornaments', 'inverted-turn'], trem1: ['ornaments', 'tremolo', 1], trem2: ['ornaments', 'tremolo', 2], trem3: ['ornaments', 'tremolo', 3], trem4: ['ornaments', 'tremolo', 4], trem5: ['ornaments', 'tremolo', 5], upbow: ['technical', 'up-bow'], downbow: ['technical', 'down-bow'], open: ['technical', 'open-string'], stopped: ['technical', 'stopped'], snap: ['technical', 'snap-pizzicato'], harm: ['technical', 'harmonic'], fer: ['', 'fermata'], 'fer-short': ['', 'fermata'], 'fer-long': ['', 'fermata'], arp: ['', 'arpeggiate'], nonarp: ['', 'non-arpeggiate'], fall: ['articulations', 'falloff'], doit: ['articulations', 'doit'], scoop: ['articulations', 'scoop'], plop: ['articulations', 'plop'] };
const XML_FLOW = { segno: '<segno/>', coda: '<coda/>' };
const XML_CLEF = { g: ['G', 2], f: ['F', 4], c: ['C', 3], t: ['C', 4], p: ['percussion', 3], tab: ['TAB', 5], n: ['none', 3] };
function xmlClef(c) { const ci = clefInfo(c); const [sg, ln] = ci.base === 'c' ? ['C', ci.line] : ci.base === 'g' || ci.base === 'f' ? [ci.base.toUpperCase(), ci.line] : XML_CLEF[ci.base] || XML_CLEF.g; return `<clef><sign>${sg}</sign><line>${ln}</line>${ci.oct ? `<clef-octave-change>${ci.oct > 0 ? 1 : -1}</clef-octave-change>`.replace('1<', (Math.abs(ci.oct) === 15 ? '2' : '1') + '<').replace('-1<', (Math.abs(ci.oct) === 15 ? '-2' : '-1') + '<') : ''}</clef>`; }
const AR_XML = { stac: 'staccato', acc: 'accent', ten: 'tenuto', marc: 'strong-accent' };
const DIV = TPQ;   // MusicXML <divisions> = ticks per quarter, so every <duration> is the exact tick count (2048th/4096th have no MusicXML type: <type> says 1024th, <duration> is exact)

function xmlPitch(p) { return `<pitch><step>${p.letter}</step>${p.alt ? `<alter>${p.alt}</alter>` : ''}<octave>${p.oct}</octave></pitch>`; }

const dir = (inner, place = 'above') => `<direction placement="${place}"><direction-type>${inner}</direction-type></direction>`;
function xmlObj(e) {
  switch (e.t) {
    case 'tempo': return e.bpm ? `<direction placement="above"><direction-type><metronome><beat-unit>${XML_TYPE[e.base || 4] || 'quarter'}</beat-unit>${e.bd ? '<beat-unit-dot/>' : ''}<per-minute>${e.bpm}</per-minute></metronome></direction-type></direction>` : e.txt ? dir(`<words>${esc(e.txt)}</words>`) : '';
    case 'dyn': return e.v && /^[a-z]+$/.test(e.v) ? dir(`<dynamics><${e.v}/></dynamics>`, 'below') : '';
    case 'text': case 'expr': case 'pstyle': return (e.txt || e.style) ? dir(`<words>${esc(e.txt || e.style)}</words>`) : '';
    case 'rehearsal': return dir(`<rehearsal>${esc(e.txt || '')}</rehearsal>`);
    case 'flow': return e.f === 'segno' || e.f === 'coda' ? dir(`<${e.f}/>`) : dir(`<words>${esc({ dc: 'D.C.', ds: 'D.S.', fine: 'Fine', tocoda: 'To Coda', dcalcoda: 'D.C. al Coda', dcalfine: 'D.C. al Fine', dsalcoda: 'D.S. al Coda', dsalfine: 'D.S. al Fine', capo: 'Capo' }[e.f] || e.f)}</words>`) + `<direction><direction-type><words/></direction-type><sound ${({ dc: 'dacapo="yes"', dcalcoda: 'dacapo="yes"', dcalfine: 'dacapo="yes"', ds: 'dalsegno="segno"', dsalcoda: 'dalsegno="segno"', dsalfine: 'dalsegno="segno"', fine: 'fine="yes"', tocoda: 'tocoda="coda"' })[e.f] || ''}/></direction>`;
    case 'chord': return e.s ? `<harmony><root><root-step>${esc((e.r || e.s)[0])}</root-step>${/[#b]/.test((e.r || e.s)[1] || '') ? `<root-alter>${(e.r || e.s)[1] === '#' ? 1 : -1}</root-alter>` : ''}</root><kind text="${esc(e.q ?? '')}">${/^m(?!aj)/.test(e.q || '') ? 'minor' : /maj7/.test(e.q || '') ? 'major-seventh' : /^7/.test(e.q || '') ? 'dominant' : 'major'}</kind></harmony>` : '';
    case 'fb': return `<figured-bass>${(e.f || []).map(x => `<figure><figure-number>${esc(x)}</figure-number></figure>`).join('')}</figured-bass>`;
    case 'hairpin': return e.len < 0 || e.len > 0 ? dir(`<wedge type="${e.dir === '>' ? 'diminuendo' : 'crescendo'}"/>`, 'below') : '';
    case 'ottava': return dir(`<octave-shift type="${e.n > 0 ? 'down' : 'up'}" size="${Math.abs(e.n)}"/>`);
    case 'pedal': return dir(`<pedal type="start"/>`, 'below');
    case 'pedalpt': return dir(`<pedal type="${e.s === 'up' ? 'stop' : 'start'}"/>`, 'below');
    case 'end': return e.of === 'hairpin' ? dir('<wedge type="stop"/>', 'below') : e.of === 'ottava' ? dir('<octave-shift type="stop"/>') : e.of === 'pedal' ? dir('<pedal type="stop"/>', 'below') : '';
    default: return '';
  }
}
// Length in ticks of every measure (time signature, or the real content length of a pickup measure).
function measureLens(sc) {
  const lens = []; let ts = [4, 4];
  for (const m of sc.measures) {
    if (m.ts) ts = m.ts;
    let cap = Math.round(WHOLE * ts[0] / ts[1]);
    if (m.pick) { let mx = 0; for (const sv of m.v || []) for (const voice of sv) { let t = 0; for (const e of voice) t += evTicks(e); mx = Math.max(mx, t); } if (mx > 0) cap = mx; }
    lens.push(cap);
  }
  return lens;
}
// Spans with a fixed `len` (ticks): find the measure and tick where each ends, so the stop mark can be written there.
const SPAN_STOP = { hairpin: () => dir('<wedge type="stop"/>', 'below'), ottava: () => dir('<octave-shift type="stop"/>'), pedal: () => dir('<pedal type="stop"/>', 'below') };
function spanStops(sc, si, lens) {
  const stops = new Map();
  sc.measures.forEach((m, mi) => {
    for (const voice of (m.v && m.v[si]) || []) {
      let pos = 0;
      for (const e of voice) {
        if (e.k === 'o' && e.len > 0 && SPAN_STOP[e.t]) {
          let rem = e.len, k = mi, p = pos;
          while (k < lens.length) {
            const av = lens[k] - p;
            if (rem <= av) { if (!stops.has(k)) stops.set(k, []); stops.get(k).push({ tick: p + rem, xml: SPAN_STOP[e.t]() }); break; }
            rem -= av; k++; p = 0;
          }
        }
        pos += evTicks(e);
      }
    }
  });
  return stops;
}
// Part groups from header `groups` (preferred) or from the staff `join` / `brace` links.
function partGroups(sc) {
  const n = sc.staves.length, out = [];
  const SYM = { brace: 'brace', bracket: 'bracket', line: 'line', none: 'none' };
  if (Array.isArray(sc.hdr.groups) && sc.hdr.groups.length) {
    for (const g of sc.hdr.groups) {
      const idx = (g.staves || []).filter(i => i >= 0 && i < n); if (idx.length < 2) continue;
      out.push({ a: Math.min(...idx), b: Math.max(...idx), sym: SYM[g.style] || 'bracket', name: g.name, bar: g.barlines !== 0 });
    }
  } else {
    const jn = i => { const s = sc.staves[i]; return s.join || (s.brace ? 'brace' : ''); };
    for (let i = 0; i < n - 1; i++) {
      const j = jn(i); if (!j || j === 'none') continue;
      let b = i + 1; while (b < n - 1 && jn(b) === j) b++;
      if (j === 'bracebracket') { out.push({ a: i, b, sym: 'bracket', bar: true }); out.push({ a: i, b: i + 1, sym: 'brace', bar: true }); } else out.push({ a: i, b, sym: SYM[j] || 'bracket', bar: true });
      i = b;
    }
  }
  out.forEach((g, k) => { g.no = k + 1; });
  return out;
}
const PAGE_MM = { a4: [210, 297], letter: [215.9, 279.4], legal: [215.9, 355.6], a3: [297, 420] };
function pageDefaults(pg) {
  if (!pg) return '';
  let w = +pg.w, h = +pg.h;
  if (!(w > 0 && h > 0)) { const s = PAGE_MM[pg.size]; if (!s) return ''; [w, h] = s; if (pg.orient === 'l') [w, h] = [h, w]; }
  const mm = pg.staff > 0 ? +pg.staff : 7, k = 40 / mm, T = v => +(v * k).toFixed(2);
  const mg = (v, d) => T(v > 0 || v === 0 ? v : d);
  return `<defaults><scaling><millimeters>${mm}</millimeters><tenths>40</tenths></scaling><page-layout><page-height>${T(h)}</page-height><page-width>${T(w)}</page-width><page-margins type="both"><left-margin>${mg(pg.ml, 12.7)}</left-margin><right-margin>${mg(pg.mr, 12.7)}</right-margin><top-margin>${mg(pg.mt, 12.7)}</top-margin><bottom-margin>${mg(pg.mb, 12.7)}</bottom-margin></page-margins></page-layout></defaults>`;
}
function* exportMusicXml(sc) {
  yield '<?xml version="1.0" encoding="UTF-8"?>';
  yield '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">';
  yield '<score-partwise version="3.1">';
  yield `  <work><work-title>${esc(sc.hdr.title)}</work-title></work>`;
  yield `  <identification>${sc.hdr.composer ? `<creator type="composer">${esc(sc.hdr.composer)}</creator>` : ''}${sc.hdr.lyricist ? `<creator type="lyricist">${esc(sc.hdr.lyricist)}</creator>` : ''}${sc.hdr.copyright ? `<rights>${esc(sc.hdr.copyright)}</rights>` : ''}<encoding><software>HMP Web</software></encoding></identification>`;
  const pgx = pageDefaults(sc.hdr.page);
  if (pgx) yield '  ' + pgx;
  yield '  <part-list>';
  const grp = partGroups(sc);
  for (let i = 0; i < sc.staves.length; i++) { const t = sc.staves[i]; for (const g of grp.filter(x => x.a === i).sort((x, y) => y.b - x.b)) yield `    <part-group type="start" number="${g.no}">${g.name ? `<group-name>${esc(g.name)}</group-name>` : ''}<group-symbol>${g.sym}</group-symbol><group-barline>${g.bar ? 'yes' : 'no'}</group-barline></part-group>`; yield `    <score-part id="P${i + 1}"><part-name>${esc(t.name)}</part-name>${t.abbr ? `<part-abbreviation>${esc(t.abbr)}</part-abbreviation>` : ''}<midi-instrument id="P${i + 1}-I1"><midi-channel>${(t.ch | 0) + 1}</midi-channel><midi-program>${(t.prog | 0) + 1}</midi-program><volume>${Math.round((t.vol ?? 100) / 1.27)}</volume><pan>${Math.round(((t.pan ?? 64) - 64) * 90 / 63)}</pan></midi-instrument></score-part>`; for (const g of grp.filter(x => x.b === i).sort((x, y) => y.a - x.a)) yield `    <part-group type="stop" number="${g.no}"/>`; }
  yield '  </part-list>';
  const lens = measureLens(sc);
  for (let si = 0; si < sc.staves.length; si++) {
    yield `  <part id="P${si + 1}">`;
    const st = sc.staves[si]; let carryTie = false;
    const stops = spanStops(sc, si, lens);
    let mi = -1;
    for (const w of walk(sc, si)) {
      const { m, ch } = w; mi++;
      const cap = lens[mi] ?? WHOLE;
      const dOf = e => (e.k === 'r' && e.full) ? cap : evTicks(e);
      const pend = (stops.get(mi) || []).slice().sort((x, y) => x.tick - y.tick);
      let out = `    <measure number="${m.m + 1}"${m.pick ? ' implicit="yes"' : ''}>`;
      if (m.rs || m.end) out += `<barline location="left">${m.end ? `<ending number="${m.end.join(',')}" type="start"/>` : ''}${m.rs ? '<repeat direction="forward"/>' : ''}</barline>`;
      if (m.m === 0 || m.mmr || ch.ks !== undefined || ch.ts !== undefined || ch.cl !== undefined) {
        out += '<attributes>';
        if (m.m === 0) out += `<divisions>${DIV}</divisions>`;
        if (ch.ks !== undefined) out += `<key>${m.ka ? m.ka.map((a, i) => a ? `<key-step>${'CDEFGAB'[i]}</key-step><key-alter>${a}</key-alter>` : '').join('') : `<fifths>${ch.ks}</fifths>`}${m.km && !m.ka ? `<mode>${m.km}</mode>` : ''}</key>`;
        if (ch.ts !== undefined) out += `<time${m.tsd === 'c' ? ' symbol="common"' : m.tsd === 'cut' ? ' symbol="cut"' : m.tsd === 'num' ? ' symbol="single-number"' : ''}><beats>${m.tsa ? m.tsa.join('+') : ch.ts[0]}</beats><beat-type>${ch.ts[1]}</beat-type></time>`;
        if (ch.cl !== undefined) out += xmlClef(ch.cl);
        if (m.mmr > 1) out += `<measure-style><multiple-rest>${m.mmr | 0}</multiple-rest></measure-style>`;
        if (m.m === 0 && (st.lines && st.lines !== 5 || st.tab)) out += `<staff-details><staff-lines>${st.lines || (st.tab ? st.tab.strings.length : 5)}</staff-lines>${st.tab ? st.tab.strings.map((u, i) => `<staff-tuning line="${i + 1}"><tuning-step>${u[0]}</tuning-step><tuning-octave>${u.slice(-1)}</tuning-octave></staff-tuning>`).join('') : ''}</staff-details>`;
        if (m.m === 0 && (st.trans || st.tw)) out += `<transpose><diatonic>${st.tw ? st.tw.dia : 0}</diatonic><chromatic>${st.tw ? st.tw.chr : st.trans}</chromatic>${st.tw && st.tw.oct ? `<octave-change>${st.tw.oct}</octave-change>` : ''}</transpose>`;
        out += '</attributes>';
      }
      if (m.sb || m.pb) out = out.replace(/>$/, '>') + `<print${m.sb ? ' new-system="yes"' : ''}${m.pb ? ' new-page="yes"' : ''}/>`;
      for (const f of m.fl || []) if (XML_FLOW[f]) out += `<direction placement="above"><direction-type>${XML_FLOW[f]}</direction-type></direction>`;
      if (ch.tmp !== undefined) out += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${ch.tmp}</per-minute></metronome></direction-type><sound tempo="${ch.tmp}"/></direction>`;
      w.voices.forEach((voice, vi) => {
        if (vi > 0) { let tot = 0; for (const e of w.voices[vi - 1]) tot += dOf(e); if (tot > 0) out += `<backup><duration>${tot}</duration></backup>`; }
        let prevTie = vi === 0 ? carryTie : false;
        let pos = 0;
        for (const e of voice) {
          while (vi === 0 && pend.length && pend[0].tick <= pos) out += pend.shift().xml;
          pos += dOf(e);
          if (e.k === 'x') { if (e.txt) out += `<direction placement="${e.pos === 'b' ? 'below' : 'above'}"><direction-type><words>${esc(e.txt)}</words></direction-type></direction>`; continue; }
          if (e.k === 'o') { out += xmlObj(e); continue; }
          if (e.dyn) out += `<direction placement="below"><direction-type><dynamics><${/^[a-z]+$/.test(e.dyn) ? e.dyn : 'mf'}/></dynamics></direction-type></direction>`;
          const dur = dOf(e);
          const arts = { articulations: '', ornaments: '', technical: '', '': '' };
          for (const a of e.ar || []) { const t = XML_ART[a]; if (!t) continue; arts[t[0]] += t[2] ? `<${t[1]} type="single">${t[2]}</${t[1]}>` : `<${t[1]}/>`; }
          const common = (rest) => {
            let s = '';
            if (!e.gr) s += `<duration>${dur}</duration>`;
            return s;
          };
          const tail = (tieStop, tieStart) => {
            let s = `<voice>${vi + 1}</voice><type>${XML_TYPE[e.d || 4] || 'quarter'}</type>`;
            for (let i = 0; i < (e.dt || 0); i++) s += '<dot/>';
            if (e.tp) s += `<time-modification><actual-notes>${e.tp[0]}</actual-notes><normal-notes>${e.tp[1]}</normal-notes></time-modification>`;
            return s;
          };
          if (e.k === 'r') { out += `<note><rest${e.full ? ' measure="yes"' : ''}/>${common()}${tail()}</note>`; prevTie = false; continue; }
          const ps = (e.k === 'n' ? [e.p] : e.p).map(parsePitch);
          const ly = e.ly === undefined ? [] : Array.isArray(e.ly) ? e.ly : [e.ly];
          ps.forEach((p, k) => {
            let s = '<note>';
            if (e.gr) s += e.gt === 'acc' ? '<grace slash="yes"/>' : '<grace/>';
            if (e.cue) s += '<cue/>';
            if (k > 0) s += '<chord/>';
            s += xmlPitch(p) + common();
            if (prevTie) s += '<tie type="stop"/>';
            if (e.tie) s += '<tie type="start"/>';
            s += tail();
            { const hdn = (e.nd && e.nd[k] && e.nd[k].hd) || e.hd; if (hdn && XML_HEAD[hdn]) s += `<notehead>${XML_HEAD[hdn]}</notehead>`; }
            if (k === 0 && e.st) s += `<stem>${{ u: 'up', d: 'down', n: 'none' }[e.st]}</stem>`;
            let nt = '';
            if (prevTie) nt += '<tied type="stop"/>';
            if (e.tie) nt += '<tied type="start"/>';
            if (k === 0 && e.sl) nt += `<slur type="${e.sl === 1 ? 'start' : 'stop'}" number="1"/>`;
            if (k === 0) { for (const g of ['articulations', 'ornaments', 'technical']) if (arts[g] || (g === 'technical' && (e.fg || e.str || e.fret !== undefined))) nt += `<${g}>${arts[g]}${g === 'technical' ? (e.fg || []).map(f => `<fingering>${esc(f)}</fingering>`).join('') + (e.str ? `<string>${e.str}</string>` : '') + (e.fret !== undefined ? `<fret>${e.fret}</fret>` : '') : ''}</${g}>`; nt += arts['']; }
            if (nt) s += `<notations>${nt}</notations>`;
            if (k === 0) ly.forEach((t, v) => { if (!t) return; const hy = t.endsWith('-'); s += `<lyric number="${v + 1}"><syllabic>${hy ? 'begin' : 'single'}</syllabic><text>${esc(hy ? t.slice(0, -1) : t)}</text></lyric>`; });
            out += s + '</note>';
          });
          prevTie = !!e.tie;
        }
        if (vi === 0) { carryTie = prevTie; while (pend.length) out += pend.shift().xml; }
      });
      const right = m.bar === 'final' ? '<bar-style>light-heavy</bar-style>' : m.bar === 'double' ? '<bar-style>light-light</bar-style>' : '';
      const rep = m.bar === 'repend' || m.bar === 'repboth' ? `<repeat direction="backward"${m.rep > 2 ? ` times="${m.rep}"` : ''}/>` : '';
      if (right || rep || m.end) out += `<barline location="right">${right}${m.end ? `<ending number="${m.end.join(',')}" type="stop"/>` : ''}${rep}</barline>`;
      yield out + '</measure>';
    }
    yield '  </part>';
  }
  yield '</score-partwise>';
}

export { readScore, walk, evTicks, parsePitch, clefInfo, partGroups, measureLens };

export async function* exportLines(lines, toExt) {
  const ext = String(toExt || '').toLowerCase().replace(/^\./, '');
  try {
    if (ext === 'mscx' || ext === 'mscz') {
      const mw = await import('./mscore-write.js');
      if (ext === 'mscx') { for (const l of mw.museScoreText(lines).lines) yield l; return; }
      // .mscz is binary: the ZIP bytes come out as base64 lines (the adapter decodes them)
      const z = await mw.museScoreZip(lines); const b64 = typeof Buffer !== 'undefined' ? Buffer.from(z.bytes).toString('base64') : btoa(Array.from(z.bytes, c => String.fromCharCode(c)).join(''));
      if (z.warnings.length) yield '#warn:' + z.warnings.join('; ');
      for (let p = 0; p < b64.length; p += 65536) yield b64.slice(p, p + 65536);
      return;
    }
    const sc = readScore(lines);
    if (ext === 'nwctxt') yield* exportNwctxt(sc);
    else if (ext === 'musicxml' || ext === 'xml') yield* exportMusicXml(sc);
    else throw new ConvertError(BAD_FILE);
  } catch (e) {
    if (globalThis.HMP_SCORE_DEBUG) throw e;
    throw e instanceof ConvertError ? e : new ConvertError(BAD_FILE);
  }
}
