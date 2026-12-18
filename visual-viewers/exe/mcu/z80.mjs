// Z80 disassembler (documented instruction set from the Zilog Z80 CPU User Manual, plus IXH/IXL/IYH/IYL forms).
// Algorithmic x/y/z/p/q decoding; unprefixed, CB, ED, DD/FD, DDCB/FDCB.
import { makeResult, begin, put, tgt, invalid, hex2, hex4 } from './common.mjs';
const R8 = ['b', 'c', 'd', 'e', 'h', 'l', '(hl)', 'a'];
const RP = ['bc', 'de', 'hl', 'sp'], RP2 = ['bc', 'de', 'hl', 'af'];
const CC = ['nz', 'z', 'nc', 'c', 'po', 'pe', 'p', 'm'];
const ALU = ['add a, ', 'adc a, ', 'sub ', 'sbc a, ', 'and ', 'xor ', 'or ', 'cp '];
const ROT = ['rlc', 'rrc', 'rl', 'rr', 'sla', 'sra', 'sll', 'srl'];
const BLI = [['ldi', 'cpi', 'ini', 'outi'], ['ldd', 'cpd', 'ind', 'outd'], ['ldir', 'cpir', 'inir', 'otir'], ['lddr', 'cpdr', 'indr', 'otdr']];
const sd = (d) => (d < 0 ? '-' + hex2(-d) : '+' + hex2(d));
function rn(pre, ixh, ixl, memStr, i) { if (!pre) return R8[i]; if (i === 4) return ixh; if (i === 5) return ixl; if (i === 6) return memStr; return R8[i]; }
export function createZ80(opt) {
  const r = makeResult(); const f = r.flags;
  function disasm(b, o, a) {
    begin(r, b, o);
    const left = b.length - o;
    if (left < 1) return invalid(r, b, o, 1);
    let op = b[o], p = o + 1, pre = 0; // pre: 0 none, 0xDD, 0xFD
    let ix = null, ixh = null, ixl = null;
    if (op === 0xDD || op === 0xFD) {
      if (left < 2) return invalid(r, b, o, 1);
      pre = op; op = b[o + 1]; p++;
      if (op === 0xDD || op === 0xFD || op === 0xED) return invalid(r, b, o, 1);
      const nm = pre === 0xDD ? 'ix' : 'iy'; ix = nm; ixh = nm + 'h'; ixl = nm + 'l';
    }
    if (op === 0xCB) {
      if (pre) { // DD CB d op
        if (left < 4) return invalid(r, b, o, 1);
        let d = b[o + 2]; if (d > 127) d -= 256; const o2 = b[o + 3];
        const x = o2 >> 6, y = (o2 >> 3) & 7, z = o2 & 7, mem = '(' + ix + sd(d) + ')';
        const rr = z === 6 ? '' : ', ' + R8[z];
        if (x === 0) return put(r, 4, ROT[y], mem + rr);
        return put(r, 4, ['bit', 'res', 'set'][x - 1], y + ', ' + mem + (x === 1 ? '' : rr));
      }
      if (left < 2) return invalid(r, b, o, 1);
      const o2 = b[o + 1], x = o2 >> 6, y = (o2 >> 3) & 7, z = o2 & 7;
      return x === 0 ? put(r, 2, ROT[y], R8[z]) : put(r, 2, ['bit', 'res', 'set'][x - 1], y + ', ' + R8[z]);
    }
    if (op === 0xED) {
      if (pre) return invalid(r, b, o, 1);
      if (left < 2) return invalid(r, b, o, 1);
      const o2 = b[o + 1], x = o2 >> 6, y = (o2 >> 3) & 7, z = o2 & 7, pp = y >> 1, q = y & 1;
      if (x === 1) {
        switch (z) {
          case 0: return put(r, 2, 'in', (y === 6 ? 'f' : R8[y]) + ', (c)');
          case 1: return put(r, 2, 'out', '(c), ' + (y === 6 ? '0' : R8[y]));
          case 2: return put(r, 2, q ? 'adc' : 'sbc', 'hl, ' + RP[pp]);
          case 3: { if (left < 4) return invalid(r, b, o, 1); const nn = b[o + 2] | b[o + 3] << 8; tgt(r, 'data', nn);
            return put(r, 4, 'ld', q ? RP[pp] + ', (' + hex4(nn) + ')' : '(' + hex4(nn) + '), ' + RP[pp]); }
          case 4: return put(r, 2, 'neg');
          case 5: f.isRet = true; return put(r, 2, y === 1 ? 'reti' : 'retn');
          case 6: return put(r, 2, 'im', '' + [0, 0, 1, 2, 0, 0, 1, 2][y]);
          default: return y < 4 ? put(r, 2, 'ld', ['i, a', 'r, a', 'a, i', 'a, r'][y]) : y < 6 ? put(r, 2, y === 4 ? 'rrd' : 'rld') : invalid(r, b, o, 1);
        }
      }
      if (x === 2 && y >= 4 && z < 4) return put(r, 2, BLI[y - 4][z]);
      return invalid(r, b, o, 1);
    }
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7, pp = y >> 1, q = y & 1;
    // register naming under prefix
    let uses = false; // true if the instruction touches HL/H/L/(HL) so that the prefix is meaningful
    const base = pre ? 1 : 0;
    let len = 1 + base;
    let d = 0, memStr = null;
    const hlName = pre ? ix : 'hl';
    // pre-scan: does it reference (HL)?
    let memUsed = false;
    if (pre) {
      if (x === 0 && (z === 4 || z === 5 || z === 6) && y === 6) memUsed = true;
      else if (x === 1 && (y === 6) !== (z === 6)) memUsed = true; // ld r,(hl) / ld (hl),r
      else if (x === 2 && z === 6) memUsed = true;
      if (memUsed) {
        if (left < 3) return invalid(r, b, o, 1);
        d = b[o + 2]; if (d > 127) d -= 256; memStr = '(' + ix + sd(d) + ')'; len = 3; p = o + 3;
      }
    }
    // helper: 8-bit name with (HL)-form displacement handled above; for ld r,(ix+d) the other reg is plain h/l
    const plain = R8;
    if (x === 0) {
      switch (z) {
        case 0:
          if (y === 0) return pre ? invalid(r, b, o, 1) : put(r, 1, 'nop');
          if (y === 1) return pre ? invalid(r, b, o, 1) : put(r, 1, 'ex', "af, af'");
          if (pre) return invalid(r, b, o, 1);
          if (!(left >= base + 2)) return invalid(r, b, o, 1);
          { let dd = b[o + 1]; if (dd > 127) dd -= 256; const t = (a + 2 + dd) & 0xFFFF; tgt(r, y === 3 ? 'jump' : 'branch', t);
            if (y === 3) f.isJump = true; else f.isCondBranch = true;
            return put(r, 2, y === 2 ? 'djnz' : 'jr', (y >= 4 ? CC[y - 4] + ', ' : '') + hex4(t)); }
        case 1:
          if (!q) { if (!(left >= base + 3)) return invalid(r, b, o, 1); const nn = b[o + base + 1] | b[o + base + 2] << 8; return put(r, base + 3, 'ld', (pp === 2 ? hlName : RP[pp]) + ', ' + hex4(nn)); }
          return put(r, base + 1, 'add', hlName + ', ' + (pp === 2 ? hlName : RP[pp]));
        case 2: {
          if (pp < 2) { if (pre) return invalid(r, b, o, 1); return q ? put(r, 1, 'ld', 'a, (' + RP[pp] + ')') : put(r, 1, 'ld', '(' + RP[pp] + '), a'); }
          if (!(left >= base + 3)) return invalid(r, b, o, 1);
          const nn = b[o + base + 1] | b[o + base + 2] << 8; tgt(r, 'data', nn); const m = '(' + hex4(nn) + ')';
          const reg = pp === 2 ? hlName : 'a';
          return put(r, base + 3, 'ld', q ? reg + ', ' + m : m + ', ' + reg);
        }
        case 3:
          if (pp === 2) return put(r, base + 1, q ? 'dec' : 'inc', hlName);
          return put(r, base + 1, q ? 'dec' : 'inc', RP[pp]);
        case 4: case 5: {
          if (pre && y !== 6 && y !== 4 && y !== 5) return invalid(r, b, o, 1);
          return put(r, len, z === 4 ? 'inc' : 'dec', rn(pre, ixh, ixl, memStr, y));
        }
        case 6: {
          if (pre && y !== 6 && y !== 4 && y !== 5) return invalid(r, b, o, 1);
          if (!(left >= base + (memUsed ? 3 : 2))) return invalid(r, b, o, 1);
          const n = b[p]; len++; return put(r, len, 'ld', rn(pre, ixh, ixl, memStr, y) + ', ' + hex2(n));
        }
        default: {
          if (pre) return invalid(r, b, o, 1);
          return put(r, 1, ['rlca', 'rrca', 'rla', 'rra', 'daa', 'cpl', 'scf', 'ccf'][y]);
        }
      }
    }
    if (x === 1) {
      if (y === 6 && z === 6) return pre ? invalid(r, b, o, 1) : put(r, 1, 'halt');
      if (pre) {
        const hl = (i) => i === 4 || i === 5;
        if (memUsed) return put(r, len, 'ld', y === 6 ? memStr + ', ' + plain[z] : plain[y] + ', ' + memStr);
        if (!(hl(y) || hl(z))) return invalid(r, b, o, 1);
        return put(r, len, 'ld', rn(pre, ixh, ixl, memStr, y) + ', ' + rn(pre, ixh, ixl, memStr, z));
      }
      return put(r, 1, 'ld', R8[y] + ', ' + R8[z]);
    }
    if (x === 2) {
      if (pre && !memUsed && z !== 4 && z !== 5) return invalid(r, b, o, 1);
      alu(y, rn(pre, ixh, ixl, memStr, z)); r.size = len; return r;
    }
    // x === 3
    switch (z) {
      case 0: if (pre) return invalid(r, b, o, 1); f.isRet = true; f.isCondBranch = true; return put(r, 1, 'ret', CC[y]);
      case 1:
        if (!q) return put(r, base + 1, 'pop', pp === 2 ? hlName : RP2[pp]);
        if (pp === 0) { if (pre) return invalid(r, b, o, 1); f.isRet = true; return put(r, 1, 'ret'); }
        if (pp === 1) return pre ? invalid(r, b, o, 1) : put(r, 1, 'exx');
        if (pp === 2) { f.isJump = true; return put(r, base + 1, 'jp', '(' + hlName + ')'); }
        return put(r, base + 1, 'ld', 'sp, ' + hlName);
      case 2: {
        if (pre) return invalid(r, b, o, 1);
        if (!(left >= base + 3)) return invalid(r, b, o, 1);
        const nn = b[o + 1] | b[o + 2] << 8; tgt(r, 'branch', nn); f.isCondBranch = true; return put(r, 3, 'jp', CC[y] + ', ' + hex4(nn));
      }
      case 3:
        switch (y) {
          case 0: { if (pre) return invalid(r, b, o, 1); if (!(left >= base + 3)) return invalid(r, b, o, 1); const nn = b[o + 1] | b[o + 2] << 8; tgt(r, 'jump', nn); f.isJump = true; return put(r, 3, 'jp', hex4(nn)); }
          case 2: if (pre || !(left >= base + 2)) return invalid(r, b, o, 1); tgt(r, 'io', b[o + 1]); return put(r, 2, 'out', '(' + hex2(b[o + 1]) + '), a');
          case 3: if (pre || !(left >= base + 2)) return invalid(r, b, o, 1); tgt(r, 'io', b[o + 1]); return put(r, 2, 'in', 'a, (' + hex2(b[o + 1]) + ')');
          case 4: return put(r, base + 1, 'ex', '(sp), ' + hlName);
          case 5: return pre ? invalid(r, b, o, 1) : put(r, 1, 'ex', 'de, hl');
          case 6: return pre ? invalid(r, b, o, 1) : put(r, 1, 'di');
          default: return pre ? invalid(r, b, o, 1) : put(r, 1, 'ei');
        }
      case 4: {
        if (pre) return invalid(r, b, o, 1);
        if (!(left >= base + 3)) return invalid(r, b, o, 1);
        const nn = b[o + 1] | b[o + 2] << 8; tgt(r, 'call', nn); f.isCall = true; f.isCondBranch = true; return put(r, 3, 'call', CC[y] + ', ' + hex4(nn));
      }
      case 5: {
        if (!q) return put(r, base + 1, 'push', pp === 2 ? hlName : RP2[pp]);
        if (pp === 0) { if (pre || !(left >= base + 3)) return invalid(r, b, o, 1); const nn = b[o + 1] | b[o + 2] << 8; tgt(r, 'call', nn); f.isCall = true; f.isCondBranch = false; return put(r, 3, 'call', hex4(nn)); }
        return invalid(r, b, o, 1);
      }
      case 6: { if (pre || !(left >= base + 2)) return invalid(r, b, o, 1); return aluImm(y, b[o + 1]); }
      default: if (pre) return invalid(r, b, o, 1); f.isCall = true; tgt(r, 'call', y * 8); return put(r, 1, 'rst', hex2(y * 8));
    }
  }
  function alu(y, s) { const t = ALU[y]; const sp = t.indexOf(' '); r.mnemonic = t.slice(0, sp); r.operands = t.slice(sp + 1) + s; return r; }
  function aluImm(y, n) { alu(y, hex2(n)); r.size = 2; return r; }
  return { arch: 'z80', wordBytes: 1, minInsnBytes: 1, maxInsnBytes: 4, alignment: 1, resyncStep: 1, disasm };
}
