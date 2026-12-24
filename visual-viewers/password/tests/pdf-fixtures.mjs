// SPDX-License-Identifier: MIT
// Synthetic PDFs for the password-save / OCR-save tests (nothing private). All built by hand, no compression library needed except zlib for a Flate stream.
import fs from 'node:fs'; import zlib from 'node:zlib';
const L = s => Buffer.from(s, 'latin1');
const hexs = s => '<' + Buffer.from(s, 'utf8').toString('hex') + '>';

/** Classic cross-reference table: n pages, text content, one Flate stream per page, `extra` = sizes of more raw streams, info strings, a /Identity-crypt stream, a stream with an indirect /Length. */
export function classicPdf({ pages = 3, extra = [] } = {}) {
  const parts = [], off = []; let pos = 0;
  const put = b => { b = Buffer.isBuffer(b) ? b : L(b); parts.push(b); pos += b.length; };
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const objs = []; // {id, body} or {id, dict, data}
  let id = 1; const catalog = id++, pagesId = id++, info = id++, font = id++; const kids = [];
  const pageIds = [], contentIds = [];
  for (let i = 0; i < pages; i++) { pageIds.push(id++); contentIds.push(id++); }
  const lenRef = id++, ident = id++, extras = []; for (let i = 0; i < extra.length; i++) extras.push(id++);
  objs.push({ id: catalog, body: `<< /Type /Catalog /Pages ${pagesId} 0 R >>` });
  objs.push({ id: pagesId, body: `<< /Type /Pages /Kids [${pageIds.map(p => p + ' 0 R').join(' ')}] /Count ${pages} >>` });
  objs.push({ id: info, body: `<< /Title ${hexs('Prüfung 한글')} /Author (plain \\(author\\)) /Producer (synthetic) >>` });
  objs.push({ id: font, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' });
  for (let i = 0; i < pages; i++) {
    objs.push({ id: pageIds[i], body: `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 200 300] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${contentIds[i]} 0 R /Annots [] /Title (page ${i}) >>` });
    const raw = zlib.deflateSync(L(`BT /F1 12 Tf 20 200 Td (Page ${i} secret text) Tj ET\n` + 'q 1 0 0 1 0 0 cm Q\n'.repeat(20)));
    objs.push({ id: contentIds[i], dict: `/Filter /FlateDecode`, data: raw });
  }
  objs.push({ id: lenRef, body: '37' });
  objs.push({ id: ident, dict: `/Type /Metadata /Filter [/Crypt] /DecodeParms [<< /Type /CryptFilterDecodeParms /Name /Identity >>] /Length ${lenRef} 0 R`, data: L('<x:xmpmeta>not encrypted</x:xmpmeta>'.padEnd(37, ' ').slice(0, 37)) });
  for (let i = 0; i < extra.length; i++) { const d = Buffer.alloc(extra[i]); for (let k = 0; k < d.length; k++) d[k] = (k * 31 + i * 7 + (k >> 12)) & 255; objs.push({ id: extras[i], dict: '/Subtype /Image', data: d }); }
  for (const o of objs) {
    off[o.id] = pos;
    if (o.body !== undefined) put(`${o.id} 0 obj\n${o.body}\nendobj\n`);
    else { put(`${o.id} 0 obj\n<< ${o.dict}${o.dict.includes('/Length') ? '' : ' /Length ' + o.data.length} >>\nstream\n`); put(o.data); put('\nendstream\nendobj\n'); }
  }
  const xr = pos, n = id;
  let x = `xref\n0 ${n}\n0000000000 65535 f \n`; for (let i = 1; i < n; i++) x += String(off[i]).padStart(10, '0') + ' 00000 n \n';
  put(x + `trailer\n<< /Size ${n} /Root ${catalog} 0 R /Info ${info} 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\nstartxref\n${xr}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(parts));
}

/** Cross-reference STREAM + an object stream (page, font and info live inside it); no Info/ID-less variants needed. Streams are stored uncompressed. */
export function objstmPdf() {
  const parts = [], off = []; let pos = 0;
  const put = b => { b = Buffer.isBuffer(b) ? b : L(b); parts.push(b); pos += b.length; };
  put('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n');
  // 1 catalog (plain), 2 pages (plain), 3 content (plain stream), 4 objstm {5 page, 6 font, 7 info}, 8 xref stream
  const inner = [[5, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /Font << /F1 6 0 R >> >> /Contents 3 0 R /Label (in a stream) >>'], [6, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>'], [7, `<< /Title (Packed title) >>`]];
  let head = '', body = ''; for (const [n, b] of inner) { head += `${n} ${body.length} `; body += b + '\n'; }
  const first = head.length, os = head + body;
  const w = (id, s) => { off[id] = pos; put(`${id} 0 obj\n${s}\nendobj\n`); };
  w(1, '<< /Type /Catalog /Pages 2 0 R >>'); w(2, '<< /Type /Pages /Kids [5 0 R] /Count 1 >>');
  const c = L('BT /F1 12 Tf 10 50 Td (hello packed) Tj ET'); off[3] = pos; put(`3 0 obj\n<< /Length ${c.length} >>\nstream\n`); put(c); put('\nendstream\nendobj\n');
  off[4] = pos; put(`4 0 obj\n<< /Type /ObjStm /N 3 /First ${first} /Length ${os.length} >>\nstream\n${os}\nendstream\nendobj\n`);
  const xrefPos = pos; off[8] = pos;
  const rows = []; const row = (t, a, b) => rows.push(Buffer.from([t, (a >> 24) & 255, (a >> 16) & 255, (a >> 8) & 255, a & 255, b]));
  row(0, 0, 255); row(1, off[1], 0); row(1, off[2], 0); row(1, off[3], 0); row(1, off[4], 0); row(2, 4, 0); row(2, 4, 1); row(2, 4, 2); row(1, xrefPos, 0);
  const data = Buffer.concat(rows);
  put(`8 0 obj\n<< /Type /XRef /Size 9 /W [1 4 1] /Root 1 0 R /Info 7 0 R /ID [<aabbccddeeff00112233445566778899> <aabbccddeeff00112233445566778899>] /Length ${data.length} >>\nstream\n`); put(data); put(`\nendstream\nendobj\nstartxref\n${xrefPos}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(parts));
}

/** 1 GB-class file made of a sparse stream: `pages` pages, each with an image stream of `imgBytes` zero bytes (a hole on disk). Returns the byte size. Classic xref. */
export function bigPdf(file, { pages = 100, imgBytes = 10 * 1048576 } = {}) {
  const fd = fs.openSync(file, 'w'); let pos = 0; const off = [];
  const put = s => { const b = Buffer.isBuffer(s) ? s : L(s); fs.writeSync(fd, b, 0, b.length, pos); pos += b.length; };
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const catalog = 1, pagesId = 2; let id = 3; const pageIds = [];
  for (let i = 0; i < pages; i++) pageIds.push([id++, id++, id++]);   // page, content, image
  const obj = (n, s) => { off[n] = pos; put(`${n} 0 obj\n${s}\nendobj\n`); };
  obj(catalog, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`); obj(pagesId, `<< /Type /Pages /Kids [${pageIds.map(p => p[0] + ' 0 R').join(' ')}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i++) {
    const [p, c, im] = pageIds[i], cs = `q 200 0 0 300 0 0 cm /Im0 Do Q BT /F1 10 Tf 5 5 Td (page ${i}) Tj ET`;
    obj(p, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 200 300] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>`);
    off[c] = pos; put(`${c} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}\nendstream\nendobj\n`);
    off[im] = pos; put(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width 1000 /Height 1000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imgBytes} >>\nstream\n`);
    pos += imgBytes; fs.ftruncateSync(fd, pos);   // hole
    put('\nendstream\nendobj\n');
  }
  const n = id, xr = pos; let x = `xref\n0 ${n}\n0000000000 65535 f \n`; for (let i = 1; i < n; i++) x += String(off[i]).padStart(10, '0') + ' 00000 n \n';
  put(x + `trailer\n<< /Size ${n} /Root ${catalog} 0 R >>\nstartxref\n${xr}\n%%EOF\n`);
  fs.closeSync(fd); return pos;
}

/** Deterministic stand-in for crypto.getRandomValues (splitmix-style); returns a restore function. */
export function seedRandom(seed = 1) {
  let s = seed >>> 0; const next = () => { s = (s + 0x9e3779b9) >>> 0; let z = s; z = Math.imul(z ^ (z >>> 16), 0x85ebca6b); z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35); return (z ^ (z >>> 16)) >>> 0; };
  const orig = globalThis.crypto.getRandomValues; const f = a => { for (let i = 0; i < a.length; i++) a[i] = next() & 255; return a; };
  Object.defineProperty(globalThis.crypto, 'getRandomValues', { value: f, configurable: true, writable: true });
  return () => { delete globalThis.crypto.getRandomValues; if (globalThis.crypto.getRandomValues !== orig) Object.defineProperty(globalThis.crypto, 'getRandomValues', { value: orig, configurable: true, writable: true }); };
}
