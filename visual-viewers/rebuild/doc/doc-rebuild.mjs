// Public API of the .doc -> .docx rebuild module. See ../README.md.
import { load as loadModel, limits, paragraphs as paragraphObjects, finalize, TOO_BIG } from './doc-model.mjs?v=e4693b86';
import { applyParagraphEdits, textOf, baseSpansOf, uniqueNames } from '../common/edits.mjs?v=1b445f45';
import { capsFor, normColor } from '../common/charfmt.mjs?v=a7f94eec';
import { classifyLoadError, RebuildError } from '../common/bytes.mjs?v=2922f7f6';
import { saveChunks as chunksDocx, buildDocx } from './docx-writer.mjs?v=ac6c4bc2';
import { groupByPara, withPictures, blobOf } from '../common/pictures.mjs?v=dcad9cdb';
import { applyExisting, applyZ } from './doc-picture-edits.mjs?v=148328d3';

export { limits, finalize, buildDocx };
export { RebuildError } from '../common/bytes.mjs?v=2922f7f6';
export const inputExts = ['doc', 'dot']; // same list the viewer's legacy reader accepts
export const outputExt = 'docx';
export const outputMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export { friendlyError } from '../common/bytes.mjs?v=2922f7f6';
export const note = 'Saving rebuilds this file as a new Word document (.docx); some advanced formatting may be simplified.';

/** Friendly check before loading. */
export function canEdit(fileOrSize) {
  const size = typeof fileOrSize === 'number' ? fileOrSize : fileOrSize.size;
  return size <= limits.maxBytes ? { ok: true } : { ok: false, reason: TOO_BIG };
}
/** load(fileOrBytes, {signal}) -> model. Throws RebuildError with .code 'too-big' | 'format' | 'protected' | 'corrupt'. */
export async function load(src, opts) { try { return await loadModel(src, opts); } catch (e) { throw classifyLoadError(e); } }
export const tooBigNote = TOO_BIG;

const targets = (model) => { const m = new Map(); for (const p of paragraphObjects(model)) { m.set(p.id, p); p.runs.forEach((r) => m.set(r.id, r)); } return m; };
/** Editable paragraphs in document order (table cells / slide shapes included): [{id, text}]. */
export const paragraphs = (model) => [...paragraphObjects(model)].map((p) => ({ id: p.id, text: textOf(p) }));

/**
 * edits: [{id, text}] replaces the whole paragraph text (keeps the first run's formatting);
 *        [{id, offset, remove?, insert?}] replaces a range (UTF-16 offsets in the paragraph text).
 * A run id ("p3.r1" / "s0.sh1.p0.r0") works as id too and then addresses just that run's text.
 * Applied in order; unknown id / bad range throws RebuildError('id'|'range'). Returns the number of changed paragraphs.
 */

// ---- character formatting ({id, fmt: SPANS} in applyEdits; see ../common/charfmt.mjs) ----
export const fmtCaps = capsFor('doc');
function applyDelta(r, d) {
  for (const k of ['bold', 'italic', 'underline', 'strike']) if (typeof d[k] === 'boolean') r[k] = d[k]; // false = explicitly off (writers emit it)
  if (d.size !== undefined) r.points = d.size;
  if (d.color !== undefined) { if (d.color === 'auto') delete r.color; else r.color = d.color; }
  if (d.font !== undefined) { r.font = d.font; r.eastFont = d.font; }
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
 * at = {kind:'flow', para:'p<N>', after, page?, x?, y?}: with page/x/y the picture floats (wp:anchor, relativeFrom=page, in front of the text, no wrap)
 * on the anchor paragraph at x/y pt from the page's top-left (Word puts it on the page where that paragraph is, so `page` is not needed);
 * without them it is inline in a new paragraph before / after the anchor paragraph. The model is left unchanged.
 */
function addPictures(model, pics, undo, edits) {
  applyExisting(model, edits?.pictures, undo);
  const groups = groupByPara(pics);
  const home = new Map();
  const walk = (arr) => { for (const b of arr) { if (b.kind === 'paragraph') home.set(b.id, [arr, b]); else if (b.kind === 'table') for (const r of b.rows) for (const c of r.cells) walk(c.paragraphs); } };
  walk(model.blocks);
  const n0 = model.media.length;
  undo.add(() => { model.media.length = n0; });
  const run = (p, float) => {
    const media = model.media.push({ id: `m${model.media.length}`, mime: p.mime, ext: p.ext, bytes: p.bytes, pixels: p.pxW * p.pxH }) - 1;
    return { picture: { media, width: Math.round(p.w * 20), height: Math.round(p.h * 20), name: p.name, ...(p.crop ? { crop: p.crop } : {}), ...(p.key ? { key: p.key } : {}), ...(float ? { float: { x: p.at.x * 20, y: p.at.y * 20 } } : {}) } };
  };
  for (const [para, g] of groups) {
    const h = home.get(para);
    if (!h) throw new RebuildError('id', 'Unknown paragraph ' + para + '.');
    const mk = (p) => ({ kind: 'paragraph', style: {}, runs: [run(p, false)] });
    if (g.before.length) undo.insert(h[0], h[1], false, g.before.map(mk));
    if (g.after.length) undo.insert(h[0], h[1], true, g.after.map(mk));
    if (g.inline.length) { // a copied inline picture: a run in the paragraph itself
      const added = g.inline.map((p) => run(p, false));
      h[1].runs.push(...added);
      undo.add(() => { for (const r of added) { const i = h[1].runs.indexOf(r); if (i >= 0) h[1].runs.splice(i, 1); } });
    }
    if (g.float.length) {
      const added = g.float.map((p) => run(p, true));
      h[1].runs.push(...added);
      undo.add(() => { for (const r of added) { const i = h[1].runs.indexOf(r); if (i >= 0) h[1].runs.splice(i, 1); } });
    }
  }
}
export async function* saveChunks(model, opts = {}) { yield* withPictures(model, opts.pictures, (m, p, u) => { addPictures(m, p, u, opts.edits); applyZ(m, opts.edits?.zorder, u); }, () => chunksDocx(model), { always: !!(opts.edits?.pictures?.length || opts.edits?.zorder?.length) }); }
export const save = (model, opts) => blobOf(saveChunks(model, opts), outputMime);
