// MIT License. Copyright (c) HMP Web contributors.
// HWP 5 files with the ordinary ("보통") password level (FileHeader bit 1). The user types the password they know; this module derives the
// DES key from it exactly as Hancom's program does and checks the result - there is no guessing of any kind.
// Algorithm source: Yun & Lee (SeoulTech), "보안수준 보통으로 암호화된 한글 문서 파일 구조 5.0에 대한 hwp 파일 복호화 방안 연구",
// Journal of Digital Forensics 18(5), 2024, sec. 4.2 / 5.1 / 5.2 (key generation Fig. 3, verification values Table 2 and sec. 5.2). Own code.
//   key: password as UTF-16LE bytes b[i]; 7-byte buffer; per byte  buf[i%7] ^= b[i]; buf[i%7] = rotl8(buf[i%7], 1);  then the 56 bits are
//        spread over 8 bytes: k0=buf0, k7=buf6<<1, ki=(buf[i]>>i | buf[i-1]<<(8-i)) & 255.
//        (The paper's figure text also mentions an OR/XOR with 0xff; on a real file only the plain value works - DES ignores the parity bit.)
//   data: DocInfo, BodyText/SectionN, Scripts/DefaultJScript, Scripts/JScriptVersion = DES-ECB(raw deflate(stream)), no prefix, deflate
//        padded to the 8-byte block. The compression flag does not matter: the data is always deflated before it is encrypted.
//   check: the first record of the inflated DocInfo has TagID 0x010 (DOCUMENT_PROPERTIES) at bytes 0-1 [and 0x011 at byte 286 when the
//        fixed 256 bytes follow], the first record of a section has TagID 0x042 (PARA_HEADER), JScriptVersion starts 01 00 00 00 00 00 00 00.
import { desEcbDecrypt } from './des.mjs';
import { inflate } from '../office-region/flate.mjs?v=7806cbf2';
import { tidyDeflate, tidyDeflateLength } from './deflate-end.mjs';
import { streamBlob, SPILL_MIN, STEP } from './spill.mjs?v=6889043f';
import { writeCfb } from './cfb-write.mjs?v=2c524455';
import { PwError } from './ooxml.mjs?v=327ebc30';
import { concat } from './crypto.mjs?v=ea39d5cf';
const LIMIT = 1 << 29, ENC = /^(DocInfo|BodyText\/Section\d+|Scripts\/(JScriptVersion|DefaultJScript))$/;
export function deriveKey(password) {
  const buf = new Uint8Array(7); let n = 0;
  for (let i = 0; i < password.length; i++) for (const b of [password.charCodeAt(i) & 255, password.charCodeAt(i) >> 8]) {
    const j = n++ % 7, v = buf[j] ^ b; buf[j] = ((v << 1) | (v >> 7)) & 255;
  }
  const k = new Uint8Array(8); k[0] = buf[0]; k[7] = (buf[6] << 1) & 255;
  for (let i = 1; i < 7; i++) k[i] = ((buf[i] >> i) | (buf[i - 1] << (8 - i))) & 255;
  return k;
}
async function readAll(cfb, e, max = LIMIT) { const parts = []; let n = 0; for await (const c of cfb.bytes(e)) { n += c.length; if (n > max) throw new PwError('too-big'); parts.push(c); } return concat(...parts); }
// Decrypts the first `limit` bytes of a stream and inflates what it can. -> Uint8Array (maybe empty) - never throws on a wrong key.
async function peek(cfb, e, key, limit) {
  const head = new Uint8Array(Math.min(e.size, limit)); let n = 0;
  for await (const c of cfb.bytes(e)) { const k = Math.min(c.length, head.length - n); head.set(c.subarray(0, k), n); n += k; if (n >= head.length) break; }
  const cut = head.length - head.length % 8; if (!cut) return new Uint8Array(0);
  const dec = desEcbDecrypt(key, head.subarray(0, cut));
  try { const r = await inflate(dec, { raw: true, partial: true, max: 1 << 20 }); if (r.length) return r; } catch { /* wrong key, or padding after the end of a whole stream (strict inflaters reject it) */ }
  if (e.size > head.length) return new Uint8Array(0);
  try { return await inflate(await tidyDeflate(dec), { raw: true, partial: true, max: 1 << 20 }); } catch { return new Uint8Array(0); }
}
const tag = b => (b[0] | (b[1] << 8)) & 1023;
// ctx = inspectHwpDist result with kind 'password'. -> key (Uint8Array(8)) when the password is right, null when it is wrong.
export async function unlockHwpPw(ctx, password) {
  if (!password) return null;
  const key = deriveKey(password), { cfb } = ctx;
  const di = await cfb.lookup(cfb.root, 'DocInfo'); if (!di || di.type !== 2) throw new PwError('corrupt');
  const d = await peek(cfb, di, key, 4096);
  if (d.length < 4 || tag(d) !== 0x010) return null;
  if (d.length >= 288 && tag(d.subarray(286)) !== 0x011) return null;
  const bt = await cfb.lookup(cfb.root, 'BodyText'), s0 = bt && await cfb.lookup(bt, 'Section0');
  if (s0?.type === 2) { const s = await peek(cfb, s0, key, 1024); if (s.length < 4 || tag(s) !== 0x042) return null; }
  return key;
}
// Rebuilds an ordinary HWP: encrypted streams decrypted (padding after the deflate cut), FileHeader: password bit cleared, compressed bit set
// (the data is deflated whatever the flag said), everything else byte for byte. Original untouched. -> Blob
// Big encrypted stream (needs `temp`): decrypted in small steps straight into a disk temp file, the padding after the deflate end is cut by
// length (a Blob slice), nothing is held in memory. -> Blob, or null when no temp file is available.
async function decryptStreamToDisk(cfb, e, key, temp, signal) {
  const sink = await temp.sink(e.size); if (!sink) return null;
  try {
    const acc = new Uint8Array(STEP); let fill = 0;
    const flush = async () => { const n = fill - fill % 8; if (n) { const out = new Uint8Array(n); desEcbDecrypt(key, acc.subarray(0, n), out); await sink.write(out); } if (n < fill) await sink.write(acc.slice(n, fill)); fill = 0; }; // whole DES blocks; a ragged tail (end of the stream only) stays as it is, like in memory
    for await (const c of cfb.bytes(e)) {
      signal?.throwIfAborted();
      for (let o = 0; o < c.length;) { const k = Math.min(c.length - o, STEP - fill); acc.set(c.subarray(o, o + k), fill); fill += k; o += k; if (fill === STEP) await flush(); }
    }
    await flush();
    const f = await sink.finish(), len = await tidyDeflateLength(f);
    return len === f.size ? f : f.slice(0, len);
  } catch (err) { await sink.abort(); throw err; }
}
// Rebuilds an ordinary HWP: encrypted streams decrypted (padding after the deflate cut), FileHeader: password bit cleared, compressed bit set
// (the data is deflated whatever the flag said), everything else byte for byte. Original untouched. -> Blob
// With `temp` (opfs-temp.mjs scope) a stream over the spill size is decrypted to a disk file and a plain stream is passed on as slices of the original,
// so the size limit and the memory use do not depend on the file size (the CFB is then assembled from Blob parts).
export async function decryptHwpPw(file, ctx, key, { signal, temp, spillMin = SPILL_MIN } = {}) {
  const { cfb } = ctx, byName = new Map(); let total = 0;
  const walk = async (parent, prefix) => {
    for await (const e of cfb.children(parent)) {
      signal?.throwIfAborted();
      const path = prefix + e.name;
      if (e.type === 1) { await walk(e, path + '/'); continue; }
      if (e.type !== 2) continue;
      let data = null;
      if (temp && e.size > spillMin && path !== 'FileHeader') {
        data = ENC.test(path) ? await decryptStreamToDisk(cfb, e, key, temp, signal) : await streamBlob(file, cfb, e);
        if (data) { byName.set(path, { name: path, data }); continue; }
      }
      data = await readAll(cfb, e); total += data.length; if (total > LIMIT) throw new PwError('too-big');
      if (ENC.test(path)) { const n = data.length - data.length % 8, plain = data.slice(); desEcbDecrypt(key, data.subarray(0, n), plain.subarray(0, n)); data = await tidyDeflate(plain); }
      else if (path === 'FileHeader') { data = data.slice(); data[36] = (data[36] & ~2) | 1; }
      byName.set(path, { name: path, data });
    }
  };
  await walk(cfb.root, '');
  if (!byName.has('FileHeader') || !byName.has('DocInfo')) throw new PwError('corrupt');
  return writeCfb([...byName.values()]);
}
