// Paint: runs the heavy layer operations (separate, select subject, colour range, align, stacks) off the page, so the
// page stays responsive and Cancel stops them at once. Messages: in { n, op, args }, out { n, progress } / { n, res } /
// { n, error, friendly }. Pictures come in as copies; results go back without copying.
import * as L from './layers/index.mjs?v=0d84e39a';
import { dispatch, plain } from './paint-ops.mjs?v=a41fbefc';

const buffersOf = (v, out = new Set()) => {
  if (!v || typeof v !== 'object') return out;
  if (ArrayBuffer.isView(v)) { out.add(v.buffer); return out; }
  for (const x of Array.isArray(v) ? v : Object.values(v)) buffersOf(x, out);
  return out;
};
self.addEventListener('message', ev => {
  const { n, op, args } = ev.data || {};
  let last = -1;
  try {
    const res = plain(dispatch(L, op, args, { onProgress: f => { if (f - last >= 0.01 || f >= 1) { last = f; self.postMessage({ n, progress: f }); } } }));
    self.postMessage({ n, res }, [...buffersOf(res)]);
  } catch (e) {
    self.postMessage({ n, error: e?.friendly ? e.message : 'This could not be done for this picture.', friendly: !!e?.friendly });
  }
});
self.postMessage({ ready: true }); // paint-jobs.mjs: this worker loaded, so a later failure is that job's, not the browser's
