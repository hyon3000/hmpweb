// Noise filters: add noise, reduce noise, despeckle, dust and scratches. Random parts take a seed so results repeat.
import { rng, clamp8, clone, eachRow, clamp } from './core.mjs?v=7a922d3f';
import { medianData } from './blur.mjs?v=8f40336d';
import { impl as blurImpl } from './blur.mjs?v=8f40336d';

// replace a pixel by the median only when it differs from it by more than the threshold (any colour channel)
function spotClean(img, radius, threshold, opts) {
  const m = medianData(img, radius, opts, 3), d = img.data, out = new Uint8ClampedArray(d);
  for (let i = 0; i < d.length; i += 4) {
    const df = Math.max(Math.abs(d[i] - m[i]), Math.abs(d[i + 1] - m[i + 1]), Math.abs(d[i + 2] - m[i + 2]));
    if (df > threshold) { out[i] = m[i]; out[i + 1] = m[i + 1]; out[i + 2] = m[i + 2]; }
  }
  return { width: img.width, height: img.height, data: out };
}

export const impl = {
  'add-noise'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), amp = p.amount / 100 * 64, gauss = p.distribution === 'gaussian';
    eachRow(h, opts, y => {
      const r = rng(p.seed * 7919 + y * 104729 + 1);                       // one stream per row: repeatable whatever the strip order
      const one = () => (gauss ? r.gauss() * amp * 0.5 : (r() * 2 - 1) * amp);
      for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) {
        if (p.mono) { const n = one(); out[i] = clamp8(d[i] + n); out[i + 1] = clamp8(d[i + 1] + n); out[i + 2] = clamp8(d[i + 2] + n); }
        else { out[i] = clamp8(d[i] + one()); out[i + 1] = clamp8(d[i + 1] + one()); out[i + 2] = clamp8(d[i + 2] + one()); }
        out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  'reduce-noise'(img, p, opts) {
    // edge-keeping smoothing (surface blur) of strength, then pull colour specks toward the local colour average
    if (p.strength <= 0 && p.colorNoise <= 0) return clone(img);
    const th = 4 + p.strength * 0.6, r = p.strength > 60 ? 3 : 2;
    let out = p.strength > 0 ? blurImpl['surface-blur'](img, { radius: r, threshold: th }, opts) : clone(img);
    if (p.detail > 0) { const k = p.detail / 100 * 0.5, d = img.data, o = out.data; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) o[i + c] = o[i + c] + (d[i + c] - o[i + c]) * k; }
    if (p.colorNoise > 0) {
      const b = blurImpl['gaussian-blur'](out, { radius: 2 }, opts).data, o = out.data, k = p.colorNoise / 100;
      for (let i = 0; i < o.length; i += 4) {
        const l = 0.299 * o[i] + 0.587 * o[i + 1] + 0.114 * o[i + 2], lb = 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
        for (let c = 0; c < 3; c++) { const chroma = o[i + c] - l, chromaB = b[i + c] - lb; o[i + c] = clamp8(l + chroma + (chromaB - chroma) * k); }
      }
    }
    return out;
  },
  despeckle(img, p, opts) { return spotClean(img, 1, Math.round(60 - p.sensitivity * 0.55), opts); },
  'dust-scratches'(img, p, opts) { return spotClean(img, p.radius, p.threshold, opts); },
};
