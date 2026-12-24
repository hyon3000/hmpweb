// Minimal ZIP writer (PKZIP appnote 6.3.x subset): local headers, central directory, DEFLATE via
// CompressionStream('deflate-raw') when the browser has it, otherwise STORE. ZIP64 end records / offsets when the package needs them
// (more than 65534 entries or over 4 GiB); a single member of 4 GiB or more is refused with a friendly error (never wrapped).
import {crc32,zip64Extra,endRecords,Z32} from '../../office-region/zip-build.mjs?v=36bc7e2a';
import {deflate} from '../../office-region/flate.mjs?v=7806cbf2';
const te = new TextEncoder();
export {crc32};
const NOCOMP = new Set(['png', 'jpeg', 'jpg', 'gif']);
const hasCS = () => typeof CompressionStream !== 'undefined';   // checked at call time, the same way flate.deflate checks it
const tooBig = () => Object.assign(new Error('This document is too large to save: one of its parts is over 4 GB.'), { friendly: true, code: 'too-big' });
// Streams an async iterable of Uint8Array through raw DEFLATE, yielding compressed chunks.
export async function* deflateStream(iter) {
  const it = iter[Symbol.asyncIterator]();
  const src = new ReadableStream({ async pull(c) { const { value, done } = await it.next(); if (done) c.close(); else c.enqueue(value); } });
  const reader = src.pipeThrough(new CompressionStream('deflate-raw')).getReader();
  for (;;) { const { value, done } = await reader.read(); if (done) return; yield value; }
}
// entries: [{name, data, store?}] where data is Uint8Array | string | Blob | () => AsyncIterable<Uint8Array|string>; store:true keeps it uncompressed (e.g. HWPX mimetype).
// Returns an async generator of chunks. Small entries are held in memory one at a time; iterable entries are
// streamed (CRC and DEFLATE incrementally, sizes in a data descriptor) so memory stays O(chunk).
export async function* zipChunks(entries) {
  const central = [];
  let offset = 0;
  const dosTime = 0, dosDate = (46 << 9) | (1 << 5) | 1; // 2026-01-01, fixed so output is reproducible
  for (const e of entries) {
    const name = te.encode(e.name);
    let data = e.data;
    if (typeof data === 'function' && !hasCS()) { const parts = []; for await (const c of data()) parts.push(typeof c === 'string' ? te.encode(c) : c); data = new Blob(parts); data = new Uint8Array(await data.arrayBuffer()); }
    if (typeof data === 'function' && e.store) {   // stored, streamed: one pass for the CRC and size, one pass to write; nothing is held and nothing is deflated (pictures)
      let crc = 0, size = 0;
      for await (const c of data()) { const b = typeof c === 'string' ? te.encode(c) : c; crc = crc32(b, crc); size += b.length; }
      if (size >= Z32) throw tooBig();
      const lh = new Uint8Array(30 + name.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
      v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true); v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true); v.setUint16(26, name.length, true);
      lh.set(name, 30); yield lh;
      let sent = 0; for await (const c of data()) { const b = typeof c === 'string' ? te.encode(c) : c; sent += b.length; yield b; }
      if (sent !== size) throw new Error('A picture changed while it was being saved.');
      central.push({ name, method: 0, flags: 0x0800, crc, csize: size, size, offset });
      offset += lh.length + size;
      continue;
    }
    if (typeof data === 'function') {
      const lh = new Uint8Array(30 + name.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0808, true); v.setUint16(8, 8, true);
      v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true); v.setUint16(26, name.length, true);
      lh.set(name, 30);
      yield lh;
      let crc = 0, size = 0, csize = 0;
      const raw = (async function* () { for await (const c of data()) { const b = typeof c === 'string' ? te.encode(c) : c; crc = crc32(b, crc); size += b.length; yield b; } })();
      for await (const c of deflateStream(raw)) { csize += c.length; yield c; }
      const dd = new Uint8Array(16), d = new DataView(dd.buffer);
      d.setUint32(0, 0x08074b50, true); d.setUint32(4, crc, true); d.setUint32(8, csize, true); d.setUint32(12, size, true);
      if (size >= Z32 || csize >= Z32) throw tooBig();   // the 32-bit data descriptor would wrap
      yield dd;
      central.push({ name, method: 8, flags: 0x0808, crc, csize, size, offset });
      offset += lh.length + csize + 16;
      continue;
    }
    data = typeof data === 'string' ? te.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());   // Blob entries are read one at a time
    const ext = e.name.split('.').pop().toLowerCase();
    let comp = null;
    if (data.length >= Z32) throw tooBig();
    if (data.length > 64 && !e.store && !NOCOMP.has(ext)) comp = await deflate(data, { raw: true });
    const method = comp && comp.length < data.length ? 8 : 0, body = method ? comp : data, crc = crc32(data);
    const lh = new Uint8Array(30 + name.length), v = new DataView(lh.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, method, true);
    v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true); v.setUint32(14, crc, true);
    v.setUint32(18, body.length, true); v.setUint32(22, data.length, true); v.setUint16(26, name.length, true);
    lh.set(name, 30);
    central.push({ name, method, flags: 0x0800, crc, csize: body.length, size: data.length, offset });
    yield lh; yield body;
    offset += lh.length + body.length;
  }
  const start = offset;
  for (const c of central) {
    const z = c.offset >= Z32 ? zip64Extra([c.offset]) : null;   // sizes are < 4 GiB (checked above); only the offset can overflow
    const h = new Uint8Array(46 + c.name.length + (z ? z.length : 0)), v = new DataView(h.buffer);
    v.setUint32(0, 0x02014b50, true); v.setUint16(4, z ? 45 : 20, true); v.setUint16(6, z ? 45 : 20, true); v.setUint16(8, c.flags, true);
    v.setUint16(10, c.method, true); v.setUint16(14, dosDate, true); v.setUint32(16, c.crc, true);
    v.setUint32(20, c.csize, true); v.setUint32(24, c.size, true); v.setUint16(28, c.name.length, true);
    v.setUint32(42, z ? Z32 : c.offset, true); h.set(c.name, 46);
    if (z) { v.setUint16(30, z.length, true); h.set(z, 46 + c.name.length); }
    yield h; offset += h.length;
  }
  yield endRecords(central.length, offset - start, start);
}
export async function zipBlob(entries, type) {
  const parts = [];
  for await (const c of zipChunks(entries)) parts.push(c);
  return new Blob(parts, { type });
}
