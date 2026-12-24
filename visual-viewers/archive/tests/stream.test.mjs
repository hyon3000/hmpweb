// Node tests for the streaming decoders (members / solid runs over MAX_UNPACKED). Run: node visual-viewers/archive/tests/stream.test.mjs
// The limit is lowered for the tests, so small fixtures take the streaming path: the output must equal the whole-buffer path byte for byte.
// 7z: py7zr fixtures (python3.12, skipped without it). RAR 5: tests/rar5-mini-encoder.mjs (a test-only writer, big solid runs with filters). RAR 3: the real fixtures.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { openArchive, ArchiveError, MAX_UNPACKED, setMaxUnpackedForTests, rarWindowTune, rarPlanWindow } from '../open.mjs';
import { lzma2Stream } from '../lzma.mjs';
import { makeRar5 } from './rar5-mini-encoder.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-strm-'));
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n, i); if (!c) fails++; };
const md5 = b => crypto.createHash('md5').update(b).digest('hex'), code = async f => { try { await f(); return 'none'; } catch (e) { return e.code || String(e); } };
// a fake temp scope: files kept as Blobs; `sinks` counts the files asked for
const scope = (refuse = false) => ({ sinks: 0, async sink() { if (refuse) return null; this.sinks++; const parts = []; return { write: c => { parts.push(c.slice()); }, finish: async t => new Blob(parts, { type: t }), abort: async () => { } }; } });
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: () => { }, estimate: async () => ({ quota: 1e12, usage: 0 }) } }, configurable: true });
const bytesOf = async (a, n) => Buffer.from(await (await a.blob(n)).arrayBuffer());
const limit = n => setMaxUnpackedForTests(n);
try {
  ok('MAX_UNPACKED is 512 MiB', MAX_UNPACKED === 512 * 1024 * 1024);
  // ---- 7z ----
  let py = true; try { execFileSync('python3.12', [path.join(here, 'make_stream_fixtures.py'), tmp]); } catch { py = false; console.log('SKIP 7z streaming tests: py7zr / python3.12 missing'); }
  if (py) {
    limit(2 << 20);
    for (const [n, pw] of [['s-lzma2.7z'], ['s-lzma.7z'], ['s-bcj-delta.7z'], ['s-aes.7z', 'pw1']]) {
      const t = scope(), a = await openArchive(new Blob([fs.readFileSync(path.join(tmp, n))]), { password: pw, temp: t }); let same = true;
      for (const e of a.entries) if (!(await bytesOf(a, e.name)).equals(fs.readFileSync(path.join(tmp, 'src-' + e.name)))) same = false;
      ok('7z ' + n + ': streamed members identical (1 MiB window)', same && a.bigRun('b.txt') && t.sinks >= 3, 'files on disk: ' + t.sinks);
    }
    ok('7z wrong password on a big folder -> wrong-password', await code(() => openArchive(new Blob([fs.readFileSync(path.join(tmp, 's-aes.7z'))]), { password: 'nope', temp: scope() })) === 'wrong-password');
    ok('7z big folder, no temp scope -> too-big (old limit)', await code(() => openArchive(new Blob([fs.readFileSync(path.join(tmp, 's-lzma2.7z'))]), {})) === 'too-big');
    { const a = await openArchive(new Blob([fs.readFileSync(path.join(tmp, 's-lzma2.7z'))]), { temp: scope(true) }); ok('7z big folder, no disk -> no-disk', await code(() => a.blob('a.bin')) === 'no-disk'); }
    { const a = await openArchive(new Blob([fs.readFileSync(path.join(tmp, 's-lzma2.7z'))]), { temp: scope() }); ok('7z read() of a member over the limit -> too-big', await code(() => a.read('b.txt')) === 'too-big'); }
    { limit(512 << 20); const a = await openArchive(new Blob([fs.readFileSync(path.join(tmp, 's-lzma2.7z'))]), {}); let same = true; for (const e of a.entries) if (!Buffer.from(await a.read(e.name)).equals(fs.readFileSync(path.join(tmp, 'src-' + e.name)))) same = false; ok('7z small path (limit 512 MiB) still reads in memory', same && !a.bigRun('b.txt')); limit(2 << 20); }
    { limit(1 << 20); const a = await openArchive(new Blob([fs.readFileSync(path.join(tmp, 's-deflate.7z'))]), { temp: scope() }); ok('7z Deflate in a big folder -> unsupported (polite)', await code(() => a.blob('a.bin')) === 'unsupported'); }
  }
  // ---- LZMA2 window size ----
  { const it = lzma2Stream((async function* () { })(), 38, 3e9)[Symbol.asyncIterator](); ok('LZMA2 dictionary of 2 GiB on a 3 GB stream -> window-too-big', await code(() => it.next()) === 'window-too-big'); }
  ok('RAR window of 4 GiB on a 5 GB run -> window-too-big', (() => { try { rarPlanWindow(4 * 2 ** 30, 5 * 2 ** 30); return false; } catch (e) { return e.code === 'window-too-big'; } })());
  // ---- RAR 5 (test-only writer) ----
  { limit(512 << 20);
    const files = [{ size: 6e6, seed: 1, filters: [{ at: 1000, len: 90000, type: 0, ch: 2 }, { at: 3e6, len: 100000, type: 1, ch: 0 }] }, { size: 9e6, seed: 2, filters: [{ at: 5000, len: 70000, type: 2, ch: 0 }, { at: 8e6, len: 50000, type: 0, ch: 3 }] }, { size: 1e6, seed: 3 }];
    const { archive, raw } = makeRar5(files), blobOf = () => new Blob([archive]);
    let a = await openArchive(blobOf(), {}); const ref = {}; for (const e of a.entries) ref[e.name] = md5(Buffer.from(await a.read(e.name)));
    ok('RAR5 writer: the last file (no filter) is the writer\'s own output', ref['f2.bin'] === md5(Buffer.from(raw.subarray(15e6))));
    limit(1 << 20); rarWindowTune.slack = 300000; const t = scope(); a = await openArchive(blobOf(), { temp: t }); let same = true;
    for (const e of a.entries) if (md5(await bytesOf(a, e.name)) !== ref[e.name]) same = false;
    ok('RAR5 solid run of 16 MB with 4 filters, 1 MiB window: identical to the whole-buffer decode', same && a.bigRun('f0.bin') && t.sinks === 2, 'files on disk (the 1 MB member stays in memory): ' + t.sinks);
    rarWindowTune.slack = 16 << 20;
    ok('RAR5 big run, no temp scope -> too-big on read (old limit)', await code(async () => (await openArchive(blobOf(), {})).read('f0.bin')) === 'too-big');
    { const a2 = await openArchive(blobOf(), { temp: scope(true) }); ok('RAR5 big run, no disk -> no-disk', await code(() => a2.blob('f0.bin')) === 'no-disk'); }
    { const bad = Buffer.from(archive); bad[bad.length - 5000] ^= 0x55; const a3 = await openArchive(new Blob([bad]), { temp: scope() }); ok('RAR5 damaged data in a streamed run -> corrupt, not a hang', ['corrupt'].includes(await code(async () => { for (const e of a3.entries) await a3.blob(e.name); }))); }
  }
  // ---- RAR 3 (real fixtures; the last one is 241 MB unpacked from 176 KB, PPMd and LZ blocks) ----
  { const F = path.join(here, 'fixtures');
    for (const [n, pw] of [['rar3-filter-e8e9-delta.rar'], ['rar3-lowdist-reset.rar'], ['rar3-ppmd-best.rar'], ['rar3-ppmd-delta-filter.rar'], ['rar3-ppmd-to-lz.rar'], ['rar4-encrypted-filenames.rar', 'password'], ['rar5-hpsw.rar', 'password'], ['rar5-psw.rar', 'password'], ['rar5-solid-encrypted.rar', 'password']]) {
      limit(512 << 20); const data = fs.readFileSync(path.join(F, n)); let a = await openArchive(new Blob([data]), { password: pw }); const ref = {}; for (const e of a.entries) if (!e.dir) ref[e.name] = md5(Buffer.from(await a.read(e.name)));
      limit(1); rarWindowTune.slack = 100000; rarWindowTune.maxDict = 1 << 20; a = await openArchive(new Blob([data]), { password: pw, temp: scope() }); let same = true;
      for (const e of a.entries) if (!e.dir && e.size > 0 && md5(await bytesOf(a, e.name)) !== ref[e.name]) same = false;
      rarWindowTune.slack = 16 << 20; rarWindowTune.maxDict = Infinity; ok('RAR ' + n + ': streamed members identical', same);
    }
    limit(1); const a = await openArchive(new Blob([fs.readFileSync(path.join(F, 'rar5-psw.rar'))]), { password: 'wrong', temp: scope() }).catch(e => e); ok('RAR5 wrong password with a big member -> wrong-password', (a.code || '') === 'wrong-password' || await code(async () => { for (const e of a.entries) await a.blob(e.name); }) === 'wrong-password');
  }
} finally { limit(512 << 20); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
