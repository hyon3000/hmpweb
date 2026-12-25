// OpenRaster (.ora): a ZIP with mimetype (first, stored), stack.xml, data/*.png, mergedimage.png and Thumbnails/thumbnail.png.
import { readDirectory, readEntry } from '../../doc-edit-zip.mjs?v=677f8fd7';
import { zipBlob } from '../../rebuild/common/zip-writer.mjs?v=0c7a7ca7';
import { friendly, encodePng, decodePng, checkBudget, blobBytes } from './codec.mjs?v=582f2b55';
import { flatten, thumbnail, isBlend, maskAt } from './blend.mjs?v=e63ca072';

const OPS = { 'svg:src-over': 'normal', 'svg:multiply': 'multiply', 'svg:screen': 'screen', 'svg:overlay': 'overlay', 'svg:darken': 'darken', 'svg:lighten': 'lighten', 'svg:color-dodge': 'color-dodge', 'svg:color-burn': 'color-burn', 'svg:hard-light': 'hard-light', 'svg:soft-light': 'soft-light', 'svg:difference': 'difference', 'svg:exclusion': 'exclusion', 'svg:hue': 'hue', 'svg:saturation': 'saturation', 'svg:color': 'color', 'svg:luminosity': 'luminosity' };
const OP_OF = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k]));
const BAD = 'This OpenRaster file is damaged or incomplete, so it could not be opened.';
const dec = new TextDecoder(), te = new TextEncoder();

// ---- a tiny XML reader (stack.xml only needs elements and attributes) ----
const unesc = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[e]);
export function parseXml(src) {
  const root = { name: '#root', attrs: {}, kids: [] }, stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[2] === undefined) continue;
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const attrs = {}; for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unesc(a[2] ?? a[3]);
    const el = { name: m[2], attrs, kids: [] }; stack[stack.length - 1].kids.push(el);
    if (!m[4]) stack.push(el);
  }
  return root;
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };

export async function readOra(file) {
  let dir;
  try { dir = await readDirectory(file); } catch { throw friendly(BAD, 'bad-file'); }
  const sx = await readEntry(dir, 'stack.xml', 16 * 1024 * 1024).catch(() => null);
  if (!sx) throw friendly(BAD, 'bad-file');
  const image = parseXml(dec.decode(sx)).kids.find(k => k.name === 'image');
  if (!image) throw friendly(BAD, 'bad-file');
  const width = Math.round(num(image.attrs.w)), height = Math.round(num(image.attrs.h)), notes = [];
  if (!(width > 0 && height > 0)) throw friendly(BAD, 'bad-file');
  const doc = { width, height, layers: [], notes };
  const xres = num(image.attrs.xres); if (xres > 0) doc.resolution = xres;
  const top = image.kids.find(k => k.name === 'stack');
  if (!top) throw friendly(BAD, 'bad-file');
  // collect the layer elements, top -> bottom, with their group path, offsets and the product of folder opacities
  const found = []; const unknown = new Set(); let groupBlend = 0, missing = 0;
  const walk = (stack, path, ox, oy, op, vis) => {
    const sopa = num(stack.attrs.opacity, 1), svis = stack.attrs.visibility !== 'hidden';
    for (const k of stack.kids) {
      if (k.name === 'stack') { const nm = k.attrs.name || 'Group', o = k.attrs['composite-op']; if (o && o !== 'svg:src-over' && o !== 'svg:plus' && o !== 'pass-through') groupBlend++; walk(k, path.concat(nm), ox + Math.round(num(k.attrs.x)), oy + Math.round(num(k.attrs.y)), op * num(k.attrs.opacity, 1), vis && k.attrs.visibility !== 'hidden'); }
      else if (k.name === 'layer') found.push({ el: k, path, ox, oy, op, vis });
    }
    void sopa; void svis;
  };
  walk(top, [], Math.round(num(top.attrs.x)), Math.round(num(top.attrs.y)), 1, top.attrs.visibility !== 'hidden');
  let est = 0;
  for (const f of found) { est += 0; void f; }
  for (let i = found.length - 1; i >= 0; i--) {   // bottom first
    const { el, path, ox, oy, op, vis } = found[i], a = el.attrs;
    const bytes = a.src ? await readEntry(dir, a.src, 512 * 1024 * 1024).catch(() => null) : null;
    if (!bytes) { missing++; continue; }
    const png = await decodePng(bytes);
    est += png.width * png.height; checkBudget(est);
    let blend = OPS[a['composite-op'] || 'svg:src-over'];
    if (!blend) { unknown.add(a['composite-op']); blend = 'normal'; }
    const L = { name: a.name || 'Layer', x: Math.round(num(a.x)) + ox, y: Math.round(num(a.y)) + oy, width: png.width, height: png.height, data: png.data instanceof Uint8ClampedArray ? png.data : new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length), opacity: num(a.opacity, 1) * op, visible: a.visibility !== 'hidden' && vis, blend };
    if (path.length) L.group = path.slice();
    if (a.edit_locked === 'true' || a.edit_locked === '1') L.locked = true;
    doc.layers.push(L);
  }
  if (missing) notes.push(`${missing} layer${missing > 1 ? 's' : ''} listed in the file could not be found inside it and ${missing > 1 ? 'were' : 'was'} left out.`);
  if (unknown.size) notes.push(`Blend mode${unknown.size > 1 ? 's' : ''} ${[...unknown].join(', ')} ${unknown.size > 1 ? 'are' : 'is'} not available in Paint; Normal is used instead.`);
  if (groupBlend) notes.push('A folder blend mode was ignored.');
  if (!doc.layers.length) throw friendly('This OpenRaster file has no layers that Paint could read.', 'bad-file');
  return doc;
}

// Masks are not part of OpenRaster: they are folded into the layer's own transparency.
function bakeMask(L) {
  if (!L.mask || L.mask.enabled === false || !L.width || !L.height) return L.data;
  const d = new Uint8ClampedArray(L.data);
  for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) { const i = (y * L.width + x) * 4 + 3; d[i] = Math.round(d[i] * maskAt(L.mask, x + L.x, y + L.y) / 255); }
  return d;
}
export async function writeOra(doc) {
  const entries = [{ name: 'mimetype', data: 'image/openraster', store: true }];
  // stack.xml lists the top layer first; groups become nested <stack> elements
  const lines = []; const open = []; let ind = 2;
  const pad = () => ' '.repeat(ind);
  const layers = doc.layers, order = [];
  for (let i = layers.length - 1; i >= 0; i--) order.push(i);
  const files = new Map(); let n = 0;
  for (const i of order) {
    const L = layers[i], g = L.group || [];
    let common = 0; while (common < open.length && common < g.length && open[common] === g[common]) common++;
    while (open.length > common) { open.pop(); ind--; lines.push(pad() + '</stack>'); }
    for (let k = common; k < g.length; k++) { lines.push(pad() + `<stack name="${esc(g[k])}" opacity="1.0" visibility="visible" isolation="isolate" composite-op="svg:src-over">`); open.push(g[k]); ind++; }
    const src = `data/layer${String(++n).padStart(3, '0')}.png`; files.set(i, src);
    lines.push(pad() + `<layer name="${esc(L.name)}" src="${src}" x="${L.x}" y="${L.y}" opacity="${Math.max(0, Math.min(1, L.opacity ?? 1)).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0')}" visibility="${L.visible === false ? 'hidden' : 'visible'}" composite-op="${OP_OF[isBlend(L.blend) ? L.blend : 'normal']}"${L.locked ? ' edit_locked="true"' : ''}/>`);
  }
  while (open.length) { open.pop(); ind--; lines.push(pad() + '</stack>'); }
  const dpi = doc.resolution > 0 ? ` xres="${doc.resolution}" yres="${doc.resolution}"` : '';
  const xml = `<?xml version='1.0' encoding='UTF-8'?>\n<image version="0.0.3" w="${doc.width}" h="${doc.height}"${dpi}>\n <stack opacity="1.0" visibility="visible" isolation="isolate" composite-op="svg:src-over">\n${lines.join('\n')}\n </stack>\n</image>\n`;
  entries.push({ name: 'stack.xml', data: te.encode(xml) });
  for (const [i, src] of files) { const L = layers[i]; entries.push({ name: src, data: await pngBytes(L.width, L.height, bakeMask(L)) }); }
  const flat = flatten(doc);
  entries.push({ name: 'mergedimage.png', data: await pngBytes(doc.width, doc.height, flat) });
  const t = thumbnail(flat, doc.width, doc.height, 256);
  entries.push({ name: 'Thumbnails/thumbnail.png', data: await pngBytes(t.width, t.height, t.data) });
  return zipBlob(entries, 'image/openraster');
}
async function pngBytes(w, h, data) { if (!w || !h) { w = h = 1; data = new Uint8ClampedArray(4); } return blobBytes(await encodePng(w, h, data)); }
