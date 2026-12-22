// Node unit tests for the password-document ciphers and containers (visual-viewers/password/*).
// Run: node test-password-docs.mjs [FIXTURE_DIR]   (FIXTURE_DIR from tools/gen-password-fixtures-lo.py enables the LibreOffice-made xls/doc/odt checks)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as c from './visual-viewers/password/crypto.mjs?v=ea39d5cf';
import { inspectOoxml, deriveKey, decryptPackage } from './visual-viewers/password/ooxml.mjs?v=327ebc30';
import { encryptOoxml } from './visual-viewers/password/ooxml-write.mjs?v=5c5786cf';
import { encryptStandard } from './tools/gen-password-fixtures.mjs';
import { inspectZip, unlockZip, decryptZip, encryptZipAes } from './visual-viewers/password/zip.mjs?v=b0dafd27';
import { inspectOdf, unlockOdf, decryptOdf, encryptOdf } from './visual-viewers/password/odf.mjs?v=f50bbabf';
import { inspectLegacy, unlockLegacy, decryptLegacy } from './visual-viewers/password/legacy.mjs?v=1aafb6b9';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const hex = u => Buffer.from(u).toString('hex'), fromHex = s => Uint8Array.from(s.match(/../g) || [], x => parseInt(x, 16)), same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// --- known vectors ---
ok('MD5 "" (RFC 1321)', hex(c.md5(new Uint8Array(0))) === 'd41d8cd98f00b204e9800998ecf8427e');
ok('MD5 "abc"', hex(c.md5(c.utf8('abc'))) === '900150983cd24fb0d6963f7d28e17f72');
ok('MD5 80 digits', hex(c.md5(c.utf8('1234567890'.repeat(8)))) === '57edf4a22be3c955ac49da2e2107b67a');
ok('RC4 Key/Plaintext', hex(new c.RC4(c.utf8('Key')).apply(c.utf8('Plaintext'))) === 'bbf316e8d940af0ad3');
const pt = fromHex('00112233445566778899aabbccddeeff');
for (const [k, e] of [['000102030405060708090a0b0c0d0e0f', '69c4e0d86a7b0430d8cdb78070b4c55a'], ['000102030405060708090a0b0c0d0e0f1011121314151617', 'dda97ca4864cdfe06eaf70a0ec0d7191'], ['000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f', '8ea2b7ca516745bfeafc49904b496089']]) {
  const a = new c.AES(fromHex(k)), o = new Uint8Array(16), d = new Uint8Array(16); a.encryptBlock(pt, 0, o, 0); a.decryptBlock(o, 0, d, 0);
  ok(`AES-${k.length * 4} FIPS-197 encrypt+decrypt`, hex(o) === e && same(d, pt));
}
ok('AES-CBC NIST SP800-38A F.2.1', hex(c.aesCbcEncrypt(fromHex('2b7e151628aed2a6abf7158809cf4f3c'), fromHex('000102030405060708090a0b0c0d0e0f'), fromHex('6bc1bee22e409f96e93d7e117393172a'))) === '7649abac8119b246cee98e9b12e9197d');
ok('AES-ECB NIST SP800-38A F.1.1', hex(c.aesEcbEncrypt(fromHex('2b7e151628aed2a6abf7158809cf4f3c'), fromHex('6bc1bee22e409f96e93d7e117393172a'))) === '3ad77bb40d7a3660a89ecaf32466ef97');
ok('PBKDF2-HMAC-SHA1 RFC 6070 (2 iterations)', hex(await c.pbkdf2('sha1', c.utf8('password'), c.utf8('salt'), 2, 20)) === 'ea6c014dc72d6f8ccd1ed92ace1d41f0d8de8957');
ok('PBKDF2-HMAC-SHA256 (1 iteration, RFC 7914 style)', hex(await c.pbkdf2('sha256', c.utf8('password'), c.utf8('salt'), 1, 32)) === '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b');
ok('SHA-512 "abc"', hex(await c.hash('sha512', c.utf8('abc'))).startsWith('ddaf35a193617aba'));
// --- OOXML agile + standard (random package bytes: the cipher does not care about content) ---
const pkg = crypto.getRandomValues(new Uint8Array(60000)), PW = 'p@ss wörd';
for (const [name, enc] of [['agile', () => encryptOoxml(pkg, PW, { spin: 20000 })], ['standard', () => encryptStandard(pkg, PW)]]) {
  const f = await enc(), ctx = await inspectOoxml(f);
  ok(`OOXML ${name}: detected`, ctx?.info.kind === name);
  ok(`OOXML ${name}: wrong password rejected`, (await deriveKey(ctx.info, 'nope')) === null);
  const key = await deriveKey(ctx.info, PW); ok(`OOXML ${name}: right password`, !!key);
  const out = new Uint8Array(await (await decryptPackage(f, ctx, key)).arrayBuffer()); ok(`OOXML ${name}: round trip ${out.length} bytes`, same(out, pkg));
  const cut = f.slice(0, f.size - 3000), cc = await inspectOoxml(cut).catch(() => null);
  let threw = false; try { if (cc) await decryptPackage(cut, cc, key); } catch (e) { threw = true; } ok(`OOXML ${name}: truncated file -> friendly failure, not garbage`, !cc || threw);
}
// --- ZIP: ZipCrypto from the real `zip` tool, WinZip AES from our writer (+ independent check of the AES layout with node:crypto) ---
const tmp = fs.mkdtempSync('/tmp/hmp-pwtest-'); const txt = 'HMP-ZIP-SECRET '.repeat(300);
try {
  fs.writeFileSync(`${tmp}/a.txt`, txt); execFileSync('zip', ['-q', '-P', 'pw-1', `${tmp}/zc.zip`, 'a.txt'], { cwd: tmp });
  const zf = new Blob([fs.readFileSync(`${tmp}/zc.zip`)]), zctx = await inspectZip(zf); ok('ZipCrypto: detected', !!zctx);
  ok('ZipCrypto: wrong password rejected', (await unlockZip(zf, zctx, 'bad')) === null);
  const zu = await unlockZip(zf, zctx, 'pw-1'); ok('ZipCrypto: right password', !!zu);
  fs.writeFileSync(`${tmp}/dec.zip`, Buffer.from(await (await decryptZip(zf, zctx, zu)).arrayBuffer()));
  ok('ZipCrypto: rebuilt archive is plain and valid (unzip -t, content)', execFileSync('unzip', ['-p', `${tmp}/dec.zip`, 'a.txt']).toString() === txt);
} catch (e) { ok('ZipCrypto tests', false, String(e)); }
const aesz = await encryptZipAes([{ name: 'a.txt', data: c.utf8(txt) }], 'new pw'), az = await inspectZip(aesz);
ok('WinZip AES-256: detected', !!az); ok('WinZip AES-256: wrong password rejected', (await unlockZip(aesz, az, 'bad')) === null);
const au = await unlockZip(aesz, az, 'new pw'); ok('WinZip AES-256: right password', !!au);
{ // independent decrypt with node:crypto (AES-256-CTR with little-endian counter built by hand + PBKDF2 from node:crypto)
  const nc = await import('node:crypto'), b = new Uint8Array(await aesz.arrayBuffer()), start = 30 + 5 + 11, salt = b.subarray(start, start + 16), km = nc.pbkdf2Sync('new pw', salt, 1000, 66, 'sha1');
  const ct = b.subarray(start + 18, start + 18 + (az.prot[0].csize - 28)), out = Buffer.alloc(ct.length); const key = km.subarray(0, 32);
  for (let i = 0; i < ct.length; i += 16) { const ctr = Buffer.alloc(16); ctr.writeUIntLE(i / 16 + 1, 0, 6); const ks = nc.createCipheriv('aes-256-ecb', key, null).setAutoPadding(false).update(ctr); for (let j = 0; j < 16 && i + j < ct.length; j++) out[i + j] = ct[i + j] ^ ks[j]; }
  const { inflate } = await import('./visual-viewers/office-region/flate.mjs?v=7806cbf2'); ok('WinZip AES-256: independent node:crypto decrypt matches', Buffer.from(await inflate(new Uint8Array(out), { raw: true })).toString() === txt && km[64] === b[start + 16]);
}
const zout = await decryptZip(aesz, az, au); ok('WinZip AES-256: rebuilt archive readable', !!(await inspectZip(zout) === null) && zout.size > 0);
// --- LibreOffice-made fixtures (optional) ---
const dir = process.argv[2];
if (dir && fs.existsSync(`${dir}/enc.odt`)) {
  const f = new Blob([fs.readFileSync(`${dir}/enc.odt`)]), ctx = await inspectOdf(f); ok('ODF (LibreOffice-made): detected', !!ctx);
  ok('ODF: wrong password rejected', (await unlockOdf(f, ctx, 'bad')) === null);
  const u = await unlockOdf(f, ctx, 's3cret!'); ok('ODF: right password', !!u);
  const plain = await decryptOdf(f, ctx, u); ok('ODF: decrypted package has no encryption left', (await inspectOdf(plain)) === null);
  const e2 = await encryptOdf(plain, 'new-pw'), c2 = await inspectOdf(e2); ok('ODF: re-encrypt round trip', !!(await unlockOdf(e2, c2, 'new-pw')) && (await unlockOdf(e2, c2, 'x')) === null);
  fs.writeFileSync(`${dir}/ours-dec.odt`, Buffer.from(await plain.arrayBuffer())); fs.writeFileSync(`${dir}/ours-enc.odt`, Buffer.from(await e2.arrayBuffer()));
}
for (const n of ['xls', 'doc']) if (dir && fs.existsSync(`${dir}/enc.${n}`)) {
  const f = new Blob([fs.readFileSync(`${dir}/enc.${n}`)]), ctx = await inspectLegacy(f); ok(`.${n} RC4 (LibreOffice-made): detected`, ctx?.app === n);
  ok(`.${n}: wrong password rejected`, (await unlockLegacy(ctx, 'bad')) === null);
  const u = await unlockLegacy(ctx, 's3cret!'); ok(`.${n}: right password`, !!u);
  const out = await decryptLegacy(f, ctx, u); fs.writeFileSync(`${dir}/ours-dec.${n}`, Buffer.from(await out.arrayBuffer())); ok(`.${n}: decrypted copy no longer detected as protected`, (await inspectLegacy(out)) === null);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
