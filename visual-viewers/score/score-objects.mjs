// Right-click object settings, no DOM: which objects are under a point (hit test), their labels, and one settings form per kind
// (field tables for openForm in score-dialogs.mjs + apply functions that call the editor, one undo step each). MIT.
import { HEADS, DYNAMICS, BARS, KINDS, TPQ } from './score-model.mjs?v=ea6c3712';
import { pitchText, parseText } from './score-accidentals.mjs?v=d8381332';
import { EXP_MIN, EXP_MAX, DOTS_MAX, expName, expLabel, durToExp, beatsOf, expToDur, beatsToDur } from './score-editor-obj.mjs?v=3db13695';
import { describeCtl } from './score-controls.mjs?v=132fbd1f';

const isNote = e => e && (e.k === 'n' || e.k === 'c');
export const HEAD_NAMES = { normal: 'Round (normal)', x: 'X', none: 'Hidden (not drawn)', diamond: 'Diamond', 'diamond-open': 'Diamond (open)', 'tri-up': 'Triangle up', 'tri-down': 'Triangle down', slash: 'Slash', square: 'Square', 'circle-x': 'Circle X', plus: 'Plus', 'cross-circle': 'Cross in circle', 'back-slash': 'Back slash', cue: 'Cue size', slashed: 'Slashed', harmonic: 'Harmonic' };
const HEAD_ORDER = ['normal', 'x', 'none', ...HEADS.filter(h => !['normal', 'x', 'none'].includes(h))];
export const ARTIC_BOXES = [['fer', 'Fermata'], ['stac', 'Staccato'], ['stacc', 'Staccatissimo'], ['ten', 'Tenuto'], ['acc', 'Accent'], ['marc', 'Marcato'], ['trill', 'Trill'], ['mord', 'Mordent'], ['turn', 'Turn'], ['arp', 'Arpeggio'], ['trem1', 'Tremolo (1 stroke)'], ['trem2', 'Tremolo (2 strokes)'], ['trem3', 'Tremolo (3 strokes)']];
// every other ornament / mark of the palette (the first 13 above stay where they were)
export const ORN_BOXES = [['trill-sharp', 'Trill with sharp above'], ['trill-flat', 'Trill with flat above'], ['trill-nat', 'Trill with natural above'], ['mord-inv', 'Upper mordent (prall)'], ['prall', 'Prall'], ['turn-inv', 'Inverted turn'], ['turn-slash', 'Turn with slash'], ['trem4', 'Tremolo (4 strokes)'], ['trem5', 'Tremolo (5 strokes)'], ['trem-z', 'Buzz roll'], ['arp-up', 'Arpeggio up'], ['arp-down', 'Arpeggio down'], ['nonarp', 'Non-arpeggio bracket'], ['gliss', 'Glissando mark'], ['slide-up', 'Slide up'], ['slide-down', 'Slide down'], ['fall', 'Fall'], ['doit', 'Doit'], ['scoop', 'Scoop'], ['plop', 'Plop'], ['fer-short', 'Short fermata'], ['fer-long', 'Long fermata'], ['fer-below', 'Fermata below'], ['breath', 'Breath mark'], ['caesura', 'Caesura'], ['portato', 'Louré (tenuto-staccato)'], ['upbow', 'Up bow'], ['downbow', 'Down bow'], ['open', 'Open'], ['stopped', 'Stopped (+)'], ['snap', 'Snap pizzicato'], ['harm', 'Harmonic'], ['vib', 'Vibrato']];
export const HX_BOXES = [['dyn', 'Dynamic mark'], ['slur', 'Slur'], ['marks', 'Marks and ornaments'], ['lyrics', 'Lyrics'], ['chord', 'Chord symbol']];
const TUP = [['', 'No tuplet'], ['3:2', 'Triplet 3:2'], ['5:4', 'Quintuplet 5:4'], ['6:4', 'Sextuplet 6:4'], ['7:4', 'Septuplet 7:4'], ['2:3', 'Duplet 2:3'], ['4:3', 'Quadruplet 4:3'], ['9:8', 'Nonuplet 9:8']];
const word = d => expName(durToExp(d)) || 'note';
const tail = e => (e.dt ? ', ' + e.dt + (e.dt === 1 ? ' dot' : ' dots') : '');

// ------------------------------------------------------------------ what is under the pointer?
// env: { hits, ed, sp }. Returns a list of {kind, label, ref, head?, m, s, ...}, most specific first.
export function pickObjects(env, x, y) {
  const { hits, ed, sp } = env, out = [], ev = r => (ed.store.has(r[0]) ? ed.eventAt(r) : null), seen = new Set();
  const add = o => { const k = o.kind + ':' + (o.ref ? o.ref.join(':') : o.m + ':' + o.s) + ':' + (o.head ?? '') + (o.part || ''); if (!seen.has(k)) { seen.add(k); out.push(o); } };
  for (const h of hits.events || []) {
    if (x < h.x - 4 || x > h.x + h.w || y < h.y0 || y > h.y1) continue; const ref = [h.m, h.s, h.v, h.i], e = ev(ref); if (!e) continue;
    if (isNote(e)) {
      const ys = h.ys || [(h.y0 + h.y1) / 2], n = e.k === 'n' ? 1 : e.p.length;
      for (let k = 0; k < n; k++) if (Math.abs(y - ys[Math.min(k, ys.length - 1)]) <= 0.7 * sp && x >= h.x - 3 && x <= h.x + h.w * 0.8) add({ kind: 'head', label: 'Notehead ' + pitchText(e, k), ref, head: k, m: h.m, s: h.s, key: h.key });
      add({ kind: 'stem', label: 'Note (' + word(e.d) + tail(e) + ')', ref, m: h.m, s: h.s, key: h.key });
    } else if (e.k === 'r') add({ kind: 'stem', label: 'Rest (' + word(e.d) + tail(e) + ')', ref, m: h.m, s: h.s, key: h.key });
  }
  for (const q of hits.graces || []) {   // grace notes: their own entry, e.g. 'Grace note E5'
    if (x < q.x - 2 || x > q.x + q.w || y < q.y0 || y > q.y1) continue; const ref = [q.m, q.s, q.v, q.i], e = ev(ref); if (!e || !isNote(e)) continue;
    add({ kind: 'stem', label: 'Grace note ' + pitchText(e, e.k === 'c' ? e.p.length - 1 : 0), ref, m: q.m, s: q.s, key: q.key });
  }
  for (const q of hits.marks || []) {
    if (x < q.x - 3 || x > q.x + q.w || y < q.y0 || y > q.y1) continue; const ref = [q.m, q.s, q.v, q.i], e = ev(ref); if (!e) continue;
    add({ kind: 'event', label: eventLabel(e), ref, m: q.m, s: q.s, key: q.key });
  }
  const hm = (hits.measures || []).find(h => x >= h.x0 - 12 * sp && x < h.x1 + 4 && (h.staffs || []).some(t => y >= t - 5 * sp && y <= t + 7 * sp && x >= (hits.systems?.[h.sys]?.x0 ?? 0) - 40));
  if (hm && ed.store.has(hm.m)) {
    const sys = hits.systems?.[hm.sys], st = ed.state(hm.m), M = ed.M(hm.m); let s = 0, best = 1e9;
    hm.staffs.forEach((t, i) => { const dd = Math.abs(y - (t + 2 * sp)); if (dd < best) { best = dd; s = i; } });
    const top = hm.staffs[s], onStaff = y >= top - 1 * sp && y <= top + 5 * sp, first = sys && hm.m === sys.a, w = first ? (7 + Math.abs(st.ks || 0) * 1.1) * sp : Math.max(0, hm.cx - hm.x0 + 0.5 * sp);
    if (onStaff && x >= hm.x0 - w && x < hm.x0 + (first ? 0 : w)) {
      add({ kind: 'clef', label: 'Clef (measure ' + (hm.m + 1) + ')', m: hm.m, s }); add({ kind: 'key', label: 'Key signature (from measure ' + (hm.m + 1) + ')', m: hm.m, s }); add({ kind: 'time', label: 'Time signature (from measure ' + (hm.m + 1) + ')', m: hm.m, s });
    }
    if ((M.tmp || M.tmpt) && (hm.m === 0 || M.tmpt || (ed.state(hm.m - 1).tmp !== M.tmp)) && x >= hm.cx && x <= hm.cx + 9 * sp && y >= top - 4.6 * sp && y <= top - 0.6 * sp) add({ kind: 'tempo', label: 'Tempo (from measure ' + (hm.m + 1) + ')', m: hm.m, s });
    if (onStaff && Math.abs(x - hm.x1) <= 4) add({ kind: 'barline', label: 'Bar line (end of measure ' + (hm.m + 1) + ')', m: hm.m, s });
    if (first && x < hm.x0 - w) { add({ kind: 'staff', label: 'Staff ' + (s + 1) + (ed.staves[s].name ? ' (' + ed.staves[s].name + ')' : ''), m: hm.m, s }); (ed.hdr.groups || []).forEach((g, gi) => { if ((g.staves || []).includes(s)) add({ kind: 'group', label: 'Staff group ' + (g.name || (gi + 1)), gi, m: hm.m, s }); }); }
    if (!out.length) {
      if (onStaff) { add({ kind: 'staff', label: 'Staff ' + (s + 1) + (ed.staves[s].name ? ' (' + ed.staves[s].name + ')' : ''), m: hm.m, s }); (ed.hdr.groups || []).forEach((g, gi) => { if ((g.staves || []).includes(s)) add({ kind: 'group', label: 'Staff group ' + (g.name || (gi + 1)), gi, m: hm.m, s }); }); }
      add({ kind: 'measure', label: 'Measure ' + (hm.m + 1), m: hm.m, s });
    }
    void M;
  }
  return out;
}
export function eventLabel(e) {
  if (e.k === 'x') return 'Text "' + (e.txt || e.dyn || '') + '"';
  if (e.k !== 'o') return 'Object';
  switch (e.t) {
    case 'dyn': return 'Dynamic ' + (e.v || '');
    case 'hairpin': return e.dir === '<' ? 'Crescendo' : 'Diminuendo';
    case 'trill': return e.vib ? 'Vibrato line' : 'Trill line'; case 'gliss': return e.wavy ? 'Wavy glissando' : 'Glissando line'; case 'tremolo': return 'Tremolo between notes';
    case 'text': case 'expr': return 'Text "' + (e.txt || '') + '"';
    case 'rehearsal': return 'Rehearsal mark ' + (e.txt || ''); case 'chord': return 'Chord symbol ' + (e.s || '');
    default: try { if (['tempo', 'time', 'key', 'pbend', 'bar', 'volta', 'flow'].includes(e.t)) return { tempo: 'Tempo', time: 'Time signature', key: 'Key signature', pbend: 'Pitch bend', bar: 'Bar line', volta: 'Volta', flow: 'Navigation mark' }[e.t] + ' (' + describeCtl(e) + ')'; } catch { /* label only */ }
      return (KINDS[e.t] ? e.t[0].toUpperCase() + e.t.slice(1) : 'Mark ' + e.t);
  }
}
// kinds whose settings are the existing control dialogs (score-panel-ctl.mjs)
export const CTL_KINDS = new Set(['tempo', 'time', 'key', 'pbend', 'bar', 'volta', 'flow', 'hairpin']);
export const objectTitle = obj => obj.label;
export const canSelect = obj => !!obj.key || (obj.ref && obj.kind !== 'head');

// ------------------------------------------------------------------ visibility
export function visLevel(ed, obj) {
  if (obj.ref) { const e = ed.eventAt(obj.ref); if (!e) return 0; if (obj.kind === 'head' && e.k === 'c') return (e.nd && e.nd[obj.head] && e.nd[obj.head].hid) || 0; return e.hid || 0; }
  if (obj.kind === 'staff') return ed.staves[obj.s].vis === 0 ? 1 : 0;
  if (obj.kind === 'group') return (ed.hdr.groups[obj.gi] || {}).hid ? 1 : 0;
  const hv = ed.store.has(obj.m) ? ed.M(obj.m).hv || [] : []; const c = { key: 'k', time: 't', tempo: 'p' }[obj.kind]; return c && hv.includes(c) ? 1 : 0;
}
export const canHide = obj => !['measure', 'clef'].includes(obj.kind) && !(obj.kind === 'barline');
export async function setVisible(ed, obj, level) {
  if (obj.ref) return ed.setObjVisible(obj.ref, level, obj.kind === 'head' ? obj.head : null);
  if (obj.kind === 'staff') return ed.setStaff(obj.s, { vis: level ? 0 : undefined });
  if (obj.kind === 'group') return ed.setGroupProps(obj.gi, { hid: level ? 1 : undefined });
  const c = { key: 'k', time: 't', tempo: 'p' }[obj.kind]; if (!c) return false;
  const hv = new Set(ed.M(obj.m).hv || []); level ? hv.add(c) : hv.delete(c); return ed.setMeasureAttrs(obj.m, { hv: [...hv] });
}

// ------------------------------------------------------------------ settings forms: { title, note, fields, values, check?(r), apply(r), hint?(v) }
const VIS = { k: 'vis', l: 'Visible', t: 'check', h: 'Unchecked: hidden when you read or print the score, still shown in grey while you edit (turn on Show hidden to see it).' };
const HS = { k: 'hs', l: 'When hidden, the sound is', t: 'select', opts: [[1, 'Still played'], [2, 'Silent']], num: true, def: 1 };
const visVals = lv => ({ vis: lv ? undefined : 1, hs: lv === 2 ? 2 : 1 });
const patchOf = r => { const p = {}; for (const k of Object.keys(r)) p[k] = r[k]; return p; };
export function objSpec(ed, obj) {
  const e = obj.ref ? ed.eventAt(obj.ref) : null;
  if (obj.kind === 'head' && e) return headSpec(ed, obj, e);
  if (obj.kind === 'stem' && e) return stemSpec(ed, obj, e);
  if (obj.kind === 'event' && e) return eventSpec(ed, obj, e);
  if (obj.kind === 'group') return groupSpec(ed, obj);
  return null;
}
function headSpec(ed, obj, e) {
  const k = obj.head, nd = e.k === 'c' ? (e.nd && e.nd[k]) || {} : e;
  const values = { pitch: pitchText(e, k), hd: nd.hd || 'normal', tie: nd.tie || (e.k === 'c' && e.tie) ? 1 : undefined, tied: e.tied || '', tl: nd.tl, ...visVals(e.k === 'c' ? nd.hid : e.hid) };
  const fields = [{ sec: 'Notehead' }, { k: 'pitch', l: 'Pitch (e.g. C#4, Bb3, Dqs3 = half sharp)' }, { k: 'hd', l: 'Head shape', t: 'select', opts: HEAD_ORDER.map(h => [h, HEAD_NAMES[h] || h]) },
    { sec: 'Tie' }, { k: 'tie', l: 'Tie to next note', t: 'check', h: 'Joins this head to the next head with the same pitch.' }, { k: 'tied', l: 'Tie direction', t: 'select', opts: [['', 'Automatic'], ['u', 'Up'], ['d', 'Down']], h: 'Applies to every tie of this note or chord.' },
    { k: 'tl', l: 'Tie length (staff spaces, + longer, - shorter; empty = to the next note)', t: 'number', min: -6, max: 12, step: 0.5 },
    { sec: 'Visibility' }, VIS, HS];
  return { title: obj.label, check: r => ('pitch' in r && !parseText(String(r.pitch || '').trim()) ? 'Pitches look like C4, F#3, Bb5, Dqs3 (half sharp) or Ftqf4 (three-quarter flat).' : null), note: 'Only this head and its tie. Length, stem and flag belong to the note object.', fields, values,
    apply: r => { const p = patchOf(r); if ('vis' in p || 'hs' in p) { p.vis = 'vis' in p ? p.vis : values.vis; p.hs = 'hs' in p ? p.hs : values.hs; } return ed.setHeadProps(obj.ref, k, p); } };
}
function stemSpec(ed, obj, e) {
  const rest = e.k === 'r', ar = new Set(e.ar || []), hx = new Set(e.hx || []);
  const values = { n: durToExp(e.d), beats: '', dt: e.dt || 0, tp: e.tp ? e.tp[0] + ':' + e.tp[1] : '', kind: rest ? 'r' : 'n', st: e.st || '', beam: e.bs === 'n' ? 'none' : e.bm ? 'break' : '', sl: e.sl || '', sld: e.sld || '', slp: e.slp || '', gt: e.gr ? e.gt || 'acc' : '', gsl: e.gsl === 1 ? 'on' : e.gsl === 0 ? 'off' : '', dyn: e.dyn || '', ...visVals(e.hid) };
  for (const [id] of ORN_BOXES) values['a_' + id] = ar.has(id) ? 1 : undefined;
  for (const [id] of ARTIC_BOXES) values['a_' + id] = ar.has(id) ? 1 : undefined; for (const [id] of HX_BOXES) values['x_' + id] = hx.has(id) ? 1 : undefined;
  const fields = [{ sec: 'Length' },
    { k: 'n', l: 'Length n (note value = 1/2^n; ' + EXP_MIN + ' to ' + EXP_MAX + ')', t: 'number', min: EXP_MIN, max: EXP_MAX, step: 1, h: 'n=0 whole, 1 half, 2 quarter, 3 eighth ... ' + EXP_MAX + ' = 4096th (8 = 256th); n=-1 breve (double whole), n=-2 longa, n=-3 maxima (eight wholes).' },
    { k: 'beats', l: 'Or type the length in beats (e.g. 3/2; empty = use n)', h: 'Currently ' + beatsOf(e) + ' beat(s). One beat is a quarter note.' },
    { k: 'dt', l: 'Dots (0 to ' + DOTS_MAX + ')', t: 'number', min: 0, max: DOTS_MAX, step: 1 }, { k: 'tp', l: 'Tuplet', t: 'select', opts: TUP }, { k: 'kind', l: 'This is a', t: 'select', opts: [['n', 'Note'], ['r', 'Rest']] }];
  if (!rest) fields.push({ sec: 'Stem and beam' }, { k: 'st', l: 'Stem', t: 'select', opts: [['', 'Automatic'], ['u', 'Up'], ['d', 'Down'], ['n', 'None']] }, { k: 'beam', l: 'Beam', t: 'select', opts: [['', 'Automatic (joined with neighbours)'], ['break', 'Break the beam after this note'], ['none', 'No beam on this note']] },
    { sec: 'Slur' }, { k: 'sl', l: 'Slur', t: 'select', opts: [['', 'None here'], [1, 'Slur starts here'], [-1, 'Slur ends here']], num: true }, { k: 'sld', l: 'Slur direction', t: 'select', opts: [['', 'Automatic'], ['u', 'Up'], ['d', 'Down']] }, { k: 'slp', l: 'Slur style', t: 'select', opts: [['', 'Solid'], ['d', 'Dashed']] },
    { sec: 'Marks and ornaments' }, ...ARTIC_BOXES.map(([id, n]) => ({ k: 'a_' + id, l: n, t: 'check' })), ...ORN_BOXES.map(([id, n]) => ({ k: 'a_' + id, l: n, t: 'check' })), { k: 'gt', l: 'Grace note', t: 'select', opts: [['', 'Not a grace note'], ['acc', 'Acciaccatura (slashed)'], ['app', 'Appoggiatura'], ['after', 'After-grace']] },
    ...(e.gr ? [{ k: 'gsl', l: 'Slur to the main note', t: 'select', opts: [['', 'Automatic (on for appoggiatura)'], ['on', 'On'], ['off', 'Off']] }] : []),
    { k: 'dyn', l: 'Dynamic on this note', t: 'select', opts: [['', 'None'], ...DYNAMICS.map(d => [d, d])] },
    { sec: 'Hide parts only (reading view)' }, ...HX_BOXES.map(([id, n]) => ({ k: 'x_' + id, l: 'Hide the ' + n.toLowerCase(), t: 'check' })));
  fields.push({ sec: 'Visibility' }, { ...VIS, h: 'Hides the whole note or rest, heads included. Unchecked: hidden when you read or print the score, shown in grey while you edit.' }, HS);
  const toPatch = r => {
    const p = {}, ar = {}, hxs = new Set(e.hx || []); let arAny = false, hxAny = false;
    for (const k of Object.keys(r)) { if (k.startsWith('a_')) { ar[k.slice(2)] = !!r[k]; arAny = true; } else if (k.startsWith('x_')) { r[k] ? hxs.add(k.slice(2)) : hxs.delete(k.slice(2)); hxAny = true; } else p[k] = r[k]; }
    if (arAny) p.ar = ar; if (hxAny) p.hx = [...hxs];
    if ('gsl' in p) p.gsl = p.gsl === 'on' ? 1 : p.gsl === 'off' ? 0 : undefined;
    if ('kind' in p) { p.rest = p.kind === 'r'; delete p.kind; } if ('tp' in p) p.tp = p.tp ? String(p.tp).split(':').map(Number) : null;
    if ('n' in p && p.n === undefined) delete p.n; if ('dt' in p && p.dt === undefined) p.dt = 0;
    if ('vis' in p || 'hs' in p) { p.vis = 'vis' in p ? p.vis : values.vis; p.hs = 'hs' in p ? p.hs : values.hs; }
    return p;
  };
  return { title: obj.label, note: 'The rhythm of this note: length, dots, stem, beam, slur and marks.', fields, values, hint: v => (v.beats && String(v.beats).trim() ? '' : (Number.isInteger(+v.n) ? expLabel(+v.n) : 'n must be a whole number')),
    check: r => { try { if (r.beats && String(r.beats).trim()) beatsToDur(r.beats); else if (r.n !== undefined) expToDur(r.n); if (r.dt !== undefined && !(r.dt >= 0 && r.dt <= DOTS_MAX && Number.isInteger(+r.dt))) throw new RangeError('Dots go from 0 to ' + DOTS_MAX + '.'); return null; } catch (x) { return x.message; } },
    apply: r => ed.setStemProps(obj.ref, toPatch(r)) };
}
function eventSpec(ed, obj, e) {
  const note = false, fields = [], values = { ...visVals(e.hid) };
  if (e.k === 'x' || e.txt !== undefined) { fields.push({ k: 'txt', l: 'Text' }); values.txt = e.txt; }
  if (e.k === 'x') { fields.push({ k: 'pos', l: 'Place', t: 'select', opts: [['a', 'Above'], ['b', 'Below']] }); values.pos = e.pos || 'a'; }
  if (e.k === 'o' && e.t === 'dyn') { fields.push({ k: 'v', l: 'Dynamic', t: 'select', opts: DYNAMICS.map(d => [d, d]) }); values.v = e.v; }
  if (e.k === 'o' && e.t === 'chord') { fields.push({ k: 's', l: 'Chord symbol' }); values.s = e.s; }
  if (e.k === 'o' && (e.t === 'trill' || e.t === 'gliss' || e.t === 'tremolo')) {   // span objects: length, look
    values.beats = Math.round((e.len || 0) / TPQ * 100) / 100; fields.push({ sec: 'Line' }, { k: 'beats', l: 'Length in beats (1 = quarter note)', t: 'number', min: 0, max: 400, step: 0.25 });
    if (e.t === 'trill') { values.vib = e.vib ? 1 : undefined; values.acc = e.acc || ''; fields.push({ k: 'vib', l: 'Vibrato line (wavy line without "tr")', t: 'check' }, { k: 'acc', l: 'Accidental above', t: 'select', opts: [['', 'None'], ['#', 'Sharp'], ['b', 'Flat'], ['n', 'Natural']] }); }
    if (e.t === 'gliss') { values.wavy = e.wavy ? 1 : undefined; values.txt = e.txt || ''; fields.push({ k: 'wavy', l: 'Wavy line', t: 'check' }, { k: 'txt', l: 'Text on the line (e.g. gliss.)' }); }
    if (e.t === 'tremolo') { values.n = e.n || 1; fields.push({ k: 'n', l: 'Strokes (1 to 5)', t: 'number', min: 1, max: 5, step: 1 }); }
  }
  fields.push({ sec: 'Visibility' }, VIS); void note;
  return { title: obj.label, note: 'Settings of this mark.', fields, values, apply: r => { const p = patchOf(r); if ('beats' in p) { if (p.beats !== undefined && p.beats !== '') p.len = Math.max(0, Math.round(+p.beats * TPQ)); delete p.beats; } if ('acc' in p && !p.acc) p.acc = undefined; if ('vib' in p && !p.vib) p.vib = undefined; if ('wavy' in p && !p.wavy) p.wavy = undefined;
    const hid = 'vis' in p ? (p.vis ? undefined : 1) : 'unset'; delete p.vis; delete p.hs; if (Object.keys(p).length) ed.patchEvent(obj.ref, p); if (hid !== 'unset') ed.setObjVisible(obj.ref, hid || 0); } };
}
function groupSpec(ed, obj) {
  const g = ed.hdr.groups[obj.gi] || {}, values = { name: g.name, style: g.style || 'bracket', staves: (g.staves || []).map(x => x + 1).join(' '), barlines: g.barlines === 0 ? undefined : 1, ...visVals(g.hid ? 1 : 0) };
  const fields = [{ k: 'name', l: 'Group name' }, { k: 'style', l: 'Drawn as', t: 'select', opts: [['bracket', 'Bracket'], ['brace', 'Brace'], ['line', 'Line'], ['none', 'Nothing']] }, { k: 'staves', l: 'Staves in the group (numbers, e.g. 1 2)' }, { k: 'barlines', l: 'Bar lines run through the group', t: 'check' }, { sec: 'Visibility' }, VIS];
  return { title: obj.label, note: 'Brackets and braces that join staves.', fields, values, check: r => { if ('staves' in r) { const l = String(r.staves || '').split(/[\s,]+/).filter(Boolean).map(Number); if (!l.length || l.some(n => !(n >= 1 && n <= ed.staves.length))) return 'Staff numbers go from 1 to ' + ed.staves.length + '.'; } return null; },
    apply: r => { const p = {}; if ('name' in r) p.name = r.name; if ('style' in r) p.style = r.style; if ('staves' in r) p.staves = String(r.staves).split(/[\s,]+/).filter(Boolean).map(n => +n - 1); if ('barlines' in r) p.barlines = r.barlines ? undefined : 0; if ('vis' in r) p.hid = r.vis ? undefined : 1; return ed.setGroupProps(obj.gi, p); } };
}
