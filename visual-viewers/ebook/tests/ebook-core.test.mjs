// Node tests for the e-book parsers (no browser): EPUB, MOBI/AZW3, FB2, comic archives, damaged and locked files, a 2 GB sparse EPUB.
// Run by test-ebook.py (fixtures come from make_fixtures.py): node ebook-core.test.mjs FIXTURE_DIR [--huge FILE]
import { openAsBlob, readFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.argv[2], hugeIdx = process.argv.indexOf('--huge'), huge = hugeIdx > 0 ? process.argv[hugeIdx + 1] : null;
const V = '?v=225';
const root = new URL('..', import.meta.url).href;
const V2 = '?v=226'; // archive.mjs, comic.mjs and mount.mjs moved to 226 with the shared RAR / 7z readers
const imp = n => import(root + n + (/^(archive|comic|mount)\.mjs$/.test(n) ? V2 : V));
const { openEpub } = await imp('epub.mjs'), { openMobi, palmdocInflate } = await imp('mobi.mjs'), { openFb2 } = await imp('fb2.mjs');
const { openZipArchive, openTarArchive, openRarArchive } = await imp('archive.mjs'), { openZipBook, naturalCompare, BookError, resolvePath } = await imp('zip-reader.mjs');
const { sniffBook } = await imp('mount.mjs'), { parseXml, find } = await imp('xml-lite.mjs');
const open = async n => { const b = await openAsBlob(join(dir, n)); return Object.assign(new File([b], n), {}); };
let bad = 0;
const t = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' ' + info : '')); if (!ok) bad++; };
const code = async fn => { try { await fn(); return null; } catch (e) { return e?.code || ('crash:' + (e?.message || e)); } };

// --- helpers ---
t('naturalCompare orders page2 < page10', ['page10.png', 'page2.png', 'page1.png'].sort(naturalCompare).join() === 'page1.png,page2.png,page10.png');
t('resolvePath handles ../ and %20', resolvePath('OEBPS/text/ch1.xhtml', '../images/a%20b.png') === 'OEBPS/images/a b.png');
t('xml-lite reads attributes and text', find(parseXml('<a xmlns:x="u"><x:b k="v &amp; w">t&lt;</x:b></a>'), 'b').a.k === 'v & w');
t('PalmDOC: literal, space pair, back-reference', new TextDecoder().decode(palmdocInflate(Uint8Array.of(3, 97, 98, 99, 0x80, 0x1b, 0xc1))) === 'abcabcabc A');

// --- EPUB ---
{
  const e = await openEpub(await open('book3.epub'));
  t('EPUB3 metadata', e.meta.title === 'Test Book EN' && e.meta.author === 'Ada Tester' && e.meta.language === 'en' && e.meta.publisher === 'HMP Press', JSON.stringify(e.meta));
  t('EPUB3 spine and TOC (nav, nested)', e.chapters.length === 3 && e.toc.length === 4 && e.toc[2].depth === 1 && e.toc[2].ch === 1, JSON.stringify(e.toc.map(x => [x.title, x.depth, x.ch])));
  t('EPUB3 cover', (await e.cover())?.type === 'image/png');
  t('EPUB3 chapter text', (await e.rawHtml(2)).includes('zebraword'));
  const e2 = await openEpub(await open('book2.epub'));
  t('EPUB2 NCX TOC and cover', e2.toc.length === 3 && (await e2.cover()) != null);
  t('RTL EPUB direction', (await openEpub(await open('rtl.epub'))).rtl === true && e.rtl === false);
  t('EPUB with obfuscated fonts opens', (await openEpub(await open('fontobf.epub'))).chapters.length === 3);
  t('DRM EPUB refused with code drm', (await code(async () => openEpub(await open('drm.epub')))) === 'drm');
  t('garbage .epub -> friendly BookError', ['corrupt', 'not-epub'].includes(await code(async () => openEpub(await open('garbage.epub')))));
  t('truncated .epub -> friendly BookError', ['corrupt', 'missing', 'not-epub', 'unsupported'].includes(await code(async () => openEpub(await open('trunc.epub')))), String(await code(async () => openEpub(await open('trunc.epub')))));
  t('empty .epub -> friendly BookError', ['corrupt', 'not-epub'].includes(await code(async () => openEpub(await open('empty.epub')))));
}
// --- sniffing ---
{
  const k = async n => (await sniffBook(await open(n))).kind;
  t('sniff: epub / mobi / azw3 / fb2 / fb2.zip / cbz / cbr(rar) / cbt / djvu / 7z', [await k('book3.epub'), await k('book.mobi'), await k('book.azw3'), await k('book.fb2'), await k('book.fb2.zip'), await k('book.cbz'), await k('stored4.cbr'), await k('book.cbt'), await k('book.djvu'), await k('stub.cb7'), await k('book7.cb7')].join() === 'epub,mobi,mobi,fb2,fb2zip,comic,rar,tar,djvu,7z,7z');
  t('sniff: a zip named .cbr is read as a zip', await k('zipnamedcbr.cbr') === 'comic');
  t('sniff: Palm .prc text book', await k('plain.prc') === 'mobi');
  t('sniff: DRM azw is a mobi (refused later)', await k('drm.azw') === 'mobi');
}
// --- MOBI ---
for (const name of ['book.mobi', 'huff.mobi']) {
  const m = await openMobi(await open(name));
  t(name + ' EXTH title/author/language', m.meta.title === 'Test Mobi Book' && m.meta.author === 'Mobi Author' && m.meta.language === 'en', JSON.stringify(m.meta));
  const exp = readFileSync(join(dir, name + '.expected'));
  const got = await m.rawBytes(0, 1e9);
  t(name + ' text identical after ' + (name.startsWith('huff') ? 'HUFF/CDIC' : 'PalmDOC + trailing entries') + ' decoding', Buffer.compare(Buffer.from(got), exp) === 0, `${got.length} vs ${exp.length}`);
  t(name + ' sections split at page breaks (3)', m.chapters.length === 3, String(m.chapters.length));
  t(name + ' contents from headings', m.toc.map(x => x.title).join('|') === 'First Chapter|Second Chapter|Third Chapter', JSON.stringify(m.toc.map(x => x.title)));
  const h1 = await m.rawHtml(1);
  t(name + ' filepos link becomes an internal link and anchor', /href="hmpfp:\d+"/.test(h1) && (await m.rawHtml(2)).includes('<a id="fp'), '');
  t(name + ' UTF-8 text decoded (Japanese, accents)', h1.includes('日本語のテキスト') && h1.includes('Ünïcödé'));
  t(name + ' cover is the first picture', (await m.cover())?.type === 'image/png');
}
{
  const m = await openMobi(await open('plain.prc')); t('PalmDOC plain text book opens', m.chapters.length >= 1 && m.meta.title.length > 0);
  t('DRM mobi (Mobipocket encryption) refused', (await code(async () => openMobi(await open('drm.azw')))) === 'drm');
  t('truncated mobi -> friendly BookError', ['corrupt'].includes(await code(async () => openMobi(await open('trunc.mobi')))), String(await code(async () => openMobi(await open('trunc.mobi')))));
  const a = await openMobi(await open('book.azw3'));
  t('KF8 title/author', a.meta.title === 'Test Azw3 Book' && a.meta.author === 'Kindle Author');
  t('KF8 files rebuilt from SKEL/DIV (2 files)', a.chapters.length === 2, String(a.chapters.length));
  t('KF8 contents from NCX incl. nesting', a.toc.length === 3 && a.toc[2].depth === 1 && a.toc.map(x => x.title).join('|') === 'Kindle Chapter 1|Kindle Chapter 2|Nested Section', JSON.stringify(a.toc));
  const h = await a.rawHtml(0);
  t('KF8 chunk inserted into the skeleton in order', h.indexOf('Kindle paragraph 39') > 0 && h.indexOf('Kindle paragraph 39') < h.indexOf('Tail of chapter 1') && h.indexOf('Tail of chapter 1') < h.indexOf('</body>') && h.indexOf('<body') < h.indexOf('Kindle Chapter 1'));
  t('KF8 kindle: references mapped (flow/embed/pos)', h.includes('hmpflow:1') && h.includes('hmpimg:1') && h.includes('hmppos:2:0') && !h.includes('kindle:'), h.slice(0, 160));
  t('KF8 cover', (await a.cover())?.type === 'image/png');
  const j = await openMobi(await open('joint.azw3'));
  t('combined MOBI 6 + KF8 file opens as KF8 (boundary record)', j.chapters.length === 2 && j.toc.length === 3 && j.meta.title === 'Test Azw3 Book' && (await j.rawHtml(0)).includes('Kindle paragraph 39'), j.meta.title + ' ' + j.chapters.length);
}
// --- FB2 ---
for (const [name, zip] of [['book.fb2', false], ['utf8.fb2', false], ['book.fb2.zip', true]]) {
  const f = await open(name); const s = await sniffBook(f);
  const b = await openFb2(f, { zip: s.zip, entry: s.entry });
  t(name + ' metadata (Cyrillic)', b.meta.title === 'Тестовая книга FB2' && b.meta.author === 'Иван Тестов' && b.meta.language === 'ru', JSON.stringify(b.meta));
  t(name + ' chapters: title page, 2 sections, notes', b.chapters.length === 4 && b.chapters.map(c => c.title).join('|') === 'Title|Глава первая|Глава вторая|Notes', b.chapters.map(c => c.title).join('|'));
  const h = await b.rawHtml(1);
  t(name + ' text decoded', h.includes('Привет, мир!') && h.includes('<strong>жирный</strong>') && h.includes('class="poem"') && h.includes('data-hmp-bin="pic.png"') && h.includes('<h2 class="title">'), h.slice(0, 120));
  t(name + ' footnote link and notes chapter', h.includes('href="#n1"') && (await b.rawHtml(3)).includes('Текст сноски'));
  t(name + ' cover picture', (await b.cover())?.type === 'image/png');
}
// --- comics ---
{
  const z = await openZipArchive(await open('book.cbz'));
  const IMG = /\.png$/i, pages = z.entries.map(e => e.name).filter(n => IMG.test(n) && !/(^|\/)(__MACOSX\/|\.)/.test(n)).sort(naturalCompare);
  t('CBZ 200 pages in natural order', pages.length === 200 && pages[0] === 'comic/page1.png' && pages[9] === 'comic/page10.png' && pages[199] === 'comic/page200.png');
  t('CBZ page bytes are a PNG', (await (await z.blob('comic/page7.png')).slice(0, 4).arrayBuffer()).byteLength === 4 && new Uint8Array(await (await z.blob('comic/page7.png')).slice(1, 4).arrayBuffer()).join() === '80,78,71');
  const tar = await openTarArchive(await open('book.cbt')); t('CBT lists 12 pages', tar.entries.length === 12 && new Uint8Array(await (await tar.blob('pages/p003.png')).slice(1, 4).arrayBuffer()).join() === '80,78,71');
  for (const n of ['stored4.cbr', 'stored5.cbr']) {
    const r = await openRarArchive(await open(n)); const b = new Uint8Array(await (await r.blob('page3.png')).arrayBuffer());
    t(n + ' (RAR stored) lists and reads pages', r.entries.length === 8 && !r.packed && b[1] === 80 && b[2] === 78, `${r.entries.length}`);
  }
  t('packed RAR: the page is unpacked by the shared reader (the fixture holds no real LZ data, so a friendly error)', ['rar-packed', 'corrupt'].includes(await code(async () => (await openRarArchive(await open('packed.cbr'))).bytes('page1.png'))));
  t('encrypted RAR refused', (await code(async () => openRarArchive(await open('encrypted.cbr')))) === 'encrypted');
}
// --- huge sparse EPUB ---
if (huge) {
  global.gc?.(); const before = process.memoryUsage().rss, t0 = performance.now();
  const f = await openAsBlob(huge); const file = Object.assign(new File([f], 'huge.epub'), {});
  const e = await openEpub(file); const html = await e.rawHtml(0); const ms = performance.now() - t0;
  const grew = (process.memoryUsage().rss - before) / 1048576;
  t('huge EPUB (' + (file.size / 2 ** 30).toFixed(1) + ' GiB) opens in under 3 s', ms < 3000 && html.includes('Chapter 1') && e.chapters.length === 2, ms.toFixed(0) + ' ms');
  t('huge EPUB memory stays flat (rss growth < 120 MB)', grew < 120, grew.toFixed(1) + ' MB');
}
for (const [flag, kind] of [['--bigmobi', 'MOBI'], ['--bigfb2', 'FB2']]) {
  const i = process.argv.indexOf(flag); if (i < 0) continue;
  global.gc?.(); const before = process.memoryUsage().rss, t0 = performance.now();
  const f = await openAsBlob(process.argv[i + 1]); const file = Object.assign(new File([f], 'big.' + kind.toLowerCase()), {});
  const b = kind === 'MOBI' ? await openMobi(file) : await openFb2(file); const html = await b.rawHtml(kind === "FB2" ? 1 : 0); const ms = performance.now() - t0, grew = (process.memoryUsage().rss - before) / 1048576;
  t('big ' + kind + ' (' + (file.size / 2 ** 20).toFixed(0) + ' MiB) opens and shows its first section', html.length > 100 && b.chapters.length >= 3, ms.toFixed(0) + ' ms');
  t('big ' + kind + ' memory stays flat (rss growth < 150 MB)', grew < 150, grew.toFixed(1) + ' MB');
}
console.log(bad ? `\n${bad} node test(s) FAILED` : '\nnode tests passed'); process.exit(bad ? 1 : 0);
