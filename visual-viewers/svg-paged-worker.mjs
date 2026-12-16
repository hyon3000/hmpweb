// Worker entry for svg-paged.mjs: indexes a large SVG off the main thread and returns typed arrays.
import { indexSvgFile, transferList } from './svg-paged.mjs';

self.onmessage = async (ev) => {
  try {
    const ix = await indexSvgFile(ev.data.file, {
      alive: () => true,
      progress: (p) => self.postMessage({ type: 'progress', p }),
    });
    self.postMessage({ type: 'done', ix }, transferList(ix));
  } catch (e) {
    self.postMessage({ type: 'error', message: String((e && e.message) || e) });
  }
};
