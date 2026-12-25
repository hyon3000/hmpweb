// Paint: OpenEXR reading and writing in a worker, so big files do not stop the page (protocol: paint-jobs.mjs).
//   { op: 'read', file | bytes, scale }                         -> { width, height, x, y, canvasWidth, canvasHeight, data, notes, info }
//   { op: 'write', width, height, data, type, compression, resolution } -> { bytes }
// Errors come back as { error, friendly, code } (friendly: the message can be shown as it is).
import { readExr, writeExr } from './exr-codec.mjs?v=6b549d77';

self.onmessage = async ev => {
  const m = ev.data || {}, n = m.n;
  const progress = v => self.postMessage({ n, progress: v });
  try {
    if (m.op === 'read') {
      const r = await readExr(m.file || m.bytes, { scale: m.scale || 1, onProgress: progress }); // a File is read block by block
      self.postMessage({ n, ...r }, [r.data.buffer]);
    } else if (m.op === 'write') {
      const bytes = await writeExr({ width: m.width, height: m.height, data: m.data }, { type: m.type, compression: m.compression, resolution: m.resolution || 0, onProgress: progress });
      self.postMessage({ n, bytes }, [bytes.buffer]);
    } else {
      self.postMessage({ n, error: 'Unknown job.', friendly: false });
    }
  } catch (e) {
    self.postMessage({ n, error: String(e?.message || e), friendly: !!e?.friendly, code: e?.code || '' });
  }
};
self.postMessage({ ready: true });
