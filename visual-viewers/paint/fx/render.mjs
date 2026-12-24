// Render filters: they paint onto the picture (clouds replace it, the others lay over it). Seeded, so they repeat.
import { clamp, clamp8, parseColor, makeNoise, eachRow, overPx, clone } from './core.mjs?v=0';

function cloudValue(noise, x, y, scale, detail) { return clamp(0.5 + noise.fbm(x / scale, y / scale, detail) * 1.15, 0, 1); }

export const impl = {
  clouds(img, p, opts) {
    const { width: w, height: h } = img, out = new Uint8ClampedArray(w * h * 4), n = makeNoise(p.seed), a = parseColor(p.fg), b = parseColor(p.bg);
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const v = cloudValue(n, x, y, p.scale, p.detail);
        out[i] = a[0] + (b[0] - a[0]) * v + 0.5; out[i + 1] = a[1] + (b[1] - a[1]) * v + 0.5; out[i + 2] = a[2] + (b[2] - a[2]) * v + 0.5; out[i + 3] = 255;
      }
    });
    return { width: w, height: h, data: out };
  },
  'difference-clouds'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), n = makeNoise(p.seed);
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const v = cloudValue(n, x, y, p.scale, p.detail) * 255;
        out[i] = Math.abs(d[i] - v) + 0.5; out[i + 1] = Math.abs(d[i + 1] - v) + 0.5; out[i + 2] = Math.abs(d[i + 2] - v) + 0.5; out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  plasma(img, p, opts) {
    const { width: w, height: h } = img, out = new Uint8ClampedArray(w * h * 4), n1 = makeNoise(p.seed), n2 = makeNoise(p.seed + 1000), t = p.turbulence, S = p.scale;
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const wx = x / S + t * 0.5 * n2.fbm(x / S, y / S, 3), wy = y / S + t * 0.5 * n2.fbm(x / S + 31.7, y / S + 17.3, 3);
        const v = n1.fbm(wx, wy, 5) * 2.2;
        out[i] = 127.5 + 127.5 * Math.sin(Math.PI * 2 * v + 0); out[i + 1] = 127.5 + 127.5 * Math.sin(Math.PI * 2 * v + 2.1); out[i + 2] = 127.5 + 127.5 * Math.sin(Math.PI * 2 * v + 4.2); out[i + 3] = 255;
      }
    });
    return { width: w, height: h, data: out };
  },
  checkerboard(img, p, opts) {
    const { width: w, height: h } = img, out = clone(img).data, c1 = parseColor(p.color1), c2 = parseColor(p.color2), op = p.opacity / 100, s = p.size;
    eachRow(h, opts, y => {
      const row = Math.floor(y / s);
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { const c = (Math.floor(x / s) + row) & 1 ? c2 : c1; overPx(out, i, c[0], c[1], c[2], op); }
    });
    return { width: w, height: h, data: out };
  },
  grid(img, p, opts) {
    const { width: w, height: h } = img, out = clone(img).data, c = parseColor(p.color), op = p.opacity / 100, s = p.size, lw = Math.min(p.line, s);
    eachRow(h, opts, y => {
      const hy = y % s < lw;
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) if (hy || x % s < lw) overPx(out, i, c[0], c[1], c[2], op);
    });
    return { width: w, height: h, data: out };
  },
  'lens-flare'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), diag = Math.hypot(w, h), cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), k = p.brightness / 100;
    const mx = (w - 1) / 2, my = (h - 1) / 2, ghosts = [[0.4, 0.05, [255, 200, 120], 0.35], [0.7, 0.09, [120, 255, 160], 0.25], [1.0, 0.03, [255, 255, 255], 0.5], [1.4, 0.12, [140, 160, 255], 0.2], [1.8, 0.05, [255, 150, 150], 0.3]];
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const dx = x - cx, dy = y - cy, dd = Math.hypot(dx, dy) / diag;
        let r = 0, g = 0, b = 0;
        const core = Math.exp(-(dd * dd) / (2 * 0.012 * 0.012)) * 1.1 + Math.exp(-(dd * dd) / (2 * 0.06 * 0.06)) * 0.45 + 0.04 / (1 + dd * 40);
        r += core * 255; g += core * 245; b += core * 225;
        const ring = Math.exp(-((dd - 0.16) ** 2) / (2 * 0.006 * 0.006)) * 0.18; r += ring * 255; g += ring * 200; b += ring * 255;
        for (const [t, rad, col, amp] of ghosts) {
          const gx = cx + (mx - cx) * t, gy = cy + (my - cy) * t, gd = Math.hypot(x - gx, y - gy) / diag, f = Math.exp(-(gd * gd) / (2 * rad * rad * 0.5)) * amp * 0.5;
          r += f * col[0]; g += f * col[1]; b += f * col[2];
        }
        out[i] = clamp8(d[i] + r * k); out[i + 1] = clamp8(d[i + 1] + g * k); out[i + 2] = clamp8(d[i + 2] + b * k); out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
};
