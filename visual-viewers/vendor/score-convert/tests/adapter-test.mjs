// Adapter checks for start-up failure and AbortSignal, run in node: `node tests/adapter-test.mjs`.
// Uses the real ../hmp-score-convert.mjs and the real gpl/worker.js. Node has no Worker, so a stand-in starts gpl/worker.js in a
// worker_thread ('real'), or fails the way a blocked module worker does ('blocked': 'error' before any message; 'throw': the
// constructor throws). Browser checks for the same cases: tests/adapter-browser.py.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker as NodeWorker } from 'node:worker_threads';
import { convertLines } from '../gpl/convert.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rd = n => new Uint8Array(fs.readFileSync(path.join(dir, n)));
const enc = s => new TextEncoder().encode(s);
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async it => { const a = []; for await (const l of it) a.push(l); return a; };
const HANG = { hang: true };
// Resolves to {v} or {e}, or to HANG when the promise has not settled in `ms` (the old adapter hung here).
const within = (p, ms) => {
  let t;
  const timeout = new Promise(r => { t = setTimeout(() => r(HANG), ms); });
  return Promise.race([p.then(v => ({ v }), e => ({ e })), timeout]).finally(() => clearTimeout(t));
};

// A bigger input: one staff of whole-note bars. Each bar is one output line, so the worker sends several 256-line batches.
const bigNwc = bars => '!NoteWorthyComposer(2.75)\n|AddStaff|Name:"A"|Group:"Standard"\n|Clef|Type:Treble\n|Key|Signature:F#|Tonic:G\n|TimeSig|Signature:4/4\n' + '|Note|Dur:Whole|Pos:0\n|Bar|\n'.repeat(bars);

const BOOT = `
const { parentPort, workerData } = require('node:worker_threads');
globalThis.self = globalThis;
globalThis.postMessage = (m, t) => parentPort.postMessage(m, t || []);
parentPort.on('message', d => globalThis.onmessage?.({ data: d }));
import(workerData.url);
`;
class ShimWorker {
  static made = []; static mode = 'real';
  constructor(url) {
    ShimWorker.made.push(this);
    this.terminated = false; this.onmessage = null; this.onerror = null; this.w = null;
    if (ShimWorker.mode === 'throw') throw new TypeError('module workers are blocked');
    if (ShimWorker.mode === 'blocked') { setTimeout(() => this.onerror?.({ message: 'blocked' }), 5); return; }
    this.w = new NodeWorker(BOOT, { eval: true, workerData: { url } });
    this.w.on('message', m => { if (!this.terminated) this.emit('message', { data: m }); });
    this.w.on('error', e => { if (!this.terminated) { this.onerror?.({ message: String(e?.message || e) }); } });
  }
  emit(type, ev) { if (type === 'message') this.onmessage?.(ev); for (const f of [...(this.l?.[type] || [])]) f(ev); }
  addEventListener(type, f) { (this.l ||= {})[type] = [...(this.l[type] || []), f]; }
  removeEventListener(type, f) { if (this.l?.[type]) this.l[type] = this.l[type].filter(x => x !== f); }
  postMessage(m, transfer) { if (this.w && !this.terminated) this.w.postMessage(m, transfer || []); }
  terminate() { if (!this.terminated) { this.terminated = true; this.w?.terminate(); } }
}
globalThis.Worker = ShimWorker;
globalThis.fetch = async u => ({ ok: fs.existsSync(fileURLToPath(String(u))) });   // the adapter's HEAD check for gpl/worker.js

const mod = await import('../hmp-score-convert.mjs');
const START_FAILED = 'The score converter could not start in this browser';
const last = () => ShimWorker.made[ShimWorker.made.length - 1];
const bytes = rd('melody.nwctxt');
const direct = await all(convertLines(bytes, 'nwctxt'));

// 1. the normal path through the stand-in gives the same lines as running the converter directly
const via = await all(mod.convert(bytes, 'nwctxt'));
ok(via.length === 6 && JSON.stringify(via) === JSON.stringify(direct), 'convert through the worker equals the direct run');
ok(JSON.stringify(await all(mod.convert(new Blob([bytes]), 'nwctxt'))) === JSON.stringify(direct), 'Blob input through the worker');
ok(JSON.stringify(await all(mod.convert(new Blob([bytes]).stream(), 'nwctxt'))) === JSON.stringify(direct), 'stream input through the worker');
let e8 = null; try { await all(mod.convert(enc('garbage'), 'nwctxt')); } catch (e) { e8 = e; }
ok(e8 instanceof mod.ScoreConvertError && /could not be read/.test(e8.message), 'converter error still reaches the caller as ScoreConvertError');

// 2. a module worker that cannot start (blocked / 404): friendly error, not a hang, and the worker is released
ShimWorker.mode = 'blocked';
let r = await within(all(mod.convert(bytes, 'nwctxt')), 3000);
ok(r !== HANG, 'blocked module worker must not hang convert()');
ok(r.e instanceof mod.ScoreConvertError && r.e.name === 'ScoreConvertError' && r.e.message === START_FAILED, 'blocked module worker gives the friendly start-up error: ' + (r.e && r.e.message));
ok(last().terminated === true, 'blocked start-up releases the worker');

// 3. the Worker constructor throws: same friendly error
ShimWorker.mode = 'throw';
r = await within(all(mod.convert(bytes, 'nwctxt')), 3000);
ok(r.e instanceof mod.ScoreConvertError && r.e.message === START_FAILED, 'constructor failure gives the friendly start-up error');
ShimWorker.mode = 'real';

// 4. signal already aborted: no worker is created and nothing is yielded
const n4 = ShimWorker.made.length;
const a4 = new AbortController(); a4.abort();
r = await within(all(mod.convert(bytes, 'nwctxt', { signal: a4.signal })), 3000);
ok(r.v && r.v.length === 0 && ShimWorker.made.length === n4, 'pre-aborted signal: no lines and no worker');

// 5. abort during start-up (before 'ready'): ends quietly and terminates the worker
const a5 = new AbortController();
const p5 = within(all(mod.convert(bytes, 'nwctxt', { signal: a5.signal })), 3000);
a5.abort();
r = await p5;
ok(r.v && r.v.length === 0 && last().terminated === true, 'abort during start-up ends the iterator quietly and terminates the worker');

// 6. abort in the middle of a conversion: the loop stops after the line in hand, no error, worker terminated
const big = enc(bigNwc(1500));
const full = await all(mod.convert(big, 'nwctxt'));
ok(full.length > 300, 'big input spans several batches (' + full.length + ' lines)');
const a6 = new AbortController(); const got6 = []; let err6 = null;
r = await within((async () => {
  try { for await (const l of mod.convert(big, 'nwctxt', { signal: a6.signal })) { got6.push(l); if (got6.length === 1) a6.abort(); } }
  catch (e) { err6 = e; }
})(), 5000);
ok(!r.hang && !err6 && got6.length === 1 && last().terminated === true, `abort mid-conversion stops after one line (got ${got6.length}, error ${err6 && err6.message})`);

// 7. a signal that is never aborted changes nothing
const s7 = await all(mod.convert(bytes, 'nwctxt', { signal: new AbortController().signal }));
ok(JSON.stringify(s7) === JSON.stringify(direct), 'unaborted signal gives the normal result');

for (const w of ShimWorker.made) w.terminate();
console.log(`adapter-test: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
