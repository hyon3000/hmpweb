// MIT License. Copyright (c) HMP Web contributors.
// RAR reader (RAR 5 and RAR 3/4 formats) from the public format descriptions: block headers, encrypted headers, and file data that is stored or
// compressed (rar5-lz.mjs, rar3-lz.mjs). Encryption: RAR 5 = AES-256-CBC with PBKDF2-HMAC-SHA256 (and its password-check value),
// RAR 3/4 = AES-128-CBC with a SHA-1 based key derivation. Only for archives whose owner types the password: nothing here guesses.
// Unpacked data is held in memory per file (a solid run as one buffer) up to MAX_UNPACKED; a bigger member or run is decoded as a stream
// (plan / members / stream below: rar-stream.mjs, sliding window) and the caller puts the members on disk (spill.mjs).
import { ArchiveError, MAX_UNPACKED, readBytes, u16, u32 } from './common.mjs?v=8eefb130';
import { Sha1 } from './sha.mjs?v=fc918bde';
import { Rar5State, unpack5, applyFilters5, core5 } from './rar5-lz.mjs?v=d3094481';
import { Rar3State, unpack3, applyFilters, core3 } from './rar3-lz.mjs?v=b42efeb4';
import { runStd } from './rar3-vm.mjs?v=db19630d';
import { runStream } from './rar-stream.mjs';
import { fileChunks, aesStage } from './stream-io.mjs';
import { pbkdf2, hmac, utf8, utf16le, aesCbcDecrypt, eq } from '../password/crypto.mjs?v=ea39d5cf';
import { crc32 } from '../office-region/zip-build.mjs?v=36bc7e2a';
import { sha256 } from './sha.mjs?v=fc918bde';
const limitedPacked = async function* (it, size) { let left = size; for await (const c of it) { if (left <= 0) return; yield c.length > left ? c.subarray(0, left) : c; left -= c.length; } }; // a stored member: the data, without AES padding
const L1 = s => String.fromCharCode(...s);
export async function rarVersion(file) { const h = await readBytes(file, 0, 8); if (L1(h.subarray(0, 6)) !== 'Rar!\x1a\x07') return 0; return h[6] === 0 ? 4 : h[6] === 1 && h[7] === 0 ? 5 : 0; }
const vint = (b, p) => { let v = 0, n = 0; for (;;) { const c = b[p + n++]; if (c === undefined || n > 10) throw new ArchiveError('corrupt'); v += (c & 0x7f) * 2 ** (7 * (n - 1)); if (!(c & 0x80)) return [v, n]; } };
class V { constructor(b, p = 0) { this.b = b; this.p = p; } v() { const [x, n] = vint(this.b, this.p); this.p += n; return x; } byte() { if (this.p >= this.b.length) throw new ArchiveError('corrupt'); return this.b[this.p++]; } take(n) { if (this.p + n > this.b.length) throw new ArchiveError('corrupt'); const r = this.b.subarray(this.p, this.p + n); this.p += n; return r; } u32() { const x = u32(this.b, this.p); this.p += 4; return x; } }
const hexs = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const pass = pw => { if (pw == null) throw new ArchiveError('password-needed'); return pw; };

// the compressed files of the solid run that file i belongs to, in decoding order: {g: first file, run: [indices]}
const runOf = (entries, i, isC) => {
  let g = i; while (entries[g].solid) { let p = g - 1; while (p >= 0 && !isC(p)) p--; if (p < 0) break; g = p; }
  const run = []; for (let x = g; x < entries.length; x++) { if (!isC(x)) continue; if (x !== g && !entries[x].solid) break; run.push(x); }
  return { g, run };
};
// ---- RAR 5 ----
async function key5(pw, salt, lg2) { // -> {key, hashKey, check}
  if (lg2 > 24) throw new ArchiveError('unsupported'); const p = utf8(pass(pw)), n = 2 ** lg2;
  const [key, hk, v2] = await Promise.all([pbkdf2('sha256', p, salt, n, 32), pbkdf2('sha256', p, salt, n + 16, 32), pbkdf2('sha256', p, salt, n + 32, 32)]);
  const check = new Uint8Array(8); for (let i = 0; i < 32; i++) check[i & 7] ^= v2[i];
  return { key, hashKey: hk, check };
}
const checkOk = (k, stored) => eq(k.check, stored.subarray(0, 8)) && eq(sha256(k.check).subarray(0, 4), stored.subarray(8, 12));
async function openRar5(file, password, signal) {
  let pos = 8; const entries = []; let hdrKey = null, encHdr = null; const keys = new Map();
  const keyFor = async (e) => { const id = hexs(e.salt) + e.lg2; if (!keys.has(id)) keys.set(id, await key5(password, e.salt, e.lg2)); return keys.get(id); };
  let sawEnc = false;
  while (pos < file.size && entries.length < 100000) {
    signal?.throwIfAborted();
    let hdr, next;
    if (hdrKey) {
      if (pos + 32 > file.size) throw new ArchiveError('corrupt');
      const iv = await readBytes(file, pos, pos + 16), first = aesCbcDecrypt(hdrKey.key, iv, await readBytes(file, pos + 16, pos + 32));
      let sz, n; try { [sz, n] = vint(first, 4); } catch { throw new ArchiveError('wrong-password'); }
      const total = 4 + n + sz, padded = Math.ceil(total / 16) * 16; if (sz > 1 << 24 || pos + 16 + padded > file.size) throw new ArchiveError('wrong-password');
      const full = aesCbcDecrypt(hdrKey.key, iv, await readBytes(file, pos + 16, pos + 16 + padded));
      if (crc32(full.subarray(4, total)) !== u32(full, 0)) throw new ArchiveError('wrong-password');
      hdr = full.subarray(4 + n, total); next = pos + 16 + padded;
    } else {
      const h = await readBytes(file, pos, Math.min(file.size, pos + 16)); if (h.length < 7) break;
      const [sz, n] = vint(h, 4), total = 4 + n + sz; if (sz > 1 << 24 || pos + total > file.size) throw new ArchiveError('corrupt');
      const full = await readBytes(file, pos, pos + total); // a bad header checksum in a plain archive is tolerated (as other readers do); the structure checks below still catch real damage
      hdr = full.subarray(4 + n); next = pos + total;
    }
    const r = new V(hdr), type = r.v(), fl = r.v(); let extra = 0, data = 0; if (fl & 1) extra = r.v(); if (fl & 2) data = r.v();
    if (type === 5) break;
    if (type === 4) {
      r.v(); const f = r.v(), lg2 = r.byte(), salt = r.take(16), chk = f & 1 ? r.take(12) : null; encHdr = { salt, lg2, chk };
      hdrKey = await key5(password, salt, lg2); if (chk && !checkOk(hdrKey, chk)) throw new ArchiveError('wrong-password');
      pos = next; continue;
    }
    if (type === 2) {
      if (fl & 0x18) throw new ArchiveError('unsupported'); // part of a multi-volume set
      const ff = r.v(), size = r.v(); r.v(); if (ff & 2) r.u32(); const crc = ff & 4 ? r.u32() : null, ci = r.v(); r.v(); const nl = r.v(), nm = r.take(nl);
      let enc = null;
      if (extra) { const ex = new V(hdr, hdr.length - extra); while (ex.p < hdr.length) { const sz = ex.v(), end = ex.p + sz, t = ex.v(); if (t === 1) { ex.v(); const ef = ex.v(), lg2 = ex.byte(), salt = ex.take(16), iv = ex.take(16), chk = ef & 1 ? ex.take(12) : null; enc = { salt, iv, lg2, chk, tweak: !!(ef & 2) }; } ex.p = end; } }
      if (ff & 8) throw new ArchiveError('unsupported');
      const method = (ci >> 7) & 7; if (enc) sawEnc = true;
      entries.push({ name: new TextDecoder().decode(nm), dir: !!(ff & 1), size, method, ci, ver: ci & 63, solid: !!(ci & 64), at: next, packed: data, crc, enc });
    }
    pos = next + data;
  }
  const encrypted = !!hdrKey || sawEnc;
  const done = { kind: 'rar5', encrypted, entries };
  const cache = { gStart: -1, buf: null, state: null, upTo: -1, ends: null };
  const entryKey = async e => { const k = await keyFor(e.enc); if (e.enc.chk && !checkOk(k, e.enc.chk)) throw new ArchiveError('wrong-password'); return k; };
  const packedOf = async (e, signal2) => {
    let d = await readBytes(file, e.at, e.at + e.packed, signal2);
    if (e.enc) { const k = await entryKey(e); if (d.length % 16) d = d.subarray(0, d.length - (d.length % 16)); d = aesCbcDecrypt(k.key, e.enc.iv, d, d); } // in place: our own copy
    return d;
  };
  const verifyCrc = async (e, c) => {
    if (e.crc == null) return;
    if (e.enc && e.enc.tweak) { const k = await entryKey(e), raw = new Uint8Array(4); new DataView(raw.buffer).setUint32(0, c, true); const dg = await hmac('sha256', k.hashKey, raw); c = 0; for (let i = 0; i < 32; i++) c = (c ^ (dg[i] << ((i & 3) * 8))) >>> 0; }
    if (c !== e.crc) throw new ArchiveError(e.enc ? 'wrong-password' : 'corrupt');
  };
  const verify = (e, out) => e.crc == null ? undefined : verifyCrc(e, crc32(out));
  done.stored = i => { const e = entries[i]; return e.method === 0 && !e.enc && !e.dir ? { at: e.at, len: e.size } : null; }; // plain stored data can be sliced straight from the file at any size
  done.readEntry = async (i, sig) => {
    const e = entries[i]; if (e.dir) return new Uint8Array(0);
    if (e.size > MAX_UNPACKED) throw new ArchiveError('too-big');
    if (e.method === 0) { const d = (await packedOf(e, sig)).subarray(0, e.size); await verify(e, d); return d; }
    if (e.ver > 1) throw new ArchiveError('unsupported');
    // the compressed files of one solid run share a window: decode the run's files in order
    const { g, run } = runOf(entries, i, x => !entries[x].dir && entries[x].method !== 0);
    if (cache.gStart !== g) { let tot = 0; for (const x of run) tot += entries[x].size; if (tot > MAX_UNPACKED) throw new ArchiveError('too-big'); cache.gStart = g; cache.buf = new Uint8Array(tot); cache.state = new Rar5State(e.ver === 1 ? 80 : 64); cache.upTo = -1; cache.ends = []; cache.filters = []; }
    let start = 0; for (const x of run) { if (x > i) break; const sz = entries[x].size; const idx = run.indexOf(x);
      if (idx > cache.upTo) { const d = await packedOf(entries[x], sig); cache.filters[idx] = unpack5(cache.state, d, cache.buf, start, start + sz); cache.upTo = idx; }
      if (x === i) { const out = cache.buf.slice(start, start + sz); applyFilters5(out, (cache.filters[idx] || []).map(f => ({ ...f, at: f.at - start })), 0); await verify(e, out); return out; }
      start += sz; }
    throw new ArchiveError('corrupt');
  };
  // ---- streaming (member / run over MAX_UNPACKED) ----
  const packedStream = async function* (e, sig) { const src = fileChunks(file, e.at, e.at + e.packed, sig); if (!e.enc) { yield* src; return; } const k = await entryKey(e); yield* aesStage(src, k.key, e.enc.iv, Infinity); };
  const isC5 = x => !entries[x].dir && entries[x].method !== 0;
  done.plan = i => { // -> null (nothing to stream) or {big, key, idx: member indices in stream order, total}
    const e = entries[i]; if (e.dir) return null;
    if (e.method === 0) return { big: e.size > MAX_UNPACKED, key: 's' + i, idx: [i], total: e.size, stored: true };
    const { g, run } = runOf(entries, i, isC5); let total = 0; for (const x of run) total += entries[x].size;
    return { big: total > MAX_UNPACKED, key: 'r' + g, idx: run, total };
  };
  done.members = plan => plan.idx.map(x => ({ name: entries[x].name, size: entries[x].size, verify: c => verifyCrc(entries[x], c) }));
  done.stream = (plan, sig) => {
    if (plan.stored) { const e = entries[plan.idx[0]]; return limitedPacked(packedStream(e, sig), e.size); }
    const es = plan.idx.map(x => entries[x]); if (es.some(e => e.ver > 1)) throw new ArchiveError('unsupported');
    const st = new Rar5State(es[0].ver === 1 ? 80 : 64), dictOf = e => 131072 * 2 ** ((e.ci >> 10) & 31) * (1 + ((e.ci >> 15) & 31) / 32);
    return runStream({
      files: es.map(e => ({ size: e.size, packed: () => packedStream(e, sig) })), makeCore: io => core5(io, st), dict: dictOf(es[0]), signal: sig,
      takeFilters: io => { const from = io.fcur || 0; io.fcur = io.filters.length; return io.filters.slice(from).map(f => ({ start: f.at, len: f.len, apply: (d, off) => { applyFilters5(d, [{ ...f, at: 0 }], -off); return d; } })); },
    });
  };
  if (password != null && encrypted && !hdrKey) { // check the password now, with the cheapest test the format offers
    const e = entries.find(x => x.enc && x.enc.chk);
    if (e) await entryKey(e);
    else { const c = entries.filter(x => x.enc && !x.dir && x.crc != null && x.size > 0).sort((a, b) => a.size - b.size)[0]; if (c && !done.plan(entries.indexOf(c)).big) await done.readEntry(entries.indexOf(c), signal); } // a big one is checked when it is unpacked (its CRC)
  }
  return done;
}

// ---- RAR 3 / 4 ----
async function key3(pw, salt) { // SHA-1 over (password UTF-16LE + salt + 24-bit counter), 2^18 times; AES-128 key + IV
  const p = utf16le(pass(pw)), rec = new Uint8Array(p.length + 11); rec.set(p); rec.set(salt, p.length); const h = new Sha1(), iv = new Uint8Array(16), base = p.length + 8;
  await new Promise(r => setTimeout(r, 0));
  for (let i = 0; i < 0x40000; i++) { rec[base] = i; rec[base + 1] = i >> 8; rec[base + 2] = i >> 16; h.update(rec); if (i % 0x4000 === 0) iv[i / 0x4000] = h.clone().digest()[19]; }
  const w = h.finishWords(), key = new Uint8Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) key[i * 4 + j] = (w[i] >>> (j * 8)) & 255;
  return { key, iv };
}
function name3(raw, uni) {
  if (!uni) return new TextDecoder().decode(raw).replace(/\\/g, '/');
  const z = raw.indexOf(0); if (z < 0) return new TextDecoder().decode(raw).replace(/\\/g, '/');
  const base = raw.subarray(0, z), enc = raw.subarray(z + 1); let hb = enc[0], ep = 1, flags = 0, fb = 0; const out = [];
  while (ep < enc.length) {
    if (!fb) { flags = enc[ep++]; fb = 8; }
    const t = flags >> 6;
    if (t === 0) out.push(enc[ep++]); else if (t === 1) out.push(enc[ep++] + (hb << 8)); else if (t === 2) { out.push(enc[ep] + (enc[ep + 1] << 8)); ep += 2; }
    else { let len = enc[ep++]; if (len & 0x80) { const c = enc[ep++]; for (len = (len & 0x7f) + 2; len > 0; len--) out.push(((base[out.length] + c) & 255) + (hb << 8)); } else for (len += 2; len > 0; len--) out.push(base[out.length]); }
    flags = (flags << 2) & 255; fb -= 2;
  }
  return String.fromCharCode(...out).replace(/\\/g, '/');
}
async function openRar4(file, password, signal) {
  let pos = 7; const entries = []; let hdrEnc = false; const keys = new Map(); let sawEnc = false;
  const keyFor = async salt => { const id = hexs(salt); if (!keys.has(id)) keys.set(id, await key3(password, salt)); return keys.get(id); };
  while (pos + 7 <= file.size && entries.length < 100000) {
    signal?.throwIfAborted();
    let h, next;
    if (hdrEnc) {
      const salt = await readBytes(file, pos, pos + 8), k = await keyFor(salt); if (pos + 24 > file.size) throw new ArchiveError('corrupt');
      const first = aesCbcDecrypt(k.key, k.iv, await readBytes(file, pos + 8, pos + 24)), sz = u16(first, 5);
      if (sz < 7) throw new ArchiveError('wrong-password');
      const padded = Math.ceil(sz / 16) * 16; if (pos + 8 + padded > file.size) throw new ArchiveError('wrong-password');
      h = aesCbcDecrypt(k.key, k.iv, await readBytes(file, pos + 8, pos + 8 + padded)).subarray(0, sz); next = pos + 8 + padded;
      if ((crc32(h.subarray(2)) & 0xffff) !== u16(h, 0)) throw new ArchiveError('wrong-password');
    } else {
      const h0 = await readBytes(file, pos, pos + 7), sz = u16(h0, 5); if (sz < 7 || pos + sz > file.size) { if (entries.length) break; throw new ArchiveError('corrupt'); }
      h = await readBytes(file, pos, pos + sz); next = pos + sz;
    }
    const type = h[2], fl = u16(h, 3);
    if (type === 0x7b) break;
    if (type === 0x73) { if (fl & 1) throw new ArchiveError('unsupported'); if (fl & 0x80) { hdrEnc = true; if (password == null) throw new ArchiveError('password-needed'); } pos = next; continue; }
    if (type === 0x74) {
      if (fl & 3) throw new ArchiveError('unsupported'); // part of a multi-volume set
      const pk = u32(h, 7), un = u32(h, 11), crc = u32(h, 16), ver = h[24], method = h[25], nl = u16(h, 26); let o = 32, hp = 0, hu = 0;
      if (fl & 0x100) { hp = u32(h, o); hu = u32(h, o + 4); o += 8; }
      const raw = h.subarray(o, o + nl); o += nl; const salt = fl & 0x400 ? h.subarray(o, o + 8) : null, enc = !!(fl & 4); if (enc) sawEnc = true;
      const packed = pk + hp * 4294967296;
      entries.push({ name: name3(raw, !!(fl & 0x200)), dir: (fl & 0xe0) === 0xe0, size: un + hu * 4294967296, method, ver, dictBits: (fl >> 5) & 7, solid: !!(fl & 0x10), at: next, packed, crc, enc, salt });
      pos = next + packed; continue;
    }
    pos = next + (fl & 0x8000 ? u32(h, 7) : 0);
  }
  const encrypted = hdrEnc || sawEnc, done = { kind: 'rar4', encrypted, entries };
  const cache = { gStart: -1, buf: null, state: null, upTo: -1 };
  const packedOf = async (e, sig) => { let d = await readBytes(file, e.at, e.at + e.packed, sig); if (e.enc) { const k = await keyFor(e.salt || new Uint8Array(8)); d = d.subarray(0, d.length - (d.length % 16)); d = aesCbcDecrypt(k.key, k.iv, d, d); } return d; };
  const verifyCrc = (e, c) => { if (c !== e.crc) throw new ArchiveError(e.enc ? 'wrong-password' : 'corrupt'); };
  const verify = (e, out) => verifyCrc(e, crc32(out));
  done.stored = i => { const e = entries[i]; return e.method === 0x30 && !e.enc && !e.dir ? { at: e.at, len: e.size } : null; };
  done.readEntry = async (i, sig) => {
    const e = entries[i]; if (e.dir) return new Uint8Array(0);
    if (e.size > MAX_UNPACKED) throw new ArchiveError('too-big');
    if (e.method === 0x30) { const d = (await packedOf(e, sig)).subarray(0, e.size); verify(e, d); return d; }
    if (e.ver !== 29 && e.ver !== 36 && e.ver !== 26 + 3) throw new ArchiveError('unsupported');
    const { g, run } = runOf(entries, i, x => !entries[x].dir && entries[x].method !== 0x30);
    if (cache.gStart !== g) { let tot = 0; for (const x of run) tot += entries[x].size; if (tot > MAX_UNPACKED) throw new ArchiveError('too-big'); cache.gStart = g; cache.buf = new Uint8Array(tot); cache.state = new Rar3State(); cache.upTo = -1; }
    let start = 0;
    for (const x of run) { const sz = entries[x].size, idx = run.indexOf(x);
      if (idx > cache.upTo) { if (x > i) break; const d = await packedOf(entries[x], sig); try { unpack3(cache.state, d, cache.buf, start, start + sz); } catch (err) { if (err.code === 'corrupt' && entries[x].enc) throw new ArchiveError('wrong-password'); throw err; } cache.upTo = idx; }
      if (x === i) { const out = applyFilters(cache.state, cache.buf.slice(start, start + sz), start); verify(e, out); return out; }
      start += sz; }
    throw new ArchiveError('corrupt');
  };
  // ---- streaming (member / run over MAX_UNPACKED) ----
  const packedStream = async function* (e, sig) { const src = fileChunks(file, e.at, e.at + e.packed, sig); if (!e.enc) { yield* src; return; } const k = await keyFor(e.salt || new Uint8Array(8)); yield* aesStage(src, k.key, k.iv, Infinity); };
  const isC4 = x => !entries[x].dir && entries[x].method !== 0x30;
  done.plan = i => {
    const e = entries[i]; if (e.dir) return null;
    if (e.method === 0x30) return { big: e.size > MAX_UNPACKED, key: 's' + i, idx: [i], total: e.size, stored: true };
    const { g, run } = runOf(entries, i, isC4); let total = 0; for (const x of run) total += entries[x].size;
    return { big: total > MAX_UNPACKED, key: 'r' + g, idx: run, total };
  };
  done.members = plan => plan.idx.map(x => ({ name: entries[x].name, size: entries[x].size, verify: c => verifyCrc(entries[x], c) }));
  done.stream = (plan, sig) => {
    if (plan.stored) { const e = entries[plan.idx[0]]; return limitedPacked(packedStream(e, sig), e.size); }
    const es = plan.idx.map(x => entries[x]); if (es.some(e => e.ver !== 29 && e.ver !== 36 && e.ver !== 26 + 3)) throw new ArchiveError('unsupported');
    const st = new Rar3State(); let cur = 0, anyEnc = es.some(e => e.enc);
    const gen = runStream({
      files: es.map(e => ({ size: e.size, packed: () => packedStream(e, sig) })), makeCore: io => core3(io, st), dict: 65536 * 2 ** Math.min(es[0].dictBits, 6), signal: sig,
      takeFilters: () => { const b = st.fs.blocks, from = cur; cur = b.length; return b.slice(from).map(x => ({ start: x.start, len: x.len, apply: (d, off) => { if (x.kind === 'vm') throw new ArchiveError('unsupported'); return runStd(x.kind, d, x.R, off); } })); },
    });
    return anyEnc ? (async function* () { try { yield* gen; } catch (err) { if (err?.code === 'corrupt') throw new ArchiveError('wrong-password'); throw err; } })() : gen; // garbage after a wrong password
  };
  if (password != null && sawEnc && !hdrEnc) { const c = entries.filter(x => x.enc && !x.dir && x.size > 0).sort((a, b) => a.size - b.size)[0]; if (c && !done.plan(entries.indexOf(c)).big) await done.readEntry(entries.indexOf(c), signal); }
  return done;
}
// -> {kind, encrypted, entries:[{name,size,dir}], readEntry(index) -> Uint8Array}; throws ArchiveError
export async function openRar(file, { password = null, signal } = {}) {
  const v = await rarVersion(file); if (!v) throw new ArchiveError('corrupt');
  try { return v === 5 ? await openRar5(file, password, signal) : await openRar4(file, password, signal); }
  catch (e) { if (e instanceof ArchiveError || e?.name === 'AbortError') throw e; throw new ArchiveError('corrupt'); }
}
