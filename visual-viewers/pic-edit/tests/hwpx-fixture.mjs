// Synthetic HWPX for the picture-edit tests (nothing from user files): 4 paragraphs, 2 floating overlapping pictures + 1 inline picture.
// opts.lines: write saved line positions (linesegarray), so the cached-page view draws it; without them the rHWP view does.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipBlob } from '../../rebuild/common/zip-writer.mjs';
import { readDirectory, readEntry } from '../../doc-edit-zip.mjs';
import { hwpPicXml } from '../../rebuild/hwp/hwpx-pic.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// PNG whose pixel (x, y) colour is f(x, y) -> [r, g, b]
export function makePng(w, h, f) {
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(zlib.crc32(o.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3, c = f(x, y); raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
// A: left half red, right half blue (80x60)   B: top half green, bottom yellow (60x80)   C: magenta (40x40)
export const IMG = {
  A: makePng(80, 60, (x) => (x < 40 ? [230, 20, 20] : [20, 20, 230])),
  B: makePng(60, 80, (x, y) => (y < 40 ? [20, 200, 20] : [240, 220, 20])),
  C: makePng(40, 40, () => [220, 20, 220]),
};
const ls = (y, h, w = 42520) => `<hp:linesegarray><hp:lineseg textpos="0" vertpos="${y}" vertsize="${h}" textheight="${h}" baseline="${Math.round(h * 0.85)}" spacing="600" horzpos="0" horzsize="${w}" flags="393216"/></hp:linesegarray>`;

// Three IDENTICAL pictures (same file, same size) on one page, in paragraphs of their own, in the order given by `at`.
// kind 'float': paper-relative at the given [x, y] pt (in document order); 'inline': in the line of text.
export async function makeHwpxSame({ kind = 'float', at = [[400, 100], [100, 100], [250, 100]] } = {}) {
  const base = await readDirectory(new Blob([fs.readFileSync(path.join(here, '../../rebuild/tests/out.hwpx'))]));
  const hdr = await readEntry(base, 'Contents/header.xml'), sec0 = new TextDecoder().decode(await readEntry(base, 'Contents/section0.xml'));
  const secPr = /<hp:secPr[\s\S]*?<\/hp:secPr>/.exec(sec0)[0], colPr = /<hp:ctrl><hp:colPr[\s\S]*?<\/hp:ctrl>/.exec(sec0)[0], NS = /<hs:sec ([^>]*)>/.exec(sec0)[1];
  const pic = (i) => hwpPicXml(kind === 'float' ? { id: 1001 + i, bin: 'imageC', w: 7200, h: 7200, floating: true, x: at[i][0] * 100, y: at[i][1] * 100, zOrder: 1001 + i } : { id: 1001 + i, bin: 'imageC', w: 7200, h: 7200, floating: false });
  const P = (inner) => `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${inner}</hp:p>`;
  const body = [P(`<hp:run charPrIDRef="0">${secPr}${colPr}</hp:run><hp:run charPrIDRef="0"><hp:t>Identical pictures</hp:t></hp:run>`),
    ...[0, 1, 2].map((i) => P(`<hp:run charPrIDRef="0"><hp:t>Paragraph ${i + 1}</hp:t></hp:run><hp:run charPrIDRef="0">${pic(i)}</hp:run>`))].join('');
  const hpf = new TextDecoder().decode(await readEntry(base, 'Contents/content.hpf')).replace('<opf:item id="image1" href="BinData/image1.png" media-type="image/png" isEmbeded="1"/>', '<opf:item id="imageC" href="BinData/imageC.png" media-type="image/png" isEmbeded="1"/>');
  const entries = [{ name: 'mimetype', data: 'application/hwp+zip', store: true }];
  for (const n of ['version.xml', 'META-INF/container.xml', 'META-INF/manifest.xml']) entries.push({ name: n, data: await readEntry(base, n) });
  entries.push({ name: 'Contents/content.hpf', data: hpf }, { name: 'Contents/header.xml', data: hdr }, { name: 'Contents/section0.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hs:sec ${NS}>${body}</hs:sec>` },
    { name: 'BinData/imageC.png', data: IMG.C, store: true }, { name: 'settings.xml', data: await readEntry(base, 'settings.xml') }, { name: 'Preview/PrvText.txt', data: 'Identical pictures' });
  return new Uint8Array(await (await zipBlob(entries, 'application/hwp+zip')).arrayBuffer());
}
export async function makeHwpx({ lines = true } = {}) {
  const base = await readDirectory(new Blob([fs.readFileSync(path.join(here, '../../rebuild/tests/out.hwpx'))]));
  const hdr = await readEntry(base, 'Contents/header.xml'), sec0 = new TextDecoder().decode(await readEntry(base, 'Contents/section0.xml'));
  const secPr = /<hp:secPr[\s\S]*?<\/hp:secPr>/.exec(sec0)[0], colPr = /<hp:ctrl><hp:colPr[\s\S]*?<\/hp:ctrl>/.exec(sec0)[0];
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>';
  const NS = /<hs:sec ([^>]*)>/.exec(sec0)[1];
  const L = (y, h) => (lines ? ls(y, h) : '');
  // A: floating, paper-relative at (100, 200) pt, 144 x 108 pt.  B: floating, overlapping A, cropped (left 25 %), 90 x 120 pt.  C: inline 72 x 72 pt.
  const A = hwpPicXml({ id: 1001, bin: 'imageA', w: 14400, h: 10800, floating: true, x: 10000, y: 20000, zOrder: 1001 });
  const B = hwpPicXml({ id: 1002, bin: 'imageB', w: 9000, h: 12000, floating: true, x: 18000, y: 26000, zOrder: 1002, crop: { l: 0.25, t: 0, r: 0, b: 0 } });
  const C = hwpPicXml({ id: 1003, bin: 'imageC', w: 7200, h: 7200, floating: false });
  const p = (inner, y, h, extra = '') => `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${inner}${L(y, h)}</hp:p>`;
  const body = [
    `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${secPr}${colPr}</hp:run><hp:run charPrIDRef="0"><hp:t>Title of the test document</hp:t></hp:run>${L(0, 1000)}</hp:p>`,
    p(`<hp:run charPrIDRef="0"><hp:t>First paragraph with the first picture.</hp:t></hp:run><hp:run charPrIDRef="0">${A}</hp:run>`, 1600, 1000),
    p(`<hp:run charPrIDRef="0"><hp:t>Second paragraph with the second picture.</hp:t></hp:run><hp:run charPrIDRef="0">${B}</hp:run>`, 3200, 1000),
    p(`<hp:run charPrIDRef="0">${C}</hp:run>`, 4800, 7200),
    p('<hp:run charPrIDRef="0"><hp:t>Last paragraph.</hp:t></hp:run>', 12600, 1000),
  ].join('');
  const sec = `${XML}<hs:sec ${NS}>${body}</hs:sec>`;
  const hpf = new TextDecoder().decode(await readEntry(base, 'Contents/content.hpf')).replace('<opf:item id="image1" href="BinData/image1.png" media-type="image/png" isEmbeded="1"/>',
    ['A', 'B', 'C'].map(k => `<opf:item id="image${k}" href="BinData/image${k}.png" media-type="image/png" isEmbeded="1"/>`).join(''));
  const entries = [{ name: 'mimetype', data: 'application/hwp+zip', store: true }];
  for (const n of ['version.xml', 'META-INF/container.xml', 'META-INF/manifest.xml']) entries.push({ name: n, data: await readEntry(base, n) });
  entries.push({ name: 'Contents/content.hpf', data: hpf }, { name: 'Contents/header.xml', data: hdr }, { name: 'Contents/section0.xml', data: sec });
  for (const k of ['A', 'B', 'C']) entries.push({ name: `BinData/image${k}.png`, data: IMG[k], store: true });
  entries.push({ name: 'settings.xml', data: await readEntry(base, 'settings.xml') }, { name: 'Preview/PrvText.txt', data: 'Title of the test document' });
  return new Uint8Array(await (await zipBlob(entries, 'application/hwp+zip')).arrayBuffer());
}
export async function readParts(bytes) {
  const dir = await readDirectory(new Blob([bytes])), out = new Map();
  for (const e of dir.entries) out.set(e.name, await readEntry(dir, e.name));
  return out;
}
