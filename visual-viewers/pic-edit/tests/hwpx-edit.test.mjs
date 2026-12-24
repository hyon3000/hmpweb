// Node test of pic-edit/hwpx.mjs applyEdits on a synthetic HWPX (2 floating overlapping pictures + 1 inline picture).
// Run: node visual-viewers/pic-edit/tests/hwpx-edit.test.mjs
import { makeHwpx, readParts } from './hwpx-fixture.mjs';
import { applyEdits, listPics, readPic } from '../hwpx.mjs';
import * as hwpx from '../../rebuild/hwp/hwpx-rebuild.mjs';

let pass = 0, fails = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
const dec = b => new TextDecoder().decode(b);
const S = 'Contents/section0.xml';

async function run(edits, added = []) {
  const parts = await readParts(await makeHwpx());
  const out = new Map(parts); const removed = [];
  await applyEdits({ kind: 'hwpx', getPart: async n => out.get(n) ?? null, setPart: (n, v) => out.set(n, typeof v === 'string' ? new TextEncoder().encode(v) : v), removePart: (n) => { out.delete(n); removed.push(n); }, names: [...parts.keys()], parts: [S], edits, added });
  const xml = dec(out.get(S));
  return { out, xml, pics: listPics(xml).map(p => ({ ...readPic(xml.slice(p.a, p.b)), a: p.a })), removed };
}
const id = n => `${S}#${n}`;
const ref = (x, y, w, h) => ({ page: 0, part: S, x, y, width: w, height: h, crop: { l: 0, t: 0, r: 0, b: 0 }, z: 0, kind: 'float' });
const base = await run({ pictures: [], zorder: [] });
ok(base.pics.length === 3 && base.pics[0].w === 144 && base.pics[1].crop.l > 0.24 && base.pics[2].treatAsChar, 'fixture read: 3 pictures, B cropped 25 %, C inline');
ok(base.xml === dec((await readParts(await makeHwpx())).get(S)), 'no edits: the part is byte for byte the same');

// resize A to 216 x 162 pt
{
  const r = await run({ pictures: [{ id: id(0), ref: ref(100, 200, 144, 108), width: 216, height: 162, crop: { l: 0, t: 0, r: 0, b: 0 } }], zorder: [] });
  const a = r.pics[0];
  ok(a.w === 216 && a.h === 162, 'resize: hp:sz = 216 x 162 pt');
  ok(/<hp:curSz width="21600" height="16200"\/>/.test(r.xml) && /<hp:orgSz width="14400" height="10800"\/>/.test(r.xml), 'resize: curSz follows, orgSz kept');
  ok(/<hc:scaMatrix e1="1.5" e2="0" e3="0" e4="0" e5="1.5"/.test(r.xml), 'resize: scaMatrix = 1.5');
  ok(r.pics[1].w === 90 && r.pics[2].w === 72, 'resize: the other pictures untouched');
  ok(!/hmpk/.test(r.xml), 'no temporary mark left');
}
// crop A: l 0.1 t 0.2 r 0.3 b 0.05, seen size 100 x 50
{
  const r = await run({ pictures: [{ id: id(0), ref: ref(100, 200, 144, 108), width: 100, height: 50, crop: { l: 0.1, t: 0.2, r: 0.3, b: 0.05 } }], zorder: [] });
  const a = r.pics[0];
  ok(a.w === 100 && a.h === 50, 'crop: seen size set');
  ok(Math.abs(a.crop.l - 0.1) < 1e-3 && Math.abs(a.crop.t - 0.2) < 1e-3 && Math.abs(a.crop.r - 0.3) < 1e-3 && Math.abs(a.crop.b - 0.05) < 1e-3, 'crop: read back as 0.1 / 0.2 / 0.3 / 0.05 ' + JSON.stringify(a.crop));
}
// reset crop of B
{
  const r = await run({ pictures: [{ id: id(1), ref: ref(0, 0, 90, 120), width: 120, height: 120, crop: { l: 0, t: 0, r: 0, b: 0 } }], zorder: [] });
  ok(r.pics[1].crop.l === 0 && r.pics[1].w === 120, 'crop reset to none');
}
// move: inline C becomes floating at (300, 400)
{
  const r = await run({ pictures: [{ id: id(2), ref: { ...ref(0, 0, 72, 72), kind: 'inline' }, width: 72, height: 72, crop: { l: 0, t: 0, r: 0, b: 0 }, at: { kind: 'flow', para: null, page: 0, x: 300, y: 400 } }], zorder: [] });
  const c = r.pics[2];
  ok(!c.treatAsChar && c.horzRelTo === 'PAPER' && c.vertRelTo === 'PAPER' && c.horzOffset === 30000 && c.vertOffset === 40000, 'move: inline picture floats at 300 / 400 pt (PAPER)');
  ok(c.wrap === 'IN_FRONT_OF_TEXT' && c.z > 1002, 'move: in front of text, z above the others: z=' + c.z);
}
// move A to (10, 20), same paragraph
{
  const r = await run({ pictures: [{ id: id(0), ref: ref(100, 200, 144, 108), width: 144, height: 108, crop: { l: 0, t: 0, r: 0, b: 0 }, at: { kind: 'page', page: 0, x: 10.5, y: 20.25 } }], zorder: [] });
  ok(r.pics[0].horzOffset === 1050 && r.pics[0].vertOffset === 2025 && r.pics[0].z === 1001, 'move float: offsets 1050 / 2025, z unchanged');
}
// move B into the last paragraph (para "0:4")
{
  const r = await run({ pictures: [{ id: id(1), ref: ref(0, 0, 90, 120), width: 90, height: 120, crop: { l: 0.25, t: 0, r: 0, b: 0 }, at: { kind: 'flow', para: '0:4', after: false, page: 1, x: 50, y: 60 } }], zorder: [] });
  const paras = [...r.xml.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map(m => m[0]);
  const inLast = paras.at(-1).includes('<hp:pic'), inSecond = paras[2].includes('<hp:pic');
  ok(inLast && !inSecond && r.pics.length === 3, 're-anchor: the picture now lives in the last paragraph, once');
  ok(r.pics.find(p => p.vertOffset === 6000 && p.horzOffset === 5000), 're-anchor: offsets 5000 / 6000');
}
// text edit + picture edit in one save: a paragraph typed in before the drop target (the editor numbers the target "0:4" as it was opened)
{
  const parts = await readParts(await makeHwpx()), orig = dec(parts.get(S));
  const paras = [...orig.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map(m => m[0]), last = paras.at(-1), lastText = />([^<>]+)<\/hp:t>/.exec(last)?.[1];
  const typed = '<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t>Typed in before</hp:t></hp:run></hp:p>';
  const edited = orig.slice(0, orig.lastIndexOf(last)) + typed + orig.slice(orig.lastIndexOf(last));
  const out = new Map(parts); out.set(S, new TextEncoder().encode(edited));
  const e = { pictures: [{ id: id(1), ref: ref(0, 0, 90, 120), width: 90, height: 120, crop: { l: 0.25, t: 0, r: 0, b: 0 }, at: { kind: 'flow', para: '0:4', after: false, page: 1, x: 50, y: 60 } }], zorder: [] };
  await applyEdits({ kind: 'hwpx', getPart: async n => out.get(n) ?? null, setPart: (n, v) => out.set(n, typeof v === 'string' ? new TextEncoder().encode(v) : v), removePart: n => out.delete(n), names: [...out.keys()], edits: e, added: [], original: async n => parts.get(n) ?? null });
  const xml = dec(out.get(S)), ps = [...xml.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map(m => m[0]);
  const host = ps.filter(q => q.includes('vertOffset="6000"'));
  ok(lastText && ps.some(q => q.includes('Typed in before')), 'text+picture: the typed paragraph is in the part');
  ok(host.length === 1 && host[0].includes(lastText) && !host[0].includes('Typed in before'), 'text+picture: B landed in the paragraph "' + lastText + '", not in the one typed in before it');
}
// z-order
{
  const z = (r) => r.pics.map(p => p.z);
  let r = await run({ pictures: [], zorder: [{ page: 0, id: id(0), to: 'front' }] });
  ok(z(r)[0] > z(r)[1] && z(r)[0] > z(r)[2], 'z: A to front');
  r = await run({ pictures: [], zorder: [{ page: 0, id: id(1), to: 'back' }] });
  ok(z(r)[1] < z(r)[0] && z(r)[1] <= z(r)[2] && Math.min(...z(r)) >= 0, 'z: B to back, nothing negative ' + z(r));
  r = await run({ pictures: [], zorder: [{ page: 0, id: id(0), to: { above: id(1) } }] });
  ok(z(r)[0] > z(r)[1], 'z: A just above B ' + z(r));
  r = await run({ pictures: [], zorder: [{ page: 0, id: id(1), to: { below: id(0) } }] });
  ok(z(r)[1] < z(r)[0], 'z: B just below A ' + z(r));
  r = await run({ pictures: [], zorder: [{ page: 0, id: id(0), to: 'front' }, { page: 0, id: id(0), to: 'back' }] });
  ok(z(r)[0] < z(r)[1], 'z: front then back = back');
}
// delete
{
  const r = await run({ pictures: [{ id: id(1), ref: ref(0, 0, 90, 120), width: 90, height: 120, crop: {}, deleted: true }], zorder: [] });
  ok(r.pics.length === 2 && !r.xml.includes('imageB') && !dec(r.out.get('Contents/content.hpf')).includes('imageB') && !r.out.has('BinData/imageB.png') && r.removed.includes('BinData/imageB.png'), 'delete: element, manifest item and BinData file gone');
  ok(r.out.has('BinData/imageA.png') && dec(r.out.get('Contents/content.hpf')).includes('imageA'), 'delete: the other pictures keep their data');
  ok(await (async () => { const m = await hwpx.load(new Blob([r.out.get(S) ? await zipOf(r.out) : []])); return m.paras.length > 0; })(), 'delete: HMP reads the saved file again');
}
async function zipOf(map) { const { zipBlob } = await import('../../rebuild/common/zip-writer.mjs'); return zipBlob([...map].map(([name, data]) => ({ name, data, store: name === 'mimetype' })), 'application/hwp+zip'); }
// a bin shared by two pictures stays after one is deleted
{
  const parts = await readParts(await makeHwpx());
  let s = dec(parts.get(S)); const a = listPics(s)[0]; const copy = s.slice(a.a, a.b).replace('id="1001"', 'id="1009"').replace('instid="1001"', 'instid="1009"');
  s = s.slice(0, a.b) + copy + s.slice(a.b); parts.set(S, new TextEncoder().encode(s));
  const out = new Map(parts);
  await applyEdits({ kind: 'hwpx', getPart: async n => out.get(n) ?? null, setPart: (n, v) => out.set(n, typeof v === 'string' ? new TextEncoder().encode(v) : v), removePart: (n) => out.delete(n), names: [...parts.keys()], parts: [S], edits: { pictures: [{ id: id(0), deleted: true, ref: ref(0, 0, 1, 1), width: 1, height: 1, crop: {} }], zorder: [] }, added: [] });
  ok(out.has('BinData/imageA.png') && dec(out.get('Contents/content.hpf')).includes('imageA') && listPics(dec(out.get(S))).length === 3, 'delete: a picture file still used by a copy stays');
}
// ordinals skip pictures added in the same save
{
  const parts = await readParts(await makeHwpx());
  let s = dec(parts.get(S)); const a = listPics(s)[0]; const extra = s.slice(a.a, a.b).replace('id="1001"', 'id="2001"').replace('instid="1001"', 'instid="2001"');
  s = s.slice(0, a.a) + extra + s.slice(a.a); parts.set(S, new TextEncoder().encode(s));   // a "new" picture BEFORE the others
  const out = new Map(parts);
  await applyEdits({ kind: 'hwpx', getPart: async n => out.get(n) ?? null, setPart: (n, v) => out.set(n, typeof v === 'string' ? new TextEncoder().encode(v) : v), names: [...parts.keys()], parts: [S], edits: { pictures: [{ id: id(0), ref: ref(0, 0, 144, 108), width: 200, height: 108, crop: {} }], zorder: [{ page: 0, id: 'pic:1', to: 'front' }] }, added: [{ key: 'pic:1', part: S, mark: '2001' }] });
  const l = listPics(dec(out.get(S))).map(p => ({ ...readPic(dec(out.get(S)).slice(p.a, p.b)) }));
  ok(l[0].id === '2001' && l[0].w === 144 && l[1].id === '1001' && l[1].w === 200, 'ordinal 0 is the file\'s first picture, not the added one');
  ok(l[0].z > Math.max(l[1].z, l[2].z, l[3].z), 'z op on an added picture (pic:n)');
}
// unknown picture: friendly error
{
  let e; try { await run({ pictures: [{ id: id(9), ref: ref(0, 0, 1, 1), width: 5, height: 5, crop: {} }], zorder: [] }); } catch (x) { e = x; }
  ok(e && /could not be found/.test(e.message), 'unknown picture: friendly error');
}
console.log(`\n${pass} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
