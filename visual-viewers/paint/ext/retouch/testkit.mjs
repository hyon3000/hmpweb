// Shared by the node tests of the retouch and brush features (group A): a Paint window without a browser (the App's own code
// with stand-ins for the window, the view and the stage, as in test-paint-ext.mjs), a check counter and synthetic pictures.
// Not part of Paint: only tests import it.
import { App, DEFAULT_OPTS } from '../../paint.mjs?v=a2235004';
import { Ext } from '../index.mjs?v=fb98e9f9';
import { createDoc, createLayer, getPixel } from '../../paint-doc.mjs?v=87b894ff';
import { makeTool } from '../../paint-tools.mjs?v=6ff4752f';
import { menuDefs } from '../../paint-shell.mjs?v=72c8d443';

// just enough of a page for the option controls (paint-ui.mjs h() and numberField)
class FakeEl {
  constructor(tag) { Object.assign(this, { tagName: String(tag).toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, listeners: {}, className: '', value: '', checked: false, textContent: '', title: '', disabled: false, hidden: false, type: '' }); this.classList = { set: new Set(), add: c => this.classList.set.add(c), remove: c => this.classList.set.delete(c), toggle: (c, on) => (on ?? !this.classList.set.has(c)) ? this.classList.set.add(c) : this.classList.set.delete(c), contains: c => this.classList.set.has(c) }; }
  append(...k) { this.children.push(...k); }
  prepend(...k) { this.children.unshift(...k); }
  replaceChildren(...k) { this.children = k; }
  remove() {}
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getContext() { return null; }
  fire(t, ev = {}) { for (const f of this.listeners[t] || []) f({ target: this, preventDefault() {}, stopPropagation() {}, ...ev }); }
  // <dialog>
  show() { this.open = true; } showModal() { this.open = true; } close() { this.open = false; this.fire('close'); }
  get isConnected() { return this.open !== false; }
  click() { this.fire('click'); }
  focus() {} select() {}
}
globalThis.document ??= { createElement: t => new FakeEl(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new FakeEl('head') };
globalThis.requestAnimationFrame ??= f => setTimeout(() => f(Date.now()), 0);
globalThis.cancelAnimationFrame ??= id => clearTimeout(id);
// Every element in a fake element tree (for finding buttons in a dialog body).
export function walk(el, out = []) { if (!el || typeof el !== 'object') return out; out.push(el); for (const k of el.children || []) walk(k, out); return out; }
export const byText = (root, text) => walk(root).find(e => e.textContent === text || e.children?.some?.(c => c?.textContent === text && c.tagName === 'SPAN' && e.tagName === 'BUTTON'));

export function counter(title) {
  let pass = 0, fail = 0;
  const loud = typeof process !== 'undefined' && !!process.env?.VERBOSE;
  const check = (ok, msg) => { if (ok) { pass++; if (loud) console.log('ok  ', msg); } else { fail++; console.log('FAIL', msg); } return !!ok; };
  check.done = () => { console.log(`${title}: ${pass} passed, ${fail} failed`); return fail; };
  check.counts = () => ({ pass, fail });
  return check;
}

// A Paint window without a browser. features: feature objects ({ id, setup }).
export function headlessApp(features, { w = 64, h = 48, background = [255, 255, 255, 255] } = {}) {
  const app = Object.create(App.prototype), notes = [];
  Object.assign(app, {
    dialog: null, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [],
    sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(),
    working: 0, refreshPanels() {}, doc: createDoc(w, h, { background }), active: 0, notes,
  });
  // dialogs: the last one opened is kept in app.dialogs (body, buttons) so tests can press its buttons
  const dialogs = app.dialogs = [];
  app.dialog = { append(d) { dialogs.push(d); }, querySelector() { return null; } };
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage, zooms: [], fitted: null, cursor: null,
    clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y,
    zoomStep(d) { this.zooms.push(d); this.zoom *= d > 0 ? 2 : 0.5; }, fitRect(r) { this.fitted = r; }, fit() {}, actual() { this.zoom = 1; } };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
// The feature API object a feature got in its setup() (to call paint.* in tests).
export const apiOf = (app, id) => app.ext.features.find(f => f.feature.id === id)?.api || null;
export const px = (app, x, y, li = app.active) => Array.from(getPixel(app.doc.layers[li], x, y));
export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
// Runs a drag of the current tool through document points [[x, y, pressure?], ...].
export async function drag(app, pts, extra = {}) {
  const P = ([x, y, pressure = 1]) => ({ x, y, pressure, button: 0, right: false, shift: false, alt: false, ctrl: false, type: 'mouse', ...extra });
  await app.tool.down?.(P(pts[0]));
  for (const p of pts.slice(1)) await app.tool.move?.(P(p));
  await app.tool.up?.(P(pts.at(-1)));
}
export { createLayer, createDoc };

/* ---------- synthetic pictures ---------- */
export function image(w, h, f) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), o = (y * w + x) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c.length > 3 ? c[3] : 255; }
  return { width: w, height: h, data: d };
}
// Seeded random numbers 0..1
export function rand(seed = 1) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
// Smooth value noise 0..1 (repeatable): for photo-like textures.
export function valueNoise(seed = 3) {
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263 + seed * 2654435761) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
  return (x, y, oct = 4) => { let s = 0, amp = 1, f = 1, t = 0; for (let k = 0; k < oct; k++) { s += amp * at(x * f, y * f); t += amp; amp *= 0.5; f *= 2; } return s / t; };
}
// Copies an image into the active layer of a headless app (same size as the document).
export function setLayerImage(app, img, li = app.active) { const l = app.doc.layers[li]; l.data = new Uint8ClampedArray(img.data); l.width = img.width; l.height = img.height; l.x = 0; l.y = 0; app.doc.width = img.width; app.doc.height = img.height; }
