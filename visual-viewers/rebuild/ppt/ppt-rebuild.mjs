// Public API of the .ppt -> .pptx rebuild module. See ../README.md.
import { load as loadModel, limits, paragraphs as paragraphObjects, finalize, TOO_BIG } from './ppt-model.mjs?v=98d6d65d';
import { saveChunks as chunksPptx, buildPptx, save as savePptx } from './pptx-writer.mjs?v=702ca632';
import { withPictures, blobOf, normalizePictures, Undo } from '../common/pictures.mjs?v=0b19a581';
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
export function canEdit() { return { ok: true }; }   // pictures are read from the file one at a time, so the file size does not matter; load() refuses a too large text / layout part
/**
 * One slide as a small PPTX (for the slide view of a big deck): only that slide and the pictures it uses are read from the file.
 * Shape ids are kept: the picture shape of s<slide>.sh<n> has p:cNvPr id n + 2, in the slide's only slide part (slide1.xml).
 */
export async function slidePptx(model, si) {
  if (model.ensureSlide) await model.ensureSlide(si);   // a lazily loaded deck parses this slide now
  const slide = model.slides[si], local = [], map = new Map();
  const shapes = [];
  for (const sh of slide.shapes) {
    if (sh.kind !== 'picture') { shapes.push(sh); continue; }
    if (!map.has(sh.media)) {
      const m = model.media[sh.media];
      let bytes = null; try { bytes = m ? (m.bytes ?? await m.read()) : null; } catch { bytes = null; }   // read() fills in m.ext / m.mime
      map.set(sh.media, bytes ? local.push({ ext: m.ext, mime: m.mime, bytes }) - 1 : -1);
    }
    shapes.push({ ...sh, media: map.get(sh.media) });   // -1: the picture could not be read; the writer skips it, the numbering stays
  }
  return savePptx({ size: model.size, slides: [{ ...slide, shapes }], media: local });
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
function addPictures(model, pics, undo, raw = []) {
  const added = [];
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
    const crop = cropOf(raw[added.length]?.crop); if (crop) shape.crop = crop;
    slide.shapes.push(shape); added.push(shape);
    undo.add(() => { const i = slide.shapes.indexOf(shape); if (i >= 0) slide.shapes.splice(i, 1); });
  }
  return added;
}
// A crop is the share of the full picture cut away from each side ({l,t,r,b}); anything unusable means no crop.
function cropOf(c) {
  if (!c) return null;
  const o = { l: +c.l || 0, t: +c.t || 0, r: +c.r || 0, b: +c.b || 0 };
  if (Math.min(o.l, o.t, o.r, o.b) < 0 || o.l + o.r > 0.95 || o.t + o.b > 0.95 || !(o.l || o.t || o.r || o.b)) return null;
  return o;
}
/**
 * Edits of pictures the file already holds and stacking order (docs/picture-editing.md): save(model, {pictures, edits}).
 * edits.pictures: [{ id: 's<slide>.sh<n>', at?: {x, y}, width, height, crop, deleted? }]; edits.zorder: [{ page, id, to }]. An added
 * picture is addressed as the key its entry in `pictures` carries ('pic:<n>').
 */
function applyPictureEdits(model, edits, existing, added, keys, undo) {
  const sh = (id) => { if (existing.has(id)) return existing.get(id); const k = keys.indexOf(id); return k >= 0 ? added[k] : null; };
  const snapshots = model.slides.map((s) => [s, s.shapes.slice()]);
  undo.add(() => { for (const [s, list] of snapshots) { s.shapes.length = 0; s.shapes.push(...list); } });
  for (const e of edits.pictures ?? []) {
    const shape = existing.get(e.id);
    if (!shape) throw new RebuildError('id', 'A picture of this presentation could not be found.');
    if (e.deleted) { for (const s of model.slides) { const i = s.shapes.indexOf(shape); if (i >= 0) s.shapes.splice(i, 1); } continue; }
    const before = { ...shape }; undo.add(() => { for (const k of Object.keys(shape)) delete shape[k]; Object.assign(shape, before); });
    if (e.at && Number.isFinite(e.at.x) && Number.isFinite(e.at.y)) { shape.x = e.at.x * 8; shape.y = e.at.y * 8; }
    if (e.width > 0 && e.height > 0) { shape.w = e.width * 8; shape.h = e.height * 8; }
    const crop = cropOf(e.crop); if (crop) shape.crop = crop; else delete shape.crop;
  }
  for (const op of edits.zorder ?? []) {
    const shape = sh(op.id); if (!shape) continue;
    const slide = model.slides.find((s) => s.shapes.includes(shape)); if (!slide) continue;
    const list = slide.shapes; list.splice(list.indexOf(shape), 1);
    if (op.to === 'front') list.push(shape);
    else if (op.to === 'back') list.unshift(shape);
    else {
      const ref = sh(op.to?.above ?? op.to?.below), i = ref ? list.indexOf(ref) : -1;
      if (i < 0) list.push(shape); else list.splice(op.to.above != null ? i + 1 : i, 0, shape);
    }
  }
}
// Pictures read from the file know their type after ready(): done for every picture a slide still uses, before the writer needs the names.
async function readyMedia(model) { const used = new Set(); for (const sl of model.slides) for (const sh of sl.shapes) if (sh.kind === 'picture') used.add(sh.media); for (const i of used) { const m = model.media[i]; if (m?.ready) { if (!(await m.ready())) m.lost = true; } } }
export async function* saveChunks(model, opts = {}) {
  await readyMedia(model);
  const edits = opts.edits, has = (edits?.pictures?.length || edits?.zorder?.length);
  if (!has) { yield* withPictures(model, opts.pictures, (m, pics, undo) => addPictures(m, pics, undo, opts.pictures), () => chunksPptx(model)); return; }
  const pics = normalizePictures(opts.pictures), undo = new Undo(), existing = new Map();
  model.slides.forEach((s, si) => s.shapes.forEach((sh, j) => existing.set(`s${si}.sh${j}`, sh)));
  try {
    const added = addPictures(model, pics, undo, opts.pictures ?? []);
    applyPictureEdits(model, edits, existing, added, (opts.pictures ?? []).map((p) => p?.key ?? null), undo);
    yield* chunksPptx(model);
  } finally { undo.run(); }
}
export const save = (model, opts) => blobOf(saveChunks(model, opts), outputMime);
