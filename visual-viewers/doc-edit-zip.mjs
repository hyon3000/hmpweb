// Rewrite a few parts of a ZIP package (docx, pptx, odt, hwpx ...) and copy every other entry byte-for-byte.
// Only the central directory is read into memory; entries are copied as Blob slices (no recompression, no big buffers).
const u16 = (b, o) => b[o] | b[o + 1] << 8, u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
let table;
export function crc32(bytes) {
  if (!table) { table = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1; table[n] = c; } }
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return (c ^ -1) >>> 0;
}
export class ZipError extends Error {}
export async function readDirectory(file) {
  const tailLen = Math.min(file.size, 65557);
  const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { e = i; break; }
  if (e < 0) throw new ZipError('not a zip');
  const count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOffset = u32(tail, e + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('zip64');
  if (cdOffset + cdSize > file.size) throw new ZipError('bad directory');
  const cd = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const entries = [], dec = new TextDecoder('utf-8');
  for (let p = 0, k = 0; k < count && p + 46 <= cd.length; k++) {
    if (u32(cd, p) !== 0x02014b50) throw new ZipError('bad directory');
    const nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32);
    const en = { name: dec.decode(cd.subarray(p + 46, p + 46 + nl)), flags: u16(cd, p + 8), method: u16(cd, p + 10), crc: u32(cd, p + 16), csize: u32(cd, p + 20), usize: u32(cd, p + 24), lho: u32(cd, p + 42), cdPos: p, cdLen: 46 + nl + xl + cl };
    if (en.csize === 0xffffffff || en.usize === 0xffffffff || en.lho === 0xffffffff) throw new ZipError('zip64');
    entries.push(en); p += en.cdLen;
  }
  return { entries, cd, cdOffset, byName: new Map(entries.map(x => [x.name, x])), file };
}
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function deflate(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; }
}
export async function readEntry(dir, name, maxSize = 32 * 1024 * 1024) {
  const en = dir.byName.get(name);
  if (!en) return null;
  if (en.flags & 1) throw new ZipError('encrypted');
  if (en.usize > maxSize) throw new ZipError('too large');
  const h = new Uint8Array(await dir.file.slice(en.lho, en.lho + 30).arrayBuffer());
  if (u32(h, 0) !== 0x04034b50) throw new ZipError('bad entry');
  const start = en.lho + 30 + u16(h, 26) + u16(h, 28);
  const raw = new Uint8Array(await dir.file.slice(start, start + en.csize).arrayBuffer());
  if (en.method === 0) return raw;
  if (en.method === 8) return inflate(raw);
  throw new ZipError('method');
}
// replacements: Map(name -> Uint8Array). write(blobOrBytes) is awaited in order. Returns the number of bytes written.
export async function writePatched(dir, replacements, write, signal) {
  const order = [...dir.entries].sort((a, b) => a.lho - b.lho);
  const lhoNew = new Map(), patch = new Map();
  let pos = 0;
  for (let i = 0; i < order.length; i++) {
    signal?.throwIfAborted();
    const en = order[i], end = i + 1 < order.length ? order[i + 1].lho : dir.cdOffset;
    lhoNew.set(en, pos);
    const data = replacements.get(en.name);
    if (!data) { const blob = dir.file.slice(en.lho, end); await write(blob); pos += blob.size; continue; }
    let method = 8, body = await deflate(data);
    if (!body || body.length >= data.length) { method = 0; body = data; }
    const nameBytes = dir.cd.subarray(en.cdPos + 46, en.cdPos + 46 + new DataView(dir.cd.buffer, dir.cd.byteOffset + en.cdPos + 28, 2).getUint16(0, true));
    const crc = crc32(data), head = new Uint8Array(30 + nameBytes.length), v = new DataView(head.buffer);
    const flags = en.flags & 0x0800, time = u16(dir.cd, en.cdPos + 12), date = u16(dir.cd, en.cdPos + 14);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, flags, true); v.setUint16(8, method, true);
    v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true); v.setUint32(18, body.length, true);
    v.setUint32(22, data.length, true); v.setUint16(26, nameBytes.length, true); v.setUint16(28, 0, true); head.set(nameBytes, 30);
    await write(head); await write(body); pos += head.length + body.length;
    patch.set(en, { method, crc, csize: body.length, usize: data.length, flags });
  }
  // Central directory in its original order, with the new offsets.
  const cdStart = pos, cdOut = new Uint8Array(dir.cd.length);
  cdOut.set(dir.cd);
  const dv = new DataView(cdOut.buffer);
  for (const en of dir.entries) {
    dv.setUint32(en.cdPos + 42, lhoNew.get(en), true);
    const p = patch.get(en);
    if (p) { dv.setUint16(en.cdPos + 8, p.flags, true); dv.setUint16(en.cdPos + 10, p.method, true); dv.setUint32(en.cdPos + 16, p.crc, true); dv.setUint32(en.cdPos + 20, p.csize, true); dv.setUint32(en.cdPos + 24, p.usize, true); }
  }
  const eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, dir.entries.length, true); ev.setUint16(10, dir.entries.length, true);
  ev.setUint32(12, cdOut.length, true); ev.setUint32(16, cdStart, true);
  await write(cdOut); await write(eocd);
  return cdStart + cdOut.length + 22;
}
