// Picture scanner for HWP and HWPX (picture-editing contract, section 2). Finds the pictures the file already holds in the pages that are on screen.
//
// The page views leave a little plain data behind when they draw a page (nothing in the drawing changes):
//  - the saved-position view (office-region/hwpx-cached-pages.mjs) puts the pictures it drew on the page's canvas: canvas.hmpPics = [{ part, ord, x, y, w, h (pt), crop, z, inline, ... }];
//  - the rHWP views (HWPX windows, binary HWP) keep the page SVG on the picture: img.hmpSvg (+ img.hmpWin = { section, first, count, last } for HWPX windows, img.hmpPage for HWP).
// The saved-position view already knows which <hp:pic> it drew, so ids are exact. For the SVG views the drawn pictures are matched to the pictures of the file by size
// (and by file size when sizes tie); pictures that cannot be told apart are shown but not editable.
//
// Ids: "<section part>#<ordinal>" (see pic-edit/hwpx.mjs); for a binary HWP "Contents/section<N>.xml#<ordinal>" counted the way the HWPX writer writes them (rebuild/hwp/hwp-pic-edit.mjs).
import { readDirectory, readEntry } from '../doc-edit-zip.mjs?v=0';
import { openHwpxPackage } from '../office-region/hwpx-package.mjs?v=0';
import { listPics, readPic } from '../pic-edit/hwpx.mjs?v=0';
import { prepareImage } from '../doc-picture-image.mjs?v=0';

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
  if (!packages.has(file)) packages.set(file, (async () => {
    const dir = await readDirectory(file);
    const zip = {
      async find(paths) { const m = new Map(); for (const p of paths) { const e = dir.byName.get(p); if (e) m.set(p, e); } return m; },
      async stream(e) { return new Blob([await readEntry(dir, e.name)]).stream(); },
    };
    return { dir, pkg: await openHwpxPackage(zip) };
  })().catch((e) => { packages.delete(file); throw e; }));
  return packages.get(file);
}
async function hwpxBin(file, bin) {
  const { dir, pkg } = await pkgOf(file), item = pkg.manifest.get(bin); if (!item) throw new Error('missing');
  const path = await pkg.resolve(item);
  return { bytes: await readEntry(dir, path, 96 * 1024 * 1024), name: path.split('/').pop() };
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
      id: `${m.part}#${m.ord}`, page: page.index, part: m.part, x: m.x, y: m.y, width: m.w, height: m.h, crop: m.crop || { l: 0, t: 0, r: 0, b: 0 }, z: m.z, kind: m.inline ? 'inline' : 'float',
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
const b64len = (href) => { const i = href.indexOf('base64,'); if (i < 0) return -1; const s = href.slice(i + 7); return Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0); };
const dataBytes = (href) => { const i = href.indexOf('base64,'); if (i < 0) return null; const bin = atob(href.slice(i + 7)), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); return u; };
// cands: [{ id, part, w, h (pt), size (bytes of the picture file, when known), crop, z, inline, inGroup, inHF, rotation, bin, image() }]
function matchDrawn(drawn, cands) {
  const used = new Set();
  return drawn.map((d) => {
    let el = cands.filter((c) => !used.has(c) && near(c.w, d.w) && near(c.h, d.h));
    if (el.length > 1) { const n = b64len(d.href); const same = el.filter((c) => c.size > 0 && c.size === n); if (same.length) el = same; }
    if (el.length === 1) { used.add(el[0]); return el[0]; }
    return el.length ? 'same' : null;
  });
}
async function fromSvg(file, ext, page, img, ctx) {
  const drawn = svgPictures(img.hmpSvg);
  if (!drawn.length) return [];
  let cands = [], limit = false;
  try { cands = /^hwpx$/i.test(ext) ? await hwpxCandidates(file, img.hmpWin) : await hwpCandidates(file); } catch (e) { console.debug('HWP pictures', e); limit = true; }
  const hits = matchDrawn(drawn, cands), out = [];
  drawn.forEach((d, i) => {
    const h = hits[i], base = { page: page.index, x: d.x, y: d.y, width: d.w, height: d.h };
    const own = () => async () => { const u = dataBytes(d.href); if (!u) throw new Error('none'); return toImage(u, 'picture'); };
    if (h && h !== 'same') {
      const { can, why } = caps({ inline: h.inline, inGroup: h.inGroup, inHF: h.inHF, rotation: d.rotation || h.rotation, copy: h.copy !== false });
      out.push({ ...base, id: h.id, part: h.part, crop: d.crop, z: h.z, kind: h.inline ? 'inline' : 'float', ...(d.rotation ? { rotation: d.rotation } : {}), can, why, image: h.image });
    } else {
      const why = {}; for (const k of ['move', 'resize', 'crop', 'z', 'delete']) why[k] = h === 'same' ? WHY.same : limit ? WHY.big : WHY.other;
      out.push({ ...base, id: `fixed:${page.index}:${i}:${Math.round(d.x)}:${Math.round(d.y)}`, crop: d.crop, z: i, kind: 'float', can: { ...SAFE, copy: !!dataBytes(d.href) }, why, image: own() });
    }
  });
  return out;
}
// HWPX window: the pictures of the top-level paragraphs first..last of the window's section
async function hwpxCandidates(file, win) {
  if (!win) return [];
  const { dir, pkg } = await pkgOf(file), sec = pkg.sections[win.section - 1]; if (!sec) return [];
  const part = await pkg.resolve(sec), en = dir.byName.get(part);
  if (!en || en.usize > 24 * 1024 * 1024) throw new Error('big');
  const xml = new TextDecoder().decode(await readEntry(dir, part, 25 * 1024 * 1024));
  const first = win.first, last = win.last ?? first + (win.count || 32) - 1;
  // top-level paragraphs: depth 0 -> 1 of <hp:p>
  const re = /<(\/?)hp:p\b[^>]*?(\/?)>/g, spans = []; let depth = 0, m, start = 0;
  while ((m = re.exec(xml))) { if (m[2] === '/') continue; if (m[1] === '/') { if (--depth === 0) spans.push([start, m.index + m[0].length]); } else if (depth++ === 0) start = m.index; }
  const lo = spans[first - 1]?.[0] ?? 0, hi = spans[last - 1]?.[1] ?? xml.length;
  const out = [];
  const sizes = new Map();
  for (const [ord, p] of listPics(xml).entries()) {
    if (p.a < lo || p.a >= hi) continue;
    const r = readPic(xml.slice(p.a, p.b));
    let size = sizes.get(r.bin);
    if (size === undefined) { try { size = (await hwpxBin(file, r.bin)).bytes.length; } catch { size = 0; } sizes.set(r.bin, size); }
    const ext = await binExt(file, r.bin);
    out.push({ id: `${part}#${ord}`, part, w: r.w, h: r.h, size, crop: r.crop, z: r.z, inline: r.treatAsChar, inGroup: p.inGroup, inHF: p.inHF, rotation: r.angle, bin: r.bin, copy: !ext || OK_COPY.test('x.' + ext),
      image: async () => { const { bytes, name } = await hwpxBin(file, r.bin); return toImage(bytes, name); } });
  }
  return out;
}
// Binary HWP: the pictures of the rebuild model, numbered the way the HWPX writer writes them
const models = new WeakMap();
async function hwpCandidates(file) {
  if (!models.has(file)) models.set(file, (async () => {
    const [{ load }, { picturesOf, picId }] = await Promise.all([import('../rebuild/hwp/hwp-rebuild.mjs?v=0'), import('../rebuild/hwp/hwp-pic-edit.mjs?v=0')]);
    const m = await load(file), out = [];
    for (let si = 0; si < m.sections.length; si++) picturesOf(m, si).forEach(({ run }, ord) => {
      const p = run.pic; if (p.placeholder) return;
      const b = m.bin.get(p.bin); if (!b) return;
      const cr = p.cropRect;
      out.push({ id: picId(si, ord), part: `Contents/section${si}.xml`, w: p.w / 100, h: p.h / 100, size: b.blob.size, crop: cr ? { l: cr.l / cr.r, t: cr.t / cr.b, r: 0, b: 0 } : { l: 0, t: 0, r: 0, b: 0 }, z: p.z | 0, inline: !p.place || p.place.inline, inGroup: false, inHF: false, rotation: 0, copy: /^(png|jpe?g|gif|bmp)$/.test(b.ext),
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
