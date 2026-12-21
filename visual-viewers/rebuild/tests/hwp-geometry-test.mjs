// node hwp-geometry-test.mjs : HWP page definition (header / footer / gutter margins, binding) and paragraph line spacing
// (percent / fixed / between lines / at least, legacy and 5.0.2.5+ fields) survive HWP -> HWPX; the quick section view
// (office-region/hwp-region.mjs) numbers paragraphs exactly like the rebuild reader's ids, also with header / footer /
// text-box paragraphs, and a kept session pages forward without restarting the section.
import {buildHwp} from './make-hwp.mjs';
import * as hwp from '../hwp/hwp-rebuild.mjs';
import {readHwpRegion, openHwpRegion} from '../../office-region/hwp-region.mjs';
import {readDirectory, readEntry} from '../../doc-edit-zip.mjs';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const xmlOf = async (blob, name) => new TextDecoder().decode(await readEntry(await readDirectory(blob), name));

// ---- page definition + line spacing round trip
const doc = {
  compress: true, sectionCount: 1, fonts: ['Arial'], charShapes: [{face: 0, height: 1000}],
  paraShapes: [
    {align: 0, line: 160},                                   // 0: legacy percent 160
    {align: 0, lineType: 1, line: 2000},                     // 1: legacy fixed 2000 HWPUNIT (no 5.0.2.5 fields)
    {align: 0, lineType: 2, line: 300, len: 46},             // 2: legacy "space only" in a short record
    {align: 0, line: 160, line3: 1500, type3: 3},            // 3: 5.0.2.5+ at least 1500
    {align: 0, line: 150, line3: 180, type3: 0},             // 4: 5.0.2.5+ percent 180 (wins over the legacy 150)
    {align: 0, lineType: 1, line: 0},                        // 5: broken fixed 0 -> safe percent 160
  ],
  sections: [[{secd: true, ps: 0, text: 'one', page: {hd: 3000, ft: 2500, gutter: 1200, attr: 1 | (1 << 1), mt: 6000}},
    ...[1, 2, 3, 4, 5].map(ps => ({ps, text: 'p' + ps}))]],
};
const m = await hwp.load(new Blob([buildHwp(doc)]));
const pg = m.sections[0].page;
ok(pg.hd === 3000 && pg.ft === 2500 && pg.gutter === 1200 && pg.binding === 1 && pg.landscape && pg.mt === 6000, 'PAGE_DEF header/footer/gutter/binding read: ' + JSON.stringify(pg));
ok(m.paraShapes.map(p => p.lineType + ':' + p.line).join(' ') === '0:160 1:2000 2:300 3:1500 0:180 1:0', 'line spacing read: ' + m.paraShapes.map(p => p.lineType + ':' + p.line).join(' '));
const out = await hwp.save(m, {title: 't'});
const sec = await xmlOf(out, 'Contents/section0.xml'), head = await xmlOf(out, 'Contents/header.xml');
ok(/<hp:pagePr [^>]*gutterType="LEFT_RIGHT"><hp:margin header="3000" footer="2500" gutter="1200" left="8504" right="8504" top="6000" bottom="4252"\/>/.test(sec), 'margins written: ' + /<hp:pagePr[^]*?<\/hp:pagePr>/.exec(sec)?.[0]);
const ls = [...head.matchAll(/<hh:lineSpacing ([^/]*)\/>/g)].map(x => x[1]);
const want = ['type="PERCENT" value="160"', 'type="FIXED" value="2000"', 'type="BETWEEN_LINES" value="300"', 'type="AT_LEAST" value="1500"', 'type="PERCENT" value="180"', 'type="PERCENT" value="160"'];
ok(ls.length === 6 && want.every((w, i) => ls[i].startsWith(w + ' unit="HWPUNIT"')), 'line spacing written: ' + ls.join(' | '));
// default page (no PAGE_DEF): unchanged defaults
const m0 = await hwp.load(new Blob([buildHwp({...doc, sections: [[{ps: 0, text: 'x'}]]})]));
ok(/<hp:margin header="4252" footer="4252" gutter="0" /.test(await xmlOf(await hwp.save(m0), 'Contents/section0.xml')), 'default margins kept');

// ---- paragraph numbering: hwp-region == hwp-reader ids, with header / footer / text box paragraphs and a table
const num = {
  compress: true, fonts: ['Arial'], charShapes: [{face: 0, height: 1000}], paraShapes: [{align: 0}],
  sections: [[
    {secd: true, text: 'Body one'},
    {text: 'Has header', obj: {id: 'head', code: 16, paras: [{text: 'HEADER TEXT'}, {text: 'HEADER 2'}]}},
    {text: 'Has footer', obj: {id: 'foot', code: 16, paras: [{text: 'FOOTER TEXT'}]}},
    {text: 'Has box', obj: {id: 'gso ', w: 9000, h: 9000, kid: 0x4c, paras: [{text: 'BOX TEXT'}]}},
    {text: '', table: {rows: 1, cols: 2, cells: [{col: 0, row: 0, paras: [{text: 'C1'}, {text: 'C1b'}]}, {col: 1, row: 0, paras: [{text: 'C2'}]}]}},
    {text: 'After all'},
  ], [{secd: true, text: 'Second section'}, {text: 'S2 with header', obj: {id: 'head', code: 16, paras: [{text: 'H'}]}}, {text: 'S2 end'}]],
};
for (const compress of [true, false]) {
  num.compress = compress;
  const blob = new Blob([buildHwp(num)]), mm = await hwp.load(blob), ids = hwp.paragraphs(mm);
  const fromRegion = [];
  for (const s of [1, 2]) { const r = await readHwpRegion(blob, s, 1, 100); for (const p of r.paragraphs) fromRegion.push((s - 1) + ':' + (p.number - 1) + '=' + p.text.replace(/\n$/, '')); }
  const fromReader = ids.map(p => p.id + '=' + p.text);
  ok(fromRegion.join('|') === fromReader.join('|'), `numbering identical (compress ${compress}):\n      region ${fromRegion.join('|')}\n      reader ${fromReader.join('|')}`);
  ok(!fromRegion.some(t => /HEADER|FOOTER|BOX TEXT/.test(t)), 'header/footer/text-box text not mixed into body paragraphs');
}

// ---- sequential ranges reuse the open section cursor (no re-inflate from the section start)
const big = {compress: true, fonts: ['Arial'], charShapes: [{face: 0, height: 1000}], paraShapes: [{align: 0}],
  sections: [[{secd: true, text: 'P1'}, ...Array.from({length: 199}, (_, i) => ({text: 'P' + (i + 2), ...(i % 50 === 7 ? {obj: {id: 'head', code: 16, paras: [{text: 'hdr'}]}} : {})}))]]};
const bigBlob = new Blob([buildHwp(big)]);
const session = await openHwpRegion(bigBlob);
let opens = 0; const orig = session.section; session.section = async i => { opens++; return orig(i); };
const seq = [];
for (let f = 1; f <= 200; f += 8) seq.push(...(await readHwpRegion(bigBlob, 1, f, f + 7, {session})).paragraphs);
ok(opens === 1, 'forward paging opened the section once: ' + opens);
ok(seq.length === 200 && seq.every((p, i) => p.number === i + 1 && p.text === 'P' + (i + 1) + '\n'), 'forward paging text and numbers');
const fresh = (await readHwpRegion(bigBlob, 1, 97, 104)).paragraphs, again = (await readHwpRegion(bigBlob, 1, 97, 104, {session})).paragraphs;
ok(JSON.stringify(fresh) === JSON.stringify(again) && opens === 2, 'backward range restarts and matches a fresh read');
await session.close();
console.log(fail ? 'FAILED ' + fail : 'ALL PASSED');
process.exit(fail ? 1 : 0);
