// Windows icons and TGA pictures (files/ico-tga-codec.mjs, files/ico-tga.mjs): the ICO directory and its PNG and BMP
// entries (read here by a small reader of the test's own), TGA headers, RLE round trips, every kind of TGA file the
// reader takes (built here byte by byte), big files read in windows and as a smaller copy, the formats in a headless Paint.
import { icoFile, tgaFile, readTga, readTgaInfo } from '../ico-tga-codec.mjs?v=0';
import icoTga, { squared, iconImage } from '../ico-tga.mjs?v=0';
import { resizeArea } from '../../../layers/util.mjs?v=0';
import { resize } from '../../../paint-geom.mjs?v=0';
import { headlessApp, apiOf, image } from '../../colour/test/kit.mjs?v=0';

const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
// the test's own ICO reader: [{ size, png, rgba?, mask? }]
function readIco(b) {
  if (u16(b, 0) !== 0 || u16(b, 2) !== 1) return null;
  const out = [];
  for (let i = 0; i < u16(b, 4); i++) {
    const p = 6 + 16 * i, size = b[p] || 256, len = u32(b, p + 8), off = u32(b, p + 12), img = b.subarray(off, off + len);
    const e = { size, planes: u16(b, p + 4), bpp: u16(b, p + 6), png: img[0] === 0x89 && img[1] === 0x50 };
    if (e.png) { e.pngSize = [u32be(img, 16), u32be(img, 20)]; e.pngKind = [img[24], img[25]]; }
    else {
      const w = u32(img, 4), h = u32(img, 8) / 2, xor = w * h * 4, mrow = ((w + 31) >> 5) * 4;
      e.header = [u32(img, 0), w, u32(img, 8), u16(img, 12), u16(img, 14), u32(img, 16)];
      e.rgba = new Uint8Array(w * h * 4); e.mask = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const s = 40 + ((h - 1 - y) * w + x) * 4, d = (y * w + x) * 4;
        e.rgba[d] = img[s + 2]; e.rgba[d + 1] = img[s + 1]; e.rgba[d + 2] = img[s]; e.rgba[d + 3] = img[s + 3];
        e.mask[y * w + x] = (img[40 + xor + (h - 1 - y) * mrow + (x >> 3)] >> (7 - (x & 7))) & 1;
      }
    }
    out.push(e);
  }
  return out;
}
const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

// the test's own TGA builder: header fields, colour map bytes, pixel bytes (already packed / RLE), optional footer
function tga({ type, depth, w, h, desc = 0, map = null, mapDepth = 0, mapFirst = 0, id = '', pixels, attributes = null }) {
  const mapBytes = map ? map.length : 0, mapLen = map ? map.length / Math.ceil(mapDepth / 8) : 0;
  const head = [id.length, map ? 1 : 0, type, mapFirst & 255, mapFirst >> 8, mapLen & 255, mapLen >> 8, mapDepth, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, depth, desc];
  const body = [...head, ...[...id].map(c => c.charCodeAt(0)), ...(map || []), ...pixels];
  if (attributes !== null) {
    const extAt = body.length, ext = new Array(495).fill(0); ext[0] = 495 & 255; ext[1] = 495 >> 8; ext[494] = attributes;
    body.push(...ext, extAt & 255, (extAt >> 8) & 255, (extAt >> 16) & 255, extAt >>> 24, 0, 0, 0, 0, ...[...'TRUEVISION-XFILE.'].map(c => c.charCodeAt(0)), 0);
  }
  return new Uint8Array(body);
}
const rgbaOf = r => Array.from(r.data);

export default async function (t) {
  /* ---------- ICO ---------- */
  const red = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < 256; i++) red.set(i % 16 < 4 ? [0, 0, 0, 0] : [200, 10, 20, i % 16 < 8 ? 128 : 255], i * 4);
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 1, 0, 8, 6, 0, 0, 0]);
  const ico = readIco(icoFile([{ size: 16, rgba: red }, { size: 256, png: fakePng }]));
  t.eq(ico.map(e => [e.size, e.planes, e.bpp, e.png]), [[16, 1, 32, false], [256, 1, 32, true]], 'ICO directory: sizes (256 written as 0), 1 plane, 32 bits, PNG and BMP entries');
  t.eq(ico[0].header, [40, 16, 32, 1, 32, 0], 'BMP entry: BITMAPINFOHEADER of a 32-bit icon (height counts colour rows and mask)');
  t.ok(ico[0].rgba.every((v, i) => (red[i - (i % 4) + 3] === 0 ? v === 0 : v === red[i])), 'BMP entry: colours and alpha kept, rows from the bottom');
  t.ok(ico[0].mask.every((m, i) => m === (i % 16 < 4 ? 1 : 0)), 'BMP entry: the AND mask marks exactly the fully transparent pixels');
  t.eq(ico[1].pngSize, [256, 256], 'PNG entry kept as it is');
  // squaring and sizes
  const wide = squared(image(4, 2, () => [1, 2, 3, 255]));
  t.eq([wide.width, wide.height, Array.from(wide.data.subarray(0, 4)), Array.from(wide.data.subarray(16, 20))], [4, 4, [0, 0, 0, 0], [1, 2, 3, 255]], 'a wide picture is centred on a transparent square');
  const tools = { resizeArea, resize };
  const up = await iconImage(image(2, 2, (x, y) => [x * 255, y * 255, 0, 255]), 4, tools);
  t.eq(Array.from(up.subarray(0, 8)).concat(Array.from(up.subarray(8, 16))), [0, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255], 'whole-number enlargement keeps pixels sharp');
  const checker = await iconImage(image(64, 64, (x, y) => ((x + y) & 1 ? [255, 255, 255, 255] : [0, 0, 0, 255])), 16, tools);
  let mid = true; for (let i = 0; i < checker.length; i += 4) if (Math.abs(checker[i] - 128) > 3) mid = false;
  t.ok(mid, 'making smaller averages (a fine checkerboard becomes even grey, no moiré)');
  const huge = await iconImage(image(300, 300, (x, y) => [x < 150 ? 255 : 0, 0, y < 150 ? 255 : 0, 255]), 24, tools);
  t.eq(Array.from(huge.subarray(0, 4)), [255, 0, 255, 255], 'a big picture to 24 px: corners keep their colour');

  /* ---------- TGA writing ---------- */
  const pic = image(37, 5, (x, y) => [x * 7 & 255, y * 50, x > 20 ? 99 : x & 255, y === 0 ? 0 : x > 20 ? 255 : 100 + x]);
  for (const rle of [false, true]) {
    const b = await tgaFile(pic, { rle }), back = await readTga(b);
    t.eq([b[2], b[16], b[17], u16(b, 12), u16(b, 14)], [rle ? 10 : 2, 32, 0x28, 37, 5], `TGA ${rle ? 'RLE' : 'raw'}: type, 32 bits, 8 alpha bits and top-left origin`);
    t.eq(String.fromCharCode(...b.subarray(b.length - 18, b.length - 1)), 'TRUEVISION-XFILE.', `TGA ${rle ? 'RLE' : 'raw'}: TGA 2.0 footer`);
    const ext = u32(b, b.length - 26);
    t.eq([u16(b, ext), b[ext + 494], String.fromCharCode(...b.subarray(ext + 426, ext + 435))], [495, 3, 'HMP Paint'], `TGA ${rle ? 'RLE' : 'raw'}: extension area says the alpha is real`);
    t.ok(back.width === 37 && back.data.every((v, i) => v === pic.data[i]), `TGA ${rle ? 'RLE' : 'raw'}: read back exactly, the colour under transparent pixels included`);
  }
  const opaque = image(300, 3, (x, y) => (x < 200 ? [5, 6, 7, 255] : [x & 255, y, 9, 255])), ob = await tgaFile(opaque, { rle: true });
  t.eq([ob[16], ob[17]], [24, 0x20], 'an opaque picture is saved with 24 bits');
  const obRaw = await tgaFile(opaque, { rle: false });
  t.ok(ob.length < obRaw.length * 0.6, `RLE packs long runs (${ob.length} bytes instead of ${obRaw.length})`);
  t.ok((await readTga(ob)).data.every((v, i) => v === opaque.data[i]), 'opaque RLE: read back exactly (runs over 128 pixels split)');
  await t.throws(() => tgaFile({ width: 70000, height: 1, data: new Uint8ClampedArray(280000) }), 'too wide for TGA: friendly', e => e.friendly && /65,535/.test(e.message));

  /* ---------- TGA reading: every kind ---------- */
  const P = (...v) => v;
  // 24-bit colour map, 8-bit indexes, bottom-up, with an ID field
  const m1 = await readTga(tga({ type: 1, depth: 8, w: 2, h: 2, map: [255, 0, 0, 0, 255, 0, 0, 0, 255], mapDepth: 24, id: 'hi', pixels: [0, 1, 2, 0] }));
  t.eq(rgbaOf(m1), P(255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 255, 0, 255), 'type 1: 24-bit map, ID field skipped, bottom row first');
  // 16-bit map with alpha bit, first index 10, 16-bit indexes, top-down
  const m2 = await readTga(tga({ type: 1, depth: 16, w: 2, h: 1, desc: 0x21, map: [0x00, 0xfc, 0x1f, 0x00], mapDepth: 16, mapFirst: 10, pixels: [10, 0, 11, 0] }));
  t.eq(rgbaOf(m2), P(255, 0, 0, 255, 0, 0, 255, 0), 'type 1: 16-bit map with its alpha bit, 16-bit indexes from a first entry');
  // gray 8 and gray + alpha 16
  t.eq(rgbaOf(await readTga(tga({ type: 3, depth: 8, w: 2, h: 1, desc: 0x20, pixels: [7, 200] }))), P(7, 7, 7, 255, 200, 200, 200, 255), 'type 3: 8-bit gray');
  t.eq(rgbaOf(await readTga(tga({ type: 3, depth: 16, w: 2, h: 1, desc: 0x28, pixels: [7, 128, 200, 255] }))), P(7, 7, 7, 128, 200, 200, 200, 255), 'type 3: gray with alpha');
  // 15 / 16 bits
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 15, w: 1, h: 1, pixels: [0xe0, 0x83] }))), P(0, 255, 0, 255), 'type 2: 15 bits (5 bits per colour, 31 is full)');
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 16, w: 2, h: 1, desc: 0x21, pixels: [0x1f, 0x80, 0x1f, 0x00] }))), P(0, 0, 255, 255, 0, 0, 255, 0), 'type 2: 16 bits with the alpha bit');
  // right to left, top down; 24 bits
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 24, w: 2, h: 1, desc: 0x30, pixels: [1, 2, 3, 4, 5, 6] }))), P(6, 5, 4, 255, 3, 2, 1, 255), 'type 2: right-to-left rows');
  // RLE: one packet runs on into the next row (older writers); colour-mapped and gray RLE
  const rl = await readTga(tga({ type: 10, depth: 24, w: 3, h: 2, desc: 0x20, pixels: [0x83, 9, 8, 7, 0x01, 1, 2, 3, 4, 5, 6] }));
  t.eq(rgbaOf(rl), P(7, 8, 9, 255, 7, 8, 9, 255, 7, 8, 9, 255, 7, 8, 9, 255, 3, 2, 1, 255, 6, 5, 4, 255), 'type 10: a run packet crossing into the next row');
  t.eq(rgbaOf(await readTga(tga({ type: 9, depth: 8, w: 3, h: 1, desc: 0x20, map: [0, 0, 0, 255, 255, 255], mapDepth: 24, pixels: [0x82, 1] }))), P(255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255), 'type 9: colour-mapped RLE');
  t.eq(rgbaOf(await readTga(tga({ type: 11, depth: 8, w: 4, h: 1, desc: 0x20, pixels: [0x01, 10, 20, 0x81, 30] }))), P(10, 10, 10, 255, 20, 20, 20, 255, 30, 30, 30, 255, 30, 30, 30, 255), 'type 11: gray RLE, raw then run');
  // alpha: premultiplied (TGA 2.0 attributes 4), "no alpha" (0), all zero without a footer, all zero with a footer that says alpha
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 32, w: 1, h: 1, desc: 0x28, pixels: [50, 25, 100, 128], attributes: 4 }))), P(199, 50, 100, 128), 'premultiplied alpha (attributes 4) made straight');
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 32, w: 1, h: 1, desc: 0x28, pixels: [1, 2, 3, 0], attributes: 0 }))), P(3, 2, 1, 255), 'attributes 0: the fourth byte is not alpha');
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 32, w: 2, h: 1, desc: 0x20, pixels: [1, 2, 3, 0, 4, 5, 6, 0] }))), P(3, 2, 1, 255, 6, 5, 4, 255), 'alpha all zero and nothing says it is real: shown opaque');
  t.eq(rgbaOf(await readTga(tga({ type: 2, depth: 32, w: 1, h: 1, desc: 0x28, pixels: [1, 2, 3, 0], attributes: 3 }))), P(3, 2, 1, 0), 'alpha all zero and the footer says it is real: stays transparent');
  // damaged and unknown files
  const cut = await readTga(tga({ type: 2, depth: 24, w: 2, h: 3, desc: 0x20, pixels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }));
  t.ok(cut.notes.length === 1 && cut.data[3] === 255 && cut.data[2 * 2 * 4 + 3] === 0, 'a file cut short: the rows that are there, the rest transparent, a note');
  await t.throws(() => readTga(tga({ type: 32, depth: 8, w: 1, h: 1, pixels: [0] })), 'old Huffman-compressed TGA: a friendly message', e => e.friendly && /old kind of compression/.test(e.message));
  await t.throws(() => readTga(new TextEncoder().encode('this is not a picture at all')), 'not a TGA file: friendly', e => e.friendly);
  // big files: read in windows of a few bytes, and as a smaller copy (area average, weighted by alpha)
  const bigPic = image(64, 48, (x, y) => [x * 4, y * 5, (x ^ y) & 255, (x + y) % 7 ? 255 : 0]), bigFile = await tgaFile(bigPic, { rle: true });
  const viaBlob = await readTga(new Blob([bigFile]), { windowBytes: 13 });
  t.ok(viaBlob.data.every((v, i) => v === bigPic.data[i]), 'a Blob read in 13-byte windows gives the same pixels');
  const small = await readTga(bigFile, { scale: 0.25 });
  let worst = 0;
  for (let Y = 0; Y < 12; Y++) for (let X = 0; X < 16; X++) {
    let r = 0, a = 0, n = 0;
    for (let y = Y * 4; y < Y * 4 + 4; y++) for (let x = X * 4; x < X * 4 + 4; x++) { const i = (y * 64 + x) * 4; r += bigPic.data[i] * bigPic.data[i + 3]; a += bigPic.data[i + 3]; n++; }
    const o = (Y * 16 + X) * 4;
    worst = Math.max(worst, Math.abs(small.data[o] - Math.round(r / a)), Math.abs(small.data[o + 3] - Math.round(a / n)));
  }
  t.ok(small.width === 16 && small.height === 12 && worst <= 1, `smaller copy: the area average of each box (worst ${worst})`);
  const info = await readTgaInfo(new Blob([bigFile]));
  t.eq([info.width, info.height, info.type, info.depth, info.alpha, info.attributes], [64, 48, 10, 32, 'straight', 3], 'readTgaInfo: header and footer only');

  /* ---------- the formats in a headless Paint ---------- */
  const app = headlessApp([icoTga], { w: 30, h: 20 }), api = apiOf(app, 'files.ico-tga'), asked = [];
  let answer = 'ok';
  api.dialog = (title, o) => { asked.push(title); return { dlg: null, close() {}, result: Promise.resolve(o.onButton?.(answer) === false ? 'blocked' : answer) }; };
  app.doc.layers[0].data.fill(0); for (let i = 0; i < 30 * 20; i++) app.doc.layers[0].data.set([20, 120, 220, 255], i * 4);
  const fmt = (ext, what) => app.ext.format(ext, what);
  const icoSaved = await fmt('ico', 'save').save({}), icoBack = readIco(new Uint8Array(await icoSaved.blob.arrayBuffer()));
  t.eq([asked.pop(), icoBack.map(e => [e.size, e.png])], ['Icon sizes', [[16, false], [32, false], [48, false], [256, true]]], 'ICO save: the sizes window, 16, 32, 48 (BMP) and 256 (PNG) at first');
  const e32 = icoBack[1].rgba;
  t.ok(e32[(16 * 32 + 16) * 4] === 20 && e32[(16 * 32 + 16) * 4 + 3] === 255 && e32[3] === 0 && icoBack[1].mask[0] === 1, 'ICO 32 px: the picture in the middle, transparent bands above and below');
  t.ok(icoSaved.notes.some(n => /square/.test(n)), 'ICO save: a note about the transparent square');
  t.eq(icoBack[3].pngKind, [8, 6], 'ICO 256: an 8-bit RGBA PNG');
  api.settings.set('icoSizes', [24]);
  t.eq(readIco(new Uint8Array(await (await fmt('ico', 'save').save({})).blob.arrayBuffer())).map(e => e.size), [24], 'ICO save: the sizes chosen before');
  answer = 'cancel';
  t.eq(await fmt('ico', 'save').save({}), null, 'ICO save: Cancel gives nothing');
  answer = 'ok';
  const tgaSaved = await fmt('tga', 'save').save({});
  t.eq([asked.pop(), tgaSaved.blob.type], ['TGA options', 'image/x-tga'], 'TGA save: the options window');
  const tgaOpened = await fmt('tga', 'open').open(new File([await tgaSaved.blob.arrayBuffer()], 'x.tga'));
  t.ok(tgaOpened.doc.width === 30 && tgaOpened.doc.layers[0].data.every((v, i) => v === app.doc.layers[0].data[i]), 'TGA: saved and opened back exactly');
  // a TGA bigger than this device takes: the smaller-copy question, then a smaller picture
  api.files.maxPixels = async () => 100; api.files.offerSmaller = async (W, H) => ({ w: 15, h: 10, k: 0.5 });
  const smaller = await fmt('tga', 'open').open(new File([await tgaSaved.blob.arrayBuffer()], 'x.tga'));
  t.eq([smaller.doc.width, smaller.doc.height, Array.from(smaller.doc.layers[0].data.subarray(0, 4))], [15, 10, [20, 120, 220, 255]], 'a very big TGA opens as a smaller copy');
  api.files.offerSmaller = async () => null;
  t.eq(await fmt('tga', 'open').open(new File([await tgaSaved.blob.arrayBuffer()], 'x.tga')), null, 'declining the smaller copy opens nothing');
}
