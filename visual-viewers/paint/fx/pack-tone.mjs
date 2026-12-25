// The tone effect pack: photo looks. Built from the existing filters (black-white, gradient-map, add-noise, gaussian-blur, levels)
// plus a few private grading steps in pack-tone-lib.mjs.
import { clamp, luma, parseColor, clone, eachRow, boxBlurBuf } from './core.mjs?v=7a922d3f';
import { impl as adj } from './adjust.mjs?v=c688261e';
import { impl as blur } from './blur.mjs?v=8f40336d';
import { smooth, hexOf, hslColor, rgb2hsl, hueOf, grain, mixInto, matchLuma, grade, vignette, scanlines, dust } from './pack-tone-lib.mjs?v=f8ba86cd';

const gmap = (img, stops, opts) => adj['gradient-map'](img, { stops, reverse: false, from: '#000000', mid: '#808080', to: '#ffffff', useMid: false }, opts);
const GREY_W = { reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80, tint: false, tintColor: '#000000' };
const toGrey = (img, opts, w) => adj['black-white'](img, { ...GREY_W, ...w }, opts);
const hexC = c => parseColor(c);

export const impl = {
  'sepia-tone'(img, p, opts) {
    if (p.amount <= 0) return clone(img);
    const tone = hexC(p.tone), [h, s, l] = rgb2hsl(...tone), pos = clamp(luma(...tone) / 255, 0.08, 0.92);
    const stops = [{ pos: 0, color: hexOf(hslColor(h, s, l * 0.15)) }, { pos, color: hexOf(tone) }, { pos: 1, color: hexOf(hslColor(h, s * 0.9, 0.93)) }];
    const grey = toGrey(img, opts), res = gmap(grey, stops, opts);
    if (p.keepContrast) matchLuma(res, grey);
    for (let i = 3; i < res.data.length; i += 4) res.data[i] = img.data[i];
    return mixInto(res, img, p.amount / 100);
  },
  duotone(img, p, opts) {
    if (p.amount <= 0) return clone(img);
    return mixInto(gmap(img, [{ pos: 0, color: p.shadow }, { pos: 1, color: p.highlight }], opts), img, p.amount / 100);
  },
  tritone(img, p, opts) {
    if (p.amount <= 0) return clone(img);
    const m = p.midpoint / 100;
    return mixInto(gmap(img, [{ pos: 0, color: p.shadow }, { pos: m, color: p.mid }, { pos: 1, color: p.highlight }], opts), img, p.amount / 100);
  },
  'split-toning'(img, p, opts) {
    const sh = hslColor(p.shadowHue, 1, 0.5), hi = hslColor(p.highlightHue, 1, 0.5);
    return grade(img, opts, { sh: { c: sh, a: p.shadowSat / 100 * 0.55 }, hi: { c: hi, a: p.highlightSat / 100 * 0.55 }, bal: p.balance / 100 });
  },
  vintage(img, p, opts) {
    const f = p.fade / 100, y = p.yellowing / 100;
    let o = grade(img, opts, { curves: [{ g: 1.02, c: -0.15 * f }, { g: 1, c: -0.15 * f }, { g: 0.97 - 0.1 * y, c: -0.2 * f }], black: 38 * f, white: 255 - 14 * f, sat: 1 - 0.4 * f,
      sh: { c: [150, 90, 40], a: 0.25 * y }, hi: { c: [255, 215, 120], a: 0.8 * y } });
    o = vignette(o, opts, p.vignette / 100 * 0.8, 0.3, [30, 18, 6], 0);
    o = dust(o, p.dust, p.seed);
    return grain(o, p.grain * 0.3, p.seed, opts);
  },
  'instant-photo'(img, p, opts) {
    const f = p.fade / 100, w = p.warmth / 100, c = p.contrast / 100;
    const o = grade(img, opts, { curves: [{ g: 1.04, c: c * 0.5 }, { g: 1.03, c: c * 0.5 }, { g: 1.0 - 0.06 * w, c: c * 0.35 }], black: 30 * f, white: 255 - 6 * f, sat: p.saturation / 100,
      sh: { c: [40, 140, 140], a: 0.22 }, hi: { c: [255, 215, 160], a: 0.12 + 0.5 * w * 0.5 }, mix: p.amount / 100 });
    return o;
  },
  lomo(img, p, opts) {
    const t = p.tint / 100, c = p.contrast / 100;
    let o = grade(img, opts, { curves: [{ g: 1.1 + 0.06 * t, c: c * 0.8 }, { g: 1.1, c: c * 0.7 }, { g: 1.08 - 0.1 * t, c: c * 0.6 }], sat: p.saturation / 100,
      sh: { c: [10, 90, 100], a: 0.5 * t }, hi: { c: [255, 230, 130], a: 0.25 * t } });
    o = vignette(o, opts, p.vignette / 100 * 0.8, 0.3, [0, 0, 0], 0);
    return mixInto(o, img, p.amount / 100);
  },
  'cross-process'(img, p, opts) {
    const cv = p.variant === 'blue-magenta' ? [{ g: 0.9, c: -0.3 }, { g: 1.0, c: 0.15 }, { g: 1.2, c: 0.6 }] : [{ g: 1.15, c: 0.55 }, { g: 1.05, c: 0.35 }, { g: 0.85, c: -0.3 }];
    return grade(img, opts, { curves: cv, sat: p.saturation / 100, mix: p.amount / 100 });
  },
  'faded-film'(img, p, opts) {
    const f = p.fade / 100, o = grade(img, opts, { curves: [{ c: -0.35 * p.softness / 100 * 1.2 }, { c: -0.35 * p.softness / 100 * 1.2 }, { c: -0.35 * p.softness / 100 * 1.2 }], black: 55 * f, white: 255 - 18 * f, sat: 0.9,
      sh: { c: hexC(p.tint), a: p.tintAmount / 100 * 0.6 }, hi: { c: [255, 235, 200], a: 0.12 } });
    return grain(o, p.grain * 0.3, 1, opts);
  },
  'bleach-bypass'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), k = p.amount / 100, ds = 1 - p.desaturate / 100;
    eachRow(h, opts, y => {
      for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) {
        const L = luma(d[i], d[i + 1], d[i + 2]) / 255; let r = 0, g = 0, b = 0;
        for (let c = 0; c < 3; c++) {
          const v = d[i + c] / 255, o = v < 0.5 ? 2 * v * L : 1 - 2 * (1 - v) * (1 - L), res = (v + (o - v) * k) * 255;
          if (c === 0) r = res; else if (c === 1) g = res; else b = res;
        }
        const l2 = luma(r, g, b);
        out[i] = l2 + (r - l2) * ds; out[i + 1] = l2 + (g - l2) * ds; out[i + 2] = l2 + (b - l2) * ds; out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  'teal-orange'(img, p, opts) {
    const c = p.contrast / 100;
    return grade(img, opts, { curves: [{ c }, { c }, { c }], sat: p.saturation / 100, black: 6, sh: { c: [10, 130, 150], a: 0.5 }, hi: { c: [255, 150, 60], a: 0.5 }, bal: 0, mix: p.amount / 100 });
  },
  'warm-film'(img, p, opts) {
    const w = p.warmth / 100, f = p.fade / 100;
    const o = grade(img, opts, { curves: [{ g: 1 + 0.06 * w, c: 0.12 }, { g: 1.0, c: 0.1 }, { g: 1 - 0.1 * w, c: 0.05 }], black: 20 * f, white: 255 - 6 * f, sat: p.saturation / 100,
      sh: { c: [150, 70, 60], a: 0.2 * w }, hi: { c: [255, 175, 80], a: 0.8 * w } });
    return grain(o, p.grain * 0.3, 3, opts);
  },
  'cool-film'(img, p, opts) {
    const w = p.coolness / 100, f = p.fade / 100;
    const o = grade(img, opts, { curves: [{ g: 1 - 0.07 * w, c: 0.15 }, { g: 1.0, c: 0.12 }, { g: 1 + 0.1 * w, c: 0.1 }], black: 20 * f, white: 255 - 6 * f, sat: p.saturation / 100,
      sh: { c: [30, 80, 170], a: 0.4 * w }, hi: { c: [170, 225, 255], a: 0.22 * w } });
    return grain(o, p.grain * 0.3, 4, opts);
  },
  'bw-film'(img, p, opts) {
    const F = { none: {}, yellow: { reds: 70, yellows: 110, greens: 40, cyans: 20, blues: -20, magentas: 70 }, orange: { reds: 100, yellows: 100, greens: 10, cyans: -30, blues: -60, magentas: 70 },
      red: { reds: 140, yellows: 110, greens: -30, cyans: -80, blues: -100, magentas: 60 }, green: { reds: 10, yellows: 60, greens: 130, cyans: 50, blues: -50, magentas: 20 }, blue: { reds: -30, yellows: -10, greens: 10, cyans: 100, blues: 160, magentas: 60 } };
    const c = p.contrast / 100, g = toGrey(img, opts, F[p.filter] || {});
    return grain(grade(g, opts, { curves: [{ c: c * 1.2 }, { c: c * 1.2 }, { c: c * 1.2 }], black: 8, white: 250 }), p.grain * 0.35, p.seed, opts);
  },
  infrared(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), fc = p.mode === 'false colour';
    eachRow(h, opts, y => {
      for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], ir = clamp((0.3 * r + 1.2 * g - 0.7 * b) / 0.8, 0, 255);   // plants bright, sky dark
        if (fc) { out[i] = ir; out[i + 1] = r; out[i + 2] = g; } else { out[i] = out[i + 1] = out[i + 2] = ir; }
        out[i + 3] = d[i + 3];
      }
    });
    let o = { width: w, height: h, data: out };
    if (p.glow > 0) {                                                // soft bloom: blurred copy screened over the bright parts
      const b = blur['gaussian-blur'](o, { radius: Math.max(1, Math.min(w, h) / 120) }, opts).data, k = p.glow / 100 * 0.6, od = o.data;
      for (let i = 0; i < od.length; i += 4) for (let c = 0; c < 3; c++) { const a = od[i + c], s = b[i + c]; od[i + c] = a + (255 - (255 - a) * (255 - s) / 255 - a) * k; }
    }
    return o;
  },
  thermal(img, p, opts) {
    const P = p.palette === 'rainbow'
      ? [[0, '#00004a'], [0.2, '#0050ff'], [0.4, '#00d8c0'], [0.6, '#40e020'], [0.8, '#ffe000'], [1, '#ff2000']]
      : [[0, '#000000'], [0.15, '#1a0060'], [0.35, '#8a0080'], [0.55, '#e02020'], [0.75, '#ff9a00'], [0.9, '#ffee40'], [1, '#ffffff']];
    const src = p.smooth > 0.3 ? blur['gaussian-blur'](img, { radius: p.smooth }, opts) : img;
    const stops = P.map(([pos, color]) => ({ pos: p.reverse ? 1 - pos : pos, color })).sort((a, b) => a.pos - b.pos);
    const o = gmap(src, stops, opts);
    for (let i = 3; i < o.data.length; i += 4) o.data[i] = img.data[i];
    return o;
  },
  'night-vision'(img, p, opts) {
    const lv = { inBlack: 0, inWhite: 255, gamma: p.gain / 100, outBlack: 0, outWhite: 255 }, ch = { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 };
    const bright = adj.levels(img, { rgb: lv, red: ch, green: ch, blue: ch }, opts);
    let o = gmap(bright, [{ pos: 0, color: '#001404' }, { pos: 0.6, color: '#1fc03e' }, { pos: 1, color: '#9affa8' }], opts);
    o = grain(o, p.noise * 0.7, p.seed, opts);
    o = scanlines(o, opts, p.lines / 100 * 0.45, 3);
    o = vignette(o, opts, p.vignette / 100, 0.35, [0, 6, 0], 1);
    for (let i = 3; i < o.data.length; i += 4) o.data[i] = img.data[i];
    return o;
  },
  'hdr-toning'(img, p, opts) {
    const { width: w, height: h, data: d } = img, n = w * h, EPS = 0.02;
    const L = new Float32Array(n);                                           // log luminance
    eachRow(h, opts, y => { for (let x = 0, i = y * w * 4, o = y * w; x < w; x++, i += 4, o++) L[o] = Math.log(luma(d[i], d[i + 1], d[i + 2]) / 255 + EPS); }, 0, 0.15);
    // edge-aware base: guided filter on the log luminance (box blurs only, so cost does not grow with the radius)
    const r = Math.max(1, Math.min(p.radius, Math.floor(Math.min(w, h) / 2))), LL = new Float32Array(n);
    for (let i = 0; i < n; i++) LL[i] = L[i] * L[i];
    const mI = boxBlurBuf(L.slice(), w, h, 1, r, r, 2, opts), mII = boxBlurBuf(LL, w, h, 1, r, r, 2, opts), eps = 0.01;
    const A = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = mII[i] - mI[i] * mI[i], a = v / (v + eps); A[i] = a; B[i] = mI[i] * (1 - a); }
    const r2 = Math.max(1, Math.round(r / 4)), mA = boxBlurBuf(A, w, h, 1, r2, r2, 2, opts), mB = boxBlurBuf(B, w, h, 1, r2, r2, 2, opts);   // smaller window here: sharper edges, no halos
    let mean = 0;
    for (let i = 0; i < n; i++) { mA[i] = mA[i] * L[i] + mB[i]; mean += mA[i]; }     // mA now holds the base
    mean /= n;
    const comp = 1 - 0.8 * p.strength / 100, boost = 1 + p.detail / 100 * 0.8, sat = p.saturation / 100, out = new Uint8ClampedArray(d.length);
    eachRow(h, opts, y => {
      for (let x = 0, i = y * w * 4, o = y * w; x < w; x++, i += 4, o++) {
        const base = mA[o], dt = L[o] - base, nl = mean + (base - mean) * comp + dt * (1 + (boost - 1) * Math.exp(-(dt * dt) / 0.5)), Ln = Math.exp(nl) - EPS, Lo = Math.exp(L[o]) - EPS;
        const k = Lo > 0.002 ? Ln / Lo : 1, Ln255 = Ln * 255;
        let r2 = Ln255 + (d[i] * k - Ln255) * sat, g2 = Ln255 + (d[i + 1] * k - Ln255) * sat, b2 = Ln255 + (d[i + 2] * k - Ln255) * sat;
        const mx = Math.max(r2, g2, b2);
        if (mx > 255) { const s = 255 / mx; r2 *= s; g2 *= s; b2 *= s; }
        out[i] = r2; out[i + 1] = g2; out[i + 2] = b2; out[i + 3] = d[i + 3];
      }
    }, 0.6, 1);
    return { width: w, height: h, data: out };
  },
  cinematic(img, p, opts) {
    let o = grade(img, opts, { curves: [{ c: 0.3 }, { c: 0.3 }, { c: 0.3 }], black: 10, sat: 0.95, sh: { c: [20, 100, 125], a: 0.45 }, hi: { c: [255, 160, 80], a: 0.4 }, mix: p.amount / 100 });
    o = vignette(o, opts, p.vignette / 100 * 0.9, 0.35, [0, 0, 0], 0);
    o = grain(o, p.grain * 0.3, p.seed, opts);
    const ratio = { '2.39:1': 2.39, '1.85:1': 1.85, '16:9': 16 / 9 }[p.bars];
    if (ratio) {
      const bar = Math.max(0, Math.round((img.height - img.width / ratio) / 2)), d = o.data, w = img.width, h = img.height;
      for (let y = 0; y < h; y++) if (y < bar || y >= h - bar) for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 255; }
    }
    return o;
  },
  'color-pop'(img, p, opts) {
    const { width: w, height: h, data: d } = img, n = w * h;
    let hue = ((p.hue % 360) + 360) % 360;
    if (p.auto) {                                                           // strongest hue: histogram of hue weighted by colourfulness
      const bins = new Float64Array(72), step = Math.max(1, Math.floor(Math.sqrt(n / 400000)));
      for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4, a = d[i + 3]; if (a < 128) continue;
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), c = mx - Math.min(d[i], d[i + 1], d[i + 2]);
        if (c < 24) continue;
        bins[Math.floor(hueOf(d[i], d[i + 1], d[i + 2]) / 5) % 72] += (c / 255) ** 2 * (mx / 255 + 0.2);
      }
      let best = -1, bv = 0;
      for (let b = 0; b < 72; b++) { const v = bins[(b + 71) % 72] + 2 * bins[b] + bins[(b + 1) % 72]; if (v > bv) { bv = v; best = b; } }
      if (best >= 0) hue = best * 5 + 2.5;
    }
    const out = new Uint8ClampedArray(d.length), rng = p.range, soft = Math.max(0.01, p.softness), rest = p.rest / 100;
    eachRow(h, opts, y => {
      for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), c = mx - Math.min(r, g, b);
        let keep = 0;
        if (c > 0) { let dh = Math.abs(hueOf(r, g, b) - hue); if (dh > 180) dh = 360 - dh; keep = 1 - smooth((dh - rng) / soft); keep *= smooth((c - 4) / 24); }
        const L = luma(r, g, b), t = 1 - (1 - keep) * rest;                   // t = how much colour stays
        out[i] = L + (r - L) * t; out[i + 1] = L + (g - L) * t; out[i + 2] = L + (b - L) * t; out[i + 3] = d[i + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
};
