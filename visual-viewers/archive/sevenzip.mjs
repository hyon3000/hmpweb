// MIT License. Copyright (c) HMP Web contributors.
// 7-Zip (.7z) reader written from the public 7z format description: signature header, (encoded / encrypted) header, folders of coders.
// Coders: Copy, LZMA, LZMA2, Deflate, BCJ x86, Delta and 7zAES (AES-256-CBC, SHA-256 key derivation). Not supported (reported politely):
// BZip2/PPMd/BCJ2/other branch filters. A folder up to MAX_UNPACKED is decoded into memory at once; a bigger one is decoded as a stream
// (streamFolder: dictionary-sized window, chunks handed to the caller) when the caller can put the members on disk. The page loads only the headers.
import { ArchiveError, MAX_UNPACKED, readBytes, u32, u64, utf16 } from './common.mjs?v=12678b62';
import { Sha256 } from './sha.mjs?v=fc918bde';
import { lzmaDecode, lzma2Decode, lzmaStream, lzma2Stream } from './lzma.mjs?v=03da028f';
import { aesCbcDecrypt, utf16le } from '../password/crypto.mjs?v=ea39d5cf';
import { crc32 } from '../office-region/zip-build.mjs?v=36bc7e2a';
import { CHUNK, fileChunks, limitTo, aesStage } from './stream-io.mjs';
import { inflateRaw } from '../office-region/flate.mjs?v=7806cbf2';
const SIG = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const ID_COPY = '00', ID_LZMA2 = '21', ID_LZMA = '030101', ID_AES = '06f10701', ID_BCJ = '03030103', ID_BCJ2 = '0303011b', ID_DELTA = '03', ID_DEFLATE = '040108', ID_PPMD = '030401', ID_BZIP2 = '040202';
class Rd {
  constructor(b) { this.b = b; this.p = 0; }
  byte() { if (this.p >= this.b.length) throw new ArchiveError('corrupt'); return this.b[this.p++]; }
  num() { const f = this.byte(); let m = 0x80, v = 0; for (let i = 0; i < 8; i++) { if (!(f & m)) return v + (f & (m - 1)) * 2 ** (8 * i); v += this.byte() * 2 ** (8 * i); m >>= 1; } return v; }
  u32() { if (this.p + 4 > this.b.length) throw new ArchiveError('corrupt'); const v = u32(this.b, this.p); this.p += 4; return v; }
  take(n) { if (n < 0 || this.p + n > this.b.length) throw new ArchiveError('corrupt'); const r = this.b.subarray(this.p, this.p + n); this.p += n; return r; }
  bits(n) { const r = new Uint8Array(n); let m = 0, c = 0; for (let i = 0; i < n; i++) { if (!m) { c = this.byte(); m = 0x80; } r[i] = c & m ? 1 : 0; m >>= 1; } return r; }
  defined(n) { return this.byte() ? new Uint8Array(n).fill(1) : this.bits(n); }
  digests(n) { const d = this.defined(n), o = new Array(n).fill(null); for (let i = 0; i < n; i++) if (d[i]) o[i] = this.u32(); return o; }
}
function readStreams(r) { // PackInfo, UnpackInfo (folders), SubStreamsInfo
  const s = { packPos: 0, packSizes: [], folders: [], subs: null };
  for (let id = r.num(); id !== 0; id = r.num()) {
    if (id === 6) {
      s.packPos = r.num(); const n = r.num();
      for (let k = r.num(); k !== 0; k = r.num()) { if (k === 9) for (let i = 0; i < n; i++) s.packSizes.push(r.num()); else if (k === 10) r.digests(n); else throw new ArchiveError('corrupt'); }
    } else if (id === 7) {
      if (r.num() !== 0xb) throw new ArchiveError('corrupt'); const nf = r.num(); if (r.byte() !== 0) throw new ArchiveError('unsupported');
      let packIdx = 0;
      for (let f = 0; f < nf; f++) {
        const nc = r.num(), coders = []; let totIn = 0, totOut = 0; if (nc < 1 || nc > 32) throw new ArchiveError('corrupt');
        for (let c = 0; c < nc; c++) {
          const fl = r.byte(), idb = r.take(fl & 15); let nin = 1, nout = 1;
          if (fl & 0x10) { nin = r.num(); nout = r.num(); } if (fl & 0x80) throw new ArchiveError('unsupported');
          const props = fl & 0x20 ? r.take(r.num()) : new Uint8Array(0);
          coders.push({ id: hex(idb), nin, nout, props, inBase: totIn, outBase: totOut }); totIn += nin; totOut += nout;
        }
        const nb = totOut - 1, binds = []; for (let i = 0; i < nb; i++) binds.push({ i: r.num(), o: r.num() });
        const np = totIn - nb, packed = [];
        if (np === 1) { for (let i = 0; i < totIn; i++) if (!binds.some(b => b.i === i)) { packed.push(i); break; } } else for (let i = 0; i < np; i++) packed.push(r.num());
        s.folders.push({ coders, binds, packed, totOut, firstPack: packIdx, sizes: [], crc: null }); packIdx += np;
      }
      if (r.num() !== 0xc) throw new ArchiveError('corrupt');
      for (const f of s.folders) for (let i = 0; i < f.totOut; i++) f.sizes.push(r.num());
      for (let k = r.num(); k !== 0; k = r.num()) { if (k === 10) { const d = r.digests(nf); s.folders.forEach((f, i) => { f.crc = d[i]; }); } else throw new ArchiveError('corrupt'); }
      for (const f of s.folders) { const b = new Set(f.binds.map(x => x.o)); f.mainOut = [...Array(f.totOut).keys()].find(i => !b.has(i)); f.unpack = f.sizes[f.mainOut]; }
    } else if (id === 8) {
      const counts = s.folders.map(() => 1); let sizes = null, digs = null;
      for (let k = r.num(); k !== 0; k = r.num()) {
        if (k === 0xd) { for (let i = 0; i < counts.length; i++) counts[i] = r.num(); }
        else if (k === 9) { sizes = []; s.folders.forEach((f, i) => { let sum = 0; for (let j = 0; j < counts[i] - 1; j++) { const v = r.num(); sizes.push(v); sum += v; } if (counts[i]) sizes.push(f.unpack - sum); }); }
        else if (k === 10) { let need = 0; s.folders.forEach((f, i) => { if (!(counts[i] === 1 && f.crc != null)) need += counts[i]; }); digs = r.digests(need); }
        else throw new ArchiveError('corrupt');
      }
      if (!sizes) { sizes = []; s.folders.forEach((f, i) => { if (counts[i]) sizes.push(f.unpack); }); }
      const crcs = []; let di = 0; s.folders.forEach((f, i) => { if (counts[i] === 1 && f.crc != null) crcs.push(f.crc); else for (let j = 0; j < counts[i]; j++) crcs.push(digs ? digs[di++] : null); });
      s.subs = { counts, sizes, crcs };
    } else throw new ArchiveError('corrupt');
  }
  if (!s.subs) { s.subs = { counts: s.folders.map(() => 1), sizes: s.folders.map(f => f.unpack), crcs: s.folders.map(f => f.crc) }; }
  return s;
}
function readFiles(r) {
  const n = r.num(), files = Array.from({ length: n }, () => ({ name: '', empty: false, emptyFile: false, attr: null })); let emptyIdx = [];
  for (let id = r.num(); id !== 0; id = r.num()) {
    const size = r.num(), end = r.p + size; if (end > r.b.length) throw new ArchiveError('corrupt');
    if (id === 0x0e) { const v = r.bits(n); v.forEach((x, i) => { files[i].empty = !!x; }); emptyIdx = files.map((f, i) => f.empty ? i : -1).filter(i => i >= 0); }
    else if (id === 0x0f) { const v = r.bits(emptyIdx.length); v.forEach((x, i) => { files[emptyIdx[i]].emptyFile = !!x; }); }
    else if (id === 0x11) { if (r.byte() !== 0) throw new ArchiveError('unsupported'); for (const f of files) { let q = r.p; while (q + 1 < end && (r.b[q] | r.b[q + 1])) q += 2; f.name = utf16(r.b, r.p, q); r.p = q + 2; } }
    else if (id === 0x15) { const d = r.defined(n); if (r.byte() !== 0) throw new ArchiveError('unsupported'); files.forEach((f, i) => { if (d[i]) f.attr = r.u32(); }); }
    r.p = end;
  }
  return files;
}
async function sevenKey(pw, salt, power) { // 7zAES key: SHA-256 over (salt + UTF-16LE password + 64-bit counter) repeated 2^power times
  const p = utf16le(pw), key = new Uint8Array(32);
  if (power === 0x3f) { key.set(new Uint8Array([...salt, ...p]).subarray(0, 32)); return key; }
  if (power > 24) throw new ArchiveError('unsupported');
  const h = new Sha256(), rec = new Uint8Array(salt.length + p.length + 8); rec.set(salt); rec.set(p, salt.length); const cnt = salt.length + p.length, dv = new DataView(rec.buffer);
  const total = 2 ** power; for (let i = 0; i < total; i++) { dv.setUint32(cnt, i >>> 0, true); dv.setUint32(cnt + 4, Math.floor(i / 4294967296), true); h.update(rec); }
  return h.digest();
}
function aesProps(pr) { // -> {power, salt, iv}
  const b0 = pr[0]; if (b0 === undefined) throw new ArchiveError('corrupt'); const power = b0 & 0x3f;
  const ss = ((b0 >> 7) & 1) + ((pr[1] || 0) >> 4), is = ((b0 >> 6) & 1) + ((pr[1] || 0) & 15);
  const salt = pr.subarray(2, 2 + ss), iv = new Uint8Array(16); iv.set(pr.subarray(2 + ss, 2 + ss + is)); return { power, salt, iv };
}
// x86 branch converter. run(d, final) converts d in place and returns how many bytes are finished; with final=false the last few bytes
// (not yet examined) must be given again in front of the next data.
class Bcj {
  constructor() { this.base = 0; this.prevMask = 0; this.prevPos = -1; }
  run(d, final) {
    const allowed = [1, 1, 1, 0, 1, 0, 0, 0], bitNum = [0, 1, 2, 2, 3, 3, 3, 3], ms = b => b === 0 || b === 255, size = d.length, base = this.base;
    if (size < 5) return final ? size : 0;
    let pos = 0, prevMask = this.prevMask, prevPos = this.prevPos - base;
    for (;;) {
      let p = pos; const limit = size - 4; while (p < limit && (d[p] & 0xfe) !== 0xe8) p++; pos = p; if (p >= limit) break;
      let gap = pos - prevPos;
      if (gap > 3) prevMask = 0; else { prevMask = (prevMask << (gap - 1)) & 7; if (prevMask) { const b = d[p + 4 - bitNum[prevMask]]; if (!allowed[prevMask] || ms(b)) { prevPos = pos; prevMask = ((prevMask << 1) & 7) | 1; pos++; continue; } } }
      prevPos = pos;
      if (ms(d[p + 4])) {
        let src = ((d[p + 4] << 24) | (d[p + 3] << 16) | (d[p + 2] << 8) | d[p + 1]) >>> 0, dest;
        for (;;) { dest = (src - (base + pos + 5)) >>> 0; if (!prevMask) break; const idx = bitNum[prevMask] * 8, b = (dest >>> (24 - idx)) & 255; if (!ms(b)) break; src = (dest ^ (2 ** (32 - idx) - 1)) >>> 0; }
        d[p + 4] = ((dest >>> 24) & 1) ? 255 : 0; d[p + 3] = dest >>> 16; d[p + 2] = dest >>> 8; d[p + 1] = dest; pos += 5;
      } else { prevMask = ((prevMask << 1) & 7) | 1; pos++; }
    }
    const done = final ? size : Math.min(pos, size);
    this.prevMask = prevMask; this.prevPos = prevPos + base; this.base = base + done; return done;
  }
}
// Delta filter: each byte is added to the byte `dist` places before it in the output (the ring keeps those bytes between chunks).
class Delta {
  constructor(dist) { this.dist = dist; this.ring = new Uint8Array(dist); this.k = 0; }
  run(o) { const ring = this.ring, dist = this.dist; let k = this.k; for (let i = 0; i < o.length; i++) { const v = (o[i] + ring[k]) & 255; ring[k] = v; o[i] = v; if (++k === dist) k = 0; } this.k = k; return o; }
}
const UNSUP = new Set([ID_BCJ2, ID_PPMD, ID_BZIP2]);
// Decode one folder from its packed streams -> Uint8Array(main output).
async function decodeFolder(f, packed, getKey) {
  if (f.coders.some(c => c.nin !== 1 || c.nout !== 1)) throw new ArchiveError('unsupported');
  if (f.unpack > MAX_UNPACKED) throw new ArchiveError('too-big');
  let data = packed[0], inIdx = f.packed[0]; const order = [];
  for (let guard = 0; guard < 32; guard++) {
    const ci = f.coders.findIndex(c => c.inBase === inIdx); if (ci < 0) throw new ArchiveError('corrupt'); order.push(ci);
    const nb = f.binds.find(b => b.o === f.coders[ci].outBase); if (!nb) break; inIdx = nb.i;
  }
  for (const ci of order) {
    const c = f.coders[ci], size = f.sizes[c.outBase];
    if (size > MAX_UNPACKED) throw new ArchiveError('too-big');
    try {
      if (c.id === ID_COPY) data = data.subarray(0, size);
      else if (c.id === ID_LZMA) data = lzmaDecode(data, c.props, size);
      else if (c.id === ID_LZMA2) data = lzma2Decode(data, size);
      else if (c.id === ID_DEFLATE) data = await inflateRaw(data, size);
      else if (c.id === ID_BCJ) { data = data.slice(0, size); new Bcj().run(data, true); }
      else if (c.id === ID_DELTA) data = new Delta((c.props[0] || 0) + 1).run(data.slice(0, size));
      else if (c.id === ID_AES) { const a = aesProps(c.props), key = getKey(a); if (data.length % 16) data = data.subarray(0, data.length - data.length % 16); data = aesCbcDecrypt(key, a.iv, data, data).subarray(0, size); } // in place: the packed bytes are our own copy
      else throw new ArchiveError('unsupported');
    } catch (e) { if (e instanceof ArchiveError) throw e; throw new ArchiveError(f.coders.some(x => x.id === ID_AES) ? 'wrong-password' : 'corrupt'); } // a decoder failing on decrypted garbage means a wrong password
  }
  if (data.length < f.unpack) throw new ArchiveError('corrupt');
  return data;
}
// ---- streaming: one folder as a sequence of chunks (memory = dictionary + a few MiB, whatever the unpacked size) ----
async function* bcjStage(it) { const f = new Bcj(); let carry = new Uint8Array(0); for await (const c of it) { const b = new Uint8Array(carry.length + c.length); b.set(carry); b.set(c, carry.length); const n = f.run(b, false); carry = b.slice(n); if (n) yield b.subarray(0, n); } if (carry.length) { f.run(carry, true); yield carry; } }
async function* deltaStage(it, dist) { const f = new Delta(dist); for await (const c of it) yield f.run(c.slice()); } // c may be a view of the LZMA window: never edit it
// the stages of folder f from the packed bytes to the unpacked ones
function folderStages(f, getKey, packedIt) {
  if (f.coders.some(c => c.nin !== 1 || c.nout !== 1)) throw new ArchiveError('unsupported');
  let inIdx = f.packed[0], it = packedIt; const order = [];
  for (let guard = 0; guard < 32; guard++) { const ci = f.coders.findIndex(c => c.inBase === inIdx); if (ci < 0) throw new ArchiveError('corrupt'); order.push(ci); const nb = f.binds.find(b => b.o === f.coders[ci].outBase); if (!nb) break; inIdx = nb.i; }
  for (const ci of order) {
    const c = f.coders[ci], size = f.sizes[c.outBase];
    if (c.id === ID_COPY) it = limitTo(it, size);
    else if (c.id === ID_LZMA) it = lzmaStream(it, c.props, size);
    else if (c.id === ID_LZMA2) it = lzma2Stream(it, c.props[0] ?? 0xff, size);
    else if (c.id === ID_BCJ) it = limitTo(bcjStage(it), size);
    else if (c.id === ID_DELTA) it = limitTo(deltaStage(it, (c.props[0] || 0) + 1), size);
    else if (c.id === ID_AES) { const a = aesProps(c.props); it = aesStage(it, getKey(a), a.iv, size); }
    else throw new ArchiveError('unsupported'); // Deflate needs the whole stream: not in the streaming path
  }
  return it;
}
export const isSevenZip = async file => { const h = await readBytes(file, 0, 6); return SIG.every((v, i) => h[i] === v); };
// Returns {entries:[{name,size,dir,folder,offset,crc}], encrypted, readFolder(index)}. Throws ArchiveError.
export async function openSevenZip(file, { password = null, signal, allowBig = false } = {}) {
  const head = await readBytes(file, 0, 32, signal); if (head.length < 32 || !SIG.every((v, i) => head[i] === v)) throw new ArchiveError('corrupt');
  if (crc32(head.subarray(12, 32)) !== u32(head, 8)) throw new ArchiveError('corrupt');
  const off = u64(head, 12), size = u64(head, 20), hcrc = u32(head, 28);
  if (size === 0) return { entries: [], encrypted: false, readFolder: async () => new Uint8Array(0) };
  if (size > 256 * 1024 * 1024 || 32 + off + size > file.size) throw new ArchiveError('corrupt');
  let hdr = await readBytes(file, 32 + off, 32 + off + size, signal); if (crc32(hdr) !== hcrc) throw new ArchiveError('corrupt');
  const packBase = 32;
  const packRanges = (s, fi) => { const f = s.folders[fi]; let p = packBase + s.packPos; for (let i = 0; i < f.firstPack; i++) p += s.packSizes[i]; const out = []; for (let i = 0; i < f.packed.length; i++) { const sz = s.packSizes[f.firstPack + i]; if (sz === undefined || p + sz > file.size) throw new ArchiveError('corrupt'); out.push([p, p + sz]); p += sz; } return out; };
  const readPacked = async (s, fi) => { const out = []; for (const [a, b] of packRanges(s, fi)) out.push(await readBytes(file, a, b, signal)); return out; };
  // 7zAES keys take a few hundred thousand hashes: derive them once per (salt, cost) before the synchronous decoder needs them
  const keyCache = new Map();
  const derive = async s => { for (const f of s.folders) for (const c of f.coders) if (c.id === ID_AES) { const a = aesProps(c.props), k = hex(a.salt) + ':' + a.power; if (password == null) throw new ArchiveError('password-needed'); if (!keyCache.get(k)) { await new Promise(r => setTimeout(r, 0)); keyCache.set(k, await sevenKey(password, a.salt, a.power)); } } };
  let wasEnc = false;
  for (let guard = 0; guard < 4; guard++) {
    const r = new Rd(hdr), id = r.num();
    if (id === 0x01) { var main = r; break; }
    if (id !== 0x17) throw new ArchiveError(guard && wasEnc ? 'wrong-password' : 'corrupt');
    const s = readStreams(r); if (!s.folders.length) throw new ArchiveError('corrupt');
    await derive(s);
    let dec; const f = s.folders[0];
    try { dec = await decodeFolder(f, await readPacked(s, 0), a => keyCache.get(hex(a.salt) + ':' + a.power)); } catch (e) { if (e?.code === 'corrupt' && f.coders.some(c => c.id === ID_AES)) throw new ArchiveError('wrong-password'); throw e; }
    if (f.crc != null && crc32(dec.subarray(0, f.unpack)) !== f.crc) throw new ArchiveError(f.coders.some(c => c.id === ID_AES) ? 'wrong-password' : 'corrupt');
    hdr = dec.subarray(0, f.unpack); wasEnc = f.coders.some(c => c.id === ID_AES);
  }
  if (!main) throw new ArchiveError('corrupt');
  let streams = { packPos: 0, packSizes: [], folders: [], subs: { counts: [], sizes: [], crcs: [] } }, files = [];
  try { for (let id = main.num(); id !== 0; id = main.num()) {
    if (id === 2) { for (let k = main.num(); k !== 0; k = main.num()) main.take(main.num()); }
    else if (id === 3) readStreams(main);
    else if (id === 4) streams = readStreams(main);
    else if (id === 5) files = readFiles(main);
    else throw new ArchiveError('corrupt');
  } } catch (e) { if (wasEnc && e?.code === 'corrupt') throw new ArchiveError('wrong-password'); throw e; }
  const encrypted = streams.folders.some(f => f.coders.some(c => c.id === ID_AES));
  if (streams.folders.some(f => f.coders.some(c => UNSUP.has(c.id) || !(c.id === ID_COPY || c.id === ID_LZMA || c.id === ID_LZMA2 || c.id === ID_AES || c.id === ID_BCJ || c.id === ID_DELTA || c.id === ID_DEFLATE)))) throw new ArchiveError('unsupported');
  // map files -> (folder, offset)
  const entries = []; let fi = 0, inFolder = 0, offset = 0, si = 0;
  for (const f of files) {
    if (f.empty) { entries.push({ name: f.name, size: 0, dir: !f.emptyFile, folder: -1, offset: 0, crc: null }); continue; }
    while (fi < streams.folders.length && inFolder >= streams.subs.counts[fi]) { fi++; inFolder = 0; offset = 0; }
    if (fi >= streams.folders.length) throw new ArchiveError('corrupt');
    const sz = streams.subs.sizes[si], crc = streams.subs.crcs[si]; si++;
    entries.push({ name: f.name, size: sz, dir: false, folder: fi, offset, crc }); offset += sz; inFolder++;
  }
  // a folder over MAX_UNPACKED is only decoded as a stream (streamFolder), which needs a place for the members: the caller's disk temp scope (option allowBig)
  let total = 0; for (const f of streams.folders) { if (f.unpack > MAX_UNPACKED && !allowBig) throw new ArchiveError('too-big'); total += f.unpack; }
  if (total > 8 * MAX_UNPACKED && !allowBig) throw new ArchiveError('too-big');
  const readFolder = async (i, sig) => {
    await derive(streams); const f = streams.folders[i];
    const out = await decodeFolder(f, await readPacked(streams, i), a => keyCache.get(hex(a.salt) + ':' + a.power));
    return out.subarray(0, f.unpack);
  };
  const key = async sig => { await derive(streams); return a => keyCache.get(hex(a.salt) + ':' + a.power); };
  // chunks of the unpacked folder i (valid until the next chunk is asked for); memory: dictionary + a few MiB. Throws 'window-too-big' for a dictionary over 1 GiB.
  const streamFolder = async function* (i, sig) { const gk = await key(sig), f = streams.folders[i], [r] = packRanges(streams, i); try { yield* folderStages(f, gk, fileChunks(file, r[0], r[1], sig)); } catch (e) { throw wrapErr(e, f); } };
  const wrapErr = (e, f) => e instanceof ArchiveError || e?.name === 'AbortError' ? e : Object.assign(new ArchiveError(f.coders.some(x => x.id === ID_AES) ? 'wrong-password' : 'corrupt'), { cause: e });
  const api = { entries, encrypted, readFolder, streamFolder, big: i => streams.folders[i].unpack > MAX_UNPACKED, folders: streams.folders.length, folderSize: i => streams.folders[i].unpack };
  if (encrypted) { // wrong-password check: decode the smallest encrypted folder and compare the file CRCs
    if (password == null) return api;
    let best = -1; streams.folders.forEach((f, i) => { if (f.coders.some(c => c.id === ID_AES) && (best < 0 || f.unpack < streams.folders[best].unpack)) best = i; });
    let buf;
    if (api.big(best)) { // too big to decode now: the first megabyte decides (garbage after a wrong password stops the decoder early); the full CRCs are checked when the files are unpacked
      const parts = []; let n = 0;
      try { for await (const c of streamFolder(best, signal)) { parts.push(c.slice()); n += c.length; if (n >= CHUNK) break; } } catch (e) { if (e?.code === 'corrupt') throw new ArchiveError('wrong-password'); throw e; }
      buf = new Uint8Array(n); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
      for (const e of entries) if (e.folder === best && e.crc != null && e.offset + e.size <= n && crc32(buf.subarray(e.offset, e.offset + e.size)) !== e.crc) throw new ArchiveError('wrong-password');
      return api;
    }
    try { buf = await readFolder(best, signal); } catch (e) { if (e?.code === 'corrupt') throw new ArchiveError('wrong-password'); throw e; }
    for (const e of entries) if (e.folder === best && e.crc != null && crc32(buf.subarray(e.offset, e.offset + e.size)) !== e.crc) throw new ArchiveError('wrong-password');
    if (streams.folders[best].crc != null && crc32(buf) !== streams.folders[best].crc) throw new ArchiveError('wrong-password');
  }
  return api;
}
