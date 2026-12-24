// Colour modes: grayscale maths (as GIMP 2.10 / ICC: sRGB luminance in linear light), converting every layer as one undo
// step, colours in text and shape layers, the indexed palette and dithering, what Image properties says.
import feature, { toGray, grayOf, toGrayscale, mapColours, indexedPalette, ditherTo, describe, modeOf, MODE_KEY, SOURCE_KEY } from '../modes.mjs?v=0';
import { srgbDecode, srgbEncode } from '../icc.mjs?v=0';
import { engine } from '../cms.mjs?v=0';
import { headlessApp, apiOf, image } from './kit.mjs?v=0';

export default async function (t) {
  // grayscale values: Y = 0.2225 R + 0.7169 G + 0.0606 B in linear light (sRGB's D50 luminance row), sRGB curve
  const hand = (r, g, b) => Math.round(255 * srgbEncode(0.2225045 * srgbDecode(r / 255) + 0.7168786 * srgbDecode(g / 255) + 0.0606169 * srgbDecode(b / 255)));
  const samples = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 128, 128], [255, 255, 255], [0, 0, 0], [200, 120, 40], [17, 230, 99]];
  t.eq(samples.map(c => grayOf(...c)), samples.map(c => hand(...c)), 'gray values: luminance in linear light');
  // GIMP 2.10 (gimp-image-convert-grayscale on an 8-bit sRGB PNG) gives exactly these
  const GIMP = [[[255, 0, 0], 130], [[0, 255, 0], 220], [[0, 0, 255], 70], [[128, 128, 128], 128], [[200, 120, 40], 141], [[17, 230, 99], 200], [[10, 200, 30], 173]];
  t.eq(GIMP.map(([c]) => grayOf(...c)), GIMP.map(g => g[1]), 'same grays as GIMP 2.10 Image > Mode > Grayscale');
  t.ok([0, 1, 50, 128, 254, 255].every(v => grayOf(v, v, v) === v), 'grays stay the same');
  // Little CMS converting sRGB to a gray profile with the sRGB curve agrees (within rounding)
  const e = await engine();
  if (e) {
    const sp = e.srgb(), gp = e.graySrgb(), tr = e.transform(sp, (4 << 16) | (3 << 3) | 1, gp, (3 << 16) | (1 << 3) | 1, 1, 0);
    const out = await e.run(tr, Uint8Array.from(samples.flat()), samples.length, 3, 1);
    e.free(tr); e.close(sp); e.close(gp);
    t.near(Array.from(out), samples.map(c => grayOf(...c)), 1, 'same as Little CMS sRGB -> gray (sRGB curve)');
  }
  const d = image(3, 1, x => [[255, 0, 0, 255], [10, 200, 30, 128], [9, 9, 9, 0]][x]).data;
  toGray(d);
  t.eq(Array.from(d), [130, 130, 130, 255, 173, 173, 173, 128, 9, 9, 9, 0], 'toGray keeps alpha');

  // colours of text and shape layers
  t.eq(mapColours({ color: [255, 0, 0, 255], bg: '#00ff00', size: 12, content: 'Hi' }, (r, g, b) => [grayOf(r, g, b), grayOf(r, g, b), grayOf(r, g, b)]),
    { color: [130, 130, 130, 255], bg: '#dcdcdc', size: 12, content: 'Hi' }, 'text colours follow the mode');

  // Grayscale on a picture: every layer, one undo step, the mode is kept with the picture
  const app = headlessApp([feature], { w: 8, h: 6 }), paint = apiOf(app, 'colour.modes');
  const a = app.doc.layers[0];
  a.data.set(image(8, 6, (x, y) => [x * 30, y * 40, 200, 255]).data);
  const l2 = paint.createLayer(4, 4, { name: 'Text', x: 2, y: 1, data: image(4, 4, () => [255, 0, 0, 255]).data });
  l2.text = { content: 'A', color: [255, 0, 0, 255], bg: [0, 0, 255, 255], size: 10 };
  app.doc.layers.push(l2);
  const before = Array.from(a.data), steps = app.history.index;
  await toGrayscale(paint);
  t.eq(modeOf(paint), 'gray', 'mode is Grayscale');
  t.ok(app.doc.layers.every(l => { for (let i = 0; i < l.data.length; i += 4) if (l.data[i] !== l.data[i + 1] || l.data[i + 1] !== l.data[i + 2]) return false; return true; }), 'every layer is gray');
  t.eq(app.doc.layers[1].text.color, [130, 130, 130, 255], 'the text colour too');
  t.eq(app.history.index, steps + 1, 'one undo step');
  app.undo();
  t.eq(Array.from(app.doc.layers[0].data), before, 'undo brings the colours back');
  t.eq(modeOf(paint), 'rgb', 'and the RGB mode');
  t.eq(app.doc.layers[1].text.color, [255, 0, 0, 255], 'and the text colour');

  // Indexed: the palette of the picture and the dithering engine of the effects library
  const pic = image(64, 32, (x, y) => [x * 4, y * 8, (x * y) & 255, 255]);
  const pal = await indexedPalette(pic, { palette: 'from picture', colours: 16 });
  t.ok(pal.colors.length <= 16 && pal.colors.length >= 8, 'optimum palette with at most 16 colours (' + pal.colors.length + ')');
  for (const m of ['none', 'floyd-steinberg', 'atkinson', 'bayer 8x8']) {
    const out = await ditherTo(pic.data, 64, 32, pal, m);
    const set = new Set(pal.colors.map(c => c.join())), all = [];
    for (let i = 0; i < out.length; i += 4) all.push(out[i] + ',' + out[i + 1] + ',' + out[i + 2]);
    t.ok(all.every(k => set.has(k)), `${m}: only palette colours`);
  }
  const web = await indexedPalette(pic, { palette: 'web-safe' }), bw = await indexedPalette(pic, { palette: 'black and white' });
  t.eq([web.colors.length, bw.colors.length], [216, 2], 'web-safe and black-and-white palettes');
  // dithering keeps the average brightness better than no dithering
  const ramp = image(256, 8, x => [x, x, x, 255]);
  const mean = img => { let s = 0; for (let i = 0; i < img.length; i += 4) s += img[i]; return s / (img.length / 4); };
  const fs = await ditherTo(ramp.data, 256, 8, bw, 'floyd-steinberg');
  t.near(mean(fs), mean(ramp.data), 4, 'Floyd–Steinberg to black and white keeps the average');

  // Image properties text
  app.doc.ext = { ...(app.doc.ext || {}), [SOURCE_KEY]: { format: 'png', bits: 16, space: 'rgb', profile: 'Adobe RGB (1998)' }, [MODE_KEY]: { mode: 'indexed', palette: [[0, 0, 0], [255, 255, 255]] } };
  const lines = describe(paint);
  t.ok(/Indexed colour \(2 colours\)/.test(lines[0]), 'mode line: ' + lines[0]);
  t.ok(/16-bit RGB · profile: Adobe RGB \(1998\)/.test(lines[1]), 'file line: ' + lines[1]);
  t.ok(lines.some(s => /^16-bit file: .*writes its 16 bits again/.test(s)), '"16-bit file" is said, with what Save keeps');
  const said = src => { app.doc.ext = { ...app.doc.ext, [SOURCE_KEY]: src }; return describe(paint).slice(1).join(' | '); };
  t.ok(/32-bit float RGB/.test(said({ format: 'tiff', bits: 32, float: true, space: 'rgb' })) && !/16 bits again/.test(said({ format: 'tiff', bits: 32, float: true, space: 'rgb' })), 'a float file is not promised its bits back');
  t.ok(/layers are shown and edited in 8 bits/.test(said({ format: 'psd', bits: 16, space: 'rgb', layered16: true })), 'a layered 16-bit file: layers in 8 bits');
  t.ok(/only its 8-bit colours are kept/.test(said({ format: 'png', bits: 16, space: 'rgb', deepLost: true })), 'a 16-bit file too big to keep says so');
  t.ok(/File: 8-bit CMYK · profile: Coated FOGRA39/.test(said({ format: 'tiff', bits: 8, space: 'cmyk', profile: 'Coated FOGRA39' })), 'CMYK file line');
  // menus
  const img = app.shell.menus.find(([n]) => n === 'Image')[1], mode = img.find(it => it?.label === 'Mode');
  t.eq(mode?.sub?.map(s => s.label), ['RGB colour', 'Grayscale', 'Indexed colour…', 'Lab colour', 'CMYK colour…'], 'Image > Mode as in Photoshop');
  const viewItems = app.shell.menus.find(([n]) => n === 'View')[1].map(it => it?.label).filter(Boolean);
  t.ok(['Proof colours', 'Gamut warning', 'Proof setup…'].every(l => viewItems.includes(l)), 'View > Proof colours, Gamut warning, Proof setup');
}
