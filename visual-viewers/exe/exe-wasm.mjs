// HMP WebAssembly viewer core (MIT). Written from the public WebAssembly core specification: binary format,
// instruction set (MVP, sign extension, saturating truncation, bulk memory, reference types, multi-value,
// SIMD, threads/atomics, exception handling, tail calls, GC and typed references) and the name and custom
// sections. The file is only read through Blob.slice windows. The module is never instantiated or run.
import { hex } from './exe-core.mjs?v=eb1f56c6';

const CK = 256;                  // instructions per decoder checkpoint (restart points for fast windows)
const MAX_FUNCS = 1000000;       // functions indexed / listed at most
const MAX_SECS = 100000;         // sections listed at most
const MAX_ENTRIES = 1000000;     // entries in one vector section indexed at most
const MAX_BLOCKS = 4000000;      // block nesting records per function
const UTF8 = new TextDecoder('utf-8');

export class Cut extends Error { constructor() { super('cut short'); } }
export class Bad extends Error { }

// ---------- byte window reader: sync primitives over a buffered window, refilled with Blob.slice ----------
export class Rd {
  constructor(src, pos, end) { this.src = src; this.pos = pos; this.end = Math.min(end, src.size); this.b = new Uint8Array(0); this.base = 0; }
  avail() { return this.pos >= this.base ? this.base + this.b.length - this.pos : 0; }
  async need(n) {
    if (this.avail() >= n || this.pos >= this.end) return;
    const len = Math.min(Math.max(n, 65536), this.end - this.pos);
    this.b = await this.src.read(this.pos, len); this.base = this.pos;
  }
  u8() { const i = this.pos - this.base; if (this.pos >= this.end || i < 0 || i >= this.b.length) throw new Cut(); this.pos++; return this.b[i]; }
  peek() { const i = this.pos - this.base; if (this.pos >= this.end || i < 0 || i >= this.b.length) throw new Cut(); return this.b[i]; }
  u32() { let r = 0, m = 1; for (let k = 0; k < 5; k++) { const b = this.u8(); r += (b & 0x7f) * m; if (b < 0x80) return r; m *= 128; } throw new Bad('LEB128 too long'); }
  s32() { let r = 0, m = 1, b = 0; for (let k = 0; k < 5; k++) { b = this.u8(); r += (b & 0x7f) * m; m *= 128; if (b < 0x80) return (b & 0x40) ? r - m : r; } throw new Bad('LEB128 too long'); }
  u64() {
    let r = 0, m = 1; for (let k = 0; k < 7; k++) { const b = this.u8(); r += (b & 0x7f) * m; m *= 128; if (b < 0x80) return r; }
    let big = BigInt(r), sh = 49n; for (let k = 7; k < 10; k++) { const b = this.u8(); big |= BigInt(b & 0x7f) << sh; sh += 7n; if (b < 0x80) return big <= 9007199254740991n ? Number(big) : big; }
    throw new Bad('LEB128 too long');
  }
  s64() { let r = 0n, sh = 0n; for (let k = 0; k < 10; k++) { const b = this.u8(); r |= BigInt(b & 0x7f) << sh; sh += 7n; if (b < 0x80) { if (b & 0x40) r -= 1n << sh; return BigInt.asIntN(64, r); } } throw new Bad('LEB128 too long'); }
  bytes(n) { const i = this.pos - this.base; if (n < 0 || this.pos + n > this.end || i < 0 || i + n > this.b.length) throw new Cut(); this.pos += n; return this.b.subarray(i, i + n); }
  skip(n) { if (n < 0 || this.pos + n > this.end) throw new Cut(); this.pos += n; }
}
async function ensure(r, n) { if (r.avail() < n && r.pos < r.end) await r.need(n); }
// Reads a name (vec(byte)). Long names are cut for display but skipped in full.
export async function readStr(r, max = 512) {
  await ensure(r, 8); const n = r.u32();
  if (n > r.end - r.pos) throw new Cut();
  const take = Math.min(n, max); await ensure(r, take);
  const u = r.bytes(take); r.skip(n - take);
  return clean(u) + (n > max ? '...' : '');
}
// Decodes UTF-8 and escapes control characters so names can be shown as plain text.
export function clean(u) { return UTF8.decode(u).replace(/[\u0000-\u001f\u007f-\u009f]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0')); }

// ---------- opcode tables (names and immediate kinds) ----------
const OPT = new Array(256).fill(null);
const def = (op, name, kind = '', ctl = 0) => { OPT[op] = { name, kind, ctl }; };
const fam = (base, names, kind = '') => { let i = 0; for (const n of names.split(' ')) { if (n !== '-') def(base + i, n, kind); i++; } };
// ctl: 1 opens a block (block, loop, if, try, try_table), 2 else-like (else, catch, catch_all), 3 end, 4 delegate
def(0x00, 'unreachable'); def(0x01, 'nop'); def(0x02, 'block', 'bt', 1); def(0x03, 'loop', 'bt', 1); def(0x04, 'if', 'bt', 1);
def(0x05, 'else', '', 2); def(0x06, 'try', 'bt', 1); def(0x07, 'catch', 'tag', 2); def(0x08, 'throw', 'tag'); def(0x09, 'rethrow', 'lab');
def(0x0a, 'throw_ref'); def(0x0b, 'end', '', 3); def(0x0c, 'br', 'lab'); def(0x0d, 'br_if', 'lab'); def(0x0e, 'br_table', 'brt');
def(0x0f, 'return'); def(0x10, 'call', 'fn'); def(0x11, 'call_indirect', 'tyw tbl0'); def(0x12, 'return_call', 'fn');
def(0x13, 'return_call_indirect', 'tyw tbl0'); def(0x14, 'call_ref', 'ty'); def(0x15, 'return_call_ref', 'ty');
def(0x18, 'delegate', 'lab', 4); def(0x19, 'catch_all', '', 2); def(0x1a, 'drop'); def(0x1b, 'select'); def(0x1c, 'select', 'selt');
def(0x1f, 'try_table', 'tt', 1);
fam(0x20, 'local.get local.set local.tee', 'loc'); fam(0x23, 'global.get global.set', 'glob'); fam(0x25, 'table.get table.set', 'tbl');
fam(0x28, 'i32.load i64.load f32.load f64.load i32.load8_s i32.load8_u i32.load16_s i32.load16_u i64.load8_s i64.load8_u i64.load16_s i64.load16_u i64.load32_s i64.load32_u i32.store i64.store f32.store f64.store i32.store8 i32.store16 i64.store8 i64.store16 i64.store32', 'mem');
def(0x3f, 'memory.size', 'mz'); def(0x40, 'memory.grow', 'mz');
def(0x41, 'i32.const', 'i32'); def(0x42, 'i64.const', 'i64'); def(0x43, 'f32.const', 'f32'); def(0x44, 'f64.const', 'f64');
fam(0x45, 'i32.eqz i32.eq i32.ne i32.lt_s i32.lt_u i32.gt_s i32.gt_u i32.le_s i32.le_u i32.ge_s i32.ge_u i64.eqz i64.eq i64.ne i64.lt_s i64.lt_u i64.gt_s i64.gt_u i64.le_s i64.le_u i64.ge_s i64.ge_u f32.eq f32.ne f32.lt f32.gt f32.le f32.ge f64.eq f64.ne f64.lt f64.gt f64.le f64.ge');
fam(0x67, 'i32.clz i32.ctz i32.popcnt i32.add i32.sub i32.mul i32.div_s i32.div_u i32.rem_s i32.rem_u i32.and i32.or i32.xor i32.shl i32.shr_s i32.shr_u i32.rotl i32.rotr i64.clz i64.ctz i64.popcnt i64.add i64.sub i64.mul i64.div_s i64.div_u i64.rem_s i64.rem_u i64.and i64.or i64.xor i64.shl i64.shr_s i64.shr_u i64.rotl i64.rotr f32.abs f32.neg f32.ceil f32.floor f32.trunc f32.nearest f32.sqrt f32.add f32.sub f32.mul f32.div f32.min f32.max f32.copysign f64.abs f64.neg f64.ceil f64.floor f64.trunc f64.nearest f64.sqrt f64.add f64.sub f64.mul f64.div f64.min f64.max f64.copysign i32.wrap_i64 i32.trunc_f32_s i32.trunc_f32_u i32.trunc_f64_s i32.trunc_f64_u i64.extend_i32_s i64.extend_i32_u i64.trunc_f32_s i64.trunc_f32_u i64.trunc_f64_s i64.trunc_f64_u f32.convert_i32_s f32.convert_i32_u f32.convert_i64_s f32.convert_i64_u f32.demote_f64 f64.convert_i32_s f64.convert_i32_u f64.convert_i64_s f64.convert_i64_u f64.promote_f32 i32.reinterpret_f32 i64.reinterpret_f64 f32.reinterpret_i32 f64.reinterpret_i64 i32.extend8_s i32.extend16_s i64.extend8_s i64.extend16_s i64.extend32_s');
def(0xd0, 'ref.null', 'ht'); def(0xd1, 'ref.is_null'); def(0xd2, 'ref.func', 'fn'); def(0xd3, 'ref.as_non_null'); def(0xd4, 'br_on_null', 'lab'); def(0xd6, 'br_on_non_null', 'lab');

const pfx = (list) => list.map(x => x ? { name: x[0], kind: x[1] || '', ctl: 0 } : null);
const FC = pfx([['i32.trunc_sat_f32_s'], ['i32.trunc_sat_f32_u'], ['i32.trunc_sat_f64_s'], ['i32.trunc_sat_f64_u'], ['i64.trunc_sat_f32_s'], ['i64.trunc_sat_f32_u'], ['i64.trunc_sat_f64_s'], ['i64.trunc_sat_f64_u'],
  ['memory.init', 'u mz'], ['data.drop', 'u'], ['memory.copy', 'mz mz'], ['memory.fill', 'mz'], ['table.init', 'u tbl'], ['elem.drop', 'u'], ['table.copy', 'tbl tbl'], ['table.grow', 'tbl'], ['table.size', 'tbl'], ['table.fill', 'tbl']]);
const FB = pfx([['struct.new', 'ty'], ['struct.new_default', 'ty'], ['struct.get', 'ty u'], ['struct.get_s', 'ty u'], ['struct.get_u', 'ty u'], ['struct.set', 'ty u'],
  ['array.new', 'ty'], ['array.new_default', 'ty'], ['array.new_fixed', 'ty u'], ['array.new_data', 'ty u'], ['array.new_elem', 'ty u'], ['array.get', 'ty'], ['array.get_s', 'ty'], ['array.get_u', 'ty'],
  ['array.set', 'ty'], ['array.len'], ['array.fill', 'ty'], ['array.copy', 'ty ty'], ['array.init_data', 'ty u'], ['array.init_elem', 'ty u'], ['ref.test', 'ht'], ['ref.test_null', 'ht'],
  ['ref.cast', 'ht'], ['ref.cast_null', 'ht'], ['br_on_cast', 'flags lab ht ht'], ['br_on_cast_fail', 'flags lab ht ht'], ['any.convert_extern'], ['extern.convert_any'], ['ref.i31'], ['i31.get_s'], ['i31.get_u']]);
// SIMD (0xFD) by runs: [first opcode, names separated by spaces ('-' = unused), immediate kind]
const SIMD_RUNS = [
  [0x00, 'v128.load v128.load8x8_s v128.load8x8_u v128.load16x4_s v128.load16x4_u v128.load32x2_s v128.load32x2_u v128.load8_splat v128.load16_splat v128.load32_splat v128.load64_splat v128.store', 'mem'],
  [0x0c, 'v128.const', 'v16'], [0x0d, 'i8x16.shuffle', 'shuf'], [0x0e, 'i8x16.swizzle'],
  [0x0f, 'i8x16.splat i16x8.splat i32x4.splat i64x2.splat f32x4.splat f64x2.splat'],
  [0x15, 'i8x16.extract_lane_s i8x16.extract_lane_u i8x16.replace_lane i16x8.extract_lane_s i16x8.extract_lane_u i16x8.replace_lane i32x4.extract_lane i32x4.replace_lane i64x2.extract_lane i64x2.replace_lane f32x4.extract_lane f32x4.replace_lane f64x2.extract_lane f64x2.replace_lane', 'lane'],
  [0x23, 'i8x16.eq i8x16.ne i8x16.lt_s i8x16.lt_u i8x16.gt_s i8x16.gt_u i8x16.le_s i8x16.le_u i8x16.ge_s i8x16.ge_u i16x8.eq i16x8.ne i16x8.lt_s i16x8.lt_u i16x8.gt_s i16x8.gt_u i16x8.le_s i16x8.le_u i16x8.ge_s i16x8.ge_u i32x4.eq i32x4.ne i32x4.lt_s i32x4.lt_u i32x4.gt_s i32x4.gt_u i32x4.le_s i32x4.le_u i32x4.ge_s i32x4.ge_u f32x4.eq f32x4.ne f32x4.lt f32x4.gt f32x4.le f32x4.ge f64x2.eq f64x2.ne f64x2.lt f64x2.gt f64x2.le f64x2.ge'],
  [0x4d, 'v128.not v128.and v128.andnot v128.or v128.xor v128.bitselect v128.any_true'],
  [0x54, 'v128.load8_lane v128.load16_lane v128.load32_lane v128.load64_lane v128.store8_lane v128.store16_lane v128.store32_lane v128.store64_lane', 'memlane'],
  [0x5c, 'v128.load32_zero v128.load64_zero', 'mem'], [0x5e, 'f32x4.demote_f64x2_zero f64x2.promote_low_f32x4'],
  [0x60, 'i8x16.abs i8x16.neg i8x16.popcnt i8x16.all_true i8x16.bitmask i8x16.narrow_i16x8_s i8x16.narrow_i16x8_u f32x4.ceil f32x4.floor f32x4.trunc f32x4.nearest i8x16.shl i8x16.shr_s i8x16.shr_u i8x16.add i8x16.add_sat_s i8x16.add_sat_u i8x16.sub i8x16.sub_sat_s i8x16.sub_sat_u f64x2.ceil f64x2.floor i8x16.min_s i8x16.min_u i8x16.max_s i8x16.max_u f64x2.trunc i8x16.avgr_u i16x8.extadd_pairwise_i8x16_s i16x8.extadd_pairwise_i8x16_u i32x4.extadd_pairwise_i16x8_s i32x4.extadd_pairwise_i16x8_u'],
  [0x80, 'i16x8.abs i16x8.neg i16x8.q15mulr_sat_s i16x8.all_true i16x8.bitmask i16x8.narrow_i32x4_s i16x8.narrow_i32x4_u i16x8.extend_low_i8x16_s i16x8.extend_high_i8x16_s i16x8.extend_low_i8x16_u i16x8.extend_high_i8x16_u i16x8.shl i16x8.shr_s i16x8.shr_u i16x8.add i16x8.add_sat_s i16x8.add_sat_u i16x8.sub i16x8.sub_sat_s i16x8.sub_sat_u f64x2.nearest i16x8.mul i16x8.min_s i16x8.min_u i16x8.max_s i16x8.max_u - i16x8.avgr_u i16x8.extmul_low_i8x16_s i16x8.extmul_high_i8x16_s i16x8.extmul_low_i8x16_u i16x8.extmul_high_i8x16_u'],
  [0xa0, 'i32x4.abs i32x4.neg - i32x4.all_true i32x4.bitmask - - i32x4.extend_low_i16x8_s i32x4.extend_high_i16x8_s i32x4.extend_low_i16x8_u i32x4.extend_high_i16x8_u i32x4.shl i32x4.shr_s i32x4.shr_u i32x4.add - - i32x4.sub - - - i32x4.mul i32x4.min_s i32x4.min_u i32x4.max_s i32x4.max_u i32x4.dot_i16x8_s - i32x4.extmul_low_i16x8_s i32x4.extmul_high_i16x8_s i32x4.extmul_low_i16x8_u i32x4.extmul_high_i16x8_u'],
  [0xc0, 'i64x2.abs i64x2.neg - i64x2.all_true i64x2.bitmask - - i64x2.extend_low_i32x4_s i64x2.extend_high_i32x4_s i64x2.extend_low_i32x4_u i64x2.extend_high_i32x4_u i64x2.shl i64x2.shr_s i64x2.shr_u i64x2.add - - i64x2.sub - - - i64x2.mul i64x2.eq i64x2.ne i64x2.lt_s i64x2.gt_s i64x2.le_s i64x2.ge_s i64x2.extmul_low_i32x4_s i64x2.extmul_high_i32x4_s i64x2.extmul_low_i32x4_u i64x2.extmul_high_i32x4_u'],
  [0xe0, 'f32x4.abs f32x4.neg - f32x4.sqrt f32x4.add f32x4.sub f32x4.mul f32x4.div f32x4.min f32x4.max f32x4.pmin f32x4.pmax f64x2.abs f64x2.neg - f64x2.sqrt f64x2.add f64x2.sub f64x2.mul f64x2.div f64x2.min f64x2.max f64x2.pmin f64x2.pmax i32x4.trunc_sat_f32x4_s i32x4.trunc_sat_f32x4_u f32x4.convert_i32x4_s f32x4.convert_i32x4_u i32x4.trunc_sat_f64x2_s_zero i32x4.trunc_sat_f64x2_u_zero f64x2.convert_low_i32x4_s f64x2.convert_low_i32x4_u'],
];
const FD = new Array(256).fill(null);
for (const [base, names, kind = ''] of SIMD_RUNS) { let i = 0; for (const n of names.split(' ')) { if (n !== '-') FD[base + i] = { name: n, kind, ctl: 0 }; i++; } }
const FE = new Array(256).fill(null);
{
  const put = (op, name, kind) => { FE[op] = { name, kind, ctl: 0 }; };
  put(0x00, 'memory.atomic.notify', 'mem'); put(0x01, 'memory.atomic.wait32', 'mem'); put(0x02, 'memory.atomic.wait64', 'mem'); put(0x03, 'atomic.fence', 'res');
  'i32.atomic.load i64.atomic.load i32.atomic.load8_u i32.atomic.load16_u i64.atomic.load8_u i64.atomic.load16_u i64.atomic.load32_u i32.atomic.store i64.atomic.store i32.atomic.store8 i32.atomic.store16 i64.atomic.store8 i64.atomic.store16 i64.atomic.store32'.split(' ').forEach((n, j) => put(0x10 + j, n, 'mem'));
  const ops = ['add', 'sub', 'and', 'or', 'xor', 'xchg', 'cmpxchg'];
  ops.forEach((o, k) => { const b = 0x1e + 7 * k; [`i32.atomic.rmw.${o}`, `i64.atomic.rmw.${o}`, `i32.atomic.rmw8.${o}_u`, `i32.atomic.rmw16.${o}_u`, `i64.atomic.rmw8.${o}_u`, `i64.atomic.rmw16.${o}_u`, `i64.atomic.rmw32.${o}_u`].forEach((n, j) => put(b + j, n, 'mem')); });
}
const PFX = { 0xfb: FB, 0xfc: FC, 0xfd: FD, 0xfe: FE };
const VT = { 0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x7b: 'v128', 0x70: 'funcref', 0x6f: 'externref', 0x6e: 'anyref', 0x6d: 'eqref', 0x6c: 'i31ref', 0x6b: 'structref', 0x6a: 'arrayref', 0x69: 'exnref', 0x71: 'nullref', 0x72: 'nullexternref', 0x73: 'nullfuncref', 0x74: 'nullexnref', 0x68: 'contref', 0x75: 'nullcontref' };
const HEAP = { 0x70: 'func', 0x6f: 'extern', 0x6e: 'any', 0x6d: 'eq', 0x6c: 'i31', 0x6b: 'struct', 0x6a: 'array', 0x69: 'exn', 0x71: 'none', 0x72: 'noextern', 0x73: 'nofunc', 0x74: 'noexn', 0x68: 'cont', 0x75: 'nocont' };
const heapName = h => h >= 0 ? String(h) : (HEAP[h + 128] || 'heap?');
const hx2 = n => n.toString(16).padStart(2, '0');

// value type, reference types included; returns text
function vtText(r) {
  const b = r.u8();
  if (b === 0x63 || b === 0x64) return '(ref ' + (b === 0x63 ? 'null ' : '') + heapName(r.s32()) + ')';
  const t = VT[b]; if (!t) throw new Bad('unknown value type 0x' + hx2(b)); return t;
}
const f32Text = (u) => {
  const dv = new DataView(u.buffer, u.byteOffset, 4), bits = dv.getUint32(0, true), sign = bits >>> 31 ? '-' : '', e = (bits >>> 23) & 0xff, m = bits & 0x7fffff;
  if (e === 0xff) return m ? sign + 'nan:0x' + m.toString(16) : sign + 'inf';
  const v = dv.getFloat32(0, true); if (Object.is(v, -0)) return '-0';
  for (let p = 1; p <= 9; p++) { const s = v.toPrecision(p); if (Math.fround(+s) === v) return String(+s); }
  return String(v);
};
const f64Text = (u) => {
  const dv = new DataView(u.buffer, u.byteOffset, 8), bits = dv.getBigUint64(0, true), sign = bits >> 63n ? '-' : '', e = Number((bits >> 52n) & 0x7ffn), m = bits & 0xfffffffffffffn;
  if (e === 0x7ff) return m ? sign + 'nan:0x' + m.toString(16) : sign + 'inf';
  const v = dv.getFloat64(0, true); if (Object.is(v, -0)) return '-0';
  return String(v);
};

// ---------- one instruction ----------
// Returns {p, n, name, imm, ctl, labels, fi, li, gi, stop}. stop = true when the opcode is unknown (its immediates are unknown).
async function decodeIns(r, cx) {
  await ensure(r, 64);
  const p = r.pos, op = r.u8();
  let e = OPT[op], sub = -1;
  if (PFX[op]) { sub = r.u32(); e = PFX[op][sub] || null; }
  if (!e) return { p, n: r.pos - p, op, name: 'unknown opcode 0x' + hx2(op) + (sub >= 0 ? ' 0x' + sub.toString(16) : ''), imm: '', ctl: 0, labels: null, fi: -1, li: -1, gi: -1, stop: true };
  const I = { p, n: 0, op, name: e.name, imm: '', ctl: e.ctl || 0, labels: null, fi: -1, li: -1, gi: -1, stop: false };
  const txt = [];
  const kinds = e.kind ? e.kind.split(' ') : [];
  for (const k of kinds) {
    switch (k) {
      case 'u': case 'tbl': case 'data': case 'elem': case 'tag': case 'res': if (k === 'res') r.u8(); else txt.push(r.u32()); break;
      case 'tbl0': { const v = r.u32(); if (v) txt.push('table ' + v); break; }
      case 'mz': { const v = r.u32(); if (v) txt.push('memory ' + v); break; }
      case 'lab': { const v = r.u32(); I.labels = [v]; txt.push(v); break; }
      case 'fn': { I.fi = r.u32(); txt.push(I.fi); break; }
      case 'loc': { I.li = r.u32(); txt.push(I.li); break; }
      case 'glob': { I.gi = r.u32(); txt.push(I.gi); break; }
      case 'ty': { const v = r.u32(); txt.push('type ' + v); break; }
      case 'tyw': { const v = r.u32(); txt.push('(type ' + v + ')'); break; }
      case 'bt': {
        const b = r.peek();
        if (b === 0x40) r.pos++;
        else if (b >= 0x40 && b < 0x80) txt.push('(result ' + vtText(r) + ')');
        else { const v = r.s32(); txt.push('(type ' + v + ')'); }
        break;
      }
      case 'ht': txt.push(heapName(r.s32())); break;
      case 'flags': txt.push(r.u8()); break;
      case 'mem': case 'memlane': {
        await ensure(r, 24);
        let al = r.u32(); if (al & 0x40) { al &= ~0x40; r.u32(); }
        const off = cx.mem64 ? r.u64() : r.u32();
        if (off !== 0) txt.push('offset=' + off);
        txt.push('align=' + (al <= 30 ? 2 ** al : '2^' + al));
        if (k === 'memlane') { txt.push(r.u8()); }
        break;
      }
      case 'lane': txt.push(r.u8()); break;
      case 'shuf': { const u = r.bytes(16); txt.push(Array.from(u).join(' ')); break; }
      case 'v16': { const u = r.bytes(16); txt.push('0x' + Array.from(u, x => hx2(x)).join('')); break; }
      case 'i32': txt.push(r.s32()); break;
      case 'i64': txt.push(String(r.s64())); break;
      case 'f32': txt.push(f32Text(r.bytes(4))); break;
      case 'f64': txt.push(f64Text(r.bytes(8))); break;
      case 'selt': { await ensure(r, 8); const n = r.u32(); if (n > 1000) throw new Bad('too many result types'); const ts = []; for (let i = 0; i < n; i++) { await ensure(r, 16); ts.push(vtText(r)); } txt.push('(result ' + ts.join(' ') + ')'); break; }
      case 'brt': {
        await ensure(r, 8); const n = r.u32(); if (n > 1000000) throw new Bad('br_table too large');
        await ensure(r, 5 * n + 8); const ls = []; for (let i = 0; i <= n; i++) ls.push(r.u32());
        I.labels = ls; txt.push(ls.join(' ')); break;
      }
      case 'tt': {
        await ensure(r, 16); const b = r.peek();
        if (b === 0x40) r.pos++; else if (b >= 0x40 && b < 0x80) txt.push('(result ' + vtText(r) + ')'); else txt.push('(type ' + r.s32() + ')');
        await ensure(r, 8); const n = r.u32(); if (n > 100000) throw new Bad('too many catch clauses');
        const cl = [];
        for (let i = 0; i < n; i++) { await ensure(r, 16); const ck = r.u8(); let tag = null; if (ck < 2) tag = r.u32(); const lab = r.u32(); cl.push({ ck, tag, lab }); }
        I.labels = cl.map(c => c.lab); txt.push(cl.map(c => ['catch', 'catch_ref', 'catch_all', 'catch_all_ref'][c.ck] + (c.tag != null ? ' ' + c.tag : '') + ' ' + c.lab).join(' '));
        break;
      }
      default: throw new Bad('internal immediate ' + k);
    }
  }
  I.imm = txt.join(' ');
  I.n = r.pos - p;
  return I;
}
// Decodes a constant expression (global initialisers, offsets, element items) up to its final end. Returns text.
async function exprText(r) {
  const cx = { mem64: false }; const parts = [];
  for (let k = 0; k < 4096; k++) {
    const I = await decodeIns(r, cx);
    if (I.stop) throw new Bad('unknown constant opcode');
    if (I.ctl === 3) break;
    parts.push(I.name + (I.imm ? ' ' + I.imm : ''));
    if (k === 4095) throw new Bad('constant expression too long');
  }
  return parts.join('; ') || '(empty)';
}

// ---------- section scan at open (headers and counts only) ----------
const SEC_NAME = ['custom', 'type', 'import', 'function', 'table', 'memory', 'global', 'export', 'start', 'element', 'code', 'data', 'datacount', 'tag'];
const secOf = (M, id) => M.secs.find(s => s.id === id && !s.cut) || null;
function limitsText(l) { return '{min ' + l.min + (l.max != null ? ', max ' + l.max : ', no max') + (l.shared ? ', shared' : '') + (l.i64 ? ', 64-bit' : '') + '}'; }
async function limits(r, mem) {
  await ensure(r, 32); const f = r.u8(); const min = (mem && (f & 4)) ? r.u64() : r.u32(); const max = (f & 1) ? ((mem && (f & 4)) ? r.u64() : r.u32()) : null;
  return { min, max, shared: !!(f & 2), i64: !!(mem && (f & 4)) };
}
// Reads the leading count of each section and the first memory entries (for the Module tab and memory64 detection).
async function scanHeaders(M) {
  M.counts = {}; M.mem64 = false; M.mems = []; M.tables = []; M.start = null; M.dataCount = null;
  const mem = secOf(M, 5);
  if (mem) { const r = new Rd(M.S, mem.off, mem.off + mem.size); await ensure(r, 8); const n = r.u32(); M.counts.memory = n;
    for (let i = 0; i < Math.min(n, 1000); i++) { const l = await limits(r, true); M.mems.push(l); if (l.i64) M.mem64 = true; } }
  const tab = secOf(M, 4);
  if (tab) { const r = new Rd(M.S, tab.off, tab.off + tab.size); await ensure(r, 8); const n = r.u32(); M.counts.table = n;
    for (let i = 0; i < Math.min(n, 1000); i++) { await ensure(r, 4); const rt = vtText(r); M.tables.push({ rt, l: await limits(r, false) }); } }
  for (const [id, key] of [[1, 'type'], [2, 'import'], [3, 'function'], [6, 'global'], [7, 'export'], [9, 'element'], [10, 'code'], [11, 'data'], [13, 'tag']]) {
    const s = secOf(M, id); if (!s) continue; const r = new Rd(M.S, s.off, s.off + s.size); await ensure(r, 8); try { M.counts[key] = r.u32(); } catch (e) { M.counts[key] = null; }
  }
  const st = secOf(M, 8); if (st) { const r = new Rd(M.S, st.off, st.off + st.size); await ensure(r, 8); M.start = r.u32(); }
  const dc = secOf(M, 12); if (dc) { const r = new Rd(M.S, dc.off, dc.off + dc.size); await ensure(r, 8); M.dataCount = r.u32(); }
}
// Small custom sections are summarised at open. Large or unknown ones are shown as hex only.
const EAGER = /^(producers|target_features|sourceMappingURL|dylink\.0|linking|reloc\..*)$/;
async function customDetail(M, s) {
  const lines = []; const end = s.off + s.size; const r = new Rd(M.S, s.off, end);
  await ensure(r, 16); const name = await readStr(r, 256);
  const L = (k, v) => { if (lines.length < 400) lines.push([k, v]); };
  if (name === 'producers') {
    await ensure(r, 8); const nf = r.u32();
    for (let i = 0; i < nf; i++) { const f = await readStr(r, 64); await ensure(r, 8); const nv = r.u32(); for (let j = 0; j < nv; j++) { const n = await readStr(r, 200); const v = await readStr(r, 200); L(f, n + (v ? ' ' + v : '')); } }
  } else if (name === 'target_features') {
    await ensure(r, 8); const n = r.u32(); for (let i = 0; i < n; i++) { await ensure(r, 8); const pre = r.u8(); const f = await readStr(r, 80); L('feature', (pre === 0x2b ? '+' : pre === 0x2d ? '-' : pre === 0x3d ? '=' : '?') + f); }
  } else if (name === 'sourceMappingURL') { L('url', await readStr(r, 1000));
  } else if (name === 'dylink.0') {
    while (r.pos < end) { await ensure(r, 16); const id = r.u8(); const sz = r.u32(); const se = r.pos + sz; await ensure(r, 16);
      if (id === 1) { const ms = r.u32(), ma = r.u32(), ts = r.u32(), ta = r.u32(); L('memory size', ms + ' bytes, align 2^' + ma); L('table size', ts + ' entries, align 2^' + ta); }
      else if (id === 2) { await ensure(r, 8); const n = r.u32(); for (let i = 0; i < n; i++) L('needed library', await readStr(r, 256)); }
      else if (id === 5) { L('runtime path', await readStr(r, 256)); }
      r.pos = se; }
  } else if (name === 'linking') {
    await ensure(r, 8); L('linking version', String(r.u32()));
    while (r.pos < end) { await ensure(r, 16); const id = r.u8(); const sz = r.u32(); const se = r.pos + sz; await ensure(r, 8); const n = r.u32();
      const what = { 5: 'segments', 6: 'init functions', 7: 'comdat groups', 8: 'symbols' }[id] || ('subsection ' + id);
      L(what, String(n)); r.pos = se; }
  } else if (name.startsWith('reloc.')) {
    await ensure(r, 16); const target = r.u32(); await ensure(r, 8); const n = r.u32(); L('applies to section', target + ' (' + (M.secs[target] ? SEC_NAME[M.secs[target].id] || 'custom' : '?') + ')'); L('relocations', String(n));
  }
  return lines;
}

// ---------- lazy indexes: built once per file, memoised as promises (concurrent requests share one scan) ----------
function memo(M, key, make) { if (!M.ix[key]) { const p = make(); M.ix[key] = p; p.catch(() => { delete M.ix[key]; }); } return M.ix[key]; }
// ---------- vector sections: entry offsets, parsed on demand ----------
// kind per entry (imports and exports) is stored in a Uint8Array; offsets in a Float64Array.
function ensureVec(M, key, id, parser) { return memo(M, 'vec:' + key, () => buildVec(M, id, parser)); }
async function buildVec(M, id, parser) {
  const s = secOf(M, id); const out = { n: 0, pos: new Float64Array(0), kind: new Uint8Array(0), ok: true };
  if (!s) return out;
  const r = new Rd(M.S, s.off, s.off + s.size); await ensure(r, 8);
  let n = 0; try { n = r.u32(); } catch (e) { out.ok = false; return out; }
  if (n > MAX_ENTRIES) { out.capped = true; }
  const cap = Math.min(n, MAX_ENTRIES); out.pos = new Float64Array(cap); out.kind = new Uint8Array(cap);
  for (let i = 0; i < cap; i++) {
    try { await ensure(r, 64); const p = r.pos; const kd = await parser(r, true); out.pos[i] = p; out.kind[i] = kd || 0; out.n = i + 1; }
    catch (e) { out.ok = false; out.damaged = 'after entry ' + i; break; }
  }
  return out;
}
// Parses entry i of a vector section (after ensureVec).
export async function entryAt(M, vec, parser, i) { const r = new Rd(M.S, vec.pos[i], M.S.size); await ensure(r, 64); return parser(r, false); }
const IMP_KIND = ['function', 'table', 'memory', 'global', 'tag'];
export async function parseImport(r, scan) {
  const mod = await readStr(r, 256); const name = await readStr(r, 256); await ensure(r, 40); const k = r.u8();
  let desc = '';
  if (k === 0) { const ti = r.u32(); if (!scan) desc = { ti }; }
  else if (k === 1) { const rt = vtText(r); const l = await limits(r, false); if (!scan) desc = { rt, l }; }
  else if (k === 2) { const l = await limits(r, true); if (!scan) desc = { l }; }
  else if (k === 3) { const vt = vtText(r); const mut = r.u8(); if (!scan) desc = { vt, mut }; }
  else if (k === 4) { r.u8(); const ti = r.u32(); if (!scan) desc = { ti }; }
  else throw new Bad('unknown import kind ' + k);
  if (scan) return k; return { mod, name, k, desc };
}
export async function parseExport(r, scan) {
  const name = await readStr(r, 256); await ensure(r, 16); const k = r.u8(); const idx = r.u32();
  if (scan) return k; return { name, k, idx };
}
async function parseGlobal(r, scan) { await ensure(r, 16); const vt = vtText(r); const mut = r.u8(); const init = await exprText(r); if (scan) return 0; return { vt, mut, init }; }
async function parseTable(r, scan) { await ensure(r, 16); const rt = vtText(r); const l = await limits(r, false); if (scan) return 0; return { rt, l }; }
async function parseMemory(r, scan) { const l = await limits(r, true); if (scan) return 0; return { l }; }
async function parseTag(r, scan) { await ensure(r, 16); r.u8(); const ti = r.u32(); if (scan) return 0; return { ti }; }
async function parseElem(r, scan) {
  await ensure(r, 16); const flags = r.u32(); const desc = { flags, mode: 'active', table: 0, offset: null, rt: 'funcref', count: 0, items: [] };
  const vecFn = async () => { await ensure(r, 8); const n = r.u32(); if (n > 1e8) throw new Bad('element too large'); desc.count = n; for (let i = 0; i < n; i++) { await ensure(r, 16); const f = r.u32(); if (desc.items.length < 8) desc.items.push('func ' + f); } };
  const vecExpr = async () => { await ensure(r, 8); const n = r.u32(); if (n > 1e8) throw new Bad('element too large'); desc.count = n; for (let i = 0; i < n; i++) { const t = await exprText(r); if (desc.items.length < 8) desc.items.push(t); } };
  const elemKind = async () => { await ensure(r, 4); const k = r.u8(); if (k !== 0) throw new Bad('element kind'); };
  if (flags & ~7) throw new Bad('element flags ' + flags);
  if (flags === 0) { desc.offset = await exprText(r); await vecFn(); }
  else if (flags === 1) { desc.mode = 'passive'; await elemKind(); await vecFn(); }
  else if (flags === 2) { await ensure(r, 16); desc.table = r.u32(); desc.offset = await exprText(r); await elemKind(); await vecFn(); }
  else if (flags === 3) { desc.mode = 'declarative'; await elemKind(); await vecFn(); }
  else if (flags === 4) { desc.offset = await exprText(r); await vecExpr(); }
  else if (flags === 5) { desc.mode = 'passive'; await ensure(r, 16); desc.rt = vtText(r); await vecExpr(); }
  else if (flags === 6) { await ensure(r, 16); desc.table = r.u32(); desc.offset = await exprText(r); await ensure(r, 16); desc.rt = vtText(r); await vecExpr(); }
  else { desc.mode = 'declarative'; await ensure(r, 16); desc.rt = vtText(r); await vecExpr(); }
  if (scan) return 0; return desc;
}
async function parseData(r, scan) {
  await ensure(r, 16); const flags = r.u32(); const d = { mode: 'active', mem: 0, offset: null, size: 0, at: 0 };
  if (flags === 1) d.mode = 'passive';
  else if (flags === 0 || flags === 2) { if (flags === 2) { await ensure(r, 8); d.mem = r.u32(); } d.offset = await exprText(r); }
  else throw new Bad('data flags ' + flags);
  await ensure(r, 16); d.size = r.u32(); d.at = r.pos; r.skip(d.size);
  if (scan) return 0; return d;
}
export function ensureImports(M) { return memo(M, 'imp', () => buildImports(M)); }
async function buildImports(M) {
  const v = await ensureVec(M, 'impv', 2, parseImport);
  const cnt = [0, 0, 0, 0, 0]; const fn = []; for (let i = 0; i < v.n; i++) { cnt[v.kind[i]]++; if (v.kind[i] === 0) fn.push(i); }
  if (cnt[0] > MAX_FUNCS) cnt[0] = MAX_FUNCS;
  M.mem64 = M.mem64 || await anyImportedMem64(M, v);
  return { v, cnt, fnEntries: Uint32Array.from(fn.slice(0, MAX_FUNCS)) };
}
async function anyImportedMem64(M, v) { for (let i = 0; i < v.n; i++) if (v.kind[i] === 2) { const e = await entryAt(M, v, parseImport, i); if (e.desc && e.desc.l && e.desc.l.i64) return true; } return false; }
export function ensureExports(M) { return memo(M, 'exp', () => buildExports(M)); }
async function buildExports(M) {
  const v = await ensureVec(M, 'expv', 7, parseExport);
  // map function index -> export entry (first export of each function)
  const byFn = new Map();
  for (let i = 0; i < v.n; i++) if (v.kind[i] === 0) { const e = await entryAt(M, v, parseExport, i); if (!byFn.has(e.idx)) byFn.set(e.idx, i); }
  return { v, byFn };
}
// Type section: one index per type; recursive groups expand into their members.
async function parseTypeTop(r) {
  await ensure(r, 16); const b = r.peek();
  if (b === 0x4e) { r.pos++; await ensure(r, 8); const n = r.u32(); if (n > 1e6) throw new Bad('rec group too large'); const subs = []; for (let i = 0; i < n; i++) subs.push(await parseSubtype(r)); return subs; }
  return [await parseSubtype(r)];
}
async function parseSubtype(r) {
  await ensure(r, 16); let b = r.u8(); let final = true; const supers = [];
  if (b === 0x50 || b === 0x4f) { final = b === 0x4f; await ensure(r, 8); const ns = r.u32(); for (let i = 0; i < ns; i++) { await ensure(r, 8); supers.push(r.u32()); } await ensure(r, 16); b = r.u8(); }
  if (b === 0x60) {
    await ensure(r, 8); const np = r.u32(); if (np > 1000) throw new Bad('too many parameters'); const params = []; for (let i = 0; i < np; i++) { await ensure(r, 16); params.push(vtText(r)); }
    await ensure(r, 8); const nr = r.u32(); if (nr > 1000) throw new Bad('too many results'); const results = []; for (let i = 0; i < nr; i++) { await ensure(r, 16); results.push(vtText(r)); }
    return { final, supers, kind: 'func', params, results };
  }
  if (b === 0x5f || b === 0x5e) {
    const fields = []; const one = async () => { await ensure(r, 16); const c = r.peek(); let t; if (c === 0x78 || c === 0x77) { r.pos++; t = c === 0x78 ? 'i8' : 'i16'; } else t = vtText(r); await ensure(r, 4); const mut = r.u8(); fields.push((mut & 1 ? 'mut ' : '') + t); };
    if (b === 0x5e) await one(); else { await ensure(r, 8); const n = r.u32(); if (n > 100000) throw new Bad('too many fields'); for (let i = 0; i < n; i++) await one(); }
    return { final, supers, kind: b === 0x5e ? 'array' : 'struct', fields };
  }
  throw new Bad('unknown type form 0x' + hx2(b));
}
export function ensureTypes(M) { return memo(M, 'types', () => buildTypes(M)); }
async function buildTypes(M) {
  const s = secOf(M, 1); const out = { n: 0, pos: new Float64Array(0), sub: new Uint32Array(0), ok: true, raw: 0 }; if (!s) return out;
  const r = new Rd(M.S, s.off, s.off + s.size); await ensure(r, 8);
  let raw = 0; try { raw = r.u32(); } catch (e) { out.ok = false; return out; }
  out.raw = raw; const pos = [], sub = []; let i = 0;
  try {
    for (let k = 0; k < raw && pos.length < MAX_ENTRIES; k++) { const p = r.pos; const subs = await parseTypeTop(r); for (let j = 0; j < subs.length && pos.length < MAX_ENTRIES; j++) { pos.push(p); sub.push(j); } i = k + 1; }
  } catch (e) { out.ok = false; out.damaged = 'after type ' + i; }
  out.n = pos.length; out.pos = Float64Array.from(pos); out.sub = Uint32Array.from(sub);
  return out;
}
export async function typeDesc(M, ti) {
  const T = await ensureTypes(M); if (ti < 0 || ti >= T.n) return null;
  const key = 't' + ti; if (M.cache.has(key)) return M.cache.get(key);
  const r = new Rd(M.S, T.pos[ti], M.S.size); let d = null;
  try { await ensure(r, 16); if (r.peek() === 0x4e) { r.pos++; await ensure(r, 8); const n = r.u32(); for (let j = 0; j < n; j++) { const s = await parseSubtype(r); if (j === T.sub[ti]) { d = s; break; } } } else d = await parseSubtype(r); } catch (e) { d = null; }
  if (M.cache.size > 512) M.cache.delete(M.cache.keys().next().value);
  M.cache.set(key, d); return d;
}
export function sigText(d) {
  if (!d) return '(unreadable type)';
  if (d.kind === 'func') return '(' + d.params.join(', ') + ') -> ' + (d.results.length === 1 ? d.results[0] : '(' + d.results.join(', ') + ')');
  if (d.kind === 'struct') return 'struct {' + d.fields.join(', ') + '}';
  return 'array of ' + d.fields[0];
}
// Function index space: imports first, then defined functions. Capped at MAX_FUNCS.
export async function funcCounts(M) {
  const I = await ensureImports(M); const def = Math.min(M.counts.function || 0, MAX_FUNCS);
  const imp = I.cnt[0]; return { imp, def, total: Math.min(imp + def, MAX_FUNCS), capped: (imp + (M.counts.function || 0)) > MAX_FUNCS };
}
// Defined function types and body positions (only when the Functions tab or a function is used).
export function ensureCode(M) { return memo(M, 'code', () => buildCode(M)); }
async function buildCode(M) {
  const fs = secOf(M, 3), cs = secOf(M, 10); const nf = Math.min(M.counts.function || 0, MAX_FUNCS);
  const out = { n: 0, ty: new Uint32Array(0), pos: new Float64Array(0), size: new Uint32Array(0), ok: true, mismatch: false };
  if (fs) { const r = new Rd(M.S, fs.off, fs.off + fs.size); await ensure(r, 8); try { r.u32(); out.ty = new Uint32Array(nf); for (let i = 0; i < nf; i++) { await ensure(r, 8); out.ty[i] = r.u32(); } } catch (e) { out.ok = false; } }
  if (cs) {
    const r = new Rd(M.S, cs.off, cs.off + cs.size); await ensure(r, 8); let n = 0; try { n = r.u32(); } catch (e) { out.ok = false; return out; }
    const cap = Math.min(n, nf); out.pos = new Float64Array(cap); out.size = new Uint32Array(cap);
    for (let i = 0; i < n; i++) {
      if (i >= cap) { out.mismatch = true; break; }
      try { await ensure(r, 8); const sz = r.u32(); out.pos[i] = r.pos; out.size[i] = sz; r.skip(sz); out.n = i + 1; }
      catch (e) { out.ok = false; out.damaged = 'after function body ' + i; break; }
    }
    if (n !== nf) out.mismatch = true;
  }
  return out;
}
// Names: function names, local names (per function, read on demand), global names.
export function ensureNames(M) { return memo(M, 'names', () => buildNames(M)); }
async function buildNames(M) {
  const I = await funcCounts(M); const N = { fnOff: null, fnLen: null, locals: new Map(), globals: new Map(), mod: '', hasNames: false, counts: { fn: 0, ln: 0, gl: 0 } };
  const tot = I.total;
  const s = M.secs.find(x => x.id === 0 && x.name === 'name' && !x.cut);
  if (!s) return N;
  N.hasNames = true; N.fnOff = new Float64Array(tot); N.fnLen = new Uint32Array(tot);
  const end = s.off + s.size; const r = new Rd(M.S, s.off, end);
  try {
    await ensure(r, 16); await readStr(r, 64);
    while (r.pos < end) {
      await ensure(r, 16); const id = r.u8(); const sz = r.u32(); const se = r.pos + sz; if (se > end) break;
      if (id === 0) { N.mod = await readStr(r, 200); }
      else if (id === 1) { await ensure(r, 8); const n = r.u32(); for (let i = 0; i < n; i++) { await ensure(r, 16); const fi = r.u32(); await ensure(r, 8); const L = r.u32(); if (fi < tot) { N.fnOff[fi] = r.pos; N.fnLen[fi] = L; N.counts.fn++; } r.skip(L); } }
      else if (id === 2) { await ensure(r, 8); const n = r.u32(); for (let i = 0; i < n; i++) { await ensure(r, 16); const fi = r.u32(); await ensure(r, 8); const m = r.u32(); if (fi < tot) N.locals.set(fi, r.pos); for (let j = 0; j < m; j++) { await ensure(r, 16); r.u32(); await ensure(r, 8); const L = r.u32(); r.skip(L); N.counts.ln++; } } }
      else if (id === 7) { await ensure(r, 8); const n = r.u32(); for (let i = 0; i < n; i++) { await ensure(r, 16); const gi = r.u32(); const nm = await readStr(r, 200); if (N.globals.size < 100000) N.globals.set(gi, nm); N.counts.gl++; } }
      r.pos = se;
    }
  } catch (e) { /* damaged name section: keep what was read */ }
  return N;
}
async function readAt(M, pos, len, max = 256) { const r = new Rd(M.S, pos, M.S.size); await ensure(r, 8); const n = Math.min(len, max); await ensure(r, n); return clean(r.bytes(n)) + (len > max ? '...' : ''); }
// Name of a function: name section, then export, then import (module.field), then func[N].
export async function fnName(M, fi) {
  const N = await ensureNames(M);
  if (N.fnOff && N.fnLen[fi]) return await readAt(M, N.fnOff[fi], N.fnLen[fi]);
  const E = await ensureExports(M); const e = E.byFn.get(fi); if (e != null) { const x = await entryAt(M, E.v, parseExport, e); return x.name; }
  const I = await ensureImports(M); let k = 0;
  if (fi < I.cnt[0]) { const x = await entryAt(M, I.v, parseImport, I.fnEntries[fi]); return x.mod + '.' + x.name; }
  void k;
  return 'func[' + fi + ']';
}
async function localName(M, fi, li) {
  const N = await ensureNames(M); const p = N.locals.get(fi); if (p == null) return null;
  const r = new Rd(M.S, p, M.S.size); await ensure(r, 8); const m = r.u32();
  for (let j = 0; j < m; j++) { await ensure(r, 16); const idx = r.u32(); await ensure(r, 8); const L = r.u32(); if (idx === li) { await ensure(r, Math.min(L, 256)); return clean(r.bytes(Math.min(L, 256))); } r.skip(L); }
  return null;
}

// ---------- function bodies: pass 1 scans structure (checkpoints, block table); pass 2 renders a window ----------
function newTab() {
  const T = { n: 0, S: new Uint32Array(64), P: new Float64Array(64), K: new Uint8Array(64), E: new Uint32Array(64), EP: new Float64Array(64),
    grow() { const c = this.S.length * 2; const g = (A, C) => { const B = new C(c); B.set(A); return B; }; this.S = g(this.S, Uint32Array); this.P = g(this.P, Float64Array); this.K = g(this.K, Uint8Array); this.E = g(this.E, Uint32Array); this.EP = g(this.EP, Float64Array); },
    add(idx, p, op) { if (this.n >= MAX_BLOCKS) throw new Bad('too many nested blocks'); if (this.n === this.S.length) this.grow(); const k = this.n++; this.S[k] = idx; this.P[k] = p; this.K[k] = op; this.E[k] = 0xffffffff; this.EP[k] = -1; return k; },
    end(slot, idx, p) { this.E[slot] = idx; this.EP[slot] = p; },
    slotOf(idx) { let lo = 0, hi = this.n; while (lo < hi) { const m = (lo + hi) >> 1; if (this.S[m] < idx) lo = m + 1; else hi = m; } return lo; } };
  return T;
}
// Function body info: type, locals, instruction count, checkpoints, errors.
export async function scanFunction(M, fi) {
  const key = 'f' + fi; if (M.fcache && M.fcache.has(key)) return M.fcache.get(key);
  const I = await ensureImports(M), C = await ensureCode(M);
  const di = fi - I.cnt[0];
  if (di < 0 || di >= C.n) return { fi, di, p: 0, end: 0, size: 0, locals: [], nLocals: 0, n: 0, ck: [], T: newTab(), err: 'The code of this function is missing from the file.', endP: -1, ty: null };
  const p0 = C.pos[di], sz = C.size[di];
  const r = new Rd(M.S, p0, p0 + sz);
  const F = { fi, di, p: p0, end: p0 + sz, size: sz, locals: [], nLocals: 0, n: 0, ck: [], T: newTab(), err: '', endP: -1, ty: C.ty ? C.ty[di] : null };
  try {
    await ensure(r, 16); const ng = r.u32(); if (ng > 100000) throw new Bad('too many local groups');
    for (let g = 0; g < ng; g++) { await ensure(r, 24); const c = r.u32(); const t = vtText(r); F.locals.push({ c, t }); F.nLocals += c; }
  } catch (e) { F.err = 'The locals of this function are damaged.'; F.n = 0; }
  if (F.err) { F.ip = r.pos; }
  else {
    F.ip = r.pos;
    const cx = { mem64: !!M.mem64 }, stack = []; let idx = 0;
    while (r.pos < F.end) {
      if (idx % CK === 0) F.ck.push({ i: idx, p: r.pos, st: stack.slice() });
      let ins;
      try { ins = await decodeIns(r, cx); } catch (e) { F.err = describe(e, r.pos); break; }
      if (ins.ctl === 1) stack.push(F.T.add(idx, ins.p, ins.op));
      else if (ins.ctl === 3 || ins.ctl === 4) {
        if (!stack.length) { F.endP = ins.p; idx++; break; }
        F.T.end(stack.pop(), idx, ins.p);
      }
      idx++;
      if (ins.stop) { F.err = 'This function stops at an unknown instruction (' + ins.name + ').'; break; }
    }
    if (!F.err && F.endP < 0) F.err = 'The function body ends without its final "end".';
    if (!F.err && F.endP >= 0 && r.pos < F.end) F.err = 'The function has extra bytes after its final "end".';
    F.n = idx;
  }
  if (M.fcache) { if (M.fcache.size > 3) M.fcache.delete(M.fcache.keys().next().value); M.fcache.set(key, F); }
  return F;
}
function describe(e, pos) {
  if (e instanceof Cut) return 'This WebAssembly file is damaged or cut short after offset 0x' + pos.toString(16) + '.';
  return 'This function is damaged at offset 0x' + pos.toString(16) + ' (' + (e && e.message ? e.message : 'bad data') + ').';
}
// Rows [from, from+count) of a scanned function. Each row: {i, p, n, ind, name, imm, cmt, links}
export async function rowsOf(M, F, from, count) {
  const out = []; if (!F.n && !F.err) return out;
  await ensureNames(M);
  let k = 0; { let lo = 0, hi = F.ck.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (F.ck[m].i <= from) lo = m; else hi = m - 1; } k = lo; }
  if (!F.ck.length) return out;
  const ck = F.ck[k], r = new Rd(M.S, ck.p, F.end), stack = ck.st.slice(); let idx = ck.i; const to = Math.min(F.n, from + count), cx = { mem64: !!M.mem64 };
  while (idx < to) {
    let ins; try { ins = await decodeIns(r, cx); } catch (e) { out.push({ i: idx, p: r.pos, n: 0, ind: 0, name: describe(e, r.pos), imm: '', cmt: '', links: [], bad: true }); break; }
    const d0 = stack.length; let ind = d0;
    if (ins.ctl === 1) stack.push(F.T.slotOf(idx));
    else if (ins.ctl === 2) ind = d0 - 1;
    else if (ins.ctl === 3 || ins.ctl === 4) { if (stack.length) stack.pop(); ind = d0 - 1; }
    if (idx >= from) out.push(await rowFor(M, F, idx, ins, Math.max(0, ind), stack));
    idx++;
    if (ins.stop) { if (idx >= from) out.push({ i: idx, p: ins.p, n: 0, ind: 0, name: 'This function stops here: the next opcode is not known to this viewer.', imm: '', cmt: '', links: [], bad: true }); break; }
  }
  if (F.err && to >= F.n && from + count > F.n && out.length < count) out.push({ i: F.n, p: r.pos, n: 0, ind: 0, name: F.err, imm: '', cmt: '', links: [], bad: true });
  return out;
}
async function rowFor(M, F, idx, ins, ind, stack) {
  const row = { i: idx, p: ins.p, n: ins.n, ind, name: ins.name, imm: ins.imm, cmt: '', links: [], bad: false };
  if (ins.fi >= 0) { const nm = await fnName(M, ins.fi); row.cmt = nm; row.links.push({ t: nm, fn: ins.fi }); }
  if (ins.li >= 0) { const nm = await localName(M, F.fi, ins.li); if (nm) row.cmt = '$' + nm; }
  if (ins.gi >= 0) { const N = await ensureNames(M); const nm = N.globals.get(ins.gi); if (nm) row.cmt = '$' + nm; }
  if (ins.labels) {
    const ls = ins.labels.slice(0, 16);
    for (const d of ls) {
      let pc = -1;
      if (d < stack.length) { const slot = stack[stack.length - 1 - d]; pc = F.T.K[slot] === 0x03 ? F.T.P[slot] : F.T.EP[slot]; }
      else if (d === stack.length) pc = F.endP;
      if (pc >= 0) { row.links.push({ t: '0x' + pc.toString(16), pc }); }
    }
    if (row.links.length) row.cmt = (row.cmt ? row.cmt + ' ' : '') + row.links.map(l => '-> ' + l.t).join(', ');
  }
  return row;
}
// Finds the instruction that contains a byte position (within a function body).
export async function instrAt(M, F, pos) {
  if (!F.ck.length) return -1;
  let lo = 0, hi = F.ck.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (F.ck[m].p <= pos) lo = m; else hi = m - 1; }
  const ck = F.ck[lo], r = new Rd(M.S, ck.p, F.end), cx = { mem64: !!M.mem64 }; let idx = ck.i;
  while (idx < F.n && r.pos < F.end) { const p = r.pos; let ins; try { ins = await decodeIns(r, cx); } catch (e) { return -1; } if (pos >= p && pos < r.pos) return idx; idx++; if (ins.stop) break; }
  return -1;
}

// ---------- open: header, sections, counts ----------
export function sniffWasm(head) { return head.length >= 8 && head[0] === 0 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d; }
export async function parseWasm(src, fileName) {
  const M = { format: 'WASM', fmtName: 'WebAssembly module', fileName, fileSize: src.size, S: src, secs: [], ix: {}, cache: new Map(), fcache: new Map(), warn: '', damaged: '', customs: [], mem64: false, counts: {}, version: 0 };
  const h = await src.read(0, 8); M.version = (h[4] | h[5] << 8 | h[6] << 16 | h[7] << 24) >>> 0;
  if (M.version !== 1) M.warn = 'This WebAssembly file uses version ' + M.version + '. Only version 1 modules are decoded.';
  let pos = 8;
  while (pos < src.size) {
    if (M.secs.length >= MAX_SECS) { M.warn = 'More than ' + MAX_SECS.toLocaleString('en-US') + ' sections; the rest are not listed.'; break; }
    const r = new Rd(M.S, pos, src.size); let id, sz, off;
    try { await ensure(r, 16); id = r.u8(); sz = r.u32(); off = r.pos; }
    catch (e) { M.damaged = 'This WebAssembly file is damaged or cut short after offset 0x' + pos.toString(16) + '.'; break; }
    const sec = { i: M.secs.length, id, off, size: sz, start: pos, name: '', cut: false, known: id <= 13 };
    if (off + sz > src.size) { sec.cut = true; sec.size = Math.max(0, src.size - off); M.secs.push(sec); M.damaged = 'This WebAssembly file is damaged or cut short in section ' + sec.i + ' (offset 0x' + pos.toString(16) + ').'; break; }
    if (id === 0) { try { const rr = new Rd(M.S, off, off + sz); await ensure(rr, 8); sec.name = await readStr(rr, 256); } catch (e) { sec.name = '(unreadable name)'; } }
    M.secs.push(sec); pos = off + sz;
  }
  if (!M.secs.length && !M.damaged) M.damaged = 'This WebAssembly file has no sections.';
  try { await scanHeaders(M); } catch (e) { if (!M.damaged) M.damaged = 'This WebAssembly file is damaged or cut short in its section headers.'; }
  if (M.version !== 1) M.damaged = ''; // other versions are only reported as unsupported (see warn)
  for (const s of M.secs) if (s.id === 0 && !s.cut && s.size <= 1048576 && EAGER.test(s.name)) { try { s.detail = await customDetail(M, s); } catch (e) { s.detail = [['note', 'This section is damaged.']]; } }
  // the generic shape used by the executable summary and the Save As dialog
  M.sections = M.secs.map(s => ({ i: s.i, name: s.id === 0 ? (s.name || 'custom') : (SEC_NAME[s.id] || 'section ' + s.id), va: s.off, vsize: s.size, off: s.off, fsize: s.size, r: true, w: false, x: s.id === 10, nobits: false, type: 'WebAssembly section ' + s.id, alloc: false }));
  const code = secOf(M, 10); M.exec = code ? [{ name: '.code', va: code.off, vsize: code.size, off: code.off, fsize: code.size, x: true, r: true, w: false, nobits: false, alloc: false, type: 'code' }] : [];
  M.fl = []; M.fva = new Float64Array(0); M.symMap = new Map(); M.symbols = []; M.imports = []; M.exports = []; M.headers = []; M.info = [];
  M.fcount = (M.counts.function || 0); M.entry = 0; M.mapped = [];
  return M;
}

// ---------- requests from the viewer (worker messages with t === 'wasm') ----------
export async function wasmRequest(M, m) {
  try {
    switch (m.op) {
      case 'info': { const start = M.start != null ? { fi: M.start } : null; return { ok: true, version: M.version, size: M.fileSize, nSecs: M.secs.length, counts: M.counts, start, dataCount: M.dataCount, mems: M.mems, tables: M.tables, mem64: M.mem64, warn: M.warn, damaged: M.damaged, customs: M.secs.filter(s => s.id === 0).map(s => ({ i: s.i, name: s.name, size: s.size, off: s.off, detail: s.detail || null })), hasNames: M.secs.some(s => s.id === 0 && s.name === 'name' && !s.cut) }; }
      case 'names': { const N = await ensureNames(M); return { ok: true, hasNames: N.hasNames, mod: N.mod, counts: N.counts }; }
      case 'secs': { const from = m.from | 0, n = Math.min(m.count | 0, 500); return { ok: true, total: M.secs.length, rows: M.secs.slice(from, from + n).map(s => ({ i: s.i, id: s.id, name: s.id === 0 ? (s.name || '(no name)') : (SEC_NAME[s.id] || 'unknown'), off: s.off, size: s.size, cut: s.cut, known: s.known })) }; }
      case 'types': { const T = await ensureTypes(M); const from = m.from | 0, n = Math.min(m.count | 0, 300); const rows = []; for (let i = from; i < Math.min(T.n, from + n); i++) { const d = await typeDesc(M, i); rows.push({ i, text: d ? (d.final ? '' : 'sub ') + sigText(d) : '(unreadable)', kind: d ? d.kind : '?' }); } return { ok: true, total: T.n, damaged: T.damaged || '', rows }; }
      case 'imports': case 'exports': return await listIE(M, m);
      case 'funcs': return await listFuncs(M, m);
      case 'code': return await codeWindow(M, m);
      case 'findpos': { const F = await scanFunction(M, m.fi); const i = await instrAt(M, F, m.pos); return { ok: true, i }; }
      case 'glist': return await listMisc(M, m);
      case 'segment': return await segmentInfo(M, m);
      case 'custom': { const s = M.secs[m.i]; if (!s || s.id !== 0) return { ok: false, err: 'Not a custom section.' }; return { ok: true, detail: s.detail || null, name: s.name, size: s.size }; }
      default: return { ok: false, err: 'Unknown request.' };
    }
  } catch (e) {
    if (e instanceof Cut) return { ok: false, err: 'This WebAssembly file is damaged or cut short here.' };
    return { ok: false, err: 'This part of the file could not be read (' + (e && e.message ? e.message : 'bad data') + ').' };
  }
}
async function listIE(M, m) {
  const isImp = m.op === 'imports' || m.what === 'imports'; const I = isImp ? await ensureImports(M) : await ensureExports(M); const V = I.v;
  const q = (m.q || '').toLowerCase(); const from = m.from | 0, n = Math.min(m.count | 0, 300);
  const KN = ['func', 'table', 'memory', 'global', 'tag'];
  let idxs = null;
  if (q) { const key = (isImp ? 'qi' : 'qe') + q; if (M.cache.get(key)) idxs = M.cache.get(key); else { idxs = []; for (let i = 0; i < V.n && idxs.length < 5000; i++) { const e = isImp ? await entryAt(M, V, parseImport, i) : await entryAt(M, V, parseExport, i); const s = isImp ? (e.mod + '.' + e.name) : e.name; if (s.toLowerCase().includes(q)) idxs.push(i); } M.cache.set(key, idxs); } }
  const total = idxs ? idxs.length : V.n; const rows = [];
  for (let k = from; k < Math.min(total, from + n); k++) {
    const i = idxs ? idxs[k] : k;
    if (isImp) { const e = await entryAt(M, V, parseImport, i); const row = { i, mod: e.mod, name: e.name, kind: KN[e.k] || '?', text: '', fi: -1 }; if (e.k === 0) { const d = await typeDesc(M, e.desc.ti); row.text = sigText(d) + ' (type ' + e.desc.ti + ')'; row.fi = fnIndexOfImport(I, i); } else if (e.k === 1) row.text = e.desc.rt + ' ' + limitsText(e.desc.l); else if (e.k === 2) row.text = limitsText(e.desc.l); else if (e.k === 3) row.text = (e.desc.mut ? 'mut ' : '') + e.desc.vt; else row.text = 'type ' + e.desc.ti; rows.push(row); }
    else { const e = await entryAt(M, V, parseExport, i); const row = { i, name: e.name, kind: KN[e.k] || '?', idx: e.idx, text: '', fi: e.k === 0 ? e.idx : -1 }; if (e.k === 0) { const d = await typeDesc(M, await funcTypeAny(M, e.idx)); row.text = sigText(d); } rows.push(row); }
  }
  return { ok: true, total, rows, damaged: V.damaged || '' };
}
// binary search: index of an import entry among the function imports (-1 when it is not a function import)
function fnIndexOfImport(I, entry) { let lo = 0, hi = I.fnEntries.length; while (lo < hi) { const m = (lo + hi) >> 1; if (I.fnEntries[m] < entry) lo = m + 1; else hi = m; } return lo < I.fnEntries.length && I.fnEntries[lo] === entry ? lo : -1; }
async function funcTypeAny(M, fi) {
  const I = await ensureImports(M); await ensureCode(M);
  if (fi < I.cnt[0]) { const x = await entryAt(M, I.v, parseImport, I.fnEntries[fi]); return x.desc.ti; }
  const C = await ensureCode(M); return C.ty ? C.ty[fi - I.cnt[0]] : -1;
}
async function listFuncs(M, m) {
  const FC = await funcCounts(M); const I = await ensureImports(M); await ensureCode(M); await ensureNames(M);
  const q = (m.q || '').toLowerCase(); const from = m.from | 0, n = Math.min(m.count | 0, 300);
  let idxs = null;
  if (q) { const key = 'qf' + q; if (M.cache.get(key)) idxs = M.cache.get(key); else { idxs = []; for (let fi = 0; fi < FC.total && idxs.length < 5000; fi++) { if ((await fnName(M, fi)).toLowerCase().includes(q)) idxs.push(fi); } M.cache.set(key, idxs); } }
  const total = idxs ? idxs.length : FC.total; const rows = [];
  for (let k = from; k < Math.min(total, from + n); k++) {
    const fi = idxs ? idxs[k] : k; const ti = await funcTypeAny(M, fi); const d = await typeDesc(M, ti);
    const imported = fi < I.cnt[0];
    const row = { fi, name: await fnName(M, fi), imported, sig: sigText(d), ti, size: null, nloc: null };
    if (!imported) { const F = await scanLight(M, fi); row.size = F.size; row.nloc = F.nLocals; }
    rows.push(row);
  }
  return { ok: true, total, rows, capped: FC.capped, damaged: '' };
}
// locals count and size only (reads the locals header, not the whole body)
async function scanLight(M, fi) {
  const I = await ensureImports(M), C = await ensureCode(M); const di = fi - I.cnt[0]; if (di < 0 || di >= C.n) return { size: 0, nLocals: 0 };
  const r = new Rd(M.S, C.pos[di], C.pos[di] + C.size[di]); let nl = 0;
  try { await ensure(r, 16); const ng = r.u32(); for (let g = 0; g < ng && g < 100000; g++) { await ensure(r, 24); nl += r.u32(); r.u8(); } } catch (e) { nl = null; }
  return { size: C.size[di], nLocals: nl };
}
async function codeWindow(M, m) {
  const I = await ensureImports(M); const FC = await funcCounts(M); const fi = m.fi | 0;
  if (fi < 0 || fi >= FC.total) return { ok: false, err: 'There is no function with this number.' };
  const name = await fnName(M, fi); const td = await typeDesc(M, await funcTypeAny(M, fi)); const sig = sigText(td);
  if (fi < I.cnt[0]) { const x = await entryAt(M, I.v, parseImport, I.fnEntries[fi]); return { ok: true, imported: true, fi, name, sig, total: 0, rows: [], text: 'This function is imported from "' + x.mod + '", field "' + x.name + '". Its code is not in this file.' }; }
  const F = await scanFunction(M, fi);
  const from = m.from | 0, n = Math.min(m.count | 0, 400);
  const rows = await rowsOf(M, F, from, n);
  return { ok: true, imported: false, fi, name, sig, total: F.n, bodyPos: F.p, bodySize: F.size, nLocals: F.nLocals, locals: F.locals.map(g => g.c + ' x ' + g.t), err: F.err || '', endP: F.endP, rows, checkpoints: F.ck.length, blocks: F.T.n };
}
async function listMisc(M, m) {
  const what = m.what; const from = m.from | 0, n = Math.min(m.count | 0, 300);
  if (what === 'globals' || what === 'tables' || what === 'memories' || what === 'tags') {
    const id = { globals: 6, tables: 4, memories: 5, tags: 13 }[what]; const imp = { globals: 3, tables: 1, memories: 2, tags: 4 }[what];
    const parser = { globals: parseGlobal, tables: parseTable, memories: parseMemory, tags: parseTag }[what];
    const v = await ensureVec(M, 'v' + what, id, parser); const I = await ensureImports(M);
    const rows = [];
    const impRows = []; for (let i = 0; i < I.v.n && impRows.length < 100000; i++) if (I.v.kind[i] === imp) impRows.push(i);
    const total = impRows.length + v.n;
    for (let k = from; k < Math.min(total, from + n); k++) {
      if (k < impRows.length) { const e = await entryAt(M, I.v, parseImport, impRows[k]); rows.push({ i: k, src: 'import ' + e.mod + '.' + e.name, text: describeDesc(what, e.desc) }); }
      else { const j = k - impRows.length; const e = await entryAt(M, v, parser, j); rows.push({ i: k, src: 'defined', text: describeEntry(what, e) }); }
    }
    return { ok: true, total, rows, damaged: v.damaged || '' };
  }
  if (what === 'data') {
    const v = await ensureVec(M, 'vdata', 11, parseData); const total = v.n; const rows = [];
    for (let k = from; k < Math.min(total, from + n); k++) { const d = await entryAt(M, v, parseData, k); const pv = await previewBytes(M, d.at, Math.min(d.size, 40)); rows.push({ i: k, mode: d.mode, mem: d.mem, off: d.offset || '', size: d.size, at: d.at, preview: pv }); }
    return { ok: true, total, rows, damaged: v.damaged || '' };
  }
  if (what === 'elems') {
    const v = await ensureVec(M, 'velem', 9, parseElem); const total = v.n; const rows = [];
    for (let k = from; k < Math.min(total, from + n); k++) { const e = await entryAt(M, v, parseElem, k); rows.push({ i: k, mode: e.mode, table: e.table, off: e.offset || '', rt: e.rt, count: e.count, items: e.items }); }
    return { ok: true, total, rows, damaged: v.damaged || '' };
  }
  return { ok: false, err: 'Unknown list.' };
}
function describeDesc(what, d) { if (what === 'globals') return (d.mut ? 'mut ' : '') + d.vt; if (what === 'tables') return d.rt + ' ' + limitsText(d.l); if (what === 'memories') return limitsText(d.l); return 'type ' + d.ti; }
function describeEntry(what, e) { if (what === 'globals') return (e.mut ? 'mut ' : '') + e.vt + ' = ' + e.init; if (what === 'tables') return e.rt + ' ' + limitsText(e.l); if (what === 'memories') return limitsText(e.l); return 'type ' + e.ti; }
async function previewBytes(M, at, n) {
  const r = new Rd(M.S, at, M.S.size); await ensure(r, n); const u = r.bytes(Math.min(n, Math.max(0, M.S.size - at)));
  let txt = ''; let printable = 0; for (const c of u) { if (c >= 32 && c < 127) printable++; }
  if (u.length && printable / u.length > 0.7) return { text: clean(u) }; return { hex: Array.from(u.subarray(0, 16), c => hx2(c)).join(' ') };
}
async function segmentInfo(M, m) {
  const v = await ensureVec(M, 'vdata', 11, parseData); if (m.i < 0 || m.i >= v.n) return { ok: false, err: 'No such data segment.' };
  const d = await entryAt(M, v, parseData, m.i); return { ok: true, off: d.at, size: d.size, mode: d.mode, mem: d.mem, offset: d.offset || '' };
}

// ---------- Save As listing: WebAssembly text format style, streamed function by function ----------
export async function wasmListing(M, m, my, post, id) {
  const FC = await funcCounts(M); await ensureNames(M); const I = await ensureImports(M); const CB = await ensureCode(M);
  let total = 0; const lastFi = Math.min(FC.total, I.cnt[0] + CB.n); // a damaged file may announce far more functions than have a body: list only the bodies that exist
  post({ id: 0, t: 'listHead', text: ';; HMP executable listing (WebAssembly text style, numbers are indices)\n;; file: ' + M.fileName + '\n;; format: ' + M.fmtName + ' (version ' + M.version + ')\n;; functions: ' + FC.total + ' (' + I.cnt[0] + ' imported)\n\n' });
  for (let fi = I.cnt[0]; fi < lastFi; fi++) {
    if (my.c) { post({ id, ok: true, cancelled: true, total }); return; }
    const sig = sigText(await typeDesc(M, await funcTypeAny(M, fi))); const name = await fnName(M, fi);
    let t = '(func $' + name.replace(/\s/g, '_') + ' (;' + fi + ';) ;; ' + sig + '\n';
    const F = await scanFunction(M, fi);
    if (F.locals && F.locals.length) t += '  (local ' + F.locals.map(g => g.c + ' x ' + g.t).join(', ') + ')\n';
    const CH = 2048;
    for (let from = 0; from < F.n; from += CH) {
      const rows = await rowsOf(M, F, from, CH);
      for (const row of rows) { total++; t += '  '.repeat(Math.min(row.ind, 40)) + '  ' + row.name + (row.imm ? ' ' + row.imm : '') + (row.cmt ? '  ;; ' + row.cmt : '') + '  ;; @' + row.p.toString(16) + '\n'; }
      if (t.length > 1 << 20) { post({ id: 0, t: 'listChunk', text: t, pct: (fi - I.cnt[0]) / Math.max(1, FC.total - I.cnt[0]), secName: name }); t = ''; await new Promise(r => setTimeout(r, 0)); if (my.c) { post({ id, ok: true, cancelled: true, total }); return; } }
    }
    if (F.err) t += '  ;; ' + F.err + '\n';
    t += ')\n\n';
    post({ id: 0, t: 'listChunk', text: t, pct: (fi - I.cnt[0] + 1) / Math.max(1, FC.total - I.cnt[0]), secName: name });
    await new Promise(r => setTimeout(r, 0));
  }
  if (lastFi < FC.total) post({ id: 0, t: 'listChunk', text: ';; NOTE: the file announces ' + FC.total + ' functions but only ' + CB.n + ' function bodies could be read, so the file is damaged or cut short.\n', pct: 1 });
  post({ id, ok: true, total });
}

export const _test = { decodeIns, OPT, FD, FE, FB, FC, vtText, f32Text, f64Text, scanFunction, rowsOf };
