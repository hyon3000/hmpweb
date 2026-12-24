// MIT License. Copyright (c) HMP Web contributors.
// Password-protected legacy Office files in the OLE (CFB) container: Excel 97-2003 (.xls, BIFF8 "FilePass": RC4 and RC4 CryptoAPI) and
// Word 97-2003 (.doc, RC4 and RC4 CryptoAPI). The streams are decrypted in memory and written back in place (same sizes), and the
// "encrypted" marks are cleared, so the normal viewers read the result as an ordinary file. PowerPoint 97-2003 lives in ppt.mjs (it reuses the key
// derivation here). The old XOR obfuscation is not supported (it is reported as such). The password is only used to derive keys.
import { openCfb } from '../office-region/cfb-range.mjs?v=2bd701e9';
import { utf16le, concat, eq, md5, hash, RC4 } from './crypto.mjs?v=ea39d5cf';
import { PwError } from './ooxml.mjs?v=327ebc30';
import { spillSink, copyInto, streamIO, STEP } from './spill.mjs?v=6889043f';
const le32 = n => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
const u16 = (b, p) => b[p] | (b[p + 1] << 8), u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const LIMIT = 1 << 30;
export async function readStream(cfb, e) { const parts = []; for await (const c of cfb.bytes(e)) parts.push(c); return concat(...parts); }
async function head(cfb, e, n) { const out = []; let got = 0; for await (const c of cfb.bytes(e)) { out.push(c); got += c.length; if (got >= n) break; } return concat(...out).subarray(0, n); }
function parseVerifierStd(b, o) { return { salt: b.slice(o, o + 16), ev: b.slice(o + 16, o + 32), evh: b.slice(o + 32, o + 48) }; }
// CryptoAPI header starting at the vMajor field (o): -> {bits, salt, ev, evh}
function parseVerifierCapi(b, o) {
  const hlen = u32(b, o + 8), h = o + 12, bits = u32(b, h + 16), alg = u32(b, h + 8), at = h + hlen;
  if (at + 4 + 16 + 16 + 4 + 20 > b.length) throw new PwError('corrupt');
  if (alg !== 0x6801 && alg !== 0) throw new PwError('unsupported');
  return { bits: bits || 40, salt: b.slice(at + 4, at + 20), ev: b.slice(at + 20, at + 36), evh: b.slice(at + 40, at + 60) };
}
export function parseEnc(b, o) { // b[o..] = EncryptionVersionInfo (vMajor, vMinor) ...
  const major = u16(b, o), minor = u16(b, o + 2);
  if (major === 1 && minor === 1) return { kind: 'rc4', ...parseVerifierStd(b, o + 4) };
  if ((major === 2 || major === 3 || major === 4) && minor === 2) return { kind: 'capi', ...parseVerifierCapi(b, o) };
  throw new PwError('unsupported');
}
export async function inspectLegacy(file, signal) {
  if (file.size < 1536) return null;
  const h = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!(h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0)) return null;
  let cfb; try { cfb = await openCfb(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  const wb = (await cfb.lookup(cfb.root, 'Workbook')) || (await cfb.lookup(cfb.root, 'Book'));
  if (wb?.type === 2) {
    const b = await head(cfb, wb, 4096); if (b.length < 8 || u16(b, 0) !== 0x0809) return null;
    const p = 4 + u16(b, 2); if (p + 4 > b.length || u16(b, p) !== 0x002f) return null;
    const len = u16(b, p + 2), type = u16(b, p + 4);
    if (type !== 1) throw new PwError('unsupported'); // XOR obfuscation
    return { app: 'xls', cfb, stream: wb, filePass: p, end: p + 4 + len, enc: parseEnc(b, p + 6) };
  }
  const wd = await cfb.lookup(cfb.root, 'WordDocument');
  if (wd?.type === 2) {
    const b = await head(cfb, wd, 68); if (b.length < 68 || u16(b, 0) !== 0xa5ec) return null;
    const flags = u16(b, 10); if (!(flags & 0x100)) return null;
    if (flags & 0x8000) throw new PwError('unsupported');
    const tbl = await cfb.lookup(cfb.root, flags & 0x200 ? '1Table' : '0Table'); if (!tbl) throw new PwError('corrupt');
    const t = await head(cfb, tbl, 512); const lKey = u32(b, 14);
    return { app: 'doc', cfb, stream: wd, table: tbl, flags, lKey, enc: parseEnc(t, 0) };
  }
  return null;
}
// Block key generators -> (block) => Uint8Array
async function keyer(enc, pw) {
  if (enc.kind === 'rc4') {
    const h0 = md5(utf16le(pw)), unit = concat(h0.subarray(0, 5), enc.salt), h1 = md5(concat(...Array(16).fill(unit)));
    return async blk => md5(concat(h1.subarray(0, 5), le32(blk)));
  }
  const h0 = await hash('sha1', concat(enc.salt, utf16le(pw))), n = enc.bits / 8;
  return async blk => { const k = (await hash('sha1', concat(h0, le32(blk)))).subarray(0, n); if (enc.bits === 40) { const o = new Uint8Array(16); o.set(k); return o; } return k.slice(); };
}
export async function unlockLegacy(ctx, pw) {
  const { enc } = ctx, k = await keyer(enc, pw), rc = new RC4(await k(0));
  const ev = rc.apply(enc.ev.slice()), evh = rc.apply(enc.evh.slice());
  const want = enc.kind === 'rc4' ? md5(ev) : (await hash('sha1', ev));
  return eq(want.subarray(0, enc.kind === 'rc4' ? 16 : 20), evh.subarray(0, enc.kind === 'rc4' ? 16 : 20)) ? { keyFor: k } : null;
}
// Running keystream over a stream, re-keyed every `bs` bytes; consume(data|null,n) advances (null = skip over bytes that are stored plain).
export class BlockStream {
  constructor(keyFor, bs) { this.keyFor = keyFor; this.bs = bs; this.pos = 0; this.rc = null; this.blk = -1; this.keys = new Map(); }
  async seek(pos) { this.pos = pos; await this.ensure(); }
  async ensure() { const b = Math.floor(this.pos / this.bs); if (b !== this.blk) { this.blk = b; this.rc = new RC4(await this.keyFor(b)); const skip = this.pos % this.bs; if (skip) this.rc.apply(new Uint8Array(skip)); } }
  async consume(buf, off, n, plain) {
    while (n > 0) {
      await this.ensure();
      const take = Math.min(n, this.bs - (this.pos % this.bs));
      if (plain) this.rc.apply(new Uint8Array(take)); else this.rc.apply(buf.subarray(off, off + take));
      off += take; n -= take; this.pos += take;
    }
  }
}
// Replaces the bytes of a CFB stream (same length) inside a copy of the file; the rest is copied by reference (Blob slices).
async function patched(file, cfb, entry, bytes, extra = []) {
  const parts = []; let at = 0, pos = 0;
  for await (const [off, len] of cfb.extents(entry)) { if (off > at) parts.push(file.slice(at, off)); parts.push(bytes.subarray(pos, pos + len)); pos += len; at = off + len; }
  return { parts, at };
}
// Big file: the original is copied into a disk temp file and the decrypted stream bytes are patched in place, 1 MiB at a time (same
// keystream, same rules as the in-memory path below), so memory stays small at any size. -> File
async function decryptLegacySpill(file, ctx, unlock, sink, { signal, onProgress }) {
  const { cfb } = ctx;
  try {
    await copyInto(sink, file, signal, p => onProgress?.(p * 0.2));
    let done = 0; const tick = n => { done += n; onProgress?.(0.2 + 0.8 * Math.min(1, done / file.size)); };
    // a stream whose every piece is run through fix(buf, pos) after the keystream
    const whole = async (entry, bs, fix) => {
      const io = streamIO(file, cfb, entry, sink);
      for (let pos = 0; pos < entry.size; pos += STEP) {
        signal?.throwIfAborted();
        const buf = await io.read(pos, STEP); await bs.consume(buf, 0, buf.length, false); fix?.(buf, pos);
        await io.write(pos, buf); tick(buf.length);
      }
    };
    if (ctx.app === 'xls') {
      const io = streamIO(file, cfb, ctx.stream, sink), size = ctx.stream.size, bs = new BlockStream(unlock.keyFor, 1024);
      await io.write(ctx.filePass, Uint8Array.of(0xff, 0x00)); // FilePass -> an unknown record every reader skips
      await bs.seek(ctx.end);
      let buf = new Uint8Array(0), at = ctx.end; // buf = undecoded stream bytes from position `at`
      for (;;) {
        signal?.throwIfAborted();
        const more = at + buf.length < size;
        if (more && buf.length < 70000) buf = concat(buf, await io.read(at + buf.length, Math.min(STEP, size - at - buf.length)));
        let q = 0;
        while (q + 4 <= buf.length) {
          const id = u16(buf, q), len = u16(buf, q + 2); if (q + 4 + len > buf.length) break;
          await bs.consume(null, 0, 4, true);
          const plainBytes = id === 0x0809 || id === 0x00e1 ? len : id === 0x0085 ? Math.min(4, len) : 0;
          if (plainBytes) await bs.consume(null, 0, plainBytes, true);
          await bs.consume(buf, q + 4 + plainBytes, len - plainBytes, false);
          q += 4 + len;
        }
        if (q) { await io.write(at, buf.subarray(0, q)); buf = buf.slice(q); at += q; tick(q); }
        else if (at + buf.length >= size) break;
      }
    } else {
      const wdIo = streamIO(file, cfb, ctx.stream, sink), hdr = await wdIo.read(0, 68); // the 68-byte FIB base stays plain, its flags change
      hdr[10] = (ctx.flags & ~0x100) & 255; hdr[11] = ((ctx.flags & ~0x100) >> 8) & 255; hdr.fill(0, 14, 18);
      await whole(ctx.stream, new BlockStream(unlock.keyFor, 512), (buf, pos) => { if (pos < 68) buf.set(hdr.subarray(pos, Math.min(68, pos + buf.length)), 0); });
      await whole(ctx.table, new BlockStream(unlock.keyFor, 512), (buf, pos) => { if (pos < ctx.lKey) buf.fill(0, 0, Math.min(buf.length, ctx.lKey - pos)); }); // the encryption header is not part of the table
      const data = await cfb.lookup(cfb.root, 'Data'); if (data?.type === 2) await whole(data, new BlockStream(unlock.keyFor, 512));
    }
    return await sink.finish('application/octet-stream');
  } catch (e) { await sink.abort(); throw e; }
}
export async function decryptLegacy(file, ctx, unlock, { signal, temp, onProgress, spillMin } = {}) {
  const sink = await spillSink(temp, file.size, spillMin); if (sink) return decryptLegacySpill(file, ctx, unlock, sink, { signal, onProgress });
  if (file.size > LIMIT) throw new PwError('too-big');
  const { cfb } = ctx, edits = [];
  if (ctx.app === 'xls') {
    const b = await readStream(cfb, ctx.stream), bs = new BlockStream(unlock.keyFor, 1024); await bs.seek(ctx.end);
    let p = ctx.end;
    while (p + 4 <= b.length) {
      signal?.throwIfAborted();
      const id = u16(b, p), len = u16(b, p + 2); if (p + 4 + len > b.length) break;
      await bs.consume(null, 0, 4, true);
      const plainBytes = id === 0x0809 || id === 0x00e1 ? len : id === 0x0085 ? Math.min(4, len) : 0; // BOF, InterfaceHdr stay plain; BoundSheet8 keeps its 4-byte position plain
      if (plainBytes) await bs.consume(null, 0, plainBytes, true);
      await bs.consume(b, p + 4 + plainBytes, len - plainBytes, false);
      p += 4 + len;
    }
    b[ctx.filePass] = 0xff; b[ctx.filePass + 1] = 0x00; // FilePass -> an unknown record every reader skips
    edits.push([ctx.stream, b]);
  } else {
    const wd = await readStream(cfb, ctx.stream), orig = wd.slice(0, 68), bs = new BlockStream(unlock.keyFor, 512);
    await bs.consume(wd, 0, wd.length, false); wd.set(orig); // keystream runs from byte 0, the 68-byte FIB base stays plain
    wd[10] = (ctx.flags & ~0x100) & 255; wd[11] = ((ctx.flags & ~0x100) >> 8) & 255; wd.fill(0, 14, 18);
    const tb = await readStream(cfb, ctx.table), bt = new BlockStream(unlock.keyFor, 512);
    await bt.consume(tb, 0, tb.length, false); tb.fill(0, 0, Math.min(ctx.lKey, tb.length)); // the encryption header is not part of the table
    edits.push([ctx.stream, wd], [ctx.table, tb]);
    const data = await cfb.lookup(cfb.root, 'Data'); if (data?.type === 2) { const d = await readStream(cfb, data), bd = new BlockStream(unlock.keyFor, 512); await bd.consume(d, 0, d.length, false); edits.push([data, d]); }
  }
  return applyEdits(file, cfb, edits);
}
export async function applyEdits(file, cfb, edits) {
  // collect every extent of every edited stream, sorted by file offset
  const runs = [];
  for (const [entry, bytes] of edits) { let pos = 0; for await (const [off, len] of cfb.extents(entry)) { runs.push([off, len, bytes, pos]); pos += len; } }
  runs.sort((a, b) => a[0] - b[0]);
  const parts = []; let at = 0;
  for (const [off, len, bytes, pos] of runs) { if (off > at) parts.push(file.slice(at, off)); parts.push(bytes.subarray(pos, pos + len)); at = off + len; }
  parts.push(file.slice(at)); return new Blob(parts, { type: 'application/octet-stream' });
}
