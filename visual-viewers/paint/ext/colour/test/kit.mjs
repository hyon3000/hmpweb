// Shared helpers of group E's node tests (run by test-paint-e.mjs at the repository root). Not a test itself.
//   t.ok(cond, msg), t.eq(a, b, msg), t.near(a, b, tol, msg), t.throws(fn, msg)  -- assertions, counted by test-paint-e.mjs
//   headlessApp(features, { w, h }) -- a Paint window without a browser (the App's own code, as in test-paint-ext.mjs)
//   image(w, h, fn(x, y) -> [r, g, b, a]) -- a synthetic picture
import { App, DEFAULT_OPTS } from '../../../paint.mjs?v=0';
import { Ext } from '../../index.mjs?v=0';
import { createDoc } from '../../../paint-doc.mjs?v=0';
import { makeTool } from '../../../paint-tools.mjs?v=0';
import { menuDefs } from '../../../paint-shell.mjs?v=0';

// just enough of a page for the option controls (paint-ui.mjs h() and numberField)
class FakeEl {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, listeners: {}, className: '', value: '', checked: false, textContent: '', title: '', disabled: false, hidden: false, type: '' }); this.classList = { set: new Set(), add: c => this.classList.set.add(c), remove: c => this.classList.set.delete(c), toggle: (c, on) => (on ?? !this.classList.set.has(c)) ? this.classList.set.add(c) : this.classList.set.delete(c), contains: c => this.classList.set.has(c) }; }
  append(...k) { this.children.push(...k); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(t) { for (const f of this.listeners[t] || []) f({ target: this }); }
}
export function fakeDom() { globalThis.document ??= { createElement: t => new FakeEl(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new FakeEl('head') }; }

export function headlessApp(features, { w = 40, h = 30 } = {}) {
  fakeDom();
  const app = Object.create(App.prototype), notes = [];
  Object.assign(app, {
    dialog: null, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [],
    sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(),
    working: 0, refreshPanels() {}, doc: createDoc(w, h), active: 0, notes,
  });
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage, zooms: [], fitted: null,
    clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y,
    zoomStep(d) { this.zooms.push(d); this.zoom *= d > 0 ? 2 : 0.5; }, fitRect(r) { this.fitted = r; }, fit() {}, actual() { this.zoom = 1; } };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
/** The feature API object a feature got in a headless app (features registered with headlessApp). */
export const apiOf = (app, id) => app.ext.features.find(f => f.feature.id === id)?.api || null;

export function image(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fn(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
}
export const px = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

// The assertion object test-paint-e.mjs gives each test module.
export function makeT(log = console.log) {
  const t = {
    pass: 0, fail: 0, failures: [],
    ok(c, msg) { if (c) t.pass++; else { t.fail++; t.failures.push(msg); log('FAIL ' + msg); } return !!c; },
    eq(a, b, msg) { const A = JSON.stringify(a), B = JSON.stringify(b); return t.ok(A === B, `${msg} (got ${A?.slice(0, 300)}, want ${B?.slice(0, 300)})`); },
    near(a, b, tol, msg) { const ok = Array.isArray(a) ? a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol) : Math.abs(a - b) <= tol; return t.ok(ok, `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)} ±${tol})`); },
    async throws(fn, msg, test = null) { try { await fn(); } catch (e) { return t.ok(!test || test(e), msg + ' (wrong error: ' + (e?.message || e) + ')'); } return t.ok(false, msg + ' (did not throw)'); },
  };
  return t;
}
