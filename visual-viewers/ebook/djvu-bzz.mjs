// MIT License. Copyright (c) HMP Web contributors.
// BZZ decoder (ZP-coded move-to-front + Burrows-Wheeler blocks) used by DjVu for the page directory and text layers.
// Written from the DjVu v3 specification. Output is capped (default 64 MB) so a damaged stream cannot exhaust memory.
import { ZpDecoder } from './djvu-zp.mjs';
const BLOCK_MAX = 4 * 1024 * 1024;
export function bzzDecode(data, maxOut = 64 * 1024 * 1024) {
  const zp = new ZpDecoder(data), ctx = new Uint8Array(300), out = [];
  let total = 0;
  const raw = n => { let v = 1; const lim = 2 ** n; while (v < lim) v = v * 2 + zp.raw(0); return v - lim; };
  for (;;) {
    const size = raw(24); if (size === 0) break;
    if (size > BLOCK_MAX || total + size > maxOut) throw new Error('bzz-too-big');
    const blk = block(zp, ctx, size); out.push(blk); total += blk.length;
  }
  const r = new Uint8Array(total); let o = 0; for (const b of out) { r.set(b, o); o += b.length; }
  return r;
}
function block(zp, ctx, size) {
  let shift = 0; if (zp.raw(0)) { shift++; if (zp.raw(0)) shift++; }
  const bits = (base, n) => { const off = base - 1, lim = 1 << n; let v = 1; while (v < lim) v = v * 2 + zp.bit(ctx, off + v); return v - lim; };
  const mtf = new Uint8Array(256); for (let i = 0; i < 256; i++) mtf[i] = i;
  const freq = [0, 0, 0, 0]; let fadd = 4, last = 3, marker = -1;
  const bwt = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    if ((i & 4095) === 0 && zp.overrun > 16) throw new Error('bzz-truncated');
    const cid = Math.min(last, 2); let pos, off = 0;
    if (zp.bit(ctx, off + cid)) pos = 0;
    else { off += 3; if (zp.bit(ctx, off + cid)) pos = 1; else { off += 3;
      if (zp.bit(ctx, off)) pos = 2 + bits(off + 1, 1);
      else { off += 2; if (zp.bit(ctx, off)) pos = 4 + bits(off + 1, 2);
      else { off += 4; if (zp.bit(ctx, off)) pos = 8 + bits(off + 1, 3);
      else { off += 8; if (zp.bit(ctx, off)) pos = 16 + bits(off + 1, 4);
      else { off += 16; if (zp.bit(ctx, off)) pos = 32 + bits(off + 1, 5);
      else { off += 32; if (zp.bit(ctx, off)) pos = 64 + bits(off + 1, 6);
      else { off += 64; if (zp.bit(ctx, off)) pos = 128 + bits(off + 1, 7); else pos = 256; } } } } } } } }
    last = pos;
    if (pos === 256) { bwt[i] = 0; marker = i; continue; }
    const sym = mtf[pos]; bwt[i] = sym;
    fadd = (fadd + (fadd >>> shift)) >>> 0;
    if (fadd > 0x10000000) { fadd >>>= 24; for (let k = 0; k < 4; k++) freq[k] >>>= 24; }
    let comb = fadd; if (pos < 4) comb = Math.min(0xffffffff, comb + freq[pos]);
    let at = pos;
    if (at >= 4) { mtf.copyWithin(4, 3, at); at = 3; }
    while (at > 0) { const pf = freq[at - 1]; if (comb >= pf) { mtf[at] = mtf[at - 1]; freq[at] = pf; at--; } else break; }
    mtf[at] = sym; freq[at] = comb;
  }
  if (marker < 0) throw new Error('bzz-marker');
  // inverse BWT
  const cnt = new Uint32Array(256), rank = new Uint32Array(size);
  for (let i = 0; i < size; i++) { if (i === marker) continue; const b = bwt[i]; rank[i] = b * 16777216 + (cnt[b] & 0xffffff); cnt[b]++; }
  const start = new Uint32Array(256); let run = 1; for (let b = 0; b < 256; b++) { start[b] = run; run += cnt[b]; }
  const out = new Uint8Array(size - 1); let follow = 0, rem = size - 1;
  while (rem > 0) { const e = rank[follow], b = Math.floor(e / 16777216), occ = e & 0xffffff; out[--rem] = b; follow = start[b] + occ; if (follow >= size) throw new Error('bzz-bad'); }
  return out;
}
