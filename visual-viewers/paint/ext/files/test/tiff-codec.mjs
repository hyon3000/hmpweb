// TIFF: the writer read back (gray / RGB / CMYK, 8 / 16 bits, alpha, every compression, strips of about 64 KB, profile,
// XMP, resolution, EXIF directories); the reader on files from an independent writer here (both byte orders, BigTIFF,
// tiles, planar, PackBits, 1-16 bits, palette, float 16 / 32 / 64 with predictor 3, signed, 32-bit, YCbCr, pages, the
// Photoshop profile, damage, loops) and on small files made by libtiff (LZW, JPEG RGB and YCbCr, CCITT G4) through UTIF.
import zlib from 'node:zlib';
import { writeTiff, readTiff as readTiffOnce, lzwEncode, lzwDecode, packbitsDecode } from '../tiff-codec.mjs?v=0';
import { parseExif, tiffHeader, readIfd } from '../exif.mjs?v=0';
import { cameraExif } from './exif.mjs?v=0';

// ---- an independent TIFF writer: pages [{ tags: { tag: [type, values | string | 'ifd:N'] }, blocks, tiled, sub, next }]
const TS = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
function enc(type, vals, le) {
  const n = type === 5 || type === 10 ? vals.length / 2 : vals.length, out = new Uint8Array(n * TS[type]), v = new DataView(out.buffer);
  vals.forEach((x, i) => {
    if (type === 1 || type === 2 || type === 7) out[i] = x; else if (type === 6) v.setInt8(i, x);
    else if (type === 3) v.setUint16(i * 2, x, le); else if (type === 8) v.setInt16(i * 2, x, le);
    else if (type === 4 || type === 5) v.setUint32(i * 4, x, le); else if (type === 9 || type === 10) v.setInt32(i * 4, x, le);
    else if (type === 11) v.setFloat32(i * 4, x, le); else if (type === 12) v.setFloat64(i * 8, x, le); else if (type === 16) v.setBigUint64(i * 8, BigInt(x), le);
  });
  return { bytes: out, count: n };
}
export function buildTiff(pages, { le = true, big = false, ifdFirst = false } = {}) {
  const E = big ? 20 : 12, F = big ? 8 : 4, C = big ? 8 : 2, L = big ? 16 : 4;
  const tables = (ifdAt, offs) => pages.map((p, k) => {
    const tags = { ...p.tags };
    if (p.blocks) { tags[p.tiled ? 324 : 273] = [L, offs[k]]; tags[p.tiled ? 325 : 279] = [L, p.blocks.map(b => b.length)]; }
    return Object.keys(tags).map(Number).filter(t => tags[t]).sort((a, b) => a - b).map(t => {
      let [type, val] = tags[t];
      if (typeof val === 'string' && val.startsWith('ifd:')) val = [ifdAt[+val.slice(4)] || 0];
      else if (typeof val === 'string') val = [...Buffer.from(val + '\0', 'latin1')];
      return { tag: t, type, ...enc(type, Array.from(val), le) };
    });
  });
  const sizes = tables([], pages.map(p => (p.blocks || []).map(() => 0))).map(ents => { let n = C + ents.length * E + F; for (const e of ents) if (e.bytes.length > F) n += e.bytes.length + (e.bytes.length & 1); return n; });
  let at = big ? 16 : 8;
  const ifdAt = [], offs = [], chunks = [];
  const placeIfds = () => sizes.forEach(n => { ifdAt.push(at); at += n; });
  const placeBlocks = () => pages.forEach(p => offs.push((p.blocks || []).map(b => { const o = at; chunks.push([o, b]); at += b.length + (b.length & 1); return o; })));
  if (ifdFirst) { placeIfds(); placeBlocks(); } else { placeBlocks(); placeIfds(); }
  const out = new Uint8Array(at), v = new DataView(out.buffer), main = pages.map((p, k) => k).filter(k => !pages[k].sub);
  out[0] = out[1] = le ? 0x49 : 0x4d;
  if (big) { v.setUint16(2, 43, le); v.setUint16(4, 8, le); v.setBigUint64(8, BigInt(ifdAt[main[0]]), le); } else { v.setUint16(2, 42, le); v.setUint32(4, ifdAt[main[0]], le); }
  for (const [o, b] of chunks) out.set(b, o);
  tables(ifdAt, offs).forEach((ents, k) => {
    let p = ifdAt[k], extra = p + C + ents.length * E + F;
    big ? v.setBigUint64(p, BigInt(ents.length), le) : v.setUint16(p, ents.length, le); p += C;
    for (const e of ents) {
      v.setUint16(p, e.tag, le); v.setUint16(p + 2, e.type, le);
      big ? v.setBigUint64(p + 4, BigInt(e.count), le) : v.setUint32(p + 4, e.count, le);
      const f = p + 4 + (big ? 8 : 4);
      if (e.bytes.length <= F) out.set(e.bytes, f);
      else { big ? v.setBigUint64(f, BigInt(extra), le) : v.setUint32(f, extra, le); out.set(e.bytes, extra); extra += e.bytes.length + (e.bytes.length & 1); }
      p += E;
    }
    const mi = main.indexOf(k), next = pages[k].next === 'self' ? ifdAt[k] : pages[k].sub || mi + 1 >= main.length ? 0 : ifdAt[main[mi + 1]];
    big ? v.setBigUint64(p, BigInt(next), le) : v.setUint32(p, next, le);
  });
  return out;
}
// ---- sample helpers
const pic = (n, max, seed = 1) => { const a = new Array(n); let s = seed * 2654435761 >>> 0; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; a[i] = i % 7 < 4 ? (i * 37 + seed) % (max + 1) : (s >>> 8) % (max + 1); } return a; };
const bytes16 = (vals, le) => { const o = new Uint8Array(vals.length * 2), v = new DataView(o.buffer); vals.forEach((x, i) => v.setUint16(i * 2, x, le)); return o; };
const packBits = (vals, bits, perRow) => { // MSB first, rows padded to whole bytes
  const rowB = Math.ceil(perRow * bits / 8), rows = vals.length / perRow, o = new Uint8Array(rowB * rows);
  for (let r = 0; r < rows; r++) for (let i = 0; i < perRow; i++) { const x = vals[r * perRow + i]; for (let k = 0; k < bits; k++) if ((x >> (bits - 1 - k)) & 1) { const bit = r * rowB * 8 + i * bits + k; o[bit >> 3] |= 0x80 >> (bit & 7); } }
  return o;
};
const packbitsEncode = src => { const o = []; for (let i = 0; i < src.length;) { let r = 1; while (i + r < src.length && r < 128 && src[i + r] === src[i]) r++; if (r > 1) { o.push(257 - r, src[i]); i += r; continue; } let j = i; while (j < src.length && j - i < 128 && !(j + 1 < src.length && src[j + 1] === src[j])) j++; if (j === i) j++; o.push(j - i - 1, ...src.subarray(i, j)); i = j; } return Uint8Array.from(o); };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const near = (a, b, d) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= d || (Number.isNaN(x) && Number.isNaN(b[i])));
const base = (W, H, spp, bits, extra = {}) => ({ 256: [4, [W]], 257: [4, [H]], 258: [3, new Array(spp).fill(bits)], 259: [3, [1]], 262: [3, [spp >= 3 ? 2 : 1]], 277: [3, [spp]], 278: [4, [H]], ...extra });
const b64 = s => Uint8Array.from(Buffer.from(s, 'base64'));
// libtiff files (made with Pillow from the formulas below): LZW gray 96 x 12, JPEG RGB and YCbCr 16 x 16, CCITT G4 64 x 16
const LIBTIFF = {
  lzw: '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',
  jpeg: 'SUkqALAAAAD/2P/AABEIABAAEANSEQBHEQBCEQD/2gAMA1IARwBCAAA/APxv/Zt/5d/wr8b/APhm3/pw/wDHa/G/4bfDb/V/6P6dq/QD9m3/AJd/wo/4Zt/6cP8Ax2voD4bfDb/V/wCj+navz/8A2bf+Xf8ACv0A/wCGbf8Apw/8do+G3w2/1f8Ao/p2r9AP2bf+Xf8A' +
    'Cj/hm3/pw/8AHa+gPht8Nv8AV/6P6dq//9kLAAABAwABAAAAEAAAAAEBAwABAAAAEAAAAAIBAwADAAAAOgEAAAMBAwABAAAABwAAAAYBAwABAAAAAgAAABEBBAABAAAACAAAABUBAwABAAAAAwAAABYBAwABAAAAEAAAABcBBAABAAAAqAAAABwBAwABAAAAAQAAAFsB' +
    'BwAhAQAAQAEAAAAAAAAIAAgACAD/2P/bAEMAAgEBAQEBAgEBAQICAgICBAMCAgICBQQEAwQGBQYGBgUGBgYHCQgGBwkHBgYICwgJCgoKCgoGCAsMCwoMCQoKCv/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAE' +
    'EQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz' +
    '9PX29/j5+v/Z',
  jpegycc: 'SUkqAIAAAAD/2P/AABEIABAAEAMBEQACEQEDEQH/2gAMAwEAAhEDEQA/APxt8F/CHOwi1+vy1NGsLh3iLbU9b8F/CHGz/RePpXq0ax+68PcQ7anpXgv4Q52f6Lz9K+Vo1j+E+HeIttT1vwX8Ic7CLX6/LXq0ax+78O8Rban/2QANAAABAwABAAAAEAAAAAEBAwABAAAA' +
    'EAAAAAIBAwADAAAAIgEAAAMBAwABAAAABwAAAAYBAwABAAAABgAAABEBBAABAAAACAAAABUBAwABAAAAAwAAABYBAwABAAAAEAAAABcBBAABAAAAdwAAABwBAwABAAAAAQAAAFsBBwA+AgAAWAEAABICAwACAAAAAQABABQCBQAGAAAAKAEAAAAAAAAIAAgACAAAAAAA' +
    'AQAAAP8AAAABAAAAgAAAAAEAAAD/AAAAAQAAAIAAAAABAAAA/wAAAAEAAAD/2P/bAEMAAgEBAQEBAgEBAQICAgICBAMCAgICBQQEAwQGBQYGBgUGBgYHCQgGBwkHBgYICwgJCgoKCgoGCAsMCwoMCQoKCv/bAEMBAgICAgICBQMDBQoHBgcKCgoKCgoKCgoKCgoKCgoK' +
    'CgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCv/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZH' +
    'SElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQE' +
    'AAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj' +
    '5OXm5+jp6vLz9PX29/j5+v/Z',
  g4: 'SUkqADQAAAAmqPimYpmKZiiYX+P//3/Rtf4//5NRTMUzFMxf/+/9G1/x///v/RtQAQAQAAkAAAEDAAEAAABAAAAAAQEDAAEAAAAQAAAAAgEDAAEAAAABAAAAAwEDAAEAAAAEAAAABgEDAAEAAAABAAAAEQEEAAEAAAAIAAAAFgEDAAEAAAAQAAAAFwEEAAEAAAArAAAA' +
    'HAEDAAEAAAABAAAAAAAAAA==',
};
const refused = async (f) => { try { await f(); return false; } catch (e) { return !!e.friendly; } };
// Every file read in these tests is read a second time as a big Blob (piece by piece: directories, then the strips or tiles
// through windows) and must give the same answer, or the same friendly refusal.
const twice = { n: 0, diffs: [] };
const sameResult = (a, b) => {
  for (const k of ['width', 'height', 'channels', 'bits', 'float', 'signed', 'photometric', 'labEncoding', 'minIsWhite', 'alpha', 'xmp', 'orientation', 'pages', 'page', 'compression', 'predictor', 'planar'])
    if (a[k] !== b[k]) return k;
  for (const k of ['samples', 'icc', 'exif', 'palette', 'extraSamples']) { const x = a[k], y = b[k]; if ((x == null) !== (y == null) || (x && !(x.length === y.length && x.every((v, i) => v === y[i] || (v !== v && y[i] !== y[i]))))) return k; }
  return JSON.stringify([a.resolution, a.warnings]) === JSON.stringify([b.resolution, b.warnings]) ? '' : 'resolution or warnings';
};
async function readTiff(f, o = {}) {
  let r, e1 = null;
  try { r = await readTiffOnce(f, o); } catch (e) { e1 = e; }
  if (f instanceof Uint8Array) {
    let r2, e2 = null;
    try { r2 = await readTiffOnce(new Blob([f]), { ...o, wholeBelow: 0 }); } catch (e) { e2 = e; }
    twice.n++;
    const why = e1 || e2 ? (e1 && e2 && e1.friendly && e2.friendly && e1.code === e2.code ? '' : `refusal ${e1?.code} / ${e2?.code}`) : sameResult(r, r2);
    if (why && twice.diffs.length < 5) twice.diffs.push(`${f.length} bytes: ${why}`);
  }
  if (e1) throw e1;
  return r;
}
// A Blob that counts its reads; `start` is the part that exists, `size` may claim far more (a huge file), and reading it
// whole fails.
class Counted extends Blob {
  constructor(start, size = start.length) { super([]); this.start = start; this.claimed = size; this.read = 0; this.calls = 0; }
  get size() { return this.claimed; }
  slice(a = 0, b = this.claimed) {
    a = Math.max(0, a); b = Math.min(this.claimed, b); this.read += Math.max(0, b - a); this.calls++;
    const real = this.start.subarray(Math.min(a, this.start.length), Math.min(b, this.start.length)), pad = Math.max(0, b - a - real.length);
    if (pad > 1 << 26) throw Error('more than 64 MB read at once');
    return new Blob([real, new Uint8Array(pad)]);
  }
  arrayBuffer() { throw Error('the whole file was read'); }
}

export default async function (t) {
  // 1. the writer, read back: every colour kind, depth, alpha and compression
  for (const photometric of ['gray', 'rgb', 'cmyk']) for (const bits of [8, 16]) for (const alpha of ['none', 'unassociated']) for (const compression of ['none', 'deflate', 'lzw']) {
    const W = 37, H = 29, spp = { gray: 1, rgb: 3, cmyk: 4 }[photometric] + (alpha === 'none' ? 0 : 1), max = bits === 8 ? 255 : 65535;
    const samples = (bits === 8 ? Uint8Array : Uint16Array).from(pic(W * H * spp, max, spp * bits));
    const f = await writeTiff({ width: W, height: H, channels: spp, photometric, bits, samples, alpha, compression });
    const r = await readTiff(f);
    const okSamples = r.samples instanceof (bits === 8 ? Uint8Array : Uint16Array) && same(r.samples, samples);
    t.ok(okSamples && r.width === W && r.height === H && r.channels === spp && r.bits === bits && r.photometric === photometric && r.alpha === (alpha === 'none' ? 'none' : 'unassociated') &&
      r.compression === { none: 1, deflate: 8, lzw: 5 }[compression] && r.predictor === (compression === 'none' ? 1 : 2) && !r.warnings.length,
    `${photometric} ${bits}-bit${alpha === 'none' ? '' : ' with alpha'}, ${compression}: written and read back exactly`);
  }
  // 2. strips of about 64 KB, the layout a reader expects
  {
    const W = 300, H = 200, s = Uint16Array.from(pic(W * H * 3, 65535, 5)), f = await writeTiff({ width: W, height: H, photometric: 'rgb', bits: 16, samples: s, compression: 'none' });
    const h = tiffHeader(f), d = readIfd(h, f, h.first), tag = n => d.entries.find(e => e.tag === n)?.value;
    const rps = tag(278)[0], counts = tag(279), offsets = tag(273);
    t.ok(h.le && rps * W * 6 <= 65536 && (rps + 1) * W * 6 > 65536 && counts.length === Math.ceil(H / rps) && counts.every((c, i) => c === Math.min(rps, H - i * rps) * W * 6) &&
      offsets.every((o, i) => same(f.subarray(o, o + 12), bytes16(Array.from(s.subarray(i * rps * W * 3, i * rps * W * 3 + 6)), true))), 'little-endian, strips of at most 64 KB, offsets and counts right');
    t.ok(same((await readTiff(f)).samples, s), 'many strips read back');
    const smooth = Uint16Array.from({ length: W * H * 3 }, (_, i) => { const p = (i / 3) | 0, x = p % W, y = (p / W) | 0; return (x * 200 + y * 150 + (i % 3) * 1000 + (i * 7919 % 13)) & 0xffff; });
    const raw = await writeTiff({ width: W, height: H, photometric: 'rgb', bits: 16, samples: smooth, compression: 'none' });
    const zip = await writeTiff({ width: W, height: H, photometric: 'rgb', bits: 16, samples: smooth, compression: 'deflate' });
    const lzw = await writeTiff({ width: W, height: H, photometric: 'rgb', bits: 16, samples: smooth, compression: 'lzw' });
    t.ok(zip.length < raw.length / 4 && lzw.length < raw.length / 2 && same((await readTiff(zip)).samples, smooth) && same((await readTiff(lzw)).samples, smooth),
      `smooth 16-bit picture with predictor: Deflate ${Math.round(100 * zip.length / raw.length)} %, LZW ${Math.round(100 * lzw.length / raw.length)} % of the size, exact`);
  }
  // 3. metadata: profile, XMP, resolution, EXIF as real directories
  {
    const icc = Uint8Array.from({ length: 3001 }, (_, i) => (i * 7) & 255), xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/">Ünïcode ✓</x:xmpmeta>';
    const exif = cameraExif(false).bytes, notes = [];
    const f = await writeTiff({ width: 8, height: 4, photometric: 'rgb', samples: new Uint8Array(96).fill(9), icc, xmp, exif, resolution: { x: 300, y: 150, unit: 'inch' }, software: 'HMP Paint', notes });
    const r = await readTiff(f), x = parseExif(r.exif);
    t.ok(same(r.icc, icc) && r.xmp === xmp, 'ICC profile (tag 34675) and XMP (tag 700) read back');
    t.ok(r.resolution.x === 300 && r.resolution.y === 150 && r.resolution.unit === 'inch' && r.orientation === 1, 'resolution 300 x 150 per inch, orientation 1');
    t.ok(x.make === 'Canon' && x.model === 'Canon EOS R5' && x.iso === 400 && x.dateTimeOriginal === '2024:05:06 07:08:09' && x.fNumber === 2.8 && x.hasGps && Math.abs(x.gps.lat - 37.553) < 0.01 && x.software === 'HMP Paint',
      'EXIF: camera fields in IFD0, Exif directory and GPS directory read back as one block');
    t.ok(!x.hasMakerNote && x.width === 8 && x.height === 4 && x.orientation === 1 && !x.thumbnail, 'maker note and thumbnail left out, pixel size set to the picture');
    const h = tiffHeader(f), d = readIfd(h, f, h.first), tags = d.entries.map(e => e.tag);
    t.ok(tags.includes(0x8769) && tags.includes(0x8825) && tags.every((x, i) => !i || x > tags[i - 1]), 'Exif and GPS directory pointers in IFD0, tags in order');
    const noGps = await writeTiff({ width: 8, height: 4, photometric: 'gray', samples: new Uint8Array(32), exif: cameraExif(true, { gps: false }).bytes });
    const r2 = await readTiff(noGps);
    t.ok(!parseExif(r2.exif).hasGps && parseExif(r2.exif).make === 'Canon' && !readIfd(tiffHeader(noGps), noGps, tiffHeader(noGps).first).entries.some(e => e.tag === 0x8825), 'without GPS no GPS directory');
    const bad = [];
    await writeTiff({ width: 2, height: 2, photometric: 'gray', samples: new Uint8Array(4), exif: Uint8Array.of(1, 2, 3), notes: bad });
    t.ok(bad.length === 1, 'unreadable EXIF left out with a note');
    t.ok((await readTiff(await writeTiff({ width: 2, height: 2, photometric: 'gray', samples: new Uint8Array(4) }))).exif === null, 'no EXIF -> exif null');
  }
  // 4. writer argument checks
  t.ok(await refused(() => writeTiff({ width: 2, height: 2, photometric: 'lab', samples: new Uint8Array(12) })), 'unknown colour kind refused with a friendly message');
  t.ok(await refused(() => writeTiff({ width: 2, height: 2, photometric: 'rgb', channels: 4, samples: new Uint8Array(12) })), 'wrong channel count refused with a friendly message');
  t.ok(await refused(() => writeTiff({ width: 2, height: 2, photometric: 'rgb', samples: new Uint8Array(5) })), 'short samples refused with a friendly message');

  // 5. the reader on files from the independent writer
  const W = 13, H = 7;
  for (const le of [true, false]) {
    const s = pic(W * H * 3, 65535, 11), f = buildTiff([{ tags: base(W, H, 3, 16), blocks: [bytes16(s, le)] }], { le });
    const r = await readTiff(f);
    t.ok(same(r.samples, s) && r.bits === 16 && r.photometric === 'rgb', `16-bit RGB ${le ? 'little' : 'big'}-endian, uncompressed`);
    // predictor 2 + Deflate (node zlib) in this byte order, 3 strips
    const rows = 3, blocks = [];
    for (let y = 0; y < H; y += rows) {
      const part = s.slice(y * W * 3, Math.min(H, y + rows) * W * 3), d = part.slice();
      for (let r0 = 0; r0 < part.length / (W * 3); r0++) for (let i = W * 3 - 1; i >= 3; i--) d[r0 * W * 3 + i] = (part[r0 * W * 3 + i] - part[r0 * W * 3 + i - 3]) & 0xffff;
      blocks.push(zlib.deflateSync(bytes16(d, le)));
    }
    const f2 = buildTiff([{ tags: base(W, H, 3, 16, { 259: [3, [8]], 278: [4, [rows]], 317: [3, [2]] }), blocks }], { le });
    t.ok(same((await readTiff(f2)).samples, s), `16-bit predictor 2 + Deflate, ${le ? 'little' : 'big'}-endian, 3 strips`);
  }
  { // tiles with partial edge tiles, 8-bit RGBA, Deflate (tile 16 x 16 on a 21 x 18 picture)
    const w = 21, h = 18, s = pic(w * h * 4, 255, 3), blocks = [];
    for (let ty = 0; ty < h; ty += 16) for (let tx = 0; tx < w; tx += 16) {
      const tile = new Uint8Array(16 * 16 * 4);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (ty + y < h && tx + x < w) for (let c = 0; c < 4; c++) tile[(y * 16 + x) * 4 + c] = s[((ty + y) * w + tx + x) * 4 + c];
      blocks.push(zlib.deflateSync(tile));
    }
    const r = await readTiff(buildTiff([{ tiled: true, tags: { ...base(w, h, 4, 8, { 259: [3, [8]], 338: [3, [1]] }), 278: null, 322: [3, [16]], 323: [3, [16]] }, blocks }]));
    t.ok(same(r.samples, s) && r.alpha === 'associated' && r.extraSamples[0] === 1, 'tiled RGBA (partial edge tiles), Deflate, associated alpha');
  }
  { // planar (separate planes), 8-bit RGB, 2 strips per plane
    const s = pic(W * H * 3, 255, 4), blocks = [];
    for (let c = 0; c < 3; c++) for (let y = 0; y < H; y += 4) { const rows = Math.min(4, H - y), b = new Uint8Array(rows * W); for (let i = 0; i < rows * W; i++) b[i] = s[(y * W + i) * 3 + c]; blocks.push(b); }
    const r = await readTiff(buildTiff([{ tags: base(W, H, 3, 8, { 278: [4, [4]], 284: [3, [2]] }), blocks }]));
    t.ok(same(r.samples, s) && r.planar === 2, 'planar RGB read as interleaved');
  }
  { // PackBits gray
    const s = Uint8Array.from(pic(W * H, 255, 6)); s.fill(77, 10, 40);
    t.ok(same((await readTiff(buildTiff([{ tags: base(W, H, 1, 8, { 259: [3, [32773]] }), blocks: [packbitsEncode(s)] }]))).samples, s), 'PackBits gray');
    t.ok(same(packbitsDecode(packbitsEncode(s), s.length).out, s), 'PackBits decoder on its own');
  }
  for (const bits of [1, 2, 4, 12]) { // N-bit gray, rows padded to bytes
    const s = pic(W * H, (1 << bits) - 1, bits), r = await readTiff(buildTiff([{ tags: base(W, H, 1, bits), blocks: [packBits(s, bits, W)] }]));
    t.ok(same(r.samples, s) && r.bits === bits && r.samples instanceof (bits > 8 ? Uint16Array : Uint8Array), `${bits}-bit gray, values unscaled`);
  }
  { // white is zero
    const s = pic(W * H, 1, 9), r = await readTiff(buildTiff([{ tags: base(W, H, 1, 1, { 262: [3, [0]] }), blocks: [packBits(s, 1, W)] }]));
    t.ok(r.minIsWhite && same(r.samples, s.map(x => 1 - x)), '1-bit white-is-zero turned into black-is-zero');
  }
  for (const bits of [4, 8]) { // palette
    const n = 1 << bits, map = Array.from({ length: 3 * n }, (_, i) => (i * 997) & 0xffff), s = pic(W * H, n - 1, bits);
    const r = await readTiff(buildTiff([{ tags: base(W, H, 1, bits, { 262: [3, [3]], 320: [3, map] }), blocks: [packBits(s, bits, W)] }]));
    t.ok(r.photometric === 'palette' && same(r.samples, s) && r.palette.length === 3 * n && r.palette[3] === map[1] && r.palette[4] === map[n + 1] && r.palette[5] === map[2 * n + 1], `${bits}-bit palette: indices and colour table`);
  }
  for (const le of [true, false]) { // floats: 32-bit with and without predictor 3, 64-bit, 16-bit
    const vals = Array.from({ length: W * H * 3 }, (_, i) => Math.sin(i) * 3 + (i % 5 === 0 ? -1e-3 : 0.25));
    const f32 = new Uint8Array(vals.length * 4), v = new DataView(f32.buffer); vals.forEach((x, i) => v.setFloat32(i * 4, x, le));
    const r = await readTiff(buildTiff([{ tags: base(W, H, 3, 32, { 339: [3, [3, 3, 3]] }), blocks: [f32] }], { le }));
    t.ok(r.float && r.samples instanceof Float32Array && near(r.samples, Float32Array.from(vals), 0), `float 32-bit ${le ? 'LE' : 'BE'}`);
    // predictor 3 (Adobe TN3): byte planes, most significant first, then byte differences with the pixel stride
    const fp = new Uint8Array(f32.length), rowB = W * 3 * 4, wc = W * 3;
    for (let y = 0; y < H; y++) {
      for (let k = 0; k < wc; k++) for (let j = 0; j < 4; j++) { const be = [3, 2, 1, 0][j]; fp[y * rowB + j * wc + k] = new Uint8Array(Float32Array.of(vals[y * wc + k]).buffer)[be]; }
      for (let i = rowB - 1; i >= 3; i--) fp[y * rowB + i] = (fp[y * rowB + i] - fp[y * rowB + i - 3]) & 255;
    }
    const r3 = await readTiff(buildTiff([{ tags: base(W, H, 3, 32, { 259: [3, [8]], 317: [3, [3]], 339: [3, [3, 3, 3]] }), blocks: [zlib.deflateSync(fp)] }], { le }));
    t.ok(near(r3.samples, Float32Array.from(vals), 0), `float 32-bit with predictor 3 and Deflate, ${le ? 'LE' : 'BE'} file`);
    const f64 = new Uint8Array(vals.length * 8), v64 = new DataView(f64.buffer); vals.forEach((x, i) => v64.setFloat64(i * 8, x, le));
    t.ok(near((await readTiff(buildTiff([{ tags: base(W, H, 3, 64, { 339: [3, [3, 3, 3]] }), blocks: [f64] }], { le }))).samples, Float32Array.from(vals), 0), `float 64-bit ${le ? 'LE' : 'BE'} (as 32-bit)`);
  }
  { // half floats, 32-bit integers, signed 16-bit
    const halfs = [0x3c00, 0xc000, 0x3555, 0x0001, 0x7c00, 0x0000], expect = [1, -2, 0.333251953125, 2 ** -24, Infinity, 0];
    const r = await readTiff(buildTiff([{ tags: base(6, 1, 1, 16, { 339: [3, [3]] }), blocks: [bytes16(halfs, true)] }]));
    t.ok(same(Array.from(r.samples), expect), 'float 16-bit (half) values');
    const u32 = new Uint8Array(12), d = new DataView(u32.buffer); d.setUint32(0, 0, true); d.setUint32(4, 0xffffffff, true); d.setUint32(8, 0x80000000, true);
    const r2 = await readTiff(buildTiff([{ tags: base(3, 1, 1, 32), blocks: [u32] }]));
    t.ok(r2.samples instanceof Float32Array && r2.samples[0] === 0 && r2.samples[1] === 1 && Math.abs(r2.samples[2] - 0.5) < 1e-6, '32-bit integers as 0..1 floats');
    const r3 = await readTiff(buildTiff([{ tags: base(3, 1, 1, 16, { 339: [3, [2]] }), blocks: [bytes16([0x8000, 0xffff, 0x7fff], true)] }]));
    t.ok(r3.signed && same(Array.from(r3.samples), [0, 0x7fff, 0xffff]), 'signed 16-bit shifted so the most negative is 0');
  }
  { // YCbCr 2 x 2 subsampled, uncompressed
    const units = [[10, 20, 30, 40, 128, 128], [50, 60, 70, 80, 128, 200]], blk = Uint8Array.from(units.flat());
    const r = await readTiff(buildTiff([{ tags: base(4, 2, 3, 8, { 262: [3, [6]], 530: [3, [2, 2]] }), blocks: [blk] }]));
    const px = (x, y) => Array.from(r.samples.subarray((y * 4 + x) * 3, (y * 4 + x) * 3 + 3));
    t.ok(r.photometric === 'rgb' && same(px(0, 0), [10, 10, 10]) && same(px(1, 1), [40, 40, 40]) && same(px(2, 0), [151, 0, 50]) && same(px(3, 1), [181, 29, 80]), 'YCbCr 4:2:0 to RGB');
  }
  { // pages: 3 full pages and a reduced-resolution one; BigTIFF; Photoshop profile; EXIF sub-directory; orientation
    const pg = k => ({ tags: base(4, 2, 1, 8), blocks: [new Uint8Array(8).fill(k * 10)] });
    const f = buildTiff([pg(1), { ...pg(9), tags: { ...base(2, 1, 1, 8), 254: [4, [1]] }, blocks: [new Uint8Array(2)] }, pg(2), pg(3)]);
    const r = await readTiff(f), r3 = await readTiff(f, { page: 2 }), rx = await readTiff(f, { page: 99 });
    t.ok(r.pages === 3 && r.samples[0] === 10 && r3.samples[0] === 30 && r3.page === 2 && rx.samples[0] === 30, 'three pages (reduced-size page skipped), page option, past the end gives the last');
    const big = buildTiff([pg(4), pg(5)], { big: true, le: false });
    const rb = await readTiff(big), rb2 = await readTiff(big, { page: 1 });
    t.ok(rb.samples[0] === 40 && rb2.samples[0] === 50 && rb.pages === 2, 'BigTIFF (big-endian) pages');
    const icc = Uint8Array.from({ length: 33 }, (_, i) => i + 1), name = [0, 0];
    const res = Uint8Array.from([...Buffer.from('8BIM'), 0x03, 0xed, ...name, 0, 0, 0, 2, 1, 2, ...Buffer.from('8BIM'), 0x04, 0x0f, ...name, 0, 0, 0, 33, ...icc, 0]);
    t.ok(same((await readTiff(buildTiff([{ tags: { ...base(4, 2, 1, 8), 34377: [7, res] }, blocks: [new Uint8Array(8)] }]))).icc, icc), 'ICC profile from Photoshop resources (tag 34377)');
    const ex = buildTiff([{ tags: { ...base(4, 2, 1, 8), 271: [2, 'Nikon'], 274: [3, [6]], 34665: [4, 'ifd:1'], 34853: [4, 'ifd:2'] }, blocks: [new Uint8Array(8)] },
      { sub: true, tags: { 0x8827: [3, [800]], 0x9003: [2, '2020:01:02 03:04:05'], 0x927c: [7, [1, 2, 3, 4, 5, 6]] } },
      { sub: true, tags: { 0: [1, [2, 3, 0, 0]], 1: [2, 'S'], 2: [5, [10, 1, 20, 1, 30, 1]], 3: [2, 'E'], 4: [5, [100, 1, 0, 1, 0, 1]] } }]);
    const re = await readTiff(ex), xe = parseExif(re.exif);
    t.ok(re.orientation === 6 && xe.make === 'Nikon' && xe.iso === 800 && xe.dateTimeOriginal === '2020:01:02 03:04:05' && xe.hasGps && xe.gps.lat < -10 && xe.gps.lon > 99 && !xe.hasMakerNote && xe.orientation === 6,
      'EXIF and GPS directories of a TIFF as one block (maker note left out), orientation 6');
  }
  // 6. libtiff files through UTIF (and this module's own LZW)
  {
    const lzw = await readTiff(b64(LIBTIFF.lzw)), g = Array.from({ length: 96 * 12 }, (_, i) => { const x = i % 96, y = (i / 96) | 0; return (x * x * 7 + y * 31 + (x >> 3) * y) & 255; });
    t.ok(lzw.compression === 5 && same(lzw.samples, g), 'libtiff LZW strip (codes up to 11 bits)');
    const rgb = (x, y) => [x * 8, y * 8, (x + y) * 4];
    const err = r => { let mx = 0; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) rgb(x, y).forEach((e, c) => { mx = Math.max(mx, Math.abs(r.samples[(y * 16 + x) * 3 + c] - e)); }); return mx; };
    const j = await readTiff(b64(LIBTIFF.jpeg)), jy = await readTiff(b64(LIBTIFF.jpegycc));
    t.ok(j.compression === 7 && j.photometric === 'rgb' && err(j) <= 2, 'libtiff JPEG with RGB colours (no YCbCr guess)');
    t.ok(jy.compression === 7 && jy.photometric === 'rgb' && err(jy) <= 6, 'libtiff JPEG with YCbCr colours turned into RGB');
    const g4 = await readTiff(b64(LIBTIFF.g4)), bw = Array.from({ length: 64 * 16 }, (_, i) => { const x = i % 64, y = (i / 64) | 0; return ((x >> 3) + (y >> 3)) & 1 || x === y * 4 ? 1 : 0; });
    t.ok(g4.compression === 4 && g4.bits === 1 && same(g4.samples, bw), 'libtiff CCITT G4 1-bit');
  }
  { // LZW on its own: round trips (a long run forces table resets), the KwKwK case, empty input, cut strips stop
    const cases = [new Uint8Array(0), Uint8Array.of(7), Uint8Array.of(1, 1, 1, 1, 1, 1), Uint8Array.from(pic(20000, 255, 2)), new Uint8Array(70000).fill(3), Uint8Array.from({ length: 50000 }, (_, i) => (i * i) >> 3 & 255)];
    t.ok(cases.every(c => { const e = lzwEncode(c), d = lzwDecode(e, c.length); return d.n === c.length && same(d.out, c); }), 'LZW round trips (empty, KwKwK runs, random, long runs with table resets)');
    const c = Uint8Array.from(pic(5000, 255, 8)), e = lzwEncode(c), half = lzwDecode(e.subarray(0, e.length >> 1), c.length);
    t.ok(half.n > 1000 && half.n < c.length && same(half.out.subarray(0, half.n), c.subarray(0, half.n)), 'LZW strip cut in half: the first part decoded, then it stops');
  }
  // 7. damage, loops, limits, refusals
  {
    const good = await writeTiff({ width: 40, height: 30, photometric: 'rgb', bits: 16, samples: Uint16Array.from(pic(3600, 65535, 1)), compression: 'lzw', icc: new Uint8Array(500).fill(1) });
    const good2 = await writeTiff({ width: 40, height: 30, photometric: 'gray', samples: Uint8Array.from(pic(1200, 255, 1)), compression: 'deflate' });
    const g3 = Uint8Array.from(pic(40 * 32, 255, 3)), strips = [];   // directory first, 8 Deflate strips after it: cuts lose strips
    for (let k = 0; k < 8; k++) strips.push(zlib.deflateSync(g3.subarray(k * 160, k * 160 + 160)));
    const first = buildTiff([{ tags: base(40, 32, 1, 8, { 259: [3, [8]], 278: [4, [4]] }), blocks: strips }], { ifdFirst: true });
    let bad = 0, warned = 0;
    for (const src of [good, good2, first]) {
      for (let k = 1; k < 24; k++) { const cut = Math.floor(src.length * k / 24); try { const r = await readTiff(src.subarray(0, cut)); if (r.warnings.length) warned++; } catch (e) { if (!e.friendly) bad++; } }
      let s = 99;
      for (let k = 0; k < 60; k++) { const m = src.slice(); for (let j = 0; j < 4; j++) { s = (s * 1103515245 + 12345) >>> 0; m[s % m.length] ^= 1 + (s >>> 24) % 255; } try { await readTiff(m); } catch (e) { if (!e.friendly) bad++; } }
    }
    t.ok(bad === 0 && warned > 5, 'cut and damaged files: no raw errors, damage reported as a warning');
    const loop = buildTiff([{ tags: base(2, 1, 1, 8), blocks: [new Uint8Array(2)], next: 'self' }]);
    t.ok((await readTiff(loop)).pages === 1, 'a directory pointing at itself is read once');
    t.ok(await refused(() => readTiff(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9))), 'not a TIFF: friendly error');
    const e1 = await readTiff(good, { maxPixels: 100 }).catch(e => e);
    t.ok(e1.friendly && e1.code === 'too-big', 'too many pixels for the budget: friendly too-big');
    const j2k = buildTiff([{ tags: base(2, 1, 1, 8, { 259: [3, [34712]] }), blocks: [new Uint8Array(2)] }]);
    const e2 = await readTiff(j2k).catch(e => e);
    t.ok(e2.friendly && e2.code === 'unsupported' && /compression/.test(e2.message), 'JPEG 2000 compression: friendly unsupported');
    const e3 = await readTiff(buildTiff([{ tags: { ...base(2, 1, 3, 8), 258: [3, [8, 8, 16]] }, blocks: [new Uint8Array(8)] }])).catch(e => e);
    t.ok(e3.friendly && e3.code === 'unsupported', 'mixed bits per channel: friendly unsupported');
    t.ok(same((await readTiff(new Blob([good2]))).samples, (await readTiff(good2)).samples), 'a Blob is read like bytes');
  }
  // 8. big files given as a Blob (a File) are read piece by piece and never whole
  t.ok(twice.n > 150 && !twice.diffs.length, `all ${twice.n} files above read again as big Blobs, piece by piece: the same pictures, metadata and refusals${twice.diffs.length ? ' — ' + twice.diffs.join('; ') : ''}`);
  {
    const s = Uint8Array.from(pic(64 * 48 * 3, 255, 21)), f = await writeTiff({ width: 64, height: 48, photometric: 'rgb', samples: s, compression: 'none', icc: new Uint8Array(3000).fill(5) });
    const huge = new Counted(f, 5e9), r = await readTiffOnce(huge);
    t.ok(same(r.samples, s) && r.icc.length === 3000 && huge.read < f.length + 4096 && huge.calls <= 6, `a "5 GB" TIFF: its picture read with ${huge.calls} reads of ${huge.read} bytes in all, never the whole file`);
    const tooBig = new Counted(buildTiff([{ tags: base(100000, 100000, 3, 8), blocks: [new Uint8Array(16)] }]), 5e9), e = await readTiffOnce(tooBig).catch(x => x);
    t.ok(e.friendly && e.code === 'too-big' && tooBig.read < 4096, `a 100000 x 100000 picture refused as too big after reading ${tooBig.read} bytes`);
    const W2 = 300, H2 = 200, s2 = Uint16Array.from(pic(W2 * H2 * 3, 65535, 22)), f2 = await writeTiff({ width: W2, height: H2, photometric: 'rgb', bits: 16, samples: s2, compression: 'none' });
    const many = new Counted(f2), r2 = await readTiffOnce(many, { wholeBelow: 0 });
    t.ok(same(r2.samples, s2) && many.calls <= 6, `${Math.ceil(H2 / Math.floor(65536 / (W2 * 6)))} strips one after another come in one window (${many.calls} reads in all)`);
    const layers = new Counted(buildTiff([{ tags: { ...base(4, 2, 1, 8), 37724: [7, new Uint8Array(1 << 20).fill(7)] }, blocks: [Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8)] }]));
    const r3 = await readTiffOnce(layers, { wholeBelow: 0 });
    t.ok(same(r3.samples, [1, 2, 3, 4, 5, 6, 7, 8]) && layers.read < 4096, `Photoshop layer data (tag 37724, 1 MB) not read: ${layers.read} bytes in all`);
  }
}
