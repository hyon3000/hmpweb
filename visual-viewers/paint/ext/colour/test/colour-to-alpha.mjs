// Colour to alpha (GIMP's Color to Alpha): the GEGL algorithm, checked against pixels GIMP 2.10 itself produced.
import feature, { colourToAlpha } from '../colour-to-alpha.mjs?v=0';
import { headlessApp, image, px } from './kit.mjs?v=0';

// [source pixel, GIMP 2.10's result] for three colours (gimp-console, plug-in-colortoalpha on an 8-bit RGBA PNG,
// saved with the colour of transparent pixels kept); thresholds 0 and 1 (the plug-in's)
const GIMP = {"white":[[[5,35,250,255],[0,31,250,250]],[[77,27,178,255],[56,0,169,228]],[[128,128,127,255],[2,2,0,128]],[[200,120,55,255],[185,83,0,200]],[[255,249,0,255],[255,249,0,255]],[[255,255,10,128],[255,255,0,123]],[[255,255,11,255],[255,255,0,244]],[[255,255,200,128],[255,255,0,28]],[[13,68,10,255],[3,60,0,245]],[[12,158,90,255],[0,153,82,243]],[[60,71,77,0],[0,14,22,0]],[[57,96,19,200],[41,83,0,185]],[[195,150,34,200],[186,134,0,173]],[[132,6,166,77],[129,0,164,75]]],"blue":[[[5,35,250,255],[1,27,255,232]],[[77,27,178,255],[88,0,172,198]],[[128,128,127,255],[255,140,22,104]],[[200,120,55,255],[255,120,5,190]],[[255,249,0,255],[255,249,0,255]],[[255,255,10,128],[255,255,10,128]],[[255,255,11,255],[255,255,11,255]],[[255,255,200,128],[255,255,200,128]],[[13,68,10,255],[12,65,0,242]],[[12,158,90,255],[0,174,43,179]],[[60,71,77,0],[73,40,0,0]],[[57,96,19,200],[59,93,0,181]],[[195,150,34,200],[227,156,0,166]],[[132,6,166,77],[137,0,164,73]]],"black":[[[5,35,250,255],[5,36,255,250]],[[77,27,178,255],[110,39,255,178]],[[128,128,127,255],[255,255,253,128]],[[200,120,55,255],[255,153,70,200]],[[255,249,0,255],[255,249,0,255]],[[255,255,10,128],[255,255,10,128]],[[255,255,11,255],[255,255,11,255]],[[255,255,200,128],[255,255,200,128]],[[13,68,10,255],[49,255,37,68]],[[12,158,90,255],[19,255,145,158]],[[60,71,77,0],[199,235,255,0]],[[57,96,19,200],[151,255,50,75]],[[195,150,34,200],[255,196,44,153]],[[132,6,166,77],[203,9,255,50]]]};
const COLOURS = { white: [255, 255, 255], blue: [40, 120, 200], black: [0, 0, 0] };

export default async function (t) {
  for (const [name, pairs] of Object.entries(GIMP)) {
    const src = image(pairs.length, 1, x => pairs[x][0]);
    const out = colourToAlpha(src, { color: COLOURS[name] });
    t.eq(pairs.map((_, x) => px(out, x, 0)), pairs.map(p => p[1]), `same pixels as GIMP 2.10 for ${name}`);
  }
  // the source picture is not changed; '#rrggbb' works like [r, g, b]
  const src = image(4, 1, x => [x * 60, 200, 255, 255]), copy = Array.from(src.data);
  const a = colourToAlpha(src, { color: '#28 78c8'.replace(' ', '') }), b = colourToAlpha(src, { color: [0x28, 0x78, 0xc8] });
  t.eq(Array.from(src.data), copy, 'the source stays as it was');
  t.eq(Array.from(a.data), Array.from(b.data), "a '#rrggbb' colour is the same as [r, g, b]");

  // thresholds: distances up to the transparency threshold vanish, beyond the opacity threshold stay opaque
  const grey = v => image(1, 1, () => [v, v, v, 255]);
  const run = (v, tt, ot) => px(colourToAlpha(grey(v), { color: [255, 255, 255], transparency: tt, opacity: ot }), 0, 0);
  t.eq(run(230, 0.2, 0.8)[3], 0, 'distance 0.098 below transparency threshold 0.2: transparent');
  t.eq(run(40, 0.2, 0.8), [40, 40, 40, 255], 'distance 0.84 above opacity threshold 0.8: unchanged');
  // in between: alpha = (d - tt) / (min(ot, colour) - tt) = (0.5 - 0.2) / (0.8 - 0.2) = 0.5 for v = 127.5 -> use v = 128
  const mid = run(128, 0.2, 0.8), d = 1 - 128 / 255, alpha = (d - 0.2) / 0.6;
  t.near(mid[3], alpha * 255, 1, 'alpha between the thresholds');
  // without a transparency threshold the result over white looks like the source again (the point of the algorithm)
  for (const [v, ot] of [[128, 0.8], [77, 1], [200, 0.5]]) {
    const q = run(v, 0, ot), over = q[0] * q[3] / 255 + 255 * (1 - q[3] / 255);
    t.near(over, v, 1.5, `grey ${v} (opacity threshold ${ot}) on white looks like before`);
  }
  // thresholds 0 / 1: pure white disappears, black stays, grey becomes half-transparent black
  t.eq(run(255, 0, 1), [255, 255, 255, 0], 'white vanishes (colour kept)');
  t.eq(run(0, 0, 1), [0, 0, 0, 255], 'black stays black');
  const g = run(128, 0, 1);
  t.eq([g[0], g[3]], [0, 127], 'grey 128 becomes black at alpha 127');
  // a transparency threshold above the opacity threshold makes a hard cut, as GEGL does
  t.eq(run(150, 0.6, 0.3)[3], 0, 'distance inside the transparency threshold: transparent');
  t.eq(run(50, 0.6, 0.3)[3], 255, 'distance beyond both thresholds: opaque');

  // the feature: an Adjustments entry with GIMP's settings and defaults
  const app = headlessApp([feature]);
  const e = (app.ext.effects([])).find(x => x.id === 'colour.to-alpha');
  t.ok(e && e.group === 'Adjust', 'registered in the Adjustments group');
  t.eq(e.params.map(p => [p.key, p.default]), [['color', '#ffffff'], ['transparency', 0], ['opacity', 1]], 'GIMP settings and defaults');
  const big = image(64, 48, (x, y) => [x * 4, y * 5, 255, 255]);
  const viaApp = await app.ext.runFilter(e, big, { color: '#ffffff', transparency: 0, opacity: 1 });
  t.eq(Array.from(viaApp.data), Array.from(colourToAlpha(big, {}).data), 'running it through Paint gives the same pixels');
}
