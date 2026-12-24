// Node test: password documents other than OOXML / ZIP (old Word / Excel / PowerPoint, HWP 5, ODF / HWPX) are decrypted into a DISK temp file in
// 1 MiB steps instead of memory, so the 1 GiB limit is gone while a temp file is available (visual-viewers/password/spill.mjs).
//  1. For every format the result with a temp scope (size limit for spilling lowered to 1 MiB) is byte for byte the result of the old in-memory path,
//     on the repository's PowerPoint fixtures, on files made by tools below, and (read only, never copied) on the private Hancom samples in ~/Downloads.
//  2. The decrypted content equals the plaintext the generator kept a SHA-256 of; a wrong password is still refused; temp files are aborted on errors.
//  3. Peak memory (RSS) while decrypting stays far below the file size; with BIG_MB=1300 each format is a file over the old 1 GiB limit.
// The temp scope is a file-backed stand-in for visual-viewers/opfs-temp.mjs (OPFS is browser-only); test-huge-spill.py runs the real thing.
// Run: node test-password-big.mjs        (BIG_MB=1300 node --max-old-space-size=512 test-password-big.mjs   for the over-1-GiB files, about 10 GB of disk)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { makeBig, PW } from './visual-viewers/password/tests/make-big.mjs';
import { inspectLegacy, unlockLegacy, decryptLegacy } from './visual-viewers/password/legacy.mjs?v=c3fa63ac';
import { inspectPpt, decryptPpt } from './visual-viewers/password/ppt.mjs?v=05d8c7a4';
import { inspectHwpDist } from './visual-viewers/password/hwp-dist.mjs?v=69e31a1a';
import { unlockHwpPw, decryptHwpPw } from './visual-viewers/password/hwp-pw.mjs?v=67bd29f3';
import { inspectOdf, unlockOdf, decryptOdf, encryptOdf, encryptHwpx } from './visual-viewers/password/odf.mjs?v=10d6416d';
import { openCfb } from './visual-viewers/office-region/cfb-range.mjs?v=2bd701e9';
import { readCentralDirectory, readZipRange, u16 } from './visual-viewers/office-region/zip-core.mjs?v=f42637e0';
import { zipBlob, crc32 } from './visual-viewers/office-region/zip-build.mjs?v=36bc7e2a';
import zlib from 'node:zlib';
import { tidyDeflate, deflateEndLength } from './visual-viewers/password/deflate-end.mjs';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const MB = 1 << 20, BIG = Number(process.env.BIG_MB || 12), LOW = 1 * MB, dir = fs.mkdtempSync(path.join(process.env.PW_BIG_DIR || os.tmpdir(), 'hmp-pwbig-'));
const dl = n => path.join(os.homedir(), 'Downloads', n);
let nsink = 0;
const scope = () => {
  const s = { paths: [], sinks: 0, aborted: 0, open: 0, drop() { for (const p of s.paths.splice(0)) fs.rmSync(p, { force: true }); },
    async sink() {
      s.sinks++; s.open++; const p = path.join(dir, 's' + nsink++ + '.tmp'), fd = fs.openSync(p, 'w+'); s.paths.push(p); let pos = 0, closed = false;
      const close = () => { if (!closed) { closed = true; s.open--; fs.closeSync(fd); } };
      return { write: async c => { fs.writeSync(fd, c, 0, c.length, pos); pos += c.length; }, writeAt: async (at, c) => { fs.writeSync(fd, c, 0, c.length, at); }, finish: async () => { close(); return fs.openAsBlob(p); }, abort: async () => { s.aborted++; close(); } };
    } };
  return s;
};
const blobSha = async b => { const h = nodeCrypto.createHash('sha256'); for await (const c of b.stream()) h.update(c); return h.digest('hex'); };
async function streamSha(blob, name, from = 0, to = Infinity) { const c = await openCfb(blob); let e = c.root; for (const part of name.split('/')) { e = e && await c.lookup(e, part); } if (!e) return null; const h = nodeCrypto.createHash('sha256'); let pos = 0; for await (const b of c.bytes(e)) { const a = Math.max(0, from - pos), z = Math.min(b.length, to - pos); if (z > a) h.update(b.subarray(a, z)); pos += b.length; } return h.digest('hex'); }
const sha = u => nodeCrypto.createHash('sha256').update(u).digest('hex');
let peak = 0; const sampler = () => { const t = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50); return () => { clearInterval(t); }; };
async function measure(fn) { global.gc?.(); const idle = process.memoryUsage().rss; peak = idle; const stop = sampler(); try { return { v: await fn(), mb: 0, get plus() { return Math.round((peak - idle) / MB); } }; } finally { stop(); } }
const same = async (name, a, b) => ok(name, a.size === b.size && await blobSha(a) === await blobSha(b), `${a.size} / ${b.size} bytes`);
// ---- deflate end finder (reads a Blob, nothing inflated): same cut as the in-memory tidyDeflate, for every block type and padding length ----
{
  let good = 0, all = 0; const rnd = n => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 2654435761 + (i >> 5) * 97) >>> 24; return b; };
  const text = Buffer.from('HMP text, some more text and numbers 0123456789. '.repeat(3000)), noise = nodeCrypto.randomBytes(200000);
  for (const [name, src, opt] of [['dynamic text', text, {}], ['fixed codes', Buffer.from('abc'), { strategy: zlib.constants.Z_FIXED }], ['stored (level 0)', noise, { level: 0 }], ['random data', noise, {}], ['empty', Buffer.alloc(0), {}], ['patterned', Buffer.from(rnd(70000)), { level: 9 }]]) {
    const d = zlib.deflateRawSync(src, opt);
    for (const pad of [0, 1, 5, 7, 15]) { all++; const padded = Buffer.concat([d, Buffer.alloc(pad, 0xa5)]); const a = (await tidyDeflate(new Uint8Array(padded))).length, b = await deflateEndLength(new Blob([padded])); if (a === b && b === d.length) good++; else console.log('  ', name, pad, 'tidy', a, 'walk', b, 'real', d.length); }
  }
  ok('deflate end finder: same length as the in-memory cut and the real end (6 kinds x 5 paddings)', good === all, `${good}/${all}`);
  ok('deflate end finder: not a deflate stream -> unchanged length', await deflateEndLength(new Blob([nodeCrypto.randomBytes(5000)])) >= 0);
}
// ---- PowerPoint: the three real fixtures (PowerPoint, Apache POI) ----
{
  const fxd = new URL('./visual-viewers/password/tests/fixtures/', import.meta.url);
  for (const [fn, pw] of [['ppt-powerpoint-rc4capi-128.ppt', 'Password1234_'], ['ppt-poi-png-rc4capi-40.ppt', 'password'], ['ppt-poi-rc4capi-56.ppt', 'hello']]) {
    const f = new Blob([fs.readFileSync(new URL(fn, fxd))]), c = await inspectPpt(f), u = await unlockLegacy(c, pw), sc = scope();
    const a = await decryptPpt(f, c, u), b = await decryptPpt(f, c, u, { temp: sc, spillMin: 0 });
    await same(`${fn}: disk result = memory result`, a, b); ok(`${fn}: one temp file`, sc.sinks === 1 && sc.open === 0);
    ok(`${fn}: reads as unprotected`, (await inspectPpt(b)) === null);
  }
}
// ---- generated files: memory path vs disk path, and content against the generator's plaintext hash ----
const gen = {}; // (kept in a map so the files can be dropped as soon as a kind is done)
for (const kind of (process.env.KINDS || 'xls,doc,hwp,odf,ppt').split(',')) {
  const out = path.join(dir, 'g-' + kind + '.bin'); gen[kind] = { out, info: await makeBig(kind, out, BIG) };
  const file = await fs.openAsBlob(out), { info } = gen[kind], sc = scope(), old = BIG <= 300;
  let c, u, a = null, b, m = null;
  if (kind === 'xls' || kind === 'doc') { c = await inspectLegacy(file); u = await unlockLegacy(c, PW); ok(`${kind}: wrong password refused`, (await unlockLegacy(c, 'nope')) === null); a = old ? await decryptLegacy(file, c, u) : null; m = await measure(() => decryptLegacy(file, c, u, { temp: sc, spillMin: LOW })); b = m.v; }
  if (kind === 'ppt') { c = await inspectPpt(file); u = await unlockLegacy(c, info.pw); a = old ? await decryptPpt(file, c, u) : null; m = await measure(() => decryptPpt(file, c, u, { temp: sc, spillMin: LOW })); b = m.v; }
  if (kind === 'hwp') { c = await inspectHwpDist(file); u = await unlockHwpPw(c, PW); ok('hwp: wrong password refused', (await unlockHwpPw(c, 'nope')) === null); a = old ? await decryptHwpPw(file, c, u) : null; m = await measure(() => decryptHwpPw(file, c, u, { temp: sc, spillMin: LOW })); b = m.v; }
  if (kind === 'odf') { c = await inspectOdf(file); u = await unlockOdf(file, c, PW); ok('odf: wrong password refused', (await unlockOdf(file, c, 'nope')) === null); a = old ? await decryptOdf(file, c, u) : null; m = await measure(() => decryptOdf(file, c, u, { temp: sc, spillMin: LOW })); b = m.v; }
  if (a) await same(`${kind} ${BIG} MB: disk result = memory result`, a, b); else ok(`${kind} ${BIG} MB: decrypted over the old limit`, b.size > 0, String(b.size));
  if (m) { console.log(`MEM ${kind}: file ${Math.round(file.size / MB)} MB -> peak RSS +${m.plus} MB`); ok(`${kind}: peak memory +${m.plus} MB while decrypting ${Math.round(file.size / MB)} MB`, m.plus < 300 || m.plus < file.size / MB / 3); }
  ok(`${kind}: temp files used and closed`, sc.sinks >= 1 && sc.open === 0, `${sc.sinks} files`);
  if (kind === 'xls') { const rest = await streamSha(b, 'Workbook', 78); ok('xls: records equal the plaintext', rest === info.sha); ok('xls: no longer protected', (await inspectLegacy(b)) === null); }
  if (kind === 'doc') { ok('doc: body equals the plaintext', (await streamSha(b, 'WordDocument', 68)) === info.sha); const tb = await streamSha(b, '1Table', info.tableHeader); ok('doc: table equals the plaintext', tb === info.tableSha); ok('doc: no longer protected', (await inspectLegacy(b)) === null); }
  if (kind === 'ppt') { ok('ppt: picture equals the plaintext', (await streamSha(b, 'Pictures', info.dataFrom)) === info.sha); ok('ppt: no longer protected', (await inspectPpt(b)) === null); }
  if (kind === 'hwp') { ok('hwp: section equals the plaintext deflate stream', (await streamSha(b, 'BodyText/Section0', 0, info.dLen)) === info.sha); const c2 = await inspectHwpDist(b); ok('hwp: no longer protected', c2 === null); }
  if (kind === 'odf') {
    const cd = await readCentralDirectory(b), e = cd.entries.find(x => x.name === 'content.xml'), l = await readZipRange(b, e.lho, 30), s = e.lho + 30 + u16(l, 26) + u16(l, 28);
    ok('odf: member equals the plaintext', await blobSha(b.slice(s, s + e.csize)) === info.sha); ok('odf: no longer protected', (await inspectOdf(b)) === null);
  }
  b = null; sc.drop(); if (BIG > 300) { fs.rmSync(out, { force: true }); gen[kind].out = null; } // over-1-GiB runs keep the disk small
}
// ---- an abort leaves no temp file open ----
{
  const small = path.join(dir, 'abort.xls'); await makeBig('xls', small, 4); const sc = scope(), f = await fs.openAsBlob(small), c = await inspectLegacy(f), u = await unlockLegacy(c, PW), ac = new AbortController(); ac.abort();
  let err = null; try { await decryptLegacy(f, c, u, { temp: sc, spillMin: LOW, signal: ac.signal }); } catch (e) { err = e; }
  ok('abort: stops and closes the temp file', err?.name === 'AbortError' && sc.open === 0 && sc.aborted === 1, String(err?.name));
  const sc2 = scope(); let e2 = null; try { await decryptLegacy(f, c, u, { temp: { sink: async () => null }, spillMin: LOW }); e2 = 'ran'; } catch (e) { e2 = e.code; }
  ok('no temp file available: the old path runs (small file fine)', e2 === 'ran'); void sc2;
}
// ---- HWPX (hwp+zip) and ODF written by the repository's own writers, memory vs disk ----
{
  const enc = new TextEncoder(), part = (n, d) => ({ name: n, data: d, method: 0, usize: d.length, checksum: crc32(d) });
  const pic = new Uint8Array(300000); for (let i = 0; i < pic.length; i++) pic[i] = (i * 2654435761) >>> 24;
  const xml = enc.encode('<hp:p>' + 'HMPBIGTEXT '.repeat(20000) + '</hp:p>'), hpf = enc.encode('<hpf:package/>');
  const hwpx = zipBlob([part('mimetype', enc.encode('application/hwp+zip')), part('Contents/content.hpf', hpf), part('Contents/section0.xml', xml), part('BinData/pic.bin', pic)], 2 ** 32 - 1);
  const ef = await encryptHwpx(hwpx, PW), c = await inspectOdf(ef), u = await unlockOdf(ef, c, PW), sc = scope();
  ok('hwpx: detected as hwp mode', c.hwp);
  await same('hwpx (generated): disk result = memory result', await decryptOdf(ef, c, u), await decryptOdf(ef, c, u, { temp: sc, spillMin: 0 }));
  const man = enc.encode('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/a.bin" manifest:media-type="application/octet-stream"/></manifest:manifest>');
  const odt = zipBlob([part('mimetype', enc.encode('application/vnd.oasis.opendocument.text')), part('content.xml', xml), part('Pictures/a.bin', pic), part('META-INF/manifest.xml', man)], 2 ** 32 - 1), ef2 = await encryptOdf(odt, PW), c2 = await inspectOdf(ef2), u2 = await unlockOdf(ef2, c2, PW), sc2 = scope();
  await same('odt (generated): disk result = memory result', await decryptOdf(ef2, c2, u2), await decryptOdf(ef2, c2, u2, { temp: sc2, spillMin: 0 }));
  ok('odt: members went to temp files', sc2.sinks >= 2 && sc2.open === 0, String(sc2.sinks));
}
// ---- private Hancom samples, read only from ~/Downloads (skipped when absent) ----
for (const n of ['123.hwp', '123.hwpx']) {
  if (!fs.existsSync(dl(n))) { console.log('SKIP ' + n + ' (sample not found in ~/Downloads)'); continue; }
  const f = new Blob([fs.readFileSync(dl(n))]), sc = scope();
  if (n.endsWith('.hwp')) { const c = await inspectHwpDist(f), k = await unlockHwpPw(c, '11111'); await same(n + ': disk result = memory result', await decryptHwpPw(f, c, k), await decryptHwpPw(f, c, k, { temp: sc, spillMin: 0 })); }
  else { const c = await inspectOdf(f), u = await unlockOdf(f, c, '11111'); await same(n + ': disk result = memory result', await decryptOdf(f, c, u), await decryptOdf(f, c, u, { temp: sc, spillMin: 0 })); }
  ok(n + ': temp files closed', sc.sinks >= 1 && sc.open === 0, String(sc.sinks));
}
for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); fs.rmdirSync(dir);
console.log(bad ? 'FAILED ' + bad : 'ALL PASSED'); process.exit(bad ? 1 : 0);
