// Save As from the sheet + stored beams / stems: node tests/sheet-export.test.mjs  (no browser needed)
// 1. the engraver draws STORED beam roles (bs / bm) and stem directions (st) exactly and only auto-beams notes without stored values;
// 2. sheetToScore() writes the sheet's own measures (values, tuplets, voices, ties, beam roles, stem directions) as a score.
import * as M from '../score-model.mjs';
import { sheetToScore } from '../score-midi-import.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const strip = s => s.replace(/<style>[\s\S]*?<\/style>/, '');
const mk = evs => { const staves = [M.defaultStaff(0, { name: 'P', clef: 'g' })], m = M.newMeasure(0, 1); m.ts = [4, 4]; m.ks = 0; m.tmp = 120; m.v[0][0] = evs; return M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: [m] }); };
const svg = evs => strip(renderSvg(mk(evs), { title: false }).svg), paths = s => (s.match(/<path/g) || []).length;
const n = (p, x = {}) => ({ k: 'n', p, d: 8, ...x });
const base = ['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B4', 'C5'].map(p => n(p));
const auto = svg(base);
// stored beam roles override the automatic grouping (auto = one beam per beat; stored = one beam over the whole measure)
const one = svg(base.map((e, i) => ({ ...e, bs: i === 0 ? 's' : i === 7 ? 'e' : 'm' })));
ok(one !== auto && paths(one) < paths(auto), 'stored roles s..m..e join all eight notes into ONE beam (fewer beam shapes than the automatic per-beat beams)');
// stored "no beam" keeps flags
const none = svg(base.map(e => ({ ...e, bm: 0 })));
ok(none !== auto && paths(none) < paths(auto) + 100 && none.length > auto.length, 'stored bm:0 draws single notes with flags, no automatic beams');
// stored stem direction overrides the automatic one (these notes would be stem-down automatically)
const up = svg(base.map(e => ({ ...e, st: 'u' }))), dn = svg(base.map(e => ({ ...e, st: 'd' })));
ok(up !== auto && dn === auto && up !== dn, 'stored stems up differ from the automatic (down) stems, stored down equal them');
// one stored stem inside an automatic beam group steers the whole group
const mixed = svg(base.map((e, i) => i === 1 ? { ...e, st: 'u' } : e)), pairUp = svg(base.map((e, i) => i < 2 ? { ...e, st: 'u' } : e));
ok(mixed === pairUp && mixed !== auto, 'a stored stem direction on one note of an auto beam group applies to that group; other groups stay automatic');
// partial stored data: notes 0-3 stored as two 2-note beams, notes 4-7 left automatic -> equals "explicit 4 + auto 4"
const partial = svg(base.map((e, i) => i === 0 ? { ...e, bs: 's' } : i === 3 ? { ...e, bs: 'e' } : i === 1 || i === 2 ? { ...e, bs: 'm' } : e));
ok(partial !== auto && partial !== one && !/NaN|undefined/.test(partial), 'stored 4-note beam followed by automatic beams draws both');
// ---- sheetToScore
const smf = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 1, 224, 77, 84, 114, 107, 0, 0, 0, 20, 0, 144, 60, 100, 131, 96, 128, 60, 0, 0, 144, 64, 100, 131, 96, 128, 64, 0, 0, 255, 47, 0]);
const ch = (at, len, w, ks, x = {}) => ({ at, len, w, tr: 0, ap: 0, ks, ti: ks.map(() => 0), to: ks.map(() => 0), art: null, fer: 0, lane: 0, up: 1, bs: 0, ...x });
const m1 = { num: 4, den: 4, tempo: 120, key: 0, minor: false, units: 64, scale: 1, dense: false, staves: [{ chords: [
  ch(0, 8, 8, [72], { bs: 's' }), ch(8, 7, 8, [74], { bs: 'e', ap: 1 }), ch(16, 8, 8, [60, 64], { up: 0 }), ch(32, 16, 16, [67], { to: [1] }), ch(48, 16, 16, [67], { ti: [1] }),
], rests: [{ at: 24, len: 8, w: 8, tr: 0, full: 0 }], dyn: [{ at: 0, text: 'f' }] }] };
const m2 = { num: 4, den: 4, tempo: 120, key: 0, minor: false, units: 192, scale: 3, dense: false, staves: [{ chords: [
  ch(0, 16, 8, [72], { tr: 1, bs: 's' }), ch(16, 16, 8, [74], { tr: 1, bs: 'm' }), ch(32, 16, 8, [76], { tr: 1, bs: 'e' }), ch(48, 144, 48, [60], {}),
], rests: [] }] };
const sc = sheetToScore({ defs: [{ ch: 0, clef: 'treble' }], measures: [m1, m2] }, smf, 'x.mid');
const v = sc.measures[0].v[0][0], w = sc.measures[1].v[0][0];
ok(sc.measures.length === 2 && sc.staves.length === 1 && M.validateScore(sc, true).length === 0, 'sheetToScore builds a valid 2-measure score: ' + M.validateScore(sc, true).join(';'));
ok(v[0].d === 8 && v[0].bs === 's' && v[0].st === 'u' && v[0].dyn === 'f' && v[1].bs === 'e', 'values, beam roles, stems and dynamics are copied');
ok(v[2].k === 'c' && v[2].p.length === 2 && v[2].st === 'd' && v[2].bm === 0, 'a chord keeps its stem direction');
ok(v.some(e => e.k === 'r' && e.d === 8), 'the sheet rest is kept');
ok(v.find(e => e.p === 'G4' && e.tie) && v.filter(e => e.p === 'G4').length === 2, 'tie to the next note is kept');
ok(w[0].tp && w[0].tp[0] === 3 && w[0].bs === 's' && w[1].bs === 'm' && w[2].bs === 'e', 'triplets and their beam roles are kept');
const total = e => e.reduce((a, x) => a + M.evTicks(x), 0);
ok(total(v) === 61440 && total(w) === 61440, 'each saved measure is exactly one bar long (' + total(v) + ',' + total(w) + ')');
ok(sc.hdr.meta && sc.hdr.meta.approx >= 1, 'header meta records that the sheet used approximations');
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
