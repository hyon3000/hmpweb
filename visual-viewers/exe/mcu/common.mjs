// Shared helpers for the MCU disassemblers (own MIT code).
const HX = '0123456789ABCDEF';
export function hex(n, w) { let s = ''; for (let i = 0; i < w; i++) { s = HX[n & 15] + s; n >>>= 4; } return '0x' + s; }
const H2 = []; for (let i = 0; i < 256; i++) H2.push(HX[i >> 4] + HX[i & 15]);
const X2 = H2.map((s) => '0x' + s);
export function hex2(n) { return X2[n & 255]; }
export function hex4(n) { return '0x' + H2[(n >> 8) & 255] + H2[n & 255]; }
export function sgn(n) { return n < 0 ? '-' + (-n) : '+' + n; }
// One reusable result object per disassembler instance (copy fields if you keep them).
export function makeResult() {
  return {
    size: 0, mnemonic: '', operands: '', targets: [],
    flags: { isCall: false, isJump: false, isRet: false, isCondBranch: false, isInvalid: false },
    _b: null, _o: 0,
    get bytes() { return this._b.subarray(this._o, this._o + this.size); },
  };
}
export function begin(r, b, o) {
  r.targets.length = 0; r._b = b; r._o = o; r.operands = '';
  const f = r.flags; f.isCall = f.isJump = f.isRet = f.isCondBranch = f.isInvalid = false;
  return r;
}
export function put(r, size, m, ops) { r.size = size; r.mnemonic = m; r.operands = ops === undefined ? '' : ops; return r; }
export function tgt(r, kind, address) { r.targets.push({ kind, address }); }
// invalid unit of `unit` bytes (1 or 2); truncated tail -> size = remaining bytes
export function invalid(r, b, o, unit) {
  const n = b.length - o; r.flags.isInvalid = true; r.targets.length = 0;
  if (n < 0 || n === 0) { r.size = 0; r.mnemonic = '.byte'; r.operands = ''; return r; }
  if (unit === 1 || n < 2) { r.size = 1; r.mnemonic = '.byte'; r.operands = hex2(b[o]); return r; }
  r.size = 2; r.mnemonic = '.word'; r.operands = hex4(b[o] | b[o + 1] << 8); return r;
}
