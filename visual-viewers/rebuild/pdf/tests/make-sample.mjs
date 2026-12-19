// Authors our own test PDFs with the HMP writer: node make-sample.mjs <out.pdf> [pages=1]
import fs from 'node:fs';
import { PdfWriter, latin1 } from '../pdf-writer.mjs';
const [out, pages = '1'] = process.argv.slice(2); const N = +pages;
const w = new PdfWriter(), cat = w.alloc(), pg = w.alloc();
const fHel = w.alloc(), fTimes = w.alloc(), fCour = w.alloc(), fBold = w.alloc();
w.obj(fHel, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
w.obj(fTimes, '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>');
w.obj(fCour, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
w.obj(fBold, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
const img = w.alloc(); const iw = 64, ih = 48, px = new Uint8Array(iw * ih * 3);
for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) { const i = (y * iw + x) * 3; px[i] = x * 4; px[i + 1] = y * 5; px[i + 2] = 128; }
await w.stream(img, `/Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8`, px);
const kids = [];
for (let p = 0; p < N; p++) {
  let c = `0.9 0.95 1 rg 40 600 300 150 re f\n1 0 0 RG 3 w [6 3] 0 d 40 600 300 150 re S [] 0 d\n0 0.5 0 rg 100 650 m 150 720 220 720 270 650 c h f\n`;
  c += `q 80 0 0 60 360 650 cm /Im1 Do Q\nq /GS1 gs 0 0 1 rg 200 560 120 60 re f Q\nq 60 500 200 40 re W n 0.8 0.2 0.2 rg 40 480 300 80 re f Q\n`;
  c += `BT /F1 20 Tf 50 760 Td (Page ${p + 1}: Hello from the HMP sample) Tj ET\nBT /F2 11 Tf 50 460 Td 13 TL (Times body text line one, with some words to wrap.) Tj T* (Second line has \\(parentheses\\) and a caf\\351.) Tj ET\n`;
  c += `BT /F3 10 Tf 0.2 0.2 0.2 rg 50 400 Td (monospace: x = 42;) Tj ET\nBT /F4 14 Tf 0 0.4 0.8 rg 50 370 Td (Bold blue heading) Tj ET\n`;
  for (let l = 0; l < 25; l++) c += `BT /F2 9 Tf 0 g 50 ${340 - l * 11} Td (Filler line ${l + 1} on page ${p + 1}: the quick brown fox jumps over the lazy dog.) Tj ET\n`;
  const cid = w.alloc(); await w.stream(cid, '', latin1(c));
  const pid = w.alloc(); w.obj(pid, `<< /Type /Page /Parent ${pg} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fHel} 0 R /F2 ${fTimes} 0 R /F3 ${fCour} 0 R /F4 ${fBold} 0 R >> /XObject << /Im1 ${img} 0 R >> /ExtGState << /GS1 << /ca 0.5 >> >> >> /Contents ${cid} 0 R >>`); kids.push(pid);
}
w.obj(pg, `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${N} >>`); w.obj(cat, `<< /Type /Catalog /Pages ${pg} 0 R >>`);
const blob = w.finish(cat, 0, '00112233445566778899aabbccddeeff'); fs.writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
