// EXIF metadata: the TIFF-structured block cameras put in JPEG (APP1 "Exif\0\0"), PNG (eXIf), WebP (EXIF) and TIFF files.
//   parseExif(bytes)        what a person may want to know (camera, date, orientation, location ...) and every entry; never
//                           throws on a damaged block (returns what could be read, damaged: true)
//   editExif(bytes, opts)   the same block with the location removed, the orientation set and/or the thumbnail dropped. Done
//                           IN PLACE: no value moves, because maker notes (camera-private data) point at absolute positions.
//   buildExif(ifds)         a new block from entries (TIFF files carry EXIF as separate directories; JPEG / PNG need one block)
//   dropXmpGps(xmp)         the location written a second time in an XMP packet (exif:GPS..., drone-dji:Gps...) removed
// Also the low-level TIFF directory reader / writer the TIFF codec shares (tiffHeader, readIfd, encodeIfd, ifdSize).
// The EXIF layout follows CIPA DC-008 (Exif 2.32) and TIFF 6.0 (BigTIFF directories are read too). Pure module: no DOM;
// works in workers and in Node.

/** Bytes per value of each TIFF field type (index = type): BYTE ASCII SHORT LONG RATIONAL SBYTE UNDEFINED SSHORT SLONG
 *  SRATIONAL FLOAT DOUBLE IFD, 16 LONG8, 17 SLONG8, 18 IFD8 (BigTIFF). */
export const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8];
/** Tag numbers used here and by the file formats. */
export const TAG = {
  ImageDescription: 0x010e, Make: 0x010f, Model: 0x0110, Orientation: 0x0112, XResolution: 0x011a, YResolution: 0x011b,
  ResolutionUnit: 0x0128, Software: 0x0131, DateTime: 0x0132, Artist: 0x013b, StripOffsets: 0x0111, StripByteCounts: 0x0117,
  ThumbnailOffset: 0x0201, ThumbnailLength: 0x0202, Copyright: 0x8298, ExposureTime: 0x829a, FNumber: 0x829d,
  ExifIFD: 0x8769, GPSIFD: 0x8825, ISO: 0x8827, DateTimeOriginal: 0x9003, DateTimeDigitized: 0x9004, FocalLength: 0x920a,
  MakerNote: 0x927c, UserComment: 0x9286, ColorSpace: 0xa001, PixelXDimension: 0xa002, PixelYDimension: 0xa003,
  InteropIFD: 0xa005, LensModel: 0xa434, Padding: 0xea1c, OffsetSchema: 0xea1d,
};
// IFD0 tags that describe the picture itself (not its pixel layout): the ones a TIFF file and an EXIF block share.
export const DESCRIPTIVE_IFD0 = new Set([0x010d, 0x010e, 0x010f, 0x0110, 0x0112, 0x0131, 0x0132, 0x013b, 0x013c, 0x8298, 0x4746, 0x4749, 0x9c9b, 0x9c9c, 0x9c9d, 0x9c9e, 0x9c9f]);

const EXIF_HEADER = Uint8Array.of(0x45, 0x78, 0x69, 0x66, 0, 0);   // "Exif\0\0"
const u8 = x => x instanceof Uint8Array ? x : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
const hasHeader = b => b.length >= 6 && b[0] === 0x45 && b[1] === 0x78 && b[2] === 0x69 && b[3] === 0x66 && b[4] === 0 && b[5] === 0;
/** The TIFF bytes of an EXIF block, without the "Exif\0\0" that JPEG (and some PNG / WebP writers) put before them. */
export const unwrapExif = x => { const b = u8(x); return hasHeader(b) ? b.subarray(6) : b; };
/** "Exif\0\0" + TIFF bytes (the JPEG APP1 payload). */
export function wrapExif(x) { const t = unwrapExif(x), o = new Uint8Array(6 + t.length); o.set(EXIF_HEADER); o.set(t, 6); return o; }

const safe = big => { const n = Number(big); return Number.isSafeInteger(n) ? n : Infinity; };
/** The TIFF header of `b`: { le, big, first (offset of the first directory), v (DataView) } or null. */
export function tiffHeader(b) {
  b = u8(b);
  if (b.length < 8) return null;
  const le = b[0] === 0x49 && b[1] === 0x49;
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), magic = v.getUint16(2, le);
  if (magic === 42) return { le, big: false, first: v.getUint32(4, le), v };
  if (magic === 43 && b.length >= 16 && v.getUint16(4, le) === 8) return { le, big: true, first: safe(v.getBigUint64(8, le)), v };
  return null;
}

const latin1 = b => { let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, i + 4096)); return s; };
let utf8 = null;
function text(b) { // EXIF ASCII: the first NUL-terminated string; UTF-8 when it is valid UTF-8 (many cameras write it), else Latin-1
  let n = b.indexOf(0); if (n < 0) n = b.length;
  const s = b.subarray(0, n);
  try { utf8 ||= new TextDecoder('utf-8', { fatal: true }); return utf8.decode(s).replace(/\s+$/, ''); } catch { return latin1(s).replace(/\s+$/, ''); }
}
function decodeValue(h, b, type, count, at) {
  const { v, le } = h, out = [];
  switch (type) {
    case 1: case 7: return b.subarray(at, at + count);
    case 2: return text(b.subarray(at, at + count));
    case 6: for (let i = 0; i < count; i++) out.push(v.getInt8(at + i)); return out;
    case 3: for (let i = 0; i < count; i++) out.push(v.getUint16(at + i * 2, le)); return out;
    case 8: for (let i = 0; i < count; i++) out.push(v.getInt16(at + i * 2, le)); return out;
    case 4: case 13: for (let i = 0; i < count; i++) out.push(v.getUint32(at + i * 4, le)); return out;
    case 9: for (let i = 0; i < count; i++) out.push(v.getInt32(at + i * 4, le)); return out;
    case 5: for (let i = 0; i < count * 2; i++) out.push(v.getUint32(at + i * 4, le)); return out;    // [num, den, num, den, ...]
    case 10: for (let i = 0; i < count * 2; i++) out.push(v.getInt32(at + i * 4, le)); return out;
    case 11: for (let i = 0; i < count; i++) out.push(v.getFloat32(at + i * 4, le)); return out;
    case 12: for (let i = 0; i < count; i++) out.push(v.getFloat64(at + i * 8, le)); return out;
    case 16: case 18: for (let i = 0; i < count; i++) out.push(safe(v.getBigUint64(at + i * 8, le))); return out;
    case 17: for (let i = 0; i < count; i++) out.push(Number(v.getBigInt64(at + i * 8, le))); return out;
  }
  return undefined;
}

/**
 * One directory at offset `at` of TIFF bytes `b` (h = tiffHeader(b)). Never throws: entries whose value lies outside the
 * bytes get bad: true, and a directory cut short is read as far as it goes (damaged: true).
 * Returns null when `at` is not inside the bytes, else { at, count, entries, nextAt, next, end, damaged } where each entry is
 * { tag, type, count, at (entry position), valueAt (absolute), size (bytes), inline, value, bytes (ASCII: the raw bytes) }.
 * value: numbers array (RATIONAL as flat [num, den, ...] pairs), string (ASCII) or a Uint8Array view (BYTE / UNDEFINED).
 * maxValues: entries with more values than this are not decoded (value undefined; tiles of huge TIFFs are read on demand).
 */
export function readIfd(h, b, at, { maxEntries = 4096, values = true, maxValues = 1 << 22 } = {}) {
  b = u8(b);
  const { le, big, v } = h, n = b.length, headLen = big ? 8 : 2, entLen = big ? 20 : 12, nextLen = big ? 8 : 4, fieldLen = big ? 8 : 4;
  if (!(Number.isSafeInteger(at) && at >= 8 && at + headLen <= n)) return null;
  let count = big ? safe(v.getBigUint64(at, le)) : v.getUint16(at, le), damaged = false, clipped = false;
  const room = Math.floor((n - at - headLen) / entLen);
  if (count > room || count > maxEntries) { count = Math.min(room, maxEntries); damaged = clipped = true; }
  const entries = [];
  for (let i = 0; i < count; i++) {
    const e = at + headLen + i * entLen, tag = v.getUint16(e, le), type = v.getUint16(e + 2, le);
    const cnt = big ? safe(v.getBigUint64(e + 4, le)) : v.getUint32(e + 4, le), unit = TYPE_SIZE[type] || 0, size = unit * cnt;
    const fieldAt = e + 4 + (big ? 8 : 4), inline = size <= fieldLen;
    const valueAt = inline ? fieldAt : big ? safe(v.getBigUint64(fieldAt, le)) : v.getUint32(fieldAt, le);
    const ent = { tag, type, count: cnt, at: e, valueAt, size, inline };
    if (!unit || !Number.isSafeInteger(size) || !Number.isSafeInteger(valueAt) || valueAt + size > n || (!inline && valueAt < 8)) { ent.bad = true; damaged = true; }
    else if (values && cnt <= maxValues) { ent.value = decodeValue(h, b, type, cnt, valueAt); if (type === 2) ent.bytes = b.subarray(valueAt, valueAt + cnt); }
    entries.push(ent);
  }
  const nextAt = at + headLen + count * entLen;
  let next = 0;
  if (!clipped && nextAt + nextLen <= n) next = big ? safe(v.getBigUint64(nextAt, le)) : v.getUint32(nextAt, le);
  else damaged = true;
  if (!Number.isSafeInteger(next) || next >= n) next = 0;
  return { at, count, entries, nextAt, next, end: nextAt + nextLen, damaged };
}
const find = (ifd, tag) => ifd?.entries.find(e => e.tag === tag && !e.bad) || null;
const num = (ifd, tag) => { const e = find(ifd, tag); if (!e || e.value == null || typeof e.value === 'string') return null; return e.type === 5 || e.type === 10 ? (e.value[1] ? e.value[0] / e.value[1] : null) : e.value[0] ?? null; };
const str = (ifd, tag) => { const e = find(ifd, tag); return e && typeof e.value === 'string' && e.value ? e.value : null; };
const ptr = (ifd, tag) => { const e = find(ifd, tag); return e && (e.type === 4 || e.type === 13 || e.type === 16 || e.type === 18) && e.value?.length ? e.value[0] : 0; };

// The directories of an EXIF block: IFD0, the Exif, GPS and Interoperability directories and IFD1 (the thumbnail).
function structure(h, b) {
  const seen = new Set(), s = { damaged: false };
  const at = (o) => { if (!o || seen.has(o)) return null; seen.add(o); const r = readIfd(h, b, o); if (!r || r.damaged) s.damaged = true; return r; };
  s.ifd0 = at(h.first);
  s.exif = at(ptr(s.ifd0, TAG.ExifIFD));
  s.gps = at(ptr(s.ifd0, TAG.GPSIFD) || ptr(s.exif, TAG.GPSIFD));
  s.interop = at(ptr(s.exif, TAG.InteropIFD));
  s.ifd1 = s.ifd0 && s.ifd0.next ? at(s.ifd0.next) : null;
  return s;
}
const clean = e => { const o = { tag: e.tag, type: e.type, count: e.count, value: e.value, valueAt: e.valueAt }; if (e.bytes) o.bytes = e.bytes; if (e.bad) o.bad = true; return o; };

/**
 * Reads an EXIF block (TIFF bytes, with or without "Exif\0\0"). Never throws.
 * Returns { byteOrder ('II' | 'MM' | null), orientation (1..8; 1 when not set), hasGps, gps: { lat, lon, alt } | null,
 *   make, model, software, dateTime, dateTimeOriginal, artist, copyright, description, lens, exposureTime (s), fNumber,
 *   iso, focalLength (mm), width, height (PixelX/YDimension), colorSpace (1 = sRGB, 65535 = uncalibrated),
 *   resolution: { x, y, unit: 'inch' | 'cm' | 'none' } | null, thumbnail: { offset, length, bytes } | null, hasMakerNote,
 *   ifds: { ifd0, exif, gps, interop, ifd1 } (entry lists, see readIfd), damaged }  (fields not in the block are null)
 */
export function parseExif(input) {
  const out = { byteOrder: null, orientation: 1, hasGps: false, gps: null, make: null, model: null, software: null, dateTime: null, dateTimeOriginal: null,
    artist: null, copyright: null, description: null, lens: null, exposureTime: null, fNumber: null, iso: null, focalLength: null, width: null, height: null,
    colorSpace: null, resolution: null, thumbnail: null, hasMakerNote: false, ifds: { ifd0: [], exif: [], gps: [], interop: [], ifd1: [] }, damaged: false };
  try {
    const b = unwrapExif(input), h = tiffHeader(b);
    if (!h || h.big) { out.damaged = true; return out; }
    out.byteOrder = h.le ? 'II' : 'MM';
    const s = structure(h, b), { ifd0, exif, gps, interop, ifd1 } = s;
    out.damaged = s.damaged || !ifd0;
    for (const k of ['ifd0', 'exif', 'gps', 'interop', 'ifd1']) out.ifds[k] = s[k] ? s[k].entries.map(clean) : [];
    const o = num(ifd0, TAG.Orientation); if (o >= 1 && o <= 8) out.orientation = o;
    out.make = str(ifd0, TAG.Make); out.model = str(ifd0, TAG.Model); out.software = str(ifd0, TAG.Software); out.dateTime = str(ifd0, TAG.DateTime);
    out.artist = str(ifd0, TAG.Artist); out.copyright = str(ifd0, TAG.Copyright); out.description = str(ifd0, TAG.ImageDescription);
    out.dateTimeOriginal = str(exif, TAG.DateTimeOriginal); out.lens = str(exif, TAG.LensModel);
    out.exposureTime = num(exif, TAG.ExposureTime); out.fNumber = num(exif, TAG.FNumber); out.iso = num(exif, TAG.ISO); out.focalLength = num(exif, TAG.FocalLength);
    out.width = num(exif, TAG.PixelXDimension); out.height = num(exif, TAG.PixelYDimension); out.colorSpace = num(exif, TAG.ColorSpace);
    out.hasMakerNote = !!find(exif, TAG.MakerNote);
    const rx = num(ifd0, TAG.XResolution), ry = num(ifd0, TAG.YResolution), ru = num(ifd0, TAG.ResolutionUnit) ?? 2;
    if (rx > 0) out.resolution = { x: rx, y: ry > 0 ? ry : rx, unit: ru === 3 ? 'cm' : ru === 1 ? 'none' : 'inch' };
    out.hasGps = !!(find(ifd0, TAG.GPSIFD) || find(exif, TAG.GPSIFD) || find(ifd1, TAG.GPSIFD));
    if (gps) {
      const deg = (tag, refTag, neg) => {
        const e = find(gps, tag), r = str(gps, refTag);
        if (!e || e.type !== 5 || !e.value || e.value.length < 2) return null;
        const p = e.value, part = i => (p[i * 2 + 1] ? p[i * 2] / p[i * 2 + 1] : 0);
        const d = part(0) + (p.length >= 4 ? part(1) / 60 : 0) + (p.length >= 6 ? part(2) / 3600 : 0);
        return Number.isFinite(d) ? (r && r.toUpperCase().startsWith(neg) ? -d : d) : null;
      };
      const lat = deg(2, 1, 'S'), lon = deg(4, 3, 'W'), altE = find(gps, 6), altRef = find(gps, 5);
      if (lat != null && lon != null) {
        out.gps = { lat, lon, alt: null };
        if (altE && altE.type === 5 && altE.value?.[1]) out.gps.alt = altE.value[0] / altE.value[1] * (altRef?.value?.[0] === 1 ? -1 : 1);
      }
    }
    if (ifd1) {
      const off = num(ifd1, TAG.ThumbnailOffset), len = num(ifd1, TAG.ThumbnailLength);
      if (off > 0 && len > 0 && off + len <= b.length) out.thumbnail = { offset: off, length: len, bytes: b.subarray(off, off + len) };
    }
  } catch { out.damaged = true; }
  return out;
}

// ---- editing in place ----
const put16 = (h, at, x) => h.v.setUint16(at, x, h.le), put32 = (h, at, x) => h.v.setUint32(at, x, h.le);
function ranges(d) { // the bytes a directory occupies: its table and its out-of-line values
  if (!d) return [];
  const r = [[d.at, d.end]];
  for (const e of d.entries) if (!e.inline && !e.bad && e.size) r.push([e.valueAt, e.valueAt + e.size]);
  return r;
}
// Zero `ranges` of b, except bytes inside `keep` (the tables of the directories that stay, so the block stays readable).
function zero(b, list, keep) {
  for (const [s0, e0] of list) {
    const s = Math.max(0, s0), e = Math.min(b.length, e0);
    for (let i = s; i < e; i++) if (!keep.some(([a, z]) => i >= a && i < z)) b[i] = 0;
  }
}
// Removes the entries of directory d for which drop(entry) is true, in place: the following 12-byte entries move up, the
// count goes down, the next-directory offset moves up and the freed bytes at the end become zeros. Values do not move.
function removeEntries(h, b, d, drop) {
  const keep = d.entries.filter(e => !drop(e));
  if (keep.length === d.entries.length) return d;
  const rows = keep.map(e => b.slice(e.at, e.at + 12));
  put16(h, d.at, keep.length);
  rows.forEach((r, i) => b.set(r, d.at + 2 + i * 12));
  const nextAt = d.at + 2 + keep.length * 12;
  put32(h, nextAt, d.next);
  b.fill(0, nextAt + 4, d.end);
  return readIfd(h, b, d.at);
}

/**
 * Edits an EXIF block (TIFF bytes, with or without "Exif\0\0"; the answer keeps the same form). A new array; the input is
 * not changed. Nothing moves: maker notes and thumbnails keep their positions, so offsets inside them stay right.
 *   dropGps        removes the GPS directory pointer (tag 0x8825) from the directories that have one and overwrites the GPS
 *                  directory and all its values with zeros, so the location is really gone (default true)
 *   orientation    1..8: sets Orientation (Paint saves pixels already turned upright and passes 1). A block without the tag
 *                  needs nothing for 1 (the default); another value gets IFD0 rewritten at the end of the block.
 *   dropThumbnail  removes IFD1 and the small preview picture (it still shows the picture before cropping or retouching);
 *                  the block gets shorter when the preview was at its end (default false)
 * Returns null when the block cannot be read as EXIF at all (leave it out of the saved file then).
 */
export function editExif(input, { dropGps = true, orientation = null, dropThumbnail = false } = {}) {
  const src = u8(input), wrapped = hasHeader(src);
  let b = unwrapExif(src).slice();
  try {
    const h = tiffHeader(b);
    if (!h || h.big) return null;
    let s = structure(h, b);
    if (!s.ifd0) return null;
    const tables = () => [s.ifd0, s.exif, s.interop, s.gps, s.ifd1].filter(Boolean).map(d => [d.at, d.end]);
    if (dropGps) {
      const gpsAt = [...new Set([s.ifd0, s.exif, s.ifd1].flatMap(d => d ? d.entries.filter(e => e.tag === TAG.GPSIFD && !e.bad && e.value?.length).map(e => e.value[0]) : []))];
      for (const k of ['ifd0', 'exif', 'ifd1']) if (s[k]) s[k] = removeEntries(h, b, s[k], e => e.tag === TAG.GPSIFD);
      s.gps = null;
      for (const g of gpsAt) { const d = readIfd(h, b, g); if (d) zero(b, ranges(d), tables()); }
    }
    if (dropThumbnail && s.ifd1) {
      const t = s.ifd1, list = ranges(t), off = num(t, TAG.ThumbnailOffset), len = num(t, TAG.ThumbnailLength);
      if (off > 0 && len > 0) list.push([off, off + len]);
      const so = find(t, TAG.StripOffsets), sc = find(t, TAG.StripByteCounts);
      if (so?.value && sc?.value) so.value.forEach((o, i) => list.push([o, o + (sc.value[i] || 0)]));
      put32(h, s.ifd0.nextAt, 0);
      s.ifd0 = readIfd(h, b, s.ifd0.at); s.ifd1 = null;
      zero(b, list, tables());
      // cut the zeros at the end that nothing points at any more
      const used = [s.ifd0, s.exif, s.interop, s.gps].flatMap(ranges);
      let end = Math.max(8, ...used.map(r => r[1]));
      if (end < b.length && b.subarray(end).every(x => x === 0)) b = b.slice(0, end + (end & 1));
    }
    if (orientation >= 1 && orientation <= 8) {
      const e = find(s.ifd0, TAG.Orientation);
      if (e) { if (e.type === 3 || e.type === 8) put16(h, e.valueAt, orientation); else if (e.type === 4 || e.type === 9) put32(h, e.valueAt, orientation); else if (e.size >= 1) b[e.valueAt] = orientation; }
      else if (orientation !== 1) b = appendIfd0(h, b, s.ifd0, { tag: TAG.Orientation, type: 3, count: 1, value: [orientation] });
    }
  } catch { return null; }
  return wrapped ? wrapExif(b) : b;
}
// IFD0 written again at the end of the block with one more entry; its values stay where they are, the header points at it.
function appendIfd0(h, b, d, entry) {
  const rows = d.entries.map(e => ({ tag: e.tag, row: b.slice(e.at, e.at + 12) }));
  const extra = new Uint8Array(12), v = new DataView(extra.buffer);
  v.setUint16(0, entry.tag, h.le); v.setUint16(2, entry.type, h.le); v.setUint32(4, 1, h.le); v.setUint16(8, entry.value[0], h.le);
  rows.push({ tag: entry.tag, row: extra }); rows.sort((x, y) => x.tag - y.tag);
  const at = b.length + (b.length & 1), out = new Uint8Array(at + 2 + rows.length * 12 + 4), ov = new DataView(out.buffer);
  out.set(b);
  ov.setUint16(at, rows.length, h.le);
  rows.forEach((r, i) => out.set(r.row, at + 2 + i * 12));
  ov.setUint32(at + 2 + rows.length * 12, d.next, h.le);
  out.fill(0, d.at, d.end);                        // the old table is not used any more
  ov.setUint32(4, at, h.le);
  return out;
}

// ---- writing directories ----
const enc = new TextEncoder();
const list = v => v == null ? [] : typeof v === 'number' ? [v] : v;
function valueBytes(e, le) {
  const t = e.type;
  if (t === 1 || t === 7) return e.value instanceof Uint8Array ? e.value : Uint8Array.from(list(e.value));
  if (t === 2) {
    const raw = e.bytes instanceof Uint8Array ? e.bytes : enc.encode(String(e.value ?? ''));
    if (raw.length && raw[raw.length - 1] === 0) return raw;
    const o = new Uint8Array(raw.length + 1); o.set(raw); return o;
  }
  const vals = list(e.value), size = TYPE_SIZE[t] || 0, per = t === 5 || t === 10 ? 4 : size;
  const out = new Uint8Array(vals.length * per), v = new DataView(out.buffer);
  vals.forEach((x, i) => {
    const p = i * per;
    if (t === 3) v.setUint16(p, x, le); else if (t === 8) v.setInt16(p, x, le); else if (t === 6) v.setInt8(p, x);
    else if (t === 4 || t === 13 || t === 5) v.setUint32(p, x >>> 0, le); else if (t === 9 || t === 10) v.setInt32(p, x, le);
    else if (t === 11) v.setFloat32(p, x, le); else if (t === 12) v.setFloat64(p, x, le);
  });
  return out;
}
const countOf = (e, bytes) => e.type === 5 || e.type === 10 ? bytes.length / 8 : bytes.length / (TYPE_SIZE[e.type] || 1);
const writable = e => e && TYPE_SIZE[e.type] > 0 && e.type <= 13 && !e.bad && e.value !== undefined;
// The entries a directory gets: writable ones, one per tag (the first), sorted by tag as TIFF requires.
function prepare(entries) {
  const seen = new Set();
  return entries.filter(e => writable(e) && !seen.has(e.tag) && seen.add(e.tag)).sort((x, y) => x.tag - y.tag);
}
/** Bytes a classic TIFF directory of these entries takes, its out-of-line values included (each padded to an even size). */
export function ifdSize(entries) {
  const list = prepare(entries);
  let n = 2 + list.length * 12 + 4;
  for (const e of list) { const k = valueBytes(e, true).length; if (k > 4) n += k + (k & 1); }
  return n;
}
/**
 * A classic TIFF directory of `entries` ([{ tag, type, value, bytes? }], any order: they are sorted by tag), to be placed at
 * absolute offset `at`: the table, then the values that do not fit in 4 bytes. `next` = offset of the next directory.
 * Values: numbers (RATIONAL as flat [num, den] pairs), a string or raw `bytes` (ASCII), a Uint8Array (BYTE / UNDEFINED).
 */
export function encodeIfd(entries, at, { le = true, next = 0 } = {}) {
  const sorted = prepare(entries), data = sorted.map(e => valueBytes(e, le));
  let size = 2 + sorted.length * 12 + 4;
  for (const d of data) if (d.length > 4) size += d.length + (d.length & 1);
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  v.setUint16(0, sorted.length, le);
  let extra = 2 + sorted.length * 12 + 4;
  sorted.forEach((e, i) => {
    const p = 2 + i * 12, d = data[i];
    v.setUint16(p, e.tag, le); v.setUint16(p + 2, e.type, le); v.setUint32(p + 4, countOf(e, d), le);
    if (d.length <= 4) out.set(d, p + 8);
    else { v.setUint32(p + 8, at + extra, le); out.set(d, extra); extra += d.length + (d.length & 1); }
  });
  v.setUint32(2 + sorted.length * 12, next, le);
  return out;
}
/** [numerator, denominator] for a positive number (resolutions): whole numbers exactly, others to 1/10000. */
export function rational(x) {
  if (!(x > 0) || !Number.isFinite(x)) return [0, 1];
  if (Number.isInteger(x) && x < 2 ** 32) return [x, 1];
  let n = Math.round(x * 10000), d = 10000;
  const g = (a, c) => c ? g(c, a % c) : a, k = g(n, d); n /= k; d /= k;
  while (n >= 2 ** 32) { n = Math.round(n / 2); d = Math.max(1, Math.round(d / 2)); }
  return [n, d];
}

/**
 * A new EXIF block (TIFF bytes, no "Exif\0\0") from entry lists: { ifd0, exif, gps, interop } (entries as parseExif gives
 * them). The pointers to the Exif, GPS and Interoperability directories are made here (any given ones are replaced).
 */
export function buildExif({ ifd0 = [], exif = [], gps = [], interop = [] } = {}, { littleEndian = true } = {}) {
  const le = littleEndian, ptrs = new Set([TAG.ExifIFD, TAG.GPSIFD, TAG.InteropIFD]);
  const own = l => l.filter(e => writable(e) && !ptrs.has(e.tag));
  const L0 = own(ifd0), LE = own(exif), LG = own(gps), LI = own(interop);
  const hasE = LE.length > 0 || LI.length > 0, hasG = LG.length > 0, hasI = LI.length > 0;
  const p = (tag) => ({ tag, type: 4, value: [0] });
  const d0 = L0.concat(hasE ? [p(TAG.ExifIFD)] : [], hasG ? [p(TAG.GPSIFD)] : []), dE = LE.concat(hasI ? [p(TAG.InteropIFD)] : []);
  const a0 = 8, aE = a0 + ifdSize(d0), aI = aE + (hasE ? ifdSize(dE) : 0), aG = aI + (hasI ? ifdSize(LI) : 0), total = aG + (hasG ? ifdSize(LG) : 0);
  const set = (l, tag, x) => { const e = l.find(q => q.tag === tag); if (e) e.value = [x]; };
  set(d0, TAG.ExifIFD, aE); set(d0, TAG.GPSIFD, aG); set(dE, TAG.InteropIFD, aI);
  const out = new Uint8Array(total), v = new DataView(out.buffer);
  out[0] = out[1] = le ? 0x49 : 0x4d; v.setUint16(2, 42, le); v.setUint32(4, a0, le);
  out.set(encodeIfd(d0, a0, { le }), a0);
  if (hasE) out.set(encodeIfd(dE, aE, { le }), aE);
  if (hasI) out.set(encodeIfd(LI, aI, { le }), aI);
  if (hasG) out.set(encodeIfd(LG, aG, { le }), aG);
  return out;
}

/** An XMP packet (string) without the location written in it: attributes and elements whose name starts with GPS / Gps
 *  in any namespace (exif:GPSLatitude, exif:GPSLongitude, drone-dji:GpsLatitude, ...). */
export function dropXmpGps(xmp) {
  if (typeof xmp !== 'string' || !/gps/i.test(xmp)) return xmp;
  return xmp
    .replace(/<([\w.-]+:gps[\w.-]*)\b[^>]*?\/>/gi, '')
    .replace(/<([\w.-]+:gps[\w.-]*)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s(?!xmlns:)[\w.-]+:gps[\w.-]*\s*=\s*("[^"]*"|'[^']*')/gi, '');
}
