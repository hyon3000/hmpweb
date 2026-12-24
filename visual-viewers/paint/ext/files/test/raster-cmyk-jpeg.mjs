// CMYK JPEGs with their own inks (files/raster-open.mjs openCmykJpeg): Adobe CMYK as Pillow / libjpeg write it, and YCCK as
// Photoshop writes it (made by a small flat-block JPEG writer; Pillow 11.3 / libjpeg-turbo decodes it back to the inks within
// 1). The colours are LittleCMS 2.17's (Pillow ImageCms, Coated FOGRA39 to sRGB, relative colorimetric + black point
// compensation) for the inks libjpeg-turbo decodes. Blocks of 8 x 8: cyan, no ink, (30, 60, 90, 20), black ink.
import { readFileSync } from 'node:fs';
import { headlessApp, apiOf } from '../../colour/test/kit.mjs?v=0';
import rasterFeature from '../raster-formats.mjs?v=0';
import { openRaster } from '../raster-open.mjs?v=0';
import { saveRaster } from '../raster-save.mjs?v=0';
import { writeJpegMeta } from '../jpeg-meta.mjs?v=0';
import { readTiff } from '../tiff-codec.mjs?v=0';
import { encodePng } from '../png-codec.mjs?v=0';
import { SOURCE_KEY, MODE_KEY } from '../../colour/modes.mjs?v=0';

const ADOBE_CMYK = '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAFAgACAAgBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwD/AD/6/v4r+/iv7+K/3+KKKK+D6/B+v5L6+X6+8K/eCv60K/wp6//Z';
const YCCK = '/9j/7gAOQWRvYmUAZAAAAAAC/9sAQwABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAFAgACAAgBAERAAIRAAMRAAQRAP/EADEAAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKCxABAAAAAAAAAAAAAAAAAAAAAP/aAA4EAQACAAMABAAAPwD8X35Tv9AB/fw/mffqw/z/AMP2wfUD53fL78T3y++iH+FO/9k=';
const bytesOf = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const LCMS = { cmyk: [[0, 159, 227], [255, 255, 255], [216, 189, 162], [31, 31, 29]], ycck: [[0, 159, 228], [255, 255, 255], [216, 190, 163], [31, 31, 29]] };
const INKS = { cmyk: [[255, 0, 0, 0], [0, 0, 0, 0], [30, 60, 90, 20], [0, 0, 0, 255]], ycck: [[254, 0, 0, 0], [0, 0, 0, 0], [30, 59, 89, 20], [0, 0, 0, 255]] };
function saver(api) {
  const fake = Object.create(api);
  Object.defineProperty(fake, 'files', { value: { ...api.files, encode: async () => { const l = api.doc.layers[0]; return { blob: new Blob([await encodePng({ width: l.width, height: l.height, colorType: 6, depth: 8, samples: new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.length) })]), notes: [] }; } } });
  Object.defineProperty(fake, 'dialog', { value: () => ({ result: Promise.resolve('ok'), close() {} }) });
  return fake;
}

export default async function (t) {
  const app = headlessApp([rasterFeature]), api = apiOf(app, 'files.raster-formats');
  const fogra = new Uint8Array(readFileSync(new URL('../../../../vendor/icc/FOGRA39L_coated.icc', import.meta.url)));
  for (const [name, b64] of [['cmyk', ADOBE_CMYK], ['ycck', YCCK]]) {
    const r = await openRaster(api, new File([bytesOf(b64)], name + '.jpg', { type: 'image/jpeg' }), 'jpeg');
    app.openDoc(r.doc, name + '.jpg', r.notes);
    const px = k => Array.from(r.doc.layers[0].data.subarray((4 * 32 + k * 8 + 4) * 4, (4 * 32 + k * 8 + 4) * 4 + 3));
    t.near([0, 1, 2, 3].map(px).flat(), LCMS[name].flat(), 1, `${name === 'cmyk' ? 'Adobe CMYK' : 'YCCK (Photoshop)'} JPEG: the colours LittleCMS gives its inks`);
    t.ok(r.doc.ext[MODE_KEY]?.mode === 'cmyk' && r.doc.ext[MODE_KEY].cmyk.name === 'Coated FOGRA39', 'opens in CMYK colour mode (Coated FOGRA39: no profile in the file)');
    t.ok(r.notes.some(x => /no colour profile/.test(x)) && !r.notes.some(x => /as the browser turns them/.test(x)), 'with the right note');
    // saved as a CMYK TIFF: the file's own inks
    const back = await readTiff(new Uint8Array(await (await saveRaster(saver(api), {}, 'tif', { askNow: true })).blob.arrayBuffer()));
    const ink = k => Array.from(back.samples.subarray((4 * 32 + k * 8 + 4) * 4, (4 * 32 + k * 8 + 4) * 4 + 4));
    t.eq([0, 1, 2, 3].map(ink), INKS[name], 'saved as a CMYK TIFF with the inks of the JPEG');
  }
  // the same file with Coated FOGRA39 embedded: the same colours, and the profile is the picture's own
  {
    const r = await openRaster(api, new File([writeJpegMeta(bytesOf(ADOBE_CMYK), { icc: fogra })], 'tagged.jpg', { type: 'image/jpeg' }), 'jpeg');
    app.openDoc(r.doc, 'tagged.jpg', r.notes);
    t.near(Array.from(r.doc.layers[0].data.subarray((4 * 32 + 4) * 4, (4 * 32 + 4) * 4 + 3)), LCMS.cmyk[0], 1, 'with its profile embedded: the same cyan');
    t.ok(r.doc.ext[MODE_KEY].cmyk.icc?.length === fogra.length && /FOGRA39/.test(r.doc.ext[SOURCE_KEY].profile) && r.notes.some(x => /converted with the picture's colour profile/.test(x)), 'the CMYK mode uses the file\'s own profile, with a note');
    t.ok(!r.doc.ext[SOURCE_KEY].icc, 'no "Original profile" offered for JPEG / PNG saving (that profile is CMYK)');
  }
}
