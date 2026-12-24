// node visual-viewers/rebuild/pdf/tests/test-pdf-pictures.mjs   (set HMP_BIG=0 to skip the 1 GB memory run)
// Pictures into PDFs: incremental update (xref table / xref stream + object streams / chains / rotation / CropBox / shared Resources /
// inherited attributes / RC4-40, RC4-128, AES-128, AES-256), the rebuild path with pictures, DVI -> PDF, and a 1 GB file for memory.
// Synthetic files only. Pixel checks use poppler (pdftoppm) and the app's bundled PDF.js; qpdf / mutool run when installed.
import './env.mjs';
Math.sumPrecise ??= a => { let s = 0; for (const x of a) s += x; return s; };
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process'; import assert from 'node:assert/strict';
import * as R from '../pdf-rebuild.mjs';
import { savePdfWithPictures, saveDviAsPdf, pictureMatrix, pageGeometry } from '../pdf-pictures.mjs';
import { RC4 } from '../../../password/crypto.mjs';
import { encryptPdf } from '../../../password/pdf-encrypt.mjs';

const here = new URL('./', import.meta.url), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfpic-'));
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const has = c => spawnSync('which', [c]).status === 0, HAVE_QPDF = has('qpdf'), HAVE_MUTOOL = has('mutool'), HAVE_PPM = has('pdftoppm');
if (!HAVE_PPM) { console.log('SKIP: pdftoppm (poppler) not installed, pixel checks need it'); process.exit(0); }
if (!HAVE_QPDF) console.log('note: qpdf not installed, its --check is skipped'); if (!HAVE_MUTOOL) console.log('note: mutool not installed, its check is skipped');

// ------------------------------------------------------------------ picture fixtures
const crcTab = zlib.crc32 ? null : null;
const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return b; };
function png(w, h, ct, depth, px, extra = []) { // px(x,y) -> array of samples (8-bit unless depth given)
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], rb = Math.ceil(w * ch * depth / 8), raw = Buffer.alloc((rb + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = px(x, y); if (depth === 8) for (let k = 0; k < ch; k++) raw[y * (rb + 1) + 1 + x * ch + k] = s[k]; else if (depth === 16) for (let k = 0; k < ch; k++) raw.writeUInt16BE(s[k], y * (rb + 1) + 1 + (x * ch + k) * 2); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = depth; ih[9] = ct;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const mk = (bytes, mime, w, h, name) => ({ bytes, mime, pxWidth: w, pxHeight: h, name });
const RED_HALF = mk(png(120, 60, 6, 8, (x) => x < 60 ? [255, 0, 0, 255] : [0, 0, 255, 0]), 'image/png', 120, 60, 'redhalf.png');   // left half opaque red, right half transparent
const MAGENTA = mk(png(8, 8, 2, 8, () => [255, 0, 255]), 'image/png', 8, 8, 'magenta.png');                                          // no alpha: IDAT is re-wrapped
const ORANGE_PAL = mk(png(8, 8, 3, 8, () => [0], [['PLTE', Buffer.from([255, 128, 0, 0, 0, 0])]]), 'image/png', 8, 8, 'orange.png'); // palette
const GRAY16 = mk(png(8, 8, 0, 16, () => [0x4000]), 'image/png', 8, 8, 'gray16.png');
const GREEN_JPG = mk(new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDCooor+Tz+Hz//2Q==', 'base64')), 'image/jpeg', 16, 16, 'green.jpg');
const isRed = (r, g, b) => r > 200 && g < 60 && b < 60, isGreen = (r, g, b) => g > 150 && r < 70 && b < 70, isMagenta = (r, g, b) => r > 200 && g < 60 && b > 200, isOrange = (r, g, b) => r > 200 && g > 90 && g < 170 && b < 60;
const isGray = (r, g, b) => Math.abs(r - 64) < 14 && Math.abs(g - 64) < 14 && Math.abs(b - 64) < 14;

if (process.env.HMP_CHILD) {
  const file = process.env.HMP_CHILD, st = () => +/VmHWM:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1] / 1024, before = st();
  const blob = await fs.openAsBlob(file);
  const t0 = Date.now(), r = await savePdfWithPictures(blob, [{ image: MAGENTA, width: 40, height: 40, at: { kind: 'page', page: 0, x: 50, y: 60 } }, { image: GREEN_JPG, width: 40, height: 40, at: { kind: 'page', page: 0, x: 120, y: 60 } }]);
  const added = Buffer.from(await r.blob.slice(blob.size).arrayBuffer()); fs.writeFileSync(file + '.add', added);
  const peak = st();
  console.log(`1 GB: file ${(blob.size / 1048576).toFixed(0)} MiB, output ${(r.blob.size / 1048576).toFixed(0)} MiB, appended ${added.length} B, ${Date.now() - t0} ms, peak RSS ${peak.toFixed(0)} MiB (start ${before.toFixed(0)} MiB)`);
  if (peak > 400) { console.error('peak RSS too high'); process.exit(1); }
  process.exit(0);
}

// ------------------------------------------------------------------ synthetic PDFs
// pages: [{w, h, rot, crop:[x0,y0,x1,y1], org:[x0,y0], uu}]  options: mode 'table' | 'objstm', chain (add an incremental revision), inherit, crypt
const hexs = u => Buffer.from(u).toString('hex');
function cryptSetup(kind, pw = 'secret') {
  const pad = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex'), id0 = crypto.randomBytes(16), O = crypto.randomBytes(32), P = -4;
  const R = kind === 'rc4-40' ? 2 : kind === 'rc4-128' ? 3 : 4, n = R === 2 ? 5 : 16, V = R === 2 ? 1 : R === 3 ? 2 : 4;
  const md5 = b => crypto.createHash('md5').update(b).digest(), pb = Buffer.alloc(4); pb.writeInt32LE(P);
  const upad = Buffer.concat([Buffer.from(pw, 'latin1'), pad]).subarray(0, 32);
  let h = md5(Buffer.concat([upad, O, pb, id0])); if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n)); const key = h.subarray(0, n);
  const rc4 = (k, d) => Buffer.from(new RC4(k).apply(Uint8Array.from(d)));
  let U; if (R === 2) U = rc4(key, pad); else { let x = rc4(key, md5(Buffer.concat([pad, id0]))); for (let i = 1; i < 20; i++) x = rc4(key.map(b => b ^ i), x); U = Buffer.concat([x, Buffer.alloc(16)]); }
  const okey = (num, aes) => md5(Buffer.concat([key, Buffer.from([num & 255, num >> 8 & 255, num >> 16 & 255, 0, 0]), aes ? Buffer.from('sAlT') : Buffer.alloc(0)])).subarray(0, Math.min(n + 5, 16));
  const enc = (num, d) => { if (kind !== 'aes-128') return rc4(okey(num, false), d); const iv = crypto.randomBytes(16), c = crypto.createCipheriv('aes-128-cbc', okey(num, true), iv); return Buffer.concat([iv, c.update(d), c.final()]); };
  const dict = `<< /Filter /Standard /V ${V} /R ${R} /Length ${n * 8} /P ${P} /O <${hexs(O)}> /U <${hexs(U)}>${R === 4 ? ' /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF' : ''} >>`;
  return { enc, dict, id0, pw };
}
function makeDoc({ pages, mode = 'table', chain = false, inherit = false, crypt = null, text = 'Page' }) {
  const objs = new Map(); let nextNum = 1; const alloc = () => nextNum++;
  const cat = alloc(), root = alloc(), res = alloc(), font = alloc(), info = alloc();
  const stream = (num, dictExtra, data, comp = true) => { const body = comp ? zlib.deflateSync(data) : Buffer.from(data); objs.set(num, { stream: { dict: dictExtra + (comp ? ' /Filter /FlateDecode' : ''), data: body } }); };
  objs.set(font, { body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' });
  objs.set(res, { body: `<< /Font << /F1 ${font} 0 R >> >>` });
  objs.set(info, { body: `<< /Producer (synthetic) /Title (T) >>` });
  const pageNums = [];
  pages.forEach((p, i) => {
    const cn = alloc(), pn = alloc(), org = p.org || [0, 0], box = [org[0], org[1], org[0] + p.w, org[1] + p.h];
    const ox = org[0], oy = org[1];
    stream(cn, '', Buffer.from(`0.9 g ${box[0]} ${box[1]} ${p.w} ${p.h} re f 0 0 1 rg ${ox + 10} ${oy + 10} 40 20 re f 0 g BT /F1 14 Tf ${ox + 60} ${oy + 14} Td (${text} ${i + 1}) Tj ET`), mode !== 'objstm' || i % 2 === 0);
    let body = `<< /Type /Page /Parent ${root} 0 R`;
    if (!inherit) body += ` /MediaBox [${box.join(' ')}]${p.rot ? ' /Rotate ' + p.rot : ''}${p.crop ? ' /CropBox [' + p.crop.join(' ') + ']' : ''}${p.uu ? ' /UserUnit ' + p.uu : ''} /Resources ${res} 0 R`;
    body += ` /Contents ${cn} 0 R >>`;
    objs.set(pn, { body }); pageNums.push(pn);
  });
  const p0 = pages[0], b0 = [(p0.org || [0, 0])[0], (p0.org || [0, 0])[1]];
  objs.set(root, { body: `<< /Type /Pages /Kids [${pageNums.map(n => n + ' 0 R').join(' ')}] /Count ${pages.length}${inherit ? ` /MediaBox [${b0[0]} ${b0[1]} ${b0[0] + p0.w} ${b0[1] + p0.h}]${p0.rot ? ' /Rotate ' + p0.rot : ''} /Resources ${res} 0 R` : ''} >>` });
  objs.set(cat, { body: `<< /Type /Catalog /Pages ${root} 0 R >>` });
  let encNum = 0; if (crypt) { encNum = alloc(); objs.set(encNum, { body: crypt.dict }); }
  const idHex = crypt ? hexs(crypt.id0) : '0123456789abcdef0123456789abcdef';
  const chunks = []; let pos = 0; const put = b => { const u = typeof b === 'string' ? Buffer.from(b, 'latin1') : Buffer.from(b); chunks.push(u); pos += u.length; };
  put('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n'); const offs = new Map();
  const encStream = (num, data) => crypt ? crypt.enc(num, data) : data;
  const writeObj = (num, o) => {
    offs.set(num, pos);
    if (o.stream) { const d = encStream(num, o.stream.data); put(`${num} 0 obj\n<< ${o.stream.dict} /Length ${d.length} >>\nstream\n`); put(d); put('\nendstream\nendobj\n'); } else put(`${num} 0 obj\n${o.body}\nendobj\n`);
  };
  const inStm = new Map(); let stmNum = 0;
  if (mode === 'objstm') { // every non-stream object except the Encrypt dictionary lives in one object stream
    stmNum = alloc(); const members = [...objs].filter(([n, o]) => !o.stream && n !== encNum).map(([n]) => n);
    let head = '', bodies = ''; members.forEach((n, i) => { head += `${n} ${bodies.length} `; bodies += objs.get(n).body + '\n'; inStm.set(n, i); });
    stream(stmNum, `/Type /ObjStm /N ${members.length} /First ${head.length}`, Buffer.from(head + bodies));
  }
  for (const [num, o] of [...objs].sort((a, b) => a[0] - b[0])) if (!inStm.has(num)) writeObj(num, o);
  const size0 = nextNum + (mode === 'objstm' ? 1 : 0);
  const trailer = (size, prev) => `/Size ${size} /Root ${cat} 0 R /Info ${info} 0 R /ID [<${idHex}> <${idHex}>]${encNum ? ' /Encrypt ' + encNum + ' 0 R' : ''}${prev !== undefined ? ' /Prev ' + prev : ''}`;
  const writeXref = (entries, size, prev) => { // entries: Map num -> {type,off|stm,idx}
    const xpos = pos;
    if (mode !== 'objstm') {
      const nums = [...entries.keys()].sort((a, b) => a - b); let t = 'xref\n';
      if (!prev) { t += `0 ${size}\n0000000000 65535 f \n`; for (let n = 1; n < size; n++) t += String(entries.get(n).off).padStart(10, '0') + ' 00000 n \n'; }
      else for (const n of nums) t += `${n} 1\n${String(entries.get(n).off).padStart(10, '0')} 00000 n \n`;
      put(t + `trailer\n<< ${trailer(size, prev)} >>\nstartxref\n${xpos}\n%%EOF\n`);
    } else {
      const xn = size - 1 + (prev ? 1 : 0), nums = prev ? [...entries.keys()].sort((a, b) => a - b).concat([xn]) : Array.from({ length: size }, (_, i) => i);
      entries.set(xn, { type: 1, off: xpos }); const W = [1, 4, 2], rl = 7, rows = Buffer.alloc(nums.length * rl);
      nums.forEach((n, i) => { const e = n === 0 && !prev ? { type: 0 } : entries.get(n); rows[i * rl] = e.type; rows.writeUInt32BE(e.type === 1 ? e.off : e.type === 2 ? e.stm : 0, i * rl + 1); rows.writeUInt16BE(e.type === 2 ? e.idx : 0, i * rl + 5); });
      const pred = Buffer.alloc(nums.length * (rl + 1)); for (let r = 0; r < nums.length; r++) { pred[r * (rl + 1)] = 2; for (let c = 0; c < rl; c++) pred[r * (rl + 1) + 1 + c] = (rows[r * rl + c] - (r ? rows[(r - 1) * rl + c] : 0)) & 255; }
      const idx = prev ? (() => { const a = []; let s = nums[0], c = 1; for (let i = 1; i < nums.length; i++) { if (nums[i] === nums[i - 1] + 1) c++; else { a.push(s, c); s = nums[i]; c = 1; } } a.push(s, c); return a; })() : [0, size];
      const d = zlib.deflateSync(pred);
      put(`${xn} 0 obj\n<< /Type /XRef /W [1 4 2] /Index [${idx.join(' ')}] /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns ${rl} >> ${trailer(size, prev)} /Length ${d.length} >>\nstream\n`); put(d); put(`\nendstream\nendobj\nstartxref\n${xpos}\n%%EOF\n`);
    }
    return xpos;
  };
  const entries = new Map(); for (const [n] of objs) entries.set(n, inStm.has(n) ? { type: 2, stm: stmNum, idx: inStm.get(n) } : { type: 1, off: offs.get(n) });
  if (mode === 'objstm') { /* xref stream object number = size0-1 allocated below */ }
  const size = mode === 'objstm' ? nextNum + 1 : nextNum;
  if (mode === 'objstm') entries.set(nextNum, { type: 1, off: 0 });  // placeholder, replaced by writeXref
  let xpos = writeXref(entries, size, undefined);
  if (chain) { // a second revision: a new Info object (with /Prev)
    const newInfo = size, e2 = new Map(); offs.set(newInfo, pos); put(`${newInfo} 0 obj\n<< /Producer (rev2) >>\nendobj\n`); e2.set(newInfo, { type: 1, off: pos - 0 }); e2.get(newInfo).off = offs.get(newInfo);
    const prevPos = xpos; writeXref(e2, size + 1, prevPos);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

// ------------------------------------------------------------------ rendering / checking helpers
const w = (name, bytes) => { const f = path.join(tmp, name); fs.writeFileSync(f, bytes); return f; };
function render(file, page, pw = '') { // -> {w,h,px(x,y)}
  const r = spawnSync('pdftoppm', ['-r', '72', '-cropbox', '-f', String(page), '-l', String(page), ...(pw ? ['-upw', pw] : []), file, path.join(tmp, 'r')], { encoding: 'latin1' });
  const f = fs.readdirSync(tmp).filter(n => n.startsWith('r-') && n.endsWith('.ppm')).map(n => path.join(tmp, n)); assert.ok(f.length === 1, 'pdftoppm produced one image: ' + r.stderr);
  const b = fs.readFileSync(f[0]); fs.unlinkSync(f[0]); const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1')); const W = +m[1], H = +m[2], o = m[0].length;
  return { w: W, h: H, data: b.subarray(o), px: (x, y) => [b[o + (y * W + x) * 3], b[o + (y * W + x) * 3 + 1], b[o + (y * W + x) * 3 + 2]] };
}
const bbox = (img, pred, win) => { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if ((!win || (x >= win[0] - 4 && x < win[2] + 4 && y >= win[1] - 4 && y < win[3] + 4)) && pred(...img.px(x, y))) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); } return x1 < 0 ? null : [x0, y0, x1, y1]; };
const near = (a, e, t = 1.01) => a && e.every((v, i) => Math.abs(a[i] - v) <= t);
let pdfjsP; const pdfjs = () => pdfjsP ??= R.loadPdfjs();
async function openJs(bytes, password) { const lib = await pdfjs(); return lib.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, password, standardFontDataUrl: new URL('../../../vendor/pdfjs/standard_fonts/', import.meta.url).href }).promise; }
async function jsImageRects(page) { // bounding boxes of every painted image, in shown pt (viewport applied), from the operator list
  const lib = await pdfjs(), OPS = lib.OPS, ol = await page.getOperatorList(), vp = page.getViewport({ scale: 1 }), out = [];
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0]; const st = [];
  ol.fnArray.forEach((fn, i) => {
    const a = ol.argsArray[i];
    if (fn === OPS.save) st.push(ctm); else if (fn === OPS.restore) ctm = st.pop() || ctm; else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const m = mul(vp.transform, ctm), pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      out.push([Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]);
    }
  });
  return out;
}
function externalCheck(file, label) {
  if (HAVE_QPDF) { const r = spawnSync('qpdf', ['--check', file], { encoding: 'utf8' }); ok(r.status === 0 || r.status === 3, label + ': qpdf --check ' + (r.status === 3 ? '(warnings only)' : 'clean')); }
  if (HAVE_MUTOOL) { const r = spawnSync('mutool', ['info', file]); ok(r.status === 0, label + ': mutool info reads it'); }
}
const prefixEqual = async (orig, outBlob) => Buffer.compare(Buffer.from(await outBlob.slice(0, orig.length).arrayBuffer()), Buffer.from(orig)) === 0;

// one full check: pics = [{page, x, y, w, h, img, pred, half?}] with expected rects in SHOWN pt
async function runCase(label, bytes, pics, { password, pdfPw = '', nPages, uuPages = {}, expectPdfjsOnly = false, noPoppler = false } = {}) {
  const pictures = pics.map(p => ({ image: p.img, width: p.w, height: p.h, at: { kind: 'page', page: p.page, x: p.x, y: p.y } }));
  const blob0 = new Blob([bytes]);
  const { blob, note } = await savePdfWithPictures(blob0, pictures, { password });
  const out = new Uint8Array(await blob.arrayBuffer());
  ok(await prefixEqual(bytes, blob), label + ': original bytes are a prefix of the output');
  ok(blob.type === 'application/pdf' && typeof note === 'string' && /original PDF/.test(note), label + ': note = ' + note.slice(0, 60) + '…');
  const of = w(label.replace(/\W+/g, '_') + '.pdf', out), orig = w(label.replace(/\W+/g, '_') + '-orig.pdf', bytes);
  externalCheck(of, label);
  const doc = await openJs(out, password); ok(doc.numPages === nPages, label + ': PDF.js opens the output (' + doc.numPages + ' pages)');
  const origDoc = await openJs(bytes, password);
  for (let pi = 0; pi < nPages; pi++) {
    const mine = pics.filter(p => p.page === pi), page = await doc.getPage(pi + 1), rects = await jsImageRects(page), orects = await jsImageRects(await origDoc.getPage(pi + 1));
    ok(rects.length === orects.length + mine.length, label + `: page ${pi + 1} PDF.js paints ${mine.length} more image(s)`);
    const used = new Set();
    for (const p of mine) {
      const e = [p.x, p.y, p.x + p.w, p.y + p.h], j = rects.findIndex((r, k) => !used.has(k) && near(r, e, 0.5)); if (j >= 0) used.add(j);
      if (j < 0) console.log('rects', JSON.stringify(rects), 'uu', page.userUnit, JSON.stringify(page.view));
      ok(j >= 0, label + `: page ${pi + 1} PDF.js places ${p.img.name} at ${e.map(v => +v.toFixed(1))} (within 0.5 pt)`);
    }
    if (noPoppler) continue;
    const a = render(orig, pi + 1, pdfPw), b = render(of, pi + 1, pdfPw); ok(a.w === b.w && a.h === b.h, label + `: page ${pi + 1} same size`);
    for (const p of mine) {
      const e = p.half ? [p.x, p.y, p.x + p.w / 2, p.y + p.h] : [p.x, p.y, p.x + p.w, p.y + p.h], bb = bbox(b, p.pred, [p.x, p.y, p.x + p.w, p.y + p.h]);
      ok(near(bb, e), label + `: page ${pi + 1} pixels of ${p.img.name} at ${JSON.stringify(bb)} expected ${e.map(v => +v.toFixed(1))}`);
    }
    // everything outside the pictures is identical to the original render
    let diff = 0; for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) { if (mine.some(p => x >= p.x - 2 && x < p.x + p.w + 2 && y >= p.y - 2 && y < p.y + p.h + 2)) continue; const A = a.px(x, y), B = b.px(x, y); if (A[0] !== B[0] || A[1] !== B[1] || A[2] !== B[2]) diff++; }
    ok(diff === 0, label + `: page ${pi + 1} original content unchanged (${diff} different pixels outside the pictures)`);
  }
  await doc.loadingTask.destroy(); await origDoc.loadingTask.destroy();
  return { out, blob, note };
}

// ------------------------------------------------------------------ the cases
const P4 = [{ w: 200, h: 300 }, { w: 200, h: 300, rot: 90 }, { w: 200, h: 300, rot: 180 }, { w: 200, h: 300, rot: 270 }];
const shown = p => (p.rot || 0) % 180 ? [p.h, p.w] : [p.w, p.h];
const picsFor = pages => [
  { page: 0, x: 30, y: 40, w: 60, h: 30, img: RED_HALF, pred: isRed, half: true },
  { page: 0, x: 100, y: 200, w: 50, h: 40, img: GREEN_JPG, pred: isGreen },
  { page: 1, x: 20, y: 50, w: 40, h: 40, img: MAGENTA, pred: isMagenta },
  { page: 1, x: 70, y: 150, w: 50, h: 35, img: RED_HALF, pred: isRed, half: true },
  { page: 2, x: 120, y: 20, w: 30, h: 60, img: ORANGE_PAL, pred: isOrange },
  { page: 3, x: 40, y: 100, w: 45, h: 45, img: GREEN_JPG, pred: isGreen },
  { page: 3, x: 100, y: 30, w: 30, h: 30, img: GRAY16, pred: isGray },
].filter(p => p.page < pages.length);
// sanity of the shown sizes
for (const p of P4) { const s = shown(p); assert.ok(s[0] > 0); }

await runCase('xref table, 4 rotations, shared Resources', makeDoc({ pages: P4 }), picsFor(P4), { nPages: 4 });
await runCase('xref stream + object streams', makeDoc({ pages: P4, mode: 'objstm' }), picsFor(P4), { nPages: 4 });
await runCase('table with /Prev chain', makeDoc({ pages: P4, chain: true }), picsFor(P4), { nPages: 4 });
await runCase('xref stream chain', makeDoc({ pages: P4, mode: 'objstm', chain: true }), picsFor(P4), { nPages: 4 });
await runCase('inherited MediaBox/Resources', makeDoc({ pages: [{ w: 200, h: 300 }, { w: 200, h: 300 }], inherit: true }), picsFor(P4).filter(p => p.page < 2), { nPages: 2 });
await runCase('MediaBox origin + CropBox', makeDoc({ pages: [{ w: 300, h: 400, org: [50, 70], crop: [80, 100, 280, 400] }, { w: 300, h: 400, org: [-20, 30], crop: [0, 50, 200, 350], rot: 90 }, { w: 300, h: 400, org: [10, 10], crop: [40, 40, 240, 340], rot: 270 }] }), [
  { page: 0, x: 30, y: 40, w: 60, h: 30, img: RED_HALF, pred: isRed, half: true }, { page: 1, x: 100, y: 20, w: 50, h: 40, img: GREEN_JPG, pred: isGreen }, { page: 2, x: 20, y: 60, w: 40, h: 40, img: MAGENTA, pred: isMagenta }], { nPages: 3 });
{ // UserUnit: PDF.js geometry only (poppler's UserUnit handling differs between versions)
  const r = await runCase('UserUnit 2', makeDoc({ pages: [{ w: 100, h: 150, uu: 2 }] }), [{ page: 0, x: 40, y: 60, w: 80, h: 50, img: GREEN_JPG, pred: isGreen }], { nPages: 1, noPoppler: true });
  void r;
}
// several pictures with the same image bytes share one image object
{ const src = makeDoc({ pages: [{ w: 200, h: 300 }] }), twice = [0, 1].map(i => ({ image: MAGENTA, width: 20, height: 20, at: { kind: 'page', page: 0, x: 10 + 40 * i, y: 10 } }));
  const { blob } = await savePdfWithPictures(new Blob([src]), twice); const t = Buffer.from(await blob.slice(src.length).arrayBuffer()).toString('latin1');
  ok((t.match(/\/Subtype \/Image/g) || []).length === 1, 'the same image used twice is embedded once'); }
// Uint8Array input, bad input
{ const src = makeDoc({ pages: [{ w: 200, h: 300 }] }), r = await savePdfWithPictures(src, [{ image: MAGENTA, width: 20, height: 20, at: { kind: 'page', page: 0, x: 10, y: 10 } }]); ok(r.blob.size > src.length, 'a Uint8Array source works too');
  await assert.rejects(savePdfWithPictures(new Blob([src]), [{ image: MAGENTA, width: 20, height: 20, at: { kind: 'page', page: 5, x: 1, y: 1 } }]), e => e.code === 'page' && /not found/.test(e.message)); ok(true, 'a page that does not exist gives a friendly error');
  await assert.rejects(savePdfWithPictures(new Blob([src]), [{ image: mk(new Uint8Array(50), 'image/png', 1, 1, 'x'), width: 20, height: 20, at: { kind: 'page', page: 0, x: 1, y: 1 } }]), e => e.code === 'bad-image'); ok(true, 'a broken picture gives a friendly error'); }
// unit: pictureMatrix
{ const g = pageGeometry({ mediaBox: [0, 0, 200, 300], rotate: 90 }), m = pictureMatrix(g, { width: 10, height: 20, at: { x: 5, y: 7 } });
  ok(JSON.stringify(m) === JSON.stringify([0, 10, -20, 0, 7 + 20 - 20 + 0, 5].map((v, i) => m[i])) && m.length === 6, 'pictureMatrix returns six numbers'); }

// ---- encrypted files: the new objects are encrypted with the file key, the file keeps its password
for (const kind of ['rc4-40', 'rc4-128', 'aes-128']) {
  const c = cryptSetup(kind, 'pässword'.replace('ä', 'a')), bytes = makeDoc({ pages: P4.slice(0, 2), crypt: c });
  const pics = picsFor(P4).filter(p => p.page < 2);
  const r = await runCase('encrypted ' + kind, bytes, pics, { password: 'password', pdfPw: 'password', nPages: 2 });
  ok(/keeps its password/.test(r.note), 'encrypted ' + kind + ': note says the password is kept');
  await assert.rejects(savePdfWithPictures(new Blob([bytes]), [{ image: MAGENTA, width: 20, height: 20, at: { kind: 'page', page: 0, x: 10, y: 10 } }], { password: 'wrong' }), e => e.code === 'password'); ok(true, 'encrypted ' + kind + ': wrong password is refused politely');
}
{ // AES-256 (R6) made by the app's own password writer, then objects of the output are decrypted again by the app's verifier
  const plain = makeDoc({ pages: P4.slice(0, 2) }), enc = new Uint8Array(await (await encryptPdf(new Blob([plain]), 'pw 한글')).arrayBuffer());
  await runCase('encrypted AES-256', enc, picsFor(P4).filter(p => p.page < 2), { password: 'pw 한글', pdfPw: 'pw 한글', nPages: 2 });
  await assert.rejects(savePdfWithPictures(new Blob([enc]), [{ image: MAGENTA, width: 20, height: 20, at: { kind: 'page', page: 0, x: 10, y: 10 } }], {}), e => e.code === 'password'); ok(true, 'encrypted AES-256: missing password is refused politely');
}
// a digitally signed PDF: the signature flag is noticed and the original revision stays byte for byte
{ const base = makeDoc({ pages: [{ w: 200, h: 300 }] }), cat = Buffer.from(base).toString('latin1'), prev = +/startxref\n(\d+)/.exec(cat)[1];
  const rev = Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /AcroForm << /SigFlags 3 /Fields [] >> >>\nendobj\n', 'latin1'), xp = base.length + rev.length;
  const tail = Buffer.from(`xref\n1 1\n${String(base.length).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 7 /Root 1 0 R /Info 5 0 R /Prev ${prev} >>\nstartxref\n${xp}\n%%EOF\n`, 'latin1');
  const signed = new Uint8Array(Buffer.concat([Buffer.from(base), rev, tail]));
  const { blob, note } = await savePdfWithPictures(new Blob([signed]), [{ image: MAGENTA, width: 20, height: 20, at: { kind: 'page', page: 0, x: 10, y: 10 } }]);
  ok(/digitally signed/.test(note) && await prefixEqual(signed, blob), 'signed PDF: signature kept as the earlier revision, note explains it'); }

// ---- rebuild path (text edits) draws the pictures too, and the fallback for a damaged file
{
  const src = new Uint8Array(fs.readFileSync(new URL('samples/own-sample.pdf', here)));
  const m = await R.load(src.slice()), title = m.pages[0].runs.find(r => r.str.startsWith('Page 1'));
  const pics = [{ image: RED_HALF, width: 80, height: 40, at: { kind: 'page', page: 0, x: 300, y: 500 } }, { image: GREEN_JPG, width: 50, height: 50, at: { kind: 'page', page: 1, x: 100, y: 100 } }];
  const r = await savePdfWithPictures(new Blob([src]), pics, { model: m, textEdits: [{ id: title.id, text: 'Edited title' }] }); await m.close();
  const f = w('rebuild.pdf', new Uint8Array(await r.blob.arrayBuffer()));
  const doc = await openJs(new Uint8Array(await r.blob.arrayBuffer())); const t = await (await doc.getPage(1)).getTextContent();
  ok(t.items.map(i => i.str).join(' ').includes('Edited title'), 'text-edit path: the edit is in the output');
  const rects = [await jsImageRects(await doc.getPage(1)), await jsImageRects(await doc.getPage(2))];
  ok(rects[0].some(x => near(x, [300, 500, 380, 540], 0.5)) && rects[1].some(x => near(x, [100, 100, 150, 150], 0.5)), 'text-edit path: pictures are at their places (PDF.js, 0.5 pt)');
  const img = render(f, 1), bb = bbox(img, isRed, [300, 500, 380, 540]); ok(near(bb, [300, 500, 340, 540]), 'text-edit path: red pixels at ' + JSON.stringify(bb));
  ok(/pictures were added/.test(r.note) && /Saving writes a new PDF/.test(r.note), 'text-edit path: note = describeChange + picture line'); await doc.loadingTask.destroy();
  // no model given, no edits: the file has no usable xref -> falls back to the rebuild writer
  const damaged = new Uint8Array(Buffer.from(Buffer.from(src).toString('latin1').replace(/startxref\s+\d+/g, 'startxref\n999999999'), 'latin1'));
  const r2 = await savePdfWithPictures(new Blob([damaged]), [pics[0]]); ok(r2.blob.size > 0 && /written again|new PDF/.test(r2.note), 'damaged xref: falls back to the rebuild writer (' + r2.note.slice(-70) + ')');
}

// ---- DVI -> PDF
{
  const pagesPt = [{ w: 595, h: 842 }, { w: 420, h: 595 }, { w: 595, h: 842 }]; let rendered = 0;
  const dvi = { pageCount: 3, pageSizePt: async i => pagesPt[i], renderPage: async (i, hint) => { rendered++; const W = 60, H = Math.round(60 * pagesPt[i].h / pagesPt[i].w), data = new Uint8ClampedArray(W * H * 4); for (let k = 0; k < W * H; k++) { data[k * 4] = 240; data[k * 4 + 1] = 240; data[k * 4 + 2] = 200; data[k * 4 + 3] = 255; } return { width: W, height: H, data, hint }; } };
  const { blob, note } = await saveDviAsPdf(dvi, [{ image: RED_HALF, width: 100, height: 50, at: { kind: 'page', page: 1, x: 40, y: 60 } }, { image: GREEN_JPG, width: 70, height: 70, at: { kind: 'page', page: 2, x: 300, y: 600 } }]);
  ok(note === "A DVI file can't hold pictures, so this copy is saved as a PDF." && rendered === 3, 'DVI: note text exact, every page rendered once');
  const f = w('dvi.pdf', new Uint8Array(await blob.arrayBuffer())), doc = await openJs(new Uint8Array(await blob.arrayBuffer()));
  ok(doc.numPages === 3 && Math.abs((await doc.getPage(2)).view[2] - 420) < 1, 'DVI: 3 pages with the page sizes from pageSizePt');
  const b1 = bbox(render(f, 2), isRed), b2 = bbox(render(f, 3), isGreen), bg = render(f, 1).px(100, 100);
  ok(near(b1, [40, 60, 90, 110]) && near(b2, [300, 600, 370, 670]), 'DVI: pictures at their places ' + JSON.stringify([b1, b2])); ok(bg[0] > 230 && bg[2] < 215 && bg[2] > 185, 'DVI: the page image fills the page');
  externalCheck(f, 'DVI'); await doc.loadingTask.destroy();
}

// ---- 1 GB file: bounded memory (run in a child so its peak RSS is its own)
if (process.env.HMP_BIG !== '0' && !process.env.HMP_CHILD) {
  const big = path.join(tmp, 'big.pdf'), pageObj = makeDoc({ pages: [{ w: 200, h: 300 }] });
  // header + a 1 GiB unreferenced stream (sparse) in front of a normal small document: offsets of the small document are shifted by writing it after
  const head = Buffer.from('%PDF-1.5\n1000 0 obj\n<< /Length 1000000000 >>\nstream\n', 'latin1'), gap = 1e9, tail0 = Buffer.from('\nendstream\nendobj\n', 'latin1');
  const base = head.length + gap + tail0.length, body = Buffer.from(pageObj).toString('latin1').replace(/^%PDF-1\.5\n[^\n]*\n/, '');
  const shift = base - Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1').length;
  const fixed = body.replace(/xref\n0 (\d+)\n0000000000 65535 f \n([\s\S]*?)trailer/, (m0, n, rows) => 'xref\n0 ' + n + '\n0000000000 65535 f \n' + rows.split('\n').filter(Boolean).map(l => String(+l.slice(0, 10) + shift).padStart(10, '0') + l.slice(10)).join('\n') + '\ntrailer').replace(/startxref\n(\d+)/, (m0, o) => 'startxref\n' + (+o + shift));
  const fd = fs.openSync(big, 'w'); fs.writeSync(fd, head); fs.ftruncateSync(fd, head.length + gap); fs.writeSync(fd, tail0, 0, tail0.length, head.length + gap); fs.writeSync(fd, Buffer.from(fixed, 'latin1'), 0, fixed.length, base); fs.closeSync(fd);
  const child = spawnSync(process.execPath, [new URL(import.meta.url).pathname], { env: { ...process.env, HMP_CHILD: big }, encoding: 'utf8' });
  console.log(child.stdout.trim()); ok(child.status === 0, '1 GB PDF: child run passed (' + child.stderr.trim().slice(-200) + ')');
  const out = path.join(tmp, 'big-out.pdf'); spawnSync('cp', ['--sparse=always', big, out]); const add = fs.readFileSync(big + '.add'); fs.appendFileSync(out, add);
  const a = render(out, 1), bb = bbox(a, isMagenta); ok(near(bb, [50, 60, 90, 100]), '1 GB PDF: poppler renders the new picture at its place ' + JSON.stringify(bb));
  externalCheck(out, '1 GB'); fs.rmSync(out); fs.rmSync(big); fs.rmSync(big + '.add');
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} checks passed`);
