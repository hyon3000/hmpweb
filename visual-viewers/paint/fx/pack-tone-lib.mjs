// Private helpers of the tone pack (colour grading steps shared by its looks). Everything else is called from the existing filters.
// PRIVATE: grade, vignette, scanlines, dust, matchLuma, mixInto, grain, hueOf. May be unified with HMP's own adjustments later.
import { clamp, luma, parseColor, rgb2hsl, hsl2rgb, eachRow, check, rng, overPx } from './core.mjs?v=7a922d3f';
import { impl as noiseImpl } from './noise.mjs?v=b7103246';

export const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const hexOf = c => '#' + c.map(n => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0')).join('');
export const hslColor = (h, s, l) => hsl2rgb(h, clamp(s, 0, 1), clamp(l, 0, 1));
export { parseColor, rgb2hsl };

// Hue (degrees, 0..360) of a pixel; -1 for greys. No allocation.
export function hueOf(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return -1;
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}

// Film grain through the library's Add noise (grey, gaussian, seeded).
export function grain(img, amount, seed, opts) {
  return amount > 0 ? noiseImpl['add-noise'](img, { amount, distribution: 'gaussian', mono: true, seed }, opts) : img;
}

// out = orig + (res - orig) * k, in place on res (colour only). k = 1 leaves res alone.
export function mixInto(res, orig, k) {
  if (k >= 1) return res;
  const d = res.data, o = orig.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = o[i] + (d[i] - o[i]) * k; d[i + 1] = o[i + 1] + (d[i + 1] - o[i + 1]) * k; d[i + 2] = o[i + 2] + (d[i + 2] - o[i + 2]) * k; }
  return res;
}

// Give each pixel of res the brightness it has in ref (same hue), so toning keeps the contrast of the picture.
export function matchLuma(res, ref) {
  const d = res.data, r = ref.data;
  for (let i = 0; i < d.length; i += 4) {
    const want = luma(r[i], r[i + 1], r[i + 2]), have = luma(d[i], d[i + 1], d[i + 2]);
    if (have < 0.5) { d[i] = d[i + 1] = d[i + 2] = want; continue; }
    const k = Math.min(want / have, 4);
    d[i] = Math.min(255, d[i] * k); d[i + 1] = Math.min(255, d[i + 1] * k); d[i + 2] = Math.min(255, d[i + 2] * k);
  }
  return res;
}

// One-pass colour grade.
//  curves: [{ g, c }] for R, G, B: gamma (>1 brightens) and contrast (0 none, >0 S-curve, <0 flatter)
//  black / white: output of the darkest / lightest tone; sat: saturation factor; mix: 0..1 blend with the original
//  sh / hi: { c: [r,g,b], a } tint added to shadows / highlights (luma neutral); bal: -1..1 moves the split point
export function grade(img, opts, s) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length);
  const cv = s.curves || [{}, {}, {}], black = s.black || 0, white = s.white == null ? 255 : s.white, sat = s.sat == null ? 1 : s.sat, mix = s.mix == null ? 1 : s.mix;
  const lut = new Float32Array(768);
  for (let c = 0; c < 3; c++) {
    const g = cv[c].g || 1, k = cv[c].c || 0;
    for (let i = 0; i < 256; i++) {
      let t = Math.pow(i / 255, 1 / g);
      if (k > 0) t += (smooth(t) - t) * k; else if (k < 0) t = 0.5 + (t - 0.5) * (1 + k);
      lut[c * 256 + i] = black + clamp(t, 0, 1) * (white - black);
    }
  }
  const tint = t => { if (!t || !t.a) return null; const L = luma(...t.c); return [(t.c[0] - L) * t.a, (t.c[1] - L) * t.a, (t.c[2] - L) * t.a]; };
  const sd = tint(s.sh), hd = tint(s.hi), ws = new Float32Array(256), m = 0.5 + (s.bal || 0) * 0.35;
  for (let i = 0; i < 256; i++) ws[i] = 1 - smooth((i / 255 - m) + 0.5);          // 1 in the shadows, 0 in the highlights
  for (let y = 0; y < h; y++) {
    if (y % 64 === 0) check(opts);
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      let r = lut[d[i]], g = lut[256 + d[i + 1]], b = lut[512 + d[i + 2]];
      const L = luma(r, g, b);
      if (sat !== 1) { r = L + (r - L) * sat; g = L + (g - L) * sat; b = L + (b - L) * sat; }
      if (sd || hd) {
        const a = ws[L < 0 ? 0 : L > 255 ? 255 : L | 0], bb = 1 - a;
        if (sd) { r += sd[0] * a; g += sd[1] * a; b += sd[2] * a; }
        if (hd) { r += hd[0] * bb; g += hd[1] * bb; b += hd[2] * bb; }
      }
      if (mix < 1) { r = d[i] + (r - d[i]) * mix; g = d[i + 1] + (g - d[i + 1]) * mix; b = d[i + 2] + (b - d[i + 2]) * mix; }
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = d[i + 3];
    }
  }
  return { width: w, height: h, data: out };
}

// Darken (or tint) toward the corners. amount 0..1, size 0..1 (bigger = starts further out), round: 0 follows the picture, 1 circular.
export function vignette(img, opts, amount, size = 0.5, color = [0, 0, 0], round = 0) {
  if (amount <= 0) return img;
  const { width: w, height: h } = img, d = img.data, out = new Uint8ClampedArray(d), cx = (w - 1) / 2, cy = (h - 1) / 2;
  const big = Math.max(w, h) / 2, rx = w / 2 + (big - w / 2) * round, ry = h / 2 + (big - h / 2) * round;
  const a0 = 0.1 + 0.8 * size, a1 = a0 + 0.55, inv = 1 / Math.SQRT2, nx = new Float32Array(w);
  for (let x = 0; x < w; x++) { const v = (x - cx) / rx; nx[x] = v * v; }
  eachRow(h, opts, y => {
    const vy = (y - cy) / ry, vy2 = vy * vy;
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const t = smooth((Math.sqrt(nx[x] + vy2) * inv - a0) / (a1 - a0)) * amount;
      if (t <= 0) continue;
      out[i] = d[i] + (color[0] - d[i]) * t; out[i + 1] = d[i + 1] + (color[1] - d[i + 1]) * t; out[i + 2] = d[i + 2] + (color[2] - d[i + 2]) * t;
    }
  });
  return { width: w, height: h, data: out };
}

// Dark scan lines: every `period` rows get darker by `strength`.
export function scanlines(img, opts, strength, period = 3) {
  if (strength <= 0) return img;
  const { width: w, height: h } = img, out = new Uint8ClampedArray(img.data), k = 1 - strength;
  eachRow(h, opts, y => { if (y % period !== 0) return; for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) { out[i] *= k; out[i + 1] *= k; out[i + 2] *= k; } });
  return { width: w, height: h, data: out };
}

// Old-film dust and scratches (seeded): pale and dark specks, thin vertical scratches. amount 0..100.
export function dust(img, amount, seed) {
  if (amount <= 0) return img;
  const { width: w, height: h } = img, out = new Uint8ClampedArray(img.data), r = rng(seed * 31 + 7), sc = Math.max(1, Math.min(w, h) / 700);
  const specks = Math.round(amount / 100 * w * h / 40000), lines = Math.round(amount / 100 * w / 120);
  for (let n = 0; n < specks; n++) {
    const x = r() * w, y = r() * h, rad = (0.5 + r() * r() * 2.2) * sc, pale = r() < 0.7, v = pale ? 235 : 20, al = 0.35 + r() * 0.5;
    for (let yy = Math.max(0, Math.floor(y - rad)); yy <= Math.min(h - 1, Math.ceil(y + rad)); yy++)
      for (let xx = Math.max(0, Math.floor(x - rad)); xx <= Math.min(w - 1, Math.ceil(x + rad)); xx++) {
        const dd = Math.hypot(xx - x, yy - y) / rad;
        if (dd < 1) overPx(out, (yy * w + xx) * 4, v, v, v, al * (1 - dd * dd));
      }
  }
  for (let n = 0; n < lines; n++) {
    const x0 = r() * w, y0 = r() * h, len = (0.1 + r() * 0.5) * h, drift = (r() - 0.5) * 0.02, al = 0.2 + r() * 0.3, pale = r() < 0.8, v = pale ? 240 : 15;
    for (let t = 0; t < len; t++) {
      const y = Math.round(y0 + t); if (y < 0 || y >= h) continue;
      const x = Math.round(x0 + t * drift); if (x < 0 || x >= w) continue;
      overPx(out, (y * w + x) * 4, v, v, v, al);
    }
  }
  return { width: w, height: h, data: out };
}
