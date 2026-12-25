// The comic effect pack: cartoon looks, pop art, manga, cel shading, speed lines (+ the dot effects of pack-comic-dots.mjs).
// Reuses: surface blur (edge-keeping smoothing), posterize (inside flatten), the Gaussian of core.mjs. Private pieces live in pack-comic-util.mjs / -screen.mjs.
import { clamp, eachRow, gaussBuf, hash2, parseColor, rgb2hsl, hsl2rgb } from './core.mjs?v=7a922d3f';
import { dots } from './pack-comic-dots.mjs?v=90446f23';
import { reduceField, mapField, sampleField, fieldStep, makeScreen, locate, inkAt } from './pack-comic-screen.mjs?v=2ad49fcc';
import { smoothImg, resizeImg, flatten, lumaPlane, inkLines, smoothstep, bandPick, BAND_T, slope } from './pack-comic-util.mjs?v=dd265767';

const INK = [22, 18, 30];
const lineT = amount => 96 - amount * 0.8;                    // line amount 0..100 -> edge contrast where a line starts
// put ink lines (coverage plane) over straight RGBA data, and give back the source alpha
function finish(o, src, cov, lineCol, k = 1) {
  const d = src.data;
  for (let p = 0, i = 0; i < o.length; p++, i += 4) {
    const a = d[i + 3];
    if (!a) { o[i] = o[i + 1] = o[i + 2] = o[i + 3] = 0; continue; }
    if (cov) { const c = cov[p] * k; if (c > 0) { o[i] += (lineCol[0] - o[i]) * c; o[i + 1] += (lineCol[1] - o[i + 1]) * c; o[i + 2] += (lineCol[2] - o[i + 2]) * c; } }
    o[i + 3] = a;
  }
  return { width: src.width, height: src.height, data: o };
}

// ---- pop art on one picture with one palette ----
const SCHEMES = {
  classic: ['#1a1a40', '#e4002b', '#ffd100', '#ffe9c4', '#ffffff'],
  sunset: ['#2b0a3d', '#c2185b', '#ff6f3c', '#ffc93c', '#fff6d5'],
  neon: ['#12002b', '#7a00ff', '#ff2e93', '#00e5ff', '#f4ff52'],
  cool: ['#0a1d3b', '#1565c0', '#26c6da', '#a5f3e0', '#fffde7'],
};
const SCHEME_NAMES = Object.keys(SCHEMES);
function popPanel(img, p, scheme, opts) {
  const { width: w, height: h } = img, n = p.bands, pal = SCHEMES[scheme].map(c => parseColor(c));
  const cols = []; for (let i = 0; i < n; i++) cols.push(pal[Math.round(i * 4 / (n - 1))]);
  const S = smoothImg(img, 2 + p.smoothness * 1.6, 14 + p.smoothness * 3, opts), L = lumaPlane(S.data, w * h);
  const hist = new Uint32Array(256); let tot = 0;
  for (let q = 0; q < w * h; q++) if (img.data[q * 4 + 3]) { hist[L[q] | 0]++; tot++; }
  const ths = []; { let acc = 0, v = 0; for (let i = 1; i < n; i++) { while (v < 255 && acc + hist[v] < tot * i / n) acc += hist[v++]; ths.push(v + 0.5); } }
  const cov = p.lineAmount > 0 ? inkLines(L.slice(), w, h, 1.6, lineT(p.lineAmount), opts) : null, o = new Uint8ClampedArray(w * h * 4);
  eachRow(h, opts, y => {
    for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
      const k = bandPick(L[q], slope(L, w, h, x, y), ths), t = BAND_T[0], a = cols[k], b = cols[Math.min(n - 1, k + 1)];
      o[i] = a[0] + (b[0] - a[0]) * t; o[i + 1] = a[1] + (b[1] - a[1]) * t; o[i + 2] = a[2] + (b[2] - a[2]) * t;
    }
  });
  return finish(o, img, cov, [13, 13, 18]);
}

export const impl = {
  ...dots,

  // Smooth flat colours with bold dark outlines.
  cartoon(img, p, opts) {
    const { width: w, height: h } = img;
    const S = smoothImg(img, 2 + p.smoothness * 1.6, 14 + p.smoothness * 3, opts), L = lumaPlane(S.data, w * h);
    flatten(S, p.levels, 24, 8, 1.15, opts);
    const cov = p.lineAmount > 0 ? inkLines(L, w, h, p.lineThickness, lineT(p.lineAmount), opts) : null;
    return finish(S.data, img, cov, parseColor(p.lineColor, INK));
  },

  // Ink lines, a few bright colours and halftone dots in the shadows.
  'comic-book'(img, p, opts) {
    const { width: w, height: h } = img, cell = p.dotSize;
    const S = smoothImg(img, 2 + p.smoothness * 1.6, 14 + p.smoothness * 3, opts), L = lumaPlane(S.data, w * h);
    const F = mapField(reduceField(S, fieldStep(cell), opts), 1, (s, i, q, j) => {
      const l = (0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2]) / 255;
      q[j] = clamp((0.62 - l) / 0.62, 0, 1) ** 0.85 * p.shadows / 100;
    });
    flatten(S, p.levels, 12, 4, 1.5, opts);
    const o = S.data, scr = makeScreen(w, h, 45, cell);
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        locate(scr, x, y);
        const c = inkAt(scr, sampleField(F, 0, scr.cx, scr.cy), scr.d);
        if (c > 0) { o[i] += (INK[0] - o[i]) * c; o[i + 1] += (INK[1] - o[i + 1]) * c; o[i + 2] += (INK[2] - o[i + 2]) * c; }
      }
    });
    const cov = p.lineAmount > 0 ? inkLines(L, w, h, p.lineThickness, lineT(p.lineAmount), opts) : null;
    return finish(o, img, cov, INK);
  },

  // Flat bold colours from a palette; four panels give four colour schemes.
  'pop-art'(img, p, opts) {
    const { width: w, height: h } = img, s0 = Math.max(0, SCHEME_NAMES.indexOf(p.scheme));
    if (!p.panels) return popPanel(img, p, p.scheme, opts);
    const pw = Math.ceil(w / 2), ph = Math.ceil(h / 2), small = resizeImg(img, pw, ph, opts), o = new Uint8ClampedArray(w * h * 4);
    for (let n = 0; n < 4; n++) {
      const P = popPanel(small, p, SCHEME_NAMES[(s0 + n) % 4], opts), ox = (n & 1) * pw, oy = (n >> 1) * ph;
      for (let y = 0; y < ph && oy + y < h; y++) for (let x = 0; x < pw && ox + x < w; x++) { const si = (y * pw + x) * 4, di = ((oy + y) * w + ox + x) * 4; o[di] = P.data[si]; o[di + 1] = P.data[si + 1]; o[di + 2] = P.data[si + 2]; o[di + 3] = P.data[si + 3]; }
    }
    return { width: w, height: h, data: o };
  },

  // Black ink, solid black shadows and screentone dots of a few densities for the greys.
  'manga-screentone'(img, p, opts) {
    const { width: w, height: h } = img, n = p.tones;
    const S = smoothImg(img, 1 + p.smoothness * 1.3, 12 + p.smoothness * 3, opts), L = lumaPlane(S.data, w * h);
    const tb = p.black * 2.55, ths = [], cvs = [1];
    for (let j = 0; j <= n; j++) ths.push(tb + (232 - tb) * j / n);
    for (let j = 1; j <= n; j++) cvs.push(0.78 - 0.66 * (j - 1) / Math.max(1, n - 1)); cvs.push(0);
    const cov = p.lineAmount > 0 ? inkLines(L.slice(), w, h, p.lineThickness, lineT(p.lineAmount), opts) : null;
    const scr = makeScreen(w, h, p.angle, p.dotSize), o = new Uint8ClampedArray(w * h * 4), d = img.data;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        if (!d[i + 3]) continue;
        const k = bandPick(L[q], slope(L, w, h, x, y), ths), t = BAND_T[0];
        locate(scr, x, y);
        let ink = inkAt(scr, cvs[k], scr.d);
        if (t > 0) ink += (inkAt(scr, cvs[k + 1], scr.d) - ink) * t;
        if (cov) ink = 1 - (1 - ink) * (1 - cov[q]);
        const v = 255 * (1 - ink); o[i] = o[i + 1] = o[i + 2] = v; o[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: o };
  },

  // Anime look: flat colours, two or three light bands, soft highlights, thin dark outlines.
  'cel-shading'(img, p, opts) {
    const { width: w, height: h } = img, n = p.bands;
    const S = smoothImg(img, 2 + p.smoothness * 1.2, 14 + p.smoothness * 3, opts), sd = S.data, L = lumaPlane(sd, w * h);
    const ths = n === 2 ? [120] : [80, 165], lv = n === 2 ? [0.3, 0.7] : [0.24, 0.52, 0.8], str = p.shade / 100;
    const cov = p.lineAmount > 0 ? inkLines(L.slice(), w, h, p.lineThickness, lineT(p.lineAmount), opts) : null;
    const G = new Float32Array(w * h);                                  // soft highlight mask, blurred below
    for (let q = 0; q < w * h; q++) G[q] = smoothstep(ths[ths.length - 1] + 30, 250, L[q]);
    const Gb = p.highlights > 0 ? gaussBuf(G, w, h, 1, 1.5 + Math.max(w, h) / 400, undefined, opts) : null;
    const o = new Uint8ClampedArray(w * h * 4), col = [[0, 0, 0], [0, 0, 0]], d = img.data;
    const shade = (hq, sq, band, out) => {                           // colour of one light band (shadow band is a little cooler)
      const sh = band === 0 ? 1 : 0, l = 0.52 + (lv[band] - 0.52) * (0.3 + 0.7 * str);
      const c = hsl2rgb(hq - sh * 14, Math.min(1, sq * (1 + sh * 0.12)), clamp(l, 0.05, 0.95));
      out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
    };
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        if (!d[i + 3]) continue;
        const hsl = rgb2hsl(sd[i], sd[i + 1], sd[i + 2]), hq = Math.round(hsl[0] / 12) * 12, sq = Math.round(hsl[1] * 5) / 5;
        const k = bandPick(L[q], slope(L, w, h, x, y), ths), t = BAND_T[0];
        shade(hq, sq, k, col[0]);
        let r = col[0][0], g = col[0][1], b = col[0][2];
        if (t > 0) { shade(hq, sq, k + 1, col[1]); r += (col[1][0] - r) * t; g += (col[1][1] - g) * t; b += (col[1][2] - b) * t; }
        if (Gb) { const gl = Gb[q] * p.highlights / 100 * 0.7; r += (255 - r) * gl; g += (255 - g) * gl; b += (255 - b) * gl; }
        o[i] = r; o[i + 1] = g; o[i + 2] = b;
        if (cov) { const c = cov[q] * 0.9; o[i] *= 1 - c * 0.8; o[i + 1] *= 1 - c * 0.8; o[i + 2] *= 1 - c * 0.8; }
        o[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: o };
  },

  // Lines racing towards a centre point.
  'speed-lines'(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = new Uint8ClampedArray(d), K = p.density, sd = p.seed | 0;
    const cx = p.center.x * w, cy = p.center.y * h, Rmax = Math.max(1, Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)));
    const clearR = Rmax * p.clear / 100, span = Rmax - clearR, len = p.length / 100, col = parseColor(p.color), op = p.opacity / 100, TAU = Math.PI * 2;
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, r = Math.sqrt(dx * dx + dy * dy);
        if (r <= clearR) continue;
        let f = Math.atan2(dy, dx) / TAU * K; if (f < 0) f += K;
        const s0 = Math.floor(f), pxPer = TAU * r / K;
        let best = 0;
        for (let ds = -1; ds <= 1; ds++) {
          const s = s0 + ds, sm = ((s % K) + K) % K, c = s + 0.5 + (hash2(sm, 1, sd) - 0.5) * 0.7, hw = 0.1 + 0.3 * hash2(sm, 2, sd);
          const cov = (hw - Math.abs(f - c)) * pxPer + 0.5;
          if (cov <= 0) continue;
          const start = clearR + span * (1 - len) * (0.55 + 0.45 * hash2(sm, 3, sd)), ramp = smoothstep(start - 0.02 * Rmax, start + 0.1 * Rmax, r);
          const v = (cov > 1 ? 1 : cov) * ramp; if (v > best) best = v;
        }
        const c = best * op;
        if (c > 0) { o[i] += (col[0] - o[i]) * c; o[i + 1] += (col[1] - o[i + 1]) * c; o[i + 2] += (col[2] - o[i + 2]) * c; }
      }
    });
    return { width: w, height: h, data: o };
  },
};
