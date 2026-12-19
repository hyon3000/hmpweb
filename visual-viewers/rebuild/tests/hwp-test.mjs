// node hwp-test.mjs : HWP5 -> HWPX and HWPX -> HWPX tests (outputs written to $OUT for external XML / zip checks)
import {buildHwp} from './make-hwp.mjs';
import * as hwp from '../hwp/hwp-rebuild.mjs';
import * as hwpx from '../hwp/hwpx-rebuild.mjs';
import {readHwpRegion} from '../../office-region/hwp-region.mjs';
import {FORMATS, scan} from '../../doc-edit-xml.mjs';
import {readDirectory, readEntry} from '../../doc-edit-zip.mjs';
import fs from 'node:fs';
const OUT = process.env.OUT || '.';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const doc = {
  compress: true, fonts: ['함초롬바탕', 'Arial'],
  charShapes: [{face: 0, height: 1000, color: 0}, {face: 1, height: 1400, color: 0x0000ff, bold: true}, {face: 0, height: 1000, color: 0, italic: true, underline: true}],
  paraShapes: [{align: 0, line: 160}, {align: 3, line: 130}],
  pngs: {1: png},
  sections: [[
    {secd: true, ps: 1, text: '제목: 안녕하세요 HWP', shapes: [[0, 0], [19, 1]]},
    {ps: 0, text: 'Plain paragraph with 한글 and 😀 emoji.', shapes: [[0, 0], [10, 2], [20, 0]]},
    {ps: 0, text: '', table: {rows: 2, cols: 2, cells: [
      {col: 0, row: 0, paras: [{text: 'A1 셀'}]}, {col: 1, row: 0, paras: [{text: 'B1'}, {text: 'B1 second'}]},
      {col: 0, row: 1, paras: [{text: 'A2'}]}, {col: 1, row: 1, paras: [{text: 'B2 text'}]}]}},
    {ps: 0, text: 'After table', shapes: [[0, 0]]},
    {ps: 0, text: '', pic: {bin: 1, w: 8000, h: 6000}},
    {ps: 0, text: 'Last line', shapes: [[0, 1]]},
  ]],
};
const bytes = buildHwp(doc);
fs.writeFileSync(OUT + '/sample.hwp', bytes);
const blob = new Blob([bytes]);
const m = await hwp.load(blob);
const P = hwp.paragraphs(m);
console.log(P.map(p => p.id + ' ' + JSON.stringify(p.text)).join('\n'));
ok(P.length === 11, 'paragraph count (incl. table cells): ' + P.length);
ok(P[0].text === '제목: 안녕하세요 HWP' && P[0].id === '0:0', 'first paragraph, id 0:0');
ok(P[1].text.includes('😀'), 'surrogate pair kept');
ok(P[2].id === '0:2' && P[3].text === 'A1 셀' && P[3].id === '0:3', 'table cell ids follow the table paragraph');
ok(m.sections[0].page.w === 59528 && m.sections[0].page.ml === 8504, 'page definition');
ok(m.bin.size === 1, 'picture read');
ok(m.charShapes[1].bold && m.charShapes[1].height === 1400 && m.charShapes[1].color === '#ff0000', 'char shape (bold, size, colour BGR->RGB)');
ok(m.paras[0].runs.length === 2 && m.paras[1].runs.length === 3, 'runs split at char shape boundaries');
// cross-check with the app's own bounded HWP reader
const reg = await readHwpRegion(blob, 1, 1, 6);
ok(reg.paragraphs[0].text.startsWith('제목'), 'app reader (hwp-region) agrees on text: ' + JSON.stringify(reg.paragraphs.map(p => p.text.slice(0, 12))));
// edit + save
const n = hwp.applyEdits(m, [{id: '0:1', offset: 16, remove: 2, insert: '한국어'}, {id: '0:4', text: 'B1 edited'}, {id: '0:0', text: '새 제목'}]);
ok(n === 3, 'applyEdits');
const out = await hwp.save(m, {title: 'test'});
fs.writeFileSync(OUT + '/out.hwpx', Buffer.from(await out.arrayBuffer()));
const dir = await readDirectory(out);
const names = dir.entries.map(e => e.name);
ok(names[0] === 'mimetype' && dir.entries[0].method === 0, 'mimetype first and stored');
ok(['version.xml', 'META-INF/container.xml', 'Contents/content.hpf', 'Contents/header.xml', 'Contents/section0.xml', 'BinData/image1.png'].every(x => names.includes(x)), 'package parts: ' + names.join(' '));
const sec = new TextDecoder().decode(await readEntry(dir, 'Contents/section0.xml'));
const sc = scan(sec, FORMATS.hwpx);
ok(sc.map(s => s.text).join('|').includes('새 제목') && sc.some(s => s.text === 'B1 edited'), 'saved file readable by the existing HWPX editor scan');
ok(sc.find(s => s.i === 1).text === 'Plain paragraph with 한글 and 😀 emoji.'.slice(0, 16) + '한국어' + 'Plain paragraph with 한글 and 😀 emoji.'.slice(18), 'text edit applied in saved file');
ok(/<hp:tbl [^>]*rowCnt="2" colCnt="2"/.test(sec) && /<hc:img binaryItemIDRef="image1"/.test(sec), 'table and picture written');
ok(/<hh:bold\/>/.test(new TextDecoder().decode(await readEntry(dir, 'Contents/header.xml'))), 'bold char property written');
const png2 = await readEntry(dir, 'BinData/image1.png');
ok(Buffer.compare(Buffer.from(png2), png) === 0, 'picture bytes identical');
// the saved ids are the same ids the HWPX editor uses
const m2 = await hwpx.load(out);
const ids = hwpx.paragraphs(m2);
ok(ids.find(p => p.id === '0:4')?.text === 'B1 edited', 'hwpx ids match hwp ids (0:4)');
// plain hwpx edit -> save -> re-open
hwpx.applyEdits(m2, [{id: '0:5', offset: 0, remove: 0, insert: '>> '}, {id: '0:8', text: 'Last line changed'}]);
const out2 = await hwpx.save(m2);
fs.writeFileSync(OUT + '/out2.hwpx', Buffer.from(await out2.arrayBuffer()));
const m3 = await hwpx.load(out2), p3 = hwpx.paragraphs(m3);
ok(p3.find(p => p.id === '0:5').text === '>> B1 second' || p3.some(p => p.text.startsWith('>> ')), 'hwpx edit round-trip: ' + JSON.stringify(p3.map(p => p.text)));
ok(p3.some(p => p.text === 'Last line changed'), 'second edit');
const d3 = await readDirectory(out2);
ok(Buffer.compare(Buffer.from(await readEntry(d3, 'BinData/image1.png')), png) === 0 && d3.entries[0].name === 'mimetype', 'unchanged parts carried over');
// uncompressed HWP and non-hwp
doc.compress = false;
const m4 = await hwp.load(new Blob([buildHwp(doc)]));
ok(m4.paras.length === 11, 'uncompressed HWP');
try { await hwp.load(new Blob(['not hwp at all'])); ok(false, 'rejects non-hwp'); } catch (e) { ok(e.code === 'format', 'rejects non-hwp friendly'); }
console.log(fail ? 'FAILED ' + fail : 'ALL PASSED');
process.exit(fail ? 1 : 0);
