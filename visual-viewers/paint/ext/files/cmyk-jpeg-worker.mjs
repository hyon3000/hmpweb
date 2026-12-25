// Paint's CMYK JPEG worker (a module worker, the protocol of paint-jobs.mjs):
//   { n, bytes, width, height, inverted, icc } -> { n, result: { samples, data, by, note } | null }   (see cmyk-jpeg.mjs)
// with { n, progress } on the way, or { n, error } when it fails.
import { cmykJpegPixels } from './cmyk-jpeg.mjs?v=03b91dd8';

self.addEventListener('message', async ev => {
  const m = ev.data || {}, n = m.n;
  try {
    const result = await cmykJpegPixels(m.bytes, { width: m.width, height: m.height, inverted: m.inverted, icc: m.icc || null, progress: v => self.postMessage({ n, progress: v }) });
    self.postMessage({ n, result }, result ? [result.samples.buffer, result.data.buffer] : []);
  } catch (e) {
    self.postMessage({ n, error: String(e?.message || e) });
  }
});
self.postMessage({ ready: true });
