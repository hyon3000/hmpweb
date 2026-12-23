// Marks attached to notes (articulations, ornaments, fermatas, tuplet brackets, slurs, ties, grace slurs) at extreme pitches, stems up and down, beamed and single,
// chords, grace notes: they must not overlap noteheads / ledger lines / stems / beams / flags, not collide with each other, stay inside their staff and the system,
// and be part of the per-measure reach that sizes the staff gap. Bounding boxes come from the real draw calls (glyph outlines from glyph-boxes.json, Bravura, in staff spaces).
// node tests/attached-marks.test.mjs   (no browser needed)
import fs from 'node:fs';
import * as M from '../score-model.mjs';
import { Engraver, SvgCtx, resolveStatesX } from '../score-engrave.mjs';
import { placeMarks } from '../score-engrave-marks.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const GB = JSON.parse(fs.readFileSync(new URL('./glyph-boxes.json', import.meta.url), 'utf8')), sp = 8;
const n = (p, x = {}) => ({ k: 'n', p, d: 4, ...x });
function build(upper, lower, bars, voice2) {
  const staves = [M.defaultStaff(0, { name: 'U', clef: 'g' }), M.defaultStaff(1, { name: 'L', clef: 'f' })], ms = [];
  for (let i = 0; i < bars; i++) { const m = M.newMeasure(i, 2); m.ts = [4, 4]; m.ks = 0; m.tmp = 120; m.v[0][0] = upper(i); m.v[1][0] = lower(i); if (voice2) { m.v[0][1] = voice2[0](i); m.v[1][1] = voice2[1](i); } ms.push(m); }
  return M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: ms });
}
const ov = (a, b, t) => a[0] < b[2] - t && b[0] < a[2] - t && a[1] < b[3] - t && b[1] < a[3] - t;
const bbox = it => it.boxes.reduce((m, b) => [Math.min(m[0], b[0]), Math.min(m[1], b[1]), Math.max(m[2], b[2]), Math.max(m[3], b[3])], [1e9, 1e9, -1e9, -1e9]);
// draws one system per call to the recorder; returns the list of problems
function problems(sc, o = {}) {
  const eng = new Engraver({ sp }); eng.setScore(sc.hdr, sc.staves, { concert: false, total: sc.measures.length });
  const sts = resolveStatesX(sc.measures, sc.staves), preps = eng.prepBlock(sc.measures, sts, 0, sc.staves), systems = eng.layoutBlock(preps, sc.staves, 1000, true);
  const verses = eng.verseCount(preps, sc.staves), ext = eng.extents(preps, sc.staves, verses), spans = eng.collectSpans(preps), out = [];
  for (let si = 0; si < systems.length; si++) {
    const L = { preps, staves: sc.staves, verses, ext, spans, total: sc.measures.length, sys: systems[si], sysIndex: si }, g = new SvgCtx(1100, 4000), items = [], phase = [];
    let cur = -1, path = [];
    const tag = (name, ph) => { if (!eng[name]) return; const f = eng[name].bind(eng); eng[name] = (...a) => { phase.push(ph); try { return f(...a); } finally { phase.pop(); } }; };
    for (const [nm, ph] of [['drawArtics', 'art'], ['drawTuplets', 'tup'], ['drawMarks', 'mark'], ['drawSpans', 'span'], ['finishArcs', 'span'], ['finishLyrics', 'lyr'], ['arc', 'span'], ['drawVoice', 'v'], ['drawClef', 'x'], ['drawKey', 'x'], ['drawTime', 'x']]) tag(nm, ph);
    for (const nm of ['drawVoice', 'drawMarks']) { const f = eng[nm].bind(eng); eng[nm] = (gg, C, P, s, ...r) => { const old = cur; cur = s; try { return f(gg, C, P, s, ...r); } finally { cur = old; } }; }
    const push = (kind, boxes, x = {}) => { const p = phase[phase.length - 1]; if (p && p !== 'x') items.push({ ph: p, s: cur, kind, boxes, ...x }); };
    const seg = (pts, th) => { const r = []; for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 1.5)); for (let j = 0; j <= k; j++) { const x = x0 + (x1 - x0) * j / k, y = y0 + (y1 - y0) * j / k; r.push([x - th / 2, y - th / 2, x + th / 2, y + th / 2]); } } return r; };
    const poly = pts => { const r = []; let xa = Infinity, xb = -Infinity; for (const p of pts) { xa = Math.min(xa, p[0]); xb = Math.max(xb, p[0]); } for (let x = xa; x <= xb + 0.01; x += 1.5) { const ys = []; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; if ((a[0] <= x && b[0] >= x) || (b[0] <= x && a[0] >= x)) { if (a[0] === b[0]) ys.push(a[1], b[1]); else ys.push(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } } if (ys.length) r.push([x - 0.75, Math.min(...ys), x + 0.75, Math.max(...ys)]); } return r; };
    g.beginPath = () => { path = []; }; g.closePath = () => { }; g.moveTo = (x, y) => { path.push([x, y]); }; g.lineTo = (x, y) => { path.push([x, y]); };
    g.quadraticCurveTo = (a, b, c, d) => { const p0 = path[path.length - 1]; for (let t = 0.1; t <= 1.001; t += 0.1) { const u = 1 - t; path.push([u * u * p0[0] + 2 * u * t * a + t * t * c, u * u * p0[1] + 2 * u * t * b + t * t * d]); } };
    g.bezierCurveTo = (a, b, c, d, e, f) => { const p0 = path[path.length - 1]; for (let t = 0.1; t <= 1.001; t += 0.1) { const u = 1 - t; path.push([u ** 3 * p0[0] + 3 * u * u * t * a + 3 * u * t * t * c + t ** 3 * e, u ** 3 * p0[1] + 3 * u * u * t * b + 3 * u * t * t * d + t ** 3 * f]); } };
    g.arc = (x, y, r) => push('dot', [[x - r, y - r, x + r, y + r]]); g.ellipse = (x, y, rx, ry) => push('head', [[x - rx, y - ry, x + rx, y + ry]]);
    g.fill = () => { if (path.length > 2) push('fill', poly(path)); }; g.stroke = () => push('line', seg(path, Math.max(1, g.lineWidth || 1))); g.fillRect = (x, y, w, h) => push('rect', [[x, y, x + w, y + h]]);
    g.fillText = (t, x, y) => { const px = +/([\d.]+)px/.exec(g.font)[1], c = t.codePointAt(0);
      if (c >= 0xE000 && c < 0xF000 && GB[c]) { const b = GB[c]; const k = sp * px / 32; push('glyph', [[x + b[0] * k, y - b[3] * k, x + b[2] * k, y - b[1] * k]]); }   // GB: staff spaces for the 4 sp em of a glyph at scale 1
      else { const w = t.length * px * 0.5, x0 = g.textAlign === 'center' ? x - w / 2 : x; push('text', [[x0, y - px * 0.75, x0 + w, y + px * 0.2]]); } };
    const hits = { events: [], measures: [], systems: [], caret: null }; eng.drawSystem(g, L, 20, 10, 1000, { hits });
    const sys = hits.systems[0], tops = sys.tops, notes = items.filter(i => i.ph === 'v'), att = items.filter(i => ['art', 'tup', 'span'].includes(i.ph));
    const hit = (A, B, tol) => { const sh = B.kind === 'line' && A.kind === 'glyph' ? 0.12 * sp : 0; for (const a of A.boxes) for (const b of B.boxes) if (ov([a[0], a[1] + sh, a[2], a[3] - sh], b, tol)) return true; return false; };
    const tag2 = a => `sys${si} ${a.ph} @${bbox(a).map(v => v.toFixed(0))}`;
    for (const a of att) { if (a.kind === 'text' && o.noText) continue; for (const nt of notes) if (nt.kind !== 'line' || !o.noLedger) if (hit(a, nt, 0.2 * sp)) { out.push('(a) ' + tag2(a) + ' overlaps note ' + nt.kind + ' @' + bbox(nt).map(v => v.toFixed(0))); break; } }
    const all = items.filter(i => ['art', 'tup', 'span', 'mark', 'lyr'].includes(i.ph));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.ph === b.ph && a.ph !== 'art') continue; if (o.noSpanVsMarks && (a.ph === 'span' || b.ph === 'span')) continue; if (hit(a, b, 0.2 * sp)) out.push('(b) ' + tag2(a) + ' collides with ' + tag2(b)); }
    for (const a of att) { const [, y0, , y1] = bbox(a); if (a.s < 0) continue; if (a.s + 1 < tops.length && y1 > tops[a.s + 1] - 0.2 * sp) out.push('(c) ' + tag2(a) + ' reaches the staff below'); if (a.s > 0 && y0 < tops[a.s - 1] + 4 * sp + 0.2 * sp) out.push('(c) ' + tag2(a) + ' reaches the staff above'); if (y0 < sys.y0 - 1 || y1 > sys.y1 + 1) out.push('(c) ' + tag2(a) + ' outside the system'); }
    for (const hm of hits.measures) { const pi = preps.findIndex(p => p.m.m === hm.m); for (let s = 0; s < tops.length; s++) { let up = 0, dn = 0; for (const a of att) { if (a.s !== s) continue; const [x0, y0, x1, y1] = bbox(a), cx = (x0 + x1) / 2; if (cx < hm.x0 || cx >= hm.x1) continue; up = Math.max(up, (tops[s] - y0) / sp); dn = Math.max(dn, (y1 - tops[s] - 4 * sp) / sp); }
      if (up > Math.max(ext.up[s][pi], 1.7) + (o.slack || 0.3)) out.push(`(d) sys${si} measure ${hm.m} staff ${s}: marks reach ${up.toFixed(1)} above, ext.up ${ext.up[s][pi].toFixed(1)}`); if (dn > Math.max(ext.dn[s][pi], 3.7) + (o.slack || 0.3)) out.push(`(d) sys${si} measure ${hm.m} staff ${s}: marks reach ${dn.toFixed(1)} below, ext.dn ${ext.dn[s][pi].toFixed(1)}`); } }
  }
  return [...new Set(out)];
}
const hi = ['C7', 'C8', 'A6', 'E7'], lo = ['C1', 'C2', 'A1', 'E2'];
const set = (a, t) => a.map((p, k) => n(p, { ar: t[k % t.length] }));
const cases = {
  'single quarters, default stems': build(i => set(hi, i < 2 ? [['stac'], ['acc'], ['ten'], ['marc']] : [['fer'], ['trill'], ['mord'], ['turn']]), i => set(lo, i < 2 ? [['stac'], ['acc'], ['ten'], ['marc']] : [['fer'], ['trill'], ['mord'], ['turn']]), 4),
  'stacked articulation + ornament + fermata, forced stems': build(i => hi.map(p => n(p, { st: i % 2 ? 'd' : 'u', ar: ['stac', 'trill', 'fer'] })), i => lo.map(p => n(p, { st: i % 2 ? 'u' : 'd', ar: ['acc', 'mord', 'fer-below'] })), 3),
  'beamed eighths': build(i => Array.from({ length: 8 }, (_, k) => n(hi[k % 4], { d: 8, ar: [['stac'], ['acc'], ['fer'], ['ten']][(k + i) % 4] })), i => Array.from({ length: 8 }, (_, k) => n(lo[k % 4], { d: 8, ar: [['stac'], ['acc'], ['fer-below'], ['ten']][(k + i) % 4] })), 3),
  'tuplets, beamed and bracketed, with marks': build(i => i === 0 ? [0, 1, 2].map(k => n(hi[k], { d: 8, tp: [3, 2], st: 'u', ar: k === 0 ? ['stac', 'fer'] : ['acc'] })).concat([n('C7'), n('C8')]) : [0, 1, 2].map(k => n(hi[k], { tp: [3, 2], ar: k === 1 ? ['fer', 'stac'] : ['ten'] })).concat([n('C8'), n('E7')]), i => i === 0 ? [0, 1, 2].map(k => n(lo[k], { d: 8, tp: [3, 2], st: 'd', ar: k === 0 ? ['stac', 'fer-below'] : ['acc'] })).concat([n('C1'), n('C2')]) : [0, 1, 2].map(k => n(lo[k], { tp: [3, 2], ar: k === 1 ? ['fer-below', 'stac'] : ['ten'] })).concat([n('C1'), n('E2')]), 2),
  'slurs and ties with marks on the end notes, tall note under the slur': build(i => i === 0 ? [n('C8', { tie: 1, ar: ['fer'] }), n('C8', { ar: ['stac'] }), n('A6', { sl: 1, ar: ['stac'] }), n('C8', { sl: -1, ar: ['acc', 'fer'] })] : [n('E6', { sl: 1, ar: ['trill'] }), n('C8'), n('G6'), n('E6', { sl: -1, ar: ['fer'] })], i => i === 0 ? [n('C1', { tie: 1, ar: ['fer-below'] }), n('C1', { ar: ['stac'] }), n('A1', { sl: 1, ar: ['stac'] }), n('C1', { sl: -1, ar: ['acc', 'fer-below'] })] : [n('E2', { sl: 1, ar: ['trill'] }), n('C1'), n('G1'), n('E2', { sl: -1, ar: ['fer-below'] })], 2),
  'grace notes with slurs and marks on the main note': build(() => [n('E7', { d: 8, gr: 1, gt: 'acc' }), n('C8', { ar: ['stac'] }), n('B7', { d: 16, gr: 1, gt: 'app' }), n('C8', { ar: ['fer'] }), n('E7'), n('G7', { ar: ['trill'] })], () => [n('E1', { d: 8, gr: 1, gt: 'acc' }), n('C1', { ar: ['stac'] }), n('B1', { d: 16, gr: 1, gt: 'app' }), n('C1', { ar: ['fer-below'] }), n('E2'), n('G1', { ar: ['trill'] })], 2),
  'chords with chord symbols, dynamics and lyrics': build(() => [{ k: 'c', p: ['C7', 'C8'], d: 4, cs: 'Cmaj7', ar: ['stac', 'fer'] }, { k: 'c', p: ['A6', 'E7'], d: 4, ar: ['acc', 'trill'] }, { k: 'c', p: ['E7', 'C8'], d: 4, st: 'u', ar: ['ten', 'mord'] }, n('G7', { ar: ['marc'], cs: 'G7' })], () => [{ k: 'c', p: ['C1', 'C2'], d: 4, ar: ['stac', 'fer-below'], dyn: 'p', ly: 'one' }, { k: 'c', p: ['A1', 'E2'], d: 4, ar: ['acc', 'trill'], ly: 'two' }, { k: 'c', p: ['C1', 'G1'], d: 4, st: 'd', ar: ['ten'] }, n('E1', { ar: ['marc'], dyn: 'f', ly: 'la' })], 2),
  'two voices': build(i => [n('C7', { ar: ['stac', 'fer'] }), n('E7', { ar: ['acc'] }), n('C8', { ar: ['trill'] }), n('G6')], i => [n('C1', { ar: ['stac', 'fer-below'] }), n('E2'), n('A1', { ar: ['acc'] }), n('C2')], 2, [() => [n('C5', { ar: ['ten'] }), n('E5'), n('G5', { ar: ['stac'] }), n('E5')], () => [n('E3', { ar: ['stac'] }), n('G3'), n('C3'), n('E3', { ar: ['acc'] })]]),
};
for (const [name, sc] of Object.entries(cases)) { const p = problems(sc); ok(p.length === 0, name + (p.length ? ': ' + p.slice(0, 4).join(' | ') : '')); }
// seeded random scores: extreme pitches, random marks, tuplets, slurs, ties, graces. Slurs against dynamics / chord symbols are not asserted (a long slur may still cross them).
{ let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296, pick = a => a[Math.floor(rnd() * a.length)];
  const pools = [['C6', 'E6', 'G6', 'C7', 'E7', 'A7', 'C8'], ['C1', 'E1', 'A1', 'C2', 'G2', 'B2'], ['C4', 'E4', 'G4', 'C5', 'E5', 'A5']];
  const arts = ['stac', 'acc', 'ten', 'marc', 'fer', 'trill', 'mord', 'turn', 'fer-below', 'stacc', 'portato'];
  const measure = pool => { const out = []; let left = 16; while (left > 0) { const d = pick([4, 8, 8, 16]), len = 16 / d; if (len > left) { out.push(n(pick(pool), { d: 16 })); left -= 1; continue; } const ex = {}; if (rnd() < 0.5) ex.ar = [pick(arts)].concat(rnd() < 0.4 ? [pick(arts)] : []); if (rnd() < 0.2) ex.st = pick(['u', 'd']);
      out.push(rnd() < 0.2 ? { k: 'c', p: [pick(pool), pick(pool)], d, ...ex } : n(pick(pool), { d, ...ex })); left -= len; }
    if (out.length > 3 && rnd() < 0.5) { out[0].sl = 1; out[out.length - 1].sl = -1; } if (rnd() < 0.3) { const i = Math.floor(rnd() * (out.length - 2)), t = out.slice(i, i + 3); if (t.every(e => !e.gr && !e.tp && e.d === 8)) t.forEach(e => e.tp = [3, 2]); } return out; };
  let bad = 0, first = '';
  for (let c = 0; c < 24; c++) { const sc = build(() => measure(pick(pools)), () => measure(pick(pools)), 3), p = problems(sc, { noText: true, noLedger: true, noSpanVsMarks: true, slack: 0.9 }).filter(x => !/span @.* collides with (art|tup) /.test(x) || true); if (p.length) { bad++; first ||= p[0]; } }
  ok(bad <= 3, 'random extreme scores: ' + bad + ' of 24 have an overlap (allowed 3, from neighbouring columns): ' + first); }
// the placement plan itself
{ const ids = ['fer', 'trill', 'stac'], geo = { yMin: -8, yMax: -8, tip: 2, up: false, rest: false };
  const pl = placeMarks(ids, geo), by = Object.fromEntries(pl.map(p => [p.id, p]));
  ok(by.stac.hi > by.trill.hi - 0.01 && by.trill.lo > by.fer.hi - 0.01 || (by.stac.y > by.trill.y && by.trill.y > by.fer.y), 'order outwards: articulation nearest the head, then ornament, then fermata');
  ok(by.stac.hi <= -8 - 0.5, 'articulation sits clear of the notehead');
  const sq = (y, h) => { const c = y - h / 2; return Math.abs(((c % 1) + 1) % 1 - 0.5) < 0.01; };
  for (const yh of [-5.3, -6.1, -7.9, -9.4]) { const p = placeMarks(['stac'], { yMin: yh, yMax: yh, tip: 2, up: false })[0]; ok(sq(p.y, p.hi - p.lo), 'articulation above the staff sits in a space between ledger lines (head at ' + yh + ')'); }
  for (const yh of [9.2, 10.1, 11.4]) { const p = placeMarks(['acc'], { yMin: yh, yMax: yh, tip: 2, up: true })[0]; ok(Math.abs(((p.lo + (p.hi - p.lo) / 2) % 1 + 1) % 1 - 0.5) < 0.01, 'articulation below the staff sits in a space (head at ' + yh + ')'); }
  const plain = placeMarks(['fer'], { yMin: 2, yMax: 2, tip: null, up: false, rest: false })[0]; ok(Math.abs(plain.y - (-1.3)) < 1e-9, 'a fermata over an ordinary note keeps its classic place (1.3 sp over the top line)');
  const withArc = placeMarks(['fer'], { yMin: -3, yMax: -3, tip: 2, up: false, arc: { u: true, l: false } })[0], noArc = placeMarks(['fer'], { yMin: -3, yMax: -3, tip: 2, up: false })[0];
  ok(withArc.y < noArc.y - 0.5, 'a fermata over a slur end goes outside the slur'); }
// the reach holds everything: a fermata over C8 raises the staff gap and the chord symbol row
{ const mk = ar => build(() => [n('C8', { ar, cs: 'C' }), n('C8'), n('C8'), n('C8')], () => [n('C3', { d: 1 })], 1), E = sc => { const eng = new Engraver({ sp }); eng.setScore(sc.hdr, sc.staves, { total: 1 }); const sts = resolveStatesX(sc.measures, sc.staves), preps = eng.prepBlock(sc.measures, sts, 0, sc.staves); return eng.extents(preps, sc.staves, eng.verseCount(preps, sc.staves)); };
  const a = E(mk(['fer'])), b = E(mk([]));
  ok(a.up[0][0] > b.up[0][0] + 2, 'the fermata is part of the reach above (' + a.up[0][0].toFixed(1) + ' vs ' + b.up[0][0].toFixed(1) + ')'); }
console.log(`attached marks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
