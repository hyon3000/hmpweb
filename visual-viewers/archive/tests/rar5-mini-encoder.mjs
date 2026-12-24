// MIT License. Copyright (c) HMP Web contributors.
// TEST ONLY: a tiny RAR 5 writer (literals + matches with fixed-length Huffman codes, optional filters, solid files) so that the streaming decoder can be
// tested on big solid runs without the (non-free) RAR program. The output is what a real RAR 5 reader accepts: block headers, tables, solid flag.
const crcT = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
export const crc32 = (b, c = 0) => { c = ~c >>> 0; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const vint = n => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
class W { constructor() { this.bytes = []; this.cur = 0; this.n = 0; this.total = 0; } put(v, bits) { for (let i = bits - 1; i >= 0; i--) { this.cur = (this.cur << 1) | ((v >>> i) & 1); if (++this.n === 8) { this.bytes.push(this.cur); this.cur = 0; this.n = 0; } } this.total += bits; } done() { if (this.n) this.bytes.push(this.cur << (8 - this.n)); return Uint8Array.from(this.bytes); } }
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const tableBits = (w, dc) => { // 20 bit-length codes of 5 bits, then the lengths: 306 x 9, dc x 7, 16 x 4, 44 x 6
  for (let i = 0; i < 20; i++) w.put(5, 4);
  for (const [n, l] of [[306, 9], [dc, 7], [16, 4], [44, 6]]) for (let i = 0; i < n; i++) w.put(l, 5);
};
// files: [{ size, seed, dict (bytes, max distance), filters: [{at, len, type, ch}] }]. All files form one solid run (every file after the first has the solid flag).
// -> { archive: Uint8Array } ; the expected unfiltered content is whatever the decoder makes of it (tests compare two decoder paths).
export function makeRar5(files, { dictN = 3, blockSyms = 40000 } = {}) {
  const parts = [Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])], dc = 64, maxDist = (131072 << dictN) - 1;
  let out = new Uint8Array(0), outLen = 0; const ensure = n => { if (out.length < outLen + n) { const o = new Uint8Array(Math.max(out.length * 2, outLen + n)); o.set(out.subarray(0, outLen)); out = o; } };
  const byteCat = a => { let n = 0; for (const x of a) n += x.length; const o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  files.forEach((f, fi) => {
    const R = rng(f.seed), start = outLen, end = start + f.size, blocks = []; let w = new W(), syms = 0, first = true, fl = [...(f.filters || [])].sort((a, b) => a.at - b.at), nf = 0;
    const flush = last => { const data = w.done(), T = w.total; let flg = ((T - 1) & 7) | (last ? 0x40 : 0) | (first ? 0x80 : 0); const sz = data.length, sb = []; let t = sz; do { sb.push(t & 255); t = Math.floor(t / 256); } while (t); flg |= (sb.length - 1) << 3; let ck = 0x5a ^ flg; for (const b of sb) ck ^= b; blocks.push(Uint8Array.from([flg, ck & 255, ...sb]), data); w = new W(); syms = 0; };
    const start0 = () => { if (first) tableBits(w, dc); };
    start0();
    while (outLen < end) {
      if (syms >= blockSyms) { flush(false); first = false; }
      syms++;
      if (nf < fl.length && outLen - start >= fl[nf].at) { // a filter record applying to the next `len` bytes
        const f0 = fl[nf++]; w.put(256, 9); w.put(0, 2); w.put(0, 8); const lv = f0.len; w.put(2, 2); w.put(lv & 255, 8); w.put((lv >> 8) & 255, 8); w.put((lv >> 16) & 255, 8); w.put(f0.type, 3); if (f0.type === 0) w.put(f0.ch - 1, 5); continue;
      }
      // the filter record above puts the block start at the current position (bs = 0)
      const r = R(), avail = outLen;
      if (r < 0.55 || avail < 8) { const b = Math.floor(R() * 256); w.put(b, 9); ensure(1); out[outLen++] = b; continue; }
      let dist = 1 + Math.floor(Math.pow(R(), 3) * Math.min(avail, maxDist, f.dict || maxDist)); if (dist > avail) dist = avail;
      let L = 2 + Math.floor(Math.pow(R(), 4) * 200); L = Math.min(L, end - outLen); if (L < 2) { const b = 7; w.put(b, 9); ensure(1); out[outLen++] = b; continue; }
      const adj = (dist > 0x100 ? 1 : 0) + (dist > 0x2000 ? 1 : 0) + (dist > 0x40000 ? 1 : 0), enc = L - adj; if (enc < 2) { w.put(1, 9); ensure(1); out[outLen++] = 1; continue; }
      // length slot
      let slot, extra = 0, eb = 0; if (enc - 2 < 8) slot = enc - 2; else { const v = enc - 2; const k = 31 - Math.clz32(v); eb = k - 2; slot = (k << 2) - 4 + ((v >> eb) & 3) + 4 - 4; slot = ((eb + 1) << 2) | ((v >> eb) & 3); extra = v & ((1 << eb) - 1); }
      w.put(262 + slot, 9); if (eb) w.put(extra, eb);
      const v = dist - 1; let ds, dbits = 0, hi = 0, low = 0;
      if (v < 4) ds = v; else { const db = 31 - Math.clz32(v) - 1, b = (v >> db) & 1; ds = ((db + 1) << 1) | b; const rest = v - ((2 | b) << db); if (db >= 4) { hi = rest >> 4; low = rest & 15; dbits = db - 4; } else { hi = rest; dbits = db; low = -1; } }
      w.put(ds, 7); if (v >= 4) { if (low >= 0) { if (dbits) w.put(hi, dbits); w.put(low, 4); } else if (dbits) w.put(hi, dbits); }
      ensure(L); for (let i = 0; i < L; i++) { out[outLen] = out[outLen - dist]; outLen++; }
    }
    flush(true);
    const packed = byteCat(blocks), name = new TextEncoder().encode(f.name || 'f' + fi + '.bin');
    const ci = 0 | (fi ? 64 : 0) | (3 << 7) | (dictN << 10);
    const body = [...vint(0), ...vint(f.size), ...vint(0), ...vint(ci), ...vint(1), ...vint(name.length), ...name]; // file flags, size, attributes, compression info, host OS, name
    const hd = [...vint(2), ...vint(2), ...vint(packed.length), ...body]; // type 2, flags 2 (data area), data size
    const sizeV = vint(hd.length), crcB = (() => { const b = Uint8Array.from([...sizeV, ...hd]); const c = crc32(b); return [c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24]; })();
    parts.push(Uint8Array.from([...crcB, ...sizeV, ...hd]), packed);
  });
  const endHd = [...vint(5), ...vint(0), ...vint(0)], es = vint(endHd.length), ec = crc32(Uint8Array.from([...es, ...endHd]));
  parts.push(Uint8Array.from([ec & 255, (ec >>> 8) & 255, (ec >>> 16) & 255, ec >>> 24, ...es, ...endHd]));
  return { archive: byteCat(parts), raw: out.subarray(0, outLen) };
}
