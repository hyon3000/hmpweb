// Camera raw worker: raw-ops.mjs off the page (protocol of paint-jobs.mjs: { n, ...message } in; { n, progress } and one
// { n, ...result } out). Pictures are transferred, not copied.
import { rawOp, makeState } from './raw-ops.mjs?v=3f3ae22c';

const state = makeState();
self.onmessage = async ev => {
  const m = ev.data || {}, n = m.n;
  try {
    const r = await rawOp(state, m, { onProgress: v => self.postMessage({ n, progress: v }) });
    self.postMessage({ n, ...r }, r?.data?.buffer instanceof ArrayBuffer ? [r.data.buffer] : []);
  } catch (e) {
    self.postMessage({ n, error: String(e?.message || e), unsupported: e?.unsupported || null });
  }
};
self.postMessage({ ready: true });
