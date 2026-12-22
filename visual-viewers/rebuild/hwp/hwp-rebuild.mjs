// HWP 5.x (binary) -> HWPX rebuild-on-save. See ../README.md. load() reads the .hwp with hwp-reader.mjs, applyEdits() changes
// paragraph text by id ("<section>:<n>", the same ids the existing HWPX editor uses), save() writes a NEW .hwpx.
import {readHwp, HwpError, LIMITS, numberParas} from './hwp-reader.mjs?v=222';
import {hwpxChunks, HWPX_MIME} from './hwpx-writer.mjs?v=222';
import {toBlob as anyBlob} from '../common/bytes.mjs?v=222';
import {applyRunEdits} from '../common/edits.mjs?v=222';

export const outputExt = 'hwpx';
export const outputMime = HWPX_MIME;
export const limits = {maxBytes: LIMITS.maxFile, maxParagraphs: LIMITS.maxParas, maxStreamBytes: LIMITS.maxStream};
export const note = 'This HWP will be saved as a new .hwpx file. Your original stays untouched.';
// The same line plus one quiet sentence about what may look different (counted while the file was read).
export function describeChange(m) {
  const l = m?.lostCounts || {}, parts = [];
  if (l.shapes) parts.push('drawings and text boxes'); if (l.equations) parts.push('equations'); if (l.ole) parts.push('embedded objects');
  if (l.pictures) parts.push('some pictures');
  let s = note;
  if (parts.length) s += ' ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1) : parts[0]).replace(/^./, c => c.toUpperCase()) + ' will appear as grey boxes in the new file.';
  if (l.headers) s += ' ' + 'Headers and footers are not carried over.';
  return s;
}
export const tooBigNote = 'This document is too large to edit here, but you can still read it.';
export {HwpError};

async function toBlob(src) {
  try { return anyBlob(src); } catch { throw new HwpError('input', 'Unsupported input.'); }
}
export async function load(src, opts) { return readHwp(await toBlob(src), opts); }
export const textOf = p => p.runs.map(r => r.s || '').join('');
export const paragraphs = model => model.paras.map(p => ({id: p.id, text: textOf(p)}));

// edit: {id, text} | {id, offset, remove?, insert?}
// One implementation shared with rtf-rebuild.mjs (../common/edits.mjs); HWP paragraphs keep their runs under 'runs'.
export const applyEdits = (model, edits) => applyRunEdits(model, edits, {Err: HwpError, runKey: 'runs'});
export async function* saveChunks(model, opts) { yield* hwpxChunks(model, opts); }
export async function save(model, opts) {
  const parts = [];
  for await (const c of saveChunks(model, opts)) parts.push(c);
  return new Blob(parts, {type: outputMime});
}
export {numberParas};
