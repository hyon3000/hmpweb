// Node unit tests of Paint group B (transform and view), synthetic pictures only:
// view helpers (navigator, second view), the mesh engine (render, warp shapes, mean value coordinates, as-rigid-as-possible),
// the Warp / Cage / Puppet warp sessions on a headless Paint, the worker of the mesh tools, and the Cubism filter.
// Run: node test-paint-b.mjs   (prints "N passed, M failed"; exit 1 on failure)
import { App, DEFAULT_OPTS } from './visual-viewers/paint/paint.mjs?v=a2235004';
import { Ext } from './visual-viewers/paint/ext/index.mjs?v=fb98e9f9';
import { createDoc, createLayer } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeMask } from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';
import { makeTool } from './visual-viewers/paint/paint-tools.mjs?v=6ff4752f';
import { menuDefs } from './visual-viewers/paint/paint-shell.mjs?v=72c8d443';
import { normDeg } from './visual-viewers/paint/paint-view.mjs?v=559e5be6';
import { thumbSize, sliderOf, zoomOf, clipPoly, insidePoly, viewCentre } from './visual-viewers/paint/ext/view/navigator.mjs?v=c705c14d';
import { splitAt } from './visual-viewers/paint/ext/view/views.mjs?v=8a6658c4';
import { renderMesh, gridMesh, compactMesh, meshBounds, padImage, renderJob, tapCubic } from './visual-viewers/paint/ext/transform/mesh.mjs?v=25150d24';
import * as W from './visual-viewers/paint/ext/transform/warp-model.mjs?v=6866bb2c';
import { mvc, mvcTable, applyTable, insidePolygon, polygonMask, Band, Arap, MODES, findTriangle } from './visual-viewers/paint/ext/transform/deform.mjs?v=46c60227';
import { MeshSession } from './visual-viewers/paint/ext/transform/mesh-session.mjs?v=4b796d60';
import { cubism } from './visual-viewers/paint/ext/transform/cubism.mjs?v=23029bd4';
import turnFeature from './visual-viewers/paint/ext/view/turn.mjs?v=ac58336d';
import navFeature from './visual-viewers/paint/ext/view/navigator.mjs?v=c705c14d';
import viewsFeature from './visual-viewers/paint/ext/view/views.mjs?v=8a6658c4';
import warpFeature from './visual-viewers/paint/ext/transform/warp.mjs?v=5aad3d08';
import puppetFeature from './visual-viewers/paint/ext/transform/puppet.mjs?v=61b10572';
import cageFeature from './visual-viewers/paint/ext/transform/cage.mjs?v=6ee2ea77';
import cubismFeature from './visual-viewers/paint/ext/transform/cubism.mjs?v=23029bd4';

let passed = 0, failed = 0;
const check = (name, ok, info = '') => { if (ok) passed++; else { failed++; console.log('FAIL ' + name + (info ? ' — ' + info : '')); } if (ok && process.env.VERBOSE) console.log('ok   ' + name); };
const near = (a, b, t) => Math.abs(a - b) <= t;
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data: d }; };
const px = (im, x, y) => Array.from(im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4));
const noise = (w, h, seed = 3) => { let s = seed; const r = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296; return img(w, h, () => [r() * 255, r() * 255, r() * 255, 255]); };

/* ---------- view helpers ---------- */
{
  check('normDeg keeps angles in -180..180', normDeg(190) === -170 && normDeg(-190) === 170 && normDeg(360) === 0 && normDeg(-180) === 180 && normDeg(45) === 45);
  const t = thumbSize(2000, 1000, 240, 180);
  check('navigator thumbnail fits its box and keeps the shape', t.w === 240 && t.h === 120 && near(t.k, 0.12, 1e-9), JSON.stringify(t));
  check('navigator thumbnail of a tiny picture is at most 4 times bigger', thumbSize(10, 10, 240, 180).w === 40);
  let ok = true; for (const z of [0.05, 0.37, 1, 2.5, 16]) if (Math.abs(zoomOf(sliderOf(z)) / z - 1) > 0.01) ok = false;
  check('navigator zoom slider is logarithmic and goes back and forth', ok);
  const frame = clipPoly([[-10, -10], [50, -10], [50, 30], [-10, 30]], 0, 0, 40, 20);
  check('navigator frame is cut to the copy', frame.length >= 4 && frame.every(([x, y]) => x >= 0 && x <= 40 && y >= 0 && y <= 20), JSON.stringify(frame));
  const turned = [[20, 0], [40, 20], [20, 40], [0, 20]];
  check('navigator: inside a turned frame', insidePoly(turned, 20, 20) && !insidePoly(turned, 2, 2));
  check('navigator: the view centre in picture pixels', JSON.stringify(viewCentre({ W: 400, H: 300, px: 50, py: -100, zoom: 2 })) === JSON.stringify({ x: 75, y: 125 }));
  const r = { left: 100, top: 50, width: 800, height: 400 };
  check('second view: the bar stays between 15 % and 85 %', splitAt(r, 500, 0, 'h') === 50 && splitAt(r, 0, 0, 'h') === 15 && splitAt(r, 0, 1000, 'v') === 85);
}

/* ---------- mesh rendering ---------- */
{
  const src = noise(32, 24), ident = gridMesh(0, 0, 32, 24, 4, 3);
  const out = renderMesh(src, { uv: ident.uv, xy: ident.uv, tris: ident.tris }, { width: 32, height: 24, data: new Uint8ClampedArray(32 * 24 * 4) });
  let diff = 0; for (let i = 0; i < out.data.length; i++) diff = Math.max(diff, Math.abs(out.data[i] - src.data[i]));
  check('an unmoved mesh gives the exact picture (bilinear)', diff === 0, 'max diff ' + diff);
  const outC = renderMesh(src, { uv: ident.uv, xy: ident.uv, tris: ident.tris }, { width: 32, height: 24, data: new Uint8ClampedArray(32 * 24 * 4) }, { quality: 'bicubic' });
  diff = 0; for (let i = 0; i < outC.data.length; i++) diff = Math.max(diff, Math.abs(outC.data[i] - src.data[i]));
  check('an unmoved mesh gives the exact picture (bicubic)', diff <= 1, 'max diff ' + diff);
  const xy = Float64Array.from(ident.uv, (v, i) => v + (i % 2 ? 2 : 5));
  const moved = renderMesh(src, { uv: ident.uv, xy, tris: ident.tris }, { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4) });
  check('a mesh moved by whole pixels moves the picture exactly', JSON.stringify(px(moved, 5 + 7, 2 + 9)) === JSON.stringify(px(src, 7, 9)) && px(moved, 2, 1)[3] === 0);
  // halved: 2 x 2 supersampling averages the checkerboard to grey
  const cb = img(64, 64, (x, y) => (x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]), g = gridMesh(0, 0, 64, 64, 4, 4);
  const half = renderMesh(cb, { uv: g.uv, xy: Float64Array.from(g.uv, v => v / 2), tris: g.tris }, { width: 32, height: 32, data: new Uint8ClampedArray(32 * 32 * 4) });
  let lo = 255, hi = 0; for (let y = 4; y < 28; y++) for (let x = 4; x < 28; x++) { const v = px(half, x, y)[0]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  check('a squeezed mesh is sampled more (a fine checkerboard turns grey, no flicker)', lo > 100 && hi < 155, lo + '..' + hi);
  // no holes between triangles of a turned mesh
  const flat = img(40, 40, () => [200, 50, 50, 255]), gm = gridMesh(0, 0, 40, 40, 8, 8), a = 0.4, c = Math.cos(a), s = Math.sin(a);
  const rot = Float64Array.from(gm.uv); for (let i = 0; i < rot.length; i += 2) { const x = gm.uv[i] - 20, y = gm.uv[i + 1] - 20; rot[i] = 30 + x * c - y * s; rot[i + 1] = 30 + x * s + y * c; }
  const ro = renderMesh(padImage(flat, 2), { uv: Float64Array.from(gm.uv, v => v + 2), xy: rot, tris: gm.tris }, { width: 60, height: 60, data: new Uint8ClampedArray(60 * 60 * 4) });
  let holes = 0; for (let y = 22; y < 38; y++) for (let x = 22; x < 38; x++) if (px(ro, x, y)[3] < 250) holes++;
  check('a turned mesh has no gaps between its triangles', holes === 0, holes + ' gaps');
  const wx = new Float64Array(4), wy = new Float64Array(4), acc = new Float64Array(4); tapCubic(src.data, 32, 24, 7, 9, 1, acc, wx, wy);
  check('the bicubic tap at a pixel centre is that pixel', near(acc[0] * 255 / acc[3], px(src, 7, 9)[0], 0.6));
  const cm = compactMesh(gm.uv, gm.tris.slice(0, 6));
  check('compactMesh keeps only used points, in order', cm.uv.length === 8 && cm.tris.length === 6 && Math.max(...cm.tris) === 3);
  check('meshBounds is the box of the moved points', JSON.stringify(meshBounds(rot, gm.tris)) === JSON.stringify((() => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < rot.length; i += 2) { x0 = Math.min(x0, rot[i]); x1 = Math.max(x1, rot[i]); y0 = Math.min(y0, rot[i + 1]); y1 = Math.max(y1, rot[i + 1]); } return { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1) - Math.floor(x0), h: Math.ceil(y1) - Math.floor(y0) }; })()));
}

/* ---------- warp shapes ---------- */
{
  const box = { x: 10, y: 20, w: 200, h: 100 }, net = W.flatNet(box), st = { style: 'custom' };
  const m = W.warpMesh(box, st, net, 8); let err = 0; for (let i = 0; i < m.uv.length; i++) err = Math.max(err, Math.abs(m.uv[i] - m.xy[i]));
  check('warp: the unchanged grid is the identity', err < 1e-9, 'err ' + err);
  const before = W.evalNet(net, 0.3, 0.6), net2 = W.dragSurface(net, 0.3, 0.6, 7, -4), after = W.evalNet(net2, 0.3, 0.6);
  check('warp: dragging inside moves the point under the pointer exactly', near(after[0] - before[0], 7, 1e-9) && near(after[1] - before[1], -4, 1e-9));
  check('warp: dragging inside keeps the corners', [0, 3, 12, 15].every(q => net2[q * 2] === net[q * 2] && net2[q * 2 + 1] === net[q * 2 + 1]));
  const loc = W.locate(box, st, net2, ...W.evalNet(net2, 0.42, 0.77));
  check('warp: locate finds u, v under a point', loc && near(loc.u, 0.42, 1e-4) && near(loc.v, 0.77, 1e-4), JSON.stringify(loc));
  let idOk = true;
  for (const [id] of W.STYLES) { if (id === 'custom') continue; for (const [u, v] of [[0, 0], [0.3, 0.8], [1, 1]]) { const p = W.stylePoint(box, { style: id, bend: 0 }, u, v); if (!near(p[0], box.x + u * box.w, 1e-6) || !near(p[1], box.y + v * box.h, 1e-6)) idOk = false; } }
  check('warp: every style with Bend 0 leaves the picture as it is', idOk);
  const arch = W.stylePoint(box, { style: 'arch', bend: 50 }, 0.5, 0), arcL = W.stylePoint(box, { style: 'arc-lower', bend: 50 }, 0.5, 0);
  check('warp: Arch lifts the middle of the top edge, Arc lower keeps it', near(arch[1], box.y - 25, 1e-6) && near(arcL[1], box.y, 1e-6));
  const arc = W.stylePoint(box, { style: 'arc', bend: 50 }, 0, 0.5), arcM = W.stylePoint(box, { style: 'arc', bend: 50 }, 0.5, 0.5);
  check('warp: Arc bends the ends down (a rainbow) and keeps the middle', arc[1] > box.y + 50 + 10 && near(arcM[1], box.y + 50, 1e-6) && near(arcM[0], box.x + 100, 1e-6));
  const vert = W.stylePoint(box, { style: 'arch', bend: 50, vertical: true }, 0, 0.5);
  check('warp: Vertical turns the style a quarter (the sides arch instead of the top and bottom)', near(vert[1], box.y + 50, 1e-6) && near(Math.abs(vert[0] - box.x), 50, 1e-6), JSON.stringify(vert));
  let fitErr = 0; const fit = W.fitNet(box, { style: 'arch', bend: 40 });
  for (let j = 0; j <= 10; j++) for (let i = 0; i <= 10; i++) { const a = W.evalNet(fit, i / 10, j / 10), b = W.stylePoint(box, { style: 'arch', bend: 40 }, i / 10, j / 10); fitErr = Math.max(fitErr, Math.hypot(a[0] - b[0], a[1] - b[1])); }
  check('warp: a style becomes control points that follow it (Arch within 1 px)', fitErr < 1, 'err ' + fitErr.toFixed(3));
}

/* ---------- mean value coordinates ---------- */
{
  const L = [0, 0, 100, 0, 100, 40, 40, 40, 40, 100, 0, 100]; // an L shape (not convex)
  let ok = true, sumOk = true;
  for (const [x, y] of [[10, 10], [80, 20], [20, 80], [39, 39], [5, 95]]) { const w = mvc(L, x, y); let sx = 0, sy = 0, s = 0; for (let i = 0; i < 6; i++) { sx += w[i] * L[i * 2]; sy += w[i] * L[i * 2 + 1]; s += w[i]; } if (!near(sx, x, 1e-9) || !near(sy, y, 1e-9)) ok = false; if (!near(s, 1, 1e-12)) sumOk = false; }
  check('mean value coordinates add up to 1 and give the point back (concave cage)', ok && sumOk);
  const onEdge = mvc(L, 50, 0), atCorner = mvc(L, 100, 40);
  check('mean value coordinates on an edge and at a corner', near(onEdge[0], 0.5, 1e-9) && near(onEdge[1], 0.5, 1e-9) && atCorner[2] === 1);
  const pts = Float64Array.from([10, 10, 80, 20, 20, 80]), tab = mvcTable(L, pts), moved = L.map((v, i) => i % 2 ? v * 0.5 + 3 : v * 2 - 7), res = applyTable(tab, moved, 3);
  check('a cage moved by an affine map moves the inside the same way', near(res[0], 13, 1e-9) && near(res[1], 8, 1e-9) && near(res[4], 33, 1e-9) && near(res[5], 43, 1e-9));
  const mask = polygonMask(Float64Array.from([10, 10, 50, 10, 50, 30, 10, 30]), { x: 0, y: 0, w: 60, h: 40 }); let area = 0; for (const v of mask) area += v / 255;
  check('cage mask: area of a 40 x 20 box', near(area, 800, 1), area.toFixed(2));
  check('insidePolygon', insidePolygon(L, 20, 80) && !insidePolygon(L, 80, 80));
}

/* ---------- as rigid as possible ---------- */
{
  // banded Cholesky against a plain solve
  const n = 12, bw = 2, B = new Band(n, bw), A = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = Math.max(0, i - bw); j <= i; j++) { const v = i === j ? 6 + i * 0.1 : -1 / (1 + i + j); B.add(i, j, v); A[i][j] = A[j][i] = v; }
  const b = Float64Array.from({ length: n }, (_, i) => Math.sin(i)); B.factor(); const x = B.solve(b);
  let res = 0; for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < n; j++) s += A[i][j] * x[j]; res = Math.max(res, Math.abs(s - b[i])); }
  check('banded Cholesky solves the system', res < 1e-10, 'residual ' + res);
  const g = gridMesh(0, 0, 100, 20, 20, 4), rest = g.uv, arap = new Arap(rest, g.tris), cur = new Float64Array(rest);
  const pin = (x, y, tx, ty) => { const f = findTriangle(rest, g.tris, x, y); return { t: f.t, b: f.b, x: tx, y: ty }; };
  // a rigid move of all pins moves everything rigidly
  const ang = 0.5, c = Math.cos(ang), s = Math.sin(ang), T = (x, y) => [50 + (x - 50) * c - (y - 10) * s + 7, 10 + (x - 50) * s + (y - 10) * c - 3];
  arap.setPins([[2, 2], [98, 18], [50, 10]].map(([x, y]) => pin(x, y, ...T(x, y))));
  arap.solve(cur, 300, 0);
  let e = 0; for (let i = 0; i < rest.length; i += 2) { const t = T(rest[i], rest[i + 1]); e = Math.max(e, Math.hypot(cur[i] - t[0], cur[i + 1] - t[1])); }
  check('as rigid as possible: pins moved rigidly move the whole mesh rigidly', e < 0.05, 'err ' + e.toFixed(4));
  // bending a bar: rigid keeps the edges' lengths far better than distort
  const bend = mode => { const a = new Arap(rest, g.tris), q = new Float64Array(rest); a.setPins([pin(1, 10, 1, 10), pin(5, 10, 5, 10), pin(99, 10, 80, 50)]); for (let k = 0; k < 40; k++) a.solve(q, 5, MODES[mode]); return q; };
  const stretch = q => { let s2 = 0, k = 0; for (let t = 0; t < g.tris.length; t += 3) for (let e2 = 0; e2 < 3; e2++) { const i = g.tris[t + e2] * 2, j = g.tris[t + (e2 + 1) % 3] * 2, l0 = Math.hypot(rest[i] - rest[j], rest[i + 1] - rest[j + 1]), l1 = Math.hypot(q[i] - q[j], q[i + 1] - q[j + 1]); s2 += Math.abs(l1 / l0 - 1); k++; } return s2 / k; };
  const sr = stretch(bend('rigid')), sd = stretch(bend('distort'));
  check('as rigid as possible: a bent bar keeps its edge lengths (rigid)', sr < 0.08, 'mean stretch ' + sr.toFixed(3));
  check('  distort lets the parts grow or shrink more than rigid', sd > sr, sd.toFixed(3) + ' vs ' + sr.toFixed(3));
  const q = bend('normal'), tip = findTriangle(rest, g.tris, 99, 10), tv = [0, 1, 2].reduce((a2, k) => [a2[0] + tip.b[k] * q[g.tris[tip.t * 3 + k] * 2], a2[1] + tip.b[k] * q[g.tris[tip.t * 3 + k] * 2 + 1]], [0, 0]);
  check('as rigid as possible: the dragged pin is where it was put', Math.hypot(tv[0] - 80, tv[1] - 50) < 0.5, JSON.stringify(tv));
  // two separate parts, a pin on one: the other stays where it is
  const g1 = gridMesh(0, 0, 20, 20, 2, 2), g2 = gridMesh(50, 0, 20, 20, 2, 2), uv = new Float64Array([...g1.uv, ...g2.uv]), tris = Uint32Array.from([...g1.tris, ...Array.from(g2.tris, t => t + 9)]);
  const a2 = new Arap(uv, tris), q2 = new Float64Array(uv); const f2 = findTriangle(uv, tris, 10, 10); a2.setPins([{ t: f2.t, b: f2.b, x: 15, y: 13 }]); a2.solve(q2, 20, 0);
  let still = 0, movedOk = true; for (let i = 18; i < 36; i++) still = Math.max(still, Math.abs(q2[i] - uv[i])); for (let i = 0; i < 18; i += 2) if (!near(q2[i] - uv[i], 5, 0.05) || !near(q2[i + 1] - uv[i + 1], 3, 0.05)) movedOk = false;
  check('as rigid as possible: one pin moves its part, a part without pins stays put', still < 1e-3 && movedOk, 'still ' + still);
}

/* ---------- headless Paint ---------- */
function headlessApp(features, { w = 40, h = 30 } = {}) {
  const app = Object.create(App.prototype), notes = [];
  Object.assign(app, {
    dialog: null, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [],
    sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(),
    working: 0, refreshPanels() {}, doc: createDoc(w, h), active: 0, notes,
  });
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage, zooms: [], fitted: null, mirrors: new Set(),
    clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y,
    zoomStep(d) { this.zooms.push(d); this.zoom *= d > 0 ? 2 : 0.5; }, fitRect(r) { this.fitted = r; }, fit() {}, actual() { this.zoom = 1; } };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
{
  const feats = [turnFeature, navFeature, viewsFeature, warpFeature, puppetFeature, cageFeature, cubismFeature];
  const app = headlessApp(feats, { w: 60, h: 40 });
  check('group B features load in a headless Paint', app.ext.features.length === feats.length, app.ext.features.map(f => f.feature.id).join());
  check('Warp, Puppet warp and Cage are tools in the Move group of the toolbox', ['warp', 'puppet', 'cage'].every(id => app.ext.tool(id)?.group === 'move'));
  check('the Rotate view tool is in the Hand group (placed after the magnifier, which keeps its place after the hand)', app.ext.tool('rotate-view')?.group === 'hand' && app.ext.tool('rotate-view')?.after === 'magnifier');
  { const t = app.ext.tool('rotate-view').create(app.ext.api ?? null); check('  it turns the view with a drag (the pointer code does it for turnsView)', t.turnsView === true); }
  const items = (await app.ext.allMenuItems()).map(m => m.path.join(' > '));
  for (const want of ['Edit > Transform > Warp', 'Edit > Transform > Puppet warp', 'Edit > Transform > Cage', 'Window > New view', 'Window > Navigator', 'View > Rotate view > Turn 15° right'])
    check('menu item ' + want, items.includes(want), items.filter(s => /Transform|Window|Rotate/.test(s)).join(' | '));
  check('Cubism is in Effects > Artistic', !!app.ext.filter('transform.cubism') && app.ext.filter('transform.cubism').group === 'Artistic');

  // a session: the selection (a red square) moved 5 px right by a mesh; the hole is see-through
  const L = createLayer(60, 40, { name: 'Layer 1' }); for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) L.data.set([230, 20, 20, 255], (y * 60 + x) * 4);
  app.doc.layers = [L]; app.active = 0; app.advanced = true;
  const sel = makeMask(60, 40, 0); for (let y = 8; y < 22; y++) for (let x = 8; x < 22; x++) sel.data[y * 60 + x] = 255; app.sel = sel;
  const paint = app.ext.features.find(f => f.feature.id === 'transform.warp').api;
  const ses = new MeshSession(paint, 'Warp');
  check('session: lifts the selection', ses.start() && ses.rect.x === 8 && ses.rect.w === 14, JSON.stringify(ses.rect));
  const gm = gridMesh(ses.rect.x - 1, ses.rect.y - 1, ses.rect.w + 2, ses.rect.h + 2, 2, 2), mesh = { uv: gm.uv, xy: Float64Array.from(gm.uv, (v, i) => i % 2 ? v : v + 5), tris: gm.tris };
  ses.showMesh(mesh); // (no screen here: draws nothing, must not fail)
  ses.applyNow(mesh, 'bilinear');
  const at = (x, y) => Array.from(L.data.subarray((y * 60 + x) * 4, (y * 60 + x) * 4 + 4));
  check('session: the part moved 5 px', at(16, 15)[0] === 230 && at(24, 15)[0] === 230 && at(24, 15)[3] === 255, JSON.stringify([at(16, 15), at(24, 15)]));
  check('  the place it left is see-through on a normal layer', at(11, 15)[3] === 0, JSON.stringify(at(11, 15)));
  check('  one undo step named Warp', app.history.names().at(-1) === 'Warp', JSON.stringify(app.history.names()));
  app.undo();
  check('  undo brings the picture back', at(11, 15)[0] === 230 && at(24, 15)[3] === 0);
  // the Background layer in simple view: the hole gets colour 2
  L.name = 'Background'; app.advanced = false; app.colors.bg = [10, 200, 10, 255];
  const s2 = new MeshSession(paint, 'Warp'); s2.start(); s2.applyNow(mesh, 'bilinear');
  check('session: in the simple view the hole is colour 2', JSON.stringify(at(11, 15)) === JSON.stringify([10, 200, 10, 255]), JSON.stringify(at(11, 15)));
  app.undo(); app.advanced = true; L.name = 'Layer 1'; app.sel = null;
  // the job for the worker gives the same pixels as the page, and the worker answers in the protocol
  const s3 = new MeshSession(paint, 'Warp'); s3.start();
  const g3 = gridMesh(s3.rect.x - 1, s3.rect.y - 1, s3.rect.w + 2, s3.rect.h + 2, 3, 3), m3 = { uv: g3.uv, xy: Float64Array.from(g3.uv, (v, i) => v + (i % 2 ? 1.5 : -2.25)), tris: g3.tris };
  const job = s3.job(m3, 'bicubic'), pageImg = renderJob({ ...job, base: { ...job.base, data: new Uint8ClampedArray(job.base.data) } });
  const posted = []; let handler = null;
  globalThis.self = { addEventListener: (t, f) => { if (t === 'message') handler = f; }, postMessage: m => posted.push(m) };
  await import('./visual-viewers/paint/ext/transform/mesh-worker.mjs?v=d1313acc');
  check('mesh worker says it is ready', posted[0]?.ready === true);
  handler({ data: { n: 7, ...job } });
  const last = posted.at(-1);
  check('mesh worker answers with progress, then the picture', posted.some(m => m.n === 7 && m.progress !== undefined) && last.n === 7 && last.img?.width === pageImg.width);
  let wd = 0; for (let i = 0; i < pageImg.data.length; i++) wd = Math.max(wd, Math.abs(pageImg.data[i] - last.img.data[i]));
  check('  the same pixels as the page fallback', wd === 0, 'max diff ' + wd);
  s3.end(); delete globalThis.self;
  // an empty layer says so
  const empty = createLayer(60, 40, { name: 'Empty' }); app.doc.layers.push(empty); app.active = 1; app.shell.message('');
  const s4 = new MeshSession(paint, 'Warp');
  check('session: an empty layer gives a note, not an error', s4.start() === false && app.notes.some(([t]) => /empty/i.test(t)), JSON.stringify(app.notes.slice(-2)));
}

/* ---------- cubism ---------- */
{
  const split = img(80, 60, x => x < 40 ? [220, 30, 30, 255] : [30, 30, 220, 255]);
  const a = cubism(split, { tileSize: 8, saturation: 2.5, background: '#000000', seed: 4 }), b = cubism(split, { tileSize: 8, saturation: 2.5, background: '#000000', seed: 4 }), c = cubism(split, { tileSize: 8, saturation: 2.5, background: '#000000', seed: 5 });
  check('cubism: the same seed gives the same picture, another seed another', a.data.every((v, i) => v === b.data[i]) && a.data.some((v, i) => v !== c.data[i]));
  let redLeft = 0, blueRight = 0, black = 0, n = 0;
  for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) { const p = px(a, x, y); n++; if (x < 32 && p[0] > p[2] + 60) redLeft++; if (x >= 48 && p[2] > p[0] + 60) blueRight++; if (p[0] + p[1] + p[2] < 40) black++; }
  check('cubism: squares take the colour under them', redLeft > 32 * 60 * 0.7 && blueRight > 32 * 60 * 0.7, redLeft + ' / ' + blueRight);
  check('cubism: at the usual tile saturation the squares cover nearly everything', black < n * 0.05, black + ' of ' + n);
  const small = cubism(split, { tileSize: 8, saturation: 0.8, background: '#000000', seed: 4 }); let gaps = 0;
  for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) { const p = px(small, x, y); if (p[0] + p[1] + p[2] < 40) gaps++; }
  check('cubism: low tile saturation gives small squares with the background between them', gaps > n * 0.3, gaps + ' of ' + n);
  const rough = im => { let d = 0; for (let y = 0; y < im.height; y++) for (let x = 1; x < im.width; x++) { const o = (y * im.width + x) * 4; d += Math.abs(im.data[o] - im.data[o - 4]) + Math.abs(im.data[o + 1] - im.data[o - 3]); } return d / (im.width * im.height); };
  const nz = noise(120, 90, 9), r25 = rough(cubism(nz, { tileSize: 8, saturation: 2.5, seed: 2 })), r6 = rough(cubism(nz, { tileSize: 8, saturation: 6, seed: 2 }));
  check('cubism: high tile saturation gives bigger squares (fewer edges)', r6 < r25 * 0.75, r6.toFixed(1) + ' vs ' + r25.toFixed(1));
  const clear = img(30, 30, () => [255, 0, 0, 0]), cc = cubism(clear, { tileSize: 6, transparent: true });
  check('cubism: nothing is drawn over transparent parts', cc.data.every((v, i) => i % 4 !== 3 || v === 0));
  const bg = cubism(img(20, 20, () => [0, 0, 0, 0]), { background: '#ff8800' });
  check('cubism: the background colour fills the rest', JSON.stringify(px(bg, 5, 5)) === JSON.stringify([255, 136, 0, 255]));
}

console.log(`paint group B: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
