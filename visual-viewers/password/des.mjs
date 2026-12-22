// MIT License. Copyright (c) HMP Web contributors.
// DES (FIPS 46-3 / ANSI X3.92), ECB decrypt/encrypt. Clean-room: written from the public standard's tables; no third-party code.
// WebCrypto has no DES, and Hancom's HWP 5 password method uses it. Bit 1 = most significant bit of the input, as in the standard.
const IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
const FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
const E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
const P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
const S = [
[14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
[15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
[10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
[7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
[2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
[12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
[4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
[13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]];
// Table-driven: the 8 S-boxes are merged with the P permutation into 8 x 64 word tables (SP boxes) built from the tables above at load time;
// IP/FP are done with the usual shift-and-mask swaps on two 32-bit halves. The 16 round keys are computed once per key and cached.
const bitsOf = b => { const o = []; for (let i = 0; i < b.length; i++) for (let j = 7; j >= 0; j--) o.push((b[i] >> j) & 1); return o; };
const perm = (src, t) => t.map(i => src[i - 1]);
const SP = new Int32Array(512);
for (let s = 0; s < 8; s++) for (let x = 0; x < 64; x++) {
  const v = S[s][(((x >> 5) << 1) | (x & 1)) * 16 + ((x >> 1) & 15)]; let w = 0;
  for (let i = 0; i < 32; i++) { const j = P[i] - 1; if ((j >> 2) === s) w |= ((v >> (3 - (j & 3))) & 1) << (31 - i); }
  SP[s * 64 + x] = w;
}
function schedule(key) { // 16 rounds x 8 six-bit groups
  const k = perm(bitsOf(key), PC1); let c = k.slice(0, 28), d = k.slice(28); const out = new Uint8Array(128);
  SHIFTS.forEach((s, r) => { c = c.slice(s).concat(c.slice(0, s)); d = d.slice(s).concat(d.slice(0, s)); const kk = perm(c.concat(d), PC2); for (let i = 0; i < 48; i++) out[r * 8 + (i / 6 | 0)] |= kk[i] << (5 - i % 6); });
  return out;
}
let cacheKey = '', cacheEnc = null, cacheDec = null;
function keys(key, decrypt) {
  if (key.length !== 8) throw new RangeError('DES key must be 8 bytes');
  const id = String.fromCharCode(...key);
  if (id !== cacheKey) {
    const e = schedule(key), d = new Uint8Array(128);
    for (let r = 0; r < 16; r++) d.set(e.subarray((15 - r) * 8, (15 - r) * 8 + 8), r * 8);
    cacheKey = id; cacheEnc = e; cacheDec = d;
  }
  return decrypt ? cacheDec : cacheEnc;
}
const rotl = (x, n) => (x << n) | (x >>> (32 - n));
function run(key, data, out, decrypt) {
  const ks = keys(key, decrypt), n = data.length - data.length % 8;
  for (let p = 0; p < n; p += 8) {
    let l = ((data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3]) | 0, r = ((data[p + 4] << 24) | (data[p + 5] << 16) | (data[p + 6] << 8) | data[p + 7]) | 0, t;
    t = ((l >>> 4) ^ r) & 0x0f0f0f0f; r ^= t; l ^= t << 4;
    t = ((l >>> 16) ^ r) & 0x0000ffff; r ^= t; l ^= t << 16;
    t = ((r >>> 2) ^ l) & 0x33333333; l ^= t; r ^= t << 2;
    t = ((r >>> 8) ^ l) & 0x00ff00ff; l ^= t; r ^= t << 8;
    t = ((l >>> 1) ^ r) & 0x55555555; r ^= t; l ^= t << 1;
    for (let k = 0; k < 128; k += 16) {
      let u = rotl(r, 31), f;
      f = SP[(u >>> 26) ^ ks[k]] ^ SP[64 + ((rotl(u, 4) >>> 26) ^ ks[k + 1])] ^ SP[128 + ((rotl(u, 8) >>> 26) ^ ks[k + 2])] ^ SP[192 + ((rotl(u, 12) >>> 26) ^ ks[k + 3])]
        ^ SP[256 + ((rotl(u, 16) >>> 26) ^ ks[k + 4])] ^ SP[320 + ((rotl(u, 20) >>> 26) ^ ks[k + 5])] ^ SP[384 + ((rotl(u, 24) >>> 26) ^ ks[k + 6])] ^ SP[448 + ((rotl(u, 28) >>> 26) ^ ks[k + 7])];
      l ^= f;
      u = rotl(l, 31);
      f = SP[(u >>> 26) ^ ks[k + 8]] ^ SP[64 + ((rotl(u, 4) >>> 26) ^ ks[k + 9])] ^ SP[128 + ((rotl(u, 8) >>> 26) ^ ks[k + 10])] ^ SP[192 + ((rotl(u, 12) >>> 26) ^ ks[k + 11])]
        ^ SP[256 + ((rotl(u, 16) >>> 26) ^ ks[k + 12])] ^ SP[320 + ((rotl(u, 20) >>> 26) ^ ks[k + 13])] ^ SP[384 + ((rotl(u, 24) >>> 26) ^ ks[k + 14])] ^ SP[448 + ((rotl(u, 28) >>> 26) ^ ks[k + 15])];
      r ^= f;
    }
    // after 16 rounds the halves are swapped back (pre-output block = R16 L16): here l,r already hold L16,R16 in swapped roles, see below
    t = l; l = r; r = t;
    t = ((l >>> 1) ^ r) & 0x55555555; r ^= t; l ^= t << 1;
    t = ((r >>> 8) ^ l) & 0x00ff00ff; l ^= t; r ^= t << 8;
    t = ((r >>> 2) ^ l) & 0x33333333; l ^= t; r ^= t << 2;
    t = ((l >>> 16) ^ r) & 0x0000ffff; r ^= t; l ^= t << 16;
    t = ((l >>> 4) ^ r) & 0x0f0f0f0f; r ^= t; l ^= t << 4;
    out[p] = l >>> 24; out[p + 1] = l >>> 16; out[p + 2] = l >>> 8; out[p + 3] = l; out[p + 4] = r >>> 24; out[p + 5] = r >>> 16; out[p + 6] = r >>> 8; out[p + 7] = r;
  }
  if (out !== data) for (let i = n; i < data.length; i++) out[i] = data[i];
  return out;
}
// Whole 8-byte blocks only; a trailing partial block is copied unchanged.
export const desEcbDecrypt = (key, data, out = new Uint8Array(data)) => run(key, data, out, true);
export const desEcbEncrypt = (key, data, out = new Uint8Array(data)) => run(key, data, out, false);
