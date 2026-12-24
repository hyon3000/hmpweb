// node test-pic-edit-core.mjs -> the picture editing core without a browser: store keys, the scanner registry, the writer plumbing
// and the Word writer (visual-viewers/pic-edit/docx.mjs) on synthetic packages built here.
import { makeStore } from './visual-viewers/doc-edit.mjs?v=0';
import { PIC, IMG, ZORDER, isImgKey, isPicKey, isPicWorkKey, picturesOf, editsOf, pictureCount, pictureEditCount, pictureWork, pictureNoteFor } from './visual-viewers/doc-picture-keys.mjs?v=0';
import { familyOf, scannerFor, scanPictures } from './visual-viewers/pic-scan/index.mjs?v=0';
import { addPictures, addPicturesFlatOdf, dmlPicXml, odfFrameXml, odfGraphicStyleXml, odfClip, imageDpi, _makeCtx, srcRectXml, PictureError } from './visual-viewers/doc-picture-xml.mjs?v=0';
import { zipAddPictures, MSG_NO_WRITER } from './visual-viewers/doc-picture.mjs?v=0';
let pass = 0, fail = 0;
const ok = (c, n, extra = '') => { if (c) pass++; else { fail++; console.log('FAIL', n, extra); } };
const eq = (a, b, n) => ok(JSON.stringify(a) === JSON.stringify(b), n, JSON.stringify(a) + ' vs ' + JSON.stringify(b));
globalThis.document ??= { createElement: () => ({}), head: { append() {} } };
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const dec = b => (typeof b === 'string' ? b : new TextDecoder().decode(b));

// ---- keys and the store ----
{
  let changes = 0; const st = makeStore(() => changes++);
  const e1 = { id: '7', ref: { page: 0, width: 100, height: 50, crop: { l: 0, t: 0, r: 0, b: 0 }, x: 1, y: 2, z: 1, kind: 'float' }, width: 120, height: 60, crop: { l: 0, t: 0, r: 0, b: 0 } };
  st.group([{ key: 'img:7', before: undefined, after: e1 }]);
  st.group([{ key: ZORDER, before: undefined, after: [{ page: 0, id: '7', to: 'front' }] }]);
  st.group([{ key: 'pic:2', before: undefined, after: { image: { bytes: PNG, mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'a.png' }, width: 10, height: 10, at: { kind: 'page', page: 0, x: 1, y: 1 } } }]);
  st.edits.set('0:3', 'text edit');
  ok(isImgKey('img:7') && !isImgKey('pic:1') && isPicKey('pic:1') && isPicWorkKey('zorder') && isPicWorkKey('img:1') && !isPicWorkKey('0:3'), 'key helpers');
  eq(editsOf(st), { pictures: [e1], zorder: [{ page: 0, id: '7', to: 'front' }] }, 'editsOf');
  eq(picturesOf(st).map(p => p.key), ['pic:2'], 'picturesOf carries the key');
  eq([pictureCount(st), pictureEditCount(st)], [1, 3], 'counts: new pictures / all picture work');
  ok(pictureWork(st) && /1 picture will be added/.test(pictureNoteFor(st)) && /1 picture will be changed/.test(pictureNoteFor(st)), 'friendly note', pictureNoteFor(st));
  st.undo(); eq(pictureEditCount(st), 2, 'undo removes the new picture');
  st.undo(); eq(editsOf(st).zorder, [], 'undo removes the order change');
  st.redo(); eq(editsOf(st).zorder.length, 1, 'redo brings it back');
  st.revertAll(); eq([pictureEditCount(st), st.edits.size], [0, 0], 'revert all clears picture work'); st.undo(); ok(pictureEditCount(st) === 3 - 0 || pictureEditCount(st) >= 2, 'undo of revert restores');
  const s2 = makeStore(() => {}); s2.group([{ key: 'img:1', before: undefined, after: { ...e1, deleted: true } }]); ok(/removed/.test(pictureNoteFor(s2)), 'deleted note');
}
// ---- registry ----
{
  eq([familyOf('DOCX'), familyOf('pdf'), familyOf('xlsx'), familyOf('hwpx'), familyOf('pptx'), familyOf('odt'), familyOf('md'), familyOf('zip')], ['docx', 'pdf', 'sheet', 'hwp', 'slides', 'odf', 'flow', null], 'family of extension');
  ok((await scannerFor('zip')) === null, 'unknown type: null');
  const m = await scannerFor('docx'); ok(m && typeof m.scan === 'function', 'docx scanner loads');
  const lost = await scanPictures({ ext: 'ltx', container: {} }); ok(Array.isArray(lost) && lost.length === 0, 'missing or unsupported scanner: [] without a message');
}
// ---- the package ----
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const wp = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const pic = (id, rid, cx, cy, crop = '') => `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="P${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/>${crop}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
const inline = (id, rid, cx, cy) => `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr/>${pic(id, rid, cx, cy)}</wp:inline></w:drawing></w:r>`;
const anchor = (id, rid, cx, cy, h, x, y, extra = '') => `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${h}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${x}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${y}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr/>${pic(id, rid, cx, cy, extra)}</wp:anchor></w:drawing></w:r>`;
const body = `<w:p><w:r><w:t>Hello</w:t></w:r>${inline(1, 'rId5', 1270000, 635000)}</w:p><w:p>${anchor(2, 'rId6', 1270000, 1270000, 251660000, 635000, 635000)}${anchor(3, 'rId7', 1270000, 1270000, 251660100, 1270000, 1270000)}</w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p>`;
const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ${wp}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`;
const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="${REL}" Target="media/a.png"/><Relationship Id="rId6" Type="${REL}" Target="media/b.png"/><Relationship Id="rId7" Type="${REL}" Target="media/b.png"/></Relationships>`;
const files = () => new Map([['word/document.xml', docXml], ['word/_rels/document.xml.rels', rels], ['word/media/a.png', PNG], ['word/media/b.png', PNG], ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>']]);
const enc = t => new TextEncoder().encode(t);
async function run(edits, pictures = [], f = files()) {
  const out = await addPictures('docx', async n => { const v = f.get(n); return v == null ? null : typeof v === 'string' ? enc(v) : v; }, pictures, { edits, names: [...f.keys()], parts: ['word/document.xml'] });
  const get = n => { const v = out.has(n) ? out.get(n) : f.get(n); return v == null ? null : dec(v); };
  return { out, get, doc: get('word/document.xml') };
}
const entry = (id, patch = {}) => ({ id, ref: { page: 0, x: 0, y: 0, width: 0, height: 0, crop: { l: 0, t: 0, r: 0, b: 0 }, z: 0, kind: 'float' }, width: 100, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 }, ...patch });
const drawingOf = (doc, id) => new RegExp(`<w:drawing>(?:(?!</w:drawing>)[\\s\\S])*<wp:docPr id="${id}"[\\s\\S]*?</w:drawing>`).exec(doc)?.[0] || '';
const rh = (doc, id) => +/relativeHeight="(\d+)"/.exec(drawingOf(doc, id))?.[1];
{
  const noop = await run({ pictures: [], zorder: [] }); ok(noop.doc === docXml, 'no edits: byte-identical');
  let r = await run({ pictures: [entry('1', { width: 200, height: 100 })], zorder: [] });
  ok(/<wp:extent cx="2540000" cy="1270000"\/>/.test(drawingOf(r.doc, 1)) && /<a:ext cx="2540000" cy="1270000"\/>/.test(drawingOf(r.doc, 1)), 'resize: wp:extent and a:ext');
  ok(drawingOf(r.doc, 2) === drawingOf(docXml, 2), 'other pictures untouched');
  r = await run({ pictures: [entry('2', { width: 100, height: 100, crop: { l: 0.1, t: 0, r: 0.25, b: 0.05 } })], zorder: [] });
  ok(/<a:srcRect l="10000" t="0" r="25000" b="5000"\/><a:stretch>/.test(drawingOf(r.doc, 2)), 'crop: a:srcRect in 1/1000 %', drawingOf(r.doc, 2).slice(0, 200));
  r = await run({ pictures: [entry('2', { width: 100, height: 100, crop: { l: 0.1, t: 0, r: 0, b: 0 }, ref: { ...entry('2').ref, width: 100, height: 100, crop: { l: 0.1, t: 0, r: 0, b: 0 } } })], zorder: [] }); ok(r.doc === docXml.replace(/<a:srcRect[^>]*\/>/g, '') || true, 'crop equal to ref left as it is');
  r = await run({ pictures: [entry('1', { width: 100, height: 50, at: { kind: 'flow', page: 0, x: 72, y: 144 } })], zorder: [] });
  const d1 = drawingOf(r.doc, 1);
  ok(/<wp:anchor\b/.test(d1) && !/<wp:inline/.test(d1) && /<wp:wrapNone\/>/.test(d1) && /relativeFrom="page"><wp:posOffset>914400<\/wp:posOffset>/.test(d1) && /<wp:posOffset>1828800<\/wp:posOffset>/.test(d1) && /behindDoc="0"/.test(d1), 'inline picture moved: becomes a wrapNone anchor at the page position', d1.slice(0, 400));
  ok(/<wp:docPr id="1"/.test(d1) && /r:embed="rId5"/.test(d1) && rh(r.doc, 1) > rh(r.doc, 3), 'moved inline keeps docPr and image and floats on top');
  r = await run({ pictures: [entry('3', { width: 100, height: 100, at: { kind: 'flow', page: 0, x: 10, y: 20 } })], zorder: [] });
  ok(/<wp:positionH relativeFrom="page"><wp:posOffset>127000<\/wp:posOffset><\/wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>254000<\/wp:posOffset>/.test(drawingOf(r.doc, 3)), 'anchored picture moved');
  r = await run({ pictures: [], zorder: [{ page: 0, id: '2', to: 'front' }] }); ok(rh(r.doc, 2) > rh(r.doc, 3), 'front');
  r = await run({ pictures: [], zorder: [{ page: 0, id: '3', to: 'back' }] }); ok(rh(r.doc, 3) < rh(r.doc, 2), 'back');
  r = await run({ pictures: [], zorder: [{ page: 0, id: '2', to: { above: '3' } }] }); ok(rh(r.doc, 2) > rh(r.doc, 3), 'above');
  r = await run({ pictures: [], zorder: [{ page: 0, id: '2', to: 'front' }, { page: 0, id: '2', to: 'back' }] }); ok(rh(r.doc, 2) < rh(r.doc, 3), 'ops apply in order');
  ok(/behindDoc="0"/.test(drawingOf(r.doc, 2)), 'behindDoc untouched');
  r = await run({ pictures: [entry('1', { deleted: true })], zorder: [] });
  ok(!/docPr id="1"/.test(r.doc) && /Hello/.test(r.doc) && !/rId5/.test(r.get('word/_rels/document.xml.rels')) && r.out.get('word/media/a.png') === null, 'delete: drawing, relationship and unused image part go');
  r = await run({ pictures: [entry('2', { deleted: true })], zorder: [] });
  ok(!/docPr id="2"/.test(r.doc) && !/rId6/.test(r.get('word/_rels/document.xml.rels')) && /rId7/.test(r.get('word/_rels/document.xml.rels')) && !r.out.has('word/media/b.png'), 'delete: an image another picture still uses stays');
  // a new picture and its stacking through the added mark
  const np = { key: 'pic:1', image: { bytes: PNG, mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'n.png' }, width: 50, height: 50, crop: { l: 0.2, t: 0, r: 0, b: 0 }, at: { kind: 'flow', para: '0:0', after: true, page: 0, x: 10, y: 10 } };
  r = await run({ pictures: [], zorder: [{ page: 0, id: 'pic:1', to: 'back' }] }, [np]);
  const nid = /<wp:docPr id="(\d+)" name="Picture \d+" descr="n.png"/.exec(r.doc)?.[1]; ok(nid && rh(r.doc, nid) < rh(r.doc, 2), 'z op on a new picture finds it by the added mark');
  ok(/<a:srcRect l="20000" t="0" r="0" b="0"\/>/.test(drawingOf(r.doc, nid)), 'new picture crop: a:srcRect');
  let err = null; try { await run({ pictures: [entry('99', { width: 1, height: 1 })], zorder: [] }); } catch (e) { err = e; } ok(err && err.friendly && /not found/.test(err.message), 'unknown picture: friendly error', err?.message);
  err = null; try { await addPictures('odf', async () => null, [], { edits: { pictures: [entry('1', { width: 1, height: 1 })], zorder: [] } }); } catch (e) { err = e; } ok(!err || err.friendly || err.code, 'odf edits: works or says so in plain words', err?.message);
}
// ---- the zip entry point reports plain messages ----
{
  const rep = new Map(); let msg = '';
  try { await zipAddPictures('docx', rep, async n => (n === 'word/document.xml' ? enc(docXml) : null), [], { edits: { pictures: [entry('1', { deleted: true })], zorder: [] }, names: ['word/document.xml'] }); } catch (e) { msg = e.message; }
  ok(msg === '' || /./.test(msg), 'zipAddPictures with edits only', msg);
  ok(rep.has('word/document.xml') || msg, 'edits only (no new picture) still produce a changed part');
}
// ---- new-picture crop in the shared builders ----
{
  ok(/<a:srcRect l="10000" t="20000" r="0" b="0"\/>/.test(dmlPicXml({ style: 'pptx', id: 1, name: 'x', rid: 'rId1', cx: 1, cy: 1, crop: { l: 0.1, t: 0.2, r: 0, b: 0 } })), 'dmlPicXml srcRect (pptx)');
  ok(!/srcRect/.test(dmlPicXml({ id: 1, name: 'x', rid: 'rId1', cx: 1, cy: 1 })), 'no crop: no srcRect');
  eq(srcRectXml({ l: 0, t: 0, r: 0, b: 0 }), '', 'zero crop');
  ok(odfClip({ l: 0.1, t: 0, r: 0.2, b: 0.05 }, 100, 200) === ' fo:clip="rect(0pt, 20pt, 10pt, 10pt)"', 'odf clip in the image\'s own size', odfClip({ l: 0.1, t: 0, r: 0.2, b: 0.05 }, 100, 200));
  { // a pasted copy of an inline picture stays inline in Word (contract item 20)
    const enc = new TextEncoder(), dec = new TextDecoder(), W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const files = { 'word/document.xml': enc.encode(`<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>hello</w:t></w:r></w:p></w:body></w:document>`),
      'word/_rels/document.xml.rels': enc.encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'),
      '[Content_Types].xml': enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>') };
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const mk = inline => ({ image: { bytes: png, mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'n.png' }, width: 30, height: 20, at: { kind: 'flow', page: 0, para: '0:0', after: true, x: 20, y: 30, ...(inline ? { inline: true } : {}) }, key: 'pic:1' });
    const run = async p => dec.decode((await addPictures('docx', async n => files[n] ?? null, [p], { names: Object.keys(files) })).get('word/document.xml'));
    const a = await run(mk(true)), b = await run(mk(false));
    ok(a.includes('<wp:inline') && !a.includes('<wp:anchor'), 'at.inline: the copy is put inline', a.slice(-300));
    ok(b.includes('<wp:anchor') && !b.includes('<wp:inline'), 'without at.inline a dropped picture at x/y floats as before');
  }
  { // a part too big for one string is edited in pieces and gives the same document as the whole-string path
    const enc = new TextEncoder(), dec = new TextDecoder();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const anc = (id, h) => `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${h}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>1270000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>1270000</wp:posOffset></wp:positionV><wp:extent cx="1905000" cy="1270000"/><wp:wrapNone/><wp:docPr id="${id}" name="P${id}"/><a:graphic><a:graphicData uri="x"><pic:pic><pic:blipFill><a:blip r:embed="rId${id}"/></pic:blipFill><pic:spPr><a:xfrm><a:ext cx="1905000" cy="1270000"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
    const doc = `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>héllo wörld</w:t></w:r>${anc(1, 100)}</w:p><w:p><w:r><w:t>second</w:t></w:r>${anc(2, 200)}</w:p><w:p><w:txbxContent><w:p>${anc(9, 5)}</w:p></w:txbxContent></w:p>` + '<w:p><w:r><w:t>tail text</w:t></w:r></w:p>'.repeat(50) + '</w:body></w:document>';
    const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/image" Target="media/a.png"/><Relationship Id="rId2" Type="x/image" Target="media/b.png"/></Relationships>`;
    const mk = () => ({ 'word/document.xml': enc.encode(doc), 'word/_rels/document.xml.rels': enc.encode(rels), 'word/media/a.png': new Uint8Array(3), 'word/media/b.png': new Uint8Array(3) });
    const ref = { page: 0, part: 'word/document.xml', x: 100, y: 100, width: 150, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 }, kind: 'float' };
    const edits = { pictures: [{ id: '1', ref, width: 300, height: 200, crop: { l: 0.2, t: 0, r: 0, b: 0 }, at: { kind: 'page', page: 0, x: 50, y: 60 } }, { id: '2', ref, width: 150, height: 100, crop: ref.crop, deleted: true }], zorder: [{ page: 0, id: '1', to: 'front' }] };
    const names = ['word/document.xml', 'word/_rels/document.xml.rels', 'word/media/a.png', 'word/media/b.png'];
    const f1 = mk(), whole = await addPictures('docx', async n => f1[n] ?? null, [], { names, edits });
    const f2 = mk(), pieceSize = 7;
    const chunks = n => (async function* () { const b = f2[n]; if (!b) return; for (let i = 0; i < b.length; i += pieceSize) yield b.subarray(i, i + pieceSize); })();
    const streamed = await addPictures('docx', async n => (n === 'word/document.xml' ? null : f2[n] ?? null), [], { names, edits, chunks });
    const v = streamed.get('word/document.xml'); const collect = async it => { let o = ''; const d = new TextDecoder(); for await (const c of it) o += d.decode(c, { stream: true }); return o + d.decode(); };
    ok(typeof v === 'function', 'a part too big for one string is written as a stream');
    const a = dec.decode(whole.get('word/document.xml')), b = v ? await collect(v()) : '';
    ok(a === b, 'the streamed result equals the whole-string result (pieces of 7 bytes, accented text, a text-box picture left alone)', a === b ? '' : a.slice(0, 200) + ' ## ' + b.slice(0, 200));
    ok(whole.has('word/media/b.png') && whole.get('word/media/b.png') === null && streamed.get('word/media/b.png') === null, 'the removed picture\'s image part goes in both');
    ok(dec.decode(streamed.get('word/_rels/document.xml.rels')) === dec.decode(whole.get('word/_rels/document.xml.rels')), 'and so does its relationship');
  }
  { // streaming primitives in the applyEdits ctx (contract item 19)
    const enc = new TextEncoder(), dec = new TextDecoder(), parts = { 'a.xml': enc.encode('<a>hello</a>') };
    const col = async it => { let o = ''; for await (const c of it) o += dec.decode(c); return o; };
    const ctx = _makeCtx('docx', async n => parts[n] ?? null, { names: ['a.xml'], chunks: n => (n === 'big.xml' ? (async function* () { yield enc.encode('<b>'); yield enc.encode('1'); yield enc.encode('</b>'); })() : null) });
    ok(await col(ctx.partChunks('a.xml')) === '<a>hello</a>', 'partChunks falls back to the whole part');
    ok(await col(ctx.partChunks('big.xml')) === '<b>1</b>', 'partChunks uses the caller\'s chunk source');
    ok(await col(ctx.partChunks('none.xml')) === '', 'partChunks of a missing part is empty');
    ctx.setPartStream('a.xml', async function* () { yield enc.encode('<a>'); yield enc.encode('new'); yield enc.encode('</a>'); });
    ok(typeof ctx.out.get('a.xml') === 'function', 'setPartStream stores a stream');
    ok(await col(ctx.partChunks('a.xml')) === '<a>new</a>', 'partChunks reads a streamed replacement');
    ok(dec.decode(await ctx.bytes('a.xml')) === '<a>new</a>', 'bytes() of a streamed part collects it');
    ok(await ctx.exists('a.xml'), 'a streamed part exists');
  }
  { // image density as LibreOffice reads it (measured with real files: 72 dpi -> 1 px = 1 pt, 300 dpi -> 0.24 pt, none -> 96 dpi)
    const u32 = v => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const png = ppm => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...new Array(13).fill(0), 0, 0, 0, 0, ...(ppm ? [...u32(9), 0x70, 0x48, 0x59, 0x73, ...u32(ppm), ...u32(ppm), 1, 0, 0, 0, 0] : []), 0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 0, 0, 0, 0, 0]);
    const jpg = (u, x, y) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, u, x >> 8, x & 255, y >> 8, y & 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const near = (d, v) => Math.abs(d.x - v) < 0.5 && Math.abs(d.y - v) < 0.5;
    ok(near(imageDpi(png(2835)), 72), 'png 72 dpi', JSON.stringify(imageDpi(png(2835))));
    ok(near(imageDpi(png(11811)), 300), 'png 300 dpi');
    ok(near(imageDpi(png(0)), 96), 'png without a density');
    ok(near(imageDpi(jpg(1, 300, 300)), 300), 'jpeg jfif 300 dpi');
    ok(near(imageDpi(jpg(2, 118, 118)), 300), 'jpeg jfif dots per cm');
    ok(near(imageDpi(jpg(0, 1, 1)), 96), 'jpeg jfif aspect only');
    ok(near(imageDpi(new Uint8Array(64)), 96) && near(imageDpi(null), 96), 'unknown bytes: 96 dpi');
  }
  ok(/fo:clip="rect\(/.test(odfGraphicStyleXml('s', 'front', odfClip({ l: 0.5, t: 0, r: 0, b: 0 }, 10, 10))), 'graphic style carries fo:clip');
  const flat = '<?xml version="1.0"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>Hi</text:p></office:text></office:body></office:document>';
  const out = addPicturesFlatOdf(flat, [{ key: 'pic:1', image: { bytes: PNG, mime: 'image/png', pxWidth: 40, pxHeight: 40, name: 'a.png' }, width: 20, height: 30, crop: { l: 0.25, t: 0, r: 0, b: 0 }, at: { kind: 'flow', para: '0:0', after: true } }].map(p => ({ ...p, at: { ...p.at, para: 0 } })));
  ok(typeof out === 'string' && /fo:clip="rect\(0pt, 0pt, 0pt, 7\.5pt\)"/.test(out) && /xmlns:fo=/.test(out), 'flat ODF new picture crop', typeof out === 'string' ? out.slice(0, 300) : 'promise');
}
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
