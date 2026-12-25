// Comic pack, dot effects: Colour halftone, Halftone pattern, Mezzotint, Pointillize.
import { clamp, eachRow, hash2, parseColor } from './core.mjs?v=7a922d3f';
import { reduceField, mapField, sampleField, fieldStep, makeScreen, locate, inkAt } from './pack-comic-screen.mjs?v=2ad49fcc';

const out4 = img => new Uint8ClampedArray(img.data.length);

export const dots = {
  // Four ink screens (cyan, magenta, yellow, black) at their own angles, dots as big as the ink amount needs.
  'color-halftone'(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = out4(img), cell = Math.max(2, p.maxRadius * Math.SQRT2);
    const F = reduceField(img, fieldStep(cell), opts);
    const CMYK = mapField(F, 4, (s, i, q, j) => {
      const r = s[i] / 255, g = s[i + 1] / 255, b = s[i + 2] / 255, k = 1 - Math.max(r, g, b), den = 1 - k;
      q[j] = den > 1e-6 ? (1 - r - k) / den : 0; q[j + 1] = den > 1e-6 ? (1 - g - k) / den : 0; q[j + 2] = den > 1e-6 ? (1 - b - k) / den : 0; q[j + 3] = k;
    });
    const S = [p.angleC, p.angleM, p.angleY, p.angleK].map(a => makeScreen(w, h, a, cell)), ink = [0, 0, 0, 0];
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const a = d[i + 3];
        if (!a) continue;
        for (let c = 0; c < 4; c++) { const s = S[c]; locate(s, x, y); ink[c] = inkAt(s, clamp(sampleField(CMYK, c, s.cx, s.cy), 0, 1), s.d); }
        const kk = 1 - ink[3];
        o[i] = 255 * (1 - ink[0]) * kk; o[i + 1] = 255 * (1 - ink[1]) * kk; o[i + 2] = 255 * (1 - ink[2]) * kk; o[i + 3] = a;
      }
    });
    return { width: w, height: h, data: o };
  },

  // The picture in two colours only, as dots, rings or lines.
  'halftone-pattern'(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = out4(img), cell = Math.max(2, p.size);
    const ink = parseColor(p.ink), paper = parseColor(p.paper), k = 1 + p.contrast / 50;
    const F = mapField(reduceField(img, fieldStep(cell), opts), 1, (s, i, q, j) => { const t = 1 - (0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2]) / 255; q[j] = clamp((t - 0.5) * k + 0.5, 0, 1); });
    const S = makeScreen(w, h, p.pattern === 'line' ? 45 : 45, cell, p.pattern === 'dot' ? 'dot' : p.pattern === 'circle' ? 'circle' : 'line');
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const a = d[i + 3];
        if (!a) continue;
        locate(S, x, y);
        const c = inkAt(S, sampleField(F, 0, S.cx, S.cy), S.d);
        o[i] = paper[0] + (ink[0] - paper[0]) * c; o[i + 1] = paper[1] + (ink[1] - paper[1]) * c; o[i + 2] = paper[2] + (ink[2] - paper[2]) * c; o[i + 3] = a;
      }
    });
    return { width: w, height: h, data: o };
  },

  // Random black-and-white (or primary colour) dots, lines or strokes whose density follows the tone.
  mezzotint(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = out4(img), t = p.type, sd = p.seed | 0;
    const kind = t.endsWith('dots') ? 'dots' : t.endsWith('lines') ? 'lines' : 'strokes', size = t.split(' ')[0];
    const blk = { fine: 1, medium: 2, grainy: 3, coarse: 4 }[size] || 1, run = { short: 6, medium: 16, long: 40 }[size] || 16;
    const thr = (x, y, ch) => {
      const s = sd + ch * 7919;
      if (kind === 'dots') {
        const bx = Math.floor(x / blk), by = Math.floor(y / blk);
        if (size === 'grainy') { const u = 0.5 * hash2(bx, by, s) + 0.5 * hash2(Math.floor(x / (blk * 2)), Math.floor(y / (blk * 2)), s + 11); return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u); }   // two scales of grain, levelled so the density still follows the tone
        return hash2(bx, by, s);
      }
      const u = kind === 'lines' ? x : x + y, v = kind === 'lines' ? y : x - y;
      return hash2(Math.floor((u + hash2(v, 0, s + 3) * run) / run), v, s);
    };
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const a = d[i + 3];
        if (!a) continue;
        if (p.color) { for (let c = 0; c < 3; c++) o[i + c] = d[i + c] / 255 > thr(x, y, c) ? 255 : 0; }
        else { const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255, v = l > thr(x, y, 0) ? 255 : 0; o[i] = o[i + 1] = o[i + 2] = v; }
        o[i + 3] = a;
      }
    });
    return { width: w, height: h, data: o };
  },

  // Round dots at jittered places, each in the average colour under it, on a background colour.
  pointillize(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = out4(img), s = p.size, gw = Math.ceil(w / s) + 2, gh = Math.ceil(h / s) + 2, sd = p.seed | 0;
    const F = reduceField(img, fieldStep(s), opts), bg = parseColor(p.background), rad = s * 0.62;
    const px = new Float32Array(gw * gh), py = new Float32Array(gw * gh), col = new Float32Array(gw * gh * 3), pr = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const q = gy * gw + gx, x = (gx - 1 + 0.1 + 0.8 * hash2(gx, gy, sd)) * s, y = (gy - 1 + 0.1 + 0.8 * hash2(gx, gy, sd + 777)) * s;
      px[q] = x; py[q] = y; pr[q] = hash2(gx, gy, sd + 31);
      for (let c = 0; c < 3; c++) col[q * 3 + c] = sampleField(F, c, x, y);
    }
    const cq = new Int32Array(9), cc = new Float32Array(9);
    eachRow(h, opts, y => {
      const gy0 = Math.floor(y / s) + 1;
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const a = d[i + 3];
        if (!a) continue;
        const gx0 = Math.floor(x / s) + 1;
        let n = 0;
        for (let j = gy0 - 1; j <= gy0 + 1; j++) for (let k = gx0 - 1; k <= gx0 + 1; k++) {
          if (j < 0 || k < 0 || j >= gh || k >= gw) continue;
          const q = j * gw + k, dx = x + 0.5 - px[q], dy = y + 0.5 - py[q], cov = rad - Math.sqrt(dx * dx + dy * dy) + 0.5;
          if (cov <= 0) continue;
          let m = n++;                                              // insertion by priority, lowest first (painted first)
          while (m > 0 && pr[cq[m - 1]] > pr[q]) { cq[m] = cq[m - 1]; cc[m] = cc[m - 1]; m--; }
          cq[m] = q; cc[m] = cov > 1 ? 1 : cov;
        }
        let r = bg[0], g = bg[1], b = bg[2];
        for (let m = 0; m < n; m++) { const q = cq[m] * 3, c = cc[m]; r += (col[q] - r) * c; g += (col[q + 1] - g) * c; b += (col[q + 2] - b) * c; }
        o[i] = r; o[i + 1] = g; o[i + 2] = b; o[i + 3] = a;
      }
    });
    return { width: w, height: h, data: o };
  },
};
