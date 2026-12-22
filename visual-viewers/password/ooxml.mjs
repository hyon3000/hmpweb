// MIT License. Copyright (c) HMP Web contributors.
// Password-protected Office Open XML (.docx .xlsx .pptx and macro/template variants): an OLE (CFB) container holding the
// streams "EncryptionInfo" and "EncryptedPackage" (MS-OFFCRYPTO). Supports Agile encryption (version 4.4: AES-128/192/256-CBC,
// SHA-1/256/384/512) and Standard encryption (versions 2.2/3.2/4.2: AES-128/192/256-ECB). The package is decrypted in 4 KiB segments
// straight from the file in ~1 MiB steps and returned as a Blob; the password is only used to derive keys and is never kept.
import { openCfb } from '../office-region/cfb-range.mjs?v=2bd701e9';
import { SPILL_MIN } from '../opfs-temp.mjs';
import { utf16le, concat, eq, hash, hashLen, aesCbcDecrypt, aesEcbDecrypt, wipe } from './crypto.mjs?v=ea39d5cf';
export class PwError extends Error { constructor(code, message) { super(message || code); this.name = 'PwError'; this.code = code; } }
const STEP = 4096 * 256;
export const le32 = n => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
const u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const u16 = (b, p) => b[p] | (b[p + 1] << 8);
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const BK = { vin: [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79], vval: [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e], key: [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6] };
const yieldUi = () => new Promise(r => setTimeout(r, 0));
async function readAll(cfb, entry) { const parts = []; for await (const c of cfb.bytes(entry)) parts.push(c); return concat(...parts); }

// Looks at the container only: returns null when the file is not an encrypted Office package.
export async function inspectOoxml(file, signal) {
  if (file.size < 1536) return null;
  const h = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!(h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0)) return null;
  let cfb, info, pkg;
  try { cfb = await openCfb(file, signal); info = await cfb.lookup(cfb.root, 'EncryptionInfo'); pkg = await cfb.lookup(cfb.root, 'EncryptedPackage'); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  if (!info || !pkg || info.type !== 2 || pkg.type !== 2) return null;
  if (info.size > 1 << 20) throw new PwError('corrupt');
  const raw = await readAll(cfb, info);
  return { cfb, pkg, info: parseInfo(raw) };
}
function attrs(xml, tag) {
  const m = new RegExp('<(?:[\\w-]+:)?' + tag + '\\b([^>]*)>').exec(xml); if (!m) return null;
  const o = {}; for (const a of m[1].matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) o[a[1].replace(/^[\w-]+:/, '')] = a[2]; return o;
}
export function parseInfo(b) {
  if (b.length < 12) throw new PwError('corrupt');
  const major = u16(b, 0), minor = u16(b, 2);
  if (major === 4 && minor === 4) {
    const xml = new TextDecoder().decode(b.subarray(8));
    const kd = attrs(xml, 'keyData'), ek = attrs(xml, 'encryptedKey'), di = attrs(xml, 'dataIntegrity');
    if (!kd || !ek) throw new PwError('corrupt');
    const num = (o, k) => Number(o[k]);
    const alg = o => { if (o.cipherAlgorithm !== 'AES' || o.cipherChaining !== 'ChainingModeCBC') throw new PwError('unsupported'); };
    alg(kd); alg(ek);
    return { kind: 'agile', keyData: { salt: b64(kd.saltValue), block: num(kd, 'blockSize'), bits: num(kd, 'keyBits'), hashSize: num(kd, 'hashSize'), hash: kd.hashAlgorithm },
      key: { salt: b64(ek.saltValue), spin: num(ek, 'spinCount'), block: num(ek, 'blockSize'), bits: num(ek, 'keyBits'), hashSize: num(ek, 'hashSize'), hash: ek.hashAlgorithm, vin: b64(ek.encryptedVerifierHashInput), vval: b64(ek.encryptedVerifierHashValue), kv: b64(ek.encryptedKeyValue) },
      integrity: di ? { key: b64(di.encryptedHmacKey), value: b64(di.encryptedHmacValue) } : null };
  }
  if ((major === 2 || major === 3 || major === 4) && minor === 2) {
    const flags = u32(b, 4); if (flags & 0x10) throw new PwError('unsupported'); // external
    const hlen = u32(b, 8); if (hlen < 32 || 12 + hlen + 8 > b.length) throw new PwError('corrupt');
    const algId = u32(b, 12 + 8), keyBits = u32(b, 12 + 16), at = 12 + hlen, saltSize = u32(b, at);
    if (saltSize !== 16 || at + 4 + 16 + 16 + 4 + 32 > b.length) throw new PwError('corrupt');
    if (![0x660e, 0x660f, 0x6610, 0].includes(algId) || ![128, 192, 256].includes(keyBits || 128)) throw new PwError('unsupported'); // RC4 CryptoAPI (0x6801) is not used by .docx/.xlsx
    return { kind: 'standard', bits: keyBits || 128, salt: b.slice(at + 4, at + 20), ev: b.slice(at + 20, at + 36), evh: b.slice(at + 40, at + 72) };
  }
  throw new PwError('unsupported');
}
export async function iterHash(alg, salt, pw, spin, onTick) {
  let h = await hash(alg, concat(salt, utf16le(pw)));
  for (let i = 0; i < spin; i++) { h = await hash(alg, concat(le32(i), h)); if (i % 4000 === 3999) { await yieldUi(); onTick?.(i / spin); } }
  return h;
}
export const fit = (h, n) => { if (h.length >= n) return h.slice(0, n); const o = new Uint8Array(n).fill(0x36); o.set(h); return o; };
// Derives the package key for `password` or returns null when the password is wrong. Throws PwError for unsupported/corrupt files.
export async function deriveKey(info, password, onTick) {
  if (info.kind === 'agile') {
    const k = info.key, H = k.hash; if (!hashLen(H)) throw new PwError('unsupported');
    const h = await iterHash(H, k.salt, password, k.spin, onTick), iv = fit(k.salt, 16);
    const dk = async bk => fit(await hash(H, concat(h, Uint8Array.from(bk))), k.bits / 8);
    const vin = aesCbcDecrypt(await dk(BK.vin), iv, k.vin), vval = aesCbcDecrypt(await dk(BK.vval), iv, k.vval);
    const want = await hash(H, vin.subarray(0, k.salt.length));
    if (!eq(want.subarray(0, k.hashSize), vval.subarray(0, k.hashSize))) return null;
    const kv = aesCbcDecrypt(await dk(BK.key), iv, k.kv).slice(0, info.keyData.bits / 8);
    return kv;
  }
  let h = await iterHash('sha1', info.salt, password, 50000, onTick);
  h = await hash('sha1', concat(h, le32(0)));
  const x = c => hash('sha1', concat(Uint8Array.from({ length: 64 }, (_, i) => c ^ (i < 20 ? h[i] : 0))));
  const key = concat(await x(0x36), await x(0x5c)).slice(0, info.bits / 8);
  const ver = aesEcbDecrypt(key, info.ev), vh = aesEcbDecrypt(key, info.evh);
  if (!eq((await hash('sha1', ver)).subarray(0, 20), vh.subarray(0, 20))) return null;
  return key;
}
// Streams the decrypted package out as a Blob. onProgress(0..1) is called between ~1 MiB steps.
export async function decryptPackage(file, ctx, key, { signal, onProgress, temp } = {}) {
  const { cfb, pkg, info } = ctx;
  if (pkg.size < 8) throw new PwError('corrupt');
  const sink = temp && pkg.size > SPILL_MIN ? await temp.sink(pkg.size) : null; // big package: decrypted chunks go to a disk temp file instead of memory (opfs-temp.mjs)
  const runs = cfb.extents(pkg); let run = null, runPos = 0, skip = 8, got = 0;
  const head = new Uint8Array(8); let headFill = 0;
  const outParts = []; let carry = new Uint8Array(0), seg = 0, total = null, written = 0;
  const readMore = async () => {
    for (;;) {
      if (!run) { const r = await runs.next(); if (r.done) return null; run = r.value; runPos = 0; }
      const n = Math.min(STEP, run[1] - runPos);
      if (n <= 0) { run = null; continue; }
      const b = new Uint8Array(await file.slice(run[0] + runPos, run[0] + runPos + n).arrayBuffer()); runPos += n; if (runPos >= run[1]) run = null;
      if (b.length !== n) throw new PwError('corrupt');
      got += n;
      return b;
    }
  };
  const emit = async (buf, last) => {
    // buf = whole number of 4096 segments (the last may be shorter and block aligned)
    const out = new Uint8Array(buf.length);
    for (let o = 0; o < buf.length; o += 4096, seg++) {
      const piece = buf.subarray(o, Math.min(o + 4096, buf.length)), whole = piece.length & ~15;
      if (info.kind === 'agile') { const iv = (await hash(info.keyData.hash, concat(info.keyData.salt, le32(seg)))).slice(0, 16); aesCbcDecrypt(key, iv, piece.subarray(0, whole), out.subarray(o, o + whole)); }
      else aesEcbDecrypt(key, piece.subarray(0, whole), out.subarray(o, o + whole));
    }
    const take = Math.min(out.length, total - written); if (take > 0) { const c = take === out.length ? out : out.subarray(0, take); if (sink) await sink.write(c); else outParts.push(c); written += take; }
  };
  for (;;) {
    signal?.throwIfAborted();
    let b = await readMore();
    if (b === null) break;
    if (headFill < 8) { const n = Math.min(8 - headFill, b.length); head.set(b.subarray(0, n), headFill); headFill += n; b = b.subarray(n); if (headFill === 8) { const lo = u32(head, 0), hi = u32(head, 4); total = hi * 4294967296 + lo; if (total > pkg.size * 2) throw new PwError('corrupt'); } }
    if (!b.length) continue;
    carry = carry.length ? concat(carry, b) : b;
    const whole = carry.length - (carry.length % 4096);
    if (whole) { await emit(carry.subarray(0, whole)); carry = carry.slice(whole); }
    onProgress?.(Math.min(1, got / pkg.size)); await yieldUi();
  }
  if (carry.length) { await emit(carry); }
  if (total === null || written < total) { await sink?.abort(); throw new PwError('corrupt'); }
  if (sink) return sink.finish('application/octet-stream');
  return new Blob(outParts, { type: 'application/octet-stream' });
}
