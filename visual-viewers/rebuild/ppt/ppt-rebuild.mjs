// Public API of the .ppt -> .pptx rebuild module. See ../README.md.
import { load as loadModel, limits, paragraphs as paragraphObjects, finalize, TOO_BIG } from './ppt-model.mjs?v=98d6d65d';
import { saveChunks as chunksPptx, buildPptx } from './pptx-writer.mjs?v=702ca632';
import { withPictures, blobOf } from '../common/pictures.mjs?v=0b19a581';
import { applyParagraphEdits, textOf, baseSpansOf, uniqueNames } from '../common/edits.mjs?v=1b445f45';
import { capsFor, normColor } from '../common/charfmt.mjs?v=a7f94eec';
import { classifyLoadError, RebuildError } from '../common/bytes.mjs?v=2922f7f6';

export { limits, finalize, buildPptx };
export { RebuildError, friendlyError } from '../common/bytes.mjs?v=2922f7f6';
export const inputExts = ['ppt', 'pps']; // same list the viewer's legacy reader accepts
export const outputExt = 'pptx';
export const outputMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const note = 'Saving rebuilds this file as a new PowerPoint presentation (.pptx); masters, animations and some advanced formatting may be simplified.';
export const tooBigNote = TOO_BIG;
export function canEdit(fileOrSize) {
  const size = typeof fileOrSize === 'number' ? fileOrSize : fileOrSize.size;
  return size <= limits.maxBytes ? { ok: true } : { ok: false, reason: TOO_BIG };
}
/** load(fileOrBytes, {signal}) -> model. Throws RebuildError with .code 'too-big' | 'format' | 'protected' | 'corrupt'. */
export async function load(src, opts) { try { return await loadModel(src, opts); } catch (e) { throw classifyLoadError(e); } }

const targets = (model) => { const m = new Map(); for (const p of paragraphObjects(model)) { m.set(p.id, p); p.runs.forEach((r) => m.set(r.id, r)); } return m; };
/** Editable text blocks in slide order (every shape's paragraphs): [{id, text}]. Ids look like "s0.sh1.p0". */
export const paragraphs = (model) => [...paragraphObjects(model)].map((p) => ({ id: p.id, text: textOf(p) }));
/**
 * edits: [{id, text}] replaces the whole paragraph text (keeps the first run's formatting);
 *        [{id, offset, remove?, insert?}] replaces a range (UTF-16 offsets in the paragraph text).
 * A run id ("s0.sh1.p0.r0") works as id too and then addresses just that run's text.
 * Applied in order; unknown id / bad range throws RebuildError('id'|'range'). Returns the number of changed paragraphs.
 */

// ---- character formatting ({id, fmt: SPANS} in applyEdits; see ../common/charfmt.mjs) ----
export const fmtCaps = capsFor('ppt');
function applyDelta(r, d) {
  for (const k of ['bold', 'italic', 'underline', 'strike']) if (typeof d[k] === 'boolean') r[k] = d[k]; // false = explicitly off (writers emit it)
  if (d.size !== undefined) r.points = d.size;
  if (d.color !== undefined) { if (d.color === 'auto') delete r.color; else r.color = d.color; }
  if (d.font !== undefined) { r.font = d.font; }
}
export const applyEdits = (model, edits) => applyParagraphEdits(targets(model), edits, { apply: applyDelta });
// Existing formatting of paragraph `id` as SPANS over its text.
export function baseSpans(model, id) {
  const p = targets(model).get(id); if (!p || !Array.isArray(p.runs)) return [];
  return baseSpansOf(p.runs, (r) => {
    const d = { bold: !!r.bold, italic: !!r.italic, underline: !!r.underline, strike: !!r.strike, color: normColor(r.color) || 'auto' };
    if (r.points) d.size = r.points;
    if (r.font) d.font = r.font;
    return d;
  }, 'text');
}
export const fonts = (model) => uniqueNames([...paragraphObjects(model)].flatMap((p) => p.runs.map((r) => r.font)));

/**
 * Pictures added by the user: save(model, {pictures}) / saveChunks(model, {pictures}) (see ../common/pictures.mjs).
 * at = {kind:'page', page, x, y}: a picture shape on slide `page` (0-based), top-left x/y pt from the slide's top-left, drawn on top of the
 * slide's other shapes. at = {kind:'flow', para:'s<slide>.sh<n>.p<m>', after} is also accepted: the picture goes on that slide, with its top-left
 * at the shape's top-left (before) or just below the shape (after), unless page/x/y are given. The model is left unchanged.
 */
function addPictures(model, pics, undo) {
  const n0 = model.media.length;
  undo.add(() => { model.media.length = n0; });
  for (const p of pics) {
    let si, x, y;
    if (p.at.kind === 'page') { si = p.at.page; x = p.at.x; y = p.at.y; }
    else if (p.at.kind === 'flow') {
      const m = /^s(\d+)\.sh(\d+)(?:\.|$)/.exec(p.at.para || '');
      if (!m && !Number.isInteger(p.at.page)) throw new RebuildError('id', 'Unknown paragraph ' + p.at.para + '.');
      si = Number.isInteger(p.at.page) && Number.isFinite(p.at.x) && Number.isFinite(p.at.y) ? p.at.page : +m[1];
      if (Number.isFinite(p.at.x) && Number.isFinite(p.at.y)) { x = p.at.x; y = p.at.y; }
      else { const sh = model.slides[si]?.shapes[+m[2]]; if (!sh) throw new RebuildError('id', 'Unknown paragraph ' + p.at.para + '.'); x = sh.x / 8; y = (sh.y + (p.at.after ? sh.h : 0)) / 8; }
    } else throw new RebuildError('range', 'Slides take pictures placed on a slide.');
    const slide = model.slides[si];
    if (!slide || !Number.isFinite(x) || !Number.isFinite(y)) throw new RebuildError('range', 'There is no slide ' + (si + 1) + '.');
    const media = model.media.push({ id: `m${model.media.length}`, mime: p.mime, ext: p.ext, bytes: p.bytes, pixels: p.pxW * p.pxH }) - 1;
    const shape = { kind: 'picture', media, x: x * 8, y: y * 8, w: p.w * 8, h: p.h * 8 };   // slide units are 1/576 inch = 1/8 pt
    slide.shapes.push(shape);
    undo.add(() => { const i = slide.shapes.indexOf(shape); if (i >= 0) slide.shapes.splice(i, 1); });
  }
}
export async function* saveChunks(model, opts = {}) { yield* withPictures(model, opts.pictures, addPictures, () => chunksPptx(model)); }
export const save = (model, opts) => blobOf(saveChunks(model, opts), outputMime);
