// HWP 5.x binary reader -> editable document model. Own MIT code written from the public Hancom "HWP 5.0 file format"
// description (CFB container, record stream, DocInfo / BodyText records) and checked against files authored for the tests.
// Uses the app's bounded CFB reader (../../office-region/cfb-range.mjs) so only the needed streams are read.
//
// Model (all numbers are in the file's own units: HWPUNIT = 1/7200 inch, font height = 1/100 pt):
//   {kind:'hwp', fonts:[name], charShapes:[{face,height,color,bold,italic,underline,strike}], paraShapes:[{align,left,right,indent,prev,next,line,lineType}],
//    sections:[{page:{w,h,ml,mr,mt,mb,hd,ft,gutter,binding,landscape}, blocks:[para]}]
//   lineType: 0 percent, 1 fixed, 2 between lines (space only), 3 at least; line is % for 0, HWPUNIT otherwise.
//   hd/ft = header/footer margin, gutter = binding margin, binding: 0 one side, 1 facing pages, 2 top (PAGE_DEF bits 1-2)., bin:Map(id -> {ext, blob})}
//   para = {t:'p', id, ps, cs0, runs:[ {s, cs} | {tbl} | {pic} ]}
//   tbl  = {rows:[[cell]], cols, w, h}   cell = {col,row,cs,rs,w,h,paras:[para]}
//   pic  = {bin, w, h}
import {recall, distOf} from '../../password/unlocked.mjs?v=07e223bd';
import {openCfb} from '../../office-region/cfb-range.mjs?v=580cb335';
import {placeholderPng} from './hwp-placeholder.mjs?v=f4319678';
import {colorFromBgr} from '../common/bytes.mjs?v=2922f7f6';
import {inflateRaw as flateRaw} from '../../office-region/flate.mjs?v=7806cbf2';
import {checkHwpHeader, recordAt} from '../../office-region/hwp-cfb-header.mjs?v=3996efbf';

export class HwpError extends Error { constructor(code, message) { super(message); this.code = code; } }
// Pictures are not limited: each BinData stream is read from the file only when it is needed (see LazyBin). The limits below are for the TEXT streams (DocInfo, BodyText
// sections), which the editable model holds in memory.
export const LIMITS = {maxStream: 256 * 1024 * 1024, maxParas: 500000};

const T = {DOC_PROPS: 0x10, ID_MAP: 0x11, BIN_DATA: 0x12, FACE: 0x13, BORDER: 0x14, CHAR: 0x15, PARASHAPE: 0x19, STYLE: 0x1A,
  PARA: 0x42, TEXT: 0x43, CSHAPE: 0x44, LINESEG: 0x45, RANGETAG: 0x46, CTRL: 0x47, LIST: 0x48, PAGEDEF: 0x49, SHAPE: 0x4C, TABLE: 0x4D, PICTURE: 0x55};
const dv = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const check = (v, c, m) => { if (!v) throw new HwpError(c, m); };

async function collect(it, max) {
  const parts = []; let n = 0;
  for await (const b of it) { n += b.length; check(n <= max, 'too-big', 'This document is too large to edit here, but you can still read it.'); parts.push(b.slice()); }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// One inflate for the app (office-region/flate.mjs); its size limit becomes the friendly 'too-big' message here.
async function inflateRaw(u8, max) {
  try { return await flateRaw(u8, max); }
  catch (e) { if (e?.code === 'too-big') throw new HwpError('too-big', 'This document is too large to edit here, but you can still read it.'); throw e; }
}
export function records(u8) {
  const out = []; let p = 0;
  while (p + 4 <= u8.length) {
    const r = recordAt(u8, p);
    check(r, 'corrupt', 'Damaged HWP record.');
    out.push({tag: r.tag, level: r.level, d: u8.subarray(r.start, r.end)}); p = r.end;
  }
  return out;
}
const utf16 = (d, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d[o + 2 * i] | d[o + 2 * i + 1] << 8); return s; };
const bgr = colorFromBgr;   // COLORREF -> '#rrggbb' (one copy in ../common/bytes.mjs)

// A picture file that stays in the .hwp until it is needed: read (and inflated) one at a time, when a picture is drawn for the scanner, copied or written into the saved file.
// Same shape as the Blob it replaces where the app needs it: type, size (when known without reading), arrayBuffer(); plus chunks() for the streamed zip entry.
export class LazyBin {
  constructor(type, read, size) { this.type = type; this._read = read; this._size = size; this.lazy = true; }
  get size() { return this._size; }
  async bytes() {
    try { return await this._read(); }
    catch (e) { if (e instanceof HwpError) throw e; throw new HwpError('picture', 'A picture in this document could not be read, so it cannot be saved. The file may be damaged.'); }
  }
  async *chunks() { yield await this.bytes(); }
  async arrayBuffer() { const u = await this.bytes(); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); }
  async measure() { if (this._size == null) this._size = (await this.bytes()).length; return this._size; }
}
export async function readHwp(file, opts = {}) {
  try { return await readHwpInner(file, opts); }
  catch (e) {
    if (e instanceof HwpError || e?.name === 'AbortError') throw e;
    throw new HwpError('corrupt', 'This HWP file could not be prepared for editing. You can still read it.');
  }
}
async function readHwpInner(file, {signal} = {}) {
  // A distribution document whose password was typed in the viewer is read from its unlocked plain copy (password/unlocked.mjs); without it the locked check below keeps it read-only.
  const unlocked = recall(file), dist = distOf(file); if (unlocked) file = unlocked;
  let cfb;
  try { cfb = await openCfb(file, signal); } catch { throw new HwpError('format', 'This does not look like an HWP 5 document.'); }
  const {root, lookup, bytes} = cfb;
  const fh = await lookup(root, 'FileHeader');
  check(fh && fh.size >= 40, 'format', 'This does not look like an HWP 5 document.');
  const hb = await collect(bytes(fh), 4096);
  const {version: ver, compressed} = checkHwpHeader(hb, code => {
    if (code === 'format') throw new HwpError('format', 'This does not look like an HWP 5 document.');
    if (code === 'protected') throw new HwpError('protected', 'This HWP file is password protected, so it cannot be edited here.');
    if (new DataView(hb.buffer, hb.byteOffset, hb.byteLength).getUint32(36, true) & 4) throw new HwpError('protected', 'This is a distribution document. Enter its password to edit it.');
    throw new HwpError('protected', 'This HWP file is a locked copy (distribution document, DRM or copy-protected), so it stays read-only.');
  });
  const stream = async e => { const raw = await collect(bytes(e), LIMITS.maxStream); return compressed ? inflateRaw(raw, LIMITS.maxStream) : raw; };

  // ---- DocInfo
  const di = await lookup(root, 'DocInfo');
  check(di, 'format', 'HWP document information is missing.');
  const model = {kind: 'hwp', version: [ver >>> 24, (ver >>> 16) & 255, (ver >>> 8) & 255, ver & 255].join('.'), fonts: [], charShapes: [], paraShapes: [], sections: [], bin: new Map(),
    lost: ['styles (flattened)', 'headers/footers', 'footnotes/endnotes', 'drawing shapes, text boxes, equations, OLE objects', 'fields except text', 'page numbering', 'change tracking', 'scripts'], warnings: [], lostCounts: {shapes: 0, equations: 0, ole: 0, pictures: 0, headers: 0}};
  // The writer (hwp-write.mjs) patches the original streams: it keeps the (unlocked) source and, per paragraph / char shape, the records it came from.
  Object.defineProperty(model, '_file', {value: file});
  if (unlocked || dist) { model.dist = dist || {copyBlock: false, printBlock: false, flags: 0x8000}; model.warnings.push('distribution document: it can be saved as a normal document or kept as a distribution document'); }
  const binInfo = []; let idCounts = null;
  for (const r of records(await stream(di))) {
    const d = r.d;
    if (r.tag === T.ID_MAP && d.length >= 32) { idCounts = []; for (let k = 1; k <= 7; k++) idCounts.push(dv(d).getUint32(4 * k, true)); }
    else if (r.tag === T.FACE) { const n = d[1] | d[2] << 8; model.fonts.push(utf16(d, 3, Math.min(n, (d.length - 3) >> 1))); }
    else if (r.tag === T.CHAR && d.length >= 56) {
      const v = dv(d), attr = v.getUint32(46, true);
      const cs = {face: v.getUint16(0, true), faces: [0, 1, 2, 3, 4, 5, 6].map(k => v.getUint16(2 * k, true)), height: v.getInt32(42, true), color: bgr(v.getUint32(52, true)), bold: !!(attr & 2), italic: !!(attr & 1),
        underline: ((attr >> 2) & 3) === 1, strike: ((attr >> 18) & 7) !== 0};
      Object.defineProperty(cs, '_d', {value: d});
      model.charShapes.push(cs);
    } else if (r.tag === T.PARASHAPE && d.length >= 24) {
      const v = dv(d), a = v.getUint32(0, true);
      // Line spacing: files from 5.0.2.5 on carry attr3 (bits 0-4 = type) at 46 and the spacing at 50; older files only the
      // legacy pair (attr1 bits 0-1 = type: percent / fixed / space only, value at 24). Use the new pair when it is filled in.
      let line = d.length >= 28 ? v.getInt32(24, true) : 160, lineType = (a & 3) === 3 ? 0 : a & 3;
      if (d.length >= 54 && v.getUint32(50, true) > 0 && (v.getUint32(46, true) & 31) <= 3) { lineType = v.getUint32(46, true) & 31; line = v.getUint32(50, true); }
      model.paraShapes.push({align: [0, 1, 2, 3, 0, 0][(a >> 2) & 7] ?? 0, left: v.getInt32(4, true), right: v.getInt32(8, true), indent: v.getInt32(12, true), prev: v.getInt32(16, true), next: v.getInt32(20, true), line, lineType});
    } else if (r.tag === T.BIN_DATA) {
      const v = dv(d), type = v.getUint16(0, true) & 15;
      if (type === 1) binInfo.push({id: v.getUint16(2, true), type, d}); // embedded picture file: BinData/BIN<id>.<ext>
    }
  }
  // Fonts are stored per language group (Hangul, Latin, Hanja, Japanese, other, symbol, user); keep each group's own names.
  if (idCounts && idCounts.every(n => n >= 0) && idCounts.reduce((a, b) => a + b, 0) === model.fonts.length) { let o = 0; model.fontLangs = idCounts.map(n => model.fonts.slice(o, o += n)); }
  Object.defineProperty(model, '_orig', {value: {cs: model.charShapes.length, faces: model.fontLangs ? model.fontLangs.map(l => l.length) : null}});
  if (!model.charShapes.length) model.charShapes.push({face: 0, height: 1000, color: '#000000', bold: false, italic: false, underline: false, strike: false});
  if (!model.paraShapes.length) model.paraShapes.push({align: 0, left: 0, right: 0, indent: 0, prev: 0, next: 0, line: 160, lineType: 0});
  if (!model.fonts.length) model.fonts.push('Malgun Gothic');

  // ---- BinData (pictures): BIN_DATA record of the embedded type: attr u16, id u16, extension (u16 length + UTF-16). Only the directory entry is looked up here; the bytes are
  // read when needed (LazyBin), one picture at a time, whatever the number and size of the pictures.
  const binDir = await lookup(root, 'BinData');
  for (const b of binInfo) {
    const dd = b.d, n = dd[4] | dd[5] << 8, ext = utf16(dd, 6, Math.min(n, (dd.length - 6) >> 1)).toLowerCase().replace(/[^a-z0-9]/g, '');
    const name = 'BIN' + b.id.toString(16).toUpperCase().padStart(4, '0') + '.' + ext;
    const e = binDir ? await lookup(binDir, name) : null;
    const mode = (dv(dd).getUint16(0, true) >> 4) & 3, packed = mode === 1 || (mode === 0 && compressed), mime = 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
    const gone = () => { throw new HwpError('picture', 'A picture file inside this document is missing, so it cannot be saved. The file may be damaged.'); };
    const read = !e || e.type !== 2 ? gone : async () => {
      let raw = await collect(bytes(e), 2 * 1024 * 1024 * 1024);
      if (packed) { try { raw = await flateRaw(raw, 2 * 1024 * 1024 * 1024); } catch { /* stored as is */ } }
      return raw;
    };
    model.bin.set(b.id, {ext: ext === 'jpeg' ? 'jpg' : ext, blob: new LazyBin(mime, read, e && !packed ? e.size : undefined)});
  }

  // ---- BodyText
  const body = await lookup(root, 'BodyText');
  check(body && body.type === 1, 'format', 'HWP body text is missing.');
  let paraCount = 0;
  for (let si = 0; si < 64; si++) {
    const e = await lookup(body, 'Section' + si);
    if (!e) break;
    const recs = records(await stream(e));
    const sec = {page: {w: 59528, h: 84188, ml: 8504, mr: 8504, mt: 5668, mb: 4252, hd: 4252, ft: 4252, gutter: 0, binding: 0, landscape: false}, blocks: []};
    const ctx = {model, sec, count: () => { check(++paraCount <= LIMITS.maxParas, 'too-big', 'This document is too large to edit here, but you can still read it.'); }};
    let i = 0;
    while (i < recs.length) {
      if (recs[i].tag === T.PARA && recs[i].level === 0) { const [p, next] = parsePara(recs, i, ctx); sec.blocks.push(p); i = next; }
      else i++;
    }
    Object.defineProperty(sec, '_recs', {value: recs}); Object.defineProperty(sec, '_name', {value: 'Section' + si});
    model.sections.push(sec);
  }
  check(model.sections.length, 'format', 'HWP body text is missing.');
  numberParas(model);
  return model;
}

// Parse the paragraph whose PARA_HEADER is recs[i]; returns [para, indexAfter].
function parsePara(recs, i, ctx) {
  ctx.count();
  const h = recs[i], L = h.level, v = dv(h.d);
  let j = i + 1;
  while (j < recs.length && recs[j].level > L) j++;
  const sub = recs.slice(i + 1, j);
  const para = {t: 'p', ps: h.d.length >= 10 ? v.getUint16(8, true) : 0, runs: []};
  let text = null, shapes = [];
  const ctrls = []; // [{rec, children}]
  const src = {h, text: null, cshape: [], lineseg: [], range: []};
  for (let k = 0; k < sub.length; k++) {
    const r = sub[k];
    if (r.level !== L + 1) continue;
    if (r.tag === T.TEXT) { text = r.d; src.text = r; }
    else if (r.tag === T.LINESEG) src.lineseg.push(r);
    else if (r.tag === T.RANGETAG) src.range.push(r);
    else if (r.tag === T.CSHAPE) { src.cshape.push(r); for (let o = 0; o + 8 <= r.d.length; o += 8) shapes.push([dv(r.d).getUint32(o, true), dv(r.d).getUint32(o + 4, true)]); }
    else if (r.tag === T.CTRL) { let e = k + 1; while (e < sub.length && sub[e].level > L + 1) e++; ctrls.push({rec: r, kids: sub.slice(k + 1, e)}); k = e - 1; }
  }
  if (!shapes.length) shapes.push([0, 0]);
  const csAt = pos => { let id = shapes[0][1]; for (const [p, c] of shapes) { if (p <= pos) id = c; else break; } return id; };
  para.cs0 = shapes[0][1];
  let cur = null, ci = 0; const push = (ch, pos) => {
    const cs = csAt(pos);
    if (!cur || cur.cs !== cs) { cur = {s: '', cs}; para.runs.push(cur); }
    cur.s += ch;
  };
  if (text) {
    const n = text.length >> 1;
    for (let u = 0; u < n; u++) {
      const c = text[2 * u] | text[2 * u + 1] << 8;
      if (c >= 32) push(String.fromCharCode(c), u);
      else if (c === 10) push('\n', u);
      else if (c === 13) { /* paragraph end */ }
      else if (c === 9) { push('\t', u); u += 7; }
      else if (c === 24) push('-', u);
      else if (c === 30 || c === 31) push(' ', u);
      else if ([1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23].includes(c)) {
        // extended control: 8 UTF-16 units, pairs with the next CTRL_HEADER record
        const ctl = ctrls[ci++];
        u += 7; cur = null;
        if (c === 11 && ctl) { const obj = parseObject(ctl, ctx); if (obj) para.runs.push(obj); else ctx.model.warnings.push('object not kept'); }
        else if (c === 2 && ctl) readSecd(ctl, ctx);
        else if (c === 16 && ctl) { const hid = String.fromCharCode(ctl.rec.d[3], ctl.rec.d[2], ctl.rec.d[1], ctl.rec.d[0]); if (hid === 'head' || hid === 'foot') ctx.model.lostCounts.headers++; }
      } else if (c >= 4 && c <= 8 || c === 19 || c === 20) { u += 7; }
    }
  }
  for (const r of para.runs) if (r.s) r.s.charCodeAt(0); // flatten V8 rope strings built char by char
  Object.defineProperty(para, '_src', {value: src});
  return [para, j];
}

function readSecd(ctl, ctx) {
  const id = String.fromCharCode(...[3, 2, 1, 0].map(k => ctl.rec.d[k]));
  if (id !== 'dces' && id !== 'secd') return;
  for (const r of ctl.kids) if (r.tag === T.PAGEDEF && r.d.length >= 40) {
    const v = dv(r.d), p = ctx.sec.page;
    p.w = v.getUint32(0, true); p.h = v.getUint32(4, true); p.ml = v.getUint32(8, true); p.mr = v.getUint32(12, true); p.mt = v.getUint32(16, true); p.mb = v.getUint32(20, true);
    p.hd = v.getUint32(24, true); p.ft = v.getUint32(28, true); p.gutter = v.getUint32(32, true);
    const attr = v.getUint32(36, true);
    p.landscape = !!(attr & 1); p.binding = (attr >> 1) & 3;
  }
}

// A picture keeps how it sits on the page: inline or floating (relative to paper / page / paragraph / column), offsets, stacking value and crop.
// Object header (ctl.rec.d): id(4) attr(4) vertOffset(4) horzOffset(4) width(4) height(4) zOrder(4). attr bits: 0 as a character, 3-4 vertical
// relative to (0 paper, 1 page, 2 paragraph), 5-7 vertical align, 8-9 horizontal relative to (0 paper, 1 page, 2 column, 3 paragraph),
// 10-12 horizontal align, 21-23 text wrap (4 behind text, 5 in front of text). PICTURE record: crop rectangle (4 x i32) at offset 44.
function pictureOf(ctl, pic, v, bin, w, h, ctx) {
  const out = {bin, w, h}, d = ctl.rec.d;
  if (d.length >= 28) {
    const attr = v.getUint32(4, true);
    out.place = {
      inline: !!(attr & 1), vertRelTo: (attr >> 3) & 3, vertAlign: (attr >> 5) & 7, horzRelTo: (attr >> 8) & 3, horzAlign: (attr >> 10) & 7, wrap: (attr >> 21) & 7,
      vertOffset: v.getInt32(8, true), horzOffset: v.getInt32(12, true),
    };
    out.z = v.getInt32(24, true);
  }
  if (pic.d.length >= 60) {
    const p = dv(pic.d), l = p.getInt32(44, true), t = p.getInt32(48, true), r = p.getInt32(52, true), bt = p.getInt32(56, true);
    // The picture's full size (imgDim) sits after the effect flags at the end of the record (border opacity 1, instance id 4, effect flags 4, size 8); rHWP
    // reads it the same way. The crop rectangle is in those units, so the cut-away shares are rect / size (right and bottom: 1 - rect / size).
    // Records with picture effects (flags != 0) have the size further on; they fall back to the rectangle's own right / bottom edge below.
    let dim = null;
    if (pic.d.length >= 90 && p.getUint32(78, true) === 0) { const dw = p.getUint32(82, true), dh = p.getUint32(86, true); if (dw > 0 && dh > 0 && dw < 1e8 && dh < 1e8) dim = {w: dw, h: dh}; }
    if (r > l && bt > t) {
      if (dim) { out.dim = dim; out.cropRect = {l, t, r, b: bt}; }
      else if (l > 0 || t > 0) out.cropRect = {l, t, r, b: bt};   // size unknown: take the rectangle's right / bottom edge as the full size (only left / top crops are seen)
    }
  }
  return out;
}
function parseObject(ctl, ctx) {
  const d = ctl.rec.d, id = String.fromCharCode(d[3], d[2], d[1], d[0]);
  if (d.length < 24) return null;
  const v = dv(d), w = v.getUint32(16, true), hh = v.getUint32(20, true);
  if (id === 'tbl ') return {tbl: parseTable(ctl, ctx, w, hh)};
  if (id === 'gso ') {
    const pic = ctl.kids.find(r => r.tag === T.PICTURE);
    if (pic && pic.d.length >= 73) { const bin = dv(pic.d).getUint16(71, true); if (ctx.model.bin.has(bin)) return {pic: pictureOf(ctl, pic, v, bin, w, hh, ctx)}; }
    if (pic) ctx.model.lostCounts.pictures++; else if (ctl.kids.some(r => r.tag === 0x54)) ctx.model.lostCounts.ole++; else ctx.model.lostCounts.shapes++;
    return placeholder(ctx, w, hh);
  }
  if (id === 'eqed') { ctx.model.lostCounts.equations++; return placeholder(ctx, w, hh); }
  return null;
}
// Objects the HWPX writer cannot carry (drawings, text boxes, equations, OLE, unsupported pictures) become a grey picture box of
// the same size, so the layout around them stays. Thin lines (under about 3 mm) are dropped.
function placeholder(ctx, w, h) {
  if (w < 800 || h < 800) return null;
  if (!ctx.model.bin.has('ph')) ctx.model.bin.set('ph', {ext: 'png', blob: placeholderPng()});
  return {pic: {bin: 'ph', w, h, placeholder: true}};
}

function parseTable(ctl, ctx, w, h) {
  const kids = ctl.kids, tbl = {rows: [], rowCnt: 0, cols: 0, w, h};
  const th = kids.find(r => r.tag === T.TABLE);
  if (th && th.d.length >= 8) { tbl.rowCnt = dv(th.d).getUint16(4, true); tbl.cols = dv(th.d).getUint16(6, true); }
  const L = ctl.rec.level + 1;
  const cells = [];
  let k = 0;
  while (k < kids.length) {
    const r = kids[k];
    if (r.tag === T.LIST && r.level === L && r.d.length >= 34) {
      const v = dv(r.d);
      const cell = {col: v.getUint16(8, true), row: v.getUint16(10, true), cs: v.getUint16(12, true) || 1, rs: v.getUint16(14, true) || 1, w: v.getUint32(16, true), h: v.getUint32(20, true), paras: []};
      k++;
      while (k < kids.length && !(kids[k].tag === T.LIST && kids[k].level === L)) {
        if (kids[k].tag === T.PARA && kids[k].level === L) { const [p, nx] = parsePara(kids, k, ctx); cell.paras.push(p); k = nx; }
        else k++;
      }
      cells.push(cell);
    } else k++;
  }
  const rows = new Map();
  for (const c of cells) { if (!rows.has(c.row)) rows.set(c.row, []); rows.get(c.row).push(c); }
  tbl.rows = [...rows.keys()].sort((a, b) => a - b).map(r => rows.get(r).sort((a, b) => a.col - b.col));
  tbl.rowCnt = tbl.rows.length; tbl.cols = tbl.rows.reduce((m, r) => r.reduce((n, c) => Math.max(n, c.col + c.cs), m), Math.max(tbl.cols, 1));
  return tbl;
}

// Stable ids, the same scheme as the existing HWPX editor: "<section index>:<n>" where n counts every paragraph of the
// section in document order, a paragraph before the paragraphs nested in its tables.
export function numberParas(model) {
  model.paras = [];
  model.sections.forEach((sec, si) => {
    let n = 0;
    const walk = p => {
      p.id = si + ':' + n++; p.sec = si; model.paras.push(p);
      for (const r of p.runs) if (r.tbl) for (const row of r.tbl.rows) for (const c of row) for (const q of c.paras) walk(q);
    };
    for (const p of sec.blocks) walk(p);
  });
}
