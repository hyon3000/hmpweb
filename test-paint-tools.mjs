// Paint: brushes, retouch tools, gradients, patterns and fills (pure functions, no browser).  Run: node test-paint-tools.mjs
import { Stroke, BRUSHES, PENCIL, brushById } from './visual-viewers/paint/paint-brush.mjs?v=d354ff1a';
import { gradientT, stopColor, renderGradient, makePattern, patternImage, solidImage, putThrough, GRADIENTS, PATTERNS } from './visual-viewers/paint/paint-fill.mjs?v=ef2b0380';
import { createLayer, createDoc, History, getPixel } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeMask, rectMask } from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL', msg); } };
const near = (a, b, t = 1) => Math.abs(a - b) <= t;
const white = (w, h) => createLayer(w, h, { fill: [255, 255, 255, 255] });
const clear = (w, h) => createLayer(w, h);
const line = (stroke, pts) => { for (const [x, y, p] of pts) stroke.add(x, y, p ?? 1); return stroke.end(); };

// --- pencil: hard pixels, exact colour, no smoothing
{
  const l = white(20, 10), s = new Stroke({ target: l, tool: 'paint', brush: 'pencil', size: 1, color: [255, 0, 0, 255] });
  const d = line(s, [[2.5, 4.5], [15.5, 4.5]]);
  let row = true, other = true;
  for (let x = 0; x < 20; x++) { const p = getPixel(l, x, 4); const inside = x >= 2 && x <= 15; if (inside !== (p[0] === 255 && p[1] === 0 && p[2] === 0)) row = false; }
  for (let x = 0; x < 20; x++) for (const y of [3, 5]) { const p = getPixel(l, x, y); if (p[1] !== 255) other = false; }
  check(row, 'pencil draws exactly x 2..15 on row 4');
  check(other, 'pencil touches no neighbouring rows');
  check(d && d.x <= 2 && d.x + d.w >= 16, 'pencil reports the changed area');
  const vals = new Set(); for (let o = 0; o < l.data.length; o += 4) vals.add(l.data[o + 1]);
  check([...vals].every(v => v === 0 || v === 255), 'pencil has no in-between colours');
}
// --- round brush: soft edge, opacity is the most one stroke can cover, crossing itself does not darken
{
  const l = white(60, 60), s = new Stroke({ target: l, tool: 'paint', brush: 'brush', size: 16, opacity: 0.5, flow: 1, color: [0, 0, 0, 255] });
  line(s, [[10, 30], [50, 30], [30, 10], [30, 50]]);
  const c = getPixel(l, 30, 30), e = getPixel(l, 20, 30);
  check(near(c[0], 128, 2), 'opacity 0.5 at the crossing gives half grey, not darker: ' + c[0]);
  check(near(e[0], 128, 2), 'opacity 0.5 along the stroke: ' + e[0]);
  const edge = getPixel(l, 20, 37);
  check(edge[0] > 128 && edge[0] < 255, 'soft brush edge is in between: ' + edge[0]);
  check(getPixel(l, 20, 45)[0] === 255, 'outside the brush stays white');
}
// --- flow builds up inside one stroke; opacity caps it
{
  const l = white(40, 20), s = new Stroke({ target: l, tool: 'paint', brush: 'brush', size: 10, flow: 0.1, opacity: 1, hardness: 1, color: [0, 0, 0, 255] });
  line(s, [[5, 10], [35, 10]]);
  const v = getPixel(l, 20, 10)[0];
  check(v < 200 && v > 0, 'low flow builds up over many stamps: ' + v);
}
// --- marker: no build-up inside one stroke
{
  const l = white(40, 40), s = new Stroke({ target: l, tool: 'paint', brush: 'marker', size: 10, color: [0, 0, 255, 255] });
  line(s, [[5, 20], [35, 20], [5, 20]]);
  const a = getPixel(l, 20, 20), m = brushById('marker');
  check(near(a[0], Math.round(255 * (1 - m.alpha)), 2), 'marker stays at its own strength when going over itself: ' + a[0]);
}
// --- calligraphy brushes are flat nibs at 45 and 135 degrees
{
  const footprint = id => { const l = clear(41, 41), s = new Stroke({ target: l, tool: 'paint', brush: id, size: 24, color: [0, 0, 0, 255] }); line(s, [[20.5, 20.5]]); return l; };
  const a = footprint('calligraphy1'), b = footprint('calligraphy2');
  const al = (l, x, y) => getPixel(l, x, y)[3];
  check(al(a, 28, 28) > 128 && al(a, 28, 12) === 0, 'calligraphy 1 reaches along 45 degrees, not across');
  check(al(b, 28, 12) > 128 && al(b, 28, 28) === 0, 'calligraphy 2 reaches along 135 degrees, not across');
}
// --- airbrush: scattered dots, repeatable with a seed, more paint while standing still
{
  const run = (ticks) => { const l = clear(41, 41), s = new Stroke({ target: l, tool: 'paint', brush: 'airbrush', size: 20, seed: 5, color: [0, 0, 0, 255] }); s.add(20, 20); for (let k = 0; k < ticks; k++) s.tick(); s.end(); let n = 0; for (let o = 3; o < l.data.length; o += 4) n += l.data[o]; return { l, n }; };
  const one = run(0), again = run(0), more = run(10);
  check(one.n > 0 && one.n === again.n, 'airbrush is repeatable with a seed');
  check(more.n > one.n, 'airbrush sprays more while the pointer stands still');
  let gaps = 0; for (let y = 15; y < 25; y++) for (let x = 15; x < 25; x++) if (getPixel(one.l, x, y)[3] === 0) gaps++;
  check(gaps > 0, 'airbrush leaves gaps between dots');
}
// --- all brush styles draw something inside their stroke
{
  let ok = 0;
  for (const b of [...BRUSHES, PENCIL]) {
    const l = white(60, 30), s = new Stroke({ target: l, tool: 'paint', brush: b.id, size: 12, seed: 3, color: [200, 0, 0, 255] });
    line(s, [[8, 15, 0.8], [52, 15, 1]]);
    let changed = 0; for (let x = 10; x < 50; x++) if (getPixel(l, x, 15)[1] < 255) changed++;
    if (changed > 10) ok++; else console.log('  brush draws little:', b.id, changed);
  }
  check(ok === BRUSHES.length + 1, `every brush style paints (${ok}/${BRUSHES.length + 1})`);
}
// --- pressure makes the line thinner
{
  const width = p => { const l = white(60, 40), s = new Stroke({ target: l, tool: 'paint', brush: 'brush', size: 20, hardness: 1, color: [0, 0, 0, 255] }); line(s, [[10, 20, p], [50, 20, p]]); let n = 0; for (let y = 0; y < 40; y++) if (getPixel(l, 30, y)[0] < 128) n++; return n; };
  check(width(0.2) < width(1), 'light pen pressure draws a thinner line');
}
// --- eraser: to transparent, or paints colour 2
{
  const l = createLayer(30, 30, { fill: [10, 20, 30, 255] }), s = new Stroke({ target: l, tool: 'erase', brush: 'brush', size: 10, hardness: 1, color: [0, 0, 0, 255] });
  line(s, [[5, 15], [25, 15]]);
  check(getPixel(l, 15, 15)[3] === 0, 'eraser makes pixels transparent');
  check(getPixel(l, 15, 2)[3] === 255, 'eraser leaves the rest');
  const w = createLayer(30, 30, { fill: [10, 20, 30, 255] }), e2 = new Stroke({ target: w, tool: 'erase', nib: 'square', size: 8, hardness: 1, eraseTo: [255, 255, 0, 255] });
  line(e2, [[5, 15], [25, 15]]);
  const p = getPixel(w, 15, 15);
  check(p[0] === 255 && p[1] === 255 && p[2] === 0 && p[3] === 255, 'Paint-style eraser paints colour 2');
}
// --- selection limits painting; lock transparency keeps empty pixels empty
{
  const doc = createDoc(30, 30), l = doc.layers[0], sel = rectMask(30, 30, 0, 0, 15, 30);
  const s = new Stroke({ target: l, tool: 'paint', brush: 'brush', size: 10, hardness: 1, color: [0, 0, 0, 255], sel });
  line(s, [[2, 15], [28, 15]]);
  check(getPixel(l, 10, 15)[0] === 0 && getPixel(l, 20, 15)[0] === 255, 'painting stays inside the selection');
  const t = clear(30, 30); t.data.set([255, 255, 255, 255], (15 * 30 + 5) * 4);
  const s2 = new Stroke({ target: t, tool: 'paint', brush: 'brush', size: 12, hardness: 1, color: [0, 0, 255, 255], lockAlpha: true });
  line(s2, [[2, 15], [28, 15]]);
  check(getPixel(t, 5, 15).join() === '0,0,255,255' && getPixel(t, 10, 15)[3] === 0, 'lock transparency paints only existing pixels');
}
// --- undo restores exactly; history saves tiles only once per step
{
  const doc = createDoc(300, 200), l = doc.layers[0], h = new History(doc), before = Uint8ClampedArray.from(l.data);
  h.begin('Brush');
  const s = new Stroke({ target: l, history: h, tool: 'paint', brush: 'oil', size: 30, seed: 1, color: [0, 128, 0, 255] });
  line(s, [[20, 20], [280, 180], [20, 180]]);
  const step = h.end();
  check(step && step.tiles.length >= 3 && step.tiles.length <= 6, 'brush stroke saved as tiles: ' + step?.tiles.length);
  const after = Uint8ClampedArray.from(l.data);
  h.undo();
  check(l.data.every((v, i) => v === before[i]), 'undo puts the pixels back exactly');
  h.redo();
  check(l.data.every((v, i) => v === after[i]), 'redo paints the stroke again exactly');
}
// --- painting into a mask (one byte per pixel)
{
  const m = { x: 0, y: 0, width: 20, height: 20, data: new Uint8Array(400).fill(255) };
  const s = new Stroke({ target: m, tool: 'paint', brush: 'brush', size: 6, hardness: 1, color: [0, 0, 0, 255] });
  line(s, [[2, 10], [18, 10]]);
  check(m.data[10 * 20 + 10] === 0 && m.data[2 * 20 + 10] === 255, 'black paints a layer mask closed');
}
// --- clone stamp copies from the source offset; healing keeps the target's colour but takes the source's texture
{
  const l = white(80, 40);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 30; x++) l.data.set((x + y) % 4 < 2 ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * 80 + x) * 4);
  const s = new Stroke({ target: l, tool: 'clone', size: 12, hardness: 1, source: [-50, 0] });
  line(s, [[55, 20], [65, 20]]);
  let same = 0; for (let x = 56; x < 64; x++) for (let y = 17; y < 23; y++) if (getPixel(l, x, y).join() === getPixel(l, x - 50, y).join()) same++;
  check(same === 48, 'clone stamp copies the source pixels: ' + same + '/48');
  const h = createLayer(80, 40, { fill: [200, 60, 60, 255] });
  for (let y = 0; y < 40; y++) for (let x = 0; x < 30; x++) h.data.set((x + y) % 4 < 2 ? [100, 100, 100, 255] : [140, 140, 140, 255], (y * 80 + x) * 4);
  const s2 = new Stroke({ target: h, tool: 'heal', size: 16, hardness: 1, source: [-50, 0] });
  line(s2, [[60, 20]]);
  const a = getPixel(h, 60, 20), b = getPixel(h, 62, 20); // source x 10 is a light stripe, x 12 a dark one
  check(a[0] > a[2] + 60 && Math.abs(a[0] - b[0]) > 10, 'healing keeps the red of the target and takes the stripes: ' + a + ' / ' + b);
}
// --- smudge pushes colour along; blur softens; sharpen hardens; dodge lightens; burn darkens; sponge desaturates
{
  const l = white(60, 20); for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) l.data.set([0, 0, 0, 255], (y * 60 + x) * 4);
  const s = new Stroke({ target: l, tool: 'smudge', size: 10, strength: 0.8 });
  line(s, [[15, 10], [35, 10]]);
  check(getPixel(l, 24, 10)[0] < 200, 'smudge drags dark paint into white: ' + getPixel(l, 24, 10)[0]);
  const edges = () => { const e = white(40, 20); for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) e.data.set([0, 0, 0, 255], (y * 40 + x) * 4); return e; };
  const b = edges(); line(new Stroke({ target: b, tool: 'blur', size: 14, strength: 1 }), [[20, 10]]);
  check(getPixel(b, 20, 10)[0] > 30 && getPixel(b, 20, 10)[0] < 225, 'blur tool softens an edge: ' + getPixel(b, 20, 10)[0]);
  const g = createLayer(40, 20, { fill: [128, 128, 128, 255] }); for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) g.data.set([100, 100, 100, 255], (y * 40 + x) * 4);
  line(new Stroke({ target: g, tool: 'sharpen', size: 14, strength: 1 }), [[20, 10]]);
  check(getPixel(g, 19, 10)[0] < 100 && getPixel(g, 20, 10)[0] > 128, 'sharpen tool raises the contrast at an edge: ' + getPixel(g, 19, 10)[0] + ',' + getPixel(g, 20, 10)[0]);
  const d = createLayer(20, 20, { fill: [100, 100, 100, 255] }); line(new Stroke({ target: d, tool: 'dodge', size: 10, exposure: 1, range: 'midtones' }), [[10, 10]]);
  check(getPixel(d, 10, 10)[0] > 110, 'dodge lightens: ' + getPixel(d, 10, 10)[0]);
  const bu = createLayer(20, 20, { fill: [100, 100, 100, 255] }); line(new Stroke({ target: bu, tool: 'burn', size: 10, exposure: 1, range: 'midtones' }), [[10, 10]]);
  check(getPixel(bu, 10, 10)[0] < 90, 'burn darkens: ' + getPixel(bu, 10, 10)[0]);
  const sp = createLayer(20, 20, { fill: [220, 40, 40, 255] }); line(new Stroke({ target: sp, tool: 'sponge', size: 10, strength: 1, mode: 'desaturate' }), [[10, 10]]);
  const q = getPixel(sp, 10, 10);
  check(q[0] - q[1] < 180, 'sponge takes colour out: ' + q);
  const sh = createLayer(20, 20, { fill: [80, 80, 80, 255] }), hi = createLayer(20, 20, { fill: [80, 80, 80, 255] });
  line(new Stroke({ target: sh, tool: 'dodge', size: 10, exposure: 1, range: 'shadows' }), [[10, 10]]);
  line(new Stroke({ target: hi, tool: 'dodge', size: 10, exposure: 1, range: 'highlights' }), [[10, 10]]);
  check(getPixel(sh, 10, 10)[0] > getPixel(hi, 10, 10)[0], 'dodge on shadows changes dark pixels more than dodge on highlights');
}

// --- gradients
{
  check(gradientT('linear', 0, 0, 0, 0, 10, 0) === 0 && gradientT('linear', 10, 0, 0, 0, 10, 0) === 1 && gradientT('linear', 5, 3, 0, 0, 10, 0) === 0.5, 'linear position');
  check(gradientT('linear', -5, 0, 0, 0, 10, 0) === 0 && gradientT('linear', 20, 0, 0, 0, 10, 0) === 1, 'linear clamps at the ends');
  check(gradientT('radial', 3, 4, 0, 0, 10, 0) === 0.5, 'radial distance');
  check(near(gradientT('angle', 0, 10, 0, 0, 10, 0), 0.25, 1e-9) && near(gradientT('angle', -10, 0, 0, 0, 10, 0), 0.5, 1e-9), 'angle sweeps clockwise from the drag direction');
  check(gradientT('reflected', -5, 0, 0, 0, 10, 0) === 0.5 && gradientT('reflected', 5, 0, 0, 0, 10, 0) === 0.5, 'reflected mirrors at the start');
  check(near(gradientT('diamond', 3, 2, 0, 0, 10, 0), 0.5, 1e-9), 'diamond = |u| + |v|');
  const stops = [{ t: 0, color: [255, 0, 0, 255] }, { t: 1, color: [0, 0, 255, 0] }];
  const mid = stopColor(stops, 0.5);
  check(mid[0] === 255 && mid[2] === 0 && near(mid[3], 127.5, 0.01), 'fading to transparent keeps the colour, not grey');
  const img = renderGradient({ x: 0, y: 0, w: 11, h: 1 }, { type: 'linear', x0: 0.5, y0: 0.5, x1: 10.5, y1: 0.5, stops: [{ t: 0, color: [0, 0, 0, 255] }, { t: 1, color: [255, 255, 255, 255] }], dither: false });
  check(img.data[0] === 0 && img.data[40] === 255 && near(img.data[20], 128, 1), 'black to white gradient values');
  const rep = renderGradient({ x: 0, y: 0, w: 21, h: 1 }, { type: 'linear', x0: 0.5, y0: 0.5, x1: 10.5, y1: 0.5, repeat: 'mirror', stops: [{ t: 0, color: [0, 0, 0, 255] }, { t: 1, color: [255, 255, 255, 255] }], dither: false });
  check(rep.data[80] === 0 && rep.data[40] === 255, 'mirrored gradient comes back');
  check(GRADIENTS.length === 5 && PATTERNS.length >= 10, 'gradient types and patterns listed');
}
// --- patterns and fills through masks
{
  const t = makePattern('checker', [0, 0, 0, 255], [255, 255, 255, 255], 8);
  check(t.width === 8 && t.data[0] === 0 && t.data[4 * 4] === 255, 'checker pattern tile');
  const img = patternImage(t, { x: 4, y: 0, w: 8, h: 1 });
  check(img.data[0] === 255 && img.data[4 * 4] === 0, 'pattern stays aligned to the document when shifted');
  const l = white(10, 10), m = makeMask(10, 10); m.data.fill(255, 0, 50); m.data[55] = 128;
  const r = { x: 0, y: 0, w: 10, h: 10 };
  putThrough(l, r, solidImage(r, [0, 0, 255, 255]), { mask: m });
  check(getPixel(l, 3, 2).join() === '0,0,255,255' && getPixel(l, 3, 7).join() === '255,255,255,255' && near(getPixel(l, 5, 5)[0], 127, 2), 'fill goes through a soft mask');
  const half = white(10, 10); putThrough(half, r, solidImage(r, [0, 0, 0, 255]), { opacity: 0.25 });
  check(near(getPixel(half, 1, 1)[0], 191, 1), 'fill opacity');
  const lk = clear(10, 10); lk.data.set([255, 0, 0, 255], 0);
  putThrough(lk, r, solidImage(r, [0, 255, 0, 255]), { lockAlpha: true });
  check(getPixel(lk, 0, 0).join() === '0,255,0,255' && getPixel(lk, 1, 0)[3] === 0, 'fill with lock transparency');
  const mul = createLayer(4, 4, { fill: [200, 100, 50, 255] }); putThrough(mul, { x: 0, y: 0, w: 4, h: 4 }, solidImage({ x: 0, y: 0, w: 4, h: 4 }, [128, 128, 128, 255]), { blend: 'multiply' });
  check(near(getPixel(mul, 0, 0)[0], 100, 1) && near(getPixel(mul, 0, 0)[1], 50, 1), 'fill with multiply blend');
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
