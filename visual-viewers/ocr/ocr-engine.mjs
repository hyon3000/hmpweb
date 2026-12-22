// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Main-thread side of the text-recognition engine. Loaded only after the user agrees to run OCR.
// One engine: PaddleOCR PP-OCRv5 on onnxruntime-web (WebGPU first, WASM fallback), in ocr-worker.mjs.
// The models live in assets/ocr/ and are downloaded (then cached) only when this is started.
export const OCR_ASSET_BASE = new URL('../../assets/ocr/', import.meta.url).href;
export const OCR_DOWNLOAD_MB = 42;           // shown to the user before the first download
export const OCR_PREFER_BACKEND = 'auto';    // 'auto' = WebGPU when this device has it, else WASM. 'wasm' forces the CPU path.

const FRIENDLY = 'Text recognition could not start. The document still opens normally.';
export class OcrUnavailable extends Error { constructor(why) { super(FRIENDLY); this.why = String(why || ''); } }

/** createOcrEngine({prefer, onDownload(loadedBytes,totalBytes)}) -> {start, recognize, backend, dispose}
 * recognize(canvas, {maxSide}) -> {w, h, lines:[{t,cx,cy,w,h,a,c,nl}], ms}, coordinates in canvas pixels. */
export function createOcrEngine({ prefer = OCR_PREFER_BACKEND, onDownload } = {}) {
  let worker = null, backend = '', pending = new Map(), seq = 0, forced = null, readyP = null, dead = false, failReady = null;
  const spawn = (pref) => new Promise((resolve, reject) => {
    failReady = reject; // dispose() during the download / model start must not leave start() waiting forever
    let w;
    try { w = new Worker(new URL('./ocr-worker.mjs?v=42452922', import.meta.url), { type: 'module' }); } catch (e) { reject(new OcrUnavailable(e)); return; }
    w.onerror = (e) => { reject(new OcrUnavailable(e.message)); for (const p of pending.values()) p.reject(new OcrUnavailable(e.message)); pending.clear(); };
    w.onmessage = (e) => {
      const m = e.data;
      if (m.op === 'dl') onDownload?.(m.loaded, m.total);
      else if (m.op === 'ready') { backend = m.backend; resolve(w); }
      else if (m.op === 'result') { const p = pending.get(m.id); pending.delete(m.id); p?.resolve(m); }
      else if (m.op === 'error') { const p = pending.get(m.id); if (p) { pending.delete(m.id); p.reject(Object.assign(new Error(m.message), { gpu: m.gpu })); } else reject(new OcrUnavailable(m.message)); }
    };
    w.postMessage({ op: 'init', base: OCR_ASSET_BASE, prefer: pref });
    worker = w;
  });
  const start = () => (readyP ??= spawn(forced || prefer).then(() => ({ backend })));
  async function recognize(canvas, { maxSide = 1280 } = {}) {
    if (dead) throw new OcrUnavailable('closed');
    await start();
    for (let attempt = 0; attempt < 2; attempt++) {
      const bitmap = await createImageBitmap(canvas), id = ++seq;
      try {
        return await new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ op: 'page', id, bitmap, maxSide }, [bitmap]); });
      } catch (e) {
        if (e.gpu && attempt === 0) { // WebGPU (or one of its ops) failed: same models on the WASM backend, then redo this page
          worker.terminate(); worker = null; forced = 'wasm'; readyP = null; await start(); continue;
        }
        throw e;
      }
    }
  }
  function dispose() { dead = true; try { worker?.terminate(); } catch { /* gone */ } worker = null; try { failReady?.(new OcrUnavailable('stopped')); } catch { /* settled */ } failReady = null; for (const p of pending.values()) p.reject(new OcrUnavailable('stopped')); pending.clear(); }
  return { start, recognize, dispose, get backend() { return backend; } };
}
