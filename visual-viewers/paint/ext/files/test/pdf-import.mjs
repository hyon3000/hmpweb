// PDF import (checklist 217): which pages open (this page, every page, from–to), their pixel sizes at a resolution, the smaller
// copy for a page too big for one picture, the memory budget for many pages (and its note), and real PDFs read with HMP's PDF.js:
// the pages and sizes of a PDF written by Paint's own PDF export (sizes come back exactly at the same dpi), a turned page, a
// password-protected PDF (wrong password, right one, Cancel, no way to ask), a damaged file. Drawing pages needs a canvas, so the
// pixels of opened pages are checked in the browser part.
import { choosePages, fitScale, planImport, pxSize, importNotes, openPdf, pageSize, MAX_SIDE, DPI_CHOICES } from '../pdf-render.mjs?v=0';
import pdfImport from '../pdf-import.mjs?v=0';
import { writePicturePdf, pageLayout, PAPER } from '../pdf-pages.mjs?v=0';
import { PdfWriter, latin1 } from '../../../../rebuild/pdf/pdf-writer.mjs?v=ead3f090';
import { withPdfjs, sourceOf } from './pdf-export.mjs?v=0';
import { headlessApp, image } from '../../colour/test/kit.mjs?v=0';

export default async function (t) {
  /* ---------- which pages ---------- */
  t.eq(choosePages(10, { mode: 'page', page: 3 }), [3], 'this page');
  t.eq([choosePages(10, { mode: 'page', page: 0 }), choosePages(10, { mode: 'page', page: 99 })], [[1], [10]], 'this page: kept inside the file');
  t.eq(choosePages(4, { mode: 'all' }), [1, 2, 3, 4], 'every page');
  t.eq(choosePages(10, { mode: 'range', from: 7, to: 4 }), [4, 5, 6, 7], 'from–to in either order');
  t.eq(choosePages(5, { mode: 'range', from: -3, to: 100 }), [1, 2, 3, 4, 5], 'from–to kept inside the file');
  t.eq(DPI_CHOICES, [72, 150, 300], 'resolutions offered: 72, 150, 300 (and custom)');

  /* ---------- sizes, the smaller copy and the budget ---------- */
  t.eq(pxSize([612, 792], 150), [1275, 1650], 'Letter at 150 dpi');
  t.eq(pxSize([PAPER.a4.w, PAPER.a4.h], 300), [2480, 3508], 'A4 at 300 dpi');
  let f = fitScale([{ n: 1, w: 1000, h: 1000 }, { n: 2, w: 30000, h: 1000 }], 32e6);
  t.ok(f.page.n === 2 && Math.abs(f.k - MAX_SIDE / 30000.5) < 1e-12, 'a page longer than 16384 px: scaled to fit the longest side');
  f = fitScale([{ n: 1, w: 8000, h: 8000 }], 32e6);
  t.near(f.k, Math.sqrt(32e6 / 8000.5 ** 2), 1e-12, 'a page with too many pixels: scaled to fit the pixel limit');
  t.eq(fitScale([{ n: 1, w: 100, h: 100 }], 32e6).k, 1, 'a page that fits: no smaller copy');
  t.eq(fitScale([{ n: 1, w: 8000, h: 4000 }], 32e6).k, 1, 'a page of exactly the pixel limit: no smaller copy');
  // a page whose size was rounded down (8000.4 x 6000.4 px -> 8000 x 6000) still fits after the smaller copy rounds down
  let worst = 0;
  for (const [wPt, hPt] of [[1920.096, 1440.096], [1920.119, 1440.119], [612, 792], [5000.3, 37.2], [3999.9, 4000.1]]) {
    for (const dpi of [150, 300, 600, 1200]) {
      const p1 = planImport({ sizes: [[wPt, hPt]], pages: [1], dpi }), fk = fitScale(p1.open, 32e6);
      if (fk.k >= 1) continue;
      const p2 = planImport({ sizes: [[wPt, hPt]], pages: [1], dpi, scale: fk.k });
      worst = Math.max(worst, p2.open[0].w * p2.open[0].h / 32e6, Math.max(p2.open[0].w, p2.open[0].h) / MAX_SIDE);
    }
  }
  t.ok(worst > 0.99 && worst <= 1, `a smaller copy always fits the pixel and side limits (largest ${worst.toFixed(6)} of the limit)`);
  const a4 = [PAPER.a4.w, PAPER.a4.h], letterWide = [792, 612];
  let plan = planImport({ sizes: [a4, a4, a4, a4, a4], pages: [1, 2, 3, 4, 5], dpi: 150, budget: 5e6 });
  t.eq([plan.open.map(p => p.n), plan.dropped], [[1, 2], [3, 4, 5]], 'budget: pages open in order while they fit');
  t.eq([plan.width, plan.height, plan.total], [1240, 1754, 2 * 1240 * 1754], 'budget: picture size and pixels of the opened pages');
  plan = planImport({ sizes: [a4, a4, a4, a4, a4], pages: [1, 2, 3, 4, 5], dpi: 150, scale: 0.5, budget: 5e6 });
  t.ok(plan.open.length === 5 && plan.dpi === 75 && Math.abs(plan.scale - 75 / 72) < 1e-12, 'a smaller copy: every page at half size, the resolution says 75 dpi');
  t.eq([plan.open[0].w, plan.open[0].h], [620, 876], 'a smaller copy: sizes rounded down, so it stays inside the limit (876.97 -> 876)');
  plan = planImport({ sizes: n => (n === 1 ? a4 : letterWide), pages: [1, 2], dpi: 72 });
  t.eq([plan.width, plan.height], [792, 842], 'pages of different sizes: the picture is big enough for each');
  // sizes not known yet: the plan names the first page whose size it needs; pages past the budget need none
  const few = []; few[0] = a4; few[1] = a4;
  plan = planImport({ sizes: few, pages: [1, 2, 3, 4, 5], dpi: 150, budget: 5e6 });
  t.ok(plan.missing === 3 && plan.open.length === 2, 'a page whose size is not known yet: the plan asks for it (page 3)');
  few[2] = a4; plan = planImport({ sizes: few, pages: [1, 2, 3, 4, 5], dpi: 150, budget: 5e6 });
  t.ok(!plan.missing && plan.dropped.join() === '3,4,5', 'pages after the budget need no size (4 and 5 never read)');
  plan = planImport({ sizes: [a4], pages: [1], dpi: 300, budget: 10 });
  t.ok(plan.open.length === 1 && !plan.dropped.length, 'budget smaller than one page: that page still opens (the size check asks first)');
  t.eq(importNotes({ numPages: 12, plan: { open: [{ n: 3 }], dropped: [] }, layers: false }), ['Opened page 3 of 12.'], 'note: which page of how many');
  t.eq(importNotes({ numPages: 1, plan: { open: [{ n: 1 }], dropped: [] }, layers: false }), [], 'a one-page file: no note');
  t.eq(importNotes({ numPages: 5, plan: { open: [{ n: 2 }, { n: 3 }], dropped: [4, 5] }, layers: true }),
    ['Each page is a layer, page 2 at the bottom.', 'Only pages 2–3 opened, so that Paint does not run out of memory. Choose a lower resolution or fewer pages to open the rest.'], 'notes: page order of the layers, and the pages that did not fit');

  /* ---------- real PDFs through HMP's PDF.js ---------- */
  const A = image(300, 200, (x, y) => [x % 256, y, 120, 255]), B = image(20, 30, () => [10, 20, 30, 255]);
  const made = await writePicturePdf({ pages: [{ source: sourceOf(A), layout: pageLayout(300, 200, { dpi: 150 }) }, { source: sourceOf(B), layout: pageLayout(20, 30, { size: 'a4' }) }], picture: 'lossless', title: 'Two pages' });
  const bytes = new Uint8Array(await made.blob.arrayBuffer());
  await withPdfjs(async () => {
    let d = await openPdf(new Blob([bytes]), { fileName: 'two.pdf' });
    t.eq(d.numPages, 2, 'a PDF from Paint\'s export: two pages');
    const s1 = await pageSize(d.pdf, 1), s2 = await pageSize(d.pdf, 2);
    t.near(s1, [144, 96], 1e-6, 'page 1 is 2 x 1.333 in');
    t.near(s2, a4, 1e-3, 'page 2 is A4');
    plan = planImport({ sizes: [s1, s2], pages: [1], dpi: 150 });
    t.eq([plan.open[0].w, plan.open[0].h], [300, 200], 'saved at 150 dpi and opened at 150 dpi: the same pixel size');
    await d.close();
    d = await openPdf(bytes.slice(), {});
    t.eq(d?.numPages, 2, 'opens from bytes too');
    await d.close();
    // a turned page (/Rotate 90): its size as it is shown
    const w = new PdfWriter(), pagesId = w.alloc(), pid = w.alloc(), cid = w.alloc(), cat = w.alloc();
    await w.stream(cid, '', latin1('0 0 1 rg 10 10 50 20 re f'));
    w.obj(pid, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 200 100] /Rotate 90 /Contents ${cid} 0 R >>`);
    w.obj(pagesId, `<< /Type /Pages /Kids [${pid} 0 R] /Count 1 >>`); w.obj(cat, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    d = await openPdf(w.finish(cat, 0), {});
    t.near(await pageSize(d.pdf, 1), [100, 200], 1e-9, 'a turned page: its size as shown');
    await d.close();
    // a password-protected PDF (HMP's own password writer)
    const { encryptPdf } = await import('../../../../password/pdf-encrypt.mjs');
    const enc = await encryptPdf(made.blob, 'secret'), locked = enc?.blob || enc, asked = [];
    d = await openPdf(locked, { fileName: 'locked.pdf', askPassword: async o => { asked.push([o.fileName, o.wrong]); return asked.length === 1 ? 'wrong' : 'secret'; } });
    t.eq(asked, [['locked.pdf', false], ['locked.pdf', true]], 'password: asked, told it was wrong, asked again');
    t.ok(d?.numPages === 2, 'password: the right one opens the file');
    await d?.close();
    t.eq(await openPdf(locked, { askPassword: async () => null }), null, 'password: Cancel opens nothing (no error)');
    await t.throws(() => openPdf(locked, {}), 'password but no way to ask: a friendly message', e => e.friendly && /password/.test(e.message));
    await t.throws(() => openPdf(new Blob([latin1('%PDF-1.4\nthis is not really a PDF\n')]), {}), 'a damaged file: a friendly message', e => e.friendly && /could not be read/.test(e.message));
    // a big file (over 32 MiB) is read in parts, only where PDF.js needs it
    const bw = new PdfWriter(), bPages = bw.alloc(), bPage = bw.alloc(), bc = bw.alloc(), bCat = bw.alloc(), filler = bw.alloc();
    bw.rawStream(filler, '', new Uint8Array(34 * 1024 * 1024));
    await bw.stream(bc, '', latin1('1 0 0 rg 0 0 50 50 re f'));
    bw.obj(bPage, `<< /Type /Page /Parent ${bPages} 0 R /MediaBox [0 0 300 150] /Contents ${bc} 0 R >>`);
    bw.obj(bPages, `<< /Type /Pages /Kids [${bPage} 0 R] /Count 1 >>`); bw.obj(bCat, `<< /Type /Catalog /Pages ${bPages} 0 R >>`);
    const big = bw.finish(bCat, 0); let read = 0;
    const spy = { size: big.size, name: 'big.pdf', slice: (a, b) => { read += b - a; return big.slice(a, b); }, arrayBuffer: () => { throw new Error('read whole'); } };
    d = await openPdf(spy, {});
    t.ok(d?.numPages === 1, 'a big file opens through range reads');
    t.near(await pageSize(d.pdf, 1), [300, 150], 1e-9, 'a big file: its page size');
    t.ok(read < 8 * 1024 * 1024, `a big file is not read whole (${(read / 1048576).toFixed(1)} of ${(big.size / 1048576).toFixed(1)} MiB read)`);
    await d.close();
    const ac = new AbortController(); ac.abort();
    await t.throws(() => openPdf(bytes.slice(), { signal: ac.signal }), 'Cancel while reading: stops', e => e.name === 'AbortError');
  });

  /* ---------- the feature in Paint ---------- */
  const app = headlessApp([pdfImport]), fmt = app.ext.format('pdf', 'open');
  t.ok(fmt && fmt.spec.id === 'files.pdf-open' && fmt.spec.name === 'PDF document', 'File > Open reads PDF documents');
  t.ok(app.ext.openExtensions().includes('.pdf'), 'Open, drop and Paste from file accept .pdf');
}
