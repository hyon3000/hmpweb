// Animated GIF writer. HMP's own GIF encoder (hmp-convert-img.js writeGif) writes one frame with a fixed 216-colour palette, so the multi-frame framing
// (logo screen, looping extension, graphic control blocks, frame rectangles) and the LZW packer are built here, with one shared 255-colour palette
// chosen from all the frames (median cut, paint/layers/quantize.mjs).
import { check, fail } from './util.mjs?v=f3f2b050';
import { quantize } from './quantize.mjs?v=cf527279';

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
class Bytes { constructor() { this.b = new Uint8Array(4096); this.n = 0; } push(...v) { for (const x of v) this.one(x); } one(x) { if (this.n === this.b.length) { const t = new Uint8Array(this.n * 2); t.set(this.b); this.b = t; } this.b[this.n++] = x; } addAll(a) { for (let i = 0; i < a.length; i++) this.one(a[i]); } done() { return this.b.subarray(0, this.n); } }
// LZW of a block of palette indices, packed into GIF sub-blocks (including the final 0 block)
function lzw(indices, minCode) {
  const clear = 1 << minCode, eoi = clear + 1, out = new Bytes(), cur = new Uint8Array(255); let cn = 0, bits = 0, nb = 0, size = minCode + 1, next = eoi + 1;
  const TS = 1 << 14, keys = new Int32Array(TS).fill(-1), vals = new Int32Array(TS);
  const put = v => { cur[cn++] = v; if (cn === 255) { out.one(255); for (let i = 0; i < 255; i++) out.one(cur[i]); cn = 0; } };
  const emit = c => {
    bits |= c << nb; nb += size; while (nb >= 8) { put(bits & 255); bits >>>= 8; nb -= 8; }
    if (next > (1 << size) - 1 && size < 12) size++;
  };
  emit(clear); let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const b = indices[i], key = (prefix << 8) | b; let h = (Math.imul(key, 40503) >>> 0) & (TS - 1);
    while (keys[h] !== -1 && keys[h] !== key) h = (h + 1) & (TS - 1);
    if (keys[h] === key) { prefix = vals[h]; continue; }
    emit(prefix);
    if (next < 4096) { keys[h] = key; vals[h] = next++; }
    else { emit(clear); keys.fill(-1); size = minCode + 1; next = eoi + 1; }
    prefix = b;
  }
  emit(prefix); emit(eoi);
  if (nb > 0) put(bits & 255);
  if (cn) { out.one(cn); for (let i = 0; i < cn; i++) out.one(cur[i]); }
  out.one(0);
  return out.done();
}
// frames: [{ data: RGBA, delayMs }]; loops: 0 forever, 1 once, n times
export function writeGif(width, height, frames, { loops = 0, dither = true } = {}, opts) {
  if (width > 65535 || height > 65535) throw fail('GIF pictures can be at most 65535 pixels wide or high. Choose PNG (animated) instead.', 'gif-too-big');
  const n = width * height; let transparent = false;
  const sample = new Uint8ClampedArray(Math.min(400000, n * frames.length) * 4); let sm = 0;
  const per = Math.max(1, Math.floor(sample.length / 4 / frames.length)), step = Math.max(1, Math.floor(n / per));
  for (const f of frames) { for (let p = 0; p < n; p++) if (f.data[p * 4 + 3] < 128) { transparent = true; break; } }
  for (const f of frames) for (let p = 0; p < n && sm + 4 <= sample.length; p += step) { if (f.data[p * 4 + 3] < 128) continue; sample.set(f.data.subarray(p * 4, p * 4 + 4), sm); sm += 4; }
  const pal = quantize(sample.subarray(0, sm), sm / 4, 1, 255, 'k-means', opts), P = pal.map(c => c.map(v => Math.round(v)));
  while (P.length < 2) P.push([0, 0, 0]);
  // index 0 is reserved: transparent (or "unchanged" in the frame differences)
  const colors = [[0, 0, 0], ...P], K = colors.length; let bitsPer = 1; while ((1 << bitsPer) < K) bitsPer++;
  const cache = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3); let v = cache[key]; if (v >= 0) return v;
    const cr = (r & 0xf8) | 4, cg = (g & 0xf8) | 4, cb = (b & 0xf8) | 4; let bd = Infinity; v = 1;
    for (let k = 1; k < K; k++) { const d = (cr - colors[k][0]) ** 2 + (cg - colors[k][1]) ** 2 + (cb - colors[k][2]) ** 2; if (d < bd) { bd = d; v = k; } }
    cache[key] = v; return v;
  };
  const out = new Bytes(); out.push(71, 73, 70, 56, 57, 97, width & 255, width >> 8, height & 255, height >> 8, 0xf0 | (bitsPer - 1), 0, 0);
  for (let k = 0; k < (1 << bitsPer); k++) { const c = colors[k] || [0, 0, 0]; out.push(c[0], c[1], c[2]); }
  if (loops !== 1) { const lp = loops <= 0 ? 0 : Math.min(65535, loops - 1); out.push(0x21, 0xff, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, lp & 255, lp >> 8, 0); }
  let prevIdx = null; const minCode = Math.max(2, bitsPer);
  frames.forEach((f, fi) => {
    check(opts);
    const idx = new Uint8Array(n), d = f.data;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = y * width + x, i = p * 4;
      if (d[i + 3] < 128) { idx[p] = 0; continue; }
      const t = dither ? (BAYER[(y & 3) * 4 + (x & 3)] - 7.5) * 0.8 : 0, r = d[i] + t, g = d[i + 1] + t, b = d[i + 2] + t;
      idx[p] = nearest(r < 0 ? 0 : r > 255 ? 255 : r | 0, g < 0 ? 0 : g > 255 ? 255 : g | 0, b < 0 ? 0 : b > 255 ? 255 : b | 0);
    }
    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1, sub = idx, dispose = transparent ? 2 : 1;
    if (!transparent && prevIdx) {                               // only the changed rectangle is stored, unchanged pixels become the transparent index
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (idx[y * width + x] !== prevIdx[y * width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; }
      const w2 = x1 - x0 + 1, h2 = y1 - y0 + 1; sub = new Uint8Array(w2 * h2);
      for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) { const p = (y0 + y) * width + x0 + x; sub[y * w2 + x] = idx[p] === prevIdx[p] ? 0 : idx[p]; }
    } else if (!transparent) {
      // first frame: nothing to compare with
    }
    const w2 = x1 - x0 + 1, h2 = y1 - y0 + 1, delay = Math.max(2, Math.round((f.delayMs ?? 100) / 10));
    out.push(0x21, 0xf9, 4, (dispose << 2) | 1, delay & 255, delay >> 8, 0, 0);          // transparent index 0 always on
    out.push(0x2c, x0 & 255, x0 >> 8, y0 & 255, y0 >> 8, w2 & 255, w2 >> 8, h2 & 255, h2 >> 8, 0);
    out.push(minCode); out.addAll(lzw(sub, minCode));
    prevIdx = transparent ? null : idx;
    void fi;
  });
  out.push(0x3b);
  return new Blob([out.done()], { type: 'image/gif' });
}
