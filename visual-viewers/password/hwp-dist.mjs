// MIT License. Copyright (c) HMP Web contributors.
// HWP 5.x "distribution documents" (배포용 문서, FileHeader bit 2): the body lives encrypted in ViewText/Section<N> (and Scripts/*, DocHistory/*).
// Own code written from Hancom's public "한글 문서 파일 형식 – 배포용 문서" revision 1.2 (2014-10-09):
//   each encrypted stream starts with the record HWPTAG_DISTRIBUTE_DOC_DATA (tag 28, 256 data bytes). Data byte 0..3 = seed. A pseudo-random array
//   (MSVC srand(seed)/rand(): odd calls give the byte value A = rand()&0xFF, even calls the run length B = (rand()&0x0F)+1) is XORed over the
//   256 bytes. At offset (seed & 15) + 4 sits the SHA-1 hex string (40 UTF-16LE characters) of the password the author chose, followed by
//   the option flags (u16: 0x01 no copying, 0x02 no printing). The first 16 bytes of that string are the AES-128-ECB key of the streams.
// So the key travels inside the file: a distribution document opens for everybody (as in Hancom's own viewer); the password is only the
// test for lifting the editing restriction (its SHA-1 must equal the stored one). The password itself is never kept.
// The product notice Hancom asks for: "본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다."
import { openCfb } from '../office-region/cfb-range.mjs?v=227';
import { aesEcbDecrypt, hash, utf8, eq, concat } from './crypto.mjs?v=1';
import { tidyDeflate } from './deflate-end.mjs';
import { writeCfb } from './cfb-write.mjs?v=1';
import { PwError } from './ooxml.mjs?v=1';
const REC_TAG = 28, LIMIT = 1 << 29;
const ENC_PATH = /^(ViewText\/Section\d+|Scripts\/(JScriptVersion|DefaultJScript)|DocHistory\/(HistoryLastDoc|VersionLog\d+))$/;
async function readAll(cfb, e, max = LIMIT) { const parts = []; let n = 0; for await (const c of cfb.bytes(e)) { n += c.length; if (n > max) throw new PwError('too-big'); parts.push(c); } return concat(...parts); }
// -> {hash: '40 hex chars', flags, key: Uint8Array(16)} from the first 260 bytes of an encrypted stream, or null when it is not that record
export function parseDistRecord(b) {
  if (b.length < 260) return null;
  const h = (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  if ((h & 1023) !== REC_TAG || h >>> 20 !== 256) return null;
  const d = b.slice(4, 260), seed = (d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)) >>> 0;
  let st = seed, left = 0, val = 0;
  const rnd = () => { st = (Math.imul(st, 214013) + 2531011) >>> 0; return (st >>> 16) & 0x7fff; };
  for (let i = 0; i < 256; i++) { if (left === 0) { val = rnd() & 0xff; left = (rnd() & 0x0f) + 1; } d[i] ^= val; left--; }
  const off = (seed & 15) + 4; if (off + 82 > 256) return null;
  let hex = ''; for (let i = 0; i < 40; i++) { const c = d[off + 2 * i] | (d[off + 2 * i + 1] << 8); if (!/[0-9A-Fa-f]/.test(String.fromCharCode(c))) return null; hex += String.fromCharCode(c); }
  return { hash: hex.toUpperCase(), flags: d[off + 80] | (d[off + 81] << 8), keyBytes: d.slice(off, off + 80) };
}
// The key is the first 16 BYTES of the 80-byte UTF-16 string, as the document says ("처음부터 16바이트까지").
const keyOf = rec => rec.keyBytes.slice(0, 16);
// -> ctx or null (not a distribution document). Throws PwError('corrupt') when flagged but unreadable.
export async function inspectHwpDist(file, signal) {
  if (file.size < 1536) return null;
  const h = new Uint8Array(await file.slice(0, 4).arrayBuffer()); if (!(h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0)) return null;
  let cfb; try { cfb = await openCfb(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  const fh = await cfb.lookup(cfb.root, 'FileHeader'); if (!fh || fh.size < 40) return null;
  const hb = await readAll(cfb, fh, 4096);
  if (String.fromCharCode(...hb.subarray(0, 17)) !== 'HWP Document File') return null;
  const flags = (hb[36] | (hb[37] << 8) | (hb[38] << 16) | (hb[39] << 24)) >>> 0;
  if (flags & 2) return { kind: 'password', flags };            // HWP 5 password encryption: not publicly documented
  if (!(flags & 4)) return null;
  if (flags & ((1 << 4) | (1 << 10))) throw new PwError('unsupported'); // DRM / certificate DRM
  const vt = await cfb.lookup(cfb.root, 'ViewText'), s0 = vt && await cfb.lookup(vt, 'Section0');
  if (!s0 || s0.type !== 2) throw new PwError('corrupt');
  let head = new Uint8Array(0); for await (const c of cfb.bytes(s0)) { head = concat(head, c); if (head.length >= 260) break; }
  const rec = parseDistRecord(head); if (!rec) throw new PwError('corrupt');
  return { kind: 'dist', cfb, flags, rec, copyBlocked: !!(rec.flags & 1), printBlocked: !!(rec.flags & 2) };
}
// Password check for lifting the editing restriction: SHA-1 of the password (UTF-8) against the stored hash. -> boolean
export async function checkDistPassword(ctx, pw) {
  const hex = [...await hash('sha1', utf8(pw))].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return eq(utf8(hex), utf8(ctx.rec.hash));
}
// Rebuilds an ordinary (non-distribution) HWP: ViewText/SectionN decrypted and stored as BodyText/SectionN, the other encrypted streams
// decrypted in place, bit 2 of the FileHeader cleared, everything else copied byte for byte. Original untouched. -> Blob
export async function decryptHwpDist(file, ctx, { signal } = {}) {
  const { cfb } = ctx, key = keyOf(ctx.rec), byName = new Map(); let total = 0;
  const walk = async (parent, prefix) => {
    for await (const e of cfb.children(parent)) {
      signal?.throwIfAborted();
      const path = prefix + e.name;
      if (e.type === 1) { await walk(e, path + '/'); continue; }
      if (e.type !== 2) continue;
      if (path.startsWith('ViewText/') && !ENC_PATH.test(path)) continue;
      let data = await readAll(cfb, e); total += data.length; if (total > LIMIT) throw new PwError('too-big');
      let name = path;
      if (ENC_PATH.test(path)) {
        if (!parseDistRecord(data)) throw new PwError('corrupt');
        const body = data.subarray(260), n = body.length - (body.length % 16), plain = new Uint8Array(body.length); plain.set(body);
        aesEcbDecrypt(key, body.subarray(0, n), plain.subarray(0, n)); data = plain;
        if (ctx.flags & 1) data = await tidyDeflate(data); // the block padding after the deflate stream would be rejected by strict inflaters
        if (path.startsWith('ViewText/')) name = 'BodyText/' + path.slice(9);
      } else if (path === 'DocInfo' && (ctx.flags & 1)) data = await tidyDeflate(data); // Hancom leaves block padding here too
      else if (path === 'FileHeader') { data = data.slice(); data[36] &= ~4; }
      if (path.startsWith('ViewText/') || !byName.has(name)) byName.set(name, { name, data }); // the decrypted ViewText replaces the placeholder BodyText
    }
  };
  await walk(cfb.root, '');
  if (!byName.has('FileHeader')) throw new PwError('corrupt');
  return writeCfb([...byName.values()]);
}
