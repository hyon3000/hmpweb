// MIT License. Copyright (c) HMP Web contributors.
// Small synchronous, incremental SHA-1 and SHA-256 (FIPS 180-4). WebCrypto is asynchronous and cannot continue or copy a running hash, but the
// 7-Zip and RAR 3/4 password key derivations hash hundreds of thousands of tiny pieces in a row, so they need this.
const K256 = Uint32Array.from('428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da 983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2'.split(' ').map(h => parseInt(h, 16)));
class Md {
  constructor(words, out) { this.h = new Uint32Array(words); this.buf = new Uint8Array(64); this.n = 0; this.len = 0; this.w = new Uint32Array(out); this.out = 0; }
  clone() { const c = Object.create(Object.getPrototypeOf(this)); c.h = this.h.slice(); c.buf = this.buf.slice(); c.n = this.n; c.len = this.len; c.w = new Uint32Array(this.w.length); return c; }
  update(d) {
    this.len += d.length; let i = 0;
    if (this.n) { const t = Math.min(64 - this.n, d.length); this.buf.set(d.subarray(0, t), this.n); this.n += t; i = t; if (this.n < 64) return this; this.block(this.buf, 0); this.n = 0; }
    for (; i + 64 <= d.length; i += 64) this.block(d, i);
    if (i < d.length) { this.buf.set(d.subarray(i)); this.n = d.length - i; }
    return this;
  }
  // The finished chaining words (big-endian digest = these words written big-endian). The object is consumed.
  finishWords() {
    const bits = this.len * 8, pad = new Uint8Array(((this.n < 56 ? 56 : 120) - this.n) + 8); pad[0] = 0x80;
    const dv = new DataView(pad.buffer); dv.setUint32(pad.length - 8, Math.floor(bits / 4294967296)); dv.setUint32(pad.length - 4, bits >>> 0);
    this.update(pad); return this.h;
  }
  digest() { const h = this.finishWords(), o = new Uint8Array(h.length * 4), dv = new DataView(o.buffer); h.forEach((v, i) => dv.setUint32(i * 4, v)); return o; }
}
export class Sha256 extends Md {
  constructor() { super([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], 64); }
  block(d, o) {
    const w = this.w, h = this.h;
    for (let i = 0; i < 16; i++, o += 4) w[i] = (d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ (a >>> 3)) + w[i - 7] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ (b >>> 10)) + w[i - 16]) | 0; }
    let a = h[0], b = h[1], c = h[2], d2 = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d2 + t1) | 0; d2 = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d2; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
}
export class Sha1 extends Md {
  constructor() { super([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], 80); }
  block(d, o) {
    const w = this.w, h = this.h;
    for (let i = 0; i < 16; i++, o += 4) w[i] = (d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = x << 1 | x >>> 31; }
    let a = h[0], b = h[1], c = h[2], d2 = h[3], e = h[4];
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d2); k = 0x5a827999; } else if (i < 40) { f = b ^ c ^ d2; k = 0x6ed9eba1; } else if (i < 60) { f = (b & c) | (b & d2) | (c & d2); k = 0x8f1bbcdc; } else { f = b ^ c ^ d2; k = 0xca62c1d6; }
      const t = ((a << 5 | a >>> 27) + f + e + k + w[i]) | 0; e = d2; d2 = c; c = b << 30 | b >>> 2; b = a; a = t;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d2; h[4] += e;
  }
}
export const sha256 = d => new Sha256().update(d).digest();
export const sha1 = d => new Sha1().update(d).digest();
