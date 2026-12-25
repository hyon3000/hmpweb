// Combining several photos of one scene into one picture. The photos must be the same size (use align() first for hand-held shots).
//   focusStack      each part comes from the photo where it is sharpest (macro / focus bracketing)
//   exposureFusion  an HDR-like merge of dark / normal / bright shots, with no tone-mapping step (Mertens, Kautz & Van Reeth)
//   stackMedian / stackMean   remove people walking through, or noise, from a series
// Focus stacking and fusion blend through Laplacian pyramids, so there are no visible seams. Work is done one photo at a time to keep memory low.
import { check, checkImg, fail, progress } from './util.mjs?v=f3f2b050';
import { levelsFor, laplacianPyramid, gaussPyramid, collapse } from './pyramid.mjs?v=5f707777';
import { gaussBuf } from '../fx/core.mjs?v=7a922d3f';

function checkSet(layers, min = 2, what = 'photos') {
  if (!Array.isArray(layers) || layers.length < min) throw fail(`Choose at least ${min} ${what} to combine.`, 'few-layers');
  for (const l of layers) checkImg(l);
  const w = layers[0].width, h = layers[0].height;
  for (const l of layers) if (l.width !== w || l.height !== h) throw fail('These pictures are not the same size. Resize or crop them to match (or use Align first), then try again.', 'size-mismatch');
  return { w, h, n: w * h };
}
function rgbFloat(l, n) { const d = l.data, f = new Float32Array(n * 3); for (let p = 0; p < n; p++) { f[p * 3] = d[p * 4]; f[p * 3 + 1] = d[p * 4 + 1]; f[p * 3 + 2] = d[p * 4 + 2]; } return f; }
function lumaOf(l, n) { const d = l.data, g = new Float32Array(n); for (let p = 0; p < n; p++) g[p] = 0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2]; return g; }
function absLaplacian(g, w, h) {
  const o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const y0 = y > 0 ? y - 1 : y, y1 = y < h - 1 ? y + 1 : y; for (let x = 0; x < w; x++) { const x0 = x > 0 ? x - 1 : x, x1 = x < w - 1 ? x + 1 : x; o[y * w + x] = Math.abs(g[y * w + x0] + g[y * w + x1] + g[y0 * w + x] + g[y1 * w + x] - 4 * g[y * w + x]); } }
  return o;
}
function finish(acc, w, h, n, alphaAny) {
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < n; p++) { out[p * 4] = acc[p * 3]; out[p * 4 + 1] = acc[p * 3 + 1]; out[p * 4 + 2] = acc[p * 3 + 2]; out[p * 4 + 3] = alphaAny[p]; }
  return { width: w, height: h, data: out };
}
const alphaMax = (layers, n) => { const a = new Uint8Array(n); for (const l of layers) for (let p = 0; p < n; p++) { const v = l.data[p * 4 + 3]; if (v > a[p]) a[p] = v; } return a; };

// Blend float RGB photos through a Laplacian pyramid. weightOf(i) -> Float32Array(n) weights of photo i (any scale, normalised by the sum).
function pyramidBlend(layers, w, h, n, weightOf, opts, lo = 0, hi = 1) {
  const levels = levelsFor(w, h), accL = [], accW = [];
  layers.forEach((l, i) => {
    check(opts); progress(opts, lo + (hi - lo) * i / layers.length);
    const wt = weightOf(i), Lp = laplacianPyramid(rgbFloat(l, n), w, h, 3, levels, opts), Wp = gaussPyramid(wt, w, h, 1, levels, opts);
    for (let k = 0; k < levels; k++) {
      const a = Lp[k].buf, ww = Wp[k].buf, m = ww.length;
      if (!accL[k]) { accL[k] = { buf: new Float32Array(m * 3), w: Lp[k].w, h: Lp[k].h }; accW[k] = new Float32Array(m); }
      const A = accL[k].buf, S = accW[k];
      for (let p = 0; p < m; p++) { const v = ww[p]; if (v === 0) continue; A[p * 3] += a[p * 3] * v; A[p * 3 + 1] += a[p * 3 + 1] * v; A[p * 3 + 2] += a[p * 3 + 2] * v; S[p] += v; }
    }
  });
  for (let k = 0; k < levels; k++) { const A = accL[k].buf, S = accW[k]; for (let p = 0; p < S.length; p++) { const s = S[p] > 1e-9 ? 1 / S[p] : 0; A[p * 3] *= s; A[p * 3 + 1] *= s; A[p * 3 + 2] *= s; } }
  return collapse(accL, 3, opts);
}

export function focusStack(layers, o = {}, opts = o) {
  const { w, h, n } = checkSet(layers, 2);
  if (layers.length > 250) throw fail('That is too many photos to stack at once (the limit is 250).', 'too-many');
  const radius = Math.max(1, o.radius === undefined ? 4 : +o.radius), smooth = Math.max(0, o.smoothness === undefined ? 3 : +o.smoothness);
  const best = new Float32Array(n).fill(-1), idx = new Uint8Array(n);
  layers.forEach((l, i) => {
    check(opts); progress(opts, 0.3 * i / layers.length);
    const g = gaussBuf(lumaOf(l, n), w, h, 1, 0.7, 0.7, opts), e = gaussBuf(absLaplacian(g, w, h), w, h, 1, radius, radius, opts);
    for (let p = 0; p < n; p++) { const v = l.data[p * 4 + 3] > 0 ? e[p] : -0.5; if (v > best[p]) { best[p] = v; idx[p] = i; } }
  });
  const out = pyramidBlend(layers, w, h, n, i => { const m = new Float32Array(n); for (let p = 0; p < n; p++) m[p] = idx[p] === i ? 1 : 0; return smooth > 0 ? gaussBuf(m, w, h, 1, smooth, smooth, opts) : m; }, opts, 0.3, 1);
  progress(opts, 1);
  return finish(out, w, h, n, alphaMax(layers, n));
}

export function exposureFusion(layers, o = {}, opts = o) {
  const { w, h, n } = checkSet(layers, 2);
  const wc = o.contrast === undefined ? 1 : +o.contrast, ws = o.saturation === undefined ? 1 : +o.saturation, we = o.exposure === undefined ? 1 : +o.exposure, E = 1e-12;
  const weight = (l) => {
    const d = l.data, g = lumaOf(l, n); for (let p = 0; p < n; p++) g[p] /= 255;
    const C = absLaplacian(g, w, h), W = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4, r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255, mu = (r + gg + b) / 3, S = Math.sqrt(((r - mu) ** 2 + (gg - mu) ** 2 + (b - mu) ** 2) / 3);
      const Ex = Math.exp(-((r - 0.5) ** 2 + (gg - 0.5) ** 2 + (b - 0.5) ** 2) / (2 * 0.04));
      W[p] = d[i + 3] === 0 ? 0 : Math.pow(C[p] + E, wc) * Math.pow(S + E, ws) * Math.pow(Ex + E, we);
    }
    return W;
  };
  const sum = new Float32Array(n);
  layers.forEach((l, i) => { check(opts); progress(opts, 0.2 * i / layers.length); const W = weight(l); for (let p = 0; p < n; p++) sum[p] += W[p]; });
  const out = pyramidBlend(layers, w, h, n, i => { const W = weight(layers[i]); for (let p = 0; p < n; p++) W[p] = sum[p] > 0 ? W[p] / sum[p] : 1 / layers.length; return W; }, opts, 0.2, 1);
  progress(opts, 1);
  return finish(out, w, h, n, alphaMax(layers, n));
}

function stackBy(layers, o, opts, median) {
  const { w, h, n } = checkSet(layers, 2, 'pictures'), N = layers.length, out = new Uint8ClampedArray(n * 4), vals = new Float64Array(N), am = alphaMax(layers, n);
  for (let p = 0; p < n; p++) {
    if ((p & 0x3fff) === 0) { check(opts); progress(opts, p / n); }
    const i = p * 4; let m = 0;
    for (let c = 0; c < 3; c++) {
      m = 0; for (let k = 0; k < N; k++) if (layers[k].data[i + 3] > 0) vals[m++] = layers[k].data[i + c];
      if (!m) { out[i + c] = layers[0].data[i + c]; continue; }
      if (median) {
        for (let a = 1; a < m; a++) { const v = vals[a]; let b = a - 1; while (b >= 0 && vals[b] > v) { vals[b + 1] = vals[b]; b--; } vals[b + 1] = v; }
        out[i + c] = m & 1 ? vals[m >> 1] : (vals[m / 2 - 1] + vals[m / 2]) / 2;
      } else { let s = 0; for (let a = 0; a < m; a++) s += vals[a]; out[i + c] = s / m; }
    }
    out[i + 3] = am[p];
  }
  return { width: w, height: h, data: out };
}
export const stackMedian = (layers, o = {}, opts = o) => stackBy(layers, o, opts, true);
export const stackMean = (layers, o = {}, opts = o) => stackBy(layers, o, opts, false);
