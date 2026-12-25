// Paint's AVIF and HEIC worker (a module worker, one job at a time, the protocol of paint-jobs.mjs):
//   { n, op: 'decode', bytes }                         -> { n, result: { img } or { hdr }, with notes }   (see avif-codec.mjs)
//   { n, op: 'encode', rgba, width, height, options }  -> { n, file: Uint8Array }
// with { n, progress } on the way, or { n, error, why } when it fails (why: the error's friendly / reason / container / codec).
// Cancel ends the worker; the queue starts a new one for the next job.
import { decodeForPaint, encodeAvif } from './avif-codec.mjs?v=b79c92bc';

const why = e => ({ friendly: !!e?.friendly, reason: e?.reason || '', container: !!e?.container, codec: e?.codec || '', detail: String(e?.detail || '') });
self.addEventListener('message', async ev => {
  const m = ev.data || {}, n = m.n, progress = v => self.postMessage({ n, progress: v });
  try {
    if (m.op === 'decode') {
      const result = await decodeForPaint(m.bytes, { progress });
      self.postMessage({ n, result }, [(result.img || result.hdr).data.buffer]);
    } else if (m.op === 'encode') {
      const file = await encodeAvif(m.rgba, m.width, m.height, m.options || {}, { progress });
      self.postMessage({ n, file }, [file.buffer]);
    } else self.postMessage({ n, error: 'unknown job', why: why(null) });
  } catch (e) {
    self.postMessage({ n, error: String(e?.message || e), why: why(e) });
  }
});
self.postMessage({ ready: true });
