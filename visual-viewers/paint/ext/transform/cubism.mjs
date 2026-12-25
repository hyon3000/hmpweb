// Paint: Effects > Artistic > Cubism (GIMP's Filters > Artistic > Cubism): the picture rebuilt from turned, see-through
// squares in its own colours, laid one over another in a random order on a background colour. Tile size sets the grid
// the squares start from; Tile saturation how big they grow (low: small squares with the background between them,
// high: big overlapping squares). Each square fades from one side to the other and has a crisp edge. Written from what
// GIMP's filter does when you use it (not from its code).
import { clamp, parseColor, rng, overPx, check } from '../../fx/core.mjs?v=7a922d3f';

// img: { width, height, data } RGBA (not premultiplied). p: { tileSize, saturation, background, transparent, seed }.
export function cubism(img, p = {}, opts = {}) {
  const w = img.width, h = img.height, s = img.data, out = new Uint8ClampedArray(w * h * 4);
  const T = clamp(Math.round(+p.tileSize || 10), 2, 500), sat = clamp(+(p.saturation ?? 2.5), 0, 10);
  const [br, bgc, bb] = parseColor(p.background, [0, 0, 0]), ba = p.transparent ? 0 : 255;
  for (let i = 0; i < out.length; i += 4) { out[i] = br; out[i + 1] = bgc; out[i + 2] = bb; out[i + 3] = ba; }
  if (sat <= 0) { opts.onProgress?.(1); return { width: w, height: h, data: out }; }
  // one square for every cell of a T x T grid (and a margin), in random order
  const R = rng(p.seed ?? 1), cols = Math.ceil(w / T) + 1, rows = Math.ceil(h / T) + 1, n = cols * rows;
  const order = new Uint32Array(n); for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
  for (let k = 0; k < n; k++) {
    if ((k & 1023) === 0) { check(opts); opts.onProgress?.(k / n); }
    const cell = order[k], cx = ((cell % cols) - 0.5 + R()) * T, cy = (Math.floor(cell / cols) - 0.5 + R()) * T;
    const half = Math.max(0.75, 0.5 * T * sat * (0.65 + 0.35 * R())), th = R() * Math.PI / 2, co = Math.cos(th), si = Math.sin(th), r = half * Math.SQRT2 + 1;
    const sx = clamp(Math.floor(cx), 0, w - 1), sy = clamp(Math.floor(cy), 0, h - 1), o = (sy * w + sx) * 4, sa = s[o + 3] / 255;
    if (sa <= 0) continue; // a square over a transparent part stays out, so the shape of the picture is kept
    const cr = s[o], cg = s[o + 1], cb = s[o + 2], flip = R() < 0.5 ? 1 : -1;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r)), y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx, u = dx * co + dy * si, v = dy * co - dx * si, au = Math.abs(u), av = Math.abs(v);
        const edge = half + 0.5 - (au > av ? au : av); // > 0 inside; the last pixel is partly covered (a smooth, crisp edge)
        if (edge <= 0) continue;
        const a = (0.45 + 0.55 * (0.5 + 0.5 * flip * u / half)) * (edge < 1 ? edge : 1) * sa; // fades across the square
        overPx(out, (y * w + x) * 4, cr, cg, cb, a);
      }
    }
  }
  opts.onProgress?.(1);
  return { width: w, height: h, data: out };
}

export default {
  id: 'transform.cubism',
  name: 'Cubism filter',
  setup(paint) {
    paint.addFilter({
      id: 'transform.cubism', name: 'Cubism', group: 'Artistic',
      params: [
        { key: 'tileSize', label: 'Tile size', type: 'int', min: 2, max: 200, default: 10, unit: 'px' },
        { key: 'saturation', label: 'Tile saturation', type: 'number', min: 0, max: 10, step: 0.1, default: 2.5 },
        { key: 'background', label: 'Background colour', type: 'color', default: '#000000' },
        { key: 'transparent', label: 'Transparent background', type: 'bool', default: false },
        { key: 'seed', label: 'Random seed', type: 'seed', default: 1 },
      ],
      apply: (img, params, { signal, onProgress }) => cubism(img, params, { signal, onProgress }),
    });
  },
};
