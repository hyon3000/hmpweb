// Paint: the Quick selection brush (Photoshop) without the page. Painting over part of something grows the selection over
// the similar area around it, stopping at edges: a graph cut (layers/maxflow.mjs) on a smaller copy of the picture, with
// colour models from the brushed pixels and from the rest (nearest of a few k-means colours, as in Lazy Snapping, Li et
// al. 2004), neighbour links that are cheap to cut across colour edges, and only what is connected to the stroke kept.
// The result is scaled back up and, with Auto-enhance, its edge is refined with a guided filter (layers/subject.mjs).
// Alt (subtract) works the other way round: the brushed area and what is like it next to it leave the selection.
import { minCut } from '../../layers/maxflow.mjs?v=0';
import { resizeArea } from '../../layers/util.mjs?v=0';
import { upsampleMask } from '../../layers/subject.mjs?v=0';

export const PREVIEW_PX = 90000, FINAL_PX = 250000;
const KAPPA = 60, GAMMA = 50;

// A smaller copy of the picture for the cut: colours over middle grey and the neighbour weights (E, S, SE, SW)
export function prepare(img, maxPx = FINAL_PX) {
  const { width: W, height: H } = img, f = Math.min(1, Math.sqrt(maxPx / (W * H)));
  const sw = Math.max(2, Math.round(W * f)), sh = Math.max(2, Math.round(H * f));
  const small = f < 1 ? resizeArea(img, sw, sh) : img, n = sw * sh, d = small.data, rgb = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) { const a = d[p * 4 + 3] / 255, g = 128 * (1 - a); rgb[p * 3] = d[p * 4] * a + g; rgb[p * 3 + 1] = d[p * 4 + 1] * a + g; rgb[p * 3 + 2] = d[p * 4 + 2] * a + g; }
  const D = [[1, 0], [0, 1], [1, 1], [-1, 1]], d2 = (p, q) => (rgb[p * 3] - rgb[q * 3]) ** 2 + (rgb[p * 3 + 1] - rgb[q * 3 + 1]) ** 2 + (rgb[p * 3 + 2] - rgb[q * 3 + 2]) ** 2;
  let sum = 0, cnt = 0;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const p = y * sw + x; if (x + 1 < sw) { sum += d2(p, p + 1); cnt++; } if (y + 1 < sh) { sum += d2(p, p + sw); cnt++; } }
  const beta = 1 / (2 * (sum / Math.max(1, cnt)) + 1e-6), wf = new Float32Array(n * 4);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const p = y * sw + x;
    for (let j = 0; j < 4; j++) { const nx = x + D[j][0], ny = y + D[j][1]; if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue; wf[p * 4 + j] = GAMMA * Math.exp(-beta * d2(p, ny * sw + nx)) / (j >= 2 ? Math.SQRT2 : 1); }
  }
  return { W, H, sw, sh, f: sw / W, fy: sh / H, rgb, wf };
}
// The full-size selection (0..255) on the level's grid (area average)
export function shrinkSelection(lv, sel) {
  const out = new Uint8Array(lv.sw * lv.sh);
  if (!sel) return out;
  const img = { width: lv.W, height: lv.H, data: new Uint8ClampedArray(lv.W * lv.H * 4) };
  for (let k = 0; k < sel.length; k++) img.data[k * 4 + 3] = sel[k];
  const s = lv.sw === lv.W && lv.sh === lv.H ? img : resizeArea(img, lv.sw, lv.sh);
  for (let k = 0; k < out.length; k++) out[k] = s.data[k * 4 + 3];
  return out;
}
// Brush strokes [{ points: [[x, y], ...] (picture px), r (picture px) }] as seed pixels on the level's grid
export function strokeSeeds(lv, strokes) {
  const { sw, sh, f, fy } = lv, m = new Uint8Array(sw * sh);
  for (const s of strokes || []) {
    const r = Math.max(0.75, s.r * f), pts = s.points.map(([x, y]) => [x * f - 0.5, y * fy - 0.5]);
    const cap = (a, b) => {
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)), x1 = Math.min(sw - 1, Math.ceil(Math.max(a[0], b[0]) + r)), y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)), y1 = Math.min(sh - 1, Math.ceil(Math.max(a[1], b[1]) + r));
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0; if ((a[0] + t * dx - x) ** 2 + (a[1] + t * dy - y) ** 2 <= r * r) m[y * sw + x] = 1; }
    };
    if (pts.length === 1) cap(pts[0], pts[0]);
    for (let i = 1; i < pts.length; i++) cap(pts[i - 1], pts[i]);
  }
  return m;
}
// k-means colour centres of the pixels ids (a deterministic k-means++ start)
function kmeans(rgb, ids, K, iters = 6) {
  const n = ids.length; if (!n) return new Float32Array(0);
  K = Math.min(K, n);
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  const C = new Float32Array(K * 3), d = new Float32Array(n).fill(Infinity), lab = new Uint8Array(n);
  const set = (k, p) => { C[k * 3] = rgb[p * 3]; C[k * 3 + 1] = rgb[p * 3 + 1]; C[k * 3 + 2] = rgb[p * 3 + 2]; };
  set(0, ids[Math.floor(rnd() * n)]);
  for (let k = 1; k < K; k++) {
    let tot = 0;
    for (let i = 0; i < n; i++) { const p = ids[i], e = (rgb[p * 3] - C[(k - 1) * 3]) ** 2 + (rgb[p * 3 + 1] - C[(k - 1) * 3 + 1]) ** 2 + (rgb[p * 3 + 2] - C[(k - 1) * 3 + 2]) ** 2; if (e < d[i]) d[i] = e; tot += d[i]; }
    let r = rnd() * tot, i = 0; for (; i < n - 1; i++) { r -= d[i]; if (r <= 0) break; }
    set(k, ids[i]);
  }
  const S = new Float64Array(K * 4);
  for (let it = 0; it < iters; it++) {
    S.fill(0);
    for (let i = 0; i < n; i++) {
      const p = ids[i], r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
      let bk = 0, be = Infinity; for (let k = 0; k < K; k++) { const e = (r - C[k * 3]) ** 2 + (g - C[k * 3 + 1]) ** 2 + (b - C[k * 3 + 2]) ** 2; if (e < be) { be = e; bk = k; } }
      lab[i] = bk; S[bk * 4] += r; S[bk * 4 + 1] += g; S[bk * 4 + 2] += b; S[bk * 4 + 3]++;
    }
    for (let k = 0; k < K; k++) if (S[k * 4 + 3]) { C[k * 3] = S[k * 4] / S[k * 4 + 3]; C[k * 3 + 1] = S[k * 4 + 1] / S[k * 4 + 3]; C[k * 3 + 2] = S[k * 4 + 2] / S[k * 4 + 3]; }
  }
  return C;
}
const nearest = (C, r, g, b) => { let be = Infinity; for (let k = 0; k < C.length; k += 3) { const e = (r - C[k]) ** 2 + (g - C[k + 1]) ** 2 + (b - C[k + 2]) ** 2; if (e < be) be = e; } return Math.sqrt(be); };
// up to max pixel indices where pred(p) holds, spread over the picture
function sample(n, pred, max) {
  let c = 0; for (let p = 0; p < n; p++) if (pred(p)) c++;
  const step = Math.max(1, c / max), out = []; let acc = 0, k = 0;
  for (let p = 0; p < n; p++) if (pred(p)) { if (k++ >= acc) { out.push(p); acc += step; } }
  return Int32Array.from(out);
}
// pixels within r of a set pixel (a square, cheap)
function dilate(m, sw, sh, r) {
  if (r <= 0) return m.slice();
  const t = new Uint8Array(m.length), out = new Uint8Array(m.length);
  for (let y = 0; y < sh; y++) { let last = -1e9; for (let x = 0; x < sw; x++) { if (m[y * sw + x]) last = x; if (x - last <= r) t[y * sw + x] = 1; } last = 1e9; for (let x = sw - 1; x >= 0; x--) { if (m[y * sw + x]) last = x; if (last - x <= r) t[y * sw + x] = 1; } }
  for (let x = 0; x < sw; x++) { let last = -1e9; for (let y = 0; y < sh; y++) { if (t[y * sw + x]) last = y; if (y - last <= r) out[y * sw + x] = 1; } last = 1e9; for (let y = sh - 1; y >= 0; y--) { if (t[y * sw + x]) last = y; if (last - y <= r) out[y * sw + x] = 1; } }
  return out;
}
// the pixels of region (1) connected (8 neighbours) to a seed pixel
function connected(region, seeds, sw, sh) {
  const out = new Uint8Array(region.length), q = new Int32Array(region.length); let qh = 0, qt = 0;
  for (let p = 0; p < region.length; p++) if (seeds[p] && region[p]) { out[p] = 1; q[qt++] = p; }
  while (qh < qt) {
    const p = q[qh++], x = p % sw, y = (p - x) / sw;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
      const r = ny * sw + nx; if (region[r] && !out[r]) { out[r] = 1; q[qt++] = r; }
    }
  }
  return out;
}
// One brush stroke on a level: { sel: Uint8Array 0/1 (the new selection), change: Uint8Array 0/1 (what was added or taken) }
export function segmentLevel(lv, { strokes, mode = 'add', selLow = null, iterations = 2, signal = null } = {}) {
  const { sw, sh, rgb, wf } = lv, n = sw * sh, sub = mode === 'subtract';
  const seeds = strokeSeeds(lv, strokes), old = new Uint8Array(n);
  if (selLow) for (let p = 0; p < n; p++) old[p] = selLow[p] >= 128 ? 1 : 0;
  const rMax = Math.max(1, ...(strokes || []).map(s => s.r * lv.f));
  const near = dilate(seeds, sw, sh, Math.round(2 * rMax + 2));
  // what the brushed pixels are like (A), and what the other side is like (B)
  let aIds = sample(n, p => seeds[p], 4000);
  let bIds = sub ? sample(n, p => old[p] && !near[p], 6000) : sample(n, p => !old[p] && !near[p], 6000);
  if (!aIds.length) return { sel: old, change: new Uint8Array(n) };
  if (bIds.length < 20) bIds = sub ? sample(n, p => old[p] && !seeds[p], 6000) : sample(n, p => !old[p] && !seeds[p], 6000);
  if (bIds.length < 5) { // nothing to tell it from: just the brushed pixels
    const sel = new Uint8Array(n), change = new Uint8Array(n);
    for (let p = 0; p < n; p++) { sel[p] = sub ? (old[p] && !seeds[p] ? 1 : 0) : (old[p] || seeds[p] ? 1 : 0); change[p] = sel[p] !== old[p] ? 1 : 0; }
    return { sel, change };
  }
  let A = kmeans(rgb, aIds, 8), B = kmeans(rgb, bIds, 12);
  const src = new Float64Array(n), snk = new Float64Array(n), INF = 1e9;
  let grown = null;
  for (let it = 0; it < iterations; it++) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    // the source side is "like the stroke": added (add) or taken away (subtract). src: the cost of not being on it, snk:
    // the cost of being on it. Brushed pixels are on it for sure; so are the old selection (add: it stays) and the
    // unselected pixels (subtract: they stay unselected), so cutting along the old edge costs nothing extra.
    for (let p = 0; p < n; p++) {
      if (seeds[p] || (sub ? !old[p] : old[p])) { src[p] = INF; snk[p] = 0; continue; }
      const r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2], da = nearest(A, r, g, b), db = nearest(B, r, g, b), s = da + db + 1e-6;
      src[p] = KAPPA * db / s; snk[p] = KAPPA * da / s;
    }
    const seg = minCut(sw, sh, src, snk, wf, { signal });
    // only what is joined to the stroke through changed pixels counts (not through the old selection or the outside)
    const region = new Uint8Array(n); for (let p = 0; p < n; p++) region[p] = seeds[p] || (seg[p] === 1 && (sub ? old[p] : !old[p])) ? 1 : 0;
    grown = connected(region, seeds, sw, sh);
    if (it + 1 < iterations) { // learn the colours again from the result
      const a2 = sample(n, p => grown[p] && !(sub ? !old[p] : old[p]), 4000), b2 = sample(n, p => !grown[p] && (sub ? old[p] : !old[p]), 6000);
      if (a2.length >= 20) A = kmeans(rgb, a2, 8);
      if (b2.length >= 20) B = kmeans(rgb, b2, 12);
    }
  }
  const sel = new Uint8Array(n), change = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    sel[p] = sub ? (old[p] && !grown[p] ? 1 : 0) : (old[p] || grown[p] ? 1 : 0);
    change[p] = sel[p] !== old[p] ? 1 : 0;
  }
  return { sel, change };
}
// The new full-size selection (0..255): the old one keeps its exact edge except near what changed
export function finalMask(img, lv, res, selFull, mode = 'add', refine = true, opts) {
  const { W, H, sw, sh, rgb } = lv, n = W * H, out = new Uint8Array(n);
  const up = upsampleMask(img, res.sel, sw, sh, refine ? 1 : 0, rgb, opts);
  const nearBin = dilate(res.change, sw, sh, 1), nearUp = upsampleMask(img, nearBin, sw, sh, 0, rgb, opts); // where the change is (hard, a little wider)
  const old = selFull;
  for (let p = 0; p < n; p++) {
    const o = old ? old[p] : 0;
    if (!nearUp[p]) { out[p] = o; continue; }
    out[p] = mode === 'subtract' ? Math.min(o, up[p]) : Math.max(o, up[p]);
  }
  return out;
}
// Everything at once (tests, and the page when no worker can start): { mask: Uint8Array W x H, low: { sel, change, sw, sh } }
export function quickSelect(img, { strokes, mode = 'add', sel = null, refine = true, preview = false } = {}) {
  const lv = prepare(img, preview ? PREVIEW_PX : FINAL_PX);
  const res = segmentLevel(lv, { strokes, mode, selLow: shrinkSelection(lv, sel), iterations: preview ? 1 : 2 });
  return { mask: preview ? null : finalMask(img, lv, res, sel, mode, refine), low: { ...res, sw: lv.sw, sh: lv.sh } };
}
