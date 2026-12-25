// HMP picture scanner for PDF (family "pdf" of docs/picture-editing.md): finds the pictures a PDF page shows, from PDF.js' operator list of
// the page that the viewer already holds. The writer (rebuild/pdf/pdf-pictures.mjs, walkPage in pdf-paints.mjs) finds the same paint in the
// file with the id "<page>:<k>:<w>x<h>": k counts the image paints of the page in painting order (forms entered at their Do, image masks counted).
import { imageShown, userToShown, mul, apply, IDENT } from '../rebuild/pdf/pdf-paints.mjs?v=a1cdf2f6';
import { pageGeometry } from '../rebuild/pdf/pdf-pictures.mjs?v=d75dced2';

const MIN_PT = 6;   // about 8 px: smaller things are decorations
export const supports = (ext, container) => /^pdf$/i.test(ext || '') && !!container?.querySelector?.('iframe');

// ---------------------------------------------------------------- operator list -> paints
const isRectPath = (buf, mm) => { // moveTo + lineTo only, every point a corner of the path's bounding box
  if (!buf || !mm) return false; const [x0, y0, x1, y1] = mm, tx = 1e-3 * Math.max(1, x1 - x0), ty = 1e-3 * Math.max(1, y1 - y0); let n = 0;
  for (let i = 0; i < buf.length;) {
    const op = buf[i++];
    if (op === 0 || op === 1) { const x = buf[i++], y = buf[i++]; n++; if (!((Math.abs(x - x0) < tx || Math.abs(x - x1) < tx) && (Math.abs(y - y0) < ty || Math.abs(y - y1) < ty))) return false; }
    else if (op === 4) { /* close */ } else return false;
  }
  return n >= 4 && n <= 5;
};
const rectIn = (ctm, mm) => { // rectangle (user space of ctm) -> axis-aligned rectangle in page user space, or null when the ctm turns it
  if (!(Math.abs(ctm[1]) < 1e-6 && Math.abs(ctm[2]) < 1e-6) && !(Math.abs(ctm[0]) < 1e-6 && Math.abs(ctm[3]) < 1e-6)) return null;
  const a = apply(ctm, mm[0], mm[1]), b = apply(ctm, mm[2], mm[3]); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
};
const meet = (c, r) => (c === 'x' || r === 'x' || r === null) ? 'x' : !c ? r : [Math.max(c[0], r[0]), Math.max(c[1], r[1]), Math.min(c[2], r[2]), Math.min(c[3], r[3])];

/** { fnArray, argsArray } of PDF.js -> [{ k, ctm, clip: null | [x0,y0,x1,y1] | 'x'(a clip that is not a rectangle), objId?, inline?, w, h, mask, skip }] in painting order. */
export function paintsFromOps(ol, OPS) {
  const out = [], st = []; let ctm = IDENT, clip = null, pending = false, k = 0, tmode = 0;
  // approximate boxes of the visible glyphs (render modes 3 = invisible OCR text and 7 = clip only never count), in page user space, with their place in painting order
  let tm = IDENT, tlm = IDENT, fs = 10, lead = 0, seq = 0; const glyphs = [];
  const moveText = (tx, ty) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; };
  const showGlyphs = (arr) => {
    let adv = 0;
    for (const g of arr || []) { if (typeof g === 'number') adv -= g * fs / 1000; else if (g && g.isSpace !== undefined || g?.width !== undefined) adv += (g.width ?? 500) * fs / 1000; else adv += fs * 0.5; }
    if (tmode !== 3 && tmode !== 7 && adv > 0) {
      const M = mul(tm, ctm), c = [[0, -0.2 * fs], [adv, -0.2 * fs], [adv, 0.8 * fs], [0, 0.8 * fs]].map(([x, y]) => apply(M, x, y));
      glyphs.push({ n: seq++, x0: Math.min(...c.map(q => q[0])), y0: Math.min(...c.map(q => q[1])), x1: Math.max(...c.map(q => q[0])), y1: Math.max(...c.map(q => q[1])) });
    }
    tm = mul([1, 0, 0, 1, adv, 0], tm);
  };
  const push = (o) => out.push({ k: k++, ctm, clip, n: seq++, ...o });
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    switch (fn) {
      case OPS.save: st.push([ctm, clip, tmode]); break;
      case OPS.restore: if (st.length) [ctm, clip, tmode] = st.pop(); break;
      case OPS.setTextRenderingMode: tmode = a?.[0] | 0; break;
      case OPS.beginText: tm = tlm = IDENT; break;
      case OPS.setFont: fs = Math.abs(+a?.[1]) || fs; break;
      case OPS.setLeading: lead = +a?.[0] || 0; break;
      case OPS.setTextMatrix: tm = tlm = a; break;
      case OPS.moveText: moveText(a[0], a[1]); break;
      case OPS.setLeadingMoveText: lead = -a[1]; moveText(a[0], a[1]); break;
      case OPS.nextLine: moveText(0, -lead); break;
      case OPS.showText: showGlyphs(a?.[0]); break;
      case OPS.showSpacedText: showGlyphs(a?.[0]); break;
      case OPS.nextLineShowText: moveText(0, -lead); showGlyphs(a?.[0]); break;
      case OPS.nextLineSetSpacingShowText: moveText(0, -lead); showGlyphs(a?.[2]); break;
      case OPS.transform: ctm = mul(a, ctm); break;
      case OPS.paintFormXObjectBegin: st.push([ctm, clip, tmode]); if (a?.[0]) ctm = mul(a[0], ctm); if (a?.[1]) { const r = rectIn(ctm, [a[1][0], a[1][1], a[1][2], a[1][3]]); clip = meet(clip, r); } break;
      case OPS.paintFormXObjectEnd: if (st.length) [ctm, clip, tmode] = st.pop(); break;
      case OPS.clip: case OPS.eoClip: pending = true; break;
      case OPS.constructPath:
        if (pending) { pending = false; const buf = a[1]?.[0], mm = a[2]; clip = meet(clip, isRectPath(buf, mm) ? rectIn(ctm, mm) : null); }
        break;
      case OPS.paintImageXObject: push({ objId: a[0], w: a[1], h: a[2], mask: false }); break;
      case OPS.paintInlineImageXObject: push({ inline: a[0], w: a[0]?.width, h: a[0]?.height, mask: false }); break;
      case OPS.paintImageMaskXObject: push({ w: a[0]?.width, h: a[0]?.height, mask: true }); break;
      case OPS.paintSolidColorImageMask: push({ w: 0, h: 0, mask: true }); break;
      // groups and repeats that PDF.js made out of several paints: counted, not offered
      case OPS.paintImageXObjectRepeat: case OPS.paintImageMaskXObjectRepeat: for (let n = a[a.length - 1].length / 2; n > 0; n--) push({ w: 0, h: 0, mask: true, skip: true }); break;
      case OPS.paintInlineImageXObjectGroup: for (let n = a[1].length; n > 0; n--) push({ w: 0, h: 0, mask: true, skip: true }); break;
      case OPS.paintImageMaskXObjectGroup: for (let n = a[0].length; n > 0; n--) push({ w: 0, h: 0, mask: true, skip: true }); break;
      default: break;
    }
  }
  // overText (contract item 18): some visible glyph painted BEFORE the picture overlaps it, and none painted AFTER it does
  const hit = (g, b) => Math.min(g.x1, b[2]) - Math.max(g.x0, b[0]) > 0.5 && Math.min(g.y1, b[3]) - Math.max(g.y0, b[1]) > 0.5;
  if (glyphs.length) for (const p of out) {
    if (p.mask || p.skip) continue;
    const c = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => apply(p.ctm, x, y)), b = [Math.min(...c.map(q => q[0])), Math.min(...c.map(q => q[1])), Math.max(...c.map(q => q[0])), Math.max(...c.map(q => q[1]))];
    if (Array.isArray(p.clip)) { b[0] = Math.max(b[0], p.clip[0]); b[1] = Math.max(b[1], p.clip[1]); b[2] = Math.min(b[2], p.clip[2]); b[3] = Math.min(b[3], p.clip[3]); }
    let before = false, after = false; for (const g of glyphs) if (hit(g, b)) { if (g.n < p.n) before = true; else after = true; }
    if (before && !after) p.over = true;
  }
  return out;
}

const OFF = { move: false, resize: false, crop: false, z: false, delete: false, copy: false };
/** paints -> Existing[] for one page (without image()). g = pageGeometry of the page. */
export function existingFromPaints(paints, g, pageIndex) {
  const out = [];
  for (const p of paints) {
    if (p.mask || p.skip || !(p.w > 0) || !(p.h > 0)) continue;
    const F = imageShown(g, p.ctm); if (!(F.w > 0) || !(F.h > 0)) continue;
    let V = { x: F.x, y: F.y, w: F.w, h: F.h }, unknownClip = false;
    if (p.clip === 'x') unknownClip = true;
    else if (p.clip) {
      const c = [[p.clip[0], p.clip[1]], [p.clip[2], p.clip[3]]].map(([x, y]) => userToShown(g, x, y)), x0 = Math.max(F.x, Math.min(c[0][0], c[1][0])), y0 = Math.max(F.y, Math.min(c[0][1], c[1][1])), x1 = Math.min(F.x + F.w, Math.max(c[0][0], c[1][0])), y1 = Math.min(F.y + F.h, Math.max(c[0][1], c[1][1]));
      V = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    if (V.w < MIN_PT || V.h < MIN_PT) continue;
    const crop = F.upright ? { l: (V.x - F.x) / F.w, t: (V.y - F.y) / F.h, r: (F.x + F.w - V.x - V.w) / F.w, b: (F.y + F.h - V.y - V.h) / F.h } : { l: 0, t: 0, r: 0, b: 0 };
    for (const key in crop) if (Math.abs(crop[key]) < 1e-4) crop[key] = 0;
    const clipped = !!p.clip;
    let can = { move: true, resize: true, crop: true, z: true, delete: true, copy: true }, why;
    if (unknownClip) { can = { ...can, move: false, resize: false, crop: false, z: false }; why = { move: 'This picture is cut to a shape. It can be copied or deleted, but not moved or resized here.' }; why.resize = why.crop = why.z = why.move; }
    else if (!F.upright) { const t = 'This picture is turned or mirrored in the PDF, so it cannot be resized or cropped here. It can be moved, copied, deleted or put in front of or behind other pictures.', t2 = 'This picture is turned or mirrored and cut by the page, so it can only be copied or deleted here.'; can = { ...can, move: !clipped, resize: false, crop: false, z: !clipped }; why = { resize: t, crop: t }; if (clipped) why.move = why.z = t2; }
    out.push({ id: `${pageIndex}:${p.k}:${p.w}x${p.h}`, page: pageIndex, x: V.x, y: V.y, width: V.w, height: V.h, crop, z: p.k, kind: 'page', ...(F.upright ? {} : { rotation: F.rotation }), can, ...(why ? { why } : {}), cover: '#fff', ...(p.over ? { overText: true } : {}), _p: p });
  }
  return out;
}

// ---------------------------------------------------------------- the picture itself (for Copy)
function pngOf(d) { // PDF.js image data -> PNG bytes through a canvas
  const w = d.width, h = d.height;
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }), cx = cv.getContext('2d');
  if (d.bitmap) cx.drawImage(d.bitmap, 0, 0);
  else {
    const rgba = new Uint8ClampedArray(w * h * 4), s = d.data;
    if (d.kind === 3) rgba.set(s.subarray(0, w * h * 4));
    else if (d.kind === 2) for (let i = 0, j = 0; i < w * h; i++, j += 3) { rgba[i * 4] = s[j]; rgba[i * 4 + 1] = s[j + 1]; rgba[i * 4 + 2] = s[j + 2]; rgba[i * 4 + 3] = 255; }
    else { const rb = (w + 7) >> 3; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (s[y * rb + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0, o = (y * w + x) * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = v; rgba[o + 3] = 255; } }
    cx.putImageData(new ImageData(rgba, w, h), 0, 0);
  }
  return (cv.convertToBlob ? cv.convertToBlob({ type: 'image/png' }) : new Promise(r => cv.toBlob(r, 'image/png'))).then(async b => new Uint8Array(await b.arrayBuffer()));
}
async function imageOf(file, pdfPage, p, pageIndex, OPS) {
  if (file && p.objId) { // a JPEG stays exactly as stored
    try { const { jpegOfPaint } = await import('../rebuild/pdf/pdf-pictures.mjs?v=d75dced2'); const j = await jpegOfPaint(file, pageIndex, p.k, p.w, p.h); if (j) return { bytes: j.bytes, mime: 'image/jpeg', pxWidth: j.width, pxHeight: j.height, name: 'picture.jpg' }; } catch { /* decoded below */ }
  }
  let d = p.inline;
  if (p.objId) { // PDF.js decoded it (JPX, CCITT, masks, transparency ... included); after the viewer cleans a page up, ask for it again
    const store = id => (/^g_/.test(id) ? pdfPage.commonObjs : pdfPage.objs);   // images used more than once live in the document-wide store
    const get = id => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no image data')), 6000); try { store(id).get(id, v => { clearTimeout(t); res(v); }); } catch (e) { clearTimeout(t); rej(e); } });
    let id = p.objId;
    if (!store(id).has(id)) { const q = paintsFromOps(await pdfPage.getOperatorList({ intent: 'display', annotationMode: 0 }), OPS).find(x => x.k === p.k); id = q?.objId ?? id; }
    d = await get(id);
  }
  if (!d || !(d.width > 0)) throw new Error('no image data');
  return { bytes: await pngOf(d), mime: 'image/png', pxWidth: d.width, pxHeight: d.height, name: 'picture.png' };
}

// ---------------------------------------------------------------- scan(ctx)
const cache = new WeakMap();   // PDF.js page -> its paints (do not depend on the zoom)
export async function scan(ctx) {
  const out = [];
  for (const pg of ctx.pages || []) {
    if (ctx.signal?.aborted) break;
    let app, pv; try { app = pg.el?.ownerDocument?.defaultView?.PDFViewerApplication; pv = app?.pdfViewer?.getPageView?.(pg.index); } catch { continue; }
    const page = pv?.pdfPage; if (!page) continue;
    if (((app.pdfViewer.pagesRotation || 0) % 360) !== 0 || (page.userUnit || 1) !== 1) continue;   // the viewer is turned: boxes would not match the file's own orientation
    const OPS = (pg.el.ownerDocument.defaultView.pdfjsLib || globalThis.pdfjsLib)?.OPS; if (!OPS) continue;
    let paints = cache.get(page);
    if (!paints) {
            try { paints = paintsFromOps(await page.getOperatorList({ intent: 'display', annotationMode: 0 }), OPS); } catch { continue; }
      cache.set(page, paints);
    }
    const g = pageGeometry({ mediaBox: page.view, cropBox: page.view, rotate: page.rotate || 0, userUnit: 1 });
    for (const e of existingFromPaints(paints, g, pg.index)) {
      const p = e._p; delete e._p;
      let memo; e.image = () => (memo ||= imageOf(ctx.file, page, p, pg.index, OPS).catch(err => { memo = null; throw err; }));
      out.push(e);
    }
  }
  return out;
}
