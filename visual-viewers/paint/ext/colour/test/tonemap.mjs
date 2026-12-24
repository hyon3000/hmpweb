// 32-bit float to 8 bits (colour/tonemap.mjs): the default path gives an 8-bit picture stored as float back exactly (also
// after half-float rounding), curves rise steadily, highlight compression stays below white up to the brightest value,
// the dither keeps averages, exposure and gamma do what they say, Auto and the statistics, the HDR toning window.
import { toneMap, toneMapAsync, hdrStats, autoExposure, compress, KNEE, filmic, equalizeCurve, equalizeLum, shrinkHdr, srgb8ToLinear, linearToSrgb, toneMapDialog, METHODS, DEAD } from '../tonemap.mjs?v=0';
import { halfOf } from '../../files/exr-codec.mjs?v=0';
import { HALF } from '../../../../vendor/three-exr/exr-decompress.mjs?v=0';
import { headlessApp, apiOf } from './kit.mjs?v=0';

const hdrOf = (w, h, fn) => { const data = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fn(x, y), (y * w + x) * 4); return { width: w, height: h, data }; };
const ramp = (n, top) => hdrOf(n, 1, x => { const v = top * x / (n - 1); return [v, v * 0.5, v * 0.25, 1]; });
const rising = px => { for (let i = 4; i < px.length; i += 4) for (let c = 0; c < 3; c++) if (px[i + c] < px[i - 4 + c]) return false; return true; };

export default async function (t) {
  // 1. the default path is the exact inverse of 8-bit sRGB -> linear, for every level and alpha, as float and as half
  const alphas = [255, 254, 200, 133, 128, 64, 17, 3, 1];
  for (const store of ['float', 'half']) {
    const q = v => store === 'half' ? HALF[halfOf(v)] : Math.fround(v);
    const img = hdrOf(256, alphas.length, (x, y) => [q(srgb8ToLinear[x]), q(srgb8ToLinear[255 - x]), q(srgb8ToLinear[(x * 7) & 255]), q(alphas[y] / 255)]);
    const px = toneMap(img);
    let bad = 0;
    for (let y = 0; y < alphas.length; y++) for (let x = 0; x < 256; x++) {
      const o = (y * 256 + x) * 4;
      if (px[o] !== x || px[o + 1] !== 255 - x || px[o + 2] !== ((x * 7) & 255) || px[o + 3] !== alphas[y]) bad++;
    }
    t.eq(bad, 0, `defaults: every 8-bit level and alpha comes back exactly (${store})`);
  }
  // 2. clipping and odd values
  const odd = toneMap(hdrOf(5, 1, x => [[2, 0.5, 0.5, 1], [-0.5, 0, 0, 1], [NaN, Infinity, 0, 1], [0.5, 0.5, 0.5, 0], [1, 1, 1, NaN]][x]), { dither: false });
  t.eq(Array.from(odd), [255, 188, 188, 255, 0, 0, 0, 255, 0, 255, 0, 255, 188, 188, 188, 0, 255, 255, 255, 0], 'above white clips to 255, below black and NaN to 0, alpha 0 / NaN to 0');
  // 3. exposure and gamma
  const e1 = toneMap(hdrOf(1, 1, () => [0.1, 0.05, 0.2, 1]), { exposure: 1, dither: false }), e0 = toneMap(hdrOf(1, 1, () => [0.2, 0.1, 0.4, 1]), { dither: false });
  t.eq(Array.from(e1), Array.from(e0), '+1 EV doubles the light');
  const g1 = toneMap(hdrOf(1, 1, () => [0.18, 0.18, 0.18, 1]), { dither: false }), g2 = toneMap(hdrOf(1, 1, () => [0.18, 0.18, 0.18, 1]), { gamma: 2, dither: false });
  t.eq(g1[0], Math.round(255 * linearToSrgb(0.18)), 'gamma 1 is the sRGB transfer');
  t.ok(g2[0] > g1[0] + 20, `gamma 2 brightens the middle tones (${g1[0]} -> ${g2[0]})`);
  // 4. every method rises steadily over a ramp from black to far above white
  const r = ramp(2000, 40);
  for (const [m] of METHODS) t.ok(rising(toneMap(r, { method: m, dither: false })), `${m}: output never goes down as the light goes up`);
  // 5. highlight compression: below the knee nothing changes; the brightest value is white; nothing else reaches it
  const hc = toneMap(r, { method: 'highlight-compression', dither: false }), eg = toneMap(r, { dither: false });
  let same = true, firstWhite = -1, under = true;
  for (let x = 0; x < 2000; x++) { const v = 40 * x / 1999; if (v <= KNEE && hc[x * 4] !== eg[x * 4]) same = false; if (firstWhite < 0 && hc[x * 4] >= 255) firstWhite = x; if (x < 1999 && !(compress(v, 40) < 1)) under = false; }
  t.ok(same, 'highlight compression: values up to the knee are as without it');
  t.ok(under && hc[1999 * 4] === 255, 'highlight compression: below white up to the brightest value, which is white');
  t.ok(firstWhite > 1200, `highlight compression: the bright parts keep their steps far up (8-bit white from ${(firstWhite / 19.99).toFixed(0)}% of the brightest)`);
  t.eq([compress(40, 40), compress(KNEE, 40), compress(0.3, 40)], [1, KNEE, 0.3], 'compress: white at the brightest value, unchanged below the knee');
  const slope = (compress(KNEE + 1e-6, 40) - compress(KNEE, 40)) / 1e-6;
  t.ok(Math.abs(slope - 1) < 1e-3, 'compress: no kink at the knee (slope 1)');
  // 6. filmic keeps mid grey and runs smoothly into white
  const mid = toneMap(hdrOf(1, 1, () => [0.18, 0.18, 0.18, 1]), { method: 'filmic', dither: false });
  t.ok(Math.abs(mid[0] - Math.round(255 * linearToSrgb(0.18))) <= 3, `filmic: mid grey stays mid grey (${mid[0]})`);
  t.ok(filmic(100, 100, 100)[0] > 0.99 && filmic(0, 0, 0)[0] < 0.001, 'filmic: black stays black, very bright becomes white');
  // 7. the dither: averages are kept; values on a level (within half-float precision) stay exactly on it
  const between = 100.4, lin = v => { let lo = 0, hi = 1; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (255 * linearToSrgb(m) < v) lo = m; else hi = m; } return lo; };
  const flat = toneMap(hdrOf(64, 64, () => { const v = lin(between); return [v, v, v, 1]; }));
  let sum = 0, levels = new Set();
  for (let i = 0; i < flat.length; i += 4) { sum += flat[i]; levels.add(flat[i]); }
  t.ok(Math.abs(sum / 4096 - between) < 0.05 && [...levels].every(v => v === 100 || v === 101), `dither keeps the average (${(sum / 4096).toFixed(3)}) using the two nearest levels`);
  const near = toneMap(hdrOf(64, 64, () => { const v = lin(77 + DEAD * 0.9); return [v, v, v, 1]; }));
  t.ok(near.every((v, i) => i % 4 === 3 || v === 77), 'a value just next to a level stays exactly on it');
  // 8. statistics and Auto
  const st = hdrStats(hdrOf(4, 2, (x, y) => [[4, 0.5, 0.2, 1], [-0.25, 0.1, 0.1, 1], [0.5, 0.5, 0.5, 1], [9, 9, 9, 0], [NaN, 0, 0, 1], [1.0005, 1, 1, 1], [0.2, 0.2, 0.2, 0.5], [0.1, 0.1, 0.1, 1]][y * 4 + x]));
  t.eq([st.max, st.min, st.over1, st.negative, st.nonFinite, st.visible], [4, -0.25, 1, 1, 1, 7], 'hdrStats: brightest, darkest, above white, below black, broken, visible (alpha 0 left out, float rounding of 1 is not above white)');
  const scene = hdrOf(64, 64, (x, y) => { const v = 0.02 + 0.6 * ((x * 13 + y * 7) % 64) / 64; return [v, v * 0.8, v * 0.6, 1]; });
  const dark = { ...scene, data: scene.data.map((v, i) => i % 4 === 3 ? v : v / 64) };
  const a0 = autoExposure(scene), a1 = autoExposure(dark);
  t.ok(Math.abs(a1 - a0 - 6) < 0.11, `Auto: a picture 6 stops darker gets 6 stops more (${a0} -> ${a1})`);
  t.eq(autoExposure(hdrOf(16, 16, (x, y) => { const v = srgb8ToLinear[(x * 16 + y) & 255]; return [v, v, v, 1]; })), 0, 'Auto: an ordinary picture needs nothing');
  // 9. equalize: a picture spanning 20 stops uses the whole range; a narrow one maps its brightest value to white
  const wide = hdrOf(400, 1, x => { const v = 2 ** (-10 + 20 * x / 399); return [v, v, v, 1]; }), eq = toneMap(wide, { method: 'equalize', dither: false });
  t.ok(eq[0] <= 16 && eq[399 * 4] === 255 && eq[200 * 4] > 60 && eq[200 * 4] < 200, `equalize: 20 stops spread from the display's black level to white (${eq[0]}, ${eq[200 * 4]}, ${eq[399 * 4]})`);
  const narrow = ramp(100, 2), ns = hdrStats(narrow), nq = toneMap(narrow, { method: 'equalize', dither: false });
  t.ok(equalizeCurve(ns.lumHist, ns.maxLum).linear && nq[99 * 4] === 255, 'equalize: a picture within the display range keeps a straight curve; its brightest part is white');
  // many pixels in the highest histogram bin, the brightest in the middle of it: the curve must still be smooth
  const steep = hdrOf(4000, 1, x => { const v = x < 3600 ? 2 ** (-10 + 19.9 * x / 3599) : 2 ** (10 + 0.03 * (x - 3600) / 399); return [v, v, v, 1]; });
  const sst = hdrStats(steep), curve = equalizeCurve(sst.lumHist, sst.maxLum);
  let steepest = 0;
  for (let l = -12; l < 11; l += 0.001) steepest = Math.max(steepest, (Math.log2(equalizeLum(curve, 2 ** (l + 0.001))) - Math.log2(equalizeLum(curve, 2 ** l))) / 0.001);
  t.ok(!curve.linear && steepest <= 1.03 && equalizeLum(curve, sst.maxLum) > 1 - 1e-9, `equalize: smooth, contrast never stronger than in the original (steepest ${steepest.toFixed(3)} display stops per stop), the brightest value white`);
  // 10. bands with Cancel give the same pixels; a smaller copy averages light
  const big = hdrOf(300, 200, (x, y) => [x / 30, y / 100, (x * y) % 7 / 3, (x + y) % 3 / 2]);
  t.eq(Array.from(await toneMapAsync(big, { method: 'filmic', exposure: 0.5 })), Array.from(toneMap(big, { method: 'filmic', exposure: 0.5 })), 'toneMapAsync gives the same pixels as toneMap');
  const ac = new AbortController(); ac.abort();
  await t.throws(() => toneMapAsync(big, {}, { signal: ac.signal }), 'toneMapAsync stops on Cancel', e => e.name === 'AbortError');
  const sm = shrinkHdr(hdrOf(4, 2, (x, y) => x < 2 ? [2, 0, 0, 1] : [0, 4, 0, 0.5]), 2, 1);
  t.eq([sm.width, sm.height, Array.from(sm.data)], [2, 1, [2, 0, 0, 1, 0, 4, 0, 0.5]], 'shrinkHdr: area average of the light, alpha averaged');

  // 11. the HDR toning window (headless Paint, the window answered by a stub)
  const app = headlessApp([{ id: 'colour.tonemap-test', name: 'test', setup() {} }]), api = apiOf(app, 'colour.tonemap-test');
  let answer = 'ok', shown = 0, labels = null;
  api.dialog = (title, o) => { shown++; labels = [title, ...o.buttons.map(b => b[0])]; o.onOpen?.(null); return { dlg: null, close() {}, result: Promise.resolve(answer) }; };
  const plain = hdrOf(8, 8, (x, y) => [srgb8ToLinear[x * 30], srgb8ToLinear[y * 30], 0.5, 1]);
  const p1 = await toneMapDialog(api, plain);
  t.ok(shown === 0 && p1.data.every((v, i) => v === toneMap(plain)[i]), 'no window for a picture without values above white; the defaults are used');
  const bright = hdrOf(8, 8, (x, y) => [x, y / 4, 0.5, 1]);
  const p2 = await toneMapDialog(api, bright);
  t.ok(shown === 1 && p2 && p2.width === 8 && p2.data.length === 256, 'values above white: the HDR toning window, OK gives the 8-bit picture');
  t.eq(api.settings.get('hdrMethod', null), 'exposure-gamma', 'OK keeps the method for next time');
  t.eq(labels, ['HDR toning', 'OK', 'Cancel'], 'the window and its buttons');
  await toneMapDialog(api, bright, { fileName: 'sky.exr' });
  t.eq(labels, ['HDR toning', 'Open', 'Cancel'], 'while a file opens, the button says Open');
  answer = 'cancel';
  t.eq(await toneMapDialog(api, bright), null, 'Cancel gives nothing');
}
