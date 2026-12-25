// Select by colour range, like Photoshop's Select > Color Range: every pixel of the picture (not only the ones touching a seed) that is near a chosen colour,
// or in the shadows / midtones / highlights, or skin-coloured. Paint's flood fill (paint-mask.mjs floodMask) only grows from one clicked pixel, so this is a different job.
import { check, checkImg, parseColor, progress } from './util.mjs?v=f3f2b050';
import { rgb2lab } from './channels.mjs?v=6690c8be';

const sstep = (a, b, x) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };
export const RANGES = Object.freeze(['shadows', 'midtones', 'highlights', 'skin']);
const rangeWeight = (range, L, a, b) => {
  switch (range) {
    case 'shadows': return 1 - sstep(25, 50, L);
    case 'highlights': return sstep(50, 75, L);
    case 'midtones': return sstep(15, 35, L) * (1 - sstep(65, 85, L));
    case 'skin': {
      const C = Math.hypot(a, b); if (C < 5) return 0;
      let hue = Math.atan2(b, a) * 180 / Math.PI; const dh = Math.max(0, Math.abs(hue - 45) - 15);
      return (1 - sstep(0, 18, dh)) * sstep(6, 12, C) * (1 - sstep(42, 58, C)) * sstep(18, 30, L) * (1 - sstep(88, 96, L));
    }
    default: return 0;
  }
};
export function colorRange(img, o = {}, opts = o) {
  checkImg(img);
  const { width: w, height: h, data: d } = img, n = w * h, fuzz = o.fuzziness === undefined ? 40 : Math.max(0, Math.min(200, +o.fuzziness)), T = Math.max(1, fuzz * 0.5);
  const cols = (o.colors || []).map(c => rgb2lab(...parseColor(c).map(v => v / 255))), range = RANGES.includes(o.range) ? o.range : null, mask = new Uint8Array(n);
  if (!cols.length && !range) return mask;
  const lab = [0, 0, 0]; let lr = -1, lg = -1, lb = -1, last = 0;
  for (let p = 0; p < n; p++) {
    if ((p & 0xffff) === 0) { check(opts); progress(opts, p / n); }
    const i = p * 4, al = d[i + 3];
    if (al === 0) continue;
    if (d[i] !== lr || d[i + 1] !== lg || d[i + 2] !== lb) {
      lr = d[i]; lg = d[i + 1]; lb = d[i + 2]; rgb2lab(lr / 255, lg / 255, lb / 255, lab); let m = 0;
      for (const c of cols) { const dd = Math.hypot(lab[0] - c[0], lab[1] - c[1], lab[2] - c[2]); const v = 1 - sstep(T * 0.5, T, dd); if (v > m) m = v; }
      if (range) { const v = rangeWeight(range, lab[0], lab[1], lab[2]); if (v > m) m = v; }
      last = m;
    }
    mask[p] = Math.round(last * al);
  }
  return mask;
}
