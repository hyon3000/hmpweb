// MIT License. Copyright (c) HMP Web contributors.
// Shared helpers for the password paths that rebuild a document on DISK (opfs-temp.mjs) instead of in memory: legacy.mjs (DOC/XLS), ppt.mjs,
// hwp-pw.mjs, odf.mjs. The crypto stays where it is; this file only moves bytes: copy the original into the temp file in steps, then patch
// the decrypted stream bytes in place (same sizes, a CFB stream is addressed through its sector runs), or pipe a stream through a sink.
import { SPILL_MIN } from '../opfs-temp.mjs';
import { PwError } from './ooxml.mjs?v=327ebc30';
export { SPILL_MIN };
export const STEP = 1 << 20;
// A sink for `size` bytes, or null (no temp scope given, file below the spill size, no OPFS, no free disk) -> the caller keeps its memory path.
// spillMin lets tests lower the size above which a file goes to disk.
export async function spillSink(temp, size, spillMin = SPILL_MIN) { return temp && size > spillMin ? temp.sink(size) : null; }
export async function copyInto(sink, file, signal, onProgress) {
  for (let o = 0; o < file.size; o += 4 * STEP) {
    signal?.throwIfAborted();
    await sink.write(new Uint8Array(await file.slice(o, Math.min(file.size, o + 4 * STEP)).arrayBuffer()));
    onProgress?.(Math.min(1, (o + 4 * STEP) / file.size));
  }
}
// Positional read/write of one CFB stream through its sector runs (cfb.extents). Reads come from `file`, writes go to `sink` at the same
// file offsets (the sink holds a copy of `file`). Forward access is cheap; going back restarts the run walk.
export function streamIO(file, cfb, entry, sink) {
  let it = null, base = 0, run = null;
  const reset = () => { it = cfb.extents(entry); base = 0; run = null; };
  const advance = async () => { if (run) base += run[1]; const r = await it.next(); run = r.done ? null : r.value; return !r.done; };
  async function each(pos, n, fn) {
    if (n <= 0) return;
    if (!it || (run && pos < base)) reset();
    if (!run && !(await advance())) throw new PwError('corrupt');
    for (let done = 0; done < n;) {
      while (pos + done >= base + run[1]) if (!(await advance())) throw new PwError('corrupt');
      const o = pos + done - base, k = Math.min(n - done, run[1] - o);
      await fn(run[0] + o, done, k); done += k;
    }
  }
  return {
    size: entry.size,
    async read(pos, n) { // like subarray: shorter at the end of the stream
      n = Math.max(0, Math.min(n, entry.size - pos)); const out = new Uint8Array(n);
      await each(pos, n, async (off, at, k) => { const b = new Uint8Array(await file.slice(off, off + k).arrayBuffer()); if (b.length !== k) throw new PwError('corrupt'); out.set(b, at); });
      return out;
    },
    async write(pos, u8) { await each(pos, u8.length, (off, at, k) => sink.writeAt(off, u8.subarray(at, at + k))); },
  };
}
// A Blob view of a CFB stream (slices of the file, nothing copied). null when the stream is split into too many pieces for that to stay small.
export async function streamBlob(file, cfb, entry, maxRuns = 65536) {
  const parts = [];
  for await (const [off, len] of cfb.extents(entry)) { if (parts.length >= maxRuns) return null; parts.push(file.slice(off, off + len)); }
  return new Blob(parts);
}
