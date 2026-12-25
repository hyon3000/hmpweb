// Colour quantiser of the geometry pack, kept once: median cut, ready-made palettes, nearest-colour lookup and the dithering engine
// (Floyd-Steinberg, Atkinson, Bayer 2/4/8, blue noise). Used by Pixel art and Dithering (and anyone else in the pack).
import { rng, check, luma, clamp } from './core.mjs?v=7a922d3f';

// ---- median cut: n colours that stand for the opaque pixels of an RGBA array ----
export function medianCut(data, n, opts) {
  n = Math.max(1, Math.min(256, Math.round(n)));
  const cnt = new Float64Array(32768), sr = new Float64Array(32768), sg = new Float64Array(32768), sb = new Float64Array(32768);
  const np = data.length >> 2, step = Math.max(1, Math.floor(np / 300000));
  for (let p = 0; p < np; p += step) {
    const i = p * 4;
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2], k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    cnt[k]++; sr[k] += r; sg[k] += g; sb[k] += b;
  }
  const used = []; for (let k = 0; k < 32768; k++) if (cnt[k] > 0) used.push(k);
  if (!used.length) return [[0, 0, 0]];
  const total = idx => { let t = 0; for (const k of idx) t += cnt[k]; return t; };
  const boxes = [{ idx: used, count: total(used) }];
  const W = [0.6, 1, 0.45];                                   // the eye sees green changes best
  while (boxes.length < n) {
    check(opts);
    let bi = -1, best = -1;
    for (let b = 0; b < boxes.length; b++) if (boxes[b].idx.length > 1 && boxes[b].count > best) { best = boxes[b].count; bi = b; }
    if (bi < 0) break;
    const box = boxes[bi], lo = [31, 31, 31], hi = [0, 0, 0];
    for (const k of box.idx) { const c = [k >> 10, (k >> 5) & 31, k & 31]; for (let q = 0; q < 3; q++) { if (c[q] < lo[q]) lo[q] = c[q]; if (c[q] > hi[q]) hi[q] = c[q]; } }
    let ax = 0; for (let q = 1; q < 3; q++) if ((hi[q] - lo[q]) * W[q] > (hi[ax] - lo[ax]) * W[ax]) ax = q;
    const sh = [10, 5, 0][ax], key = k => (k >> sh) & 31;
    const sorted = box.idx.slice().sort((a, b) => key(a) - key(b) || a - b);
    let acc = 0, cut = 1;
    for (let j = 0; j < sorted.length - 1; j++) { acc += cnt[sorted[j]]; cut = j + 1; if (acc * 2 >= box.count) break; }
    const A = sorted.slice(0, cut), B = sorted.slice(cut);
    boxes[bi] = { idx: A, count: total(A) }; boxes.push({ idx: B, count: total(B) });
  }
  const pal = boxes.map(b => { let c = 0, r = 0, g = 0, bl = 0; for (const k of b.idx) { c += cnt[k]; r += sr[k]; g += sg[k]; bl += sb[k]; } return [Math.round(r / c), Math.round(g / c), Math.round(bl / c)]; });
  return pal.sort((a, b) => luma(a[0], a[1], a[2]) - luma(b[0], b[1], b[2]));
}

// ---- palettes ----
const EGA = [[0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170], [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170], [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255], [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255]];
export const PALETTE_NAMES = ['black and white', '4 greys', '8 colours', '16 colours', 'web-safe', 'from picture'];
// -> { colors:[[r,g,b]..], grey:boolean (all greys: dither on brightness), spread:number (size of the steps between colours, for ordered dithering) }
export function makePalette(name, img, count = 8, opts) {
  const mk = (colors, spread) => ({ colors, grey: colors.every(c => c[0] === c[1] && c[1] === c[2]), spread });
  switch (name) {
    case 'black and white': return mk([[0, 0, 0], [255, 255, 255]], 255);
    case '4 greys': return mk([0, 85, 170, 255].map(v => [v, v, v]), 85);
    case '8 colours': return mk([0, 1, 2, 3, 4, 5, 6, 7].map(i => [(i & 1) * 255, ((i >> 1) & 1) * 255, ((i >> 2) & 1) * 255]), 255);
    case '16 colours': return mk(EGA.map(c => c.slice()), 100);
    case 'web-safe': { const c = []; for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) c.push([r * 51, g * 51, b * 51]); return mk(c, 51); }
    default: { const n = clamp(Math.round(count) || 8, 2, 256), c = medianCut(img.data, n, opts); return mk(c, 255 / Math.cbrt(Math.max(2, c.length))); }
  }
}

// nearest palette colour, remembered per 6-bit-per-channel cell: nn(r, g, b) -> index
export function makeNearest(colors) {
  const cache = new Int16Array(262144).fill(-1), n = colors.length;
  const pr = new Float32Array(n), pg = new Float32Array(n), pb = new Float32Array(n);
  colors.forEach((c, i) => { pr[i] = c[0]; pg[i] = c[1]; pb[i] = c[2]; });
  return (r, g, b) => {
    const k = ((r & 252) << 10) | ((g & 252) << 4) | (b >> 2);
    let v = cache[k];
    if (v >= 0) return v;
    const R = (r & 252) + 1.5, G = (g & 252) + 1.5, B = (b & 252) + 1.5;
    let best = 1e18; v = 0;
    for (let i = 0; i < n; i++) { const dr = R - pr[i], dg = G - pg[i], db = B - pb[i], e = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (e < best) { best = e; v = i; } }
    cache[k] = v; return v;
  };
}

// ---- threshold maps ----
export function bayerMatrix(n) {                            // n = 2, 4, 8 ...; values (k + .5) / n^2
  let m = [[0]];
  for (let s = 1; s < n; s *= 2) {
    const t = Array.from({ length: s * 2 }, () => new Array(s * 2));
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const v = m[y][x] * 4; t[y][x] = v; t[y][x + s] = v + 2; t[y + s][x] = v + 3; t[y + s][x + s] = v + 1; }
    m = t;
  }
  const out = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[y * n + x] = (m[y][x] + 0.5) / (n * n);
  return out;
}
let blueCache = null;
export const BLUE_SIZE = 64;
// blue noise tile 64 x 64 by void-and-cluster; values 0..1, every value once. Always the same tile.
export function blueNoise() {
  if (blueCache) return blueCache;
  const S = BLUE_SIZE, n = S * S, R = 6, kern = [], sigma = 1.9;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) kern.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))]);
  const bin = new Uint8Array(n), en = new Float32Array(n);
  const put = (i, s) => { const x = i % S, y = (i / S) | 0; for (const [dx, dy, k] of kern) en[((y + dy + S) % S) * S + ((x + dx + S) % S)] += s * k; };
  const tight = () => { let b = -1, v = -1; for (let i = 0; i < n; i++) if (bin[i] && en[i] > v) { v = en[i]; b = i; } return b; };
  const void_ = () => { let b = -1, v = 1e30; for (let i = 0; i < n; i++) if (!bin[i] && en[i] < v) { v = en[i]; b = i; } return b; };
  const r = rng(20261225), ones = Math.round(n * 0.1);
  for (let c = 0; c < ones;) { const i = Math.floor(r() * n); if (!bin[i]) { bin[i] = 1; put(i, 1); c++; } }
  for (let it = 0; it < 4000; it++) {                          // spread the first dots evenly
    const t = tight(); bin[t] = 0; put(t, -1);
    const v = void_(); if (v === t) { bin[t] = 1; put(t, 1); break; }
    bin[v] = 1; put(v, 1);
  }
  const start = bin.slice(), rank = new Float32Array(n);
  for (let c = ones - 1; c >= 0; c--) { const t = tight(); bin[t] = 0; put(t, -1); rank[t] = c; }
  bin.set(start); en.fill(0); for (let i = 0; i < n; i++) if (bin[i]) put(i, 1);
  for (let c = ones; c < n; c++) { const v = void_(); bin[v] = 1; put(v, 1); rank[v] = c; }
  blueCache = new Float32Array(n); for (let i = 0; i < n; i++) blueCache[i] = (rank[i] + 0.5) / n;
  return blueCache;
}

// ---- the dithering engine ----
export const METHODS = ['none', 'floyd-steinberg', 'atkinson', 'bayer 2x2', 'bayer 4x4', 'bayer 8x8', 'blue noise'];
const DIFFUSE = {
  'floyd-steinberg': { div: 16, taps: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]], snake: true },
  atkinson: { div: 8, taps: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]], snake: false },
};
// Redraw an RGBA array with the palette's colours only (alpha kept). Returns a new Uint8ClampedArray.
export function ditherPixels(data, w, h, pal, method, opts) {
  const out = new Uint8ClampedArray(data), cols = pal.colors, nn = makeNearest(cols), grey = pal.grey, dif = DIFFUSE[method];
  if (dif) {
    const nch = grey ? 1 : 3, rowLen = (w + 4) * nch, rows = [new Float32Array(rowLen), new Float32Array(rowLen), new Float32Array(rowLen)];
    for (let y = 0; y < h; y++) {
      if ((y & 63) === 0) check(opts);
      const cur = rows[y % 3], dir = dif.snake && (y & 1) ? -1 : 1;
      for (let s = 0; s < w; s++) {
        const x = dir > 0 ? s : w - 1 - s, i = (y * w + x) * 4;
        if (data[i + 3] === 0) continue;
        const o = (x + 2) * nch;
        let r, g, b;
        if (grey) { r = g = b = clamp(luma(data[i], data[i + 1], data[i + 2]) + cur[o], 0, 255); }
        else { r = clamp(data[i] + cur[o], 0, 255); g = clamp(data[i + 1] + cur[o + 1], 0, 255); b = clamp(data[i + 2] + cur[o + 2], 0, 255); }
        const c = cols[nn(r, g, b)];
        out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2];
        const e0 = r - c[0], e1 = g - c[1], e2 = b - c[2];
        for (const [dx, dy, wt] of dif.taps) {
          const t = rows[(y + dy) % 3], q = (x + 2 + dx * dir) * nch, k = wt / dif.div;
          t[q] += e0 * k; if (!grey) { t[q + 1] += e1 * k; t[q + 2] += e2 * k; }
        }
      }
      cur.fill(0);                                             // this row is done; it becomes the row three below
    }
    return out;
  }
  let tile = null, tw = 1;
  if (method === 'bayer 2x2') { tile = bayerMatrix(2); tw = 2; }
  else if (method === 'bayer 4x4') { tile = bayerMatrix(4); tw = 4; }
  else if (method === 'bayer 8x8') { tile = bayerMatrix(8); tw = 8; }
  else if (method === 'blue noise') { tile = blueNoise(); tw = BLUE_SIZE; }
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      let r = data[i], g = data[i + 1], b = data[i + 2];
      if (grey) r = g = b = luma(r, g, b);
      if (tile) { const t = (tile[(y % tw) * tw + (x % tw)] - 0.5) * pal.spread; r = clamp(r + t, 0, 255); g = clamp(g + t, 0, 255); b = clamp(b + t, 0, 255); }
      const c = cols[nn(r, g, b)];
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2];
    }
  }
  return out;
}
