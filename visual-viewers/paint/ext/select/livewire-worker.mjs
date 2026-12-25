// Paint: the edge map of the Magnetic lasso off the page (livewire.mjs). In { n, width, height, data, contrast }; out
// { n, progress } and { n, width, height, scale, cost, dir } (or { n, error }). The picture comes in as a copy.
import { edgeCost } from './livewire.mjs?v=d1f33fa4';

self.addEventListener('message', ev => {
  const { n, width, height, data, contrast } = ev.data || {};
  try {
    const m = edgeCost({ width, height, data }, { contrast, onProgress: f => self.postMessage({ n, progress: f }) });
    self.postMessage({ n, ...m }, [m.cost.buffer, m.dir.buffer]);
  } catch (e) {
    self.postMessage({ n, error: 'The edges of this picture could not be found.' });
  }
});
self.postMessage({ ready: true }); // paint-jobs.mjs: this worker loaded
