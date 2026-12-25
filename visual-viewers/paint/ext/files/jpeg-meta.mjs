// Colour profile, EXIF and XMP of JPEG and WebP files, read and written without touching the compressed picture.
//   readJpegMeta(bytes)            ICC (APP2 ICC_PROFILE chunks put back in order), EXIF (APP1), XMP (APP1, extended XMP
//                                  joined), Adobe APP14 colour transform, JFIF density, the frame header
//   writeJpegMeta(jpeg, meta)      new APP1 / APP2 segments right after SOI (and JFIF APP0); the old ones of the same kind
//                                  dropped; every other byte (tables, scans, data after EOI) copied as it is
//   readWebpMeta(bytes)            ICCP / EXIF / XMP chunks, size, alpha, animation
//   writeWebpMeta(webp, meta)      a VP8X file (extended format) from a simple VP8 / VP8L file or another VP8X file:
//                                  canvas size from the bitstream, flags for ICC / alpha / EXIF / XMP / animation, ICCP
//                                  before the picture, EXIF / XMP after it, RIFF size and padding right
// meta values: undefined keeps what the file has, null removes it, bytes (or an XMP string) replace it.
// Written from ITU T.81 (JPEG), the ICC specification annex B.4 (ICC in JPEG), CIPA DC-008 (EXIF), the XMP specification
// part 3 and the WebP container specification (RFC 9649). Pure module: no DOM; works in workers and in Node.
// Not reused: rebuild/pdf/pdf-image.mjs parseJpeg (the frame header only, throws on other JPEG kinds) and the WebP size
// probes of raster-webp.js / rebuild/common/bytes.mjs (they read only the first chunk).
import { editExif, unwrapExif } from './exif.mjs?v=4623bfad';

const u8 = x => x instanceof Uint8Array ? x : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
const ascii = (b, o, n) => { let s = ''; for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; };
const starts = (b, o, s) => { if (o + s.length > b.length) return false; for (let i = 0; i < s.length; i++) if (b[o + i] !== s.charCodeAt(i)) return false; return true; };
const cat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const latin = s => Uint8Array.from(s, c => c.charCodeAt(0));
const utf8 = b => new TextDecoder().decode(b);
const ICC_ID = 'ICC_PROFILE\0', EXIF_ID = 'Exif\0\0', XMP_ID = 'http://ns.adobe.com/xap/1.0/\0', XMP_EXT_ID = 'http://ns.adobe.com/xmp/extension/\0';
/** Largest pieces that fit one JPEG segment: ICC data per APP2, EXIF TIFF bytes, XMP packet bytes. */
export const JPEG_LIMITS = { iccChunk: 65535 - 2 - 14, exif: 65535 - 2 - 6, xmp: 65535 - 2 - XMP_ID.length };

// ---- JPEG ----
/** The marker segments of a JPEG before its first scan: { segments: [{ marker, at, end, data (payload view) }], sos (offset
 *  of the first SOS marker, or the file length), ok }. Fill bytes and standalone markers are stepped over. */
export function jpegSegments(bytes) {
  const b = u8(bytes), segments = [];
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return { segments, sos: b.length, ok: false };
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) { p++; continue; }               // garbage between segments (lenient, as libjpeg is)
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0) { p += 2; continue; }
    if (m === 0xda || m === 0xd9) return { segments, sos: p, ok: true };
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2 || p + 2 + len > b.length) return { segments, sos: p, ok: false };
    segments.push({ marker: m, at: p, end: p + 2 + len, data: b.subarray(p + 4, p + 2 + len) });
    p += 2 + len;
  }
  return { segments, sos: Math.min(p, b.length), ok: false };
}
const kind = s => {
  const d = s.data;
  if (s.marker === 0xe1 && starts(d, 0, EXIF_ID)) return 'exif';
  if (s.marker === 0xe1 && (d[0] === 0x45 && d[1] === 0x78 && d[2] === 0x69 && d[3] === 0x66 && d[4] === 0)) return 'exif';   // "Exif\0" + other padding byte
  if (s.marker === 0xe1 && starts(d, 0, XMP_ID)) return 'xmp';
  if (s.marker === 0xe1 && starts(d, 0, XMP_EXT_ID)) return 'xmpext';
  if (s.marker === 0xe2 && starts(d, 0, ICC_ID)) return 'icc';
  if (s.marker === 0xe0 && starts(d, 0, 'JFIF\0')) return 'jfif';
  if (s.marker === 0xee && starts(d, 0, 'Adobe')) return 'adobe';
  return '';
};
const PROCESS = { 0xc0: 'baseline', 0xc1: 'extended', 0xc2: 'progressive', 0xc3: 'lossless', 0xc5: 'differential', 0xc6: 'differential progressive', 0xc7: 'differential lossless', 0xc9: 'arithmetic', 0xca: 'arithmetic progressive', 0xcb: 'arithmetic lossless', 0xcd: 'arithmetic differential', 0xce: 'arithmetic differential progressive', 0xcf: 'arithmetic differential lossless' };

/**
 * Metadata of JPEG bytes. Never throws. Returns { icc (Uint8Array) | null, exif (TIFF bytes) | null, xmp (string) | null,
 *   xmpExtended (string) | null, adobe: { version, transform } | null, jfif: { version } | null, density: { x, y, unit:
 *   'inch' | 'cm' | 'none' } | null, frame: { width, height, components, precision, progressive, process, sampling: [[h, v]] }
 *   | null, comments: [string], warnings: [plain sentences], ok }
 */
export function readJpegMeta(bytes) {
  const b = u8(bytes), out = { icc: null, exif: null, xmp: null, xmpExtended: null, adobe: null, jfif: null, density: null, frame: null, comments: [], warnings: [], ok: false };
  const { segments, ok } = jpegSegments(b);
  out.ok = ok && segments.length > 0;
  if (!b.length || b[0] !== 0xff || b[1] !== 0xd8) { out.warnings.push('This file is not a JPEG picture.'); return out; }
  const icc = [], ext = new Map();
  for (const s of segments) {
    const d = s.data, k = kind(s);
    try {
      if (k === 'icc' && d.length >= 14) icc.push({ seq: d[12], count: d[13], data: d.subarray(14) });
      else if (k === 'exif' && !out.exif) out.exif = d.slice(6);
      else if (k === 'xmp' && out.xmp == null) out.xmp = utf8(d.subarray(XMP_ID.length));
      else if (k === 'xmpext' && d.length >= XMP_EXT_ID.length + 40) {
        const o = XMP_EXT_ID.length, guid = ascii(d, o, 32), v = new DataView(d.buffer, d.byteOffset, d.byteLength), full = v.getUint32(o + 32), at = v.getUint32(o + 36);
        if (full <= 64 << 20) { const e = ext.get(guid) || { full, parts: [] }; e.parts.push({ at, data: d.subarray(o + 40) }); ext.set(guid, e); }
      }
      else if (k === 'jfif' && d.length >= 12) {
        out.jfif = { version: d[5] + d[6] / 100 };
        const unit = d[7], x = (d[8] << 8) | d[9], y = (d[10] << 8) | d[11];
        if (x && y) out.density = { x, y, unit: unit === 1 ? 'inch' : unit === 2 ? 'cm' : 'none' };
      }
      else if (k === 'adobe' && d.length >= 12) out.adobe = { version: (d[5] << 8) | d[6], transform: d[11] };
      else if (s.marker === 0xfe) out.comments.push(utf8(d));
      else if (PROCESS[s.marker] && !out.frame && d.length >= 6) {
        const n = d[5], sampling = [];
        for (let i = 0; i < n && 6 + i * 3 + 1 < d.length; i++) sampling.push([d[7 + i * 3] >> 4, d[7 + i * 3] & 15]);
        out.frame = { width: (d[3] << 8) | d[4], height: (d[1] << 8) | d[2], components: n, precision: d[0], progressive: /progressive/.test(PROCESS[s.marker]), process: PROCESS[s.marker], sampling };
        if (!out.frame.height) out.warnings.push('This JPEG gives its height only after the picture data; some programs cannot open it.');
      }
    } catch { out.warnings.push('Some extra information in this JPEG file is damaged and was left out.'); }
  }
  if (icc.length) { // chunks in sequence order; a missing or doubled chunk makes the profile unusable
    icc.sort((a, c) => a.seq - c.seq);
    const count = icc[0].count, seqs = icc.map(c => c.seq);
    const complete = icc.length === count && seqs.every((q, i) => q === i + 1);
    const joined = cat(icc.map(c => c.data)), declared = joined.length >= 4 ? ((joined[0] << 24) | (joined[1] << 16) | (joined[2] << 8) | joined[3]) >>> 0 : 0;
    if (complete && declared >= 128 && declared <= joined.length) out.icc = joined.slice(0, declared);
    else out.warnings.push('The colour profile in this JPEG file is incomplete, so it was left out.');
  }
  if (ext.size) { // extended XMP: the part named in the main packet (xmpNote:HasExtendedXMP), else the only one
    const named = out.xmp && /HasExtendedXMP\s*=\s*["']([0-9A-Fa-f]{32})["']|HasExtendedXMP>\s*([0-9A-Fa-f]{32})/.exec(out.xmp);
    const e = ext.get(named ? named[1] || named[2] : [...ext.keys()][0]);
    if (e) { const all = new Uint8Array(e.full); for (const p of e.parts) if (p.at + p.data.length <= e.full) all.set(p.data, p.at); out.xmpExtended = utf8(all); }
  }
  return out;
}

const segment = (marker, payload) => { const o = new Uint8Array(4 + payload.length); o[0] = 0xff; o[1] = marker; o[2] = (payload.length + 2) >> 8; o[3] = (payload.length + 2) & 255; o.set(payload, 4); return o; };
/** The APP2 segments of an ICC profile (at most 65519 profile bytes each, with the sequence number and count). */
export function iccSegments(icc) {
  const p = u8(icc), n = Math.max(1, Math.ceil(p.length / JPEG_LIMITS.iccChunk)), out = [];
  if (n > 255) return null;
  for (let i = 0; i < n; i++) out.push(segment(0xe2, cat([latin(ICC_ID), Uint8Array.of(i + 1, n), p.subarray(i * JPEG_LIMITS.iccChunk, (i + 1) * JPEG_LIMITS.iccChunk)])));
  return out;
}

/**
 * JPEG bytes with new metadata; the compressed picture is copied byte for byte.
 *   meta.icc   ICC profile bytes      meta.exif  EXIF TIFF bytes ("Exif\0\0" optional)      meta.xmp  XMP packet (string)
 *   (undefined keeps the file's own, null removes it)
 * New segments go right after SOI (after a JFIF APP0 when there is one): APP1 EXIF, APP1 XMP, APP2 ICC.
 * EXIF over one segment loses its thumbnail first; still too big, or XMP too big, it is left out with a note in `notes`.
 * Throws a friendly error (code 'bad-file') only for bytes that are not a JPEG.
 */
export function writeJpegMeta(jpeg, meta = {}, { notes = null } = {}) {
  const b = u8(jpeg), { segments, sos } = jpegSegments(b);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw Object.assign(new Error('This file is not a JPEG picture.'), { friendly: true, hmpFriendly: true, code: 'bad-file' });
  const replace = { exif: meta.exif !== undefined, xmp: meta.xmp !== undefined, xmpext: meta.xmp !== undefined, icc: meta.icc !== undefined };
  const kept = segments.filter(s => !replace[kind(s)]);
  const jfif = kept.findIndex(s => kind(s) === 'jfif'), first = jfif >= 0 ? [kept.splice(jfif, 1)[0]] : [];
  const fresh = [];
  if (meta.exif) {
    let t = unwrapExif(meta.exif);
    if (t.length > JPEG_LIMITS.exif) t = editExif(t, { dropGps: false, dropThumbnail: true }) || t;
    if (t.length > JPEG_LIMITS.exif) notes?.push('The camera information (EXIF) was too big for a JPEG file and was left out.');
    else fresh.push(segment(0xe1, cat([latin(EXIF_ID), t])));
  }
  if (meta.xmp) {
    const x = new TextEncoder().encode(String(meta.xmp));
    if (x.length > JPEG_LIMITS.xmp) notes?.push('The XMP information was too big for a JPEG file and was left out.');
    else fresh.push(segment(0xe1, cat([latin(XMP_ID), x])));
  }
  if (meta.icc) {
    const s = iccSegments(meta.icc);
    if (s) fresh.push(...s); else notes?.push('The colour profile was too big for a JPEG file and was left out.');
  }
  const raw = s => b.subarray(s.at, s.end);
  return cat([b.subarray(0, 2), ...first.map(raw), ...fresh, ...kept.map(raw), b.subarray(sos)]);
}

// ---- WebP ----
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const le24 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
/** The chunks of a WebP file: { chunks: [{ id, at, data (view) }], ok } (ok: RIFF / WEBP header present, no chunk cut). */
export function webpChunks(bytes) {
  const b = u8(bytes), chunks = [];
  if (b.length < 12 || !starts(b, 0, 'RIFF') || !starts(b, 8, 'WEBP')) return { chunks, ok: false };
  const end = Math.min(b.length, 8 + le32(b, 4));
  let p = 12, ok = true;
  while (p + 8 <= end) {
    const id = ascii(b, p, 4), n = le32(b, p + 4);
    if (p + 8 + n > end) { ok = false; break; }
    chunks.push({ id, at: p, data: b.subarray(p + 8, p + 8 + n) });
    p += 8 + n + (n & 1);
  }
  return { chunks, ok };
}
function bitstream(c) { // size and alpha hint of a VP8 / VP8L chunk
  const d = c.data;
  if (c.id === 'VP8 ' && d.length >= 10 && !(d[0] & 1) && d[3] === 0x9d && d[4] === 0x01 && d[5] === 0x2a) return { width: ((d[6] | (d[7] << 8)) & 0x3fff), height: ((d[8] | (d[9] << 8)) & 0x3fff), alpha: false, lossless: false };
  if (c.id === 'VP8L' && d.length >= 5 && d[0] === 0x2f) { const v = le32(d, 1); return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1, alpha: !!((v >>> 28) & 1), lossless: true }; }
  return null;
}

/** Metadata of WebP bytes. Never throws. Returns { icc | null, exif (TIFF bytes) | null, xmp (string) | null, width, height,
 *  alpha, animated, lossless, extended (has VP8X), warnings, ok }. */
export function readWebpMeta(bytes) {
  const { chunks, ok } = webpChunks(bytes), out = { icc: null, exif: null, xmp: null, width: 0, height: 0, alpha: false, animated: false, lossless: false, extended: false, warnings: [], ok };
  if (!chunks.length) { out.warnings.push('This file is not a WebP picture.'); out.ok = false; return out; }
  if (!ok) out.warnings.push('This WebP file is cut short.');
  for (const c of chunks) {
    if (c.id === 'VP8X' && c.data.length >= 10) { const f = c.data[0]; out.extended = true; out.animated = !!(f & 2); out.alpha = !!(f & 16); out.width = 1 + le24(c.data, 4); out.height = 1 + le24(c.data, 7); }
    else if (c.id === 'ICCP' && !out.icc) out.icc = c.data.slice();
    else if (c.id === 'EXIF' && !out.exif) out.exif = unwrapExif(c.data).slice();
    else if (c.id === 'XMP ' && out.xmp == null) out.xmp = utf8(c.data);
    else if (c.id === 'ALPH') out.alpha = true;
    else if (c.id === 'ANIM' || c.id === 'ANMF') out.animated = true;
    else if (c.id === 'VP8 ' || c.id === 'VP8L') {
      const s = bitstream(c);
      if (s) { out.lossless = s.lossless; if (!out.extended) { out.width = s.width; out.height = s.height; } if (s.alpha) out.alpha = true; }
    }
  }
  return out;
}

const riffChunk = (id, data) => { const o = new Uint8Array(8 + data.length + (data.length & 1)); o.set(latin(id)); new DataView(o.buffer).setUint32(4, data.length, true); o.set(data, 8); return o; };
/**
 * WebP bytes with new metadata (same rules as writeJpegMeta: undefined keeps, null removes, a value replaces). The picture
 * chunks (VP8 / VP8L / ALPH, or ANIM / ANMF frames) are copied as they are. A file with no metadata, alpha chunk or
 * animation left is written in the simple format. Throws a friendly Error only for bytes that are not a WebP picture.
 */
export function writeWebpMeta(webp, meta = {}, { notes = null } = {}) {
  const { chunks, ok } = webpChunks(webp);
  const image = chunks.filter(c => c.id === 'VP8 ' || c.id === 'VP8L');
  if (!chunks.length || (!image.length && !chunks.some(c => c.id === 'ANMF'))) throw Object.assign(new Error('This file is not a WebP picture.'), { friendly: true, hmpFriendly: true, code: 'bad-file' });
  if (!ok) notes?.push('This WebP file was cut short; only its complete parts were kept.');
  const own = id => chunks.find(c => c.id === id)?.data || null;
  const pick = (v, id) => v === undefined ? own(id) : v ? u8(v) : null;
  const icc = pick(meta.icc, 'ICCP'), exifIn = meta.exif === undefined ? own('EXIF') : meta.exif ? unwrapExif(meta.exif) : null;
  const xmp = meta.xmp === undefined ? own('XMP ') : meta.xmp ? new TextEncoder().encode(String(meta.xmp)) : null;
  const vp8x = chunks.find(c => c.id === 'VP8X' && c.data.length >= 10), animated = chunks.some(c => c.id === 'ANIM' || c.id === 'ANMF') || !!(vp8x && vp8x.data[0] & 2);
  const alph = chunks.some(c => c.id === 'ALPH'), bs = image.length ? bitstream(image[0]) : null;
  const alpha = alph || !!bs?.alpha || !!(vp8x && vp8x.data[0] & 16);
  const META = new Set(['VP8X', 'ICCP', 'EXIF', 'XMP ']);
  const body = chunks.filter(c => !META.has(c.id)), unknown = body.some(c => !['VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF'].includes(c.id));
  const raw = c => riffChunk(c.id, c.data);
  let parts;
  if (!icc && !exifIn && !xmp && !animated && !alph && !unknown && image.length === 1) parts = [raw(image[0])];
  else {
    const w = vp8x ? 1 + le24(vp8x.data, 4) : bs?.width || 0, h = vp8x ? 1 + le24(vp8x.data, 7) : bs?.height || 0;
    if (!(w > 0 && h > 0)) throw Object.assign(new Error('The size of this WebP picture could not be read.'), { friendly: true, hmpFriendly: true, code: 'bad-file' });
    const x = new Uint8Array(10);
    x[0] = (icc ? 0x20 : 0) | (alpha ? 0x10 : 0) | (exifIn ? 0x08 : 0) | (xmp ? 0x04 : 0) | (animated ? 0x02 : 0);
    x[4] = (w - 1) & 255; x[5] = ((w - 1) >> 8) & 255; x[6] = ((w - 1) >> 16) & 255; x[7] = (h - 1) & 255; x[8] = ((h - 1) >> 8) & 255; x[9] = ((h - 1) >> 16) & 255;
    parts = [riffChunk('VP8X', x)];
    if (icc) parts.push(riffChunk('ICCP', icc));
    parts.push(...body.map(raw));
    if (exifIn) parts.push(riffChunk('EXIF', exifIn));
    if (xmp) parts.push(riffChunk('XMP ', xmp));
  }
  const size = 4 + parts.reduce((s, p) => s + p.length, 0), head = new Uint8Array(12);
  head.set(latin('RIFF')); new DataView(head.buffer).setUint32(4, size, true); head.set(latin('WEBP'), 8);
  return cat([head, ...parts]);
}
