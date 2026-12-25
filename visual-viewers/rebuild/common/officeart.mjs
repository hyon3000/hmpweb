// Office Art (Escher) records, shared by the binary Office readers (PowerPoint .ppt today; Word .doc floating pictures next).
// Clean-room, from the public MS-ODRAWING layouts. Three parts, all independent of the file format around them:
//   1. a record walk over a buffer: Rec, kids, findAll;
//   2. shape properties and anchors: parseOpt (OPT with complex properties), anchorOf, groupRect;
//   3. pictures, lazily: bstore (the FBSE list), reader (random access into a stream), blipSource (one picture, read only when asked).
// A picture is never re-encoded: the image type and its original bytes come back as they are stored (a DIB gets its 14-byte BMP header,
// a compressed metafile is inflated).
import { u16, i16, u32, i32, dibToBmp, inflate, sniffImage } from './bytes.mjs?v=2922f7f6';

// ---- 1. records --------------------------------------------------------------------------------------------------------------
/** One record header at p in buf: { ver, inst, type, len, p (data start), end, at }. Throws on a header or size outside `limit`. */
export class Rec {
  constructor(buf, p, limit) {
    if (!(p >= 0) || p + 8 > limit) throw new Error('Office Art record header');
    const v = u16(buf, p);
    this.ver = v & 15; this.inst = v >>> 4; this.type = u16(buf, p + 2); this.len = u32(buf, p + 4);
    this.p = p + 8; this.end = this.p + this.len; this.at = p;
    if (this.end > limit) throw new Error('Office Art record size');
    this.buf = buf;
  }
  data() { return this.buf.subarray(this.p, this.end); }
}
/** The child records of a container (or any record whose data is a record list). */
export function* kids(buf, rec) { for (let p = rec.p; p + 8 <= rec.end;) { const r = new Rec(buf, p, rec.end); yield r; p = r.end; } }
/** Every descendant record of `type` (containers, version 15, are entered to `maxDepth`). */
export function findAll(buf, rec, type, out = [], depth = 0, maxDepth = 8) {
  for (const r of kids(buf, rec)) { if (r.type === type) out.push(r); else if (r.ver === 15 && depth < maxDepth) findAll(buf, r, type, out, depth + 1, maxDepth); }
  return out;
}

// ---- 2. properties and anchors ------------------------------------------------------------------------------------------------
/**
 * The property table of an OPT record (0xF00B / 0xF121 / 0xF122): a Map  property id (flag bits removed) -> 32-bit value.
 * `.complex` is a Map id -> Uint8Array for the properties with complex data (the value of those is the data length); `.blip` is a Set of the
 * ids whose value is a picture index (flag bit 0x4000, e.g. pib 0x104 = a 1-based index into the BStore).
 */
export function parseOpt(buf, rec) {
  const props = new Map(), complex = new Map(), blip = new Set(), n = rec.inst, list = [];
  for (let i = 0; i < n && rec.p + i * 6 + 6 <= rec.end; i++) {
    const raw = u16(buf, rec.p + i * 6), v = u32(buf, rec.p + i * 6 + 2), id = raw & 0x3fff;
    props.set(id, v); if (raw & 0x4000) blip.add(id); if (raw & 0x8000) list.push([id, v]);
  }
  let at = rec.p + n * 6;
  for (const [id, len] of list) { if (at + len > rec.end) break; complex.set(id, buf.subarray(at, at + len)); at += len; }
  props.complex = complex; props.blip = blip;
  return props;
}
/**
 * The position record of a shape as { l, t, r, b }, or null: ChildAnchor 0xF00F (4 x int32, l t r b), the PowerPoint ClientAnchor 0xF010
 * (int32 l t r b when 16 bytes, int16 t l r b when 8), and the group child rectangle 0xF009 (l t r b). Units are the host format's own.
 * The two ClientAnchor sizes really differ in order (LibreOffice reads them the same way): only read so do the 16-byte anchors of the
 * POI deck in password/tests/fixtures put its placeholders on PowerPoint's default title-slide boxes and its picture in its own shape.
 */
export function anchorOf(buf, rec) {
  if (rec.type === 0xf00f || rec.type === 0xf009) return rec.len >= 16 ? { l: i32(buf, rec.p), t: i32(buf, rec.p + 4), r: i32(buf, rec.p + 8), b: i32(buf, rec.p + 12) } : null;
  if (rec.type === 0xf010) {
    if (rec.len >= 16) return { l: i32(buf, rec.p), t: i32(buf, rec.p + 4), r: i32(buf, rec.p + 8), b: i32(buf, rec.p + 12) };
    if (rec.len >= 8) return { t: i16(buf, rec.p), l: i16(buf, rec.p + 2), r: i16(buf, rec.p + 4), b: i16(buf, rec.p + 6) };
  }
  return null;
}
/** Shape record 0xF00A: { kind (shape type), flags, group, flipH, flipV, id }. */
export function shapeHead(buf, rec) {
  const flags = u32(buf, rec.p + 4);
  return { kind: rec.inst, flags, id: u32(buf, rec.p), group: !!(flags & 1), flipH: !!(flags & 0x40), flipV: !!(flags & 0x80) };
}
/** Picture crop of a shape (properties 0x100 top, 0x101 bottom, 0x102 left, 0x103 right, 16.16 fractions of the picture), or null when none. */
export function cropOf(props) {
  const f = (id) => ((props.get(id) ?? 0) | 0) / 65536, c = { t: f(0x100), b: f(0x101), l: f(0x102), r: f(0x103) };
  if (!(c.t || c.b || c.l || c.r) || Math.min(c.t, c.b, c.l, c.r) < 0 || c.l + c.r >= 0.99 || c.t + c.b >= 0.99) return null;
  return c;
}

// ---- 3. pictures -------------------------------------------------------------------------------------------------------------
/** BLIP record types -> [ext, mime]. (PICT, 0xF01C, is not readable here.) */
export const BLIP_TYPES = Object.freeze({
  0xf01d: ['jpeg', 'image/jpeg'], 0xf02a: ['jpeg', 'image/jpeg'], 0xf01e: ['png', 'image/png'], 0xf029: ['tiff', 'image/tiff'],
  0xf01f: ['bmp', 'image/bmp'], 0xf01a: ['emf', 'image/x-emf'], 0xf01b: ['wmf', 'image/x-wmf'],
});
/**
 * The picture store (BStore container 0xF001) as a list in picture-index order (index 1 = list[0]): an FBSE (0xF007) gives
 * { fo, size, btype, embedded }; fo = where the BLIP lives in the picture stream (the "delay" offset), size = its length, embedded = true when the
 * BLIP itself follows the FBSE inside the store (then `at` is its offset in `buf`). Empty slots are null.
 */
export function bstore(buf, store) {
  const out = [];
  for (const b of kids(buf, store)) {
    if (b.type === 0xf007) {
      const size = u32(buf, b.p + 20), fo = u32(buf, b.p + 28), nameLen = buf[b.p + 33] | 0, embedAt = b.p + 36 + nameLen;
      out.push({ fo, size, btype: buf[b.p], embedded: size > 0 && embedAt + 8 <= b.end && u16(buf, embedAt + 2) >= 0xf018 && u16(buf, embedAt + 2) <= 0xf117, at: embedAt });
    } else if (b.type >= 0xf018 && b.type <= 0xf117) out.push({ fo: -1, size: b.len + 8, embedded: true, at: b.at });
    else out.push(null);
  }
  return out;
}
/**
 * A random-access reader: { size, read(offset, length) -> Promise<Uint8Array> } over
 *   - a Blob / File:  reader(blob);
 *   - a stream of a CFB container: reader(file, { cfb, entry }). The stream's sector runs are found lazily (cfb.extents), so a picture far into
 *     a huge stream costs one pass over the chain, once, and bytes are read straight from the file in big pieces.
 * Reads are queued: one at a time. A read inside one run is returned without a copy.
 */
export function reader(file, { cfb, entry } = {}) {
  if (!cfb) return { size: file.size, read: async (o, n) => new Uint8Array(await file.slice(o, o + n).arrayBuffer()) };
  let io = Promise.resolve();
  const exclusive = (fn) => { const p = io.then(fn); io = p.catch(() => {}); return p; };
  const runs = [], gen = cfb.extents(entry)[Symbol.asyncIterator]();
  let total = 0, done = false;
  const ensure = async (upto) => { while (!done && total < upto) { const r = await gen.next(); if (r.done) done = true; else { runs.push({ s: total, o: r.value[0], n: r.value[1] }); total += r.value[1]; } } };
  const PIECE = 4194304;   // few big buffers are freed much sooner than many small ones
  return {
    size: entry.size,
    read: (fo, n) => exclusive(async () => {
      await ensure(fo + n); if (fo + n > total) throw new Error('Office Art picture range');
      let lo = 0, hi = runs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (runs[m].s <= fo) lo = m; else hi = m - 1; }
      const r0 = runs[lo];
      if (fo >= r0.s && fo + n <= r0.s + r0.n) return new Uint8Array(await file.slice(r0.o + fo - r0.s, r0.o + fo - r0.s + n).arrayBuffer());
      const out = new Uint8Array(n); let d = 0;
      for (let i = lo; d < n && i < runs.length; i++) {
        const r = runs[i], from = fo + d - r.s, take = Math.min(r.n - from, n - d);
        for (let k = 0; k < take; k += PIECE) { const m = Math.min(PIECE, take - k); out.set(new Uint8Array(await file.slice(r.o + from + k, r.o + from + k + m).arrayBuffer()), d + k); }
        d += take;
      }
      return out;
    }),
  };
}
async function decodeBlip(buf, type, inst, len, maxBytes) {   // buf = the whole BLIP record (8-byte header + len bytes)
  const skip = (inst & 1) ? 17 + 16 : 17;
  let bytes = null;
  if ([0xf01d, 0xf01e, 0xf02a, 0xf029].includes(type)) bytes = buf.subarray(8 + skip, 8 + len);   // a view: no second copy of a big picture
  else if (type === 0xf01f) bytes = dibToBmp(buf.slice(8 + skip, 8 + len));
  else if (type === 0xf01a || type === 0xf01b) {
    const h = 8 + ((inst & 1) ? 32 : 16), comp = buf[h + 32], cb = u32(buf, h + 28);
    const raw = buf.subarray(h + 34, Math.min(8 + len, h + 34 + cb));
    bytes = comp === 0 ? await inflate(raw, { max: maxBytes + 1 }) : raw.slice();
  }
  const kind = bytes && sniffImage(bytes);
  return kind && ['png', 'jpeg', 'bmp', 'gif', 'tiff', 'emf', 'wmf'].includes(kind.ext) ? bytes : null;
}
/**
 * One picture of a picture stream, read only when asked. `rd` is a reader(); `fo` the BLIP's offset in that stream (an FBSE's delay offset);
 * `maxBytes` the largest picture accepted. Returns
 *   { ext, mime, size, ready(): Promise<boolean>, read(): Promise<Uint8Array|null>, stream(): async iterable of Uint8Array }
 * ext / mime / size are set by ready() (the 8-byte header is read then); before that ext is 'jpeg'. read() gives the whole decoded picture;
 * stream() gives the same bytes in pieces (stored PNG / JPEG / TIFF are streamed straight from the file, nothing is held).
 */
export function blipSource(rd, fo, { maxBytes = 64 * 1024 * 1024, id = 'm' } = {}) {
  let info = null;
  const e = {
    id, mime: 'image/jpeg', ext: 'jpeg', pixels: 0, size: 0,
    async ready() {
      if (info === null) {
        info = false;
        try {
          if (fo + 8 > rd.size) return false;
          const h = await rd.read(fo, 8), inst = u16(h, 0) >>> 4, type = u16(h, 2), len = u32(h, 4), t = BLIP_TYPES[type];
          if (t && fo + 8 + len <= rd.size && len < maxBytes) { info = { type, inst, len, raw: type !== 0xf01f && type !== 0xf01a && type !== 0xf01b }; e.ext = t[0]; e.mime = t[1]; e.size = len; }
        } catch { /* unreadable */ }
      }
      return !!info;
    },
    async read() { if (!(await e.ready())) return null; try { return await decodeBlip(await rd.read(fo, 8 + info.len), info.type, info.inst, info.len, maxBytes); } catch { return null; } },
    async *stream() {
      if (!(await e.ready())) return;
      if (!info.raw) { const x = await e.read(); if (x) yield x; return; }
      const skip = (info.inst & 1) ? 17 + 16 : 17;
      for (let d = 8 + skip; d < 8 + info.len; d += 4194304) yield await rd.read(fo + d, Math.min(4194304, 8 + info.len - d));
    },
  };
  return e;
}
