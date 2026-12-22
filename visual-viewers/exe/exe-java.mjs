// HMP Java class file reader (MIT). Written from the public JVM specification: JVMS chapter 4 (class file format)
// and chapter 6 (instruction set). The class is only read as data, never run. All reads go through Src windows.
import { Src } from './exe-core.mjs?v=eb1f56c6';

export const JAVA_MAX_BYTES = 256 * 1048576;
const CP_MAX = 65535, METHOD_MAX = 65535, LIST_CAP = 200, CODE_MAX = 65535;
const TAG_NAME = { 1: 'Utf8', 3: 'Integer', 4: 'Float', 5: 'Long', 6: 'Double', 7: 'Class', 8: 'String', 9: 'Fieldref', 10: 'Methodref', 11: 'InterfaceMethodref', 12: 'NameAndType', 15: 'MethodHandle', 16: 'MethodType', 17: 'Dynamic', 18: 'InvokeDynamic', 19: 'Module', 20: 'Package' };
const TAG_BYTES = { 3: 5, 4: 5, 5: 9, 6: 9, 7: 3, 8: 3, 9: 5, 10: 5, 11: 5, 12: 5, 15: 4, 16: 3, 17: 5, 18: 5, 19: 3, 20: 3 };
const KIND_WORD = { 3: 'int', 4: 'float', 5: 'long', 6: 'double', 7: 'class', 8: 'String', 9: 'Field', 10: 'Method', 11: 'InterfaceMethod', 12: 'NameAndType', 15: 'MethodHandle', 16: 'MethodType', 17: 'Dynamic', 18: 'InvokeDynamic', 19: 'Module', 20: 'Package' };
const REF_KIND = { 1: 'REF_getField', 2: 'REF_getStatic', 3: 'REF_putField', 4: 'REF_putStatic', 5: 'REF_invokeVirtual', 6: 'REF_invokeStatic', 7: 'REF_invokeSpecial', 8: 'REF_newInvokeSpecial', 9: 'REF_invokeInterface' };
export const ACC_CLASS = [[0x1, 'public'], [0x10, 'final'], [0x20, 'super'], [0x200, 'interface'], [0x400, 'abstract'], [0x1000, 'synthetic'], [0x2000, 'annotation'], [0x4000, 'enum'], [0x8000, 'module']];
export const ACC_FIELD = [[0x1, 'public'], [0x2, 'private'], [0x4, 'protected'], [0x8, 'static'], [0x10, 'final'], [0x40, 'volatile'], [0x80, 'transient'], [0x1000, 'synthetic'], [0x4000, 'enum']];
export const ACC_METHOD = [[0x1, 'public'], [0x2, 'private'], [0x4, 'protected'], [0x8, 'static'], [0x10, 'final'], [0x20, 'synchronized'], [0x40, 'bridge'], [0x80, 'varargs'], [0x100, 'native'], [0x400, 'abstract'], [0x800, 'strictfp'], [0x1000, 'synthetic']];
export const flagWords = (acc, table) => table.filter(([b]) => acc & b).map(([, w]) => w);

export function releaseName(major) {
  if (major < 45) return 'Before Java 1.1 (not a valid class version)';
  if (major > 80) return 'newer than this viewer knows';
  if (major <= 48) return 'Java 1.' + (major - 44);
  return 'Java ' + (major - 44);
}

// ---- strings -------------------------------------------------------------------------------
// Modified UTF-8 (JVMS 4.4.7) to a JS string. Invalid bytes become U+FFFD; C0 80 is U+0000; surrogates pass through.
export function mutf8Raw(b) {
  const units = new Uint16Array(b.length); let k = 0, i = 0; const n = b.length;
  while (i < n) {
    const c = b[i];
    if (c < 0x80) { units[k++] = c; i++; }
    else if ((c & 0xe0) === 0xc0 && i + 1 < n && (b[i + 1] & 0xc0) === 0x80) { units[k++] = ((c & 0x1f) << 6) | (b[i + 1] & 0x3f); i += 2; }
    else if ((c & 0xf0) === 0xe0 && i + 2 < n && (b[i + 1] & 0xc0) === 0x80 && (b[i + 2] & 0xc0) === 0x80) { units[k++] = ((c & 0x0f) << 12) | ((b[i + 1] & 0x3f) << 6) | (b[i + 2] & 0x3f); i += 3; }
    else { units[k++] = 0xfffd; i++; }
  }
  let s = ''; for (let p = 0; p < k; p += 8192) s += String.fromCharCode.apply(null, units.subarray(p, Math.min(k, p + 8192)));
  return s;
}
// Display form: control characters, lone surrogates and U+FFFD are shown as \uXXXX so nothing is hidden or injected.
export function showText(raw, max = 1500) {
  let out = '', n = 0; const L = raw.length;
  for (let i = 0; i < L && n < max; i++) {
    const c = raw.charCodeAt(i); let piece;
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < L && raw.charCodeAt(i + 1) >= 0xdc00 && raw.charCodeAt(i + 1) <= 0xdfff) { piece = raw[i] + raw[i + 1]; i++; }
    else if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0xd800 && c <= 0xdfff) || c === 0xfffd || c === 0xfffe || c === 0xffff) piece = '\\u' + c.toString(16).padStart(4, '0');
    else piece = raw[i];
    out += piece; n++;
  }
  if (raw.length > max) out += '… (' + (raw.length - max) + ' more characters)';
  return out;
}
const simpleName = n => n.slice(n.lastIndexOf('/') + 1);
const PRIM = { B: 'byte', C: 'char', D: 'double', F: 'float', I: 'int', J: 'long', S: 'short', Z: 'boolean', V: 'void' };
// Parses one field type at index i of a descriptor. Returns [javaText, nextIndex] or null.
function typeAt(d, i) {
  let dims = 0; while (d[i] === '[') { dims++; i++; if (dims > 255) return null; }
  const c = d[i]; let base;
  if (PRIM[c] && c !== 'V') { base = PRIM[c]; i++; }
  else if (c === 'L') { const e = d.indexOf(';', i); if (e < 0) return null; base = simpleName(d.slice(i + 1, e)); i = e + 1; }
  else return null;
  return [base + '[]'.repeat(dims), i];
}
// Method descriptor -> { params: [java type text], ret, ok }. Field descriptor -> { ret, ok }.
export function parseDesc(desc) {
  if (desc[0] !== '(') { const t = typeAt(desc, 0); return t && t[1] === desc.length ? { params: [], ret: t[0], ok: true } : { params: [], ret: desc, ok: false }; }
  const params = []; let i = 1;
  while (i < desc.length && desc[i] !== ')') { const t = typeAt(desc, i); if (!t) return { params, ret: desc, ok: false }; params.push(t[0]); i = t[1]; }
  if (desc[i] !== ')') return { params, ret: desc, ok: false };
  const r = desc[i + 1] === 'V' ? ['void', i + 2] : typeAt(desc, i + 1);
  if (!r || r[1] !== desc.length) return { params, ret: desc, ok: false };
  return { params, ret: r[0], ok: true };
}
export function fieldDeclText(acc, name, desc) {
  const mods = flagWords(acc, ACC_FIELD).join(' '); const p = parseDesc(desc);
  return (mods ? mods + ' ' : '') + (p.ok ? p.ret : '(bad type) ' + desc) + ' ' + name;
}
export function methodDeclText(acc, name, desc, clsSimple) {
  const p = parseDesc(desc); const mods = flagWords(acc, ACC_METHOD).filter(w => w !== 'varargs').join(' ');
  let ps = p.params.slice(); if ((acc & 0x80) && ps.length && ps[ps.length - 1].endsWith('[]')) ps[ps.length - 1] = ps[ps.length - 1].slice(0, -2) + '...';
  if (!p.ok) return (mods ? mods + ' ' : '') + name + ' ' + desc + ' (invalid descriptor)';
  const head = name === '<init>' ? (clsSimple || '<init>') : name === '<clinit>' ? '' : (p.ok ? p.ret : '?') + ' ' + name;
  if (name === '<clinit>') return (mods.includes('private') ? 'private ' : '') + 'static {}';
  return (mods ? mods + ' ' : '') + head + '(' + ps.join(', ') + ')';
}

// ---- bytecode (JVMS 6.5) --------------------------------------------------------------------
const NAMES = ('nop aconst_null iconst_m1 iconst_0 iconst_1 iconst_2 iconst_3 iconst_4 iconst_5 lconst_0 lconst_1 fconst_0 fconst_1 fconst_2 dconst_0 dconst_1 bipush sipush ldc ldc_w ldc2_w iload lload fload dload aload iload_0 iload_1 iload_2 iload_3 lload_0 lload_1 lload_2 lload_3 fload_0 fload_1 fload_2 fload_3 dload_0 dload_1 dload_2 dload_3 aload_0 aload_1 aload_2 aload_3 iaload laload faload daload aaload baload caload saload istore lstore fstore dstore astore istore_0 istore_1 istore_2 istore_3 lstore_0 lstore_1 lstore_2 lstore_3 fstore_0 fstore_1 fstore_2 fstore_3 dstore_0 dstore_1 dstore_2 dstore_3 astore_0 astore_1 astore_2 astore_3 iastore lastore fastore dastore aastore bastore castore sastore pop pop2 dup dup_x1 dup_x2 dup2 dup2_x1 dup2_x2 swap iadd ladd fadd dadd isub lsub fsub dsub imul lmul fmul dmul idiv ldiv fdiv ddiv irem lrem frem drem ineg lneg fneg dneg ishl lshl ishr lshr iushr lushr iand land ior lor ixor lxor iinc i2l i2f i2d l2i l2f l2d f2i f2l f2d d2i d2l d2f i2b i2c i2s lcmp fcmpl fcmpg dcmpl dcmpg ifeq ifne iflt ifge ifgt ifle if_icmpeq if_icmpne if_icmplt if_icmpge if_icmpgt if_icmple if_acmpeq if_acmpne goto jsr ret tableswitch lookupswitch ireturn lreturn freturn dreturn areturn return getstatic putstatic getfield putfield invokevirtual invokespecial invokestatic invokeinterface invokedynamic new newarray anewarray arraylength athrow checkcast instanceof monitorenter monitorexit wide multianewarray ifnull ifnonnull goto_w jsr_w').split(' ');
const K = { NONE: 0, BIPUSH: 1, SIPUSH: 2, LDC1: 3, LDC2: 4, LOCAL: 5, IINC: 6, BR2: 7, BR4: 8, FIELD: 9, IFACE: 10, INDY: 11, CLS: 12, NEWARR: 13, MULTI: 14, WIDE: 15, TSW: 16, LSW: 17, BAD: 18 };
const OP_NAME = new Array(256), OP_KIND = new Uint8Array(256).fill(K.BAD);
const ATYPE = { 4: 'boolean', 5: 'char', 6: 'float', 7: 'double', 8: 'byte', 9: 'short', 10: 'int', 11: 'long' };
(function initOps() {
  NAMES.forEach((n, op) => { OP_NAME[op] = n; OP_KIND[op] = K.NONE; });
  OP_KIND[0xca] = OP_KIND[0xfe] = OP_KIND[0xff] = K.BAD;
  const set = (lo, hi, k) => { for (let o = lo; o <= hi; o++) OP_KIND[o] = k; };
  set(0x10, 0x10, K.BIPUSH); set(0x11, 0x11, K.SIPUSH); set(0x12, 0x12, K.LDC1); set(0x13, 0x14, K.LDC2);
  set(0x15, 0x19, K.LOCAL); set(0x36, 0x3a, K.LOCAL); set(0xa9, 0xa9, K.LOCAL); set(0x84, 0x84, K.IINC);
  set(0x99, 0xa8, K.BR2); set(0xc6, 0xc7, K.BR2); set(0xc8, 0xc9, K.BR4); set(0xaa, 0xaa, K.TSW); set(0xab, 0xab, K.LSW);
  set(0xb2, 0xb8, K.FIELD); set(0xb9, 0xb9, K.IFACE); set(0xba, 0xba, K.INDY); set(0xbb, 0xbb, K.CLS); set(0xbd, 0xbd, K.CLS); set(0xc0, 0xc1, K.CLS);
  set(0xbc, 0xbc, K.NEWARR); set(0xc4, 0xc4, K.WIDE); set(0xc5, 0xc5, K.MULTI);
})();
// Decodes raw bytecode. Returns { ins, note }. Each instruction: pc, op, n, mn, segs ('text' | {g: targetPc} | {cp: index}), cp, lv, tg (targets), cmt, line.
export function decodeCode(u8) {
  const L = u8.length, ins = []; const dv = new DataView(u8.buffer, u8.byteOffset, L);
  const s1 = o => (u8[o] << 24) >> 24, u2 = o => (u8[o] << 8) | u8[o + 1], s2 = o => ((u8[o] << 8) | u8[o + 1]) << 16 >> 16, s4 = o => dv.getInt32(o);
  let pc = 0, note = '';
  const cut = () => { note = 'This method’s bytecode is cut short at byte ' + pc + ' (the file ends or the code is damaged).'; };
  while (pc < L) {
    const op = u8[pc]; const name = OP_NAME[op]; const kind = OP_KIND[op];
    const x = { pc, op, n: 1, mn: name || 'illegal', segs: [], cp: -1, lv: -1, tg: [], cmt: '', line: -1 };
    if (kind === K.BAD || name === undefined) { x.mn = 'bytecode'; x.segs = [String(op)]; ins.push(x); pc++; continue; }
    let n = 1;
    if (kind === K.NONE && op >= 0x1a && op <= 0x2d) x.lv = (op - 0x1a) % 4; else if (kind === K.NONE && op >= 0x3b && op <= 0x4e) x.lv = (op - 0x3b) % 4;
    if (kind === K.BIPUSH) { n = 2; if (pc + n > L) { cut(); break; } x.segs = [String(s1(pc + 1))]; }
    else if (kind === K.SIPUSH) { n = 3; if (pc + n > L) { cut(); break; } x.segs = [String(s2(pc + 1))]; }
    else if (kind === K.LDC1) { n = 2; if (pc + n > L) { cut(); break; } x.cp = u8[pc + 1]; x.segs = [{ cp: x.cp }]; }
    else if (kind === K.LDC2 || kind === K.FIELD || kind === K.CLS) { n = 3; if (pc + n > L) { cut(); break; } x.cp = u2(pc + 1); x.segs = [{ cp: x.cp }]; }
    else if (kind === K.LOCAL) { n = 2; if (pc + n > L) { cut(); break; } x.lv = u8[pc + 1]; x.segs = [String(x.lv)]; }
    else if (kind === K.IINC) { n = 3; if (pc + n > L) { cut(); break; } x.lv = u8[pc + 1]; x.segs = [String(x.lv) + ', ' + s1(pc + 2)]; }
    else if (kind === K.BR2) { n = 3; if (pc + n > L) { cut(); break; } const t = pc + s2(pc + 1); x.tg = [t]; x.segs = [{ g: t }]; }
    else if (kind === K.BR4) { n = 5; if (pc + n > L) { cut(); break; } const t = pc + s4(pc + 1); x.tg = [t]; x.segs = [{ g: t }]; }
    else if (kind === K.IFACE) { n = 5; if (pc + n > L) { cut(); break; } x.cp = u2(pc + 1); x.segs = [{ cp: x.cp }, ',  ' + u8[pc + 3]]; }
    else if (kind === K.INDY) { n = 5; if (pc + n > L) { cut(); break; } x.cp = u2(pc + 1); x.segs = [{ cp: x.cp }, ',  0']; }
    else if (kind === K.NEWARR) { n = 2; if (pc + n > L) { cut(); break; } const at = u8[pc + 1]; x.segs = [ATYPE[at] || ('unknown array type ' + at)]; }
    else if (kind === K.MULTI) { n = 4; if (pc + n > L) { cut(); break; } x.cp = u2(pc + 1); x.segs = [{ cp: x.cp }, ',  ' + u8[pc + 3]]; }
    else if (kind === K.WIDE) {
      if (pc + 2 > L) { cut(); break; }
      const op2 = u8[pc + 1];
      const wideLocal = (op2 >= 0x15 && op2 <= 0x19) || (op2 >= 0x36 && op2 <= 0x3a) || op2 === 0xa9;
      if (wideLocal) { n = 4; if (pc + n > L) { cut(); break; } x.lv = u2(pc + 2); x.mn = OP_NAME[op2] + '_w'; x.segs = [String(x.lv)]; }
      else if (op2 === 0x84) { n = 6; if (pc + n > L) { cut(); break; } x.lv = u2(pc + 2); x.mn = 'iinc_w'; x.segs = [x.lv + ', ' + s2(pc + 4)]; }
      else { x.mn = 'bytecode'; x.segs = [String(op)]; ins.push(x); pc++; continue; }
    }
    else if (kind === K.TSW || kind === K.LSW) {
      const pad = (4 - ((pc + 1) & 3)) & 3, base = pc + 1 + pad;
      if (base + 4 > L) { cut(); break; }
      const d = s4(base);
      if (kind === K.TSW) {
        if (base + 12 > L) { cut(); break; }
        const lo = s4(base + 4), hi = s4(base + 8);
        if (hi < lo) { x.segs = ['(invalid range)']; n = 1 + pad + 12; }
        else {
          const cnt = hi - lo + 1; n = 1 + pad + 12 + 4 * cnt;
          if (pc + n > L) { cut(); break; }
          x.tg.push(pc + d); x.segs.push('{ ');
          for (let i = 0; i < cnt; i++) { const t = pc + s4(base + 12 + 4 * i); x.tg.push(t); if (i < 64) x.segs.push((lo + i) + ': ', { g: t }, ', '); }
          if (cnt > 64) x.segs.push('... ' + (cnt - 64) + ' more, ');
          x.segs.push('default: ', { g: pc + d }, ' }');
        }
      } else {
        if (base + 8 > L) { cut(); break; }
        const np = s4(base + 4);
        if (np < 0) { x.segs = ['(invalid count)']; n = 1 + pad + 8; }
        else {
          n = 1 + pad + 8 + 8 * np;
          if (pc + n > L) { cut(); break; }
          x.tg.push(pc + d); x.segs.push('{ ');
          for (let i = 0; i < np; i++) { const o = base + 8 + 8 * i; const t = pc + s4(o + 4); x.tg.push(t); if (i < 64) x.segs.push(s4(o) + ': ', { g: t }, ', '); }
          if (np > 64) x.segs.push('... ' + (np - 64) + ' more, ');
          x.segs.push('default: ', { g: pc + d }, ' }');
        }
      }
    }
    else { n = 1; if (pc + n > L) { cut(); break; } }
    x.n = n; ins.push(x); pc += n;
  }
  return { ins, note };
}

// ---- class model ----------------------------------------------------------------------------
class Cut extends Error { constructor(at, what) { super(what || 'cut short'); this.at = at; } }
const fmtFloat = v => Number.isNaN(v) ? 'NaN' : !Number.isFinite(v) ? (v > 0 ? 'Infinity' : '-Infinity') : (Number.isInteger(v) && Math.abs(v) < 1e7 ? v.toFixed(1) : String(v));
const u32of = (h, o) => ((h[o] << 24) >>> 0) + ((h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]);

export class JavaClass {
  constructor(src, size, name) {
    Object.assign(this, { src, size, name: name || '', major: 0, minor: 0, cnt: 0, cpOff: null, cpTag: null, cpEnd: 10, acc: 0, thisIdx: 0, superIdx: 0, nIf: 0, ifOff: 0, fields: null, methods: null, classAttr: null, damage: null, badMagic: false, tooBig: false, stage: 'the file start', parsedCp: 0 });
    this._utf = new Map(); this._body = new Map(); this._bodyIns = 0; this._cls = null; this.fields = null; this.methods = null;
    this._decl = new Map(); this._sorted = null; this._R = null; this._P = null; this._exp = null; this._counted = false; this._cpFilter = new Map(); this._memFilter = new Map();
  }
  static async open(src, size, name) {
    const J = new JavaClass(src, size, name);
    try { await J.parse(); } catch (e) { J.fail(e); }
    return J;
  }
  fail(e) {
    if (!this.damage) this.damage = { after: this.stage, at: e && e.at != null ? e.at : -1 };
  }
  damageText() {
    if (this.badMagic) return 'This file does not start with the Java class signature (CA FE BA BE), so it is not a Java class. Its bytes can be read with Hex | Code split on the Code tab.';
    if (this.tooBig) return 'This class file is larger than 256 MB, so its contents are not parsed. Its bytes can still be read with Hex | Code split on the Code tab.';
    if (this.damage) return 'This class file is damaged or cut short while reading ' + this.damage.after + '. Everything read before that point is shown.';
    return '';
  }
  async bytes(off, n) {
    if (off < 0 || n < 0 || off + n > this.size) throw new Cut(off);
    const u = await this.src.read(off, n); if (u.length !== n) throw new Cut(off); return u;
  }
  async u1(o) { return (await this.bytes(o, 1))[0]; }
  async u2(o) { const u = await this.bytes(o, 2); return (u[0] << 8) | u[1]; }
  async u4(o) { return u32of(await this.bytes(o, 4), 0); }
  async s4(o) { const u = await this.bytes(o, 4); return (u[0] << 24) | (u[1] << 16) | (u[2] << 8) | u[3]; }

  async parse() {
    this.stage = 'the magic number and version';
    const head = await this.src.read(0, 10);
    if (head.length < 4 || head[0] !== 0xca || head[1] !== 0xfe || head[2] !== 0xba || head[3] !== 0xbe) { this.badMagic = true; return; }
    if (head.length >= 8) { this.minor = (head[4] << 8) | head[5]; this.major = (head[6] << 8) | head[7]; }
    if (this.size > JAVA_MAX_BYTES) { this.tooBig = true; return; }
    if (this.size < 10) throw new Cut(0, 'short');
    this.stage = 'the constant pool';
    this.stage = 'the constant pool count';
    const n = await this.u2(8); this.cnt = n;
    if (n === 0) throw new Cut(8, 'empty pool');
    this.stage = 'the constant pool';
    this.cpOff = new Uint32Array(Math.max(1, n)); this.cpTag = new Uint8Array(Math.max(1, n));
    let off = 10;
    try {
      for (let i = 1; i < n; i++) {
        const t = await this.u1(off);
        let total;
        if (t === 1) total = 3 + (await this.u2(off + 1)); else total = TAG_BYTES[t];
        if (!total) throw new Cut(off, 'unknown constant tag');
        if (off + total > this.size) throw new Cut(off);
        this.cpOff[i] = off; this.cpTag[i] = t; off += total;
        this.parsedCp = i;
        if (t === 5 || t === 6) { if (i + 1 >= n) throw new Cut(off, 'long slot'); i++; this.cpOff[i] = this.cpOff[i - 1]; }
      }
    } catch (e) { this.fail(e); this.cpEnd = off; return; }
    this.cpEnd = off;
    this.stage = 'the class header';
    const hd = await this.bytes(off, 8);
    this.acc = (hd[0] << 8) | hd[1]; this.thisIdx = (hd[2] << 8) | hd[3]; this.superIdx = (hd[4] << 8) | hd[5]; this.nIf = (hd[6] << 8) | hd[7];
    this.ifOff = off + 8; off = this.ifOff + 2 * this.nIf;
    if (off > this.size) throw new Cut(off);
    this.stage = 'the field list';
    const fl = await this.walkMembers(off, false); if (this.damage) { this.fields = fl; return; }
    this.fields = fl; off = fl.end;
    this.stage = 'the method list';
    const ml = await this.walkMembers(off, true); this.methods = ml; if (this.damage) return;
    off = ml.end;
    this.stage = 'the class attributes';
    const ca = await this.u2(off); this.classAttr = await this.attrTable(off + 2, ca);
  }
  async walkMembers(o, isMethod) {
    const n = await this.u2(o); o += 2;
    const C = { n, off: new Uint32Array(n), acc: new Uint16Array(n), name: new Uint16Array(n), desc: new Uint16Array(n), attrN: new Uint16Array(n), codeAttr: isMethod ? new Uint32Array(n) : null, codeOff: isMethod ? new Uint32Array(n) : null, codeLen: isMethod ? new Uint32Array(n) : null, end: o };
    let k = 0;
    try {
      for (; k < n; k++) {
        const h = await this.bytes(o, 8);
        C.off[k] = o; C.acc[k] = (h[0] << 8) | h[1]; C.name[k] = (h[2] << 8) | h[3]; C.desc[k] = (h[4] << 8) | h[5]; const ac = (h[6] << 8) | h[7]; C.attrN[k] = ac;
        let q = o + 8;
        for (let a = 0; a < ac; a++) {
          const ah = await this.bytes(q, 6); const alen = u32of(ah, 2); const nm = (ah[0] << 8) | ah[1];
          if (q + 6 + alen > this.size) throw new Cut(q);
          if (isMethod && C.codeAttr[k] === 0 && (await this.utf(nm)) === 'Code') {
            C.codeAttr[k] = q; C.codeOff[k] = q + 14;
            let cl = await this.u4(q + 10); const room = alen - 8; if (cl > room) cl = Math.max(0, room);
            C.codeLen[k] = cl;
          }
          q += 6 + alen;
        }
        o = q;
      }
    } catch (e) { C.n = k; this.fail(e); }
    C.end = o;
    if (k < n) { const cut = new Uint32Array(0); void cut; C.off = C.off.subarray(0, k); C.acc = C.acc.subarray(0, k); C.name = C.name.subarray(0, k); C.desc = C.desc.subarray(0, k); C.attrN = C.attrN.subarray(0, k); if (C.codeAttr) { C.codeAttr = C.codeAttr.subarray(0, k); C.codeOff = C.codeOff.subarray(0, k); C.codeLen = C.codeLen.subarray(0, k); } }
    return C;
  }
  // Reads n attributes starting at o (no count prefix). Returns typed columns.
  async attrTable(o, n) {
    const T = { n, off: new Uint32Array(n), name: new Uint16Array(n), len: new Uint32Array(n) }; let p = o;
    for (let k = 0; k < n; k++) { const h = await this.bytes(p, 6); T.off[k] = p; T.name[k] = (h[0] << 8) | h[1]; T.len[k] = u32of(h, 2); if (p + 6 + T.len[k] > this.size) throw new Cut(p); p += 6 + T.len[k]; }
    T.end = p; return T;
  }
  async utf(i) {
    if (!(i > 0 && i < this.cnt) || this.cpTag[i] !== 1) return null;
    const c = this._utf.get(i); if (c !== undefined) return c;
    const o = this.cpOff[i]; const L = await this.u2(o + 1); const s = mutf8Raw(await this.bytes(o + 3, L));
    if (this._utf.size > 8192) this._utf.clear(); this._utf.set(i, s); return s;
  }
  async entry(i) {
    if (!(i > 0 && i < this.cnt) || !this.cpTag[i]) return null;
    const t = this.cpTag[i], o = this.cpOff[i];
    if (t === 1) return { t };
    if (t === 3) return { t, v: await this.s4(o + 1) };
    if (t === 4) { const u = await this.bytes(o + 1, 4); return { t, v: new DataView(u.buffer, u.byteOffset, 4).getFloat32(0) }; }
    if (t === 5) { const u = await this.bytes(o + 1, 8); return { t, v: new DataView(u.buffer, u.byteOffset, 8).getBigInt64(0) }; }
    if (t === 6) { const u = await this.bytes(o + 1, 8); return { t, v: new DataView(u.buffer, u.byteOffset, 8).getFloat64(0) }; }
    if (t === 15) return { t, a: await this.u1(o + 1), b: await this.u2(o + 2) };
    if (t === 9 || t === 10 || t === 11 || t === 12 || t === 17 || t === 18) return { t, a: await this.u2(o + 1), b: await this.u2(o + 3) };
    return { t, a: await this.u2(o + 1) };
  }
  async className(i) { const e = await this.entry(i); if (!e || e.t !== 7) return '<invalid #' + i + '>'; return (await this.utf(e.a)) ?? '<invalid name>'; }
  async nat(i) { const e = await this.entry(i); if (!e || e.t !== 12) return { name: '<invalid>', desc: '' }; return { name: (await this.utf(e.a)) ?? '<invalid>', desc: (await this.utf(e.b)) ?? '' }; }
  // Plain resolved text for the constant pool table (raw, to be passed through showText).
  async refText(i) {
    const e = await this.entry(i); if (!e) return '<invalid #' + i + '>';
    switch (e.t) {
      case 1: return (await this.utf(i)) ?? '';
      case 3: return String(e.v);
      case 4: return fmtFloat(e.v) + 'f';
      case 5: return String(e.v) + 'L';
      case 6: return fmtFloat(e.v) + 'd';
      case 7: case 19: case 20: return (await this.utf(e.a)) ?? '<invalid name>';
      case 8: return '"' + (await this.utf(e.a)) + '"';
      case 9: case 10: case 11: { const c = await this.className(e.a); const nt = await this.nat(e.b); return c + '.' + nt.name + ':' + nt.desc; }
      case 12: { const nt = await this.nat(i); return nt.name + ':' + nt.desc; }
      case 15: { // JVMS 4.4.8: the reference must be a field/method ref; anything else (a handle pointing at itself) would recurse forever
        const t2 = await this.entry(e.b); return (REF_KIND[e.a] || 'kind ' + e.a) + ' ' + (t2 && t2.t >= 9 && t2.t <= 11 ? await this.refText(e.b) : '<invalid #' + e.b + '>'); }
      case 16: return (await this.utf(e.a)) ?? '';
      case 17: case 18: { const nt = await this.nat(e.b); return '#' + e.a + ':' + nt.name + ':' + nt.desc; }
      default: return '?';
    }
  }
  // javap-style operand comment: "Method java/io/PrintStream.println:(Ljava/lang/String;)V".
  async cpComment(i) {
    const e = await this.entry(i); if (!e) return '<invalid #' + i + '>';
    const w = KIND_WORD[e.t] || ('#' + i);
    if (e.t === 7) { const n = await this.utf(e.a); return 'class ' + (n && n[0] === '[' ? '"' + n + '"' : n); }
    if (e.t === 8) return 'String ' + (await this.refText(i)).slice(1, -1);
    if (e.t === 17 || e.t === 18) return w + ' ' + await this.refText(i);
    return w + ' ' + await this.refText(i);
  }
  async cpRefs(i) {
    const e = await this.entry(i); if (!e) return [];
    if (e.t === 7 || e.t === 8 || e.t === 16 || e.t === 19 || e.t === 20) return [e.a];
    if (e.t === 9 || e.t === 10 || e.t === 11 || e.t === 12) return [e.a, e.b];
    if (e.t === 15) return [e.b];
    if (e.t === 17 || e.t === 18) return [e.b];
    return [];
  }
  // One constant pool row for the table: { i, tag, tname, text, refs }.
  async cpRow(i) {
    if (!(i > 0 && i < this.cnt)) return null;
    if (i > this.parsedCp) return { i, tag: 0, tname: '(cut short)', text: '', refs: [] };
    const t = this.cpTag[i];
    if (!t) return { i, tag: 0, tname: '(second slot of a Long or Double)', text: '', refs: [] };
    return { i, tag: t, tname: TAG_NAME[t] || ('unknown tag ' + t), text: showText(await this.refText(i)), refs: await this.cpRefs(i) };
  }
  // Member row: name, descriptor and Java declaration.
  async memberRow(kind, k) {
    const M = kind === 'field' ? this.fields : this.methods; const acc = M.acc[k];
    const name = (await this.utf(M.name[k])) ?? '<invalid name>', desc = (await this.utf(M.desc[k])) ?? '<invalid descriptor>';
    const cls = await this.thisSimple();
    const decl = kind === 'field' ? fieldDeclText(acc, name, desc) : methodDeclText(acc, name, desc, cls);
    const row = { i: k, acc, flags: flagWords(acc, kind === 'field' ? ACC_FIELD : ACC_METHOD).join(' '), name: showText(name), desc: showText(desc), decl: showText(decl), attrs: M.attrN[k] };
    if (kind === 'method') { row.hasCode = !!M.codeAttr[k]; row.codeLen = M.codeLen && M.codeLen[k] ? M.codeLen[k] : 0; }
    return row;
  }
  async thisSimple() { if (this._thisS === undefined) this._thisS = simpleName(await this.className(this.thisIdx)); return this._thisS; }
  async memberDecl(m) {
    let d = this._decl.get(m); if (d) return d;
    const r = await this.memberRow('method', m); d = r.decl; if (this._decl.size > 4000) this._decl.clear(); this._decl.set(m, d); return d;
  }
  get nM() { return this.methods ? this.methods.n : (this.methods ? this.methods.n : 0); }
  get fieldCount() { return this.fields ? this.fields.n : 0; }
  get methodCount() { return this.methods ? this.methods.n : 0; }

  // ---- class summary (Class tab) ----
  async classInfo() {
    if (this._cls) return this._cls;
    const I = { version: this.major + '.' + this.minor, major: this.major, minor: this.minor, release: releaseName(this.major), preview: this.minor === 0xffff, flags: flagWords(this.acc, ACC_CLASS), acc: this.acc, cpCount: this.cnt, nIfaces: this.nIf, nFields: this.fieldCount, nMethods: this.methodCount, damage: this.damageText(), attrs: [], deprecated: false, synthetic: !!(this.acc & 0x1000), sourceFile: '', signature: '', inner: [], innerN: 0, nest: '', nestMembers: [], nestMembersN: 0, permitted: [], permittedN: 0, enclosing: '', record: [], recordN: 0, module: null, annotations: [], annotationsN: 0, bootstrapN: 0 };
    if (this.badMagic || this.tooBig || !this.cnt) { this._cls = I; return I; }
    I.thisName = await this.safe(() => this.className(this.thisIdx)); I.superName = this.superIdx ? await this.safe(() => this.className(this.superIdx)) : '(none)';
    I.ifaces = []; for (let k = 0; k < Math.min(this.nIf, LIST_CAP); k++) I.ifaces.push(await this.safe(async () => this.className(await this.u2(this.ifOff + 2 * k))));
    if (!this.classAttr) { this._cls = I; return I; }
    const T = this.classAttr; I.attrs = [];
    for (let k = 0; k < T.n && k < 65535; k++) {
      const nm = (await this.utf(T.name[k])) ?? '?'; const info = T.off[k] + 6;
      if (k < LIST_CAP) I.attrs.push({ name: showText(nm), len: T.len[k], off: T.off[k] });
      await this.safe(async () => {
        if (nm === 'SourceFile') I.sourceFile = showText((await this.utf(await this.u2(info))) ?? '');
        else if (nm === 'Signature') I.signature = showText((await this.utf(await this.u2(info))) ?? '');
        else if (nm === 'Deprecated') I.deprecated = true;
        else if (nm === 'InnerClasses') { const c = await this.u2(info); I.innerN = c; for (let j = 0; j < Math.min(c, LIST_CAP); j++) { const b = await this.bytes(info + 2 + 8 * j, 8); const inner = await this.safe(() => this.className((b[0] << 8) | b[1]), '?'); const outer = (b[2] << 8 | b[3]) ? await this.safe(() => this.className((b[2] << 8) | b[3]), '?') : '-'; const innerName = (b[4] << 8 | b[5]) ? (await this.utf(((b[4] << 8) | b[5]))) : '(anonymous)'; I.inner.push({ inner: showText(inner), outer: showText(outer), name: showText(innerName ?? ''), flags: flagWords((b[6] << 8) | b[7], ACC_CLASS).join(' ') }); } }
        else if (nm === 'EnclosingMethod') { const c = await this.u2(info); I.enclosing = (await this.safe(() => this.className(c), '?')); const m = await this.u2(info + 2); if (m) { const nt = await this.nat(m); I.enclosing += ' .' + nt.name + ':' + nt.desc; } I.enclosing = showText(I.enclosing); }
        else if (nm === 'NestHost') I.nest = showText(await this.className(await this.u2(info)));
        else if (nm === 'NestMembers' || nm === 'PermittedSubclasses') { const c = await this.u2(info); const key = nm === 'NestMembers' ? 'nestMembers' : 'permitted'; I[key + 'N'] = c; for (let j = 0; j < Math.min(c, LIST_CAP); j++) I[key].push(showText(await this.safe(async () => this.className(await this.u2(info + 2 + 2 * j)), '?'))); }
        else if (nm === 'Record') { const c = await this.u2(info); I.recordN = c; let p = info + 2; for (let j = 0; j < c; j++) { const nmI = await this.u2(p), dI = await this.u2(p + 2), ac = await this.u2(p + 4); let q = p + 6; for (let a = 0; a < ac; a++) { const L = await this.u4(q + 2); q += 6 + L; } if (j < LIST_CAP) I.record.push({ name: showText((await this.utf(nmI)) ?? '?'), type: showText(simpleDescText(await this.utf(dI))) }); p = q; } }
        else if (nm === 'Module') I.module = await this.moduleInfo(info);
        else if (nm === 'BootstrapMethods') I.bootstrapN = await this.u2(info);
        else if (nm === 'RuntimeVisibleAnnotations' || nm === 'RuntimeInvisibleAnnotations') { const c = await this.u2(info); if (nm === 'RuntimeVisibleAnnotations') { I.annotationsN = c; let p = info + 2; for (let j = 0; j < c; j++) { const a = await this.annotation(p, 0); if (I.annotations.length < LIST_CAP) I.annotations.push(showText(a.text)); p = a.end; } } }
      }, null);
    }
    this._cls = I; return I;
  }
  async safe(fn, dflt = '(unreadable)') { try { return await fn(); } catch (e) { return dflt; } }
  async moduleInfo(info) {
    const name = await this.safe(async () => this.refText(await this.u2(info)), '?');
    const flags = await this.u2(info + 2), ver = await this.u2(info + 4);
    const M = { name: showText(name), flags, version: ver ? showText((await this.utf(ver)) ?? '') : '(none)', requires: 0, exports: 0, opens: 0, uses: 0, provides: 0 };
    let p = info + 6;
    const req = await this.u2(p); M.requires = req; p += 2 + 6 * req;
    const exp = await this.u2(p); M.exports = exp; p += 2; for (let j = 0; j < exp; j++) { const to = await this.u2(p + 4); p += 6 + 2 * to; }
    const op = await this.u2(p); M.opens = op; p += 2; for (let j = 0; j < op; j++) { const to = await this.u2(p + 4); p += 6 + 2 * to; }
    M.uses = await this.u2(p); p += 2 + 2 * M.uses;
    M.provides = await this.u2(p);
    return M;
  }
  async annotation(o, depth) {
    if (depth > 8) throw new Cut(o, 'annotation nesting');
    const ti = await this.u2(o); const td = (await this.utf(ti)) ?? '?'; const np = await this.u2(o + 2); let p = o + 4; const parts = [];
    for (let k = 0; k < np; k++) { const ni = await this.u2(p); const nm = (await this.utf(ni)) ?? '?'; const ev = await this.elementValue(p + 2, depth + 1); if (parts.length < 16) parts.push(showText(nm) + ' = ' + ev.text); p = ev.end; }
    const tn = simpleDescText(td);
    return { text: '@' + tn + (parts.length ? '(' + parts.join(', ') + (np > 16 ? ', ...' : '') + ')' : ''), end: p };
  }
  async elementValue(o, depth) {
    if (depth > 8) throw new Cut(o, 'element nesting');
    const tag = String.fromCharCode(await this.u1(o)); const p = o + 1;
    if ('BCDFIJSZs'.includes(tag)) {
      const ci = await this.u2(p); const e = await this.entry(ci);
      let text;
      if (tag === 's') text = '"' + showText((await this.utf(ci)) ?? '', 300) + '"';
      else if (!e) text = '?';
      else if (tag === 'Z') text = e.v ? 'true' : 'false';
      else if (tag === 'C') text = "'" + showText(String.fromCharCode(e.v & 0xffff), 4) + "'";
      else text = String(e.v);
      return { text, end: p + 2 };
    }
    if (tag === 'e') { const tn = await this.u2(p), cn = await this.u2(p + 2); return { text: showText(simpleDescText(await this.utf(tn))) + '.' + showText((await this.utf(cn)) ?? '?'), end: p + 4 }; }
    if (tag === 'c') { const ci = await this.u2(p); return { text: showText(simpleDescText(await this.utf(ci))) + '.class', end: p + 2 }; }
    if (tag === '@') { const a = await this.annotation(p, depth + 1); return { text: a.text, end: a.end }; }
    if (tag === '[') { const nv = await this.u2(p); let q = p + 2; const items = []; for (let k = 0; k < nv; k++) { const ev = await this.elementValue(q, depth + 1); if (items.length < 16) items.push(ev.text); q = ev.end; } return { text: '{' + items.join(', ') + (nv > 16 ? ', ...' : '') + '}', end: q }; }
    throw new Cut(o, 'element tag');
  }
  // ---- member details (Methods tab, selected method) ----
  async memberAttrs(kind, k, limit = 200) {
    const M = kind === 'field' ? this.fields : kind === 'method' ? this.methods : null;
    const T = await this.attrTable(M.off[k] + 8, M.attrN[k]);
    const out = [];
    for (let j = 0; j < Math.min(T.n, limit); j++) out.push({ name: showText((await this.utf(T.name[j])) ?? '?'), len: T.len[j], off: T.off[j] });
    return { total: T.n, rows: out, table: T };
  }
  // ---- Code: per method shape, body and row generation ----
  // Shape: decoded instructions + note + exception count. Used by both the counter and the body builder.
  async shape(m) {
    const M = this.methods;
    if (!M.codeAttr[m]) return { ins: [], note: 'This method has no code: it is abstract or native.', exN: 0, exOff: 0, cl: 0, co: 0, stack: 0, locals: 0 };
    const co = M.codeOff[m], cl = M.codeLen[m];
    const u = cl ? await this.src.read(co, cl) : new Uint8Array(0);
    const d = decodeCode(u);
    let note = d.note;
    if (cl === 0) note = 'This method has an empty code block.';
    if (u.length < cl) note = 'This method’s code is cut short by the end of the file.';
    let exN = 0; const exOff = co + cl;
    try { exN = await this.u2(exOff); } catch (e) { exN = 0; note = note || 'The exception table is cut short.'; }
    const ca = M.codeAttr[m]; let stack = 0, locals = 0;
    try { stack = await this.u2(ca + 6); locals = await this.u2(ca + 8); } catch (e) { }
    return { ins: d.ins, note, exN, exOff, cl, co, stack, locals };
  }
  async countRows(m) {
    const s = await this.shape(m); return 1 + s.ins.length + (s.note ? 1 : 0) + (s.exN ? 1 + s.exN : 0) + 1;
  }
  // Full body: instructions with comments, line numbers, local names, exception entries, and Code sub-attributes.
  async body(m) {
    const hit = this._body.get(m); if (hit) { this._body.delete(m); this._body.set(m, hit); return hit; }
    const s = await this.shape(m); const B = { ins: s.ins, note: s.note, ex: [], stack: s.stack, locals: s.locals, cl: s.cl, lnt: null, lvt: null, meta: [] };
    for (const x of s.ins) if (x.cp > 0) x.cmt = await this.safe(() => this.cpComment(x.cp), '');
    try {
      for (let j = 0; j < s.exN && j < CODE_MAX; j++) { const o = s.exOff + 2 + 8 * j; const st = await this.u2(o), en = await this.u2(o + 2), h = await this.u2(o + 4), t = await this.u2(o + 6); B.ex.push({ s: st, e: en, h, t: t ? await this.safe(() => this.className(t), '?') : 'any' }); }
      const subO = s.exOff + 2 + 8 * s.exN; const ac = await this.u2(subO); const T = await this.attrTable(subO + 2, ac);
      for (let j = 0; j < T.n; j++) {
        const nm = (await this.utf(T.name[j])) ?? ''; const info = T.off[j] + 6; B.meta.push({ name: nm, len: T.len[j] });
        if (nm === 'LineNumberTable') { const c = await this.u2(info); B.lnt = new Map(); for (let q = 0; q < c; q++) { const pcv = await this.u2(info + 2 + 4 * q), ln = await this.u2(info + 4 + 4 * q); if (!B.lnt.has(pcv)) B.lnt.set(pcv, ln); } B.lntN = c; }
        if (nm === 'LocalVariableTable') { const c = await this.u2(info); B.lvt = new Map(); B.lvtN = c; for (let q = 0; q < c; q++) { const o = info + 2 + 10 * q; const st = await this.u2(o), ln = await this.u2(o + 2), ni = await this.u2(o + 4), ix = await this.u2(o + 8); const e = { s: st, l: ln, name: (await this.utf(ni)) ?? '?', idx: ix }; if (!B.lvt.has(ix)) B.lvt.set(ix, []); B.lvt.get(ix).push(e); } }
        if (nm === 'StackMapTable') B.smt = await this.frameCounts(info, T.len[j]);
      }
    } catch (e) { B.note = B.note || 'Some code details are cut short.'; }
    for (const x of s.ins) {
      if (B.lnt) { const ln = B.lnt.get(x.pc); if (ln !== undefined) x.line = ln; }
      if (x.lv >= 0 && B.lvt && B.lvt.has(x.lv)) { const hit2 = B.lvt.get(x.lv).find(e => x.pc >= e.s && x.pc < e.s + e.l) || null; if (hit2) x.cmt = showText(hit2.name); }
    }
    this._body.set(m, B); this._bodyIns += s.ins.length;
    while (this._bodyIns > 200000 && this._body.size > 1) { const k = this._body.keys().next().value; this._bodyIns -= this._body.get(k).ins.length; this._body.delete(k); }
    return B;
  }
  async frameCounts(info, len) {
    const c = { same: 0, same1: 0, same1x: 0, chop: 0, sameX: 0, append: 0, full: 0, total: 0 };
    const n = await this.u2(info); let p = info + 2;
    const vt = async q => { const t = await this.u1(q); if (t === 7 || t === 8) return 3; return 1; };
    for (let k = 0; k < n; k++) {
      const ft = await this.u1(p); p += 1; c.total++;
      if (ft <= 63) c.same++;
      else if (ft <= 127) { c.same1++; p += await vt(p); }
      else if (ft === 247) { c.same1x++; p += 2 + await vt(p + 2); }
      else if (ft >= 248 && ft <= 250) { c.chop++; p += 2; }
      else if (ft === 251) { c.sameX++; p += 2; }
      else if (ft >= 252 && ft <= 254) { c.append++; p += 2; for (let j = 0; j < ft - 251; j++) p += await vt(p); }
      else if (ft === 255) { c.full++; p += 2; let nl = await this.u2(p); p += 2; for (let j = 0; j < nl; j++) p += await vt(p); let ns = await this.u2(p); p += 2; for (let j = 0; j < ns; j++) p += await vt(p); }
      else throw new Cut(p, 'frame type');
    }
    return c;
  }
  // Counts exact row numbers for all methods (fold layout). Calls progress(pct) between chunks.
  async ensureCounts(progress) {
    if (this._counted) return;
    const M = this.nM; this._R = new Uint32Array(M); this._exp = this._exp || new Uint8Array(M);
    for (let m = 0; m < M; m++) {
      this._R[m] = await this.countRows(m);
      if (m % 256 === 255) { if (progress) progress(m / M); await new Promise(r => setTimeout(r, 0)); }
    }
    this._counted = true; this.relayout();
  }
  relayout() {
    const M = this.nM; const P = new Float64Array(M + 1);
    for (let m = 0; m < M; m++) P[m + 1] = P[m] + (this._exp[m] ? this._R[m] : 1);
    this._P = P;
  }
  totalRows() { return this._P ? this._P[this.nM] : 0; }
  // Row list for one method in the listing (header, instructions, notes, exception table, blank line).
  async methodRows(m, expanded) {
    const hdr = { k: 'h', m, open: expanded ? 1 : 0, t: await this.memberDecl(m), s: '' };
    if (!expanded) return [hdr];
    const B = await this.body(m); const rows = [];
    hdr.s = this.methods.codeAttr[m] ? 'stack ' + B.stack + ', locals ' + B.locals + ', ' + B.cl + ' bytes' : 'no code';
    rows.push(hdr);
    for (const x of B.ins) rows.push({ k: 'i', m, pc: x.pc, off: this.methods.codeOff[m] + x.pc, n: x.n, mn: x.mn, segs: x.segs, c: showText(x.cmt || ''), line: x.line, tg: x.tg });
    if (B.note) rows.push({ k: 'n', m, t: B.note });
    if (B.ex.length) { rows.push({ k: 'n', m, t: 'Exception table:' }); for (const e of B.ex) rows.push({ k: 'x', m, from: e.s, to: e.e, go: e.h, t: 'from ' + e.s + ' to ' + e.e + ' target ' + e.h + ' type ' + showText(e.t) }); }
    rows.push({ k: 'b', m });
    return rows;
  }
  async windowRows(from, count) {
    await this.ensureCounts(null);
    const M = this.nM, P = this._P, total = P[M]; const out = [];
    if (from >= total || count <= 0) return { total, rows: out };
    let lo = 0, hi = M - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (P[mid] <= from) lo = mid; else hi = mid - 1; }
    let m = lo, r = from;
    while (out.length < count && m < M) {
      const exp = this._exp[m] === 1; const rows = await this.methodRows(m, exp);
      const base = P[m]; const start = r - base;
      for (let j = start; j < rows.length && out.length < count; j++) out.push(rows[j]);
      r = P[m + 1]; m++;
    }
    return { total, rows: out };
  }
  async fold(all, m, on) {
    await this.ensureCounts(null);
    if (all !== undefined) this._exp.fill(all ? 1 : 0);
    else if (m !== undefined) this._exp[m] = on ? 1 : 0;
    this.relayout();
    return { total: this.totalRows(), row: m !== undefined ? this._P[m] : 0 };
  }
  async locate(off) {
    const M = this.methods; if (!M) return { kind: 'other', text: 'This part of the file is not a constant pool entry or a method body.' };
    if (off >= 10 && off < this.cpEnd && this.cnt) {
      let lo = 1, hi = Math.max(1, this.parsedCp); while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.cpOff[mid] <= off) lo = mid; else hi = mid - 1; }
      if (this.cpTag[lo] === 0 && lo > 1) lo--;
      return { kind: 'cp', i: lo };
    }
    if (!this._sorted) { const idx = []; for (let m = 0; m < M.n; m++) if (M.codeAttr[m]) idx.push(m); this._sorted = idx.sort((a, b) => M.codeOff[a] - M.codeOff[b]); }
    const S = this._sorted; let lo = 0, hi = S.length - 1, hitM = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; const m = S[mid]; if (M.codeOff[m] <= off) { if (off < M.codeOff[m] + M.codeLen[m]) { hitM = m; break; } lo = mid + 1; } else hi = mid - 1; }
    if (hitM < 0) return { kind: 'other', text: 'This part of the file is part of the class header or the member tables.' };
    await this.ensureCounts(null);
    const B = await this.body(hitM); const rel = off - M.codeOff[hitM];
    let a = 0, b = B.ins.length - 1, pos = -1; while (a <= b) { const mid = (a + b) >> 1; if (B.ins[mid].pc <= rel) { pos = mid; a = mid + 1; } else b = mid - 1; }
    if (pos < 0) return { kind: 'other', text: 'This part of the file is the code of a method.' };
    if (this._exp[hitM] !== 1) { this._exp[hitM] = 1; this.relayout(); }
    return { kind: 'insn', m: hitM, row: this._P[hitM] + 1 + pos, pc: B.ins[pos].pc, off: M.codeOff[hitM] + B.ins[pos].pc, n: B.ins[pos].n };
  }
  async gotoPc(m, pc) {
    await this.ensureCounts(null);
    const B = await this.body(m); let a = 0, b = B.ins.length - 1, pos = -1; while (a <= b) { const mid = (a + b) >> 1; if (B.ins[mid].pc === pc) { pos = mid; break; } if (B.ins[mid].pc < pc) a = mid + 1; else b = mid - 1; }
    if (pos < 0) return { row: -1 };
    if (this._exp[m] !== 1) { this._exp[m] = 1; this.relayout(); }
    return { row: this._P[m] + 1 + pos };
  }
}

// Display helper for a descriptor-like string holding a class name: "Ljava/lang/Deprecated;" -> "Deprecated".
export function simpleDescText(d) {
  if (!d) return '?';
  const p = typeAt(d, 0); if (p && p[1] === d.length) return p[0];
  return d;
}
export function javaWanted(head, name, size) {
  if (/\.class$/i.test(name || '')) return true;
  if (!(head.length >= 8 && head[0] === 0xca && head[1] === 0xfe && head[2] === 0xba && head[3] === 0xbe && size >= 10)) return false;
  const minor = (head[4] << 8) | head[5], major = (head[6] << 8) | head[7];
  return (minor === 0 || minor === 0xffff) && major >= 45 && major <= 80;
}
export async function openJava(file, name) {
  const src = new Src(file); return JavaClass.open(src, file.size, name);
}
// Summary rows for the top bar and the Summary table of the worker.
export function javaInfoRows(J) {
  if (J.badMagic) return [['Format', 'Not a Java class (bad signature)']];
  const rows = [['Format', 'Java class file'], ['Version', J.major + '.' + J.minor + ' (' + releaseName(J.major) + ')' + (J.minor === 0xffff ? ' with preview features' : '')]];
  if (!J.tooBig) rows.push(['Constant pool', (J.cnt ? J.cnt - 1 : 0) + ' entries'], ['Fields', String(J.fieldCount)], ['Methods', String(J.methodCount)]);
  return rows;
}

// ---- worker-side operations (messages from exe-java-view.mjs through exe-worker.mjs) ----
const LIST_LIMIT = 1000000;
const REF_KIND_TEXT = k => REF_KIND[k] || ('kind ' + k);
function rowTextForListing(r) {
  if (r.k === 'h') return '\n' + r.t + ';' + (r.s ? '\n    // ' + r.s : '') + '\n';
  if (r.k === 'i') {
    let ops = ''; for (const s of r.segs) ops += typeof s === 'string' ? s : s.g != null ? String(s.g) : '#' + s.cp;
    const pc = String(r.pc).padStart(6);
    return (r.line >= 0 ? '      line ' + r.line + ':\n' : '') + pc + ': ' + (ops ? r.mn.padEnd(14) + ops : r.mn) + (r.c ? '  // ' + r.c : '') + '\n';
  }
  if (r.k === 'x' || r.k === 'n') return '    ' + r.t + '\n';
  return '';
}
// Streams a javap -c style listing of the whole class. emit(text) per chunk; returns false when cancelled.
export async function javaListing(J, emit, cancelled) {
  const I = await J.classInfo();
  let head = '; HMP Java class listing (javap -c style). Read-only text; the class was never run.\n';
  head += '; file: ' + J.name.split(/[\\/]/).pop() + '\n; version: ' + J.major + '.' + J.minor + ' (' + releaseName(J.major) + ')\n';
  head += '; class: ' + (I.flags || []).join(' ') + ' ' + (I.thisName || '') + (I.superName ? ' extends ' + I.superName : '') + '\n';
  if (I.ifaces && I.ifaces.length) head += '; implements: ' + I.ifaces.join(', ') + '\n';
  if (I.sourceFile) head += '; source file: ' + I.sourceFile + '\n';
  if (I.damage) head += '; note: ' + I.damage + '\n';
  head += '\n'; emit(head);
  if (!J.methods) return true;
  const M = J.nM; let buf = '';
  for (let m = 0; m < M; m++) {
    if (cancelled && cancelled()) return false;
    const rows = await J.methodRows(m, true);
    for (const r of rows) buf += rowTextForListing(r);
    if (buf.length > 65536 || m === M - 1) { emit(buf, (m + 1) / M); buf = ''; await new Promise(r => setTimeout(r, 0)); }
  }
  return true;
}
async function listFiltered(J, key, cache, total, test) {
  if (cache.key === key) return cache.idx;
  const idx = []; for (let i = 0; i < total && idx.length < LIST_LIMIT; i++) if (await test(i)) idx.push(i);
  cache.key = key; cache.idx = idx; return idx;
}
// One dispatcher for every 'j' message. Returns a plain object; errors are thrown and reported by the worker.
export async function javaOp(J, m, progress) {
  const q = (m.q || '').toLowerCase(), from = m.from | 0, count = Math.max(0, Math.min(m.count | 0 || 0, 500));
  switch (m.t) {
    case 'jclass': { const info = await J.classInfo(); return { ok: true, info, summary: javaInfoRows(J), damage: J.damageText() }; }
    case 'jcp': {
      if (!J.cnt) return { ok: true, total: 0, rows: [] };
      if (!q) { const total = J.cnt - 1; const rows = []; for (let k = 0; k < count && from + k < total; k++) rows.push(await J.cpRow(from + k + 1)); return { ok: true, total, rows }; }
      if (!J._cpFilter.has('x')) J._cpFilter.set('x', { key: null, idx: [] });
      const cache = J._cpFilter.get('x');
      const idx = await listFiltered(J, q, cache, J.cnt, async i => { if (!J.cpTag[i] || i > J.parsedCp) return false; return (await J.refText(i)).toLowerCase().includes(q) || ('#' + i) === q; });
      const rows = []; for (let k = from; k < Math.min(idx.length, from + count); k++) rows.push(await J.cpRow(idx[k]));
      return { ok: true, total: idx.length, rows };
    }
    case 'jmem': {
      const kind = m.kind === 'field' ? 'field' : 'method'; const M = kind === 'field' ? J.fields : J.methods;
      if (!M) return { ok: true, total: 0, rows: [] };
      if (!q) { const rows = []; for (let k = from; k < Math.min(M.n, from + count); k++) rows.push(await J.memberRow(kind, k)); return { ok: true, total: M.n, rows }; }
      const cache = J._memFilter.get(kind) || { key: null, idx: [] }; J._memFilter.set(kind, cache);
      const idx = await listFiltered(J, q, cache, M.n, async k => { const r = await J.memberRow(kind, k); return (r.name + ' ' + r.desc + ' ' + r.decl).toLowerCase().includes(q); });
      const rows = []; for (let k = from; k < Math.min(idx.length, from + count); k++) rows.push(await J.memberRow(kind, idx[k]));
      return { ok: true, total: idx.length, rows };
    }
    case 'jmethod': {
      const kind = m.kind === 'field' ? 'field' : 'method'; const row = await J.memberRow(kind, m.i | 0);
      const A = await J.memberAttrs(kind, m.i | 0, 200);
      const det = { row, attrs: A.rows, attrsN: A.total, code: null };
      if (kind === 'method' && J.methods.codeAttr[m.i | 0]) {
        const s = await J.shape(m.i | 0); det.code = { stack: s.stack, locals: s.locals, codeLen: s.cl, exN: s.exN, note: s.note, ins: s.ins.length };
        const B = await J.body(m.i | 0); det.code.lnt = B.lntN || 0; det.code.lvt = B.lvtN || 0; det.code.smt = B.smt || null; det.code.ex = B.ex.length;
      }
      return { ok: true, det };
    }
    case 'jattrs': {
      let T = null;
      if (m.scope === 'class') { T = J.classAttr; }
      else if (m.scope === 'field' || m.scope === 'method') { T = (await J.memberAttrs(m.scope, m.i | 0, 65535)).table; }
      if (!T) return { ok: true, total: 0, rows: [] };
      const rows = [];
      for (let k = from; k < Math.min(T.n, from + count); k++) {
        const nm = (await J.utf(T.name[k])) ?? '?'; const r = { name: showText(nm), len: T.len[k], off: T.off[k], sum: '' };
        try { if (nm === 'Code') { const b = await J.u2(T.off[k] + 6); r.sum = 'max_stack ' + b + ', max_locals ' + (await J.u2(T.off[k] + 8)) + ', code ' + (await J.u4(T.off[k] + 10)) + ' bytes'; } else if (nm === 'SourceFile' || nm === 'Signature') r.sum = showText((await J.utf(await J.u2(T.off[k] + 6))) ?? ''); else if (nm === 'LineNumberTable' || nm === 'LocalVariableTable' || nm === 'StackMapTable' || nm === 'Exceptions') r.sum = (await J.u2(T.off[k] + 6)) + ' entries'; else if (nm === 'ConstantValue') r.sum = (await J.refText(await J.u2(T.off[k] + 6))); else if (nm === 'RuntimeVisibleAnnotations' || nm === 'RuntimeInvisibleAnnotations') r.sum = (await J.u2(T.off[k] + 6)) + ' annotations'; else if (nm === 'BootstrapMethods') r.sum = (await J.u2(T.off[k] + 6)) + ' bootstrap methods'; } catch (e) { r.sum = 'cut short'; }
        if (!r.sum) r.sum = 'raw bytes';
        rows.push(r);
      }
      return { ok: true, total: T.n, rows };
    }
    case 'jbsm': {
      const ci = await J.classInfo(); void ci;
      const T = J.classAttr; let at = null;
      for (let k = 0; T && k < T.n; k++) if ((await J.utf(T.name[k])) === 'BootstrapMethods') { at = T.off[k] + 6; break; }
      if (at == null) return { ok: true, total: 0, rows: [] };
      const n = await J.u2(at); let p = at + 2; const rows = [];
      for (let k = 0; k < n; k++) {
        const ref = await J.u2(p), na = await J.u2(p + 2); const args = [];
        if (k >= from && k < from + count) {
          const h = await J.entry(ref); let handle = '?';
          if (h && h.t === 15) handle = showText(REF_KIND_TEXT(h.a) + ' ' + (await J.refText(h.b)));
          for (let a = 0; a < na && a < 16; a++) args.push(showText(await J.safe(async () => J.refText(await J.u2(p + 4 + 2 * a)), '?'), 200));
          rows.push({ i: k, handle, args, nargs: na });
        }
        p += 4 + 2 * na;
      }
      return { ok: true, total: n, rows };
    }
    case 'jcount': { await J.ensureCounts(pct => progress && progress(pct)); return { ok: true, total: J.totalRows() }; }
    case 'jrows': { const r = await J.windowRows(from, count || 60); return { ok: true, total: r.total, rows: r.rows }; }
    case 'jfold': { const r = await J.fold(m.all !== undefined ? !!m.all : undefined, m.m, !!m.on); return { ok: true, total: r.total, row: r.row }; }
    case 'jlocate': { const r = await J.locate(m.off | 0); return { ok: true, total: J.totalRows(), ...r }; }
    case 'jgo': { const r = await J.gotoPc(m.m | 0, m.pc | 0); return { ok: true, total: J.totalRows(), ...r }; }
    default: throw new Error('unknown class request');
  }
}

