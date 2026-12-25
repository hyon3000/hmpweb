// PNG at full depth with its colour and metadata chunks (PNG 3rd edition, W3C 2025).
//   decodePng(bytes)            every colour type and bit depth (1/2/4/8/16), Adam7, all five row filters; samples kept as
//                               stored (16-bit stays 16-bit, palette images keep their indices) plus the chunks: iCCP (the
//                               profile inflated), sRGB, gAMA, cHRM, eXIf, pHYs, text, XMP. Lenient with damaged ancillary
//                               chunks, bounded in memory (a friendly 'too-big' error over the budget).
//   toRgba16(decoded)           RGBA 16 bits per channel (palette and tRNS applied; 8-bit values times 257)
//   encodePng(image)            gray / RGB / palette / gray+alpha / RGBA, 8 or 16 bits (1/2/4 for gray and palette), an
//                               adaptive filter per row, chunks in PNG order
//   insertPngChunks(png, meta)  colour profile / EXIF / text added to a finished PNG (the canvas's or HMPStreamPNG's) without
//                               decoding or re-compressing its pixels
// Reuses the one CRC-32 (hmp-crc32.js), the one inflate / deflate wrapper (office-region/flate.mjs) and Paint's friendly
// errors (paint/io/codec.mjs). Not reused: pdf-image.mjs decodePng (8-bit RGB out, no metadata, throws on any damage),
// raster-png-bmp.js and hmp-convert-img.js (8-bit viewers / converters inside closed scripts, no 16-bit samples or chunks).
// Pure module: no DOM; works in workers and in Node.
import '../../../../hmp-crc32.js?v=8886fe34';
import { inflate, deflate } from '../../../office-region/flate.mjs?v=7806cbf2';
import { friendly } from '../../io/codec.mjs?v=582f2b55';

const SIG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
/** Default memory budget of decodePng: the decoded samples (the inflated rows need about as much again while decoding). */
export const PNG_LIMITS = { maxPixels: 300e6, maxBytes: 512 * 1024 * 1024 };
const NOT_PNG = 'This file is not a PNG picture, or it is damaged.';

const u8 = x => x instanceof Uint8Array ? x : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const crc = a => (globalThis.HmpCrc32.update(0xffffffff, a) ^ 0xffffffff) >>> 0;
const latin1 = b => { let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, i + 4096)); return s; };
const utf8 = b => new TextDecoder().decode(b);
const cat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const isPng = b => b.length >= 8 && SIG.every((x, i) => b[i] === x);

/**
 * The chunks of PNG bytes: [{ type, at (chunk start), data (a view), crcOk }] up to IEND. A chunk that runs past the end
 * of the bytes ends the list (cut: true; its data is what there is). crcOk is checked for every chunk but IDAT (speed).
 */
export function pngChunkList(bytes) {
  const b = u8(bytes), out = [];
  let p = 8, cut = false;
  while (p + 8 <= b.length) {
    const len = u32(b, p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    if (!/^[A-Za-z]{4}$/.test(type) || len > 0x7fffffff) { cut = true; break; }
    const end = p + 12 + len;
    if (end > b.length) { out.push({ type, at: p, data: b.subarray(p + 8, Math.min(b.length, p + 8 + len)), crcOk: false, cut: true }); cut = true; break; }
    const data = b.subarray(p + 8, p + 8 + len);
    out.push({ type, at: p, data, crcOk: type === 'IDAT' ? true : crc(b.subarray(p + 4, p + 8 + len)) === u32(b, p + 8 + len) });
    p = end;
    if (type === 'IEND') break;
  }
  return { chunks: out, cut };
}

// ---- reading ----
function unfilter(raw, pos, rb, prev, bpp, f) { // row raw[pos .. pos+rb), previous row at prev (-1: none)
  if (f === 0) return true;
  if (f === 1) { for (let i = bpp; i < rb; i++) raw[pos + i] += raw[pos + i - bpp]; return true; }
  if (f === 2) { if (prev >= 0) for (let i = 0; i < rb; i++) raw[pos + i] += raw[prev + i]; return true; }
  if (f === 3) {
    if (prev < 0) { for (let i = bpp; i < rb; i++) raw[pos + i] += raw[pos + i - bpp] >> 1; return true; }
    for (let i = 0; i < bpp && i < rb; i++) raw[pos + i] += raw[prev + i] >> 1;
    for (let i = bpp; i < rb; i++) raw[pos + i] += (raw[pos + i - bpp] + raw[prev + i]) >> 1;
    return true;
  }
  if (f === 4) {
    if (prev < 0) { for (let i = bpp; i < rb; i++) raw[pos + i] += raw[pos + i - bpp]; return true; }   // Paeth with no row above = Sub
    for (let i = 0; i < bpp && i < rb; i++) raw[pos + i] += raw[prev + i];
    for (let i = bpp; i < rb; i++) {
      const a = raw[pos + i - bpp], b = raw[prev + i], c = raw[prev + i - bpp], p = a + b - c;
      const pa = p > a ? p - a : a - p, pb = p > b ? p - b : b - p, pc = p > c ? p - c : c - p;
      raw[pos + i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    return true;
  }
  return false;
}
async function inflateText(data, max = 16 << 20) { return inflate(data, { max }); }

/**
 * Decodes PNG bytes. Returns { width, height, depth, colorType, interlace, channels, palette (Uint8Array RGB triples) | null,
 *   trns (palette: Uint8Array of alphas; gray: [level]; RGB: [r, g, b]) | null, samples (Uint8Array, or Uint16Array for
 *   16-bit; interleaved; 1/2/4-bit samples one per byte, unscaled; palette images keep indices), chunks: { iccp: { name,
 *   profile } | null, srgb (rendering intent) | null, gama | null, chrm: { wx, wy, rx, ry, gx, gy, bx, by } | null, exif
 *   (TIFF bytes) | null, phys: { x, y, unit (1 = per metre, 0 = unknown) } | null, text: [{ key, value }], xmp | null,
 *   sbit | null, cicp | null, animated }, warnings: [plain sentences] }.
 * Throws a friendly error for a file that is not a PNG or has no readable picture, and ('too-big') over the budget
 * ({ maxPixels, maxBytes }: decoded sample bytes; defaults PNG_LIMITS).
 */
export async function decodePng(bytes, { maxPixels = PNG_LIMITS.maxPixels, maxBytes = PNG_LIMITS.maxBytes } = {}) {
  const b = u8(bytes);
  if (!isPng(b)) throw friendly(NOT_PNG, 'bad-file');
  const { chunks: list, cut } = pngChunkList(b), warnings = [], warn = m => { if (!warnings.includes(m)) warnings.push(m); };
  const ihdr = list.find(c => c.type === 'IHDR');
  if (!ihdr || ihdr.data.length < 13) throw friendly(NOT_PNG, 'bad-file');
  const h = ihdr.data, width = u32(h, 0), height = u32(h, 4), depth = h[8], colorType = h[9], interlace = h[12];
  if (!width || !height || width > 0x7fffffff || height > 0x7fffffff || !DEPTHS[colorType]?.includes(depth) || h[10] !== 0 || h[11] !== 0 || interlace > 1) throw friendly(NOT_PNG, 'bad-file');
  if (!ihdr.crcOk) warn('Part of this PNG file is damaged; the picture may not look right.');
  const channels = CHANNELS[colorType], bytesPer = depth === 16 ? 2 : 1;
  if (width * height > maxPixels || width * height * channels * bytesPer > maxBytes)
    throw friendly(`This PNG picture is too big to open at full quality here (${width} × ${height} pixels).`, 'too-big');
  const chunks = { iccp: null, srgb: null, gama: null, chrm: null, exif: null, phys: null, text: [], xmp: null, sbit: null, cicp: null, animated: false };
  let palette = null, trns = null;
  const idat = [];
  for (const c of list) {
    const d = c.data;
    if (c.type === 'IDAT') { idat.push(d); continue; }
    if (c.type === 'PLTE') { if (!c.crcOk) warn('Part of this PNG file is damaged; the picture may not look right.'); palette = d.slice(0, Math.min(768, d.length - d.length % 3)); continue; }
    if (!c.crcOk || c.cut) { if (c.type !== 'IEND') warn('Some extra information in this PNG file is damaged and was left out.'); continue; }
    try {
      switch (c.type) {
        case 'tRNS':
          if (colorType === 3) trns = d.slice(0, 256);
          else if (colorType === 0 && d.length >= 2) trns = [(d[0] << 8) | d[1]];
          else if (colorType === 2 && d.length >= 6) trns = [(d[0] << 8) | d[1], (d[2] << 8) | d[3], (d[4] << 8) | d[5]];
          break;
        case 'iCCP': {
          const z = d.indexOf(0);
          if (z < 1 || z > 79 || d[z + 1] !== 0) throw Error('bad iCCP');
          chunks.iccp = { name: latin1(d.subarray(0, z)), profile: await inflate(d.subarray(z + 2), { max: 64 << 20 }) };
          break;
        }
        case 'sRGB': if (d.length >= 1) chunks.srgb = d[0]; break;
        case 'gAMA': if (d.length >= 4 && u32(d, 0)) chunks.gama = u32(d, 0) / 100000; break;
        case 'cHRM': if (d.length >= 32) { const k = ['wx', 'wy', 'rx', 'ry', 'gx', 'gy', 'bx', 'by']; chunks.chrm = Object.fromEntries(k.map((n, i) => [n, u32(d, i * 4) / 100000])); } break;
        case 'eXIf': chunks.exif = d.slice(); break;
        case 'pHYs': if (d.length >= 9) chunks.phys = { x: u32(d, 0), y: u32(d, 4), unit: d[8] }; break;
        case 'sBIT': chunks.sbit = Array.from(d); break;
        case 'cICP': if (d.length >= 4) chunks.cicp = { primaries: d[0], transfer: d[1], matrix: d[2], fullRange: d[3] }; break;
        case 'acTL': chunks.animated = true; break;
        case 'tEXt': { const z = d.indexOf(0); if (z > 0) chunks.text.push({ key: latin1(d.subarray(0, z)), value: latin1(d.subarray(z + 1)) }); break; }
        case 'zTXt': { const z = d.indexOf(0); if (z > 0 && d[z + 1] === 0) chunks.text.push({ key: latin1(d.subarray(0, z)), value: latin1(await inflateText(d.subarray(z + 2))) }); break; }
        case 'iTXt': {
          const z = d.indexOf(0); if (z < 1) break;
          const key = latin1(d.subarray(0, z)), flag = d[z + 1], l1 = d.indexOf(0, z + 3), l2 = l1 < 0 ? -1 : d.indexOf(0, l1 + 1);
          if (l2 < 0) break;
          const body = d.subarray(l2 + 1), value = utf8(flag ? await inflateText(body) : body);
          if (key === 'XML:com.adobe.xmp') chunks.xmp = value;
          else chunks.text.push({ key, value, lang: latin1(d.subarray(z + 3, l1)), translated: utf8(d.subarray(l1 + 1, l2)) });
          break;
        }
      }
    } catch { warn('Some extra information in this PNG file is damaged and was left out.'); }
  }
  if (colorType === 3 && !palette) throw friendly('This PNG picture has no colour table, so it cannot be shown.', 'bad-file');
  if (!idat.length) throw friendly('This PNG file has no picture data.', 'bad-file');
  if (cut) warn('This PNG file is cut short; the missing part of the picture is left empty.');
  // inflate the rows
  const passes = (interlace ? ADAM7 : [[0, 0, 1, 1]]).map(([xs, ys, dx, dy]) => {
    const pw = xs >= width ? 0 : Math.ceil((width - xs) / dx), ph = ys >= height ? 0 : Math.ceil((height - ys) / dy);
    return { xs, ys, dx, dy, pw, ph, rb: Math.ceil(pw * channels * depth / 8) };
  });
  const expected = passes.reduce((s, q) => s + (q.pw && q.ph ? q.ph * (q.rb + 1) : 0), 0);
  let raw = null;
  try { raw = await inflate(idat.length === 1 ? idat[0] : cat(idat), { max: expected + (1 << 20) + (expected >> 2), partial: true }); }
  catch { /* damaged, or far more data than the picture needs (a compression bomb): not decoded */ }
  if (!raw || !raw.length) throw friendly('The picture data in this PNG file is damaged, so it cannot be shown.', 'damaged');
  if (raw.length < expected) warn('This PNG file is cut short; the missing part of the picture is left empty.');
  // rows to samples
  let samples;
  try { samples = depth === 16 ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels); }
  catch { throw friendly(`This PNG picture is too big to open at full quality here (${width} × ${height} pixels).`, 'too-big'); }
  const bpp = Math.max(1, (channels * depth) >> 3), mask = (1 << depth) - 1;
  let pos = 0, badFilter = false;
  for (const q of passes) {
    if (!q.pw || !q.ph) continue;
    let prev = -1;
    for (let y = 0; y < q.ph; y++) {
      if (pos + 1 + q.rb > raw.length) { pos = raw.length; break; }
      const f = raw[pos], row = pos + 1;
      if (!unfilter(raw, row, q.rb, prev, bpp, f)) badFilter = true;
      const Y = q.ys + y * q.dy, n = q.pw * channels;
      if (!interlace) {
        const o = Y * width * channels;
        if (depth === 8) samples.set(raw.subarray(row, row + n), o);
        else if (depth === 16) for (let i = 0; i < n; i++) samples[o + i] = (raw[row + i * 2] << 8) | raw[row + i * 2 + 1];
        else for (let i = 0; i < n; i++) { const bit = i * depth; samples[o + i] = (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask; }
      } else {
        for (let x = 0; x < q.pw; x++) {
          const o = (Y * width + q.xs + x * q.dx) * channels;
          for (let c = 0; c < channels; c++) {
            const i = x * channels + c;
            samples[o + c] = depth === 8 ? raw[row + i] : depth === 16 ? (raw[row + i * 2] << 8) | raw[row + i * 2 + 1] : (raw[row + ((i * depth) >> 3)] >> (8 - depth - ((i * depth) & 7))) & mask;
          }
        }
      }
      prev = row; pos = row + q.rb;
    }
  }
  if (badFilter) warn('Some rows of this PNG picture are damaged and may look wrong.');
  return { width, height, depth, colorType, interlace, channels, palette, trns, samples, chunks, warnings };
}

/** RGBA at 16 bits per channel from decodePng's result: { width, height, data: Uint16Array }. Palette and tRNS applied;
 *  8-bit values times 257 and 1/2/4-bit gray levels scaled to 0..65535 exactly. */
export function toRgba16(d) {
  const { width, height, depth, colorType: ct, samples: s, palette, trns } = d, n = width * height, out = new Uint16Array(n * 4);
  const k = depth === 16 ? 1 : 65535 / ((1 << depth) - 1);
  if (ct === 3) {
    const np = palette ? palette.length / 3 : 0;
    for (let i = 0; i < n; i++) {
      const j = s[i], o = i * 4;
      if (j < np) { out[o] = palette[j * 3] * 257; out[o + 1] = palette[j * 3 + 1] * 257; out[o + 2] = palette[j * 3 + 2] * 257; }
      out[o + 3] = trns && j < trns.length ? trns[j] * 257 : 65535;
    }
    return { width, height, data: out };
  }
  const ch = CHANNELS[ct], key = trns && !(trns instanceof Uint8Array) ? trns : null;
  for (let i = 0; i < n; i++) {
    const p = i * ch, o = i * 4;
    if (ct === 0 || ct === 4) {
      const g = s[p]; out[o] = out[o + 1] = out[o + 2] = g * k;
      out[o + 3] = ct === 4 ? s[p + 1] * k : key && g === key[0] ? 0 : 65535;
    } else {
      out[o] = s[p] * k; out[o + 1] = s[p + 1] * k; out[o + 2] = s[p + 2] * k;
      out[o + 3] = ct === 6 ? s[p + 3] * k : key && s[p] === key[0] && s[p + 1] === key[1] && s[p + 2] === key[2] ? 0 : 65535;
    }
  }
  return { width, height, data: out };
}

// ---- writing ----
/** One PNG chunk: length, type, data, CRC. */
export function pngChunk(type, data = new Uint8Array(0)) {
  const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
  return out;
}
const be32 = x => { const o = new Uint8Array(4); new DataView(o.buffer).setUint32(0, x >>> 0); return o; };
function adler32(d) {
  let a = 1, b = 0;
  for (let i = 0; i < d.length;) { const end = Math.min(d.length, i + 5552); for (; i < end; i++) { a += d[i]; b += a; } a %= 65521; b %= 65521; }
  return ((b << 16) | a) >>> 0;
}
/** zlib data with stored (uncompressed) blocks: the fallback when the browser cannot compress. */
export function storedZlib(d) {
  const blocks = Math.max(1, Math.ceil(d.length / 65535)), out = new Uint8Array(2 + d.length + blocks * 5 + 4);
  out[0] = 0x78; out[1] = 0x01;
  let o = 2;
  for (let k = 0; k < blocks; k++) {
    const s = k * 65535, n = Math.min(65535, d.length - s);
    out[o] = k === blocks - 1 ? 1 : 0; out[o + 1] = n & 255; out[o + 2] = n >> 8; out[o + 3] = ~n & 255; out[o + 4] = (~n >> 8) & 255;
    out.set(d.subarray(s, s + n), o + 5); o += 5 + n;
  }
  new DataView(out.buffer).setUint32(o, adler32(d));
  return out;
}
const zlib = async d => (await deflate(d)) || storedZlib(d);
const keyOf = k => String(k ?? '').replace(/[^\x20-\x7e\xa1-\xff]/g, '').replace(/ +/g, ' ').trim().slice(0, 79);
const isLatin1 = s => !/[^\x09\x0a\x20-\x7e\xa0-\xff]/.test(s);
const bytesLatin1 = s => Uint8Array.from(s, c => c.charCodeAt(0));
/** The metadata chunks of `meta` in PNG order (all of them go before PLTE and IDAT). */
async function metaChunks(meta = {}, notes = null) {
  const out = [], te = new TextEncoder();
  if (meta.iccp?.profile?.length) {
    const name = keyOf(meta.iccp.name) || 'ICC profile';
    out.push(pngChunk('iCCP', cat([bytesLatin1(name), Uint8Array.of(0, 0), await zlib(u8(meta.iccp.profile))])));
  } else if (meta.srgb != null && meta.srgb !== false) out.push(pngChunk('sRGB', Uint8Array.of(meta.srgb === true ? 0 : meta.srgb & 3)));
  if (meta.gama > 0) out.push(pngChunk('gAMA', be32(Math.round(meta.gama * 100000))));
  if (meta.chrm) { const c = meta.chrm; out.push(pngChunk('cHRM', cat(['wx', 'wy', 'rx', 'ry', 'gx', 'gy', 'bx', 'by'].map(k => be32(Math.round((c[k] || 0) * 100000)))))); }
  if (meta.sbit?.length) out.push(pngChunk('sBIT', Uint8Array.from(meta.sbit)));
  if (meta.phys && meta.phys.x > 0 && meta.phys.y > 0) out.push(pngChunk('pHYs', cat([be32(Math.round(meta.phys.x)), be32(Math.round(meta.phys.y)), Uint8Array.of(meta.phys.unit ? 1 : 0)])));
  if (meta.exif?.length) {
    let e = u8(meta.exif);
    if (e.length >= 6 && e[0] === 0x45 && e[1] === 0x78 && e[2] === 0x69 && e[3] === 0x66 && !e[4] && !e[5]) e = e.subarray(6);
    out.push(pngChunk('eXIf', e));
  }
  for (const t of meta.text || []) {
    const key = keyOf(t.key), value = String(t.value ?? '');
    if (!key) { notes?.push('A text entry without a name was left out of the PNG file.'); continue; }
    if (isLatin1(value)) out.push(pngChunk('tEXt', cat([bytesLatin1(key), Uint8Array.of(0), bytesLatin1(value)])));
    else out.push(pngChunk('iTXt', cat([bytesLatin1(key), Uint8Array.of(0, 0, 0, 0, 0), te.encode(value)])));
  }
  if (meta.xmp) out.push(pngChunk('iTXt', cat([bytesLatin1('XML:com.adobe.xmp'), Uint8Array.of(0, 0, 0, 0, 0), te.encode(String(meta.xmp))])));
  return out;
}

/**
 * Encodes a picture as PNG bytes.
 *   colorType 0 gray, 2 RGB, 3 palette, 4 gray + alpha, 6 RGBA; depth 8 or 16 (gray and palette also 1, 2, 4)
 *   samples   interleaved: Uint8Array for depth <= 8 (one sample per byte, also for 1/2/4 bits), Uint16Array for 16
 *   palette   colorType 3: RGB triples (Uint8Array or numbers), at most 256 colours
 *   trns      palette: alphas per colour; gray: [level]; RGB: [r, g, b] (the colour that is transparent)
 *   chunks    { iccp: { name, profile } | srgb (intent, or true = perceptual), gama, chrm, sbit, phys: { x, y, unit },
 *             exif (TIFF bytes, "Exif\0\0" taken off), text: [{ key, value }], xmp (string) }
 *   notes     optional array: plain sentences about things left out are pushed here
 * Rows of RGB / gray pictures get the filter with the smallest sum of absolute differences (libpng's heuristic); palette
 * and 1/2/4-bit pictures are not filtered (the PNG recommendation). Compressed with zlib (stored blocks without
 * CompressionStream).
 */
export async function encodePng({ width, height, colorType = 6, depth = 8, samples, palette = null, trns = null, chunks = {}, notes = null } = {}) {
  const ch = CHANNELS[colorType];
  if (!ch || !DEPTHS[colorType].includes(depth)) throw friendly('This kind of PNG picture cannot be written.', 'bad-args');
  if (!(width > 0 && height > 0 && Number.isInteger(width) && Number.isInteger(height)) || !samples || samples.length < width * height * ch) throw friendly('The picture to save as PNG is not complete.', 'bad-args');
  if (colorType === 3 && (!palette || palette.length < 3 || palette.length > 768)) throw friendly('A palette PNG needs a colour table of 1 to 256 colours.', 'bad-args');
  const rb = Math.ceil(width * ch * depth / 8), bpp = Math.max(1, (ch * depth) >> 3), filtered = new Uint8Array(height * (rb + 1));
  const row = new Uint8Array(rb), prev = new Uint8Array(rb), adaptive = colorType !== 3 && depth >= 8;
  for (let y = 0; y < height; y++) {
    // the row as stored (big-endian 16-bit, bit-packed below 8)
    const s0 = y * width * ch, n = width * ch;
    if (depth === 8) row.set(samples.subarray(s0, s0 + n));
    else if (depth === 16) for (let i = 0; i < n; i++) { const x = samples[s0 + i]; row[i * 2] = x >> 8; row[i * 2 + 1] = x & 255; }
    else { row.fill(0); const m = (1 << depth) - 1; for (let i = 0; i < n; i++) { const bit = i * depth; row[bit >> 3] |= (samples[s0 + i] & m) << (8 - depth - (bit & 7)); } }
    const o = y * (rb + 1);
    let best = 0;
    if (adaptive) {
      let bestSum = Infinity;
      for (let f = 0; f < 5; f++) {
        let sum = 0;
        for (let i = 0; i < rb && sum < bestSum; i++) {
          const a = i >= bpp ? row[i - bpp] : 0, b = y ? prev[i] : 0, c = i >= bpp && y ? prev[i - bpp] : 0;
          let v = row[i];
          if (f === 1) v -= a; else if (f === 2) v -= b; else if (f === 3) v -= (a + b) >> 1;
          else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v -= pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
          v &= 255; sum += v < 128 ? v : 256 - v;
        }
        if (sum < bestSum) { bestSum = sum; best = f; }
      }
    }
    filtered[o] = best;
    for (let i = 0; i < rb; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = y ? prev[i] : 0, c = i >= bpp && y ? prev[i - bpp] : 0;
      let v = row[i];
      if (best === 1) v -= a; else if (best === 2) v -= b; else if (best === 3) v -= (a + b) >> 1;
      else if (best === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v -= pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      filtered[o + 1 + i] = v;
    }
    prev.set(row);
  }
  const z = await zlib(filtered);
  const head = new Uint8Array(13), hv = new DataView(head.buffer);
  hv.setUint32(0, width); hv.setUint32(4, height); head[8] = depth; head[9] = colorType;
  const parts = [SIG, pngChunk('IHDR', head), ...await metaChunks(chunks, notes)];
  if (colorType === 3) parts.push(pngChunk('PLTE', Uint8Array.from(palette.slice(0, palette.length - palette.length % 3))));
  if (trns) {
    if (colorType === 3) { // trailing opaque entries need not be written
      const a = Uint8Array.from(trns).subarray(0, palette.length / 3);
      let n = a.length; while (n && a[n - 1] === 255) n--;
      if (n) parts.push(pngChunk('tRNS', a.subarray(0, n)));
    }
    else if (colorType === 0 || colorType === 2) { const t = new Uint8Array(trns.length * 2); trns.forEach((x, i) => { t[i * 2] = x >> 8; t[i * 2 + 1] = x & 255; }); parts.push(pngChunk('tRNS', t)); }
  }
  for (let p = 0; p < z.length; p += 262144) parts.push(pngChunk('IDAT', z.subarray(p, p + 262144)));
  parts.push(pngChunk('IEND'));
  return cat(parts);
}

/**
 * Metadata put into a finished PNG without touching its pixels: chunks as encodePng takes them, placed right after IHDR
 * (before PLTE and IDAT, as the PNG order wants). drop: chunk types removed first (default: the colour and EXIF chunks,
 * so a canvas PNG's sRGB makes room for an iCCP). pHYs is replaced when phys is given, the XMP packet when xmp is given.
 */
export async function insertPngChunks(png, chunks = {}, { drop = ['iCCP', 'sRGB', 'gAMA', 'cHRM', 'eXIf'], notes = null } = {}) {
  const b = u8(png);
  if (!isPng(b)) throw friendly(NOT_PNG, 'bad-file');
  const { chunks: list } = pngChunkList(b), gone = new Set(drop);
  if (chunks.phys) gone.add('pHYs');
  const isXmp = c => c.type === 'iTXt' && latin1(c.data.subarray(0, 18)) === 'XML:com.adobe.xmp\0';
  if (!list.length || list[0].type !== 'IHDR' || !list.some(c => c.type === 'IEND')) throw friendly(NOT_PNG, 'bad-file');
  const raw = c => b.subarray(c.at, c.at + 12 + c.data.length);
  const keep = list.slice(1).filter(c => !gone.has(c.type) && !(chunks.xmp && isXmp(c)));
  return cat([SIG, raw(list[0]), ...await metaChunks(chunks, notes), ...keep.map(raw)]);
}

/** pHYs for a resolution in dots per inch: { x, y, unit: 1 } (pixels per metre). */
export const physFromDpi = (x, y = x) => ({ x: Math.round(x / 0.0254), y: Math.round(y / 0.0254), unit: 1 });
/** Dots per inch of a pHYs value, or null when it only gives the pixel shape (unit 0). */
// pHYs keeps whole pixels per metre, so 300 dpi comes back as 299.9994: values that close to a whole number (within the
// rounding of the pixels per metre) are given as that number, others to 2 decimals.
const snapDpi = v => { const r = Math.round(v); return Math.abs(v - r) <= 0.0127 ? r : Math.round(v * 100) / 100; };
export const dpiFromPhys = p => p && p.unit === 1 && p.x > 0 ? { x: snapDpi(p.x * 0.0254), y: snapDpi(p.y * 0.0254) } : null;
