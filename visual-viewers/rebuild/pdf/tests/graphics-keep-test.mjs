// node graphics-keep-test.mjs   (poppler/PIL optional: pixel checks are skipped without them)
// Regression: deleting/inserting ONE character must never make pictures, lines, forms or link annotations disappear.
// Hand-built PDFs: (A) vector lines + image XObject (ASCIIHex) + Form XObject + resources inherited from the /Pages node + Contents split in two
// streams + Tm-positioned text + Link annotation; (B) scanned style: one page-size image + invisible text (3 Tr).
// Each case is edited twice: normally, and with the run forced down the "overlay" path (cover = replay of the page graphics under the old words + new text over the original page).
import './env.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import * as R from '../pdf-rebuild.mjs'; import { PdfDoc, Stream, Lexer, Op } from '../pdf-objs.mjs';
const tmp = fs.mkdtempSync(path.join(process.env.HMP_TMP || os.tmpdir(), 'hmp-gfx-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const lat = s => new Uint8Array(Buffer.from(s, 'latin1'));
function build(objs) { // objs: array of strings (body) or {d, data}; object n = index+1
  let out = '%PDF-1.5\n', offs = [];
  const parts = [lat(out)]; let len = out.length;
  objs.forEach((o, i) => {
    offs.push(len); const head = `${i + 1} 0 obj\n`, body = typeof o === 'string' ? o : `<< ${o.d} /Length ${o.data.length} >>\nstream\n${o.data}\nendstream`;
    const s = lat(head + body + '\nendobj\n'); parts.push(s); len += s.length;
  });
  const x = offs.length + 1; let t = `xref\n0 ${x}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${x} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  parts.push(lat(t)); return Buffer.concat(parts);
}
const imgHex = '>' ; // placeholder
const pdfA = () => build([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 300 200] /Resources << /Font << /F1 7 0 R >> /XObject << /Im1 5 0 R /Fm1 6 0 R >> >> >>',
  '<< /Type /Page /Parent 2 0 R /Contents [4 0 R 8 0 R] /Annots [9 0 R] >>',
  { d: '', data: '0.8 0 0 RG 2 w 10 10 m 290 10 l S 0 0 1 rg 10 150 40 30 re f 20 100 m 40 140 80 140 100 100 c S q 60 0 0 40 200 140 cm /Im1 Do Q' },
  { d: '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode', data: 'FF0000 00FF00 0000FF FFFF00>' },
  { d: '/Type /XObject /Subtype /Form /BBox [0 0 50 50] /Matrix [1 0 0 1 220 20]', data: '0 0.6 0 rg 0 0 50 50 re f 1 1 1 rg 10 10 30 30 re f' },
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  { d: '', data: 'q /Fm1 Do Q BT /F1 14 Tf 1 0 0 1 30 60 Tm (Hello brave world) Tj ET BT /F1 10 Tf 1 0 0 1 30 40 Tm (Second line stays) Tj ET' },
  '<< /Type /Annot /Subtype /Link /Rect [30 55 150 75] /Border [0 0 1] /C [1 0 0] /A << /S /URI /URI (http://example.com/) >> >>',
]);
const pdfB = () => build([
  '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /XObject << /Scan 5 0 R >> /Font << /F1 6 0 R >> >> >>',
  { d: '', data: 'q 300 0 0 200 0 0 cm /Scan Do Q BT 3 Tr /F1 14 Tf 1 0 0 1 30 100 Tm (Scanned invisible words) Tj ET' },
  { d: '/Type /XObject /Subtype /Image /Width 4 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode', data: '00 40 80 C0 FF C0 80 40>' },
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
]);
// operator census of every page content stream of a PDF (decoded with our own reader)
async function census(bytes) {
  const d = await PdfDoc.open(bytes), cnt = {}, xo = [], annots = [];
  for (const pe of d.pages()) {
    const c = d.resolve(pe.dict.Contents); let all = [];
    for (const r of Array.isArray(c) ? c : [c]) { const st = d.resolve(r); if (st instanceof Stream) all.push(await d.decode(st)); }
    for (const data of all) { const lx = new Lexer(data, 0); for (let t = lx.next(); t !== undefined; t = lx.next()) if (t instanceof Op && /^[A-Za-z*'"]+$/.test(t.o)) cnt[t.o] = (cnt[t.o] || 0) + 1; }
    const res = d.resolve(pe.inh.Resources) || {}, x = d.resolve(res.XObject) || {};
    for (const k in x) { const s = d.resolve(x[k]); xo.push(k + ':' + d.resolve(s.dict.Subtype)?.n); }
    const a = d.resolve(pe.dict.Annots); if (Array.isArray(a)) for (const r of a) annots.push(d.resolve(d.resolve(r).Subtype)?.n);
  }
  return { cnt, xo: xo.sort(), annots };
}
const GFX = ['re', 'm', 'l', 'c', 'S', 'f', 'Do', 'cm', 'w', 'RG', 'rg'];
const sh = (c, a) => { const r = spawnSync(c, a, { encoding: 'utf8' }); return r.status === 0 ? r.stdout : null; };
const hasPoppler = spawnSync('pdftoppm', ['-v']).error === undefined, hasPil = spawnSync('python3', ['-I', '-c', 'import PIL']).status === 0;
function diffBox(a, b) {
  const pa = path.join(tmp, 'a' + Math.random().toString(36).slice(2)), pb = pa + 'b';
  sh('pdftoppm', ['-r', '100', '-png', '-singlefile', a, pa]); sh('pdftoppm', ['-r', '100', '-png', '-singlefile', b, pb]);
  const r = spawnSync('python3', ['-I', '-c', 'import sys,json\nfrom PIL import Image,ImageChops\na=Image.open(sys.argv[1]).convert("RGB");b=Image.open(sys.argv[2]).convert("RGB")\nd=ImageChops.difference(a,b).convert("L").point(lambda v:255 if v>40 else 0)\nprint(json.dumps({"bbox":d.getbbox(),"size":a.size}))', pa + '.png', pb + '.png'], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
}
async function run(label, bytes, find, mk, force) {
  const f0 = path.join(tmp, label + '-in.pdf'); fs.writeFileSync(f0, bytes);
  const before = await census(new Uint8Array(bytes));
  const m = await R.load(new Uint8Array(bytes)); const run = m.pages[0].runs.find(r => r.str.includes(find)); ok(!!run, label + ': run found');
  if (force === true) run.noInPlace = true; // force the overlay path
  if (force === 'ord') run.ord = 9999; // wrong ordinal: the operator must still be found by position + text and patched in place
  const want = mk(run.str); R.applyEdits(m, [{ id: run.id, text: want }]); const out = await R.save(m); await m.close();
  const ob = new Uint8Array(await out.blob.arrayBuffer()), f1 = path.join(tmp, label + '-out.pdf'); fs.writeFileSync(f1, ob);
  const after = await census(ob);
  ok(out.stats.hybridPages === 1, label + ': page kept as the original (hybrid), log=' + JSON.stringify(out.stats.log));
  for (const k of GFX) ok((before.cnt[k] || 0) <= (after.cnt[k] || 0), `${label}: operator ${k} count kept (${before.cnt[k] || 0} -> ${after.cnt[k] || 0})`);
  ok(JSON.stringify(before.xo) === JSON.stringify(after.xo), label + ': XObjects kept ' + after.xo.join(','));
  ok(JSON.stringify(before.annots) === JSON.stringify(after.annots), label + ': annotations kept ' + after.annots.join(','));
  const re = await R.load(ob.slice()); const txt = re.pages[0].runs.map(r => r.str).join(' '); await re.close();
  ok(txt.includes(want.trim()) , label + ': new text present when re-opened');
  if (hasPoppler && hasPil) { const d = diffBox(f0, f1); ok(d.bbox === null || (d.bbox[1] >= 0 && d.bbox[3] - d.bbox[1] < 40), label + ': pixels differ only in the edited line ' + JSON.stringify(d.bbox)); }
  if (force === 'ord') { // in place: old text really gone from the saved page, no cover was needed
    const re2 = await R.load(ob.slice()); const t2 = re2.pages[0].runs.map(r => r.str).join(' '); await re2.close();
    ok(!t2.includes(run.orig.trim()) && !!t2.length, label + ': old text is NOT extractable from the saved file');
    ok((after.cnt.re || 0) === (before.cnt.re || 0) && (after.cnt.cm || 0) === (before.cnt.cm || 0), label + ': no cover / overlay added');
    for (const other of ['Second line stays']) ok(find === 'Hello' ? t2.includes(other) : true, label + ': later text untouched');
  }
  return { before, after };
}
const del = s => s.slice(0, 2) + s.slice(3), ins = s => s.slice(0, 2) + 'Z' + s.slice(2);
for (const force of [false, true]) {
  const t = force ? '-overlay' : '';
  await run('A-delete' + t, pdfA(), 'Hello', del, force);
  await run('A-insert' + t, pdfA(), 'Hello', ins, force);
  await run('B-scan-delete' + t, pdfB(), 'Scanned', del, force);
  await run('B-scan-insert' + t, pdfB(), 'Scanned', ins, force);
}
await run('A-delete-ord-off', pdfA(), 'Hello', del, 'ord');
await run('A-insert-ord-off', pdfA(), 'Hello', ins, 'ord');
console.log(pass + ' checks passed'); process.exit(0);
