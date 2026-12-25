// MIT License. Copyright (c) HMP Web contributors.
// Password-protected OpenDocument files (.odt .ods .odp and templates): ODF 1.2 encryption described in META-INF/manifest.xml
// (AES-256-CBC, PBKDF2-HMAC-SHA1 key from SHA-1 or SHA-256 of the password, SHA-1/256 "first 1 KiB" checksum that detects a wrong password).
// Reading rebuilds the package with plain members (compressed bytes are decrypted, never recompressed); writing encrypts every member
// except mimetype and the manifest. Hancom HWPX (hwp+zip) uses the same scheme with an "odf:" prefix, entries compressed before encrypting and
// the checksum taken over the UNcompressed bytes; it is read and written here too (ctx.hwp). Blowfish (old OpenOffice files) is reported as unsupported. The password is never kept.
import { readCentralDirectory, readZipRange, u16 } from '../office-region/zip-core.mjs?v=f42637e0';
import { zipBlob, crc32 } from '../office-region/zip-build.mjs?v=36bc7e2a';
import { inflate, deflate, FlateLimit } from '../office-region/flate.mjs?v=7806cbf2';
import { utf8, hash, pbkdf2, aesCbcDecrypt, aesCbcEncrypt, eq } from './crypto.mjs?v=ea39d5cf';
import { PwError } from './ooxml.mjs?v=de6990de';
import { tidyDeflate, tidyDeflateLength } from './deflate-end.mjs';
import { STEP, SPILL_MIN } from './spill.mjs?v=74d5f051';
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toB64 = u => btoa(String.fromCharCode(...u));
const attr = (s, n) => new RegExp('(?:^|\\s)(?:\\w+:)?' + n + '="([^"]*)"').exec(s)?.[1];
async function member(file, e, signal) { const l = await readZipRange(file, e.lho, 30, signal), s = e.lho + 30 + u16(l, 26) + u16(l, 28); return { start: s, bytes: () => file.slice(s, s + e.csize) }; }
// -> {cd, enc: Map(path -> params)} or null
export async function inspectOdf(file, signal) {
  if (file.size < 22) return null;
  const h = new Uint8Array(await file.slice(0, 4).arrayBuffer()); if (!(h[0] === 0x50 && h[1] === 0x4b)) return null;
  let cd; try { cd = await readCentralDirectory(file, signal); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  const man = cd.entries.find(e => e.name === 'META-INF/manifest.xml'); if (!man || man.usize > 4 << 20) return null;
  const m = await member(file, man, signal), raw = new Uint8Array(await m.bytes().arrayBuffer());
  const xml = new TextDecoder().decode(man.method === 8 ? await inflate(raw, { raw: true, max: 5 << 20 }) : raw);
  const enc = new Map();
  for (const fe of xml.matchAll(/<(?:\w+:)?file-entry\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?file-entry>)/g)) {
    const body = fe[2] || ''; if (!/<(?:\w+:)?encryption-data/.test(body)) continue;
    const path = attr(fe[1], 'full-path'), alg = /<(?:\w+:)?algorithm\b([^>]*)>/.exec(body)?.[1] || '', kd = /<(?:\w+:)?key-derivation\b([^>]*)>/.exec(body)?.[1] || '', sk = /<(?:\w+:)?start-key-generation\b([^>]*)>/.exec(body)?.[1] || '', ed = /<(?:\w+:)?encryption-data\b([^>]*)>/.exec(body)?.[1] || '';
    if (!/aes256-cbc/i.test(attr(alg, 'algorithm-name') || '') || !/PBKDF2/i.test(attr(kd, 'key-derivation-name') || '')) throw new PwError('unsupported');
    enc.set(path, { size: +(attr(fe[1], 'size') || 0), iv: b64(attr(alg, 'initialisation-vector')), salt: b64(attr(kd, 'salt')), iter: +attr(kd, 'iteration-count'), keySize: +(attr(kd, 'key-size') || 32),
      start: /sha256/i.test(attr(sk, 'start-key-generation-name') || '') ? 'sha256' : 'sha1', check: attr(ed, 'checksum'), checkType: /sha256/i.test(attr(ed, 'checksum-type') || '') ? 'sha256' : 'sha1' });
  }
  if (!enc.size) return null;
  const mt = cd.entries.find(e => e.name === 'mimetype'); let hwp = false, distribution = false;
  if (mt && mt.usize < 128 && mt.method === 0) { const m2 = await member(file, mt, signal); hwp = new TextDecoder().decode(await m2.bytes().arrayBuffer()).trim() === 'application/hwp+zip'; }
  if (hwp) { // Hancom "distribution" HWPX is flagged on the package root of Contents/content.hpf (plain member)
    const hp = cd.entries.find(e => e.name === 'Contents/content.hpf');
    if (hp && hp.usize < 1 << 20 && !enc.has(hp.name)) { const m3 = await member(file, hp, signal), r3 = new Uint8Array(await m3.bytes().arrayBuffer()); distribution = /\bhpf:distribution="1"/.test(new TextDecoder().decode(hp.method === 8 ? await inflate(r3, { raw: true, max: 2 << 20 }) : r3)); }
  }
  return { cd, enc, man, hwp, distribution };
}
async function entryKey(p, pw) { const sk = await hash(p.start, utf8(pw)); return pbkdf2('sha1', sk, p.salt, p.iter, p.keySize); }
async function decryptEntry(file, e, p, pw, signal, hwp = false) {
  const m = await member(file, e, signal), ct = new Uint8Array(await m.bytes().arrayBuffer());
  if (ct.length % 16 || !ct.length) throw new PwError('corrupt');
  const pt = aesCbcDecrypt(await entryKey(p, pw), p.iv, ct), pad = pt[pt.length - 1];
  if (hwp) return pt; // HWPX pads with filler after the end of the deflate stream: the inflater stops at the stream end
  return pad >= 1 && pad <= 16 ? pt.subarray(0, pt.length - pad) : pt;
}
// Big member (temp scope given): AES-CBC decrypted in 1 MiB steps straight into a disk temp file (each step chained to the last ciphertext block of the one
// before), the padding handled on the last block as decryptEntry does. HWPX parts are then cut at the deflate end (by length) and inflated into a second
// temp file with a running CRC. -> the row for zipBlob, or null when no temp file is available.
async function decryptEntryToDisk(file, e, p, pw, temp, signal, hwp) {
  const sink = await temp.sink(e.csize); if (!sink) return null;
  try {
    const m = await member(file, e, signal), n = e.csize; if (n % 16 || !n) throw new PwError('corrupt');
    const key = await entryKey(p, pw); let iv = p.iv;
    const take = async (o, k) => new Uint8Array(await file.slice(m.start + o, m.start + o + k).arrayBuffer());
    for (let o = 0; o < n - 16; o += STEP) {
      signal?.throwIfAborted();
      const ct = await take(o, Math.min(STEP, n - 16 - o)); await sink.write(aesCbcDecrypt(key, iv, ct)); iv = ct.slice(ct.length - 16);
    }
    const pt = aesCbcDecrypt(key, iv, await take(n - 16, 16)), pad = pt[15];
    await sink.write(hwp || !(pad >= 1 && pad <= 16) ? pt : pt.subarray(0, 16 - pad));
    const f = await sink.finish(), size = p.size || e.usize;
    if (!hwp) {
      let crc = 0;
      if (f.size <= 64 << 20) { try { crc = crc32(await inflate(new Uint8Array(await f.arrayBuffer()), { raw: true, max: size + 16 })); } catch { /* keep 0 */ } }
      return { name: e.name, data: f, method: 8, usize: size, checksum: crc };
    }
    const out = await temp.sink(size + 16), cut = f.slice(0, await tidyDeflateLength(f));
    if (!out) { const data = await inflate(new Uint8Array(await cut.arrayBuffer()), { raw: true, max: size + 16 }); return { name: e.name, data, method: 0, usize: data.length, checksum: crc32(data) }; }
    try {
      const rd = cut.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); let crc = 0, total = 0;
      for (;;) { signal?.throwIfAborted(); const { done, value } = await rd.read(); if (done) break; total += value.length; if (total > size + 16) { rd.cancel().catch(() => { }); throw new FlateLimit(); } crc = crc32(value, crc); await out.write(value); }
      return { name: e.name, data: await out.finish(), method: 0, usize: total, checksum: crc };
    } catch (err) { await out.abort(); throw err; }
  } catch (err) { await sink.abort(); throw err; }
}
// Returns {password} or null for a wrong password (checks the first small encrypted member's checksum).
export async function unlockOdf(file, ctx, pw) {
  const [path, p] = [...ctx.enc].map(([k, v]) => [k, v]).sort(() => 0)[0];
  const e = ctx.cd.entries.find(x => x.name === path); if (!e) throw new PwError('corrupt');
  const pt = await decryptEntry(file, e, p, pw, undefined, ctx.hwp);
  let head = pt.subarray(0, 1024);
  if (ctx.hwp) { try { head = (await inflate(await tidyDeflate(pt), { raw: true, max: 1 << 28 })).subarray(0, 1024); } catch { return null; } } // checksum covers the first KiB of the uncompressed bytes
  const sum = await hash(p.checkType, head);
  return p.check && eq(sum, b64(p.check)) ? { password: pw } : null;
}
export async function decryptOdf(file, ctx, unlock, { signal, onProgress, temp, spillMin = SPILL_MIN } = {}) {
  const rows = [], total = ctx.cd.entries.length; let i = 0;
  for (const e of ctx.cd.entries) {
    signal?.throwIfAborted(); onProgress?.(++i / total);
    if (e.name.endsWith('/')) continue;
    const p = ctx.enc.get(e.name);
    if (e.name === 'META-INF/manifest.xml') {
      const m = await member(file, e, signal), raw = new Uint8Array(await m.bytes().arrayBuffer());
      const xml = new TextDecoder().decode(e.method === 8 ? await inflate(raw, { raw: true, max: 5 << 20 }) : raw).replace(/<(?:\w+:)?encryption-data\b[\s\S]*?<\/(?:\w+:)?encryption-data>/g, '').replace(/\s(?:\w+:)?size="\d+"/g, '').replace(/>\s*<\/(?:\w+:)?file-entry>/g, '/>');
      const data = utf8(xml); rows.push({ name: e.name, data, method: 0, usize: data.length, checksum: crc32(data) }); continue;
    }
    if (p) {
      // ODF deflates first and encrypts after; the zip member itself is "stored". Decrypting gives raw deflate data of manifest:size bytes.
      if (temp && (e.csize > spillMin || (ctx.hwp && (p.size || e.usize) > spillMin))) { const row = await decryptEntryToDisk(file, e, p, unlock.password, temp, signal, ctx.hwp); if (row) { rows.push(row); continue; } }
      const pt = await decryptEntry(file, e, p, unlock.password, signal, ctx.hwp); let crc = 0;
      if (ctx.hwp) { const data = await inflate(await tidyDeflate(pt), { raw: true, max: (p.size || e.usize) + 16 }); rows.push({ name: e.name, data, method: 0, usize: data.length, checksum: crc32(data) }); continue; }
      if (pt.length <= 64 << 20) { try { crc = crc32(await inflate(pt, { raw: true, max: (p.size || e.usize) + 16 })); } catch { /* keep 0 */ } }
      rows.push({ name: e.name, data: pt, method: 8, usize: p.size || e.usize, checksum: crc });
    } else { const m = await member(file, e, signal); rows.push({ name: e.name, data: m.bytes(), method: e.method, usize: e.usize, checksum: e.crc }); }
  }
  try { return zipBlob(rows, 2 ** 32 - 1, { type: 'application/zip' }); } catch (err) { if (rows.reduce((n, r) => n + (r.data.size ?? r.data.length), 0) >= 2 ** 32 - 1) throw new PwError('too-big-zip'); throw err; } // the writer has no ZIP64
}
// Save path: plain ODF Blob -> encrypted ODF Blob
export async function encryptOdf(file, pw, { onProgress } = {}) {
  const cd = await readCentralDirectory(file), rows = []; let manXml = '', manIdx = -1;
  const sk = await hash('sha256', utf8(pw)), infos = new Map();
  let i = 0;
  for (const e of cd.entries) {
    onProgress?.(++i / cd.entries.length);
    if (e.name.endsWith('/')) continue;
    const m = await member(file, e), raw = new Uint8Array(await m.bytes().arrayBuffer());
    if (e.name === 'META-INF/manifest.xml') { manXml = new TextDecoder().decode(e.method === 8 ? await inflate(raw, { raw: true, max: 5 << 20 }) : raw).replace(/>\s*<\/manifest:file-entry>/g, '/>'); manIdx = rows.length; rows.push(null); continue; }
    if (e.name === 'mimetype') { rows.push({ name: e.name, data: raw, method: e.method, usize: e.usize, checksum: e.crc }); continue; }
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(16)), key = await pbkdf2('sha1', sk, salt, 100000, 32);
    const comp = e.method === 8 ? raw : await deflate(raw, { raw: true });
    const padn = 16 - (comp.length % 16), padded = new Uint8Array(comp.length + padn); padded.set(comp); padded.fill(padn, comp.length);
    const ct = aesCbcEncrypt(key, iv, padded);
    infos.set(e.name, { salt, iv, size: e.usize, sum: await hash('sha256', comp.subarray(0, 1024)) });
    rows.push({ name: e.name, data: ct, method: 0, usize: ct.length, checksum: crc32(ct) });
  }
  if (manIdx < 0) throw new PwError('unsupported');
  let xml = manXml;
  for (const [path, f] of infos) {
    const esc = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    xml = xml.replace(new RegExp('<manifest:file-entry\\b([^>]*?manifest:full-path="' + esc + '"[^>]*?)\\s*/>'), (_, a) => `<manifest:file-entry ${a.trim()} manifest:size="${f.size}"><manifest:encryption-data manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" manifest:checksum="${toB64(f.sum)}"><manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" manifest:initialisation-vector="${toB64(f.iv)}"/><manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:key-size="32" manifest:iteration-count="100000" manifest:salt="${toB64(f.salt)}"/><manifest:start-key-generation manifest:start-key-generation-name="http://www.w3.org/2000/09/xmldsig#sha256" manifest:key-size="32"/></manifest:encryption-data></manifest:file-entry>`);
  }
  const mb = utf8(xml); rows[manIdx] = { name: 'META-INF/manifest.xml', data: mb, method: 0, usize: mb.length, checksum: crc32(mb) };
  return zipBlob(rows, 2 ** 32 - 1, { type: 'application/zip' });
}
// Save path for HWPX: plain HWPX Blob -> HWPX with a password, in the layout Hancom writes (one fresh random salt per file, a fresh random IV per
// part, parts deflated first, then AES-256-CBC; the manifest lists only the encrypted parts; mimetype, version.xml, META-INF/* and
// Contents/content.hpf stay plain). Reading it back with unlockOdf/decryptOdf is tested; opening it in Hancom Office is NOT verifiable here.
const HWPX_PLAIN = n => n === 'mimetype' || n === 'version.xml' || n === 'Contents/content.hpf' || n.startsWith('META-INF/');
export async function encryptHwpx(file, pw, { onProgress } = {}) {
  const cd = await readCentralDirectory(file), rows = [], infos = [];
  const salt = crypto.getRandomValues(new Uint8Array(16)), iter = 100000, key = await pbkdf2('sha1', await hash('sha256', utf8(pw)), salt, iter, 32);
  let i = 0;
  for (const e of cd.entries) {
    onProgress?.(++i / cd.entries.length);
    if (e.name.endsWith('/') || e.name === 'META-INF/manifest.xml') continue;
    const m = await member(file, e), raw = new Uint8Array(await m.bytes().arrayBuffer());
    if (HWPX_PLAIN(e.name)) { rows.push({ name: e.name, data: raw, method: e.method, usize: e.usize, checksum: e.crc }); continue; }
    const plain = e.method === 8 ? await inflate(raw, { raw: true, max: Math.max(e.usize, 1) + 16 }) : raw;
    const comp = e.method === 8 ? raw : (await deflate(plain, { raw: true })) || plain;
    if (comp === plain) throw new PwError('unsupported'); // no deflate available: do not write a package Hancom could not read
    const iv = crypto.getRandomValues(new Uint8Array(16)), padded = new Uint8Array(Math.ceil((comp.length + 1) / 16) * 16); padded.set(comp);
    const ct = aesCbcEncrypt(key, iv, padded);
    infos.push({ path: e.name, size: plain.length, iv, sum: await hash('sha256', plain.subarray(0, 1024)) });
    rows.push({ name: e.name, data: ct, method: 0, usize: ct.length, checksum: crc32(ct) });
  }
  const ns = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0', esc = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><odf:manifest xmlns:odf="' + ns + '">' + infos.map(f => `<odf:file-entry full-path="${esc(f.path)}" media-type="${/\.(xml|hpf)$/i.test(f.path) ? 'application/xml' : 'application/octet-stream'}" size="${f.size}"><odf:encryption-data checksum-type="${ns}#sha256-1k" checksum="${toB64(f.sum)}"><odf:algorithm algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" initialisation-vector="${toB64(f.iv)}"/><odf:key-derivation key-derivation-name="${ns}#pbkdf2" key-size="32" iteration-count="${iter}" salt="${toB64(salt)}"/><odf:start-key-generation start-key-generation-name="http://www.w3.org/2000/09/xmldsig#sha256" key-size="32"/></odf:encryption-data></odf:file-entry>`).join('') + '</odf:manifest>';
  const mb = utf8(xml); rows.push({ name: 'META-INF/manifest.xml', data: mb, method: 0, usize: mb.length, checksum: crc32(mb) });
  return zipBlob(rows, 2 ** 32 - 1, { type: 'application/hwp+zip' });
}
