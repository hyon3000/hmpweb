// Public API of the .doc -> .docx rebuild module. See ../README.md.
import { load as loadModel, limits, paragraphs as paragraphObjects, finalize, TOO_BIG } from './doc-model.mjs?v=222';
import { applyParagraphEdits, textOf } from '../common/edits.mjs?v=222';
import { classifyLoadError } from '../common/bytes.mjs?v=222';
import { save as saveDocx, saveChunks, buildDocx } from './docx-writer.mjs?v=222';

export { limits, finalize, saveChunks, buildDocx };
export { RebuildError } from '../common/bytes.mjs?v=222';
export const inputExts = ['doc', 'dot']; // same list the viewer's legacy reader accepts
export const outputExt = 'docx';
export const outputMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export { friendlyError } from '../common/bytes.mjs?v=222';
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
export const applyEdits = (model, edits) => applyParagraphEdits(targets(model), edits);
export function save(model) { return saveDocx(model); }
