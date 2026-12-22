// Node unit tests for the RAR / 7-Zip readers. Run: node visual-viewers/archive/tests/archive.test.mjs
// (needs python3.12 with py7zr for the 7z fixtures; the RAR fixtures are the small real archives in ./fixtures).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { sha1, sha256, Sha1 } from '../sha.mjs?v=1';
import { openArchive } from '../open.mjs?v=2';
const here = path.dirname(fileURLToPath(import.meta.url)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-arc-'));
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, i); if (!c) fails++; };
const blob = p => new Blob([fs.readFileSync(p)]), hex = b => Buffer.from(b).toString('hex');
const code = async f => { try { await f(); return 'none'; } catch (e) { return e.code || String(e); } };
try {
  // hashes (used by the 7z and RAR 3/4 key derivations) against node's own
  let good = true; for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) { const d = crypto.randomBytes(n); if (hex(sha1(d)) !== crypto.createHash('sha1').update(d).digest('hex') || hex(sha256(d)) !== crypto.createHash('sha256').update(d).digest('hex')) good = false; }
  ok('sha1 / sha256 match node:crypto', good);
  const s = new Sha1().update(Buffer.from('abc')), c = s.clone(); c.update(Buffer.from('def')); ok('sha1 clone continues independently', hex(s.digest()) === crypto.createHash('sha1').update('abc').digest('hex') && hex(c.digest()) === crypto.createHash('sha1').update('abcdef').digest('hex'));
  // 7z
  let py7 = true; try { execFileSync('python3.12', [path.join(here, 'make_fixtures.py'), tmp]); } catch { py7 = false; console.log('SKIP 7z tests: py7zr / python3.12 missing'); }
  if (py7) {
    const src = n => fs.readFileSync(path.join(tmp, 'src-' + n));
    const all = async (name, pw) => { const a = await openArchive(blob(path.join(tmp, name)), { password: pw }); const out = {}; for (const e of a.entries) if (!e.dir) out[e.name] = Buffer.from(await a.read(e.name)); return { a, out }; };
    for (const [name, pw, files] of [['lzma2.7z', null, ['a.txt', 'rnd.bin', 'w.txt']], ['lzma2-pw.7z', 'pässword 1', ['a.txt', 'rnd.bin', 'w.txt']], ['lzma2-hpw.7z', 'pässword 1', ['a.txt', 'rnd.bin', 'w.txt']], ['lzma-pw.7z', 'pw', ['a.txt', 'rnd.bin', 'w.txt']], ['copy-pw.7z', 'pw', ['a.txt', 'rnd.bin', 'w.txt']], ['bcj-pw.7z', 'pw', ['e.bin', 'a.txt']], ['deflate-pw.7z', 'pw', ['a.txt', 'rnd.bin', 'w.txt']], ['delta.7z', null, ['a.txt', 'rnd.bin', 'w.txt']]]) {
      const { out } = await all(name, pw); ok('7z ' + name + ' contents identical', files.every(f => out[f]?.equals(src(f))) && out['sub/in.txt']?.toString() === 'in a folder');
    }
    ok('7z wrong password -> wrong-password', await code(() => openArchive(blob(path.join(tmp, 'lzma2-pw.7z')), { password: 'x' })) === 'wrong-password');
    ok('7z encrypted header, wrong password -> wrong-password', await code(() => openArchive(blob(path.join(tmp, 'lzma2-hpw.7z')), { password: 'x' })) === 'wrong-password');
    ok('7z encrypted header, no password -> password-needed', await code(() => openArchive(blob(path.join(tmp, 'lzma2-hpw.7z')), {})) === 'password-needed');
    ok('7z data encrypted, no password: opens, flagged encrypted, reading asks for the password', await (async () => { const a = await openArchive(blob(path.join(tmp, 'lzma2-pw.7z')), {}); return a.encrypted && await code(() => a.read('a.txt')) === 'password-needed'; })());
    ok('7z BZip2 -> unsupported (polite)', await code(() => openArchive(blob(path.join(tmp, 'bzip2.7z')), {})) === 'unsupported');
    const bad = Buffer.from(fs.readFileSync(path.join(tmp, 'lzma2.7z'))); bad[bad.length - 12] ^= 255; ok('7z damaged header -> corrupt', await code(() => openArchive(new Blob([bad]), {})) === 'corrupt');
  }
  // RAR (real archives; CRC32 of every file is checked by the reader, so reading without error means identical bytes)
  const R = n => blob(path.join(here, 'fixtures', n)), readAll = async (n, pw) => { const a = await openArchive(R(n), { password: pw }); const o = {}; for (const e of a.entries) if (!e.dir) o[e.name] = Buffer.from(await a.read(e.name)); return o; };
  let o = await readAll('rar5-psw.rar', 'password'); ok('RAR5 AES (compressed + stored, tweaked checksum)', o['stest1.txt']?.length === 2048 && o['stest2.txt']?.length === 2048 && o['stest1.txt'].toString().startsWith('000\n001\n'));
  ok('RAR5 wrong password -> wrong-password (password check value)', await code(() => openArchive(R('rar5-psw.rar'), { password: 'nope' })) === 'wrong-password');
  ok('RAR5 no password: opens, flagged encrypted, reading asks for the password', await (async () => { const a = await openArchive(R('rar5-psw.rar'), {}); return a.encrypted && await code(() => a.read('stest1.txt')) === 'password-needed'; })());
  o = await readAll('rar5-hpsw.rar', 'password'); ok('RAR5 encrypted headers', o['stest1.txt']?.length === 2048);
  ok('RAR5 encrypted headers, wrong password', await code(() => openArchive(R('rar5-hpsw.rar'), { password: 'nope' })) === 'wrong-password');
  ok('RAR5 encrypted headers, no password -> password-needed', await code(() => openArchive(R('rar5-hpsw.rar'), {})) === 'password-needed');
  o = await readAll('rar5-solid-encrypted.rar', 'password'); ok('RAR5 solid + encrypted', Object.keys(o).length >= 3 && o['a.txt']?.toString() === 'This is from a.txt');
  o = await readAll('rar4-encrypted-filenames.rar', 'password'); ok('RAR4 AES-128 with encrypted names', o['a.txt']?.toString() === 'This is from a.txt' && o['d.txt']?.toString() === 'This is from d.txt');
  ok('RAR4 encrypted names, wrong password', await code(() => openArchive(R('rar4-encrypted-filenames.rar'), { password: 'nope' })) === 'wrong-password');
  o = await readAll('rar3-lowdist-reset.rar', null); ok('RAR3 LZ decoder (low-distance state reset)', o['lowdist-reset.bin']?.length === 64);
  o = await readAll('rar3-filter-e8e9-delta.rar', null); ok('RAR3 VM filters E8E9 + DELTA (recognised by program CRC; CRC32 of the exe verified)', o['bsdcat.exe']?.length === 204288);
  o = await readAll('rar3-ppmd-best.rar', null); ok('RAR3 PPMd text blocks (best method, 3 files, CRC32 verified)', o['LibarchiveAddingTest.html']?.length === 20111 && o['testdir/test.txt']?.length === 20);
  o = await readAll('rar3-ppmd-delta-filter.rar', null); ok('RAR3 PPMd block carrying a DELTA filter', o['f2500.bin']?.length === 10000);
  o = await readAll('rar3-ppmd-to-lz.rar', null); ok('RAR3 PPMd block followed by LZ blocks (241 MB of text, CRC32 verified)', o['ppmd_lzss_conversion_test.txt']?.length === 241647978);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
