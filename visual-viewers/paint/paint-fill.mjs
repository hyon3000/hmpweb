// Paint: fills. Gradients (linear, radial, angle, reflected, diamond) with colour and transparency stops, built-in
// patterns, and putting any fill picture into a layer through a soft mask (the selection or a flood-fill region).
// Pure: no DOM.
import { readRegion, writeRegion, compositeInto, intersect, layerRect } from './paint-doc.mjs?v=87b894ff';

export const GRADIENTS = Object.freeze([['linear', 'Linear'], ['radial', 'Radial'], ['angle', 'Angle'], ['reflected', 'Reflected'], ['diamond', 'Diamond']]);

// Position 0..1 of point (x, y) along a gradient dragged from (x0, y0) to (x1, y1).
export function gradientT(type, x, y, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1e-9, len = Math.sqrt(len2), px = x - x0, py = y - y0;
  switch (type) {
    case 'radial': return Math.min(1, Math.hypot(px, py) / len);
    case 'angle': { let a = Math.atan2(py, px) - Math.atan2(dy, dx); a = ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); return a / (2 * Math.PI); }
    case 'reflected': return Math.min(1, Math.abs((px * dx + py * dy) / len2));
    case 'diamond': { const u = (px * dx + py * dy) / len2, v = (-px * dy + py * dx) / len2; return Math.min(1, Math.abs(u) + Math.abs(v)); }
    default: return Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
  }
}
// Colour at t of stops [{ t, color: [r,g,b,a] }] (sorted by t), written into out.
export function stopColor(stops, t, out = [0, 0, 0, 0]) {
  if (t <= stops[0].t) { out.splice(0, 4, ...stops[0].color); return out; }
  for (let k = 1; k < stops.length; k++) {
    const b = stops[k];
    if (t <= b.t) {
      const a = stops[k - 1], f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
      // mix in premultiplied colour so fading to transparent does not go grey
      const aa = a.color[3] * (1 - f), ba = b.color[3] * f, al = aa + ba;
      for (let c = 0; c < 3; c++) out[c] = al > 0 ? (a.color[c] * aa + b.color[c] * ba) / al : a.color[c] * (1 - f) + b.color[c] * f;
      out[3] = al;
      return out;
    }
  }
  out.splice(0, 4, ...stops.at(-1).color);
  return out;
}
export const normStops = stops => [...stops].map(s => ({ t: Math.max(0, Math.min(1, +s.t || 0)), color: s.color.map(Number) })).sort((a, b) => a.t - b.t);
// Gradient picture covering document rectangle r. o: { type, x0, y0, x1, y1, stops, reverse, repeat: 'none'|'repeat'|'mirror', dither }
export function renderGradient(r, o) {
  const out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) }, d = out.data, stops = normStops(o.stops), c = [0, 0, 0, 0];
  let seed = 12345;
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) {
    let t = gradientT(o.type || 'linear', r.x + i + 0.5, r.y + j + 0.5, o.x0, o.y0, o.x1, o.y1);
    if (o.repeat === 'repeat' || o.repeat === 'mirror') {
      const raw = o.type === 'linear' || !o.type ? rawLinear(r.x + i + 0.5, r.y + j + 0.5, o) : t;
      t = o.repeat === 'repeat' ? raw - Math.floor(raw) : 1 - Math.abs((raw % 2 + 2) % 2 - 1);
    }
    if (o.reverse) t = 1 - t;
    stopColor(stops, t, c);
    const p = (j * r.w + i) * 4;
    let n = 0;
    if (o.dither !== false) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; n = (seed / 0x7fffffff - 0.5) * 0.9; }
    d[p] = c[0] + n; d[p + 1] = c[1] + n; d[p + 2] = c[2] + n; d[p + 3] = c[3];
  }
  return out;
}
const rawLinear = (x, y, o) => { const dx = o.x1 - o.x0, dy = o.y1 - o.y0; return ((x - o.x0) * dx + (y - o.y0) * dy) / (dx * dx + dy * dy || 1e-9); };

/* ---------- patterns ---------- */
export const PATTERNS = Object.freeze([
  ['checker', 'Checkerboard'], ['stripes-h', 'Horizontal stripes'], ['stripes-v', 'Vertical stripes'], ['stripes-d', 'Diagonal stripes'],
  ['dots', 'Dots'], ['grid', 'Grid'], ['bricks', 'Bricks'], ['crosshatch', 'Crosshatch'], ['diamonds', 'Diamonds'], ['waves', 'Waves'], ['noise', 'Noise']]);
// One tile of a built-in pattern in colours fg and bg ([r,g,b,a]); size = tile size in pixels.
export function makePattern(id, fg, bg, size = 16) {
  const n = Math.max(4, Math.round(size)), t = { width: n, height: n, data: new Uint8ClampedArray(n * n * 4) };
  let seed = 7;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / n;
    let on;
    switch (id) {
      case 'stripes-h': on = v < 0.5; break;
      case 'stripes-v': on = u < 0.5; break;
      case 'stripes-d': on = ((i + j) % n) < n / 2; break;
      case 'dots': on = (u - 0.5) ** 2 + (v - 0.5) ** 2 < 0.09; break;
      case 'grid': on = i === 0 || j === 0; break;
      case 'bricks': { const row = v < 0.5 ? 0 : 1, uu = (u + row * 0.5) % 1; on = j === 0 || j === Math.floor(n / 2) || Math.floor(uu * n) === 0; break; }
      case 'crosshatch': on = i === j || i === n - 1 - j; break;
      case 'diamonds': on = Math.abs(u - 0.5) + Math.abs(v - 0.5) < 0.35; break;
      case 'waves': on = Math.abs(v - 0.5 - 0.25 * Math.sin(u * 2 * Math.PI)) < 0.12; break;
      case 'noise': seed = (seed * 1103515245 + 12345) & 0x7fffffff; on = seed / 0x7fffffff < 0.5; break;
      default: on = (u < 0.5) === (v < 0.5);
    }
    t.data.set(on ? fg : bg, (j * n + i) * 4);
  }
  return t;
}
// The pattern tile repeated over document rectangle r (aligned to the document origin).
export function patternImage(tile, r) {
  const out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) }, W = tile.width, H = tile.height;
  for (let j = 0; j < r.h; j++) {
    const tj = (((r.y + j) % H) + H) % H;
    for (let i = 0; i < r.w; i++) { const ti = (((r.x + i) % W) + W) % W, s = (tj * W + ti) * 4; out.data.set(tile.data.subarray(s, s + 4), (j * r.w + i) * 4); }
  }
  return out;
}
export const solidImage = (r, color) => { const out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) }; for (let o = 0; o < out.data.length; o += 4) out.data.set(color, o); return out; };

/* ---------- putting a fill into a layer ---------- */
// Puts src (a picture of document rectangle r) into layer l through the soft mask (document frame, or null = everywhere)
// and the selection (document frame or null), with opacity and blend. lockAlpha keeps the layer's transparency.
// The layer must already cover r; call history.touch(l, r) first. Returns the changed rectangle or null.
export function putThrough(l, r, src, { mask = null, sel = null, opacity = 1, blend = 'normal', lockAlpha = false } = {}) {
  const c = intersect(r, layerRect(l));
  if (!c) return null;
  const cut = c.x === r.x && c.y === r.y && c.w === r.w && c.h === r.h ? src : readRegion({ x: r.x, y: r.y, width: r.w, height: r.h, data: src.data }, c);
  let m = null;
  if (mask || sel) {
    m = new Uint8Array(c.w * c.h).fill(255);
    for (const s of [mask, sel]) {
      if (!s) continue;
      for (let j = 0; j < c.h; j++) {
        const Y = c.y + j;
        for (let i = 0; i < c.w; i++) {
          const X = c.x + i, v = X >= 0 && Y >= 0 && X < s.width && Y < s.height ? s.data[Y * s.width + X] : 0;
          m[j * c.w + i] = (m[j * c.w + i] * v + 127) / 255 | 0;
        }
      }
    }
  }
  const base = readRegion(l, c), before = lockAlpha ? Uint8ClampedArray.from(base.data) : null;
  compositeInto(base, cut, blend, opacity, m);
  if (lockAlpha) for (let p = 3; p < base.data.length; p += 4) base.data[p] = before[p];
  writeRegion(l, base, c.x, c.y);
  return c;
}
