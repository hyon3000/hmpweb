// Grid helpers of the geometry pack: average a picture in blocks (cells) and blow a small picture back up to full size.
// Used by Pixel art, Dithering (dot size) and Text art, so it exists once.
import { eachRow } from './core.mjs?v=7a922d3f';

// Mean colour of every sx x sy block (alpha-weighted, so transparent pixels never tint a cell). Result is ceil(w/sx) x ceil(h/sy), straight alpha.
export function blockMean(img, sx, sy = sx, opts) {
  const { width: w, height: h, data: d } = img;
  sx = Math.max(1, Math.round(sx)); sy = Math.max(1, Math.round(sy));
  const bw = Math.ceil(w / sx), bh = Math.ceil(h / sy), out = new Uint8ClampedArray(bw * bh * 4);
  if (sx === 1 && sy === 1) { out.set(d); return { width: w, height: h, data: out }; }
  const acc = new Float64Array(bw * 4);
  eachRow(bh, opts, by => {
    acc.fill(0);
    const y0 = by * sy, y1 = Math.min(h, y0 + sy);
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = d[i + 3], j = ((x / sx) | 0) * 4;
        acc[j] += d[i] * a; acc[j + 1] += d[i + 1] * a; acc[j + 2] += d[i + 2] * a; acc[j + 3] += a;
      }
    }
    for (let bx = 0; bx < bw; bx++) {
      const j = bx * 4, o = (by * bw + bx) * 4, cnt = (Math.min(w, (bx + 1) * sx) - bx * sx) * (y1 - y0), sa = acc[j + 3];
      if (sa > 0) { out[o] = acc[j] / sa; out[o + 1] = acc[j + 1] / sa; out[o + 2] = acc[j + 2] / sa; out[o + 3] = sa / cnt; }
    }
  });
  return { width: bw, height: bh, data: out };
}

// Every small pixel becomes an sx x sy block; the result is cropped to w x h.
export function blockExpand(small, sx, sy, w, h, opts) {
  sx = Math.max(1, Math.round(sx)); sy = Math.max(1, Math.round(sy));
  const out = new Uint8ClampedArray(w * h * 4), s32 = new Uint32Array(small.data.buffer, small.data.byteOffset, small.width * small.height), o32 = new Uint32Array(out.buffer);
  const xs = new Int32Array(w); for (let x = 0; x < w; x++) xs[x] = Math.min(small.width - 1, (x / sx) | 0);
  eachRow(h, opts, y => {
    const by = Math.min(small.height - 1, (y / sy) | 0) * small.width, o = y * w;
    for (let x = 0; x < w; x++) o32[o + x] = s32[by + xs[x]];
  });
  return { width: w, height: h, data: out };
}
