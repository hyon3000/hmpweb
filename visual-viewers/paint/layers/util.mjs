// Shared helpers of the Paint layer library: layer objects, trimming, area resize, colour spaces, pyramids, guided filter.
// Nothing here changes its input. Pictures are { width, height, data: Uint8ClampedArray } RGBA, straight alpha.
import { check, clamp, parseColor, boxBlurBuf } from '../fx/core.mjs?v=7a922d3f';
export { check, clamp, parseColor, boxBlurBuf };

export const NOTE_BIG = 'This picture is very large, so it was worked on at a smaller size and the result was scaled back up.';

export function makeLayer(name, x, y, width, height, data) {
  return { name, x, y, width, height, data, opacity: 1, visible: true, blend: 'normal' };
}
export function fail(msg, code = 'layers') { return Object.assign(new Error(msg), { friendly: true, hmpFriendly: true, code }); }
export function checkImg(img, what = 'This picture') {
  if (!img || !(img.width > 0) || !(img.height > 0) || !img.data || img.data.length < img.width * img.height * 4) throw fail(`${what} is empty or damaged, so there is nothing to work on.`, 'bad-picture');
}
export const progress = (opts, f) => { if (opts && opts.onProgress) opts.onProgress(f); };

// Bounds of pixels whose alpha > 0 (or null when the picture is fully transparent).
export function alphaBounds(data, w, h, thr = 0) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const r = y * w * 4 + 3; let first = -1, last = -1;
    for (let x = 0; x < w; x++) if (data[r + x * 4] > thr) { if (first < 0) first = x; last = x; }
    if (first >= 0) { if (first < x0) x0 = first; if (last > x1) x1 = last; if (y < y0) y0 = y; y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}
export function cropData(data, w, rect) {
  const out = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y++) out.set(data.subarray(((rect.y + y) * w + rect.x) * 4, ((rect.y + y) * w + rect.x + rect.width) * 4), y * rect.width * 4);
  return out;
}
// A layer from full-size pixels, trimmed to its visible part (a fully transparent one stays 1x1 at 0,0 so it is still a valid layer).
export function trimmedLayer(name, data, w, h, trim = true) {
  const b = trim ? alphaBounds(data, w, h) : { x: 0, y: 0, width: w, height: h };
  if (!b) return makeLayer(name, 0, 0, 1, 1, new Uint8ClampedArray(4));
  if (b.width === w && b.height === h) return makeLayer(name, 0, 0, w, h, data);
  return makeLayer(name, b.x, b.y, b.width, b.height, cropData(data, w, b));
}

// Exact area-average resize of a straight RGBA picture (colour is weighted by alpha, so transparent pixels do not bleed colour).
export function resizeArea(img, tw, th, opts) {
  const { width: w, height: h, data } = img;
  tw = Math.max(1, tw | 0); th = Math.max(1, th | 0);
  if (tw === w && th === h) return { width: w, height: h, data: new Uint8ClampedArray(data.subarray(0, w * h * 4)) };
  const tmp = new Float32Array(tw * h * 4), sx = w / tw, sy = h / th;
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    const ro = y * w * 4;
    for (let X = 0; X < tw; X++) {
      const a = X * sx, b = (X + 1) * sx, i0 = Math.floor(a), i1 = Math.min(w - 1, Math.ceil(b) - 1);
      let r = 0, g = 0, bl = 0, al = 0, ws = 0;
      for (let i = i0; i <= i1; i++) {
        const wt = Math.min(b, i + 1) - Math.max(a, i), p = ro + i * 4, A = data[p + 3] * wt;
        r += data[p] * A; g += data[p + 1] * A; bl += data[p + 2] * A; al += A; ws += wt;
      }
      const o = (y * tw + X) * 4, k = 1 / ws; tmp[o] = r * k; tmp[o + 1] = g * k; tmp[o + 2] = bl * k; tmp[o + 3] = al * k;
    }
  }
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let Y = 0; Y < th; Y++) {
    if ((Y & 63) === 0) check(opts);
    const a = Y * sy, b = (Y + 1) * sy, j0 = Math.floor(a), j1 = Math.min(h - 1, Math.ceil(b) - 1);
    for (let x = 0; x < tw; x++) {
      let r = 0, g = 0, bl = 0, al = 0, ws = 0;
      for (let j = j0; j <= j1; j++) { const wt = Math.min(b, j + 1) - Math.max(a, j), p = (j * tw + x) * 4; r += tmp[p] * wt; g += tmp[p + 1] * wt; bl += tmp[p + 2] * wt; al += tmp[p + 3] * wt; ws += wt; }
      const o = (Y * tw + x) * 4;
      if (al > 1e-6) { out[o] = r / al; out[o + 1] = g / al; out[o + 2] = bl / al; out[o + 3] = al / ws; }
    }
  }
  return { width: tw, height: th, data: out };
}
