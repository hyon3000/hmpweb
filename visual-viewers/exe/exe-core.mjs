// HMP executable viewer: shared helpers (MIT). Executables are only parsed as data, never run.
// Parsing damage counter: bumped whenever a structure reads past the end of the data it was given.
export const damage = { oob: 0 };
// A DataView that never throws on a read outside its range: it returns 0 and counts the event, so a truncated or damaged
// file shows whatever could be parsed plus a visible note (the worker turns damage.oob into a friendly warning).
export class SV extends DataView {
  getUint8(o) { return o >= 0 && o + 1 <= this.byteLength ? super.getUint8(o) : (damage.oob++, 0); }
  getInt8(o) { return o >= 0 && o + 1 <= this.byteLength ? super.getInt8(o) : (damage.oob++, 0); }
  getUint16(o, le) { return o >= 0 && o + 2 <= this.byteLength ? super.getUint16(o, le) : (damage.oob++, 0); }
  getInt16(o, le) { return o >= 0 && o + 2 <= this.byteLength ? super.getInt16(o, le) : (damage.oob++, 0); }
  getUint32(o, le) { return o >= 0 && o + 4 <= this.byteLength ? super.getUint32(o, le) : (damage.oob++, 0); }
  getInt32(o, le) { return o >= 0 && o + 4 <= this.byteLength ? super.getInt32(o, le) : (damage.oob++, 0); }
  getBigInt64(o, le) { return o >= 0 && o + 8 <= this.byteLength ? super.getBigInt64(o, le) : (damage.oob++, 0n); }
  getBigUint64(o, le) { return o >= 0 && o + 8 <= this.byteLength ? super.getBigUint64(o, le) : (damage.oob++, 0n); }
}
export class Src {
  constructor(blob) { this.blob = blob; this.size = blob.size; this.cache = new Map(); }
  sub(off, len) { return new Src(this.blob.slice(off, off + len)); }
  async read(off, len) {
    off = Math.max(0, Math.floor(off)); len = Math.max(0, Math.min(len, this.size - off));
    if (len <= 0) return new Uint8Array(0);
    if (len > 65536) return new Uint8Array(await this.blob.slice(off, off + len).arrayBuffer());
    const B = 65536, b0 = Math.floor(off / B), b1 = Math.floor((off + len - 1) / B);
    if (b0 === b1) { const blk = await this._blk(b0); const s = off - b0 * B; return blk.subarray(s, s + len); }
    const out = new Uint8Array(len);
    for (let b = b0; b <= b1; b++) { const blk = await this._blk(b); const s = Math.max(off, b * B); const e = Math.min(off + len, b * B + blk.length); if (e > s) out.set(blk.subarray(s - b * B, e - b * B), s - off); }
    return out;
  }
  async _blk(i) {
    let v = this.cache.get(i);
    if (v) { this.cache.delete(i); this.cache.set(i, v); return v; }
    v = new Uint8Array(await this.blob.slice(i * 65536, (i + 1) * 65536).arrayBuffer());
    this.cache.set(i, v); if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
    return v;
  }
  async dv(off, len) { const u = await this.read(off, len); return new SV(u.buffer, u.byteOffset, u.byteLength); }
}
export const hex = (n, w = 0) => (n < 0 ? '-' : '') + '0x' + Math.abs(n).toString(16).padStart(w, '0');
export const sizeStr = n => n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' bytes';
export const hex8 = n => '0x' + Math.floor(n).toString(16).padStart(8, '0');
export const u64 = (d, o, le = true) => le ? d.getUint32(o + 4, true) * 4294967296 + d.getUint32(o, true) : d.getUint32(o, false) * 4294967296 + d.getUint32(o + 4, false);
export function cstr(u8, o, max = 512) { let e = o; const m = Math.min(u8.length, o + max); while (e < m && u8[e]) e++; let s = ''; for (let i = o; i < e; i++) s += String.fromCharCode(u8[i]); return s; }
export function utf8(u8, o, max = 512) { let e = o; const m = Math.min(u8.length, o + max); while (e < m && u8[e]) e++; return new TextDecoder().decode(u8.subarray(o, e)); }
export const ts = t => t ? new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '(none)';
// Capstone arch ids: 0 x86 1 arm 2 aarch64 3 mips 4 ppc 5 riscv. mode: Capstone mode flags.
export const BE = 0x80000000 | 0;
export const ARCH = {
  x86_16: { name: 'x86 (16-bit)', bits: 16, cs: [0, 2], step: 1, group: 'x86', rx: 'x86' },
  x86_32: { name: 'x86 (32-bit)', bits: 32, cs: [0, 4], step: 1, group: 'x86', rx: 'x86' },
  x86_64: { name: 'x86-64', bits: 64, cs: [0, 8], step: 1, group: 'x86', rx: 'x86' },
  arm: { name: 'ARM', bits: 32, cs: [1, 0], step: 4, group: 'risc', rx: 'arm' },
  thumb: { name: 'ARM Thumb', bits: 32, cs: [1, 16], step: 2, group: 'risc', rx: 'arm' },
  aarch64: { name: 'AArch64', bits: 64, cs: [2, 0], step: 4, group: 'risc', rx: 'arm' },
  mips32: { name: 'MIPS (32-bit, LE)', bits: 32, cs: [3, 4], step: 4, group: 'risc', rx: 'mips' },
  mips32be: { name: 'MIPS (32-bit, BE)', bits: 32, cs: [3, 4 | BE], step: 4, group: 'risc', rx: 'mips' },
  mips64: { name: 'MIPS64 (LE)', bits: 64, cs: [3, 8], step: 4, group: 'risc', rx: 'mips' },
  mips64be: { name: 'MIPS64 (BE)', bits: 64, cs: [3, 8 | BE], step: 4, group: 'risc', rx: 'mips' },
  ppc32: { name: 'PowerPC (32-bit BE)', bits: 32, cs: [4, 4 | BE], step: 4, group: 'risc', rx: 'ppc' },
  ppc64: { name: 'PowerPC64 (BE)', bits: 64, cs: [4, 8 | BE], step: 4, group: 'risc', rx: 'ppc' },
  riscv32: { name: 'RISC-V (32-bit)', bits: 32, cs: [5, 1 | 4], step: 2, group: 'risc', rx: 'riscv' },
  riscv64: { name: 'RISC-V (64-bit)', bits: 64, cs: [5, 2 | 4], step: 2, group: 'risc', rx: 'riscv' },
};
Object.assign(ARCH, {
  avr: { name: 'AVR (8-bit)', bits: 8, cs: null, step: 2, group: 'mcu', rx: 'mcu', mcu: 'avr' },
  pic12: { name: 'PIC12 (12-bit)', bits: 8, cs: null, step: 2, group: 'mcu', rx: 'mcu', mcu: 'pic12' },
  pic16: { name: 'PIC16 (14-bit)', bits: 8, cs: null, step: 2, group: 'mcu', rx: 'mcu', mcu: 'pic16' },
  pic18: { name: 'PIC18 (16-bit)', bits: 8, cs: null, step: 2, group: 'mcu', rx: 'mcu', mcu: 'pic18' },
  i8051: { name: '8051 (MCS-51)', bits: 8, cs: null, step: 1, group: 'mcu', rx: 'mcu', mcu: '8051' },
  z80: { name: 'Z80', bits: 8, cs: null, step: 1, group: 'mcu', rx: 'mcu', mcu: 'z80' },
  m6502: { name: '6502', bits: 8, cs: null, step: 1, group: 'mcu', rx: 'mcu', mcu: '6502' },
});
export const RAW_CHOICES = ['x86_64', 'x86_32', 'x86_16', 'arm', 'thumb', 'aarch64', 'riscv64', 'riscv32', 'mips32', 'mips32be', 'ppc32', 'avr', 'pic12', 'pic16', 'pic18', 'i8051', 'z80', 'm6502'];
export function sectionKind(s) {
  const n = s.name || '';
  if (s.x) return 'code';
  if (/^\.?(bss|tbss|__bss|__common)/.test(n) || s.nobits) return 'bss';
  if (/rsrc/.test(n)) return 'resources';
  if (/idata|got|plt|__la_symbol|__nl_symbol|__stubs|__got/.test(n)) return 'imports';
  if (/rodata|rdata|const|cstring|__DATA_CONST/.test(n)) return 'rodata';
  return 'data';
}
// Binary search helpers over sorted Float64Array
export function upperBound(arr, v, n = arr.length) { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; } return lo; }
export function entropyOf(u8) {
  if (!u8.length) return 0; const c = new Uint32Array(256); for (let i = 0; i < u8.length; i++) c[u8[i]]++;
  let e = 0; const n = u8.length; for (let i = 0; i < 256; i++) if (c[i]) { const p = c[i] / n; e -= p * Math.log2(p); } return e;
}
