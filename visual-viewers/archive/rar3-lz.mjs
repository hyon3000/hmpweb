// MIT License. Copyright (c) HMP Web contributors.
// RAR 2.9 / 3.x / 4.x decompressor (compression versions 29 and 36), written from the public description of the format: LZ + Huffman blocks.
// The standard filters are in rar3-vm.mjs. Not included (reported as 'unsupported' so the caller can say so politely): PPMd text blocks.
import { ArchiveError } from './common.mjs?v=1';
import { Bits, buildHuff, decodeSym, readLengths } from './huff.mjs?v=1';
import { FilterState } from './rar3-vm.mjs?v=1';
const NC = 299, DC = 60, LDC = 17, RC = 28;
const LBASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224], LBITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5];
const SDBASE = [0, 4, 8, 16, 32, 64, 128, 192], SDBITS = [2, 2, 3, 4, 5, 6, 6, 6];
const DBASE = [], DBITS = [];
for (let i = 0, base = 0; i < DC; i++) { const b = i < 4 ? 0 : i < 36 ? (i >> 1) - 1 : i < 48 ? 16 : 18; DBITS.push(b); DBASE.push(base); base += 2 ** b; }
export class Rar3State { constructor() { this.tabs = null; this.oldLens = new Uint8Array(NC + DC + LDC + RC); this.old = [0, 0, 0, 0]; this.lastLen = 0; this.lastDist = 0; this.lowRep = 0; this.prevLow = 0; this.tablesRead = false; this.fs = new FilterState(); } }
const corrupt = () => new ArchiveError('corrupt');
function readTables(st, bits) {
  bits.align(); st.lowRep = 0; st.prevLow = 0;
  const bf = bits.peek(16); if (bf & 0x8000) throw new ArchiveError('unsupported'); // PPMd block
  if (!(bf & 0x4000)) st.oldLens.fill(0);
  bits.skip(2);
  const L = readLengths(bits, NC + DC + LDC + RC, st.oldLens); st.oldLens.set(L);
  st.tabs = { ld: buildHuff(L, 0, NC), dd: buildHuff(L, NC, DC), ldd: buildHuff(L, NC + DC, LDC), rd: buildHuff(L, NC + DC + LDC, RC) };
  st.tablesRead = true;
}
// Runs the filters recorded while decoding over a copy of one file's bytes (start = its offset in the solid group's buffer).
export const applyFilters = (st, bytes, start) => st.fs.blocks.length ? st.fs.apply(bytes, start) : bytes;
// Decode one file into out[start..end). The state carries over between the files of a solid archive.
export function unpack3(st, src, out, start, end) {
  const bits = new Bits(src); let op = start;
  if (!st.tablesRead) readTables(st, bits);
  if (!st.tabs) throw corrupt();
  const copy = (len, dist) => { if (dist > op || dist < 1) throw corrupt(); let n = Math.min(len, end - op), s = op - dist; if (dist >= n) { out.copyWithin(op, s, s + n); op += n; } else for (; n > 0; n--) out[op++] = out[s++]; };
  while (op < end) {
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
      if (newFile) break;
      if (newTable) readTables(st, bits);
      continue;
    }
    if (sym === 257) { // VM filter program: recorded now, applied to the finished file by applyFilters
      const first = bits.read(8); let n = (first & 7) + 1; if (n === 7) n = bits.read(8) + 7; else if (n === 8) n = bits.read(16);
      const code = new Uint8Array(n); for (let i = 0; i < n; i++) code[i] = bits.read(8);
      if (bits.atEnd || !st.fs.add(first, code, op)) throw corrupt();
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
  if (op !== end) throw corrupt();
  // the end-of-file marker may follow the last bytes: consume it so a solid successor sees the right state
  if (!bits.atEnd && st.tabs && bits.bp < src.length * 8 - 8) { try { const save = bits.bp, sym = decodeSym(bits, st.tabs.ld); if (sym === 256) { const bf = bits.peek(16); if (bf & 0x8000) { st.tablesRead = false; } else { st.tablesRead = !(bf & 0x4000); } } else bits.bp = save; } catch { /* ignore */ } }
}
