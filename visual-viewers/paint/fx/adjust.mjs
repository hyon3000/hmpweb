// Adjust filters. Brightness, contrast, saturation, hue, gamma, exposure, temperature, tint, curve, grayscale, sepia, invert,
// vibrance, highlights and shadows already exist in HMP (hmp-editor-fx.js and the picture dialog) and are NOT repeated here.
import { clamp, clamp8, luma, parseColor, rgb2hsl, hsl2rgb, eachRow, clone } from './core.mjs?v=0';

// Run fn(r, g, b, o) for every pixel; o is [r, g, b] to fill. Alpha is kept.
function px(img, opts, fn) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), o = [0, 0, 0];
  eachRow(h, opts, y => {
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      fn(d[i], d[i + 1], d[i + 2], o);
      out[i] = o[0] + 0.5; out[i + 1] = o[1] + 0.5; out[i + 2] = o[2] + 0.5; out[i + 3] = d[i + 3];
    }
  });
  return { width: w, height: h, data: out };
}
function lutApply(img, opts, lr, lg, lb) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length);
  eachRow(h, opts, y => {
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { out[i] = lr[d[i]]; out[i + 1] = lg[d[i + 1]]; out[i + 2] = lb[d[i + 2]]; out[i + 3] = d[i + 3]; }
  });
  return { width: w, height: h, data: out };
}
function levelLut(s) {
  const lut = new Float32Array(256), span = Math.max(1e-6, s.inWhite - s.inBlack), ig = 1 / Math.max(0.01, s.gamma);
  for (let x = 0; x < 256; x++) { const t = clamp((x - s.inBlack) / span, 0, 1); lut[x] = s.outBlack + Math.pow(t, ig) * (s.outWhite - s.outBlack); }
  return lut;
}
function histos(img) {                                  // per channel counts of pixels that are not fully transparent
  const hs = [new Float64Array(256), new Float64Array(256), new Float64Array(256), new Float64Array(256)], d = img.data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    n++; hs[0][d[i]]++; hs[1][d[i + 1]]++; hs[2][d[i + 2]]++; hs[3][Math.round(luma(d[i], d[i + 1], d[i + 2]))]++;
  }
  return { hs, n };
}
function clipRange(hist, n, clipPct) {
  const cut = n * clipPct / 100;
  let lo = 0, hi = 255, s = 0;
  for (let i = 0; i < 256; i++) { s += hist[i]; if (s > cut) { lo = i; break; } }
  s = 0;
  for (let i = 255; i >= 0; i--) { s += hist[i]; if (s > cut) { hi = i; break; } }
  return hi > lo ? [lo, hi] : [0, 255];
}
const stretchLut = (lo, hi, gamma = 1) => { const l = new Uint8ClampedArray(256); for (let x = 0; x < 256; x++) l[x] = 255 * Math.pow(clamp((x - lo) / (hi - lo), 0, 1), 1 / gamma) + 0.5; return l; };

export const impl = {
  levels(img, p, opts) {
    const rgb = levelLut(p.rgb), ch = [p.red, p.green, p.blue].map(levelLut);
    const lut = ch.map(c => { const l = new Uint8ClampedArray(256); for (let x = 0; x < 256; x++) l[x] = rgb[clamp(Math.round(c[x]), 0, 255)] + 0.5; return l; });
    return lutApply(img, opts, lut[0], lut[1], lut[2]);
  },
  'auto-levels'(img, p, opts) {
    const { hs, n } = histos(img);
    if (!n) return clone(img);
    const l = [0, 1, 2].map(c => { const [lo, hi] = clipRange(hs[c], n, p.clip); return stretchLut(lo, hi); });
    return lutApply(img, opts, l[0], l[1], l[2]);
  },
  'auto-contrast'(img, p, opts) {
    const { hs, n } = histos(img);
    if (!n) return clone(img);
    let lo = 255, hi = 0;
    for (let c = 0; c < 3; c++) { const r = clipRange(hs[c], n, p.clip); lo = Math.min(lo, r[0]); hi = Math.max(hi, r[1]); }
    const l = stretchLut(lo, hi);
    return lutApply(img, opts, l, l, l);
  },
  'auto-color'(img, p, opts) {
    const { hs, n } = histos(img);
    if (!n) return clone(img);
    const means = [0, 1, 2].map(c => { const [lo, hi] = clipRange(hs[c], n, p.clip); let s = 0; for (let x = 0; x < 256; x++) s += hs[c][x] * clamp((x - lo) / (hi - lo), 0, 1); return { lo, hi, m: s / n }; });
    const target = (means[0].m + means[1].m + means[2].m) / 3;
    const l = means.map(m => { const g = m.m > 0.02 && m.m < 0.98 && target > 0.02 && target < 0.98 ? clamp(Math.log(m.m) / Math.log(target), 0.5, 2) : 1; return stretchLut(m.lo, m.hi, g); });
    return lutApply(img, opts, l[0], l[1], l[2]);
  },
  equalize(img, p, opts) {
    const { hs, n } = histos(img);
    if (!n) return clone(img);
    const cdf = h => {                                  // classic: (cdf - cdfmin) / (n - cdfmin)
      const l = new Float32Array(256); let s = 0, mn = -1;
      for (let i = 0; i < 256; i++) { s += h[i]; if (mn < 0 && h[i]) mn = s; l[i] = s; }
      const den = Math.max(1, n - mn);
      for (let i = 0; i < 256; i++) l[i] = clamp(255 * (l[i] - mn) / den, 0, 255);
      return l;
    };
    if (p.mode === 'each colour') { const l = [0, 1, 2].map(c => { const f = cdf(hs[c]); const u = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) u[i] = f[i] + 0.5; return u; }); return lutApply(img, opts, l[0], l[1], l[2]); }
    const f = cdf(hs[3]);
    return px(img, opts, (r, g, b, o) => { const L = luma(r, g, b), k = L < 0.5 ? 1 : f[Math.round(L)] / L; o[0] = clamp8(r * k); o[1] = clamp8(g * k); o[2] = clamp8(b * k); if (L < 0.5) { const v = f[0]; o[0] = o[1] = o[2] = v; } });
  },
  'color-balance'(img, p, opts) {
    const zs = new Float32Array(256), zm = new Float32Array(256), zh = new Float32Array(256), t = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
    for (let i = 0; i < 256; i++) { const l = i / 255; zs[i] = 1 - t(l, 0.1, 0.5); zh[i] = t(l, 0.5, 0.9); zm[i] = 1 - zs[i] - zh[i]; zm[i] = Math.max(0, 1 - Math.abs(l - 0.5) * 2.2); }
    const S = [p.shadowsCR, p.shadowsMG, p.shadowsYB], M = [p.midtonesCR, p.midtonesMG, p.midtonesYB], H = [p.highlightsCR, p.highlightsMG, p.highlightsYB];
    return px(img, opts, (r, g, b, o) => {
      const L = Math.round(luma(r, g, b)), a = zs[L], m = zm[L], hh = zh[L];
      let nr = r + (S[0] * a + M[0] * m + H[0] * hh) * 0.75, ng = g + (S[1] * a + M[1] * m + H[1] * hh) * 0.75, nb = b + (S[2] * a + M[2] * m + H[2] * hh) * 0.75;
      nr = clamp8(nr); ng = clamp8(ng); nb = clamp8(nb);
      if (p.preserveLuma) { const nl = luma(nr, ng, nb), ol = luma(r, g, b); if (nl > 0.5) { const k = ol / nl; nr = clamp8(nr * k); ng = clamp8(ng * k); nb = clamp8(nb * k); } }
      o[0] = nr; o[1] = ng; o[2] = nb;
    });
  },
  'channel-mixer'(img, p, opts) {
    const k = v => v / 100;
    return px(img, opts, (r, g, b, o) => {
      const R = clamp8(r * k(p.rr) + g * k(p.rg) + b * k(p.rb) + k(p.rc) * 255);
      if (p.mono) { o[0] = o[1] = o[2] = R; return; }
      o[0] = R; o[1] = clamp8(r * k(p.gr) + g * k(p.gg) + b * k(p.gb) + k(p.gc) * 255); o[2] = clamp8(r * k(p.br) + g * k(p.bg) + b * k(p.bb) + k(p.bc) * 255);
    });
  },
  'black-white'(img, p, opts) {
    const wt = [p.reds, p.yellows, p.greens, p.cyans, p.blues, p.magentas].map(v => v / 100), tint = parseColor(p.tintColor), tl = Math.max(1, luma(...tint));
    return px(img, opts, (r, g, b, o) => {
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), dd = mx - mn;
      let gray = mx;
      if (dd > 0) {
        let hue = mx === r ? ((g - b) / dd + 6) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;      // 0..6, red at 0
        const i0 = Math.floor(hue) % 6, f = hue - Math.floor(hue), w = wt[i0] + (wt[(i0 + 1) % 6] - wt[i0]) * f;
        gray = mn + dd * w;
      }
      gray = clamp8(gray);
      if (p.tint) { const k = gray / tl; o[0] = clamp8(tint[0] * k); o[1] = clamp8(tint[1] * k); o[2] = clamp8(tint[2] * k); } else o[0] = o[1] = o[2] = gray;
    });
  },
  threshold(img, p, opts) { return px(img, opts, (r, g, b, o) => { o[0] = o[1] = o[2] = luma(r, g, b) >= p.level ? 255 : 0; }); },
  posterize(img, p, opts) {
    const l = new Uint8ClampedArray(256), n = p.levels - 1;
    for (let x = 0; x < 256; x++) l[x] = Math.round(Math.round(x / 255 * n) * 255 / n);
    return lutApply(img, opts, l, l, l);
  },
  'photo-filter'(img, p, opts) {
    const c = parseColor(p.color), mx = Math.max(1, ...c), k = p.density / 100;
    return px(img, opts, (r, g, b, o) => {
      let nr = r + (clamp8(r * c[0] / mx) - r) * k, ng = g + (clamp8(g * c[1] / mx) - g) * k, nb = b + (clamp8(b * c[2] / mx) - b) * k;
      if (p.preserveLuma) { const nl = luma(nr, ng, nb), ol = luma(r, g, b); if (nl > 0.5) { const s = ol / nl; nr *= s; ng *= s; nb *= s; } }
      o[0] = clamp8(nr); o[1] = clamp8(ng); o[2] = clamp8(nb);
    });
  },
  'replace-color'(img, p, opts) {
    const c = parseColor(p.from), tol = p.tolerance / 100, dh = p.hue, ds = p.saturation / 100, dl = p.lightness / 100;
    return px(img, opts, (r, g, b, o) => {
      const d = Math.sqrt((r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2) / 441.673;
      const w = tol <= 0 ? (d === 0 ? 1 : 0) : clamp((tol - d) / (0.3 * tol), 0, 1);
      if (w === 0) { o[0] = r; o[1] = g; o[2] = b; return; }
      let [h, s, l] = rgb2hsl(r, g, b);
      h += dh; s = ds >= 0 ? s + (1 - s) * ds : s * (1 + ds); l = dl >= 0 ? l + (1 - l) * dl : l * (1 + dl);
      const n = hsl2rgb(h, clamp(s, 0, 1), clamp(l, 0, 1));
      o[0] = r + (n[0] - r) * w; o[1] = g + (n[1] - g) * w; o[2] = b + (n[2] - b) * w;
    });
  },
  'gradient-map'(img, p, opts) {
    let stops = Array.isArray(p.stops) && p.stops.length >= 2 ? p.stops.map(s => ({ pos: clamp(+s.pos, 0, 1), c: parseColor(s.color) })).sort((a, b) => a.pos - b.pos)
      : p.useMid ? [{ pos: 0, c: parseColor(p.from) }, { pos: 0.5, c: parseColor(p.mid) }, { pos: 1, c: parseColor(p.to) }] : [{ pos: 0, c: parseColor(p.from) }, { pos: 1, c: parseColor(p.to) }];
    const lut = new Float32Array(768);
    for (let i = 0; i < 256; i++) {
      const t = p.reverse ? 1 - i / 255 : i / 255;
      let a = stops[0], b = stops[stops.length - 1];
      for (let s = 0; s < stops.length - 1; s++) if (t >= stops[s].pos && t <= stops[s + 1].pos) { a = stops[s]; b = stops[s + 1]; break; }
      const k = b.pos > a.pos ? clamp((t - a.pos) / (b.pos - a.pos), 0, 1) : 0;
      for (let c = 0; c < 3; c++) lut[i * 3 + c] = a.c[c] + (b.c[c] - a.c[c]) * (t <= stops[0].pos ? 0 : t >= stops[stops.length - 1].pos ? 1 : k);
    }
    return px(img, opts, (r, g, b, o) => { const i = Math.round(luma(r, g, b)) * 3; o[0] = lut[i]; o[1] = lut[i + 1]; o[2] = lut[i + 2]; });
  },
  'lut-cube'(img, p, opts) {
    const lut = parseCube(p.cube);
    if (!lut) return clone(img);
    const k = p.strength / 100, o3 = [0, 0, 0];
    return px(img, opts, (r, g, b, o) => { sampleLut(lut, r / 255, g / 255, b / 255, o3); o[0] = r + (o3[0] * 255 - r) * k; o[1] = g + (o3[1] * 255 - g) * k; o[2] = b + (o3[2] * 255 - b) * k; });
  },
};

// ---- .cube files (Adobe/Resolve text LUTs): 1D and 3D ----
const cubeCache = new Map();
export function parseCube(text) {
  if (typeof text !== 'string' || !text) return null;
  if (cubeCache.has(text)) return cubeCache.get(text);
  let size = 0, dim = 0, dmin = [0, 0, 0], dmax = [1, 1, 1];
  const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const t = line.split(/\s+/), key = t[0].toUpperCase();
    if (key === 'LUT_3D_SIZE') { size = parseInt(t[1], 10); dim = 3; }
    else if (key === 'LUT_1D_SIZE') { size = parseInt(t[1], 10); dim = 1; }
    else if (key === 'DOMAIN_MIN') dmin = t.slice(1, 4).map(Number);
    else if (key === 'DOMAIN_MAX') dmax = t.slice(1, 4).map(Number);
    else if (/^[-+0-9.]/.test(line) && t.length >= 3) { vals.push(+t[0], +t[1], +t[2]); }
  }
  const need = dim === 3 ? size ** 3 : size;
  const ok = (dim === 1 || dim === 3) && size >= 2 && size <= 256 && vals.length === need * 3 && vals.every(Number.isFinite) && dmin.concat(dmax).every(Number.isFinite);
  const res = ok ? { dim, size, data: Float32Array.from(vals), dmin, dmax } : null;
  if (cubeCache.size > 8) cubeCache.clear();
  cubeCache.set(text, res);
  return res;
}
export function sampleLut(L, r, g, b, o) {
  const n = L.size, d = L.data, v = [r, g, b];
  for (let c = 0; c < 3; c++) v[c] = clamp((v[c] - L.dmin[c]) / (L.dmax[c] - L.dmin[c] || 1), 0, 1) * (n - 1);
  if (L.dim === 1) {
    for (let c = 0; c < 3; c++) { const i = Math.min(Math.floor(v[c]), n - 2), f = v[c] - i; o[c] = d[i * 3 + c] * (1 - f) + d[(i + 1) * 3 + c] * f; }
    return;
  }
  const r0 = Math.min(Math.floor(v[0]), n - 2), g0 = Math.min(Math.floor(v[1]), n - 2), b0 = Math.min(Math.floor(v[2]), n - 2), fr = v[0] - r0, fg = v[1] - g0, fb = v[2] - b0;
  const at = (ri, gi, bi) => (ri + gi * n + bi * n * n) * 3;
  for (let c = 0; c < 3; c++) {
    const c000 = d[at(r0, g0, b0) + c], c100 = d[at(r0 + 1, g0, b0) + c], c010 = d[at(r0, g0 + 1, b0) + c], c110 = d[at(r0 + 1, g0 + 1, b0) + c];
    const c001 = d[at(r0, g0, b0 + 1) + c], c101 = d[at(r0 + 1, g0, b0 + 1) + c], c011 = d[at(r0, g0 + 1, b0 + 1) + c], c111 = d[at(r0 + 1, g0 + 1, b0 + 1) + c];
    const x00 = c000 + (c100 - c000) * fr, x10 = c010 + (c110 - c010) * fr, x01 = c001 + (c101 - c001) * fr, x11 = c011 + (c111 - c011) * fr;
    const y0 = x00 + (x10 - x00) * fg, y1 = x01 + (x11 - x01) * fg;
    o[c] = y0 + (y1 - y0) * fb;
  }
}
