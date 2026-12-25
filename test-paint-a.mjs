// Node checks for Paint phase 2, group A (retouch and brushes): the brush engine's plain strokes are unchanged, brush
// dynamics and pen pressure, brush tips, content-aware fill, the patch tool and the history brush. Synthetic pictures only.
// Usage: node test-paint-a.mjs   (the red-eye, eraser and perspective-clone tools have their own *.test.mjs files)
import { Stroke, setStrokeHook, strokeHooks } from './visual-viewers/paint/paint-brush.mjs?v=d354ff1a';
import { strokeCases, runCase, testTarget, fnv, GOLDEN } from './visual-viewers/paint/ext/brushes/engine-cases.mjs?v=b16ec28f';
import { makeDabber, normDyn, normPen, dynActive, penActive, curveFn, dabColor, CURVE_PRESETS, PRESETS, DYN_DEFAULTS } from './visual-viewers/paint/ext/brushes/dynamics-core.mjs?v=a4cd430a';
import { tipFromImage, builtinTip, BUILTIN_TIPS, tipImage, isTip } from './visual-viewers/paint/ext/brushes/tips-core.mjs?v=eb5ff718';
import { strokeExtras } from './visual-viewers/paint/ext/brushes/hook.mjs?v=a2ead4cb';
import tipsFeature from './visual-viewers/paint/ext/brushes/tips.mjs?v=d2d99d74';
import dynFeature from './visual-viewers/paint/ext/brushes/dynamics.mjs?v=c1ce916c';
import { headlessApp, counter, apiOf, drag, image, rand, tick, valueNoise, setLayerImage, createLayer, walk, byText } from './visual-viewers/paint/ext/retouch/testkit.mjs?v=8fcd655a';
import cafFeature, { prepare, plan, run as fillRun, mixed, autoBand, aroundBox } from './visual-viewers/paint/ext/retouch/content-aware.mjs?v=1f692118';
import { inpaint, KdTree } from './visual-viewers/paint/ext/retouch/inpaint.mjs?v=4da1b06c';
import { membrane, seamlessClone } from './visual-viewers/paint/ext/retouch/poisson.mjs?v=1d094d52';
import patchFeature, { patchPixels, outline } from './visual-viewers/paint/ext/retouch/patch.mjs?v=ce362d5a';

const check = counter('test-paint-a');
const section = name => console.log('--', name);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const blank = (W, H) => ({ x: 0, y: 0, width: W, height: H, data: new Uint8ClampedArray(W * H * 4) });
// paints a horizontal line with a pressure ramp; returns the target
function line(o, pressure = () => 1, W = 160, H = 60) {
  const T = blank(W, H), s = new Stroke({ target: T, tool: 'paint', brush: 'brush', size: 20, opacity: 1, flow: 1, color: [0, 0, 0, 255], seed: 3, noHooks: true, ...o });
  for (let k = 0; k <= 100; k++) s.add(15 + k * 1.3, 30, pressure(k / 100));
  s.end();
  return T;
}
const alphaAt = (T, x, y) => T.data[(y * T.width + x) * 4 + 3];
const workerSelf = { postMessage() {} }; // the retouch worker, run in this process
const widthAt = (T, x, thr = 128) => { let n = 0; for (let y = 0; y < T.height; y++) if (alphaAt(T, x, y) >= thr) n++; return n; };

/* ===================== 1. the brush engine: plain strokes unchanged ===================== */
section('brush engine: strokes with dynamics off give the same pixels as before the change');
{
  let same = 0, sameDab = 0;
  const cases = strokeCases();
  for (const c of cases) {
    if (runCase(Stroke, c) === GOLDEN[c.name]) same++; else console.log('  changed:', c.name);
    // the dab path (used for dynamics and tips) with nothing turned on lays exactly the same marks
    const plain = st => Stroke.prototype.plainDabs.call({ o: { ...c.o }, size: st.size }, st);
    if (runCase(Stroke, c, { dabs: plain }) === GOLDEN[c.name]) sameDab++; else console.log('  dab path differs:', c.name);
  }
  check(same === cases.length, `plain strokes identical to the recorded ones: ${same}/${cases.length}`);
  check(sameDab === cases.length, `dab path without dynamics identical: ${sameDab}/${cases.length}`);
  // a hook that adds nothing leaves the pixels alone; hooks can be removed; noHooks skips them
  const off = setStrokeHook('test', () => null);
  check(runCase(Stroke, cases[0]) === GOLDEN[cases[0].name], 'a hook that adds nothing changes nothing');
  off();
  check(!strokeHooks().includes('test'), 'hook removed');
  const off2 = setStrokeHook('test2', () => ({ size: 40 }));
  check(runCase(Stroke, cases[0]) !== GOLDEN[cases[0].name], 'a hook can change strokes');
  check(runCase(Stroke, cases[0], { noHooks: true }) === GOLDEN[cases[0].name], 'noHooks skips the hooks');
  off2();
  const boom = setStrokeHook('boom', () => { throw new Error('x'); });
  const warn = console.warn; console.warn = () => {};
  check(runCase(Stroke, cases[0]) === GOLDEN[cases[0].name], 'a failing hook is ignored');
  console.warn = warn; boom();
}

/* ===================== 2. dynamics and pen pressure (pure) ===================== */
section('dynamics: settings, curves, dab maker');
{
  check(!dynActive(normDyn({})), 'defaults are off');
  check(!dynActive(normDyn({ sizeJitter: 50 })), 'a jitter with its section off does nothing');
  check(dynActive(normDyn({ shape: true, sizeJitter: 50 })), 'shape dynamics on');
  check(dynActive(normDyn({ roundness: 50 })), 'tip roundness counts');
  const n = normDyn({ sizeJitter: 400, count: 99.6, sizeControl: 'bogus', spacing: '', purity: -300 });
  check(n.sizeJitter === 100 && n.count === 16 && n.sizeControl === 'off' && n.spacing === null && n.purity === -100, 'settings are clamped and checked');
  check(!penActive(normPen({})) && penActive(normPen({ curve: 'soft' })) && penActive(normPen({ flow: true })) && penActive(normPen({}), { pressureOpacity: true }), 'pen settings active only when they differ');
  // curves
  const lin = curveFn(CURVE_PRESETS.normal), soft = curveFn(CURVE_PRESETS.soft), firm = curveFn(CURVE_PRESETS.firm);
  check(lin(0.3) === 0.3 && near(soft(0.25), 0.5, 1e-6) && near(firm(0.5), 0.25, 1e-6), `curve presets: soft(.25)=${soft(0.25).toFixed(3)} firm(.5)=${firm(0.5).toFixed(3)}`);
  let mono = true, prev = -1; const wavy = curveFn([0, 0.6, 0.62, 0.95, 1]);
  for (let k = 0; k <= 200; k++) { const v = wavy(k / 200); if (v < prev - 1e-9) mono = false; prev = v; }
  check(mono && soft(0.5) > 0.5 && firm(0.5) < 0.5, 'curves stay monotone (no overshoot) through custom points');
  // the dab maker
  const st = (o = {}) => ({ x: 10, y: 10, pressure: 1, size: 20, length: 0, random: rand(5), ...o });
  const plain = makeDabber({ dyn: null, pen: normPen({}), pressureSize: true, flow: 0.8, color: [255, 0, 0, 255] });
  let r = plain(st({ pressure: 0.5 }));
  check(r.list.length === 1 && near(r.list[0].size, 20 * (0.15 + 0.85 * 0.5), 1e-9) && r.list[0].flow === 0.8 && r.list[0].opacity === 1, 'plain: pressure on size as Paint always did (15 % at no pressure)');
  const softPen = makeDabber({ dyn: null, pen: normPen({ curve: 'soft', minSize: 0 }), pressureSize: true, pressureOpacity: true, flow: 1 });
  r = softPen(st({ pressure: 0.25 }));
  check(near(r.list[0].size, 10, 1e-6) && near(r.list[0].opacity, 0.5, 1e-6), `soft curve: pressure .25 -> size ${r.list[0].size.toFixed(2)} of 20, opacity ${r.list[0].opacity.toFixed(2)}`);
  const flowPen = makeDabber({ dyn: null, pen: normPen({ flow: true }), pressureSize: false, flow: 0.9 });
  r = flowPen(st({ pressure: 0.4 }));
  check(near(r.list[0].flow, 0.36, 1e-9) && r.list[0].size === 20, 'pressure on flow');
  // jitter ranges and the minimum diameter
  const jit = makeDabber({ dyn: normDyn({ shape: true, sizeJitter: 100, minSize: 30, angleJitter: 100, roundJitter: 100, minRound: 40 }), pen: normPen({}), pressureSize: false, flow: 1 });
  let minS = 99, maxS = 0, minA = 999, maxA = -999, minR = 9; const R = rand(9);
  for (let k = 0; k < 2000; k++) { const d = jit(st({ random: R })).list[0]; minS = Math.min(minS, d.size); maxS = Math.max(maxS, d.size); minA = Math.min(minA, d.angle); maxA = Math.max(maxA, d.angle); minR = Math.min(minR, d.roundness); }
  check(minS >= 6 - 1e-9 && minS < 7 && maxS > 19 && maxS <= 20, `size jitter 100 % with 30 % minimum: ${minS.toFixed(2)}..${maxS.toFixed(2)} px of 20`);
  check(minA < -170 && maxA > 170 && minR >= 0.4 - 1e-9 && minR < 0.45, `angle jitter covers ±180° (${minA.toFixed(0)}..${maxA.toFixed(0)}), roundness ≥ 40 % (${minR.toFixed(3)})`);
  // controls: fade, pressure, tilt, direction
  const fade = makeDabber({ dyn: normDyn({ shape: true, sizeControl: 'fade', sizeFade: 10, minSize: 0 }), pen: normPen({}), flow: 1 });
  check(fade(st({ length: 0 })).list[0].size === 20 && near(fade(st({ length: 25 })).list[0].size, 10, 1e-6) && fade(st({ length: 80 })).list[0].size === 0.5, 'fade: full, half after 5 steps (25 px of a 20 px brush), gone after 10');
  const tilt = makeDabber({ dyn: normDyn({ shape: true, sizeControl: 'tilt', minSize: 0, angleControl: 'tilt' }), pen: normPen({}), flow: 1 });
  r = tilt(st({ tilt: { x: 45, y: 0 } })).list[0];
  check(near(r.size, 10, 1e-6) && near(r.angle, 0, 1e-6), `tilt 45°: half size (${r.size}), angle along the tilt`);
  r = tilt(st({ tilt: { x: 0, y: 30 } })).list[0];
  check(near(r.angle, 90, 1e-6) && near(r.size, 20 * (1 - 30 / 90), 1e-6), 'tilt towards y: angle 90°, size by the tilt');
  check(tilt(st({ tilt: null })).list[0].size === 20, 'no tilt (mouse): upright');
  const dir = makeDabber({ dyn: normDyn({ shape: true, angleControl: 'direction' }), pen: normPen({}), flow: 1 });
  check(near(dir(st({ dirX: 0, dirY: 1 })).list[0].angle, 90, 1e-9), 'angle follows the stroke direction');
  // scatter and count
  const sc = makeDabber({ dyn: normDyn({ scatter: true, scatterAmt: 200, count: 4 }), pen: normPen({}), flow: 1 });
  r = sc(st({ dirX: 1, dirY: 0 }));
  check(r.list.length === 4 && r.list.every(d => d.x === 10 && Math.abs(d.y - 10) <= 40) && r.list.some(d => Math.abs(d.y - 10) > 5), 'scatter: 4 marks spread across the stroke only (both axes off)');
  const sc2 = makeDabber({ dyn: normDyn({ scatter: true, scatterAmt: 200, bothAxes: true }), pen: normPen({}), flow: 1 });
  let movedX = 0; for (let k = 0; k < 50; k++) if (sc2(st({ dirX: 1, dirY: 0, random: rand(k + 1) })).list[0].x !== 10) movedX++;
  check(movedX > 40, 'both axes: marks also move along the stroke');
  check(makeDabber({ dyn: normDyn({ scatter: true, scatterAmt: 200, count: 4 }), pen: normPen({}), flow: 1, noScatter: true })(st()).list.length === 1, 'tools that cannot scatter lay one mark');
  // colour dynamics
  const cd = { ...normDyn({ color: true, fgbgJitter: 100 }) };
  let mixes = new Set(); const R2 = rand(4); for (let k = 0; k < 50; k++) mixes.add(dabColor(cd, [255, 0, 0], [0, 0, 255], R2).join());
  check(mixes.size > 30, `colour 1 / colour 2 jitter mixes between the two (${mixes.size} different colours)`);
  const hue = dabColor({ ...normDyn({}), hueJitter: 100 }, [255, 0, 0], [0, 0, 0], () => 0.75);
  check(hue[1] > 200 || hue[2] > 200, `hue jitter turns red to ${hue}`);
  check(dabColor(normDyn({}), [12, 34, 56], [0, 0, 0], () => 0.5).join() === '12,34,56', 'no jitter keeps the colour');
  const once = makeDabber({ dyn: normDyn({ color: true, hueJitter: 100, perTip: false }), pen: normPen({}), flow: 1, color: [255, 0, 0, 255], other: [0, 0, 255, 255] });
  const c1 = once(st()).list[0].color.join(), c2 = once(st({ random: rand(77) })).list[0].color.join();
  check(c1 === c2, 'colour once per stroke when "apply per tip" is off');
  // transfer
  const tr = makeDabber({ dyn: normDyn({ transfer: true, opacityControl: 'pressure', minOpacity: 20, flowJitter: 100, minFlow: 50 }), pen: normPen({}), flow: 1 });
  r = tr(st({ pressure: 0 })).list[0];
  check(near(r.opacity, 0.2, 1e-9) && r.flow >= 0.5 && r.flow <= 1, `transfer: opacity by pressure with 20 % minimum (${r.opacity}), flow jitter above 50 % (${r.flow.toFixed(2)})`);
  check(PRESETS.every(p => p.name && normDyn(p.dyn)) && PRESETS.filter(p => p.tip).every(p => builtinTip(p.tip)), `${PRESETS.length} presets, their tips exist`);
}

section('dynamics on real strokes');
{
  // pressure on size: the line gets wider with the pressure (synthetic pen pressure 0.1 -> 1)
  const T = line({ pressureSize: true }, t => 0.1 + 0.9 * t);
  const w0 = widthAt(T, 25), w1 = widthAt(T, 135);
  check(w0 < w1 * 0.4 && w1 >= 18, `pressure on size: width ${w0} px at light pressure, ${w1} px at full (size 20)`);
  // the soft curve makes light pressure count more
  const pen = normPen({ curve: 'soft' }), dabsSoft = makeDabber({ dyn: null, pen, pressureSize: true, flow: 1 });
  const Ts = line({ dabs: dabsSoft }, t => 0.1 + 0.9 * t);
  check(widthAt(Ts, 25) > w0 + 2, `soft curve: light pressure gives a wider line (${widthAt(Ts, 25)} vs ${w0} px)`);
  // true opacity from pressure: the stroke never covers more than the pressure, however many marks overlap
  const op = makeDabber({ dyn: null, pen: normPen({}), pressureSize: false, pressureOpacity: true, flow: 1 });
  const To = line({ dabs: op, pressureSize: false }, () => 0.4);
  const a = alphaAt(To, 80, 30), Tflow = line({ pressureSize: false, pressureOpacity: true }, () => 0.4), aOld = alphaAt(Tflow, 80, 30);
  check(near(a, 0.4 * 255, 3), `pressure on opacity holds at the pressure (alpha ${a} for pressure .4); the old flow-like effect built up to ${aOld}`);
  // flow from pressure builds up with overlapping marks (less where marks are few)
  const fl = makeDabber({ dyn: null, pen: normPen({ flow: true }), pressureSize: false, flow: 1 });
  const Tf = line({ dabs: fl, pressureSize: false, spacing: 0.5 }, () => 0.3);
  check(alphaAt(Tf, 80, 30) > 0.3 * 255 && alphaAt(Tf, 80, 30) < 250, `pressure on flow builds up: alpha ${alphaAt(Tf, 80, 30)}`);
  // angle and roundness: a flat, turned mark
  const flat = makeDabber({ dyn: normDyn({ roundness: 25, angle: 90 }), pen: normPen({}), pressureSize: false, flow: 1 });
  const T2 = blank(60, 60), s2 = new Stroke({ target: T2, tool: 'paint', brush: 'brush', size: 40, opacity: 1, flow: 1, hardness: 1, color: [0, 0, 0, 255], dabs: flat, noHooks: true });
  s2.add(30, 30, 1); s2.end();
  let wx = 0, wy = 0; for (let k = 0; k < 60; k++) { if (alphaAt(T2, k, 30) > 128) wx++; if (alphaAt(T2, 30, k) > 128) wy++; }
  check(near(wx, 10, 1) && near(wy, 40, 1), `roundness 25 % turned 90°: ${wx} px wide, ${wy} px tall`);
  // colour dynamics paint several colours in one stroke
  const cdab = makeDabber({ dyn: normDyn({ color: true, hueJitter: 100 }), pen: normPen({}), pressureSize: false, flow: 1, color: [255, 0, 0, 255], other: [0, 0, 255, 255] });
  const Tc = line({ dabs: cdab, color: [255, 0, 0, 255], pressureSize: false, spacing: 1.5 });
  const cols = new Set(); for (let x = 10; x < 150; x++) { const o = (30 * 160 + x) * 4; if (Tc.data[o + 3] > 250) cols.add((Tc.data[o] >> 5) + ',' + (Tc.data[o + 1] >> 5) + ',' + (Tc.data[o + 2] >> 5)); }
  check(cols.size >= 4, `colour dynamics: ${cols.size} different colours along one stroke`);
  // with every setting at its default the dab path equals the plain stroke (pressure 1, mouse)
  const def = makeDabber({ dyn: null, pen: normPen({}), pressureSize: true, flow: 1, color: [0, 0, 0, 255] });
  check(fnv(line({ dabs: def }).data) === fnv(line({}).data), 'default dab maker = plain stroke');
}

/* ===================== 3. brush tips ===================== */
section('brush tips');
{
  // a dark disc on white, partly transparent around: the tip is the disc, trimmed, dark = full
  const img = image(50, 40, (x, y) => Math.hypot(x - 30, y - 20) < 8 ? [0, 0, 0, 255] : x < 5 ? [0, 0, 0, 0] : [255, 255, 255, 255]);
  const t = tipFromImage(img);
  check(isTip(t) && t.width <= 17 && t.width >= 15 && t.height >= 15 && t.height <= 17, `tip trimmed to the disc: ${t.width} x ${t.height}`);
  check(t.data[Math.floor(t.height / 2) * t.width + Math.floor(t.width / 2)] === 255 && t.data[0] === 0, 'dark = full paint, white = none');
  check(tipFromImage(image(10, 10, () => [255, 255, 255, 255])) === null && tipFromImage(image(10, 10, () => [0, 0, 0, 0])) === null, 'white or transparent pictures make no tip');
  const grey = tipFromImage(image(4, 4, () => [128, 128, 128, 255]));
  check(near(grey.data[0], 127, 1), 'mid grey paints half');
  const mask = new Uint8Array(50 * 40); for (let p = 0; p < mask.length; p++) mask[p] = (p % 50) >= 30 ? 255 : 0;
  const half = tipFromImage(img, { mask });
  check(half.width <= 9, `a selection mask keeps only the selected part (${half.width} px wide)`);
  const big = tipFromImage(image(1200, 600, (x, y) => (x + y) % 40 < 20 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  check(big.width === 512 && big.height === 256, `big pictures are scaled to 512 px (${big.width} x ${big.height})`);
  // built-in tips are drawn here and are the same every time
  const hashes = BUILTIN_TIPS.map(b => fnv(builtinTip(b.id).data));
  check(BUILTIN_TIPS.every(b => isTip(builtinTip(b.id))) && new Set(hashes).size === BUILTIN_TIPS.length, `${BUILTIN_TIPS.length} built-in tips, all different`);
  const ti = tipImage(builtinTip('star'), [10, 20, 30]);
  check(ti.data[0] === 10 && ti.data.length === builtinTip('star').width * builtinTip('star').height * 4, 'tip picture for thumbnails');
  // a stamp with a tip copies the tip's shape (a star stamped at 64 px)
  const star = builtinTip('star'), T = blank(80, 80);
  const s = new Stroke({ target: T, tool: 'paint', brush: 'brush', size: 64, opacity: 1, flow: 1, color: [0, 0, 0, 255], tip: star, noHooks: true });
  s.add(40, 40, 1); s.end();
  let agree = 0, tot = 0;
  for (let y = 8; y < 72; y++) for (let x = 8; x < 72; x++) { const u = Math.floor((x - 8) / 64 * star.width), v = Math.floor((y - 8) / 64 * star.height); const want = star.data[v * star.width + u] > 128, got = alphaAt(T, x, y) > 128; tot++; if (want === got) agree++; }
  check(agree / tot > 0.97, `stamped star matches the tip: ${(100 * agree / tot).toFixed(1)} % of pixels`);
  // a small stamp uses a smaller copy of the tip (mip level) and still lands in the right place
  const T3 = blank(30, 30), s3 = new Stroke({ target: T3, tool: 'paint', brush: 'brush', size: 12, opacity: 1, flow: 1, color: [0, 0, 0, 255], tip: star, noHooks: true });
  s3.add(15, 15, 1); s3.end();
  let sum = 0, cx = 0, cy = 0; for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) { const a = alphaAt(T3, x, y); sum += a; cx += a * (x + 0.5); cy += a * (y + 0.5); }
  check(near(cx / sum, 15, 0.6) && near(cy / sum, 15.6, 1.2), `small star centred (${(cx / sum).toFixed(2)}, ${(cy / sum).toFixed(2)})`);
  // the eraser takes the tip too
  const T4 = blank(80, 80); T4.data.fill(255);
  const s4 = new Stroke({ target: T4, tool: 'erase', size: 64, opacity: 1, flow: 1, tip: star, noHooks: true });
  s4.add(40, 40, 1); s4.end();
  check(alphaAt(T4, 40, 40) < 10 && alphaAt(T4, 10, 70) === 255, 'the eraser erases in the shape of the tip');
  // the pencil keeps hard pixels with a tip
  const T5 = blank(40, 40), s5 = new Stroke({ target: T5, tool: 'paint', brush: 'pencil', size: 30, color: [0, 0, 0, 255], tip: star, noHooks: true });
  s5.add(20, 20, 1); s5.end();
  let soft = 0; for (let p = 3; p < T5.data.length; p += 4) if (T5.data[p] > 0 && T5.data[p] < 255) soft++;
  check(soft === 0, 'pencil with a tip: hard pixels only');
}

/* ===================== 4. the brushes features in a Paint window ===================== */
section('brushes features in Paint');
{
  globalThis.localStorage = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
  const app = headlessApp([tipsFeature, dynFeature], { w: 120, h: 60 });
  const D = apiOf(app, 'brushes.dynamics'), Tp = apiOf(app, 'brushes.tips');
  check(app.ext.options('brush').length === 2 && app.ext.options('eraser').length === 2 && app.ext.options('pencil').length === 2, 'Tip and Brush settings… in the options of the brush, pencil and eraser');
  const items = (await app.shell.menus.find(m => m[0] === 'Edit')[1]).map(i => i?.label).filter(Boolean);
  const k = items.indexOf('Stroke the selection…');
  check(items.indexOf('Define brush preset…') > k && items.indexOf('Brush settings…') === items.indexOf('Define brush preset…') + 1, 'Edit > Define brush preset… and Brush settings… after Stroke the selection…');
  // with nothing set the hook adds nothing: Paint's strokes stay on the plain path
  check(strokeExtras(D, 'brush', { tool: 'paint', color: [0, 0, 0, 255], pressureSize: true }) === null, 'nothing set: strokes untouched');
  // a mouse stroke through the app is identical with the features loaded
  app.opts.size = 12; app.setTool('brush');
  const pts = Array.from({ length: 25 }, (_, i) => [10 + i * 4, 20 + (i % 5)]);
  await drag(app, pts);
  const withFeatures = fnv(app.doc.layers[0].data);
  const bare = headlessApp([], { w: 120, h: 60 }); bare.opts.size = 12; bare.setTool('brush');
  await drag(bare, pts);
  check(withFeatures === fnv(bare.doc.layers[0].data), 'a brush stroke is the same with and without the brushes features');
  await app.undo();
  // set dynamics through the settings: the stroke changes and is one undo step
  D.settings.set('tool:brush', { scatter: true, scatterAmt: 300, count: 3 });
  const app2 = headlessApp([tipsFeature, dynFeature], { w: 120, h: 60 }); app2.opts.size = 12; app2.setTool('brush');
  await drag(app2, pts);
  check(fnv(app2.doc.layers[0].data) !== withFeatures && app2.history.index === 1, 'scattering set for the brush changes its strokes (one undo step)');
  await app2.undo();
  check(fnv(app2.doc.layers[0].data) === fnv(headlessApp([], { w: 120, h: 60 }).doc.layers[0].data), 'undo takes it back');
  // per tool: the eraser keeps its own settings
  check(!dynActive(normDyn(D.settings.get('tool:eraser'))), 'settings are per tool');
  D.settings.set('tool:brush', {});
  // a tip from a selection (Edit > Define brush preset…), kept for this visit, used by the brush and the eraser
  app2.setTool('brush');
  const L = app2.doc.layers[0];
  for (let y = 20; y < 40; y++) for (let x = 50; x < 70; x++) if (Math.abs(x - 60) + Math.abs(y - 30) < 9) { const o = (y * 120 + x) * 4; L.data[o] = L.data[o + 1] = L.data[o + 2] = 0; }
  const sel = Tp.makeMask(); for (let y = 15; y < 45; y++) for (let x = 45; x < 75; x++) sel.data[y * 120 + x] = 255;
  Tp.setSelection(sel);
  const tip = await app2.ext.run('brushes.define-tip', { name: 'Diamond' });
  check(tip && tip.name === 'Diamond' && tip.width >= 16 && tip.width <= 18 && Tp.settings.get('tool:brush') === tip.id, `Define brush preset from the selection: ${tip?.width} x ${tip?.height}, now the brush's tip`);
  check(app2.notes.some(([t]) => /does not let Paint keep brush tips/.test(t)), 'no storage in this test: a friendly note says the tip lasts this visit');
  app2.deselect?.();
  const W0 = headlessApp([tipsFeature, dynFeature], { w: 120, h: 60 }); // a new window: the user tip comes back from storage (memory here)
  await apiOf(W0, 'brushes.tips').app.ext.run('brushes.set-tip', { tool: 'eraser', tip: 'star' });
  check(apiOf(W0, 'brushes.tips').settings.get('tool:eraser') === 'star', 'the eraser takes a tip too');
  await W0.ext.run('brushes.set-tip', { tool: 'eraser', tip: null });
  // a stroke with the diamond tip leaves diamond marks
  const app3 = headlessApp([tipsFeature, dynFeature], { w: 120, h: 60 }); app3.opts.size = 30;
  await tick(); // user tips load in the background
  app3.setTool('brush');
  await drag(app3, [[60, 30], [60, 30]]);
  const l3 = app3.doc.layers[0], dark = (x, y) => l3.data[(y * 120 + x) * 4] < 128;
  check(dark(60, 30) && dark(60, 18) && !dark(49, 19) && !dark(71, 41), 'a click with the diamond tip stamps a diamond');
  const empty = await app3.ext.run('brushes.define-tip', { name: 'Nothing' });
  check(empty && empty.name === 'Nothing', 'whole picture (no selection) makes a tip from what is drawn');
  const blankApp = headlessApp([tipsFeature, dynFeature], { w: 20, h: 20 });
  check(await blankApp.ext.run('brushes.define-tip', { name: 'x' }) === null && blankApp.notes.some(([t]) => /nothing to make a brush tip from/.test(t)), 'an empty picture: a friendly note, no tip');
  await W0.ext.run('brushes.set-tip', { tool: 'brush', tip: null });
}

/* ===================== 5. content-aware fill ===================== */
section('content-aware fill: error against the true background, seams, sampling, layers, undo');
{
  // quality numbers of a fill res (RGBA) against the true background inside the hole
  const quality = (res, truth, hole, W, H) => {
    let e = 0, k = 0, lf = 0, lk = 0, ls = 0, lt = 0, se = 0, sn = 0, oe = 0, on = 0;
    for (let i = 0; i < W * H; i++) if (hole[i]) { for (let c = 0; c < 3; c++) e += Math.abs(res[i * 4 + c] - truth[i * 4 + c]); k += 3; }
    for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) { // low frequencies: 9 x 9 means; texture: mean |Laplacian|
      const q = y * W + x; if (!hole[q]) continue;
      for (let c = 0; c < 3; c++) { let a = 0, b = 0; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const o = ((y + dy) * W + x + dx) * 4 + c; a += res[o]; b += truth[o]; } lf += Math.abs(a - b) / 81; lk++; }
      const o = q * 4 + 1, lap = (d) => Math.abs(4 * d[o] - d[o - 4] - d[o + 4] - d[o - W * 4] - d[o + W * 4]); ls += lap(res); lt += lap(truth);
    }
    // the seam: the mean step across the hole's edge against the mean step between neighbours just outside it
    const ring = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!hole[y * W + x]) for (let d = 1; d <= 10 && !ring[y * W + x]; d++) if ((x + d < W && hole[y * W + x + d]) || (x - d >= 0 && hole[y * W + x - d]) || (y + d < H && hole[(y + d) * W + x]) || (y - d >= 0 && hole[(y - d) * W + x])) ring[y * W + x] = 1;
    const step = (a, b) => (Math.abs(res[a * 4] - res[b * 4]) + Math.abs(res[a * 4 + 1] - res[b * 4 + 1]) + Math.abs(res[a * 4 + 2] - res[b * 4 + 2])) / 3;
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) { const q = y * W + x; for (const r of [q + 1, q + W]) { if (hole[q] !== hole[r]) { se += step(q, r); sn++; } else if (ring[q] && ring[r]) { oe += step(q, r); on++; } } }
    return { mae: e / k, lowFreq: lf / lk, texture: ls / lt, seam: se / sn / (oe / on) };
  };
  const fmt = m => `error ${m.mae.toFixed(1)}, low-frequency error ${m.lowFreq.toFixed(1)}, texture ${(m.texture * 100).toFixed(0)} % of the truth, seam ${m.seam.toFixed(2)}`;
  // a photo-like picture: sky, hills, grass lit from the left; a red ball on a stick crossing the hill line is removed
  const W = 320, H = 200, n = valueNoise(5), n2 = valueNoise(9), hill = x => 80 + 14 * Math.sin(x / 37) + 8 * n2(x / 20, 0.5, 3);
  const truthF = (x, y) => { const hy = hill(x); if (y < hy) { const t = y / hy; return [120 + 60 * t, 165 + 40 * t, 235 + 10 * t]; } const v = n(x / 3.5, y / 3.5, 4), l = 0.75 + 0.45 * (1 - x / W), d = 0.85 + 0.15 * (y - hy) / (H - hy); return [(55 + 70 * v) * l * d, (105 + 80 * v) * l * d, (30 + 40 * v) * l * d]; };
  const ball = (x, y) => Math.hypot(x - 170, y - 120) < 26 || (Math.abs(x - 170) < 4 && y > 60 && y < 120);
  const truth = image(W, H, truthF), photo = image(W, H, (x, y) => ball(x, y) ? [200 + 30 * n(x / 5, y / 5), 30, 35] : truthF(x, y));
  const app = headlessApp([cafFeature], { w: W, h: H }); setLayerImage(app, photo);
  const P = apiOf(app, 'retouch.content-aware'), sel = P.makeMask();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let on = false; for (let dy = -4; dy <= 4 && !on; dy++) for (let dx = -4; dx <= 4 && !on; dx++) if (dx * dx + dy * dy <= 16 && ball(x + dx, y + dy)) on = true; if (on) sel.data[y * W + x] = 255; }
  const hole = sel.data.map(v => v ? 1 : 0);
  // menus: Edit > Content-aware fill… after Stroke the selection…, only with a selection
  const edit = (await app.shell.menus.find(m => m[0] === 'Edit')[1]).filter(Boolean), item = edit.find(i => i.label === 'Content-aware fill…');
  check(edit.map(i => i.label).indexOf('Content-aware fill…') === edit.map(i => i.label).indexOf('Stroke the selection…') + 1, 'Edit > Content-aware fill… right after Stroke the selection…');
  check(item?.disabled?.() === true, 'greyed out without a selection');
  check(await app.ext.run('retouch.fill', {}) === null && app.notes.some(([t]) => /Select the area to fill first/.test(t)), 'no selection: a friendly note');
  P.setSelection(sel);
  check(item?.disabled?.() === false, 'available with a selection');
  const h0 = app.history.index, lastStep = () => app.history.names()[app.history.index - 1];
  // the command: one undo step, only the selection changes, measured against the true background
  const t0 = performance.now();
  const filled = await app.ext.run('retouch.fill', { seed: 7 });
  const ms = performance.now() - t0, L = app.doc.layers[0], res = L.data;
  check(!!filled && app.history.index === h0 + 1 && lastStep() === 'Content-aware fill', `retouch.fill fills the selection as one undo step "Content-aware fill" (${ms.toFixed(0)} ms, 320 x 200)`);
  let outside = 0, red = 0; for (let i = 0; i < W * H; i++) { if (!hole[i]) { for (let c = 0; c < 4; c++) if (res[i * 4 + c] !== photo.data[i * 4 + c]) { outside++; break; } } else if (res[i * 4] > 150 && res[i * 4 + 1] < 90) red++; }
  check(outside === 0, 'pixels outside the selection are untouched');
  check(red === 0, 'nothing of the red ball is left');
  const q1 = quality(res, truth.data, hole, W, H);
  console.log('  photo-like fill:', fmt(q1));
  check(q1.mae < 11 && q1.lowFreq < 7, `close to the true background: ${fmt(q1)}`);
  check(q1.seam < 1.25, `no visible seam: the step across the selection's edge is ${q1.seam.toFixed(2)} x the usual step beside it`);
  check(q1.texture > 0.6 && q1.texture < 1.4, `texture, not a smear: ${(q1.texture * 100).toFixed(0)} % of the true texture`);
  // the hill line continues through the hole (first grass row per column within 3 px of the truth)
  let off = 0, cols = 0; for (let x = 150; x <= 190; x++) { if (!hole[70 * W + x] && !hole[90 * W + x]) continue; const top = d => { for (let y = 40; y < H; y++) { const o = (y * W + x) * 4; if (d[o + 1] > d[o + 2]) return y; } return H; }; off += Math.abs(top(res) - top(truth.data)); cols++; }
  check(cols > 0 && off / cols <= 3, `the hill line goes on through the filled part (${(off / cols).toFixed(1)} px from the truth on average)`);
  // a smooth fill (membrane) has no texture: the fill is measured to be better than that baseline where it matters
  const v = new Float32Array(W * H * 3); for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) v[i * 3 + c] = photo.data[i * 4 + c];
  membrane(W, H, hole, v, 3); const smooth = new Uint8ClampedArray(photo.data); for (let i = 0; i < W * H; i++) if (hole[i]) for (let c = 0; c < 3; c++) smooth[i * 4 + c] = v[i * 3 + c];
  const q0 = quality(smooth, truth.data, hole, W, H);
  check(q0.texture < 0.3 && q1.texture > 2 * q0.texture, `a smooth fill would lose the grass (texture ${(q0.texture * 100).toFixed(0)} %), this one keeps it`);
  await app.undo();
  check(L.data.every((x, i) => x === photo.data[i]), 'undo gives back the picture exactly');
  // the same seed gives the same fill; colour adaptation off works too
  const ctx = prepare(P), job = plan(ctx, 'auto');
  check(job.r.w < W && job.count > 64, `Auto samples a band around the selection (${job.r.w} x ${job.r.h}, band ${ctx.band} px)`);
  const a1 = await fillRun(P, job, { seed: 3 }), a2 = await fillRun(P, job, { seed: 3 });
  check(a1.data.every((x, i) => x === a2.data[i]), 'the same picture and seed give the same fill');
  const plainFill = await fillRun(P, job, { seed: 3, adapt: false });
  const put = img => { const o = new Uint8ClampedArray(photo.data); for (let y = 0; y < job.r.h; y++) for (let x = 0; x < job.r.w; x++) { const q = (job.r.y + y) * W + job.r.x + x; if (hole[q]) for (let c = 0; c < 4; c++) o[q * 4 + c] = img.data[(y * job.r.w + x) * 4 + c]; } return o; };
  const qa = quality(put(a1), truth.data, hole, W, H), qp = quality(put(plainFill), truth.data, hole, W, H);
  check(qa.seam <= qp.seam, `colour adaptation on: seam ${qa.seam.toFixed(2)}, off: ${qp.seam.toFixed(2)}`);
  // the whole picture as the sampling area
  const all = plan(ctx, 'all');
  check(all.r.w === W && all.r.h === H && all.count === W * H - ctx.holes, 'The whole picture: every pixel outside the selection may be copied');
  // custom: only the sky may be copied, so the fill has no grass at all
  const sky = ctx.auto.map((_, p) => { const x = p % ctx.A.w, y = (p - x) / ctx.A.w; return y + ctx.A.y < 40 && !ctx.hole[p] ? 1 : 0; });
  const custom = plan(ctx, 'custom', sky), cf = await fillRun(P, custom, { seed: 3 });
  let grass = 0; for (let y = 0; y < custom.r.h; y++) for (let x = 0; x < custom.r.w; x++) { const o = (y * custom.r.w + x) * 4; if (custom.hole[y * custom.r.w + x] && cf.data[o + 1] > cf.data[o + 2]) grass++; }
  check(grass === 0, 'Custom sampling area: only the painted area is copied from (sky only: no grass in the fill)');
  // Cancel: nothing changes
  const ac = new AbortController(); ac.abort();
  let aborted = false; try { await fillRun(P, job, { signal: ac.signal }); } catch (e) { aborted = e?.name === 'AbortError'; }
  check(aborted && app.history.index === h0 && L.data.every((x, i) => x === photo.data[i]), 'Cancel stops the fill and leaves the picture unchanged');
  // output to a new layer: the old layer stays, the new one holds the fill inside the selection only
  await app.ext.run('retouch.fill', { output: 'new', seed: 7 });
  const NL = app.doc.layers[1];
  check(app.doc.layers.length === 2 && NL?.name === 'Content-aware fill' && app.history.index === h0 + 1 && L.data.every((x, i) => x === photo.data[i]), 'Output to a new layer: one step, the picture layer untouched');
  let inA = 0, outA = 0; for (let y = 0; y < NL.height; y++) for (let x = 0; x < NL.width; x++) { const q = (y + NL.y) * W + x + NL.x, a = NL.data[(y * NL.width + x) * 4 + 3]; if (hole[q]) inA += a === 255; else outA += a !== 0; }
  check(inA === ctx.holes && outA === 0, 'the new layer is opaque where the selection was and clear elsewhere');
  await app.undo();
  // sample all layers: an empty layer on top takes the fill of the picture as seen
  P.setActive(0); await P.step('New layer', () => P.addLayer(P.createLayer(W, H, { name: 'Empty' })));
  await app.ext.run('retouch.fill', { allLayers: true, seed: 7 });
  const top = app.doc.layers[1]; let filledTop = 0, clearTop = 0;
  for (let i = 0; i < W * H; i++) { const a = top.data[i * 4 + 3]; if (hole[i]) filledTop += a === 255; else clearTop += a === 0; }
  check(filledTop === ctx.holes && clearTop === W * H - ctx.holes && L.data.every((x, i) => x === photo.data[i]), 'Sample all layers fills an empty layer from the picture below it');
  await app.undo(); await app.undo();
  // the window: small selections preview at once; OK fills as one step
  await item.run(P);
  const dlg = app.dialogs.at(-1);
  check(!!dlg && /Content-aware fill/.test(dlg.attrs['aria-label'] || ''), 'Edit > Content-aware fill… opens its window');
  const texts = walk(dlg).map(e => e.textContent).filter(Boolean);
  check(['Sampling area', 'Colour adaptation', 'Sample all layers', 'Output to', 'Preview', 'OK', 'Cancel'].every(t => texts.includes(t)), 'the window has sampling area, colour adaptation, sample all layers, output, Preview, OK and Cancel');
  const ok = walk(dlg).find(e => e.tagName === 'BUTTON' && e.textContent === 'OK');
  ok.click(); for (let i = 0; i < 200 && app.history.index < h0 + 1; i++) await tick(10);
  check(app.history.index === h0 + 1 && lastStep() === 'Content-aware fill' && dlg.open === false, 'OK fills the selection (one step) and closes the window');
  await app.undo();
  // Cancel in the window changes nothing
  await item.run(P); const dlg2 = app.dialogs.at(-1);
  walk(dlg2).find(e => e.tagName === 'BUTTON' && e.textContent === 'Cancel').click(); await tick(20);
  check(app.history.index === h0 && L.data.every((x, i) => x === photo.data[i]), 'Cancel in the window leaves the picture as it was');
  // the whole picture selected: nothing to fill from
  const everything = P.makeMask(W, H, 255); P.setSelection(everything);
  check(await app.ext.run('retouch.fill', {}) === null && app.notes.some(([t]) => /nothing around it to fill from/.test(t)), 'everything selected: a friendly note');
}
{
  // textures: periodic bricks (structure must line up) and a strong brightness gradient (colour adaptation)
  const W = 220, H = 120, n2 = valueNoise(7), n = valueNoise(3);
  const scenes = [
    ['bricks', (x, y) => { const row = Math.floor(y / 14), bx = (x + (row % 2 ? 15 : 0)) % 30, by = y % 14, v = n2(x / 3, y / 3, 2); return bx < 2 || by < 2 ? [200 + 20 * v, 195 + 20 * v, 185 + 20 * v] : [150 + 40 * v, 60 + 25 * v, 45 + 20 * v]; }, (x, y) => Math.hypot(x - 110, (y - 60) * 1.3) < 26, 9],
    ['light from the left', (x, y) => { const v = n(x / 4, y / 4, 3), l = 0.35 + 0.65 * x / W; return [(120 + 90 * v) * l, (150 + 80 * v) * l, (200 + 50 * v) * l]; }, (x, y) => Math.abs(x - 110) < 22, 10],
  ];
  for (const [name, f, inHole, limit] of scenes) {
    const truth = image(W, H, f), hole = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inHole(x, y)) hole[y * W + x] = 1;
    const src = new Uint8ClampedArray(truth.data); for (let i = 0; i < W * H; i++) if (hole[i]) { src[i * 4] = 255; src[i * 4 + 1] = 0; src[i * 4 + 2] = 0; }
    const plainRes = inpaint(src, W, H, hole, { seed: 2 }), res = inpaint(src, W, H, hole, { seed: 2, adapt: true });
    let e = 0, ep = 0, k = 0; for (let i = 0; i < W * H; i++) if (hole[i]) for (let c = 0; c < 3; c++) { e += Math.abs(res[i * 4 + c] - truth.data[i * 4 + c]); ep += Math.abs(plainRes[i * 4 + c] - truth.data[i * 4 + c]); k++; }
    check(e / k < limit, `${name}: error against the truth ${(e / k).toFixed(1)} (without colour adaptation ${(ep / k).toFixed(1)})`);
    if (name !== 'bricks') check(e / k < ep / k - 2, `${name}: colour adaptation removes the brightness step (error ${(ep / k).toFixed(1)} -> ${(e / k).toFixed(1)})`);
    if (name === 'bricks') check(inpaint(src, W, H, hole, { seed: 99, adapt: true }).every((x, i) => x === res[i]), 'bricks: nothing random: another seed gives the very same fill');
  }
  // transparency: a hole over the edge of a see-through layer keeps the edge
  const T = image(160, 100, (x, y) => x < 80 ? [90 + 60 * n(x / 4, y / 4), 120, 60, 255] : [0, 0, 0, 0]);
  const th = new Uint8Array(160 * 100); for (let y = 30; y < 70; y++) for (let x = 60; x < 100; x++) th[y * 160 + x] = 1;
  const tr = inpaint(T.data, 160, 100, th, { seed: 2, adapt: true });
  let la = 0, ln = 0, ra = 0, rn = 0; for (let y = 30; y < 70; y++) { for (let x = 60; x < 76; x++) { la += tr[(y * 160 + x) * 4 + 3]; ln++; } for (let x = 84; x < 100; x++) { ra += tr[(y * 160 + x) * 4 + 3]; rn++; } }
  check(la / ln > 200 && ra / rn < 55, `see-through layer: the fill stays opaque on the opaque side (alpha ${(la / ln).toFixed(0)}) and clear on the clear side (${(ra / rn).toFixed(0)})`);
  // a hole over nearly the whole picture (known only along the top and left edges): filled from those edges, not black
  {
    const W2 = 120, H2 = 100, B = image(W2, H2, (x, y) => { const v = n(x / 4, y / 4, 3); return [90 + 90 * v, 120 + 60 * v, 70 + 40 * v]; }), bh = new Uint8Array(W2 * H2);
    for (let y = 10; y < H2; y++) for (let x = 12; x < W2; x++) bh[y * W2 + x] = 1;
    const out = inpaint(B.data, W2, H2, bh, { adapt: true });
    let e = 0, k = 0, dark = 0; for (let i = 0; i < W2 * H2; i++) if (bh[i]) { for (let c = 0; c < 3; c++) e += Math.abs(out[i * 4 + c] - B.data[i * 4 + c]); k += 3; if (out[i * 4] + out[i * 4 + 1] + out[i * 4 + 2] < 60) dark++; }
    check(dark === 0 && e / k < 20, `a hole over 90 % of the picture is filled from its edges (error ${(e / k).toFixed(1)}, ${dark} black pixels)`);
  }
  // the soft edge of a selection mixes the fill in
  const before = image(2, 1, () => [200, 0, 0, 255]), after = image(2, 1, () => [0, 200, 0, 255]), m = mixed(before, after, Uint8Array.from([0, 128]));
  check(m.data[0] === 200 && near(m.data[4], 100, 1) && near(m.data[5], 100, 1), 'a soft selection edge mixes the fill in (half selected: half the fill)');
  // the automatic band grows with the hole; big pictures: the part around the selection
  check(autoBand(5) === 39 && autoBand(100) === 324 && autoBand(1000) === 400, 'Auto band: 39 px for a small hole, 324 px for a 200 px wide one, at most 400 px');
  const big = aroundBox({ x: 5000, y: 3000, w: 400, h: 300 }, 12000, 8000);
  check(big.w * big.h <= 4e6 && big.x <= 5000 && big.x + big.w >= 5400 && big.y <= 3000 && big.y + big.h >= 3300, `a 96 MP picture: the fill works on ${big.w} x ${big.h} around the selection`);
  // speed: a 450 x 400 picture with a 150 x 100 hole
  const S = image(450, 400, (x, y) => { const v = n(x / 5, y / 5, 4); return [80 + 100 * v, 110 + 80 * v, 70 + 50 * v]; }), sh = new Uint8Array(450 * 400);
  for (let y = 150; y < 250; y++) for (let x = 150; x < 300; x++) sh[y * 450 + x] = 1;
  const ts = performance.now(); let progressed = 0; inpaint(S.data, 450, 400, sh, { adapt: true, progress: () => progressed++ }); const tsp = performance.now() - ts;
  check(tsp < 8000 && progressed > 5, `speed: 450 x 400 with a 150 x 100 hole in ${tsp.toFixed(0)} ms (${progressed} progress updates)`);
  // the nearest-patch search: the k-d tree's exact search finds the same nearest points as comparing with every point
  {
    let sd = 5; const rnd = () => ((sd = (sd * 1103515245 + 12345) >>> 0) / 4294967296);
    const np = 1500, d = 8, pts = new Float32Array(np * d); for (let i = 0; i < np * d; i++) pts[i] = (rnd() - 0.5) * 100 * (1 + (i % d));
    const tree = new KdTree(pts, np, d), oi = new Int32Array(4), od = new Float64Array(4); let same = 0;
    for (let t = 0; t < 100; t++) {
      const q = Float32Array.from({ length: d }, (_, j) => (rnd() - 0.5) * 120 * (1 + j)), all = [];
      for (let i = 0; i < np; i++) { let e = 0; for (let j = 0; j < d; j++) e += (q[j] - pts[i * d + j]) ** 2; all.push(e); }
      all.sort((x, y) => x - y);
      tree.query(q, 0, 4, 1, Infinity, oi, od);
      if ([0, 1, 2, 3].every(c => Math.abs(od[c] - all[c]) <= 1e-6 * (1 + all[c]))) same++;
    }
    check(same === 100, `k-d tree: the exact search finds the true 4 nearest points (${same}/100 queries)`);
  }
  // the worker answers with progress and the filled picture
  const msgs = []; workerSelf.postMessage = m => msgs.push(m); globalThis.self = workerSelf;
  await import('./visual-viewers/paint/ext/retouch/inpaint-worker.mjs?v=ce362d5a');
  const small = image(60, 40, (x, y) => [100 + 50 * n(x / 3, y / 3), 120, 80]), smallHole = new Uint8Array(60 * 40); for (let y = 15; y < 25; y++) for (let x = 25; x < 35; x++) smallHole[y * 60 + x] = 1;
  globalThis.self.onmessage({ data: { n: 4, img: small.data, w: 60, h: 40, hole: smallHole, adapt: true } });
  delete globalThis.self;
  check(msgs[0]?.ready === true && msgs.some(m => m.n === 4 && m.progress > 0) && msgs.at(-1)?.n === 4 && msgs.at(-1)?.img?.length === 60 * 40 * 4, 'the worker says ready, sends progress, then the filled picture');
  // seamless cloning (used by the patch tool): a copied patch takes on the brightness around it
  const dst = image(40, 40, () => [100, 100, 100, 255]), srcImg = image(40, 40, (x, y) => [180 + (x % 2) * 10, 180, 180, 255]), reg = new Uint8Array(1600); for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) reg[y * 40 + x] = 255;
  const sc = seamlessClone(dst.data, srcImg.data, reg, 40, 40);
  check(near(sc[(20 * 40 + 20) * 4 + 1], 100, 3) && Math.abs(sc[(20 * 40 + 20) * 4] - sc[(20 * 40 + 21) * 4]) >= 8, 'seamless cloning: brightness from around the region, detail from the copied pixels');
}

/* ===================== 6. the patch tool ===================== */
section('patch tool: Source and Destination, seamless blending, lasso, undo');
{
  const W = 240, H = 160, n = valueNoise(4);
  const truthF = (x, y) => { const v = n(x / 3, y / 3, 4), l = 0.6 + 0.5 * x / W; return [(170 + 50 * v) * l, (130 + 45 * v) * l, (110 + 40 * v) * l]; }; // skin-like, lit from the right
  const spot = (x, y) => Math.hypot(x - 90, y - 80) < 14;
  const truth = image(W, H, truthF), photo = image(W, H, (x, y) => spot(x, y) ? [70, 40, 35] : truthF(x, y));
  const app = headlessApp([patchFeature], { w: W, h: H }); setLayerImage(app, photo);
  const P = apiOf(app, 'retouch.patch'), L = app.doc.layers[0];
  const tools = app.ext.toolSpecs.map(t => t.id);
  check(tools.includes('patch') && app.ext.options('patch').length >= 2, 'the Patch tool is in the toolbox with Patch (Source/Destination) and Diffusion');
  // a lasso with the patch tool draws the selection; a click outside deselects
  app.setTool('patch');
  await drag(app, [[71, 61], [109, 61], [109, 99], [71, 99], [71, 62]]);
  const sb = P.selectionBounds();
  check(!!sb && near(sb.x, 71, 2) && near(sb.w, 38, 3) && near(sb.h, 38, 3) && app.history.names().at(-1) === 'Select', `dragging outside a selection draws one (${sb?.w} x ${sb?.h} at ${sb?.x}, ${sb?.y})`);
  await drag(app, [[200, 20], [200, 20]]);
  check(!P.selection && app.history.names().at(-1) === 'Deselect', 'a click outside the selection deselects');
  // Source: drag the selection onto a good area; the spot goes, the light of the place stays
  const sel = P.makeMask(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - 90, y - 80) < 19) sel.data[y * W + x] = 255;
  P.setSelection(sel); const h0 = app.history.index;
  await drag(app, [[90, 80], [90, 80]]);
  check(app.history.index === h0, 'a click inside the selection without dragging changes nothing');
  const t0 = performance.now();
  await drag(app, [[90, 80], [120, 80], [150, 80]]);
  const ms = performance.now() - t0, res = L.data;
  check(app.history.index === h0 + 1 && app.history.names().at(-1) === 'Patch', `Source: one undo step "Patch" (${ms.toFixed(0)} ms)`);
  const raw = new Uint8ClampedArray(photo.data); for (let i = 0; i < W * H; i++) if (sel.data[i]) for (let c = 0; c < 3; c++) raw[i * 4 + c] = photo.data[(i + 60) * 4 + c];
  const err = d => { let e = 0, k = 0, lf = 0, lk = 0; for (let i = 0; i < W * H; i++) if (sel.data[i]) { for (let c = 0; c < 3; c++) e += Math.abs(d[i * 4 + c] - truth.data[i * 4 + c]); k += 3; } for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) { if (!sel.data[y * W + x]) continue; let a = 0, b = 0; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const o = ((y + dy) * W + x + dx) * 4 + 1; a += d[o]; b += truth.data[o]; } lf += Math.abs(a - b) / 81; lk++; } return [e / k, lf / lk]; };
  const [e1, lf1] = err(res), [e0, lf0] = err(raw);
  let dark = 0; for (let i = 0; i < W * H; i++) if (sel.data[i] && res[i * 4] < 110) dark++;
  check(dark === 0, 'the dark spot is gone');
  check(e1 < 9 && lf1 < 5 && lf0 > 10, `the patch takes the brightness of its place: error ${e1.toFixed(1)} (low frequencies ${lf1.toFixed(1)}) against the true skin; a plain copy would be ${e0.toFixed(1)} (${lf0.toFixed(1)})`);
  let far = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (sel.data[i]) continue; let nearSel = false; for (let dy = -13; dy <= 13 && !nearSel; dy++) for (let dx = -13; dx <= 13 && !nearSel; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && sel.data[Y * W + X]) nearSel = true; } if (!nearSel && (res[i * 4] !== photo.data[i * 4] || res[i * 4 + 3] !== 255)) far++; }
  check(far === 0, 'pixels more than the soft edge (12 px at Diffusion 5) away from the selection are untouched');
  check(P.selectionBounds()?.x === 72 && P.selectionBounds()?.y === 62, 'Source: the selection stays where it was');
  await app.undo();
  check(L.data.every((v, i) => v === photo.data[i]), 'undo gives back the picture exactly');
  // Source drags are kept inside the picture: nothing transparent comes in
  await drag(app, [[90, 80], [400, 300]]);
  let clear = 0; for (let p = 3; p < L.data.length; p += 4) if (L.data[p] !== 255) clear++;
  check(app.history.names().at(-1) === 'Patch' && clear === 0, 'dragging past the edge copies from the nearest place inside the picture (nothing transparent)');
  await app.undo();
  // Destination: a ring inside the selection is copied 80 px to the right, the selection goes with it
  const ringF = (x, y) => { const r = Math.hypot(x - 60, y - 60); return r > 6 && r < 10 ? [20, 20, 160] : truthF(x, y); };
  const ringPic = image(W, H, ringF); setLayerImage(app, ringPic);
  const s2 = P.makeMask(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - 60, y - 60) < 14) s2.data[y * W + x] = 255;
  P.setSelection(s2); P.settings.set('mode', 'destination');
  await drag(app, [[60, 60], [100, 60], [140, 60]]);
  let blue = 0; for (let y = 45; y < 76; y++) for (let x = 125; x < 156; x++) { const o = (y * W + x) * 4; if (L.data[o + 2] > L.data[o] + 60) blue++; }
  let ringAt = 0; for (let y = 45; y < 76; y++) for (let x = 45; x < 76; x++) { const o = (y * W + x) * 4; if (L.data[o + 2] > L.data[o] + 60) ringAt++; }
  const nb = P.selectionBounds();
  check(app.history.names().at(-1) === 'Patch' && blue > 150 && ringAt > 150, `Destination: the ring is copied (${blue} blue pixels there) and the original stays (${ringAt})`);
  check(nb && near(nb.x, 46 + 80, 2), `Destination: the selection moves with the copy (now at x ${nb?.x})`);
  await app.undo();
  check(L.data.every((v, i) => v === ringPic.data[i]) && near(P.selectionBounds().x, 46, 2), 'undo puts back the picture and the selection');
  P.settings.set('mode', 'source');
  // a locked layer is refused
  L.locked = true; const hL = app.history.index;
  await drag(app, [[60, 60], [100, 60]]);
  check(app.history.index === hL, 'a locked layer is left alone');
  L.locked = false;
  // a big area blends through the background job (the worker, or the page when there is none)
  const BW = 700, BH = 600, big = image(BW, BH, (x, y) => { const v = n(x / 4, y / 4, 3), l = 0.6 + 0.4 * y / BH; return [(150 + 60 * v) * l, (120 + 50 * v) * l, (90 + 40 * v) * l]; });
  const app2 = headlessApp([patchFeature], { w: BW, h: BH }); setLayerImage(app2, big);
  const P2 = apiOf(app2, 'retouch.patch'), s3 = P2.makeMask(); for (let y = 40; y < 340; y++) for (let x = 40; x < 640; x++) s3.data[y * BW + x] = 255;
  P2.setSelection(s3); app2.setTool('patch');
  const tb = performance.now(); await drag(app2, [[300, 200], [300, 300], [300, 450]]); const tbig = performance.now() - tb;
  check(app2.history.names().at(-1) === 'Patch', `a 600 x 300 patch blends as a background job (${tbig.toFixed(0)} ms)`);
  // the worker's clone job
  const msgs = []; workerSelf.postMessage = m => msgs.push(m); globalThis.self = workerSelf;
  const dst = image(30, 30, () => [100, 100, 100, 255]), srcI = image(30, 30, (x) => [200 + (x % 2) * 20, 200, 200, 255]), reg = new Uint8Array(900); for (let y = 8; y < 22; y++) for (let x = 8; x < 22; x++) reg[y * 30 + x] = 255;
  workerSelf.onmessage({ data: { n: 9, op: 'clone', dst: dst.data, src: srcI.data, region: reg, w: 30, h: 30, soft: 0 } });
  delete globalThis.self;
  const wimg = msgs.at(-1)?.img;
  check(msgs.at(-1)?.n === 9 && wimg && near(wimg[(15 * 30 + 15) * 4 + 1], 100, 3), 'the worker blends a patch for big areas');
  // pieces of the outline (drawn while dragging) follow the selection's edge
  const sq = P.makeMask(); for (let y = 10; y < 20; y++) for (let x = 10; x < 30; x++) sq.data[y * W + x] = 255;
  const segs = outline(sq, { x: 10, y: 10, w: 20, h: 10 }), len = segs.reduce((a, [x0, y0, x1, y1]) => a + Math.abs(x1 - x0) + Math.abs(y1 - y0), 0);
  check(len === 60, `the dragged outline follows the selection's edge (length ${len} for a 20 x 10 box)`);
  check(patchPixels(image(4, 4, () => [10, 10, 10, 255]), image(4, 4, () => [10, 10, 10, 255]), new Uint8Array(16), 4, 4).data[0] === 10, 'an empty region changes nothing');
}

process.exit(check.done() ? 1 : 0);
