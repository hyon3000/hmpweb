// Binary PowerPoint (.ppt .pps .pot) that holds pictures: shown as slides, so the pictures are visible and can be clicked. Any file size.
//   - Up front only the text / layout part of the file is read ("PowerPoint Document") and the slide list is built from it. The pictures
//     stay in the file: the 'Pictures' stream is never read whole (rebuild/ppt/ppt-model.mjs reads one picture at a time).
//   - A slide is built when it is shown: slidePptx() writes that slide, and only the pictures it uses, as a small PPTX, and the PPTX slide
//     view draws it. At most 5 slides are alive (mount-pptx-pages-dev2.mjs) and the last 8 small PPTX files are kept for the picture scan.
//   - The view's root gets `hmpPptx = { fileFor(slideIndex) }` for the picture scanner (pic-scan/slides.mjs).
//   - A deck without pictures, a protected or damaged file: returns null and the caller keeps the plain text view it always had.
//   - Text editing in the PPT editor (doc-rebuild-edit.mjs, kind 'ppt') reads the drawn text of the page, so it works on this view too.
import { openCfb } from './cfb-range.mjs?v=580cb335';

export async function hasPictureStream(file, signal) {
  const cfb = await openCfb(file, signal), s = await cfb.open('Pictures');
  return !!s && s.size > 0;
}
export async function mountPptWithPictures(file, container, { signal } = {}) {
  try { if (!(await hasPictureStream(file, signal))) return null; } catch { return null; }
  signal?.throwIfAborted();
  let ppt, model;
  try {
    ppt = await import('../rebuild/ppt/ppt-rebuild.mjs?v=88aac6f0');
    model = await ppt.load(file, { signal, lazy: true });   // slides are parsed one at a time, when shown (a deck of any size)
    if (!model.slides.length) return null;
  } catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw e; console.debug('PPT slide view unavailable; showing text:', e); return null; }
  const { mountCachedPages, openPptxPages } = await import('./mount-pptx-pages-dev2.mjs?v=15962ec1');
  const name = file.name.replace(/\.[^.]+$/, '') + '.pptx', files = new Map();
  const fileFor = i => {   // the small PPTX of one slide (kept for a while: drawing and the picture scan share it)
    let p = files.get(i);
    if (p) { files.delete(i); files.set(i, p); return p; }
    p = ppt.slidePptx(model, i).then(b => new File([b], name, { type: b.type }));
    p.catch(() => files.delete(i)); files.set(i, p);
    while (files.size > 8) files.delete(files.keys().next().value);
    return p;
  };
  const px = v => v / 6;   // the model's units are 1/576 inch; the slide view counts CSS pixels (96 per inch)
  const openPages = async () => ({
    width: px(model.size.w), height: px(model.size.h), count: model.slides.length,
    async render(n, opts) { signal?.throwIfAborted(); const doc = await openPptxPages(await fileFor(n - 1), { signal }); return doc.render(1, opts); },
  });
  const cleanup = await mountCachedPages(file, container, { signal, openPages, label: 'Slide', layoutLabel: 'redrawn from the older PowerPoint format', dataset: 'hmpPptxPages' });
  const root = container.querySelector('[data-hmp-pptx-pages]'); if (root) root.hmpPptx = { fileFor };
  return typeof cleanup === 'function' ? () => { files.clear(); cleanup(); } : cleanup;
}
