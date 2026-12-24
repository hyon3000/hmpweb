// MIT License. Copyright (c) HMP Web contributors.
// Puts the members of a big solid run (a 7z folder, a RAR solid run) on disk while the run is decoded ONCE as a stream: later members are then
// ready without decoding again. Members under SMALL stay in memory (up to SMALL_BUDGET in all), the others go to OPFS temp files (../opfs-temp.mjs).
import { ArchiveError } from './common.mjs?v=12678b62';
import { crc32 } from '../office-region/zip-build.mjs?v=36bc7e2a';
import { opfsAvailable } from '../opfs-temp.mjs';
const MIB = 1 << 20, SMALL = 4 * MIB, SMALL_BUDGET = 64 * MIB;
export async function diskRoom(n) { try { const e = await navigator.storage.estimate(); return !e.quota || e.quota - (e.usage || 0) > n * 1.1 + 64 * MIB; } catch { return true; } }
// What a refusal means: no OPFS at all -> the old limit ('too-big'); OPFS but not enough free space -> 'no-disk' (shown as "free some disk space").
export const refusal = () => new ArchiveError(opfsAvailable() ? 'no-disk' : 'too-big');
export async function requireRoom(temp, total) { if (!temp || !opfsAvailable()) throw new ArchiveError('too-big'); if (!(await diskRoom(total))) throw new ArchiveError('no-disk'); }
// members: [{name, size, verify?(crc) -> throws}] in stream order; chunks: async iterable of the concatenated bytes. -> Map(name -> Blob | File).
// A chunk may be a view of a decoder window: it is copied (small members) or written (disk) before the next one is asked for.
export async function spillMembers(temp, members, chunks, { signal, onProgress, type = 'application/octet-stream' } = {}) {
  const out = new Map(); let mi = 0, mem = 0, cur = null, total = 0, done = 0; for (const m of members) total += m.size;
  const begin = async () => {
    const m = members[mi]; cur = { m, got: 0, crc: 0, sink: null, parts: null };
    if (m.size <= SMALL && mem + m.size <= SMALL_BUDGET) { cur.parts = []; mem += m.size; }
    else { cur.sink = await temp.sink(m.size); if (!cur.sink) throw refusal(); }
  };
  const end = async () => {
    const { m, sink, parts } = cur; if (m.verify) await m.verify(cur.crc); else if (m.crc != null && m.crc !== cur.crc) throw new ArchiveError('corrupt');
    out.set(m.name, sink ? await sink.finish(type) : new Blob(parts, { type })); cur = null; mi++;
  };
  const skipEmpty = async () => { while (mi < members.length && members[mi].size === 0) { await begin(); await end(); } };
  const open = [];
  try {
    await skipEmpty();
    for await (const chunk of chunks) {
      signal?.throwIfAborted(); let p = 0;
      while (p < chunk.length) {
        if (mi >= members.length) { p = chunk.length; break; } // bytes after the last member (padding): ignored
        if (!cur) { await begin(); if (cur.sink) open.push(cur.sink); }
        const n = Math.min(chunk.length - p, cur.m.size - cur.got), piece = chunk.subarray(p, p + n);
        cur.crc = crc32(piece, cur.crc); cur.got += n; p += n; done += n;
        if (cur.sink) await cur.sink.write(piece); else cur.parts.push(piece.slice());
        if (cur.got === cur.m.size) { await end(); await skipEmpty(); }
      }
      onProgress?.(total ? done / total : 1);
    }
    if (mi < members.length) throw new ArchiveError('corrupt');
    return out;
  } catch (e) { for (const s of open) await s.abort().catch(() => { }); throw e; }
}
