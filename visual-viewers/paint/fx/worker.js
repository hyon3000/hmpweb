// Runs one Paint filter off the main thread. Messages: in { n, id, width, height, buffer, params, mask }, out { n, progress } / { n, width, height, buffer } / { n, error }.
// The page (paint-jobs.mjs) sends one job at a time and posts the next one when this one has answered; { ready: true } says it loaded.
import { get } from './index.mjs?v=de288e9c';

let port = typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined' ? self : null;
if (!port) { try { port = (await import('node:worker_threads')).parentPort; } catch (e) { port = null; } }
const reply = (m, t) => port.postMessage(m, t || []);
const onMsg = async ev => {
  const m = ev && ev.data !== undefined ? ev.data : ev;
  try {
    const f = await get(m.id);
    const img = { width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) };
    let last = -1;
    const out = f.apply(img, m.params, { mask: m.mask ? new Uint8Array(m.mask) : undefined, onProgress: p => { if (p - last > 0.02) { last = p; reply({ n: m.n, progress: p }); } } });
    reply({ n: m.n, width: out.width, height: out.height, buffer: out.data.buffer }, [out.data.buffer]);
  } catch (e) {
    reply({ n: m.n, error: e && e.name === 'AbortError' ? 'Cancelled' : 'This effect could not be applied to this picture.', aborted: !!(e && e.name === 'AbortError') });
  }
};
if (typeof self !== 'undefined' && port === self) self.addEventListener('message', onMsg);
else if (port) port.on('message', onMsg);
if (port) reply({ ready: true });
