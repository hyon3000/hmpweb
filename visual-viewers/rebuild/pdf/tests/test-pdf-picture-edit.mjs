// node visual-viewers/rebuild/pdf/tests/test-pdf-picture-edit.mjs
// Editing the pictures a PDF already holds (docs/picture-editing.md, family pdf): resize, crop, move, z-order, delete, new pictures with crop and z,
// by incremental update. Synthetic PDFs only. The scanner (pic-scan/pdf.mjs, on PDF.js' operator list) finds the pictures and gives the ids the writer uses;
// poppler (pdftoppm, pdfimages) checks the saved files.
import './env.mjs';
Math.sumPrecise ??= a => { let s = 0; for (const x of a) s += x; return s; };
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process'; import assert from 'node:assert/strict';
import * as R from '../pdf-rebuild.mjs';
import { savePdfWithPictures, saveDviAsPdf, pageGeometry } from '../pdf-pictures.mjs';
import { encryptPdf } from '../../../password/pdf-encrypt.mjs';
import { paintsFromOps, existingFromPaints } from '../../../pic-scan/pdf.mjs';

const has = c => spawnSync('which', [c]).status === 0;
if (!has('pdftoppm') || !has('pdfimages')) { console.log('SKIP: poppler (pdftoppm, pdfimages) not installed'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(process.env.HMP_TMP || os.tmpdir(), 'pdfedit-'));
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const eq = (a, b, msg, t = 0.6) => ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= t), `${msg} (${a.map(v => +v.toFixed(2))} ~ ${b})`);

// ---------------------------------------------------------------- fixtures
const rgb = (w, h, f) => { const b = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b.set(f(x, y), (y * w + x) * 3); return b; };
const RED = [255, 0, 0], BLUE = [0, 0, 255];
const solid = c => rgb(8, 8, () => c);
const jpegBytes = (() => { // a green JPEG made by poppler from a one-page PDF
  const d = path.join(tmp, 'j'); fs.mkdirSync(d); const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 80 80]/Contents 4 0 R>>endobj\n4 0 obj<</Length 30>>stream\n0 0.8 0 rg 0 0 80 80 re f\nendstream endobj\ntrailer<</Root 1 0 R/Size 5>>\n');
  fs.writeFileSync(path.join(d, 'g.pdf'), pdf); spawnSync('pdftoppm', ['-jpeg', '-r', '72', path.join(d, 'g.pdf'), path.join(d, 'o')]);
  const f = fs.readdirSync(d).find(n => n.endsWith('.jpg')); return fs.readFileSync(path.join(d, f));
})();
const imgObj = (w, h, data) => ({ dict: `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, data: zlib.deflateSync(data) });
const IMGS = { // name -> object body
  A: imgObj(60, 40, rgb(60, 40, x => x < 30 ? RED : BLUE)), C: imgObj(8, 8, solid([255, 255, 0])), D: imgObj(8, 8, solid([255, 0, 255])), F: imgObj(8, 8, solid([0, 255, 255])),
  B: { dict: '/Type /XObject /Subtype /Image /Width 80 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', data: jpegBytes },
};

function buildPdf(objs) { // objs: Map num -> string | {dict, data}; classic xref table
  const chunks = []; let pos = 0; const put = b => { const u = Buffer.from(b, 'latin1'); chunks.push(u); pos += u.length; }, putB = u => { chunks.push(Buffer.from(u)); pos += u.length; };
  put('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n'); const offs = new Map(), max = Math.max(...objs.keys());
  for (const [n, o] of [...objs].sort((a, b) => a[0] - b[0])) {
    offs.set(n, pos);
    if (typeof o === 'string') put(`${n} 0 obj\n${o}\nendobj\n`); else { put(`${n} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`); putB(o.data); put('\nendstream\nendobj\n'); }
  }
  const x = pos; let t = `xref\n0 ${max + 1}\n0000000000 65535 f \n`; for (let n = 1; n <= max; n++) t += offs.has(n) ? String(offs.get(n)).padStart(10, '0') + ' 00000 n \n' : '0000000000 65535 f \n';
  put(t + `trailer\n<< /Size ${max + 1} /Root 1 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\nstartxref\n${x}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(chunks));
}
const CONTENT1a = 'BT /F1 14 Tf 20 288 Td (Hello world) Tj ET q 100 0 0 60 20 210 cm /ImA Do Q q 80 0 0 80 150 180 cm /ImB Do Q q 1 0 0 1 0 0 cm /Fm1 Do Q\n';
const CONTENT1b = 'q 80 0 0 50 60 200 cm /ImD Do Q q 50 0 0 50 220 50 cm BI /W 2 /H 2 /CS /RGB /BPC 8 /F /AHx ID ff8000 ff8000 ff8000 ff8000> EI Q q 110 10 50 60 re W n q 100 0 0 60 110 10 cm /ImF Do Q Q\n';
function makeFixture() {
  const o = new Map(); o.set(1, '<< /Type /Catalog /Pages 2 0 R >>'); o.set(2, '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');
  o.set(10, '<< /ImA 20 0 R /ImB 21 0 R /ImD 23 0 R /ImF 24 0 R /Fm1 30 0 R >>');
  o.set(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /XObject 10 0 R /Font << /F1 31 0 R >> >> /Contents [6 0 R 7 0 R] >>');
  o.set(4, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Rotate 90 /Resources << /XObject << /ImA 20 0 R /ImB 21 0 R >> >> /Contents 8 0 R >>');
  o.set(5, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /XObject << /ImA 20 0 R /Fm1 30 0 R >> >> /Contents 9 0 R >>');
  o.set(6, { dict: '', data: Buffer.from(CONTENT1a) }); o.set(7, { dict: '/Filter /FlateDecode', data: zlib.deflateSync(Buffer.from(CONTENT1b)) });
  o.set(8, { dict: '', data: Buffer.from('q 0 50 -100 0 140 30 cm /ImA Do Q q 60 0 0 60 200 100 cm /ImB Do Q\n') });
  o.set(9, { dict: '/Filter /FlateDecode', data: zlib.deflateSync(Buffer.from('q 100 0 0 60 20 210 cm /ImA Do Q /Fm1 Do\n')) });
  o.set(31, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  o.set(20, IMGS.A); o.set(21, IMGS.B); o.set(23, IMGS.D); o.set(24, IMGS.F); o.set(25, IMGS.C);
  o.set(30, { dict: '/Type /XObject /Subtype /Form /BBox [0 0 300 300] /Matrix [1 0 0 1 10 0] /Resources << /XObject << /ImC 25 0 R >> >>', data: Buffer.from('q 60 0 0 60 30 70 cm /ImC Do Q\n') });
  return buildPdf(o);
}

// ---------------------------------------------------------------- helpers: poppler, PDF.js scanner
const W = (name, bytes) => { const f = path.join(tmp, name); fs.writeFileSync(f, bytes); return f; };
function render(file, page, pw = '') {
  spawnSync('pdftoppm', ['-r', '72', '-cropbox', ...(pw ? ['-upw', pw] : []), '-f', String(page), '-l', String(page), file, path.join(tmp, 'r')], { encoding: 'latin1' });
  const f = fs.readdirSync(tmp).filter(n => n.startsWith('r-') && n.endsWith('.ppm')).map(n => path.join(tmp, n)); assert.equal(f.length, 1, 'pdftoppm made one image');
  const b = fs.readFileSync(f[0]); fs.unlinkSync(f[0]); const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1')), Wd = +m[1], o = m[0].length;
  return { w: Wd, h: +m[2], px: (x, y) => { const i = o + (Math.round(y) * Wd + Math.round(x)) * 3; return [b[i], b[i + 1], b[i + 2]]; } };
}
const col = ([r, g, b]) => r > 200 && g < 70 && b < 70 ? 'red' : b > 200 && r < 70 && g < 70 ? 'blue' : g > 130 && r < 90 && b < 90 ? 'green' : r > 200 && g > 200 && b < 80 ? 'yellow' : r > 200 && b > 200 && g < 70 ? 'magenta' : g > 200 && b > 200 && r < 70 ? 'cyan' : r > 200 && g > 90 && g < 170 && b < 70 ? 'orange' : r > 235 && g > 235 && b > 235 ? 'white' : '?';
const probe = (img, x, y, want, msg) => ok(col(img.px(x, y)) === want, `${msg}: (${x},${y}) is ${want}${col(img.px(x, y)) === want ? '' : ' but is ' + col(img.px(x, y)) + ' ' + img.px(x, y)}`);
let pdfjsP; const pdfjs = () => pdfjsP ??= R.loadPdfjs();
async function scanBytes(bytes) { // -> pages[] of Existing[] (what the viewer's scanner returns, without image())
  const lib = await pdfjs(), doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, standardFontDataUrl: new URL('../../../vendor/pdfjs/standard_fonts/', import.meta.url).href }).promise, out = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1), ol = await page.getOperatorList({ intent: 'display', annotationMode: 0 });
    out.push(existingFromPaints(paintsFromOps(ol, lib.OPS), pageGeometry({ mediaBox: page.view, cropBox: page.view, rotate: page.rotate }), i));
  }
  return out;
}
const by = (list, near) => list.find(e => Math.abs(e.x - near[0]) < 3 && Math.abs(e.y - near[1]) < 3);
const entry = (e, over = {}) => ({ id: e.id, ref: { page: e.page, part: e.part, x: e.x, y: e.y, width: e.width, height: e.height, crop: e.crop, z: e.z, kind: e.kind }, width: e.width, height: e.height, crop: e.crop, ...over });
async function save(orig, edits, pictures = []) {
  const { blob } = await savePdfWithPictures(new Blob([orig]), pictures, { edits }); return new Uint8Array(await blob.arrayBuffer());
}
const pdfimagesCount = (file, page) => { const r = spawnSync('pdfimages', ['-list', '-f', String(page), '-l', String(page), file], { encoding: 'utf8' }); return r.stdout.split('\n').slice(2).filter(l => l.trim()).length; };

// ---------------------------------------------------------------- the scanner on the original
const orig = makeFixture(), origFile = W('orig.pdf', orig);
const scan0 = await scanBytes(orig);
ok(scan0[0].length === 6, 'scanner: page 1 holds 6 pictures (flate x3, jpeg, inline, one inside a form) -> ' + scan0[0].length);
const A = by(scan0[0], [20, 30]), B = by(scan0[0], [150, 40]), C = by(scan0[0], [40, 170]), D = by(scan0[0], [60, 50]), E = by(scan0[0], [220, 200]), F = by(scan0[0], [110, 230]);
ok(A && B && C && D && E && F, 'scanner: every picture is where the file puts it');
eq([A.width, A.height, B.width, B.height, C.width, C.height], [100, 60, 80, 80, 60, 60], 'scanner: sizes');
eq([F.width, F.height, F.crop.r, F.crop.l], [50, 60, 0.5, 0], 'scanner: the file\'s own clip shows up as a crop of 50 % on the right');
ok(scan0[0].every(e => e.can.move && e.can.resize && e.can.crop && e.can.z && e.can.delete && e.kind === 'page'), 'scanner: all tools on for upright pictures');
ok(A.z < B.z && B.z < C.z && C.z < D.z && D.z < E.z && E.z < F.z, 'scanner: z follows the painting order');
ok(new Set(scan0[0].map(e => e.id)).size === 6, 'scanner: ids are unique');
ok(scan0[1].length === 2, 'scanner: page 2 (rotated /Rotate 90) holds 2 pictures');
const G = by(scan0[1], [30, 40]), H = scan0[1].find(e => e !== G);
ok(G && G.can.move && Math.abs(G.width - 50) < 0.6 && Math.abs(G.height - 100) < 0.6, 'scanner: rotated page, the picture drawn upright keeps all tools');
ok(H && H.can.move && H.can.z && !H.can.resize && !H.can.crop && H.can.delete && H.can.copy && typeof H.why.resize === 'string' && H.rotation != null, 'scanner: a picture turned by the file offers move / z / copy / delete, not resize or crop (with a reason)');
ok(scan0[2].length === 2, 'scanner: page 3 holds 2 pictures');
const orig1 = render(origFile, 1);
probe(orig1, 40, 60, 'red', 'original A'); probe(orig1, 110, 40, 'blue', 'original A'); probe(orig1, 100, 70, 'magenta', 'original D over A');

// ---------------------------------------------------------------- v245 behaviour with empty edits is byte-for-byte unchanged
{
  const img = { bytes: new Uint8Array(zlib.deflateSync(Buffer.from('x'))), mime: 'image/png' }; void img;
  const pic = [{ image: { bytes: IMGS.B.data, mime: 'image/jpeg', pxWidth: 80, pxHeight: 80, name: 'g.jpg' }, width: 40, height: 40, at: { kind: 'page', page: 0, x: 200, y: 100 } }];
  const a = await save(orig, undefined, pic), b = await save(orig, { pictures: [], zorder: [] }, pic);
  ok(Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0, 'empty edits: the output is byte-for-byte what the picture-insert writer made before');
}

// ---------------------------------------------------------------- resize
async function run(label, edits, pictures, page, check, { pageNo = 1 } = {}) {
  const out = await save(orig, edits, pictures), f = W(label + '.pdf', out);
  ok(Buffer.compare(Buffer.from(out.subarray(0, orig.length)), Buffer.from(orig)) === 0, `${label}: the original bytes are a prefix of the output`);
  const img = render(f, pageNo); await check(img, f, out); return out;
}
await run('resize', { pictures: [entry(A, { width: 50, height: 30 })], zorder: [] }, [], 0, async (img, f, out) => {
  probe(img, 30, 40, 'red', 'resize'); probe(img, 60, 40, 'blue', 'resize'); probe(img, 100, 40, 'white', 'resize: old area gone'); probe(img, 40, 100, 'white', 'resize');
  const s = (await scanBytes(out))[0], a = by(s, [20, 30]); eq([a.width, a.height], [50, 30], 'resize: rescanning the saved file gives the new size');
  ok(pdfimagesCount(f, 1) === 6, 'resize: still 6 images on the page (pdfimages)');
});
// ---------------------------------------------------------------- crop
await run('crop', { pictures: [entry(A, { x: 0, at: { kind: 'page', page: 0, x: 70, y: 30 }, width: 50, height: 60, crop: { l: 0.5, t: 0, r: 0, b: 0 } })], zorder: [] }, [], 0, async (img, f, out) => {
  probe(img, 45, 60, 'white', 'crop: cut-away left half'); probe(img, 95, 40, 'blue', 'crop: right half stays'); probe(img, 122, 40, 'white', 'crop: nothing right of the box');
  const a = by((await scanBytes(out))[0], [70, 30]); ok(a && Math.abs(a.width - 50) < 1 && Math.abs(a.crop.l - 0.5) < 0.02, 'crop: the saved file scans as a 50 % crop');
});
await run('crop-reset', { pictures: [entry(F, { width: 100, height: 60, crop: { l: 0, t: 0, r: 0, b: 0 } })], zorder: [] }, [], 0, (img) => { probe(img, 120, 260, 'cyan', 'uncropped F'); probe(img, 200, 260, 'cyan', 'uncropped F, right half now shows'); });
// ---------------------------------------------------------------- move, also the picture inside the form and the form shared with page 3
const outMove = await run('move', { pictures: [entry(D, { at: { kind: 'page', page: 0, x: 160, y: 120 } }), entry(C, { at: { kind: 'page', page: 0, x: 150, y: 150 } })], zorder: [] }, [], 0, async (img, f, out) => {
  probe(img, 100, 70, 'blue', 'move D: old place shows A'); probe(img, 200, 140, 'magenta', 'move D: new place'); probe(img, 180, 180, 'yellow', 'move C (in a form): new place'); probe(img, 70, 200, 'white', 'move C: old place empty');
  const p3 = render(f, 3); probe(p3, 70, 200, 'yellow', 'page 3 still has the form picture where it was');
  const s = await scanBytes(out); ok(s[0].length === 6 && s[2].length === 2, 'move: counts unchanged on pages 1 and 3');
});
// ---------------------------------------------------------------- z order
await run('z-front', { pictures: [], zorder: [{ page: 0, id: A.id, to: 'front' }] }, [], 0, async (img, f, out) => {
  probe(img, 100, 70, 'blue', 'A to front: A over D'); probe(img, 130, 95, 'magenta', 'D outside A'); probe(img, 240, 220, 'orange', 'inline E untouched');
  const s = (await scanBytes(out))[0]; const a = by(s, [20, 30]); ok(a.z === Math.max(...s.map(e => e.z)), 'z-front: rescanned, A is the topmost');
});
await run('z-back', { pictures: [], zorder: [{ page: 0, id: D.id, to: 'back' }] }, [], 0, (img) => { probe(img, 100, 70, 'blue', 'D to back: A over D'); probe(img, 130, 95, 'magenta', 'D visible outside A'); });
await run('z-below', { pictures: [], zorder: [{ page: 0, id: D.id, to: { below: A.id } }] }, [], 0, (img) => { probe(img, 100, 70, 'blue', 'D below A'); });
await run('z-above', { pictures: [], zorder: [{ page: 0, id: A.id, to: { above: D.id } }] }, [], 0, (img) => { probe(img, 100, 70, 'blue', 'A above D'); });
await run('z-above-unedited', { pictures: [], zorder: [{ page: 0, id: C.id, to: { above: E.id } }] }, [], 0, async (img, f, out) => {
  probe(img, 70, 200, 'yellow', 'C (form) repainted, still in place'); const s = (await scanBytes(out))[0], c = by(s, [40, 170]), e = by(s, [220, 200]); ok(c.z > e.z, 'z-above: C is now painted after E');
});
// ---------------------------------------------------------------- delete (flate, jpeg, inline, form)
await run('delete', { pictures: [entry(A, { deleted: true }), entry(B, { deleted: true }), entry(C, { deleted: true }), entry(E, { deleted: true })], zorder: [] }, [], 0, async (img, f, out) => {
  probe(img, 40, 60, 'white', 'deleted A'); probe(img, 190, 80, 'white', 'deleted B (jpeg)'); probe(img, 70, 200, 'white', 'deleted C (in a form)'); probe(img, 240, 220, 'white', 'deleted E (inline)');
  probe(img, 100, 70, 'magenta', 'D stays'); probe(img, 120, 260, 'cyan', 'F stays');
  ok(pdfimagesCount(f, 1) === 2, 'delete: 2 images left on page 1 (pdfimages), ' + pdfimagesCount(f, 1)); ok(pdfimagesCount(f, 3) === 2, 'delete: page 3 keeps its 2 images');
});
// ---------------------------------------------------------------- the file's own clip, resize with crop kept
await run('move-clipped', { pictures: [entry(F, { at: { kind: 'page', page: 0, x: 20, y: 235 } })], zorder: [] }, [], 0, async (img, f, out) => {
  probe(img, 30, 260, 'cyan', 'clipped picture moved: visible part'); probe(img, 90, 260, 'white', 'clipped picture moved: cut part stays cut'); probe(img, 140, 260, 'white', 'old place empty');
  const g = by((await scanBytes(out))[0], [20, 235]); ok(g && Math.abs(g.crop.r - 0.5) < 0.02, 'move-clipped: still a 50 % crop after saving');
});
// ---------------------------------------------------------------- rotated page
await run('rotated', { pictures: [entry(G, { at: { kind: 'page', page: 1, x: 100, y: 150 }, width: 60, height: 40 })], zorder: [] }, [], 1, async (img, f, out) => {
  ok(img.w === 200 && img.h === 300, 'rotated page renders 200 x 300');
  probe(img, 110, 170, 'red', 'rotated page: moved and resized (left half red)'); probe(img, 150, 170, 'blue', 'rotated page: right half blue'); probe(img, 50, 80, 'white', 'rotated page: old place empty');
  const g = by((await scanBytes(out))[1], [100, 150]); eq([g.width, g.height], [60, 40], 'rotated page: rescanned size');
}, { pageNo: 2 });
await run('move-turned', { pictures: [entry(H, { at: { kind: 'page', page: 1, x: 20, y: 230 } })], zorder: [] }, [], 1, async (img, f, out) => {
  probe(img, 50, 260, 'green', 'turned picture moved: new place'); probe(img, 130, 230, 'white', 'turned picture moved: old place empty');
  const g = by((await scanBytes(out))[1], [20, 230]); ok(g && !g.can.resize && Math.abs(g.width - 60) < 0.6 && Math.abs(g.height - 60) < 0.6, 'turned picture moved: still turned, same size when scanned again');
}, { pageNo: 2 });
await run('delete-turned', { pictures: [entry(H, { deleted: true })], zorder: [] }, [], 1, (img, f) => { ok(pdfimagesCount(f, 2) === 1, 'delete-turned: the turned picture is gone, one left'); }, { pageNo: 2 });
// ---------------------------------------------------------------- new pictures: crop and z against existing ones
const RB = (() => { // 2 x 1 PNG: left red, right blue
  const crc = zlib.crc32, chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(40, 0); ih.writeUInt32BE(20, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((40 * 3 + 1) * 20); for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) raw.set(x < 20 ? [255, 128, 0] : [0, 255, 255], y * 121 + 1 + x * 3);
  return { bytes: new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])), mime: 'image/png', pxWidth: 40, pxHeight: 20, name: 'rb.png' };
})();
const newPic = (over = {}) => ({ image: RB, width: 60, height: 40, at: { kind: 'page', page: 0, x: 60, y: 40 }, ...over });
await run('new-crop', { pictures: [], zorder: [] }, [newPic({ at: { kind: 'page', page: 0, x: 60, y: 120 }, width: 30, height: 40, crop: { l: 0.5, t: 0, r: 0, b: 0 } })], 0, (img) => {
  probe(img, 70, 140, 'cyan', 'new picture cropped to its right half'); probe(img, 88, 140, 'cyan', 'new crop: right edge'); probe(img, 58, 140, 'white', 'new crop: nothing left of the box'); probe(img, 95, 140, 'white', 'new crop: nothing right of the box');
});
await run('new-above', { pictures: [], zorder: [] }, [newPic()], 0, (img) => { probe(img, 70, 60, 'orange', 'new picture is on top of A and D by default'); });
await run('new-below-existing', { pictures: [], zorder: [{ page: 0, id: 'pic:0', to: { below: A.id } }] }, [newPic({ key: 'pic:0' })], 0, (img) => { probe(img, 65, 45, 'red', 'new picture below A: A is on top'); probe(img, 110, 45, 'blue', 'new below A: A shows'); probe(img, 70, 70, 'magenta', 'new below A: D (above A) covers both'); });
await run('new-back', { pictures: [], zorder: [{ page: 0, id: 'pic:0', to: 'back' }] }, [newPic({ key: 'pic:0', at: { kind: 'page', page: 0, x: 100, y: 70 } })], 0, (img) => { probe(img, 120, 105, 'orange', 'new picture sent to the back: visible where nothing covers it'); probe(img, 120, 80, 'magenta', 'new picture at the back: D over it'); });
await run('new-above-existing', { pictures: [], zorder: [{ page: 0, id: 'pic:0', to: { above: D.id } }, { page: 0, id: A.id, to: 'front' }] }, [newPic({ key: 'pic:0', at: { kind: 'page', page: 0, x: 70, y: 60 } })], 0, (img) => { probe(img, 80, 95, 'orange', 'new above D'); probe(img, 80, 70, 'blue', 'A in front of both'); });
// ---------------------------------------------------------------- a saved file can be edited again; text edits together with existing pictures are refused kindly
{
  const out1 = await save(orig, { pictures: [entry(A, { width: 50, height: 30 })], zorder: [] }), s1 = await scanBytes(out1), a1 = by(s1[0], [20, 30]);
  const out2 = await save(out1, { pictures: [entry(a1, { at: { kind: 'page', page: 0, x: 170, y: 130 } })], zorder: [{ page: 0, id: D.id, to: 'back' }] });
  const f2 = W('twice.pdf', out2), img = render(f2, 1); probe(img, 180, 140, 'red', 'edited twice: moved'); probe(img, 40, 50, 'white', 'edited twice: old place empty');
  let err = null; try { await save(orig, { pictures: [entry(A, { deleted: true })], zorder: [] }); await savePdfWithPictures(new Blob([orig]), [], { edits: { pictures: [entry(A, { deleted: true })], zorder: [] }, textEdits: [{ x: 1 }] }); } catch (e) { err = e; }
  ok(err?.friendly && /text/i.test(err.message), 'text edits + existing picture edits: a friendly line ("' + err?.message?.slice(0, 50) + '…")');
  let err2 = null; try { await save(orig, { pictures: [{ ...entry(A), id: '0:99:100x60', width: 10 }], zorder: [] }); } catch (e) { err2 = e; }
  ok(err2?.friendly, 'a picture that is no longer in the file: a friendly line');
}
// ---------------------------------------------------------------- a password-protected PDF keeps its password and its pictures can be edited
{
  const enc = new Uint8Array(await (await encryptPdf(new Blob([orig]), 'pw1234')).arrayBuffer());
  const { blob } = await savePdfWithPictures(new Blob([enc]), [], { password: 'pw1234', edits: { pictures: [entry(A, { deleted: true }), entry(D, { at: { kind: 'page', page: 0, x: 160, y: 120 } })], zorder: [{ page: 0, id: C.id, to: 'front' }] } });
  const out = new Uint8Array(await blob.arrayBuffer()), f = W('enc-edit.pdf', out);
  ok(/\/Encrypt/.test(Buffer.from(out.subarray(enc.length)).toString('latin1')), 'protected file: the output keeps its /Encrypt entry');
  const img = render(f, 1, 'pw1234'); probe(img, 40, 60, 'white', 'protected file: A deleted'); probe(img, 200, 140, 'magenta', 'protected file: D moved'); probe(img, 70, 200, 'yellow', 'protected file: C (form) repainted in front');
  let bad = null; try { await savePdfWithPictures(new Blob([enc]), [], { password: 'nope', edits: { pictures: [entry(A, { deleted: true })], zorder: [] } }); } catch (e) { bad = e; }
  ok(bad?.friendly && /password/i.test(bad.message), 'protected file, wrong password: a friendly line about the password');
}
// ---------------------------------------------------------------- text edits and picture edits in one save
{
  const m = await R.load(new Blob([orig])); const run = m.pages[0].runs.find(r => /Hello/.test(r.str)); ok(!!run, 'text: the rebuild model reads the text of the fixture');
  const textOf = file => spawnSync('pdftotext', ['-f', '1', '-l', '1', file, '-'], { encoding: 'utf8' }).stdout;
  const edits = { pictures: [entry(A, { width: 50, height: 30 }), entry(C, { at: { kind: 'page', page: 0, x: 150, y: 150 } }), entry(F, { crop: { l: 0, t: 0, r: 0.75, b: 0 }, width: 25 }), entry(B, { deleted: true })], zorder: [{ page: 0, id: D.id, to: 'back' }] };
  m.close && 0; R.applyEdits(m, [{ id: run.id, text: 'Howdy there' }]);
  const { blob, note } = await savePdfWithPictures(new Blob([orig]), [newPic({ at: { kind: 'page', page: 0, x: 100, y: 120 }, width: 30, height: 40 })], { model: m, edits });
  const out = new Uint8Array(await blob.arrayBuffer()), f = W('both.pdf', out), txt = textOf(f);
  ok(/Howdy there/.test(txt) && !/Hello world/.test(txt), 'text + pictures: the new text is in the saved file, the old is gone (pdftotext: ' + txt.trim().slice(0, 30) + ')');
  const img = render(f, 1);
  probe(img, 30, 40, 'red', 'text + pictures: A resized'); probe(img, 100, 40, 'white', 'text + pictures: A old area empty'); probe(img, 180, 180, 'yellow', 'text + pictures: C (form) moved');
  probe(img, 190, 80, 'white', 'text + pictures: B (jpeg) deleted'); probe(img, 120, 260, 'cyan', 'text + pictures: F crop kept'); probe(img, 150, 260, 'white', 'text + pictures: F cut away'); probe(img, 110, 140, 'orange', 'text + pictures: new picture');
  probe(img, 100, 70, 'magenta', 'text + pictures: D (sent to back) still shows where A no longer covers');
  ok(pdfimagesCount(f, 3) === 2 && /text/i.test(note) || /picture/i.test(note), 'text + pictures: a note is given (' + note.slice(0, 50) + '…)');
  ok(pdfimagesCount(f, 3) === 2, 'text + pictures: page 3 untouched');
  await m.close();
  // text edits on the model of a different file than the saved one: ids are found again by wording and place
  const m2 = await R.load(new Blob([orig])), r2 = m2.pages[0].runs.find(r => /Hello/.test(r.str)); R.applyEdits(m2, [{ id: r2.id, remove: true }]);
  const o2 = new Uint8Array(await (await savePdfWithPictures(new Blob([orig]), [], { model: m2, edits: { pictures: [entry(D, { deleted: true })], zorder: [] } })).blob.arrayBuffer()), f2 = W('both2.pdf', o2);
  ok(!/Hello/.test(textOf(f2)), 'text removed + picture deleted in one save'); probe(render(f2, 1), 100, 70, 'blue', 'text removed + picture deleted: D gone'); await m2.close();
}
// ---------------------------------------------------------------- DVI saved as PDF: the crop of a new picture
{
  const dvi = { pageCount: 1, pageSizePt: async () => ({ w: 200, h: 200 }), renderPage: async (i, { widthPx, heightPx }) => ({ width: widthPx, height: heightPx, data: new Uint8ClampedArray(widthPx * heightPx * 4).fill(255) }) };
  const { blob } = await saveDviAsPdf(dvi, [newPic({ at: { kind: 'page', page: 0, x: 50, y: 50 }, width: 30, height: 40, crop: { l: 0.5, t: 0, r: 0, b: 0 } })], { dpi: 72 });
  const f = W('dvi-crop.pdf', new Uint8Array(await blob.arrayBuffer())), img = render(f, 1);
  probe(img, 60, 70, 'cyan', 'DVI -> PDF: cropped picture shows its right half'); probe(img, 40, 70, 'white', 'DVI -> PDF: nothing left of the box'); probe(img, 90, 70, 'white', 'DVI -> PDF: nothing right of the box');
}
console.log(`\n${pass} checks passed`); fs.rmSync(tmp, { recursive: true, force: true });
