// Worker of the retouch features (paint-jobs.mjs protocol). Content-aware fill: gets { n, img, w, h, hole, exclude, adapt,
// seed, patch }, answers { n, progress } while it works and then { n, img } (or { n, error, detail }: a plain sentence for
// the person, the technical message for the console). Patch tool: { n, op: 'clone', dst, src, region, w, h, soft } -> { n, img }.
import { inpaint } from './inpaint.mjs?v=4da1b06c';
import { patchPixels } from './patch.mjs?v=ce362d5a';

const memory = err => err instanceof RangeError || /memory|allocation/i.test(String(err?.message || ''));
const failed = (n, err, [noMemory, other]) => self.postMessage({ n, error: memory(err) ? noMemory : other, detail: String(err?.message || err) });
const PATCH = ['There is not enough memory to patch an area this big. Try a smaller one.', 'The patch could not finish. Try a smaller area.'];
const FILL = ['There is not enough memory to fill an area this big. Try a smaller selection.', 'Content-aware fill could not finish. Try a smaller selection.'];
self.onmessage = e => {
  const m = e.data;
  if (!m || m.n === undefined) return;
  let last = -1;
  if (m.op === 'clone') {
    try { const out = patchPixels({ data: m.dst }, { data: m.src }, m.region, m.w, m.h, { soft: m.soft || 0 }).data; self.postMessage({ n: m.n, img: out }, [out.buffer]); }
    catch (err) { failed(m.n, err, PATCH); }
    return;
  }
  try {
    const out = inpaint(m.img, m.w, m.h, m.hole, { exclude: m.exclude || null, adapt: !!m.adapt, seed: m.seed ?? 1212, patch: m.patch ?? 4,
      progress: v => { const k = Math.floor(v * 100); if (k !== last) { last = k; self.postMessage({ n: m.n, progress: v }); } } });
    self.postMessage({ n: m.n, img: out }, [out.buffer]);
  } catch (err) {
    failed(m.n, err, FILL);
  }
};
self.postMessage({ ready: true });
