// SPDX-License-Identifier: GPL-3.0-or-later
// Minimal ZIP reader for compressed MusicXML (.mxl). Central-directory based; entries are stored or deflated; streaming inflate
// via the platform DecompressionStream. No ZIP64. Written fresh for HMP.
import { ConvertError, BAD_FILE } from './common.js';

// reader: { size, read(offset, length) -> Promise<Uint8Array> }
export function readerOfBytes(u8) { return { size: u8.length, read: async (o, l) => u8.subarray(o, Math.min(u8.length, o + l)) }; }
export function readerOfBlob(blob) { return { size: blob.size, read: async (o, l) => new Uint8Array(await blob.slice(o, Math.min(blob.size, o + l)).arrayBuffer()) }; }

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export async function listZip(rd) {
  const tailLen = Math.min(rd.size, 65557);
  const tail = await rd.read(rd.size - tailLen, tailLen);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new ConvertError(BAD_FILE);
  const count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
  if (cdOff === 0xffffffff) throw new ConvertError(BAD_FILE);
  const cd = await rd.read(cdOff, cdSize);
  const dec = new TextDecoder();
  const out = [];
  let p = 0;
  for (let k = 0; k < count && p + 46 <= cd.length; k++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32);
    out.push({ name: dec.decode(cd.subarray(p + 46, p + 46 + nl)), method: u16(cd, p + 10), csize: u32(cd, p + 20), usize: u32(cd, p + 24), lho: u32(cd, p + 42) });
    p += 46 + nl + xl + cl;
  }
  return out;
}

// Async iterable of the uncompressed bytes of one entry.
export function entryChunks(rd, ent) {
  return (async function* () {
    const lh = await rd.read(ent.lho, 30);
    if (u32(lh, 0) !== 0x04034b50) throw new ConvertError(BAD_FILE);
    const start = ent.lho + 30 + u16(lh, 26) + u16(lh, 28);
    let pos = start; const end = start + ent.csize;
    const raw = new ReadableStream({
      async pull(c) { if (pos >= end) { c.close(); return; } const n = Math.min(1 << 20, end - pos); c.enqueue(await rd.read(pos, n)); pos += n; },
    });
    if (ent.method === 0) { const r = raw.getReader(); for (;;) { const { done, value } = await r.read(); if (done) return; yield value; } }
    if (ent.method !== 8) throw new ConvertError(BAD_FILE);
    const r = raw.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) { const { done, value } = await r.read(); if (done) return; yield value; }
  })();
}

export async function mxlRootChunks(rd) {
  const list = await listZip(rd);
  const byName = new Map(list.map(e => [e.name, e]));
  let rootName = null;
  const c = byName.get('META-INF/container.xml');
  if (c) {
    let txt = '';
    for await (const ch of entryChunks(rd, c)) txt += new TextDecoder().decode(ch);
    const m = /<rootfile\b[^>]*\bfull-path\s*=\s*["']([^"']+)["']/.exec(txt);
    if (m) rootName = m[1];
  }
  if (!rootName || !byName.has(rootName)) {
    const cand = list.find(e => /\.(musicxml|xml)$/i.test(e.name) && !/^META-INF\//i.test(e.name));
    if (!cand) throw new ConvertError(BAD_FILE);
    rootName = cand.name;
  }
  return entryChunks(rd, byName.get(rootName));
}

// Chunks of the first entry whose name matches `re` (outside META-INF); returns null when there is none.
export async function zipEntryChunks(rd, re) {
  const list = await listZip(rd);
  const e = list.find(x => re.test(x.name) && !/^META-INF\//i.test(x.name));
  return e ? entryChunks(rd, e) : null;
}
