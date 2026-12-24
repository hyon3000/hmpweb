// SPDX-License-Identifier: MIT
// Recognised text saved into a PDF of ANY size (visual-viewers/ocr/ocr-pdf-write.mjs): the result is the original File plus appended bytes.
// Small files: byte-identical to the old whole-file writer (golden hashes). A 300 MB sparse file: no limit, original bytes untouched, poppler reads the new text.
// Synthetic files only. Run: node visual-viewers/ocr/tests/ocr-pdf-write.test.mjs   (needs pdftotext for the text checks; they are skipped without it)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { spawnSync } from 'node:child_process';
import { classicPdf, objstmPdf, bigPdf } from '../../password/tests/pdf-fixtures.mjs';
import { encryptPdf } from '../../password/pdf-encrypt.mjs';
import { writeOcrText } from '../ocr-pdf-write.mjs';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, i); if (!c) fails++; };
const sha = u => crypto.createHash('sha256').update(u).digest('hex'), HAVE = spawnSync('which', ['pdftotext']).status === 0;
const lines = [{ t: '한국어 Hello 123', x: 50, y: 40, w: 70, h: 10, a: 0, c: .9 }, { t: 'rotated', x: 50, y: 20, w: 40, h: 8, a: 0, c: .9 }];
const GOLD = { classic: '1ab02bf683383374a4a2f05c0d13c4b1a29c02fa41ddf1404eb8ce2face69f60', objstm: '49bd97b31691702e4a3000bfc966ba977367c44d38aac9b09b31295a23734955' };   // sha256 of the OLD writer's output
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-write-')), text = (f, a, b) => spawnSync('pdftotext', ['-f', a, '-l', b, f, '-'], { encoding: 'utf8' }).stdout;
const run = (src, extra = {}) => writeOcrText(src, { getPage: async () => ({ lines }), loadEditFont: async () => new Uint8Array(0), ...extra });
for (const [k, b] of Object.entries({ classic: classicPdf(), objstm: objstmPdf() })) {
  const idx = k === 'classic' ? [0, 2] : [0];
  const viaBytes = await run(b, { pageIndices: idx }), viaBlob = await run(new Blob([b]), { pageIndices: idx });
  const ob = new Uint8Array(await viaBlob.blob.arrayBuffer());
  ok(`${k}: same bytes as the old writer (Blob source)`, sha(ob) === GOLD[k], ob.length + ' bytes'); ok(`${k}: Uint8Array source gives the same`, sha(new Uint8Array(await viaBytes.blob.arrayBuffer())) === GOLD[k]);
  ok(`${k}: original bytes kept in front`, Buffer.compare(Buffer.from(ob.subarray(0, b.length)), Buffer.from(b)) === 0 && viaBlob.written === idx.length);
  if (HAVE) { const f = path.join(tmp, k + '.pdf'); fs.writeFileSync(f, ob); const t = text(f, 1, 3); ok(`${k}: poppler finds the new text`, /Hello 123/.test(t), JSON.stringify(t.slice(0, 40))); fs.rmSync(f); }
}
const err = async (src, o) => { try { await run(src, o); return null; } catch (e) { return e; } };
let e = await err(new Uint8Array(await (await encryptPdf(new Blob([classicPdf()]), 'pw')).arrayBuffer()), { pageIndices: [0] }); ok('protected PDF: friendly "encrypted"', e?.code === 'encrypted' && e.friendly && /protected/.test(e.message));
e = await err(new Uint8Array(Buffer.from('this is not a pdf at all')), {}); ok('garbage: friendly "damaged"', e?.code === 'damaged' && e.friendly);
e = await err(classicPdf(), { getPage: async () => null, pageIndices: [0] }); ok('no text: friendly "nothing"', e?.code === 'nothing');
e = await err(classicPdf(), { pageIndices: [99] }); ok('page index past the end is skipped, then "nothing"', e?.code === 'nothing');
// a big file (sparse): no size limit any more
const big = path.join(tmp, 'big.pdf'), size = bigPdf(big, { pages: 30, imgBytes: 10 * 1048576 }), file = await fs.openAsBlob(big);
let prog = 0; const r = await run(file, { pageIndices: [0, 14, 29], onProgress: p => { prog = p; } });
ok('big: no "too-big" any more, 3 pages written', r.written === 3 && size > 256 * 1048576, (size / 1048576 | 0) + ' MB'); ok('big: progress reaches 100', prog === 100);
ok('big: result is the original plus a few KB', r.blob.size > size && r.blob.size - size < 200000, (r.blob.size - size) + ' bytes added');
const same = async (a, n) => Buffer.compare(Buffer.from(await file.slice(a, a + n).arrayBuffer()), Buffer.from(await r.blob.slice(a, a + n).arrayBuffer())) === 0;
ok('big: original bytes unchanged (start, middle, end)', await same(0, 1 << 20) && await same(150 * 1048576, 1 << 20) && await same(size - (1 << 20), 1 << 20));
if (HAVE) {
  const out = path.join(tmp, 'out.pdf'); fs.writeFileSync(out, Buffer.alloc(0)); const fd = fs.openSync(out, 'w'); for (let a = 0; a < r.blob.size; a += 32 << 20) fs.writeSync(fd, Buffer.from(await r.blob.slice(a, a + (32 << 20)).arrayBuffer())); fs.closeSync(fd);
  ok('big: poppler reads the text of page 30', /Hello 123/.test(text(out, 30, 30)) && !/Hello 123/.test(text(out, 2, 2)));
  const info = spawnSync('pdfinfo', [out], { encoding: 'utf8' }).stdout; ok('big: still 30 pages', /Pages:\s+30/.test(info)); fs.rmSync(out);
}
fs.rmSync(big); fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
