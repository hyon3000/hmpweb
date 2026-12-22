// node engine-stop.test.mjs : dispose() while the model download / start is pending must reject start() (the UI would wait forever otherwise).
class FakeWorker { constructor() { this.terminated = false; } postMessage() {} terminate() { this.terminated = true; } }
globalThis.Worker = FakeWorker;
const { createOcrEngine } = await import('../ocr-engine.mjs');
const e = createOcrEngine();
const p = e.start();
let outcome = 'pending'; p.then(() => { outcome = 'resolved'; }, (err) => { outcome = 'rejected:' + err.message; });
setTimeout(() => e.dispose(), 10);
await new Promise((r) => setTimeout(r, 60));
if (!outcome.startsWith('rejected')) { console.log('FAIL start() is ' + outcome); process.exit(1); }
console.log('PASS dispose rejects a pending start():', outcome);
