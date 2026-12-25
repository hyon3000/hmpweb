// Paint: renders Warp, Cage and Puppet warp results at full size off the page (protocol of paint-jobs.mjs).
// In: { n, piece, px, py, mesh, out, base, quality }. Out: { n, progress } ..., then { n, img } or { n, error }.
import { renderJob } from './mesh.mjs?v=25150d24';

self.addEventListener('message', ev => {
  const { n, ...msg } = ev.data || {};
  let last = -1;
  try {
    const img = renderJob(msg, { onProgress: f => { if (f - last >= 0.02 || f >= 1) { last = f; self.postMessage({ n, progress: f }); } } });
    self.postMessage({ n, img }, [img.data.buffer]);
  } catch (e) {
    self.postMessage({ n, error: 'The picture could not be changed this way.' });
  }
});
self.postMessage({ ready: true });
