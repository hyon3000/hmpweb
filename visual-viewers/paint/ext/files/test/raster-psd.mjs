// Photoshop files through Paint's raster formats (files/raster-*.mjs with psd-flat.mjs and Paint's own io/psd.mjs):
// profiles, flattened 16-bit photos, CMYK in and out, Lab, gray, layered 16-bit, the sRGB profile in saved files.
// Synthetic files only (psd-flat.mjs writeFlatPsd, its header patched for Lab).
import { headlessApp, apiOf } from '../../colour/test/kit.mjs?v=0';
import rasterFeature from '../raster-formats.mjs?v=0';
import { openPsd } from '../raster-open.mjs?v=0';
import { saveRaster, withPsdProfile } from '../raster-save.mjs?v=0';
import { writeFlatPsd, readPsdComposite } from '../psd-flat.mjs?v=0';
import { encodePng, decodePng } from '../png-codec.mjs?v=0';
import { buildProfile, parseIcc, srgbProfile, ADOBE_RGB, ADOBE_GAMMA } from '../../colour/icc.mjs?v=0';
import { labToSrgb } from '../../colour/cms.mjs?v=0';
import { SOURCE_KEY, MODE_KEY } from '../../colour/modes.mjs?v=0';
import { originalOf } from '../raster-deep.mjs?v=0';

const fileOf = (bytes, name = 'test.psd') => new File([bytes], name, { type: 'image/vnd.adobe.photoshop' });
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
// The Paint API with built-in writers that work without a browser: PNG of the first layer; for PSD a flat RGB file of it
// (in place of Paint's layered writer, which needs a canvas). `asked` lists the types asked for.
function saver(api, answers = null, asked = []) {
  const fake = Object.create(api);
  const encode = async ext => {
    asked.push(ext);
    const l = api.doc.layers[0], px = new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.length);
    if (ext === 'psd') return { blob: new Blob([await writeFlatPsd({ width: l.width, height: l.height, mode: 'rgb', bits: 8, samples: px, alpha: true })], { type: 'image/vnd.adobe.photoshop' }), notes: [] };
    return { blob: new Blob([await encodePng({ width: l.width, height: l.height, colorType: 6, depth: 8, samples: px })]), notes: [] };
  };
  Object.defineProperty(fake, 'files', { value: { ...api.files, encode } });
  Object.defineProperty(fake, 'dialog', { value: (title, { body }) => { const sel = []; (function walk(e) { if (e?.tagName === 'SELECT') sel.push(e); for (const k of e?.children || []) walk(k); })(body); if (answers) for (const s of sel) if (answers[s.attrs['aria-label']]) { s.value = answers[s.attrs['aria-label']]; s.fire('change'); } return { result: Promise.resolve('ok'), close() {} }; } });
  return fake;
}
const asLab = bytes => { bytes[24] = 0; bytes[25] = 9; return bytes; }; // header colour mode 9: Lab

export default async function (t) {
  const app = headlessApp([rasterFeature]), api = apiOf(app, 'files.raster-formats');
  t.eq(['psd', 'psb'].map(e => app.ext.format(e, 'open')?.spec.id), ['files.psd', 'files.psd'], 'Photoshop files open through the feature');
  t.ok(app.ext.format('psd', 'save')?.spec.layered === true, 'and Photoshop stays a type that keeps layers');
  const open = async (bytes, name) => { const r = await openPsd(api, fileOf(bytes, name)); app.openDoc(r.doc, name || 'test.psd', r.notes); return r; };
  const px = (r, k) => Array.from(r.doc.layers[0].data.subarray(k * 4, k * 4 + 3));

  // an Adobe RGB file: the colours Little CMS gives (the same as for the Adobe RGB PNG in raster.mjs)
  {
    const adobe = buildProfile({ desc: 'Adobe RGB (1998) compatible', primaries: ADOBE_RGB, gamma: ADOBE_GAMMA });
    const r = await open(await writeFlatPsd({ width: 5, height: 1, mode: 'rgb', bits: 8, samples: Uint8Array.of(0, 0, 128, 0, 128, 0, 0, 37, 0, 0, 0, 255, 255, 255, 255), icc: adobe }), 'adobe.psd');
    t.eq(Array.from(r.doc.layers[0].data).filter((_, i) => i % 4 < 3), [0, 0, 132, 0, 129, 0, 0, 32, 0, 0, 0, 255, 255, 255, 255], 'Adobe RGB Photoshop file converted to sRGB exactly');
    t.ok(r.doc.ext[SOURCE_KEY].icc && /Adobe RGB/.test(r.doc.ext[SOURCE_KEY].profile) && r.notes.some(x => /Adobe RGB/.test(x)), 'remembered, with a note');
  }
  // a flattened 16-bit photo: opened at full depth (dithered), its 16 bits kept for a 16-bit PNG
  {
    const W = 64, H = 4, s = Uint16Array.from({ length: W * H * 3 }, (_, i) => 20000 + ((i * 37) % 3000));
    const r = await open(await writeFlatPsd({ width: W, height: H, mode: 'rgb', bits: 16, samples: s }), 'photo16.psd');
    const d = r.doc.layers[0].data;
    let near = true, mixed = false;
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) { const v = s[i * 3 + c] / 257, got = d[i * 4 + c]; if (Math.abs(got - v) >= 1) near = false; if (got !== Math.round(v)) mixed = true; }
    t.ok(near && mixed, 'flattened 16-bit Photoshop file: each colour one of its two nearest 8-bit values (dithered, not cut)');
    t.ok(originalOf(r.doc)?.bits === 16 && r.doc.ext[SOURCE_KEY].bits === 16, 'its 16-bit colours are kept');
    t.ok(r.notes.some(x => /Save as PNG or TIFF can keep the 16 bits/.test(x)), 'with a note on how to keep them');
    const png = await decodePng(await bytesOf((await saveRaster(saver(api), {}, 'png', { askNow: true })).blob));
    t.ok(png.depth === 16 && png.samples.every((v, i) => v === s[i]), 'saved as 16-bit PNG: every value the file\'s own');
  }
  // a layered 16-bit file keeps its layers in 8 bits, and says so
  {
    const s = new Uint16Array(4 * 2 * 4).fill(40000);
    const r = await open(await writeFlatPsd({ width: 4, height: 2, mode: 'rgb', bits: 16, samples: s, alpha: true }), 'layered16.psd');
    t.ok(!originalOf(r.doc) && r.notes.some(x => /keeps its layers and edits them in 8 bits/.test(x)) && !r.notes.some(x => /can keep the 16 bits/.test(x)), 'layered 16-bit file: layers kept, a true note');
  }
  // CMYK without a profile: Coated FOGRA39, CMYK mode; saved as CMYK with the same inks
  {
    const ink = Uint8Array.of(255, 0, 0, 0, 0, 0, 0, 0, 30, 60, 90, 20, 0, 0, 0, 255);
    const r = await open(await writeFlatPsd({ width: 4, height: 1, mode: 'cmyk', bits: 8, samples: ink }), 'print.psd');
    t.near(px(r, 0), [0, 159, 227], 1, 'cyan ink through Coated FOGRA39 (as LittleCMS 2.17)');
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'cmyk' && r.doc.ext[MODE_KEY].cmyk.name === 'Coated FOGRA39' && r.notes.some(x => /coated paper/.test(x)), 'opens in CMYK colour mode, with a note');
    t.ok(!r.notes.some(x => /without its layers/.test(x)), 'no note about layers for a file of one picture');
    const back = await readPsdComposite(await bytesOf((await saveRaster(saver(api), {}, 'psd', { askNow: true })).blob));
    t.ok(back.mode === 'cmyk' && back.samples.every((v, i) => v === ink[i]), 'saved as a CMYK Photoshop file: the same inks');
    t.ok(/FOGRA39/.test(parseIcc(back.icc)?.desc || ''), 'with the FOGRA39 profile in it');
    r.doc.layers[0].data.set([255, 0, 0, 255], 4);
    const b2 = await readPsdComposite(await bytesOf((await saveRaster(saver(api), {}, 'psd', {})).blob));
    t.ok(b2.samples[4] < 40 && b2.samples[5] > 180 && Array.from(b2.samples.subarray(8)).every((v, i) => v === ink[8 + i]), 'a painted pixel gets new inks, the others stay');
    const asked = [], b3 = await saveRaster(saver(api, { Colours: 'rgb' }, asked), {}, 'psd', { askNow: true });
    const rgb = await readPsdComposite(await bytesOf(b3.blob));
    t.ok(asked.includes('psd') && rgb.mode === 'rgb' && parseIcc(rgb.icc)?.desc === 'sRGB IEC61966-2.1', 'RGB when chosen: Paint\'s layered file, with the sRGB profile added');
  }
  // an RGB picture saved as PSD gets the sRGB profile
  {
    await open(await writeFlatPsd({ width: 2, height: 1, mode: 'rgb', bits: 8, samples: Uint8Array.of(10, 20, 30, 40, 50, 60) }), 'plain.psd');
    const back = await readPsdComposite(await bytesOf((await saveRaster(saver(api), {}, 'psd', {})).blob));
    t.ok(parseIcc(back.icc)?.desc === 'sRGB IEC61966-2.1' && Array.from(back.samples.subarray(0, 3)).join() === '10,20,30', 'RGB Photoshop file saved with the sRGB profile, colours as they were');
    const once = withPsdProfile(await writeFlatPsd({ width: 1, height: 1, mode: 'rgb', bits: 8, samples: Uint8Array.of(1, 2, 3), icc: srgbProfile() }), srgbProfile());
    let count = 0; for (let i = 0; i + 6 < once.length; i++) if (once[i] === 0x38 && once[i + 1] === 0x42 && once[i + 2] === 0x49 && once[i + 3] === 0x4d && once[i + 4] === 0x04 && once[i + 5] === 0x0f) count++;
    t.eq(count, 1, 'a file that has a profile does not get a second one');
  }
  // Lab, 8 and 16 bits (Photoshop: a / b with 128 or 32768 for 0): the colours of the CIE formulas
  {
    const r8 = await open(asLab(await writeFlatPsd({ width: 2, height: 1, mode: 'rgb', bits: 8, samples: Uint8Array.of(153, 148, 98, 255, 128, 128) })), 'lab.psd');
    t.near(px(r8, 0), labToSrgb(153 / 2.55, 20, -30), 1, '8-bit Lab Photoshop file as the CIE formulas give it');
    t.near(px(r8, 1), [255, 255, 255], 1, 'and L 100 white');
    t.ok(r8.doc.ext[MODE_KEY]?.mode === 'lab', 'opens in Lab colour mode');
    const r16 = await open(asLab(await writeFlatPsd({ width: 1, height: 1, mode: 'rgb', bits: 16, samples: Uint16Array.of(39321, 32768 + 20 * 256, 32768 - 30 * 256) })), 'lab16.psd');
    t.near(px(r16, 0), labToSrgb(39321 / 655.35, 20, -30), 1, '16-bit Lab Photoshop file the same');
  }
  // gray
  {
    const r = await open(await writeFlatPsd({ width: 2, height: 1, mode: 'gray', bits: 8, samples: Uint8Array.of(40, 200) }), 'gray.psd');
    t.eq(px(r, 1), [200, 200, 200], 'grayscale Photoshop file');
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'gray', 'opens in Grayscale mode');
  }
}
