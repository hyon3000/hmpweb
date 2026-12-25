// Enlarge with sharp edges: bicubic enlargement, then a light deconvolution of the enlargement blur and a shock filter that
// steepens every edge along its own direction (so edges come out crisp, not staircased or ringing).
import { check, gaussBuf } from './core.mjs?v=7a922d3f';
import { lumaPlane, applyLuma } from './pack-sharp-core.mjs?v=025af77b';

// Catmull-Rom weights for the fractional position t
const cr = (t, o) => { const t2 = t * t, t3 = t2 * t; o[0] = -0.5 * t3 + t2 - 0.5 * t; o[1] = 1.5 * t3 - 2.5 * t2 + 1; o[2] = -1.5 * t3 + 2 * t2 + 0.5 * t; o[3] = 0.5 * t3 - 0.5 * t2; };

// Bicubic enlargement by an integer factor of a straight RGBA picture (premultiplied inside, edges extended).
export function bicubicUp(img, f, opts) {
  const { width: w, height: h, data: d } = img, W = w * f, H = h * f, out = new Uint8ClampedArray(W * H * 4);
  const wt = new Float32Array(4), cx = new Int32Array(W * 4), cw = new Float32Array(W * 4);
  for (let x = 0; x < W; x++) {
    const sx = (x + 0.5) / f - 0.5, i = Math.floor(sx); cr(sx - i, wt);
    for (let k = 0; k < 4; k++) { cx[x * 4 + k] = Math.min(w - 1, Math.max(0, i - 1 + k)); cw[x * 4 + k] = wt[k]; }
  }
  const cache = new Map(), rowOf = sy => {                  // horizontally enlarged premultiplied row
    let r = cache.get(sy); if (r) return r;
    r = new Float32Array(W * 12); const base = sy * w * 4;           // 4 values, then the lowest and highest of the two middle taps
    for (let x = 0; x < W; x++) {
      let a = 0, g = 0, b = 0, al = 0;
      for (let k = 0; k < 4; k++) { const i = base + cx[x * 4 + k] * 4, q = cw[x * 4 + k], A = d[i + 3] / 255 * q; a += d[i] * A; g += d[i + 1] * A; b += d[i + 2] * A; al += A; }
      const o = x * 12; r[o] = a; r[o + 1] = g; r[o + 2] = b; r[o + 3] = al * 255;
      const i1 = base + cx[x * 4 + 1] * 4, i2 = base + cx[x * 4 + 2] * 4, a1 = d[i1 + 3] / 255, a2 = d[i2 + 3] / 255;
      for (let c = 0; c < 3; c++) { const v1 = d[i1 + c] * a1, v2 = d[i2 + c] * a2; r[o + 4 + c] = Math.min(v1, v2); r[o + 8 + c] = Math.max(v1, v2); }
      r[o + 7] = Math.min(d[i1 + 3], d[i2 + 3]); r[o + 11] = Math.max(d[i1 + 3], d[i2 + 3]);
    }
    cache.set(sy, r); if (cache.size > 6) cache.delete(cache.keys().next().value);
    return r;
  };
  for (let y = 0; y < H; y++) {
    if ((y & 63) === 0) check(opts);
    const sy = (y + 0.5) / f - 0.5, i = Math.floor(sy); cr(sy - i, wt);
    const rows = [0, 1, 2, 3].map(k => rowOf(Math.min(h - 1, Math.max(0, i - 1 + k))));
    const R1 = rows[1], R2 = rows[2];
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      const j = x * 12;
      for (let k = 0; k < 4; k++) { const R = rows[k]; r += R[j] * wt[k]; g += R[j + 1] * wt[k]; b += R[j + 2] * wt[k]; a += R[j + 3] * wt[k]; }
      const lo0 = Math.min(R1[j + 4], R2[j + 4]), hi0 = Math.max(R1[j + 8], R2[j + 8]), lo1 = Math.min(R1[j + 5], R2[j + 5]), hi1 = Math.max(R1[j + 9], R2[j + 9]);
      const lo2 = Math.min(R1[j + 6], R2[j + 6]), hi2 = Math.max(R1[j + 10], R2[j + 10]), lo3 = Math.min(R1[j + 7], R2[j + 7]), hi3 = Math.max(R1[j + 11], R2[j + 11]);
      r = r < lo0 ? lo0 : r > hi0 ? hi0 : r; g = g < lo1 ? lo1 : g > hi1 ? hi1 : g; b = b < lo2 ? lo2 : b > hi2 ? hi2 : b; a = a < lo3 ? lo3 : a > hi3 ? hi3 : a;     // no ringing: stay inside the neighbours
      const o = (y * W + x) * 4;
      if (a <= 0.5) { out[o + 3] = 0; continue; }
      if (a > 255) a = 255;
      const k = 255 / a; out[o] = r * k; out[o + 1] = g * k; out[o + 2] = b * k; out[o + 3] = a;
    }
  }
  return { width: W, height: H, data: out };
}

const smoothG = g => { const t = (g - 0.015) / 0.06; return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); };
// steepen edges: u_t = -sign(u_nn) |grad u| (Osher-Rudin shock filter, upwind), the direction taken from a smoothed copy
function shock(Y, w, h, sigma, iters, dt, opts, f = 1) {
  let u = Float32Array.from(Y), v = new Float32Array(Y.length);
  for (let it = 0; it < iters; it++) {
    check(opts);
    const S = gaussBuf(Float32Array.from(u), w, h, 1, sigma, sigma, opts);
    for (let y = 0; y < h; y++) {
      const ym = y > 0 ? -w : 0, yp = y < h - 1 ? w : 0;
      for (let x = 0; x < w; x++) {
        const p = y * w + x, xm = x > 0 ? -1 : 0, xp = x < w - 1 ? 1 : 0;
        const sx = (S[p + xp] - S[p + xm]) / ((xp - xm) || 1), sy = (S[p + yp] - S[p + ym]) / (((yp - ym) / w) || 1);
        const sxx = S[p + xp] - 2 * S[p] + S[p + xm], syy = S[p + yp] - 2 * S[p] + S[p + ym], sxy = (S[p + xp + yp] - S[p + xm + yp] - S[p + xp + ym] + S[p + xm + ym]) / 4;
        const g2 = sx * sx + sy * sy, c = u[p];
        const gate = smoothG(Math.sqrt(g2) * f);                            // only real edges, not gentle shading
        if (g2 < 1e-6 || gate <= 0) { v[p] = c; continue; }
        const unn = (sx * sx * sxx + 2 * sx * sy * sxy + sy * sy * syy) / g2;
        const dxm = c - u[p + xm], dxp = u[p + xp] - c, dym = c - u[p + ym], dyp = u[p + yp] - c;
        let gm;
        if (unn > 0) { const a = Math.max(dxm, 0), b = Math.min(dxp, 0), e = Math.max(dym, 0), f2 = Math.min(dyp, 0); gm = Math.sqrt(a * a + b * b + e * e + f2 * f2); v[p] = c - dt * gate * gm; }
        else if (unn < 0) { const a = Math.min(dxm, 0), b = Math.max(dxp, 0), e = Math.min(dym, 0), f2 = Math.max(dyp, 0); gm = Math.sqrt(a * a + b * b + e * e + f2 * f2); v[p] = c + dt * gate * gm; }
        else v[p] = c;
      }
    }
    const t = u; u = v; v = t;
  }
  return u;
}

export function enlargeSharp(img, f, sharp, opts, tune = {}) {
  const up = bicubicUp(img, f, opts), { width: W, height: H } = up;
  if (sharp <= 0) return up;
  const Y = lumaPlane(up, opts), k = sharp / 100;
  // 1. light deconvolution of the enlargement blur (van Cittert iterations with a small Gaussian)
  const sg = (tune.sg ?? 0.38) * f, iters = k > 0.05 ? (tune.it ?? 1) : 0, gain = tune.gain ?? 1;
  let u = Float32Array.from(Y);
  for (let it = 0; it < iters; it++) {
    const B = gaussBuf(Float32Array.from(u), W, H, 1, sg, sg, opts);
    for (let i = 0; i < u.length; i++) u[i] += k * gain * (Y[i] - B[i]);
  }
  // 2. shock filter: crisp, straight edges
  const n = Math.round(k * (tune.sh ?? 1) * f);
  if (n > 0) u = shock(u, W, H, (tune.ss ?? 0.5) * f, n, tune.dt ?? 0.4, opts, f);
  return applyLuma(up, Y, u, opts);
}

// The effect: factor 2, 3 or 4 (reduced when the result would pass ~100 megapixels), sharpness 0..100.
export const enlarge = {
  'enlarge-sharp'(img, p, opts) {
    let f = parseInt(p.factor, 10) || 2;
    while (f > 1 && img.width * img.height * f * f > 1e8) f--;
    if (f < 2) return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    return enlargeSharp(img, f, p.sharpness, opts);
  },
};
