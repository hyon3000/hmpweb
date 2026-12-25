// Private helpers of the comic pack: area shrink / bilinear grow, edge-keeping smoothing at a working size,
// ink-line coverage from edges, soft tone bands. Everything else comes from core.mjs and the existing filters.
import { clamp, eachRow, gaussBuf, tapInto, putAcc, check, rgb2hsl, hsl2rgb } from './core.mjs?v=7a922d3f';
import { impl as adjustImpl } from './adjust.mjs?v=c688261e';
import { impl as blurImpl } from './blur.mjs?v=8f40336d';

export const smoothstep = (a, b, x) => { if (x <= a) return 0; if (x >= b) return 1; const t = (x - a) / (b - a); return t * t * (3 - 2 * t); };
const WORK = 900;                                   // longest side the heavy edge-keeping smoothing works at

export function lumaPlane(d, n) { const L = new Float32Array(n); for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; return L; }

// Area-average shrink by a whole factor f (premultiplied inside, so transparent pixels do not darken edges).
export function shrinkImg(img, f, opts) {
  const { width: w, height: h, data: d } = img, nw = Math.ceil(w / f), nh = Math.ceil(h / f), out = new Uint8ClampedArray(nw * nh * 4);
  eachRow(nh, opts, y => {
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y * f; yy < Math.min(h, y * f + f); yy++) for (let xx = x * f; xx < Math.min(w, x * f + f); xx++) {
        const i = (yy * w + xx) * 4, al = d[i + 3]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; n++;
      }
      const o = (y * nw + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a / n; }
    }
  });
  return { width: nw, height: nh, data: out };
}
// Bilinear size change to any size (box of n x n taps when making smaller). Alpha-weighted, edges extended.
export function resizeImg(img, nw, nh, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(nw * nh * 4), acc = new Float64Array(4);
  const sx = w / nw, sy = h / nh, tx = Math.max(1, Math.min(4, Math.ceil(sx))), ty = Math.max(1, Math.min(4, Math.ceil(sy))), k = 1 / (tx * ty);
  eachRow(nh, opts, y => {
    for (let x = 0; x < nw; x++) {
      acc[0] = acc[1] = acc[2] = acc[3] = 0;
      for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) tapInto(d, w, h, (x + (i + 0.5) / tx) * sx - 0.5, (y + (j + 0.5) / ty) * sy - 0.5, k, acc);
      putAcc(out, (y * nw + x) * 4, acc);
    }
  });
  return { width: nw, height: nh, data: out };
}

// Edge-keeping smoothing (the library's surface blur). Big pictures are smoothed at a working size and enlarged again.
export function smoothImg(img, radius, threshold, opts) {
  const f = Math.max(1, Math.ceil(Math.max(img.width, img.height) / WORK));
  const sm = f > 1 ? shrinkImg(img, f, opts) : img;
  const r = Math.max(1, Math.min(100, radius / f));
  const s = blurImpl['surface-blur'](sm, { radius: r, threshold }, opts);
  return f > 1 ? resizeImg(s, img.width, img.height, opts) : s;
}

// Flat colours for the cartoon looks: lightness cut into `levels` steps by the library's posterize, hue and saturation snapped to a few
// steps, so every region is one flat colour and tones change in clean bands. Works in place on a straight RGBA picture.
export function flatten(img, levels, hueSteps, satSteps, satK, opts) {
  const d = img.data, n = img.width * img.height, g = new Uint8ClampedArray(d.length), hs = 360 / hueSteps;
  for (let p = 0, i = 0; p < n; p++, i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); g[i] = g[i + 1] = g[i + 2] = (mx + mn) / 2; g[i + 3] = 255; }
  const q = adjustImpl.posterize({ width: img.width, height: img.height, data: g }, { levels }, opts).data;
  eachRow(img.height, opts, y => {
    for (let x = 0, i = y * img.width * 4; x < img.width; x++, i += 4) {
      const c = rgb2hsl(d[i], d[i + 1], d[i + 2]), s = Math.min(1, c[1] * satK), sq = Math.round(s * satSteps) / satSteps;
      const o = hsl2rgb(Math.round(c[0] / hs) * hs, sq, 0.08 + 0.84 * q[i] / 255);
      d[i] = o[0]; d[i + 1] = o[1]; d[i + 2] = o[2];
    }
  });
  return img;
}

// Saturation boost on straight RGB (mix with grey).
export function boostSat(d, k) {
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = l + (d[i] - l) * k; d[i + 1] = l + (d[i + 1] - l) * k; d[i + 2] = l + (d[i + 2] - l) * k;
  }
}

// Ink lines: edge contrast (Sobel of a blurred luma, scaled so a step edge of height H gives about H) turned into
// antialiased coverage 0..1. thickness ~ blur width; T = contrast where a line starts. Flat areas give exactly 0.
export function inkLines(L, w, h, thickness, T, opts) {
  const sigma = 0.55 + 0.45 * thickness;
  let B = gaussBuf(L, w, h, 1, sigma, sigma, opts);
  const cov = new Float32Array(w * h), norm = sigma * 2.5 / 8, lo = T * 0.8, hi = T * 1.25;
  const at = (x, y) => B[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1), d = at(x - 1, y), f = at(x + 1, y), g = at(x - 1, y + 1), hh = at(x, y + 1), i = at(x + 1, y + 1);
      const gx = (c + 2 * f + i) - (a + 2 * d + g), gy = (g + 2 * hh + i) - (a + 2 * b + c);
      cov[y * w + x] = smoothstep(lo, hi, Math.sqrt(gx * gx + gy * gy) * norm);
    }
  });
  return cov;
}

// Soft bands: given a value v, its local slope hw (half width of the soft step, in value units) and ascending thresholds,
// returns the band index k (0..n) of the pixel and leaves in BAND_T the blend towards band k+1 (0..1).
export const BAND_T = new Float32Array(1);
export function bandPick(v, hw, ths) {
  let k = 0;
  const n = ths.length;
  while (k < n && v >= ths[k] + hw) k++;
  BAND_T[0] = k < n && v > ths[k] - hw ? (v - (ths[k] - hw)) / (2 * hw) : 0;
  if (BAND_T[0] > 0) BAND_T[0] = BAND_T[0] * BAND_T[0] * (3 - 2 * BAND_T[0]);
  return k;
}
// half width for bandPick from the plane's own gradient (about one pixel of antialiasing)
export function slope(P, w, h, x, y) {
  const xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : x, ym = y > 0 ? y - 1 : 0, yp = y < h - 1 ? y + 1 : y;
  const gx = (P[y * w + xp] - P[y * w + xm]) / (xp - xm || 1), gy = (P[yp * w + x] - P[ym * w + x]) / (yp - ym || 1);
  return Math.max(0.3, Math.sqrt(gx * gx + gy * gy) * 0.6);
}
export { clamp, check };
