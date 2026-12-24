// MIT License. Copyright (c) HMP Web contributors.
// Shared OPFS temp files: a way to build a big result (decrypted bytes, unpacked members, a decompressed text) on DISK in small chunks
// instead of in memory, so the normal segmented viewers can open it with O(1) memory.
//   const scope = tempScope();                    // one per opened document
//   const sink = await scope.sink(expectBytes);   // null when OPFS / free space is missing -> the caller keeps its in-memory path
//   await sink.write(u8); ...; const file = await sink.finish(type);   // a disk-backed File
//   await scope.dispose();                        // on close: removes every temp file of the scope (also on abort)
// Files left by a crashed tab are swept after 6 h. Nothing here touches the original file.
const DIR = 'hmp-temp-v1', STALE_MS = 6 * 3600 * 1000;
export const SPILL_MIN = 8 * 1024 * 1024; // below this, callers keep plain memory (a spill costs more than it saves)

async function dirHandle() {
  try { const st = globalThis.navigator?.storage; if (!st?.getDirectory) return null; return await (await st.getDirectory()).getDirectoryHandle(DIR, { create: true }); } catch { return null; }
}
async function sweep(dir) {
  try { for await (const [n, h] of dir.entries()) { try { if (h.kind === 'file' && Date.now() - (await h.getFile()).lastModified > STALE_MS) await dir.removeEntry(n); } catch { /* in use */ } } } catch { /* ignore */ }
}
export function opfsAvailable() { return !!globalThis.navigator?.storage?.getDirectory; }
export function tempScope() {
  const names = [], open = []; let dir = null, swept = false;
  return {
    // -> { write(u8), writeAt(pos, u8), finish(type?) -> File, abort() } or null
    async sink(expect = 0) {
      dir ||= await dirHandle(); if (!dir) return null;
      try { const e = await navigator.storage.estimate(); if (e.quota && e.quota - (e.usage || 0) < expect * 1.1 + 64 * 1024 * 1024) return null; } catch { /* unknown quota: try */ }
      if (!swept) { swept = true; await sweep(dir); }
      const name = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + Math.random().toString(36).slice(2)) + '.tmp';
      let fh, w;
      try { fh = await dir.getFileHandle(name, { create: true }); if (!fh.createWritable) { await dir.removeEntry(name).catch(() => { }); return null; } w = await fh.createWritable(); } catch { try { await dir.removeEntry(name); } catch { /* ok */ } return null; }
      names.push(name); let done = false;
      const self = {
        write: chunk => w.write(chunk),
        writeAt: (position, chunk) => w.write({ type: 'write', position, data: chunk }), // patch bytes already written (positional; a later write() continues after it)
        async finish(type = 'application/octet-stream') { await w.close(); done = true; const f = await fh.getFile(); return new File([f], name, { type }); }, // File over the disk file (slices stay on disk)
        async abort() { if (!done) { done = true; try { await w.abort(); } catch { /* ok */ } } },
      };
      open.push(self); return self;
    },
    async dispose() { await Promise.all(open.splice(0).map(s => s.abort())); const d = dir; const list = names.splice(0); if (d) for (const n of list) { try { await d.removeEntry(n); } catch { /* gone */ } } },
  };
}
