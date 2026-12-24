// GIMP XCF reader (GIMP 2.x files, 8 bits per channel). RGB, gray and indexed images, tiles stored raw, RLE or zlib,
// layer offsets, opacity, visibility, modes, layer groups, layer masks. Writing XCF is not offered.
import { inflate } from '../../office-region/flate.mjs?v=0';
import { friendly, checkBudget } from './codec.mjs?v=0';

const BAD = 'This GIMP file is damaged or is not a GIMP picture, so it could not be opened.';
// GIMP 2.10 layer mode numbers -> canvas blend names. null = not available in Paint (Normal is used, with a note).
const MODES = {
  0: 'normal', 28: 'normal', 61: 'normal', 3: 'multiply', 30: 'multiply', 4: 'screen', 31: 'screen', 5: 'overlay', 23: 'overlay', 6: 'difference', 32: 'difference',
  9: 'darken', 35: 'darken', 10: 'lighten', 36: 'lighten', 11: 'hue', 37: 'hue', 12: 'saturation', 38: 'saturation', 13: 'color', 39: 'color', 14: 'luminosity', 40: 'luminosity', 56: 'luminosity',
  16: 'color-dodge', 42: 'color-dodge', 17: 'color-burn', 43: 'color-burn', 18: 'hard-light', 44: 'hard-light', 19: 'soft-light', 45: 'soft-light', 52: 'exclusion',
};
const MODE_NAMES = { 1: 'Dissolve', 2: 'Behind', 7: 'Addition', 8: 'Subtract', 15: 'Divide', 20: 'Grain extract', 21: 'Grain merge', 22: 'Color erase', 24: 'LCH hue', 25: 'LCH chroma', 26: 'LCH color', 27: 'LCH lightness', 29: 'Behind', 33: 'Addition', 34: 'Subtract', 41: 'Divide', 46: 'Grain extract', 47: 'Grain merge', 48: 'Vivid light', 49: 'Pin light', 50: 'Linear light', 51: 'Hard mix', 53: 'Linear burn', 54: 'Luma darken only', 55: 'Luma lighten only', 57: 'Color erase', 58: 'Erase', 59: 'Merge', 60: 'Split' };

const blendOf = (m) => MODES[m];
export async function readXcf(file) {
  const size = file.size;
  const rd = async (at, n) => { if (at < 0 || n < 0 || at + n > size) throw Error('xcf range'); return new Uint8Array(await file.slice(at, at + n).arrayBuffer()); };
  try { return await parse(file, size, rd); }
  catch (e) { if (e?.friendly) throw e; throw friendly(BAD, 'bad-file'); }
}
async function parse(file, size, rd) {
  const head = await rd(0, Math.min(size, 14 + 16));
  const magic = new TextDecoder().decode(head.subarray(0, 9));
  if (magic !== 'gimp xcf ') throw friendly(BAD, 'bad-file');
  const vs = new TextDecoder().decode(head.subarray(9, 13));
  const ver = vs === 'file' ? 0 : parseInt(vs.slice(1), 10);
  if (!(ver >= 0 && ver <= 99)) throw friendly(BAD, 'bad-file');
  const wide = ver >= 11, ps = wide ? 8 : 4;
  let pos = 14;
  const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u32at = async (at) => dv(await rd(at, 4)).getUint32(0);
  const ptrAt = async (at) => { const v = dv(await rd(at, ps)); return wide ? Number(v.getBigUint64(0)) : v.getUint32(0); };
  const str = async (at) => { const n = await u32at(at); if (n > 1 << 20) throw Error('xcf string'); const b = await rd(at + 4, n); return { s: new TextDecoder().decode(b.subarray(0, Math.max(0, n - 1))), end: at + 4 + n }; };
  const width = await u32at(pos), height = await u32at(pos + 4), baseType = await u32at(pos + 8); pos += 12;
  if (!(width > 0 && height > 0)) throw friendly(BAD, 'bad-file');
  const notes = [];
  if (ver >= 4) {
    const prec = await u32at(pos); pos += 4;
    const eightBit = ver >= 7 ? (prec === 100 || prec === 150) : prec === 0;
    if (!eightBit) throw friendly('This GIMP picture uses more than 8 bits per colour. In GIMP use Image > Precision > 8 bit integer, save it again, and open it here.', 'unsupported');
    if (ver >= 7 && prec === 100) notes.push('This GIMP picture stores its colours as linear light; they are shown as saved, so they may look different from GIMP.');
  }
  // properties
  const readProps = async (at) => {
    const props = [];
    for (;;) {
      const type = await u32at(at), n = await u32at(at + 4); at += 8;
      if (type === 0) return { props, end: at };
      props.push({ type, size: n, at }); at += n;
      if (props.length > 5000) throw Error('xcf props');
    }
  };
  const hp = await readProps(pos); pos = hp.end;
  let compression = 1, colormap = null, resolution = null;
  for (const p of hp.props) {
    if (p.type === 17) compression = (await rd(p.at, 1))[0];
    else if (p.type === 1) { const n = await u32at(p.at); const b = await rd(p.at + 4, Math.min(n * 3, p.size - 4)); colormap = b; }
    else if (p.type === 19) { const v = dv(await rd(p.at, 8)); resolution = v.getFloat32(0); }
  }
  if (![0, 1, 2].includes(compression)) throw friendly('This GIMP file uses a compression Paint cannot read yet. In GIMP use File > Export As and choose PNG, or save the XCF again.', 'unsupported');
  const doc = { width, height, layers: [], notes };
  if (resolution > 0 && resolution < 100000) doc.resolution = Math.round(resolution * 100) / 100;
  // layer pointer list
  const layerPtrs = [];
  for (;;) { const q = await ptrAt(pos); pos += ps; if (!q) break; layerPtrs.push(q); if (layerPtrs.length > 100000) throw Error('xcf layers'); }
  // read each layer's header
  const items = [];
  for (const lp of layerPtrs) {
    let at = lp; const w = await u32at(at), h = await u32at(at + 4), type = await u32at(at + 8); at += 12;
    const nm = await str(at); at = nm.end;
    const pr = await readProps(at); at = pr.end;
    const hier = await ptrAt(at), maskPtr = await ptrAt(at + ps);
    const it = { w, h, type, name: nm.s, hier, maskPtr, x: 0, y: 0, opacity: 1, visible: true, mode: 0, group: false, path: null, locked: false, applyMask: true, text: null };
    for (const p of pr.props) {
      if (p.type === 6) it.opacity = (await u32at(p.at)) / 255;
      else if (p.type === 33) it.opacity = dv(await rd(p.at, 4)).getFloat32(0);
      else if (p.type === 7) it.mode = await u32at(p.at);
      else if (p.type === 8) it.visible = (await u32at(p.at)) !== 0;
      else if (p.type === 15) { const v = dv(await rd(p.at, 8)); it.x = v.getInt32(0); it.y = v.getInt32(4); }
      else if (p.type === 29) it.group = true;
      else if (p.type === 30) { const b = dv(await rd(p.at, p.size)); it.path = []; for (let i = 0; i + 4 <= p.size; i += 4) it.path.push(b.getUint32(i)); }
      else if (p.type === 28 || p.type === 10 && false) it.locked = (await u32at(p.at)) !== 0;
      else if (p.type === 11) it.applyMask = (await u32at(p.at)) !== 0;
      else if (p.type === 21 && p.size < 1 << 20) it.text = textFromParasites(await rd(p.at, p.size));
    }
    items.push(it);
  }
  // GIMP writes no path for a top-level item: its place is its index among the top-level items, counted from the top
  { let top = 0; for (const it of items) if (!it.path) it.path = [top++]; }
  // total pixels
  let tot = 0; for (const it of items) if (!it.group) tot += it.w * it.h;
  checkBudget(tot);
  // group chain for each item
  const byPath = new Map(); for (const it of items) if (it.path && it.group) byPath.set(it.path.join('/'), it);
  let nGroupOp = 0, nIsolated = 0, nUnknown = new Set();
  const out = [];
  for (let i = items.length - 1; i >= 0; i--) {   // the file lists top first; the document wants bottom first
    const it = items[i]; if (it.group) continue;
    const chain = []; let vis = it.visible, opacity = it.opacity;
    if (it.path && it.path.length > 1) for (let k = 1; k < it.path.length; k++) { const g = byPath.get(it.path.slice(0, k).join('/')); if (g) { chain.push(g.name); if (g.mode !== 61 && blendOf(it.mode) !== 'normal') nIsolated++; if (!g.visible) vis = false; if (g.opacity < 1) { opacity *= g.opacity; nGroupOp++; } } }
    let blend = blendOf(it.mode);
    if (!blend) { blend = 'normal'; nUnknown.add(MODE_NAMES[it.mode] || 'mode ' + it.mode); }
    const L = { name: it.name, x: it.x, y: it.y, width: it.w, height: it.h, data: null, opacity, visible: vis, blend };
    if (chain.length) L.group = chain;
    if (it.locked) L.locked = true;
    if (it.text) L.text = it.text;
    if (it.w > 0 && it.h > 0) {
      const t = await loadHierarchy(it.hier, it.w, it.h, rd, ptrAt, u32at, compression, ps, size);
      L.data = toRgba(t.data, t.bpp, it.type, it.w, it.h, colormap);
      if (it.maskPtr) {
        const mp = it.maskPtr; let at = mp; const mw = await u32at(at), mh = await u32at(at + 4); at += 8;
        const nm = await str(at); at = nm.end; const pr = await readProps(at); at = pr.end;
        const mh_ptr = await ptrAt(at);
        if (mw === it.w && mh === it.h && mh_ptr) {
          const mt = await loadHierarchy(mh_ptr, mw, mh, rd, ptrAt, u32at, compression, ps, size);
          const m = new Uint8Array(mw * mh); for (let q = 0; q < m.length; q++) m[q] = mt.data[q * mt.bpp];
          L.mask = { x: it.x, y: it.y, width: mw, height: mh, data: m, enabled: it.applyMask };
        }
      }
    } else { L.x = 0; L.y = 0; L.width = 1; L.height = 1; L.data = new Uint8ClampedArray(4); }
    out.push(L);
  }
  doc.layers = out;
  if (nGroupOp) notes.push('Layer-group opacity was multiplied into the layers inside the group.');
  if (nIsolated) notes.push('Some GIMP groups are not set to Pass Through. Paint blends the layers inside them directly with the layers below, so the result can look different from GIMP.');
  if (nUnknown.size) notes.push(`Layer mode${nUnknown.size > 1 ? 's' : ''} ${[...nUnknown].join(', ')} ${nUnknown.size > 1 ? 'are' : 'is'} not available in Paint; Normal is used instead.`);
  if (!out.length) throw friendly('This GIMP file has no layers with pictures in them.', 'bad-file');
  return doc;
}
// Text of a GIMP text layer: the "gimp-text-layer" parasite holds s-expressions such as (text "Hello") (font "Sans") (font-size 24.0).
function textFromParasites(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let o = 0;
  while (o + 12 <= b.length) {
    const n = dv.getUint32(o); o += 4; if (o + n > b.length) break;
    const name = new TextDecoder().decode(b.subarray(o, o + Math.max(0, n - 1))); o += n;
    const sz = dv.getUint32(o + 4); o += 8; const data = b.subarray(o, o + sz); o += sz;
    if (name === 'gimp-text-layer') {
      const s = new TextDecoder().decode(data), m = /\(text\s+"((?:\\.|[^"\\])*)"/.exec(s); if (!m) return null;
      const un = (x) => x.replace(/\\(.)/g, (_, c) => c === 'n' ? '\n' : c);
      const f = /\(font\s+"((?:\\.|[^"\\])*)"/.exec(s), fs = /\(font-size\s+([0-9.]+)/.exec(s), c = /\(color\s+\(color-rgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)/.exec(s);
      const hx = (v) => ('0' + Math.round(Math.max(0, Math.min(1, +v)) * 255).toString(16)).slice(-2);
      return { text: un(m[1]), font: f ? un(f[1]) : 'sans-serif', size: fs ? parseFloat(fs[1]) : 0, color: c ? '#' + hx(c[1]) + hx(c[2]) + hx(c[3]) : '#000000' };
    }
  }
  return null;
}
function toRgba(src, bpp, type, w, h, cmap) {
  const n = w * h, out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const s = i * bpp, d = i * 4;
    if (type === 0 || type === 1) { out[d] = src[s]; out[d + 1] = src[s + 1]; out[d + 2] = src[s + 2]; out[d + 3] = type === 1 ? src[s + 3] : 255; }
    else if (type === 2 || type === 3) { out[d] = out[d + 1] = out[d + 2] = src[s]; out[d + 3] = type === 3 ? src[s + 1] : 255; }
    else { const v = src[s]; out[d] = cmap?.[v * 3] ?? 0; out[d + 1] = cmap?.[v * 3 + 1] ?? 0; out[d + 2] = cmap?.[v * 3 + 2] ?? 0; out[d + 3] = type === 5 ? src[s + 1] : 255; }
  }
  return out;
}
// hierarchy -> first level -> tiles. Returns interleaved bytes (w*h*bpp).
async function loadHierarchy(hp, w, h, rd, ptrAt, u32at, compression, ps, fileSize) {
  const bpp = await u32at(hp + 8);
  if (!(bpp >= 1 && bpp <= 4)) throw Error('xcf bpp');
  const lp = await ptrAt(hp + 12), lw = await u32at(lp), lh = await u32at(lp + 4);
  if (lw !== w || lh !== h) throw Error('xcf level size');
  const tx = Math.ceil(w / 64), ty = Math.ceil(h / 64), n = tx * ty;
  const tb = await rd(lp + 8, Math.min(fileSize - (lp + 8), (n + 1) * ps));
  const dv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);
  const ptrs = []; for (let i = 0; i < n; i++) ptrs.push(ps === 8 ? Number(dv.getBigUint64(i * 8)) : dv.getUint32(i * 4));
  const data = new Uint8Array(w * h * bpp);
  for (let t = 0; t < n; t++) {
    const col = t % tx, row = Math.floor(t / tx), tw = Math.min(64, w - col * 64), th = Math.min(64, h - row * 64), px = tw * th, expect = px * bpp;
    const start = ptrs[t]; if (!start) throw Error('xcf tile pointer');
    const next = t + 1 < n ? ptrs[t + 1] : 0;
    const bound = next > start ? next - start : Math.min(fileSize - start, expect * 2 + 64);
    const raw = await rd(start, Math.min(bound, fileSize - start));
    let tile;
    if (compression === 0) tile = raw.subarray(0, expect);
    else if (compression === 1) tile = rleTile(raw, px, bpp);
    else tile = await inflate(raw, { max: expect + 16, partial: true });
    if (!tile || tile.length < expect) throw Error('xcf tile short');
    for (let y = 0; y < th; y++) data.set(tile.subarray(y * tw * bpp, (y + 1) * tw * bpp), ((row * 64 + y) * w + col * 64) * bpp);
  }
  return { data, bpp };
}
// GIMP RLE: one plane per channel, each px bytes: 0..126 repeat the next byte (n+1) times, 127 long repeat (16-bit count),
// 128 long literal (16-bit count), 129..255 literal of 256-n bytes.
function rleTile(b, px, bpp) {
  const out = new Uint8Array(px * bpp); let i = 0;
  for (let c = 0; c < bpp; c++) {
    let o = 0;
    while (o < px) {
      if (i >= b.length) throw Error('xcf rle');
      const v = b[i++];
      if (v >= 128) { let len = 256 - v; if (v === 128) { len = b[i] * 256 + b[i + 1]; i += 2; } if (o + len > px || i + len > b.length) throw Error('xcf rle'); for (let k = 0; k < len; k++) out[(o + k) * bpp + c] = b[i + k]; i += len; o += len; }
      else { let len = v + 1; if (v === 127) { len = b[i] * 256 + b[i + 1]; i += 2; } const val = b[i++]; if (o + len > px) throw Error('xcf rle'); for (let k = 0; k < len; k++) out[(o + k) * bpp + c] = val; o += len; }
    }
  }
  return out;
}
