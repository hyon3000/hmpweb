// Group C, checklist 24: smart objects (Photoshop). A smart object layer keeps the original pixels (of one layer or of
// several layers) and shows them through a transform. Every transform starts again from the original, so making it
// small and big again loses nothing. Layer > Smart object: Convert, Transform (Ctrl+T), Edit contents (the original
// opens as its own picture; "Save to smart object" puts it back), Rasterize. Effects applied to a smart object become
// live filters.
//
// The layer's own pixels are always the transformed original, so saving, merging, the colour picker and every other
// part of Paint see the right picture. The original and the transform are kept in layer.ext.smart:
//   { content: { width, height, resolution, layers }, m: [a b c d e f] (original pixels -> picture pixels),
//     quad: null | 4 corners (perspective), at: { x, y } (where the layer was when m was made) }
// Moving the layer (Move tool, Canvas size) changes only layer.x/y; the transform follows (see effective()).
// Whole-picture changes (flip, rotate, resize, crop) are turned into a new transform of the original; a change made to
// the pixels themselves (painting, Delete, a paste into it) is not allowed, as in Photoshop: it is undone at once.
import { createLayer, copyLayer, contentBounds, readRegion, flattenRegion, layerRect, intersect } from '../../paint-doc.mjs?v=0';
import { affine, perspective, chain, translate, scaling, rotation, apply, bounds, pixelBox, decompose } from '../../paint-geom.mjs?v=0';
import { SMART, ADJUST, typeOf, liveFilters, tellOnce, effects } from './common.mjs?v=0';
import { drawLive, runChain, forget, settle } from './live-render.mjs?v=0';
import { filterRows, addFilterEntry } from './filters.mjs?v=0';

const link = new WeakMap(); // layer pixels -> { smart } (the smart state these pixels show), { ext } (made a plain layer), full?: pixels to show instead
const mine = new WeakSet(); // history steps made here
const images = new WeakMap(); // content -> its picture
const per = new WeakMap(); // Paint -> { session, editing, seen, lastTop, lastIndex, docW, docH, cropSel }
const stateOf = paint => { let s = per.get(paint.app); if (!s) per.set(paint.app, s = { session: null, editing: null, seen: new WeakMap(), seenSteps: new WeakSet(), lastTop: null, lastIndex: 0, docW: 0, docH: 0, cropSel: null }); return s; };

/* ---------- the transform ---------- */
// The transform for the layer where it is now (it was moved by layer.x - at.x)
export function effective(l, S = l.ext?.smart) {
  if (!S?.m) return { m: translate(l.x, l.y), quad: null };
  const dx = l.x - (S.at?.x ?? l.x), dy = l.y - (S.at?.y ?? l.y);
  return { m: dx || dy ? chain(S.m, translate(dx, dy)) : S.m, quad: S.quad ? S.quad.map(([x, y]) => [x + dx, y + dy]) : null };
}
const plain = (l, paint) => l.visible !== false && (l.opacity ?? 1) === 1 && (!l.blend || l.blend === 'normal') && !l.mask && !l.clip && (l.fill ?? 1) === 1 &&
  !l.ext?.type && !liveFilters(l).length && !(l.styles && (paint?.app?.hasStyles ? paint.app.hasStyles(l) : true));
// The original picture of a smart object (one plain layer: its pixels; more: drawn together as the picture would be)
export function contentImage(paint, content) {
  let img = images.get(content); if (img) return img;
  const L = content.layers || [], W = content.width, H = content.height, one = L[0];
  if (L.length === 1 && plain(one, paint) && one.x === 0 && one.y === 0 && one.width === W && one.height === H) img = { width: W, height: H, data: one.data };
  else if (paint?.renderImage && typeof document !== 'undefined') img = paint.renderImage({ x: 0, y: 0, w: W, h: H }, { layers: L });
  else { const f = flattenRegion({ width: W, height: H, layers: L }, { x: 0, y: 0, w: W, h: H }); img = { width: W, height: H, data: f.data }; }
  images.set(content, img);
  return img;
}
// The transformed original: { img, x, y } (picture pixels)
export function renderSmart(paint, l, S = l.ext.smart, filter = paint?.app?.opts?.filter || 'bicubic') {
  const img = contentImage(paint, S.content), { m, quad } = effective(l, S);
  if (quad) return perspective(img, quad, { filter });
  if (m[0] === 1 && !m[1] && !m[2] && m[3] === 1 && Number.isInteger(m[4]) && Number.isInteger(m[5])) return { img: { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, x: m[4], y: m[5] };
  return affine(img, m, { filter });
}
const renderBox = (l, S) => { const { m, quad } = effective(l, S), c = S.content; if (quad) { const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]); return pixelBox({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }); } return pixelBox(bounds(c.width, c.height, m)); };
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
// Float settings (scale, skew, turn, centre) that make matrix m for a w x h picture (paint-tools Float.matrix())
export function floatParams(m, w, h) {
  const d = decompose(m), c = apply(m, w / 2, h / 2);
  return { cx: c[0], cy: c[1], sx: d.scaleX, sy: d.scaleY, angle: d.angle, skx: d.skewX, sky: 0 };
}

/* ---------- keeping pixels and transform together ---------- */
function linkPixels(l, smart, full = null) { const k = { smart, ...(full ? { full } : {}) }; link.set(l.data, k); if (full) link.set(full.data, { smart }); return k; }
// After any change: pixels that belong to another smart state bring it back (redo), pixels made by a whole-picture change
// get their new transform (made once, kept for redo), changes to the pixels themselves are undone.
function sync(paint, isDoc = false) {
  const app = paint.app, h = app.history, st = stateOf(paint);
  checkSession(paint);
  const top = h.steps[h.index - 1] || null;
  if (isDoc) { st.lastTop = top; st.lastIndex = h.index; st.seenSteps = new WeakSet(); }
  const forward = !isDoc && top && top !== st.lastTop && h.index >= st.lastIndex; // a new step or a redo
  const fresh = forward && !st.seenSteps.has(top);
  let refused = false;
  for (const l of paint.layers) {
    if (typeOf(l) !== SMART || !l.ext.smart) continue;
    if (forward && !mine.has(top) && top.tiles?.some(t => t.buf === l.data)) { refused = true; break; }
    fixLayer(paint, l, fresh ? top : null, st);
  }
  if (top) st.seenSteps.add(top);
  st.lastTop = top; st.lastIndex = h.index; st.docW = app.doc.width; st.docH = app.doc.height;
  if (refused) queueMicrotask(() => {
    if (app.history.steps[app.history.index - 1] !== top) return;
    paint.undo();
    paint.toast('A smart object keeps its picture as it is. To paint in it, use Layer > Smart object > Edit contents, or Rasterize it first.');
  });
}
function fixLayer(paint, l, step, st) {
  let k = link.get(l.data);
  if (!k) {
    const prev = st.seen.get(l);
    if (step && prev && prev.data !== l.data && !mine.has(step)) k = foreign(paint, l, step, prev, st);
    if (!k) k = { smart: l.ext.smart };
    link.set(l.data, k);
  }
  if (k.ext) { if (l.ext !== k.ext) l.ext = k.ext; }
  else if (k.smart && l.ext.smart !== k.smart) l.ext = { ...l.ext, smart: k.smart };
  if (k.full && l.data !== k.full.data) { Object.assign(l, { x: k.full.x, y: k.full.y, width: k.full.width, height: k.full.height, data: k.full.data }); paint.view.invalidate(); }
  st.seen.set(l, { data: l.data, x: l.x, y: l.y, smart: l.ext.smart });
}
// A whole-picture change made new pixels for the layer: the same change as a transform of the original
function foreign(paint, l, step, prev, st) {
  const name = step.name || '', W = st.docW || paint.doc.width, H = st.docH || paint.doc.height, W2 = paint.doc.width, H2 = paint.doc.height;
  if (name === 'Merge down') { const ext = { ...l.ext }; delete ext.type; delete ext.smart; delete ext.live; return { ext }; } // merged into: now plain pixels
  let G = null, again = true;
  if (name === 'Flip horizontal') { G = [-1, 0, 0, 1, W, 0]; again = false; }
  else if (name === 'Flip vertical') { G = [1, 0, 0, -1, 0, H]; again = false; }
  else if (name === 'Rotate right') { G = [0, 1, -1, 0, H, 0]; again = false; }
  else if (name === 'Rotate left') { G = [0, -1, 1, 0, 0, W]; again = false; }
  else if (name === 'Rotate 180°') { G = [-1, 0, 0, -1, W, H]; again = false; }
  else if (/^Rotate (-?[\d.]+)°$/.test(name)) G = chain(translate(-W / 2, -H / 2), rotation(+name.match(/^Rotate (-?[\d.]+)°$/)[1]), translate(W2 / 2, H2 / 2));
  else if (name === 'Resize') G = scaling(W2 / W, H2 / H);
  else if (name === 'Crop') G = cropMatrix(paint, st, W2, H2);
  if (!G) { // something else made new pixels: they become the original
    tellOnce(paint, 'smart-adopt', 'The smart object now keeps its picture as it looks after "' + name + '".');
    return { smart: { content: { width: l.width, height: l.height, resolution: paint.doc.resolution, layers: [createLayer(l.width, l.height, { name: l.name, data: new Uint8ClampedArray(l.data) })] }, m: translate(l.x, l.y), quad: null, at: { x: l.x, y: l.y } } };
  }
  const E = effective({ x: prev.x, y: prev.y }, prev.smart);
  const S2 = { content: prev.smart.content, m: chain(E.m, G), quad: E.quad ? E.quad.map(([x, y]) => apply(G, x, y)) : null, at: { x: l.x, y: l.y } };
  if (!again) return { smart: S2 }; // flips and quarter turns move pixels exactly
  const r = renderSmart(paint, { x: l.x, y: l.y }, S2); // resampled from the original, not from the resampled pixels
  S2.at = { x: r.x, y: r.y };
  const full = { x: r.x, y: r.y, width: r.img.width, height: r.img.height, data: r.img.data };
  link.set(full.data, { smart: S2 });
  return { smart: S2, full };
}
function cropMatrix(paint, st, w, h) {
  let c = null;
  const t = paint.activeTool;
  if (t?.c && paint.app.toolId === 'crop') c = t.c;
  else if (st.cropSel) c = st.cropSel;
  st.cropSel = null;
  if (!c || Math.round(c.w) !== w || Math.round(c.h) !== h) return null;
  return c.angle ? chain(translate(-(c.x + c.w / 2), -(c.y + c.h / 2)), rotation(-c.angle), translate(w / 2, h / 2)) : translate(-Math.round(c.x), -Math.round(c.y));
}

/* ---------- transform (Ctrl+T, Free transform) ---------- */
function startTransform(paint, l) {
  const st = stateOf(paint), app = paint.app;
  if (st.session) return st.session.f;
  if (l.locked || l.lockPosition || l.lockPixels) { app.lockedNote?.(); return null; }
  const S = l.ext.smart, img = contentImage(paint, S.content), { m, quad } = effective(l, S);
  const f = app.floatImage(img, 0, 0, 'Transform smart object', l); // opens the step; the float shows the original while it is changed
  const step = app.history.cur; mine.add(step);
  Object.assign(f, floatParams(m, img.width, img.height), { quad: quad ? quad.map(p => [p[0], p[1]]) : null });
  const S2 = { content: S.content, m: null, quad: null, at: null }; // filled in when the float is put down (the step keeps this object)
  paint.setPixels(l, { width: 1, height: 1, data: new Uint8ClampedArray(4) }, l.x, l.y);
  paint.setLayer(l, { ext: { ...l.ext, smart: S2 } });
  st.session = { l, f, S: S2, step };
  app.view.invalidate(); app.onFloatChange?.();
  app.status?.('Transforming the smart object from its original pixels. Enter puts it down, Esc cancels.');
  return f;
}
// The float was put down (its step is the newest) or cancelled
function checkSession(paint) {
  const st = stateOf(paint), s = st.session; if (!s || paint.app.float === s.f) return;
  st.session = null;
  const h = paint.app.history;
  if (h.steps[h.index - 1] !== s.step || s.S.m) return; // cancelled: the step put everything back
  const f = s.f, l = s.l, S = s.S;
  S.m = f.matrix(); S.quad = f.quad ? f.quad.map(p => [p[0], p[1]]) : null; S.at = { x: l.x, y: l.y };
  if (!paint.layers.includes(l)) return;
  if (inside(renderBox(l, S), layerRect(l))) { linkPixels(l, S); return; }
  // parts outside the canvas were cut off when it was put down: the layer gets the whole picture (they show when it is moved)
  const r = renderSmart(paint, l, S), full = { x: r.x, y: r.y, width: r.img.width, height: r.img.height, data: r.img.data };
  const cut = l.data; S.at = { x: r.x, y: r.y };
  link.set(cut, { smart: S, full }); link.set(full.data, { smart: S });
  Object.assign(l, full); paint.view.invalidate();
}

/* ---------- convert, edit contents, rasterize ---------- */
export async function convert(paint) {
  const app = paint.app, picked = (app.selectedLayers?.() || []).filter(x => paint.layers.includes(x));
  const list = picked.length > 1 ? picked : paint.layer ? [paint.layer] : [];
  if (!list.length) return;
  if (list.length === 1 && typeOf(list[0]) === SMART) { paint.toast('This layer is already a smart object.'); return; }
  if (list.length === 1 && typeOf(list[0]) === ADJUST) { paint.toast('An adjustment layer has no picture of its own to keep. Pick a picture layer, or pick several layers together.'); return; }
  if (list.some(x => x.locked)) { app.lockedNote?.(); return; }
  if (list.length === 1) {
    const l = list[0], b = contentBounds(l) || { x: l.x, y: l.y, w: 1, h: 1 };
    const img = readRegion(l, b), inner = createLayer(b.w, b.h, { name: l.name, data: img.data });
    if (l.text) inner.text = JSON.parse(JSON.stringify(l.text)); if (l.shape) inner.shape = JSON.parse(JSON.stringify(l.shape));
    if (l.hi16?.length === l.width * l.height) { // the exact grey values of a channel layer, cut to the same box
      const ox = b.x - l.x, oy = b.y - l.y, hi = new Uint16Array(b.w * b.h);
      for (let y = 0; y < b.h; y++) hi.set(l.hi16.subarray((oy + y) * l.width + ox, (oy + y) * l.width + ox + b.w), y * b.w);
      inner.hi16 = hi;
    }
    const S = { content: { width: b.w, height: b.h, resolution: paint.doc.resolution, layers: [inner] }, m: translate(b.x, b.y), quad: null, at: { x: l.x, y: l.y } };
    await paint.step('Convert to smart object', () => {
      mine.add(app.history.cur);
      const ext = { ...(l.ext || {}), type: SMART, smart: S };
      paint.setLayer(l, { ext, text: undefined, shape: undefined, hi16: undefined });
      linkPixels(l, S);
    });
    return l;
  }
  // several layers: one smart object made of them, where the top one was
  let b = null; for (const x of list) { const c = contentBounds(x); if (c) b = b ? unite(b, c) : c; }
  if (!b) { paint.toast('These layers are empty.'); return; }
  const img = paint.renderImage(b, { layers: list });
  const inner = list.map(x => { const c = copyLayer(x, x.name); c.x -= b.x; c.y -= b.y; if (c.mask) c.mask = { ...c.mask, x: c.mask.x - b.x, y: c.mask.y - b.y }; return c; });
  const S = { content: { width: b.w, height: b.h, resolution: paint.doc.resolution, layers: inner }, m: translate(b.x, b.y), quad: null, at: { x: b.x, y: b.y } };
  const top = list[list.length - 1], name = 'Smart object';
  const l = createLayer(b.w, b.h, { name, x: b.x, y: b.y, data: img.data });
  l.ext = { type: SMART, smart: S };
  if (top.group) l.group = top.group.slice?.() ?? top.group;
  await paint.step('Convert to smart object', () => {
    mine.add(app.history.cur);
    const at = paint.layers.indexOf(top);
    paint.setActive(at);
    paint.addLayer(l, { name });
    for (const x of list) paint.removeLayer(x);
    paint.setActive(paint.layers.indexOf(l));
    linkPixels(l, S);
  });
  return l;
}
const unite = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(a.x + a.w, b.x + b.w) - Math.min(a.x, b.x), h: Math.max(a.y + a.h, b.y + b.h) - Math.min(a.y, b.y) });

// Pictures in tabs (group F, ext/app/docs.mjs, made for other features to use), when that feature is there and switched on
async function tabsOf(paint) {
  if (!paint.app.ext?.features?.some(f => f.feature?.id === 'app.tabs')) return null;
  try { const d = (await import('../app/docs.mjs?v=0')).docsFor(paint); return d.tabsOn() ? d : null; } catch { return null; }
}
// Edit contents: the original opens as its own picture (in a tab of its own when Paint has tabs, else in place of the
// picture, which comes back afterwards). "Save to smart object" puts it back, and so does Save in any form while the contents
// are open (File > Save, Ctrl+S, Save in a close question: paint.setSaveHandler); Cancel leaves it.
export async function editContents(paint, l = paint.layer) {
  if (typeOf(l) !== SMART) return;
  const st = stateOf(paint), e0 = st.editing;
  if (e0?.tab && !e0.docs.tab(e0.tab)) endEditing(paint); // its tab was closed
  else if (e0) {
    if (e0.tab) { await e0.docs.switchTo(e0.tab); return; }
    paint.toast('The contents of a smart object are open already: save them or cancel first.'); return;
  }
  await paint.app.commitPending?.();
  const c = l.ext.smart.content, back = paint.documentState(), docs = await tabsOf(paint), from = docs?.active ?? null;
  const doc = { width: c.width, height: c.height, resolution: c.resolution || paint.doc.resolution, layers: c.layers.map(x => { const y = copyLayer(x, x.name); y.data = new Uint8ClampedArray(x.data); return y; }) };
  const e = st.editing = { back, l, doc, name: l.name, opening: true, docs, from, tab: null, off: null };
  paint.openDocument(doc, l.name + ' (smart object contents)');
  e.opening = false;
  e.doc = paint.doc;
  paint.setSaveHandler(e.doc, () => saveContents(paint));
  if (docs && docs.active !== from) { // a tab of its own: the picture with the smart object stays in its tab
    e.tab = docs.active;
    e.off = docs.onChange(() => { if (st.editing === e && !docs.tab(e.tab)) endEditing(paint); });
  }
  showBar(paint);
}
function endEditing(paint) { const st = stateOf(paint), e = st.editing; if (!e) return; e.bar?.remove(); e.off?.(); if (e.doc) paint.setSaveHandler(e.doc, null); st.editing = null; }
// Back to the picture with the smart object; false when it is not open any more
async function goBack(paint, e) {
  if (!e.tab) { await paint.switchDocument(e.back); return true; }
  const docs = e.docs; if (!docs.tab(e.from)) return false;
  await docs.switchTo(e.from);
  if (docs.tab(e.tab)) await docs.drop(e.tab); // (its changes went into the smart object, or were given up with Cancel)
  return true;
}
function showBar(paint) {
  const st = stateOf(paint), e = st.editing, slot = paint.slot('top'); if (!e || !slot) return;
  e.bar?.remove();
  const h = paint.ui.h, here = paint.doc === e.doc;
  const btn = (label, run, primary) => { const b = h('button', { type: 'button', class: 'pt-obtn' + (primary ? ' pt-primary' : ''), textContent: label }); b.addEventListener('click', () => run().catch(err => paint.fail(err))); return b; };
  e.bar = here
    ? h('div', { class: 'pt-smartbar', role: 'status' }, h('span', { textContent: 'Editing the contents of the smart object "' + e.name + '".' }), btn('Save to smart object', () => saveContents(paint), true), btn('Cancel', () => leaveContents(paint)))
    : h('div', { class: 'pt-smartbar', role: 'status' }, h('span', { textContent: 'The picture with the smart object "' + e.name + '" is still open.' }), btn('Go back to it', () => leaveContents(paint, true), true));
  slot.append(e.bar);
}
function closeBar(paint) { const st = stateOf(paint); st.editing?.bar?.remove(); }
// -> true when the contents went back into the smart object
export async function saveContents(paint) {
  const st = stateOf(paint), e = st.editing; if (!e || paint.doc !== e.doc) return false;
  if (e.tab && !e.docs.tab(e.from)) { paint.toast('The picture with the smart object was closed, so these contents cannot be put back. Save them as a file if you want to keep them.'); return false; }
  await paint.app.commitPending?.();
  const d = paint.doc;
  await settle(paint.app, d.layers);
  const content = { width: d.width, height: d.height, resolution: d.resolution, layers: d.layers.map(x => { const y = copyLayer(x, x.name); y.data = new Uint8ClampedArray(x.data); return y; }) };
  contentImage(paint, content); // drawn now, while its own picture is open
  endEditing(paint);
  if (!await goBack(paint, e)) return false;
  const l = e.l;
  if (!paint.layers.includes(l) || typeOf(l) !== SMART) { paint.toast('The smart object is not in the picture any more, so the edited contents were not put back.'); return false; }
  await paint.step('Edit smart object contents', () => {
    mine.add(paint.app.history.cur);
    const E = effective(l), S = { content, m: E.m, quad: E.quad, at: { x: l.x, y: l.y } };
    const r = renderSmart(paint, l, S);
    paint.setPixels(l, r.img, r.x, r.y);
    S.at = { x: l.x, y: l.y };
    paint.setLayer(l, { ext: { ...l.ext, smart: S } });
    linkPixels(l, S);
  });
  paint.toast('The smart object shows the edited contents.');
  return true;
}
async function leaveContents(paint, ask = false) {
  const st = stateOf(paint), e = st.editing; if (!e) return;
  if (ask && paint.app.dirty) {
    const r = await paint.dialog('Go back', { body: paint.ui.h('p', { class: 'pt-msg', textContent: 'This picture has changes that are not saved. Leave it and go back to the picture with the smart object?' }), buttons: [['Go back', 'ok', { primary: true }], ['Stay here', 'cancel']] }).result;
    if (r !== 'ok') return;
  }
  endEditing(paint);
  if (e.tab && !e.docs.tab(e.from)) return; // (the picture with the smart object was closed: these contents stay open)
  await goBack(paint, e);
}
export async function rasterize(paint, l = paint.layer) {
  if (typeOf(l) !== SMART) return;
  const on = liveFilters(l).filter(f => f.on !== false);
  let out = null;
  if (on.length) {
    const list = await effects(paint.app);
    out = await paint.job('Rasterizing the smart object…', ({ signal }) => runChain(paint.app, { x: l.x, y: l.y, width: l.width, height: l.height, data: l.data.slice() }, on, list, { signal, anchor: l.ext.live?.anchor, owner: l }));
  }
  await paint.step('Rasterize smart object', () => {
    mine.add(paint.app.history.cur);
    if (out) paint.setPixels(l, out, out.x, out.y);
    const ext = { ...l.ext }; delete ext.type; delete ext.smart; delete ext.live;
    paint.setLayer(l, { ext: Object.keys(ext).length ? ext : undefined });
  });
  forget(l);
}

/* ---------- the layer type ---------- */
function thumb(cv, l) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  for (let y = 0; y < H; y += 5) for (let x = 0; x < W; x += 5) { g.fillStyle = (x + y) / 5 % 2 ? '#ddd' : '#fff'; g.fillRect(x, y, 5, 5); }
  if (l.width > 0 && l.height > 0 && l.data?.length === l.width * l.height * 4) {
    const t = document.createElement('canvas'); t.width = l.width; t.height = l.height;
    t.getContext('2d').putImageData(new ImageData(l.data, l.width, l.height), 0, 0);
    const k = Math.min(W / l.width, H / l.height); g.imageSmoothingQuality = 'high';
    g.drawImage(t, (W - l.width * k) / 2, (H - l.height * k) / 2, l.width * k, l.height * k); t.width = 0;
  }
  g.fillStyle = '#fff'; g.strokeStyle = '#333'; g.lineWidth = 1; g.fillRect(W - 11.5, H - 11.5, 10, 10); g.strokeRect(W - 11.5, H - 11.5, 10, 10);
  g.fillStyle = '#333'; g.fillRect(W - 9, H - 9, 5, 5);
  return true;
}
const isSO = p => typeOf(p.layer) === SMART;

export default {
  id: 'live.smart',
  name: 'Smart objects',
  setup(paint) {
    paint.addStyle(new URL('./live.css?v=0', import.meta.url));
    paint.addLayerType({
      type: SMART, pixels: false, mark: '▣',
      note: 'This is a smart object: it keeps its original picture. Use Layer > Smart object > Edit contents to paint in it, or Rasterize it.',
      draw: (c, l, m, o, view, force) => { if (stateOf(paint).session) checkSession(paint); drawLive(c, l, m, o, view, force); },
      thumb, edit: (l, p) => editContents(p, l), rows: (l, p) => filterRows(l, p),
      transform: (l, p) => startTransform(p, l),
      effect: (l, e, params, p) => { addFilterEntry(p, l, e, params); p.toast('Added to the smart object as a live filter: it can be changed or taken away under the layer.'); return true; },
    });
    paint.addMenuItem({ menu: 'Layer', label: 'Smart object', after: 'Live filters', sub: [
      { label: 'Convert to smart object', run: p => convert(p), enabled: p => !!p.layer && (typeOf(p.layer) !== SMART || (p.app.selectedLayers?.() || []).length > 1) },
      { label: 'Transform smart object', key: '', run: p => p.app.freeTransform(), enabled: isSO },
      { label: 'Edit contents…', run: p => editContents(p), enabled: isSO },
      { label: 'Rasterize smart object', run: p => rasterize(p), enabled: isSO },
    ] });
    paint.addMenuItem({ menu: 'Layer/Rasterize', label: 'Smart object', run: p => rasterize(p), enabled: isSO });
    paint.on('history', () => sync(paint));
    paint.on('doc', () => {
      const st = stateOf(paint), e = st.editing;
      if (e && !e.opening) {
        if (e.tab) { if (!e.docs.tab(e.tab)) endEditing(paint); else if (paint.doc === e.doc) showBar(paint); else closeBar(paint); } // the bar shows on the contents' own tab
        else if (paint.doc === e.back.doc) endEditing(paint);
        else showBar(paint);
      }
      sync(paint, true);
    });
    paint.on('command', ({ path } = {}) => { // the crop box of "Crop to selection" and "Trim", for smart objects (see cropMatrix)
      const st = stateOf(paint); st.cropSel = null;
      if (!path || !paint.layers.some(l => typeOf(l) === SMART)) return;
      if (/Crop to selection/i.test(path)) { const b = paint.selectionBounds(), r = b && intersect(b, { x: 0, y: 0, w: paint.doc.width, h: paint.doc.height }); if (r) st.cropSel = { ...r, angle: 0 }; }
      else if (/Trim/i.test(path)) { const d = paint.doc, f = flattenRegion(d, { x: 0, y: 0, w: d.width, h: d.height }), c = contentBounds({ x: 0, y: 0, width: d.width, height: d.height, data: f.data }); if (c) st.cropSel = { ...c, angle: 0 }; }
    });
  },
};
