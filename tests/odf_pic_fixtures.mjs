// Synthetic OpenDocument fixtures for the picture tests (test-pic-edit-odf.mjs, test-pic-edit-odf.py): built here, nothing from user folders.
import { deflateRawSync, deflateSync, inflateRawSync } from 'node:zlib';
export const enc = new TextEncoder(), dec = new TextDecoder();
const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function makeZip(files) {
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
  return Buffer.concat([...parts, ...cds, e]);
}
// PNG made of two halves (left colour a, right colour b); 40 x 30 px at 96 dpi -> 30 x 22.5 pt
function png(a, b, W = 40, H = 30) {
  const raw = new Uint8Array((W * 3 + 1) * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = x < W / 2 ? a : b; raw.set(c, y * (W * 3 + 1) + 1 + x * 3); }
  const chunk = (t, d) => { const o = new Uint8Array(12 + d.length), v = new DataView(o.buffer); v.setUint32(0, d.length); o.set(enc.encode(t), 4); o.set(d, 8); v.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length))); return o; };
  const ih = new Uint8Array(13), iv = new DataView(ih.buffer); iv.setUint32(0, W); iv.setUint32(4, H); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))]);
}
const RED = [255, 0, 0], BLUE = [0, 0, 255], GREEN = [0, 200, 0], MAG = [255, 0, 255];
const P1 = png(RED, BLUE), P2 = png(GREEN, GREEN), P3 = png(MAG, MAG);

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"';
const XH = '<?xml version="1.0" encoding="UTF-8"?>\n';
const frame = (o) => `<draw:frame draw:style-name="${o.style}" draw:name="${o.name}"${o.anchor ? ` text:anchor-type="${o.anchor}"` : ''}${o.pg ? ` text:anchor-page-number="${o.pg}"` : ''}${o.x ? ` svg:x="${o.x}" svg:y="${o.y}"` : ''} svg:width="${o.w}" svg:height="${o.h}" draw:z-index="${o.z}">` +
  (o.bin ? `<draw:image><office:binary-data>${o.bin.toString('base64')}</office:binary-data></draw:image>` : `<draw:image xlink:href="${o.href}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>`) + '</draw:frame>';
const grStyles = `<style:style style:name="fr1" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:wrap="run-through" style:run-through="foreground" style:vertical-pos="from-top" style:vertical-rel="page" style:horizontal-pos="from-left" style:horizontal-rel="page"/></style:style>` +
  `<style:style style:name="fr2" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline" style:horizontal-pos="center" style:horizontal-rel="paragraph"/></style:style>`;
const PAGEL = '<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2cm" fo:margin-right="2cm"/></style:page-layout>';
const MIME = { odt: 'text', odp: 'presentation', odg: 'graphics' };
const manifest = ext => XH + `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.${MIME[ext]}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>` +
  ['p1', 'p2', 'p3'].map(n => `<manifest:file-entry manifest:full-path="Pictures/${n}.png" manifest:media-type="image/png"/>`).join('') + '</manifest:manifest>';
const stylesXml = (ext, size) => XH + `<office:document-styles ${NS} office:version="1.2"><office:styles><style:style style:name="Graphics" style:family="graphic"/></office:styles><office:automatic-styles>${PAGEL.replace('21cm', ext === 'odt' ? '21cm' : (size?.w ?? '28cm')).replace('29.7cm', ext === 'odt' ? '29.7cm' : (size?.h ?? '15.75cm')).replace(/fo:margin-(\w+)="2cm"/g, (m, k) => ext === 'odt' ? m : `fo:margin-${k}="0cm"`)}</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>`;
// ODT: paragraph 1 text, paragraph 2 with an inline picture, A and B page-anchored and overlapping (A under B)
const bodyOdt = (flat) => `<office:text><text:p>First paragraph.</text:p><text:p>Inline here: ${frame({ style: 'fr2', name: 'Inline', anchor: 'as-char', w: '3cm', h: '2.25cm', z: 1, href: 'Pictures/p1.png', bin: flat ? P1 : null })} end.</text:p><text:p>Third paragraph ${frame({ style: 'fr1', name: 'A', anchor: 'page', pg: 1, x: '10cm', y: '15cm', w: '4cm', h: '3cm', z: 2, href: 'Pictures/p2.png', bin: flat ? P2 : null })}${frame({ style: 'fr1', name: 'B', anchor: 'page', pg: 1, x: '11cm', y: '16cm', w: '4cm', h: '3cm', z: 3, href: 'Pictures/p3.png', bin: flat ? P3 : null })}</text:p></office:text>`;
const slideFrames = (flat, pg) => (pg === 1 ? frame({ style: 'gr1', name: 'A', x: '2cm', y: '2cm', w: '6cm', h: '4.5cm', z: 0, href: 'Pictures/p2.png', bin: flat ? P2 : null }) + frame({ style: 'gr1', name: 'B', x: '4cm', y: '3cm', w: '6cm', h: '4.5cm', z: 1, href: 'Pictures/p3.png', bin: flat ? P3 : null }) + frame({ style: 'gr2', name: 'C', x: '15cm', y: '5cm', w: '6cm', h: '4.5cm', z: 2, href: 'Pictures/p1.png', bin: flat ? P1 : null }) : '');
const grAuto = '<style:style style:name="gr1" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="none"/></style:style><style:style style:name="gr2" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="none" fo:clip="rect(0in, 0.2in, 0in, 0.2in)"/></style:style>';
const bodyDraw = (ext, flat) => ext === 'odp' ? `<office:presentation><draw:page draw:name="page1" draw:master-page-name="Default">${slideFrames(flat, 1)}<draw:frame draw:name="Title" svg:x="1cm" svg:y="12cm" svg:width="12cm" svg:height="1.5cm"><draw:text-box><text:p>Title of the first slide</text:p></draw:text-box></draw:frame></draw:page><draw:page draw:name="page2" draw:master-page-name="Default"/></office:presentation>` : `<office:drawing><draw:page draw:name="page1" draw:master-page-name="Default">${slideFrames(flat, 1)}</draw:page></office:drawing>`;
const contentXml = (ext) => XH + `<office:document-content ${NS} office:version="1.2"><office:automatic-styles>${ext === 'odt' ? grStyles : grAuto}</office:automatic-styles><office:body>${ext === 'odt' ? bodyOdt(false) : bodyDraw(ext, false)}</office:body></office:document-content>`;
function makeFile(ext, size) {
  return makeZip([['mimetype', `application/vnd.oasis.opendocument.${MIME[ext]}`, true], ['META-INF/manifest.xml', manifest(ext)], ['content.xml', contentXml(ext)], ['styles.xml', stylesXml(ext, size)], ['Pictures/p1.png', P1], ['Pictures/p2.png', P2], ['Pictures/p3.png', P3]]);
}
function flatXml(ext) {
  const st = stylesXml(ext).replace(/^<\?xml[^>]*\?>\n/, '').replace(/<office:document-styles/, '<office:document').replace('</office:document-styles>', '').replace(/<office:document ([^>]*)>/, (m, a) => `<office:document ${a} office:mimetype="application/vnd.oasis.opendocument.${MIME[ext]}">`);
  const body = ext === 'odt' ? bodyOdt(true) : bodyDraw(ext, true), auto = ext === 'odt' ? grStyles : grAuto;
  return XH + st.replace('</office:automatic-styles>', auto + '</office:automatic-styles>') + `<office:body>${body}</office:body></office:document>`;
}
function readZip(buf) {
  const out = new Map(); let e = buf.length - 22; while (e > 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lh = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), raw = buf.subarray(lh, lh + cs); out.set(name, m === 8 ? inflateRawSync(raw) : raw); p += 46 + nl + xl + cl;
  }
  return out;
}

export { makeZip, readZip, png, makeFile, flatXml, contentXml, frame, P1, P2, P3, RED, BLUE, GREEN, MAG, MIME };

// Documents without any picture (the views must draw them exactly as before the picture work)
const strip = x => x.replace(/<draw:frame\b[\s\S]*?<\/draw:frame>/g, '');
const shapes = '<draw:rect svg:x="2cm" svg:y="2cm" svg:width="8cm" svg:height="3cm"><text:p>Hello drawing</text:p></draw:rect><draw:rect svg:x="12cm" svg:y="6cm" svg:width="9cm" svg:height="4cm"><text:p>Second shape with some longer words inside</text:p></draw:rect>';
const long = Array.from({ length: 30 }, (_, i) => `<text:p>Paragraph ${i + 1}: the quick brown fox jumps over the lazy dog, again and again, to make this line wrap across the page width more than once.</text:p>`).join('');
function noPicBody(ext) { return ext === 'odt' ? `<office:text>${long}</office:text>` : ext === 'odp' ? `<office:presentation><draw:page draw:name="p1" draw:master-page-name="Default">${shapes}</draw:page><draw:page draw:name="p2" draw:master-page-name="Default"/></office:presentation>` : `<office:drawing><draw:page draw:name="p1" draw:master-page-name="Default">${shapes}</draw:page></office:drawing>`; }
export function noPicFile(ext) {
  const content = XH + `<office:document-content ${NS} office:version="1.2"><office:automatic-styles/><office:body>${noPicBody(ext)}</office:body></office:document-content>`;
  return makeZip([['mimetype', `application/vnd.oasis.opendocument.${MIME[ext]}`, true], ['META-INF/manifest.xml', manifest(ext).replace(/<manifest:file-entry[^>]*Pictures[^>]*\/>/g, '')], ['content.xml', content], ['styles.xml', stylesXml(ext)]]);
}
export function noPicFlat(ext) {
  const f = flatXml(ext).replace(/<office:body>[\s\S]*<\/office:body>/, `<office:body>${noPicBody(ext)}</office:body>`);
  return strip(f);
}
