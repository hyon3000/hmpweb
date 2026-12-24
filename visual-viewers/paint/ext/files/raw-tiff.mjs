// Camera raw: reading raw files in small pieces, and a careful TIFF directory reader for them (DNG, CR2, NEF, ARW, ORF, RW2,
// PEF, SRW, ...).
//   ByteSource       a file (Blob / File: read in 64 KB pages with blob.slice, so a 1 GB raw never sits in memory) or bytes
//                    already in memory; synchronous readers over the pages loaded so far
//   readTiff(src)    walks the directory tree (the IFD chain, SubIFDs and the EXIF IFD), loading the pages it needs in a few
//                    rounds; every offset is checked against the file, odd or broken entries are skipped instead of
//                    stopping the whole file. Tag values are read on demand (loadTags first for a file read in pages).
// Pixel data is decoded elsewhere (raw-dng.mjs; lossless JPEG through UTIF.js, HMP's vendored TIFF library).
// Why not UTIF.decode for the directories: it needs the whole file in memory, misses SubIFDs written with the IFD type (13,
// libtiff writers), parses maker notes eagerly (one bad maker note stops the file) and has no BigTIFF, Panasonic (IIU) or
// Olympus (IIRO) headers.
// No DOM; works in pages, workers and Node.

const PAGE = 65536;
const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8]; // bytes per value of each TIFF type
export const T = Object.freeze({
  NewSubFileType: 254, ImageWidth: 256, ImageLength: 257, BitsPerSample: 258, Compression: 259, Photometric: 262,
  Make: 271, Model: 272, StripOffsets: 273, Orientation: 274, SamplesPerPixel: 277, RowsPerStrip: 278, StripByteCounts: 279,
  XResolution: 282, PlanarConfiguration: 284, Predictor: 317, TileWidth: 322, TileLength: 323, TileOffsets: 324,
  TileByteCounts: 325, SubIFDs: 330, SampleFormat: 339, JPEGTables: 347, JPEGInterchangeFormat: 513,
  JPEGInterchangeFormatLength: 514, YCbCrSubSampling: 530, CFARepeatPatternDim: 33421, CFAPattern: 33422, ExifIFD: 34665,
  RW2JpgFromRaw: 0x2e, DNGVersion: 50706, DNGBackwardVersion: 50707, UniqueCameraModel: 50708, CFAPlaneColor: 50710,
  CFALayout: 50711, LinearizationTable: 50712, BlackLevelRepeatDim: 50713, BlackLevel: 50714, BlackLevelDeltaH: 50715,
  BlackLevelDeltaV: 50716, WhiteLevel: 50717, DefaultScale: 50718, DefaultCropOrigin: 50719, DefaultCropSize: 50720,
  ColorMatrix1: 50721, ColorMatrix2: 50722, CameraCalibration1: 50723, CameraCalibration2: 50724, ReductionMatrix1: 50725,
  ReductionMatrix2: 50726, AnalogBalance: 50727, AsShotNeutral: 50728, AsShotWhiteXY: 50729, BaselineExposure: 50730,
  CalibrationIlluminant1: 50778, CalibrationIlluminant2: 50779, ActiveArea: 50829, CameraCalibrationSignature: 50931,
  ProfileCalibrationSignature: 50932, ProfileToneCurve: 50940, ForwardMatrix1: 50964, ForwardMatrix2: 50965,
  OpcodeList1: 51008, OpcodeList2: 51009, OpcodeList3: 51022, BaselineExposureOffset: 51109, NewRawImageDigest: 51111, ProfileGainTableMap: 52525,
  IlluminantData1: 52533, IlluminantData2: 52534,
});
// The tags whose values the raw reader uses (small metadata; never pixel data, previews or maker notes)
export const VALUE_TAGS = Object.values(T).filter(v => v !== T.RW2JpgFromRaw && v !== T.OpcodeList1 && v !== T.OpcodeList2 && v !== T.OpcodeList3);

/* ---------- the file ---------- */
export class ByteSource {
  // x: a Blob or File (read in pages on demand), or bytes (Uint8Array, any typed array view or ArrayBuffer)
  constructor(x) {
    this.wanted = [];
    if (x instanceof ArrayBuffer) x = new Uint8Array(x);
    if (ArrayBuffer.isView(x)) {
      this.mem = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); this.length = this.mem.length;
      this.dv = new DataView(this.mem.buffer, this.mem.byteOffset, this.mem.byteLength);
    } else if (x && typeof x.slice === 'function' && typeof x.size === 'number') {
      this.blob = x; this.length = x.size; this.pages = new Map();
    } else throw new TypeError('ByteSource needs bytes or a Blob');
    this.scratch = new Uint8Array(8); this.sdv = new DataView(this.scratch.buffer);
  }
  static of(x) { return x instanceof ByteSource ? x : new ByteSource(x); }
  // are the bytes [p, p + n) loaded (always, for bytes in memory)?
  has(p, n) {
    if (!(p >= 0 && n >= 0 && p + n <= this.length)) return false;
    if (this.mem || n === 0) return true;
    for (let k = Math.floor(p / PAGE), e = Math.floor((p + n - 1) / PAGE); k <= e; k++) if (!this.pages.has(k)) return false;
    return true;
  }
  want(p, n) { if (p >= 0 && n > 0 && p < this.length) this.wanted.push([p, Math.min(n, this.length - p)]); }
  takeWanted() { const w = this.wanted; this.wanted = []; return w; }
  // loads the pages holding the byte ranges [[p, n], ...]; neighbouring pages are read together
  async load(ranges) {
    if (this.mem) return;
    const need = new Set();
    for (const [p, n] of ranges) for (let k = Math.floor(p / PAGE), e = Math.floor((p + Math.max(1, n) - 1) / PAGE); k <= e && need.size < 2048; k++) if (!this.pages.has(k)) need.add(k);
    const list = [...need].sort((a, b) => a - b);
    for (let i = 0; i < list.length;) {
      let j = i; while (j + 1 < list.length && list[j + 1] === list[j] + 1 && j - i < 63) j++;
      const a = list[i] * PAGE, buf = new Uint8Array(await this.blob.slice(a, Math.min(this.length, (list[j] + 1) * PAGE)).arrayBuffer());
      for (let k = list[i]; k <= list[j]; k++) {
        const o = (k - list[i]) * PAGE, u = buf.subarray(o, Math.min(buf.length, o + PAGE));
        if (u.length) this.pages.set(k, { u, dv: new DataView(u.buffer, u.byteOffset, u.byteLength) });
      }
      i = j + 1;
    }
  }
  // bytes [p, p + n) straight from the file (pixel data, previews): a view for bytes in memory, a fresh copy otherwise
  async read(p, n) {
    p = Math.max(0, p); n = Math.min(n, this.length - p);
    if (!(n > 0)) return new Uint8Array(0);
    if (this.mem) return this.mem.subarray(p, p + n);
    return new Uint8Array(await this.blob.slice(p, p + n).arrayBuffer());
  }
  // a Blob of bytes [p, p + n) (no copy for a file read in pages)
  blobOf(p, n, type = '') { return this.blob ? this.blob.slice(p, p + n, type) : new Blob([this.mem.subarray(p, p + n)], { type }); }
  // synchronous readers (bytes not loaded read as 0)
  byte(p) { if (this.mem) return this.mem[p] ?? 0; const g = this.pages.get(Math.floor(p / PAGE)); return g ? g.u[p % PAGE] ?? 0 : 0; }
  at(p, n) {
    if (this.mem) return [this.dv, p];
    const k = Math.floor(p / PAGE), o = p - k * PAGE, g = this.pages.get(k);
    if (g && o + n <= g.u.length) return [g.dv, o];
    for (let i = 0; i < n; i++) this.scratch[i] = this.byte(p + i);
    return [this.sdv, 0];
  }
  u16(p, le) { const [d, o] = this.at(p, 2); return d.getUint16(o, le); }
  i16(p, le) { const [d, o] = this.at(p, 2); return d.getInt16(o, le); }
  u32(p, le) { const [d, o] = this.at(p, 4); return d.getUint32(o, le); }
  i32(p, le) { const [d, o] = this.at(p, 4); return d.getInt32(o, le); }
  f32(p, le) { const [d, o] = this.at(p, 4); return d.getFloat32(o, le); }
  f64(p, le) { const [d, o] = this.at(p, 8); return d.getFloat64(o, le); }
  u64(p, le) { const [d, o] = this.at(p, 8), v = d.getBigUint64(o, le); return v > BigInt(Number.MAX_SAFE_INTEGER) ? -1 : Number(v); }
  i64(p, le) { const [d, o] = this.at(p, 8); return Number(d.getBigInt64(o, le)); }
  view(p, n) {
    if (this.mem) return this.mem.subarray(p, p + n);
    const k = Math.floor(p / PAGE), o = p - k * PAGE, g = this.pages.get(k);
    if (g && o + n <= g.u.length) return g.u.subarray(o, o + n);
    const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = this.byte(p + i); return out;
  }
}

/* ---------- TIFF directories ---------- */
// The TIFF structure of a file (ByteSource) read in pages: loads what it needs in a few rounds. Null when there is no TIFF.
export async function readTiff(input, base = 0, opts) {
  const src = ByteSource.of(input);
  let t = null;
  for (let round = 0; round < 12; round++) {
    src.takeWanted();
    t = parseTiff(src, base, opts);
    const need = src.takeWanted();
    if (!need.length) break;
    await src.load(need);
  }
  return t;
}
// The TIFF structure of bytes in memory (or of the pages loaded so far), with offsets counted from `base` (embedded TIFFs:
// CR3 boxes, MRW blocks). Returns null when the bytes there are not a TIFF header. Result: { le, big, base, ifds (the main
// chain), all (every directory, depth first), ... reading helpers below }. Each directory: { offset, tags: Map(tag ->
// entry), sub: [], exif, parent, where ('IFD0', 'IFD0.Sub1', 'IFD0.EXIF', ...) }.
export function parseTiff(input, base = 0, { maxIfds = 512 } = {}) {
  let src;
  try { src = ByteSource.of(input); } catch { return null; }
  if (!(base >= 0) || base + 8 > src.length) return null;
  const headN = Math.min(16, src.length - base);
  if (!src.has(base, headN)) { src.want(base, PAGE); return null; }
  const b0 = src.byte(base), b1 = src.byte(base + 1);
  if (b0 !== b1 || (b0 !== 0x49 && b0 !== 0x4d)) return null;
  const le = b0 === 0x49, magic = src.u16(base + 2, le);
  let big = false;
  if (magic === 43) { big = true; if (headN < 16 || src.u16(base + 4, le) !== 8) return null; }
  else if (magic !== 42 && magic !== 0x55 && magic !== 0x4f52 && magic !== 0x5352) return null;
  const t = new Tiff(src, base, le, big);
  const first = big ? src.u64(base + 8, le) : src.u32(base + 4, le);
  const seen = new Set();
  let at = first, k = 0;
  while (at > 0 && k < 64 && t.all.length < maxIfds) {
    const ifd = t.readIfd(at, null, 'IFD' + k, seen, 0, maxIfds);
    if (!ifd) break;
    t.ifds.push(ifd);
    at = ifd.next; k++;
  }
  return t.ifds.length ? t : null;
}

class Tiff {
  constructor(src, base, le, big) { Object.assign(this, { src, base, le, big, ifds: [], all: [] }); }
  get u8() { return this.src.mem || null; }
  ok(p, n) { return Number.isSafeInteger(p) && p >= 0 && n >= 0 && p + n <= this.src.length; }
  readIfd(off, parent, where, seen, depth, maxIfds) {
    const { src, le, big } = this, p = this.base + off, head = big ? 8 : 2, entry = big ? 20 : 12;
    if (!this.ok(p, head) || seen.has(p) || this.all.length >= maxIfds) return null;
    if (!src.has(p, head)) { src.want(p, PAGE); return null; }
    const count = big ? src.u64(p, le) : src.u16(p, le);
    if (count <= 0 || count > 4096 || !this.ok(p + head, count * entry)) return null;
    const tail = Math.min(big ? 8 : 4, src.length - (p + head + count * entry));
    if (!src.has(p, head + count * entry + tail)) { src.want(p, head + count * entry + 8); return null; }
    seen.add(p);
    const ifd = { offset: off, tags: new Map(), sub: [], exif: null, parent, where, next: 0 };
    for (let i = 0; i < count; i++) {
      const e = p + head + i * entry, tag = src.u16(e, le), type = src.u16(e + 2, le);
      const n = big ? src.u64(e + 4, le) : src.u32(e + 4, le), size = SIZE[type] || 0;
      if (!size || n < 0 || n > 0x7fffffff) continue; // unknown type or absurd count: skip this entry
      const bytes = size * n, inline = big ? 8 : 4;
      const pos = bytes <= inline ? e + (big ? 12 : 8) : this.base + (big ? src.u64(e + 12, le) : src.u32(e + 8, le));
      if (!this.ok(pos, bytes)) continue;
      if (!ifd.tags.has(tag)) ifd.tags.set(tag, { tag, type, count: n, pos, bytes });
    }
    const np = p + head + count * entry;
    ifd.next = this.ok(np, big ? 8 : 4) ? (big ? src.u64(np, le) : src.u32(np, le)) : 0;
    if (!(ifd.next > 0)) ifd.next = 0;
    this.all.push(ifd);
    if (depth < 4) {
      const subs = ifd.tags.get(T.SubIFDs);
      if (subs && [4, 13, 16, 18].includes(subs.type)) {
        const offs = this.values(subs, 64);
        if (offs) offs.forEach((o, j) => { const s = this.readIfd(o, ifd, where + '.Sub' + (j + 1), seen, depth + 1, maxIfds); if (s) ifd.sub.push(s); });
      }
      const ex = ifd.tags.get(T.ExifIFD);
      if (ex && [4, 13, 16, 18].includes(ex.type)) { const v = this.values(ex, 1); if (v) ifd.exif = this.readIfd(v[0], ifd, where + '.EXIF', seen, depth + 1, maxIfds); }
    }
    return ifd;
  }
  // loads the values of these tags in these directories (needed before reading them from a file read in pages)
  async loadTags(ifds, tags = VALUE_TAGS, maxBytes = 8 << 20) {
    const want = [];
    for (const ifd of ifds) for (const tag of tags) { const e = ifd?.tags.get(tag); if (e && e.bytes > 0 && e.bytes <= maxBytes && !this.src.has(e.pos, e.bytes)) want.push([e.pos, e.bytes]); }
    if (want.length) await this.src.load(want);
  }
  // The values of an entry: numbers (integer, rational, float types), a Uint8Array view (BYTE, UNDEFINED, SBYTE as Int8)
  // or a string (ASCII, up to the first NUL). `max` limits how many values are read. Null when they are not loaded.
  values(e, max = Infinity) {
    if (!e) return null;
    const { src, le } = this, n = Math.min(e.count, max), p = e.pos, size = SIZE[e.type] || 1;
    if (!src.has(p, n * size)) { src.want(p, n * size); return null; }
    switch (e.type) {
      case 1: case 7: return src.view(p, n);
      case 6: { const b = src.view(p, n); return new Int8Array(b.buffer, b.byteOffset, n); }
      case 2: { let s = ''; for (let i = 0; i < n; i++) { const c = src.byte(p + i); if (!c) break; s += String.fromCharCode(c); } return s; }
    }
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      switch (e.type) {
        case 3: out[i] = src.u16(p + 2 * i, le); break;
        case 8: out[i] = src.i16(p + 2 * i, le); break;
        case 4: case 13: out[i] = src.u32(p + 4 * i, le); break;
        case 9: out[i] = src.i32(p + 4 * i, le); break;
        case 5: { const d = src.u32(p + 8 * i + 4, le); out[i] = d ? src.u32(p + 8 * i, le) / d : 0; break; }
        case 10: { const d = src.i32(p + 8 * i + 4, le); out[i] = d ? src.i32(p + 8 * i, le) / d : 0; break; }
        case 11: out[i] = src.f32(p + 4 * i, le); break;
        case 12: out[i] = src.f64(p + 8 * i, le); break;
        case 16: case 18: out[i] = src.u64(p + 8 * i, le); break;
        case 17: out[i] = src.i64(p + 8 * i, le); break;
        default: out[i] = 0;
      }
    }
    return out;
  }
  has(ifd, tag) { return !!ifd?.tags.has(tag); }
  entry(ifd, tag) { return ifd?.tags.get(tag) || null; }
  get(ifd, tag, max) { return ifd ? this.values(ifd.tags.get(tag), max) : null; }
  num(ifd, tag, def = undefined, i = 0) { const v = this.get(ifd, tag, i + 1); const x = v && v.length > i ? v[i] : undefined; return typeof x === 'number' && Number.isFinite(x) ? x : def; }
  // numbers of an entry whatever its type (BYTE values as numbers too); null when missing
  nums(ifd, tag, max) { const v = this.get(ifd, tag, max); return v == null || typeof v === 'string' ? null : Array.from(v); }
  str(ifd, tag) {
    const e = ifd?.tags.get(tag); if (!e) return '';
    if (e.type === 2) return this.values(e) || '';
    if (e.type === 1 || e.type === 7) { const b = this.values(e); if (!b) return ''; let n = 0; while (n < b.length && b[n]) n++; return new TextDecoder().decode(b.subarray(0, n)); }
    return '';
  }
  bytes(ifd, tag) { const e = ifd?.tags.get(tag); return e && this.src.has(e.pos, e.bytes) ? this.src.view(e.pos, e.bytes) : null; }
}
