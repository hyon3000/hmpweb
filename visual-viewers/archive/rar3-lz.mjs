// MIT License. Copyright (c) HMP Web contributors.
// RAR 2.9 / 3.x / 4.x decompressor (compression versions 29 and 36), written from the public description of the format: LZ + Huffman blocks.
// PPMd text blocks use rar3-ppmd.mjs; the standard VM filters are in rar3-vm.mjs (any other filter program is reported as 'unsupported').
import { ArchiveError } from './common.mjs?v=12678b62';
import { Bits, buildHuff, decodeSym, readLengths } from './huff.mjs?v=9970d751';
import { FilterState } from './rar3-vm.mjs?v=8c30e43e';
import { Ppmd7 } from './rar3-ppmd.mjs?v=27e4c228';
import { IN_MARGIN } from './rar5-lz.mjs?v=c3438b18';
const NC = 299, DC = 60, LDC = 17, RC = 28;
const LBASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224], LBITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5];
const SDBASE = [0, 4, 8, 16, 32, 64, 128, 192], SDBITS = [2, 2, 3, 4, 5, 6, 6, 6];
const DBASE = [], DBITS = [];
for (let i = 0, base = 0; i < DC; i++) { const b = i < 4 ? 0 : i < 36 ? (i >> 1) - 1 : i < 48 ? 16 : 18; DBITS.push(b); DBASE.push(base); base += 2 ** b; }
export class Rar3State { constructor() { this.tabs = null; this.oldLens = new Uint8Array(NC + DC + LDC + RC); this.old = [0, 0, 0, 0]; this.lastLen = 0; this.lastDist = 0; this.lowRep = 0; this.prevLow = 0; this.tablesRead = false; this.fs = new FilterState(); this.ppm = null; this.isPPM = false; this.esc = 2; } }
const corrupt = () => new ArchiveError('corrupt');
function readTables(st, bits) {
  bits.align(); st.lowRep = 0; st.prevLow = 0;
  const bf = bits.peek(16);
  if (bf & 0x8000) { // PPMd block: 1 flag bit, 7 bits (order, 0x20 = new model + memory size byte, 0x40 = escape byte follows), then the range coder starts
    bits.skip(1); const fl = bits.read(7);
    if (fl & 0x20) {
      const mb = bits.read(8) + 1; if (fl & 0x40) st.esc = bits.read(8);
      let mo = (fl & 0x1f) + 1; if (mo > 16) mo = 16 + (mo - 16) * 3; if (mo === 1) throw corrupt();
      st.ppm = null; st.ppm = new Ppmd7(mb * 1048576, mo);
    } else { if (!st.ppm) throw corrupt(); if (fl & 0x40) st.esc = bits.read(8); }
    st.ppm.init(bits.b, bits.bp >> 3); st.isPPM = true; st.tablesRead = true; return;
  }
  st.isPPM = false;
  if (!(bf & 0x4000)) st.oldLens.fill(0);
  bits.skip(2);
  const L = readLengths(bits, NC + DC + LDC + RC, st.oldLens); st.oldLens.set(L);
  st.tabs = { ld: buildHuff(L, 0, NC), dd: buildHuff(L, NC, DC), ldd: buildHuff(L, NC + DC, LDC), rd: buildHuff(L, NC + DC + LDC, RC) };
  st.tablesRead = true;
}
// Runs the filters recorded while decoding over a copy of one file's bytes (start = its offset in the solid group's buffer).
export const applyFilters = (st, bytes, start) => st.fs.blocks.length ? st.fs.apply(bytes, start) : bytes;
// Decode one file into io.out[io.op..io.fileEnd). The state carries over between the files of a solid archive. A synchronous generator (see rar5-lz.mjs core5 for
// the io fields): yields 1 = more packed input needed, 0 = window nearly full. unpack3 runs it over a whole file in one go.
export function* core3(io, st) {
  const out = io.out, bits = new Bits(io.buf);
  let op = io.op, end = io.fileEnd, stop = Math.min(end, io.lim), inLim = io.eof ? Infinity : (io.buf.length - IN_MARGIN) * 8;
  const reload = () => { bits.b = io.buf; bits.bp -= io.shift * 8; if (st.isPPM) { st.ppm.src = io.buf; st.ppm.pos -= io.shift; } io.shift = 0; op = io.op; end = io.fileEnd; stop = Math.min(end, io.lim); inLim = io.eof ? Infinity : (io.buf.length - IN_MARGIN) * 8; };
  if (!st.tablesRead) readTables(st, bits);
  if (!st.isPPM && !st.tabs) throw corrupt();
  const copy = (len, dist) => { if (dist > op || dist < 1) throw corrupt(); let n = Math.min(len, end - op), s = op - dist; if (dist >= n) { out.copyWithin(op, s, s + n); op += n; } else for (; n > 0; n--) out[op++] = out[s++]; };
  const ppmEnd = () => { st.tablesRead = false; }; // after a PPMd file the next one starts with a block header
  outer: for (;;) {
  while (op < stop && (st.isPPM ? st.ppm.pos * 8 : bits.bp) < inLim) {
    if (st.isPPM) {
      const P = st.ppm, ch = P.decodeSymbol(); if (ch < 0 || P.pos > io.buf.length + 8) throw corrupt();
      if (ch !== st.esc) { out[op++] = ch; continue; }
      const nx = P.decodeSymbol();
      if (nx === 0) { bits.bp = P.pos * 8; readTables(st, bits); continue; }
      if (nx === 2) { ppmEnd(); break outer; }
      if (nx === 3) {
        const first = P.decodeSymbol(); let n = (first & 7) + 1; if (n === 7) n = P.decodeSymbol() + 7; else if (n === 8) n = P.decodeSymbol() * 256 + P.decodeSymbol();
        const code = new Uint8Array(n); for (let i = 0; i < n; i++) { const c = P.decodeSymbol(); if (c < 0) throw corrupt(); code[i] = c; }
        if (first < 0 || !st.fs.add(first, code, io.base + op)) throw corrupt(); continue;
      }
      if (nx === 4) { let dist = 0, len = 0; for (let i = 0; i < 4; i++) { const c = P.decodeSymbol(); if (c < 0) throw corrupt(); if (i === 3) len = c; else dist = dist * 256 + c; } copy(len + 32, dist + 2); continue; }
      if (nx === 5) { const len = P.decodeSymbol(); if (len < 0) throw corrupt(); copy(len + 4, 1); continue; }
      if (nx < 0) throw corrupt();
      out[op++] = ch; continue;
    }
    const T = st.tabs, sym = decodeSym(bits, T.ld);
    if (sym < 256) { out[op++] = sym; continue; }
    if (sym >= 271) {
      const s = sym - 271; let len = LBASE[s] + 3 + bits.read(LBITS[s]);
      const ds = decodeSym(bits, T.dd), nb = DBITS[ds]; let dist = DBASE[ds] + 1;
      if (nb > 0) {
        if (ds > 9) {
          if (nb > 4) dist += bits.read(nb - 4) * 16;
          if (st.lowRep > 0) { st.lowRep--; dist += st.prevLow; }
          else { const ld = decodeSym(bits, T.ldd); if (ld === 16) { st.lowRep = 15; dist += st.prevLow; } else { dist += ld; st.prevLow = ld; } }
        } else dist += bits.read(nb);
      }
      if (dist >= 0x2000) { len++; if (dist >= 0x40000) len++; }
      st.old[3] = st.old[2]; st.old[2] = st.old[1]; st.old[1] = st.old[0]; st.old[0] = dist; st.lastLen = len; st.lastDist = dist; copy(len, dist); continue;
    }
    if (sym === 256) { // end of block: new tables, or end of this file
      const bf = bits.peek(16); let newTable, newFile = false;
      if (bf & 0x8000) { newTable = true; bits.skip(1); } else { newFile = true; newTable = !!(bf & 0x4000); bits.skip(2); }
      st.tablesRead = !newTable;
      if (newFile) break outer;
      if (newTable) readTables(st, bits);
      continue;
    }
    if (sym === 257) { // VM filter program: recorded now, applied to the finished file by applyFilters
      const first = bits.read(8); let n = (first & 7) + 1; if (n === 7) n = bits.read(8) + 7; else if (n === 8) n = bits.read(16);
      const code = new Uint8Array(n); for (let i = 0; i < n; i++) code[i] = bits.read(8);
      if (bits.atEnd || !st.fs.add(first, code, io.base + op)) throw corrupt();
      continue;
    }
    if (sym === 258) { if (st.lastLen) copy(st.lastLen, st.lastDist); continue; }
    if (sym < 263) {
      const i = sym - 259, dist = st.old[i]; for (let k = i; k > 0; k--) st.old[k] = st.old[k - 1]; st.old[0] = dist;
      const s = decodeSym(bits, T.rd), len = LBASE[s] + 2 + bits.read(LBITS[s]); st.lastLen = len; st.lastDist = dist; copy(len, dist); continue;
    }
    const s = sym - 263, dist = SDBASE[s] + 1 + bits.read(SDBITS[s]);
    st.old[3] = st.old[2]; st.old[2] = st.old[1]; st.old[1] = st.old[0]; st.old[0] = dist; st.lastLen = 2; st.lastDist = dist; copy(2, dist);
    if (bits.atEnd) throw corrupt();
  }
  if (op >= end) break;
  if ((st.isPPM ? st.ppm.pos * 8 : bits.bp) >= inLim) { io.consumed = st.isPPM ? st.ppm.pos : bits.bp >>> 3; io.op = op; yield 1; } else { io.op = op; yield 0; }
  reload();
  }
  io.op = op; const src = io.buf;
  if (op !== end) throw corrupt();
  if (st.isPPM) { // swallow the end-of-file marker (escape, 2) so the next file of a solid archive starts at its header
    try { const P = st.ppm; if (P.pos <= src.length + 4) { const c = P.decodeSymbol(); if (c === st.esc) { const nx = P.decodeSymbol(); if (nx === 2) { st.tablesRead = false; } else if (nx === 0) { st.tablesRead = false; } } } } catch { /* ignore */ }
    st.tablesRead = false; return;
  }
  // the end-of-file marker may follow the last bytes: consume it so a solid successor sees the right state
  if (!bits.atEnd && st.tabs && bits.bp < src.length * 8 - 8) { try { const save = bits.bp, sym = decodeSym(bits, st.tabs.ld); if (sym === 256) { const bf = bits.peek(16); if (bf & 0x8000) { st.tablesRead = false; } else { st.tablesRead = !(bf & 0x4000); } } else bits.bp = save; } catch { /* ignore */ } }
}
// Decode one file in one go: src = its (decrypted) packed bytes, out[start..end) receives the data.
export function unpack3(st, src, out, start, end) {
  const io = { buf: src, eof: true, out, op: start, fileEnd: end, lim: Infinity, base: 0, shift: 0, consumed: 0 }, it = core3(io, st);
  while (!it.next().done);
}
