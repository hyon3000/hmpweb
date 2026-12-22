// Node test: DES, the HWP 5 password key derivation, and opening the user's private 123.hwp (password 11111, text "123") from ~/Downloads
// (never copied into the repo; the sample cases print SKIP when it is absent). Run: node visual-viewers/password/tests/hwp-pw-open.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { desEcbEncrypt, desEcbDecrypt } from '../des.mjs';
import { inspectHwpDist } from '../hwp-dist.mjs';
import { deriveKey, unlockHwpPw, decryptHwpPw } from '../hwp-pw.mjs';
import { readHwp } from '../../rebuild/hwp/hwp-reader.mjs';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const hex = u => Buffer.from(u).toString('hex'), unhex = s => new Uint8Array(Buffer.from(s, 'hex'));
// DES known answers (FIPS 81 / the classic worked example)
ok('DES encrypt known answer', hex(desEcbEncrypt(unhex('133457799bbcdff1'), unhex('0123456789abcdef'))) === '85e813540f0ab405');
ok('DES decrypt known answer', hex(desEcbDecrypt(unhex('133457799bbcdff1'), unhex('85e813540f0ab405'))) === '0123456789abcdef');
ok('DES weak-key vector (all zero)', hex(desEcbEncrypt(new Uint8Array(8), new Uint8Array(8))) === '8ca64de9c1b123a7');
const rnd = unhex('00112233445566778899aabbccddeeff'); ok('DES ECB round trip, 2 blocks', hex(desEcbDecrypt(unhex('0e329232ea6d0d73'), desEcbEncrypt(unhex('0e329232ea6d0d73'), rnd))) === hex(rnd));
// key derivation pinned on the sample ("11111"); an empty password gives the all-zero buffer key
ok('KDF "11111"', hex(deriveKey('11111')) === 'c431b180061001c4', hex(deriveKey('11111')));
ok('KDF empty', hex(deriveKey('')) === '0000000000000000');
const f = path.join(os.homedir(), 'Downloads', '123.hwp');
if (!fs.existsSync(f)) console.log('SKIP 123.hwp cases (sample not found in ~/Downloads)');
else {
  const file = new Blob([fs.readFileSync(f)]), ctx = await inspectHwpDist(file);
  ok('inspect: password HWP', ctx?.kind === 'password');
  ok('empty password rejected', await unlockHwpPw(ctx, '') === null);
  for (const w of ['1111', '111111', '11112', 'abc', '비밀번호']) ok('wrong password rejected: ' + w, await unlockHwpPw(ctx, w) === null);
  const key = await unlockHwpPw(ctx, '11111'); ok('right password accepted', !!key);
  const plain = await decryptHwpPw(file, ctx, key);
  const doc = await readHwp(plain), runs = doc.sections[0].blocks.filter(b => b.t === 'p').map(b => b.runs.map(r => r.s).join('')).join('|');
  ok('decrypted file opens in the HWP reader; its text is "123"', runs === '123', runs);
  ok('original is untouched and still flagged encrypted', (await inspectHwpDist(file))?.kind === 'password');
  ok('rebuilt file is no longer flagged encrypted', (await inspectHwpDist(plain)) === null);
}
console.log(bad ? 'FAILED ' + bad : 'ALL PASS'); process.exit(bad ? 1 : 0);
