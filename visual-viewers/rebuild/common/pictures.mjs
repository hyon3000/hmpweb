// Pictures the user drags into a document (shared by every rebuild module and by text/text-pictures.mjs).
//
// Picture = {
//   image: { bytes: Uint8Array, mime: 'image/png' | 'image/jpeg', pxWidth, pxHeight, name },   // never re-encoded
//   width, height,                                    // shown size in points (1/72 inch)
//   at: { kind: 'flow', para, after, page?, x?, y? }  // flow documents: paragraph id as that format's editor names it;
//                                                     //   after = below its middle; page (0-based) / x / y (pt from the page's top-left)
//                                                     //   = where the picture's top-left was dropped
//     | { kind: 'page', page, x, y }                  // fixed layout (slides): top-left in pt from the slide's top-left; 0-based slide
//     | { kind: 'cell', sheet, row, col, dx, dy }     // spreadsheets (not handled here)
// }
// Pictures come together with text edits in the same save: apply the text edits first, then pass `pictures` to save / saveChunks.
import { RebuildError, sniffImage } from './bytes.mjs?v=2922f7f6';

export const pictureLimits = Object.freeze({ maxPictures: 200, maxBytes: 64 * 1024 * 1024 });
const bad = (msg, code = 'format') => new RebuildError(code, msg);

/** Checks the list and returns plain records {bytes, mime, ext:'png'|'jpeg', w, h (pt), pxW, pxH, name, at}. Throws RebuildError. */
export function normalizePictures(pictures) {
  if (!pictures || !pictures.length) return [];
  if (pictures.length > pictureLimits.maxPictures) throw bad('Too many pictures were added at once.', 'too-big');
  let total = 0;
  return pictures.map((p, i) => {
    const im = p?.image, bytes = im?.bytes;
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw bad(`Picture ${i + 1} has no image data.`);
    const kind = sniffImage(bytes);
    if (!kind || (kind.ext !== 'png' && kind.ext !== 'jpeg')) throw bad(`Picture ${i + 1} must be a PNG or JPEG image.`);
    total += bytes.length;
    if (total > pictureLimits.maxBytes) throw bad('The added pictures are too large to save into this document.', 'too-big');
    const w = +p.width, h = +p.height;
    if (!(w > 0 && h > 0 && w < 20000 && h < 20000)) throw bad(`Picture ${i + 1} has no valid size.`);
    if (!p.at || !['flow', 'page', 'cell'].includes(p.at.kind)) throw bad(`Picture ${i + 1} has no position.`);
    return { bytes, mime: kind.mime, ext: kind.ext, w, h, pxW: im.pxWidth | 0, pxH: im.pxHeight | 0, name: String(im.name ?? 'picture'), at: p.at, crop: normCrop(p.crop), key: typeof p.key === 'string' ? p.key : null };
  });
}
/** The picture contract's crop {l,t,r,b} (shares of the FULL image cut away, see docs/picture-editing.md) -> a clean copy, or null when nothing is cut. */
export function normCrop(c) {
  if (!c || typeof c !== 'object') return null;
  const v = (x) => (Number.isFinite(+x) && +x > 0 ? Math.min(0.95, +x) : 0);
  const o = { l: v(c.l), t: v(c.t), r: v(c.r), b: v(c.b) };
  if (o.l + o.r > 0.95) { const k = 0.95 / (o.l + o.r); o.l *= k; o.r *= k; }
  if (o.t + o.b > 0.95) { const k = 0.95 / (o.t + o.b); o.t *= k; o.b *= k; }
  return o.l || o.t || o.r || o.b ? o : null;
}
export const hasPlace = (at) => Number.isFinite(at?.x) && Number.isFinite(at?.y) && Number.isInteger(at?.page) && at.page >= 0;

/** Flow pictures grouped by anchor paragraph: Map para -> {before:[pic], after:[pic], float:[pic], inline:[pic]} (float = has page/x/y; inline = has page/x/y but at.inline: it goes into the paragraph itself; pass `floating:false` to treat all as before/after). */
export function groupByPara(pics, { floating = true } = {}) {
  const m = new Map();
  for (const p of pics) {
    if (p.at.kind !== 'flow') throw bad('This document takes pictures placed in the text flow.', 'range');
    const g = m.get(p.at.para) || m.set(p.at.para, { before: [], after: [], float: [], inline: [] }).get(p.at.para);
    (floating && hasPlace(p.at) ? (p.at.inline ? g.inline : g.float) : p.at.after ? g.after : g.before).push(p);
  }
  return m;
}

/** Collects undo steps so a save can add pictures to the in-memory model and leave it exactly as it was afterwards. */
export class Undo {
  constructor() { this.steps = []; }
  add(fn) { this.steps.push(fn); }
  run() { for (let i = this.steps.length - 1; i >= 0; i--) this.steps[i](); this.steps = []; }
  /** Inserts `items` into `arr` before/after `ref` (an element of arr); removed again by run(). */
  insert(arr, ref, after, items) {
    const at = arr.indexOf(ref);
    if (at < 0) throw bad('Unknown paragraph.', 'id');
    arr.splice(at + (after ? 1 : 0), 0, ...items);
    this.add(() => { for (const x of items) { const i = arr.indexOf(x); if (i >= 0) arr.splice(i, 1); } });
  }
}

/** Wraps an async-iterable saver: applies pictures to the model first, always restores it afterwards. */
export async function* withPictures(model, pictures, apply, run, { always = false } = {}) {
  const pics = normalizePictures(pictures);
  if (!pics.length && !always) { yield* run(); return; }
  const undo = new Undo();
  try { apply(model, pics, undo); yield* run(); } finally { undo.run(); }
}
export async function blobOf(iter, type) {
  const parts = [];
  for await (const c of iter) parts.push(c);
  return new Blob(parts, { type });
}
