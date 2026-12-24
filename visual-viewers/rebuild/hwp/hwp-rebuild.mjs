// HWP 5.x (binary) -> HWPX rebuild-on-save. See ../README.md. load() reads the .hwp with hwp-reader.mjs, applyEdits() changes
// paragraph text by id ("<section>:<n>", the same ids the existing HWPX editor uses), save() writes a NEW .hwpx.
import {readHwp, HwpError, LIMITS, numberParas} from './hwp-reader.mjs?v=f5205dc6';
import {hwpxChunks, HWPX_MIME} from './hwpx-writer.mjs?v=23492cc3';
import {toBlob as anyBlob} from '../common/bytes.mjs?v=2922f7f6';
import {applyRunEdits, baseSpansOf, uniqueNames} from '../common/edits.mjs?v=1b445f45';
import {capsFor} from '../common/charfmt.mjs?v=a7f94eec';
import {groupByPara, withPictures, blobOf, normalizePictures, Undo} from '../common/pictures.mjs?v=0b19a581';
import {applyPictureEdits, applyZOrder, paraIndex} from './hwp-pic-edit.mjs?v=0';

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
// {id, fmt: SPANS} sets character formatting: each touched run gets a (new or reused) charShape = the old one + the delta;
// hwpx-writer.mjs writes every charShape as an hh:charPr (a new font gets an entry in every language's font list).
export const fmtCaps = capsFor('hwp');
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
function fontIndex(m, name) {
  let at = m.fonts.indexOf(name);
  if (at < 0) { m.fonts.push(name); at = m.fonts.length - 1; }
  if (!m.fontLangs) return {face: at};
  // fontLangs lists are slices of fonts: keep them in step, one entry per language group
  const faces = m.fontLangs.map(l => { let i = l.indexOf(name); if (i < 0) { l.push(name); i = l.length - 1; } return i; });
  return {face: faces[0], faces};
}
function charShapeFor(m, base, d) {
  const c = {...base, faces: base.faces ? [...base.faces] : undefined};
  c.from = base.from ?? Math.max(0, m.charShapes.indexOf(base)); // the original character shape this one is derived from (the HWP writer copies its record)
  if (!c.faces) delete c.faces;
  for (const k of ['bold', 'italic', 'underline', 'strike']) if (typeof d[k] === 'boolean') c[k] = d[k];
  if (d.size !== undefined) c.height = Math.round(d.size * 100);
  if (d.color !== undefined) c.color = d.color === 'auto' ? '#000000' : d.color;
  if (d.font !== undefined) { const f = fontIndex(m, d.font); c.face = f.face; if (f.faces) c.faces = f.faces; }
  const cache = m._csCache || (m._csCache = new Map()), key = JSON.stringify(c);
  let at = cache.get(key);
  if (at === undefined) { const i = m.charShapes.findIndex(x => JSON.stringify(x) === key); if (i >= 0) at = i; else { m.charShapes.push(c); at = m.charShapes.length - 1; } cache.set(key, at); }
  return at;
}
export const applyEdits = (model, edits) => applyRunEdits(model, edits, {Err: HwpError, runKey: 'runs', apply: (r, d) => { r.cs = charShapeFor(model, model.charShapes[r.cs | 0] || model.charShapes[0], d); }});
// Font name of charShape `c` for text `s`: the Hangul face for Korean text, else the Latin one.
const faceName = (m, c, s) => { const li = HANGUL.test(s) ? 0 : 1; const l = m.fontLangs && c.faces ? m.fontLangs[li] : null; return (l && l[c.faces[li]]) || m.fonts[c.face]; };
// The existing formatting of paragraph `id` as SPANS over its text.
export function baseSpans(model, id) {
  const p = model.paras.find(q => q.id === id); if (!p) return [];
  return baseSpansOf(p.runs, r => {
    const c = model.charShapes[r.cs | 0]; if (!c) return null;
    const d = {bold: !!c.bold, italic: !!c.italic, underline: !!c.underline, strike: !!c.strike, size: c.height > 0 ? c.height / 100 : 10, color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color.toLowerCase() : 'auto'};
    const f = faceName(model, c, r.s); if (f) d.font = f;
    return d;
  });
}
export const fonts = model => uniqueNames(model.fontLangs ? model.fontLangs.flat() : model.fonts);
// Save As HWP (a normal .hwp patched from the source; the shared Save box can turn it into a distribution document): see hwp-write.mjs.
export const HWP_MIME = 'application/x-hwp';
export const extraFormats = [{value: 'hwp', label: 'Save as HWP (new file)'}];
// The Save As choices: an unlocked distribution document is offered as HWP first (it keeps its protection by default).
export const formatList = model => model?.dist ? [{value: 'hwp', label: 'Save as HWP (distribution document)'}, {value: outputExt, label: 'Save as HWPX (new file)'}] : [{value: outputExt, label: 'Save as HWPX (new file)'}, ...extraFormats];
/**
 * Pictures added by the user: save(model, {pictures}) / saveChunks(model, {pictures}) (see ../common/pictures.mjs), written to the .hwpx.
 * at = {kind:'flow', para:'<section>:<n>', after, page?, x?, y?}. With page/x/y the picture is a floating hp:pic inside a run of the anchor
 * paragraph (treatAsChar=0, vertRelTo/horzRelTo=PAPER, offsets = x/y pt * 100 in HWPUNIT, textWrap=IN_FRONT_OF_TEXT; Hancom shows it on the page the
 * anchor paragraph is on, so `page` itself is not stored). Without them it is an inline picture (treatAsChar=1) in a new paragraph before / after
 * the anchor paragraph. The image goes to BinData/ and the manifest. The model is left unchanged. Not available for "Save as HWP" (binary).
 */
function addPictures(model, pics, undo, made) {
  const groups = groupByPara(pics);
  const {home, outerOf} = paraIndex(model);   // outerOf: paragraph inside a table cell -> the top-level paragraph that holds the table
  let n = 0;
  const keys = [];
  undo.add(() => { for (const k of keys) model.bin.delete(k); });
  const run = (p, float) => {
    const key = 'user' + n++;
    model.bin.set(key, {ext: p.ext === 'jpeg' ? 'jpg' : 'png', blob: new Blob([p.bytes], {type: p.mime})});
    keys.push(key);
    const r = {pic: {bin: key, w: Math.round(p.w * 100), h: Math.round(p.h * 100), ...(p.crop ? {crop: p.crop} : {}), ...(float ? {float: {x: Math.round(p.at.x * 100), y: Math.round(p.at.y * 100)}} : {})}};
    if (p.key && made) made.set(p.key, r);
    return r;
  };
  for (const [para, g] of groups) {
    const h = home.get(para);
    if (!h) throw new HwpError('id', 'Unknown paragraph ' + para + '.');
    const mk = (p) => ({t: 'p', ps: 0, cs0: 0, runs: [run(p, false)]});
    if (g.before.length) undo.insert(h[0], h[1], false, g.before.map(mk));
    if (g.after.length) undo.insert(h[0], h[1], true, g.after.map(mk));
    if (g.float.length) {
      const added = g.float.map(p => run(p, true));
      // a picture floating on the page is kept by the page, not by a table cell (HWP viewers drop page-anchored objects inside a cell)
      const host = outerOf.get(para) || h[1];
      host.runs.push(...added);
      undo.add(() => { for (const r of added) { const i = host.runs.indexOf(r); if (i >= 0) host.runs.splice(i, 1); } });
    }
  }
}
export async function* saveChunks(model, opts) {
  if (opts?.format === 'hwp') {
    if (opts.pictures?.length) throw new HwpError('format', 'Pictures can be added when saving as HWPX, not as HWP.');
    yield await (await import('./hwp-write.mjs')).writeHwp(model, opts); return;
  }
  const edits = opts?.edits;
  if (!edits?.pictures?.length && !edits?.zorder?.length) {
    // a new picture's crop and its key (picture-editing contract) ride along with the normalized record, by position
    const src = opts?.pictures;
    yield* withPictures(model, src, (m, pics, undo) => { if (src) pics.forEach((q, i) => { if (src[i]?.crop) q.crop = src[i].crop; if (src[i]?.key) q.key = src[i].key; }); addPictures(m, pics, undo); }, () => hwpxChunks(model, opts));
    return;
  }
  // edits of pictures the file already holds (see hwp-pic-edit.mjs), then the new pictures, then the stacking order; the model is restored afterwards
  const undo = new Undo(), made = new Map(), src = opts.pictures || [], pics = normalizePictures(src);
  try {
    applyPictureEdits(model, edits, undo);
    pics.forEach((q, i) => { if (src[i]?.crop) q.crop = src[i].crop; if (src[i]?.key) q.key = src[i].key; });
    if (pics.length) addPictures(model, pics, undo, made);
    applyZOrder(model, edits.zorder, made, undo);
    yield* hwpxChunks(model, opts);
  } finally { undo.run(); }
}
export const save = (model, opts) => blobOf(saveChunks(model, opts), outputMime);
export {numberParas};
