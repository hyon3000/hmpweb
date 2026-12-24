// MIT License. Copyright (c) HMP Web contributors.
// RAR 2.9 / 3.x / 4.x filter programs. RAR stores post-processing filters as small programs for its own virtual machine; the six filters
// every RAR writer emits are recognised by the length and CRC32 of their program (as other readers do) and run natively. Any other program
// is reported as 'unsupported'. Written from the public description of the format.
import { ArchiveError } from './common.mjs?v=8eefb130';
import { Bits } from './huff.mjs?v=fc540d2a';
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
// [code length, CRC32 of the whole program (first byte is its XOR check byte)] -> filter
const STD = [[53, 0xad576887, 'e8'], [57, 0x3cd7e57e, 'e8e9'], [120, 0x3769893f, 'itanium'], [29, 0x0e06077d, 'delta'], [216, 0x1c2c5dc8, 'rgb'], [149, 0xbc85e701, 'audio']];
// the variable-length number the filter header uses
function readData(b) {
  const d = b.peek(16);
  switch (d & 0xc000) {
    case 0: b.skip(6); return (d >> 10) & 15;
    case 0x4000: if ((d & 0x3c00) === 0) { b.skip(14); return (0xffffff00 | ((d >> 2) & 255)) >>> 0; } b.skip(10); return (d >> 6) & 255;
    case 0x8000: b.skip(2); { const v = b.peek(16); b.skip(16); return v; }
    default: b.skip(2); { const hi = b.peek(16); b.skip(16); const lo = b.peek(16); b.skip(16); return ((hi << 16) | lo) >>> 0; }
  }
}
// Filter state of one solid group: the programs seen so far and the filter blocks found in the unpacked stream.
export class FilterState {
  constructor() { this.progs = []; this.lens = []; this.last = 0; this.blocks = []; }
  // first = first byte of the filter header, code = its following bytes, pos = current output position (absolute). Returns false when invalid.
  add(first, code, pos) {
    const b = new Bits(Uint8Array.from([...code, 0, 0, 0, 0, 0, 0]));
    let idx;
    if (first & 0x80) { idx = readData(b); if (idx === 0) { this.progs.length = 0; this.lens.length = 0; } else idx--; } else idx = this.last;
    if (idx > this.progs.length || idx > this.lens.length) return false;
    this.last = idx;
    const isNew = idx === this.progs.length;
    if (isNew) { this.progs.push(null); this.lens.push(0); }
    let start = readData(b); if (first & 0x40) start += 258;
    const len = (first & 0x20) ? readData(b) : (this.lens[idx] || 0);
    this.lens[idx] = len;
    const R = new Array(7).fill(0);
    if (first & 0x10) { const m = b.read(7); for (let i = 0; i < 7; i++) if (m & (1 << i)) R[i] = readData(b); }
    if (isNew) {
      const n = readData(b); if (n === 0 || n >= 0x10000) return false;
      const prog = new Uint8Array(n); for (let i = 0; i < n; i++) prog[i] = b.read(8);
      let x = 0; for (let i = 0; i < n; i++) x ^= prog[i];
      if (x !== 0) return false;
      const c = crc32(prog); let kind = null;
      for (const s of STD) if (s[0] === n && s[1] === c) kind = s[2];
      this.progs[idx] = kind || 'vm';
    }
    this.blocks.push({ start: start + pos, len, kind: this.progs[idx], R });
    return true;
  }
  // Applies the filters of the unpacked bytes of one file (out is a copy that may be edited); fileStart is its absolute offset in the stream.
  apply(out, fileStart) {
    const end = fileStart + out.length, mine = this.blocks.filter(x => x.start >= fileStart && x.start < end).sort((a, c) => a.start - c.start);
    for (const x of mine) {
      if (x.kind === 'vm') throw new ArchiveError('unsupported');
      let s = x.start - fileStart, l = Math.min(x.len, out.length - s); if (l <= 0) continue;
      out.set(runStd(x.kind, out.slice(s, s + l), x.R, s), s);
    }
    return out;
  }
}
const u32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24));
const put32 = (d, o, v) => { d[o] = v; d[o + 1] = v >> 8; d[o + 2] = v >> 16; d[o + 3] = v >> 24; };
function bitsGet(d, pos, n) { let a = pos >> 3; const sh = pos & 7; const v = (d[a] | (d[a + 1] << 8) | (d[a + 2] << 16) | (d[a + 3] << 24)) >>> sh; return (v & (0xffffffff >>> (32 - n))) >>> 0; }
function bitsSet(d, pos, n, val) {
  let a = pos >> 3; const sh = pos & 7; let mask = ~((0xffffffff >>> (32 - n)) << sh) >>> 0, v = (val << sh) >>> 0;
  for (let i = 0; i < 4; i++) { d[a + i] = (d[a + i] & (mask & 255)) | (v & 255); mask = ((mask >>> 8) | 0xff000000) >>> 0; v >>>= 8; }
}
const MASKS = [4, 4, 6, 6, 0, 0, 7, 7, 4, 4, 0, 0, 4, 4, 0, 0];
// data = the block bytes (a private copy); returns the filtered bytes (same length); fileOff = offset of the block in the file
export function runStd(kind, data, R, fileOff) {
  const n = data.length;
  if (kind === 'e8' || kind === 'e8e9') {
    if (n < 4) return data; const cmp2 = kind === 'e8' ? 0xe8 : 0xe9, FS = 0x1000000;
    for (let cur = 0; cur < n - 4;) {
      const c = data[cur++]; if (c !== 0xe8 && c !== cmp2) continue;
      const off = (cur + fileOff) | 0, a = u32(data, cur);
      if (a < 0) { if (((a + off) | 0) >= 0) put32(data, cur, a + FS); } else if (((a - FS) | 0) < 0) put32(data, cur, a - off);
      cur += 4;
    }
    return data;
  }
  if (kind === 'itanium') {
    if (n < 21) return data; let fo = (fileOff >>> 4);
    for (let cur = 0; cur < n - 21; cur += 16, fo++) {
      const m = MASKS[(data[cur] & 0x1f) - 0x10] | 0; if ((data[cur] & 0x1f) < 0x10 || !m) continue;
      const sub = data.subarray(cur, cur + 16 + 4);
      for (let i = 0; i <= 2; i++) if (m & (1 << i)) { const sp = i * 41 + 5; if (bitsGet(sub, sp + 37, 4) === 5) bitsSet(sub, sp + 13, 20, ((bitsGet(sub, sp + 13, 20) - fo) & 0xfffff)); }
    }
    return data;
  }
  if (kind === 'delta') {
    const ch = R[0], out = new Uint8Array(n); if (!ch) return data; let src = 0;
    for (let c = 0; c < ch; c++) { let prev = 0; for (let d = c; d < n; d += ch) { prev = (prev - data[src++]) & 255; out[d] = prev; } }
    return out;
  }
  if (kind === 'rgb') {
    const width = R[0] - 3, posR = R[1]; if (n < 3 || width < 0 || width > n) return data; const out = new Uint8Array(n); let src = 0;
    for (let c = 0; c < 3; c++) {
      let prev = 0;
      for (let i = c; i < n; i += 3) {
        const up = i - width; let pred;
        if (up >= 3) {
          const ub = out[up], ul = out[up - 3]; pred = prev + ub - ul; const pa = Math.abs(pred - prev), pb = Math.abs(pred - ub), pc = Math.abs(pred - ul);
          pred = pa <= pb && pa <= pc ? prev : pb <= pc ? ub : ul;
        } else pred = prev;
        out[i] = prev = (pred - data[src++]) & 255;
      }
    }
    for (let i = posR, b = n - 2; i < b; i += 3) { const g = out[i + 1]; out[i] = (out[i] + g) & 255; out[i + 2] = (out[i + 2] + g) & 255; }
    return out;
  }
  if (kind === 'audio') {
    const ch = R[0]; if (!ch) return data; const out = new Uint8Array(n); let src = 0;
    for (let c = 0; c < ch; c++) {
      let prevByte = 0, prevDelta = 0, d1 = 0, d2 = 0, d3 = 0, k1 = 0, k2 = 0, k3 = 0; const dif = new Int32Array(7);
      for (let i = c, cnt = 0; i < n; i += ch, cnt++) {
        d3 = d2; d2 = prevDelta - d1; d1 = prevDelta;
        let pred = ((8 * prevByte + k1 * d1 + k2 * d2 + k3 * d3) >> 3) & 255;
        const cur = data[src++]; pred = (pred - cur) & 255; out[i] = pred;
        prevDelta = (pred - prevByte) << 24 >> 24; prevByte = pred;
        const d = (cur << 24 >> 24) << 3;
        dif[0] += Math.abs(d); dif[1] += Math.abs(d - d1); dif[2] += Math.abs(d + d1); dif[3] += Math.abs(d - d2); dif[4] += Math.abs(d + d2); dif[5] += Math.abs(d - d3); dif[6] += Math.abs(d + d3);
        if ((cnt & 0x1f) === 0) {
          let min = dif[0], nm = 0; dif[0] = 0;
          for (let j = 1; j < 7; j++) { if (dif[j] < min) { min = dif[j]; nm = j; } dif[j] = 0; }
          switch (nm) { case 1: if (k1 >= -16) k1--; break; case 2: if (k1 < 16) k1++; break; case 3: if (k2 >= -16) k2--; break; case 4: if (k2 < 16) k2++; break; case 5: if (k3 >= -16) k3--; break; case 6: if (k3 < 16) k3++; break; }
        }
      }
    }
    return out;
  }
  throw new ArchiveError('unsupported');
}
