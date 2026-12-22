// Node test: table-driven DES vs published known answers, the old bit-array reference, and node:crypto (if it offers des-ecb).
// Run: node visual-viewers/password/tests/des-fast.test.mjs   (set BENCH=1 for the old-vs-new speed table)
import crypto from 'node:crypto';
import { desEcbEncrypt, desEcbDecrypt } from '../des.mjs';
import * as ref from './des-bitwise-ref.mjs';
let bad = 0, n = 0; const ok = (m, v, i = '') => { n++; if (!v) bad++; if (!v || process.env.VERBOSE) console.log((v ? 'PASS ' : 'FAIL ') + m, i); };
const hex = u => Buffer.from(u).toString('hex'), unhex = s => new Uint8Array(Buffer.from(s, 'hex'));
// [key, plaintext, ciphertext]: FIPS 81 / NBS SP 500-20 style variable-plaintext, variable-key and permutation vectors
const V = [['133457799bbcdff1', '0123456789abcdef', '85e813540f0ab405'], ['0101010101010101', '8000000000000000', '95f8a5e5dd31d900'], ['0101010101010101', '4000000000000000', 'dd7f121ca5015619'],
  ['0101010101010101', '2000000000000000', '2e8653104f3834ea'], ['8001010101010101', '0000000000000000', '95a8d72813daa94d'], ['0123456789abcdef', '1111111111111111', '17668dfc7292532d'],
  ['0e329232ea6d0d73', '8787878787878787', '0000000000000000'], ['7ca110454a1a6e57', '01a1d6d039776742', '690f5b0d9a26939b'], ['0113b970fd34f2ce', '059b5e0851cf143a', '86a560f10ec6d85b'],
  ['0000000000000000', '0000000000000000', '8ca64de9c1b123a7'], ['ffffffffffffffff', 'ffffffffffffffff', '7359b2163e4edc58']];
for (const [k, p, c] of V) { ok('encrypt ' + k + '/' + p, hex(desEcbEncrypt(unhex(k), unhex(p))) === c); ok('decrypt ' + k + '/' + c, hex(desEcbDecrypt(unhex(k), unhex(c))) === p); }
// key cache must not mix keys; multi-block, partial tail, in-place and separate output
const k1 = unhex('133457799bbcdff1'), k2 = unhex('0e329232ea6d0d73'), d = new Uint8Array(crypto.randomBytes(1 << 20));
const e1 = desEcbEncrypt(k1, d), e2 = desEcbEncrypt(k2, d), e1b = desEcbEncrypt(k1, d);
ok('key switch + cache', hex(e1) === hex(e1b) && hex(e1) !== hex(e2));
ok('round trip 1 MiB', Buffer.compare(desEcbDecrypt(k1, e1), d) === 0);
const tail = new Uint8Array(21).map((_, i) => i * 7); ok('partial tail copied unchanged', hex(desEcbEncrypt(k1, tail).subarray(16)) === hex(tail.subarray(16)));
const buf = e1.slice(); desEcbDecrypt(k1, buf, buf); ok('in-place decrypt', Buffer.compare(buf, d) === 0);
ok('bad key length throws', (() => { try { desEcbEncrypt(new Uint8Array(7), d); } catch { return true; } })());
ok('matches old bit-array impl on 1 MiB (enc+dec)', Buffer.compare(e1, ref.desEcbEncrypt(k1, d)) === 0 && Buffer.compare(desEcbDecrypt(k2, d), ref.desEcbDecrypt(k2, d)) === 0);
let nodeDes = true;
try { const c = crypto.createCipheriv('des-ecb', k1, null); c.setAutoPadding(false); const o = Buffer.concat([c.update(d), c.final()]); ok('matches node:crypto des-ecb on 1 MiB', Buffer.compare(o, e1) === 0); } catch (e) { nodeDes = false; console.log('SKIP node:crypto des-ecb (' + e.message.split('\n')[0] + ')'); }
if (process.env.BENCH) {
  const big = new Uint8Array(crypto.randomBytes(8 << 20)), t = (f) => { const s = performance.now(); f(); return (performance.now() - s) / 1000; };
  const tn = t(() => desEcbDecrypt(k1, big)), to = t(() => ref.desEcbDecrypt(k1, big));
  console.log(`8 MiB decrypt: old ${(8 / to).toFixed(2)} MiB/s (${to.toFixed(2)} s), new ${(8 / tn).toFixed(1)} MiB/s (${tn.toFixed(3)} s), x${(to / tn).toFixed(0)}`);
}
console.log(bad ? 'FAILED ' + bad + '/' + n : 'ALL PASS ' + n + (nodeDes ? '' : ' (node:crypto skipped)')); process.exit(bad ? 1 : 0);
