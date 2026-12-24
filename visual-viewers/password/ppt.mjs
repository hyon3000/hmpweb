// MIT License. Copyright (c) HMP Web contributors.
// Password-protected PowerPoint 97-2003 (.ppt/.pps/.pot) files: the only encryption [MS-PPT] allows is RC4 CryptoAPI ([MS-OFFCRYPTO] 2.3.5), described in a
// CryptSession10Container that the newest UserEditAtom points to (encryptSessionPersistIdRef). Layout, as measured against files made by PowerPoint and
// by Apache POI (see visual-viewers/password/tests/ppt-password.test.mjs):
//  - "Current User" headerToken 0xF3D1C4DF means encrypted (0xE391C05F = plain).
//  - every persist object of the "PowerPoint Document" stream (header included) is ONE RC4 stream whose key is derived with block number = its persistId;
//    UserEditAtom, PersistDirectoryAtom and the CryptSession10Container stay plain.
//  - every picture in the "Pictures" stream is encrypted field by field, each field with a fresh RC4 started at block 0
//    (record header 8, rgbUid1 16, rgbUid2 16 when recInstance is odd, metafile header 34 or the 1-byte tag, then the data).
// Like legacy.mjs the streams are decrypted in memory and written back in place (same sizes); the encrypted marks are cleared so the normal viewers read an
// ordinary file. The key derivation and the password verifier are the ones of legacy.mjs (one implementation). The password is only used to derive keys.
import { openCfb } from '../office-region/cfb-range.mjs?v=2bd701e9';
import { RC4 } from './crypto.mjs?v=ea39d5cf';
import { PwError } from './ooxml.mjs?v=327ebc30';
import { parseEnc, readStream, applyEdits } from './legacy.mjs?v=c3fa63ac';
import { spillSink, copyInto, streamIO, STEP } from './spill.mjs?v=6889043f';
const u16 = (b, p) => b[p] | (b[p + 1] << 8), u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const LIMIT = 1 << 30, ENC_TOKEN = 0xf3d1c4df, PLAIN_TOKEN = 0xe391c05f, REC_USER_EDIT = 0x0ff5, REC_PERSIST_DIR = 0x1772, REC_CRYPT = 0x2f14;
const bad = () => new PwError('corrupt');
// The edit chain newest -> oldest. read(offset, n) -> Uint8Array. Returns { edits: [{at, len, sessionId}], objects: Map(offset -> persistId) } with newest ids winning.
async function chain(read, size, start) {
  const edits = [], seen = new Set(), newest = new Map(), objects = new Map(); let at = start;
  for (let n = 0; at && n < 100000; n++) {
    if (seen.has(at) || at + 36 > size) throw bad(); seen.add(at);
    const h = await read(at, 36), len = u32(h, 4);
    if (u16(h, 2) !== REC_USER_EDIT || len < 0x1c || at + 8 + len > size) throw bad();
    const e = { at, len, sessionId: len >= 0x20 ? u32(await read(at + 36, 4), 0) : 0 }; edits.push(e);
    const prev = u32(h, 16), dirAt = u32(h, 20);
    if (dirAt + 8 > size) throw bad();
    const dh = await read(dirAt, 8), dlen = u32(dh, 4);
    if (u16(dh, 2) !== REC_PERSIST_DIR || dlen > (1 << 24) || dirAt + 8 + dlen > size) throw bad();
    const d = await read(dirAt + 8, dlen);
    for (let p = 0; p + 4 <= d.length;) {
      const x = u32(d, p); p += 4; const first = x & 0xfffff, cnt = x >>> 20;
      if (p + cnt * 4 > d.length) throw bad();
      for (let k = 0; k < cnt; k++, p += 4) { const id = first + k, off = u32(d, p); if (!newest.has(id)) newest.set(id, off); if (!objects.has(off)) objects.set(off, id); }
    }
    at = prev;
  }
  return { edits, newest, objects };
}
export async function inspectPpt(file, signal) {
  if (file.size < 1536) return null;
  const h = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!(h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0)) return null;
  let cfb; try { cfb = await openCfb(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  const cu = await cfb.open('Current User'), pd = await cfb.open('PowerPoint Document'); if (!cu || !pd || cu.size < 20) return null;
  const c = await cu.read(0, 20); if (u32(c, 12) !== ENC_TOKEN) return null;
  const read = (o, n) => pd.read(o, n), { edits, newest } = await chain(read, pd.size, u32(c, 16));
  const id = edits[0]?.sessionId, off = id ? newest.get(id) : null;
  if (!off || off + 8 > pd.size) throw new PwError('unsupported');
  const ch = await read(off, 8), len = u32(ch, 4);
  if (u16(ch, 2) !== REC_CRYPT) throw new PwError('unsupported');
  if (len < 32 || len > 65536 || off + 8 + len > pd.size) throw bad();
  const enc = parseEnc(await read(off + 8, len), 0); // throws 'unsupported' for anything but RC4 CryptoAPI headers it knows
  if (enc.kind !== 'capi') throw new PwError('unsupported');
  return { app: 'ppt', cfb, enc };
}
// Picture field layout ([MS-ODRAW] OfficeArtBlip): the second uid is there when recInstance is odd; metafiles (EMF/WMF/PICT) have a 34-byte header, bitmaps a tag byte.
// seg(at, n) decrypts n bytes with a fresh RC4 and returns them when n <= 64; peek(at, n) returns bytes past the last field (never decrypted); both are
// async so the same walk serves the in-memory stream and the disk copy.
async function decryptPictures(size, seg, peek) {
  let pos = 0;
  while (pos + 8 <= size) {
    const h = await seg(pos, 8);
    const inst = u16(h, 0) >> 4, type = u16(h, 2), len = u32(h, 4), end = pos + 8 + len;
    if (type < 0xf01a || type > 0xf02a || end > size) throw bad();
    let at = pos + 8; const uids = inst & 1 ? 2 : 1, meta = type >= 0xf01a && type <= 0xf01c ? 34 : 1;
    for (let k = 0; k < uids; k++) { await seg(at, 16); at += 16; }
    if (at + meta > end) throw bad();
    await seg(at, meta); at += meta; await seg(at, end - at); pos = end;
  }
  if (pos !== size) for (let p = pos; p < size; p += STEP) if ((await peek(p, Math.min(STEP, size - p))).some(Boolean)) throw bad();
}
// Big file: same as decryptPpt below, but the original is copied into a disk temp file and the decrypted bytes are patched in place, one object
// (in 1 MiB steps) at a time. -> File
async function decryptPptSpill(file, ctx, unlock, sink, { signal, onProgress }) {
  const { cfb } = ctx, cuE = await cfb.lookup(cfb.root, 'Current User'), pdE = await cfb.lookup(cfb.root, 'PowerPoint Document');
  try {
    await copyInto(sink, file, signal, p => onProgress?.(p * 0.2));
    const cuIo = streamIO(file, cfb, cuE, sink), pdIo = streamIO(file, cfb, pdE, sink), cu = await cuIo.read(0, cuE.size);
    const { edits: chainEdits, objects } = await chain((o, n) => pdIo.read(o, n), pdE.size, u32(cu, 16));
    const done = [...objects].sort((a, b) => a[0] - b[0]), patches = []; let prevEnd = 0, n = 0;
    for (const [off, id] of done) {
      signal?.throwIfAborted(); onProgress?.(0.2 + 0.7 * (++n / done.length));
      if (off < prevEnd || off + 8 > pdE.size) throw bad();
      const h = await pdIo.read(off, 8), type = u16(h, 2);
      if (type === REC_CRYPT && (h[0] & 15) === 15) { patches.push([off, Uint8Array.of(h[0] & 0xf0)]); prevEnd = off + 8 + u32(h, 4); continue; }
      if (type === REC_USER_EDIT || type === REC_PERSIST_DIR) { prevEnd = off + 8 + u32(h, 4); continue; }
      const rc = new RC4(await unlock.keyFor(id)); rc.apply(h);
      const len = u32(h, 4), end = off + 8 + len; if (end > pdE.size) throw bad();
      await pdIo.write(off, h);
      for (let p = off + 8; p < end; p += STEP) { const b = await pdIo.read(p, Math.min(STEP, end - p)); rc.apply(b); await pdIo.write(p, b); }
      prevEnd = end;
    }
    for (const e of chainEdits) if (e.len >= 0x20) patches.push([e.at + 36, new Uint8Array(4)]); // encryptSessionPersistIdRef -> none
    patches.sort((a, b) => a[0] - b[0]);
    for (const [at, bytes] of patches) await pdIo.write(at, bytes);
    await cuIo.write(12, Uint8Array.of(PLAIN_TOKEN & 255, (PLAIN_TOKEN >>> 8) & 255, (PLAIN_TOKEN >>> 16) & 255, PLAIN_TOKEN >>> 24));
    const picE = await cfb.lookup(cfb.root, 'Pictures');
    if (picE?.type === 2 && picE.size) {
      const picIo = streamIO(file, cfb, picE, sink), key0 = await unlock.keyFor(0);
      const seg = async (at, len) => { if (len <= 0) return; const r = new RC4(key0); let keep = null; for (let p = at; p < at + len; p += STEP) { signal?.throwIfAborted(); const b = await picIo.read(p, Math.min(STEP, at + len - p)); r.apply(b); await picIo.write(p, b); if (len <= 64) keep = b; } return keep; };
      await decryptPictures(picE.size, seg, (at, len) => picIo.read(at, len));
    }
    return await sink.finish('application/octet-stream');
  } catch (e) { await sink.abort(); throw e; }
}
export async function decryptPpt(file, ctx, unlock, { signal, temp, onProgress, spillMin } = {}) {
  const sink = await spillSink(temp, file.size, spillMin); if (sink) return decryptPptSpill(file, ctx, unlock, sink, { signal, onProgress });
  if (file.size > LIMIT) throw new PwError('too-big');
  const { cfb } = ctx, cuE = await cfb.lookup(cfb.root, 'Current User'), pdE = await cfb.lookup(cfb.root, 'PowerPoint Document');
  const cu = await readStream(cfb, cuE), pd = await readStream(cfb, pdE), edits = [[cuE, cu], [pdE, pd]];
  const { edits: chainEdits, objects } = await chain(async (o, n) => pd.subarray(o, o + n), pd.length, u32(cu, 16));
  const done = [...objects].sort((a, b) => a[0] - b[0]); let prevEnd = 0;
  for (const [off, id] of done) {
    signal?.throwIfAborted();
    if (off < prevEnd || off + 8 > pd.length) throw bad();
    if (u16(pd, off + 2) === REC_CRYPT && (pd[off] & 15) === 15) { pd[off] &= 0xf0; prevEnd = off + 8 + u32(pd, off + 4); continue; } // the session container: keep the bytes, turn it into an opaque atom
    if (u16(pd, off + 2) === REC_USER_EDIT || u16(pd, off + 2) === REC_PERSIST_DIR) { prevEnd = off + 8 + u32(pd, off + 4); continue; }
    const rc = new RC4(await unlock.keyFor(id)); rc.apply(pd.subarray(off, off + 8));
    const len = u32(pd, off + 4), end = off + 8 + len; if (end > pd.length) throw bad();
    rc.apply(pd.subarray(off + 8, end)); prevEnd = end;
  }
  for (const e of chainEdits) if (e.len >= 0x20) pd.fill(0, e.at + 36, e.at + 40); // encryptSessionPersistIdRef -> none
  cu[12] = PLAIN_TOKEN & 255; cu[13] = (PLAIN_TOKEN >>> 8) & 255; cu[14] = (PLAIN_TOKEN >>> 16) & 255; cu[15] = PLAIN_TOKEN >>> 24;
  const picE = await cfb.lookup(cfb.root, 'Pictures');
  if (picE?.type === 2 && picE.size) { const pic = await readStream(cfb, picE); const k0 = await unlock.keyFor(0); await decryptPictures(pic.length, async (at, n) => { const v = pic.subarray(at, at + n); if (n > 0) new RC4(k0).apply(v); return v; }, async (at, n) => pic.subarray(at, at + n)); edits.push([picE, pic]); }
  return applyEdits(file, cfb, edits);
}
