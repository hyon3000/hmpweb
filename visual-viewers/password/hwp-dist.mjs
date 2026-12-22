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
import { openCfb } from '../office-region/cfb-range.mjs?v=2bd701e9';
import { aesEcbDecrypt, aesEcbEncrypt, hash, utf8, utf16le, eq, concat } from './crypto.mjs?v=ea39d5cf';
import { inflate } from '../office-region/flate.mjs?v=7806cbf2';
import { packStream, encodeRecords, encodeRecord } from '../rebuild/hwp/hwp-records.mjs';
import { tidyDeflate } from './deflate-end.mjs';
import { writeCfb } from './cfb-write.mjs?v=99facb9a';
import { PwError } from './ooxml.mjs?v=f809c7c1';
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
  if (flags & 2) return { kind: 'password', flags, cfb };       // HWP 5 password encryption: opened by hwp-pw.mjs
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

// ---------------------------------------------------------------------------------------------------------------------------------
// WRITING a distribution document (same spec, other direction). buildHwpDist(plainHwp, {password, copyBlock, printBlock}) -> Blob:
//   FileHeader bit 2 set; every BodyText/SectionN becomes ViewText/SectionN = [record 28 + AES-128-ECB(stream)], and BodyText/SectionN is
//   replaced by a one-paragraph notice (what older readers show); Scripts/* and DocHistory/* are encrypted in place; DocInfo is NOT
//   encrypted and is copied unchanged (the sample and the spec have no record 28 there); everything else is copied byte for byte, except
//   PrvText (replaced: the preview would leak the text) and PrvImage (dropped: it is a picture of the page).
// Each encrypted stream gets its own random seed. The password itself is only hashed (SHA-1 hex, upper case) and never stored.
const KEEP_FLAGS = 0x8000; // bit 15 is set in every Hancom distribution document we have seen; its meaning is not documented, so a new document copies it
const NOTICE = '이 문서는 배포용 문서입니다. 문서를 읽으려면 배포용 문서를 지원하는 최신 버전의 한글 또는 한글 전용 뷰어가 필요합니다.';
const rec28 = (hex, flags, seed) => {
  const d = new Uint8Array(256), off = (seed & 15) + 4;
  d.set(utf16le(hex), off); d[off + 80] = flags & 255; d[off + 81] = (flags >> 8) & 255;
  let st = seed >>> 0, left = 0, val = 0;
  const rnd = () => { st = (Math.imul(st, 214013) + 2531011) >>> 0; return (st >>> 16) & 0x7fff; };
  for (let i = 0; i < 256; i++) { if (left === 0) { val = rnd() & 0xff; left = (rnd() & 0x0f) + 1; } d[i] ^= val; left--; }
  d[0] = seed & 255; d[1] = (seed >>> 8) & 255; d[2] = (seed >>> 16) & 255; d[3] = (seed >>> 24) & 255; // the seed itself is stored as is
  return encodeRecord(REC_TAG, 0, d);
};
export const sha1Hex = async pw => [...await hash('sha1', utf8(pw))].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const randSeed = () => { const a = new Uint32Array(1); (globalThis.crypto || {}).getRandomValues?.(a); return (a[0] || (Math.random() * 4294967296)) >>> 0; };
const EXT_UNITS = new Set([1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23]);
// The notice section: the first paragraph of the real section keeps its section / column definition (page size and margins), the text is replaced.
function noticeSection(recs) {
  const i0 = recs.findIndex(r => r.tag === 0x42 && r.level === 0);
  const units = []; const out = [];
  const w = s => { for (let i = 0; i < s.length; i++) units.push(s.charCodeAt(i)); };
  let hd = new Uint8Array(24), L = 0, ctrls = [];
  if (i0 >= 0) {
    const h = recs[i0]; L = h.level; hd = h.d.slice(0, Math.max(24, h.d.length));
    let end = i0 + 1; while (end < recs.length && recs[end].level > L) end++;
    const kids = recs.slice(i0 + 1, end), text = kids.find(r => r.tag === 0x43 && r.level === L + 1), blocks = [];
    if (text) for (let u = 0, n = text.d.length >> 1; u < n; u++) {
      const c = text.d[2 * u] | text.d[2 * u + 1] << 8;
      if (EXT_UNITS.has(c) || (c >= 4 && c <= 8) || c === 19 || c === 20 || c === 9) { if (c === 2 && u + 8 <= n) blocks.push(u); u += 7; }
    }
    for (let k = 0; k < kids.length; k++) if (kids[k].tag === 0x47 && kids[k].level === L + 1) {
      const id = String.fromCharCode(kids[k].d[3], kids[k].d[2], kids[k].d[1], kids[k].d[0]); let e = k + 1; while (e < kids.length && kids[e].level > L + 1) e++;
      if (id === 'secd' || id === 'cold') ctrls.push(...kids.slice(k, e)); k = e - 1;
    }
    if (blocks.length && ctrls.filter(r => r.level === L + 1).length === blocks.length) for (const u of blocks) for (let k = 0; k < 8; k++) units.push(text.d[2 * (u + k)] | text.d[2 * (u + k) + 1] << 8);
    else ctrls = [];
  }
  const nCtl = units.length >> 3;
  w(NOTICE); units.push(13);
  const t = new Uint8Array(units.length * 2); units.forEach((c, i) => { t[2 * i] = c & 255; t[2 * i + 1] = c >> 8; });
  const v = new DataView(hd.buffer, hd.byteOffset, hd.byteLength);
  v.setUint32(0, (units.length | 0x80000000) >>> 0, true); v.setUint32(4, nCtl ? 4 : 0, true); v.setUint16(12, 1, true); v.setUint16(14, 0, true); v.setUint16(16, 0, true); hd.fill(0, 18); // no line segments, no instance id (Hancom's own notice paragraph has none)
  out.push({ tag: 0x42, level: L, d: hd }, { tag: 0x43, level: L + 1, d: t }, { tag: 0x44, level: L + 1, d: new Uint8Array(8) }, ...ctrls);
  return encodeRecords(out);
}
export async function buildHwpDist(plain, { password, copyBlock = true, printBlock = true, baseFlags = KEEP_FLAGS, signal } = {}) {
  if (!password) throw new PwError('need-password');
  const { records } = await import('../rebuild/hwp/hwp-reader.mjs?v=cafbacba');
  const cfb = await openCfb(plain, signal), streams = [];
  const walk = async (parent, prefix) => {
    for await (const e of cfb.children(parent)) {
      signal?.throwIfAborted(); const path = prefix + e.name;
      if (e.type === 1) { await walk(e, path + '/'); continue; }
      if (e.type === 2) streams.push({ path, data: await readAll(cfb, e) });
    }
  };
  await walk(cfb.root, '');
  const fh = streams.find(s => s.path === 'FileHeader'); if (!fh || fh.data.length < 40) throw new PwError('corrupt');
  const flags = (fh.data[36] | (fh.data[37] << 8) | (fh.data[38] << 16) | (fh.data[39] << 24)) >>> 0;
  if (flags & ((1 << 1) | (1 << 2) | (1 << 4) | (1 << 8) | (1 << 10))) throw new PwError('unsupported'); // already protected
  const compressed = !!(flags & 1), hex = await sha1Hex(password), key = utf16le(hex).slice(0, 16), optFlags = (baseFlags & ~3) | (copyBlock ? 1 : 0) | (printBlock ? 2 : 0);
  const seal = async (raw, z) => { const body = await packStream(raw, compressed, 'aligned', z), enc = aesEcbEncrypt(key, body); return concat(rec28(hex, optFlags, randSeed()), enc); };
  const unpack = async data => { if (!compressed) return { raw: data, z: null }; const z = await tidyDeflate(data); return { raw: await inflate(z, { raw: true, max: LIMIT }), z }; };
  const out = [];
  for (const s of streams) {
    signal?.throwIfAborted();
    if (s.path === 'FileHeader') { const d = s.data.slice(); d[36] |= 4; out.push({ name: s.path, data: d }); }
    else if (/^BodyText\/Section\d+$/.test(s.path)) {
      const { raw, z } = await unpack(s.data), n = s.path.slice(9);
      out.push({ name: 'ViewText/' + n, data: await seal(raw, z) });
      out.push({ name: s.path, data: await packStream(noticeSection(records(raw)), compressed, 'plain') });
    } else if (/^(Scripts\/(JScriptVersion|DefaultJScript)|DocHistory\/(HistoryLastDoc|VersionLog\d+))$/.test(s.path)) { const { raw, z } = await unpack(s.data); out.push({ name: s.path, data: await seal(raw, z) }); }
    else if (s.path === 'DocInfo') { const { raw, z } = await unpack(s.data); out.push({ name: s.path, data: compressed ? await packStream(raw, true, 'plain', z) : s.data }); } // not encrypted; Hancom ends it with the CRC-32 + size trailer
    else if (s.path === 'PrvText') out.push({ name: s.path, data: utf16le('\r\n') });
    else if (s.path === 'PrvImage') continue;
    else out.push({ name: s.path, data: s.data });
  }
  if (!out.some(s => s.name.startsWith('ViewText/'))) throw new PwError('corrupt');
  return writeCfb(out);
}
