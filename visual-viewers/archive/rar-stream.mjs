// MIT License. Copyright (c) HMP Web contributors.
// Streaming driver for the RAR decoders (rar5-lz.mjs core5, rar3-lz.mjs core3): decodes the compressed files of one solid run one after another into a SLIDING
// window (dictionary size + slack, never the whole run) and hands the finished bytes out in chunks. Filters (delta / x86 / ARM / RAR VM) are applied to the
// finished bytes on the way out, so the window keeps the unfiltered bytes the dictionary needs. Memory: window + one packed chunk + one filter block (<= 4 MiB).
import { ArchiveError } from './common.mjs?v=8eefb130';
import { IN_MARGIN } from './rar5-lz.mjs?v=d3094481';
const MIB = 1 << 20, MAX_WINDOW = 1024 * MIB, MAX_BLOCK = 4 * MIB, GAP = 65536; // GAP: a match started before the soft limit always fits (matches are far shorter)
export const tune = { slack: 16 * MIB, maxDict: Infinity }; // tests only: a small window makes small fixtures slide it
export const planWindow = (dict, total) => {
  const W = Math.max(GAP, Math.min(dict, tune.maxDict, total)); if (W > MAX_WINDOW) throw new ArchiveError('window-too-big');
  const B = Math.min(total, W + Math.max(tune.slack, W >>> 2)); return { W, B };
};
// files: [{size, packed() -> async iterable of the file's (decrypted) packed bytes}]; makeCore(io, k) -> the decoder generator of file k;
// takeFilters(io) -> filters recorded since the last call: [{start (absolute), len, apply(bytes, offsetInFile) -> bytes}].
// Yields the unpacked bytes (filters applied) of file 0, then file 1, ... A chunk is valid until the next one is asked for.
export async function* runStream({ files, makeCore, takeFilters, dict, signal }) {
  let total = 0; for (const f of files) total += f.size;
  const { W, B } = planWindow(dict, total); let win; try { win = new Uint8Array(B); } catch { throw new ArchiveError('window-too-big'); }
  const lim = B >= total ? Infinity : B - GAP; let base = 0, emitted = 0, startAbs = 0; const queue = [];
  const add = list => { for (const q of list) { if (q.len > MAX_BLOCK) throw new ArchiveError('corrupt'); let i = queue.length; while (i > 0 && queue[i - 1].start > q.start) i--; queue.splice(i, 0, q); } };
  // finished output of the file [startAbs, endAbs) up to absolute position `avail`, in order; a filter block waits until all of it is there
  const pieces = function* (avail, endAbs) {
    for (;;) {
      const q = queue[0], rawEnd = q && q.start < endAbs ? Math.min(avail, q.start) : avail;
      if (q && q.start < emitted) throw new ArchiveError('unsupported'); // overlapping filter blocks
      if (rawEnd > emitted) { yield win.subarray(emitted - base, rawEnd - base); emitted = rawEnd; }
      if (!q || q.start >= endAbs || q.start >= avail) return;
      const qe = Math.min(q.start + q.len, endAbs); if (qe > avail) return;
      yield q.apply(win.slice(q.start - base, qe - base), q.start - startAbs); emitted = qe; queue.shift();
    }
  };
  for (let k = 0; k < files.length; k++) {
    signal?.throwIfAborted();
    const f = files[k], endAbs = startAbs + f.size, pk = f.packed()[Symbol.asyncIterator]();
    const io = { buf: new Uint8Array(0), eof: false, out: win, op: startAbs - base, fileEnd: endAbs - base, lim, base, shift: 0, consumed: 0, filters: [] };
    const append = async keep => { // drop the consumed front of buf, add the next packed chunk (or mark the end)
      const rest = io.buf.subarray(keep), n = await pk.next();
      if (n.done) { io.eof = true; io.buf = rest.slice(); } else { const nb = new Uint8Array(rest.length + n.value.length); nb.set(rest); nb.set(n.value, rest.length); io.buf = nb; }
      return keep;
    };
    try {
      while (!io.eof && io.buf.length < 2 * IN_MARGIN) await append(0);
      const it = makeCore(io, k);
      for (;;) {
        const r = it.next(); if (r.done) break; signal?.throwIfAborted();
        add(takeFilters(io));
        if (r.value === 1) { io.shift = await append(io.consumed); }
        else { // the window is nearly full: hand out what is finished, then move the last W bytes (and anything still waiting for a filter) to the front
          for (const p of pieces(base + io.op, endAbs)) yield p;
          const cut = Math.min(io.op - W, emitted - base);
          if (cut > 0) { win.copyWithin(0, cut, io.op); base += cut; io.op -= cut; io.fileEnd -= cut; io.base = base; }
          else if (io.op >= lim) throw new ArchiveError('corrupt');
        }
      }
      add(takeFilters(io));
      for (const p of pieces(endAbs, endAbs)) yield p;
      if (emitted !== endAbs) throw new ArchiveError('corrupt');
    } finally { await pk.return?.(); }
    startAbs = endAbs;
  }
}
