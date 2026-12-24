// SPDX-License-Identifier: MIT
// The streaming PDF password writer (visual-viewers/password/pdf-encrypt.mjs): for small files its output must be BYTE-IDENTICAL to the old
// whole-file-in-memory writer (golden hashes taken from that writer with a seeded random source), through both readers (random-access slices and
// the in-memory repair reader); a file above LIMIT goes to a disk file piece by piece and still opens with the password; without a disk sink it is
// refused as before. Synthetic files only. Run: node visual-viewers/password/tests/pdf-encrypt-stream.test.mjs   (HMP_BIG=1 adds a 1 GB RSS run)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { classicPdf, objstmPdf, bigPdf, seedRandom } from './pdf-fixtures.mjs';
import { encryptPdf, unlockPdf, decryptBytes, LIMIT } from '../pdf-encrypt.mjs';
import { Rd, PdfFile } from '../../rebuild/pdf/pdf-lazy.mjs';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, i); if (!c) fails++; };
const sha = u => crypto.createHash('sha256').update(u).digest('hex'), PW = 'pw 한글';
const GOLD = { // sha256 of the OLD writer's output, random source seeded with 7
  classic: '01d556d4b6fa32b9b2c1a119b37c2771074987da1da6cf39992f1db03fa8e0de',
  sizes: 'fd265a7c4420e8f119df8ad682d626d1fe70a41935dd106ea930bfc1bf518d6f',
  objstm: '9111edd4672bdfeb718392a4e5f77581c42a87c5d4e137abc906d111ed05d049' };
const cases = { classic: classicPdf(), sizes: classicPdf({ pages: 1, extra: [0, 1, 15, 16, 17, 4194303, 4194304, 4194305, 8388608, 9000001] }), objstm: objstmPdf() };
for (const [k, b] of Object.entries(cases)) for (const mode of ['slices', 'memory']) {
  const r = seedRandom(7); let out; try { out = new Uint8Array(await (await encryptPdf(new Blob([b]), PW, { forceMemory: mode === 'memory' })).arrayBuffer()); } finally { r(); }
  ok(`byte-identical to the old writer: ${k} via ${mode}`, sha(out) === GOLD[k], out.length + ' bytes');
}
// errors keep their messages
const bad = async (b, o) => { try { await encryptPdf(new Blob([b]), ...o); return null; } catch (e) { return e; } };
let e = await bad(await (async () => new Uint8Array(await (await encryptPdf(new Blob([cases.classic]), PW)).arrayBuffer()))(), [PW]);
ok('already protected: refused', /already has a password/.test(e?.message));
e = await bad(cases.classic, ['']); ok('empty password refused', /empty password/.test(e?.message));
// big file (sparse, > LIMIT): disk file, no disk -> polite refusal
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfenc-stream-')), big = path.join(tmp, 'big.pdf');
const size = bigPdf(big, { pages: 30, imgBytes: 10 * 1048576 }); ok('fixture is above LIMIT', size > LIMIT, (size / 1048576 | 0) + ' MB');
const file = await fs.openAsBlob(big);
const refused = await encryptPdf(file, PW, { sinkFor: async () => null }).then(() => null, x => x);
ok('no disk sink above LIMIT: old polite message and code', refused?.code === 'too-big' && /limit is 256 MB/.test(refused.message) && /Save it without a password/.test(refused.message));
const outPath = path.join(tmp, 'out.pdf'); let fd = null, wrote = 0, maxWrite = 0, progress = 0;
const sinkFor = async () => { fd = fs.openSync(outPath, 'w'); return { write: async u => { fs.writeSync(fd, u); wrote += u.length; maxWrite = Math.max(maxWrite, u.length); }, finish: async t => { fs.closeSync(fd); return fs.openAsBlob(outPath, { type: t }); }, abort: async () => { try { fs.closeSync(fd); } catch { /* closed */ } } }; };
const res = await encryptPdf(file, PW, { sinkFor, onProgress: p => { progress = p; } });
ok('big: a disk-backed Blob of type application/pdf comes back', res.type === 'application/pdf' && res.size === wrote && wrote > size, (res.size / 1048576 | 0) + ' MB');
ok('big: written in pieces (largest piece <= 8 MB)', maxWrite <= 8 * 1048576 + 65536, (maxWrite / 1048576).toFixed(1) + ' MB'); ok('big: progress reaches 1', progress === 1);
const f2 = new PdfFile(new Rd(res)); await f2.open();
const enc = await f2.res(f2.trailer.Encrypt), key = await unlockPdf(await f2.resDeep1(enc), PW);
ok('big: right password unlocks, wrong one does not', !!key && (await unlockPdf(await f2.resDeep1(enc), 'nope')) === null);
const pg = await f2.findPage(29), imRef = (await f2.res((await f2.res(pg.inh.Resources)).XObject)).Im0, im = await f2.getObj(imRef.num);
const cipher = await new Rd(res).slice(im.pos, im.pos + im.len), plain = decryptBytes(key, cipher);
ok('big: last page image decrypts to the 10 MB of zeros', plain.length === 10 * 1048576 && plain.every(x => x === 0), plain.length + ' bytes');
const cs = await f2.getObj(pg.dict.Contents.num); ok('big: last page content decrypts', /page 29/.test(Buffer.from(decryptBytes(key, await new Rd(res).slice(cs.pos, cs.pos + cs.len))).toString('latin1')));
fs.rmSync(outPath); fs.rmSync(big);
if (process.env.HMP_BIG === '1') {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [new URL('./rss-pdf-save.mjs', import.meta.url).pathname, 'encrypt'], { encoding: 'utf8' }); console.log(r.stdout.trim()); ok('1 GB RSS run finished', r.status === 0, r.stderr.slice(-200));
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
