// Ornaments: node tests/ornaments.test.mjs  (MIDI bytes per ornament, editor toggle, engraver output, MusicXML)
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import { scoreToXml } from '../score-xml.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x });
const stv = () => [{ staff: 0, name: 'RH', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
const mk = voice => { const ms = [{ m: 0, v: [[voice]], ts: [4, 4], ks: 0, tmp: 120 }]; M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms }); return ms; };
function read(b) { let p = 14; const tr = []; while (p < b.length) { const len = (b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]; let q = p + 8; const end = q + len, ev = []; let t = 0, rs = 0; const vlq = () => { let v = 0, c; do { c = b[q++]; v = (v << 7) | (c & 127); } while (c & 128); return v; };
  while (q < end) { t += vlq(); let s = b[q]; if (s & 128) { q++; rs = s; } else s = rs; if (s === 0xFF) { const ty = b[q++], l = vlq(); ev.push({ t, b: [0xFF, ty, ...b.slice(q, q + l)] }); q += l; } else if (s === 0xF0) { const l = vlq(); q += l; } else { const k = (s & 0xF0) === 0xC0 || (s & 0xF0) === 0xD0 ? 1 : 2; ev.push({ t, b: [s, ...b.slice(q, q + k)] }); q += k; } } tr.push(ev); p = end; } return tr; }
const play = (voice, opts) => { const tr = read(D.scoreToMidi(stv(), mk(voice), { repeats: false, ...opts }))[1]; const on = tr.filter(e => e.b[0] === 0x90 && e.b[2] > 0); const off = tr.filter(e => e.b[0] === 0x80 || (e.b[0] === 0x90 && e.b[2] === 0)); return on.map(e => ({ p: e.b[1], t: e.t, end: (off.find(o => o.b[1] === e.b[1] && o.t > e.t) || {}).t })); };
const pad = (len) => [r(len)];
// trill: alternates with the upper neighbour in the key, 8 notes per quarter by default, total length kept
{ const a = play([n('C5', 2, { ar: ['trill'] }), ...pad(2)]); ok(a.length === 16 && a[0].p === 72 && a[1].p === 74 && a[1].t === 1920, 'trill alternates: ' + a.length);
  ok(a[a.length - 1].end === 30720, 'trill fills the written duration: ' + a[a.length - 1].end);
  const sh = play([n('C5', 2, { ar: ['trill-sharp'] }), ...pad(2)]); ok(sh[1].p === 75, 'trill-sharp upper note D#: ' + sh[1].p);
  const fl = play([n('C5', 2, { ar: ['trill-flat'] }), ...pad(2)]); ok(fl[1].p === 73, 'trill-flat upper note Db: ' + fl[1].p);
  const nat = play([n('F5', 2, { ar: ['trill-nat'] }), ...pad(2)]); ok(nat[1].p === 79, 'trill-nat: ' + nat[1].p);
  const sp = play([n('C5', 2, { ar: ['trill'] }), ...pad(2)], { pbSettings: { trillSpeed: 4 } }); ok(sp.length === 8 && sp[1].t === 3840, 'trill speed setting: ' + sp.length);
  const up = play([n('C5', 2, { ar: ['trill'] }), ...pad(2)], { pbSettings: { trillUpper: 1 } }); ok(up[0].p === 74, 'trill can start on the upper note');
  ok(play([n('C5', 2, { ar: ['trill'] }), ...pad(2)], { pbSettings: { ornaments: 0 } }).length === 1, 'ornaments off: plain note'); }
// mordents: the glyph with the line (mord) is the LOWER mordent, prall / mord-inv the upper
{ const lo = play([n('E5', 2, { ar: ['mord'] }), ...pad(2)]), hi = play([n('E5', 2, { ar: ['prall'] }), ...pad(2)]), hi2 = play([n('E5', 2, { ar: ['mord-inv'] }), ...pad(2)]);
  ok(lo[1].p === 74, 'lower mordent: ' + lo[1].p);
  ok(hi[1].p === 77 && hi2[1].p === 77, 'upper mordent F5: ' + hi[1].p); ok(lo.length === 3 && lo[2].end === 30720, 'mordent keeps the duration'); }
// turn
{ const a = play([n('E5', 2, { ar: ['turn'] }), ...pad(2)]); ok(a.length === 4 && a[0].p === 77 && a[1].p === 76 && a[2].p === 74 && a[3].p === 76 && a[3].end === 30720, 'turn: ' + a.map(x => x.p)); }
// tremolo strokes
{ const a = play([n('C5', 2, { ar: ['trem2'] }), ...pad(2)]); ok(a.length === 8 && a.every(x => x.p === 72), 'tremolo 2 strokes repeats: ' + a.length); }
// arpeggio spread setting
{ const ch = () => [{ k: 'c', p: ['C4', 'E4', 'G4'], d: 2, ar: ['arp'] }, ...pad(2)]; const a = play(ch()), b = play(ch(), { pbSettings: { arpSpread: 25 } }); ok(a[1].t === 960 && b[1].t === 768, 'arpeggio spread: ' + a[1].t + ' ' + b[1].t); }
// editor: toggling an ornament on several notes is one undo step
{ const ed = new ScoreEditor(); ed.setCursor(0, 0, 0, 0); ed.enterNote('c'); ed.enterNote('d'); ed.select([ed.keyOf(0, 0, 0, 0), ed.keyOf(0, 0, 0, 1)]); const before = JSON.stringify(ed.M(0).v);
  ed.toggleArt('trill'); ok(ed.M(0).v[0][0].every(e => e.ar && e.ar.includes('trill')), 'trill on both notes'); ed.undo(); ok(JSON.stringify(ed.M(0).v) === before, 'one undo step'); }
// jazz gestures as pitch bend (back to centre), breath / caesura gaps
{ const bends = (voice, opts) => read(D.scoreToMidi(stv(), mk(voice), { repeats: false, ...opts }))[1].filter(e => (e.b[0] & 0xF0) === 0xE0);
  for (const g of ['fall', 'doit', 'scoop', 'plop']) { const b = bends([n('C5', 2, { ar: [g] }), r(2)]); ok(b.length >= 6 && b[b.length - 1].b[1] === 0 && b[b.length - 1].b[2] === 64 && b[b.length - 1].t === 30720, g + ' bends and returns to centre (' + b.length + ')'); }
  const f = bends([n('C5', 2, { ar: ['fall'] }), r(2)]), dn = f[f.length - 2].b; ok(((dn[2] << 7) | dn[1]) < 8192, 'fall bends down'); const dt = bends([n('C5', 2, { ar: ['doit'] }), r(2)]), du = dt[dt.length - 2].b; ok(((du[2] << 7) | du[1]) > 8192, 'doit bends up');
  ok(bends([n('C5', 2, { ar: ['fall'] }), r(2)], { pbSettings: { ornaments: 0 } }).length === 0, 'ornaments off: no bend');
  const br = play([n('C5', 2, { ar: ['breath'] }), r(2)]), pl = play([n('C5', 2), r(2)]); ok(br[0].end === 30720 - 1920 && pl[0].end === 30720, 'breath leaves a short gap: ' + br[0].end);
  const ca = play([n('C5', 2, { ar: ['caesura'] }), r(2)]); ok(ca[0].end === 30720 - 7680, 'caesura gap'); }
// span objects: hit box, own settings (length, vibrato), visible checkbox, ONE undo for the toggle
{ const { renderSvg: rs } = await import('./render-svg.mjs'); const { pickObjects, objSpec } = await import('../score-objects.mjs');
  const sc = M.emptyScore(); sc.measures[0].v = [[[{ k: 'o', t: 'trill', len: 30720 }, n('C5', 4), n('D5', 4), n('E5', 4), n('F5', 4)]]];
  const rr = rs(sc, { width: 600, sp: 8, title: false }), ed = new ScoreEditor({ hdr: sc.hdr, staves: sc.staves, measures: sc.measures }), q = (rr.hits.marks || []).find(x => x.i === 0);
  ok(!!q, 'trill line reports a hit box'); if (q) { const objs = pickObjects({ hits: rr.hits, ed, sp: 8 }, q.x + 5, (q.y0 + q.y1) / 2); ok(objs[0] && objs[0].label === 'Trill line', 'trill line chooser entry: ' + (objs[0] && objs[0].label));
    const spec = objSpec(ed, objs[0]); ok(spec.fields.some(f => f.k === 'beats') && spec.fields.some(f => f.k === 'vib') && spec.fields.some(f => f.k === 'vis'), 'span settings include length, vibrato, Visible');
    spec.apply({ beats: 4, vib: 1 }); const e = ed.M(0).v[0][0][0]; ok(e.len === 61440 && e.vib === 1, 'length and vibrato applied'); ed.undo(); ok(ed.M(0).v[0][0][0].len === 30720 && !ed.M(0).v[0][0][0].vib, 'one undo step'); }
  const sc2 = M.emptyScore(); sc2.measures[0].v = [[[n('C5', 4, { ar: ['trill'] }), n('D5', 4), n('E5', 4), n('F5', 4)]]]; const ed2 = new ScoreEditor({ hdr: sc2.hdr, staves: sc2.staves, measures: sc2.measures }); ed2.select([ed2.keyOf(0, 0, 0, 0), ed2.keyOf(0, 0, 0, 1)]); ed2.toggleOrn('trill-sharp'); ok(ed2.M(0).v[0][0][0].ar.join() === 'trill-sharp' && ed2.M(0).v[0][0][1].ar.join() === 'trill-sharp', 'toggleOrn replaces related marks'); ed2.undo(); ok(ed2.M(0).v[0][0][0].ar.join() === 'trill' && !ed2.M(0).v[0][0][1].ar, 'toggleOrn is one undo step'); }
// engraver: every ornament id draws something
{ const ids = ['trill', 'trill-sharp', 'mord', 'mord-inv', 'turn', 'turn-inv', 'trem1', 'trem3', 'arp', 'gliss', 'fall', 'doit', 'scoop', 'plop', 'fer-short', 'fer-long', 'breath', 'caesura', 'upbow', 'downbow', 'stopped', 'snap', 'stacc', 'portato'];
  const svg = a => { const sc = M.emptyScore(); sc.measures[0].v = [[[n('C5', 2, a ? { ar: [a] } : {}), n('D5', 2)]]]; return renderSvg(sc, { width: 500, sp: 8, title: false }).svg; }, base = svg(null);
  ok(ids.every(a => svg(a) !== base), 'all ornament ids change the drawing');
  const has = (a, c) => svg(a).includes(String.fromCodePoint(c)) || svg(a).toUpperCase().includes('&#X' + c.toString(16).toUpperCase() + ';');
  ok(has('mord', 0xE56D) && has('prall', 0xE56C) && has('trill', 0xE566) && has('turn', 0xE567), 'Bravura codepoints: mordent E56D, short trill E56C, trill E566, turn E567'); }
// MusicXML
{ const xml = [...scoreToXml(M.defaultHeader(), stv(), mk([n('C5', 4, { ar: ['trill-sharp'] }), n('D5', 4, { ar: ['mord'] }), n('E5', 4, { ar: ['turn'] }), n('F5', 4, { ar: ['upbow', 'trem2'] })]))].join('');
  ok(/<trill-mark\/><accidental-mark>sharp/.test(xml) && /<mordent\/>/.test(xml) && /<turn\/>/.test(xml) && /<up-bow\/>/.test(xml) && /<tremolo type="single">2/.test(xml), 'MusicXML ornaments'); }
// shortcuts: Alt+Shift+R is NOT an ornament key any more (it stays 'repeat last'); the tremolo cycle is Alt+Shift+E; the others are unchanged
{ const { ornKey } = await import('../score-panel-orn.mjs'); const ed = new ScoreEditor(M.emptyScore()); ed.input.d = 4; ed.enterName('c4'); ed.select([ed.keyOf(0, 0, 0, 0)]);
  const ev = code => ({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code }), runIt = f => f(); let said = '';
  ok(ornKey(ev('KeyR'), ed, runIt, () => { }) === false && !ed.eventAt([0, 0, 0, 0]).ar, 'Alt+Shift+R is not taken by the ornament keys');
  ok(ornKey(ev('KeyE'), ed, runIt, s => { said = s; }) === true && ed.eventAt([0, 0, 0, 0]).ar.includes('trem1'), 'Alt+Shift+E starts the tremolo cycle');
  ornKey(ev('KeyE'), ed, runIt, () => { }); ornKey(ev('KeyE'), ed, runIt, () => { }); ornKey(ev('KeyE'), ed, runIt, () => { }); ok(!(ed.eventAt([0, 0, 0, 0]).ar || []).some(a => /^trem/.test(a)), 'cycle 1,2,3 then off');
  ok(ornKey(ev('KeyT'), ed, runIt, () => { }) === true && ed.eventAt([0, 0, 0, 0]).ar.includes('trill'), 'Alt+Shift+T still a trill'); void said; }
// MusicXML: a chord head with hid:1 is not printed, hid:2 is left out
{ const x1 = [...scoreToXml(M.defaultHeader(), stv(), mk([{ k: 'c', p: ['C4', 'E4', 'G4'], d: 1, nd: [{}, { hid: 1 }, {}] }]))].join(''), x2 = [...scoreToXml(M.defaultHeader(), stv(), mk([{ k: 'c', p: ['C4', 'E4', 'G4'], d: 1, nd: [{ hid: 2 }, {}, {}] }]))].join('');
  ok((x1.match(/print-object="no"/g) || []).length === 1 && (x1.match(/<pitch>/g) || []).length === 3, 'MusicXML: hidden chord head = print-object no');
  ok((x2.match(/<pitch>/g) || []).length === 2 && !x2.includes('<step>C</step>') && (x2.match(/<chord\/>/g) || []).length === 1, 'MusicXML: silent head left out, chord tag stays valid'); }
console.log(fail ? 'FAILED' : 'ok', pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
