// Gaussian / Laplacian pyramids on interleaved float buffers, plus the guided filter. Used by focus stacking, exposure fusion and the subject cut-out.
import { check, boxBlurBuf } from './util.mjs?v=f3f2b050';

export const levelsFor = (w, h, max = 9) => Math.max(1, Math.min(max, Math.floor(Math.log2(Math.min(w, h) / 4)) + 1));

// One Gaussian reduce step ([1 4 6 4 1] / 16, edges extended) -> half size (rounded up).
export function reduce(buf, w, h, nch, opts) {
  const tw = (w + 1) >> 1, th = (h + 1) >> 1, tmp = new Float32Array(tw * h * nch), out = new Float32Array(tw * th * nch);
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    const ro = y * w * nch;
    for (let X = 0; X < tw; X++) {
      const c = 2 * X, x0 = c < 2 ? 0 : c - 2, x1 = c < 1 ? 0 : c - 1, x3 = c + 1 > w - 1 ? w - 1 : c + 1, x4 = c + 2 > w - 1 ? w - 1 : c + 2, x2 = c > w - 1 ? w - 1 : c;
      for (let k = 0; k < nch; k++) tmp[(y * tw + X) * nch + k] = (buf[ro + x0 * nch + k] + 4 * buf[ro + x1 * nch + k] + 6 * buf[ro + x2 * nch + k] + 4 * buf[ro + x3 * nch + k] + buf[ro + x4 * nch + k]) * 0.0625;
    }
  }
  const rl = tw * nch;
  for (let Y = 0; Y < th; Y++) {
    if ((Y & 63) === 0) check(opts);
    const c = 2 * Y, y0 = c < 2 ? 0 : c - 2, y1 = c < 1 ? 0 : c - 1, y2 = c > h - 1 ? h - 1 : c, y3 = c + 1 > h - 1 ? h - 1 : c + 1, y4 = c + 2 > h - 1 ? h - 1 : c + 2, o = Y * rl;
    for (let i = 0; i < rl; i++) out[o + i] = (tmp[y0 * rl + i] + 4 * tmp[y1 * rl + i] + 6 * tmp[y2 * rl + i] + 4 * tmp[y3 * rl + i] + tmp[y4 * rl + i]) * 0.0625;
  }
  return out;
}
// Bilinear enlarge of a (w,h) buffer to (tw,th).
export function expand(buf, w, h, nch, tw, th, opts) {
  const out = new Float32Array(tw * th * nch), xs = new Int32Array(tw), xf = new Float32Array(tw), sx = w / tw, sy = h / th;
  for (let X = 0; X < tw; X++) { let f = (X + 0.5) * sx - 0.5; if (f < 0) f = 0; let i = Math.floor(f); if (i > w - 1) i = w - 1; xs[X] = i; xf[X] = i >= w - 1 ? 0 : f - i; }
  for (let Y = 0; Y < th; Y++) {
    if ((Y & 63) === 0) check(opts);
    let f = (Y + 0.5) * sy - 0.5; if (f < 0) f = 0; let j = Math.floor(f); if (j > h - 1) j = h - 1; const fy = j >= h - 1 ? 0 : f - j, j1 = j + 1 < h ? j + 1 : j;
    for (let X = 0; X < tw; X++) {
      const i = xs[X], i1 = i + 1 < w ? i + 1 : i, fx = xf[X], o = (Y * tw + X) * nch;
      for (let k = 0; k < nch; k++) {
        const a = buf[(j * w + i) * nch + k], b = buf[(j * w + i1) * nch + k], c = buf[(j1 * w + i) * nch + k], d = buf[(j1 * w + i1) * nch + k];
        out[o + k] = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
      }
    }
  }
  return out;
}
export function gaussPyramid(buf, w, h, nch, levels, opts) {
  const P = [{ buf, w, h }];
  for (let l = 1; l < levels; l++) { const p = P[l - 1]; P.push({ buf: reduce(p.buf, p.w, p.h, nch, opts), w: (p.w + 1) >> 1, h: (p.h + 1) >> 1 }); }
  return P;
}
// Laplacian pyramid: band-pass levels, the last one is the low-pass residue. Reconstruct with collapse().
export function laplacianPyramid(buf, w, h, nch, levels, opts) {
  const G = gaussPyramid(buf, w, h, nch, levels, opts), L = [];
  for (let l = 0; l < levels - 1; l++) {
    const up = expand(G[l + 1].buf, G[l + 1].w, G[l + 1].h, nch, G[l].w, G[l].h, opts), a = G[l].buf;
    for (let i = 0; i < a.length; i++) up[i] = a[i] - up[i];
    L.push({ buf: up, w: G[l].w, h: G[l].h });
  }
  L.push(G[levels - 1]);
  return L;
}
export function collapse(L, nch, opts) {
  let cur = L[L.length - 1].buf;
  for (let l = L.length - 2; l >= 0; l--) {
    const up = expand(cur, L[l + 1].w, L[l + 1].h, nch, L[l].w, L[l].h, opts), b = L[l].buf;
    for (let i = 0; i < up.length; i++) up[i] += b[i];
    cur = up;
  }
  return cur;
}

// Guided filter (He et al.) with a one-channel guide I and input p (both Float32 w*h, 0..1). r = box radius, eps = edge threshold.
export function guidedFilter(I, p, w, h, r, eps, opts) {
  const n = w * h, box = a => boxBlurBuf(a, w, h, 1, r, r, 1, opts), cp = a => Float32Array.from(a);
  const mI = box(cp(I)), mp = box(cp(p));
  const Ip = new Float32Array(n), II = new Float32Array(n);
  for (let i = 0; i < n; i++) { Ip[i] = I[i] * p[i]; II[i] = I[i] * I[i]; }
  const mIp = box(Ip), mII = box(II), a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { const vI = mII[i] - mI[i] * mI[i], cov = mIp[i] - mI[i] * mp[i], ai = cov / (vI + eps); a[i] = ai; b[i] = mp[i] - ai * mI[i]; }
  const ma = box(a), mb = box(b), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = ma[i] * I[i] + mb[i];
  return out;
}
