// Finds the pictures an OpenDocument file already holds, for the picture editor (contract: docs/picture-editing.md section 2).
// Families: odt ott fodt, odp otp fodp, odg otg fodg. Pictures are the draw:frame / draw:image of content.xml (or of the flat file).
//  - slides and drawing pages (odp, odg): the frame's own svg:x / y / width / height on its draw:page;
//  - text documents in the preview view (data-hmp-odf-view="odt"): the place where the preview drew the picture (root.hmpOdfPics, written by mount-ooxml-preview.mjs);
//  - text documents in the full page view (LibreOffice layout shown as PDF pages): only pictures anchored to a page, at their svg:x / y.
import { parseOdf, assignIds, stackOrder, imageDims, cropFromClip, parseClip } from '../pic-edit/odf-frames.mjs?v=0';

const EXT = /^(odt|ott|fodt|odp|otp|fodp|odg|otg|fodg)$/i, FLAT = /^fod[tpg]$/i, DRAW = /^(odp|otp|fodp|odg|otg|fodg)$/i;
const MAX_XML = 160 * 1048576, MAX_IMG = 32 * 1048576;
const W = 'The full page view of this document is needed to do that.';

const viewOf = container => {
  if (!container) return null;
  const r = container.querySelector?.('[data-hmp-odf-view]'); if (r) return { kind: 'preview-' + r.dataset.hmpOdfView, root: r };
  if (container.querySelector?.('[data-hmp-odg]')) return { kind: 'odg-view', root: container.querySelector('[data-hmp-odg]') };
  if (container.querySelector?.('iframe')) return { kind: 'layout', root: null };      // LibreOffice layout shown by the PDF reader
  return null;
};
export function supports(ext, container) {
  if (!EXT.test(ext || '')) return false;
  const v = viewOf(container); if (!v) return false;
  if (v.kind === 'preview-odt') return !DRAW.test(ext);
  if (v.kind === 'preview-odp') return /^(odp|otp|fodp)$/i.test(ext);
  if (v.kind === 'odg-view') return /^(odg|otg|fodg)$/i.test(ext);
  return true;
}

// ---- reading the file (cached for the opened file) ---------------------------------------------------------------------------
const cache = new WeakMap();
async function loadModel(file, ext, signal) {
  const key = `${file.size}:${file.lastModified}`, hit = cache.get(file); if (hit?.key === key) return hit.model;
  let xml = null, zip = null, entries = null;
  if (FLAT.test(ext)) { if (file.size > MAX_XML) return null; xml = await file.text(); }
  else {
    const { openZip } = await import('../office-region/xlsx-region.mjs?v=328752b0');
    zip = await openZip(file, signal); entries = await zip.find(['content.xml']);
    const e = entries.get('content.xml'); if (!e || e.usize > MAX_XML) return null;
    xml = await new Response(await zip.stream(e)).text();
  }
  const p = parseOdf(xml), ids = assignIds(p.frames);
  const model = { xml, zip, p, ids, bytes: new Map(), dims: new Map() };
  cache.set(file, { key, model }); return model;
}
const b64bytes = s => { const bin = atob(s.replace(/\s+/g, '')), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
async function bytesOf(m, f, signal) {
  if (m.bytes.has(f.idx)) return m.bytes.get(f.idx);
  let b = null;
  try {
    if (f.bin) { if (f.bin.to - f.bin.from < MAX_IMG * 1.4) b = b64bytes(m.xml.slice(f.bin.from, f.bin.to)); }
    else if (f.href && m.zip && !/^[a-z]+:/i.test(f.href)) {
      const name = f.href.replace(/^\.\//, ''), e = (await m.zip.find([name])).get(name);
      if (e && e.usize <= MAX_IMG) b = new Uint8Array(await new Response(await m.zip.stream(e)).arrayBuffer());
    }
  } catch (err) { if (signal?.aborted) throw err; b = null; }
  m.bytes.set(f.idx, b); return b;
}
const clipOf = (m, f) => { const st = f.styleName && m.p.styles.get(f.styleName); const c = st?.gp && /\sfo:clip\s*=\s*"([^"]*)"/.exec(st.gp.tag); return c ? parseClip(c[1]) : null; };
const relOf = (m, f) => { const st = f.styleName && m.p.styles.get(f.styleName); const g = st?.gp?.tag || ''; return { h: /horizontal-rel="([^"]*)"/.exec(g)?.[1] ?? null, v: /vertical-rel="([^"]*)"/.exec(g)?.[1] ?? null }; };

async function toPng(bytes) {   // any other picture type becomes a PNG for Copy
  const bmp = await createImageBitmap(new Blob([bytes])), c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.();
  const blob = await c.convertToBlob({ type: 'image/png' }); const b = new Uint8Array(await blob.arrayBuffer()); return { bytes: b, mime: 'image/png', pxWidth: c.width, pxHeight: c.height };
}
function imageFn(m, f, signal) {
  return async () => {
    const b = await bytesOf(m, f, signal); if (!b) throw Object.assign(new Error('This picture cannot be copied.'), { friendly: true });
    const d = imageDims(b), name = (f.name || 'picture') + (d?.mime === 'image/jpeg' ? '.jpg' : '.png');
    if (d) return { bytes: b, mime: d.mime, pxWidth: d.w, pxHeight: d.h, name };
    const o = await toPng(b); return { ...o, name: (f.name || 'picture') + '.png' };
  };
}

export async function scan(ctx) {
  const { ext, file, container, pages, signal } = ctx;
  const view = viewOf(container); if (!view || !EXT.test(ext) || !file) return [];
  const m = await loadModel(file, ext, signal); if (!m) return [];
  const out = [], draw = DRAW.test(ext), text = !draw;
  const flatShapes = new Map();   // scope -> stack order (index per shape)
  const zOf = f => { const sc = f.shape?.scope; if (!f.shape) return f.idx; let o = flatShapes.get(sc); if (!o) flatShapes.set(sc, o = stackOrder(m.p.shapes, sc)); return o.indexOf(f.shape); };
  const make = async (f, pageIdx, box, extra) => {
    const bytes = await bytesOf(m, f, signal), dims = bytes && imageDims(bytes), clip = clipOf(m, f);
    const hard = f.transform || f.nested || f.grouped;
    const why = {}; const can = { move: !hard, resize: !hard && f.w != null, crop: !hard && !!dims, z: !hard && !!f.shape, delete: true, copy: !!bytes, ...(extra?.can || {}) };
    if (hard) { why.move = why.resize = why.crop = why.z = 'This picture is rotated or part of a group, so it can only be copied or deleted here.'; }
    else if (!dims) why.crop = "This picture's format can't be cropped here. Try a PNG or JPEG copy of it.";
    if (!bytes) why.copy = "This picture can't be copied because its file could not be read.";
    for (const [k, v] of Object.entries(extra?.why || {})) why[k] = v;
    for (const k of ['move', 'resize', 'crop', 'z']) if (can[k]) delete why[k];
    out.push({ id: m.ids.get(f), page: pageIdx, part: 'content.xml', x: box.x, y: box.y, width: box.w, height: box.h, crop: cropFromClip(clip, dims), z: zOf(f), kind: extra?.kind || 'page', can, why, image: imageFn(m, f, signal) });
  };

  if (view.kind === 'preview-odt') {
    const byPara = new Map();
    for (const f of m.p.frames) if (f.para != null && !f.nested && f.w > 0 && f.h > 0) (byPara.get(f.para) || byPara.set(f.para, []).get(f.para)).push(f);
    const lists = (pages || []).filter(pg => pg.el?.dataset?.live !== 'false').map(pg => ({ pg, boxes: pg.el?.hmpOdfPics?.boxes || [] }));
    if (view.root?.hmpOdfPics && !lists.some(l => l.boxes.length)) lists.push({ pg: pages?.[0] || { index: 0 }, boxes: view.root.hmpOdfPics.boxes || [] });
    for (const { pg, boxes } of lists) for (const b of boxes) {
      const f = byPara.get(b.para)?.[b.k]; if (!f) continue;
      const scaled = Math.abs(b.w * 0.75 - f.w) > 0.6 || Math.abs(b.h * 0.75 - f.h) > 0.6;
      const why = { move: 'Moving a picture needs the full page view of this document.', z: 'Pictures do not overlap in this preview.' };
      if (scaled) why.resize = why.crop = 'This picture is shown smaller in this preview, so it can only be copied or deleted here.';
      await make(f, pg.index, { x: b.x * 0.75, y: b.y * 0.75, w: b.w * 0.75, h: b.h * 0.75 }, { kind: f.anchor === 'as-char' ? 'inline' : 'float', can: { move: false, z: false, ...(scaled ? { resize: false, crop: false } : {}) }, why });
    }
    return out;
  }
  const wanted = new Set((pages || []).filter(p => p.el?.dataset?.live !== 'false').map(p => p.index));   // pages of the continuous view that are not drawn yet have no picture to click
  for (const f of m.p.frames) {
    if (draw) {
      if (f.page == null || !wanted.has(f.page) || f.x == null || f.y == null || f.w == null || f.h == null) continue;
      await make(f, f.page, { x: f.x, y: f.y, w: f.w, h: f.h }, { kind: 'page' });
    } else if (text) {      // full page view of a text document: only pictures anchored to a page at a known place
      if (f.anchor !== 'page' || f.pageNum == null || !wanted.has(f.pageNum - 1) || f.x == null || f.y == null || f.w == null || f.h == null) continue;
      const rel = relOf(m, f); if ((rel.h && rel.h !== 'page') || (rel.v && rel.v !== 'page')) continue;
      await make(f, f.pageNum - 1, { x: f.x, y: f.y, w: f.w, h: f.h }, { kind: 'float' });
    }
  }
  return out;
}
