// Node test for password-protected / distribution HWP and HWPX (odf.mjs hwp mode, hwp-dist.mjs, cfb-write.mjs).
// The user's Hancom Office samples are private and are read from ~/Downloads (never copied into the repo); every sample test is skipped
// politely when the file is absent. Samples: 123.hwpx / 123.hwp (text "123", password 11111; the .hwp password format is NOT supported),
// 1234.hwp / 1234.hwpx (distribution documents, text "1234", password 11111). Run: node visual-viewers/password/tests/hwp-password.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectOdf, unlockOdf, decryptOdf, encryptHwpx } from '../odf.mjs';
import { inspectHwpDist, checkDistPassword, decryptHwpDist, buildHwpDist, parseDistRecord } from '../hwp-dist.mjs';
import { aesEcbDecrypt } from '../crypto.mjs';
import { tidyDeflate } from '../deflate-end.mjs';
import { buildHwp } from '../../rebuild/tests/make-hwp.mjs';
import * as hwpRebuild from '../../rebuild/hwp/hwp-rebuild.mjs';
import { writeCfb } from '../cfb-write.mjs';
import { openCfb } from '../../office-region/cfb-range.mjs';
import { readCentralDirectory, readZipRange, u16 } from '../../office-region/zip-core.mjs';
import { inflate } from '../../office-region/flate.mjs';
import { readHwp, records } from '../../rebuild/hwp/hwp-reader.mjs';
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
// ---- SAVING a distribution document (synthetic document: no private data) -----------------------------------------------------------
async function streamsOf(blob) {
  const c = await openCfb(blob), out = new Map();
  const walk = async (par, pre) => { for await (const e of c.children(par)) { if (e.type === 1) await walk(e, pre + e.name + '/'); else { const p = []; for await (const x of c.bytes(e)) p.push(x.slice()); out.set(pre + e.name, Buffer.concat(p)); } } };
  await walk(c.root, ''); return out;
}
const textOf = m => m.paras.map(hwpRebuild.textOf).join('|');
for (const compress of [true, false]) {
  const tag = compress ? 'compressed' : 'uncompressed';
  const src = new Blob([buildHwp({ compress, fonts: ['A', 'B'], faceCounts: [2, 0, 0, 0, 0, 0, 0], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0 }], sections: [[{ secd: true, text: 'secret alpha text', shapes: [[0, 0]] }, { text: 'second paragraph' }]] })]);
  const m = await hwpRebuild.load(src);
  hwpRebuild.applyEdits(m, [{ id: '0:0', text: 'secret BETA text' }, { id: '0:1', fmt: [{ s: 0, e: 6, d: { bold: true, font: 'NewFont', color: '#ff0000' } }] }]);
  const plainOut = (await hwpRebuild.saveChunks(m, { format: 'hwp' }).next()).value;
  const mp = await readHwp(plainOut);
  ok(`${tag}: plain .hwp save: edited text and new formatting are read back`, textOf(mp) === 'secret BETA text|second paragraph' && mp.paras[1].runs[0].s === 'second' && mp.charShapes.at(-1).bold && mp.charShapes.at(-1).color === '#ff0000' && mp.fontLangs[0].includes('NewFont'));
  const sa = await streamsOf(src), sb = await streamsOf(plainOut);
  ok(`${tag}: plain .hwp save: untouched streams are copied byte for byte (FileHeader)`, Buffer.compare(sa.get('FileHeader'), sb.get('FileHeader')) === 0);
  const dist = await buildHwpDist(plainOut, { password: 'pä55', copyBlock: true, printBlock: false });
  const dc = await inspectHwpDist(dist);
  ok(`${tag}: distribution save: recognised, flags read back as chosen (copy blocked, print allowed)`, dc?.kind === 'dist' && dc.copyBlocked && !dc.printBlocked, 'flags 0x' + dc?.rec.flags.toString(16));
  ok(`${tag}: distribution save: the new password lifts the lock, others do not`, await checkDistPassword(dc, 'pä55') && !(await checkDistPassword(dc, 'pa55')) && !(await checkDistPassword(dc, '')));
  const sd = await streamsOf(dist), raw = Buffer.from(await dist.arrayBuffer());
  ok(`${tag}: distribution save: FileHeader bit 2 set, compression flag kept`, (sd.get('FileHeader')[36] & 4) === 4 && (sd.get('FileHeader')[36] & 1) === (compress ? 1 : 0));
  ok(`${tag}: distribution save: ViewText/Section0 replaces the body, BodyText/Section0 is only a notice`, sd.has('ViewText/Section0') && sd.has('BodyText/Section0') && sd.get('ViewText/Section0').length > 260 && (sd.get('ViewText/Section0').length - 260) % 16 === 0);
  ok(`${tag}: distribution save: the text is not readable in the file (neither stream nor preview)`, !raw.includes(Buffer.from('BETA', 'utf16le')) && !raw.includes(Buffer.from('second', 'utf16le')) && !sd.has('PrvImage'));
  const back = await decryptHwpDist(dist, dc), mb = await readHwp(back);
  ok(`${tag}: distribution save: opens without a password and shows the edited text`, textOf(mb) === 'secret BETA text|second paragraph');
  const again = await buildHwpDist(plainOut, { password: 'pä55', copyBlock: true, printBlock: false }), sg = await streamsOf(again);
  ok(`${tag}: distribution save: every save uses a fresh random seed`, Buffer.compare(sd.get('ViewText/Section0').subarray(4, 8), sg.get('ViewText/Section0').subarray(4, 8)) !== 0);
  const both = await buildHwpDist(plainOut, { password: 'x', copyBlock: true, printBlock: true }), nei = await buildHwpDist(plainOut, { password: 'x', copyBlock: false, printBlock: false });
  const fl = async b => { const c = await inspectHwpDist(b); return [c.copyBlocked, c.printBlocked, c.rec.flags & 0x8000]; };
  ok(`${tag}: distribution save: all four copy/print combinations read back`, JSON.stringify([await fl(both), await fl(nei)]) === JSON.stringify([[true, true, 0x8000], [false, false, 0x8000]]));
  const kept = await buildHwpDist(plainOut, { password: 'x', copyBlock: false, printBlock: true, baseFlags: 0x8003 }); ok(`${tag}: distribution save: unknown flag bits of the original are kept`, (await inspectHwpDist(kept)).rec.flags === 0x8002);
  let msg = ''; try { await buildHwpDist(plainOut, { password: '' }); } catch (e) { msg = e.code; } ok(`${tag}: distribution save: an empty password is refused`, msg === 'need-password');
  msg = ''; try { await buildHwpDist(dist, { password: 'x' }); } catch (e) { msg = e.code; } ok(`${tag}: distribution save: an already protected file is refused, not double-wrapped`, msg === 'unsupported');
}
// ---- the real distribution sample: unlock, edit, save again as a distribution document, compare with Hancom's own layout
if (!dh) skip('1234.hwp (save as distribution)'); else {
  const c = await inspectHwpDist(dh), plain = await decryptHwpDist(dh, c), file = new File([plain], '1234.hwp');
  const { rememberDist } = await import('../unlocked.mjs'); rememberDist(file, { copyBlock: c.copyBlocked, printBlock: c.printBlocked, flags: c.rec.flags });
  const m = await hwpRebuild.load(file);
  ok('1234.hwp: unlocked model knows it was a distribution document with its flags', m.dist?.copyBlock && m.dist?.printBlock && m.dist.flags === c.rec.flags && hwpRebuild.formatList(m)[0].value === 'hwp');
  const same = await buildHwpDist(plain, { password: '11111', copyBlock: c.copyBlocked, printBlock: c.printBlocked, baseFlags: c.rec.flags });
  // structural comparison: same content, same password and flags as Hancom's file
  const A = await streamsOf(dh), B = await streamsOf(same);
  const names = x => [...x.keys()].sort().join(',');
  ok('compare: same streams as Hancom, except PrvImage (not written: it would show the page)', names(A).replace('PrvImage,', '') === names(B), names(A) + ' vs ' + names(B));
  ok('compare: FileHeader identical', Buffer.compare(A.get('FileHeader'), B.get('FileHeader')) === 0);
  ok('compare: DocInfo identical (not encrypted, ends with CRC-32 + size)', Buffer.compare(A.get('DocInfo'), B.get('DocInfo')) === 0);
  const dec = async (S, n) => { const d = new Uint8Array(S.get(n)), r = parseDistRecord(d), body = d.subarray(260), o = new Uint8Array(body.length); aesEcbDecrypt(r.keyBytes.slice(0, 16), body, o); return { head: d.subarray(0, 4), rec: r, pl: o, seed: d.subarray(4, 8) }; };
  for (const n of ['ViewText/Section0', 'Scripts/DefaultJScript', 'Scripts/JScriptVersion']) {
    const a = await dec(A, n), b = await dec(B, n);
    ok(`compare: ${n}: record header, size, hash and flags equal`, Buffer.compare(a.head, b.head) === 0 && A.get(n).length === B.get(n).length && a.rec.hash === b.rec.hash && a.rec.flags === b.rec.flags);
    ok(`compare: ${n}: decrypted bytes identical (deflate, then CRC-32 and size, each 16-byte aligned)`, Buffer.compare(Buffer.from(a.pl), Buffer.from(b.pl)) === 0);
    ok(`compare: ${n}: our seed is new`, Buffer.compare(Buffer.from(a.seed), Buffer.from(b.seed)) !== 0);
  }
  const recs = async S => records(await (await import('../../office-region/flate.mjs')).inflate(await tidyDeflate((await dec(S, 'ViewText/Section0')).pl), { raw: true }));
  const sig = r => r.map(x => x.tag + '/' + x.level + '/' + x.d.length).join(' ');
  ok('compare: ViewText/Section0 record layout (tags, levels, sizes) identical', sig(await recs(A)) === sig(await recs(B)));
  const nb = async S => records(await (await import('../../office-region/flate.mjs')).inflate(await tidyDeflate(S.get('BodyText/Section0')), { raw: true }));
  const na = await nb(A), nn = await nb(B), strip = r => r.filter(x => x.tag !== 0x43).map(x => x.tag + '/' + x.level + '/' + x.d.length).join(' ');
  ok('compare: BodyText/Section0 notice has the same record layout (only its sentence differs)', strip(na) === strip(nn) && Buffer.compare(Buffer.from(na[0].d.subarray(4)), Buffer.from(nn[0].d.subarray(4))) === 0);
  // edit and save again as a distribution document with a NEW password
  hwpRebuild.applyEdits(m, [{ id: '0:0', text: '5678' }]);
  const out = (await hwpRebuild.saveChunks(m, { format: 'hwp' }).next()).value, again = await buildHwpDist(out, { password: '22222', copyBlock: true, printBlock: true, baseFlags: m.dist.flags });
  const ac = await inspectHwpDist(again);
  ok('1234.hwp edited -> distribution: locked, new password only, same flags as the original', ac?.kind === 'dist' && ac.rec.flags === c.rec.flags && await checkDistPassword(ac, '22222') && !(await checkDistPassword(ac, '11111')));
  ok('1234.hwp edited -> distribution: opens without a password and shows 5678', textOf(await readHwp(await decryptHwpDist(again, ac))) === '5678');
}
process.exit(bad ? 1 : 0);
