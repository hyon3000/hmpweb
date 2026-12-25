// Paint: adjustments and effects. One list made from HMP's own adjustments (paint-adjust.mjs) and the filter library
// (fx/index.mjs, which also brings in the effect packs), shown as menus and as an effects gallery with thumbnails, search,
// recent effects and a live preview on the picture. Effects work on the active layer, limited by the selection (soft mask).
import { hmpList, runHmp, defaultsOf, blendByMask, loadFx, STILL_ADDING } from './paint-adjust.mjs?v=0';
import { readRegion, writeRegion, layerRect, intersect, compositeInto, BLENDS } from './paint-doc.mjs?v=0';
import { h, openDialog, paramControls } from './paint-ui.mjs?v=0';

const RECENT_KEY = 'hmp-paint-recent-effects';
const GROUP_ORDER = ['Adjust', 'Sharpen', 'Blur', 'Noise', 'Artistic', 'Sketch', 'Brush strokes', 'Comic', 'Photo looks', 'Stylize', 'Texture', 'Distort', 'Lens', 'Light', 'Render', 'Edge', 'Pixelate', 'Glitch', 'Weather', 'Frame', 'Other'];
const FEATURED = [/blurry/i, /sepia/i, /comic|cartoon/i, /oil/i, /pencil|sketch/i, /water ?colou?r/i, /vintage|old photo/i, /emboss/i, /glow/i, /posterize/i, /black and white/i, /pop art|halftone/i];

let all = null;
// Every effect: { id, name, group, params, preview, sizeChange, source: 'hmp'|'fx'|'ext', meta } (ext: a feature's filter, ext/index.mjs)
export async function effectList(app) {
  const base = await builtinEffects(app);
  const own = app.ext?.effects(base) || [];
  return own.length ? base.concat(own) : base;
}
async function builtinEffects(app) {
  if (all) return all;
  const fx = await loadFx();
  let fxl = [];
  try { fxl = fx?.list ? fx.list() : []; } catch { fxl = []; }
  const fxNames = new Set(fxl.map(m => m.name.toLowerCase()));
  const hasSepia = fxl.some(m => /sepia/i.test(m.name));
  const out = [];
  for (const m of hmpList()) {
    if (!m.available) continue;
    if (m.id === 'hmp:sepia' && hasSepia) continue; // "Sepia tone" is listed once: the tone pack's
    const e = { ...m, source: 'hmp', group: m.group || (m.menu === 'adjust' ? 'Adjust' : 'Other') };
    if (m.id === 'hmp:sepia') e.name = 'Sepia tone';
    if (m.id === 'hmp:vignette') e.group = 'Photo looks';
    if (m.id === 'hmp:look' && hasSepia) e.params = e.params.map(p => p.key === 'preset' ? { ...p, choices: p.choices.filter(([id]) => id !== 'sepia') } : p);
    if (fxNames.has(e.name.toLowerCase())) e.name += ' (classic)';
    out.push(e);
  }
  for (const m of fxl) out.push({ ...m, source: 'fx', group: m.group || 'Other' });
  all = out;
  app.fxModule = fx;
  return out;
}
export const groupsOf = list => { const g = [...new Set(list.map(e => e.group))]; return g.sort((a, b) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b)); };
export function featured(list) { const out = []; for (const re of FEATURED) { const e = list.find(x => re.test(x.name) && !out.includes(x)); if (e) out.push(e); } return out; }
export const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const remember = id => { try { const r = [id, ...recent().filter(x => x !== id)].slice(0, 8); localStorage.setItem(RECENT_KEY, JSON.stringify(r)); } catch { /* private mode */ } };
const defaults = e => e.source === 'hmp' ? defaultsOf(e) : Object.fromEntries((e.params || []).map(p => [p.key, typeof p.default === 'object' && p.default ? JSON.parse(JSON.stringify(p.default)) : p.default]));

// Runs one effect on img (a copy is made; img is not changed). mask: Uint8Array of img's size or null.
// Filters from the library run in its worker (cancel with signal); HMP's own adjustments run here, as in HMP.
export async function runEffect(app, e, img, params, { mask = null, signal, onProgress } = {}) {
  if (e.source === 'ext') return app.ext.runFilter(e, img, params, { mask, signal, onProgress });
  if (e.source === 'hmp') {
    const copy = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    runHmp(e, copy, params, app.scratch);
    return mask ? blendByMask(img, copy, mask) : copy;
  }
  const fx = app.fxModule || await loadFx();
  if (!fx?.run) throw Object.assign(new Error(STILL_ADDING), { friendly: true });
  return fx.run(e.id, img, params, { mask: e.sizeChange ? null : mask, signal, onProgress });
}
// Thumbnails: tiny pictures, made here one at a time (a few milliseconds each) so they never queue behind the preview.
async function runThumb(app, e, img) {
  if (e.source === 'hmp' || e.source === 'ext') return runEffect(app, e, img, defaults(e));
  const fx = app.fxModule || await loadFx();
  const f = await fx.get(e.id);
  return f.apply(img, defaults(e), {});
}

// Effects that look at the whole picture (positions, frames, grids, random patterns, picture-wide statistics) get a
// preview of the whole region; the others may preview just the part on screen at full detail.
const LOCAL_GROUPS = new Set(['Adjust', 'Blur', 'Sharpen', 'Noise', 'Artistic', 'Sketch', 'Brush strokes', 'Stylize', 'Edge']);
export const isLocal = e => !e.sizeChange && LOCAL_GROUPS.has(e.group) && !(e.params || []).some(p => p.type === 'point' || p.key === 'seed' || p.type === 'seed')
  && !/^(auto-|equalize|hmp:(vignette|pixelate|look))/.test(e.id);
// Sizes in pixels follow a smaller preview copy, so a 10-pixel blur looks the same on it.
const SPATIAL = new Set(['radius', 'size', 'distance', 'width', 'length', 'spread', 'thickness', 'lineThickness', 'dotSize', 'wavelength', 'spacing', 'blur', 'line', 'height', 'scale', 'cell', 'cellSize']);
export function scaleParams(e, params, k) {
  if (k >= 1) return params;
  const out = { ...params };
  for (const p of e.params || []) {
    if (p.type !== 'number' && p.type !== 'int') continue;
    const lab = String(p.label || '');
    if (!(/\bpx\b/.test(lab) || (SPATIAL.has(p.key) && !lab.includes('%')))) continue;
    const v = Number(out[p.key] ?? p.default); if (!Number.isFinite(v)) continue;
    let x = v * k; if (p.type === 'int') x = Math.round(x);
    out[p.key] = Math.min(p.max ?? x, Math.max(p.min ?? x, x));
  }
  return out;
}

// The region an effect works on: the selection's box on the active layer, or the whole layer. Effects that change the
// picture's size always work on the whole layer (the library cannot limit them to a selection).
function target(app, e) {
  const l = app.layer;
  if (!l) return null;
  let r = layerRect(l);
  if (app.sel && !e.sizeChange) { const b = app.selBounds(); if (!b) return null; r = intersect(r, b); if (!r) return null; }
  return { l, r };
}
function selMask(app, r) {
  if (!app.sel) return null;
  const s = app.sel, m = new Uint8Array(r.w * r.h);
  for (let j = 0; j < r.h; j++) { const Y = r.y + j; if (Y < 0 || Y >= s.height) continue; for (let i = 0; i < r.w; i++) { const X = r.x + i; if (X >= 0 && X < s.width) m[j * r.w + i] = s.data[Y * s.width + X]; } }
  return m;
}
const sides = m => typeof m === 'number' ? { left: m, right: m, top: m, bottom: m } : { left: 0, right: 0, top: 0, bottom: 0, ...(m || {}) };
// Where the old picture sits inside a bigger result (frames add room around it, a reflection adds room below).
export function placeOf(src, out) {
  const W = out.width, H = out.height, w = src.width, h = src.height;
  const c = [[(W - w) / 2, (H - h) / 2], [0, 0], [(W - w) / 2, 0], [0, (H - h) / 2], [(W - w) / 2, (W - w) / 2], [(H - h) / 2, (H - h) / 2], [W - w, H - h]]
    .map(([x, y]) => [Math.round(x), Math.round(y)]).filter(([x, y]) => x >= 0 && y >= 0 && x + w <= W && y + h <= H);
  if (!c.length) return [0, 0];
  let best = c[0], bestErr = Infinity;
  for (const [ox, oy] of c) {
    let err = 0;
    for (let k = 1; k <= 800; k++) {
      const x = Math.floor(((k * 0.6180339887) % 1) * w), y = Math.floor(((k * 0.7548776662) % 1) * h), a = (y * w + x) * 4, b = ((y + oy) * W + x + ox) * 4;
      err += Math.abs(src.data[a] - out.data[b]) + Math.abs(src.data[a + 1] - out.data[b + 1]) + Math.abs(src.data[a + 2] - out.data[b + 2]) + Math.abs(src.data[a + 3] - out.data[b + 3]);
    }
    if (err < bestErr) { bestErr = err; best = [ox, oy]; }
  }
  return best;
}

// Applies an effect to the active layer (one history step, with a progress bar and Cancel for big pictures).
export async function applyEffect(app, e, params) {
  app.working = (app.working || 0) + 1;
  try { return await applyEffectNow(app, e, params); } finally { app.working--; }
}
async function applyEffectNow(app, e, params) {
  const lt = app.layer?.ext?.type ? app.ext?.layerType(app.layer.ext.type) : null; // a feature's layer without pixels (an adjustment layer)
  if (lt?.effect) return lt.effect(app.layer, e, params, lt.api); // a feature's layer type takes effects its own way (a smart object keeps them as live filters)
  if (lt && lt.pixels === false) { app.status(lt.note || 'This layer has no pixels to change. Pick a picture layer in the Layers panel.'); return false; }
  const t = target(app, e);
  if (!t) { app.status(app.sel ? 'The selection is empty.' : 'There is no layer to work on.'); return false; }
  if (t.l.locked || t.l.lockPixels) { app.lockedNote(); return false; }
  let { l, r } = t;
  app.beginStep(e.name);
  if (l.text || l.shape) app.rasterizeLayer(l);
  const pad = sides(e.source === 'fx' && app.fxModule?.margin ? app.fxModule.margin(e.id, params) : e.source === 'ext' && e.margin ? e.margin(params) : 0);
  if (!app.sel && !e.sizeChange && (pad.left || pad.right || pad.top || pad.bottom)) { app.padLayer(l, pad); r = layerRect(l); } // shadows and glows need room
  const before = readRegion(l, r), mask = e.sizeChange ? null : selMask(app, r);
  const ac = new AbortController(), slow = r.w * r.h > 1.5e6 || (e.preview === false && r.w * r.h > 4e5);
  const bar = slow ? app.progress('Applying ' + e.name + '…', () => ac.abort()) : null;
  try {
    const out = await runEffect(app, e, before, params, { mask, signal: ac.signal, onProgress: v => bar?.set(v) });
    let grown = false;
    if (out.width !== r.w || out.height !== r.h) { // the effect made the picture bigger: the layer grows, and the canvas with it
      const [ox, oy] = placeOf(before, out);
      app.history.saveStructure();
      Object.assign(l, { x: r.x - ox, y: r.y - oy, width: out.width, height: out.height, data: new Uint8ClampedArray(out.data) });
      grown = app.fitCanvasTo(layerRect(l));
      app.view.invalidateAll();
    } else {
      app.history.touch(l, r); writeRegion(l, { width: r.w, height: r.h, data: out.data }, r.x, r.y);
      app.view.invalidate(l, r);
    }
    app.endStep();
    if (e.sizeChange) app.status(grown ? `The picture is now ${app.doc.width} × ${app.doc.height} pixels. Undo (Ctrl+Z) puts it back.` : `${e.name} is done. Undo (Ctrl+Z) puts it back.`);
    app.lastEffect = { e, params: JSON.parse(JSON.stringify(params)), layer: l, r: out.width === r.w && out.height === r.h ? r : null, before, data: l.data };
    remember(e.id);
    app.ext?.emit('effect', { id: e.id, name: e.name, params: app.lastEffect.params }); // features can record it (actions)
    return true;
  } catch (err) {
    app.cancelStep(); app.view.invalidateAll();
    if (err?.name === 'AbortError') { app.status('Stopped. The picture was not changed.'); return false; }
    app.fail(err, 'This effect could not be applied to this picture.');
    return false;
  } finally { bar?.done(); }
}

// Ctrl+F: the last effect again with the same settings.
export async function repeatLast(app) {
  const L = app.lastEffect; if (!L) { app.status('No effect has been used yet.'); return; }
  await applyEffect(app, L.e, L.params);
}
// Fade the last effect: mixes it with the picture before it, with an opacity and a blend mode.
export async function fadeLast(app) {
  const L = app.lastEffect, r = L?.r, cut = r && L && intersect(layerRect(L.layer), r);
  const ok = r && app.doc.layers.includes(L.layer) && L.layer.data === L.data && cut && cut.w === r.w && cut.h === r.h;
  if (!ok) { app.status(L?.e.sizeChange ? 'Fade does not work after an effect that changes the picture size.' : 'Fade works right after an effect.'); return; }
  const after = readRegion(L.layer, r);
  let opacity = 100, blend = 'normal';
  const show = () => {
    const base = { width: r.w, height: r.h, data: new Uint8ClampedArray(L.before.data) };
    compositeInto(base, after, blend, opacity / 100);
    writeRegion(L.layer, base, r.x, r.y); app.view.invalidate(L.layer, r);
  };
  const sel = h('select', { 'aria-label': 'Blend mode' }, BLENDS.map(([id, name]) => h('option', { value: id, textContent: name })));
  sel.addEventListener('change', () => { blend = sel.value; show(); });
  const body = h('div', {}, paramControls(app, [{ key: 'o', label: 'Opacity', type: 'int', min: 0, max: 100, step: 1, default: 100, unit: '%' }], { o: 100 }, v => { opacity = v.o; show(); }), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Blend mode' }), sel));
  app.beginStep('Fade ' + L.e.name); app.history.touch(L.layer, r);
  const res = await openDialog(app, 'Fade ' + L.e.name, { body }).result;
  if (res === 'ok') { show(); app.endStep(); app.lastEffect = null; } else { writeRegion(L.layer, after, r.x, r.y); app.view.invalidate(L.layer, r); app.cancelStep(); }
}

/* ---------- live preview on the picture ---------- */
// Runs on a copy about the size of the view. A run that takes longer than about a quarter of a second switches the
// effect to "Preview now" for the rest of the dialog; runs never overlap (the newest settings wait for the running one).
const warm = new Set();
export const SLOW_MS = 250;
export class Preview {
  constructor(app, e) {
    this.app = app; this.e = e; this.t = target(app, e); this.seq = 0; this.canvas = document.createElement('canvas');
    this.manual = false; this.running = false; this.pending = null; this.times = [];
    if (!this.t) return;
    this.fn = ctx => { if (!this.ready || !this.pr) return; ctx.clearRect(this.pr.x, this.pr.y, this.pr.w, this.pr.h); ctx.imageSmoothingEnabled = true; ctx.drawImage(this.canvas, this.pr.x, this.pr.y, this.pr.w, this.pr.h); };
    const v = app.view, list = v.extras.get(this.t.l) || []; list.push(this.fn); v.extras.set(this.t.l, list);
  }
  // the copy the preview works on: the whole region when it is small enough, else the part on screen, else a smaller copy
  source() {
    const { l, r } = this.t, v = this.app.view, key = [v.zoom, Math.round(v.px), Math.round(v.py), v.W, v.H].join();
    if (this.src && this.key === key) return;
    this.key = key;
    const cap = Math.max(0.8e6, Math.min(2.5e6, v.W * v.H * Math.min(2, v.dpr) ** 2));
    let pr = r, k = 1;
    if (r.w * r.h > cap) {
      const pad = 48, vis = isLocal(this.e) ? intersect(r, { x: Math.floor(-v.px / v.zoom) - pad, y: Math.floor(-v.py / v.zoom) - pad, w: Math.ceil(v.W / v.zoom) + 2 * pad, h: Math.ceil(v.H / v.zoom) + 2 * pad }) : null;
      if (vis) pr = vis;
      if (pr.w * pr.h > cap) k = Math.sqrt(cap / (pr.w * pr.h));
    }
    this.pr = pr; this.k = k;
    this.src = readRegion(l, pr);
    if (k < 1) this.src = shrink(this.src, k);
    this.mask = selMask(this.app, pr); if (this.mask && k < 1) this.mask = shrinkMask(this.mask, pr.w, pr.h, this.src.width, this.src.height);
  }
  async update(params, force = false) {
    if (!this.t || this.stopped) return;
    if (this.manual && !force) return;
    if (this.running) { this.pending = { params: JSON.parse(JSON.stringify(params)), force: force || !!this.pending?.force }; return; }
    this.running = true;
    const n = ++this.seq, ac = this.ac = new AbortController();
    let timer = 0;
    this.onBusy?.(true);
    try {
      this.source();
      if (!warm.has(this.e.id)) { // load the effect's code first on a tiny copy, so the timing below is the effect's own work
        const tiny = shrink(this.src, Math.min(1, 24 / Math.max(this.src.width, this.src.height)));
        try { await runEffect(this.app, this.e, tiny, scaleParams(this.e, params, this.k * tiny.width / this.src.width), { signal: ac.signal }); } catch (err) { if (err?.name === 'AbortError') throw err; }
        warm.add(this.e.id);
        if (n !== this.seq || this.stopped) return;
      }
      const t0 = performance.now();
      if (!force) timer = setTimeout(() => { if (this.running && n === this.seq) this.goManual(); }, SLOW_MS);
      const out = await runEffect(this.app, this.e, this.src, scaleParams(this.e, params, this.k), { mask: this.mask, signal: ac.signal });
      const dt = performance.now() - t0; this.times.push(Math.round(dt));
      if (n !== this.seq || this.stopped) return;
      this.canvas.width = out.width; this.canvas.height = out.height;
      this.canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
      this.ready = true; this.app.view.invalidate();
      if (this.manual && dt <= SLOW_MS) { this.manual = false; this.onMode?.(false); } // quick after all: live again
    } catch (err) {
      if (err?.name !== 'AbortError' && n === this.seq && !this.stopped) this.app.status(err?.friendly || err?.message === STILL_ADDING ? err.message : 'The preview could not be made for these settings.');
    } finally {
      clearTimeout(timer); this.running = false; this.onBusy?.(false);
      const q = this.pending; this.pending = null;
      if (q && !this.stopped) this.update(q.params, q.force);
    }
  }
  goManual() {
    if (this.manual) return;
    this.manual = true; this.onMode?.(true);
    if (this.pending && !this.pending.force) { this.pending = null; this.ac?.abort(); } // settings changed meanwhile: that run is out of date
  }
  hide() { this.ready = false; this.app.view.invalidate(); }
  stop() { this.stopped = true; this.seq++; this.ac?.abort(); if (!this.t) return; const v = this.app.view, list = (v.extras.get(this.t.l) || []).filter(f => f !== this.fn); if (list.length) v.extras.set(this.t.l, list); else v.extras.delete(this.t.l); v.invalidate(); }
}
function shrink(img, k) {
  const w = Math.max(1, Math.round(img.width * k)), hh = Math.max(1, Math.round(img.height * k));
  const a = document.createElement('canvas'); a.width = img.width; a.height = img.height; a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const b = document.createElement('canvas'); b.width = w; b.height = hh; const g = b.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(a, 0, 0, w, hh);
  return { width: w, height: hh, data: g.getImageData(0, 0, w, hh).data };
}
function shrinkMask(m, W, H, w, hh) { const out = new Uint8Array(w * hh); for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) out[j * w + i] = m[Math.min(H - 1, Math.floor(j * H / hh)) * W + Math.min(W - 1, Math.floor(i * W / w))]; return out; }

// The preview row under an effect's settings: "Preview on the picture", "Preview now", and the hint when it is slow.
function previewRow(app, pv, getParams) {
  const live = h('input', { type: 'checkbox', checked: true });
  const now = h('button', { type: 'button', class: 'pt-mini pt-previewnow', textContent: 'Preview now' });
  const busy = h('span', { class: 'pt-busy', textContent: 'Making the preview…', hidden: true });
  const hint = h('p', { class: 'pt-hint pt-slowhint', textContent: 'This effect takes a moment, so the preview runs when you press "Preview now".', hidden: true });
  now.addEventListener('click', () => { live.checked = true; pv.update(getParams(), true); });
  live.addEventListener('change', () => { if (live.checked) pv.update(getParams(), true); else pv.hide(); });
  pv.onMode = manual => { hint.hidden = !manual; now.classList.toggle('pt-primary', manual); };
  pv.onBusy = b => { busy.hidden = !b; };
  const row = h('div', { class: 'pt-previewbox' }, h('div', { class: 'pt-previewrow' }, h('label', { class: 'pt-check' }, live, h('span', { textContent: 'Preview on the picture' })), now, busy), hint);
  row.live = live;
  return row;
}
const sizeNote = (app, e) => e.sizeChange ? h('p', { class: 'pt-hint', textContent: app.sel ? 'This effect makes the picture bigger, so it works on the whole layer, not only the selection.' : 'This effect makes the picture bigger; the canvas grows to fit it.' }) : null;

/* ---------- one effect with its settings (menus open this) ---------- */
export async function effectDialog(app, e, initial) {
  if (!app.layer) { app.status('There is no layer to work on.'); return; }
  const params = { ...defaults(e), ...(initial || {}) };
  if (!e.params?.length && !e.sizeChange) { await applyEffect(app, e, params); return; }
  const pv = new Preview(app, e);
  const refresh = () => { if (row.live.checked) pv.update(params); };
  const pickPoint = cb => app.pickPointOnce(p => { const l = app.layer; cb({ x: Math.min(1, Math.max(0, (p.x - l.x) / l.width)), y: Math.min(1, Math.max(0, (p.y - l.y) / l.height)) }); });
  let controls = e.params?.length ? paramControls(app, e.params, params, refresh, { pickPoint }) : h('p', { class: 'pt-hint', textContent: 'This effect has no settings.' });
  const row = previewRow(app, pv, () => params);
  const body = h('div', { class: 'pt-effect' }, controls, row, app.sel && !e.sizeChange ? h('p', { class: 'pt-hint', textContent: 'Only the selected part changes.' }) : null, sizeNote(app, e));
  pv.update(params);
  const d = openDialog(app, e.name, { body, cls: 'pt-effect-dlg pt-side', modal: false, buttons: [['Reset', 'reset'], ['OK', 'ok', { primary: true }], ['Cancel', 'cancel']], onButton: v => { if (v === 'reset') { Object.assign(params, defaults(e)); const fresh = paramControls(app, e.params || [], params, refresh, { pickPoint }); controls.replaceWith(fresh); controls = fresh; pv.update(params, true); return false; } } });
  app.effectDialogOpen = { e, pv, params, dialog: d.dlg };
  const r = await d.result;
  app.effectDialogOpen = null;
  pv.stop();
  if (r === 'ok') await applyEffect(app, e, params);
}

/* ---------- the effects gallery: groups, search, thumbnails, settings, live preview ---------- */
export async function gallery(app, startGroup) {
  if (!app.layer) { app.status('There is no layer to work on.'); return; }
  const list = await effectList(app);
  if (!list.length) { app.status(STILL_ADDING); return; }
  const groups = groupsOf(list), feats = featured(list);
  let group = startGroup && (groups.includes(startGroup) || startGroup === 'Recent') ? startGroup : (feats.length ? 'Popular' : groups[0]);
  let cur = (group === 'Popular' ? feats[0] : list.find(e => e.group === group)) || list[0], params = defaults(cur), pv = null;
  const search = h('input', { type: 'search', placeholder: 'Search ' + list.length + ' effects', class: 'pt-search', 'aria-label': 'Search effects' });
  const side = h('div', { class: 'pt-gal-groups', role: 'tablist', 'aria-label': 'Effect groups' }), grid = h('div', { class: 'pt-gal-grid', role: 'listbox', 'aria-label': 'Effects' }), right = h('div', { class: 'pt-gal-params' });
  const thumbSrc = makeThumbSource(app), thumbs = new Map();
  const groupBtn = (name, label = name) => { const b = h('button', { type: 'button', role: 'tab', class: 'pt-gal-group' + (name === group && !search.value ? ' on' : ''), 'aria-selected': String(name === group), textContent: label, dataset: { group: name } }); b.addEventListener('click', () => { group = name; search.value = ''; fill(); }); return b; };
  const fillGroups = () => side.replaceChildren(...(feats.length ? [groupBtn('Popular', '★ Popular')] : []), ...(recent().length ? [groupBtn('Recent', 'Recent')] : []), ...groups.map(g => groupBtn(g, g + ' ' + list.filter(e => e.group === g).length)));
  const shown = () => {
    const q = search.value.trim().toLowerCase();
    if (q) { const words = q.split(/\s+/); return list.filter(e => words.every(w => (e.name + ' ' + e.group).toLowerCase().includes(w))); }
    if (group === 'Popular') return feats;
    if (group === 'Recent') return recent().map(id => list.find(e => e.id === id)).filter(Boolean);
    const g = list.filter(e => e.group === group);
    if (group === 'Sharpen') g.sort((a, b) => (/blurry/i.test(b.name) ? 1 : 0) - (/blurry/i.test(a.name) ? 1 : 0)); // "Fix blurry photo" first
    return g;
  };
  let queue = [], pumping = false, closed = false;
  const pump = async () => { // thumbnails, one per frame
    if (pumping) return; pumping = true;
    while (queue.length && !closed) {
      const [e, cv] = queue.shift();
      if (!cv.isConnected || thumbs.has(e.id)) { if (thumbs.has(e.id) && cv.isConnected) drawThumb(cv, thumbs.get(e.id)); continue; }
      try { const out = await runThumb(app, e, thumbSrc); thumbs.set(e.id, out); drawThumb(cv, out); }
      catch { thumbs.set(e.id, null); const g = cv.getContext('2d'); g.fillStyle = '#eee'; g.fillRect(0, 0, cv.width, cv.height); }
      await new Promise(r => setTimeout(r, 0));
    }
    pumping = false;
  };
  const fill = () => {
    fillGroups();
    const items = shown();
    queue = [];
    grid.replaceChildren(...items.map(e => {
      const cv = h('canvas', { width: 88, height: 66, class: 'pt-thumb' });
      const b = h('button', { type: 'button', role: 'option', class: 'pt-gal-item' + (e === cur ? ' on' : ''), title: e.name + (e.group ? ' (' + e.group + ')' : ''), dataset: { id: e.id } }, cv, h('span', { textContent: e.name }));
      b.addEventListener('click', () => choose(e));
      b.addEventListener('dblclick', () => choose(e, true));
      const done = thumbs.get(e.id);
      if (done) drawThumb(cv, done); else { drawThumb(cv, thumbSrc, true); queue.push([e, cv]); }
      return b;
    }));
    if (!items.length) grid.append(h('p', { class: 'pt-hint', textContent: 'No effect has that name. Try another word.' }));
    pump();
  };
  const pickPoint = cb => app.pickPointOnce(p => { const l = app.layer; cb({ x: Math.min(1, Math.max(0, (p.x - l.x) / l.width)), y: Math.min(1, Math.max(0, (p.y - l.y) / l.height)) }); });
  let row = null;
  const choose = (e, applyNow) => {
    cur = e; params = defaults(e);
    pv?.stop(); pv = new Preview(app, e);
    const wasLive = row ? row.live.checked : true;
    row = previewRow(app, pv, () => params); row.live.checked = wasLive;
    const refresh = () => { if (row.live.checked) pv.update(params); };
    right.replaceChildren(h('div', { class: 'pt-gal-title', textContent: e.name }), e.params?.length ? paramControls(app, e.params, params, refresh, { pickPoint }) : h('p', { class: 'pt-hint', textContent: 'This effect has no settings.' }), row, sizeNote(app, e) || '');
    for (const b of grid.querySelectorAll('.pt-gal-item')) { const on = b.dataset.id === e.id; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    if (row.live.checked) pv.update(params);
    app.effectDialogOpen = { e, pv, params, dialog: d.dlg };
    if (applyNow) d.close('ok');
  };
  search.addEventListener('input', fill);
  search.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); const first = shown()[0]; if (first) choose(first); } });
  const body = h('div', { class: 'pt-gallery' }, h('div', { class: 'pt-gal-left' }, search, side), grid, right);
  const d = openDialog(app, 'Effects', { body, wide: true, cls: 'pt-gallery-dlg', modal: false, buttons: [['Apply', 'ok', { primary: true }], ['Cancel', 'cancel']] });
  fill(); choose(cur);
  const r = await d.result;
  closed = true; app.effectDialogOpen = null;
  pv?.stop(); queue = [];
  if (r === 'ok') await applyEffect(app, cur, params);
}
// A small copy of the active layer (or the selected part) for the thumbnails.
function makeThumbSource(app) {
  const l = app.layer, b = app.sel ? app.selBounds() : null, r = b ? intersect(layerRect(l), b) || layerRect(l) : layerRect(l);
  const src = readRegion(l, r), k = Math.min(1, 132 / Math.max(r.w, r.h));
  return k < 1 ? shrink(src, k) : src;
}
function drawThumb(cv, img, dim) {
  const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  if (!img) return;
  const t = document.createElement('canvas'); t.width = img.width; t.height = img.height;
  t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const k = Math.min(cv.width / img.width, cv.height / img.height), w = img.width * k, hh = img.height * k;
  g.imageSmoothingQuality = 'high'; g.globalAlpha = dim ? 0.35 : 1; g.drawImage(t, (cv.width - w) / 2, (cv.height - hh) / 2, w, hh); g.globalAlpha = 1;
}

/* ---------- effects at once (drawing on screen: adjustment layers, live filters; paint.effectRunner) ---------- */
let listNow = null, listSoon = null;
const waiting = new Set();
// The effects list now (null while it loads; onReady runs when it is there)
export function effectsNow(app, onReady) {
  if (listNow) return listNow;
  if (onReady) waiting.add(onReady);
  listSoon ||= Promise.resolve(app.effectList()).then(l => { listNow = l; for (const f of waiting) { try { f(); } catch { /* a view that is gone */ } } waiting.clear(); return l; }, () => { listSoon = null; return []; });
  return null;
}
export async function effectsSoon(app) { return listNow || (await (listSoon || (effectsNow(app), listSoon))) || []; }
export function resetEffectsNow() { listNow = null; listSoon = null; waiting.clear(); }
const copyOf = img => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
// Synchronous runner of an effect: (img, params) -> new image, or null while its code loads (then onReady runs).
// HMP's adjustments run here as in HMP; library filters run their own apply() once loaded; a feature's filter only when
// its apply() answers at once.
const appliers = new Map();
function ensureFx(id) {
  let a = appliers.get(id);
  if (!a) {
    a = loadFx().then(fx => fx.get(id)).then(f => { const run = (img, params) => f.apply(img, params, {}); appliers.set(id, run); return run; }, err => { appliers.delete(id); throw err; });
    appliers.set(id, a);
  }
  return a; // the runner, or a promise of it
}
export function syncRunner(app, e, onReady) {
  if (!e) return null;
  if (e.source === 'hmp') { const scratch = {}; return (img, params) => runHmp(e, copyOf(img), params, scratch); }
  if (e.source === 'fx') {
    const a = ensureFx(e.id);
    if (typeof a === 'function') return a;
    if (onReady) a.then(() => onReady(), () => {});
    return null;
  }
  if (e.source === 'ext') {
    const s = app.ext?.filter(e.id); if (!s) return null;
    return (img, params) => {
      const fx = app.fxModule, meta = { params: (s.params || []).map(d => d.type === 'choice' ? { ...d, choices: (d.choices || []).map(c => Array.isArray(c) ? c[0] : c) } : d) };
      const r = s.apply(copyOf(img), fx?.normalize ? fx.normalize(meta, params) : params, { signal: null, onProgress() {}, paint: s.api });
      return r && typeof r.then !== 'function' && r.data ? r : null;
    };
  }
  return null;
}
// Loads a library filter's code so syncRunner() can answer at once
export async function loadRunner(app, e) { if (e?.source === 'fx') { const a = ensureFx(e.id); if (typeof a !== 'function') await a.catch(() => null); } }

