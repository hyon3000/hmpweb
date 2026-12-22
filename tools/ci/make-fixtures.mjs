// Writes tiny generated fixtures (WAV, MIDI, PDF, DOCX, TXT) for the browser smoke suite.
// Usage: node tools/ci/make-fixtures.mjs <output-folder>      (no dependencies; nothing is committed)
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) { console.error('usage: make-fixtures.mjs <output-folder>'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

// --- WAV: 1 s, 8 kHz, mono, 16-bit sine ---
{
  const n = 8000, pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i * 0.15)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(8000, 24);
  h.writeUInt32LE(16000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path.join(out, 'tone.wav'), Buffer.concat([h, pcm]));
}

// --- MIDI: format 0, 480 tpq, C major scale, 2 bars of 4/4 ---
{
  const ev = [];
  const vlq = v => { const b = [v & 127]; while ((v >>= 7)) b.unshift((v & 127) | 128); return b; };
  ev.push(0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20);          // tempo 500000 us (120 bpm)
  ev.push(0, 0xff, 0x58, 4, 4, 2, 24, 8);               // 4/4
  ev.push(0, 0xc0, 0);                                   // piano
  for (const k of [60, 62, 64, 65, 67, 69, 71, 72]) { ev.push(0, 0x90, k, 90, ...vlq(480), 0x80, k, 0); }
  ev.push(0, 0xff, 0x2f, 0);
  const trk = Buffer.from(ev);
  const hd = Buffer.alloc(14); hd.write('MThd', 0); hd.writeUInt32BE(6, 4); hd.writeUInt16BE(0, 8); hd.writeUInt16BE(1, 10); hd.writeUInt16BE(480, 12);
  const th = Buffer.alloc(8); th.write('MTrk', 0); th.writeUInt32BE(trk.length, 4);
  fs.writeFileSync(path.join(out, 'scale.mid'), Buffer.concat([hd, th, trk]));
}

// --- PDF: one page of text ---
{
  const st = 'BT /F1 24 Tf 72 700 Td (HMP smoke PDF) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>',
    `<< /Length ${st.length} >>\nstream\n${st}\nendstream`,
  ];
  let s = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  fs.writeFileSync(path.join(out, 'smoke.pdf'), s, 'latin1');
}

// --- DOCX: minimal stored (uncompressed) zip ---
{
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc32 = b => { let c = -1; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = {
    '[Content_Types].xml': X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': X + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>HMP smoke DOCX</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph.</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>',
  };
  const parts = [], central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name), data = Buffer.from(text), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nb, data); central.push(ch, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(3, 8); end.writeUInt16LE(3, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  fs.writeFileSync(path.join(out, 'smoke.docx'), Buffer.concat([...parts, cd, end]));
}

// --- TXT ---
fs.writeFileSync(path.join(out, 'smoke.txt'), 'HMP smoke text\nline two\nline three\n');
console.log('fixtures written to', out);
