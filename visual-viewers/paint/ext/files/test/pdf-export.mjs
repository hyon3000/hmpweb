// PDF export (checklist 216): page sizes (dpi, A4, Letter, the 200-inch limit), pictures in exact pixels (small, and big ones
// compressed band by band) and as JPEG, soft masks for transparency, several pages, the cross-reference table checked object by
// object, and every file read back with HMP's own PDF.js (pages, sizes, title, the decoded pixels). The Save as PDF window is
// driven through a stand-in dialog: one page per layer (top first), A4, lossless; the choices are remembered; Cancel saves nothing.
import { PAPER, MARGIN, MAX_PAGE, pageLayout, writePicturePdf } from '../pdf-pages.mjs?v=0';
import pdfExport, { pageUnits } from '../pdf-export.mjs?v=0';
import { headlessApp, apiOf, image } from '../../colour/test/kit.mjs?v=0';

const latin = new TextDecoder('latin1');
// an 8 x 6 JPEG of one colour (200, 40, 60), made with Pillow (quality 95, no chroma subsampling)
export const JPEG_8x6 = Uint8Array.from(atob('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAGAAgDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5nr87P9OD/9k='), c => c.charCodeAt(0));

/** The objects of a PDF found through its cross-reference table: { objs: Map(number -> text), trailer }. Throws when startxref,
 *  the table or any offset is wrong (every in-use entry must point at "N 0 obj"). */
export function pdfObjects(bytes) {
  const s = latin.decode(bytes), m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(s);
  if (!m) throw new Error('no startxref at the end');
  const at = +m[1], head = /^xref\n0 (\d+)\n/.exec(s.slice(at, at + 40));
  if (!head) throw new Error('startxref does not point at an xref table');
  const n = +head[1], objs = new Map();
  let p = at + head[0].length;
  for (let i = 0; i < n; i++, p += 20) {
    const e = /^(\d{10}) (\d{5}) ([nf]) \n$/.exec(s.slice(p, p + 20));
    if (!e) throw new Error('bad xref entry ' + i);
    if (e[3] !== 'n') continue;
    const off = +e[1];
    if (!s.startsWith(i + ' 0 obj', off)) throw new Error(`xref entry ${i} points at offset ${off}, which is not "${i} 0 obj"`);
    objs.set(i, s.slice(off, s.indexOf('endobj', off)));
  }
  const tr = /^trailer\s*<<(.*?)>>\s*startxref/s.exec(s.slice(p));
  if (!tr) throw new Error('no trailer after the table');
  if (+(/\/Size (\d+)/.exec(tr[1])?.[1]) !== n) throw new Error('trailer /Size differs from the table');
  return { objs, trailer: tr[1] };
}
const pageObjs = objs => [...objs.values()].filter(b => /\/Type \/Page\b(?!s)/.test(b));
const imageObjs = objs => [...objs.entries()].filter(([, b]) => /\/Subtype \/Image/.test(b)).map(([id, b]) => ({ id, head: b.slice(0, b.indexOf('stream')) }));
const ref = (head, key) => +(new RegExp('/' + key + ' (\\d+) 0 R').exec(head)?.[1] || 0);
const mediaBox = b => /\/MediaBox \[([^\]]+)\]/.exec(b)[1].trim().split(/\s+/).map(Number);

// HMP's PDF.js in Node: the browser build needs three placeholder globals while it loads and reads; they are taken away again
// afterwards so the other tests see Node as it is.
let lib = null;
export async function withPdfjs(fn) {
  const added = ['DOMMatrix', 'ImageData', 'Path2D'].filter(k => !(k in globalThis));
  for (const k of added) globalThis[k] = class {};
  try {
    await import('../../../../pdfjs-compat.mjs');
    lib ||= await (await import('../../../../rebuild/pdf/pdf-rebuild.mjs?v=91b5e94b')).loadPdfjs();
    return await fn(lib);
  } finally { for (const k of added) delete globalThis[k]; }
}
/** Reads a PDF with PDF.js: { numPages, info, pages: [{ view, transform, images: [{ width, height, data RGBA }] }] }. */
export async function readPdf(pdfjs, bytes) {
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0, isOffscreenCanvasSupported: false, isImageDecoderSupported: false });
  try {
    const doc = await task.promise, names = {};
    for (const k in pdfjs.OPS) names[pdfjs.OPS[k]] = k;
    const out = { numPages: doc.numPages, info: (await doc.getMetadata()).info, pages: [] };
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), ol = await page.getOperatorList(), images = [];
      let transform = null;
      for (let i = 0; i < ol.fnArray.length; i++) {
        const op = names[ol.fnArray[i]];
        if (op === 'transform') transform = ol.argsArray[i];
        if (op !== 'paintImageXObject') continue;
        const o = await new Promise(r => page.objs.get(ol.argsArray[i][0], r));
        let data = o.data;
        if (o.kind === 2) { data = new Uint8ClampedArray(o.width * o.height * 4); for (let p = 0, q = 0; p < data.length; p += 4, q += 3) { data[p] = o.data[q]; data[p + 1] = o.data[q + 1]; data[p + 2] = o.data[q + 2]; data[p + 3] = 255; } }
        images.push({ width: o.width, height: o.height, kind: o.kind, data });
      }
      out.pages.push({ view: page.view, transform, images });
    }
    return out;
  } finally { await task.destroy(); }
}
export const sourceOf = img => ({ width: img.width, height: img.height, rows: async (y, n) => img.data.subarray(y * img.width * 4, (y + n) * img.width * 4) });
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
const fakeCanvas = img => ({ width: img.width, height: img.height, getContext: () => ({ getImageData: (x, y, w, h) => ({ width: w, height: h, data: img.data.slice((y * img.width) * 4, (y + h) * img.width * 4) }) }) });

export default async function (t) {
  /* ---------- page sizes ---------- */
  let L = pageLayout(600, 400, { size: 'picture', dpi: 300 });
  t.near([L.pageW, L.pageH, L.x, L.y, L.w, L.h, L.dpi], [144, 96, 0, 0, 144, 96, 300], 1e-9, 'picture size at 300 dpi: 600 x 400 px is 2 x 1.333 in');
  t.ok(!L.capped && L.landscape, 'picture size: not capped, wide');
  L = pageLayout(400, 600, { size: 'a4' });
  t.near([L.pageW, L.pageH], [PAPER.a4.w, PAPER.a4.h], 1e-9, 'A4 portrait for a tall picture');
  t.near(L.h, PAPER.a4.h - 2 * MARGIN, 1e-6, 'A4: the tall picture fills the height inside the margins');
  t.near([L.x, L.y], [(PAPER.a4.w - L.w) / 2, MARGIN], 1e-6, 'A4: centred');
  t.near(L.w / L.h, 400 / 600, 1e-9, 'A4: proportions kept');
  L = pageLayout(900, 300, { size: 'letter' });
  t.near([L.pageW, L.pageH, L.x, L.y, L.w, L.h], [792, 612, 36, 186, 720, 240], 1e-9, 'Letter landscape for a wide picture, centred with half-inch margins');
  t.near(L.dpi, 90, 1e-9, 'Letter: the resolution the picture gets (900 px over 10 in)');
  L = pageLayout(100000, 10, { size: 'picture', dpi: 72 });
  t.ok(L.capped && L.pageW === MAX_PAGE && L.dpi === 500, 'a page over 200 inches: the resolution is raised to fit (' + L.dpi + ' dpi)');

  /* ---------- exact pixels, small pictures, two pages ---------- */
  const A = image(13, 7, (x, y) => [x * 19, y * 30, (x * y * 7) & 255, (x + y) % 3 ? 255 : x * 20]);
  const B = image(5, 9, (x, y) => [250 - x * 40, y * 25, 77, 255]);
  const LA = pageLayout(13, 7, { size: 'picture', dpi: 150 }), LB = pageLayout(5, 9, { size: 'a4' });
  const ticks = [];
  let r = await writePicturePdf({ pages: [{ source: sourceOf(A), layout: LA }, { source: sourceOf(B), layout: LB }], picture: 'lossless', title: 'Zeichnung – Ü', progress: v => ticks.push(v), idHex: '00112233445566778899aabbccddeeff' });
  let bytes = new Uint8Array(await r.blob.arrayBuffer());
  t.ok(r.blob.type === 'application/pdf' && latin.decode(bytes.subarray(0, 8)).startsWith('%PDF-1.'), 'lossless: a PDF file');
  let P = pdfObjects(bytes);
  t.ok(P.objs.size > 0, 'lossless: cross-reference table valid, every object where the table says');
  t.ok(/\/Root \d+ 0 R/.test(P.trailer) && /\/Info \d+ 0 R/.test(P.trailer) && /\/ID \[<00112233/.test(P.trailer), 'lossless: trailer with Root, Info and ID');
  let pg = pageObjs(P.objs), im = imageObjs(P.objs);
  t.eq(pg.length, 2, 'lossless: two page objects');
  t.near(mediaBox(pg[0]), [0, 0, LA.pageW, LA.pageH], 0.001, 'lossless: page 1 MediaBox is the picture at 150 dpi');
  t.near(mediaBox(pg[1]), [0, 0, PAPER.a4.w, PAPER.a4.h], 0.001, 'lossless: page 2 MediaBox is A4');
  const rgbImages = im.filter(x => /\/DeviceRGB/.test(x.head));
  t.eq(rgbImages.length, 2, 'lossless: two colour pictures');
  t.ok(rgbImages.every(x => /\/FlateDecode/.test(x.head) && !/DCTDecode/.test(x.head)), 'lossless: pictures compressed with Flate, not JPEG');
  t.ok(ref(rgbImages[0].head, 'SMask') > 0 && /\/DeviceGray/.test(P.objs.get(ref(rgbImages[0].head, 'SMask'))), 'lossless: the transparent picture has a soft mask');
  t.ok(!/\/SMask/.test(rgbImages[1].head), 'lossless: the opaque picture has no soft mask');
  t.ok(ticks.length > 1 && ticks.every((v, i) => !i || v >= ticks[i - 1]) && ticks.at(-1) === 1, 'lossless: progress goes up to 1');
  await withPdfjs(async pdfjs => {
    const d = await readPdf(pdfjs, bytes);
    t.eq(d.numPages, 2, 'PDF.js reads two pages');
    t.near(d.pages[0].view, [0, 0, LA.pageW, LA.pageH], 0.001, 'PDF.js: page 1 size');
    t.near(d.pages[1].view, [0, 0, PAPER.a4.w, PAPER.a4.h], 0.001, 'PDF.js: page 2 size');
    t.eq(d.info.Title, 'Zeichnung – Ü', 'PDF.js: title (not Latin-1) from the file name');
    t.eq(d.info.Producer, 'HMP Paint', 'PDF.js: producer HMP Paint');
    t.ok(d.pages[0].images.length === 1 && same(d.pages[0].images[0].data, A.data), 'PDF.js: page 1 decodes to exactly the pixels, transparency included');
    t.ok(d.pages[1].images.length === 1 && same(d.pages[1].images[0].data, B.data), 'PDF.js: page 2 decodes to exactly the pixels');
    t.near(d.pages[1].transform, [LB.w, 0, 0, LB.h, LB.x, LB.y], 0.001, 'PDF.js: the A4 picture is placed fitted and centred');
  });

  /* ---------- exact pixels, big pictures: compressed band by band ---------- */
  const C = image(40, 30, (x, y) => [x * 6, y * 8, 128, y < 10 ? 255 : (x * 7 + y) & 255]);
  const D = image(31, 17, (x, y) => [x * 8, 255 - y * 15, (x ^ y) * 4, 255]);
  r = await writePicturePdf({ pages: [{ source: sourceOf(C), layout: pageLayout(40, 30, { dpi: 72 }) }, { source: sourceOf(D), layout: pageLayout(31, 17, { size: 'letter' }) }], picture: 'lossless', streamAbove: 10 });
  bytes = new Uint8Array(await r.blob.arrayBuffer());
  P = pdfObjects(bytes); im = imageObjs(P.objs).filter(x => /\/DeviceRGB/.test(x.head));
  t.ok(im.length === 2 && im.every(x => /\/Length \d+ 0 R/.test(x.head) && /\/FlateDecode/.test(x.head)), 'streamed: both pictures compressed while read, with the length written after');
  const smC = ref(im[0].head, 'SMask'), smD = ref(im[1].head, 'SMask');
  t.ok(/\/DeviceGray/.test(P.objs.get(smC) || ''), 'streamed: the transparent picture gets its soft mask');
  t.ok(/^\d+ 0 obj\nnull\s*$/.test(P.objs.get(smD) || ''), 'streamed: the opaque picture\'s soft mask is a null object (the same as none)');
  const lenC = +(/^\d+ 0 obj\n(\d+)/.exec(P.objs.get(ref(im[0].head, 'Length')))?.[1]);
  const bodyC = P.objs.get(im[0].id), streamLen = bodyC.length - bodyC.indexOf('stream\n') - 'stream\n'.length - '\nendstream\n'.length;
  t.eq(lenC, streamLen, 'streamed: the written length is the stream\'s length');
  await withPdfjs(async pdfjs => {
    const d = await readPdf(pdfjs, bytes);
    t.ok(d.numPages === 2 && same(d.pages[0].images[0].data, C.data), 'streamed: PDF.js decodes the transparent picture exactly');
    t.ok(same(d.pages[1].images[0].data, D.data), 'streamed: PDF.js decodes the opaque picture exactly (null soft mask ignored)');
  });

  /* ---------- JPEG pictures, soft mask kept ---------- */
  const E = image(8, 6, (x, y) => [200, 40, 60, y < 3 ? 255 : x * 30]);
  const calls = [];
  const encodeJpeg = async (src, q, { tick }) => { calls.push([src.width, src.height, q]); const px = await src.rows(0, src.height); let alpha = null; for (let i = 0; i < src.width * src.height; i++) if (px[i * 4 + 3] !== 255) (alpha ||= new Uint8Array(src.width * src.height).fill(255))[i] = px[i * 4 + 3]; tick(src.height); return { bytes: JPEG_8x6, alpha }; };
  const F = image(8, 6, () => [200, 40, 60, 255]);
  r = await writePicturePdf({ pages: [{ source: sourceOf(E), layout: pageLayout(8, 6, { dpi: 96 }) }, { source: sourceOf(F), layout: pageLayout(8, 6, { dpi: 96 }) }], picture: 'jpeg', quality: 0.8, encodeJpeg });
  bytes = new Uint8Array(await r.blob.arrayBuffer());
  P = pdfObjects(bytes); im = imageObjs(P.objs).filter(x => /\/DeviceRGB/.test(x.head));
  t.eq(calls, [[8, 6, 0.8], [8, 6, 0.8]], 'JPEG: the encoder gets each page and the quality');
  t.ok(im.length === 2 && im.every(x => /\/DCTDecode/.test(x.head)), 'JPEG: both pictures are JPEG (DCTDecode)');
  t.ok(ref(im[0].head, 'SMask') > 0 && !/\/SMask/.test(im[1].head), 'JPEG: a soft mask only for the picture with transparency');
  t.ok(r.notes.length === 0, 'JPEG: no notes');
  await withPdfjs(async pdfjs => {
    const d = await readPdf(pdfjs, bytes), e = d.pages[0].images[0], f = d.pages[1].images[0];
    let alphaOk = true, colourOk = true;
    for (let i = 0; i < 48; i++) { if (e.data[i * 4 + 3] !== E.data[i * 4 + 3]) alphaOk = false; for (const [k, v] of [[0, 200], [1, 40], [2, 60]]) if (Math.abs(e.data[i * 4 + k] - v) > 6 || Math.abs(f.data[i * 4 + k] - v) > 6) colourOk = false; }
    t.ok(alphaOk, 'JPEG: PDF.js gives back the exact transparency from the soft mask');
    t.ok(colourOk && f.data.every((v, i) => i % 4 !== 3 || v === 255), 'JPEG: PDF.js decodes the colours (within JPEG error), the opaque page stays opaque');
  });
  // no JPEG encoder in this browser: exact pixels and a note
  r = await writePicturePdf({ pages: [{ source: sourceOf(A), layout: LA }], picture: 'jpeg', encodeJpeg: async () => null });
  P = pdfObjects(new Uint8Array(await r.blob.arrayBuffer()));
  t.ok(imageObjs(P.objs).every(x => !/DCTDecode/.test(x.head)) && /cannot make JPEG/.test(r.notes.join(' ')), 'JPEG not available: exact pixels instead, with a note');

  /* ---------- Cancel and nothing to save ---------- */
  const ac = new AbortController(); ac.abort();
  await t.throws(() => writePicturePdf({ pages: [{ source: sourceOf(A), layout: LA }], signal: ac.signal }), 'cancelled before the start: stops', e => e.name === 'AbortError');
  const ac2 = new AbortController();
  await t.throws(() => writePicturePdf({ pages: [{ source: { width: 40, height: 30, rows: async (y, n) => { ac2.abort(); return C.data.subarray(y * 160, (y + n) * 160); } }, layout: LA }], streamAbove: 10, signal: ac2.signal }), 'cancelled while compressing: stops', e => e.name === 'AbortError');
  await t.throws(() => writePicturePdf({ pages: [] }), 'no pages: a friendly message', e => e.friendly && /nothing/.test(e.message));

  /* ---------- the feature in Paint ---------- */
  const typeFeature = { id: 'test.adjust-type', name: 'test', setup(p) { p.addLayerType({ type: 'test.adjust', pixels: false, draw() {} }); } };
  const app = headlessApp([pdfExport, typeFeature], { w: 30, h: 20 }), api = apiOf(app, 'files.pdf-export');
  const fmt = app.ext.format('pdf', 'save');
  t.ok(fmt && fmt.spec.id === 'files.pdf-save' && fmt.spec.name === 'PDF document' && fmt.spec.mime === 'application/pdf' && !fmt.spec.layered, 'Save as offers "PDF document" (also for Copy the selection to a file)');
  const d0 = app.doc, mk = (name, fn, o = {}) => Object.assign(api.createLayer(30, 20, { name, data: image(30, 20, fn).data }), o);
  d0.layers = [
    mk('Background', () => [255, 255, 255, 255]),
    mk('Red', x => x < 15 ? [220, 0, 0, 255] : [0, 0, 0, 0]),
    mk('Clipped', () => [0, 0, 255, 128], { clip: true }),
    mk('Hidden', () => [0, 255, 0, 255], { visible: false }),
    mk('Adjust', () => [0, 0, 0, 0], { ext: { type: 'test.adjust' } }),
    mk('Green', (x, y) => y < 10 ? [0, 160, 0, 200] : [0, 0, 0, 0]),
  ];
  const U = pageUnits(api);
  t.eq(U.units.map(u => u.map(l => l.name)), [['Background'], ['Red', 'Clipped'], ['Green']], 'pages per layer: visible layers, each with the layers clipped to it, hidden ones left out');
  t.eq(U.skipped, 1, 'pages per layer: the adjustment layer has no page');
  // Copy the selection to a file: one page from the canvas, no window
  api.settings.set('picture', 'lossless'); api.settings.set('size', 'picture'); api.settings.set('dpi', 200);
  const sel = image(12, 8, (x, y) => [x * 20, y * 30, 90, 255]);
  api.dialog = () => { throw new Error('no window may open for Copy to file'); };
  r = await fmt.save({ canvas: fakeCanvas(sel) });
  bytes = new Uint8Array(await r.blob.arrayBuffer()); P = pdfObjects(bytes);
  t.ok(pageObjs(P.objs).length === 1, 'Copy to file: one page');
  t.near(mediaBox(pageObjs(P.objs)[0]), [0, 0, 12 * 72 / 200, 8 * 72 / 200], 0.001, 'Copy to file: the remembered 200 dpi');
  await withPdfjs(async pdfjs => { const d = await readPdf(pdfjs, bytes); t.ok(same(d.pages[0].images[0].data, sel.data), 'Copy to file: the selection exactly'); t.eq(d.info.Title, 'Untitled', 'Copy to file: the title is the file name without its extension'); });
  api.settings.set('picture', 'jpeg');
  r = await fmt.save({ canvas: fakeCanvas(sel) });
  t.ok(/cannot make JPEG/.test(r.notes.join(' ')), 'no canvas JPEG encoder here (Node): exact pixels with a note');
  // the window: one page per layer, top layer first, A4, lossless
  const walk = (el, out = []) => { if (el && el.nodeType === 1) { out.push(el); for (const k of el.children) walk(k, out); } return out; };
  const byLabel = (body, label) => walk(body).find(e => e.attrs?.['aria-label'] === label);
  let seen = null;
  api.dialog = (title, { body }) => {
    seen = title;
    const set = (label, v) => { const e = byLabel(body, label); if (!e) throw new Error('no control ' + label); if (e.attrs.type === 'radio' || e.attrs.type === 'checkbox') e.checked = v; else e.value = v; };
    set('One page: the picture as shown', false); set('One page per layer', true); set('Page order', 'top');
    set('JPEG (smaller file)', false); set('Lossless (exact pixels)', true);
    set('Picture size', false); set('A4', true);
    return { dlg: null, close() {}, result: Promise.resolve('ok') };
  };
  api.renderCanvas = (rect, { layers } = {}) => fakeCanvas(api.composite(rect, { layers }));
  r = await fmt.save({});
  t.eq(seen, 'Save as PDF', 'the options window is "Save as PDF"');
  bytes = new Uint8Array(await r.blob.arrayBuffer()); P = pdfObjects(bytes); pg = pageObjs(P.objs);
  t.eq(pg.length, 3, 'one page per layer: three pages');
  t.ok(pg.every(b => Math.abs(mediaBox(b)[2] - PAPER.a4.h) < 0.001 && Math.abs(mediaBox(b)[3] - PAPER.a4.w) < 0.001), 'one page per layer: A4 turned for the wide picture');
  t.ok(/one for each visible layer \(top layer first\)/.test(r.notes.join(' ')) && /Adjustment layers have no page/.test(r.notes.join(' ')), 'one page per layer: notes say so');
  await withPdfjs(async pdfjs => {
    const d = await readPdf(pdfjs, bytes), want = U.units.slice().reverse().map(u => api.composite({ x: 0, y: 0, w: 30, h: 20 }, { layers: u }).data);
    t.ok(d.pages.length === 3 && d.pages.every((p, i) => same(p.images[0].data, want[i])), 'one page per layer: each page is its layer as it looks, top layer first');
  });
  t.eq(['pages', 'order', 'picture', 'size'].map(k => api.settings.get(k)), ['layers', 'top', 'lossless', 'a4'], 'the choices are remembered');
  api.dialog = () => ({ dlg: null, close() {}, result: Promise.resolve('cancel') });
  t.eq(await fmt.save({}), null, 'Cancel: nothing is saved');
  // every layer hidden, then pages per layer: a friendly message
  for (const l of d0.layers) l.visible = false;
  api.dialog = (title, { body }) => { byLabel(body, 'One page per layer').checked = true; byLabel(body, 'One page: the picture as shown').checked = false; return { dlg: null, close() {}, result: Promise.resolve('ok') }; };
  r = await fmt.save({}).then(() => null, e => e);
  t.ok(r?.friendly && /no visible layers/.test(r.message), 'pages per layer with every layer hidden: a friendly message');
}
