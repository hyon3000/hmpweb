// Node test: a binary HWP (made by rebuild/tests/make-hwp.mjs) with pictures is saved as HWPX; the pictures survive with their place and crop,
// and edits (resize, crop, move, z, delete) land in the HWPX. Run: node visual-viewers/pic-edit/tests/hwp-edit.test.mjs
import { buildHwp } from '../../rebuild/tests/make-hwp.mjs';
import * as hwp from '../../rebuild/hwp/hwp-rebuild.mjs';
import { picturesOf, picId } from '../../rebuild/hwp/hwp-pic-edit.mjs';
import { listPics, readPic } from '../hwpx.mjs';
import { readParts, IMG } from './hwpx-fixture.mjs';

let pass = 0, fails = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
const dec = (b) => new TextDecoder().decode(b);
const doc = {
  compress: true, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }],
  pngs: { 1: IMG.A, 2: IMG.B, 3: IMG.C },
  sections: [[
    { secd: true, ps: 0, text: 'Title' },
    // A: floating, paper relative (attr: wrap in front = 5 << 21), 100 pt / 200 pt, 144 x 108 pt, z 3
    { ps: 0, text: 'First', pic: { bin: 1, w: 14400, h: 10800, attr: 5 << 21, voff: 20000, hoff: 10000, z: 3 } },
    // B: floating, page relative (vertRelTo 1, horzRelTo 1), cropped from the left by 1/4 of its 8000 wide picture, z 5
    { ps: 0, text: 'Second', pic: { bin: 2, w: 6000, h: 8000, attr: (1 << 3) | (1 << 8) | (5 << 21), voff: 3000, hoff: 4000, z: 5, dim: [8000, 8000], crop: [2000, 0, 8000, 8000] } },
    // C: inline
    { ps: 0, text: '', pic: { bin: 3, w: 7200, h: 7200 } },
    { ps: 0, text: 'Last' },
    // D: right and bottom cut away (25 % each) of a 6000 x 8000 picture; the size sits in the record (imgDim), as Hancom and rHWP read it
    { ps: 0, text: 'Fourth', pic: { bin: 3, w: 4500, h: 6000, attr: 5 << 21, voff: 50000, hoff: 5000, z: 2, dim: [6000, 8000], crop: [0, 0, 4500, 6000] } },
  ]],
};
const bytes = buildHwp(doc);
const m = await hwp.load(new Blob([bytes]));
const pics = picturesOf(m, 0);
ok(pics.length === 4 && pics[0].run.pic.place?.inline === false && pics[2].run.pic.place?.inline === true, 'reader: 3 pictures, A floating, C inline');
ok(pics[1].run.pic.cropRect?.l === 2000 && pics[0].run.pic.z === 3, 'reader: crop rectangle and z');

async function saved(opts) {
  const out = await hwp.save(m, { title: 't', ...opts });
  const parts = await readParts(new Uint8Array(await out.arrayBuffer()));
  const xml = dec(parts.get('Contents/section0.xml'));
  return { parts, xml, pics: listPics(xml).map((p) => readPic(xml.slice(p.a, p.b))), raw: listPics(xml).map((p) => xml.slice(p.a, p.b)) };
}
const base = await saved({});
ok(base.pics.length === 4, 'save: 4 pictures in the HWPX');
ok(Math.abs(base.pics[3].crop.r - 0.25) < 0.002 && Math.abs(base.pics[3].crop.b - 0.25) < 0.002 && base.pics[3].crop.l === 0, 'save: D keeps its right / bottom crop (25 % each): ' + JSON.stringify(base.pics[3].crop));
ok(base.pics[0].treatAsChar === false && base.pics[0].horzRelTo === 'PAPER' && base.pics[0].vertOffset === 20000 && base.pics[0].horzOffset === 10000 && base.pics[0].wrap === 'IN_FRONT_OF_TEXT', 'save: A stays floating on the paper at 100 / 200 pt');
ok(base.pics[1].horzRelTo === 'PAGE' && base.pics[1].vertRelTo === 'PAGE' && base.pics[1].horzOffset === 4000, 'save: B stays page relative');
ok(Math.abs(base.pics[1].crop.l - 0.25) < 0.001 && base.pics[1].crop.r === 0, 'save: B keeps its crop (25 % from the left): ' + JSON.stringify(base.pics[1].crop));
ok(base.pics[2].treatAsChar === true && base.pics[0].z === 3 && base.pics[1].z === 5, 'save: C inline; z values kept');
ok(base.pics.map((p) => p.w * 100).join() === '14400,6000,7200,4500', 'save: sizes kept');

// edits
const R = (n) => picId(0, n);
const ed = await saved({ edits: { pictures: [
  { id: R(0), width: 200, height: 150, crop: { l: 0, t: 0, r: 0, b: 0 }, ref: {} },
  { id: R(1), width: 60, height: 80, crop: { l: 0.1, t: 0.2, r: 0, b: 0 }, ref: {} },
  { id: R(2), width: 72, height: 72, crop: { l: 0, t: 0, r: 0, b: 0 }, ref: {}, at: { kind: 'page', page: 0, x: 300, y: 400 } },
], zorder: [{ page: 0, id: R(0), to: 'front' }] } });
ok(ed.pics[0].w === 200 && ed.pics[0].h === 150, 'edit: A resized to 200 x 150 pt');
ok(Math.abs(ed.pics[1].crop.l - 0.1) < 0.002 && Math.abs(ed.pics[1].crop.t - 0.2) < 0.002, 'edit: B crop 0.1 / 0.2: ' + JSON.stringify(ed.pics[1].crop));
ok(!ed.pics[2].treatAsChar && ed.pics[2].horzOffset === 30000 && ed.pics[2].vertOffset === 40000 && ed.pics[2].horzRelTo === 'PAPER', 'edit: inline C floats at 300 / 400 pt');
ok(ed.pics[0].z > ed.pics[1].z && ed.pics[0].z > ed.pics[2].z, 'edit: A in front: ' + ed.pics.map((p) => p.z));
const after = await saved({});
ok(JSON.stringify(after.raw) === JSON.stringify(base.raw), 'the model is unchanged after a save with edits');

// move into another paragraph + delete + new picture with crop and a z op on it
const png = IMG.C;
const e2 = await saved({
  pictures: [{ key: 'pic:7', image: { bytes: png, mime: 'image/png', pxWidth: 40, pxHeight: 40, name: 'n.png' }, width: 50, height: 40, crop: { l: 0.2, t: 0, r: 0, b: 0 }, at: { kind: 'flow', para: '0:0', after: true, page: 0, x: 20, y: 30 } }],
  edits: { pictures: [{ id: R(1), deleted: true, ref: {}, width: 1, height: 1, crop: {} }, { id: R(0), width: 144, height: 108, crop: {}, ref: {}, at: { kind: 'flow', para: '0:4', page: 0, x: 11, y: 22 } }], zorder: [{ page: 0, id: 'pic:7', to: 'back' }] },
});
ok(e2.pics.length === 4, 'edit2: B deleted, one picture added: ' + e2.pics.length);
ok(!e2.parts.has('BinData/image2.png') || !dec(e2.parts.get('Contents/content.hpf')).includes('BIN') , 'edit2: file list is consistent');
const bins = [...e2.parts.keys()].filter((k) => k.startsWith('BinData/'));
ok(bins.length === 3, 'edit2: B\'s picture file is gone, the new one is in: ' + bins.join());
const neu = e2.pics.find((p) => p.crop.l > 0.15 && p.crop.l < 0.25);
ok(neu && neu.w === 50 && neu.h === 40 && neu.z <= Math.min(...e2.pics.map((p) => p.z)), 'edit2: new picture has its crop and is at the back');
const lastPara = [...e2.xml.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map((x) => x[0]).find((p) => p.includes('Last'));
ok(lastPara && lastPara.includes('vertOffset="2200"') , 'edit2: A re-anchored to the paragraph "Last"');
ok(await (async () => { try { await hwp.save(m, { edits: { pictures: [{ id: 'Contents/section0.xml#9', width: 1, height: 1, crop: {}, ref: {} }] } }); return false; } catch (e) { return /could not be found/.test(e.message); } })(), 'unknown picture: friendly error');
// text edit + picture edit in one save: a paragraph typed in before the paragraph the picture is dropped on must not shift the drop
{
  const blocks = m.sections[0].blocks, iLast = blocks.findIndex((q) => q.runs.some((r) => r.text === 'Last' || r.t === 'text' && r.s === 'Last') || JSON.stringify(q.runs).includes('Last'));
  const lastId = blocks[iLast].id, fresh = JSON.parse(JSON.stringify(blocks[iLast])); fresh.id = '0:new'; JSON.stringify(fresh.runs); 
  for (const r of fresh.runs) for (const k of ['text', 's']) if (typeof r[k] === 'string') r[k] = 'Typed in before';
  blocks.splice(iLast, 0, fresh);
  const t = await saved({ edits: { pictures: [{ id: R(2), width: 72, height: 72, crop: { l: 0, t: 0, r: 0, b: 0 }, ref: {}, at: { kind: 'flow', para: lastId, page: 0, x: 11, y: 22 } }] } });
  const paras = [...t.xml.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map((x) => x[0]);
  const withPic = paras.filter((q) => q.includes('vertOffset="2200"'));
  ok(paras.some((q) => q.includes('Typed in before')), 'text+picture: the typed paragraph is saved');
  ok(withPic.length === 1 && withPic[0].includes('Last') && !withPic[0].includes('Typed in before'), 'text+picture: C landed on "Last", not on the paragraph typed in before it');
  blocks.splice(iLast, 1);
}
console.log(`\n${pass} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
