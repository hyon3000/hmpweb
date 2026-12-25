// Sharpen filters. HMP's media editor has a single-amount "Sharpen" over a small box blur; these add radius and threshold.
import { blurRGBA, clone, eachRow, clamp8 } from './core.mjs?v=7a922d3f';

export const impl = {
  'unsharp-mask'(img, p, opts) {
    const { width: w, height: h, data: d } = img;
    if (p.amount <= 0) return clone(img);
    const b = blurRGBA(img, p.radius, p.radius, opts), out = new Uint8ClampedArray(d.length), k = p.amount / 100, t = p.threshold;
    eachRow(h, opts, y => {
      for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) {
        for (let c = 0; c < 3; c++) { const df = d[i + c] - b[i + c]; out[i + c] = Math.abs(df) >= t ? clamp8(d[i + c] + df * k) : d[i + c]; }
        out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  'high-pass'(img, p, opts) {
    const { width: w, height: h, data: d } = img, b = blurRGBA(img, p.radius, p.radius, opts), out = new Uint8ClampedArray(d.length);
    eachRow(h, opts, y => {
      for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) { out[i] = clamp8(128 + d[i] - b[i]); out[i + 1] = clamp8(128 + d[i + 1] - b[i + 1]); out[i + 2] = clamp8(128 + d[i + 2] - b[i + 2]); out[i + 3] = d[i + 3]; }
    });
    return { width: w, height: h, data: out };
  },
};
