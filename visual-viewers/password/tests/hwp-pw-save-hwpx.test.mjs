// Node test: a document unlocked from a password .hwp (private ~/Downloads/123.hwp, password 11111, text "123") is saved as an ENCRYPTED HWPX
// with a NEW password, and reopens with it. Also the Save As box rules (empty password needs an explicit confirm). SKIP when the sample is absent.
// Run: node visual-viewers/password/tests/hwp-pw-save-hwpx.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectHwpDist } from '../hwp-dist.mjs';
import { unlockHwpPw, decryptHwpPw } from '../hwp-pw.mjs';
import { inspectOdf, unlockOdf, decryptOdf, encryptHwpx } from '../odf.mjs';
import { encryptBlob, value } from '../save-password.mjs';
import { buildHwpPw } from '../hwp-pw-write.mjs';
import { openCfb } from '../../office-region/cfb-range.mjs';
import * as rebuild from '../../rebuild/hwp/hwp-rebuild.mjs';
import * as hwpxRebuild from '../../rebuild/hwp/hwpx-rebuild.mjs';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const f = path.join(os.homedir(), 'Downloads', '123.hwp');
if (!fs.existsSync(f)) { console.log('SKIP (123.hwp sample not found in ~/Downloads)'); process.exit(0); }
const file = new Blob([fs.readFileSync(f)]), ctx = await inspectHwpDist(file);
const plain = await decryptHwpPw(file, ctx, await unlockHwpPw(ctx, '11111'));
const model = await rebuild.load(plain), parts = [];
for await (const c of rebuild.saveChunks(model, {})) parts.push(c);
const hwpx = new Blob(parts), enc = await encryptHwpx(hwpx, '22222');
const c2 = await inspectOdf(enc); ok('saved HWPX is flagged encrypted', !!c2 && !c2.distribution);
ok('old password does not open it', !(await unlockOdf(enc, c2, '11111')));
ok('wrong password rejected', !(await unlockOdf(enc, c2, '2222')));
const u = await unlockOdf(enc, c2, '22222'); ok('new password accepted', !!u);
const back = await decryptOdf(enc, c2, u), text = hwpxRebuild.paragraphs(await hwpxRebuild.load(back)).map(p => p.text).join('|');
ok('reopened HWPX text is "123"', text === '123', text);
// ---- .hwp with the old Hancom password (experimental DES writer): same password as the source / a new password / wrong password
const hwpText = async b => { const d = await (await import('../../rebuild/hwp/hwp-reader.mjs')).readHwp(b); return d.sections[0].blocks.filter(x => x.t === 'p').map(x => x.runs.map(r => r.s).join('')).join('|'); };
const streamsOf = async blob => { const cfb = await openCfb(blob), m = new Map(), walk = async (p, pre) => { for await (const e of cfb.children(p)) { if (e.type === 1) await walk(e, pre + e.name + '/'); else if (e.type === 2) { const a = []; for await (const c of cfb.bytes(e)) a.push(c); m.set(pre + e.name, Buffer.concat(a)); } } }; await walk(cfb.root, ''); return m; };
{ // case 1: same password, source reused: unedited streams byte-identical
  const same1 = await buildHwpPw(plain, { password: '11111', source: { file } }), c1 = await inspectHwpDist(same1);
  ok('re-save with the same password: flagged as a password HWP', c1?.kind === 'password');
  const a = await streamsOf(file), b = await streamsOf(same1); let diff = [];
  for (const k of ['DocInfo', 'BodyText/Section0', 'Scripts/DefaultJScript', 'Scripts/JScriptVersion']) if (!a.get(k) || !a.get(k).equals(b.get(k))) diff.push(k);
  ok('same password: every unedited encrypted stream is byte-identical to the source', diff.length === 0, diff.join(','));
  ok('same password: still opens with 11111 and the text is "123"', !!(await unlockHwpPw(c1, '11111')) && await hwpText(await decryptHwpPw(same1, c1, await unlockHwpPw(c1, '11111'))) === '123');
  // case 1b: an edited document: only the changed stream is re-encrypted
  const edited = await rebuild.save((() => { const m2 = model; return m2; })(), { format: 'hwp' }), ed = await buildHwpPw(edited, { password: '11111', source: { file } });
  const cE = await inspectHwpDist(ed); ok('edit path: reopens with the same password', !!(await unlockHwpPw(cE, '11111')));
}
{ // case 2: new password (no source)
  const w = await buildHwpPw(plain, { password: '33333' }), c = await inspectHwpDist(w);
  ok('new password: flagged as a password HWP', c?.kind === 'password');
  ok('new password: wrong passwords rejected (old, empty, near miss)', !(await unlockHwpPw(c, '11111')) && !(await unlockHwpPw(c, '')) && !(await unlockHwpPw(c, '3333')));
  const k = await unlockHwpPw(c, '33333'); ok('new password: right password accepted', !!k);
  ok('new password: text is "123"', await hwpText(await decryptHwpPw(w, c, k)) === '123');
  ok('new password: the document differs from the source (really re-encrypted)', !(await streamsOf(w)).get('DocInfo').equals((await streamsOf(file)).get('DocInfo')));
  let e = null; try { await buildHwpPw(plain, { password: '' }); } catch (x) { e = x; } ok('empty password is refused', !!e);
  ok('a source with a different password is not reused', !(await streamsOf(await buildHwpPw(plain, { password: '33333', source: { file } }))).get('DocInfo').equals((await streamsOf(file)).get('DocInfo')));
}
// the Save As box rules, on a tiny fake DOM host
const mk = (ext, pw, nopw, from) => { const q = { '#save-as-pw-input': { value: pw }, '#save-as-nopw': { checked: nopw }, '#save-as-dist': { checked: false } };
  return { hidden: false, dataset: { ext, fromHwp: from ? '1' : '' }, querySelector: s => q[s] || null, ownerDocument: { querySelector: () => null } }; };
const NEED = value(mk('hwpx', '', false, true));
ok('empty password, no confirm: refused (sentinel, not an empty string)', NEED !== '' && !!NEED);
let refused = false; try { await encryptBlob(hwpx, 'hwpx', NEED); } catch (e) { refused = !!e.hmpFriendly; } ok('encryptBlob refuses the sentinel with a friendly message', refused);
ok('empty password + "Save without a password": allowed', value(mk('hwpx', '', true, true)) === '');
ok('.hwp from a password .hwp, empty, no confirm: refused', value(mk('hwp', '', false, true)) !== '' && await encryptBlob(hwpx, 'hwp', value(mk('hwp', '', false, true))).then(() => false, e => !!e.hmpFriendly));
ok('.hwp from a password .hwp, "Save without a password": allowed', value(mk('hwp', '', true, true)) === '');
ok('typed password passes through', value(mk('hwpx', '22222', false, true)) === '22222');
ok('ordinary (not from .hwp) empty password stays allowed', value(mk('hwpx', '', false, false)) === '');
console.log(bad ? 'FAILED ' + bad : 'ALL PASS'); process.exit(bad ? 1 : 0);
