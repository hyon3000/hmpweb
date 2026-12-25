// Photoshop files at full depth (Adobe Photoshop File Formats Specification):
//   writeFlatPsd(image)       one picture in RGB, grayscale or CMYK, 8 or 16 bits, with its colour profile (resource 1039) and
//                             resolution (1005). With transparency the picture is also written as one layer (layer count -1:
//                             "the first extra channel of the merged picture is its transparency"), because Photoshop keeps a
//                             picture transparent only in a layer; CMYK gets that layer too, because GIMP 2.10 shows CMYK
//                             correctly only from a layer. PSB is chosen by itself over 30,000 pixels or 2 GB.
//   readPsdComposite(bytes)   the merged picture of any PSD / PSB at its own depth (1, 8, 16, 32 bits; RGB, gray, CMYK, Lab,
//                             indexed, duotone, multichannel, bitmap) with its transparency, profile and resolution.
// The file structure code is the shared parser visual-viewers/psd-parse.js (header, sections, resources, PackBits, rows).
// paint/io/psd.mjs keeps doing layered 8-bit documents; this module is the full-depth flat path. Pure module: no DOM.
import '../../../psd-parse.js?v=69539854';
import { friendly } from '../../io/codec.mjs?v=582f2b55';

const P = () => globalThis.HMPPsdParse;
const NOT_PSD = 'This file is not a Photoshop picture, or it is damaged.';
/** Default memory budget of readPsdComposite: decoded sample bytes. */
export const PSD_LIMITS = { maxPixels: 300e6, maxBytes: 512 * 1024 * 1024 };
const WINDOW = 16 * 1024 * 1024;
const u8 = x => x instanceof Uint8Array ? x : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
const MODES = { 0: 'bitmap', 1: 'gray', 2: 'indexed', 3: 'rgb', 4: 'cmyk', 7: 'multichannel', 8: 'duotone', 9: 'lab' };
const BASE = { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 0, 8: 1, 9: 3 };

// ---------------------------------------------------------------- writing
class Out { // a growing list of byte pieces, joined once
  constructor() { this.parts = []; this.n = 0; }
  push(b) { this.parts.push(b); this.n += b.length; return this; }
  u8(...v) { return this.push(Uint8Array.from(v)); }
  u16(v) { return this.u8((v >> 8) & 255, v & 255); }
  u32(v) { return this.u8((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }
  u64(v) { return this.u32(Math.floor(v / 2 ** 32)).u32(v >>> 0); }
  str(s) { return this.push(Uint8Array.from(s, c => c.charCodeAt(0))); }
  bytes() { const o = new Uint8Array(this.n); let p = 0; for (const b of this.parts) { o.set(b, p); p += b.length; } return o; }
}
const MAX_PSD_SIDE = 30000, MAX_PSB_SIDE = 300000, MAX_PSD_BYTES = 2 ** 31 - (1 << 24);
/**
 * A Photoshop file of one flat picture. Returns Promise<Uint8Array>.
 *   width, height; mode 'rgb' | 'gray' | 'cmyk'; bits 8 | 16; samples interleaved (Uint8Array / Uint16Array) with the
 *   transparency last when alpha is true; CMYK as ink amounts (0 = no ink; stored inverted the Photoshop way);
 *   icc (bytes); resolution { x, y, unit: 'inch' | 'cm' } (default 72 per inch); layer ('auto': a layer as well when
 *   there is transparency or the mode is CMYK; true / false; transparency always gets its layer); layerName (that layer's
 *   name); psb (true forces the large-document format; it is chosen by itself when needed); notes (array for notes).
 * 8-bit channels are PackBits-compressed (as Photoshop does), 16-bit ones stored as they are.
 */
export async function writeFlatPsd({ width, height, mode = 'rgb', bits = 8, samples, alpha = false, icc = null, resolution = null, layer = 'auto', layerName = 'Layer 1', psb = false, notes = null } = {}) {
  const p = P(), base = { gray: 1, rgb: 3, cmyk: 4 }[mode], nch = base + (alpha ? 1 : 0), bps = bits / 8;
  const withLayer = !!alpha || layer === true || (layer === 'auto' && mode === 'cmyk');
  if (!base || (bits !== 8 && bits !== 16)) throw friendly('This kind of Photoshop picture cannot be written.', 'bad-args');
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0) || !samples || samples.length < width * height * nch) throw friendly('The picture to save as a Photoshop file is not complete.', 'bad-args');
  if (width > MAX_PSB_SIDE || height > MAX_PSB_SIDE) throw friendly('Photoshop files can be at most 300,000 pixels wide or tall. Make the picture smaller.', 'too-big');
  const rawBytes = width * height * nch * bps * (withLayer ? 2 : 1);
  if (!psb && (width > MAX_PSD_SIDE || height > MAX_PSD_SIDE || rawBytes > MAX_PSD_BYTES)) { psb = true; notes?.push('The picture is too big for a PSD file, so it was saved in Photoshop\'s large-document format (PSB).'); }
  const n = width * height, max = bits === 8 ? 255 : 65535;
  // one channel as stored: CMYK colour channels inverted (0 = full ink), 16-bit big-endian
  const plane = c => {
    const inv = mode === 'cmyk' && c < 4, o = new Uint8Array(n * bps);
    if (bits === 8) for (let i = 0; i < n; i++) o[i] = inv ? 255 - samples[i * nch + c] : samples[i * nch + c];
    else for (let i = 0; i < n; i++) { const v = inv ? max - samples[i * nch + c] : samples[i * nch + c]; o[i * 2] = v >> 8; o[i * 2 + 1] = v & 255; }
    return o;
  };
  // channel data: for 8 bits PackBits rows (lengths, then rows), else raw; the layer reuses the merged picture's rows
  const rowBytes = width * bps, lenSize = psb ? 4 : 2, chans = [];
  for (let c = 0; c < nch; c++) {
    const pl = plane(c);
    if (bits === 16) { chans.push({ raw: pl }); continue; }
    const rows = new Array(height), lens = new Uint8Array(height * lenSize);
    let total = 0;
    for (let y = 0; y < height; y++) {
      const r = p.packRow(pl.subarray(y * rowBytes, (y + 1) * rowBytes)); rows[y] = r; total += r.length;
      if (psb) { lens[y * 4] = r.length >>> 24; lens[y * 4 + 1] = (r.length >> 16) & 255; lens[y * 4 + 2] = (r.length >> 8) & 255; lens[y * 4 + 3] = r.length & 255; }
      else { lens[y * 2] = r.length >> 8; lens[y * 2 + 1] = r.length & 255; }
    }
    chans.push({ rows, lens, total });
  }
  const chanBytes = ch => 2 + (ch.raw ? ch.raw.length : ch.lens.length + ch.total);   // as one layer channel (own compression field)
  const pushLayerChannel = (o, ch) => { o.u16(ch.raw ? 0 : 1); if (ch.raw) o.push(ch.raw); else { o.push(ch.lens); for (const r of ch.rows) o.push(r); } };
  const o = new Out();
  // header
  o.str('8BPS').u16(psb ? 2 : 1).u8(0, 0, 0, 0, 0, 0).u16(nch).u32(height).u32(width).u16(bits).u16({ gray: 1, rgb: 3, cmyk: 4 }[mode]);
  o.u32(0);   // colour mode data
  // image resources
  const res = new Out(), resource = (id, data) => { res.str('8BIM').u16(id).u8(0, 0).u32(data.length).push(data); if (data.length & 1) res.u8(0); };
  {
    const r = resolution && resolution.x > 0 ? resolution : { x: 72, y: 72, unit: 'inch' };
    const cm = r.unit === 'cm' || r.unit === 3, dpi = v => cm ? v * 2.54 : v, fixed = v => Math.max(1, Math.min(0xffffffff, Math.round(dpi(v) * 65536)));
    // hRes / vRes are always pixels per inch (16.16); the unit fields only say how Photoshop shows them
    const d = new Out().u32(fixed(r.x)).u16(cm ? 2 : 1).u16(cm ? 2 : 1).u32(fixed(r.y || r.x)).u16(cm ? 2 : 1).u16(cm ? 2 : 1).bytes();
    resource(1005, d);
  }
  if (icc?.length) resource(1039, u8(icc));
  o.u32(res.n).push(res.bytes());
  // layer and mask information: empty, or one layer holding the picture
  if (!withLayer) { if (psb) o.u64(0); else o.u32(0); }
  else {
    const L = new Out(), ids = [...(alpha ? [-1] : []), ...Array.from({ length: base }, (_, i) => i)], chOf = id => chans[id < 0 ? base : id];
    L.u16(alpha ? 0xffff : 1);   // layer count -1: the merged picture's first extra channel is its transparency
    L.u32(0).u32(0).u32(height).u32(width).u16(ids.length);
    for (const id of ids) { L.u16(id & 0xffff); if (psb) L.u64(chanBytes(chOf(id))); else L.u32(chanBytes(chOf(id))); }
    L.str('8BIM').str('norm').u8(255, 0, 0, 0);
    let name = String(layerName || 'Layer 1').slice(0, 255);
    const ascii = Array.from(name, ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) < 127 ? ch : '?').join('').slice(0, 31);
    const pas = new Out().u8(ascii.length).str(ascii); while (pas.n % 4) pas.u8(0);
    const uni = new Out().u32(name.length + 1); for (let i = 0; i < name.length; i++) uni.u16(name.charCodeAt(i)); uni.u16(0); while (uni.n % 4) uni.u8(0);
    const extra = new Out().u32(0).u32(0).push(pas.bytes()).str('8BIM').str('luni').u32(uni.n).push(uni.bytes());
    L.u32(extra.n).push(extra.bytes());
    for (const id of ids) pushLayerChannel(L, chOf(id));
    while (L.n % 4) L.u8(0);
    const sectionLen = (psb ? 8 : 4) + L.n + 4;
    if (psb) o.u64(sectionLen).u64(L.n); else o.u32(sectionLen).u32(L.n);
    o.push(L.bytes()).u32(0);   // no global layer mask
  }
  // merged picture: one compression field for all channels, then (PackBits) every row length, then the rows
  if (bits === 16) { o.u16(0); for (const ch of chans) o.push(ch.raw); }
  else { o.u16(1); for (const ch of chans) o.push(ch.lens); for (const ch of chans) for (const r of ch.rows) o.push(r); }
  return o.bytes();
}

// ---------------------------------------------------------------- reading
const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const be64 = (b, o) => be32(b, o) * 2 ** 32 + be32(b, o + 4);
const WIDE = new Set(['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD']);
// Whether the merged picture's first extra channel is its transparency: a negative layer count, in the layer info or (16 /
// 32-bit files from Photoshop) in the Lr16 / Lr32 / Layr block of the additional information after it.
async function mergedAlphaOf(read, size, hdr, L) {
  const psb = hdr.psb, w = psb ? 8 : 4;
  if (L.len < w + 2) return false;
  const head = await read(L.off, w + 2), infoLen = psb ? be64(head, 0) : be32(head, 0);
  if (infoLen > 0) return (head[w] & 0x80) !== 0;
  let at = L.off + w;
  const gl = be32(await read(at, 4), 0); at += 4 + gl;
  const end = L.off + L.len;
  const sigAt = async q => { if (q + 4 > end) return false; const s = await read(q, 4); return s[0] === 0x38 && s[1] === 0x42 && ((s[2] === 0x49 && s[3] === 0x4d) || (s[2] === 0x36 && s[3] === 0x34)); };
  for (let guard = 0; at + 12 <= end && guard < 1000; guard++) {
    if (!(await sigAt(at))) break;
    const t = await read(at, 12), key = String.fromCharCode(...t.subarray(4, 8));
    const wide = psb && WIDE.has(key), len = wide ? be64(await read(at + 8, 8), 0) : be32(t, 8), data = at + 8 + (wide ? 8 : 4);
    if ((key === 'Lr16' || key === 'Lr32' || key === 'Layr') && len >= 2) return ((await read(data, 2))[0] & 0x80) !== 0;
    let next = data + len;   // writers pad these blocks to 2 or to 4 bytes
    if (!(await sigAt(next))) { if (await sigAt(next + (next % 2))) next += next % 2; else if (await sigAt(Math.ceil(next / 4) * 4)) next = Math.ceil(next / 4) * 4; }
    at = next;
  }
  return false;
}

/**
 * The merged picture of a PSD / PSB file (bytes, ArrayBuffer or Blob). Returns Promise<{ width, height, depth (1 | 8 | 16 |
 *   32), mode ('rgb' | 'gray' | 'cmyk' | 'lab' | 'indexed' | 'duotone' | 'multichannel' | 'bitmap'), psb, channels (in
 *   samples), alpha (true when the last channel is transparency), samples (interleaved: Uint8Array for 1 / 8 bits,
 *   Uint16Array for 16, Float32Array for 32; bitmap as 0 = black / 255 = white; CMYK as ink amounts, 0 = no ink; Lab as
 *   stored: L 0..max = 0..100, a / b with max / 2 + 1 (128 or 32768) for 0), palette (indexed: Uint8Array of 256 RGB
 *   triples) | null, extraChannels (spot / saved-selection channels left out), icc | null, resolution { x, y, unit: 'inch' }
 *   | null, warnings }>. Throws friendly errors ('bad-file', 'unsupported', 'too-big', 'damaged').
 */
export async function readPsdComposite(input, { maxPixels = PSD_LIMITS.maxPixels, maxBytes = PSD_LIMITS.maxBytes } = {}) {
  const p = P();
  const blob = typeof Blob !== 'undefined' && input instanceof Blob ? input : null, mem = blob ? null : u8(input), size = blob ? blob.size : mem.length;
  const inRange = (at, n) => Number.isSafeInteger(at) && Number.isSafeInteger(n) && at >= 0 && n >= 0 && at + n <= size;
  const read = blob
    ? async (at, n) => { if (!inRange(at, n)) throw Error('PSD range outside the file'); return new Uint8Array(await blob.slice(at, at + n).arrayBuffer()); }
    : async (at, n) => { if (!inRange(at, n)) throw Error('PSD range outside the file'); return mem.subarray(at, at + n); };
  let hdr, where;
  try { hdr = p.parseHeader(await read(0, 26)); where = await p.locate(read, size, hdr); }
  catch { throw friendly(NOT_PSD, 'bad-file'); }
  const { width, height, depth, channels: fileCh } = hdr, mode = MODES[hdr.mode], warnings = [];
  if (!width || !height || !mode || ![1, 8, 16, 32].includes(depth) || fileCh < 1 || fileCh > 56) throw friendly(NOT_PSD, 'bad-file');
  if (hdr.mode === 0 && depth !== 1) throw friendly(NOT_PSD, 'bad-file');
  // resources: profile and resolution
  let icc = null, resolution = null;
  try {
    await p.walkResources(read, where.resources.off, where.resources.len, async (id, off, len) => {
      if (id === 1039 && len > 0) icc = (await read(off, len)).slice();
      else if (id === 1005 && len >= 16) { const b = await read(off, 16), x = be32(b, 0) / 65536, y = be32(b, 8) / 65536; if (x > 0) resolution = { x, y: y > 0 ? y : x, unit: 'inch' }; }
    });
  } catch { warnings.push('Some extra information in this Photoshop file could not be read.'); }
  let alpha = false;
  try { alpha = await mergedAlphaOf(read, size, hdr, where.layers); } catch { /* layer data are not needed here */ }
  const base = hdr.mode === 7 ? fileCh : Math.min(BASE[hdr.mode], fileCh);
  if (alpha && fileCh <= base) alpha = false;
  const outCh = base + (alpha ? 1 : 0), extraChannels = fileCh - outCh;
  if (extraChannels > 0) warnings.push(`This picture has ${extraChannels} extra channel${extraChannels > 1 ? 's' : ''} (spot colours or saved selections) that ${extraChannels > 1 ? 'were' : 'was'} left out.`);
  const outBytes = depth === 32 ? 4 : depth === 16 ? 2 : 1;
  if (width * height > maxPixels || width * height * outCh * outBytes > maxBytes) throw friendly(`This Photoshop picture is too big to open at full quality here (${width} × ${height} pixels).`, 'too-big');
  let palette = null;
  if (hdr.mode === 2) { if (where.colorMode.len >= 768) palette = (await read(where.colorMode.off, 768)).slice(); else warnings.push('The colour table of this picture is missing.'); }
  if (hdr.mode === 8) warnings.push('This is a duotone picture; it is opened as its grayscale base (the ink colours are not applied).');
  // the merged picture: compression 0 (raw) or 1 (PackBits), read row by row through the shared parser. From a Blob the rows
  // come out of a window of up to 16 MB (they are read in file order), so neither one small read per row nor the whole file.
  let comp, readImg = read;
  if (blob) {
    let win = null;
    readImg = async (at, n) => {
      if (!inRange(at, n)) throw Error('PSD range outside the file');
      if (!win || at < win.at || at + n > win.at + win.bytes.length) win = { at, bytes: new Uint8Array(await blob.slice(at, Math.min(size, at + Math.max(n, WINDOW))).arrayBuffer()) };
      return win.bytes.subarray(at - win.at, at - win.at + n);
    };
  }
  try { comp = be16(await readImg(where.imageData, 2), 0); } catch { throw friendly('This Photoshop file is cut short: its picture is missing.', 'damaged'); }
  if (comp > 1) throw friendly('This Photoshop file stores its merged picture compressed in a way Paint cannot read yet. Save it again with "Maximize Compatibility" turned on.', 'unsupported');
  const rowBytes = depth === 1 ? Math.ceil(width / 8) : width * depth / 8;
  let idx;
  try { idx = await p.indexImageData(readImg, Infinity, { ...hdr, width: depth === 1 ? rowBytes : width }, where.imageData, depth === 1 ? 1 : depth / 8); }
  catch { throw friendly('This Photoshop file is cut short or damaged: its picture could not be read.', 'damaged'); }
  let samples;
  try { samples = depth === 32 ? new Float32Array(width * height * outCh) : depth === 16 ? new Uint16Array(width * height * outCh) : new Uint8Array(width * height * outCh); }
  catch { throw friendly(`This Photoshop picture is too big to open at full quality here (${width} × ${height} pixels).`, 'too-big'); }
  let damaged = false;
  const max = depth === 16 ? 65535 : 255;
  for (let c = 0; c < outCh; c++) {
    const inv = hdr.mode === 4 && c < 4;   // CMYK colour channels are stored inverted (0 = full ink)
    for (let y = 0; y < height; y++) {
      let row;
      try { row = await idx.row(c, y); if (row.length < rowBytes) throw Error('short'); } catch { damaged = true; continue; }
      const o = y * width * outCh + c;
      if (depth === 8) for (let x = 0; x < width; x++) samples[o + x * outCh] = inv ? 255 - row[x] : row[x];
      else if (depth === 16) for (let x = 0; x < width; x++) { const v = (row[x * 2] << 8) | row[x * 2 + 1]; samples[o + x * outCh] = inv ? max - v : v; }
      else if (depth === 32) { const v = new DataView(row.buffer, row.byteOffset, row.byteLength); for (let x = 0; x < width; x++) samples[o + x * outCh] = v.getFloat32(x * 4, false); }
      else for (let x = 0; x < width; x++) samples[o + x * outCh] = (row[x >> 3] >> (7 - (x & 7))) & 1 ? 0 : 255;   // bitmap: 1 = black
    }
  }
  if (damaged) warnings.push('Part of this Photoshop picture is damaged or missing; that part is left empty.');
  return { width, height, depth, mode, psb: hdr.psb, channels: outCh, alpha, samples, palette, extraChannels, icc, resolution, warnings };
}
