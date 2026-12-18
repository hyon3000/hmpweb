// PIC12 (baseline 12-bit), PIC16 (mid-range 14-bit) and PIC18 (16-bit) disassemblers.
// Addresses and targets are BYTE addresses (word address * 2, as in Intel HEX files).
// goto/call page bits (PCLATH / STATUS.PA) are unknown statically: the target assumes the
// current page (documented guess).
import { makeResult, begin, put, tgt, invalid, hex2, hex4, hex } from './common.mjs';

const dst = (w) => (w & 0x80 ? ', f' : ', w');
const F7 = (w) => hex2(w & 0x7F);

// ---------- PIC16 (14-bit) ----------
const P16_BYTE = [null, null, 'subwf', 'decf', 'iorwf', 'andwf', 'xorwf', 'addwf', 'movf', 'comf', 'incf', 'decfsz', 'rrf', 'rlf', 'swapf', 'incfsz'];
export function createPic16(opt) {
  const r = makeResult(); const f = r.flags;
  function disasm(b, o, a) {
    begin(r, b, o);
    if (b.length - o < 2) return invalid(r, b, o, 1);
    const raw = b[o] | b[o + 1] << 8;
    if (raw & 0xC000) return invalid(r, b, o, 2);
    const w = raw;
    switch (w >> 12) {
      case 0: {
        const h = (w >> 8) & 15;
        if (h === 0) {
          if (w & 0x80) return put(r, 2, 'movwf', F7(w));
          switch (w) {
            case 0x0000: case 0x0020: case 0x0040: case 0x0060: return put(r, 2, 'nop');
            case 0x0008: f.isRet = true; return put(r, 2, 'return');
            case 0x0009: f.isRet = true; return put(r, 2, 'retfie');
            case 0x0062: return put(r, 2, 'option');
            case 0x0063: return put(r, 2, 'sleep');
            case 0x0064: return put(r, 2, 'clrwdt');
            case 0x0065: case 0x0066: case 0x0067: return put(r, 2, 'tris', '' + (w & 7));
          }
          return invalid(r, b, o, 2);
        }
        if (h === 1) return (w & 0x80) ? put(r, 2, 'clrf', F7(w)) : put(r, 2, 'clrw');
        const m = P16_BYTE[h];
        if (h === 11 || h === 15) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
        return put(r, 2, m, F7(w) + dst(w));
      }
      case 1: {
        const bit = (w >> 7) & 7, s = (w >> 10) & 3;
        if (s >= 2) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
        return put(r, 2, ['bcf', 'bsf', 'btfsc', 'btfss'][s], F7(w) + ', ' + bit);
      }
      case 2: case 3: {
        if (w < 0x2000) return invalid(r, b, o, 2); // unreachable guard
        break;
      }
    }
    // 0x2000.. : call/goto and literal ops
    const t = w >> 11;
    if (t === 4 || t === 5) { // 100x call, 101x goto
      const k = w & 0x7FF; const target = ((((a >> 1) & 0x1800) | k) * 2);
      const call = t === 4; tgt(r, call ? 'call' : 'jump', target);
      if (call) f.isCall = true; else f.isJump = true;
      return put(r, 2, call ? 'call' : 'goto', hex(target, 4));
    }
    const top = w >> 8, k = hex2(w & 0xFF);
    if (top >= 0x30 && top <= 0x33) return put(r, 2, 'movlw', k);
    if (top >= 0x34 && top <= 0x37) { f.isRet = true; return put(r, 2, 'retlw', k); }
    switch (top) {
      case 0x38: return put(r, 2, 'iorlw', k);
      case 0x39: return put(r, 2, 'andlw', k);
      case 0x3A: return put(r, 2, 'xorlw', k);
      case 0x3C: case 0x3D: return put(r, 2, 'sublw', k);
      case 0x3E: case 0x3F: return put(r, 2, 'addlw', k);
    }
    return invalid(r, b, o, 2);
  }
  return { arch: 'pic16', wordBytes: 2, minInsnBytes: 2, maxInsnBytes: 2, alignment: 2, resyncStep: 2, disasm };
}

// ---------- PIC12 (12-bit baseline) ----------
export function createPic12(opt) {
  const r = makeResult(); const f = r.flags;
  const d5 = (w) => (w & 0x20 ? ', f' : ', w');
  function disasm(b, o, a) {
    begin(r, b, o);
    if (b.length - o < 2) return invalid(r, b, o, 1);
    const raw = b[o] | b[o + 1] << 8;
    if (raw & 0xF000) return invalid(r, b, o, 2);
    const w = raw, h = w >> 6, fr = hex2(w & 0x1F);
    if (w < 0x400 && h < 2) { // 0x000-0x07F
      switch (w) {
        case 0x000: return put(r, 2, 'nop');
        case 0x002: return put(r, 2, 'option');
        case 0x003: return put(r, 2, 'sleep');
        case 0x004: return put(r, 2, 'clrwdt');
        case 0x005: case 0x006: case 0x007: return put(r, 2, 'tris', '' + (w & 7));
      }
      if ((w & 0x7E0) === 0x020) return put(r, 2, 'movwf', fr);
      if (w === 0x040) return put(r, 2, 'clrw');
      if ((w & 0x7E0) === 0x060) return put(r, 2, 'clrf', fr);
      return invalid(r, b, o, 2);
    }
    if (w < 0x400) { // 0x080-0x3FF byte ops
      if (h === 0x0B || h === 0x0F) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
      return put(r, 2, P16_BYTE[h], fr + d5(w));
    }
    const t = w >> 8;
    if (t < 8) {
      const s = (w >> 8) & 3; // 0x4xx-0x7xx
      const bit = (w >> 5) & 7;
      if (s >= 2) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
      return put(r, 2, ['bcf', 'bsf', 'btfsc', 'btfss'][s], fr + ', ' + bit);
    }
    const k = w & 0xFF;
    switch (w >> 8) {
      case 8: f.isRet = true; return put(r, 2, 'retlw', hex2(k));
      case 9: { const tt = ((((a >> 1) & ~0x1FF) | k) * 2); f.isCall = true; tgt(r, 'call', tt); return put(r, 2, 'call', hex(tt, 4)); }
      case 10: case 11: { const kk = w & 0x1FF; const tt = ((((a >> 1) & ~0x1FF) | kk) * 2); f.isJump = true; tgt(r, 'jump', tt); return put(r, 2, 'goto', hex(tt, 4)); }
      case 12: return put(r, 2, 'movlw', hex2(k));
      case 13: return put(r, 2, 'iorlw', hex2(k));
      case 14: return put(r, 2, 'andlw', hex2(k));
      default: return put(r, 2, 'xorlw', hex2(k));
    }
  }
  return { arch: 'pic12', wordBytes: 2, minInsnBytes: 2, maxInsnBytes: 2, alignment: 2, resyncStep: 2, disasm };
}

// ---------- PIC18 ----------
const P18_BYTE = { 0x04: 'decf', 0x10: 'iorwf', 0x14: 'andwf', 0x18: 'xorwf', 0x1C: 'comf', 0x20: 'addwfc', 0x24: 'addwf', 0x28: 'incf', 0x2C: 'decfsz',
  0x30: 'rrcf', 0x34: 'rlcf', 0x38: 'swapf', 0x3C: 'incfsz', 0x40: 'rrncf', 0x44: 'rlncf', 0x48: 'infsnz', 0x4C: 'dcfsnz', 0x50: 'movf',
  0x54: 'subfwb', 0x58: 'subwfb', 0x5C: 'subwf' };
const P18_SKIP = { decfsz: 1, incfsz: 1, infsnz: 1, dcfsnz: 1 };
const P18_FILE = ['cpfslt', 'cpfseq', 'cpfsgt', 'tstfsz', 'setf', 'clrf', 'negf', 'movwf'];
const P18_LIT = { 0x08: 'sublw', 0x09: 'iorlw', 0x0A: 'xorlw', 0x0B: 'andlw', 0x0C: 'retlw', 0x0D: 'mullw', 0x0E: 'movlw', 0x0F: 'addlw' };
const P18_BR = { 0xE0: 'bz', 0xE1: 'bnz', 0xE2: 'bc', 0xE3: 'bnc', 0xE4: 'bov', 0xE5: 'bnov', 0xE6: 'bn', 0xE7: 'bnn' };
const P18_NOARG = { 0x0000: 'nop', 0x0003: 'sleep', 0x0004: 'clrwdt', 0x0005: 'push', 0x0006: 'pop', 0x0007: 'daw', 0x0008: 'tblrd*', 0x0009: 'tblrd*+',
  0x000A: 'tblrd*-', 0x000B: 'tblrd+*', 0x000C: 'tblwt*', 0x000D: 'tblwt*+', 0x000E: 'tblwt*-', 0x000F: 'tblwt+*', 0x00FF: 'reset' };
export function createPic18(opt) {
  opt = opt || {};
  const ext = opt.extended !== false;
  const r = makeResult(); const f = r.flags;
  const acc = (w) => (w & 0x100 ? 'b' : 'a');
  function disasm(b, o, a) {
    begin(r, b, o);
    const left = b.length - o;
    if (left < 2) return invalid(r, b, o, 1);
    const w = b[o] | b[o + 1] << 8, hi = w >> 8, lo = w & 0xFF;
    const w2 = left >= 4 ? (b[o + 2] | b[o + 3] << 8) : -1;
    if (hi === 0) {
      const n = P18_NOARG[w]; if (n !== undefined) return put(r, 2, n);
      switch (w) {
        case 0x0010: f.isRet = true; return put(r, 2, 'retfie');
        case 0x0011: f.isRet = true; return put(r, 2, 'retfie', '1');
        case 0x0012: f.isRet = true; return put(r, 2, 'return');
        case 0x0013: f.isRet = true; return put(r, 2, 'return', '1');
        case 0x0014: if (ext) { f.isCall = true; return put(r, 2, 'callw'); } break;
      }
      return invalid(r, b, o, 2);
    }
    if (hi === 1) return lo < 16 ? put(r, 2, 'movlb', hex2(lo)) : invalid(r, b, o, 2);
    if (hi >= 0x02 && hi <= 0x03) return put(r, 2, 'mulwf', hex2(lo) + ', ' + acc(w));
    if (hi < 0x60) {
      const base = hi & 0xFC, m = hi < 0x08 ? P18_BYTE[0x04] : (hi < 0x10 ? P18_LIT[hi] : P18_BYTE[base]);
      if (m === undefined) return invalid(r, b, o, 2);
      if (hi >= 0x08 && hi < 0x10) { if (hi === 0x0C) f.isRet = true; return put(r, 2, m, hex2(lo)); }
      if (P18_SKIP[m]) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
      return put(r, 2, m, hex2(lo) + ((hi & 2) ? ', f' : ', w') + ', ' + acc(w));
    }
    if (hi < 0x70) {
      const m = P18_FILE[(hi >> 1) & 7];
      if (hi < 0x68) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
      return put(r, 2, m, hex2(lo) + ', ' + acc(w));
    }
    if (hi < 0xC0) {
      const bit = (hi >> 1) & 7, g = hi >> 4; // 7 btg, 8 bsf, 9 bcf, A btfss, B btfsc
      if (g >= 0xA) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
      return put(r, 2, ['btg', 'bsf', 'bcf', 'btfss', 'btfsc'][g - 7], hex2(lo) + ', ' + bit + ', ' + acc(w));
    }
    if (hi < 0xD0) { // movff
      if (w2 < 0 || (w2 >> 12) !== 0xF) return invalid(r, b, o, 2);
      return put(r, 4, 'movff', hex4(w & 0xFFF) + ', ' + hex4(w2 & 0xFFF));
    }
    if (hi < 0xE0) {
      let n = w & 0x7FF; if (n & 0x400) n -= 0x800;
      const t = a + 2 + 2 * n, call = hi >= 0xD8;
      tgt(r, call ? 'call' : 'jump', t); if (call) f.isCall = true; else f.isJump = true;
      return put(r, 2, call ? 'rcall' : 'bra', hex(t, 4));
    }
    if (hi < 0xE8) {
      let n = lo; if (n & 0x80) n -= 256;
      const t = a + 2 + 2 * n; f.isCondBranch = true; tgt(r, 'branch', t);
      return put(r, 2, P18_BR[hi], hex(t, 4));
    }
    if (hi < 0xEC) {
      if (!ext) return invalid(r, b, o, 2);
      const kk = lo & 0x3F, fsr = (lo >> 6) & 3;
      switch (hi) {
        case 0xE8: if (fsr === 3) { f.isRet = true; return put(r, 2, 'addulnk', hex2(kk)); } return put(r, 2, 'addfsr', fsr + ', ' + hex2(kk));
        case 0xE9: if (fsr === 3) { f.isRet = true; return put(r, 2, 'subulnk', hex2(kk)); } return put(r, 2, 'subfsr', fsr + ', ' + hex2(kk));
        case 0xEA: return put(r, 2, 'pushl', hex2(lo));
        default: { // 0xEB movsf / movss
          if (w2 < 0 || (w2 >> 12) !== 0xF) return invalid(r, b, o, 2);
          if (lo & 0x80) { if (w2 & 0xF80) return invalid(r, b, o, 2); return put(r, 4, 'movss', '[' + hex2(lo & 0x7F) + '], [' + hex2(w2 & 0x7F) + ']'); }
          return put(r, 4, 'movsf', '[' + hex2(lo & 0x7F) + '], ' + hex4(w2 & 0xFFF));
        }
      }
    }
    if (hi === 0xEC || hi === 0xED || hi === 0xEF) {
      if (w2 < 0 || (w2 >> 12) !== 0xF) return invalid(r, b, o, 2);
      const k = (lo | ((w2 & 0xFFF) << 8)) * 2;
      if (hi === 0xEF) { f.isJump = true; tgt(r, 'jump', k); return put(r, 4, 'goto', hex(k, 6)); }
      f.isCall = true; tgt(r, 'call', k);
      return put(r, 4, 'call', hex(k, 6) + (hi === 0xED ? ', 1' : ', 0'));
    }
    if (hi === 0xEE) { // lfsr 1110 1110 00ff kkkk / 1111 0000 kkkk kkkk
      if (lo & 0xC0) return invalid(r, b, o, 2);
      if (w2 < 0 || (w2 >> 8) !== 0xF0) return invalid(r, b, o, 2);
      return put(r, 4, 'lfsr', ((lo >> 4) & 3) + ', ' + hex(((lo & 15) << 8) | (w2 & 0xFF), 3));
    }
    return put(r, 2, 'nop'); // 0xFxxx
  }
  return { arch: 'pic18', wordBytes: 2, minInsnBytes: 2, maxInsnBytes: 4, alignment: 2, resyncStep: 2, disasm };
}
