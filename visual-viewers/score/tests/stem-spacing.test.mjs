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

// ---- marks ABOVE the staff ride over very high notes (chord symbols, text marks, tempo ...) without touching them, and stay below the staff above
// Recorder: text boxes drawn by drawMarks (the marks) versus the strokes/heads drawn by drawVoice (notes, ledger lines, stems, beams), per staff.
function aboveReport(sc) {
  const eng = new Engraver({ sp: 8 }); eng.setScore(sc.hdr, sc.staves, { concert: false, total: sc.measures.length });
  const sts = resolveStatesX(sc.measures, sc.staves), preps = eng.prepBlock(sc.measures, sts, 0, sc.staves), systems = eng.layoutBlock(preps, sc.staves, 1000, true);
  const verses = eng.verseCount(preps, sc.staves), ext = eng.extents(preps, sc.staves, verses), spans = eng.collectSpans(preps);
  const L = { preps, staves: sc.staves, verses, ext, spans, total: sc.measures.length, sys: systems[0], sysIndex: 0 };
  const g = new SvgCtx(1100, 4000); let phase = null, cur = -1, px = 0, py = 0; const segs = [], texts = [];
  const seg = (x0, y0, x1, y1) => { if (phase === 'v') segs.push([cur, x0, y0, x1, y1]); };
  const mt = g.moveTo.bind(g), lt = g.lineTo.bind(g), fr = g.fillRect.bind(g), el = g.ellipse.bind(g), ft = g.fillText.bind(g), ar = g.arc.bind(g);
  g.moveTo = (x, y) => { px = x; py = y; return mt(x, y); }; g.lineTo = (x, y) => { seg(px, py, x, y); px = x; py = y; return lt(x, y); };
  g.fillRect = (x, y, w, h, ...r) => { seg(x, y, x + w, y); seg(x, y + h, x + w, y + h); seg(x, y, x, y + h); return fr(x, y, w, h, ...r); };
  g.ellipse = (x, y, rx, ry, ...r) => { seg(x - rx, y, x + rx, y); seg(x, y - ry, x, y + ry); return el(x, y, rx, ry, ...r); };
  g.arc = (x, y, rad, ...r) => { seg(x - rad, y, x + rad, y); seg(x, y - rad, x, y + rad); return ar(x, y, rad, ...r); };
  g.fillText = (t, x, y) => { if (phase === 'v') { const px_ = +/([\d.]+)px/.exec(g.font)[1], w = px_ * 0.6, x0 = g.textAlign === 'center' ? x - w / 2 : x; seg(x0, y - px_ * 0.4, x0 + w, y - px_ * 0.4); seg(x0, y, x0 + w, y); seg(x0, y - px_ * 0.4, x0, y); seg(x0 + w, y - px_ * 0.4, x0 + w, y); } if (phase === 'm') { const px_ = +/([\d.]+)px/.exec(g.font)[1], w = g.measureText(t).width; texts.push({ s: cur, t, x0: g.textAlign === 'center' ? x - w / 2 : x, x1: g.textAlign === 'center' ? x + w / 2 : x + w, y0: y - px_ * 0.8, y1: y }); } return ft(t, x, y); };
  for (const [name, ph] of [['drawVoice', 'v'], ['drawMarks', 'm']]) { const f = eng[name].bind(eng); eng[name] = (gg, C, P, s, ...r) => { cur = s; phase = ph; try { return f(gg, C, P, s, ...r); } finally { phase = null; } }; }
  const hits = { events: [], measures: [], systems: [], caret: null }; eng.drawSystem(g, L, 20, 10, 1000, { hits });
  return { segs, texts, tops: hits.systems[0].tops, box: 4 * eng.sp };
}
const hitsText = (t, [s, x0, y0, x1, y1]) => { if (s !== t.s) return false; const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0))); for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n; if (x > t.x0 && x < t.x1 && y > t.y0 && y < t.y1) return true; } return false; };
function aboveCase(label, sc, expectLift) {
  const r = aboveReport(sc); ok(r.texts.length >= 3, label + ': marks drawn (' + r.texts.length + ')');
  const bad = []; for (const t of r.texts) for (const sg of r.segs) if (hitsText(t, sg)) { bad.push(t.t); break; }
  ok(!bad.length, label + ': marks above the staff touch no note, ledger line, stem or beam' + (bad.length ? ' (' + bad.join(',') + ')' : ''));
  const lowestOf = s => Math.max(...r.segs.filter(q => q[0] === s).flatMap(q => [q[2], q[4]])), hiOf = s => Math.min(...r.texts.filter(q => q.s === s).map(q => q.y0));
  // the staff below: its marks stay under everything the staff above drew
  ok(hiOf(1) > lowestOf(0), label + ': marks of the lower staff (' + hiOf(1).toFixed(1) + ') start below the content of the upper staff (' + lowestOf(0).toFixed(1) + ')');
  ok(hiOf(0) >= 10 - 1, label + ': marks of the top staff stay inside the system (' + hiOf(0).toFixed(1) + ')');
  if (expectLift != null) { const t0 = r.texts.filter(q => q.s === 0 && /^[A-G]$/.test(q.t)).sort((a, b) => a.x0 - b.x0); ok(t0.length >= 2 && t0[0].y1 < t0[t0.length - 1].y1 - 8, label + ': the chord symbol over the high bar rises (' + (t0[0] && t0[0].y1.toFixed(1)) + ') above the one over the plain bar (' + (t0.length && t0[t0.length - 1].y1.toFixed(1)) + ')'); }
  return r;
}
const highBar = (hs, extra) => hs.map((p, i) => n(p, { d: 8, ...(i === 0 ? extra : {}) }));
const markedScore = (hi, lowStaff) => {
  const sc = build(i => i === 0 ? highBar(['C7', 'G6', 'E7', 'A6', 'C7', 'G6', 'E7', 'A6'], { cs: 'Cmaj7' }).concat([]) : [n('C5', { d: 4, cs: 'C' }), n('E5', { d: 4 }), n('G5', { d: 4 }), n('E5', { d: 4 })],
    i => i === 0 ? highBar(['C6', 'G5', 'E6', 'A5', 'C6', 'G5', 'E6', 'A5'], { cs: 'Dm7' }) : [n('C3', { d: 4, cs: 'Dm' }), n('E3', { d: 4 }), n('G3', { d: 4 }), n('E3', { d: 4 })]);
  sc.measures[0].v[0][0].splice(3, 0, { k: 'x', txt: 'dolce', pos: 'a' }); sc.measures[0].v[1][0].splice(3, 0, { k: 'x', txt: 'legato', pos: 'a' });
  return sc;
};
aboveCase('high notes + chord symbols + text mark', markedScore(), true);
// quarter notes with stems/flags (single notes) and a chord with a tempo mark
{ const sc = build(i => i === 0 ? ['C7', 'E7', 'G6', 'A6'].map((p, k) => n(p, { d: 4, cs: k % 2 ? undefined : 'Am7' })) : [n('C5', { d: 4, cs: 'C' }), n('E5', { d: 4 }), n('G5', { d: 4 }), n('E5', { d: 4 })], i => i === 0 ? [{ k: 'c', p: ['C6', 'C8'], d: 2, cs: 'F' }, { k: 'x', txt: 'cresc.', pos: 'a' }] : [n('C3', { d: 1, cs: 'G' })]);
  sc.measures[0].v[0][0].splice(1, 0, { k: 'o', t: 'text', txt: 'sempre', pos: 'a' }); aboveCase('single notes + chord + text above', sc, true); }
// ordinary music: marks stay at their classic height (no lift)
{ const r = aboveReport(build(() => [n('E5', { d: 4, cs: 'C' }), n('F5', { d: 4 }), n('G5', { d: 4 }), n('A5', { d: 4 })], () => [n('C3', { d: 4, cs: 'F' }), n('D3', { d: 4 }), n('E3', { d: 4 }), n('F3', { d: 4 })]));
  const c0 = r.texts.find(q => q.s === 0 && q.t === 'C'); ok(c0 && Math.abs(c0.y1 - (r.tops[0] - 2.2 * 8)) < 0.6, 'ordinary notes keep the chord symbol at its classic height (' + (c0 ? ((r.tops[0] - c0.y1) / 8).toFixed(2) : 'none drawn') + ' sp above the staff)'); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
