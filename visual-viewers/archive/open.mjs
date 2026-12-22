// MIT License. Copyright (c) HMP Web contributors.
// ONE entry point for RAR and 7-Zip archives (and ZIP through the existing reader): sniff the format, open it, hand out entries.
// -> {kind:'rar'|'7z'|'zip', encrypted, entries:[{name,size,dir}], read(name) -> Uint8Array, blob(name, type) -> Blob}. Throws ArchiveError.
import { ArchiveError, readBytes } from './common.mjs?v=12678b62';
import { openRar, rarVersion } from './rar.mjs?v=910fe579';
import { openSevenZip, isSevenZip } from './sevenzip.mjs?v=15cd08df';
export { ArchiveError, MAX_UNPACKED } from './common.mjs?v=12678b62';
export const archiveKind = async file => { if (file.size < 8) return null; const h = await readBytes(file, 0, 4); if (h[0] === 0x52 && h[1] === 0x61 && await rarVersion(file)) return 'rar'; if (h[0] === 0x37 && h[1] === 0x7a && await isSevenZip(file)) return '7z'; if (h[0] === 0x50 && h[1] === 0x4b) return 'zip'; return null; };
export async function openArchive(file, { password = null, signal } = {}) {
  const kind = await archiveKind(file);
  if (kind === 'rar') {
    const a = await openRar(file, { password, signal }), idx = new Map(a.entries.map((e, i) => [e.name, i]));
    const read = async n => { const i = idx.get(n); if (i === undefined) throw new ArchiveError('corrupt'); return a.readEntry(i, signal); };
    return { kind, encrypted: a.encrypted, entries: a.entries.map(e => ({ name: e.name, size: e.size, dir: e.dir })), read, blob: async (n, t) => { const s = a.stored(idx.get(n)); return s ? file.slice(s.at, s.at + s.len, t || '') : new Blob([await read(n)], { type: t || '' }); } };
  }
  if (kind === '7z') {
    const a = await openSevenZip(file, { password, signal }); const idx = new Map(a.entries.map((e, i) => [e.name, i])); let cur = -1, buf = null;
    const read = async n => {
      const e = a.entries[idx.get(n)]; if (!e) throw new ArchiveError('corrupt'); if (e.folder < 0) return new Uint8Array(0);
      if (cur !== e.folder) { buf = null; buf = await a.readFolder(e.folder, signal); cur = e.folder; }
      return buf.subarray(e.offset, e.offset + e.size); // a view of the unpacked folder: copy it if you keep it
    };
    return { kind, encrypted: a.encrypted, entries: a.entries.map(e => ({ name: e.name, size: e.size, dir: e.dir })), read, blob: async (n, t) => new Blob([await read(n)], { type: t || '' }) };
  }
  if (kind === 'zip') {
    const { openZipArchive } = await import('../ebook/archive.mjs?v=4c4c56c3');
    const z = await openZipArchive(file, { signal });
    return { kind, encrypted: false, entries: z.entries.map(e => ({ name: e.name, size: e.size, dir: false })), read: async n => new Uint8Array(await (await z.blob(n)).arrayBuffer()), blob: (n, t) => z.blob(n, t) };
  }
  throw new ArchiveError('corrupt');
}
