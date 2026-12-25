// Paint: selection to path off the page (trace.mjs). In { n, width, height, data, tolerance }; out { n, progress } and
// { n, subs } (or { n, error }). The mask comes in as a copy.
import { traceMask } from './trace.mjs?v=47733ede';

self.addEventListener('message', ev => {
  const { n, width, height, data, tolerance } = ev.data || {};
  try {
    const subs = traceMask({ width, height, data }, { tolerance, onProgress: f => self.postMessage({ n, progress: f }) });
    self.postMessage({ n, subs });
  } catch (e) {
    self.postMessage({ n, error: 'The outline of this selection could not be traced.' });
  }
});
self.postMessage({ ready: true }); // paint-jobs.mjs: this worker loaded
