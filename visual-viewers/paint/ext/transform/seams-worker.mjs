// Paint: content-aware scale off the page (protocol of paint-jobs.mjs). In: { n, op: 'plan' | 'apply' | 'preview', ... }
// (see runJob in seams.mjs). Out: { n, progress } now and then, then { n, ...result } (buffers handed over, not copied) or
// { n, error } with a plain sentence. The page runs the same seams.mjs code when no worker can start (cas-dialog.mjs).
import { runJob, runSync } from './seams.mjs?v=11788d44';

// One message; post(message, transfer) answers. Exported so tests can call it without a worker.
export function onJob(msg, post) {
  const { n, ...m } = msg || {};
  try {
    let last = -1;
    const { result, transfer } = runSync(runJob(m), f => { if (m.op !== 'preview' && (f - last >= 0.01 || f >= 1)) { last = f; post({ n, progress: f }); } });
    post({ n, ...result }, transfer);
  } catch (e) {
    post({ n, error: e?.friendly ? e.message : e instanceof RangeError ? 'There is not enough memory for content-aware scale of a picture this big. Try a smaller picture.' : 'Content-aware scale could not finish this picture. Try a smaller change or a smaller picture.' });
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.addEventListener('message', ev => onJob(ev.data, (m, transfer) => self.postMessage(m, transfer || [])));
  self.postMessage({ ready: true }); // paint-jobs.mjs: this worker loaded, so a later failure is that job's, not the browser's
}
