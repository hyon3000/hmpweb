// Test helper: node tools/make-pw-docx.mjs OUT.docx PASSWORD PAD_MB  -> an agile-encrypted .docx whose package holds PAD_MB of stored filler.
import fs from 'node:fs';
import { encryptOoxml } from '../visual-viewers/password/ooxml-write.mjs';
import { zipBlob, crc32 } from '../visual-viewers/office-region/zip-build.mjs';
const [out, pw, padMb] = process.argv.slice(2), enc = new TextEncoder();
const doc = enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>HMPBIGDOCX marker text</w:t></w:r></w:p></w:body></w:document>');
const ct = enc.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
const rels = enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
const pad = new Uint8Array(Number(padMb) * 1048576); for (let o = 0; o < pad.length; o += 65536) crypto.getRandomValues(pad.subarray(o, Math.min(pad.length, o + 65536)));
const rows = [['[Content_Types].xml', ct], ['_rels/.rels', rels], ['word/document.xml', doc], ['word/media/pad.bin', pad]].map(([name, data]) => ({ name, data, method: 0, usize: data.length, checksum: crc32(data) }));
const zip = zipBlob(rows, 2 ** 32 - 1);
fs.writeFileSync(out, Buffer.from(await (await encryptOoxml(zip, pw, { spin: 1000 })).arrayBuffer()));
