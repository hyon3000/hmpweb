// Colour quantizers: median cut and a k-means polish, working on a histogram of the picture's colours (so cost does not grow with picture size).
import { check } from './util.mjs?v=f3f2b050';

// Histogram of up to ~maxSamples opaque pixels: { cols: Uint8Array(3n), counts: Float64Array(n) }.
export function histogram(data, w, h, { maxSamples = 600000, alphaMin = 128 } = {}, opts) {
  const n = w * h, step = Math.max(1, Math.floor(n / maxSamples)), keys = new Uint32Array(Math.ceil(n / step)); let m = 0;
  for (let p = 0; p < n; p += step) {
    if ((p & 0x3ffff) === 0) check(opts);
    const i = p * 4; if (data[i + 3] < alphaMin) continue;
    keys[m++] = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
  }
  const ks = keys.subarray(0, m).sort(), cols = [], counts = [];
  for (let i = 0; i < m;) { let j = i; while (j < m && ks[j] === ks[i]) j++; cols.push((ks[i] >> 16) & 255, (ks[i] >> 8) & 255, ks[i] & 255); counts.push(j - i); i = j; }
  return { cols: Uint8Array.from(cols), counts: Float64Array.from(counts) };
}
function boxStats(H, idx) {
  const mn = [255, 255, 255], mx = [0, 0, 0]; let tot = 0, sr = 0, sg = 0, sb = 0;
  for (const i of idx) { const c = H.counts[i]; tot += c; for (let k = 0; k < 3; k++) { const v = H.cols[i * 3 + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; } sr += H.cols[i * 3] * c; sg += H.cols[i * 3 + 1] * c; sb += H.cols[i * 3 + 2] * c; }
  const mean = [sr / tot, sg / tot, sb / tot]; let sse = 0;
  for (const i of idx) { const c = H.counts[i]; for (let k = 0; k < 3; k++) { const d = H.cols[i * 3 + k] - mean[k]; sse += c * d * d; } }
  return { idx, tot, mn, mx, mean, sse, canSplit: idx.length > 1 };
}
export function medianCut(H, k, opts) {
  const n = H.counts.length; if (!n) return [];
  const all = new Int32Array(n); for (let i = 0; i < n; i++) all[i] = i;
  const boxes = [boxStats(H, all)];
  while (boxes.length < k) {
    check(opts);
    let bi = -1, best = 0;
    for (let b = 0; b < boxes.length; b++) if (boxes[b].canSplit && boxes[b].sse > best) { best = boxes[b].sse; bi = b; }
    if (bi < 0) break;
    const B = boxes[bi]; let ch = 0, rg = -1;
    for (let c = 0; c < 3; c++) if (B.mx[c] - B.mn[c] > rg) { rg = B.mx[c] - B.mn[c]; ch = c; }
    const sorted = Array.from(B.idx).sort((a, b) => H.cols[a * 3 + ch] - H.cols[b * 3 + ch]);
    let acc = 0, cut = 0; const half = B.tot / 2;
    for (let i = 0; i < sorted.length - 1; i++) { acc += H.counts[sorted[i]]; cut = i + 1; if (acc >= half) break; }
    const a = boxStats(H, Int32Array.from(sorted.slice(0, cut))), b = boxStats(H, Int32Array.from(sorted.slice(cut)));
    boxes.splice(bi, 1, a, b);
  }
  // a flat-colour picture wants the colour itself, not the average of it and its anti-aliased edge: when one colour is most of a box, use it
  return boxes.map(b => {
    let top = -1, tc = 0; for (const i of b.idx) if (H.counts[i] > tc) { tc = H.counts[i]; top = i; }
    return top >= 0 && tc >= b.tot * 0.5 ? [H.cols[top * 3], H.cols[top * 3 + 1], H.cols[top * 3 + 2]] : b.mean.slice();
  });
}
// Lloyd iterations on the histogram; returns the refined palette (same length unless a colour ends up with no pixels).
export function kmeans(H, pal, iters = 12, opts) {
  const n = H.counts.length, K = pal.length; pal = pal.map(p => p.slice());
  for (let it = 0; it < iters; it++) {
    check(opts);
    const sum = Array.from({ length: K }, () => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const r = H.cols[i * 3], g = H.cols[i * 3 + 1], b = H.cols[i * 3 + 2]; let bj = 0, bd = Infinity;
      for (let j = 0; j < K; j++) { const dr = r - pal[j][0], dg = g - pal[j][1], db = b - pal[j][2], d = dr * dr + dg * dg + db * db; if (d < bd) { bd = d; bj = j; } }
      const c = H.counts[i], s = sum[bj]; s[0] += r * c; s[1] += g * c; s[2] += b * c; s[3] += c;
    }
    let moved = 0;
    for (let j = 0; j < K; j++) if (sum[j][3] > 0) { for (let c = 0; c < 3; c++) { const v = sum[j][c] / sum[j][3]; moved += Math.abs(v - pal[j][c]); pal[j][c] = v; } }
    if (moved < 0.01) break;
  }
  return pal;
}
export const hex = rgb => '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
// A palette of at most k colours for a picture (used by the colour separator and the animated GIF writer).
export function quantize(data, w, h, k, method = 'median-cut', opts) {
  const H = histogram(data, w, h, {}, opts); if (!H.counts.length) return [];
  let pal = medianCut(H, k, opts);
  if (method === 'k-means') pal = kmeans(H, pal, 12, opts);
  return pal;
}
