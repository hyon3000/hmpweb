// Finds the pictures an OpenDocument file already holds, for the picture editor (contract: docs/picture-editing.md section 2).
// Families: odt ott fodt, odp otp fodp, odg otg fodg. Pictures are the draw:frame / draw:image of content.xml (or of the flat file).
//  - slides and drawing pages (odp, odg): the frame's own svg:x / y / width / height on its draw:page;
//  - text documents in the preview view (data-hmp-odf-view="odt"): the place where the preview drew the picture (page.el.hmpOdfPics, written by
//    mount-continuous-office-dev2.mjs); a move there re-anchors the picture to the paragraph under the drop (pic-edit/odf.mjs, ref.part.tops);
//  - text documents in the full page view (LibreOffice layout shown as PDF pages): only pictures anchored to a page, at their svg:x / y.
// The file is read in pieces (streamChildren): one slide / paragraph at a time is parsed, only for the pages on screen, so memory stays small at any size.
import { parseOdf, assignIds, imageDims, cropFromClip, effectiveClip, runsThrough, overTextSet, streamChildren, textPieces } from '../pic-edit/odf-frames.mjs?v=f7331d3c';
import { imageDpi } from '../doc-picture-xml.mjs?v=4a4b4283';

const EXT = /^(odt|ott|fodt|odp|otp|fodp|odg|otg|fodg)$/i, FLAT = /^fod[tpg]$/i, DRAW = /^(odp|otp|fodp|odg|otg|fodg)$/i;
const MAX_IMG = 32 * 1048576;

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

// ---- reading the file, a piece at a time ---------------------------------------------------------------------------------------
const cache = new WeakMap();
async function model(file, ext, signal) {
  const key = `${file.size}:${file.lastModified}`; let m = cache.get(file);
  if (m?.key === key) return m;
  m = { key, styles: new Map(), common: new Map(), zip: null, unit: new Map(), bytes: new Map(), stylesRead: false, uid: 0 };
  cache.set(file, m); return m;
}
async function contentPieces(file, ext, m, signal) {
  if (FLAT.test(ext)) return textPieces(file.stream());
  const { openZip } = await import('../office-region/xlsx-region.mjs?v=328752b0');
  m.zip ||= await openZip(file, signal);
  const e = (await m.zip.find(['content.xml'])).get('content.xml'); if (!e) return null;
  return textPieces(await m.zip.stream(e));
}
// units: draw -> page numbers, text -> paragraph numbers; reads whatever is not cached yet and stops after the last wanted one
async function readUnits(file, ext, m, units, signal) {
  const draw = DRAW.test(ext), missing = [...units].filter(u => !m.unit.has(u)); if (!missing.length) return;
  const byPage = typeof missing[0] === 'string';   // 'pg<n>': page-anchored pictures of a text document's page n (reads to the end)
  const max = byPage ? Infinity : Math.max(...missing), want = new Set(missing), pageWant = new Set(byPage ? missing.map(u => +u.slice(2)) : []);
  if (!m.stylesRead && m.zip === null && !FLAT.test(ext)) {   // common styles of a package
    try {
      const { openZip } = await import('../office-region/xlsx-region.mjs?v=328752b0'); m.zip ||= await openZip(file, signal);
      const e = (await m.zip.find(['styles.xml'])).get('styles.xml');
      if (e && e.usize <= 64 * 1048576) for (const [k, v] of parseOdf(await new Response(await m.zip.stream(e)).text()).styles) m.common.set(k, v);
    } catch (err) { if (signal?.aborted) throw err; }
  }
  m.stylesRead = true;
  const pieces = await contentPieces(file, ext, m, signal); if (!pieces) return;
  for (const u of missing) m.unit.set(u, []);
  await streamChildren(pieces, {
    want: c => {
      if (c.parent === 'office:document-content' || c.parent === 'office:document') return c.name === 'office:automatic-styles' || c.name === 'office:styles';
      if (draw) return c.name === 'draw:page' && want.has(c.pagesBefore);
      return true;    // text: decided below, a child is only parsed when it holds a wanted paragraph (it is kept in memory until then)
    },
    onChild: c => {
      signal?.throwIfAborted();
      if (!c.text) { return draw ? c.name !== 'draw:page' || c.pagesBefore < max : c.parasBefore + c.paras < max; }   // (not kept: counted only)
      if (c.parent === 'office:document-content' || c.parent === 'office:document') { for (const [k, v] of parseOdf(c.text).styles) m.styles.set(k, v); return true; }
      if (draw) {
        if (c.name !== 'draw:page') return true;
        const p = parseOdf(c.text, { fragment: ext.match(/^(odp|otp|fodp)$/i) ? 'presentation' : 'drawing', pageBase: c.pagesBefore }); keep(p, c.text, m, c.pagesBefore, 'page'); return c.pagesBefore < max;
      }
      if (byPage) {
        if (!c.text.includes('<draw:image')) return true;
        const p = parseOdf(c.text, { fragment: 'text', paraBase: c.parasBefore });
        for (const f of p.frames) if (f.anchor === 'page' && pageWant.has(f.pageNum)) { if (f.bin) f.b64 = c.text.slice(f.bin.from, f.bin.to); f.uid = ++m.uid; f.id = 'p' + f.para + ':' + p.frames.filter(q => q.para === f.para).indexOf(f) + '|' + f.name; for (const [k, v] of p.styles) m.styles.set(k, v); (m.unit.get('pg' + f.pageNum) || m.unit.set('pg' + f.pageNum, []).get('pg' + f.pageNum)).push(f); }
        return true;
      }
      const lo = c.parasBefore + 1, hi = c.parasBefore + c.paras;
      if (![...want].some(n => n >= lo && n <= hi)) return c.parasBefore + c.paras < max;
      const p = parseOdf(c.text, { fragment: 'text', paraBase: c.parasBefore }); keep(p, c.text, m, null, 'para'); return hi < max;
    },
  });
}
function keep(p, text, m, page, by) {
  for (const [k, v] of p.styles) m.styles.set(k, v);
  const groups = new Map();
  for (const f of p.frames) { if (f.bin) f.b64 = text.slice(f.bin.from, f.bin.to); f.uid = ++m.uid; const key = by === 'page' ? f.page : f.para; if (key == null) continue; (groups.get(key) || groups.set(key, []).get(key)).push(f); }
  if (by === 'page') { if (!groups.has(page)) groups.set(page, []); const ot = overTextSet(p.shapes, p.frames, page); for (const f of p.frames) if (ot.has(f)) f.overText = true; }
  for (const [k, list] of groups) { const ids = assignIds(list); for (const f of list) f.id = ids.get(f); m.unit.set(k, list); }
}
const styleGet = m => name => m.styles.get(name) ?? m.common.get(name) ?? null;

const b64bytes = s => { const bin = atob(s.replace(/\s+/g, '')), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
async function bytesOf(m, f, signal) {
  if (m.bytes.has(f.uid)) return m.bytes.get(f.uid);
  let b = null;
  try {
    if (f.b64) b = b64bytes(f.b64);
    else if (f.href && m.zip && !/^[a-z]+:/i.test(f.href)) {
      const name = f.href.replace(/^\.\//, ''), e = (await m.zip.find([name])).get(name);
      if (e && e.usize <= MAX_IMG) b = new Uint8Array(await new Response(await m.zip.stream(e)).arrayBuffer());
    }
  } catch (err) { if (signal?.aborted) throw err; b = null; }
  m.bytes.set(f.uid, b); if (m.bytes.size > 64) m.bytes.delete(m.bytes.keys().next().value);   // pictures on screen only
  return b;
}
async function toPng(bytes) {   // any other picture type becomes a PNG for Copy
  const bmp = await createImageBitmap(new Blob([bytes])), c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.();
  const blob = await c.convertToBlob({ type: 'image/png' }); const b = new Uint8Array(await blob.arrayBuffer()); return { bytes: b, mime: 'image/png', pxWidth: c.width, pxHeight: c.height };
}
function imageFn(m, f, signal) {
  return async () => {
    const b = await bytesOf(m, f, signal); if (!b) throw Object.assign(new Error('This picture cannot be copied.'), { friendly: true });
    const d = imageDims(b, imageDpi), name = (f.name || 'picture') + (d?.mime === 'image/jpeg' ? '.jpg' : '.png');
    if (d) return { bytes: b, mime: d.mime, pxWidth: d.w, pxHeight: d.h, name };
    const o = await toPng(b); return { ...o, name: (f.name || 'picture') + '.png' };
  };
}
const inFront = (m, f) => runsThrough(styleGet(m), f.styleName);
const relOf = (m, f) => { const g = styleGet(m)(f.styleName)?.gp?.tag || ''; return { h: /horizontal-rel="([^"]*)"/.exec(g)?.[1] ?? null, v: /vertical-rel="([^"]*)"/.exec(g)?.[1] ?? null }; };

export async function scan(ctx) {
  const { ext, file, container, pages, signal } = ctx;
  const view = viewOf(container); if (!view || !EXT.test(ext) || !file) return [];
  const m = await model(file, ext, signal), out = [], draw = DRAW.test(ext);
  const live = (pages || []).filter(p => p.el?.dataset?.live !== 'false');   // pages of the continuous view that are not drawn yet have no picture to click
  const make = async (f, pageIdx, box, extra) => {
    const bytes = await bytesOf(m, f, signal), dims = bytes && imageDims(bytes, imageDpi), clip = effectiveClip(styleGet(m), f.styleName);
    const hard = f.transform || f.nested || f.grouped;
    const why = {}, can = { move: !hard, resize: !hard && f.w != null, crop: !hard && !!dims, z: !hard && !!f.shape, delete: true, copy: !!bytes, ...(extra?.can || {}) };
    if (hard) why.move = why.resize = why.crop = why.z = 'This picture is rotated or part of a group, so it can only be copied or deleted here.';
    else if (!dims) why.crop = "This picture's format can't be cropped here. Try a PNG or JPEG copy of it.";
    if (!bytes) why.copy = "This picture can't be copied because its file could not be read.";
    for (const [k, v] of Object.entries(extra?.why || {})) why[k] = v;
    for (const k of ['move', 'resize', 'crop', 'z']) if (can[k]) delete why[k];
    out.push({ id: f.id, page: pageIdx, part: extra?.part ?? 'content.xml', x: box.x, y: box.y, width: box.w, height: box.h, crop: cropFromClip(clip, dims), z: extra?.z ?? f.z ?? f.uid, kind: extra?.kind || 'page', can, why, ...(extra?.overText || f.overText ? { overText: true } : {}), image: imageFn(m, f, signal) });
  };

  if (view.kind === 'preview-odt') {
    const lists = live.map(pg => ({ pg, info: pg.el?.hmpOdfPics })).filter(l => l.info?.boxes?.length);
    if (view.root?.hmpOdfPics && !lists.length) lists.push({ pg: live[0] || { index: 0 }, info: view.root.hmpOdfPics });   // the single-canvas preview
    const need = new Set(); for (const l of lists) for (const b of l.info.boxes) need.add(b.para);
    if (!need.size) return out;
    await readUnits(file, ext, m, need, signal);
    for (const { pg, info } of lists) {
      const part = info.tops?.length ? { tops: info.tops.map(([n, y]) => [n, y * 0.75]), textLeft: (info.textLeft ?? 48) * 0.75 } : null;
      for (const b of info.boxes) {
        const f = (m.unit.get(b.para) || []).filter(q => !q.nested && q.w > 0 && q.h > 0)[b.k]; if (!f) continue;
        const scaled = Math.abs(b.w * 0.75 - f.w) > 0.6 || Math.abs(b.h * 0.75 - f.h) > 0.6, float = !!b.float;
        const why = {}; if (!part) why.move = 'Moving a picture needs the full page view of this document.';
        if (!float) why.z = 'A picture in a line of text cannot overlap other pictures. Move it first to put it in front.';
        if (scaled) why.resize = why.crop = 'This picture is shown smaller in this preview, so it can only be copied or deleted here.';
        await make(f, pg.index, { x: b.x * 0.75, y: b.y * 0.75, w: b.w * 0.75, h: b.h * 0.75 }, { kind: float ? 'float' : 'inline', overText: float && inFront(m, f), part, z: float ? (b.z ?? f.idx) : f.idx, can: { move: !!part, z: float, ...(scaled ? { resize: false, crop: false } : {}) }, why });
      }
    }
    return out;
  }
  if (draw) {
    const need = new Set(live.map(p => p.index)); if (!need.size) return out;
    await readUnits(file, ext, m, need, signal);
    for (const pg of live) for (const f of m.unit.get(pg.index) || []) {
      if (f.x == null || f.y == null || f.w == null || f.h == null) continue;
      await make(f, pg.index, { x: f.x, y: f.y, w: f.w, h: f.h }, { kind: 'page' });
    }
    return out;
  }
  // full page view of a text document (LibreOffice layout): only pictures anchored to a page, at a known place
  const nums = live.map(p => p.index); if (!nums.length) return out;
  await readUnits(file, ext, m, nums.map(n => 'pg' + (n + 1)), signal);
  for (const pg of live) for (const f of m.unit.get('pg' + (pg.index + 1)) || []) {
    if (f.x == null || f.y == null || f.w == null || f.h == null) continue;
    const rel = relOf(m, f); if ((rel.h && rel.h !== 'page') || (rel.v && rel.v !== 'page')) continue;
    await make(f, pg.index, { x: f.x, y: f.y, w: f.w, h: f.h }, { kind: 'float', overText: inFront(m, f) });
  }
  return out;
}
