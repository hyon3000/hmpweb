// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Cheap "does this PDF look scanned?" check: samples up to 6 pages spread through the document, one at a time.
// A page counts as scanned when it has (almost) no text AND one large picture (>= 60 % of the page) or hardly any vector drawing.
// Cost is bounded by the sample, never by the page count. Cancellable through the AbortSignal.
const MIN_CHARS = 8;
/** pdf: a pdf.js PDFDocumentProxy; pdfjs: the pdf.js library object (for OPS). Returns {scanned, sampled, scannedPages, total}. */
export async function looksScanned(pdf, pdfjs, { signal, maxSamples = 6 } = {}) {
  const n = pdf.numPages, OPS = pdfjs.OPS;
  const picks = new Set();
  for (let k = 0; k < Math.min(maxSamples, n); k++) picks.add(Math.min(n, 1 + Math.floor(((k + 0.5) / Math.min(maxSamples, n)) * n)));
  let scannedPages = 0, sampled = 0, textPages = 0;
  for (const pn of picks) {
    signal?.throwIfAborted();
    let page;
    try { page = await pdf.getPage(pn); } catch { continue; }
    try {
      sampled++;
      const [x0, y0, x1, y1] = page.view, area = Math.max(1, (x1 - x0) * (y1 - y0));
      const tc = await page.getTextContent();
      let chars = 0; for (const it of tc.items) if (typeof it.str === 'string') chars += it.str.replace(/\s+/g, '').length;
      if (chars >= MIN_CHARS) { textPages++; continue; }
      signal?.throwIfAborted();
      const ol = await page.getOperatorList();
      let big = 0, paths = 0; const stack = []; let m = [1, 0, 0, 1, 0, 0];
      const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
      for (let i = 0; i < ol.fnArray.length; i++) {
        const f = ol.fnArray[i];
        if (f === OPS.save) stack.push(m); else if (f === OPS.restore) m = stack.pop() || m;
        else if (f === OPS.transform) m = mul(m, ol.argsArray[i]);
        else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject || f === OPS.paintImageMaskXObject) { const a = Math.abs(m[0] * m[3] - m[1] * m[2]); if (a / area >= 0.6) big++; }
        else if (f === OPS.constructPath || f === OPS.fill || f === OPS.stroke) paths++;
      }
      if (big >= 1 || paths < 4) scannedPages++; // a page that is one big picture, or blank-ish with no text
    } finally { page.cleanup?.(); }
  }
  return { scanned: sampled > 0 && scannedPages * 2 > sampled, sampled, scannedPages, total: n };
}
