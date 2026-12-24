// Unit test of hmp-storage-fetch.js with a fake fetch: retry, Retry-After, source fallback, LFS pointer, wrong size, 404, abort.
const assert = require('assert');
const S = require('./hmp-storage-fetch.js');
const RAW = S.RAW_BASE, JSD = S.JSDELIVR_BASE, MEDIA = S.MEDIA_BASE;
const ok = (body, h = {}) => new Response(body, { status: 200, headers: h });
const st = (s, h = {}) => new Response('x', { status: s, headers: h });
function script(map) { // url prefix -> array of responders (last one repeats)
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const key = Object.keys(map).find(k => url.startsWith(k));
    const q = map[key]; const n = calls.filter(c => c.startsWith(key)).length - 1;
    const r = q[Math.min(n, q.length - 1)];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r() : r;
  };
  return { f, calls };
}
const waits = [];
const sleep = async (ms, signal) => { if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError'); waits.push(ms); };
const run = async (name, fn) => { S.resetHealth(); waits.length = 0; await fn(); console.log('ok  ' + name); };
(async () => {
  await run('sources: raw + jsDelivr; big file raw only; LFS media only', () => {
    assert.deepStrictEqual(S.storageSources('a/b.wasm', { bytes: 1e6 }), [RAW + 'a/b.wasm', JSD + 'a/b.wasm']);
    assert.deepStrictEqual(S.storageSources('a/b.wasm'), [RAW + 'a/b.wasm', JSD + 'a/b.wasm']);
    assert.deepStrictEqual(S.storageSources('a/b.wasm', { bytes: 30e6 }), [RAW + 'a/b.wasm']);
    assert.deepStrictEqual(S.storageSources('onnx-community/m/resolve/main/onnx/e.onnx'), [MEDIA + 'onnx-community/m/resolve/main/onnx/e.onnx']);
    assert.strictEqual(S.storagePathOf(RAW + 'x/y'), 'x/y');
  });
  await run('429 then 200 on the same source', async () => {
    const { f, calls } = script({ [RAW]: [st(429), ok('hello')] });
    const r = await S.fetchStorage('a.txt', { fetch: f, sleep });
    assert.strictEqual(await r.text(), 'hello'); assert.strictEqual(calls.length, 2); assert(waits.length === 1);
  });
  await run('Retry-After honoured', async () => {
    const { f } = script({ [RAW]: [st(429, { 'retry-after': '3' }), ok('hi')] });
    await S.fetchStorage('a.txt', { fetch: f, sleep }); assert.deepStrictEqual(waits, [3000]);
  });
  await run('Retry-After beyond the cap -> next source at once', async () => {
    const { f, calls } = script({ [RAW]: [st(429, { 'retry-after': '120' })], [JSD]: [ok('cdn')] });
    const r = await S.fetchStorage('a.txt', { fetch: f, sleep });
    assert.strictEqual(await r.text(), 'cdn'); assert.strictEqual(calls.length, 2); assert.strictEqual(waits.length, 0);
  });
  await run('primary keeps failing (500 / network) -> jsDelivr, waits bounded by the cap', async () => {
    const { f, calls } = script({ [RAW]: [st(503), new TypeError('net'), st(500)], [JSD]: [ok('cdn')] });
    const r = await S.fetchStorage('a.txt', { fetch: f, sleep });
    assert.strictEqual(await r.text(), 'cdn');
    assert(calls.filter(c => c.startsWith(RAW)).length <= 4); assert(waits.reduce((a, b) => a + b, 0) <= S.RETRY_CAP_MS);
  });
  await run('a source that failed is tried last on the next call', async () => {
    const { f, calls } = script({ [RAW]: [st(429, { 'retry-after': '120' })], [JSD]: [ok('a'), ok('b')] });
    await S.fetchStorage('a.txt', { fetch: f, sleep }); calls.length = 0;
    await S.fetchStorage('b.txt', { fetch: f, sleep }); assert(calls[0].startsWith(JSD));
  });
  await run('LFS pointer from the first source -> next source', async () => {
    const ptr = 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 424942775\n';
    const { f, calls } = script({ [RAW]: [ok(ptr, { 'content-length': String(ptr.length) })], [JSD]: [ok('REAL'.repeat(100), { 'content-length': '400' })] });
    const r = await S.fetchStorage('big/model.bin', { fetch: f, sleep, bytes: 400 });
    assert.strictEqual((await r.text()).length, 400); assert.strictEqual(calls.length, 2);
  });
  await run('LFS path goes to media (pointer from nowhere else is needed)', async () => {
    const { f, calls } = script({ [MEDIA]: [ok('MODEL')] });
    const r = await S.fetchStorage('onnx-community/m/resolve/main/onnx/e.onnx', { fetch: f, sleep });
    assert.strictEqual(await r.text(), 'MODEL'); assert(calls[0].startsWith(MEDIA));
  });
  await run('wrong size -> next source', async () => {
    const { f, calls } = script({ [RAW]: [ok('short', { 'content-length': '5' })], [JSD]: [ok('x'.repeat(1000), { 'content-length': '1000' })] });
    const r = await S.fetchStorage('m/a.onnx', { fetch: f, sleep, bytes: 1000 });
    assert.strictEqual((await r.text()).length, 1000); assert.strictEqual(calls.length, 2);
  });
  await run('404 -> next source, never retried', async () => {
    const { f, calls } = script({ [RAW]: [st(404)], [JSD]: [st(404)] });
    const r = await S.fetchStorage('nope.txt', { fetch: f, sleep });
    assert.strictEqual(r.status, 404); assert.strictEqual(calls.length, 2); assert.strictEqual(waits.length, 0);
  });
  await run('all sources unreachable -> throws the network error', async () => {
    const { f } = script({ [RAW]: [new TypeError('net')], [JSD]: [new TypeError('net')] });
    await assert.rejects(S.fetchStorage('a.txt', { fetch: f, sleep }), TypeError);
  });
  await run('abort: before the call and during the backoff wait', async () => {
    const c1 = new AbortController(); c1.abort();
    const { f } = script({ [RAW]: [st(429)] });
    await assert.rejects(S.fetchStorage('a.txt', { fetch: f, sleep, signal: c1.signal }), { name: 'AbortError' });
    const c2 = new AbortController();
    const slow = (ms, signal) => new Promise((_, rej) => { signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))); setTimeout(() => c2.abort(), 5); });
    await assert.rejects(S.fetchStorage('a.txt', { fetch: script({ [RAW]: [st(429)] }).f, sleep: slow, signal: c2.signal }), { name: 'AbortError' });
    const c3 = new AbortController();
    const ab = async () => { c3.abort(); throw new DOMException('Aborted', 'AbortError'); };
    await assert.rejects(S.fetchStorage('a.txt', { fetch: ab, sleep, signal: c3.signal }), { name: 'AbortError' });
  });
  await run('sha256 check', async () => {
    const h = require('crypto').createHash('sha256').update('abc').digest('hex');
    const r = await S.fetchStorage('a.txt', { fetch: script({ [RAW]: [ok('abc')] }).f, sleep, sha256: h });
    assert.strictEqual(await r.text(), 'abc');
    const r2 = await S.fetchStorage('a.txt', { fetch: script({ [RAW]: [ok('zzz')], [JSD]: [ok('abc')] }).f, sleep, sha256: h });
    assert.strictEqual(await r2.text(), 'abc');
  });
  console.log('storage fetch: all passed');
})().catch(e => { console.error(e); process.exit(1); });
