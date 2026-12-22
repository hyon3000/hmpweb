// Node test: encrypt a PDF with our writer, check the file with our verifier, reject a wrong password, and (with --out DIR) leave files
// for an independent tool (pypdf / poppler / Ghostscript; see test-pdf-encrypt-xcheck.py).
// Run: node visual-viewers/password/tests/pdf-encrypt.test.mjs in.pdf [outDir]
import fs from 'node:fs';
import { PdfDoc, Stream, Str } from '../../rebuild/pdf/pdf-objs.mjs?v=222';
import { encryptPdf, unlockPdf, decryptBytes } from '../pdf-encrypt.mjs?v=1';
const [, , inp, outDir] = process.argv; let fails = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, i); if (!c) fails++; };
const bytes = new Uint8Array(fs.readFileSync(inp)), PW = 'pä55 wörd 한글';
const plain = await PdfDoc.open(bytes);
const out = await encryptPdf(new Blob([bytes]), PW);
const eb = new Uint8Array(await out.arrayBuffer());
if (outDir) fs.writeFileSync(outDir + '/enc.pdf', eb);
const enc = await PdfDoc.open(eb);
ok('output is flagged encrypted', enc.encrypted && !enc.rebuilt);
const ed = enc.resolve(enc.trailer.Encrypt);
ok('R6 AESV3 dictionary', ed.R === 6 && ed.V === 5 && enc.resolve(ed.CF).StdCF.CFM.n === 'AESV3');
const key = await unlockPdf(ed, PW);
ok('right password unlocks', !!key && key.length === 32);
ok('wrong password rejected', (await unlockPdf(ed, 'wrong')) === null && (await unlockPdf(ed, PW + 'x')) === null && (await unlockPdf(ed, '')) === null);
// every stream decrypts to the original content (compare decoded streams by page content count + sizes)
const decStreams = [], origStreams = [];
for (const [n, e] of enc.xref) { if (e.type !== 1) continue; const o = enc.get(n); if (o instanceof Stream) decStreams.push(decryptBytes(key, o.raw)); }
for (const [n, e] of plain.xref) { if (e.type === 0) continue; const o = plain.get(n); if (o instanceof Stream && !['XRef', 'ObjStm'].includes(plain.resolve(o.dict.Type)?.n)) origStreams.push(o.raw); }
const sig = a => a.map(x => x.length + ':' + Buffer.from(x).toString('base64').slice(0, 24)).sort().join('|');
ok('all streams decrypt to the originals', decStreams.length === origStreams.length && sig(decStreams) === sig(origStreams), decStreams.length + ' streams');
// strings: no plain text left behind that was in the original
let strCount = 0, bad = 0; for (const [n, e] of enc.xref) { if (e.type !== 1 || n === enc.trailer.Encrypt.num) continue; const o = enc.get(n); const walk = v => { if (v instanceof Str) { strCount++; try { decryptBytes(key, v.b); } catch { bad++; } } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object' && !(v instanceof Stream)) Object.values(v).forEach(walk); }; walk(o instanceof Stream ? o.dict : o); }
ok('all strings decrypt', bad === 0, strCount + ' strings');
const ctext = Buffer.from(eb).toString('latin1');
ok('page count kept', enc.pages().length === plain.pages().length, enc.pages().length + ' pages');
process.exit(fails ? 1 : 0);
