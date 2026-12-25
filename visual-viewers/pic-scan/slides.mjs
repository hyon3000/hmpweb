// Scanner for the slide views (pptx pptm ppsx ppsm potx potm): the pictures a slide already holds, as the picture editor needs them.
// Contract: docs/picture-editing.md section 2. The parsing is shared with the writer (pic-edit/pptx.mjs).
//
// Binary .ppt / .pps / .pot: a deck that holds pictures is shown as slides (office-region/mount-ppt-pictures.mjs builds the slides from the
// PPT model as an in-memory PPTX and the PPTX slide view draws them). That view's root carries `hmpPptx = { fileFor }`; the scan reads the small PPTX of each slide (`hmpPptx.fileFor(i)`)
// and gives each picture the id the PPT save resolves: 's<slide>.sh<n>' (the writer numbers shapes: p:cNvPr id = n + 2). A deck without
// pictures keeps the plain text view, so supports() is false there.
import { openPackage } from '../office-region/ooxml-parts.mjs?v=328752b0';
import { imageInfo } from '../rebuild/common/bytes.mjs?v=2922f7f6';
import { matchPlaceholder } from '../office-region/pptx-placeholder.mjs?v=74444e8c';
import { parseSlide, parseXml, kid, path, local, attr, srcRect, EMU_PT } from '../pic-edit/pptx.mjs?v=9593ad7e';

const EXT = /^(pptx|pptm|ppsx|ppsm|potx|potm)$/i;
const dec = new TextDecoder();
const PPT = /^(ppt|pps|pot)$/i;
const rootOf = container => container?.querySelector?.('[data-hmp-pptx-pages]') ?? null;
export const supports = (ext, container) => { const r = rootOf(container); return !!r && (EXT.test(ext || '') || (PPT.test(ext || '') && !!r.hmpPptx?.fileFor)); };

const cache = new WeakMap();   // file -> { pkg, slides: [part], size, text: Map }
async function open(file) {   // no signal: the package is cached for later scans, so one scan being cancelled must not break it
  let c = cache.get(file); if (c) return c;
  const pkg = await openPackage(file), read = async n => dec.decode(await pkg.readPart(n, 8 * 1024 * 1024));
  const pres = await read(pkg.main), root = parseXml(pres), p = kid(root.kids.find(k => local(k) === 'presentation'), 'sldIdLst');
  const sz = kid(root.kids.find(k => local(k) === 'presentation'), 'sldSz');
  const slides = [];
  for (const id of p?.kids ?? []) { const rid = /\s[\w.-]+:id\s*=\s*"([^"]*)"/.exec(id.attrs)?.[1]; try { slides.push(await pkg.relationship(pkg.main, i => i === rid)); } catch { slides.push(null); } }
  c = { pkg, slides, read, size: sz ? { w: +attr(sz, 'cx') / EMU_PT, h: +attr(sz, 'cy') / EMU_PT } : null, parsed: new Map(), layout: new Map() };
  cache.set(file, c); return c;
}
const rel = (c, part, pred) => c.pkg.relationship(part, pred).catch(() => null);

// A placeholder without its own position (most titles and bodies) takes the layout's box, then the master's: the same lookup as the slide drawing
// (office-region/pptx-placeholder.mjs, the same function the slide drawing calls; the master is matched by what the layout shape says).
async function placeholderBox(c, slidePart, ph) {
  if (!ph) return null;
  const lp = await rel(c, slidePart, (_, t) => t?.endsWith('/slideLayout')), mp = lp ? await rel(c, lp, (_, t) => t?.endsWith('/slideMaster')) : null;
  const shapesOf = async part => { let s = c.layout.get(part); if (!s) c.layout.set(part, s = parseSlide(await c.read(part))); return (s.tree?.kids ?? []).filter(k => local(k) === 'sp' && phOf(k)); };
  const find = (shapes, p) => matchPlaceholder({ type: attr(p, 'type'), idx: attr(p, 'idx') }, shapes.map(k => ({ type: attr(phOf(k), 'type'), idx: attr(phOf(k), 'idx'), ref: k })));
  const l = lp ? find(await shapesOf(lp), ph) : null, m = mp ? find(await shapesOf(mp), l ? phOf(l) : ph) : null;
  for (const sh of [l, m]) {
    const xf = sh && path(sh, 'spPr', 'xfrm'), off = kid(xf, 'off'), ext = kid(xf, 'ext');
    if (off && ext) return { x: +attr(off, 'x'), y: +attr(off, 'y'), w: +attr(ext, 'cx'), h: +attr(ext, 'cy'), rot: 0, flipH: false, flipV: false };
  }
  return null;
}
const phOf = k => path(k, 'nvSpPr', 'nvPr', 'ph') ?? path(k, 'nvPicPr', 'nvPr', 'ph');
const layoutBox = (c, slidePart, pic) => placeholderBox(c, slidePart, pic.ph);   // a picture placeholder without its own position
async function background(c, slidePart, slideXml) {   // a plain colour only; anything else is white
  const find = x => { const bg = path(parseSlide(x).sld, 'cSld', 'bg'), sf = path(bg, 'bgPr', 'solidFill'), clr = sf?.kids[0]; return clr && local(clr) === 'srgbClr' ? '#' + attr(clr, 'val') : null; };
  return find(slideXml) || '#fff';
}

async function toImage(c, media, name) {
  const bytes = await c.pkg.readPart(media, 24 * 1024 * 1024), info = imageInfo(bytes);
  if (info && (info.mime === 'image/png' || info.mime === 'image/jpeg')) return { bytes, mime: info.mime, pxWidth: info.w, pxHeight: info.h, name };
  const ext = media.split('.').pop().toLowerCase(), pngName = name.replace(/\.[A-Za-z0-9]+$/, '') + '.png';
  if (ext === 'emf' || ext === 'wmf') {   // Windows metafiles: drawn by the viewer's own renderer, then kept as PNG
    const { renderMetafile } = await import('../office-region/emf-render.mjs?v=c4d20225');
    const r = await renderMetafile(bytes, { width: 1600, height: 1200 }), cv = r.canvas;
    const blob = await new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('png'))), 'image/png'));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', pxWidth: cv.width, pxHeight: cv.height, name: pngName };
  }
  const { prepareImage } = await import('../doc-picture-image.mjs?v=ca51e963');   // GIF, BMP, TIFF, WebP...
  const r = await prepareImage(new Blob([bytes]), pngName); return r.image;
}

export async function scan(ctx) {
  const root = rootOf(ctx.container), asPpt = PPT.test(ctx.ext || '') && !!root?.hmpPptx?.fileFor;
  const { pages = [], signal } = ctx, out = [];
  const hideOn = async (page, cid, on) => {   // the set lives on the view, so a second scan sees what is hidden
    const set = new Set(root?.hmpSlideSkips?.get(page + 1) ?? []); on ? set.add(String(cid)) : set.delete(String(cid));
    if (root?.hmpRedrawSlide) await root.hmpRedrawSlide(page + 1, set);
  };
  // only the slides on screen and one screen around them (a deck of hundreds of slides: the slide view keeps a few alive; the view asks again when it is scrolled)
  const vh = globalThis.innerHeight || 800, near = pg => !pg.rect || (pg.rect.top < vh * 2.5 && pg.rect.top + pg.rect.height > -vh * 1.5);
  for (const pg of pages.filter(near)) {
    const c = await open(asPpt ? await root.hmpPptx.fileFor(pg.index) : ctx.file); signal?.throwIfAborted();   // a PPT slide is a small PPTX of its own: its only slide is slide 0
    const part = c.slides[asPpt ? 0 : pg.index]; if (!part) continue;
    let rec = c.parsed.get(part);
    if (!rec) {
      const xml = await c.read(part); rec = { xml, s: parseSlide(xml), rels: new Map(), cover: await background(c, part, xml) }; c.parsed.set(part, rec);
      if (c.parsed.size > 24) c.parsed.delete(c.parsed.keys().next().value);
    }
    // overText (contract item 18): the picture is drawn after (in front of) a text shape whose frame it overlaps, so a click on it selects the picture, not the text
    const frames = []; for (const t of rec.s.texts) { const xf = t.xf ?? await placeholderBox(c, part, t.ph); if (!xf) continue; const m = t.m, cx = xf.x + xf.w / 2, cy = xf.y + xf.h / 2, X = m[0] * cx + m[2] * cy + m[4], Y = m[1] * cx + m[3] * cy + m[5], w = xf.w * Math.hypot(m[0], m[1]), h = xf.h * Math.hypot(m[2], m[3]); frames.push({ order: t.order, x: X - w / 2, y: Y - h / 2, w, h }); }
    const over = (p, b) => frames.some(f => f.order < p.order && f.x < b.x + b.w && f.x + f.w > b.x && f.y < b.y + b.h && f.y + f.h > b.y);
    const ids = new Map(); for (const p of rec.s.pics) ids.set(p.id, (ids.get(p.id) || 0) + 1);
    let z = 0;
    for (const p of rec.s.pics) {
      z++;
      if (p.hidden || p.id == null || !p.rid) continue;   // not drawn, or a linked picture the viewer cannot show
      let xf = p.xf ? { ...p.xf } : null, inherited = false;
      if (!xf) { xf = await layoutBox(c, part, p); inherited = !!xf; if (!xf) continue; }
      // the box on the slide: the picture's own frame through its groups' transforms
      const m = p.m, cx = xf.x + xf.w / 2, cy = xf.y + xf.h / 2, X = m[0] * cx + m[2] * cy + m[4], Y = m[1] * cx + m[3] * cy + m[5];
      const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]), w = xf.w * sx, h = xf.h * sy;
      const rotation = ((xf.rot + (p.groups.length ? Math.atan2(m[1], m[0]) * 180 / Math.PI : 0)) % 360 + 360) % 360;
      const flipped = xf.flipH || xf.flipV, rotated = rotation > 0.01 && rotation < 359.99;
      const crop = srcRect(kid(p.node, 'blipFill'));
      const negative = Object.values(crop).some(v => v < 0), tiled = !!kid(kid(p.node, 'blipFill'), 'tile');
      const grouped = p.groups.length > 0, dup = ids.get(p.id) > 1;
      const can = { move: true, resize: true, crop: true, z: true, delete: true, copy: true }, why = {};
      const off = (k, t) => { if (can[k]) { can[k] = false; why[k] = t; } };
      if (dup) for (const k of ['move', 'resize', 'crop', 'z', 'delete']) off(k, 'This picture shares its number with another shape, so it cannot be edited safely.');
      if (!p.plainGroups) { off('move', 'This picture is in a turned or flipped group, so it cannot be moved here.'); off('resize', 'This picture is in a turned or flipped group, so it cannot be resized here.'); }
      if (rotated) { off('resize', 'This picture is turned. Resizing a turned picture is not available here.'); off('crop', 'This picture is turned. Cropping a turned picture is not available here.'); }
      else if (flipped) off('crop', 'This picture is flipped. Cropping a flipped picture is not available here.');
      if (negative || tiled) off('crop', 'This picture has extra space or a pattern fill, so it cannot be cropped here.');
      if (grouped) off('z', 'This picture is inside a group. Its order inside the group is kept.');
      const target = await rel(c, part, id => id === p.rid);
      if (!target) { off('copy', 'The picture could not be read from the file.'); }
      const nameOf = (target || 'picture.png').split('/').pop();
      out.push({
        id: asPpt ? `s${pg.index}.sh${+p.id - 2}` : `${part}#${p.id}`, page: pg.index, part, x: (X - w / 2) / EMU_PT, y: (Y - h / 2) / EMU_PT, width: w / EMU_PT, height: h / EMU_PT,
        crop, z, kind: 'page', overText: over(p, { x: (X - w / 2), y: (Y - h / 2), w, h }), ...(rotated ? { rotation } : {}), can, ...(Object.keys(why).length ? { why } : {}), inherited,
        cover: rec.cover, hide: on => hideOn(pg.index, p.id, !!on), image: () => toImage(c, target, nameOf),
      });
    }
  }
  return out;
}
