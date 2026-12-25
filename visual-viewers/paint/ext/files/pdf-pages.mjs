// Paint "Save as PDF": pictures on PDF pages (MIT, HMP-written from ISO 32000-1: page tree, image XObjects, soft masks).
// The PDF structure comes from HMP's own writer (rebuild/pdf/pdf-writer.mjs) and its picture embedding (rebuild/pdf/pdf-image.mjs):
// writeRgbaXObject for exact pixels, writeImageXObject for JPEG bytes. A page's picture is a source
//   { width, height, rows(y, n) -> RGBA (not premultiplied) for rows y .. y + n - 1 }
// read in bands. Big pictures in exact pixels are compressed while they are read and go straight into the writer (which keeps its
// output in Blobs), so memory stays bounded however big the picture is. Pure: runs in Node (tests) and in browsers.
import { PdfWriter, latin1, pdfNum, pdfTextString } from '../../../rebuild/pdf/pdf-writer.mjs?v=ead3f090';
import { writeRgbaXObject, writeImageXObject, putStream, parseJpeg } from '../../../rebuild/pdf/pdf-image.mjs?v=62109816';
import { abortError } from '../../paint-jobs.mjs?v=82fe5375';

export const PAPER = Object.freeze({ a4: Object.freeze({ w: 595.276, h: 841.89, name: 'A4' }), letter: Object.freeze({ w: 612, h: 792, name: 'Letter' }) });
export const MARGIN = 36;               // pt: half an inch around a picture fitted on A4 or Letter
export const MAX_PAGE = 14400;          // pt: 200 inches, the biggest page PDF readers take without UserUnit
export const BAND_BYTES = 16 * 1024 * 1024;
export const STREAM_ABOVE = 4e6;        // pixels: bigger pictures in exact pixels are compressed band by band
export const bandRows = (w, bytes = BAND_BYTES) => Math.max(1, Math.floor(bytes / (Math.max(1, w) * 4)));

/** Where a picture of pxW x pxH pixels goes: { pageW, pageH, x, y, w, h } in points (PDF y grows upwards), dpi (the resolution
 *  used), capped (true when the page would have been bigger than 200 inches, so the resolution was raised), landscape.
 *  size: 'picture' (the picture's own size at dpi), 'a4' or 'letter' (fitted and centred with a margin, turned to suit the picture). */
export function pageLayout(pxW, pxH, { size = 'picture', dpi = 300, margin = MARGIN } = {}) {
  const W = Math.max(1, pxW), H = Math.max(1, pxH);
  const paper = PAPER[size];
  if (paper) {
    const landscape = W > H, pageW = landscape ? paper.h : paper.w, pageH = landscape ? paper.w : paper.h;
    const k = Math.min((pageW - 2 * margin) / W, (pageH - 2 * margin) / H), w = W * k, h = H * k;
    return { pageW, pageH, x: (pageW - w) / 2, y: (pageH - h) / 2, w, h, dpi: 72 / k, capped: false, landscape };
  }
  let d = Number(dpi) > 0 ? Number(dpi) : 300, capped = false;
  const least = Math.max(W, H) * 72 / MAX_PAGE;
  if (d < least) { d = least; capped = true; }
  const w = W * 72 / d, h = H * 72 / d;
  return { pageW: w, pageH: h, x: 0, y: 0, w, h, dpi: d, capped, landscape: w > h };
}

const pdfDate = (t = new Date()) => {
  const p = n => String(n).padStart(2, '0');
  return `D:${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}Z`;
};
const randomHex = () => { const b = new Uint8Array(16); globalThis.crypto?.getRandomValues?.(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); };
const grayDict = (w, h) => `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8`;
const jpegSpace = j => j.comps === 1 ? '/DeviceGray' : j.comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';

// All rows of a source as one RGBA array (only for pictures up to STREAM_ABOVE pixels).
async function readAll(src, { signal, tick }) {
  const W = src.width, H = src.height, out = new Uint8ClampedArray(W * H * 4), band = bandRows(W);
  for (let y = 0; y < H; y += band) {
    if (signal?.aborted) throw abortError();
    const n = Math.min(band, H - y);
    out.set((await src.rows(y, n)).subarray(0, W * n * 4), y * W * 4);
    tick(n);
  }
  return out;
}

// Exact pixels of a big picture: the RGB rows go through a deflate stream straight into the writer (indirect /Length), the alpha
// rows are kept (one byte a pixel) for the soft mask. The /SMask entry points at an object that is written as `null` when every
// pixel is opaque: ISO 32000-1 7.3.9 says a null value is the same as no entry.
async function writeStreamedRgb(w, src, { signal, tick }) {
  const W = src.width, H = src.height, id = w.alloc(), sm = w.alloc(), len = w.alloc();
  const cs = typeof CompressionStream === 'function' ? new CompressionStream('deflate') : null;
  w.offsets[id] = w.pos;
  w._emit(latin1(`${id} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${sm} 0 R${cs ? ' /Filter /FlateDecode' : ''} /Length ${len} 0 R >>\nstream\n`));
  let total = 0, alpha = null, writer = null, pump = null;
  const put = u8 => { w._emit(u8); total += u8.length; };
  if (cs) {
    writer = cs.writable.getWriter();
    const reader = cs.readable.getReader();
    pump = (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return; put(value); } })();
  }
  try {
    const band = bandRows(W);
    for (let y = 0; y < H; y += band) {
      if (signal?.aborted) throw abortError();
      const n = Math.min(band, H - y), px = await src.rows(y, n), rgb = new Uint8Array(W * n * 3);
      for (let i = 0, j = 0, k = 0; i < W * n; i++, j += 4, k += 3) {
        rgb[k] = px[j]; rgb[k + 1] = px[j + 1]; rgb[k + 2] = px[j + 2];
        if (px[j + 3] !== 255) (alpha ||= new Uint8Array(W * H).fill(255))[y * W + i] = px[j + 3];
      }
      if (writer) await writer.write(rgb); else put(rgb);
      tick(n);
    }
    if (writer) { await writer.close(); await pump; }
  } catch (e) { writer?.abort(e).catch(() => {}); pump?.catch(() => {}); throw e; }
  w._emit(latin1('\nendstream\nendobj\n'));
  w.obj(len, String(total));
  if (alpha) await putStream(w, sm, grayDict(W, H), alpha); else w.obj(sm, 'null');
  return id;
}

/** Writes the pages as one PDF. pages: [{ source, layout }] (layout from pageLayout). picture: 'jpeg' (encodeJpeg(source, quality,
 *  { signal, tick }) -> { bytes, alpha: Uint8Array | null } or null when it cannot) or 'lossless'. Returns { blob, notes }.
 *  progress(0..1); signal aborts with an AbortError. */
export async function writePicturePdf({ pages, picture = 'lossless', quality = 0.9, title = '', producer = 'HMP Paint', encodeJpeg = null, signal = null, progress = null, streamAbove = STREAM_ABOVE, date = new Date(), idHex = randomHex() } = {}) {
  if (!pages?.length) throw Object.assign(new Error('There is nothing to put on a page.'), { friendly: true });
  const notes = [], w = new PdfWriter({ version: '1.5' }), pagesId = w.alloc(), kids = [];
  const total = pages.reduce((s, p) => s + p.source.height, 0) || 1;
  let done = 0, jpegOff = false;
  const tick = n => { done += n; progress?.(Math.min(1, done / total)); };
  for (const { source: src, layout: L } of pages) {
    if (signal?.aborted) throw abortError();
    let img = 0;
    if (picture === 'jpeg' && encodeJpeg && !jpegOff) {
      const before = done, j = await encodeJpeg(src, quality, { signal, tick });
      if (!j?.bytes) { jpegOff = true; done = before; }   // this browser cannot make JPEG: exact pixels instead
      else if (!j.alpha) img = (await writeImageXObject(w, { bytes: j.bytes })).id;
      else {
        const head = parseJpeg(j.bytes), sm = w.alloc();
        await putStream(w, sm, grayDict(src.width, src.height), j.alpha);
        img = w.alloc();
        w.rawStream(img, `/Type /XObject /Subtype /Image /Width ${head.width} /Height ${head.height} /ColorSpace ${jpegSpace(head)} /BitsPerComponent 8${head.comps === 4 && head.adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : ''} /SMask ${sm} 0 R /Filter /DCTDecode`, j.bytes);
      }
    }
    if (!img) {
      if (src.width * src.height <= streamAbove) img = (await writeRgbaXObject(w, { width: src.width, height: src.height, data: await readAll(src, { signal, tick }) })).id;
      else img = await writeStreamedRgb(w, src, { signal, tick });
    }
    if (signal?.aborted) throw abortError();   // Cancel during the last band of a page
    const cid = w.alloc(), pid = w.alloc();
    await w.stream(cid, '', latin1(`q ${pdfNum(L.w)} 0 0 ${pdfNum(L.h)} ${pdfNum(L.x)} ${pdfNum(L.y)} cm /Im0 Do Q\n`));
    w.obj(pid, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pdfNum(L.pageW)} ${pdfNum(L.pageH)}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${cid} 0 R >>`);
    kids.push(pid);
  }
  if (jpegOff) notes.push('This browser cannot make JPEG pictures, so the PDF keeps exact pixels (a bigger file).');
  if (pages.some(p => p.layout.capped)) notes.push('The page would have been more than 200 inches wide, so a higher resolution was used.');
  w.obj(pagesId, `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  const cat = w.alloc(), info = w.alloc();
  w.obj(cat, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const d = pdfDate(date);
  w.obj(info, `<< ${title ? '/Title ' + pdfTextString(String(title)) + ' ' : ''}/Producer ${pdfTextString(producer)} /Creator ${pdfTextString(producer)} /CreationDate (${d}) /ModDate (${d}) >>`);
  progress?.(1);
  return { blob: w.finish(cat, info, idHex), notes };
}
