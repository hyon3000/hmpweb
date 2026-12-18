// 6502 / 65C02 disassembler (own table built from the public MOS/WDC instruction lists).
import { makeResult, begin, put, tgt, invalid, hex2, hex4 } from './common.mjs';
const IMP = 0, ACC = 1, IMM = 2, ZP = 3, ZPX = 4, ZPY = 5, ABS = 6, ABX = 7, ABY = 8, IND = 9, IZX = 10, IZY = 11, REL = 12, IZP = 13, IAX = 14, ZPR = 15;
const MODELEN = [1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 2, 2, 2, 2, 3, 3];
const NMOS = {
  adc: [IMM, 0x69, ZP, 0x65, ZPX, 0x75, ABS, 0x6D, ABX, 0x7D, ABY, 0x79, IZX, 0x61, IZY, 0x71],
  and: [IMM, 0x29, ZP, 0x25, ZPX, 0x35, ABS, 0x2D, ABX, 0x3D, ABY, 0x39, IZX, 0x21, IZY, 0x31],
  asl: [ACC, 0x0A, ZP, 0x06, ZPX, 0x16, ABS, 0x0E, ABX, 0x1E],
  bcc: [REL, 0x90], bcs: [REL, 0xB0], beq: [REL, 0xF0], bmi: [REL, 0x30], bne: [REL, 0xD0], bpl: [REL, 0x10], bvc: [REL, 0x50], bvs: [REL, 0x70],
  bit: [ZP, 0x24, ABS, 0x2C], brk: [IMP, 0x00], clc: [IMP, 0x18], cld: [IMP, 0xD8], cli: [IMP, 0x58], clv: [IMP, 0xB8],
  cmp: [IMM, 0xC9, ZP, 0xC5, ZPX, 0xD5, ABS, 0xCD, ABX, 0xDD, ABY, 0xD9, IZX, 0xC1, IZY, 0xD1],
  cpx: [IMM, 0xE0, ZP, 0xE4, ABS, 0xEC], cpy: [IMM, 0xC0, ZP, 0xC4, ABS, 0xCC],
  dec: [ZP, 0xC6, ZPX, 0xD6, ABS, 0xCE, ABX, 0xDE], dex: [IMP, 0xCA], dey: [IMP, 0x88],
  eor: [IMM, 0x49, ZP, 0x45, ZPX, 0x55, ABS, 0x4D, ABX, 0x5D, ABY, 0x59, IZX, 0x41, IZY, 0x51],
  inc: [ZP, 0xE6, ZPX, 0xF6, ABS, 0xEE, ABX, 0xFE], inx: [IMP, 0xE8], iny: [IMP, 0xC8],
  jmp: [ABS, 0x4C, IND, 0x6C], jsr: [ABS, 0x20],
  lda: [IMM, 0xA9, ZP, 0xA5, ZPX, 0xB5, ABS, 0xAD, ABX, 0xBD, ABY, 0xB9, IZX, 0xA1, IZY, 0xB1],
  ldx: [IMM, 0xA2, ZP, 0xA6, ZPY, 0xB6, ABS, 0xAE, ABY, 0xBE], ldy: [IMM, 0xA0, ZP, 0xA4, ZPX, 0xB4, ABS, 0xAC, ABX, 0xBC],
  lsr: [ACC, 0x4A, ZP, 0x46, ZPX, 0x56, ABS, 0x4E, ABX, 0x5E], nop: [IMP, 0xEA],
  ora: [IMM, 0x09, ZP, 0x05, ZPX, 0x15, ABS, 0x0D, ABX, 0x1D, ABY, 0x19, IZX, 0x01, IZY, 0x11],
  pha: [IMP, 0x48], php: [IMP, 0x08], pla: [IMP, 0x68], plp: [IMP, 0x28],
  rol: [ACC, 0x2A, ZP, 0x26, ZPX, 0x36, ABS, 0x2E, ABX, 0x3E], ror: [ACC, 0x6A, ZP, 0x66, ZPX, 0x76, ABS, 0x6E, ABX, 0x7E],
  rti: [IMP, 0x40], rts: [IMP, 0x60],
  sbc: [IMM, 0xE9, ZP, 0xE5, ZPX, 0xF5, ABS, 0xED, ABX, 0xFD, ABY, 0xF9, IZX, 0xE1, IZY, 0xF1],
  sec: [IMP, 0x38], sed: [IMP, 0xF8], sei: [IMP, 0x78],
  sta: [ZP, 0x85, ZPX, 0x95, ABS, 0x8D, ABX, 0x9D, ABY, 0x99, IZX, 0x81, IZY, 0x91],
  stx: [ZP, 0x86, ZPY, 0x96, ABS, 0x8E], sty: [ZP, 0x84, ZPX, 0x94, ABS, 0x8C],
  tax: [IMP, 0xAA], tay: [IMP, 0xA8], tsx: [IMP, 0xBA], txa: [IMP, 0x8A], txs: [IMP, 0x9A], tya: [IMP, 0x98],
};
const CMOS = {
  bra: [REL, 0x80], phx: [IMP, 0xDA], phy: [IMP, 0x5A], plx: [IMP, 0xFA], ply: [IMP, 0x7A],
  stz: [ZP, 0x64, ZPX, 0x74, ABS, 0x9C, ABX, 0x9E], trb: [ZP, 0x14, ABS, 0x1C], tsb: [ZP, 0x04, ABS, 0x0C],
  wai: [IMP, 0xCB], stp: [IMP, 0xDB],
};
const CMOS_EXTRA = [ // [mnemonic, mode, opcode] additions to existing mnemonics
  ['inc', ACC, 0x1A], ['dec', ACC, 0x3A], ['bit', IMM, 0x89], ['bit', ZPX, 0x34], ['bit', ABX, 0x3C], ['jmp', IAX, 0x7C],
  ['ora', IZP, 0x12], ['and', IZP, 0x32], ['eor', IZP, 0x52], ['adc', IZP, 0x72], ['sta', IZP, 0x92], ['lda', IZP, 0xB2], ['cmp', IZP, 0xD2], ['sbc', IZP, 0xF2],
];
function build(cmos) {
  const M = new Array(256).fill(null); // [mnemonic, mode]
  const add = (mn, mode, op) => { M[op] = [mn, mode]; };
  for (const mn in NMOS) { const a = NMOS[mn]; for (let i = 0; i < a.length; i += 2) add(mn, a[i], a[i + 1]); }
  if (cmos) {
    for (const mn in CMOS) { const a = CMOS[mn]; for (let i = 0; i < a.length; i += 2) add(mn, a[i], a[i + 1]); }
    for (const e of CMOS_EXTRA) add(e[0], e[1], e[2]);
    for (let n = 0; n < 8; n++) { add('rmb' + n, ZP, 0x07 + 16 * n); add('smb' + n, ZP, 0x87 + 16 * n); add('bbr' + n, ZPR, 0x0F + 16 * n); add('bbs' + n, ZPR, 0x8F + 16 * n); }
  }
  return M;
}
export const M6502_TABLE = build(false), M65C02_TABLE = build(true);
export function create6502(opt) {
  opt = opt || {};
  const cmos = !!opt.cmos;
  const T = cmos ? M65C02_TABLE : M6502_TABLE;
  const r = makeResult(); const f = r.flags;
  function disasm(b, o, a) {
    begin(r, b, o);
    const left = b.length - o;
    if (left < 1) return invalid(r, b, o, 1);
    const op = b[o], t = T[op];
    if (t === null) return invalid(r, b, o, 1);
    const mode = t[1], n = MODELEN[mode] + (mode === ZPR ? 0 : 0);
    const len = mode === ZPR ? 3 : n;
    if (left < len) return invalid(r, b, o, 1);
    const m = t[0];
    const b1 = len > 1 ? b[o + 1] : 0, w = len > 2 ? (b[o + 1] | b[o + 2] << 8) : 0;
    let s = '';
    switch (mode) {
      case IMP: break;
      case ACC: s = 'a'; break;
      case IMM: s = '#' + hex2(b1); break;
      case ZP: s = hex2(b1); tgt(r, 'data', b1); break;
      case ZPX: s = hex2(b1) + ', x'; tgt(r, 'data', b1); break;
      case ZPY: s = hex2(b1) + ', y'; tgt(r, 'data', b1); break;
      case ABS: s = hex4(w); break;
      case ABX: s = hex4(w) + ', x'; tgt(r, 'data', w); break;
      case ABY: s = hex4(w) + ', y'; tgt(r, 'data', w); break;
      case IND: s = '(' + hex4(w) + ')'; tgt(r, 'data', w); break;
      case IAX: s = '(' + hex4(w) + ', x)'; tgt(r, 'data', w); break;
      case IZX: s = '(' + hex2(b1) + ', x)'; break;
      case IZY: s = '(' + hex2(b1) + '), y'; break;
      case IZP: s = '(' + hex2(b1) + ')'; break;
      case REL: { const d = b1 > 127 ? b1 - 256 : b1; const t2 = (a + 2 + d) & 0xFFFF; s = hex4(t2); f.isCondBranch = op !== 0x80; f.isJump = op === 0x80; tgt(r, op === 0x80 ? 'jump' : 'branch', t2); break; }
      case ZPR: { const d = b[o + 2] > 127 ? b[o + 2] - 256 : b[o + 2]; const t2 = (a + 3 + d) & 0xFFFF; s = hex2(b1) + ', ' + hex4(t2); f.isCondBranch = true; tgt(r, 'branch', t2); break; }
    }
    if (mode === ABS) {
      if (op === 0x20) { f.isCall = true; tgt(r, 'call', w); }
      else if (op === 0x4C) { f.isJump = true; tgt(r, 'jump', w); }
      else tgt(r, 'data', w);
    } else if (mode === IND || mode === IAX) f.isJump = true;
    if (op === 0x60 || op === 0x40) f.isRet = true;
    return put(r, len, m, s);
  }
  return { arch: cmos ? '65c02' : '6502', wordBytes: 1, minInsnBytes: 1, maxInsnBytes: 3, alignment: 1, resyncStep: 1, disasm };
}
