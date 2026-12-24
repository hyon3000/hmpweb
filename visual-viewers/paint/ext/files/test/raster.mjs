// PNG / JPEG / WebP / GIF with colour profiles, metadata and 16 bits (files/raster-*.mjs): synthetic files only.
// The Adobe RGB numbers are LittleCMS 2.17's (Pillow ImageCms, same synthetic profile; see colour/test/cms.mjs).
import { headlessApp, apiOf } from '../../colour/test/kit.mjs?v=0';
import rasterFeature from '../raster-formats.mjs?v=0';
import { pngColour, pngPicture, openPng, orient, hasGpsIn, dpiOf } from '../raster-open.mjs?v=0';
import { saveRaster, metadataFor, optionRows, paletteImage, grayImage, distinctColours, allGray } from '../raster-save.mjs?v=0';
import { merge16, keepOriginal, compare, putBack } from '../raster-deep.mjs?v=0';
import { toRgba8 } from '../../colour/depth.mjs?v=0';
import { encodePng, decodePng } from '../png-codec.mjs?v=0';
import { buildProfile, ADOBE_RGB, ADOBE_GAMMA, srgbProfile, graySrgbProfile, parseIcc } from '../../colour/icc.mjs?v=0';
import { buildExif, parseExif, TAG } from '../exif.mjs?v=0';
import { SOURCE_KEY, MODE_KEY } from '../../colour/modes.mjs?v=0';
import { SAVE_FORMATS } from '../../../paint-files.mjs?v=0';

const fileOf = (bytes, name) => new File([bytes], name, { type: 'image/png' });
const adobe = buildProfile({ desc: 'Adobe RGB (1998) compatible', primaries: ADOBE_RGB, gamma: ADOBE_GAMMA });

// A Paint API object whose built-in PNG writer is replaced by one that works without a browser: it writes the layers'
// pixels (one normal layer at 0, 0 in these tests), as the canvas would; the options window answers "Save" with its defaults.
function saver(api, answers = null) {
  const fake = Object.create(api), asked = [];
  Object.defineProperty(fake, 'files', { value: { ...api.files, encode: async (ext, o) => {
    const d = api.doc, l = d.layers[0];
    return { blob: new Blob([await encodePng({ width: l.width, height: l.height, colorType: 6, depth: 8, samples: new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.length) })], { type: 'image/png' }), notes: [] };
  } } });
  Object.defineProperty(fake, 'dialog', { value: (title, { body }) => { asked.push(title); const sel = []; (function walk(e) { if (e?.tagName === 'SELECT') sel.push(e); for (const k of e?.children || []) walk(k); })(body); if (answers) for (const s of sel) if (answers[s.attrs['aria-label']]) { s.value = answers[s.attrs['aria-label']]; s.fire('change'); } return { result: Promise.resolve('ok'), close() {} }; } });
  return { fake, asked };
}
async function open(api, png, name = 'test.png') { return openPng(api, fileOf(png, name)); }
function openInApp(app, r) { app.openDoc(r.doc, 'test.png', r.notes); }

export default async function (t) {
  const app = headlessApp([rasterFeature]), api = apiOf(app, 'files.raster-formats');
  t.ok(!!api, 'the feature starts');
  t.eq(['png', 'jpg', 'jpeg', 'webp', 'psd', 'psb'].map(e => app.ext.format(e, 'open')?.spec.id), ['files.png', 'files.jpg', 'files.jpg', 'files.webp', 'files.psd', 'files.psd'], 'it opens PNG, JPEG, WebP and PSD');
  t.eq(['png', 'jpg', 'webp', 'gif'].map(e => app.ext.format(e, 'save')?.spec.id), ['files.png', 'files.jpg', 'files.webp', 'files.gif'], 'it saves PNG, JPEG, WebP and GIF');
  t.ok(app.ext.format('gif', 'open') === null, 'GIF files are still opened by Paint itself');
  const rows = app.ext.saveFormats(SAVE_FORMATS);
  t.eq(rows.map(r => r[0] + ':' + r[1]), SAVE_FORMATS.map(r => r[0] + ':' + r[1]), 'the Save as list keeps its names and order');
  t.ok(rows.find(r => r[0] === 'psd')?.[3]?.layered === true, 'Photoshop stays a type that keeps layers');
  t.ok(rows[1][3]?.quality === true, 'JPEG keeps its quality slider');

  // PNG colour chunks, in the PNG 3rd edition's order
  t.ok(pngColour({ srgb: 0 }).icc === null, 'sRGB chunk: nothing to convert');
  t.ok(pngColour({ iccp: { profile: srgbProfile() } }).icc === null, 'an sRGB profile: nothing to convert');
  const ca = pngColour({ iccp: { profile: adobe }, srgb: 0 });
  t.ok(ca.icc === adobe && ca.name === 'Adobe RGB (1998) compatible', 'iCCP comes before sRGB and names the profile');
  t.ok(pngColour({ gama: 0.45455 }).icc === null, 'gAMA 1/2.2 alone counts as sRGB');
  const lin = pngColour({ gama: 1 });
  t.ok(lin.icc && parseIcc(lin.icc)?.trc?.[0] && /gamma 1/.test(lin.name), 'gAMA 1.0: a linear profile is made');
  t.ok(pngColour({ cicp: { primaries: 1, transfer: 13 }, iccp: { profile: adobe } }).icc === null, 'cICP (sRGB) comes before iCCP');
  t.eq(pngColour({ cicp: { primaries: 12, transfer: 13 } }).name, 'Display P3', 'cICP Display P3');
  t.ok(/HDR/.test(pngColour({ cicp: { primaries: 9, transfer: 16 } }).note), 'an HDR PNG gets a friendly note');
  t.ok(/does not fit/.test(pngColour({ iccp: { profile: adobe } }, true).note), 'an RGB profile on a gray PNG is not used');
  t.ok(pngColour({ iccp: { profile: graySrgbProfile() } }, true).icc === null, 'a gray sRGB-curve profile on a gray PNG: nothing to convert');

  // a synthetic Adobe RGB PNG opens with LittleCMS's colours (exactly)
  {
    const src = [0, 0, 128, 0, 128, 0, 0, 37, 0, 0, 0, 255, 255, 255, 255];
    const png = await encodePng({ width: 5, height: 1, colorType: 2, depth: 8, samples: Uint8Array.from(src), chunks: { iccp: { name: 'Adobe RGB', profile: adobe } } });
    const r = await open(api, png);
    const got = Array.from(r.doc.layers[0].data).filter((v, i) => (i & 3) !== 3);
    t.eq(got, [0, 0, 132, 0, 129, 0, 0, 32, 0, 0, 0, 255, 255, 255, 255], 'Adobe RGB PNG -> sRGB: the same as LittleCMS 2.17');
    const s = r.doc.ext[SOURCE_KEY];
    t.ok(s.format === 'png' && s.bits === 8 && s.profile === 'Adobe RGB (1998) compatible' && s.icc?.length === adobe.length && s.icc.every((v, i) => v === adobe[i]), 'the document remembers the file and its profile');
    t.ok(r.notes.some(n => /Adobe RGB/.test(n)), 'a note tells the colours were converted');
    // saved again with the original profile: the file's own numbers come back
    openInApp(app, r);
    const { fake } = saver(api, { 'Colour profile': 'original' });
    const out = await saveRaster(fake, {}, 'png', { askNow: true });
    const d = await decodePng(new Uint8Array(await out.blob.arrayBuffer()));
    t.ok(d.chunks.iccp && parseIcc(d.chunks.iccp.profile)?.desc === 'Adobe RGB (1998) compatible', 'Keep the original profile: it is embedded');
    const back = Array.from(d.samples).filter((v, i) => d.channels === 4 ? (i & 3) !== 3 : true);
    t.eq(back, src, 'and the unchanged pixels get the file\'s own colours back, also those sRGB cannot show');
    r.doc.layers[0].data.set([10, 200, 30, 255], 4); // the second pixel painted over
    const d1 = await decodePng(new Uint8Array(await (await saveRaster(saver(api, { 'Colour profile': 'original' }).fake, {}, 'png', { askNow: true })).blob.arrayBuffer()));
    t.eq(Array.from(d1.samples), [0, 0, 128, 113, 199, 56, 0, 37, 0, 0, 0, 255, 255, 255, 255], 'a painted pixel is converted to the profile (sRGB 10, 200, 30 is Adobe RGB 113, 199, 56); the others stay as they were');
    const { fake: f2 } = saver(api, { 'Colour profile': 'srgb' });
    const d2 = await decodePng(new Uint8Array(await (await saveRaster(f2, {}, 'png', { askNow: true })).blob.arrayBuffer()));
    t.ok(d2.chunks.srgb === 0 && !d2.chunks.iccp, 'sRGB (the default): the sRGB chunk is written');
  }

  // 16-bit PNG: opened dithered, saved back exactly where nothing changed
  {
    const W = 64, H = 8, n = W * H, s16 = new Uint16Array(n * 3);
    for (let i = 0; i < n; i++) { s16[i * 3] = (i * 97) % 65536; s16[i * 3 + 1] = (i * 389 + 1000) % 65536; s16[i * 3 + 2] = 65535 - ((i * 1013) % 65536); }
    const png = await encodePng({ width: W, height: H, colorType: 2, depth: 16, samples: s16 });
    const r = await open(api, png);
    const doc = r.doc, l = doc.layers[0];
    t.ok(doc.ext[SOURCE_KEY].bits === 16 && r.notes.some(x => /16 bits/.test(x)), '16-bit PNG: remembered, with a note');
    const want8 = toRgba8(Uint16Array.from({ length: n * 4 }, (_, k) => (k & 3) === 3 ? 65535 : s16[(k >> 2) * 3 + (k & 3)]), W, H, { channels: 4 });
    t.eq(Array.from(l.data.subarray(0, 64)), Array.from(want8.subarray(0, 64)), 'shown as the dithered 8-bit picture');
    let mean = 0; for (let i = 0; i < n * 3; i++) mean += l.data[(i / 3 | 0) * 4 + i % 3] * 257 - s16[i]; mean /= n * 3;
    t.ok(Math.abs(mean) < 70, 'dithering keeps the average colour (mean error ' + mean.toFixed(1) + ' of 65535)');
    openInApp(app, r);
    const { fake, asked } = saver(api);
    const out = await saveRaster(fake, {}, 'png', { askNow: false });
    t.eq(asked, ['PNG options'], 'the options window is shown the first time');
    const d = await decodePng(new Uint8Array(await out.blob.arrayBuffer()));
    t.ok(d.depth === 16 && d.colorType === 2, 'saved as 16-bit RGB by default');
    t.ok(d.samples.every((v, i) => v === s16[i]), 'every 16-bit value comes back exactly');
    l.data[0] = 255 - l.data[0]; // one pixel changed
    const out2 = await saveRaster(fake, {}, 'png', {});
    t.eq(asked.length, 1, 'the next Save does not ask again');
    const e = await decodePng(new Uint8Array(await out2.blob.arrayBuffer()));
    t.ok(e.samples[0] === l.data[0] * 257 && e.samples.every((v, i) => i < 3 || v === s16[i]), 'a changed pixel comes from 8 bits; the others stay exact');
    t.ok(out2.notes.some(x => /parts you changed/.test(x)), 'with a note');
    const out3 = await saveRaster(saver(api, { 'Colour depth': '8' }).fake, {}, 'png', { askNow: true });
    t.ok((await decodePng(new Uint8Array(await out3.blob.arrayBuffer()))).depth === 8, '8 bits when chosen');
  }
  // the kept samples directly: unchanged pixels, a size change, putting samples back
  {
    const doc = {}, rgb16 = Uint16Array.from({ length: 12 }, (_, k) => 1000 * k + 7);
    t.ok(keepOriginal(doc, { w: 2, h: 2, samples: rgb16, space: 'rgb', bits: 16, alpha: false, icc: null }), 'keeps 16-bit samples');
    const shown = toRgba8(rgb16, 2, 2, { channels: 3 });
    const c = await compare(doc, { width: 2, height: 2, data: shown });
    t.ok(c.kept === 4 && c.sized, 'unchanged picture: every pixel unchanged');
    const m = merge16({ width: 2, height: 2, data: shown }, c);
    t.ok([0, 1, 2, 4, 5, 6].every(k => m[k] === rgb16[k - (k >> 2)]) && m[3] === 65535, 'merged: the file\'s 16-bit colours');
    const c2 = await compare(doc, { width: 1, height: 2, data: new Uint8ClampedArray(8).fill(255) });
    t.ok(c2.kept === 0 && c2.sized === false && merge16({ width: 1, height: 2, data: new Uint8ClampedArray(8).fill(255) }, c2).every(v => v === 65535), 'another size: nothing kept, 8-bit colours times 257');
    const out = new Uint8Array(16); out.fill(9);
    t.eq(putBack(out, { space: 'rgb', bits: 8, alpha: true }, c), 4, 'samples put back where unchanged');
    t.eq(Array.from(out.subarray(0, 4)), [0, 4, 8, 255], '16 to 8 bits by rounding, alpha full');
  }

  // gray and palette PNGs open in Grayscale / Indexed colour and are saved that way
  {
    const g = Uint8Array.from({ length: 6 * 4 * 2 }, (_, k) => k & 1 ? (k % 7 ? 255 : 128) : (k * 11) % 256);
    const r = await open(api, await encodePng({ width: 6, height: 4, colorType: 4, depth: 8, samples: g }));
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'gray' && r.doc.ext[SOURCE_KEY].space === 'gray', 'gray PNG: Grayscale mode');
    openInApp(app, r);
    const d = await decodePng(new Uint8Array(await (await saveRaster(saver(api).fake, {}, 'png', { askNow: true })).blob.arrayBuffer()));
    t.ok(d.colorType === 4 && d.depth === 8 && d.samples.every((v, i) => v === g[i]), 'saved as gray + alpha, exactly');
    const p = await open(api, await encodePng({ width: 4, height: 2, colorType: 3, depth: 2, palette: Uint8Array.of(255, 0, 0, 0, 0, 255, 10, 20, 30), trns: Uint8Array.of(255, 128), samples: Uint8Array.of(0, 1, 2, 0, 2, 2, 1, 0) }));
    t.eq(p.doc.ext[MODE_KEY]?.palette, [[255, 0, 0], [0, 0, 255], [10, 20, 30]], 'palette PNG: Indexed colour with its palette');
    t.eq(Array.from(p.doc.layers[0].data.subarray(4, 8)), [0, 0, 255, 128], 'tRNS alpha of a palette entry');
    openInApp(app, p);
    const q = await decodePng(new Uint8Array(await (await saveRaster(saver(api).fake, {}, 'png', { askNow: true })).blob.arrayBuffer()));
    t.ok(q.colorType === 3 && q.depth === 2 && q.palette.length === 9 && q.trns?.length >= 2, 'saved as a 2-bit palette PNG with transparency');
    const idx = Array.from(q.samples), pal = Array.from({ length: 3 }, (_, k) => Array.from(q.palette.subarray(k * 3, k * 3 + 3)).join());
    t.eq(idx.map(k => pal[k]), ['255,0,0', '0,0,255', '10,20,30', '255,0,0', '10,20,30', '10,20,30', '0,0,255', '255,0,0'], 'with the same colours');
    // a gray picture painted in colour: the window says so, and RGB is the default
    const rowsGray = optionRows('png', { src: null, mode: 'gray', gray: false });
    t.ok(rowsGray.rows[0].default === 'rgb' && /colours now/.test(rowsGray.hints[0]), 'gray mode with colours: RGB by default, with a hint');
  }

  // metadata: location left out unless asked, orientation 1, no preview picture
  {
    const exif = buildExif({ ifd0: [{ tag: TAG.Make, type: 2, value: 'TestCam' }, { tag: TAG.Orientation, type: 3, value: [6] }], gps: [{ tag: 1, type: 2, value: 'N' }, { tag: 2, type: 5, value: [37, 1, 30, 1, 0, 1] }, { tag: 3, type: 2, value: 'E' }, { tag: 4, type: 5, value: [127, 1, 0, 1, 0, 1] }] });
    t.ok(parseExif(exif).hasGps && hasGpsIn(exif, null), 'test EXIF has a location');
    const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description tiff:Orientation="6" exif:GPSLatitude="37,30N" exif:GPSLongitude="127,0E" dc:creator="Me"/></rdf:RDF></x:xmpmeta>';
    const r = await open(api, await encodePng({ width: 2, height: 2, colorType: 2, depth: 8, samples: new Uint8Array(12), chunks: { exif, xmp, text: [{ key: 'Title', value: 'Test' }] } }));
    const s = r.doc.ext[SOURCE_KEY];
    t.ok(s.gps && s.exif && s.xmp && s.text?.[0]?.key === 'Title', 'EXIF, XMP and text are kept with the document');
    t.ok(r.notes.some(x => /where it was taken/.test(x)), 'a note says the photo records its location');
    const m = metadataFor(s, 'nogps'), pe = parseExif(m.exif);
    t.ok(!pe.hasGps && pe.make === 'TestCam' && pe.orientation === 1, 'Keep without the location: GPS gone, camera kept, orientation 1');
    t.ok(!/GPS/i.test(m.xmp) && /tiff:Orientation="1"/.test(m.xmp) && /dc:creator/.test(m.xmp), 'XMP: location gone, orientation 1, the rest kept');
    t.ok(parseExif(metadataFor(s, 'all').exif).hasGps, 'Keep with the location keeps it');
    t.eq(metadataFor(s, 'none'), { exif: null, xmp: null, text: null }, 'Leave out: nothing');
    openInApp(app, r);
    const d = await decodePng(new Uint8Array(await (await saveRaster(saver(api).fake, {}, 'png', { askNow: true })).blob.arrayBuffer()));
    t.ok(d.chunks.exif && !parseExif(d.chunks.exif).hasGps && parseExif(d.chunks.exif).make === 'TestCam', 'saved PNG: EXIF without the location');
    t.ok(d.chunks.text.some(x => x.key === 'Title') && d.chunks.xmp && !/GPS/i.test(d.chunks.xmp), 'saved PNG: text and XMP without the location');
    const rowsMeta = optionRows('jpg', { src: s, mode: 'rgb' }).rows;
    t.eq(rowsMeta.map(x => x.key + ':' + x.default), ['meta:nogps'], 'JPEG options: camera details, without the location by default');
    t.eq(optionRows('png', { src: { exif: null, bits: 8 }, mode: 'rgb' }).rows, [], 'nothing to choose: no window');
  }

  // palette and gray helpers
  {
    const many = { width: 300, height: 1, data: Uint8ClampedArray.from({ length: 1200 }, (_, k) => (k & 3) === 3 ? 255 : (k & 3) === 0 ? (k >> 2) % 256 : (k & 3) === 1 ? ((k >> 2) >> 8) * 100 : 0) };
    t.ok(distinctColours(many.data, 256) === null, 'more than 256 colours found');
    const P = [[0, 0, 0], [128, 128, 128], [255, 255, 255]], pm = paletteImage(many, P);
    const near3 = i => { const d = many.data, r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]; let best = 0, e = Infinity; P.forEach((c, k) => { const x = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (x < e) { e = x; best = k; } }); return best; };
    t.ok(pm.mapped && Array.from(pm.samples).every((v, i) => v === near3(i)), 'too many colours: each goes to the nearest palette colour');
    t.ok(paletteImage(many) === null, 'too many colours and no palette: no palette PNG');
    const g16 = grayImage({ width: 2, height: 1, data: Uint8ClampedArray.of(10, 10, 10, 255, 200, 100, 50, 255) }, Uint16Array.of(2570, 2570, 2570, 65535, 300, 400, 500, 65535));
    t.ok(g16.depth === 16 && g16.colorType === 0 && g16.samples[0] === 2570, '16-bit gray keeps its values');
    t.ok(allGray(Uint8ClampedArray.of(5, 5, 5, 0, 9, 9, 9, 255)) && !allGray(Uint8ClampedArray.of(5, 5, 6, 255)), 'gray test');
  }

  // EXIF orientation and resolution
  {
    const img = { width: 2, height: 1, data: Uint8ClampedArray.of(1, 1, 1, 255, 2, 2, 2, 255) };
    const r6 = orient(img, 6), r8 = orient(img, 8), r3 = orient(img, 3);
    t.ok(r6.width === 1 && r6.height === 2 && r6.data[0] === 1 && r6.data[4] === 2, 'orientation 6: turned a quarter clockwise');
    t.ok(r8.data[0] === 2 && r8.data[4] === 1, 'orientation 8: a quarter anticlockwise');
    t.ok(r3.data[0] === 2, 'orientation 3: half a turn');
    t.ok(dpiOf({ x: 300, unit: 'inch' }) === 300 && Math.round(dpiOf({ x: 118.11, unit: 'cm' })) === 300 && dpiOf({ x: 1, unit: 'none' }) === 0, 'resolution in dots per inch');
  }
}
