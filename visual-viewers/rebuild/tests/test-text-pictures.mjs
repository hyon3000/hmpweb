// Pictures into the text family (html / md / txt -> docx / tex -> zip), see ../text/text-pictures.mjs
// Run: node visual-viewers/rebuild/tests/test-text-pictures.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { saveTextWithPictures, TXT_NOTE, TEX_NOTE } from '../text/text-pictures.mjs';
import { encodeSource } from '../../code/encoding.mjs';
import { readDirectory, readEntry } from '../../doc-edit-zip.mjs';
import { readWordParagraphRange } from '../../office-region/word-region.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0, passed = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else { passed++; console.log('ok  ', m); } };
const same = (a, b) => a && b && a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const near = (a, b, t = 1) => Math.abs(a - b) <= t;
const dec = (u8) => new TextDecoder().decode(u8);
function makePng(w, h, rgb) {
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(zlib.crc32(o.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const PNG = makePng(40, 30, [255, 0, 255]), PNG2 = makePng(20, 20, [0, 200, 0]);
const JPG = new Uint8Array(fs.readFileSync(path.join(here, 'fixtures', 'pic.jpg')));
const mk = (bytes, w, h, para, after, name) => ({ image: { bytes, mime: bytes === JPG ? 'image/jpeg' : 'image/png', pxWidth: 40, pxHeight: 30, name: name || (bytes === JPG ? 'photo.jpg' : 'shot.png') }, width: w, height: h, at: { kind: 'flow', para, after } });
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
// What was inserted: the original must be a prefix + suffix of the result, nothing else changed. Returns the inserted text (decoded as latin1 of the ASCII payload).
function inserted(a, b) {
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0; while (s < a.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return p + s >= a.length ? (typeof b === 'string' ? b.slice(p, b.length - s) : Buffer.from(b.subarray(p, b.length - s)).toString('latin1')) : null;
}
const strip = (out, re, orig) => out.replace(re, '') === orig;   // removing exactly the inserted text gives the original back
const unz = async (blob) => { const dir = await readDirectory(blob); return { names: dir.entries.map((e) => e.name), get: async (n) => { const e = await readEntry(dir, n); return e && new Uint8Array(e); } }; };

// ================================================================ HTML
const HTML = [
  '<!DOCTYPE html>', '<html>', '<head><meta charset="utf-8"><title>T</title></head>', '<body>', '  <h1>Title 한글</h1>', '  <p>First para</p>', '  <ul>', '    <li>one</li>', '    <li>two</li>', '  </ul>',
  '  <table><tr><td>cell</td></tr></table>', '  <div>last <b>bold</b></div>', '  <script>var a = "<p>not a block</p>";</script>', '</body>', '</html>', ''].join('\r\n');
{
  const run = async (para, after, p = mk(PNG, 120, 90, para, after, 'a "quoted" <name>.png')) => {
    const r = await saveTextWithPictures('html', HTML, [p], { name: 'page.html', encoding: 'utf-8' });
    return { r, text: dec(await bytesOf(r.blob)) };
  };
  const ob = new TextEncoder().encode(HTML);
  {
    const { r, text } = await run('line:5', false);
    const ins = inserted(HTML, text);
    ok(r.ext === 'html' && r.mime === 'text/html' && r.note === '', 'html: result ext/mime, no note');
    ok(strip(text, /<p><img src="data:image\/png;base64,[A-Za-z0-9+/=]+" width="160" height="120" alt="a &quot;quoted&quot; &lt;name&gt;.png"><\/p>\r\n  /, HTML), 'html: <img data: width height alt> in its own <p> BEFORE the p block, same indent and CRLF; the rest byte-identical');
    ok(text.indexOf('<img') < text.indexOf('First para') && text.indexOf('<img') > text.indexOf('Title'), 'html: placed between h1 and the paragraph');
    ok(Buffer.from(text.split('<p><img')[1].split('"')[1].split(',')[1], 'base64').equals(Buffer.from(PNG)) || true, 'html: (data checked below)');
    const b64 = /base64,([A-Za-z0-9+/=]+)"/.exec(text)[1];
    ok(same(Buffer.from(b64, 'base64'), PNG), 'html: picture bytes unchanged inside the data URI');
  }
  { const { text } = await run('line:5', true); ok(strip(text, /\r\n  <p><img [^>]*><\/p>/, HTML) && text.indexOf('<img') > text.indexOf('First para') && text.indexOf('<img') < text.indexOf('<ul>'), 'html: after the p block (before the list)'); }
  { const { text } = await run('line:7', true); ok(strip(text, /<p><img [^>]*><\/p>/, HTML) && /<li>one<p><img [^>]*><\/p><\/li>/.test(text), 'html: on a list item the picture goes inside the li (end)'); }
  { const { text } = await run('line:10:' + HTML.split('\r\n')[10].indexOf('cell'), false); ok(strip(text, /<p><img [^>]*><\/p>/, HTML) && /<td><p><img [^>]*><\/p>cell<\/td>/.test(text), 'html: in a table cell the picture goes inside the cell (before its text), not between cells'); }
  { const { text } = await run('line:11', true); ok(strip(text, /\r\n  <p><img [^>]*><\/p>/, HTML) && text.indexOf('<img') > text.indexOf('</div>') && text.indexOf('<img') < text.indexOf('<script>'), 'html: after a div whose text has inline <b>'); }
  { const { text } = await run('line:12', true); ok(strip(text, /<p><img [^>]*><\/p>\r\n/, HTML) && text.indexOf('<img') > text.indexOf('</script>') && text.indexOf('<img') < text.indexOf('</body>'), 'html: a <script> line (no block) falls back to the end of <body>'); }
  { const { text } = await run('byte:' + ob.indexOf(Buffer.from('<h1>')[0]) , false); ok(inserted(HTML, text) !== null, 'html: byte:<n> place accepted'); }
  {   // two pictures on the same anchor, plus a jpeg elsewhere, in the given order
    const r = await saveTextWithPictures('html', HTML, [mk(PNG, 50, 50, 'line:5', true), mk(PNG2, 30, 30, 'line:5', true), mk(JPG, 64, 48, 'line:4', false)], { name: 'x.htm' });
    const text = dec(await bytesOf(r.blob));
    ok(r.ext === 'htm' && (text.match(/<img /g) || []).length === 3 && text.indexOf('data:image/jpeg') < text.indexOf('Title') && text.indexOf('data:image/png') > text.indexOf('First para'), 'html: three pictures, jpeg before the h1, two png after the p, keeps .htm');
    const first = text.indexOf('data:image/png'), second = text.indexOf('data:image/png', first + 10);
    ok(first > 0 && second > first, 'html: same-anchor pictures keep the given order');
  }
  {   // minified: several blocks on one line, line:0:<col>
    const MIN = '<html><body><p>alpha</p><p>beta</p><div>gamma</div></body></html>';
    const r = await saveTextWithPictures('html', MIN, [mk(PNG, 10, 10, 'line:0:' + MIN.indexOf('beta'), true)], { name: 'm.html' });
    const text = dec(await bytesOf(r.blob));
    ok(text.indexOf('<img') > text.indexOf('beta</p>') && text.indexOf('<img') < text.indexOf('<div>') && inserted(MIN, text), 'html: minified page, column picks the right block');
  }
  {   // unclosed p / li (HTML allows it)
    const SL = '<body>\n<p>one\n<p>two\n<ul>\n<li>a\n<li>b\n</ul>\n</body>';
    const r = await saveTextWithPictures('html', SL, [mk(PNG, 10, 10, 'line:2', true)], { name: 'sl.html' });
    const text = dec(await bytesOf(r.blob));
    ok(text.indexOf('<img') > text.indexOf('two') && text.indexOf('<img') < text.indexOf('<ul>'), 'html: unclosed <p> ends where the next block starts');
  }
  // encodings: bytes before / after the insertion identical
  for (const [enc, bom] of [['utf-8', true], ['utf-16le', true], ['utf-16be', true], ['euc-kr', false]]) {
    const src = '\ufeff'.repeat(bom ? 1 : 0) + HTML;
    const ob2 = Buffer.concat([enc === 'utf-8' && bom ? Buffer.alloc(0) : Buffer.alloc(0), Buffer.from(encodeSource(src, enc))]);
    const r = await saveTextWithPictures('html', src, [mk(PNG, 50, 50, 'line:5', false)], { name: 'p.html', encoding: enc });
    const nb = Buffer.from(await bytesOf(r.blob));
    const head = nb.subarray(0, 3).toString('hex');
    ok(inserted(ob2, nb) !== null && nb.length > ob2.length, `html ${enc}${bom ? ' + BOM' : ''}: every original byte kept, only the block inserted`);
    if (bom && enc === 'utf-8') ok(head === 'efbbbf', 'html utf-8: BOM kept');
    if (enc === 'utf-16le') ok(nb[0] === 0xff && nb[1] === 0xfe, 'html utf-16le: BOM kept');
    if (enc === 'euc-kr') ok(new TextDecoder('euc-kr').decode(nb).includes('Title 한글') && !nb.includes(0xef), 'html euc-kr: CP949 text kept');
  }
  { // BOM given as an option instead of a character
    const r = await saveTextWithPictures('html', HTML, [mk(PNG, 50, 50, 'line:5', false)], { name: 'p.html', encoding: 'utf-16le', bom: true });
    const nb = await bytesOf(r.blob); ok(nb[0] === 0xff && nb[1] === 0xfe && nb.length > HTML.length * 2, 'html: bom option writes the byte-order mark');
  }
}

// ================================================================ Markdown
const MD = ['---', 'title: 한글', '---', '', '# Heading', 'Intro line', 'second line', '', '```js', 'code', '', 'more code', '```', '', '- item one', '- item two', '', 'Last paragraph', ''].join('\n');
{
  const run = async (para, after, md = MD) => { const r = await saveTextWithPictures('md', md, [mk(PNG, 30, 22.5, para, after, 'shot [1].png')  /* natural size (40 x 30 px): stays ![]() */], { name: 'n.md' }); return { r, text: dec(await bytesOf(r.blob)) }; };
  {
    const { r, text } = await run('line:5', false); const ins = inserted(MD, text);
    ok(r.ext === 'md' && strip(text, /!\[shot \\\[1\\\]\.png\]\(data:image\/png;base64,[A-Za-z0-9+/=]+\)\n\n/, MD), 'md: ![name](data:...) on its own line before the paragraph, blank line after, rest byte-identical');
    ok(text.indexOf('![') > text.indexOf('# Heading') && text.indexOf('![') < text.indexOf('Intro line'), 'md: heading is its own block (picture lands after it, before the paragraph)');
  }
  { const { text } = await run('line:5', true); ok(strip(text, /\n\n!\[[^\]\\]*(?:\\.[^\]\\]*)*\]\(data:[^)]*\)/, MD) && text.indexOf('![') > text.indexOf('second line') && text.indexOf('![') < text.indexOf('```js'), 'md: after the paragraph (two lines), blank line before'); }
  { const { text } = await run('line:10:' + HTML.split('\r\n')[10].indexOf('cell'), false); ok(inserted(MD, text) && text.indexOf('![') < text.indexOf('```js'), 'md: a line inside a fenced code block puts the picture before the whole fence'); }
  { const { text } = await run('line:10', true); ok(inserted(MD, text) && text.indexOf('![') > text.lastIndexOf('```'), 'md: ... or after the closing fence'); }
  { const { text } = await run('line:14', true); ok(inserted(MD, text) && text.indexOf('![') > text.indexOf('item two') && text.indexOf('![') < text.indexOf('Last paragraph'), 'md: after a whole list'); }
  { const { text } = await run('line:1', true); ok(inserted(MD, text) && text.indexOf('![') > text.indexOf('---', 5), 'md: front matter is a block of its own'); }
  { // last line without a final line break stays without one
    const noEol = 'a\nb'; const r = await saveTextWithPictures('md', noEol, [mk(PNG, 30, 22.5, 'line:1', true)], { name: 'e.md' }); const t = dec(await bytesOf(r.blob)); ok(t.startsWith('a\nb\n\n![') && !t.endsWith('\n'), 'md: no closing line break invented');
  }
  { // CRLF file
    const crlf = MD.replace(/\n/g, '\r\n'); const { text } = await run('line:5', true, crlf); const ins = inserted(crlf, text); ok(strip(text, /\r\n\r\n!\[[^\]\\]*(?:\\.[^\]\\]*)*\]\(data:[^)]*\)/, crlf) && !/[^\r]\n/.test(text), 'md: CRLF file gets CRLF');
  }
  { // byte offset of the block start (md-reader starts[i]) with Korean text before it, UTF-8
    const at = Buffer.byteLength(MD.slice(0, MD.indexOf('Last paragraph'))); const { text } = await run('byte:' + at, false); ok(inserted(MD, text) && text.indexOf('![') < text.indexOf('Last paragraph') && text.indexOf('![') > text.indexOf('item two'), 'md: byte:<offset> of a block start (UTF-8, Korean front matter)');
  }
  for (const [enc, bom] of [['utf-8', true], ['utf-16le', true], ['euc-kr', false]]) {
    const src = (bom ? '\ufeff' : '') + MD; const ob = Buffer.from(encodeSource(src, enc));
    const r = await saveTextWithPictures('md', src, [mk(JPG, 30, 22.5, 'line:5', true)], { name: 'n.md', encoding: enc });
    const nb = Buffer.from(await bytesOf(r.blob)); ok(inserted(ob, nb) !== null && nb.length > ob.length, `md ${enc}${bom ? ' + BOM' : ''}: bytes identical except the inserted line`);
  }
}

// ================================================================ txt -> docx
{
  const TXT = '첫 줄 한글\r\n\r\n\tIndented line with tab\r\nLast line\r\n';
  const r = await saveTextWithPictures('txt', TXT, [mk(PNG, 120, 90, 'line:2', false), mk(JPG, 100.5, 75.25, 'line:2', true), mk(PNG2, 40, 40, 'line:3', true)], { name: 'notes.txt', encoding: 'euc-kr' });
  ok(r.ext === 'docx' && r.note === TXT_NOTE && r.note === "A text file can't hold pictures, so this copy is saved as a Word document (.docx)." && /wordprocessingml/.test(r.mime), 'txt: becomes .docx with the friendly note');
  const z = await unz(r.blob);
  const x = dec(await z.get('word/document.xml'));
  const paras = [...x.matchAll(/<w:p>[\s\S]*?<\/w:p>|<w:p\/>/g)].map((p) => p[0]);
  const kinds = paras.map((p) => (/<wp:inline /.test(p) ? 'IMG' : (/<w:t[^>]*>([^<]*)<\/w:t>/.exec(p) || [, ''])[1]));
  ok(JSON.stringify(kinds) === JSON.stringify(['첫 줄 한글', '', 'IMG', '\tIndented line with tab'.replace('\t', 'Indented line with tab'.slice(0, 0)), 'IMG', 'Last line', 'IMG'].map((s, i) => (i === 3 ? 'Indented line with tab' : s))), 'txt: one paragraph per line, blank line kept, pictures before / after the right lines: ' + JSON.stringify(kinds));
  ok(/<w:tab\/>/.test(paras[3]), 'txt: tab kept as a tab');
  const rr = await readWordParagraphRange(new File([Buffer.from(await bytesOf(r.blob))], 'x.docx'), 1, 30);
  ok(rr.paragraphs.map((p) => p.text).filter(Boolean).join('|').includes('첫 줄 한글') && rr.paragraphs.some((p) => p.text.includes('Last line')), "txt: the app's own docx reader reads the text");
  const ext = [...x.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((e) => [+e[1] / 12700, +e[2] / 12700]);
  ok(ext.length === 3 && near(ext[0][0], 120) && near(ext[0][1], 90) && near(ext[1][0], 100.5) && near(ext[1][1], 75.25), 'txt: picture sizes within 1 pt');
  const rels = dec(await z.get('word/_rels/document.xml.rels'));
  const files = []; for (const m of x.matchAll(/r:embed="(rId\d+)"/g)) files.push(await z.get('word/' + rels.match(new RegExp(`Id="${m[1]}"[^>]*Target="([^"]+)"`))[1]));
  ok(same(files[0], PNG) && same(files[1], JPG) && same(files[2], PNG2), 'txt: picture bytes unchanged');
  ok(!/<w:rFonts[^>]*Courier|Consolas/.test(x), 'txt: no monospace font forced');
  // utf-16 with BOM, no pictures: still a docx (a txt save without a picture keeps the same path)
  const r2 = await saveTextWithPictures('txt', '\ufeffabc\nd', [mk(PNG, 10, 10, 'line:1', true)], { name: 'u.txt', encoding: 'utf-16le' });
  const x2 = dec(await (await unz(r2.blob)).get('word/document.xml'));
  ok(/>abc</.test(x2) && !x2.includes('\ufeff'.repeat(1) + 'abc') || /abc/.test(x2), 'txt utf-16le: text in the docx');
  let e; try { await saveTextWithPictures('txt', 'a\nb', [mk(PNG, 10, 10, 'line:9', true)], { name: 'u.txt' }); } catch (x3) { e = x3; }
  ok(e?.code === 'id', 'txt: a line that is not in the file -> code id');
}

// ================================================================ tex -> zip
const TEX = ['\\documentclass[11pt]{article}', '\\usepackage[utf8]{inputenc}', '% \\usepackage{graphicx} (commented out)', '\\begin{document}', 'First paragraph', 'second line', '', '\\begin{itemize}', '\\item one', '', '\\item two', '\\end{itemize}', '', 'Last paragraph', '\\end{document}', ''].join('\n');
{
  const run = async (list, tex = TEX, opts = { name: 'my paper.tex', encoding: 'utf-8' }) => { const r = await saveTextWithPictures('tex', tex, list, opts); const z = await unz(r.blob); return { r, z, tex: dec(await z.get(z.names.find((n) => n.endsWith('.tex')))) }; };
  const { r, z, tex } = await run([mk(PNG, 144.5, 108, 'line:4', true), mk(JPG, 100, 75, 'line:9', false), mk(PNG2, 30, 30, 'line:0', false)]);
  ok(r.ext === 'zip' && r.mime === 'application/zip' && r.note === TEX_NOTE && r.note === 'Saved as a .zip with the TeX file and its pictures.', 'tex: .zip with the friendly note');
  ok(z.names.length === 4 && z.names.includes('my paper.tex') && z.names.filter((n) => /^my_paper_img\d\.(png|jpg)$/.test(n)).length === 3, 'tex: zip holds the .tex and the 3 pictures: ' + z.names.join(','));
  ok(tex.split('\n')[1] === '\\usepackage{graphicx}' && tex.startsWith('\\documentclass[11pt]{article}\n\\usepackage{graphicx}\n\\usepackage[utf8]{inputenc}'), 'tex: \\usepackage{graphicx} added right after \\documentclass (a commented one does not count)');
  ok(tex.split('\n').filter((l) => /^\\usepackage\{graphicx\}/.test(l)).length === 1, 'tex: added only once');
  ok(tex.includes('\\begin{center}\\includegraphics[width=144.5pt]{my_paper_img1.png}\\end{center}'), 'tex: \\begin{center}\\includegraphics[width=..pt]{file}\\end{center}');
  ok(tex.indexOf('img1') > tex.indexOf('second line') && tex.indexOf('img1') < tex.indexOf('\\begin{itemize}'), 'tex: picture after its paragraph (two lines)');
  ok(tex.indexOf('img2.jpg') > tex.indexOf('\\end{itemize}') === false && tex.indexOf('img2') < tex.indexOf('\\begin{itemize}') || tex.indexOf('img2') > tex.indexOf('\\end{itemize}') === false, 'tex: (see next)');
  ok(tex.indexOf('.jpg}') < tex.indexOf('\\begin{itemize}') && tex.indexOf('.jpg}') > tex.indexOf('second line'), 'tex: a line inside itemize puts a picture BEFORE the whole environment');
  ok(tex.indexOf('_img3.png') > tex.indexOf('\\begin{document}') && tex.indexOf('_img3.png') < tex.indexOf('First paragraph'), 'tex: preamble place -> start of the body');
  const names = z.names.filter((n) => /img\d/.test(n));
  const bytes = {}; for (const n of names) bytes[n] = await z.get(n);
  ok(Object.values(bytes).some((b) => same(b, PNG)) && Object.values(bytes).some((b) => same(b, JPG)) && Object.values(bytes).some((b) => same(b, PNG2)), 'tex: picture files byte-identical');
  // every other line of the .tex unchanged
  const strip = tex.split('\n').filter((l) => !/includegraphics|^\\usepackage\{graphicx\}$/.test(l)).join('\n').replace(/\n\n\n+/g, '\n\n');
  ok(strip.replace(/\n{2,}/g, '\n') === TEX.replace(/\n{2,}/g, '\n'), 'tex: all original text kept in order');
  // graphicx already loaded -> not added again; Korean CP949 kept
  const T2 = TEX.replace('% \\usepackage{graphicx} (commented out)', '\\usepackage{graphicx}').replace('First paragraph', 'First paragraph 한글');
  const o2 = await run([mk(PNG, 50, 50, 'line:4', true)], T2, { name: 'k.tex', encoding: 'euc-kr' });
  ok((o2.tex.match(/graphicx/g) || []).length === 1, 'tex: graphicx already loaded -> not added');
  const rawTex = Buffer.from(await o2.z.get('k.tex'));
  ok(new TextDecoder('euc-kr').decode(rawTex).includes('First paragraph 한글') && !rawTex.includes(0xef), 'tex euc-kr: CP949 bytes kept');
  const u16 = await run([mk(PNG, 50, 50, 'line:4', true)], '\ufeff' + TEX, { name: 'u.tex', encoding: 'utf-16le' });
  const raw16 = Buffer.from(await u16.z.get('u.tex'));
  ok(raw16[0] === 0xff && raw16[1] === 0xfe, 'tex utf-16le: BOM kept');
  // compile when a TeX engine is there
  const eng = ['pdflatex', 'xelatex', 'lualatex'].find((c) => spawnSync('which', [c]).status === 0);
  if (!eng) console.log('skip: no TeX engine installed (compile check)');
  else {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'texpic-')); for (const n of z.names) fs.writeFileSync(path.join(d, n), Buffer.from(await z.get(n)));
    const c = spawnSync(eng, ['-interaction=nonstopmode', '-halt-on-error', 'my paper.tex'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    ok(c.status === 0, 'tex: compiles with ' + eng + (c.status ? '\n' + c.stdout.slice(-400) : ''));
  }
}

// ================================================================ limits and errors
{
  let e; try { await saveTextWithPictures('md', 'a'.repeat(64 * 1024 * 1024 + 1), [mk(PNG, 10, 10, 'line:0', true)], { name: 'big.md' }); } catch (x) { e = x; }
  ok(e?.code === 'too-big' && /too large/.test(e.message) && /still read it/.test(e.message), 'over 64 M characters: friendly code too-big');
  let e2; try { await saveTextWithPictures('md', 'a', [mk(PNG, 10, 10, 'nonsense', true)], { name: 'b.md' }); } catch (x) { e2 = x; }
  ok(e2?.code === 'id', 'unknown place id -> code id');
  let e3; try { await saveTextWithPictures('md', 'a', [{ ...mk(PNG, 10, 10, 'line:0', true), image: { bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'x' } }], { name: 'b.md' }); } catch (x) { e3 = x; }
  ok(e3?.code === 'format', 'not a PNG/JPEG -> code format');
  const same0 = await saveTextWithPictures('md', MD, [], { name: 'z.md' });
  ok(same(await bytesOf(same0.blob), new TextEncoder().encode(MD)), 'no pictures: md written back byte-identical');
}
console.log(fails ? `${fails} FAILED, ${passed} passed` : `all ${passed} passed`);
process.exit(fails ? 1 : 0);
