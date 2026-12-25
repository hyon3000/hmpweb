// Node tests of Paint's content-aware scale (Image > Content-aware scale…, visual-viewers/paint/ext/transform/cas.mjs,
// cas-dialog.mjs, seams.mjs, seams-worker.mjs), synthetic pictures only: the removal order is a set of true seams, a
// protected disc keeps its size and shape while the textured background shrinks (exact and big-picture paths), skin tones,
// enlarging, heights = widths of the turned picture, Amount 0 = plain resize, the worker's handler = the page's code, the
// live preview's kept carvers = a fresh plan, the menu item and its key on a headless Paint, the full-size command with one
// undo step, Cancel, layers smaller than the canvas, masks, hidden layers, "this layer only", the size limits, and timings
// of 2 MP and 12 MP pictures made 30 % narrower.
// Run: node test-paint-b-cas.mjs   (prints "N passed, M failed"; exit 1 on failure; QUICK=1 skips the 2 MP / 12 MP timings)
import { App, DEFAULT_OPTS } from './visual-viewers/paint/paint.mjs?v=a2235004';
import { Ext, loadFeatures } from './visual-viewers/paint/ext/index.mjs?v=fb98e9f9';
import { FEATURES } from './visual-viewers/paint/ext/features.mjs?v=fb98e9f9';
import { createDoc, createLayer } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeMask } from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';
import { makeTool } from './visual-viewers/paint/paint-tools.mjs?v=6ff4752f';
import { menuDefs } from './visual-viewers/paint/paint-shell.mjs?v=72c8d443';
import { resize } from './visual-viewers/paint/paint-geom.mjs?v=30277c2e';
import * as S from './visual-viewers/paint/ext/transform/seams.mjs?v=11788d44';
import { onJob } from './visual-viewers/paint/ext/transform/seams-worker.mjs?v=39bc3c8c';
import { applyCas, limitText, protectChoices } from './visual-viewers/paint/ext/transform/cas-dialog.mjs?v=6a71c895';
import casFeature from './visual-viewers/paint/ext/transform/cas.mjs?v=721d3010';

let passed = 0, failed = 0;
const check = (name, ok, info = '') => { if (ok) passed++; else { failed++; console.log('FAIL ' + name + (info ? ' — ' + info : '')); } if (ok && process.env.VERBOSE) console.log('ok   ' + name + (info ? ' — ' + info : '')); };
const near = (a, b, t) => Math.abs(a - b) <= t;
const pct = v => (v * 100).toFixed(1) + ' %';
const rnd = seed => { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data: d }; };
// a textured background: noise over waves, in blue-green (no skin tones in it)
const texture = (w, h, seed = 1) => { const r = rnd(seed); return img(w, h, (x, y) => { const g = 0.5 + 0.5 * Math.sin(x * 0.37 + Math.sin(y * 0.11) * 3) * Math.cos(y * 0.23); return [20 + 60 * r(), 90 + 90 * g + 40 * r(), 150 + 70 * g + 30 * r(), 255]; }); };
// a flat disc (hard edge) painted on a picture; returns its mask
const disc = (im, cx, cy, R, col) => { const m = new Uint8Array(im.width * im.height); for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= R * R) { im.data.set(col, (y * im.width + x) * 4); m[y * im.width + x] = 255; } return m; };
// where a colour is (within tol per channel): area and bounding box
const measure = (im, col, tol = 24) => {
  let area = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
    const o = (y * im.width + x) * 4;
    if (Math.abs(im.data[o] - col[0]) <= tol && Math.abs(im.data[o + 1] - col[1]) <= tol && Math.abs(im.data[o + 2] - col[2]) <= tol && im.data[o + 3] > 128) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return { area, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};
const scale = (im, o) => S.applyPlan(S.runSync(S.planGen(im, o)), im);
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// The removal order is n true seams: every row loses exactly one pixel to each seam k < n, and seam k is 8-connected in
// the picture as it is when k is taken out (its column there: the pixels left of it that are still in, i.e. number >= k).
function orderProblem(ord, W, H, n) {
  const bit = new Int32Array(W + 1), pos = new Int32Array(n * H), xs = new Int32Array(n);
  const add = i => { for (i++; i <= W; i += i & -i) bit[i]++; }, sum = i => { let s = 0; for (i++; i > 0; i -= i & -i) s += bit[i]; return s; };
  for (let y = 0; y < H; y++) {
    bit.fill(0); xs.fill(-1);
    for (let x = 0; x < W; x++) { const k = ord[y * W + x]; if (k < n) { if (xs[k] >= 0) return `row ${y}: seam ${k} takes two pixels`; xs[k] = x; } else if (k !== S.KEPT) return `row ${y}: number ${k} is not a seam of ${n}`; else add(x); }
    for (let k = n - 1; k >= 0; k--) { if (xs[k] < 0) return `row ${y}: seam ${k} is missing`; add(xs[k]); pos[k * H + y] = sum(xs[k]) - 1; }
  }
  for (let k = 0; k < n; k++) for (let y = 1; y < H; y++) if (Math.abs(pos[k * H + y] - pos[k * H + y - 1]) > 1) return `seam ${k} jumps at row ${y}`;
  return '';
}
// The forward energy the seams of ord cost when they are taken out in order (lower: less visible damage).
function removedEnergy(img0, ord, n) {
  const W = img0.width, H = img0.height, P = S.packPremul(img0), O = new Uint16Array(ord), pos = new Int32Array(H);
  const diff = (a, b) => Math.abs((a & 255) - (b & 255)) + Math.abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.abs((a >>> 24) - (b >>> 24));
  let w = W, total = 0;
  for (let k = 0; k < n; k++) {
    for (let y = 0; y < H; y++) { const b = y * W; let x = 0; while (O[b + x] !== k) x++; pos[y] = x; }
    for (let y = 0; y < H; y++) {
      const b = y * W, x = pos[y], c = P[b + x], l = x > 0 ? P[b + x - 1] : c, r = x < w - 1 ? P[b + x + 1] : c;
      total += diff(l, r);
      if (y) { const u = P[b - W + x], d = pos[y] - pos[y - 1]; if (d < 0) total += diff(u, r); else if (d > 0) total += diff(u, l); }
    }
    for (let y = 0; y < H; y++) { const b = y * W, x = pos[y]; P.copyWithin(b + x, b + x + 1, b + w); O.copyWithin(b + x, b + x + 1, b + w); }
    w--;
  }
  return total;
}

/* ---------- the removal order ---------- */
{
  let bad = '';
  for (const [W, H, n, exactMax] of [[40, 30, 39, 1e9], [61, 47, 30, 1e9], [2, 1, 1, 1e9], [5, 1, 4, 1e9], [3, 9, 2, 1e9], [120, 80, 50, 100], [200, 90, 140, 100], [97, 61, 96, 100], [64, 3, 60, 10]]) {
    const im = texture(W, H, W * 7 + H), ord = S.runSync(S.orderSeams(S.packPremul(im), null, W, H, n, { exactMax, smallMax: Math.max(64, W * H / 9) }));
    const p = orderProblem(ord, W, H, n); if (p) bad += `${W}x${H} n=${n} ${exactMax < 1e9 ? 'reduced' : 'exact'}: ${p}; `;
  }
  check('removal orders are true 8-connected seams, one pixel per row each (exact and reduced-copy paths, extreme sizes)', !bad, bad);
  const im = texture(300, 200, 3), m = disc(im, 110, 100, 40, [230, 40, 40]), lv = S.protectLevels(300 * 200, m, null);
  const ord = S.runSync(S.orderSeams(S.packPremul(im), lv, 300, 200, 299));
  check('the complete order (every seam down to one pixel) of a protected picture is valid', !orderProblem(ord, 300, 200, 299));
  const prot = S.runSync(S.orderSeams(S.packPremul(im), lv, 300, 200, 90));
  let hit = 0; for (let p = 0; p < m.length; p++) if (m[p] && prot[p] < 90) hit++;
  check('90 seams of a 300 px wide picture keep out of a protected 80 px disc', hit === 0, hit + ' protected pixels taken');
}

/* ---------- a protected disc keeps its size and shape; the background shrinks ---------- */
const RED = [230, 40, 40];
{
  const im = texture(300, 200, 11), m = disc(im, 110, 100, 40, RED), before = measure(im, RED);
  const kept = scale(im, { protect: m, width: 210, height: 200 }), k = measure(kept, RED);
  check('30 % narrower: the picture is 210 x 200', kept.width === 210 && kept.height === 200);
  check('protected disc (selection mask): area within 2 %', near(k.area / before.area, 1, 0.02), `${before.area} -> ${k.area}`);
  check('protected disc: bounding box within 2 %', near(k.w / before.w, 1, 0.02) && near(k.h / before.h, 1, 0.02), `${before.w}x${before.h} -> ${k.w}x${k.h}`);
  check('protected disc stays round (box width / height about 1)', near(k.w / k.h, 1, 0.03), (k.w / k.h).toFixed(3));
  const free = scale(im, { width: 210, height: 200 }), f = measure(free, RED);
  check('without protection the background still shrinks to 210 x 200', free.width === 210 && free.height === 200);
  check('without protection the flat disc is what gives way (cheapest to carve): narrower than the protected one', f.w < k.w, `${f.w} px wide`);
  console.log(`  disc 30 % narrower, 300x200: protected ${before.w}x${before.h} -> ${k.w}x${k.h}, area ${pct(k.area / before.area)}; unprotected -> ${f.w}x${f.h}, area ${pct(f.area / before.area)}, box w/h ${(f.w / f.h).toFixed(2)} (a flat area costs nothing to carve, so seams go through it: protect it)`);
  // the same at big-picture size (reduced copy + corridors): 1.6 MP
  const big = texture(1600, 1000, 12), bm = disc(big, 600, 520, 200, RED), bb = measure(big, RED);
  const t0 = performance.now(), bk = scale(big, { protect: bm, width: 1120, height: 1000 }), bt = performance.now() - t0, bkm = measure(bk, RED);
  check('big picture (reduced-copy path): protected disc area and box within 2 %', near(bkm.area / bb.area, 1, 0.02) && near(bkm.w / bb.w, 1, 0.02) && near(bkm.h / bb.h, 1, 0.02), `${bb.w}x${bb.h} ${bb.area} -> ${bkm.w}x${bkm.h} ${bkm.area}`);
  console.log(`  disc 30 % narrower, 1600x1000 (reduced copy guides the seams): ${bb.w}x${bb.h} -> ${bkm.w}x${bkm.h}, area ${pct(bkm.area / bb.area)}, ${bt.toFixed(0)} ms`);
  // enlarging by 20 %
  const wide = scale(im, { protect: m, width: 360, height: 200 }), wk = measure(wide, RED);
  check('20 % wider: the picture is 360 x 200 and the protected disc keeps area and box within 2 %', wide.width === 360 && near(wk.area / before.area, 1, 0.02) && near(wk.w / before.w, 1, 0.02) && near(wk.h / before.h, 1, 0.02), `${wk.w}x${wk.h} ${wk.area}`);
  const wider = scale(im, { protect: m, width: 540, height: 200 }), wwk = measure(wider, RED);
  check('80 % wider (two enlarging passes): disc kept within 2 %', wider.width === 540 && near(wwk.area / before.area, 1, 0.02) && near(wwk.w / before.w, 1, 0.02), `${wwk.w}x${wwk.h} ${wwk.area}`);
  // both directions at once, protected by a saved channel the same way
  const both = scale(im, { protect: m, width: 240, height: 150 }), bo = measure(both, RED);
  check('narrower and lower at once (240 x 150): disc kept within 2 %', both.width === 240 && both.height === 150 && near(bo.area / before.area, 1, 0.02) && near(bo.w / bo.h, 1, 0.03), `${bo.w}x${bo.h} ${bo.area}`);
}

/* ---------- protect skin tones ---------- */
{
  const SKIN = [224, 172, 140], im = texture(260, 180, 21); disc(im, 90, 90, 36, SKIN);
  const w = S.skinWeights({ width: 1, height: 1, data: new Uint8ClampedArray([...SKIN, 255]) })[0], bgSkin = S.skinWeights(texture(50, 50, 21)).reduce((a, v) => Math.max(a, v), 0);
  check('the skin rule (Select > Colour range > Skin tones) finds the blob colour and nothing in the background', w > 200 && bgSkin < 40, `blob ${w}, background up to ${bgSkin}`);
  const before = measure(im, SKIN), on = measure(scale(im, { skin: true, width: 182, height: 180 }), SKIN), off = measure(scale(im, { skin: false, width: 182, height: 180 }), SKIN);
  check('protect skin tones on: a skin-coloured blob keeps area and box within 2 % when 30 % narrower', near(on.area / before.area, 1, 0.02) && near(on.w / before.w, 1, 0.02), `${before.w}x${before.h} -> ${on.w}x${on.h}`);
  check('protect skin tones off: the same blob gives way', off.w < on.w, `${off.w} px wide`);
}

/* ---------- heights are widths of the turned picture; Amount 0 is a plain resize ---------- */
{
  const im = texture(90, 70, 31), m = disc(im, 40, 30, 14, RED);
  const tim = { width: 70, height: 90, data: new Uint8ClampedArray(S.transpose(new Uint32Array(im.data.buffer), 90, 70).buffer) }, tm = S.transpose(m, 90, 70);
  const a = scale(im, { protect: m, width: 90, height: 50 }), b = scale(tim, { protect: tm, width: 50, height: 90 });
  const bt = new Uint8ClampedArray(S.transpose(new Uint32Array(b.data.buffer), 50, 90).buffer);
  check('carving the height = carving the width of the turned picture, pixel for pixel', a.width === 90 && a.height === 50 && sameBytes(a.data, bt));
  const plain = S.runSync(S.runJob({ op: 'apply', plan: { W: 90, H: 70, outW: 90, outH: 70, passes: [] }, width: 90, height: 70, data: im.data, channels: 4, fw: 63, fh: 70, filter: 'bicubic' })).result;
  check('Amount 0 = plain resize (paint-geom resize, same filter)', sameBytes(new Uint8ClampedArray(plain.data), resize(im, 63, 70, { filter: 'bicubic' }).data));
  check('Amount 50 %: content-aware part goes halfway', JSON.stringify(S.contentSize(100, 80, 60, 80, 0.5)) === JSON.stringify({ width: 80, height: 80 }));
  const mk = S.applyPlan(S.runSync(S.planGen(im, { protect: m, width: 63, height: 70 })), { width: 90, height: 70, data: m, channels: 1 });
  check('a mask carved with the same plan stays on the disc', mk.width === 63 && mk.data.reduce((s, v) => s + (v > 0), 0) === m.reduce((s, v) => s + (v > 0), 0));
}

/* ---------- the worker's handler gives the same pixels as the page's code ---------- */
{
  const im = texture(120, 90, 41), m = disc(im, 50, 45, 20, RED);
  const msg = { op: 'plan', width: 120, height: 90, data: im.data, protect: m, skin: true, tw: 84, th: 80 };
  const posts = []; onJob({ n: 7, ...structuredClone(msg) }, (r, transfer) => posts.push({ r: structuredClone(r, { transfer: transfer || [] }) }));
  const last = posts.at(-1).r, page = await S.runAsync(S.runJob(msg));
  check('worker handler answers with progress first, then the plan (same n)', posts.length > 1 && posts[0].r.progress !== undefined && last.n === 7 && !!last.plan);
  check('worker plan = page plan', last.plan.passes.length === page.result.plan.passes.length && last.plan.passes.every((s, i) => sameBytes(s.order, page.result.plan.passes[i].order)));
  const am = { op: 'apply', plan: page.result.plan, width: 120, height: 90, data: im.data, channels: 4, fw: 84, fh: 80, filter: 'bicubic' }, ap = [];
  onJob({ n: 8, ...structuredClone(am) }, (r, transfer) => ap.push(structuredClone(r, { transfer: transfer || [] })));
  const pageOut = (await S.runAsync(S.runJob(am))).result;
  check('worker apply = page apply, pixel for pixel', ap.at(-1).width === 84 && sameBytes(new Uint8Array(ap.at(-1).data), new Uint8Array(pageOut.data)));
  const er = []; onJob({ n: 9, op: 'plan', width: 9000, height: 9000, data: new Uint8ClampedArray(4) }, r => er.push(r));
  check('worker refuses a picture that is too big with a plain sentence', er.length === 1 && /too big/.test(er[0].error || ''));
}

/* ---------- the live preview's kept carvers give the same result as a fresh plan ---------- */
{
  const im = texture(80, 60, 51), m = disc(im, 30, 30, 12, RED);
  let ok = true;
  for (const [tw, th] of [[70, 60], [44, 60], [60, 60], [60, 45], [60, 52], [96, 60], [130, 60], [70, 72]]) {
    const pv = S.runSync(S.runJob({ op: 'preview', key: 'k1', width: 80, height: 60, data: im.data, protect: m, skin: false, tw, th, fw: tw, fh: th })).result;
    const fresh = scale(im, { protect: m, width: tw, height: th });
    if (pv.width !== tw || pv.height !== th || !sameBytes(new Uint8ClampedArray(pv.data), fresh.data)) { ok = false; console.log('  preview differs at', tw, th); }
  }
  check('preview (carvers kept between calls, any order of sizes) = a fresh plan, pixel for pixel', ok);
}

/* ---------- on a headless Paint ---------- */
const tick = () => new Promise(r => setTimeout(r, 0));
const quietly = async fn => { const w = console.warn; const said = []; console.warn = (...a) => said.push(a.map(String).join(' ')); try { return [await fn(), said]; } finally { console.warn = w; } };
function headlessApp(features, { w = 120, h = 80 } = {}) {
  const app = Object.create(App.prototype), notes = [];
  Object.assign(app, {
    dialog: null, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [],
    sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(),
    working: 0, refreshPanels() {}, doc: createDoc(w, h), active: 0, notes,
  });
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage,
    clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y, zoomStep() {}, fitRect() {}, fit() {}, actual() {} };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
// a picture: textured background with a red disc, a smaller layer off the canvas edge with a mask, a hidden layer, a
// selection on the disc and a saved channel
function setUp(app) {
  const W = app.doc.width, H = app.doc.height, bg = texture(W, H, 61), m = disc(bg, 44, 40, 18, RED);
  app.doc.layers[0].data.set(bg.data);
  const small = createLayer(30, 20, { name: 'Small' }); small.x = 70; small.y = -6; small.data.set(texture(30, 20, 62).data);
  small.mask = { x: 70, y: -6, width: 30, height: 20, data: new Uint8Array(600).fill(200), background: 0, enabled: true };
  const hidden = createLayer(W, H, { name: 'Hidden' }); hidden.visible = false; hidden.data.set(texture(W, H, 63).data);
  app.doc.layers.push(small, hidden);
  app.sel = { ...makeMask(W, H), data: m };
  app.doc.channels = [{ name: 'Disc', mask: { ...makeMask(W, H), data: m.slice() } }, { name: 'Old size', mask: makeMask(10, 10) }];
  return m;
}
const docState = app => ({ w: app.doc.width, h: app.doc.height, layers: app.doc.layers.map(l => ({ l, x: l.x, y: l.y, w: l.width, h: l.height, data: l.data, bytes: l.data.slice(), mask: l.mask && { ...l.mask, bytes: l.mask.data.slice() } })), sel: app.sel, steps: app.history.index });
const sameState = (app, s) => app.doc.width === s.w && app.doc.height === s.h && app.doc.layers.length === s.layers.length && app.doc.layers.every((l, i) => { const o = s.layers[i]; return l === o.l && l.x === o.x && l.y === o.y && l.width === o.w && l.height === o.h && sameBytes(l.data, o.bytes) && (!o.mask || (l.mask && l.mask.x === o.mask.x && l.mask.width === o.mask.width && sameBytes(l.mask.data, o.mask.bytes))); });
{
  const app = headlessApp([casFeature]), ext = app.ext;
  const imageMenu = app.shell.menus.find(([n]) => n === 'Image')[1].map(it => it === '-' ? '-' : it.label);
  const i = imageMenu.indexOf('Content-aware scale…');
  check('Image menu has "Content-aware scale…" right after "Resize and skew…"', i > 0 && imageMenu[i - 1] === 'Resize and skew…', imageMenu.join(' | '));
  const item = app.shell.menus.find(([n]) => n === 'Image')[1].find(it => it?.label === 'Content-aware scale…');
  check('its key is shown as Ctrl+Alt+Shift+C', item?.key === 'Ctrl+Alt+Shift+C', item?.key);
  const [took] = await quietly(async () => { const r = ext.menuKey({ key: 'C', code: 'KeyC', ctrlKey: true, altKey: true, shiftKey: true }); await tick(); await tick(); return r; });
  check('Ctrl+Alt+Shift+C is taken by the menu item (before Shift+Ctrl+C = Copy merged)', took === true);
  check('command transform.cas is registered', ext.commands().some(c => c.id === 'transform.cas'));
  // with every feature Paint loads (ext/features.mjs, this one among them): it starts without a warning and its key is its own
  const [all, said] = await quietly(async () => { const list = await loadFeatures(FEATURES); return { list, app: headlessApp(list) }; });
  check('with all of Paint\'s features: every one loads and starts, no warnings, this one among them', all.list.length === FEATURES.length && all.app.ext.features.length === all.list.length && all.list.some(f => f.id === 'transform.cas') && !said.length, said.join(' / '));
  const others = all.app.ext.bindings().filter(b => b.combo?.ctrl && b.combo.alt && b.combo.shift && b.combo.key === 'c');
  const menuKeys = []; const walk = items => { for (const it of Array.isArray(items) ? items : []) { if (!it || it === '-') continue; if (Array.isArray(it.sub)) walk(it.sub); else if (/^Ctrl\+Alt\+Shift\+C$/.test(it.key || '')) menuKeys.push(it.label); } };
  for (const [, items] of all.app.shell.menus) walk(items);
  check('no other key or menu item of any feature or of Paint is Ctrl+Alt+Shift+C', others.length === 1 && /Content-aware/.test(others[0].label) && menuKeys.length === 1, others.map(b => b.label).concat(menuKeys).join(', '));
  const m = setUp(app);
  check('Protect offers the selection and the saved channel of the picture\'s size (not one of another size)', JSON.stringify(protectChoices({ doc: app.doc, selection: app.sel }).map(c => c[0])) === JSON.stringify(['none', 'selection', 'channel:0']));
  const before = docState(app), discBefore = measure(app.doc.layers[0], RED);
  await app.ext.run('transform.cas', { width: 84, height: 80, protect: 'selection' });
  const [bgL, smallL, hiddenL] = app.doc.layers;
  check('whole picture: the canvas is 84 x 80 and the bottom layer covers it', app.doc.width === 84 && app.doc.height === 80 && bgL.width === 84 && bgL.height === 80 && bgL.x === 0 && bgL.y === 0);
  const d = measure(bgL, RED);
  check('whole picture: the protected disc keeps area and box within 2 %', near(d.area / discBefore.area, 1, 0.02) && near(d.w / discBefore.w, 1, 0.02), `${discBefore.w}x${discBefore.h} ${discBefore.area} -> ${d.w}x${d.h} ${d.area}`);
  check('whole picture: one undo step named "Content-aware scale"', app.history.index === before.steps + 1 && app.history.names()[app.history.index - 1] === 'Content-aware scale');
  check('a layer smaller than the canvas is cut to the canvas and stays as small as its pixels', smallL.y === 0 && smallL.height === 14 && smallL.width < 30 && smallL.x + smallL.width <= 84, `${smallL.x},${smallL.y} ${smallL.width}x${smallL.height}`);
  let onPixels = 0, opaque = 0, shown = 0;
  for (let y = 0; y < smallL.height; y++) for (let x = 0; x < smallL.width; x++) if (smallL.data[(y * smallL.width + x) * 4 + 3]) { opaque++; if (smallL.mask?.data[(smallL.y + y) * 84 + smallL.x + x] === 200) onPixels++; }
  if (smallL.mask) for (const v of smallL.mask.data) if (v === 200) shown++;
  check('its mask is carved the same way: canvas size, background kept, on the same pixels', smallL.mask && smallL.mask.width === 84 && smallL.mask.height === 80 && smallL.mask.background === 0 && opaque > 0 && onPixels === opaque && shown === opaque, `${opaque} pixels, ${onPixels} under the mask, ${shown} mask pixels`);
  check('the hidden layer is scaled too and stays hidden', hiddenL.width === 84 && hiddenL.height === 80 && hiddenL.visible === false);
  check('the selection is carved with the picture and still covers the disc', app.sel && app.sel.width === 84 && app.sel.data.reduce((s, v) => s + (v > 0), 0) === m.reduce((s, v) => s + (v > 0), 0));
  await app.undo();
  check('undo brings back the picture exactly: size, every layer, mask, selection', sameState(app, before) && app.sel === before.sel);
  await app.redo();
  check('redo makes it again', app.doc.width === 84 && app.doc.layers[0].width === 84);
  await app.undo();
  // a saved channel protects the same way
  await app.ext.run('transform.cas', { widthPercent: 70, protect: 'channel:0' });
  const dc = measure(app.doc.layers[0], RED);
  check('a saved channel protects like the selection (70 % width)', app.doc.width === 84 && near(dc.area / discBefore.area, 1, 0.02), `${dc.area}`);
  await app.undo();
  // Amount 0 = plain resize of every layer
  await app.ext.run('transform.cas', { width: 84, height: 80, amount: 0 });
  check('Amount 0 on the whole picture = Image > Resize of the bottom layer (same filter)', sameBytes(app.doc.layers[0].data, resize({ width: 120, height: 80, data: before.layers[0].bytes }, 84, 80, { filter: app.opts.filter }).data));
  await app.undo();
  check('nothing to do (same size): no undo step', (await app.ext.run('transform.cas', { width: 120, height: 80 })) === false && app.history.index === before.steps);
  // Cancel while it works: the picture stays as it was
  app.shell.progress = (t, cancel) => ({ set() { cancel?.(); }, done() {} }); // the person presses Cancel as soon as the bar moves
  let err = null; try { await app.ext.run('transform.cas', { width: 60, height: 80 }); } catch (e) { err = e; }
  app.shell.progress = () => ({ set() {}, done() {} });
  check('Cancel: an AbortError, the picture unchanged and no undo step', err?.name === 'AbortError' && sameState(app, before) && app.history.index === before.steps, err?.message);
  // This layer only: the layer's pixels shrink around their centre, the canvas stays
  app.active = 1; const sm = app.doc.layers[1], b0 = { x: sm.x, y: sm.y, w: sm.width, h: sm.height }; // (all of its pixels, also the part above the canvas)
  await app.ext.run('transform.cas', { widthPercent: 50, scope: 'layer' });
  check('this layer only: the canvas stays 120 x 80', app.doc.width === 120 && app.doc.height === 80);
  check('this layer only: the layer is half as wide, centred where it was', sm.width === 15 && sm.height === b0.h && sm.x === b0.x + 8 && sm.y === b0.y, `${sm.x},${sm.y} ${sm.width}x${sm.height}`);
  check('this layer only: its mask follows it', sm.mask.width === 15 && sm.mask.x === sm.x);
  await app.undo();
  check('undo of this layer only', sameState(app, before));
  sm.locked = true;
  let le = null; try { await app.ext.run('transform.cas', { widthPercent: 50, scope: 'layer' }); } catch (e) { le = e; }
  sm.locked = false;
  check('a locked layer is refused kindly (this layer only)', le?.friendly && /locked/.test(le.message));
  app.active = 0;
  // limits
  let lim = null; try { await app.ext.run('transform.cas', { width: 400, height: 80 }); } catch (e) { lim = e; }
  check('more than 3 times as wide is refused kindly', lim?.friendly && /3 times/.test(lim.message), lim?.message);
  check('size limits: side over 16384 and megapixels over the cap are refused', /16384/.test(limitText(10000, 1000, 17000, 1000)) && /megapixels/.test(limitText(6000, 5000, 5000, 5000, 25e6)) && limitText(1000, 800, 700, 800) === '');
}

/* ---------- through a worker (an in-process stand-in that copies messages like a real one) = without one ---------- */
{
  class CopyingWorker {
    constructor() { this.l = { message: [], error: [] }; this.dead = false; setTimeout(() => this.emit({ ready: true }), 0); CopyingWorker.made++; }
    addEventListener(t, f) { this.l[t].push(f); }
    removeEventListener(t, f) { this.l[t] = this.l[t].filter(x => x !== f); }
    postMessage(m, transfer = []) { const copy = structuredClone(m, { transfer }); CopyingWorker.ops.push(copy.op); setTimeout(() => onJob(copy, (r, tr = []) => { if (!this.dead) this.emit(structuredClone(r, { transfer: tr })); }), 0); }
    emit(data) { for (const f of this.l.message) f({ data }); }
    terminate() { this.dead = true; }
  }
  CopyingWorker.made = 0; CopyingWorker.ops = [];
  const run = async useWorker => {
    if (useWorker) globalThis.Worker = CopyingWorker; else delete globalThis.Worker;
    const app = headlessApp([casFeature]); setUp(app);
    await app.ext.run('transform.cas', { width: 90, height: 70, protect: 'selection', skin: true });
    delete globalThis.Worker;
    return app.doc.layers.map(l => ({ x: l.x, y: l.y, w: l.width, h: l.height, data: l.data, mask: l.mask?.data })).concat([{ sel: app.sel.data }]);
  };
  const a = await run(false), b = await run(true);
  check('the stand-in worker did the work (plan, then one apply per layer, mask and selection)', CopyingWorker.made === 1 && CopyingWorker.ops[0] === 'plan' && CopyingWorker.ops.filter(o => o === 'apply').length === 5, CopyingWorker.ops.join(','));
  check('through the worker = on the page: every layer, mask and the selection, pixel for pixel', a.length === b.length && a.every((x, i) => (x.sel ? sameBytes(x.sel, b[i].sel) : x.x === b[i].x && x.y === b[i].y && x.w === b[i].w && x.h === b[i].h && sameBytes(x.data, b[i].data) && (!x.mask || sameBytes(x.mask, b[i].mask)))));
}

/* ---------- the window, on a tiny stand-in page (the browser test checks the real one) ---------- */
{
  class El {
    constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, l: {}, className: '', textContent: '', title: '', checked: false, disabled: false, parent: null, _v: undefined }); this.classList = { add: c => { this.className = (this.className + ' ' + c).trim(); }, contains: c => this.className.split(/\s+/).includes(c), remove() {}, toggle() {} }; }
    get value() { return this.tagName === 'SELECT' ? this._v ?? this.options.find(o => !o.disabled)?.value ?? '' : this._v ?? this.attrs.value ?? ''; }
    set value(v) { this._v = String(v); }
    get options() { return this.children.filter(c => c.tagName === 'OPTION'); }
    get isConnected() { for (let p = this.parent; p; p = p.parent) if (p.root) return true; return false; }
    append(...k) { for (const c of k) { if (c && typeof c === 'object') c.parent = this; this.children.push(c); } }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    addEventListener(t, f) { (this.l[t] ||= []).push(f); }
    removeEventListener(t, f) { this.l[t] = (this.l[t] || []).filter(x => x !== f); }
    fire(t) { for (const f of this.l[t] || []) f({ target: this, preventDefault() {}, stopPropagation() {} }); }
    all() { const out = [], walk = e => { for (const c of e.children) if (c?.nodeType === 1) { out.push(c); walk(c); } }; walk(this); return out; }
    querySelector(s) { const m = /^\.([\w-]+)$/.exec(s); return m ? this.all().find(e => e.classList.contains(m[1])) || null : null; }
    showModal() {} show() {} close() {} focus() {} select() {}
  }
  const had = globalThis.document;
  globalThis.document = { createElement: t => new El(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new El('head') };
  try {
    let api = null;
    const app = headlessApp([{ ...casFeature, setup(p) { api = p; casFeature.setup(p); } }], { w: 160, h: 100 });
    app.dialog = Object.assign(new El('div'), { root: true }); app.focusCanvas = () => {};
    app.doc.layers[0].data.set(texture(160, 100, 81).data);
    const done = api.runCommand('transform.cas');
    for (let k = 0; k < 5 && !app.dialog.children.length; k++) await new Promise(r => setTimeout(r, 5));
    const dlg = app.dialog.children.find(c => c.tagName === 'DIALOG');
    check('the window opens with its hook (not enumerable) and its controls', !!dlg?._cas && !Object.keys(dlg).includes('_cas') && ['pt-cas-w', 'pt-cas-h', 'pt-cas-pct', 'pt-cas-px', 'pt-cas-keep', 'pt-cas-amount', 'pt-cas-protect', 'pt-cas-skin', 'pt-cas-scope', 'pt-cas-preview', 'pt-cas-size', 'pt-cas-note'].every(c => dlg.querySelector('.' + c)));
    let p = await dlg._cas.previewReady();
    check('first preview: 80 % width, and the size line says so', p?.width === 128 && p.height === 100 && dlg.querySelector('.pt-cas-size').textContent.startsWith('New size: 128 × 100 pixels'), dlg.querySelector('.pt-cas-size').textContent);
    const w = dlg.querySelector('.pt-cas-w').input; w.value = '50'; w.fire('input');
    const keep = dlg.querySelector('.pt-cas-keep'); keep.checked = true; keep.fire('change');
    p = await dlg._cas.previewReady();
    check('typing 50 % with "Keep the proportions": the preview follows (80 x 50)', p?.width === 80 && p.height === 50, JSON.stringify(dlg._cas.values()));
    w.value = '400'; w.fire('input'); await dlg._cas.previewReady();
    check('too wide: the note says why', /3 times/.test(dlg._cas.note), dlg._cas.note);
    w.value = '75'; w.fire('input'); await dlg._cas.previewReady();
    dlg.all().find(e => e.tagName === 'BUTTON' && e.className === 'pt-primary').fire('click');
    check('OK makes the full-size change: 120 x 75, one undo step', (await done) === true && app.doc.width === 120 && app.doc.height === 75 && app.history.names().at(-1) === 'Content-aware scale');
  } finally { if (had) globalThis.document = had; else delete globalThis.document; }
}

/* ---------- timings: 2 MP and 12 MP, 30 % narrower ---------- */
if (!process.env.QUICK) {
  const scene = (W, H, seed) => {
    const r = rnd(seed), u = Math.min(W, H) / 600, d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4, hill = H * (0.55 + 0.06 * Math.sin(x / W * 7));
      let c = y < hill ? [90 + 80 * y / H, 140 + 60 * y / H, 230] : [70 + 60 * r(), 120 + 50 * Math.sin(x * 0.2 / u) * Math.sin(y * 0.17 / u) + 30 * r(), 40 + 30 * r()];
      if ((x - 0.3 * W) ** 2 + (y - 0.62 * H) ** 2 < (0.09 * Math.min(W, H)) ** 2) c = RED;
      if (Math.abs(x - 0.6 * W) < 3 * u && y > 0.2 * H) c = [50, 40, 30];
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
    }
    return { width: W, height: H, data: d };
  };
  for (const [W, H] of [[1633, 1225], [4243, 2828]]) {
    const im = scene(W, H, 71), n = Math.round(W * 0.3);
    const t0 = performance.now(), plan = S.runSync(S.runJob({ op: 'plan', width: W, height: H, data: im.data, tw: W - n, th: H })).result.plan;
    const t1 = performance.now(), out = S.runSync(S.runJob({ op: 'apply', plan, width: W, height: H, data: im.data, channels: 4 })).result;
    const t2 = performance.now();
    check(`${(W * H / 1e6).toFixed(0)} MP, 30 % narrower: valid seams and the right size`, out.width === W - n && out.height === H && (W * H > 3e6 || !orderProblem(plan.passes[0].order, W, H, n)));
    console.log(`  ${W}x${H} (${(W * H / 1e6).toFixed(1)} MP) 30 % narrower: seams ${(t1 - t0).toFixed(0)} ms (reduced copy + corridors), carving each layer ${(t2 - t1).toFixed(0)} ms`);
    if (W * H < 3e6) {
      const t3 = performance.now(), exact = S.runSync(S.orderSeams(S.packPremul(im), null, W, H, n, { exactMax: 1e9 })), t4 = performance.now();
      const eE = removedEnergy(im, exact, n), eR = removedEnergy(im, plan.passes[0].order, n);
      console.log(`  same picture carved exactly at full size: ${(t4 - t3).toFixed(0)} ms; removed forward energy reduced/exact = ${(eR / eE).toFixed(3)} (1 = as good as exact)`);
      check('2 MP: the reduced-copy seams cost at most 35 % more energy than exact ones', eR / eE < 1.35, (eR / eE).toFixed(3));
    }
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
