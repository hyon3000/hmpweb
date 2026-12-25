// Put pictures into the XML package formats (Word, PowerPoint, OpenDocument, HWPX) and into flat ODF files.
// Pure functions over part bytes (no DOM, no zip): the caller gives getPart(name) and writes the returned parts with writePatched
// (doc-edit-zip.mjs adds entries for names the package does not have yet). Nothing is re-encoded: PNG / JPEG bytes go in as they are.
// Paragraphs are found with the SAME scan as the text editor (doc-edit-xml.mjs); ids are "<part index>:<paragraph number>".
//
// Picture = { image: { bytes, mime: 'image/png' | 'image/jpeg', pxWidth, pxHeight, name }, width, height (pt),
//             at: { kind: 'flow', para, after, page?, x?, y? } | { kind: 'page', page, x, y } | { kind: 'cell', sheet, row, col, dx, dy } }
import { FORMATS, scan, cloneParagraph } from './doc-edit-xml.mjs?v=b8506a69';
import { EMU_PER_PT } from './office-region/office-units.mjs?v=effa3dc7';
import { resolvePart, relPart } from './office-region/ooxml-parts.mjs?v=328752b0';
import { hwpPicXml } from './rebuild/hwp/hwpx-pic.mjs?v=9d964a0f';
import { openHwpxPackage } from './office-region/hwpx-package.mjs?v=b27fa239';

export class PictureError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, msg) => { throw new PictureError(code, msg); };
export const KINDS = ['docx', 'pptx', 'odf', 'hwpx', 'odg'];

// ---- small helpers --------------------------------------------------------------------------------------------------------
const NS = {
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture', r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0', xlink: 'http://www.w3.org/1999/xlink',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0', fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0', text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0', office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0', manifest: 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0',
  hp: 'http://www.hancom.co.kr/hwpml/2011/paragraph', hc: 'http://www.hancom.co.kr/hwpml/2011/core',
};
const REL_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v, d = 3) => String(+(+v).toFixed(d));
const emu = pt => Math.round(pt * EMU_PER_PT), hwp = pt => Math.round(pt * 100), ptStr = pt => num(pt) + 'pt';
const dec8 = new TextDecoder('utf-8', { ignoreBOM: true }), enc8 = new TextEncoder();
const utf16of = b => (b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : null);
function encodeUtf16(s, kind) {
  const out = new Uint8Array(2 + 2 * s.length), le = kind === 'utf-16le';
  out[0] = le ? 0xff : 0xfe; out[1] = le ? 0xfe : 0xff;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[2 + 2 * i + (le ? 0 : 1)] = c & 255; out[2 + 2 * i + (le ? 1 : 0)] = c >> 8; }
  return out;
}
// The first element's start tag (the root): make sure the prefixes we write are declared there.
function ensureNs(xml, prefixes) {
  const m = /<(?![?!])[\w:.-]+(?:"[^"]*"|'[^']*'|[^>"'])*>/.exec(xml);
  if (!m) return xml;
  let add = '';
  for (const p of prefixes) if (!new RegExp('\\sxmlns:' + p + '\\s*=').test(m[0])) add += ` xmlns:${p}="${NS[p]}"`;
  if (!add) return xml;
  const selfClosed = m[0].endsWith('/>'), cut = m.index + m[0].length - (selfClosed ? 2 : 1);
  return xml.slice(0, cut) + add + xml.slice(cut);
}
const maxNum = (xml, re) => { let n = 0, m; const g = new RegExp(re.source, 'g'); while ((m = g.exec(xml))) n = Math.max(n, +m[1] || 0); return n; };
function relPath(from, to) {   // relative path of part `to` seen from part `from`
  const f = from.split('/').slice(0, -1), t = to.split('/');
  let i = 0; while (i < f.length && i < t.length - 1 && f[i] === t[i]) i++;
  return '../'.repeat(f.length - i) + t.slice(i).join('/');
}
function applyInserts(xml, ins) {   // [{ at, text }] -> new xml (stable for equal positions)
  const list = ins.map((x, k) => ({ ...x, k })).sort((a, b) => a.at - b.at || a.k - b.k);
  let out = '', pos = 0;
  for (const x of list) { out += xml.slice(pos, x.at) + x.text; pos = x.at; }
  return out + xml.slice(pos);
}
const closeLen = p => p.name.length + 3;   // "</name>"

// ---- picture checks ------------------------------------------------------------------------------------------------------
function checkPicture(p) {
  const img = p?.image, b = img?.bytes;
  if (!(b instanceof Uint8Array) || b.length < 8) fail('bad-image', 'This picture could not be read. Please try another PNG or JPEG file.');
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a, jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (!(png && img.mime === 'image/png') && !(jpg && img.mime === 'image/jpeg')) fail('bad-image', 'Only PNG and JPEG pictures can be added. Please choose another file.');
  if (!(p.width > 0 && p.height > 0 && p.width <= 20000 && p.height <= 20000)) fail('bad-size', 'The picture size is not valid.');
  const at = p.at;
  if (!at || !['flow', 'page', 'cell'].includes(at.kind)) fail('bad-place', 'Please choose where to put the picture.');
  if (at.kind === 'page' && !(Number.isInteger(at.page) && at.page >= 0 && Number.isFinite(at.x) && Number.isFinite(at.y))) fail('bad-place', 'Please drop the picture on a page.');
  if (at.kind === 'flow' && at.para == null && !pageAnchored(at)) fail('bad-place', 'Please drop the picture next to some text.');
}
// A flow picture with no paragraph (the view could not name one) but with a page and a place is anchored to the page itself.
const pageAnchored = at => Number.isInteger(at.page) && at.page >= 0 && Number.isFinite(at.x) && Number.isFinite(at.y);
export const extOf = img => (img.mime === 'image/png' ? 'png' : 'jpg');

// canPlace(kind, at, info?) -> { ok, reason }. `info.pages` (number of slides / drawing pages) lets the UI refuse a page that does not exist.
export function canPlace(kind, at, info = {}) {
  const no = reason => ({ ok: false, reason });
  if (!KINDS.includes(kind)) return no('This kind of document cannot take pictures here.');
  if (!at || typeof at !== 'object') return no('Please choose where to put the picture.');
  if (at.kind === 'cell') return no('Cells belong to spreadsheets, not to this document.');
  if (at.kind === 'page') {
    if (!Number.isInteger(at.page) || at.page < 0 || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return no('Please drop the picture on a page.');
    if (kind === 'docx' || kind === 'hwpx') return no('Drop the picture next to a paragraph of the page.');
    if (Number.isInteger(info.pages) && at.page >= info.pages) return no('That page does not exist.');
    return { ok: true };
  }
  if (at.kind === 'flow') {
    if (!(at.para == null && pageAnchored(at)) && (at.para == null || !/^(\d+:)?\d+$/.test(String(at.para)))) return no('Please drop the picture next to some text.');
    if (at.page != null && !(Number.isInteger(at.page) && at.page >= 0)) return no('That page does not exist.');
    if ((kind === 'pptx' || kind === 'odg') && !(Number.isFinite(at.x) && Number.isFinite(at.y))) return no('Please drop the picture on the slide.');
    return { ok: true };
  }
  return no('Please choose where to put the picture.');
}

// ---- builders other modules reuse ------------------------------------------------------------------------------------------
// DrawingML picture. style 'pptx': <p:pic> (slide shape tree); 'graphic': <pic:pic> (inside a:graphicData, Word drawings); 'xdr': <xdr:pic> (Excel drawing anchors).
// crop = { l, t, r, b }: shares of the picture's full width / height cut away from each side (docs/picture-editing.md). null when not cropped.
export const cropOf = c => { if (!c) return null; const v = k => Math.max(0, Math.min(0.95, +c[k] || 0)); const o = { l: v('l'), t: v('t'), r: v('r'), b: v('b') }; return o.l || o.t || o.r || o.b ? o : null; };
export const srcRectXml = c => { const o = cropOf(c); return o ? `<a:srcRect l="${Math.round(o.l * 1e5)}" t="${Math.round(o.t * 1e5)}" r="${Math.round(o.r * 1e5)}" b="${Math.round(o.b * 1e5)}"/>` : ''; };
export function dmlPicXml({ style = 'graphic', id, name, descr = '', rid, x = 0, y = 0, cx, cy, crop }) {
  const src = srcRectXml(crop);
  const xfrm = `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
  const blip = `<a:blip xmlns:r="${NS.r}" r:embed="${esc(rid)}"/>${src}<a:stretch><a:fillRect/></a:stretch>`;
  if (style === 'xdr') return `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="${esc(name)}" descr="${esc(descr)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${esc(rid)}"/>${src}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr>${xfrm}</xdr:spPr></xdr:pic>`;   // inside an Excel drawing anchor (the anchor declares xdr, a and r)
  if (style === 'pptx') return `<p:pic xmlns:p="${NS.p}" xmlns:a="${NS.a}"><p:nvPicPr><p:cNvPr id="${id}" name="${esc(name)}" descr="${esc(descr)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill>${blip}</p:blipFill><p:spPr>${xfrm}</p:spPr></p:pic>`;
  return `<pic:pic xmlns:pic="${NS.pic}" xmlns:a="${NS.a}"><pic:nvPicPr><pic:cNvPr id="${id}" name="${esc(name)}" descr="${esc(descr)}"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill>${blip}</pic:blipFill><pic:spPr>${xfrm}</pic:spPr></pic:pic>`;
}
// ODF frame with a picture. href: package path (Pictures/x.png) or { base64, mime } for flat ODF.
// anchor: 'as-char' | 'paragraph' | 'page' (page = 1-based number) | 'cell' | 'draw' (a shape on a slide / drawing page; no text:anchor-type).
export function odfFrameXml({ href, base64, name, styleName, anchor = 'as-char', page, x, y, w, h, zIndex }) {
  const a = anchor === 'draw' ? '' : ` text:anchor-type="${anchor}"` + (anchor === 'page' ? ` text:anchor-page-number="${page}"` : '');
  const pos = x != null && y != null ? ` svg:x="${ptStr(x)}" svg:y="${ptStr(y)}"` : '';
  const z = zIndex != null ? ` draw:z-index="${zIndex}"` : '';
  const layer = anchor === 'draw' ? ' draw:layer="layout"' : '';
  const img = base64 != null
    ? `<draw:image><office:binary-data>${base64}</office:binary-data></draw:image>`
    : `<draw:image xlink:href="${esc(href)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`;
  return `<draw:frame${styleName ? ` draw:style-name="${esc(styleName)}"` : ''} draw:name="${esc(name)}"${a}${layer}${pos} svg:width="${ptStr(w)}" svg:height="${ptStr(h)}"${z}>${img}</draw:frame>`;
}
// The automatic graphic style a frame needs. 'front' = in front of the text at its page position; 'inline' = a character.
// crop: the image's own size in pt (iw, ih) + the shares cut away -> fo:clip="rect(top right bottom left)" in absolute lengths of the image's own size (ODF).
// The pixel density written in the image file (PNG pHYs, JPEG JFIF): LibreOffice sizes an image's own area from it (measured: 72 dpi -> 1 px = 1 pt,
// 300 dpi -> 1 px = 0.24 pt, none / unusable -> 96 dpi). Returns { x, y } in dpi.
export function imageDpi(bytes) {
  const d = { x: 96, y: 96 }, b = bytes, ok = v => Number.isFinite(v) && v >= 1 && v < 100000;
  if (!b || b.length < 32) return d;
  if (b[0] === 0x89 && b[1] === 0x50) {   // PNG: walk the chunks up to the first IDAT
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let i = 8; i + 12 <= b.length;) {
      const len = dv.getUint32(i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      if (type === 'pHYs' && len >= 9 && b[i + 16] === 1) { const x = dv.getUint32(i + 8) * 0.0254, y = dv.getUint32(i + 12) * 0.0254; return { x: ok(x) ? x : 96, y: ok(y) ? y : 96 }; }
      if (type === 'IDAT') break;
      i += 12 + len;
    }
  } else if (b[0] === 0xff && b[1] === 0xd8) {   // JPEG: JFIF APP0 comes first
    if (b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46 && b[8] === 0x49 && b[9] === 0x46) {
      const u = b[13], x = (b[14] << 8) | b[15], y = (b[16] << 8) | b[17], k = u === 1 ? 1 : u === 2 ? 2.54 : 0;
      if (k && ok(x * k) && ok(y * k)) return { x: x * k, y: y * k };
    }
  }
  return d;
}
export const odfClip = (crop, iw, ih) => { const o = cropOf(crop); return o && iw > 0 && ih > 0 ? ` fo:clip="rect(${ptStr(o.t * ih)}, ${ptStr(o.r * iw)}, ${ptStr(o.b * ih)}, ${ptStr(o.l * iw)})"` : ''; };
export function odfGraphicStyleXml(name, mode, clip = '') {
  const props = mode === 'front'
    ? 'style:wrap="run-through" style:run-through="foreground" style:number-wrapped-paragraphs="no-limit" style:vertical-pos="from-top" style:vertical-rel="page" style:horizontal-pos="from-left" style:horizontal-rel="page" draw:stroke="none" draw:fill="none"'
    : mode === 'inline' ? 'style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline" style:horizontal-pos="center" style:horizontal-rel="paragraph" draw:stroke="none" draw:fill="none"'
    : mode === 'cell' ? 'style:wrap="run-through" style:run-through="foreground" style:vertical-pos="from-top" style:vertical-rel="paragraph" style:horizontal-pos="from-left" style:horizontal-rel="paragraph" draw:stroke="none" draw:fill="none"'
    : 'draw:stroke="none" draw:fill="none"';
  return `<style:style style:name="${esc(name)}" style:family="graphic"><style:graphic-properties ${props}${clip}/></style:style>`;
}
export { hwpPicXml, align as alignParagraphs };

// ---- save context -------------------------------------------------------------------------------------------------------
async function collect(it) { const parts = []; let n = 0; for await (const c of it) { parts.push(c); n += c.length; } const b = new Uint8Array(n); let o = 0; for (const c of parts) { b.set(c, o); o += c.length; } return b; }
function makeCtx(kind, getPart, opts) {
  const out = new Map(), wide = new Map(), cache = new Map(), media = new Map(), names = opts.names ? new Set(opts.names) : null;
  const sourceOf = name => {   // the chunks of a part as it is NOW (a snapshot of what `out` holds at this moment)
    const v = out.has(name) ? out.get(name) : undefined;
    return async function* () {
      if (v === null) return;
      if (typeof v === 'function') { yield* v(); return; }
      if (v !== undefined) { yield v; return; }
      const it = opts.chunks?.(name); if (it) { yield* it; return; }
      const b = await getPart(name); if (b) yield b;
    };
  };
  const ctx = {
    kind, opts, out, added: [],
    async bytes(name) { if (out.has(name)) { const v = out.get(name); return typeof v === 'function' ? await collect(v()) : v; } const b = await getPart(name); return b || null; },
    // Streaming for huge parts (docs/picture-editing.md section 6, item 19): the bytes of a part in pieces, and a replacement that is produced in pieces.
    partChunks(name) { return sourceOf(name)(); },
    // fn(prev): prev() = the chunks of the part as they were when this replacement was set (a replacement that reads the part again must use it, not partChunks, which now returns the replacement)
    setPartStream(name, fn) { const prev = sourceOf(name); cache.delete(name); wide.delete(name); out.set(name, () => fn(prev)); },   // a part removed by a picture edit is null in `out`
    async text(name) {   // current text of a part (after text edits and after our own changes), null when missing
      if (cache.has(name)) return cache.get(name);
      const b = await ctx.bytes(name); if (!b) return null;
      const w = utf16of(b); if (w) wide.set(name, w);
      const t = (w ? new TextDecoder(w) : dec8).decode(b); cache.set(name, t); return t;
    },
    put(name, xml) { cache.set(name, xml); out.set(name, wide.has(name) ? encodeUtf16(xml, wide.get(name)) : enc8.encode(xml)); },
    async exists(name) { if (out.has(name)) return out.get(name) !== null; if (names) return names.has(name); return !!(await getPart(name)); },
    async addMedia(dir, img) {   // the same picture twice in one save: one media part
      if (media.has(img.bytes)) return media.get(img.bytes);
      let k = 1, n; do n = `${dir}hmpimg${k++}.${extOf(img)}`; while (await ctx.exists(n));
      out.set(n, img.bytes); media.set(img.bytes, n); return n;
    },
    async addRel(partName, target) {   // OPC relationship from part to target part -> rId
      const rn = relPart(partName); let x = await ctx.text(rn);
      if (x === null) x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
      const t = relPath(partName, target), ex = new RegExp(`<Relationship\\b[^>]*\\sTarget="${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`).exec(x);
      if (ex && ex[0].includes(REL_IMAGE)) { const m = /\sId="([^"]+)"/.exec(ex[0]); if (m) return m[1]; }
      const id = 'rId' + (maxNum(x, /\sId="rId(\d+)"/) + 1);
      const rel = `<Relationship Id="${id}" Type="${REL_IMAGE}" Target="${esc(t)}"/>`;
      x = /<\/Relationships\s*>/.test(x) ? x.replace(/<\/Relationships\s*>/, rel + '</Relationships>') : x.replace(/<Relationships\b([^>]*)\/>/, `<Relationships$1>${rel}</Relationships>`);
      ctx.put(rn, x); return id;
    },
    async contentType(ext, mime) {
      const n = '[Content_Types].xml', x = await ctx.text(n); if (x === null) fail('bad-package', 'This document is missing its content list, so pictures cannot be added.');
      if (new RegExp(`<Default\\b[^>]*\\sExtension="${ext}"`, 'i').test(x)) return;
      const d = `<Default Extension="${ext}" ContentType="${mime}"/>`, m = /<Types\b[^>]*?(\/?)>/.exec(x);
      if (!m) fail('bad-package', 'This document is missing its content list, so pictures cannot be added.');
      ctx.put(n, m[1] ? x.replace(m[0], m[0].slice(0, -2) + '>' + d + '</Types>') : x.slice(0, m.index + m[0].length) + d + x.slice(m.index + m[0].length));
    },
  };
  return ctx;
}

// ---- which part holds paragraph "pi:i" ------------------------------------------------------------------------------------
async function relTargets(ctx, source) {   // Map(rId -> resolved part name) of a part's relationships
  const x = await ctx.text(relPart(source)), m = new Map(); if (!x) return m;
  for (const t of x.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\sId="([^"]*)"/.exec(t[0])?.[1], tg = /\sTarget="([^"]*)"/.exec(t[0])?.[1];
    if (!id || !tg || /TargetMode="External"/.test(t[0])) continue;
    try { m.set(id, { name: resolvePart(source, tg), type: /\sType="([^"]*)"/.exec(t[0])?.[1] || '' }); } catch { /* escaping target: ignore */ }
  }
  return m;
}
const byNumber = names => names.map(n => [n, +/(\d+)\.xml$/i.exec(n)?.[1] || 0]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
async function hwpxPackage(ctx) {
  const zip = {
    async find(paths) { const m = new Map(); for (const p of paths) if (await ctx.bytes(p)) m.set(p, { name: p }); return m; },
    async stream(e) { return new Blob([await ctx.bytes(e.name)]).stream(); },
  };
  try { const pkg = await openHwpxPackage(zip), names = []; for (const s of pkg.sections) names.push(await pkg.resolve(s)); return { root: pkg.root, names }; } catch { /* fall back below */ }
  const names = []; for (let i = 0; i < 64; i++) { const n = `Contents/section${i}.xml`; if (await ctx.bytes(n)) names.push(n); else if (i > 0) break; }
  return { root: 'Contents/content.hpf', names };
}
// The editor's part list (names in its order). opts.parts, when given, is exactly that list.
async function partList(ctx) {
  if (ctx.opts.parts?.length) return ctx.opts.parts;
  if (ctx.kind === 'odf' || ctx.kind === 'odg') return ['content.xml'];
  if (ctx.kind === 'hwpx') return (ctx.hwpx ||= await hwpxPackage(ctx)).names;
  if (ctx.kind === 'docx') {
    const rels = [...(await relTargets(ctx, 'word/document.xml')).values()];
    const pick = re => byNumber(rels.map(r => r.name).filter(n => re.test(n)));
    const out = ['word/document.xml', ...pick(/^word\/header\d*\.xml$/), ...pick(/^word\/footer\d*\.xml$/)];
    for (const n of ['word/footnotes.xml', 'word/endnotes.xml']) if (await ctx.bytes(n)) out.push(n);
    return out;
  }
  const slides = await slideList(ctx);
  return byNumber(slides.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)));
}
// pptx: slide parts in presentation order
async function slideList(ctx) {
  const pres = ctx.opts.presentation || 'ppt/presentation.xml', x = await ctx.text(pres);
  if (x === null) fail('bad-package', 'This presentation could not be read.');
  const rels = await relTargets(ctx, pres), out = [];
  for (const m of x.matchAll(/<p:sldId\b[^>]*>/g)) { const id = /\sr:id="([^"]*)"/.exec(m[0])?.[1], r = rels.get(id); if (r) out.push(r.name); }
  if (!out.length) fail('bad-package', 'This presentation has no slides.');
  return out;
}
// Paragraphs of `name` as the editor numbered them (original) and as they are now; maps an original paragraph number to the current one.
function align(O, E) {
  const m = new Map();
  if (O.length === E.length && O.every((o, k) => o.i === E[k].i)) { O.forEach((o, k) => m.set(o.i, E[k])); return m; }
  const sig = p => p.name + '|' + p.pprRaw.replace(/\s(?:w:rsid\w*|w14:paraId|w14:textId)="[^"]*"/g, '');
  const like = (o, e) => {
    if (sig(o) !== sig(e)) return false;
    if (o.text === e.text) return true;
    const k = Math.min(6, o.text.length, e.text.length);
    return k > 0 && (e.text.startsWith(o.text.slice(0, k)) || e.text.endsWith(o.text.slice(-k)) || o.text.startsWith(e.text.slice(0, k)) || o.text.endsWith(e.text.slice(-k)));
  };
  let j = 0, prev = null;
  for (const o of O) {
    let f = -1; for (let k = j; k < E.length && k < j + 40; k++) if (like(o, E[k])) { f = k; break; }
    if (f >= 0) { m.set(o.i, E[f]); j = f + 1; prev = E[f]; }
    else if (prev) m.set(o.i, prev);   // merged into the paragraph before it
  }
  return m;
}
async function findParagraph(ctx, cfg, pic, cache) {
  const raw = pic.at.para == null && pageAnchored(pic.at) ? '0:0' : String(pic.at.para), mm = /^(?:(\d+):)?(\d+)$/.exec(raw);
  if (!mm) fail('para-missing', 'The paragraph for this picture was not found. Please try dropping it again.');
  const pi = +(mm[1] ?? 0), pn = +mm[2], parts = await partList(ctx), name = parts[pi];
  if (!name) fail('para-missing', 'The paragraph for this picture was not found. Please try dropping it again.');
  let st = cache.get(name);
  if (!st) {
    const xml = await ctx.text(name); if (xml === null) fail('no-part', 'A part of this document is missing, so the picture cannot be added there.');
    const E = scan(xml, cfg); st = { name, xml, E, map: null };
    if (ctx.opts.original) {
      const ob = await ctx.opts.original(name), O = ob ? scan((utf16of(ob) ? new TextDecoder(utf16of(ob)) : dec8).decode(ob), cfg) : null;
      if (O) { st.map = align(O, E); st.same = O.length === E.length; }
    }
    cache.set(name, st);
  }
  // a paragraph without any text (a picture alone) cannot be matched by its words: when no paragraph was added or removed, the number is still valid
  const para = (st.map ? st.map.get(pn) : null) ?? (!st.map || st.same ? st.E.find(p => p.i === pn) : null);
  if (!para && cfg === FORMATS.docx && pic.at.para == null && st.E.length === 0 && !st.synth) {
    // a document with no text at all (its paragraphs hold only pictures): the picture goes into a new empty paragraph at the end of the body
    const at = Math.max(st.xml.lastIndexOf('<w:sectPr'), -1) >= 0 ? st.xml.lastIndexOf('<w:sectPr') : st.xml.lastIndexOf('</w:body>');
    if (at >= 0) { st.xml = st.xml.slice(0, at) + '<w:p></w:p>' + st.xml.slice(at); st.map = null; st.synth = true; st.same = false;
      const q = { i: 0, text: '', locked: false, parts: [], flags: [], segs: [], a: at, ob: at + 5, b: at + 12, name: 'w:p', openRaw: '<w:p>', rich: false, pprRaw: '', rprRaw: '', runOpen: '', par: -1, sp: -1 }; st.E = [q]; return { st, para: q, pi, name }; }
  }
  if (!para) fail('para-missing', 'The paragraph for this picture was not found. Please try dropping it again.');
  return { st, para, pi, name };
}

// ---- DOCX ------------------------------------------------------------------------------------------------------------------
async function docxIds(ctx) {   // highest docPr id over every part that can hold drawings
  let n = 0; for (const p of await partList(ctx)) { const x = await ctx.text(p); if (x) n = Math.max(n, maxNum(x, /<wp:docPr\b[^>]*\sid="(\d+)"/)); }
  return n;
}
async function addDocx(ctx, pics) {
  const cache = new Map(), ins = new Map(); let id = await docxIds(ctx), z = 0;
  for (const pic of pics) {
    if (pic.at.kind !== 'flow') fail('bad-place', 'Drop the picture next to a paragraph.');
    const { st, para, name } = await findParagraph(ctx, FORMATS.docx, pic, cache);
    const media = await ctx.addMedia('word/media/', pic.image), rid = await ctx.addRel(name, media);
    await ctx.contentType(extOf(pic.image), pic.image.mime);
    const cx = emu(pic.width), cy = emu(pic.height), n = ++id, nm = 'Picture ' + n, floating = !pic.at.inline && Number.isFinite(pic.at.x) && Number.isFinite(pic.at.y);   // a pasted copy of an inline picture stays inline (contract item 20)
    const graphic = `<a:graphic xmlns:a="${NS.a}"><a:graphicData uri="${NS.pic}">${dmlPicXml({ id: n, name: pic.image.name || nm, rid, cx, cy, crop: pic.crop })}</a:graphicData></a:graphic>`;
    const locks = `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${NS.a}" noChangeAspect="1"/></wp:cNvGraphicFramePr>`;
    const docPr = `<wp:docPr id="${n}" name="${esc(nm)}" descr="${esc(pic.image.name || '')}"/>`;
    const list = ins.get(name) || ins.set(name, []).get(name);
    ctx.added.push({ key: pic.key, part: name, mark: n });
    if (floating) {
      const d = `<w:r><w:drawing><wp:anchor xmlns:wp="${NS.wp}" distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${251658240 + ++z}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(pic.at.x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(pic.at.y)}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>${docPr}${locks}${graphic}</wp:anchor></w:drawing></w:r>`;
      list.push({ at: para.b - closeLen(para), text: d });
    } else {
      const d = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="${NS.wp}" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${docPr}${locks}${graphic}</wp:inline></w:drawing></w:r></w:p>`;
      list.push({ at: pic.at.after ? para.b : para.a, text: d });
    }
    st.touched = true;
  }
  for (const [name, list] of ins) { const st = cache.get(name); ctx.put(name, applyInserts(st.xml, list)); }
}

// ---- PPTX / ODP / ODG: a shape at (x, y) on a slide or page -------------------------------------------------------------
async function addPptx(ctx, pics) {
  const slides = await slideList(ctx), cache = new Map(), ins = new Map(), nextId = new Map();
  for (const pic of pics) {
    let page, x, y;
    if (pic.at.kind === 'page') ({ page, x, y } = pic.at);
    else if (pic.at.kind === 'flow' && Number.isFinite(pic.at.x) && Number.isFinite(pic.at.y)) {   // dropped next to text of a slide: that slide, at the drop point
      const f = await findParagraph(ctx, FORMATS.pptx, pic, new Map()), k = slides.indexOf(f.name); if (k < 0) fail('para-missing', 'That text is not on a slide.');
      page = k; x = pic.at.x; y = pic.at.y;
    } else fail('bad-place', 'Please drop the picture on a slide.');
    const name = slides[page]; if (!name) fail('bad-place', 'That slide does not exist.');
    let xml = cache.get(name); if (xml === undefined) { xml = await ctx.text(name); if (xml === null) fail('no-part', 'A slide of this presentation is missing.'); cache.set(name, xml); nextId.set(name, maxNum(xml, /<p:cNvPr\b[^>]*\sid="(\d+)"/)); }
    const media = await ctx.addMedia('ppt/media/', pic.image), rid = await ctx.addRel(name, media);
    await ctx.contentType(extOf(pic.image), pic.image.mime);
    const id = nextId.get(name) + 1; nextId.set(name, id);
    const sp = dmlPicXml({ style: 'pptx', id, name: 'Picture ' + id, descr: pic.image.name || '', rid, x: emu(x), y: emu(y), cx: emu(pic.width), cy: emu(pic.height), crop: pic.crop });
    ctx.added.push({ key: pic.key, part: name, mark: id });
    (ins.get(name) || ins.set(name, []).get(name)).push(sp);
  }
  for (const [name, list] of ins) {
    const xml = cache.get(name), close = xml.lastIndexOf('</p:spTree>');
    if (close < 0) fail('bad-package', 'A slide of this presentation could not be read.');
    let at = close; if (/<\/p:extLst>\s*$/.test(xml.slice(0, close))) { const e = xml.lastIndexOf('<p:extLst', close); if (e >= 0) at = e; }
    ctx.put(name, ensureNs(xml.slice(0, at) + list.join('') + xml.slice(at), ['p', 'a', 'r']));
  }
}

// ---- ODF (odt / odp / odg and flat) ---------------------------------------------------------------------------------------
const odfStart = (xml, re) => { const m = re.exec(xml); return m ? m.index : -1; };
function addAutoStyle(xml, style) {
  const body = xml.search(/<office:body\b/), head = body >= 0 ? xml.slice(0, body) : xml;
  const close = head.lastIndexOf('</office:automatic-styles>');
  if (close >= 0) return xml.slice(0, close) + style + xml.slice(close);
  const re = /<office:automatic-styles\s*\/>/g; let last = null, m; while ((m = re.exec(head))) last = m;
  if (last) return xml.slice(0, last.index) + `<office:automatic-styles>${style}</office:automatic-styles>` + xml.slice(last.index + last[0].length);
  const at = body >= 0 ? body : xml.lastIndexOf('</');
  return xml.slice(0, at) + `<office:automatic-styles>${style}</office:automatic-styles>` + xml.slice(at);
}
function drawPages(xml) {   // [{ open, close }] positions of every draw:page (content, not master)
  const out = [], re = /<draw:page\b(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/g; let m;
  while ((m = re.exec(xml))) { if (m[1]) continue; const c = xml.indexOf('</draw:page>', re.lastIndex); if (c < 0) break; out.push({ open: m.index, close: c }); re.lastIndex = c; }
  return out;
}
// Shared by the zip (media = package path) and flat (media = base64) writers. `put(media)` -> { href } or { base64 }.
function odfPlan(xml, pics, media, o) {
  const ins = []; let styleXml = '';
  let sn = maxNum(xml, /style:name="hmpGr(\d+)"/), fn = maxNum(xml, /draw:name="HmpImage(\d+)"/), z = 100;
  const pages = o.pages ? drawPages(xml) : null;
  pics.forEach((pic, k) => {
    const m = media[k], style = 'hmpGr' + ++sn, name = 'HmpImage' + ++fn, at = pic.at, target = o.targets?.[k];
    const base = { ...m, name, styleName: style, w: pic.width, h: pic.height }, dpi = imageDpi(pic.image.bytes), clip = odfClip(pic.crop, pic.image.pxWidth * 72 / dpi.x, pic.image.pxHeight * 72 / dpi.y);
    o.added?.push({ key: pic.key, part: o.part || 'content.xml', mark: name });
    if (at.kind === 'page' || target?.slide != null) {   // a shape on a slide / drawing page
      const pg = pages?.[at.kind === 'page' ? at.page : target.slide];
      if (!pg) fail('bad-place', 'That page does not exist.');
      const x = at.kind === 'page' ? at.x : at.x ?? 36, y = at.kind === 'page' ? at.y : at.y ?? 36;
      styleXml += odfGraphicStyleXml(style, 'draw', clip);
      ins.push({ at: pg.close, text: odfFrameXml({ ...base, anchor: 'draw', x, y, zIndex: z + k }) });
    } else if (at.kind === 'cell') {
      styleXml += odfGraphicStyleXml(style, 'cell', clip);
      ins.push({ at: target.pos, text: odfFrameXml({ ...base, anchor: 'cell', x: at.dx || 0, y: at.dy || 0, zIndex: z + k }) });
    } else {
      const p = target.para, floating = !at.inline && Number.isFinite(at.x) && Number.isFinite(at.y);   // a pasted copy of an inline picture stays as-char (contract item 20)
      if (floating) {
        styleXml += odfGraphicStyleXml(style, 'front', clip);
        ins.push({ at: p.b - closeLen(p), text: odfFrameXml({ ...base, anchor: 'page', page: (at.page ?? 0) + 1, x: at.x, y: at.y, zIndex: z + k }) });
      } else {
        styleXml += odfGraphicStyleXml(style, 'inline', clip);
        ins.push({ at: at.after ? p.b : p.a, text: `<text:p>${odfFrameXml({ ...base, anchor: 'as-char', zIndex: z + k })}</text:p>` });
      }
    }
  });
  let out = applyInserts(xml, ins);
  out = addAutoStyle(out, styleXml);
  return ensureNs(out, ['office', 'text', 'draw', 'svg', 'xlink', 'style', ...(styleXml.includes('fo:clip') ? ['fo'] : []), ...(o.table ? ['table'] : [])]);
}
async function odfTargets(ctx, xml, pics, cfg, pagesMode, getCtxParas) {
  const cache = new Map(), res = [];
  for (const pic of pics) {
    if (pic.at.kind === 'page' || pic.at.kind === 'cell') { res.push(null); continue; }
    if (pagesMode === 'only-pages') fail('bad-place', 'Please drop the picture on a page.');
    const f = await getCtxParas(pic, cache);
    if (pagesMode === 'pages-too') {   // a paragraph inside a presentation / drawing: the page it is on
      const pages = drawPages(xml), k = pages.findIndex(p => f.para.a > p.open && f.para.a < p.close);
      if (k < 0) fail('para-missing', 'That text is not on a page.');
      res.push({ slide: k }); continue;
    }
    res.push({ para: f.para });
  }
  return res;
}
const isDrawing = xml => /<office:(presentation|drawing)\b/.test(xml);
async function addOdf(ctx, pics) {
  const xml = await ctx.text('content.xml'); if (xml === null) fail('bad-package', 'This document has no content part.');
  const pages = isDrawing(xml);
  if (ctx.kind === 'odg' && !pages) fail('bad-package', 'This is not a drawing.');
  const targets = await odfTargets(ctx, xml, pics, FORMATS.odf, pages ? 'pages-too' : null, (pic, c) => findParagraph(ctx, FORMATS.odf, pic, c));
  const media = [];
  for (const pic of pics) {
    const n = await ctx.addMedia('Pictures/', pic.image);
    media.push({ href: n });
    ctx.manifestAdd ||= []; if (!ctx.manifestAdd.some(x => x.n === n)) ctx.manifestAdd.push({ n, mime: pic.image.mime });
  }
  // flow targets must point into the xml we are editing (positions are of ctx.text now; nothing else changed it)
  ctx.put('content.xml', odfPlan(xml, pics, media, { pages, targets, added: ctx.added }));
  const mn = 'META-INF/manifest.xml', mx = await ctx.text(mn);
  if (mx !== null) {
    const pre = (/<(\w+):manifest\b/.exec(mx)?.[1] ?? 'manifest') + ':', entries = ctx.manifestAdd.map(a => `<${pre}file-entry ${pre}full-path="${a.n}" ${pre}media-type="${a.mime}"/>`).join('');
    ctx.put(mn, mx.replace(new RegExp(`</${pre}manifest\\s*>`), entries + `</${pre}manifest>`));
  }
}

// Flat ODF (fodt / fodp / fods / fodg): everything in one XML text; pictures as base64 binary data.
// Returns the new XML text; a Promise of it when `opts.edits` holds picture edits (pic-edit/odf.mjs applyEditsFlat).
export function addPicturesFlatOdf(xmlText, pictures, opts = {}) {
  if (typeof xmlText !== 'string' || !xmlText.includes('<office:')) fail('bad-package', 'This does not look like an OpenDocument file.');
  if (!Array.isArray(pictures)) fail('bad-place', 'No pictures were given.');
  pictures.forEach(checkPicture);
  const edits = hasPicEdits(opts.edits) ? opts.edits : null, added = [];
  if (!pictures.length && !edits) return xmlText;
  const finish = out => (edits ? editorOf('odf').then(async m => { if (typeof m.applyEditsFlat !== 'function') throw new PictureError('no-writer', MSG_EDIT_NO_WRITER); try { return await m.applyEditsFlat({ xml: out, edits, added }); } catch (e) { if (e instanceof PictureError || e?.friendly || e?.hmpFriendly || e?.code) throw e; console.debug('flat picture edits failed', e); throw new PictureError('failed', 'The picture changes could not be saved in this document.'); } }) : out);
  if (!pictures.length) return finish(xmlText);
  const pages = isDrawing(xmlText), media = pictures.map(p => ({ base64: toBase64(p.image.bytes) })), targets = [];
  let flowCache = null;
  for (const pic of pictures) {
    if (pic.at.kind === 'page') { if (!pages) fail('bad-place', 'This document has no pages to place a picture on.'); targets.push(null); continue; }
    if (pic.at.kind === 'cell') { targets.push(cellTarget(xmlText, pic.at)); continue; }
    const mm = /^(?:(\d+):)?(\d+)$/.exec(pic.at.para == null && pageAnchored(pic.at) ? '0' : String(pic.at.para));
    if (!mm) fail('para-missing', 'The paragraph for this picture was not found. Please try dropping it again.');
    flowCache ||= scan(xmlText, FORMATS.odf);
    const para = flowCache.find(p => p.i === +mm[2]); if (!para) fail('para-missing', 'The paragraph for this picture was not found. Please try dropping it again.');
    if (pages) { const pg = drawPages(xmlText), k = pg.findIndex(p => para.a > p.open && para.a < p.close); if (k < 0) fail('para-missing', 'That text is not on a page.'); targets.push({ slide: k }); }
    else targets.push({ para });
  }
  return finish(odfPlan(xmlText, pictures, media, { pages, targets, table: pictures.some(p => p.at.kind === 'cell'), added }));
}
function toBase64(b) {
  if (typeof Buffer !== 'undefined') return Buffer.from(b.buffer, b.byteOffset, b.length).toString('base64');
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s);
}
// Spreadsheet anchor: position inside the (row, col) cell of sheet `sheet`, splitting repeated empty rows / cells when needed.
// Returns { pos } for the insertion; may rewrite the xml through target.xml (unused here: repeated groups are entered, not split,
// because a frame anchored to a cell inside a repeated empty cell would repeat). Not supported inside a repeated group.
function cellTarget(xml, at) {
  const tables = [...xml.matchAll(/<table:table\b(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/g)].filter(m => !m[1]);
  const t = tables[at.sheet]; if (!t) fail('bad-place', 'That sheet does not exist.');
  const end = xml.indexOf('</table:table>', t.index), tag = /<table:table-row\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  tag.lastIndex = t.index; let row = 0, m;
  while ((m = tag.exec(xml)) && m.index < end) {
    const rep = +/table:number-rows-repeated="(\d+)"/.exec(m[1])?.[1] || 1;
    if (at.row < row + rep) {
      if (rep > 1 || m[2]) fail('bad-place', 'That row is empty and shared; put the picture on a filled cell.');
      const rowEnd = xml.indexOf('</table:table-row>', tag.lastIndex), cell = /<table:(?:covered-)?table-cell\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
      cell.lastIndex = tag.lastIndex; let col = 0, c;
      while ((c = cell.exec(xml)) && c.index < rowEnd) {
        const cr = +/table:number-columns-repeated="(\d+)"/.exec(c[1])?.[1] || 1;
        if (at.col < col + cr) {
          if (cr > 1 || c[2]) fail('bad-place', 'That cell is empty and shared; put the picture on a filled cell.');
          return { pos: xml.indexOf('</table:table-cell>', cell.lastIndex) };
        }
        col += cr;
        if (!c[2]) cell.lastIndex = xml.indexOf('</table:table-cell>', cell.lastIndex);
      }
      fail('bad-place', 'That cell does not exist.');
    }
    row += rep;
    if (!m[2]) tag.lastIndex = xml.indexOf('</table:table-row>', tag.lastIndex);
  }
  fail('bad-place', 'That row does not exist.');
}

// ---- HWPX ---------------------------------------------------------------------------------------------------------------------
async function addHwpx(ctx, pics) {
  const pkg = ctx.hwpx ||= await hwpxPackage(ctx), cache = new Map(), ins = new Map(), added = [];
  let id = 0; for (const n of pkg.names) { const x = await ctx.text(n); if (x) id = Math.max(id, maxNum(x, /<hp:(?:pic|tbl|rect|ellipse|line|container|ole|equation)\b[^>]*\sid="(\d+)"/)); }
  id = Math.max(id, 1000);
  let hpf = await ctx.text(pkg.root); if (hpf === null) fail('bad-package', 'This document has no package list, so pictures cannot be added.');
  let binN = maxNum(hpf, /\sid="image(\d+)"/);
  for (const pic of pics) {
    if (pic.at.kind !== 'flow') fail('bad-place', 'Drop the picture next to a paragraph.');
    const found = await findParagraph(ctx, FORMATS.hwpx, pic, cache), { st, name } = found;
    let para = found.para;
    // A picture that floats on the page is anchored to a paragraph of the page itself, never to one inside a table cell (HWP does not keep a
    // page-anchored object inside a cell, and the viewers drop it): take the nearest paragraph that is not in a table.
    if (!pic.at.inline && Number.isFinite(pic.at.x) && Number.isFinite(pic.at.y)) {
      const inTable = q => { const pre = st.xml.slice(0, q.a); return (pre.match(/<hp:tbl\b/g) || []).length > (pre.match(/<\/hp:tbl>/g) || []).length; };
      if (inTable(para)) { const k = st.E.indexOf(para), near = st.E.map((q, i) => [q, Math.abs(i - k)]).filter(([q]) => !inTable(q)).sort((x, y) => x[1] - y[1])[0]; if (near) para = near[0]; }
    }
    const path = await ctx.addMedia('BinData/', pic.image), bin = 'image' + ++binN;
    added.push({ bin, path, mime: pic.image.mime });
    const w = hwp(pic.width), h = hwp(pic.height), floating = !pic.at.inline && Number.isFinite(pic.at.x) && Number.isFinite(pic.at.y), n = ++id;   // a pasted copy of an inline picture (at.inline) stays a character in the paragraph at the paste point
    ctx.added.push({ key: pic.key, part: name, mark: n });
    const xml = hwpPicXml({ id: n, bin, w, h, floating, x: floating ? hwp(pic.at.x) : 0, y: floating ? hwp(pic.at.y) : 0, crop: pic.crop });
    const list = ins.get(name) || ins.set(name, []).get(name);
    const cs = /charPrIDRef="(\d+)"/.exec(para.runOpen || '')?.[1] ?? '0';
    if (floating || pic.at.inline) {
      const lineseg = st.xml.lastIndexOf('<hp:linesegarray', para.b), at = lineseg > para.a && lineseg < para.b ? lineseg : para.b - closeLen(para);
      list.push({ at, text: `<hp:run charPrIDRef="${cs}">${xml}</hp:run>` });
    } else {
      const open = cloneParagraph(FORMATS.hwpx, para, '').replace(/<hp:run\b[\s\S]*$/, '').replace(/(\sparaPrIDRef=")[^"]*"/, '$10"');
      list.push({ at: pic.at.after ? para.b : para.a, text: `${open}<hp:run charPrIDRef="${cs}">${xml}</hp:run></hp:p>` });
    }
  }
  for (const [name, list] of ins) ctx.put(name, ensureNs(applyInserts(cache.get(name).xml, list), ['hp', 'hc']));
  const pre = /<(\w[\w.-]*):manifest\b/.exec(hpf)?.[1], tag = pre ? pre + ':' : '';
  const items = added.map(a => `<${tag}item id="${a.bin}" href="${esc(a.path)}" media-type="${a.mime}" isEmbeded="1"/>`).join('');
  const re = new RegExp(`</${tag}manifest\\s*>`);
  if (!re.test(hpf)) fail('bad-package', 'This document has no picture list, so pictures cannot be added.');
  ctx.put(pkg.root, hpf.replace(re, items + `</${tag}manifest>`));
}

// ---- entry point ---------------------------------------------------------------------------------------------------------
// opts (all optional): parts = the editor's own part-name list (exact paragraph numbering), original(name) = part bytes before this save's
// text edits (so ids of split / merged paragraphs still resolve), names = every part name of the package (skips probing).
// Picture edits (docs/picture-editing.md section 4): the family writers live in pic-edit/<kind>.mjs, imported when a save has edits.
const EDITORS = { docx: () => import('./pic-edit/docx.mjs?v=cc0d159f'), pptx: () => import('./pic-edit/pptx.mjs?v=9593ad7e'), odf: () => import('./pic-edit/odf.mjs?v=4a4b4283'), hwpx: () => import('./pic-edit/hwpx.mjs?v=4a4b4283') };
export const MSG_EDIT_NO_WRITER = "Changes to existing pictures can't be saved in this file type yet. You can still add new pictures.";
export const hasPicEdits = e => !!(e && ((e.pictures && e.pictures.length) || (e.zorder && e.zorder.length)));
async function editorOf(kind) {
  try { const m = await EDITORS[kind === 'odg' ? 'odf' : kind]?.(); if (m && typeof m.applyEdits === 'function') return m; } catch (e) { console.debug('picture edit writer unavailable', kind, e); }
  throw new PictureError('no-writer', MSG_EDIT_NO_WRITER);
}
export async function addPictures(kind, getPart, pictures, opts = {}) {
  if (!KINDS.includes(kind)) fail('bad-kind', 'This kind of document cannot take pictures here.');
  if (typeof getPart !== 'function' || !Array.isArray(pictures)) fail('bad-place', 'No pictures were given.');
  pictures.forEach(checkPicture);
  const ctx = makeCtx(kind, getPart, opts), edits = hasPicEdits(opts.edits) ? opts.edits : null;
  if (!pictures.length && !edits) return ctx.out;
  try {
    if (pictures.length) {
      if (kind === 'docx') await addDocx(ctx, pictures);
      else if (kind === 'pptx') await addPptx(ctx, pictures);
      else if (kind === 'hwpx') await addHwpx(ctx, pictures);
      else await addOdf(ctx, pictures);
    }
  } catch (e) {
    if (e instanceof PictureError || e?.friendly || e?.hmpFriendly || e?.code) throw e;
    throw new PictureError('failed', 'The picture could not be added to this document.');
  }
  if (edits) {
    const m = await editorOf(kind);
    try {
      await m.applyEdits({
        kind, getPart: name => ctx.bytes(name), original: typeof opts.original === 'function' ? name => opts.original(name) : undefined, edits, added: ctx.added, parts: opts.parts, names: [...new Set([...(opts.names || []), ...[...ctx.out].filter(([, v]) => v).map(([k]) => k)])],
        setPart: (name, v) => { if (v === null) { ctx.out.set(name, null); return; } if (typeof v === 'string') ctx.put(name, v); else { ctx.out.set(name, v); } },
        removePart: name => { ctx.out.set(name, null); },
        partChunks: name => ctx.partChunks(name), setPartStream: (name, fn) => ctx.setPartStream(name, fn),
      });
    } catch (e) {
      if (e instanceof PictureError || e?.friendly || e?.hmpFriendly || e?.code) throw e;
      console.debug('picture edits failed', e); throw new PictureError('failed', 'The picture changes could not be saved in this document.');
    }
  }
  return ctx.out;
}
export { makeCtx as _makeCtx };   // for the node tests
