// Small private steps shared by the scene pack files: smoothstep, screen blending, a smooth noise grid, a transposed copy.
import { makeNoise, clamp } from './core.mjs?v=7a922d3f';

export const sm = (a, b, x) => { const t = clamp((x - a) / (b - a || 1e-9), 0, 1); return t * t * (3 - 2 * t); };
// "Screen" light (r,g,b 0..255) onto the straight pixel at i with strength k (0..1); transparent pixels stay transparent.
export function screenPx(d, i, r, g, b, k) {
  if (k <= 0) return;
  k *= d[i + 3] / 255; if (k <= 0) return;
  if (k > 1) k = 1;
  d[i] = 255 - (255 - d[i]) * (1 - k * r / 255); d[i + 1] = 255 - (255 - d[i + 1]) * (1 - k * g / 255); d[i + 2] = 255 - (255 - d[i + 2]) * (1 - k * b / 255);
}
// Mix a colour into the pixel at i by k (0..1), alpha kept.
export function mixPx(d, i, r, g, b, k) {
  if (k <= 0) return;
  if (k > 1) k = 1;
  d[i] += (r - d[i]) * k; d[i + 1] += (g - d[i + 1]) * k; d[i + 2] += (b - d[i + 2]) * k;
}
// A smooth seeded noise field of fbm detail about `scale` px wide, stored on a coarse grid and read back with bilinear mixing.
export function noiseGrid(w, h, scale, seed, oct = 4) {
  const n = makeNoise(seed | 0), step = Math.max(1, Math.floor(scale / 10)), gw = Math.ceil(w / step) + 2, gh = Math.ceil(h / step) + 2, g = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) g[y * gw + x] = n.fbm(x * step / scale + 11.3, y * step / scale + 5.7, oct);
  return (x, y) => {
    const fx = x / step, fy = y / step, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, i = y0 * gw + x0;
    return (g[i] * (1 - tx) + g[i + 1] * tx) * (1 - ty) + (g[i + gw] * (1 - tx) + g[i + gw + 1] * tx) * ty;
  };
}
export function transpose(img) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, o = (x * h + y) * 4; out[o] = d[i]; out[o + 1] = d[i + 1]; out[o + 2] = d[i + 2]; out[o + 3] = d[i + 3]; }
  return { width: h, height: w, data: out };
}
export const unit = img => Math.max(1, Math.min(img.width, img.height) / 700);   // 1 at a 1000x700 picture: scales pixel sizes
