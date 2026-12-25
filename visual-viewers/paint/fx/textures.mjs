// Procedural surfaces shared by the effect packs (Texturizer, Rough pastels, Underpainting, Conté crayon, Note paper, ...).
// One implementation: every pack that needs canvas, burlap, brick, sandstone or paper takes it from here.
//   texture(kind, w, h, { scale = 100, seed = 1 }) -> Float32Array of w*h heights, 0..1 (scale in %, 100 = natural size)
//   relief(img, heights, { amount = 50, angle = 135, invert = false }) -> new img, lit as if printed on that surface
//     amount 0..100 %, angle = light direction in degrees (0 = from the right, 90 = from the top, counter-clockwise)
import { makeNoise, hash2 } from './core.mjs?v=7a922d3f';

export const TEXTURES = Object.freeze(['canvas', 'burlap', 'brick', 'sandstone', 'paper']);

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// a woven cloth: threads of period p px going over and under each other; jitter and gaps make it rougher (burlap)
function weave(out, w, h, p, n, rough, seed) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const jx = rough ? n(x / (p * 4), y / (p * 4) + 7.3) * p * 0.35 * rough : 0, jy = rough ? n(x / (p * 4) + 3.1, y / (p * 4)) * p * 0.35 * rough : 0;
    const X = x + jx, Y = y + jy, i = Math.floor(X / p), j = Math.floor(Y / p), u = X / p - i, v = Y / p - j;
    const width = rough ? 0.8 - 0.25 * rough * hash2(i, 0, seed) : 0.9, widthV = rough ? 0.8 - 0.25 * rough * hash2(0, j, seed + 1) : 0.9;
    const hor = Math.sqrt(Math.max(0, 1 - ((v - 0.5) / (width / 2)) ** 2)), ver = Math.sqrt(Math.max(0, 1 - ((u - 0.5) / (widthV / 2)) ** 2));
    const top = (i + j) & 1 ? hor : ver, under = (i + j) & 1 ? ver : hor;
    out[y * w + x] = Math.max(top * (0.75 + 0.25 * Math.sin(Math.PI * ((i + j) & 1 ? u : v))), under * 0.55) * (0.92 + 0.08 * n(x / 3, y / 3));
  }
}

export function texture(kind, w, h, { scale = 100, seed = 1 } = {}) {
  w = Math.max(1, w | 0); h = Math.max(1, h | 0);
  const out = new Float32Array(w * h), s = Math.max(0.1, (+scale || 100) / 100), n = makeNoise(seed | 0);
  if (kind === 'canvas') weave(out, w, h, 5 * s, n, 0, seed);
  else if (kind === 'burlap') weave(out, w, h, 11 * s, n, 1, seed);
  else if (kind === 'brick') {
    const bw = 64 * s, bh = 26 * s, m = Math.max(1, 3 * s), bevel = Math.max(1, 2 * s);
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y / bh), fy = y - row * bh, off = row & 1 ? bw / 2 : 0;
      for (let x = 0; x < w; x++) {
        const col = Math.floor((x + off) / bw), fx = x + off - col * bw;
        const edge = Math.min(fx, bw - fx, fy, bh - fy) - m / 2;            // distance into the brick from its mortar line
        const face = 0.82 + 0.12 * hash2(col, row, seed) + 0.06 * n.fbm(x / (6 * s), y / (6 * s), 3);
        out[y * w + x] = edge <= 0 ? 0.15 + 0.05 * n(x / 2, y / 2) : 0.15 + (face - 0.15) * smooth(0, bevel, edge);
      }
    }
  } else if (kind === 'sandstone') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = 0.5 + 0.45 * n.fbm(x / (9 * s), y / (9 * s), 5, 0.55) + 0.05 * (hash2(x, y, seed) - 0.5);
  } else {                                                                      // 'paper': fine tooth plus a few fibres
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const fibre = Math.abs(n(x / (14 * s) + n(y / (40 * s), 1.7) * 2, y / (2.5 * s)));
      out[y * w + x] = 0.55 + 0.25 * n.fbm(x / (2.2 * s), y / (2.2 * s), 3) + 0.2 * (1 - smooth(0, 0.08, fibre)) * 0.5;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = out[i] < 0 ? 0 : out[i] > 1 ? 1 : out[i];
  return out;
}

export function relief(img, heights, { amount = 50, angle = 135, invert = false } = {}) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length);
  const k = Math.max(0, Math.min(100, +amount || 0)) / 100, a = ((+angle || 0) * Math.PI) / 180, el = Math.PI / 4;
  const lx = Math.cos(a) * Math.cos(el), ly = -Math.sin(a) * Math.cos(el), lz = Math.sin(el), depth = 6 * k, sgn = invert ? -1 : 1;
  const H = (x, y) => heights[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * depth * sgn, dy = (H(x, y + 1) - H(x, y - 1)) * depth * sgn;
    const len = Math.hypot(dx, dy, 1), shade = 1 + (-dx * lx - dy * ly) / (len * lz);   // 1 on a flat surface; slopes facing the light brighten, others darken, so the average brightness stays
    const f = 1 + k * (shade - 1), i = (y * w + x) * 4;
    out[i] = d[i] * f; out[i + 1] = d[i + 1] * f; out[i + 2] = d[i + 2] * f; out[i + 3] = d[i + 3];
  }
  return { width: w, height: h, data: out };
}
