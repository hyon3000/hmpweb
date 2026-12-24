// TIFF through Paint's raster formats (files/raster-*.mjs with tiff-codec.mjs): 16-bit, CMYK, Lab, gray with associated
// alpha, 32-bit float, metadata. Synthetic files only. The FOGRA39 numbers are LittleCMS 2.17's (colour/test/cms.mjs).
import { headlessApp, apiOf } from '../../colour/test/kit.mjs?v=0';
import rasterFeature from '../raster-formats.mjs?v=0';
import { openTiff, labV2toV4 } from '../raster-open.mjs?v=0';
import { saveRaster } from '../raster-save.mjs?v=0';
import { writeTiff, readTiff } from '../tiff-codec.mjs?v=0';
import { encodePng } from '../png-codec.mjs?v=0';
import { tiffHeader, readIfd, encodeIfd, ifdSize, buildExif, parseExif, TAG } from '../exif.mjs?v=0';
import { parseIcc } from '../../colour/icc.mjs?v=0';
import { labToSrgb, toSrgb8 } from '../../colour/cms.mjs?v=0';
import { SOURCE_KEY, MODE_KEY } from '../../colour/modes.mjs?v=0';

const fileOf = (bytes, name = 'test.tif') => new File([bytes], name, { type: 'image/tiff' });
// a Paint API object whose built-in PNG writer works without a browser (the first layer's pixels, as the canvas draws them)
function saver(api, answers = null) {
  const fake = Object.create(api);
  Object.defineProperty(fake, 'files', { value: { ...api.files, encode: async () => { const l = api.doc.layers[0]; return { blob: new Blob([await encodePng({ width: l.width, height: l.height, colorType: 6, depth: 8, samples: new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.length) })]), notes: [] }; } } });
  Object.defineProperty(fake, 'dialog', { value: (title, { body }) => { const sel = []; (function walk(e) { if (e?.tagName === 'SELECT') sel.push(e); for (const k of e?.children || []) walk(k); })(body); if (answers) for (const s of sel) if (answers[s.attrs['aria-label']]) { s.value = answers[s.attrs['aria-label']]; s.fire('change'); } return { result: Promise.resolve('ok'), close() {} }; } });
  return fake;
}
// a TIFF written by writeTiff with its PhotometricInterpretation changed (tiff-codec writes gray, RGB and CMYK only)
function withPhotometric(bytes, value) {
  const h = tiffHeader(bytes), d = readIfd(h, bytes, h.first), e = d.entries.find(x => x.tag === 262);
  new DataView(bytes.buffer, bytes.byteOffset).setUint16(e.at + 8, value, true);
  return bytes;
}
// an uncompressed TIFF made by hand: `data` the strip's bytes as stored, bits per sample, samples per pixel, photometric,
// sample format (1 whole numbers, 3 floating point)
function handTiff(w, h, { data, bits, spp, photometric, format = 1 }) {
  const entries = [[256, 4, [w]], [257, 4, [h]], [258, 3, Array(spp).fill(bits)], [259, 3, [1]], [262, 3, [photometric]], [273, 4, [0]], [277, 3, [spp]], [278, 4, [h]], [279, 4, [data.length]], [284, 3, [1]], [339, 3, Array(spp).fill(format)]].map(([tag, type, value]) => ({ tag, type, value }));
  const at = 8, size = ifdSize(entries); entries.find(e => e.tag === 273).value = [at + size];
  const ifd = encodeIfd(entries, at, { le: true }), out = new Uint8Array(at + size + data.length);
  out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]); out.set(ifd, at); out.set(data, at + size);
  return out;
}
// a 32-bit float RGB TIFF
function floatTiff(w, h, values) {
  return handTiff(w, h, { data: new Uint8Array(new Float32Array(values).buffer), bits: 32, spp: 3, photometric: 2, format: 3 });
}

export default async function (t) {
  const app = headlessApp([rasterFeature]), api = apiOf(app, 'files.raster-formats');
  t.eq(['tif', 'tiff'].map(e => app.ext.format(e, 'open')?.spec.id), ['files.tif', 'files.tif'], 'TIFF files open through the feature');
  t.eq(app.ext.format('tif', 'save')?.spec.id, 'files.tif', 'and are saved by it');
  const open = async (bytes, name) => { const r = await openTiff(api, fileOf(bytes, name)); app.openDoc(r.doc, name || 'test.tif', r.notes); return r; };

  // 16-bit RGB: back exactly
  {
    const W = 40, H = 6, s = Uint16Array.from({ length: W * H * 3 }, (_, i) => (i * 7919) % 65536);
    const r = await open(await writeTiff({ width: W, height: H, photometric: 'rgb', bits: 16, samples: s }));
    t.ok(r.doc.ext[SOURCE_KEY].bits === 16 && r.doc.ext[SOURCE_KEY].format === 'tiff', '16-bit TIFF: remembered');
    const out = await saveRaster(saver(api), {}, 'tif', { askNow: true });
    const back = await readTiff(new Uint8Array(await out.blob.arrayBuffer()));
    t.ok(back.bits === 16 && back.photometric === 'rgb' && back.samples.every((v, i) => v === s[i]), 'saved as 16-bit TIFF: every value exactly');
    t.ok(parseIcc(back.icc)?.desc === 'sRGB IEC61966-2.1', 'with the sRGB profile');
  }
  // CMYK without a profile: Coated FOGRA39, CMYK mode, and the inks come back where nothing changed
  {
    const ink = Uint8Array.of(255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 30, 60, 90, 20);
    const r = await open(await writeTiff({ width: 4, height: 1, photometric: 'cmyk', bits: 8, samples: ink }), 'print.tif');
    const px = k => Array.from(r.doc.layers[0].data.subarray(k * 4, k * 4 + 3));
    t.near(px(0), [0, 159, 227], 1, 'cyan ink through Coated FOGRA39 (as LittleCMS 2.17)');
    t.eq(px(1), [255, 255, 255], 'no ink is white');
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'cmyk' && r.doc.ext[MODE_KEY].cmyk.name === 'Coated FOGRA39', 'opens in CMYK colour mode');
    t.ok(r.notes.some(x => /coated paper/.test(x)), 'with a note that no profile came with it');
    const out = await saveRaster(saver(api), {}, 'tif', { askNow: true });
    const back = await readTiff(new Uint8Array(await out.blob.arrayBuffer()));
    t.ok(back.photometric === 'cmyk' && back.samples.every((v, i) => v === ink[i]), 'saved as CMYK again: the same inks (black stays pure black ink)');
    t.ok(/FOGRA39/.test(parseIcc(back.icc)?.desc || ''), 'with the FOGRA39 profile in it');
    r.doc.layers[0].data.set([255, 0, 0, 255], 4); // white painted red
    const b2 = await readTiff(new Uint8Array(await (await saveRaster(saver(api), {}, 'tif', {})).blob.arrayBuffer()));
    t.ok(b2.samples[4] < 40 && b2.samples[5] > 180 && b2.samples[6] > 180 && Array.from(b2.samples.subarray(8, 16)).every((v, i) => v === ink[8 + i]), 'a painted pixel gets new inks; the others stay');
    const b3 = await readTiff(new Uint8Array(await (await saveRaster(saver(api, { Colours: 'rgb' }), {}, 'tif', { askNow: true })).blob.arrayBuffer()));
    t.ok(b3.photometric === 'rgb', 'RGB when chosen');
  }
  // CIELab (signed a*, b*): the TIFF stores them as signed numbers; the colours must be those of the CIE formulas
  // (colour/cms.mjs labToSrgb, exact maths) for 8 bits, 16 bits, and the ICCLab way of storing them (TIFF Technote 4)
  {
    const L8 = 153, want = labToSrgb(L8 / 2.55, 20, -30);
    const lab = Uint8Array.of(255, 0, 0, L8, 20, -30 & 255, 0, 0, 0);
    const r = await open(withPhotometric(await writeTiff({ width: 3, height: 1, photometric: 'rgb', bits: 8, samples: lab }), 8), 'lab.tif');
    const px = k => Array.from(r.doc.layers[0].data.subarray(k * 4, k * 4 + 3));
    t.near(px(0), [255, 255, 255], 1, 'Lab L 100: white');
    t.near(px(1), want, 1, 'Lab 60, 20, -30 (8-bit CIELab) as the CIE formulas give it');
    t.near(px(2), [0, 0, 0], 1, 'Lab L 0: black');
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'lab', 'opens in Lab colour mode');
    const L16 = 39321, want16 = labToSrgb(L16 / 655.35, 20, -30);
    const r16 = await open(withPhotometric(await writeTiff({ width: 1, height: 1, photometric: 'rgb', bits: 16, samples: Uint16Array.of(L16, 20 * 256, 65536 - 30 * 256) }), 8), 'lab16.tif');
    t.near(Array.from(r16.doc.layers[0].data.subarray(0, 3)), want16, 1, '16-bit CIELab (a*, b* times 256, signed) the same');
    const ri = await open(withPhotometric(await writeTiff({ width: 1, height: 1, photometric: 'rgb', bits: 16, samples: Uint16Array.of(Math.round(L16 / 65535 * 65280), (20 + 128) * 256, (-30 + 128) * 256) }), 9), 'icclab16.tif');
    t.near(Array.from(ri.doc.layers[0].data.subarray(0, 3)), want16, 1, '16-bit ICCLab (L 0xFF00 for 100, a / b 0x8000 for 0) the same');
    // finer than 8 bits can show: a = b = 0 stored the v2 way must be neutral gray at 16 bits
    const v = Uint16Array.of(39321, 32768, 32768, 65280, 32768, 32768);
    labV2toV4(v, 2, 3, [1, 2]);
    t.eq(Array.from(v), [39321, 32896, 32896, 65280, 32896, 32896], 'Lab v2 to v4: 0x8000 becomes 0x8080');
    const g = await toSrgb8({ samples: v.subarray(0, 3), width: 1, height: 1, space: 'lab', bits: 16, keep16: true }), [R, G, B] = g.rgba16;
    t.ok(Math.abs(R - G) <= 32 && Math.abs(G - B) <= 32, `Lab 60, 0, 0 is neutral gray at 16 bits (${R}, ${G}, ${B}; Little CMS works to about 1 / 4000)`);
    const off = await toSrgb8({ samples: Uint16Array.of(39321, 32768, 32768), width: 1, height: 1, space: 'lab', bits: 16, keep16: true }), [r0, g0, b0] = off.rgba16;
    t.ok(Math.max(Math.abs(r0 - g0), Math.abs(g0 - b0), Math.abs(r0 - b0)) > 150, `without that, it would be tinted (${r0}, ${g0}, ${b0}), so the check above means something`);
  }
  // gray with associated (premultiplied) alpha
  {
    const g = await writeTiff({ width: 2, height: 1, photometric: 'gray', bits: 8, samples: Uint8Array.of(64, 128, 200, 255), alpha: 'associated' });
    const r = await open(g, 'gray.tif');
    t.eq(Array.from(r.doc.layers[0].data), [128, 128, 128, 128, 200, 200, 200, 255], 'gray, premultiplied alpha undone');
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'gray', 'opens in Grayscale mode');
  }
  // 32-bit float: an ordinary picture stored as float needs no toning window
  {
    const v = ((128 / 255 + 0.055) / 1.055) ** 2.4; // the linear light of sRGB 128
    const r = await open(floatTiff(2, 1, [v, v, v, 1, 0, 0]), 'float.tif');
    t.eq(Array.from(r.doc.layers[0].data), [128, 128, 128, 255, 255, 0, 0, 255], 'float TIFF (linear light) to sRGB 8-bit');
    t.ok(r.doc.ext[SOURCE_KEY].float === true && r.notes.some(x => /32-bit/.test(x)), 'remembered as 32-bit float, with a note');
  }
  // depths other than 8 and 16: 12-bit gray (scanners) and 32-bit whole numbers are scaled, not taken as 16-bit
  {
    const g12 = await open(handTiff(2, 1, { data: Uint8Array.of(0xff, 0xf8, 0x00), bits: 12, spp: 1, photometric: 1 }), 'gray12.tif'); // 4095, 2048
    const d = g12.doc.layers[0].data;
    t.ok(d[0] === 255 && (d[4] === 127 || d[4] === 128), `12-bit gray: 4095 is white, 2048 is mid gray (${d[0]}, ${d[4]})`);
    const u32 = new Uint8Array(new Uint32Array([0xffffffff, 0x80000000, 0]).buffer);
    const r32 = await open(handTiff(1, 1, { data: u32, bits: 32, spp: 3, photometric: 2 }), 'int32.tif');
    const p = Array.from(r32.doc.layers[0].data.subarray(0, 3));
    t.ok(p[0] === 255 && (p[1] === 127 || p[1] === 128) && p[2] === 0, `32-bit whole numbers: full, half, none (${p})`);
  }
  // metadata
  {
    const exif = buildExif({ ifd0: [{ tag: TAG.Make, type: 2, value: 'ScanCo' }], gps: [{ tag: 1, type: 2, value: 'N' }, { tag: 2, type: 5, value: [10, 1, 0, 1, 0, 1] }] });
    const r = await open(await writeTiff({ width: 2, height: 2, photometric: 'rgb', bits: 8, samples: new Uint8Array(12).fill(90), exif, resolution: { x: 300, y: 300, unit: 'inch' } }), 'meta.tif');
    t.ok(r.doc.resolution === 300 && r.doc.ext[SOURCE_KEY].gps, 'resolution and location read');
    const back = await readTiff(new Uint8Array(await (await saveRaster(saver(api), {}, 'tif', { askNow: true })).blob.arrayBuffer()));
    const e = back.exif ? parseExif(back.exif) : null;
    t.ok(e && e.make === 'ScanCo' && !e.hasGps && Math.round(back.resolution?.x) === 300, 'saved TIFF: camera kept, location left out, 300 dpi');
  }
}
