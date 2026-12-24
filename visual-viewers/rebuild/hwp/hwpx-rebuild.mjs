// Plain HWPX editing, consistent with the existing HWPX editor (visual-viewers/doc-edit.mjs): same paragraph scan
// (doc-edit-xml.mjs), same ids ("<part index>:<paragraph number>"), same ZIP writer. Everything not edited (styles, tables,
// pictures, layout) is carried over byte for byte, so nothing is lost. save() writes a NEW zip: new local headers and a new
// central directory; unchanged parts are copied as compressed bytes (no recompression).
import {FORMATS, scan, applyEdits as patchXml, diffParagraph} from '../../doc-edit-xml.mjs?v=b8506a69';
import {capsFor} from '../common/charfmt.mjs?v=a7f94eec';
import {readDirectory, readEntry, writePatched} from '../../doc-edit-zip.mjs?v=1b63028d';
import {openHwpxPackage} from '../../office-region/hwpx-package.mjs?v=b27fa239';

export const outputExt = 'hwpx';
export const outputMime = 'application/hwp+zip';
export const limits = {maxPartBytes: 24 * 1024 * 1024, maxTotalBytes: 64 * 1024 * 1024};
export const note = 'Saving rebuilds this HWPX file with your text changes; everything else stays as it was.';
export const tooBigNote = 'This document is too large to edit here, but you can still read it.';
export class HwpxError extends Error { constructor(code, message) { super(message); this.code = code; } }

// Section parts in the package's spine order (office-region/hwpx-package.mjs, the same resolver the viewers use). A package
// whose container/manifest cannot be read falls back to Contents/sectionN.xml sorted by N.
async function sectionNames(dir) {
  const zip = {
    async find(paths) { const m = new Map(); for (const p of paths) { const e = dir.byName.get(p); if (e) m.set(p, e); } return m; },
    async stream(e) { return new Blob([await readEntry(dir, e.name, limits.maxPartBytes)]).stream(); },
  };
  try {
    const pkg = await openHwpxPackage(zip), names = [];
    for (const item of pkg.sections) names.push(await pkg.resolve(item));
    if (names.length) return names;
  } catch { /* not a readable package: file-name order below */ }
  return dir.entries.map(e => e.name).map(n => [n, /^Contents\/section(\d+)\.xml$/i.exec(n)]).filter(x => x[1]).sort((a, b) => a[1][1] - b[1][1]).map(x => x[0]);
}
// UTF-16 section parts (BOM FF FE / FE FF) are decoded and, when edited, written back as UTF-16 with the same BOM.
const utf16 = b => (b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : null);
function encodeUtf16(s, kind) {
  const out = new Uint8Array(2 + 2 * s.length), le = kind === 'utf-16le';
  out[0] = le ? 0xff : 0xfe; out[1] = le ? 0xfe : 0xff;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[2 + 2 * i + (le ? 0 : 1)] = c & 255; out[2 + 2 * i + (le ? 1 : 0)] = c >> 8; }
  return out;
}
export async function load(file) {
  if (!(file instanceof Blob)) file = new Blob([file]);
  let dir;
  try { dir = await readDirectory(file); } catch { throw new HwpxError('format', 'This does not look like an HWPX document.'); }
  const names = await sectionNames(dir);
  if (!names.length) throw new HwpxError('format', 'No text was found in this file.');
  let total = 0;
  for (const n of names) { const u = dir.byName.get(n).usize; total += u; if (u > limits.maxPartBytes || total > limits.maxTotalBytes) throw new HwpxError('too-big', tooBigNote); }
  const dec = new TextDecoder('utf-8', {ignoreBOM: true}), parts = [], paras = [], warnings = [];
  for (const name of names) {
    const bytes = await readEntry(dir, name, limits.maxPartBytes), wide = utf16(bytes);
    if (wide) warnings.push(name + ' is stored as UTF-16; edited text is written back as UTF-16.');
    const xml = wide ? new TextDecoder(wide).decode(bytes) : dec.decode(bytes), ps = scan(xml, FORMATS.hwpx), pi = parts.length;
    parts.push({name, xml, paras: ps, wide});
    for (const p of ps) paras.push({id: pi + ':' + p.i, text: p.text, locked: p.locked, part: pi, para: p});
  }
  return {kind: 'hwpx', dir, parts, paras, edits: new Map(), lost: [], warnings};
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
    if (Array.isArray(e.fmt)) { // character formatting {id, fmt: SPANS}: written by the shared in-place XML patcher (../../doc-edit-fmt.mjs)
      if (e.fmt.length) (model.fmts || (model.fmts = new Map())).set(e.id, e.fmt); else model.fmts?.delete(e.id);
      if (next === cur) changed++;
    }
    if (next === cur) continue;
    if (next === p.text) model.edits.delete(e.id); else model.edits.set(e.id, next);
    changed++;
  }
  return changed;
}
export const fmtCaps = capsFor('hwpx');
let fmtMod = null;
const fmtModule = async () => fmtMod || (fmtMod = await import('../../doc-edit-fmt.mjs?v=4f5cd1a6'));
// Existing formatting of paragraph `id` as SPANS over its text (shared reader of doc-edit-fmt.mjs).
export async function baseSpans(model, id) {
  const p = model.paras.find(q => q.id === id); if (!p) return [];
  return (await fmtModule()).baseSpans(model.parts[p.part].xml, FORMATS.hwpx, p.para, await headerExtra(model));
}
const headerExtra = async (model) => model.fmtExtra ||= { header: model.dir.byName.has('Contents/header.xml') ? new TextDecoder('utf-8', {ignoreBOM: true}).decode(await readEntry(model.dir, 'Contents/header.xml', limits.maxPartBytes)) : '' };
export async function fonts(model) { const f = await fmtModule(); return f.fonts ? f.fonts(FORMATS.hwpx, model.parts.map(x => x.xml), await headerExtra(model)) : []; }
// Text changes that touch tabs or line breaks cannot be applied safely (the existing editor refuses them too).
export function unsafeEdits(model) {
  const bad = [];
  for (const [id, text] of model.edits) { const p = model.paras.find(q => q.id === id); const d = diffParagraph(p.para, text); if (d === null) bad.push(id); }
  return bad;
}
// opts.pictures: Picture[] (visual-viewers/doc-picture-xml.mjs contract); written after the text edits, paragraph ids are this model's "<part>:<n>".
export async function save(model, {signal, pictures} = {}) {
  const rep = new Map(), enc = new TextEncoder();
  const fm = model.fmts?.size ? await fmtModule() : null;
  let ex = {};
  if (fm && model.dir.byName.has('Contents/header.xml')) ex.header = new TextDecoder('utf-8', {ignoreBOM: true}).decode(await readEntry(model.dir, 'Contents/header.xml', limits.maxPartBytes));
  const header0 = ex.header;
  model.parts.forEach((part, pi) => {
    const m = new Map(), fp = new Map();
    for (const p of part.paras) { const k = pi + ':' + p.i; if (model.edits.has(k)) m.set(p.i, model.edits.get(k)); if (fm && model.fmts.has(k)) fp.set(p.i, model.fmts.get(k)); }
    if (m.size || fp.size) {
      let out;
      if (fp.size) { const r = fm.applyFormats(part.xml, FORMATS.hwpx, m, fp, ex); ex = r.extra || ex; out = r.xml; } else out = patchXml(part.xml, FORMATS.hwpx, m, part.paras);
      if (out !== part.xml) rep.set(part.name, part.wide ? encodeUtf16(out, part.wide) : enc.encode(out));
    }
  });
  if (ex.header && ex.header !== header0) rep.set('Contents/header.xml', enc.encode(ex.header));
  if (pictures?.length) {
    const {addPictures} = await import('../../doc-picture-xml.mjs?v=dec7fd42');
    const added = await addPictures('hwpx', async n => rep.get(n) || await readEntry(model.dir, n, limits.maxPartBytes), pictures, {parts: model.parts.map(x => x.name), original: n => readEntry(model.dir, n, limits.maxPartBytes), names: model.dir.entries.map(e => e.name)});
    for (const [n, b] of added) rep.set(n, b);
  }
  const chunks = [];
  await writePatched(model.dir, rep, async c => { chunks.push(c); }, signal);
  return new Blob(chunks, {type: outputMime});
}
