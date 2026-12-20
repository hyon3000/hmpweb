// HWP 5.x (binary) -> HWPX rebuild-on-save. See ../README.md. load() reads the .hwp with hwp-reader.mjs, applyEdits() changes
// paragraph text by id ("<section>:<n>", the same ids the existing HWPX editor uses), save() writes a NEW .hwpx.
import {readHwp, HwpError, LIMITS, numberParas} from './hwp-reader.mjs';
import {hwpxChunks, HWPX_MIME} from './hwpx-writer.mjs';
import {replaceRange} from '../rtf/rtf-rebuild.mjs';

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
  if (typeof Blob !== 'undefined' && src instanceof Blob) return src;
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) return new Blob([src]);
  throw new HwpError('input', 'Unsupported input.');
}
export async function load(src, opts) { return readHwp(await toBlob(src), opts); }
export const textOf = p => p.runs.map(r => r.s || '').join('');
export const paragraphs = model => model.paras.map(p => ({id: p.id, text: textOf(p)}));

// edit: {id, text} | {id, offset, remove?, insert?}
export function applyEdits(model, edits) {
  const byId = new Map(model.paras.map(p => [p.id, p]));
  let changed = 0;
  for (const e of edits) {
    const p = byId.get(e.id);
    if (!p) throw new HwpError('id', 'Unknown paragraph ' + e.id);
    const cur = textOf(p);
    if (typeof e.text === 'string') { if (e.text === cur) continue; replaceRange(p, 0, cur.length, e.text, 'runs'); }
    else {
      const off = e.offset | 0, rem = e.remove | 0, ins = e.insert || '';
      if (off < 0 || rem < 0 || off + rem > cur.length) throw new HwpError('range', 'Edit outside the paragraph.');
      if (!rem && !ins) continue;
      replaceRange(p, off, rem, ins, 'runs');
    }
    changed++;
  }
  return changed;
}
export async function* saveChunks(model, opts) { yield* hwpxChunks(model, opts); }
export async function save(model, opts) {
  const parts = [];
  for await (const c of saveChunks(model, opts)) parts.push(c);
  return new Blob(parts, {type: outputMime});
}
export {numberParas};
