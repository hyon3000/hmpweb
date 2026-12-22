// Worker entry for svg-paged.mjs: indexes a large SVG off the main thread and returns typed arrays.
// While indexing it posts progress and a small density overview (so the viewer can paint at once).
import { indexSvgFile, transferList } from './svg-paged.mjs?v=f6a65419';

self.onmessage = async (ev) => {
  try {
    const ix = await indexSvgFile(ev.data.file, {
      alive: () => true,
      progress: (p) => self.postMessage({ type: 'progress', p }),
      snapshot: (s) => self.postMessage({ type: 'snap', s }, [s.dens.buffer]),
    });
    self.postMessage({ type: 'done', ix }, transferList(ix));
  } catch (e) {
    self.postMessage({ type: 'error', message: String((e && e.message) || e) });
  }
};
