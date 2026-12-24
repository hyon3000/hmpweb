// MIT License. Copyright (c) HMP Web contributors.
// Random access to ONE big ZIP member (a .fb2 inside .fb2.zip, a huge EPUB chapter) without ever holding it in memory.
//   memberSource(file, name, {signal, size?})  -> { size, slice(a,b)->{arrayBuffer()}, dispose() }
// A stored member is read straight from the file. A deflated member is stream-inflated (DecompressionStream) into an OPFS temp file in
// small chunks (memory stays flat) and read back with File.slice(). With no OPFS or no free space it falls back to a forward-only
// cursor over a fresh inflate stream (slow for random jumps, still O(1) memory, reads inside a sliding 8 MiB tail are free).
//   makeParts(src, start, end, partSize) -> { n, range(k) }  cuts a huge text range into windows at tag ends (</p>, <br/> ...) lazily.
import { readCentralDirectory, readZipRange, u16, u32 } from '../office-region/zip-core.mjs?v=f42637e0';
import { BookError } from './zip-reader.mjs?v=657d68d4';

const DIR = 'hmp-ebook-unpack-v1', STALE_MS = 6 * 3600 * 1000, TAIL = 8 * 1024 * 1024;

async function spillDir() {
  try { const st = globalThis.navigator?.storage; if (!st?.getDirectory) return null; return await (await st.getDirectory()).getDirectoryHandle(DIR, { create: true }); } catch { return null; }
}
async function sweepStale(dir) { // temp files left by a crashed tab
  try { for await (const [n, h] of dir.entries()) { try { if (h.kind === 'file' && Date.now() - (await h.getFile()).lastModified > STALE_MS) await dir.removeEntry(n); } catch { /* in use */ } } } catch { /* ignore */ }
}
// Inflate `openStream()` into an OPFS file. Returns a source, or null when it is not possible (the caller falls back).
export async function spillToDisk(openStream, expect, { signal, transform } = {}) {
  const dir = await spillDir(); if (!dir) return null;
  try { const e = await navigator.storage.estimate(); if (e.quota && e.quota - (e.usage || 0) < expect * 1.1 + 64 * 1024 * 1024) return null; } catch { /* unknown quota: try */ }
  await sweepStale(dir);
  const name = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)) + '.tmp';
  let fh, w, rd, ok = false;
  try {
    fh = await dir.getFileHandle(name, { create: true }); if (!fh.createWritable) return null;
    w = await fh.createWritable(); rd = openStream().getReader(); let n = 0, first = true;
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await rd.read(); if (done) break;
      const chunk = transform && first ? transform(value) : value; first = false;
      await w.write(chunk); n += chunk.length;
    }
    await w.close(); w = null; ok = true;
    const file = await fh.getFile();
    return { size: file.size, kind: 'disk', slice: (a, b) => file.slice(a, b), blob: type => file.slice(0, file.size, type || ''), async dispose() { try { await dir.removeEntry(name); } catch { /* gone */ } } };
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    if (e instanceof BookError) throw e;
    if (rd && !ok && String(e?.name) === 'TypeError') throw new BookError('corrupt', 'This archive looks damaged.'); // inflate error
    return null;
  } finally {
    try { rd?.cancel().catch(() => { }); } catch { /* ok */ }
    if (w) try { await w.abort(); } catch { /* ok */ }
    if (!ok) try { await dir.removeEntry(name); } catch { /* ok */ }
  }
}

// Forward-only reader over a re-openable stream. A jump backwards past the 8 MiB tail restarts the stream.
export function cursorSource(openStream, size) {
  let rd = null, pos = 0, tail = [], tailBytes = 0, queue = Promise.resolve();
  const close = () => { try { rd?.cancel().catch(() => { }); } catch { /* ok */ } rd = null; };
  async function get(a, b) {
    b = Math.min(b, size); if (a >= b) return new Uint8Array(0);
    const lo = tail.length ? tail[0].off : pos;
    if (!rd || a < lo) { close(); rd = openStream().getReader(); pos = 0; tail = []; tailBytes = 0; }
    const out = new Uint8Array(b - a); let got = 0;
    const take = c => { const s = Math.max(a, c.off), e = Math.min(b, c.off + c.u8.length); if (e > s) { out.set(c.u8.subarray(s - c.off, e - c.off), s - a); got += e - s; } };
    for (const c of tail) take(c);
    while (pos < b) {
      const { done, value } = await rd.read(); if (done) break;
      const c = { off: pos, u8: value }; pos += value.length; tail.push(c); tailBytes += value.length;
      while (tailBytes - tail[0].u8.length > TAIL) tailBytes -= tail.shift().u8.length;
      take(c);
    }
    return got === out.length ? out : out.subarray(0, got);
  }
  return { size, kind: 'cursor', slice: (a, b) => ({ arrayBuffer: () => { const p = queue.then(() => get(a, b)); queue = p.catch(() => { }); return p.then(u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length)); } }), dispose() { close(); tail = []; } };
}

export async function memberSource(file, name, { signal } = {}) {
  let cd;
  try { cd = await readCentralDirectory(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; throw new BookError('corrupt', 'This archive looks damaged or incomplete.'); }
  const e = cd.entries.find(x => x.name.replace(/\\/g, '/') === name); cd.cd = null;
  if (!e) throw new BookError('missing', 'A part of this book is missing.');
  if (e.flags & 1) throw new BookError('encrypted', 'This file is protected with a password.');
  if (e.method !== 0 && e.method !== 8) throw new BookError('unsupported', 'This archive uses a compression method that is not supported.');
  const h = await readZipRange(file, e.lho, 30, signal);
  if (u32(h, 0) !== 0x04034b50) throw new BookError('corrupt', 'This archive looks damaged.');
  const start = e.lho + 30 + u16(h, 26) + u16(h, 28);
  if (start + e.csize > file.size) throw new BookError('corrupt', 'This archive looks damaged or incomplete.');
  const raw = file.slice(start, start + e.csize);
  if (e.method === 0) return { size: e.csize, kind: 'stored', slice: (a, b) => raw.slice(a, b), blob: type => raw.slice(0, e.csize, type || ''), dispose() { } };
  const open = () => raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return (await spillToDisk(open, e.usize, { signal })) || cursorSource(open, e.usize);
}

// ---- windows of a huge text range ----
const CUT = /<\/(?:p|div|v|li|tr|h[1-6]|title|subtitle|text-author)>|<br\s*\/?>/i, L1 = new TextDecoder('latin1');
export function makeParts(src, start, end, partSize) {
  const n = Math.max(1, Math.ceil((end - start) / partSize)), cache = new Map();
  async function cut(k) {
    if (k <= 0) return start; if (k >= n) return end; if (cache.has(k)) return cache.get(k);
    const at = start + k * partSize; let r = at;
    for (const len of [64 * 1024, 1024 * 1024]) {
      const hi = Math.min(end, at + len), t = L1.decode(new Uint8Array(await src.slice(at, hi).arrayBuffer()));
      const m = CUT.exec(t); if (m) { r = at + m.index + m[0].length; break; }
      const gt = t.indexOf('>'); if (gt >= 0) { r = at + gt + 1; break; }
      if (hi >= end) break;
    }
    r = Math.min(r, end); cache.set(k, r); return r;
  }
  return { n, async range(k) { return [await cut(k), await cut(k + 1)]; } };
}

// A picture / font / page of ANY size as a Blob that lives on disk (or is a plain slice of the book when stored): { blob, dispose() }.
// null when no disk path exists (no OPFS, no free space): the caller then keeps its old size limit. Call dispose() when the book closes.
export async function diskBlob(file, name, type, { signal } = {}) {
  const src = await memberSource(file, name, { signal });
  if (!src.blob) { src.dispose(); return null; } // forward-only cursor: no random access, so no Blob
  return { blob: src.blob(type), dispose: () => src.dispose() };
}
// Bytes already in memory (a page unpacked by the RAR / 7-Zip reader) moved to a disk temp file in 1 MiB steps, so the buffer can be freed.
export async function bytesToDiskBlob(scope, u8, type) {
  const sink = await scope.sink(u8.length); if (!sink) return null;
  try { for (let o = 0; o < u8.length; o += 1 << 20) await sink.write(u8.subarray(o, Math.min(u8.length, o + (1 << 20)))); return await sink.finish(type || 'application/octet-stream'); }
  catch { await sink.abort(); return null; }
}
