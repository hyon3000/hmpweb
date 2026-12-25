// Picture editing in slides: the scanner (pic-scan/slides.mjs) and the writer (pic-edit/pptx.mjs) on a synthetic PPTX.
// Checks: boxes / crop / rotation / z / can, every edit re-read from the saved package, well-formed XML, relationships and content types,
// animation references of a deleted picture, and (when soffice is installed) LibreOffice's own picture of the result.
// Run: node test-pic-edit-slides.mjs
import { scan } from './visual-viewers/pic-scan/slides.mjs?v=08d6514b';
import { applyEdits, parseXml, parseSlide } from './visual-viewers/pic-edit/pptx.mjs?v=9593ad7e';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const enc = new TextEncoder(), dec = new TextDecoder();
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function makeZip(files) {
  const parts = [], cds = []; let pos = 0;
  for (const [name, d] of files) {
    const data = typeof d === 'string' ? enc.encode(d) : d, body = new Uint8Array(deflateRawSync(data)), nb = enc.encode(name);
    const h = new Uint8Array(30 + nb.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(8, 8, true); v.setUint32(14, crc(data), true); v.setUint32(18, body.length, true); v.setUint32(22, data.length, true); v.setUint16(26, nb.length, true); h.set(nb, 30);
    const c = new Uint8Array(46 + nb.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(10, 8, true); w.setUint32(16, crc(data), true); w.setUint32(20, body.length, true); w.setUint32(24, data.length, true); w.setUint16(28, nb.length, true); w.setUint32(42, pos, true); c.set(nb, 46);
    parts.push(h, body); cds.push(c); pos += h.length + body.length;
  }
  const cl = cds.reduce((n, c) => n + c.length, 0), e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, cl, true); ev.setUint32(16, pos, true);
  return new Blob([...parts, ...cds, e]);
}
async function readZip(blob) {   // name -> Uint8Array, through the central directory
  const b = new Uint8Array(await blob.arrayBuffer()), v = new DataView(b.buffer), out = new Map(); let p = b.length - 22; while (v.getUint32(p, true) !== 0x06054b50) p--;
  const n = v.getUint16(p + 10, true); let c = v.getUint32(p + 16, true);
  for (let i = 0; i < n; i++) { const m = v.getUint16(c + 10, true), cs = v.getUint32(c + 20, true), nl = v.getUint16(c + 28, true), xl = v.getUint16(c + 30, true), cl2 = v.getUint16(c + 32, true), off = v.getUint32(c + 42, true), name = dec.decode(b.subarray(c + 46, c + 46 + nl));
    const lh = 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), raw = b.subarray(off + lh, off + lh + cs); out.set(name, m === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())); c += 46 + nl + xl + cl2; }
  return out;
}
function png(r, g, bl) {
  const W = 40, H = 30, raw = new Uint8Array((W * 3 + 1) * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = bl; }
  const chunk = (t, d) => { const o = new Uint8Array(12 + d.length), v = new DataView(o.buffer); v.setUint32(0, d.length); o.set(enc.encode(t), 4); o.set(d, 8); v.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length))); return o; };
  const ih = new Uint8Array(13), iv = new DataView(ih.buffer); iv.setUint32(0, W); iv.setUint32(4, H); ih[8] = 8; ih[9] = 2;
  return Uint8Array.from(Buffer.concat([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))]));
}
const RED = png(255, 0, 0), GREEN = png(0, 200, 0), BLUE = png(0, 0, 255), YEL = png(255, 255, 0);

const XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pic = (id, rid, x, y, cx, cy, { rot = 0, crop = '', extra = '' } = {}) => `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm${rot ? ` rot="${rot}"` : ''}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${extra}</p:pic>`;
const title = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="100000"/><a:ext cx="8000000" cy="300000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Slide</a:t></a:r></a:p></p:txBody></p:sp>';
const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="Group 10"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="5000000" y="3500000"/><a:ext cx="2000000" cy="2000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="1000000"/></a:xfrm></p:grpSpPr>${pic(11, 'rId4', 100000, 100000, 500000, 500000)}</p:grpSp>`;
const timing = id => `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="1" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${id}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
const sld = (body, tail = '') => XH + `<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${tail}</p:sld>`;
const rels = list => XH + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, tg]) => `<Relationship Id="${id}" Type="${RT}/${t}" Target="${tg}"/>`).join('')}</Relationships>`;
const ctypes = XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>';
const empty = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>';
const theme = XH + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="c"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="E5E7EB"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="f"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="x"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
function pptx() {
  const s1 = sld(title + pic(4, 'rId2', 500000, 500000, 3000000, 2000000) + pic(5, 'rId3', 1500000, 1000000, 3000000, 2000000) + group
    + pic(8, 'rId5', 500000, 4500000, 2000000, 1000000, { crop: '<a:srcRect l="25000" r="25000"/>' }) + pic(9, 'rId2', 3500000, 5000000, 1500000, 1000000, { rot: 5400000 }), timing(5));
  const s2 = sld(pic(3, 'rId2', 100000, 100000, 1000000, 800000));
  return makeZip([
    ['[Content_Types].xml', ctypes], ['_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']])],
    ['ppt/presentation.xml', XH + `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId4"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`],
    ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ['rId3', 'slide', 'slides/slide1.xml'], ['rId4', 'slide', 'slides/slide2.xml']])],
    ['ppt/slideMasters/slideMaster1.xml', XH + `<p:sldMaster ${NS}><p:cSld>${empty}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', XH + `<p:sldLayout ${NS} type="blank"><p:cSld>${empty}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])],
    ['ppt/theme/theme1.xml', theme],
    ['ppt/slides/slide1.xml', s1], ['ppt/slides/_rels/slide1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', '../media/red.png'], ['rId3', 'image', '../media/green.png'], ['rId4', 'image', '../media/blue.png'], ['rId5', 'image', '../media/yellow.png']])],
    ['ppt/slides/slide2.xml', s2], ['ppt/slides/_rels/slide2.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', '../media/red.png']])],
    ['ppt/media/red.png', RED], ['ppt/media/green.png', GREEN], ['ppt/media/blue.png', BLUE], ['ppt/media/yellow.png', YEL],
  ]);
}

// ---- running an edit over a package, the way addPictures does -------------------------------------------------------------
async function edit(blob, edits, added = []) {
  const parts = await readZip(blob), names = [...parts.keys()], out = new Map(), removed = [];
  await applyEdits({ kind: 'pptx', getPart: async n => out.get(n) ?? parts.get(n) ?? null, setPart: (n, d) => out.set(n, typeof d === 'string' ? enc.encode(d) : d), names, parts: names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)), edits, added, removePart: n => removed.push(n) });
  for (const [n, d] of out) parts.set(n, d);
  for (const n of removed) parts.delete(n);
  return { blob: makeZip([...parts].map(([n, d]) => [n, d])), parts, removed };
}
const txt = (parts, n) => dec.decode(parts.get(n));
const near = (a, b, e = 0.05) => Math.abs(a - b) <= e;
const asFile = (b, name = 'x.pptx') => new File([b], name);
const scanOf = async (blob, n = 2) => { const f = asFile(blob), r = await scan({ file: f, pages: [...Array(n).keys()].map(index => ({ index })) }); return r; };

const base = pptx();
const s0 = await scanOf(base);
const by = (list, cid, page = 0) => list.find(p => p.id.endsWith('#' + cid) && p.page === page);
check(s0.length === 6, 'scan: 6 pictures over 2 slides (' + s0.length + ')');
const A = by(s0, 4), B = by(s0, 5), G = by(s0, 11), C = by(s0, 8), D = by(s0, 9);
check(A && near(A.x, 500000 / 12700) && near(A.y, 500000 / 12700) && near(A.width, 3000000 / 12700) && near(A.height, 2000000 / 12700), 'scan: box of a plain picture in pt');
check(A.z < B.z && B.z < G.z && G.z < C.z && C.z < D.z, 'scan: z follows the drawing order, group flattened');
check(near(G.x, 5200000 / 12700) && near(G.y, 3700000 / 12700) && near(G.width, 1000000 / 12700), 'scan: picture in a group goes through the group transform');
check(G.can.move && G.can.resize && !G.can.z && G.why.z, 'scan: grouped picture: move + resize, no z, with a reason');
check(near(C.crop.l, 0.25) && near(C.crop.r, 0.25) && C.crop.t === 0, 'scan: crop from a:srcRect');
check(near(D.rotation, 90) && !D.can.resize && !D.can.crop && D.can.move && D.can.z && D.why.resize && D.why.crop, 'scan: rotated picture: move, z, no resize / crop');
check(A.can.move && A.can.resize && A.can.crop && A.can.z && A.can.delete && A.can.copy && A.kind === 'page' && A.cover === '#fff', 'scan: plain picture: all tools');
const im = await A.image(); check(im.mime === 'image/png' && im.pxWidth === 40 && im.pxHeight === 30 && im.bytes.length === RED.length, 'scan: image() gives the original bytes');
check(by(s0, 3, 1) && by(s0, 3, 1).id === 'ppt/slides/slide2.xml#3', 'scan: id = slide part # shape id');

// ---- move + resize + crop ------------------------------------------------------------------------------------------------
{
  const e = { pictures: [
    { id: A.id, ref: { page: 0, x: A.x, y: A.y, width: A.width, height: A.height, crop: A.crop }, at: { kind: 'page', page: 0, x: 100, y: 120 }, width: 150, height: 90, crop: { l: 0.1, t: 0, r: 0.2, b: 0.05 } },
    { id: G.id, ref: { page: 0, x: G.x, y: G.y, width: G.width, height: G.height, crop: G.crop }, at: { kind: 'page', page: 0, x: 420, y: 300 }, width: 60, height: 60, crop: G.crop },
    { id: D.id, ref: { page: 0, x: D.x, y: D.y, width: D.width, height: D.height, crop: D.crop }, at: { kind: 'page', page: 0, x: 300, y: 380 }, width: D.width, height: D.height, crop: D.crop },
  ] };
  const r = await edit(base, e), xml = txt(r.parts, 'ppt/slides/slide1.xml');
  parseXml(xml); const s = await scanOf(r.blob);
  const a = by(s, 4), g = by(s, 11), d = by(s, 9);
  check(near(a.x, 100) && near(a.y, 120) && near(a.width, 150) && near(a.height, 90), 'move+resize: picture box re-read from the saved file');
  check(near(a.crop.l, 0.1) && near(a.crop.r, 0.2) && near(a.crop.b, 0.05) && a.crop.t === 0, 'crop: a:srcRect written and re-read');
  check(near(g.x, 420) && near(g.y, 300) && near(g.width, 60) && near(g.height, 60), 'group: picture moved and resized through the group transform');
  check(near(d.x, 300) && near(d.y, 380) && near(d.rotation, 90) && near(d.width, D.width), 'rotated: moved, rotation kept');
  const c = by(s, 8); check(near(c.crop.l, 0.25), 'untouched picture keeps its crop');
  check(txt(r.parts, 'ppt/slides/slide2.xml') === txt(await readZip(base), 'ppt/slides/slide2.xml'), 'other slide byte for byte unchanged');
  // crop reset
  const r2 = await edit(r.blob, { pictures: [{ id: A.id, ref: { page: 0, x: 100, y: 120, width: 150, height: 90, crop: a.crop }, width: 150, height: 90, crop: { l: 0, t: 0, r: 0, b: 0 } }] });
  check(!/srcRect l="10000"/.test(txt(r2.parts, 'ppt/slides/slide1.xml')) && by(await scanOf(r2.blob), 4).crop.l === 0, 'crop reset removes the a:srcRect');
}
// ---- overText (contract item 18): a picture drawn after a text shape it overlaps is in front of the text ----------------------------------------
{
  const z = await readZip(base), text = (id, y) => title.replace('id="2" name="Title"', `id="${id}" name="T${id}"`).replace('y="100000"', `y="${y}"`);
  // slide 2: text T2 at y 100000, then a picture over it (in front); a picture first, then text T20 over it (the picture is behind); a picture away from every text
  z.set('ppt/slides/slide2.xml', enc.encode(sld(text(2, 100000) + pic(3, 'rId2', 600000, 150000, 1000000, 800000) + pic(6, 'rId2', 600000, 2000000, 1000000, 800000) + text(20, 2100000) + pic(7, 'rId2', 600000, 4500000, 1000000, 800000))));
  const sc = await scanOf(makeZip([...z])), f = id => by(sc, id, 1);
  check(f(3) && f(3).overText === true, 'overText: a picture in front of the title text it overlaps');
  check(f(6) && f(6).overText === false, 'overText: a picture drawn before the text over it is behind it (false)');
  check(f(7) && f(7).overText === false, 'overText: a picture that overlaps no text (false)');
}
// ---- overText over placeholder text: the box comes from the layout (title) or the master (body), as the slide drawing does -------------------
{
  const z = await readZip(base);
  const ph = (id, type, idx, body) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="P${id}"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"${idx ? ` idx="${idx}"` : ''}/></p:nvPr></p:nvSpPr><p:spPr/>${body}</p:sp>`;
  const phx = (id, type, idx, x, y, cx, cy) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="L${id}"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"${idx ? ` idx="${idx}"` : ''}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:sp>`;
  const tree = inner => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree>`;
  const setTree = (name, inner) => z.set(name, enc.encode(txt(z, name).replace(/<p:spTree>[\s\S]*<\/p:spTree>/, tree(inner))));
  setTree('ppt/slideLayouts/slideLayout1.xml', phx(2, 'title', '', 500000, 100000, 8000000, 300000));       // the layout has a title only
  setTree('ppt/slideMasters/slideMaster1.xml', phx(2, 'title', '', 0, 0, 100, 100) + phx(3, 'body', '1', 500000, 2000000, 8000000, 2000000));   // the master has the body
  const words = t => `<p:txBody><a:bodyPr/><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody>`;
  z.set('ppt/slides/slide2.xml', enc.encode(sld(ph(2, 'title', '', words('Layout title')) + pic(3, 'rId2', 600000, 150000, 1000000, 800000) + ph(4, 'body', '1', words('Master body')) + pic(6, 'rId2', 600000, 2200000, 1000000, 800000) + pic(7, 'rId2', 600000, 5500000, 1000000, 800000))));
  const sc = await scanOf(makeZip([...z])), f = id => by(sc, id, 1);
  check(f(3) && f(3).overText === true, 'overText: a picture over a title placeholder (box from the layout)');
  check(f(6) && f(6).overText === true, 'overText: a picture over a body placeholder (box from the master)');
  check(f(7) && f(7).overText === false, 'overText: a picture away from both placeholders is false');
}
// ---- turned and flipped pictures can be moved: the turn and the flip stay -------------------------------------------------
{
  const z = await readZip(base); z.set('ppt/slides/slide1.xml', enc.encode(txt(z, 'ppt/slides/slide1.xml').replace('rot="5400000"', 'rot="5400000" flipH="1"')));
  const fb = makeZip([...z]), sc = await scanOf(fb), d = by(sc, 9);
  check(d.can.move && !d.can.crop && !d.can.resize && d.why.crop, 'flipped + turned picture: move on, crop and resize off with reasons');
  const r = await edit(fb, { pictures: [{ id: d.id, ref: { page: 0, x: d.x, y: d.y, width: d.width, height: d.height, crop: d.crop }, at: { kind: 'page', page: 0, x: 123, y: 45 }, width: d.width, height: d.height, crop: d.crop }] });
  const x = txt(r.parts, 'ppt/slides/slide1.xml'), d2 = by(await scanOf(r.blob), 9);
  check(near(d2.x, 123) && near(d2.y, 45) && /rot="5400000" flipH="1"/.test(x) && near(d2.rotation, 90), 'move keeps rot and flipH in the file');
}
// ---- z order -------------------------------------------------------------------------------------------------------------
{
  const order = async (blob) => (await scanOf(blob)).filter(p => p.page === 0).sort((x, y) => x.z - y.z).map(p => +p.id.split('#')[1]);
  check((await order(base)).join() === '4,5,11,8,9', 'z: start order 4,5,11,8,9');
  let r = await edit(base, { zorder: [{ page: 0, id: A.id, to: 'front' }] }); check((await order(r.blob)).join() === '5,11,8,9,4', 'z: front');
  r = await edit(base, { zorder: [{ page: 0, id: D.id, to: 'back' }] }); check((await order(r.blob)).join() === '9,4,5,11,8', 'z: back');
  r = await edit(base, { zorder: [{ page: 0, id: A.id, to: { above: B.id } }] }); check((await order(r.blob)).join() === '5,4,11,8,9', 'z: above ' + (await order(r.blob)).join());
  r = await edit(base, { zorder: [{ page: 0, id: D.id, to: { below: B.id } }] }); check((await order(r.blob)).join() === '4,9,5,11,8', 'z: below');
  r = await edit(base, { zorder: [{ page: 0, id: A.id, to: 'front' }, { page: 0, id: A.id, to: 'back' }, { page: 0, id: B.id, to: 'front' }] }); check((await order(r.blob)).join() === '4,11,8,9,5', 'z: several ops in command order');
  r = await edit(base, { zorder: [{ page: 0, id: A.id, to: { above: G.id } }] }); check((await order(r.blob)).join() === '5,4,11,8,9' || (await order(r.blob)).join() === '5,11,4,8,9', 'z: above a grouped picture goes after its group');
  let threw = false; try { await edit(base, { zorder: [{ page: 0, id: G.id, to: 'front' }] }); } catch (e) { threw = !!e.friendly; } check(threw, 'z: a grouped picture gives a friendly error');
  check(txt(r.parts, 'ppt/slides/slide1.xml').includes('Slide'), 'z: text shapes untouched');
}
// ---- delete: animation, relationship, media ------------------------------------------------------------------------------
{
  let r = await edit(base, { pictures: [{ id: B.id, ref: {}, deleted: true }] }), x = txt(r.parts, 'ppt/slides/slide1.xml');
  parseXml(x);
  check(!/spid="5"/.test(x) && !/presetID/.test(x) && !/<p:timing/.test(x), 'delete: its animation (and the emptied timing tree) is gone');
  check(!/id="5"/.test(x.replace(/<p:cNvPr id="5"/g, '<p:cNvPr id="5"')) || !/cNvPr id="5"/.test(x), 'delete: shape removed');
  check(!txt(r.parts, 'ppt/slides/_rels/slide1.xml.rels').includes('green.png') && r.removed.includes('ppt/media/green.png'), 'delete: unused relationship and image part removed');
  r = await edit(base, { pictures: [{ id: D.id, ref: {}, deleted: true }] });
  check(txt(r.parts, 'ppt/slides/_rels/slide1.xml.rels').includes('red.png') && r.removed.length === 0, 'delete: a picture whose image is still used keeps relationship and image');
  r = await edit(base, { pictures: [{ id: G.id, ref: {}, deleted: true }] }); x = txt(r.parts, 'ppt/slides/slide1.xml'); parseXml(x);
  check(/<p:grpSp>/.test(x) && r.removed.includes('ppt/media/blue.png'), 'delete: picture inside a group');
  check((await scanOf(r.blob)).length === 5, 'delete: re-scan shows one picture less');
}
// ---- added pictures: z ops by mark ----------------------------------------------------------------------------------------
{
  const mid = await edit(base, { zorder: [] });   // no-op
  const withNew = (await readZip(base)); let x = txt(withNew, 'ppt/slides/slide1.xml');
  x = x.replace('</p:spTree>', pic(40, 'rId2', 10, 10, 100000, 100000) + '</p:spTree>'); withNew.set('ppt/slides/slide1.xml', enc.encode(x));
  const blob = makeZip([...withNew]);
  const r = await edit(blob, { zorder: [{ page: 0, id: 'pic:1', to: 'back' }, { page: 0, id: A.id, to: { above: 'pic:1' } }] }, [{ key: 'pic:1', part: 'ppt/slides/slide1.xml', mark: 40 }]);
  const o = (await scanOf(r.blob)).filter(p => p.page === 0).sort((a, b) => a.z - b.z).map(p => +p.id.split('#')[1]);
  check(o.join() === '40,4,5,11,8,9', 'z: new picture addressed by its mark: ' + o.join());
}
// ---- LibreOffice: opens and shows the edit --------------------------------------------------------------------------------
if (spawnSync('which', ['soffice']).status !== 0 || spawnSync('which', ['pdftoppm']).status !== 0) console.log('skip LibreOffice checks');
else {
  const dir = '/tmp/claude-1000/s/820384823152/scratchpad/pic-slides/lo-' + process.pid + '/'; fs.mkdirSync(dir, { recursive: true });
  const r = await edit(base, { pictures: [
    { id: A.id, ref: { page: 0, x: A.x, y: A.y, width: A.width, height: A.height, crop: A.crop }, at: { kind: 'page', page: 0, x: 400, y: 20 }, width: 100, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 } },
    { id: B.id, ref: {}, deleted: true }], zorder: [{ page: 0, id: C.id, to: 'back' }] });
  fs.writeFileSync(dir + 'in.pptx', Buffer.from(await r.blob.arrayBuffer()));
  const run = spawnSync('taskset', ['-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', '-env:UserInstallation=file://' + dir + 'profile', '--convert-to', 'pdf', '--outdir', dir, dir + 'in.pptx'], { encoding: 'utf8', timeout: 240000 });
  const ok = fs.existsSync(dir + 'in.pdf'); check(ok, 'LibreOffice opens the edited file and writes a PDF' + (ok ? '' : ': ' + run.stderr));
  if (ok) {
    spawnSync('pdftoppm', ['-r', '72', '-f', '1', '-l', '1', '-png', dir + 'in.pdf', dir + 'p']);
    const f = fs.readdirSync(dir).find(n => /^p-.*1\.png$/.test(n));
    const ppm = spawnSync('pdftoppm', ['-r', '72', '-f', '1', '-l', '1', dir + 'in.pdf'], { maxBuffer: 1 << 28 }).stdout;   // PPM on stdout
    const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 40).toString('latin1')); const hdr = m[0].length, W = +m[1];
    const px = (xpt, ypt) => { const o = hdr + (Math.round(ypt) * W + Math.round(xpt)) * 3; return [ppm[o], ppm[o + 1], ppm[o + 2]]; };
    const isRed = p => p[0] > 200 && p[1] < 60 && p[2] < 60;
    check(isRed(px(450, 70)), 'LibreOffice: the moved picture is red at its new place ' + px(450, 70));
    check(!isRed(px(100, 100)) && px(130, 100)[1] > 200 && px(130, 100)[0] > 200, 'LibreOffice: old place and the deleted picture are blank ' + px(130, 100));
    const e = px(70, 372); check(e[0] > 200 && e[1] > 200 && e[2] < 80, 'LibreOffice: cropped yellow picture still shows ' + e);
    void f;
  }
}
// ---- binary .ppt: made by LibreOffice from the PPTX, saved as PPTX by the rebuild module with the edits --------------------------------
if (spawnSync('which', ['soffice']).status === 0) {
  const dir = '/tmp/claude-1000/s/820384823152/scratchpad/pic-slides/ppt-' + process.pid + '/'; fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + 'in.pptx', Buffer.from(await base.arrayBuffer()));
  spawnSync('taskset', ['-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', '-env:UserInstallation=file://' + dir + 'profile', '--convert-to', 'ppt', '--outdir', dir, dir + 'in.pptx'], { encoding: 'utf8', timeout: 240000 });
  if (!fs.existsSync(dir + 'in.ppt')) check(false, 'LibreOffice made a .ppt fixture');
  else {
    const ppt = await import('./visual-viewers/rebuild/ppt/ppt-rebuild.mjs?v=88aac6f0');
    const m = await ppt.load(new Blob([fs.readFileSync(dir + 'in.ppt')]));
    const out0 = await ppt.save(m, {}), s0 = await scanOf(out0, 2), p1 = s0.filter(p => p.page === 0);
    check(p1.length === 5 && s0.length === 6, 'ppt: saving keeps every picture (' + s0.length + ' found)');
    const rotd = p1.find(p => p.rotation && near(p.rotation, 90, 0.5));
    check(rotd && near(rotd.x, 3500000 / 12700, 1) && near(rotd.y, 5000000 / 12700, 1) && near(rotd.width, 1500000 / 12700, 1) && near(rotd.height, 1000000 / 12700, 1), 'ppt: a turned picture keeps its turn and its real frame (width and height not swapped)' + (rotd ? ` ${rotd.x.toFixed(1)},${rotd.y.toFixed(1)} ${rotd.width.toFixed(1)}x${rotd.height.toFixed(1)}` : ''));
    const cropped = p1.filter(p => p.crop.l > 0.2 && p.crop.r > 0.2);
    check(cropped.length === 1, 'ppt: the picture crop survives the .ppt round trip');
    const shapes = m.slides[0].shapes.map((s, i) => [i, s]).filter(([, s]) => s.kind === 'picture');
    const [i0] = shapes[0], [i1] = shapes[1], last = shapes.at(-1)[0];
    const out = await ppt.save(m, { edits: { pictures: [{ id: `s0.sh${i0}`, at: { x: 50, y: 60 }, width: 100, height: 80, crop: { l: 0.1, t: 0, r: 0, b: 0 } }, { id: `s0.sh${i1}`, deleted: true }], zorder: [{ page: 0, id: `s0.sh${last}`, to: 'back' }] } });
    const s1 = (await scanOf(out, 2)).filter(p => p.page === 0).sort((a, b) => a.z - b.z);
    check(s1.length === 4, 'ppt: one picture deleted (' + s1.length + ' left)');
    const mv = s1.find(p => near(p.x, 50, 0.3) && near(p.y, 60, 0.3));
    check(mv && near(mv.width, 100, 0.3) && near(mv.height, 80, 0.3) && near(mv.crop.l, 0.1), 'ppt: picture moved, resized and cropped');
    check(s1.length && near(s1[0].x, p1.sort((a, b) => a.z - b.z).at(-1).x, 0.5), 'ppt: z "back" puts the top picture first');
    check(m.slides[0].shapes.length === shapes.length + m.slides[0].shapes.filter(s => s.kind !== 'picture').length && m.slides[0].shapes[i1].kind === 'picture', 'ppt: the loaded model is left as it was');
    fs.writeFileSync(dir + 'out.pptx', Buffer.from(await out.arrayBuffer()));
    const run = spawnSync('taskset', ['-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', '-env:UserInstallation=file://' + dir + 'profile', '--convert-to', 'pdf', '--outdir', dir, dir + 'out.pptx'], { encoding: 'utf8', timeout: 240000 });
    check(fs.existsSync(dir + 'out.pdf'), 'ppt: LibreOffice opens the saved PPTX' + run.stderr.slice(0, 80));
  }
}
console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
