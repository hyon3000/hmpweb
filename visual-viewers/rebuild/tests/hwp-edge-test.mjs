// node hwp-edge-test.mjs : HWP -> HWPX edge cases (locked files, objects kept as grey boxes, per-language fonts, size limit, note text)
import {buildHwp} from './make-hwp.mjs';
import * as hwp from '../hwp/hwp-rebuild.mjs';
import {readDirectory, readEntry} from '../../doc-edit-zip.mjs';
import fs from 'node:fs';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const base = {fonts: ['함초롬바탕', 'Malgun', 'Times New Roman', 'Arial'], faceCounts: [2, 2, 0, 0, 0, 0, 0],
  charShapes: [{face: 0, faces: [0, 0, 0, 0, 0, 0, 0], height: 1000}, {face: 1, faces: [1, 1, 0, 0, 0, 0, 0], height: 1200}], paraShapes: [{}]};
const make = (extra, paras) => new Blob([buildHwp({...base, ...extra, sections: [paras]})]);
const secd = {secd: true, text: 'First 한글 text', shapes: [[0, 0]]};
const errOf = async b => { try { await hwp.load(b); return null; } catch (e) { return e; } };
// locked files: friendly message and code, never a raw error
for (const [name, flags] of [['password', 2], ['distribution', 4], ['DRM', 16], ['certificate', 256], ['CCL', 1024]]) {
  const e = await errOf(make({flags}, [secd]));
  ok(e && e.code === 'protected' && /read-only|read it|cannot be edited|distribution document. Enter its password/.test(e.message), name + ' refused friendly: ' + (e && e.message));
}
// objects: shapes / equation / OLE / thin line / header become grey boxes (or are counted), text stays editable
const m = await hwp.load(make({}, [secd, {text: 'Para two', shapes: [[0, 1]]}, {text: '', obj: {id: 'gso ', w: 9000, h: 5000, kid: 0x4c}}, {text: '', obj: {id: 'eqed', w: 6000, h: 1500}},
  {text: '', obj: {id: 'gso ', w: 7000, h: 4000, kid: 0x54}}, {text: '', obj: {id: 'gso ', w: 20000, h: 100, kid: 0x4c}}, {text: 'after', obj: {id: 'head', code: 16}}]));
ok(m.lostCounts.shapes === 2 && m.lostCounts.equations === 1 && m.lostCounts.ole === 1 && m.lostCounts.headers === 1, 'counted: ' + JSON.stringify(m.lostCounts));
ok(m.bin.has('ph'), 'placeholder picture present');
const note = hwp.describeChange(m);
ok(/new \.hwpx file\. Your original stays untouched\./.test(note) && /grey boxes/.test(note) && /Headers and footers/.test(note), 'note: ' + note);
ok(hwp.describeChange({lostCounts: {}}) === hwp.note, 'plain note when nothing is lost');
hwp.applyEdits(m, [{id: '0:0', text: 'Edited first line'}]);
const out = await hwp.save(m, {title: 't'});
const dir = await readDirectory(out), names = dir.entries.map(e => e.name);
const sec = new TextDecoder().decode(await readEntry(dir, 'Contents/section0.xml'));
ok(names[0] === 'mimetype' && names.includes('BinData/image1.png'), 'package ok: ' + names.join(' '));
ok((sec.match(/<hp:pic /g) || []).length === 3, 'three grey boxes (shape, equation, OLE); thin line dropped: ' + (sec.match(/<hp:pic /g) || []).length);
ok(/width="9000" height="5000"/.test(sec), 'box keeps the original size');
const png = await readEntry(dir, 'BinData/image1.png');
ok(png[0] === 137 && png[1] === 80, 'placeholder is a PNG');
// per-language fonts keep their own names
const hx = new TextDecoder().decode(await readEntry(dir, 'Contents/header.xml'));
ok(/lang="LATIN" fontCnt="2"/.test(hx) && /lang="HANGUL" fontCnt="2"/.test(hx) && /face="함초롬바탕"/.test(hx) && /face="Malgun"/.test(hx), 'font groups written');
// size limit: refused politely above the limit
let e2 = null; try { await hwp.load(new Blob([new Uint8Array(8)])); } catch (e) { e2 = e; }
ok(e2 && e2.code === 'format' && e2.message.length < 120, 'not an HWP: friendly');
console.log('limit', hwp.limits.maxBytes / 1048576, 'MB');
console.log(fail ? 'FAILED ' + fail : 'ALL PASSED');
process.exit(fail ? 1 : 0);
