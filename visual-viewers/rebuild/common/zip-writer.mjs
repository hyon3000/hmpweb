// Minimal ZIP writer (PKZIP appnote 6.3.x subset): local headers, central directory, DEFLATE via
// CompressionStream('deflate-raw') when the browser has it, otherwise STORE. No ZIP64 (entries < 4 GB).
const te = new TextEncoder();
let table = null;
export function crc32(b, c = 0) {
  if (!table) { table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let x = n; for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1; table[n] = x >>> 0; } }
  c = ~c >>> 0;
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  } catch { return null; }
}
const NOCOMP = new Set(['png', 'jpeg', 'jpg', 'gif']);
const HAS_CS = typeof CompressionStream !== 'undefined';
// Streams an async iterable of Uint8Array through raw DEFLATE, yielding compressed chunks.
async function* deflateStream(iter) {
  const it = iter[Symbol.asyncIterator]();
  const src = new ReadableStream({ async pull(c) { const { value, done } = await it.next(); if (done) c.close(); else c.enqueue(value); } });
  const reader = src.pipeThrough(new CompressionStream('deflate-raw')).getReader();
  for (;;) { const { value, done } = await reader.read(); if (done) return; yield value; }
}
// entries: [{name, data}] where data is Uint8Array | string | () => AsyncIterable<Uint8Array|string>.
// Returns an async generator of chunks. Small entries are held in memory one at a time; iterable entries are
// streamed (CRC and DEFLATE incrementally, sizes in a data descriptor) so memory stays O(chunk).
export async function* zipChunks(entries) {
  const central = [];
  let offset = 0;
  const dosTime = 0, dosDate = (46 << 9) | (1 << 5) | 1; // 2026-01-01, fixed so output is reproducible
  for (const e of entries) {
    const name = te.encode(e.name);
    let data = e.data;
    if (typeof data === 'function' && !HAS_CS) { const parts = []; for await (const c of data()) parts.push(typeof c === 'string' ? te.encode(c) : c); data = new Blob(parts); data = new Uint8Array(await data.arrayBuffer()); }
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
      yield dd;
      central.push({ name, method: 8, flags: 0x0808, crc, csize, size, offset });
      offset += lh.length + csize + 16;
      continue;
    }
    data = typeof data === 'string' ? te.encode(data) : data;
    const ext = e.name.split('.').pop().toLowerCase();
    let comp = null;
    if (data.length > 64 && !NOCOMP.has(ext)) comp = await deflateRaw(data);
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
    const h = new Uint8Array(46 + c.name.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, c.flags, true);
    v.setUint16(10, c.method, true); v.setUint16(14, dosDate, true); v.setUint32(16, c.crc, true);
    v.setUint32(20, c.csize, true); v.setUint32(24, c.size, true); v.setUint16(28, c.name.length, true);
    v.setUint32(42, c.offset, true); h.set(c.name, 46);
    yield h; offset += h.length;
  }
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, central.length, true); v.setUint16(10, central.length, true);
  v.setUint32(12, offset - start, true); v.setUint32(16, start, true);
  yield end;
}
export async function zipBlob(entries, type) {
  const parts = [];
  for await (const c of zipChunks(entries)) parts.push(c);
  return new Blob(parts, { type });
}
