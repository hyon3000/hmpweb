// MIT License. Copyright (c) HMP Web contributors.
// Clean-room LZMA and LZMA2 decoders written from the public LZMA specification (Igor Pavlov, public domain). The whole output is
// decoded into one preallocated buffer that doubles as the dictionary, so the caller must know the unpacked size (7z always does).
export class LzmaError extends Error { constructor(m = 'corrupt') { super(m); this.name = 'LzmaError'; this.code = 'corrupt'; } }
const IS_MATCH = 0, IS_REP = 192, IS_REP_G0 = 204, IS_REP_G1 = 216, IS_REP_G2 = 228, IS_REP0_LONG = 240, POS_SLOT = 432, SPEC_POS = 688, ALIGN = 803, LEN = 819, REP_LEN = 819 + 514, LITERAL = 1847;
const NEXT_LIT = [0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 4, 5], NEXT_MATCH = [7, 7, 7, 7, 7, 7, 7, 10, 10, 10, 10, 10], NEXT_REP = [8, 8, 8, 8, 8, 8, 8, 11, 11, 11, 11, 11], NEXT_SHORT = [9, 9, 9, 9, 9, 9, 9, 11, 11, 11, 11, 11];
export class LzmaDecoder {
  constructor(out) { this.out = out; this.op = 0; this.state = 0; this.r0 = this.r1 = this.r2 = this.r3 = 0; this.lc = this.lp = this.pb = 0; this.probs = null; this.dictStart = 0; }
  setProps(lc, lp, pb) { if (lc > 8 || lp > 4 || pb > 4) throw new LzmaError(); this.lc = lc; this.lp = lp; this.pb = pb; this.probs = new Uint16Array(LITERAL + (0x300 << (lc + lp))); this.resetState(); }
  resetState() { this.probs.fill(1024); this.state = 0; this.r0 = this.r1 = this.r2 = this.r3 = 0; }
  // Decode one range-coded stream from src[ip..ie) until the output position reaches `limit` (or the end marker). Returns when done.
  decode(src, ip, ie, limit) {
    const out = this.out, P = this.probs, lc = this.lc, lpm = (1 << this.lp) - 1, pbm = (1 << this.pb) - 1;
    let op = this.op, state = this.state, r0 = this.r0, r1 = this.r1, r2 = this.r2, r3 = this.r3;
    if (ie - ip < 5 || src[ip] !== 0) throw new LzmaError();
    let code = ((src[ip + 1] << 24) | (src[ip + 2] << 16) | (src[ip + 3] << 8) | src[ip + 4]) >>> 0, range = 0xffffffff; ip += 5;
    const bit = i => {
      if (range < 0x1000000) { if (ip >= ie) throw new LzmaError(); range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; }
      const p = P[i], bound = (range >>> 11) * p;
      if (code < bound) { range = bound; P[i] = p + ((2048 - p) >>> 5); return 0; }
      range -= bound; code -= bound; P[i] = p - (p >>> 5); return 1;
    };
    const tree = (base, n) => { let m = 1; for (let i = 0; i < n; i++) m = (m << 1) | bit(base + m); return m - (1 << n); };
    const rtree = (base, n) => { let m = 1, s = 0; for (let i = 0; i < n; i++) { const b = bit(base + m); m = (m << 1) | b; s |= b << i; } return s; };
    const direct = n => { let r = 0; for (let i = 0; i < n; i++) { if (range < 0x1000000) { if (ip >= ie) throw new LzmaError(); range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; } range >>>= 1; let b = 0; if (code >= range) { code -= range; b = 1; } r = ((r << 1) | b) >>> 0; } return r; };
    // length coder: choice, choice2, 16 low trees and 16 mid trees (one per position state, 8 slots each) and one 256-slot high tree
    const lenPs = (base, ps) => { if (!bit(base)) return tree(base + 2 + (ps << 3), 3); return bit(base + 1) ? 16 + tree(base + 258, 8) : 8 + tree(base + 130 + (ps << 3), 3); };
    while (op < limit) {
      const ps = op & pbm;
      if (!bit(IS_MATCH + (state << 4) + ps)) {
        const prev = op > this.dictStart ? out[op - 1] : 0, lit = LITERAL + 0x300 * ((((op & lpm) << lc) + (prev >> (8 - lc))));
        let sym = 1;
        if (state >= 7) { let mb = out[op - r0 - 1]; do { const m = (mb >> 7) & 1; mb <<= 1; const b = bit(lit + ((1 + m) << 8) + sym); sym = (sym << 1) | b; if (m !== b) break; } while (sym < 0x100); }
        while (sym < 0x100) sym = (sym << 1) | bit(lit + sym);
        out[op++] = sym & 255; state = NEXT_LIT[state]; continue;
      }
      let length;
      if (bit(IS_REP + state)) {
        if (op === this.dictStart) throw new LzmaError();
        if (!bit(IS_REP_G0 + state)) {
          if (!bit(IS_REP0_LONG + (state << 4) + ps)) { out[op] = out[op - r0 - 1]; op++; state = NEXT_SHORT[state]; continue; }
        } else {
          let d; if (!bit(IS_REP_G1 + state)) d = r1; else { if (!bit(IS_REP_G2 + state)) d = r2; else { d = r3; r3 = r2; } r2 = r1; }
          r1 = r0; r0 = d;
        }
        length = lenPs(REP_LEN, ps) + 2; state = NEXT_REP[state];
      } else {
        r3 = r2; r2 = r1; r1 = r0; length = lenPs(LEN, ps) + 2; state = NEXT_MATCH[state];
        const lenState = length - 2 < 4 ? length - 2 : 3, slot = tree(POS_SLOT + (lenState << 6), 6);
        if (slot < 4) r0 = slot;
        else {
          const nd = (slot >> 1) - 1; r0 = ((2 | (slot & 1)) << nd) >>> 0;
          if (slot < 14) r0 += rtree(SPEC_POS + r0 - slot - 1, nd); else { r0 = (r0 + (direct(nd - 4) << 4)) >>> 0; r0 = (r0 + rtree(ALIGN, 4)) >>> 0; if (r0 === 0xffffffff) { this.op = op; this.state = state; return true; } }
        }
      }
      if (r0 >= op - this.dictStart) throw new LzmaError();
      let n = Math.min(length, limit - op), s = op - r0 - 1;
      if (r0 + 1 >= n) { out.copyWithin(op, s, s + n); op += n; } else for (; n > 0; n--) out[op++] = out[s++];
    }
    this.op = op; this.state = state; this.r0 = r0; this.r1 = r1; this.r2 = r2; this.r3 = r3; return false;
  }
}
// props: 5 bytes (lc/lp/pb byte + 32-bit dictionary size). Returns `out` (length = size).
export function lzmaDecode(src, props, size) {
  if (props.length < 5) throw new LzmaError();
  const out = new Uint8Array(size), d = new LzmaDecoder(out); let p = props[0]; if (p >= 225) throw new LzmaError();
  const lc = p % 9; p = (p / 9) | 0; d.setProps(lc, p % 5, (p / 5) | 0); d.decode(src, 0, src.length, size);
  if (d.op !== size) throw new LzmaError(); return out;
}
export function lzma2Decode(src, size) {
  const out = new Uint8Array(size), d = new LzmaDecoder(out); let ip = 0, havePropsAfterReset = false, needDict = true;
  while (ip < src.length) {
    const c = src[ip++]; if (c === 0) break;
    if (c < 0x80) {
      if (c > 2 || ip + 2 > src.length) throw new LzmaError();
      if (c === 1) { d.dictStart = d.op; needDict = false; } else if (needDict) throw new LzmaError();
      const n = ((src[ip] << 8) | src[ip + 1]) + 1; ip += 2;
      if (ip + n > src.length || d.op + n > size) throw new LzmaError();
      out.set(src.subarray(ip, ip + n), d.op); d.op += n; ip += n; continue;
    }
    if (ip + 4 > src.length) throw new LzmaError();
    const un = (((c & 31) << 16) | (src[ip] << 8) | src[ip + 1]) + 1, pk = ((src[ip + 2] << 8) | src[ip + 3]) + 1, mode = (c >> 5) & 3; ip += 4;
    if (mode === 3) { d.dictStart = d.op; needDict = false; } else if (needDict) throw new LzmaError();
    if (mode >= 2) { let p = src[ip++]; if (p >= 225) throw new LzmaError(); const lc = p % 9; p = (p / 9) | 0; if (lc + (p % 5) > 4) throw new LzmaError(); d.setProps(lc, p % 5, (p / 5) | 0); havePropsAfterReset = true; }
    else if (!havePropsAfterReset) throw new LzmaError();
    else if (mode === 1) d.resetState();
    if (ip + pk > src.length || d.op + un > size) throw new LzmaError();
    const target = d.op + un; d.decode(src, ip, ip + pk, target); if (d.op !== target) throw new LzmaError(); ip += pk;
  }
  if (d.op !== size) throw new LzmaError(); return out;
}
