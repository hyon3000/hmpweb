// Node test of the background eraser and the magic eraser (ext/retouch/erasers.mjs, checklist 73) on synthetic pictures:
// the pure parts with measured numbers, then both tools in a headless Paint window (pixels, one undo step, undo and redo,
// the selection, locked layers). Run: node visual-viewers/paint/ext/retouch/erasers.test.mjs
import feature, { colourDistance, similarity, decontaminate, erasePixel, protectRange, meanColour, segmentMask, backgroundEraseStep, softenEdge, magicEraserMask, eraseByMask } from './erasers.mjs?v=b0652bdb';
import { counter, headlessApp, apiOf, drag, px, image, rand, setLayerImage, createLayer } from './testkit.mjs?v=8fcd655a';
import { makeMask } from '../../paint-mask.mjs?v=f048b3f6';
import { TOOLBOX } from '../../paint-shell.mjs?v=72c8d443';

const check = counter('erasers (background eraser, magic eraser)');
const started = performance.now();
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const lastNote = app => app.notes.at(-1)?.[0] || '';
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const pointer = (x, y, extra = {}) => ({ x, y, pressure: 1, button: 0, right: false, shift: false, alt: false, ctrl: false, type: 'mouse', ...extra });

const G = [40, 170, 60], BK = [40, 70, 210], OR = [230, 140, 40];
const BLUE = [30, 60, 200], RED = [220, 30, 30], BLUE2 = [30, 60, 230];

/* ===================== pure parts ===================== */
{
  const bw = colourDistance([0, 0, 0], [255, 255, 255]);
  check(near(bw, 100, 0.05), 'black to white is delta E 100: ' + bw.toFixed(3));
  check(colourDistance([12, 200, 99], [12, 200, 99]) === 0, 'a colour is delta E 0 from itself');
  const blues = colourDistance(BLUE, BLUE2), gb = colourDistance(G, BK);
  check(blues > 10 && blues < 25 && gb > 100, `two blues 30 levels apart are close (delta E ${f1(blues)}), green and blue far apart (${f1(gb)})`);
  check(similarity(0, 50) === 1 && similarity(25, 50) === 1, 'similar up to half the tolerance');
  check(near(similarity(37.5, 50), 0.5, 1e-9) && similarity(50, 50) === 0 && similarity(80, 50) === 0, 'then falling smoothly to 0 at the tolerance (0.5 half way)');
  check(similarity(30, 50) > similarity(35, 50) && similarity(35, 50) > similarity(45, 50), '  and only falling in between');
  check(similarity(0, 0) === 1 && similarity(0.5, 0) === 0, 'tolerance 0: only the very same colour');
  const F = [40, 170, 60], a = 0.6, C = F.map((f, i) => a * f + (1 - a) * BK[i]), got = decontaminate(C, BK, 1 - a);
  check(got.every((v, i) => near(v, F[i], 1e-6)), 'decontamination gives back the object colour of a 60/40 mix: ' + got.map(v => v.toFixed(1)));
  check(decontaminate([100, 100, 100], [200, 200, 200], 0.5).join() === '0,0,0', '  clamped to 0..255');
  check(decontaminate([10, 20, 30], BK, 1).join() === '10,20,30' && decontaminate([10, 20, 30], BK, 0).join() === '10,20,30', '  fully erased and untouched pixels keep their colour');
  const ep = erasePixel([...C.map(Math.round), 200], 0.4, BK);
  check(near(ep[3], 120, 1) && colourDistance(ep, F) < 2, `a mixed pixel erased by 40%: alpha 200 -> ${ep[3]}, colour ${ep.slice(0, 3)} (object ${F})`);
  check(protectRange(40, 50) === 30 && protectRange(100, 50) === 50 && protectRange(4, 50) === 12.5, 'protect range: 3/4 of the way to the sample, between a quarter of the tolerance and the tolerance');
  check(meanColour(image(3, 3, () => [10, 20, 30, 0])) === null && meanColour(image(3, 3, x => x ? [100, 0, 0] : [0, 0, 0, 0])).join() === '100,0,0', 'the sample leaves transparent pixels out');
  const sm = segmentMask({ x: 0, y: 0, w: 20, h: 9 }, 4, 4.5, 15, 4.5, 2);
  check(sm[4 * 20 + 10] === 1 && sm[4 * 20 + 2] === 1 && sm[4 * 20 + 1] === 0 && sm[0] === 0 && sm[8 * 20 + 10] === 0, 'the brush footprint between two points');
}

/* ----- a soft edge under the brush, with and without the soft-edge estimate (pure step) ----- */
{
  const w = 16, h = 3, tOf = x => x <= 5 ? 1 : x >= 10 ? 0 : (10 - x) / 5; // x 6..9: 80, 60, 40, 20 % green
  const img = image(w, h, x => { const t = tOf(x); return [0, 1, 2].map(i => Math.round(t * G[i] + (1 - t) * BK[i])); });
  const run = edges => {
    const out = new Uint8ClampedArray(img.data), acc = new Uint8Array(w * h), full = new Uint8Array(w * h).fill(255), foot = new Uint8Array(w * h).fill(1);
    const n = backgroundEraseStep(img.data, out, full, acc, foot, w, h, [w + 14], { sample: BK, tolerance: 50, contiguous: true, protect: null, edges });
    return { out, n };
  };
  const at = (d, x) => Array.from(d.slice((w + x) * 4, (w + x) * 4 + 4));
  const withE = run(true), without = run(false);
  const rows = [6, 7, 8, 9].map(x => ({ x, t: tOf(x), a: at(withE.out, x)[3], dE: colourDistance(at(withE.out, x), G), a0: at(without.out, x)[3], dE0: colourDistance(at(without.out, x), G) }));
  console.log('  soft edge, tolerance 50%: ' + rows.map(r => `${r.t * 100}% green -> alpha ${r.a} dE ${f1(r.dE)} (similarity only: alpha ${r.a0} dE ${f1(r.dE0)})`).join('; '));
  check(rows.every(r => near(r.a, Math.round(r.t * 255), 2) && r.dE < 1.5), 'soft edge: each pixel keeps its object share as alpha, in the object colour');
  check(rows.slice(0, 3).every(r => r.a0 === 255 && r.dE0 > 20), '  (by similarity alone the outer part of the edge would keep its blue fringe)');
  check(at(withE.out, 2).join() === at(img.data, 2).join() && at(withE.out, 13)[3] === 0, '  the object stays as it was and the background goes');
}

/* ----- magic eraser parts ----- */
{
  const sq = makeMask(12, 12); for (let y = 3; y < 9; y++) for (let x = 3; x < 9; x++) sq.data[y * 12 + x] = 255;
  const s = softenEdge(sq), v = (x, y) => s.data[y * 12 + x];
  check(v(5, 5) === 255 && v(3, 3) === 255 && v(2, 5) === 85 && v(2, 2) === 28 && v(1, 5) === 0, `anti-alias: the area stays 255, the pixel beside it gets ${v(2, 5)}, the corner one ${v(2, 2)}, the next ones 0`);
  const pic = image(10, 6, x => x < 5 ? BLUE : RED);
  const m = magicEraserMask(pic, 1, 1, { tolerance: 13, contiguous: true, antialias: false, width: 10, height: 6 });
  check(m.data.reduce((n, x) => n + (x ? 1 : 0), 0) === 30, 'magic eraser area: the 30 blue pixels');
  const r = eraseByMask(pic, m, { x: 0, y: 0, w: 10, h: 6 }, 0.5);
  check(r.changed === 30 && r.img.data[3] === 128 && r.img.data[(5 * 10 + 9) * 4 + 3] === 255, 'erased with opacity 50%: alpha 128 inside, 255 outside');
  // the soft edge an earlier erase left (the background colour, half transparent) goes with the background; a fully transparent
  // gap is no bridge to more of that colour beyond it, and a half transparent pixel of another colour stays
  const faded = image(12, 4, x => x < 4 ? BLUE : x === 4 ? [...BLUE.slice(0, 3), 140] : x === 5 ? [...BLUE.slice(0, 3), 40] : x === 6 ? [...BLUE.slice(0, 3), 0] : x === 7 ? [...RED.slice(0, 3), 120] : BLUE);
  const fm = magicEraserMask(faded, 1, 1, { tolerance: 13, contiguous: true, antialias: false, width: 12, height: 4 }), on = x => fm.data[x] === 255;
  check(on(3) && on(4) && on(5) && !on(6) && !on(7) && !on(8), `magic eraser: the fading edge of the clicked colour goes too, nothing past a transparent gap or another colour (${[...fm.data.slice(0, 12)].map(v => v ? 1 : 0).join('')})`);
  const half = image(6, 2, x => x < 3 ? [...BLUE.slice(0, 3), 90] : BLUE);
  const hm = magicEraserMask(half, 0, 0, { tolerance: 13, contiguous: true, antialias: false, width: 6, height: 2 });
  check(hm.data[0] === 255 && hm.data[3] === 0, 'a click on a half transparent pixel takes the same colour at that transparency, not the opaque part');
}

/* ===================== magic eraser tool ===================== */
function magicPicture() {
  return image(64, 48, (x, y) => {
    if ((x - 16) ** 2 + (y - 24) ** 2 <= 64) return RED; // a disc in the left blue area
    if (x >= 36 && x <= 39) return RED; // a wall: the blue area on the right does not touch the left one
    if (x >= 4 && x <= 11 && y >= 36 && y <= 43) return BLUE2; // a slightly different blue
    return BLUE;
  });
}
function magicApp(img = magicPicture()) {
  const app = headlessApp([feature], { w: img.width, h: img.height });
  setLayerImage(app, img);
  const api = apiOf(app, 'retouch.erasers');
  app.setTool('magic-eraser');
  return { app, api, img };
}
const setMagic = (api, o = {}) => { for (const [k, v] of Object.entries({ magicTolerance: 13, magicContiguous: true, magicAntialias: true, magicAllLayers: false, magicOpacity: 100, ...o })) api.settings.set(k, v); };
const click = (app, x, y, extra) => app.tool.down(pointer(x, y, extra));
const A = (app, x, y, li) => px(app, x, y, li)[3];
const alphas = (app, li = app.active) => { const l = app.doc.layers[li], out = []; for (let k = 3; k < l.data.length; k += 4) out.push(l.data[k]); return out; };

{
  const { app, api, img } = magicApp();
  check(app.notes.some(n => /Magic eraser/.test(n[0])), 'choosing the magic eraser says what it does');
  setMagic(api, { magicAntialias: false });
  const n0 = app.history.index;
  await click(app, 2, 2);
  check(A(app, 2, 2) === 0 && A(app, 30, 5) === 0 && A(app, 30, 44) === 0, 'contiguous: the clicked blue area becomes transparent');
  check(A(app, 6, 40) === 0, '  with the slightly different blue (30 levels) inside the tolerance of 13%');
  check(A(app, 16, 24) === 255 && A(app, 9, 24) === 255 && A(app, 37, 10) === 255, '  the red disc and the wall stay opaque');
  check(A(app, 50, 10) === 255 && A(app, 62, 46) === 255, '  the blue area that does not touch it stays');
  check(alphas(app).every(a => a === 0 || a === 255), '  without anti-alias there is no partly transparent pixel');
  check(app.history.index === n0 + 1 && app.history.names().at(-1) === 'Magic eraser', 'one undo step: ' + app.history.names().join(', '));
  const after = Array.from(app.layer.data);
  await app.undo();
  check(same(Array.from(app.layer.data), Array.from(img.data)), 'undo gives the picture back exactly');
  await app.redo();
  check(same(Array.from(app.layer.data), after), 'redo erases it again');
  // tolerance
  const t = magicApp(); setMagic(t.api, { magicTolerance: 5, magicAntialias: false });
  await click(t.app, 2, 2);
  check(A(t.app, 2, 2) === 0 && A(t.app, 6, 40) === 255, 'tolerance 5%: the other blue is kept');
  // not contiguous
  const nc = magicApp(); setMagic(nc.api, { magicContiguous: false, magicAntialias: false });
  await click(nc.app, 2, 2);
  check(A(nc.app, 2, 2) === 0 && A(nc.app, 50, 10) === 0 && A(nc.app, 62, 46) === 0, 'Contiguous off: both blue areas are erased');
  check(A(nc.app, 16, 24) === 255 && A(nc.app, 37, 10) === 255, '  the red stays');
}
{
  // anti-alias: partial alpha only in a band one pixel wide around the erased area, on the side that is kept
  const { app, api, img } = magicApp(); setMagic(api);
  await click(app, 2, 2);
  const W = 64, H = 48, a = alphas(app);
  let partial = 0, wrong = 0, fringe = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = a[y * W + x], wasBlue = img.data[(y * W + x) * 4] === 30;
    if (wasBlue && (x < 36) && v !== 0) fringe++; // the erased blue area keeps nothing
    if (v === 0 || v === 255) continue;
    partial++;
    let besideErased = false;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = x + i, Y = y + j; if (X >= 0 && Y >= 0 && X < W && Y < H && a[Y * W + X] === 0) besideErased = true; }
    if (!besideErased || wasBlue) wrong++;
  }
  check(partial > 40 && wrong === 0 && fringe === 0, `anti-alias: ${partial} partly transparent pixels, all on the kept side right beside the erased area (${wrong} elsewhere), no fringe left in the area (${fringe})`);
  check(A(app, 16, 24) === 255 && A(app, 37, 20) === 255, '  the inside of the disc and of the wall stays opaque');
}
{
  // the selection limits it
  const { app, api } = magicApp(); setMagic(api);
  const sel = makeMask(64, 48); for (let y = 0; y < 48; y++) for (let x = 0; x < 20; x++) sel.data[y * 64 + x] = 255;
  app.sel = sel;
  await click(app, 2, 2);
  check(A(app, 5, 5) === 0 && A(app, 25, 5) === 255 && A(app, 19, 5) === 0 && A(app, 20, 5) === 255, 'the selection limits the magic eraser');
  const n = app.history.index;
  await click(app, 30, 5);
  check(app.history.index === n && /inside the selection/.test(lastNote(app)), 'a click outside the selection does nothing and says why: ' + lastNote(app));
  app.sel = null;
  // opacity
  const o = magicApp(); setMagic(o.api, { magicOpacity: 50, magicAntialias: false });
  await click(o.app, 2, 2);
  check(near(A(o.app, 2, 2), 128, 1) && A(o.app, 50, 10) === 255, 'Opacity 50%: half erased: alpha ' + A(o.app, 2, 2));
  // outside the picture, Alt+click, an area that is already clear, quick mask
  const c = magicApp(); setMagic(c.api);
  const before = Array.from(c.app.layer.data), n2 = c.app.history.index;
  await click(c.app, -3, 10); await click(c.app, 70, 10);
  check(c.app.history.index === n2 && same(Array.from(c.app.layer.data), before), 'clicking outside the picture does nothing');
  await click(c.app, 50, 10, { alt: true });
  check(c.app.colors.fg.join() === '30,60,200,255' && c.app.history.index === n2, 'Alt+click takes colour 1 (like the Fill tool) and erases nothing');
  await click(c.app, 2, 2);
  const n3 = c.app.history.index;
  await click(c.app, 2, 2);
  check(c.app.history.index === n3 && /already transparent/.test(lastNote(c.app)), 'clicking an area that is already transparent: no step, a note: ' + lastNote(c.app));
  c.app.quickMask = true;
  await click(c.app, 50, 10);
  check(c.app.history.index === n3 && /picture layers/.test(lastNote(c.app)), 'in quick-mask mode it says it works on picture layers');
  c.app.quickMask = false;
}
{
  // sample all layers: a white haze layer (alpha 100) over the picture is the active layer
  const mk = () => { const m = magicApp(); const haze = createLayer(64, 48, { name: 'Haze', fill: [255, 255, 255, 100] }); m.app.doc.layers.push(haze); m.app.active = 1; return m; };
  const a1 = mk(); setMagic(a1.api, { magicAntialias: false });
  await click(a1.app, 2, 2);
  check(A(a1.app, 2, 2) === 0 && A(a1.app, 50, 10) === 0 && A(a1.app, 2, 2, 0) === 255, 'one layer only: the haze is all alike, so all of it goes (the picture below is not touched)');
  const a2 = mk(); setMagic(a2.api, { magicAntialias: false, magicAllLayers: true });
  await click(a2.app, 2, 2);
  check(A(a2.app, 2, 2) === 0 && A(a2.app, 30, 44) === 0 && A(a2.app, 50, 10) === 100 && A(a2.app, 16, 24) === 100, 'Sample all layers: the haze goes only over the clicked blue area');
  check(A(a2.app, 2, 2, 0) === 255, '  and only the active layer changes');
}
{
  // locked transparency, a locked layer, a small layer at an offset
  const { app, api, img } = magicApp(); setMagic(api);
  app.layer.lockAlpha = true;
  const n = app.history.index;
  await click(app, 2, 2);
  check(app.history.index === n && same(Array.from(app.layer.data), Array.from(img.data)) && /transparency/i.test(lastNote(app)), 'locked transparency: nothing is erased, and it says why: ' + lastNote(app));
  app.layer.lockAlpha = false; app.layer.locked = true;
  await click(app, 2, 2);
  check(app.history.index === n && /locked/i.test(lastNote(app)), 'a locked layer: nothing happens, Paint says why');
  app.layer.locked = false;
  const small = createLayer(20, 10, { name: 'Small', x: 30, y: 30, fill: [...BLUE, 255] });
  app.doc.layers.push(small); app.active = 1;
  setMagic(api, { magicContiguous: false });
  check(A(app, 35, 35) === 255 && A(app, 49, 39) === 255, '(a small layer at an offset, opaque)');
  await click(app, 35, 35);
  check(small.width === 20 && small.height === 10 && small.x === 30 && A(app, 35, 35) === 0 && A(app, 49, 39) === 0 && A(app, 35, 35, 0) === 255, 'a layer smaller than the picture is erased in place and does not grow');
}

/* ===================== background eraser tool ===================== */
function softEdgePicture(seed = 7) { // green object, a 4 px soft edge (80..20 % green at x 29..32), blue background, noise +-6
  const rnd = rand(seed), noise = () => Math.round((rnd() * 2 - 1) * 6), tAt = x => x <= 28 ? 1 : x >= 33 ? 0 : (33 - x) / 5;
  return image(64, 48, x => { const t = tAt(x); return [0, 1, 2].map(i => Math.round(t * G[i] + (1 - t) * BK[i]) + noise()); });
}
function bgApp(img, o = {}) {
  const app = headlessApp([feature], { w: img.width, h: img.height });
  setLayerImage(app, img);
  const api = apiOf(app, 'retouch.erasers');
  for (const [k, v] of Object.entries({ bgSampling: 'continuous', bgLimits: 'contiguous', bgTolerance: 50, bgProtect: false })) api.settings.set(k, o[k] ?? v);
  app.opts.size = o.size || 16; app.opts.hardness = 80;
  app.setTool('bg-eraser');
  return { app, api, img };
}
const orig = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

{
  const { app, img } = bgApp(softEdgePicture());
  check(app.notes.some(n => /centre cross/.test(n[0])), 'choosing the background eraser says what it does');
  const n0 = app.history.index;
  await drag(app, [[35, 6], [35, 20], [35, 30], [35, 42]]);
  check(app.history.index === n0 + 1 && app.history.names().at(-1) === 'Background eraser', 'a stroke is one undo step: ' + app.history.names().join(', '));
  let bgMax = 0, objBad = 0;
  for (let y = 12; y <= 36; y++) {
    for (let x = 34; x <= 40; x++) bgMax = Math.max(bgMax, A(app, x, y));
    for (let x = 18; x <= 28; x++) if (px(app, x, y).join() !== orig(img, x, y).join()) objBad++;
  }
  check(bgMax === 0, 'the background under the brush becomes transparent (highest alpha left: ' + bgMax + ')');
  check(objBad === 0, 'the object stays exactly as it was, also where the brush covered it (' + objBad + ' pixels changed)');
  const cols = [29, 30, 31, 32].map(x => {
    let a = 0, dE = 0, dE0 = 0, nn = 0;
    for (let y = 12; y <= 36; y++) { const p = px(app, x, y); a += p[3]; if (p[3]) { dE += colourDistance(p, G); dE0 += colourDistance(orig(img, x, y), G); nn++; } }
    return { x, t: (33 - x) / 5, a: a / 25, dE: dE / nn, dE0: dE0 / nn };
  });
  console.log('  soft edge after a stroke: ' + cols.map(c => `${Math.round(c.t * 100)}% green: alpha ${f1(c.a)}, colour dE ${f1(c.dE)} from the object (was ${f1(c.dE0)})`).join('; '));
  check(cols.every(c => near(c.a, c.t * 255, 10)), 'the soft edge becomes partly transparent by how much background it had: ' + cols.map(c => f1(c.a)).join(', '));
  check(cols.every(c => c.dE < 4 && c.dE0 > 20), 'and its colour is the object colour (colour decontamination, mean dE ' + cols.map(c => f1(c.dE)).join(', ') + ')');
  const after = Array.from(app.layer.data);
  await app.undo();
  check(same(Array.from(app.layer.data), Array.from(img.data)), 'undo gives the picture back exactly');
  await app.redo();
  check(same(Array.from(app.layer.data), after), 'redo erases it again');
}
{
  // Once / Continuous / Background swatch on a background that changes colour along the stroke
  const pic = () => image(64, 48, (x, y) => x <= 20 ? G : y < 24 ? BK : OR);
  const stroke = [[30, 4], [30, 24], [30, 44]];
  const c = bgApp(pic(), { size: 12 });
  await drag(c.app, stroke);
  check(A(c.app, 30, 10) === 0 && A(c.app, 30, 38) === 0 && A(c.app, 15, 24) === 255, 'Continuous: the sample follows the brush, both backgrounds go, the object stays');
  const o = bgApp(pic(), { size: 12, bgSampling: 'once' });
  await drag(o.app, stroke);
  check(A(o.app, 30, 10) === 0 && A(o.app, 30, 38) === 255 && A(o.app, 15, 24) === 255, 'Once: only the colour where the drag started (blue) goes, the orange stays');
  const s = bgApp(pic(), { size: 12, bgSampling: 'swatch' });
  s.app.colors.bg = [...OR, 255];
  await drag(s.app, stroke);
  check(A(s.app, 30, 10) === 255 && A(s.app, 30, 38) === 0 && A(s.app, 15, 24) === 255, 'Background swatch: colour 2 (orange) goes, the blue stays');
  const t = bgApp(image(64, 48, (x, y) => x < 10 ? [0, 0, 0, 0] : BK), { size: 12, bgSampling: 'once' });
  const n = t.app.history.index;
  await drag(t.app, [[4, 24], [40, 24]]);
  check(t.app.history.index === n && A(t.app, 30, 24) === 255 && /Start the drag/.test(t.app.notes.map(x => x[0]).join('|')), 'Once, started on a transparent pixel: nothing is erased, no undo step, and a hint');
}
{
  // Protect foreground colour: a stripe of a blue close to the background (delta E 21.7, within the tolerance)
  const P = [70, 110, 230], rnd = rand(3), noise = () => Math.round((rnd() * 2 - 1) * 6);
  const pic = () => image(64, 48, (x, y) => (y >= 20 && y <= 27 ? P : BK).map(v => v + noise()));
  const plain = bgApp(pic(), { size: 20, bgSampling: 'swatch' });
  plain.app.colors.bg = [...BK, 255]; plain.app.colors.fg = [...P, 255];
  await drag(plain.app, [[4, 24], [60, 24]]);
  let stripe = 0, back = 0;
  for (let x = 12; x <= 52; x++) { stripe = Math.max(stripe, A(plain.app, x, 23)); back = Math.max(back, A(plain.app, x, 17)); }
  check(stripe <= 3 && back <= 3, `without protection the close blue goes too (highest alpha ${stripe}, background ${back})`);
  const prot = bgApp(pic(), { size: 20, bgSampling: 'swatch', bgProtect: true });
  prot.app.colors.bg = [...BK, 255]; prot.app.colors.fg = [...P, 255];
  await drag(prot.app, [[4, 24], [60, 24]]);
  let sMin = 255; back = 0;
  for (let x = 12; x <= 52; x++) { for (let y = 21; y <= 26; y++) sMin = Math.min(sMin, A(prot.app, x, y)); back = Math.max(back, A(prot.app, x, 17)); }
  check(sMin === 255 && back <= 3, `Protect foreground colour keeps colour 1 although it matches the sample (lowest alpha ${sMin}); the background still goes (${back})`);
  const cont = bgApp(pic(), { size: 24, bgProtect: true }); // Continuous with the cross on the background
  cont.app.colors.fg = [...P, 255];
  await drag(cont.app, [[4, 13], [60, 13]]);
  check(A(cont.app, 32, 22) === 255 && A(cont.app, 32, 13) === 0, '  also with Continuous sampling');
}
{
  // Contiguous / Discontiguous: background on both sides of a green bar inside the brush
  const pic = () => image(64, 48, x => x >= 28 && x <= 31 ? G : BK);
  const c = bgApp(pic(), { size: 22 });
  await drag(c.app, [[36, 6], [36, 42]]);
  check(A(c.app, 27, 24) === 255 && A(c.app, 26, 24) === 255 && A(c.app, 40, 24) === 0 && A(c.app, 29, 24) === 255, 'Contiguous: the background behind the bar stays (not connected to the centre inside the brush)');
  const d = bgApp(pic(), { size: 22, bgLimits: 'discontiguous' });
  await drag(d.app, [[36, 6], [36, 42]]);
  check(A(d.app, 27, 24) <= 3 && A(d.app, 40, 24) === 0 && A(d.app, 29, 24) === 255, 'Discontiguous: the background behind the bar goes too (alpha ' + A(d.app, 27, 24) + '), the bar stays');
}
{
  // crossing the stroke: a colour half way into the tolerance (similarity 0.64) is erased once, however often it is crossed
  const Q = [100, 110, 200];
  const pic = () => image(64, 48, (x, y) => x >= 24 && x <= 40 && y >= 18 && y <= 30 ? Q : BK);
  const mk = () => { const m = bgApp(pic(), { size: 16, bgSampling: 'swatch', bgLimits: 'discontiguous' }); m.app.colors.bg = [...BK, 255]; return m; };
  const once = mk(); await drag(once.app, [[8, 24], [56, 24]]);
  const twice = mk(); await drag(twice.app, [[8, 24], [56, 24], [8, 24], [56, 24]]);
  const a1 = A(once.app, 32, 24), a2 = A(twice.app, 32, 24), want = Math.round(255 * (1 - similarity(colourDistance(Q, BK), 50)));
  let core = 0, coreSame = 0, over = 0;
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
    const b = A(twice.app, x, y), floor = x >= 24 && x <= 40 && y >= 18 && y <= 30 ? want : 0; // the most one full pass can erase
    if (b < floor - 1) over++;
    if (y >= 18 && y <= 30 && x >= 12 && x <= 52) { core++; if (A(once.app, x, y) === b) coreSame++; } // fully covered by one pass
  }
  check(near(a1, want, 1) && a1 === a2 && coreSame === core && over === 0, `crossing the stroke does not erase more: alpha ${a1} after one pass, ${a2} after three (expected ${want}); ${coreSame} of ${core} fully covered pixels the same, ${over} erased past one full pass`);
  const two = mk(); await drag(two.app, [[8, 24], [56, 24]]); await drag(two.app, [[8, 24], [56, 24]]);
  check(two.app.history.index === 2, 'two strokes are two undo steps (second stroke: alpha ' + A(two.app, 32, 24) + ')');
}
{
  // the selection, locked transparency, locked and hidden layers, Alt+click, quick mask, nothing to erase
  const s = bgApp(softEdgePicture());
  const sel = makeMask(64, 48); for (let y = 0; y < 24; y++) for (let x = 0; x < 64; x++) sel.data[y * 64 + x] = 255;
  s.app.sel = sel;
  await drag(s.app, [[36, 6], [36, 42]]);
  check(A(s.app, 38, 10) === 0 && A(s.app, 38, 23) === 0 && A(s.app, 38, 24) === 255 && A(s.app, 38, 36) === 255, 'the selection limits the background eraser');
  const l = bgApp(softEdgePicture());
  l.app.layer.lockAlpha = true;
  await drag(l.app, [[36, 6], [36, 42]]);
  check(l.app.history.index === 0 && same(Array.from(l.app.layer.data), Array.from(l.img.data)) && /transparency/i.test(lastNote(l.app)), 'locked transparency is refused in one sentence: ' + lastNote(l.app));
  l.app.layer.lockAlpha = false; l.app.layer.locked = true;
  await drag(l.app, [[36, 6], [36, 42]]);
  check(l.app.history.index === 0 && /locked/i.test(lastNote(l.app)), 'a locked layer: Paint says why');
  l.app.layer.locked = false; l.app.layer.visible = false;
  await drag(l.app, [[36, 6], [36, 42]]);
  check(l.app.history.index === 0 && /hidden/i.test(lastNote(l.app)), 'a hidden layer: Paint says why');
  l.app.layer.visible = true;
  await drag(l.app, [[36, 20]], { alt: true });
  check(l.app.history.index === 0 && colourDistance(l.app.colors.fg, BK) < 5, 'Alt+click takes colour 1 and erases nothing (like Paint\'s eraser)');
  l.app.quickMask = true;
  await drag(l.app, [[36, 6], [36, 42]]);
  check(l.app.history.index === 0 && /picture layers/.test(lastNote(l.app)), 'quick mask: it says it works on picture layers');
  l.app.quickMask = false;
  l.api.settings.set('bgSampling', 'swatch'); l.app.colors.bg = [...BK, 255];
  await drag(l.app, [[10, 6], [10, 42]]); // only the object, while blue is the colour to erase
  check(l.app.history.index === 0 && same(Array.from(l.app.layer.data), Array.from(l.img.data)), 'a stroke that erases nothing leaves no undo step');
  l.api.settings.set('bgSampling', 'continuous');
  await drag(l.app, [[10, 6], [10, 42]]);
  check(l.app.history.index === 1 && A(l.app, 10, 24) === 0, '  (with Continuous sampling and the cross on the object, the object is what goes, as in Photoshop)');
  // a layer smaller than the picture: grows for the stroke like the other brushes, and shrinks back when nothing was erased
  const sm = bgApp(softEdgePicture());
  const small = createLayer(10, 10, { name: 'Small', x: 40, y: 30, fill: [...BK, 255] }); sm.app.doc.layers.push(small); sm.app.active = 1;
  await drag(sm.app, [[10, 10], [20, 10]]);
  check(sm.app.history.index === 0 && small.width === 10 && small.x === 40, 'on a small layer a stroke beside it changes nothing (the layer keeps its size)');
  await drag(sm.app, [[45, 35], [46, 35]]);
  check(sm.app.history.index === 1 && A(sm.app, 45, 35) === 0 && A(sm.app, 45, 35, 0) === 255, '  and a stroke over it erases it, not the layer below');
}
{
  // toolbox, options, marks
  const { app } = bgApp(softEdgePicture());
  const ids = app.ext.toolbox(TOOLBOX).map(r => r[0]), rows = app.ext.toolbox(TOOLBOX);
  check(ids.indexOf('bg-eraser') === ids.indexOf('eraser') + 1 && ids.indexOf('magic-eraser') === ids.indexOf('eraser') + 2, 'the two tools sit right after the eraser');
  const icons = rows.filter(r => /eraser/.test(r[0])).map(r => r[1]);
  check(new Set(icons).size === 3 && rows.filter(r => /eraser/.test(r[0]) && r[0] !== 'eraser').every(r => !r[2]), 'with their own icons (' + icons.join(' ') + ') and no keys');
  const ob = app.ext.options('bg-eraser'), om = app.ext.options('magic-eraser');
  check(ob.length === 6 && om.length === 5, `options: background eraser ${ob.length} (size, hardness, sampling, limits, tolerance, protect), magic eraser ${om.length}`);
  check(app.ext.tool('bg-eraser').cursor === 'crosshair' && app.ext.tool('magic-eraser').cursor === 'crosshair', 'both have the crosshair pointer');
  const calls = [];
  const ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : (...a) => calls.push(k), set: (o, k, v) => { o[k] = v; return true; } });
  app.view.cursor = { x: 20, y: 20 }; app.view.zoom = 2; app.opts.size = 16;
  app.tool.overlay(ctx, app.view);
  check(calls.filter(k => k === 'arc').length === 2 && calls.filter(k => k === 'moveTo').length >= 4, 'the brush outline and the cross at its centre are drawn');
  app.view.cursor = null;
}
{
  // a big picture and a big brush stay quick (Continuous, Contiguous, noise)
  const W = 1200, H = 900, rnd = rand(11);
  const big = image(W, H, (x, y) => { const t = Math.max(0, Math.min(1, (620 - x - 30 * Math.sin(y / 40)) / 4)); return [0, 1, 2].map(i => Math.round(t * G[i] + (1 - t) * BK[i] + (rnd() * 12 - 6))); });
  const { app } = bgApp(big, { size: 150 });
  const pts = []; for (let k = 0; k <= 300; k++) pts.push([680 + 40 * Math.sin(k / 25), 60 + k * 2.6]);
  const t0 = performance.now();
  await drag(app, pts);
  const ms = performance.now() - t0;
  console.log(`  1200 x 900 picture, 150 px brush, a stroke of ${pts.length} points: ${Math.round(ms)} ms`);
  check(A(app, 680, 450) === 0 && A(app, 560, 450) === 255 && ms < 8000, 'a big brush on a big picture: ' + Math.round(ms) + ' ms');
}

console.log(`  (${Math.round(performance.now() - started)} ms)`);
process.exit(check.done() ? 1 : 0);
