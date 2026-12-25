// Paint "Open PDF": the pages of a PDF as pictures (MIT, HMP-written), drawn by HMP's bundled PDF.js 6.5 (vendor/pdfjs, Apache-2.0)
// loaded the way HMP's PDF tools load it: the compat shims (pdfjs-compat.mjs), PDF.js with the compat worker (loadPdfjs of
// rebuild/pdf/pdf-rebuild.mjs), and the bundled decoders (wasm), CMaps, ICC profiles and standard fonts. A password-protected file
// asks with HMP's one password dialog (password-prompt.mjs, passed in as askPassword). Big files are read in parts (range reads).
// The planning helpers (which pages, their pixel sizes at a resolution, the memory budget) are pure and run in Node too.
import { abortError } from '../../paint-jobs.mjs?v=82fe5375';

export const DPI_CHOICES = Object.freeze([72, 150, 300]);
export const MAX_SIDE = 16384;          // the longest side a picture may have (the canvas limit of most browsers)
export const MAX_TOTAL = 300e6;         // pixels of all opened pages together, whatever the device (1.2 GB)
export const RANGE_ABOVE = 32 * 1024 * 1024;   // bigger files are read in parts
const RANGE_CHUNK = 1024 * 1024;
const friendly = m => Object.assign(new Error(m), { friendly: true });

/** Pixel size of a page of wPt x hPt points at dpi (round: Math.round, or Math.floor so a smaller copy stays inside its limit). */
export const pxSize = ([w, h], dpi, round = Math.round) => [Math.max(1, round(w * dpi / 72)), Math.max(1, round(h * dpi / 72))];

/** The page numbers to open: mode 'page' (one page), 'all', or 'range' (from..to, in either order); clamped to 1..numPages. */
export function choosePages(numPages, { mode = 'page', page = 1, from = 1, to = numPages } = {}) {
  const c = v => Math.min(numPages, Math.max(1, Math.round(+v || 1)));
  if (mode === 'all') return Array.from({ length: numPages }, (_, i) => i + 1);
  if (mode === 'range') { let a = c(from), b = c(to); if (a > b) [a, b] = [b, a]; return Array.from({ length: b - a + 1 }, (_, i) => a + i); }
  return [c(page)];
}

/** The scale (at most 1) that makes the biggest page fit one picture (maxPixels, MAX_SIDE), and that page's size before it.
 *  A page that is too big gets a scale with room for the half pixel its size was rounded by, so the smaller copy (sizes rounded
 *  down) always fits. */
export function fitScale(list, maxPixels) {
  let k = 1, page = null;
  for (const p of list) {
    if (p.w * p.h <= maxPixels && Math.max(p.w, p.h) <= MAX_SIDE) continue;
    const f = Math.min(1, Math.sqrt(maxPixels / ((p.w + 0.5) * (p.h + 0.5))), MAX_SIDE / (Math.max(p.w, p.h) + 0.5));
    if (f < k) { k = f; page = p; }
  }
  return { k, page };
}

/** What will open. sizes: [wPt, hPt] per page (index = page - 1; only the chosen pages are needed), or a function n -> [wPt, hPt];
 *  pages: page numbers; dpi; scale (1, or the factor of a smaller copy); budget: pixels all pages may have together. The pages
 *  open in order while they fit the budget (at least one). Returns { open: [{ n, w, h }], dropped: [n], width, height, total, dpi,
 *  scale, missing } (dpi = dpi * scale, rounded for showing; scale = pixels per point to draw with; missing = the first page whose
 *  size is needed but not known: read it and plan again). */
export function planImport({ sizes, pages, dpi, scale = 1, budget = MAX_TOTAL }) {
  const eff = dpi * scale, open = [], dropped = [], sizeOf = typeof sizes === 'function' ? sizes : n => sizes[n - 1];
  let total = 0, width = 1, height = 1, missing = 0;
  for (const n of pages) {
    if (dropped.length) { dropped.push(n); continue; }
    const size = sizeOf(n);
    if (!size) { missing = n; break; }
    const [w, h] = pxSize(size, eff, scale < 1 ? Math.floor : Math.round);
    if (open.length && total + w * h > budget) { dropped.push(n); continue; }
    open.push({ n, w, h }); total += w * h; width = Math.max(width, w); height = Math.max(height, h);
  }
  return { open, dropped, width, height, total, dpi: Math.round(eff * 100) / 100, scale: eff / 72, missing };
}

const pageList = ns => ns.length === 1 ? 'page ' + ns[0] : ns.every((n, i) => !i || n === ns[i - 1] + 1) ? `pages ${ns[0]}–${ns[ns.length - 1]}` : 'pages ' + ns.join(', ');
/** The notes shown after opening (one plain sentence each). */
export function importNotes({ numPages, plan, layers }) {
  const notes = [], ns = plan.open.map(p => p.n);
  if (layers && ns.length > 1) notes.push(`Each page is a layer, ${pageList([ns[0]])} at the bottom.`);
  else if (numPages > 1) notes.push(`Opened page ${ns[0]} of ${numPages}.`);
  if (plan.dropped.length) notes.push(`Only ${pageList(ns)} opened, so that Paint does not run out of memory. Choose a lower resolution or fewer pages to open the rest.`);
  return notes;
}

/* ---------------- PDF.js (page only from here on, except openPdf / pageSize which also run in Node) ---------------- */
let libPromise = null;
export function loadPdfjs() {
  return libPromise ??= (async () => {
    await import('../../../pdfjs-compat.mjs');   // Map.getOrInsert, Math.sumPrecise (AES-256 passwords) where the browser lacks them
    return (await import('../../../rebuild/pdf/pdf-rebuild.mjs?v=d75dced2')).loadPdfjs();
  })().catch(e => { libPromise = null; throw e; });
}
// The bundled PDF.js resources: JPEG 2000 / JBIG2 decoders, CJK CMaps, ICC profiles, the standard 14 fonts (as the PDF tools use).
const vendorUrls = () => { const u = d => new URL('../../../vendor/pdfjs/' + d + '/', import.meta.url).href; return { wasmUrl: u('wasm'), cMapUrl: u('cmaps'), cMapPacked: true, iccUrl: u('iccs'), standardFontDataUrl: u('standard_fonts') }; };

// A big file is handed to PDF.js in parts, as it asks for them (the file is never read whole). t.failure rejects when a part
// cannot be read (the file went away), so opening never waits forever.
function rangeTransport(lib, file) {
  const t = new lib.PDFDataRangeTransport(file.size, new Uint8Array(0), true);
  let fail; t.closed = false; t.failure = new Promise((_, reject) => { fail = reject; }); t.failure.catch(() => {});
  t.requestDataRange = (begin, end) => {
    (async () => {
      if (t.closed) return;
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end < begin || end > file.size) throw new Error('bad range');
      const out = new Uint8Array(end - begin);
      for (let q = begin; q < end && !t.closed; q += RANGE_CHUNK) out.set(new Uint8Array(await file.slice(q, Math.min(q + RANGE_CHUNK, end)).arrayBuffer()), q - begin);
      if (!t.closed) t.onDataRange(begin, out);
    })().catch(e => { if (!t.closed) fail(e); });
  };
  return t;
}

/** Opens a PDF (File, Blob or bytes): { pdfjs, pdf, numPages, close() }, or null when the person cancelled the password question.
 *  askPassword({ fileName, wrong }) -> password or null. Throws a friendly error for a file PDF.js cannot read. */
export async function openPdf(src, { askPassword = null, fileName = '', signal = null } = {}) {
  const pdfjs = await loadPdfjs();
  if (signal?.aborted) throw abortError();
  let source;
  if (src instanceof Uint8Array) source = { data: src.slice() };
  else if (src.size > RANGE_ABOVE && pdfjs.PDFDataRangeTransport) { const range = rangeTransport(pdfjs, src); source = { range, length: src.size, rangeChunkSize: RANGE_CHUNK, disableAutoFetch: true, disableStream: true }; }
  else source = { data: new Uint8Array(await src.arrayBuffer()) };
  const task = pdfjs.getDocument({ ...source, isEvalSupported: false, enableXfa: false, verbosity: 0, ...vendorUrls() });
  let asked = 0, cancelled = false, locked = false;
  task.onPassword = (update, reason) => {
    if (!askPassword) { locked = true; update(new Error('A password is needed.')); return; }
    asked++;
    Promise.resolve(askPassword({ fileName, wrong: reason === 2 })).then(
      pw => { if (pw == null) { cancelled = true; update(new Error('Cancelled')); } else update(pw); },
      () => { cancelled = true; update(new Error('Cancelled')); });
  };
  const stop = () => { task.destroy().catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await (source.range ? Promise.race([task.promise, source.range.failure]) : task.promise);
    return { pdfjs, pdf, numPages: pdf.numPages, asked, close: () => { if (source.range) source.range.closed = true; return task.destroy().catch(() => {}); } };
  } catch (e) {
    if (source.range) source.range.closed = true;
    task.destroy().catch(() => {});
    if (signal?.aborted) throw abortError();
    if (cancelled) return null;
    if (locked || e?.name === 'PasswordException') throw friendly('This PDF is protected with a password, and Paint could not ask for it here.');
    throw friendly('This PDF could not be read. It may be damaged, or it may not be a PDF file.');
  } finally { signal?.removeEventListener('abort', stop); }
}

/** A page's size in points as it is shown (its rotation included): [w, h]. */
export async function pageSize(pdf, n) { const v = (await pdf.getPage(n)).getViewport({ scale: 1 }); return [v.width, v.height]; }

/** Draws page n at scale (pixels per point) into RGBA pixels, in bands of at most bandPixels (big pages never need one huge
 *  canvas); width x height: the planned pixel size (else the page's own at that scale). transparent: no white paper behind the
 *  page. onBand(fraction of the page done). Page only. */
export async function renderPage(pdf, n, { scale, width = 0, height = 0, transparent = false, signal = null, onBand = null, bandPixels = 16e6 } = {}) {
  const page = await pdf.getPage(n);
  const cv = document.createElement('canvas');
  try {
    const vp = page.getViewport({ scale }), W = width || Math.max(1, Math.round(vp.width)), H = height || Math.max(1, Math.round(vp.height));
    const out = new Uint8ClampedArray(W * H * 4), band = Math.max(1, Math.min(H, Math.floor(bandPixels / W)));
    cv.width = W; cv.height = band;
    const g = cv.getContext('2d');
    for (let y = 0; y < H; y += band) {
      if (signal?.aborted) throw abortError();
      const rows = Math.min(band, H - y);
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, band);
      const task = page.render({ canvasContext: g, viewport: vp, transform: [1, 0, 0, 1, 0, -y], background: transparent ? 'rgba(0,0,0,0)' : '#ffffff' });
      const cancel = () => task.cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      try { await task.promise; } catch (e) { if (signal?.aborted) throw abortError(); throw e; } finally { signal?.removeEventListener('abort', cancel); }
      out.set(g.getImageData(0, 0, W, rows).data, y * W * 4);
      onBand?.((y + rows) / H);
    }
    return { width: W, height: H, data: out };
  } finally { cv.width = 0; page.cleanup(); }
}

/** A small picture of page n (white paper), at most maxW x maxH css pixels, sharp on high-density screens. Page only. */
export async function renderThumb(pdf, n, maxW, maxH) {
  const page = await pdf.getPage(n);
  try {
    const v1 = page.getViewport({ scale: 1 }), k = Math.min(maxW / v1.width, maxH / v1.height), dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const vp = page.getViewport({ scale: k * dpr }), cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(vp.width)); cv.height = Math.max(1, Math.round(vp.height));
    cv.style.width = Math.max(1, Math.round(v1.width * k)) + 'px'; cv.style.height = Math.max(1, Math.round(v1.height * k)) + 'px';
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    return cv;
  } finally { page.cleanup(); }
}
