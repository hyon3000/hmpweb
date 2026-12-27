// Paint: Liquify (Effects > Liquify…, visual-viewers/paint/ext/transform/liquify*.mjs). The engine on synthetic pictures
// (forward warp, reconstruct, restore all, twirl both ways, pucker, bloat, push left, freeze and thaw, smooth, exact copies
// where nothing changed, the worker gives what the page gives), the time of a dab and its redraw for a 2000 x 1500 picture
// in the view of a 1280 x 800 window, and the whole window in a headless Paint with a small stand-in for the page (menu item,
// drawing, keys, undo inside the window, OK as one undo step, Cancel, Load last mesh, locked / hidden / no-pixel layers,
// the selection, text layers, layers with locked transparency). No browser.  Run: node test-paint-b-liquify.mjs
import { App, DEFAULT_OPTS } from './visual-viewers/paint/paint.mjs?v=666ec6ff';
import { Ext, loadFeatures } from './visual-viewers/paint/ext/index.mjs?v=1ca16861';
import { FEATURES } from './visual-viewers/paint/ext/features.mjs?v=1ca16861';
import { createDoc, createLayer } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeMask } from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';
import { makeTool } from './visual-viewers/paint/paint-tools.mjs?v=6ff4752f';
import { menuDefs } from './visual-viewers/paint/paint-shell.mjs?v=65df186c';
import liquify, { whyNot, renderLayer } from './visual-viewers/paint/ext/transform/liquify.mjs?v=ce90934a';
import { LiquifyField, Stroke, TOOLS, fieldSpacing, buildLevels, renderView, viewRect, renderFull, renderFullAsync } from './visual-viewers/paint/ext/transform/liquify-field.mjs?v=5bc15cc2';
import { onJob } from './visual-viewers/paint/ext/transform/liquify-worker.mjs?v=ca7bc1cc';

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL', msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const f2 = v => Number(v).toFixed(2);

/* ===================== synthetic pictures ===================== */
const pic = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(fn(x, y), (y * w + x) * 4); return { width: w, height: h, data: d }; };
// white with a black n x n square at x0, y0
const squarePic = (w, h, x0, y0, n) => pic(w, h, (x, y) => x >= x0 && x < x0 + n && y >= y0 && y < y0 + n ? [0, 0, 0, 255] : [255, 255, 255, 255]);
// colours everywhere, some pixels see-through or half see-through
const patternPic = (w, h) => pic(w, h, (x, y) => [(x * 7) & 255, (y * 5) & 255, ((x ^ y) * 3) & 255, (x + 2 * y) % 11 === 0 ? 0 : (x * y) % 13 === 0 ? 128 : 255]);
// a clear border of p pixels (what liquify.mjs reads with paint.read)
function padded(img, p) {
  const W = img.width + 2 * p, out = { width: W, height: img.height + 2 * p, data: new Uint8ClampedArray(W * (img.height + 2 * p) * 4) };
  for (let y = 0; y < img.height; y++) out.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + p) * W + p) * 4);
  return out;
}
// the middle of the dark ink (pixel centres on whole numbers, like the engine)
function darkCentre(img) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const o = (y * img.width + x) * 4, k = (255 - img.data[o]) / 255 * img.data[o + 3] / 255; sx += x * k; sy += y * k; n += k; }
  return { x: sx / n, y: sy / n, n };
}
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// where the pixel at source point q goes: solve x + D(x) = q
function forward(f, qx, qy) { const o = { dx: 0, dy: 0 }; let x = qx, y = qy; for (let k = 0; k < 40; k++) { f.sample(x, y, o); x = qx - o.dx; y = qy - o.dy; } return { x, y }; }
// one press of the pointer through pts, a frame every dt ms (the still tools tick every frame)
function stroke(f, o, pts, dt = 16) {
  const s = new Stroke(f, { size: 100, density: 50, pressure: 100, rate: 100, stylus: true, ...o });
  let t = 1000;
  s.down(pts[0][0], pts[0][1], t);
  for (let k = 1; k < pts.length; k++) { t += dt; s.move(pts[k][0], pts[k][1], t); s.tick(t); }
  s.up(t);
  return s;
}
const line = (x0, y0, x1, y1, n) => Array.from({ length: n + 1 }, (_, k) => [x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n]);
// the pointer held still for ms (pass the same dt to stroke())
const hold = (x, y, ms, dt = 16) => Array.from({ length: Math.round(ms / dt) + 1 }, () => [x, y]);
// 8 points on a circle around cx, cy: how far each turned (radians, + = clockwise on the screen) and its new distance / r
const ring = (f, cx, cy, r) => Array.from({ length: 8 }, (_, k) => {
  const a = k * Math.PI / 4, p = forward(f, cx + r * Math.cos(a), cy + r * Math.sin(a)), da = Math.atan2(p.y - cy, p.x - cx) - a;
  return { da: Math.atan2(Math.sin(da), Math.cos(da)), rr: Math.hypot(p.x - cx, p.y - cy) / r };
});

/* ===================== the engine ===================== */
{
  check(fieldSpacing(2000, 1500) === 2 && fieldSpacing(1000, 1000) === 1 && fieldSpacing(6000, 4000) === 4, 'the grid has a node every pixel up to 1.5 megapixels, then fewer');
  const F = new LiquifyField(2000, 1500);
  check(F.s === 2 && F.gw === 1001 && F.gh === 751 && F.nodes <= 1.5e6, 'a 2000 x 1500 picture gets 1001 x 751 nodes, 2 px apart');
  check(TOOLS.map(t => t.key).join() === 'W,R,E,C,Alt+C,S,B,O,F,D,H,Z', 'the tools have Photoshop\'s keys');
}
{ // forward warp
  const W = 200, H = 150, img = squarePic(W, H, 60, 60, 20), f = new LiquifyField(W, H);
  stroke(f, { tool: 'warp', size: 120 }, line(69.5, 69.5, 109.5, 69.5, 20));
  const out = renderFull(padded(img, 2), 2, W, H, f.export()), a = darkCentre(img), b = darkCentre(out);
  check(Math.abs(b.x - a.x - 40) < 2 && Math.abs(b.y - a.y) < 1 && Math.abs(b.n - a.n) < a.n * 0.06, `forward warp carries a black square along a 40 px drag (moved ${f2(b.x - a.x)}, ${f2(b.y - a.y)}; ink ${f2(b.n)} of ${a.n})`);
  const d = f.sample(109.5, 69.5);
  check(Math.abs(d.dx + 40) < 1.5 && Math.abs(d.dy) < 1, `  the field at the end of the drag points back to its start (${f2(d.dx)}, ${f2(d.dy)})`);
  // reconstruct, held: back to nothing
  const before = f.maxShift();
  stroke(f, { tool: 'reconstruct', size: 600 }, hold(90, 70, 3000, 50), 50);
  check(before > 35 && f.maxShift() < 0.05, `reconstruct takes the change back little by little (largest shift ${f2(before)} -> ${f.maxShift().toFixed(3)} px)`);
  check(f.undo() && f.maxShift() === before && f.redo() && f.maxShift() < 0.05, '  and Ctrl+Z inside the window brings it back, Ctrl+Shift+Z takes it away again');
}
{ // restore all
  const W = 160, H = 120, img = patternPic(W, H), f = new LiquifyField(W, H);
  stroke(f, { tool: 'warp', size: 80 }, line(40, 40, 120, 80, 30));
  stroke(f, { tool: 'bloat', size: 90 }, hold(80, 60, 300));
  check(!f.isZero(), 'a warp and a bloat change the field');
  check(f.restoreAll() === true && f.isZero(), 'Restore all puts every node back to 0');
  check(sameBytes(renderFull(padded(img, 2), 2, W, H, f.export()).data, img.data), '  and the picture comes out exactly as it went in');
  check(f.restoreAll() === false, '  a second Restore all has nothing to do');
  check(f.undo() && !f.isZero() && f.redo() && f.isZero(), '  Restore all can be undone and redone inside the window');
}
{ // twirl, pucker, bloat: 8 points on a circle of radius 25 inside a 200 px brush, held 0.1 s at Rate 100
  const run = o => { const f = new LiquifyField(200, 150); stroke(f, { size: 200, ...o }, hold(100, 75, 100, 20), 20); return ring(f, 100, 75, 25); };
  const cw = run({ tool: 'twirl' }), ccw = run({ tool: 'twirl-ccw' }), alt = run({ tool: 'twirl', alt: true });
  check(cw.every(p => p.da > 0.3 && p.da < 0.65 && Math.abs(p.rr - 1) < 0.03), 'twirl clockwise turns the points clockwise on the screen and keeps their distance: ' + cw.map(p => f2(p.da)).join(' '));
  check(ccw.every(p => p.da < -0.3 && p.da > -0.65 && Math.abs(p.rr - 1) < 0.03), 'twirl counter-clockwise turns them the other way: ' + ccw.map(p => f2(p.da)).join(' '));
  check(alt.every((p, k) => Math.abs(p.da - ccw[k].da) < 1e-6), '  twirl with Alt held is twirl counter-clockwise');
  const pk = run({ tool: 'pucker' }), bl = run({ tool: 'bloat' }), pkAlt = run({ tool: 'pucker', alt: true });
  check(pk.every(p => p.rr < 0.95 && p.rr > 0.8 && Math.abs(p.da) < 0.01), 'pucker pulls the points in toward the middle: ' + pk.map(p => f2(p.rr)).join(' '));
  check(bl.every(p => p.rr > 1.05 && p.rr < 1.25 && Math.abs(p.da) < 0.01), 'bloat pushes them out: ' + bl.map(p => f2(p.rr)).join(' '));
  check(pkAlt.every((p, k) => Math.abs(p.rr - bl[k].rr) < 1e-6), '  pucker with Alt held is bloat');
  // and on a picture: a dot to the right of the middle goes down under a clockwise twirl
  const img = squarePic(200, 150, 121, 71, 8), f = new LiquifyField(200, 150);
  stroke(f, { tool: 'twirl', size: 200 }, hold(100, 75, 100, 20), 20);
  const a = darkCentre(img), b = darkCentre(renderFull(padded(img, 2), 2, 200, 150, f.export()));
  check(b.y - a.y > 6 && b.x < a.x, `  a dot right of the middle goes down and in (moved ${f2(b.x - a.x)}, ${f2(b.y - a.y)})`);
  // the longer it is held, the further it turns (Rate)
  const slow = run({ tool: 'twirl', rate: 25 });
  check(slow.every((p, k) => p.da > 0.05 && p.da < cw[k].da * 0.4), '  a lower Rate turns slower: ' + f2(slow[0].da) + ' instead of ' + f2(cw[0].da));
}
{ // push left
  const run = (o, pts) => { const f = new LiquifyField(200, 150); stroke(f, { tool: 'push', size: 80, ...o }, pts); return forward(f, 100, 75); };
  const up = run({}, line(100, 120, 100, 30, 45)), upAlt = run({ alt: true }, line(100, 120, 100, 30, 45)), down = run({}, line(100, 30, 100, 120, 45)), right = run({}, line(30, 75, 170, 75, 70));
  check(up.x < 95 && Math.abs(up.y - 75) < 4, `push left: dragging up moves the pixels to the left (${f2(up.x - 100)}, ${f2(up.y - 75)})`);
  check(down.x > 105, `  dragging down moves them to the right (${f2(down.x - 100)})`);
  check(upAlt.x > 105, `  with Alt, dragging up moves them to the right (${f2(upAlt.x - 100)})`);
  check(right.y < 70 && Math.abs(right.x - 100) < 25, `  dragging to the right moves them up, to the left of the way the brush goes (${f2(right.x - 100)}, ${f2(right.y - 75)})`);
}
{ // freeze and thaw
  const f = new LiquifyField(200, 150);
  f.freezeAll();
  stroke(f, { tool: 'thaw', size: 60 }, line(20, 75, 110, 75, 30));
  stroke(f, { tool: 'warp', size: 120 }, line(40, 75, 180, 75, 50));
  let frozen = 0, frozenMoved = 0, freeMoved = 0;
  for (let k = 0; k < f.nodes; k++) { const moved = f.d[k * 2] !== 0 || f.d[k * 2 + 1] !== 0; if (f.f[k] === 1) { frozen++; if (moved) frozenMoved++; } else if (moved) freeMoved++; }
  check(frozen > 10000 && frozenMoved === 0 && freeMoved > 500, `frozen nodes do not move at all (${frozen} frozen, ${frozenMoved} of them moved; ${freeMoved} thawed nodes moved)`);
  check(f.freezeAt(150, 20) === 1 && f.freezeAt(60, 75) < 0.01, 'freezeAt reads the mask: ' + f.freezeAt(150, 20) + ', ' + f2(f.freezeAt(60, 75)));
  f.thawAll(); const allFree = f.f.every(v => v === 0);
  f.invertFreeze(); const allFrozen = f.f.every(v => v === 1);
  check(allFree && allFrozen && f.undo() && f.f.every(v => v === 0), 'Thaw all, Invert and their undo');
  const g = new LiquifyField(200, 150);
  stroke(g, { tool: 'freeze', size: 40, pressure: 50 }, line(100, 20, 100, 130, 40));
  const half = g.freezeAt(100, 75);
  check(half > 0.4 && half < 0.6, '  the Freeze tool at Pressure 50 freezes half: ' + f2(half));
  // the outside of a selection is frozen and stays frozen
  const s = new LiquifyField(200, 150);
  s.setFrozenOutside(x => x < 100 ? 0 : 1);
  stroke(s, { tool: 'thaw', size: 300 }, hold(150, 75, 50));
  stroke(s, { tool: 'warp', size: 120 }, line(40, 75, 190, 75, 60));
  let outsideMoved = 0; for (let j = 0; j < s.gh; j++) for (let i = 100; i < s.gw; i++) if (s.d[(j * s.gw + i) * 2] !== 0) outsideMoved++;
  check(s.freezeAt(150, 75) === 1 && outsideMoved === 0 && !s.isZero(), 'outside the selection stays frozen, even under the Thaw tool');
}
{ // smooth
  const f = new LiquifyField(200, 150), { gw, d } = f;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let j = 40; j < 110; j++) for (let i = 60; i < 140; i++) { const k = (j * gw + i) * 2; d[k] = rnd() * 8; d[k + 1] = rnd() * 8; }
  const rough = () => { let s = 0; for (let j = 41; j < 110; j++) for (let i = 61; i < 140; i++) { const k = (j * gw + i) * 2, l = k - 2, u = k - 2 * gw; s += (d[k] - d[l]) ** 2 + (d[k + 1] - d[l + 1]) ** 2 + (d[k] - d[u]) ** 2 + (d[k + 1] - d[u + 1]) ** 2; } return s; };
  const r0 = rough();
  stroke(f, { tool: 'smooth', size: 300 }, hold(100, 75, 500, 50), 50);
  const r1 = rough();
  check(r1 < r0 * 0.2, 'smooth evens out a rough field (roughness ' + (r1 / r0).toFixed(3) + ' of before)');
  const u = new LiquifyField(100, 80); for (let k = 0; k < u.d.length; k += 2) u.d[k] = 3;
  stroke(u, { tool: 'smooth', size: 300 }, hold(50, 40, 300, 50), 50);
  check(u.d.every((v, k) => Math.abs(v - (k % 2 ? 0 : 3)) < 1e-5), '  and leaves an even shift as it is');
}
{ // exact copies, pinned edges, the worker
  const W = 230, H = 170, img = patternPic(W, H), zero = new LiquifyField(W, H);
  check(sameBytes(renderFull(padded(img, 2), 2, W, H, zero.export()).data, img.data), 'an untouched field gives the picture back exactly (see-through pixels too)');
  check(sameBytes(renderFull(img, 0, W, H, zero.export()).data, img.data), '  also with Pin edges');
  const big = new LiquifyField(3100, 600);
  check(big.s === 2 && sameBytes(renderFull(padded(patternPic(3100, 600), 2), 2, 3100, 600, big.export()).data, patternPic(3100, 600).data), '  also when the grid has a node every 2 pixels');
  const f = new LiquifyField(W, H);
  stroke(f, { tool: 'warp', size: 90 }, line(50, 50, 170, 120, 40));
  stroke(f, { tool: 'pucker', size: 120 }, hold(120, 80, 400));
  const src = padded(img, 2), page = renderFull(src, 2, W, H, f.export());
  // untouched corners stay exact, the edge: pixels pulled in from outside the layer are see-through
  check([[2, 2], [W - 3, 2], [2, H - 3]].every(([x, y]) => sameBytes(page.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), img.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4))), '  far from the brush the pixels stay exactly the same');
  const edge = new LiquifyField(100, 80); stroke(edge, { tool: 'warp', size: 60 }, line(0, 40, 60, 40, 20)); // drags the left edge inward
  const solid = pic(100, 80, () => [10, 200, 30, 255]), cut = renderFull(padded(solid, 2), 2, 100, 80, edge.export()), pinned = renderFull(solid, 0, 100, 80, edge.export());
  const aAt = (im, x, y) => im.data[(y * 100 + x) * 4 + 3], minA = im => Math.min(...Array.from({ length: 20 }, (_, x) => aAt(im, x, 40)));
  check(minA(cut) < 30 && minA(pinned) === 255 && aAt(cut, 1, 5) === 255, `  pixels pulled in from beyond the layer's edge are see-through (alpha ${minA(cut)}); with Pin edges the edge repeats (alpha ${minA(pinned)})`);
  const msgs = [];
  onJob({ n: 7, op: 'liquify', src: padded(img, 2), pad: 2, w: W, h: H, field: f.export() }, (m, tr) => msgs.push([m, tr]));
  const last = msgs.at(-1)[0];
  check(last.n === 7 && last.img && sameBytes(last.img.data, page.data), 'the worker gives exactly the picture the page gives');
  check(msgs.length >= 2 && msgs.slice(0, -1).every(([m]) => m.n === 7 && m.progress > 0 && m.progress <= 1) && msgs.at(-2)[0].progress === 1, '  with progress up to 1 first (' + (msgs.length - 1) + ' messages)');
  check(msgs.at(-1)[1]?.[0] === last.img.data.buffer, '  and hands the picture over without copying it');
  const bad = []; onJob({ n: 8 }, m => bad.push(m));
  check(bad.length === 1 && bad[0].n === 8 && /^Liquify could not/.test(bad[0].error || ''), '  a broken message gets a plain sentence back');
  const asy = await renderFullAsync(src, 2, W, H, f.export());
  check(sameBytes(asy.data, page.data), 'the page fallback (in bands) gives the same picture');
  const ac = new AbortController(); ac.abort();
  let stopped = false; try { await renderFullAsync(src, 2, W, H, f.export(), { signal: ac.signal }); } catch (e) { stopped = e.name === 'AbortError'; }
  check(stopped, '  and stops on Cancel');
}
{ // the preview: matches the full render at 100 %, mask shown in red, the checkerboard stays put when scrolled
  const W = 120, H = 90, img = pic(W, H, (x, y) => [x * 2, y * 2.5, 128 + 100 * Math.sin(x / 9 + y / 13), 255]), f = new LiquifyField(W, H), levels = buildLevels(img);
  stroke(f, { tool: 'warp', size: 60 }, line(30, 30, 80, 60, 20));
  const out = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  renderView(f, levels, { zd: 1, ox: 0, oy: 0 }, out, { x: 0, y: 0, w: W, h: H }, {});
  const full = renderFull(padded(img, 2), 2, W, H, f.export());
  let worst = 0, sum = 0, n = 0; // compare where both are opaque (the preview puts see-through parts on the checkerboard)
  for (let k = 0; k < W * H; k++) if (full.data[k * 4 + 3] === 255) for (let c = 0; c < 3; c++) { const e = Math.abs(full.data[k * 4 + c] - out.data[k * 4 + c]); worst = Math.max(worst, e); sum += e; n++; }
  // (where the field squeezes the picture 8 times, the preview blurs a little more: a smaller copy against 8 x 8 samples)
  check(worst <= 16 && sum / n < 0.5, 'the preview at 100 % shows what OK will make (colour difference on average ' + f2(sum / n) + ', at most ' + worst + ')');
  const fz = new LiquifyField(W, H); fz.freezeAll();
  const red = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }, white = pic(W, H, () => [255, 255, 255, 255]);
  renderView(fz, buildLevels(white), { zd: 1, ox: 0, oy: 0 }, red, { x: 0, y: 0, w: W, h: H }, { mask: true });
  check(red.data[0] === 255 && red.data[1] < 140 && red.data[2] < 140, 'frozen parts show in red: ' + Array.from(red.data.subarray(0, 3)).join());
  const clear = pic(64, 64, () => [0, 0, 0, 0]), lv = buildLevels(clear), z = new LiquifyField(64, 64), a = { width: 100, height: 100, data: new Uint8ClampedArray(40000) }, b = { width: 100, height: 100, data: new Uint8ClampedArray(40000) };
  renderView(z, lv, { zd: 1, ox: 10, oy: 10 }, a, { x: 0, y: 0, w: 100, h: 100 }, {});
  renderView(z, lv, { zd: 1, ox: 13, oy: 15 }, b, { x: 0, y: 0, w: 100, h: 100 }, {});
  check(a.data.subarray((20 * 100 + 20) * 4, (20 * 100 + 20) * 4 + 3).join() === b.data.subarray((25 * 100 + 23) * 4, (25 * 100 + 23) * 4 + 3).join(), 'the checkerboard behind see-through parts moves with the picture');
}

/* ===================== speed: 2000 x 1500 in the view of a 1280 x 800 window ===================== */
let timing = '';
{
  const W = 2000, H = 1500, img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) { img.data[o] = (x * 7) & 255; img.data[o + 1] = (y * 5) & 255; img.data[o + 2] = ((x ^ y) * 3) & 255; img.data[o + 3] = 255; }
  let t = performance.now();
  const levels = buildLevels(img), tLevels = performance.now() - t, f = new LiquifyField(W, H);
  // the view: 1280 x 800 window, minus the tool column (48), the settings (272), the gaps and the caption / OK row
  const CW = 920, CH = 690, out = { width: CW, height: CH, data: new Uint8ClampedArray(CW * CH * 4) };
  const zd = Math.min((CW - 12) / W, (CH - 12) / H), view = { zd, ox: Math.round((CW - W * zd) / 2), oy: Math.round((CH - H * zd) / 2) };
  const fullT = [];
  for (let k = 0; k < 9; k++) { t = performance.now(); renderView(f, levels, view, out, { x: 0, y: 0, w: CW, h: CH }, { mask: true }); fullT.push(performance.now() - t); }
  const dirty = () => { const r = f.takeDirty(); const v = r && viewRect(f, r, view, CW, CH); if (v) renderView(f, levels, view, out, v, { mask: true }); };
  const stats = a => { const s = a.slice().sort((x, y) => x - y); return { avg: a.reduce((x, y) => x + y, 0) / a.length, p95: s[Math.floor(s.length * 0.95)], max: s.at(-1), med: s[s.length >> 1] }; };
  // forward warp, size 150: three pointer moves per frame (about 450 px a second), then the changed rectangle is drawn
  const warpT = [], sw = new Stroke(f, { tool: 'warp', size: 150, density: 50, pressure: 100, rate: 80 });
  let x = 500, y = 700; sw.down(x, y, 0);
  for (let fr = 1; fr <= 150; fr++) {
    const t0 = performance.now();
    for (let m = 0; m < 3; m++) { x += 2.5; y += Math.sin(fr / 9) * 1.5; sw.move(x, y, fr * 16 + m * 5); }
    dirty(); warpT.push(performance.now() - t0);
  }
  sw.up();
  // twirl, size 300, held and moved slowly: one tick per frame
  const twT = [], stw = new Stroke(f, { tool: 'twirl', size: 300, density: 50, pressure: 100, rate: 80 });
  stw.down(1200, 600, 0);
  for (let fr = 1; fr <= 90; fr++) { const t0 = performance.now(); stw.move(1200 + fr, 600, fr * 16); stw.tick(fr * 16); dirty(); twT.push(performance.now() - t0); }
  stw.up();
  // OK: the full-size picture
  const src = padded(img, 2); t = performance.now(); renderFull(src, 2, W, H, f.export()); const tFull = performance.now() - t;
  const fv = stats(fullT), wv = stats(warpT), tv = stats(twT);
  timing = `2000x1500 picture, ${CW}x${CH} view (1280x800 window): smaller copies ${f2(tLevels)} ms once; whole view redraw median ${f2(fv.med)} ms; ` +
    `forward warp dab+redraw avg ${f2(wv.avg)} p95 ${f2(wv.p95)} max ${f2(wv.max)} ms (${warpT.length} frames); twirl tick+redraw avg ${f2(tv.avg)} p95 ${f2(tv.p95)} max ${f2(tv.max)} ms; OK full-size render ${tFull.toFixed(0)} ms`;
  console.log('timing: ' + timing);
  check(wv.avg < 8 && wv.p95 < 16, 'a forward-warp dab with its redraw stays well under a 16 ms frame (avg ' + f2(wv.avg) + ', p95 ' + f2(wv.p95) + ')');
  check(tv.avg < 8 && tv.p95 < 16, 'a twirl tick with its redraw too (avg ' + f2(tv.avg) + ', p95 ' + f2(tv.p95) + ')');
  check(fv.med < 60, 'redrawing the whole view (zoom, scroll) takes ' + f2(fv.med) + ' ms');
}

/* ===================== the window in a headless Paint ===================== */
// a small stand-in for the page: elements with listeners, a canvas with a 2D context, dialogs that open and close
class FakeEl {
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, listeners: {}, className: '', value: '', checked: false, textContent: '', title: '', disabled: false, hidden: false, type: '', innerHTML: '', parent: null, open: false, isRoot: false });
    const set = () => new Set(this.className.split(/\s+/).filter(Boolean)), put = s => { this.className = [...s].join(' '); };
    this.classList = { add: (...c) => { const s = set(); c.forEach(x => s.add(x)); put(s); }, remove: (...c) => { const s = set(); c.forEach(x => s.delete(x)); put(s); }, toggle: (c, on) => { const s = set(), v = on ?? !s.has(c); if (v) s.add(c); else s.delete(c); put(s); return v; }, contains: c => set().has(c) };
    this.rect = tag === 'canvas' ? { left: 100, top: 50, width: 920, height: 690 } : { left: 0, top: 0, width: 0, height: 0 };
  }
  get isConnected() { return this.isRoot || !!this.parent?.isConnected; }
  append(...k) { for (const c of k) { if (c && typeof c === 'object') c.parent = this; this.children.push(c); } }
  remove() { const p = this.parent; if (p) { p.children.splice(p.children.indexOf(this), 1); this.parent = null; } }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { const l = this.listeners[t]; if (l && l.includes(f)) l.splice(l.indexOf(f), 1); }
  dispatch(t, props = {}) { const ev = { type: t, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...props }; for (const f of [...(this.listeners[t] || [])]) f(ev); return ev; }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() {} select() {} setPointerCapture() {} releasePointerCapture() {}
  showModal() { this.open = true; } show() { this.open = true; } close() { this.open = false; }
  getBoundingClientRect() { const r = this.rect; return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height }; }
  getContext() { return (this.ctx ||= { puts: 0, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData() { this.puts++; }, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, stroke() {}, setLineDash() {} }); }
  *walk() { for (const c of this.children) if (c?.nodeType === 1) { yield c; yield* c.walk(); } }
  // just the selectors Paint's dialogs ask for: tag, .class and [attribute] (dialog.pt-dlg[open], [autofocus], .pt-primary)
  querySelector(sel) {
    for (const part of sel.split(',')) {
      if (part.includes(':')) continue;
      const m = /^([a-z]*)((?:\.[\w-]+)*)((?:\[[\w-]+\])*)$/i.exec(part.trim()); if (!m) continue;
      const cls = m[2].split('.').filter(Boolean), attrs = [...m[3].matchAll(/\[([\w-]+)\]/g)].map(a => a[1]);
      for (const e of this.walk()) if ((!m[1] || e.tagName === m[1].toUpperCase()) && cls.every(c => e.classList.contains(c)) && attrs.every(a => a === 'open' ? e.open : a in e.attrs)) return e;
    }
    return null;
  }
}
globalThis.document ??= { createElement: t => new FakeEl(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new FakeEl('head') };
globalThis.requestAnimationFrame ??= fn => setTimeout(() => fn(performance.now()), 1);
globalThis.cancelAnimationFrame ??= id => clearTimeout(id);
const quietly = async fn => { const w = console.warn; const said = []; console.warn = (...a) => said.push(a.map(String).join(' ')); try { await fn(); } finally { console.warn = w; } return said; };

function headlessApp(features, { w = 300, h = 200 } = {}) {
  const app = Object.create(App.prototype), notes = [], root = new FakeEl('div');
  root.isRoot = true;
  Object.assign(app, {
    dialog: root, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [],
    sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(),
    working: 0, refreshPanels() {}, doc: createDoc(w, h), active: 0, notes,
  });
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage, zooms: [], fitted: null,
    clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y, zoomStep() {}, fitRect() {}, fit() {}, actual() {} };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
const waitFor = async (fn, ms = 4000) => { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) return null; await sleep(2); } };
const find = (root, pred) => { for (const e of root.walk()) if (pred(e)) return e; return null; };
const lastNote = app => app.notes.at(-1)?.[0] || '';

let said = [];
{
  said = await quietly(async () => {
    const app = headlessApp([liquify]), api = app.ext.features[0]?.api;
    check(app.ext.features.length === 1 && api, 'the Liquify feature starts in a headless Paint');
    const fx = app.shell.menus.find(([n]) => n === 'Effects')?.[1], items = typeof fx === 'function' ? await fx() : fx, labels = items.map(it => it === '-' ? '-' : it.label);
    const at = labels.indexOf('Liquify…');
    check(at > 0 && labels[at - 1] === '-' && labels[at - 2] === 'Fade the last effect…', 'Effects > Liquify… comes after Fade the last effect…, after a line: ' + labels.slice(0, 6).join(' | '));
    check(app.ext.commands().some(c => c.id === 'transform.liquify'), 'it is also a command (transform.liquify)');
    check([...document.head.walk()].some(e => /liquify\.css\?v=[0-9a-f]+$/.test(e.attrs.href || e.href || '')), 'its style sheet is added');
    // the layer: white with a black square
    const L = app.doc.layers[0];
    L.data.set(squarePic(300, 200, 60, 60, 20).data);
    const original = new Uint8ClampedArray(L.data), h0 = api.historyIndex;
    // open, draw, check the hooks
    let done = items[at].run();
    let dlg = null, H = null, stage = null, cv = null;
    const bind = d => { if (d) { dlg = d; H = d._liquify; stage = find(d, e => e.classList.contains('pt-lq-stage')); cv = find(d, e => e.classList.contains('pt-lq-cv')); } return d; };
    const openWin = async () => bind(await waitFor(() => find(app.dialog, e => e.tagName === 'DIALOG' && e._liquify && e.isConnected)));
    await openWin();
    check(!!dlg && dlg.classList.contains('pt-liquify-dlg') && dlg.open, 'Liquify… opens its window (class pt-liquify-dlg)');
    if (!dlg) throw new Error('no window');
    check(!Object.keys(dlg).includes('_liquify') && typeof H.stats === 'function' && typeof H.toClient === 'function', 'the test hook is there and hidden (not enumerable)');
    check(await waitFor(() => cv.ctx?.puts > 0), 'the picture is drawn in the view');
    const toolBtns = [...dlg.walk()].filter(e => e.tagName === 'BUTTON' && e.dataset.tool);
    check(toolBtns.length === 12 && toolBtns.every(b => b.title && /\(.+\)/.test(b.title) && b.innerHTML.includes('<svg')), 'twelve tool buttons with an icon and their key in the tooltip');
    const pointer = (type, x, y, o = {}) => { const p = H.toClient(x, y); stage.dispatch(type, { pointerId: o.id ?? 1, pointerType: o.kind ?? 'mouse', button: o.button ?? 0, buttons: 1, clientX: p.x, clientY: p.y, pressure: o.pressure ?? 0.5, altKey: !!o.alt }); };
    const drag = async (x0, y0, x1, y1, n = 20, o = {}) => { pointer('pointerdown', x0, y0, o); await sleep(3); for (let k = 1; k <= n; k++) { pointer('pointermove', x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n, o); await sleep(3); } pointer('pointerup', x1, y1, o); await sleep(20); };
    const key = (k, o = {}) => dlg.dispatch('keydown', { key: k, code: o.code ?? (/^[a-z]$/i.test(k) ? 'Key' + k.toUpperCase() : /^[0-9]$/.test(k) ? 'Digit' + k : k), ctrlKey: !!o.ctrl, shiftKey: !!o.shift, altKey: !!o.alt, metaKey: false, target: o.target ?? stage });
    H.setTool('warp'); H.opts.size = 120; H.opts.pressure = 100; H.opts.density = 50;
    check(H.opts.size === 120 && toolBtns.find(b => b.dataset.tool === 'warp').getAttribute('aria-pressed') === 'true', 'setTool and opts work, the pressed tool shows');
    // the picture point under the pointer: toClient goes to the canvas, the window reads it back
    const c0 = H.toClient(70, 70);
    // the 300 x 200 layer fits the 920 x 690 view at zoom 908 / 300, 6 px from the left and 42 px from the top of the canvas (100, 50)
    const zf = 908 / 300;
    check(Math.abs(c0.x - (100 + 6 + 70 * zf)) < 0.6 && Math.abs(c0.y - (50 + 42 + 70 * zf)) < 0.6, 'the view starts fitted and toClient finds a picture point on it: ' + f2(c0.x) + ', ' + f2(c0.y));
    await drag(70, 70, 110, 70, 20);
    const d1 = H.field(110, 70);
    check(Math.abs(d1.dx + 40) < 2 && Math.abs(d1.dy) < 1, `dragging 40 px with Forward warp bends the field under the pointer (${d1.dx}, ${d1.dy})`);
    const st = H.stats();
    check(st.frames > 0 && st.avgMs > 0 && st.p95Ms >= 0 && st.maxMs >= st.p95Ms, `stats() reports the frame times of the drag: ${JSON.stringify(st)}`);
    // keys: tools, [ ], undo / redo inside the window
    key('r'); check(stage.dataset.tool === 'reconstruct', 'R picks Reconstruct');
    key('c', { alt: true }); check(stage.dataset.tool === 'twirl-ccw', 'Alt+C picks Twirl counter-clockwise');
    key('o'); check(stage.dataset.tool === 'push', 'O picks Push left');
    const size0 = H.opts.size; key(']'); const bigger = H.opts.size; key('['); key('[');
    check(bigger > size0 && H.opts.size < bigger, '] and [ change the brush size: ' + size0 + ' -> ' + bigger + ' -> ' + H.opts.size);
    key('z', { ctrl: true }); await sleep(10);
    check(Math.abs(H.field(110, 70).dx) < 1e-6, 'Ctrl+Z inside the window takes the drag back');
    key('z', { ctrl: true, shift: true }); await sleep(10);
    check(Math.abs(H.field(110, 70).dx + 40) < 2, 'Ctrl+Shift+Z brings it again');
    key('f'); H.opts.size = 30; await drag(250, 40, 250, 160, 10);
    check(H.freezeAt(250, 100) > 0.9 && H.freezeAt(150, 100) === 0, 'F and a drag freeze a band: ' + H.freezeAt(250, 100));
    key('w'); H.opts.size = 120;
    check(stage.dataset.tool === 'warp', 'W picks Forward warp again');
    check(H.stats().frames >= st.frames, 'the frame counter keeps counting');
    // zoom and fit keep working (the view draws again)
    const puts = cv.ctx.puts; key('1', { ctrl: true }); await sleep(20); key('0', { ctrl: true }); await sleep(20);
    check(cv.ctx.puts > puts, 'Ctrl+1 and Ctrl+0 zoom and fit the view');
    // OK (Enter): one undo step that writes the layer
    key('Enter'); await done;
    check(!dlg.isConnected, 'Enter presses OK and the window closes');
    check(api.historyIndex === h0 + 1 && api.historyNames.at(-1) === 'Liquify', 'OK makes one undo step named Liquify: ' + api.historyNames.join(' | '));
    const a = darkCentre(squarePic(300, 200, 60, 60, 20)), b = darkCentre({ width: 300, height: 200, data: L.data });
    check(Math.abs(b.x - a.x - 40) < 2.5 && L.width === 300 && L.height === 200 && L.x === 0 && L.y === 0, `  the black square moved ${f2(b.x - a.x)} px in the layer, which keeps its size and place`);
    app.undo();
    check(sameBytes(L.data, original), '  and Ctrl+Z gives the picture back exactly');
    // Cancel leaves the picture unchanged; Load last mesh brings the changes back
    done = api.runCommand('transform.liquify');
    await openWin();
    const H2 = H, load = find(dlg, e => e.tagName === 'BUTTON' && e.textContent === 'Load last mesh');
    check(load && !load.disabled, 'Load last mesh can be used after an earlier Liquify');
    load.click(); await sleep(10);
    check(Math.abs(H2.field(110, 70).dx + 40) < 2 && H2.freezeAt(250, 100) > 0.9, '  and brings back its changes and its frozen band');
    dlg.dispatch('cancel'); await done; // Esc on a modal window
    check(!dlg.isConnected && api.historyIndex === h0 && sameBytes(L.data, original), 'Esc closes the window and leaves the picture as it was');
    const hAfterEsc = api.historyIndex;
    done = api.runCommand('transform.liquify');
    await openWin();
    await drag(150, 100, 190, 120, 10, { kind: 'pen', pressure: 1 });
    find(dlg, e => e.classList.contains('pt-dlg-x')).click(); await done;
    check(!dlg.isConnected && api.historyIndex === hAfterEsc && sameBytes(L.data, original), 'the × button cancels too, nothing changes');
    done = api.runCommand('transform.liquify');
    await openWin();
    find(dlg, e => e.tagName === 'BUTTON' && e.textContent === 'Cancel').click(); await done;
    check(api.historyIndex === hAfterEsc && sameBytes(L.data, original), 'Cancel changes nothing');
    done = api.runCommand('transform.liquify');
    await openWin();
    find(dlg, e => e.classList.contains('pt-primary')).click(); await done;
    check(api.historyIndex === hAfterEsc && /Nothing was changed/.test(lastNote(app)), 'OK without a change makes no undo step and says so: ' + lastNote(app));
    // layers that cannot be liquified: a friendly sentence, no window
    const count = () => [...app.dialog.walk()].filter(e => e.tagName === 'DIALOG').length;
    L.locked = true; await api.runCommand('transform.liquify');
    check(count() === 0 && /locked/.test(lastNote(app)), 'a locked layer gets a sentence instead of the window: ' + lastNote(app));
    L.locked = false; L.visible = false; await api.runCommand('transform.liquify');
    check(count() === 0 && /hidden/.test(lastNote(app)), 'a hidden layer too: ' + lastNote(app));
    L.visible = true;
    check(whyNot(api, null) && whyNot(api, L) === null, 'whyNot: no layer, and a normal layer is fine');
    // the selection: only the selected part changes, outside stays frozen
    const sel = makeMask(300, 200); for (let y = 0; y < 200; y++) for (let x = 0; x < 150; x++) sel.data[y * 300 + x] = 255;
    app.sel = sel;
    done = api.runCommand('transform.liquify');
    await openWin();
    const H3 = H;
    check(H3.freezeAt(250, 100) === 1 && H3.freezeAt(50, 100) === 0, 'with a selection, the outside starts frozen');
    H3.setTool('warp'); H3.opts.size = 160; await drag(60, 70, 200, 70, 30);
    check(H3.field(250, 70).dx === 0 && H3.field(100, 70).dx !== 0, '  and does not move');
    key('Enter'); await done;
    let outside = 0; for (let y = 0; y < 200; y++) for (let x = 151; x < 300; x++) for (let c = 0; c < 4; c++) if (L.data[(y * 300 + x) * 4 + c] !== original[(y * 300 + x) * 4 + c]) outside++;
    check(api.historyNames.at(-1) === 'Liquify' && outside === 0 && !sameBytes(L.data, original), 'OK changes only the selected part (' + outside + ' values changed outside)');
    app.undo(); app.sel = null;
    check(sameBytes(L.data, original), '  undo gives it back');
    // a text layer becomes ordinary pixels in the same undo step; locked transparency is kept
    const T = createLayer(120, 80, { name: 'Text' }); T.x = 20; T.y = 30; T.data.set(squarePic(120, 80, 30, 20, 30).data); T.text = { text: 'Hi', size: 20 };
    for (let k = 3; k < T.data.length; k += 4) if ((k >> 2) % 120 < 10) T.data[k] = 0; // a see-through strip at the left
    api.addLayer(T); T.lockAlpha = true;
    const tData = new Uint8ClampedArray(T.data), th = api.historyIndex;
    done = api.runCommand('transform.liquify');
    await openWin();
    const H4 = H;
    check(Math.abs(H4.toClient(20, 30).x - H4.toClient(21, 30).x) > 0, 'the window shows the active layer (here a text layer away from the corner)');
    H4.setTool('bloat'); H4.opts.size = 60; pointer('pointerdown', 65, 65); await sleep(150); pointer('pointerup', 65, 65); await sleep(20);
    check(Math.abs(H4.field(80, 65).dx) > 0.5, 'holding Bloat down keeps it working (Rate): ' + H4.field(80, 65).dx);
    key('Enter'); await done;
    let alphaSame = true; for (let k = 3; k < T.data.length; k += 4) if (T.data[k] !== tData[k]) alphaSame = false;
    check(api.historyIndex === th + 1 && T.text === undefined && !sameBytes(T.data, tData), 'OK on a text layer makes it ordinary pixels, in the same single undo step');
    check(alphaSame, '  with locked transparency the see-through parts stay as they were');
    app.undo();
    check(T.text?.text === 'Hi' && sameBytes(T.data, tData), '  and undo gives the text back');
    // a layer type without pixels
    const noPx = { id: 'test.nopx', setup(p) { p.addLayerType({ type: 'test-adjust', draw() {}, pixels: false, note: 'This is an adjustment layer: nothing to liquify.' }); } };
    const app2 = headlessApp([liquify, noPx]), api2 = app2.ext.features[0].api;
    app2.doc.layers[0].ext = { type: 'test-adjust' };
    await api2.runCommand('transform.liquify');
    check([...app2.dialog.walk()].length === 0 && /adjustment layer/.test(lastNote(app2)), 'a layer type without pixels gets its own note: ' + lastNote(app2));
    // renderLayer through the real API (here the page fallback: Node has no Worker)
    const app3 = headlessApp([liquify], { w: 120, h: 90 }), api3 = app3.ext.features[0].api, L3 = app3.doc.layers[0];
    L3.data.set(patternPic(120, 90).data);
    const f3 = new LiquifyField(120, 90); stroke(f3, { tool: 'warp', size: 60 }, line(30, 30, 80, 60, 20));
    const viaApi = await renderLayer(api3, L3, f3, false), direct = renderFull(padded(patternPic(120, 90), 2), 2, 120, 90, f3.export());
    check(sameBytes(viaApi.data, direct.data), 'renderLayer (worker or page) gives the engine\'s picture');
  });
  check(said.length === 0, 'no warnings while all this ran' + (said.length ? ': ' + said.join(' / ') : ''));
}
{ // all of Paint's features (ext/features.mjs, Liquify among them) start together
  const list = await loadFeatures(FEATURES);
  const warn = await quietly(async () => { const app = headlessApp(list); check(app.ext.features.length === list.length && list.some(f => f.id === 'transform.liquify'), 'Liquify starts together with every feature in ext/features.mjs (' + list.length + ')'); });
  check(warn.length === 0, '  without warnings' + (warn.length ? ': ' + warn.join(' / ') : ''));
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
