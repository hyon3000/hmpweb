// Worker for content-aware fill (paint-jobs.mjs protocol): gets { n, img, w, h, hole, exclude, adapt, seed, patch },
// answers { n, progress } while it works and then { n, img } (or { n, error }).
import { inpaint } from './inpaint.mjs?v=0';

self.onmessage = e => {
  const m = e.data;
  if (!m || m.n === undefined) return;
  let last = -1;
  try {
    const out = inpaint(m.img, m.w, m.h, m.hole, { exclude: m.exclude || null, adapt: !!m.adapt, seed: m.seed ?? 1212, patch: m.patch ?? 4,
      progress: v => { const k = Math.floor(v * 100); if (k !== last) { last = k; self.postMessage({ n: m.n, progress: v }); } } });
    self.postMessage({ n: m.n, img: out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ n: m.n, error: String(err?.message || err) });
  }
};
self.postMessage({ ready: true });
