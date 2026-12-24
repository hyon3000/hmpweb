// Unit test of hmpStorage.fetchStorageSync (used by the TeX worker) inside a node worker_thread with a fake XMLHttpRequest.
const { Worker, isMainThread, parentPort } = require('worker_threads');
if (isMainThread) {
  const w = new Worker(__filename);
  w.on('message', m => { if (m.log) console.log(m.log); });
  w.on('error', e => { console.error(e); process.exit(1); });
  w.on('exit', c => process.exit(c));
} else {
  const assert = require('assert');
  const S = require('./hmp-storage-fetch.js');
  const RAW = S.RAW_BASE, JSD = S.JSDELIVR_BASE;
  let script = {}, calls = [];
  const enc = s => new TextEncoder().encode(s).buffer;
  global.XMLHttpRequest = class {
    open(m, url) { this.url = url; }
    send() {
      calls.push(this.url);
      const key = Object.keys(script).find(k => this.url.startsWith(k));
      const q = script[key], n = calls.filter(c => c.startsWith(key)).length - 1, r = q[Math.min(n, q.length - 1)];
      if (r === 'net') throw new Error('network');
      this.status = r.status; this.response = r.body == null ? null : enc(r.body); this.responseText = r.body || '';
    }
  };
  const realWait = Atomics.wait; let waited = 0;
  Atomics.wait = (a, i, v, ms) => { waited += ms; return realWait(a, i, v, 1); };
  const run = (name, sc, fn) => { S.resetHealth(); script = sc; calls = []; waited = 0; fn(); parentPort.postMessage({ log: 'ok  ' + name }); };
  run('429 then 200 (waits once)', { [RAW]: [{ status: 429 }, { status: 200, body: 'tex' }] }, () => {
    const r = S.fetchStorageSync('a/b.tfm'); assert.strictEqual(r.status, 200); assert.strictEqual(new TextDecoder().decode(r.response), 'tex');
    assert.strictEqual(calls.length, 2); assert.strictEqual(waited, 500);
  });
  run('primary down -> jsDelivr', { [RAW]: [{ status: 503 }], [JSD]: [{ status: 200, body: 'cdn' }] }, () => {
    const r = S.fetchStorageSync('a/b.tfm'); assert.strictEqual(r.status, 200); assert(r.url.startsWith(JSD));
    assert.strictEqual(calls.filter(c => c.startsWith(RAW)).length, 2);
  });
  run('network error treated as down', { [RAW]: ['net'], [JSD]: [{ status: 200, body: 'cdn' }] }, () => {
    assert.strictEqual(S.fetchStorageSync('a/b.tfm').status, 200);
  });
  run('LFS pointer -> next source', { [RAW]: [{ status: 200, body: 'version https://git-lfs.github.com/spec/v1\noid sha256:x\nsize 99999\n' }], [JSD]: [{ status: 200, body: 'REAL' }] }, () => {
    const r = S.fetchStorageSync('a/b.tfm', { bytes: 99999 }); assert(r.url.startsWith(JSD)); assert.strictEqual(calls.length, 2);
  });
  run('404 not retried, next source tried once', { [RAW]: [{ status: 404 }], [JSD]: [{ status: 404 }] }, () => {
    const r = S.fetchStorageSync('a/b.tfm'); assert.strictEqual(r.status, 404); assert.strictEqual(calls.length, 2); assert.strictEqual(waited, 0);
  });
  run('gives up after 2 tries per source', { [RAW]: [{ status: 429 }], [JSD]: [{ status: 500 }] }, () => {
    const r = S.fetchStorageSync('a/b.tfm'); assert.strictEqual(r.status, 500);
    assert.strictEqual(calls.filter(c => c.startsWith(RAW)).length, 2); assert.strictEqual(calls.filter(c => c.startsWith(JSD)).length, 2);
  });
  parentPort.postMessage({ log: 'storage fetch sync: all passed' });
}
