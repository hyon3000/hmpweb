// TIFF at full depth with colour profile, EXIF and XMP (TIFF 6.0, Adobe TIFF technical notes 1-3, CIPA DC-008).
//   writeTiff(image)   gray / RGB / CMYK, 8 or 16 bits, optional unassociated alpha (ExtraSamples 2), no compression,
//                      Deflate (8, with horizontal predictor) or LZW (with predictor), strips of about 64 KB, the ICC
//                      profile (tag 34675), XMP (700), resolution, and EXIF as real Exif / GPS / Interoperability
//                      directories (the camera fields of the block's IFD0 go into the TIFF's own IFD0)
//   readTiff(bytes)    the first page (or `page`): samples as stored (Uint8Array / Uint16Array, Float32Array for float and
//                      32-bit files), chunky or planar, strips or tiles, any byte order, predictors 2 and 3; profile,
//                      EXIF (as one block for JPEG / PNG), XMP, resolution, orientation, page count. A big Blob (File) is
//                      read piece by piece: directories first, the size checked, then only that page's strips or tiles.
// Decompression: none, PackBits, LZW (both bit orders) and Deflate are done here (Deflate through office-region/flate.mjs);
// JPEG, old JPEG and CCITT fax go to UTIF.js (visual-viewers/vendor/tiff-libraries.js, MIT), loaded only when such a file
// comes. UTIF does not do the rest because its LZW never ends on a strip cut short (no end code), its whole-file reader
// follows directory loops forever, and it handles neither planar files, 32-bit byte order nor the floating-point predictor.
// raster-region.js (HMP's TIFF viewer) gives 8-bit screen pixels only. Pure module: no DOM; works in workers and in Node.
import { tiffHeader, readIfd, encodeIfd, ifdSize, parseExif, buildExif, rational, TAG, DESCRIPTIVE_IFD0, TYPE_SIZE } from './exif.mjs?v=4623bfad';
import { inflate, deflate } from '../../../office-region/flate.mjs?v=7806cbf2';
import { friendly } from '../../io/codec.mjs?v=582f2b55';

/** Default memory budget of readTiff: decoded sample bytes. */
export const TIFF_LIMITS = { maxPixels: 300e6, maxBytes: 512 * 1024 * 1024 };
const NOT_TIFF = 'This file is not a TIFF picture, or it is damaged.';
const u8 = x => x instanceof Uint8Array ? x : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);

// ---------------------------------------------------------------- LZW (TIFF flavour: MSB-first codes, 9-12 bits, early change)
let lzwT = null;
/** TIFF LZW compression of `src` (Clear first, end-of-information last; libtiff's code width and table-full rules). */
export function lzwEncode(src) {
  if (!lzwT || lzwT.gen > 0xfffff000) lzwT = { stamp: new Uint32Array(4096 * 256), code: new Uint16Array(4096 * 256), gen: 0 };
  const T = lzwT;
  let gen = ++T.gen, cap = (src.length * 3 >> 1) + 64, out = new Uint8Array(cap), o = 0, acc = 0, nacc = 0, width = 9, next = 258;
  const put = c => {
    acc = (acc << width) | c; nacc += width;
    while (nacc >= 8) { nacc -= 8; if (o >= cap) { cap *= 2; const n = new Uint8Array(cap); n.set(out); out = n; } out[o++] = (acc >>> nacc) & 255; }
    acc &= (1 << nacc) - 1;
  };
  put(256);
  if (src.length) {
    let prefix = src[0];
    for (let i = 1; i < src.length; i++) {
      const c = src[i], key = (prefix << 8) | c;
      if (T.stamp[key] === gen) { prefix = T.code[key]; continue; }
      put(prefix);
      T.stamp[key] = gen; T.code[key] = next++;
      prefix = c;
      if (next === 4094) { put(256); gen = ++T.gen; width = 9; next = 258; }
      else if (next > (1 << width) - 1) width++;
    }
    put(prefix);
    next++;
    if (next === 4094) { put(256); width = 9; } else if (next > (1 << width) - 1 && width < 12) width++;
  }
  put(257);
  T.gen = gen;
  if (nacc > 0) { if (o >= cap) { const n = new Uint8Array(cap + 1); n.set(out); out = n; } out[o++] = (acc << (8 - nacc)) & 255; }
  return out.slice(0, o);
}
/** TIFF LZW decompression into `need` bytes; returns { out, n (bytes produced) }. Stops at the end code, at the end of the
 *  data or at an invalid code (a damaged strip gives what came before). Old-style (LSB-first) strips are read too. */
export function lzwDecode(src, need) {
  const out = new Uint8Array(need), prefix = new Int16Array(4096), suffix = new Uint8Array(4096), first = new Uint8Array(4096), len = new Uint16Array(4096);
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = first[i] = i; len[i] = 1; }
  const lsb = src.length >= 2 && src[0] === 0 && (src[1] & 1), total = src.length * 8, early = lsb ? 0 : 1;
  let pos = 0, width = 9, next = 258, old = -1, o = 0;
  const read = () => {
    let v = 0;
    if (lsb) { for (let k = 0; k < width; k++, pos++) v |= ((src[pos >> 3] >> (pos & 7)) & 1) << k; return v; }
    const byte = pos >> 3, sh = pos & 7, w3 = (src[byte] << 16) | ((src[byte + 1] ?? 0) << 8) | (src[byte + 2] ?? 0);
    pos += width;
    return (w3 >> (24 - sh - width)) & ((1 << width) - 1);
  };
  const emit = c => { // the string of code c
    const L = len[c];
    let end = o + L, k = c;
    for (let p = end - 1; p >= o; p--) { if (p < need) out[p] = suffix[k]; k = prefix[k]; }
    o = Math.min(end, need);
  };
  while (o < need && pos + width <= total) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { width = 9; next = 258; old = -1; continue; }
    if (old < 0) { if (code > 255) break; out[o++] = code; old = code; continue; }
    let fc;                                           // first byte of the string of `code`
    if (code < next) fc = first[code];
    else if (code === next && next < 4096) fc = first[old];   // KwKwK: the code being defined right now
    else break;                                       // a damaged strip
    if (next < 4096) { prefix[next] = old; suffix[next] = fc; first[next] = first[old]; len[next] = len[old] + 1; next++; }
    emit(code);
    if (next + early >= (1 << width) && width < 12) width++;
    old = code;
  }
  return { out, n: o };
}
/** PackBits into `need` bytes: { out, n }. */
export function packbitsDecode(src, need) {
  const out = new Uint8Array(need);
  let i = 0, o = 0;
  while (i < src.length && o < need) {
    const n = src[i++];
    if (n < 128) { const k = Math.min(n + 1, need - o, src.length - i); out.set(src.subarray(i, i + k), o); i += n + 1; o += k; }
    else if (n > 128) { const k = Math.min(257 - n, need - o); if (i < src.length) out.fill(src[i], o, o + k); i++; o += k; }
  }
  return { out, n: o };
}
const REV = Uint8Array.from({ length: 256 }, (_, i) => { let r = 0; for (let k = 0; k < 8; k++) r |= ((i >> k) & 1) << (7 - k); return r; });

// ---------------------------------------------------------------- UTIF (JPEG / CCITT) on demand
let utifReady = null;
/** UTIF.js and its JPEG decoder (visual-viewers/vendor/tiff-libraries.js, MIT), loaded once on first use in a page, a worker
 *  or Node: Promise of the UTIF object (UTIF.decode..., UTIF.JpegDecoder). It fails with a plain Error when the library
 *  cannot be loaded; the next call tries again. */
export function loadUtif() {
  return utifReady ||= (async () => {
    if (!globalThis.UTIF?.decode?._decompress) {
      if (typeof globalThis.hmpTiffLibraries !== 'function') await import(new URL('../../../vendor/tiff-libraries.js', import.meta.url).href);
      const lib = globalThis.hmpTiffLibraries;
      if (typeof lib !== 'function') throw Error('TIFF library missing');
      const hadSelf = 'self' in globalThis;
      if (!hadSelf) globalThis.self = globalThis;
      try {
        // Node runs the file as CommonJS (and `node -e` even has global `module` / `exports`), where the libraries would
        // export themselves instead of setting globals: rebuild the same source there with those names hidden.
        const fn = typeof process !== 'undefined' && process.versions?.node
          ? new Function('module', 'exports', 'define', 'require', 'return (' + lib.toString() + ')')() : lib;
        fn.call(globalThis);
      } finally { if (!hadSelf) delete globalThis.self; }
    }
    return globalThis.UTIF;
  })().catch(e => { utifReady = null; throw e; });
}

// ---------------------------------------------------------------- writing
const PHOTO = { gray: 1, rgb: 2, cmyk: 5 }, BASE = { gray: 1, rgb: 3, cmyk: 4 };
/**
 * A TIFF file (little-endian) of one picture. Returns Promise<Uint8Array>.
 *   width, height; photometric 'gray' | 'rgb' | 'cmyk'; bits 8 | 16; samples interleaved (Uint8Array / Uint16Array), CMYK
 *   as ink amounts (0 = no ink); alpha 'none' | 'unassociated' (ExtraSamples 2) | 'associated' (1): one more channel last;
 *   channels (optional check: base channels + alpha); compression 'deflate' (default) | 'lzw' | 'none'; predictor (default
 *   true: horizontal differencing with Deflate and LZW); icc (bytes); exif (EXIF TIFF bytes: camera fields, Exif / GPS /
 *   Interoperability directories; maker note and thumbnail left out; GPS only when the caller kept it); xmp (string);
 *   resolution { x, y, unit: 'inch' | 'cm' | 'none' } (default 72 per inch); software (string); notes (array for notes).
 * Orientation is written as 1 (top-left): Paint saves pixels upright.
 */
export async function writeTiff({ width, height, channels, photometric = 'rgb', bits = 8, samples, alpha = 'none', compression = 'deflate', predictor = true,
  icc = null, exif = null, xmp = null, resolution = null, software = null, notes = null } = {}) {
  const base = BASE[photometric], extra = alpha && alpha !== 'none' ? 1 : 0, spp = base + extra;
  if (!base || (bits !== 8 && bits !== 16)) throw friendly('This kind of TIFF picture cannot be written.', 'bad-args');
  if (channels != null && channels !== spp) throw friendly('The picture to save as TIFF does not have the right number of colour channels.', 'bad-args');
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0) || !samples || samples.length < width * height * spp) throw friendly('The picture to save as TIFF is not complete.', 'bad-args');
  const bps = bits / 8, rowBytes = width * spp * bps, rps = Math.max(1, Math.min(height, Math.floor(65536 / rowBytes))), nStrips = Math.ceil(height / rps);
  let comp = compression === 'lzw' ? 5 : compression === 'none' ? 1 : 8;
  const pred = comp !== 1 && predictor !== false;
  const strip = k => { // raw bytes of strip k, little-endian, predictor applied
    const y0 = k * rps, rows = Math.min(rps, height - y0), n = rows * width * spp, out = new Uint8Array(n * bps), s0 = y0 * width * spp;
    if (bits === 8) {
      out.set(samples.subarray(s0, s0 + n));
      if (pred) for (let r = 0; r < rows; r++) { const o = r * rowBytes; for (let i = rowBytes - 1; i >= spp; i--) out[o + i] -= out[o + i - spp]; }
    } else {
      const rowS = width * spp;
      for (let r = 0; r < rows; r++) for (let i = 0; i < rowS; i++) {
        const s = s0 + r * rowS + i, v = pred && i >= spp ? (samples[s] - samples[s - spp]) & 0xffff : samples[s], o = (r * rowS + i) * 2;
        out[o] = v & 255; out[o + 1] = v >> 8;
      }
    }
    return out;
  };
  const data = new Array(nStrips);
  if (comp === 8) {
    const probe = await deflate(new Uint8Array(1));
    if (!probe) { comp = 5; notes?.push('This browser cannot use ZIP compression, so the TIFF file uses LZW compression.'); }
  }
  for (let k = 0; k < nStrips; k += 8) {
    const batch = [];
    for (let j = k; j < Math.min(nStrips, k + 8); j++) batch.push(comp === 8 ? deflate(strip(j)) : Promise.resolve(comp === 5 ? lzwEncode(strip(j)) : strip(j)));
    (await Promise.all(batch)).forEach((d, i) => { data[k + i] = d; });
  }
  if (comp === 8 && data.some(d => !d)) for (let k = 0; k < nStrips; k++) data[k] = lzwEncode(strip(k)), comp = 5;
  // layout: header, strips, IFD0 (+ its long values: strip tables, ICC, XMP), Exif, Interoperability and GPS directories
  const offsets = [], counts = [];
  let at = 8;
  for (const d of data) { offsets.push(at); counts.push(d.length); at += d.length + (d.length & 1); }
  const res = resolution && resolution.x > 0 ? resolution : { x: 72, y: 72, unit: 'inch' };
  const unit = res.unit === 'cm' || res.unit === 3 ? 3 : res.unit === 'none' || res.unit === 1 ? 1 : 2;
  const e0 = [
    { tag: 254, type: 4, value: [0] }, { tag: 256, type: 4, value: [width] }, { tag: 257, type: 4, value: [height] },
    { tag: 258, type: 3, value: new Array(spp).fill(bits) }, { tag: 259, type: 3, value: [comp] }, { tag: 262, type: 3, value: [PHOTO[photometric]] },
    { tag: 273, type: 4, value: offsets }, { tag: 274, type: 3, value: [1] }, { tag: 277, type: 3, value: [spp] }, { tag: 278, type: 4, value: [rps] },
    { tag: 279, type: 4, value: counts }, { tag: 282, type: 5, value: rational(res.x) }, { tag: 283, type: 5, value: rational(res.y || res.x) },
    { tag: 284, type: 3, value: [1] }, { tag: 296, type: 3, value: [unit] },
  ];
  if (pred) e0.push({ tag: 317, type: 3, value: [2] });
  if (photometric === 'cmyk') e0.push({ tag: 332, type: 3, value: [1] });
  if (extra) e0.push({ tag: 338, type: 3, value: [alpha === 'associated' ? 1 : 2] });
  if (xmp) e0.push({ tag: 700, type: 1, value: new TextEncoder().encode(String(xmp)) });
  if (icc?.length) e0.push({ tag: 34675, type: 7, value: u8(icc) });
  let eE = [], eI = [], eG = [];
  if (exif) {
    const x = parseExif(exif);
    if (!x.byteOrder) notes?.push('The camera information (EXIF) could not be read and was left out of the TIFF file.');
    const skip = new Set([TAG.MakerNote, TAG.InteropIFD, TAG.GPSIFD, TAG.ExifIFD, TAG.Padding, TAG.OffsetSchema]);
    for (const e of x.ifds.ifd0) if (DESCRIPTIVE_IFD0.has(e.tag) && e.tag !== TAG.Orientation && !(software && e.tag === TAG.Software) && !e.bad) e0.push(e);
    eE = x.ifds.exif.filter(e => !skip.has(e.tag) && !e.bad).map(e => (e.tag === TAG.PixelXDimension || e.tag === TAG.PixelYDimension) ? { tag: e.tag, type: 4, value: [e.tag === TAG.PixelXDimension ? width : height] } : e);
    eI = x.ifds.interop.filter(e => !e.bad); eG = x.ifds.gps.filter(e => !e.bad);
  }
  if (software) e0.push({ tag: TAG.Software, type: 2, value: String(software) });
  const hasE = eE.length > 0 || eI.length > 0, hasI = eI.length > 0, hasG = eG.length > 0;
  if (hasE) e0.push({ tag: TAG.ExifIFD, type: 4, value: [0] });
  if (hasG) e0.push({ tag: TAG.GPSIFD, type: 4, value: [0] });
  if (hasI) eE.push({ tag: TAG.InteropIFD, type: 4, value: [0] });
  const a0 = at, aE = a0 + ifdSize(e0), aI = aE + (hasE ? ifdSize(eE) : 0), aG = aI + (hasI ? ifdSize(eI) : 0), total = aG + (hasG ? ifdSize(eG) : 0);
  if (total > 0xfffffff0) throw friendly('This picture is too big for a TIFF file (over 4 GB). Save it smaller, or as PSB.', 'too-big');
  const set = (l, tag, v) => { const e = l.find(q => q.tag === tag); if (e) e.value = [v]; };
  set(e0, TAG.ExifIFD, aE); set(e0, TAG.GPSIFD, aG); set(eE, TAG.InteropIFD, aI);
  const out = new Uint8Array(total), v = new DataView(out.buffer);
  out[0] = out[1] = 0x49; v.setUint16(2, 42, true); v.setUint32(4, a0, true);
  data.forEach((d, k) => out.set(d, offsets[k]));
  out.set(encodeIfd(e0, a0), a0);
  if (hasE) out.set(encodeIfd(eE, aE), aE);
  if (hasI) out.set(encodeIfd(eI, aI), aI);
  if (hasG) out.set(encodeIfd(eG, aG), aG);
  return out;
}

// ---------------------------------------------------------------- reading
const WINDOW = 16 * 1024 * 1024;
const safeN = x => { const n = Number(x); return Number.isSafeInteger(n) ? n : Infinity; };
/** Bytes [at, at + n) of a Blob (fewer at its end). */
async function piece(blob, at, n) { const end = Math.min(blob.size, at + n); return end > at ? new Uint8Array(await blob.slice(at, end).arrayBuffer()) : new Uint8Array(0); }
// Values read from a big Blob: the strip and tile positions always; others up to 16 MB, but not Photoshop's layers (37724),
// maker notes or DNG private data, which are not used here.
const KEEP = new Set([273, 279, 324, 325]), SKIP = new Set([37724, 0x927c, 50740]);
// One directory of a TIFF Blob without reading the file whole: the table, then (values: true) the values that lie outside
// it, put together as a small TIFF of its own (offsets moved) for readIfd. Returns readIfd's answer with `at` and `next` as
// positions in the file, or null. Values left out come back as bad entries, the way readIfd marks values it cannot reach.
async function blobIfd(blob, h, head, at, values) {
  const { le, big } = h, size = blob.size, headLen = big ? 8 : 2, entLen = big ? 20 : 12, nextLen = big ? 8 : 4, fieldLen = big ? 8 : 4, hl = big ? 16 : 8;
  if (!(Number.isSafeInteger(at) && at >= 8 && at + headLen <= size)) return null;
  let t = await piece(blob, at, headLen + 64 * entLen + nextLen);   // most directories fit in one read
  if (t.length < headLen) return null;
  const tv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const stated = big ? safeN(tv.getBigUint64(0, le)) : tv.getUint16(0, le), count = Math.min(stated, 4096, Math.floor((size - at - headLen) / entLen));
  const tableLen = headLen + count * entLen + nextLen;
  if (t.length < tableLen) t = await piece(blob, at, tableLen);
  const table = new Uint8Array(tableLen), dv = new DataView(table.buffer), complete = t.length >= tableLen && count === stated;
  table.set(t.subarray(0, tableLen));
  const next = complete ? (big ? safeN(dv.getBigUint64(tableLen - 8, le)) : dv.getUint32(tableLen - 4, le)) : 0;   // as readIfd: none after a cut table
  if (big) { dv.setBigUint64(0, BigInt(count), le); dv.setBigUint64(tableLen - 8, 0n, le); } else { dv.setUint16(0, count, le); dv.setUint32(tableLen - 4, 0, le); }
  const parts = [];
  let pos = hl + tableLen, total = 0;
  pos += pos & 1;
  for (let i = 0; i < count; i++) {
    const e = headLen + i * entLen, tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le);
    const n = (TYPE_SIZE[type] || 0) * (big ? safeN(dv.getBigUint64(e + 4, le)) : dv.getUint32(e + 4, le)), fieldAt = e + 4 + (big ? 8 : 4);
    if (!(n > fieldLen)) continue;   // inline, or a type readIfd marks as bad
    const src = big ? safeN(dv.getBigUint64(fieldAt, le)) : dv.getUint32(fieldAt, le);
    const want = values && Number.isSafeInteger(n) && src >= 8 && src + n <= size && (KEEP.has(tag) || (n <= 1 << 24 && !SKIP.has(tag))) && total + n <= 1 << 28;
    if (big) dv.setBigUint64(fieldAt, want ? BigInt(pos) : 0xffffffffffffn, le); else dv.setUint32(fieldAt, want ? pos : 0xffffffff, le);
    if (want) { parts.push([src, n, pos]); pos += n + (n & 1); total += n; }
  }
  const mini = new Uint8Array(pos);
  mini.set(head.subarray(0, hl)); mini.set(table, hl);
  parts.sort((x, y) => x[0] - y[0]);
  for (let i = 0; i < parts.length;) { // neighbouring values (less than 64 KB apart) are read together
    let j = i, lo = parts[i][0], hi = lo + parts[i][1];
    while (j + 1 < parts.length && parts[j + 1][0] - hi <= 65536 && Math.max(hi, parts[j + 1][0] + parts[j + 1][1]) - lo <= 1 << 24) { j++; hi = Math.max(hi, parts[j][0] + parts[j][1]); }
    const got = await piece(blob, lo, hi - lo);
    for (let k = i; k <= j; k++) { const [src, n, to] = parts[k]; mini.set(got.subarray(src - lo, src - lo + n), to); }
    i = j + 1;
  }
  const d = readIfd(tiffHeader(mini), mini, hl);
  if (!d) return null;
  d.at = at; d.next = next >= 8 && next < size ? next : 0;
  return d;
}
const half = h => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 0 ? s * f * 2 ** -24 : e === 31 ? (f ? NaN : s * Infinity) : s * (1 + f / 1024) * 2 ** (e - 15); };
function photoshopIcc(b) { // ICC profile (resource 1039) inside Photoshop image resources (tag 34377)
  for (let p = 0; p + 12 <= b.length;) {
    if (b[p] !== 0x38 || b[p + 1] !== 0x42 || b[p + 2] !== 0x49 || b[p + 3] !== 0x4d) return null;
    const id = (b[p + 4] << 8) | b[p + 5], q = p + 6 + ((b[p + 6] + 2) & ~1), n = ((b[q] << 24) | (b[q + 1] << 16) | (b[q + 2] << 8) | b[q + 3]) >>> 0;
    if (q + 4 + n > b.length) return null;
    if (id === 1039) return b.slice(q + 4, q + 4 + n);
    p = q + 4 + n + (n & 1);
  }
  return null;
}

/**
 * Reads one page of a TIFF file (bytes, ArrayBuffer or Blob; a Blob over `wholeBelow` bytes, default 32 MB, is read piece
 * by piece and never whole). Returns Promise<{ width, height, channels, bits, float, signed,
 *   photometric ('gray' | 'rgb' | 'cmyk' | 'palette' | 'lab' | 'separated'), labEncoding ('cielab' | 'icclab' | 'itulab'),
 *   samples (interleaved: Uint8Array for <= 8 bits (1/2/4-bit one sample per byte, unscaled), Uint16Array for 9-16 bits,
 *   Float32Array for float and 32-bit integer (0..1) samples), extraSamples [codes], alpha ('none' | 'associated' |
 *   'unassociated' | 'unspecified'), palette (Uint16Array RGB triples) | null, icc | null, exif (one EXIF block) | null,
 *   xmp | null, resolution { x, y, unit } | null, orientation (1..8), pages, page, compression, predictor, planar,
 *   warnings }>. Gray files stored white-is-zero are turned into black-is-zero (minIsWhite: true); signed integers get
 *   an offset (0 = most negative) except Lab, which stays as stored. CMYK samples are ink amounts (0 = no ink).
 * Throws friendly errors ('bad-file', 'unsupported', 'too-big').
 */
export async function readTiff(input, { page = 0, maxPixels = TIFF_LIMITS.maxPixels, maxBytes = TIFF_LIMITS.maxBytes, wholeBelow = 32 * 1024 * 1024 } = {}) {
  // a Blob of up to `wholeBelow` bytes is read in one go; a bigger one piece by piece (the directories, then the strips or
  // tiles of the page), so a huge file is never read whole and the picture size is checked before any pixel is read
  const blob = typeof Blob !== 'undefined' && input instanceof Blob ? input : null;
  let b = blob ? (blob.size > wholeBelow ? null : new Uint8Array(await blob.arrayBuffer())) : u8(input);
  const size = b ? b.length : blob.size, head = b || await piece(blob, 0, 16), h = tiffHeader(head);
  if (!h) throw friendly(NOT_TIFF, 'bad-file');
  const ifdAt = b ? async at => readIfd(h, b, at) : (at, values = true) => blobIfd(blob, h, head, at, values);
  const warnings = [], warn = m => { if (!warnings.includes(m)) warnings.push(m); };
  const dirs = [], seen = new Set();
  for (let at = h.first; at && !seen.has(at) && dirs.length < 10000;) { seen.add(at); const d = await ifdAt(at, false); if (!d) break; dirs.push(d); at = d.next; }
  if (!dirs.length) throw friendly(NOT_TIFF, 'bad-file');
  const tagOf = (d, t) => d.entries.find(e => e.tag === t && !e.bad && e.value !== undefined);
  const arr = (d, t) => { const e = tagOf(d, t); return e && typeof e.value !== 'string' ? e.value : null; };
  const one = (d, t, def) => { const a = arr(d, t); if (!a || !a.length) return def; return tagOf(d, t).type === 5 || tagOf(d, t).type === 10 ? (a[1] ? a[0] / a[1] : def) : a[0]; };
  const full = dirs.filter(d => !(one(d, 254, 0) & 1)), list = full.length ? full : dirs, pages = list.length;
  let d = list[Math.max(0, Math.min(pages - 1, page | 0))];
  const pageIndex = list.indexOf(d);
  if (!b) d = await ifdAt(d.at, true) || d;   // the walk above read no values that lie outside the directories
  const W = one(d, 256, 0), H = one(d, 257, 0), bitsArr = arr(d, 258) || [1], spp = one(d, 277, 1), comp = one(d, 259, 1), planar = one(d, 284, 1), pred = one(d, 317, 1);
  const fmt = (arr(d, 339) || [1])[0], fill = one(d, 266, 1), bits = bitsArr[0];
  let photo = one(d, 262, spp >= 3 ? 2 : 1);
  if (!(W > 0 && H > 0) || !(spp >= 1)) throw friendly(NOT_TIFF, 'bad-file');
  if (spp > 16) throw friendly(`This TIFF picture has ${spp} channels per pixel, which Paint cannot open.`, 'unsupported');
  if (bitsArr.some(x => x !== bits)) throw friendly('This TIFF picture uses a different number of bits for each colour, which Paint cannot read yet.', 'unsupported');
  const float = fmt === 3, signed = fmt === 2;
  if (float ? ![16, 32, 64].includes(bits) : !(bits >= 1 && bits <= 16 || bits === 32)) throw friendly(`This TIFF picture uses ${bits}-bit ${float ? 'floating-point ' : ''}samples, which Paint cannot read yet.`, 'unsupported');
  if (![0, 1, 2, 3, 5, 6, 8, 9, 10].includes(photo)) throw friendly('This TIFF picture uses a colour kind Paint cannot read yet. Save it as RGB, grayscale or CMYK and try again.', 'unsupported');
  const outBytes = float || bits === 32 ? 4 : bits > 8 ? 2 : 1;
  if (W * H > maxPixels || W * H * spp * outBytes > maxBytes) throw friendly(`This TIFF picture is too big to open at full quality here (${W} × ${H} pixels).`, 'too-big');
  // blocks (strips or tiles), per plane
  const tw = one(d, 322, 0), th = one(d, 323, 0), tiled = tw > 0 && th > 0;
  if (tiled && tw * th * spp * outBytes > Math.max(maxBytes, 1 << 26)) throw friendly(`This TIFF picture is too big to open at full quality here (${W} × ${H} pixels).`, 'too-big');
  const rps = Math.max(1, Math.min(H, one(d, 278, H) || H));
  const bw = tiled ? tw : W, bh = tiled ? th : rps, across = tiled ? Math.ceil(W / tw) : 1, down = Math.ceil(H / bh);
  const planes = planar === 2 ? spp : 1, sppB = planar === 2 ? 1 : spp;
  const offsets = arr(d, tiled ? 324 : 273), counts = arr(d, tiled ? 325 : 279);
  if (!offsets || !offsets.length) throw friendly(NOT_TIFF, 'bad-file');
  const ycc = photo === 6 && comp !== 7 && comp !== 6, sub = ycc ? (arr(d, 530) || [2, 2]) : [1, 1];
  if (ycc && (bits !== 8 || planar !== 1 || ![1, 2, 4].includes(sub[0]) || ![1, 2, 4].includes(sub[1]))) throw friendly('This TIFF picture stores its colours in a way Paint cannot read yet (YCbCr).', 'unsupported');
  const rowBytes = Math.ceil(bw * sppB * bits / 8);
  if ((pred === 2 && ![8, 16, 32].includes(bits)) || (pred === 3 && !float)) throw friendly('This TIFF picture uses a prediction setting Paint cannot read yet.', 'unsupported');
  let samples;
  try { samples = outBytes === 4 ? new Float32Array(W * H * spp) : outBytes === 2 ? new Uint16Array(W * H * spp) : new Uint8Array(W * H * spp); }
  catch { throw friendly(`This TIFF picture is too big to open at full quality here (${W} × ${H} pixels).`, 'too-big'); }
  const needUtif = ![1, 5, 8, 32946, 32773].includes(comp);
  if (needUtif && ![3, 4, 6, 7, 32809].includes(comp)) throw friendly(`This TIFF picture uses a kind of compression Paint cannot read yet (number ${comp}). Save it with LZW or ZIP compression, or none, and try again.`, 'unsupported');
  let U = null, ub = null, uimg = null, jpegRgb = false;
  const photo0 = photo;
  if (needUtif) {
    try { U = await loadUtif(); } catch { throw friendly('The TIFF reader could not be loaded. Please try again.', 'unsupported'); }
    if (comp === 6) { // UTIF's old-JPEG reader finds its tables anywhere in the file: it gets the whole file
      if (!b) { if (size > maxBytes) throw friendly(`This TIFF picture is too big to open at full quality here (${W} × ${H} pixels).`, 'too-big'); b = new Uint8Array(await blob.arrayBuffer()); }
      ub = b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice();   // UTIF reads some data through .buffer
    }
    uimg = { isLE: true };   // every tag, the way UTIF keeps them (its old-JPEG reader looks up several)
    for (const e of d.entries) if (!e.bad && e.value !== undefined) uimg['t' + e.tag] = typeof e.value === 'string' ? [e.value] : e.value;
    Object.assign(uimg, { t258: bitsArr, t259: [comp], t262: [photo], t277: [spp], t278: [rps], t284: [planar], t266: [fill] });
    delete uimg.t317;   // the predictor is undone here
  }
  const le = h.le;
  let short = false;
  // one job per strip or tile; up to 16 are decompressed at the same time (Deflate runs asynchronously)
  const jobs = [];
  for (let p = 0; p < planes; p++) for (let by = 0; by < down; by++) for (let bx = 0; bx < across; bx++) {
    const rows = tiled ? th : Math.min(bh, H - by * bh);
    jobs.push({ p, bx, by, rows, idx: p * across * down + by * across + bx, need: ycc ? Math.ceil(bw / sub[0]) * Math.ceil(rows / sub[1]) * (sub[0] * sub[1] + 2) : rowBytes * rows });
  }
  // the bytes of a strip or tile: a view of the file in memory, or from a Blob through a window of up to 16 MB that takes
  // in the following blocks while they lie one after another (reads are queued, so they happen in block order)
  let win = null, queue = Promise.resolve();
  const blockBytes = (idx, off, cnt) => {
    if (b) return b.subarray(off, Math.min(b.length, off + cnt));
    const job = queue.then(async () => {
      const end0 = Math.min(size, off + cnt);
      if (!win || off < win.at || end0 > win.at + win.bytes.length) {
        let end = end0;
        for (let k = idx + 1; k < offsets.length; k++) {
          const o = offsets[k], c = counts?.[k] ?? 0;
          if (!(o >= end && o - end <= 65536 && o + c - off <= WINDOW)) break;
          end = Math.min(size, o + c);
        }
        win = { at: off, bytes: await piece(blob, off, end - off) };
      }
      return win.bytes.subarray(off - win.at, end0 - win.at);
    });
    queue = job.catch(() => {});
    return job;
  };
  const decode = async ({ idx, rows, need }) => {
    const off = offsets[idx], cnt = counts?.[idx] ?? need;
    if (!(off >= 0 && off < size) || !cnt) return null;
    let data = await blockBytes(idx, off, cnt), block, got;
    if (data.length < cnt) short = true;
    if (fill === 2 && !needUtif) data = data.map(x => REV[x]);
    if (comp === 1) { // read straight from the file's bytes when nothing has to be undone in place
      got = Math.min(need, data.length);
      if (data.length >= need && pred === 1) block = data.subarray(0, need);
      else { block = new Uint8Array(need); block.set(data.subarray(0, need)); }
    }
    else if (comp === 32773) ({ out: block, n: got } = packbitsDecode(data, need));
    else if (comp === 5) ({ out: block, n: got } = lzwDecode(data, need));
    else if (comp === 8 || comp === 32946) {
      let r = null;
      try { r = await inflate(data, { partial: true, max: need * 2 + 65536 }); } catch { r = null; }
      block = new Uint8Array(need); if (r) block.set(r.subarray(0, need)); got = r ? Math.min(need, r.length) : 0;
    } else {
      block = new Uint8Array(need);
      const img = { ...uimg, t262: [photo0], width: bw, height: rows };
      try {
        // the decoders themselves: UTIF's _decompress copies a strip as it is when its length happens to equal the output's
        if (comp === 6) { U.decode._decodeOldJPEG(img, ub, off, Math.min(cnt, ub.length - off), block, 0); if (img.t262[0] !== photo0) jpegRgb = true; }
        else {
          const sb = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data : data.slice();   // the strip on its own
          if (comp === 7) { jpegBlock(U, uimg.t347, sb, 0, sb.length, block, photo0 === 6); if (photo0 === 6) jpegRgb = true; }
          else if (comp === 3) U.decode._decodeG3(sb, 0, sb.length, block, 0, bw, fill);
          else if (comp === 4) U.decode._decodeG4(sb, 0, sb.length, block, 0, bw, fill);
          else U.decode._decodeThunder(sb, 0, sb.length, block, 0);
        }
        got = need;
      } catch { got = 0; }
    }
    if (got < need) short = true;
    return block;
  };
  const running = new Map();
  for (let i = 0; i < jobs.length; i++) {
    for (let k = i; k < Math.min(jobs.length, i + 16); k++) if (!running.has(k)) running.set(k, decode(jobs[k]));
    let block = await running.get(i);
    running.delete(i);
    const { p, bx, by, rows } = jobs[i];
    if (!block) { short = true; continue; }
    if (ycc) { placeYcc(block, samples, W, H, bx * bw, by * bh, bw, rows, sub); continue; }
    if (pred === 2) undoPredictor(block, rowBytes, rows, sppB, bits, le);
    else if (pred === 3) block = undoFloatPredictor(block, rowBytes, rows, sppB, bits / 8, le);
    place(block, samples, { W, H, spp, sppB, plane: planar === 2 ? p : -1, x0: bx * bw, y0: by * bh, bw, rows, rowBytes, bits, float, signed, le });
  }
  if (short) warn('Part of this TIFF picture is damaged or missing; that part is left empty.');
  if (ycc || jpegRgb) photo = 2;
  // colour kind
  let photometric = photo === 0 || photo === 1 ? 'gray' : photo === 2 ? 'rgb' : photo === 3 ? 'palette' : photo === 5 ? 'separated' : 'lab', minIsWhite = false;
  const extraSamples = arr(d, 338) || [], baseCh = photo === 5 ? Math.max(1, spp - extraSamples.length) : photometric === 'gray' || photometric === 'palette' ? 1 : 3;
  if (photo === 5 && (one(d, 332, 1) === 1) && baseCh === 4) photometric = 'cmyk';
  const labEncoding = photo === 8 ? 'cielab' : photo === 9 ? 'icclab' : photo === 10 ? 'itulab' : undefined;
  if (signed && !labEncoding && !float) { const flip = bits <= 8 ? 1 << (bits - 1) : bits <= 16 ? 0x8000 : 0; if (flip) for (let i = 0; i < samples.length; i++) samples[i] ^= flip; }
  if (photo === 0) { // white is zero: turn into black is zero (colour channels only)
    minIsWhite = true;
    const max = float ? 1 : bits === 32 ? 1 : (2 ** bits) - 1;
    for (let i = 0; i < samples.length; i += spp) samples[i] = max - samples[i];
  }
  const alphaKind = extraSamples.length ? ['unspecified', 'associated', 'unassociated'][extraSamples[0]] || 'unspecified' : spp > baseCh ? 'unspecified' : 'none';
  let palette = null;
  if (photo === 3) {
    const map = arr(d, 320), n = 1 << Math.min(bits, 16);
    if (map && map.length >= 3 * n) { palette = new Uint16Array(n * 3); for (let i = 0; i < n; i++) { palette[i * 3] = map[i]; palette[i * 3 + 1] = map[n + i]; palette[i * 3 + 2] = map[2 * n + i]; } }
    else warn('The colour table of this TIFF picture is missing.');
  }
  // metadata
  const iccE = tagOf(d, 34675), xmpE = tagOf(d, 700), psE = tagOf(d, 34377);
  const icc = iccE?.value instanceof Uint8Array ? iccE.value.slice() : psE?.value instanceof Uint8Array ? photoshopIcc(psE.value) : null;
  const xmp = xmpE ? (typeof xmpE.value === 'string' ? xmpE.value : new TextDecoder().decode(xmpE.value instanceof Uint8Array ? xmpE.value : Uint8Array.from(xmpE.value))) : null;
  const rx = one(d, 282, 0), ry = one(d, 283, 0), ru = one(d, 296, 2);
  const resolution = rx > 0 ? { x: rx, y: ry > 0 ? ry : rx, unit: ru === 3 ? 'cm' : ru === 1 ? 'none' : 'inch' } : null;
  const orientation = Math.min(8, Math.max(1, one(d, 274, 1)));
  return { width: W, height: H, channels: spp, bits, float, signed, photometric, labEncoding, minIsWhite, samples, extraSamples, alpha: alphaKind, palette,
    icc, exif: await exifOf(h, ifdAt, d, tagOf), xmp, resolution, orientation, pages, page: pageIndex, compression: comp, predictor: pred, planar, warnings };
}
// One JPEG-compressed strip or tile (compression 7): the shared JPEGTables, then the strip without its SOI. The TIFF colour
// kind decides whether the JPEG holds YCbCr (libtiff does the same); UTIF's JPEG reader would otherwise guess YCbCr for any
// three-channel JPEG without an Adobe marker and turn RGB strips into wrong colours. (`B` is the colour-transform switch of
// pdf.js's JpegImage as minified in tiff-libraries.js: -1 guess, 0 never, 1 always.)
function jpegBlock(U, tables, data, off, len, out, ycc) {
  let buf = data.subarray(off, off + len);
  if (tables && tables.length > 4) {
    let tl = tables.length;
    if (tables[tl - 2] === 0xff && tables[tl - 1] === 0xd9) tl -= 2;
    const skip = buf[0] === 0xff && buf[1] === 0xd8 ? 2 : 0, joined = new Uint8Array(tl + buf.length - skip);
    joined.set(tables.subarray(0, tl)); joined.set(buf.subarray(skip), tl); buf = joined;
  }
  const p = new U.JpegDecoder();
  p.B = ycc ? 1 : 0;
  p.parse(buf);
  const px = p.getData(p.width, p.height);
  out.set(px.length > out.length ? px.subarray(0, out.length) : px);
}
// EXIF of a TIFF page as one block (for JPEG / PNG): the camera fields of IFD0, the Exif, Interoperability and GPS directories.
async function exifOf(h, ifdAt, d, tagOf) {
  const sub = e => e?.value?.length ? ifdAt(e.value[0]) : null;
  const ex = await sub(tagOf(d, TAG.ExifIFD)), gps = await sub(tagOf(d, TAG.GPSIFD)), io = ex ? await sub(ex.entries.find(q => q.tag === TAG.InteropIFD && !q.bad && q.value !== undefined)) : null;
  const ifd0 = d.entries.filter(e => DESCRIPTIVE_IFD0.has(e.tag) && !e.bad);
  if (!ex && !gps && !ifd0.some(e => e.tag !== TAG.Orientation && e.tag !== TAG.Software)) return null;
  const ok = l => l ? l.entries.filter(e => !e.bad && e.tag !== TAG.MakerNote && e.value !== undefined) : [];
  return buildExif({ ifd0, exif: ok(ex), gps: ok(gps), interop: ok(io) }, { littleEndian: h.le });
}
function undoPredictor(blk, rowBytes, rows, spp, bits, le) {
  if (bits === 8) { for (let r = 0; r < rows; r++) { const o = r * rowBytes; for (let i = spp; i < rowBytes; i++) blk[o + i] += blk[o + i - spp]; } return; }
  const v = new DataView(blk.buffer, blk.byteOffset, blk.byteLength), step = bits / 8, n = Math.floor(rowBytes / step);
  for (let r = 0; r < rows; r++) {
    const o = r * rowBytes;
    if (bits === 16) for (let i = spp; i < n; i++) v.setUint16(o + i * 2, v.getUint16(o + i * 2, le) + v.getUint16(o + (i - spp) * 2, le), le);
    else for (let i = spp; i < n; i++) v.setUint32(o + i * 4, (v.getUint32(o + i * 4, le) + v.getUint32(o + (i - spp) * 4, le)) >>> 0, le);
  }
}
function undoFloatPredictor(blk, rowBytes, rows, spp, bps, le) { // Adobe TN3: byte differences, then byte planes (most significant first)
  const out = new Uint8Array(blk.length), wc = Math.floor(rowBytes / bps);
  for (let r = 0; r < rows; r++) {
    const o = r * rowBytes;
    for (let i = spp; i < rowBytes; i++) blk[o + i] += blk[o + i - spp];
    for (let k = 0; k < wc; k++) for (let j = 0; j < bps; j++) out[o + k * bps + (le ? bps - 1 - j : j)] = blk[o + j * wc + k];
  }
  return out;
}
function place(blk, out, { W, H, spp, sppB, plane, x0, y0, bw, rows, rowBytes, bits, float, signed, le }) {
  const xs = Math.min(bw, W - x0), ys = Math.min(rows, H - y0);
  if (xs <= 0 || ys <= 0) return;
  const v = new DataView(blk.buffer, blk.byteOffset, blk.byteLength);
  for (let r = 0; r < ys; r++) {
    const ro = r * rowBytes, base = ((y0 + r) * W + x0) * spp;
    if (bits === 8 && plane < 0) { out.set(blk.subarray(ro, ro + xs * spp), base); continue; }
    for (let x = 0; x < xs; x++) for (let c = 0; c < sppB; c++) {
      const i = x * sppB + c, o = base + x * spp + (plane >= 0 ? plane : c);
      if (bits === 8) out[o] = blk[ro + i];
      else if (bits === 16) out[o] = float ? half(v.getUint16(ro + i * 2, le)) : v.getUint16(ro + i * 2, le);
      else if (bits === 32) out[o] = float ? v.getFloat32(ro + i * 4, le) : signed ? (v.getInt32(ro + i * 4, le) + 2147483648) / 4294967295 : v.getUint32(ro + i * 4, le) / 4294967295;
      else if (bits === 64) out[o] = v.getFloat64(ro + i * 8, le);
      else { // 1..15 bits, most significant bit first
        let val = 0, bit = i * bits;
        for (let k = 0; k < bits; k++, bit++) val = (val << 1) | ((blk[ro + (bit >> 3)] >> (7 - (bit & 7))) & 1);
        out[o] = val;
      }
    }
  }
}
function placeYcc(blk, out, W, H, x0, y0, bw, rows, [hs, vs]) { // subsampled YCbCr data units to RGB (ITU-R BT.601, full range)
  const ux = Math.ceil(bw / hs), unit = hs * vs + 2;
  for (let u = 0, uy = 0; uy * vs < rows; uy++) for (let ux0 = 0; ux0 < ux; ux0++, u++) {
    const p = u * unit, cb = blk[p + hs * vs] - 128, cr = blk[p + hs * vs + 1] - 128;
    for (let j = 0; j < vs; j++) for (let i = 0; i < hs; i++) {
      const X = x0 + ux0 * hs + i, Y = y0 + uy * vs + j;
      if (X >= W || Y >= H || ux0 * hs + i >= bw || uy * vs + j >= rows) continue;
      const y = blk[p + j * hs + i], o = (Y * W + X) * 3;
      out[o] = Math.max(0, Math.min(255, Math.round(y + 1.402 * cr)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(y - 0.344136 * cb - 0.714136 * cr)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(y + 1.772 * cb)));
    }
  }
}
