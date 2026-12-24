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

const texts = new WeakMap();
const textOf = (file) => { if (!texts.has(file)) texts.set(file, file.text()); return texts.get(file); };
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
/** A picture of the Word view drawn from the file (office-region/mount-legacy-doc.mjs): its bytes are the ones the page shows, so no model of the whole file is needed. */
function domImage(img) {
  return async () => {
    const im = img.tagName === 'IMG' ? img : img.querySelector('img'); const blob = await (await fetch(im.currentSrc || im.src)).blob(); const bytes = new Uint8Array(await blob.arrayBuffer());
    const mime = sniff(bytes) || blob.type || 'image/png';
    const w = im.naturalWidth || (await dims(bytes, mime))[0], h = im.naturalHeight || (await dims(bytes, mime))[1];
    return { bytes, mime, pxWidth: w, pxHeight: h, name: 'picture.' + (mime === 'image/jpeg' ? 'jpg' : 'png') };
  };
}
async function scanDoc(ctx) {
  const out = [];
  const pagesNow = ctx.pages || [];
  for (const pg of pagesNow) { // the Word view drawn page by page from the file: every picture carries the id the editor uses (c<character position>)
    let z = 0;
    for (const img of pg.el.querySelectorAll('[data-hmp-doc-run]')) {
      const r = img.getBoundingClientRect(); if (!r.width) continue;
      const fl = img.dataset.hmpDocFloat === '1';   // a floating picture (anchored in the file): it can be put in front of / behind the others
      out.push({ id: img.dataset.hmpDocRun, page: pg.index, ...toPt(pg, r), crop: (() => { const c = (img.dataset.hmpDocCrop || '').split(',').map(Number); return c.length === 4 && c.every(Number.isFinite) ? { l: c[0], t: c[1], r: c[2], b: c[3] } : ZERO(); })(), z: z++, kind: fl ? 'floating' : 'inline', can: { ...ALL, z: fl }, why: fl ? {} : { z: WHY_INLINE_Z }, image: domImage(img), el: img });
    }
  }
  if (out.length || !pagesNow.length) return out;
  const model = await docModel(ctx.file); if (!model) return [];
  const pics = pictureRuns(model), byId = new Map(pics.map((p) => [p.id, p]));
  const rec = (p, pageIdx, box, el, z, extra = {}) => ({ id: p.id, page: pageIdx, x: box.x, y: box.y, width: box.width, height: box.height, crop: ZERO(), z, kind: 'inline', can: { ...ALL }, why: { z: WHY_INLINE_Z }, image: docImage(model, p), el, ...extra });
  const pages = pagesNow;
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

// ================================================================== RTF
const rtfModels = new WeakMap();
function rtfModel(file) {
  if (!rtfModels.has(file)) rtfModels.set(file, import('../rebuild/rtf/rtf-rebuild.mjs?v=0').then((m) => m.load(file)).catch(() => null));
  return rtfModels.get(file);
}
async function scanRtf(ctx) {
  const model = await rtfModel(ctx.file); if (!model) return [];
  const { pictureRuns: runsOf } = await import('../rebuild/rtf/rtf-picture-edits.mjs?v=0');
  const byN = new Map(runsOf(model).map((p) => [p.n, p]));
  const pages = ctx.pages?.length ? ctx.pages : [], out = [];
  for (const pg of pages) {
    let z = 0;
    for (const el of pg.el.querySelectorAll('[data-rtf-pic]')) {
      const p = byN.get(+el.dataset.rtfPic); if (!p) continue;
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      const blob = model.blobs[p.run.img], plain = !!blob && ['png', 'jpeg', 'dib', 'emf', 'wmf'].includes(blob.kind);   // EMF / WMF: drawn into a PNG by office-region/emf-render.mjs, DIB: by the browser
      out.push({
        id: 'k' + p.n, page: pg.index, ...toPt(pg, r), crop: p.run.cr ? { ...p.run.cr } : ZERO(), z: z++, kind: 'inline',
        can: { move: true, resize: true, crop: true, z: false, delete: true, copy: !!plain }, why: { z: WHY_INLINE_Z, ...(plain ? {} : { copy: "This kind of picture can't be copied here." }) },
        async image() {
          const raw = new Uint8Array(await blob.blob.arrayBuffer());
          if (blob.kind === 'emf' || blob.kind === 'wmf') {
            const { renderMetafile } = await import('../office-region/emf-render.mjs?v=c4d20225');
            const cv = (await renderMetafile(raw, {})).canvas, png = new Uint8Array(await (await new Promise((res) => cv.toBlob(res, 'image/png'))).arrayBuffer());
            return { bytes: png, mime: 'image/png', pxWidth: cv.width, pxHeight: cv.height, name: 'picture.png' };
          }
          if (blob.kind === 'dib') { const a = await asPng(raw, 'image/bmp'), [w, h] = await dims(a.bytes, 'image/png'); return { bytes: a.bytes, mime: 'image/png', pxWidth: w, pxHeight: h, name: 'picture.png' }; }
          const mime = blob.kind === 'jpeg' ? 'image/jpeg' : 'image/png', [w, h] = await dims(raw, mime);
          return { bytes: raw, mime, pxWidth: w, pxHeight: h, name: 'picture.' + (blob.kind === 'jpeg' ? 'jpg' : 'png') };
        },
        el,
      });
    }
  }
  return out;
}

// ================================================================== HTML (the page is in a sandboxed frame, see html-iframe.mjs: probes 'imgs' and 'imgsrc')
let seq = 5e6;
function askFrame(ctx, frame, msg, want) { // the helper inside the frame answers by postMessage (html-iframe.mjs); the answer is read straight from the window
  return new Promise((res) => {
    const id = ++seq; let done = false;
    const on = (e) => { const d = e.data; if (e.source === frame.contentWindow && d && d.hmpHtmlView === want && d.id === id) fin(d); };
    const fin = (d) => { if (done) return; done = true; window.removeEventListener('message', on); clearTimeout(t); res(d); };
    const t = setTimeout(() => fin(null), 2500);
    window.addEventListener('message', on);
    try { frame.contentWindow.postMessage({ ...msg, id }, '*'); } catch { fin(null); }
  });
}
const dataUrl = (s) => {
  const m = /^data:([^;,]*)((?:;[^;,]*)*?),([\s\S]*)$/i.exec(String(s || '')); if (!m) return null;
  const mime = (m[1] || 'text/plain').toLowerCase();
  try {
    if (/;base64/i.test(m[2])) { const b = atob(m[3].replace(/\s+/g, '')); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return { mime, bytes: u }; }
    return { mime, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
  } catch { return null; }
};
async function imageFromData(src, name) {
  const d = dataUrl(src); if (!d) throw new Error('no picture data');
  const t = await asPng(d.bytes, d.mime), [w, h] = await dims(t.bytes, t.mime);
  return { bytes: t.bytes, mime: t.mime, pxWidth: w, pxHeight: h, name };
}
const WHY_WEB = "This picture lives on the web, not in the file, so it can't be copied.";
const WHY_PAGE = 'This picture is made by the page itself, so it cannot be changed here.';
const hash = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return h; };
const unent = (v) => String(v).replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function scanHtml(ctx) {
  const frame = ctx.container.querySelector('iframe'); if (!frame) return [];
  const d = await askFrame(ctx, frame, { hmpHtmlView: 'imgs' }, 'imgs'); if (!d?.list?.length) return [];
  const { htmlImages } = await import('../rebuild/text/text-picture-edits.mjs?v=0');
  const tags = htmlImages(await textOf(ctx.file));
  // Each picture of the page is matched to an <img> of the source by its address (src) and order. A picture whose file was a relative address is shown as data: in the
  // frame (html-iframe.mjs), so the next unmatched relative tag in order is taken for it. Pictures the page makes itself match nothing: they are listed but cannot be changed.
  let ptr = 0; const sig = tags.map((t) => hash(unent(t.src)));
  const rel = (t) => !/^(data:|https?:|blob:|\/\/)/i.test(t.src.trim());
  const out = [];
  for (const p of d.list) {
    if (!(p.w > 1 && p.h > 1)) continue;
    let k = -1;
    for (let j = ptr; j < tags.length; j++) if (sig[j] === p.hs && unent(tags[j].src).length === p.al) { k = j; break; }
    if (k < 0 && ptr < tags.length && rel(tags[ptr]) && p.kind === 'data') k = ptr;
    if (k >= 0) ptr = k + 1;
    const t = k >= 0 ? tags[k] : null, c = p.crop ? p.crop.split(',').map(Number) : null;
    const copy = !!t && (p.kind === 'data' || t.src.startsWith('data:'));
    const none = !t;
    out.push({
      id: t ? 'h' + k : 'x' + p.n, page: null, x: p.l * 0.75, y: p.t * 0.75, width: p.w * 0.75, height: p.h * 0.75,
      crop: c && c.length === 4 && c.every(Number.isFinite) ? { l: c[0], t: c[1], r: c[2], b: c[3] } : ZERO(), z: p.n, kind: 'inline',
      can: { move: !none, resize: !none, crop: !none, z: false, delete: !none, copy },
      why: { z: WHY_FLOW_Z, ...(none ? { move: WHY_PAGE, resize: WHY_PAGE, crop: WHY_PAGE, delete: WHY_PAGE, copy: WHY_PAGE } : copy ? {} : { copy: p.kind === 'http' ? WHY_WEB : "This picture can't be copied here." }) },
      cover: p.bg,
      async image() {
        if (t && t.src.startsWith('data:')) return imageFromData(unent(t.src), 'picture.png');
        const r = await askFrame(ctx, frame, { hmpHtmlView: 'imgsrc', n: p.n }, 'imgsrc');
        return imageFromData(r?.src, 'picture.png');
      },
    });
  }
  return out;
}

// ================================================================== Markdown (md-reader.mjs marks each picture with data-md-src)
const scrollerOf = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e; return null; };
async function scanMd(ctx) {
  const body = ctx.container.querySelector('.hmpmd-body'), api = body?.hmpMdEdit; if (!body) return [];
  const imgs = [...body.querySelectorAll('img[data-md-src]')]; if (!imgs.length) return [];
  // Only the blocks on screen are read: each picture is found inside the source of its own block (md-reader keeps it as _src) and named by its place in the file
  // ('b<byte offset>' for UTF-8 files, 'c<character offset>' otherwise), so a file of any size is scanned in pieces.
  const { mdImages } = await import('../rebuild/text/text-picture-edits.mjs?v=0');
  const sc = scrollerOf(body) || body, sr = sc.getBoundingClientRect(), ox = sr.left - sc.scrollLeft, oy = sr.top - sc.scrollTop;
  const blocks = new Map(), enc = new TextEncoder(), out = [];
  for (const el of imgs) {
    const blk = el.closest('[data-blk]'); if (!blk || typeof blk._src !== 'string') continue;
    const n = +blk.dataset.blk, start = api?.starts?.a?.[n]; if (!Number.isFinite(start)) continue;
    let b = blocks.get(blk); if (!b) blocks.set(blk, b = { tags: mdImages(blk._src), used: new Map() });
    const key = el.dataset.mdSrc.trim(), k = b.used.get(key) || 0; b.used.set(key, k + 1);
    const t = b.tags.filter((x) => x.src.trim() === key)[k]; if (!t) continue;
    const wrapEl = el.closest('[data-md-crop]'), box = wrapEl || el, r = box.getBoundingClientRect(); if (r.width < 2) continue;
    const c = wrapEl ? wrapEl.dataset.mdCrop.split(',').map(Number) : null, data = key.startsWith('data:');
    const off = api.utf8 ? enc.encode(blk._src.slice(0, t.start)).length : t.start;
    out.push({
      id: (api.utf8 ? 'b' : 'c') + (start + off), page: null, x: (r.left - ox) * 0.75, y: (r.top - oy) * 0.75, width: r.width * 0.75, height: r.height * 0.75,
      crop: c && c.length === 4 ? { l: c[0], t: c[1], r: c[2], b: c[3] } : ZERO(), z: n, kind: 'inline',
      can: { move: true, resize: true, crop: true, z: false, delete: true, copy: data },
      why: { z: WHY_FLOW_Z, ...(data ? {} : { copy: key.startsWith('http') ? WHY_WEB : "This picture can't be copied here." }) },
      image: () => imageFromData(key, 'picture.png'), el: box,
    });
  }
  return out;
}
