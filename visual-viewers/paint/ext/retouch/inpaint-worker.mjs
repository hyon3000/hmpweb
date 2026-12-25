// Worker of the retouch features (paint-jobs.mjs protocol). Content-aware fill: gets { n, img, w, h, hole, exclude, adapt,
// seed, patch }, answers { n, progress } while it works and then { n, img } (or { n, error }). Patch tool: { n, op: 'clone',
// dst, src, region, w, h, soft } -> { n, img }.
import { inpaint } from './inpaint.mjs?v=0';
import { patchPixels } from './patch.mjs?v=0';

self.onmessage = e => {
  const m = e.data;
  if (!m || m.n === undefined) return;
  let last = -1;
  if (m.op === 'clone') {
    try { const out = patchPixels({ data: m.dst }, { data: m.src }, m.region, m.w, m.h, { soft: m.soft || 0 }).data; self.postMessage({ n: m.n, img: out }, [out.buffer]); }
    catch (err) { self.postMessage({ n: m.n, error: String(err?.message || err) }); }
    return;
  }
  try {
    const out = inpaint(m.img, m.w, m.h, m.hole, { exclude: m.exclude || null, adapt: !!m.adapt, seed: m.seed ?? 1212, patch: m.patch ?? 4,
      progress: v => { const k = Math.floor(v * 100); if (k !== last) { last = k; self.postMessage({ n: m.n, progress: v }); } } });
    self.postMessage({ n: m.n, img: out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ n: m.n, error: String(err?.message || err) });
  }
};
self.postMessage({ ready: true });
