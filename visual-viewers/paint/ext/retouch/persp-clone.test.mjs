// Node test of the perspective clone (ext/retouch/persp-clone.mjs): the plane's mapping and the sampler with measured numbers,
// then the tool in a headless Paint window: with the plane equal to the picture it copies like Paint's clone stamp; on a floor
// plane the copy shrinks by the ratio the homography predicts; Aligned; the selection; crossed planes refused; Modify-plane
// drags; one undo step; locked, hidden and quick-mask refusals; the grid drawn in perspective. Synthetic pictures only.
// Run: node visual-viewers/paint/ext/retouch/persp-clone.test.mjs
import feature, { fullQuad, goodQuad, planeMap, planeDelta, sourceMap, samplesFor, imageSampler, sampleBilinear, copyThrough, StrokeCopy, planeState } from './persp-clone.mjs?v=d9ab240e';
import { headlessApp, apiOf, drag, px, counter, image, valueNoise, setLayerImage, tick, createDoc } from './testkit.mjs?v=8fcd655a';
import { makeMask } from '../../paint-mask.mjs?v=f048b3f6';
import { TOOLBOX } from '../../paint-shell.mjs?v=72c8d443';

globalThis.requestAnimationFrame ??= f => setTimeout(f, 0); // frames: the tool puts changes in once per frame, and so does
globalThis.cancelAnimationFrame ??= id => clearTimeout(id); // Paint's own clone stamp (compared below)
const check = counter('perspective clone'); // VERBOSE=1 shows every check with its measured numbers
const started = Date.now();
const ID = 'retouch.persp-clone', TOOL = 'persp-clone';
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function makeApp(img, opts = {}) {
  const app = headlessApp([feature], { w: img.width, h: img.height });
  setLayerImage(app, img);
  Object.assign(app.opts, { size: 12, hardness: 100, opacity: 100, flow: 100, ...opts });
  return app;
}
const st = app => planeState(app.doc);
const lastNote = app => app.notes.at(-1)?.[0] || '';
const notesWith = (app, re) => app.notes.filter(([t]) => re.test(t)).length;
const snapshot = app => new Uint8ClampedArray(app.layer.data);
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const cloneMode = app => { app.setTool(TOOL); app.tool.key({ key: 'Enter' }); };
// distance from (x, y) to a polyline [[x, y], ...]
const segDist = (x, y, pts) => {
  if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]);
  let best = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
};
// a canvas context that writes down what is drawn
function fakeCtx() {
  const calls = [], props = [];
  return new Proxy({}, {
    get: (t, k) => k === 'calls' ? calls : k === 'props' ? props : k in t ? t[k] : (...a) => { calls.push([k, ...a]); },
    set: (t, k, v) => { t[k] = v; props.push(v); return true; },
  });
}
const nz = valueNoise(5);
const texture = (w, h) => image(w, h, (x, y) => [255 * nz(x / 9, y / 9), 255 * nz(x / 7 + 40, y / 11), 255 * nz(x / 13 + 90, y / 5), 255]);
// colour = position: pixel (x, y) is (2x + 1, 2y + 1), so a copied colour tells the point it came from (R / 2, G / 2)
const positions = n => image(n, n, (x, y) => [2 * x + 1, 2 * y + 1, 128, 255]);

/* ---------- the plane's mapping ---------- */
{
  const pm = planeMap(fullQuad(100, 80), 100, 80);
  let err = 0;
  for (const [x, y] of [[0, 0], [50, 40], [99.5, 79.5], [-20, 130], [250, -40]]) {
    const u = pm.toPlane(x, y), b = pm.fromPlane(x, y);
    err = Math.max(err, Math.abs(u[0] - x), Math.abs(u[1] - y), Math.abs(b[0] - x), Math.abs(b[1] - y));
  }
  check(err < 1e-9, 'a plane that is the whole picture leaves every point where it is: error ' + err.toExponential(1));
  const trap = [[60, 20], [140, 20], [200, 160], [0, 160]], tm = planeMap(trap, 200, 160), rect = fullQuad(200, 160);
  const cornerErr = Math.max(...trap.map((q, k) => { const u = tm.toPlane(q[0], q[1]); return Math.hypot(u[0] - rect[k][0], u[1] - rect[k][1]); }));
  check(cornerErr < 1e-9, 'a floor plane: its corners go to the corners of the plane rectangle: error ' + cornerErr.toExponential(1));
  let rt = 0;
  for (let k = 0; k < 60; k++) { const x = (k * 37.3) % 200, y = -60 + (k * 23.7) % 220, u = tm.toPlane(x, y); if (!u) continue; const b = tm.fromPlane(u[0], u[1]); rt = Math.max(rt, Math.hypot(b[0] - x, b[1] - y)); }
  check(rt < 1e-6, 'picture -> plane -> picture comes back to the same point: error ' + rt.toExponential(1));
  // the floor's sides meet at (100, -73.3); the horizon is the row through that point
  check(!!tm.toPlane(100, -70) && !tm.toPlane(100, -77) && !tm.toPlane(30, -200), 'points beyond the horizon (row -73.3) have no place on the plane');
  const w = v => { const a = tm.fromPlane(0, v), b = tm.fromPlane(200, v); return [a[1], b[1], b[0] - a[0]]; };
  const [ya, yb, wid] = w(80);
  check(near(ya, yb, 1e-9) && near(wid, 80 + 120 * (ya - 20) / 140, 1e-6), `rows of the plane stay rows: the plane's middle row is picture row ${ya.toFixed(2)} (nearer the far edge), ${wid.toFixed(2)} px wide`);
  check(!goodQuad([[0, 0], [100, 0], [0, 80], [100, 80]]) && !goodQuad([[0, 0], [50, 0], [100, 0], [0, 80]]) && goodQuad(trap), 'crossed and flat quadrilaterals are not usable planes; a floor is');
  check(planeMap([[0, 0], [100, 0], [0, 80], [100, 80]], 100, 80) === null, '  and give no plane');
}

/* ---------- the sampler ---------- */
{
  const pic = image(6, 4, (x, y) => [x * 40, y * 60, 100, 255]);
  const at = (x, y) => sampleBilinear(pic, x, y).map(v => Math.round(v * 100) / 100);
  check(at(2.5, 1.5).join() === '80,60,100,255', 'a pixel centre gives that pixel: ' + at(2.5, 1.5));
  check(at(3, 1.5).join() === '100,60,100,255', 'half way between two pixels gives their average: ' + at(3, 1.5));
  check(at(-3, 2)[3] === 0 && at(2, 9)[3] === 0, 'outside the picture is transparent');
  check(at(0, 1.5).join() === '0,60,100,127.5', 'at the edge it fades to transparent without darkening: ' + at(0, 1.5));
  const half = image(2, 1, x => x ? [0, 0, 0, 0] : [200, 100, 50, 255]), m = sampleBilinear(half, 1, 0.5).map(v => Math.round(v * 10) / 10);
  check(m.join() === '200,100,50,127.5', 'next to a transparent pixel the colour stays and only the alpha falls (premultiplied): ' + m);
}

/* ---------- copying through the plane (pure) ---------- */
{
  const pic = image(40, 30, (x, y) => [(x * 37 + y * 11) % 256, (x * 5 + y * 29) % 256, (x * y) % 256, 255]);
  const map = sourceMap(planeMap(fullQuad(40, 30), 40, 30), [7, -3]), r = { x: 5, y: 10, w: 20, h: 12 };
  const { img, ok } = copyThrough(imageSampler(pic), map, r, ...samplesFor(map, r));
  let diff = 0, bad = 0;
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) {
    const s = ((r.y + j - 3) * 40 + r.x + i + 7) * 4, o = (j * r.w + i) * 4;
    for (let c = 0; c < 4; c++) diff = Math.max(diff, Math.abs(img.data[o + c] - pic.data[s + c]));
    if (!ok[j * r.w + i]) bad++;
  }
  check(diff === 0 && bad === 0, 'with a flat plane the copy is the picture moved by whole pixels, exactly: largest difference ' + diff);
  check(samplesFor(map, r).join() === '1,1', 'one sample per pixel when the copy is as big as its source');
  const tm = planeMap([[60, 20], [140, 20], [200, 160], [0, 160]], 200, 160), fm = sourceMap(tm, planeDelta(tm, { x: 100, y: 124 }, { x: 70, y: 50 }));
  const n = samplesFor(fm, { x: 70, y: 44, w: 60, h: 12 });
  check(n[0] === 2 && n[1] >= 2 && n[1] <= 4, 'copying from the near part of a floor to the far part averages several samples per pixel: ' + n.join(' x '));
  const s0 = [0, 0]; fm(70.5, 50.5, s0);
  check(near(s0[0], 100.5, 1e-6) && near(s0[1], 124.5, 1e-6), 'the first pixel of a stroke takes exactly the source pixel: ' + s0.map(v => v.toFixed(3)));
  // a steep plane whose horizon (row 50.3) crosses the picture: above it there is nothing to copy
  const steep = planeMap([[56, 60], [72, 60], [128, 128], [0, 128]], 128, 128), sm = sourceMap(steep, planeDelta(steep, { x: 64, y: 120 }, { x: 64, y: 100 }));
  const rr = { x: 50, y: 40, w: 28, h: 20 }, cut = copyThrough(imageSampler(positions(128)), sm, rr, 1, 1);
  let above = 0, below = 0;
  for (let j = 0; j < rr.h; j++) for (let i = 0; i < rr.w; i++) { const k = cut.ok[j * rr.w + i]; if (rr.y + j <= 49 && k) above++; if (rr.y + j >= 51 && !k) below++; }
  check(above === 0 && below === 0, 'pixels beyond the horizon get no source, the ones below it do: ' + above + ' / ' + below + ' wrong');
}
{
  // a stroke's copy: each pixel is sampled once, where the brush passes again the kept copy is used
  const base = imageSampler(texture(64, 64)), tm = planeMap([[20, 8], [44, 8], [64, 64], [0, 64]], 64, 64);
  const map = sourceMap(tm, planeDelta(tm, { x: 32, y: 56 }, { x: 32, y: 20 }));
  let taps = 0; const counting = { tap(x, y, k, acc) { taps++; base.tap(x, y, k, acc); } };
  const sc = new StrokeCopy(counting, map), r1 = { x: 20, y: 14, w: 24, h: 12 }, r2 = { x: 30, y: 16, w: 24, h: 12 }, all = r => new Uint8Array(r.w * r.h).fill(255);
  const a = sc.get(r1, all(r1)), want1 = copyThrough(base, map, r1, ...samplesFor(map, r1));
  check(same(a.img.data, want1.img.data) && same(a.ok, want1.ok), 'a stroke\'s copy gives the same pixels as copying directly');
  const t1 = taps, b = sc.get(r2, all(r2)), [nx, ny] = samplesFor(map, r2), want2 = copyThrough(base, map, r2, nx, ny);
  let kept = true, fresh = true;
  for (let j = 0; j < r2.h; j++) for (let i = 0; i < r2.w; i++) {
    const x = r2.x + i, y = r2.y + j, o = (j * r2.w + i) * 4, old = x < r1.x + r1.w && y < r1.y + r1.h;
    const ref = old ? a.img.data : want2.img.data, ro = old ? ((y - r1.y) * r1.w + x - r1.x) * 4 : o;
    for (let c = 0; c < 4; c++) if (b.img.data[o + c] !== ref[ro + c]) { if (old) kept = false; else fresh = false; }
  }
  check(kept && fresh && taps - t1 === nx * ny * (288 - 140), `where the brush passes again the kept copy is used: ${taps - t1} samples for the 148 new pixels (${nx} x ${ny} each)`);
}

/* ---------- the tool: toolbox and options ---------- */
{
  const app = makeApp(texture(96, 72));
  const box = app.ext.toolbox(TOOLBOX), k = box.findIndex(r => r[0] === TOOL);
  check(k === box.findIndex(r => r[0] === 'clone') + 1 && box[k][1] === '▱' && !box[k][2], 'the tool sits after the clone stamp, with its own sign and no key');
  app.setTool(TOOL);
  check(app.toolId === TOOL && st(app).mode === 'plane' && st(app).quad.join() === fullQuad(96, 72).join(), 'it starts in Modify plane, with the plane over the whole picture');
  check(app.view.stage.style.vars['--pt-cursor'] === 'crosshair' && /Drag the corners/.test(lastNote(app)), 'with a crosshair and a note on what to do');
  const opts = app.ext.options(TOOL), byText = t => opts.find(e => e.textContent === t);
  const sel = opts[0].children.find(c => c.tagName === 'SELECT'), done = byText('Done: clone'), pick = byText('Set source'), hint = opts.at(-1);
  const aligned = opts.find(e => e.children?.some(c => c.textContent === 'Aligned'));
  check(opts.length === 10 && sel && byText('Reset plane') && aligned?.children[0].checked === true, 'options: Mode, Reset plane, Done: clone, Set source, Size, Hardness, Opacity, Flow, Aligned (on), a hint: ' + opts.length);
  check(sel.value === 'plane' && !done.hidden && pick.hidden && /Drag the corners/.test(hint.textContent), '  in Modify plane: Done: clone shown, Set source hidden');
  await drag(app, [[30, 30]], { alt: true });
  check(st(app).src === null && /Choose Mode: Clone/.test(lastNote(app)), 'Alt+click in Modify plane says to switch to Clone first (and moves nothing)');
  const hover = (x, y) => { app.tool.hover({ x, y }); return app.view.stage.style.vars['--pt-cursor']; };
  check(hover(95, 1) === 'pointer' && hover(40, 40) === 'move' && hover(140, 100) === 'crosshair', 'the pointer shows what a drag would do: corner, whole plane, nothing');
  done.fire('click'); await tick();
  check(st(app).mode === 'clone' && sel.value === 'clone' && done.hidden && !pick.hidden && /Alt\+click/.test(hint.textContent), 'Done: clone switches to Clone, and the options follow');
  const n0 = app.history.index;
  await drag(app, [[60, 30], [70, 40]]);
  check(app.history.index === n0 && /First Alt\+click/.test(lastNote(app)), 'painting before a source point is set says what to do');
  pick.fire('click'); await tick();
  await drag(app, [[25, 35]]);
  check(st(app).src?.x === 25 && st(app).src.y === 35 && app.history.index === n0 && /Source point set/.test(lastNote(app)), 'Set source: the next click sets the place to copy from');
  sel.value = 'plane'; sel.fire('change');
  check(st(app).mode === 'plane' && !done.hidden, 'the Mode list switches back to Modify plane');
  check(app.tool.key({ key: 'Enter' }) === true && st(app).mode === 'clone' && app.tool.key({ key: 'Enter' }) === false, 'Enter is Done: clone in Modify plane (and left to Paint in Clone)');
}

/* ---------- a plane equal to the picture copies like the clone stamp ---------- */
{
  const tex = texture(96, 72), A = makeApp(tex), B = makeApp(tex);
  cloneMode(A);
  await drag(A, [[20, 20]], { alt: true });
  check(st(A).src?.x === 20 && /Source point set/.test(lastNote(A)), 'Alt+click sets the source point');
  const stroke = [[60, 30], [66, 36], [72, 42], [80, 50]], n0 = A.history.index;
  await drag(A, stroke);
  B.setTool('clone'); await drag(B, [[20, 20]], { alt: true }); await drag(B, stroke);
  const la = A.layer.data, lb = B.layer.data, T = tex.data;
  let diff = 0, ca = 0, cb = 0;
  for (let i = 0; i < la.length; i++) diff = Math.max(diff, Math.abs(la[i] - lb[i]));
  for (let p = 0; p < la.length; p += 4) { if (la[p] !== T[p] || la[p + 1] !== T[p + 1] || la[p + 2] !== T[p + 2]) ca++; if (lb[p] !== T[p] || lb[p + 1] !== T[p + 1] || lb[p + 2] !== T[p + 2]) cb++; }
  check(A.history.index === n0 + 1 && A.history.names()[n0] === 'Perspective clone', 'a stroke is one undo step named "Perspective clone"');
  check(diff <= 2 && ca > 300 && Math.abs(ca - cb) <= ca * 0.02, `the same stroke as Paint's clone stamp gives the same pixels: largest difference ${diff} levels, ${ca} / ${cb} pixels changed`);
  let inner = 0, worst = 0;
  for (let y = 0; y < 72; y++) for (let x = 0; x < 96; x++) {
    if (segDist(x + 0.5, y + 0.5, stroke) > 4) continue;
    inner++; const p = px(A, x, y), s = ((y - 10) * 96 + x - 40) * 4;
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(p[c] - T[s + c]));
  }
  check(inner > 250 && worst <= 1, `inside the stroke every pixel is the source pixel moved by the offset (-40, -10): ${inner} pixels, largest difference ${worst}`);
  // undo, redo, a cancelled drag
  const after = snapshot(A);
  await A.undo();
  check(same(snapshot(A), tex.data), 'undo takes the whole stroke back');
  await A.redo();
  check(same(snapshot(A), after), 'redo puts it back');
  const P = (x, y) => ({ x, y, pressure: 1, button: 0, right: false, shift: false, alt: false, ctrl: false, type: 'touch' });
  A.tool.down(P(30, 50)); A.tool.move(P(45, 60)); A.tool.move(P(55, 62));
  check(!same(snapshot(A), after), '(the drag painted)');
  A.tool.cancelDrag();
  check(same(snapshot(A), after) && A.history.index === n0 + 1 && !A.history.active, 'a cancelled drag (a second finger) takes the stroke back');
}

/* ---------- a layer smaller than the picture and moved ---------- */
{
  const mk = () => {
    const app = makeApp(image(64, 48, () => [255, 255, 255, 255]), { size: 20 }), l = app.layer, t = texture(40, 30);
    Object.assign(l, { x: 10, y: 5, width: 40, height: 30, data: new Uint8ClampedArray(t.data) });
    return app;
  };
  const A = mk(), B = mk(), stroke = [[38, 26], [46, 30]], inLayer = (x, y) => x >= 10 && y >= 5 && x < 50 && y < 35;
  cloneMode(A); await drag(A, [[14, 9]], { alt: true }); await drag(A, stroke); // copies from (x - 24, y - 17)
  B.setTool('clone'); await drag(B, [[14, 9]], { alt: true }); await drag(B, stroke);
  let diff = 0, grown = 0, fromOutside = 0, clear = 0;
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
    const a = px(A, x, y), b = px(B, x, y);
    for (let c = 0; c < 4; c++) diff = Math.max(diff, Math.abs(a[c] - b[c]));
    if (a[3] && !inLayer(x, y)) grown++;
    if (segDist(x + 0.5, y + 0.5, stroke) <= 7 && !inLayer(x - 24, y - 17)) { fromOutside++; if (!a[3]) clear++; }
  }
  check(diff <= 2 && grown > 10, `a layer smaller than the picture and moved: the same pixels as the clone stamp (largest difference ${diff}), ${grown} pixels painted beyond the layer's old edges`);
  check(fromOutside > 10 && clear === fromOutside, `  where the copy comes from outside the layer it is transparent: ${clear} of ${fromOutside} pixels`);
}

/* ---------- a floor: the copy shrinks by the ratio the plane predicts ---------- */
{
  const W = 200, H = 160, trap = [[60, 20], [140, 20], [200, 160], [0, 160]];
  const pic = image(W, H, (x, y) => y < 80 ? [200, 60, 60, 255] : ((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]);
  const app = makeApp(pic, { size: 16 });
  app.setTool(TOOL);
  const n0 = app.history.index;
  await drag(app, [[0, 0], [30, 10], [60, 20]]);
  await drag(app, [[200, 0], [170, 10], [140, 20]]);
  const q = st(app).quad;
  check(JSON.stringify(q) === JSON.stringify(trap), 'Modify plane: dragging a corner moves only that corner: ' + JSON.stringify(q));
  check(app.history.index === n0, 'changing the plane is not an undo step');
  app.tool.key({ key: 'Enter' });
  await drag(app, [[100, 124]], { alt: true });
  await drag(app, [[70, 50], [100, 50], [130, 50]]);
  const L = x => { const p = px(app, x, 50); return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]; };
  const cr = [];
  for (let x = 72; x < 128; x++) { const a = L(x), b = L(x + 1); if ((a - 128) * (b - 128) < 0) cr.push(x + 0.5 + (128 - a) / (b - a)); }
  const period = cr.length > 2 ? 2 * (cr.at(-1) - cr[0]) / (cr.length - 1) : NaN;
  const wAt = y => 80 + 120 * (y - 20) / 140, ratio = wAt(50.5) / wAt(124.5), want = 16 * ratio;
  check(cr.length >= 8 && Math.abs(period - want) / want < 0.03, `checkerboard squares 8 px wide (period 16 px) copied from the near part (row 124.5, floor ${wAt(124.5).toFixed(1)} px wide) to the far part (row 50.5, ${wAt(50.5).toFixed(1)} px wide) repeat every ${period.toFixed(2)} px; the plane predicts ${want.toFixed(2)} px (ratio ${ratio.toFixed(3)}), ${cr.length} edges measured`);
  const rows = []; for (let y = 40; y < 62; y++) { const p = px(app, 100, y); rows.push(p[0] === 200 && p[1] === 60 ? 0 : 1); }
  check(rows.slice(0, 2).every(v => !v) && rows.slice(4, 16).every(v => v) && rows.slice(20).every(v => !v), 'the copy stays inside the brush (the red far part around it is untouched)');
}

/* ---------- every copied pixel comes from the point the plane gives ---------- */
{
  const app = makeApp(positions(128), { size: 10 });
  app.setTool(TOOL);
  await drag(app, [[0, 0], [40, 16]]); await drag(app, [[128, 0], [88, 16]]);
  app.tool.key({ key: 'Enter' });
  await drag(app, [[64, 110]], { alt: true });
  const stroke = [[52, 40], [76, 40]];
  await drag(app, stroke);
  const pm = planeMap([[40, 16], [88, 16], [128, 128], [0, 128]], 128, 128), map = sourceMap(pm, planeDelta(pm, { x: 64, y: 110 }, { x: 52, y: 40 }));
  let worst = 0, count = 0, dx = 0;
  const s = [0, 0];
  for (let y = 30; y < 50; y++) for (let x = 40; x < 90; x++) {
    if (segDist(x + 0.5, y + 0.5, stroke) > 3) continue;
    map(x + 0.5, y + 0.5, s); const p = px(app, x, y);
    worst = Math.max(worst, Math.abs(p[0] / 2 - s[0]), Math.abs(p[1] / 2 - s[1])); count++;
  }
  const a = px(app, 54, 40), b = px(app, 74, 40); dx = (b[0] - a[0]) / 2 / 20;
  const wAt = y => 48 + 80 * (y - 16) / 112, sy = (px(app, 64, 40)[1]) / 2;
  check(count > 100 && worst < 0.75, `every copied pixel comes from the point the plane gives (the colours tell where they came from): ${count} pixels, largest error ${worst.toFixed(2)} px`);
  check(near(dx, wAt(sy) / wAt(40.5), 0.03), `along the far row each pixel takes ${dx.toFixed(3)} source pixels; the floor's widths predict ${(wAt(sy) / wAt(40.5)).toFixed(3)}`);
}

/* ---------- Aligned ---------- */
{
  const app = makeApp(positions(128), { size: 6 }), api = apiOf(app, ID);
  api.settings.set('aligned', true);
  cloneMode(app);
  await drag(app, [[20, 90]], { alt: true });
  await drag(app, [[60, 30], [64, 30]]);
  await drag(app, [[100, 50]]);
  const from = () => { const p = px(app, 100, 50); return [(p[0] - 1) / 2, (p[1] - 1) / 2]; };
  check(from().join() === '60,110', 'Aligned: a second stroke goes on with the first one\'s offset (copies from 60, 110): ' + from());
  await app.undo();
  api.settings.set('aligned', false);
  await drag(app, [[100, 50]]);
  check(from().join() === '20,90', 'not Aligned: each stroke starts again at the source point (20, 90): ' + from());
  api.settings.set('aligned', true);
}

/* ---------- the selection limits the copy ---------- */
{
  const tex = texture(96, 72), app = makeApp(tex), sel = makeMask(96, 72);
  for (let y = 0; y < 72; y++) for (let x = 0; x < 48; x++) sel.data[y * 96 + x] = 255;
  app.sel = sel;
  cloneMode(app);
  await drag(app, [[10, 60]], { alt: true });
  await drag(app, [[30, 30], [70, 30]]);
  let inside = 0, outside = 0;
  for (let y = 20; y < 41; y++) for (let x = 0; x < 96; x++) {
    const o = (y * 96 + x) * 4, changed = px(app, x, y).some((v, c) => v !== tex.data[o + c]);
    if (changed && x >= 48) outside++;
    if (changed && x < 48) inside++;
  }
  check(outside === 0 && inside > 150, `the selection limits the copy: ${inside} pixels changed inside it, ${outside} outside`);
}

/* ---------- crossed planes, moving the plane, Reset plane ---------- */
{
  const app = makeApp(image(128, 128, (x, y) => [x, y, 90, 255]));
  app.setTool(TOOL);
  const n0 = notesWith(app, /cannot cross/);
  await drag(app, [[128, 0], [100, 10], [-60, 140], [-80, 150]]);
  const q = st(app).quad;
  check(!goodQuad([[0, 0], [-60, 140], [128, 128], [0, 128]]), '(that corner at -60, 140 would cross the plane)');
  check(q[1].join() === '100,10' && q[0].join() === '0,0' && q[2].join() === '128,128', 'a crossed plane is refused and the last good one kept: ' + JSON.stringify(q));
  check(notesWith(app, /cannot cross/) - n0 === 1, 'and it says so once in the drag');
  await drag(app, [[60, 60], [66, 62], [70, 65]]);
  const q2 = st(app).quad;
  check(JSON.stringify(q2) === JSON.stringify([[10, 5], [110, 15], [138, 133], [10, 133]]), 'a drag inside the plane moves it all: ' + JSON.stringify(q2));
  app.tool.down({ x: 138, y: 133, type: 'mouse' }); app.tool.move({ x: 120, y: 120, type: 'mouse' }); app.tool.cancelDrag();
  check(JSON.stringify(st(app).quad) === JSON.stringify(q2), 'a cancelled corner drag puts the corner back');
  app.ext.options(TOOL).find(e => e.textContent === 'Reset plane').fire('click'); await tick();
  check(st(app).quad.join() === fullQuad(128, 128).join() && /whole picture again/.test(lastNote(app)), 'Reset plane makes it the whole picture again');
}

/* ---------- locked, hidden, quick mask, mask painting ---------- */
{
  const tex = texture(64, 48), app = makeApp(tex);
  cloneMode(app);
  await drag(app, [[10, 10]], { alt: true });
  const n0 = app.history.index, stroke = [[40, 20], [50, 30]];
  const untouched = () => same(snapshot(app), tex.data) && app.history.index === n0 && !app.history.active;
  app.layer.locked = true; await drag(app, stroke);
  check(untouched() && /locked/i.test(lastNote(app)), 'a locked layer is refused with a note: ' + lastNote(app));
  app.layer.locked = false; app.layer.visible = false; await drag(app, stroke);
  check(untouched() && /hidden/i.test(lastNote(app)), 'a hidden layer is refused with a note: ' + lastNote(app));
  app.layer.visible = true; app.quickMask = true; await drag(app, stroke);
  check(untouched() && /picture layers/.test(lastNote(app)), 'in quick mask it says the tool works on picture layers: ' + lastNote(app));
  app.quickMask = false; app.layer.mask = { x: 0, y: 0, width: 64, height: 48, data: new Uint8Array(64 * 48).fill(255), background: 255, enabled: true }; app.editMask = true;
  await drag(app, stroke);
  check(untouched() && /picture layers/.test(lastNote(app)), '  and the same when painting on a layer mask');
  app.editMask = false; delete app.layer.mask;
}

/* ---------- the horizon ---------- */
{
  const app = makeApp(image(128, 128, (x, y) => [x * 2, y * 2, 60, 255]), { size: 30 });
  app.setTool(TOOL);
  await drag(app, [[0, 0], [56, 60]]); await drag(app, [[128, 0], [72, 60]]); // a steep floor: its horizon is row 50.3
  app.tool.key({ key: 'Enter' });
  await drag(app, [[64, 20]], { alt: true });
  check(st(app).src === null && /beyond the horizon/.test(lastNote(app)), 'a source point beyond the horizon is refused: ' + lastNote(app));
  await drag(app, [[64, 120]], { alt: true });
  const n0 = app.history.index, before = snapshot(app);
  await drag(app, [[64, 30]]);
  check(app.history.index === n0 && /beyond the horizon/.test(lastNote(app)), 'a stroke that starts beyond the horizon says nothing can be copied there');
  await drag(app, [[64, 100]]); await drag(app, [[64, 52]]); // Aligned: the second stroke reaches over the horizon
  let changedAbove = 0;
  for (let y = 30; y < 50; y++) for (let x = 40; x < 90; x++) { const o = (y * 128 + x) * 4; if (app.layer.data[o] !== before[o] || app.layer.data[o + 1] !== before[o + 1]) changedAbove++; }
  check(app.history.index === n0 + 2 && changedAbove === 0, 'pixels beyond the horizon are left as they are: ' + changedAbove + ' changed');
}

/* ---------- each picture keeps its plane; a new size resets it ---------- */
{
  const app = makeApp(texture(96, 72)), api = apiOf(app, ID);
  app.setTool(TOOL);
  await drag(app, [[0, 0], [20, 10]]);
  const first = api.documentState();
  api.openDocument(createDoc(64, 48), 'second.png');
  check(st(app).quad.join() === fullQuad(64, 48).join() && st(app).mode === 'plane', 'another picture has its own plane (the whole picture)');
  await api.switchDocument(first);
  check(st(app).quad[0].join() === '20,10', 'and the first picture keeps its plane');
  setLayerImage(app, texture(80, 60)); app.ext.emit('history');
  check(st(app).quad.join() === fullQuad(80, 60).join() && /size changed/.test(lastNote(app)), 'when the picture size changes the plane covers the whole picture again: ' + lastNote(app));
}

/* ---------- marks over the picture ---------- */
{
  const app = makeApp(image(200, 160, () => [90, 90, 90, 255]));
  app.setTool(TOOL);
  await drag(app, [[0, 0], [60, 20]]); await drag(app, [[200, 0], [140, 20]]);
  const c1 = fakeCtx(); app.tool.overlay(c1, app.view);
  const grid = c1.calls.slice(0, c1.calls.findIndex(c => c[0] === 'stroke')), segs = [];
  for (let i = 0; i + 1 < grid.length; i++) if (grid[i][0] === 'moveTo' && grid[i + 1][0] === 'lineTo') segs.push([grid[i].slice(1), grid[i + 1].slice(1)]);
  const away = segs.filter(([a, b]) => Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0])), level = segs.filter(s => !away.includes(s));
  const meet = ([a, b], [c, d]) => { const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0], t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den; return [a[0] + t * r[0], a[1] + t * r[1]]; };
  const vps = away.length === 3 ? [meet(away[0], away[1]), meet(away[1], away[2]), meet(away[0], away[2])] : [];
  const vpErr = vps.length ? Math.max(...vps.map(([x, y]) => Math.hypot(x - 100, y + 73.333))) : Infinity;
  check(segs.length === 6 && away.length === 3 && vpErr < 0.01 && level.every(([a, b]) => near(a[1], b[1], 1e-6)), `the 4 x 4 grid is drawn through the plane: its lines going away meet at the vanishing point (100, -73.3) (error ${vpErr.toExponential(1)}), the others stay level`);
  check(c1.calls.filter(c => c[0] === 'rect').length === 4, 'with a handle on each corner');
  app.tool.key({ key: 'Enter' });
  await drag(app, [[100, 124]], { alt: true });
  app.view.cursor = { x: 100, y: 50 };
  const c2 = fakeCtx(); app.tool.overlay(c2, app.view);
  check(c2.calls.some(c => c[0] === 'setLineDash' && c[1].length) && c2.calls.some(c => c[0] === 'arc') && c2.props.includes('#e33'), 'in Clone mode: the plane\'s faint outline, the brush outline and the red source mark');
  check(!c2.calls.some(c => c[0] === 'rect'), '  and no handles');
}

const secs = (Date.now() - started) / 1000;
check(secs < 20, 'the test takes under 20 s: ' + secs.toFixed(1) + ' s');
process.exit(check.done() ? 1 : 0);
