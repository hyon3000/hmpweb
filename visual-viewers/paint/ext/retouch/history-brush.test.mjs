// Node test of the History brush (ext/retouch/history-brush.mjs) and of reading a layer at another state of the history
// (ext/retouch/history-state.mjs), synthetic pictures only:
//  - every layer at every state, read from the tile history, against the picture Paint's own undo / redo shows at that state
//    (random runs of brush strokes, fills, effects, layers that grow, move, are added, removed or merged, canvas size changes,
//    turns, undo, redo, history jumps and History brush strokes), and against copies kept while the steps were made;
//  - reading changes nothing: the picture, the history (steps, saved tiles, index), the selection, the active layer;
//  - the tool: sources Open, a middle step and an undone step, chosen in the options bar or with the History panel marks;
//    full coverage gives the source exactly; Opacity mixes without building up when the stroke crosses itself; Flow builds up;
//    the selection (soft edges too); one undo step, exact undo / redo, a cancelled drag; layers that grew, moved or had an
//    effect; refusals (a layer added later, another canvas size, quick mask, mask painting, locked, hidden); steps dropped from
//    the start and steps removed by painting after going back (fall back to the oldest state, said once);
//  - the History panel marks on a stand-in page, with a stand-in MutationObserver.
// Run: node visual-viewers/paint/ext/retouch/history-brush.test.mjs (VERBOSE=1 shows every check)
import { createHash } from 'node:crypto';
import feature, { decorateHistoryRows, ICON, HINT } from './history-brush.mjs?v=96b21a66';
import { layerAtState, structureAt, stateOf } from './history-state.mjs?v=1f77836f';
import { mixByCoverage } from './stroke-mask.mjs?v=c1fdcdee';
import { headlessApp, apiOf, drag, counter, image, valueNoise, rand, setLayerImage, tick, createLayer, createDoc } from './testkit.mjs?v=8fcd655a';
import { makeMask, featherMask } from '../../paint-mask.mjs?v=f048b3f6';
import { applyEffect } from '../../paint-effects.mjs?v=c1786244';
import { mergeDown } from '../../paint-doc.mjs?v=87b894ff';
import { TOOLBOX } from '../../paint-shell.mjs?v=72c8d443';
import { h } from '../../paint-ui.mjs?v=ff480f9c';

const check = counter('history brush');
const started = Date.now(), measured = []; // key numbers, printed at the end
const ID = 'retouch.history-brush', TOOL = 'history-brush';

/* ---------- helpers ---------- */
// two filters for the tests: an invert, and a glow that needs 4 px of room (the layer grows beyond its edges and the canvas)
const fxFeature = {
  id: 'test.fx', setup(p) {
    p.addFilter({ id: 'test.invert', name: 'Invert', group: 'Test', params: [], apply: img => ({ width: img.width, height: img.height, data: img.data.map((v, i) => i % 4 === 3 ? v : 255 - v) }) });
    p.addFilter({ id: 'test.glow', name: 'Glow', group: 'Test', params: [], margin: () => 4, apply: img => {
      const { width: w, height: hh, data: d } = img, out = new Uint8ClampedArray(d);
      for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3]) continue;
        let near = false;
        for (let j = Math.max(0, y - 2); j <= Math.min(hh - 1, y + 2) && !near; j++) for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++) if (d[(j * w + i) * 4 + 3]) { near = true; break; }
        if (near) out.set([255, 230, 0, 120], (y * w + x) * 4);
      }
      return { width: w, height: hh, data: out };
    } });
  },
};
const nz = valueNoise(7);
const texture = (w, hh, s = 0) => image(w, hh, (x, y) => [255 * nz(x / 11 + s, y / 9), 255 * nz(x / 7 + 40 + s, y / 13), 255 * nz(x / 17 + 90, y / 6 + s), 255]);
function makeApp(w = 260, hh = 140, opts = {}, picture = null) {
  const app = headlessApp([feature, fxFeature], { w, h: hh });
  setLayerImage(app, picture || texture(w, hh));
  app.fxModule = {}; // the test filters need no filter library
  Object.assign(app.opts, { size: 24, hardness: 100, opacity: 100, flow: 100, pressureSize: true, pressureOpacity: false, autoSelect: false, ...opts });
  return app;
}
const fx = (app, id) => app.ext.effects([]).find(e => e.id === id);
const lastNote = app => app.notes.at(-1)?.[0] || '';
const notesWith = (app, re) => app.notes.filter(([t]) => re.test(t)).length;
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const sameArr = (a, b) => a.length === b.length && (ArrayBuffer.isView(a) && ArrayBuffer.isView(b) ? a.byteLength === b.byteLength && bytes(a).equals(bytes(b)) : a.every((v, i) => v === b[i]));
const hash = d => createHash('md5').update(bytes(d)).digest('base64');
// a copy of a layer (its place, size and pixels) and of every layer
const copyOf = l => ({ l, x: l.x, y: l.y, width: l.width, height: l.height, data: new Uint8ClampedArray(l.data) });
const docCopy = app => ({ width: app.doc.width, height: app.doc.height, layers: app.doc.layers.map(copyOf) });
const layerIn = (dc, l) => dc.layers.find(c => c.l === l) || null;
// the pixel at document point (X, Y) of a layer copy (transparent outside it)
const at = (c, X, Y) => { const i = X - c.x, j = Y - c.y; if (!c || i < 0 || j < 0 || i >= c.width || j >= c.height) return [0, 0, 0, 0]; const o = (j * c.width + i) * 4; return [c.data[o], c.data[o + 1], c.data[o + 2], c.data[o + 3]]; };
const sameLayer = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && sameArr(a.data, b.data);
const one = px => ({ width: 1, height: 1, data: Uint8ClampedArray.from(px) });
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
// After a full-coverage stroke along pts (brush radius R): inside (R - 2 from the path) the layer must equal `want` (a layer
// copy, or null for transparent), beyond R + 2 it must equal `was`. Returns { inner, outer, badIn, badOut }.
function strokeCheck(app, layer, pts, R, want, was) {
  const now = copyOf(layer), d = app.doc;
  let inner = 0, outer = 0, badIn = 0, badOut = 0;
  for (let Y = 0; Y < d.height; Y++) for (let X = 0; X < d.width; X++) {
    const s = segDist(X + 0.5, Y + 0.5, pts);
    if (s <= R - 2) { inner++; if (!sameArr(at(now, X, Y), want ? at(want, X, Y) : [0, 0, 0, 0])) badIn++; }
    else if (s > R + 2) { outer++; if (!sameArr(at(now, X, Y), at(was, X, Y))) badOut++; }
  }
  return { inner, outer, badIn, badOut };
}
// object ids that stay the same between calls (to see that nothing was replaced)
const OIDS = new WeakMap(); let nextOid = 1;
const oid = o => o == null ? 0 : OIDS.get(o) || (OIDS.set(o, nextOid), nextOid++);
// Everything reading must not change: the history (steps, their saved tiles and snapshots, index), the layers, the selection
// and the active layer. strict: the saved tile arrays must be the very same objects (undo and redo replace them); contents:
// hash the saved tiles too (the layers are always hashed).
function fingerprint(app, { strict = true, contents = true } = {}) {
  const H = app.history, out = [H.index, H.steps.length, H.depth, H.cur ? 'open' : '-', app.active, oid(app.sel), app.sel ? hash(app.sel.data) : 0, app.doc.width, app.doc.height];
  for (const s of H.steps) {
    out.push(s.name, s.tiles.length, oid(s.before), oid(s.after));
    for (const t of s.tiles) out.push(oid(t.buf), strict ? oid(t.data) : 0, t.x, t.y, t.w, t.h, contents ? hash(t.data) : '');
  }
  for (const l of app.doc.layers) out.push(oid(l), l.x, l.y, l.width, l.height, l.opacity, oid(l.data), hash(l.data));
  return out.join(',');
}
// the Source list of the options bar, and choosing a state in it
const sourceSelect = app => app.ext.options(TOOL)[0].children.find(c => c.tagName === 'SELECT');
function setSource(app, J) { const sel = sourceSelect(app); sel.value = String(J); sel.fire('change'); return sel; }
const P = (x, y) => ({ x, y, pressure: 1, button: 0, right: false, shift: false, alt: false, ctrl: false, type: 'mouse' });
async function brushStroke(app, pts, color, { li = app.active, size = 16 } = {}) {
  if (li !== app.active) app.setActive(li);
  const size0 = app.opts.size;
  app.setColor('fg', color); app.setTool('brush'); app.opts.size = size;
  await drag(app, pts);
  app.opts.size = size0;
}

/* ---------- every layer at every state against Paint's own undo and redo (random runs) ---------- */
// Reads each layer ever seen at each state, then jumps the real history to each state and compares; jumps back at the end.
function verifyAllStates(app, ever, contents) {
  const H = app.history, n = H.steps.length, i0 = H.index, doc = app.doc, list = [...ever];
  const strict0 = fingerprint(app, { contents }), loose0 = fingerprint(app, { strict: false, contents: false });
  const rec = [];
  for (let J = 0; J <= n; J++) rec.push(list.map(l => { const s = layerAtState(H, doc, l, J); return s.ok ? { ...s.image(), dw: s.docWidth, dh: s.docHeight } : null; }));
  const untouched = fingerprint(app, { contents }) === strict0;
  let compared = 0, wrong = 0, missing = 0, first = '';
  for (let J = 0; J <= n; J++) {
    H.jump(J);
    list.forEach((l, k) => {
      const r = rec[J][k], there = doc.layers.includes(l);
      if (!there) { if (r) { wrong++; first ||= `state ${J}: a layer not in the picture was read`; } return; }
      if (!r) { missing++; first ||= `state ${J}: layer ${l.name} could not be read`; return; }
      compared++;
      if (!sameLayer(r, l) || r.dw !== doc.width || r.dh !== doc.height) { wrong++; first ||= `state ${J}: layer ${l.name} differs (${r.x},${r.y} ${r.width}x${r.height} vs ${l.x},${l.y} ${l.width}x${l.height})`; }
    });
  }
  H.jump(i0);
  const back = fingerprint(app, { strict: false, contents: false }) === loose0;
  return { compared, wrong, missing, untouched, back, first, states: n + 1 };
}
async function randomOp(app, api, R, ever, log) {
  app.sel = null; // (undo and history jumps may bring back the selection of an effect below; the strokes are checked without one)
  const L = app.doc.layers, pick = () => Math.floor(R() * L.length), W = app.doc.width, Hh = app.doc.height;
  const pt = () => [Math.floor(R() * W), Math.floor(R() * Hh)], col = () => [R() * 255 | 0, R() * 255 | 0, R() * 255 | 0, 255];
  const ops = ['brush', 'brush', 'brush', 'fill', 'fillOut', 'invert', 'invertSel', 'glow', 'add', 'add', 'move', 'opacity', 'remove', 'merge', 'undo', 'undo', 'redo', 'jump', 'canvas', 'turn', 'hbrush', 'hbrush'];
  const op = ops[Math.floor(R() * ops.length)];
  log.push(op);
  if (op === 'brush') await brushStroke(app, [pt(), pt(), pt()].slice(0, 2 + (R() * 2 | 0)), col(), { li: pick(), size: 4 + (R() * 20 | 0) });
  else if (op === 'fill' || op === 'fillOut') {
    const l = L[pick()], w = 10 + (R() * 50 | 0), hh = 8 + (R() * 30 | 0), c = col();
    const x = op === 'fill' ? Math.floor(R() * (W - w)) : l.x - 6 - (R() * 20 | 0), y = op === 'fill' ? Math.floor(R() * (Hh - hh)) : l.y + l.height - 10;
    await api.step('Fill', () => api.write(l, image(w, hh, () => c), x, y)); // beyond the layer: the layer grows (a new buffer)
  } else if (op === 'invert' || op === 'invertSel' || op === 'glow') {
    app.setActive(pick());
    if (op === 'invertSel') { const m = makeMask(W, Hh), [x0, y0] = pt(); for (let y = y0; y < Math.min(Hh, y0 + 30); y++) for (let x = x0; x < Math.min(W, x0 + 50); x++) m.data[y * W + x] = 255; app.sel = m; }
    await applyEffect(app, fx(app, op === 'glow' ? 'test.glow' : 'test.invert'), {});
    app.sel = null;
  } else if (op === 'add') {
    const w = 16 + (R() * 40 | 0), hh = 12 + (R() * 30 | 0), [x, y] = pt(), t = texture(w, hh, R() * 50);
    ever.add(api.addLayer(createLayer(w, hh, { name: 'L' + (ever.size + 1), x: x - 10, y: y - 10, data: t.data })));
  } else if (op === 'move') {
    app.setActive(pick()); app.setTool('move');
    await drag(app, [[50, 50], [50 + (R() * 30 | 0) - 15, 50 + (R() * 20 | 0) - 10]]);
  } else if (op === 'opacity') api.setLayer(L[pick()], { opacity: Math.round(R() * 100) / 100 }, 'Opacity');
  else if (op === 'remove') { if (L.length > 1) api.removeLayer(L[pick()]); }
  else if (op === 'merge') {
    if (L.length > 1) { const i = 1 + Math.floor(R() * (L.length - 1)); app.beginStep('Merge down', false); mergeDown(app.doc, i, app.history); app.active = i - 1; app.endStep(); }
  } else if (op === 'undo') await app.undo();
  else if (op === 'redo') await app.redo();
  else if (op === 'jump') app.jumpHistory(Math.floor(R() * (app.history.steps.length + 1)));
  else if (op === 'canvas') await app.canvasSize(W === 150 ? 170 : 150, Hh === 90 ? 100 : 90, ['nw', 'c', 'se'][R() * 3 | 0]);
  else if (op === 'turn') await app.rotateImage(180);
  else if (op === 'hbrush') return historyBrushOp(app, R);
  app.sel = null;
  return null;
}
// A History brush stroke from a random state: where the stroke covers fully, the layer becomes the layer at that state.
async function historyBrushOp(app, R) {
  const H = app.history, J = Math.floor(R() * (H.steps.length + 1)), li = Math.floor(R() * app.doc.layers.length);
  app.setActive(li);
  const layer = app.layer, st = layerAtState(H, app.doc, layer, J), want = st.ok ? st.image() : null;
  setSource(app, J); app.setTool(TOOL);
  const W = app.doc.width, Hh = app.doc.height, pts = [[R() * W | 0, R() * Hh | 0], [R() * W | 0, R() * Hh | 0]], size = 10 + (R() * 16 | 0);
  app.opts.size = size;
  const was = copyOf(layer), n0 = H.index, last0 = H.steps[n0 - 1], notes0 = app.notes.length;
  await drag(app, pts);
  const refused = !st.ok || st.docWidth !== W || st.docHeight !== Hh;
  if (refused) return { kind: 'refused', ok: H.index === n0 && H.steps[n0 - 1] === last0 && sameLayer(copyOf(layer), was) && app.notes.length > notes0 && /did not exist|another size/.test(lastNote(app)) };
  const c = strokeCheck(app, layer, pts, size / 2, want, was);
  const same = sameLayer(copyOf(layer), was), top = H.steps[H.index - 1];
  // one new step "History brush" on top (with a short history the oldest step goes, so the index may stay); none when nothing changed
  const steps = same ? H.index === n0 && top === last0 : top !== last0 && top?.name === 'History brush' && H.index === H.steps.length && H.index >= Math.min(n0 + 1, H.maxSteps);
  return { kind: 'painted', ok: c.badIn === 0 && c.badOut === 0 && steps, inner: c.inner, c };
}
{
  let compared = 0, wrong = 0, missing = 0, untouched = true, back = true, states = 0, firstBad = '', strokes = 0, strokeBad = 0, refusals = 0, inner = 0;
  const t0 = Date.now(), logs = [], stepNames = new Set();
  for (const [seed, maxSteps] of [[11], [23], [37], [41], [53, 6], [67, 5]]) { // (the last two with a short history: old steps are dropped)
    const R = rand(seed), app = makeApp(150, 90), api = apiOf(app, ID), ever = new Set(app.doc.layers), log = [];
    if (maxSteps) app.history.maxSteps = maxSteps;
    for (let k = 0; k < 32; k++) {
      const res = await randomOp(app, api, R, ever, log);
      if (res?.kind === 'painted') { strokes++; inner += res.inner; if (!res.ok) { strokeBad++; firstBad ||= `seed ${seed} op ${k} (${log.join(' ')}): history brush stroke ${JSON.stringify(res.c)}`; } }
      if (res?.kind === 'refused') { refusals++; if (!res.ok) { strokeBad++; firstBad ||= `seed ${seed} op ${k}: refusal ${lastNote(app)}`; } }
      for (const l of app.doc.layers) ever.add(l);
      for (const nm of app.history.names()) stepNames.add(nm);
      const v = verifyAllStates(app, ever, k % 5 === 4);
      compared += v.compared; wrong += v.wrong; missing += v.missing; states += v.states; untouched &&= v.untouched; back &&= v.back;
      if ((v.wrong || v.missing) && !firstBad) firstBad = `seed ${seed} op ${k} (${log.join(' ')}): ${v.first}`;
    }
    logs.push(log);
  }
  const kinds = new Set(logs.flat()), wantSteps = ['Brush', 'Fill', 'Invert', 'Glow', 'New layer', 'Move layer', 'Opacity', 'Delete layer', 'Merge down', 'Canvas size', 'Rotate 180°', 'History brush'];
  check(wantSteps.every(nm => stepNames.has(nm)), `  the random changes made real steps of every kind: ${[...stepNames].join(', ')}`);
  check(wrong === 0 && missing === 0 && compared > 1500, `random runs (6 x 32 changes of ${kinds.size} kinds, two with room for only 5 or 6 steps): every layer at every state read from the tile history equals the picture undo / redo shows there: ${compared} layer states compared over ${states} states, ${wrong} wrong, ${missing} missing ${firstBad}`);
  check(untouched, '  reading them changed nothing: the history (steps, saved tiles, snapshots, index), the layers, the selection, the active layer');
  check(back, '  (and jumping the real history there and back left the picture as it was)');
  check(strokes >= 8 && refusals >= 1 && strokeBad === 0, `  History brush strokes from random states among those changes: ${strokes} strokes (${inner} fully covered pixels), each equal to the layer at its state; ${refusals} refused where that state cannot give the layer ${firstBad}`);
  check(Date.now() - t0 < 12000, `  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  measured.push(`random runs: ${compared} layer states over ${states} history states read and compared with Paint's undo / redo: ${wrong} wrong, ${missing} missing; ${strokes} History brush strokes exact, ${refusals} refused (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

/* ---------- a scripted history, against copies kept at each state ---------- */
{
  const app = makeApp(), api = apiOf(app, ID), bg = app.layer, truth = [docCopy(app)];
  await brushStroke(app, [[20, 30], [240, 110]], [220, 30, 30, 255], { size: 20 }); truth.push(docCopy(app));
  await api.step('Fill', () => api.write(bg, image(80, 40, () => [30, 60, 220, 255]), 100, 20)); truth.push(docCopy(app));
  await applyEffect(app, fx(app, 'test.invert'), {}); truth.push(docCopy(app));
  const small = api.addLayer(createLayer(30, 20, { name: 'Small', x: 150, y: 90, data: texture(30, 20, 9).data })); truth.push(docCopy(app));
  await brushStroke(app, [[10, 10], [60, 40]], [0, 200, 0, 255], { size: 12 }); truth.push(docCopy(app)); // on Small: it grows to the canvas
  app.setTool('move'); await drag(app, [[100, 100], [115, 110]]); truth.push(docCopy(app)); // Small moves (same buffer)
  app.setActive(0); await applyEffect(app, fx(app, 'test.glow'), {}); truth.push(docCopy(app)); // Background grows 4 px beyond the canvas
  const H = app.history, n = H.steps.length;
  check(n === 7 && H.index === 7 && small.width === 260 && small.x === 15 && small.y === 10 && bg.x === -4 && bg.width === 268,
    `7 steps: brush, fill, effect, new layer, brush on it (it grew from 30 x 20 to ${small.width} x ${small.height}), move (now at ${small.x}, ${small.y}), glow (Background now ${bg.width} x ${bg.height} at ${bg.x}, ${bg.y}): ${H.names().join(', ')}`);
  let good = 0, all = 0;
  for (let J = 0; J <= n; J++) for (const l of [bg, small]) {
    all++;
    const s = layerAtState(H, app.doc, l, J), t = layerIn(truth[J], l);
    if (!t) { if (!s.ok && s.reason === 'layer') good++; continue; }
    if (s.ok && sameLayer(s.image(), t) && s.docWidth === 260 && s.docHeight === 140) good++;
  }
  check(good === all, `each layer at each of the 8 states equals the copy kept then (place, size and every pixel; Small missing before step 4): ${good} / ${all}`);
  check(structureAt(H, 3) === H.steps[3].before && structureAt(H, 7) === null && stateOf(H, H.steps[2]) === 3 && stateOf(H, null) === 0 && stateOf(H, { name: 'x' }) === -1,
    'the layer list of a state comes from the first later step that changed the list; steps give their states');
  const bad = [layerAtState(H, app.doc, bg, -1), layerAtState(H, app.doc, bg, 9), layerAtState(H, app.doc, bg, 1.5), layerAtState(H, app.doc, small, 2)].map(s => s.ok ? 'ok' : s.reason);
  check(bad.join() === 'state,state,state,layer', 'states that do not exist, and a layer at a state before it was added, are refused: ' + bad.join(', '));
  // undone steps: reading forwards
  await app.undo(); await app.undo(); await app.undo();
  let fwd = 0;
  for (let J = 0; J <= n; J++) { const s = layerAtState(H, app.doc, small, J), t = layerIn(truth[J], small); if (t ? s.ok && sameLayer(s.image(), t) : !s.ok) fwd++; }
  const sb = layerAtState(H, app.doc, bg, 7);
  check(H.index === 4 && fwd === 8 && sb.ok && sameLayer(sb.image(), layerIn(truth[7], bg)), `with 3 steps undone, the undone states read forwards too (Small right at ${fwd} / 8 states; Background at state 7 grown again)`);
  await app.redo(); await app.redo(); await app.redo();

  /* ----- the tool ----- */
  const box = app.ext.toolbox(TOOLBOX), k = box.findIndex(r => r[0] === TOOL);
  check(k === box.findIndex(r => r[0] === 'clone') + 1 && box[k][1] === ICON && box[k][2] === 'Y', `the tool sits after the clone stamp, sign ${ICON}, key Y`);
  check(!TOOLBOX.some(r => r[2] === 'Y') && app.ext.toolSpecs.filter(t => t.key === 'Y').length === 1, '  no other tool uses Y');
  app.setActive(0); app.setTool('brush');
  check(app.ext.key({ key: 'y' }) === true, 'the Y key is taken by the tool');
  await tick();
  check(app.toolId === TOOL && app.view.stage.style.vars['--pt-cursor'] === 'crosshair' && /paints the picture back as it was at "New picture"/.test(lastNote(app)), 'Y chooses it, with a crosshair and a note naming the source: ' + lastNote(app));
  const opts = app.ext.options(TOOL), sel = opts[0].children.find(c => c.tagName === 'SELECT'), labels = sel.children.map(o => o.textContent);
  const names = opts.map(e => e.children?.find?.(c => c.className === 'pt-label')?.textContent || e.children?.find?.(c => c.tagName === 'SPAN')?.textContent || e.textContent);
  check(opts[0].children[0].textContent === 'Source' && sel.value === '0' && labels.length === 8 && labels[0] === 'New picture' && labels[1] === '1. Brush' && labels[7] === '7. Glow (now)',
    'options: Source lists the opened picture and each step, the current one marked; the opened picture is chosen: ' + labels.join(' | '));
  check(names.slice(1, 7).join() === 'Size,Hardness,Opacity,Flow,Pen pressure: size,Pen pressure: opacity' && opts.at(-1).textContent === HINT, '  then Size, Hardness, Opacity, Flow, pen pressure and the hint: ' + names.join(', '));

  // from the opened picture, full coverage: the source pixels exactly
  const pts = [[40, 70], [220, 70]], was = copyOf(bg), n0 = H.index;
  await drag(app, pts);
  const c1 = strokeCheck(app, bg, pts, 12, layerIn(truth[0], bg), was);
  measured.push(`from the opened picture: ${c1.inner} fully covered pixels, ${c1.badIn} differ from the copy kept then; ${c1.badOut} of ${c1.outer} outside changed`);
  check(c1.badIn === 0 && c1.badOut === 0 && c1.inner > 3000, `painting from the opened picture: inside the stroke every pixel is the opened picture's (${c1.inner} pixels, ${c1.badIn} differ), outside it nothing changed (${c1.outer} pixels, ${c1.badOut} differ)`);
  check(H.index === n0 + 1 && H.names()[n0] === 'History brush', 'one undo step "History brush"');
  const after1 = copyOf(bg);
  await app.undo();
  check(sameLayer(copyOf(bg), was), 'undo gives back the picture exactly');
  await app.redo();
  check(sameLayer(copyOf(bg), after1), 'redo puts the stroke back exactly');
  app.tool.down(P(30, 120)); app.tool.move(P(90, 125)); app.tool.move(P(150, 128));
  await tick(5); // (the changes are put in once per frame)
  const midDrag = !sameLayer(copyOf(bg), after1);
  app.tool.cancelDrag();
  check(midDrag && sameLayer(copyOf(bg), after1) && H.index === n0 + 1 && !H.active, 'a cancelled drag (a second finger) takes the stroke back');

  // a middle step, chosen in Source
  setSource(app, 2);
  const pts2 = [[30, 25], [230, 25]], was2 = copyOf(bg);
  await drag(app, pts2);
  const c2 = strokeCheck(app, bg, pts2, 12, layerIn(truth[2], bg), was2);
  check(c2.badIn === 0 && c2.badOut === 0 && c2.inner > 3000 && sourceSelect(app).value === '2', `from step 2 (chosen in Source): the stroke is that state's pixels (${c2.inner} pixels, ${c2.badIn} differ; ${c2.badOut} outside)`);
  // the layer that grew from 30 x 20: outside its old edges it was transparent then; and it moved since
  app.setActive(1); setSource(app, 4);
  const pts3 = [[120, 80], [200, 120]], was3 = copyOf(small);
  await drag(app, pts3);
  const c3 = strokeCheck(app, small, pts3, 12, layerIn(truth[4], small), was3), now3 = copyOf(small);
  let clear = 0, solid = 0;
  for (let Y = 0; Y < 140; Y++) for (let X = 0; X < 260; X++) if (segDist(X + 0.5, Y + 0.5, pts3) <= 10) { const inOld = X >= 150 && X < 180 && Y >= 90 && Y < 110, a = at(now3, X, Y)[3]; if (!inOld && a === 0) clear++; if (inOld && a === 255) solid++; }
  check(c3.badIn === 0 && c3.badOut === 0 && clear > 800 && solid > 200, `a layer that grew and moved since: painting from when it was 30 x 20 at (150, 90) brings that back where it was on the canvas (${solid} pixels) and clears the rest (${clear} pixels transparent); ${c3.badIn} / ${c3.badOut} differ`);
  // the glow grew the Background beyond the canvas: painting from before it
  app.setActive(0); setSource(app, 6);
  const pts4 = [[0, 5], [259, 5]], was4 = copyOf(bg);
  await drag(app, pts4);
  const c4 = strokeCheck(app, bg, pts4, 12, layerIn(truth[6], bg), was4);
  check(c4.badIn === 0 && c4.badOut === 0 && c4.inner > 2000, `a layer an effect grew beyond the canvas: painting from before the effect (${c4.inner} pixels exact, ${c4.badOut} changed outside the stroke)`);

  // partial coverage: Opacity 50 % mixes once and does not build up when the stroke crosses itself
  setSource(app, 0); app.opts.opacity = 50;
  const was5 = copyOf(bg), src5 = layerIn(truth[0], bg), pts5 = [[40, 100], [220, 100], [40, 100], [220, 100]];
  await drag(app, pts5);
  const now5 = copyOf(bg);
  let mixed = 0, worst5 = 0, strong = 0;
  for (let Y = 88; Y < 112; Y++) for (let X = 50; X < 210; X++) {
    if (segDist(X + 0.5, Y + 0.5, pts5) > 10) continue;
    const a = at(was5, X, Y), b = at(src5, X, Y), want = mixByCoverage(one(a), one(b), Uint8Array.of(128)).data, got = at(now5, X, Y);
    mixed++; if (a.some((v, c) => Math.abs(v - b[c]) >= 20)) strong++;
    worst5 = Math.max(worst5, ...got.map((v, c) => Math.abs(v - want[c])));
  }
  measured.push(`Opacity 50 %, the stroke crossing itself 4 times: largest difference from one 50 % mix ${worst5} over ${mixed} pixels`);
  check(mixed > 2000 && strong > 500 && worst5 <= 1, `Opacity 50 %: inside the stroke each pixel is the source mixed half over the pixel before, also where the stroke went over itself 4 times: ${mixed} pixels (${strong} far from the source, where building up would show), largest difference ${worst5}`);
  app.opts.opacity = 100;
  // Flow 20 %: one click covers a fifth, a stroke going back and forth builds up to all of it
  app.opts.flow = 20;
  const was6 = copyOf(bg), src6 = layerIn(truth[0], bg);
  let spot = null, far = -1;
  for (let X = 70; X < 190; X++) for (let Y = 118; Y < 128; Y++) { const a = at(was6, X, Y), b = at(src6, X, Y), d = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]); if (d > far) { far = d; spot = [X, Y]; } }
  const share = () => { const [X, Y] = spot, a = at(was6, X, Y), b = at(src6, X, Y), c = at(copyOf(bg), X, Y); let s = 0, m = 0; for (let ch = 0; ch < 3; ch++) if (Math.abs(b[ch] - a[ch]) > 30) { s += (c[ch] - a[ch]) / (b[ch] - a[ch]); m++; } return m ? s / m : NaN; };
  await drag(app, [spot]);
  const once = share();
  const back = []; for (let k = 0; k < 8; k++) back.push([spot[0] + (k % 2 ? 30 : -30), spot[1]]);
  await drag(app, back);
  const many = share();
  measured.push(`Flow 20 %: one click ${(once * 100).toFixed(1)} % of the way to the source, 8 passes ${(many * 100).toFixed(1)} %`);
  check(Math.abs(once - 0.2) < 0.03 && many > 0.95, `Flow 20 %: one click moves a pixel ${(once * 100).toFixed(1)} % of the way to the source, strokes over it build up to ${(many * 100).toFixed(1)} %`);
  app.opts.flow = 100;

  // the selection: hard, then soft
  const selMask = makeMask(260, 140); for (let Y = 0; Y < 140; Y++) for (let X = 0; X < 130; X++) selMask.data[Y * 260 + X] = 255;
  app.sel = selMask; setSource(app, 1);
  const was7 = copyOf(bg), pts7 = [[20, 50], [240, 50]];
  await drag(app, pts7);
  const now7 = copyOf(bg);
  let inSel = 0, inBad = 0, outChanged = 0;
  for (let Y = 38; Y < 62; Y++) for (let X = 0; X < 260; X++) {
    if (segDist(X + 0.5, Y + 0.5, pts7) > 10) continue;
    const v = at(now7, X, Y);
    if (X < 130) { inSel++; if (!sameArr(v, at(layerIn(truth[1], bg), X, Y))) inBad++; } else if (!sameArr(v, at(was7, X, Y))) outChanged++;
  }
  check(inSel > 1500 && inBad === 0 && outChanged === 0, `the selection limits it: ${inSel} pixels inside painted back exactly, ${outChanged} outside changed`);
  const soft = featherMask(selMask, 6); app.sel = soft; setSource(app, 0);
  const was8 = copyOf(bg), Yc = 128;
  await drag(app, [[100, Yc], [160, Yc]]);
  const sv = soft.data[Yc * 260 + 130], got8 = at(copyOf(bg), 130, Yc), want8 = mixByCoverage(one(at(was8, 130, Yc)), one(at(layerIn(truth[0], bg), 130, Yc)), Uint8Array.of(sv)).data;
  check(sv > 60 && sv < 200 && got8.every((v, c) => Math.abs(v - want8[c]) <= 1), `soft selection edges: where the selection is ${sv}/255 the source is mixed in by that much: ${got8.join(',')} (expected ${Array.from(want8).join(',')})`);
  app.sel = null;

  // reading changes nothing
  const fp = fingerprint(app);
  for (let J = 0; J <= H.steps.length; J++) for (const l of [bg, small]) { const s = layerAtState(H, app.doc, l, J); if (s.ok) s.read({ x: -10, y: -10, w: 300, h: 160 }); }
  check(fingerprint(app) === fp, 'reading every layer at every state changes nothing (picture, history, saved tiles, selection, active layer)');

  // nothing to paint back: no undo step, and a note
  setSource(app, H.index);
  const n9 = H.index, was9 = copyOf(bg);
  await drag(app, [[60, 60], [120, 60]]);
  check(H.index === n9 && sameLayer(copyOf(bg), was9) && /Nothing changed/.test(lastNote(app)), 'from the state the picture is in now nothing changes: no undo step, and it says so: ' + lastNote(app));

  // refusals: a layer added later, quick mask, mask painting, locked, hidden
  setSource(app, 2); app.setActive(1);
  const n10 = H.index, fp10 = fingerprint(app);
  await drag(app, [[100, 50], [150, 60]]);
  check(H.index === n10 && fingerprint(app) === fp10 && /did not exist at the chosen history step/.test(lastNote(app)), 'a layer that did not exist at the chosen step is refused, nothing changes: ' + lastNote(app));
  app.setActive(0);
  const fp10b = fingerprint(app), untouched = () => fingerprint(app) === fp10b;
  app.quickMask = true; await drag(app, [[100, 50], [150, 60]]);
  check(untouched() && /picture layers/.test(lastNote(app)), 'in quick mask it says the tool works on picture layers: ' + lastNote(app));
  app.quickMask = false; app.pendingSelTarget = null;
  bg.mask = { x: 0, y: 0, width: 260, height: 140, data: new Uint8Array(260 * 140).fill(255), background: 255, enabled: true }; app.editMask = true;
  await drag(app, [[100, 50], [150, 60]]);
  check(untouched() && /picture layers/.test(lastNote(app)), '  and when painting on a layer mask');
  app.editMask = false; delete bg.mask;
  bg.locked = true; await drag(app, [[100, 50], [150, 60]]);
  check(untouched() && /locked/i.test(lastNote(app)), 'a locked layer is refused with a note: ' + lastNote(app));
  bg.locked = false; bg.visible = false; await drag(app, [[100, 50], [150, 60]]);
  check(untouched() && /hidden/i.test(lastNote(app)), 'a hidden layer is refused with a note: ' + lastNote(app));
  bg.visible = true;

  // another canvas size: refused; a state after the change works
  await app.canvasSize(280, 150, 'nw');
  const n11 = H.index; setSource(app, 3); app.setTool(TOOL);
  const fp11 = fingerprint(app);
  await drag(app, [[100, 50], [150, 60]]);
  check(H.index === n11 && fingerprint(app) === fp11 && /another size/.test(lastNote(app)), 'a state with another canvas size is refused (as Photoshop): ' + lastNote(app));
  await brushStroke(app, [[10, 140], [270, 140]], [250, 250, 0, 255], { li: 0, size: 14 });
  setSource(app, n11); app.setTool(TOOL);
  const was12 = copyOf(bg), sizeState = layerAtState(H, app.doc, bg, n11).image();
  await drag(app, [[20, 140], [260, 140]]);
  const c12 = strokeCheck(app, bg, [[20, 140], [260, 140]], 12, sizeState, was12);
  check(c12.badIn === 0 && c12.badOut === 0 && c12.inner > 2000, `a state after the size change works: the yellow line is painted away (${c12.inner} pixels exact)`);
}

/* ---------- an undone step as the source (paint a filter back in), and the step going away ---------- */
{
  const app = makeApp(), bg = app.layer;
  await brushStroke(app, [[20, 20], [200, 100]], [10, 10, 10, 255]);
  await applyEffect(app, fx(app, 'test.invert'), {});
  const inverted = copyOf(bg);
  await app.undo();
  app.setTool(TOOL);
  const sel = setSource(app, 2);
  check(sel.value === '2' && sel.children[2].textContent === '2. Invert (undone)' && sel.children[1].textContent === '1. Brush (now)', 'an undone step can be chosen; the list marks it: ' + sel.children.map(o => o.textContent).join(' | '));
  const was = copyOf(bg), pts = [[30, 60], [230, 60]], H = app.history;
  await drag(app, pts);
  const c = strokeCheck(app, bg, pts, 12, inverted, was);
  check(c.badIn === 0 && c.badOut === 0 && c.inner > 3000, `painting from the undone filter brings it back where the brush goes (${c.inner} pixels exact, ${c.badOut} changed outside)`);
  check(H.steps.length === 2 && H.names().join() === 'Brush,History brush' && /"Invert" is gone from the History \(painting after going back removes the later steps\), so the History brush now paints from "New picture"/.test(lastNote(app)) && sourceSelect(app).value === '0',
    'the stroke removed the undone step; it says so at once, and the source goes back to the opened picture: ' + lastNote(app));
  const k0 = notesWith(app, /is gone from the History/);
  app.setTool('brush'); app.setTool(TOOL); await drag(app, [[40, 120], [60, 120]]);
  check(notesWith(app, /is gone from the History/) === k0, '  said once');
  // removed by painting with another tool after going back: said the next time the History brush is used
  setSource(app, 2); await app.undo(); await app.undo();
  await brushStroke(app, [[100, 20], [120, 40]], [0, 0, 255, 255]);
  const k1 = notesWith(app, /is gone from the History/);
  app.setTool(TOOL);
  check(k1 === k0 && notesWith(app, /is gone from the History/) === k0 + 1 && /"History brush" is gone/.test(lastNote(app)), 'removed by painting with another tool after going back: said when the History brush is chosen next: ' + lastNote(app));
}

/* ---------- old steps dropped from the start of the history ---------- */
{
  const app = makeApp(160, 100), api = apiOf(app, ID), bg = app.layer, H = app.history, after = [docCopy(app)];
  H.maxSteps = 4;
  for (let k = 0; k < 3; k++) { await api.step('Fill ' + (k + 1), () => api.write(bg, image(30, 30, () => [40 * k, 200, 255 - 60 * k, 255]), 10 + 40 * k, 10)); after.push(docCopy(app)); }
  app.setTool(TOOL); setSource(app, 2); // "Fill 2"
  const fill2 = H.steps[1];
  for (let k = 3; k < 6; k++) { await api.step('Fill ' + (k + 1), () => api.write(bg, image(30, 30, () => [40 * k, 200, 255 - 60 * k, 255]), 10 + 22 * k, 50)); after.push(docCopy(app)); }
  check(H.steps.length === 4 && H.steps[0].name === 'Fill 3' && !H.steps.includes(fill2), 'with room for 4 steps, Fill 1 and Fill 2 are dropped: ' + H.names().join(', '));
  const sel = sourceSelect(app);
  check(sel.value === '0' && sel.children[0].textContent === 'Oldest state kept' && /"Fill 2" has dropped off the start of the History, so the History brush now paints from the oldest state kept/.test(lastNote(app)),
    'the chosen step was dropped: the source falls back to the oldest state kept, said at once (the tool is in use): ' + lastNote(app));
  const was = copyOf(bg), pts = [[5, 25], [155, 25], [155, 65], [5, 65]];
  await drag(app, pts);
  const c = strokeCheck(app, bg, pts, 12, layerIn(after[2], bg), was); // the oldest state kept: after Fill 2
  check(c.badIn === 0 && c.badOut === 0 && c.inner > 3000, `painting from the oldest state kept gives the picture after Fill 2 (${c.inner} pixels exact, ${c.badOut} changed outside)`);
  const app2 = makeApp(120, 80), api2 = apiOf(app2, ID); app2.history.maxSteps = 2;
  for (let k = 0; k < 4; k++) await api2.step('Fill', () => api2.write(app2.layer, image(20, 20, () => [255, 0, 0, 255]), 20 * k, 10));
  app2.setTool(TOOL);
  const n1 = notesWith(app2, /no longer reaches back/);
  await drag(app2, [[0, 20], [110, 20]]);
  check(n1 === 1 && notesWith(app2, /no longer reaches back/) === 1 && sourceSelect(app2).children[0].textContent === 'Oldest state kept', 'with the opened picture dropped, choosing the tool says once that it paints from the oldest state kept: ' + app2.notes.find(([t]) => /no longer/.test(t))?.[0]);
}

/* ---------- each picture keeps its own source ---------- */
{
  const app = makeApp(120, 80), api = apiOf(app, ID);
  await api.step('Fill', () => api.write(app.layer, image(20, 20, () => [255, 0, 0, 255]), 10, 10));
  await api.step('Fill', () => api.write(app.layer, image(20, 20, () => [0, 255, 0, 255]), 40, 10));
  app.setTool(TOOL); setSource(app, 1);
  const first = api.documentState();
  api.openDocument(createDoc(64, 48), 'second.png');
  const s2 = sourceSelect(app);
  check(s2.value === '0' && s2.children.length === 1 && s2.children[0].textContent === 'Open second.png (now)', 'another picture starts from its opened state: ' + s2.children[0].textContent);
  await api.switchDocument(first);
  check(sourceSelect(app).value === '1', 'and the first picture keeps its source (step 1)');
}

/* ---------- the options bar fits its row again when the Source list gets longer labels ---------- */
{
  const app = makeApp(120, 80), api = apiOf(app, ID), forced = [];
  app.shell.syncOptions = force => { if (force) forced.push(app.toolId); };
  const fill = name => api.step(name, () => api.write(app.layer, image(10, 10, () => [1, 2, 3, 255]), 0, 0));
  app.setTool(TOOL); sourceSelect(app); // (the bar is built for the tool)
  await fill('A step with a much longer name'); await tick(5);
  const a = forced.length;
  await fill('A step with a much longer name'); await tick(5); // "2. ... (now)" is as long as "1. ... (now)" was
  const b = forced.length;
  app.setTool('brush'); await fill('Another step with an even much longer name'); await tick(5);
  check(a === 1 && b === 1 && forced.length === 1 && forced[0] === TOOL, `the options bar is made again (to fit its row) when the longest Source label changes while the tool is in use, not for every step nor for other tools: ${forced.length} time(s)`);
}

/* ---------- locked transparency: the colours come back, the transparency does not (as Photoshop) ---------- */
{
  const app = makeApp(120, 80), api = apiOf(app, ID), bg = app.layer, open = copyOf(bg), H = app.history;
  await api.step('Clear', () => api.write(bg, image(40, 30, () => [0, 0, 0, 0]), 10, 10)); // a clear hole
  await api.step('Fill', () => api.write(bg, image(40, 30, () => [255, 0, 255, 255]), 60, 10)); // a magenta patch
  bg.lockAlpha = true; app.setTool(TOOL);
  const pts = [[5, 25], [115, 25]];
  await drag(app, pts);
  const now = copyOf(bg);
  let holeAll = 0, holeKept = 0, patchAll = 0, patchBack = 0;
  for (let Y = 10; Y < 40; Y++) for (let X = 0; X < 120; X++) {
    if (segDist(X + 0.5, Y + 0.5, pts) > 10) continue;
    if (X >= 10 && X < 50) { holeAll++; if (sameArr(at(now, X, Y), [0, 0, 0, 0])) holeKept++; }
    if (X >= 60 && X < 100) { patchAll++; if (sameArr(at(now, X, Y), at(open, X, Y))) patchBack++; }
  }
  check(holeAll > 500 && holeKept === holeAll && patchAll > 500 && patchBack === patchAll && H.names().at(-1) === 'History brush',
    `a layer with locked transparency: the colours under the magenta come back (${patchBack} / ${patchAll} pixels), the clear hole stays clear (${holeKept} / ${holeAll})`);
  const n0 = H.index;
  await drag(app, [[20, 25], [40, 25]]);
  check(H.index === n0 && /Nothing changed/.test(lastNote(app)), '  a stroke only over the clear hole changes nothing and leaves no undo step');
}

/* ---------- the History panel marks ---------- */
{
  const app = makeApp(120, 80), api = apiOf(app, ID);
  for (const c of [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]]) await api.step('Fill', () => api.write(app.layer, image(20, 20, () => c), 10, 10));
  const H = app.history;
  // the panel as paint-layers.mjs makes it: rows with a click that jumps there
  const jumps = [];
  const render = () => {
    const list = h('div', { class: 'pt-histlist' });
    for (let i = 0; i <= H.steps.length; i++) { const r = h('div', { class: 'pt-histrow' + (i === H.index ? ' on' : ''), textContent: i ? H.steps[i - 1].name : 'Open' }); r.addEventListener('click', () => jumps.push(i)); list.append(r); }
    return list;
  };
  let list = render();
  const picked = [];
  const marks = () => list.children.map(r => r.children.find(c => c.className === 'pt-histbrush')).filter(Boolean);
  const n = decorateHistoryRows(list, { states: [null, ...H.steps], chosen: 0, pick: s => picked.push(s), h });
  check(n === 4 && marks().length === 4 && marks()[0].getAttribute('aria-pressed') === 'true' && marks().slice(1).every(b => b.getAttribute('aria-pressed') === 'false') && marks()[0].textContent === ICON && list.children[0].children[0] === marks()[0],
    'a mark at the left of each row; the chosen one is pressed');
  check(!marks().some(b => /\bon\b/.test(b.className)), '  (pressed by aria-pressed, not the class "on" the panel scrolls to)');
  check(decorateHistoryRows(list, { states: [null, ...H.steps], chosen: 2, pick: s => picked.push(s), h }) === 0 && marks().length === 4 && marks()[2].getAttribute('aria-pressed') === 'true' && marks()[0].getAttribute('aria-pressed') === 'false', '  decorating again adds nothing and moves the pressed mark');
  check(decorateHistoryRows(list, { states: [null, ...H.steps, {}], chosen: 0, pick: () => {}, h }) === 0 && marks()[2].getAttribute('aria-pressed') === 'true', '  rows made for another history are left alone');
  let stopped = false;
  marks()[1].fire('click', { stopPropagation() { stopped = true; } });
  check(picked.length === 1 && picked[0] === H.steps[0] && stopped && !jumps.length, 'clicking a mark picks that row\'s step and does not go back to it (the click stops there)');
  // inside Paint: a stand-in panel, page and MutationObserver
  const observers = [];
  globalThis.MutationObserver = class { constructor(cb) { this.cb = cb; this.on = false; observers.push(this); } observe(el, o) { this.on = true; this.el = el; this.o = o; } disconnect() { this.on = false; } };
  list = render();
  const host = { isConnected: true, querySelector: s => s === '.pt-histlist' ? list : null };
  app.dialog.querySelector = s => s === '.pt-panels' ? host : null;
  app.ext.emit('view');
  check(observers.length === 1 && observers[0].on && observers[0].el === host && observers[0].o.subtree && marks().length === 4, 'when the window is there, the panels are watched and the rows get their marks');
  app.ext.emit('view'); app.ext.emit('tool', 'brush');
  check(observers.length === 1, '  watched once');
  const i0 = H.index;
  marks()[2].fire('click');
  check(sourceSelect(app).value === '2' && H.index === i0 && !jumps.length && /now paints from "Fill" \(step 2\)/.test(lastNote(app)), 'a mark sets the source without going back to it, and says so: ' + lastNote(app));
  await app.undo(); list = render(); observers[0].cb([]); // the panel is made again after a change
  check(marks().length === 4 && marks()[2].getAttribute('aria-pressed') === 'true' && list.children[3].className.includes('pt-histrow'), 'the panel made again after an undo gets its marks back, the source still pressed');
  setSource(app, 1);
  check(marks()[1].getAttribute('aria-pressed') === 'true' && marks()[2].getAttribute('aria-pressed') === 'false', 'choosing in Source moves the pressed mark at once');
  host.querySelector = () => { throw new Error('a broken page'); };
  const warn0 = console.warn; let warned = 0, threw = false;
  console.warn = () => { warned++; };
  try { observers[0].cb([]); app.ext.emit('history'); } catch { threw = true; } finally { console.warn = warn0; }
  check(!threw && warned >= 1, 'a failing page breaks nothing (a warning in the console)');
  app.ext.emit('close');
  check(!observers[0].on, 'closing Paint stops watching');
  delete globalThis.MutationObserver;
}

/* ---------- the brush outline ---------- */
{
  const app = makeApp(120, 80); app.setTool(TOOL); app.view.cursor = { x: 40, y: 30 };
  const calls = []; const ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (...a) => calls.push([k, ...a]), set: (t, k, v) => { t[k] = v; return true; } });
  app.tool.overlay(ctx, app.view);
  check(calls.some(c => c[0] === 'arc' && c[1] === 40 && c[2] === 30 && Math.abs(c[3] - 12) < 1e-9), 'the brush outline is drawn around the pointer (radius = half the size)');
}

/* ---------- a big picture: only the tiles under the brush are read ---------- */
{
  const W = 2400, Hh = 1600, app = makeApp(W, Hh, { size: 60 }, image(W, Hh, (x, y) => [x & 255, y & 255, (x ^ y) & 255, 255])), api = apiOf(app, ID), bg = app.layer;
  for (let k = 0; k < 12; k++) await api.step('Fill', () => api.write(bg, image(300, 200, () => [20 * k, 255 - 20 * k, 128, 255]), 150 * k, 100 * k));
  const H = app.history, t0 = performance.now(), s = layerAtState(H, app.doc, bg, 0), t1 = performance.now();
  const img = s.read({ x: 900, y: 500, w: 200, h: 200 }), t2 = performance.now();
  let right = 0; for (let j = 0; j < 200; j++) for (let i = 0; i < 200; i++) { const o = (j * 200 + i) * 4, X = 900 + i, Y = 500 + j; if (img.data[o] === (X & 255) && img.data[o + 1] === (Y & 255) && img.data[o + 2] === ((X ^ Y) & 255)) right++; }
  const tiles = s.tiles.size, saved = s.saved.size;
  app.setTool(TOOL);
  const t3 = performance.now(); await drag(app, [[300, 300], [1500, 900]]); const t4 = performance.now();
  measured.push(`${W} x ${Hh}, 12 steps: looking through the history ${(t1 - t0).toFixed(1)} ms, a 200 x 200 part of the opened state ${(t2 - t1).toFixed(1)} ms (${tiles} tiles read), a 60 px stroke across it ${(t4 - t3).toFixed(0)} ms`);
  check(right === 40000 && tiles <= 9 && saved > 0, `a ${W} x ${Hh} picture with 12 steps: a 200 x 200 part of the opened state (${right} pixels right) is read in ${(t2 - t1).toFixed(1)} ms after ${(t1 - t0).toFixed(1)} ms of looking through the history (${saved} saved tiles found, ${tiles} tiles read)`);
  check(H.names().at(-1) === 'History brush' && t4 - t3 < 4000, `a 60 px History brush stroke across it takes ${(t4 - t3).toFixed(0)} ms`);
}

const secs = (Date.now() - started) / 1000;
check(secs < 20, 'the test takes under 20 s: ' + secs.toFixed(1) + ' s');
for (const m of measured) console.log('  ' + m);
console.log(`  (${secs.toFixed(1)} s)`);
process.exit(check.done() ? 1 : 0);
