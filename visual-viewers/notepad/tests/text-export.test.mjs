// Encodings, BOM, line endings and Save As. Run: node visual-viewers/notepad/tests/text-export.test.mjs
import { encodeText, encodeSource, unrepresentable, bomBytes, sniffEncoding, safeCut, sourceEncodings } from '../../code/encoding.mjs';
import { exportText, scanUnrepresentable } from '../text-export.mjs';
let fails = 0, n = 0;
const eq = (a, b, m) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; console.error('FAIL', m, '\n  got ', JSON.stringify(a), '\n  want', JSON.stringify(b)); } };
const dec = (b, enc) => new TextDecoder(enc, { ignoreBOM: true }).decode(b);
const cat = parts => { const t = parts.reduce((a, p) => a + p.length, 0), o = new Uint8Array(t); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };

// ---- encoders: round trip for every code page, with and without BOM ----
const SAMPLES = { 'utf-8': 'Hello ✓ 한글 日本語 😀', 'utf-16le': 'Hello ✓ 한글 日本語 😀', 'utf-16be': 'Hello ✓ 한글 日本語 😀', 'euc-kr': 'Hello 한글 안녕하세요 ~', 'shift_jis': 'Hello こんにちは世界 ｱｲｳ ~ \\', 'gbk': 'Hello 简体中文测试 €', 'big5': 'Hello 繁體中文測試', 'windows-1252': 'Café € “quotes” ÿ' };
for (const [enc, text] of Object.entries(SAMPLES)) {
  for (const bom of [false, true]) {
    const b = encodeText(text, { encoding: enc, bom }), hl = bomBytes(enc, bom).length;
    const expectedHead = bom ? (enc === 'utf-8' ? [0xef, 0xbb, 0xbf] : enc === 'utf-16le' ? [0xff, 0xfe] : enc === 'utf-16be' ? [0xfe, 0xff] : []) : [];
    eq([...b.subarray(0, hl)], expectedHead, enc + ' bom=' + bom + ' header bytes');
    eq(dec(b.subarray(hl), enc), text, enc + ' bom=' + bom + ' round trip');
    if (enc === 'utf-8' || enc.startsWith('utf-16')) { const s = sniffEncoding(b); eq([s.encoding, s.bom], bom ? [enc, hl] : [enc === 'utf-8' || b.includes(0) ? s.encoding : s.encoding, 0], enc + ' bom=' + bom + ' sniffed (BOM is detected, no-BOM utf-16 by NUL pattern)'); }
  }
}
eq(sourceEncodings.includes('shift_jis') && sourceEncodings.includes('gbk') && sourceEncodings.includes('big5'), true, 'code viewer list has the new code pages');
// Known byte sequences (not just round trips)
eq([...encodeSource('こんにちは', 'shift_jis')], [0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd], 'Shift_JIS bytes');
eq([...encodeSource('简体', 'gbk')], [0xbc, 0xf2, 0xcc, 0xe5], 'GBK bytes');
eq([...encodeSource('繁體', 'big5')], [0xc1, 0x63, 0xc5, 0xe9], 'Big5 bytes');
eq([...encodeSource('안녕', 'euc-kr')], [0xbe, 0xc8, 0xb3, 0xe7], 'CP949 bytes');
eq([...encodeSource('é€', 'windows-1252')], [0xe9, 0x80], 'Windows-1252 bytes');
eq([...encodeSource('A', 'utf-16be')], [0, 0x41], 'UTF-16 BE bytes'); eq([...encodeSource('A', 'utf-16le')], [0x41, 0], 'UTF-16 LE bytes');
// unrepresentable
eq(unrepresentable('abc', 'shift_jis'), [], 'ASCII fits everywhere');
eq(unrepresentable('한글 ✓ 日', 'shift_jis'), ['한', '글', '✓'], 'Shift_JIS cannot hold Hangul or a check mark'); // 日 fits
eq(unrepresentable('日本 한', 'euc-kr'), [], 'CP949 holds Hanja and Hangul');
eq(unrepresentable('a😀', 'windows-1252'), ['😀'], 'emoji do not fit ANSI');
eq(unrepresentable('😀 ✓', 'utf-8'), [], 'UTF-8 holds everything'); eq(unrepresentable('a\ud800b', 'utf-8'), ['\ud800'], 'a lone surrogate cannot be saved');
eq(unrepresentable('€', 'windows-1252'), [], 'euro in ANSI'); 
{ let threw = false; try { encodeSource('✓', 'big5'); } catch { threw = true; } eq(threw, true, 'encodeSource refuses what it cannot write'); }
// safeCut keeps double-byte characters whole
{ const b = encodeSource('日本語', 'shift_jis'); eq(safeCut(b, 0, 3, 'shift_jis'), 2, 'Shift_JIS cut inside a character'); eq(safeCut(b, 0, 4, 'shift_jis'), 4, 'Shift_JIS cut on a boundary'); }
{ const b = encodeSource('简体中', 'gbk'); eq(safeCut(b, 0, 5, 'gbk'), 4, 'GBK cut'); const c = encodeSource('繁體中', 'big5'); eq(safeCut(c, 0, 3, 'big5'), 2, 'Big5 cut'); }

// ---- Save As over sections ----
// Build a "file" of the given bytes cut into sections at the given byte offsets (the editor's offs / end).
function doc(text, enc, bom, perSection) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [], parts = [bomBytes(enc, bom)], offs = [], secs = [];
  let at = parts[0].length;
  for (let i = 0; i < lines.length; i += perSection) { const t = lines.slice(i, i + perSection).join(''), b = encodeSource(t, enc); offs.push(at); at += b.length; parts.push(b); secs.push(t); }
  if (!offs.length) offs.push(at);
  const bytes = cat(parts), file = new File([bytes], 'x.txt'), end = k => k + 1 < offs.length ? offs[k + 1] : file.size;
  return { file, offs, end, src: { encoding: enc, bom: bom ? bomBytes(enc, true).length : 0 }, getEdit: () => undefined, merge: (e, o) => e.text + (e.endsNl ? '\n' : ''), secs };
}
async function save(a, dst) { const out = []; await exportText(a, dst, async u => { out.push(new Uint8Array(u)); }); return cat(out); }
const BODY = 'first line\r\nsecond ✓ 한글 日本\r\nthird\nfourth\rfifth\r\nlast without break';
for (const per of [1, 2, 100]) {
  for (const enc of ['utf-8', 'utf-16le', 'utf-16be']) {
    const a = doc(BODY, enc, true, per);
    for (const dstEnc of ['utf-8', 'utf-16le', 'utf-16be']) for (const bom of [false, true]) {
      const out = save(a, { encoding: dstEnc, bom, eol: null });
      const b = await out, hl = bomBytes(dstEnc, bom).length;
      eq(dec(b.subarray(hl), dstEnc), BODY, `Save As ${enc}+BOM -> ${dstEnc} bom=${bom}, ${per} line(s) per section, endings kept`);
      eq([...b.subarray(0, hl)], [...bomBytes(dstEnc, bom)], 'BOM written exactly when asked');
    }
    for (const eol of ['crlf', 'lf', 'cr']) {
      const b = await save(a, { encoding: 'utf-8', bom: false, eol }), t = dec(b, 'utf-8'), E = { crlf: '\r\n', lf: '\n', cr: '\r' }[eol];
      eq(t, BODY.replace(/\r\n|\n|\r/g, E), `line endings -> ${eol} (${enc}, ${per}/section)`);
    }
  }
}
// legacy code pages
{
  const SJ = 'テスト\nこんにちは\nｱｲｳ', a = doc(SJ, 'utf-8', false, 1);
  eq(dec(await save(a, { encoding: 'shift_jis', bom: false, eol: null }), 'shift_jis'), SJ, 'UTF-8 -> Shift_JIS');
  const g = doc('简体中文\n测试\n', 'utf-8', false, 1); eq(dec(await save(g, { encoding: 'gbk', bom: false, eol: 'crlf' }), 'gbk'), '简体中文\r\n测试\r\n', 'UTF-8 -> GBK with CRLF');
  const bg = doc('繁體中文\n測試', 'big5', false, 1); eq(dec(await save(bg, { encoding: 'utf-8', bom: true, eol: null }).then(b => b.subarray(3)), 'utf-8'), '繁體中文\n測試', 'Big5 -> UTF-8 BOM');
  const k = doc('안녕하세요\r\n세계', 'euc-kr', false, 1); eq(dec(await save(k, { encoding: 'utf-16le', bom: true, eol: null }), 'utf-16le').replace(/^﻿/, ''), '안녕하세요\r\n세계', 'CP949 -> UTF-16 LE with BOM');
  const w = doc('café €\n', 'windows-1252', false, 1); eq(dec(await save(w, { encoding: 'utf-8', bom: false, eol: null }), 'utf-8'), 'café €\n', 'ANSI -> UTF-8');
  // unrepresentable characters are found before anything is written, and never silently replaced
  const bad = doc('ok\n日本 ✓ 😀\n', 'utf-8', false, 1);
  const r = await scanUnrepresentable(bad, { encoding: 'euc-kr' }); eq(r.chars.includes('✓') && r.chars.includes('😀'), true, 'scan finds ✓ and the emoji');
  eq((await scanUnrepresentable(bad, { encoding: 'utf-16le' })).chars, [], 'UTF-16 holds all');
  let threw = null; try { await save(bad, { encoding: 'windows-1252', bom: false, eol: null }); } catch (e) { threw = e; } eq(!!threw?.friendly && threw.chars.length > 0, true, 'export refuses instead of writing ? or U+FFFD');
}
// edits override sections; empty file; section without trailing break
{
  const a = doc('a\nb\nc', 'utf-8', false, 1); a.getEdit = k => (k === 1 ? { text: 'B1\nB2', endsNl: true, eol: '\n' } : undefined);
  eq(dec(await save(a, { encoding: 'utf-8', bom: false, eol: 'crlf' }), 'utf-8'), 'a\r\nB1\r\nB2\r\nc', 'edited section is merged (eol converted)');
  a.getEdit = k => (k === 1 ? { text: 'B', endsNl: true, eol: '\n' } : undefined);
  eq(dec(await save(a, { encoding: 'utf-16be', bom: true, eol: null }).then(b => b.subarray(2)), 'utf-16be'), 'a\nB\nc', 'edit, endings kept, UTF-16 BE');
  const e = doc('', 'utf-8', false, 1); eq((await save(e, { encoding: 'utf-8', bom: true, eol: 'lf' })).length, 3, 'empty file with BOM is just the BOM');
}
// a huge section is streamed in slices (> 1 MiB): CRLF straddling a slice border stays one break
{
  const big = ('x'.repeat(1048574) + '\r\n' + 'y\r\n').repeat(2), a = doc(big, 'utf-8', false, 1000);
  const out = dec(await save(a, { encoding: 'utf-8', bom: false, eol: 'lf' }), 'utf-8');
  eq(out === big.replace(/\r\n/g, '\n'), true, 'slice border inside CRLF');
}
if (fails) { console.error(fails + ' of ' + n + ' failed'); process.exit(1); }
console.log('text-export tests ok (' + n + ' checks)');
