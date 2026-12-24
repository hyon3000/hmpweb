// Test helper: writes encrypted legacy / HWP / ODF / PPT files of any size to disk, in 1 MiB steps (nothing big is held in memory), with the
// password "secret". The ciphers are written here from the file format descriptions, not taken from the viewer code, except the keystream
// bookkeeping of legacy.mjs (BlockStream, RC4 is its own inverse): the same unprotected plaintext is kept as a SHA-256 so a test can check the
// decrypted result against it.
//   node make-big.mjs xls|doc|hwp|odf|ppt OUT MB     (also: import { makeBig })
import fs from 'node:fs';
import nodeCrypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { writeCfb } from '../cfb-write.mjs';
import { RC4, md5, utf16le, concat } from '../crypto.mjs';
import { BlockStream } from '../legacy.mjs';
import { deriveKey as hwpKey } from '../hwp-pw.mjs';
import { inspectPpt } from '../ppt.mjs';
import { unlockLegacy } from '../legacy.mjs';
import { openCfb } from '../../office-region/cfb-range.mjs';
import { desEcbEncrypt } from '../des.mjs';
import { zipBlob, crc32 } from '../../office-region/zip-build.mjs';
export const PW = 'secret';
const MB = 1 << 20, le32 = n => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
const sha = h => h.digest('hex');
let seed = 12345; const fill = b => { for (let i = 0; i < b.length; i++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; b[i] = seed & 255; } return b; };
const rc4Keyer = (salt, pw) => { const h0 = md5(utf16le(pw)), unit = concat(h0.subarray(0, 5), salt), h1 = md5(concat(...Array(16).fill(unit))); return blk => md5(concat(h1.subarray(0, 5), le32(blk))); };
function verifier(salt, keyFor) { const rc = new RC4(keyFor(0)), ev = crypto.getRandomValues(new Uint8Array(16)), evh = md5(ev); return concat(Uint8Array.of(1, 0, 1, 0), salt, rc.apply(ev.slice()), rc.apply(evh.slice())); } // EncryptionVersionInfo 1.1 + salt + verifier + hash
const syncKey = keyFor => ({ keyFor: async b => keyFor(b) });
async function toDisk(blob, out) { await pipeline(Readable.fromWeb(blob.stream()), fs.createWriteStream(out)); }
// writes `n` bytes made by gen(len) -> Uint8Array to a file in 1 MiB pieces; returns {path, size}
function bigFile(path, n, gen) { const fd = fs.openSync(path, 'w'); for (let o = 0; o < n; o += MB) fs.writeSync(fd, gen(Math.min(MB, n - o), o)); fs.closeSync(fd); }
// ---- XLS: BIFF8 workbook, RC4 (FilePass type 1). Records after FilePass are encrypted except BOF/InterfaceHdr/BoundSheet position.
export async function makeXls(out, mb) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), keyFor = rc4Keyer(salt, PW), bs = new BlockStream(async b => keyFor(b), 1024);
  const rec = (id, body) => { const r = new Uint8Array(4 + body.length); r[0] = id & 255; r[1] = id >> 8; r[2] = body.length & 255; r[3] = body.length >> 8; r.set(body, 4); return r; };
  const bof = rec(0x0809, new Uint8Array(16)), pass = rec(0x002f, concat(Uint8Array.of(1, 0), verifier(salt, keyFor)));
  const sp = out + '.stream', fd = fs.openSync(sp, 'w'), h = nodeCrypto.createHash('sha256'); let size = 0;
  const put = b => { fs.writeSync(fd, b); size += b.length; };
  put(bof); put(pass); await bs.seek(bof.length + pass.length);
  const target = mb * MB; let chunk = [], clen = 0; // records are encrypted in order, so the keystream follows the stream
  const flush = () => { const b = concat(...chunk); put(b); chunk = []; clen = 0; };
  for (let i = 0; size + clen < target; i++) {
    const len = i % 7 === 0 ? 8000 : 100 + (i * 37) % 3000, id = 0x0200 + i % 5, body = fill(new Uint8Array(len)); // unknown to the reader, treated as data
    h.update(rec(id, body)); // plaintext hash (header + body)
    const r = rec(id, body); await bs.consume(null, 0, 4, true); await bs.consume(r, 4, len, false);
    chunk.push(r); clen += r.length; if (clen > MB) flush();
  }
  const eof = rec(0x000a, new Uint8Array(0)); h.update(eof); await bs.consume(null, 0, 4, true); chunk.push(eof); flush(); fs.closeSync(fd);
  await toDisk(await writeCfb([{ name: 'Workbook', data: await fs.openAsBlob(sp) }]), out); fs.unlinkSync(sp);
  return { sha: sha(h), pw: PW, kind: 'xls' };
}
// ---- DOC: FIB (68 plain bytes) + RC4 keystream from byte 0 of WordDocument and of the table stream (whose first 52 bytes are the header).
export async function makeDoc(out, mb) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), keyFor = rc4Keyer(salt, PW), hdr = verifier(salt, keyFor);
  const wd = new Uint8Array(68); wd[0] = 0xec; wd[1] = 0xa5; wd[10] = 0x00; wd[11] = 0x03; wd.set(le32(hdr.length), 14); // flags 0x300: encrypted + 1Table
  const sp = out + '.stream', fd = fs.openSync(sp, 'w'), h = nodeCrypto.createHash('sha256'), bs = new BlockStream(async b => keyFor(b), 512);
  const body = mb * MB - 68; let first = true;
  const all = new Uint8Array(68); all.set(wd);
  await bs.consume(all, 0, 68, false); fs.writeSync(fd, wd); // header stays plain, the keystream still advances
  for (let o = 0; o < body; o += MB) { const b = fill(new Uint8Array(Math.min(MB, body - o))); h.update(b); await bs.consume(b, 0, b.length, false); fs.writeSync(fd, b); first = false; }
  fs.closeSync(fd); void first;
  const tbl = new Uint8Array(hdr.length + 600), tb = new BlockStream(async b => keyFor(b), 512); fill(tbl.subarray(hdr.length)); const tplain = tbl.slice(hdr.length);
  await tb.consume(tbl, 0, tbl.length, false); tbl.set(hdr, 0); // the header is stored plain
  await toDisk(await writeCfb([{ name: 'WordDocument', data: await fs.openAsBlob(sp) }, { name: '1Table', data: tbl }]), out); fs.unlinkSync(sp);
  return { sha: sha(h), tableSha: sha(nodeCrypto.createHash('sha256').update(tplain)), pw: PW, kind: 'doc', tableHeader: hdr.length };
}
// ---- HWP 5 with the ordinary password level: DocInfo / BodyText/SectionN = DES-ECB(raw deflate of the records), here in stored (uncompressed) deflate blocks.
const stored = (data, last = true) => { const out = []; for (let o = 0; o < data.length || !out.length; o += 65535) { const n = Math.min(65535, data.length - o), b = new Uint8Array(5 + n); b[0] = o + n >= data.length && last ? 1 : 0; b[1] = n & 255; b[2] = n >> 8; b[3] = ~n & 255; b[4] = (~n >> 8) & 255; b.set(data.subarray(o, o + n), 5); out.push(b); } return concat(...out); };
export async function makeHwp(out, mb) {
  const key = hwpKey(PW), rec = (tag, body) => { const h = new Uint8Array(4 + body.length); new DataView(h.buffer).setUint32(0, tag | (Math.min(body.length, 4095) << 20), true); h.set(body, 4); return h; };
  const des = d => { const pad = new Uint8Array(Math.ceil(d.length / 8) * 8); pad.set(d); return desEcbEncrypt(key, pad); };
  const docInfo = des(stored(rec(0x010, new Uint8Array(26))));
  const fh = new Uint8Array(256); fh.set(new TextEncoder().encode('HWP Document File')); fh[32] = 5; fh[36] = 2 | 1; // password + compressed
  const sp = out + '.stream', fd = fs.openSync(sp, 'w'), h = nodeCrypto.createHash('sha256'); let written = 0, dLen = 0;
  // Section0: stored-deflate blocks, every block encrypted on its own (DES-ECB is blockwise, 65540-byte blocks are not a multiple of 8, so pad each block
  // payload to 65535 + 5 = 65540... instead build whole 8-byte aligned pieces from a plain deflate byte stream).
  const first = rec(0x042, new Uint8Array(22)), n = mb * MB, plain = new Uint8Array(1 << 20);
  const piece = (i, last) => { const p = i === 0 ? concat(first, fill(new Uint8Array(MB - first.length))) : fill(new Uint8Array(MB)); return stored(p, last); };
  const pieces = Math.ceil(n / (MB + 20 * 5)); let carry = new Uint8Array(0); void plain;
  for (let i = 0; i < pieces; i++) {
    const d = concat(carry, piece(i, i === pieces - 1)), whole = i === pieces - 1 ? Math.ceil(d.length / 8) * 8 : d.length - d.length % 8, buf = new Uint8Array(whole); buf.set(d.subarray(0, Math.min(whole, d.length)));
    carry = d.length > whole ? d.slice(whole) : new Uint8Array(0);
    dLen += i === pieces - 1 ? d.length : buf.length; h.update(i === pieces - 1 ? buf.subarray(0, d.length) : buf); fs.writeSync(fd, desEcbEncrypt(key, buf)); written += whole;
  }
  fs.closeSync(fd);
  await toDisk(await writeCfb([{ name: 'FileHeader', data: fh }, { name: 'DocInfo', data: docInfo }, { name: 'BodyText/Section0', data: await fs.openAsBlob(sp) }]), out); fs.unlinkSync(sp);
  return { sha: sha(h), pw: PW, kind: 'hwp', sectionSize: written, dLen };
}
// ---- ODF: zip with mimetype, a plain manifest and two members encrypted with AES-256-CBC (PBKDF2-SHA1 over SHA-256(password)), after "deflating" (stored blocks).
export async function makeOdf(out, mb) {
  const enc = new TextEncoder(), b64 = u => Buffer.from(u).toString('base64'), key0 = nodeCrypto.createHash('sha256').update(PW).digest(), rows = [], info = [];
  const row = (name, data, method, usize, checksum) => rows.push({ name, data, method, usize, checksum });
  const mt = enc.encode('application/vnd.oasis.opendocument.text'); row('mimetype', mt, 0, mt.length, crc32(mt));
  const h = nodeCrypto.createHash('sha256');
  const member = (name, n, big) => {
    const salt = nodeCrypto.randomBytes(16), iv = nodeCrypto.randomBytes(16), key = nodeCrypto.pbkdf2Sync(key0, salt, 1000, 32, 'sha1'), c = nodeCrypto.createCipheriv('aes-256-cbc', key, iv);
    const sp = out + '.' + name; const fd = fs.openSync(sp, 'w'); let crc = 0, size = 0, sum = null, head = [], hl = 0;
    const put = b => { fs.writeSync(fd, b); crc = crc32(b, crc); size += b.length; };
    const parts = []; const total = Math.ceil(n / MB);
    for (let i = 0; i < total; i++) {
      const d = stored(fill(new Uint8Array(i === total - 1 ? n - (total - 1) * MB : MB)), false); // not final: a last empty block closes the stream below
      if (hl < 1024) { head.push(d); hl += d.length; }
      if (big) h.update(d); put(c.update(d));
    }
    const endBlk = Uint8Array.of(1, 0, 0, 255, 255); if (hl < 1024) { head.push(endBlk); } if (big) h.update(endBlk);
    put(Buffer.concat([c.update(endBlk), c.final()])); fs.closeSync(fd);
    sum = nodeCrypto.createHash('sha256').update(concat(...head).subarray(0, 1024)).digest();
    info.push({ name, size: n, iv, salt, sum }); return { sp, crc, size };
  };
  const sm = member('styles.xml', 5000, false), bg = member('content.xml', mb * MB, true);
  for (const [nm, m] of [['styles.xml', sm], ['content.xml', bg]]) row(nm, null, 0, m.size, m.crc), rows[rows.length - 1].path = m.sp;
  for (const r of rows) if (r.path) r.data = await fs.openAsBlob(r.path);
  const ent = info.map(f => `<manifest:file-entry manifest:full-path="${f.name}" manifest:media-type="text/xml" manifest:size="${f.size}"><manifest:encryption-data manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" manifest:checksum="${b64(f.sum)}"><manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" manifest:initialisation-vector="${b64(f.iv)}"/><manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:key-size="32" manifest:iteration-count="1000" manifest:salt="${b64(f.salt)}"/><manifest:start-key-generation manifest:start-key-generation-name="http://www.w3.org/2000/09/xmldsig#sha256" manifest:key-size="32"/></manifest:encryption-data></manifest:file-entry>`).join('');
  const man = enc.encode(`<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>${ent}</manifest:manifest>`);
  row('META-INF/manifest.xml', man, 0, man.length, crc32(man));
  await toDisk(zipBlob(rows, 2 ** 32 - 1), out); for (const r of rows) if (r.path) fs.unlinkSync(r.path);
  return { sha: sha(h), pw: PW, kind: 'odf', encSize: bg.size, plainSize: mb * MB };
}
// ---- PPT: the real PowerPoint-made-by-POI fixture (password "password") with its Pictures stream replaced by ONE picture of `mb` MB, encrypted field by field
// (header 8, uid 16, tag 1, data - each with a fresh RC4 at block 0). The other streams are copied unchanged.
export async function makePpt(out, mb) {
  const fx = new URL('./fixtures/ppt-poi-png-rc4capi-40.ppt', import.meta.url), file = new Blob([fs.readFileSync(fx)]), ctx = await inspectPpt(file), u = await unlockLegacy(ctx, 'password'), key0 = await u.keyFor(0);
  const streams = []; for (const name of ['Current User', 'PowerPoint Document']) { const e = await ctx.cfb.lookup(ctx.cfb.root, name), parts = []; for await (const c of ctx.cfb.bytes(e)) parts.push(c.slice()); streams.push({ name, data: concat(...parts) }); }
  const n = mb * MB, hdr = new Uint8Array(8); new DataView(hdr.buffer).setUint16(0, 0x6e0 << 4 | 0, true); new DataView(hdr.buffer).setUint16(2, 0xf01e, true); new DataView(hdr.buffer).setUint32(4, 16 + 1 + n, true);
  const sp = out + '.stream', fd = fs.openSync(sp, 'w'), h = nodeCrypto.createHash('sha256'), rc = new RC4(key0);
  fs.writeSync(fd, new RC4(key0).apply(hdr.slice())); fs.writeSync(fd, new RC4(key0).apply(fill(new Uint8Array(16)))); fs.writeSync(fd, new RC4(key0).apply(Uint8Array.of(0xff)));
  for (let o = 0; o < n; o += MB) { const b = fill(new Uint8Array(Math.min(MB, n - o))); h.update(b); fs.writeSync(fd, rc.apply(b)); }
  fs.closeSync(fd);
  await toDisk(await writeCfb([...streams, { name: 'Pictures', data: await fs.openAsBlob(sp) }]), out); fs.unlinkSync(sp);
  return { sha: sha(h), pw: 'password', kind: 'ppt', dataFrom: 8 + 16 + 1 };
}
export const makeBig = (kind, out, mb) => ({ xls: makeXls, doc: makeDoc, hwp: makeHwp, odf: makeOdf, ppt: makePpt })[kind](out, mb);
if (process.argv[1] && process.argv[1].endsWith('make-big.mjs') && process.argv[2]) console.log(JSON.stringify(await makeBig(process.argv[2], process.argv[3], Number(process.argv[4] || 8))));
