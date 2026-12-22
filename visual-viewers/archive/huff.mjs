// MIT License. Copyright (c) HMP Web contributors.
// MSB-first bit reader and canonical Huffman tables shared by the RAR 3/4 and RAR 5 decoders. Reads past the end of the data return zero bits.
import { ArchiveError } from './common.mjs?v=12678b62';
export class Bits {
  constructor(b) { this.b = b; this.bp = 0; }
  peek(n) { const b = this.b, i = this.bp >>> 3; return (((((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) << (this.bp & 7)) | ((b[i + 4] | 0) >>> (8 - (this.bp & 7)))) >>> (32 - n)); } // n <= 24
  skip(n) { this.bp += n; }
  read(n) { if (n === 0) return 0; if (n > 24) { const hi = this.read(n - 16); return hi * 65536 + this.read(16); } const v = this.peek(n); this.bp += n; return v; }
  align() { this.bp = (this.bp + 7) & ~7; }
  get atEnd() { return this.bp > this.b.length * 8 + 64; }
}
// lens[off .. off+n) are code lengths (0 = unused, max 15). Returns {max, tab} where tab[peek(max)] = (len << 9) | symbol, or 0 for an invalid code.
export function buildHuff(lens, off, n) {
  let max = 0; const cnt = new Uint16Array(16);
  for (let i = 0; i < n; i++) { const l = lens[off + i]; if (l > max) max = l; cnt[l]++; }
  if (!max) return { max: 0, tab: new Uint16Array(1) };
  const tab = new Uint16Array(1 << max); let code = 0;
  for (let l = 1; l <= max; l++) {
    for (let s = 0; s < n; s++) if (lens[off + s] === l) { const lo = code << (max - l), hi = lo + (1 << (max - l)); if (hi > tab.length) throw new ArchiveError('corrupt'); tab.fill((l << 9) | s, lo, hi); code++; }
    code <<= 1;
  }
  return { max, tab };
}
export function decodeSym(bits, h) {
  if (!h.max) throw new ArchiveError('corrupt');
  const e = h.tab[bits.peek(h.max)]; if (!e) throw new ArchiveError('corrupt');
  bits.bp += e >> 9; return e & 511;
}
// Reads the 20-entry bit-length code and then `total` code lengths with it (the scheme both RAR generations use). delta(i) gives RAR 3's old table value or 0.
export function readLengths(bits, total, old) {
  const bl = new Uint8Array(20);
  for (let i = 0; i < 20;) { const v = bits.read(4); if (v === 15) { const c = bits.read(4); if (c === 0) bl[i++] = 15; else for (let k = c + 2; k > 0 && i < 20; k--) bl[i++] = 0; } else bl[i++] = v; }
  const bc = buildHuff(bl, 0, 20), L = new Uint8Array(total);
  for (let i = 0; i < total;) {
    const s = decodeSym(bits, bc);
    if (s < 16) { L[i] = old ? (s + old[i]) & 15 : s; i++; }
    else { const rep = (s & 1) ? bits.read(7) + 11 : bits.read(3) + 3; if (s < 18) { if (i === 0) throw new ArchiveError('corrupt'); const v = L[i - 1]; for (let k = 0; k < rep && i < total; k++) L[i++] = v; } else for (let k = 0; k < rep && i < total; k++) L[i++] = 0; }
    if (bits.atEnd) throw new ArchiveError('corrupt');
  }
  return L;
}
