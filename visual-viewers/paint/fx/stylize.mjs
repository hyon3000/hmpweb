// Stylize, edge and artistic filters.
import { clamp, clamp8, clone, eachRow, rng, hash2, blurRGBA, check } from './core.mjs?v=0';

function lumaPlane(d, n) { const L = new Float32Array(n); for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; return L; }
const at = (L, w, h, x, y) => L[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
function bilin(L, w, h, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  return (at(L, w, h, x0, y0) * (1 - fx) + at(L, w, h, x0 + 1, y0) * fx) * (1 - fy) + (at(L, w, h, x0, y0 + 1) * (1 - fx) + at(L, w, h, x0 + 1, y0 + 1) * fx) * fy;
}
// 3x3 gradient (Sobel) of a plane at (x, y)
function sobel(L, w, h, x, y, out) {
  const a = at(L, w, h, x - 1, y - 1), b = at(L, w, h, x, y - 1), c = at(L, w, h, x + 1, y - 1), d = at(L, w, h, x - 1, y), f = at(L, w, h, x + 1, y), g = at(L, w, h, x - 1, y + 1), hh = at(L, w, h, x, y + 1), i = at(L, w, h, x + 1, y + 1);
  out[0] = (c + 2 * f + i) - (a + 2 * d + g); out[1] = (g + 2 * hh + i) - (a + 2 * b + c);
}

export const impl = {
  emboss(img, p, opts) {
    const { width: w, height: h, data: d } = img, L = lumaPlane(d, w * h), out = new Uint8ClampedArray(d.length), a = p.angle * Math.PI / 180, dx = Math.cos(a) * p.height / 3, dy = -Math.sin(a) * p.height / 3, k = p.amount / 100 * 1.5;
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { const v = clamp8(128 + k * (bilin(L, w, h, x + dx, y + dy) - bilin(L, w, h, x - dx, y - dy))); out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = d[i + 3]; }
    });
    return { width: w, height: h, data: out };
  },
  solarize(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), t = p.threshold;
    eachRow(h, opts, y => { for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) { for (let c = 0; c < 3; c++) out[i + c] = d[i + c] > t ? 255 - d[i + c] : d[i + c]; out[i + 3] = d[i + 3]; } });
    return { width: w, height: h, data: out };
  },
  'find-edges'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), planes = [0, 1, 2].map(c => { const P = new Float32Array(w * h); for (let q = 0; q < w * h; q++) P[q] = d[q * 4 + c]; return P; }), g = [0, 0];
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { for (let c = 0; c < 3; c++) { sobel(planes[c], w, h, x, y, g); out[i + c] = 255 - Math.hypot(g[0], g[1]) * 0.5; } out[i + 3] = d[i + 3]; }
    });
    return { width: w, height: h, data: out };
  },
  'sobel-edges'(img, p, opts) {
    const { width: w, height: h, data: d } = img, L = lumaPlane(d, w * h), out = new Uint8ClampedArray(d.length), g = [0, 0], dir = p.direction;
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        sobel(L, w, h, x, y, g);
        const m = (dir === 'horizontal' ? Math.abs(g[1]) : dir === 'vertical' ? Math.abs(g[0]) : Math.hypot(g[0], g[1])) * 0.35 * p.gain, v = clamp8(p.invert ? 255 - m : m);
        out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  'laplace-edges'(img, p, opts) {
    const { width: w, height: h, data: d } = img, L = lumaPlane(d, w * h), out = new Uint8ClampedArray(d.length);
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const s = at(L, w, h, x - 1, y - 1) + at(L, w, h, x, y - 1) + at(L, w, h, x + 1, y - 1) + at(L, w, h, x - 1, y) + at(L, w, h, x + 1, y) + at(L, w, h, x - 1, y + 1) + at(L, w, h, x, y + 1) + at(L, w, h, x + 1, y + 1);
        const m = Math.abs(8 * L[y * w + x] - s) * 0.5 * p.gain, v = clamp8(p.invert ? 255 - m : m);
        out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  'glowing-edges'(img, p, opts) {
    const { width: w, height: h } = img, soft = { width: w, height: h, data: p.smoothness > 1 ? blurRGBA(img, (p.smoothness - 1) * 0.35, (p.smoothness - 1) * 0.35, opts) : img.data };
    const d = soft.data, out = new Uint8ClampedArray(d.length), planes = [0, 1, 2].map(c => { const P = new Float32Array(w * h); for (let q = 0; q < w * h; q++) P[q] = d[q * 4 + c]; return P; }), g = [0, 0], gain = p.brightness / 8, wd = Math.max(1, Math.round(p.width));
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        for (let c = 0; c < 3; c++) { const P = planes[c]; g[0] = (at(P, w, h, x + wd, y) - at(P, w, h, x - wd, y)) * 1; g[1] = (at(P, w, h, x, y + wd) - at(P, w, h, x, y - wd)) * 1; out[i + c] = Math.hypot(g[0], g[1]) * gain * 1.6; }
        out[i + 3] = img.data[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  crystallize(img, p, opts) {
    const { width: w, height: h, data: d } = img, s = p.size, gw = Math.ceil(w / s) + 1, gh = Math.ceil(h / s) + 1;
    const fx = new Float32Array(gw * gh), fy = new Float32Array(gw * gh), sum = new Float64Array(gw * gh * 5), ids = new Int32Array(w * h);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) { fx[gy * gw + gx] = (gx + 0.15 + 0.7 * hash2(gx, gy, p.seed)) * s; fy[gy * gw + gx] = (gy + 0.15 + 0.7 * hash2(gx, gy, p.seed + 777)) * s; }
    eachRow(h, opts, y => {
      const cy = Math.floor(y / s);
      for (let x = 0; x < w; x++) {
        const cx = Math.floor(x / s); let best = 1e18, bi = 0;
        for (let j = Math.max(0, cy - 1); j <= Math.min(gh - 1, cy + 1); j++) for (let i = Math.max(0, cx - 1); i <= Math.min(gw - 1, cx + 1); i++) {
          const q = j * gw + i, dd = (fx[q] - x) ** 2 + (fy[q] - y) ** 2; if (dd < best) { best = dd; bi = q; }
        }
        ids[y * w + x] = bi;
        const o = (y * w + x) * 4, a = d[o + 3], k = a / 255, b = bi * 5;
        sum[b] += d[o] * k; sum[b + 1] += d[o + 1] * k; sum[b + 2] += d[o + 2] * k; sum[b + 3] += a; sum[b + 4]++;
      }
    }, 0, 0.8);
    const out = new Uint8ClampedArray(d.length);
    for (let q = 0; q < w * h; q++) {
      const b = ids[q] * 5, a = sum[b + 3], o = q * 4;
      if (a <= 0) continue;
      out[o] = sum[b] * 255 / a + 0.5; out[o + 1] = sum[b + 1] * 255 / a + 0.5; out[o + 2] = sum[b + 2] * 255 / a + 0.5; out[o + 3] = a / sum[b + 4] + 0.5;
    }
    return { width: w, height: h, data: out };
  },
  diffuse(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), D = p.distance;
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const sx = clamp(x + Math.round((hash2(x, y, p.seed) * 2 - 1) * D), 0, w - 1), sy = clamp(y + Math.round((hash2(x, y, p.seed + 91) * 2 - 1) * D), 0, h - 1), q = (sy * w + sx) * 4;
        out[i] = d[q]; out[i + 1] = d[q + 1]; out[i + 2] = d[q + 2]; out[i + 3] = d[q + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  wind(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d), L = lumaPlane(d, w * h), dir = p.direction === 'left' ? 1 : -1;     // wind from the left blows to the right
    eachRow(h, opts, y => {
      const r = rng(p.seed * 31 + y * 17 + 5);
      const x0 = dir > 0 ? 1 : w - 2, x1 = dir > 0 ? w : -1;
      for (let x = x0; x !== x1; x += dir) {
        if (Math.abs(L[y * w + x] - L[y * w + x - dir]) < p.sensitivity) continue;
        const len = Math.round(p.length * (0.25 + 0.75 * r())), src = (y * w + x) * 4;
        for (let t = 1; t <= len; t++) { const xx = x + dir * t; if (xx < 0 || xx >= w) break; const o = (y * w + xx) * 4; out[o] = d[src]; out[o + 1] = d[src + 1]; out[o + 2] = d[src + 2]; out[o + 3] = d[src + 3]; }
      }
    });
    return { width: w, height: h, data: out };
  },
  tiles(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d), ts = Math.max(1, Math.ceil(w / p.count)), r = rng(p.seed), maxo = Math.round(ts * p.offset / 100);
    for (let ty = 0; ty < h; ty += ts) {
      check(opts);
      for (let tx = 0; tx < w; tx += ts) {
        const ox = Math.round((r() * 2 - 1) * maxo), oy = Math.round((r() * 2 - 1) * maxo);
        for (let y = ty; y < Math.min(h, ty + ts); y++) {
          const yy = y + oy; if (yy < 0 || yy >= h) continue;
          for (let x = tx; x < Math.min(w, tx + ts); x++) { const xx = x + ox; if (xx < 0 || xx >= w) continue; const s = (y * w + x) * 4, o = (yy * w + xx) * 4; out[o] = d[s]; out[o + 1] = d[s + 1]; out[o + 2] = d[s + 2]; out[o + 3] = d[s + 3]; }
        }
      }
    }
    return { width: w, height: h, data: out };
  },
  'oil-paint'(img, p, opts) { return kuwahara(img, p.radius, p.detail / 100 * 0.6, opts); },
};

// Kuwahara: of the four squares around a pixel take the colour of the calmest one. Integral images per strip keep it fast for any radius.
function kuwahara(img, R, keep, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), STRIP = 96, W1 = w + 1;
  for (let y0 = 0; y0 < h; y0 += STRIP) {
    check(opts); if (opts && opts.onProgress) opts.onProgress(y0 / h);
    const y1 = Math.min(h, y0 + STRIP), s0 = Math.max(0, y0 - R), s1 = Math.min(h, y1 + R + 1), sh = s1 - s0;
    const I = [0, 1, 2, 3, 4, 5].map(() => new Float64Array(W1 * (sh + 1)));      // r*a, g*a, b*a, a, L, L*L
    for (let y = 0; y < sh; y++) {
      const run = [0, 0, 0, 0, 0, 0];
      for (let x = 0; x < w; x++) {
        const i = ((s0 + y) * w + x) * 4, a = d[i + 3], k = a / 255, L = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        run[0] += d[i] * k; run[1] += d[i + 1] * k; run[2] += d[i + 2] * k; run[3] += a; run[4] += L; run[5] += L * L;
        const o = (y + 1) * W1 + x + 1, up = y * W1 + x + 1;
        for (let c = 0; c < 6; c++) I[c][o] = I[c][up] + run[c];
      }
    }
    const rect = (c, xa, ya, xb, yb) => I[c][(yb + 1 - s0) * W1 + xb + 1] - I[c][(ya - s0) * W1 + xb + 1] - I[c][(yb + 1 - s0) * W1 + xa] + I[c][(ya - s0) * W1 + xa];
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        let bestV = Infinity, bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
        for (let q = 0; q < 4; q++) {
          const xa = q & 1 ? x : Math.max(0, x - R), xb = q & 1 ? Math.min(w - 1, x + R) : x, ya = q & 2 ? y : Math.max(s0, y - R), yb = q & 2 ? Math.min(s1 - 1, y + R) : y;
          const n = (xb - xa + 1) * (yb - ya + 1), m = rect(4, xa, ya, xb, yb) / n, v = rect(5, xa, ya, xb, yb) / n - m * m;
          if (v < bestV) { bestV = v; bx0 = xa; by0 = ya; bx1 = xb; by1 = yb; }
        }
        const n = (bx1 - bx0 + 1) * (by1 - by0 + 1), A = rect(3, bx0, by0, bx1, by1), o = (y * w + x) * 4;
        if (A <= 0) { out[o] = d[o]; out[o + 1] = d[o + 1]; out[o + 2] = d[o + 2]; out[o + 3] = 0; continue; }
        for (let c = 0; c < 3; c++) out[o + c] = rect(c, bx0, by0, bx1, by1) * 255 / A * (1 - keep) + d[o + c] * keep + 0.5;
        out[o + 3] = d[o + 3];
      }
    }
  }
  return { width: w, height: h, data: out };
}
