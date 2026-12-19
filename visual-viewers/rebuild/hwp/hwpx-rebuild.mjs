// Plain HWPX editing, consistent with the existing HWPX editor (visual-viewers/doc-edit.mjs): same paragraph scan
// (doc-edit-xml.mjs), same ids ("<part index>:<paragraph number>"), same ZIP writer. Everything not edited (styles, tables,
// pictures, layout) is carried over byte for byte, so nothing is lost. save() writes a NEW zip: new local headers and a new
// central directory; unchanged parts are copied as compressed bytes (no recompression).
import {FORMATS, scan, applyEdits as patchXml, diffParagraph} from '../../doc-edit-xml.mjs';
import {readDirectory, readEntry, writePatched} from '../../doc-edit-zip.mjs';

export const outputExt = 'hwpx';
export const outputMime = 'application/hwp+zip';
export const limits = {maxPartBytes: 24 * 1024 * 1024, maxTotalBytes: 64 * 1024 * 1024};
export const note = 'Saving rebuilds this HWPX file with your text changes; everything else stays as it was.';
export const tooBigNote = 'This document is too large to edit here, but you can still read it.';
export class HwpxError extends Error { constructor(code, message) { super(message); this.code = code; } }

export async function load(file) {
  if (!(file instanceof Blob)) file = new Blob([file]);
  let dir;
  try { dir = await readDirectory(file); } catch { throw new HwpxError('format', 'This does not look like an HWPX document.'); }
  const names = dir.entries.map(e => e.name).map(n => [n, /^Contents\/section(\d+)\.xml$/i.exec(n)]).filter(x => x[1]).sort((a, b) => a[1][1] - b[1][1]).map(x => x[0]);
  if (!names.length) throw new HwpxError('format', 'No text was found in this file.');
  let total = 0;
  for (const n of names) { const u = dir.byName.get(n).usize; total += u; if (u > limits.maxPartBytes || total > limits.maxTotalBytes) throw new HwpxError('too-big', tooBigNote); }
  const dec = new TextDecoder('utf-8', {ignoreBOM: true}), parts = [], paras = [];
  for (const name of names) {
    const bytes = await readEntry(dir, name, limits.maxPartBytes);
    if (bytes[0] === 0xff || bytes[0] === 0xfe) continue;
    const xml = dec.decode(bytes), ps = scan(xml, FORMATS.hwpx), pi = parts.length;
    parts.push({name, xml, paras: ps});
    for (const p of ps) paras.push({id: pi + ':' + p.i, text: p.text, locked: p.locked, part: pi, para: p});
  }
  return {kind: 'hwpx', dir, parts, paras, edits: new Map(), lost: []};
}
export const paragraphs = model => model.paras.map(({id, text, locked}) => ({id, text, locked}));

// edit: {id, text} | {id, offset, remove?, insert?}
export function applyEdits(model, edits) {
  const byId = new Map(model.paras.map(p => [p.id, p]));
  let changed = 0;
  for (const e of edits) {
    const p = byId.get(e.id);
    if (!p) throw new HwpxError('id', 'Unknown paragraph ' + e.id);
    if (p.locked) throw new HwpxError('locked', 'This paragraph has special content and cannot be changed here.');
    const cur = model.edits.has(e.id) ? model.edits.get(e.id) : p.text;
    let next;
    if (typeof e.text === 'string') next = e.text;
    else {
      const off = e.offset | 0, rem = e.remove | 0;
      if (off < 0 || rem < 0 || off + rem > cur.length) throw new HwpxError('range', 'Edit outside the paragraph.');
      next = cur.slice(0, off) + (e.insert || '') + cur.slice(off + rem);
    }
    if (next === cur) continue;
    if (next === p.text) model.edits.delete(e.id); else model.edits.set(e.id, next);
    changed++;
  }
  return changed;
}
// Text changes that touch tabs or line breaks cannot be applied safely (the existing editor refuses them too).
export function unsafeEdits(model) {
  const bad = [];
  for (const [id, text] of model.edits) { const p = model.paras.find(q => q.id === id); const d = diffParagraph(p.para, text); if (d === null) bad.push(id); }
  return bad;
}
export async function save(model, {signal} = {}) {
  const rep = new Map(), enc = new TextEncoder();
  model.parts.forEach((part, pi) => {
    const m = new Map();
    for (const p of part.paras) { const k = pi + ':' + p.i; if (model.edits.has(k)) m.set(p.i, model.edits.get(k)); }
    if (m.size) { const out = patchXml(part.xml, FORMATS.hwpx, m, part.paras); if (out !== part.xml) rep.set(part.name, enc.encode(out)); }
  });
  const chunks = [];
  await writePatched(model.dir, rep, async c => { chunks.push(c); }, signal);
  return new Blob(chunks, {type: outputMime});
}
