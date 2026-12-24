// HMP: reads a PDF from a Blob / File through random-access slices (MIT, HMP-written from ISO 32000-1: cross-reference tables and streams,
// object streams, page tree). Memory does not grow with the size of the file: only the tail, the cross-reference data and the objects
// asked for are read. Shared by pdf-pictures.mjs (pictures as an incremental update), ocr-pdf-write.mjs (recognised text as an
// incremental update) and password/pdf-encrypt.mjs (streaming rewrite). Not password-aware: the callers decrypt what they need.
import { Lexer, parseValue, Ref, Stream, Op, PdfDoc } from './pdf-objs.mjs?v=d7a6faf0';

const friendly = (code, msg) => Object.assign(new Error(msg), { code, friendly: true });
const BAD_PDF = () => friendly('damaged', 'This PDF could not be prepared for adding pictures.');
const dec = new PdfDoc(new Uint8Array(0));   // only used for its stream decoder (Flate + predictors)
const BLK = 65536, WIN = 4 * 1048576, WIN_MAX = 262144;
export class LazyStream { constructor(dict, pos, len) { this.dict = dict; this.pos = pos; this.len = len; } }
// ---------------------------------------------------------------- reading a PDF from a Blob (bounded memory)
export class Rd {
  constructor(src) { this.src = src; this.size = src.size ?? src.length; this.blocks = new Map(); this.wins = new Map(); this.missWin = -1; this.misses = 0; }
  // Small reads (objects, xref rows) are served from 4 MiB aligned windows, the last two kept (loaded once a window has had 4 small reads): many small objects cost one Blob slice per window.
  // Big reads (stream bodies, copied in pieces) go straight to the Blob and are not cached.
  async slice(a, b) {
    a = Math.max(0, a); b = Math.min(this.size, b); if (b <= a) return new Uint8Array(0);
    if (this.src instanceof Uint8Array) return this.src.subarray(a, b);
    if (b - a > WIN_MAX) return new Uint8Array(await this.src.slice(a, b).arrayBuffer());
    const w0 = Math.floor(a / WIN), w1 = Math.floor((b - 1) / WIN);
    if (w0 !== w1) return new Uint8Array(await this.src.slice(a, b).arrayBuffer());   // straddles a window edge: rare, one direct slice
    let k = this.wins.get(w0);
    if (k) { this.wins.delete(w0); this.wins.set(w0, k); }
    else {   // a window is only worth loading once small reads keep landing in it (many small objects); a few scattered reads stay direct slices
      if (this.missWin !== w0) { this.missWin = w0; this.misses = 0; }
      if (++this.misses < 4) return new Uint8Array(await this.src.slice(a, b).arrayBuffer());
      k = new Uint8Array(await this.src.slice(w0 * WIN, Math.min(this.size, (w0 + 1) * WIN)).arrayBuffer()); this.wins.set(w0, k); if (this.wins.size > 2) this.wins.delete(this.wins.keys().next().value);
    }
    return k.subarray(a - w0 * WIN, b - w0 * WIN);
  }
  async _blk(i) {
    let k = this.blocks.get(i); if (k) { this.blocks.delete(i); this.blocks.set(i, k); return k; }
    k = await this.slice(i * BLK, (i + 1) * BLK); this.blocks.set(i, k); if (this.blocks.size > 64) this.blocks.delete(this.blocks.keys().next().value); return k;
  }
  async read(a, b) {
    b = Math.min(b, this.size); if (b <= a) return new Uint8Array(0);
    const i0 = Math.floor(a / BLK); if (b - a <= BLK && Math.floor((b - 1) / BLK) === i0) { const k = await this._blk(i0); return k.subarray(a - i0 * BLK, b - i0 * BLK); }
    return this.slice(a, b);
  }
}
export const lat = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return s; };

export class PdfFile {
  constructor(rd) { this.rd = rd; this.H = 0; this.sections = []; this.trailer = null; this.cache = new Map(); this.stms = new Map(); this.crypt = null; this.prev = -1; this.maxNum = 0; }
  async open() {
    const rd = this.rd, head = lat(await rd.slice(0, 1024)), h = head.indexOf('%PDF-'); if (h < 0) throw BAD_PDF(); this.H = h;
    let tail = lat(await rd.slice(rd.size - 8192, rd.size)), i = tail.lastIndexOf('startxref');
    if (i < 0) { tail = lat(await rd.slice(rd.size - 1048576, rd.size)); i = tail.lastIndexOf('startxref'); }
    if (i < 0) throw BAD_PDF();
    const m = /^startxref\s+(\d+)/.exec(tail.slice(i)); if (!m) throw BAD_PDF();
    this.prev = +m[1]; const queue = [this.prev], seen = new Set();
    while (queue.length) {
      const off = queue.shift(); if (seen.has(off) || off < 0 || off + this.H >= rd.size) continue; seen.add(off);
      const main = !this._hyb; this._hyb = false;
      const sec = await this._readSection(off); this.sections.push(sec);
      if (main || !this.trailer) { if (!this.trailer) this.trailer = { ...sec.trailer }; else for (const k in sec.trailer) if (!(k in this.trailer)) this.trailer[k] = sec.trailer[k]; }
      if (sec.trailer.Prev !== undefined) queue.push(sec.trailer.Prev);
      if (sec.trailer.XRefStm !== undefined) { queue.unshift(sec.trailer.XRefStm); this._hyb = true; }
      if (this.sections.length > 5000) throw BAD_PDF();
    }
    if (!this.trailer?.Root) throw BAD_PDF();
    let mx = Number(this.trailer.Size) || 0;
    for (const s of this.sections) for (const q of s.subs) mx = Math.max(mx, q.first + q.count);
    this.maxNum = mx;
  }
  async _readSection(off) {
    const abs = off + this.H, win = await this.rd.slice(abs, abs + 64), lx = new Lexer(win, 0); lx.skipWs();
    if (win[lx.p] === 120) return this._readTable(abs + lx.p + 4);
    const o = await this.parseAt(abs); if (!(o.value instanceof LazyStream)) throw BAD_PDF();
    const d = o.value.dict, data = await dec.decode(new Stream(d, await this.rd.slice(o.value.pos, o.value.pos + o.value.len)));
    const W = d.W, size = d.Size; if (!Array.isArray(W) || W.length < 3) throw BAD_PDF();
    const idx = d.Index || [0, size], rl = W[0] + W[1] + W[2], subs = []; let row = 0;
    for (let s = 0; s + 1 < idx.length; s += 2) { subs.push({ first: idx[s], count: idx[s + 1], row }); row += idx[s + 1]; }
    return { kind: 'stm', W, rl, subs, data, trailer: d };
  }
  async _readTable(p) {
    const subs = [];
    for (;;) {
      const win = await this.rd.slice(p, p + 4096), lx = new Lexer(win, 0); lx.skipWs();
      const a = lx.next();
      if (a instanceof Op && a.o === 'trailer') {
        const tw = await this.rd.slice(p + lx.p, p + lx.p + 262144), trailer = parseValue(new Lexer(tw, 0), true);
        return { kind: 'table', subs, trailer };
      }
      const n = lx.next(); if (!Number.isInteger(a) || !Number.isInteger(n)) throw BAD_PDF();
      let e = lx.p; while (win[e] === 32 || win[e] === 10 || win[e] === 13) e++;
      let k = 0; while (k < 2 && (win[e + 18 + k] === 32 || win[e + 18 + k] === 10 || win[e + 18 + k] === 13)) k++;
      const len = 18 + (k || 2);
      subs.push({ first: a, count: n, pos: p + e, len }); p += e + n * len;
    }
  }
  async lookup(num) {
    for (const s of this.sections) {
      for (const q of s.subs) {
        if (num < q.first || num >= q.first + q.count) continue;
        if (s.kind === 'table') {
          const b = await this.rd.read(q.pos + (num - q.first) * q.len, q.pos + (num - q.first) * q.len + q.len), t = lat(b);
          const off = parseInt(t.slice(0, 10), 10), gen = parseInt(t.slice(11, 16), 10);
          return t[17] === 'n' && off > 0 ? { type: 1, off, gen } : { type: 0 };
        }
        let p = (q.row + num - q.first) * s.rl; const rdn = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + s.data[p++]; return v; };
        const t = s.W[0] ? rdn(s.W[0]) : 1, f2 = rdn(s.W[1]), f3 = rdn(s.W[2]);
        return t === 1 ? { type: 1, off: f2, gen: f3 } : t === 2 ? { type: 2, stm: f2, idx: f3 } : { type: 0 };
      }
    }
    return undefined;
  }
  async parseAt(abs) {
    let win = 1 << 14;
    for (;;) {
      const buf = await this.rd.slice(abs, abs + win), atEnd = abs + buf.length >= this.rd.size;
      try {
        const lx = new Lexer(buf, 0), num = lx.next(), gen = lx.next(), kw = lx.next();
        if (!Number.isInteger(num) || !(kw instanceof Op) || kw.o !== 'obj') throw Object.assign(new Error('bad object'), { fatal: true });
        const v = parseValue(lx, true), save = lx.p, k = lx.next();
        if (!atEnd && lx.p > buf.length - 64) throw new Error('eof');
        if (k instanceof Op && k.o === 'stream' && v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Ref)) {
          let p = lx.p; if (buf[p] === 13) p++; if (buf[p] === 10) p++;
          let len = v.Length; if (len instanceof Ref) len = (await this.getObj(len.num));
          const start = abs + p; let ok = false;
          if (Number.isInteger(len) && len >= 0 && start + len <= this.rd.size) { const t = lat(await this.rd.read(start + len, start + len + 24)); ok = /^\s*endstream/.test(t); }
          if (!ok) { // wrong /Length: look for "endstream"
            let q = start; len = -1;
            while (q < this.rd.size) { const c = lat(await this.rd.slice(q, q + 1048576 + 9)), i = c.indexOf('endstream'); if (i >= 0) { len = q + i - start; break; } q += 1048576; }
            if (len < 0) throw BAD_PDF();
            const t = await this.rd.slice(start + len - 2, start + len); if (t[1] === 10) len--; if (len > 0 && t[0] === 13 && t[1] === 10) len--;
          }
          return { num, gen, value: new LazyStream(v, start, len) };
        }
        void save; return { num, gen, value: v };
      } catch (e) { if (e.fatal || atEnd || win >= 64 * 1048576) throw e.fatal ? BAD_PDF() : e; win *= 8; }
    }
  }
  async getObjEx(num) {
    let c = this.cache.get(num); if (c) return c;
    const e = await this.lookup(num); let r = { value: null, gen: 0, inStm: false };
    if (e?.type === 1) { const o = await this.parseAt(e.off + this.H); if (o.num !== num) throw BAD_PDF(); r = { value: o.value, gen: o.gen, inStm: false }; }
    else if (e?.type === 2) {
      const os = await this._objStm(e.stm); let i = e.idx; if (os.nums[i] !== num) i = os.nums.indexOf(num);
      if (i >= 0) r = { value: parseValue(new Lexer(os.data, os.first + os.offs[i]), true), gen: 0, inStm: true };
    }
    if (this.cache.size > 20000) this.cache.clear(); this.cache.set(num, r); return r;
  }
  async getObj(num) { return (await this.getObjEx(num)).value; }
  async _objStm(num) {
    let os = this.stms.get(num); if (os) return os;
    const { value: st, gen } = await this.getObjEx(num); if (!(st instanceof LazyStream)) throw BAD_PDF();
    let raw = await this.rd.slice(st.pos, st.pos + st.len); if (this.crypt) raw = this.crypt.decStream(num, gen, raw);
    const data = await dec.decode(new Stream(st.dict, raw)), lx = new Lexer(data, 0), n = st.dict.N, nums = [], offs = [];
    for (let i = 0; i < n; i++) { nums.push(lx.next()); offs.push(lx.next()); }
    os = { data, nums, offs, first: st.dict.First }; this.stms.set(num, os); if (this.stms.size > 6) this.stms.delete(this.stms.keys().next().value); return os;
  }
  /** Every object number that has a live entry (plain or inside an object stream), ascending. */
  async nums() {
    const set = new Set();
    for (const s of this.sections) for (const q of s.subs) for (let i = 0; i < q.count; i++) set.add(q.first + i);
    const out = [];
    for (const n of [...set].sort((a, b) => a - b)) { const e = await this.lookup(n); if (e && (e.type === 1 || e.type === 2)) out.push(n); }
    return out;
  }
  /** Page count from the root of the page tree (0 when unknown). */
  async pageCount() { const root = await this.res(this.trailer.Root), pg = await this.res(root?.Pages); return Math.max(0, Number(await this.res(pg?.Count)) | 0); }
  async res(v) { let n = 0; while (v instanceof Ref && n++ < 32) v = await this.getObj(v.num); return v; }
  async resDeep1(d) { if (!d || typeof d !== 'object' || Array.isArray(d)) return d; const o = {}; for (const k in d) o[k] = await this.res(d[k]); return o; }
  /** The page object (0-based index) with inherited Resources / MediaBox / CropBox / Rotate. */
  async findPage(index) {
    const root = await this.res(this.trailer.Root); if (!root || !root.Pages) throw BAD_PDF();
    let node = root.Pages, idx = index, inh = {};
    for (let depth = 0; depth < 64; depth++) {
      if (!(node instanceof Ref)) throw BAD_PDF();
      const ex = await this.getObjEx(node.num), n = ex.value; if (!n || typeof n !== 'object' || n instanceof LazyStream) throw BAD_PDF();
      const here = { ...inh }; for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (n[k] !== undefined) here[k] = n[k];
      const kids = await this.res(n.Kids);
      if (!Array.isArray(kids)) { if (idx !== 0) break; return { ref: node, gen: ex.gen, inStm: ex.inStm, dict: n, inh: here }; }
      let next = null;
      for (const k of kids) {
        if (!(k instanceof Ref)) continue; const kn = await this.res(k); if (!kn || typeof kn !== 'object') continue;
        const cnt = Array.isArray(await this.res(kn.Kids)) ? Math.max(0, Number(kn.Count) | 0) : 1;
        if (idx < cnt) { next = k; break; } idx -= cnt;
      }
      if (!next) break; node = next; inh = here;
    }
    throw friendly('page', 'That page was not found in this PDF.');
  }
}

