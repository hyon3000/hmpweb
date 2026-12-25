// GIMP XCF reader and writer (GIMP 2.x files, 8 bits per channel).
// readXcf(file) -> Doc: RGB, gray and indexed images, tiles stored raw, RLE or zlib, layer offsets, opacity, visibility,
//   modes (GIMP 2.10's LCH modes too), lock, layer groups (a group that is not Pass Through gives its mode to its Normal
//   layers), layer masks, resolution, the text of text layers; notes for what Paint shows differently.
// writeXcf(doc, { signal, onProgress, wide }) -> Promise<Blob>: an XCF that GIMP 2.10 opens as it opens its own files: RGB,
//   8-bit gamma precision, every layer with alpha, offsets (negative too), UTF-8 names, opacity, visibility, locks, modes
//   (XCF_MODE_OF), layer masks (cut or extended to the layer box: GIMP masks have the layer's size), Paint's folders as GIMP
//   layer groups (Pass through, nested, with item paths), clipping (layer.clip) as GIMP's Clip to backdrop, resolution, RLE
//   tiles. Version v010 (the lowest that holds GIMP 2.10's layer modes); v011 (64-bit offsets) only past 4 GB or with
//   wide: true. Built as Blob parts, never as one big array; yields to the page every 30 ms (signal: Cancel, AbortError).
//   Doc = the contract of io/index.mjs; also understood when present: layer.lockPixels / lockPosition / lockAlpha /
//   clip, mask.background (value outside the mask box, 0 when missing), doc.active (index of the active layer).
import { inflate } from '../../office-region/flate.mjs?v=7806cbf2';
import { friendly, checkBudget } from './codec.mjs?v=582f2b55';

const BAD = 'This GIMP file is damaged or is not a GIMP picture, so it could not be opened.';
// GIMP 2.10 layer mode numbers -> canvas blend names. null = not available in Paint (Normal is used, with a note).
// 24..27 are GIMP's LCH modes (what XCF_MODE_OF writes for hue / saturation / color / luminosity, as GIMP's own PSD import does).
const MODES = {
  0: 'normal', 28: 'normal', 61: 'normal', 3: 'multiply', 30: 'multiply', 4: 'screen', 31: 'screen', 5: 'overlay', 23: 'overlay', 6: 'difference', 32: 'difference',
  9: 'darken', 35: 'darken', 10: 'lighten', 36: 'lighten', 11: 'hue', 37: 'hue', 24: 'hue', 12: 'saturation', 38: 'saturation', 25: 'saturation', 13: 'color', 39: 'color', 26: 'color',
  14: 'luminosity', 40: 'luminosity', 56: 'luminosity', 27: 'luminosity',
  16: 'color-dodge', 42: 'color-dodge', 17: 'color-burn', 43: 'color-burn', 18: 'hard-light', 44: 'hard-light', 19: 'soft-light', 45: 'soft-light', 52: 'exclusion',
};
const MODE_NAMES = { 1: 'Dissolve', 2: 'Behind', 7: 'Addition', 8: 'Subtract', 15: 'Divide', 20: 'Grain extract', 21: 'Grain merge', 22: 'Color erase', 29: 'Behind', 33: 'Addition', 34: 'Subtract', 41: 'Divide', 46: 'Grain extract', 47: 'Grain merge', 48: 'Vivid light', 49: 'Pin light', 50: 'Linear light', 51: 'Hard mix', 53: 'Linear burn', 54: 'Luma darken only', 55: 'Luma lighten only', 57: 'Color erase', 58: 'Erase', 59: 'Merge', 60: 'Split' };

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
  void baseType;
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
    const it = { w, h, type, name: nm.s, hier, maskPtr, x: 0, y: 0, opacity: 1, visible: true, mode: 0, group: false, path: null, locked: false, applyMask: true, text: null, composite: 0 };
    for (const p of pr.props) {
      if (p.type === 6) it.opacity = (await u32at(p.at)) / 255;
      else if (p.type === 33) it.opacity = Math.round(dv(await rd(p.at, 4)).getFloat32(0) * 1e6) / 1e6;   // float32 0.6 -> 0.6
      else if (p.type === 7) it.mode = await u32at(p.at);
      else if (p.type === 35) it.composite = dv(await rd(p.at, 4)).getInt32(0);   // 2..4: clip to backdrop / to layer, intersection
      else if (p.type === 8) it.visible = (await u32at(p.at)) !== 0;
      else if (p.type === 15) { const v = dv(await rd(p.at, 8)); it.x = v.getInt32(0); it.y = v.getInt32(4); }
      else if (p.type === 29) it.group = true;
      else if (p.type === 30) { const b = dv(await rd(p.at, p.size)); it.path = []; for (let i = 0; i + 4 <= p.size; i += 4) it.path.push(b.getUint32(i)); }
      else if (p.type === 28) it.locked = (await u32at(p.at)) !== 0;   // lock pixels: Paint locks the whole layer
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
  for (const it of items) if (!it.group && it.path) for (let k = 1; k < it.path.length; k++) { const g = byPath.get(it.path.slice(0, k).join('/')); if (g) g.layers = (g.layers || 0) + 1; }
  let nGroupOp = 0, nIsolated = 0, nClipped = 0, nUnknown = new Set();
  const out = [];
  for (let i = items.length - 1; i >= 0; i--) {   // the file lists top first; the document wants bottom first
    const it = items[i]; if (it.group) continue;
    const chain = [], groups = []; let vis = it.visible, opacity = it.opacity;
    if (it.path && it.path.length > 1) for (let k = 1; k < it.path.length; k++) { const g = byPath.get(it.path.slice(0, k).join('/')); if (g) { chain.push(g.name); groups.push(g); if (!g.visible) vis = false; if (g.opacity < 1) { opacity *= g.opacity; nGroupOp++; } } }
    let blend = blendOf(it.mode);
    if (!blend) { blend = 'normal'; nUnknown.add(MODE_NAMES[it.mode] || 'mode ' + it.mode); }
    // groups that are not Pass Through mix their layers first: a Normal layer takes the mode of the nearest such group (exact
    // when it is the group's only layer); otherwise the result can look different from GIMP
    for (const g of groups.reverse()) {
      if (g.mode === 61) continue;
      const gb = blendOf(g.mode) || 'normal';
      if (gb === 'normal') { if (blend !== 'normal') nIsolated++; continue; }
      if (blend === 'normal') { blend = gb; if (g.layers > 1) nIsolated++; } else nIsolated++;
    }
    if (it.composite >= 2 && it.composite <= 4) nClipped++;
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
  if (nIsolated) notes.push('Some GIMP groups are not set to Pass Through, so Paint blends their layers directly with the layers below and the result can look different from GIMP.');
  if (nClipped) notes.push('Some GIMP layers are clipped to the layers below them; Paint shows them without that clipping.');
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
  if (type === 1 && bpp === 4) { out.set(src.subarray(0, n * 4)); return out; }   // RGBA: already in place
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

/* ================================ writer ================================ */
// Paint blend -> [GIMP 2.10 layer mode, blend space]. Every layer is written as GIMP's own PSD import sets Photoshop layers:
// blending and compositing in perceptual RGB (2), composite mode Union (1). That is how a browser canvas mixes layers (W3C
// compositing in sRGB values), so GIMP shows the picture as Paint does. Blend space 0 = the mode has none of its own (Normal,
// Darken, Lighten reuse the composite space); -3 = "Auto" of GIMP's LCH modes (Lab, fixed). readXcf maps every mode back.
export const XCF_MODE_OF = {
  normal: [28, 0], multiply: [30, 2], screen: [31, 2], overlay: [23, 2], darken: [35, 0], lighten: [36, 0], 'color-dodge': [42, 2], 'color-burn': [43, 2],
  'hard-light': [44, 2], 'soft-light': [45, 2], difference: [32, 2], exclusion: [52, 2], hue: [24, -3], saturation: [25, -3], color: [26, -3], luminosity: [27, -3],
};
const PASS_THROUGH = 61, XCF_VERSION = 10, MAX_SIDE = 524288, TILE = 64, MAX_TILE_FACTOR = 1.5;
const P = { END: 0, ACTIVE_LAYER: 2, OPACITY: 6, MODE: 7, VISIBLE: 8, LINKED: 9, LOCK_ALPHA: 10, APPLY_MASK: 11, EDIT_MASK: 12, SHOW_MASK: 13, SHOW_MASKED: 14, OFFSETS: 15, COLOR: 16, COMPRESSION: 17, RESOLUTION: 19, UNIT: 22,
  LOCK_CONTENT: 28, GROUP_ITEM: 29, ITEM_PATH: 30, GROUP_ITEM_FLAGS: 31, LOCK_POSITION: 32, FLOAT_OPACITY: 33, COLOR_TAG: 34, COMPOSITE_MODE: 35, COMPOSITE_SPACE: 36, BLEND_SPACE: 37, FLOAT_COLOR: 38 };
const abortError = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
const utf8 = new TextEncoder();

// Small big-endian byte builder for the file's structures (tile data goes through TileSink).
class Bytes {
  constructor(n = 256) { this.b = new Uint8Array(n); this.v = new DataView(this.b.buffer); this.n = 0; }
  room(k) { if (this.n + k <= this.b.length) return; const nb = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); nb.set(this.b.subarray(0, this.n)); this.b = nb; this.v = new DataView(nb.buffer); }
  u8(x) { this.room(1); this.b[this.n++] = x; return this; }
  u32(x) { this.room(4); this.v.setUint32(this.n, x >>> 0); this.n += 4; return this; }
  i32(x) { this.room(4); this.v.setInt32(this.n, x | 0); this.n += 4; return this; }
  f32(x) { this.room(4); this.v.setFloat32(this.n, x); this.n += 4; return this; }
  ptr(x, ps) { if (ps === 8) { this.room(8); this.v.setBigUint64(this.n, BigInt(x)); this.n += 8; } else this.u32(x); return this; }
  raw(a) { this.room(a.length); this.b.set(a, this.n); this.n += a.length; return this; }
  str(s) { if (!s) return this.u32(0); const e = utf8.encode(s); this.u32(e.length + 1).raw(e).u8(0); return this; }   // GIMP's STRING: length with the zero
  prop(type, write) { const at = this.n; this.u32(type).u32(0); write?.(this); this.v.setUint32(at + 4, this.n - at - 8); return this; }
  done() { return this.b.subarray(0, this.n); }
}
const propU32 = (b, t, v) => b.prop(t, x => x.u32(v)), propI32 = (b, t, v) => b.prop(t, x => x.i32(v));
// The RLE bytes of one drawable's tiles: one reused work buffer; every full buffer becomes a Blob (copied, so browsers may keep
// it out of the page's memory); a drawable's parts go straight into the file's Blob. No single huge array.
const SINK_BYTES = 4 << 20;
class TileSink {
  constructor() { this.buf = new Uint8Array(SINK_BYTES); this.n = 0; this.parts = []; this.bytes = 0; }
  room(k) { if (this.n + k > this.buf.length) this.flush(); }
  flush() { if (this.n) { this.parts.push(new Blob([this.buf.subarray(0, this.n)])); this.bytes += this.n; this.n = 0; } }
  // the parts and length of the drawable written since the last take(); small drawables are kept as a plain copy
  take() {
    if (!this.parts.length) { const out = { parts: this.n ? [this.buf.slice(0, this.n)] : [], bytes: this.n }; this.n = 0; return out; }
    this.flush(); const out = { parts: this.parts, bytes: this.bytes }; this.parts = []; this.bytes = 0; return out;
  }
}
// GIMP RLE of one channel plane (n bytes) into out at o; returns the new end. Runs of 3+ equal bytes are runs, everything else
// literals, never two literals in a row. A literal costs 1 byte more than its length (3 from 128 bytes on) and is followed by a
// run of 3+ bytes that saves at least 1, so a plane never takes more than rleMax(n) bytes (4161 for a full 64 x 64 tile).
function rlePlane(src, n, out, o) {
  let i = 0;
  while (i < n) {
    const v = src[i]; let r = 1;
    while (i + r < n && src[i + r] === v) r++;
    if (r >= 3) {
      if (r < 128) { out[o++] = r - 1; out[o++] = v; } else { out[o++] = 127; out[o++] = r >> 8; out[o++] = r & 255; out[o++] = v; }
      i += r; continue;
    }
    let j = i + r;
    while (j < n && !(j + 2 < n && src[j] === src[j + 1] && src[j] === src[j + 2])) j++;
    const len = j - i;
    if (len < 128) out[o++] = 256 - len; else { out[o++] = 128; out[o++] = len >> 8; out[o++] = len & 255; }
    out.set(src.subarray(i, j), o); o += len; i = j;
  }
  return o;
}
const rleMax = (n) => n + 2 * Math.floor(n / 131) + 3;
const levelCount = (s) => { let n = 1; while (s > TILE) { s = Math.floor(s / 2); n++; } return n; };
const nLevels = (w, h) => Math.max(levelCount(w), levelCount(h));
const tilesOf = (w, h) => Math.ceil(w / TILE) * Math.ceil(h / TILE);
// bytes of a hierarchy with its first level, tiles and GIMP's dummy levels
const bufferBytes = (w, h, tileBytes, ps) => { const L = nLevels(w, h); return 12 + (L + 1) * ps + 8 + (tilesOf(w, h) + 1) * ps + tileBytes + (L - 1) * 12; };
const yieldNow = () => new Promise(r => typeof MessageChannel === 'function' ? (() => { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); r(); }; ch.port2.postMessage(0); })() : setTimeout(r, 0));

// The layers (bottom first, Paint's folder names) as GIMP's tree: folders become group items; consecutive layers with the same
// folder path share the folder (as in the PSD writer). Layers with clip: true clip to the nearest layer below without it (as
// Paint draws them): that base and its clipped layers become a group of their own, "<base name> (clipping)" (GIMP's way to
// show a clipping mask: an isolated group, the clipped layers set to Clip to backdrop; GIMP renames a second item of the same
// name, so the group does not take the base's own name). Returns the items in file order (top first, a group before its
// children).
function buildTree(layers) {
  const root = { kids: [] }, open = [];
  let clipGroup = null;
  for (let i = 0; i < layers.length; i++) {
    const L = layers[i];
    if (L.clip && clipGroup) { clipGroup.kids.push({ group: false, layer: L, clipped: true }); continue; }
    clipGroup = null;
    const g = Array.isArray(L.group) ? L.group.map(s => String(s ?? '')) : [];
    let common = 0; while (common < open.length && common < g.length && open[common].name === g[common]) common++;
    open.length = common;
    for (let k = common; k < g.length; k++) { const node = { group: true, name: g[k], kids: [] }; (open.at(-1) || root).kids.push(node); open.push(node); }
    const parent = open.at(-1) || root;
    if (layers[i + 1]?.clip) { clipGroup = { group: true, name: (String(L.name ?? '') || 'Layer') + ' (clipping)', base: L, kids: [{ group: false, layer: L, isBase: true }] }; parent.kids.push(clipGroup); }
    else parent.kids.push({ group: false, layer: L });
  }
  const items = [];
  const walk = (node, path) => { const k = node.kids; for (let i = 0; i < k.length; i++) { const c = k[k.length - 1 - i]; c.path = path.concat(i); items.push(c); if (c.group) walk(c, c.path); } };
  walk(root, []);
  // a group's box: the union of everything inside it (GIMP computes it again when it loads)
  const box = (n) => { if (!n.kids) return n.box; let r = null; for (const c of n.kids) { const b = box(c); if (b) r = r ? { x0: Math.min(r.x0, b.x0), y0: Math.min(r.y0, b.y0), x1: Math.max(r.x1, b.x1), y1: Math.max(r.y1, b.y1) } : { ...b }; } n.box = r; return r; };
  return { items, root, box };
}
const clampOff = (v) => Math.max(-MAX_SIDE, Math.min(MAX_SIDE, Math.round(Number(v) || 0)));
// One layer of the contract as the writer needs it: a valid size and pixel data (null = transparent).
function prepLayer(L) {
  let w = Math.round(L.width) || 0, h = Math.round(L.height) || 0, data = L.data;
  const x = clampOff(L.x), y = clampOff(L.y);
  if (!(w > 0 && h > 0)) { w = 1; h = 1; data = null; }
  if (w > MAX_SIDE || h > MAX_SIDE) throw friendly('This picture has a layer that is too big for a GIMP file (at most 524,288 pixels wide or tall).', 'too-big');
  if (data && !(data.length >= w * h * 4)) data = null;
  const m = L.mask, mask = m && m.data && Math.round(m.width) > 0 && Math.round(m.height) > 0 && m.data.length >= Math.round(m.width) * Math.round(m.height) ? m : null;
  return { w, h, x, y, data, mask };
}
// A mask in the layer's box (GIMP masks have the layer's size): cut or extended; outside its own box a mask has its background
// value (0, hidden, when it has none: what blend.mjs and the PSD / ORA writers use).
function maskForLayer(m, p) {
  const src = ArrayBuffer.isView(m.data) ? m.data : Uint8Array.from(m.data);
  const mx = Math.round(m.x) || 0, my = Math.round(m.y) || 0, mw = Math.round(m.width), mh = Math.round(m.height);
  if (mx === p.x && my === p.y && mw === p.w && mh === p.h) return src;
  const md = new Uint8Array(p.w * p.h).fill(Math.max(0, Math.min(255, Math.round(m.background ?? 0))));
  const ax = Math.max(p.x, mx), ay = Math.max(p.y, my), bx = Math.min(p.x + p.w, mx + mw), by = Math.min(p.y + p.h, my + mh);
  for (let yy = ay; yy < by; yy++) { const s = (yy - my) * mw + (ax - mx); md.set(src.subarray(s, s + bx - ax), (yy - p.y) * p.w + (ax - p.x)); }
  return md;
}

export async function writeXcf(doc, { signal = null, onProgress = null, wide = false } = {}) {
  if (!doc || !Array.isArray(doc.layers) || !doc.layers.length || !(doc.width > 0) || !(doc.height > 0)) throw friendly('There is nothing to save yet.', 'empty');
  const W = Math.round(doc.width), H = Math.round(doc.height);
  if (W > MAX_SIDE || H > MAX_SIDE) throw friendly('This picture is too big for a GIMP file (at most 524,288 pixels wide or tall).', 'too-big');
  const { items, root, box } = buildTree(doc.layers);
  for (const it of items) if (!it.group) { it.p = prepLayer(it.layer); it.box = { x0: it.p.x, y0: it.p.y, x1: it.p.x + it.p.w, y1: it.p.y + it.p.h }; }
  box(root);
  for (const it of items) if (it.group) { const b = it.box || { x0: 0, y0: 0, x1: 1, y1: 1 }; it.p = { x: b.x0, y: b.y0, w: Math.max(1, b.x1 - b.x0), h: Math.max(1, b.y1 - b.y0), data: null, mask: null }; }
  const active = doc.layers[Number.isInteger(doc.active) && doc.active >= 0 && doc.active < doc.layers.length ? doc.active : doc.layers.length - 1];

  // ---- 1. tiles: every drawable's RLE bytes, drawable by drawable
  const sink = new TileSink(), plane = new Uint8Array(TILE * TILE), zero = new Uint8Array(TILE * TILE), zeroTiles = new Map();
  let total = 0, done = 0, t0 = Date.now(), count = 0;
  for (const it of items) total += it.group ? tilesOf(it.p.w, it.p.h) * 64 : it.p.w * it.p.h * (it.p.mask ? 5 : 4);
  const tick = async (report) => {   // Cancel, progress (every drawable, and every 30 ms), and a breath for the page
    if (signal?.aborted) throw abortError();
    const late = Date.now() - t0 >= 30;
    if (report || late) onProgress?.(Math.min(0.99, done / total));
    if (!late) return;
    await yieldNow(); t0 = Date.now();
    if (signal?.aborted) throw abortError();
  };
  const encode = async (data, w, h, bpp) => {
    const sizes = [], tx = Math.ceil(w / TILE), ty = Math.ceil(h / TILE), limit = TILE * TILE * bpp * MAX_TILE_FACTOR;
    for (let row = 0; row < ty; row++) for (let col = 0; col < tx; col++) {
      const tw = Math.min(TILE, w - col * TILE), th = Math.min(TILE, h - row * TILE), n = tw * th, x0 = col * TILE, y0 = row * TILE;
      let len;
      if (!data) {   // transparent (group items, empty layers): the same few bytes every time
        const k = n * 8 + bpp; let z = zeroTiles.get(k);
        if (!z) { const tmp = new Uint8Array(bpp * 8 + 8); let o = 0; for (let c = 0; c < bpp; c++) o = rlePlane(zero, n, tmp, o); z = tmp.slice(0, o); zeroTiles.set(k, z); }
        sink.room(z.length); sink.buf.set(z, sink.n); sink.n += z.length; len = z.length; done += 64;
      } else {
        sink.room(bpp * rleMax(n));
        let o = sink.n; const out = sink.buf;
        for (let c = 0; c < bpp; c++) {
          let k = 0;
          for (let yy = 0; yy < th; yy++) { let s = ((y0 + yy) * w + x0) * bpp + c; for (let xx = 0; xx < tw; xx++, s += bpp) plane[k++] = data[s]; }
          o = rlePlane(plane, n, out, o);
        }
        if (o > out.length) throw Error('xcf rle overflow');   // cannot happen (rleMax)
        len = o - sink.n; sink.n = o; done += n * bpp;
      }
      if (len > limit) throw Error('xcf tile too long');   // cannot happen (rleMax); GIMP refuses longer tiles
      sizes.push(len);
      if (++count % 16 === 0) await tick();
    }
    return { sizes, ...sink.take() };
  };
  for (const it of items) {
    await tick(true);
    it.tiles = await encode(it.p.data, it.p.w, it.p.h, 4);
    if (it.p.mask) { const md = maskForLayer(it.p.mask, it.p); it.maskTiles = await encode(md, it.p.w, it.p.h, 1); }
  }

  // ---- 2. the structures (their sizes do not depend on where they go)
  const dpi = doc.resolution > 0 ? Math.max(0.005, Math.min(1048576, Number(doc.resolution))) : 72;
  const imgProps = new Bytes(64).prop(P.COMPRESSION, b => b.u8(1)).prop(P.RESOLUTION, b => b.f32(dpi).f32(dpi)).prop(P.UNIT, b => b.u32(1)).prop(P.END).done();
  const opacityOf = (L) => Number.isFinite(L.opacity) ? Math.max(0, Math.min(1, L.opacity)) : 1;
  for (const it of items) {
    const b = new Bytes(256), L = it.layer, p = it.p, folder = it.group && !it.base, own = !it.group && !it.isBase;   // own: the layer's opacity, blend, visibility
    if (it.group) b.prop(P.GROUP_ITEM);
    if (it.path.length > 1) b.prop(P.ITEM_PATH, x => { for (const k of it.path) x.u32(k); });   // GIMP writes paths only inside groups
    if (!it.group && L === active) b.prop(P.ACTIVE_LAYER);
    const op = folder || it.isBase ? 1 : opacityOf(it.base || L);
    propU32(b, P.OPACITY, Math.floor(op * 255.999)); b.prop(P.FLOAT_OPACITY, x => x.f32(op));
    propU32(b, P.VISIBLE, folder || it.isBase || (it.base || L).visible !== false ? 1 : 0); propU32(b, P.LINKED, 0); propU32(b, P.COLOR_TAG, 0);
    propU32(b, P.LOCK_CONTENT, !it.group && (L.locked || L.lockPixels) ? 1 : 0);
    propU32(b, P.LOCK_ALPHA, !it.group && L.lockAlpha ? 1 : 0);
    propU32(b, P.LOCK_POSITION, !it.group && (L.locked || L.lockPosition) ? 1 : 0);
    propU32(b, P.APPLY_MASK, p.mask && p.mask.enabled !== false ? 1 : 0); propU32(b, P.EDIT_MASK, 0); propU32(b, P.SHOW_MASK, 0);
    b.prop(P.OFFSETS, x => x.i32(p.x).i32(p.y));
    if (folder) { propU32(b, P.MODE, PASS_THROUGH); propI32(b, P.BLEND_SPACE, 0); propI32(b, P.COMPOSITE_SPACE, 2); propI32(b, P.COMPOSITE_MODE, -1); }
    else {   // a layer, or a clipping group (it carries its base layer's mode)
      const [mode, bs] = (own || it.base) && XCF_MODE_OF[(it.base || L).blend] && !it.clipped ? XCF_MODE_OF[(it.base || L).blend] : XCF_MODE_OF.normal;
      propU32(b, P.MODE, mode); propI32(b, P.BLEND_SPACE, bs); propI32(b, P.COMPOSITE_SPACE, 2); propI32(b, P.COMPOSITE_MODE, it.clipped ? 2 : 1);   // 2: Clip to backdrop
    }
    if (it.group) propU32(b, P.GROUP_ITEM_FLAGS, 1);   // shown opened in the Layers dialog
    b.prop(P.END);
    const name = (it.group ? it.name : String(L.name ?? '')).replace(/\0/g, '') || (it.group ? 'Group' : 'Layer');
    it.head = new Bytes(64).u32(p.w).u32(p.h).u32(1).str(name).raw(b.done()).done();   // type 1: RGB with alpha
    if (p.mask) {
      const m = new Bytes(200).u32(p.w).u32(p.h).str(name + ' mask');
      propU32(m, P.OPACITY, 255); m.prop(P.FLOAT_OPACITY, x => x.f32(1)); propU32(m, P.VISIBLE, 1); propU32(m, P.LINKED, 0); propU32(m, P.COLOR_TAG, 0);
      propU32(m, P.LOCK_CONTENT, 0); propU32(m, P.LOCK_POSITION, 0); propU32(m, P.SHOW_MASKED, 1);
      m.prop(P.COLOR, x => x.u8(0).u8(0).u8(0)); m.prop(P.FLOAT_COLOR, x => x.f32(0).f32(0).f32(0)); m.prop(P.END);
      it.maskHead = m.done();
    }
  }

  // ---- 3. where everything goes; 64-bit offsets only when needed
  const layout = (ps) => {
    let at = 14 + 12 + 4 + imgProps.length + (items.length + 1) * ps + ps;
    for (const it of items) {
      it.at = at;
      it.bufAt = at + it.head.length + 2 * ps;
      at = it.bufAt + bufferBytes(it.p.w, it.p.h, it.tiles.bytes, ps);
      if (it.p.mask) { it.maskAt = at; it.maskBufAt = at + it.maskHead.length + ps; at = it.maskBufAt + bufferBytes(it.p.w, it.p.h, it.maskTiles.bytes, ps); }
    }
    return at;
  };
  let ps = wide ? 8 : 4;
  if (layout(ps) > 0xffffffff) ps = 8;
  const fileSize = layout(ps), version = ps === 8 ? 11 : XCF_VERSION;

  // ---- 4. the file as Blob parts
  const parts = [];
  const head = new Bytes(64 + imgProps.length + (items.length + 2) * ps);
  head.raw(utf8.encode('gimp xcf v' + String(version).padStart(3, '0'))).u8(0).u32(W).u32(H).u32(0).u32(150).raw(imgProps);   // RGB, 8-bit gamma integer
  for (const it of items) head.ptr(it.at, ps);
  head.ptr(0, ps).ptr(0, ps);   // end of layers, no channels
  parts.push(head.done());
  const buffer = (at, w, h, bpp, tiles) => {   // hierarchy, first level, tile pointers; then the tiles; then GIMP's empty levels
    const L = nLevels(w, h), n = tilesOf(w, h), lv0 = at + 12 + (L + 1) * ps, first = lv0 + 8 + (n + 1) * ps, dummyAt = first + tiles.bytes;
    const b = new Bytes(12 + (L + 1) * ps + 8 + (n + 1) * ps).u32(w).u32(h).u32(bpp).ptr(lv0, ps);
    for (let k = 1; k < L; k++) b.ptr(dummyAt + (k - 1) * 12, ps);
    b.ptr(0, ps).u32(w).u32(h);
    let t = first; for (const s of tiles.sizes) { b.ptr(t, ps); t += s; }
    b.ptr(0, ps);
    parts.push(b.done(), ...tiles.parts);
    if (L > 1) { const d = new Bytes(12 * (L - 1)); let dw = w, dh = h; for (let k = 1; k < L; k++) { dw = Math.floor(dw / 2); dh = Math.floor(dh / 2); d.u32(dw).u32(dh).u32(0); } parts.push(d.done()); }   // their tile field is 32-bit in every version
  };
  for (const it of items) {
    parts.push(it.head, new Bytes(2 * ps).ptr(it.bufAt, ps).ptr(it.p.mask ? it.maskAt : 0, ps).done());
    buffer(it.bufAt, it.p.w, it.p.h, 4, it.tiles);
    if (it.p.mask) { parts.push(it.maskHead, new Bytes(ps).ptr(it.maskBufAt, ps).done()); buffer(it.maskBufAt, it.p.w, it.p.h, 1, it.maskTiles); }
  }
  const blob = new Blob(parts, { type: 'image/x-xcf' });
  if (blob.size !== fileSize) throw Error('xcf size ' + blob.size + ' != ' + fileSize);   // the layout and the bytes must agree
  onProgress?.(1);
  return blob;
}
