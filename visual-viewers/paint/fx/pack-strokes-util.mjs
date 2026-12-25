// Small private helpers of the strokes pack: line (stroke) smoothing in four directions, streak textures, luma planes.
// Everything else comes from core.mjs, textures.mjs and the other filter files.
import { hash2, gaussBuf, check } from './core.mjs?v=7a922d3f';

export const smooth = (a, b, x) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };
// stroke directions as (dx, dy) in picture coordinates (y points down): '/' rises to the right
export const DIRS = { horizontal: [1, 0], vertical: [0, 1], 'right diagonal': [1, -1], 'left diagonal': [1, 1] };

export function lumaPlane(d) {
  const n = d.length >> 2, L = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return L;
}
export function blurPlane(P, w, h, sigma, opts) { return sigma > 0.3 ? gaussBuf(P, w, h, 1, sigma, sigma, opts) : P; }

// Box-smooth buf (nch interleaved channels, edges extended along the line) along the direction (dx, dy), radius r. In place.
export function lineBlur(buf, w, h, nch, r, dx, dy, opts) {
  r = Math.round(r);
  if (r < 1) return buf;
  const maxLen = dx && dy ? Math.min(w, h) : dx ? w : h;
  const tmp = new Float32Array(maxLen * nch), P = new Float64Array((maxLen + 1) * nch), starts = new Set();
  const add = (x, y) => { if (x - dx < 0 || x - dx >= w || y - dy < 0 || y - dy >= h) starts.add(y * w + x); };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y++) { add(0, y); add(w - 1, y); }
  let cnt = 0;
  for (const s of starts) {
    if ((++cnt & 1023) === 0) check(opts);
    let x = s % w, y = (s - x) / w, n = 0;
    while (x >= 0 && x < w && y >= 0 && y < h) {
      const o = (y * w + x) * nch;
      for (let c = 0; c < nch; c++) { const v = buf[o + c]; tmp[n * nch + c] = v; P[(n + 1) * nch + c] = P[n * nch + c] + v; }
      n++; x += dx; y += dy;
    }
    const k = 1 / (2 * r + 1);
    x = s % w; y = (s - x) / w;
    for (let i = 0; i < n; i++, x += dx, y += dy) {
      const lo = i - r, hi = i + r, loC = lo < 0 ? 0 : lo, hiC = hi > n - 1 ? n - 1 : hi, o = (y * w + x) * nch;
      for (let c = 0; c < nch; c++) {
        let sum = P[(hiC + 1) * nch + c] - P[loC * nch + c];
        if (lo < 0) sum += -lo * tmp[c];
        if (hi > n - 1) sum += (hi - (n - 1)) * tmp[(n - 1) * nch + c];
        buf[o + c] = sum * k;
      }
    }
  }
  return buf;
}

// A streak texture: random noise smoothed along a direction, scaled to about unit spread (mean 0). Long streaks = long strokes.
export function streak(w, h, len, dir, seed, opts, thick = 0) {
  const n = new Float32Array(w * h), [dx, dy] = DIRS[dir] || DIRS.horizontal;
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++) n[o + x] = hash2(x, y, seed) - 0.5;
  const r = Math.max(0, Math.round(len / 2));
  lineBlur(n, w, h, 1, r, dx, dy, opts);
  if (thick > 0) lineBlur(n, w, h, 1, thick, dy, -dx || 0, opts);
  const N = (2 * r + 1) * (thick > 0 ? 2 * thick + 1 : 1), k = Math.sqrt(N) / 0.2887;
  for (let i = 0; i < n.length; i++) n[i] *= k;
  return n;
}

// gradient size of a plane (Sobel, taps `step` pixels apart), edges extended
export function sobelMag(L, w, h, step, opts) {
  const out = new Float32Array(w * h), s = Math.max(1, Math.round(step));
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    const ym = (y - s < 0 ? 0 : y - s) * w, y0 = y * w, yp = (y + s >= h ? h - 1 : y + s) * w;
    for (let x = 0; x < w; x++) {
      const xm = x - s < 0 ? 0 : x - s, xp = x + s >= w ? w - 1 : x + s;
      const a = L[ym + xm], b = L[ym + x], c = L[ym + xp], d = L[y0 + xm], f = L[y0 + xp], g = L[yp + xm], hh = L[yp + x], i = L[yp + xp];
      const gx = (c + 2 * f + i) - (a + 2 * d + g), gy = (g + 2 * hh + i) - (a + 2 * b + c);
      out[y0 + x] = Math.sqrt(gx * gx + gy * gy) * 0.25;
    }
  }
  return out;
}
