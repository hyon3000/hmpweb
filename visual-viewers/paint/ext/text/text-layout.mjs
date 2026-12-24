// Paint text: the pure maths of the advanced text options (no DOM, so Node can test it).
//   fx = the extra settings kept on a text layer (layer.text.fx): tracking, leading, scales, baseline shift, kerning,
//   outline, warp and the path the text runs along. Text without fx (or with all defaults) is drawn by Paint's own simple code.

export const WARP_STYLES = Object.freeze([
  ['none', 'None'], ['arc', 'Arc'], ['arch', 'Arch'], ['bulge', 'Bulge'], ['flag', 'Flag'], ['wave', 'Wave'], ['fish', 'Fish'],
  ['rise', 'Rise'], ['inflate', 'Inflate'], ['squeeze', 'Squeeze'], ['twist', 'Twist']]);

export const defaultFx = () => ({
  tracking: 0,            // letter spacing in 1/1000 of the font size (Photoshop's unit)
  leading: 125,           // line height in % of the font size (125 = Paint's classic line height)
  hscale: 100, vscale: 100, // horizontal and vertical scale of the letters, %
  baseline: 0,            // baseline shift in px (up is positive)
  kerning: 'metric',      // 'metric' (the font's own pairs), 'none', ('manual' = metric plus kernPairs)
  kernPairs: '',          // manual pairs, e.g. "AV:-80, To:-40" (1/1000 em)
  outline: { on: false, width: 2, color: [0, 0, 0, 255], pos: 'outside', fill: true },
  warp: { style: 'none', bend: 50, hdist: 0, vdist: 0 },
  path: null,             // { points: [[x, y], ...] (flattened, picture pixels), closed, offset (px), reverse }
});

// Settings with every missing field filled in; never changes its input.
export function normFx(fx) {
  const d = defaultFx(), o = fx || {};
  return { ...d, ...o, outline: { ...d.outline, ...(o.outline || {}) }, warp: { ...d.warp, ...(o.warp || {}) } };
}
const num = (v, d) => (Number.isFinite(+v) ? +v : d);
// true when the text needs the advanced renderer (anything differs from the simple text)
export function hasAdvanced(t) {
  const f = t?.fx; if (!f) return false;
  const n = normFx(f);
  return !!(n.path || n.outline.on || n.warp.style !== 'none' && num(n.warp.bend, 0) !== 0 || n.warp.style !== 'none' && (num(n.warp.hdist, 0) || num(n.warp.vdist, 0)) ||
    num(n.tracking, 0) || num(n.leading, 125) !== 125 || num(n.hscale, 100) !== 100 || num(n.vscale, 100) !== 100 || num(n.baseline, 0) || n.kerning === 'none' || (n.kerning === 'manual' && n.kernPairs.trim()));
}

// "AV:-80, To:-40" -> Map('AV' -> -80, 'To' -> -40); bad entries are skipped
export function parseKernPairs(str) {
  const m = new Map();
  for (const part of String(str || '').split(/[,;\n]+/)) {
    const k = /^\s*(\S{2})\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*$/u.exec(part); if (!k) continue;
    const chars = [...k[1]]; if (chars.length !== 2) continue;
    m.set(k[1], +k[2]);
  }
  return m;
}

// Letter positions of one line. measure(str) = the width of str in the font (with the font's kerning when it is on).
// Returns { glyphs: [{ ch, x, w }], width }. x is the left edge of the letter; widths include hscale, tracking and kerning.
export function layoutLine(line, measure, fx, size) {
  const f = normFx(fx), hs = num(f.hscale, 100) / 100, track = num(f.tracking, 0) / 1000 * size, pairs = f.kerning === 'manual' ? parseKernPairs(f.kernPairs) : null;
  const chars = [...String(line)], glyphs = []; let manual = 0, prev = 0, str = '';
  for (let i = 0; i < chars.length; i++) {
    str += chars[i];
    const upto = measure(str), single = measure(chars[i]);
    if (pairs && i > 0) manual += (pairs.get(chars[i - 1] + chars[i]) || 0) / 1000 * size;
    // the width of this letter alone, plus the kerning the font applies between it and the one before
    const x = (upto - single) * hs + i * track + manual;
    glyphs.push({ ch: chars[i], x, w: single * hs });
    prev = upto;
  }
  return { glyphs, width: prev * hs + chars.length * track + manual };
}

/* ----- text along a path ----- */
// poly: [[x, y], ...]. Returns { at(s) -> { x, y, a }, length }: the point and the direction (radians) s px along the path.
export function pathSampler(poly, closed = false, reverse = false) {
  let pts = poly.map(p => [p[0], p[1]]); if (reverse) pts = pts.reverse();
  if (closed && pts.length > 1) pts.push(pts[0]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const length = cum.at(-1) || 0;
  const at = s => {
    if (pts.length < 2 || !length) return { x: pts[0]?.[0] || 0, y: pts[0]?.[1] || 0, a: 0, off: true };
    const off = !closed && (s < 0 || s > length);
    if (closed) s = ((s % length) + length) % length;
    let lo = 0, hi = cum.length - 1;
    const c = Math.max(0, Math.min(length, s));
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= c) lo = mid; else hi = mid; }
    const seg = cum[hi] - cum[lo] || 1, k = (c - cum[lo]) / seg, a = Math.atan2(pts[hi][1] - pts[lo][1], pts[hi][0] - pts[lo][0]);
    // beyond the ends the text carries on in a straight line
    const extra = s < 0 ? s : s > length ? s - length : 0, base = [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * k, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * k];
    return { x: base[0] + Math.cos(a) * extra, y: base[1] + Math.sin(a) * extra, a, off };
  };
  return { at, length };
}

// Places the letters of one line along a path: [{ ch, x, y, a, w }] (x, y = the letter's baseline centre).
export function glyphsOnPath(glyphs, sampler, offset = 0) {
  return glyphs.map(g => { const p = sampler.at(offset + g.x + g.w / 2); return { ch: g.ch, w: g.w, x: p.x, y: p.y, a: p.a, off: p.off }; });
}

/* ----- warp ----- */
// Where the point (x, y) of a w x h box (centre = origin) goes. bend, hdist, vdist in -100..100 (%).
export function warpPoint(style, bendPct, hdPct, vdPct, x, y, w, h) {
  const b = bendPct / 100, u = w ? (2 * x) / w : 0, v = h ? (2 * y) / h : 0, hw = w / 2, hh = h / 2;
  let X = x, Y = y;
  switch (style) {
    case 'arc': {        // the whole box bends round a circle
      if (Math.abs(b) < 1e-4) break;
      const A = b * Math.PI, R = w / A, phi = x / R, r = R - y; // a positive bend arches upwards (the ends go down), like Photoshop
      X = r * Math.sin(phi); Y = R - r * Math.cos(phi); break;
    }
    case 'arch': Y = y - b * w * 0.22 * (1 - u * u); break; // the baseline arches, the letters keep their shape
    case 'bulge': Y = y * (1 + b * 0.9 * (1 - u * u)); break;
    case 'flag': Y = y + b * hh * 0.9 * Math.sin(u * Math.PI); break;
    case 'wave': Y = y + b * hh * 0.7 * Math.sin(u * Math.PI * 2); break;
    case 'fish': Y = y * (1 + b * 0.9 * (1 - u * u)) - b * w * 0.08 * (1 - u * u); X = x * (1 + 0.05 * b * (1 - v * v)); break;
    case 'rise': Y = y * (1 + 0.8 * b * u) - b * hh * 0.5 * (u + 1); break;
    case 'inflate': X = x * (1 + 0.45 * b * (1 - v * v)); Y = y * (1 + 0.9 * b * (1 - u * u)); break;
    case 'squeeze': X = x * (1 - 0.45 * b * (1 - v * v)); Y = y * (1 - 0.9 * b * (1 - u * u)); break;
    case 'twist': { const a = b * 0.9 * (1 - (u * u + v * v) / 2) * Math.PI / 2; X = x * Math.cos(a) - y * Math.sin(a); Y = x * Math.sin(a) + y * Math.cos(a); break; }
    default: break;
  }
  // distortion: perspective-like stretching of the result
  const hd = hdPct / 100, vd = vdPct / 100;
  if (hd) Y *= 1 + 0.5 * hd * u;
  if (vd) X *= 1 + 0.5 * vd * v;
  return [X, Y];
}

// The picture img ({ width, height, data RGBA }) warped. Returns { img, ox, oy }: the new picture and where its corner lies
// relative to the old one's corner. Done by finding, for every new pixel, the old point that lands on it.
export function warpImage(img, { style, bend = 50, hdist = 0, vdist = 0 }) {
  if (!style || style === 'none' || !(bend || hdist || vdist)) return { img, ox: 0, oy: 0 };
  const w = img.width, h = img.height, F = (x, y) => warpPoint(style, bend, hdist, vdist, x, y, w, h);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let j = 0; j <= 32; j++) for (let i = 0; i <= 48; i++) {
    const [X, Y] = F((i / 48 - 0.5) * w, (j / 32 - 0.5) * h);
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
  }
  const ox = Math.floor(x0 + w / 2) - 1, oy = Math.floor(y0 + h / 2) - 1; // whole pixels: the new corner relative to the old corner
  x0 = ox - w / 2; y0 = oy - h / 2;
  const W = Math.min(4096, Math.ceil(x1 + w / 2) + 1 - ox), H = Math.min(4096, Math.ceil(y1 + h / 2) + 1 - oy), out = new Uint8ClampedArray(W * H * 4), src = img.data;
  const px = (ix, iy, c) => (ix < 0 || iy < 0 || ix >= w || iy >= h) ? 0 : src[(iy * w + ix) * 4 + c];
  const eps = 0.5;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const tx = x0 + i + 0.5, ty = y0 + j + 0.5; let x = tx, y = ty, ok = false;
    for (let it = 0; it < 8; it++) {
      const [fx, fy] = F(x, y), ex = tx - fx, ey = ty - fy;
      if (Math.abs(ex) < 0.05 && Math.abs(ey) < 0.05) { ok = true; break; }
      const [ax, ay] = F(x + eps, y), [bx, by] = F(x, y + eps);
      const a = (ax - fx) / eps, c = (ay - fy) / eps, b = (bx - fx) / eps, d = (by - fy) / eps, det = a * d - b * c;
      if (Math.abs(det) < 1e-6) break;
      x += (d * ex - b * ey) / det; y += (-c * ex + a * ey) / det;
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
    }
    if (!ok) { const [fx, fy] = F(x, y); ok = Math.abs(tx - fx) < 0.5 && Math.abs(ty - fy) < 0.5; }
    if (!ok) continue;
    const sx = x + w / 2 - 0.5, sy = y + h / 2 - 0.5, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
    if (ix < -1 || iy < -1 || ix >= w || iy >= h) continue;
    // premultiplied bilinear
    let r = 0, g = 0, bl = 0, al = 0;
    for (let q = 0; q < 4; q++) {
      const dx = q & 1, dy = q >> 1, wgt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy); if (!wgt) continue;
      const a = px(ix + dx, iy + dy, 3) / 255; r += px(ix + dx, iy + dy, 0) * a * wgt; g += px(ix + dx, iy + dy, 1) * a * wgt; bl += px(ix + dx, iy + dy, 2) * a * wgt; al += a * wgt;
    }
    if (al <= 0) continue;
    const o = (j * W + i) * 4; out[o] = r / al; out[o + 1] = g / al; out[o + 2] = bl / al; out[o + 3] = al * 255;
  }
  return { img: { width: W, height: H, data: out }, ox, oy };
}
