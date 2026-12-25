// Brush tips: grey-level pictures (0..255 = how much paint a pixel of the tip lays) used by the brush engine instead of a
// round nib. Pure (no DOM): turning a picture into a tip the way Photoshop's "Define Brush Preset" does, the built-in tips,
// and a picture of a tip for thumbnails.
import { resizeArea } from '../../layers/util.mjs?v=f3f2b050';

export const MAX_TIP = 512; // longer side of a kept tip (bigger pictures are scaled down)

// RGBA picture (optionally with a 0..255 mask of the same size, e.g. the selection) -> tip { width, height, data }, or
// null when nothing would paint. Dark and opaque paints fully; white or transparent paints nothing. Empty borders go.
export function tipFromImage(img, { mask = null, maxSide = MAX_TIP } = {}) {
  const { width: w, height: h, data } = img, n = w * h, g = new Uint8ClampedArray(n * 4);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let p = 0; p < n; p++) {
    const o = p * 4, a = data[o + 3] / 255 * (mask ? mask[p] / 255 : 1), lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
    const v = Math.round(255 - (a * lum + (1 - a) * 255));
    g[o] = g[o + 1] = g[o + 2] = v; g[o + 3] = 255;
    if (v >= 4) { const x = p % w, y = (p - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  let crop = { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) };
  for (let y = 0; y < ch; y++) crop.data.set(g.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + cw) * 4), y * cw * 4);
  const k = Math.min(1, maxSide / Math.max(cw, ch));
  if (k < 1) crop = resizeArea(crop, Math.max(1, Math.round(cw * k)), Math.max(1, Math.round(ch * k)));
  const out = new Uint8Array(crop.width * crop.height);
  for (let p = 0; p < out.length; p++) out[p] = crop.data[p * 4];
  return { width: crop.width, height: crop.height, data: out };
}

// A tip as a picture: paint colour c ([r,g,b]) with the tip as its alpha (for thumbnails and the tip picker).
export function tipImage(tip, c = [30, 30, 30]) {
  const n = tip.width * tip.height, d = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < n; p++) { d[p * 4] = c[0]; d[p * 4 + 1] = c[1]; d[p * 4 + 2] = c[2]; d[p * 4 + 3] = tip.data[p]; }
  return { width: tip.width, height: tip.height, data: d };
}

// Does this look like a tip (from storage)?
export const isTip = t => !!t && t.width > 0 && t.height > 0 && t.width <= 4096 && t.height <= 4096 && t.data && t.data.length === t.width * t.height;

/* ---------- built-in tips (drawn here, so nothing is downloaded) ---------- */
function hash(i, j, s) { let n = (i * 374761393 + j * 668265263 + s * 2654435761) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
function noise(x, y, s) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function rnd(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
// A tip of size w x h from f(u, v) -> 0..1 with u, v in -1..1 (4 x 4 samples a pixel, so the edges are smooth).
function draw(w, h, f) {
  const d = new Uint8Array(w * h), q = 4;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let b = 0; b < q; b++) for (let a = 0; a < q; a++) s += f(((x + (a + 0.5) / q) / w) * 2 - 1, ((y + (b + 0.5) / q) / h) * 2 - 1);
    d[y * w + x] = Math.round(255 * Math.max(0, Math.min(1, s / (q * q))));
  }
  return { width: w, height: h, data: d };
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function star(u, v, points = 5, inner = 0.45) {
  const a = Math.atan2(v, u) + Math.PI / 2, r = Math.hypot(u, v), seg = Math.PI * 2 / points, t = ((a % seg) + seg) % seg / seg;
  const k = Math.abs(t - 0.5) * 2; // 1 at the points, 0 between them
  return r <= 0.95 * (inner + (1 - inner) * k ** 1.6) ? 1 : 0;
}
const MAKERS = {
  chalk: () => { const R = rnd(11); const spots = Array.from({ length: 70 }, () => [R() * 2 - 1, R() * 2 - 1, 0.03 + R() * 0.07]);
    return draw(96, 96, (u, v) => {
      const r = Math.hypot(u, v); if (r > 0.98) return 0;
      let c = 1 - smooth(0.7, 0.98, r + (noise(u * 3, v * 3, 5) - 0.5) * 0.25);
      c *= smooth(0.32, 0.62, noise(u * 9 + 3, v * 9, 7) * 0.7 + noise(u * 22, v * 22, 9) * 0.5);
      for (const [x, y, s] of spots) if (Math.hypot(u - x, v - y) < s) c *= 0.25;
      return c;
    }); },
  splatter: () => { const R = rnd(23), dots = [];
    for (let k = 0; k < 34; k++) { const a = R() * Math.PI * 2, d = Math.pow(R(), 0.8) * 0.82; dots.push([Math.cos(a) * d, Math.sin(a) * d, 0.03 + 0.14 * Math.pow(R(), 2.2) * (1 - d * 0.6)]); }
    return draw(128, 128, (u, v) => { for (const [x, y, s] of dots) if (Math.hypot(u - x, v - y) < s) return 1; return 0; }); },
  star: () => draw(96, 96, (u, v) => star(u, v)),
  leaf: () => draw(80, 112, (u, v) => {
    const t = (v + 0.86) / 1.62; // 0 at the tip (top), 1 at the stem end
    if (t < 0 || t > 1) return Math.abs(u) < 0.035 && v > 0.7 && v < 0.98 ? 1 : 0; // the stem
    const half = 0.92 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.9) * (1 - 0.18 * t);
    if (Math.abs(u) > half) return 0;
    const vein = Math.abs(u) < 0.025 + 0.02 * t ? 0.55 : 1, side = Math.abs(Math.abs(u) - (t - 0.15) * 0.9) < 0.02 && t > 0.2 ? 0.75 : 1;
    return vein * side * (0.82 + 0.18 * noise(u * 6, v * 6, 3));
  }),
  grass: () => { const R = rnd(5), blades = Array.from({ length: 6 }, (_, k) => ({ x: -0.7 + k * 0.28 + (R() - 0.5) * 0.12, h: 0.55 + R() * 0.43, w: 0.07 + R() * 0.05, bend: (R() - 0.5) * 0.6 }));
    return draw(96, 128, (u, v) => {
      const y = (1 - v) / 2; // 0 at the bottom, 1 at the top
      for (const b of blades) { if (y > b.h) continue; const t = y / b.h, cx = b.x + b.bend * t * t, half = b.w * (1 - t) ** 0.9; if (Math.abs(u - cx) < half) return 1; }
      return 0;
    }); },
  bristles: () => { const R = rnd(31), lines = Array.from({ length: 22 }, () => ({ x: (R() * 2 - 1) * 0.9, w: 0.015 + R() * 0.04, k: 0.45 + R() * 0.55, len: 0.6 + R() * 0.38 }));
    return draw(96, 64, (u, v) => { let c = 0; for (const l of lines) if (Math.abs(u - l.x) < l.w && Math.abs(v) < l.len) c = Math.max(c, l.k * (1 - smooth(l.len * 0.7, l.len, Math.abs(v)))); return c; }); },
  heart: () => draw(96, 96, (u, v) => { const x = u * 1.15, y = -v * 1.15 + 0.15; return (x * x + y * y - 0.55) ** 3 - x * x * y * y * y <= 0 ? 1 : 0; }),
};
export const BUILTIN_TIPS = Object.freeze([
  { id: 'chalk', name: 'Chalk', spacing: 0.18 }, { id: 'bristles', name: 'Dry brush', spacing: 0.1 }, { id: 'splatter', name: 'Splatter', spacing: 0.4 },
  { id: 'star', name: 'Star', spacing: 1 }, { id: 'heart', name: 'Heart', spacing: 1 }, { id: 'leaf', name: 'Leaf', spacing: 0.45 }, { id: 'grass', name: 'Grass', spacing: 0.25 },
]);
const made = new Map();
// The built-in tip with this id ({ id, name, spacing, width, height, data }), drawn on first use; null if unknown.
export function builtinTip(id) {
  if (made.has(id)) return made.get(id);
  const b = BUILTIN_TIPS.find(t => t.id === id);
  if (!b) return null;
  const t = { ...b, builtin: true, ...MAKERS[id]() };
  made.set(id, t);
  return t;
}
