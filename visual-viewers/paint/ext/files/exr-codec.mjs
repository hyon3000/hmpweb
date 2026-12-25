// Paint: OpenEXR pictures (.exr), read into linear float RGBA and written from 8-bit sRGB.
// Reads scanline and tiled files (level 0 of mipmaps), the first picture part of a multi-part file, the compressions
// NONE, RLE, ZIPS, ZIP, PIZ, PXR24, B44, B44A, DWAA and DWAB, pixel types HALF, FLOAT and UINT, channels R G B A in any
// order (layer prefixes such as "beauty.R": one layer is chosen), Y (gray) and Y/RY/BY (luminance and chroma), the data
// window inside the display window, and the chromaticities attribute (colours are converted to sRGB primaries).
// Writes RGBA (RGB when opaque) as HALF or FLOAT, uncompressed or ZIP, with the required attributes.
// The layout follows "OpenEXR File Layout" (openexr.com); PIZ, B44 and DWA blocks are decoded by three.js's code
// (visual-viewers/vendor/three-exr, MIT). Pure code without DOM: runs in exr-worker.mjs, on the page and in Node.
//
//   exrInfo(bytes)  -> { width, height, canvasWidth, canvasHeight, compression, tiled, parts, layer, ... } of the start of
//                      a file (throws ExrError 'short' when the header goes past the bytes given: read more)
//   readExr(bytes, { scale, onProgress, signal }) -> { width, height, x, y, canvasWidth, canvasHeight, data, notes, info }
//                      data: Float32Array RGBA of the data window (straight alpha, linear light, sRGB primaries); x, y:
//                      where it lies in the canvas (the display window); scale < 1 gives a smaller copy (area average)
//   writeExr({ width, height, data }, { type: 'half' | 'float', compression: 'zip' | 'none', resolution })
//                   -> Uint8Array. 8-bit sRGB in, linear light out: the exact inverse of tonemap.mjs's default path.
import { inflate as zInflate, deflate as zDeflate } from '../../../office-region/flate.mjs?v=7806cbf2';
import { srgb8ToLinear } from '../colour/tonemap.mjs?v=0c848f2b';
import { HALF, numSamples, modp, predictor, interleaveScalar, uncompressPIZ, uncompressB44, uncompressDWA } from '../../../vendor/three-exr/exr-decompress.mjs?v=5a76c775';
import { sourceOf, WINDOW } from './exr-source.mjs?v=6b7a604d';
export { sourceOf };

export const COMPRESSIONS = ['NONE', 'RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A', 'DWAA', 'DWAB', 'HTJ2K256', 'HTJ2K32', 'LJ2K', 'ZSTD'];
const LINES = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256, 256, 32, 32, 32]; // scanlines per block
const READABLE = 10; // compressions 0..9
const SIZE = [4, 2, 4]; // bytes per sample: UINT, HALF, FLOAT
export const PIXEL_TYPES = ['UINT', 'HALF', 'FLOAT'];

export class ExrError extends Error { constructor(m, code = 'exr') { super(m); this.friendly = true; this.hmpFriendly = true; this.code = code; } }
const bad = (m, code) => new ExrError(m, code);
const DAMAGED = 'This EXR file is damaged or incomplete, so it cannot be opened.';
const DEEP = 'This EXR file holds deep data (many samples per pixel), which Paint cannot show. Save a flat picture from the program that made it.';
const short = () => bad('The header of this EXR file goes on past the part read so far.', 'short');

const utf8 = new TextDecoder('utf-8');
function reader(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const r = {
    p: 0, dv,
    need(n) { if (r.p + n > bytes.length) throw short(); },
    u8() { r.need(1); return bytes[r.p++]; },
    i32() { r.need(4); const v = dv.getInt32(r.p, true); r.p += 4; return v; },
    u32() { r.need(4); const v = dv.getUint32(r.p, true); r.p += 4; return v; },
    f32() { r.need(4); const v = dv.getFloat32(r.p, true); r.p += 4; return v; },
    u64() { r.need(8); const lo = dv.getUint32(r.p, true), hi = dv.getUint32(r.p + 4, true); r.p += 8; return hi * 4294967296 + lo; },
    str(max = 255) {
      let e = r.p;
      while (e < bytes.length && bytes[e] !== 0) { if (e - r.p > max) throw bad(DAMAGED, 'damaged'); e++; }
      if (e >= bytes.length) throw short();
      const s = utf8.decode(bytes.subarray(r.p, e)); r.p = e + 1; return s;
    },
  };
  return r;
}

/* ---------- header ---------- */
function attrValue(bytes, r, a) {
  const save = r.p; r.p = a.at;
  try {
    switch (a.type) {
      case 'chlist': {
        const list = [], end = a.at + a.size;
        while (r.p < end) {
          const name = r.str(); if (!name) break;
          const pixelType = r.i32(), pLinear = r.u8(); r.p += 3;
          const xSampling = r.i32(), ySampling = r.i32();
          if (!(pixelType >= 0 && pixelType <= 2) || !(xSampling >= 1) || !(ySampling >= 1)) throw bad(DAMAGED, 'damaged');
          list.push({ name, pixelType, pLinear, xSampling, ySampling });
        }
        return list;
      }
      case 'compression': case 'lineOrder': case 'envmap': return r.u8();
      case 'box2i': return { x0: r.i32(), y0: r.i32(), x1: r.i32(), y1: r.i32() };
      case 'int': return r.i32();
      case 'float': return r.f32();
      case 'string': r.need(a.size); return utf8.decode(bytes.subarray(a.at, a.at + a.size));
      case 'tiledesc': { const xSize = r.u32(), ySize = r.u32(), mode = r.u8(); return { xSize, ySize, levelMode: mode & 15, roundingMode: mode >> 4 }; }
      case 'chromaticities': return Array.from({ length: 8 }, () => r.f32());
      default: return undefined;
    }
  } finally { r.p = save; }
}

/** The headers of an OpenEXR file (or of its start): { version, tiled, deep, multipart, parts: [...], end }. */
export function parseHeader(bytes) {
  if (bytes.length < 8) throw short();
  if (!(bytes[0] === 0x76 && bytes[1] === 0x2f && bytes[2] === 0x31 && bytes[3] === 0x01)) throw bad('This file is not an OpenEXR picture, although its name ends in .exr.', 'not-exr');
  const r = reader(bytes); r.p = 4;
  const v = r.i32(), version = v & 0xff, tiled = !!(v & 0x200), deep = !!(v & 0x800), multipart = !!(v & 0x1000);
  if (version !== 2) throw bad('This EXR file uses a version of the format that Paint does not know.', 'version');
  const parts = [];
  for (;;) {
    const attrs = {};
    for (;;) {
      const name = r.str(); if (!name) break;
      const type = r.str(), size = r.i32();
      if (size < 0) throw bad(DAMAGED, 'damaged');
      attrs[name] = { type, at: r.p, size };
      r.need(size); r.p += size;
    }
    const val = k => attrs[k] ? attrValue(bytes, r, attrs[k]) : undefined;
    const part = {
      channels: val('channels'), compression: val('compression'), dataWindow: val('dataWindow'), displayWindow: val('displayWindow'),
      lineOrder: val('lineOrder') || 0, tiles: val('tiles') || null, name: val('name') || '', chunkCount: val('chunkCount'),
      chromaticities: val('chromaticities') || null, xDensity: val('xDensity') || 0,
      type: val('type') || (deep ? (tiled ? 'deeptile' : 'deepscanline') : tiled ? 'tiledimage' : 'scanlineimage'),
    };
    if (!part.channels || part.compression === undefined || !part.dataWindow) throw bad(DAMAGED, 'damaged');
    parts.push(part);
    if (!multipart) break;
    r.need(1);
    if (bytes[r.p] === 0) { r.p++; break; } // an empty header ends the list
  }
  return { version, tiled, deep, multipart, parts, end: r.p };
}

const isImage = p => p.type === 'scanlineimage' || p.type === 'tiledimage';
function choosePart(head) {
  const i = head.parts.findIndex(isImage);
  if (i < 0) throw bad(head.parts.some(p => /^deep/.test(p.type)) ? DEEP : 'This EXR file holds no picture that Paint can show.', 'no-image');
  return i;
}

/* ---------- channels and layers ---------- */
const ROLE = { r: 'R', red: 'R', g: 'G', green: 'G', b: 'B', blue: 'B', a: 'A', alpha: 'A', y: 'Y', ry: 'RY', by: 'BY' };
const MAIN = /^(rgba?|beauty|combined|colou?r|main|default|image|diffuse_?colou?r|composite)$/i;
/**
 * Which channels make the picture: { layer, kind: 'rgb' | 'y' | 'yc' | 'gray', idx: { R, G, B, A, Y, RY, BY, V }, layers }.
 * The channels without a layer name come first, then a layer called beauty / combined / rgba..., then the first layer
 * with colour, then one with luminance, then any single channel (shown as gray).
 */
export function chooseChannels(channels) {
  const groups = new Map();
  channels.forEach((c, i) => {
    const dot = c.name.lastIndexOf('.'), layer = dot >= 0 ? c.name.slice(0, dot) : '', base = dot >= 0 ? c.name.slice(dot + 1) : c.name;
    if (!groups.has(layer)) groups.set(layer, { layer, roles: {}, first: i, names: new Set() });
    const g = groups.get(layer); g.names.add(base.toLowerCase());
    const role = ROLE[base.toLowerCase()];
    if (role && g.roles[role] === undefined) g.roles[role] = i;
  });
  for (const g of groups.values()) if (g.roles.Y !== undefined && g.names.has('x') && g.names.has('z')) delete g.roles.Y; // X Y Z: a vector, not luminance
  const colour = g => g.roles.R !== undefined || g.roles.G !== undefined || g.roles.B !== undefined;
  const lum = g => g.roles.Y !== undefined;
  const all = [...groups.values()], useful = all.filter(g => colour(g) || lum(g));
  const last = l => l.slice(l.lastIndexOf('.') + 1);
  const pick = (groups.get('') && (colour(groups.get('')) || lum(groups.get('')))) ? groups.get('')
    : useful.find(g => colour(g) && MAIN.test(last(g.layer))) || useful.find(colour) || useful.find(lum) || null;
  const layers = useful.length ? useful.map(g => g.layer) : all.map(g => g.layer);
  if (!pick) return { layer: all[0]?.layer ?? '', kind: 'gray', idx: { V: 0 }, layers, single: channels[0]?.name };
  const r = pick.roles, idx = { A: r.A };
  if (colour(pick)) return { layer: pick.layer, kind: 'rgb', idx: { ...idx, R: r.R, G: r.G, B: r.B }, layers };
  if (r.RY !== undefined || r.BY !== undefined) return { layer: pick.layer, kind: 'yc', idx: { ...idx, Y: r.Y, RY: r.RY, BY: r.BY }, layers };
  return { layer: pick.layer, kind: 'y', idx: { ...idx, Y: r.Y }, layers };
}

/* ---------- colour primaries ---------- */
const REC709 = [0.64, 0.33, 0.30, 0.60, 0.15, 0.06, 0.3127, 0.3290];
const inv3 = m => {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (!det) return null;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
};
const mul3 = (m, n) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = m[r * 3] * n[c] + m[r * 3 + 1] * n[3 + c] + m[r * 3 + 2] * n[6 + c]; return o; };
const xyz = (x, y) => [x / y, 1, (1 - x - y) / y];
/** RGB -> XYZ of a set of chromaticities (rx, ry, gx, gy, bx, by, wx, wy), white with Y = 1 (row-major). */
export function rgbToXyz(ch) {
  const P = [xyz(ch[0], ch[1]), xyz(ch[2], ch[3]), xyz(ch[4], ch[5])], W = xyz(ch[6], ch[7]);
  const M = [P[0][0], P[1][0], P[2][0], P[0][1], P[1][1], P[2][1], P[0][2], P[1][2], P[2][2]], Mi = inv3(M);
  if (!Mi) return null;
  const S = [0, 1, 2].map(r => Mi[r * 3] * W[0] + Mi[r * 3 + 1] * W[1] + Mi[r * 3 + 2] * W[2]);
  return [M[0] * S[0], M[1] * S[1], M[2] * S[2], M[3] * S[0], M[4] * S[1], M[5] * S[2], M[6] * S[0], M[7] * S[1], M[8] * S[2]];
}
const BRADFORD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
/** The 3 x 3 matrix (row-major) from linear RGB with these chromaticities to linear sRGB (white adapted with Bradford), or null when they are sRGB's. */
export function primariesMatrix(ch) {
  if (!ch || ch.length < 8 || ch.some(v => !Number.isFinite(v)) || ch.every((v, i) => Math.abs(v - REC709[i]) < 2e-3)) return null;
  const src = rgbToXyz(ch), dst = rgbToXyz(REC709);
  if (!src || !dst || !(ch[7] > 0)) return null;
  const ws = xyz(ch[6], ch[7]), wd = xyz(REC709[6], REC709[7]);
  const cs = [0, 1, 2].map(r => BRADFORD[r * 3] * ws[0] + BRADFORD[r * 3 + 1] * ws[1] + BRADFORD[r * 3 + 2] * ws[2]);
  const cd = [0, 1, 2].map(r => BRADFORD[r * 3] * wd[0] + BRADFORD[r * 3 + 1] * wd[1] + BRADFORD[r * 3 + 2] * wd[2]);
  const adapt = mul3(inv3(BRADFORD), mul3([cd[0] / cs[0], 0, 0, 0, cd[1] / cs[1], 0, 0, 0, cd[2] / cs[2]], BRADFORD));
  return mul3(inv3(dst), mul3(adapt, src));
}

/* ---------- geometry and blocks ---------- */
function geometry(part) {
  const dw = part.dataWindow, W = dw.x1 - dw.x0 + 1, H = dw.y1 - dw.y0 + 1;
  if (!(W > 0 && H > 0) || W > 16777216 || H > 16777216) throw bad(DAMAGED, 'damaged');
  let disp = part.displayWindow;
  const ok = disp && disp.x1 >= disp.x0 && disp.y1 >= disp.y0 && disp.x0 <= dw.x1 && disp.x1 >= dw.x0 && disp.y0 <= dw.y1 && disp.y1 >= dw.y0 && (disp.x1 - disp.x0 + 1) * (disp.y1 - disp.y0 + 1) <= 4 * 1048576 * 1024;
  if (!ok) disp = dw;
  return { dw, W, H, disp, CW: disp.x1 - disp.x0 + 1, CH: disp.y1 - disp.y0 + 1, ox: dw.x0 - disp.x0, oy: dw.y0 - disp.y0 };
}
function levelCount(t, W, H) { // tiles of every level (for the offset table of a multi-part file without chunkCount)
  const lg = (n, up) => { let k = 0; if (up) { let v = 1; while (v < n) { v <<= 1; k++; } } else { while (n > 1) { n >>= 1; k++; } } return k; };
  const size = (n, l) => Math.max(1, t.roundingMode ? Math.ceil(n / 2 ** l) : Math.floor(n / 2 ** l));
  const tilesAt = (lx, ly) => Math.ceil(size(W, lx) / t.xSize) * Math.ceil(size(H, ly) / t.ySize);
  if (t.levelMode === 1) { let n = 0; const L = lg(Math.max(W, H), t.roundingMode) + 1; for (let l = 0; l < L; l++) n += tilesAt(l, l); return n; }
  if (t.levelMode === 2) { let n = 0; const LX = lg(W, t.roundingMode) + 1, LY = lg(H, t.roundingMode) + 1; for (let ly = 0; ly < LY; ly++) for (let lx = 0; lx < LX; lx++) n += tilesAt(lx, ly); return n; }
  return tilesAt(0, 0);
}
function chunkCountOf(part) {
  if (part.chunkCount > 0) return part.chunkCount;
  const { W, H } = geometry(part);
  if (part.type === 'tiledimage' && part.tiles) return levelCount(part.tiles, W, H);
  return Math.ceil(H / LINES[part.compression] || 1);
}
const rawSize = (chans, x0, x1, y0, y1) => { let s = 0; for (const c of chans) s += numSamples(c.xSampling, x0, x1) * numSamples(c.ySampling, y0, y1) * SIZE[c.pixelType]; return s; };

function unRle(src, max) {
  const out = new Uint8Array(max);
  let i = 0, o = 0;
  while (i < src.length) {
    const c = (src[i++] << 24) >> 24;
    if (c < 0) { const n = -c; if (o + n > max || i + n > src.length) throw bad(DAMAGED, 'damaged'); out.set(src.subarray(i, i + n), o); o += n; i += n; }
    else { const n = c + 1; if (o + n > max || i >= src.length) throw bad(DAMAGED, 'damaged'); out.fill(src[i++], o, o + n); o += n; }
  }
  return o === max ? out : out.subarray(0, o);
}
function unpack(raw) { predictor(raw); const out = new Uint8Array(raw.length); interleaveScalar(raw, out); return out; }
function pxr24(src, chans, x0, x1, y0, y1, max) {
  const out = new Uint8Array(max), dv = new DataView(out.buffer);
  let s = 0, w = 0;
  for (let y = y0; y <= y1; y++) for (const c of chans) {
    if (modp(y, c.ySampling) !== 0) continue;
    const n = numSamples(c.xSampling, x0, x1), planes = c.pixelType === 1 ? 2 : c.pixelType === 2 ? 3 : 4;
    if (s + planes * n > src.length || w + n * SIZE[c.pixelType] > max) throw bad(DAMAGED, 'damaged');
    const p0 = s, p1 = s + n, p2 = s + 2 * n, p3 = s + 3 * n; s += planes * n;
    let pixel = 0;
    if (c.pixelType === 1) for (let j = 0; j < n; j++) { pixel = (pixel + ((src[p0 + j] << 8) | src[p1 + j])) & 0xffff; dv.setUint16(w, pixel, true); w += 2; }
    else if (c.pixelType === 2) for (let j = 0; j < n; j++) { pixel = (pixel + (((src[p0 + j] << 24) | (src[p1 + j] << 16) | (src[p2 + j] << 8)) >>> 0)) >>> 0; dv.setUint32(w, pixel, true); w += 4; }
    else for (let j = 0; j < n; j++) { pixel = (pixel + (((src[p0 + j] << 24) | (src[p1 + j] << 16) | (src[p2 + j] << 8) | src[p3 + j]) >>> 0)) >>> 0; dv.setUint32(w, pixel, true); w += 4; }
  }
  return out;
}

// One block's pixel bytes in the standard layout (per line, per channel, per sample); `full` when every channel has
// a sample at every pixel (B44 and DWA decoders give that layout). data: the chunk's bytes after its little header.
async function decodeBlock(ctx, data, x0, x1, y0, y1) {
  const { chans, comp, inflate } = ctx, expect = rawSize(chans, x0, x1, y0, y1), size = data.length;
  if (comp === 0 || size >= expect) { if (size < expect) throw bad(DAMAGED, 'damaged'); return { raw: data, full: false }; }
  const info = () => {
    const own = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data : data.slice(); // three.js's readers want a buffer of their own
    return { array: own, viewer: new DataView(own.buffer), offset: { value: 0 }, size, columns: x1 - x0 + 1, lines: y1 - y0 + 1, inputChannels: chans, totalBytes: ctx.totalBytes, compression: COMPRESSIONS[comp], minX: x0, maxX: x1, minY: y0, maxY: y1 };
  };
  const u8 = v => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  switch (comp) {
    case 1: return { raw: unpack(unRle(data, expect)), full: false };
    case 2: case 3: return { raw: unpack((await inflate(data, expect)).slice()), full: false };
    case 4: return { raw: u8(uncompressPIZ(info())), full: false };
    case 5: return { raw: pxr24(await inflate(data, expect), chans, x0, x1, y0, y1, expect), full: false };
    case 6: case 7: return { raw: u8(uncompressB44(info())), full: true };
    case 8: case 9: return { raw: u8(await uncompressDWA(info(), b => inflate(b, Infinity))), full: true };
    default: throw bad(DAMAGED, 'damaged');
  }
}

/* ---------- reading ---------- */
const compName = c => ({ 10: 'HTJ2K', 11: 'HTJ2K', 12: 'LJ2K', 13: 'Zstandard (ZSTD)' })[c] || COMPRESSIONS[c] || 'a new kind of';
function check(part) {
  if (!(part.compression >= 0 && part.compression < READABLE)) throw bad(`This EXR file uses ${compName(part.compression)} compression, which Paint cannot read yet. Save it with ZIP or PIZ compression in the program that made it.`, 'compression');
  if (part.type === 'tiledimage' && !(part.tiles && part.tiles.xSize > 0 && part.tiles.ySize > 0)) throw bad(DAMAGED, 'damaged');
}

/** Facts about an EXR file from its first bytes (enough for the size question before the real reading). */
export function exrInfo(bytes) { return infoOf(parseHeader(bytes)); }
function infoOf(head) {
  const i = choosePart(head), part = head.parts[i];
  check(part);
  const g = geometry(part), ch = chooseChannels(part.channels);
  return { width: g.W, height: g.H, canvasWidth: g.CW, canvasHeight: g.CH, compression: COMPRESSIONS[part.compression], tiled: part.type === 'tiledimage', parts: head.parts.length, part: i, layer: ch.layer, layers: ch.layers.length, kind: ch.kind, channels: part.channels.map(c => c.name), pixelTypes: [...new Set(part.channels.map(c => PIXEL_TYPES[c.pixelType]))], resolution: part.xDensity || 0 };
}

// Random access to a file's bytes: a Uint8Array / ArrayBuffer, or a Blob / File read in windows, so a big file is never
// read whole (only the window and the block being decoded are in memory).
// The headers, from as much of the start of the file as they need.
async function headOf(src) {
  for (let n = Math.min(src.size, 1 << 16); ; n = Math.min(src.size, n * 8)) {
    try { return parseHeader(await src.read(0, n)); } catch (e) {
      if (e?.code !== 'short') throw e;
      if (n >= src.size) throw bad(DAMAGED, 'damaged');
    }
  }
}
/** exrInfo of a File, Blob or bytes, reading only the start of the file. */
export async function readExrInfo(input) { return infoOf(await headOf(sourceOf(input))); }

const abort = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });

/** Reads an OpenEXR file (File, Blob, Uint8Array or ArrayBuffer; a file is read block by block). See the top of this file. */
export async function readExr(input, { scale = 1, onProgress = null, signal = null, inflate = null, yieldEvery = 0, windowBytes = WINDOW } = {}) {
  const src = sourceOf(input, windowBytes), table = sourceOf(input, windowBytes); // the offset table has a window of its own
  const head = await headOf(src);
  const pi = choosePart(head), part = head.parts[pi];
  check(part);
  const notes = [], g = geometry(part), comp = part.compression, chans = part.channels;
  const pick = chooseChannels(chans), tiled = part.type === 'tiledimage';
  if (head.parts.length > 1) notes.push(`This EXR file has ${head.parts.length} parts; Paint opened the first picture${part.name ? ` (“${part.name}”)` : ''}.`);
  if (pick.layers.length > 1) notes.push(`This EXR file has ${pick.layers.length} layers; Paint opened ${pick.layer ? `“${pick.layer}”` : 'the main one'}.`);
  if (pick.kind === 'gray' && pick.single) notes.push(`This EXR file has no colour channels; its “${pick.single}” channel is shown as gray.`);
  // where each channel goes: slot 0..3 of the output pixel (rgb: R G B A; y / gray: value, -, -, A; yc: Y RY BY A)
  const slots = new Int8Array(chans.length).fill(-1), idx = pick.idx;
  const put = (i, s) => { if (i !== undefined && i >= 0) slots[i] = s; };
  if (pick.kind === 'rgb') { put(idx.R, 0); put(idx.G, 1); put(idx.B, 2); }
  else if (pick.kind === 'yc') { put(idx.Y, 0); put(idx.RY, 1); put(idx.BY, 2); }
  else if (pick.kind === 'y') put(idx.Y, 0);
  else put(idx.V, 0);
  put(idx.A, 3);
  const hasAlpha = idx.A !== undefined && idx.A >= 0;
  // output size (a smaller copy: each output pixel is the average of the source pixels in its box)
  const k = Math.min(1, scale > 0 ? scale : 1), W = g.W, H = g.H;
  const OW = Math.max(1, Math.round(W * k)), OH = Math.max(1, Math.round(H * k)), shrink = OW !== W || OH !== H;
  const out = new Float32Array(OW * OH * 4);
  let xBin = null, yBin = null;
  if (shrink) { xBin = new Int32Array(W); yBin = new Int32Array(H); for (let x = 0; x < W; x++) xBin[x] = Math.min(OW - 1, Math.floor(x * OW / W)); for (let y = 0; y < H; y++) yBin[y] = Math.min(OH - 1, Math.floor(y * OH / H)); }
  const ctx = { chans, comp, totalBytes: chans.reduce((s, c) => s + SIZE[c.pixelType], 0), inflate: inflate || ((b, max) => zInflate(b, { max: Number.isFinite(max) ? max : Infinity })) };
  // the offset table of this part
  let at = head.end;
  for (let j = 0; j < pi; j++) at += 8 * chunkCountOf(head.parts[j]);
  const lines = LINES[comp], dw = g.dw;
  const nx = tiled ? Math.ceil(W / part.tiles.xSize) : 1, ny = tiled ? Math.ceil(H / part.tiles.ySize) : Math.ceil(H / lines), n = nx * ny;
  const tableEnd = at + 8 * n, mp = head.multipart, hlen = (mp ? 4 : 0) + (tiled ? 20 : 8);
  if (tableEnd > src.size) throw bad(DAMAGED, 'damaged');
  // block j read and unpacked: { blk, x0, x1, y0, y1 }, or 'missing' / 'broken'
  const fetchBlock = async j => {
    const t = await table.read(at + 8 * j, 8), off = (t[0] | t[1] << 8 | t[2] << 16) + t[3] * 16777216 + (t[4] | t[5] << 8 | t[6] << 16 | t[7] << 24) * 4294967296;
    if (!(off >= tableEnd && off + hlen <= src.size)) return 'missing';
    const hb = await src.read(off, hlen), hv = new DataView(hb.buffer, hb.byteOffset, hlen);
    let p = 0;
    if (mp) { if (hv.getInt32(0, true) !== pi) return 'missing'; p = 4; }
    let x0, x1, y0, y1;
    if (tiled) {
      const tx = hv.getInt32(p, true), ty = hv.getInt32(p + 4, true), lx = hv.getInt32(p + 8, true), ly = hv.getInt32(p + 12, true); p += 16;
      if (lx !== 0 || ly !== 0 || tx < 0 || ty < 0 || tx >= nx || ty >= ny) return 'missing';
      x0 = dw.x0 + tx * part.tiles.xSize; x1 = Math.min(dw.x1, x0 + part.tiles.xSize - 1);
      y0 = dw.y0 + ty * part.tiles.ySize; y1 = Math.min(dw.y1, y0 + part.tiles.ySize - 1);
    } else {
      const y = hv.getInt32(p, true); p += 4;
      if (y < dw.y0 || y > dw.y1 || (y - dw.y0) % lines) return 'missing';
      x0 = dw.x0; x1 = dw.x1; y0 = y; y1 = Math.min(dw.y1, y + lines - 1);
    }
    const size = hv.getInt32(p, true);
    if (size < 0 || off + hlen + size > src.size) return 'broken';
    try { return { blk: await decodeBlock(ctx, await src.read(off + hlen, size), x0, x1, y0, y1), x0, x1, y0, y1 }; }
    catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (e?.message === 'No inflate support') throw bad('This browser is too old to unpack this EXR file. Please update the browser and try again.', 'browser');
      return 'broken';
    }
  };
  // the next blocks are read and unpacked while one is placed (unpacking waits for the browser's inflate)
  const AHEAD = 3, queue = [], ahead = j => { const pr = fetchBlock(j); pr.catch(() => {}); queue.push(pr); };
  for (let j = 0; j < Math.min(AHEAD, n); j++) ahead(j);
  let missing = 0, broken = 0, done = 0;
  for (let j = 0; j < n; j++) {
    if (signal?.aborted) throw abort();
    const got = await queue.shift();
    if (j + AHEAD < n) ahead(j + AHEAD);
    if (got === 'missing') { missing++; continue; }
    if (got === 'broken') { broken++; continue; }
    const { blk, x0, x1, y0, y1 } = got;
    place(blk, chans, slots, x0, x1, y0, y1, dw, out, OW, OH, xBin, yBin, H, hasAlpha);
    done++;
    if (onProgress && (j % 4 === 3 || j === n - 1)) onProgress((j + 1) / n);
    if (yieldEvery && j % yieldEvery === yieldEvery - 1) await new Promise(res => setTimeout(res, 0));
  }
  if (!done) throw bad(DAMAGED, 'damaged');
  if (missing + broken) notes.push('Part of the picture was missing or damaged in the file; it is left transparent.');
  finish(out, OW, OH, W, H, shrink, xBin, yBin, pick.kind, hasAlpha, part.chromaticities, notes);
  return {
    width: OW, height: OH, data: out, notes,
    x: Math.round(g.ox * OW / W), y: Math.round(g.oy * OH / H), canvasWidth: Math.max(1, Math.round(g.CW * OW / W)), canvasHeight: Math.max(1, Math.round(g.CH * OH / H)),
    info: { compression: COMPRESSIONS[comp], pixelType: PIXEL_TYPES[chans[(idx.R ?? idx.Y ?? idx.V) || 0]?.pixelType ?? 1], layer: pick.layer, kind: pick.kind, tiled, parts: head.parts.length, resolution: part.xDensity || 0, scaled: shrink },
  };
}

// writes one decoded block into the output (or adds it, for a smaller copy)
function place(blk, chans, slots, x0, x1, y0, y1, dw, out, OW, OH, xBin, yBin, H, hasAlpha) {
  const raw = blk.raw, dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), full = blk.full, shrink = !!xBin;
  let o = 0;
  for (let y = y0; y <= y1; y++) {
    for (let c = 0; c < chans.length; c++) {
      const ch = chans[c], xs = full ? 1 : ch.xSampling, ys = full ? 1 : ch.ySampling;
      if (modp(y, ys) !== 0) continue;
      const n = numSamples(xs, x0, x1), sz = SIZE[ch.pixelType], slot = slots[c];
      if (o + n * sz > raw.length) return;
      if (slot < 0) { o += n * sz; continue; }
      const t = ch.pixelType;
      if (xs === 1 && ys === 1 && !shrink) {
        let d = ((y - dw.y0) * OW + (x0 - dw.x0)) * 4 + slot;
        if (t === 1) for (let i = 0; i < n; i++, d += 4, o += 2) out[d] = HALF[raw[o] | (raw[o + 1] << 8)];
        else if (t === 2) for (let i = 0; i < n; i++, d += 4, o += 4) out[d] = dv.getFloat32(o, true);
        else for (let i = 0; i < n; i++, d += 4, o += 4) out[d] = dv.getUint32(o, true);
        continue;
      }
      if (xs === 1 && ys === 1) { // a smaller copy: every sample is added into its output box
        const row = yBin[y - dw.y0] * OW * 4 + slot;
        let rx = x0 - dw.x0;
        if (t === 1) for (let i = 0; i < n; i++, rx++, o += 2) out[row + xBin[rx] * 4] += HALF[raw[o] | (raw[o + 1] << 8)];
        else if (t === 2) for (let i = 0; i < n; i++, rx++, o += 4) out[row + xBin[rx] * 4] += dv.getFloat32(o, true);
        else for (let i = 0; i < n; i++, rx++, o += 4) out[row + xBin[rx] * 4] += dv.getUint32(o, true);
        continue;
      }
      // sampled channels cover xs x ys pixels; a smaller copy adds every pixel into its output box
      const first = x0 + modp(-x0, xs);
      for (let i = 0; i < n; i++, o += sz) {
        const v = t === 1 ? HALF[raw[o] | (raw[o + 1] << 8)] : t === 2 ? dv.getFloat32(o, true) : dv.getUint32(o, true);
        const xa = first + i * xs;
        for (let yy = y; yy < y + ys && yy <= dw.y1; yy++) {
          const ry = yy - dw.y0;
          for (let xx = xa; xx < xa + xs && xx <= dw.x1; xx++) {
            const rx = xx - dw.x0;
            if (shrink) out[(yBin[ry] * OW + xBin[rx]) * 4 + slot] += v; else out[(ry * OW + rx) * 4 + slot] = v;
          }
        }
      }
    }
  }
  if (!hasAlpha) { // no alpha channel: the block is opaque
    for (let y = y0; y <= y1; y++) {
      const ry = y - dw.y0;
      if (shrink) { const row = yBin[ry] * OW; for (let x = x0; x <= x1; x++) out[(row + xBin[x - dw.x0]) * 4 + 3] += 1; }
      else for (let x = x0, d = (ry * OW + (x0 - dw.x0)) * 4 + 3; x <= x1; x++, d += 4) out[d] = 1;
    }
  }
}

// averages, gray and luminance-chroma to RGB, colour primaries, premultiplied to straight alpha
function finish(out, OW, OH, W, H, shrink, xBin, yBin, kind, hasAlpha, chroma, notes) {
  const n = OW * OH;
  if (shrink) {
    const cx = new Float64Array(OW), cy = new Float64Array(OH);
    for (let x = 0; x < W; x++) cx[xBin[x]]++;
    for (let y = 0; y < H; y++) cy[yBin[y]]++;
    for (let Y = 0; Y < OH; Y++) for (let X = 0; X < OW; X++) { const k = 1 / (cx[X] * cy[Y]), o = (Y * OW + X) * 4; out[o] *= k; out[o + 1] *= k; out[o + 2] *= k; out[o + 3] *= k; }
  }
  if (kind === 'y' || kind === 'gray') for (let i = 0, o = 0; i < n; i++, o += 4) { out[o + 1] = out[o]; out[o + 2] = out[o]; }
  else if (kind === 'yc') {
    const m = rgbToXyz(chroma || REC709) || rgbToXyz(REC709), s = m[3] + m[4] + m[5], yw = [m[3] / s, m[4] / s, m[5] / s];
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const Y = out[o], ry = out[o + 1], by = out[o + 2];
      if (ry === 0 && by === 0) { out[o + 1] = Y; out[o + 2] = Y; continue; }
      const r = (ry + 1) * Y, b = (by + 1) * Y;
      out[o] = r; out[o + 1] = (Y - r * yw[0] - b * yw[2]) / yw[1]; out[o + 2] = b;
    }
  }
  const M = primariesMatrix(chroma);
  if (M) for (let i = 0, o = 0; i < n; i++, o += 4) {
    const r = out[o], g = out[o + 1], b = out[o + 2];
    out[o] = M[0] * r + M[1] * g + M[2] * b; out[o + 1] = M[3] * r + M[4] * g + M[5] * b; out[o + 2] = M[6] * r + M[7] * g + M[8] * b;
  }
  if (hasAlpha) {
    let any = false, colour = false;
    for (let i = 0, o = 0; i < n; i++, o += 4) { if (out[o + 3] > 0) { any = true; break; } if (out[o] || out[o + 1] || out[o + 2]) colour = true; }
    if (!any && colour) { // an alpha channel of zeros under a picture: the channel is not meant as transparency
      for (let o = 3; o < out.length; o += 4) out[o] = 1;
      notes.push('The transparency channel of this file is empty, so the picture is shown without it.');
      return;
    }
    for (let i = 0, o = 0; i < n; i++, o += 4) { // OpenEXR colour is premultiplied by alpha
      const a = out[o + 3];
      if (a > 0 && a < 1) { const k = 1 / a; out[o] *= k; out[o + 1] *= k; out[o + 2] *= k; }
    }
  }
}

/* ---------- writing ---------- */
class Bytes {
  constructor() { this.parts = []; this.length = 0; }
  push(u8) { this.parts.push(u8); this.length += u8.length; return this; }
  u8(...v) { return this.push(Uint8Array.from(v)); }
  i32(...v) { const b = new Uint8Array(4 * v.length), dv = new DataView(b.buffer); v.forEach((x, i) => dv.setInt32(4 * i, x, true)); return this.push(b); }
  f32(...v) { const b = new Uint8Array(4 * v.length), dv = new DataView(b.buffer); v.forEach((x, i) => dv.setFloat32(4 * i, x, true)); return this.push(b); }
  str(s) { return this.push(new TextEncoder().encode(s + '\0')); }
  attr(name, type, fill) { const body = new Bytes(); fill(body); this.str(name).str(type).i32(body.length); for (const p of body.parts) this.push(p); return this; }
  concat() { const o = new Uint8Array(this.length); let k = 0; for (const p of this.parts) { o.set(p, k); k += p.length; } return o; }
}
/** Half-float bits of a number, rounded to the nearest half (ties to even) straight from the double. */
export function halfOf(d) {
  if (d !== d) return 0x7e00;
  const s = d < 0 || Object.is(d, -0) ? 0x8000 : 0, a = Math.abs(d);
  if (a >= 65520) return s | 0x7c00;
  let q, f, r;
  if (a < 6.103515625e-5) { q = a * 16777216; f = Math.floor(q); r = q - f; if (r > 0.5 || (r === 0.5 && (f & 1))) f++; return s | f; } // subnormal (0x400 = the smallest normal)
  let e = Math.floor(Math.log2(a)), p = 2 ** e;
  if (p > a) { e--; p /= 2; } else if (p * 2 <= a) { e++; p *= 2; }
  q = (a / p - 1) * 1024; f = Math.floor(q); r = q - f;
  if (r > 0.5 || (r === 0.5 && (f & 1))) f++;
  return s | (((e + 15) << 10) + f); // f = 1024 carries into the exponent
}

// OpenEXR's ZIP preparation: even bytes then odd bytes, then each byte as the difference to the one before (+128)
function zipPrep(raw) {
  const n = raw.length, t = new Uint8Array(n), half = (n + 1) >> 1;
  for (let i = 0, a = 0, b = half; i < n; i += 2) { t[a++] = raw[i]; if (i + 1 < n) t[b++] = raw[i + 1]; }
  let p = t[0];
  for (let i = 1; i < n; i++) { const v = t[i]; t[i] = (v - p + 384) & 255; p = v; }
  return t;
}

/** An OpenEXR file of an 8-bit sRGB picture (straight alpha): linear light, colour premultiplied by alpha as OpenEXR wants. */
export async function writeExr(img, { type = 'half', compression = 'zip', resolution = 0, deflate = zDeflate, onProgress = null, signal = null } = {}) {
  const W = img.width, H = img.height, src = img.data;
  let alpha = false;
  for (let i = 3; i < src.length; i += 4) if (src[i] !== 255) { alpha = true; break; }
  const half = type !== 'float', bps = half ? 2 : 4, names = alpha ? ['A', 'B', 'G', 'R'] : ['B', 'G', 'R'], from = alpha ? [3, 2, 1, 0] : [2, 1, 0];
  const comp = compression === 'none' ? 0 : 3, lines = LINES[comp];
  // the stored value of each 8-bit level: colour of opaque pixels, alpha, and alpha as the reader will see it
  const colH = new Uint16Array(256), colF = new Float32Array(256), aH = new Uint16Array(256), aV = new Float64Array(256);
  for (let k = 0; k < 256; k++) {
    colH[k] = halfOf(srgb8ToLinear[k]); colF[k] = srgb8ToLinear[k];
    aH[k] = halfOf(k / 255); aV[k] = half ? HALF[aH[k]] : Math.fround(k / 255);
  }
  const head = new Bytes().u8(0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0);
  head.attr('channels', 'chlist', b => { for (const nm of names) b.str(nm).i32(half ? 1 : 2).u8(0, 0, 0, 0).i32(1, 1); b.u8(0); });
  head.attr('compression', 'compression', b => b.u8(comp));
  head.attr('dataWindow', 'box2i', b => b.i32(0, 0, W - 1, H - 1));
  head.attr('displayWindow', 'box2i', b => b.i32(0, 0, W - 1, H - 1));
  head.attr('lineOrder', 'lineOrder', b => b.u8(0));
  head.attr('pixelAspectRatio', 'float', b => b.f32(1));
  head.attr('screenWindowCenter', 'v2f', b => b.f32(0, 0));
  head.attr('screenWindowWidth', 'float', b => b.f32(1));
  if (resolution > 0) head.attr('xDensity', 'float', b => b.f32(resolution));
  head.u8(0);
  const nb = Math.ceil(H / lines), chunks = [], rowBytes = W * bps * names.length;
  for (let bi = 0; bi < nb; bi++) {
    if (signal?.aborted) throw abort();
    const y0 = bi * lines, y1 = Math.min(H, y0 + lines), raw = new Uint8Array((y1 - y0) * rowBytes), dv = new DataView(raw.buffer);
    let o = 0;
    for (let y = y0; y < y1; y++) {
      for (let c = 0; c < names.length; c++) {
        const s = from[c];
        for (let x = 0, i = (y * W) * 4; x < W; x++, i += 4, o += bps) {
          const a = src[i + 3], v = src[i + s];
          if (s === 3) { if (half) dv.setUint16(o, aH[a], true); else dv.setFloat32(o, aV[a], true); continue; }
          if (a === 255) { if (half) dv.setUint16(o, colH[v], true); else dv.setFloat32(o, colF[v], true); continue; }
          const p = a ? srgb8ToLinear[v] * aV[a] : 0; // premultiplied by the alpha the file keeps, so reading divides it back exactly
          if (half) dv.setUint16(o, halfOf(p), true); else dv.setFloat32(o, p, true);
        }
      }
    }
    let data = raw;
    if (comp === 3) { const z = await deflate(zipPrep(raw)); if (z && z.length < raw.length) data = z; }
    const ch = new Uint8Array(8 + data.length), cv = new DataView(ch.buffer);
    cv.setInt32(0, y0, true); cv.setInt32(4, data.length, true); ch.set(data, 8);
    chunks.push(ch);
    onProgress?.((bi + 1) / nb);
  }
  const headBytes = head.concat(), total = headBytes.length + 8 * nb + chunks.reduce((s, c) => s + c.length, 0), file = new Uint8Array(total), fv = new DataView(file.buffer);
  file.set(headBytes, 0);
  let off = headBytes.length + 8 * nb;
  for (let bi = 0; bi < nb; bi++) {
    fv.setUint32(headBytes.length + 8 * bi, off % 4294967296, true); fv.setUint32(headBytes.length + 8 * bi + 4, Math.floor(off / 4294967296), true);
    file.set(chunks[bi], off); off += chunks[bi].length;
  }
  return file;
}
