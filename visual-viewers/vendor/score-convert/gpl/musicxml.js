// SPDX-License-Identifier: GPL-3.0-or-later
// MusicXML reader (score-partwise and score-timewise), streaming. Written fresh for HMP from the public MusicXML documentation.
// One XML measure of one part is held at a time. Yields neutral items {t:'info'|'staff'|'m'} like nwctxt.js.
import { WHOLE, ConvertError, BAD_FILE, textChunksOf, pitchOf, STEPS } from './common.js';
import { Sax } from './xml-sax.js';

const TYPES = { whole: 1, half: 2, quarter: 4, eighth: 8, '16th': 16, '32nd': 32, '64th': 64, '128th': 128, '256th': 256, '512th': 512, '1024th': 1024, breve: 0.5, long: 0.25, maxima: 0.125 };
const STEP_DIA = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const DYN = new Set(['p', 'pp', 'ppp', 'pppp', 'f', 'ff', 'fff', 'ffff', 'mp', 'mf', 'sf', 'sfz', 'sffz', 'fp', 'rf', 'rfz', 'fz', 'sfp', 'n']);

const KIND_TEXT = { major: '', minor: 'm', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7', 'diminished-seventh': 'dim7', 'augmented-seventh': '7#5', 'half-diminished': 'm7b5', 'major-minor': 'm(maj7)', 'major-sixth': '6', 'minor-sixth': 'm6', 'dominant-ninth': '9', 'major-ninth': 'maj9', 'minor-ninth': 'm9', 'dominant-11th': '11', 'dominant-13th': '13', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4', power: '5', none: '' };
const HEAD_OF = { x: 'x', diamond: 'diamond', triangle: 'tri-up', 'inverted triangle': 'tri-down', slash: 'slash', square: 'square', 'circle-x': 'circle-x', 'back slashed': 'back-slash', slashed: 'slashed', none: 'none', cross: 'plus', 'cluster': 'normal', 'normal': 'normal', 'do': 'tri-up', 'la': 'square' };
const BARSTYLE = { dashed: 'dashed', dotted: 'dotted', heavy: 'heavy', 'heavy-heavy': 'heavy-heavy', tick: 'tick', short: 'short', none: 'invisible', 'light-light': 'double', 'light-heavy': 'final', 'heavy-light': 'section' };
const ART_CONT = new Set(['articulations', 'ornaments', 'technical']);
const ART_NAMES = new Set(['accent', 'strong-accent', 'staccato', 'tenuto', 'staccatissimo', 'detached-legato', 'breath-mark', 'caesura', 'stress', 'unstress', 'soft-accent', 'spiccato', 'doit', 'falloff', 'plop', 'scoop', 'trill-mark', 'mordent', 'inverted-mordent', 'turn', 'inverted-turn', 'delayed-turn', 'schleifer', 'tremolo', 'up-bow', 'down-bow', 'harmonic', 'open-string', 'stopped', 'snap-pizzicato', 'bend', 'heel', 'toe', 'tap', 'thumb-position']);
const fl = (steps, alter) => (steps || '') + (alter > 0 ? '#'.repeat(alter) : alter < 0 ? 'b'.repeat(-alter) : '');

export async function* parseMusicXml(chunks) {
  const queue = [];
  let kind = null; // 'partwise' | 'timewise'
  const info = { t: 'info', title: '', composer: '', lyricist: '', copyright: '', x: {} };
  const partMidi = new Map(), partAbbr = new Map(), groups = []; let curGroup = null, curHarm = null, curFb = null, curKeyStep = null, curStaffDet = null, curMidi = null, pageDef = null;
  let infoSent = false, pgMm = 0, pgTen = 0;
  const partNames = new Map(), groupStack = [], partJoin = new Map(); let groupSym = '', lastScorePart = null;
  const staffIds = new Map(); // "part#staff" -> id
  let nextId = 0;
  const parts = new Map(); // part id -> state
  const path = [];
  let txt = '';
  let curScorePart = null, curCreator = null, curPart = null, curMeasure = null, curNote = null, curDir = null, curAttr = null, curLyric = null, curBar = null;
  let measureCount = new Map(); // part -> next measure index

  const sendInfo = () => { if (!infoSent) { infoSent = true; queue.push(info); } };
  function partState(id) {
    let p = parts.get(id);
    if (!p) { p = { id, divisions: 1, fifths: null, time: null, clefs: new Map(), staves: 1, made: new Set(), meas: null, cursor: 0, last: null, tempoPending: null, transpose: 0 }; parts.set(id, p); }
    return p;
  }
  function staffId(p, no) {
    const key = p.id + '#' + no;
    let id = staffIds.get(key);
    if (id === undefined) {
      id = nextId++; staffIds.set(key, id);
      sendInfo();
      const base = partNames.get(p.id) || ('Part ' + p.id);
      const clef = p.clefs.get(no) || p.clefs.get(1) || { sign: 'G', line: 2, oct: 0 };
      const md = partMidi.get(p.id) || {}, x = {};
      if (partAbbr.get(p.id)) x.abbr = partAbbr.get(p.id);
      if (md.vol !== undefined) x.vol = md.vol; if (md.pan !== undefined) x.pan = md.pan; if (md.ch !== undefined) x.ch = md.ch;
      if (p.tw) x.tw = p.tw;
      if (p.staves > 1 && no === 1) x.join = 'brace'; else if (partJoin.has(p.id) && no === p.staves) x.join = partJoin.get(p.id);
      queue.push({ t: 'staff', id, name: p.staves > 1 ? `${base} (${no})` : base, clef, patch: md.prog || 0, transpose: p.transpose, instrument: partNames.get(p.id) || '', group: p.id, x, brace: p.staves > 1 && no === 1 ? 1 : undefined });
    }
    return id;
  }
  function measOf(p, no) {
    let m = p.meas.get(no);
    if (!m) { m = { t: 'm', staff: staffId(p, no), n: p.mIndex, time: null, key: null, tempo: null, clef: null, bar: null, barL: null, ending: null, events: [], x: {} }; p.meas.set(no, m); }
    return m;
  }
  const ticks = (p, d) => Math.round(d * WHOLE / (4 * p.divisions));

  function soundFlows(a) {
    const out = [];
    if (a.dacapo === 'yes') out.push('dc'); if (a.dalsegno) out.push('ds'); if (a.fine) out.push('fine'); if (a.tocoda) out.push('tocoda'); if (a.segno) out.push('segno'); if (a.coda) out.push('coda');
    for (const f of out) { const o = { t: 'flow', f }; if (curDir) curDir.marks.push(o); else if (curPart?.meas) measOf(curPart, 1).events.push({ at: curPart.cursor, k: 'o', o }); }
  }
  const h = {
    open(name, a) {
      path.push(name); txt = '';
      const par = path[path.length - 2];
      switch (name) {
        case 'score-partwise': kind = 'partwise'; break;
        case 'score-timewise': kind = 'timewise'; break;
        case 'score-part': curScorePart = a.id; break;
        case 'creator': curCreator = a.type || ''; break;
        case 'part': if (kind === 'partwise') { sendInfo(); curPart = partState(a.id); measureCount.set(a.id, 0); } else curPart = partState(a.id); break;
        case 'measure': {
          sendInfo();
          if (kind === 'partwise') { curMeasure = { number: a.number }; if (curPart) { curPart.meas = new Map(); curPart.cursor = 0; curPart.last = null; curPart.mIndex = measureCount.get(curPart.id); } }
          else curMeasure = { number: a.number, tw: true };
          break;
        }
        case 'note': curNote = { grace: false, chord: false, rest: false, dur: null, ticksDur: null, type: null, dots: 0, tuplet: null, voice: 1, staff: 1, tie: 0, pitch: null, lyrics: [], art: [], slur: false, tiedN: 0, cue: false, fg: [], hd: null, stem: null, str: null, fret: null }; break;
        case 'grace': if (curNote) { curNote.grace = true; curNote.graceType = a['steal-time-previous'] ? 'after' : a.slash === 'yes' ? 'acc' : 'app'; } break;
        case 'chord': if (curNote) curNote.chord = true; break;
        case 'rest': if (curNote) curNote.rest = true; break;
        case 'pitch': if (curNote) curNote.pitch = { step: 'C', alter: 0, octave: 4 }; break;
        case 'dot': if (curNote) curNote.dots++; break;
        case 'tie': if (curNote) curNote.tie |= a.type === 'start' ? 1 : a.type === 'stop' ? 2 : 0; break;
        case 'tied': if (curNote) curNote.tiedN |= a.type === 'start' ? 1 : a.type === 'stop' ? 2 : 0; break;
        case 'slur': if (curNote) { if (a.type === 'start') curNote.slurS = true; else if (a.type === 'stop') curNote.slurE = true; } break;
        case 'staccato': case 'accent': case 'tenuto': case 'strong-accent': case 'detached-legato': case 'staccatissimo': if (curNote) curNote.art.push(name === 'strong-accent' ? 'marcato' : name); break;
        case 'lyric': curLyric = { v: +a.number || 1, syl: 'single', text: '' }; break;
        case 'attributes': curAttr = { clefs: [], key: null, time: null }; break;
        case 'clef': if (curAttr) curAttr.curClef = { no: +a.number || 1, sign: 'G', line: null, oct: 0 }; break;
        case 'key': if (curAttr) curAttr.curKey = { fifths: 0 }; break;
        case 'time': if (curAttr) curAttr.curTime = { b: 4, bt: 4, sym: a.symbol || '' }; break;
        case 'direction': curDir = { staff: 1, marks: [], dyn: [], words: [], tempo: null, bpm: null, unit: 'quarter', dots: 0, tempoWords: false }; break;
        case 'sound': soundFlows(a); if (curDir && a.tempo) curDir.tempo = +a.tempo; else if (a.tempo && curPart && curPart.meas) { /* sound outside direction */ const m = measOf(curPart, 1); m.tempo = { bpm: +a.tempo, base: 'quarter', dots: 0 }; } break;
        case 'barline': curBar = { loc: a.location || 'right', style: '', repeat: '', ending: '' }; break;
        case 'repeat': if (curBar) curBar.repeat = a.direction; break;
        case 'ending': if (curBar && a.type === 'start') curBar.ending = a.number || ''; break;
        case 'backup': case 'forward': break;
        case 'time-modification': break;
        case 'part-group': if (a.type === 'start') groupStack.push({ sym: '', parts: [] }); else if (a.type === 'stop') { const g = groupStack.pop(); if (g && /^(brace|bracket|line)$/.test(g.sym)) g.parts.slice(0, -1).forEach(id => partJoin.set(id, g.sym)); } break;
        case 'midi-instrument': curMidi = {}; break;
        case 'wedge': if (curDir) { if (a.type === 'stop') curDir.marks.push({ t: 'end', of: 'hairpin' }); else if (a.type === 'crescendo' || a.type === 'diminuendo') curDir.marks.push({ t: 'hairpin', dir: a.type === 'crescendo' ? '<' : '>', len: -1 }); } break;
        case 'octave-shift': if (curDir) { const sz = +a.size || 8; if (a.type === 'stop') curDir.marks.push({ t: 'end', of: 'ottava' }); else if (a.type === 'up' || a.type === 'down') curDir.marks.push({ t: 'ottava', n: (a.type === 'down' ? 1 : -1) * (sz >= 22 ? 22 : sz >= 15 ? 15 : 8), len: -1 }); } break;
        case 'pedal': if (curDir) { if (a.type === 'stop' || a.type === 'change') curDir.marks.push({ t: 'end', of: 'pedal' }); if (a.type === 'start' || a.type === 'change') curDir.marks.push({ t: 'pedal', len: -1, ...(a.line === 'yes' ? { style: 'line' } : {}) }); } break;
        case 'segno': case 'coda': if (par === 'direction-type' && curDir) curDir.marks.push({ t: 'flow', f: name }); break;
        case 'harmony': curHarm = { r: '', ra: 0, k: '', kt: null, b: '', ba: 0, staff: 1 }; break;
        case 'kind': if (curHarm) curHarm.kt = a.text ?? null; break;
        case 'figured-bass': curFb = []; break;
        case 'staff-details': curStaffDet = { no: +a.number || 1, lines: null, type: null, tuning: [] }; break;
        case 'staff-tuning': if (curStaffDet) curStaffDet.tun = { line: +a.line, step: 'C', oct: 4 }; break;
        case 'print': if (curPart?.meas) { const m0 = measOf(curPart, 1); if (a['new-system'] === 'yes') m0.x.sb = 1; if (a['new-page'] === 'yes') m0.x.pb = 1; } break;
        case 'cue': if (curNote) curNote.cue = true; break;
        case 'tremolo': if (curNote) curNote.tremType = a.type || 'single'; break;
        case 'fermata': if (curNote) curNote.art.push('fermata'); break;
        case 'arpeggiate': case 'non-arpeggiate': if (curNote) curNote.art.push(name); break;
        case 'glissando': case 'slide': if (curNote && a.type === 'start') curNote.art.push(name); break;
        case 'multiple-rest': break;
        case 'measure-style': break;
        default:
          if (ART_CONT.has(par) && ART_NAMES.has(name) && name !== 'tremolo' && curNote) curNote.art.push(name);
          if (par === 'dynamics' && curDir && DYN.has(name)) curDir.dyn.push(name);
      }
    },
    text(s) { txt += s; },
    close(name) {
      const t = txt.trim(); txt = '';
      const par = path[path.length - 2];
      path.pop();
      const p = curPart;
      switch (name) {
        case 'work-title': if (!info.title) info.title = t; break;
        case 'movement-title': if (!info.title || par === 'score-partwise') info.title = info.title || t; break;
        case 'creator': if (curCreator === 'composer') info.composer = t; else if (curCreator === 'lyricist') info.lyricist = t; curCreator = null; break;
        case 'rights': info.copyright = info.copyright ? info.copyright + ' ' + t : t; break;
        case 'part-name': if (par === 'score-part' && curScorePart) partNames.set(curScorePart, t); break;
        case 'score-part': if (curScorePart) for (const g of groupStack) g.parts.push(curScorePart); lastScorePart = curScorePart; curScorePart = null; break;
        case 'group-symbol': if (groupStack.length) groupStack[groupStack.length - 1].sym = t; break;
        case 'part-abbreviation': if (par === 'score-part' && curScorePart) partAbbr.set(curScorePart, t); break;
        case 'midi-channel': if (curMidi) curMidi.ch = Math.max(0, Math.min(15, (+t || 1) - 1)); break;
        case 'midi-program': if (curMidi) curMidi.prog = Math.max(0, Math.min(127, (+t || 1) - 1)); break;
        case 'volume': if (curMidi) curMidi.vol = Math.round(Math.max(0, Math.min(100, +t || 0)) * 1.27); break;
        case 'pan': if (curMidi) curMidi.pan = Math.round(64 + Math.max(-90, Math.min(90, +t || 0)) * 63 / 90); break;
        case 'midi-instrument': if (curMidi && curScorePart) partMidi.set(curScorePart, Object.assign(partMidi.get(curScorePart) || {}, curMidi)); curMidi = null; break;
        case 'rehearsal': if (curDir) curDir.marks.push({ t: 'rehearsal', txt: t }); break;
        case 'root-step': if (curHarm) curHarm.r = t; break;
        case 'root-alter': if (curHarm) curHarm.ra = Math.round(+t || 0); break;
        case 'bass-step': if (curHarm) curHarm.b = t; break;
        case 'bass-alter': if (curHarm) curHarm.ba = Math.round(+t || 0); break;
        case 'kind': if (curHarm) curHarm.k = t; break;
        case 'harmony': if (curHarm && p?.meas) {
          const txtK = curHarm.kt !== null ? curHarm.kt : (KIND_TEXT[curHarm.k] ?? curHarm.k);
          const sym = fl(curHarm.r, curHarm.ra) + txtK + (curHarm.b ? '/' + fl(curHarm.b, curHarm.ba) : '');
          measOf(p, curHarm.staff).events.push({ at: p.cursor, k: 'o', o: { t: 'chord', s: sym, r: fl(curHarm.r, curHarm.ra), q: txtK, ...(curHarm.b ? { b: fl(curHarm.b, curHarm.ba) } : {}) } });
        } curHarm = null; break;
        case 'figure-number': if (curFb) curFb.push(t); break;
        case 'figured-bass': if (curFb && p?.meas) measOf(p, 1).events.push({ at: p.cursor, k: 'o', o: { t: 'fb', f: curFb } }); curFb = null; break;
        case 'staff-lines': if (curStaffDet) curStaffDet.lines = +t || 5; break;
        case 'staff-type': if (curStaffDet) curStaffDet.type = t; break;
        case 'tuning-step': if (curStaffDet?.tun) curStaffDet.tun.step = t; break;
        case 'tuning-octave': if (curStaffDet?.tun) curStaffDet.tun.oct = +t; break;
        case 'staff-tuning': if (curStaffDet?.tun) { curStaffDet.tuning.push(curStaffDet.tun); curStaffDet.tun = null; } break;
        case 'staff-details': if (curStaffDet && p) {
          const id = staffId(p, curStaffDet.no); const d = curStaffDet; const x = {};
          if (d.lines && d.lines !== 5) x.lines = d.lines;
          if (d.tuning.length) x.tab = { strings: d.tuning.sort((a1, b1) => a1.line - b1.line).map(u => u.step + u.oct) };
          if (d.type === 'alternate' || d.type === 'cue' || d.type === 'ossia') x.size = 70;
          if (id !== undefined && Object.keys(x).length) queue.push({ t: 'staffmeta', id, x });
        } curStaffDet = null; break;
        case 'fingering': if (curNote) curNote.fg.push(t); break;
        case 'string': if (curNote && par === 'technical') curNote.str = +t || null; break;
        case 'fret': if (curNote && par === 'technical') curNote.fret = +t; break;
        case 'notehead': if (curNote) curNote.hd = HEAD_OF[t] || null; break;
        case 'stem': if (curNote && par === 'note') curNote.stem = t === 'up' ? 'u' : t === 'down' ? 'd' : t === 'none' ? 'n' : null; break;
        case 'tremolo': if (curNote) curNote.art.push('tremolo-' + Math.max(1, Math.min(5, +t || 3))); break;
        case 'diatonic': if (p && par === 'transpose') p.tdia = +t || 0; break;
        case 'octave-change': if (p && par === 'transpose') p.toct = +t || 0; break;
        case 'transpose': if (p) { p.tw = { dia: p.tdia || 0, chr: p.transpose || 0 }; if (p.toct) p.tw.oct = p.toct; for (let i = 1; i <= p.staves; i++) { const id = staffIds.get(p.id + '#' + i); if (id !== undefined) queue.push({ t: 'staffmeta', id, transpose: p.transpose + (p.toct || 0) * 12, x: { tw: p.tw } }); } } break;
        case 'mode': if (curAttr?.curKey) curAttr.curKey.mode = t; break;
        case 'key-step': curKeyStep = t; break;
        case 'key-alter': if (curAttr?.curKey && curKeyStep) { (curAttr.curKey.ka ||= [0, 0, 0, 0, 0, 0, 0])[STEP_DIA[curKeyStep]] = Math.round(+t || 0); curKeyStep = null; } break;
        case 'page-height': if (par === 'page-layout') (info.x.page ||= {}).h = +t; break;
        case 'page-width': if (par === 'page-layout') (info.x.page ||= {}).w = +t; break;
        case 'left-margin': case 'right-margin': case 'top-margin': case 'bottom-margin': if (par === 'page-margins') (info.x.page ||= {})['m' + name[0]] = +t; break;
        case 'millimeters': pgMm = +t || 0; break;
        case 'tenths': if (par === 'scaling') pgTen = +t || 0; break;
        case 'defaults': if (info.x.page) { // tenths -> millimetres, size and orientation guessed from the dimensions
          const pg = info.x.page, mm = pgMm > 0 ? pgMm : 7, k = mm / (pgTen > 0 ? pgTen : 40), r1 = v => +(v * k).toFixed(1);
          for (const key of ['w', 'h', 'ml', 'mr', 'mt', 'mb']) if (pg[key] !== undefined) pg[key] = r1(pg[key]);
          pg.staff = mm;
          if (pg.w > 0 && pg.h > 0) {
            const a = Math.min(pg.w, pg.h), b = Math.max(pg.w, pg.h);
            const sz = [['a4', 210, 297], ['letter', 215.9, 279.4], ['legal', 215.9, 355.6], ['a3', 297, 420]].find(z => Math.abs(z[1] - a) < 3 && Math.abs(z[2] - b) < 3);
            pg.size = sz ? sz[0] : 'custom'; pg.orient = pg.w > pg.h ? 'l' : 'p';
          } else delete info.x.page;
        } break;
        case 'measure-style': break;
        case 'multiple-rest': if (p?.meas) measOf(p, 1).x.mmr = +t || 1; break;
        case 'divisions': if (p && par === 'attributes') p.divisions = Math.max(1, +t || 1); break;
        case 'fifths': if (curAttr?.curKey) curAttr.curKey.fifths = +t || 0; break;
        case 'key': if (curAttr?.curKey && par === 'attributes') { curAttr.key = curAttr.curKey; curAttr.curKey = null; } break;
        case 'beats': if (curAttr?.curTime) { const all = (t.match(/\d+/g) || []).map(Number); curAttr.curTime.b = all.length ? all.reduce((u, v) => u + v, 0) : 4; if (all.length > 1) curAttr.curTime.add = all; } break;
        case 'beat-type': if (curAttr?.curTime) { const n = /\d+/.exec(t); if (par === 'time') curAttr.curTime.bt = n ? +n[0] : 4; } break;
        case 'time': if (curAttr?.curTime) { curAttr.time = curAttr.curTime; curAttr.curTime = null; } break;
        case 'staves': if (p && par === 'attributes') { p.staves = Math.max(1, +t || 1); for (let i = 1; i <= p.staves; i++) staffId(p, i); } break;
        case 'sign': if (curAttr?.curClef) curAttr.curClef.sign = t; break;
        case 'line': if (curAttr?.curClef && par === 'clef') curAttr.curClef.line = +t; break;
        case 'clef-octave-change': if (curAttr?.curClef) curAttr.curClef.oct = +t || 0; break;
        case 'chromatic': if (p && par === 'transpose') p.transpose = +t || 0; break;
        case 'clef': if (curAttr?.curClef) { const c = curAttr.curClef; if (c.line == null) c.line = c.sign === 'F' ? 4 : c.sign === 'C' ? 3 : c.sign === 'percussion' ? 3 : 2; curAttr.clefs.push(c); curAttr.curClef = null; } break;
        case 'attributes': if (p && curAttr) {
          for (const c of curAttr.clefs) {
            const co = { sign: c.sign, line: c.line, oct: c.oct };
            const first = !p.clefs.has(c.no); p.clefs.set(c.no, co);
            if (first && staffIds.has(p.id + '#' + c.no)) queue.push({ t: 'staffmeta', id: staffIds.get(p.id + '#' + c.no), clef: co });
            if (p.meas) { const m = measOf(p, c.no); if (!first || p.mIndex > 0) m.clef = co; }
          }
          if (curAttr.key) { p.fifths = curAttr.key.fifths; if (p.meas) for (let i = 1; i <= p.staves; i++) { const mk = measOf(p, i); mk.key = p.fifths; if (curAttr.key.mode && curAttr.key.mode !== 'major') mk.x.km = curAttr.key.mode; if (curAttr.key.ka) mk.x.ka = curAttr.key.ka; } }
          if (curAttr.time) { p.time = [curAttr.time.b, curAttr.time.bt]; if (p.meas) for (let i = 1; i <= p.staves; i++) { const mk = measOf(p, i); mk.time = p.time.slice(); const sy = curAttr.time.sym; if (sy === 'common') mk.x.tsd = 'c'; else if (sy === 'cut') mk.x.tsd = 'cut'; else if (sy === 'single-number') mk.x.tsd = 'num'; else if (sy === 'note' || sy === 'dotted-note') mk.x.tsd = sy; if (curAttr.time.add) mk.x.tsa = curAttr.time.add; } }
          curAttr = null;
        } break;
        // note parts
        case 'step': if (curNote?.pitch) curNote.pitch.step = t; break;
        case 'alter': if (curNote?.pitch) curNote.pitch.alter = Math.round(+t || 0); break;
        case 'octave': if (curNote?.pitch) curNote.pitch.octave = +t; break;
        case 'duration': if (curNote && par === 'note') curNote.dur = +t; break;
        case 'type': if (curNote && par === 'note') curNote.type = t; break;
        case 'voice': if (curNote && par === 'note') curNote.voice = +t || 1; break;
        case 'staff': if (curNote && par === 'note') curNote.staff = +t || 1; else if (curDir && par === 'direction') curDir.staff = +t || 1; break;
        case 'actual-notes': if (curNote) curNote.act = +t; break;
        case 'normal-notes': if (curNote) curNote.norm = +t; break;
        case 'syllabic': if (curLyric) curLyric.syl = t; break;
        case 'text': if (curLyric && par === 'lyric') curLyric.text += t; break;
        case 'lyric': if (curNote && curLyric) { if (curLyric.text) curNote.lyrics.push({ v: curLyric.v, text: curLyric.text, syl: curLyric.syl }); curLyric = null; } break;
        case 'note': if (p?.meas && curNote) { finishNote(p, curNote); } curNote = null; break;
        // directions
        case 'words': if (curDir) curDir.words.push(t); break;
        case 'beat-unit': if (curDir && par === 'metronome') curDir.unit = t; break;
        case 'beat-unit-dot': if (curDir) curDir.dots++; break;
        case 'per-minute': if (curDir && par === 'metronome') curDir.bpm = parseFloat(t); break;
        case 'direction': if (p?.meas && curDir) {
          const m = measOf(p, curDir.staff);
          for (const d of curDir.dyn) m.events.push({ at: p.cursor, k: 'dyn', v: d });
          for (const w of curDir.words) if (w) m.events.push({ at: p.cursor, k: 'text', v: w });
          for (const o of curDir.marks) m.events.push({ at: p.cursor, k: 'o', o });
          const bpm = curDir.bpm || curDir.tempo;
          if (bpm) m.tempo = { bpm: curDir.bpm ? curDir.bpm * ((curDir.unit === 'half' ? 2 : curDir.unit === 'eighth' ? 0.5 : curDir.unit === 'whole' ? 4 : 1) * (curDir.dots ? 1.5 : 1)) : bpm, base: 'quarter', dots: 0, metro: curDir.bpm ? { unit: curDir.unit, dots: curDir.dots, perMinute: curDir.bpm } : undefined };
          if (m.tempo && m.tempo.metro === undefined) delete m.tempo.metro;
        } curDir = null; break;
        // barlines
        case 'bar-style': if (curBar) curBar.style = t; break;
        case 'barline': if (p?.meas && curBar) {
          for (let i = 1; i <= p.staves; i++) {
            const m = measOf(p, i);
            if (curBar.repeat === 'forward') m.barL = 'repeat-start';
            else if (curBar.repeat === 'backward') m.bar = 'repeat-end';
            else if (curBar.loc !== 'left') { m.bar = BARSTYLE[curBar.style] || null; }
            if (curBar.ending) m.ending = curBar.ending;
          }
        } curBar = null; break;
        case 'measure':
          if (kind === 'partwise' && p?.meas) flushMeasure(p);
          curMeasure = null; break;
        case 'part': if (kind === 'timewise') { /* measures flushed at part close */ if (p?.meas) flushMeasure(p); } curPart = null; break;
      }
    },
  };
  // 'backup'/'forward' need their <duration>; handle via a small wrapper below
  const origClose = h.close.bind(h);
  h.close = (name) => {
    if ((name === 'backup' || name === 'forward') && curPart?.meas) {
      const d = ticks(curPart, +lastDuration || 0);
      curPart.cursor += name === 'backup' ? -d : d;
      path.pop(); txt = ''; return;
    }
    if (name === 'duration') lastDuration = txt.trim();
    origClose(name);
  };
  let lastDuration = '0';
  // timewise: each <part> inside a <measure> starts a fresh per-measure map
  const origOpen = h.open.bind(h);
  h.open = (name, a, self) => {
    origOpen(name, a, self);
    if (name === 'part' && kind === 'timewise' && curPart) {
      const id = a.id; const n = measureCount.get(id) || 0;
      curPart.meas = new Map(); curPart.cursor = 0; curPart.last = null; curPart.mIndex = n;
    }
  };

  function finishNote(p, n) {
    const m = measOf(p, n.staff);
    let d = 0;
    if (!n.grace && n.dur != null) d = ticks(p, n.dur);
    if (n.cue && !n.rest) { /* cue notes are kept like normal notes */ }
    let type = n.type; let base = type ? TYPES[type] : null;
    if (!type && d) { /* derive nearest type from duration */ let best = 4, bd = 1e9; for (const [k, v] of Object.entries(TYPES)) { const dd = Math.abs(WHOLE / v - d); if (dd < bd) { bd = dd; best = v; type = k; } } }
    const tie = n.tie | n.tiedN;
    let ev;
    if (n.chord && p.last && p.last.staff === n.staff && p.last.ev.k === 'note' && !n.rest) {
      ev = p.last.ev;
    } else {
      ev = { at: p.cursor, k: n.rest ? 'rest' : 'note', dur: d, type: type || 'quarter', dots: n.dots, tuplet: n.act && n.norm ? [n.act, n.norm] : null, voice: n.voice };
      if (n.grace) { ev.grace = true; ev.gtype = n.graceType; }
      if (n.cue) ev.cue = true;
      if (n.art.length) ev.art = n.art;
      { const x = {}; if (n.hd && n.hd !== 'normal') x.hd = n.hd; if (n.stem) x.st = n.stem; if (n.fg.length) x.fg = n.fg; if (n.str) x.str = n.str; if (n.fret !== null && n.fret !== undefined) x.fret = n.fret; if (Object.keys(x).length) ev.x = x; }
      if (n.slurS) ev.slurS = true; else if (n.slurE) ev.slurE = true;
      if (n.lyrics.length) ev.lyrics = n.lyrics;
      if (!n.rest) ev.pitches = [];
      m.events.push(ev);
      p.last = { staff: n.staff, ev };
      p.cursor += d;
    }
    if (!n.rest && n.pitch) {
      const dia = n.pitch.octave * 7 + STEP_DIA[n.pitch.step];
      const pit = pitchOf(dia, n.pitch.alter);
      if (tie) pit.tie = tie;
      ev.pitches.push(pit);
    }
    if (n.chord && ev && ev.dur !== d && false) { /* chord members share the first duration */ }
  }
  function flushMeasure(p) {
    const ms = [...p.meas.entries()].sort((a, b) => a[0] - b[0]);
    for (const [, m] of ms) { m.events.sort((a, b) => a.at - b.at || 0); queue.push(m); }
    p.meas = null;
    measureCount.set(p.id, (measureCount.get(p.id) || 0) + 1);
  }

  const sax = new Sax(h);
  let sawRoot = false;
  for await (const s of textChunksOf(chunks)) {
    sax.feed(s);
    if (!sawRoot && kind) sawRoot = true;
    if (queue.length) { const q = queue.splice(0); for (const it of q) yield it; }
  }
  if (!kind) throw new ConvertError(BAD_FILE);
  sendInfo();
  if (queue.length) { const q = queue.splice(0); for (const it of q) yield it; }
}
