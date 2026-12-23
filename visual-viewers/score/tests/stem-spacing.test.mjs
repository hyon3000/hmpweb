// Staff spacing follows the real extent of the notes (stems, beams, ledger lines): node tests/stem-spacing.test.mjs (no browser needed)
// A grand staff whose upper staff holds VERY LOW notes and whose lower staff holds VERY HIGH notes (beamed and single) must never
// draw anything of one staff inside the other staff.
import * as M from '../score-model.mjs';
import { Engraver, SvgCtx, resolveStatesX } from '../score-engrave.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const n = (p, x = {}) => ({ k: 'n', p, d: 8, ...x });
function build(upper, lower, bars = 2) {
  const staves = [M.defaultStaff(0, { name: 'U', clef: 'g' }), M.defaultStaff(1, { name: 'L', clef: 'f' })], ms = [];
  for (let i = 0; i < bars; i++) { const m = M.newMeasure(i, 2); m.ts = [4, 4]; m.ks = 0; m.tmp = 120; m.v[0][0] = upper(i); m.v[1][0] = lower(i); ms.push(m); }
  return M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: ms });
}
// draws one system and returns the y extent of everything each staff drew
function extents(sc, o = {}) {
  const eng = new Engraver({ sp: 8 }); eng.setScore(sc.hdr, sc.staves, { concert: false, total: sc.measures.length });
  const sts = resolveStatesX(sc.measures, sc.staves), preps = eng.prepBlock(sc.measures, sts, 0, sc.staves), systems = eng.layoutBlock(preps, sc.staves, 1000, true);
  const verses = eng.verseCount(preps, sc.staves), ext = eng.extents(preps, sc.staves, verses), spans = eng.collectSpans(preps);
  const L = { preps, staves: sc.staves, verses, ext, spans, total: sc.measures.length, sys: systems[0], sysIndex: 0 };
  const g = new SvgCtx(1100, 4000); let cur = -1; const ys = sc.staves.map(() => [Infinity, -Infinity]);
  const rec = y => { if (cur >= 0 && Number.isFinite(y)) { ys[cur][0] = Math.min(ys[cur][0], y); ys[cur][1] = Math.max(ys[cur][1], y); } };
  for (const [k, ia] of [['moveTo', 1], ['lineTo', 1], ['fillRect', 1], ['fillText', 2], ['arc', 1], ['ellipse', 1]]) { const f = g[k].bind(g); g[k] = (...a) => { rec(a[ia]); return f(...a); }; }
  for (const k of ['quadraticCurveTo', 'bezierCurveTo']) { const f = g[k].bind(g); g[k] = (...a) => { for (let i = 1; i < a.length; i += 2) rec(a[i]); return f(...a); }; }
  for (const name of ['drawVoice', 'drawMarks']) { const f = eng[name].bind(eng); eng[name] = (gg, C, P, s, ...r) => { cur = s; try { return f(gg, C, P, s, ...r); } finally { cur = -1; } }; }
  const hits = { events: [], measures: [], systems: [], caret: null };
  eng.drawSystem(g, L, 20, 10, 1000, { hits });
  const tops = hits.systems[0].tops, box = 4 * eng.sp;
  return { ys, tops, box, svg: g.toString() };
}
const cross = (r, label) => {
  const [a, b] = r.ys; ok(Number.isFinite(a[0]) && Number.isFinite(b[0]), label + ': both staves drew something');
  ok(a[1] < b[0], label + ': upper staff content ends (' + a[1].toFixed(1) + ') above the lower staff content (' + b[0].toFixed(1) + ')');
  ok(a[1] < r.tops[1], label + ': nothing of the upper staff reaches the lower staff lines (' + a[1].toFixed(1) + ' < ' + r.tops[1].toFixed(1) + ')');
  ok(b[0] > r.tops[0] + r.box, label + ': nothing of the lower staff rises into the upper staff lines');
};
const low = ['C2', 'G1', 'E2', 'A1'], high = ['C7', 'G6', 'E7', 'A6'];
// beamed eighths, upper staff far BELOW its lines, lower staff far ABOVE its lines
cross(extents(build(() => Array.from({ length: 8 }, (_, i) => n(low[i % 4])), () => Array.from({ length: 8 }, (_, i) => n(high[i % 4])))), 'beamed extreme notes');
// single quarters with flags and chords
cross(extents(build(() => low.map(p => n(p, { d: 4 })).concat(low.map(p => n(p, { d: 16 }))), () => high.map(p => n(p, { d: 4 })).concat(high.map(p => n(p, { d: 16 }))))), 'flagged extreme notes');
cross(extents(build(() => [{ k: 'c', p: ['C2', 'C3'], d: 4 }, { k: 'c', p: ['A1', 'E3'], d: 4 }, { k: 'c', p: ['C1', 'C4'], d: 2 }], () => [{ k: 'c', p: ['C6', 'C8'], d: 4 }, { k: 'c', p: ['A5', 'E7'], d: 4 }, { k: 'c', p: ['C5', 'C8'], d: 2 }])), 'chords');
// ordinary music keeps the compact classic spacing
const norm = extents(build(() => ['E4', 'F4', 'G4', 'A4'].map(p => n(p, { d: 4 })), () => ['C3', 'D3', 'E3', 'F3'].map(p => n(p, { d: 4 }))));
ok(norm.tops[1] - norm.tops[0] <= 116, 'ordinary notes keep a compact gap (' + (norm.tops[1] - norm.tops[0]) + 'px)');
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
