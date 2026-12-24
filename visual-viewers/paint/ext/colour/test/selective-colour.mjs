// Selective colour (Photoshop's Selective Color): the published measurements of Photoshop's maths, ranges, methods.
import feature, { selectiveColour, weight, PARAMS, tableOf, RANGES } from '../selective-colour.mjs?v=0';
import { headlessApp, image, px } from './kit.mjs?v=0';

const one = (rgb, adjust, relative = false) => px(selectiveColour(image(1, 1, () => [...rgb, 255]), adjust, { relative }), 0, 0);

export default async function (t) {
  // Clément Bœsch's measurements in Photoshop: pixel (180, 100, 50), Reds (weight 180 - 100 = 80), Absolute
  t.eq(weight(0, 180, 100, 50), 80, 'reds weight max - mid');
  t.eq(one([180, 100, 50], { reds: [60, 0, 0, 0] }), [132, 100, 50, 255], 'cyan +60% takes 48 from red');
  t.eq(one([180, 100, 50], { reds: [0, -60, 0, 0] }), [180, 148, 50, 255], 'magenta -60% adds 48 to green');
  t.eq(one([180, 100, 50], { reds: [0, 0, -70, 0] }), [180, 100, 106, 255], 'yellow -70% adds 56 to blue');
  // the limits: -v/255 .. 1 - v/255 of the weight (red -56..+24, green -31..+49, blue -16..+64)
  t.eq(one([180, 100, 50], { reds: [100, 100, 100, 0] }), [124, 69, 34, 255], 'absolute lower limits');
  t.eq(one([180, 100, 50], { reds: [-100, -100, -100, 0] }), [204, 149, 114, 255], 'absolute upper limits');
  t.eq(one([180, 100, 50], { reds: [40, 0, 0, 100] })[0], 124, 'cyan +40% with black +100%: clipped at the limit');
  // relative: scaled by 1 - v/255 (cyan +60% on red 180: -14.1)
  t.eq(one([180, 100, 50], { reds: [60, 0, 0, 0] }, true)[0], 166, 'relative cyan +60%');
  t.eq(one([180, 100, 50], { reds: [0, 0, 0, 0] }, true), [180, 100, 50, 255], 'no change with zero sliders');

  // the ranges
  t.eq(RANGES.map((_, r) => weight(r, 180, 100, 50)), [80, 50, 0, 0, 0, 0, 0, 125, 0], 'weights of (180, 100, 50)');
  t.eq(RANGES.map((_, r) => weight(r, 240, 240, 240)), [0, 0, 0, 0, 0, 0, 225, 30, 0], 'a light grey is white and a little neutral');
  t.eq(RANGES.map((_, r) => weight(r, 20, 20, 20)), [0, 0, 0, 0, 0, 0, 0, 40, 215], 'a dark grey is black and a little neutral');
  t.eq(weight(7, 0, 0, 0) + weight(7, 255, 255, 255), 0, 'pure black and pure white are not neutral');
  t.eq(RANGES.map((_, r) => weight(r, 50, 100, 200)), [0, 0, 0, 50, 100, 0, 0, 105, 0], 'a blue: blues and cyans');
  // whites with black -100% get lighter (to the limit 1 - v/255 of the weight); blacks with black +100% darker
  t.eq(one([240, 240, 240], { whites: [0, 0, 0, -100] }), [253, 253, 253, 255], 'whites: less black');
  t.eq(one([20, 20, 20], { blacks: [0, 0, 0, 100] }), [3, 3, 3, 255], 'blacks: more black');
  // several ranges add up, alpha stays
  const both = px(selectiveColour(image(1, 1, () => [180, 100, 50, 77]), { reds: [60, 0, 0, 0], yellows: [60, 0, 0, 0] }, { relative: false }), 0, 0);
  t.eq(both, [180 - 48 - 30, 100, 50, 77], 'reds and yellows add up (weights 80 and 50), alpha kept');
  // pure colours only change in their own range
  const pure = image(3, 1, x => [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]][x]);
  const r = selectiveColour(pure, { greens: [0, 0, 100, 0] }, { relative: false });
  t.eq([px(r, 0, 0), px(r, 2, 0)], [[255, 0, 0, 255], [0, 0, 255, 255]], 'red and blue do not move when greens change');
  t.ok(px(r, 1, 0)[2] === 0 && px(r, 1, 0)[1] === 255, 'pure green: yellow +100% cannot go below 0 blue');
  // the source stays
  const src = image(8, 8, (x, y) => [x * 30, y * 30, 128, 255]), before = Array.from(src.data);
  selectiveColour(src, { neutrals: [20, -20, 10, 30] });
  t.eq(Array.from(src.data), before, 'the source stays as it was');

  // the feature: Photoshop's window (Colours, four sliders per colour, Method relative by default)
  t.eq(PARAMS.length, 38, '9 colours x 4 sliders + Colours + Method');
  t.eq([PARAMS[0].key, PARAMS[1].label, PARAMS[36].label, PARAMS[37].default], ['colors', 'Reds: Cyan', 'Blacks: Black', 'relative'], 'settings in Photoshop order');
  t.eq(tableOf({ reds_c: 10, blacks_k: -5 }).blacks, [0, 0, 0, -5], 'settings to the table');
  const app = headlessApp([feature]);
  const e = app.ext.effects([]).find(x => x.id === 'colour.selective');
  t.ok(e && e.group === 'Adjust', 'registered in the Adjustments');
  const big = image(32, 32, (x, y) => [x * 8, 255 - y * 8, (x * y) & 255, 255]);
  const viaApp = await app.ext.runFilter(e, big, { reds_c: -30, neutrals_k: 25, method: 'absolute' });
  t.eq(Array.from(viaApp.data), Array.from(selectiveColour(big, { reds: [-30, 0, 0, 0], neutrals: [0, 0, 0, 25] }, { relative: false }).data), 'through Paint: same pixels');
}
