// Node test for password-protected / distribution HWP and HWPX (odf.mjs hwp mode, hwp-dist.mjs, cfb-write.mjs).
// The user's Hancom Office samples are private and are read from ~/Downloads (never copied into the repo); every sample test is skipped
// politely when the file is absent. Samples: 123.hwpx / 123.hwp (text "123", password 11111; the .hwp password format is NOT supported),
// 1234.hwp / 1234.hwpx (distribution documents, text "1234", password 11111). Run: node visual-viewers/password/tests/hwp-password.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectOdf, unlockOdf, decryptOdf, encryptHwpx } from '../odf.mjs';
import { inspectHwpDist, checkDistPassword, decryptHwpDist } from '../hwp-dist.mjs';
import { writeCfb } from '../cfb-write.mjs';
import { openCfb } from '../../office-region/cfb-range.mjs';
import { readCentralDirectory, readZipRange, u16 } from '../../office-region/zip-core.mjs';
import { inflate } from '../../office-region/flate.mjs';
import { readHwp } from '../../rebuild/hwp/hwp-reader.mjs';
import { remember } from '../unlocked.mjs';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const skip = n => console.log('SKIP ' + n + ' (sample not found in ~/Downloads)');
const dl = n => path.join(os.homedir(), 'Downloads', n), load = n => fs.existsSync(dl(n)) ? new Blob([fs.readFileSync(dl(n))]) : null;
async function zipText(blob, name) {
  const cd = await readCentralDirectory(blob), e = cd.entries.find(x => x.name === name); if (!e) return null;
  const l = await readZipRange(blob, e.lho, 30), s = e.lho + 30 + u16(l, 26) + u16(l, 28), raw = new Uint8Array(await blob.slice(s, s + e.csize).arrayBuffer());
  return new TextDecoder().decode(e.method === 8 ? await inflate(raw, { raw: true }) : raw);
}
const texts = x => [...x.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map(m => m[1]).join('');
// ---- synthetic CFB with storages (no private data needed)
{
  const b = await writeCfb([{ name: 'A', data: new Uint8Array([1, 2, 3]) }, { name: 'Dir/B', data: new Uint8Array(5000).fill(7) }, { name: 'Dir/Sub/C', data: new Uint8Array([9]) }]);
  const c = await openCfb(b), dir = await c.lookup(c.root, 'Dir'), sub = dir && await c.lookup(dir, 'Sub'), cc = sub && await c.lookup(sub, 'C'), bb = dir && await c.lookup(dir, 'B');
  ok('CFB writer: nested storages and streams are found', dir?.type === 1 && sub?.type === 1 && cc?.size === 1 && bb?.size === 5000 && (await c.lookup(c.root, 'A'))?.size === 3);
}
// ---- HWPX with a user password
const hx = load('123.hwpx');
if (!hx) skip('123.hwpx'); else {
  const c = await inspectOdf(hx);
  ok('123.hwpx: detected as encrypted HWPX (odf: prefix, hwp+zip, not a distribution document)', !!c && c.hwp && !c.distribution && c.enc.size >= 3);
  ok('123.hwpx: wrong password rejected', (await unlockOdf(hx, c, '1111')) === null && (await unlockOdf(hx, c, '')) === null && (await unlockOdf(hx, c, '111111')) === null);
  const u = await unlockOdf(hx, c, '11111'); ok('123.hwpx: right password accepted (checksum sha256-1k of the inflated part)', !!u);
  const plain = await decryptOdf(hx, c, u), sec = await zipText(plain, 'Contents/section0.xml');
  ok('123.hwpx: decrypted section text is exactly "123"', texts(sec || '') === '123', JSON.stringify(texts(sec || '')));
  ok('123.hwpx: decrypted package is plain', (await inspectOdf(plain)) === null && (await zipText(plain, 'Contents/header.xml'))?.includes('hh:head'));
  const pw2 = 'new pässword';
  const re = await encryptHwpx(plain, pw2), c2 = await inspectOdf(re);
  ok('re-encrypted HWPX: listed as encrypted, fresh salt/IV, header.xml & section0.xml protected', !!c2 && c2.hwp && c2.enc.has('Contents/header.xml') && c2.enc.has('Contents/section0.xml') && !c2.enc.has('Contents/content.hpf') && !c2.enc.has('mimetype'));
  const ivs = new Set([...c2.enc.values()].map(p => p.iv.join())); ok('re-encrypted HWPX: every part has its own IV', ivs.size === c2.enc.size);
  ok('re-encrypted HWPX: wrong password rejected, new password accepted', (await unlockOdf(re, c2, '11111')) === null && !!(await unlockOdf(re, c2, pw2)));
  const back = await decryptOdf(re, c2, { password: pw2 }); ok('re-encrypted HWPX: decrypts back to text "123"', texts((await zipText(back, 'Contents/section0.xml')) || '') === '123');
  const again = await encryptHwpx(plain, pw2), c3 = await inspectOdf(again); ok('re-encrypt twice: different salt each time', c3.enc.get('Contents/header.xml').salt.join() !== c2.enc.get('Contents/header.xml').salt.join());
  const cut = hx.slice(0, Math.floor(hx.size * 0.6)); let msg = 'none'; try { const cc = await inspectOdf(cut); msg = cc ? 'detected' : 'null'; } catch (e) { msg = e.code || e.message; }
  ok('truncated HWPX: no crash, not offered as protected', msg === 'null' || msg === 'corrupt', msg);
}
// ---- HWP 5 password format (documented as unsupported)
const hp = load('123.hwp');
if (!hp) skip('123.hwp'); else { const c = await inspectHwpDist(hp); ok('123.hwp: password-protected HWP 5 is recognised (and reported as unsupported)', c?.kind === 'password'); }
// ---- HWP 5 distribution document
const dh = load('1234.hwp');
if (!dh) skip('1234.hwp'); else {
  const c = await inspectHwpDist(dh);
  ok('1234.hwp: detected as distribution document', c?.kind === 'dist' && c.rec.hash.length === 40);
  ok('1234.hwp: stored SHA-1 equals SHA-1("11111")', c.rec.hash === '7B21848AC9AF35BE0DDB2D6B9FC3851934DB8420');
  ok('1234.hwp: password check accepts 11111 only', (await checkDistPassword(c, '11111')) && !(await checkDistPassword(c, '1111')) && !(await checkDistPassword(c, '')) && !(await checkDistPassword(c, '111111')));
  ok('1234.hwp: copy and print restrictions are read from the document', c.copyBlocked && c.printBlocked, 'flags 0x' + c.rec.flags.toString(16));
  const plain = await decryptHwpDist(dh, c);
  const m = await readHwp(plain); ok('1234.hwp: opens without a password, text is exactly "1234"', m.sections[0].blocks.map(b => b.runs.map(r => r.s || '').join('')).join('|') === '1234');
  ok('1234.hwp: result is no longer a distribution document', (await inspectHwpDist(plain)) === null);
  let code = ''; try { await readHwp(dh); } catch (e) { code = e.code + ':' + e.message; }
  ok('1234.hwp: the editing reader refuses the locked original with the friendly note', code === 'protected:This is a distribution document. Enter its password to edit it.', code);
  remember(dh, plain); const m2 = await readHwp(dh); ok('1234.hwp: after the right password the editing reader reads the unlocked copy', m2.sections[0].blocks[0].runs[0].s === '1234' && m2.warnings.some(w => /distribution/.test(w)));
  const cut = dh.slice(0, 6000); let r = 'none'; try { const cc = await inspectHwpDist(cut); r = cc ? 'detected' : 'null'; } catch (e) { r = e.code || 'threw'; } ok('truncated HWP: friendly outcome, no crash', ['null', 'corrupt', 'threw'].includes(r), r);
}
// ---- HWPX distribution document
const dx = load('1234.hwpx');
if (!dx) skip('1234.hwpx'); else {
  const c = await inspectOdf(dx);
  ok('1234.hwpx: recognised as a Hancom distribution document (hpf:distribution="1")', !!c && c.distribution);
  ok('1234.hwpx: typing 11111 does NOT decrypt it (the distribution key is not the password; not publicly documented)', (await unlockOdf(dx, c, '11111')) === null);
}
process.exit(bad ? 1 : 0);
