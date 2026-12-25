// Paint: 32-bit floating point pictures (OpenEXR, float TIFF, 32-bit PSD) to the 8 bits per channel Paint edits, like
// Photoshop's HDR Toning. A float picture holds scene light: 1.0 is diffuse white, highlights go far above it, and the
// numbers are linear (twice the number = twice the light). Showing it needs a choice of how to fit that range into 0..255.
//
//   toneMap(hdr, opts) -> Uint8ClampedArray RGBA     hdr = { width, height, data: Float32Array RGBA }: linear light,
//                                                     straight (not premultiplied) colour, alpha 0..1
//     opts.method   'exposure-gamma' (default; values above white are clipped), 'highlight-compression' (values up to
//                   the brightest one are bent smoothly below white), 'equalize' (contrast follows the histogram of
//                   brightness, Ward 1997), 'filmic' (an ACES-like film curve)
//     opts.exposure in EV (stops; +1 doubles the light), opts.gamma (1 = the standard sRGB transfer; above 1 brightens
//                   the middle tones), opts.stats (hdrStats of the whole picture: previews of a smaller copy then match
//                   the full picture), opts.dither (default true)
//     The result is sRGB. With the defaults an 8-bit sRGB picture stored as float (half or float) comes back with exactly
//     its own pixels.
//   hdrStats(hdr) -> { max, min, over1, negative, nonFinite, visible, p995, logAvg, lumHist }
//   autoExposure(hdr, stats?) -> EV: a sensible start for very dark or very bright files ("Auto")
//   toneMapDialog(paint, hdr, { title, fileName, okLabel }) -> Promise<{ width, height, data } | null>: the HDR toning
//     window (method, exposure, gamma, Auto, live preview of a smaller copy inside the window). An ordinary picture stored
//     as float (nothing above white, nothing below black) skips the window. With a fileName the window is part of opening
//     that file and its button says Open (okLabel changes it; default OK).
// Cutting to 8 bits uses the dither of depth.mjs, with a small dead zone (DEAD) around each 8-bit level: a value that
// sits on a level within the precision of a half float stays exactly on it, other values keep their average.
// Pure maths and no DOM at import time: the functions run in pages, workers and Node.
import { noise } from './depth.mjs?v=4914c719';

export const METHODS = Object.freeze([
  ['exposure-gamma', 'Exposure and gamma'],
  ['highlight-compression', 'Highlight compression'],
  ['equalize', 'Equalize histogram'],
  ['filmic', 'Filmic (ACES)'],
]);
const HINTS = {
  'exposure-gamma': 'Set the brightness with Exposure; parts brighter than white become white.',
  'highlight-compression': 'Keeps detail in the bright parts by bending them smoothly below white.',
  equalize: 'Spreads the brightness levels evenly; good for pictures with very dark and very bright parts.',
  filmic: 'A film-like curve: soft highlights and rich colour.',
};

/* ---------- sRGB ---------- */
export const linearToSrgb = v => v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
export const srgbToLinear = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
/** srgb8ToLinear[k]: the linear light of 8-bit sRGB value k (exact inverse of toneMap's default path). */
export const srgb8ToLinear = (() => { const t = new Float64Array(256); for (let k = 0; k < 256; k++) t[k] = srgbToLinear(k / 255); return t; })();

// The dead zone of the dither (in 8-bit steps): values within DEAD of a level stay on it. Half floats keep 8-bit sRGB
// levels within 0.05 of a step (premultiplied ones included), so 0.1 has room to spare; averages are kept within 0.1 step.
export const DEAD = 0.1;
const N = 16384; // linear 0..1 -> 255 * sRGB, linear interpolation between entries (error below 0.001 step)
let ENC = null;
function encTable() {
  if (ENC) return ENC;
  ENC = new Float64Array(N + 2);
  for (let i = 0; i <= N + 1; i++) ENC[i] = 255 * linearToSrgb(Math.min(1, i / N));
  return ENC;
}

/* ---------- statistics ---------- */
const OVER = 1 + 1 / 512, UNDER = -1 / 4096; // float rounding of an ordinary picture is not "above white" or "below black"
const BPS = 16, LO = -32, NB = 64 * BPS; // log2 histograms: 16 bins per stop from 2^-32 to 2^32
const bin = v => { const b = Math.floor((Math.log2(v) - LO) * BPS); return b < 0 ? 0 : b >= NB ? NB - 1 : b; };
const SAMPLES = 1 << 18;

/**
 * Facts about a float picture, over its visible pixels (alpha above 0):
 *   max, min      the largest and smallest colour value (finite values only)
 *   over1         pixels with a colour value above white (1.0, beyond float rounding)
 *   negative      pixels with a colour value below black (0)
 *   nonFinite     pixels with an infinite or undefined value (shown as black or white)
 *   visible       pixels with alpha above 0
 *   p995          99.5% of the visible pixels have no colour value above this
 *   logAvg        the typical brightness (geometric mean luminance of the pixels that are not black, 1% to 99%)
 *   lumHist       { lo, binsPerStop, bins: Float64Array, total }: log2 luminance histogram (for Equalize histogram)
 *   maxLum        the brightest luminance (Equalize histogram makes it white)
 */
export function hdrStats(hdr) {
  const d = hdr.data, n = hdr.width * hdr.height;
  let max = -Infinity, min = Infinity, over1 = 0, negative = 0, nonFinite = 0, visible = 0, maxLum = 0;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const a = d[o + 3];
    if (!(a > 0)) continue;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    if (r - r !== 0 || g - g !== 0 || b - b !== 0) { nonFinite++; continue; } // NaN or infinity
    visible++;
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b), mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    if (mx > max) max = mx;
    if (mn < min) min = mn;
    if (mx > OVER) over1++;
    if (mn < UNDER) negative++;
    const yl = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (yl > maxLum) maxLum = yl;
  }
  visible += nonFinite;
  if (max === -Infinity) { max = 0; min = 0; }
  // a sample of at most SAMPLES pixels for the brightness distribution
  const step = Math.max(1, Math.floor(n / SAMPLES)), tops = new Float32Array(Math.ceil(n / step)), lum = new Float64Array(NB);
  let k = 0, total = 0;
  for (let i = 0; i < n; i += step) {
    const o = i * 4, a = d[o + 3];
    if (!(a > 0)) continue;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    if (r - r !== 0 || g - g !== 0 || b - b !== 0) continue;
    const w = a < 1 ? a : 1, mx = r > g ? (r > b ? r : b) : (g > b ? g : b), y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    tops[k++] = mx;
    if (y > 0) { lum[bin(y)] += w; total += w; }
  }
  const sorted = tops.subarray(0, k).sort();
  const p995 = k ? Math.max(0, sorted[Math.min(k - 1, Math.floor(0.995 * (k - 1) + 0.5))]) : 0;
  let logAvg = 0;
  if (total > 0) { // geometric mean of the bins between 1% and 99% of the weight
    let cum = 0, s = 0, w = 0;
    for (let b = 0; b < NB; b++) {
      const h = lum[b]; if (!h) continue;
      const lo = Math.max(cum, total * 0.01), hi = Math.min(cum + h, total * 0.99);
      if (hi > lo) { s += (hi - lo) * (LO + (b + 0.5) / BPS); w += hi - lo; }
      cum += h;
    }
    logAvg = w > 0 ? 2 ** (s / w) : 0;
  }
  return { max, min, over1, negative, nonFinite, visible, p995, logAvg, maxLum, lumHist: { lo: LO, binsPerStop: BPS, bins: lum, total } };
}

/**
 * An exposure (EV) that makes a very dark or very bright picture look normal: the brightest 0.5% may go above white,
 * the typical brightness is lifted to at least 0.05 when that keeps the bright parts within 2 stops of white.
 * An ordinary picture gets about 0.
 */
export function autoExposure(hdr, stats = hdrStats(hdr)) {
  if (!(stats.p995 > 0)) return 0;
  const white = -Math.log2(stats.p995), key = stats.logAvg > 0 ? Math.log2(0.05 / stats.logAvg) : white;
  const ev = Math.min(white + 2, Math.max(white, key));
  return Math.max(-20, Math.min(20, Math.round(ev * 20) / 20)) || 0;
}

/* ---------- curves (linear light in, linear display light out) ---------- */
export const KNEE = 0.5; // highlight compression leaves everything below this alone
// Highlight compression on the largest channel m (exposure applied), white = the brightest value: m up to KNEE stays,
// above it an extended Reinhard curve that starts with slope 1 and reaches exactly 1 at white (never above).
export function compress(m, white) {
  if (!(m > KNEE) || !(white > 1)) return m < 1 ? m : 1;
  const T = (white - KNEE) / (1 - KNEE), t = Math.min(T, (m - KNEE) / (1 - KNEE));
  const s = t * (1 + t / (T * T)) / (1 + t);
  return KNEE + (1 - KNEE) * (s < 1 ? s : 1);
}
// ACES fit by Stephen Hill (BakingLab, MIT licence): sRGB -> ACES AP1 with the RRT saturation, the RRT + ODT curve, back.
const ACES_IN = [0.59719, 0.35458, 0.04823, 0.07600, 0.90834, 0.01566, 0.02840, 0.13383, 0.83777];
const ACES_OUT = [1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602];
export const FILMIC_GAIN = 1.45; // mid grey (0.18) stays mid grey at exposure 0
const rrtOdt = v => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
export function filmic(r, g, b, out = [0, 0, 0]) {
  const R = rrtOdt(ACES_IN[0] * r + ACES_IN[1] * g + ACES_IN[2] * b), G = rrtOdt(ACES_IN[3] * r + ACES_IN[4] * g + ACES_IN[5] * b), B = rrtOdt(ACES_IN[6] * r + ACES_IN[7] * g + ACES_IN[8] * b);
  out[0] = ACES_OUT[0] * R + ACES_OUT[1] * G + ACES_OUT[2] * B; out[1] = ACES_OUT[3] * R + ACES_OUT[4] * G + ACES_OUT[5] * B; out[2] = ACES_OUT[6] * R + ACES_OUT[7] * G + ACES_OUT[8] * B;
  return out;
}
// Equalize histogram (Ward, Rushmeier, Piatko 1997, simplified): log luminance is mapped through the cumulative histogram
// onto 8 stops of display range; each bin's count is capped so contrast is never stronger than in the original. When the
// picture spans no more than the display range, the brightest part becomes white and the rest follows linearly.
// maxLum (the brightest luminance) becomes exactly white: the whole curve moves up by the same number of display stops,
// so it stays smooth and no contrast grows; without maxLum the top of the highest bin becomes white.
export const DISPLAY_STOPS = 8;
const cdfAt = (curve, l) => {
  const nb = curve.cdf.length - 1;
  let t = (l - curve.lo) * curve.bps; t = t < 0 ? 0 : t > nb - 1e-9 ? nb - 1e-9 : t;
  const i = t | 0;
  return curve.cdf[i] + (t - i) * (curve.cdf[i + 1] - curve.cdf[i]);
};
export function equalizeCurve(lumHist, maxLum = 0) {
  const { lo, binsPerStop: bps, bins } = lumHist, nb = bins.length, h = Float64Array.from(bins);
  let i0 = 0, i1 = nb - 1;
  while (i0 < nb && !h[i0]) i0++;
  while (i1 > i0 && !h[i1]) i1--;
  if (i0 >= nb) return { linear: true, top: 0 };
  const top = maxLum > 0 ? Math.log2(maxLum) : lo + (i1 + 1) / bps, D = DISPLAY_STOPS;
  if ((i1 - i0 + 1) / bps <= D) return { linear: true, top };
  for (let it = 0; it < 64; it++) {
    let T = 0; for (let b = i0; b <= i1; b++) T += h[b];
    const ceiling = T / bps / D;
    let trimmed = 0; for (let b = i0; b <= i1; b++) if (h[b] > ceiling) { trimmed += h[b] - ceiling; h[b] = ceiling; }
    if (trimmed <= 0.025 * T) break;
  }
  const cdf = new Float64Array(nb + 1);
  for (let b = 0; b < nb; b++) cdf[b + 1] = cdf[b] + h[b];
  const T = cdf[nb];
  if (!(T > 0)) return { linear: true, top };
  for (let b = 0; b <= nb; b++) cdf[b] /= T;
  const curve = { linear: false, lo, bps, cdf, top, lift: 0 };
  curve.lift = 1 - cdfAt(curve, top);
  return curve;
}
// display luminance (0..1) of scene luminance y > 0 through an equalize curve
export function equalizeLum(curve, y) {
  const l = Math.log2(y);
  const v = curve.linear ? 2 ** (l - curve.top) : 2 ** (DISPLAY_STOPS * (cdfAt(curve, l) + curve.lift - 1));
  return v < 1 ? v : 1;
}

/* ---------- tone mapping ---------- */
function plan(hdr, opts) {
  const method = METHODS.some(m => m[0] === opts.method) ? opts.method : 'exposure-gamma';
  const p = { method, k: 2 ** (+opts.exposure || 0), invG: 1 / (opts.gamma > 0 ? +opts.gamma : 1), dither: opts.dither !== false, E: encTable() };
  if (method === 'highlight-compression') p.white = (opts.stats || hdrStats(hdr)).max * p.k;
  if (method === 'equalize') { const st = opts.stats || hdrStats(hdr); p.curve = equalizeCurve(st.lumHist, st.maxLum); p.k = 1; }
  if (method === 'filmic') p.k *= FILMIC_GAIN;
  return p;
}
// rows y0..y1-1 of hdr into out (RGBA bytes)
function mapRows(hdr, p, out, y0, y1) {
  const W = hdr.width, d = hdr.data, E = p.E, k = p.k, invG = p.invG, gam = invG !== 1, dither = p.dither, method = p.method;
  const lin = [0, 0, 0], tmp = [0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      let r = d[o] * k, g = d[o + 1] * k, b = d[o + 2] * k;
      if (method === 'highlight-compression') {
        const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
        if (m > KNEE) { const s = compress(m, p.white) / m; r *= s; g *= s; b *= s; }
      } else if (method === 'equalize') {
        const yl = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (yl > 0 && yl - yl === 0) { const s = equalizeLum(p.curve, yl) / yl; r *= s; g *= s; b *= s; } else r = g = b = 0;
      } else if (method === 'filmic') {
        filmic(r > 0 ? r : 0, g > 0 ? g : 0, b > 0 ? b : 0, tmp); r = tmp[0]; g = tmp[1]; b = tmp[2];
      }
      lin[0] = r; lin[1] = g; lin[2] = b;
      for (let c = 0; c < 3; c++) {
        const v = lin[c];
        if (!(v > 0)) { out[o + c] = 0; continue; }
        if (v >= 1) { out[o + c] = 255; continue; }
        const t = v * N, i = t | 0;
        let s = E[i] + (t - i) * (E[i + 1] - E[i]);
        if (gam) s = 255 * Math.pow(s / 255, invG);
        if (!dither) { out[o + c] = Math.round(s); continue; }
        const q = Math.floor(s + DEAD + (1 - 2 * DEAD) * noise(x, y, c));
        out[o + c] = q < 0 ? 0 : q > 255 ? 255 : q;
      }
      const a = d[o + 3];
      out[o + 3] = a > 0 ? (a < 1 ? Math.round(a * 255) : 255) : 0;
    }
  }
}

/** The float picture as 8-bit sRGB RGBA (see the top of this file for opts). */
export function toneMap(hdr, opts = {}) {
  const out = new Uint8ClampedArray(hdr.width * hdr.height * 4);
  mapRows(hdr, plan(hdr, opts), out, 0, hdr.height);
  return out;
}
/** toneMap in bands of rows, yielding to the page in between: { signal, onProgress } (Cancel throws an AbortError). */
export async function toneMapAsync(hdr, opts = {}, { signal = null, onProgress = null } = {}) {
  const out = new Uint8ClampedArray(hdr.width * hdr.height * 4), p = plan(hdr, opts), band = Math.max(1, Math.floor(4e5 / Math.max(1, hdr.width)));
  for (let y = 0; y < hdr.height; y += band) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    mapRows(hdr, p, out, y, Math.min(hdr.height, y + band));
    onProgress?.(Math.min(1, (y + band) / hdr.height));
    await new Promise(r => setTimeout(r, 0));
  }
  return out;
}

/** A smaller copy of a float picture (area average of premultiplied light) that fits in maxW x maxH; the same when it fits. */
export function shrinkHdr(hdr, maxW, maxH) {
  const W = hdr.width, H = hdr.height, k = Math.min(1, maxW / W, maxH / H);
  if (k >= 1) return hdr;
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)), src = hdr.data;
  const fx = W / w, fy = H / h, row = new Float64Array(w * 4), acc = new Float64Array(w * 4), out = new Float32Array(w * h * 4);
  // columns of the target covered by each source column: weights of [x, x+1) over [X*fx, (X+1)*fx)
  const spans = [];
  for (let X = 0; X < w; X++) { const a = X * fx, b = a + fx, list = []; for (let x = Math.floor(a); x < Math.min(W, Math.ceil(b)); x++) list.push(x, Math.min(b, x + 1) - Math.max(a, x)); spans.push(list); }
  for (let Y = 0; Y < h; Y++) {
    acc.fill(0);
    const a = Y * fy, b = a + fy;
    for (let y = Math.floor(a); y < Math.min(H, Math.ceil(b)); y++) {
      const wy = Math.min(b, y + 1) - Math.max(a, y);
      row.fill(0);
      for (let X = 0; X < w; X++) {
        const s = spans[X];
        for (let j = 0; j < s.length; j += 2) {
          const o = (y * W + s[j]) * 4, wx = s[j + 1];
          let A = src[o + 3]; A = A > 0 ? (A < 1 ? A : 1) : 0;
          const r = src[o], g = src[o + 1], bb = src[o + 2];
          if (A) { row[X * 4] += wx * A * (r - r === 0 ? r : 0); row[X * 4 + 1] += wx * A * (g - g === 0 ? g : 0); row[X * 4 + 2] += wx * A * (bb - bb === 0 ? bb : 0); row[X * 4 + 3] += wx * A; }
        }
      }
      for (let j = 0; j < w * 4; j++) acc[j] += wy * row[j];
    }
    const area = fx * fy;
    for (let X = 0; X < w; X++) {
      const o = (Y * w + X) * 4, A = acc[X * 4 + 3];
      if (A > 0) { out[o] = acc[X * 4] / A; out[o + 1] = acc[X * 4 + 1] / A; out[o + 2] = acc[X * 4 + 2] / A; }
      out[o + 3] = Math.min(1, A / area);
    }
  }
  return { width: w, height: h, data: out };
}

/* ---------- the HDR toning window ---------- */
const fmt = v => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : +v.toPrecision(3)).toString();
function describe(stats) {
  const bits = [];
  if (stats.over1 > 0) {
    const share = stats.over1 / Math.max(1, stats.visible) * 100;
    bits.push(`The brightest part is ${fmt(stats.max)} times as bright as white (${share < 0.1 ? 'less than 0.1' : fmt(share)}% of the picture is brighter than white).`);
  }
  if (stats.negative > 0) bits.push('Some colours lie outside the normal range and show as black.');
  return bits.join(' ');
}

/**
 * The HDR toning window: choose how a float picture becomes 8-bit, with a live preview inside the window (nothing
 * changes before the window's button is pressed). Resolves with { width, height, data } (8-bit RGBA) or null when
 * cancelled. A picture with nothing above white and nothing below black is converted at once with the defaults (no
 * window). fileName: the file being opened (shown in the window; the button then says Open); okLabel: the button's name.
 */
export async function toneMapDialog(paint, hdr, { title = 'HDR toning', fileName = '', okLabel = fileName ? 'Open' : 'OK' } = {}) {
  const stats = hdrStats(hdr), big = hdr.width * hdr.height > 2e6;
  const run = async opts => {
    if (!big) return { width: hdr.width, height: hdr.height, data: toneMap(hdr, { ...opts, stats }) };
    const data = await paint.job('Converting to 8 bits per channel…', ({ signal, progress }) => toneMapAsync(hdr, { ...opts, stats }, { signal, onProgress: progress }));
    return { width: hdr.width, height: hdr.height, data };
  };
  if (stats.over1 === 0 && stats.negative === 0) return run({});
  const ui = paint.ui, h = ui.h, auto = autoExposure(hdr, stats);
  const saved = paint.settings.get('hdrMethod', 'exposure-gamma');
  const values = { method: METHODS.some(m => m[0] === saved) ? saved : 'exposure-gamma', exposure: Math.abs(auto) >= 2 ? auto : 0, gamma: 1 };
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const small = shrinkHdr(hdr, Math.round(440 * dpr), Math.round(280 * dpr));
  const canvas = h('canvas', { class: 'pt-hdr-preview', width: small.width, height: small.height, 'aria-label': 'Preview' });
  canvas.style.cssText = `display:block;width:${Math.round(small.width / dpr)}px;max-width:100%;height:auto;margin:0 auto 8px;border:1px solid #c3cad8;` +
    'background-color:#fff;background-image:linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%),linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%);background-size:12px 12px;background-position:0 0,6px 6px';
  let queued = false;
  const draw = () => {
    queued = false;
    const ctx = canvas.getContext?.('2d'); if (!ctx) return;
    const px = toneMap(small, { ...values, stats });
    ctx.putImageData(new ImageData(px, small.width, small.height), 0, 0);
  };
  const redraw = () => { if (queued) return; queued = true; (globalThis.requestAnimationFrame || setTimeout)(draw); };
  const hint = h('p', { class: 'pt-hint', textContent: HINTS[values.method] });
  const expo = ui.numberField({ label: 'Exposure', min: -20, max: 20, step: 0.05, value: values.exposure, unit: 'EV', onInput: v => { values.exposure = v; redraw(); } });
  const gamma = ui.numberField({ label: 'Gamma', min: 0.1, max: 5, step: 0.01, value: values.gamma, onInput: v => { values.gamma = v > 0 ? v : 1; redraw(); } });
  const method = h('select', { 'aria-label': 'Method' }, METHODS.map(([v, n]) => h('option', { value: v, textContent: n })));
  method.value = values.method;
  const syncMethod = () => {
    const eq = values.method === 'equalize';
    for (const el of expo.querySelectorAll?.('input') || []) el.disabled = eq;
    autoBtn.disabled = eq;
    hint.textContent = HINTS[values.method];
  };
  method.addEventListener('change', () => { values.method = method.value; syncMethod(); redraw(); });
  const autoBtn = h('button', { type: 'button', class: 'pt-mini', textContent: 'Auto', title: 'Pick an exposure that suits this picture' });
  autoBtn.addEventListener('click', () => { values.exposure = auto; expo.set(auto); redraw(); });
  const info = describe(stats);
  const body = h('div', { class: 'pt-hdr' },
    canvas,
    h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Method' }), method),
    expo, gamma,
    h('div', { class: 'pt-field' }, autoBtn, h('span', { class: 'pt-hint', textContent: fileName ? `${fileName}: 32-bit picture` : '32-bit picture' })),
    hint,
    info ? h('p', { class: 'pt-hint', textContent: info }) : null);
  syncMethod();
  const dlg = paint.dialog(title, { body, buttons: [[okLabel, 'ok', { primary: true }], ['Cancel', 'cancel']], onOpen: () => draw() });
  const r = await dlg.result;
  if (r !== 'ok') return null;
  paint.settings.set('hdrMethod', values.method);
  return run({ method: values.method, exposure: values.exposure, gamma: values.gamma });
}
