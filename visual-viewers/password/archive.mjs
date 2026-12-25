// MIT License. Copyright (c) HMP Web contributors.
// Password-protected RAR and 7-Zip archives for the shared password gate (gate.mjs): same three steps as zip.mjs -
// inspectArchive (is it protected?), unlockArchive (does the password fit? the format's own check decides), decryptArchive (rebuild an ordinary
// stored ZIP of the plain files, which the normal archive / comic viewers open). The original file is never changed.
import { openArchive, archiveKind, ArchiveError, MAX_UNPACKED } from '../archive/open.mjs?v=cdc8d198';
import { zipBlob, crc32 } from '../office-region/zip-build.mjs?v=36bc7e2a';
import { SPILL_MIN, opfsAvailable } from '../opfs-temp.mjs';
import { PwError } from './ooxml.mjs?v=de6990de';
const fail = e => { if (e?.name === 'AbortError' || e instanceof PwError) return e; return new PwError(e instanceof ArchiveError ? (e.code === 'too-big' ? 'too-big-unpacked' : e.code === 'no-disk' ? 'no-disk' : e.code === 'unsupported' || e.code === 'window-too-big' ? 'unsupported-pack' : 'corrupt') : 'corrupt'); };
// a big member / solid run (over MAX_UNPACKED unpacked) is unpacked as a stream into disk temp files by the archive reader (archive/spill.mjs); not enough free disk -> 'no-disk'
// -> {kind} when the archive needs a password, else null (not protected, or not something this path can say anything about)
export async function inspectArchive(file, signal) {
  const kind = await archiveKind(file); if (kind !== 'rar' && kind !== '7z') return null;
  try { const a = await openArchive(file, { signal, allowBig: true }); return a.encrypted ? { kind } : null; }
  catch (e) { if (e?.name === 'AbortError') throw e; return e?.code === 'password-needed' ? { kind } : null; }
}
// -> {arc} or null for a wrong password
export async function unlockArchive(file, ctx, pw, signal) {
  try { return { arc: await openArchive(file, { password: pw, signal, allowBig: true }) }; }
  catch (e) { if (e?.code === 'wrong-password') return null; throw fail(e); }
}
export async function decryptArchive(file, ctx, unlock, { signal, onProgress, temp } = {}) {
  const arc = unlock.arc, rows = [], files = arc.entries.filter(e => !e.dir); let total = 0, done = 0;
  for (const e of files) total += e.size;
  // With a disk temp scope each member is unpacked, written to a temp file and freed, so only the largest member (or solid run) is in memory; without it the old total cap applies.
  const spill = !!temp && opfsAvailable() && total > SPILL_MIN; if (spill) arc.setTemp?.(temp);
  if (!spill && total > MAX_UNPACKED) throw new PwError('too-big-unpacked');
  for (const e of arc.entries) {
    signal?.throwIfAborted();
    if (e.dir) continue;
    if (spill && arc.bigRun?.(e.name)) { // the member (or its solid run) is over the in-memory limit: already a disk-backed file
      let data, crc = 0; try { data = await arc.blob(e.name); for (let p = 0; p < data.size; p += 4 << 20) crc = crc32(new Uint8Array(await data.slice(p, p + (4 << 20)).arrayBuffer()), crc); } catch (x) { throw fail(x); }
      rows.push({ name: e.name, data, method: 0, usize: data.size, checksum: crc }); done += e.size; onProgress?.(total ? done / total : 1); continue;
    }
    let d; try { d = await arc.read(e.name); } catch (x) { throw fail(x); }
    let data = null;
    if (spill && d.length > 1 << 20) { const s = await temp.sink(d.length); if (s) { await s.write(d); data = await s.finish(); } } // freed as soon as it is on disk
    data ||= new Blob([d]);
    const crc = crc32(d), usize = d.length; d = null; // a Blob / disk file per member: the unpacked bytes are freed at once
    rows.push({ name: e.name, data, method: 0, usize, checksum: crc }); done += e.size; onProgress?.(total ? done / total : 1);
  }
  try { return zipBlob(rows, 2 ** 32 - 1, { type: 'application/zip' }); } catch { throw new PwError('too-big-zip'); } // the rebuilt zip has no ZIP64: 4 GiB at most
}
