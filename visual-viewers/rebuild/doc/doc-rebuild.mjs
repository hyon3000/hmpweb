// Public API of the .doc -> .docx rebuild module. See ../README.md.
import { load as loadModel, limits, paragraphs as paragraphObjects, finalize, TOO_BIG } from './doc-model.mjs?v=8bf5580d';
import { applyParagraphEdits, textOf, baseSpansOf, uniqueNames } from '../common/edits.mjs?v=1b445f45';
import { capsFor, normColor } from '../common/charfmt.mjs?v=a7f94eec';
import { classifyLoadError } from '../common/bytes.mjs?v=2922f7f6';
import { save as saveDocx, saveChunks, buildDocx } from './docx-writer.mjs?v=53ff3277';

export { limits, finalize, saveChunks, buildDocx };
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
export function save(model) { return saveDocx(model); }
