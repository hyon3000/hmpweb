// Shared machinery of the sharp pack: blur kernels, noise and blur estimation, and the tiled deconvolution engine
// (Wiener and Richardson-Lucy with total-variation regularisation, FFT based, overlapping tiles).
import { check, gaussBuf, boxBlurBuf } from './core.mjs?v=7a922d3f';
import { fft2, kernelSpectrum, planTiles, forEachTilePair, fastLen } from './fft.mjs?v=7fbfdee9';

const cl = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------- luma plane (straight, 0..1) and putting a luma change back into the colours ----------
// Pixels that are (partly) transparent get their luma filled in from opaque neighbours, so a transparent rim does not read as
// an edge; alpha itself is never touched.
export function lumaPlane(img, opts) {
  const { width: w, height: h, data: d } = img, n = w * h, y = new Float32Array(n);
  let clear = false;
  for (let p = 0, i = 0; p < n; p++, i += 4) { y[p] = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255; if (d[i + 3] < 255) clear = true; }
  if (!clear) return y;
  let sum = 0, cnt = 0; const num = new Float32Array(n), den = new Float32Array(n);
  for (let p = 0, i = 3; p < n; p++, i += 4) { const a = d[i] / 255; num[p] = y[p] * a; den[p] = a; sum += y[p] * a; cnt += a; }
  const mean = cnt > 0 ? sum / cnt : 0.5;
  const bn = boxBlurBuf(num, w, h, 1, 5, 5, 3, opts), bd = boxBlurBuf(den, w, h, 1, 5, 5, 3, opts);
  for (let p = 0, i = 3; p < n; p++, i += 4) {
    const a = d[i] / 255;
    if (a < 1) { const fill = bd[p] > 1e-4 ? bn[p] / bd[p] : mean; y[p] = y[p] * a + fill * (1 - a); }
  }
  return y;
}
// add (ynew - yold) to every colour channel, alpha kept; fully transparent pixels become 0,0,0,0
export function applyLuma(img, yold, ynew, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length);
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    for (let p = y * w, e = p + w; p < e; p++) {
      const i = p * 4, a = d[i + 3];
      if (a === 0) continue;
      const dl = (ynew[p] - yold[p]) * 255;
      out[i] = d[i] + dl; out[i + 1] = d[i + 1] + dl; out[i + 2] = d[i + 2] + dl; out[i + 3] = a;
    }
  }
  return { width: w, height: h, data: out };
}

// ---------- blur kernels (real, normalised, centred) ----------
export function gaussKernel(sigma) {
  if (sigma < 0.25) return { k: Float32Array.of(1), kw: 1, kh: 1, reach: 0 };
  const r = Math.ceil(sigma * 3.3), kw = 2 * r + 1, k = new Float32Array(kw * kw); let t = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) t += (k[(j + r) * kw + i + r] = Math.exp(-(i * i + j * j) / (2 * sigma * sigma)));
  for (let i = 0; i < k.length; i++) k[i] /= t;
  return { k, kw, kh: kw, reach: r };
}
export function discKernel(radius) {
  if (radius < 0.4) return { k: Float32Array.of(1), kw: 1, kh: 1, reach: 0 };
  const R = Math.ceil(radius) + 1, kw = 2 * R + 1, k = new Float32Array(kw * kw); let t = 0;
  for (let j = 0; j < kw; j++) for (let i = 0; i < kw; i++) {
    let c = 0; for (let sy = 0; sy < 5; sy++) for (let sx = 0; sx < 5; sx++) c += Math.hypot(i - R + (sx + 0.5) / 5 - 0.5, j - R + (sy + 0.5) / 5 - 0.5) <= radius ? 1 : 0;
    t += (k[j * kw + i] = c);
  }
  for (let i = 0; i < k.length; i++) k[i] /= t;
  return { k, kw, kh: kw, reach: R };
}
// straight line of `len` pixels; angle in degrees counter-clockwise (the same convention as the Motion blur filter)
export function motionKernel(len, angleDeg) {
  if (len < 1.2) return { k: Float32Array.of(1), kw: 1, kh: 1, reach: 0 };
  const R = Math.ceil(len / 2) + 1, kw = 2 * R + 1, k = new Float32Array(kw * kw), a = angleDeg * Math.PI / 180, dx = Math.cos(a), dy = -Math.sin(a), n = Math.ceil(len * 10);
  for (let s = 0; s < n; s++) {
    const p = ((s + 0.5) / n - 0.5) * len, X = R + dx * p, Y = R + dy * p, x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
    k[y0 * kw + x0] += (1 - fx) * (1 - fy); k[y0 * kw + x0 + 1] += fx * (1 - fy); k[(y0 + 1) * kw + x0] += (1 - fx) * fy; k[(y0 + 1) * kw + x0 + 1] += fx * fy;
  }
  for (let i = 0; i < k.length; i++) k[i] /= n;
  return { k, kw, kh: kw, reach: R };
}
export function makeKernel(shape, size, angle = 0) { return shape === 'disc' ? discKernel(size) : shape === 'motion' ? motionKernel(size, angle) : gaussKernel(size); }

// ---------- noise level of a 0..1 luma plane (Immerkaer, median based) ----------
export function noiseSigma(Y, w, h) {
  if (w < 5 || h < 5) return 0;
  const bins = new Uint32Array(1024); let cnt = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
    const p = y * w + x;
    const v = Math.abs(4 * Y[p] - 2 * (Y[p - 1] + Y[p + 1] + Y[p - w] + Y[p + w]) + Y[p - w - 1] + Y[p - w + 1] + Y[p + w - 1] + Y[p + w + 1]);
    bins[Math.min(1023, (v * 2048) | 0)]++; cnt++;
  }
  let acc = 0, b = 0; while (b < 1023 && acc + bins[b] < cnt / 2) acc += bins[b++];
  return (b + 0.5) / 2048 / (0.6745 * 6);
}

// ---------- separable min / max filter on a tile (monotonic queues: the cost does not grow with the radius) ----------
const qMin = new Int32Array(8192), qMax = new Int32Array(8192), lineIn = new Float32Array(8192), lineMin = new Float32Array(8192), lineMax = new Float32Array(8192);
function slide(n, r) {            // lineIn[0..n) -> lineMin / lineMax over [i-r, i+r], edges clamped
  let h1 = 0, t1 = 0, h2 = 0, t2 = 0;
  for (let i = 0; i < n + r; i++) {
    if (i < n) {
      const v = lineIn[i];
      while (t1 > h1 && lineIn[qMin[t1 - 1]] >= v) t1--; qMin[t1++] = i;
      while (t2 > h2 && lineIn[qMax[t2 - 1]] <= v) t2--; qMax[t2++] = i;
    }
    const o = i - r;
    if (o >= 0) { while (qMin[h1] < o - r) h1++; while (qMax[h2] < o - r) h2++; lineMin[o] = lineIn[qMin[h1]]; lineMax[o] = lineIn[qMax[h2]]; }
  }
}
function minmax(src, nx, ny, r, outMin, outMax, tmpMin, tmpMax) {
  for (let y = 0; y < ny; y++) {
    const o = y * nx; for (let x = 0; x < nx; x++) lineIn[x] = src[o + x];
    slide(nx, r); for (let x = 0; x < nx; x++) { tmpMin[o + x] = lineMin[x]; tmpMax[o + x] = lineMax[x]; }
  }
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) lineIn[y] = tmpMin[y * nx + x];
    slide(ny, r); for (let y = 0; y < ny; y++) outMin[y * nx + x] = lineMin[y];
    for (let y = 0; y < ny; y++) lineIn[y] = tmpMax[y * nx + x];
    slide(ny, r); for (let y = 0; y < ny; y++) outMax[y * nx + x] = lineMax[y];
  }
}

// ---------- the deconvolution engine ----------
// cfg: { kernel, method: 'rl'|'wiener', iters, tv (TV weight), nsr (Wiener noise-to-signal), guard (0..1: ringing bound, 0 = off),
//        guardRadius, accel }. Y is a 0..1 plane; returns a new plane (not clamped to 0..1).
export function deconvolve(Y, w, h, cfg, opts, lo = 0, hi = 1) {
  const kern = cfg.kernel;
  if (kern.reach === 0) return Float32Array.from(Y);
  const m = Math.ceil(kern.reach * 1.6) + 6, pl = planTiles(w, h, m, Math.max(512, fastLen(4 * m)));
  const { Nx, Ny } = pl, N = Nx * Ny, H = kernelSpectrum(kern.k, kern.kw, kern.kh, Nx, Ny);
  const nsr = Math.max(cfg.nsr, 1e-7), W = { re: new Float32Array(N), im: new Float32Array(N) };
  const Hr = H.re, Hi = H.im;
  for (let i = 0; i < N; i++) { const d = Hr[i] * Hr[i] + Hi[i] * Hi[i] + nsr; W.re[i] = Hr[i] / d; W.im[i] = -Hi[i] / d; }
  const d0 = new Float32Array(N), d1 = new Float32Array(N), u0 = new Float32Array(N), u1 = new Float32Array(N);
  const g0 = new Float32Array(N), g1 = new Float32Array(N), p0 = new Float32Array(N), p1 = new Float32Array(N), q0 = new Float32Array(N), q1 = new Float32Array(N);
  const mn = new Float32Array(N), mx = new Float32Array(N), t1 = new Float32Array(N), t2 = new Float32Array(N), dv = new Float32Array(N);
  const iters = Math.max(0, cfg.iters | 0), tv = cfg.tv || 0, tvEps = Math.max(0.02, 8 * (cfg.tv || 0)), guard = cfg.guard || 0, gr = cfg.guardRadius || 3;
  const mulSpec = (re, im, S, conj) => { for (let i = 0; i < N; i++) { const a = re[i], b = im[i], c = S.re[i], d = conj ? -S.im[i] : S.im[i]; re[i] = a * c - b * d; im[i] = a * d + b * c; } };
  const divTV = (u, out) => {            // divergence of the normalised gradient (TV flow), edges replicated
    const e2 = tvEps * tvEps;
    for (let y = 0; y < Ny; y++) for (let x = 0; x < Nx; x++) {
      const p = y * Nx + x, c = u[p], xr = x < Nx - 1 ? u[p + 1] : c, yd = y < Ny - 1 ? u[p + Nx] : c;
      const gx = xr - c, gy = yd - c; t1[p] = gx / Math.sqrt(gx * gx + gy * gy + e2); t2[p] = gy / Math.sqrt(gx * gx + gy * gy + e2);
    }
    for (let y = 0; y < Ny; y++) for (let x = 0; x < Nx; x++) { const p = y * Nx + x; out[p] = t1[p] - (x > 0 ? t1[p - 1] : 0) + t2[p] - (y > 0 ? t2[p - Nx] : 0); }
  };
  const clampToObserved = () => {          // ringing bound: stay near the range the picture itself has around each pixel
    for (let pass = 0; pass < 2; pass++) {
      const d = pass ? d1 : d0, u = pass ? u1 : u0;
      if (pass && curCount < 2) break;
      minmax(d, Nx, Ny, gr, mn, mx, t1, t2);
      for (let i = 0; i < N; i++) { const rg = mx[i] - mn[i], a = mn[i] - guard * rg - 0.004, b = mx[i] + guard * rg + 0.004; u[i] = u[i] < a ? a : u[i] > b ? b : u[i]; }
    }
  };
  let curCount = 2;
  const nTiles = pl.tiles.length;
  let done = 0;
  const run = (re, im, count, nx, ny, prog) => {
    d0.set(re); d1.set(im); curCount = count;
    // 1. start estimate: Wiener (default) or the picture itself
    if (cfg.init === 'observed') { u0.set(re); u1.set(im); }
    else { fft2(re, im, Nx, Ny, false); mulSpec(re, im, W, false); fft2(re, im, Nx, Ny, true); u0.set(re); u1.set(im); }
    if (guard > 0) clampToObserved();
    if (iters > 0 && cfg.method !== 'wiener') {
      const eps = 1e-4; let a0 = 0, a1 = 0;
      for (let i = 0; i < N; i++) { if (u0[i] < eps) u0[i] = eps; if (u1[i] < eps) u1[i] = eps; }
      g0.fill(0); g1.fill(0); p0.set(u0); p1.set(u1);
      for (let it = 0; it < iters; it++) {
        check(opts); prog(it / iters);
        // y = u + alpha (u - previous)   (Biggs-Andrews acceleration, per plane)
        if (cfg.accel && it > 0) for (let i = 0; i < N; i++) { q0[i] = Math.max(eps, u0[i] + a0 * (u0[i] - p0[i])); q1[i] = Math.max(eps, u1[i] + a1 * (u1[i] - p1[i])); }
        else { q0.set(u0); q1.set(u1); }
        p0.set(u0); p1.set(u1);
        re.set(q0); im.set(q1);
        fft2(re, im, Nx, Ny, false); mulSpec(re, im, H, false); fft2(re, im, Nx, Ny, true);
        for (let i = 0; i < N; i++) { re[i] = d0[i] / Math.max(re[i], eps); im[i] = d1[i] / Math.max(im[i], eps); }
        fft2(re, im, Nx, Ny, false); mulSpec(re, im, H, true); fft2(re, im, Nx, Ny, true);
        let n0 = 0, d00 = 0, n1 = 0, d11 = 0;
        for (let pass = 0; pass < 2; pass++) {
          if (pass && count < 2) break;
          const q = pass ? q1 : q0, c = pass ? im : re, u = pass ? u1 : u0, g = pass ? g1 : g0;
          if (tv > 0) divTV(q, dv);
          let num = 0, den = 0;
          for (let i = 0; i < N; i++) {
            let f = tv > 0 ? 1 - tv * dv[i] : 1; if (f < 0.75) f = 0.75; else if (f > 1.5) f = 1.5;
            const nv = Math.max(eps, q[i] * Math.max(c[i], 0) / f), gi = nv - q[i];
            num += gi * g[i]; den += g[i] * g[i]; g[i] = gi; u[i] = nv;
          }
          const al = den > 0 ? cl(num / den, 0, 0.9) : 0; if (pass) a1 = al; else a0 = al;
        }
      }
    }
    if (guard > 0 && iters > 0 && cfg.method !== 'wiener') clampToObserved();
    re.set(u0); im.set(u1);
    done += count;
    void nTiles;
  };
  return forEachTilePair(Y, w, h, pl, opts, run, lo, hi);
}

// ---------- blur estimation ----------
// gradients of a 0..1 plane (central differences)
function gradients(Y, w, h) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x, xl = x > 0 ? p - 1 : p, xr = x < w - 1 ? p + 1 : p, yu = y > 0 ? p - w : p, yd = y < h - 1 ? p + w : p;
    gx[p] = (Y[xr] - Y[xl]) / (xr - xl || 1); gy[p] = (Y[yd] - Y[yu]) / ((yd - yu) / w || 1);
  }
  return { gx, gy };
}
function bil(a, w, h, x, y) {
  x = cl(x, 0, w - 1); y = cl(y, 0, h - 1);
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = x - x0, fy = y - y0;
  return (a[y0 * w + x0] * (1 - fx) + a[y0 * w + x1] * fx) * (1 - fy) + (a[y1 * w + x0] * (1 - fx) + a[y1 * w + x1] * fx) * fy;
}
// Strong, clean edges of a 0..1 plane. For each: the direction of its normal (radians, counter-clockwise, y up), its jump
// (how much the picture rises across it) and its width = jump / steepest slope (a Gaussian-blurred step has
// width = sigma * sqrt(2 pi); a straight-motion-blurred one has width = blur length * |cos(normal - motion)|).
export const PRE_SIGMA = 1.2;                         // the picture is smoothed by this much before edges are measured (noise); widths include it
export function edgeProfiles(Y0, w, h, opts, reach = 40) {
  const out = { psi: [], width: [], jump: [] };
  if (w < 8 || h < 8) return out;
  const sn = noiseSigma(Y0, w, h), Y = gaussBuf(Float32Array.from(Y0), w, h, 1, PRE_SIGMA, PRE_SIGMA, opts);
  const { gx, gy } = gradients(Y, w, h), n = w * h, mag = new Float32Array(n); let gmax = 0;
  for (let p = 0; p < n; p++) { mag[p] = Math.hypot(gx[p], gy[p]); if (mag[p] > gmax) gmax = mag[p]; }
  const thr = Math.max(gmax * 0.02, sn * 3, 0.004), floor = 1.3 * sn, ds = 1, steps = Math.round(reach / ds);
  const every = Math.max(1, Math.round(Math.sqrt(n / 90000)));      // look at about 90000 positions of a huge picture
  for (let y = 2; y < h - 2; y += every) {
    if ((y & 31) === 0) check(opts);
    for (let x = 2; x < w - 2; x += every) {
      const p = y * w + x, g = mag[p];
      if (g < thr) continue;
      const nx = gx[p] / g, ny = gy[p] / g;
      if (bil(mag, w, h, x + nx, y + ny) > g || bil(mag, w, h, x - nx, y - ny) >= g) continue;       // crest of the gradient only
      const v0 = bil(Y, w, h, x, y); let jump = 0, ok = true;
      for (const dir of [1, -1]) {
        let prev = v0, s = 1;
        for (; s <= steps; s++) {
          const px = x + dir * nx * s * ds, py = y + dir * ny * s * ds;
          if (px < 1 || py < 1 || px > w - 2 || py > h - 2) { ok = false; break; }
          const v = bil(Y, w, h, px, py), slope = (v - prev) * dir / ds;
          if (slope < Math.max(0.04 * g, floor)) break;                                                               // plateau (or turned back)
          prev = v;
        }
        if (!ok || s > steps) { ok = false; break; }                                                  // no plateau in reach: not a clean edge
        jump += Math.abs(prev - v0);
      }
      if (!ok || jump < thr * 1.5) continue;
      out.psi.push(Math.atan2(-ny, nx)); out.width.push(jump / g / 0.986); out.jump.push(jump);        // 4 % slope cut-off drops 1.4 % of the jump
    }
  }
  return out;
}
const median = a => { const b = Float64Array.from(a).sort(); return b.length ? b[b.length >> 1] : 0; };
// keep the half with the biggest jumps (real steps; small ones are thin lines that read too narrow)
function strongHalf(e) { const o = e.jump.map((_, i) => i).sort((a, b) => e.jump[b] - e.jump[a]).slice(0, Math.max(10, e.jump.length >> 1)); return o; }

// Gaussian-equivalent edge blur sigma in pixels (0 when there are no usable edges).
export function estimateBlurSigma(Y, w, h, opts, prof) {
  const e = prof || edgeProfiles(Y, w, h, opts);
  if (e.width.length < 20) return { sigma: 0, edges: e.width.length };
  const ids = strongHalf(e);
  const m = median(ids.map(i => e.width[i])) / Math.sqrt(2 * Math.PI);
  return { sigma: Math.sqrt(Math.max(m * m - PRE_SIGMA * PRE_SIGMA, 0)), edges: e.width.length };
}

// Straight-line motion blur: angle (degrees counter-clockwise, 0..180) and length (pixels). The width of an edge grows
// with the cosine of the angle between its normal and the motion: width^2 = base^2 + L^2 cos^2(normal - motion), a
// three-term linear fit over the edge normals.
export function estimateMotion(Y, w, h, opts, prof) {
  const e = prof || edgeProfiles(Y, w, h, opts);
  if (e.width.length < 40) return { angle: 0, length: 0, confidence: 0 };
  const NB = 36, bw = Array.from({ length: NB }, () => []), ids = strongHalf(e);
  for (const i of ids) { const a = ((e.psi[i] % Math.PI) + Math.PI) % Math.PI; bw[Math.min(NB - 1, Math.floor(a / Math.PI * NB))].push(e.width[i] * e.width[i]); }
  // least squares  v = a + b cos 2psi + c sin 2psi  on the bin medians
  let S = [0, 0, 0, 0, 0, 0, 0, 0, 0], R = [0, 0, 0], used = 0;
  for (let k = 0; k < NB; k++) {
    if (bw[k].length < 6) continue;
    const v = median(bw[k]), ang = (k + 0.5) / NB * Math.PI, f = [1, Math.cos(2 * ang), Math.sin(2 * ang)]; used++;
    for (let i = 0; i < 3; i++) { R[i] += f[i] * v; for (let j = 0; j < 3; j++) S[i * 3 + j] += f[i] * f[j]; }
  }
  if (used < 8) return { angle: 0, length: 0, confidence: 0 };
  const m = S, det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  if (Math.abs(det) < 1e-9) return { angle: 0, length: 0, confidence: 0 };
  const inv = i => { const j = (i + 1) % 3, k = (i + 2) % 3; void j; void k; return 0; }; void inv;
  const solve = rhs => {   // Cramer
    const d = (a, b, c) => { const M = [a, b, c]; return M; }; void d;
    const col = (c) => { const M = m.slice(); for (let r = 0; r < 3; r++) M[r * 3 + c] = rhs[r]; return M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]); };
    return [col(0) / det, col(1) / det, col(2) / det];
  };
  const [a0, b, c] = solve(R), amp = Math.hypot(b, c);                        // amp = L^2 / 2
  const angle = ((Math.atan2(c, b) / 2) * 180 / Math.PI + 180) % 180, length = Math.sqrt(2 * amp), base2 = Math.max(a0 - amp, 0);
  return { angle, length, confidence: cl(amp / Math.max(a0, 1e-9), 0, 1), base: Math.sqrt(base2) };
}

// How many Richardson-Lucy iterations a picture of w x h pixels can afford (about 50 million pixel-iterations in all, so a
// 12 MP photo gets a Wiener start plus a couple of iterations while a screen-sized one gets the full count).
export const WORK_BUDGET = 5e7;
export const affordableIters = (w, h, wanted) => Math.max(0, Math.min(wanted, Math.floor(WORK_BUDGET / (w * h))));
export const smooth = (a, b, x) => { const t = cl((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Largest sensible kernel for a picture of this size (a blur wider than the picture cannot be found or undone).
export function fitKernelSize(shape, size, w, h) {
  const m = Math.min(w, h), cap = shape === 'motion' ? Math.max(3, 0.5 * m) : shape === 'disc' ? Math.max(1.5, 0.2 * m) : Math.max(1.5, 0.12 * m);
  return Math.min(size, cap, shape === 'motion' ? 60 : 30);
}
