// Picture scanner of the "flow" family: doc dot rtf html htm xhtml md (txt and tex hold no pictures of their own).
// Contract: docs/picture-editing.md section 2. Each scanner returns the pictures the view shows now, with ids the family's writer resolves:
//   doc / dot   id = the rebuild model's run id ('p3.r1', rebuild/doc/doc-model.mjs). The writer is rebuild/doc/doc-picture-edits.mjs.
//   rtf         id = 'k<N>' (N = the picture's number among all \pict groups of the file, rtf-parser picCount). Writer: rebuild/rtf/rtf-picture-edits.mjs.
//   html htm xhtml   id = 'h<N>' (N-th <img> of the page in document order). Writer: rebuild/text/text-pictures.mjs applyHtmlEdits.
//   md          id = 'm<N>' (N-th picture of the markdown source). Writer: rebuild/text/text-pictures.mjs applyMdEdits.
import { pictureRuns } from '../rebuild/doc/doc-picture-edits.mjs?v=0';

const DOC = /^(doc|dot)$/i, RTF = /^rtf$/i, HTML = /^x?html?$/i, MD = /^(md|markdown|mkd|mdown)$/i;
const ZERO = () => ({ l: 0, t: 0, r: 0, b: 0 });
export const WHY_INLINE_Z = 'Pictures in a line of text cannot be put in front of or behind each other. Move the picture first.';
export const WHY_FLOW_Z = 'This kind of file keeps pictures in the text, one after another, so they cannot overlap.';

export function supports(ext, container) {
  ext = String(ext || '').toLowerCase();
  if (DOC.test(ext)) return !!container && !!container.querySelector('[data-hmp-doc-run],iframe,[data-hmp-page]');
  if (RTF.test(ext)) return !!container?.querySelector('.rtf-paper');
  if (HTML.test(ext)) return !!container?.querySelector('iframe');
  if (MD.test(ext)) return !!container?.querySelector('.hmpmd-body');
  return false;
}
export async function scan(ctx) {
  const ext = String(ctx.ext || '').toLowerCase();
  try {
    if (DOC.test(ext)) return await scanDoc(ctx);
    if (RTF.test(ext)) return await scanRtf(ctx);
    if (HTML.test(ext)) return await scanHtml(ctx);
    if (MD.test(ext)) return await scanMd(ctx);
  } catch (e) { console.debug('pic-scan flow:', e); }
  return [];
}

const bytesOf = (u8) => (u8 instanceof Uint8Array ? u8.slice() : new Uint8Array(u8));
const sniff = (b) => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : null);
/** Any browser-decodable picture bytes -> PNG (JPEG and PNG pass through untouched). */
async function asPng(bytes, mime) {
  if (mime === 'image/png' || mime === 'image/jpeg') return { bytes, mime };
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime || '' }));
  const cv = new OffscreenCanvas(bmp.width, bmp.height); cv.getContext('2d').drawImage(bmp, 0, 0);
  const png = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
  return { bytes: png, mime: 'image/png' };
}
const dims = async (bytes, mime) => { try { const b = await createImageBitmap(new Blob([bytes], { type: mime })); const o = [b.width, b.height]; b.close?.(); return o; } catch { return [0, 0]; } };
const pageOf = (pages, el) => (pages || []).find((p) => p.el && (p.el === el || p.el.contains(el)));
const toPt = (pg, r) => { const k = pg.rect.width / pg.ptW; return { x: (r.left - pg.rect.left) / k, y: (r.top - pg.rect.top) / k, width: r.width / k, height: r.height / k }; };
const ALL = { move: true, resize: true, crop: true, z: false, delete: true, copy: true };

// ================================================================== DOC
const models = new WeakMap();
/** The rebuild model of the .doc (loaded once per file); null when the file is too big or cannot be read. */
export function docModel(file) {
  if (!models.has(file)) models.set(file, import('../rebuild/doc/doc-model.mjs?v=0').then(async (md) => (file.size > md.limits.maxBytes ? null : md.load(file))).catch(() => null));
  return models.get(file);
}
function docImage(model, p) {
  return async () => {
    const m = model.media[p.picture.media]; const bytes = bytesOf(m.bytes), mime = m.mime || sniff(bytes) || 'image/png';
    const [w, h] = m.pixels?.length === 2 && m.pixels[0] > 0 ? m.pixels : await dims(bytes, mime);
    return { bytes, mime, pxWidth: w, pxHeight: h, name: 'picture.' + (mime === 'image/png' ? 'png' : 'jpg') };
  };
}
async function scanDoc(ctx) {
  const model = await docModel(ctx.file); if (!model) return [];
  const pics = pictureRuns(model), byId = new Map(pics.map((p) => [p.id, p]));
  const out = [];
  const rec = (p, pageIdx, box, el, z, extra = {}) => ({ id: p.id, page: pageIdx, x: box.x, y: box.y, width: box.width, height: box.height, crop: ZERO(), z, kind: 'inline', can: { ...ALL }, why: { z: WHY_INLINE_Z }, image: docImage(model, p), el, ...extra });
  const pages = ctx.pages || [];
  for (const pg of pages) { // the Word view drawn from the model (office-region/legacy-doc-dom.mjs)
    let z = 0;
    for (const img of pg.el.querySelectorAll('img[data-hmp-doc-run]')) {
      const p = byId.get(img.dataset.hmpDocRun); if (!p) continue;
      const r = img.getBoundingClientRect(); if (!r.width) continue;
      out.push(rec(p, pg.index, toPt(pg, r), img, z++));
    }
  }
  if (out.length || !pages.length) return out;
  // The page-by-page layout (a PDF drawn by pdf.js): look for the pictures in each page's drawing instructions and match them to the file's pictures in order and size.
  const placed = await pdfPlaced(pages);
  const taken = new Set(); let from = 0;
  for (const it of placed) {
    let hit = -1;
    for (let k = from; k < pics.length; k++) { const t = pics[k]; if (taken.has(k)) continue; const w = t.picture.width / 20, h = t.picture.height / 20; if (Math.abs(w - it.width) <= Math.max(2, w * 0.06) && Math.abs(h - it.height) <= Math.max(2, h * 0.06)) { hit = k; break; } }
    if (hit < 0) continue;
    taken.add(hit); from = hit + 1;
    const pg = pages.find((q) => q.index === it.page); if (!pg) continue;
    out.push(rec(pics[hit], it.page, it, null, it.z, { cover: '#fff' }));
  }
  return out;
}
const placedCache = new WeakMap();
/** Pictures drawn on the pdf.js pages: [{page, x, y, width, height (pt from the page's top-left), z}] in drawing order, all pages of the document. */
async function pdfPlaced(pages) {
  const win = pages[0]?.el?.ownerDocument?.defaultView; const app = win?.PDFViewerApplication; const pdf = app?.pdfDocument; if (!pdf) return [];
  if (placedCache.has(pdf)) return placedCache.get(pdf);
  const job = (async () => {
    const OPS = win.pdfjsLib?.OPS ?? (await import('./../vendor/pdfjs/build/pdf.mjs?v=0')).OPS;
    const out = [], mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    const last = Math.min(pdf.numPages, 80);
    for (let n = 1; n <= last; n++) {
      const page = await pdf.getPage(n);
      try {
        if (page.rotate % 360) continue;
        const [vx, , , vy1] = page.view; const ol = await page.getOperatorList(); let m = [1, 0, 0, 1, 0, 0]; const st = []; let z = 0;
        for (let i = 0; i < ol.fnArray.length; i++) {
          const f = ol.fnArray[i];
          if (f === OPS.save) st.push(m); else if (f === OPS.restore) m = st.pop() || m; else if (f === OPS.transform) m = mul(m, ol.argsArray[i]);
          else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject) {
            const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            if (x1 - x0 > 3 && y1 - y0 > 3) out.push({ page: n - 1, x: x0 - vx, y: vy1 - y1, width: x1 - x0, height: y1 - y0, z: z++ });
          }
        }
      } finally { page.cleanup?.(); }
    }
    return out;
  })().catch(() => []);
  placedCache.set(pdf, job);
  return job;
}
