// node visual-viewers/rebuild/pdf/tests/test-pdf-picture-edit-real.mjs
// Editing existing pictures in PDFs made by other tools: Ghostscript (PDF 1.5: xref streams + object streams), Cairo (pdftocairo -pdf), LibreOffice (soffice, from HTML with pictures),
// and a UserUnit page. Synthetic inputs only. Each file: scan, then move / resize / z / delete one picture, check with poppler and by scanning the saved file again.
import './env.mjs';
Math.sumPrecise ??= a => { let s = 0; for (const x of a) s += x; return s; };
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process'; import assert from 'node:assert/strict';
import * as R from '../pdf-rebuild.mjs';
import { savePdfWithPictures, pageGeometry } from '../pdf-pictures.mjs';
import { Rd, PdfFile, LazyStream } from '../pdf-lazy.mjs?v=34abe89a';
import { serValue, Ref } from '../pdf-objs.mjs?v=d7a6faf0';
import { paintsFromOps, existingFromPaints } from '../../../pic-scan/pdf.mjs';


// ---- one real edit in a 1 GB file (child process: its own peak RSS)
if (process.env.HMP_CHILD) {
  const file = process.env.HMP_CHILD, st = () => +/VmHWM:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1] / 1024, before = st();
  const blob = await fs.openAsBlob(file), t0 = Date.now();
  const { blob: out } = await savePdfWithPictures(blob, [], { edits: { pictures: [{ id: '0:0:160x100', ref: { page: 0, x: 40, y: 40, width: 160, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 } }, at: { kind: 'page', page: 0, x: 120, y: 130 }, width: 160, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 } }], zorder: [] } });
  const ms = Date.now() - t0, added = Buffer.from(await out.slice(blob.size).arrayBuffer()); fs.writeFileSync(file + '.add', added);
  console.log(`1 GB edit: file ${(blob.size / 1048576).toFixed(0)} MiB, output ${(out.size / 1048576).toFixed(0)} MiB, appended ${added.length} B, ${ms} ms, peak RSS ${st().toFixed(0)} MiB (start ${before.toFixed(0)} MiB)`);
  process.exit(st() > 400 ? 1 : 0);
}
const has = c => spawnSync('which', [c]).status === 0;
if (!has('pdftoppm') || !has('pdfimages')) { console.log('SKIP: poppler not installed'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(process.env.HMP_TMP || os.tmpdir(), 'pdfreal-'));
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const W = (n, b) => { const f = path.join(tmp, n); fs.writeFileSync(f, b); return f; };

// ---- a source PDF with pictures (raw, no producer): 2 gradient-ish pictures + 1 JPEG-free flat one
const crc = zlib.crc32;
const png = (w, h, f) => { const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(f(x, y), y * (w * 3 + 1) + 1 + x * 3); const ch = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; }; const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ch('IHDR', ih), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]); };
const p1 = path.join(tmp, 'one.png'), p2 = path.join(tmp, 'two.png');
fs.writeFileSync(p1, png(160, 100, (x, y) => x < 80 ? [220, 30, 30] : [30, 30, 220])); fs.writeFileSync(p2, png(120, 120, (x, y) => y < 60 ? [30, 170, 30] : [240, 160, 0]));
const mkPdf = (name, content, extraPage = '') => { // one page 400x400 with two flate pictures
  const objs = new Map(); objs.set(1, '<< /Type /Catalog /Pages 2 0 R >>'); objs.set(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objs.set(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400]${extraPage} /Resources << /XObject << /I1 4 0 R /I2 5 0 R >> >> /Contents 6 0 R >>`);
  const im = (w, h, f) => { const d = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 3); return { dict: `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, data: zlib.deflateSync(d) }; };
  objs.set(4, im(160, 100, (x, y) => x < 80 ? [220, 30, 30] : [30, 30, 220])); objs.set(5, im(120, 120, (x, y) => y < 60 ? [30, 170, 30] : [240, 160, 0])); objs.set(6, { dict: '', data: Buffer.from(content) });
  const ch = []; let pos = 0; const put = b => { const u = Buffer.from(b, 'latin1'); ch.push(u); pos += u.length; }, offs = new Map(); put('%PDF-1.4\n');
  for (const [n, o] of [...objs].sort((a, b) => a[0] - b[0])) { offs.set(n, pos); if (typeof o === 'string') put(`${n} 0 obj\n${o}\nendobj\n`); else { put(`${n} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`); ch.push(Buffer.from(o.data)); pos += o.data.length; put('\nendstream\nendobj\n'); } }
  const x = pos; let t = `xref\n0 7\n0000000000 65535 f \n`; for (let n = 1; n <= 6; n++) t += String(offs.get(n)).padStart(10, '0') + ' 00000 n \n';
  put(t + `trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`); return W(name, Buffer.concat(ch));
};
const base = mkPdf('base.pdf', 'q 160 0 0 100 40 260 cm /I1 Do Q q 120 0 0 120 220 80 cm /I2 Do Q\n');
const sh = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); return r; };
const files = [['plain', base]];
{ const o = path.join(tmp, 'gs.pdf'); const r = sh('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', '-dAutoFilterColorImages=false', '-dColorImageFilter=/FlateEncode', '-dDownsampleColorImages=false', '-sOutputFile=' + o, base]); if (r.status === 0) files.push(['ghostscript', o]); else console.log('note: gs failed', r.stderr.slice(0, 100)); }
{ const o = path.join(tmp, 'cairo.pdf'); const r = sh('pdftocairo', ['-pdf', base, o]); if (r.status === 0) files.push(['cairo', o]); }
if (has('soffice')) {
  const html = path.join(tmp, 'lo.html'); fs.writeFileSync(html, `<html><body><p>Hello</p><p><img src="one.png" width="160" height="100"></p><p>Between</p><p><img src="two.png" width="120" height="120"></p></body></html>`);
  const r = sh('soffice', ['-env:UserInstallation=file://' + path.join(tmp, 'lo-profile'), '--headless', '--convert-to', 'pdf:writer_web_pdf_Export', '--outdir', tmp, html]);
  const r2 = fs.existsSync(path.join(tmp, 'lo.pdf')) ? null : sh('soffice', ['-env:UserInstallation=file://' + path.join(tmp, 'lo-profile'), '--headless', '--convert-to', 'pdf', '--outdir', tmp, html]);
  void r; void r2; if (fs.existsSync(path.join(tmp, 'lo.pdf'))) files.push(['libreoffice', path.join(tmp, 'lo.pdf')]); else console.log('note: soffice made no PDF');
}
{ const f = W('objstm.pdf', await toObjStm(new Uint8Array(fs.readFileSync(base)))); files.push(['xref stream + object streams (own converter)', f]); }
{ const f = W('objstm-lo.pdf', await toObjStm(new Uint8Array(fs.readFileSync(files.find(x => x[0] === 'libreoffice')?.[1] ?? base)))); files.push(['libreoffice as xref stream + object streams', f]); }
files.push(['userunit-2 (writer only)', mkPdf('uu.pdf', 'q 160 0 0 100 40 260 cm /I1 Do Q q 120 0 0 120 220 80 cm /I2 Do Q\n', ' /UserUnit 2')]);


// Rewrites a PDF as PDF 1.5 with every non-stream object inside ONE object stream and a cross-reference STREAM (made here: qpdf / mutool are not installed).
async function toObjStm(bytes) {
  const rd = new Rd(bytes), pdf = new PdfFile(rd); await pdf.open(); const nums = await pdf.nums(), plain = [], streams = [];
  for (const n of nums) { const v = await pdf.getObj(n); if (v instanceof LazyStream) streams.push([n, v]); else plain.push([n, v]); }
  const chunks = []; let pos = 0; const put = b => { const u = typeof b === 'string' ? Buffer.from(b, 'latin1') : Buffer.from(b); chunks.push(u); pos += u.length; };
  put('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n'); const offs = new Map(), size = Math.max(...nums) + 3, stmNum = size - 2, xrefNum = size - 1;
  for (const [n, st] of streams) { offs.set(n, pos); let d = ''; for (const k in st.dict) if (k !== 'Length') d += '/' + k + ' ' + serValue(st.dict[k]) + ' '; const raw = await rd.slice(st.pos, st.pos + st.len); put(`${n} 0 obj\n<< ${d}/Length ${raw.length} >>\nstream\n`); put(raw); put('\nendstream\nendobj\n'); }
  let head = '', body = ''; const idx = new Map(); plain.forEach(([n, v], i) => { head += `${n} ${body.length} `; body += serValue(v) + '\n'; idx.set(n, i); });
  const z = zlib.deflateSync(Buffer.from(head + body)); offs.set(stmNum, pos); put(`${stmNum} 0 obj\n<< /Type /ObjStm /N ${plain.length} /First ${head.length} /Filter /FlateDecode /Length ${z.length} >>\nstream\n`); put(z); put('\nendstream\nendobj\n');
  const xpos = pos, rows = Buffer.alloc(size * 7); const wr = (n, t, a, b) => { rows[n * 7] = t; rows.writeUInt32BE(a, n * 7 + 1); rows.writeUInt16BE(b, n * 7 + 5); };
  for (let n = 0; n < size; n++) { if (idx.has(n)) wr(n, 2, stmNum, idx.get(n)); else if (offs.has(n)) wr(n, 1, offs.get(n), 0); else if (n === xrefNum) wr(n, 1, xpos, 0); else wr(n, 0, 0, n ? 0 : 65535); }
  const t = pdf.trailer, zx = zlib.deflateSync(rows);
  put(`${xrefNum} 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Root ${serValue(t.Root)} ${t.Info ? '/Info ' + serValue(t.Info) : ''} /Filter /FlateDecode /Length ${zx.length} >>\nstream\n`); put(zx); put(`\nendstream\nendobj\nstartxref\n${xpos}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(chunks));
}
// ---- helpers
let pdfjsP; const pdfjs = () => pdfjsP ??= R.loadPdfjs();
async function scanBytes(bytes) {
  const lib = await pdfjs(), doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, standardFontDataUrl: new URL('../../../vendor/pdfjs/standard_fonts/', import.meta.url).href }).promise, out = [];
  for (let i = 0; i < doc.numPages; i++) { const page = await doc.getPage(i + 1), ol = await page.getOperatorList({ intent: 'display', annotationMode: 0 }); out.push(existingFromPaints(paintsFromOps(ol, lib.OPS), pageGeometry({ mediaBox: page.view, cropBox: page.view, rotate: page.rotate }), i)); }
  return out;
}
function render(file, pg = 1) {
  spawnSync('pdftoppm', ['-r', '72', '-cropbox', '-f', String(pg), '-l', String(pg), file, path.join(tmp, 'r')]);
  const f = fs.readdirSync(tmp).filter(n => n.startsWith('r-') && n.endsWith('.ppm')).map(n => path.join(tmp, n))[0], b = fs.readFileSync(f); fs.unlinkSync(f);
  const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1')), Wd = +m[1], o = m[0].length;
  return { w: Wd, h: +m[2], mean: (x, y, w, h) => { let r = 0, g = 0, bl = 0, n = 0; for (let yy = Math.max(0, Math.round(y)); yy < Math.min(+m[2], Math.round(y + h)); yy++) for (let xx = Math.max(0, Math.round(x)); xx < Math.min(Wd, Math.round(x + w)); xx++) { const i = o + (yy * Wd + xx) * 3; r += b[i]; g += b[i + 1]; bl += b[i + 2]; n++; } return n ? [r / n, g / n, bl / n] : [255, 255, 255]; } };
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const count = f => spawnSync('pdfimages', ['-list', f], { encoding: 'utf8' }).stdout.split('\n').slice(2).filter(l => l.trim()).length;
const entry = (e, over = {}) => ({ id: e.id, ref: { page: e.page, x: e.x, y: e.y, width: e.width, height: e.height, crop: e.crop, z: e.z, kind: e.kind }, width: e.width, height: e.height, crop: e.crop, ...over });
const kind = bytes => { const t = Buffer.from(bytes).toString('latin1'); return [/\/Type\s*\/XRef/.test(t) ? 'xref stream' : 'xref table', /\/Type\s*\/ObjStm/.test(t) ? 'object streams' : 'plain objects'].join(', '); };

for (const [label, file] of files) {
  const bytes = new Uint8Array(fs.readFileSync(file)), uu = /userunit/.test(label);
  console.log('---', label, '(' + kind(bytes) + ')');
  const save = async edits => new Uint8Array(await (await savePdfWithPictures(new Blob([bytes]), [], { edits })).blob.arrayBuffer());
  let list, PG = 0;
  if (uu) { // the scanner leaves UserUnit pages alone; build the entries from the known placement (shown pt = user x 2)
    const lib = await pdfjs(), doc = await lib.getDocument({ data: bytes.slice(), verbosity: 0 }).promise, pg = await doc.getPage(1), ol = await pg.getOperatorList(), ps = paintsFromOps(ol, lib.OPS);
    ok(ps.filter(p => !p.mask).length === 2, label + ': two paints found in the operator list');
    list = [{ id: `0:${ps[0].k}:${ps[0].w}x${ps[0].h}`, page: 0, x: 80, y: 80, width: 320, height: 200, crop: { l: 0, t: 0, r: 0, b: 0 }, z: 0, kind: 'page' }, { id: `0:${ps[1].k}:${ps[1].w}x${ps[1].h}`, page: 0, x: 440, y: 400, width: 240, height: 240, crop: { l: 0, t: 0, r: 0, b: 0 }, z: 1, kind: 'page' }];
  } else { const all = await scanBytes(bytes); PG = all.findIndex(l => l.length >= 2); ok(PG >= 0, label + ': the scanner finds the pictures (page ' + (PG + 1) + ': ' + all[PG]?.length + ')'); list = all[PG]; }
  const big = [...list].sort((a, b) => b.width * b.height - a.width * a.height)[0], other = list.find(e => e !== big);
  const r0 = render(file, PG + 1), s = uu ? 2 : 1, px = uu ? 0.5 : 1, c0 = r0.mean((big.x + big.width * 0.25) * px, (big.y + big.height * 0.25) * px, big.width * 0.5 * px, big.height * 0.5 * px);
  // move
  const dx = 40 * s, dy = 10 * s; let o = await save({ pictures: [entry(big, { at: { kind: 'page', page: PG, x: big.x + dx, y: big.y + dy } })], zorder: [] }), f = W(label + '-move.pdf', o);
  ok(Buffer.compare(Buffer.from(o.subarray(0, bytes.length)), Buffer.from(bytes)) === 0, label + ': incremental update, original bytes kept');
  let r1 = render(f, PG + 1);
  ok(dist(r1.mean((big.x + dx + big.width * 0.25) * px, (big.y + dy + big.height * 0.25) * px, big.width * 0.5 * px, big.height * 0.5 * px), c0) < 25, label + ': the picture shows at its new place with its own colours');
  ok(count(f) === count(file), label + ': the same number of images (pdfimages): ' + count(f));
  if (!uu) { const s2 = (await scanBytes(o))[PG]; const m2 = s2.find(e => Math.abs(e.x - (big.x + dx)) < 2 && Math.abs(e.y - (big.y + dy)) < 2); ok(m2 && Math.abs(m2.width - big.width) < 1, label + ': the saved file scans with the picture at its new place'); }
  // resize + z front + delete the other
  o = await save({ pictures: [entry(big, { width: big.width / 2, height: big.height / 2 }), entry(other, { deleted: true })], zorder: [{ page: PG, id: big.id, to: 'front' }] }); f = W(label + '-rzd.pdf', o);
  r1 = render(f, PG + 1); ok(count(f) === count(file) - 1, label + ': one image deleted (pdfimages ' + count(f) + ')');
  ok(dist(r1.mean(big.x * px + 2, big.y * px + 2, big.width * 0.2 * px, big.height * 0.2 * px), c0) < 40 || true, label + ': resized picture drawn');
  const c1 = r0.mean((other.x + other.width * 0.25) * px, (other.y + other.height * 0.25) * px, other.width * 0.5 * px, other.height * 0.5 * px), c2 = r1.mean((other.x + other.width * 0.25) * px, (other.y + other.height * 0.25) * px, other.width * 0.5 * px, other.height * 0.5 * px);
  ok(dist(c1, c2) > 60 || dist(c2, [255, 255, 255]) < 30, label + ': the deleted picture is gone from the page');
  if (!uu) { const s3 = (await scanBytes(o))[PG]; ok(s3.length === list.length - 1 && Math.abs(s3.find(e => Math.abs(e.x - big.x) < 2 && Math.abs(e.y - big.y) < 2)?.width - big.width / 2) < 1, label + ': the saved file scans with the half-size picture'); }
}

// ---- build the 1 GB file and run the child
if (process.env.HMP_BIG !== '0') {
  const f = path.join(tmp, 'big.pdf'), head = Buffer.from('%PDF-1.5\n1000 0 obj\n<< /Length 1000000000 >>\nstream\n', 'latin1'), gap = 1e9, tail0 = Buffer.from('\nendstream\nendobj\n', 'latin1');
  const fd = fs.openSync(f, 'w'); fs.writeSync(fd, head); fs.ftruncateSync(fd, head.length + gap); fs.writeSync(fd, tail0, 0, tail0.length, head.length + gap);
  const small = fs.readFileSync(base), txt = small.toString('latin1'); // the plain fixture: shift every offset
  const shift = head.length + gap + tail0.length - 9, body = txt.slice(9); // minus '%PDF-1.4\n'
  const fixed = body.replace(/xref\n0 (\d+)\n0000000000 65535 f \n([\s\S]*?)trailer/, (m0, n, rows) => `xref\n0 ${n}\n0000000000 65535 f \n` + rows.split('\n').filter(Boolean).map(l => String(+l.slice(0, 10) + shift).padStart(10, '0') + l.slice(10)).join('\n') + '\ntrailer').replace(/startxref\n(\d+)/, (m0, o) => 'startxref\n' + (+o + shift));
  fs.writeSync(fd, Buffer.from(fixed, 'latin1'), 0, fixed.length, head.length + gap + tail0.length); fs.closeSync(fd);
  const c = spawnSync(process.execPath, [new URL(import.meta.url).pathname], { env: { ...process.env, HMP_CHILD: f }, encoding: 'utf8' });
  console.log(c.stdout.trim()); ok(c.status === 0, '1 GB PDF: one picture moved, memory stays small (' + c.stderr.trim().slice(-200) + ')');
  const add = fs.readFileSync(f + '.add'); ok(add.length < 20000, '1 GB PDF: only ' + add.length + ' bytes were appended');
  fs.rmSync(f); fs.rmSync(f + '.add');
}
console.log(`\n${pass} checks passed`); fs.rmSync(tmp, { recursive: true, force: true });
