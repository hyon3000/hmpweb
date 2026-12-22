// HMP Python bytecode viewer: marshal reader, line tables and bytecode decoder (MIT).
// A .pyc file is only read as data. Nothing is unmarshalled with executable semantics: every object is
// parsed here by hand from the public marshal layout, and no code is ever evaluated.
import { PYC_OPS, PYC_MAGIC } from './exe-pyc-tables.mjs?v=db3a0ce0';

export const LIM = { objects: 5000000, depth: 100, file: 512 * 1048576, strCap: 65536, reprCap: 240, winSize: 1048576, cpBlock: 256, indexBytes: 67108864, targets: 2000000 };
const TYPE = {
  NULL: 0x30, NONE: 0x4e, FALSE: 0x46, TRUE: 0x54, STOP: 0x53, ELLIPSIS: 0x2e, INT: 0x69, INT64: 0x49, LONG: 0x6c,
  FLOAT_BIN: 0x67, FLOAT_STR: 0x66, COMPLEX_BIN: 0x79, COMPLEX_STR: 0x78, BYTES: 0x73, INTERNED: 0x74, UNICODE: 0x75,
  ASCII: 0x61, ASCII_INT: 0x41, SHORT_ASCII: 0x7a, SHORT_ASCII_INT: 0x5a, REF: 0x72, REF_OLD: 0x52, TUPLE: 0x28, SMALL_TUPLE: 0x29,
  LIST: 0x5b, DICT: 0x7b, CODE: 0x63, SET: 0x3c, FROZENSET: 0x3e, SLICE: 0x3a,
};
export class PycError extends Error { constructor(m) { super(m); this.friendly = true; } }
class Stop extends Error { constructor(m) { super(m); this.stop = true; } }
export const hexOff = n => '0x' + Math.max(0, n).toString(16);
export const CO = { OPTIMIZED: 0x1, NEWLOCALS: 0x2, VARARGS: 0x4, VARKEYWORDS: 0x8, NESTED: 0x10, GENERATOR: 0x20, NOFREE: 0x40, COROUTINE: 0x80, ITERABLE_COROUTINE: 0x100, ASYNC_GENERATOR: 0x200 };
const FUTURE = [[0x2000, 'CO_FUTURE_DIVISION'], [0x4000, 'CO_FUTURE_ABSOLUTE_IMPORT'], [0x8000, 'CO_FUTURE_WITH_STATEMENT'], [0x10000, 'CO_FUTURE_PRINT_FUNCTION'], [0x20000, 'CO_FUTURE_UNICODE_LITERALS'], [0x40000, 'CO_FUTURE_BARRY_AS_BDFL'], [0x80000, 'CO_FUTURE_GENERATOR_STOP'], [0x1000000, 'CO_FUTURE_ANNOTATIONS']];
export function flagNames(f) {
  const out = []; const T = [[CO.OPTIMIZED, 'CO_OPTIMIZED'], [CO.NEWLOCALS, 'CO_NEWLOCALS'], [CO.VARARGS, 'CO_VARARGS'], [CO.VARKEYWORDS, 'CO_VARKEYWORDS'], [CO.NESTED, 'CO_NESTED'], [CO.GENERATOR, 'CO_GENERATOR'], [CO.NOFREE, 'CO_NOFREE'], [CO.COROUTINE, 'CO_COROUTINE'], [CO.ITERABLE_COROUTINE, 'CO_ITERABLE_COROUTINE'], [CO.ASYNC_GENERATOR, 'CO_ASYNC_GENERATOR']].concat(FUTURE);
  for (const [bit, name] of T) if (f & bit) out.push(name);
  return out;
}

// ---------- magic numbers, layouts and header ----------
export function layoutFor(magic) {
  const row = PYC_MAGIC.find(x => x[0] === magic);
  if (row) { const [maj, min] = row[1].split('.').map(Number); return { maj, min, num: maj * 100 + min, label: row[1], verified: !!row[2], known: true }; }
  if (magic >= 3000 && magic < 3800) {
    let best = null; for (const x of PYC_MAGIC) if (x[1].startsWith('3.') && x[0] <= magic && (!best || x[0] > best[0])) best = x;
    const [maj, min] = best ? best[1].split('.').map(Number) : [3, 0];
    return { maj, min, num: maj * 100 + min, label: null, verified: false, known: false, approx: best ? best[1] : '3.0' };
  }
  if ((magic >= 50000 && magic <= 63000) || magic === 20121) return { maj: 2, min: 7, num: 207, label: null, verified: false, known: false, approx: '2.x or 1.x' };
  return { maj: 0, min: 0, num: 0, label: null, verified: false, known: false, approx: null };
}
export function parseHeader(b, size) {
  const magic = b[0] | (b[1] << 8);
  const lay = layoutFor(magic);
  const crlf = b.length >= 4 && b[2] === 0x0d && b[3] === 0x0a;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const H = { magic, crlf, lay, size, hdrLen: 8, flags: null, hashBased: false, checkSource: false, mtime: null, srcSize: null, srcHash: null, truncated: false };
  if (lay.num >= 307) {
    H.hdrLen = 16; if (b.length < 16) { H.truncated = true; return H; }
    H.flags = dv.getUint32(4, true); H.hashBased = (H.flags & 1) !== 0; H.checkSource = H.hashBased && (H.flags & 2) !== 0;
    if (H.hashBased) H.srcHash = Array.from(b.subarray(8, 16), x => x.toString(16).padStart(2, '0')).join(' ');
    else { H.mtime = dv.getUint32(8, true); H.srcSize = dv.getUint32(12, true); }
  } else if (lay.num >= 303) {
    H.hdrLen = 12; if (b.length < 12) { H.truncated = true; return H; }
    H.mtime = dv.getUint32(4, true); H.srcSize = dv.getUint32(8, true);
  } else { if (b.length < 8) { H.truncated = true; return H; } H.mtime = dv.getUint32(4, true); }
  return H;
}

// ---------- sequential reader over a windowed source ----------
// src: { size, read(off, len) -> Uint8Array } (synchronous). Reads go through one window of LIM.winSize bytes.
class Rd {
  constructor(src, pos, end) { this.src = src; this.pos = pos; this.end = end; this.w = new Uint8Array(0); this.wb = 0; }
  _at(n) {
    const i = this.pos - this.wb;
    if (i >= 0 && i + n <= this.w.length) return i;
    if (this.pos + n > this.end) throw new Stop('The file ends in the middle of an object.');
    const len = Math.min(Math.max(n, LIM.winSize), this.end - this.pos);
    this.w = this.src.read(this.pos, len); this.wb = this.pos; return 0;
  }
  u8() { const i = this._at(1); this.pos += 1; return this.w[i]; }
  i32() { const i = this._at(4); const w = this.w; this.pos += 4; return w[i] | (w[i + 1] << 8) | (w[i + 2] << 16) | (w[i + 3] << 24); }
  take(n) { if (n < 0 || this.pos + n > this.end) throw new Stop('The file ends in the middle of an object.'); const out = n ? this.src.read(this.pos, n) : new Uint8Array(0); this.pos += n; return out; }
  head(n, total) { const k = Math.min(n, total); const out = k ? this.src.read(this.pos, k) : new Uint8Array(0); this.pos += total; if (this.pos > this.end) throw new Stop('The file ends in the middle of an object.'); return out; }
}

// ---------- Python-style reprs ----------
export function floatRepr(x) {
  if (Number.isNaN(x)) return 'nan';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const s = x.toExponential(); const k = s.indexOf('e');
  let mant = s.slice(0, k); const e = parseInt(s.slice(k + 1), 10);
  const neg = mant[0] === '-'; if (neg) mant = mant.slice(1);
  const digits = mant.replace('.', '');
  let out;
  if (e >= -4 && e < 16) {
    if (e >= 0) out = digits.length <= e + 1 ? digits + '0'.repeat(e + 1 - digits.length) + '.0' : digits.slice(0, e + 1) + '.' + digits.slice(e + 1);
    else out = '0.' + '0'.repeat(-e - 1) + digits;
  } else out = digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '') + 'e' + (e < 0 ? '-' : '+') + String(Math.abs(e)).padStart(2, '0');
  return (neg ? '-' : '') + out;
}
const shortFloat = x => floatRepr(x).replace(/\.0$/, '');
export function complexRepr(re, im) {
  const i = shortFloat(im) + 'j';
  if (re === 0 && !Object.is(re, -0)) return i;
  return '(' + shortFloat(re) + (im >= 0 || Number.isNaN(im) ? '+' : '') + i + ')';
}
// Python's str.isprintable: everything except the Unicode 'Other' and 'Separator' categories (space is kept).
const NOT_PRINTABLE = /[\p{C}\p{Z}]/u;
const printable = (c, ch) => c === 0x20 || (c >= 0x20 && c < 0x7f) || (c >= 0xa0 && !NOT_PRINTABLE.test(ch));
export function strRepr(s) {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let o = q;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === q || ch === '\\') o += '\\' + ch;
    else if (ch === '\n') o += '\\n'; else if (ch === '\r') o += '\\r'; else if (ch === '\t') o += '\\t';
    else if (printable(c, ch)) o += ch;
    else if (c < 0x100) o += '\\x' + c.toString(16).padStart(2, '0');
    else if (c < 0x10000) o += '\\u' + c.toString(16).padStart(4, '0');
    else o += '\\U' + c.toString(16).padStart(8, '0');
  }
  return o + q;
}
export function bytesRepr(u8) {
  let o = "b'";
  for (const c of u8) {
    if (c === 0x27 || c === 0x5c) o += '\\' + String.fromCharCode(c);
    else if (c === 0x0a) o += '\\n'; else if (c === 0x0d) o += '\\r'; else if (c === 0x09) o += '\\t';
    else if (c >= 0x20 && c < 0x7f) o += String.fromCharCode(c);
    else o += '\\x' + c.toString(16).padStart(2, '0');
  }
  return o + "'";
}
const cut = s => s.length > LIM.reprCap ? s.slice(0, LIM.reprCap) + '...' : s;
const asciiOf = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return s; };

// ---------- marshal objects ----------
// An entry describes one parsed object: { tc (type char), k (kind), o (file offset), r (repr), v (value), items, strs, dataOff, len, code }.
const E = (tc, k, o, r, extra) => Object.assign({ tc, k, o, r }, extra || {});
function readObj(S, want) { const rd = S.rd; const o = rd.pos; const c = rd.u8(); return readTyped(S, want, c, o); }
function bump(S, o) { if (++S.objs > LIM.objects) throw new Stop('Stopped after 5,000,000 objects. The file is larger or more unusual than this viewer can show in full.'); }
function enter(S) { if (++S.depth > LIM.depth) throw new Stop('Objects are nested more than 100 levels deep. The rest of the file is not shown.'); if (S.depth > S.depthMax) S.depthMax = S.depth; }
function leave(S) { S.depth--; }
function readTyped(S, want, c, o) {
  bump(S, o);
  const rd = S.rd; const flag = (c & 0x80) !== 0; const t = c & 0x7f;
  if (t === TYPE.REF || t === TYPE.REF_OLD) {
    const idx = rd.i32(); const e = idx >= 0 && idx < S.refs.length ? S.refs[idx] : null;
    if (!e) throw new PycError('A reference at ' + hexOff(o) + ' points to an object that is not available.');
    return e;
  }
  const slot = (flag || t === TYPE.INTERNED) ? (S.refs.push(null), S.refs.length - 1) : -1;
  const done = e => { if (slot >= 0) S.refs[slot] = e; return e; };
  const tc = String.fromCharCode(t);
  switch (t) {
    case TYPE.NULL: throw new PycError('An unexpected end marker (NULL) appears at ' + hexOff(o) + '.');
    case TYPE.NONE: return done(E(tc, 'None', o, 'None'));
    case TYPE.FALSE: return done(E(tc, 'bool', o, 'False', { v: false }));
    case TYPE.TRUE: return done(E(tc, 'bool', o, 'True', { v: true }));
    case TYPE.STOP: return done(E(tc, 'StopIteration', o, 'StopIteration'));
    case TYPE.ELLIPSIS: return done(E(tc, 'Ellipsis', o, 'Ellipsis'));
    case TYPE.INT: { const n = rd.i32(); return done(E(tc, 'int', o, String(n), { v: n })); }
    case TYPE.INT64: { const lo = rd.i32() >>> 0, hi = rd.i32(); const b = (BigInt(hi) << 32n) | BigInt(lo); return done(E(tc, 'int', o, b.toString())); }
    case TYPE.LONG: return done(readLong(S, tc, o));
    case TYPE.FLOAT_BIN: { const u = rd.take(8); const v = new DataView(u.buffer, u.byteOffset, 8).getFloat64(0, true); return done(E(tc, 'float', o, floatRepr(v), { v })); }
    case TYPE.FLOAT_STR: { const n = rd.u8(); const s = asciiOf(rd.take(n)); return done(E(tc, 'float', o, s, { v: parseFloatText(s) })); }
    case TYPE.COMPLEX_BIN: { const u = rd.take(16); const dv = new DataView(u.buffer, u.byteOffset, 16); const re = dv.getFloat64(0, true), im = dv.getFloat64(8, true); return done(E(tc, 'complex', o, complexRepr(re, im))); }
    case TYPE.COMPLEX_STR: { const n1 = rd.u8(); const re = parseFloatText(asciiOf(rd.take(n1))); const n2 = rd.u8(); const im = parseFloatText(asciiOf(rd.take(n2))); return done(E(tc, 'complex', o, complexRepr(re, im))); }
    case TYPE.BYTES: {
      const n = rd.i32(); if (n < 0) throw new PycError('Bad bytes length at ' + hexOff(o) + '.');
      const dataOff = rd.pos;
      const head = rd.head(256, n); // the data itself is not copied: code fields are read later from the file
      return done(E(tc, 'bytes', o, cut(bytesRepr(head)), { dataOff, len: n }));
    }
    case TYPE.UNICODE: case TYPE.INTERNED: case TYPE.ASCII: case TYPE.ASCII_INT: {
      const n = rd.i32(); if (n < 0) throw new PycError('Bad string length at ' + hexOff(o) + '.');
      return done(strEntry(S, tc, o, n, t === TYPE.UNICODE, want));
    }
    case TYPE.SHORT_ASCII: case TYPE.SHORT_ASCII_INT: { const n = rd.u8(); return done(strEntry(S, tc, o, n, false, want)); }
    case TYPE.TUPLE: { const n = rd.i32(); return done(readSeq(S, tc, 'tuple', n, o, want)); }
    case TYPE.SMALL_TUPLE: { const n = rd.u8(); return done(readSeq(S, tc, 'tuple', n, o, want)); }
    case TYPE.LIST: { const n = rd.i32(); return done(readSeq(S, tc, 'list', n, o, want)); }
    case TYPE.SET: { const n = rd.i32(); return done(readSeq(S, tc, 'set', n, o, want)); }
    case TYPE.FROZENSET: { const n = rd.i32(); return done(readSeq(S, tc, 'frozenset', n, o, want)); }
    case TYPE.DICT: return done(readDict(S, tc, o));
    case TYPE.SLICE: { enter(S); const a = readObj(S, null), b = readObj(S, null), d = readObj(S, null); leave(S); return done(E(tc, 'slice', o, cut('slice(' + a.r + ', ' + b.r + ', ' + d.r + ')'))); }
    case TYPE.CODE: return done(readCode(S, o, slot));
    default: throw new PycError('Unknown object type 0x' + t.toString(16).padStart(2, '0') + ' at offset ' + hexOff(o) + '. The rest of the file cannot be read.');
  }
}
function parseFloatText(s) { if (s === 'inf') return Infinity; if (s === '-inf') return -Infinity; if (s === 'nan' || s === '-nan') return NaN; const v = Number(s); return Number.isNaN(v) ? 0 : v; }
function readLong(S, tc, o) {
  const rd = S.rd; const n = rd.i32(); const cnt = Math.abs(n);
  if (cnt === 0) return E(tc, 'int', o, '0', { v: 0 });
  if (cnt > 4000) { rd.pos += cnt * 2; if (rd.pos > rd.end) throw new Stop('The file ends in the middle of an object.'); return E(tc, 'int', o, '<integer with ' + cnt + ' 15-bit digits, too large to show>'); }
  const u = rd.take(cnt * 2); const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let v = 0n;
  for (let k = cnt - 1; k >= 0; k--) { const d = dv.getUint16(k * 2, true); if (d > 0x7fff) throw new PycError('A long integer at ' + hexOff(o) + ' has a bad digit.'); v = (v << 15n) | BigInt(d); }
  if (n < 0) v = -v;
  return E(tc, 'int', o, v.toString(), cnt <= 3 ? { v: Number(v) } : undefined);
}
function strEntry(S, tc, o, n, utf8, want) {
  const rd = S.rd; const k = Math.min(n, LIM.strCap); const u = rd.head(k, n);
  let s;
  if (utf8) s = new TextDecoder('utf-8').decode(u); else s = asciiOf(u);
  if (n > k) s += '...';
  return E(tc, 'str', o, cut(strRepr(s)), { v: s, len: n });
}
function readSeq(S, tc, kind, n, o, want) {
  if (n < 0) throw new PycError('Bad length at ' + hexOff(o) + '.');
  enter(S);
  // Items are kept for consts tuples and small tuples (so a shared TYPE_REF tuple still has them); a tuple of only strings keeps its strings.
  const keep = want === 'consts' || n <= 1024; const items = keep ? [] : null; const parts = []; let plen = 0;
  let allStr = true; const strs = [];
  for (let i = 0; i < n; i++) {
    const e = readObj(S, null);
    if (keep) items.push(e);
    if (allStr && e.v !== undefined && typeof e.v === 'string') strs.push(e.v); else allStr = false;
    if (plen < LIM.reprCap) { parts.push(e.r); plen += e.r.length + 2; }
  }
  leave(S);
  const body = parts.join(', ') + (n > parts.length ? ', ...' : '');
  let r;
  if (kind === 'tuple') r = '(' + body + (n === 1 ? ',' : '') + ')';
  else if (kind === 'list') r = '[' + body + ']';
  else if (kind === 'set') r = n ? '{' + body + '}' : 'set()';
  else r = 'frozenset(' + (n ? '{' + body + '}' : '') + ')';
  const ent = E(tc, kind, o, cut(r), { n });
  if (keep && want === 'consts') ent.items = items;
  if (allStr && n > 0 || n === 0) ent.strs = strs;
  if (keep && want !== 'consts' && items) ent.items = items;
  return ent;
}
function readDict(S, tc, o) {
  enter(S); const rd = S.rd; const parts = []; let plen = 0, n = 0;
  for (;;) {
    const ko = rd.pos; const c = rd.u8();
    if ((c & 0x7f) === TYPE.NULL) break;
    const k = readTyped(S, null, c, ko); const v = readObj(S, null); n++;
    if (plen < LIM.reprCap) { parts.push(k.r + ': ' + v.r); plen += k.r.length + v.r.length + 4; }
  }
  leave(S);
  return E(tc, 'dict', o, cut('{' + parts.join(', ') + (n > parts.length ? ', ...' : '') + '}'), { n });
}
// Code objects: the field layout depends on the Python version (see the marshal layout for each release).
function readCode(S, o, slot) {
  const rd = S.rd; const lay = S.lay; const num = lay.num;
  const rec = { id: S.codes.length, off: o, name: '', qual: null, file: '', first: 0, argc: 0, posonly: 0, kwonly: 0, nlocals: null, stack: 0, flags: 0, codeOff: 0, codeLen: 0, consts: [], names: [], localNames: null, kindOff: 0, kindLen: 0, varnames: [], freevars: [], cellvars: [], ltOff: 0, ltLen: 0, exOff: 0, exLen: 0, partial: true };
  S.codes.push(rec);
  enter(S);
  rec.argc = rd.i32();
  if (num >= 311) { rec.posonly = rd.i32(); rec.kwonly = rd.i32(); rec.stack = rd.i32(); rec.flags = rd.i32(); }
  else if (num >= 308) { rec.posonly = rd.i32(); rec.kwonly = rd.i32(); rec.nlocals = rd.i32(); rec.stack = rd.i32(); rec.flags = rd.i32(); }
  else if (num >= 300) { rec.kwonly = rd.i32(); rec.nlocals = rd.i32(); rec.stack = rd.i32(); rec.flags = rd.i32(); }
  else { rec.nlocals = rd.i32(); rec.stack = rd.i32(); rec.flags = rd.i32(); }
  const code = readObj(S, 'loc'); if (code.k !== 'bytes') throw new PycError('A code object at ' + hexOff(o) + ' has no bytecode.');
  rec.codeOff = code.dataOff; rec.codeLen = code.len;
  const consts = readObj(S, 'consts'); rec.consts = consts.items || [];
  rec.names = readObj(S, 'strs').strs || [];
  if (num >= 311) {
    rec.localNames = readObj(S, 'strs').strs || [];
    const kinds = readObj(S, 'loc'); rec.kindOff = kinds.dataOff || 0; rec.kindLen = kinds.len || 0;
  } else {
    rec.varnames = readObj(S, 'strs').strs || []; rec.freevars = readObj(S, 'strs').strs || []; rec.cellvars = readObj(S, 'strs').strs || [];
  }
  rec.file = readObj(S, null).v || ''; rec.name = readObj(S, null).v || '';
  if (num >= 311) rec.qual = readObj(S, null).v || null;
  rec.first = rd.i32();
  const lt = readObj(S, 'loc'); rec.ltOff = lt.dataOff || 0; rec.ltLen = lt.len || 0;
  if (num >= 311) { const ex = readObj(S, 'loc'); rec.exOff = ex.dataOff || 0; rec.exLen = ex.len || 0; }
  rec.partial = false;
  leave(S);
  const e = E('c', 'code', o, cut('<code ' + rec.name + '>'), { code: rec.id });
  if (slot >= 0) S.refs[slot] = e;
  return e;
}
// Parse the marshalled object at 'start'. Returns the root entry and the list of code records.
export function parseMarshal(src, start, lay) {
  const rd = new Rd(src, start, src.size);
  const S = { rd, lay, objs: 0, refs: [], codes: [], depth: 0, depthMax: 0, stop: null, err: null };
  let root = null;
  try { root = readObj(S, null); }
  catch (e) { if (e && e.stop) S.stop = e.message; else S.err = (e && e.message) || String(e); }
  return { root, codes: S.codes, objs: S.objs, depthMax: S.depthMax, stop: S.stop, err: S.err, end: rd.pos };
}

// ---------- line tables ----------
// Returns sorted ranges [start, end, line|null] over byte offsets of the code.
export function lineRanges(rec, lay, u8) {
  const out = []; const first = rec.first;
  if (lay.num >= 311) {
    let i = 0, line = first, unit = 0;
    const uv = () => { let x = u8[i++], v = x & 63, sh = 6; while (x & 64 && i < u8.length) { x = u8[i++]; v += (x & 63) * 2 ** sh; sh += 6; } return v; };
    const sv = () => { const u = uv(); return (u & 1) ? -(u >> 1) : (u >> 1); };
    while (i < u8.length) {
      const h = u8[i++]; const code = (h >> 3) & 15; const len = (h & 7) + 1; let ln = null;
      if (code === 15) ln = null;
      else if (code === 14) { line += sv(); uv(); uv(); uv(); ln = line; }
      else if (code === 13) { line += sv(); ln = line; }
      else if (code >= 10) { line += code - 10; i += 2; ln = line; }
      else { i += 1; ln = line; }
      out.push([unit * 2, (unit + len) * 2, ln]); unit += len;
    }
  } else if (lay.num >= 310) {
    let addr = 0, line = first;
    for (let i = 0; i + 1 < u8.length; i += 2) {
      const sd = u8[i], ld = (u8[i + 1] << 24) >> 24;
      if (ld !== -128) line += ld;
      // dis shows a range without a line with the line before it, so carry the last known line forward
      out.push([addr, addr + sd, ld === -128 ? (out.length ? out[out.length - 1][2] : null) : line]); addr += sd;
    }
  } else {
    const signed = lay.num >= 306; let addr = 0, line = first; const starts = [[0, line]];
    for (let i = 0; i + 1 < u8.length; i += 2) { addr += u8[i]; line += signed ? (u8[i + 1] << 24) >> 24 : u8[i + 1]; starts.push([addr, line]); }
    for (let k = 0; k < starts.length; k++) out.push([starts[k][0], k + 1 < starts.length ? starts[k + 1][0] : starts[k][0] + 1, starts[k][1]]);
  }
  return out;
}
export function lineAt(ranges, off) {
  let lo = 0, hi = ranges.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (ranges[m][0] <= off) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans < 0 ? null : ranges[ans][2];
}
// 3.11+ exception table entries
export function excEntries(u8) {
  const out = []; let i = 0;
  const uv = () => { let x = u8[i++], v = x & 63, sh = 6; while (x & 64 && i < u8.length) { x = u8[i++]; v += (x & 63) * 2 ** sh; sh += 6; } return v; };
  while (i < u8.length) { const start = uv() * 2; const len = uv() * 2; const target = uv() * 2; const dl = uv(); out.push({ start, end: start + len, target, depth: dl >> 1, lasti: (dl & 1) === 1 }); }
  return out;
}

// ---------- bytecode ----------
export function opTable(lay) { return lay.label && PYC_OPS[lay.label] ? prepTable(PYC_OPS[lay.label]) : null; }
function prepTable(T) {
  if (T.sets) return T;
  T.sets = { jrel: new Set(T.jrel), jabs: new Set(T.jabs), cache: T.cache, cmp: new Set(T.cmp), name: new Set(T.name), local: new Set(T.local), free: new Set(T.free), const: new Set(T.const) };
  return T;
}
// Reads code bytes through a small window (code is read from the file, never copied whole).
export class CodeBytes {
  constructor(src, base, len) { this.src = src; this.base = base; this.len = len; this.w = new Uint8Array(0); this.ws = 0; }
  u8(i) {
    if (i < 0 || i >= this.len) return -1;
    if (i < this.ws || i >= this.ws + this.w.length) { this.ws = Math.max(0, i - 4096); this.w = this.src.read(this.base + this.ws, Math.min(65536, this.len - this.ws)); }
    const k = i - this.ws; return k < this.w.length ? this.w[k] : -1;
  }
  all(max) { const n = Math.min(this.len, max); return this.src.read(this.base, n); }
}
function stepRow(CB, p, acc, T, lay) {
  const op = CB.u8(p), a = CB.u8(p + 1);
  if (op < 0 || a < 0) return null;
  if (op === T.ext) return { off: p, op, name: 'EXTENDED_ARG', arg: a, acc: ((acc | a) << 8) >>> 0, next: p + 2, ext: true, tgt: null };
  const name = T.ops[op] || ('<' + op + '>');
  const full = (acc | a) >>> 0;
  const hasArg = op >= T.have;
  const cache = T.cache[name] || 0;
  let tgt = null;
  const arg = hasArg ? full : null;
  if (hasArg && T.sets.jrel.has(name)) {
    if (lay.num >= 311) { const base = p + 2 + cache * 2; tgt = name.startsWith('JUMP_BACKWARD') ? base - full * 2 : base + full * 2; }
    else if (lay.num >= 310) tgt = p + 2 + full * 2;
    else tgt = p + 2 + full;
  } else if (hasArg && T.sets.jabs.has(name)) tgt = lay.num >= 310 ? full * 2 : full;
  return { off: p, op, name, arg, acc: 0, next: p + 2 + cache * 2, ext: false, tgt, cache };
}
// Walks the code once: checkpoints every LIM.cpBlock rows and the set of jump targets.
export function indexCode(CB, rec, lay, T, extraTargets) {
  const cps = []; const targets = new Set(); let p = 0, acc = 0, ri = 0;
  while (p < CB.len) {
    if (ri % LIM.cpBlock === 0) cps.push([ri, p, acc]);
    const st = stepRow(CB, p, acc, T, lay); if (!st) break;
    if (st.tgt !== null && targets.size < LIM.targets) targets.add(st.tgt);
    p = st.next; acc = st.ext ? st.acc : 0; ri++;
  }
  for (const x of extraTargets || []) if (targets.size < LIM.targets) targets.add(x);
  return { cps, targets, total: ri, endByte: p };
}
// Rows [from, from+count) of the instruction list. Caches are hidden. ls: line starts at this row.
export function rowsFrom(CB, rec, lay, T, idx, ranges, from, count) {
  const out = []; if (from >= idx.total) return out;
  const j = Math.floor(from / LIM.cpBlock); const cp = idx.cps[j];
  let ri = cp[0], p = cp[1], acc = cp[2]; let prevLine = null;
  const want = Math.min(count, idx.total - from);
  while (ri < from + want && p < CB.len) {
    const st = stepRow(CB, p, acc, T, lay); if (!st) break;
    const line = lineAt(ranges, st.off);
    if (ri >= from) { out.push({ i: ri, off: st.off, op: st.name, arg: st.arg, tgt: st.tgt, line, ls: line !== prevLine, ext: st.ext, cache: st.cache || 0, opnum: st.op }); }
    prevLine = line; p = st.next; acc = st.ext ? st.acc : 0; ri++;
  }
  return out;
}

// argrepr for display (dis-style), using the code object's own tables
export function argRepr(rec, lay, T, row) {
  const name = row.op, a = row.arg; if (a === null || a === undefined) return '';
  if (row.tgt !== null && row.tgt !== undefined) return 'to ' + row.tgt;
  const names = rec.names, consts = rec.consts;
  if (T.sets.const.has(name)) { const e = consts[a]; return e ? e.r : '?'; }
  if (T.sets.name.has(name)) {
    if (lay.num >= 311 && name === 'LOAD_GLOBAL') return (a & 1 ? 'NULL + ' : '') + (names[a >> 1] ?? '?');
    if (lay.num >= 312 && name === 'LOAD_ATTR') return (a & 1 ? 'NULL|self + ' : '') + (names[a >> 1] ?? '?');
    return names[a] ?? '?';
  }
  if (T.sets.local.has(name)) return (lay.num >= 311 ? rec.localNames : rec.varnames)?.[a] ?? '?';
  if (T.sets.free.has(name)) {
    if (lay.num >= 311) return rec.localNames?.[a] ?? '?';
    const cv = rec.cellvars || [];
    return a < cv.length ? cv[a] : (rec.freevars || [])[a - cv.length] ?? '?';
  }
  if (T.sets.cmp.has(name)) return T.cmpOp[lay.num >= 312 ? (a >> 4) : a] ?? '?';
  if (name === 'BINARY_OP' && T.nb) return T.nb[a] ?? '?';
  return '';
}
