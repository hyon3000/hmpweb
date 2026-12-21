// SPDX-License-Identifier: GPL-3.0-or-later
// MuseScore reader (.mscx XML, and .mscz = ZIP holding one .mscx). Streaming: one staff measure is held at a time.
// Written fresh for HMP from the publicly documented shape of the file (Part definitions first, then one <Staff> element per staff that holds
// its <Measure>s, each with <voice> containers of Chord / Rest / Tuplet / Dynamic ... elements) and from hand-made sample files.
// No MuseScore source code was read. Yields neutral items {t:'info'|'staff'|'staffmeta'|'m'} like musicxml.js.
import { WHOLE, ConvertError, BAD_FILE, textChunksOf, pitchOf, spellFifths, spellMidi } from './common.js';
import { Sax } from './xml-sax.js';

const TYPES = { long: 0.25, breve: 0.5, whole: 1, half: 2, quarter: 4, eighth: 8, '16th': 16, '32nd': 32, '64th': 64, '128th': 128, '256th': 256, '512th': 512, '1024th': 1024, maxima: 0.125 };
const TYPE_NAME = { 0.125: 'maxima', 256: '256th', 512: '512th', 1024: '1024th', 0.25: 'long', 0.5: 'breve', 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th', 128: '128th' };
const DYNS = new Set(['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'fp', 'sf', 'sfz', 'sffz', 'rfz', 'rf', 'fz', 'sfp', 'sfpp', 'pf']);
const CLEFS = {
  G: ['G', 2, 0], G8vb: ['G', 2, -1], G15mb: ['G', 2, -2], G8va: ['G', 2, 1], G15ma: ['G', 2, 2], G1: ['G', 1, 0],
  C1: ['C', 1, 0], C2: ['C', 2, 0], C3: ['C', 3, 0], C4: ['C', 4, 0], C5: ['C', 5, 0], C_19C: ['C', 3, 0], C1_F18C: ['C', 1, 0], C3_F18C: ['C', 3, 0], C4_F18C: ['C', 4, 0],
  F: ['F', 4, 0], F8vb: ['F', 4, -1], F15mb: ['F', 4, -2], F8va: ['F', 4, 1], F15ma: ['F', 4, 2], F3: ['F', 3, 0], F5: ['F', 5, 0], F_8VA: ['F', 4, 1], F_15MA: ['F', 4, 2],
  PERC: ['percussion', 3, 0], PERC2: ['percussion', 3, 0], TAB: ['TAB', 5, 0], TAB4: ['TAB', 5, 0], TAB2: ['TAB', 5, 0], TAB4_SERIF: ['TAB', 5, 0], TAB_SERIF: ['TAB', 5, 0],
  G8vb_O: ['G', 2, -1], G_1: ['G', 2, 0],
};
const HEADS = { HEAD_CROSS: 'x', HEAD_DIAMOND: 'diamond', HEAD_TRIANGLE_UP: 'tri-up', HEAD_TRIANGLE_DOWN: 'tri-down', HEAD_SLASH: 'slash', HEAD_SQUARE: 'square', HEAD_PLUS: 'plus', HEAD_XCIRCLE: 'circle-x' };
const BARS = { double: 'double', end: 'final', dashed: 'dashed', dotted: 'dotted', heavy: 'heavy', 'end-repeat': 'repeat-end', 'end-start-repeat': 'repeat-end', 'double-heavy': 'heavy-heavy', 'reverse-end': 'final', 'start-repeat': null };
const nameOfMidi = mi => { const q = spellMidi(mi, false); return q.step + (q.alt > 0 ? '#' : '') + q.oct; };
const QNAMES = { accidentalmirroredflat: -1, accidentalmirroredflat2: -3, accidentalsharpslash: 1, accidentalsharpslash4: 3, accidentalquartersharp: 1, accidentalquarterflat: -1 };
const fracOf = s => { const m = /^\s*(-?\d+)\s*\/\s*(\d+)/.exec(s || ''); return m ? +m[1] / +m[2] : 0; };
const stripTags = s => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

function artOf(sub) {
  const l = String(sub || '').toLowerCase();
  if (/staccatissimo/.test(l)) return 'staccatissimo';
  if (/staccato/.test(l)) return 'staccato';
  if (/tenuto/.test(l)) return 'tenuto';
  if (/marcato/.test(l)) return 'strong-accent';
  if (/accent|sforzato/.test(l)) return 'accent';
  if (/portato|louré|loure/.test(l)) return 'detached-legato';
  if (/fermata/.test(l)) return 'fermata';
  if (/shorttrill|upprall|prallprall/.test(l)) return 'inverted-mordent';   // the short trill sign is the (upper) inverted mordent
  if (/turninv/.test(l)) return 'inverted-turn';
  if (/ornamenttrill|trill/.test(l)) return 'trill-mark';
  if (/ornamentmordent|mordent/.test(l)) return /inv|lower|prall/.test(l) ? 'inverted-mordent' : 'mordent';
  if (/turn/.test(l)) return 'turn';
  if (/upbow/.test(l)) return 'up-bow';
  if (/downbow/.test(l)) return 'down-bow';
  if (/plusstop|stopped/.test(l)) return 'stopped';
  if (/openstring|open/.test(l)) return 'open-string';
  if (/harmonic/.test(l)) return 'harmonic';
  if (/breath/.test(l)) return 'breath-mark';
  if (/caesura/.test(l)) return 'caesura';
  return null;
}

export async function* parseMuseScore(chunks) {
  const queue = [];
  const info = { t: 'info', title: '', composer: '', lyricist: '', copyright: '', x: {} };
  const meta = {};
  const path = [];
  let acc = '', rich = 0;
  let infoSent = false, root = false;
  // part definitions
  let part = null; const parts = []; const staffDefs = []; // staffDefs[k] = {msId, nid, part}
  const staffOf = new Map(); // MuseScore staff id -> neutral staff def
  let curStaff = null, mIndex = 0, m = null, voice = 1, vcur = [0, 0, 0, 0, 0], voiceSeen = 0;
  let chord = null, note = null, tupStack = [], tup = null, sp = null, lyr = null, harm = null, tempo = null, dyn = null, clef = null, keyO = null, timeO = null, bar = null, vbox = 0, boxText = null;
  let pendSlurS = false, pendSlurE = false, pendClef = null, pendBreak = null, voltaLeft = 0, voltaNums = null, lastEv = null;
  let division = 480;
  let ott = 0, curTs = [4, 4], mLen = null, styleKey = null, dropped = 0, warnSet = new Set(); const page = {}; let conc = 0, qa = 0, tuning = 0;
  const staffHist = []; let repPend = 0, repFrom = 0, fb = null, fbItem = null, accSub = '', stringData = null, instClefStaff = 1;
  const warn = w => { warnSet.add(w); };
  const staffItems = new Map(), pendBr = [];
  const spans = []; // spanners with a known end (measure index, tick): {type, em, ea, done}
  const hist = []; let repNow = 0, repN = 0;
  const ottAt = (mi, at) => { let sh = 0; for (const sp2 of spans) if (sp2.type === 'Ottava' && !sp2.done && (mi > sp2.sm || (mi === sp2.sm && at >= sp2.sa - 6)) && (mi < sp2.em || (mi === sp2.em && at < sp2.ea - 6))) sh = sp2.shift; return sh; };
  const groups = []; const joinOf = new Map();
  const names = []; // finished parts

  const sendInfo = () => {
    if (infoSent) return; infoSent = true;
    info.title = meta.workTitle || meta.movementTitle || info.title; info.composer = meta.composer || info.composer; info.lyricist = meta.lyricist || meta.poet || info.lyricist;
    info.copyright = meta.copyright || info.copyright;
    if (meta.arranger) info.x.arranger = meta.arranger; if (meta.subtitle) info.x.subtitle = meta.subtitle;
    for (const b of pendBr) { const idx = []; for (let k = 0; k < b.span && b.nid + k < staffDefs.length; k++) idx.push(b.nid + k); if (idx.length > 1) { groups.push({ name: b.name, staves: idx, style: b.sym, barlines: 1 }); for (let k = 0; k < idx.length - 1; k++) { const it = staffItems.get(idx[k]); if (it) { it.x.join = it.x.join || b.sym; if (b.sym === 'brace') it.brace = 1; } } } }
    pendBr.length = 0;
    if (groups.length) info.x.groups = groups;
    if (Object.keys(page).length) info.x.page = Object.assign({ size: 'custom' }, page); if (conc) info.x.concert = 1;
    queue.push(info);
  };
  const inside = n => path.includes(n);
  const par = () => path[path.length - 2];

  function finishPart() {
    if (!part) return;
    const p = part; part = null;
    const n = p.staves.length;
    p.staves.forEach((sd, i) => {
      const tab = sd.group === 'tablature', perc = sd.group === 'percussion';
      const base = p.name || p.trackName || ('Part ' + (parts.length + 1));
      const x = {};
      if (p.shortName) x.abbr = p.shortName;
      if (p.vol !== undefined) x.vol = Math.min(127, p.vol); if (p.pan !== undefined) x.pan = Math.min(127, p.pan);
      if (p.tw) x.tw = p.tw; if (p.rev !== undefined) x.rev = p.rev; if (p.cho !== undefined) x.cho = p.cho;
      if (tab && p.tuning && p.tuning.length) { x.tab = { strings: p.tuning.map(nameOfMidi), capo: 0 }; x.lines = p.tuning.length; }
      if (sd.join) x.join = sd.join;
      if (tab) x.lines = 6;
      const dc = sd.defClef && CLEFS[sd.defClef];
      const clef0 = tab ? { sign: 'TAB', line: 5, oct: 0 } : perc ? { sign: 'percussion', line: 3, oct: 0 } : dc ? { sign: dc[0], line: dc[1], oct: dc[2] } : { sign: 'G', line: 2, oct: 0 };
      sd.clef = clef0;
      { const it = { t: 'staff', id: sd.nid, name: n > 1 ? `${base} (${i + 1})` : base, clef: clef0, patch: p.prog || 0, transpose: p.chr || 0, instrument: p.trackName || base, group: 'P' + parts.length, x, brace: sd.join === 'brace' ? 1 : undefined }; queue.push(it); staffItems.set(sd.nid, it); }
    });
    parts.push(p);
  }

  function flushMeasure() {
    if (!m) return;
    closeSpans();
    if (mLen && m.n === 0 && curTs && mLen < curTs[0] / curTs[1] - 1e-9) m.x.pick = 1;
    if (repNow || repPend > 0) {
      const n = repNow || repN; const src = hist[hist.length - n];
      if (repNow) { repN = repNow; repPend = repNow - 1; repNow = 0; } else if (!m.events.some(e => e.k === 'note')) repPend--; else repPend = 0;
      if (src && (repNow === 0) && !m.events.some(e => e.k === 'note')) { m.events = m.events.filter(e => e.k !== 'rest').concat(JSON.parse(JSON.stringify(src))); }
    }
    hist.push(m.events.filter(e => e.k === 'note' || e.k === 'rest')); if (hist.length > 8) hist.shift();
    m.events.sort((a, b) => a.at - b.at);
    queue.push(m);
    if (curStaff) curStaff.count = (curStaff.count || 0) + 1;
    m = null;
  }
  function openMeasure() {
    sendInfo();
    m = { t: 'm', staff: curStaff.nid, n: mIndex, time: null, key: null, tempo: null, clef: null, bar: null, barL: null, ending: null, events: [], x: {} };
    mIndex++;
    for (let q = spans.length - 1; q >= 0; q--) if (spans[q].done || spans[q].em < mIndex - 1) spans.splice(q, 1);
    vcur = [0, 0, 0, 0, 0]; voice = 1; voiceSeen = 0;
    if (pendClef) { m.clef = pendClef; pendClef = null; }
    if (pendBreak) { Object.assign(m.x, pendBreak); pendBreak = null; }
    if (voltaLeft > 0 && voltaNums) { m.ending = voltaNums; voltaLeft--; }
  }
  const tupFactor = () => { let a = 1, b = 1; for (const t of tupStack) { a *= t.act; b *= t.norm; } return [a, b]; };

  function ticksOf(type, dots) {
    const d = TYPES[type] || 4;
    let t = WHOLE / d, add = t;
    for (let i = 0; i < dots; i++) { add /= 2; t += add; }
    return t;
  }

  function finishChord(rest) {
    const c = chord; chord = null;
    if (!m) return;
    const v = Math.min(4, Math.max(1, voice));
    let type = c.type === 'measure' ? 'whole' : (c.type || 'quarter');
    let d = TYPES[type] || 4; const tn = TYPE_NAME[d] || 'quarter';
    const [ta, tb] = tupFactor();
    let dur = 0;
    if (!c.grace) {
      if (c.type === 'measure') dur = Math.round((c.measDur || mLen || curTs[0] / curTs[1]) * WHOLE);
      else dur = Math.round(ticksOf(type, c.dots) * tb / ta);
    }
    const ev = { at: vcur[v], dur, k: rest ? 'rest' : 'note', type: tn, dots: c.dots, tuplet: ta !== tb && !c.grace ? [ta, tb] : null, voice: v };
    if (c.grace) { ev.grace = true; ev.gtype = c.grace; }
    if (!rest) {
      ev.pitches = c.notes.map(nt => {
        let pit;
        const ots = spans.length ? ottAt(mIndex, vcur[v]) : 0; const midiW = nt.pitch - (nt.chrTrans || 0) - (ots || (ott ? (ott < 0 ? -1 : 1) * ({ 8: 12, 15: 24, 22: 36 }[Math.abs(ott)] || 0) : 0));
        if (nt.tpc2 !== undefined && part === null && curStaff && curStaff.chr) pit = spellFifths(nt.tpc2 - 14, midiW);
        else if (nt.tpc !== undefined && !(curStaff && curStaff.chr)) pit = spellFifths(nt.tpc - 14, midiW);
        else pit = spellMidi(midiW, m.key !== null && m.key < 0);
        { let q2 = 0; if (nt.tuning && Math.abs(Math.abs(nt.tuning) % 100 - 50) < 1) q2 = 2 * pit.alt + Math.round(nt.tuning / 50); else if (nt.acc && QNAMES[nt.acc] !== undefined) q2 = QNAMES[nt.acc];
          if (q2 && Math.abs(q2) % 2 === 1 && Math.abs(q2) <= 3) { const a2 = Math.trunc(q2 / 2); pit.midi += a2 - pit.alt; pit.alt = a2; pit.qa = q2; } else if (nt.tuning && Math.abs(nt.tuning) >= 1) warn('tuning'); }
        pit.pt = 1; if (nt.tie) pit.tie = 1;
        if (nt.head) pit.hd = nt.head;
        if (nt.fret !== undefined) pit.fret = nt.fret;
        if (nt.str !== undefined) pit.str = nt.str;
        return pit;
      });
      if (!ev.pitches.length) return;
      if (pendSlurS) { ev.slurS = true; pendSlurS = false; } else if (pendSlurE) { ev.slurE = true; pendSlurE = false; }
      if (c.slurS) ev.slurS = true; if (c.slurE) ev.slurE = true;
      for (const sp2 of spans) if (sp2.type === 'Slur' && !sp2.done && sp2.em === mIndex && Math.abs(sp2.ea - vcur[v]) <= 6) { sp2.done = true; ev.slurE = true; }
      if (c.stem) ev.x = { st: c.stem };
      const fg = c.notes.flatMap(n2 => n2.fg || []); if (fg.length) ev.x = Object.assign(ev.x || {}, { fg });
    }
    if (c.hid) ev.x = Object.assign(ev.x || {}, { hid: 1 });
    if (c.art.length) ev.art = c.art;
    if (c.lyrics.length) ev.lyrics = c.lyrics;
    m.events.push(ev); lastEv = ev;
    if (!c.grace) vcur[v] += dur;
  }

  const h = {
    open(name, a) {
      if (rich) { rich++; path.push(name); return; }
      path.push(name); acc = '';
      const p = path[path.length - 2];
      switch (name) {
        case 'museScore': root = true; break;
        case 'Part': part = { staves: [], trackName: '', name: '', shortName: '' }; break;
        case 'Staff':
          if (part && p === 'Part') { const sd = { msId: a.id, nid: staffDefs.length, group: 'pitched', part: part }; part.staves.push(sd); staffDefs.push(sd); staffOf.set(String(a.id), sd); }
          else if (!part) {
            const sd = staffOf.get(String(a.id));
            if (!sd) { curStaff = null; break; }
            curStaff = sd; mIndex = 0; tupStack = []; ott = 0; curTs = [4, 4]; staffHist.length = 0; repPend = 0; sendInfo();
          }
          break;
        case 'StaffType': if (part && part.staves.length) part.staves[part.staves.length - 1].group = a.group || 'pitched'; break;
        case 'bracket': if (part && part.staves.length) { const sd = part.staves[part.staves.length - 1]; const ty = +a.type, span = Math.max(1, +a.span || 1); const sym = ty === 1 ? 'brace' : ty === 3 ? 'line' : 'bracket'; sd.bracket = { sym, span }; } break;
        case 'Instrument': if (part && !part.inst) part.inst = true; break;
        case 'Channel': if (part && !part.chan) { part.chan = true; part.inChan = true; } break;
        case 'program': if (part && part.inChan && part.prog === undefined) part.prog = Math.max(0, Math.min(127, +a.value || 0)); break;
        case 'controller': if (part && part.inChan) { if (+a.ctrl === 7) part.vol = Math.max(0, Math.min(127, +a.value || 0)); else if (+a.ctrl === 10) part.pan = Math.max(0, Math.min(127, +a.value || 0)); else if (+a.ctrl === 91) part.rev = Math.max(0, Math.min(127, +a.value || 0)); else if (+a.ctrl === 93) part.cho = Math.max(0, Math.min(127, +a.value || 0)); } break;
        case 'StringData': if (part) stringData = []; break;
        case 'clef': if (part && path[path.length - 2] === 'Instrument') instClefStaff = a.staff ? +a.staff : 1; break;
        case 'FiguredBass': if (m) fb = []; break;
        case 'FiguredBassItem': if (fb) fbItem = {}; break;
        case 'MeasureRepeat': if (m) repNow = 1; break;
        case 'Accidental': if (note) accSub = ''; break;
        case 'metaTag': acc = ''; meta.__name = a.name; break;
        case 'VBox': case 'HBox': case 'TBox': case 'FBox': vbox++; break;
        case 'Measure': if (curStaff && !m) { openMeasure(); mLen = a.len ? fracOf(a.len) : null; if (mLen && curTs && Math.abs(mLen - curTs[0] / curTs[1]) > 1e-9 && mIndex > 1) { warn('irregular'); } } break;
        case 'voice': if (m) { voiceSeen++; voice = voiceSeen; vcur[Math.min(4, voice)] = 0; } break;
        case 'Chord': if (m) { chord = { type: 'quarter', dots: 0, notes: [], lyrics: [], art: [], grace: null, rest: false }; } break;
        case 'Rest': if (m) { chord = { type: 'quarter', dots: 0, notes: [], lyrics: [], art: [], grace: null, rest: true }; } break;
        case 'acciaccatura': if (chord) chord.grace = 'acc'; break;
        case 'appoggiatura': case 'grace4': case 'grace16': case 'grace32': case 'grace8after': case 'grace16after': case 'grace32after': if (chord) chord.grace = name.endsWith('after') ? 'after' : 'app'; break;
        case 'Note': if (chord && !chord.rest) { note = { pitch: 60 }; chord.notes.push(note); if (curStaff && curStaff.chr) note.chrTrans = curStaff.chr; } break;
        case 'Tie': if (note && !sp) note.tie = 1; break;
        case 'Spanner': sp = { type: a.type || '', next: false, prev: false, sub: '', n: 0, endings: '' }; break;
        case 'next': if (sp) { sp.next = true; sp.hasNext = true; } break;
        case 'prev': if (sp) sp.prev = true; break;
        case 'Lyrics': if (chord) lyr = { v: 1, syl: 'single', text: '' }; break;
        case 'Tuplet': if (m && p !== 'Chord') tup = { act: 3, norm: 2 }; break;
        case 'endTuplet': tupStack.pop(); break;
        case 'Clef': if (m) clef = { c: null }; break;
        case 'KeySig': if (m) keyO = { v: null }; break;
        case 'TimeSig': if (m) timeO = { n: 4, d: 4 }; break;
        case 'Tempo': if (m) tempo = { v: 0 }; break;
        case 'Dynamic': if (m) dyn = { sub: '' }; break;
        case 'Harmony': if (m) harm = { root: null, name: '', base: null }; break;
        case 'BarLine': if (m) bar = { sub: '' }; break;
        case 'startRepeat': if (m) m.barL = 'repeat-start'; break;
        case 'LayoutBreak': break;
        case 'text': if (!vbox || boxText) { rich = 1; acc = ''; } else { rich = 1; acc = ''; } break;
        case 'Text': if (vbox) boxText = { style: '' }; break;
        case 'location': break;
      }
    },
    text(s) { acc += s; },
    close(name) {
      if (rich > 1) { rich--; path.pop(); return; }
      let t = acc; acc = '';
      if (name === 'text' && rich === 1) { rich = 0; t = stripTags(t); } else t = t.trim();
      path.pop();
      const p = path[path.length - 1];
      switch (name) {
        case 'Division': division = +t || 480; break;
        case 'metaTag': if (meta.__name) { meta[meta.__name] = t; meta.__name = null; } break;
        case 'trackName': if (part) { if (p === 'Part') part.trackName = t; else if (p === 'Instrument' && !part.trackName) part.trackName = t; } break;
        case 'name': if (part && p === 'Part') part.name = t; else if (harm && p === 'Harmony') harm.name = t; break;
        case 'longName': if (part && p === 'Instrument' && t) part.name = part.name || t; break;
        case 'shortName': if (part && p === 'Instrument') part.shortName = t; break;
        case 'transposeDiatonic': if (part) part.dia = +t || 0; break;
        case 'transposeChromatic': if (part) part.chr = +t || 0; break;
        case 'Channel': if (part) part.inChan = false; break;
        case 'Instrument': if (part && (part.chr || part.dia)) { part.tw = { dia: part.dia || 0, chr: part.chr || 0 }; for (const sd of part.staves) sd.chr = part.chr || 0; } break;
        case 'Part': {
          // brackets: a staff with a bracket of span n joins itself and the next n-1 staves
          const base = part.staves;
          base.forEach((sd, i) => {
            if (sd.bracket) {
              if (sd.bracket.span > base.length - i) { pendBr.push({ nid: sd.nid, span: sd.bracket.span, sym: sd.bracket.sym, name: part.name || part.trackName }); return; }
              const idx = []; for (let k = 0; k < sd.bracket.span && i + k < base.length; k++) idx.push(base[i + k].nid);
              if (idx.length > 1) { groups.push({ name: part.name || part.trackName, staves: idx, style: sd.bracket.sym, barlines: 1 }); for (let k = 0; k < idx.length - 1; k++) { const t2 = staffDefs[idx[k]]; if (!t2.join) t2.join = sd.bracket.sym; } }
            }
          });
          if (part.staves.length > 1 && !part.staves.some(s => s.bracket)) { /* no explicit bracket: leave the staves unjoined */ }
          finishPart(); break;
        }
        // chord / note
        case 'durationType': if (chord) chord.type = t; break;
        case 'dots': if (chord) chord.dots = Math.max(0, Math.min(3, +t || 0)); break;
        case 'duration': if (chord && chord.rest) chord.measDur = fracOf(t); break;
        case 'pitch': if (note && p === 'Note') note.pitch = +t; break;
        case 'tpc': if (note && p === 'Note') note.tpc = +t; break;
        case 'tpc2': if (note && p === 'Note') note.tpc2 = +t; break;
        case 'fret': if (note && p === 'Note') note.fret = +t; break;
        case 'string': if (note && p === 'Note') note.strRaw = +t; else if (stringData && p === 'StringData') stringData.push(+t); break;
        case 'headGroup': if (note && HEADS[t]) note.head = HEADS[t]; break;
        case 'StemDirection': if (chord) chord.stem = t === 'up' ? 'u' : t === 'down' ? 'd' : undefined; break;
        case 'Note': {
          if (note && note.strRaw !== undefined && note.fret !== undefined) { note.str = note.strRaw + 1; }
          note = null; break;
        }
        case 'Chord': if (chord && !chord.rest) finishChord(false); else chord = null; break;
        case 'Rest': if (chord && chord.rest) finishChord(true); else chord = null; break;
        case 'Fermata': if (chord) chord.art.push('fermata'); break;
        case 'Arpeggio': if (chord) chord.art.push('arpeggiate'); break;
        case 'Articulation': if (chord) { const a = artOf(chord.sub); if (a) chord.art.push(a); chord.sub = ''; } break;
        case 'subtype': {
          if (p === 'Articulation' || p === 'Ornament') { if (chord) { const a = artOf(t); if (a) chord.art.push(a); } }
          else if (p === 'Fermata') { /* above/below only */ }
          else if (p === 'Accidental' && note) note.acc = t.toLowerCase();
          else if (/^Tremolo/.test(p)) { if (chord) { const mm = /^[rc](\d+)$/.exec(t); const n = mm ? { 8: 1, 16: 2, 32: 3, 64: 4 }[+mm[1]] : 0; if (n) chord.art.push('tremolo-' + n); } }
          else if (p === 'Dynamic' && dyn) dyn.sub = t;
          else if (p === 'BarLine' && bar) bar.sub = t;
          else if (sp && (p === 'HairPin' || p === 'Ottava' || p === 'Pedal')) sp.sub = t;
          break;
        }
        // lyrics
        case 'no': if (lyr && p === 'Lyrics') lyr.v = (+t || 0) + 1; break;
        case 'syllabic': if (lyr) lyr.syl = t; break;
        case 'ticks': case 'ticks_f': if (lyr && p === 'Lyrics' && +t > 0) lyr.ext = 1; break;
        case 'visible': if (+t === 0 && chord && (p === 'Chord' || p === 'Rest')) chord.hid = 1; break;
        case 'tuning': if (note && p === 'Note') note.tuning = +t || 0; break;
        case 'digit': if (fbItem) fbItem.digit = t; break;
        case 'prefix': if (fbItem) fbItem.pre = +t || 0; break;
        case 'suffix': if (fbItem) fbItem.suf = +t || 0; break;
        case 'FiguredBassItem': if (fb && fbItem) { const A = ['', 'bb', 'b', 'n', '#', 'x', '', '']; const tx = (A[fbItem.pre || 0] || '') + (fbItem.digit || '') + ((fbItem.suf || 0) < 6 ? (A[fbItem.suf || 0] || '') : ''); if (tx) fb.push(tx); } fbItem = null; break;
        case 'FiguredBass': if (fb && m && fb.length) m.events.push({ at: vcur[Math.min(4, voice)], k: 'o', o: { t: 'fb', f: fb } }); fb = null; break;
        case 'defaultClef': if (part && part.staves.length) part.staves[part.staves.length - 1].defClef = t; break;
        case 'clef': if (part && p === 'Instrument' && part.staves[instClefStaff - 1]) part.staves[instClefStaff - 1].defClef = part.staves[instClefStaff - 1].defClef || t; break;
        case 'MeasureRepeat': if (m && p) { /* repNow set on open */ } break;
        case 'StringData': if (part && stringData) { part.tuning = stringData; } stringData = null; break;
        case 'mode': if (keyO && p === 'KeySig') keyO.mode = t; break;
        case 'custom': if (keyO) { warn('custom key'); } break;
        case 'pageWidth': if (p === 'Style') page.w = +(+t * 25.4).toFixed(1); break;
        case 'pageHeight': if (p === 'Style') page.h = +(+t * 25.4).toFixed(1); break;
        case 'pageOddLeftMargin': case 'pageEvenLeftMargin': if (p === 'Style' && page.ml === undefined) page.ml = +(+t * 25.4).toFixed(1); break;
        case 'pageOddRightMargin': break;
        case 'pageEvenTopMargin': case 'pageOddTopMargin': if (p === 'Style' && page.mt === undefined) page.mt = +(+t * 25.4).toFixed(1); break;
        case 'pageEvenBottomMargin': case 'pageOddBottomMargin': if (p === 'Style' && page.mb === undefined) page.mb = +(+t * 25.4).toFixed(1); break;
        case 'Spatium': case 'spatium': if (p === 'Style' && +t > 0.3 && +t < 6) page.staff = +(4 * +t).toFixed(2); break;
        case 'concertPitch': if (p === 'Style' && +t === 1) conc = 1; break;
        case 'text_': break;
        // tuplets
        case 'normalNotes': if (tup) tup.norm = +t || 2; break;
        case 'actualNotes': if (tup) tup.act = +t || 3; break;
        case 'Tuplet': if (tup) { tupStack.push(tup); tup = null; } break;
        // measure-level state
        case 'sigN': if (timeO) timeO.n = +t || 4; break;
        case 'sigD': if (timeO) timeO.d = +t || 4; break;
        case 'TimeSig': if (timeO && m) { m.time = [timeO.n, timeO.d]; curTs = [timeO.n, timeO.d]; if (timeO.sym) m.x.tsd = timeO.sym; } timeO = null; break;
        case 'accidental': case 'concertKey': case 'actualKey': if (keyO && p === 'KeySig') { if (name === 'actualKey') keyO.a = +t || 0; else if (name === 'concertKey') keyO.c = +t || 0; else keyO.v = +t || 0; } break;
        case 'KeySig': if (keyO && m) { const kv = (curStaff && curStaff.chr && keyO.a !== undefined) ? keyO.a : (keyO.c !== undefined ? keyO.c : (keyO.v ?? keyO.a ?? 0)); m.key = Math.max(-7, Math.min(7, kv)); if (keyO.mode && !/^(none|major|ionian)$/i.test(keyO.mode)) m.x.km = keyO.mode.toLowerCase(); } keyO = null; break;
        case 'concertClefType': if (clef) clef.c = clef.c || t; break;
        case 'transposingClefType': if (clef) clef.c = t; break;
        case 'clefType': if (clef) clef.c = clef.c || t; break;
        case 'Clef': if (clef && m) {
          const cd = CLEFS[clef.c || 'G']; if (cd) {
            const co = { sign: cd[0], line: cd[1], oct: cd[2] };
            if (mIndex === 1 && vcur[1] === 0 && curStaff && !curStaff.clefSet) { curStaff.clefSet = true; curStaff.clef = co; queue.push({ t: 'staffmeta', id: curStaff.nid, clef: co }); }
            else if (vcur[Math.min(4, voice)] === 0) m.clef = co; else pendClef = co;
          }
        } clef = null; break;
        case 'tempo': if (tempo) tempo.v = +t || 0; break;
        case 'Tempo': if (tempo && m && tempo.v > 0) m.tempo = { bpm: Math.round(tempo.v * 60 * 100) / 100, base: 'quarter', dots: 0 }; tempo = null; break;
        case 'Dynamic': if (dyn && m) { const d = dyn.sub || dyn.text; if (DYNS.has(d)) m.events.push({ at: vcur[Math.min(4, voice)], k: 'dyn', v: d }); else if (d) m.events.push({ at: vcur[Math.min(4, voice)], k: 'text', v: d, x: { y: -1 } }); } dyn = null; break;
        case 'StaffText': case 'SystemText': case 'Expression': case 'PlayTechAnnotation': case 'TempoText': break;
        case 'RehearsalMark': break;
        case 'root': if (harm) harm.root = +t; break;
        case 'base': if (harm) harm.base = +t; break;
        case 'Harmony': if (harm && m) {
          const nm = (x) => { const s = spellFifths(x - 14, 60); return s.step + (s.alt > 0 ? '#'.repeat(s.alt) : s.alt < 0 ? 'b'.repeat(-s.alt) : ''); };
          let sym, r = '';
          if (harm.root !== null && !Number.isNaN(harm.root)) { r = nm(harm.root); if (!harm.name && harm.text) { sym = harm.text; harm.name = harm.text.slice(r.length); } else sym = r + harm.name; } else { harm.name = harm.name || harm.text || ''; sym = harm.name; }
          const o = { t: 'chord', s: sym + (harm.base !== null && !Number.isNaN(harm.base) && harm.base !== undefined ? '/' + nm(harm.base) : ''), r: r || sym, q: harm.name };
          if (sym) m.events.push({ at: vcur[Math.min(4, voice)], k: 'o', o });
        } harm = null; break;
        case 'endRepeat': if (m) { m.bar = 'repeat-end'; const n = +t; if (n > 2) m.rep = n; } break;
        case 'BarLine': if (bar && m) { const b = BARS[bar.sub]; if (b === 'repeat-end') m.bar = 'repeat-end'; else if (b && m.bar !== 'repeat-end') m.bar = b; if (bar.sub === 'start-repeat') m.barL = 'repeat-start'; } bar = null; break;
        case 'multiMeasureRest': if (m) m.x.mmr = +t || 1; break;
        case 'label': if (p === 'Marker' && m) { const l = t.toLowerCase(); const f = l === 'segno' || l === 'varsegno' ? 'segno' : l === 'codab' || l === 'varcodab' || l === 'codetta' ? 'coda' : l === 'fine' ? 'fine' : /^(to ?coda|coda|varcoda)$/.test(l) ? 'tocoda' : null; if (f) m.events.push({ at: 0, k: 'o', o: { t: 'flow', f } }); } break;
        case 'jumpTo': if (p === 'Jump') h.__jump = { to: t.toLowerCase(), until: '' }; break;
        case 'playUntil': if (p === 'Jump' && h.__jump) h.__jump.until = t.toLowerCase(); break;
        case 'Jump': if (h.__jump && m) { const j = h.__jump; const base = /segno/.test(j.to) ? 'ds' : 'dc'; const f = /coda/.test(j.until) ? base + 'alcoda' : /fine/.test(j.until) ? base + 'alfine' : base; m.events.push({ at: vcur[1], k: 'o', o: { t: 'flow', f } }); } h.__jump = null; break;
        // spanners
        case 'endings': if (sp) sp.endings = t; break;
        case 'measures': if (sp && p === 'location') { sp.n = Math.abs(+t || 0); if (sp.next) sp.k = +t || 0; } break;
        case 'fractions': if (sp && p === 'location' && sp.next) sp.f = fracOf(t); break;
        case 'Spanner': if (sp) { applySpanner(sp); } sp = null; break;
        case 'text': {
          if (lyr && p === 'Lyrics') { lyr.text += t; }
          else if (dyn && p === 'Dynamic') dyn.text = t;
          else if (note && p === 'Fingering') (note.fg = note.fg || []).push(t);
          else if (boxText && vbox) { if (!boxText.text) boxText.text = t; }
          else if (m && (p === 'StaffText' || p === 'SystemText' || p === 'Expression' || p === 'PlayTechAnnotation' || p === 'TempoText' || p === 'Text')) { if (t) m.events.push({ at: vcur[Math.min(4, voice)], k: 'text', v: t }); }
          else if (m && p === 'RehearsalMark') { if (t) m.events.push({ at: vcur[Math.min(4, voice)], k: 'o', o: { t: 'rehearsal', txt: t } }); }
          else if (harm && p === 'Harmony') harm.text = t;
          break;
        }
        case 'style': if (boxText) boxText.style = t; break;
        case 'Lyrics': if (lyr && chord) { if (lyr.text) chord.lyrics.push({ v: lyr.v, text: lyr.text, syl: lyr.syl, ext: lyr.ext }); } lyr = null; break;
        case 'Text': if (vbox && boxText) { const s = boxText.style.toLowerCase(), tx = boxText.text || ''; if (tx) { if (s === 'title' && !meta.workTitle) info.title = info.title || tx; else if (s === 'composer') info.composer = info.composer || tx; else if (s === 'lyricist') info.lyricist = info.lyricist || tx; else if (s === 'subtitle') info.x.subtitle = info.x.subtitle || tx; } } boxText = null; break;
        case 'VBox': case 'HBox': case 'TBox': case 'FBox': vbox = Math.max(0, vbox - 1); break;
        case 'subtype_': break;
        case 'LayoutBreak': break;
        case 'Measure': if (m) { flushMeasure(); } break;
        case 'Staff': if (!part && curStaff) { if (m) flushMeasure(); curStaff = null; } break;
      }
      // LayoutBreak subtype handled in subtype: need parent
      if (name === 'LayoutBreak') { /* nothing: see subtype below */ }
    },
  };
  // layout breaks: <LayoutBreak><subtype>line|page</subtype></LayoutBreak> sits in the measure that ends the system
  const baseClose = h.close;
  h.close = (name) => {
    if (name === 'subtype' && path[path.length - 2] === 'LayoutBreak') { const t = acc.trim(); if (m) pendBreak = Object.assign(pendBreak || {}, t === 'page' ? { pb: 1 } : t === 'line' ? { sb: 1 } : {}); }
    baseClose(name);
  };

  function applySpanner(s) {
    if (!m) return;
    const v = Math.min(4, voice), at = vcur[v];
    const mk = o => m.events.push({ at, k: 'o', o });
    const loc = s.next && (s.f !== undefined || s.k !== undefined);
    const reg = (type, extra) => { const k = s.k || 0, f = Math.round((s.f || 0) * WHOLE); spans.push(Object.assign({ type, sm: mIndex, sa: at, em: mIndex + k, ea: k ? f : at + f, done: false }, extra)); };
    const live = type => spans.some(x => x.type === type && !x.done && x.em >= mIndex);
    switch (s.type) {
      case 'Tie': if (s.next && note) note.tie = 1; break;
      case 'Slur':
        if (s.next) { if (chord && !chord.rest) chord.slurS = true; else pendSlurS = true; if (loc) reg('Slur'); }
        else if (s.prev && !live('Slur')) { if (chord && !chord.rest) chord.slurE = true; else pendSlurE = true; }
        break;
      case 'HairPin': case 'Pedal': {
        const hp = s.type === 'HairPin', of = hp ? 'hairpin' : 'pedal';
        if (s.next) { mk(hp ? { t: 'hairpin', dir: /^(1|3)$/.test(s.sub) || /decresc|dim/i.test(s.sub) ? '>' : '<', len: -1 } : { t: 'pedal', len: -1 }); if (loc) reg(of); }
        else if (s.prev && !live(of)) mk({ t: 'end', of });
        break;
      }
      case 'Ottava':
        if (s.next) {
          const q = String(s.sub || '8va').toLowerCase(); const n = /22/.test(q) ? 22 : /15/.test(q) ? 15 : 8;
          const sg = /vb|mb/.test(q) ? -1 : 1; const sh = sg * { 8: 12, 15: 24, 22: 36 }[n];
          if (loc) reg('Ottava', { shift: sh }); else ott = sg * n;
          mk({ t: 'ottava', n: sg * n, len: -1 }); if (loc) reg('OttavaEnd');
        } else if (s.prev && !live('OttavaEnd')) { ott = 0; mk({ t: 'end', of: 'ottava' }); }
        break;
      case 'Volta': if (s.next) { const nums = String(s.endings || '').match(/\d+/g); if (nums) { m.ending = nums.join(','); voltaNums = m.ending; voltaLeft = Math.max(0, (s.n || 1) - 1); } } break;
      case 'Trill': if (s.next && chord && !chord.rest) chord.art.push('trill-mark'); break;
      case 'Glissando': if (s.next) mk({ t: 'gliss', len: -1 }); else if (s.prev) mk({ t: 'end', of: 'gliss' }); break;
      default: if (s.next || !s.prev) warn('spanner'); break;
    }
  }
  // spanners with a known end (hairpin, pedal, ottava): write the stop mark where the end is
  function closeSpans() {
    for (const sp2 of spans) {
      if (sp2.done || sp2.em !== mIndex) continue;
      const of = { hairpin: 'hairpin', pedal: 'pedal', OttavaEnd: 'ottava' }[sp2.type];
      if (of) { sp2.done = true; m.events.push({ at: Math.min(sp2.ea, WHOLE * 8), k: 'o', o: { t: 'end', of } }); }
    }
  }

  const sax = new Sax(h);
  let any = false;
  for await (const s of textChunksOf(chunks)) {
    sax.feed(s); any = true;
    if (queue.length) { const q = queue.splice(0); for (const it of q) yield it; }
  }
  if (!any || !root) throw new ConvertError(BAD_FILE);
  sendInfo();
  if (warnSet.size) info.x.warn = ['Some MuseScore items were skipped'];
  if (queue.length) { const q = queue.splice(0); for (const it of q) yield it; }
}
