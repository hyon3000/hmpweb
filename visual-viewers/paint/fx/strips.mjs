// Bounded memory: filters that need big working buffers (premultiplied float copies, distance maps, edge planes) are run
// on overlapping bands of rows. Each band carries enough extra rows around it (its "reach") that the pixels kept from it
// are exactly the pixels whole-picture processing gives. Picture edges are the real edges, so edge handling is unchanged.
import { gaussSupport, check } from './core.mjs?v=7a922d3f';

export const DEFAULT_BUDGET = 128 * 1024 * 1024;   // bytes of working memory, not counting the picture and its result
const gs = s => gaussSupport(s);
const absr = v => Math.abs(Math.ceil(v));

// reach(p) = rows a pixel's result can depend on above and below it; bpp = working bytes per pixel of a band
export const STRIP = {
  'gaussian-blur': { reach: p => gs(p.radius) + 1, bpp: 40 },
  'box-blur': { reach: p => p.radius + 1, bpp: 40 },
  'unsharp-mask': { reach: p => gs(p.radius) + 1, bpp: 44 },
  'high-pass': { reach: p => gs(p.radius) + 1, bpp: 44 },
  'reduce-noise': { reach: p => Math.min(100, (p.strength > 60 ? 3 : 2)) * 1 + gs(2) + 2, bpp: 48 },
  despeckle: { reach: () => 2, bpp: 8 },
  'dust-scratches': { reach: p => p.radius + 1, bpp: 8 },
  emboss: { reach: p => Math.ceil(p.height / 3) + 2, bpp: 8 },
  'find-edges': { reach: () => 2, bpp: 20 },
  'sobel-edges': { reach: () => 2, bpp: 12 },
  'laplace-edges': { reach: () => 2, bpp: 12 },
  'glowing-edges': { reach: p => Math.round(p.width) + gs((p.smoothness - 1) * 0.35) + 2, bpp: 60 },
  'drop-shadow': { reach: p => absr(Math.sin(p.angle * Math.PI / 180) * p.distance) + gs(p.size / 2) + absr(p.spread / 100 * p.size) + 4, bpp: 48 },
  'inner-shadow': { reach: p => absr(Math.sin(p.angle * Math.PI / 180) * p.distance) + gs(p.size / 2) + absr(p.spread / 100 * p.size) + 4, bpp: 48 },
  'outer-glow': { reach: p => gs(p.size / 2) + absr(p.spread) + 4, bpp: 48 },
  'inner-glow': { reach: p => gs(p.size / 2) + 3, bpp: 40 },
  stroke: { reach: p => absr(p.size) + 4, bpp: 40 },
  'bevel-emboss': { reach: p => gs(p.size / 2) + 3, bpp: 40 },
};

// Run fn over bands. opts.memoryBudget (bytes) and opts.stripRows (force the band height, for tests) change the plan.
export function stripped(id, fn, img, p, opts) {
  const spec = STRIP[id], { width: w, height: h } = img;
  if (!spec) return fn(img, p, opts);
  const budget = opts.memoryBudget || DEFAULT_BUDGET, reach = spec.reach(p);
  // used memory lingers until the engine collects it, so bands are planned for a third of the budget
  let rows = opts.stripRows || (w * h * spec.bpp <= budget ? h : Math.floor(budget * 0.33 / (w * spec.bpp)) - 2 * reach);
  rows = Math.max(rows, Math.min(h, Math.max(16, reach)));       // a very large reach costs memory rather than correctness
  if (rows >= h) return fn(img, p, opts);
  const out = new Uint8ClampedArray(img.data.length), n = Math.ceil(h / rows), row = w * 4;
  for (let s = 0; s < n; s++) {
    check(opts);
    const y0 = s * rows, y1 = Math.min(h, y0 + rows), ya = Math.max(0, y0 - reach), yb = Math.min(h, y1 + reach);
    const sub = { width: w, height: yb - ya, data: img.data.subarray(ya * row, yb * row) };
    const res = fn(sub, p, { ...opts, mask: undefined, onProgress: opts.onProgress ? f => opts.onProgress((s + f) / n) : undefined });
    out.set(res.data.subarray((y0 - ya) * row, (y1 - ya) * row), y0 * row);
    if (opts.onProgress) opts.onProgress((s + 1) / n);
  }
  return { width: w, height: h, data: out };
}
