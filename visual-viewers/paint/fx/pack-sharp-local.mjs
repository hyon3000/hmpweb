// Local-contrast effects of the sharp pack: Sharpen edges only, Clarity, Texture, Enhance details, Dehaze.
// They work on the luminance (colours keep their chroma) except Dehaze, which needs all three colours.
import { clone, gaussBuf, boxBlurBuf } from './core.mjs?v=7a922d3f';
import { lumaPlane, applyLuma, noiseSigma, smooth } from './pack-sharp-core.mjs?v=025af77b';

const lerp = (a, b, t) => a + (b - a) * t;
const cl = (v, a, b) => (v < a ? a : v > b ? b : v);
const gb = (Y, w, h, s, opts) => (s < 0.3 ? Float32Array.from(Y) : gaussBuf(Float32Array.from(Y), w, h, 1, s, s, opts));
const box = (Y, w, h, r, opts) => boxBlurBuf(Float32Array.from(Y), w, h, 1, r, r, 1, opts);

// Edge-preserving smoothing (guided filter, He et al.) of p with guide I: radius r pixels, eps = how much contrast counts as an edge (squared).
export function guidedFilter(I, p, w, h, r, eps, opts) {
  const n = w * h, t = new Float32Array(n);
  const mI = box(I, w, h, r, opts), mp = I === p ? mI : box(p, w, h, r, opts);
  for (let i = 0; i < n; i++) t[i] = I[i] * p[i];
  const mIp = box(t, w, h, r, opts);
  for (let i = 0; i < n; i++) t[i] = I[i] * I[i];
  const mII = box(t, w, h, r, opts), a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { const A = (mIp[i] - mI[i] * mp[i]) / (mII[i] - mI[i] * mI[i] + eps); a[i] = A; b[i] = mp[i] - A * mI[i]; }
  const ma = box(a, w, h, r, opts), mb = box(b, w, h, r, opts);
  for (let i = 0; i < n; i++) t[i] = ma[i] * I[i] + mb[i];
  return t;
}
// gradient magnitude (central differences) of a plane
function gradMag(Y, w, h) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x, xl = x > 0 ? p - 1 : p, xr = x < w - 1 ? p + 1 : p, yu = y > 0 ? p - w : p, yd = y < h - 1 ? p + w : p;
    g[p] = Math.hypot((Y[xr] - Y[xl]) / (xr - xl || 1), (Y[yd] - Y[yu]) / ((yd - yu) / w || 1));
  }
  return g;
}
const out = (img, Y, R, opts) => applyLuma(img, Y, R, opts);

export const local = {
  'edge-sharpen'(img, p, opts) {
    const { width: w, height: h } = img, n = w * h;
    if (p.amount <= 0) return clone(img);
    const Y = lumaPlane(img), B = gb(Y, w, h, p.radius, opts);
    const G = gradMag(gb(Y, w, h, Math.max(0.8, p.radius * 0.6), opts), w, h);
    const t = p.threshold / 100, soft = p.softness / 100, wd = 0.04 + 0.4 * soft, M = new Float32Array(n);
    for (let i = 0; i < n; i++) M[i] = smooth(t, t + wd, G[i] / 0.2);
    const Ms = gb(M, w, h, p.radius * (0.4 + 1.4 * soft), opts), R = new Float32Array(n), k = p.amount / 100;
    for (let i = 0; i < n; i++) R[i] = Y[i] + k * Math.min(1, Ms[i] * 1.4) * (Y[i] - B[i]);
    return out(img, Y, R, opts);
  },

  'clarity'(img, p, opts) {
    const { width: w, height: h } = img, n = w * h;
    if (p.amount === 0) return clone(img);
    const Y = lumaPlane(img), c = lerp(0.14, 0.015, p.haloGuard / 100) * (p.amount < 0 ? 2.5 : 1);     // softening may smooth across more contrast
    const B = guidedFilter(Y, Y, w, h, Math.max(1, Math.round(p.size)), c * c, opts), R = new Float32Array(n), k = p.amount / 100 * 1.2;
    for (let i = 0; i < n; i++) { const m = 1 - (2 * B[i] - 1) ** 2; R[i] = Y[i] + k * (0.3 + 0.7 * m) * (Y[i] - B[i]); }
    return out(img, Y, R, opts);
  },

  'texture-detail'(img, p, opts) {
    const { width: w, height: h } = img, n = w * h;
    if (p.amount === 0) return clone(img);
    const Y = lumaPlane(img), sn = noiseSigma(Y, w, h);
    const S = gb(Y, w, h, 0.6 * p.size, opts), L = gb(Y, w, h, 2.2 * p.size, opts), R = new Float32Array(n);
    const E = gb(gradMag(L, w, h), w, h, 4 * p.size, opts);                              // how strong the nearest edges are
    const a = p.amount / 100, g2 = 0.008 * 0.008, c2 = Math.max(2 * sn, 0.004) ** 2;
    for (let i = 0; i < n; i++) {
      const b = S[i] - L[i], b2 = b * b, edge = g2 / (g2 + E[i] * E[i]);                    // near real edges nothing happens
      R[i] = Y[i] + (a > 0 ? 2.2 * a * (b2 / (b2 + c2)) * edge : a * edge) * b;            // noise-sized wiggles are not boosted
    }
    return out(img, Y, R, opts);
  },

  'detail-enhance'(img, p, opts) {
    const { width: w, height: h } = img, n = w * h;
    if (!p.fine && !p.medium && !p.coarse) return clone(img);
    const Y = lumaPlane(img), g1 = gb(Y, w, h, 1, opts), g2 = gb(Y, w, h, 3.5, opts), g3 = gb(Y, w, h, 12, opts), R = new Float32Array(n);
    const tau = lerp(2, 0.05, p.haloGuard / 100), t2 = tau * tau, kf = p.fine / 100 * 1.5, km = p.medium / 100 * 1.5, kc = p.coarse / 100 * 1.5;
    for (let i = 0; i < n; i++) {
      const b1 = Y[i] - g1[i], b2 = g1[i] - g2[i], b3 = g2[i] - g3[i];
      R[i] = Y[i] + kf * b1 * t2 / (t2 + b1 * b1) + km * b2 * t2 / (t2 + b2 * b2) + kc * b3 * t2 / (t2 + b3 * b3);
    }
    return out(img, Y, R, opts);
  },

  'dehaze'(img, p, opts) {
    const { width: w, height: h, data: d } = img, n = w * h;
    if (p.amount === 0) return clone(img);
    // atmospheric light: the brightest of the haziest (top 0.1 %) dark-channel pixels
    const dark = new Float32Array(n), hist = new Uint32Array(256);
    for (let q = 0, i = 0; q < n; q++, i += 4) { const m = Math.min(d[i], d[i + 1], d[i + 2]); dark[q] = m / 255; hist[m]++; }
    const rad = Math.max(1, Math.round(p.size / 2)), md = minFilter(dark, w, h, rad), hist2 = new Uint32Array(256);
    for (let q = 0; q < n; q++) hist2[Math.min(255, (md[q] * 255) | 0)]++;
    let cnt = 0, cut = 255; for (; cut > 0; cut--) { cnt += hist2[cut]; if (cnt >= Math.max(1, n * 0.001)) break; }
    let A = [0.9, 0.9, 0.9], best = -1;
    for (let q = 0, i = 0; q < n; q++, i += 4) if (d[i + 3] > 0 && md[q] * 255 >= cut) { const s = d[i] + d[i + 1] + d[i + 2]; if (s > best) { best = s; A = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]; } }
    A = A.map(v => cl(v, 0.5, 1));
    const k = Math.abs(p.amount) / 100, R = Float32Array.from(dark), o = new Uint8ClampedArray(d.length);
    if (p.amount > 0) {
      for (let q = 0, i = 0; q < n; q++, i += 4) R[q] = Math.min(d[i] / A[0], d[i + 1] / A[1], d[i + 2] / A[2]) / 255;
      const m2 = minFilter(R, w, h, rad), Y = lumaPlane(img);
      const t0 = new Float32Array(n); for (let q = 0; q < n; q++) t0[q] = 1 - 0.95 * k * m2[q];
      const t = guidedFilter(Y, t0, w, h, Math.max(4, Math.round(p.size * 2.5)), 1e-3, opts);
      for (let q = 0, i = 0; q < n; q++, i += 4) {
        const tt = Math.max(cl(t[q], 0, 1), 0.12);
        o[i] = (d[i] / 255 - A[0]) / tt * 255 + A[0] * 255; o[i + 1] = (d[i + 1] / 255 - A[1]) / tt * 255 + A[1] * 255; o[i + 2] = (d[i + 2] / 255 - A[2]) / tt * 255 + A[2] * 255; o[i + 3] = d[i + 3];
      }
    } else {                                                           // add haze: fade towards the light, more in the darker, flatter parts
      const tt = 1 - 0.7 * k;
      for (let q = 0, i = 0; q < n; q++, i += 4) { o[i] = d[i] * tt + A[0] * 255 * (1 - tt); o[i + 1] = d[i + 1] * tt + A[1] * 255 * (1 - tt); o[i + 2] = d[i + 2] * tt + A[2] * 255 * (1 - tt); o[i + 3] = d[i + 3]; }
    }
    for (let q = 0; q < n; q++) if (d[q * 4 + 3] === 0) o[q * 4] = o[q * 4 + 1] = o[q * 4 + 2] = 0;
    return { width: w, height: h, data: o };
  },
};

// square minimum filter, radius r (separable, monotonic queue: cost does not grow with r)
export function minFilter(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), len = Math.max(w, h), q = new Int32Array(len), line = new Float32Array(len), res = new Float32Array(len);
  const pass = (n) => {
    let head = 0, tail = 0;
    for (let i = 0; i < n + r; i++) {
      if (i < n) { while (tail > head && line[q[tail - 1]] >= line[i]) tail--; q[tail++] = i; }
      const o = i - r; if (o >= 0) { while (q[head] < o - r) head++; res[o] = line[q[head]]; }
    }
  };
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) line[x] = src[y * w + x]; pass(w); for (let x = 0; x < w; x++) tmp[y * w + x] = res[x]; }
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) line[y] = tmp[y * w + x]; pass(h); for (let y = 0; y < h; y++) out[y * w + x] = res[y]; }
  return out;
}
