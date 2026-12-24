// HMP PDF rebuild-on-save (MIT). Reads a PDF with the app's bundled PDF.js (Apache-2.0, see THIRD_PARTY_NOTICES.md),
// builds an editable text-run model, and writes a NEW PDF from scratch with our own writer (pdf-writer.mjs).
// Vector graphics and images are re-emitted from PDF.js's operator list; all text is re-typeset from the model
// (standard-14 fonts for Latin, an embedded CID TrueType/CFF subset for everything else). See ../README.md.
import { PdfWriter, pdfNum, pdfName, pdfTextString, latin1, deflate } from './pdf-writer.mjs?v=ead3f090';
import { CidFontEmbed, parseSfnt } from './sfnt-subset.mjs';
import { expandText, winAnsi, stdFontName, stdWidth } from './std-metrics.mjs';
import { PdfDoc, Copier } from './pdf-objs.mjs?v=d7a6faf0';
import { makePicturePlacer } from './pdf-pictures.mjs?v=91b5e94b';
import { readPage, planPage, renderHybrid, missingChars, pickAddedFont } from './pdf-hybrid.mjs?v=fdcb0d13';
import { runPieces, hasFmt, lineRects, familyOfName, isCjkName, coreName, FMT_NOTES } from './pdf-fmt.mjs?v=16524b50';
import { cleanSpans } from '../common/charfmt.mjs?v=a7f94eec';
import { fonts } from './pdf-fmt.mjs?v=16524b50';
export { baseSpans, fonts, fmtCaps } from './pdf-fmt.mjs?v=16524b50';

export const outputExt = 'pdf';
export const outputMime = 'application/pdf';
export const limits = Object.freeze({
  maxBytes: 25 * 1024 * 1024,   // editing only for files up to 25 MiB (the whole file is read once into PDF.js)
  maxPages: 100,                // ... and up to 100 pages
  maxRuns: 200000,              // text runs kept in the model
  maxImagePixels: 16e6,         // larger images are decimated when re-emitted
  rasterPixels: 12e6,           // page bitmap budget for raster fallback
});
export const VIEW_ONLY_NOTE = 'This PDF is too large to edit here (limit: 25 MB and 100 pages), but you can still read it. Use Save original to keep a copy.';
export function describeChange(model) {
  if (model && !model.editable) return model.note;
  return 'Saving writes a new PDF: pages keep their original content and fonts (new letters use the original font when it has them), but links, bookmarks and form fields are not kept.';
}

// ---------------- built-in fallback font (NanumGothic, SIL OFL 1.1; assets/fonts/nanum/) ----------------
export const builtinFont = { loads: 0 };
export const FALLBACK_NOTICE = 'Some new letters are not in this PDF\'s own font, so a built-in or chosen font was used for them.';
async function loadBuiltinFont(bold) { // fetched only when a save really needs it (never for PDFs whose fonts already have every new letter)
  const rel = 'assets/fonts/nanum/NanumGothic-' + (bold ? 'Bold' : 'Regular') + '.ttf'; builtinFont.loads++;
  try {
    let r;
    if (globalThis.hmpFetchAsset) r = await globalThis.hmpFetchAsset(rel);
    else { const u = globalThis.hmpAssetUrl ? globalThis.hmpAssetUrl(rel) : new URL('../../../' + rel, import.meta.url).href; if (u.startsWith('file:')) return new Uint8Array(await (await import('node:fs/promises')).readFile(new URL(u))); r = await fetch(u); }
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { return null; }
}
async function sourceBytes(model) { return model._srcBytes || new Uint8Array(await model._srcBlob.arrayBuffer()); }

// ---------------- PDF.js loading ----------------
let pdfjsPromise = null;
function polyfills() { // PDF.js 6 uses a few very new built-ins; older browsers need these (guarded, no effect where present)
  Map.prototype.getOrInsertComputed ??= function (k, f) { if (!this.has(k)) this.set(k, f(k)); return this.get(k); };
  Map.prototype.getOrInsert ??= function (k, v) { if (!this.has(k)) this.set(k, v); return this.get(k); };
  if (typeof WeakMap !== 'undefined') { WeakMap.prototype.getOrInsertComputed ??= function (k, f) { if (!this.has(k)) this.set(k, f(k)); return this.get(k); }; WeakMap.prototype.getOrInsert ??= function (k, v) { if (!this.has(k)) this.set(k, v); return this.get(k); }; }
  Promise.try ??= (fn, ...a) => new Promise(r => r(fn(...a)));
  Uint8Array.prototype.toHex ??= function () { let s = ''; for (const b of this) s += b.toString(16).padStart(2, '0'); return s; };
}
export function loadPdfjs() {
  polyfills();
  return pdfjsPromise ??= import(new URL('../../vendor/pdfjs/build/pdf.mjs', import.meta.url).href).then(m => {
    if (!m.GlobalWorkerOptions.workerSrc) m.GlobalWorkerOptions.workerSrc = new URL('../../pdfjs-worker-compat.mjs', import.meta.url).href; // same worker, plus the small compat shims (Firefox 136)
    return m;
  });
}

// Bundled PDF.js resources (JPEG 2000 / JBIG2 / colour-management wasm, CJK CMaps, ICC profiles, standard fonts). Same files the viewer uses.
function vendorUrls() {
  const u = d => new URL('../../vendor/pdfjs/' + d + '/', import.meta.url).href;
  return { wasmUrl: u('wasm'), cMapUrl: u('cmaps'), cMapPacked: true, iccUrl: u('iccs'), standardFontDataUrl: u('standard_fonts') };
}

// ---------------- text/graphics state shared by load + save ----------------
const mul = (m, n) => [m[0]*n[0]+m[1]*n[2], m[0]*n[1]+m[1]*n[3], m[2]*n[0]+m[3]*n[2], m[2]*n[1]+m[3]*n[3], m[4]*n[0]+m[5]*n[2]+n[4], m[4]*n[1]+m[5]*n[3]+n[5]];
const inv = m => { const d = m[0]*m[3]-m[1]*m[2] || 1e-12; return [m[3]/d, -m[1]/d, -m[2]/d, m[0]/d, (m[2]*m[5]-m[3]*m[4])/d, (m[1]*m[4]-m[0]*m[5])/d]; };
const arr6 = a => [a[0], a[1], a[2], a[3], a[4], a[5]];
const ID = [1, 0, 0, 1, 0, 0];

class State {
  constructor(OPS) {
    this.OPS = OPS; this.names = {}; for (const k in OPS) this.names[OPS[k]] = k;
    this.ctm = ID; this.stack = []; this.tm = ID; this.tlm = ID; this.lead = 0; this.size = 1; this.tr = 0; this.fill = '#000000'; this.fontName = null; this.ord = 0;
  }
  // returns a text event for show-text ops, else null
  step(fn, args) {
    const n = this.names[fn];
    switch (n) {
      case 'save': this.stack.push([this.ctm, this.fill, this.tr]); break;
      case 'restore': { const s = this.stack.pop(); if (s) [this.ctm, this.fill, this.tr] = s; break; }
      case 'transform': this.ctm = mul(arr6(args), this.ctm); break;
      case 'paintFormXObjectBegin': this.stack.push([this.ctm, this.fill, this.tr]); if (args[0]) this.ctm = mul(arr6(args[0]), this.ctm); break;
      case 'paintFormXObjectEnd': { const s = this.stack.pop(); if (s) [this.ctm, this.fill, this.tr] = s; break; }
      case 'setFillRGBColor': if (typeof args[0] === 'string') this.fill = args[0]; break;
      case 'beginText': this.tm = this.tlm = ID; break;
      case 'setTextMatrix': this.tm = this.tlm = arr6(args.length === 1 && args[0] && args[0].length >= 6 ? args[0] : args); break; // PDF.js 6.x passes the matrix as ONE array argument
      case 'moveText': this.tlm = mul([1, 0, 0, 1, args[0], args[1]], this.tlm); this.tm = this.tlm; break;
      case 'setLeadingMoveText': this.lead = -args[1]; this.tlm = mul([1, 0, 0, 1, args[0], args[1]], this.tlm); this.tm = this.tlm; break;
      case 'setLeading': this.lead = args[0]; break;
      case 'nextLine': this.tlm = mul([1, 0, 0, 1, 0, -this.lead], this.tlm); this.tm = this.tlm; break;
      case 'setFont': this.fontName = args[0]; this.size = args[1]; break;
      case 'setTextRenderingMode': this.tr = args[0]; break;
      case 'showText': case 'showSpacedText': case 'nextLineShowText': case 'nextLineSetSpacingShowText': {
        if (n === 'nextLineShowText' || n === 'nextLineSetSpacingShowText') { this.tlm = mul([1, 0, 0, 1, 0, -this.lead], this.tlm); this.tm = this.tlm; }
        const m = mul(this.tm, this.ctm);
        const ev = { ord: this.ord++, x: m[4], y: m[5], color: this.fill, tr: this.tr, ctm: this.ctm, fontName: this.fontName };
        let adv = 0; const g = args[0] || [];
        for (const e of g) { if (typeof e === 'number') adv -= e / 1000 * this.size; else if (e && typeof e.width === 'number') adv += e.width / 1000 * this.size; }
        this.tm = mul([1, 0, 0, 1, adv, 0], this.tm);
        return ev;
      }
      default: break;
    }
    return null;
  }
}

// ---------------- extraction ----------------
const STYLE_MONO = /courier|mono\b|monospace|consol|typewriter|cmtt|lucida\s*console|nimbusmon|liberation\s*mono|dejavusansmono/i,
  STYLE_SERIF = /times|serif|roman|nimbusrom|georgia|minion|garamond|palatino|book|cmr|cmbx|cmti|cmmi|cmsy|cmex|batang|myungjo|myeongjo|ming|song|charter|cambria|stix|tinos|libertine|charis|gentium/i,
  STYLE_BOLD = /bold|black|heavy|semibold|demi|cmbx|cmb\d|[-_,]medi(?!um)|\bbd\b/i, STYLE_ITAL = /italic|oblique|ital|slant|cmti|cmsl|cmmi|kursiv|[-_,]it\b/i;
function fontStyle(page, fontName, tcStyle) {
  let f = null; try { f = page.commonObjs.get(fontName); } catch { /* not loaded */ }
  const nm = (f?.name || '').replace(/^[A-Z]{6}\+/, '');
  let family = 'sans';
  if (f?.isMonospace || STYLE_MONO.test(nm) || (!nm && tcStyle?.fontFamily === 'monospace')) family = 'mono';
  else if (f?.isSerifFont || STYLE_SERIF.test(nm) || tcStyle?.fontFamily === 'serif') family = 'serif';
  return { family, bold: !!(f?.bold || STYLE_BOLD.test(nm)), italic: !!(f?.italic || STYLE_ITAL.test(nm)), psName: nm, embedded: /^[A-Z]{6}\+/.test(f?.name || '') };  // heuristic (subset prefix); probeFonts() reads the real /FontFile entries
}
const hex2rgb = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); const v = m ? parseInt(m[1], 16) : 0; return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };

async function extractPage(page, OPS, pageNo, maxRuns) {
  const [tc, ol] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
  const st = new State(OPS), events = [];
  for (let i = 0; i < ol.fnArray.length; i++) { const e = st.step(ol.fnArray[i], ol.argsArray[i]); if (e) events.push(e); }
  const runs = []; let last = 0, k = 0;
  for (const it of tc.items) {
    if (typeof it.str !== 'string' || it.str === '') continue;
    if (runs.length >= maxRuns) break;
    const t = it.transform, ox = t[4], oy = t[5], tol = Math.max(0.6, Math.hypot(t[0], t[1]) * 0.15);
    let ev = null;
    for (let j = last; j < events.length; j++) if (Math.abs(events[j].x - ox) < tol && Math.abs(events[j].y - oy) < tol) { ev = events[j]; last = j + 1; break; }
    if (!ev) { let bd = 1e18; for (const e of events) { const d = (e.x - ox) ** 2 + (e.y - oy) ** 2; if (d < bd) { bd = d; ev = e; } } if (bd > 4) ev = null; }
    const sty = fontStyle(page, it.fontName, tc.styles[it.fontName]);
    runs.push({ id: `p${pageNo}r${k++}`, str: it.str, orig: it.str, tf: arr6(t), x: t[4], y: t[5], size: Math.hypot(t[0], t[1]) || 1, width: it.width, color: ev?.color || '#000000', ord: ev ? ev.ord : -1, invisible: ev ? ev.tr === 3 : false, ...sty, edited: false });
  }
  const unsupported = scanUnsupported(ol, st.names);
  const hasImages = ol.fnArray.some(f => /^paint(Image|InlineImage)/.test(st.names[f]));
  const out = { number: pageNo, view: page.view.slice(), rotate: page.rotate || 0, runs, unsupported, hasImages, nEvents: events.length };
  return out;
}
const UNSUPPORTED = new Set(['shadingFill', 'setFillColorN', 'setStrokeColorN', 'setFillPattern', 'setStrokePattern', 'paintImageMaskXObject', 'paintImageMaskXObjectGroup', 'paintImageMaskXObjectRepeat', 'paintSolidColorImageMask']);
function scanUnsupported(ol, names) {
  const s = {};
  for (let i = 0; i < ol.fnArray.length; i++) {
    const n = names[ol.fnArray[i]];
    if (UNSUPPORTED.has(n) && n !== 'paintSolidColorImageMask') s[n] = (s[n] || 0) + 1;
    else if (n === 'setGState') for (const [k, v] of ol.argsArray[i]) if (k === 'SMask' && v) s.softMask = (s.softMask || 0) + 1;
    else if (n === 'beginGroup' && ol.argsArray[i]?.[0]?.smask) s.softMask = (s.softMask || 0) + 1;
  }
  return s;
}

// ---------------- public API ----------------
/** load(fileOrBytes, {pdfjs?, limits?}) -> model. Files above the limits open view-only (nothing is read). */
export async function load(src, opts = {}) {
  const lim = { ...limits, ...(opts.limits || {}) };
  const size = src.size ?? src.byteLength ?? src.length;
  const model = { format: 'pdf', editable: false, note: '', size, name: src.name || 'document.pdf', pages: [], warnings: [], title: '', _doc: null, _pdfjs: null, limits: lim };
  if (size > lim.maxBytes) { model.note = VIEW_ONLY_NOTE; return model; }
  const bytes = src instanceof Uint8Array ? src : new Uint8Array(src.arrayBuffer ? await src.arrayBuffer() : src);
  // PDF.js takes (detaches) its input; keep our own source for the save step: a Blob/File is simply re-read (no RAM held), bytes are copied once.
  if (src.arrayBuffer) model._srcBlob = src; else model._srcBytes = bytes.slice();
  const pdfjs = opts.pdfjs || await loadPdfjs();
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: typeof FontFace === 'undefined', verbosity: 0, fontExtraProperties: true, isImageDecoderSupported: false, ...vendorUrls(), ...(opts.docParams || {}) });
  let doc;
  try { doc = await task.promise; } catch (e) { model.note = 'This PDF could not be read for editing, but you can still view it.'; model.error = String(e?.message || e); return model; }
  if (doc.numPages > lim.maxPages) { model.numPages = doc.numPages; model.note = VIEW_ONLY_NOTE; await task.destroy(); return model; }
  model._doc = doc; model._task = task; model._pdfjs = pdfjs; model.numPages = doc.numPages;
  try { const md = await doc.getMetadata(); model.title = md?.info?.Title || ''; } catch { /* optional */ }
  let total = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await extractPage(await doc.getPage(n), pdfjs.OPS, n, lim.maxRuns - total);
    total += p.runs.length; model.pages.push(p);
  }
  if (total >= lim.maxRuns) model.warnings.push('Some text on this document is too numerous to edit; the rest is kept as is.');
  model.editable = true;
  model.needsFont = model.pages.some(p => p.runs.some(r => needsCid(r.str)));
  model.note = describeChange(model);
  model.close = async () => { try { await task.destroy(); } catch { /* ignore */ } model._doc = null; };
  return model;
}
const needsCid = s => { for (const ch of expandText(s)) if (winAnsi(ch.codePointAt(0)) < 0 && ch.trim()) return true; return false; };

/** applyEdits(model, edits) -> {applied, missing}. edits: [{id, text}] | [{id, remove:true}] | [{page:n, add:{x,y,size,text,color?,bold?,italic?,family?}}] */
export function applyEdits(model, edits) {
  if (!model.editable) throw new Error(model.note);
  const byId = new Map(); for (const p of model.pages) for (const r of p.runs) byId.set(r.id, [p, r]);
  let applied = 0; const missing = [];
  for (const e of edits) {
    if (e.add) {
      const p = model.pages[(e.page || 1) - 1]; if (!p) { missing.push('page ' + e.page); continue; }
      const a = e.add, id = `p${p.number}a${p.runs.length}`;
      const r = { id, str: String(a.text ?? ''), orig: '', tf: [a.size || 12, 0, 0, a.size || 12, a.x || 0, a.y || 0], x: a.x || 0, y: a.y || 0, size: a.size || 12, width: 0, color: a.color || '#000000', ord: -1, invisible: false, family: a.family || 'sans', bold: !!a.bold, italic: !!a.italic, edited: true, added: true };
      p.runs.push(r); byId.set(id, [p, r]); applied++; continue;
    }
    const hit = byId.get(e.id); if (!hit) { missing.push(e.id); continue; }
    const r = hit[1];
    if (e.remove) { r.removed = true; r.edited = true; }
    else {
      if (e.text !== undefined) { r.str = String(e.text); r.removed = false; }
      if (e.fmt !== undefined) { r.fmt = cleanSpans(e.fmt, r.str.length); if (!r.fmt.length) delete r.fmt; } // character formatting: SPANS over the edited text
      else if (r.fmt) { r.fmt = cleanSpans(r.fmt, r.str.length); if (!r.fmt.length) delete r.fmt; }
      r.edited = r.str !== r.orig || hasFmt(r);
    }
    applied++;
  }
  model.needsFont = model.pages.some(p => p.runs.some(r => !r.removed && needsCid(r.str)));
  return { applied, missing };
}

/** Reads the real font dictionaries of the PDF and sets `embedded` (true/false) on every run and `model.fontList` (name, embedded). Safe to call any time; never throws. */
export async function probeFonts(model) {
  try {
    const doc = await PdfDoc.open(await sourceBytes(model)); if (doc.encrypted) return model.fontList = fonts(model);
    const emb = new Map(); const pages = doc.pages();
    for (const pe of pages) {
      const res = doc.resolve(pe.inh.Resources), fr = doc.resolve(res?.Font); if (!fr) continue;
      for (const k in fr) { const d = doc.resolve(fr[k]); if (!d || typeof d !== 'object') continue; const base = (doc.resolve(d.BaseFont)?.n || '').replace(/^[A-Z]{6}\+/, '');
        let desc = doc.resolve(d.FontDescriptor); if (!desc && doc.resolve(d.Subtype)?.n === 'Type0') desc = doc.resolve(doc.resolve(doc.resolve(d.DescendantFonts)?.[0])?.FontDescriptor);
        const e = !!(desc && (desc.FontFile || desc.FontFile2 || desc.FontFile3)); if (base) emb.set(base, emb.get(base) || e); }
    }
    for (const p of model.pages) for (const r of p.runs) { const n = (r.psName || '').replace(/^[A-Z]{6}\+/, ''); if (emb.has(n)) r.embedded = emb.get(n); }
  } catch { /* keep the heuristic */ }
  return model.fontList = fonts(model);
}

// ---------------- font helpers ----------------
/** Browser only: find an installed font file for the given family names (needs the user's permission via queryLocalFonts). */
export async function findSystemFont(families = ['Malgun Gothic', 'Noto Sans CJK KR', 'Noto Sans KR', 'NanumGothic', 'Apple SD Gothic Neo', 'Noto Sans CJK JP']) {
  if (typeof queryLocalFonts !== 'function') return null;
  const list = await queryLocalFonts();
  for (const fam of families) { const f = list.find(x => x.family === fam && /regular|normal|^$/i.test(x.style || 'Regular')) || list.find(x => x.family === fam); if (f) return new Uint8Array(await (await f.blob()).arrayBuffer()); }
  return null;
}
/** Browser rasteriser for the raster-background mode (JPEG of the rendered page). Not available in plain Node. */
export function browserRasterizer({ maxPixels = limits.rasterPixels, quality = 0.9 } = {}) {
  // regions (optional): [{x, y, w, h}] in page user space; `samples[i]` = '#rrggbb' of the picture just outside region i (median of its ring), the colour to cover old words with.
  return async function rasterize(page, regions = []) {
    const v1 = page.getViewport({ scale: 1 }); let scale = 3; while (v1.width * v1.height * scale * scale > maxPixels && scale > 0.5) scale -= 0.25;
    const vp = page.getViewport({ scale });
    // A real <canvas> when a document exists: web fonts (FontFace) are not applied to OffscreenCanvas on the main thread.
    const cv = typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: Math.ceil(vp.width), height: Math.ceil(vp.height) }) : new OffscreenCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = cv.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = cv.convertToBlob ? await cv.convertToBlob({ type: 'image/jpeg', quality }) : await new Promise(r => cv.toBlob(r, 'image/jpeg', quality));
    const samples = regions.map(g => {
      try {
        const pts = [vp.convertToViewportPoint(g.x, g.y), vp.convertToViewportPoint(g.x + g.w, g.y + g.h)], m = 3;
        const x0 = Math.max(0, Math.floor(Math.min(pts[0][0], pts[1][0]) - m)), y0 = Math.max(0, Math.floor(Math.min(pts[0][1], pts[1][1]) - m));
        const x1 = Math.min(cv.width, Math.ceil(Math.max(pts[0][0], pts[1][0]) + m)), y1 = Math.min(cv.height, Math.ceil(Math.max(pts[0][1], pts[1][1]) + m));
        if (x1 - x0 < 2 || y1 - y0 < 2) return null;
        const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data, W = x1 - x0, H = y1 - y0, ch = [[], [], []];
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { if (i >= m && i < W - m && j >= m && j < H - m) continue; const k = (j * W + i) * 4; ch[0].push(d[k]); ch[1].push(d[k + 1]); ch[2].push(d[k + 2]); }
        if (!ch[0].length) return null;
        return '#' + ch.map(a => { a.sort((u, v) => u - v); return a[a.length >> 1].toString(16).padStart(2, '0'); }).join('');
      } catch { return null; }
    });
    const jpeg = new Uint8Array(await blob.arrayBuffer()); const w = cv.width, h = cv.height; cv.width = cv.height = 0;
    return { jpeg, width: w, height: h, samples };
  };
}

/**
 * Which NEW characters can the original fonts not show? -> {missing: 'chars', pages: n}. Only these need a user/built-in font; when
 * `missing` is empty nothing has to be asked. Uses the same page planning as save() (no output is written, nothing is fetched).
 */
export async function checkFonts(model) {
  const miss = new Set(); let analysed = 0;
  if (!model.editable) return { missing: '', pages: 0 };
  let hdoc = null, hpages = null;
  try { hdoc = await PdfDoc.open(await sourceBytes(model)); if (hdoc.encrypted) hdoc = null; else { hpages = hdoc.pages(); if (hpages.length !== model.pages.length) hdoc = null; } } catch { hdoc = null; }
  for (const mp of model.pages) {
    if (!mp.runs.some(r => (r.edited || r.removed || r.added) && !r.removed && r.str)) continue;
    let plan = null, rp = null;
    if (hdoc) { try { rp = await readPage(hdoc, hpages[mp.number - 1]); plan = await planPage(hdoc, mp, rp, mp.nEvents); } catch { plan = null; } }
    if (plan?.ok) {
      analysed++;
      for (const { r, ev } of plan.edits) if (!r.removed) for (const ch of missingChars(ev.font?.ok ? ev.font : null, r.str)) miss.add(ch);
      for (const { r } of plan.adds) { const p = pickAddedFont(rp.pageFonts, r); for (const ch of missingChars(p?.info || null, r.str)) miss.add(ch); }
    } else for (const r of mp.runs) if (r.edited && !r.removed) for (const ch of expandText(r.str)) if (winAnsi(ch.codePointAt(0)) < 0 && ch.trim()) miss.add(ch);
  }
  return { missing: [...miss].join(''), pages: analysed };
}

// ---------------- saving ----------------
const BLEND = { 'source-over': 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten' };
const PAINT = { stroke: 'S', closeStroke: 's', fill: 'f', eoFill: 'f*', fillStroke: 'B', eoFillStroke: 'B*', closeFillStroke: 'b', closeEOFillStroke: 'b*', endPath: 'n' };

/**
 * save(model, {mode:'auto'|'vector'|'raster', cjkFont?:Uint8Array, fontProvider?:async()=>Uint8Array, rasterize?:async(page)=>{jpeg,width,height}, onProgress?, compress?:true})
 * -> {blob, warnings, stats}. Builds a brand-new PDF; the original file bytes are never copied.
 */
export async function save(model, opts = {}) {
  if (!model.editable || !model._doc) throw new Error(model.note || 'This PDF cannot be saved from here.');
  const { _doc: doc, _pdfjs: pdfjs } = model, OPS = pdfjs.OPS, names = {}; for (const k in OPS) names[OPS[k]] = k;
  const compress = opts.compress !== false, mode = opts.mode || 'auto', warnings = [...model.warnings];
  const w = new PdfWriter(); const stats = { pages: 0, vectorPages: 0, rasterPages: 0, hybridPages: 0, images: 0, lossyChars: 0, cidChars: 0, peakBufferedBytes: 0 };
  const catalogId = w.alloc(), pagesId = w.alloc(), infoId = w.alloc();
  const stdFonts = new Map(); const stdId = n => { let i = stdFonts.get(n); if (!i) stdFonts.set(n, i = w.alloc()); return i; };
  let cid = null, cidId = 0;
  const cidFonts = new Map(), skipped = new Set(); let userBytes, userTried = false; const log = [];
  const dbg = (m) => { log.push(m); if (globalThis.HMP_PDF_DEBUG) console.debug('[pdf-rebuild] ' + m); };
  const getFallback = async (bold) => { // user font if given, else the built-in NanumGothic (regular/bold); null when neither can be read
    if (!userTried) { userTried = true; userBytes = opts.cjkFont || (opts.fontProvider ? await opts.fontProvider() : null) || null; }
    const key = userBytes ? 'user' : (bold ? 'nb' : 'nr'); if (cidFonts.has(key)) return cidFonts.get(key);
    let f = null;
    try {
      const bytes = userBytes || await (opts.loadBuiltin || loadBuiltinFont)(bold);
      if (bytes) { const c = new CidFontEmbed(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { faceIndex: opts.faceIndex || 0, label: userBytes ? 'HMPF' : (bold ? 'HMPFNB' : 'HMPFNR') }); f = { cid: c, id: w.alloc() }; if (c.embedWarning) warnings.push(c.embedWarning); }
    } catch (e) { warnings.push('The chosen font could not be used: ' + (e.message || e)); dbg('fallback font unusable: ' + (e.message || e)); }
    cidFonts.set(key, f); return f;
  };
  const getCid = async () => { const f = await getFallback(false); cid = f?.cid || null; cidId = f?.id || 0; return cid; };
  // original fonts + content (hybrid pages)
  let hdoc = null, hpages = null, copier = null; let fallbackUsed = false;
  if (mode !== 'raster' && !opts.noHybrid) {
    try {
      hdoc = await PdfDoc.open(await sourceBytes(model));
      if (hdoc.encrypted) { dbg('encrypted file: original fonts are not copied'); hdoc = null; }
      else { hpages = hdoc.pages(); if (hpages.length !== model.pages.length) { dbg('page tree differs: original fonts are not copied'); hdoc = null; } else copier = new Copier(hdoc, w); }
    } catch (e) { dbg('original structure unreadable (' + (e.message || e) + '): fonts re-typeset'); hdoc = null; }
  }
  const placePics = opts.pictures?.length ? makePicturePlacer(w, opts.pictures) : null;   // pictures the user dropped onto pages (contract: pdf-pictures.mjs)
  const henv = { w, picturesFor: placePics && ((mp, uu) => placePics(mp.number - 1, { box: mp.view, rotate: mp.rotate, userUnit: uu || 1 })), get copier() { return copier; }, get doc() { return hdoc; }, pagesId, stdId, getFallback, hex2rgb, skipped, set fallbackUsed(v) { if (v) fallbackUsed = true; }, get fallbackUsed() { return fallbackUsed; }, fmtNotes: new Set() };
  const kids = [];
  for (const mp of model.pages) {
    opts.onProgress?.(mp.number, model.pages.length);
    const page = await doc.getPage(mp.number);
    if (hdoc) { // original content + original fonts; only edited text operators are rewritten
      try {
        const pe = hpages[mp.number - 1], rp = await readPage(hdoc, pe), plan = await planPage(hdoc, mp, rp, mp.nEvents);
        if (plan.ok) { if (plan.overlays?.length) dbg(`page ${mp.number}: ${plan.overlays.length} edited run(s) drawn as overlay, original page kept` + (plan.notes?.length ? ` (${plan.notes.join('; ')})` : '')); henv.pagesId = pagesId; kids.push(await renderHybrid(henv, mp, pe, rp, plan, compress)); stats.pages++; stats.hybridPages++; page.cleanup?.(); continue; }
        dbg(`page ${mp.number}: re-typeset (${plan.why})`);
      } catch (e) { copier.flush(); dbg(`page ${mp.number}: re-typeset (${e.message || e})`); }
    }
    const ol = await page.getOperatorList();
    const runs = mp.runs.filter(r => !r.removed);
    const wantsCid = runs.some(r => needsCid(r.str)); if (wantsCid) await getCid();
    const hasUnsup = Object.keys(scanUnsupported(ol, names)).length > 0;
    const canRaster = !!opts.rasterize;
    const raster = mode === 'raster' ? canRaster : (mode === 'auto' && canRaster && hasUnsup);
    if (mode === 'raster' && !canRaster) warnings.push('Page background could not be rendered as a picture here; page ' + mp.number + ' was rebuilt as vector.');
    if (hasUnsup && !raster) warnings.push(`Page ${mp.number}: some effects (${Object.keys(scanUnsupported(ol, names)).join(', ')}) are not kept in the rebuilt file.`);
    const res = { fonts: new Map(), xo: new Map(), gs: new Map() };
    const body = []; let q = 0;
    const fontRes = (key, id) => { if (!res.fonts.has(key)) res.fonts.set(key, id); return key; };
    const emitText = async (r, ctmInv) => {
      const T = r.tf; const M = ctmInv ? mul(T, ctmInv) : T; const fmtd = hasFmt(r), r0 = r.size || 1;
      const pieces = fmtd ? runPieces(r) : [{ text: r.str, bold: r.bold, italic: r.italic, size: r0, color: r.color, underline: false, strike: false, font: null }];
      let s = 'q BT ', est0 = 0, any = false, off = 0, lines = '';
      if (r.invisible || r.hideOriginal) s += '3 Tr ';
      s += M.map(pdfNum).join(' ') + ' Tm ';
      for (const pc of pieces) {
        const std = stdFontName(pc.font ? familyOfName(pc.font) : r.family, pc.bold, pc.italic), k = pc.size / r0;
        if (pc.font) { const m = isCjkName(pc.font) ? `"${pc.font}" is not in this PDF, so the built-in font is used instead.` : `"${pc.font}" is not in this PDF, so a similar built-in font is used instead.`; if (!henv.fmtNotes.has(m)) henv.fmtNotes.add(m); }
        else if (fmtd && pc.bold !== !!r.bold) henv.fmtNotes.add(FMT_NOTES.bold); else if (fmtd && pc.italic !== !!r.italic) henv.fmtNotes.add(FMT_NOTES.italic);
        const useCid = pc.font && isCjkName(pc.font);
        const segs = []; let est = 0, lossy = 0, cur = null;
        for (const ch of expandText(pc.text)) {
          const cp = ch.codePointAt(0); let code = winAnsi(cp), g;
          if (useCid && cid && (g = cid.glyph(cp))) { if (cur?.k !== 'c') segs.push(cur = { k: 'c', v: [] }); cur.v.push(g.cid); est += cid.advance1000(cp); stats.cidChars++; continue; }
          if (code >= 0) { if (cur?.k !== 's') segs.push(cur = { k: 's', v: [] }); cur.v.push(code); est += stdWidth(std, code); continue; }
          if (cid && (g = cid.glyph(cp))) { if (cur?.k !== 'c') segs.push(cur = { k: 'c', v: [] }); cur.v.push(g.cid); est += cid.advance1000(cp); stats.cidChars++; continue; }
          if (!ch.trim()) { code = 0x20; if (cur?.k !== 's') segs.push(cur = { k: 's', v: [] }); cur.v.push(code); est += stdWidth(std, code); continue; }
          lossy++; skipped.add(ch); continue; // no glyph anywhere: leave it out (never a '?' or an empty box)
        }
        stats.lossyChars += lossy; if (!segs.length) continue; any = true; if (!est0) est0 = est;
        s += hex2rgb(pc.color).map(pdfNum).join(' ') + ' rg ';
        if (!fmtd && !r.edited && r.width > 0 && est > 0) { const sc = r.width / (est / 1000 * r.size) * 100; if (sc > 40 && sc < 200 && Math.abs(sc - 100) > 0.5) s += pdfNum(sc) + ' Tz '; }
        for (const sg of segs) {
          if (sg.k === 's') { s += '/' + fontRes('F' + std, stdId(std)) + ' ' + pdfNum(k) + ' Tf ('; for (const c of sg.v) s += (c < 32 || c > 126 || c === 40 || c === 41 || c === 92) ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c); s += ') Tj '; }
          else { s += '/' + fontRes('FC', cidId) + ' ' + pdfNum(k) + ' Tf <' + sg.v.map(c => c.toString(16).padStart(4, '0')).join('') + '> Tj '; }
        }
        const w1 = est / 1000 * pc.size; // advance in pt; the line rectangles live in pt space along the baseline
        if (pc.underline || pc.strike) { const rc = lineRects(pc, w1); if (rc) lines += `q ${hex2rgb(pc.color).map(pdfNum).join(' ')} rg ${[M[0] / r0, M[1] / r0, M[2] / r0, M[3] / r0, M[4] + off * M[0] / r0, M[5] + off * M[1] / r0].map(pdfNum).join(' ')} cm ${rc}Q `; }
        off += w1;
      }
      if (!any) return;
      body.push(s + 'ET Q' + (lines ? ' ' + lines : ''));
    };
    if (raster) {
      const edited = runs.filter(q => q.edited && !q.added && q.orig), bg = await opts.rasterize(page, edited.map(q => ({ x: q.x, y: q.y - q.size * 0.25, w: Math.max(q.width, 1), h: q.size * 1.15 })));
      const jid = w.alloc(); await writeJpeg(w, jid, bg);
      res.xo.set('Bg', jid); const [x0, y0, x1, y1] = mp.view;
      body.push(`q ${pdfNum(x1 - x0)} 0 0 ${pdfNum(y1 - y0)} ${pdfNum(x0)} ${pdfNum(y0)} cm /Bg Do Q`);
      for (const r of runs) {
        if (r.edited && !r.added && r.orig) { // cover the original words, then typeset the new ones visibly
          const cover = bg.samples?.[edited.indexOf(r)] || r.bg; // the colour just outside the old words (white when the picture could not be sampled)
          body.push(`q ${(cover ? hex2rgb(cover) : [1, 1, 1]).map(pdfNum).join(' ')} rg ${pdfNum(r.x)} ${pdfNum(r.y - r.size * 0.25)} ${pdfNum(Math.max(r.width, 1))} ${pdfNum(r.size * 1.15)} re f Q`);
          await emitText(r, null);
        } else if (r.added) await emitText(r, null);
        else if (r.str && !r.invisible) { r.hideOriginal = true; await emitText(r, null); r.hideOriginal = false; }
      }
      stats.rasterPages++;
    } else {
      const st = new State(OPS); let pending = null, cm = ID; const gsCache = new Map();
      const emitted = new Set(); const byOrd = new Map(); for (const r of runs) if (r.ord >= 0) byOrd.set(r.ord, r);
      const flushPending = () => { if (pending) { body.push(pending + ' n'); pending = null; } };
      const imgCache = new Map();
      for (let i = 0; i < ol.fnArray.length; i++) {
        const fn = ol.fnArray[i], a = ol.argsArray[i], n = names[fn];
        if (pending && n !== 'clip' && n !== 'eoClip') flushPending();
        const ev = st.step(fn, a);
        if (ev) { const r = byOrd.get(ev.ord); if (r && !emitted.has(r)) { emitted.add(r); await emitText(r, inv(st.ctm)); } continue; }
        switch (n) {
          case 'save': body.push('q'); q++; break;
          case 'restore': if (q > 0) { body.push('Q'); q--; } break;
          case 'transform': body.push(arr6(a).map(pdfNum).join(' ') + ' cm'); break;
          case 'paintFormXObjectBegin': body.push('q'); q++; if (a[0]) body.push(arr6(a[0]).map(pdfNum).join(' ') + ' cm'); if (a[1]) body.push(`${pdfNum(a[1][0])} ${pdfNum(a[1][1])} ${pdfNum(a[1][2] - a[1][0])} ${pdfNum(a[1][3] - a[1][1])} re W n`); break;
          case 'paintFormXObjectEnd': if (q > 0) { body.push('Q'); q--; } break;
          case 'constructPath': {
            const paint = names[a[0]], co = a[1]; let s = '', k = 0, cx = 0, cy = 0;
            while (k < co.length) {
              const c = co[k++];
              if (c === 0) { cx = co[k]; cy = co[k + 1]; s += `${pdfNum(cx)} ${pdfNum(cy)} m `; k += 2; }
              else if (c === 1) { cx = co[k]; cy = co[k + 1]; s += `${pdfNum(cx)} ${pdfNum(cy)} l `; k += 2; }
              else if (c === 2) { s += `${pdfNum(co[k])} ${pdfNum(co[k + 1])} ${pdfNum(co[k + 2])} ${pdfNum(co[k + 3])} ${pdfNum(co[k + 4])} ${pdfNum(co[k + 5])} c `; cx = co[k + 4]; cy = co[k + 5]; k += 6; }
              else if (c === 3) { const x1 = co[k], y1 = co[k + 1], x2 = co[k + 2], y2 = co[k + 3]; s += `${pdfNum(cx + 2 / 3 * (x1 - cx))} ${pdfNum(cy + 2 / 3 * (y1 - cy))} ${pdfNum(x2 + 2 / 3 * (x1 - x2))} ${pdfNum(y2 + 2 / 3 * (y1 - y2))} ${pdfNum(x2)} ${pdfNum(y2)} c `; cx = x2; cy = y2; k += 4; }
              else if (c === 4) s += 'h ';
              else break;
            }
            if (paint === 'endPath') pending = s.trim(); else body.push(s + PAINT[paint]);
            break;
          }
          case 'clip': if (pending) { body.push(pending + ' W n'); pending = null; } break;
          case 'eoClip': if (pending) { body.push(pending + ' W* n'); pending = null; } break;
          case 'setLineWidth': body.push(pdfNum(a[0]) + ' w'); break;
          case 'setLineCap': body.push(a[0] + ' J'); break;
          case 'setLineJoin': body.push(a[0] + ' j'); break;
          case 'setMiterLimit': body.push(pdfNum(a[0]) + ' M'); break;
          case 'setDash': body.push('[' + Array.from(a[0]).map(pdfNum).join(' ') + '] ' + pdfNum(a[1]) + ' d'); break;
          case 'setFillRGBColor': body.push(hex2rgb(a[0]).map(pdfNum).join(' ') + ' rg'); break;
          case 'setStrokeRGBColor': body.push(hex2rgb(a[0]).map(pdfNum).join(' ') + ' RG'); break;
          case 'setGState': {
            let d = '';
            for (const [k, v] of a) { if (k === 'CA' || k === 'ca') d += `/${k} ${pdfNum(v)} `; else if (k === 'LW') d += `/LW ${pdfNum(v)} `; else if (k === 'BM' && BLEND[Array.isArray(v) ? v[0] : v]) d += `/BM /${BLEND[Array.isArray(v) ? v[0] : v]} `; }
            if (d) { let nm = gsCache.get(d); if (!nm) { nm = 'G' + gsCache.size; gsCache.set(d, nm); res.gs.set(nm, d); } body.push('/' + nm + ' gs'); }
            break;
          }
          case 'paintSolidColorImageMask': body.push('0 0 1 1 re f'); break;
          case 'paintImageXObject': case 'paintInlineImageXObject': {
            const key = n === 'paintImageXObject' ? a[0] : null; let nm = key && imgCache.get(key);
            if (!nm) {
              let img = n === 'paintInlineImageXObject' ? a[0] : null;
              if (!img) img = await fetchObj(page, a[0]);
              const id = img ? await writeImage(w, img, compress, model.limits.maxImagePixels) : 0;
              if (!id) { warnings.push(`Page ${mp.number}: a picture could not be copied.`); break; }
              nm = 'I' + res.xo.size; res.xo.set(nm, id); if (key) imgCache.set(key, nm); stats.images++;
            }
            body.push('/' + nm + ' Do'); break;
          }
          default: break;
        }
      }
      flushPending(); while (q-- > 0) body.push('Q');
      for (const r of runs) if (!emitted.has(r)) await emitText(r, null); // added / unmatched runs go on top
      stats.vectorPages++;
    }
    if (placePics) { const pp = await placePics(mp.number - 1, { box: mp.view, rotate: mp.rotate, userUnit: 1 }); if (pp) { body.push('q', pp.content.trim(), 'Q'); for (const [k, id] of pp.xo) res.xo.set(k, id); stats.pictures = (stats.pictures || 0) + 1; } }
    // content stream + page object
    const cId = w.alloc(); await w.stream(cId, '', latin1(body.join('\n')), { compress });
    const pId = w.alloc(); const [x0, y0, x1, y1] = mp.view;
    let r = '/Resources << ';
    if (res.fonts.size) r += '/Font << ' + [...res.fonts].map(([k, id]) => `/${k} ${id} 0 R`).join(' ') + ' >> ';
    if (res.xo.size) r += '/XObject << ' + [...res.xo].map(([k, id]) => `/${k} ${id} 0 R`).join(' ') + ' >> ';
    if (res.gs.size) r += '/ExtGState << ' + [...res.gs].map(([k, d]) => `/${k} << ${d}>>`).join(' ') + ' >> ';
    r += '>>';
    w.obj(pId, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [${[x0, y0, x1, y1].map(pdfNum).join(' ')}] ${mp.rotate ? '/Rotate ' + mp.rotate + ' ' : ''}${r} /Contents ${cId} 0 R >>`);
    kids.push(pId); stats.pages++; page.cleanup?.();
  }
  // shared objects
  for (const [n, id] of stdFonts) w.obj(id, `<< /Type /Font /Subtype /Type1 /BaseFont /${n} ${/Symbol|Zapf/.test(n) ? '' : '/Encoding /WinAnsiEncoding '}>>`);
  for (const f of cidFonts.values()) if (f) await f.cid.write(w, compress, f.id);
  copier?.flush();
  for (const m of henv.fmtNotes) if (!warnings.includes(m)) warnings.push(m);
  w.obj(pagesId, `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  w.obj(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const d = new Date(), z = n => String(n).padStart(2, '0');
  w.obj(infoId, `<< /Producer (HMP PDF rebuild) ${model.title ? '/Title ' + pdfTextString(model.title) + ' ' : ''}/CreationDate (D:${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z) >>`);
  stats.peakBufferedBytes = w.peakBuffered;
  const blob = w.finish(catalogId, infoId, Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join(''));
  if (skipped.size) warnings.push('Some characters have no glyph in the available fonts and were left out: ' + [...skipped].join(' '));
  stats.skipped = [...skipped].join(''); stats.log = log; stats.fallbackFonts = [...cidFonts.values()].filter(Boolean).length; stats.builtinFontLoaded = [...cidFonts.keys()].some(k => k !== 'user');
  stats.size = blob.size;
  return { blob, warnings, stats, notice: fallbackUsed ? FALLBACK_NOTICE : '', skipped: stats.skipped };
}

async function writeJpeg(w, id, bg) {
  await w.stream(id, `/Type /XObject /Subtype /Image /Width ${bg.width} /Height ${bg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, bg.jpeg, { compress: false, raw: true });
}
// Converts a PDF.js image object to an Image XObject. Returns object id or 0.
async function writeImage(w, img, compress, maxPx, opts = {}) {
  let { width: iw, height: ih, data, kind } = img;
  if (!data && img.bitmap) { // browser: ImageBitmap -> pixels
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(iw, ih) : Object.assign(document.createElement('canvas'), { width: iw, height: ih });
    const c = cv.getContext('2d'); c.drawImage(img.bitmap, 0, 0); data = c.getImageData(0, 0, iw, ih).data; kind = 3;
  }
  if (!data || !iw || !ih) return 0;
  let step = 1; while ((iw / step) * (ih / step) > maxPx) step++;
  const ow = Math.floor(iw / step), oh = Math.floor(ih / step);
  let cs, bpc = 8, raw, alpha = null;
  if (kind === 1) { // 1 bit gray, rows padded to bytes
    if (step === 1) { cs = '/DeviceGray'; bpc = 1; raw = data; }
    else { cs = '/DeviceGray'; raw = new Uint8Array(ow * oh); const rb = (iw + 7) >> 3; for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) raw[y * ow + x] = (data[(y * step) * rb + ((x * step) >> 3)] >> (7 - ((x * step) & 7))) & 1 ? 255 : 0; }
  } else {
    const bpp = kind === 3 ? 4 : 3; if (data.length < iw * ih * bpp) return 0;
    raw = new Uint8Array(ow * oh * 3); let opaque = true; if (kind === 3) alpha = new Uint8Array(ow * oh);
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) { const s = ((y * step) * iw + x * step) * bpp, d = (y * ow + x) * 3; raw[d] = data[s]; raw[d + 1] = data[s + 1]; raw[d + 2] = data[s + 2]; if (alpha) { alpha[y * ow + x] = data[s + 3]; if (data[s + 3] !== 255) opaque = false; } }
    if (alpha && opaque) alpha = null; cs = '/DeviceRGB';
  }
  // Browser: photographic RGB pictures are re-encoded as JPEG (much smaller than raw Flate). Node/no canvas: Flate RGB.
  if (!alpha && kind !== 1 && ow * oh >= 40000 && typeof OffscreenCanvas !== 'undefined' && opts.jpeg !== false) {
    try {
      const cv = new OffscreenCanvas(ow, oh), c2 = cv.getContext('2d'), id2 = c2.createImageData(ow, oh), px = id2.data;
      for (let i = 0, j = 0; i < ow * oh; i++, j += 3) { px[i * 4] = raw[j]; px[i * 4 + 1] = raw[j + 1]; px[i * 4 + 2] = raw[j + 2]; px[i * 4 + 3] = 255; }
      c2.putImageData(id2, 0, 0);
      const jb = new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer());
      if (jb.length < raw.length / 2) { const jid = w.alloc(); await w.stream(jid, `/Type /XObject /Subtype /Image /Width ${ow} /Height ${oh} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jb, { compress: false }); return jid; }
    } catch { /* fall back to Flate */ }
  }
  let smId = 0;
  if (alpha) { smId = w.alloc(); await w.stream(smId, `/Type /XObject /Subtype /Image /Width ${ow} /Height ${oh} /ColorSpace /DeviceGray /BitsPerComponent 8`, alpha, { compress }); }
  const id = w.alloc();
  await w.stream(id, `/Type /XObject /Subtype /Image /Width ${ow} /Height ${oh} /ColorSpace ${cs} /BitsPerComponent ${bpc}${smId ? ' /SMask ' + smId + ' 0 R' : ''}`, raw, { compress });
  return id;
}

// PDF.js resolves image objects asynchronously; wait (bounded) for the one we need.
function fetchObj(page, id) {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise(res => { const t = setTimeout(() => res(null), 15000); try { store.get(id, v => { clearTimeout(t); res(v); }); } catch { clearTimeout(t); res(null); } });
}
