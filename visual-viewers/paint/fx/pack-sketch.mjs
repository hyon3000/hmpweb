// The sketch effect pack: the code of the effects listed in pack-sketch.meta.mjs.
// Reused: gaussBuf, makeNoise, hash2, rng, parseColor, eachRow, check (core), texture/relief (textures), sobel-edges (stylize).
// Private steps (nothing else gives them): tone plane, gradient plane, lit height field, line screen, streak noise, ink/paper compose.
import { gaussBuf, blurRGBA, makeNoise, hash2, parseColor, eachRow, check, luma } from './core.mjs?v=7a922d3f';
import { texture, relief } from './textures.mjs?v=3396e62b';
import { impl as STY } from './stylize.mjs?v=a5154a5a';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a, b, x) => { if (a === b) return x < a ? 0 : 1; const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ---- private helpers ----
function tonePlane(img) {                                   // brightness 0..1 of every pixel
  const d = img.data, n = img.width * img.height, t = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) t[p] = luma(d[i], d[i + 1], d[i + 2]) / 255;
  return t;
}
function blurPlane(a, w, h, s, opts) {                      // Gaussian of one plane (input kept)
  return gaussBuf(new Float32Array(a), w, h, 1, s, s, opts);
}
function gradients(H, w, h, opts) {                         // central differences, edges extended
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  eachRow(h, opts, y => {
    const y0 = y > 0 ? y - 1 : 0, y1 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0, p = y * w; x < w; x++, p++) {
      const x0 = x > 0 ? x - 1 : 0, x1 = x < w - 1 ? x + 1 : w - 1;
      gx[p] = (H[y * w + x1] - H[y * w + x0]) * 0.5; gy[p] = (H[y1 * w + x] - H[y0 * w + x]) * 0.5;
    }
  });
  return [gx, gy];
}
// Height field lit from an angle (0 = from the right, 90 = from the top): 1 on flat ground, above 1 facing the light.
function litPlane(H, w, h, angle, depth, opts) {
  const [gx, gy] = gradients(H, w, h, opts), a = angle * Math.PI / 180, lz = Math.SQRT1_2, lx = Math.cos(a) * lz, ly = -Math.sin(a) * lz;
  for (let p = 0; p < gx.length; p++) {
    const dx = gx[p] * depth, dy = gy[p] * depth;
    gx[p] = (-dx * lx - dy * ly + lz) / Math.sqrt(dx * dx + dy * dy + 1) / lz;
  }
  return gx;                                                // gy is garbage now
}
// Ink lines of one angle whose width follows dark (0..1, rewritten in place into 0..1 ink coverage).
function lineScreen(dark, w, h, o, opts) {
  const a = o.angle * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), sp = Math.max(1.5, o.spacing), seg = o.seg || 0, seed = o.seed | 0, gain = o.gain ?? 1, wob = o.wobble || 0;
  eachRow(h, opts, y => {
    for (let x = 0, p = y * w; x < w; x++, p++) {
      const along = x * ca + y * sa;
      let u = -x * sa + y * ca;
      if (wob) u += wob * sp * Math.sin(along / (sp * 5) + 0.6 * Math.sin(u / (sp * 9)));
      const q = u / sp, ip = Math.floor(q + 0.5), f = Math.abs(q - ip);
      let d = dark[p];
      if (seg > 0) d *= 0.55 + 0.9 * hash2(Math.floor(along / seg), ip, seed);
      const hw = clamp01(d * gain) * 0.5;
      dark[p] = hw <= 0 ? 0 : Math.min(clamp01((hw - f) * sp + 0.5), clamp01(hw * sp * 2));
    }
  });
  return dark;
}
// Elongated noise 0..1: strokes running along `ang` degrees, `along` px long and `across` px wide.
function streaks(w, h, ang, along, across, seed, opts) {
  const n = makeNoise(seed), a = ang * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), out = new Float32Array(w * h);
  eachRow(h, opts, y => {
    for (let x = 0, p = y * w; x < w; x++, p++) {
      const u = (x * ca + y * sa) / along, v = (-x * sa + y * ca) / across;
      out[p] = clamp01(0.5 + 0.5 * (n(u, v) * 0.7 + n(u * 2.3 + 5, v * 2.3) * 0.3) * 1.6);
    }
  });
  return out;
}
// Colour a plane: v = 0 gives ink, 1 gives paper. Alpha stays the picture's own.
function compose(img, v, ink, paper) {
  const d = img.data, out = new Uint8ClampedArray(d.length), I = parseColor(ink, [0, 0, 0]), P = parseColor(paper, [255, 255, 255]);
  for (let p = 0, i = 0; p < v.length; p++, i += 4) {
    const t = clamp01(v[p]);
    out[i] = I[0] + (P[0] - I[0]) * t; out[i + 1] = I[1] + (P[1] - I[1]) * t; out[i + 2] = I[2] + (P[2] - I[2]) * t; out[i + 3] = d[i + 3];
  }
  return { width: img.width, height: img.height, data: out };
}
function medianTone(t) {                                    // the picture's middle brightness, so a threshold lands in the picture whatever its exposure
  const hist = new Uint32Array(256); for (let q = 0; q < t.length; q++) hist[Math.min(255, (t[q] * 255.99) | 0)]++;
  let c = 0, m = 0; while (m < 255 && c + hist[m] < t.length / 2) c += hist[m++];
  return clamp01(m / 255) * 0.8 + 0.1;
}
const edgePlane = (img, sigma, gain, opts) => {            // edge strength 0..1 through the library's sobel-edges
  const src = sigma > 0.3 ? { width: img.width, height: img.height, data: blurRGBA(img, sigma, sigma, opts) } : img;
  const e = STY['sobel-edges'](src, { direction: 'both', gain, invert: false }, opts).data, n = img.width * img.height, out = new Float32Array(n);
  for (let p = 0; p < n; p++) out[p] = e[p * 4] / 255;
  return out;
};
const DIRS = { 'Right diagonal': -45, 'Left diagonal': 45, 'Horizontal': 0, 'Vertical': 90 };

// pencil drawing core, shared by pencil-sketch and color-sketch. Returns graphite amounts 0..1 (0 = bare paper):
// ink = lines + hatching + smudge, line = only the contour lines, tint = light hatching that follows colour (for the coloured pencil)
function pencilInk(img, p, tex, wantTint, opts) {
  const { width: w, height: h } = img, n = w * h, t = tonePlane(img), hard = p.hardness / 100, sh = p.shading / 100;
  const soft = blurPlane(t, w, h, 0.8 + p.line * 0.35, opts), big = blurPlane(t, w, h, 2.5, opts);
  const gain = 2.2 + p.line * 0.55, line = new Float32Array(n), dark = new Float32Array(n), ink = new Float32Array(n);
  for (let q = 0; q < n; q++) {
    const dodge = t[q] / Math.max(0.03, soft[q]);                                // colour dodge against the blurred picture
    const pressure = 0.55 + 0.9 * (0.5 * tex[q] + 0.5 * hash2(q % w, (q / w) | 0, 17)) * (0.6 + hard * 0.6);   // pencil lifts and presses
    line[q] = sstep(0.02, 0.4, clamp01(1 - dodge) * gain) * clamp01(pressure) * (0.65 + 0.35 * hard);
    dark[q] = sstep(0.6, 0.12, big[q]) * sh;                                       // where soft shading goes
  }
  const smudge = new Float32Array(dark);                                           // soft tone in the darkest parts
  lineScreen(dark, w, h, { angle: -45, spacing: 3 + (1 - hard) * 1.5, seg: 26, seed: 9, gain: 1.15 }, opts);
  let cross = null;
  if (sh > 0) { cross = new Float32Array(n); for (let q = 0; q < n; q++) cross[q] = clamp01((big[q] < 0.3 ? (0.3 - big[q]) * 3.5 : 0) * sh); lineScreen(cross, w, h, { angle: -80, spacing: 3.4, seg: 18, seed: 4, gain: 1.1 }, opts); }
  for (let q = 0; q < n; q++) {
    const grain = 0.55 + 0.9 * tex[q];                                             // graphite catches the paper tooth
    let v = Math.max(line[q], dark[q] * 0.6 * grain, cross ? cross[q] * 0.55 * grain : 0) + smudge[q] * 0.22 * (1 - big[q]) * grain;
    ink[q] = clamp01(v) * (0.7 + 0.3 * hard);
    line[q] = line[q];
  }
  let tint = null;
  if (wantTint) {                                                                  // light coloured hatching on flat areas: stronger where the picture is dark or saturated
    tint = new Float32Array(n);
    const d = img.data;
    for (let q = 0, i = 0; q < n; q++, i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); tint[q] = clamp01((1 - big[q]) * 0.55 + (mx - mn) / 255 * 0.6) * 0.8; }
    lineScreen(tint, w, h, { angle: 40, spacing: 3.2, seg: 30, seed: 21, gain: 0.95 }, opts);
    for (let q = 0; q < n; q++) tint[q] *= 0.5 + 0.6 * tex[q];
  }
  return { ink, line, tint };
}
export const impl = {
  'bas-relief'(img, p, opts) {
    const { width: w, height: h } = img, t = tonePlane(img), H = blurPlane(t, w, h, 0.9 + p.smoothness * 0.6, opts);
    const s = litPlane(H, w, h, p.light, p.detail * 9, opts), v = new Float32Array(w * h);
    for (let q = 0; q < v.length; q++) v[q] = 0.5 + (s[q] - 1) * 0.85 + (H[q] - 0.5) * 0.3;
    return compose(img, v, p.ink, p.paper);
  },
  'chalk-charcoal'(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 1.2, opts), S = streaks(w, h, 55, 30, 2.2, p.seed, opts);
    const kc = p.charcoal / 6, kw = p.chalk / 6, pr = 0.35 + p.pressure * 0.25, v = new Float32Array(w * h);
    const I = parseColor(p.ink), P = parseColor(p.paper), out = new Uint8ClampedArray(img.data.length), d = img.data;
    for (let q = 0, i = 0; q < v.length; q++, i += 4) {
      const dk = clamp01((0.42 - t[q]) * 2.4), lt = clamp01((t[q] - 0.55) * 2.4), s = S[q] - 0.5;
      const cc = sstep(0.12, 0.55, dk * kc * pr * 2.2 + s * 0.5 * (dk > 0 ? 1 : 0)) * clamp01(kc), cw = sstep(0.12, 0.55, lt * kw * pr * 2.2 + s * 0.5 * (lt > 0 ? 1 : 0)) * clamp01(kw);
      const base = 0.5 + (t[q] - 0.5) * 0.12;                  // the mid-grey sheet, a hint of the picture
      for (let c = 0; c < 3; c++) {
        const mid = (I[c] + P[c]) * 0.5 + (P[c] - I[c]) * (base - 0.5);
        let col = mid + (I[c] - mid) * cc; col += (P[c] - col) * cw; out[i + c] = col;
      }
      out[i + 3] = d[i + 3];
    }
    return { width: w, height: h, data: out };
  },
  charcoal(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.5 + p.thickness * 0.9, opts), [gx, gy] = gradients(t, w, h, opts);
    const grain = texture('paper', w, h, { scale: 60, seed: p.seed }), v = new Float32Array(w * h), bal = p.balance / 50, ed = 3 + p.detail * 2.5;
    for (let q = 0; q < v.length; q++) {
      const e = Math.hypot(gx[q], gy[q]) * ed * (0.7 + p.thickness * 0.15), dk = Math.pow(1 - t[q], 1.8) * bal * 0.95;
      let cov = clamp01(e + dk);
      cov = sstep(0.12, 0.9, cov * (0.45 + 1.1 * grain[q]));
      v[q] = 1 - cov * 0.97;
    }
    return compose(img, v, p.ink, p.paper);
  },
  chrome(img, p, opts) {
    const { width: w, height: h } = img, t = tonePlane(img), H = blurPlane(t, w, h, 0.5 + p.smoothness * 0.9, opts), [gx, gy] = gradients(H, w, h, opts);
    const k = 6 + p.detail * 5, v = new Float32Array(w * h);
    for (let q = 0; q < v.length; q++) {
      const ph = H[q] * (0.9 + p.detail * 0.25) + gy[q] * k + gx[q] * k * 0.35;
      const s = 0.5 + 0.5 * Math.sin(ph * 6.2832 * 1.5 + 1.2);          // sky / horizon / ground bands of the reflection
      v[q] = sstep(0.0, 1.0, s * 1.15 - 0.07 + 0.08 * Math.sin(ph * 25));
    }
    return compose(img, v, p.ink, p.paper);
  },
  'conte-crayon'(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.7, opts), tex = texture(p.texture.toLowerCase(), w, h, { scale: p.scaling, seed: p.seed });
    const thrI = 0.85 - p.fg / 15 * 0.55, thrC = 0.95 - p.bg / 15 * 0.55;                 // more level = more crayon
    const I = parseColor(p.ink), P = parseColor(p.paper), out = new Uint8ClampedArray(img.data.length), d = img.data;
    for (let q = 0, i = 0; q < t.length; q++, i += 4) {
      const ci = sstep(-0.12, 0.2, (1 - t[q]) - thrI + (tex[q] - 0.5) * 0.3), cp = sstep(-0.12, 0.2, t[q] - (1 - thrC) + (tex[q] - 0.5) * 0.3 - 0.15);
      for (let c = 0; c < 3; c++) {
        let col = I[c] + (P[c] - I[c]) * (0.1 + t[q] * 0.8);                              // tonal paper under the crayon
        col += (I[c] - col) * ci; col += (P[c] - col) * cp * (1 - ci); out[i + c] = col;
      }
      out[i + 3] = d[i + 3];
    }
    return relief({ width: w, height: h, data: out }, tex, { amount: p.relief * 2, angle: p.light });
  },
  'graphic-pen'(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.7, opts), gam = Math.pow(2, (50 - p.balance) / 25) * 1.5, d = new Float32Array(w * h);
    for (let q = 0; q < d.length; q++) d[q] = Math.pow(1 - t[q], gam);
    const cov = lineScreen(d, w, h, { angle: DIRS[p.direction] ?? -45, spacing: p.spacing, seg: p.length * 3.5, seed: p.seed, gain: 1.25 }, opts);
    for (let q = 0; q < cov.length; q++) cov[q] = 1 - cov[q];
    return compose(img, cov, p.ink, p.paper);
  },
  'note-paper'(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 1.2, opts), tex = texture('paper', w, h, { scale: 100, seed: p.seed });
    const thr = medianTone(t) + (p.balance - 25) / 50 * 0.5, gr = p.grain / 20 * 1.2, m = new Float32Array(w * h);
    for (let q = 0; q < m.length; q++) m[q] = sstep(-0.05, 0.05, t[q] + (tex[q] - 0.55) * gr - thr);
    const bm = blurPlane(m, w, h, 1.3, opts), H = new Float32Array(w * h);
    for (let q = 0; q < H.length; q++) H[q] = 0.3 * tex[q] + 0.7 * bm[q] * 1.0;
    const flat = compose(img, m.map(v => 0.1 + 0.9 * v), p.ink, p.paper);
    return relief(flat, H, { amount: p.relief * 4, angle: 135 });
  },
  photocopy(img, p, opts) {
    const { width: w, height: h } = img, t = tonePlane(img), s1 = 0.3 + p.detail * 0.25, b1 = blurPlane(t, w, h, s1, opts), b2 = blurPlane(t, w, h, s1 * 2.6 + 1, opts), v = new Float32Array(w * h);
    const thrDark = 0.1 + p.darkness / 50 * 0.3, gain = 1 + p.darkness * 0.18;
    for (let q = 0; q < v.length; q++) {
      const edge = sstep(0.025, 0.07, (b2[q] - b1[q]) * gain), mass = sstep(thrDark + 0.03, thrDark - 0.03, b1[q]);
      v[q] = 1 - Math.max(edge, mass);
    }
    return compose(img, v, p.ink, p.paper);
  },
  plaster(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.6 + p.smoothness * 0.7, opts), gam = Math.pow(2, (25 - p.balance) / 17), H = new Float32Array(w * h);
    for (let q = 0; q < H.length; q++) H[q] = Math.pow(t[q], gam);
    const s = litPlane(H, w, h, p.light, 14, opts), v = new Float32Array(w * h);
    for (let q = 0; q < v.length; q++) v[q] = 0.25 + H[q] * 0.55 + (s[q] - 1) * 0.9;
    return compose(img, v, p.ink, p.paper);
  },
  reticulation(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.6, opts), n = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0, q = y * w; x < w; x++, q++) n[q] = hash2(x, y, p.seed) - 0.5;
    const sg = 0.4 + p.density * 0.07, G = gaussBuf(n, w, h, 1, sg, sg, opts), sd = 0.2887 / (2 * Math.sqrt(Math.PI) * sg), kg = 1 / (3.2 * sd);    // grain, scaled to about -0.5..0.5
    const lo = p.black / 100 * 0.7, hi = 1 - p.white / 50 * 0.25, v = new Float32Array(w * h);
    for (let q = 0; q < v.length; q++) {
      const tt = t[q], g = clamp01(G[q] * kg + 0.5);
      v[q] = tt <= lo * 0.5 ? 0 : tt >= hi ? 1 : sstep(-0.03, 0.03, Math.pow((tt - lo) / (hi - lo), 0.55) - g);
    }
    return compose(img, v, p.ink, p.paper);
  },
  stamp(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.4 + p.smoothness * 0.3, opts), thr = medianTone(t) + (p.balance - 25) / 50 * 0.76, v = new Float32Array(w * h);
    for (let q = 0; q < v.length; q++) v[q] = sstep(thr - 0.015, thr + 0.015, t[q]);
    return compose(img, v, p.ink, p.paper);
  },
  'torn-edges'(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.5 + p.smoothness * 0.9, opts), n = makeNoise(p.seed), v = new Float32Array(w * h);
    const thr = medianTone(t) + (p.balance - 25) / 50 * 0.76, width = 0.5 / (1 + p.contrast * 2), r = p.rough / 100 * 0.3;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w; x < w; x++, q++) {
        const rag = n.fbm(x / 5, y / 5, 3) * r + n.fbm(x / 23 + 9, y / 23, 2) * r * 0.8;
        v[q] = sstep(thr - width + rag, thr + width + rag, t[q]);
      }
    });
    return compose(img, v, p.ink, p.paper);
  },
  'water-paper'(img, p, opts) {
    const { width: w, height: h, data: d } = img, n = makeNoise(p.seed), out = new Uint8ClampedArray(d.length), L = p.fibre, taps = Math.max(5, Math.min(13, Math.round(L / 2) + 3));
    const ct = 0.8 + p.contrast / 100 * 0.7, br = (p.brightness - 50) * 0.7, ax = new Float32Array(taps), step = L / (taps - 1);
    for (let k = 0; k < taps; k++) ax[k] = (k - (taps - 1) / 2) * step;
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const ang = n(x / (L * 0.5) + 3.1, y / (L * 0.5)) * 7 + n(x / 40, y / 40 + 8) * 3, ca = Math.cos(ang), sa = Math.sin(ang);
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < taps; k++) {
          let sx = Math.round(x + ca * ax[k]), sy = Math.round(y + sa * ax[k]);
          sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx; sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
          const i = (sy * w + sx) * 4, al = d[i + 3];
          r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al;
        }
        const o = (y * w + x) * 4;
        if (a <= 0) { out[o + 3] = 0; continue; }
        out[o] = (r / a - 128) * ct + 128 + br; out[o + 1] = (g / a - 128) * ct + 128 + br; out[o + 2] = (b / a - 128) * ct + 128 + br;
        out[o + 3] = d[o + 3];
      }
    });
    return { width: w, height: h, data: out };
  },
  'pencil-sketch'(img, p, opts) {
    const { width: w, height: h } = img, tex = texture('paper', w, h, { scale: 100, seed: 3 }), { ink } = pencilInk(img, p, tex, false, opts);
    for (let q = 0; q < ink.length; q++) ink[q] = 1 - ink[q];
    const flat = compose(img, ink, p.ink, p.paperColor);
    return p.paper > 0 ? relief(flat, tex, { amount: Math.min(100, p.paper * 0.8), angle: 135 }) : flat;
  },
  'color-sketch'(img, p, opts) {
    const { width: w, height: h, data: d } = img, tex = texture('paper', w, h, { scale: 100, seed: 3 }), { ink, line, tint } = pencilInk(img, { ...p, hardness: 50 }, tex, true, opts);
    const sat = blurRGBA(img, 1.2, 1.2, opts), out = new Uint8ClampedArray(d.length), k = p.color / 100;
    for (let q = 0, i = 0; q < ink.length; q++, i += 4) {
      const l = luma(sat[i], sat[i + 1], sat[i + 2]);
      for (let c = 0; c < 3; c++) {
        const col = clamp01((l + (sat[i + c] - l) * 1.4) / 255) * 255, pen = col * 0.62 * k + 40 * (1 - k), lead = pen * 0.6;    // coloured pencil, darker for the outline
        let v = 251;
        const ta = tint[q] * k; v += (col * 0.9 + 25 - v) * ta;                          // light colour hatching
        const ia = ink[q]; v += ((line[q] > 0.4 ? lead : pen) - v) * ia;                 // strokes and shading in colour
        out[i + c] = v;
      }
      out[i + 3] = d[i + 3];
    }
    const flat = { width: w, height: h, data: out };
    return p.paper > 0 ? relief(flat, tex, { amount: Math.min(100, p.paper * 0.8), angle: 135 }) : flat;
  },
  'ink-drawing'(img, p, opts) {
    const { width: w, height: h } = img, e = edgePlane(img, p.detail, p.strength, opts), t = tonePlane(img);
    let cov = new Float32Array(w * h);
    for (let q = 0; q < cov.length; q++) cov[q] = sstep(0.06, 0.28, e[q]);
    if (p.thickness > 0.05) { const b = blurPlane(cov, w, h, p.thickness * 0.8, opts); for (let q = 0; q < cov.length; q++) cov[q] = sstep(0.12, 0.42, b[q]); }
    if (p.hatching > 0) {
      const ts = blurPlane(t, w, h, 1.2, opts), hd = new Float32Array(w * h), k = p.hatching / 100;
      for (let q = 0; q < hd.length; q++) hd[q] = sstep(0.5, 0.05, ts[q]) * k;
      lineScreen(hd, w, h, { angle: -45, spacing: 3.5, seg: 14, seed: 5, gain: 1.4 }, opts);
      for (let q = 0; q < cov.length; q++) cov[q] = Math.max(cov[q], hd[q] * 0.9);
    }
    for (let q = 0; q < cov.length; q++) cov[q] = 1 - cov[q];
    return compose(img, cov, p.ink, p.paper);
  },
  blueprint(img, p, opts) {
    const { width: w, height: h, data: d } = img, e = edgePlane(img, p.detail, p.strength, opts), t = tonePlane(img), out = new Uint8ClampedArray(d.length);
    const B = parseColor(p.blue, [28, 79, 159]), Ln = parseColor(p.line, [255, 255, 255]), fill = p.fill / 100, gs = p.gridSize, major = gs * 5;
    for (let y = 0; y < h; y++) for (let x = 0, q = y * w; x < w; x++, q++) {
      const i = q * 4, lc = sstep(0.05, 0.25, e[q]);
      let grid = 0;
      if (p.grid) {
        const fx = x % gs, fy = y % gs; if (fx === 0 || fy === 0) grid = 0.22;
        if (x % major === 0 || y % major === 0) grid = 0.4;
      }
      const tone = 1 - fill * 0.35 * (1 - t[q]) + fill * 0.12 * t[q] * 0;
      const m = Math.max(lc, grid);
      for (let c = 0; c < 3; c++) out[i + c] = B[c] * tone * (1 - m) + Ln[c] * m + (Ln[c] - B[c]) * fill * 0.18 * t[q] * (1 - m);
      out[i + 3] = d[i + 3];
    }
    return { width: w, height: h, data: out };
  },
  engraving(img, p, opts) {
    const { width: w, height: h } = img, t = blurPlane(tonePlane(img), w, h, 0.9, opts), d = new Float32Array(w * h), gain = p.thickness / 100 * 1.15;
    for (let q = 0; q < d.length; q++) d[q] = Math.pow(1 - t[q], 1.1);
    let deep = null;
    if (p.cross) { deep = new Float32Array(w * h); for (let q = 0; q < deep.length; q++) deep[q] = clamp01((d[q] - 0.55) * 2.2); }
    const cov = lineScreen(d, w, h, { angle: p.angle, spacing: p.spacing, gain, wobble: p.wave / 100 * 0.6 }, opts);
    if (deep) { lineScreen(deep, w, h, { angle: p.angle + 70, spacing: p.spacing, gain, wobble: p.wave / 100 * 0.4 }, opts); for (let q = 0; q < cov.length; q++) cov[q] = Math.max(cov[q], deep[q]); }
    for (let q = 0; q < cov.length; q++) cov[q] = 1 - cov[q];
    return compose(img, cov, p.ink, p.paper);
  },
};
