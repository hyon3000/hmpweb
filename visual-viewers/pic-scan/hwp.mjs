// Picture scanner for HWP and HWPX (picture-editing contract, section 2). Finds the pictures the file already holds in the pages that are on screen.
//
// The page views leave a little plain data behind when they draw a page (nothing in the drawing changes):
//  - the saved-position view (office-region/hwpx-cached-pages.mjs) puts the pictures it drew on the page's canvas: canvas.hmpPics = [{ part, ord, x, y, w, h (pt), crop, z, inline, ... }];
//  - the rHWP views (HWPX windows, binary HWP) keep the page SVG on the picture: img.hmpSvg (+ img.hmpWin = { section, first, count, last } for HWPX windows, img.hmpPage for HWP).
// The saved-position view already knows which <hp:pic> it drew, so ids are exact. For the SVG views the drawn pictures are matched to the pictures of the file by size
// (and by file size when sizes tie); pictures that cannot be told apart are shown but not editable.
//
// Ids: "<section part>#<ordinal>" (see pic-edit/hwpx.mjs); for a binary HWP "Contents/section<N>.xml#<ordinal>" counted the way the HWPX writer writes them (rebuild/hwp/hwp-pic-edit.mjs).
import { openZip } from '../office-region/xlsx-region.mjs?v=328752b0';
import { openHwpxPackage } from '../office-region/hwpx-package.mjs?v=b27fa239';
import { listPics, readPic, eachTopParagraph } from '../pic-edit/hwpx.mjs?v=4a4b4283';
import { prepareImage } from '../doc-picture-image.mjs?v=ca51e963';
import { markerName } from '../office-region/hwp-slim.mjs?v=f470de5d';

const PT = 0.75;   // CSS px -> pt
const near = (a, b, t = 1.5) => Math.abs((a || 0) - (b || 0)) <= t;
const SAFE = { move: false, resize: false, crop: false, z: false, delete: false, copy: false };
const WHY = {
  group: 'This picture is part of a group of drawings. Ungroup it in your word processor to change it here.',
  hf: 'This picture sits in the page header, footer or a note, so it cannot be changed here.',
  rot: 'This picture is turned. It can be put in front of or behind others, copied or removed, but not resized, cropped or moved here.',
  inline: 'This picture is part of a line of text. Move it first to put it in front of or behind others.',
  same: 'This picture looks just like another one on the page, so HMP cannot tell which one you mean. Edit it in your word processor, or save and reopen the file first.',
  other: 'This picture is part of the page design, so it cannot be changed here.',
  format: 'This picture type cannot be copied from here.',
  big: 'The pictures of this document could not be read here, so they cannot be changed.',
};

export const supports = (ext, container) => /^hwpx?$/i.test(ext || '') && !!container?.querySelector?.('canvas, img');

// ---- the package (HWPX) ----------------------------------------------------------------------------------------------------------------------
const packages = new WeakMap();
function pkgOf(file) {
  // the package is read through the same chunked, size-free zip reader as the page views: an entry is inflated as a stream, never as one buffer
  if (!packages.has(file)) packages.set(file, (async () => {
    const zip = await openZip(file);
    return { zip, pkg: await openHwpxPackage(zip) };
  })().catch((e) => { packages.delete(file); throw e; }));
  return packages.get(file);
}
async function hwpxEntry(file, bin) {
  const { zip, pkg } = await pkgOf(file), item = pkg.manifest.get(bin); if (!item) throw new Error('missing');
  const path = await pkg.resolve(item), e = (await zip.find([path])).get(path);
  return { zip, e, name: path.split('/').pop() };
}
async function hwpxBin(file, bin) {   // the picture file, whole (only when one picture is copied)
  const { zip, e, name } = await hwpxEntry(file, bin);
  return { bytes: new Uint8Array(await new Response(await zip.stream(e)).arrayBuffer()), name };
}
const OK_COPY = /\.(png|jpe?g|gif|bmp|webp|tiff?)$/i;
async function toImage(bytes, name) {   // PNG / JPEG as stored; other types become PNG (doc-picture-image.mjs)
  const r = await prepareImage(new Blob([bytes]), name);
  return r.image;
}
async function binExt(file, bin) {
  try { const { pkg } = await pkgOf(file); const item = pkg.manifest.get(bin); return item ? item.href.split('.').pop().toLowerCase() : ''; } catch { return ''; }
}

// ---- what can be done ------------------------------------------------------------------------------------------------------------------------------
function caps({ inline, inGroup, inHF, rotation, copy = true }) {
  const why = {};
  let can = { move: true, resize: true, crop: true, z: true, delete: true, copy };
  if (inGroup) { can = { ...SAFE, copy }; for (const k of ['move', 'resize', 'crop', 'z', 'delete']) why[k] = WHY.group; return { can, why }; }
  if (inHF) { can = { ...SAFE, copy }; for (const k of ['move', 'resize', 'crop', 'z', 'delete']) why[k] = WHY.hf; return { can, why }; }
  if (rotation) { can.move = can.resize = can.crop = false; why.move = why.resize = why.crop = WHY.rot; }
  if (inline) { can.z = false; why.z = WHY.inline; }
  if (!copy) why.copy = WHY.format;
  return { can, why };
}

// ---- pages drawn from the saved positions (canvas) --------------------------------------------------------------------------------------------
async function fromCanvas(file, page, list) {
  const out = [];
  for (const m of list) {
    const ext = await binExt(file, m.bin), copy = !ext || OK_COPY.test('x.' + ext);
    const { can, why } = caps({ inline: m.inline, inGroup: m.inGroup, inHF: m.inHF, rotation: m.rotation, copy });
    out.push({
      id: `${m.part}#${m.ord}`, page: page.index, part: m.part, x: m.x, y: m.y, width: m.w, height: m.h, crop: m.crop || { l: 0, t: 0, r: 0, b: 0 }, z: m.z, kind: m.inline ? 'inline' : 'float', ...(!m.inline && m.wrap === 'IN_FRONT_OF_TEXT' ? { overText: true } : {}),
      ...(m.rotation ? { rotation: m.rotation } : {}), can, why,
      image: async () => { const { bytes, name } = await hwpxBin(file, m.bin); return toImage(bytes, name); },
    });
  }
  return out;
}

// ---- pages drawn by rHWP (SVG text) --------------------------------------------------------------------------------------------------------------
const attr = (s, n) => { const m = new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(s); return m ? m[1] : null; };
const num = (s, n, d = 0) => { const v = attr(s, n); const x = v == null ? NaN : parseFloat(v); return Number.isFinite(x) ? x : d; };
// The pictures drawn on one page SVG: [{ x, y, w, h (pt), crop, rotation, href }]
export function svgPictures(svg) {
  const re = /<(\/?)(svg|g|image)\b([^>]*?)(\/?)>/g, out = [], wraps = [], gs = [];
  let root = true, m;
  while ((m = re.exec(svg))) {
    const closing = m[1] === '/', tag = m[2], a = m[3], self = m[4] === '/';
    if (tag === 'svg') {
      if (closing) { wraps.pop(); continue; }
      if (root) { root = false; continue; }
      const vb = (attr(a, 'viewBox') || '').trim().split(/[\s,]+/).map(Number);
      wraps.push({ x: num(a, 'x'), y: num(a, 'y'), w: num(a, 'width'), h: num(a, 'height'), vb: vb.length === 4 && vb.every(Number.isFinite) ? vb : null });
      if (self) wraps.pop();
    } else if (tag === 'g') {
      if (closing) { gs.pop(); continue; }
      if (self) continue;
      const t = attr(a, 'transform') || '', tr = /^\s*translate\(\s*([-\d.eE+]+)[\s,]+([-\d.eE+]+)\s*\)\s*$/.exec(t), rot = /rotate\(\s*([-\d.eE+]+)/.exec(t);
      gs.push({ dx: tr ? +tr[1] : 0, dy: tr ? +tr[2] : 0, rot: rot ? +rot[1] : t && !tr ? 1 : 0 });
    } else if (tag === 'image' && !closing) {
      const href = attr(a, 'href') ?? attr(a, 'xlink:href') ?? '';
      const w0 = wraps.at(-1), dx = gs.reduce((n, g) => n + g.dx, 0), dy = gs.reduce((n, g) => n + g.dy, 0), rotation = gs.reduce((n, g) => n || g.rot, 0);
      let box, crop = { l: 0, t: 0, r: 0, b: 0 };
      const iw = num(a, 'width'), ih = num(a, 'height');
      if (w0 && w0.w > 0) {
        box = { x: w0.x + dx, y: w0.y + dy, w: w0.w, h: w0.h };
        if (w0.vb && iw > 0 && ih > 0) { const [vx, vy, vw, vh] = w0.vb; crop = { l: Math.max(0, vx / iw), t: Math.max(0, vy / ih), r: Math.max(0, 1 - (vx + vw) / iw), b: Math.max(0, 1 - (vy + vh) / ih) }; }
      } else box = { x: num(a, 'x') + dx, y: num(a, 'y') + dy, w: iw, h: ih };
      if (!(box.w > 0 && box.h > 0)) continue;
      out.push({ x: box.x * PT, y: box.y * PT, w: box.w * PT, h: box.h * PT, crop, rotation, href });
    }
  }
  return out;
}
// Big binary HWPs are drawn from a slim copy where each picture is a marker naming its BinData stream (office-region/hwp-slim.mjs): that names the picture exactly, no size guessing
const markerBin = (href) => { const i = href.indexOf('base64,'); if (i < 0 || href.length > 600) return null; try { const n = markerName(Uint8Array.from(atob(href.slice(i + 7)), (c) => c.charCodeAt(0))); const m = n && /^BIN([0-9A-F]{4})\./i.exec(n); return m ? parseInt(m[1], 16) : null; } catch { return null; } };
const b64len = (href) => { const i = href.indexOf('base64,'); if (i < 0) return -1; const s = href.slice(i + 7); return Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0); };
const dataBytes = (href) => { const i = href.indexOf('base64,'); if (i < 0) return null; const bin = atob(href.slice(i + 7)), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); return u; };
// Where a picture is expected on the page (pt from the page's top-left), when its place does not depend on text: paper / page relative, offsets and alignment.
// c.pos = { vrel: 'PAPER'|'PAGE'|other, hrel, v, h (offsets, pt), valign, halign, margin: { l, t } (page body origin, pt) }; page = { ptW, ptH }. Returns { x, y } with null for an axis that follows the text.
function expectedPlace(c, page) {
  const p = c.pos; if (!p || c.inline) return { x: null, y: null };
  const axis = (rel, off, al, size, full, origin, bodyFull) => {
    if (rel === 'PAPER') return (al === 'CENTER' ? (full - size) / 2 : al === 'RIGHT' || al === 'BOTTOM' ? full - size : 0) + off;
    if (rel === 'PAGE') return origin + (al === 'CENTER' ? (bodyFull - size) / 2 : al === 'RIGHT' || al === 'BOTTOM' ? bodyFull - size : 0) + off;
    return null;
  };
  const m = p.margin || { l: 0, t: 0, r: 0, b: 0 };
  return { x: axis(p.hrel, p.h, p.halign, c.w, page.ptW, m.l, page.ptW - m.l - m.r), y: axis(p.vrel, p.v, p.valign, c.h, page.ptH, m.t, page.ptH - m.t - m.b) };
}
// cands: [{ id, part, w, h (pt), size (bytes of the picture file, when known), crop, z, inline, inGroup, inHF, rotation, bin, pos, image() }]
// A drawn picture is matched to a picture of the file by size (and file size). When several fit, by where the file says it sits (paper / page relative pictures);
// what is left is paired in reading order, but only when as many are drawn here as the file has (so none can be on another page). Anything still undecided is 'same'.
export function matchDrawn(drawn, cands, page = { ptW: 595.3, ptH: 841.9 }) {
  const res = new Array(drawn.length).fill(null), used = new Set();
  const fits = (c, d) => near(c.w, d.w) && near(c.h, d.h);
  const group = drawn.map((d) => cands.filter((c) => fits(c, d)));
  group.forEach((el, i) => { const mb = drawn[i].bin; if (mb != null) { const x = el.filter((c) => c.bin === mb); if (x.length) { group[i] = x; return; } } const n = b64len(drawn[i].href); if (el.length > 1) { const same = el.filter((c) => c.size > 0 && c.size === n); if (same.length) group[i] = same; } });
  const place = (c, d) => { const e = expectedPlace(c, page); return (e.x != null || e.y != null) && (e.x == null || near(e.x, d.x, 3)) && (e.y == null || near(e.y, d.y, 3)); };
  // pass 1: a single candidate, or a single one that sits where the drawn picture is
  for (let i = 0; i < drawn.length; i++) {
    let el = group[i].filter((c) => !used.has(c));
    if (el.length > 1) { const at = el.filter((c) => place(c, drawn[i])); if (at.length === 1) el = at; else if (at.length === 0) { const rest = el.filter((c) => { const e = expectedPlace(c, page); return e.x == null && e.y == null; }); if (rest.length) el = rest; } else el = at; }
    if (el.length === 1) { res[i] = el[0]; used.add(el[0]); }
  }
  // pass 2: the same set of identical pictures on this page and in the file: reading order
  const todo = drawn.map((_, i) => i).filter((i) => !res[i]);
  const done = new Set();
  for (const i of todo) {
    if (done.has(i)) continue;
    const key = group[i].map((c) => c.id).join('|'), same = todo.filter((j) => group[j].map((c) => c.id).join('|') === key);
    same.forEach((j) => done.add(j));
    const cs = group[i].filter((c) => !used.has(c));
    if (!cs.length) continue;
    if (same.length === cs.length) {
      const ds = [...same].sort((a, b) => (Math.abs(drawn[a].y - drawn[b].y) > 2 ? drawn[a].y - drawn[b].y : drawn[a].x - drawn[b].x));
      ds.forEach((j, k) => { res[j] = cs[k]; used.add(cs[k]); });
    } else same.forEach((j) => { res[j] = 'same'; });
  }
  return res.map((r) => r || null).map((r, i) => (r === null && group[i].length ? 'same' : r));
}
async function fromSvg(file, ext, page, img, ctx) {
  const drawn = svgPictures(img.hmpSvg);
  if (!drawn.length) return [];
  for (const d of drawn) { const b = markerBin(d.href); if (b != null) { d.bin = b; d.marker = true; } }
  let cands = [], limit = false;
  try { cands = /^hwpx$/i.test(ext) ? await hwpxCandidates(file, img.hmpWin) : await hwpCandidates(file); } catch (e) { console.debug('HWP pictures', e); limit = true; }
  const hits = matchDrawn(drawn, cands, page), out = [];
  drawn.forEach((d, i) => {
    const h = hits[i], base = { page: page.index, x: d.x, y: d.y, width: d.w, height: d.h };
    const own = () => async () => { const u = d.marker ? null : dataBytes(d.href); if (!u) throw new Error('none'); return toImage(u, 'picture'); };
    if (h && h !== 'same') {
      const { can, why } = caps({ inline: h.inline, inGroup: h.inGroup, inHF: h.inHF, rotation: d.rotation || h.rotation, copy: h.copy !== false });
      out.push({ ...base, id: h.id, part: h.part, crop: d.crop, z: h.z, kind: h.inline ? 'inline' : 'float', ...(h.overText ? { overText: true } : {}), ...(d.rotation ? { rotation: d.rotation } : {}), can, why, image: h.image });
    } else {
      const why = {}; for (const k of ['move', 'resize', 'crop', 'z', 'delete']) why[k] = h === 'same' ? WHY.same : limit ? WHY.big : WHY.other;
      out.push({ ...base, id: `fixed:${page.index}:${i}:${Math.round(d.x)}:${Math.round(d.y)}`, crop: d.crop, z: i, kind: 'float', can: { ...SAFE, copy: !d.marker && !!dataBytes(d.href) }, why, image: own() });
    }
  });
  return out;
}
// HWPX window: the pictures of the top-level paragraphs first..last of the window's section
export async function hwpxCandidates(file, win) {
  if (!win) return [];
  const { zip, pkg } = await pkgOf(file), sec = pkg.sections[win.section - 1]; if (!sec) return [];
  const part = await pkg.resolve(sec), en = (await zip.find([part])).get(part); if (!en) return [];
  const first = win.first, last = win.last ?? first + (win.count || 32) - 1;
  const out = [], sizes = new Map(); let ord = 0, margin = { l: 0, t: 0, r: 0, b: 0 }, gotMargin = false;
  // the part is streamed paragraph by paragraph; pictures are numbered over the whole part, kept only inside the window
  await eachTopParagraph(await zip.stream(en), async (xml, k) => {
    if (!gotMargin) {   // page body origin (pt), for page relative pictures: left / top + header margin (as the saved-position view takes it)
      const pm = /<hp:pagePr\b[^>]*>\s*<hp:margin\b[^>]*>/.exec(xml)?.[0];
      if (pm) { const mg = (kk) => { const m2 = new RegExp(`\\s${kk}="(\\d+)"`).exec(pm); return m2 ? +m2[1] / 100 : 0; }; margin = { l: mg('left'), t: mg('top') + mg('header'), r: mg('right'), b: mg('bottom') + mg('footer') }; gotMargin = true; }
    }
    for (const p of listPics(xml)) {
      const my = ord++;
      if (k < first || k > last) continue;
      const r = readPic(xml.slice(p.a, p.b));
      let size = sizes.get(r.bin);
      if (size === undefined) { try { size = (await hwpxEntry(file, r.bin)).e.usize; } catch { size = 0; } sizes.set(r.bin, size); }
      const ext = await binExt(file, r.bin);
      out.push({ id: `${part}#${my}`, part, w: r.w, h: r.h, size, pos: { hrel: r.horzRelTo, vrel: r.vertRelTo, h: r.horzOffset / 100, v: r.vertOffset / 100, halign: r.horzAlign, valign: r.vertAlign, margin }, crop: r.crop, z: r.z, overText: !r.treatAsChar && r.wrap === 'IN_FRONT_OF_TEXT', inline: r.treatAsChar, inGroup: p.inGroup, inHF: p.inHF, rotation: r.angle, bin: r.bin, copy: !ext || OK_COPY.test('x.' + ext),
        image: async () => { const { bytes, name } = await hwpxBin(file, r.bin); return toImage(bytes, name); } });
    }
    return k < last;
  });
  return out;
}
// Binary HWP: the pictures of the rebuild model, numbered the way the HWPX writer writes them
const models = new WeakMap();
async function hwpCandidates(file) {
  if (!models.has(file)) models.set(file, (async () => {
    const [{ load }, { picturesOf, picId, cropShares }] = await Promise.all([import('../rebuild/hwp/hwp-rebuild.mjs?v=f9f4eb3d'), import('../rebuild/hwp/hwp-pic-edit.mjs?v=13f4c415')]);
    const m = await load(file), out = [];
    for (const b of m.bin.values()) if (b.blob.lazy && file.size < 96 * 1048576) { try { await b.blob.measure(); } catch { /* unreadable: no size, the picture is matched by its place */ } }   // file sizes (inflated one picture at a time; skipped for very big files, where identical pictures are matched by place only) for matching identical pictures
    for (let si = 0; si < m.sections.length; si++) picturesOf(m, si).forEach(({ run }, ord) => {
      const p = run.pic; if (p.placeholder) return;
      const b = m.bin.get(p.bin); if (!b) return;   // (size: b.blob.size)
      const pl = p.place, pg = m.sections[si].page || {}, hu = (n) => (n || 0) / 100;
      const pos = pl && !pl.inline ? { vrel: ['PAPER', 'PAGE', 'PARA'][pl.vertRelTo], hrel: ['PAPER', 'PAGE', 'COLUMN', 'PARA'][pl.horzRelTo], v: hu(pl.vertOffset), h: hu(pl.horzOffset), valign: ['TOP', 'CENTER', 'BOTTOM'][pl.vertAlign], halign: ['LEFT', 'CENTER', 'RIGHT'][pl.horzAlign], margin: { l: hu(pg.ml), t: hu(pg.mt) + hu(pg.hd), r: hu(pg.mr), b: hu(pg.mb) + hu(pg.ft) } } : null;
      out.push({ id: picId(si, ord), part: `Contents/section${si}.xml`, w: p.w / 100, h: p.h / 100, size: b.blob.size || 0, bin: p.bin, pos, crop: cropShares(p), z: p.z | 0, overText: !!(p.place && !p.place.inline && p.place.wrap === 5), inline: !p.place || p.place.inline, inGroup: false, inHF: false, rotation: 0, copy: /^(png|jpe?g|gif|bmp)$/.test(b.ext),
        image: async () => toImage(new Uint8Array(await b.blob.arrayBuffer()), 'picture.' + b.ext) });
    });
    return out;
  })().catch((e) => { models.delete(file); throw e; }));
  return models.get(file);
}

// ---- the entry point ---------------------------------------------------------------------------------------------------------------------------------
export async function scan(ctx) {
  const { file, ext, pages = [], signal } = ctx, out = [];
  for (const pg of pages) {
    if (signal?.aborted) break;
    const el = pg.el, cv = el?.querySelector?.('canvas'), img = [...(el?.querySelectorAll?.('img') || [])].find((i) => i.hmpSvg);
    if (cv?.hmpPics) out.push(...await fromCanvas(file, pg, cv.hmpPics));
    else if (img) out.push(...await fromSvg(file, ext, pg, img, ctx));
  }
  return out;
}
