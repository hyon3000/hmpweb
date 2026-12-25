// Paint: the colours of the file it opened, as the file has them. Paint edits 8-bit sRGB; a 16-bit file, or one with its
// own colour profile, keeps its original samples with the document so that Save can write them back exactly wherever the
// picture still shows what it showed when it was opened (16-bit PNG / TIFF, or the original profile in any type), instead
// of colours that went through 8-bit sRGB (which rounds them, and cuts colours sRGB can't show, such as Adobe RGB's
// deepest greens). Pixels that were changed are written from Paint's colours.
// "Unchanged" is found by making the opening picture again from the kept samples (the same conversion and dithering,
// colour/cms.mjs toSrgb8) and comparing it with the picture being saved, so nothing but the file's own samples is kept.
// A picture whose size changed keeps nothing (its pixels moved). Pure module (no DOM).
import { toSrgb8 } from '../colour/cms.mjs?v=d1c07f41';

const store = new WeakMap(); // doc -> { w, h, samples, space: 'rgb' | 'gray' | 'cmyk' | 'lab', bits, alpha, icc }
const COLOURS = { gray: 1, rgb: 3, cmyk: 4, lab: 3 };
/** The most memory the original samples of one picture may take (a bigger picture keeps only Paint's colours). */
export const DEEP_LIMIT = 256 * 1048576;

/** Keeps the original samples of an opened document: { w, h, samples, space, bits, alpha, icc }. False when too big. */
export function keepOriginal(doc, rec) {
  if (!doc || !rec?.samples || rec.samples.byteLength > DEEP_LIMIT) return false;
  store.set(doc, rec);
  return true;
}
export const originalOf = doc => store.get(doc) || null;
export const forgetOriginal = doc => store.delete(doc);
const channelsOf = rec => COLOURS[rec.space] + (rec.alpha ? 1 : 0);

/**
 * Which pixels of img (RGBA 8-bit of the whole document, as it is saved) still show what was shown at opening.
 * -> null when nothing was kept, else { rec, same (Uint8Array, 1 = unchanged) | null, kept, total, sized (false: the size
 *    changed, nothing can be used), rgba16 (the file's colours in sRGB at 16 bits, RGBA; 16-bit files only) }
 */
export async function compare(doc, img) {
  const rec = store.get(doc), n = img.width * img.height;
  if (!rec) return null;
  if (rec.w !== img.width || rec.h !== img.height) return { rec, same: null, kept: 0, total: n, sized: false, rgba16: null };
  const r = await toSrgb8({ samples: rec.samples, width: rec.w, height: rec.h, space: rec.space, bits: rec.bits, alpha: rec.alpha, icc: rec.icc, keep16: rec.bits > 8 });
  const was = r.data, d = img.data, same = new Uint8Array(n);
  let kept = 0;
  for (let i = 0, o = 0; i < n; i++, o += 4) if (d[o] === was[o] && d[o + 1] === was[o + 1] && d[o + 2] === was[o + 2] && d[o + 3] === was[o + 3]) { same[i] = 1; kept++; }
  return { rec, same, kept, total: n, sized: true, rgba16: r.rgba16 || null };
}

/** 16-bit sRGB RGBA for img: the file's colours where unchanged (16-bit files), else Paint's 8-bit colours times 257. */
export function merge16(img, cmp) {
  const n = img.width * img.height, d = img.data, out = new Uint16Array(n * 4), k16 = cmp?.same && cmp.rgba16;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (k16 && cmp.same[i]) { out[o] = k16[o]; out[o + 1] = k16[o + 1]; out[o + 2] = k16[o + 2]; out[o + 3] = k16[o + 3]; }
    else { out[o] = d[o] * 257; out[o + 1] = d[o + 1] * 257; out[o + 2] = d[o + 2] * 257; out[o + 3] = d[o + 3] * 257; }
  }
  return out;
}

/**
 * Puts the file's own samples back into samples (interleaved, `space` 'rgb' | 'gray' | 'cmyk', `bits` 8 | 16, alpha last when
 * `alpha`) wherever the picture is unchanged. Only when the kept samples are in the same colour space (and profile: the
 * caller writes the kept profile). Returns how many pixels were put back.
 */
export function putBack(samples, { space, bits, alpha }, cmp) {
  const rec = cmp?.rec;
  if (!cmp?.same || rec.space !== space) return 0;
  const rc = channelsOf(rec), cc = COLOURS[space], oc = cc + (alpha ? 1 : 0), n = cmp.same.length;
  const conv = rec.bits === bits ? v => v : bits === 16 ? v => v * 257 : v => Math.round(v / 257), full = bits === 16 ? 65535 : 255;
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (!cmp.same[i]) continue;
    for (let c = 0; c < cc; c++) samples[i * oc + c] = conv(rec.samples[i * rc + c]);
    if (alpha) samples[i * oc + cc] = rec.alpha ? conv(rec.samples[i * rc + cc]) : full;
    k++;
  }
  return k;
}
