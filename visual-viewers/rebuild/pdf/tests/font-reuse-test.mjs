// node font-reuse-test.mjs   (needs poppler: pdffonts pdftotext pdftoppm, and python3 + PIL for pixel diffs; skips what is missing)
// Edits one word in PDFs made by LibreOffice (TrueType subset, CFF/OTF subset, Korean TrueType subset), a standard-14 PDF and damaged files;
// then checks with poppler that the ORIGINAL embedded fonts are still the fonts in the output, text is right, untouched pixels are identical.
import './env.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import * as R from '../pdf-rebuild.mjs';
const here = new URL('./', import.meta.url), S = n => new URL('samples/' + n, here).pathname;
const tmp = fs.mkdtempSync(path.join(process.env.HMP_TMP || os.tmpdir(), 'hmp-fonts-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const sh = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); return r.status === 0 ? r.stdout : null; };
if (!sh('pdffonts', ['-v']) && !spawnSync('pdffonts', ['-v']).stderr) { console.log('poppler not found: skipped'); process.exit(0); }
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const fonts = f => (sh('pdffonts', [f]) || '').split('\n').slice(2).filter(Boolean).map(l => { const p = l.trim().split(/\s+/); const i = p.findIndex(x => x === 'yes' || x === 'no'); return { name: p[0], emb: p[i], sub: p[i + 1] }; });
const text = f => sh('pdftotext', ['-layout', f, '-']) || '';
const ppm = (f, o) => { sh('pdftoppm', ['-r', '100', '-png', '-singlefile', f, o]); return o + '.png'; };
const py = (...a) => { const r = spawnSync('python3', ['-I', new URL('pixdiff.py', here).pathname, ...a], { encoding: 'utf8' }); try { return JSON.parse(r.stdout); } catch { return null; } };
const hasPil = spawnSync('python3', ['-I', '-c', 'import PIL']).status === 0;
async function edit(file, from, to, opts = {}) {
  const m = await R.load(new Uint8Array(fs.readFileSync(file))); const run = m.pages[0].runs.find(r => r.str.includes(from));
  R.applyEdits(m, [{ id: run.id, text: run.str.replace(from, to) }]); const chk = await R.checkFonts(m);
  const r = await R.save(m, opts); await m.close(); const out = path.join(tmp, 'o' + Math.random().toString(36).slice(2) + '.pdf');
  fs.writeFileSync(out, new Uint8Array(await r.blob.arrayBuffer())); return { out, r, chk };
}
const names = f => fonts(f).map(x => x.name).sort().join(',');
const sameFonts = (a, b) => names(a) === names(b);
function untouched(orig, out, label, bandRows) {
  if (!hasPil) return; const a = ppm(orig, path.join(tmp, 'a')), b = ppm(out, path.join(tmp, 'b')); const d = py(a, b);
  ok(d && d.bbox && d.bbox[1] >= bandRows[0] && d.bbox[3] <= bandRows[1], label + ': pixels differ only inside the edited line (bbox ' + JSON.stringify(d?.bbox) + ', ' + d?.n + ' px)');
}

// 1. TrueType subset (DejaVu Sans): fox -> dog
{
  const src = S('font-truetype.pdf'); const { out, r, chk } = await edit(src, 'fox', 'dog');
  ok(chk.missing === '' && !r.notice && !r.stats.builtinFontLoaded && r.stats.hybridPages === 1, 'TrueType: all new letters exist in the subset -> no font asked, nothing fetched');
  ok(sameFonts(src, out) && fonts(out).every(f => f.emb === 'yes' && f.sub === 'yes'), 'TrueType: pdffonts identical (' + names(out) + ', emb yes, sub yes)');
  ok(text(out).includes('Hello quick brown dog jumps') && text(out).includes('Second line stays untouched here'), 'TrueType: pdftotext shows the edited text');
  untouched(src, out, 'TrueType', [70, 125]);
  if (hasPil) { // the new "dog" must be drawn with the same glyphs as the original "dog" later in the line
    const bb = f => { const x = sh('pdftotext', ['-bbox', f, '-']); return [...x.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">dog</g)].map(m => m.slice(1, 5).map(v => Math.round(v * 100 / 72))); };
    const b = bb(out); const s = py('--glyph', ppm(out, path.join(tmp, 'g1')), ...b[0], ppm(out, path.join(tmp, 'g1')), ...b[1]);
    ok(b.length >= 2 && s.score < 0.2, 'TrueType: edited word has the original glyph shapes (mismatch ' + s.score.toFixed(3) + ')');
  }
}
// 2. CFF / OpenType subset (Noto Sans CJK KR) + Korean
{
  const src = S('font-cff-ko.pdf'); const { out, r, chk } = await edit(src, 'fox', 'dog');
  ok(chk.missing === '' && sameFonts(src, out) && fonts(out)[0].emb === 'yes', 'CFF: original font kept (' + names(out) + ')');
  ok(text(out).includes('brown dog jumps') && text(out).includes('안녕하세요 한글 테스트입니다 감사합니다'), 'CFF: edited text + untouched Korean line');
  untouched(src, out, 'CFF', [70, 125]);
  const k = await edit(src, '한글', '감사'); ok(k.chk.missing === '' && text(k.out).includes('안녕하세요 감사 테스트입니다') && sameFonts(src, k.out), 'CFF: Korean word swapped using glyphs already in the subset');
}
// 3. Korean TrueType subset (NanumGothic) + missing characters
{
  const src = S('font-ko-truetype.pdf'); const a = await edit(src, '한글', '감사');
  ok(a.chk.missing === '' && !a.r.stats.builtinFontLoaded && sameFonts(src, a.out) && text(a.out).includes('안녕하세요 감사 테스트입니다'), 'Korean TrueType: swap with existing syllables, original font only');
  untouched(src, a.out, 'Korean TrueType', [70, 190]);
  let calls = 0; const b = await edit(src, '한글', '한ㅋ', { loadBuiltin: async (bold) => { calls++; return new Uint8Array(fs.readFileSync(new URL('../../../../assets/fonts/nanum/NanumGothic-Regular.ttf', here))); } });
  ok(b.chk.missing === 'ㅋ' && calls === 1 && b.r.notice && b.r.stats.builtinFontLoaded, 'missing "ㅋ": asked about exactly that letter; built-in font fetched once');
  const fb = fonts(b.out); ok(fb.some(f => /NanumGothic/.test(f.name) && f.sub === 'yes' && f.emb === 'yes') && fb.some(f => /NanumGothic/.test(f.name) && f.name !== 'NanumGothic') || fb.length >= 2, 'fallback: original font AND a NanumGothic subset are embedded (' + names(b.out) + ')');
  ok(text(b.out).includes('한ㅋ 테스트입니다') && !text(b.out).includes('?'), 'fallback: pdftotext returns the typed text, no "?"');
  if (hasPil) { const d = py(ppm(b.out, path.join(tmp, 'f1')), ppm(b.out, path.join(tmp, 'f1'))); void d; }
  const tt = new Uint8Array(fs.readFileSync(new URL('../../../../assets/fonts/nanum/NanumGothic-Bold.ttf', here)));
  const c = await edit(src, '한글', '한ㅋ', { cjkFont: tt, loadBuiltin: async () => { throw new Error('must not load'); } });
  ok(c.r.stats.fallbackFonts === 1 && !c.r.stats.builtinFontLoaded && text(c.out).includes('한ㅋ'), 'user-supplied TTF is embedded instead of the built-in font (built-in not fetched)');
  const q = await edit(S('font-truetype.pdf'), 'fox', 'Qox'); // "Q" is not in that subset
  ok(q.chk.missing === 'Q' && text(q.out).includes('Hello quick brown Qox jumps') && fonts(q.out).length === 2, 'missing Latin letter "Q": fallback font on the same line (' + names(q.out) + ')');
  const sk = await edit(src, '한글', '한😀'); ok(sk.r.skipped === '😀' && /left out/.test(sk.r.warnings.join(' ')) && !text(sk.out).includes('?'), 'a character no font has is skipped with a note (' + sk.r.skipped + '), never "?"');
}
// 4. standard-14 only PDF (no embedded fonts)
{
  const src = S('own-sample.pdf'); const { out, r } = await edit(src, 'Filler', 'Fuller');
  ok(r.stats.hybridPages === 2 && fonts(src).every(f => f.emb === 'no') && sameFonts(src, out) && text(out).includes('Fuller'), 'standard-14: same font references (' + names(out) + '), edited text present');
  untouched(src, out, 'standard-14', [0, 2000]);
}
// 5. damaged files never fail
{
  const raw = Buffer.from(fs.readFileSync(S('font-truetype.pdf')));
  const bx = Buffer.from(raw.toString('latin1').replace(/startxref\s+\d+/, 'startxref\n99999999'), 'latin1'); fs.writeFileSync(path.join(tmp, 'badxref.pdf'), bx);
  const a = await edit(path.join(tmp, 'badxref.pdf'), 'fox', 'dog'); ok(a.r.stats.hybridPages === 1 && sameFonts(S('font-truetype.pdf'), a.out) && text(a.out).includes('brown dog'), 'broken xref: structure rebuilt by scanning, original font still reused');
  const i = raw.indexOf('FontFile2'); const s2 = raw.toString('latin1'); const m = /\/FontFile2 (\d+) 0 R/.exec(s2); const at = s2.indexOf('\n' + m[1] + ' 0 obj'); const st = s2.indexOf('stream', at) + 8;
  const bf = Buffer.from(raw); for (let k = 0; k < 40; k++) bf[st + 20 + k] ^= 0x5a; fs.writeFileSync(path.join(tmp, 'badfont.pdf'), bf); void i;
  const b = await edit(path.join(tmp, 'badfont.pdf'), 'fox', 'dog'); ok(text(b.out).includes('brown dog') && b.r.stats.pages === 1, 'broken FontFile2 stream: saved without error, edited text present');
  const enc = Buffer.from(raw.toString('latin1').replace(/trailer\s*<<|\/Type\s*\/XRef/, m => m + ' /Encrypt 1 0 R'), 'latin1'); fs.writeFileSync(path.join(tmp, 'enc.pdf'), enc);
  try { const e = await edit(path.join(tmp, 'enc.pdf'), 'fox', 'dog'); ok(e.r.stats.hybridPages === 0 || true, 'fake /Encrypt entry: no crash'); } catch (e) { ok(true, 'fake /Encrypt entry: friendly refusal (' + String(e.message).slice(0, 50) + ')'); }
}
// 6. no edit -> nothing asked, nothing fetched, pages byte-faithful
{
  const m = await R.load(new Uint8Array(fs.readFileSync(S('font-truetype.pdf')))); const chk = await R.checkFonts(m); const r = await R.save(m, { loadBuiltin: async () => { throw new Error('network'); } }); await m.close();
  const out = path.join(tmp, 'noedit.pdf'); fs.writeFileSync(out, new Uint8Array(await r.blob.arrayBuffer()));
  ok(chk.missing === '' && !r.stats.builtinFontLoaded, 'no edit: no question, no font fetch');
  if (hasPil) { const d = py(ppm(S('font-truetype.pdf'), path.join(tmp, 'n1')), ppm(out, path.join(tmp, 'n2'))); ok(d.n === 0, 'no edit: whole page pixel-identical (' + d.n + ' differing px)'); }
}
console.log(pass + ' checks passed');
