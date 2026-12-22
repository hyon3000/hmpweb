// MIT License. Copyright (c) HMP Web contributors.
// Random-access ZIP member reader for e-books and comics (EPUB, CBZ, FB2.ZIP). Built on the ONE shared central-directory parser
// (office-region/zip-core.mjs) and the ONE inflate wrapper (office-region/flate.mjs). Only the central directory (a few bytes per
// member) is held; a member is read with Blob.slice() when asked for, so a multi-gigabyte archive opens by reading its tail only.
import { readCentralDirectory, readZipRange, u16, u32 } from '../office-region/zip-core.mjs?v=f42637e0';
import { inflate } from '../office-region/flate.mjs?v=7806cbf2';

export class BookError extends Error { constructor(code, message) { super(message || code); this.name = 'BookError'; this.code = code; } }
const MAX_MEMBER = 256 * 1024 * 1024; // a single member larger than this is never inflated into memory

export const looksLikeZip = async file => { if (file.size < 22) return false; const h = new Uint8Array(await file.slice(0, 4).arrayBuffer()); return h[0] === 0x50 && h[1] === 0x4b && (h[2] === 3 || h[2] === 5 || h[2] === 7); };

export async function openZipBook(file, { signal } = {}) {
  let cd;
  try { cd = await readCentralDirectory(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; throw new BookError('corrupt', 'This archive looks damaged or incomplete.'); }
  const map = new Map(), lower = new Map(), names = [];
  for (const e of cd.entries) {
    if (e.name.endsWith('/')) continue;
    const name = e.name.replace(/\\/g, '/');
    if (!map.has(name)) { map.set(name, e); names.push(name); if (!lower.has(name.toLowerCase())) lower.set(name.toLowerCase(), name); }
  }
  cd.cd = null; // the raw central directory is not needed any more
  const find = n => { if (map.has(n)) return n; const d = safeDecode(n); if (map.has(d)) return d; return lower.get(n.toLowerCase()) ?? lower.get(d.toLowerCase()) ?? null; };
  async function raw(name, max = MAX_MEMBER) {
    const key = find(name); if (key == null) throw new BookError('missing', 'A part of this book is missing.');
    const e = map.get(key);
    if (e.flags & 1) throw new BookError('encrypted', 'This file is protected with a password.');
    if (e.method !== 0 && e.method !== 8) throw new BookError('unsupported', 'This archive uses a compression method that is not supported.');
    if (e.usize > max) throw new BookError('too-big', 'A part of this book is too large to show.');
    const h = await readZipRange(file, e.lho, 30, signal);
    if (u32(h, 0) !== 0x04034b50) throw new BookError('corrupt', 'This archive looks damaged.');
    const start = e.lho + 30 + u16(h, 26) + u16(h, 28);
    if (start + e.csize > file.size) throw new BookError('corrupt', 'This archive looks damaged or incomplete.');
    return { e, start };
  }
  async function bytes(name, max = MAX_MEMBER) {
    const { e, start } = await raw(name, max);
    const data = new Uint8Array(await file.slice(start, start + e.csize).arrayBuffer());
    signal?.throwIfAborted();
    if (e.method === 0) return data;
    try { return await inflate(data, { raw: true, max: Math.min(max, e.usize + 16) }); } catch (err) { if (err?.code === 'too-big') throw new BookError('too-big', 'A part of this book is too large to show.'); throw new BookError('corrupt', 'This archive looks damaged.'); }
  }
  // Stored (uncompressed) members can be shown straight from the file with no copy at all.
  async function blob(name, type = '', max = MAX_MEMBER) {
    const { e, start } = await raw(name, max);
    if (e.method === 0) return file.slice(start, start + e.csize, type);
    return new Blob([await bytes(name, max)], { type });
  }
  // The first `n` bytes of a member (stops reading as soon as it has them): lets a book with one gigantic chapter still show its beginning.
  async function head(name, n) {
    const { e, start } = await raw(name, Infinity);
    if (e.method === 0) return new Uint8Array(await file.slice(start, start + Math.min(n, e.csize)).arrayBuffer());
    const rd = file.slice(start, start + e.csize).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = []; let got = 0;
    try { while (got < n) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; } } catch { /* a damaged tail: keep what was read */ } finally { rd.cancel().catch(() => { }); }
    const out = new Uint8Array(Math.min(got, n)); let o = 0; for (const p of parts) { const t = p.subarray(0, Math.min(p.length, out.length - o)); out.set(t, o); o += t.length; if (o >= out.length) break; }
    return out;
  }
  const sizeOf = name => { const k = find(name); return k == null ? -1 : map.get(k).usize; };
  return { names, has: n => find(n) != null, find, bytes, blob, head, sizeOf, count: names.length };
}
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }

// ---- shared helpers for the format readers ----
export function resolvePath(base, href) {
  let h = String(href ?? '').split('#')[0].split('?')[0];
  if (!h) return base;
  try { h = decodeURIComponent(h); } catch { /* keep */ }
  const parts = h.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const seg of h.split('/')) { if (seg === '' || seg === '.') continue; if (seg === '..') parts.pop(); else parts.push(seg); }
  return parts.join('/');
}
export const naturalCompare = (a, b) => {
  const ax = a.toLowerCase().match(/\d+|\D+/g) || [], bx = b.toLowerCase().match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.min(ax.length, bx.length); i++) {
    const x = ax[i], y = bx[i];
    if (x === y) continue;
    const nx = /^\d/.test(x), ny = /^\d/.test(y);
    if (nx && ny) { const d = parseInt(x, 10) - parseInt(y, 10); if (d) return d; if (x.length !== y.length) return x.length - y.length; }
    else return x < y ? -1 : 1;
  }
  return ax.length - bx.length;
};
