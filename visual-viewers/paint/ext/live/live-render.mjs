// Group C, checklist 22: live (non-destructive) filters. The layer keeps its own pixels; its filters run on them, one after
// another, and the result is what is shown and saved. The result is kept: painting on other layers never runs the
// filters again, and painting on this layer runs them again only for the changed part (colour filters) or once in the
// background (filters that look at neighbouring pixels: the last result stays on screen until the new one is ready).
import { drawLayer } from '../../paint-view.mjs?v=559e5be6';
import { runEffect, placeOf } from '../../paint-effects.mjs?v=c1786244';
import { readRegion } from '../../paint-doc.mjs?v=87b894ff';
import { liveFilters, effectsNow, effectById, marginOf, syncRunner, mixResult, maskCut, padImage, pasteImage, cutImage, isScreen, historyKey, openTiles, diffBox, unite } from './common.mjs?v=983fb691';

/* ---------- the filter list of a layer ---------- */
export const activeFilters = l => liveFilters(l).filter(f => f && f.on !== false);
const cfgKey = l => l.ext?.live;

// A filter's selection limit is kept in document pixels with the layer's box at that time (anchor). When the layer keeps
// its size and moves, the limit moves with it; when the layer grows (painting outside it), the limit stays where it was.
export function maskAt(f, l, anchor) {
  if (!f?.mask) return null;
  const a = anchor || { x: l.x, y: l.y, w: l.width, h: l.height }, follow = a.w === l.width && a.h === l.height;
  return { ...f.mask, x: f.mask.x + (follow ? l.x - a.x : 0), y: f.mask.y + (follow ? l.y - a.y : 0) };
}
// Colour-only filters give the same pixels for a part of the picture as for the whole: they can be redone for a part.
export const pointFilter = e => !!e && !e.sizeChange && (e.group === 'Adjust' || e.menu === 'adjust') && !/^(auto-|equalize|dehaze|hmp:(look|chroma-key))/.test(e.id); // (dehaze looks at patches round each pixel)

/* ---------- running the filters ---------- */
// layer: { x, y, width, height, data } (pixels in document position), anchor: the layer box the masks belong to.
// sync: run here and now (null when a filter's code is not loaded yet); region: only this rectangle (colour filters only).
// Returns { x, y, width, height, data }.
export async function runChain(app, layer, filters, list, { sync = false, signal = null, region = null, anchor = null, owner = layer } = {}) {
  return runChainNow(app, layer, filters, list, { sync, signal, region, anchor, owner, wait: async (e, img, p) => runEffect(app, e, img, p, { signal }) });
}
export function runChainSync(app, layer, filters, list, opts = {}) {
  let failed = false;
  const res = runChainNow(app, layer, filters, list, { owner: layer, ...opts, wait: (e, img, p) => { const run = syncRunner(app, e); const out = run && run(img, p); if (!out) failed = true; return out || img; } });
  return failed ? null : res;
}
function runChainNow(app, layer, filters, list, { region, anchor, owner, wait }) {
  let img, x, y;
  if (region) { img = readRegion(layer, region); x = region.x; y = region.y; } else { img = { width: layer.width, height: layer.height, data: layer.data }; x = layer.x; y = layer.y; }
  const step = (f, e, out) => {
    if (out.width !== img.width || out.height !== img.height) { const [ox, oy] = placeOf(img, out); x -= ox; y -= oy; img = out; return; } // the filter made the picture bigger
    img = mixResult(img, out, { blend: f.blend, opacity: f.opacity ?? 1, mask: maskCut(maskAt(f, owner, anchor), { x, y, w: img.width, h: img.height }) });
  };
  const todo = filters.filter(f => f && f.on !== false).map(f => [f, effectById(list, f.id)]).filter(([, e]) => e); // unknown filters are kept in the file but skipped
  const pad = (f, e) => { if (region) return; const p = marginOf(app, e, f.params); if (p.left || p.right || p.top || p.bottom) { img = padImage(img, p); x -= p.left; y -= p.top; } };
  const done = () => ({ x, y, width: img.width, height: img.height, data: img.data });
  // all synchronous (sync runners) or chained promises (runEffect)
  let k = 0;
  const loop = () => {
    while (k < todo.length) {
      const [f, e] = todo[k++]; pad(f, e);
      const out = wait(e, img, f.params);
      if (out && typeof out.then === 'function') return out.then(o => { step(f, e, o); return loop(); });
      step(f, e, out);
    }
    return done();
  };
  return loop();
}

/* ---------- the kept result per layer ---------- */
const states = new WeakMap();
const sameInput = (st, l, cfg) => st.cfg === cfg && st.data === l.data && st.x === l.x && st.y === l.y && st.w === l.width && st.h === l.height;
export const liveState = l => states.get(l) || null;
export function forget(l) { const st = states.get(l); st?.ac?.abort(); states.delete(l); }

function setOut(st, out, input, cfg, hk, snap, own) {
  Object.assign(st, { out, cfg, data: input.data, x: input.x, y: input.y, w: input.width, h: input.height, hk, snap, error: null, ownOut: own && out.data !== input.data });
  st.proxy = null; // a new picture: the canvas cache is made again
}
function startJob(app, view, l, st, list) {
  const cfg = cfgKey(l);
  if (st.job) { if (st.jobCfg !== cfg) st.ac?.abort(); else { st.again = true; return; } }
  const copy = l.data.slice(), input = { x: l.x, y: l.y, width: l.width, height: l.height, data: l.data }, hk = historyKey(app.history), anchor = l.ext?.live?.anchor;
  const filters = activeFilters(l), ac = new AbortController();
  st.ac = ac; st.jobCfg = cfg; st.again = false;
  const job = runChain(app, { ...input, data: copy }, filters, list, { signal: ac.signal, anchor, owner: l })
    .then(out => {
      if (ac.signal.aborted) return;
      const snap = new Uint32Array(copy.buffer);
      if (!view || !patchOut(view, st, out)) { setOut(st, out, input, cfg, hk, snap, out.data !== copy); view?.invalidate(); }
      else Object.assign(st, { cfg, data: input.data, x: input.x, y: input.y, w: input.width, h: input.height, hk, snap, error: null });
      st.jobs = (st.jobs || 0) + 1;
    })
    .catch(e => { if (e?.name === 'AbortError' || ac.signal.aborted) return; st.error = e; st.cfg = cfg; st.data = input.data; st.x = input.x; st.y = input.y; st.w = input.width; st.h = input.height; st.hk = hk; st.snap = new Uint32Array(copy.buffer); console.warn('[paint] live filter', e); app.status?.('A live filter could not run on this layer, so the layer is shown without its filters.'); view?.invalidate(); })
    .finally(() => { if (st.job === job) { st.job = null; if (st.again) { st.again = false; view?.invalidate(); } } });
  st.job = job;
}
// A new result of the same size as the one on screen: only the part that differs is copied into the shown picture, so the
// screen uploads that part again, not the whole layer (painting on a big layer with a blur stays smooth). false = not possible.
function patchOut(view, st, out) {
  const old = st.out;
  if (!st.proxy || !old || !st.ownOut || out.x !== old.x || out.y !== old.y || out.width !== old.width || out.height !== old.height) return false;
  if ((out.data.byteOffset & 3) || (old.data.byteOffset & 3) || out.data.length !== old.data.length) return false;
  const n = out.width * out.height, box = diffBox(new Uint32Array(out.data.buffer, out.data.byteOffset, n), new Uint32Array(old.data.buffer, old.data.byteOffset, n), out.width, out.height);
  if (box) { pasteImage(old, cutImage(out, box.x, box.y, box.w, box.h), box.x, box.y); view.invalidate(st.proxy, { x: old.x + box.x, y: old.y + box.y, w: box.w, h: box.h }); }
  st.patches = (st.patches || 0) + 1;
  return true;
}
// Waits until every live layer's result belongs to its pixels (before saving a file)
export async function settle(app, layers) {
  const list = effectsNow(app); if (!list) return;
  for (const l of layers) {
    if (!activeFilters(l).length) continue;
    let st = states.get(l); if (!st) states.set(l, st = {});
    if (!st.out || !sameInput(st, l, cfgKey(l)) || dirtyBox(app, l, st)) { st.cfg = null; startJob(app, null, l, st, list); }
    while (st.job) await st.job.catch(() => {});
  }
}
function dirtyBox(app, l, st) {
  if (!st.snap || st.snap.length !== l.width * l.height) return { x: 0, y: 0, w: l.width, h: l.height };
  const h = app.history, hk = historyKey(h), cur = new Uint32Array(l.data.buffer, l.data.byteOffset, l.width * l.height);
  let box = null;
  for (const t of openTiles(h, l.data)) box = unite(box, diffBox(cur, st.snap, l.width, l.height, { x: t.x, y: t.y, w: t.w, h: t.h }));
  if (hk !== st.hk) { box = unite(box, diffBox(cur, st.snap, l.width, l.height)); st.hk = hk; }
  return box;
}
// The filtered picture of layer l for drawing now, or null (draw the layer's own pixels).
// screen: never waits (the last result stays until the new one is ready); full: a saved file or a merge (made here if needed).
export function resultFor(app, view, l, { screen = true, full = false } = {}) {
  const filters = activeFilters(l); if (!filters.length) return null;
  const list = effectsNow(app, () => view?.invalidate()); if (!list) return null;
  let st = states.get(l); if (!st) states.set(l, st = {});
  const cfg = cfgKey(l);
  if (st.error) { if (sameInput(st, l, cfg) && !dirtyBox(app, l, st)) return null; st.error = null; } // a filter that failed is not run again for the same pixels
  const same = st.out && sameInput(st, l, cfg);
  if (same) {
    const box = dirtyBox(app, l, st);
    if (box && !partUpdate(app, view, l, st, list, filters, box)) startJob(app, view, l, st, list);
  } else if (st.out && st.cfg === cfg && st.data === l.data && st.w === l.width && st.h === l.height && (st.x !== l.x || st.y !== l.y)) {
    const dx = l.x - st.x, dy = l.y - st.y; // the layer was moved: the result moves with it, then is made again (masks may differ)
    st.out = { ...st.out, x: st.out.x + dx, y: st.out.y + dy }; st.x = l.x; st.y = l.y; st.proxy = null;
    if (l.ext?.live?.filters?.some(f => f.mask)) startJob(app, view, l, st, list);
  } else if (!full || screen) startJob(app, view, l, st, list);
  if (full && !screen && (!st.out || !sameInput(st, l, cfg) || st.job)) { // a file or a merge: the exact result, made now
    const input = { x: l.x, y: l.y, width: l.width, height: l.height, data: l.data };
    const out = runChainSync(app, input, filters, list, { anchor: l.ext?.live?.anchor, owner: l });
    if (out) { st.ac?.abort(); st.job = null; setOut(st, out, input, cfg, historyKey(app.history), new Uint32Array(l.data.slice().buffer), true); }
  }
  if (st.error && sameInput(st, l, cfg)) return null;
  return st.out || null;
}
// Colour filters: the changed rectangle only, here and now. false = not possible (the whole result is made again).
function partUpdate(app, view, l, st, list, filters, box) {
  if (st.out.width !== l.width || st.out.height !== l.height || st.out.x !== l.x || st.out.y !== l.y) return false;
  if (box.w * box.h > 1.2e6 || !filters.every(f => pointFilter(effectById(list, f.id)))) return false;
  const r = { x: l.x + box.x, y: l.y + box.y, w: box.w, h: box.h };
  const part = runChainSync(app, l, filters, list, { region: r, anchor: l.ext?.live?.anchor, owner: l });
  if (!part) return false;
  if (!st.ownOut) { st.out = { ...st.out, data: new Uint8ClampedArray(st.out.data) }; st.ownOut = true; st.proxy = null; } // never write into a picture someone else keeps
  pasteImage({ width: st.out.width, height: st.out.height, data: st.out.data }, part, box.x, box.y);
  const cur = new Uint32Array(l.data.buffer, l.data.byteOffset, l.width * l.height);
  for (let j = 0; j < box.h; j++) st.snap.set(cur.subarray((box.y + j) * l.width + box.x, (box.y + j) * l.width + box.x + box.w), (box.y + j) * l.width + box.x);
  if (st.proxy) view?.invalidate(st.proxy, r);
  st.parts = (st.parts || 0) + 1;
  return true;
}

/* ---------- drawing ---------- */
function proxyOf(st, l) {
  const out = st.out;
  if (!st.proxy) st.proxy = { name: l.name, x: out.x, y: out.y, width: out.width, height: out.height, data: out.data, opacity: 1, visible: true, blend: 'normal' };
  const p = st.proxy;
  p.opacity = l.opacity; p.visible = l.visible; p.blend = l.blend; p.mask = l.mask; p.styles = l.styles; p.fill = l.fill; p.name = l.name;
  return p;
}
// Draws layer l with its live filters (or its own pixels while there is no result yet), with its mask, styles and opacity.
export function drawLive(c, l, m, o, view, force = {}) {
  const app = view.app, screen = isScreen(view, c), scale = Math.hypot(m[0], m[1]);
  const out = resultFor(app, view, l, { screen, full: !screen && scale > 0.999 });
  if (!out) return drawLayer(view, c, l, m, o, force);
  const st = states.get(l), p = proxyOf(st, l);
  const oo = { get tmp() { return o.tmp; }, get matte() { return o.matte; }, get grp() { return o.grp; }, w: o.w, h: o.h, hide: o.hide === l ? p : o.hide, extras: o.extras ? { get: k => o.extras.get(k === p ? l : k) } : null };
  drawLayer(view, c, p, m, oo, force);
}
