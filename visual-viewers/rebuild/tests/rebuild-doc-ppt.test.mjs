// Run: node visual-viewers/rebuild/tests/rebuild-doc-ppt.test.mjs   (Node 20+; no dependencies)
// Fixtures were authored by converting small hand-written HTML / flat-ODP files with LibreOffice (see README.md).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as doc from '../doc/doc-rebuild.mjs';
import * as ppt from '../ppt/ppt-rebuild.mjs';
import { paragraphs as docParas } from '../doc/doc-model.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const blob = (n) => new Blob([fs.readFileSync(path.join(dir, n))]);
let fails = 0;
const check = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };

// minimal ZIP reader: central directory, inflate, CRC
function unzip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const out = new Map();
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), cs = buf.readUInt32LE(p + 20), us = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28), start = off + 30 + lnl + lel;
    const raw = buf.subarray(start, start + cs), data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    if (data.length !== us || zlib.crc32(data) !== crc) throw new Error('bad entry ' + name);
    out.set(name, data); p += 46 + nl + el + cl;
  }
  return out;
}

// ---- DOC ----
{
  const m = await doc.load(blob('t1.doc'));
  const ps = [...docParas(m)];
  const text = ps.map((p) => p.runs.map((r) => r.text ?? '').join('')).join('\n');
  check(text.includes('Quarterly Report') && text.includes('한글 텍스트') && text.includes('A2 bold'), 'doc: text incl. Korean and table cell');
  check(ps[0].style.heading === 1 && ps[0].runs[0].bold && ps[0].runs[0].points === 24, 'doc: heading style, bold, 24pt');
  check(ps[1].runs.some((r) => r.color === '#ff0000' && r.text === 'red text'), 'doc: red run');
  check(m.blocks.some((b) => b.kind === 'table' && b.rows.length === 2 && b.rows[0].cells.length === 3), 'doc: 2x3 table');
  check(ps.some((p) => p.style.list?.kind === 'bullet'), 'doc: bullet list');
  check(ps.some((p) => p.runs.some((r) => r.link === 'https://example.com/x')), 'doc: hyperlink target');
  check(doc.paragraphs(m).length === ps.length && doc.paragraphs(m)[0].text === 'Quarterly Report', 'doc: paragraphs() -> [{id,text}]');
  const n = doc.applyEdits(m, [{ id: 'p1.r1', offset: 0, remove: 4, insert: 'STRONG' }, { id: 'p0', offset: 0, remove: 9, insert: 'Annual' }, { id: 'p2', text: 'Replaced 한글' }]);
  check(n === 3 && ps[2].runs[0].text === 'Replaced 한글' && ps[2].runs[0].points === 12, 'doc: 3 edits applied, formatting of first run kept');
  const bad = (f) => { try { f(); return null; } catch (e) { return e.code; } };
  check(bad(() => doc.applyEdits(m, [{ id: 'nope', text: 'x' }])) === 'id' && bad(() => doc.applyEdits(m, [{ id: 'p3', offset: 99, remove: 1 }])) === 'range', 'doc: unknown id / bad range throw');
  const out = Buffer.from(await (await doc.save(m)).arrayBuffer());
  const z = unzip(out);
  const x = z.get('word/document.xml').toString();
  check(x.includes('STRONG') && x.includes('Annual Report') && x.includes('<w:tbl>') && x.includes('w:hyperlink'), 'doc: docx has edits, table, hyperlink');
  check(['[Content_Types].xml', 'word/styles.xml', 'word/numbering.xml', '_rels/.rels'].every((n) => z.has(n)), 'doc: docx parts present');
  const { readWordParagraphRange } = await import('../../office-region/word-region.mjs');
  const rr = await readWordParagraphRange(new File([out], 'x.docx'), 1, 20);
  check(rr.paragraphs.some((p) => p.text.includes('STRONG')), "doc: viewer's own docx reader sees the edit");
  const m2 = await doc.load(blob('t2.doc'));
  check(m2.media.length === 2 && m2.media[0].mime === 'image/png', 'doc: 2 inline PNGs kept');
  const z2 = unzip(Buffer.from(await (await doc.save(m2)).arrayBuffer()));
  check(z2.has('word/media/image1.png') && z2.has('word/media/image2.png'), 'doc: pictures written');
  check(m2.blocks.some((b) => b.kind === 'pageBreak') && [...docParas(m2)].some((p) => p.style.list?.kind === 'decimal'), 'doc: page break + numbered list');
}
// ---- limits / damaged input ----
{
  check(doc.canEdit(30 * 1024 * 1024).ok === false && /too large/.test(doc.canEdit(30 * 1024 * 1024).reason), 'doc: size limit message');
  check(ppt.canEdit(60 * 1024 * 1024).ok === false, 'ppt: size limit');
  let e1; try { await doc.load(new Blob([new Uint8Array(30 * 1024 * 1024)])); } catch (e) { e1 = e; }
  check(e1?.code === 'too-big' && e1.tooBigNote, 'doc: oversized file refused before parsing (code too-big)');
  const good = fs.readFileSync(path.join(dir, 't1.doc'));
  let survived = 0, threw = 0, seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 150; i++) {
    const b = Buffer.from(good); for (let k = 0; k < 20; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try { await doc.save(await doc.load(new Blob([b]))); survived++; } catch (e) { threw++; if (!['format', 'corrupt', 'protected', 'too-big'].includes(e.code)) { fails++; console.log('unclassified', e); } }
  }
  check(survived + threw === 150, `doc: 150 corrupted files -> ${survived} loaded, ${threw} refused, none crashed`);
  const goodP = fs.readFileSync(path.join(dir, 't1.ppt')); survived = 0; threw = 0;
  for (let i = 0; i < 100; i++) {
    const b = Buffer.from(goodP); for (let k = 0; k < 20; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try { await ppt.save(await ppt.load(new Blob([b]))); survived++; } catch { threw++; }
  }
  check(survived + threw === 100, `ppt: 100 corrupted files -> ${survived} loaded, ${threw} refused, none crashed`);
  let e2; try { await doc.load(new Blob([Buffer.from('not an office file at all')])); } catch (e) { e2 = e; }
  check(e2 && e2.code === 'format' && /view it normally/.test(e2.message), 'doc: garbage gives a friendly line');
}
// ---- PPT ----
{
  const m = await ppt.load(blob('t1.ppt'));
  check(m.slides.length === 2 && m.size.w === 6350, 'ppt: 2 slides, slide size');
  const s0 = m.slides[0];
  check(s0.bg === '#223344', 'ppt: slide background colour');
  const t0 = s0.shapes[0].paragraphs[0].runs;
  check(t0[0].text.startsWith('Deck Title') && t0[0].bold && t0[0].points === 28 && t0[0].color === '#ffffff' && t0[1].text === '한글', 'ppt: title runs (bold/size/colour/Korean)');
  check(s0.shapes.some((s) => s.kind === 'picture') && m.media.length === 1 && m.media[0].mime === 'image/png', 'ppt: picture kept');
  check(s0.shapes.some((s) => s.geom === 'ellipse') && s0.shapes.some((s) => s.geom === 'roundRect'), 'ppt: autoshape geometry');
  check(Math.abs(s0.shapes[0].x - 454) < 3 && Math.abs(s0.shapes[0].y - 227) < 3, 'ppt: shape position (2cm,1cm in 1/576 in)');
  const r = ppt.applyEdits(m, [{ id: 's0.sh1.p0', offset: 0, remove: 6, insert: 'EDITED' }]);
  check(r === 1, 'ppt: edit applied');
  const out = Buffer.from(await (await ppt.save(m)).arrayBuffer());
  const z = unzip(out);
  check(z.get('ppt/slides/slide1.xml').toString().includes('EDITED line one') && z.has('ppt/slides/slide2.xml') && z.has('ppt/media/image1.png'), 'ppt: pptx has edit, 2 slides, media');
  const { buildSlidePackage } = await import('../../office-region/slide-package.mjs');
  const sp = await buildSlidePackage(new File([out], 'x.pptx'), 1);
  check(sp.blob.size > 0, "ppt: viewer's own pptx slide reader accepts the file");
  const m2 = await ppt.load(blob('t2.ppt'));
  check(m2.slides[0].shapes.some((s) => s.paragraphs?.some((p) => p.bullet && p.level === 1)), 'ppt: nested bullet level');
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
