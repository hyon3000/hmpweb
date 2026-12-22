// node shared-helpers.test.mjs -> the shared office helpers: image sniffing, entities, colours, units/line spacing,
// per-render text recording, DOCX style inheritance (B1), RTF picture sizes. No browser needed.
import { imageInfo, imageSize, bmpFileHeader, dibToBmp, colorFromBgr } from '../common/bytes.mjs';
import { decodeXml, decodeXmlStrict, decodeHtml, htmlEntity, HTML_ENTITY_SOURCE } from '../../office-region/xml-entities.mjs?v=221';
import { parseCssColor, highlightColor, WORD_ICO, WORD_HIGHLIGHT, hexColor } from '../../office-region/colors.mjs?v=221';
import { paraLineHeight, lineFactor, TW_PER_PX } from '../../office-region/office-units.mjs?v=221';
import { fontSubstitute, EAST_ASIAN } from '../../office-region/font-fallback.mjs?v=221';
import { recordText, takeText } from '../../office-region/text-record.mjs';
import { makeConverter } from '../../office-region/docx-html.mjs';
import { decode as docEditDecode } from '../../doc-edit-xml.mjs';
import { decodeEntities as odgDecode } from '../../odg/odg-xml.mjs';
import { RtfParser } from '../../rtf/rtf-parser.mjs';
import { newTables, newCodePageDecoder, charsetCodePage } from '../../rtf/rtf-tables.mjs';

let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} (${JSON.stringify(a)})`);

// ---- image sniffing: real headers, then hostile bytes must never throw
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
eq(imageInfo(new Uint8Array(png)), { mime: 'image/png', w: 1, h: 1 }, 'png IHDR');
const jpeg = (marker, len = 17) => { const b = new Uint8Array(4 + 2 + 2 + 2 + len); b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, marker, 0, len, 8, 0, 30, 0, 40]); return b; };
eq(imageInfo(jpeg(0xc0)), { mime: 'image/jpeg', w: 40, h: 30 }, 'jpeg SOF0 after APP0');
eq(imageInfo(jpeg(0xc2)), { mime: 'image/jpeg', w: 40, h: 30 }, 'jpeg progressive SOF2');
eq(imageInfo(jpeg(0xc9))?.w, 40, 'jpeg arithmetic SOF9');
eq(imageInfo(jpeg(0xc4)), null, 'DHT (C4) is not a frame header');
const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 7, 0, 9, 0, 0, 0]);
eq(imageSize(gif), [7, 9], 'gif size');
const bmp = dibToBmp((() => { const d = new Uint8Array(40 + 16); const v = new DataView(d.buffer); v.setUint32(0, 40, true); v.setInt32(4, 5, true); v.setInt32(8, -6, true); v.setUint16(14, 32, true); return d; })());
eq(imageInfo(bmp), { mime: 'image/bmp', w: 5, h: 6 }, 'bmp (top-down height)');
eq(new DataView(bmp.buffer).getUint32(10, true), 54, 'dib->bmp pixel offset');
const dib8 = new Uint8Array(40); new DataView(dib8.buffer).setUint32(0, 40, true); dib8[14] = 8;
eq(new DataView(bmpFileHeader(dib8, 1000).buffer).getUint32(10, true), 14 + 40 + 1024, '8-bit DIB palette');
eq(new DataView(bmpFileHeader(new Uint8Array(3), 3).buffer).getUint32(2, true), 17, 'short DIB header does not throw');
let seed = 9, threw = 0; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (const base of [png, jpeg(0xc0), gif, bmp]) for (let k = 0; k < 2000; k++) {
  const c = new Uint8Array(base).slice(0, Math.floor(rnd() * (base.length + 1)));
  for (let j = 0; j < 3 && c.length; j++) c[Math.floor(rnd() * c.length)] = rnd() * 256;
  try { imageInfo(c); bmpFileHeader(c, c.length); } catch { threw++; }
}
for (const x of [[], [0xff], [0xff, 0xd8], [0xff, 0xd8, 0xff], [0xff, 0xd8, 0xff, 0xc0, 0], [0x42, 0x4d], [0x89, 0x50, 0x4e, 0x47]]) try { imageInfo(new Uint8Array(x)); } catch { threw++; }
ok(threw === 0, 'image sniffing never throws on truncated/mutated input');
eq(imageInfo(null), null, 'imageInfo(null)');

// ---- entities: one decoder, malicious input
eq(decodeXml('&lt;a&gt; &amp;amp; &#65;&#x42; &apos;&quot;'), "<a> &amp; AB '\"", 'xml five names + char refs');
eq(decodeXml('&#99999999;|&#x110000;|&#xD800;|&#0;'), '�|�|�|�', 'xml unusable code points -> U+FFFD');
eq(decodeXml('&constructor;&__proto__;&toString;&nbsp;'), '&constructor;&__proto__;&toString;&nbsp;', 'xml unknown/prototype names stay text');
eq(odgDecode('a&#99999999;b&#x110000;c'), 'abc', 'odg drops unusable references');
eq(docEditDecode('&#0;x&#x110000;'), '&#0;x&#x110000;', 'doc-edit keeps unusable references as written');
const strict = (s) => { try { return decodeXmlStrict(s); } catch (e) { return 'ERR:' + e.message; } };
eq(strict('&#99999999;'), 'ERR:Invalid XML code point', 'strict rejects out-of-range');
eq(strict('&constructor;'), 'ERR:Unsupported XML entity', 'strict rejects prototype names');
eq(strict('&#x110000;'), 'ERR:Invalid XML code point', 'strict rejects > U+10FFFF');
eq(strict('&#1;'), 'ERR:Invalid XML code point', 'strict follows the XML Char production');
eq(strict('a &amp; &#x1F600;'), 'a & \u{1F600}', 'strict accepts valid input');
eq(decodeHtml('&laquo;&rarr;&times;&hearts;&nbsp;&mdash;'), '«→×♥ —', 'html table (union of reader/editor)');
eq(decodeHtml('&constructor;&#99999999;&#x110000;&#0;'), '&constructor;&#99999999;&#x110000;&#0;', 'html leaves unknown/invalid as written');
eq(htmlEntity('constructor'), null, 'htmlEntity uses own properties only');
// The editor maps source <-> rendered text with the same pattern + table the reader renders with.
const sticky = new RegExp(HTML_ENTITY_SOURCE, 'y');
for (const s of ['&laquo;', '&rarr;', '&#X41;', '&frac12;', '&bogus;']) { sticky.lastIndex = 0; const m = sticky.exec(s); eq(m ? htmlEntity(m[1]) ?? m[0] : s, decodeHtml(s), `editor/reader agree on ${s}`); }

// ---- colours
eq(colorFromBgr(0x00563412), '#123456', 'COLORREF is BGR');
eq(colorFromBgr(0xfe0000ff), '#ff0000', 'COLORREF high byte ignored');
eq([parseCssColor('#abc'), parseCssColor('grey'), parseCssColor('rgb(300, 0,16)'), parseCssColor('nope', 'd'), parseCssColor('constructor', 'd')], ['#aabbcc', '#808080', '#ff0010', 'd', 'd'], 'css colour parser');
eq([highlightColor('darkBlue'), highlightColor('constructor'), highlightColor('none')], ['#000080', null, null], 'highlight names');
ok(WORD_ICO.slice(1).every((c) => Object.values(WORD_HIGHLIGHT).includes(c)) && WORD_ICO.length === 17, 'DOC ico palette == the 16 highlight colours');
eq([hexColor('A0b1C2'), hexColor('12345'), hexColor(undefined)], ['#A0b1C2', null, null], 'bare hex');

// ---- fonts, units, line spacing
eq([fontSubstitute('Calibri'), fontSubstitute('constructor')], ['Carlito', null], 'font substitutes (own properties only)');
eq(['한', 'ㄱ', '漢', 'カ', 'Ａ', 'a', '', '\u{20000}'].map((c) => EAST_ASIAN.test(c)), [true, true, true, true, true, false, false, true], 'East Asian test');
eq([paraLineHeight(240, 'auto'), paraLineHeight(360, 'multiple'), paraLineHeight(-300, 'sign'), paraLineHeight(300, 'sign'), paraLineHeight(280, 'exact'), paraLineHeight(0, 'auto')],
  [{ multiple: 1.2 }, { multiple: 360 / 240 * 1.2 }, { exact: 300 }, { atLeast: 300 }, { exact: 280 }, null], 'paraLineHeight rules (single = 1.2)');
ok(lineFactor(276) === 276 / 240 * 1.2 && 300 / TW_PER_PX === 20, 'factor and twips keep the original expression');

// ---- text recording: overlapping renders keep their own runs
{
  const mk = () => ({ font: '10px x', textBaseline: 'top', fillText() {}, getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) });
  const a = mk(), b = mk(), ownerA = {};
  recordText(a, ownerA); a.fillText('A1', 0, 0);
  const rb = recordText(b); b.fillText('B1', 0, 0); a.fillText('A2', 0, 0); b.fillText('B2', 0, 0);
  eq(takeText(ownerA).map((r) => r.t), ['A1', 'A2'], 'render A keeps its runs (by owner)');
  eq(takeText(rb).map((r) => r.t), ['B1', 'B2'], 'render B keeps its runs (by recorder)');
  eq(takeText(a), [], 'taken runs are cleared');
  b.fillText('B3', 0, 0); eq(takeText().map((r) => r.t), ['B3'], 'legacy takeText() = most recent render');
}

// ---- DOCX (B1): a direct w:ind with only some attributes must not erase the style's other indents
{
  const E = (n, a = {}, c = []) => ({ n, a, c });
  const styles = [E('w:style', { 'w:type': 'paragraph', 'w:styleId': 'L' }, [E('w:pPr', {}, [E('w:ind', { 'w:left': '720', 'w:hanging': '360' }), E('w:spacing', { 'w:after': '200', 'w:line': '360' })])])];
  const conv = makeConverter({ styles });
  const p = E('w:p', {}, [E('w:pPr', {}, [E('w:pStyle', { 'w:val': 'L' }), E('w:ind', { 'w:left': '1440' }), E('w:spacing', { 'w:before': '120' })]), E('w:r', {}, [E('w:rPr', {}, [E('w:highlight', { 'w:val': 'constructor' })]), E('w:t', {}, [{ n: '#', t: 'x' }])])]);
  const html = conv.topBlock(p, { cnt: {}, fn: 0 }, 0).html;
  ok(html.includes('padding-left:96.0px') && html.includes('text-indent:-24.0px'), 'B1: style hanging kept under a direct left indent');
  ok(html.includes('margin-bottom:13.3px') && html.includes('line-height:1.800'), 'B1: style spacing kept under a direct before');
  ok(!/function|native code/.test(html), 'prototype names never reach the CSS');
}

// ---- DOCX right-to-left paragraph (w:bidi): jc left/start = the start side (visually right), right/end = the end side (visually left)
{
  const E = (n, a = {}, c = []) => ({ n, a, c }), conv = makeConverter();
  const css = jc => conv.topBlock(E('w:p', {}, [E('w:pPr', {}, [E('w:bidi'), E('w:jc', { 'w:val': jc })]), E('w:r', {}, [E('w:t', {}, [{ n: '#', t: 'x' }])])]), { cnt: {}, fn: 0 }, 0).html;
  const al = h => /text-align:(\w+)/.exec(h)?.[1];
  ok(css('left').includes('direction:rtl'), 'RTL: base direction flips');
  eq([al(css('left')), al(css('start')), al(css('right')), al(css('end'))], ['right', 'right', 'left', 'left'], 'RTL: start side is right, end side is left (never both right)');
}

// ---- RTF pictures: \picw/\pich are HIMETRIC for metafiles/blips, pixels for DIBs
{
  const run = (rtf) => { const blocks = [], blobs = []; const p = RtfParser.restore(null, 0, { T: newTables(), collect: true, sink: (b) => blocks.push(b), blobs }); const u8 = new TextEncoder().encode(rtf); p.feed(u8, 0, u8.length, 0); p.finish(); return { r: blocks.flatMap((b) => b.rs || []).find((r) => r.img !== undefined), blobs }; };
  const emf = run('{\\rtf1\\ansi{\\pict\\emfblip\\picw2540\\pich1270 0102030405}\\par}').r;
  eq([emf?.w, emf?.h], [96, 48], 'emf picw 2540 HIMETRIC = 1 inch = 96 px');
  const dib = run('{\\rtf1\\ansi{\\pict\\dibitmap0\\picw20\\pich10 28000000140000000a00000001002000000000000000000000000000000000000000000000000000}\\par}');
  eq([dib.r?.w, dib.r?.h], [20, 10], 'dib picw/pich are pixels');
  const head = new Uint8Array(await dib.blobs[dib.r.img].blob.slice(0, 14).arrayBuffer());
  eq([head[0], head[1], new DataView(head.buffer).getUint32(10, true)], [0x42, 0x4d, 54], 'dib gets the shared BMP file header');
  const goal = run('{\\rtf1\\ansi{\\pict\\pngblip\\picw999\\pich999\\picwgoal1500\\pichgoal750 89504e47}\\par}').r;
  eq([goal?.w, goal?.h], [100, 50], 'picwgoal (twips) wins');
}

// ---- code pages shared by RTF and EMF
eq([charsetCodePage(130), charsetCodePage(255), charsetCodePage(0), charsetCodePage('constructor')], [1361, 437, undefined, undefined], 'charset table incl. 130/255');
eq(newCodePageDecoder(437).decode(new Uint8Array([0x41, 0xb0, 0xe1])), 'A░ß', 'IBM 437 own table');
eq(newCodePageDecoder(850).decode(new Uint8Array([0x9b])), 'ø', 'IBM 850 own table');

console.log(fail ? `${fail} FAILED` : 'ALL PASSED');
process.exitCode = fail ? 1 : 0;
