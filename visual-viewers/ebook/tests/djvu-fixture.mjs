// Test-only DjVu writer: a ZP encoder (arithmetic coder), a JB2 encoder and a DjVu file bundler. It makes tiny bitonal DjVu files (single page and
// multi-page with a shared symbol dictionary) together with the exact page bitmaps they must decode to. The decoder itself was checked against a real
// third-party scanned DjVu file while it was written; these generated files keep that checked behaviour under test without shipping anyone's file.
import { PROB, THRESH, MPS_NEXT, LPS_NEXT } from '../djvu-zp.mjs';

class ZpEnc {
  constructor() { this.a = 0; this.subend = 0; this.acc = 0xffffffn; this.nacc = 24; this.skip = 3; this.out = []; }
  put(b) { if (this.skip > 0) this.skip--; else this.out.push(b & 255); }
  borrow() { for (let i = this.out.length - 1; i >= 0; i--) { if (this.out[i] > 0) { this.out[i]--; return; } this.out[i] = 255; } }
  shift(k) {
    const term = ((1n << BigInt(k)) - 1n) - BigInt(this.subend >> (16 - k));
    this.subend = (this.subend << k) & 0xffff; this.a = (this.a << k) & 0xffff;
    const nacc = this.nacc + k, acc = (this.acc << BigInt(k)) + term;   // term may be negative only transiently
    let accU = acc & ((1n << 64n) - 1n);
    if ((accU >> BigInt(nacc)) !== 0n) this.borrow();
    this.acc = accU & ((1n << BigInt(nacc)) - 1n); this.nacc = nacc;
    while (this.nacc >= 40) { this.nacc -= 8; this.put(Number((this.acc >> BigInt(this.nacc)) & 255n)); }
    this.acc &= (1n << BigInt(this.nacc)) - 1n;
  }
  renorm() { const k = Math.clz32(((~(this.a << 16)) >>> 0)); if (k > 0) this.shift(k); }
  lps(ctx, i, z0) { const z = Math.min(z0, 0x6000 + ((z0 + this.a) >> 2)); ctx[i] = LPS_NEXT[ctx[i]]; const zc = 0x10000 - z; this.subend += zc; this.a += zc; this.renorm(); }
  mps(ctx, i, z0) { const z = Math.min(z0, 0x6000 + ((z0 + this.a) >> 2)); if ((this.a & 0xffff) >= THRESH[ctx[i]]) ctx[i] = MPS_NEXT[ctx[i]]; this.a = z; this.shift(1); }
  bit(ctx, i, bit) {
    const st = ctx[i], mps = st & 1, z = this.a + PROB[st];
    if (bit !== mps) this.lps(ctx, i, z); else if (z >= 0x8000) this.mps(ctx, i, z); else this.a = z;
  }
  finish() {
    if (this.subend > 0x8000) this.subend = 0x10000; else if (this.subend > 0) this.subend = 0x8000;
    if (this.subend !== 0) this.shift(1);
    let v = Number(this.acc & 0xffffffffn) | 0xff000000; v >>>= 0; let t = 0; while (t < 24 && ((v >>> t) & 1)) t++;
    this.acc >>= BigInt(t); this.nacc -= t;
    while (this.nacc >= 8) { this.nacc -= 8; this.put(Number((this.acc >> BigInt(this.nacc)) & 255n)); }
    if (this.nacc > 0) { const pad = 8 - this.nacc; this.put(Number(((this.acc << BigInt(pad)) | ((1n << BigInt(pad)) - 1n)) & 255n)); }
    while (this.out.length < 2) this.out.push(255);
    return Uint8Array.from(this.out);
  }
}
class Num { constructor() { this.ctx = [0, 0]; this.l = [0, 0]; this.r = [0, 0]; } child(s, n) { if (!s[n]) { s[n] = this.ctx.length; this.ctx.push(0); this.l.push(0); this.r.push(0); } return s[n]; } }
function encNum(z, num, v, low, high) {
  let neg = false, cutoff = 0, phase = 1, range = 0xffffffff, node = 1; const cb = new Uint8Array(1);
  while (range !== 1) {
    let d;
    if (low >= cutoff) d = 1;
    else if (high >= cutoff) { d = v >= cutoff ? 1 : 0; cb[0] = num.ctx[node]; z.bit(cb, 0, d); num.ctx[node] = cb[0]; }
    else d = 0;
    node = d ? num.child(num.r, node) : num.child(num.l, node);
    if (phase === 1) { neg = !d; if (neg) { const t = -low - 1; low = -high - 1; high = t; v = -v - 1; } phase = 2; cutoff = 1; }
    else if (phase === 2) { if (!d) { phase = 3; range = Math.floor((cutoff + 1) / 2); if (range === 1) cutoff = 0; else cutoff -= Math.floor(range / 2); } else cutoff = cutoff * 2 + 1; }
    else { range = Math.floor(range / 2); if (range === 0) range = 1; if (range !== 1) { if (!d) cutoff -= Math.floor(range / 2); else cutoff += Math.floor(range / 2); } else if (!d) cutoff -= 1; }
  }
}
// a symbol: {w, h, d} with d[r*w+c], row 0 = bottom
const px = (b, r, c) => (r < 0 || c < 0 || r >= b.h || c >= b.w ? 0 : b.d[r * b.w + c]);
function encDirect(z, ctx, b) {
  for (let row = b.h - 1; row >= 0; row--) for (let col = 0; col < b.w; col++) {
    const i = (px(b, row + 2, col - 1) << 9) | (px(b, row + 2, col) << 8) | (px(b, row + 2, col + 1) << 7) | (px(b, row + 1, col - 2) << 6) | (px(b, row + 1, col - 1) << 5) | (px(b, row + 1, col) << 4) | (px(b, row + 1, col + 1) << 3) | (px(b, row + 1, col + 2) << 2) | (px(b, row, col - 2) << 1) | px(b, row, col - 1);
    z.bit(ctx, i, b.d[row * b.w + col]);
  }
}
const med = (a, b, c) => ((a >= b && a <= c) || (a <= b && a >= c) ? a : (b >= a && b <= c) || (b <= a && b >= c) ? b : c);

// Encodes a page (or, with dict: true, a dictionary). items: [{op:'new'|'newBlit'|'blit'|'copy', sym, idx, x, y, newline}] (x, y = left / bottom of the symbol, page coordinates, bottom origin)
export function jb2Encode({ width, height, items, dict = false, inherit = 0 }) {
  const z = new ZpEnc(), typeN = new Num(), sizeN = new Num(), wN = new Num(), hN = new Num(), inhN = new Num(), idxN = new Num(), hoff = new Num(), voff = new Num(), shoff = new Num(), svoff = new Num();
  const dctx = new Uint8Array(1024), off = new Uint8Array(1), flag = new Uint8Array(1);
  if (inherit) { encNum(z, typeN, 9, 0, 11); encNum(z, inhN, inherit, 0, 262142); }
  encNum(z, typeN, 0, 0, 11); encNum(z, sizeN, width, 0, 262142); encNum(z, sizeN, height, 0, 262142); z.bit(flag, 0, 0);
  let firstLeft = -1, firstBottom = height - 1, lastRight = 0, base = [0, 0, 0], bi = -1;
  const coords = (s, it) => {
    if (it.newline) { z.bit(off, 0, 1); encNum(z, hoff, it.x - firstLeft, -262143, 262142); encNum(z, voff, it.y - firstBottom + s.h - 1, -262143, 262142); firstLeft = it.x; firstBottom = it.y; base = [it.y, it.y, it.y]; }
    else { z.bit(off, 0, 0); encNum(z, shoff, it.x - lastRight, -262143, 262142); encNum(z, svoff, it.y - med(base[0], base[1], base[2]), -262143, 262142); }
    bi = (bi + 1) % 3; base[bi] = it.y; lastRight = it.x + s.w - 1;
  };
  let nsym = inherit;
  for (const it of items) {
    if (it.op === 'new' || it.op === 'newBlit' || it.op === 'blit') {
      encNum(z, typeN, it.op === 'new' ? 2 : it.op === 'newBlit' ? 1 : 3, 0, 11);
      encNum(z, wN, it.sym.w, 0, 262142); encNum(z, hN, it.sym.h, 0, 262142); encDirect(z, dctx, it.sym);
      if (it.op !== 'new') coords(it.sym, it);
      if (it.op !== 'blit') nsym++;
    } else if (it.op === 'copy') {
      encNum(z, typeN, 7, 0, 11); encNum(z, idxN, it.idx, 0, nsym - 1); coords(it.sym, it);
    }
  }
  encNum(z, typeN, 11, 0, 11);
  return z.finish();
}

const be32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], str = s => [...s].map(c => c.charCodeAt(0));
const chunk = (id, data) => { const a = [...str(id), ...be32(data.length), ...data]; if (data.length & 1) a.push(0); return a; };
const form = (type, chunks) => { const body = [...str(type), ...chunks.flat()]; return [...str('FORM'), ...be32(body.length), ...body]; };
const info = (w, h, dpi = 300) => chunk('INFO', [w >> 8, w & 255, h >> 8, h & 255, 24, 0, dpi & 255, dpi >> 8, 22, 1]);

// Symbols: simple letter-like shapes. A page is built from placed symbols; expected bits are painted independently of the decoder.
export function glyph(n) { // n 0..4: bar, box, L, T, dot-block
  const w = 6 + n, h = 9 + (n % 3), d = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    let on = false;
    if (n === 0) on = c >= 2 && c <= 3; else if (n === 1) on = r === 0 || r === h - 1 || c === 0 || c === w - 1; else if (n === 2) on = c < 2 || r < 2; else if (n === 3) on = r >= h - 2 || c === (w >> 1); else on = ((r >> 1) + (c >> 1)) % 2 === 0;
    d[r * w + c] = on ? 1 : 0;
  }
  return { w, h, d };
}
export function paintExpected(width, height, placed) { // returns bits top row first
  const bits = new Uint8Array(width * height);
  for (const p of placed) for (let r = 0; r < p.sym.h; r++) for (let c = 0; c < p.sym.w; c++) if (p.sym.d[r * p.sym.w + c]) { const X = p.x + c, Y = p.y + r; if (X >= 0 && X < width && Y >= 0 && Y < height) bits[(height - 1 - Y) * width + X] = 1; }
  return bits;
}
// A page layout: 5 lines of 9 symbols. With dictSyms the page copies them from a shared dictionary; without, each symbol is drawn directly ("blit" records).
export function makePage(width, height, seed, dictSyms) {
  const items = [], placed = []; let y = height - 20;
  for (let line = 0; line < 5; line++) {
    let x = 8 + seed, newline = true;
    for (let k = 0; k < 9; k++) {
      const gi = (k * 3 + line + seed) % 5, sym = dictSyms ? dictSyms[gi] : glyph(gi);
      items.push(dictSyms ? { op: 'copy', idx: gi, sym, x, y, newline } : { op: 'blit', sym, x, y, newline });
      placed.push({ sym, x, y }); newline = false; x += sym.w + 2 + (k % 3);
    }
    y -= 16;
  }
  return { items, placed };
}
// single page: {file: Uint8Array, expected, width, height}
export function makeSinglePage(width = 120, height = 100) {
  const { items, placed } = makePage(width, height, 0, null);
  const sj = chunk('Sjbz', [...jb2Encode({ width, height, items })]);
  return { file: Uint8Array.from([...str('AT&T'), ...form('DJVU', [info(width, height), sj])]), expected: paintExpected(width, height, placed), width, height };
}
// multi-page book: a shared dictionary (DJVI + INCL) and n pages that copy its symbols. The directory chunk holds no readable page list, so the reader's FORM scan is exercised.
export function makeBook(n = 4, width = 120, height = 100) {
  const syms = [0, 1, 2, 3, 4].map(glyph);
  const djbz = chunk('Djbz', [...jb2Encode({ width: 0, height: 0, dict: true, items: syms.map(sym => ({ op: 'new', sym })) })]);
  const parts = [form('DJVI', [djbz])]; const expected = [];
  const dirm = chunk('DIRM', [0x81, 0, n + 1, ...Array((n + 1) * 4).fill(0), 0, 0, 0, 0]);
  for (let p = 0; p < n; p++) {
    const { items, placed } = makePage(width, height, p * 3, syms);
    const inc = chunk('INCL', str('dict.iff'));
    // the page copies symbols 0..4 of the inherited dictionary: the stream starts with a "required dictionary" record
    const sj = chunk('Sjbz', [...jb2Encode({ width, height, items, inherit: 5 })]);
    parts.push(form('DJVU', [info(width, height), inc, sj])); expected.push(paintExpected(width, height, placed));
  }
  const body = [...str('DJVM'), ...dirm, ...parts.flat()];
  return { file: Uint8Array.from([...str('AT&T'), ...str('FORM'), ...be32(body.length), ...body]), expected, width, height, pages: n };
}
// a page that only has a wavelet picture layer (BG44): opens, shows the friendly "picture page" note
export function makePicturePage() {
  return Uint8Array.from([...str('AT&T'), ...form('DJVU', [info(64, 64), chunk('BG44', [0, 1, 0, 0, 64, 0, 64, 0, 0, 0, 0, 0])])]);
}
// a book with `gapBytes` of junk (a sparse hole on disk) between its two pages: the reader must skip it by size, never read it. Written straight to `path`.
export async function writeHugeBook(path, gapBytes) {
  const fs = await import('node:fs/promises'), syms = [0, 1, 2, 3, 4].map(glyph), W = 120, H = 100;
  const mk = seed => { const { items, placed } = makePage(W, H, seed, syms); return { form: form('DJVU', [info(W, H), chunk('INCL', str('dict.iff')), chunk('Sjbz', [...jb2Encode({ width: W, height: H, items, inherit: 5 })])]), expected: paintExpected(W, H, placed) }; };
  const dj = form('DJVI', [chunk('Djbz', [...jb2Encode({ width: 0, height: 0, dict: true, items: syms.map(sym => ({ op: 'new', sym })) })])]);
  const a = mk(0), b = mk(3), dirm = chunk('DIRM', [0x81, 0, 3, ...Array(12).fill(0), 0, 0, 0, 0]);
  const padHead = [...str('PAD '), ...be32(gapBytes)];
  const total = 4 + 4 + 4 + dirm.length + dj.length + a.form.length + padHead.length + gapBytes + (gapBytes & 1) + b.form.length;
  const outer = total - 8; // size of FORM:DJVM body when the declared size fits 32 bits
  if (outer > 0xffffffff) throw new Error('gap too large');
  const fh = await fs.open(path, 'w');
  let pos = 0; const w = async arr => { await fh.write(Uint8Array.from(arr), 0, arr.length, pos); pos += arr.length; };
  await w([...str('AT&T'), ...str('FORM'), ...be32(outer), ...str('DJVM'), ...dirm, ...dj, ...a.form, ...padHead]);
  pos += gapBytes + (gapBytes & 1); await w(b.form); await fh.truncate(pos); await fh.close();
  return { expected: [a.expected, b.expected], width: W, height: H };
}

// a single bitonal page of any size (page areas over 64 MP use the reduced decoding path): {file, black (exact black pixel count), width, height}
export function makeBigPage(width, height) {
  const { items, placed } = makePage(width, height, 0, null), sj = chunk('Sjbz', [...jb2Encode({ width, height, items })]);
  return { file: Uint8Array.from([...str('AT&T'), ...form('DJVU', [info(width, height), sj])]), black: placed.reduce((a, q) => a + q.sym.d.reduce((x, y) => x + y, 0), 0), width, height };
}
