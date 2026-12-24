// MIT License. Copyright (c) HMP Web contributors.
// Page sources for comic archives: ZIP (CBZ, through zip-reader.mjs), TAR (CBT), RAR (CBR) and 7-Zip (CB7).
// Each returns {entries:[{name,size}], blob(name,type), text(name)}; only headers are read when opening, member data when a page is shown.
import { openZipBook, BookError } from './zip-reader.mjs?v=657d68d4';
import { diskBlob, bytesToDiskBlob } from './member-source.mjs?v=466e3d3a';
import { tempScope } from '../opfs-temp.mjs';
const BIG_PAGE = 16 * 1024 * 1024; // a page above this goes through a disk file instead of memory
const U8 = new TextDecoder('utf-8');
const slice = async (f, a, z) => new Uint8Array(await f.slice(a, z).arrayBuffer());

// The last few big pages stay on disk (their blob URLs may still be on screen); older ones are removed. dispose() removes all.
function pageDisk() {
  const m = new Map();
  return {
    async get(key, make) {
      let p = m.get(key); if (!p) { p = make().catch(e => { if (e?.name === 'AbortError') throw e; return null; }); m.set(key, p); while (m.size > 8) { const k = m.keys().next().value, old = m.get(k); m.delete(k); old.then(o => o?.dispose?.(), () => { }); } }
      return (await p)?.blob || null;
    },
    dispose() { for (const p of m.values()) p.then(o => o?.dispose?.(), () => { }); m.clear(); },
  };
}
export async function openZipArchive(file, o) {
  const z = await openZipBook(file, o), disk = pageDisk(), sizes = new Map(z.names.map(n => [n, z.sizeOf(n)]));
  const blob = async (n, t) => {
    if (sizes.get(n) > BIG_PAGE) { const b = await disk.get(n, () => diskBlob(file, n, t, { signal: o?.signal }).then(d => d && { blob: d.blob, dispose: d.dispose })); if (b) return b; }
    return z.blob(n, t, 200 * 1024 * 1024); // no disk to use: the old limit applies
  };
  return { kind: 'zip', entries: z.names.map(n => ({ name: n, size: sizes.get(n) })), blob, bytes: n => z.bytes(n, 8 * 1024 * 1024), dispose: () => disk.dispose() };
}

export async function openTarArchive(file, { signal } = {}) {
  const entries = []; let pos = 0, longName = null, paxName = null;
  while (pos + 512 <= file.size && entries.length < 100000) {
    signal?.throwIfAborted();
    const h = await slice(file, pos, pos + 512); if (h.every(b => b === 0)) break;
    const field = (o, n) => { let e = o; while (e < o + n && h[e]) e++; return U8.decode(h.subarray(o, e)); };
    const size = parseInt(field(124, 12).trim() || '0', 8), type = String.fromCharCode(h[156] || 48);
    if (!Number.isFinite(size) || size < 0) throw new BookError('corrupt', 'This archive looks damaged.');
    let name = field(0, 100); if (/^ustar/.test(field(257, 6)) && field(345, 155)) name = field(345, 155) + '/' + name;
    const data = pos + 512;
    if (type === 'L') longName = U8.decode(await slice(file, data, data + Math.min(size, 4096))).replace(/\0+$/, '');
    else if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(U8.decode(await slice(file, data, data + Math.min(size, 65536)))); if (m) paxName = m[1]; }
    else if (type === '0' || type === '\0') { entries.push({ name: (paxName || longName || name).replace(/^\.\//, ''), size, at: data }); longName = paxName = null; }
    else { longName = paxName = null; }
    pos = data + Math.ceil(size / 512) * 512;
  }
  const map = new Map(entries.map(e => [e.name, e]));
  return { kind: 'tar', entries: entries.map(e => ({ name: e.name, size: e.size })), blob: async (n, t) => { const e = map.get(n); if (!e) throw new BookError('missing', 'A page is missing.'); return file.slice(e.at, e.at + e.size, t); }, bytes: async n => { const e = map.get(n); if (!e || e.size > 8e6) throw new BookError('missing', 'A page is missing.'); return slice(file, e.at, e.at + e.size); } };
}

// RAR (CBR) and 7-Zip (CB7) come from the shared archive readers (visual-viewers/archive): stored or compressed members, one member unpacked when a page is shown.
// A password-protected archive is reported (code 'encrypted'); the password gate normally unlocks it before the reader sees it.
// The friendly comic message for an archive error (a page is never shown as a raw error).
const friendly = (e, page) => {
  const c = e?.code;
  if (c === 'password-needed' || c === 'wrong-password') return new BookError('encrypted', 'This comic is protected with a password.');
  if (c === 'unsupported') return new BookError('rar-packed', 'This comic uses a packing method that cannot be opened here.');
  if (c === 'no-disk') return new BookError('no-disk', 'There is not enough free space on this device to open this big comic. Free up some space and try again.');
  if (c === 'window-too-big') return new BookError('window-too-big', 'This comic was packed in a way that needs more memory than is available here, so it cannot be opened.');
  if (c === 'too-big') return new BookError('too-big', page ? 'This page is too large to open here.' : 'This comic is too large to open here.');
  return new BookError('corrupt', page ? 'This page could not be unpacked.' : 'This archive looks damaged.');
};
const wrap = async (open, file, signal, onProgress) => {
  // A solid run over the memory limit is unpacked once, as a stream, into disk files of this scope (removed on close or when opening fails).
  const scope = tempScope(), disk = pageDisk(); let a;
  try { a = await open(file, { signal, temp: scope, onProgress }); } catch (e) {
    scope.dispose(); if (e?.name === 'AbortError') throw e; throw friendly(e, false);
  }
  if (a.encrypted) { scope.dispose(); throw new BookError('encrypted', 'This comic is protected with a password.'); }
  const map = new Map(a.entries.filter(e => !e.dir).map(e => [e.name, e])), get = async n => { if (!map.has(n)) throw new BookError('missing', 'A page is missing.'); try { return await a.read(n); } catch (e) { if (e?.name === 'AbortError') throw e; throw friendly(e, true); } };
  // A page in a big run is already a disk file (arc.blob). Any other big page is unpacked into one buffer and moved to a disk file at once so the buffer can be freed.
  const blob = async (n, t) => {
    if (!map.has(n)) throw new BookError('missing', 'A page is missing.');
    if (a.bigRun?.(n)) { try { return await a.blob(n, t); } catch (e) { if (e?.name === 'AbortError') throw e; throw friendly(e, true); } }
    if (map.get(n)?.size > BIG_PAGE) { const b = await disk.get(n, async () => { const f = await bytesToDiskBlob(scope, await get(n), t); return f && { blob: f }; }); if (b) return b; }
    return new Blob([await get(n)], { type: t || '' });
  };
  const bytes = async n => { if (a.bigRun?.(n) && map.get(n)?.size > 8e6) return new Uint8Array(await (await blob(n)).slice(0, 8e6).arrayBuffer()); return (await get(n)).subarray(0, 8e6); };
  return { kind: a.kind, packed: false, entries: [...map.values()].map(e => ({ name: e.name, size: e.size })), blob, bytes, dispose() { disk.dispose(); scope.dispose(); } };
};
export async function openRarArchive(file, { signal, onProgress } = {}) { const { openArchive } = await import('../archive/open.mjs?v=cdc8d198'); return wrap(openArchive, file, signal, onProgress); }
export const openSevenArchive = openRarArchive; // openArchive() recognises the format itself
