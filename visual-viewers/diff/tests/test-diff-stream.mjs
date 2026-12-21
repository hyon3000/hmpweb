// node visual-viewers/diff/tests/test-diff-stream.mjs
// Streaming edge cases: UTF-8 cuts in huge newline-free pieces, and the worker-error fallback that re-reads from byte 0.
import assert from 'node:assert/strict';
import { utf8Cut } from '../diff-parse.mjs?v=221';
import { indexFile } from '../diff-index.mjs?v=221';
import { trimBatch } from '../diff-view.mjs?v=221';
let n = 0; const t = async (name, f) => { try { await f(); n++; console.log('ok', name); } catch (e) { console.log('FAIL', name, e.message); process.exitCode = 1; } };
const enc = new TextEncoder();
// A File-like object whose stream() yields the given chunk sizes.
const fakeFile = (u8, step) => ({ size: u8.length, stream() { let p = 0; return new ReadableStream({ pull(c) { if (p >= u8.length) { c.close(); return; } const e = Math.min(u8.length, p + step); c.enqueue(u8.slice(p, e)); p = e; } }); } });
const run = async (file, opts = {}) => { const out = []; await indexFile(file, { post: m => out.push(structuredClone(m)), ...opts }); return out; };

await t('utf8Cut', () => {
  const e = enc.encode('ab€😀');  // a b | e2 82 ac | f0 9f 98 80
  assert.equal(utf8Cut(e, 2), 2); assert.equal(utf8Cut(e, 3), 2); assert.equal(utf8Cut(e, 4), 2); assert.equal(utf8Cut(e, 5), 5);
  assert.equal(utf8Cut(e, 6), 5); assert.equal(utf8Cut(e, 8), 5); assert.equal(utf8Cut(e, 9), 9); assert.equal(utf8Cut(e), 9);
  assert.equal(utf8Cut(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80]), 5), 5); assert.equal(utf8Cut(new Uint8Array(0)), 0);
});

// A diff whose file names hold multi-byte characters, preceded by a > 4 MB newline-free preamble that ends inside "€".
const bigDiff = (pre) => {
  let s = ''; for (let i = 0; i < 300; i++) s += `diff --git a/d€ir/f${i}.txt b/d€ir/f${i}.txt\n--- a/d€ir/f${i}.txt\n+++ b/d€ir/f${i}.txt\n@@ -1,2 +1,2 @@\n ctx ü\n-old ${i} 😀\n+new ${i} 😀\n`;
  return enc.encode(pre + '\n' + s);
};
await t('huge newline-free piece split inside a UTF-8 char keeps the stream intact', async () => {
  const pre = 'x'.repeat(4194303) + '€€€';  // the 1 MB pieces put a cut inside a "€"
  const u8 = bigDiff(pre);
  const a = await run(fakeFile(u8, 1048576)), b = await run(fakeFile(u8, 65536 + 1));
  const done = x => x.find(m => m.type === 'done'); assert.equal(done(a).files, 300); assert.deepEqual(done(a), done(b));
  const names = x => x.filter(m => m.type === 'batch').flatMap(m => m.d.names);
  assert.ok(names(a).every(s => /^d€ir\/f\d+\.txt$/.test(s)), 'names decoded'); assert.deepEqual(names(a), names(b));
});

await t('worker-error fallback does not add records twice', async () => {
  let s = ''; for (let i = 0; i < 40000; i++) s += `diff --git a/f${i} b/f${i}\n--- a/f${i}\n+++ b/f${i}\n@@ -1 +1 @@\n-a\n+b\n`;
  const u8 = enc.encode(s), file = fakeFile(u8, 1 << 16);
  const once = await run(file), batches = once.filter(m => m.type === 'batch');
  assert.ok(batches.length >= 3, 'several batches');
  const add = (ix, d) => { for (const k in d.files) (ix.f[k] ||= []).push(...d.files[k]); for (const k in d.blocks) (ix.b[k] ||= []).push(...d.blocks[k]); ix.names.push(...d.names); ix.nf += d.files.off.length; ix.nb += d.blocks.off.length; };
  const ref = { f: {}, b: {}, names: [], nf: 0, nb: 0 }; for (const m of batches) add(ref, m.d);
  // worker delivered 2 batches then died; the main-thread pass starts again from byte 0 (with other piece sizes).
  const ix = { f: {}, b: {}, names: [], nf: 0, nb: 0 }; for (const m of batches.slice(0, 2)) if (trimBatch(ix, m.d)) add(ix, m.d);
  const again = (await run(fakeFile(u8, 1 << 20))).filter(m => m.type === 'batch'); for (const m of again) if (trimBatch(ix, m.d)) add(ix, m.d);
  assert.equal(ix.nf, ref.nf); assert.equal(ix.nb, ref.nb); assert.deepEqual(ix.f, ref.f); assert.deepEqual(ix.b, ref.b); assert.deepEqual(ix.names, ref.names);
});
console.log(n, 'passed');
