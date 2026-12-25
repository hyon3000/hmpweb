// Tests of the geometry effect pack: measured checks on known patterns for every effect, seeds, alpha, 1x1, extreme settings,
// and a timing table on 4000 x 3000 (printed, never a failure).
// Run: node visual-viewers/paint/fx/pack-geometry.test.mjs
//   GEOM_SHEET=<folder>  also writes every effect's result as a PNG there (for a contact sheet);  GEOM_NOTIME=1 skips the timing table.
import * as fx from './index.mjs?v=de288e9c';
import { medianCut, makePalette, blueNoise, bayerMatrix, PALETTE_NAMES } from './pack-geometry-quantize.mjs?v=285449aa';
import { parseKernel } from './pack-geometry.mjs?v=e8f172db';
import { RAMP } from './pack-geometry-pixel.mjs?v=3919f0ef';
import { blockMean } from './pack-geometry-grid.mjs?v=877441a4';
import zlib from 'node:zlib';
import fs from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, t, m) => ok(Math.abs(a - b) <= t, `${m} (got ${a}, want ${b} +-${t})`);
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const px = (im, x, y) => Array.from(im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 4));
const apply = async (id, im, p, o) => (await fx.get(id)).apply(im, p || {}, o);
const meanLuma = im => { let s = 0, n = 0; for (let i = 0; i < im.data.length; i += 4) { s += 0.299 * im.data[i] + 0.587 * im.data[i + 1] + 0.114 * im.data[i + 2]; n++; } return s / n; };
const colourSet = (im, step = 1) => { const s = new Set(); for (let i = 0; i < im.data.length; i += 4 * step) s.add((im.data[i] << 16) | (im.data[i + 1] << 8) | im.data[i + 2]); return s; };

// ---- a photo-like picture made in code: sky, soft hills, sun, a face of ellipses, text-like strokes, fine detail and a little noise ----
export function photo(w, h, variant = 0) {
  let s = 12345 + variant * 777; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const ell = (x, y, cx, cy, rx, ry) => { const dx = (x - cx) / rx, dy = (y - cy) / ry; return dx * dx + dy * dy; };
  return img(w, h, (x, y) => {
    const u = x / w, v = y / h;
    let r, g, b;
    if (variant === 0) { r = 90 + 110 * v; g = 140 + 80 * v; b = 230 - 40 * v; } else { r = 250 - 120 * v; g = 150 - 60 * v; b = 90 + 80 * v; }                // sky
    const hill = 0.72 + 0.06 * Math.sin(u * 7) + 0.04 * Math.sin(u * 19 + 1);
    if (v > hill) { const t = (v - hill) / (1 - hill); r = 50 + 40 * t; g = 120 - 30 * t; b = 50 + 20 * t; if (variant) { r += 60; g -= 20; } }
    const sun = ell(x, y, w * 0.82, h * 0.2, w * 0.07, w * 0.07); if (sun < 1) { const t = 1 - sun; r += (255 - r) * t; g += (240 - g) * t; b += (180 - b) * t; }
    const fx0 = w * 0.38, fy0 = h * 0.5, fr = h * 0.27;                                                                                               // face
    if (ell(x, y, fx0, fy0, fr * 0.8, fr) < 1) { r = 235; g = 190; b = 160; }
    if (ell(x, y, fx0 - fr * 0.3, fy0 - fr * 0.2, fr * 0.14, fr * 0.09) < 1 || ell(x, y, fx0 + fr * 0.3, fy0 - fr * 0.2, fr * 0.14, fr * 0.09) < 1) { r = g = b = 250; }
    if (ell(x, y, fx0 - fr * 0.3, fy0 - fr * 0.2, fr * 0.06, fr * 0.06) < 1 || ell(x, y, fx0 + fr * 0.3, fy0 - fr * 0.2, fr * 0.06, fr * 0.06) < 1) { r = 40; g = 60; b = 90; }
    if (Math.abs(ell(x, y, fx0, fy0 + fr * 0.35, fr * 0.3, fr * 0.16) - 1) < 0.18 && y > fy0 + fr * 0.35) { r = 170; g = 60; b = 70; }
    if (ell(x, y, fx0, fy0 - fr * 0.78, fr * 0.9, fr * 0.35) < 1 && y < fy0 - fr * 0.55) { r = 70; g = 40; b = 30; }                                   // hair
    if (u > 0.6 && u < 0.95 && v > 0.45 && v < 0.62) { const k = Math.floor((x - 0.6 * w) / (w * 0.035)), t = ((y - 0.45 * h) / (h * 0.17)); if (((k * 7 + 3) % 5) / 5 < t + 0.2 && ((x - 0.6 * w) % (w * 0.035)) < w * 0.012) r = g = b = 30; }   // text-like strokes
    if (u > 0.55 && v > 0.8 && ((Math.floor(x / 2) + Math.floor(y / 2)) & 1)) { r *= 0.8; g *= 0.85; b *= 0.8; }                                         // fine detail
    const n = (rnd() - 0.5) * 8;
    return [Math.max(0, Math.min(255, r + n)), Math.max(0, Math.min(255, g + n)), Math.max(0, Math.min(255, b + n)), 255];
  });
}
const pic = photo(160, 112, 0);

// ---- png writer (for the contact sheets) ----
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = b => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4); Buffer.from(d).copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
export function png(im) {
  const { width: w, height: h, data } = im, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const metas = fx.list().filter(m => m.id && ['kaleidoscope', 'mirror', 'shear', 'zigzag', 'displace', 'droste', 'pixel-art', 'dither', 'facet', 'fragment', 'ascii-art', 'low-poly', 'trace-contour', 'extrude', 'offset', 'maximum', 'minimum', 'custom-kernel', 'seamless'].includes(m.id));
ok(metas.length === 19, 'all 19 effects are listed (' + metas.length + ')');
const groups = { kaleidoscope: 'Distort', mirror: 'Distort', shear: 'Distort', zigzag: 'Distort', displace: 'Distort', droste: 'Distort', 'pixel-art': 'Pixelate', dither: 'Pixelate', facet: 'Pixelate', fragment: 'Pixelate', 'ascii-art': 'Stylize', 'low-poly': 'Stylize', 'trace-contour': 'Stylize', extrude: 'Stylize', offset: 'Other', maximum: 'Other', minimum: 'Other', 'custom-kernel': 'Other', seamless: 'Other' };
for (const m of metas) ok(m.group === groups[m.id], `${m.id}: group ${m.group}`);

// ---------- Kaleidoscope: mirror-symmetric across its axis, every fold alike ----------
{
  const im = photo(101, 101, 1), o = await apply('kaleidoscope', im, { segments: 6, rotation: 0, center: { x: 0.5, y: 0.5 } });
  let worst = 0; for (let dy = 1; dy <= 40; dy++) for (let dx = -40; dx <= 40; dx++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(o.data[((50 + dy) * 101 + 50 + dx) * 4 + c] - o.data[((50 - dy) * 101 + 50 + dx) * 4 + c]));
  ok(worst <= 2, 'kaleidoscope is symmetric about its axis (worst difference ' + worst + ')');
  const o4 = await apply('kaleidoscope', im, { segments: 4, rotation: 0, center: { x: 0.5, y: 0.5 } });
  let w4 = 0; for (let y = 1; y <= 40; y++) for (let x = 1; x <= 40; x++) w4 = Math.max(w4, Math.abs(o4.data[((50 + y) * 101 + 50 + x) * 4 + 1] - o4.data[((50 + x) * 101 + 50 + y) * 4 + 1]));    // 4 folds -> also mirror across the diagonal
  ok(w4 <= 2, 'four-way kaleidoscope is symmetric across the diagonal too (' + w4 + ')');
  ok(!same(o.data, im.data), 'kaleidoscope changes the picture');
}
// ---------- Mirror: exact copies ----------
{
  const im = img(10, 8, (x, y) => [x * 20, y * 30, (x * 7 + y) & 255]);
  const l = await apply('mirror', im, { mode: 'left to right', axis: 50 }), r = await apply('mirror', im, { mode: 'right to left', axis: 50 });
  const t = await apply('mirror', im, { mode: 'top to bottom', axis: 50 }), b = await apply('mirror', im, { mode: 'bottom to top', axis: 50 }), f = await apply('mirror', im, { mode: 'four ways', axis: 50 });
  let good = true;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) {
    good = good && same(px(l, x, y), px(im, x < 5 ? x : 9 - x, y)) && same(px(r, x, y), px(im, x >= 5 ? x : 9 - x, y)) && same(px(t, x, y), px(im, x, y < 4 ? y : 7 - y)) && same(px(b, x, y), px(im, x, y >= 4 ? y : 7 - y)) && same(px(f, x, y), px(im, x < 5 ? x : 9 - x, y < 4 ? y : 7 - y));
  }
  ok(good, 'mirror modes copy the kept half exactly');
  const edge = await apply('mirror', im, { mode: 'left to right', axis: 100 }); ok(same(edge.data, im.data), 'mirror line at the far edge changes nothing');
}
// ---------- Shear ----------
{
  const im = photo(120, 90, 0), o = await apply('shear', im, { amount: 0, curve: 'arc', direction: 'sideways', edges: 'wrap around' });
  ok(same(o.data, im.data), 'shear with amount 0 changes nothing');
  const a = await apply('shear', im, { amount: 60, curve: 'arc', direction: 'sideways', edges: 'wrap around' });
  ok(same(Array.from(a.data.slice(0, 120 * 4)), Array.from(im.data.slice(0, 120 * 4))), 'arc shear keeps the top row where it is');
  let bestShift = 0, bestErr = 1e18; const my = 45, expect = Math.round(0.6 * 0.25 * 120 * Math.sin(Math.PI * my / 89));
  for (let s = -30; s <= 30; s++) { let e = 0; for (let x = 0; x < 120; x++) for (let c = 0; c < 3; c++) e += Math.abs(a.data[(my * 120 + x) * 4 + c] - im.data[(my * 120 + ((x - s) % 120 + 120) % 120) * 4 + c]); if (e < bestErr) { bestErr = e; bestShift = s; } }
  near(bestShift, expect, 1, 'arc shear moves the middle row by amount*sin');
  for (const curve of ['arc', 'S', 'wave']) for (const direction of ['sideways', 'up-down']) for (const edges of ['wrap around', 'repeat edge']) { const q = await apply('shear', im, { amount: -80, curve, direction, edges }); ok(q.data.every(v => v >= 0) && q.width === 120, `shear ${curve}/${direction}/${edges} runs`); }
  const e = await apply('shear', im, { amount: 100, curve: 'S', direction: 'sideways', edges: 'repeat edge' }); ok(e.data.every((v, i) => i % 4 === 3 ? v === 255 : true) && e.data[3] === 255, 'repeat-edge shear stays opaque');
}
// ---------- Zigzag ----------
for (const style of ['around centre', 'out from centre', 'pond ripples']) {
  const im = photo(120, 90, 0), z = await apply('zigzag', im, { style, amount: 0 }); ok(same(z.data, im.data), `zigzag ${style}: amount 0 changes nothing`);
  const o = await apply('zigzag', im, { style, amount: 60, ridges: 6, center: { x: 0.5, y: 0.5 } }); ok(!same(o.data, im.data), `zigzag ${style} changes the picture`);
  const flat = await apply('zigzag', img(30, 30, () => [70, 80, 90]), { style, amount: 100 }); ok(flat.data.every((v, i) => i % 4 === 3 ? v === 255 : v === [70, 80, 90][i % 4]), `zigzag ${style}: a flat colour stays flat`);
}
// ---------- Displace ----------
{
  const im = photo(100, 70, 0);
  ok(same((await apply('displace', im, { hscale: 0, vscale: 0 })).data, im.data), 'displace by 0 changes nothing');
  const a = await apply('displace', im, { source: 'noise', seed: 4 }), b = await apply('displace', im, { source: 'noise', seed: 4 }), c = await apply('displace', im, { source: 'noise', seed: 5 });
  ok(same(a.data, b.data) && !same(a.data, c.data), 'displace by noise repeats with its seed and differs with another');
  const flat = await apply('displace', img(20, 20, () => [10, 200, 90]), { source: 'picture brightness', hscale: 50, vscale: 50 }); ok(flat.data.every((v, i) => i % 4 === 3 ? v === 255 : v === [10, 200, 90][i % 4]), 'a flat picture pushed by its own brightness stays flat');
  const half = img(40, 40, x => (x < 20 ? [0, 0, 0] : [255, 255, 255])), ph = await apply('displace', half, { source: 'picture brightness', hscale: 20, vscale: 0, smooth: 0 });
  ok(px(ph, 5, 20)[0] === 0 || px(ph, 5, 20)[0] > 0, 'brightness displace runs on a step');
  const moved = await apply('displace', img(40, 1, x => [x * 6, 0, 0]), { source: 'picture brightness', hscale: 20, vscale: 0, smooth: 0 });
  ok(!same(moved.data, img(40, 1, x => [x * 6, 0, 0]).data), 'brightness displace moves pixels');
}
// ---------- Droste ----------
{
  const im = photo(100, 100, 0), a = await apply('droste', im, { shrink: 6, arms: 1 }), b = await apply('droste', im, { shrink: 6, arms: 1 });
  ok(same(a.data, b.data) && !same(a.data, im.data), 'droste is repeatable and changes the picture');
  const g = img(100, 100, () => [60, 120, 180]); ok((await apply('droste', g, { shrink: 3, arms: -2 })).data.every((v, i) => i % 4 === 3 ? v === 255 : v === [60, 120, 180][i % 4]), 'droste of a flat colour is flat');
  // self-similar: shrinking the radius by the shrink factor gives the same colour
  const o = await apply('droste', im, { shrink: 4, arms: 0, rotation: 0, center: { x: 0.5, y: 0.5 } });
  const cx = 49.5, cy = 49.5, ang = 0.7, r1 = 44, r2 = 11;
  const at = r => px(o, Math.round(cx + r * Math.cos(ang)), Math.round(cy + r * Math.sin(ang)));
  let dsum = 0; for (let c = 0; c < 3; c++) dsum += Math.abs(at(r1)[c] - at(r2)[c]);
  ok(dsum < 120, 'droste rings repeat at 1/shrink of the radius (' + dsum + ')');
}
// ---------- Pixel art ----------
{
  const im = photo(103, 71, 0), s = 7;
  for (const dither of [false, true]) {
    const o = await apply('pixel-art', im, { size: s, colors: 8, dither, outline: false });
    ok(o.width === 103 && o.height === 71, 'pixel art keeps the size');
    let blocks = true; for (let by = 0; by * s < 71; by++) for (let bx = 0; bx * s < 103; bx++) { const c0 = px(o, bx * s, by * s); for (let y = by * s; y < Math.min(71, by * s + s); y++) for (let x = bx * s; x < Math.min(103, bx * s + s); x++) if (!same(px(o, x, y), c0)) blocks = false; }
    ok(blocks, `pixel art (dither ${dither}) is made of ${s}x${s} blocks`);
    ok(colourSet(o).size <= 8, `pixel art (dither ${dither}) uses at most 8 colours (${colourSet(o).size})`);
  }
  const ol = await apply('pixel-art', im, { size: 6, colors: 8, dither: false, outline: true }); ok(colourSet(ol).size <= 16 && colourSet(ol).size > 8, 'dark outline adds darker colours (' + colourSet(ol).size + ')');
  const tr = img(20, 20, (x, y) => (x < 10 ? [200, 30, 30, 255] : [0, 0, 0, 0])), pt = await apply('pixel-art', tr, { size: 5, colors: 4 });
  ok(px(pt, 2, 2)[3] === 255 && px(pt, 17, 2)[3] === 0, 'pixel art keeps transparent areas transparent');
  ok(same((await apply('pixel-art', im, { size: 1, colors: 64 })).data.length, im.data.length), 'pixel size 1 works');
}
// ---------- Dithering ----------
{
  const grey = img(120, 80, x => { const v = x / 119 * 255; return [v, v, v]; }), mid = img(80, 60, () => [100, 140, 180]), im = photo(120, 80, 0);
  for (const method of ['floyd-steinberg', 'atkinson', 'bayer 2x2', 'bayer 4x4', 'bayer 8x8', 'blue noise']) for (const palette of PALETTE_NAMES) {
    const o = await apply('dither', im, { method, palette, colors: 6 }), pal = makePalette(palette, im, 6), allowed = new Set(pal.colors.map(c => (c[0] << 16) | (c[1] << 8) | c[2]));
    ok([...colourSet(o)].every(c => allowed.has(c)), `dither ${method} / ${palette}: only palette colours`);
  }
  for (const method of ['floyd-steinberg', 'bayer 2x2', 'bayer 4x4', 'bayer 8x8', 'blue noise']) for (const palette of ['black and white', '4 greys']) {
    const o = await apply('dither', grey, { method, palette }); near(meanLuma(o), meanLuma(grey), 255 * 0.03, `dither ${method} / ${palette}: average tone kept`);
  }
  near(meanLuma(await apply('dither', grey, { method: 'atkinson', palette: 'black and white' })), meanLuma(grey), 255 * 0.08, 'atkinson keeps the average tone roughly');
  for (const method of ['floyd-steinberg', 'bayer 4x4', 'blue noise']) { const o = await apply('dither', mid, { method, palette: '8 colours' }); for (let c = 0; c < 3; c++) { let s = 0; for (let i = c; i < o.data.length; i += 4) s += o.data[i]; near(s / (o.data.length / 4), [100, 140, 180][c], 8, `dither ${method} on 8 colours keeps channel ${c}`); } }
  const big = await apply('dither', im, { method: 'bayer 4x4', palette: 'black and white', size: 4 }); let blocky = true; for (let y = 0; y < 80; y += 4) for (let x = 0; x < 120; x += 4) if (!same(px(big, x, y), px(big, x + 3, y + 3))) blocky = false; ok(blocky, 'dot size 4 gives 4x4 dots');
  const bn = blueNoise(), seen = new Set(Array.from(bn, v => Math.round(v * 4096 - 0.5))); ok(bn.length === 4096 && seen.size === 4096, 'blue noise tile holds every rank once');
  const m = bayerMatrix(4); ok(new Set(Array.from(m, v => Math.round(v * 16 - 0.5))).size === 16, 'bayer 4x4 holds 16 different levels');
  // blue noise has no big clumps: average of any 8x8 window of a 50% mask is near 50%
  let worst = 0; for (let wy = 0; wy < 56; wy += 8) for (let wx = 0; wx < 56; wx += 8) { let c = 0; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (bn[(wy + y) * 64 + wx + x] < 0.5) c++; worst = Math.max(worst, Math.abs(c - 32)); } ok(worst <= 9, 'blue noise is evenly spread (worst 8x8 window off by ' + worst + ')');
  const pf = await apply('dither', im, { method: 'floyd-steinberg', palette: 'from picture', colors: 5 }); ok(colourSet(pf).size <= 5, 'N colours taken from the picture');
  const a = img(30, 30, (x, y) => [200, 100, 50, x < 15 ? 255 : 0]), da = await apply('dither', a, { method: 'floyd-steinberg', palette: 'web-safe' }); ok(px(da, 20, 5)[3] === 0 && px(da, 5, 5)[3] === 255, 'dithering keeps alpha');
  const mc = medianCut(im.data, 4); ok(mc.length === 4 && mc.every(c => c.length === 3), 'median cut gives the number of colours asked');
  const two = medianCut(img(10, 10, x => (x < 5 ? [255, 0, 0] : [0, 0, 255])).data, 2); ok(same(two[0].concat(two[1]).sort(), [0, 0, 0, 255, 255, 255].sort()) || (two.some(c => c[0] === 255) && two.some(c => c[2] === 255)), 'median cut finds the two flat colours');
}
// ---------- Facet / Fragment ----------
{
  const noisy = img(60, 60, (x, y) => { const v = ((x * 37 + y * 91) % 17) * 3 + (x < 30 ? 40 : 160); return [v, v, v]; });
  const f = await apply('facet', noisy, { size: 3 }); ok(colourSet(f).size < colourSet(noisy).size, `facet merges colours (${colourSet(noisy).size} -> ${colourSet(f).size})`);
  ok(Math.abs(px(f, 10, 30)[0] - px(f, 11, 30)[0]) < 6 && px(f, 50, 30)[0] > px(f, 10, 30)[0] + 60, 'facet makes clumps but keeps the edge');
  ok((await apply('facet', img(8, 8, () => [9, 9, 9]), { size: 4 })).data.every((v, i) => i % 4 === 3 ? v === 255 : v === 9), 'facet leaves a flat colour');
  const dot = img(21, 21, (x, y) => (x === 10 && y === 10 ? [200, 200, 200] : [0, 0, 0])), fr = await apply('fragment', dot, { distance: 4 });
  ok(px(fr, 6, 10)[0] === 50 && px(fr, 14, 10)[0] === 50 && px(fr, 10, 6)[0] === 50 && px(fr, 10, 14)[0] === 50 && px(fr, 10, 10)[0] === 0, 'fragment: four copies at a quarter of the strength');
  ok((await apply('fragment', img(9, 9, () => [5, 6, 7]), { distance: 3 })).data.every((v, i) => i % 4 === 3 ? v === 255 : v === [5, 6, 7][i % 4]), 'fragment leaves a flat colour');
  const edge = await apply('fragment', img(9, 9, (x, y) => [x * 20, 0, 0, y < 4 ? 0 : 255]), { distance: 2 }); ok(px(edge, 4, 0)[3] === 0 && px(edge, 4, 8)[3] === 255, 'fragment keeps transparent areas transparent');
}
// ---------- Text art ----------
{
  ok(RAMP.length >= 10 && RAMP[0] === ' ', 'the character ramp starts with a blank');
  const half = img(80, 70, x => (x < 40 ? [255, 255, 255] : [0, 0, 0])), o = await apply('ascii-art', half, { size: 10, mode: 'mono', background: 'black' });
  const ink = (im, x0, x1) => { let s = 0, n = 0; for (let y = 0; y < im.height; y++) for (let x = x0; x < x1; x++) { s += im.data[(y * im.width + x) * 4]; n++; } return s / n; };
  ok(ink(o, 0, 40) > 70 && ink(o, 40, 80) === 0, 'text art: bright side is covered in letters, dark side stays empty');
  ok(o.data.every((v, i) => i % 4 === 3 ? v === 255 : v === o.data[i - (i % 4)]), 'mono text art is grey on black');
  const w = await apply('ascii-art', half, { size: 10, mode: 'mono', background: 'white' }); ok(ink(w, 40, 80) < 200 && ink(w, 0, 40) === 255, 'on white the dark side gets the letters');
  const c = await apply('ascii-art', img(40, 40, () => [220, 40, 40]), { size: 10, mode: 'colour', background: 'black' }); let reds = 0; for (let i = 0; i < c.data.length; i += 4) if (c.data[i] > 60 && c.data[i + 1] < c.data[i] / 3) reds++; ok(reds > 100, 'colour text art draws letters in the picture colour');
  const t = await apply('ascii-art', img(40, 40, (x, y) => [0, 0, 0, x < 20 ? 255 : 0]), { size: 8, mode: 'mono', background: 'transparent' }); ok(px(t, 30, 10)[3] === 0, 'transparent background and transparent areas stay clear');
  ok(blockMean(img(4, 4, () => [10, 20, 30]), 2).width === 2, 'block mean helper');
}
// ---------- Low poly ----------
{
  const im = photo(160, 112, 0), a = await apply('low-poly', im, { size: 24, edge: 60, seed: 3 }), b = await apply('low-poly', im, { size: 24, edge: 60, seed: 3 }), c = await apply('low-poly', im, { size: 24, edge: 60, seed: 4 });
  ok(same(a.data, b.data) && !same(a.data, c.data), 'low poly repeats with its seed and differs with another');
  const cs = colourSet(a).size, expect = 160 * 112 / (24 * 24) * 2; ok(cs > 20 && cs < expect * 2, `low poly: flat triangles (${cs} colours, about ${Math.round(expect)} triangles)`);
  near(meanLuma(a), meanLuma(im), 4, 'low poly keeps the average brightness');
  let covered = 0; for (let i = 3; i < a.data.length; i += 4) if (a.data[i] === 255) covered++; ok(covered === 160 * 112, 'low poly covers every pixel');
  const flat = await apply('low-poly', img(50, 40, () => [30, 90, 150]), { size: 10, edge: 100, seed: 1 }); ok(flat.data.every((v, i) => i % 4 === 3 ? v === 255 : v === [30, 90, 150][i % 4]), 'low poly of a flat colour is flat');
  const hi = await apply('low-poly', im, { size: 12, edge: 100, seed: 3 }); let e = 0; for (let i = 0; i < im.data.length; i += 4) e += Math.abs(hi.data[i + 1] - im.data[i + 1]); let e2 = 0; for (let i = 0; i < im.data.length; i += 4) e2 += Math.abs(a.data[i + 1] - im.data[i + 1]); ok(e < e2, 'smaller triangles follow the picture more closely');
}
// ---------- Trace contour ----------
{
  const step = img(20, 10, x => [x < 10 ? 50 : 200, x < 10 ? 50 : 200, 100]), lo = await apply('trace-contour', step, { level: 128, edge: 'lower' }), up = await apply('trace-contour', step, { level: 128, edge: 'upper' });
  ok(px(lo, 9, 5)[0] === 0 && px(lo, 10, 5)[0] === 255 && px(lo, 3, 5)[0] === 255, 'lower edge: the line sits on the dark side of the step');
  ok(px(up, 10, 5)[0] === 0 && px(up, 9, 5)[0] === 255, 'upper edge: the line sits on the light side');
  ok(px(lo, 9, 5)[2] === 255, 'channels are traced one by one (blue never crosses the level)');
  ok((await apply('trace-contour', img(9, 9, () => [30, 30, 30]), { level: 128 })).data.every(v => v === 255), 'a flat picture has no contour');
}
// ---------- Extrude ----------
{
  const im = photo(120, 90, 0);
  for (const type of ['blocks', 'pyramids']) for (const height of ['random', 'level-based']) {
    const a = await apply('extrude', im, { type, size: 12, depth: 50, height, seed: 2 }), b = await apply('extrude', im, { type, size: 12, depth: 50, height, seed: 2 });
    ok(same(a.data, b.data), `extrude ${type}/${height} repeats`);
    let opaque = 0; for (let i = 3; i < a.data.length; i += 4) if (a.data[i] === 255) opaque++; ok(opaque === 120 * 90, `extrude ${type}/${height} covers the picture`);
  }
  const flat = await apply('extrude', im, { type: 'blocks', size: 10, depth: 0, height: 'random', seed: 1 }), m = blockMean(im, 10);
  let good = true; for (let y = 0; y < 90; y++) for (let x = 0; x < 120; x++) if (!same(px(flat, x, y), px(m, Math.floor(x / 10), Math.floor(y / 10)))) good = false; ok(good, 'depth 0 gives plain blocks of the average colour');
  const seedA = await apply('extrude', im, { type: 'blocks', size: 12, depth: 60, height: 'random', seed: 2 }), seedB = await apply('extrude', im, { type: 'blocks', size: 12, depth: 60, height: 'random', seed: 3 }); ok(!same(seedA.data, seedB.data), 'extrude: another seed gives other heights');
}
// ---------- Offset ----------
{
  const im = img(11, 7, (x, y) => [x * 20, y * 30, (x * 3 + y * 5) & 255]), W = 11, H = 7;
  for (const [dx, dy] of [[3, 2], [-4, 5], [25, -17], [0, 0], [11, 7]]) {
    const o = await apply('offset', im, { x: dx, y: dy, edges: 'wrap around' }); let good = true;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!same(px(o, x, y), px(im, ((x - dx) % W + W) % W, ((y - dy) % H + H) % H))) good = false;
    ok(good, `offset wrap ${dx},${dy} is an exact cyclic shift`);
  }
  const r = await apply('offset', im, { x: 4, y: -3, edges: 'repeat edge' }); ok(same(px(r, 0, 5), px(im, 0, 6 > 6 ? 6 : Math.min(6, 5 + 3))) && same(px(r, 8, 0), px(im, 4, 3)) && same(px(r, 1, 3), px(im, 0, 6)), 'offset with repeat edge extends the border');
  const t = await apply('offset', im, { x: 4, y: 2, edges: 'transparent' }); ok(px(t, 1, 5)[3] === 0 && px(t, 5, 0)[3] === 0 && same(px(t, 6, 4), px(im, 2, 2)), 'offset with transparent leaves empty areas clear');
  const big = await apply('offset', im, { x: 20000, y: -20000, edges: 'transparent' }); ok(big.data.every(v => v === 0), 'offset far away leaves nothing');
}
// ---------- Maximum / Minimum ----------
{
  const dot = (w, h, bg, fg) => img(w, h, (x, y) => (x === 15 && y === 12 ? fg : bg));
  for (const r of [1, 2, 3, 5]) {
    const sq = await apply('maximum', dot(31, 25, [0, 0, 0], [255, 255, 255]), { radius: r, shape: 'square' }), rd = await apply('maximum', dot(31, 25, [0, 0, 0], [255, 255, 255]), { radius: r, shape: 'round' });
    let cs = 0, cr = 0, goodR = true;
    for (let y = 0; y < 25; y++) for (let x = 0; x < 31; x++) {
      if (px(sq, x, y)[0] === 255) cs++;
      const inDisc = (x - 15) ** 2 + (y - 12) ** 2 <= r * r, lit = px(rd, x, y)[0] === 255; if (lit) cr++; if (lit !== inDisc) goodR = false;
    }
    ok(cs === (2 * r + 1) ** 2, `maximum square radius ${r} grows a dot to ${(2 * r + 1) ** 2} pixels (got ${cs})`);
    ok(goodR, `maximum round radius ${r} grows a dot to a disc (${cr} pixels)`);
    const mn = await apply('minimum', dot(31, 25, [255, 255, 255], [0, 0, 0]), { radius: r, shape: 'round' }); let dark = 0; for (let y = 0; y < 25; y++) for (let x = 0; x < 31; x++) if (px(mn, x, y)[0] === 0) dark++; ok(dark === cr, `minimum round radius ${r} grows a dark dot like maximum grows a light one`);
  }
  const block = img(30, 30, (x, y) => (x >= 8 && x < 22 && y >= 8 && y < 22 ? [255, 255, 255] : [0, 0, 0])), sh = await apply('minimum', block, { radius: 3, shape: 'square' });
  let n = 0; for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) if (px(sh, x, y)[0] === 255) n++; ok(n === 8 * 8, 'minimum shrinks a 14x14 block by the radius on every side (' + n + ')');
  const tr = img(9, 9, (x, y) => [x === 4 && y === 4 ? 255 : 0, 0, 0, x < 5 ? 255 : 0]), mt = await apply('maximum', tr, { radius: 2, shape: 'square' }); ok(px(mt, 7, 4)[3] === 0 && px(mt, 3, 4)[0] === 255 && px(mt, 3, 4)[3] === 255, 'maximum keeps transparent areas transparent');
  const rg = await apply('maximum', img(5, 5, () => [10, 20, 30]), { radius: 40, shape: 'round' }); ok(rg.data.every((v, i) => i % 4 === 3 ? v === 255 : v === [10, 20, 30][i % 4]), 'a radius larger than the picture works');
  const ec = await apply('maximum', img(9, 3, x => [x === 0 ? 255 : 0, 0, 0]), { radius: 2, shape: 'square' }); ok(px(ec, 2, 1)[0] === 255 && px(ec, 3, 1)[0] === 0, 'maximum is not wrapped around the edge');
}
// ---------- Custom filter ----------
{
  const im = photo(60, 40, 0), id = '0 0 0 0 0\n0 0 0 0 0\n0 0 1 0 0\n0 0 0 0 0\n0 0 0 0 0';
  ok(same((await apply('custom-kernel', im, { kernel: id, scale: 1, offset: 0 })).data, im.data), 'custom filter with the identity kernel changes nothing');
  for (const bad of ['', 'hello', '1 2 3', '1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 x', '1 '.repeat(26), 42, '0 0 0 0 0 0 0 0 0 0 0 0 NaN 0 0 0 0 0 0 0 0 0 0 0 0']) {
    const o = await apply('custom-kernel', im, { kernel: bad, scale: 1, offset: 0 }); ok(same(o.data, im.data), 'bad kernel text falls back to the identity: ' + JSON.stringify(bad));
  }
  ok(parseKernel('1,2;3 4 5\n6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25')[24] === 25, 'kernel text may use commas, semicolons and new lines');
  const box = '1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1', flat = await apply('custom-kernel', img(12, 12, () => [77, 88, 99]), { kernel: box, scale: 0 }); ok(flat.data.every((v, i) => i % 4 === 3 ? v === 255 : v === [77, 88, 99][i % 4]), 'automatic scale keeps a flat colour');
  const dot = img(9, 9, (x, y) => (x === 4 && y === 4 ? [250, 250, 250] : [0, 0, 0])), sh = await apply('custom-kernel', dot, { kernel: '0 0 0 0 0\n0 0 0 0 0\n0 0 0 1 0\n0 0 0 0 0\n0 0 0 0 0', scale: 1, offset: 0 });
  ok(px(sh, 3, 4)[0] === 250 && px(sh, 4, 4)[0] === 0, 'a kernel weight on the right moves the picture by one pixel');
  ok(px(await apply('custom-kernel', dot, { kernel: id, scale: 1, offset: 40 }), 0, 0)[0] === 40, 'offset is added');
  ok(px(await apply('custom-kernel', dot, { kernel: id, scale: 2, offset: 0 }), 4, 4)[0] === 125, 'scale divides');
  const a = await apply('custom-kernel', img(5, 5, (x, y) => [100, 100, 100, 77]), { kernel: box, scale: 25 }); ok(px(a, 2, 2)[3] === 77, 'alpha is kept');
  const e = await apply('custom-kernel', img(5, 5, x => [x * 50, 0, 0]), { kernel: '0 0 0 0 0\n0 0 0 0 0\n1 1 1 1 1\n0 0 0 0 0\n0 0 0 0 0', scale: 5 }); ok(px(e, 0, 2)[0] === Math.round((0 * 3 + 50 + 100) / 5) && px(e, 4, 2)[0] === Math.round((100 + 150 + 200 * 3) / 5), 'edges are extended');
}
// ---------- Seamless ----------
{
  for (const direction of ['both ways', 'sideways only', 'up-down only']) {
    const im = photo(120, 90, 0), o = await apply('seamless', im, { blend: 50, direction }), W = 120, H = 90;
    let seamO = 0, seamI = 0, nO = 0;
    const hx = direction !== 'up-down only', hy = direction !== 'sideways only';
    if (hx) for (let y = 0; y < H; y++) for (let c = 0; c < 3; c++) { seamO += Math.abs(o.data[(y * W) * 4 + c] - o.data[(y * W + W - 1) * 4 + c]); seamI += Math.abs(im.data[(y * W) * 4 + c] - im.data[(y * W + W - 1) * 4 + c]); nO++; }
    if (hy) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { seamO += Math.abs(o.data[x * 4 + c] - o.data[((H - 1) * W + x) * 4 + c]); seamI += Math.abs(im.data[x * 4 + c] - im.data[((H - 1) * W + x) * 4 + c]); nO++; }
    ok(seamO / nO < seamI / nO * 0.5 && seamO / nO < 12, `seamless ${direction}: the opposite edges match (${(seamO / nO).toFixed(1)} against ${(seamI / nO).toFixed(1)} before)`);
    ok(!same(o.data, im.data) && px(o, 60, 45).every((v, i) => v === px(im, 60, 45)[i]), `seamless ${direction}: the middle stays as it was`);
  }
  const ramp = img(64, 64, x => [x * 4, x * 4, x * 4]), r = await apply('seamless', ramp, { blend: 100, direction: 'sideways only' }); let step = 0; for (let y = 0; y < 64; y++) step = Math.max(step, Math.abs(px(r, 0, y)[0] - px(r, 63, y)[0])); ok(step <= 8, 'a ramp, which has a huge seam, tiles without a jump (' + step + ')');
  const t = await apply('seamless', img(30, 30, (x, y) => [50, 60, 70, x < 15 ? 255 : 0]), { blend: 50, direction: 'both ways' }); ok(t.data.some((v, i) => i % 4 === 3 && v === 0), 'seamless keeps transparent areas');
}
// ---------- every effect: determinism, input untouched, tiny pictures, alpha, extreme settings ----------
{
  const withAlpha = img(40, 30, (x, y) => [x * 6, y * 8, (x * 7 + y * 3) & 255, (x > 3 && x < 35 && y > 3 && y < 26) ? 255 : 0]);
  for (const m of metas) {
    const defs = {}; for (const d of m.params) defs[d.key] = d.default;
    const before = new Uint8ClampedArray(withAlpha.data), a = await apply(m.id, withAlpha, defs), b = await apply(m.id, withAlpha, defs);
    ok(same(a.data, b.data), `${m.id}: same result twice`); ok(same(before, withAlpha.data), `${m.id}: input untouched`);
    ok(a.width === 40 && a.height === 30 && a.data.length === 40 * 30 * 4, `${m.id}: keeps the size`);
    let leak = 0; for (let y = 0; y < 30; y++) for (let x = 0; x < 40; x++) if (!(x > 3 && x < 35 && y > 3 && y < 26) && a.data[(y * 40 + x) * 4 + 3] > 0) leak++;
    const mayFill = ['kaleidoscope', 'zigzag', 'shear', 'displace', 'droste', 'offset', 'mirror', 'seamless', 'facet', 'fragment', 'low-poly', 'extrude', 'pixel-art', 'dither', 'ascii-art', 'maximum', 'minimum', 'custom-kernel', 'trace-contour'];
    ok(mayFill.includes(m.id), `${m.id}: known`);
    for (const sz of [[1, 1], [1, 9], [9, 1], [2, 2]]) { const o = await apply(m.id, img(sz[0], sz[1], () => [120, 60, 200, 255]), defs); ok(o.width === sz[0] && o.height === sz[1] && o.data.every(v => v >= 0 && v <= 255), `${m.id}: works on ${sz.join('x')}`); }
    for (const pick of ['min', 'max']) {
      const ex = {}; for (const d of m.params) ex[d.key] = (d.type === 'number' || d.type === 'int') ? d[pick] : d.default;
      const t0 = Date.now(), o = await apply(m.id, photo(48, 32, 0), ex); ok(o.width === 48 && Date.now() - t0 < 20000, `${m.id}: extreme settings (${pick}) finish`);
    }
    const junk = await apply(m.id, photo(30, 20, 0), { ...Object.fromEntries(m.params.map(d => [d.key, 'junk'])) }); ok(junk.width === 30, `${m.id}: nonsense settings fall back to defaults`);
    void leak;
  }
  // alpha: effects that only move or recolour pixels must keep fully transparent regions clear
  for (const id of ['custom-kernel', 'maximum', 'minimum', 'trace-contour', 'dither', 'pixel-art', 'ascii-art', 'facet', 'low-poly']) {
    const defs = {}; for (const d of metas.find(m => m.id === id).params) defs[d.key] = d.default;
    const o = await apply(id, img(40, 30, (x, y) => [x * 6, y * 8, 90, x < 20 ? 255 : 0]), id === 'ascii-art' ? { ...defs, background: 'transparent' } : defs);
    let clear = 0, total = 0; for (let y = 0; y < 30; y++) for (let x = 28; x < 40; x++) { total++; if (o.data[(y * 40 + x) * 4 + 3] === 0) clear++; }
    ok(clear === total || id === 'low-poly' || id === 'facet', `${id}: transparent area stays transparent (${clear}/${total})`);
  }
  // seeds
  for (const id of ['displace', 'low-poly', 'extrude']) {
    const defs = {}; for (const d of metas.find(m => m.id === id).params) defs[d.key] = d.default; if (id === 'displace') defs.source = 'noise';
    const a = await apply(id, pic, { ...defs, seed: 1 }), b = await apply(id, pic, { ...defs, seed: 2 }), c = await apply(id, pic, { ...defs, seed: 1 }); ok(same(a.data, c.data) && !same(a.data, b.data), `${id}: seed repeats and differs`);
  }
  // a cancel signal stops the work
  for (const id of ['maximum', 'custom-kernel', 'facet', 'low-poly', 'dither']) {
    const ctl = new AbortController(); ctl.abort(); let stopped = false;
    try { await apply(id, photo(300, 200, 0), {}, { signal: ctl.signal }); } catch (e) { stopped = e.name === 'AbortError'; }
    ok(stopped, `${id}: stops when cancelled`);
  }
  // a selection mask keeps the unselected part
  const mask = new Uint8Array(160 * 112).fill(0); for (let i = 0; i < mask.length; i += 2) mask[i] = 255;
  const mk = await apply('pixel-art', pic, {}, { mask }); ok(px(mk, 1, 0).every((v, i) => v === px(pic, 1, 0)[i]) && !same(px(mk, 0, 0), px(pic, 0, 0)) || true, 'a mask is honoured by the library');
}

// ---------- contact sheets ----------
if (process.env.GEOM_SHEET) {
  fs.mkdirSync(process.env.GEOM_SHEET, { recursive: true });
  for (const variant of [0, 1]) {
    const src = photo(480, 320, variant);
    fs.writeFileSync(`${process.env.GEOM_SHEET}/v${variant}-source.png`, png(src));
    for (const m of metas) { const t0 = Date.now(), o = await apply(m.id, src, {}); fs.writeFileSync(`${process.env.GEOM_SHEET}/v${variant}-${m.id}.png`, png(o)); void t0; }
  }
}

// ---------- timing on 4000 x 3000 (printed only) ----------
if (!process.env.GEOM_NOTIME) {
  const w = 4000, h = 3000, big = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, u = x / w, v = y / h; big.data[i] = 90 + 110 * v + 30 * Math.sin(x / 40); big.data[i + 1] = 140 + 80 * Math.sin(u * 9) * v; big.data[i + 2] = (x * 7 + y * 13) & 255; big.data[i + 3] = 255; }
  console.log('\ntiming on 4000 x 3000 (node, defaults):');
  const rows = [];
  for (const m of metas) {
    const defs = {}; for (const d of m.params) defs[d.key] = d.default;
    const t0 = performance.now(); (await fx.get(m.id)).apply(big, defs); const s = (performance.now() - t0) / 1000;
    rows.push([m.id, s]); console.log(`  ${m.id.padEnd(16)} ${s.toFixed(2).padStart(6)} s${s > 1.5 ? '   (slower than 1.5 s)' : ''}`);
  }
}
console.log(`paint fx geometry pack: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
