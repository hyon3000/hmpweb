// High bit depth to 8 bits per channel, with dithering (16-bit PNG / TIFF / PSD, 32-bit float after tone mapping).
// Paint edits 8 bits per channel. Rounding a smooth 16-bit gradient to 8 bits makes visible steps (banding); adding a tiny
// threshold that changes from pixel to pixel before cutting to 8 bits keeps the average colour of every area exact and
// turns the steps into invisible grain (at most one step of 255 away from the true value).
// The threshold is "interleaved gradient noise" (Jimenez 2014): deterministic, no pattern the eye picks up, and cheap.
// Each channel uses a shifted copy so the grain is not coloured; a gray pixel (R = G = B) uses one threshold for all three, so
// it stays gray. No DOM; works in workers and in Node.

const T = 64, TABLE = (() => { // 64 x 64 thresholds per channel (R, G, B, A), 0 <= t < 1
  const t = new Float32Array(T * T * 4), fract = v => v - Math.floor(v);
  for (let c = 0; c < 4; c++) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const X = x + 5.588238 * c * 7, Y = y + 5.588238 * c * 3;
    t[(y * T + x) * 4 + c] = Math.min(0.99999, fract(52.9829189 * fract(0.06711056 * X + 0.00583715 * Y)));
  }
  return t;
})();

/** The dither threshold of pixel (x, y), channel c (0..3): a number in [0, 1). */
export const noise = (x, y, c = 0) => TABLE[(((y & 63) << 6) | (x & 63)) * 4 + (c & 3)];

/** One value v (0..1, values outside are clamped) to 0..255 with dithering at pixel (x, y), channel c. Endpoints stay exact. */
export function quantize8(v, x, y, c = 0) {
  if (!(v > 0)) return 0;
  if (v >= 1) return 255;
  const q = Math.floor(v * 255 + noise(x, y, c));
  return q > 255 ? 255 : q;
}

/**
 * Samples of any depth to RGBA 8 bits.
 *   src      typed array of samples, `channels` per pixel, interleaved (Uint16Array for 16-bit, Float32Array for float 0..1, ...)
 *   scale    the sample value that means full intensity (65535 for 16-bit, 1 for float, 255 for 8-bit)
 *   map      where R, G, B, A come from: source channel indexes, -1 = opaque (A) or 0 (colour). Default: gray [0,0,0,-1],
 *            gray+alpha [0,0,0,1], RGB [0,1,2,-1], RGBA [0,1,2,3] chosen from `channels`
 *   dither   false rounds to the nearest value instead (exact for 8-bit sources)
 *   out      optional Uint8ClampedArray(width * height * 4) to write into
 * Returns the RGBA bytes. A pixel whose R, G and B samples are equal gets equal 8-bit values (gray stays gray), so a gray
 * picture gives the same bytes whether it comes as gray samples or as RGB.
 */
export function toRgba8(src, width, height, { channels, scale = 65535, map = null, dither = true, out = null } = {}) {
  const n = width * height, ch = channels || Math.round(src.length / n);
  const m = map || (ch === 1 ? [0, 0, 0, -1] : ch === 2 ? [0, 0, 0, 1] : ch === 3 ? [0, 1, 2, -1] : [0, 1, 2, 3]);
  const dst = out || new Uint8ClampedArray(n * 4), k = 1 / scale;
  for (let y = 0, i = 0; y < height; y++) {
    const row = (y & 63) << 6;
    for (let x = 0; x < width; x++, i++) {
      const s = i * ch, d = i * 4, t = (row | (x & 63)) * 4;
      const gray = m[0] >= 0 && m[1] >= 0 && m[2] >= 0 && src[s + m[0]] === src[s + m[1]] && src[s + m[1]] === src[s + m[2]];
      for (let c = 0; c < 4; c++) {
        const j = m[c];
        if (j < 0) { dst[d + c] = c === 3 ? 255 : 0; continue; }
        const v = src[s + j] * k;
        if (!(v > 0)) dst[d + c] = 0;
        else if (v >= 1) dst[d + c] = 255;
        else if (!dither) dst[d + c] = Math.round(v * 255);
        else { const q = Math.floor(v * 255 + TABLE[t + (gray && c < 3 ? 0 : c)]); dst[d + c] = q > 255 ? 255 : q; }
      }
    }
  }
  return dst;
}

/** 8-bit RGBA to 16 bits per channel (v * 257: exact, 255 becomes 65535). channels 3 drops alpha, 1 keeps gray (from R). */
export function rgba8To16(data, width, height, channels = 4) {
  const n = width * height, out = new Uint16Array(n * channels);
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) out[i * channels + c] = data[i * 4 + (channels === 1 ? 0 : channels === 2 ? (c ? 3 : 0) : c)] * 257;
  return out;
}
