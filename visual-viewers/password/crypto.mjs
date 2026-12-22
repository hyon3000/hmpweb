// MIT License. Copyright (c) HMP Web contributors.
// The ONE small crypto kit for password-protected documents (Office, ZIP, ODF). WebCrypto has no MD5, RC4 or AES-ECB/CTR
// without padding, so those are written here; SHA-1/2, HMAC and PBKDF2 use the browser's WebCrypto (fast, native).
// Nothing here stores or logs a password; callers keep it only in memory while they derive a key.
const subtle = globalThis.crypto?.subtle;
const enc = new TextEncoder();
export const utf16le = s => { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[2 * i] = c & 255; o[2 * i + 1] = c >> 8; } return o; };
export const utf8 = s => enc.encode(s);
export const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
export const eq = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };
export const wipe = a => { if (a && a.fill) a.fill(0); };

// ---- hashes ----
const ALG = { sha1: 'SHA-1', 'sha-1': 'SHA-1', sha256: 'SHA-256', 'sha-256': 'SHA-256', sha384: 'SHA-384', 'sha-384': 'SHA-384', sha512: 'SHA-512', 'sha-512': 'SHA-512' };
export const hashName = n => ALG[String(n).toLowerCase()] || null;
export const hashLen = n => ({ 'SHA-1': 20, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64, MD5: 16 })[hashName(n) || String(n).toUpperCase()];
export async function hash(alg, data) {
  if (String(alg).toLowerCase() === 'md5') return md5(data);
  return new Uint8Array(await subtle.digest(hashName(alg), data));
}
export async function hmac(alg, key, data) {
  const k = await subtle.importKey('raw', key, { name: 'HMAC', hash: hashName(alg) }, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', k, data));
}
export async function pbkdf2(alg, password, salt, iterations, bytes) {
  const k = await subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: hashName(alg), salt, iterations }, k, bytes * 8));
}

// ---- MD5 (RFC 1321) ----
const MK = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296));
const MS = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
export function md5(data) {
  const n = data.length, total = ((n + 8) >> 6) + 1, buf = new Uint8Array(total * 64);
  buf.set(data); buf[n] = 0x80;
  const dv = new DataView(buf.buffer); dv.setUint32(total * 64 - 8, (n << 3) >>> 0, true); dv.setUint32(total * 64 - 4, Math.floor(n / 536870912), true);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < buf.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + 4 * i, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; } else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      F = (F + A + MK[i] + M[g]) | 0; A = D; D = C; C = B; B = (B + ((F << MS[i]) | (F >>> (32 - MS[i])))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new Uint8Array(16), o = new DataView(out.buffer);
  o.setUint32(0, a0, true); o.setUint32(4, b0, true); o.setUint32(8, c0, true); o.setUint32(12, d0, true);
  return out;
}

// ---- RC4 ----
export class RC4 {
  constructor(key) {
    const S = this.S = new Uint8Array(256); for (let i = 0; i < 256; i++) S[i] = i;
    for (let i = 0, j = 0; i < 256; i++) { j = (j + S[i] + key[i % key.length]) & 255; const t = S[i]; S[i] = S[j]; S[j] = t; }
    this.i = 0; this.j = 0;
  }
  // XORs the key stream into `data` in place and returns it.
  apply(data) {
    const S = this.S; let i = this.i, j = this.j;
    for (let k = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + S[i]) & 255; const t = S[i]; S[i] = S[j]; S[j] = t; data[k] ^= S[(S[i] + S[j]) & 255]; }
    this.i = i; this.j = j; return data;
  }
}

// ---- AES (FIPS 197): block encrypt/decrypt with 128/192/256-bit keys; ECB, CBC, CTR helpers ----
const SB = new Uint8Array(256), ISB = new Uint8Array(256);
const T = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)], IT = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
(() => {
  const xt = x => ((x << 1) ^ ((x & 0x80) ? 0x11b : 0)) & 255, mul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; a = xt(a); b >>= 1; } return r; };
  let p = 1, q = 1;
  do { p = p ^ ((p << 1) & 255) ^ (p & 0x80 ? 0x1b : 0); q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09; const x = q ^ ((q << 1) | (q >> 7)) & 255 ^ ((q << 2) | (q >> 6)) & 255 ^ ((q << 3) | (q >> 5)) & 255 ^ ((q << 4) | (q >> 4)) & 255; SB[p] = (x ^ 0x63) & 255; } while (p !== 1);
  SB[0] = 0x63;
  for (let i = 0; i < 256; i++) ISB[SB[i]] = i;
  for (let i = 0; i < 256; i++) {
    const s = SB[i], w = ((mul(s, 2) << 24) | (s << 16) | (s << 8) | mul(s, 3)) >>> 0;
    T[0][i] = w; T[1][i] = ((w >>> 8) | (w << 24)) >>> 0; T[2][i] = ((w >>> 16) | (w << 16)) >>> 0; T[3][i] = ((w >>> 24) | (w << 8)) >>> 0;
    const v = ISB[i], iw = ((mul(v, 14) << 24) | (mul(v, 9) << 16) | (mul(v, 13) << 8) | mul(v, 11)) >>> 0;
    IT[0][i] = iw; IT[1][i] = ((iw >>> 8) | (iw << 24)) >>> 0; IT[2][i] = ((iw >>> 16) | (iw << 16)) >>> 0; IT[3][i] = ((iw >>> 24) | (iw << 8)) >>> 0;
  }
})();
export class AES {
  constructor(key) {
    const nk = key.length / 4; if (![4, 6, 8].includes(nk)) throw new Error('bad AES key length');
    this.nr = nk + 6; const n = 4 * (this.nr + 1), w = new Uint32Array(n);
    for (let i = 0; i < nk; i++) w[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
    const sub = x => ((SB[x >>> 24] << 24) | (SB[(x >>> 16) & 255] << 16) | (SB[(x >>> 8) & 255] << 8) | SB[x & 255]) >>> 0;
    let rc = 1;
    for (let i = nk; i < n; i++) {
      let t = w[i - 1];
      if (i % nk === 0) { t = sub(((t << 8) | (t >>> 24)) >>> 0) ^ (rc << 24); rc = ((rc << 1) ^ (rc & 0x80 ? 0x11b : 0)) & 255; } else if (nk > 6 && i % nk === 4) t = sub(t);
      w[i] = (w[i - nk] ^ t) >>> 0;
    }
    this.ek = w;
    // Decryption key schedule (equivalent inverse cipher): InvMixColumns on the middle round keys.
    const d = new Uint32Array(n);
    for (let r = 0; r <= this.nr; r++) for (let c = 0; c < 4; c++) {
      let x = w[4 * (this.nr - r) + c];
      if (r > 0 && r < this.nr) x = (IT[0][SB[x >>> 24]] ^ IT[1][SB[(x >>> 16) & 255]] ^ IT[2][SB[(x >>> 8) & 255]] ^ IT[3][SB[x & 255]]) >>> 0;
      d[4 * r + c] = x;
    }
    this.dk = d;
  }
  // Encrypts one 16-byte block src[so..] into dst[do..].
  encryptBlock(src, so, dst, d0) {
    const k = this.ek, nr = this.nr;
    let a = (((src[so] << 24) | (src[so + 1] << 16) | (src[so + 2] << 8) | src[so + 3]) ^ k[0]) >>> 0, b = (((src[so + 4] << 24) | (src[so + 5] << 16) | (src[so + 6] << 8) | src[so + 7]) ^ k[1]) >>> 0,
      c = (((src[so + 8] << 24) | (src[so + 9] << 16) | (src[so + 10] << 8) | src[so + 11]) ^ k[2]) >>> 0, d = (((src[so + 12] << 24) | (src[so + 13] << 16) | (src[so + 14] << 8) | src[so + 15]) ^ k[3]) >>> 0;
    let p = 4;
    for (let r = 1; r < nr; r++, p += 4) {
      const e = T[0][a >>> 24] ^ T[1][(b >>> 16) & 255] ^ T[2][(c >>> 8) & 255] ^ T[3][d & 255] ^ k[p], f = T[0][b >>> 24] ^ T[1][(c >>> 16) & 255] ^ T[2][(d >>> 8) & 255] ^ T[3][a & 255] ^ k[p + 1],
        g = T[0][c >>> 24] ^ T[1][(d >>> 16) & 255] ^ T[2][(a >>> 8) & 255] ^ T[3][b & 255] ^ k[p + 2], h = T[0][d >>> 24] ^ T[1][(a >>> 16) & 255] ^ T[2][(b >>> 8) & 255] ^ T[3][c & 255] ^ k[p + 3];
      a = e >>> 0; b = f >>> 0; c = g >>> 0; d = h >>> 0;
    }
    const o = (x, y, z, w, kk) => (((SB[x >>> 24] << 24) | (SB[(y >>> 16) & 255] << 16) | (SB[(z >>> 8) & 255] << 8) | SB[w & 255]) ^ kk) >>> 0;
    const r0 = o(a, b, c, d, k[p]), r1 = o(b, c, d, a, k[p + 1]), r2 = o(c, d, a, b, k[p + 2]), r3 = o(d, a, b, c, k[p + 3]);
    put(dst, d0, r0, r1, r2, r3);
  }
  decryptBlock(src, so, dst, d0) {
    const k = this.dk, nr = this.nr;
    let a = (((src[so] << 24) | (src[so + 1] << 16) | (src[so + 2] << 8) | src[so + 3]) ^ k[0]) >>> 0, b = (((src[so + 4] << 24) | (src[so + 5] << 16) | (src[so + 6] << 8) | src[so + 7]) ^ k[1]) >>> 0,
      c = (((src[so + 8] << 24) | (src[so + 9] << 16) | (src[so + 10] << 8) | src[so + 11]) ^ k[2]) >>> 0, d = (((src[so + 12] << 24) | (src[so + 13] << 16) | (src[so + 14] << 8) | src[so + 15]) ^ k[3]) >>> 0;
    let p = 4;
    for (let r = 1; r < nr; r++, p += 4) {
      const e = IT[0][a >>> 24] ^ IT[1][(d >>> 16) & 255] ^ IT[2][(c >>> 8) & 255] ^ IT[3][b & 255] ^ k[p], f = IT[0][b >>> 24] ^ IT[1][(a >>> 16) & 255] ^ IT[2][(d >>> 8) & 255] ^ IT[3][c & 255] ^ k[p + 1],
        g = IT[0][c >>> 24] ^ IT[1][(b >>> 16) & 255] ^ IT[2][(a >>> 8) & 255] ^ IT[3][d & 255] ^ k[p + 2], h = IT[0][d >>> 24] ^ IT[1][(c >>> 16) & 255] ^ IT[2][(b >>> 8) & 255] ^ IT[3][a & 255] ^ k[p + 3];
      a = e >>> 0; b = f >>> 0; c = g >>> 0; d = h >>> 0;
    }
    const o = (x, y, z, w, kk) => (((ISB[x >>> 24] << 24) | (ISB[(y >>> 16) & 255] << 16) | (ISB[(z >>> 8) & 255] << 8) | ISB[w & 255]) ^ kk) >>> 0;
    const r0 = o(a, d, c, b, k[p]), r1 = o(b, a, d, c, k[p + 1]), r2 = o(c, b, a, d, k[p + 2]), r3 = o(d, c, b, a, k[p + 3]);
    put(dst, d0, r0, r1, r2, r3);
  }
}
function put(dst, o, a, b, c, d) { dst[o] = a >>> 24; dst[o + 1] = a >>> 16; dst[o + 2] = a >>> 8; dst[o + 3] = a; dst[o + 4] = b >>> 24; dst[o + 5] = b >>> 16; dst[o + 6] = b >>> 8; dst[o + 7] = b; dst[o + 8] = c >>> 24; dst[o + 9] = c >>> 16; dst[o + 10] = c >>> 8; dst[o + 11] = c; dst[o + 12] = d >>> 24; dst[o + 13] = d >>> 16; dst[o + 14] = d >>> 8; dst[o + 15] = d; }
// Whole 16-byte blocks only (callers handle the ragged tail); returns a new array (or fills `out`).
export function aesEcbDecrypt(key, data, out = new Uint8Array(data.length)) { const a = new AES(key); for (let i = 0; i + 16 <= data.length; i += 16) a.decryptBlock(data, i, out, i); return out; }
export function aesCbcDecrypt(key, iv, data, out = new Uint8Array(data.length)) {
  const a = new AES(key), tmp = new Uint8Array(16), prev = new Uint8Array(iv.subarray(0, 16)), cur = new Uint8Array(16);
  for (let i = 0; i + 16 <= data.length; i += 16) {
    cur.set(data.subarray(i, i + 16)); a.decryptBlock(cur, 0, tmp, 0);
    for (let j = 0; j < 16; j++) out[i + j] = tmp[j] ^ prev[j];
    prev.set(cur);
  }
  return out;
}
export function aesCbcEncrypt(key, iv, data) {
  const a = new AES(key), out = new Uint8Array(data.length), prev = new Uint8Array(iv.subarray(0, 16)), x = new Uint8Array(16);
  for (let i = 0; i + 16 <= data.length; i += 16) { for (let j = 0; j < 16; j++) x[j] = data[i + j] ^ prev[j]; a.encryptBlock(x, 0, out, i); prev.set(out.subarray(i, i + 16)); }
  return out;
}
export function aesEcbEncrypt(key, data) { const a = new AES(key), out = new Uint8Array(data.length); for (let i = 0; i + 16 <= data.length; i += 16) a.encryptBlock(data, i, out, i); return out; }
// WinZip AES: CTR with a little-endian 128-bit counter that starts at 1. `state` = {ctr:Uint8Array(16), ks:Uint8Array(16), pos:16} lets a caller continue across chunks.
export function aesCtrLE(aes, state, data) {
  for (let i = 0; i < data.length; i++) {
    if (state.pos === 16) { for (let j = 0; j < 16 && ++state.ctr[j] === 0; j++); aes.encryptBlock(state.ctr, 0, state.ks, 0); state.pos = 0; }
    data[i] ^= state.ks[state.pos++];
  }
  return data;
}
export const newCtr = () => ({ ctr: new Uint8Array(16), ks: new Uint8Array(16), pos: 16 });
