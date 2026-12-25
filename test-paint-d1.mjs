// Paint phase 2, group D1 (selection and paths): selection to path (trace), the path model with sub-paths and independent
// handles, path undo steps, the Pen tool, the Direct selection tool, path boolean operations, Paste into / Paste outside,
// the Magnetic lasso (live-wire) and the Quick selection brush. Synthetic pictures only; no browser and no workers (the
// features then do the work on the page, with the same code the workers run).
// Run: node test-paint-d1.mjs
import { App, DEFAULT_OPTS } from './visual-viewers/paint/paint.mjs?v=a2235004';
import { Ext } from './visual-viewers/paint/ext/index.mjs?v=fb98e9f9';
import { FEATURES } from './visual-viewers/paint/ext/features.mjs?v=fb98e9f9';
import { createDoc, getPixel } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeMask, rectMask, ellipseMask, polygonMask, combine, maskContours, polygonMaskBox } from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';
import { makeTool, pathCommands, pathPolygon, pathPolygons, handleIn, clonePath } from './visual-viewers/paint/paint-tools.mjs?v=6ff4752f';
import { installPathCommands, pathMask } from './visual-viewers/paint/paint-layers.mjs?v=fec5ddf4';
import { menuDefs, TOOLBOX } from './visual-viewers/paint/paint-shell.mjs?v=72c8d443';
import { traceMask, fitOutline } from './visual-viewers/paint/ext/paths/trace.mjs?v=47733ede';
import * as PM from './visual-viewers/paint/ext/paths/path-model.mjs?v=3b02e9c6';
import { combinePaths, mergePath } from './visual-viewers/paint/ext/paths/boolean.mjs?v=6a93196c';
import { edgeCost, LassoTrace, LiveWire } from './visual-viewers/paint/ext/select/livewire.mjs?v=d1f33fa4';
import { quickSelect, planLevel, FINAL_PX } from './visual-viewers/paint/ext/select/quick-select-core.mjs?v=30e65593';
import magnetic, { spacingFor, edgeMaps } from './visual-viewers/paint/ext/select/magnetic-lasso.mjs?v=a9bc2f97';
import fromSelection from './visual-viewers/paint/ext/paths/from-selection.mjs?v=a3620699';
import directSelect from './visual-viewers/paint/ext/paths/direct-select.mjs?v=03c98df8';
import combineFeature from './visual-viewers/paint/ext/paths/combine.mjs?v=433e462d';
import pasteInto from './visual-viewers/paint/ext/select/paste-into.mjs?v=af6c1fcc';
import quick from './visual-viewers/paint/ext/select/quick-select.mjs?v=a2a6e277';
import showPath from './visual-viewers/paint/ext/paths/show-path.mjs?v=358aa734';

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log("FAIL", msg); } if (process.env.D1_VERBOSE) console.log(ok ? "ok  " : "FAIL", msg); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 30000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) return false; await sleep(5); } return true; }

/* ---------- a Paint window without a browser (as in test-paint-ext.mjs) ---------- */
class FakeEl {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, listeners: {}, className: '', value: '', checked: false, textContent: '', title: '', disabled: false, hidden: false, type: '' }); this.classList = { set: new Set(), add: c => this.classList.set.add(c), remove: c => this.classList.set.delete(c), toggle: (c, on) => (on ?? !this.classList.set.has(c)) ? this.classList.set.add(c) : this.classList.set.delete(c), contains: c => this.classList.set.has(c) }; }
  append(...k) { this.children.push(...k); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
}
globalThis.Path2D ??= class { moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} closePath() {} arc() {} rect() {} ellipse() {} addPath() {} };
globalThis.document ??= { createElement: t => new FakeEl(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new FakeEl('head') };

function headlessApp(features, { w = 120, h = 90 } = {}) {
  const app = Object.create(App.prototype), notes = [];
  Object.assign(app, {
    dialog: null, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [],
    sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(),
    working: 0, refreshPanels() {}, doc: createDoc(w, h), active: 0, notes,
  });
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage, cursor: null,
    clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y, viewMatrix: () => [1, 0, 0, 1, 0, 0], fit() {}, actual() {} };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  installPathCommands(app);
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
const lastNote = app => app.notes.at(-1)?.[0] || '';
const done = app => app.history.names().slice(0, app.history.index); // the steps undo would take back (not the redo ones)
const last = app => done(app).at(-1);
const P = (x, y, o = {}) => ({ x, y, shift: false, alt: false, ctrl: false, type: 'mouse', clientX: x, clientY: y, ...o });
const iouOf = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { const x = a[k] >= 128, y = b[k] >= 128; if (x && y) i++; if (x || y) u++; } return u ? i / u : 1; };
const areaOf = m => { let s = 0; for (const v of m.data) s += v; return s / 255; };
const menuItems = async (app, name) => { let items = app.shell.menus.find(([n]) => n === name)?.[1]; if (typeof items === 'function') items = await items(); return items || []; };
// a 2D context that takes every drawing call (the overlays must draw without throwing)
const fakeCtx = () => new Proxy({ calls: 0 }, { get: (o, k) => k in o ? o[k] : (...a) => { o.calls++; return { addColorStop() {} }; }, set: (o, k, v) => { o[k] = v; return true; } });
const fakeView = c => ({ viewMatrix: () => [1, 0, 0, 1, 0, 0], zoom: 1, dpr: 1, sx: x => x, sy: y => y, cursor: c || null });
let seed = 5; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
// a disk on a noisy, textured background
function diskScene(W, H, { cx, cy, r, noise = 18, fg = [200, 70, 60], bg = [90, 120, 140] }) {
  const d = new Uint8ClampedArray(W * H * 4), inside = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, cov = Math.max(0, Math.min(1, r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5));
    const t = 25 * Math.sin(x * 0.35) * Math.sin(y * 0.27) + 15 * Math.sin((x + y) * 0.9);
    for (let k = 0; k < 3; k++) d[p * 4 + k] = (bg[k] + t + gauss() * noise) * (1 - cov) + (fg[k] + gauss() * noise * 0.8) * cov;
    d[p * 4 + 3] = 255; inside[p] = cov >= 0.5 ? 255 : 0;
  }
  return { img: { width: W, height: H, data: d }, inside };
}
const sqPts = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]].map(([a, b]) => ({ x: a, y: b, hx: 0, hy: 0 }));
const sq = (x, y, s, name = 'S') => ({ name, closed: true, points: sqPts(x, y, s) });

/* ---------- the features are listed once, in the D1 part of features.mjs ---------- */
{
  const ids = [];
  for (const load of FEATURES) { const src = String(load); if (/\/(paths|select)\//.test(src)) ids.push((await load()).default.id); }
  check(JSON.stringify(ids) === JSON.stringify(['paths.from-selection', 'paths.direct-select', 'paths.combine', 'paths.show-path', 'select.paste-into', 'select.magnetic-lasso', 'select.quick-select']), 'the seven D1 features are registered: ' + ids.join(', '));
}

/* ---------- mask outlines (marching squares) ---------- */
{
  const m = rectMask(60, 40, 10, 5, 30, 25), cs = maskContours(m);
  check(cs.length === 1 && cs[0].area > 0, 'a rectangle has one outer outline');
  const xs = cs[0].points.map(p => p[0]), ys = cs[0].points.map(p => p[1]);
  check(near(Math.min(...xs), 10) && near(Math.max(...xs), 30) && near(Math.min(...ys), 5) && near(Math.max(...ys), 25), 'the outline runs along the pixel borders');
  const ring = combine(ellipseMask(80, 80, 10, 10, 70, 70), ellipseMask(80, 80, 25, 25, 55, 55), 'subtract'), rc = maskContours(ring);
  check(rc.length === 2 && rc.filter(c => c.area > 0).length === 1 && rc.filter(c => c.area < 0).length === 1, 'a ring has an outer outline and a hole');
  const soft = makeMask(80, 80); for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) soft.data[y * 80 + x] = Math.max(0, Math.min(255, (25 - Math.hypot(x + 0.5 - 40, y + 0.5 - 40)) * 255 + 127.5));
  const radii = maskContours(soft)[0].points.map(([x, y]) => Math.hypot(x - 40, y - 40));
  check(Math.max(...radii.map(r => Math.abs(r - 25))) < 0.1, 'a soft edge gives the outline at sub-pixel accuracy: ' + Math.max(...radii.map(r => Math.abs(r - 25))).toFixed(3));
  const chk = makeMask(4, 4); chk.data[1 * 4 + 1] = 255; chk.data[2 * 4 + 2] = 255;
  const cc = maskContours(chk);
  check(cc.length >= 1 && cc.every(c => c.points.length >= 4 && c.area > 0), 'two pixels touching at a corner (a saddle) give closed outer outlines: ' + cc.length);
  check(maskContours(makeMask(10, 10)).length === 0, 'an empty mask has no outline');
  const box = polygonMaskBox(100, 100, [[10, 10], [30, 12], [20, 40]]);
  check(box && box.x === 10 && box.y === 10 && box.w === 20 && box.h === 30, 'polygonMaskBox covers only the polygon: ' + JSON.stringify(box && { x: box.x, y: box.y, w: box.w, h: box.h }));
}

/* ---------- selection to path: tracing ---------- */
{
  const r = traceMask(rectMask(200, 160, 20, 30, 120, 90), { tolerance: 2 });
  check(r.length === 1 && r[0].points.length === 4, 'a rectangle becomes four anchor points: ' + r[0]?.points.length);
  const corners = r[0].points.map(q => q.x + ',' + q.y).sort().join(' ');
  check(corners === '120,30 120,90 20,30 20,90', 'at the exact corners: ' + corners);
  check(r[0].points.every(q => !q.hx && !q.hy && q.ix === undefined), 'with straight sides (no handles)');
  const ell = ellipseMask(200, 160, 30, 20, 150, 120), e = traceMask(ell, { tolerance: 2 }), ep = PM.pathFromSubs('e', e), eIoU = iouOf(pathMask(ep, 200, 160).data, ell.data);
  check(e.length === 1 && e[0].points.length >= 2 && e[0].points.length <= 8, 'an ellipse becomes a few anchors: ' + e[0]?.points.length);
  check(eIoU > 0.985, 'the traced ellipse covers the selection: IoU ' + eIoU.toFixed(4));
  check(e[0].points.every(q => PM.isSmooth(q)), 'every anchor of the ellipse is smooth');
  const ring = combine(ellipseMask(200, 160, 30, 10, 170, 150), ellipseMask(200, 160, 70, 50, 130, 110), 'subtract'), rr = traceMask(ring, { tolerance: 2 });
  check(rr.length === 2 && rr[0].op === 'add' && rr[1].op === 'subtract', 'a ring: the outline adds and the hole subtracts, the outline first');
  check(iouOf(pathMask(PM.pathFromSubs('r', rr), 200, 160).data, ring.data) > 0.97, 'the ring path makes the ring selection again');
  const star = polygonMask(200, 160, Array.from({ length: 10 }, (_, i) => { const rad = i % 2 ? 30 : 70, a = i * Math.PI / 5 - Math.PI / 2; return [100 + rad * Math.cos(a), 80 + rad * Math.sin(a)]; }));
  const st = traceMask(star, { tolerance: 2 });
  check(st.length === 1 && st[0].points.length === 10, 'a star keeps its ten corners: ' + st[0]?.points.length);
  const hard = ellipseMask(200, 160, 30, 20, 150, 120, false), lo = traceMask(hard, { tolerance: 0.5 }), hi = traceMask(hard, { tolerance: 6 });
  check(lo[0].points.length > hi[0].points.length, 'a lower tolerance follows more closely with more anchors: ' + lo[0].points.length + ' > ' + hi[0].points.length);
  const specks = makeMask(50, 50); specks.data[5 * 50 + 5] = 255; specks.data[20 * 50 + 20] = 255; for (let y = 30; y < 45; y++) for (let x = 30; x < 45; x++) specks.data[y * 50 + x] = 255;
  check(traceMask(specks, { tolerance: 2 }).length === 1, 'single-pixel specks are left out at tolerance 2');
  check(traceMask(specks, { tolerance: 0.5 }).length === 3, 'and kept at tolerance 0.5');
  const loop = fitOutline(Array.from({ length: 200 }, (_, i) => [50 + 30 * Math.cos(i / 200 * 2 * Math.PI), 50 + 30 * Math.sin(i / 200 * 2 * Math.PI)]), { tolerance: 1 });
  const err = Math.max(...PM.flattenSub({ points: loop, closed: true }, 0.05).map(([x, y]) => Math.abs(Math.hypot(x - 50, y - 50) - 30)));
  check(loop.length >= 2 && err < 0.5, 'a circle outline is fitted within the tolerance: ' + err.toFixed(3) + ' px with ' + loop.length + ' anchors');
  // a big, busy selection in reasonable time (Paint does this in a worker with a progress bar)
  const big = makeMask(1200, 900); for (let k = 0; k < 40; k++) { const cx = 60 + (k % 8) * 140, cy = 80 + Math.floor(k / 8) * 170, e2 = ellipseMask(1200, 900, cx - 50, cy - 40, cx + 50, cy + 40); for (let i = 0; i < big.data.length; i++) big.data[i] = Math.max(big.data[i], e2.data[i]); }
  const t0 = performance.now(), bt = traceMask(big, { tolerance: 2 }), ms = performance.now() - t0;
  check(bt.length === 40 && ms < 3000, `40 shapes on 1200 x 900 traced in ${ms.toFixed(0)} ms`);
}

/* ---------- the path model: sub-paths, independent handles, operations ---------- */
{
  const path = { name: 'p', closed: true, points: [{ x: 0, y: 0, hx: 10, hy: 0, ix: 0, iy: -5 }, { x: 20, y: 0, hx: 0, hy: 0 }, { x: 20, y: 20, hx: 0, hy: 0 }], subs: [{ closed: false, points: [{ x: 50, y: 50, hx: 0, hy: 0 }, { x: 60, y: 60, hx: 0, hy: 0 }] }] };
  const cmds = pathCommands(path);
  check(cmds.filter(c => c[0] === 'M').length === 2, 'every sub-path starts with its own move');
  const zi = cmds.findIndex(c => c[0] === 'Z'), closing = cmds[zi - 1];
  check(closing?.[0] === 'C' && closing[3] === 0 && closing[4] === -5, 'the incoming handle (ix, iy) is used instead of the mirror: ' + JSON.stringify(closing));
  check(handleIn({ hx: 3, hy: 4 })[0] === -3 && handleIn({ hx: 3, hy: 4, ix: 1, iy: 2 })[1] === 2, 'handleIn: the mirror, or the independent handle');
  check(pathPolygons(path).length === 2 && pathPolygon(path).length > 3, 'polygons for every sub-path; pathPolygon is the first one (text on a path uses it)');
  const c = clonePath(path); c.points[0].x = 99; c.subs[0].points[0].x = 99;
  check(path.points[0].x === 0 && path.subs[0].points[0].x === 50 && c.points[0].ix === 0, 'clonePath copies deeply, independent handles included');
  check(pathCommands({ points: [{ x: 0, y: 0, hx: 5, hy: 5 }, { x: 10, y: 0, hx: 5, hy: -5 }], closed: true }).some(c => c[0] === 'Z'), 'a closed path of two anchors closes too');
  const two = op => ({ name: 't', ...sq(10, 10, 40), subs: [{ ...sq(30, 30, 40), op }] });
  check(near(areaOf(pathMask(two('add'), 100, 100)), 2800, 2), 'path operation: combine (2800 px)');
  check(near(areaOf(pathMask(two('subtract'), 100, 100)), 1200, 2), 'path operation: subtract (1200 px)');
  check(near(areaOf(pathMask(two('intersect'), 100, 100)), 400, 2), 'path operation: intersect (400 px)');
  check(near(areaOf(pathMask(two('exclude'), 100, 100)), 2400, 2), 'path operation: exclude (2400 px)');
}

/* ---------- path geometry: split, bend, delete, convert ---------- */
{
  const a = { x: 0, y: 0, hx: 30, hy: -20 }, b = { x: 100, y: 0, hx: 0, hy: 0, ix: -30, iy: -40 };
  const sp = { points: [a, b], closed: false }, before = PM.flattenSub(sp, 0.05);
  const k = PM.insertAnchor(sp, 0, 0.4);
  const toLine = (p, line) => { let best = Infinity; for (let i = 1; i < line.length; i++) { const [ax, ay] = line[i - 1], [bx, by] = line[i], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0; best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy)); } return best; };
  const gap = (pts, other) => Math.max(...pts.map(p => toLine(p, other)));
  check(k === 1 && sp.points.length === 3 && gap(before, PM.flattenSub(sp, 0.05)) < 0.2, 'adding an anchor keeps the shape (de Casteljau split)');
  check(PM.isSmooth(sp.points[1]), 'the new anchor is smooth');
  { const ok = PM.deleteAnchor(sp, 1), g = gap(before, PM.flattenSub(sp, 0.05)); check(ok && sp.points.length === 2 && g < 0.25, 'deleting it again gives back nearly the same curve: ' + g.toFixed(3) + ' px off'); }
  { // a wave: the one curve left after deleting an anchor follows the two it replaces as closely as one curve can
    const w = { points: [{ x: 0, y: 0, hx: 30, hy: -60 }, { x: 100, y: 0, hx: 30, hy: 60 }, { x: 200, y: 0, hx: 30, hy: -60 }, { x: 300, y: 0, hx: 0, hy: 0 }], closed: false };
    const old = [PM.segmentCubic(w.points[0], w.points[1]), PM.segmentCubic(w.points[1], w.points[2])].flatMap(P => PM.flattenCubic(P, 0.05));
    PM.deleteAnchor(w, 1);
    const g = gap(old, PM.flattenCubic(PM.segmentCubic(w.points[0], w.points[1]), 0.05));
    check(g < 3.5, 'deleting an anchor of a wave: the new curve stays within ' + g.toFixed(2) + ' px of the old two (a single least-squares fit is 6.4 px off)');
  }
  const P0 = PM.segmentCubic(a, b), t = 0.3, target = PM.cubicAt(P0, t);
  const [P1, P2] = PM.dragCubic(P0, t, 7, 11), moved = PM.cubicAt([P0[0], P1, P2, P0[3]], t);
  check(near(moved[0], target[0] + 7, 1e-6) && near(moved[1], target[1] + 11, 1e-6), 'bending a segment makes it pass through the dragged point');
  const q = { x: 0, y: 0, hx: 10, hy: 0 };
  PM.moveHandle(q, 'out', 0, 20); check(near(handleIn(q)[0], 0, 1e-9) && near(handleIn(q)[1], -10, 1e-9), 'a smooth anchor turns its other handle and keeps that length');
  PM.moveHandle(q, 'out', 20, 0, true); check(near(handleIn(q)[1], -10, 1e-9) && !PM.isSmooth(q), 'Alt: one handle alone makes a corner');
  const tri = { points: [{ x: 0, y: 0, hx: 0, hy: 0 }, { x: 40, y: 0, hx: 0, hy: 0 }, { x: 20, y: 30, hx: 0, hy: 0 }], closed: true };
  check(PM.toggleSmooth(tri, 1) === 'smooth' && PM.isSmooth(tri.points[1]), 'convert: a corner becomes smooth');
  check(PM.toggleSmooth(tri, 1) === 'corner' && !PM.hasHandles(tri.points[1]), 'and back to a corner without handles');
  const hit = PM.hitTest({ ...tri, name: 'x' }, { x: 20, y: 1 }, 3);
  check(hit?.type === 'segment' && hit.k === 0 && near(hit.t, 0.5, 0.02), 'hit test finds the segment and where on it');
  check(PM.hitTest({ ...tri, name: 'x' }, { x: 40.5, y: 0.5 }, 3)?.type === 'anchor', 'hit test finds an anchor before the segments');
}

/* ---------- path booleans (Clipper) ---------- */
{
  const A = sq(20, 20, 100, 'A'), B = sq(70, 70, 100, 'B');
  const exp = { unite: 17500, subtract: 7500, intersect: 2500, exclude: 15000 };
  for (const op of Object.keys(exp)) {
    const m = pathMask(PM.pathFromSubs(op, combinePaths(A, B, op)), 200, 200);
    check(near(areaOf(m), exp[op], 3), `${op}: area ${areaOf(m).toFixed(1)} (expected ${exp[op]})`);
  }
  const u = combinePaths(A, B, 'unite');
  check(u.length === 1 && u[0].points.length === 8 && u[0].points.every(q => !q.hx && !q.hy), 'unite of two squares: one outline of eight straight corners');
  const K = 0.5522847498, circ = (cx, cy, r) => ({ name: 'c', closed: true, points: [[cx + r, cy, 0, r * K], [cx, cy + r, -r * K, 0], [cx - r, cy, 0, -r * K], [cx, cy - r, r * K, 0]].map(([x, y, hx, hy]) => ({ x, y, hx, hy })) });
  const C = circ(100, 100, 60), cm = pathMask(C, 200, 200), am = pathMask(A, 200, 200), res = pathMask(PM.pathFromSubs('s', combinePaths(C, A, 'subtract')), 200, 200);
  let diff = 0; for (let i = 0; i < cm.data.length; i++) diff += Math.abs(Math.min(cm.data[i], 255 - am.data[i]) - res.data[i]) / 255;
  check(diff < 60, 'circle minus square: the curves are fitted again closely (total difference ' + diff.toFixed(1) + ' px)');
  const ring = { ...circ(100, 100, 60), subs: [{ ...circ(100, 100, 30), op: 'subtract' }] }, mg = mergePath(ring);
  check(mg.length === 2 && mg.filter(s => s.op === 'subtract').length === 1, 'merge shapes keeps the hole as a subtracting sub-path');
  check(combinePaths(sq(0, 0, 10), sq(50, 50, 10), 'intersect').length === 0, 'paths that do not meet intersect to nothing');
}

/* ---------- path undo steps, the Pen tool and the Paths commands ---------- */
{
  const app = headlessApp([fromSelection, directSelect, combineFeature]);
  await sleep(0);
  app.pathStep('New path', () => { app.paths.push({ name: 'A', points: [{ x: 1, y: 1, hx: 0, hy: 0 }], closed: false }); app.currentPath = app.paths[0]; });
  check(last(app) === 'New path' && app.paths.length === 1, 'a path change is an undo step');
  app.pathStep('Nothing', () => {});
  check(app.history.index === 1, 'a change that changes nothing leaves no step');
  await app.undo();
  check(app.paths.length === 0, 'undo takes the new path away');
  await app.redo();
  check(app.paths.length === 1 && app.paths[0].name === 'A' && app.currentPath === app.paths[0], 'redo brings it back (and it is the current path again)');
  app.beginPathStep('Move'); app.paths[0].points[0].x = 50; app.cancelPathStep();
  check(app.paths[0].points[0].x === 1 && app.history.index === 1, 'a cancelled change is taken back without a step');
  // the Pen tool: click, drag a curve, Alt+drag a corner, click the first point to close
  app.paths = []; app.currentPath = null; app.history.clear();
  app.setTool('pen'); const pen = app._tool;
  pen.down(P(10, 10)); pen.up(P(10, 10));
  pen.down(P(60, 10)); pen.move(P(70, 25)); pen.up(P(70, 25));
  pen.down(P(60, 60)); pen.move(P(50, 70, { alt: true })); pen.up(P(50, 70));
  pen.down(P(10.5, 10.4)); pen.up(P(10.5, 10.4));
  const pp = app.paths[0];
  check(app.paths.length === 1 && pp.points.length === 3 && pp.closed, 'Pen: three anchors, closed on the first point');
  check(pp.points[1].hx === 10 && pp.points[1].hy === 15 && pp.points[1].ix === undefined, 'Pen: a drag makes symmetric handles');
  check(pp.points[2].hx === -10 && pp.points[2].hy === 10 && pp.points[2].ix === 0 && pp.points[2].iy === 0, 'Pen: Alt+drag moves only the outgoing handle (a corner): ' + JSON.stringify(pp.points[2]));
  check(JSON.stringify(done(app)) === JSON.stringify(['New path', 'Add anchor point', 'Add anchor point', 'Close path']), 'Pen: every anchor is an undo step: ' + done(app).join(', '));
  await app.undo();
  check(app.paths[0].closed === false && app.paths[0].points.length === 3, 'undo opens the path again');
  await app.undo();
  check(app.paths[0].points.length === 2, 'undo takes the last anchor away');
  await app.redo(); await app.redo();
  check(app.paths[0].closed === true && app.paths[0].points.length === 3, 'redo closes it again');
  // a new open path: the second click of a double-click adds nothing, Backspace takes the last anchor, Esc removes a lone point
  app.currentPath = null;
  pen.down(P(100, 20)); pen.up(P(100, 20)); pen.down(P(110, 30)); pen.up(P(110, 30));
  pen.down(P(110.5, 30.5)); pen.up(P(110.5, 30.5));
  check(app.currentPath?.points.length === 2, 'the second click of a double-click adds no anchor');
  pen.key({ key: 'Backspace' });
  check(app.currentPath?.points.length === 1, 'Backspace takes the last anchor of the open path away');
  pen.key({ key: 'Escape' });
  check(app.paths.length === 1 && !app.currentPath, 'Esc on a one-point path removes it');
  const ctx = fakeCtx(); app.currentPath = app.paths[0]; app.view.cursor = { x: 5, y: 5 }; pen.overlay(ctx, fakeView({ x: 5, y: 5 }));
  check(ctx.calls > 5, 'the Pen overlay draws');
  // the commands of the Paths panel
  app.duplicatePath(app.paths[0]);
  check(app.paths.length === 2 && app.paths[1].name !== app.paths[0].name && app.currentPath === app.paths[1], 'duplicate path: ' + app.paths[1]?.name);
  app.renamePath(app.paths[1], 'Copy here');
  check(app.paths[1].name === 'Copy here' && last(app) === 'Rename path', 'rename path (an undo step)');
  app.deletePath(app.paths[1]);
  check(app.paths.length === 1, 'delete path');
  await app.undo();
  check(app.paths.length === 2 && app.paths[1].name === 'Copy here', 'undo brings the deleted path back');
  app.pathToSelection(app.paths[0]);
  check(app.sel && areaOf(app.sel) > 500, 'make selection from a path');
  const l = app.layer; app.colors.fg = [255, 0, 0, 255]; app.sel = null;
  app.fillPath(app.paths[0]);
  check(getPixel(l, 35, 30)[0] === 255 && getPixel(l, 35, 30)[1] === 0, 'fill path paints inside it');
  // a path with a hole: the hole stays out of the selection
  const holed = { name: 'H', ...sq(5, 5, 75), subs: [{ closed: true, op: 'subtract', points: sqPts(30, 30, 25) }] };
  app.pathStep('New path', () => app.paths.push(holed));
  app.pathToSelection(app.paths.at(-1));
  check(app.sel.data[10 * app.doc.width + 10] === 255 && app.sel.data[40 * app.doc.width + 40] === 0, 'a hole sub-path stays out of the selection');
  // selection to path (traced on the page here; in a worker in Paint)
  app.setSelection(ellipseMask(app.doc.width, app.doc.height, 20, 15, 100, 75), 'Select');
  const n0 = app.paths.length;
  await app.ext.run('paths.from-selection', { tolerance: 2 });
  const wp = app.paths.at(-1);
  check(app.paths.length === n0 + 1 && wp.name === 'Work path' && app.currentPath === wp, 'selection to path makes "Work path" and picks it');
  check(last(app) === 'Make work path', 'in one undo step');
  check(iouOf(pathMask(wp, app.doc.width, app.doc.height).data, app.sel.data) > 0.98, 'the work path follows the selection');
  await app.ext.run('paths.from-selection', { tolerance: 2 });
  check(app.paths.at(-1).name === 'Work path 2', 'the next one is "Work path 2"');
  await app.undo();
  check(app.paths.length === n0 + 1, 'undo removes it');
  app.sel = null; app.notes.length = 0;
  const warn = console.warn; console.warn = () => {}; // app.fail also writes to the console
  await app.ext.run('paths.from-selection', { tolerance: 2 }).catch(e => app.fail(e));
  console.warn = warn;
  check(/Select an area first/i.test(lastNote(app)), 'without a selection it says what to do: ' + lastNote(app));
  check((await menuItems(app, 'Select')).some(it => it?.label === 'Selection to path…'), 'Select > Selection to path…');
  const tb = app.ext.toolbox(TOOLBOX).map(r => r[0]);
  check(tb.indexOf('direct-select') === tb.indexOf('pen') + 1, 'the Direct selection tool sits after the Pen');
}

/* ---------- pictures in tabs: each keeps its own paths and path undo ---------- */
{
  const app = headlessApp([]);
  await sleep(0);
  app.pathStep('New path', () => { app.paths.push(sq(10, 10, 30, 'A')); app.currentPath = app.paths[0]; });
  const stA = app.docState();
  await app.setDocState({ ...stA, doc: createDoc(80, 60), history: app.makeHistory(), paths: [], currentPath: null, sel: null, lastSel: null });
  check(app.paths.length === 0, 'tabs: another picture shows none of the first one\'s paths');
  app.pathStep('New path', () => { app.paths.push(sq(5, 5, 10, 'B')); app.currentPath = app.paths[0]; });
  const stB = app.docState();
  await app.setDocState(stA);
  check(app.paths.length === 1 && app.paths[0].name === 'A' && app.currentPath === app.paths[0], 'tabs: back on the first picture, its own path again (and picked)');
  await app.undo();
  check(app.paths.length === 0, 'tabs: undo there takes back its own path step');
  await app.redo();
  check(app.paths.length === 1 && app.paths[0].name === 'A', '  and redo brings it back');
  app.paths = []; app.currentPath = null; // as when the whole image is turned (Paint clears the paths then)
  const stA2 = app.docState();
  await app.setDocState(stB); await app.setDocState(stA2);
  check(app.paths.length === 0, 'tabs: paths cleared on purpose stay cleared when the picture comes back from its tab');
  check(stB.paths.length === 1 && stB.paths[0].name === 'B', 'tabs: the second picture kept its path');
}

/* ---------- the current path stays on the screen with other tools ---------- */
{
  const app = headlessApp([showPath, directSelect]);
  await sleep(0);
  check(app.view.overlays.size === 1, 'an overlay is added once the view is there');
  const [draw] = [...app.view.overlays];
  let strokes = 0; const ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : (...a) => { if (k === 'stroke') strokes++; }, set: (o, k, v) => { o[k] = v; return true; } });
  draw(ctx, app.view);
  check(strokes === 0, 'no path: nothing is drawn');
  app.pathStep('New path', () => { app.paths.push(sq(10, 10, 30)); app.currentPath = app.paths[0]; });
  app.setTool('select-rect'); draw(ctx, app.view);
  check(strokes === 1, 'the current path is drawn while a selection tool is in use');
  app.setTool('direct-select'); strokes = 0; draw(ctx, app.view);
  check(strokes === 0, 'the Direct selection tool draws it itself (not twice)');
}

/* ---------- the Direct selection tool ---------- */
{
  const app = headlessApp([directSelect, combineFeature]);
  await sleep(0);
  const settings = app.ext.tool('direct-select').api.settings; settings.set('mode', 'move');
  app.pathStep('New path', () => { app.paths.push(sq(20, 20, 40)); app.currentPath = app.paths[0]; });
  app.setTool('direct-select'); const t = app._tool;
  const steps = () => app.history.index;
  t.down(P(20, 20)); t.move(P(25, 22)); t.up(P(25, 22));
  check(app.paths[0].points[0].x === 25 && app.paths[0].points[0].y === 22 && last(app) === 'Move anchor points', 'drag an anchor (one undo step)');
  await app.undo();
  check(app.paths[0].points[0].x === 20, 'undo puts it back');
  t.down(P(-50, -50)); t.up(P(-50, -50)); // a click on nothing deselects
  t.down(P(40, 20.5)); t.move(P(40, 10)); t.up(P(40, 10));
  check(app.paths[0].points[0].y === 9.5 && app.paths[0].points[1].y === 9.5 && app.paths[0].points[2].y === 60, 'dragging a straight segment moves its two anchors (only them)');
  await app.undo();
  // box selection, then arrow keys and Delete
  t.down(P(10, 10)); t.move(P(70, 30)); t.up(P(70, 30));
  check(t.sel.size === 2, 'a box selects the anchors inside it: ' + t.sel.size);
  const n = steps(); t.key({ key: 'ArrowRight', shiftKey: true });
  check(app.paths[0].points[0].x === 30 && app.paths[0].points[1].x === 70 && steps() === n + 1, 'Shift+arrow nudges the selected anchors by 10 (one step)');
  t.key({ key: 'Delete' });
  check(app.paths[0].points.length === 2, 'Delete removes the selected anchors');
  await app.undo(); await app.undo();
  check(app.paths[0].points.length === 4 && app.paths[0].points[0].x === 20, 'undo brings them back');
  // double-click a segment: a new anchor; double-click an anchor: corner <-> smooth
  t.dblclick(P(40, 60.4));
  check(app.paths[0].points.length === 5 && last(app) === 'Add anchor point', 'double-click on a segment adds an anchor');
  t.dblclick(P(60, 60));
  check(PM.isSmooth(app.paths[0].points[2]) && last(app) === 'Convert anchor point', 'double-click on an anchor makes it smooth');
  // drag a handle of the smooth anchor: the other one turns with it; Alt+drag breaks it
  const q0 = app.paths[0].points[2], hx = q0.x + q0.hx, hy = q0.y + q0.hy;
  t.down(P(hx, hy)); t.move(P(hx + 5, hy - 12)); t.up(P(hx + 5, hy - 12));
  const q2 = app.paths[0].points[2];
  check(PM.isSmooth(q2) && near(q2.x + q2.hx, hx + 5) && last(app) === 'Move curve handle', 'dragging a handle keeps a smooth anchor smooth');
  t.down(P(q2.x + q2.hx, q2.y + q2.hy, { alt: true })); t.move(P(q2.x + q2.hx + 9, q2.y + q2.hy + 9, { alt: true })); t.up(P(0, 0));
  check(!PM.isSmooth(app.paths[0].points[2]), 'Alt+drag on a handle makes a corner');
  // bend the curved segment after it
  const segPts = () => { const pts = app.paths[0].points; return PM.segmentCubic(pts[1], pts[2]); }; // the right side, curved by the handle
  const mid = PM.cubicAt(segPts(), 0.5);
  t.sel.clear(); t.down(P(mid[0], mid[1])); t.move(P(mid[0] + 4, mid[1] + 6)); t.up(P(mid[0] + 4, mid[1] + 6));
  check(PM.nearestOnCubic(segPts(), [mid[0] + 4, mid[1] + 6]).d < 0.5 && last(app) === 'Bend segment', 'dragging a curve bends it through the pointer');
  // the modes for touch screens: add, delete, convert, whole shape
  app.paths.splice(0, 1, sq(20, 20, 40)); app.currentPath = app.paths[0];
  settings.set('mode', 'add'); t.down(P(30, 20)); t.up(P(30, 20));
  check(app.paths[0].points.length === 5, 'Add point mode: a click on the line adds an anchor');
  settings.set('mode', 'delete'); t.down(P(30, 20)); t.up(P(30, 20));
  check(app.paths[0].points.length === 4, 'Delete point mode: a click on an anchor deletes it');
  settings.set('mode', 'convert'); t.down(P(60, 60)); t.move(P(70, 60)); t.up(P(70, 60));
  check(app.paths[0].points[2].hx === 10 && app.paths[0].points[2].ix === undefined, 'Convert point mode: a drag pulls out smooth handles');
  t.down(P(60, 60)); t.up(P(60, 60));
  check(!PM.hasHandles(app.paths[0].points[2]), 'Convert point mode: a click makes a corner again');
  app.pathStep('Add shape', () => { app.paths[0].subs = [{ closed: true, points: sqPts(70, 70, 10) }]; });
  settings.set('mode', 'shape'); t.down(P(75, 75)); t.move(P(80, 78)); t.up(P(80, 78));
  check(app.paths[0].subs[0].points[0].x === 75 && app.paths[0].subs[0].points[0].y === 73 && app.paths[0].points[0].x === 20, 'Whole shape mode moves one sub-path');
  settings.set('mode', 'move');
  t.sel.clear(); t.down(P(75, 72, { alt: true })); t.up(P(75, 72, { alt: true }));
  check(t.sel.size === 4 && [...t.sel].every(k => k.startsWith('1:')), 'Alt+click selects a whole sub-path');
  // Delete with nothing selected removes the whole path; undo brings it back
  t.sel.clear(); app.notes.length = 0; t.key({ key: 'Delete' });
  check(app.paths.length === 0 && /Undo/.test(lastNote(app)), 'Delete with no anchor selected deletes the path (and says how to get it back)');
  await app.undo();
  check(app.paths.length === 1 && app.paths[0].subs?.length === 1, 'undo brings the path back');
  app.currentPath = app.paths[0];
  const ctx = fakeCtx(); t.sel.add('0:0'); t.overlay(ctx, fakeView({ x: 30, y: 20 }));
  check(ctx.calls > 10, 'the Direct selection overlay draws');
  // path operations: the current path with another one
  app.pathStep('More', () => app.paths.push(sq(40, 40, 40, 'B')));
  app.currentPath = app.paths[0];
  await app.ext.run('paths.combine', { op: 'unite', with: app.paths[1] });
  check(app.paths.length === 1 && last(app) === 'Unite paths', 'unite: one path is left (one undo step)');
  await app.undo();
  check(app.paths.length === 2, 'undo brings the other path back');
  app.currentPath = app.paths[0];
  await app.ext.run('paths.combine', { op: 'intersect', with: app.paths[1] });
  const ia = areaOf(pathMask(app.paths[0], app.doc.width, app.doc.height));
  check(near(ia, 435, 3), 'intersect: the overlaps (400 + 35 px): ' + ia.toFixed(1));
  app.notes.length = 0; app.pathStep('Far', () => app.paths.push(sq(100, 70, 5, 'Far')));
  app.currentPath = app.paths[0]; await app.ext.run('paths.combine', { op: 'intersect', with: app.paths[1] });
  check(/do not overlap/.test(lastNote(app)) && app.paths.length === 2, 'paths that do not overlap: a note, and nothing changes');
  app.pathStep('Holed', () => { app.paths[0] = { name: 'M', ...sq(10, 10, 60), subs: [{ closed: true, op: 'subtract', points: sqPts(20, 20, 20) }] }; app.currentPath = app.paths[0]; });
  await app.ext.run('paths.merge');
  check(app.paths[0].subs?.length === 1 && app.paths[0].subs[0].op === 'subtract' && last(app) === 'Merge shapes', 'merge shapes');
}

/* ---------- Paste into / Paste outside ---------- */
{
  const app = headlessApp([pasteInto], { w: 60, h: 40 });
  await sleep(0);
  // the floating picture needs a page: stand-ins that open, put down and cancel the step the way Paint does
  app.floatImage = function (img, x, y, name, layer) { this.beginStep(name); this.float = { img, x, y, layer, name }; return this.float; };
  app.commitFloat = async function () {
    const f = this.float; if (!f) return; this.float = null;
    const l = f.layer; this.history.touch(l, { x: 0, y: 0, w: l.width, h: l.height });
    for (let j = 0; j < f.img.height; j++) for (let i = 0; i < f.img.width; i++) { const X = f.x + i, Y = f.y + j; if (X < 0 || Y < 0 || X >= l.width || Y >= l.height) continue; for (let k = 0; k < 4; k++) l.data[(Y * l.width + X) * 4 + k] = f.img.data[(j * f.img.width + i) * 4 + k]; }
    this.endStep(makeMask(this.doc.width, this.doc.height, 255));
  };
  app.cancelFloat = function () { this.float = null; this.cancelStep(); };
  const blue = { width: 20, height: 10, data: new Uint8ClampedArray(20 * 10 * 4) }; for (let k = 0; k < blue.data.length; k += 4) { blue.data[k + 2] = 255; blue.data[k + 3] = 255; }
  app.notes.length = 0;
  await app.ext.run('select.paste-into', { img: blue });
  check(/Select an area first/.test(lastNote(app)) && app.doc.layers.length === 1, 'Paste into without a selection says what to do');
  app.setSelection(rectMask(60, 40, 10, 10, 30, 30), 'Select');
  const n = app.history.index;
  await app.ext.run('select.paste-into', { img: blue });
  const nl = app.doc.layers[1];
  check(app.doc.layers.length === 2 && nl.mask && nl.mask.data[15 * 60 + 15] === 255 && nl.mask.data[5 * 60 + 5] === 0 && nl.mask.background === 0, 'Paste into: a new layer whose mask is the selection');
  check(app.float && app.float.layer === nl && app.float.x === 10 && app.float.y === 15, 'the picture floats over it, centred on the selection');
  check(app.sel === null && app.toolId === 'select-rect', 'the selection became the mask; a selection tool moves the picture');
  await app.commitFloat();
  check(app.history.index === n + 1 && last(app) === 'Paste into', 'put down: one undo step');
  check(app.sel === null && app.active === 1, 'no selection afterwards, and the new layer is the active one');
  check(getPixel(nl, 12, 18)[2] === 255, 'the picture is on the new layer');
  await app.undo();
  check(app.doc.layers.length === 1 && app.sel && app.sel.data[15 * 60 + 15] === 255, 'undo: the layer goes and the selection comes back');
  await app.ext.run('select.paste-outside', { img: blue });
  const ol = app.doc.layers[1];
  check(ol.mask.data[15 * 60 + 15] === 0 && ol.mask.data[5 * 60 + 5] === 255 && ol.mask.background === 255, 'Paste outside: the mask is everything but the selection');
  app.cancelFloat();
  check(app.doc.layers.length === 1 && app.sel?.data[15 * 60 + 15] === 255, 'Esc: nothing changed, the selection is back');
  const ps = (await menuItems(app, 'Edit')).find(it => it?.label === 'Paste special');
  check(ps && ps.sub.map(x => x.label).join('|') === 'Paste into|Paste outside' && /^(?=.*Ctrl)(?=.*Alt)(?=.*Shift).*\+V$/.test(ps.sub[0].key), 'Edit > Paste special > Paste into (Shift+Ctrl+Alt+V), Paste outside');
}

/* ---------- the Magnetic lasso ---------- */
{
  const W = 300, H = 220, cx = 150, cy = 110, r = 70;
  const { img, inside } = diskScene(W, H, { cx, cy, r });
  const t0 = performance.now(), map = edgeCost(img, { contrast: 10 }), tMap = performance.now() - t0;
  check(map.cost.length === W * H && map.dir.length === W * H * 2 && map.scale === 1, 'the edge map covers the picture');
  const edge = map.cost[cy * W + cx + r], flat = map.cost[cy * W + cx];
  check(edge < flat, `walking along the edge is cheaper (${edge.toFixed(2)}) than inside (${flat.toFixed(2)})`);
  let worst = 0;
  const runLasso = (jitter, freq) => {
    const tr = new LassoTrace(map, { width: 10, spacing: spacingFor(freq) }); let off = 0;
    for (let i = 0; i <= 300; i++) {
      const a = i / 300 * 2 * Math.PI; off = Math.max(-jitter, Math.min(jitter, off + gauss() * jitter * 0.3));
      const p = [cx + (r + off) * Math.cos(a), cy + (r + off) * Math.sin(a)], t1 = performance.now();
      if (i === 0) tr.start(p); else tr.update(p);
      worst = Math.max(worst, performance.now() - t1);
    }
    return tr;
  };
  const tr = runLasso(6, 57), poly = tr.close(), m = polygonMask(W, H, poly, true);
  check(iouOf(m.data, inside) > 0.97, 'Magnetic lasso round a disk on a noisy background (pointer up to 6 px off): IoU ' + iouOf(m.data, inside).toFixed(4));
  check(tr.anchors.length > 5, 'it lays anchor points by itself (Frequency 57): ' + tr.anchors.length);
  check(worst < 60, 'each pointer move takes ' + worst.toFixed(1) + ' ms at most (edge map ' + tMap.toFixed(0) + ' ms; in a worker in Paint)');
  const tr2 = runLasso(3, 0);
  check(tr2.anchors.length < tr.anchors.length, 'Frequency 0 lays far fewer anchors: ' + tr2.anchors.length);
  { // a 2000 x 1500 picture: a star on a textured, noisy background, traced along its sides with a shaky hand
    const BW = 2000, BH = 1500, star = Array.from({ length: 10 }, (_, i) => { const rr = i % 2 ? 300 : 650, a = i * Math.PI / 5 - Math.PI / 2; return [1000 + rr * Math.cos(a), 750 + rr * Math.sin(a)]; });
    const sm = polygonMask(BW, BH, star, true), d = new Uint8ClampedArray(BW * BH * 4);
    for (let p = 0; p < BW * BH; p++) { const x = p % BW, y = (p / BW) | 0, cov = sm.data[p] / 255, tex = 25 * Math.sin(x * 0.05) * Math.sin(y * 0.07); for (let k = 0; k < 3; k++) d[p * 4 + k] = ([90, 120, 140][k] + tex + gauss() * 15) * (1 - cov) + ([210, 180, 60][k] + gauss() * 10) * cov; d[p * 4 + 3] = 255; }
    const t1 = performance.now(), big = edgeCost({ width: BW, height: BH, data: d }, { contrast: 10 }), tBig = performance.now() - t1;
    const bt = new LassoTrace(big, { width: 10, spacing: spacingFor(57) });
    let off = 0, n = 0, worstBig = 0, sum = 0;
    for (let i = 0; i < 10; i++) {
      const a = star[i], b = star[(i + 1) % 10], m = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4);
      for (let j = 0; j < m; j++) {
        off = Math.max(-6, Math.min(6, off + gauss() * 2));
        const q = [a[0] + (b[0] - a[0]) * j / m + off * 0.7, a[1] + (b[1] - a[1]) * j / m + off * 0.7], t2 = performance.now();
        if (n++ === 0) bt.start(q); else bt.update(q);
        const dt = performance.now() - t2; sum += dt; worstBig = Math.max(worstBig, dt);
      }
    }
    const bm = polygonMask(BW, BH, bt.close(), true), bi = iouOf(bm.data, sm.data);
    check(bi > 0.99 && worstBig < 60, `2000 x 1500: IoU ${bi.toFixed(4)}; pointer moves ${(sum / n).toFixed(2)} ms on average, ${worstBig.toFixed(1)} ms at most; edge map ${tBig.toFixed(0)} ms (in a worker in Paint)`);
  }
  const t3 = new LassoTrace(map, { width: 10, spacing: Infinity });
  t3.start([cx + r, cy]); t3.add([cx, cy + r]); t3.add([cx - r, cy], true);
  check(t3.anchors.length === 3 && t3.segs[1].length === 2, 'Alt+click makes a straight segment');
  check(t3.removeLast() && t3.anchors.length === 2, 'Backspace takes the last anchor away');
  const lw = new LiveWire(map); lw.setCorridor([[10, 10]], 3);
  check(lw.shortest([10, 10], [40, 40]) === null, 'outside the corridor there is no path (the line stays near the pointer)');
  const noMap = new LassoTrace(null, { width: 10 }); noMap.start([10, 10]); noMap.update([50, 10]);
  check(noMap.live.length === 2, 'until the edge map is ready the line is straight');
  // the tool in a Paint window: the edge map is made on the page here (no worker); trace round the disk, double-click closes
  const app = headlessApp([magnetic], { w: W, h: H });
  await sleep(0);
  app.doc.layers[0].data.set(img.data);
  app.setTool('magnetic-lasso'); const tool = app._tool, st = edgeMaps(app.ext.tool('magnetic-lasso').api);
  check(await until(() => st.map), 'the tool makes its edge map when it is picked');
  for (let i = 0; i <= 120; i++) { const a = i / 120 * 2 * Math.PI, rr = r + 4 * Math.sin(i), p = P(cx + rr * Math.cos(a), cy + rr * Math.sin(a)); if (i === 0) tool.down(p); else tool.hover(p); }
  check(tool.editing === true, 'while tracing, the tool has unfinished work');
  tool.dblclick(P(cx + r, cy));
  check(app.sel && iouOf(app.sel.data, inside) > 0.95 && last(app) === 'Select', 'double-click closes it into the selection: IoU ' + (app.sel ? iouOf(app.sel.data, inside).toFixed(4) : 'none'));
  const nSteps = app.history.index;
  tool.down(P(cx + r, cy, { shift: true })); tool.hover(P(cx, cy + r)); tool.key({ key: 'Escape' });
  check(!tool.editing && app.history.index === nSteps, 'Esc cancels a trace');
  app.doc.layers[0].data[0] ^= 255; app.history.begin('Paint'); app.history.touch(app.doc.layers[0], { x: 0, y: 0, w: 1, h: 1 }); app.history.end();
  check(st.get() === null, 'a change of the pixels makes the edge map old');
  const ctx = fakeCtx(); tool.down(P(cx + r, cy)); tool.hover(P(cx, cy + r)); tool.overlay(ctx, fakeView({ x: cx, y: cy + r }));
  check(ctx.calls > 5, 'the lasso overlay draws'); tool.key({ key: 'Escape' });
}

/* ---------- the Quick selection brush ---------- */
{
  const W = 300, H = 220, cx = 150, cy = 110, r = 70;
  const { img, inside } = diskScene(W, H, { cx, cy, r });
  let sel = null;
  const strokes = [[[cx - 30, cy], [cx + 20, cy + 8]], [[cx - 8, cy - 40], [cx + 8, cy + 42]], [[cx + 38, cy - 30], [cx - 35, cy + 35]]];
  for (const pts of strokes) sel = quickSelect(img, { strokes: [{ points: pts, r: 8 }], mode: 'add', sel, refine: true }).mask;
  check(iouOf(sel, inside) >= 0.9, 'Quick selection: a disk on a noisy background after a few strokes, IoU ' + iouOf(sel, inside).toFixed(4) + ' (needs 0.9)');
  const one = quickSelect(img, { strokes: [{ points: strokes[0], r: 8 }], mode: 'add', sel: null, refine: false }).mask;
  check(iouOf(one, inside) >= 0.9, 'one stroke already grows to the edge (Auto-enhance off): IoU ' + iouOf(one, inside).toFixed(4));
  const leak = new Uint8Array(W * H); for (let p = 0; p < W * H; p++) { const x = p % W, y = (p / W) | 0; leak[p] = inside[p] || (x >= 230 && x < 290 && y >= 40 && y < 180) ? 255 : 0; }
  const fixed = quickSelect(img, { strokes: [{ points: [[260, 60], [262, 160]], r: 8 }], mode: 'subtract', sel: leak, refine: true }).mask;
  check(iouOf(fixed, inside) > 0.98, 'Alt (take away) over a leak removes it and keeps the disk: IoU ' + iouOf(fixed, inside).toFixed(4));
  const pv = quickSelect(img, { strokes: [{ points: strokes[0], r: 8 }], mode: 'add', sel: null, preview: true });
  check(pv.mask === null && pv.low.change.length === pv.low.sw * pv.low.sh && pv.low.sw * pv.low.sh <= 90000, 'the preview works on a small copy only');
  // a small brush on a big picture works near the stroke at a finer scale: a thin line can be selected, an edge fixed
  {
    const BW = 2400, BH = 1600, d = new Uint8ClampedArray(BW * BH * 4), line = new Uint8Array(BW * BH);
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) {
      const p = y * BW + x, ly = 300 + 40 * Math.sin(x / 150), lc = Math.max(0, Math.min(1, 4 - Math.abs(y + 0.5 - ly) + 0.5)), t = 20 * Math.sin(x * 0.3) * Math.sin(y * 0.23);
      const bg = [90 + t, 120 + t, 140 + t], fg = [240, 230, 40];
      for (let k = 0; k < 3; k++) d[p * 4 + k] = (bg[k] + gauss() * 12) * (1 - lc) + (fg[k] + gauss() * 8) * lc;
      d[p * 4 + 3] = 255; line[p] = lc >= 0.5 ? 255 : 0;
    }
    const big = { width: BW, height: BH, data: d }, pts = []; for (let x = 1000; x <= 1400; x += 6) pts.push([x, 300 + 40 * Math.sin(x / 150)]);
    const plan = planLevel(BW, BH, [{ points: pts, r: 3 }], FINAL_PX);
    check(plan.w < BW && plan.h < BH && plan.budget / (plan.w * plan.h) > 0.5, 'a 6 px brush on 2400 x 1600 works on the part around the stroke at nearly full size: ' + JSON.stringify(plan));
    check(planLevel(BW, BH, [{ points: pts, r: 60 }], FINAL_PX).w === BW, 'a big brush works on the whole picture');
    const t0 = performance.now(), res = quickSelect(big, { strokes: [{ points: pts, r: 3 }], mode: 'add', sel: null, refine: true }), ms = performance.now() - t0;
    let i = 0, u = 0, stray = 0;
    for (let y = plan.y; y < plan.y + plan.h; y++) for (let x = plan.x; x < plan.x + plan.w; x++) { const p = y * BW + x, a = res.mask[p] >= 128, b = line[p] >= 128; if (a && b) i++; if (a || b) u++; if (a && !b) stray++; }
    check(i / u > 0.93, `a thin (8 px) line painted with a 6 px brush is selected along it: IoU ${(i / u).toFixed(4)}, ${stray} pixels beside it, ${ms.toFixed(0)} ms`);
  }
  // the tool: a stroke is one undo step; after the first stroke it adds
  const app = headlessApp([quick], { w: W, h: H });
  await sleep(0);
  app.doc.layers[0].data.set(img.data);
  app.setTool('quick-select'); const t = app._tool, settings = app.ext.tool('quick-select').api.settings;
  settings.set('mode', 'new'); settings.set('size', 16);
  t.down(P(cx - 30, cy)); t.move(P(cx, cy + 4)); t.move(P(cx + 20, cy + 8)); t.up(P(cx + 20, cy + 8));
  check(await until(() => app.sel && !t.pending), 'a stroke makes a selection');
  check(iouOf(app.sel.data, inside) > 0.9 && last(app) === 'Quick selection', 'the stroke selected the disk (IoU ' + iouOf(app.sel.data, inside).toFixed(4) + ') in one undo step');
  check(settings.get('mode') === 'add', 'after the first stroke the tool adds (Photoshop)');
  const before = app.history.index;
  t.down(P(262, 60, { alt: true })); t.move(P(262, 110, { alt: true })); t.move(P(262, 160, { alt: true })); t.up(P(262, 160));
  await until(() => !t.pending);
  check(app.history.index === before && iouOf(app.sel.data, inside) > 0.9, 'Alt+stroke on the background takes nothing from the disk (and leaves no step)');
  t.down(P(cx, cy - 30, { alt: true })); t.move(P(cx, cy + 30, { alt: true })); t.up(P(cx, cy + 30));
  await until(() => !t.pending);
  check(app.history.index === before + 1 && last(app) === 'Quick selection: take away' && (!app.sel || areaOf(app.sel) < 0.5 * areaOf({ data: inside })), 'Alt+stroke on the disk takes it away (all of it is like the stroke)');
  await app.undo();
  check(iouOf(app.sel.data, inside) > 0.9, 'undo brings it back');
  t.key({ key: ']' });
  check(settings.get('size') > 16, '] makes the brush bigger: ' + settings.get('size'));
  const ctx = fakeCtx(); t.overlay(ctx, fakeView({ x: 40, y: 40 }));
  check(ctx.calls > 2, 'the brush outline draws');
}

console.log(`paint D1 (selection and paths): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
