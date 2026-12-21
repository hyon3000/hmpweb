// Dynamics tests (node): level resolution, hairpin ramps in MIDI bytes, custom table, old scores unchanged, undo/redo.
// node tests/dynamics.test.mjs
import * as M from '../score-model.mjs';
import * as C from '../score-controls.mjs';
import * as D from '../score-midi.mjs';
import { parseMidi } from '../score-midi-import.mjs';
import { ScoreEditor } from '../score-editor.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const n = (p, d) => ({ k: 'n', p, d });
const st = [{ staff: 0, name: 'P', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
const mk = (hp, hdr = {}, bars = 2) => { const ms = [...Array(bars)].map((_, i) => ({ m: i, v: [[[...(i === 0 && hp ? [hp] : []), n('C4', 8), n('D4', 8), n('E4', 8), n('F4', 8), n('G4', 8), n('A4', 8), n('B4', 8), n('C5', 8)]]] })); const s = { hdr: { ...M.defaultHeader(), ...hdr }, staves: JSON.parse(JSON.stringify(st)), measures: ms }; M.normalizeScore(s); return s; };
const vels = s => parseMidi(D.scoreToMidi(s.staves, s.measures, { hdr: s.hdr })).tracks.flat().filter(e => e.ty === 9 && e.b > 0).sort((a, b) => a.tick - b.tick).map(e => e.b);
const hp = (o = {}) => ({ k: 'o', t: 'hairpin', dir: '<', len: 3840, ...o });
// resolution
ok(C.resolveLevel('mf').v === M.DYN_VEL.mf, 'name'); ok(C.resolveLevel(33).v === 33 && C.resolveLevel('33').v === 33, 'number');
ok(C.resolveLevel('50%').v === 64 && C.resolveLevel('100%').v === 127, 'percent');
for (const bad of [0, 128, 'loud', '0%', '101%']) { let t = false; try { C.resolveLevel(bad); } catch { t = true; } ok(t, 'rejects ' + bad); }
ok(C.resolveLevel('p', { ...M.DYN_VEL, p: 10 }).v === 10, 'custom table in resolve');
// ramps
const a = vels(mk(hp({ v0: 30, v1: 110 }))); const first = a.slice(0, 8);
ok(a[0] === 30, 'exact start ' + a[0]); ok(first.every((v, i) => i === 0 || v >= first[i - 1]), 'monotone up'); ok(first[7] > 90 && first[7] <= 110, 'ends near end: ' + first[7]);
const dn = vels(mk(hp({ dir: '>', v0: 100, v1: 20 }))).slice(0, 8); ok(dn[0] === 100 && dn.every((v, i) => i === 0 || v <= dn[i - 1]), 'monotone down');
const flat = vels(mk(hp({ v0: 64, v1: 64 }))).slice(0, 8); ok(flat.every(v => v === 64), 'flat ramp');
ok(vels(mk(hp({ v0: 30, v1: 110 }))).join() === vels(mk(hp({ v0: 30, v1: 110 }))).join(), 'deterministic');
// custom table changes bytes; old scores unchanged
const base = vels(mk(null)).join(), same = vels(mk(null, { dyn: {} })).join(); ok(base === same, 'empty table unchanged');
const withDyn = (hdr) => { const s = mk(null, hdr); s.measures[0].v[0][0].unshift({ k: 'o', t: 'dyn', v: 'f' }); return vels(s).join(); };
const dflt = withDyn({}); ok(dflt !== withDyn({ dyn: { f: 70 } }), 'custom f changes bytes'); ok(vels((() => { const s = mk(null, { dyn: { f: 70 } }); s.measures[0].v[0][0].unshift({ k: 'o', t: 'dyn', v: 'f' }); return s; })())[0] === 70, 'f plays as 70');
// legacy hairpin (no levels) unaffected by presence of the feature: same bytes as before the levels existed means no v0/v1 read
ok(vels(mk(hp())).join() === vels(mk(hp({ lf: 'p' }))).join(), 'display-only fields do not change sound');
// editor: table + undo/redo
const ed = new ScoreEditor(mk(null)); const w = ed.setDynTable({ ...C.dynTable({}), pp: 90 });
ok(ed.hdr.dyn.pp === 90 && w.length >= 1, 'table stored + monotone warning'); ed.undo(); ok(!ed.hdr.dyn, 'undo table'); ed.redo(); ok(ed.hdr.dyn.pp === 90, 'redo table');
ed.setDynTable({}); ok(!ed.hdr.dyn, 'reset');
console.log(`dynamics: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
