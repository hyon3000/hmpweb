// SPDX-License-Identifier: GPL-3.0-or-later
// NoteWorthy Composer text (.nwctxt) reader. Written fresh for HMP from the publicly documented text grammar
// (lines of the form  |Name|Field:value|Field:value| ) and from hand-made sample files. No third-party converter code was read or used.
// Streaming: one input line at a time, one measure of one staff in memory (plus the lyric text of the current staff).
// Yields neutral items (see model notes in README.md): {t:'info'|'staff'|'m'}.
import { WHOLE, ConvertError, BAD_FILE, linesOf, pitchOf, NWC_UNSUPPORTED } from './common.js';

// Split "|Note|Dur:4th|Pos:#3^|Text:\"a|b\"|" into ['Note', {Dur:'4th', Pos:'#3^', ...}] honouring quotes and backslashes.
export function parseNwcLine(line) {
  if (line.charCodeAt(0) !== 124) return null; // '|'
  const parts = [];
  let cur = '', q = false;
  for (let i = 1; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) { cur += c + line[++i]; continue; }
    if (c === '"') { q = !q; cur += c; continue; }
    if (c === '|' && !q) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur) parts.push(cur);
  if (!parts.length) return null;
  const f = {};
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i], k = p.indexOf(':');
    if (k < 0) f[p] = ''; else f[p.slice(0, k)] = unq(p.slice(k + 1));
  }
  return [parts[0], f];
}
// Raw segments ("Key:raw value", quotes kept) after the object name; used by the lossless `nwc` passthrough bags.
export function nwcSegs(line) {
  const parts = []; let cur = '', q = false;
  for (let i = 1; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) { cur += c + line[++i]; continue; }
    if (c === '"') { q = !q; cur += c; continue; }
    if (c === '|' && !q) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur) parts.push(cur);
  return parts.slice(1);
}
const segKey = s => { const k = s.indexOf(':'); return k < 0 ? s : s.slice(0, k); };
// Segments whose key is not in `used` (what the exporter regenerates from native fields); undefined when none.
export const nwcRest = (segs, used) => { const r = segs.filter(s => !used.includes(segKey(s))); return r.length ? r : undefined; };
// Order independent hash of a JSON value (guards "verbatim while unedited" bags).
export function nwcHash(v) {
  const c = x => Array.isArray(x) ? '[' + x.map(c).join(',') + ']' : x && typeof x === 'object' ? '{' + Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => JSON.stringify(k) + ':' + c(x[k])).join(',') + '}' : JSON.stringify(x);
  const s = c(v); let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
function unq(v) {
  if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
  return v.replace(/\\(.)/g, (m, c) => c === 'n' ? '\n' : c === 'r' ? '' : c === 't' ? '\t' : c);
}

const BASE = { whole: 1, half: 2, '4th': 4, quarter: 4, '8th': 8, eighth: 8, '16th': 16, '32nd': 32, '64th': 64 };
const TYPE = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th' };
const TUPLETS = { triplet: [3, 2], quad: [4, 3], quint: [5, 4], sext: [6, 4], sept: [7, 4] };
export function parseDur(s) {
  const toks = String(s || '').split(',');
  let bi = toks.findIndex(t => BASE[t.trim().toLowerCase()]); if (bi < 0) bi = 0; // the base value may follow other flags (Dur:Grace,Half)
  const den = BASE[(toks[bi] || '').trim().toLowerCase()] || 4;
  let ticks = WHOLE / den, dots = 0, tuplet = null, grace = false, tg = null;
  const mods = [];
  for (const t0 of toks.filter((_, i) => i !== bi)) {
    const t = t0.trim().toLowerCase();
    if (t === 'dotted') dots = 1; else if (t === 'dbldotted') dots = 2; else if (t === 'tripledotted') dots = 3;
    else if (/^(triplet|quad|quint|sext|sept)/.test(t)) {
      const m = /^(triplet|quad|quint|sext|sept)[a-z]*(?:=(first|mid|inner|end))?$/.exec(t);
      if (m) { tuplet = TUPLETS[m[1]]; tg = m[2] === 'first' ? 's' : m[2] === 'end' ? 'e' : 'm'; } else mods.push(t);
    }
    else if (t === 'grace') grace = true;
    else if (t) mods.push(t);
  }
  if (dots) ticks = ticks * (2 - 1 / (1 << dots));
  if (tuplet) ticks = ticks * tuplet[1] / tuplet[0];
  return { ticks: Math.round(ticks), type: TYPE[den], dots, tuplet, tg, grace, mods };
}

// Staff position 0 is the middle line. Diatonic number (octave*7 + step) of that line per clef.
const MID = { treble: 34 /*B4*/, bass: 22 /*D3*/, alto: 28 /*C4*/, tenor: 26 /*A3*/, percussion: 34 };
const CLEFS = { treble: { sign: 'G', line: 2 }, bass: { sign: 'F', line: 4 }, alto: { sign: 'C', line: 3 }, tenor: { sign: 'C', line: 4 }, percussion: { sign: 'percussion', line: 3 } };
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const STEP_IDX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
function keyAlters(sig) {
  const alt = [0, 0, 0, 0, 0, 0, 0];
  let fifths = 0;
  for (const t0 of String(sig || '').split(',')) {
    const t = t0.trim(); if (!t) continue;
    const s = STEP_IDX[t[0].toUpperCase()]; if (s === undefined) continue;
    const a = t[1] === '#' ? 1 : t[1] === 'b' ? -1 : 0;
    alt[s] = a; fifths += a;
  }
  return { alt, fifths };
}
const ACC = { '#': 1, b: -1, n: 0, x: 2, v: -2 };
function parsePos(tok) {
  const m = /^([#bnxv]*)(-?\d+)([^]*)$/.exec(tok.trim());
  if (!m) return null;
  let acc = null;
  if (m[1]) { const c = m[1][m[1].length - 1]; acc = ACC[c]; }
  const hd = m[3].includes('X') ? 'circle-x' : m[3].includes('x') ? 'x' : m[3].includes('z') ? 'diamond' : m[3].includes('y') ? 'tri-up' : null;
  return { pos: +m[2], acc, tie: m[3].includes('^'), hd };
}

// Lazy lyric syllable reader over one lyric line.
class Lyric {
  constructor(text) { this.s = text; this.i = 0; this.prevHyphen = false; }
  next() {
    const s = this.s; let i = this.i;
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) { this.i = i; return null; }
    let out = '', more = false;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length) { out += s[++i]; continue; }
      if (/\s/.test(c)) break;
      if (c === '-') { more = true; i++; break; }
      out += c;
    }
    this.i = i;
    const syl = this.prevHyphen ? (more ? 'middle' : 'end') : (more ? 'begin' : 'single');
    this.prevHyphen = more;
    if (out === '_' || out === '') return { text: '', syl, skip: true };
    return { text: out, syl };
  }
}

const FLOW = { coda: 'coda', segno: 'segno', fine: 'fine', tocoda: 'tocoda', dc: 'dc', dacapo: 'dc', dcalcoda: 'dcalcoda', dacapoalcoda: 'dcalcoda', dcalfine: 'dcalfine', dacapoalfine: 'dcalfine', ds: 'ds', dalsegno: 'ds', dsalcoda: 'dsalcoda', dalsegnoalcoda: 'dsalcoda', dsalfine: 'dsalfine', dalsegnoalfine: 'dsalfine', capo: 'capo' };
const flowId = s => FLOW[String(s || '').toLowerCase().replace(/[^a-z]/g, '')] || null;
const BARMAP = { single: null, double: 'double', brokensingle: 'dashed', brokendouble: 'dashed', transparent: 'invisible' };
const HANDLED = new Set(['SongInfo', 'AddStaff', 'StaffInstrument', 'StaffProperties', 'Lyrics', 'Clef', 'Key', 'TimeSig', 'Tempo', 'TempoVariance', 'Dynamic', 'DynamicVariance', 'Text', 'PerformanceStyle', 'Ending', 'Bar', 'Note', 'Chord', 'Rest', 'RestChord', 'Flow', 'MPC', 'SustainPedal', 'PgSetup', 'PgMargins', 'Font', 'Fonts', 'User', 'Editor', 'Instrument', 'InstrumentChange', 'Mute']);
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const yes = v => /^(y|yes|true|1)$/i.test(String(v || ''));

export async function* parseNwctxt(chunks) {
  let seenHeader = false, staffId = -1, st = null, lineNo = 0;
  const info = { t: 'info', title: '', composer: '', lyricist: '', copyright: '', x: {} };
  const pageX = {}, fonts = {}, words = [], nwh = {};
  let infoSent = false, pend = null;
  const sendInfo = function* () {
    if (!infoSent) { infoSent = true; if (Object.keys(pageX).length) info.x.page = pageX; if (Object.keys(fonts).length) info.x.fonts = fonts; if (words.length) info.x.words = words; nwh.h = nwcHash(Object.assign({ size: 'a4', orient: 'p' }, pageX)); info.x.nwc = nwh; yield info; }
  };

  function newStaff(f, rs) {
    staffId++;
    st = {
      id: staffId, name: f.Label || f.Name || `Staff ${staffId + 1}`, clefName: 'treble', shift: 0, keyAl: [0, 0, 0, 0, 0, 0, 0], fifths: 0,
      time: [4, 4], n: 0, lyrics: [], measureAcc: new Map(), cur: null, patch: 0, trans: 0, instrument: '', curBarAcc: new Map(),
    };
    openMeasure();
    const x = {};
    st.nwc = { a: rs.slice(1), p: [] }; x.nwc = st.nwc; if (f.Group && f.Group !== 'Standard') x.group = f.Group;
    if (f.LabelAbbr) x.abbr = f.LabelAbbr;
    if (f.Label && f.Name && f.Label !== f.Name) x.nwcName = f.Name;
    return { t: 'staff', id: staffId, name: st.name, clef: clefObj(), patch: 0, transpose: 0, instrument: '', group: f.Group || '', x };
  }
  function clefObj() { const c = CLEFS[st.clefName] || CLEFS.treble; return { sign: c.sign, line: c.line, oct: st.shift }; }
  function openMeasure() { st.cur = { nw: {}, t: 'm', staff: st.id, n: st.n, time: null, key: null, tempo: null, clef: null, bar: null, ending: null, events: [], at: 0, x: {} }; st.measureAcc = new Map(); }
  function closeMeasure(bar) {
    const m = st.cur; if (bar && bar !== 'repeat-start') m.bar = bar;
    if (bar !== 'repeat-start' && !m.events.some(e => e.k === 'note' || e.k === 'rest')) m.nw.em = 1;
    const out = (m.events.length || m.time || m.key !== null || m.tempo || m.clef || m.barL || m.ending || Object.keys(m.x).length) ? m : null;
    if (out) { st.n++; delete m.at; if (!Object.keys(m.x).length) delete m.x; }
    openMeasure();
    return out;
  }
  const push = (ev, adv = 0) => { st.cur.events.push(ev); st.cur.at += adv; };
  const midMeasure = () => st.cur.at > 0 || st.cur.events.some(e => e.k === 'note' || e.k === 'rest');
  const obj = (t, props) => push({ at: st.cur.at, k: 'o', o: { t, ...props } });

  let first = true;
  for await (const raw of linesOf(chunks)) {
    lineNo++;
    const line = raw.trim();
    if (!line) continue;
    if (first) {
      first = false;
      const h = /^!NoteWorthyComposer(?:Clip)?\(([^)]*)\)/i.exec(line);
      if (!h) throw new ConvertError(BAD_FILE);
      const ver = parseFloat(h[1]);
      if (!(ver >= 2.0 && ver < 3)) throw new ConvertError(NWC_UNSUPPORTED);
      seenHeader = true;
      continue;
    }
    if (line.charCodeAt(0) === 33) continue; // other '!' comment lines
    const p = parseNwcLine(line); if (!p) continue;
    const [name, f] = p;
    const rs = nwcSegs(line); rs.unshift(name);
    switch (name) {
      case 'Editor': nwh.ed = rs.slice(1); break;
      case 'SongInfo':
        info.title = f.Title || ''; info.composer = f.Author || ''; info.lyricist = f.Lyricist || ''; info.copyright = [f.Copyright1, f.Copyright2].filter(Boolean).join(' ');
        if (f.Copyright1) info.x.copyright = f.Copyright1; if (f.Copyright2) info.x.copyright2 = f.Copyright2; if (f.Comments) info.x.comments = f.Comments;
        if (f.Subtitle) info.x.subtitle = f.Subtitle;
        break;
      case 'PgSetup':
        nwh.pg = rs.slice(1);
        if (f.StaffSize) pageX.staffpt = num(f.StaffSize); if (f.Zoom !== undefined) pageX.zoom = num(f.Zoom);
        if (f.JustifySystems) pageX.just = yes(f.JustifySystems) ? 1 : 0; if (f.TitlePage) pageX.firstpage = yes(f.TitlePage) ? 'title' : 'none';
        if (f.BarNumbers) pageX.num = /none/i.test(f.BarNumbers) ? 'none' : /every/i.test(f.BarNumbers) ? 'system' : String(f.BarNumbers).toLowerCase();
        if (f.StartingBar) pageX.numstart = num(f.StartingBar, 1); if (f.StaffLabels) pageX.labels = f.StaffLabels; if (f.PageNumbers) pageX.pagenum = num(f.PageNumbers);
        if (f.ExtendLastSystem) pageX.extlast = yes(f.ExtendLastSystem) ? 1 : 0; if (f.DurationPadding) pageX.durpad = yes(f.DurationPadding) ? 1 : 0;
        pageX.size = pageX.size || 'letter';
        break;
      case 'PgMargins': nwh.pm = rs.slice(1); for (const [k, d] of [['Left', 'ml'], ['Top', 'mt'], ['Right', 'mr'], ['Bottom', 'mb']]) if (f[k] !== undefined) pageX[d] = Math.round(num(f[k]) * 25.4 * 10) / 10; if (f.Mirror) pageX.mirror = yes(f.Mirror) ? 1 : 0; break;
      case 'Font': if (f.Style) fonts[f.Style] = { face: f.Typeface || '', size: num(f.Size, 10), b: yes(f.Bold) ? 1 : 0, i: yes(f.Italic) ? 1 : 0, cs: num(f.CharSet) }; break;
      case 'User': words.push({ txt: f.Name || f.Text || '', style: f.Style || '', raw: f }); break;
      case 'AddStaff': yield* sendInfo(); if (st) { const m = closeMeasure(); if (m) { if (pend) yield pend; pend = m; } if (pend) { yield pend; pend = null; } } yield newStaff(f, rs); break;
      default: if (!st) break; // header-ish lines before the first staff
    }
    if (!st) continue;
    switch (name) {
      case 'StaffInstrument': {
        st.nwc.i = rs.slice(1);
        st.patch = +f.Patch || 0; st.trans = +f.Trans || 0; st.instrument = f.Name || '';
        const x = {};
        if (f.DynVel) x.dynvel = f.DynVel.split(',').map(Number);
        for (const [k, d] of [['Bank', 'bank'], ['Pan', 'pan'], ['Vol', 'vol'], ['Volume', 'vol'], ['Channel', 'ch'], ['Port', 'port'], ['Reverb', 'rev'], ['Chorus', 'cho']]) if (f[k] !== undefined && f[k] !== '') x[d] = num(f[k]);
        if (x.ch !== undefined) x.ch = Math.max(0, Math.min(15, x.ch > 0 && x.ch <= 16 ? x.ch - 1 : x.ch)); // NWC channels are 1-16
        if (f.Mute !== undefined) x.mute = yes(f.Mute) ? 1 : 0; if (f.Solo !== undefined) x.solo = yes(f.Solo) ? 1 : 0;
        if (f.Name) x.inst = f.Name;
        yield { t: 'staffmeta', id: st.id, patch: st.patch, transpose: st.trans, instrument: st.instrument, x }; break;
      }
      case 'StaffProperties': {
        st.nwc.p.push(rs.slice(1));
        const x = {};
        if (/brace/i.test(f.WithNextStaff || '')) yield { t: 'staffmeta', id: st.id, brace: 1 };
        const w = String(f.WithNextStaff || '').toLowerCase();
        if (w) x.join = w.includes('bracebracket') || w.includes('bracketbrace') ? 'bracebracket' : w.includes('brace') ? 'brace' : w.includes('bracket') ? 'bracket' : 'none';
        if (/connect/i.test(w)) x.connect = 1;
        if (f.Visible !== undefined && !yes(f.Visible)) x.vis = 0;
        if (f.BoundaryTop !== undefined) x.bt = num(f.BoundaryTop); if (f.BoundaryBottom !== undefined) x.bb = num(f.BoundaryBottom);
        if (f.Lines !== undefined && num(f.Lines) !== 5) x.lines = num(f.Lines);
        if (f.Style && !/^standard$/i.test(f.Style)) x.style = /upper/i.test(f.Style) ? 'upper' : /lower/i.test(f.Style) ? 'lower' : f.Style.toLowerCase();
        if (f.EndingBar) x.endbar = /section/i.test(f.EndingBar) ? 'final' : /single/i.test(f.EndingBar) ? 'single' : /double/i.test(f.EndingBar) ? 'double' : /open|none|trans/i.test(f.EndingBar) ? 'none' : f.EndingBar;
        if (f.Layer !== undefined && f.Layer !== '' && !/^(0|n)$/i.test(f.Layer)) x.layer = f.Layer; if (f.Color) x.color = f.Color;
        if (f.Muted !== undefined && yes(f.Muted)) x.mute = 1;
        if (f.Channel !== undefined && /^\d+$/.test(f.Channel)) x.ch = Math.max(0, Math.min(15, +f.Channel - 1));
        if (f.Volume !== undefined && /^\d+$/.test(f.Volume)) x.vol = Math.min(127, +f.Volume);
        if (f.StereoPan !== undefined && /^\d+$/.test(f.StereoPan)) x.pan = Math.min(127, +f.StereoPan);
        if (f.Group) x.group = f.Group;
        x.kind = /perc/i.test(st.clefName) ? 'perc' : undefined; if (x.kind === undefined) delete x.kind;
        yield { t: 'staffmeta', id: st.id, x }; break;
      }
      case 'Lyrics': st.nwc.l = rs.slice(1); st.nwc.lh = f.Align || f.Placement || ''; yield { t: 'staffmeta', id: st.id, x: { lyalign: f.Align || f.Placement || undefined, lyric: 1 } }; break;
      case 'Clef': {
        const t = String(f.Type || 'Treble').toLowerCase();
        st.clefName = CLEFS[t] ? t : 'treble';
        const o = String(f.OctaveShift || '').toLowerCase();
        st.shift = o.includes('up') ? 1 : o.includes('down') ? -1 : 0;
        if (midMeasure()) obj('clef', { c: clefObj(), ...(nwcRest(rs.slice(1), ['Type', 'OctaveShift']) ? { nwc: nwcRest(rs.slice(1), ['Type', 'OctaveShift']) } : {}) });
        else { st.cur.clef = clefObj(); st.cur.nw.c = nwcRest(rs.slice(1), ['Type', 'OctaveShift']) || []; }
        if (st.n === 0 && !st.cur.events.length) yield { t: 'staffmeta', id: st.id, clef: clefObj(), x: st.clefName === 'percussion' ? { kind: 'perc' } : {} };
        break;
      }
      case 'Key': {
        const k = keyAlters(f.Signature); st.keyAl = k.alt; st.fifths = k.fifths;
        if (midMeasure()) { obj('key', { ks: Math.max(-7, Math.min(7, k.fifths)), u: 1, nwc: rs.slice(1), ...(isStd(k.alt, k.fifths) ? {} : { ka: k.alt.slice() }) }); break; }
        st.cur.nw.k = { s: rs.slice(1) }; st.cur.key = k.fifths;
        if (f.Tonic) st.cur.x.kt = f.Tonic;
        if (!isStd(k.alt, k.fifths)) st.cur.x.ka = k.alt.slice();
        break;
      }
      case 'TimeSig': {
        const s = String(f.Signature || '4/4');
        const mm = midMeasure(), tx = mm ? {} : st.cur.x;
        if (/common/i.test(s)) { st.time = [4, 4]; tx.tsd = 'c'; } else if (/alla/i.test(s)) { st.time = [2, 2]; tx.tsd = 'cut'; }
        else { const m = /(\d+)\s*\/\s*(\d+)/.exec(s); if (m) st.time = [+m[1], +m[2]]; }
        if (mm) { obj('time', { ts: st.time.slice(), u: 1, ...tx, nwc: rs.slice(1) }); break; }
        st.cur.time = st.time.slice(); st.cur.nw.t = { r: nwcRest(rs.slice(1), ['Signature']) || [], s: f.Signature || '', g: st.time.slice() }; break;
      }
      case 'Tempo': {
        const bs0 = String(f.Base || 'Quarter'); const b = parseDur(bs0.replace(/\s+/g, ',').replace(/dbl,?dotted|double,?dotted/i, 'dblDotted')); if (/dotted/i.test(bs0) && !b.dots) b.dots = /dbl|double/i.test(bs0) ? 2 : 1; if (/^\s*dotted/i.test(bs0)) b.type = TYPE[BASE[bs0.trim().split(/[\s,]+/).slice(-1)[0].toLowerCase()] || 4] || b.type; const tp = { bpm: num(f.Tempo, 120), base: b.type, dots: b.dots };
        const props = {}; if (f.Text) props.tmpt = f.Text; if (f.Pos !== undefined) props.y = num(f.Pos); if (f.Visibility && !/always/i.test(f.Visibility)) props.vis = f.Visibility.toLowerCase();
        const rsd = nwcRest(rs.slice(1), ['Tempo', 'Text']);
        if (!st.cur.tempo && st.cur.at === 0) { st.cur.nw.p = rsd || []; st.cur.tempo = tp; Object.assign(st.cur.x, { tmpb: DVAL[b.type] || 4, tmpd: b.dots, tmpn: tp.bpm, ...(props.tmpt ? { tmpt: props.tmpt } : {}) }); }
        else obj('tempo', { bpm: tp.bpm, base: DVAL[b.type] || 4, bd: b.dots, txt: f.Text || undefined, ...(props.vis ? { vis: props.vis } : {}), ...(rsd ? { nwc: rsd } : {}) });
        break;
      }
      case 'TempoVariance': {
        const sty = String(f.Style || ''), l = sty.toLowerCase();
        const rv = nwcRest(rs.slice(1), ['Delay']), rvx = rv ? { nwc: rv } : {};
        if (/breath/.test(l)) obj('breath', rvx); else if (/fermata/.test(l)) obj('fermata', { delay: num(f.Delay), ...rvx });
        else obj('tempo', { var: /accel/.test(l) ? 'accel' : /rit|rall|alarg|riten/.test(l) ? 'rit' : l, txt: sty, ...(f.Delay ? { delay: num(f.Delay) } : {}), ...rvx });
        break;
      }
      case 'Dynamic': { const v = String(f.Style || '').toLowerCase(); if (v) { const dx = {}; if (f.Pos !== undefined && num(f.Pos) !== 0) dx.dyp = num(f.Pos); const dr = nwcRest(rs.slice(1), num(f.Pos) !== 0 ? ['Style', 'Pos'] : ['Style']); if (dr) dx.dnwc = dr; st.cur.events.push({ at: st.cur.at, k: 'dyn', v, x: Object.keys(dx).length ? dx : undefined }); } break; }
      case 'DynamicVariance': { const v = String(f.Style || ''); if (v) { const r = nwcRest(rs.slice(1), ['Pos']); obj('expr', { txt: v, style: 'dynvar', ...(f.Pos !== undefined ? { y: num(f.Pos) } : {}), ...(r ? { nwc: r } : {}) }); } break; }
      case 'Text': {
        const v = f.Text; if (v === undefined) break;
        const x = {}; if (f.Font) x.font = f.Font; if (f.Pos !== undefined) x.y = num(f.Pos); if (f.Justify) x.just = f.Justify[0].toLowerCase(); if (f.Wrap !== undefined) x.wrap = f.Wrap; if (f.Visibility && !/always/i.test(f.Visibility)) x.vis = f.Visibility.toLowerCase();
        { const tk = rs.slice(1).find(g => g.startsWith('Text:')), canon = 'Text:"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\|/g, '\\|') + '"';
          const r = nwcRest(rs.slice(1), [...(num(f.Pos) !== 0 ? ['Text', 'Font', 'Pos', 'Justify'] : ['Text', 'Font', 'Justify'])].filter(k => k !== 'Text' || tk === canon)); if (r) x.nwc = r; }
        st.cur.events.push({ at: st.cur.at, k: 'text', v, x });
        break;
      }
      case 'PerformanceStyle': { const v = f.Style || f.Text; if (v) { const r = nwcRest(rs.slice(1), ['Pos']); obj('pstyle', { style: v, ...(f.Pos !== undefined ? { y: num(f.Pos) } : {}), ...(r ? { nwc: r } : {}) }); } break; }
      case 'Flow': { const id = flowId(f.Style); if (id) { const r = nwcRest(rs.slice(1), ['Style', 'Pos']); obj('flow', { f: id, ...(f.Pos !== undefined ? { y: num(f.Pos) } : {}), ...(r ? { nwc: r } : {}) }); } else obj('unk', { src: 'nwctxt', raw: line }); break; }
      case 'MPC': {
        const sty = String(f.Style || f.Controller || '').toLowerCase();
        const cc = /pitch/.test(sty) ? 'pb' : /patch|program/.test(sty) ? 'pc' : /after|pressure/.test(sty) ? 'at' : (f.Controller !== undefined && /^\d+$/.test(f.Controller) ? +f.Controller : sty);
        { const r = nwcRest(rs.slice(1), ['Controller', 'Value', 'Pos']); obj('mpc', { cc, val: num(f.Value), ...(f.Style ? { nwcStyle: f.Style } : {}), ...(f.Pos !== undefined ? { y: num(f.Pos) } : {}), ...(r ? { nwc: r } : {}) }); }
        break;
      }
      case 'SustainPedal': { const r = nwcRest(rs.slice(1), /^down$/i.test(f.Status || '') ? [] : ['Status']); obj('pedalpt', { s: /released|up/i.test(f.Status || '') ? 'up' : /^(down|)$/i.test(f.Status || '') ? 'down' : 'change', ...(r ? { nwc: r } : {}) }); break; }
      case 'Instrument': case 'InstrumentChange': obj('instr', { prog: num(f.Patch), name: f.Name || undefined, ...(f.Bank !== undefined ? { bank: num(f.Bank) } : {}), ...(f.Pan !== undefined ? { pan: num(f.Pan) } : {}), ...(f.Vol !== undefined ? { vol: num(f.Vol) } : {}), ...(f.Trans !== undefined ? { trans: num(f.Trans) } : {}), ...(nwcRest(rs.slice(1), ['Name', 'Patch', 'Bank', 'Pan', 'Vol', 'Trans']) ? { nwc: nwcRest(rs.slice(1), ['Name', 'Patch', 'Bank', 'Pan', 'Vol', 'Trans']) } : {}) }); break;
      case 'Ending': st.cur.ending = f.Endings || ''; if (f.Text) st.cur.x.endt = f.Text; st.cur.nw.e = nwcRest(rs.slice(1), ['Endings', 'Text']) || []; break;
      case 'Bar': {
        const s = String(f.Style || '').toLowerCase();
        const bar = !s || s in BARMAP ? (BARMAP[s] ?? null) : s.includes('masterrepeatopen') || s.includes('localrepeatopen') ? 'repeat-start' : s.includes('repeatclose') ? 'repeat-end' : s.includes('double') ? 'double' : s.includes('sectionclose') ? 'final' : s.includes('sectionopen') ? 'section' : s;
        st.cur.rep = +f.Repeat || 0;
        if (s === 'brokendouble') st.cur.x.barv = 'dashed-double';
        if (/master/.test(s)) st.cur.x.master = 1;
        if (f.SysBreak !== undefined && yes(f.SysBreak) || f.SystemBreak !== undefined && yes(f.SystemBreak)) st.cur.x.sb = 1;
        if (f.XNoteSpace !== undefined) st.cur.x.xsp = num(f.XNoteSpace);
        const bnw = { b: bar, ...(f.Style ? { s: f.Style } : {}), ...(f.Repeat !== undefined ? { rp: f.Repeat } : {}), ...(nwcRest(rs.slice(1), ['Style', 'Repeat']) ? { r: nwcRest(rs.slice(1), ['Style', 'Repeat']) } : {}) };
        if (bar !== 'repeat-start') st.cur.nw.b = bnw;
        const m = closeMeasure(bar);
        if (m) { if (pend) yield pend; pend = m; } else if (bar !== 'repeat-start' && pend) (pend.nw.xb ||= []).push(bnw); // a bar with no content: a zero-length measure in NWC, kept as an extra barline of the previous measure
        if (bar === 'repeat-start') { st.cur.barL = 'repeat-start'; st.cur.nw.bo = bnw; }
        break;
      }
      case 'Note': case 'Chord': case 'Rest': case 'RestChord': {
        const evs = noteEvents(name, f, rs);
        for (const ev of evs.list) st.cur.events.push(ev);
        st.cur.at += evs.adv;
        break;
      }
      default:
        if (/^Lyric\d+$/.test(name)) { const idx = (+name.slice(5)) - 1; st.lyrics[idx] = new Lyric(f.Text || ''); for (let i = 0; i < st.lyrics.length; i++) if (!st.lyrics[i]) st.lyrics[i] = new Lyric(''); }
        else if (!HANDLED.has(name)) obj('unk', { src: 'nwctxt', raw: line });
    }
  }
  if (!seenHeader) throw new ConvertError(BAD_FILE);
  yield* sendInfo();
  if (st) { const m = closeMeasure(); if (m) { if (pend) yield pend; pend = m; } if (pend) { yield pend; pend = null; } }

  // ---- one Note/Chord/Rest/RestChord object -> neutral events (voice 1, and voice 2 from Dur2/Pos2)
  function noteEvents(name, f, rs) {
    const list = []; let adv = 0;
    const one = (kind, durS, posS, voice, isFirst) => {
      const d = parseDur(durS);
      const opts = {}; for (const t0 of String(f.Opts || '').split(',')) { const t = t0.trim(); if (!t) continue; const k = t.indexOf('='); if (k < 0) opts[t.toLowerCase()] = true; else opts[t.slice(0, k).toLowerCase()] = t.slice(k + 1).toLowerCase(); }
      const grace = d.grace || !!opts.grace;
      const ev = { at: st.cur.at, k: kind, dur: grace ? 0 : d.ticks, type: d.type, dots: d.dots, tuplet: d.tuplet, voice, x: {} };
      if (grace) ev.grace = true;
      if (d.tg) ev.x.tg = d.tg;
      const ART = { staccato: 'staccato', accent: 'accent', tenuto: 'tenuto', marcato: 'marcato', staccatissimo: 'staccatissimo', fermata: 'fermata', trill: 'trill', mordent: 'mordent', turn: 'turn', tremolo: 'trem1' };
      const artList = [...d.mods, ...Object.keys(opts)].filter(a => ART[a]).map(a => ART[a]);
      if (artList.length) ev.art = [...new Set(artList)];
      if (opts.stem) ev.x.st = opts.stem === 'up' ? 'u' : opts.stem === 'down' ? 'd' : opts.stem === 'none' ? 'n' : undefined;
      if (opts.beam) ev.x.bs = { first: 's', mid: 'm', end: 'e', none: 'n' }[opts.beam];
      if (opts.slur && typeof opts.slur === 'string') ev.x.sld = opts.slur.startsWith('up') ? 'u' : 'd';
      if (opts.tie && typeof opts.tie === 'string') ev.x.tied = opts.tie.startsWith('up') ? 'u' : 'd';
      if (opts.crescendo) ev.x.hp = opts.crescendo === 'end' ? 'e' : opts.crescendo === 'begin' || opts.crescendo === 'start' ? '<' : undefined;
      if (opts.diminuendo) ev.x.hp = opts.diminuendo === 'end' ? 'e' : opts.diminuendo === 'begin' || opts.diminuendo === 'start' ? '>' : undefined;
      if (opts.lyric === 'never') ev.x.nolyric = 1;
      if (opts.muted) ev.x.ply = { mute: 1 };
      if (opts.accidental || opts.acc) ev.x.acc = String(opts.accidental || opts.acc);
      { // lossless passthrough: Opts / Dur tokens and other fields the exporter cannot regenerate
        const nx = {};
        const optOk = t => /^(stem=(up|down|none)|beam=(first|mid|end|none)|slur=(up|down)\w*|tie=(up|down)\w*|(crescendo|diminuendo)=(begin|start|end)|lyric=never|muted)$/i.test(t) || !!ART[t.toLowerCase()];
        if (voice === 1) {
          const od = String(f.Opts || '').split(',').map(t => t.trim()).filter(t => t && !optOk(t)); if (od.length) nx.o = od.join(',');
          const r = nwcRest(rs.slice(1), ['Dur', 'Pos', 'Opts', 'Dur2', 'Pos2']); if (r) nx.r = r;
        }
        if (kind === 'note' && /[^\d,\-]/.test(String(posS || ''))) { const toks = String(posS).split(',').map(t => t.trim()); if (toks.some(t => !/^-?\d+$/.test(t))) nx.ptk = toks; }
        if (kind === 'rest' && voice === 1 && posS !== undefined && /^-?\d+$/.test(String(posS).trim()) && +posS === 0) nx.r = [...(nx.r || []), 'Pos:0'];
        const dd = String(durS || '').split(',').map(t => t.trim()).filter((t, i, a) => i !== Math.max(0, a.findIndex(x => BASE[x.toLowerCase()])) && t && !(/^(dotted|dbldotted|tripledotted|grace)$/i.test(t) || /^(triplet|quad|quint|sext|sept)(=(first|mid|inner|end))?$/i.test(t) || ART[t.toLowerCase()] || (/^slur$/i.test(t) && !grace && kind === 'note')));
        if (dd.length) nx.d = dd.join(',');
        if (voice === 1 && kind === 'note' && opts.slur && !/(^|,)\s*slur\s*(,|$)/i.test(String(durS || ''))) nx.os = 1;   // slur marked by Opts only (older files): written back the same way
        if (Object.keys(nx).length) ev.x.nwc = nx;
      }
      for (const k of Object.keys(ev.x)) if (ev.x[k] === undefined) delete ev.x[k];
      const slurred = d.mods.includes('slur') || !!opts.slur;   // older files mark a slurred note only by Opts:Slur=Upward|Downward, newer ones by the Dur flag
      if (!grace && kind === 'note') { // slurs are tracked per voice (voice 2 only from its own Dur2 flags, not from the shared Opts)
        const sv = (st.inSlurV ||= {}), sl = voice === 1 ? slurred : d.mods.includes('slur');
        if (sl && !sv[voice]) { ev.slurS = true; sv[voice] = true; }
        else if (!sl && sv[voice]) { ev.slurE = true; sv[voice] = false; }
      }
      if (kind === 'note') {
        const mid = MID[st.clefName] + st.shift * 7;
        ev.pitches = []; let anyTieStop = false;
        for (const tok of String(posS || '').split(',')) {
          const pp = parsePos(tok); if (!pp) continue;
          const dia = mid + pp.pos, si = ((dia % 7) + 7) % 7;
          let alter;
          if (pp.acc !== null) { alter = pp.acc; st.measureAcc.set(dia, alter); }
          else if (st.measureAcc.has(dia)) alter = st.measureAcc.get(dia);
          else alter = st.keyAl[si];
          const pit = pitchOf(dia, alter);
          if (pp.tie) { pit.tie = 1; pit.pt = 1; } // pt: NWC ties single heads of a chord, keep that per head (emit writes nd[].tie)
          if (pp.hd) pit.hd = pp.hd;
          ev.pitches.push(pit);
        }
        if (!ev.pitches.length) { ev.k = 'rest'; delete ev.pitches; }
        else if (voice === 1 && st.prevTied) {
          for (const q of ev.pitches) { const t = st.prevTied.get(q.midi); if (t) { q.tie = (q.tie || 0) | 2; anyTieStop = true; } }
        }
        if (ev.pitches && voice === 1) {
          const nt = new Map(); for (const q of ev.pitches) if (q.tie & 1) nt.set(q.midi, true);
          st.prevTied = nt.size ? nt : null;
        }
        if (!grace && ev.pitches && !anyTieStop && voice === 1 && st.lyrics.length && !ev.x.nolyric) {
          const ly = [];
          st.lyrics.forEach((L, v) => { const sy = L.next(); if (sy && !sy.skip) ly.push({ v: v + 1, text: sy.text, syl: sy.syl }); });
          if (ly.length) ev.lyrics = ly;
        }
      } else {
        if (voice === 1) st.prevTied = null;
        if (posS !== undefined && posS !== '' && /^-?\d+$/.test(String(posS).trim()) && +posS !== 0) ev.x.pos = +posS;
      }
      if (!Object.keys(ev.x).length) delete ev.x;
      list.push(ev);
      return ev.dur;
    };
    if (name === 'Rest') adv = one('rest', f.Dur, f.Pos, 1);
    else if (name === 'RestChord') { adv = one('rest', f.Dur, undefined, 1); if (f.Dur2 && f.Pos2) one('note', f.Dur2, f.Pos2, 2); }
    else { adv = one('note', f.Dur, f.Pos, 1); if (f.Dur2 && f.Pos2) one('note', f.Dur2, f.Pos2, 2); }
    return { list, adv };
  }
}
const DVAL = { whole: 1, half: 2, quarter: 4, eighth: 8, '16th': 16, '32nd': 32, '64th': 64 };
function isStd(alt, fifths) {
  const sh = [3, 0, 4, 1, 5, 2, 6], fl = [6, 2, 5, 1, 4, 0, 3], std = [0, 0, 0, 0, 0, 0, 0];
  if (fifths > 0) for (let i = 0; i < fifths && i < 7; i++) std[sh[i]] = 1; else for (let i = 0; i < -fifths && i < 7; i++) std[fl[i]] = -1;
  return alt.every((a, i) => a === std[i]);
}
