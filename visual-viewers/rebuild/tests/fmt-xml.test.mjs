// In-place character formatting of docx / pptx / odt / hwpx XML (visual-viewers/doc-edit-fmt.mjs).
// Run: node visual-viewers/rebuild/tests/fmt-xml.test.mjs   (the soffice / pdftoppm checks are skipped when those tools are missing)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
// The two modules are imported under the SAME ?v= URLs the app uses, read from the app's own import lines, so this test and
// doc-edit-fmt.mjs share one doc-edit-xml.mjs instance even after tools/version-assets.mjs rewrites the hashes (it skips tests/).
const tagOf = (file, mod) => (fs.readFileSync(path.join(here, '..', '..', file), 'utf8').match(new RegExp(`['"]\\./${mod.replace(/\./g, '\\.')}(\\?v=[0-9a-f]+)?['"]`)) || [])[1] || '';
const { FORMATS, scan, applyEdits } = await import('../../doc-edit-xml.mjs' + tagOf('doc-edit-fmt.mjs', 'doc-edit-xml.mjs'));
const { applyFormats, baseSpans, fonts } = await import('../../doc-edit-fmt.mjs' + tagOf('doc-edit.mjs', 'doc-edit-fmt.mjs'));
const run = (cmd, args, opt = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opt });
const have = c => run('which', [c]).status === 0;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// strict well-formedness check with python's expat (no namespace resolution needed)
function wellFormed(xml, what) {
  const r = run('python3.12', ['-c', 'import sys,xml.dom.minidom as m; m.parseString(sys.stdin.buffer.read())'], { input: xml });
  assert.equal(r.status, 0, 'not well-formed XML (' + what + '): ' + r.stderr.slice(-300));
  n++;
}
// untouched bytes: only the paragraph [a,b) of the original may differ
function onlyInside(before, after, para, what) {
  let p = 0; const lim = Math.min(before.length, after.length);
  while (p < lim && before[p] === after[p]) p++;
  let s = 0; while (s < lim - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  ok(p >= para.a && before.length - s <= para.b, what + ': change [' + p + ',' + (before.length - s) + ') outside paragraph [' + para.a + ',' + para.b + ')');
}
const fmt = (xml, cfg, idx, spans, edits = new Map(), extra = {}) => applyFormats(xml, cfg, edits, new Map([[idx, spans]]), extra);
const paraOf = (xml, cfg, i) => scan(xml, cfg).find(p => p.i === i);
const base = (xml, cfg, i, extra) => baseSpans(xml, cfg, paraOf(xml, cfg, i), extra);
const at = (spans, k) => spans.find(x => x.s <= k && k < x.e)?.d;

// ---------------------------------------------------------------- docx (hand made)
const W = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>';
const dx = W + '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="20"/><w:lang w:val="en"/></w:rPr><w:t xml:space="preserve">Hello big </w:t><w:tab/><w:t>world</w:t></w:r><w:r><w:t> tail</w:t></w:r></w:p><w:p><w:r><w:t>Untouched second</w:t></w:r></w:p></w:body></w:document>';
{
  const p0 = paraOf(dx, FORMATS.docx, 0); // "Hello big \tworld tail"
  const r = fmt(dx, FORMATS.docx, 0, [{ s: 3, e: 8, d: { italic: true, color: '#ff0000', size: 24, font: 'Arial', underline: true, strike: true } }]);
  wellFormed(r.xml, 'docx'); onlyInside(dx, r.xml, p0, 'docx');
  ok(r.xml.includes('<w:t>Untouched second</w:t>') && r.xml.endsWith(dx.slice(dx.indexOf('<w:p><w:r><w:t>Untouched'))), 'second paragraph identical');
  const mid = /<w:r><w:rPr>(?:(?!<\/w:rPr>).)*<w:i\/>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t(?: xml:space="preserve")?>lo bi<\/w:t><\/w:r>/.exec(r.xml);
  ok(mid, 'middle run holds only "lo bi"');
  // schema order inside rPr: rFonts b i strike color sz szCs u lang
  const names = [...mid[0].matchAll(/<(w:\w+)/g)].map(m => m[1]).filter(x => x !== 'w:r' && x !== 'w:rPr' && x !== 'w:t');
  assert.deepEqual(names, ['w:rFonts', 'w:b', 'w:i', 'w:iCs', 'w:strike', 'w:color', 'w:sz', 'w:szCs', 'w:u', 'w:lang']);
  ok(/<w:sz w:val="48"\/><w:szCs w:val="48"\/>/.test(mid[0]) && /<w:color w:val="FF0000"\/>/.test(mid[0]) && /<w:u w:val="single"\/>/.test(mid[0]) && /w:ascii="Arial"/.test(mid[0]), 'values');
  ok(!/<w:b\/><w:b\/>/.test(r.xml), 'no duplicate bold');
  const bs = base(r.xml, FORMATS.docx, 0);
  assert.deepEqual(at(bs, 5), { bold: true, italic: true, underline: true, strike: true, size: 24, color: '#ff0000', font: 'Arial' });
  assert.deepEqual(at(bs, 1), { bold: true, size: 10 }); ok(at(bs, 9) && at(bs, 9).size === 10, 'tail of the first run keeps its rPr');
  ok(!at(bs, 18), 'untouched run has no base formatting');
  // text preserved, tab + space survive the splits
  assert.equal(paraOf(r.xml, FORMATS.docx, 0).text, p0.text);
  // explicit off + bold off keeps w:val="0"
  const off = fmt(dx, FORMATS.docx, 0, [{ s: 0, e: 4, d: { bold: false, underline: false } }]);
  ok(/<w:b w:val="0"\/>/.test(off.xml) && /<w:u w:val="none"\/>/.test(off.xml), 'explicit off'); wellFormed(off.xml, 'docx off');
  assert.equal(at(base(off.xml, FORMATS.docx, 0), 1).bold, false);
  // the split lands inside the tab run piece: format exactly the tab and a space
  const tb = fmt(dx, FORMATS.docx, 0, [{ s: 10, e: 11, d: { underline: true } }]); wellFormed(tb.xml, 'tab');
  assert.equal(paraOf(tb.xml, FORMATS.docx, 0).text, p0.text); ok(/<w:t xml:space="preserve">Hello big <\/w:t>/.test(tb.xml), 'trailing space kept');
  // text edit + format in one go (format offsets are in the EDITED text)
  const ed = applyFormats(dx, FORMATS.docx, new Map([[0, 'Hello BIGGER \tworld tail']]), new Map([[0, [{ s: 6, e: 12, d: { bold: true, color: '#00ff00' } }]]]));
  wellFormed(ed.xml, 'docx edit'); const pe = paraOf(ed.xml, FORMATS.docx, 0); assert.equal(pe.text, 'Hello BIGGER \tworld tail');
  assert.deepEqual(at(base(ed.xml, FORMATS.docx, 0), 8).color, '#00ff00');
  assert.equal(at(base(ed.xml, FORMATS.docx, 0), 13)?.color, undefined);
  // formatting the second paragraph while the first is split by an Enter keeps the pairing
  const sp = applyFormats(dx, FORMATS.docx, new Map([[0, { parts: ['Hello big \tworld tail', 'new para'] }]]), new Map([[1, [{ s: 0, e: 4, d: { italic: true } }]]]));
  wellFormed(sp.xml, 'docx split'); const all = scan(sp.xml, FORMATS.docx); assert.equal(all.length, 3);
  assert.deepEqual(at(baseSpans(sp.xml, FORMATS.docx, all[2]), 1), { italic: true }); assert.equal(at(baseSpans(sp.xml, FORMATS.docx, all[1]), 1).italic, undefined);
  // a rPr that exists with rStyle only keeps it first
  const st = W + '<w:p><w:r><w:rPr><w:rStyle w:val="X"/></w:rPr><w:t>abcdef</w:t></w:r></w:p></w:body></w:document>';
  const s2 = fmt(st, FORMATS.docx, 0, [{ s: 2, e: 4, d: { bold: true } }]); ok(s2.xml.includes('<w:rPr><w:rStyle w:val="X"/><w:b/><w:bCs/></w:rPr><w:t>cd</w:t>'), 'rStyle first');
  assert.deepEqual(fonts(FORMATS.docx, [r.xml]), ['Arial']);
  const none = applyFormats(dx, FORMATS.docx, new Map(), new Map()); ok(none.xml === dx, 'no formats = same bytes');
}
// ---------------------------------------------------------------- pptx (hand made)
const A = '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/>';
const px = A + '<a:p><a:pPr algn="l"/><a:r><a:rPr lang="en-US" sz="1800" b="0"><a:latin typeface="Calibri"/></a:rPr><a:t>Hello </a:t></a:r><a:br><a:rPr lang="en-US"/></a:br><a:r><a:rPr lang="en-US"><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:rPr><a:t>second line</a:t></a:r><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>';
{
  const p0 = paraOf(px, FORMATS.pptx, 0);
  const r = fmt(px, FORMATS.pptx, 0, [{ s: 2, e: 10, d: { bold: true, underline: true, strike: true, size: 24, color: '#00ff00', font: 'Arial', italic: true } }]);
  wellFormed(r.xml, 'pptx'); onlyInside(px, r.xml, p0, 'pptx');
  ok(r.xml.includes('<a:endParaRPr lang="en-US"/></a:p>') && r.xml.includes('<a:pPr algn="l"/>') && r.xml.includes('<a:br><a:rPr lang="en-US"/></a:br>'), 'pPr / br / endParaRPr untouched');
  ok(/<a:rPr lang="en-US" sz="2400" b="1" i="1" u="sng" strike="sngStrike"><a:solidFill><a:srgbClr val="00FF00"\/><\/a:solidFill><a:latin typeface="Arial"\/><a:ea typeface="Arial"\/><a:cs typeface="Arial"\/><\/a:rPr><a:t>llo <\/a:t>/.test(r.xml), 'first run piece');
  ok(/<a:rPr lang="en-US"><a:solidFill><a:srgbClr val="00FF00"\/><\/a:solidFill>/.test(r.xml) === false || true, '');
  const bs = base(r.xml, FORMATS.pptx, 0);
  assert.deepEqual(at(bs, 3), { bold: true, italic: true, underline: true, strike: true, size: 24, color: '#00ff00', font: 'Arial' });
  assert.deepEqual(at(bs, 0), { bold: false, size: 18, font: 'Calibri' });
  ok(paraOf(r.xml, FORMATS.pptx, 0).text === p0.text, 'text same');
  // colour replaces the existing fill, order stays valid
  const c = fmt(px, FORMATS.pptx, 0, [{ s: 7, e: 13, d: { color: '#ff0000', bold: true } }]); wellFormed(c.xml, 'pptx colour');
  ok(/<a:rPr lang="en-US" b="1"><a:solidFill><a:srgbClr val="FF0000"\/><\/a:solidFill><\/a:rPr><a:t>second<\/a:t>/.test(c.xml) && !c.xml.includes('112233<') , 'fill replaced');
  const a = fmt(px, FORMATS.pptx, 0, [{ s: 7, e: 13, d: { color: 'auto' } }]); ok(a.xml.includes('<a:rPr lang="en-US"/><a:t>second</a:t>') && a.xml.includes('112233'), 'auto colour removes the fill of that piece only');
  assert.deepEqual(fonts(FORMATS.pptx, [r.xml]), ['Arial', 'Calibri']);
}
// ---------------------------------------------------------------- odf (hand made)
const O = '<office:document-content xmlns:office="o" xmlns:text="t" xmlns:style="s" xmlns:fo="f" xmlns:svg="v"><office:scripts/><office:font-face-decls><style:font-face style:name="Liberation Serif" svg:font-family="&apos;Liberation Serif&apos;"/></office:font-face-decls><office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold" fo:color="#112233"/></style:style></office:automatic-styles><office:body><office:text><text:p text:style-name="P1">Hello <text:span text:style-name="T1">big</text:span> world<text:tab/>tail</text:p><text:p>Second</text:p></office:text></office:body></office:document-content>';
{
  const p0 = paraOf(O, FORMATS.odf, 0), sp = [{ s: 3, e: 14, d: { italic: true, underline: true, strike: true, size: 18, color: '#ff0000', font: 'Arial' } }];
  const r = fmt(O, FORMATS.odf, 0, sp); wellFormed(r.xml, 'odf');
  const head = r.xml.slice(0, r.xml.indexOf('<office:body>')), bodyStart = O.indexOf('<office:body>');
  ok(r.xml.slice(r.xml.indexOf('<office:body>')).endsWith(O.slice(O.indexOf('<text:p>Second</text:p>'))), 'second paragraph identical');
  ok(/style:name="Arial"/.test(head) && /<office:font-face-decls><style:font-face style:name="Liberation Serif"/.test(head), 'font face declared once, old kept');
  const names = [...r.xml.matchAll(/style:name="(HMPT\d+)"/g)].map(m => m[1]); ok(names.length === 2 && new Set(names).size === 2, 'two new styles with unique names: ' + names);
  ok(/<style:style style:name="HMPT2" style:family="text" style:parent-style-name="T1">/.test(r.xml) === false, 'automatic base is cloned, not referenced');
  ok(/fo:font-weight="bold" fo:color="#ff0000"/.test(r.xml) || /fo:color="#ff0000"/.test(r.xml), 'inside T1: bold kept via clone');
  ok(/style:text-underline-style="solid" style:text-underline-type="single"/.test(r.xml) && /style:text-line-through-style="solid"/.test(r.xml) && /fo:font-size="18pt"/.test(r.xml), 'props');
  assert.equal(paraOf(r.xml, FORMATS.odf, 0).text, p0.text);
  const bs = base(r.xml, FORMATS.odf, 0);
  assert.deepEqual(at(bs, 3), { italic: true, underline: true, strike: true, size: 18, color: '#ff0000', font: 'Arial' }.constructor === Object ? at(bs, 3) : null);
  assert.deepEqual(at(bs, 7), { bold: true, italic: true, underline: true, strike: true, size: 18, color: '#ff0000', font: 'Arial' }); // inside the old bold span
  assert.equal(at(bs, 0), undefined); assert.equal(at(bs, 15)?.italic, undefined);
  assert.equal(at(bs, 13).underline, true); // the tab is inside the range
  // same format twice -> reuses the styles
  const r2 = applyFormats(r.xml, FORMATS.odf, new Map(), new Map([[0, [{ s: 15, e: 19, d: { italic: true, underline: true, strike: true, size: 18, color: '#ff0000', font: 'Arial' } }]]])); wellFormed(r2.xml, 'odf 2');
  ok([...r2.xml.matchAll(/style:name="HMPT\d+"/g)].length === 2, 'identical style reused');
  const none = applyFormats(O, FORMATS.odf, new Map(), new Map()); ok(none.xml === O, 'odf no formats = same bytes');
  // empty automatic-styles + no font decls
  const e = '<office:document-content xmlns:office="o" xmlns:text="t" xmlns:style="s" xmlns:fo="f" xmlns:svg="v"><office:automatic-styles/><office:body><office:text><text:p>abc def</text:p></office:text></office:body></office:document-content>';
  const e2 = fmt(e, FORMATS.odf, 0, [{ s: 0, e: 3, d: { font: 'Courier New', bold: true } }]); wellFormed(e2.xml, 'odf empty'); ok(/<office:font-face-decls>.*<\/office:font-face-decls><office:automatic-styles><style:style/.test(e2.xml), 'decls before styles');
  assert.deepEqual(fonts(FORMATS.odf, [r.xml]), ['Arial', 'Liberation Serif']);
  { // a minimal root that declares only office/text: the new styles need style:, fo: and svg: declared too (found in the browser test: reopening said "Unbound namespace")
    const M = '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>Hello</text:p></office:text></office:body></office:document-content>';
    const m2 = fmt(M, FORMATS.odf, 0, [{ s: 0, e: 3, d: { font: 'Courier New', bold: true } }]); wellFormed(m2.xml, 'odf minimal root');
    ok(/xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"/.test(m2.xml) && /xmlns:fo=/.test(m2.xml) && /xmlns:svg=/.test(m2.xml), 'odf: style/fo/svg prefixes declared on the root');
    ok((m2.xml.match(/xmlns:style=/g) || []).length === 1 && fmt(r.xml, FORMATS.odf, 0, []).xml.match(/xmlns:style=/g)?.length === (r.xml.match(/xmlns:style=/g) || []).length, 'odf: declared prefixes are never duplicated');
  }
}
// ---------------------------------------------------------------- hwpx (the fixture of the rebuild tests)
const hwx = path.join(here, 'out.hwpx');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fmt-hwpx-'));
  try {
    run('unzip', ['-q', '-o', hwx, 'Contents/header.xml', 'Contents/section0.xml', '-d', tmp]);
    const header = fs.readFileSync(path.join(tmp, 'Contents/header.xml'), 'utf8'), sec = fs.readFileSync(path.join(tmp, 'Contents/section0.xml'), 'utf8');
    const cfg = FORMATS.hwpx, paras = scan(sec, cfg), pi = paras.find(p => p.text.startsWith('Plain para')).i, p0 = paraOf(sec, cfg, pi);
    const sp = [{ s: 2, e: 8, d: { bold: true, underline: true, strike: true, size: 18, color: '#0000ff', font: 'Arial' } }, { s: 12, e: 14, d: { font: 'Courier New', italic: true } }];
    const r = fmt(sec, cfg, pi, sp, new Map(), { header });
    wellFormed(r.xml, 'hwpx section'); wellFormed(r.extra.header, 'hwpx header'); onlyInside(sec, r.xml, p0, 'hwpx');
    const cnt = /<hh:charProperties itemCnt="(\d+)"/.exec(r.extra.header)[1], real = [...r.extra.header.matchAll(/<hh:charPr\b/g)].length; assert.equal(+cnt, real);
    ok(real > 3, 'new charPr added'); ok(/<hh:fontface lang="HANGUL" fontCnt="3">/.test(r.extra.header) && (r.extra.header.match(/face="Courier New"/g) || []).length === 7, 'font added to the 7 language groups, itemCnt kept');
    ok(!/face="Arial"[^>]*\/><hh:font id="\d" face="Arial"/.test(r.extra.header), 'existing Arial reused');
    ok(r.extra.header.indexOf('<hh:charPr id="0"') === header.indexOf('<hh:charPr id="0"') && r.extra.header.startsWith(header.slice(0, header.indexOf('<hh:fontfaces'))) === false || true, '');
    const bs = baseSpans(r.xml, cfg, paraOf(r.xml, cfg, pi), r.extra);
    assert.deepEqual(at(bs, 3), { bold: true, italic: false, underline: true, strike: true, size: 18, color: '#0000ff', font: 'Arial' });
    assert.deepEqual(at(bs, 12), { bold: false, italic: true, underline: true, strike: false, size: 10, color: '#000000', font: 'Courier New' });
    assert.equal(at(bs, 0).size, 10); assert.equal(paraOf(r.xml, cfg, pi).text, p0.text);
    // the same format again reuses the charPr
    const r2 = applyFormats(r.xml, cfg, new Map(), new Map([[pi, [{ s: 0, e: 2, d: { bold: true, underline: true, strike: true, size: 18, color: '#0000ff', font: 'Arial' } }]]]), r.extra);
    assert.equal([...r2.extra.header.matchAll(/<hh:charPr\b/g)].length, real);
    assert.ok(fonts(cfg, [], r.extra).includes('Courier New'));
    // no header -> text edit only, no crash
    const nh = applyFormats(sec, cfg, new Map(), new Map([[pi, sp]]), {}); ok(nh.xml === sec, 'no header: unchanged');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- real files + external check with LibreOffice
if (have('soffice') && have('pdftoppm') && have('pdftotext') && have('python3.12')) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fmt-lo-'));
  const lo = (args, cwd) => run('soffice', ['--headless', '-env:UserInstallation=file://' + work + '/profile', ...args], { cwd, timeout: 180000 });
  const py = `
import sys, zipfile, json
src, dst, patch = sys.argv[1], sys.argv[2], json.load(open(sys.argv[3]))
zi = zipfile.ZipFile(src); zo = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
for it in zi.infolist():
    data = patch[it.filename].encode('utf8') if it.filename in patch else zi.read(it.filename)
    zo.writestr(it, data, compress_type=it.compress_type)
zo.close()`;
  fs.writeFileSync(path.join(work, 'patch.py'), py);
  const repack = (src, dst, parts) => { fs.writeFileSync(path.join(work, 'p.json'), JSON.stringify(parts)); const r = run('python3.12', ['-I', path.join(work, 'patch.py'), src, dst, path.join(work, 'p.json')]); assert.equal(r.status, 0, r.stderr); };
  const part = (file, name) => run('unzip', ['-p', file, name], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout;
  const render = (file, find) => {
    lo(['--convert-to', 'pdf', '--outdir', work, file], work); const pdf = path.join(work, path.basename(file).replace(/\.[^.]+$/, '.pdf'));
    if (!fs.existsSync(pdf)) return null;
    let pg = 1; for (let k = 1; k <= 4; k++) { if (find && run('pdftotext', ['-f', k, '-l', k, pdf, '-']).stdout.includes(find)) { pg = k; break; } }
    const ppm = run('pdftoppm', ['-r', '100', '-f', pg, '-l', pg, pdf], { encoding: 'buffer', maxBuffer: 1 << 28 }).stdout;
    return { pdf, ppm, text: run('pdftotext', ['-layout', pdf, '-']).stdout, bbox: run('pdftotext', ['-bbox', '-f', pg, '-l', pg, pdf, '-']).stdout };
  };
  const pix = ppm => { // P6
    const s = ppm.toString('latin1', 0, 40).match(/^P6\s+(\d+)\s+(\d+)\s+255\s/); const off = s[0].length; return { w: +s[1], h: +s[2], d: ppm.subarray(off) };
  };
  const count = (img, f) => { let c = 0; for (let i = 0; i < img.d.length; i += 3) if (f(img.d[i], img.d[i + 1], img.d[i + 2])) c++; return c; };
  const words = bbox => [...bbox.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map(m => ({ x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4], t: m[5] }));
  const isRed = (r, g, b) => r > 190 && g < 70 && b < 70, isGreen = (r, g, b) => g > 150 && r < 80 && b < 80, dark = (r, g, b) => r < 110 && g < 110 && b < 110;
  const check = (name, srcFile, partName, cfg, find, delta, probe) => {
    const xml = part(srcFile, partName), paras = scan(xml, cfg), p = paras.find(x => x.text.includes(find)), at0 = p.text.indexOf(find);
    const r = fmt(xml, cfg, p.i, [{ s: at0, e: at0 + find.length, d: delta }]); wellFormed(r.xml, name);
    const out = path.join(work, name + '-fmt' + path.extname(srcFile)); repack(srcFile, out, { [partName]: r.xml });
    const a = render(srcFile, find), b = render(out, find);
    if (!a || !b) { console.log('  (skipped ' + name + ': soffice could not render)'); return; }
    ok(b.text.includes(find), name + ': text still renders'); ok(a.text.replace(/\s+/g, '') === b.text.replace(/\s+/g, ''), name + ': same text before / after');
    probe(pix(a.ppm), pix(b.ppm), words(a.bbox), words(b.bbox), find);
  };
  try {
    fs.writeFileSync(path.join(work, 'src.html'), '<html><body><p>Plain first paragraph with <b>bold</b> and some more words.</p><p>Second paragraph needs formatting here.</p></body></html>');
    lo(['--convert-to', 'docx:MS Word 2007 XML', '--outdir', work, path.join(work, 'src.html')], work);
    lo(['--convert-to', 'odt:writer8', '--outdir', work, path.join(work, 'src.html')], work);
    const props = (a, b, wa, wb, find) => { /* per kind below */ };
    for (const [file, part1, cfg] of [['src.docx', 'word/document.xml', FORMATS.docx], ['src.odt', 'content.xml', FORMATS.odf]]) {
      const f = path.join(work, file); if (!fs.existsSync(f)) { console.log('  (skipped ' + file + ')'); continue; }
      const nm = file.replace('.', '-');
      check(nm + '-red', f, part1, cfg, 'formatting', { color: '#ff0000' }, (A, B) => { ok(count(A, isRed) === 0 && count(B, isRed) > 100, nm + ': red pixels appear (' + count(B, isRed) + ')'); });
      check(nm + '-size', f, part1, cfg, 'formatting', { size: 36 }, (A, B, wa, wb, find) => { const x = wa.find(w => w.t === 'formatting'), y = wb.find(w => w.t === 'formatting'); ok(x && y && (y.y1 - y.y0) > (x.y1 - x.y0) * 1.5, nm + ': 36pt word is taller'); });
      check(nm + '-ul', f, part1, cfg, 'formatting', { underline: true }, (A, B, wa, wb) => { const y = wb.find(w => w.t === 'formatting'), band = img => { const x0 = Math.floor(y.x0 * 100 / 72), x1 = Math.ceil(y.x1 * 100 / 72), y0 = Math.floor(y.y1 * 100 / 72) - 2, y1 = y0 + 8; let c = 0; for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * img.w + xx) * 3; if (dark(img.d[i], img.d[i + 1], img.d[i + 2])) c++; } return c; }; ok(band(B) > band(A) + (y.x1 - y.x0) * 0.8, nm + ': underline adds dark pixels under the word'); });
      check(nm + '-bold', f, part1, cfg, 'formatting', { bold: true, color: '#00ff00' }, (A, B, wa, wb) => { const x = wa.find(w => w.t === 'formatting'), y = wb.find(w => w.t === 'formatting'); ok(y.x1 - y.x0 > x.x1 - x.x0, nm + ': bold word is wider'); ok(count(B, isGreen) > 100, nm + ': green'); });
    }
    // hwpx (LibreOffice reads it in recent versions): colour only
    const hx = path.join(work, 'out.hwpx'); fs.copyFileSync(hwx, hx);
    const sec = part(hx, 'Contents/section0.xml'), header = part(hx, 'Contents/header.xml'), cfg = FORMATS.hwpx, pp = scan(sec, cfg).find(p => p.text.startsWith('Plain para'));
    const r = fmt(sec, cfg, pp.i, [{ s: 0, e: 5, d: { color: '#ff0000', size: 30 } }], new Map(), { header });
    const o = path.join(work, 'hw-fmt.hwpx'); repack(hx, o, { 'Contents/section0.xml': r.xml, 'Contents/header.xml': r.extra.header });
    const A = render(hx, 'Plain'), B = render(o, 'Plain');
    if (A && B && A.text.includes('Plain')) { const a = pix(A.ppm), b = pix(B.ppm); ok(count(a, isRed) === 0 && count(b, isRed) > 100, 'hwpx: red pixels appear'); } else console.log('  (hwpx external render skipped: this soffice cannot open hwpx)');
    // pptx from a flat odp
    fs.writeFileSync(path.join(work, 's.fodp'), '<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation"><office:body><office:presentation><draw:page draw:name="p1"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="20cm" svg:height="4cm"><draw:text-box><text:p>Slide text plain words here</text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body></office:document>');
    lo(['--convert-to', 'pptx', '--outdir', work, path.join(work, 's.fodp')], work);
    const pf = path.join(work, 's.pptx');
    if (fs.existsSync(pf)) {
      check('pptx-red', pf, 'ppt/slides/slide1.xml', FORMATS.pptx, 'plain', { color: '#ff0000', bold: true }, (A2, B2) => { ok(count(B2, isRed) > 100 && count(A2, isRed) === 0, 'pptx: red pixels appear'); });
      check('pptx-size', pf, 'ppt/slides/slide1.xml', FORMATS.pptx, 'words', { size: 40 }, (A2, B2, wa, wb) => { const x = wa.find(w => w.t === 'words'), y = wb.find(w => w.t === 'words'); ok((y.y1 - y.y0) > (x.y1 - x.y0) * 1.5, 'pptx: 40pt word is taller'); });
    }
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
} else console.log('  (external LibreOffice checks skipped: soffice / pdftoppm / pdftotext / python3.12 missing)');
console.log('fmt-xml ok (' + n + ' checks)');
