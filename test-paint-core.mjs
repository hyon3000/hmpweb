// Node test for Paint's pure core: any-angle rotation, scale, skew, perspective, flood fill with tolerance, selection
// masks, the layered document, compositing and the tile history.
// Run: node test-paint-core.mjs   (exit code 1 on failure)
import * as G from './visual-viewers/paint/paint-geom.mjs?v=30277c2e';
import * as M from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';
import * as D from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';

let pass = 0, fail = 0;
const check = (name, ok, info = '') => { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' ' + info : '')); };
const px = (img, x, y) => { const o = (y * img.width + x) * 4; return [...img.data.subarray(o, o + 4)]; };
const set = (img, x, y, c) => img.data.set(c, (y * img.width + x) * 4);
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], WHITE = [255, 255, 255, 255];
// weighted centre of the red pixels (red - blue/green above a threshold, weighted by alpha)
function redCentre(img) {
  let sx = 0, sy = 0, sw = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const [r, g, b, a] = px(img, x, y), w = a / 255 * Math.max(0, r - Math.max(g, b)) / 255;
    sx += w * (x + 0.5); sy += w * (y + 0.5); sw += w;
  }
  return [sx / sw, sy / sw, sw];
}

/* ---------- rotation ---------- */
{
  // 3 x 2 picture with distinct pixels, quarter turns are exact
  const img = G.makeImage(3, 2), cols = [[1, 0, 0, 255], [2, 0, 0, 255], [3, 0, 0, 255], [4, 0, 0, 255], [5, 0, 0, 255], [6, 0, 0, 255]];
  cols.forEach((c, i) => set(img, i % 3, Math.floor(i / 3), c));
  const r = G.rotate90(img, 1); // 90 degrees clockwise: new size 2 x 3, the old bottom-left goes to the top-left
  check('rotate90 size', r.width === 2 && r.height === 3);
  check('rotate90 pixels', eq(px(r, 0, 0), cols[3]) && eq(px(r, 1, 0), cols[0]) && eq(px(r, 1, 2), cols[2]) && eq(px(r, 0, 2), cols[5]), JSON.stringify([px(r, 0, 0), px(r, 1, 0)]));
  const r3 = G.rotate90(img, 3);
  check('rotate90 left pixels', eq(px(r3, 0, 0), cols[2]) && eq(px(r3, 1, 2), cols[3]));
  check('rotate 90 = lossless quarter turn', eq([...G.rotate(img, 90).data], [...r.data]));
  check('rotate -90 = rotate 270', eq([...G.rotate(img, -90).data], [...r3.data]));
  check('rotate 180 twice = original', eq([...G.rotate(G.rotate(img, 180), 180).data], [...img.data]));
  // the general resampler lands exactly on pixel centres at 90 degrees, so bicubic, Lanczos and nearest are exact too
  const big = G.makeImage(7, 5);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) set(big, x, y, [x * 30, y * 50, (x * y) % 256, 255]);
  for (const filter of ['nearest', 'bilinear', 'bicubic', 'lanczos']) {
    const m = G.rotateMatrix(7, 5, 90), a = G.affine(big, m, { filter, edge: 'clamp' });
    check('general path at 90 degrees is exact (' + filter + ')', a.img.width === 5 && a.img.height === 7 && eq([...a.img.data], [...G.rotate90(big, 1).data]));
  }
}
{
  // 37 degrees: a red block 10 px right of the centre must land at (10 cos 37, 10 sin 37) from the new centre (clockwise)
  const img = G.makeImage(41, 41, WHITE);
  for (let y = 19; y <= 21; y++) for (let x = 29; x <= 31; x++) set(img, x, y, RED);
  for (const filter of ['bicubic', 'lanczos', 'bilinear', 'nearest']) {
    const out = G.rotate(img, 37, { filter, background: [0, 0, 0, 0] });
    const size = G.rotatedSize(41, 41, 37), [cx, cy] = redCentre(out);
    const ex = size.w / 2 + 10 * Math.cos(37 * Math.PI / 180), ey = size.h / 2 + 10 * Math.sin(37 * Math.PI / 180);
    check('rotate 37 grows canvas (' + filter + ')', out.width === size.w && out.height === size.h && size.w === Math.ceil(41 * (Math.cos(0.6458) + Math.sin(0.6458))), out.width + 'x' + out.height);
    check('rotate 37 moves the red block to the right place (' + filter + ')', Math.hypot(cx - ex, cy - ey) < (filter === 'nearest' ? 0.75 : 0.3), `got ${cx.toFixed(2)},${cy.toFixed(2)} want ${ex.toFixed(2)},${ey.toFixed(2)}`);
  }
  const out = G.rotate(img, 37, { background: [0, 0, 0, 0] });
  check('rotate 37: corners outside the picture are transparent', px(out, 0, 0)[3] === 0 && px(out, out.width - 1, out.height - 1)[3] === 0);
  check('rotate 37: centre stays white', eq(px(out, Math.floor(out.width / 2), Math.floor(out.height / 2)), WHITE), JSON.stringify(px(out, Math.floor(out.width / 2), Math.floor(out.height / 2))));
  const keep = G.rotate(img, 37, { grow: false, background: BLUE });
  check('rotate 37 keep size, background colour 2', keep.width === 41 && keep.height === 41 && eq(px(keep, 0, 0), BLUE));
  const back = G.rotate(G.rotate(img, 37, { background: [0, 0, 0, 0] }), -37, { background: [0, 0, 0, 0] });
  const [bx, by] = redCentre(back);
  check('rotate 37 then -37 returns the block', Math.hypot(bx - back.width / 2 - 10, by - back.height / 2) < 0.35, `${bx - back.width / 2},${by - back.height / 2}`);
  // a fractional angle
  const f = G.rotate(img, 12.5, { background: [0, 0, 0, 0] }), [fx, fy] = redCentre(f);
  check('rotate 12.5', Math.hypot(fx - f.width / 2 - 10 * Math.cos(12.5 * Math.PI / 180), fy - f.height / 2 - 10 * Math.sin(12.5 * Math.PI / 180)) < 0.3);
}
{
  // no dark fringe: a white opaque square rotated on transparent keeps white colour where alpha > 0
  const img = G.makeImage(20, 20, WHITE), out = G.rotate(img, 30, { filter: 'bicubic' });
  let worst = 255;
  for (let o = 0; o < out.data.length; o += 4) if (out.data[o + 3] > 8) worst = Math.min(worst, out.data[o], out.data[o + 1], out.data[o + 2]);
  check('premultiplied resampling: no dark fringes', worst >= 250, 'darkest ' + worst);
}

/* ---------- scale ---------- */
{
  const img = G.makeImage(2, 2); set(img, 0, 0, RED); set(img, 1, 0, BLUE); set(img, 0, 1, BLUE); set(img, 1, 1, RED);
  const n = G.resize(img, 4, 4, { filter: 'nearest' });
  check('resize 200% nearest makes 2x2 blocks', eq(px(n, 0, 0), RED) && eq(px(n, 1, 1), RED) && eq(px(n, 2, 0), BLUE) && eq(px(n, 3, 3), RED) && eq(px(n, 0, 3), BLUE));
  const one = G.resize(img, 1, 1, { filter: 'bicubic' }), p = px(one, 0, 0);
  check('resize to 1 x 1 averages', Math.abs(p[0] - 128) <= 2 && Math.abs(p[2] - 128) <= 2 && p[3] === 255, JSON.stringify(p));
  const grad = G.makeImage(16, 1);
  for (let x = 0; x < 16; x++) set(grad, x, 0, [x * 16, 0, 0, 255]);
  const up = G.resize(grad, 48, 1, { filter: 'bilinear' });
  let mono = true; for (let x = 1; x < 48; x++) if (px(up, x, 0)[0] < px(up, x - 1, 0)[0]) mono = false;
  check('resize 300% bilinear keeps a gradient monotonic and opaque', mono && px(up, 0, 0)[3] === 255 && px(up, 47, 0)[3] === 255);
  const half = G.resize(G.makeImage(10, 6, WHITE), 15, 9);
  check('resize 150% size and opaque edges', half.width === 15 && half.height === 9 && eq(px(half, 0, 0), WHITE) && eq(px(half, 14, 8), WHITE));
  // downscale of a fine checkerboard averages to grey instead of aliasing
  const chk = G.makeImage(64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) set(chk, x, y, (x + y) % 2 ? WHITE : [0, 0, 0, 255]);
  const small = G.resize(chk, 8, 8, { filter: 'lanczos' }), s = px(small, 4, 4);
  check('downscale widens the kernel (no aliasing)', Math.abs(s[0] - 128) < 12, JSON.stringify(s));
}

/* ---------- skew ---------- */
{
  const img = G.makeImage(10, 10, WHITE), out = G.skew(img, 45, 0, { filter: 'nearest' });
  check('skew 45 grows width by the height', out.width === 20 && out.height === 10, out.width + 'x' + out.height);
  // x' = x + tan(45) * y: the top row starts at the left edge, the bottom row ends at the right edge
  check('skew 45: top row starts at 0', px(out, 0, 0)[3] === 255 && px(out, 10, 0)[3] === 0);
  check('skew 45: bottom row is shifted right by the height', px(out, 18, 9)[3] === 255 && px(out, 9, 9)[3] === 255 && px(out, 8, 9)[3] === 0);
  const v = G.skew(img, 0, 30);
  check('vertical skew 30 grows height', v.width === 10 && v.height === Math.ceil(10 + 10 * Math.tan(Math.PI / 6) - 1e-6));
}

/* ---------- perspective ---------- */
{
  const img = G.makeImage(8, 8); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) set(img, x, y, [x * 32, y * 32, 0, 255]);
  const same = G.perspective(img, [[0, 0], [8, 0], [8, 8], [0, 8]], { filter: 'bilinear' });
  check('perspective with the identity quad keeps the picture', same && same.img.width === 8 && eq([...same.img.data], [...img.data]));
  check('perspective refuses a crossed quad', G.perspective(img, [[0, 0], [8, 8], [8, 0], [0, 8]]) === null);
  const h = G.homography([[0, 0], [1, 0], [1, 1], [0, 1]], [[10, 10], [30, 12], [28, 40], [8, 35]]), p = G.project(h, 1, 1);
  check('homography maps corners', Math.abs(p[0] - 28) < 1e-9 && Math.abs(p[1] - 40) < 1e-9);
}

/* ---------- flood fill and masks ---------- */
{
  // left half dark grey (60), right half lighter grey (90), a 1 px black wall at x = 10 rows 0..9 with a gap at row 9
  const img = G.makeImage(20, 10, [60, 60, 60, 255]);
  for (let y = 0; y < 10; y++) for (let x = 11; x < 20; x++) set(img, x, y, [90, 90, 90, 255]);
  for (let y = 0; y < 9; y++) set(img, 10, y, [0, 0, 0, 255]);
  set(img, 10, 9, [70, 70, 70, 255]);
  const count = m => m.data.reduce((n, v) => n + (v ? 1 : 0), 0);
  const t10 = M.floodMask(img, 2, 2, { tolerance: 10 });
  check('flood tolerance 10 stays in the left half', count(t10) === 10 * 10 + 1, String(count(t10))); // 100 left + the 70 gap pixel
  const t40 = M.floodMask(img, 2, 2, { tolerance: 40 });
  check('flood tolerance 40 leaks through the gap into the right half', count(t40) === 100 + 1 + 90, String(count(t40)));
  const t0 = M.floodMask(img, 2, 2, { tolerance: 0 });
  check('flood tolerance 0 = exactly equal pixels', count(t0) === 100);
  const all = M.floodMask(img, 15, 5, { tolerance: 0, contiguous: false });
  check('select by colour (not contiguous)', count(all) === 90);
  // transparent pixels are alike whatever their hidden colour
  const tr = G.makeImage(4, 1); tr.data.set([255, 0, 0, 0, 0, 255, 0, 0, 1, 2, 3, 0, 9, 9, 9, 255]);
  check('flood treats all fully transparent pixels as the same colour', count(M.floodMask(tr, 0, 0, { tolerance: 0 })) === 3);
  // a layer smaller than the document, offset: the seed outside the layer selects the transparent surroundings
  const small = G.makeImage(2, 2, RED), off = M.floodMask(small, 0, 0, { tolerance: 0, width: 6, height: 6, ox: 2, oy: 2 });
  check('flood on an offset layer (seed outside it)', count(off) === 32 && !off.data[2 * 6 + 2]);
}
/* ---------- anti-aliased edges and fading edges ---------- */
{
  const step = M.makeMask(10, 4); for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) step.data[y * 10 + x] = 255;
  for (const [rad, who] of [[0.75, 'the Fill tool'], [0.6, 'the magic wand']]) {
    const row = [...M.featherMask(step, rad).data.subarray(10, 20)];
    check(`featherMask(${rad}), the anti-aliasing of ${who}, gives the edge pixels in-between values`, row[4] > 128 && row[4] < 255 && row[5] > 0 && row[5] < 128 && row[3] === 255 && row[6] === 0, row.join(','));
  }
  check('featherMask(0) changes nothing', M.featherMask(step, 0).data.every((v, i) => v === step.data[i]));
  const f2 = [...M.featherMask(step, 2).data.subarray(10, 20)], f1 = [...M.featherMask(step, 1).data.subarray(10, 20)];
  check('featherMask(1) and (2): the three box blurs of before (radius 1)', f1.join() === f2.join() && f1[4] < 255 && f1[3] < 255 && f1[6] > 0, f1.join(','));
  // a red patch whose edge fades out (the same red, less opaque), then transparent pixels, then another colour fading out
  const img = G.makeImage(9, 1), al = [255, 255, 255, 128, 40, 0, 0, 0, 0];
  al.forEach((a, x) => set(img, x, 0, a ? [255, 0, 0, a] : [0, 0, 0, 0]));
  const on = m => [...m.data].map(v => v ? 1 : 0).join('');
  check('the flood takes the fading edge of the clicked colour (filling or erasing it leaves no faint outline)', on(M.floodMask(img, 0, 0, { tolerance: 32 })) === '111110000', on(M.floodMask(img, 0, 0, { tolerance: 32 })));
  check('  also when it selects by colour', on(M.floodMask(img, 1, 0, { tolerance: 32, contiguous: false })) === '111110000');
  check('  a click on the transparent part does not take the faded red', on(M.floodMask(img, 7, 0, { tolerance: 32 })) === '000001111');
  const two = G.makeImage(5, 1); [[255, 0, 0, 255], [255, 0, 0, 255], [0, 0, 255, 128], [255, 0, 0, 5], [255, 0, 0, 100]].forEach((c, x) => set(two, x, 0, c));
  check('  another colour fading out, and an almost invisible pixel, stay out', on(M.floodMask(two, 0, 0, { tolerance: 32 })) === '11000');
  const half = G.makeImage(3, 1); [[255, 0, 0, 128], [255, 0, 0, 255], [255, 0, 0, 120]].forEach((c, x) => set(half, x, 0, c));
  check('  a click on a half-transparent pixel: more opaque pixels of its colour count as different (as before), fainter ones belong', on(M.floodMask(half, 0, 0, { tolerance: 32, contiguous: false })) === '101');
}
{
  const r = M.rectMask(10, 10, 2, 3, 6, 8);
  check('rect mask', r.data.reduce((n, v) => n + v, 0) === 4 * 5 * 255);
  const e = M.ellipseMask(100, 100, 10, 10, 90, 90), area = e.data.reduce((n, v) => n + v, 0) / 255;
  check('ellipse mask area ~ pi r^2', Math.abs(area - Math.PI * 40 * 40) < 40, area.toFixed(1));
  const tri = M.polygonMask(100, 100, [[0, 0], [100, 0], [0, 100]]), ta = tri.data.reduce((n, v) => n + v, 0) / 255;
  check('polygon mask area (triangle)', Math.abs(ta - 5000) < 30, ta.toFixed(1));
  const a = M.rectMask(10, 1, 0, 0, 6, 1), b = M.rectMask(10, 1, 4, 0, 10, 1), sum = m => m.data.reduce((n, v) => n + v / 255, 0);
  check('combine add / subtract / intersect', sum(M.combine(a, b, 'add')) === 10 && sum(M.combine(a, b, 'subtract')) === 4 && sum(M.combine(a, b, 'intersect')) === 2);
  check('invert', sum(M.invertMask(a)) === 4);
  const dot = M.rectMask(21, 21, 10, 10, 11, 11), g = M.growMask(dot, 3);
  check('grow by 3 makes a disc', g.data[10 * 21 + 13] === 255 && g.data[10 * 21 + 14] === 0 && g.data[13 * 21 + 13] === 0 && g.data[12 * 21 + 12] === 255);
  const sq = M.rectMask(20, 20, 2, 2, 18, 18), s = M.shrinkMask(sq, 2);
  check('shrink by 2', s.data[4 * 20 + 4] === 255 && s.data[3 * 20 + 3] === 0 && sum(s) === 12 * 12);
  const bd = M.borderMask(sq, 4);
  check('border is a band around the edge', bd.data[2 * 20 + 10] === 255 && bd.data[10 * 20 + 10] === 0);
  const seg = M.outline(sq);
  check('outline of a rectangle has 4 runs', seg.length === 16, String(seg.length / 4));
  const fe = M.featherMask(sq, 4);
  check('feather softens the edge', fe.data[2 * 20 + 10] > 0 && fe.data[2 * 20 + 10] < 255 && fe.data[10 * 20 + 10] === 255);
  check('mask bounds', JSON.stringify(M.maskBounds(sq)) === JSON.stringify({ x: 2, y: 2, w: 16, h: 16 }));
}

/* ---------- document, compositing, history ---------- */
{
  const doc = D.createDoc(4, 4);
  check('new document: one white background layer', doc.layers.length === 1 && eq(D.getPixel(doc.layers[0], 1, 1), WHITE));
  const top = D.createLayer(4, 4, { name: 'Top', fill: [255, 0, 0, 128] });
  doc.layers.push(top);
  const flat = D.flattenRegion(doc);
  check('normal blend: half red over white = pink', eq(px(flat, 0, 0), [255, 127, 127, 255]) || eq(px(flat, 0, 0), [255, 128, 128, 255]), JSON.stringify(px(flat, 0, 0)));
  top.blend = 'multiply'; top.data.fill(0); for (let o = 0; o < top.data.length; o += 4) top.data.set([128, 128, 128, 255], o);
  doc.layers[0].data.set([200, 100, 50, 255], 0);
  const mul = D.flattenRegion(doc);
  check('multiply blend', eq(px(mul, 0, 0), [100, 50, 25, 255]), JSON.stringify(px(mul, 0, 0)));
  top.blend = 'screen';
  check('screen blend', eq(px(D.flattenRegion(doc), 1, 0), [255, 255, 255, 255]));
  top.blend = 'difference';
  check('difference blend', eq(px(D.flattenRegion(doc), 1, 0), [127, 127, 127, 255]));
  top.blend = 'luminosity';
  const l = px(D.flattenRegion(doc), 1, 0);
  check('luminosity blend gives grey on white', Math.abs(l[0] - 128) <= 1 && l[0] === l[1] && l[1] === l[2], JSON.stringify(l));
  top.blend = 'normal'; top.opacity = 0.5;
  check('layer opacity', eq(px(D.flattenRegion(doc), 1, 0), [192, 192, 192, 255]) || eq(px(D.flattenRegion(doc), 1, 0), [191, 191, 191, 255]));
  top.opacity = 1; top.mask = { x: 0, y: 0, width: 4, height: 4, data: new Uint8Array(16), enabled: true };
  check('layer mask hides the layer', eq(px(D.flattenRegion(doc), 1, 0), WHITE));
  top.mask.enabled = false;
  check('disabled mask shows it', eq(px(D.flattenRegion(doc), 1, 0), [128, 128, 128, 255]));
}
{
  const doc = D.createDoc(300, 200), L = doc.layers[0];
  const h = new D.History(doc);
  h.begin('Paint');
  h.touch(L, { x: 10, y: 10, w: 5, h: 5 });
  for (let y = 10; y < 15; y++) for (let x = 10; x < 15; x++) L.data.set(RED, (y * 300 + x) * 4);
  const st = h.end();
  check('history step saves only the touched tile', st && st.tiles.length === 1 && st.bytes === 128 * 128 * 4);
  h.undo();
  check('undo restores pixels', eq(D.getPixel(L, 12, 12), WHITE));
  h.redo();
  check('redo re-applies', eq(D.getPixel(L, 12, 12), RED));
  // structural: add a layer, then paint on it outside its rectangle (it grows)
  h.begin('New layer'); h.saveStructure(); const L2 = D.createLayer(10, 10, { name: 'Small', x: 50, y: 50 }); doc.layers.push(L2); h.end();
  h.begin('Brush'); h.saveStructure();
  const grown = D.growLayer(L2, { x: 40, y: 45, w: 5, h: 5 }, { x: 0, y: 0, w: 300, h: 200 });
  h.touch(L2, { x: 40, y: 45, w: 5, h: 5 });
  L2.data.set(BLUE, ((47 - L2.y) * L2.width + (42 - L2.x)) * 4);
  h.end();
  check('layer grows to cover painting outside it', grown && L2.x === 40 && L2.y === 45 && L2.width === 20 && L2.height === 15 && eq(D.getPixel(L2, 42, 47), BLUE));
  h.undo();
  check('undo shrinks the layer back', L2.x === 50 && L2.width === 10 && eq(D.getPixel(L2, 42, 47), [0, 0, 0, 0]) && doc.layers.length === 2);
  h.undo();
  check('undo removes the added layer', doc.layers.length === 1);
  h.redo(); h.redo();
  check('redo twice brings layer and paint back', doc.layers.length === 2 && doc.layers[1] === L2 && L2.width === 20 && eq(D.getPixel(L2, 42, 47), BLUE));
  check('history names', JSON.stringify(h.names()) === JSON.stringify(['Paint', 'New layer', 'Brush']));
  h.jump(0);
  check('jump to the start', eq(D.getPixel(L, 12, 12), WHITE) && doc.layers.length === 1);
  h.jump(3);
  check('jump to the end', eq(D.getPixel(L, 12, 12), RED) && doc.layers.length === 2);
  // a new step after undo drops the redo steps
  h.undo(); h.begin('Other'); h.touch(L, { x: 0, y: 0, w: 1, h: 1 }); L.data.set(BLUE, 0); h.end();
  check('new step clears redo', !h.canRedo && h.names().at(-1) === 'Other');
  // byte budget
  const small = new D.History(doc, { maxBytes: 70000 * 4 });
  for (let k = 0; k < 5; k++) { small.begin('s' + k); small.touch(L, { x: k * 128, y: 0, w: 1, h: 1 }); small.end(); }
  check('memory budget drops old steps', small.steps.length < 5 && small.canUndo, String(small.steps.length));
  // cancel puts pixels back
  h.begin('Cancelled'); h.touch(L, { x: 100, y: 100, w: 2, h: 2 }); L.data.set(BLUE, (100 * 300 + 100) * 4); h.cancel();
  check('cancel restores the tile', eq(D.getPixel(L, 100, 100), WHITE));
  // merge down
  const d2 = D.createDoc(2, 1), t2 = D.createLayer(1, 1, { x: 1, y: 0, fill: [0, 0, 0, 255] });
  t2.opacity = 0.5; d2.layers.push(t2);
  const hm = new D.History(d2); hm.begin('Merge down'); const merged = D.mergeDown(d2, 1, hm); hm.end();
  check('merge down bakes opacity', d2.layers.length === 1 && merged === d2.layers[0] && Math.abs(D.getPixel(merged, 1, 0)[0] - 128) <= 1 && eq(D.getPixel(merged, 0, 0), WHITE));
  hm.undo();
  check('undo merge down', d2.layers.length === 2 && d2.layers[1] === t2 && eq(D.getPixel(d2.layers[0], 1, 0), WHITE));
  // contract round trip
  const c = D.fromContract(D.toContract(d2));
  check('contract round trip keeps layers', c.layers.length === 2 && c.layers[1].opacity === 0.5 && c.layers[1].x === 1);
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
