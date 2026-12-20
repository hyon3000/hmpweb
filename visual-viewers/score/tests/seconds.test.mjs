// Seconds in chords (node, no browser): neighbouring heads must be drawn O I O (stem between them), never O O I.
import { cp, GL, HEAD_W } from '../score-glyphs.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const SP = 8, HW = HEAD_W * SP, SW = Math.max(1, SP * 0.13);
const draw = (voices, o = {}) => {
  const sc = { hdr: { hmpscore: 2, title: 't', tpq: 960 }, staves: [{ staff: 0, name: 'P', clef: 'g' }], measures: [{ m: 0, v: [voices] }] };
  const svg = renderSvg(sc, { title: false, sp: SP, ...o }).svg.replace(/<style>[\s\S]*?<\/style>/, '');
  const glyphs = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="[\d.]+" font-family="Bravura"[^>]*>(.)<\/text>/gu)].map(m => ({ x: +m[1], y: +m[2], c: m[3] }));
  const paths = [...svg.matchAll(/<path d="M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)"/g)].map(m => ({ x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4] }));
  const of = code => glyphs.filter(g => g.c === cp(code)).sort((a, b) => b.y - a.y);   // lowest pitch first
  return { glyphs, of, stems: paths.filter(p => p.x0 === p.x1 && p.x0 > 60 && Math.abs(p.y1 - p.y0) > 2.5 * SP), ledgers: paths.filter(p => p.y0 === p.y1 && p.x1 - p.x0 < 4 * SP && p.x1 - p.x0 > 0) };
};
const near = (a, b, m) => ok(Math.abs(a - b) < 0.01, m + ` (${a} vs ${b})`);
const chord = (p, d = 4, x = {}) => [{ k: 'c', p, d, ...x }];
// stem up: C4 normal (left of the stem), D4 displaced to the right of the stem
{
  const r = draw([chord(['C4', 'D4'])]), h = r.of(GL.h4), [lo, hi] = h;
  ok(h.length === 2 && r.stems.length === 1, 'C4+D4: two heads, one stem');
  ok(hi.x > lo.x, 'C4+D4 up: upper head right of lower head');
  near(r.stems[0].x0, lo.x + HW - SW / 2, 'C4+D4 up: stem on the right edge of the lower (normal) head');
  near(hi.x, r.stems[0].x0 - SW / 2, 'C4+D4 up: upper head starts at the stem left edge (touches, O I O)');
  ok(lo.x + HW <= r.stems[0].x0 + SW && hi.x + HW > r.stems[0].x0 + SW, 'C4+D4 up: stem between the heads');
}
// stem down: D5 normal (right of stem), C5 displaced to the left
{
  const r = draw([chord(['C5', 'D5'])]), h = r.of(GL.h4), [lo, hi] = h;
  ok(h.length === 2 && r.stems.length === 1, 'C5+D5: two heads, one stem');
  ok(lo.x < hi.x, 'C5+D5 down: lower head left of upper head');
  near(r.stems[0].x0, hi.x + SW / 2, 'C5+D5 down: stem on the left edge of the upper (normal) head');
  near(lo.x + HW, r.stems[0].x0 + SW / 2, 'C5+D5 down: lower head ends at the stem right edge (O I O)');
}
// cluster C D E, stem up: C normal, D right, E normal (alternating)
{
  const r = draw([chord(['C4', 'D4', 'E4'])]), [c, d, e] = r.of(GL.h4);
  ok(c && Math.abs(c.x - e.x) < 0.01 && d.x > c.x, 'C D E up: C and E on the stem side, D displaced right');
  near(r.stems[0].x0, c.x + HW - SW / 2, 'C D E up: stem at right edge of normal heads');
}
{
  const r = draw([chord(['C5', 'D5', 'E5'])]), [c, d, e] = r.of(GL.h4);
  ok(c && Math.abs(c.x - e.x) < 0.01 && d.x < c.x, 'C D E down: D displaced left (stem down: start from top note on normal side)');
  near(r.stems[0].x0, e.x + SW / 2, 'C D E down: stem at left edge of normal heads');
}
// a non-adjacent chord is unchanged (third: no displacement)
{ const r = draw([chord(['C4', 'E4'])]), [c, e] = r.of(GL.h4); near(c.x, e.x, 'third: heads aligned'); }
// whole-note second: no stem, lower left, upper right
{
  const r = draw([chord(['C4', 'D4'], 1)]), [lo, hi] = r.of(GL.h1);
  ok(lo && hi && r.stems.length === 0 && hi.x > lo.x && hi.x - lo.x > 10 && hi.x - lo.x < 14, 'whole-note second: lower left, upper right, no stem');
}
// dots: right of the displaced pair for both heads; accidentals: left of the leftmost head (down: left of the displaced head)
{
  const r = draw([chord(['C4', 'D4'], 4, { dt: 1 })]), heads = r.of(GL.h4), dots = r.of(GL.dot), maxR = Math.max(...heads.map(h => h.x + HW));
  ok(dots.length === 2 && dots.every(d => d.x >= maxR), 'dots of a second sit right of the displaced head');
}
{
  const r = draw([chord(['C#5', 'D#5'])]), heads = r.of(GL.h4), acc = r.of(GL['#']), minL = Math.min(...heads.map(h => h.x));
  ok(acc.length === 2 && acc.every(a => a.x + SP <= minL + 0.01), 'accidentals of a stem-down second stay left of the leftmost (displaced) head');
}
// ledger lines cover the displaced head: stem up C4+B3... lowest head on ledger line, upper displaced on ledger line too (C4,D4 none; A3+B3 -> A3 ledger? use C4 displaced by B3)
{
  const r = draw([chord(['B3', 'C4'])]), [b, c] = r.of(GL.h4), L = r.ledgers.find(l => Math.abs(l.y0 - (c.y + 0.5)) < 0.01 && l.x0 < c.x && l.x1 > c.x + HW);
  ok(!!L, 'ledger line of the displaced C4 head covers it');
  ok(b.x < c.x, 'B3+C4: C4 displaced right');
}
// two voices, unison: the existing voice offset still separates the two heads
{
  const r = draw([[{ k: 'n', p: 'E4', d: 4, st: 'u' }], [{ k: 'n', p: 'E4', d: 4, st: 'd' }]]), h = r.of(GL.h4);
  ok(h.length === 2 && Math.abs(h[0].y - h[1].y) < 0.01, 'two voices: two heads at the same pitch');
}
console.log(`seconds tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
