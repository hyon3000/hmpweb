// Channels: decompose a picture into grey layers (GIMP: Colors > Components > Decompose) and compose them back.
// Every layer is an opaque grey picture. A picture that is not fully opaque gets one more layer, "Alpha", so nothing is lost.
// Layers made here also carry a 16-bit copy (layer.hi16) so that an untouched set comes back exact; once a layer is edited its 8-bit pixels are used.
import { check, makeLayer, checkImg, fail, progress } from './util.mjs?v=f3f2b050';

export const MODES = Object.freeze(['rgb', 'rgba', 'hsv', 'hsl', 'lab', 'cmyk', 'ycbcr', 'alpha']);
const NAMES = {
  rgb: ['Red', 'Green', 'Blue'], rgba: ['Red', 'Green', 'Blue', 'Alpha'], hsv: ['Hue', 'Saturation', 'Value'], hsl: ['Hue', 'Saturation', 'Lightness'],
  lab: ['Lightness', 'Green-Red (a)', 'Blue-Yellow (b)'], cmyk: ['Cyan', 'Magenta', 'Yellow', 'Black'], ycbcr: ['Luma (Y)', 'Blue difference (Cb)', 'Red difference (Cr)'], alpha: ['Alpha'],
};
export const channelNames = mode => (NAMES[mode] || []).slice();

// ---- sRGB <-> XYZ(D65) <-> Lab ----
const lin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const unlin = c => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const XN = 0.95047, ZN = 1.08883, EPS = 216 / 24389, KAP = 24389 / 27;
const fLab = t => (t > EPS ? Math.cbrt(t) : (KAP * t + 16) / 116);
const fInv = t => { const t3 = t * t * t; return t3 > EPS ? t3 : (116 * t - 16) / KAP; };
export function rgb2lab(r, g, b, out = [0, 0, 0]) {            // r,g,b 0..1 -> L 0..100, a, b
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / XN, y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B, z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / ZN;
  const fx = fLab(x), fy = fLab(y), fz = fLab(z);
  out[0] = 116 * fy - 16; out[1] = 500 * (fx - fy); out[2] = 200 * (fy - fz); return out;
}
export function lab2rgb(L, a, b, out = [0, 0, 0]) {            // -> r,g,b 0..1 (not clamped)
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const x = fInv(fx) * XN, y = L > 8 ? fy * fy * fy : L / KAP, z = fInv(fz) * ZN;
  out[0] = unlin(3.2404542 * x - 1.5371385 * y - 0.4985314 * z); out[1] = unlin(-0.969266 * x + 1.8760108 * y + 0.041556 * z); out[2] = unlin(0.0556434 * x - 0.2040259 * y + 1.0572252 * z); return out;
}
function rgb2hsv(r, g, b, o) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0;
  if (d > 0) h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  o[0] = h / 6; o[1] = mx === 0 ? 0 : d / mx; o[2] = mx; return o;
}
function hsv2rgb(h, s, v, o) {
  h = (h - Math.floor(h)) * 6; const i = Math.floor(h), f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  switch (i % 6) { case 0: o[0] = v; o[1] = t; o[2] = p; break; case 1: o[0] = q; o[1] = v; o[2] = p; break; case 2: o[0] = p; o[1] = v; o[2] = t; break; case 3: o[0] = p; o[1] = q; o[2] = v; break; case 4: o[0] = t; o[1] = p; o[2] = v; break; default: o[0] = v; o[1] = p; o[2] = q; }
  return o;
}
function rgb2hsl(r, g, b, o) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2; let h = 0, s = 0;
  if (d > 0) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = (mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6; }
  o[0] = h; o[1] = s; o[2] = l; return o;
}
function hsl2rgb(h, s, l, o) {
  if (s <= 0) { o[0] = o[1] = o[2] = l; return o; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = t => { t -= Math.floor(t); return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  o[0] = f(h + 1 / 3); o[1] = f(h); o[2] = f(h - 1 / 3); return o;
}
// forward: r,g,b 0..1 -> three or four channel values 0..1; inverse the other way. (Lab: L/100, (a+128)/255, (b+128)/255 so it fits a grey layer.)
const FWD = {
  rgb: (r, g, b, o) => { o[0] = r; o[1] = g; o[2] = b; return o; },
  hsv: rgb2hsv, hsl: rgb2hsl,
  lab: (r, g, b, o) => { rgb2lab(r, g, b, o); o[0] /= 100; o[1] = (o[1] + 128) / 255; o[2] = (o[2] + 128) / 255; return o; },
  cmyk: (r, g, b, o) => { const k = 1 - Math.max(r, g, b), d = 1 - k; o[0] = d > 0 ? (1 - r - k) / d : 0; o[1] = d > 0 ? (1 - g - k) / d : 0; o[2] = d > 0 ? (1 - b - k) / d : 0; o[3] = k; return o; },
  ycbcr: (r, g, b, o) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; o[0] = y; o[1] = 0.5 + (b - y) * 0.564; o[2] = 0.5 + (r - y) * 0.713; return o; },
};
const INV = {
  rgb: (a, b, c, d, o) => { o[0] = a; o[1] = b; o[2] = c; return o; },
  hsv: (a, b, c, d, o) => hsv2rgb(a, b, c, o), hsl: (a, b, c, d, o) => hsl2rgb(a, b, c, o),
  lab: (a, b, c, d, o) => lab2rgb(a * 100, b * 255 - 128, c * 255 - 128, o),
  cmyk: (c, m, y, k, o) => { o[0] = (1 - c) * (1 - k); o[1] = (1 - m) * (1 - k); o[2] = (1 - y) * (1 - k); return o; },
  ycbcr: (y, cb, cr, d, o) => { o[0] = y + (cr - 0.5) / 0.713; o[2] = y + (cb - 0.5) / 0.564; o[1] = (y - 0.299 * o[0] - 0.114 * o[2]) / 0.587; return o; },
};
const nOf = { rgb: 3, hsv: 3, hsl: 3, lab: 3, cmyk: 4, ycbcr: 3 };

function grey(name, w, h) { const l = makeLayer(name, 0, 0, w, h, new Uint8ClampedArray(w * h * 4)); l.hi16 = new Uint16Array(w * h); return l; }
function setGrey(l, p, v) {            // v 0..1
  const q = v < 0 ? 0 : v > 1 ? 1 : v, u = Math.round(q * 65535), g = Math.round(q * 255), i = p * 4;
  l.hi16[p] = u; l.data[i] = l.data[i + 1] = l.data[i + 2] = g; l.data[i + 3] = 255;
}
export function decompose(img, mode, opts) {
  checkImg(img);
  if (!MODES.includes(mode)) throw fail('That way of splitting the picture is not available. Choose RGB, RGBA, HSV, HSL, Lab, CMYK, YCbCr or Alpha.', 'bad-mode');
  const { width: w, height: h, data: d } = img, n = w * h;
  let hasAlpha = mode === 'rgba' || mode === 'alpha';
  if (!hasAlpha) for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) { hasAlpha = true; break; }
  const names = NAMES[mode].slice(); if (hasAlpha && mode !== 'rgba' && mode !== 'alpha') names.push('Alpha');
  const L = names.map(nm => grey(nm, w, h)), alphaL = hasAlpha ? L[L.length - 1] : null;
  const fwd = mode === 'rgba' ? FWD.rgb : FWD[mode], k = mode === 'rgba' ? 3 : nOf[mode] || 0, o = [0, 0, 0, 0];
  for (let p = 0; p < n; p++) {
    if ((p & 0xffff) === 0) { check(opts); progress(opts, p / n); }
    const i = p * 4;
    if (mode !== 'alpha') { fwd(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, o); for (let c = 0; c < k; c++) setGrey(L[c], p, o[c]); }
    if (alphaL) setGrey(alphaL, p, d[i + 3] / 255);
  }
  return L;
}
// The exact inverse. `layers` may be the ones decompose() made, or edited copies of them (same size, same order).
export function compose(layers, mode, opts) {
  if (!MODES.includes(mode)) throw fail('That way of joining the channels is not available. Choose RGB, RGBA, HSV, HSL, Lab, CMYK, YCbCr or Alpha.', 'bad-mode');
  const base = mode === 'rgba' ? 4 : mode === 'alpha' ? 1 : nOf[mode];
  if (!Array.isArray(layers) || layers.length < base) throw fail(`To join the channels as ${mode.toUpperCase()} you need ${base} layers in that order (${NAMES[mode].join(', ')}).`, 'bad-layers');
  const w = layers[0].width, h = layers[0].height, n = w * h;
  for (const l of layers) if (l.width !== w || l.height !== h) throw fail('All the channel layers must be the same size to be joined.', 'bad-layers');
  const hasAlphaLayer = mode !== 'rgba' && mode !== 'alpha' && layers.length > base;
  const out = new Uint8ClampedArray(n * 4), inv = INV[mode === 'rgba' ? 'rgb' : mode] , o = [0, 0, 0], v = [0, 0, 0, 0];
  const get = (l, p) => { const g = l.data[p * 4]; if (l.hi16 && Math.round(l.hi16[p] / 257) === g) return l.hi16[p] / 65535; return g / 255; };
  for (let p = 0; p < n; p++) {
    if ((p & 0xffff) === 0) check(opts);
    const i = p * 4;
    if (mode === 'alpha') { out[i] = out[i + 1] = out[i + 2] = 255; out[i + 3] = get(layers[0], p) * 255; continue; }
    const k = mode === 'rgba' ? 3 : base;
    for (let c = 0; c < k; c++) v[c] = get(layers[c], p);
    inv(v[0], v[1], v[2], v[3], o);
    out[i] = o[0] * 255; out[i + 1] = o[1] * 255; out[i + 2] = o[2] * 255;
    out[i + 3] = mode === 'rgba' ? get(layers[3], p) * 255 : hasAlphaLayer ? get(layers[base], p) * 255 : 255;
  }
  return { width: w, height: h, data: out };
}
