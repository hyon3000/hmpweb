// HMP minimal PDF object reader + object-graph copier (MIT, HMP-written from ISO 32000-1: file structure, xref tables/streams,
// object streams, Flate + PNG predictors, content-stream tokens). Read-only, lazy (objects are parsed when asked for), no decryption:
// encrypted files are reported (`doc.encrypted`) and the caller falls back to its old path. Used by pdf-hybrid.mjs to reuse the original
// font programs and original content streams when a PDF is rebuilt.
import { latin1 } from './pdf-writer.mjs';

export class Name { constructor(n) { this.n = n; } }
export class Ref { constructor(num, gen) { this.num = num; this.gen = gen; } }
export class Str { constructor(b) { this.b = b; } }
export class Stream { constructor(dict, raw) { this.dict = dict; this.raw = raw; } }
export class Op { constructor(o) { this.o = o; } }

const WS = new Uint8Array(256), DELIM = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;
const isNum = (c) => (c >= 48 && c <= 57);

export class Lexer {
  constructor(buf, pos = 0, end = buf.length) { this.b = buf; this.p = pos; this.end = end; }
  skipWs() {
    const b = this.b;
    while (this.p < this.end) {
      const c = b[this.p];
      if (WS[c]) this.p++;
      else if (c === 37) { while (this.p < this.end && b[this.p] !== 10 && b[this.p] !== 13) this.p++; }
      else break;
    }
  }
  // returns a value, or an Op (keyword), or undefined at the end. Ref detection is done by parseValue (needs look-ahead).
  next() {
    this.skipWs(); const b = this.b; if (this.p >= this.end) return undefined;
    const c = b[this.p];
    if (c === 47) { // name
      this.p++; let s = '';
      while (this.p < this.end && !WS[b[this.p]] && !DELIM[b[this.p]]) {
        let ch = b[this.p++];
        if (ch === 35 && this.p + 1 < this.end) { const h = parseInt(String.fromCharCode(b[this.p], b[this.p + 1]), 16); if (!Number.isNaN(h)) { ch = h; this.p += 2; } }
        s += String.fromCharCode(ch);
      }
      return new Name(s);
    }
    if (c === 40) { // literal string
      this.p++; const out = []; let depth = 1;
      while (this.p < this.end) {
        let ch = b[this.p++];
        if (ch === 92) {
          ch = b[this.p++];
          if (ch === 110) out.push(10); else if (ch === 114) out.push(13); else if (ch === 116) out.push(9); else if (ch === 98) out.push(8); else if (ch === 102) out.push(12);
          else if (ch >= 48 && ch <= 55) { let v = ch - 48; for (let k = 0; k < 2 && b[this.p] >= 48 && b[this.p] <= 55; k++) v = v * 8 + b[this.p++] - 48; out.push(v & 255); }
          else if (ch === 13) { if (b[this.p] === 10) this.p++; } else if (ch === 10) { /* line continuation */ } else out.push(ch);
        } else if (ch === 40) { depth++; out.push(ch); } else if (ch === 41) { if (--depth === 0) break; out.push(ch); } else out.push(ch);
      }
      return new Str(Uint8Array.from(out));
    }
    if (c === 60) {
      if (b[this.p + 1] === 60) { this.p += 2; return new Op('<<'); }
      this.p++; const out = []; let hi = -1;
      while (this.p < this.end && b[this.p] !== 62) {
        const ch = b[this.p++]; let v = ch >= 48 && ch <= 57 ? ch - 48 : ch >= 65 && ch <= 70 ? ch - 55 : ch >= 97 && ch <= 102 ? ch - 87 : -1;
        if (v < 0) continue; if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1; }
      }
      if (hi >= 0) out.push(hi * 16); this.p++; return new Str(Uint8Array.from(out));
    }
    if (c === 62) { if (b[this.p + 1] === 62) { this.p += 2; return new Op('>>'); } this.p++; return new Op('>'); }
    if (c === 91) { this.p++; return new Op('['); }
    if (c === 93) { this.p++; return new Op(']'); }
    if (c === 123 || c === 125 || c === 41) { this.p++; return new Op(String.fromCharCode(c)); }
    const s = this.p; while (this.p < this.end && !WS[b[this.p]] && !DELIM[b[this.p]]) this.p++;
    if (this.p === s) { this.p++; return new Op(String.fromCharCode(c)); }
    const c0 = b[s];
    if (isNum(c0) || c0 === 43 || c0 === 45 || c0 === 46) {
      let t = ''; for (let i = s; i < this.p; i++) t += String.fromCharCode(b[i]);
      const n = Number(t.replace(/(?!^)[-+].*$/, '')); // "12-3" style garbage: keep the leading number
      if (!Number.isNaN(n) && /^[-+]?[\d.]/.test(t)) return n;
    }
    let t = ''; for (let i = s; i < this.p; i++) t += String.fromCharCode(b[i]);
    return new Op(t);
  }
}
// Parses one object (with `n g R` references when allowRef). Throws on malformed input.
export function parseValue(lx, allowRef = true, first) {
  const t = first !== undefined ? first : lx.next();
  if (t instanceof Op) {
    if (t.o === '[') { const a = []; for (;;) { const v = lx.next(); if (v === undefined) throw new Error('eof in array'); if (v instanceof Op && v.o === ']') break; a.push(parseValue(lx, allowRef, v)); } return a; }
    if (t.o === '<<') {
      const d = Object.create(null);
      for (;;) { const k = lx.next(); if (k === undefined) throw new Error('eof in dict'); if (k instanceof Op && k.o === '>>') break; if (!(k instanceof Name)) continue; const v = lx.next(); if (v instanceof Op && v.o === '>>') break; d[k.n] = parseValue(lx, allowRef, v); }
      return d;
    }
    if (t.o === 'true') return true; if (t.o === 'false') return false; if (t.o === 'null') return null;
    return t;
  }
  if (allowRef && Number.isInteger(t) && t >= 0) {
    const save = lx.p; const g = lx.next();
    if (Number.isInteger(g) && g >= 0) { const r = lx.next(); if (r instanceof Op && r.o === 'R') return new Ref(t, g); }
    lx.p = save;
  }
  return t;
}

export async function inflate(u8, { partial = true, _trim = 0 } = {}) {
  const ds = new DecompressionStream('deflate');
  const wr = ds.writable.getWriter(); wr.write(u8).catch(() => {}); wr.close().catch(() => {});
  const rd = ds.readable.getReader(), parts = []; let n = 0;
  try { for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; } }
  catch (e) {
    // Many PDFs count the EOL before "endstream" in /Length, so the data ends with 1-2 stray bytes after the zlib stream. Firefox's
    // DecompressionStream then fails with "Unexpected input after the end of stream" and yields NOTHING (node's zlib ignores them).
    // Retry without the last bytes (never more than 4) before giving up, so the page is NOT treated as unreadable.
    if (!n && !_trim) for (let t = 1; t <= 4 && u8.length > t + 2; t++) { try { return await inflate(u8.subarray(0, u8.length - t), { partial: false, _trim: t }); } catch { /* try fewer bytes */ } }
    if (!partial || !n) throw e;
  }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
function unpredict(d, parms) {
  const pred = parms?.Predictor || 1; if (pred < 10) return d;
  const cols = parms.Columns || 1, colors = parms.Colors || 1, bpc = parms.BitsPerComponent || 8, bpp = Math.max(1, (colors * bpc + 7) >> 3), rb = (cols * colors * bpc + 7) >> 3;
  const rows = Math.floor(d.length / (rb + 1)), out = new Uint8Array(rows * rb);
  for (let r = 0; r < rows; r++) {
    const f = d[r * (rb + 1)], s = r * (rb + 1) + 1, o = r * rb, po = o - rb;
    for (let i = 0; i < rb; i++) {
      const x = d[s + i], a = i >= bpp ? out[o + i - bpp] : 0, b = r ? out[po + i] : 0, c = r && i >= bpp ? out[po + i - bpp] : 0; let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      out[o + i] = v & 255;
    }
  }
  return out;
}

export class PdfDoc {
  constructor(bytes) {
    this.b = bytes; this.xref = new Map(); this.cache = new Map(); this.objstm = new Map(); this.trailer = null; this.encrypted = false; this.rebuilt = false;
  }
  static async open(bytes) {
    const d = new PdfDoc(bytes);
    try { await d._readXrefChain(); await d.preload(); if (!d.trailer?.Root || !(d.resolve(d.trailer.Root))) throw new Error('bad root'); }
    catch { d.xref = new Map(); d.cache = new Map(); d.objstm = new Map(); d.trailer = null; await d._rebuild(); }
    if (!d.trailer || !d.trailer.Root) throw new Error('PDF structure not readable');
    d.encrypted = !!d.trailer.Encrypt;
    return d;
  }
  _lastIndexOf(str, from) { const b = this.b, n = str.length; for (let i = Math.min(from, b.length - n); i >= 0; i--) { let k = 0; while (k < n && b[i + k] === str.charCodeAt(k)) k++; if (k === n) return i; } return -1; }
  async _readXrefChain() {
    const sx = this._lastIndexOf('startxref', this.b.length); if (sx < 0) throw new Error('no startxref');
    const lx = new Lexer(this.b, sx + 9); let off = lx.next(); if (!Number.isInteger(off)) throw new Error('bad startxref');
    const seen = new Set(); const queue = [off];
    while (queue.length) {
      off = queue.shift(); if (seen.has(off) || off < 0 || off >= this.b.length) continue; seen.add(off);
      const tr = await this._readOneXref(off); if (!this.trailer) this.trailer = tr; else for (const k in tr) if (!(k in this.trailer)) this.trailer[k] = tr[k];
      if (tr.XRefStm !== undefined) queue.push(tr.XRefStm); if (tr.Prev !== undefined) queue.push(tr.Prev);
    }
  }
  async _readOneXref(off) {
    const lx = new Lexer(this.b, off); lx.skipWs();
    if (this.b[lx.p] === 120) { // "xref"
      lx.next();
      for (;;) {
        lx.skipWs(); const save = lx.p; const a = lx.next();
        if (a instanceof Op && a.o === 'trailer') break;
        const n = lx.next(); if (!Number.isInteger(a) || !Number.isInteger(n)) { lx.p = save; throw new Error('bad xref subsection'); }
        for (let i = 0; i < n; i++) {
          const o = lx.next(), g = lx.next(), t = lx.next();
          if (!(t instanceof Op)) throw new Error('bad xref entry');
          const num = a + i; if (!this.xref.has(num)) this.xref.set(num, t.o === 'n' ? { type: 1, off: o, gen: g } : { type: 0 });
        }
      }
      return parseValue(lx, true);
    }
    const o = this._parseIndirectAt(off); if (!(o.value instanceof Stream)) throw new Error('xref stream expected');
    const d = o.value.dict, data = await this.decode(o.value), W = d.W, size = d.Size, idx = d.Index || [0, size]; let p = 0;
    const rd = (n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + data[p++]; return v; };
    for (let s = 0; s < idx.length; s += 2) for (let i = 0; i < idx[s + 1]; i++) {
      const t = W[0] ? rd(W[0]) : 1, f2 = rd(W[1]), f3 = rd(W[2]), num = idx[s] + i;
      if (this.xref.has(num)) continue;
      this.xref.set(num, t === 1 ? { type: 1, off: f2, gen: f3 } : t === 2 ? { type: 2, stm: f2, idx: f3 } : { type: 0 });
    }
    return d;
  }
  _parseIndirectAt(off) {
    const lx = new Lexer(this.b, off); const num = lx.next(), gen = lx.next(), kw = lx.next();
    if (!Number.isInteger(num) || !(kw instanceof Op) || kw.o !== 'obj') throw new Error('bad object header at ' + off);
    const v = parseValue(lx, true);
    const save = lx.p, k = lx.next();
    if (k instanceof Op && k.o === 'stream' && v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Ref)) {
      let p = lx.p; if (this.b[p] === 13) p++; if (this.b[p] === 10) p++;
      let len = v.Length; if (len instanceof Ref) { try { len = this.get(len.num); } catch { len = undefined; } }
      let end = -1;
      if (Number.isInteger(len) && p + len <= this.b.length) { const l2 = new Lexer(this.b, p + len); const e = l2.next(); if (e instanceof Op && e.o === 'endstream') end = p + len; }
      if (end < 0) { // search for endstream
        const pat = 'endstream'; let i = p; const b = this.b; end = this.b.length;
        for (; i < b.length - 9; i++) if (b[i] === 101 && b[i + 1] === 110 && b[i + 2] === 100 && b[i + 3] === 115 && String.fromCharCode(...b.subarray(i, i + 9)) === pat) { end = i; if (b[end - 1] === 10) end--; if (b[end - 1] === 13) end--; break; }
      }
      return { num, gen, value: new Stream(v, this.b.subarray(p, end)) };
    }
    lx.p = save; return { num, gen, value: v };
  }
  async _rebuild() { // scan the whole file for "n g obj" markers (damaged xref)
    this.rebuilt = true; const b = this.b; const s = new TextDecoder('latin1').decode(b);
    let m, trailer = null;
    // recompute exact offsets
    const re2 = /(\d{1,10})\s+(\d{1,5})\s+obj\b/g; this.xref = new Map(); while ((m = re2.exec(s))) this.xref.set(+m[1], { type: 1, off: m.index, gen: +m[2] });
    const tre = /trailer\s*<</g; while ((m = tre.exec(s))) { try { const t = parseValue(new Lexer(b, m.index + 7), true); if (t.Root) trailer = { ...(trailer || {}), ...t }; } catch { /* next */ } }
    for (const [n, e] of [...this.xref]) { // xref streams / object streams
      try { const o = this.get(n); if (o instanceof Stream) { const t = o.dict.Type?.n; if (t === 'XRef' && o.dict.Root && !trailer?.Root) trailer = { ...o.dict }; if (t === 'ObjStm') { const objs = await this._loadObjStm(n); void objs; for (let i = 0; i < objs.nums.length; i++) if (!this.xref.has(objs.nums[i]) || this.xref.get(objs.nums[i]).type !== 1) this.xref.set(objs.nums[i], { type: 2, stm: n, idx: i }); } } else if (!trailer?.Root && o && o.Type?.n === 'Catalog') trailer = { ...(trailer || {}), Root: new Ref(n, e.gen) }; } catch { /* skip broken object */ }
    }
    this.trailer = trailer;
  }
  async _loadObjStm(num) {
    let r = this.objstm.get(num); if (r) return r;
    const st = this.get(num), data = await this.decode(st), lx = new Lexer(data, 0), n = st.dict.N, first = st.dict.First, nums = [], offs = [];
    for (let i = 0; i < n; i++) { nums.push(lx.next()); offs.push(lx.next()); }
    r = { data, nums, offs, first, objs: [] }; this.objstm.set(num, r); return r;
  }
  // synchronous get for non-compressed objects; compressed objects must have been preloaded with `await preload(num)`.
  get(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    const e = this.xref.get(num); let v = null;
    if (e?.type === 1) { try { v = this._parseIndirectAt(e.off).value; } catch { v = null; } }
    else if (e?.type === 2) {
      const os = this.objstm.get(e.stm); if (!os) throw new Error('NEEDLOAD ' + e.stm);
      let i = e.idx; if (os.nums[i] !== num) i = os.nums.indexOf(num);
      if (i >= 0) { try { v = parseValue(new Lexer(os.data, os.first + os.offs[i]), true); } catch { v = null; } }
    }
    this.cache.set(num, v); return v;
  }
  async preload() { // load every object stream once (cheap; needed so that get() stays synchronous)
    for (const [, e] of this.xref) if (e.type === 2 && !this.objstm.has(e.stm)) await this._loadObjStm(e.stm);
  }
  resolve(x) { let n = 0; while (x instanceof Ref && n++ < 32) x = this.get(x.num); return x; }
  async catalog() { await this.preload(); return this.resolve(this.trailer.Root); }
  // dict lookup helper with resolving
  val(d, k) { return d ? this.resolve(d[k]) : undefined; }
  pages() { // flat list of {dict, ref, inherited}
    const out = [], seen = new Set();
    const walk = (ref, inh) => {
      const node = this.resolve(ref); if (!node || seen.has(node) || typeof node !== 'object') return; seen.add(node);
      const here = { ...inh }; for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (node[k] !== undefined) here[k] = node[k];
      const kids = this.resolve(node.Kids);
      if (Array.isArray(kids) && node.Type?.n !== 'Page') for (const k of kids) walk(k, here); else out.push({ dict: node, ref, inh: here });
    };
    walk(this.resolve(this.trailer.Root).Pages, {}); return out;
  }
  async decode(stream) {
    let f = this.resolve(stream.dict.Filter), p = this.resolve(stream.dict.DecodeParms ?? stream.dict.DP);
    if (f === undefined) return stream.raw;
    const fl = Array.isArray(f) ? f.map(x => this.resolve(x)) : [f], pl = Array.isArray(p) ? p.map(x => this.resolve(x)) : [p];
    let d = stream.raw;
    for (let i = 0; i < fl.length; i++) {
      const n = fl[i]?.n;
      if (n === 'FlateDecode' || n === 'Fl') { d = await inflate(d); const pm = pl[i] ? Object.fromEntries(Object.entries(pl[i]).map(([k, v]) => [k, this.resolve(v)])) : null; if (pm) d = unpredict(d, pm); }
      else throw new Error('unsupported filter ' + n);
    }
    return d;
  }
}

// ------------ serialising + copying ------------
const nameStr = (s) => '/' + s.replace(/[^A-Za-z0-9._+-]/g, c => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const SKIP = new Set(['Parent', 'StructParent', 'StructParents', 'PieceInfo', 'Metadata', 'Thumb', 'B', 'LastModified']);
export class Copier {
  constructor(doc, w) { this.doc = doc; this.w = w; this.map = new Map(); this.unwritten = new Set(); this.depth = 0; this.bytes = 0; }
  ser(v) {
    if (v instanceof Ref) return this.copyRef(v) + ' 0 R';
    if (v instanceof Name) return nameStr(v.n);
    if (v instanceof Str) { let h = '<'; for (const c of v.b) h += c.toString(16).padStart(2, '0'); return h + '>'; }
    if (Array.isArray(v)) return '[' + v.map(x => this.ser(x)).join(' ') + ']';
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : (String(v).includes('e') ? v.toFixed(8) : String(v));
    if (typeof v === 'boolean') return String(v);
    if (v instanceof Stream) throw new Error('direct stream');
    return this.dict(v);
  }
  dict(d, skipKeys) { let s = '<<'; for (const k in d) { if (SKIP.has(k) || (skipKeys && skipKeys.has(k))) continue; s += nameStr(k) + ' ' + this.ser(d[k]) + ' '; } return s + '>>'; }
  copyRef(r) {
    let id = this.map.get(r.num); if (id) return id;
    id = this.w.alloc(); this.map.set(r.num, id); this.unwritten.add(id);
    if (++this.depth > 400) throw new Error('object graph too deep');
    try {
      const o = this.doc.get(r.num);
      if (o instanceof Stream) {
        const d = this.dict(o.dict, new Set(['Length'])); this.w.rawStream(id, d.slice(2, -2), o.raw); this.bytes += o.raw.length;
      } else this.w.obj(id, o === undefined ? 'null' : this.ser(o));
      this.unwritten.delete(id);
    } finally { this.depth--; }
    return id;
  }
  flush() { for (const id of this.unwritten) this.w.obj(id, 'null'); this.unwritten.clear(); }
}
export { latin1 };
