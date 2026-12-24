// Paint: one worker that runs jobs one after another; the other jobs wait here, in order, with their pixels already copied.
// Cancelling a waiting job only takes it out of the queue. Cancelling the running job stops that worker (a job cannot be
// interrupted in the middle) and the next job starts in a new worker, so cancelling one job never ends the others.
// Used by the filter library (fx/index.mjs), the layer operations (paint-layers.mjs) and extension jobs (ext/index.mjs).
//
// Worker side of the protocol: it gets { n, ...message } and answers { n, progress } (0..1, any number of times), then
// exactly one { n, ...result } (a result may carry { error } instead; the caller reads it). It should post { ready: true }
// once it has loaded: a worker that fails before that cannot run here at all, and later jobs go straight to the fallback.
// No dependencies on the page: works with browser Workers and with a small adapter around node:worker_threads (tests).
export const abortError = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
export const fallbackError = cause => Object.assign(new Error('The job could not run in a worker.'), { fallback: true, cause });

export class WorkerQueue {
  // make(): a new worker, or null when none can start here
  constructor(make) { this.make = make; this.w = null; this.current = null; this.queue = []; this.seq = 0; this.broken = false; this.ready = false; }
  get busy() { return !!this.current || this.queue.length > 0; }
  // Resolves with the worker's last message for this job ({ n, ...result }); rejects with an AbortError when cancelled, or
  // with an error carrying fallback: true when no worker could do it (the caller then does the work on the page).
  run(message, { transfer = [], onProgress = null, signal = null } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      if (this.broken) return reject(fallbackError());
      const job = { n: ++this.seq, message, transfer, onProgress, resolve, reject };
      let settled = false;
      job.settle = (fn, v) => { if (settled) return; settled = true; signal?.removeEventListener('abort', job.onAbort); fn(v); };
      job.onAbort = () => this.cancel(job);
      signal?.addEventListener('abort', job.onAbort);
      this.queue.push(job);
      this.pump();
    });
  }
  cancel(job) {
    if (this.current === job) { this.current = null; this.drop(); job.settle(job.reject, abortError()); this.pump(); return; }
    const k = this.queue.indexOf(job);
    if (k >= 0) this.queue.splice(k, 1);
    job.settle(job.reject, abortError());
  }
  pump() {
    if (this.current || !this.queue.length) return;
    if (!this.w && !this.broken) this.start();
    if (!this.w) { for (const j of this.queue.splice(0)) j.settle(j.reject, fallbackError()); return; }
    const job = this.current = this.queue.shift(), { message, transfer } = job;
    job.message = job.transfer = null; // the worker owns the copies from here on
    try { this.w.postMessage({ ...message, n: job.n }, transfer); }
    catch (e) { this.current = null; job.settle(job.reject, fallbackError(e)); this.pump(); }
  }
  start() {
    let w = null;
    try { w = this.make(); } catch (e) { w = null; }
    if (!w) { this.broken = true; return; }
    this.ready = false;
    this.onMsg = ev => this.message(w, ev);
    this.onErr = ev => this.failed(w, ev);
    w.addEventListener('message', this.onMsg); w.addEventListener('error', this.onErr);
    this.w = w;
  }
  drop() {
    const w = this.w; this.w = null;
    if (!w) return;
    w.removeEventListener('message', this.onMsg); w.removeEventListener('error', this.onErr);
    try { w.terminate(); } catch (e) { /* already gone */ }
  }
  message(w, ev) {
    if (w !== this.w) return;
    const m = (ev && ev.data) || {}, job = this.current;
    this.ready = true;
    if (!job || m.n !== job.n) return;
    if (m.progress !== undefined) { try { job.onProgress?.(m.progress); } catch (e) { /* a progress bar must not stop the job */ } return; }
    this.current = null;
    job.settle(job.resolve, m);
    this.pump();
  }
  failed(w, ev) {
    if (w !== this.w) return;
    ev?.preventDefault?.(); // handled here: not an error for the page
    const job = this.current, never = !this.ready;
    this.current = null; this.drop();
    if (never) this.broken = true; // this browser cannot run the worker: the page does the work from now on
    if (job) job.settle(job.reject, fallbackError(ev?.error || ev));
    if (this.broken) for (const j of this.queue.splice(0)) j.settle(j.reject, fallbackError());
    else this.pump();
  }
  // Stops everything (tests, or a host that swaps the worker); running and waiting jobs get the fallback error.
  reset(make) {
    if (make !== undefined) this.make = make;
    const jobs = [this.current, ...this.queue.splice(0)].filter(Boolean);
    this.current = null; this.drop(); this.broken = false;
    for (const j of jobs) j.settle(j.reject, fallbackError());
  }
}
