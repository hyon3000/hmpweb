// The artistic effect pack: the code of the effects listed in pack-artistic.meta.mjs. Helpers come from core.mjs and the other filter files.
// Private steps (nothing in the library gave them): paintStrokes, solid, finish, vnoise, lumaPlane, blurPlane (all in pack-artistic-kit.mjs).
import { blurRGBA, gaussBuf, clamp, hash2, makeNoise, parseColor, eachRow, check, warp, rgb2hsl, hsl2rgb } from './core.mjs?v=7a922d3f';
import { impl as stylize } from './stylize.mjs?v=a5154a5a';
import { impl as adjust } from './adjust.mjs?v=c688261e';
import { impl as sharpen } from './sharpen.mjs?v=e603cdd0';
import { medianData } from './blur.mjs?v=8f40336d';
import { texture, relief } from './textures.mjs?v=3396e62b';
import { smoothstep, lightDeg, lumaPlane, blurPlane, solid, finish, asImg, vnoise, paintStrokes } from './pack-artistic-kit.mjs?v=f4a34381';

const oil = (data, w, h, radius, detail, opts) => stylize['oil-paint'](asImg(w, h, data), { radius: clamp(Math.round(radius), 1, 30), detail }, opts).data;
const gauss = (data, w, h, s, opts) => (s > 0.3 ? blurRGBA(asImg(w, h, data), s, s, opts) : data);
const texScale = n => 100 + (n - 1) * 70;
const sat = (r, g, b, k) => { const l = 0.299 * r + 0.587 * g + 0.114 * b; return [l + (r - l) * k, l + (g - l) * k, l + (b - l) * k]; };

export const impl = {
  'colored-pencil'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), Lb = blurPlane(lumaPlane(src), w, h, 1, opts), tex = texture('paper', w, h, { scale: 55, seed: 3 + p.seed });
    const e = stylize['sobel-edges'](asImg(w, h, src), { direction: 'both', gain: 1.6, invert: false }, opts).data;
    const pitch = Math.max(2.2, p.width * 0.85 + 1.4), pr = p.pressure / 15, paper = 200 + p.paper * 1.1, out = new Uint8ClampedArray(src.length);
    const ang = [Math.PI / 4, -Math.PI / 4 + 0.15, 0.12, Math.PI / 2 - 0.1], thr = [0.17, 0.38, 0.58, 0.76], ca = ang.map(Math.cos), sa = ang.map(Math.sin);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, D = 1 - Lb[q] / 255;
        let cover = 0;
        for (let k = 0; k < 4; k++) {
          if (D < thr[k]) continue;
          const t = (x * ca[k] + y * sa[k]) / pitch + (vnoise(x / 28, y / 28, k + 5 + p.seed) - 0.5) * 1.4, li = Math.floor(t), f = t - li, ls = 0.55 + 0.45 * hash2(li, k, 7 + p.seed);
          const prof = 1 - Math.abs(f - 0.5) * 2, wd = clamp(0.12 + (D - thr[k]) * 2.4 * (0.35 + pr * 1.1) * ls, 0, 1);
          cover = Math.max(cover, smoothstep(1 - wd, 1 - wd + 0.3, prof) * (0.55 + 0.45 * ls));
        }
        const tooth = 0.5 + 0.5 * smoothstep(0.32, 0.72, tex[q] + D * 0.45 + 0.1);
        cover *= tooth * (0.55 + 0.6 * pr);
        const ec = smoothstep(25, 110, e[i]) * (0.5 + 0.5 * pr);
        cover = Math.max(cover, ec * 0.8 * (0.6 + 0.4 * tooth));
        cover = Math.min(1, cover);
        const pap = paper * (0.94 + 0.06 * tex[q]), pc = sat(src[i], src[i + 1], src[i + 2], 1.6), wash = 0.2 + 0.22 * D + 0.35 * Math.min(1, (Math.max(src[i], src[i + 1], src[i + 2]) - Math.min(src[i], src[i + 1], src[i + 2])) / 160);
        for (let c = 0; c < 3; c++) { const base = pap + (src[i + c] - pap) * wash; out[i + c] = base + (pc[c] * 0.85 - base) * cover; }
        out[i + 3] = 255;
      }
    });
    return finish(img, out);
  },

  cutout(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), s = p.edgeSimplicity, fid = (p.edgeFidelity - 1) / 2;
    let a = s > 0 ? oil(src, w, h, 1 + s * 0.9, 0, opts) : src;
    a = gauss(a, w, h, s * 0.45, opts);
    const N = p.levels, quant = data => {                         // flat colour levels: lightness, colour strength and hue each in a few steps
      const o = new Uint8ClampedArray(data.length), hs = Math.max(2, N - 1) * 2;
      for (let i = 0; i < data.length; i += 4) {
        const [hh, ss, ll] = rgb2hsl(data[i], data[i + 1], data[i + 2]), l2 = Math.round(ll * (N - 1)) / (N - 1), s2 = Math.round(ss * Math.max(1, N - 2)) / Math.max(1, N - 2), h2 = Math.round(hh / 360 * hs) / hs * 360, c = hsl2rgb(h2, s2, l2);
        o[i] = c[0]; o[i + 1] = c[1]; o[i + 2] = c[2]; o[i + 3] = 255;
      }
      return o;
    };
    const mixed = new Uint8ClampedArray(a.length);                // fidelity: how much of the picture's own detail goes into the cut
    for (let i = 0; i < a.length; i++) mixed[i] = a[i] + (src[i] - a[i]) * fid * 0.5;
    const q1 = quant(mixed), out = s > 2 ? medianData(asImg(w, h, q1), Math.round(s / 2), opts, 3) : q1;
    return finish(img, out);
  },

  'dry-brush'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), seed = 5 + p.seed, n = makeNoise(seed);
    let a = oil(src, w, h, 1 + p.size * 1.1, 0.1, opts);
    a = oil(a, w, h, 1 + p.size * 0.5, 0.1, opts);
    const lv = 3 + p.detail * 0.9, sc = 2.2 + p.texture * 2.5, tx = texture('canvas', w, h, { scale: 60 + p.texture * 40, seed });
    const out = new Uint8ClampedArray(src.length), ang = 0.6, ca = Math.cos(ang), sa = Math.sin(ang);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, u = x * ca + y * sa, v = -x * sa + y * ca;
        const streak = n(u / (sc * 9), v / (sc * 0.8)), dither = (n.fbm(x / (sc * 2.3), y / (sc * 2.3), 2) * 0.7 + (tx[q] - 0.5) * 0.3) * 0.55 + streak * 0.55;
        for (let c = 0; c < 3; c++) { const t = a[i + c] / 255 * (lv - 1) + dither; out[i + c] = clamp(Math.round(t) / (lv - 1), 0, 1) * 255 * (1 + streak * 0.05); }
        out[i + 3] = 255;
      }
    });
    return finish(img, out);
  },

  'film-grain'(img, p, opts) {
    const { width: w, height: h, data: d } = img, src = solid(img, opts), L = lumaPlane(src), seed = p.seed;
    const gs = 0.4 + p.grain * 0.06, gr = new Float32Array(w * h);
    for (let q = 0; q < gr.length; q++) gr[q] = hash2(q % w, (q / w) | 0, seed) + hash2(q % w, (q / w) | 0, seed + 1) + hash2(q % w, (q / w) | 0, seed + 2) - 1.5;
    const g = gs > 0.5 ? gaussBuf(gr, w, h, 1, gs, gs, opts) : gr, amp = p.grain * 5.5 * (0.35 + p.intensity / 10 * 0.9) * (gs > 0.5 ? 2.4 : 1.4);
    const Lb = p.area > 0 ? blurPlane(L, w, h, 6, opts) : null, out = new Uint8ClampedArray(src.length);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, l = L[q] / 255, wt = 0.25 + 1.1 * Math.exp(-((l - 0.38) ** 2) / 0.12) - 0.55 * smoothstep(0.7, 1, l);
        const hl = Lb ? smoothstep(0.55, 1, Lb[q] / 255) * p.area / 20 * 0.55 : 0, gv = g[q] * amp * Math.max(0.1, wt);
        for (let c = 0; c < 3; c++) { const v = src[i + c] + (255 - src[i + c]) * hl + gv; out[i + c] = v; }
        out[i + 3] = 255;
      }
    });
    return finish(img, out);
  },

  fresco(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), sz = 3 + p.size * 2.4;
    const base = oil(src, w, h, 2 + p.size, 0, opts);
    let o = paintStrokes(src, w, h, { seed: 9 + p.seed, angleMode: 'random', shape: 'ellipse', soft: 4, bristle: 0.06, tint: 0.05, base, passes: [{ len: sz * 2.2, wid: sz * 1.5, cover: 2.2, keep: 0.05 }, { len: sz * 1.3, wid: sz * 0.8, cover: 1.6, keep: 0.1 + p.detail * 0.05, skip: 22 }] }, opts);
    const tx = texture('canvas', w, h, { scale: texScale(p.texture) * 0.8, seed: 2 + p.seed });
    // dark, saturated, contrasty: a fresco is dry pigment on rough plaster
    for (let i = 0; i < o.length; i += 4) { const s = sat(o[i], o[i + 1], o[i + 2], 1.3); for (let c = 0; c < 3; c++) { const v = clamp(s[c], 0, 255) / 255; o[i + c] = 255 * Math.pow(v, 1.55) * 0.92; } }
    const e = stylize['sobel-edges'](asImg(w, h, gauss(src, w, h, 1.2, opts)), { direction: 'both', gain: 1.2, invert: false }, opts).data;
    for (let i = 0; i < o.length; i += 4) { const k = 1 - 0.55 * smoothstep(40, 130, e[i]); o[i] *= k; o[i + 1] *= k; o[i + 2] *= k; }
    o = relief(asImg(w, h, o), tx, { amount: 8 + p.texture * 5, angle: 135 }).data;
    return finish(img, o);
  },

  'neon-glow'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), L = lumaPlane(src), s = p.size, gc = parseColor(p.color), out = new Uint8ClampedArray(src.length);
    const Ls = blurPlane(L, w, h, 1.2, opts), Lw = blurPlane(L, w, h, 1.2 + s * 0.35, opts), E = new Float32Array(w * h);
    for (let q = 0; q < E.length; q++) E[q] = Math.min(1, Math.abs(Ls[q] - Lw[q]) / 38);
    const G = gaussBuf(Float32Array.from(E), w, h, 1, s * 0.5, s * 0.5, opts), gain = 0.4 + p.brightness / 28;
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, g = Math.min(1.6, G[q] * gain), core = smoothstep(0.35, 0.9, E[q]);
        for (let c = 0; c < 3; c++) {
          const dark = src[i + c] * 0.22, glow = gc[c] * g * 1.15, rim = (src[i + c] * 0.5 + 128) * core * Math.min(1, gain / 2);
          out[i + c] = dark * (1 - Math.min(1, g) * 0.5) + glow + rim * 0.9;
        }
        out[i + 3] = 255;
      }
    });
    return finish(img, out);
  },

  'paint-daubs'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), t = p.brushType, wide = t.startsWith('wide'), r = Math.max(1, Math.min(30, Math.round(p.size * (wide ? 0.9 : 0.5))));
    let a = src;
    if (t.includes('rough')) {                                   // ragged strokes: the picture is shaken a little before it is smoothed
      const n = makeNoise(4 + p.seed), amp = r * 0.9 + 1, sc = r * 1.6 + 3;
      a = warp(asImg(w, h, src), (x, y, o) => { o[0] = x + n(x / sc, y / sc) * amp; o[1] = y + n(x / sc + 9.1, y / sc + 3.7) * amp; }, opts).data;
    }
    a = oil(a, w, h, r, 0.05, opts);
    if (t === 'wide blurry') a = gauss(a, w, h, r * 0.45, opts);
    const amt = p.sharpness * (wide && t === 'wide sharp' ? 14 : 7);
    if (amt > 0 && t !== 'wide blurry') a = sharpen['unsharp-mask'](asImg(w, h, a), { amount: amt, radius: 1 + r * 0.15, threshold: 0 }, opts).data;
    if (t === 'light rough' || t === 'dark rough') {
      const hm = texture('sandstone', w, h, { scale: 35 + r * 8, seed: 6 + p.seed });
      a = relief(asImg(w, h, a), hm, { amount: 55, angle: 135, invert: t === 'dark rough' }).data;
      for (let i = 0; i < a.length; i += 4) { const k = t === 'light rough' ? 1.12 : 0.82; a[i] *= k; a[i + 1] *= k; a[i + 2] *= k; }
    } else if (t === 'sparkle') {
      const L = lumaPlane(a), Lb = blurPlane(L, w, h, 2 + r * 0.5, opts), S = new Float32Array(w * h);
      for (let q = 0; q < S.length; q++) { const v = L[q] - Lb[q] - 3; S[q] = v > 0 && hash2(q % w, (q / w) | 0, 11 + p.seed) > 0.55 ? v : 0; }
      const gl = gaussBuf(Float32Array.from(S), w, h, 1, 1.2, 1.2, opts);
      for (let q = 0; q < S.length; q++) { const k = Math.min(255, (S[q] * 5 + gl[q] * 22)), i = q * 4; a[i] += k; a[i + 1] += k; a[i + 2] += k * 0.9; }
    }
    return finish(img, a);
  },

  'palette-knife'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), S = p.size, passes = [{ len: S * 4, wid: S * 1.7, cover: 3, keep: 0 }];
    if (p.detail >= 2) passes.push({ len: S * 1.8, wid: S * 0.8, cover: 1.7, keep: 0.05, skip: 20 });
    if (p.detail >= 3) passes.push({ len: S * 0.9, wid: S * 0.45, cover: 1.4, keep: 0.1, skip: 16 });
    const base = gauss(src, w, h, S * 0.7, opts);
    let o = paintStrokes(src, w, h, { seed: 12 + p.seed, angleMode: 'edge', angle: -0.6, jitter: 0.4, shape: 'flat', soft: 5, ridge: 0.3, light: 135, base, tint: 0.02, passes }, opts);
    if (p.softness > 0) o = gauss(o, w, h, p.softness * 0.32, opts);
    return finish(img, o);
  },

  'plastic-wrap'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), L = lumaPlane(src), sm = p.smoothness, H = blurPlane(L, w, h, sm * 0.6 + 0.5, opts);
    const st = Math.max(1, Math.round(sm / 4)), kd = 0.25 + p.detail * 0.16, out = new Uint8ClampedArray(src.length), hv = [-0.4, -0.5, 1.0], hl = Math.hypot(hv[0], hv[1], hv[2]);
    const hh = hv.map(v => v / hl), strength = p.strength / 20;
    const at = (x, y) => H[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, dx = (at(x + st, y) - at(x - st, y)) / (2 * st) * kd, dy = (at(x, y + st) - at(x, y - st)) / (2 * st) * kd, inv = 1 / Math.hypot(dx, dy, 1);
        const nx = -dx * inv, ny = -dy * inv, nz = inv, nh = nx * hh[0] + ny * hh[1] + nz * hh[2], nh2 = -nx * hh[0] - ny * hh[1] + nz * hh[2];
        const spec = Math.pow(Math.max(0, nh), 28) * 1.4 + Math.pow(Math.max(0, nh2), 60) * 0.55, shade = 0.78 + 0.34 * (nx * -0.4 + ny * -0.5 + nz * 0.8);
        for (let c = 0; c < 3; c++) out[i + c] = src[i + c] * shade + spec * strength * 255 * (0.6 + 0.4 * src[i + c] / 255 + 0.3);
        out[i + 3] = 255;
      }
    });
    return finish(img, out);
  },

  'poster-edges'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), th = p.thickness, lv = Math.round(10 - 1.3 * p.posterization);
    const sm = oil(src, w, h, 1 + Math.round(th * 0.5), 0, opts);
    const post = adjust.posterize(asImg(w, h, gauss(sm, w, h, 0.8, opts)), { levels: Math.max(2, lv) }, opts).data;
    const eg = stylize['sobel-edges'](asImg(w, h, gauss(src, w, h, 0.6 + th * 0.35, opts)), { direction: 'both', gain: 1.4, invert: false }, opts).data, E = new Float32Array(w * h);
    for (let q = 0; q < E.length; q++) E[q] = eg[q * 4];
    const Ew = th > 1 ? gaussBuf(E, w, h, 1, th * 0.35, th * 0.35, opts) : E, k = p.intensity / 5, out = new Uint8ClampedArray(src.length);
    for (let q = 0; q < Ew.length; q++) {
      const i = q * 4, line = smoothstep(14, 50, Ew[q] * (th > 1 ? 1.5 : 1)) * Math.min(1, 0.35 + k * 0.65);
      for (let c = 0; c < 3; c++) out[i + c] = post[i + c] * (1 - line) + 15 * line;
    }
    return finish(img, out);
  },

  'rough-pastels'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), tex = texture(p.texture, w, h, { scale: p.scaling, seed: 8 + p.seed }), L = p.strokeLength, D = p.strokeDetail;
    const len = 12 + L * 2.6, wid = 4.2 - D * 0.09 + L * 0.06, base = gauss(src, w, h, 3, opts);
    const passes = [{ len, wid: wid * 1.6, cover: 2.3, keep: 0 }, { len: len * 0.7, wid, cover: 2, keep: 0.1 + D * 0.015, skip: 14 }];
    let o = paintStrokes(src, w, h, { seed: 13 + p.seed, angleMode: 'edge', angle: -0.75, jitter: 0.25, soft: 3, bristle: 0.25, dry: 0.3, tint: 0.04, grain: { plane: tex, pressure: 0.95 }, base, passes }, opts);
    o = relief(asImg(w, h, o), tex, { amount: p.relief * 2, angle: lightDeg(p.light) }).data;
    return finish(img, o);
  },

  'smudge-stick'(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), len = 2 + p.length * 1.5;
    let base = oil(src, w, h, 2, 0, opts);
    const L = lumaPlane(base), n = makeNoise(21 + p.seed), out = new Uint8ClampedArray(src.length), a = Math.PI / 4;
    // smear along the 45 degree diagonal: sample a few points on both sides of the pixel and keep the darker ones (dark smudges, light is left behind)
    const taps = 5;
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, j = n((x + y) / 9, (x - y) / 1.4), reach = len * (0.5 + 0.9 * (0.5 + 0.5 * j));
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let t = -taps; t <= taps; t++) {
          const f = t / taps, xx = clamp(Math.round(x + Math.cos(a) * f * reach), 0, w - 1), yy = clamp(Math.round(y - Math.sin(a) * f * reach), 0, h - 1), qi = (yy * w + xx) * 4, ll = L[yy * w + xx];
          const wt = Math.exp(-ll / 70) + 0.15;
          sr += base[qi] * wt; sg += base[qi + 1] * wt; sb += base[qi + 2] * wt; sw += wt;
        }
        out[i] = sr / sw; out[i + 1] = sg / sw; out[i + 2] = sb / sw; out[i + 3] = 255;
      }
    });
    eachRow(h, opts, y => { for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, st = 1 + 0.14 * n((x + y) / 1.6, (x - y) / 16); for (let c = 0; c < 3; c++) out[i + c] = (out[i + c] * 0.7 + base[i + c] * 0.3) * st; } });
    // light areas wash out into a soft glow; the amount follows the intensity
    const Lb = blurPlane(lumaPlane(out), w, h, 3 + p.area * 0.4, opts), k = p.intensity / 10, ar = 0.4 + p.area / 20 * 0.55;
    for (let q = 0; q < Lb.length; q++) {
      const i = q * 4, hl = smoothstep(1 - ar, 1.02 - ar * 0.3, Lb[q] / 255) * k;
      for (let c = 0; c < 3; c++) { const v = out[i + c]; out[i + c] = v * (1 - hl * 0.45) + 255 * hl * 0.45 + (v - 128) * 0.12; }
    }
    return finish(img, out);
  },

  sponge(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), sz = 3 + p.size * 2.6, base = gauss(oil(src, w, h, 2 + p.size, 0, opts), w, h, sz * 0.4, opts);
    let o = paintStrokes(src, w, h, { seed: 17 + p.seed, angleMode: 'random', shape: 'ellipse', soft: 1.6, ridge: 0.2 + p.definition / 25 * 0.9, light: 135, holes: { scale: 1.2 + sz * 0.22, level: 0.25 + p.definition / 25 * 0.12 }, tint: 0.03, base, passes: [{ len: sz * 2.4, wid: sz * 2, cover: 2.6, keep: 0 }, { len: sz * 1.4, wid: sz * 1.2, cover: 2, keep: 0.05, skip: 24 }] }, opts);
    const c = 1 + p.definition / 25 * 0.5;
    for (let i = 0; i < o.length; i += 4) for (let k = 0; k < 3; k++) o[i + k] = (o[i + k] - 128) * c + 128;
    o = gauss(o, w, h, p.smoothness * 0.12, opts);
    return finish(img, o);
  },

  underpainting(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), tex = texture(p.texture, w, h, { scale: p.scaling, seed: 15 + p.seed });
    let a = oil(src, w, h, 1 + p.size * 0.7, 0, opts);
    a = gauss(a, w, h, 0.8 + p.size * 0.12, opts);
    const cov = p.coverage / 40, out = new Uint8ClampedArray(src.length), ground = [196, 176, 150];
    // the texture shows through the thin paint: where the surface is low the bare ground colour peeks out
    for (let q = 0; q < tex.length; q++) {
      const i = q * 4, bare = smoothstep(0.55, 0.15, tex[q] - (1 - cov) * 0.25 + 0.0) * cov * 0.55, wash = 0.3 * cov;
      for (let c = 0; c < 3; c++) { const v = a[i + c] * (1 - wash) + 235 * wash; out[i + c] = v * (1 - bare) + ground[c] * bare; }
    }
    const o = relief(asImg(w, h, out), tex, { amount: p.relief * 1.1, angle: 135 }).data;
    return finish(img, o);
  },

  watercolor(img, p, opts) {
    const { width: w, height: h } = img, src = solid(img, opts), n = makeNoise(31 + p.seed), dt = p.detail;
    let a = oil(src, w, h, 1 + (14 - dt) * 0.55, 0, opts);
    a = warp(asImg(w, h, a), (x, y, o) => { o[0] = x + n(x / 17, y / 17) * 1.6; o[1] = y + n(x / 17 + 5.5, y / 17 + 2.2) * 1.6; }, opts).data;
    a = stylize['oil-paint'](asImg(w, h, gauss(a, w, h, 0.9, opts)), { radius: 2, detail: 0 }, opts).data;
    const eg = stylize['sobel-edges'](asImg(w, h, gauss(a, w, h, 1.1, opts)), { direction: 'both', gain: 1.5, invert: false }, opts).data, E = new Float32Array(w * h);
    for (let q = 0; q < E.length; q++) E[q] = eg[q * 4];
    const Ew = gaussBuf(E, w, h, 1, 1.4, 1.4, opts), tx = p.texture > 0 ? texture('paper', w, h, { scale: 70 + p.texture * 45, seed: 33 + p.seed }) : null, out = new Uint8ClampedArray(src.length);
    const shadow = p.shadow / 10;
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const q = y * w + x, i = q * 4, edge = smoothstep(8, 60, Ew[q]), pool = 0.72 + 0.28 * vnoise(x / 60, y / 60, 3 + p.seed) + 0.1 * n(x / 9, y / 9);
        const gran = tx ? 0.96 + (tx[q] - 0.5) * 0.7 : 1, [r, g, b] = [a[i], a[i + 1], a[i + 2]], l = 0.299 * r + 0.587 * g + 0.114 * b, wet = 0.22;
        for (let c = 0; c < 3; c++) {
          let v = a[i + c];
          v = 255 - (255 - v) * (0.7 + 0.25 * pool);                            // washed, light pigment
          v = v + (255 - v) * wet * (l / 255);                                    // lighter in the lights
          v *= 1 - edge * (0.28 + 0.2 * shadow) * (0.7 + 0.3 * (1 - l / 255)); // pigment pools at the edges
          v *= 1 - shadow * 0.18 * (1 - l / 255);
          out[i + c] = 255 - (255 - v) * gran;
        }
        out[i + 3] = 255;
      }
    });
    return finish(img, out);
  },
};
