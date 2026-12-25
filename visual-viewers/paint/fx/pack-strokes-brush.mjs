// Strokes pack, Brush strokes: accented edges, angled strokes, crosshatch, dark strokes, ink outlines, spatter, sprayed strokes, sumi-e.
import { toPremul, fromPremul, blurRGBA, check, eachRow, hash2, clone } from './core.mjs?v=7a922d3f';
import { impl as stylize } from './stylize.mjs?v=a5154a5a';
import { smooth, DIRS, lumaPlane, blurPlane, lineBlur, streak, sobelMag } from './pack-strokes-util.mjs?v=7dbcba63';

const clamp255 = v => (v < 0 ? 0 : v > 255 ? 255 : v);
const out4 = img => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data.length) });
// the picture smoothed along a stroke direction (premultiplied inside); returns straight RGBA bytes
function strokeSmooth(img, dir, len, opts) {
  const f = toPremul(img.data), [dx, dy] = DIRS[dir];
  lineBlur(f, img.width, img.height, 4, len / 2, dx, dy, opts);
  return fromPremul(f, new Uint8ClampedArray(img.data.length));
}

export const impl = {
  'accented-edges'(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = out4(img), od = o.data;
    const L = blurPlane(lumaPlane(d), w, h, (p.smoothness - 1) * 0.3, opts), mag = sobelMag(L, w, h, p.width, opts);
    const white = p.brightness >= 25, k = Math.abs(p.brightness - 25) / 25, tone = white ? 255 : 0;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const e = smooth(6, 40, mag[q]) * k, ee = e * (white ? 0.95 : 0.9);
        od[i] = d[i] + (tone - d[i]) * ee; od[i + 1] = d[i + 1] + (tone - d[i + 1]) * ee; od[i + 2] = d[i + 2] + (tone - d[i + 2]) * ee; od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  'angled-strokes'(img, p, opts) {
    const { width: w, height: h, data: d } = img, n = w * h, len = p.length;
    const L = blurPlane(lumaPlane(d), w, h, 1, opts), t = p.balance / 100 * 255, zs = lenZ(len);
    const A = strokeSmooth(img, 'right diagonal', len * 0.8, opts), B = strokeSmooth(img, 'left diagonal', len * 0.8, opts);
    const za = streak(w, h, len * 0.7, 'right diagonal', 11, opts, 1), zb = streak(w, h, len * 0.7, 'left diagonal', 12, opts, 1);
    const o = out4(img), od = o.data, detail = 0.3 + p.sharpness / 10 * 0.5;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const wa = smooth(t - 40, t + 40, L[q]), wb = 1 - wa, z = (za[q] * wa + zb[q] * wb) * 9 * zs;
        for (let c = 0; c < 3; c++) {
          const s = A[i + c] * wa + B[i + c] * wb;
          od[i + c] = s + detail * (d[i + c] - s) + z;
        }
        od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  crosshatch(img, p, opts) {
    const { width: w, height: h, data: d } = img, len = p.length;
    const base = strokeSmooth(img, 'right diagonal', Math.max(2, len * 0.5), opts), L = blurPlane(lumaPlane(d), w, h, 1, opts);
    const dirs = ['right diagonal', 'left diagonal', 'horizontal'], th = [0.5, 0.62, 0.74], o = out4(img), od = o.data;
    const str = [streak(w, h, len * 1.4, dirs[0], 21, opts, 1)];
    const extra = p.strength >= 2 ? [streak(w, h, len * 1.4, dirs[1], 22, opts, 1)] : [], more = p.strength >= 3 ? [streak(w, h, len * 1.4, dirs[2], 23, opts, 1)] : [];
    const Z = [...str, ...extra, ...more], layers = Z.length, detail = p.sharpness / 20 * 0.8;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const dark = 1 - L[q] / 255;
        let m = 1;
        for (let j = 0; j < layers; j++) m *= 1 - 0.55 * smooth(th[j] - 0.12, th[j] + 0.08, dark) * smooth(0.05, 0.9, Z[j][q]);
        // faint paper-like hatching everywhere keeps light areas alive too
        for (let c = 0; c < 3; c++) {
          const s = base[i + c];
          od[i + c] = (s + detail * (d[i + c] - s)) * m;
        }
        od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  'dark-strokes'(img, p, opts) {
    const { width: w, height: h, data: d } = img;
    const base = strokeSmooth(img, 'right diagonal', 3, opts), L = blurPlane(lumaPlane(d), w, h, 1, opts);
    const tDark = 40 + p.balance * 12, tLight = 235 - (10 - p.balance) * 10;
    const zd = streak(w, h, 9, 'left diagonal', 31, opts, 1), zl = streak(w, h, 30, 'right diagonal', 32, opts, 1);
    const o = out4(img), od = o.data, bi = p.black / 10, wi = p.white / 10;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const l = L[q], dk = (1 - smooth(tDark - 40, tDark + 25, l)) * bi, lt = smooth(tLight - 30, tLight + 30, l) * wi;
        const kb = Math.min(1, dk * (0.35 + 0.9 * smooth(-0.6, 0.8, zd[q]))), kw = Math.min(1, lt * 0.9 * smooth(-0.4, 0.9, zl[q]));
        for (let c = 0; c < 3; c++) { let v = base[i + c]; v *= 1 - kb; v += (255 - v) * kw; od[i + c] = v; }
        od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  'ink-outlines'(img, p, opts) {
    const { width: w, height: h, data: d } = img;
    const base = strokeSmooth(img, 'right diagonal', Math.max(2, p.length), opts), L = blurPlane(lumaPlane(d), w, h, 0.8, opts), mag = sobelMag(L, w, h, 1, opts);
    const z = streak(w, h, p.length * 1.5 + 2, 'left diagonal', 41, opts, 0), o = out4(img), od = o.data, dk = p.dark / 40, lt = p.light / 50 * 0.55;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const ink = Math.min(1, smooth(9, 38, mag[q]) * (0.7 + 0.5 * smooth(-1, 1, z[q])) * dk * 1.25);
        for (let c = 0; c < 3; c++) { let v = base[i + c]; v += (255 - v) * lt; od[i + c] = v * (1 - ink); }
        od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  spatter(img, p, opts) {
    const { width: w, height: h, data: d } = img;
    const B = blurRGBA(img, p.smoothness * 0.35, p.smoothness * 0.35, opts);
    if (p.radius < 1) return { width: w, height: h, data: B };
    const mag = sobelMag(blurPlane(lumaPlane(B), w, h, 0.7, opts), w, h, 1, opts);
    const E = blurPlane(mag, w, h, p.radius * 0.6 + 1, opts), o = out4(img), od = o.data;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const wt = Math.pow(smooth(1, 14, E[q]), 0.6), r = p.radius * wt * (0.15 + 0.85 * hash2(x, y, p.seed + 5));
        const ang = hash2(x, y, p.seed) * 6.2832;
        let sx = Math.round(x + Math.cos(ang) * r), sy = Math.round(y + Math.sin(ang) * r);
        sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx; sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
        const s = (sy * w + sx) * 4;
        od[i] = B[s]; od[i + 1] = B[s + 1]; od[i + 2] = B[s + 2]; od[i + 3] = B[s + 3];
      }
    });
    return o;
  },

  'sprayed-strokes'(img, p, opts) {
    const dir = p.direction, len = p.length;
    const sprayed = p.radius >= 1 ? stylize.diffuse(img, { distance: Math.round(p.radius), seed: p.seed }, opts) : img;
    if (len < 1) return sprayed === img ? clone(img) : sprayed;
    const f = toPremul(sprayed.data), [dx, dy] = DIRS[dir];
    lineBlur(f, img.width, img.height, 4, len / 2, dx, dy, opts);
    const o = out4(img); fromPremul(f, o.data);
    // a touch of contrast so the strokes read as paint, not blur
    const od = o.data;
    const sd = sprayed.data;
    for (let i = 0; i < od.length; i += 4) for (let c = 0; c < 3; c++) od[i + c] = clamp255(((od[i + c] * 0.78 + sd[i + c] * 0.22) - 128) * 1.1 + 128);
    return o;
  },

  'sumi-e'(img, p, opts) {
    const { width: w, height: h, data: d } = img;
    const L0 = lumaPlane(d), soft = blurPlane(new Float32Array(L0), w, h, p.width * 0.3, opts), wide = blurPlane(new Float32Array(L0), w, h, p.width * 0.8, opts);
    const z = streak(w, h, p.width * 3, 'right diagonal', 51, opts, 1), o = out4(img), od = o.data;
    const gain = 1.2 + p.contrast / 8, press = 1 + p.pressure * 0.22;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        let ink = 1 - soft[q] / 255;
        ink = Math.max(ink, 0.7 * (1 - wide[q] / 255));                    // ink bleeds into the paper around dark shapes
        ink = Math.pow(Math.max(0, ink), 1 / press);                        // pressing harder: the blacks spread
        const s = 1 / (1 + Math.exp(-(ink - 0.62) * gain * 3.2));          // a heavy brush: little grey between black and paper
        const dry = 1 - 0.28 * smooth(0.0, 1.5, z[q]) * (1 - Math.abs(2 * s - 1)) * 1.4; // dry-brush streaks in the half tones
        const v = s * dry;
        od[i] = 247 - v * 232; od[i + 1] = 243 - v * 228; od[i + 2] = 232 - v * 214; od[i + 3] = d[i + 3];
      }
    });
    return o;
  },
};
function lenZ(len) { return 0.8 + Math.min(1, len / 30); }
