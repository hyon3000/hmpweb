// Small 2-D FFT helper for the Paint filters (real pictures, typed arrays, no dependencies).
//  - sizes are padded to powers of two (fastLen), forward and inverse, in place on Float32Array re/im planes
//  - convolve / correlate: same-size result of a real picture with a real kernel, edges extended (never wrapped)
//  - big pictures go through overlapping tiles (planTiles / gatherTile / blendTile): memory stays bounded and the
//    tiles are blended with linear ramps across their overlap, so there are no seams
//  - two real tiles share one complex FFT (one in re, one in im), which halves the work for any real kernel
import { check } from './core.mjs?v=7a922d3f';

export const fastLen = n => { let p = 2; while (p < n) p <<= 1; return p; };

const twCache = new Map();
function plan(n) {
  let p = twCache.get(n);
  if (p) return p;
  const rev = new Uint32Array(n), bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  const cs = new Float32Array(n >> 1), sn = new Float32Array(n >> 1);
  for (let k = 0; k < n >> 1; k++) { cs[k] = Math.cos(2 * Math.PI * k / n); sn[k] = -Math.sin(2 * Math.PI * k / n); }
  p = { rev, cs, sn }; twCache.set(n, p); return p;
}

// in-place complex FFT of n points (n a power of two); inverse is NOT scaled here
export function fft1(re, im, n, inverse = false) {
  if (n < 2) return;
  const { rev, cs, sn } = plan(n), sgn = inverse ? -1 : 1;
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let s = 0; s < n; s += size) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cs[t], wi = sgn * sn[t], a = s + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

// in-place 2-D FFT of a w x h plane pair (both powers of two); inverse is scaled by 1/(w*h)
export function fft2(re, im, w, h, inverse = false) {
  for (let y = 0; y < h; y++) fft1(re.subarray(y * w, y * w + w), im.subarray(y * w, y * w + w), w, inverse);
  const cr = new Float32Array(h), ci = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) { cr[y] = re[y * w + x]; ci[y] = im[y * w + x]; }
    fft1(cr, ci, h, inverse);
    for (let y = 0; y < h; y++) { re[y * w + x] = cr[y]; im[y * w + x] = ci[y]; }
  }
  if (inverse) { const k = 1 / (w * h), n = w * h; for (let i = 0; i < n; i++) { re[i] *= k; im[i] *= k; } }
}

// Spectrum (re, im) of a real kernel kw x kh centred on its middle pixel, in an nx x ny frame (wraps around the origin).
export function kernelSpectrum(kernel, kw, kh, nx, ny) {
  const re = new Float32Array(nx * ny), im = new Float32Array(nx * ny), cx = kw >> 1, cy = kh >> 1;
  for (let j = 0; j < kh; j++) for (let i = 0; i < kw; i++) {
    const x = ((i - cx) % nx + nx) % nx, y = ((j - cy) % ny + ny) % ny;
    re[y * nx + x] += kernel[j * kw + i];
  }
  fft2(re, im, nx, ny, false);
  return { re, im };
}

// ---- tiling ----
// Plan overlapping windows of at most maxN x maxN over a w x h picture. m = margin (pixels) kept beyond what a kernel
// can reach; tiles overlap by 2m and the first/last tile reach m past the picture edge. Edge pixels are replicated.
export function planTiles(w, h, m, maxN = 512) {
  m = Math.max(0, Math.ceil(m));
  maxN = Math.max(8, maxN);
  const axis = len => {
    const need = len + 2 * m;
    const N = need <= maxN ? fastLen(need) : maxN, S = Math.max(1, N - 2 * m);
    const n = need <= N ? 1 : Math.ceil((need - N) / S) + 1;
    const starts = []; for (let i = 0; i < n; i++) starts.push(-m + i * S);
    if (n === 1) starts[0] = -Math.floor((N - len) / 2);
    return { N, n, starts };
  };
  const ax = axis(w), ay = axis(h), tiles = [];
  for (let j = 0; j < ay.n; j++) for (let i = 0; i < ax.n; i++) tiles.push({ sx: ax.starts[i], sy: ay.starts[j], ix: i, iy: j, left: i > 0, right: i < ax.n - 1, top: j > 0, bottom: j < ay.n - 1 });
  return { Nx: ax.N, Ny: ay.N, m, tiles, overlap: 2 * m };
}
// copy a tile window of src (w x h, replicated edges) into dst (Nx*Ny)
export function gatherTile(src, w, h, tile, Nx, Ny, dst) {
  for (let y = 0; y < Ny; y++) {
    let sy = tile.sy + y; sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
    const row = sy * w, o = y * Nx;
    for (let x = 0; x < Nx; x++) { let sx = tile.sx + x; sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx; dst[o + x] = src[row + sx]; }
  }
}
function ramp(t, N, ov, lo, hi) { let v = 1; if (lo && ov > 0) v = Math.min(v, (t + 0.5) / ov); if (hi && ov > 0) v = Math.min(v, (N - t - 0.5) / ov); return v; }
// add a processed tile into acc with its blending weights (wsum collects the weights; divide at the end with finishBlend)
export function blendTile(acc, wsum, w, h, tile, Nx, Ny, ov, vals) {
  const wx = new Float32Array(Nx); for (let x = 0; x < Nx; x++) wx[x] = ramp(x, Nx, ov, tile.left, tile.right);
  for (let y = 0; y < Ny; y++) {
    const gy = tile.sy + y; if (gy < 0 || gy >= h) continue;
    const wy = ramp(y, Ny, ov, tile.top, tile.bottom);
    for (let x = 0; x < Nx; x++) {
      const gx = tile.sx + x; if (gx < 0 || gx >= w) continue;
      const k = wx[x] * wy, p = gy * w + gx; acc[p] += vals[y * Nx + x] * k; wsum[p] += k;
    }
  }
}
export function finishBlend(acc, wsum) { for (let i = 0; i < acc.length; i++) acc[i] = wsum[i] > 0 ? acc[i] / wsum[i] : 0; return acc; }

// Run fn(reA, imB, count, Nx, Ny, progress) over tile pairs (progress(0..1) reports the part done inside the pair). fn receives planes already filled (A in re, B in im; im zeroed when only one tile).
// After fn, results are read from re (tile A) and im (tile B) and blended. src may be one plane; returns Float32Array w*h.
export function forEachTilePair(src, w, h, pl, opts, fn, lo = 0, hi = 1) {
  const { Nx, Ny, m, tiles } = pl, N = Nx * Ny, re = new Float32Array(N), im = new Float32Array(N);
  const acc = new Float32Array(w * h), wsum = new Float32Array(w * h);
  for (let t = 0; t < tiles.length; t += 2) {
    check(opts);
    if (opts && opts.onProgress) opts.onProgress(lo + (hi - lo) * t / tiles.length);
    const A = tiles[t], B = t + 1 < tiles.length ? tiles[t + 1] : null;
    gatherTile(src, w, h, A, Nx, Ny, re);
    if (B) gatherTile(src, w, h, B, Nx, Ny, im); else im.fill(0);
    fn(re, im, B ? 2 : 1, Nx, Ny, f => { if (opts && opts.onProgress) opts.onProgress(lo + (hi - lo) * Math.min(1, (t + f * (B ? 2 : 1)) / tiles.length)); });
    blendTile(acc, wsum, w, h, A, Nx, Ny, 2 * m, re);
    if (B) blendTile(acc, wsum, w, h, B, Nx, Ny, 2 * m, im);
  }
  return finishBlend(acc, wsum);
}

// Same-size convolution (or correlation) of a real w x h plane with a real kernel; edges extended. Returns a new Float32Array.
export function convolve(src, w, h, kernel, kw, kh, opts, correlate = false, maxN = 512) {
  const m = Math.ceil(Math.max(kw, kh) / 2) + 1, pl = planTiles(w, h, m, Math.max(maxN, fastLen(4 * m)));
  const H = kernelSpectrum(kernel, kw, kh, pl.Nx, pl.Ny), sgn = correlate ? -1 : 1, n = pl.Nx * pl.Ny;
  return forEachTilePair(src, w, h, pl, opts, (re, im) => {
    fft2(re, im, pl.Nx, pl.Ny, false);
    for (let i = 0; i < n; i++) { const a = re[i], b = im[i], c = H.re[i], d = sgn * H.im[i]; re[i] = a * c - b * d; im[i] = a * d + b * c; }
    fft2(re, im, pl.Nx, pl.Ny, true);
  });
}
export const correlate = (src, w, h, kernel, kw, kh, opts, maxN) => convolve(src, w, h, kernel, kw, kh, opts, true, maxN);
