// Synthetic pictures and small measuring helpers shared by the node test, the browser test and the sheet maker. Not part of the library.
import { rng } from '../fx/core.mjs?v=7a922d3f';

export const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// A subject with an antialiased edge (coverage 0..1) on a textured, gradient background.
export function scene(w, h, kind = 'disc', seed = 5) {
  const r = rng(seed), truth = new Float32Array(w * h), cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.3;
  const cover = (x, y) => {
    if (kind === 'disc') return 1 - smooth(R - 0.7, R + 0.7, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
    // a simple figure: head, body, two arms, two legs
    const sd = (px, py) => {
      const head = Math.hypot(px - cx, py - (cy - R * 1.15)) - R * 0.38;
      const body = Math.max(Math.abs(px - cx) - R * 0.38, Math.abs(py - cy + R * 0.2) - R * 0.62);
      const armL = Math.max(Math.abs(px - (cx - R * 0.62)) - R * 0.13, Math.abs(py - cy + R * 0.3) - R * 0.5), armR = Math.max(Math.abs(px - (cx + R * 0.62)) - R * 0.13, Math.abs(py - cy + R * 0.3) - R * 0.5);
      const legL = Math.max(Math.abs(px - (cx - R * 0.2)) - R * 0.15, Math.abs(py - cy - R * 0.85) - R * 0.55), legR = Math.max(Math.abs(px - (cx + R * 0.2)) - R * 0.15, Math.abs(py - cy - R * 0.85) - R * 0.55);
      return Math.min(head, body, armL, armR, legL, legR);
    };
    return 1 - smooth(-0.7, 0.7, sd(x + 0.5, y + 0.5));
  };
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x, i = p * 4, a = cover(x, y); truth[p] = a;
    const tex = (Math.sin(x * 0.35) * Math.cos(y * 0.27) + (r() - 0.5)) * 12;
    const bg = [60 + 110 * x / w + tex, 110 + 60 * y / h + tex, 170 - 70 * x / w + tex];
    const fg = kind === 'disc' ? [215 + tex, 90 + tex * 0.8, 60 + tex] : [225 + tex, 190 + tex, 70 + tex];
    for (let c = 0; c < 3; c++) d[i + c] = bg[c] * (1 - a) + fg[c] * a;
    d[i + 3] = 255;
  }
  return { img: { width: w, height: h, data: d }, truth };
}
export function iou(mask, truth, thr = 128) {
  let a = 0, b = 0;
  for (let i = 0; i < truth.length; i++) { const m = mask[i] >= thr, t = truth[i] >= 0.5; if (m && t) a++; if (m || t) b++; }
  return a / Math.max(1, b);
}
export const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; } return m; };
export const meanDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
// Sharpness: mean gradient magnitude of the luma inside a rectangle.
export function sharpness(im, x0 = 0, y0 = 0, x1 = im.width, y1 = im.height) {
  const { width: w, data: d } = im; let s = 0, n = 0; const L = (x, y) => { const i = (y * w + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
  for (let y = y0 + 1; y < y1 - 1; y++) for (let x = x0 + 1; x < x1 - 1; x++) { const gx = L(x + 1, y) - L(x - 1, y), gy = L(x, y + 1) - L(x, y - 1); s += Math.hypot(gx, gy); n++; }
  return s / n;
}
// A detailed procedural picture that can be sampled at any real position (so tests can make shifted / turned copies without resampling error).
export function detail(seed = 3) {
  const r = rng(seed), waves = Array.from({ length: 14 }, () => ({ fx: (r() - 0.5) * 0.5, fy: (r() - 0.5) * 0.5, ph: r() * 6.28, a: 0.4 + r() * 0.6, c: [r(), r(), r()] }));
  return (x, y) => { const o = [128, 128, 128]; for (const k of waves) { const v = k.a * Math.sin(k.fx * x + k.fy * y + k.ph + 0.002 * (x * y) / 100); for (let c = 0; c < 3; c++) o[c] += 60 * v * (0.3 + k.c[c]); } return o; };
}
