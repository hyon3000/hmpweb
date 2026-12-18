// AVR8 disassembler. Input address/targets are BYTE addresses (like avr-objdump).
// Relative operands are printed objdump-style: ".+N" / ".-N" where N = 2*k (relative to next insn).
import { makeResult, begin, put, tgt, invalid, hex2, hex4, hex } from './common.mjs';

// ATmega328P I/O-space names (I/O address 0x00-0x3F as used by in/out/sbi/cbi)
export const AVR_IO = {
  0x03: 'PINB', 0x04: 'DDRB', 0x05: 'PORTB', 0x06: 'PINC', 0x07: 'DDRC', 0x08: 'PORTC', 0x09: 'PIND', 0x0A: 'DDRD', 0x0B: 'PORTD',
  0x15: 'TIFR0', 0x16: 'TIFR1', 0x17: 'TIFR2', 0x1B: 'PCIFR', 0x1C: 'EIFR', 0x1D: 'EIMSK', 0x1E: 'GPIOR0', 0x1F: 'EECR', 0x20: 'EEDR',
  0x21: 'EEARL', 0x22: 'EEARH', 0x23: 'GTCCR', 0x24: 'TCCR0A', 0x25: 'TCCR0B', 0x26: 'TCNT0', 0x27: 'OCR0A', 0x28: 'OCR0B',
  0x2A: 'GPIOR1', 0x2B: 'GPIOR2', 0x2C: 'SPCR', 0x2D: 'SPSR', 0x2E: 'SPDR', 0x30: 'ACSR', 0x33: 'SMCR', 0x34: 'MCUSR', 0x35: 'MCUCR',
  0x37: 'SPMCSR', 0x3B: 'RAMPZ', 0x3D: 'SPL', 0x3E: 'SPH', 0x3F: 'SREG',
};
const R = []; for (let i = 0; i < 32; i++) R.push('r' + i);
const FLAG = ['c', 'z', 'n', 'v', 's', 'h', 't', 'i'];
const BRS = ['brcs', 'breq', 'brmi', 'brvs', 'brlt', 'brhs', 'brts', 'brie'];
const BRC = ['brcc', 'brne', 'brpl', 'brvc', 'brge', 'brhc', 'brtc', 'brid'];
// alias names (informational): brcs=brlo, brcc=brsh
export const AVR_ALIASES = { brcs: 'brlo', brcc: 'brsh' };
const LD9 = { 1: 'Z+', 2: '-Z', 9: 'Y+', 10: '-Y', 12: 'X', 13: 'X+', 14: '-X' };
const rel = (k) => (k < 0 ? '.' + 2 * k : '.+' + 2 * k);

export function createAvr(opt) {
  opt = opt || {};
  const io = opt.ioNames ? AVR_IO : null;
  const ion = (a) => (io && io[a]) || hex2(a);
  const r = makeResult();
  const f = r.flags;
  function disasm(b, o, a) {
    begin(r, b, o);
    if (b.length - o < 2) return invalid(r, b, o, 1);
    const w = b[o] | b[o + 1] << 8;
    const d5 = (w >> 4) & 31, r5 = (w & 15) | ((w >> 5) & 16);
    switch (w >> 12) {
      case 0: {
        const h = w >> 8;
        if (h === 0) return w === 0 ? put(r, 2, 'nop') : invalid(r, b, o, 2);
        if (h === 1) return put(r, 2, 'movw', R[((w >> 4) & 15) * 2] + ', ' + R[(w & 15) * 2]);
        if (h === 2) return put(r, 2, 'muls', R[16 + ((w >> 4) & 15)] + ', ' + R[16 + (w & 15)]);
        if (h === 3) {
          const m = (w & 0x88) === 0 ? 'mulsu' : (w & 0x88) === 8 ? 'fmul' : (w & 0x88) === 0x80 ? 'fmuls' : 'fmulsu';
          return put(r, 2, m, R[16 + ((w >> 4) & 7)] + ', ' + R[16 + (w & 7)]);
        }
        const s = (w >> 10) & 3;
        if (s === 1) return put(r, 2, 'cpc', R[d5] + ', ' + R[r5]);
        if (s === 2) return put(r, 2, 'sbc', R[d5] + ', ' + R[r5]);
        return d5 === r5 ? put(r, 2, 'lsl', R[d5]) : put(r, 2, 'add', R[d5] + ', ' + R[r5]);
      }
      case 1: {
        const s = (w >> 10) & 3;
        if (s === 0) { f.isCondBranch = true; tgt(r, 'branch', a + 4); return put(r, 2, 'cpse', R[d5] + ', ' + R[r5]); }
        if (s === 1) return put(r, 2, 'cp', R[d5] + ', ' + R[r5]);
        if (s === 2) return put(r, 2, 'sub', R[d5] + ', ' + R[r5]);
        return d5 === r5 ? put(r, 2, 'rol', R[d5]) : put(r, 2, 'adc', R[d5] + ', ' + R[r5]);
      }
      case 2: {
        const s = (w >> 10) & 3;
        if (s === 0) return d5 === r5 ? put(r, 2, 'tst', R[d5]) : put(r, 2, 'and', R[d5] + ', ' + R[r5]);
        if (s === 1) return d5 === r5 ? put(r, 2, 'clr', R[d5]) : put(r, 2, 'eor', R[d5] + ', ' + R[r5]);
        if (s === 2) return put(r, 2, 'or', R[d5] + ', ' + R[r5]);
        return put(r, 2, 'mov', R[d5] + ', ' + R[r5]);
      }
      case 3: case 4: case 5: case 6: case 7: {
        const k = ((w >> 4) & 0xF0) | (w & 15);
        return put(r, 2, ['cpi', 'sbci', 'subi', 'ori', 'andi'][(w >> 12) - 3], R[16 + ((w >> 4) & 15)] + ', ' + hex2(k));
      }
      case 8: case 10: {
        const q = (w & 7) | ((w >> 7) & 0x18) | ((w >> 8) & 0x20);
        const base = (w & 8) ? 'Y' : 'Z';
        const m = q ? base + '+' + q : base;
        const st = w & 0x200;
        const ins = q ? (st ? 'std' : 'ldd') : (st ? 'st' : 'ld');
        return st ? put(r, 2, ins, m + ', ' + R[d5]) : put(r, 2, ins, R[d5] + ', ' + m);
      }
      case 9: return d9(w, b, o, a, d5, r5);
      case 11: {
        const A = (w & 15) | ((w >> 5) & 0x30);
        tgt(r, 'io', A);
        return (w & 0x800) ? put(r, 2, 'out', ion(A) + ', ' + R[d5]) : put(r, 2, 'in', R[d5] + ', ' + ion(A));
      }
      case 12: case 13: {
        let k = w & 0xFFF; if (k & 0x800) k -= 0x1000;
        const t = a + 2 + 2 * k; tgt(r, (w >> 12) === 12 ? 'jump' : 'call', t);
        if ((w >> 12) === 12) f.isJump = true; else f.isCall = true;
        return put(r, 2, (w >> 12) === 12 ? 'rjmp' : 'rcall', rel(k));
      }
      case 14: return put(r, 2, 'ldi', R[16 + ((w >> 4) & 15)] + ', ' + hex2(((w >> 4) & 0xF0) | (w & 15)));
      default: {
        if ((w & 0x0800) === 0) {
          let k = (w >> 3) & 0x7F; if (k & 0x40) k -= 0x80;
          const s = w & 7; f.isCondBranch = true; tgt(r, 'branch', a + 2 + 2 * k);
          return put(r, 2, (w & 0x400) ? BRC[s] : BRS[s], rel(k));
        }
        if (w & 8) return invalid(r, b, o, 2);
        const s = (w >> 9) & 3, bit = w & 7;
        if (s >= 2) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
        return put(r, 2, ['bld', 'bst', 'sbrc', 'sbrs'][s], R[d5] + ', ' + bit);
      }
    }
  }
  function d9(w, b, o, a, d5, r5) {
    const h = (w >> 8) & 15, lo = w & 15;
    if (h < 4) {
      const ld = h < 2;
      if (lo === 0) { // lds / sts, 32 bit
        if (b.length - o < 4) return invalid(r, b, o, 2);
        const k = b[o + 2] | b[o + 3] << 8; tgt(r, 'data', k);
        return ld ? put(r, 4, 'lds', R[d5] + ', ' + hex4(k)) : put(r, 4, 'sts', hex4(k) + ', ' + R[d5]);
      }
      if (lo === 15) return ld ? put(r, 2, 'pop', R[d5]) : put(r, 2, 'push', R[d5]);
      if (ld) {
        if (lo === 4) return put(r, 2, 'lpm', R[d5] + ', Z');
        if (lo === 5) return put(r, 2, 'lpm', R[d5] + ', Z+');
        if (lo === 6) return put(r, 2, 'elpm', R[d5] + ', Z');
        if (lo === 7) return put(r, 2, 'elpm', R[d5] + ', Z+');
        const m = LD9[lo]; if (m === undefined) return invalid(r, b, o, 2);
        return put(r, 2, 'ld', R[d5] + ', ' + m);
      }
      if (lo === 4) return put(r, 2, 'xch', 'Z, ' + R[d5]);
      if (lo === 5) return put(r, 2, 'las', 'Z, ' + R[d5]);
      if (lo === 6) return put(r, 2, 'lac', 'Z, ' + R[d5]);
      if (lo === 7) return put(r, 2, 'lat', 'Z, ' + R[d5]);
      const m = LD9[lo]; if (m === undefined) return invalid(r, b, o, 2);
      return put(r, 2, 'st', m + ', ' + R[d5]);
    }
    if (h < 6) {
      switch (lo) {
        case 0: return put(r, 2, 'com', R[d5]);
        case 1: return put(r, 2, 'neg', R[d5]);
        case 2: return put(r, 2, 'swap', R[d5]);
        case 3: return put(r, 2, 'inc', R[d5]);
        case 5: return put(r, 2, 'asr', R[d5]);
        case 6: return put(r, 2, 'lsr', R[d5]);
        case 7: return put(r, 2, 'ror', R[d5]);
        case 10: return put(r, 2, 'dec', R[d5]);
        case 8: {
          if (h === 4) {
            if (w & 0x80) { if ((w & 0xFF8F) === 0x9488) return put(r, 2, 'cl' + FLAG[(w >> 4) & 7]); }
            else return put(r, 2, 'se' + FLAG[(w >> 4) & 7]);
            return invalid(r, b, o, 2);
          }
          switch (w) {
            case 0x9508: f.isRet = true; return put(r, 2, 'ret');
            case 0x9518: f.isRet = true; return put(r, 2, 'reti');
            case 0x9588: return put(r, 2, 'sleep');
            case 0x9598: return put(r, 2, 'break');
            case 0x95A8: return put(r, 2, 'wdr');
            case 0x95C8: return put(r, 2, 'lpm');
            case 0x95D8: return put(r, 2, 'elpm');
            case 0x95E8: return put(r, 2, 'spm');
            case 0x95F8: return put(r, 2, 'spm', 'Z+');
          }
          return invalid(r, b, o, 2);
        }
        case 9:
          switch (w) {
            case 0x9409: f.isJump = true; return put(r, 2, 'ijmp');
            case 0x9419: f.isJump = true; return put(r, 2, 'eijmp');
            case 0x9509: f.isCall = true; return put(r, 2, 'icall');
            case 0x9519: f.isCall = true; return put(r, 2, 'eicall');
          }
          return invalid(r, b, o, 2);
        case 11:
          return h === 4 ? put(r, 2, 'des', hex2((w >> 4) & 15)) : invalid(r, b, o, 2);
        case 12: case 13: case 14: case 15: {
          if (b.length - o < 4) return invalid(r, b, o, 2);
          const k = ((((w >> 3) & 0x3E) | (w & 1)) * 65536 + (b[o + 2] | b[o + 3] << 8)) * 2;
          const call = lo >= 14; tgt(r, call ? 'call' : 'jump', k);
          if (call) f.isCall = true; else f.isJump = true;
          return put(r, 4, call ? 'call' : 'jmp', hex(k, k > 0xFFFF ? 6 : 4));
        }
      }
      return invalid(r, b, o, 2);
    }
    if (h === 6 || h === 7) {
      const K = ((w >> 2) & 0x30) | (w & 15);
      return put(r, 2, h === 6 ? 'adiw' : 'sbiw', R[24 + 2 * ((w >> 4) & 3)] + ', ' + K);
    }
    if (h < 12) {
      const A = (w >> 3) & 31;
      if (h === 9 || h === 11) { f.isCondBranch = true; tgt(r, 'branch', a + 4); }
      tgt(r, 'io', A);
      return put(r, 2, ['cbi', 'sbic', 'sbi', 'sbis'][h - 8], ion(A) + ', ' + (w & 7));
    }
    return put(r, 2, 'mul', R[d5] + ', ' + R[r5]);
  }
  return { arch: 'avr', wordBytes: 2, minInsnBytes: 2, maxInsnBytes: 4, alignment: 2, resyncStep: 2, disasm };
}
