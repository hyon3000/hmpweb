// Edits of pictures a text-family file already holds (docs/picture-editing.md, section 4): html / md source -> resize, crop, delete, move.
// The N-th picture of the source is named 'h<N>' (html: the N-th <img> tag) or 'm<N>' (md: the N-th ![](...) or <img>); pic-scan/flow.mjs numbers them the same way.
// Nothing is parsed with a DOM: the source text is scanned once, and every change is a text replacement on the ORIGINAL text, so a file keeps its
// encoding, line endings and every byte that is not part of an edited picture. New pictures (text-pictures.mjs) are inserted in the same pass.
import { RebuildError } from '../common/bytes.mjs?v=2922f7f6';
import { normCrop } from '../common/pictures.mjs?v=dcad9cdb';

const err = (code, msg) => new RebuildError(code, msg);
const px = (pt) => Math.max(1, Math.round(pt * 96 / 72));
export const attrEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
const q4 = (v) => String(Math.round(v * 10000) / 10000);

/** <span data-hmp-crop="l,t,r,b" style="overflow:hidden ...">…<img …></span>: the seen size is wPt x hPt; `img` is the <img> tag text (its own size attributes are replaced). */
export function cropWrap(img, wPt, hPt, crop) {
  const c = normCrop(crop), w = px(wPt), h = px(hPt);
  if (!c) return sizeTag(img, w, h);
  const fw = Math.round(w / (1 - c.l - c.r)), fh = Math.round(h / (1 - c.t - c.b));
  const tag = restyle(img, { width: fw + 'px', height: fh + 'px', 'max-width': 'none', display: 'block', margin: `${-Math.round(c.t * fh)}px 0 0 ${-Math.round(c.l * fw)}px` }, true);
  return `<span data-hmp-crop="${q4(c.l)},${q4(c.t)},${q4(c.r)},${q4(c.b)}" data-hmp-size="${w},${h}" style="display:inline-block;overflow:hidden;vertical-align:bottom;width:${w}px;height:${h}px">${tag}</span>`;
}
const ATTR = /([^\s=\/>"']+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?/g;
function parseTag(tag) {
  const m = /^<(img)\b([\s\S]*?)(\/?)>$/i.exec(tag); if (!m) return null;
  const attrs = []; let a; ATTR.lastIndex = 0;
  while ((a = ATTR.exec(m[2]))) { let v = a[2]; if (v !== undefined && /^["']/.test(v)) v = v.slice(1, -1); attrs.push({ name: a[1], value: v }); }
  return { attrs, self: m[3] };
}
const showTag = (p) => '<img' + p.attrs.map((a) => ' ' + a.name + (a.value === undefined ? '' : '="' + String(a.value).replace(/"/g, '&quot;') + '"')).join('') + (p.self ? ' /' : '') + '>';
const cssParse = (s) => String(s || '').split(';').map((d) => d.trim()).filter(Boolean);
/** Sets CSS properties in the style attribute (and drops the width / height attributes when `dropSize`). */
function restyle(tag, props, dropSize, clearCrop) { // clearCrop: take out what cropWrap put on the picture itself
  const p = parseTag(tag); if (!p) return tag;
  if (dropSize) p.attrs = p.attrs.filter((a) => !/^(width|height)$/i.test(a.name));
  const st = p.attrs.find((a) => /^style$/i.test(a.name)), gone = (d) => Object.keys(props).includes(d.split(':')[0].trim().toLowerCase()) || (dropSize && /^(width|height)\s*:/i.test(d)) || (clearCrop && /^(width|height|max-width|display|margin)\s*:/i.test(d));
  const decl = cssParse(st?.value).filter((d) => !gone(d));
  for (const [k, v] of Object.entries(props)) decl.push(`${k}:${v}`);
  if (st) { st.value = decl.join(';'); if (!st.value) p.attrs.splice(p.attrs.indexOf(st), 1); } else if (decl.length) p.attrs.push({ name: 'style', value: decl.join(';') });
  return showTag(p);
}
/** The tag with width / height attributes (px) and no width / height in its style. */
function sizeTag(tag, w, h) {
  const p = parseTag(tag); if (!p) return tag;
  p.attrs = p.attrs.filter((a) => !/^(width|height)$/i.test(a.name));
  const st = p.attrs.find((a) => /^style$/i.test(a.name));
  if (st) { st.value = cssParse(st.value).filter((d) => !/^(width|height|max-width|max-height)\s*:/i.test(d)).join(';'); if (!st.value) p.attrs.splice(p.attrs.indexOf(st), 1); }
  p.attrs.push({ name: 'width', value: String(w) }, { name: 'height', value: String(h) });
  return showTag(p);
}

// ---- finding the pictures --------------------------------------------------------------------------------------------------------
const SKIP = /<!--[\s\S]*?-->|<(script|style|textarea|title|noscript|svg|template)\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\1\s*>/gi;
const IMG_TAG = /<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
const WRAP_OPEN = /<span\b[^>]*\bdata-hmp-crop\s*=\s*"([^"]*)"[^>]*>\s*$/i;
const attrOf = (tag, name) => { const p = parseTag(tag); const a = p?.attrs.find((x) => x.name.toLowerCase() === name); return a ? a.value ?? '' : null; };
/** The wrapper this module writes around a cropped picture, when `text` has one around [start, end). */
function wrapperAround(text, start, end) {
  const before = text.slice(Math.max(0, start - 600), start), mo = WRAP_OPEN.exec(before);
  if (!mo) return null;
  const mc = /^\s*<\/span>/i.exec(text.slice(end, end + 40)); if (!mc) return null;
  const cr = mo[1].split(',').map(Number); if (cr.length !== 4 || cr.some((v) => !Number.isFinite(v))) return null;
  return { start: start - (before.length - mo.index), end: end + mc[0].length, crop: { l: cr[0], t: cr[1], r: cr[2], b: cr[3] } };
}
const inRanges = (ranges, i) => ranges.some(([a, b]) => i >= a && i < b);
function skipRanges(text) { const out = []; let m; SKIP.lastIndex = 0; while ((m = SKIP.exec(text))) out.push([m.index, m.index + m[0].length]); return out; }

export function htmlImages(text) {
  const skip = skipRanges(text), out = []; let m; IMG_TAG.lastIndex = 0;
  while ((m = IMG_TAG.exec(text))) {
    if (inRanges(skip, m.index)) continue;
    const start = m.index, end = start + m[0].length, wrap = wrapperAround(text, start, end);
    out.push({ n: out.length, id: 'h' + out.length, start, end, tag: m[0], src: attrOf(m[0], 'src') || '', wrap });
  }
  return out;
}
const MD_IMG = /!\[((?:[^\[\]\\]|\\.|\[[^\]]*\])*)\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'))?\s*\)/g;
function mdSkip(text) { // fenced code, inline code, comments
  const out = []; const re = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[`~]*[ \t]*(?=\n|$)|$(?![\s\S]))|(`+)[^`\n]+?\2(?!`)|<!--[\s\S]*?-->/gm; let m;
  while ((m = re.exec(text))) { out.push([m.index, m.index + m[0].length]); if (m[0].length === 0) re.lastIndex++; }
  return out;
}
export function mdImages(text) {
  const skip = mdSkip(text), found = []; let m;
  MD_IMG.lastIndex = 0;
  while ((m = MD_IMG.exec(text))) if (!inRanges(skip, m.index)) found.push({ start: m.index, end: m.index + m[0].length, kind: 'md', alt: m[1].replace(/\\(.)/g, '$1'), src: m[2][0] === '<' ? m[2].slice(1, -1) : m[2], title: m[3] ? m[3].slice(1, -1) : '', tag: m[0] });
  IMG_TAG.lastIndex = 0;
  while ((m = IMG_TAG.exec(text))) if (!inRanges(skip, m.index)) { const start = m.index, end = start + m[0].length; found.push({ start, end, kind: 'html', alt: attrOf(m[0], 'alt') || '', src: attrOf(m[0], 'src') || '', tag: m[0], wrap: wrapperAround(text, start, end) }); }
  found.sort((a, b) => a.start - b.start);
  return found.map((f, i) => ({ ...f, n: i, id: 'm' + i }));
}

// ---- edits -----------------------------------------------------------------------------------------------------------------------
/** The range to cut when a picture goes: its wrapper, and the <p> / <a> that holds nothing else. */
function cutRange(text, im) {
  let s = im.wrap ? im.wrap.start : im.start, e = im.wrap ? im.wrap.end : im.end;
  for (const name of ['a', 'p']) {
    const before = text.slice(Math.max(0, s - 400), s), mo = new RegExp('<' + name + '\\b[^>]*>\\s*$', 'i').exec(before), mc = new RegExp('^\\s*</' + name + '\\s*>', 'i').exec(text.slice(e, e + 60));
    if (mo && mc) { s -= before.length - mo.index; e += mc[0].length; }
  }
  return [s, e];
}
/**
 * -> { ops: [{pos, end, str, phase}] (replacements / cuts on the original text), moves: [{para, after, str}] (pieces to insert at a place, see text-pictures.mjs) }
 * kind 'html' | 'md'; list = the 'img:' edit values { id, width, height, crop, at?, deleted? } (width / height in pt).
 */
export function existingOps(kind, text, list, { byteToChar } = {}) {
  const ops = [], moves = [];
  if (!list?.length) return { ops, moves };
  const all = kind === 'html' ? htmlImages(text) : mdImages(text), byId = new Map(all.map((i) => [i.id, i]));
  // md pictures named by their place in the file: 'b<byte offset>' (UTF-8 and other byte encodings) or 'c<character offset>' -> the picture that starts there
  const byPlace = (id) => {
    const m = /^([bc])(\d+)$/.exec(id); if (!m || kind !== 'md') return null;
    const at = m[1] === 'b' ? (byteToChar ? byteToChar(+m[2]) : +m[2]) : +m[2];
    let best = null; for (const i of all) if (!best || Math.abs(i.start - at) < Math.abs(best.start - at)) best = i;
    return best && Math.abs(best.start - at) <= 8 ? best : null;
  };
  for (const e of list) {
    const im = byId.get(String(e.id)) || byPlace(String(e.id));
    if (!im) throw err('id', 'A picture in this file could not be found any more. Reopen the file and try again.');
    const [cs, ce] = cutRange(text, im);
    if (e.deleted) { ops.push({ pos: cs, end: ce, str: '', phase: 0 }); continue; }
    const w = Number.isFinite(e.width) && e.width > 0 ? e.width : null, h = Number.isFinite(e.height) && e.height > 0 ? e.height : null;
    const crop = normCrop(e.crop);
    let piece;                     // the picture as it is after the edit
    let base = im.kind === 'md' ? mdToHtmlTag(im) : im.wrap ? restyle(im.tag, {}, false, true) : im.tag;
    if (w && h) piece = cropWrap(base, w, h, crop);
    else if (crop) throw err('range', 'This picture cannot be cropped here.');
    else piece = im.wrap ? im.wrap && text.slice(im.wrap.start, im.wrap.end) : (im.kind === 'md' ? im.tag : im.tag);
    const resized = !!(w && h);
    if (e.at && e.at.para != null) { // move: out of its place, in as its own paragraph at the drop point
      ops.push({ pos: cs, end: ce, str: '', phase: 0 });
      moves.push({ para: e.at.para, after: !!e.at.after, str: kind === 'md' ? (resized || im.kind === 'html' ? piece : im.tag) : piece });
      continue;
    }
    if (!resized && !im.wrap) continue;                   // nothing changed
    const [rs, re] = im.wrap ? [im.wrap.start, im.wrap.end] : [im.start, im.end];
    ops.push({ pos: rs, end: re, str: piece, phase: 0 });
  }
  return { ops, moves };
}
/** A markdown picture ![alt](src "title") as an <img> tag (a size or a crop needs HTML). */
export function mdToHtmlTag(im) {
  if (im.kind === 'html') return im.tag;
  return `<img src="${attrEsc(im.src)}" alt="${attrEsc(im.alt)}"${im.title ? ` title="${attrEsc(im.title)}"` : ''}>`;
}
