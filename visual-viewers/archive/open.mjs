// MIT License. Copyright (c) HMP Web contributors.
// ONE entry point for RAR and 7-Zip archives (and ZIP through the existing reader): sniff the format, open it, hand out entries.
// -> {kind:'rar'|'7z'|'zip', encrypted, entries:[{name,size,dir}], read(name) -> Uint8Array, blob(name, type) -> Blob, bigRun(name), setTemp(scope)}. Throws ArchiveError.
// A member, solid run or 7z folder over MAX_UNPACKED (512 MiB unpacked) is decoded as a stream and every member of the run is written to a disk temp file
// (opfs-temp.mjs tempScope, option `temp` or arc.setTemp later; the caller disposes the scope): blob(name) then returns that disk-backed File and read(name) works
// for members up to MAX_UNPACKED. Without a scope (or without OPFS / free disk) such an archive keeps the old refusal (ArchiveError 'too-big' / 'no-disk').
// allowBig: open such an archive anyway (a scope is set later with setTemp). onProgress(0..1) reports the streaming decode.
import { ArchiveError, MAX_UNPACKED, readBytes } from './common.mjs?v=12678b62';
import { openRar, rarVersion } from './rar.mjs?v=910fe579';
import { openSevenZip, isSevenZip } from './sevenzip.mjs?v=15cd08df';
import { spillMembers, requireRoom } from './spill.mjs';
export { ArchiveError, MAX_UNPACKED, setMaxUnpackedForTests } from './common.mjs?v=12678b62';
export { tune as rarWindowTune, planWindow as rarPlanWindow } from './rar-stream.mjs'; // tests only
export const archiveKind = async file => { if (file.size < 8) return null; const h = await readBytes(file, 0, 4); if (h[0] === 0x52 && h[1] === 0x61 && await rarVersion(file)) return 'rar'; if (h[0] === 0x37 && h[1] === 0x7a && await isSevenZip(file)) return '7z'; if (h[0] === 0x50 && h[1] === 0x4b) return 'zip'; return null; };
export async function openArchive(file, { password = null, signal, temp = null, allowBig = false, onProgress } = {}) {
  const kind = await archiveKind(file); let tmp = temp; const big = !!temp || allowBig, setTemp = t => { tmp = t; };
  if (kind === 'rar') {
    const a = await openRar(file, { password, signal }), idx = new Map(a.entries.map((e, i) => [e.name, i]));
    const spilled = new Map(), runs = new Map(), planOf = n => { const i = idx.get(n); return i === undefined ? null : a.plan(i); };
    const spill = plan => { // decode the whole solid run once, as a stream, members to disk
      if (!runs.has(plan.key)) {
        const p = (async () => {
          await requireRoom(tmp, plan.total);
          for (const [k, v] of await spillMembers(tmp, a.members(plan), a.stream(plan, signal), { signal, onProgress })) spilled.set(k, v);
        })(); runs.set(plan.key, p); p.catch(() => runs.delete(plan.key));
      }
      return runs.get(plan.key);
    };
    const read = async n => {
      const i = idx.get(n); if (i === undefined) throw new ArchiveError('corrupt');
      const pl = big ? a.plan(i) : null;
      if (pl?.big) { if (a.entries[i].size > MAX_UNPACKED) throw new ArchiveError('too-big'); await spill(pl); return new Uint8Array(await spilled.get(n).arrayBuffer()); }
      return a.readEntry(i, signal);
    };
    const blob = async (n, t) => {
      const i = idx.get(n), s = a.stored(i); if (s) return file.slice(s.at, s.at + s.len, t || '');
      const pl = big ? a.plan(i) : null; if (pl?.big) { await spill(pl); const b = spilled.get(n); return t ? b.slice(0, b.size, t) : b; }
      return new Blob([await read(n)], { type: t || '' });
    };
    return { kind, encrypted: a.encrypted, entries: a.entries.map(e => ({ name: e.name, size: e.size, dir: e.dir })), read, blob, bigRun: n => !!planOf(n)?.big, setTemp };
  }
  if (kind === '7z') {
    const a = await openSevenZip(file, { password, signal, allowBig: big }); const idx = new Map(a.entries.map((e, i) => [e.name, i])); let cur = -1, buf = null;
    const spilled = new Map(), runs = new Map(), isBig = e => !!e && e.folder >= 0 && a.big(e.folder);
    const spill = e => { // decode the whole folder once, as a stream, members to disk
      if (!runs.has(e.folder)) {
        const f = e.folder, p = (async () => {
          await requireRoom(tmp, a.folderSize(f));
          const ms = a.entries.filter(x => x.folder === f && !x.dir).map(x => ({ name: x.name, size: x.size, crc: x.crc }));
          for (const [k, v] of await spillMembers(tmp, ms, a.streamFolder(f, signal), { signal, onProgress })) spilled.set(k, v);
        })(); runs.set(f, p); p.catch(() => runs.delete(f));
      }
      return runs.get(e.folder);
    };
    const read = async n => {
      const e = a.entries[idx.get(n)]; if (!e) throw new ArchiveError('corrupt'); if (e.folder < 0) return new Uint8Array(0);
      if (isBig(e)) { if (e.size > MAX_UNPACKED) throw new ArchiveError('too-big'); await spill(e); return new Uint8Array(await spilled.get(n).arrayBuffer()); }
      if (cur !== e.folder) { buf = null; buf = await a.readFolder(e.folder, signal); cur = e.folder; }
      return buf.subarray(e.offset, e.offset + e.size); // a view of the unpacked folder: copy it if you keep it
    };
    const blob = async (n, t) => { const e = a.entries[idx.get(n)]; if (isBig(e)) { await spill(e); const b = spilled.get(n); return t ? b.slice(0, b.size, t) : b; } return new Blob([await read(n)], { type: t || '' }); };
    return { kind, encrypted: a.encrypted, entries: a.entries.map(e => ({ name: e.name, size: e.size, dir: e.dir })), read, blob, bigRun: n => isBig(a.entries[idx.get(n)]), setTemp };
  }
  if (kind === 'zip') {
    const { openZipArchive } = await import('../ebook/archive.mjs?v=4c4c56c3');
    const z = await openZipArchive(file, { signal });
    return { kind, encrypted: false, entries: z.entries.map(e => ({ name: e.name, size: e.size, dir: false })), read: async n => new Uint8Array(await (await z.blob(n)).arrayBuffer()), blob: (n, t) => z.blob(n, t), bigRun: () => false, setTemp };
  }
  throw new ArchiveError('corrupt');
}
