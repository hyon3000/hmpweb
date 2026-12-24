// MIT License. Copyright (c) HMP Web contributors.
// RAR 5 decompressor (LZ + Huffman blocks, delta / x86 / ARM filters) written from the public description of the RAR 5 format.
// The output buffer is the dictionary: it holds the whole unpacked run (a solid archive's files one after another) or, for a big run, a sliding window
// (rar-stream.mjs moves it). The decoder is a synchronous generator so that both uses share it: it yields 1 = "I need more packed input" and 0 = "the window is
// nearly full, take the finished output" (see the io fields below); unpack5 runs it over a whole file in one go.
import { ArchiveError } from './common.mjs?v=12678b62';
import { Bits, buildHuff, decodeSym, readLengths } from './huff.mjs?v=9970d751';
const NC = 306, LDC = 16, RC = 44;
export class Rar5State {
  constructor(dcSize) { this.dc = dcSize; this.tabs = null; this.old = [0, 0, 0, 0]; this.lastLen = 0; }
}
const corrupt = () => new ArchiveError('corrupt');
export const IN_MARGIN = 16384; // bytes of packed input that must be in hand before a symbol or a block header is read (a table needs about 1.2 KB)
// io = { buf, eof, out, op, fileEnd, lim, base, shift, consumed, filters }: buf = packed input (eof: nothing follows it), out[op..fileEnd) receives the file (`lim` = soft
// end of the window, base = absolute position of out[0]); a yield asks the driver to refill buf (it sets shift = bytes dropped from its front) or to move the window.
export function* core5(io, st) {
  const out = io.out, filters = io.filters, dcSize = st.dc; const bits = new Bits(io.buf);
  let op = io.op, end = io.fileEnd, stop = Math.min(end, io.lim), inLim = io.eof ? Infinity : (io.buf.length - IN_MARGIN) * 8, blockEnd = 0, last = false, first = true;
  const reload = () => { bits.b = io.buf; bits.bp -= io.shift * 8; blockEnd -= io.shift * 8; io.shift = 0; op = io.op; end = io.fileEnd; stop = Math.min(end, io.lim); inLim = io.eof ? Infinity : (io.buf.length - IN_MARGIN) * 8; };
  const readFilterData = () => { const n = bits.read(2) + 1; let v = 0; for (let i = 0; i < n; i++) v += bits.read(8) * 2 ** (8 * i); return v; };
  outer: for (;;) {
    while (op < stop && bits.bp < inLim) {
      if (first || bits.bp >= blockEnd) {
        if (last && !first) break outer;
        first = false; bits.align(); let p = bits.bp >>> 3; const src = io.buf;
        const fl = src[p], ck = src[p + 1]; if (fl === undefined || ck === undefined) throw corrupt();
        const cnt = ((fl >> 3) & 7) + 1; let size = 0, x = 0x5a ^ fl; for (let i = 0; i < cnt; i++) { const b = src[p + 2 + i]; if (b === undefined) throw corrupt(); size += b * 2 ** (8 * i); x ^= b; }
        if ((x & 255) !== ck) throw corrupt();
        p += 2 + cnt; if (io.eof && p + size > src.length) throw corrupt();
        blockEnd = (p + size - 1) * 8 + (fl & 7) + 1; last = !!(fl & 0x40); bits.bp = p * 8;
        if (fl & 0x80) {
          const L = readLengths(bits, NC + dcSize + LDC + RC, null);
          st.tabs = { ld: buildHuff(L, 0, NC), dd: buildHuff(L, NC, dcSize), ldd: buildHuff(L, NC + dcSize, LDC), rd: buildHuff(L, NC + dcSize + LDC, RC) };
        } else if (!st.tabs) throw corrupt();
        continue;
      }
      const T = st.tabs, sym = decodeSym(bits, T.ld);
      if (sym < 256) { out[op++] = sym; continue; }
      if (sym === 256) {
        const bs = readFilterData(), bl = readFilterData(), type = bits.read(3); let ch = 0; if (type === 0) ch = bits.read(5) + 1;
        if (type > 3) throw new ArchiveError('unsupported');
        filters.push({ at: io.base + op + bs, len: bl, type, ch }); continue;
      }
      let len, dist;
      if (sym === 257) { if (!st.lastLen) continue; len = st.lastLen; dist = st.old[0]; }
      else if (sym < 262) { const i = sym - 258; dist = st.old[i]; for (let k = i; k > 0; k--) st.old[k] = st.old[k - 1]; st.old[0] = dist; len = slotLen(bits, decodeSym(bits, T.rd)); st.lastLen = len; }
      else {
        len = slotLen(bits, sym - 262); const ds = decodeSym(bits, T.dd);
        if (ds < 4) dist = ds + 1;
        else {
          const db = (ds >> 1) - 1; dist = (2 | (ds & 1)) * 2 ** db + 1;
          if (db >= 4) { if (db > 4) dist += bits.read(db - 4) * 16; dist += decodeSym(bits, T.ldd); } else dist += bits.read(db);
        }
        if (dist > 0x100) { len++; if (dist > 0x2000) { len++; if (dist > 0x40000) len++; } }
        st.old[3] = st.old[2]; st.old[2] = st.old[1]; st.old[1] = st.old[0]; st.old[0] = dist; st.lastLen = len;
      }
      if (dist > op || dist < 1) throw corrupt();
      let n = Math.min(len, end - op), s = op - dist;
      if (dist >= n) { out.copyWithin(op, s, s + n); op += n; } else for (; n > 0; n--) out[op++] = out[s++];
      if (bits.atEnd) throw corrupt();
    }
    if (op >= end) break;
    if (bits.bp >= inLim) { io.consumed = bits.bp >>> 3; io.op = op; yield 1; } else { io.op = op; yield 0; }
    reload();
  }
  io.op = op; if (op !== end) throw corrupt();
}
// Decode one file in one go: src = its (decrypted) packed bytes, out[start..end) receives the data. Returns the list of filters recorded for it.
export function unpack5(st, src, out, start, end) {
  const io = { buf: src, eof: true, out, op: start, fileEnd: end, lim: Infinity, base: 0, shift: 0, consumed: 0, filters: [] }, it = core5(io, st);
  while (!it.next().done);
  return io.filters;
}
function slotLen(bits, slot) { if (slot < 8) return slot + 2; const lb = (slot >> 2) - 1; return 2 + ((4 | (slot & 3)) << lb) + bits.read(lb); }
// Apply the recorded filters (positions are absolute in `out`; `fileStart` is where this file begins, for the x86 / ARM address bases).
export function applyFilters5(out, filters, fileStart) {
  for (const f of filters) {
    if (f.len > 0x400000 || f.at + f.len > out.length || f.at < fileStart) throw corrupt();
    const d = out.subarray(f.at, f.at + f.len), off = f.at - fileStart;
    if (f.type === 0) { const src = d.slice(), ch = f.ch; let s = 0; for (let c = 0; c < ch; c++) { let prev = 0; for (let i = c; i < d.length; i += ch) { prev = (prev - src[s++]) & 255; d[i] = prev; } } }
    else if (f.type === 1 || f.type === 2) {
      for (let i = 0; i + 4 < d.length;) {
        const b = d[i++];
        if (b === 0xe8 || (b === 0xe9 && f.type === 2)) {
          const pos = (i + off) % 0x1000000, a = (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0; let v = -1;
          if (a & 0x80000000) { if (!((a + pos) & 0x80000000)) v = (a + 0x1000000) >>> 0; } else if ((a - 0x1000000) & 0x80000000) v = (a - pos) >>> 0;
          if (v >= 0) { d[i] = v; d[i + 1] = v >>> 8; d[i + 2] = v >>> 16; d[i + 3] = v >>> 24; }
          i += 4;
        }
      }
    } else if (f.type === 3) {
      for (let i = 0; i + 3 < d.length; i += 4) if (d[i + 3] === 0xeb) { let o = d[i] + d[i + 1] * 256 + d[i + 2] * 65536; o = (o - Math.floor((off + i) / 4)) & 0xffffff; d[i] = o; d[i + 1] = o >>> 8; d[i + 2] = o >>> 16; }
    }
  }
}
