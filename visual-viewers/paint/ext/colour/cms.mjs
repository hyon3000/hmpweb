// Colour management for Paint (ICC profiles): Little CMS 2 (MIT) in WebAssembly (visual-viewers/vendor/lcms2), loaded on
// first use, with icc.mjs's plain JavaScript matrix/TRC converter when WebAssembly can't load. Paint edits in sRGB:
//   toSrgb8(...)    pixels of a file (RGB / gray / CMYK / Lab, 8 / 16-bit, with their profile) -> sRGB RGBA 8-bit
//   fromSrgb8(...)  sRGB RGBA 8-bit -> pixels for a file in another profile (the original one, CMYK, gray), 8 or 16-bit
//   proofer(...)    soft proof: how sRGB colours come out through a CMYK profile (or Lab), for View > Proof colours
//   defaultCmyk()   the CMYK profile used when none is given: Coated FOGRA39 (colord's FOGRA39L_coated.icc, CC0)
import { loadLcms2 } from '../../../vendor/lcms2/lcms2.mjs?v=a27eab7c';
import { parseIcc, isSrgb, isSrgbGray, shaperToSrgb, colorants, inv3, SRGB, D50, srgbDecode, srgbEncode } from './icc.mjs?v=90be4d52';
import { toRgba8 } from './depth.mjs?v=4914c719';

export const INTENTS = [['perceptual', 'Perceptual', 0], ['relative', 'Relative colorimetric', 1], ['saturation', 'Saturation', 2], ['absolute', 'Absolute colorimetric', 3]];
export const intentCode = name => (INTENTS.find(i => i[0] === name) || INTENTS[1])[2];
const BPC = 0x2000, SOFTPROOF = 0x4000, GAMUT = 0x1000, COPY_ALPHA = 0x04000000;
const CHANNELS = { gray: 1, rgb: 3, cmyk: 4, lab: 3 }, PT = { gray: 3, rgb: 4, cmyk: 6, lab: 10 };
// Little CMS pixel format codes (lcms2.h TYPE_* bit fields)
export function pixelFormat(space, { bits = 8, alpha = false, inverted = false } = {}) {
  const bytes = bits === 32 ? 4 : bits === 16 ? 2 : 1;
  return (bits === 32 ? 1 << 22 : 0) | (PT[space] << 16) | (inverted ? 1 << 13 : 0) | ((alpha ? 1 : 0) << 7) | (CHANNELS[space] << 3) | bytes;
}

/* ---------- the engine ---------- */
let pending = null;
// The Little CMS engine, or null when it can't load here (then the JavaScript converter is used)
export function engine() { return pending ||= loadLcms2().then(l => new Engine(l)).catch(() => null); }

class Engine {
  constructor(l) { this.l = l; this.x = l.x; }
  open(bytes) {
    const x = this.x, b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), p = x.hmp_malloc(b.length);
    if (!p) return 0;
    this.l.u8().set(b, p);
    const h = x.hmp_open(p, b.length);
    x.hmp_free(p); // Little CMS keeps its own copy
    return h;
  }
  srgb() { return this.x.hmp_srgb(); }
  lab() { return this.x.hmp_lab(); }
  graySrgb() { return this.x.hmp_gray_srgb(); }
  close(h) { if (h) this.x.hmp_close(h); }
  space(h) { const v = this.x.hmp_space(h) >>> 0; return String.fromCharCode(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255).trim(); }
  transform(inP, inFmt, outP, outFmt, intent = 1, flags = BPC) { return this.x.hmp_transform(inP, inFmt, outP, outFmt, intent, flags); }
  proof(inP, inFmt, outP, outFmt, proofP, intent, proofIntent, flags) { return this.x.hmp_proof(inP, inFmt, outP, outFmt, proofP, intent, proofIntent, flags); }
  free(t) { if (t) this.x.hmp_free_transform(t); }
  // Runs transform t over n pixels: src bytes (inBpp per pixel) -> new Uint8Array (outBpp per pixel), in slices; between
  // slices it lets the page breathe (progress, Cancel). runSync does the same without pauses (small pictures, the proof).
  async run(t, src, n, inBpp, outBpp, { signal, progress, slice = 1 << 18 } = {}) {
    const out = new Uint8Array(n * outBpp);
    for (let i = 0; i < n; i += slice) {
      const m = Math.min(slice, n - i);
      this.runSync(t, src.subarray(i * inBpp, (i + m) * inBpp), m, inBpp, outBpp, out.subarray(i * outBpp, (i + m) * outBpp));
      if (i + m < n) { progress?.((i + m) / n); await new Promise(r => setTimeout(r, 0)); if (signal?.aborted) throw abort(); }
    }
    return out;
  }
  runSync(t, src, n, inBpp, outBpp, out = new Uint8Array(n * outBpp)) {
    const x = this.x, k = Math.min(n, 1 << 16), a = x.hmp_malloc(k * inBpp), b = x.hmp_malloc(k * outBpp);
    if (!a || !b) { x.hmp_free(a); x.hmp_free(b); throw new Error('Not enough memory for the colour conversion.'); }
    try {
      for (let i = 0; i < n; i += k) {
        const m = Math.min(k, n - i);
        this.l.u8().set(src.subarray(i * inBpp, (i + m) * inBpp), a);
        x.hmp_run(t, a, b, m);
        out.set(this.l.u8().subarray(b, b + m * outBpp), i * outBpp);
      }
    } finally { x.hmp_free(a); x.hmp_free(b); }
    return out;
  }
  bytes(h) { const x = this.x, n = x.hmp_save(h, 0, 0); if (n <= 0) return null; const p = x.hmp_malloc(n); x.hmp_save(h, p, n); const out = this.l.u8().slice(p, p + n); x.hmp_free(p); return out; }
}
const abort = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });
const asBytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

let cmykBytes = null;
// Coated FOGRA39 (ISO 12647-2:2004): Photoshop's usual CMYK in Europe; colord's profile, CC0 (visual-viewers/vendor/icc)
export function defaultCmyk({ load } = {}) {
  return cmykBytes ||= (async () => {
    const url = new URL('../../../vendor/icc/FOGRA39L_coated.icc?v=0', import.meta.url);
    if (load) return new Uint8Array(await load(url));
    if (url.protocol === 'file:' && globalThis.process?.getBuiltinModule) return new Uint8Array(globalThis.process.getBuiltinModule('fs').readFileSync(new URL(url.href.split('?')[0])));
    const r = await fetch(url); if (!r.ok) throw new Error('The CMYK profile is missing.');
    return new Uint8Array(await r.arrayBuffer());
  })().catch(e => { cmykBytes = null; throw e; });
}
export const DEFAULT_CMYK_NAME = 'Coated FOGRA39';

/* ---------- file pixels -> sRGB ---------- */
// samples: interleaved Uint8Array / Uint16Array (bits 8 / 16) of width x height pixels in space 'rgb' | 'gray' | 'cmyk' |
// 'lab' (Lab as ICC stores it: L 0..max = 0..100, a / b with max / 2 for 0), alpha last when alpha is true, CMYK inverted
// when inverted (0 = full ink, as Photoshop and Adobe JPEGs store it). icc: the file's profile bytes or null.
// -> { data: Uint8ClampedArray RGBA (16-bit dithered to 8), by: 'lcms' | 'js' | 'none' | 'srgb', note: '' or a sentence,
//      rgba16 (keep16 and 16-bit samples: the sRGB colours at 16 bits, RGBA; data is exactly toRgba8 of it) }
export async function toSrgb8({ samples, width, height, space = 'rgb', bits = 8, alpha = false, inverted = false, icc = null, intent = 'relative', bpc = true, dither = true, keep16 = false, signal, progress }) {
  const n = width * height, stride = CHANNELS[space] + (alpha ? 1 : 0), deep = bits > 8;
  let p = icc ? parseIcc(icc) : null, note = '';
  if (icc && !p) note = "The picture's colour profile is damaged, so its colours are shown as they are.";
  if (p && p.space.toLowerCase() !== (space === 'lab' ? 'lab' : space)) { note = "The picture's colour profile does not fit its colours, so they are shown as they are."; p = null; }
  const finish = (rgba16, by) => ({ data: toRgba8(rgba16, width, height, { channels: 4, scale: 65535, dither }), by, note, ...(keep16 && deep ? { rgba16 } : {}) });
  // nothing to convert: sRGB (or no profile) RGB, sRGB-curve gray
  const gray = space === 'gray';
  if ((space === 'rgb' && (!p || isSrgb(p))) || (gray && (!p || isSrgbGray(p)))) {
    if (deep) return finish(expand16(samples, n, stride, alpha, gray), 'srgb');
    return { data: plain(samples, n, stride, alpha, gray), by: 'srgb', note };
  }
  const e = await engine();
  if (e) {
    let inP = 0;
    if (p) inP = e.open(icc);
    else if (space === 'cmyk') { try { inP = e.open(await defaultCmyk()); } catch { inP = 0; } }
    else if (space === 'lab') inP = e.lab();
    const outP = e.srgb();
    const t = inP ? e.transform(inP, pixelFormat(space, { bits, alpha, inverted }), outP, pixelFormat('rgb', { bits: deep ? 16 : 8 }), intentCode(intent), bpc ? BPC : 0) : 0;
    e.close(inP); e.close(outP);
    if (t) {
      try {
        const out = await e.run(t, asBytes(samples), n, stride * (bits / 8), deep ? 6 : 3, { signal, progress });
        if (!deep) return { data: assemble8(out, samples, n, stride, alpha), by: 'lcms', note };
        return finish(assemble16(out, samples, n, stride, alpha), 'lcms');
      } finally { e.free(t); }
    }
  }
  if (p?.matrixShaper) return finish(shaperToSrgb(p)(samples, n, { bits, stride, alpha: alpha ? stride - 1 : -1 }), 'js');
  // no way to convert here: a simple formula, and a note
  return { data: naive(samples, n, space, stride, alpha, bits, inverted), by: 'none', note: note || "This picture's colours could not be converted exactly here, so they may look a little different." };
}
// sRGB (or untagged) 8-bit samples to RGBA 8-bit
function plain(src, n, stride, alpha, gray) {
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, s = 0, o = 0; i < n; i++, s += stride, o += 4) {
    if (gray) out[o] = out[o + 1] = out[o + 2] = src[s]; else { out[o] = src[s]; out[o + 1] = src[s + 1]; out[o + 2] = src[s + 2]; }
    out[o + 3] = alpha ? src[s + stride - 1] : 255;
  }
  return out;
}
// 16-bit gray / RGB samples (alpha last) to RGBA 16-bit
function expand16(src, n, stride, alpha, gray) {
  const out = new Uint16Array(n * 4);
  for (let i = 0, s = 0, o = 0; i < n; i++, s += stride, o += 4) {
    if (gray) out[o] = out[o + 1] = out[o + 2] = src[s]; else { out[o] = src[s]; out[o + 1] = src[s + 1]; out[o + 2] = src[s + 2]; }
    out[o + 3] = alpha ? src[s + stride - 1] : 65535;
  }
  return out;
}
// lcms output (RGB 8-bit) + the source's 8-bit alpha -> RGBA 8-bit
function assemble8(out, src, n, stride, alpha) {
  const rgba = new Uint8ClampedArray(n * 4);
  for (let i = 0, o = 0, s = 0; i < n; i++, o += 4, s += stride) { rgba[o] = out[i * 3]; rgba[o + 1] = out[i * 3 + 1]; rgba[o + 2] = out[i * 3 + 2]; rgba[o + 3] = alpha ? src[s + stride - 1] : 255; }
  return rgba;
}
// lcms output (RGB 16-bit) + the source's 16-bit alpha -> RGBA 16-bit
function assemble16(out, src, n, stride, alpha) {
  const rgb = new Uint16Array(out.buffer, out.byteOffset, n * 3), rgba16 = new Uint16Array(n * 4);
  for (let i = 0, o = 0, s = 0; i < n; i++, o += 4, s += stride) { rgba16[o] = rgb[i * 3]; rgba16[o + 1] = rgb[i * 3 + 1]; rgba16[o + 2] = rgb[i * 3 + 2]; rgba16[o + 3] = alpha ? src[s + stride - 1] : 65535; }
  return rgba16;
}
// the textbook formulas, for when no profile can be applied (CMYK without Little CMS, Lab without it)
function naive(src, n, space, stride, alpha, bits, inverted) {
  const out = new Uint8ClampedArray(n * 4), max = bits === 16 ? 65535 : 255;
  for (let i = 0, s = 0, o = 0; i < n; i++, s += stride, o += 4) {
    if (space === 'cmyk') {
      const v = j => (inverted ? max - src[s + j] : src[s + j]) / max, k = 1 - v(3);
      out[o] = 255 * (1 - v(0)) * k; out[o + 1] = 255 * (1 - v(1)) * k; out[o + 2] = 255 * (1 - v(2)) * k;
    } else if (space === 'lab') { const L = src[s] / max * 255; out[o] = out[o + 1] = out[o + 2] = L; }
    else { for (let j = 0; j < 3; j++) out[o + j] = src[s + Math.min(j, stride - 1)] * 255 / max; }
    out[o + 3] = alpha ? src[s + stride - 1] * 255 / max : 255;
  }
  return out;
}

/* ---------- sRGB -> file pixels ---------- */
// rgba: sRGB RGBA of width x height, 8-bit (Uint8ClampedArray / Uint8Array) or 16-bit (Uint16Array). to: { space 'rgb' |
// 'gray' | 'cmyk', icc (bytes; null: sRGB for rgb, the sRGB-curve gray for gray, Coated FOGRA39 for cmyk), bits 8 | 16,
// alpha (keep it as the last channel), inverted (CMYK), intent, bpc }
// -> { samples (Uint8Array / Uint16Array interleaved), channels, icc (the profile the samples are in), by }
// Throws a friendly error when the profile can't be used here (the caller then saves sRGB instead).
export async function fromSrgb8(rgba, width, height, { space = 'rgb', icc = null, bits = 8, alpha = false, inverted = false, intent = 'relative', bpc = true, signal, progress } = {}) {
  const n = width * height, ch = CHANNELS[space], stride = ch + (alpha ? 1 : 0), in16 = rgba instanceof Uint16Array;
  const e = await engine();
  if (!e) throw friendlyError('Colour profiles need a newer browser here, so the picture is saved in sRGB.');
  let profile = icc;
  if (!profile && space === 'cmyk') profile = await defaultCmyk();
  const inP = e.srgb(), outP = profile ? e.open(profile) : space === 'gray' ? e.graySrgb() : e.srgb();
  if (!outP) { e.close(inP); throw friendlyError('This colour profile could not be read, so the picture is saved in sRGB.'); }
  if (e.space(outP).toLowerCase() !== space) { e.close(inP); e.close(outP); throw friendlyError('This colour profile is not a ' + (space === 'cmyk' ? 'CMYK' : space === 'gray' ? 'gray' : 'RGB') + ' profile.'); }
  const t = e.transform(inP, pixelFormat('rgb', { bits: in16 ? 16 : 8, alpha: true }), outP, pixelFormat(space, { bits, inverted }), intentCode(intent), bpc ? BPC : 0);
  if (!profile) profile = e.bytes(outP);
  e.close(inP); e.close(outP);
  if (!t) throw friendlyError('This colour profile cannot be used for saving, so the picture is saved in sRGB.');
  let out;
  try { out = await e.run(t, asBytes(rgba), n, in16 ? 8 : 4, ch * (bits / 8), { signal, progress }); } finally { e.free(t); }
  const colour = bits === 16 ? new Uint16Array(out.buffer, out.byteOffset, n * ch) : out;
  if (!alpha) return { samples: colour, channels: ch, icc: profile, by: 'lcms' };
  const samples = bits === 16 ? new Uint16Array(n * stride) : new Uint8Array(n * stride);
  const a = bits === 16 ? (in16 ? v => v : v => v * 257) : (in16 ? v => Math.round(v / 257) : v => v);
  for (let i = 0, s = 0, o = 0; i < n; i++, s += ch, o += stride) { for (let j = 0; j < ch; j++) samples[o + j] = colour[s + j]; samples[o + ch] = a(rgba[i * 4 + 3]); }
  return { samples, channels: stride, icc: profile, by: 'lcms' };
}
const friendlyError = m => Object.assign(new Error(m), { friendly: true });

/* ---------- soft proof ---------- */
// A soft proof through a CMYK profile (icc bytes; null = Coated FOGRA39) or through 8-bit Lab (lab: true): resolves to
// { apply(rgba Uint8ClampedArray, n) (in place, synchronous), free() } or null when Little CMS can't load.
// gamut: colours the profile can't print turn grey (Photoshop's View > Gamut warning).
export async function proofer({ icc = null, lab = false, intent = 'relative', bpc = true, gamut = false } = {}) {
  if (lab) return { apply: labRoundTrip, free() {} };
  const e = await engine();
  if (!e) return null;
  let profile;
  try { profile = icc || await defaultCmyk(); } catch { return null; }
  const s1 = e.srgb(), s2 = e.srgb(), pr = e.open(profile);
  const done = () => { e.close(s1); e.close(s2); e.close(pr); };
  if (!pr) { done(); return null; }
  if (gamut) e.x.hmp_alarm(32896, 32896, 32896); // 50% grey
  const t = e.proof(s1, pixelFormat('rgb', { alpha: true }), s2, pixelFormat('rgb', { alpha: true }), pr, 1, intentCode(intent), SOFTPROOF | COPY_ALPHA | (bpc ? BPC : 0) | (gamut ? GAMUT : 0));
  done();
  if (!t) return null;
  return { apply(rgba, n) { e.runSync(t, asBytes(rgba), n, 4, 4, asBytes(rgba)); }, free() { e.free(t); } };
}

/* ---------- Lab ---------- */
// sRGB 8-bit <-> CIE Lab (D50, as ICC profiles and Photoshop use it), exact maths (no lookup tables)
const M50 = colorants(SRGB), M50i = inv3(M50), DECODE = Float64Array.from({ length: 256 }, (_, v) => srgbDecode(v / 255));
const fLab = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116, fInv = t => t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27);
export function srgbToLab(r, g, b) {
  const R = DECODE[r], G = DECODE[g], B = DECODE[b];
  const fx = fLab((M50[0][0] * R + M50[0][1] * G + M50[0][2] * B) / D50[0]), fy = fLab(M50[1][0] * R + M50[1][1] * G + M50[1][2] * B), fz = fLab((M50[2][0] * R + M50[2][1] * G + M50[2][2] * B) / D50[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
export function labToSrgb(L, a, b) {
  const fy = (L + 16) / 116, X = fInv(fy + a / 500) * D50[0], Y = fInv(fy), Z = fInv(fy - b / 200) * D50[2];
  const enc = v => Math.round(255 * srgbEncode(v < 0 ? 0 : v > 1 ? 1 : v));
  return [enc(M50i[0][0] * X + M50i[0][1] * Y + M50i[0][2] * Z), enc(M50i[1][0] * X + M50i[1][1] * Y + M50i[1][2] * Z), enc(M50i[2][0] * X + M50i[2][1] * Y + M50i[2][2] * Z)];
}
// 8-bit Lab as files store it: L 0..255 for 0..100, a / b + 128
export const encodeLab8 = ([L, a, b]) => [Math.round(Math.min(255, Math.max(0, L * 2.55))), Math.round(Math.min(255, Math.max(0, a + 128))), Math.round(Math.min(255, Math.max(0, b + 128)))];
// What saving as an 8-bit Lab picture does to colours: sRGB -> Lab 8-bit -> sRGB (in place)
function labRoundTrip(rgba, n) {
  const memo = new Map();
  for (let i = 0; i < n * 4; i += 4) {
    const key = rgba[i] << 16 | rgba[i + 1] << 8 | rgba[i + 2];
    let c = memo.get(key);
    if (!c) { const [L, a, b] = encodeLab8(srgbToLab(rgba[i], rgba[i + 1], rgba[i + 2])); c = labToSrgb(L / 2.55, a - 128, b - 128); if (memo.size < 65536) memo.set(key, c); }
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2];
  }
}
