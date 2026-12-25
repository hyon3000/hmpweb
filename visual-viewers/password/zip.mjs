// MIT License. Copyright (c) HMP Web contributors.
// Password-protected ZIP archives (CBZ comics and other ZIP-family files): traditional ZipCrypto and WinZip AES (AE-1 / AE-2,
// AES-128/192/256, PBKDF2-HMAC-SHA1). Uses the ONE central-directory reader (office-region/zip-core.mjs) and the ONE ZIP
// writer (office-region/zip-build.mjs zipBlob). Each encrypted member is decrypted in 1 MiB steps and the archive is rebuilt as a
// Blob of plain members (compressed bytes are copied, never recompressed), so any normal viewer can read it. The password
// is only used to derive keys.
import { readCentralDirectory, readZipRange, u16, u32 } from '../office-region/zip-core.mjs?v=f42637e0';
import { zipBlob, crc32 } from '../office-region/zip-build.mjs?v=36bc7e2a';
import { inflate } from '../office-region/flate.mjs?v=7806cbf2';
import { utf8, pbkdf2, hmac, AES, aesCtrLE, newCtr, concat, eq } from './crypto.mjs?v=ea39d5cf';
import { SPILL_MIN } from '../opfs-temp.mjs';
import { PwError } from './ooxml.mjs?v=de6990de';
const STEP = 1 << 20;
const CT = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crcb = (c, b) => (CT[(c ^ b) & 255] ^ (c >>> 8)) >>> 0;
class ZipCryptoKeys {
  constructor(pw) { this.k0 = 305419896; this.k1 = 591751049; this.k2 = 878082192; for (const b of utf8(pw)) this.upd(b); }
  upd(c) { this.k0 = crcb(this.k0, c); this.k1 = (Math.imul((this.k1 + (this.k0 & 255)) | 0, 134775813) + 1) | 0; this.k2 = crcb(this.k2, this.k1 >>> 24); }
  dec(buf) { for (let i = 0; i < buf.length; i++) { const t = (this.k2 | 2) & 0xffff, c = buf[i] ^ ((Math.imul(t, t ^ 1) >>> 8) & 255); this.upd(c); buf[i] = c; } return buf; }
  enc(buf) { for (let i = 0; i < buf.length; i++) { const t = (this.k2 | 2) & 0xffff, p = buf[i]; buf[i] = p ^ ((Math.imul(t, t ^ 1) >>> 8) & 255); this.upd(p); } return buf; }
}
// -> {entries, protectedEntries:[{...entry, aes, dataStart}]} or null when nothing is encrypted
export async function inspectZip(file, signal) {
  if (file.size < 22) return null;
  const h = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!(h[0] === 0x50 && h[1] === 0x4b)) return null;
  let cd; try { cd = await readCentralDirectory(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  const prot = cd.entries.filter(e => e.flags & 1 && !e.name.endsWith('/'));
  if (!prot.length) return null;
  for (const e of prot) {
    const l = await readZipRange(file, e.lho, 30, signal); if (u32(l, 0) !== 0x04034b50) throw new PwError('corrupt');
    const n = u16(l, 26), x = u16(l, 28), ex = await readZipRange(file, e.lho + 30 + n, x, signal);
    e.dataStart = e.lho + 30 + n + x; e.time = u16(l, 10); e.aes = null;
    for (let p = 0; p + 4 <= ex.length;) { const t = u16(ex, p), len = u16(ex, p + 2); if (t === 0x9901 && len >= 7) e.aes = { ver: u16(ex, p + 4), strength: ex[p + 8], method: u16(ex, p + 9) }; p += 4 + len; }
    if (e.method === 99 && !e.aes) throw new PwError('unsupported');
    if (e.method !== 99 && e.flags & 0x40) throw new PwError('unsupported');
  }
  return { cd, prot };
}
const keyLen = s => ({ 1: 16, 2: 24, 3: 32 })[s];
async function aesParams(file, e, pw) {
  const kl = keyLen(e.aes.strength), sl = kl / 2; if (!kl) throw new PwError('unsupported');
  const head = new Uint8Array(await file.slice(e.dataStart, e.dataStart + sl + 2).arrayBuffer());
  const km = await pbkdf2('sha1', utf8(pw), head.subarray(0, sl), 1000, 2 * kl + 2);
  if (km[2 * kl] !== head[sl] || km[2 * kl + 1] !== head[sl + 1]) return null;
  return { kl, sl, enc: km.slice(0, kl), auth: km.slice(kl, 2 * kl), start: e.dataStart + sl + 2, len: e.csize - sl - 2 - 10 };
}
// Quick password check on the smallest protected member (full CRC check when it is small). Returns an opaque "unlock" or null.
export async function unlockZip(file, ctx, pw) {
  const e = [...ctx.prot].sort((a, b) => a.csize - b.csize)[0];
  const p = e.aes ? await aesParams(file, e, pw) : null;
  if (e.aes && !p) return null;
  if (!e.aes) {
    if (e.csize < 12) throw new PwError('corrupt');
    const k = new ZipCryptoKeys(pw), hd = k.dec(new Uint8Array(await file.slice(e.dataStart, e.dataStart + 12).arrayBuffer()));
    if (hd[11] !== ((e.flags & 8) ? (e.time >>> 8) : (e.crc >>> 24)) ) return null;
  }
  if (e.csize <= 4 << 20) {
    let data; try { data = await decryptMember(file, e, pw, p); } catch (err) { if (err?.code === 'wrong') return null; throw err; }
    const method = e.aes ? e.aes.method : e.method;
    let plain; try { plain = method === 8 ? await inflate(data, { raw: true, max: e.usize + 16 }) : data; } catch { return null; }
    if (e.crc && crc32(plain) !== e.crc) return null;
  }
  return { password: pw };
}
async function decryptMember(file, e, pw, p, parts) {
  const out = parts || [];
  if (e.aes) {
    p ||= await aesParams(file, e, pw);
    const aes = new AES(p.enc), st = newCtr();
    const small = !parts && e.csize <= 64 << 20, raw = [];
    for (let o = 0; o < p.len; o += STEP) { const b = new Uint8Array(await file.slice(p.start + o, p.start + Math.min(p.len, o + STEP)).arrayBuffer()); if (small) raw.push(b.slice()); { const c = aesCtrLE(aes, st, b); if (out.write) await out.write(c); else out.push(c); } }
    if (parts) return out;
    if (small) { // authentication code (HMAC-SHA1 over the ciphertext, first 10 bytes)
      const all = concat(...out), mac = (await hmac('sha1', p.auth, concat(...raw))).subarray(0, 10), want = new Uint8Array(await file.slice(p.start + p.len, p.start + p.len + 10).arrayBuffer());
      if (!eq(mac, want)) throw new PwError('wrong');
      return all;
    }
    return concat(...out);
  }
  const k = new ZipCryptoKeys(pw); k.dec(new Uint8Array(await file.slice(e.dataStart, e.dataStart + 12).arrayBuffer()));
  const len = e.csize - 12, start = e.dataStart + 12;
  for (let o = 0; o < len; o += STEP) { const c = k.dec(new Uint8Array(await file.slice(start + o, start + Math.min(len, o + STEP)).arrayBuffer())); if (out.write) await out.write(c); else out.push(c); }
  return parts ? out : concat(...out);
}
// Rebuilds the whole archive with plain members. onProgress(0..1).
export async function decryptZip(file, ctx, unlock, { signal, onProgress, temp } = {}) {
  const pw = unlock.password, rows = [], total = ctx.cd.entries.length; let i = 0;
  for (const e of ctx.cd.entries) {
    signal?.throwIfAborted();
    const p = ctx.prot.find(x => x === e || x.name === e.name && x.lho === e.lho);
    if (e.name.endsWith('/')) { i++; continue; }
    let data, method = e.method, crc = e.crc;
    if (p) {
      const sink = temp && p.csize > SPILL_MIN ? await temp.sink(p.csize) : null; // big member: decrypted chunks go to a disk temp file (opfs-temp.mjs)
      if (sink) { await decryptMember(file, p, pw, null, sink); data = await sink.finish(); } else data = new Blob(await decryptMember(file, p, pw, null, []));
      if (p.aes) { method = p.aes.method; if (!crc && e.usize <= 64 << 20) { const all = new Uint8Array(await data.arrayBuffer()); crc = method === 8 ? crc32(await inflate(all, { raw: true, max: e.usize + 16 })) : crc32(all); } }
    } else {
      const l = await readZipRange(file, e.lho, 30, signal), s = e.lho + 30 + u16(l, 26) + u16(l, 28); data = file.slice(s, s + e.csize);
    }
    rows.push({ name: e.name, data, method, usize: e.usize, checksum: crc });
    onProgress?.(++i / total);
  }
  return zipBlob(rows, 2 ** 32 - 1, { type: 'application/zip' });
}
// WinZip AES-256 AE-2 writer (and ZipCrypto-free): entries [{name, data: Uint8Array}] -> Blob. Used for Save with a password and tests.
export async function encryptZipAes(entries, pw) {
  const { deflate } = await import('../office-region/flate.mjs?v=7806cbf2');
  const rows = [];
  for (const e of entries) {
    const plain = e.data, comp = plain.length > 32 ? await deflate(plain, { raw: true }) : plain, method = comp === plain || comp.length >= plain.length ? 0 : 8, body = method ? comp : plain;
    const salt = crypto.getRandomValues(new Uint8Array(16)), km = await pbkdf2('sha1', utf8(pw), salt, 1000, 66);
    const ct = aesCtrLE(new AES(km.slice(0, 32)), newCtr(), new Uint8Array(body)), mac = (await hmac('sha1', km.slice(32, 64), ct)).subarray(0, 10);
    rows.push({ name: e.name, data: new Blob([salt, km.slice(64, 66), ct, mac]), method: 99, usize: plain.length, checksum: 0, aesMethod: method });
  }
  return zipBlobAes(rows);
}
function zipBlobAes(rows) {
  // zipBlob() writes plain headers; AES needs the 0x9901 extra field, so this small writer mirrors it for the AES case only.
  const te = new TextEncoder(), body = [], cen = []; let off = 0, cb = 0;
  for (const r of rows) {
    const n = te.encode(r.name), size = r.data.size, ex = Uint8Array.of(1, 0x99, 7, 0, 2, 0, 0x41, 0x45, 3, r.aesMethod, 0);
    const h = new Uint8Array(30), v = new DataView(h.buffer), c = new Uint8Array(46), w = new DataView(c.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 51, true); v.setUint16(6, 0x801, true); v.setUint16(8, 99, true); v.setUint32(18, size, true); v.setUint32(22, r.usize, true); v.setUint16(26, n.length, true); v.setUint16(28, ex.length, true);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 51, true); w.setUint16(6, 51, true); w.setUint16(8, 0x801, true); w.setUint16(10, 99, true); w.setUint32(20, size, true); w.setUint32(24, r.usize, true); w.setUint16(28, n.length, true); w.setUint16(30, ex.length, true); w.setUint32(42, off, true);
    body.push(h, n, ex, r.data); cen.push(c, n, ex); off += 30 + n.length + ex.length + size; cb += 46 + n.length + ex.length;
  }
  const end = new Uint8Array(22), d = new DataView(end.buffer); d.setUint32(0, 0x06054b50, true); d.setUint16(8, rows.length, true); d.setUint16(10, rows.length, true); d.setUint32(12, cb, true); d.setUint32(16, off, true);
  return new Blob([...body, ...cen, end], { type: 'application/zip' });
}
export { ZipCryptoKeys };
