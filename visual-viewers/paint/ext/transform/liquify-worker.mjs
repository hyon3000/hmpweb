// Paint: Liquify's full-size picture, made off the page when OK is pressed (paint.runInWorker, paint-jobs.mjs protocol).
// In: { n, src: { width, height, data } (the layer with a clear border of pad pixels), pad, w, h, field: { s, gw, gh, d } }.
// Out: { n, progress } now and then, then { n, img: { width, height, data } } (the buffer is handed over, not copied), or
// { n, error } with a plain sentence. The page fallback runs the same engine (liquify-field.mjs renderFullAsync).
import { renderFull } from './liquify-field.mjs?v=5bc15cc2';

// One job; post(message, transfer) answers. Exported so tests can call it without a worker.
export function onJob(msg, post) {
  const { n, src, pad = 0, w, h, field } = msg || {};
  try {
    if (!src?.data || !(w > 0) || !(h > 0) || !field?.d) throw new Error('bad message');
    let last = -1;
    const img = renderFull(src, pad, w, h, field, { onProgress: f => { if (f - last >= 0.02 || f >= 1) { last = f; post({ n, progress: f }); } } });
    post({ n, img }, [img.data.buffer]);
  } catch (e) {
    post({ n, error: e?.friendly ? e.message : 'Liquify could not finish this picture. Try a smaller brush change or a smaller picture.' });
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.addEventListener('message', ev => onJob(ev.data, (m, transfer) => self.postMessage(m, transfer || [])));
  self.postMessage({ ready: true }); // paint-jobs.mjs: this worker loaded, so a later failure is that job's, not the browser's
}
