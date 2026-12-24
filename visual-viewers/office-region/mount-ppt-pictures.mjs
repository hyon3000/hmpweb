// Binary PowerPoint (.ppt .pps .pot) that holds pictures: shown as slides, so the pictures are visible and can be clicked.
//   - The PPT model (rebuild/ppt) is written as a PPTX in memory (its own pptx-writer) and the PPTX slide view draws it, slide by slide,
//     at most 5 slides alive (mount-pptx-pages-dev2.mjs). The view's root gets `hmpPptx = { file }` for the picture scanner.
//   - A deck without pictures, a file over the size limit, a protected or damaged file: returns null and the caller keeps the plain
//     text view it always had. Nothing changes for those.
//   - Text editing in the PPT editor (doc-rebuild-edit.mjs, kind 'ppt') reads the drawn text of the page, so it works on this view too.
// The model is read once, when the file is opened (bounded: files over LIMIT keep the text view).
import { openCfb } from './cfb-range.mjs?v=0';

const LIMIT = 16 * 1024 * 1024;
export async function hasPictureStream(file, signal) {
  const cfb = await openCfb(file, signal), s = await cfb.open('Pictures');
  return !!s && s.size > 0;
}
export async function mountPptWithPictures(file, container, { signal } = {}) {
  if (file.size > LIMIT) return null;
  try { if (!(await hasPictureStream(file, signal))) return null; } catch { return null; }
  signal?.throwIfAborted();
  let blob;
  try {
    const ppt = await import('../rebuild/ppt/ppt-rebuild.mjs?v=0');
    const model = await ppt.load(file, { signal });
    if (!model.slides.some(s => s.shapes.some(sh => sh.kind === 'picture'))) return null;   // pictures the reader could not use: nothing to click
    blob = await ppt.save(model, {});
  } catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw e; console.debug('PPT slide view unavailable; showing text:', e); return null; }
  const deck = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.pptx', { type: blob.type });
  const { mountPptxPages } = await import('./mount-pptx-pages-dev2.mjs?v=0');
  const cleanup = await mountPptxPages(deck, container, { signal, layoutLabel: 'redrawn from the older PowerPoint format' });
  const root = container.querySelector('[data-hmp-pptx-pages]'); if (root) root.hmpPptx = { file: deck };
  return cleanup;
}
