// Rewrite a few parts of a ZIP package (docx, pptx, odt, hwpx ...) and copy every other entry byte-for-byte.
// Only the central directory is read into memory; entries are copied as Blob slices (no recompression, no big buffers).
// The central directory is parsed by the one shared ZIP64-aware parser (office-region/zip-core.mjs); output uses ZIP64 records
// only where a value does not fit the classic 16/32-bit fields.
import {crc32,zip64Extra,endRecords,Z32} from './office-region/zip-build.mjs?v=36bc7e2a';
import {readCentralDirectory} from './office-region/zip-core.mjs?v=f42637e0';
import {deflateStream} from './rebuild/common/zip-writer.mjs?v=0c7a7ca7';
import {inflate as flateInflate,deflate as flateDeflate,FlateLimit} from './office-region/flate.mjs?v=7806cbf2';
const u16 = (b, o) => b[o] | b[o + 1] << 8, u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
export {crc32};
export class ZipError extends Error {}
export async function readDirectory(file) {
  let d;
  try { d = await readCentralDirectory(file); }
  catch (e) { throw new ZipError(file.size < 22 || /EOCD missing|Invalid ZIP$/.test(e?.message || '') ? 'not a zip' : 'bad directory'); }
  const { entries, cd, cdOffset } = d;
  return { entries, cd, cdOffset, byName: new Map(entries.map(x => [x.name, x])), file };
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
  if (en.method === 8) { try { return await flateInflate(raw, { raw: true, max: maxSize }); } catch (e) { if (e instanceof FlateLimit) throw new ZipError('too large'); throw e; } }
  throw new ZipError('method');
}
// The decompressed bytes of one entry as an async iterable of chunks (nothing is held whole: a sheet of hundreds of MB passes through).
export async function* entryChunks(dir, name) {
  const en = dir.byName.get(name);
  if (!en) return;
  if (en.flags & 1) throw new ZipError('encrypted');
  const h = new Uint8Array(await dir.file.slice(en.lho, en.lho + 30).arrayBuffer());
  if (u32(h, 0) !== 0x04034b50) throw new ZipError('bad entry');
  const start = en.lho + 30 + u16(h, 26) + u16(h, 28);
  let s = dir.file.slice(start, start + en.csize).stream();
  if (en.method === 8) s = s.pipeThrough(new DecompressionStream('deflate-raw'));
  else if (en.method !== 0) throw new ZipError('method');
  const r = s.getReader();
  try { for (;;) { const { value, done } = await r.read(); if (done) return; yield value; } } finally { try { r.releaseLock(); } catch {} }
}
// Extra-field blocks of a central record without any old ZIP64 (type 1) block; a malformed tail is kept as it is.
function withoutZip64(x) {
  const keep = []; let j = 0;
  while (j + 4 <= x.length) { const len = u16(x, j + 2); if (j + 4 + len > x.length) break; if (u16(x, j) !== 1) keep.push(x.subarray(j, j + 4 + len)); j += 4 + len; }
  if (j < x.length) keep.push(x.subarray(j));
  const out = new Uint8Array(keep.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of keep) { out.set(b, o); o += b.length; }
  return out;
}
// replacements: Map(name -> Uint8Array). A name the package does not have yet is ADDED as a new entry after the existing ones
// (a picture and the like), in the order given. write(blobOrBytes) is awaited in order. Returns the number of bytes written.
export async function writePatched(dir, replacements, write, signal) {
  const order = [...dir.entries].sort((a, b) => a.lho - b.lho);
  const lhoNew = new Map(), patch = new Map(), dropped = new Set();
  let pos = 0;
  for (let i = 0; i < order.length; i++) {
    signal?.throwIfAborted();
    const en = order[i], end = i + 1 < order.length ? order[i + 1].lho : dir.cdOffset;
    const data = replacements.get(en.name);
    if (data === null) { dropped.add(en); continue; }   // null = remove the entry (a picture's media part nothing uses any more)
    lhoNew.set(en, pos);
    if (!data) { const blob = dir.file.slice(en.lho, end); await write(blob); pos += blob.size; continue; }
    if (typeof data === 'function') {   // a streamed replacement: () => async iterable of Uint8Array. Deflated as it goes, sizes and CRC in a data descriptor.
      const nameBytes = dir.cd.subarray(en.cdPos + 46, en.cdPos + 46 + new DataView(dir.cd.buffer, dir.cd.byteOffset + en.cdPos + 28, 2).getUint16(0, true));
      const method = typeof CompressionStream === 'undefined' ? 0 : 8;   // a browser without CompressionStream stores the part
      const flags = (en.flags & 0x0800) | 0x0008, head = new Uint8Array(30 + nameBytes.length), v = new DataView(head.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, flags, true); v.setUint16(8, method, true);
      v.setUint16(10, u16(dir.cd, en.cdPos + 12), true); v.setUint16(12, u16(dir.cd, en.cdPos + 14), true); v.setUint16(26, nameBytes.length, true); head.set(nameBytes, 30);
      await write(head);
      let crc = 0, usize = 0, csize = 0;
      const raw = (async function* () { for await (const c of data()) { signal?.throwIfAborted(); crc = crc32(c, crc); usize += c.length; yield c; } })();
      if (!method) { for await (const c of raw) { csize += c.length; await write(c); } }
      else for await (const c of deflateStream(raw)) { csize += c.length; await write(c); }
      if (usize >= Z32 || csize >= Z32) throw new ZipError('This part is too large to save inside the package.');
      const dd = new Uint8Array(16), dv = new DataView(dd.buffer);
      dv.setUint32(0, 0x08074b50, true); dv.setUint32(4, crc, true); dv.setUint32(8, csize, true); dv.setUint32(12, usize, true);
      await write(dd); pos += head.length + csize + 16;
      patch.set(en, { method, crc, csize, usize, flags });
      continue;
    }
    let method = 8, body = await flateDeflate(data, { raw: true });
    if (!body || body.length >= data.length) { method = 0; body = data; }
    if (data.length >= Z32) throw new ZipError('This part is too large to save inside the package.');   // never wrap the 32-bit size fields
    const nameBytes = dir.cd.subarray(en.cdPos + 46, en.cdPos + 46 + new DataView(dir.cd.buffer, dir.cd.byteOffset + en.cdPos + 28, 2).getUint16(0, true));
    const crc = crc32(data), head = new Uint8Array(30 + nameBytes.length), v = new DataView(head.buffer);
    const flags = en.flags & 0x0800, time = u16(dir.cd, en.cdPos + 12), date = u16(dir.cd, en.cdPos + 14);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, flags, true); v.setUint16(8, method, true);
    v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true); v.setUint32(18, body.length, true);
    v.setUint32(22, data.length, true); v.setUint16(26, nameBytes.length, true); v.setUint16(28, 0, true); head.set(nameBytes, 30);
    await write(head); await write(body); pos += head.length + body.length;
    patch.set(en, { method, crc, csize: body.length, usize: data.length, flags });
  }
  // New entries: UTF-8 names, today's DOS date/time, deflated unless that does not make them smaller (PNG / JPEG are stored).
  const now = new Date(), dosTime = (now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1) & 0xffff;
  const dosDate = (Math.max(0, now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate()) & 0xffff, added = [];
  for (const [name, data] of replacements) {
    if (dir.byName.has(name) || !data) continue;
    signal?.throwIfAborted();
    if (data.length >= Z32) throw new ZipError('This part is too large to save inside the package.');
    let method = 8, body = await flateDeflate(data, { raw: true });
    if (!body || body.length >= data.length) { method = 0; body = data; }
    const nameBytes = new TextEncoder().encode(name), crc = crc32(data), head = new Uint8Array(30 + nameBytes.length), v = new DataView(head.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, method, true);
    v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true); v.setUint32(14, crc, true); v.setUint32(18, body.length, true);
    v.setUint32(22, data.length, true); v.setUint16(26, nameBytes.length, true); v.setUint16(28, 0, true); head.set(nameBytes, 30);
    added.push({ nameBytes, method, crc, csize: body.length, usize: data.length, lho: pos });
    await write(head); await write(body); pos += head.length + body.length;
  }
  // Central directory in its original order, with the new offsets. A record keeps its bytes except the patched fields; it is only
  // re-laid-out when a value needs (or already had) a ZIP64 extra field.
  const cdStart = pos, recs = []; let cdLen = 0;
  for (const en of dir.entries) {
    if (dropped.has(en)) continue;
    let rec = dir.cd.slice(en.cdPos, en.cdPos + en.cdLen), dv = new DataView(rec.buffer);
    const p = patch.get(en), lho = lhoNew.get(en);
    if (p) { dv.setUint16(8, p.flags, true); dv.setUint16(10, p.method, true); dv.setUint32(16, p.crc, true); }
    const vals = [p ? p.usize : en.usize, p ? p.csize : en.csize, lho];
    // Unchanged members keep "size is in the ZIP64 extra" when their (copied) local header said so.
    const force = vals.map((x, i) => x >= Z32 || (!p && i < 2 && u32(rec, i ? 20 : 24) === Z32));
    const nl = u16(rec, 28), xl = u16(rec, 30), extra = rec.subarray(46 + nl, 46 + nl + xl), kept = withoutZip64(extra);
    if (force.some(Boolean) || kept.length !== extra.length) {
      const z = force.some(Boolean) ? zip64Extra(vals.filter((_, i) => force[i])) : new Uint8Array(0);
      if (kept.length + z.length > 65535) throw new ZipError('This document is too large to save in one package.');
      const out = new Uint8Array(rec.length - xl + kept.length + z.length);
      out.set(rec.subarray(0, 46 + nl)); out.set(kept, 46 + nl); out.set(z, 46 + nl + kept.length); out.set(rec.subarray(46 + nl + xl), 46 + nl + kept.length + z.length);
      rec = out; dv = new DataView(rec.buffer);
      dv.setUint16(30, kept.length + z.length, true);
      if (z.length && dv.getUint16(6, true) < 45) dv.setUint16(6, 45, true);
    }
    dv.setUint32(24, force[0] ? Z32 : vals[0], true); dv.setUint32(20, force[1] ? Z32 : vals[1], true); dv.setUint32(42, force[2] ? Z32 : vals[2], true);
    recs.push(rec); cdLen += rec.length;
  }
  for (const a of added) {   // central records of the new entries (a ZIP64 extra only when the entry starts past 4 GiB)
    const big = a.lho >= Z32, z = big ? zip64Extra([a.lho]) : new Uint8Array(0), rec = new Uint8Array(46 + a.nameBytes.length + z.length), dv = new DataView(rec.buffer);
    dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, big ? 45 : 20, true); dv.setUint16(6, big ? 45 : 20, true); dv.setUint16(8, 0x0800, true); dv.setUint16(10, a.method, true);
    dv.setUint16(12, dosTime, true); dv.setUint16(14, dosDate, true); dv.setUint32(16, a.crc, true); dv.setUint32(20, a.csize, true); dv.setUint32(24, a.usize, true);
    dv.setUint16(28, a.nameBytes.length, true); dv.setUint16(30, z.length, true); dv.setUint32(42, big ? Z32 : a.lho, true);
    rec.set(a.nameBytes, 46); rec.set(z, 46 + a.nameBytes.length); recs.push(rec); cdLen += rec.length;
  }
  const cdOut = new Uint8Array(cdLen); let o = 0; for (const r of recs) { cdOut.set(r, o); o += r.length; }
  const eocd = endRecords(dir.entries.length - dropped.size + added.length, cdLen, cdStart);
  await write(cdOut); await write(eocd);
  return cdStart + cdOut.length + eocd.length;
}
