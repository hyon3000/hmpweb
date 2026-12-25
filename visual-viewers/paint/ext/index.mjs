// Paint extension points: the one place through which a feature adds itself to Paint.
//
// A feature lives in its own files under ext/<group>/ and is listed with one line in ext/features.mjs. When Paint starts,
// every listed feature is loaded at once (one that fails to load is left out with a console warning, and Paint still
// starts) and its setup(paint) runs once per Paint window. setup() registers what the feature adds: tools, tool options,
// menu items, keyboard shortcuts, panels, filters and adjustments, file formats, commands, layer types and event handlers.
// What it registers is kept only when setup() finishes without an error. The feature then works through the same `paint`
// object (the feature API): the document and its layers, the selection, one undo step for any change, worker jobs with
// progress and Cancel, live previews, settings, colours, messages and the view. Guide and examples: docs/paint-extensions.md.
// No DOM is touched at import time (Node tests import this file).
import { FEATURES } from './features.mjs?v=fb98e9f9';
import { createLayer, readRegion, writeRegion, growLayer, layerRect, intersect, union, maskRegion, flattenRegion, contentBounds, addFlattenHook } from '../paint-doc.mjs?v=87b894ff';
import { makeMask, isEmpty, maskBounds } from '../paint-mask.mjs?v=f048b3f6';
import { WorkerQueue, abortError } from '../paint-jobs.mjs?v=82fe5375';
import { h, openDialog, numberField, paramControls } from '../paint-ui.mjs?v=ff480f9c';
import { blendByMask, loadFx } from '../paint-adjust.mjs?v=f7dce328';
import { effectDialog, applyEffect, runEffect, effectsNow, syncRunner } from '../paint-effects.mjs?v=c1786244';
import { composite as drawComposite } from '../paint-view.mjs?v=559e5be6';
import { FONTS, pathPolygons, subpathsOf, drawPaths } from '../paint-tools.mjs?v=6ff4752f';
import { pathMask } from '../paint-layers.mjs?v=fec5ddf4';
import { sniffSize, sniffFile } from '../paint-files.mjs?v=6e038783';

const SEP = '-';
const friendly = m => Object.assign(new Error(m), { friendly: true });
const devError = m => new Error('[paint ext] ' + m); // a mistake in feature code (people see a plain message instead)
const warn = (...a) => console.warn('[paint]', ...a);
const safe = (fn, fallback) => { try { return fn(); } catch (e) { warn(e); return fallback; } };
const contains = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;

/* ===================== loading the list ===================== */
// Loads every feature of ext/features.mjs (or the given list of loaders); a feature that cannot load, or takes longer than
// wait ms (a top-level await that never ends, a very slow network), is left out so Paint always opens.
const inTime = (p, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('it took longer than ' + Math.round(ms / 1000) + ' s to load')), ms);
  p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
});
export async function loadFeatures(list = FEATURES, { wait = 15000 } = {}) {
  const settled = await Promise.allSettled(list.map(load => inTime(Promise.resolve().then(load), wait)));
  const out = [];
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') { warn('feature ' + (i + 1) + ' of ext/features.mjs could not load; Paint starts without it.', r.reason); return; }
    const f = r.value?.default || r.value;
    if (!f || typeof f.setup !== 'function' || !f.id) { warn('feature ' + (i + 1) + ' of ext/features.mjs has no id or setup(); it is left out.'); return; }
    out.push(f);
  });
  return out;
}

/* ===================== keys ===================== */
const KEYNAMES = { del: 'delete', esc: 'escape', space: ' ', plus: '+', minus: '-', return: 'enter' };
// 'Ctrl+Shift+K', 'Alt+Ctrl+G', 'Shift+O', 'I', 'F5', 'Delete' -> { ctrl, shift, alt, key } (key in lower case); Cmd counts as Ctrl
export function parseKey(s) {
  if (!s) return null;
  let str = String(s).trim(), key = '';
  if (str.endsWith('++')) { key = '+'; str = str.slice(0, -2); } else if (str === '+') return { ctrl: false, shift: false, alt: false, key: '+' };
  const k = { ctrl: false, shift: false, alt: false, key: '' };
  for (const p of str.split('+').map(x => x.trim()).filter(Boolean)) {
    const q = p.toLowerCase();
    if (q === 'ctrl' || q === 'cmd' || q === 'meta' || q === 'control') k.ctrl = true;
    else if (q === 'shift') k.shift = true;
    else if (q === 'alt' || q === 'option') k.alt = true;
    else key = KEYNAMES[q] || q;
  }
  k.key = key;
  return key ? k : null;
}
// The key of a keyboard event in the same shape.
export function eventKey(e) {
  let key = String(e.key || '');
  key = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  const code = String(e.code || '');
  if (/^Digit[0-9]$/.test(code)) key = code.slice(5); // Shift+1 still means 1
  else if (/^Key[A-Z]$/.test(code) && (e.altKey || e.ctrlKey || e.metaKey)) key = code.slice(3).toLowerCase(); // Alt+letter types another character on a Mac
  return { ctrl: !!(e.ctrlKey || e.metaKey), shift: !!e.shiftKey, alt: !!e.altKey, key };
}
const sameKey = (a, b) => !!a && !!b && a.key === b.key && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt;
export const keyLabel = k => !k ? '' : [k.ctrl && 'Ctrl', k.alt && 'Alt', k.shift && 'Shift', k.key === ' ' ? 'Space' : k.key.length === 1 ? k.key.toUpperCase() : k.key[0].toUpperCase() + k.key.slice(1)].filter(Boolean).join('+');

/* ===================== settings (per feature, kept between visits) ===================== */
const EXT_PREFS = 'hmp-paint-ext';
let prefs = null;
function readPrefs() { if (prefs) return prefs; try { prefs = JSON.parse(globalThis.localStorage?.getItem(EXT_PREFS) || '{}') || {}; } catch { prefs = {}; } return prefs; }
function writePrefs() { try { globalThis.localStorage?.setItem(EXT_PREFS, JSON.stringify(prefs)); } catch { /* private mode: kept for this visit */ } }
class Settings {
  constructor(id) { this.id = id; }
  get(key, fallback) { const v = readPrefs()[this.id]?.[key]; return v === undefined ? fallback : v; }
  set(key, value) { const p = readPrefs(); (p[this.id] ||= {})[key] = value; writePrefs(); }
  all() { return { ...(readPrefs()[this.id] || {}) }; }
}

/* ===================== menus ===================== */
const norm = s => String(s || '').replace(/[….]+$/, '').trim().toLowerCase();
const indexOfLabel = (items, label) => { const n = norm(label); return items.findIndex(it => it && it !== SEP && norm(it.label) === n); };
function placeItem(list, item, spec) {
  let at = list.length;
  const anchor = spec.after || spec.before;
  if (anchor) {
    const k = indexOfLabel(list, anchor);
    if (k < 0) warn(`menu item "${spec.label}": no item "${anchor}" in ${spec.path.join(' > ')}, so it goes at the end.`);
    else if (spec.after) { at = k + 1; while (at < list.length && list[at]?._after === norm(anchor)) at++; item._after = norm(anchor); }
    else at = k;
  }
  const add = [item];
  if (spec.separator === true || spec.separator === 'before') { if (at > 0 && list[at - 1] !== SEP) add.unshift(SEP); }
  if (spec.separator === 'after' && list[at] !== SEP) add.push(SEP);
  list.splice(at, 0, ...add);
}
function withItems(items, specs, depth, toItem) {
  if (typeof items === 'function') { const base = items; return async () => insertAll(await base(), specs, depth, toItem); }
  return insertAll(items || [], specs, depth, toItem);
}
function insertAll(items, specs, depth, toItem) {
  const list = items.slice(), deeper = new Map();
  for (const s of specs) {
    if (s.path.length > depth) { const seg = s.path[depth]; if (!deeper.has(seg)) deeper.set(seg, []); deeper.get(seg).push(s); continue; }
    placeItem(list, toItem(s), s);
  }
  for (const [seg, group] of deeper) {
    let k = indexOfLabel(list, seg);
    if (k < 0) { list.push({ label: seg, sub: [] }); k = list.length - 1; }
    list[k] = { ...list[k], sub: withItems(list[k].sub || [], group, depth + 1, toItem) };
  }
  return list;
}

/* ===================== the registry of one Paint window ===================== */
export class Ext {
  constructor(app, features = []) {
    this.app = app;
    this.toolSpecs = []; this.toolOpts = []; this.menuSpecs = []; this.panelSpecs = []; this.filterSpecs = []; this.formatSpecs = [];
    this.commandSpecs = new Map(); this.shortcutSpecs = []; this.layerTypes = new Map(); this.listeners = new Map();
    this.queues = new Map(); this.styles = new Set(); this.features = []; this.saveTransforms = []; this.pictureDataSpecs = [];
    this.drawers = new WeakMap(); this.hooks = new WeakMap(); this.hooked = new Set(); // paint.drawOnLayer: layer -> [fn], layer -> its view hook
    for (const f of features) this.add(f);
  }
  // Runs a feature's setup(); what it registers is kept only when setup() finishes.
  add(feature) {
    if (this.features.some(x => x.feature.id === feature.id)) { warn(`feature "${feature.id}" is listed twice; the second one is left out.`); return false; }
    const stage = { tools: [], toolOpts: [], menus: [], panels: [], filters: [], formats: [], commands: [], shortcuts: [], layerTypes: [], listeners: [], saveTransforms: [], flattenHooks: [], pictureData: [] };
    const api = new PaintApi(this, feature, stage);
    try {
      const r = feature.setup(api);
      if (r && typeof r.then === 'function') throw devError('setup() must finish at once (load heavy parts later, when they are first used)');
    } catch (e) { warn(`feature "${feature.id}" could not start; Paint goes on without it.`, e); return false; }
    finally { api._stage = null; }
    const dup = (list, key, have) => list.filter(s => { if (have(s[key])) { warn(`feature "${feature.id}": "${s[key]}" is already taken; left out.`); return false; } return true; });
    this.toolSpecs.push(...dup(stage.tools, 'id', id => this.toolSpecs.some(t => t.id === id)));
    this.filterSpecs.push(...dup(stage.filters, 'id', id => this.filterSpecs.some(t => t.id === id)));
    this.panelSpecs.push(...dup(stage.panels, 'id', id => this.panelSpecs.some(t => t.id === id)));
    const formats = dup(stage.formats, 'id', id => this.formatSpecs.some(t => t.id === id));
    for (const f of formats) for (const e of f.ext) for (const k of ['open', 'save']) { // two features for one type: the first one listed in features.mjs keeps it
      const first = f[k] && this.formatSpec(e, k);
      if (first) warn(`feature "${feature.id}": "${first.feature}" already ${k === 'open' ? 'opens' : 'saves'} .${e} files and keeps doing so (the first one listed wins). To change what is saved, use paint.addSaveTransform().`);
    }
    this.formatSpecs.push(...formats);
    this.saveTransforms.push(...stage.saveTransforms);
    this.pictureDataSpecs.push(...dup(stage.pictureData, 'id', id => this.pictureDataSpecs.some(t => t.id === id)));
    for (const f of stage.flattenHooks) this.listen('close', addFlattenHook(f.fn)); // (taken away when Paint closes)
    for (const c of dup(stage.commands, 'id', id => this.commandSpecs.has(id))) this.commandSpecs.set(c.id, c);
    for (const t of stage.layerTypes) { if (this.layerTypes.has(t.type)) warn(`layer type "${t.type}" is already taken; left out.`); else this.layerTypes.set(t.type, t); }
    this.toolOpts.push(...stage.toolOpts); this.menuSpecs.push(...stage.menus); this.shortcutSpecs.push(...stage.shortcuts);
    for (const [name, fn] of stage.listeners) this.listen(name, fn);
    this.features.push({ feature, api });
    if (stage.tools.length) safe(() => this.app.shell?.syncTools?.()); // a feature added while Paint is open: its tools join the toolbox
    return true;
  }
  listen(name, fn) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(fn); return () => this.listeners.get(name)?.delete(fn); }
  // Core code tells features what happened: 'doc', 'history', 'view', 'tool', 'selection', 'command', 'effect', 'close'.
  emit(name, data) {
    if (name === 'doc' || name === 'history') safe(() => this.syncDrawers());
    for (const fn of this.listeners.get(name) || []) { try { fn(data); } catch (e) { warn(`a "${name}" handler failed`, e); } }
  }

  /* ----- screen drawing of layers (paint.drawOnLayer) ----- */
  // The functions are kept per layer object (they go when the layer goes); the view gets one hook per layer while the layer is in
  // the open picture, so layers taken away by undo or another document come back with their drawing.
  addDrawer(layer, fn) {
    const list = this.drawers.get(layer) || [];
    const remove = () => { const rest = (this.drawers.get(layer) || []).filter(f => f !== fn); if (rest.length) this.drawers.set(layer, rest); else this.drawers.delete(layer); this.syncDrawers(); this.app.view?.invalidate?.(); };
    if (list.includes(fn)) return remove;
    this.drawers.set(layer, [...list, fn]); this.syncDrawers(); this.app.view?.invalidate?.();
    return remove;
  }
  syncDrawers() {
    const v = this.app.view; if (!v?.extras) return;
    const inDoc = new Set(this.app.doc?.layers || []);
    const unhook = l => { const f = this.hooks.get(l), rest = (v.extras.get(l) || []).filter(x => x !== f); if (rest.length) v.extras.set(l, rest); else v.extras.delete(l); this.hooked.delete(l); };
    for (const l of [...this.hooked]) if (!inDoc.has(l) || !this.drawers.has(l)) unhook(l);
    for (const l of inDoc) {
      if (!this.drawers.has(l)) continue;
      let f = this.hooks.get(l);
      if (!f) {
        const failed = new Set();
        f = (ctx, view) => {
          const info = { zoom: view.zoom, dpr: view.dpr, layer: l, editing: view.hideLayer === l, styled: !!view.app?.hasStyles?.(l) };
          for (const fn of this.drawers.get(l) || []) { if (failed.has(fn)) continue; ctx.save(); try { fn(ctx, info); } catch (e) { failed.add(fn); warn('a layer drawing failed; it is left out', e); } ctx.restore(); }
        };
        this.hooks.set(l, f);
      }
      const list = v.extras.get(l) || [];
      if (!list.includes(f)) v.extras.set(l, [...list, f]);
      this.hooked.add(l);
    }
  }

  /* ----- tools ----- */
  tool(id) { return this.toolSpecs.find(t => t.id === id) || null; }
  // The toolbox: built-in rows [id, icon, key] with the features' tools put in their places.
  toolbox(base) {
    const out = base.slice();
    for (const t of this.toolSpecs) {
      const row = [t.id, t.icon, t.key];
      const k = t.after ? out.findIndex(r => r[0] === t.after) : t.before ? out.findIndex(r => r[0] === t.before) : -1;
      if (k < 0) out.push(row); else out.splice(t.after ? k + 1 : k, 0, row);
    }
    return out;
  }
  makeTool(id) {
    const t = this.tool(id); if (!t) return null;
    const inst = t.create(t.api);
    if (!inst || typeof inst !== 'object') throw devError(`tool "${id}": create() must return an object`);
    const app = this.app;
    return new Proxy(inst, { get(o, k) { const v = o[k]; if (typeof v !== 'function') return v; return (...a) => { const r = v.apply(o, a); if (r && typeof r.then === 'function') r.catch(e => app.fail(e)); return r; }; } });
  }
  // Elements for the options bar of tool id: the tool's own options, then options other features add to it.
  options(id) {
    const out = [], t = this.tool(id);
    const run = (fn, api) => { const r = safe(() => fn(api.ui, api), []); if (Array.isArray(r)) out.push(...r.filter(Boolean)); else if (r) out.push(r); };
    if (t?.options) run(t.options, t.api);
    for (const o of this.toolOpts) if (o.ids.includes(id)) run(o.build, o.api);
    return out;
  }

  /* ----- menus and keys ----- */
  menus(base) {
    const out = base.map(([name, items]) => [name, items]), tops = new Map();
    for (const s of this.menuSpecs) { const top = s.path[0]; if (!tops.has(top)) tops.set(top, []); tops.get(top).push(s); }
    for (const [top, specs] of tops) {
      let entry = out.find(([n]) => n === top);
      if (!entry) { entry = [top, []]; const help = out.findIndex(([n]) => n === 'Help'); out.splice(help < 0 ? out.length : help, 0, entry); }
      entry[1] = withItems(entry[1], specs, 1, s => this.menuItem(s));
    }
    return out;
  }
  menuItem(s) {
    const api = s.api, it = { label: s.label, key: s.key ? keyLabel(parseKey(s.key)) : '', _ext: s.feature };
    if (s.sub) {
      const conv = list => list.map(x => x === SEP ? SEP : this.menuItem({ ...x, api, feature: s.feature, path: [...s.path, s.label] }));
      it.sub = typeof s.sub === 'function' ? async () => conv(await s.sub(api)) : conv(s.sub);
    } else it.run = () => s.run(api);
    if (s.enabled) it.disabled = () => !safe(() => s.enabled(api), false);
    if (s.checked) it.checked = () => !!safe(() => s.checked(api), false);
    return it;
  }
  bindings() {
    const out = [];
    for (const t of this.toolSpecs) if (t.key) out.push({ combo: parseKey(t.key), run: () => this.app.setTool(t.id), label: t.name, override: false });
    for (const s of this.menuSpecs) if (s.key && s.run) out.push({ combo: parseKey(s.key), run: () => s.run(s.api), enabled: s.enabled ? () => s.enabled(s.api) : null, label: [...s.path, s.label].join(' > '), override: false });
    for (const c of this.commandSpecs.values()) if (c.key) out.push({ combo: parseKey(c.key), run: () => c.run(c.api), enabled: c.enabled ? () => c.enabled(c.api) : null, label: c.name, override: false });
    for (const k of this.shortcutSpecs) out.push(k);
    return out;
  }
  // A key press: true when a feature's shortcut took it. override: the shortcuts that come before Paint's own (custom keys).
  key(e, override = false) {
    const k = eventKey(e);
    for (const b of this.bindings()) {
      if (!!b.override !== override || !sameKey(b.combo, k)) continue;
      if (b.enabled && !safe(() => b.enabled(), false)) continue;
      Promise.resolve().then(() => b.run()).catch(err => this.app.fail(err));
      return true;
    }
    return false;
  }
  shortcutRows() { return this.bindings().filter(b => b.combo && b.label).map(b => [keyLabel(b.combo), b.label]); }
  // A shortcut written next to an item of the window's menus (e.g. Ctrl+Alt+C): runs that item; true when one matched.
  // Menus that are made when they open (Effects, Adjustments) are not searched.
  menuKey(e) {
    const k = eventKey(e);
    const walk = items => {
      if (!Array.isArray(items)) return null;
      for (const it of items) { if (!it || it === SEP) continue; const r = it.sub ? walk(it.sub) : it.key && it.run && sameKey(parseKey(it.key), k) ? it : null; if (r) return r; }
      return null;
    };
    for (const [, items] of this.app.shell?.menus || []) {
      const it = walk(items); if (!it) continue;
      if (!safe(() => it.disabled?.(), false)) Promise.resolve().then(() => it.run()).catch(err => this.app.fail(err));
      return true;
    }
    return false;
  }

  /* ----- panels ----- */
  panels() { return this.panelSpecs.map(p => ({ id: p.id, name: p.name, after: p.after })); }
  renderPanel(id) {
    const p = this.panelSpecs.find(x => x.id === id);
    const el = p ? safe(() => p.render(p.api), null) : null;
    return el || h('p', { class: 'pt-hint', textContent: 'This panel could not be shown.' });
  }

  /* ----- filters and adjustments ----- */
  // Effect entries for the effects list (menus, gallery, search, repeat, fade, live preview). base: the built-in list.
  effects(base = []) {
    const taken = new Set(base.map(e => e.id));
    return this.filterSpecs.filter(s => { if (s.hidden) return false; if (!taken.has(s.id)) return true; if (!s.warned) { s.warned = true; warn(`filter "${s.id}" has the id of a built-in effect; left out.`); } return false; })
      .map(s => ({ id: s.id, name: s.name, group: s.group, params: s.params, preview: s.preview, ...(s.sizeChange ? { sizeChange: true } : {}), source: 'ext', margin: s.margin ? params => s.margin(params) : null, feature: s.feature }));
  }
  filter(id) { return this.filterSpecs.find(s => s.id === id) || null; }
  // Runs a feature's filter on img (img stays as it is); the selection mask is mixed in here, not by the filter.
  async runFilter(e, img, params, { mask = null, signal, onProgress } = {}) {
    const s = this.filter(e.id); if (!s) throw friendly('This effect is not available.');
    if (signal?.aborted) throw abortError();
    const fx = this.app.fxModule || await loadFx(); // the filter library's normalize(): defaults filled in, numbers kept in their limits
    const meta = { params: (s.params || []).map(d => d.type === 'choice' ? { ...d, choices: (d.choices || []).map(c => Array.isArray(c) ? c[0] : c) } : d) };
    const p = fx?.normalize ? fx.normalize(meta, params) : { ...Object.fromEntries(meta.params.map(d => [d.key, d.default])), ...params };
    let out = await s.apply(img, p, { signal, onProgress: onProgress || (() => {}), paint: s.api });
    if (signal?.aborted) throw abortError();
    if (!out || !(out.width >= 1) || !(out.data?.length >= out.width * out.height * 4)) throw devError(`filter "${s.id}" returned no picture`);
    if (out === img || out.data === img.data) out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    return mask && !s.sizeChange && out.width === img.width && out.height === img.height ? blendByMask(img, out, mask) : out;
  }

  /* ----- file formats ----- */
  // The feature format spec for file extension ext that can do what ('open' or 'save'), or null. When two features claim a
  // type, the first one listed in features.mjs wins: for opening, for saving and for its row in Save as alike.
  formatSpec(ext, what) {
    const e = String(ext || '').toLowerCase().replace(/^\./, '');
    return this.formatSpecs.find(f => f.ext.includes(e) && typeof f[what] === 'function') || null;
  }
  // { spec, open(file) } or { spec, save(options) } for file extension ext, or null.
  format(ext, what) {
    const s = this.formatSpec(ext, what);
    if (!s) return null;
    return what === 'open' ? { spec: s, open: file => s.open(file, s.api) } : { spec: s, save: o => s.save(s.api, o) };
  }
  // ['.tga', '.pdf', ...]: extensions the features can open
  openExtensions() { return [...new Set(this.formatSpecs.filter(f => f.open).flatMap(f => f.ext))].map(e => '.' + e); }
  // Save types: built-in rows [ext, name, mime] with the features' types (one that has a built-in's extension takes its place).
  saveFormats(base) {
    const out = base.map(r => r.slice());
    for (const f of this.formatSpecs.filter(x => x.save)) {
      if (this.formatSpec(f.ext[0], 'save') !== f) continue; // another feature that came first saves this type (as in format())
      const row = [f.ext[0], f.name, f.mime || 'application/octet-stream', { layered: !!f.layered, quality: !!f.quality, feature: f.feature }];
      const k = out.findIndex(r => r[0] === f.ext[0]);
      if (k >= 0) out[k] = row; else out.push(row);
    }
    return out;
  }

  /* ----- commands, layer types, workers ----- */
  async run(id, args) {
    const c = this.commandSpecs.get(id);
    if (!c) throw friendly('This command is not available.');
    if (c.enabled && !safe(() => c.enabled(c.api), false)) return undefined;
    this.emit('command', { id, args });
    return c.run(c.api, args);
  }
  commands() { return [...this.commandSpecs.values()].map(c => ({ id: c.id, name: c.name, key: c.key ? keyLabel(parseKey(c.key)) : '', feature: c.feature })); }
  layerType(type) { return this.layerTypes.get(type) || null; }
  queue(url) {
    const k = String(url);
    if (!this.queues.has(k)) this.queues.set(k, new WorkerQueue(() => typeof Worker === 'undefined' ? null : new Worker(url, { type: 'module' })));
    return this.queues.get(k);
  }
  // Every menu command, flattened: [{ path: ['Image', 'Rotate 90° right'], label, key, run, enabled() }] (for shortcuts, actions, scripts).
  async allMenuItems() {
    const out = [], walk = async (items, path) => {
      if (typeof items === 'function') { try { items = await items(); } catch { return; } }
      for (const it of items || []) {
        if (!it || it === SEP) continue;
        if (it.sub) await walk(it.sub, [...path, it.label]);
        else if (it.run) out.push({ path: [...path, it.label], label: it.label, key: it.key || '', run: it.run, enabled: () => !safe(() => it.disabled?.(), false) });
      }
    };
    for (const [name, items] of this.app.shell?.menus || []) await walk(items, [name]);
    return out;
  }
}

/* ===================== the feature API (`paint` in feature code) ===================== */
export class PaintApi {
  constructor(ext, feature, stage) {
    this._ext = ext; this._app = ext.app; this._stage = stage;
    this.id = feature.id; this.feature = feature;
    this.settings = new Settings(feature.id);
    this.ui = makeUi(this);
  }
  /** The Paint App itself: internal and may change. Use it only to read something the API does not offer yet. */
  get app() { return this._app; }
  _reg(kind, spec) {
    if (!this._stage) throw devError(`register ${kind} inside setup() (feature "${this.id}")`);
    return this._stage[kind].push({ ...spec, api: this, feature: this.id });
  }
  _needStep(what) { if (!this._app.history.active) throw devError(`${what}() needs an open step: use paint.step() or paint.beginStep()`); }

  /* ---------- registering (inside setup) ---------- */
  // { id, name, icon, key?, cursor?, after?/before? (a tool id), group? (a toolbox group id, e.g. 'eraser'), create(paint) -> tool,
  // options?(ui, paint) -> [elements] }. A tool with a group goes into that group's slot of the toolbox (its flyout).
  addTool(spec) {
    if (!spec?.id || typeof spec.create !== 'function') throw devError('addTool needs an id and create()');
    if (spec.group != null && (typeof spec.group !== 'string' || !/^[a-z][a-z0-9-]*$/.test(spec.group))) throw devError(`addTool "${spec.id}": group must be a group id like 'eraser'`);
    this._reg('tools', { name: spec.id, icon: '•', key: '', ...spec });
  }
  // Adds controls to the options bar of tools (built-in or a feature's): build(ui, paint) -> [elements]
  addToolOptions(ids, build) { this._reg('toolOpts', { ids: [].concat(ids), build }); }
  // { menu: 'Image' | 'Edit/Transform' | a new menu, label, run(paint), after?/before? (a label), separator?, key?, enabled?(paint), checked?(paint), sub? }
  addMenuItem(spec) {
    if (!spec?.menu || !spec.label || (typeof spec.run !== 'function' && !spec.sub)) throw devError('addMenuItem needs menu, label and run() (or sub)');
    this._reg('menus', { ...spec, path: String(spec.menu).split('/').map(s => s.trim()).filter(Boolean) });
  }
  // A keyboard shortcut. override: true puts it before Paint's own keys (only for a custom-shortcuts feature).
  addShortcut(key, run, { label = '', override = false, enabled = null } = {}) { const combo = parseKey(key); if (!combo) throw devError('addShortcut: "' + key + '" is not a key'); this._reg('shortcuts', { combo, run: () => run(this), label, override, enabled: enabled ? () => enabled(this) : null }); }
  // A tab in the Advanced panels: { id, name, render(paint) -> element } (rendered again whenever the panels refresh)
  addPanel(spec) { if (!spec?.id || typeof spec.render !== 'function') throw devError('addPanel needs an id and render()'); this._reg('panels', { name: spec.id, ...spec }); }
  // { id, name, group, params, apply(img, params, { signal, onProgress, paint }) -> img (or a Promise), preview?, sizeChange?, margin?(params) }
  addFilter(spec) {
    if (!spec?.id || !spec.name || typeof spec.apply !== 'function') throw devError('addFilter needs an id, a name and apply()');
    this._reg('filters', { group: 'Other', params: [], preview: true, ...spec });
  }
  addAdjustment(spec) { this.addFilter({ ...spec, group: 'Adjust' }); }
  // { id, name, ext: ['tga'], mime, open?(file, paint) -> { doc } | { img } | null, save?(paint, { quality, canvas }) -> { blob, notes?, ext? }, layered?, quality? }
  addFormat(spec) {
    if (!spec?.id || !spec.name || !spec.ext || (!spec.open && !spec.save)) throw devError('addFormat needs an id, a name, ext and open() or save()');
    this._reg('formats', { ...spec, ext: [].concat(spec.ext).map(e => String(e).toLowerCase().replace(/^\./, '')) });
  }
  // fn(doc, { ext, layered, source(copy), note(text) }): changes the copy of the picture that every layered writer gets
  // (paint.docForSaving: PSD, ORA, XCF, SVG, ...), for example to turn a feature's layers into the pixels they show.
  // Keep one copy per layer, in order (writers pair copies with layers by index): replace doc.layers[i] or change it.
  // source(copy) is the picture's layer it was copied from; a copy whose ext.type is still set is one no transform turned
  // into pixels. note(text): one plain sentence for the person, shown with "Saved". May be async.
  addSaveTransform(fn) { if (typeof fn !== 'function') throw devError('addSaveTransform needs a function'); this._reg('saveTransforms', { fn }); }
  // fn(doc, rect, { layers, background }) -> { width, height, data } or null: the flattened picture where Paint's own flatten
  // cannot draw a feature's layers (colour picker and bucket with All layers, magic wand, Trim, ...); null: flattened as usual
  addFlattenHook(fn) { if (typeof fn !== 'function') throw devError('addFlattenHook needs a function'); this._reg('flattenHooks', { fn }); }
  // Data a feature keeps for a picture outside the picture itself (in a WeakMap, say), so copies that keep everything (crash
  // recovery) carry it too: { id, get(doc) -> a value structuredClone can copy, or undefined; set(doc, value) }.
  addPictureData(spec) { if (!spec?.id || typeof spec.get !== 'function' || typeof spec.set !== 'function') throw devError('addPictureData needs an id, get() and set()'); this._reg('pictureData', spec); }
  // { id, name, run(paint, args), key?, enabled?(paint) }: callable by id (menus, shortcuts, actions, scripts)
  addCommand(spec) { if (!spec?.id || typeof spec.run !== 'function') throw devError('addCommand needs an id and run()'); this._reg('commands', { name: spec.id, ...spec }); }
  // Layers whose layer.ext.type is this type are drawn by draw(ctx, layer, matrix, scratch, view) on screen and in saved files.
  // pixels: false (no pixels to paint on or filter; note: the message then), mark: text after the name in the Layers panel,
  // thumb(canvas, layer, paint): its own thumbnail, edit(layer, paint): double-click on the thumbnail (see the guide)
  addLayerType(spec) { if (!spec?.type || typeof spec.draw !== 'function') throw devError('addLayerType needs a type and draw()'); this._reg('layerTypes', spec); }
  // Events: 'doc' (another picture), 'history' (any change, undo, redo), 'view' (zoom or scroll), 'tool', 'selection',
  // 'command' (a menu item or command ran), 'effect' ({ id, name, params } after an effect was applied), 'close'
  on(name, fn) { if (this._stage) { this._stage.listeners.push([name, fn]); return () => this._ext.listeners.get(name)?.delete(fn); } return this._ext.listen(name, fn); }
  // A style sheet for this feature (its own file, ?v=0)
  addStyle(url) { if (typeof document === 'undefined') return; const href = String(url); if (this._ext.styles.has(href)) return; this._ext.styles.add(href); document.head.append(h('link', { rel: 'stylesheet', href })); }

  /* ---------- the document ---------- */
  get doc() { return this._app.doc; }
  get layers() { return this._app.doc.layers; }
  get layer() { return this._app.layer; }
  get activeIndex() { return this._app.active; }
  setActive(i) { this._app.setActive(i); }
  createLayer(width, height, opts) { return createLayer(width, height, opts); }
  // A copy of rectangle r (document pixels) of a layer; outside the layer it is transparent.
  read(layer, r = layerRect(layer)) { return readRegion(layer, r); }
  // The visible layers composed from their pixels (or opts.layers), on transparent or on opts.background [r, g, b, a]. Fast and
  // works without a page; layer styles and feature layer types are left out (renderImage has them).
  composite(r = { x: 0, y: 0, w: this.doc.width, h: this.doc.height }, opts) { return flattenRegion(this.doc, r, opts); }
  // The picture exactly as it is shown and saved (blend modes, masks, styles, feature layer types), as a canvas: page only.
  renderCanvas(r = { x: 0, y: 0, w: this.doc.width, h: this.doc.height }, { scale = 1, background = null, layers = this.doc.layers } = {}) { return drawComposite(this._app.view, layers, r, { scale, background }); }
  renderImage(r, opts) { const c = this.renderCanvas(r, opts), d = c.getContext('2d').getImageData(0, 0, c.width, c.height); c.width = 0; return { width: d.width, height: d.height, data: d.data }; }
  contentBounds(layer) { return contentBounds(layer); }
  // Writes img at x, y into a layer (inside a step): the layer grows when needed, the old pixels go into the undo step,
  // a layer with locked transparency keeps its alpha. To keep the selection, mix first with limitToSelection().
  write(layer, img, x = 0, y = 0) {
    const app = this._app; this._needStep('write');
    if (layer.locked || layer.lockPixels) throw friendly('This layer is locked. Unlock it in the Layers panel (Advanced) to change it.');
    const r = { x: Math.round(x), y: Math.round(y), w: img.width, h: img.height };
    if (!contains(layerRect(layer), r)) { app.history.saveStructure(); growLayer(layer, r); }
    app.history.touch(layer, r);
    if (layer.lockAlpha) { const old = readRegion(layer, r); img = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }; for (let k = 3; k < img.data.length; k += 4) img.data[k] = old.data[k]; }
    writeRegion(layer, img, r.x, r.y);
    app.view?.invalidate(layer, r);
  }
  // Replaces a layer's whole picture (another size is fine) and moves it to x, y (inside a step).
  setPixels(layer, img, x = layer.x, y = layer.y) {
    this._needStep('setPixels');
    if (layer.locked || layer.lockPixels) throw friendly('This layer is locked. Unlock it in the Layers panel (Advanced) to change it.');
    this._app.history.saveStructure();
    Object.assign(layer, { x: Math.round(x), y: Math.round(y), width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
    this._app.view?.invalidateAll();
  }
  // Mixes after into before where the selection is (soft edges included); without a selection it is after. Same size as r.
  limitToSelection(r, before, after) { const m = this._app.sel ? this.selectionIn(r) : null; if (!m) return after; const out = { width: after.width, height: after.height, data: new Uint8ClampedArray(after.data) }; return blendByMask(before, out, m); }
  // Adds a layer above the active one (its own undo step, or part of the open one) and makes it active.
  addLayer(layer, { name } = {}) { if (name) layer.name = name; this._app.addLayer(layer, null, name || 'New layer'); return layer; }
  removeLayer(layer) {
    const app = this._app, i = app.doc.layers.indexOf(layer); if (i < 0) return;
    const own = !app.history.active; if (own) app.beginStep('Delete layer', false);
    app.history.saveStructure(); app.doc.layers.splice(i, 1);
    if (!app.doc.layers.length) app.doc.layers.push(createLayer(app.doc.width, app.doc.height, { name: 'Background' }));
    app.fixActive(); if (own) app.endStep(); app.view?.invalidateAll(); app.onLayers?.();
  }
  // Changes layer settings (name, opacity, visible, blend, ext, ...) as one undo step (or part of the open one).
  setLayer(layer, props, name = 'Layer properties') {
    const app = this._app, own = !app.history.active; if (own) app.beginStep(name, false);
    app.history.saveStructure(); Object.assign(layer, props);
    if (own) app.endStep(); app.view?.invalidateAll(); app.onLayers?.();
  }
  // Feature data kept on a layer (saved with undo): read with layerData(layer, key), change with setLayerData (a new object each time)
  layerData(layer, key) { return layer.ext?.[key]; }
  setLayerData(layer, key, value, name) { this.setLayer(layer, { ext: { ...(layer.ext || {}), [key]: value } }, name); }
  // Feature data kept with the document (colour mode, snapshots, ...; saved with undo, not in files unless a format writes it)
  docData(key) { return this._app.doc.ext?.[key]; }
  setDocData(key, value, name = 'Change') {
    const app = this._app, own = !app.history.active; if (own) app.beginStep(name, false);
    app.history.saveStructure(); app.doc.ext = { ...(app.doc.ext || {}), [key]: value };
    if (own) app.endStep(); app.refreshPanels?.();
  }
  // Layer masks: { x, y, width, height, data: Uint8Array, background (0 hidden / 255 shown outside the box), enabled }
  mask(layer) { return layer.mask || null; }
  // The layer mask cut to rectangle r (Uint8Array), or null when there is none or it is switched off (it then does not apply).
  // evenIfOff: true gives the bytes of a switched-off mask too (to move, resize or transform the mask with its layer).
  maskIn(layer, r, { evenIfOff = false } = {}) { return maskRegion(layer, r, { evenIfOff }); }
  setMask(layer, mask, name = 'Layer mask') { this.setLayer(layer, { mask }, name); }
  // Bytes (one per pixel of rectangle r) into a layer mask, or into the selection copy target() gives in quick-mask mode,
  // inside a step. (To change the selection otherwise, give setSelection() a new mask.)
  writeMask(mask, bytes, r) {
    this._needStep('writeMask');
    const mx = mask.x || 0, my = mask.y || 0;
    this._app.history.touch(mask.x === undefined ? { x: 0, y: 0, width: mask.width, height: mask.height, data: mask.data } : mask, r);
    const x0 = Math.max(r.x, mx), y0 = Math.max(r.y, my), x1 = Math.min(r.x + r.w, mx + mask.width), y1 = Math.min(r.y + r.h, my + mask.height);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask.data[(y - my) * mask.width + (x - mx)] = bytes[(y - r.y) * r.w + (x - r.x)];
    if (mask === this._app.sel) this._app.view?.selChanged(); else this._app.view?.invalidate(mask, r);
  }
  // Where painting goes now: { kind: 'layer' | 'mask' | 'selection', target } (quick mask and "paint on the mask" included), or
  // null (with a note to the person, e.g. the layer is locked or hidden). In quick-mask mode target is a copy of the selection
  // that becomes the selection in the step: call target() before beginStep(name, { selection: true }) or inside a step.
  target() {
    const app = this._app, t = app.paintTarget();
    if (t?.kind === 'selection' && app.history.active && app.pendingSelTarget) { app.history.saveSelection(app.sel); app.sel = app.pendingSelTarget; app.pendingSelTarget = null; }
    return t;
  }
  coverDoc(layer) { this._needStep('coverDoc'); this._app.coverDoc(layer); }
  fitCanvasTo(r) { this._needStep('fitCanvasTo'); return this._app.fitCanvasTo(r); }
  canvasSize(w, hgt, anchor = 'c', background = null) { return this._app.canvasSize(w, hgt, anchor, background); }

  /* ---------- the selection (a soft mask the size of the picture, 0..255) ---------- */
  get selection() { return this._app.sel; }
  selectionBounds() { return this._app.selBounds(); }
  // The selection cut to rectangle r: Uint8Array(r.w * r.h), 0 outside the picture. All 255 when nothing is selected
  // (nothing selected means everything, as for effects): check paint.selection first when that difference matters.
  selectionIn(r) { return this._app.selCut(r); }
  makeMask(width = this.doc.width, height = this.doc.height, fill = 0) { return makeMask(width, height, fill); }
  maskBounds(mask) { return maskBounds(mask, 1); }
  // A new selection (null = none): its own undo step, or part of the open one
  setSelection(mask, name = 'Select') {
    const app = this._app, m = mask && !isEmpty(mask) ? mask : null;
    if (app.history.active) { app.history.saveSelection(app.sel); app.sel = m; app.view?.selChanged(); return; }
    app.setSelection(m, name);
  }
  // Mixes a mask into the selection like the selection tools do: op 'new' | 'add' | 'subtract' | 'intersect' (feather option included)
  applySelection(mask, op = 'new') { this._app.applySelection(mask, op); }

  /* ---------- undo ---------- */
  // Runs fn() as one undo step named name (fn may be async). Unfinished text, shapes and floating pictures are put down
  // first. When fn throws (or the person cancels), every change it made is taken back and the error goes on to the caller.
  async step(name, fn, { selection = false } = {}) {
    const app = this._app;
    await app.commitPending();
    app.working = (app.working || 0) + 1;
    app.beginStep(name, selection);
    try { const r = await fn(); app.endStep(); return r; }
    catch (e) { app.cancelStep(); throw e; }
    finally { app.working--; }
  }
  // For tools: open a step on pointer down, write during the drag, end it on pointer up (cancelStep takes it all back).
  beginStep(name, { selection = false } = {}) { this._app.beginStep(name, selection); }
  endStep() { this._app.endStep(); }
  cancelStep() { this._app.cancelStep(); }
  // Saves rectangle r of a layer or mask for undo before code writes into its data itself (write() does this for you).
  touch(target, r) { this._needStep('touch'); this._app.history.touch(target, r); }
  saveStructure() { this._needStep('saveStructure'); this._app.history.saveStructure(); }
  undo() { return this._app.undo(); }
  redo() { return this._app.redo(); }
  get historyNames() { return this._app.history.names(); }
  get historyIndex() { return this._app.history.index; }

  /* ---------- long work: progress bar, Cancel, workers ---------- */
  // Shows a progress bar with Cancel while work({ signal, progress }) runs; Cancel makes signal abort (throw abortError()).
  async job(title, work, { cancel = true } = {}) {
    const app = this._app, ac = new AbortController();
    const bar = app.progress ? app.progress(title, cancel ? () => ac.abort() : null) : { set() {}, done() {} };
    app.working = (app.working || 0) + 1;
    try { return await work({ signal: ac.signal, progress: v => bar.set(v) }); }
    finally { bar.done(); app.working--; }
  }
  // The shared queue of the worker at url (a new URL of the worker file next to the caller, with its ?v tag); see paint-jobs.mjs for its protocol.
  worker(url) { return this._ext.queue(url); }
  // Runs message in that worker; when no worker can run here, fallback() does the work on the page instead. A worker that
  // answers { error: 'a plain sentence' } makes this throw a friendly error with that sentence (put technical details in
  // { detail }); keepErrors: true returns such answers instead, for callers that read them (a reason to show, a fallback).
  async runInWorker(url, message, { transfer = [], signal = null, progress = null, fallback = null, keepErrors = false } = {}) {
    let r;
    try { r = await this.worker(url).run(message, { transfer, signal, onProgress: progress }); }
    catch (e) { if (e?.fallback && fallback) return fallback(); throw e; }
    if (r?.error && !keepErrors) { if (r.detail) console.warn('[paint] worker:', r.detail); throw Object.assign(friendly(String(r.error)), { result: r }); }
    return r;
  }
  abortError() { return abortError(); }

  /* ---------- dialogs and previews ---------- */
  dialog(title, opts) { return openDialog(this._app, title, opts); }
  // The standard effect window (settings, live preview, OK applies as one undo step) for a filter that is not in the menus.
  filterDialog(spec, initial) {
    const s = { group: 'Other', params: [], preview: true, ...spec, id: spec.id || 'tmp-' + this.id }, ext = this._ext, have = ext.filter(s.id);
    if (have && !have.hidden) throw devError(`filterDialog: "${s.id}" is a registered filter; open it with paint.openFilter() or give another id`);
    ext.filterSpecs = ext.filterSpecs.filter(x => x !== have).concat([{ ...s, api: this, feature: this.id, hidden: true }]);
    return effectDialog(this._app, { id: s.id, name: s.name, group: s.group, params: s.params, preview: s.preview, source: 'ext', ...(s.sizeChange ? { sizeChange: true } : {}) }, initial);
  }
  // Opens any effect of the effects list (built-in or a feature's) by id, with its settings window and live preview.
  async openFilter(id, initial) {
    const e = (await this._app.effectList()).find(x => x.id === id);
    if (!e) throw friendly('This effect is not available.');
    await this._app.commitPending();
    return effectDialog(this._app, e, initial);
  }
  // A picture drawn over a layer (in place of its pixels in rectangle r) until stop(): for previews of the feature's own work.
  preview(layer = this.layer) {
    const v = this._app.view; let rect = null, stopped = false;
    const cv = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    // Clears one screen pixel inside the rectangle and draws the picture over all of it, so no light seam shows where its edges
    // fall between screen pixels. Smoothing as the view draws the layers (below 100%, or a turned picture), and also when
    // a scaled-down preview's pixels come out smaller than screen pixels.
    const fn = ctx => {
      if (!rect || !cv) return;
      const T = ctx.getTransform?.(), ix = T ? 1 / (Math.hypot(T.a, T.b) || 1) : 0, iy = T ? 1 / (Math.hypot(T.c, T.d) || 1) : 0;
      if (rect.w > 2 * ix && rect.h > 2 * iy) ctx.clearRect(rect.x + ix, rect.y + iy, rect.w - 2 * ix, rect.h - 2 * iy);
      ctx.imageSmoothingEnabled ||= v.zoom * rect.w / cv.width < 1;
      ctx.drawImage(cv, rect.x, rect.y, rect.w, rect.h);
    };
    v.extras.set(layer, [...(v.extras.get(layer) || []), fn]);
    return {
      show(img, r = { x: layer.x, y: layer.y, w: img.width, h: img.height }) {
        if (stopped || !cv) return;
        cv.width = img.width; cv.height = img.height;
        cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
        rect = r; v.invalidate();
      },
      hide() { rect = null; v.invalidate(); },
      stop() { if (stopped) return; stopped = true; const list = (v.extras.get(layer) || []).filter(f => f !== fn); if (list.length) v.extras.set(layer, list); else v.extras.delete(layer); v.invalidate(); },
    };
  }
  // fn(ctx, view) draws over the picture in screen space (device pixels; use view.sx / view.sy). Returns a remove function.
  addOverlay(fn) { const v = this._app.view; v.overlays.add(fn); v.drawOverlay(); return () => { v.overlays.delete(fn); v.drawOverlay(); }; }
  // fn(ctx, info) draws a layer's picture on the screen, in picture pixels (ctx is already zoomed and scrolled: draw at the
  // layer's place, e.g. ctx.fillRect(layer.x, layer.y, ...)). It runs after the layer's pixels and before its mask, opacity and
  // blend mode, so it is masked and blended like the layer (clear a part first to draw something in its place). info: { zoom,
  // dpr, layer, editing, styled } (editing: a tool is showing the layer itself, e.g. a shape opened again; styled: the layer has
  // layer styles, drawn from their own picture). Only the screen uses it: files, copies, effects and thumbnails use the pixels.
  // It stays with the layer object (also after undo); returns a remove function.
  drawOnLayer(layer, fn) { if (!layer || typeof fn !== 'function') throw devError('drawOnLayer needs a layer and a function'); return this._ext.addDrawer(layer, fn); }

  /* ---------- the view ---------- */
  // zoom (screen px per picture px), dpr, width / height of the picture area (CSS px), pan, cursor (picture point under the
  // pointer or null), stage (the element); toDoc(clientX, clientY): a pointer event's page position -> picture point;
  // toScreen(x, y): picture point -> CSS px in the picture area; sx(x) / sy(y): picture -> device px on the overlay canvas.
  get view() {
    const app = this._app;
    return this._view ||= {
      get zoom() { return app.view.zoom; }, get dpr() { return app.view.dpr; }, get width() { return app.view.W; }, get height() { return app.view.H; },
      get pan() { return { x: app.view.px, y: app.view.py }; }, get cursor() { return app.view.cursor; }, get stage() { return app.view.stage; },
      toDoc: (cx, cy) => app.view.toDoc(cx, cy), toScreen: (x, y) => app.view.toScreen(x, y), sx: x => app.view.sx(x), sy: y => app.view.sy(y),
      zoomTo: (z, cx, cy) => app.view.zoomTo(z, cx, cy), zoomStep: (d, cx, cy) => app.view.zoomStep(d, cx, cy), panBy: (dx, dy) => app.view.panBy(dx, dy),
      fit: () => app.view.fit(), fitRect: r => app.view.fitRect(r), actual: () => app.view.actual(),
      invalidate: (layer, r) => app.view.invalidate(layer, r), redraw: () => { app.view.invalidateAll(); app.view.invalidate(); }, redrawOverlay: () => app.view.drawOverlay(),
      thumbnail: maxSide => app.view.thumbnail(maxSide),
    };
  }
  // The pointer's look over the picture for now (CSS cursor, e.g. 'nwse-resize'); null goes back to the tool's own cursor.
  setCursor(css) { const st = this._app.view?.stage; if (!st) return; const v = css || this._ext.tool(this._app.toolId)?.cursor; if (v) st.style.setProperty('--pt-cursor', v); else st.style.removeProperty('--pt-cursor'); }

  /* ---------- tools, colours, messages ---------- */
  get tool() { return this._app.toolId; }
  get previousTool() { return this._app.prevTool; }
  setTool(id) { this._app.setTool(id); }
  // The object of the chosen tool: one of Paint's tools (the Text tool's box is the text being typed, the Shape tool's s the
  // shape not yet put down) or a feature tool's object. Paint's tools are internal: check a method before calling it.
  get activeTool() { return this._app._tool || null; }
  // Paint's tool options (the values the options bar shows: 'font', 'textSize', 'shapeSize', 'brush', ...), kept between visits
  option(key, fallback) { const v = this._app.opts?.[key]; return v === undefined ? fallback : v; }
  setOption(key, value) { const a = this._app; if (a.shell) a.setOpt(key, value); else { a.opts[key] = value; a.savePrefs?.(); } }
  // Builds the options bar of the chosen tool again, after something it shows has changed
  refreshOptions() { this._app.shell?.syncOptions?.(true); }
  // The names in the Font list of the Text tool; addFont adds one (a font of this computer, or one loaded with the FontFace API)
  // and returns true when it was new (refreshOptions() then shows it in an open options bar)
  get fonts() { return FONTS.slice(); }
  addFont(name) { const n = String(name ?? '').trim(); if (!n || FONTS.includes(n)) return false; FONTS.push(n); return true; }
  get advanced() { return !!this._app.advanced; }
  color(which = 'fg') { return this._app.colors[which].slice(); }
  setColor(which, rgba) { this._app.setColor(which, rgba); }
  // The colour under document point p (the Sample and All layers options of the colour picker), [r, g, b, a] or null
  sampleColor(p) { return this._app.sampleColor(p); }
  pickColor(p, which = 'fg') { this._app.pickColor(p, which); }
  // A short note in the status bar; kind 'error' shows it in red for longer.
  toast(text, kind) { this._app.status(text, kind); }
  // Shows a plain message for an error (Cancel shows "Stopped."); fallback is the text when the error has none for people.
  fail(err, fallback) { this._app.fail(err, fallback); }
  friendly(message) { return friendly(message); }

  /* ---------- paths (Pen tool) ---------- */
  // [{ name, points: [{ x, y, hx, hy }], closed }] (hx, hy: a smooth point's outgoing handle; the incoming one is its mirror);
  // call pathsChanged() after changing them
  get paths() { return this._app.paths; }
  get currentPath() { return this._app.currentPath; }
  // Makes path the current one (null: none); fine inside pathStep()
  selectPath(path) { this._app.selectPath(path); }
  pathsChanged() { this._app.onPathsChange?.(); this._app.refreshPanels?.(); this._app.view?.drawOverlay(); }
  // Path changes as one undo step (paths stay with undo, redo and whole-picture changes): pathStep(name, fn) runs fn, which
  // changes paint.paths / currentPath, and returns what fn returns; pathStep(name) opens a step for a drag: { end(), cancel() }.
  pathStep(name, fn) {
    const app = this._app;
    if (typeof fn === 'function') return app.pathStep(name, fn);
    app.beginPathStep(name);
    let open = true;
    return { end: () => { if (open) { open = false; app.endPathStep(); } }, cancel: () => { if (open) { open = false; app.cancelPathStep(); } } };
  }
  // A path's inside as a selection mask (width x height, default the picture's size); its sub-paths ([path, ...path.subs])
  // and their outlines as polygons [[[x, y], ...], ...] (tolerance in picture pixels)
  pathMask(path, width = this.doc.width, height = this.doc.height) { return pathMask(path, width, height); }
  subpathsOf(path) { return subpathsOf(path); }
  pathPolygons(path, tolerance) { return pathPolygons(path, tolerance); }
  // Draws paths like the Paths tools do, in an overlay(ctx, view) of a tool or paint.addOverlay: { current (default: the current
  // path), handles: 'all' | 'none' | ..., selected (a Set of 's:k' anchor keys), only (only that path), anchors }
  drawPaths(ctx, opts) { drawPaths(ctx, this._app.view, this._app, opts); }

  /* ---------- the picture: effects, whole-picture changes, history, guides, floating pictures ---------- */
  // Puts down what is still floating or being typed (a pasted picture, a text, a shape) before a change of the feature's own
  commitPending() { return this._app.commitPending(); }
  // Turns the whole picture by deg degrees clockwise (90, 180, -90 exactly; other angles grow the canvas) as one undo step
  rotate(deg, opts) { return this._app.rotateImage(deg, opts); }
  // Every effect and adjustment (Paint's own and the features'): [{ id, name, group, params, source }]
  effectList() { return this._app.effectList(); }
  // Applies effect id to the selection or the active layer as one undo step, without its window: true when done, false
  // when there is no such effect or nothing to change. params: its settings (the defaults for any left out).
  async applyEffect(id, params = {}) {
    const app = this._app, e = (await app.effectList()).find(x => x.id === id); if (!e) return false;
    await app.commitPending();
    return !!(await applyEffect(app, e, params && typeof params === 'object' ? params : {}));
  }
  // Runs effect id on an image (not on the picture) -> a new image, or null when there is no such effect. mask: optional,
  // one byte per pixel of the image, limits it. Library effects may run in a worker; signal cancels.
  async runEffect(id, img, params = {}, { mask = null, signal = null, onProgress = null } = {}) {
    const app = this._app, e = (await app.effectList()).find(x => x.id === id); if (!e) return null;
    return runEffect(app, e, img, params, { mask, signal, onProgress });
  }
  // The same at once, for drawing on screen: (img, params) -> image. null while the list or the effect's code still loads
  // (onReady runs when it is there), for an unknown effect, and for one that only runs asynchronously.
  effectRunner(id, onReady) { const app = this._app, list = effectsNow(app, onReady); const e = list?.find(x => x.id === id); return e ? syncRunner(app, e, onReady) : null; }
  // A number that changes whenever pixels or layers may have changed (a step done, undone, redone or cancelled; another
  // picture), not for a new selection or a path change. The 'pixels' event says so too.
  get pixelsVersion() { return this._app.history?.version ?? 0; }
  // What history step i changed (default: the newest one in effect), or null: { name, layers: [{ layer, mask, rect }],
  // structure, selection }. layers: whose pixels (mask: true for its layer mask) it changed, rect in the layer's own pixels;
  // structure: layers added, removed or set otherwise, the picture's size or the features' data; selection: it changed the selection.
  historyStep(i = this._app.history.index - 1) {
    const H = this._app.history, s = H.steps[i]; if (!s) return null;
    const boxes = new Map();
    for (const t of s.tiles) { const r = { x: t.x, y: t.y, w: t.w, h: t.h }, b = boxes.get(t.buf); boxes.set(t.buf, b ? union(b, r) : r); }
    const owners = [...this.doc.layers.map(l => [l, l]), ...[s.before, s.after].filter(Boolean).flatMap(sn => sn.props.map((p, k) => [p, sn.layers[k]]))];
    const layers = [];
    for (const [buf, rect] of boxes) {
      const hit = owners.find(([o]) => o.data === buf || o.mask?.data === buf);
      if (hit) layers.push({ layer: hit[1], mask: hit[0].data !== buf, rect });
    }
    return { name: s.name, layers, structure: !!s.before, selection: s.selBefore !== undefined && s.selBefore !== s.selAfter };
  }
  // The layers chosen together in the Layers panel (Ctrl+click), bottom to top
  selectedLayers() { return this._app.selectedLayers(); }
  // A plain line in the status bar ('error' shows red); lockedNote(): the one that says the layer is locked
  status(text, kind) { this._app.status(text, kind); }
  lockedNote() { this._app.lockedNote(); }
  // Guides: [{ axis: 'x' | 'y', pos }] in picture pixels ('x': an upright line at x)
  get guides() { return (this._app.view?.guides || []).map(g => ({ axis: g.axis, pos: g.pos })); }
  setGuides(list) { const v = this._app.view; if (!v) return; v.guides = (Array.isArray(list) ? list : []).filter(g => g && (g.axis === 'x' || g.axis === 'y') && Number.isFinite(+g.pos)).map(g => ({ axis: g.axis, pos: +g.pos })); v.drawOverlay?.(); }
  // gridColor (a CSS colour; '' for Paint's own), checkerSize (CSS pixels of a square of the see-through checkerboard, 4..64)
  viewOptions() { const v = this._app.view; return { gridColor: v?.gridColor || '', checkerSize: v?.checkerSize || 8 }; }
  setViewOptions({ gridColor, checkerSize } = {}) {
    const v = this._app.view; if (!v) return;
    if (gridColor !== undefined) { v.gridColor = gridColor ? String(gridColor) : ''; v.drawOverlay?.(); }
    if (checkerSize !== undefined) { const n = Math.max(4, Math.min(64, Math.round(+checkerSize) || 8)); if (n !== (v.checkerSize || 8)) { v.checkerSize = n; v.checker = null; v.invalidateAll?.(); } }
  }
  // A floating picture with handles, as after Paste, in its own undo step (call commitPending() first): the person drags,
  // scales and turns it; Enter or a click outside puts it down on layer (newLayer: true or a name: on a new layer above the
  // active one, made in the same step, with mask as its layer mask), Esc or Undo take it all back.
  // -> { layer, active, commit(), cancel() }
  float(img, { x = 0, y = 0, name = 'Paste', layer = this.layer, newLayer = false, mask = null } = {}) {
    const app = this._app;
    const { f, layer: l } = app.floatOn(img, { x, y, name, layer, newLayer: newLayer ? { name: typeof newLayer === 'string' ? newLayer : 'Layer', mask } : null });
    return { layer: l, get active() { return app.float === f; }, commit: async () => { if (app.float === f) await app.commitFloat(); }, cancel: () => { if (app.float === f) app.cancelFloat(); } };
  }
  // Free-transform handles round a picture that is not drawn into the layer: resolves with { matrix, quad } when the person
  // puts it down (matrix maps the picture's pixels to the document; quad: its four corners after a perspective drag, else
  // null), or null when cancelled (Esc, Undo). It starts at x, y or at matrix / quad; hide: a layer shown empty meanwhile.
  // Nothing is changed: make your own step with the result.
  async transformImage(img, { x = 0, y = 0, matrix = null, quad = null, layer = this.layer, hide = null, name = 'Transform' } = {}) {
    const app = this._app;
    await app.commitPending();
    return new Promise(resolve => { app.floatOn(img, { x, y, name, layer, matrix, quad, hide, claim: resolve }); });
  }
  // { id: value } of every feature's addPictureData for doc (default: the open picture); restorePictureData puts it back
  pictureData(doc = this.doc) { const out = {}; for (const s of this._ext.pictureDataSpecs) { try { const v = s.get(doc); if (v !== undefined) out[s.id] = v; } catch (e) { warn(`picture data "${s.id}" could not be read`, e); } } return out; }
  restorePictureData(data, doc = this.doc) { if (!data) return; for (const s of this._ext.pictureDataSpecs) if (Object.prototype.hasOwnProperty.call(data, s.id)) { try { s.set(doc, data[s.id]); } catch (e) { warn(`picture data "${s.id}" could not be put back`, e); } } }

  /* ---------- files and documents ---------- */
  get files() {
    const app = this._app;
    return this._files ||= {
      // The browser's file window: one File (null when cancelled), or with multiple: true an array (empty when cancelled)
      pick: (accept, multiple = false) => app.pickFile(accept, !!multiple),
      // { doc } | { img } | null (cancelled); builtin: true skips feature formats (a format can call Paint's own reader)
      decode: async (file, o) => (await import('../paint-files.mjs?v=6e038783')).decodeFile(app, file, o),
      // { blob, notes, ext? } of the whole picture (or canvas); builtin: true skips feature formats
      encode: async (ext, o) => (await import('../paint-files.mjs?v=6e038783')).encode(app, ext, o),
      // Saves a blob through the browser's save window or as a download: { name, where } or null when cancelled
      save: async (blob, name, ext) => (await import('../paint-files.mjs?v=6e038783')).writeFile(app, blob, name, ext, null),
      maxPixels: async () => (await import('../paint-files.mjs?v=6e038783')).maxPixels(),
      // Asks before opening a smaller copy of a very big picture: { w, h, k } or null
      offerSmaller: async (W, H) => (await import('../paint-files.mjs?v=6e038783')).offerSmaller(app, W, H),
      // A picture's size from its first bytes (PNG, JPEG, GIF, BMP, WebP, PSD) without decoding: { w, h } or null
      sniffSize: bytes => sniffSize(bytes),
      sniffFile: file => sniffFile(file),
    };
  }
  get fileName() { return this._app.fileName; }
  // The open pictures (more than one with the tabs feature): list() -> [{ id, name, active, dirty, width, height, layers }],
  // active (its id), tabs (true: pictures open side by side, so a new one does not replace the open one), get(id),
  // switch(id), close(id, { discard }) (asks about unsaved changes unless discard; false when cancelled), open(file?)
  // (as File > Open), onChange(fn) -> off.
  get documents() {
    const app = this._app, P = () => app.docsProvider || null;
    const one = () => [{ id: 1, active: true, name: app.fileName, dirty: !!app.dirty, width: app.doc.width, height: app.doc.height, layers: app.doc.layers.length }];
    const list = () => P() ? P().list() : one();
    return this._documents ||= {
      list, get: id => list().find(i => i.id === id) || null,
      get active() { return P() ? P().active : 1; },
      get tabs() { return !!P()?.tabsOn(); },
      switch: async id => P() ? P().switchTo(id) : id === 1,
      close: async (id, { discard = false } = {}) => P() ? (discard ? P().drop(id) : P().close(id)) : false,
      open: async file => { if (file) await app.openFile(file); else await app.open(); },
      onChange: fn => P() ? P().onChange(fn) : () => {},
    };
  }
  // Opens doc ({ width, height, resolution, layers }) as a picture, like Open: in a new tab when Paint has tabs, else in place of
  // the open picture (keep that first with documentState()). newTab: true always gives it a tab of its own (null without
  // tabs). changed: true marks it as having unsaved changes (a recovered picture). -> its id, or null.
  addDocument(doc, name, { newTab = false, changed = false } = {}) {
    const app = this._app, P = app.docsProvider || null;
    let id;
    if (newTab) { if (!P) return null; id = P.addTemp(doc, name); } else { app.openDoc(doc, name); id = P ? P.active : 1; }
    if (changed) { app.savedStep = { changed: true }; app.shell?.sync(); }
    return id;
  }
  // The feature that keeps several pictures (tabs) gives Paint its list: { list(), active, tabsOn(), switchTo(id), close(id),
  // drop(id), addTemp(doc, name) -> id, onChange(fn) -> off } (paint.documents and addDocument use it)
  provideDocuments(impl) { this._app.docsProvider = impl || null; this._documents = null; }
  // A copy of the picture for a layered file: layer styles drawn into the pixels, masks covering their layer, then the
  // features' save transforms (addSaveTransform). -> { width, height, resolution, layers, notes }. ext: the type written.
  docForSaving({ ext = '', layered = true } = {}) { return this._app.docForSaving({ ext, layered }); }
  // A feature that keeps a picture somewhere else (a smart object's contents) claims File > Save, Ctrl+S and the Save of a
  // close question for that document: fn() -> true when it was saved. setSaveHandler(doc, null) gives Save back.
  setSaveHandler(doc, fn) { this._app.setSaveHandler(doc, fn); }
  openDocument(doc, name) { this._app.openDoc(doc, name); }
  // Several documents: the state of the open picture (document, history, selection, file, view) and switching to another one
  documentState() { return this._app.docState(); }
  switchDocument(state) { return this._app.setDocState(state); }

  /* ---------- window, commands, menus ---------- */
  get root() { return this._app.shell?.root || null; }
  // An empty place in the window for a feature's own bar: 'top' (above the picture) or 'status' (in the status bar)
  slot(name) { return this._app.shell?.slot?.(name) || null; }
  runCommand(id, args) { return this._ext.run(id, args); }
  commands() { return this._ext.commands(); }
  menuItems() { return this._ext.allMenuItems(); }
}

// Controls for the options bar and dialogs, bound to the feature's settings (key) or to one of Paint's options (opt).
function makeUi(api) {
  const app = api._app;
  const read = o => o.opt ? (app.opts?.[o.opt] ?? o.default) : api.settings.get(o.key, o.default);
  const write = (o, v) => { if (o.opt) { app.opts[o.opt] = v; app.savePrefs?.(); } else if (o.key) api.settings.set(o.key, v); safe(() => o.onChange?.(v)); app.view?.drawOverlay?.(); };
  const label = (text, el) => h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: text }), el);
  return {
    h,
    get: o => read(o),
    number(o) { const f = numberField({ label: o.label, min: o.min, max: o.max, step: o.step ?? 1, value: read(o), unit: o.unit || '', slider: o.slider !== false, onInput: v => write(o, v) }); f.classList.add('pt-opt'); return f; },
    choice(o) {
      const s = h('select', { 'aria-label': o.label }, o.choices.map(([v, n]) => h('option', { value: String(v), textContent: n })));
      s.value = String(read(o)); s.addEventListener('change', () => { const c = o.choices.find(([v]) => String(v) === s.value); write(o, c ? c[0] : s.value); });
      return label(o.label, s);
    },
    check(o) { const c = h('input', { type: 'checkbox', checked: !!read(o) }); c.addEventListener('change', () => write(o, c.checked)); return h('label', { class: 'pt-opt pt-check', title: o.title || o.label }, c, h('span', { textContent: o.label })); },
    button(o) { const b = h('button', { type: 'button', class: 'pt-opt pt-obtn' + (o.primary ? ' pt-primary' : ''), title: o.title || o.label, textContent: o.label }); b.addEventListener('click', () => { Promise.resolve().then(() => o.run(api)).catch(e => app.fail(e)); }); return b; },
    hint: text => h('span', { class: 'pt-hint', textContent: text }),
    numberField,
    paramControls: (params, values, onChange, extra) => paramControls(app, params, values, onChange, extra),
  };
}
