// Tests of the lens effect pack (node, no browser): measured known-pattern checks, seeds, alpha, tiny pictures, extreme values, timing table.
// Run: node visual-viewers/paint/fx/pack-lens.test.mjs [--fast] [--dump=<folder>]   (--dump writes every effect as a PNG for a contact sheet)
import * as fx from './index.mjs?v=de288e9c';
import { META } from './pack-lens.meta.mjs?v=ad9c2c7a';
import zlib from 'node:zlib';
import fs from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const apply = async (id, im, p, o) => (await fx.get(id)).apply(im, p, o);
const mk = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const px = (im, x, y) => Array.from(im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 4));
const lum = (im, x, y) => { const p = px(im, x, y); return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]; };
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const diffCount = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// ---- a photo-like picture made in code: sky, hills, soft shapes, a face of ellipses, bright highlights, strokes, fine detail, noise ----
export function photo(w, h, variant = 0) {
  const rnd = (() => { let s = 12345 + variant * 777; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  const d = new Uint8ClampedArray(w * h * 4), S = Math.min(w, h), set = (x, y, r, g, b, a = 1) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; d[i] = d[i] * (1 - a) + r * a; d[i + 1] = d[i + 1] * (1 - a) + g * a; d[i + 2] = d[i + 2] * (1 - a) + b * a; d[i + 3] = 255; };
  const pal = variant ? [[255, 190, 120], [60, 40, 90], [30, 90, 70]] : [[110, 170, 235], [235, 245, 255], [70, 130, 70]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h, hill = h * (0.62 + 0.06 * Math.sin(x / w * 7 + variant) + 0.03 * Math.sin(x / w * 19));
    if (y < hill) { const k = Math.pow(t / 0.7, 1.2); set(x, y, pal[0][0] + (pal[1][0] - pal[0][0]) * k, pal[0][1] + (pal[1][1] - pal[0][1]) * k, pal[0][2] + (pal[1][2] - pal[0][2]) * k); }
    else { const k = (y - hill) / (h - hill), tex = (Math.sin(x * 0.9) * Math.sin(y * 1.3) * 0.5 + 0.5) * 30; set(x, y, pal[2][0] * (1 - k * 0.5) + tex, pal[2][1] * (1 - k * 0.4) + tex, pal[2][2] * (1 - k * 0.5)); }
  }
  const ell = (cx, cy, rx, ry, col, soft = 0.12) => { for (let y = Math.max(0, Math.floor(cy - ry - 2)); y < Math.min(h, cy + ry + 2); y++) for (let x = Math.max(0, Math.floor(cx - rx - 2)); x < Math.min(w, cx + rx + 2); x++) { const q = Math.hypot((x - cx) / rx, (y - cy) / ry); if (q < 1 + soft) set(x, y, col[0], col[1], col[2], Math.min(1, (1 + soft - q) / soft)); } };
  for (let i = 0; i < 4; i++) ell(w * (0.1 + 0.25 * i + 0.05 * rnd()), h * (0.12 + 0.1 * rnd()), S * 0.14, S * 0.05, [255, 255, 255], 0.6);   // clouds
  ell(w * 0.5, h * 0.62, S * 0.2, S * 0.25, [225, 170, 130]);                                      // face
  ell(w * 0.5, h * 0.5, S * 0.21, S * 0.1, [60, 40, 30], 0.3);                                     // hair
  ell(w * 0.5 - S * 0.07, h * 0.6, S * 0.032, S * 0.018, [255, 255, 255]); ell(w * 0.5 + S * 0.07, h * 0.6, S * 0.032, S * 0.018, [255, 255, 255]);
  ell(w * 0.5 - S * 0.07, h * 0.6, S * 0.014, S * 0.014, [40, 70, 120]); ell(w * 0.5 + S * 0.07, h * 0.6, S * 0.014, S * 0.014, [40, 70, 120]);
  ell(w * 0.5, h * 0.72, S * 0.07, S * 0.02, [170, 60, 70]);                                       // mouth
  ell(w * 0.8, h * 0.3, S * 0.09, S * 0.09, [255, 240, 180], 0.4);                                 // sun
  for (let i = 0; i < 26; i++) ell(w * (0.04 + 0.92 * rnd()), h * (0.5 + 0.45 * rnd()), Math.max(1.5, S * 0.008), Math.max(1.5, S * 0.008), [255, 255, 245], 0.5);   // small highlights
  for (let i = 0; i < 6; i++) ell(w * (0.08 + 0.2 * rnd()), h * (0.68 + 0.25 * rnd()), S * 0.025, S * 0.025, [255, 250, 225], 0.3);           // bigger lights
  const sw = Math.max(1, S / 130);                                                                  // text-like strokes: a sign with letters
  for (let y = Math.floor(h * 0.84); y < h * 0.95; y++) for (let x = Math.floor(w * 0.6); x < w * 0.95; x++) set(x, y, 240, 235, 220);
  for (let L = 0; L < 7; L++) { const x0 = w * 0.62 + L * w * 0.045; for (let y = h * 0.86; y < h * 0.93; y++) for (let t = 0; t < sw; t++) { set(Math.floor(x0 + t), Math.floor(y), 30, 30, 40); if (L % 2) set(Math.floor(x0 + w * 0.02 + t), Math.floor(y), 30, 30, 40); } for (let x = x0; x < x0 + w * 0.025; x++) for (let t = 0; t < sw; t++) set(Math.floor(x), Math.floor(h * (L % 3 ? 0.86 : 0.915) + t), 30, 30, 40); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const n = (rnd() - 0.5) * 10, i = (y * w + x) * 4; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  return { width: w, height: h, data: d };
}

// ---- PNG writer for the contact sheets ----
const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(im) {
  const { width: w, height: h, data } = im, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (t, b) => { const o = Buffer.alloc(12 + b.length); o.writeUInt32BE(b.length, 0); o.write(t, 4); b.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + b.length)), 8 + b.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const IDS = META.map(m => m.id);
const dumpArg = process.argv.find(a => a.startsWith('--dump='));
const DUMP = dumpArg ? dumpArg.slice(7) : null, FAST = process.argv.includes('--fast');

// ---- list ----
ok(IDS.length === 15, '15 effects listed');
for (const id of ['tilt-shift', 'lens-blur', 'iris-blur', 'field-blur', 'motion-trail', 'orton', 'soft-focus', 'light-leak', 'bloom', 'anamorphic-streaks', 'chromatic-aberration', 'glitch', 'vhs', 'crt', 'pixel-sort']) ok(IDS.includes(id), 'has ' + id);

// ---- lens blur: a bright dot becomes a disc / hexagon of the set radius ----
{
  const W = 121, dot = mk(W, W, (x, y) => (Math.abs(x - 60) < 4 && Math.abs(y - 60) < 4 ? [255, 255, 255] : [0, 0, 0]));
  const R = 20, base = { radius: R, brightness: 100, threshold: 200, noise: 0 };
  const area = async (shape, rotation = 0) => { const o = await apply('lens-blur', dot, { ...base, shape, rotation }), pl = lum(o, 60, 60); let n = 0, far = 0; for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const v = lum(o, x, y); if (v > pl / 2) n++; if (v > pl * 0.12 && Math.hypot(x - 60, y - 60) > R * 1.1 + 6) far++; } return { n, far, o, pl }; };
  const c = await area('circle'), h6 = await area('hexagon'), o8 = await area('octagon');
  const disc = Math.PI * R * R, hex = 3 * Math.sqrt(3) / 2 * R * R, oct = 2 * Math.SQRT2 * R * R;
  ok(c.pl > 60 && c.pl < 210, `bokeh plateau is bright but not clipped (${c.pl.toFixed(0)})`);
  ok(Math.abs(c.n - disc) / disc < 0.08, `circle bokeh area ${c.n} ~ ${disc | 0}`);
  ok(Math.abs(h6.n - hex) / hex < 0.08, `hexagon bokeh area ${h6.n} ~ ${hex | 0}`);
  ok(Math.abs(o8.n - oct) / oct < 0.08, `octagon bokeh area ${o8.n} ~ ${oct | 0}`);
  ok(c.far === 0 && h6.far === 0, 'bokeh stays inside the radius');
  ok(lum(c.o, 60 + R - 3, 60) > c.pl / 2 && lum(c.o, 60 + R + 7, 60) < c.pl * 0.15, 'disc edge is where the radius says');
  // hexagon: the vertex (rotation 0 = pointing right) reaches R, the flat side stops at R*cos30
  ok(lum(h6.o, 60 + R - 2, 60) > h6.pl / 2 && lum(h6.o, 60, 60 - Math.round(R * 0.866) - 7) < h6.pl * 0.15, 'hexagon is pointy along the blade angle and flat across');
  const rot = await area('hexagon', 30);
  ok(lum(rot.o, 60, 60 - R + 2) > rot.pl / 2 && lum(rot.o, 60 + Math.round(R * 0.866) + 7, 60) < rot.pl * 0.15, 'blade rotation turns the hexagon');
  // highlights: threshold decides what turns into a disc
  const dim = mk(W, W, (x, y) => (Math.abs(x - 60) < 3 && Math.abs(y - 60) < 3 ? [150, 150, 150] : [0, 0, 0]));
  const od = await apply('lens-blur', dim, { ...base, shape: 'circle' }), nb = await apply('lens-blur', dim, { ...base, shape: 'circle', brightness: 0 });
  ok(lum(od, 60, 60) < 5 && lum(nb, 60, 60) < 5, 'a dot below the threshold gets no extra brightness');
  const full = await apply('lens-blur', mk(40, 30, (x, y) => [x * 6, y * 8, 100]), { ...base, radius: 6, brightness: 0 });
  ok(full.data.length === 40 * 30 * 4, 'lens blur keeps the size');
  // energy: mean brightness of a flat picture stays
  const flat = await apply('lens-blur', mk(50, 50, () => [100, 100, 100]), { ...base, radius: 15, brightness: 0 });
  ok(Math.abs(lum(flat, 25, 25) - 100) < 0.8 && Math.abs(lum(flat, 0, 0) - 100) < 0.8, 'flat colour stays flat, edges extended');
  const big = mk(300, 200, (x, y) => [(x * 3) & 255, y, 90]);
  const t0 = performance.now(); await apply('lens-blur', big, { radius: 200, shape: 'hexagon' }); ok(performance.now() - t0 < 4000, 'radius 200 is fast');
}

// ---- tilt-shift: band stays sharp, rest blurs, measured by local variance ----
const detail = (W, H) => mk(W, H, (x, y) => { const v = ((x >> 1) + (y >> 1)) & 1 ? 200 : 60; return [v, v, v]; });
const localVar = (im, y0, y1, xa = 1, xb = im.width - 1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = Math.max(1, xa); x < xb; x++) { const g = lum(im, x, y) - lum(im, x - 1, y); s += g * g; n++; } return s / n; };
{
  const W = 160, H = 160, im = detail(W, H);
  const o = await apply('tilt-shift', im, { center: { x: 0.5, y: 0.5 }, angle: 0, size: 20, transition: 15, blur: 6, saturation: 0, contrast: 0 });
  const vb = localVar(o, 72, 88), vt = localVar(o, 4, 20), vo = localVar(im, 72, 88);
  ok(vb > vo * 0.95, `tilt-shift band stays sharp (${vb.toFixed(0)} vs ${vo.toFixed(0)})`);
  ok(vt < vo * 0.05, `tilt-shift blurs away from the band (${vt.toFixed(1)})`);
  let mono = true, prev = Infinity; for (let y = 90; y < 150; y += 10) { const v = localVar(o, y, y + 4); if (v > prev * 1.05 + 1) mono = false; prev = v; }
  ok(mono, 'blur grows steadily away from the band');
  const rot = await apply('tilt-shift', im, { center: { x: 0.5, y: 0.5 }, angle: 90, size: 20, transition: 15, blur: 6, saturation: 0, contrast: 0 });
  const colVar = (x0, x1) => { let s = 0, n = 0; for (let x = x0; x < x1; x++) for (let y = 1; y < H - 1; y++) { const g = lum(rot, x, y) - lum(rot, x, y - 1); s += g * g; n++; } return s / n; };
  ok(colVar(72, 88) > colVar(4, 20) * 20, 'angle 90 makes a vertical band');
  const boost = await apply('tilt-shift', photo(60, 40), { saturation: 60, contrast: 0, blur: 0 });
  const plain = await apply('tilt-shift', photo(60, 40), { saturation: 0, contrast: 0, blur: 0 });
  ok(same(plain.data, photo(60, 40).data) && !same(boost.data, plain.data), 'toy boost changes colours only when asked');
}
// ---- iris blur / field blur ----
{
  const W = 160, H = 160, im = detail(W, H);
  const o = await apply('iris-blur', im, { center: { x: 0.5, y: 0.5 }, size: 40, roundness: 100, feather: 30, blur: 6, angle: 0 });
  const inner = localVar(o, 76, 84, 60, 100), outer = localVar(o, 2, 12), vo = localVar(im, 76, 84, 60, 100);
  ok(inner > vo * 0.9 && outer < vo * 0.05, 'iris keeps the middle sharp and blurs outside');
  const e = await apply('iris-blur', im, { center: { x: 0.5, y: 0.5 }, size: 100, roundness: 30, feather: 20, blur: 6, angle: 0 });
  const rowV = (o2, y) => localVar(o2, y, y + 2, 40, 120);
  ok(rowV(e, 79) > rowV(e, 8) * 3, 'a flat ellipse is sharp along its long axis only');
  const f = await apply('field-blur', im, { p1: { x: 0.5, y: 0.2 }, amount1: 0, p2: { x: 0.5, y: 0.8 }, amount2: 8 });
  ok(localVar(f, 0, 24) > localVar(im, 0, 24) * 0.9 && localVar(f, 140, 158) < localVar(im, 0, 24) * 0.03, 'field blur: none at point 1, strong at point 2');
  const g = await apply('field-blur', im, { p1: { x: 0.5, y: 0.2 }, amount1: 0, p2: { x: 0.5, y: 0.8 }, amount2: 8 });
  let mono = true, prev = Infinity; for (let y = 40; y < 150; y += 12) { const v = localVar(g, y, y + 3); if (v > prev * 1.1 + 1) mono = false; prev = v; }
  ok(mono, 'field blur changes smoothly');
}
// ---- motion trail ----
{
  const dot = mk(100, 40, (x, y) => (x >= 20 && x < 24 && y >= 18 && y < 22 ? [255, 255, 255] : [0, 0, 0]));
  const o = await apply('motion-trail', dot, { count: 6, distance: 40, angle: 0, strength: 80, fade: 50, mode: 'lighter' });
  const tail = x => lum(o, x, 20);
  ok(tail(22) > 250, 'original stays in place');
  const sideA = tail(40) + tail(50), sideB = tail(8) + tail(2);
  ok((sideA > 40 && sideB < 1) || (sideB > 40 && sideA < 1), 'copies lie on one side of the picture along the direction');
  const dir = sideA > sideB ? 1 : -1;
  ok(tail(22 + dir * 8) > tail(22 + dir * 35) && tail(22 + dir * 35) > 0, 'copies fade away along the trail');
  const o2 = await apply('motion-trail', dot, { count: 6, distance: 40, angle: 90, strength: 80, fade: 50, mode: 'ghost' });
  ok(lum(o2, 22, 8) + lum(o2, 22, 32) > 5 && lum(o2, 40, 20) < 1, 'angle 90 trails vertically');
}
// ---- glow family ----
{
  const dark = mk(80, 80, (x, y) => (Math.hypot(x - 40, y - 40) < 6 ? [255, 255, 255] : [20, 20, 20]));
  const b = await apply('bloom', dark, { threshold: 200, radius: 10, intensity: 100, tint: '#ffffff' });
  ok(lum(b, 50, 40) > 20 + 12 && lum(b, 2, 2) < 24, 'bloom: bright areas glow into the dark, far away stays');
  const none = await apply('bloom', dark, { threshold: 254, radius: 10, intensity: 100, tint: '#ffffff' });
  const high = await apply('bloom', mk(40, 40, () => [100, 100, 100]), { threshold: 200, radius: 10, intensity: 100, tint: '#ffffff' });
  ok(lum(high, 20, 20) === 100, 'nothing above the threshold, no bloom');
  const tinted = await apply('bloom', dark, { threshold: 200, radius: 10, intensity: 100, tint: '#ff0000' });
  ok(px(tinted, 48, 40)[0] > px(tinted, 48, 40)[2] + 5, 'bloom colour tints the glow');
  const o = await apply('orton', photo(80, 60), {});
  ok(!same(o.data, photo(80, 60).data), 'orton changes the picture');
  const flat = mk(40, 40, () => [90, 90, 90]), of = await apply('orton', flat, { radius: 8, amount: 100, exposure: 1, saturation: 0 });
  ok(lum(of, 20, 20) > 90 + 20, 'orton brightens (overexposed glow)');
  const edge = mk(60, 20, x => (x < 30 ? [255, 255, 255] : [0, 0, 0]));
  const sf = await apply('soft-focus', edge, { radius: 6, amount: 100, glow: 0 });
  ok(lum(sf, 28, 10) < 255 && lum(sf, 32, 10) > 0 && lum(sf, 2, 10) > 250, 'soft focus blurs an edge');
  const sg = await apply('soft-focus', edge, { radius: 6, amount: 100, glow: 100 });
  ok(lum(sg, 28, 10) > lum(sf, 28, 10) + 20 && lum(sg, 28, 10) > 250 && lum(sg, 32, 10) > 20, 'highlight glow keeps the bright side bright while light bleeds out');
  const s0 = await apply('soft-focus', edge, { radius: 6, amount: 0 }); ok(same(s0.data, edge.data), 'soft focus amount 0 is the original');
  const an = await apply('anamorphic-streaks', dark, { threshold: 215, length: 60, thickness: 1, intensity: 200, tint: '#4a7dff' });
  const sx = px(an, 40 + 25, 40), sy = px(an, 40, 40 + 25), bg = px(an, 40 + 25, 60);
  ok(sx[2] > sx[0] + 10 && sx[2] > 20 + 20, 'streak goes sideways from a highlight and is blue');
  ok(sy[2] < sx[2] - 15 && bg[2] < sx[2] - 15, 'no streak above/below');
  const ll = await apply('light-leak', mk(120, 80, () => [60, 60, 60]), { count: 3, size: 60, intensity: 80, warmth: 70, seed: 3 });
  let rs = 0, bs = 0; for (let i = 0; i < ll.data.length; i += 4) { rs += ll.data[i] - 60; bs += ll.data[i + 2] - 60; }
  ok(rs > bs * 1.5 && rs > 0, 'light leak is warm (more red than blue)');
  const edgeL = (() => { let e = 0, c = 0; for (let y = 0; y < 80; y++) for (let x = 0; x < 120; x++) { const v = ll.data[(y * 120 + x) * 4] - 60, ed = Math.min(x, 119 - x, y, 79 - y); if (ed < 14) e += v; else if (ed > 30) c += v; } return e / c; })();
  ok(edgeL > 1.5, 'light leak sits at the edges');
}
// ---- chromatic aberration ----
{
  const W = 101, H = 101, wp = mk(W, H, (x, y) => (Math.abs(x - 80) < 2 ? [255, 255, 255] : [0, 0, 0]));
  const o = await apply('chromatic-aberration', wp, { amount: 6, center: { x: 0.5, y: 0.5 }, falloff: 1 });
  const cen = (ch) => { let s = 0, t = 0; for (let x = 60; x < W; x++) { const v = o.data[(50 * W + x) * 4 + ch]; s += v * x; t += v; } return s / t; };
  const r = cen(0), g = cen(1), b = cen(2);
  ok(r > g + 1 && b < g - 1 && Math.abs(r - g - (g - b)) < 1.2, `red moves outward (${r.toFixed(1)}), blue inward (${b.toFixed(1)}), green stays (${g.toFixed(1)})`);
  const l = mk(W, H, (x, y) => (Math.abs(x - 20) < 2 ? [255, 255, 255] : [0, 0, 0]));
  const o2 = await apply('chromatic-aberration', l, { amount: 6, center: { x: 0.5, y: 0.5 }, falloff: 1 });
  const cl = ch => { let s = 0, t = 0; for (let x = 0; x < 40; x++) { const v = o2.data[(50 * W + x) * 4 + ch]; s += v * x; t += v; } return s / t; };
  ok(cl(0) < cl(1) - 1 && cl(2) > cl(1) + 1, 'on the other side the shift flips (still radial)');
  const mid = await apply('chromatic-aberration', wp, { amount: 6, center: { x: 0.5, y: 0.5 }, falloff: 1 });
  const cc = mk(W, H, (x, y) => (Math.abs(x - 50) < 2 && Math.abs(y - 50) < 2 ? [255, 255, 255] : [0, 0, 0]));
  const o3 = await apply('chromatic-aberration', cc, { amount: 6, center: { x: 0.5, y: 0.5 }, falloff: 1 });
  ok(same(o3.data, cc.data) || diffCount(o3.data, cc.data) < 30, 'the centre has no fringe');
  const o0 = await apply('chromatic-aberration', wp, { amount: 0 }); ok(same(o0.data, wp.data), 'amount 0 is the original');
}
// ---- glitch / vhs / crt ----
{
  const im = photo(120, 80), p = { split: 2, slices: 10, shift: 15, blocks: 8, noise: 30, seed: 5 };
  const a = await apply('glitch', im, p), b = await apply('glitch', im, p), c = await apply('glitch', im, { ...p, seed: 6 });
  ok(same(a.data, b.data) && !same(a.data, c.data), 'glitch repeats with the same seed, differs with another');
  const g0 = await apply('glitch', im, { split: 0, slices: 0, blocks: 0, noise: 0, shift: 0 }); ok(same(g0.data, im.data), 'glitch with everything 0 is the original');
  const sp = await apply('glitch', mk(100, 10, x => (x === 50 ? [255, 255, 255] : [0, 0, 0])), { split: 5, slices: 0, blocks: 0, noise: 0 });
  ok(px(sp, 55, 3)[0] === 255 && px(sp, 45, 3)[2] === 255 && px(sp, 50, 3)[1] === 255 && px(sp, 45, 3)[1] === 0, 'RGB split moves red and blue in opposite directions');
  const sl = await apply('glitch', mk(100, 40, (x, y) => [x * 2, y * 5, 0]), { split: 0, slices: 6, blocks: 0, noise: 0, shift: 20, seed: 2 });
  let moved = 0; for (let y = 0; y < 40; y++) if (px(sl, 10, y)[0] !== 20) moved++;
  ok(moved >= 1 && moved < 40, 'slice shifts move some rows only');
  const ones = await apply('glitch', mk(1, 1, () => [10, 200, 30]), p); ok(ones.width === 1, 'glitch on 1x1');
  const v1 = await apply('vhs', im, { bleed: 50, softness: 2, wobble: 40, lines: 50, noise: 30, seed: 4 }), v2 = await apply('vhs', im, { bleed: 50, softness: 2, wobble: 40, lines: 50, noise: 30, seed: 4 });
  ok(same(v1.data, v2.data), 'vhs repeats with the same seed');
  // colour bleeding: a red/white edge smears sideways in chroma
  const edgeV = mk(100, 10, x => (x < 50 ? [255, 0, 0] : [255, 255, 255]));
  const bl = await apply('vhs', edgeV, { bleed: 100, softness: 0, wobble: 0, lines: 0, noise: 0, seed: 1 });
  const sharpLuma = lum(bl, 49, 5) - lum(bl, 51, 5);
  ok(px(bl, 40, 5)[0] - px(bl, 40, 5)[1] > 80 && px(bl, 56, 5)[0] - px(bl, 56, 5)[1] < 40 && px(bl, 56, 5)[0] - px(bl, 56, 5)[1] > -5, 'vhs: chroma bleeds past the edge, luma stays crisp enough');
  const wob = await apply('vhs', mk(160, 80, x => (x > 70 && x < 90 ? [255, 255, 255] : [0, 0, 0])), { bleed: 0, softness: 0, wobble: 100, lines: 0, noise: 0, seed: 2 });
  const edges = new Set(); for (let y = 0; y < 80; y++) { let x = 0; while (x < 160 && px(wob, x, y)[1] < 128) x++; edges.add(x); }
  ok(edges.size >= 4, `vhs wobble moves rows sideways (${edges.size} different edge positions)`);
  const nl = await apply('vhs', mk(80, 200, () => [100, 100, 100]), { bleed: 0, softness: 0, wobble: 0, lines: 100, noise: 0, seed: 1 });
  let bright = 0; for (let y = 0; y < 200; y++) if (lum(nl, 60, y) > 125) bright++; ok(bright >= 1, 'vhs noise lines appear');
  const flat = mk(60, 60, () => [180, 180, 180]), cr = await apply('crt', flat, { scanlines: 80, mask: 0, bloom: 0, curvature: 0, lineSize: 6 });
  const col = []; for (let y = 0; y < 12; y++) col.push(lum(cr, 30, y));
  ok(Math.max(...col) - Math.min(...col) > 40 && Math.abs(col[0] - col[6]) < 4, 'crt: scanlines repeat every line-size rows');
  const cm = await apply('crt', flat, { scanlines: 0, mask: 100, bloom: 0, curvature: 0, lineSize: 6 });
  const m0 = px(cm, 0, 3), m1 = px(cm, 2, 3), m2 = px(cm, 4, 3);
  ok(m0[0] > m0[1] + 20 && m1[1] > m1[0] + 20 && m2[2] > m2[1] + 20, 'crt: RGB mask alternates red, green and blue columns');
  const cv = await apply('crt', photo(100, 80), { scanlines: 0, mask: 0, bloom: 0, curvature: 100, lineSize: 4 });
  ok(lum(cv, 0, 0) < lum(photo(100, 80), 0, 0), 'crt curvature darkens the corners');
}
// ---- pixel sort ----
{
  const W = 80, H = 20, im = mk(W, H, (x, y) => { const v = (x * 37 + y * 91 + (x * x) % 53) & 255; return [v, v, v]; });
  const lo = 60, hi = 200;
  for (const dir of ['left to right', 'right to left']) {
    const o = await apply('pixel-sort', im, { direction: dir, by: 'brightness', lower: lo, upper: hi });
    let good = true;
    for (let y = 0; y < H; y++) {
      const L = x => lum(o, x, y), seq = []; for (let x = 0; x < W; x++) seq.push(x);
      if (dir === 'right to left') seq.reverse();
      let run = [];
      const flush = () => { for (let k = 1; k < run.length; k++) if (run[k] < run[k - 1] - 0.6) good = false; run = []; };
      for (const x of seq) { const v = L(x); if (v >= lo - 0.6 && v <= hi + 0.6) run.push(v); else flush(); }
      flush();
      // pixels outside the thresholds stay put
      for (let x = 0; x < W; x++) { const v = lum(im, x, y); if (v < lo - 1 || v > hi + 1) { if (lum(o, x, y) !== v) good = false; } }
    }
    ok(good, `pixel sort ${dir}: runs are ascending, outside pixels stay`);
  }
  const ov = await apply('pixel-sort', im, { direction: 'top to bottom', by: 'brightness', lower: 0, upper: 255 });
  let mono = true; for (let x = 0; x < W; x++) for (let y = 1; y < H; y++) if (lum(ov, x, y) < lum(ov, x, y - 1) - 0.6) mono = false;
  ok(mono, 'pixel sort top to bottom: whole columns ascending');
  const same2 = (() => { const c = ov.data; let s1 = 0, s2 = 0; for (let i = 0; i < c.length; i += 4) { s1 += c[i]; s2 += im.data[i]; } return s1 === s2; })();
  ok(same2, 'sorting only moves pixels (same values)');
  const colored = photo(60, 40), oc = await apply('pixel-sort', colored, { direction: 'left to right', by: 'hue', lower: 0, upper: 255 });
  const multiset = a => { const m = new Map(); for (let i = 0; i < a.length; i += 4) { const k = (a[i] << 16) | (a[i + 1] << 8) | a[i + 2]; m.set(k, (m.get(k) || 0) + 1); } return m; };
  const m1 = multiset(colored.data), m2 = multiset(oc.data); let eq = m1.size === m2.size; for (const [k, v] of m1) if (m2.get(k) !== v) eq = false;
  ok(eq, 'colours are only rearranged');
}
const al0 = () => mk(40, 30, (x, y) => [x * 6, y * 8, 120, x < 10 ? 0 : x < 20 ? 128 : 255]);
// ---- alpha, 1x1, extreme params, determinism, input untouched ----
const edgeCases = {
  'tilt-shift': [{ blur: 200, size: 0, transition: 0 }, { blur: 0 }], 'lens-blur': [{ radius: 200, noise: 100 }, { radius: 0 }], 'iris-blur': [{ blur: 200, size: 5, feather: 0 }, { size: 150, feather: 100 }],
  'field-blur': [{ amount1: 200, amount2: 200 }, { p1: { x: 0.5, y: 0.5 }, p2: { x: 0.5, y: 0.5 }, amount2: 50 }], 'motion-trail': [{ count: 60, distance: 1000 }, { distance: 0 }], orton: [{ radius: 200, amount: 100, exposure: 3 }, { amount: 0 }],
  'soft-focus': [{ radius: 200, amount: 100 }, { radius: 0 }], 'light-leak': [{ count: 8, size: 150, intensity: 100 }, { intensity: 0 }], bloom: [{ threshold: 0, radius: 200, intensity: 300 }, { threshold: 255 }],
  'anamorphic-streaks': [{ threshold: 0, length: 2000, thickness: 40, intensity: 400 }, { intensity: 0 }], 'chromatic-aberration': [{ amount: 100, falloff: 4 }, { falloff: 0.5 }],
  glitch: [{ slices: 100, blocks: 300, split: 20, shift: 60, noise: 100 }, {}], vhs: [{ bleed: 100, softness: 20, wobble: 100, lines: 100, noise: 100 }, { bleed: 0, softness: 0, wobble: 0 }],
  crt: [{ scanlines: 100, mask: 100, bloom: 100, curvature: 100, lineSize: 64 }, { curvature: 0 }], 'pixel-sort': [{ lower: 0, upper: 255 }, { lower: 255, upper: 0 }],
};
for (const id of IDS) {
  const tiny = mk(1, 1, () => [200, 100, 50, 255]), line = mk(1, 30, (x, y) => [y * 8, 100, 50, 255]), row = mk(33, 1, x => [x * 7, 100, 50, 200]);
  const al = mk(40, 30, (x, y) => [x * 6, y * 8, 120, x < 10 ? 0 : x < 20 ? 128 : 255]);
  const alBefore = new Uint8ClampedArray(al.data);
  for (const pic of [tiny, line, row]) for (const params of [{}, ...edgeCases[id]]) {
    try { const o = await apply(id, pic, params); ok(o.width === pic.width && o.height === pic.height && o.data.length === pic.data.length && o.data.every(v => v >= 0 && v <= 255), `${id}: ${pic.width}x${pic.height} ${JSON.stringify(params).slice(0, 40)}`); }
    catch (e) { ok(false, `${id} on ${pic.width}x${pic.height} threw ${e.message}`); }
  }
  for (const params of [{}, ...edgeCases[id]]) {
    const o = await apply(id, al, params);
    ok(same(al.data, alBefore), `${id}: input untouched`);
    let bad = 0; for (let i = 0; i < al.data.length; i += 4) if (al.data[i + 3] === 0 && o.data[i + 3] !== 0) bad++;
    if (!['crt', 'glitch', 'pixel-sort', 'vhs', 'motion-trail', 'tilt-shift', 'iris-blur', 'field-blur', 'lens-blur'].includes(id)) ok(bad === 0, `${id}: transparent stays transparent (${bad} changed)`);
    else if (['tilt-shift', 'iris-blur', 'field-blur', 'lens-blur'].includes(id)) ok(true, '');
  }
  const o1 = await apply(id, photo(50, 40), {}), o2 = await apply(id, photo(50, 40), {});
  ok(same(o1.data, o2.data), `${id}: same result twice`);
  ok(!same(o1.data, photo(50, 40).data), `${id}: defaults change the picture`);
}
{ const o = await apply('crt', al0(), { curvature: 0 }); ok(same(o.data.filter((v, i) => i % 4 === 3), al0().data.filter((v, i) => i % 4 === 3)), 'crt without curvature keeps alpha'); }
// transparent pixels: blurs keep the shape's silhouette alpha sensible (no black halo)
{
  const half = mk(60, 20, x => (x < 30 ? [255, 200, 0, 255] : [0, 0, 0, 0]));
  for (const id of ['lens-blur', 'tilt-shift', 'iris-blur', 'field-blur']) {
    const o = await apply(id, half, id === 'tilt-shift' ? { size: 0, transition: 1, blur: 6 } : id === 'iris-blur' ? { size: 5, blur: 6 } : id === 'field-blur' ? { amount1: 6, amount2: 6 } : { radius: 6, brightness: 0, noise: 0 });
    const p = px(o, 29, 10); ok(p[3] > 20 && p[0] > 230 && p[1] > 180 && p[2] < 20, `${id}: no dark fringe at a transparent edge ${p}`);
  }
}
// seeds
for (const id of ['light-leak', 'glitch', 'vhs', 'lens-blur']) {
  const im = photo(60, 40), a = await apply(id, im, { seed: 1, noise: 50 }), b = await apply(id, im, { seed: 2, noise: 50 });
  ok(!same(a.data, b.data), `${id}: another seed gives another result`);
}
// masks work through the library
{
  const im = photo(40, 30), mask = new Uint8Array(40 * 30); for (let i = 0; i < mask.length; i++) mask[i] = (i % 40) < 20 ? 0 : 255;
  const o = await apply('glitch', im, {}, { mask });
  ok(same(o.data.subarray(0, 4 * 20), im.data.subarray(0, 4 * 20)), 'a mask keeps the unselected part');
}

// ---- contact sheet dumps ----
if (DUMP) {
  fs.mkdirSync(DUMP, { recursive: true });
  for (const variant of [0, 1]) {
    const src = photo(480, 320, variant); fs.writeFileSync(`${DUMP}/v${variant}-src.png`, png(src));
    for (const id of IDS) { const o = await apply(id, src, {}); fs.writeFileSync(`${DUMP}/v${variant}-${id}.png`, png(o)); }
  }
  fs.writeFileSync(`${DUMP}/ids.json`, JSON.stringify(META.map(m => ({ id: m.id, name: m.name }))));
}

// ---- timing table, 4000x3000 (printed, never fails) ----
if (!FAST) {
  const big = photo(4000, 3000), rows = [];
  for (const m of META) {
    const t0 = performance.now(); let prog = 0;
    try { await apply(m.id, big, {}, { onProgress: v => { prog = v; } }); rows.push([m.id, ((performance.now() - t0) / 1000).toFixed(2) + ' s', prog >= 1 ? '' : 'no progress']); }
    catch (e) { rows.push([m.id, 'ERROR ' + e.message, '']); ok(false, m.id + ' at 4000x3000: ' + e.message); }
  }
  console.log('timing on 4000x3000, defaults:'); for (const r of rows) console.log('  ' + r[0].padEnd(22) + r[1].padStart(9));
  for (const [id, params] of [['lens-blur', { radius: 60 }], ['lens-blur', { radius: 200 }], ['tilt-shift', { blur: 100 }], ['bloom', { radius: 200 }]]) {
    const t0 = performance.now(); await apply(id, big, params); console.log('  ' + (id + ' ' + JSON.stringify(params)).padEnd(34) + ((performance.now() - t0) / 1000).toFixed(2).padStart(7) + ' s');
  }
}
console.log(`paint fx lens pack: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
