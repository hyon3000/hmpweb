// Blur filters. HMP's media editor already has a fixed 3-box "Blur (px)" that ignores alpha; these are the full set
// (any radius, premultiplied so colours never bleed out of transparent areas, edges extended, not black).
import { blurRGBA, toPremul, fromPremul, boxBlurBuf, tapInto, putAcc, clone, eachRow, check, clamp } from './core.mjs?v=0';

function rgbaOf(img, data) { return { width: img.width, height: img.height, data }; }

export const impl = {
  'gaussian-blur'(img, p, opts) { return p.radius < 0.3 ? clone(img) : rgbaOf(img, blurRGBA(img, p.radius, p.radius, opts)); },
  'box-blur'(img, p, opts) {
    if (p.radius < 1) return clone(img);
    const f = boxBlurBuf(toPremul(img.data), img.width, img.height, 4, p.radius, p.radius, 1, opts);
    return rgbaOf(img, fromPremul(f, new Uint8ClampedArray(img.data.length)));
  },
  'motion-blur'(img, p, opts) {
    const { width: w, height: h, data: d } = img, dist = p.distance;
    if (dist < 1) return clone(img);
    const a = ((p.angle % 180) + 180) % 180;
    if (a === 0 || a === 90) {
      const r = Math.round(dist / 2), f = boxBlurBuf(toPremul(d), w, h, 4, a === 0 ? r : 0, a === 90 ? r : 0, 1, opts);
      return rgbaOf(img, fromPremul(f, new Uint8ClampedArray(d.length)));
    }
    const rad = p.angle * Math.PI / 180, dx = Math.cos(rad), dy = -Math.sin(rad), n = Math.min(256, Math.max(2, Math.ceil(dist) + 1)), out = new Uint8ClampedArray(d.length), acc = new Float64Array(4);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        acc[0] = acc[1] = acc[2] = acc[3] = 0;
        for (let s = 0; s < n; s++) { const t = (s / (n - 1) - 0.5) * dist; tapInto(d, w, h, x + dx * t, y + dy * t, 1 / n, acc); }
        putAcc(out, (y * w + x) * 4, acc);
      }
    });
    return rgbaOf(img, out);
  },
  'radial-blur'(img, p, opts) {
    const { width: w, height: h, data: d } = img;
    if (p.amount <= 0) return clone(img);
    const cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), n = clamp(Math.round(p.amount * 0.6) + 6, 8, 64), out = new Uint8ClampedArray(d.length), acc = new Float64Array(4), spin = p.mode === 'spin';
    const total = (p.amount / 100) * (Math.PI / 2);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        acc[0] = acc[1] = acc[2] = acc[3] = 0;
        const rx = x - cx, ry = y - cy;
        for (let s = 0; s < n; s++) {
          const t = s / (n - 1) - 0.5;
          if (spin) { const ang = t * total, c = Math.cos(ang), sn = Math.sin(ang); tapInto(d, w, h, cx + rx * c - ry * sn, cy + rx * sn + ry * c, 1 / n, acc); }
          else { const k = 1 + t * p.amount / 100; tapInto(d, w, h, cx + rx * k, cy + ry * k, 1 / n, acc); }
        }
        putAcc(out, (y * w + x) * 4, acc);
      }
    });
    return rgbaOf(img, out);
  },
  'surface-blur'(img, p, opts) {
    const { width: w, height: h, data: d } = img, r = Math.min(100, Math.round(p.radius)), step = Math.max(1, Math.ceil(r / 6)), m = Math.floor(r / step);
    const sig = Math.max(0.5, r / 2), sp = new Float32Array((2 * m + 1) ** 2);
    for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) sp[(j + m) * (2 * m + 1) + i + m] = Math.exp(-((i * step) ** 2 + (j * step) ** 2) / (2 * sig * sig));
    const rl = new Float32Array(256), t2 = 2 * p.threshold * p.threshold / 4;
    for (let i = 0; i < 256; i++) rl[i] = Math.exp(-(i * i) / t2);
    const out = new Uint8ClampedArray(d.length);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const ci = (y * w + x) * 4, cr = d[ci], cg = d[ci + 1], cb = d[ci + 2];
        let sr = 0, sg = 0, sb = 0, sa = 0, sw = 0;
        for (let j = -m; j <= m; j++) {
          const yy = clamp(y + j * step, 0, h - 1) * w;
          for (let i = -m; i <= m; i++) {
            const q = (yy + clamp(x + i * step, 0, w - 1)) * 4, qa = d[q + 3];
            const df = Math.round((Math.abs(d[q] - cr) + Math.abs(d[q + 1] - cg) + Math.abs(d[q + 2] - cb)) / 3);
            const wt = sp[(j + m) * (2 * m + 1) + i + m] * rl[df], wa = wt * qa;
            sr += d[q] * wa; sg += d[q + 1] * wa; sb += d[q + 2] * wa; sa += wa; sw += wt;
          }
        }
        if (sa <= 0) { out[ci] = cr; out[ci + 1] = cg; out[ci + 2] = cb; out[ci + 3] = 0; continue; }
        out[ci] = sr / sa + 0.5; out[ci + 1] = sg / sa + 0.5; out[ci + 2] = sb / sa + 0.5; out[ci + 3] = sa / sw + 0.5;
      }
    });
    return rgbaOf(img, out);
  },
  median(img, p, opts) { return rgbaOf(img, medianData(img, p.radius, opts)); },
};

// Median filter by a sliding histogram (Huang), per channel, edges extended. Shared with the noise filters.
export function medianData(img, radius, opts, channels = 4) {
  const { width: w, height: h, data: d } = img, r = Math.max(1, Math.min(60, Math.round(radius))), out = new Uint8ClampedArray(d);
  const hist = new Uint32Array(256), N = (2 * r + 1) ** 2, target = N >> 1;
  const xs = new Int32Array(w + 2 * r + 2);                // clamped column index for x = -r-1 .. w+r
  for (let i = 0; i < xs.length; i++) xs[i] = clamp(i - r - 1, 0, w - 1);
  for (let c = 0; c < channels; c++) {
    for (let y = 0; y < h; y++) {
      if ((y & 31) === 0) { check(opts); if (opts && opts.onProgress) opts.onProgress((c + y / h) / channels); }
      hist.fill(0);
      for (let j = -r; j <= r; j++) { const row = clamp(y + j, 0, h - 1) * w; for (let i = -r; i <= r; i++) hist[d[(row + xs[i + r + 1]) * 4 + c]]++; }
      let m = 0, lt = 0;
      while (lt + hist[m] <= target) { lt += hist[m]; m++; }
      for (let x = 0; x < w; x++) {
        if (x > 0) {
          const xo = xs[x], xa = xs[x + 2 * r + 1];   // column leaving (x-1-r) and entering (x+r)
          for (let j = -r; j <= r; j++) {
            const row = clamp(y + j, 0, h - 1) * w;
            const vo = d[(row + xo) * 4 + c], va = d[(row + xa) * 4 + c];
            hist[vo]--; if (vo < m) lt--;
            hist[va]++; if (va < m) lt++;
          }
          while (lt > target) { m--; lt -= hist[m]; }
          while (lt + hist[m] <= target) { lt += hist[m]; m++; }
        }
        out[(y * w + x) * 4 + c] = m;
      }
    }
  }
  return out;
}
