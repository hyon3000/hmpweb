// Scene pack, weather: fog, rain, snow.
import { clamp, rng, clone, eachRow, check, parseColor } from './core.mjs?v=7a922d3f';
import { sm, noiseGrid, unit } from './pack-scene-util.mjs?v=f0cba998';

// Mix a colour over the picture by a coverage buffer (0..1 per pixel); transparent pixels stay transparent.
function mixCover(res, cov, col, k) {
  const d = res.data;
  for (let p = 0, i = 0; p < cov.length; p++, i += 4) {
    const c = cov[p] * k * d[i + 3] / 255;
    if (c <= 0.002) continue;
    const m = c > 1 ? 1 : c;
    d[i] += (col[0] - d[i]) * m; d[i + 1] += (col[1] - d[i + 1]) * m; d[i + 2] += (col[2] - d[i + 2]) * m;
  }
}

function fog(img, p, opts) {
  const { width: w, height: h } = img, res = clone(img), d = res.data, col = parseColor(p.color, [220, 225, 230]);
  const field = noiseGrid(w, h, p.scale * unit(img), p.seed, 4), ht = p.height / 100, dens = p.density / 100;
  eachRow(h, opts, y => {
    const prof = 0.12 + 0.88 * Math.pow(clamp(((y + 0.5) / h - (1 - ht)) / ht, 0, 1), 1.2);
    for (let x = 0; x < w; x++) {
      const v = clamp(0.5 + field(x, y) * 1.5, 0, 1), a = clamp(dens * prof * (0.3 + 0.9 * v), 0, 1) * 0.95, i = (y * w + x) * 4, k = a * d[i + 3] / 255;
      d[i] += (col[0] - d[i]) * k; d[i + 1] += (col[1] - d[i + 1]) * k; d[i + 2] += (col[2] - d[i + 2]) * k;
    }
  });
  return res;
}

function rain(img, p, opts) {
  const { width: w, height: h } = img, res = clone(img), d = res.data, r = rng(p.seed), s = unit(img);
  const L0 = Math.max(2, p.length / 100 * h), th = p.thickness * s, a = p.angle * Math.PI / 180, dx = Math.sin(a), dy = Math.cos(a);
  if (p.wet > 0) {                                           // wet look: a little darker, cooler and flatter
    const k = p.wet / 100;
    for (let i = 0; i < d.length; i += 4) { const g = (d[i] + d[i + 1] + d[i + 2]) / 3; d[i] = (d[i] + (g - d[i]) * 0.25 * k) * (1 - 0.3 * k); d[i + 1] = (d[i + 1] + (g - d[i + 1]) * 0.25 * k) * (1 - 0.27 * k); d[i + 2] = (d[i + 2] + (g - d[i + 2]) * 0.25 * k) * (1 - 0.2 * k); }
  }
  const cov = new Float32Array(w * h), count = Math.min(60000, Math.round(p.density / 100 * 0.08 * w * h / (L0 * 0.7 * Math.max(1, th)))), m = Math.max(1, Math.ceil(th));
  for (let k = 0; k < count; k++) {
    if ((k & 255) === 0) check(opts);
    const L = L0 * (0.6 + 0.8 * r()), wt = (0.35 + 0.65 * r()) * Math.min(1, th / m + 0.0001) , reach = Math.abs(dx) * L, x0 = -reach + r() * (w + 2 * reach), y0 = -L + r() * (h + L);
    const n = Math.ceil(L);
    for (let t = 0; t <= n; t++) {
      const f = t / n, px = x0 + dx * t, py = y0 + dy * t, al = wt * (0.1 + 0.9 * f);
      for (let q = 0; q < m; q++) {
        const off = q - (m - 1) / 2, sx = px + dy * off, sy = py - dx * off, ix = Math.floor(sx), iy = Math.floor(sy);
        if (ix < -1 || iy < -1 || ix >= w || iy >= h) continue;
        const fx = sx - ix, fy = sy - iy;
        if (ix >= 0 && iy >= 0) cov[iy * w + ix] += al * (1 - fx) * (1 - fy);
        if (ix + 1 < w && iy >= 0 && ix + 1 >= 0) cov[iy * w + ix + 1] += al * fx * (1 - fy);
        if (ix >= 0 && iy + 1 < h && iy + 1 >= 0) cov[(iy + 1) * w + ix] += al * (1 - fx) * fy;
        if (ix + 1 < w && iy + 1 < h && ix + 1 >= 0 && iy + 1 >= 0) cov[(iy + 1) * w + ix + 1] += al * fx * fy;
      }
    }
  }
  mixCover(res, cov, parseColor(p.color, [220, 230, 255]), p.opacity / 100);
  return res;
}

function snow(img, p, opts) {
  const { width: w, height: h } = img, res = clone(img), r = rng(p.seed), s = unit(img), r0 = Math.max(0.8, p.size / 30 * 2.2 * s);
  const cov = new Float32Array(w * h), count = Math.min(40000, Math.round(p.density / 100 * 0.05 * w * h / (Math.PI * 0.93 * r0 * r0))), bl = p.blur / 100;
  for (let k = 0; k < count; k++) {
    if ((k & 255) === 0) check(opts);
    const z = r(), layer = z < 0.6 ? 0 : z < 0.9 ? 1 : 2, rad = r0 * [0.5, 1, 2.2][layer] * (0.8 + 0.4 * r()), blurred = layer === 2 ? r() < bl * 1.4 : layer === 1 ? r() < bl * 0.4 : false;
    const edge = blurred ? rad * (0.7 + 0.4 * r()) : 0.6, peak = (blurred ? 0.55 : 0.95) * (0.7 + 0.3 * r()), cx = r() * w, cy = r() * h, reach = rad + edge;
    const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(w - 1, Math.ceil(cx + reach)), y0 = Math.max(0, Math.floor(cy - reach)), y1 = Math.min(h - 1, Math.ceil(cy + reach));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = sm(0, 1, (rad + edge * 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)) / edge);
      if (t > 0) { const q = cov[y * w + x] + peak * t; cov[y * w + x] = q > 1 ? 1 : q; }
    }
  }
  mixCover(res, cov, [255, 255, 255], p.brightness / 100);
  return res;
}

export const impl = { fog, rain, snow };
