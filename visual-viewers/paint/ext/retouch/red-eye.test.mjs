// Node test of the red eye tool and the Red-eye removal effect (ext/retouch/red-eye.mjs) on a synthetic face: skin with mild
// noise, two eyes (white, brown iris, red pupil with a small white catchlight off-centre), a red shirt along the bottom, a
// red square badge, a red L-shaped patch and red lips. Pure functions with measured numbers, then the tool and the effect
// in a Paint window without a browser (one undo step, undo/redo, selection, locked layer, messages).
// Run: node visual-viewers/paint/ext/retouch/red-eye.test.mjs
import feature, { redness, findPupil, findPupilInBox, findRedEyes, pupilMask, fixPupil } from './red-eye.mjs?v=8879ec42';
import { headlessApp, apiOf, drag, counter, image, valueNoise, rand, setLayerImage, tick, createLayer } from './testkit.mjs?v=8fcd655a';
import { effectList, applyEffect } from '../../paint-effects.mjs?v=c1786244';
import { makeMask } from '../../paint-mask.mjs?v=f048b3f6';

const check = counter('red eye');
const t0 = Date.now();
const f2 = v => Number(v).toFixed(2), f1 = v => Number(v).toFixed(1);

/* ---------- the synthetic face ---------- */
const W = 200, H = 150, PR = 5, IR = 9, CL = { dx: 1.6, dy: -1.6, r: 1.6 };
const EYES = [{ cx: 60.5, cy: 55.5 }, { cx: 140.5, cy: 55.5 }];
const COL = { skin: [225, 180, 150], sclera: [236, 230, 226], iris: [112, 72, 46], pupil: [196, 34, 42], rim: [150, 28, 30], catch: [252, 248, 246], shirt: [205, 28, 36], badge: [210, 30, 40], blob: [200, 32, 38], lips: [196, 92, 98] };
const SHIRT = (x, y) => y >= 128 && x >= 30 && x < 170, BADGE = (x, y) => x >= 160 && x < 172 && y >= 96 && y < 108;
const BLOB = (x, y) => (x >= 18 && x < 36 && y >= 100 && y < 105) || (x >= 18 && x < 23 && y >= 85 && y < 105);
const LIPS = (x, y) => ((x - 100) / 20) ** 2 + ((y - 104) / 6) ** 2 <= 1;
function colourAt(x, y) {
  if (SHIRT(x, y)) return COL.shirt;
  if (BADGE(x, y)) return COL.badge;
  if (BLOB(x, y)) return COL.blob;
  if (LIPS(x, y)) return COL.lips;
  for (const e of EYES) {
    const dx = x - e.cx, dy = y - e.cy, dd = Math.hypot(dx, dy);
    if (Math.hypot(dx - CL.dx, dy - CL.dy) <= CL.r) return COL.catch;
    if (dd <= PR) return dd > PR - 1.2 ? COL.rim : COL.pupil;
    if (dd <= IR) return COL.iris;
    if ((dx / 19) ** 2 + (dy / 9) ** 2 <= 1) return COL.sclera;
  }
  return COL.skin;
}
// 4 x 4 samples per pixel (smooth edges, as in a photo), then mild noise (smooth plus grain)
function face(seed = 5) {
  const nz = valueNoise(seed), rnd = rand(seed);
  return image(W, H, (x, y) => {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) { const c = colourAt(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4); r += c[0]; g += c[1]; b += c[2]; }
    const n = (nz(x / 9, y / 9) - 0.5) * 10;
    return [r / 16 + n + (rnd() - 0.5) * 6, g / 16 + n + (rnd() - 0.5) * 6, b / 16 + n + (rnd() - 0.5) * 6];
  });
}
const FACE = face();

/* ---------- measuring ---------- */
const lum = (d, o) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
const red = (d, o) => redness(d[o], d[o + 1], d[o + 2]);
const dEye = (x, y, e) => Math.hypot(x + 0.5 - e.cx, y + 0.5 - e.cy), dCatch = (x, y, e) => Math.hypot(x + 0.5 - e.cx - CL.dx, y + 0.5 - e.cy - CL.dy);
const inPupil = e => (x, y) => dEye(x, y, e) <= PR - 0.8 && dCatch(x, y, e) > CL.r + 0.8; // the red of the pupil, without its edge
const inCatch = e => (x, y) => dCatch(x, y, e) <= CL.r - 0.75;                         // pixels wholly in the catchlight
const outside = (...es) => (x, y) => es.every(e => dEye(x, y, e) > PR + 2);              // beyond a 2 px band around the pupils
const near = (f, m = 3) => (x, y) => { for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) if (f(x + i + 0.5, y + j + 0.5)) return true; return false; };
function mean(img, pred, f) { let s = 0, n = 0; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (pred(x, y)) { s += f(img.data, (y * img.width + x) * 4); n++; } return n ? s / n : NaN; }
function minOf(img, pred, f) { let m = Infinity; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (pred(x, y)) m = Math.min(m, f(img.data, (y * img.width + x) * 4)); return m; }
function maxDiff(a, b, pred = () => true) { let m = 0; for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) if (pred(x, y)) for (let c = 0; c < 4; c++) { const o = (y * a.width + x) * 4 + c; m = Math.max(m, Math.abs(a.data[o] - b.data[o])); } return m; }
const layerImg = (app, li = 0) => { const l = app.doc.layers[li]; return { width: l.width, height: l.height, data: new Uint8ClampedArray(l.data) }; };
const note = app => app.notes.at(-1)?.[0] || '';
async function until(cond, ms = 3000) { const end = Date.now() + ms; while (!cond() && Date.now() < end) await tick(2); return cond(); }
const P0 = inPupil(EYES[0]), P1 = inPupil(EYES[1]);
const RED0 = mean(FACE, P0, red), LUM0 = mean(FACE, P0, lum);

/* ===================== pure functions ===================== */
{
  const sk = redness(...COL.skin), ir = redness(...COL.iris), li = redness(...COL.lips), pu = redness(...COL.pupil);
  check(sk < 0.2 && ir < 0.3 && li > 0.4 && li < 0.55 && pu > 0.7, `redness: skin ${f2(sk)}, brown iris ${f2(ir)}, lips ${f2(li)}, red pupil ${f2(pu)}`);
  check(redness(250, 245, 245) < 0.05 && redness(128, 128, 128) === 0 && redness(0, 0, 0) === 0 && redness(40, 180, 60) === 0, 'redness: white, grey, black and green are 0');
  check(redness(220, 90, 40) < redness(220, 60, 60) && redness(40, 5, 5) < redness(120, 15, 15), 'redness: orange counts less than red, dark red less than red');
  let skinMax = 0; for (let y = 0; y < 30; y++) for (let x = 0; x < W; x++) skinMax = Math.max(skinMax, red(FACE.data, (y * W + x) * 4));
  check(skinMax < 0.3 && RED0 > 0.7, `noisy picture: skin at most ${f2(skinMax)}, pupil ${f2(RED0)} on average`);
}
{ // a click
  const s = findPupil(FACE, EYES[0].cx + 0.6, EYES[0].cy - 1.2); // on the catchlight's side of the middle
  check(s.data && Math.abs(s.cx + 0.5 - EYES[0].cx) < 1 && Math.abs(s.cy + 0.5 - EYES[0].cy) < 1, `a click finds the pupil (centre ${f1(s.cx + 0.5)}, ${f1(s.cy + 0.5)})`);
  check(s.data && s.area > 70 && s.area < 110 && s.r > 4.6 && s.r < 5.9, `  of the right size: ${s.area} px, radius ${f2(s.r)} (drawn: 5)`);
  const cx = Math.floor(EYES[0].cx + CL.dx), cy = Math.floor(EYES[0].cy + CL.dy);
  check(s.data && s.data[(cy - s.y) * s.w + cx - s.x] === 1, '  with the white catchlight filled in (one solid pupil)');
  const beside = findPupil(FACE, EYES[0].cx + PR + 2.5, EYES[0].cy);
  check(beside.data && Math.abs(beside.cx - s.cx) < 0.5 && beside.area === s.area, 'a click on the iris just beside the pupil finds the same pupil');
  check(findPupil(FACE, 100, 20).reason === 'none' && findPupil(FACE, 10, 60).reason === 'none', 'a click on plain skin finds nothing');
  check(findPupil(FACE, 100, 140).reason === 'big', 'a click on the red shirt: too big for a pupil');
  check(findPupil(FACE, 20.5, 92).reason === 'shape' && findPupil(FACE, 100, 104).reason === 'shape', 'a click on the red L or the lips: not the shape of a pupil');
  check(findPupil(FACE, -5, 10).reason === 'none', 'a click outside the picture finds nothing');
}
{ // a box
  const b = findPupilInBox(FACE, { x: 126, y: 44, w: 30, h: 24 });
  check(b.length === 1 && Math.abs(b[0].cx + 0.5 - EYES[1].cx) < 1 && Math.abs(b[0].cy + 0.5 - EYES[1].cy) < 1, `a box around the right eye finds its pupil: ${b.length} (${b[0] ? f1(b[0].cx + 0.5) + ', ' + f1(b[0].cy + 0.5) : '-'})`);
  const both = findPupilInBox(FACE, { x: 35, y: 40, w: 130, h: 30 });
  check(both.length === 2, `a box around both eyes finds both: ${both.length}`);
  check(findPupilInBox(FACE, { x: 80, y: 10, w: 40, h: 20 }).length === 0, 'a box on plain skin finds nothing');
}
{ // automatic
  const ms = Date.now(), all = await findRedEyes(FACE, null, {}), took = Date.now() - ms;
  const at = all.map(s => [s.cx + 0.5, s.cy + 0.5]);
  const eyes = EYES.every(e => at.some(([x, y]) => Math.hypot(x - e.cx, y - e.cy) < 1));
  check(all.length === 2 && eyes, `the automatic search finds the two eyes and nothing else: ${all.length} at ${at.map(([x, y]) => f1(x) + ',' + f1(y)).join(' ')} (${took} ms)`);
  const counts = [];
  for (const t of [0, 25, 50, 75, 100]) counts.push((await findRedEyes(FACE, null, { threshold: t })).length);
  check(counts.every(n => n === 2), `  at every threshold (0, 25, 50, 75, 100): ${counts.join(', ')}`);
  // paler eyes: only a higher threshold takes them (as GIMP's Threshold)
  const pale = image(60, 40, (x, y) => Math.hypot(x - 20, y - 20) <= 4 || Math.hypot(x - 40, y - 20) <= 4 ? [214, 128, 112] : COL.skin);
  const pa = redness(214, 128, 112), np = [];
  for (const t of [0, 50, 100]) np.push((await findRedEyes(pale, null, { threshold: t })).length);
  check(np[0] === 0 && np[2] === 2 && np[1] <= np[2], `pale pupils (redness ${f2(pa)}) count from a higher threshold: ${np.join(', ')} at 0, 50, 100`);
  const half = await findRedEyes(FACE, { x: 0, y: 0, w: 100, h: H, data: new Uint8Array(100 * H).fill(255) }, {});
  check(half.length === 1 && Math.abs(half[0].cx + 0.5 - EYES[0].cx) < 1, `with a selection of the left half only the left eye (half of the lips is not taken for one): ${half.length}`);
  // a selection that cuts the left pupil in two: looking a little beyond it, the pupil is seen and judged whole
  const cutSel = { x: 0, y: 0, w: 60, h: H, data: new Uint8Array(60 * H).fill(255) };
  const beyond = await findRedEyes(FACE, cutSel, { rect: { x: 0, y: 0, w: 80, h: H } }), within = await findRedEyes(FACE, cutSel, { rect: { x: 0, y: 0, w: 60, h: H } });
  check(beyond.length === 1 && beyond[0].area > 80 && within.length === 0, `a pupil the selection cuts is found whole when the search looks beyond the selection: ${beyond.length} (${beyond[0]?.area} px; only inside: ${within.length})`);
  // a copy of the selection's box alone (the effect's preview of a big selection): spots at its edges are not seen whole
  const crop = { width: 60, height: H, data: new Uint8ClampedArray(60 * H * 4) };
  for (let y = 0; y < H; y++) crop.data.set(FACE.data.subarray(y * W * 4, (y * W + 60) * 4), y * 60 * 4);
  const asCut = await findRedEyes(crop, null, { cut: true }), asPicture = await findRedEyes(crop, null, {});
  check(asCut.length === 0 && asPicture.length === 1, `edges that cut the picture: half a pupil there is not taken (${asCut.length}); at the picture's own edge it is (${asPicture.length})`);
  let aborted = null; const ac = new AbortController(); ac.abort();
  try { await findRedEyes(FACE, null, { signal: ac.signal }); } catch (e) { aborted = e; }
  check(aborted?.name === 'AbortError', 'the search stops when cancelled');
  let prog = []; await findRedEyes(FACE, null, { onProgress: v => prog.push(v), yield: true });
  check(prog.length >= 2 && prog.at(-1) === 1, 'and reports its progress');
}
{ // fixing
  const s = findPupil(FACE, EYES[0].cx, EYES[0].cy);
  const m50 = pupilMask(s), m1 = pupilMask(s, { pupilSize: 1 }), m100 = pupilMask(s, { pupilSize: 100 });
  const at = (m, x, y) => x < m.x || y < m.y || x >= m.x + m.width || y >= m.y + m.height ? 0 : m.data[(y - m.y) * m.width + x - m.x];
  let allIn = true, far = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inSpot = x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h && s.data[(y - s.y) * s.w + x - s.x];
    if (inSpot && at(m50, x, y) !== 255) allIn = false;
    let dmin = Infinity; for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) if (s.data[j * s.w + i]) dmin = Math.min(dmin, Math.hypot(x - s.x - i, y - s.y - j));
    if (dmin > 2) far = Math.max(far, at(m50, x, y));
  }
  const count = m => m.data.reduce((n, v) => n + (v >= 128), 0);
  check(allIn && far === 0, 'Pupil size 50%: the whole pupil, fading out within 2 px of it');
  check(count(m1) < count(m50) && count(m50) < count(m100), `Pupil size changes the reach: ${count(m1)} px at 1%, ${count(m50)} at 50%, ${count(m100)} at 100%`);
  const lums = [1, 10, 50, 100].map(dk => mean(fixPupil(FACE, m50, { darken: dk }), P0, lum));
  check(lums[0] > lums[1] && lums[1] > lums[2] && lums[2] > lums[3] && lums[3] < 10, `Darken amount: pupil brightness ${f1(LUM0)} before, ${lums.map(f1).join(' / ')} after at 1 / 10 / 50 / 100%`);
  const out = fixPupil(FACE, m50, { darken: 50 });
  const redA = mean(out, P0, red), cMin = minOf(out, inCatch(EYES[0]), lum);
  check(redA < 0.05, `the red goes: pupil redness ${f2(RED0)} -> ${f2(redA)}`);
  check(cMin >= 200 && maxDiff(FACE, out, inCatch(EYES[0])) === 0, `the catchlight stays bright: at least ${f1(cMin)}`);
  check(maxDiff(FACE, out, outside(EYES[0])) <= 2, `iris, white, skin and the other eye unchanged beyond 2 px of the pupil: max difference ${maxDiff(FACE, out, outside(EYES[0]))}`);
  const grey = fixPupil(FACE, m50, { darken: 0 }), o = (55 * W + 58) * 4;
  check(Math.abs(grey.data[o] - (FACE.data[o + 1] + FACE.data[o + 2]) / 2) <= 1 && grey.data[o + 1] === FACE.data[o + 1], 'Darken 0%: red becomes the mean of green and blue, nothing darker');
  // transparency is kept
  const see = { width: W, height: H, data: new Uint8ClampedArray(FACE.data) }; for (let k = 3; k < see.data.length; k += 4) see.data[k] = 150;
  const seeOut = fixPupil(see, m50, {});
  let alphaSame = true; for (let k = 3; k < see.data.length; k += 4) if (seeOut.data[k] !== 150) alphaSame = false;
  check(alphaSame && mean(seeOut, P0, red) < 0.05, 'a see-through picture keeps its transparency');
}

/* ===================== the tool in a Paint window ===================== */
const app = headlessApp([feature], { w: W, h: H });
const api = apiOf(app, 'retouch.red-eye');
const reset = () => { setLayerImage(app, FACE); app.history = app.makeHistory(); app.sel = null; app.notes.length = 0; api.settings.set('pupil', 50); api.settings.set('darken', 50); };
reset();
{
  check(app.ext.tool('red-eye')?.name === 'Red eye' && app.ext.tool('red-eye').cursor === 'crosshair' && !app.ext.tool('red-eye').key, 'the Red eye tool is registered, with the crosshair pointer and no key');
  app.setTool('red-eye');
  const opts = app.ext.options('red-eye');
  const btn = opts.find(el => el.tagName === 'BUTTON');
  check(opts.length === 4 && btn?.textContent === 'Fix all red eyes in the selection', 'options bar: Pupil size, Darken amount, the Fix all button and a hint');
  opts[0].input.value = '70'; opts[0].input.fire('input'); opts[1].input.value = '80'; opts[1].input.fire('input');
  check(api.settings.get('pupil') === 70 && api.settings.get('darken') === 80, 'Pupil size and Darken amount keep their values');
  api.settings.set('pupil', 50); api.settings.set('darken', 50);
}
{ // a click on the left eye
  const n = app.history.index;
  await drag(app, [[EYES[0].cx, EYES[0].cy]]);
  const out = layerImg(app);
  check(app.history.index === n + 1 && app.history.names()[n] === 'Red eye', 'a click is one undo step, "Red eye": ' + app.history.names().join(', '));
  const redA = mean(out, P0, red), lumA = mean(out, P0, lum), cMin = minOf(out, inCatch(EYES[0]), lum);
  check(redA < 0.05 && RED0 - redA > 0.65, `the pupil's red goes: redness ${f2(RED0)} -> ${f2(redA)}`);
  check(lumA < 0.4 * LUM0, `and the pupil is darker: brightness ${f1(LUM0)} -> ${f1(lumA)}`);
  check(cMin >= 200, `the catchlight stays bright: ${f1(cMin)}`);
  const md = maxDiff(FACE, out, outside(EYES[0]));
  check(md <= 2, `iris, eyelids and skin unchanged beyond 2 px of the pupil: max difference ${md}`);
  check(maxDiff(FACE, out, (x, y) => dEye(x, y, EYES[1]) < 20) === 0, 'the other eye is untouched');
  check(/^Red eye fixed/.test(note(app)), 'and Paint says so: ' + note(app));
  await app.undo();
  check(maxDiff(FACE, layerImg(app)) === 0, 'undo puts the red eye back exactly');
  await app.redo();
  check(maxDiff(out, layerImg(app)) === 0, 'redo fixes it again');
}
{ // Darken amount through the tool
  const lumAt = async dk => { reset(); api.settings.set('darken', dk); await drag(app, [[EYES[0].cx, EYES[0].cy]]); return mean(layerImg(app), P0, lum); };
  const l10 = await lumAt(10), l50 = await lumAt(50), l100 = await lumAt(100);
  check(l10 > l50 && l50 > l100, `Darken amount 10 / 50 / 100%: pupil brightness ${f1(l10)} / ${f1(l50)} / ${f1(l100)}`);
}
{ // a box
  reset();
  const n = app.history.index, ovs = [];
  await app.tool.down({ x: 126, y: 44, pressure: 1, button: 0 });
  await app.tool.move({ x: 156, y: 68, pressure: 1, button: 0 });
  const ctx = { save() {}, restore() {}, setLineDash(a) { ovs.push(['dash', a.length]); }, strokeRect(...a) { ovs.push(['rect', ...a]); }, set strokeStyle(v) {}, set lineWidth(v) {} };
  app.tool.overlay(ctx, app.view);
  check(ovs.some(o => o[0] === 'rect' && o[1] === 126 && o[2] === 44 && o[3] === 30 && o[4] === 24) && ovs.some(o => o[0] === 'dash'), 'while dragging, the box is drawn dashed');
  await app.tool.up({ x: 156, y: 68, pressure: 1, button: 0 });
  const out = layerImg(app);
  check(app.history.index === n + 1 && mean(out, P1, red) < 0.05, `a box around the right eye fixes it, one undo step: redness ${f2(mean(FACE, P1, red))} -> ${f2(mean(out, P1, red))}`);
  check(maxDiff(FACE, out, outside(EYES[1])) <= 2 && maxDiff(FACE, out, (x, y) => dEye(x, y, EYES[0]) < 20) === 0, '  and nothing else');
  ovs.length = 0; app.tool.overlay(ctx, app.view);
  check(!ovs.length, 'the box goes away after the drag');
}
{ // Fix all
  reset();
  const n = app.history.index, btn = app.ext.options('red-eye').find(el => el.tagName === 'BUTTON');
  btn.fire('click');
  await until(() => app.history.index > n || /red eye/i.test(note(app)));
  const out = layerImg(app);
  check(app.history.index === n + 1 && app.history.names()[n] === 'Red eye', 'Fix all is one undo step');
  check(mean(out, P0, red) < 0.05 && mean(out, P1, red) < 0.05, `and fixes both eyes: redness ${f2(mean(out, P0, red))} and ${f2(mean(out, P1, red))}`);
  check(maxDiff(FACE, out, near(SHIRT)) === 0 && maxDiff(FACE, out, near(BLOB)) === 0 && maxDiff(FACE, out, near(BADGE)) === 0 && maxDiff(FACE, out, near(LIPS)) === 0, 'the red shirt, the L-shaped patch, the square badge and the lips are unchanged');
  check(maxDiff(FACE, out, outside(...EYES)) <= 2, `nothing else changes beyond 2 px of the pupils: max difference ${maxDiff(FACE, out, outside(...EYES))}`);
  check(note(app) === 'Fixed 2 red eyes.', 'and Paint says how many: ' + note(app));
  // with a selection of the left half
  reset();
  const left = makeMask(W, H); for (let y = 0; y < H; y++) left.data.fill(255, y * W, y * W + 100);
  app.sel = left;
  btn.fire('click');
  await until(() => /red eye/i.test(note(app)));
  const o2 = layerImg(app);
  check(mean(o2, P0, red) < 0.05 && maxDiff(FACE, o2, (x, y) => x >= 100) === 0 && note(app) === 'Red eye fixed.', 'Fix all with a selection: only the eye in the selection');
  // nothing to fix
  reset();
  app.sel = makeMask(W, H); for (let y = 5; y < 30; y++) app.sel.data.fill(255, y * W + 5, y * W + 60);
  const n3 = app.history.index;
  btn.fire('click');
  await until(() => /No red eyes/.test(note(app)));
  check(app.history.index === n3 && /^No red eyes were found in the selection/.test(note(app)), 'Fix all where there is no red eye changes nothing and says so: ' + note(app));
}
{ // clicks that do nothing
  reset();
  const n = app.history.index;
  await drag(app, [[100, 20]]);
  check(app.history.index === n && maxDiff(FACE, layerImg(app)) === 0, 'a click on plain skin changes nothing');
  check(note(app) === 'No red eye found here. Click the middle of a red pupil, or drag a box around the eye.', '  and says so: ' + note(app));
  await drag(app, [[100, 140]]);
  check(app.history.index === n && /too big/.test(note(app)), 'a click on the red shirt changes nothing: ' + note(app));
  await drag(app, [[80, 10], [120, 28]]);
  check(app.history.index === n && /^No red eye found in the box/.test(note(app)), 'a box with no red eye changes nothing: ' + note(app));
  // a selection over half of the left pupil (soft edge): only that half changes
  const sel = makeMask(W, H); for (let y = 0; y < H; y++) for (let x = 0; x < 60; x++) sel.data[y * W + x] = 255;
  for (let y = 0; y < H; y++) sel.data[y * W + 60] = 128;
  app.sel = sel;
  await drag(app, [[EYES[0].cx, EYES[0].cy]]);
  const o = layerImg(app), leftHalf = (x, y) => P0(x, y) && x < 60, rightHalf = (x, y) => P0(x, y) && x > 60;
  check(app.history.index === n + 1 && mean(o, leftHalf, red) < 0.05 && maxDiff(FACE, o, (x, y) => x > 60) === 0, `with a selection over half the pupil only that half changes: redness ${f2(mean(o, leftHalf, red))} inside, ${f2(mean(o, rightHalf, red))} outside`);
  reset();
  app.sel = makeMask(W, H); for (let y = 0; y < 20; y++) app.sel.data.fill(255, y * W, y * W + 20);
  await drag(app, [[EYES[0].cx, EYES[0].cy]]);
  check(app.history.index === 0 && maxDiff(FACE, layerImg(app)) === 0 && /outside the selection/.test(note(app)), 'an eye outside the selection is left alone: ' + note(app));
}
{ // layers that cannot be changed
  reset();
  app.layer.locked = true;
  await drag(app, [[EYES[0].cx, EYES[0].cy]]);
  check(app.history.index === 0 && maxDiff(FACE, layerImg(app)) === 0 && /locked/.test(note(app)), 'a locked layer is refused: ' + note(app));
  app.layer.locked = false; app.notes.length = 0;
  const btn = app.ext.options('red-eye').find(el => el.tagName === 'BUTTON');
  app.layer.locked = true; btn.fire('click'); await until(() => note(app));
  check(app.history.index === 0 && /locked/.test(note(app)), '  also by Fix all');
  app.layer.locked = false; app.notes.length = 0;
  app.layer.visible = false;
  await drag(app, [[EYES[0].cx, EYES[0].cy]]);
  check(app.history.index === 0 && /hidden/.test(note(app)), 'a hidden layer is refused: ' + note(app));
  app.layer.visible = true;
  app.quickMask = true;
  await drag(app, [[EYES[0].cx, EYES[0].cy]]);
  check(app.history.index === 0 && note(app) === 'This tool works on picture layers. Switch off quick mask or mask painting first.', 'quick mask: the tool says it works on picture layers');
  app.quickMask = false; app.pendingSelTarget = null;
}
{ // a smaller, see-through layer placed over the right eye
  reset();
  const l = createLayer(44, 32, { name: 'Eye', x: 118, y: 40 });
  for (let y = 0; y < 32; y++) for (let x = 0; x < 44; x++) { const s = ((40 + y) * W + 118 + x) * 4, t = (y * 44 + x) * 4; l.data.set(FACE.data.subarray(s, s + 3), t); l.data[t + 3] = 170; }
  app.doc.layers.push(l); app.active = 1;
  const before = new Uint8ClampedArray(l.data);
  await drag(app, [[EYES[1].cx, EYES[1].cy]]);
  const local = (x, y) => (Math.round(y - 40) * 44 + Math.round(x - 118)) * 4;
  const o = local(EYES[1].cx - 2.5, EYES[1].cy + 1.5), r0 = redness(before[o], before[o + 1], before[o + 2]), r1 = redness(l.data[o], l.data[o + 1], l.data[o + 2]);
  let alphaSame = true; for (let k = 3; k < l.data.length; k += 4) if (l.data[k] !== 170) alphaSame = false;
  check(app.history.index === 1 && r0 > 0.6 && r1 < 0.05, `on a smaller layer at an offset the right pixels are fixed: redness ${f2(r0)} -> ${f2(r1)}`);
  check(alphaSame && l.width === 44 && l.x === 118, 'its transparency and size are kept');
  check(maxDiff(FACE, layerImg(app, 0)) === 0, 'the layer below is untouched');
  app.doc.layers.pop(); app.active = 0;
}
{ // the layer moved left, so the canvas edge cuts the left pupil: Fix all still sees that pupil whole
  reset();
  app.layer.x = -59;
  app.ext.options('red-eye').find(el => el.tagName === 'BUTTON').fire('click');
  await until(() => /red eye/i.test(note(app)));
  const out = layerImg(app);
  check(note(app) === 'Fixed 2 red eyes.' && mean(out, P0, red) < 0.05 && mean(out, P1, red) < 0.05, `a pupil cut by the canvas edge is found too: ${note(app)} (redness ${f2(mean(out, P0, red))})`);
  check(maxDiff(FACE, out, outside(...EYES)) <= 2, '  and nothing else changes');
  app.layer.x = 0;
}

/* ===================== the effect ===================== */
{
  reset();
  const list = await effectList(app), e = list.find(x => x.id === 'retouch.red-eye-auto');
  check(e && e.name === 'Red-eye removal' && e.group === 'Enhance' && e.params.map(p => p.key).join() === 'threshold,darken', 'the effect "Red-eye removal" is in Effects > Enhance with Threshold and Darken amount');
  const n = app.history.index;
  check(await applyEffect(app, e, { threshold: 50, darken: 50 }), 'it applies');
  const out = layerImg(app);
  check(app.history.index === n + 1 && app.history.names()[n] === 'Red-eye removal', 'as one undo step');
  check(mean(out, P0, red) < 0.05 && mean(out, P1, red) < 0.05 && mean(out, P0, lum) < 0.4 * LUM0, `both eyes fixed: redness ${f2(mean(out, P0, red))} / ${f2(mean(out, P1, red))}, brightness ${f1(LUM0)} -> ${f1(mean(out, P0, lum))}`);
  check(maxDiff(FACE, out, outside(...EYES)) <= 2 && maxDiff(FACE, out, near(SHIRT)) === 0 && maxDiff(FACE, out, near(BLOB)) === 0, 'the shirt, the L-shaped patch and the rest unchanged');
  await app.undo();
  check(maxDiff(FACE, layerImg(app)) === 0, 'undo takes it back');
  // with a soft selection of the left half
  const sel = makeMask(W, H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sel.data[y * W + x] = x < 95 ? 255 : x < 105 ? Math.round(255 * (105 - x) / 10) : 0;
  app.sel = sel;
  await applyEffect(app, e, { threshold: 50, darken: 50 });
  const o2 = layerImg(app);
  check(mean(o2, P0, red) < 0.05 && maxDiff(FACE, o2, (x, y) => x >= 105) === 0, 'with a selection of the left half only the left eye changes');
  await app.undo();
  // a selection that cuts the left pupil in two
  const cut = makeMask(W, H); for (let y = 0; y < H; y++) cut.data.fill(255, y * W, y * W + 60);
  app.sel = cut;
  await applyEffect(app, e, { threshold: 50, darken: 50 });
  const o3 = layerImg(app);
  check(mean(o3, (x, y) => P0(x, y) && x < 60, red) < 0.05 && maxDiff(FACE, o3, (x, y) => x >= 60) === 0, `a selection that cuts the pupil: its part of the pupil is fixed (redness ${f2(mean(o3, (x, y) => P0(x, y) && x < 60, red))}), the rest not`);
  await app.undo(); app.sel = null;
  // Darken 0: the red goes but the pupil is not darkened further
  await applyEffect(app, e, { threshold: 50, darken: 0 });
  const o4 = layerImg(app);
  check(mean(o4, P0, red) < 0.05 && mean(o4, P0, lum) > 1.5 * mean(out, P0, lum), `Darken amount 0%: brightness ${f1(mean(o4, P0, lum))} (50%: ${f1(mean(out, P0, lum))})`);
  await app.undo();
  // cancelled
  const spec = app.ext.filter('retouch.red-eye-auto'), ac = new AbortController(); ac.abort();
  let err = null; try { await spec.apply(FACE, { threshold: 50, darken: 50 }, { signal: ac.signal, onProgress() {}, paint: api }); } catch (x) { err = x; }
  check(err?.name === 'AbortError', 'the effect stops when cancelled');
  // a picture without red eyes comes back unchanged
  const plain = image(40, 30, () => COL.skin), same = await spec.apply(plain, { threshold: 100, darken: 100 }, { onProgress() {}, paint: api });
  check(same !== plain && maxDiff(plain, same) === 0, 'a picture without red eyes comes back unchanged (a copy)');
}

/* ===================== a big picture: Fix all shows progress and can be stopped ===================== */
{
  const BW = 1300, BH = 1200, BE = [{ cx: 400.5, cy: 500.5 }, { cx: 900.5, cy: 500.5 }];
  const BIG = image(BW, BH, (x, y) => {
    for (const e of BE) {
      const dx = x + 0.5 - e.cx, dy = y + 0.5 - e.cy, d = Math.hypot(dx, dy);
      if (d <= 15) return COL.pupil;
      if (d <= 28) return COL.iris;
      if ((dx / 60) ** 2 + (dy / 30) ** 2 <= 1) return COL.sclera;
    }
    return COL.skin;
  });
  const big = headlessApp([feature], { w: BW, h: BH });
  setLayerImage(big, BIG); big.history = big.makeHistory();
  const btn = big.ext.options('red-eye').find(el => el.tagName === 'BUTTON'), titles = [], shown = big.shell.progress;
  let sets = 0;
  big.shell.progress = (text, onCancel) => { titles.push(text); return { set() { sets++; }, done() {} }; };
  btn.fire('click');
  await until(() => /red eye/i.test(note(big)), 10000);
  const o = layerImg(big), inP = e => (x, y) => Math.hypot(x + 0.5 - e.cx, y + 0.5 - e.cy) <= 12;
  check(titles[0] === 'Looking for red eyes…' && sets > 2 && note(big) === 'Fixed 2 red eyes.' && big.history.index === 1, `on a ${(BW * BH / 1e6).toFixed(1)}-megapixel picture Fix all shows its progress (${sets} updates) and fixes both eyes: ${note(big)}`);
  check(mean(o, inP(BE[0]), red) < 0.05 && mean(o, inP(BE[1]), red) < 0.05, `  redness ${f2(mean(BIG, inP(BE[0]), red))} -> ${f2(mean(o, inP(BE[0]), red))}`);
  // Cancel pressed while it looks
  setLayerImage(big, BIG); big.history = big.makeHistory(); big.notes.length = 0;
  big.shell.progress = (text, onCancel) => ({ set() { onCancel?.(); }, done() {} });
  btn.fire('click');
  await until(() => /Stopped|red eye/i.test(note(big)), 10000);
  check(note(big) === 'Stopped. The picture was not changed.' && big.history.index === 0 && maxDiff(BIG, layerImg(big)) === 0, 'Cancel stops it and changes nothing: ' + note(big));
  big.shell.progress = shown;
}

const fails = check.done();
console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
process.exit(fails ? 1 : 0);
