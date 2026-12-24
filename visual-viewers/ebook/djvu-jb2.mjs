// MIT License. Copyright (c) HMP Web contributors.
// JB2 bilevel image decoder (DjVu Sjbz page masks and Djbz shared symbol dictionaries), written from the public DjVu v3 specification.
// Symbols are small bitmaps (one byte per pixel, row 0 = bottom, as in the format); the page is returned top row first.
import { ZpDecoder } from './djvu-zp.mjs';
const LIMIT_PX = 64 * 1024 * 1024, REDUCED_PX = 16 * 1024 * 1024, SYM_PX = 16 * 1024 * 1024, MAX_RECORDS = 1 << 20;

// Adaptive binary-tree number coder: decodes an integer in [low, high] with growing sets of contexts.
class Num {
  constructor() { this.ctx = [0, 0]; this.l = [0, 0]; this.r = [0, 0]; }
  child(side, n) { if (!side[n]) { side[n] = this.ctx.length; this.ctx.push(0); this.l.push(0); this.r.push(0); } return side[n]; }
}
function decodeNum(zp, num, low, high) {
  let negative = false, cutoff = 0, phase = 1, range = 0xffffffff, node = 1;
  const cbuf = new Uint8Array(1);
  while (range !== 1) {
    let d;
    if (low >= cutoff) d = 1;
    else if (high >= cutoff) { cbuf[0] = num.ctx[node]; d = zp.bit(cbuf, 0); num.ctx[node] = cbuf[0]; }
    else d = 0;
    node = d ? num.child(num.r, node) : num.child(num.l, node);
    if (phase === 1) { negative = !d; if (negative) { const t = -low - 1; low = -high - 1; high = t; } phase = 2; cutoff = 1; }
    else if (phase === 2) {
      if (!d) { phase = 3; range = Math.floor((cutoff + 1) / 2); if (range === 1) cutoff = 0; else cutoff -= Math.floor(range / 2); }
      else cutoff = cutoff * 2 + 1;
    } else {
      range = Math.floor(range / 2); if (range === 0) range = 1;
      if (range !== 1) { if (!d) cutoff -= Math.floor(range / 2); else cutoff += Math.floor(range / 2); }
      else if (!d) cutoff -= 1;
    }
  }
  return negative ? -cutoff - 1 : cutoff;
}
const bm = (w, h) => ({ w, h, d: new Uint8Array(Math.max(0, w) * Math.max(0, h)) });
const px = (b, r, c) => (r < 0 || c < 0 || r >= b.h || c >= b.w ? 0 : b.d[r * b.w + c]);

// Symbol drawn from scratch: 10-pixel context (rows above and to the left), rows decoded from the top row down.
function directBitmap(zp, ctx, w, h) {
  if (w * h > SYM_PX || w < 0 || h < 0) throw new Error('jb2-big');
  const b = bm(w, h);
  for (let row = h - 1; row >= 0; row--) {
    for (let col = 0; col < w; col++) {
      const up1 = row + 1, up2 = row + 2;
      const i = (px(b, up2, col - 1) << 9) | (px(b, up2, col) << 8) | (px(b, up2, col + 1) << 7) |
        (px(b, up1, col - 2) << 6) | (px(b, up1, col - 1) << 5) | (px(b, up1, col) << 4) | (px(b, up1, col + 1) << 3) | (px(b, up1, col + 2) << 2) |
        (px(b, row, col - 2) << 1) | px(b, row, col - 1);
      b.d[row * w + col] = zp.bit(ctx, i);
    }
  }
  return b;
}
// Symbol coded against a similar, already known symbol (the "mask"): 11-pixel context from both bitmaps, centres aligned.
function refineBitmap(zp, ctx, w, h, m) {
  if (w * h > SYM_PX || w < 0 || h < 0) throw new Error('jb2-big');
  const c = bm(w, h), cs = ((m.w - 1) >> 1) - ((w - 1) >> 1), rs = ((m.h - 1) >> 1) - ((h - 1) >> 1);
  for (let row = h - 1; row >= 0; row--) {
    for (let col = 0; col < w; col++) {
      const mr = row + rs, mc = col + cs;
      const i = (px(c, row + 1, col - 1) << 10) | (px(c, row + 1, col) << 9) | (px(c, row + 1, col + 1) << 8) | (px(c, row, col - 1) << 7) |
        (px(m, mr + 1, mc) << 6) | (px(m, mr, mc - 1) << 5) | (px(m, mr, mc) << 4) | (px(m, mr, mc + 1) << 3) |
        (px(m, mr - 1, mc - 1) << 2) | (px(m, mr - 1, mc) << 1) | px(m, mr - 1, mc + 1);
      c.d[row * w + col] = zp.bit(ctx, i);
    }
  }
  return c;
}
const median3 = (a, b, c) => ((a >= b && a <= c) || (a <= b && a >= c) ? a : (b >= a && b <= c) || (b <= a && b >= c) ? b : c);

// Decodes one JB2 stream. dictOnly: a Djbz dictionary (returns {symbols}); otherwise a page (returns {width,height,bits (top row first, 1 = black), symbols}).
export function jb2Decode(data, { shared = null, dictOnly = false } = {}) {
  const zp = new ZpDecoder(data);
  const typeN = new Num(), sizeN = new Num(), wN = new Num(), hN = new Num(), inhN = new Num(), idxN = new Num(), wdN = new Num(), hdN = new Num(), cmtLenN = new Num(), cmtN = new Num();
  const hoff = new Num(), voff = new Num(), shoff = new Num(), svoff = new Num(), habs = new Num(), vabs = new Num();
  const dctx = new Uint8Array(1024), rctx = new Uint8Array(2048), offType = new Uint8Array(1), flag = new Uint8Array(1);
  let t = decodeNum(zp, typeN, 0, 11), inherit = 0;
  if (t === 9) { inherit = decodeNum(zp, inhN, 0, 262142); t = decodeNum(zp, typeN, 0, 11); }
  let W = decodeNum(zp, sizeN, 0, 262142), H = decodeNum(zp, sizeN, 0, 262142);
  if (!dictOnly) { if (!W) W = 200; if (!H) H = 200; }
  if (zp.bit(flag, 0)) throw new Error('jb2-flag');
  const dict = [];
  if (inherit) { if (!shared || inherit > shared.symbols.length) throw new Error('jb2-dict'); for (let i = 0; i < inherit; i++) dict.push(shared.symbols[i]); }
  // A page over 64 MP is not held at full size: black pixels are counted into cells of S x S (top row first), about 16 MP of cells at most.
  const S = !dictOnly && W * H > LIMIT_PX ? Math.max(2, Math.ceil(Math.sqrt(W * H / REDUCED_PX))) : 1, RW = Math.ceil(W / S), RH = Math.ceil(H / S);
  if (S > 255) throw new Error('jb2-big');
  const page = dictOnly ? null : S > 1 ? new Uint16Array(RW * RH) : new Uint8Array(W * H); // full size: bottom row first while drawing
  let firstLeft = -1, firstBottom = H - 1, lastRight = 0, base = [0, 0, 0], bi = -1, blitPx = 0;
  const coords = (sw, sh) => {
    let x, y;
    if (zp.bit(offType, 0)) {
      const hx = decodeNum(zp, hoff, -262143, 262142), vy = decodeNum(zp, voff, -262143, 262142);
      x = firstLeft + hx; y = firstBottom + vy - sh + 1; firstLeft = x; firstBottom = y; base = [y, y, y];
    } else {
      const hx = decodeNum(zp, shoff, -262143, 262142), vy = decodeNum(zp, svoff, -262143, 262142);
      x = lastRight + hx; y = median3(base[0], base[1], base[2]) + vy;
    }
    bi = (bi + 1) % 3; base[bi] = y; lastRight = x + sw - 1; return [x, y];
  };
  const blit = (s, x, y) => {
    if (!page || s.w <= 0 || s.h <= 0) return;
    blitPx += s.w * s.h; if (blitPx > 512 * 1024 * 1024) throw new Error('jb2-big');
    if (S > 1) {
      for (let r = 0; r < s.h; r++) { const py = y + r; if (py < 0 || py >= H) continue; const row = Math.floor((H - 1 - py) / S) * RW; for (let c = 0; c < s.w; c++) { if (s.d[r * s.w + c]) { const pxx = x + c; if (pxx >= 0 && pxx < W) { const k = row + Math.floor(pxx / S); if (page[k] < S * S) page[k]++; } } } }
      return;
    }
    for (let r = 0; r < s.h; r++) { const py = y + r; if (py < 0 || py >= H) continue; for (let c = 0; c < s.w; c++) { if (s.d[r * s.w + c]) { const pxx = x + c; if (pxx >= 0 && pxx < W) page[py * W + pxx] = 1; } } }
  };
  const refSym = () => {
    if (!dict.length) throw new Error('jb2-empty');
    const idx = decodeNum(zp, idxN, 0, dict.length - 1); if (idx >= dict.length) throw new Error('jb2-index');
    const dw = decodeNum(zp, wdN, -262143, 262142), dh = decodeNum(zp, hdN, -262143, 262142);
    return { m: dict[idx], idx, dw, dh };
  };
  let totalSym = 0;
  for (let n = 0; ; n++) {
    if (n > MAX_RECORDS || zp.overrun > 16) throw new Error('jb2-truncated');
    t = decodeNum(zp, typeN, 0, 11);
    if (t === 11) break;
    if (t === 1 || t === 2 || t === 3) {
      const w = decodeNum(zp, wN, 0, 262142), h = decodeNum(zp, hN, 0, 262142);
      if ((totalSym += w * h) > 512 * 1024 * 1024) throw new Error('jb2-big');
      const b = directBitmap(zp, dctx, w, h);
      if (t !== 2) { const [x, y] = coords(b.w, b.h); blit(b, x, y); }
      if (t !== 3) dict.push(b);
    } else if (t === 4 || t === 5 || t === 6) {
      const { m, dw, dh } = refSym();
      if ((totalSym += (m.w + dw) * (m.h + dh)) > 512 * 1024 * 1024) throw new Error('jb2-big');
      const b = refineBitmap(zp, rctx, m.w + dw, m.h + dh, m);
      if (t !== 5) { const [x, y] = coords(b.w, b.h); blit(b, x, y); }
      if (t !== 6) dict.push(b);
    } else if (t === 7) {
      const idx = (() => { if (!dict.length) throw new Error('jb2-empty'); const i = decodeNum(zp, idxN, 0, dict.length - 1); if (i >= dict.length) throw new Error('jb2-index'); return i; })();
      const s = dict[idx], [x, y] = coords(s.w, s.h); blit(s, x, y);
    } else if (t === 8) {
      const w = decodeNum(zp, wN, 0, 262142), h = decodeNum(zp, hN, 0, 262142), b = directBitmap(zp, dctx, w, h);
      const left = decodeNum(zp, habs, 1, W), top = decodeNum(zp, vabs, 1, H); blit(b, left - 1, top - h);
    } else if (t === 9) { /* a repeated dictionary reference: nothing to do */ }
    else if (t === 10) { const len = decodeNum(zp, cmtLenN, 0, 262142); for (let i = 0; i < len; i++) decodeNum(zp, cmtN, 0, 255); }
    else throw new Error('jb2-record');
  }
  if (dictOnly) return { symbols: dict };
  if (S > 1) return { width: W, height: H, scale: S, rw: RW, rh: RH, counts: page, bits: null, symbols: dict };
  const bits = new Uint8Array(W * H); for (let r = 0; r < H; r++) bits.set(page.subarray(r * W, r * W + W), (H - 1 - r) * W);
  return { width: W, height: H, bits, symbols: dict };
}
