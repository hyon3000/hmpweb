// MCS-51 (8051/8052) disassembler. 255 valid opcodes (0xA5 reserved).
import { makeResult, begin, put, tgt, invalid, hex2, hex4 } from './common.mjs';

export const SFR51 = { 0x80: 'P0', 0x81: 'SP', 0x82: 'DPL', 0x83: 'DPH', 0x87: 'PCON', 0x88: 'TCON', 0x89: 'TMOD', 0x8A: 'TL0', 0x8B: 'TL1', 0x8C: 'TH0', 0x8D: 'TH1',
  0x90: 'P1', 0x98: 'SCON', 0x99: 'SBUF', 0xA0: 'P2', 0xA8: 'IE', 0xB0: 'P3', 0xB8: 'IP', 0xD0: 'PSW', 0xE0: 'ACC', 0xF0: 'B' };
export const SFR52 = { 0xC8: 'T2CON', 0xC9: 'T2MOD', 0xCA: 'RCAP2L', 0xCB: 'RCAP2H', 0xCC: 'TL2', 0xCD: 'TH2' };

// operand kinds
const A_ = 1, C_ = 2, AB = 3, DPTR = 4, ATDPTR = 5, ATAPC = 6, ATADPTR = 7, IMM8 = 8, IMM16 = 9, DIR = 10, BIT = 11, NBIT = 12, REL = 13, A11 = 14, A16 = 15;
const RN = 16, ATRI = 32; // +n
// per-opcode: [mnemonic, op1, op2, op3]; bytes derived
const T = new Array(256).fill(null);
function def(op, m, a, b, c) { T[op] = [m, a || 0, b || 0, c || 0]; }
(function build() {
  def(0x00, 'nop');
  for (let i = 0; i < 16; i++) { const op = 0x01 + 0x10 * i; def(op, i & 1 ? 'acall' : 'ajmp', A11); }
  def(0x02, 'ljmp', A16); def(0x12, 'lcall', A16); def(0x22, 'ret'); def(0x32, 'reti');
  const rot = { 0x03: 'rr', 0x13: 'rrc', 0x23: 'rl', 0x33: 'rlc' }; for (const k in rot) def(+k, rot[k], A_);
  // inc/dec
  def(0x04, 'inc', A_); def(0x05, 'inc', DIR); def(0x14, 'dec', A_); def(0x15, 'dec', DIR);
  for (let i = 0; i < 2; i++) { def(0x06 + i, 'inc', ATRI + i); def(0x16 + i, 'dec', ATRI + i); }
  for (let i = 0; i < 8; i++) { def(0x08 + i, 'inc', RN + i); def(0x18 + i, 'dec', RN + i); }
  // arithmetic with A: add 2x, addc 3x, orl 4x, anl 5x, xrl 6x, subb 9x
  const ar = { 0x20: 'add', 0x30: 'addc', 0x40: 'orl', 0x50: 'anl', 0x60: 'xrl', 0x90: 'subb' };
  for (const k in ar) {
    const b0 = +k, m = ar[k];
    def(b0 + 4, m, A_, IMM8); def(b0 + 5, m, A_, DIR);
    def(b0 + 6, m, A_, ATRI); def(b0 + 7, m, A_, ATRI + 1);
    for (let i = 0; i < 8; i++) def(b0 + 8 + i, m, A_, RN + i);
  }
  // orl/anl/xrl direct forms
  const lg = { 0x40: 'orl', 0x50: 'anl', 0x60: 'xrl' };
  for (const k in lg) { def(+k + 2, lg[k], DIR, A_); def(+k + 3, lg[k], DIR, IMM8); }
  def(0x10, 'jbc', BIT, REL); def(0x20, 'jb', BIT, REL); def(0x30, 'jnb', BIT, REL);
  def(0x40, 'jc', REL); def(0x50, 'jnc', REL); def(0x60, 'jz', REL); def(0x70, 'jnz', REL); def(0x80, 'sjmp', REL);
  def(0x72, 'orl', C_, BIT); def(0x73, 'jmp', ATADPTR);
  def(0x74, 'mov', A_, IMM8); def(0x75, 'mov', DIR, IMM8);
  for (let i = 0; i < 2; i++) def(0x76 + i, 'mov', ATRI + i, IMM8);
  for (let i = 0; i < 8; i++) def(0x78 + i, 'mov', RN + i, IMM8);
  def(0x82, 'anl', C_, BIT); def(0x83, 'movc', A_, ATAPC); def(0x84, 'div', AB);
  def(0x85, 'mov', DIR, DIR);
  for (let i = 0; i < 2; i++) def(0x86 + i, 'mov', DIR, ATRI + i);
  for (let i = 0; i < 8; i++) def(0x88 + i, 'mov', DIR, RN + i);
  def(0x90, 'mov', DPTR, IMM16); def(0x92, 'mov', BIT, C_); def(0x93, 'movc', A_, ATADPTR);
  def(0xA0, 'orl', C_, NBIT); def(0xA2, 'mov', C_, BIT); def(0xA3, 'inc', DPTR); def(0xA4, 'mul', AB);
  for (let i = 0; i < 2; i++) def(0xA6 + i, 'mov', ATRI + i, DIR);
  for (let i = 0; i < 8; i++) def(0xA8 + i, 'mov', RN + i, DIR);
  def(0xB0, 'anl', C_, NBIT); def(0xB2, 'cpl', BIT); def(0xB3, 'cpl', C_);
  def(0xB4, 'cjne', A_, IMM8, REL); def(0xB5, 'cjne', A_, DIR, REL);
  for (let i = 0; i < 2; i++) def(0xB6 + i, 'cjne', ATRI + i, IMM8, REL);
  for (let i = 0; i < 8; i++) def(0xB8 + i, 'cjne', RN + i, IMM8, REL);
  def(0xC0, 'push', DIR); def(0xC2, 'clr', BIT); def(0xC3, 'clr', C_); def(0xC4, 'swap', A_); def(0xC5, 'xch', A_, DIR);
  for (let i = 0; i < 2; i++) def(0xC6 + i, 'xch', A_, ATRI + i);
  for (let i = 0; i < 8; i++) def(0xC8 + i, 'xch', A_, RN + i);
  def(0xD0, 'pop', DIR); def(0xD2, 'setb', BIT); def(0xD3, 'setb', C_); def(0xD4, 'da', A_); def(0xD5, 'djnz', DIR, REL);
  for (let i = 0; i < 2; i++) def(0xD6 + i, 'xchd', A_, ATRI + i);
  for (let i = 0; i < 8; i++) def(0xD8 + i, 'djnz', RN + i, REL);
  def(0xE0, 'movx', A_, ATDPTR);
  for (let i = 0; i < 2; i++) { def(0xE2 + i, 'movx', A_, ATRI + i); def(0xF2 + i, 'movx', ATRI + i, A_); }
  def(0xE4, 'clr', A_); def(0xE5, 'mov', A_, DIR);
  for (let i = 0; i < 2; i++) def(0xE6 + i, 'mov', A_, ATRI + i);
  for (let i = 0; i < 8; i++) def(0xE8 + i, 'mov', A_, RN + i);
  def(0xF0, 'movx', ATDPTR, A_); def(0xF4, 'cpl', A_); def(0xF5, 'mov', DIR, A_);
  for (let i = 0; i < 2; i++) def(0xF6 + i, 'mov', ATRI + i, A_);
  for (let i = 0; i < 8; i++) def(0xF8 + i, 'mov', RN + i, A_);
})();
// instruction length per opcode
const LEN = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const t = T[i]; if (!t) { LEN[i] = 1; continue; }
  let n = 1;
  for (let j = 1; j <= 3; j++) {
    const k = t[j];
    if (k === IMM8 || k === DIR || k === BIT || k === NBIT || k === REL || k === A11) n += 1;
    else if (k === IMM16 || k === A16) n += 2;
  }
  LEN[i] = n;
}
export const I51_LEN = LEN;
export const I51_TABLE = T;
const RNAME = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];

export function createI8051(opt) {
  opt = opt || {};
  const sfr = Object.assign({}, SFR51, opt.chip === '8052' || opt.chip === 8052 ? SFR52 : null, opt.sfr || null);
  const r = makeResult(); const f = r.flags;
  const dirName = (d) => (d >= 0x80 && sfr[d]) || hex2(d);
  const bitName = (x) => {
    if (x < 0x80) return hex2(0x20 + (x >> 3)) + '.' + (x & 7);
    const nm = sfr[x & 0xF8]; return nm ? nm + '.' + (x & 7) : hex2(x);
  };
  function disasm(b, o, a) {
    begin(r, b, o);
    const left = b.length - o;
    if (left < 1) return invalid(r, b, o, 1);
    const op = b[o], t = T[op];
    if (t === null) return invalid(r, b, o, 1);
    const n = LEN[op];
    if (left < n) return invalid(r, b, o, 1);
    let p = o + 1, s = '';
    const end = a + n;
    for (let j = 1; j <= 3; j++) {
      const k = t[j]; if (k === 0) break;
      let x;
      if (k >= ATRI) x = '@r' + (k - ATRI);
      else if (k >= RN) x = RNAME[k - RN];
      else switch (k) {
        case A_: x = 'a'; break;
        case C_: x = 'c'; break;
        case AB: x = 'ab'; break;
        case DPTR: x = 'dptr'; break;
        case ATDPTR: x = '@dptr'; break;
        case ATAPC: x = '@a+pc'; break;
        case ATADPTR: x = '@a+dptr'; break;
        case IMM8: x = '#' + hex2(b[p++]); break;
        case IMM16: x = '#' + hex4(b[p] << 8 | b[p + 1]); p += 2; break;
        case DIR: {
          let d;
          if (op === 0x85 && j === 1) { d = b[p + 1]; } // src is first byte, dst second: printed dst first
          else if (op === 0x85 && j === 2) { d = b[p - 1]; }
          else d = b[p];
          if (op === 0x85) { if (j === 2) p++; } else p++;
          x = dirName(d); tgt(r, d >= 0x80 ? 'io' : 'data', d); break;
        }
        case BIT: x = bitName(b[p++]); break;
        case NBIT: x = '/' + bitName(b[p++]); break;
        case REL: { let d = b[p++]; if (d > 127) d -= 256; const tt = (end + d) & 0xFFFF; x = hex4(tt); tgt(r, 'branch', tt); break; }
        case A11: { const tt = (end & 0xF800) | ((op & 0xE0) << 3) | b[p++]; x = hex4(tt); tgt(r, op & 0x10 ? 'call' : 'jump', tt); break; }
        case A16: { const tt = b[p] << 8 | b[p + 1]; p += 2; x = hex4(tt); tgt(r, op === 0x12 ? 'call' : 'jump', tt); break; }
      }
      s += j > 1 ? ', ' + x : x;
    }
    // mov dir,dir: first DIR consumed bytes oddly; recompute exactly
    if (op === 0x85) {
      const src = b[o + 1], dst = b[o + 2];
      s = dirName(dst) + ', ' + dirName(src); r.targets.length = 0;
      tgt(r, dst >= 0x80 ? 'io' : 'data', dst); tgt(r, src >= 0x80 ? 'io' : 'data', src);
    }
    const m = t[0];
    switch (m) {
      case 'ajmp': case 'ljmp': case 'sjmp': case 'jmp': f.isJump = true; break;
      case 'acall': case 'lcall': f.isCall = true; break;
      case 'ret': case 'reti': f.isRet = true; break;
      case 'jc': case 'jnc': case 'jz': case 'jnz': case 'jb': case 'jnb': case 'jbc': case 'cjne': case 'djnz': f.isCondBranch = true; break;
    }
    // jump kind for relative conditional/unconditional targets
    if (m === 'sjmp') r.targets[0].kind = 'jump';
    return put(r, n, m, s);
  }
  return { arch: '8051', wordBytes: 1, minInsnBytes: 1, maxInsnBytes: 3, alignment: 1, resyncStep: 1, disasm };
}
