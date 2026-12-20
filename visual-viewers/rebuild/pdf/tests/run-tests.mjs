// node tests/run-tests.mjs  (uses /home/a/... Noto CJK only if present; otherwise the Korean checks are skipped)
import './env.mjs';
import fs from 'node:fs'; import assert from 'node:assert/strict';
import * as R from '../pdf-rebuild.mjs';
const here = new URL('./', import.meta.url);
const textOf = async (bytes) => { const m = await R.load(bytes); const t = m.pages.map(p => p.runs.map(r => r.str).join(' ')).join('\n').replace(/ +/g, ' '); const np = m.pages.length; await m.close(); return { t, np }; };
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };

// 1. own sample: edit + save + reopen
const src = new Uint8Array(fs.readFileSync(new URL('samples/own-sample.pdf', here)));
let m = await R.load(src.slice());
ok(m.editable && m.pages.length === 2, 'own sample opens editable (2 pages)');
const title = m.pages[0].runs.find(r => r.str.startsWith('Page 1'));
ok(title && title.family === 'sans' && title.size === 20, 'title run: Helvetica 20 pt');
const bold = m.pages[0].runs.find(r => r.str.startsWith('Bold blue'));
ok(bold.bold && bold.color === '#0066cc' , 'bold + colour (#0066cc) detected: ' + bold.color);
ok(m.pages[0].runs.some(r => r.family === 'mono') && m.pages[0].runs.some(r => r.family === 'serif'), 'mono and serif families detected');
const res0 = R.applyEdits(m, [{ id: title.id, text: 'Page 1: EDITED title (café €)' }, { id: 'nope', text: 'x' }, { page: 2, add: { x: 100, y: 100, size: 16, text: 'Added on page 2', color: '#ff0000' } }]);
ok(res0.applied === 2 && res0.missing[0] === 'nope', 'applyEdits reports applied/missing');
let out = await R.save(m);
const outBytes = new Uint8Array(await out.blob.arrayBuffer());
ok(String.fromCharCode(...outBytes.slice(0, 8)).startsWith('%PDF-1.5') && out.warnings.length === 0, 'saved a new PDF without warnings');
await m.close();
const re = await textOf(outBytes.slice());
ok(re.np === 2 && re.t.includes('EDITED title') && re.t.includes('Added on page 2') && re.t.includes('Filler line 25 on page 2'), 're-opened by PDF.js: edits + untouched text present');
ok(re.t.split('Hello from the HMP sample').length === 2, 'old title text on page 1 is gone (page 2 title kept)');
ok(outBytes.length < src.length * 3, 'output size sane (' + outBytes.length + ' B vs ' + src.length + ' B)');
// the output must not contain the original bytes (rebuilt from scratch): original object syntax differs, compare Producer
ok(new TextDecoder('latin1').decode(outBytes).includes('HMP PDF rebuild'), 'producer = HMP PDF rebuild');

// 2. limits => view-only
m = await R.load({ size: 3e9 });
ok(!m.editable && /too large to edit/.test(m.note) && m.pages.length === 0, 'file above 25 MB: view-only, nothing read (' + m.note + ')');
m = await R.load(src.slice(), { limits: { maxPages: 1 } });
ok(!m.editable && /100 pages/.test(m.note), 'page limit: view-only note');
await assert.rejects(async () => R.applyEdits(m, [{ id: 'p1r0', text: 'x' }]));
ok(true, 'applyEdits on a view-only model throws a friendly note');

// 3. Korean via a user-provided CJK font (OpenType/CFF in a TTC)
const noto = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc';
if (fs.existsSync(noto)) {
  m = await R.load(src.slice());
  const t = m.pages[0].runs.find(r => r.str.startsWith('Page 1'));
  R.applyEdits(m, [{ id: t.id, text: '한글 테스트 日本語 Hello' }]);
  ok(m.needsFont, 'model reports needsFont for Korean text');
  const o2 = await R.save(m, { cjkFont: new Uint8Array(fs.readFileSync(noto)), faceIndex: 1 });
  const b2 = new Uint8Array(await o2.blob.arrayBuffer()); await m.close();
  const t2 = await textOf(b2);
  ok(o2.warnings.length === 0 && t2.t.includes('한글 테스트 日本語 Hello'), 'Korean/Japanese text survives save + reopen via ToUnicode (' + o2.stats.size + ' B)');
  m = await R.load(src.slice()); R.applyEdits(m, [{ id: m.pages[0].runs[0].id, text: '한글' }]);
  const o3 = await R.save(m); await m.close();
  const t3 = await textOf(new Uint8Array(await o3.blob.arrayBuffer()));
  ok(t3.t.includes('한글') && !t3.t.includes('?') && o3.stats.builtinFontLoaded && o3.notice, 'without a font, the built-in NanumGothic subset is used (no "?")');
}
// 4. TrueType (glyf) subset via bundled Liberation Sans
{
  m = await R.load(src.slice()); const t = m.pages[0].runs.find(r => r.str.startsWith('Page 1'));
  R.applyEdits(m, [{ id: t.id, text: 'Привет Ελληνικά' }]);
  const o = await R.save(m, { cjkFont: new Uint8Array(fs.readFileSync(new URL('../../../vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf', here))) });
  const t5 = await textOf(new Uint8Array(await o.blob.arrayBuffer())); await m.close();
  ok(t5.t.includes('Привет Ελληνικά'), 'TrueType glyf subset (Cyrillic + Greek) round-trips');
}
console.log(pass + ' checks passed'); process.exit(0);
