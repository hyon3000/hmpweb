// Pictures put into docx / pptx / odt / odp / odg / hwpx / flat ODF (visual-viewers/doc-picture-xml.mjs).
// Synthetic packages only. Checks: our own readers find the picture (size and place within 1 pt), text and unrelated parts are untouched,
// the XML is well formed with declared prefixes, relationships / content types / manifests resolve, and (if soffice is installed)
// LibreOffice puts the picture on the expected page. Run: node test-doc-picture-xml.mjs
import { readDirectory, readEntry, writePatched } from './visual-viewers/doc-edit-zip.mjs?v=677f8fd7';
import { addPictures, addPicturesFlatOdf, canPlace, PictureError } from './visual-viewers/doc-picture-xml.mjs?v=4a4b4283';
import { FORMATS, scan, applyEdits, TOKEN } from './visual-viewers/doc-edit-xml.mjs?v=b8506a69';
import { openWordRich, readWordPage } from './visual-viewers/office-region/word-rich-region.mjs?v=1c0b9126';
import { readOdfSlide } from './visual-viewers/office-region/odf-region.mjs?v=0f4b2987';
import { readHwpxRange } from './visual-viewers/office-region/hwpx-region.mjs?v=d34e752f';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const enc = new TextEncoder(), dec = new TextDecoder();
const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function makeZip(files) {   // [name, string|Uint8Array, store?]
  const parts = [], cds = []; let pos = 0;
  for (const [name, d, store] of files) {
    const data = typeof d === 'string' ? enc.encode(d) : d, body = store ? data : new Uint8Array(deflateRawSync(data)), nb = enc.encode(name);
    const h = new Uint8Array(30 + nb.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(8, store ? 0 : 8, true); v.setUint32(14, crc(data), true);
    v.setUint32(18, body.length, true); v.setUint32(22, data.length, true); v.setUint16(26, nb.length, true); h.set(nb, 30);
    const c = new Uint8Array(46 + nb.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(10, store ? 0 : 8, true); w.setUint32(16, crc(data), true);
    w.setUint32(20, body.length, true); w.setUint32(24, data.length, true); w.setUint16(28, nb.length, true); w.setUint32(42, pos, true); c.set(nb, 46);
    parts.push(h, body); cds.push(c); pos += h.length + body.length;
  }
  const cdLen = cds.reduce((n, c) => n + c.length, 0), e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, cdLen, true); ev.setUint32(16, pos, true);
  return new Blob([...parts, ...cds, e]);
}
// pictures: a red PNG (40x30) and a blue JPEG (40x30)
function pngRed() {
  const W = 40, H = 30, raw = new Uint8Array((W * 3 + 1) * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { raw[y * (W * 3 + 1) + 1 + x * 3] = 255; }
  const chunk = (t, d) => { const o = new Uint8Array(12 + d.length), v = new DataView(o.buffer); v.setUint32(0, d.length); o.set(enc.encode(t), 4); o.set(d, 8); v.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length))); return o; };
  const ih = new Uint8Array(13), iv = new DataView(ih.buffer); iv.setUint32(0, W); iv.setUint32(4, H); ih[8] = 8; ih[9] = 2;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))];
  return Uint8Array.from(Buffer.concat(parts));
}
const JPG_B64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAeACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD896KKK/1TPhwooooAKKKKACiiigAooooAKKKKAP/Z';
const PNG = { bytes: pngRed(), mime: 'image/png', pxWidth: 40, pxHeight: 30, name: 'red.png' };
const JPG = { bytes: new Uint8Array(Buffer.from(JPG_B64, 'base64')), mime: 'image/jpeg', pxWidth: 40, pxHeight: 30, name: 'blue.jpg' };

// ---- synthetic packages ---------------------------------------------------------------------------------------------------
const XMLH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const wp = t => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const docx = () => makeZip([
  ['[Content_Types].xml', XMLH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
  ['_rels/.rels', XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
  ['word/_rels/document.xml.rels', XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'],
  ['word/document.xml', XMLH + `<w:document ${W_NS}><w:body>${wp('Alpha one')}${wp('Beta two')}${wp('Gamma three')}${wp('Delta four')}<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ['word/header1.xml', XMLH + `<w:hdr ${W_NS}>${wp('Header text')}</w:hdr>`],
  ['word/unrelated.bin', new Uint8Array([1, 2, 3, 4, 5])],
]);
const PRES = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const slide = (t, id) => XMLH + `<p:sld ${PRES}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
const LAYREL = XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>';
const pptx = () => makeZip([   // presentation order: slide2.xml first, then slide1.xml
  ['[Content_Types].xml', XMLH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/></Types>'],
  ['_rels/.rels', XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>'],
  ['ppt/presentation.xml', XMLH + `<p:presentation ${PRES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId9"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId7"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`],
  ['ppt/_rels/presentation.xml.rels', XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/></Relationships>'],
  ['ppt/slides/slide1.xml', slide('Second in order', 2)], ['ppt/slides/slide2.xml', slide('First in order', 5)],
  ['ppt/slides/_rels/slide1.xml.rels', LAYREL], ['ppt/slides/_rels/slide2.xml.rels', LAYREL],
  ['ppt/slideLayouts/slideLayout1.xml', XMLH + `<p:sldLayout ${PRES}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`],
  ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>'],
  ['ppt/slideMasters/slideMaster1.xml', XMLH + `<p:sldMaster ${PRES}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`],
  ['ppt/slideMasters/_rels/slideMaster1.xml.rels', XMLH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>'],
]);
const O_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
const odfBody = (body, extra = '') => `<office:document-content ${O_NS}${extra}><office:automatic-styles/><office:body>${body}</office:body></office:document-content>`;
const manifest = (mime) => XMLH + `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
const tp = t => `<text:p>${t}</text:p>`;
const odt = () => makeZip([['mimetype', 'application/vnd.oasis.opendocument.text', true], ['content.xml', XMLH + odfBody(`<office:text>${tp('Alpha one')}${tp('Beta two')}${tp('Gamma three')}</office:text>`)], ['META-INF/manifest.xml', manifest('application/vnd.oasis.opendocument.text')]]);
const DR = ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const pg = (n, t) => `<draw:page draw:name="page${n}" draw:master-page-name="Default"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="2cm"><draw:text-box>${tp(t)}</draw:text-box></draw:frame></draw:page>`;
const odp = () => makeZip([['mimetype', 'application/vnd.oasis.opendocument.presentation', true], ['content.xml', XMLH + odfBody(`<office:presentation>${pg(1, 'Slide one')}${pg(2, 'Slide two')}</office:presentation>`, DR)], ['META-INF/manifest.xml', manifest('application/vnd.oasis.opendocument.presentation')]]);
const odg = () => makeZip([['mimetype', 'application/vnd.oasis.opendocument.graphics', true], ['content.xml', XMLH + odfBody(`<office:drawing>${pg(1, 'Page one')}${pg(2, 'Page two')}</office:drawing>`, DR)], ['META-INF/manifest.xml', manifest('application/vnd.oasis.opendocument.graphics')]]);
const HWP_NS = 'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"';
const hp = (t, id = 0) => `<hp:p id="${id}" paraPrIDRef="1" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="3"><hp:t>${t}</hp:t></hp:run></hp:p>`;
const hwpx = () => makeZip([
  ['mimetype', 'application/hwp+zip', true],
  ['META-INF/container.xml', XMLH + '<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>'],
  ['Contents/content.hpf', XMLH + '<opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest><opf:spine><opf:itemref idref="header"/><opf:itemref idref="section0"/></opf:spine></opf:package>'],
  ['Contents/header.xml', XMLH + '<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"/>'],
  ['Contents/section0.xml', XMLH + `<hs:sec ${HWP_NS}>${hp('Alpha one')}${hp('Beta two')}${hp('Gamma three')}</hs:sec>`],
]);
const flat = (mime, body, extra = '') => XMLH + `<office:document ${O_NS}${DR}${extra} office:mimetype="${mime}" office:version="1.2"><office:automatic-styles/><office:body>${body}</office:body></office:document>`;
const fodt = () => flat('application/vnd.oasis.opendocument.text', `<office:text>${tp('Alpha one')}${tp('Beta two')}${tp('Gamma three')}</office:text>`);
const fodp = () => flat('application/vnd.oasis.opendocument.presentation', `<office:presentation>${pg(1, 'Slide one')}${pg(2, 'Slide two')}</office:presentation>`);
const fodg = () => flat('application/vnd.oasis.opendocument.graphics', `<office:drawing>${pg(1, 'Page one')}${pg(2, 'Page two')}</office:drawing>`);
const fods = () => flat('application/vnd.oasis.opendocument.spreadsheet', `<office:spreadsheet><table:table table:name="Sheet1" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"><table:table-row><table:table-cell office:value-type="string"><text:p>A1</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>B1</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet>`);

// ---- helpers ----------------------------------------------------------------------------------------------------------------
async function open(blob) { const dir = await readDirectory(blob); return { dir, get: n => readEntry(dir, n) }; }
async function save(blob, kind, pictures, { edits, opts } = {}) {
  const { dir, get } = await open(blob), rep = new Map();
  if (edits) for (const [n, [cfg, m]] of Object.entries(edits)) rep.set(n, enc.encode(applyEdits(dec.decode(await get(n)), cfg, m)));
  const getPart = async n => rep.get(n) ?? await get(n);
  const added = await addPictures(kind, getPart, pictures, { original: get, ...opts });
  for (const [n, b] of added) rep.set(n, b);
  const chunks = []; await writePatched(dir, rep, async c => { chunks.push(c); });
  const out = new Blob(chunks), o = await open(out);
  return { out, o, added, rep, orig: { dir, get } };
}
// well formed: tags nest, one root, and every prefix used is declared somewhere in the part
function wellFormed(xml) {
  const re = new RegExp(TOKEN.source, 'g'), st = []; let m, roots = 0; const used = new Set(), declared = new Set(['xml', 'xmlns']);
  while ((m = re.exec(xml))) {
    if (m[2] === undefined) { if (m[5] !== undefined && !st.length && m[5].trim()) return 'text outside root'; continue; }
    if (m[1]) { if (st.pop() !== m[2]) return 'mismatched </' + m[2] + '>'; continue; }
    if (!st.length && ++roots > 1) return 'two roots';
    if (!m[4]) st.push(m[2]);
    for (const x of [m[2].includes(':') ? m[2] : '', ...[...m[3].matchAll(/\s([\w.-]+:[\w.-]+)\s*=/g)].map(a => a[1])]) used.add(x.split(':')[0]);
    for (const d of m[3].matchAll(/\sxmlns:([\w.-]+)\s*=/g)) declared.add(d[1]);
  }
  if (st.length) return 'unclosed ' + st.at(-1);
  for (const p of used) if (p && !declared.has(p)) return 'prefix ' + p + ' not declared';
  return null;
}
async function allWellFormed(o, label) {
  const bad = []; for (const e of o.dir.entries) if (/\.(xml|rels|hpf)$/.test(e.name)) { const r = wellFormed(dec.decode(await o.get(e.name))); if (r) bad.push(e.name + ': ' + r); }
  check(!bad.length, label + ': every XML part is well formed' + (bad.length ? ' — ' + bad.join('; ') : ''));
}
async function sameBytes(o, orig, changed, label) {
  const diff = []; for (const e of orig.dir.entries) { if (changed.includes(e.name)) continue; const a = await orig.get(e.name), b = await o.get(e.name); if (!b || Buffer.compare(Buffer.from(a), Buffer.from(b))) diff.push(e.name); }
  check(!diff.length, label + ': unrelated parts are byte-identical' + (diff.length ? ' — changed: ' + diff : ''));
}
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
const textsOf = (xml, cfg) => scan(xml, cfg).map(p => p.text);

// ---- DOCX ----------------------------------------------------------------------------------------------------------------------
const picsDocx = [
  { image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 200, y: 300 } },   // floating, next to "Beta two"
  { image: JPG, width: 60, height: 45, at: { kind: 'flow', para: '0:3', after: false } },                           // inline before "Delta four"
  { image: PNG, width: 50, height: 50, at: { kind: 'flow', para: '1:0', after: true } },                            // inline after the header paragraph
];
const docxTree = xml => {   // tiny {n,a,c} tree like word-rich-region builds
  const re = new RegExp(TOKEN.source, 'g'), root = { n: '#', c: [] }, st = [root]; let m;
  while ((m = re.exec(xml))) {
    if (m[2] === undefined) continue; if (m[1]) { st.pop(); continue; }
    const a = {}; for (const x of m[3].matchAll(/\s([\w:.-]+)\s*=\s*"([^"]*)"/g)) a[x[1]] = x[2];
    const node = { n: m[2], a, c: [] }; st.at(-1).c.push(node); if (!m[4]) st.push(node);
  }
  return root.c[0];
};
async function testDocx() {
  const r = await save(docx(), 'docx', picsDocx);
  const { o, added } = r, doc = dec.decode(await o.get('word/document.xml')), head = dec.decode(await o.get('word/header1.xml'));
  check([...added.keys()].filter(k => k.startsWith('word/media/')).length === 2, 'docx: two media parts (PNG used twice shares one part)');
  check(Buffer.compare(Buffer.from(await o.get([...added.keys()].find(k => k.endsWith('.png')))), Buffer.from(PNG.bytes)) === 0, 'docx: PNG bytes stored unchanged');
  const ct = dec.decode(await o.get('[Content_Types].xml'));
  check(/Extension="png"/.test(ct) && /Extension="jpg"/.test(ct), 'docx: content types list png and jpg');
  const ids = [...(doc + head).matchAll(/<wp:docPr\b[^>]*\sid="(\d+)"/g)].map(m => m[1]);
  check(ids.length === 3 && new Set(ids).size === 3, 'docx: unique docPr ids');
  check(/<wp:anchor\b[^>]*behindDoc="0"/.test(doc) && /<wp:wrapNone\/>/.test(doc) && /<wp:positionH relativeFrom="page"><wp:posOffset>2540000<\/wp:posOffset>/.test(doc) && /<wp:positionV relativeFrom="page"><wp:posOffset>3810000<\/wp:posOffset>/.test(doc), 'docx: floating anchor at page (200pt, 300pt) in EMU, wrapNone, in front');
  const paras = scan(doc, FORMATS.docx);
  const beta = paras.find(p => p.text === 'Beta two'); check(doc.slice(beta.a, beta.b).includes('<wp:anchor'), 'docx: the floating picture sits in the "Beta two" paragraph');
  check(textsOf(doc, FORMATS.docx).join('|') === 'Alpha one|Beta two|Gamma three|Delta four', 'docx: text unchanged');
  check(/<wp:inline\b/.test(doc) && doc.indexOf('<wp:inline') < doc.indexOf('Delta four') && doc.indexOf('<wp:inline') > doc.indexOf('Gamma three'), 'docx: inline picture in a new paragraph before "Delta four"');
  check(/<wp:inline\b/.test(head), 'docx: header paragraph gets its picture in header1.xml');
  check(/Target="media\/hmpimg\d\.png"/.test(dec.decode(await o.get('word/_rels/header1.xml.rels'))) && /Target="media\/hmpimg\d\.png"/.test(dec.decode(await o.get('word/_rels/document.xml.rels'))), 'docx: relationships in the document rels and in the header\'s own rels');
  // relationships resolve
  for (const part of ['word/document.xml', 'word/header1.xml']) {
    const x = dec.decode(await o.get(part)), rels = dec.decode(await o.get(part.replace(/([^/]+)$/, '_rels/$1.rels')));
    const okAll = [...x.matchAll(/r:embed="([^"]+)"/g)].every(m => { const t = new RegExp(`Id="${m[1]}"[^>]*Target="([^"]+)"`).exec(rels) || new RegExp(`Target="([^"]+)"[^>]*Id="${m[1]}"`).exec(rels); return t && o.dir.byName.has('word/' + t[1]); });
    check(okAll, 'docx: ' + part + ' pictures resolve to media parts');
  }
  await allWellFormed(o, 'docx'); await sameBytes(o, r.orig, ['word/document.xml', 'word/header1.xml', '[Content_Types].xml', 'word/_rels/document.xml.rels'], 'docx');
  // our own page renderer
  const ctx = await openWordRich(r.out), page = await readWordPage(ctx, 1, null);
  const imgs = [...page.html.matchAll(/<img[^>]*data-p="([^"]+)"[^>]*style="width:([\d.]+)px;height:([\d.]+)px/g)];
  check(imgs.length === 2, 'docx: the page renderer finds the 2 body pictures (headers are not drawn by it): ' + imgs.length);
  const sizes = imgs.map(m => [+m[2] * 0.75, +m[3] * 0.75].map(v => Math.round(v * 10) / 10).join('x')).sort();
  check(sizes.join(',') === ['100x75', '60x45'].sort().join(','), 'docx: picture sizes read back within 1 pt: ' + sizes);
  // text edits first: split paragraph 0, then drop a picture next to the original paragraph 2 ("Gamma three"), now number 3
  const x0 = dec.decode(await (await open(docx())).get('word/document.xml'));
  const e = await save(docx(), 'docx', [{ image: PNG, width: 40, height: 30, at: { kind: 'flow', para: '0:2', after: true, page: 0, x: 72, y: 72 } }], { edits: { 'word/document.xml': [FORMATS.docx, new Map([[0, { parts: ['Alpha', 'one'] }]])] } });
  const ed = dec.decode(await e.o.get('word/document.xml')), pg = scan(ed, FORMATS.docx).find(p => p.text === 'Gamma three');
  check(pg && ed.slice(pg.a, pg.b).includes('<wp:anchor') && textsOf(ed, FORMATS.docx).join('|') === 'Alpha|one|Beta two|Gamma three|Delta four', 'docx: a paragraph split in the same save is still found (picture on "Gamma three")');
  const m = await save(docx(), 'docx', [{ image: PNG, width: 40, height: 30, at: { kind: 'flow', para: '0:1', after: true } }], { edits: { 'word/document.xml': [FORMATS.docx, new Map([[1, { gone: true }]])] } });
  check(!!m.o, 'docx: a removed paragraph resolves to a neighbour without error'); void x0;
}

// ---- PPTX ----------------------------------------------------------------------------------------------------------------------
async function testPptx() {
  const pics = [{ image: PNG, width: 120, height: 90, at: { kind: 'page', page: 0, x: 100, y: 50 } }, { image: JPG, width: 60, height: 45, at: { kind: 'page', page: 1, x: 10.5, y: 20.25 } }, { image: PNG, width: 30, height: 30, at: { kind: 'page', page: 0, x: 300, y: 200 } }];
  const r = await save(pptx(), 'pptx', pics), { o } = r;
  const first = dec.decode(await o.get('ppt/slides/slide2.xml')), second = dec.decode(await o.get('ppt/slides/slide1.xml'));   // presentation order!
  const pp = xml => [...xml.matchAll(/<p:pic\b[\s\S]*?<\/p:pic>/g)].map(m => ({ id: +/<p:cNvPr id="(\d+)"/.exec(m[0])[1], x: +/<a:off x="(\d+)"/.exec(m[0])[1] / 12700, y: +/<a:off x="\d+" y="(\d+)"/.exec(m[0])[1] / 12700, w: +/<a:ext cx="(\d+)"/.exec(m[0])[1] / 12700, h: +/<a:ext cx="\d+" cy="(\d+)"/.exec(m[0])[1] / 12700, rid: /r:embed="([^"]+)"/.exec(m[0])[1] }));
  const a = pp(first), b = pp(second);
  check(a.length === 2 && b.length === 1, 'pptx: pictures land on the first slide IN PRESENTATION ORDER (slide2.xml), not slide1.xml');
  check(near(a[0].x, 100) && near(a[0].y, 50) && near(a[0].w, 120) && near(a[0].h, 90) && near(b[0].x, 10.5) && near(b[0].y, 20.25) && near(b[0].w, 60), 'pptx: position and size within 1 pt');
  check(a[0].id > 5 && a[1].id > a[0].id && b[0].id > 2, 'pptx: unique cNvPr ids (' + a.map(x => x.id) + ' / ' + b.map(x => x.id) + ')');
  const rels = dec.decode(await o.get('ppt/slides/_rels/slide2.xml.rels'));
  check(a.every(p => new RegExp(`Id="${p.rid}"[^>]*Target="\\.\\./media/hmpimg\\d\\.png"`).test(rels)) && [...r.added.keys()].filter(k => k.startsWith('ppt/media/')).every(k => o.dir.byName.has(k)), 'pptx: relationships resolve to ppt/media');
  check(/Extension="png"/.test(dec.decode(await o.get('[Content_Types].xml'))) && /Extension="jpg"/.test(dec.decode(await o.get('[Content_Types].xml'))), 'pptx: content types');
  check(textsOf(first, FORMATS.pptx)[0] === 'First in order' && textsOf(second, FORMATS.pptx)[0] === 'Second in order', 'pptx: text unchanged');
  await allWellFormed(o, 'pptx'); await sameBytes(o, r.orig, ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/_rels/slide1.xml.rels', 'ppt/slides/_rels/slide2.xml.rels', '[Content_Types].xml'], 'pptx');
  check(!canPlace('pptx', { kind: 'page', page: 5, x: 1, y: 1 }, { pages: 2 }).ok && canPlace('pptx', { kind: 'page', page: 1, x: 1, y: 1 }, { pages: 2 }).ok, 'pptx: canPlace refuses a slide that does not exist');
  const e = await err(() => save(pptx(), 'pptx', [{ image: PNG, width: 1, height: 1, at: { kind: 'page', page: 9, x: 1, y: 1 } }]));
  check(e?.code === 'bad-place', 'pptx: a missing slide gives a friendly error with .code');
}

// ---- ODF -----------------------------------------------------------------------------------------------------------------------
const frames = xml => [...xml.matchAll(/<draw:frame\b[^>]*>[\s\S]*?<\/draw:frame>/g)].map(m => m[0]).filter(f => /draw:image/.test(f)).map(f => {
  const at = n => (new RegExp(`\\s${n}="([^"]*)"`).exec(f.slice(0, f.indexOf('>')))?.[1]);
  const pt = v => (v == null ? null : parseFloat(v) * ({ pt: 1, cm: 72 / 2.54 }[/[a-z]+$/.exec(v)[0]] || 1));
  return { x: pt(at('svg:x')), y: pt(at('svg:y')), w: pt(at('svg:width')), h: pt(at('svg:height')), anchor: at('text:anchor-type'), page: at('text:anchor-page-number'), style: at('draw:style-name'), href: /xlink:href="([^"]+)"/.exec(f)?.[1], bin: /<office:binary-data>/.test(f), raw: f };
});
async function testOdt() {
  const pics = [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200 } }, { image: JPG, width: 60, height: 45, at: { kind: 'flow', para: '0:2', after: false } }];
  const r = await save(odt(), 'odf', pics), { o } = r, c = dec.decode(await o.get('content.xml')), f = frames(c);
  check(f.length === 2 && f[0].anchor === 'page' && f[0].page === '1' && near(f[0].x, 150) && near(f[0].y, 200) && near(f[0].w, 100) && near(f[0].h, 75), 'odt: page-anchored frame at (150, 200), 100x75 pt');
  check(f[1].anchor === 'as-char' && near(f[1].w, 60), 'odt: as-char frame in its own paragraph');
  check(new RegExp(`style:name="${f[0].style}"[^>]*style:family="graphic"[\\s\\S]*?style:wrap="run-through" style:run-through="foreground"`).test(c), 'odt: automatic graphic style run-through / foreground');
  { const r2 = await save(odt(), 'odf', [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200, inline: true } }]), c2 = dec.decode(await r2.o.get('content.xml')), g = frames(c2);
    check(g.length === 1 && g[0].anchor === 'as-char' && !/svg:x=/.test(c2.slice(c2.indexOf('<draw:frame'), c2.indexOf('</draw:frame>'))), 'item 20 odt: a pasted copy of an inline picture (at.inline) is written as-char, not floating'); }
  const mf = dec.decode(await o.get('META-INF/manifest.xml'));
  check(f.every(x => mf.includes(`manifest:full-path="${x.href}"`) && o.dir.byName.has(x.href)), 'odt: manifest lists every picture and the part exists');
  check(textsOf(c, FORMATS.odf).join('|') === 'Alpha one|Beta two|Gamma three', 'odt: text unchanged');
  const pa = scan(c, FORMATS.odf).find(p => p.text === 'Beta two'); check(c.slice(pa.a, pa.b).includes('draw:frame'), 'odt: floating frame lives in the "Beta two" paragraph');
  await allWellFormed(o, 'odt'); await sameBytes(o, r.orig, ['content.xml', 'META-INF/manifest.xml'], 'odt');
  const e = await save(odt(), 'odf', [{ image: PNG, width: 10, height: 10, at: { kind: 'flow', para: '0:2', after: true } }], { edits: { 'content.xml': [FORMATS.odf, new Map([[0, { parts: ['Alpha', 'one'] }]])] } });
  const ec = dec.decode(await e.o.get('content.xml')), gp = scan(ec, FORMATS.odf).find(p => p.text === 'Gamma three');
  check(gp && ec.indexOf('draw:frame') > gp.b - 1, 'odt: picture after "Gamma three" even though a paragraph was split in the same save');
}
async function testOdpOdg(kind, make, label) {
  const pics = [{ image: PNG, width: 100, height: 75, at: { kind: 'page', page: 1, x: 120.5, y: 80 } }, { image: JPG, width: 50, height: 40, at: { kind: 'page', page: 0, x: 10, y: 20 } }];
  const r = await save(make(), kind, pics), { o } = r, c = dec.decode(await o.get('content.xml')), pgs = [...c.matchAll(/<draw:page\b[\s\S]*?<\/draw:page>/g)].map(m => frames(m[0]));
  check(pgs[0].length === 1 && pgs[1].length === 1 && near(pgs[1][0].x, 120.5) && near(pgs[1][0].y, 80) && near(pgs[1][0].w, 100) && near(pgs[0][0].x, 10), label + ': frames on the right pages at the right place and size');
  check(textsOf(c, FORMATS.odf).length === 2, label + ': text unchanged');
  const mf = dec.decode(await o.get('META-INF/manifest.xml')); check(pgs.flat().every(x => mf.includes(x.href) && o.dir.byName.has(x.href)), label + ': manifest + parts');
  await allWellFormed(o, label); await sameBytes(o, r.orig, ['content.xml', 'META-INF/manifest.xml'], label);
  if (kind === 'odf') {   // our own ODF slide reader
    const s = await readOdfSlide(r.out, 2, { x: 0, y: 0, w: 2000, h: 2000 }), box = s.shapes.map(x => x.box).find(b => Math.abs(b.w - 100 * 4 / 3) < 1.4);
    check(!!box && near(box.x, 120.5 * 4 / 3, 1.4) && near(box.y, 80 * 4 / 3, 1.4), 'odp: readOdfSlide finds the picture frame at the right place (within 1 pt)');
  }
}
async function testHwpxInlinePaste() {   // contract item 20: a pasted copy of an inline picture stays a character in the paragraph at the paste point
  const r = await save(hwpx(), 'hwpx', [{ image: PNG, width: 60, height: 45, at: { kind: 'flow', para: '0:1', after: true, inline: true, page: 0, x: 150, y: 200 } }]);
  const s = dec.decode(await r.o.get('Contents/section0.xml')), pp = [...s.matchAll(/<hp:pic\b[\s\S]*?<\/hp:pic>/g)].map(m => m[0]);
  check(pp.length === 1 && /treatAsChar="1"/.test(pp[0]) && !/IN_FRONT_OF_TEXT/.test(pp[0]), 'hwpx: pasted inline picture is treatAsChar=1, not floating');
  const pa = scan(s, FORMATS.hwpx).find(p => p.text === 'Beta two'); check(!!pa && s.slice(pa.a, pa.b).includes('<hp:pic'), 'hwpx: the inline picture sits in the "Beta two" paragraph (no new paragraph)');
  check(scan(s, FORMATS.hwpx).length === 3, 'hwpx: no paragraph added');
  await allWellFormed(r.o, 'hwpx-inline');
}
async function testHwpx() {
  const pics = [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200 } }, { image: JPG, width: 60, height: 45, at: { kind: 'flow', para: '0:2', after: false } }];
  const r = await save(hwpx(), 'hwpx', pics), { o } = r, s = dec.decode(await o.get('Contents/section0.xml')), hpf = dec.decode(await o.get('Contents/content.hpf'));
  const pp = [...s.matchAll(/<hp:pic\b[\s\S]*?<\/hp:pic>/g)].map(m => m[0]);
  check(pp.length === 2, 'hwpx: two hp:pic elements');
  const f = pp[0], at = n => +new RegExp(`<hp:pos [^>]*${n}="(-?\\d+)"`).exec(f)[1];
  check(/treatAsChar="0"/.test(f) && /vertRelTo="PAPER"/.test(f) && /horzRelTo="PAPER"/.test(f) && /textWrap="IN_FRONT_OF_TEXT"/.test(f) && at('horzOffset') === 15000 && at('vertOffset') === 20000 && /<hp:sz width="10000" height="7500"/.test(f), 'hwpx: floating pic at PAPER (150pt, 200pt) = 15000/20000 HWPUNIT, 10000x7500');
  check(/treatAsChar="1"/.test(pp[1]) && /<hp:sz width="6000" height="4500"/.test(pp[1]), 'hwpx: inline pic treatAsChar=1');
  const ids = [...s.matchAll(/<hp:pic id="(\d+)"/g)].map(m => m[1]); check(new Set(ids).size === 2, 'hwpx: unique pic ids');
  const bins = [...s.matchAll(/binaryItemIDRef="([^"]+)"/g)].map(m => m[1]);
  check(bins.every(b => new RegExp(`<opf:item id="${b}" href="(BinData/[^"]+)"`).test(hpf) && o.dir.byName.has(new RegExp(`<opf:item id="${b}" href="(BinData/[^"]+)"`).exec(hpf)[1])), 'hwpx: BinData parts listed in content.hpf and present');
  const rd = await readHwpxRange(r.out, 1, 1, 10);
  check(rd.paragraphs.map(p => p.text).filter(Boolean).join('|') === 'Alpha one|Beta two|Gamma three', 'hwpx: our reader (readHwpxRange) reads the same text');
  const pa = scan(s, FORMATS.hwpx).find(p => p.text === 'Beta two'); check(s.slice(pa.a, pa.b).includes('<hp:pic'), 'hwpx: floating pic is inside the "Beta two" paragraph');
  await allWellFormed(o, 'hwpx'); await sameBytes(o, r.orig, ['Contents/section0.xml', 'Contents/content.hpf'], 'hwpx');
}
async function testHwpxRebuild() {   // rebuild/hwp/hwpx-rebuild.mjs save(model, { pictures }): text edits first, pictures after
  const R = await import('./visual-viewers/rebuild/hwp/hwpx-rebuild.mjs'), model = await R.load(hwpx());
  R.applyEdits(model, [{ id: '0:0', text: 'Alpha ONE' }]);
  const out = await R.save(model, { pictures: [{ image: PNG, width: 80, height: 60, at: { kind: 'flow', para: '0:2', after: true, page: 0, x: 72, y: 144 } }] });
  const o = await open(out), s = dec.decode(await o.get('Contents/section0.xml')), pa = scan(s, FORMATS.hwpx).find(p => p.text === 'Gamma three');
  check(textsOf(s, FORMATS.hwpx)[0] === 'Alpha ONE' && s.slice(pa.a, pa.b).includes('<hp:pic') && /horzOffset="7200"/.test(s) && [...o.dir.byName.keys()].some(k => /^BinData\/hmpimg\d\.png$/.test(k)), 'hwpx-rebuild: save(model, {pictures}) writes the text edit and the picture');
  await allWellFormed(o, 'hwpx-rebuild');
}
async function testFlat() {
  for (const [label, make] of [['fodt', fodt], ['fodp', fodp], ['fodg', fodg]]) {
    const text = label === 'fodt', pics = text
      ? [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200 } }, { image: JPG, width: 60, height: 45, at: { kind: 'flow', para: '0:0', after: false } }]
      : [{ image: PNG, width: 100, height: 75, at: { kind: 'page', page: 1, x: 120, y: 80 } }, { image: JPG, width: 60, height: 45, at: { kind: 'page', page: 0, x: 10, y: 20 } }];
    const base = make(), x = addPicturesFlatOdf(base, pics), f = frames(x).sort((a, b) => b.w - a.w);
    check(f.length === 2 && f.every(q => q.bin), label + ': two frames with base64 binary data');
    check(Buffer.compare(Buffer.from(/<office:binary-data>([^<]+)</.exec(f[0].raw)[1], 'base64'), Buffer.from(PNG.bytes)) === 0, label + ': PNG bytes survive in base64');
    check(near(f[0].w, 100) && near(f[0].h, 75) && near(f[0].x, text ? 150 : 120) && near(f[0].y, text ? 200 : 80), label + ': size and position within 1 pt');
    const r = wellFormed(x); check(!r, label + ': well formed' + (r ? ' — ' + r : ''));
    check(textsOf(x, FORMATS.odf).join('|') === textsOf(base, FORMATS.odf).join('|'), label + ': text unchanged');
    if (!text) { const pgs = [...x.matchAll(/<draw:page\b[\s\S]*?<\/draw:page>/g)].map(m => frames(m[0])); check(pgs[1].length === 1 && pgs[0].length === 1, label + ': each picture on its own page'); }
  }
  const s = addPicturesFlatOdf(fods(), [{ image: PNG, width: 30, height: 20, at: { kind: 'cell', sheet: 0, row: 0, col: 1, dx: 2, dy: 3 } }]);
  const cellB = /<table:table-cell[^>]*>(?:(?!<\/table:table-cell>)[\s\S])*B1[\s\S]*?<\/table:table-cell>/.exec(s)?.[0] || '';
  check(/text:anchor-type="cell"/.test(cellB) && !wellFormed(s), 'fods: cell-anchored frame inside cell B1 (via the shared frame builder)');
}
async function err(fn) { try { await fn(); return null; } catch (e) { return e; } }
async function testErrors() {
  const get = async () => null, bytes = new Uint8Array(100);
  let e = await err(() => addPictures('docx', get, [{ image: { bytes, mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'x' }, width: 10, height: 10, at: { kind: 'flow', para: '0:0' } }]));
  check(e instanceof PictureError && e.code === 'bad-image' && !/at |Error:/.test(e.message), 'errors: a broken image gives a friendly PictureError (bad-image)');
  e = await err(() => addPictures('docx', async n => (n === 'word/document.xml' ? enc.encode(XMLH + `<w:document ${W_NS}><w:body>${wp('x')}</w:body></w:document>`) : null), [{ image: PNG, width: 10, height: 10, at: { kind: 'flow', para: '0:9', after: true } }]));
  check(e?.code === 'para-missing', 'errors: a missing paragraph id gives para-missing');
  e = await err(() => addPictures('docx', get, [{ image: PNG, width: 10, height: 10, at: { kind: 'flow', para: '0:0' } }]));
  check(e instanceof PictureError, 'errors: an empty package gives a PictureError, not a raw exception');
  e = await err(() => addPictures('xyz', get, []));
  check(e?.code === 'bad-kind', 'errors: unknown kind');
  e = await err(() => addPictures('docx', get, [{ image: PNG, width: 0, height: 10, at: { kind: 'flow', para: '0:0' } }]));
  check(e?.code === 'bad-size', 'errors: zero size');
  check(!canPlace('docx', { kind: 'cell', sheet: 0, row: 0, col: 0 }).ok && !canPlace('docx', { kind: 'flow' }).ok && canPlace('docx', { kind: 'flow', para: '0:1', after: true }).ok && canPlace('odg', { kind: 'page', page: 0, x: 1, y: 2 }).ok, 'errors: canPlace basics');
}

// ---- LibreOffice ---------------------------------------------------------------------------------------------------------------
const SCRATCH = '/tmp/claude-1000/s/820384823152/scratchpad/picxml/';
function ppmBox(path, pred) {   // bounding box (pt at 72 dpi) of the pixels the predicate accepts
  const b = fs.readFileSync(path); let p = 0; const tok = () => { while (/\s/.test(String.fromCharCode(b[p]))) p++; let s = ''; while (!/\s/.test(String.fromCharCode(b[p]))) s += String.fromCharCode(b[p++]); return s; };
  tok(); const W = +tok(), H = +tok(); tok(); p++;
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = p + (y * W + x) * 3; if (pred(b[i], b[i + 1], b[i + 2])) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
async function testLibreOffice() {
  if (spawnSync('which', ['soffice']).status !== 0) { console.log('skip LibreOffice checks: soffice is not on PATH'); return; }
  fs.mkdirSync(SCRATCH, { recursive: true });
  const red = (r, g, b) => r > 200 && g < 60 && b < 60, blue = (r, g, b) => b > 200 && r < 70 && g < 70;
  const cases = [
    ['docx', async () => (await save(docx(), 'docx', [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 200, y: 300 } }])).out, 'docx', 1, red, { x: 200, y: 300, w: 100, h: 75 }],
    ['odt', async () => (await save(odt(), 'odf', [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200 } }])).out, 'odt', 1, red, { x: 150, y: 200, w: 100, h: 75 }],
    ['fodt', async () => new Blob([addPicturesFlatOdf(fodt(), [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200 } }])]), 'fodt', 1, red, { x: 150, y: 200, w: 100, h: 75 }],
    ['pptx', async () => (await save(pptx(), 'pptx', [{ image: PNG, width: 120, height: 90, at: { kind: 'page', page: 1, x: 100, y: 50 } }])).out, 'pptx', 2, red, { x: 100, y: 50, w: 120, h: 90 }],
    ['odp', async () => (await save(odp(), 'odf', [{ image: JPG, width: 120, height: 90, at: { kind: 'page', page: 1, x: 100, y: 50 } }])).out, 'odp', 2, blue, { x: 100, y: 50, w: 120, h: 90 }],
    ['odg', async () => (await save(odg(), 'odg', [{ image: PNG, width: 120, height: 90, at: { kind: 'page', page: 1, x: 100, y: 50 } }])).out, 'odg', 2, red, { x: 100, y: 50, w: 120, h: 90 }],
    ['fodp', async () => new Blob([addPicturesFlatOdf(fodp(), [{ image: PNG, width: 120, height: 90, at: { kind: 'page', page: 1, x: 100, y: 50 } }])]), 'fodp', 2, red, { x: 100, y: 50, w: 120, h: 90 }],
    ['fodg', async () => new Blob([addPicturesFlatOdf(fodg(), [{ image: PNG, width: 120, height: 90, at: { kind: 'page', page: 1, x: 100, y: 50 } }])]), 'fodg', 2, red, { x: 100, y: 50, w: 120, h: 90 }],
    ['hwpx', async () => (await save(hwpx(), 'hwpx', [{ image: PNG, width: 100, height: 75, at: { kind: 'flow', para: '0:1', after: true, page: 0, x: 150, y: 200 } }])).out, 'hwpx', 1, red, { x: 150, y: 200, w: 100, h: 75 }, true],
  ];
  for (const [label, build, ext, page, pred, want, soft] of cases) {
    const dir = SCRATCH + label + '/'; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + 'in.' + ext, Buffer.from(await (await build()).arrayBuffer()));
    const r = spawnSync('taskset', ['-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', '-env:UserInstallation=file://' + dir + 'profile', '--convert-to', 'pdf', '--outdir', dir, dir + 'in.' + ext], { encoding: 'utf8', timeout: 180000 });
    if (!fs.existsSync(dir + 'in.pdf')) { console.log((soft ? 'skip ' : 'FAIL ') + label + ': LibreOffice could not convert it (' + (r.stderr || '').slice(0, 120) + ')'); if (!soft) bad++; continue; }
    const list = spawnSync('pdfimages', ['-list', dir + 'in.pdf'], { encoding: 'utf8' }).stdout.split('\n').slice(2).filter(Boolean).map(l => +l.trim().split(/\s+/)[0]);
    spawnSync('pdftoppm', ['-r', '72', '-f', String(page), '-l', String(page), dir + 'in.pdf', dir + 'pg']);
    const ppm = fs.readdirSync(dir).find(n => n.startsWith('pg') && n.endsWith('.ppm')) || null;
    if (!ppm) { const png = spawnSync('pdftoppm', ['-r', '72', '-f', String(page), '-l', String(page), '-ppm', dir + 'in.pdf', dir + 'pg']); void png; }
    const file = fs.readdirSync(dir).find(n => /^pg.*\.ppm$/.test(n));
    const box = file ? ppmBox(dir + file, pred) : null;
    const ok = box && near(box.x, want.x, 3) && near(box.y, want.y, 3) && near(box.w, want.w, 4) && near(box.h, want.h, 4);
    if (soft && !ok) console.log('skip ' + label + ': LibreOffice (no HWPX import filter or different layout) — images on pages ' + list + ' box ' + JSON.stringify(box));
    else check(!!ok, label + ': LibreOffice PDF shows the picture on page ' + page + ' at ~(' + want.x + ', ' + want.y + ') ' + want.w + 'x' + want.h + ' — got ' + JSON.stringify(box) + ', images on pages ' + list);
  }
}

await testDocx(); await testPptx(); await testOdt(); await testOdpOdg('odf', odp, 'odp'); await testOdpOdg('odg', odg, 'odg'); await testHwpx(); await testHwpxInlinePaste(); await testHwpxRebuild(); await testFlat(); await testErrors(); await testLibreOffice();
console.log(`\n${good} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
