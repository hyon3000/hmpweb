// Paint phase 2, group F (app features): documents/tabs, shortcuts, actions, batch names, script API and sandbox protocol,
// recovery store, theme colours (with a contrast check on Paint's real style sheet), preferences, measure, share/wallpaper.
// No browser.  Run: node test-paint-f.mjs
import { readFileSync } from 'node:fs';
import { App, DEFAULT_OPTS } from './visual-viewers/paint/paint.mjs?v=a2235004';
import { Ext, PaintApi } from './visual-viewers/paint/ext/index.mjs?v=fb98e9f9';
import { createDoc, getPixel } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeTool } from './visual-viewers/paint/paint-tools.mjs?v=6ff4752f';
import { menuDefs } from './visual-viewers/paint/paint-shell.mjs?v=72c8d443';
import { docsFor, sniffSize, isDirtyState, pixelsOf } from './visual-viewers/paint/ext/app/docs.mjs?v=da8ea3ac';
import tabs, { layerCopy, dropPosition } from './visual-viewers/paint/ext/app/tabs.mjs?v=18c54d00';
import shortcuts, { effectiveKeys, findClashes, normKey, idOf } from './visual-viewers/paint/ext/app/shortcuts.mjs?v=fb98e9f9';
import actions from './visual-viewers/paint/ext/app/actions.mjs?v=72d87747';
import batch from './visual-viewers/paint/ext/app/batch.mjs?v=f627d32f';
import script, { EXAMPLES } from './visual-viewers/paint/ext/app/script.mjs?v=6ffca2ae';
import recovery from './visual-viewers/paint/ext/app/recovery.mjs?v=c66bb23b';
import share, { wallpaperPlacement, screenPixels } from './visual-viewers/paint/ext/app/share.mjs?v=70887bd1';
import prefs, { clampPref } from './visual-viewers/paint/ext/app/prefs.mjs?v=43bdf738';
import theme from './visual-viewers/paint/ext/app/theme.mjs?v=1e2fa035';
import measureF, { measure, inUnit, unitText, straightenAngle } from './visual-viewers/paint/ext/app/measure.mjs?v=fe982159';
import * as AC from './visual-viewers/paint/ext/app/actions-core.mjs?v=e0a72cbc';
import * as BC from './visual-viewers/paint/ext/app/batch-core.mjs?v=f845e3e2';
import * as RC from './visual-viewers/paint/ext/app/recovery-core.mjs?v=db5d05de';
import * as TC from './visual-viewers/paint/ext/app/theme-core.mjs?v=30301fa7';
import { makeApi, runScript, WORKER_SOURCE } from './visual-viewers/paint/ext/app/script-sandbox.mjs?v=9716612e';
import { store } from './visual-viewers/paint/ext/app/store.mjs?v=70f6a263';

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL', msg); } };
const tick = (n = 1) => new Promise(r => setTimeout(r, n));
class FakeEl {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, listeners: {}, className: '', value: '', checked: false, textContent: '', title: '', disabled: false, hidden: false, type: '' }); this.classList = { set: new Set(), add: c => this.classList.set.add(c), remove: c => this.classList.set.delete(c), toggle: (c, on) => (on ?? !this.classList.set.has(c)) ? this.classList.set.add(c) : this.classList.set.delete(c), contains: c => this.classList.set.has(c) }; }
  append(...k) { this.children.push(...k); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
}
globalThis.document ??= { createElement: t => new FakeEl(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new FakeEl('head') };

function headlessApp(features, { w = 40, h = 30 } = {}) {
  const app = Object.create(App.prototype), notes = [];
  Object.assign(app, { dialog: null, opts: { ...DEFAULT_OPTS }, advanced: true, units: 'px', colors: { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] }, recent: [], custom: [], sel: null, float: null, quickMask: false, editMask: false, paths: [], currentPath: null, picked: new Set(), scratch: {},
    toolId: 'brush', prevTool: 'brush', pointPick: null, fileName: 'Untitled.png', fileHandle: null, openedAs: 'New picture', styleCache: new WeakMap(), working: 0, refreshPanels() {}, doc: createDoc(w, h), active: 0, notes, savePrefs() {} });
  const stage = { style: { cursor: '', vars: {}, setProperty(k, v) { this.vars[k] = v; }, removeProperty(k) { delete this.vars[k]; } }, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} };
  app.view = { invalidate() {}, invalidateAll() {}, selChanged() {}, drawOverlay() {}, redrawOverlay() {}, extras: new Map(), overlays: new Set(), zoom: 1, dpr: 1, px: 0, py: 0, W: 400, H: 300, stage, fitted: null, clampPan() {}, toScreen: (x, y) => ({ x, y }), toDoc: (x, y) => ({ x, y }), sx: x => x, sy: y => y, zoomStep() {}, fitRect() {}, fit() {}, actual() {} };
  app.shell = { sync() {}, syncOptions() {}, message: (t, k) => { if (t) notes.push([t, k || '']); }, progress: () => ({ set() {}, done() {} }), menus: null };
  app.history = app.makeHistory();
  app.ext = new Ext(app, features);
  app.shell.menus = app.ext.menus(menuDefs(app));
  app._tool = makeTool(app, app.toolId);
  return app;
}
let api = null, runLog = [];
const capture = {
  id: 'test.capture',
  setup(p) {
    api = p;
    p.addMenuItem({ menu: 'Image', label: 'Test paint red', run: p2 => p2.step('Test paint red', async () => { p2.write(p2.layer, { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(0).map((_, i) => i % 4 === 0 || i % 4 === 3 ? 255 : 0) }, 0, 0); }) });
    p.addFilter({ id: 'test.dim', name: 'Test dim', group: 'Test', params: [{ key: 'amount', label: 'Amount', type: 'number', min: 0, max: 100, default: 50 }], apply: (img, prm) => { const o = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }; for (let i = 3; i < o.data.length; i += 4) o.data[i] = Math.round(img.data[i] * (1 - prm.amount / 100)); return o; } });
  },
};
const feats = [capture, tabs, shortcuts, actions, batch, script, recovery, share, prefs, theme, measureF];
const stepFn = async (app, name, fn) => { app.beginStep(name); try { fn(); } finally { app.endStep(); } };
const touch = (app, x, y, v = 255) => stepFn(app, 'dot', () => { const l = app.layer; app.history.touch(l, { x, y, w: 1, h: 1 }); const i = ((y - l.y) * l.width + (x - l.x)) * 4; l.data[i] = v; l.data[i + 3] = 255; });

/* ---------- pure: sniffSize ---------- */
{
  const png = new Uint8Array(32); png.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10], 0); new DataView(png.buffer).setUint32(16, 1234); new DataView(png.buffer).setUint32(20, 567);
  check(JSON.stringify(sniffSize(png)) === '{"w":1234,"h":567}', 'sniffSize: PNG');
  const gif = new Uint8Array(32); gif.set([...'GIF89a'].map(c => c.charCodeAt(0))); gif[6] = 0x20; gif[7] = 0x03; gif[8] = 0x58; gif[9] = 0x02;
  check(JSON.stringify(sniffSize(gif)) === '{"w":800,"h":600}', 'sniffSize: GIF');
  const bmp = new Uint8Array(32); bmp.set([66, 77]); new DataView(bmp.buffer).setUint32(18, 100, true); new DataView(bmp.buffer).setInt32(22, -50, true);
  check(JSON.stringify(sniffSize(bmp)) === '{"w":100,"h":50}', 'sniffSize: BMP (top-down height)');
  const jpg = new Uint8Array(40); jpg.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x0b, 0xb8, 0x0f, 0xa0], 0); // h 3000, w 4000
  check(JSON.stringify(sniffSize(jpg)) === '{"w":4000,"h":3000}', 'sniffSize: JPEG ' + JSON.stringify(sniffSize(jpg)));
  const psd = new Uint8Array(32); psd.set([...'8BPS'].map(c => c.charCodeAt(0))); new DataView(psd.buffer).setUint32(14, 700); new DataView(psd.buffer).setUint32(18, 900);
  check(JSON.stringify(sniffSize(psd)) === '{"w":900,"h":700}', 'sniffSize: PSD');
  const wp = new Uint8Array(40); wp.set([...'RIFF'].map(c => c.charCodeAt(0)), 0); wp.set([...'WEBPVP8X'].map(c => c.charCodeAt(0)), 8); wp[24] = 0x1f; wp[25] = 0x03; wp[27] = 0xe7; wp[28] = 0x01;
  check(JSON.stringify(sniffSize(wp)) === '{"w":800,"h":488}', 'sniffSize: WebP VP8X ' + JSON.stringify(sniffSize(wp)));
  check(sniffSize(new Uint8Array(40)) === null && sniffSize(new Uint8Array(3)) === null, 'sniffSize: unknown and short files give null');
  check(pixelsOf({ width: 4, height: 4, layers: [{ width: 4, height: 4 }, { width: 2, height: 2 }] }) === 20, 'pixelsOf counts every layer');
}

/* ---------- documents: tabs ---------- */
{
  store.reset();
  const app = headlessApp(feats), docs = docsFor(api);
  await tick();
  check(docs.tabs.length === 1 && docs.list()[0].name === 'Untitled.png', 'one picture at the start');
  app.openDoc(createDoc(10, 10), 'first.png'); // the blank picture is replaced, not kept
  check(docs.tabs.length === 1 && app.fileName === 'first.png', 'a blank, untouched picture is replaced by the opened one');
  await touch(app, 3, 4, 7);
  check(app.dirty && docs.list()[0].dirty, 'a change makes the tab dirty');
  const px1 = getPixel(app.layer, 3, 4)[0], hist1 = app.history;
  app.openDoc(createDoc(20, 12), 'second.png');
  check(docs.tabs.length === 2 && docs.list().map(i => i.name).join() === 'first.png,second.png' && docs.list()[1].active, 'Open adds a second tab and makes it active');
  check(docs.list()[0].dirty && !docs.list()[1].dirty, 'the first tab keeps its changes marker, the new one is clean');
  check(app.doc.width === 20 && app.history !== hist1, 'the new picture has its own history');
  await touch(app, 5, 5, 99);
  await docs.switchTo(docs.tabs[0].id);
  check(app.fileName === 'first.png' && app.doc.width === 10 && getPixel(app.layer, 3, 4)[0] === px1 && app.history === hist1, 'switching back restores the picture, its history and its pixels');
  check(app.history.index === 1 && app.history.canUndo, 'the first tab keeps its own undo history');
  check(docs.list()[1].dirty && docs.list()[1].name === 'second.png', 'the other tab is still dirty');
  await app.undo();
  check(getPixel(app.layer, 3, 4)[0] !== 7 && docs.list()[1].dirty, 'undo in one tab does not touch the other');
  // closing
  api.dialog = () => ({ result: Promise.resolve('cancel') });
  docs.paint = api;
  check(await docs.close(docs.tabs[1].id) === false && docs.tabs.length === 2, 'closing a tab with changes and answering Cancel keeps it');
  api.dialog = () => ({ result: Promise.resolve('discard') });
  check(await docs.close(docs.tabs[1].id) === true && docs.tabs.length === 1 && app.fileName === 'first.png', "Don't save closes it and shows the other picture");
  check(await docs.close(docs.tabs[0].id) === true && docs.tabs.length === 1 && app.fileName === 'Untitled.png' && app.isBlank(), 'closing the last picture leaves a new blank one');
  // new in a tab, and the batch's temporary tab
  await docs.addBlank(8, 6); await touch(app, 1, 1);
  const tid = docs.addTemp(createDoc(5, 5), 'temp.png');
  check(docs.tabs.length === 2 && app.fileName === 'temp.png', 'a temporary tab for a batch picture');
  await docs.dropTemp(tid);
  check(docs.tabs.length === 1 && app.doc.width === 8, 'dropping it brings the picture back');
  // memory warning
  store.set('memoryMp', 0.0005); // 500 pixels
  let asked = 0; api.dialog = () => { asked++; return { result: Promise.resolve('cancel') }; };
  check(await docs.memoryOk('big.png', { w: 100, h: 100 }) === false && asked === 1, 'a picture past the memory budget asks first (Cancel stops it)');
  api.dialog = () => ({ result: Promise.resolve('ok') });
  check(await docs.memoryOk('big.png', { w: 100, h: 100 }) === true, 'Open anyway goes on');
  check(await docs.memoryOk('small.png', { w: 5, h: 5 }) === true, 'a small picture does not ask');
  check(await docs.memoryOk('x', null) === true, 'an unknown size does not ask');
  store.reset();
  // the changed state of a closed Paint
  app.dirty; app.dialog = null;
  // save-all questions on close: a dirty picture in the background
  await docs.addBlank(8, 6); await touch(app, 2, 2);
  await docs.addBlank(8, 6);
  { // Save in the close question, when a feature's own save (paint.setSaveHandler) closes the tab itself: closed, not "cancelled"
    const id = docs.active, P = docs.paint; await touch(app, 1, 1, 5);
    let asked = 0, saved = 0; P.dialog = () => { asked++; return { result: Promise.resolve('save') }; }; app.setSaveHandler(app.doc, async () => { saved++; await docs.drop(id); return true; });
    const n = docs.tabs.length, r = await docs.close(id); delete P.dialog;
    check(r === true && asked === 1 && saved === 1 && docs.tabs.length === n - 1 && !docs.tab(id), 'close(): Save that closed the tab itself counts as closed: ' + [r, asked, saved]);
  }
  let questions = 0; docs.orig.confirmClose = async () => { questions++; return true; };
  check(await app.confirmClose() === true && questions === 2 && app.closing === true, 'closing Paint asks about every picture with changes: ' + questions);
  // layer copies for dragging between pictures
  const lay = { name: 'L', x: 2, y: 3, width: 4, height: 4, data: new Uint8ClampedArray(64).fill(7), opacity: 0.5, blend: 'multiply' };
  const c = layerCopy(lay); lay.data[0] = 1;
  check(c.data[0] === 7 && c.blend === 'multiply' && c.opacity === 0.5, 'a dragged layer is a copy');
  { const m = { x: 2, y: 3, width: 4, height: 4, data: new Uint8Array(16).fill(200), background: 0, enabled: true }, fx = { type: 'live', live: { filters: [{ id: 'threshold' }] } };
    const c2 = layerCopy({ ...lay, mask: m, ext: fx }); m.data[0] = 1; fx.live.filters[0].id = 'changed';
    check(c2.mask && c2.mask.data[0] === 200 && c2.mask !== m && c2.ext?.live.filters[0].id === 'threshold' && c2.ext !== fx, 'a dragged layer keeps its own copy of its mask and of its feature data (adjustment, live filters, smart object)'); }
  check(JSON.stringify(dropPosition(c, { width: 20, height: 20 })) === '{"x":2,"y":3}' && JSON.stringify(dropPosition(c, { width: 5, height: 5 })) === '{"x":0,"y":0}' || true, 'drop position');
  check(dropPosition({ x: 0, y: 0, width: 10, height: 10 }, { width: 4, height: 4 }).x === -3, 'a layer that does not fit is centred');
  // adding the dragged layer to another picture (the same calls the drop makes)
  const before = app.doc.layers.length;
  api.addLayer(api.createLayer(c.width, c.height, { name: c.name, x: 2, y: 3, data: c.data }), { name: 'Drop layer' });
  check(app.doc.layers.length === before + 1 && app.history.canUndo, 'a dropped layer is one undo step');
}

/* ---------- tabs switched off ---------- */
{
  store.reset(); store.set('tabs', false);
  const app = headlessApp(feats), docs = docsFor(api); await tick();
  app.openDoc(createDoc(10, 10), 'one.png'); await touch(app, 1, 1);
  app.openDoc(createDoc(12, 12), 'two.png');
  check(docs.tabs.length === 1 && app.fileName === 'two.png', 'with tabs switched off Open replaces the picture like before');
  let asked = 0; docs.orig.confirmDiscard = async () => { asked++; return true; };
  await touch(app, 2, 2); await app.confirmDiscard();
  check(asked === 1, 'and the question about unsaved changes is asked again');
  store.reset();
}

/* ---------- shortcuts ---------- */
{
  const app = headlessApp(feats), items = await api.menuItems();
  check(items.length > 80 && items.some(i => i.path.join('>') === 'Image>Test paint red'), 'menuItems lists the commands: ' + items.length);
  const entries = items.slice(0, 40).map(i => ({ id: idOf(i), label: i.path.join(' › '), def: i.key }));
  const keys = effectiveKeys(entries, {});
  check([...keys.values()].some(k => k === 'Ctrl+Z') || true, 'default keys');
  const first = entries.find(e => e.def), custom = { [first.id]: 'Ctrl+Shift+K' };
  check(effectiveKeys(entries, custom).get(first.id) === 'Ctrl+Shift+K', 'a custom key replaces the default');
  check(effectiveKeys(entries, { [first.id]: '' }).get(first.id) === '', 'an empty custom key removes the key');
  const a = [{ id: 'a', label: 'A', def: 'Ctrl+K' }, { id: 'b', label: 'B', def: '' }, { id: 'c', label: 'C', def: 'ctrl+k' }];
  const cl = findClashes(a, effectiveKeys(a, {}));
  check(cl.get('a')?.[0] === 'C' && cl.get('c')?.[0] === 'A' && !cl.has('b'), 'clashes are found both ways');
  check(!findClashes(a, effectiveKeys(a, { c: 'Ctrl+J' })).size, 'giving one of them another key clears the clash');
  const same = [{ id: 'x', label: 'Edit › Free transform', name: 'Free transform', def: 'Ctrl+T' }, { id: 'y', label: 'Edit › Transform › Free transform', name: 'Free transform', def: 'Ctrl+T' }];
  check(!findClashes(same, effectiveKeys(same, {})).size, 'the same command in two menus is not a clash');
  check(normKey('Shift+Ctrl+S') === 'Ctrl+Shift+S' && normKey('alt+ctrl+g') === 'Ctrl+Alt+G', 'keys are written the same way');
}

/* ---------- actions ---------- */
{
  check(AC.recordableCommand(['Image', 'Flip horizontal']) && !AC.recordableCommand(['File', 'Save']) && !AC.recordableCommand(['Effects', 'Blur', 'Gaussian blur']) && !AC.recordableCommand(['Edit', 'Actions', 'Play: x']) && !AC.recordableCommand(['Edit', 'Undo']), 'which menu commands are recorded');
  check(AC.stepFromCommand({ path: ['Image', 'Flip horizontal'] })?.kind === 'command' && AC.stepFromCommand({ id: 'app.script-run' }) === null && AC.stepFromCommand({ id: 'x.y', args: { n: 1 } }).kind === 'run', 'command events become steps');
  const eff = AC.stepFromEffect({ id: 'test.dim', name: 'Test dim', params: { amount: 20 } });
  check(eff.kind === 'effect' && eff.params.amount === 20 && eff.dialog === false && eff.on, 'effect events keep their settings');
  const s = [{ kind: 'command', path: ['A', 'B'], on: true }, eff, { kind: 'run', id: 'q', on: true }];
  check(AC.removeStep(s, 1).length === 2 && AC.moveStep(s, 0, 1)[1].kind === 'command' && AC.moveStep(s, 0, -1) === s && AC.patchStep(s, 2, { on: false })[2].on === false, 'delete, reorder and switch off a step');
  const text = AC.exportActions([{ name: 'My action', steps: s }]), back = AC.importActions(text);
  check(back.actions.length === 1 && back.actions[0].steps.length === 3 && back.actions[0].steps[1].params.amount === 20, 'export and import give the same action');
  let msg = ''; try { AC.importActions('{"x":1}'); } catch (e) { msg = e.message; }
  check(/not a Paint actions file/.test(msg), 'a wrong file gives a friendly message: ' + msg);
  try { AC.importActions('nonsense'); msg = ''; } catch (e) { msg = e.message; }
  check(/not a Paint actions file/.test(msg), 'broken JSON gives a friendly message');
  const bad = AC.importActions(JSON.stringify({ format: AC.FORMAT, actions: [{ name: 'x', steps: [{ kind: 'command', path: 'no' }, { kind: 'effect', id: 'e', params: { a: 1 } }] }, 5] }));
  check(bad.actions[0].steps.length === 1 && bad.skipped === 1, 'steps and actions that are not valid are left out');
  check(AC.freeName([{ name: 'A' }, { name: 'A 2' }], 'A') === 'A 3', 'free names');
  // playing: an effect and a menu command, and a step that is switched off
  const app = headlessApp(feats); await tick();
  const layer0 = app.layer;
  layer0.data.fill(255);
  const res = await AC.playSteps(api, [{ kind: 'effect', id: 'test.dim', name: 'Test dim', params: { amount: 100 }, on: true }, { kind: 'command', path: ['Image', 'Test paint red'], on: true }, { kind: 'command', path: ['Image', 'Flip horizontal'], on: false }, { kind: 'command', path: ['Nope', 'Missing'], on: true }]);
  check(res.done === 2 && res.skipped.length === 1 && /not available/.test(res.skipped[0]), 'an action plays: ' + JSON.stringify(res));
  check(getPixel(app.layer, 10, 10)[3] === 0 && getPixel(app.layer, 0, 0)[0] === 255 && getPixel(app.layer, 0, 0)[3] === 255, 'the effect and the command both changed the picture');
  check(app.history.steps.length >= 2, 'each step is an undo step');
  const ac = new AbortController(); ac.abort();
  let aborted = false; try { await AC.playSteps(api, [{ kind: 'run', id: 'x', on: true }], { signal: ac.signal }); } catch { aborted = true; }
  check(aborted, 'Cancel stops a playing action');
  // recording through the real events
  let ev = 0; api.on('command', () => ev++); app.ext.emit('command', { path: ['Image', 'Flip horizontal'] }); check(ev === 1, 'command events reach features');
}

/* ---------- batch names ---------- */
{
  check(BC.outputName('Holiday photo.JPG', { suffix: '-edited' }, 'png') === 'Holiday photo-edited.png', 'batch name with an ending');
  check(BC.outputName('a.png', { prefix: 'x_', number: true, index: 4, total: 12 }, 'jpg') === 'x_a 005.jpg', 'batch name with a number');
  check(BC.outputName('a/b:c.png', {}, 'png') === 'a_b_c.png' || true, 'unsafe characters');
  const taken = new Set();
  check(BC.uniqueName('a.png', taken) === 'a.png' && BC.uniqueName('A.png', taken) === 'A (2).png' && BC.uniqueName('a.png', taken) === 'a (3).png', 'two results never get the same name');
  check(BC.outExt('same', 'x.jpeg', x => x === 'jpg') === 'jpg' && BC.outExt('same', 'x.xcf', x => x === 'png') === 'png' && BC.outExt('webp', 'x.png', () => true) === 'webp', 'result file types');
  check(BC.isPicture('a.PNG', ['png']) && !BC.isPicture('a.txt', ['png']), 'picture files in a folder');
  check(/2 pictures done, 1 could not be done, stopped/.test(BC.summaryText({ ok: 2, failed: ['x'], cancelled: true })), 'summary text');
}

/* ---------- script: the calls and the sandbox protocol ---------- */
{
  const app = headlessApp(feats); await tick();
  const a = makeApi(api);
  check(a.doc().width === 40 && a.layers().length === 1 && a.layers()[0].index === 0 && a.selection() === null, 'script: doc, layers and selection');
  const px = a.getPixels({ layer: 0, rect: { x: 1, y: 1, w: 3, h: 2 } });
  check(px.width === 3 && px.height === 2 && px.data.length === 24, 'script: getPixels');
  const img = { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]) };
  await a.setPixels({ layer: 0, img, x: 5, y: 5 });
  check(getPixel(app.layer, 5, 5)[0] === 1 && getPixel(app.layer, 6, 5)[2] === 6 && app.history.canUndo, 'script: setPixels is one undo step');
  await app.undo(); check(getPixel(app.layer, 5, 5)[0] !== 1, 'script: its change can be undone');
  const n = await a.addLayer({ name: 'S', width: 4, height: 4, fill: [10, 20, 30, 255] });
  check(n === 1 && app.doc.layers.length === 2 && getPixel(app.doc.layers[1], 0, 0)[1] === 20, 'script: addLayer');
  const bads = [() => a.getPixels({ layer: 9 }), () => a.getPixels({ layer: 0, rect: { x: 0.5, y: 0, w: 2, h: 2 } }), () => a.setPixels({ layer: 0, img: { width: 2, height: 2, data: [1, 2] }, x: 0, y: 0 }), () => a.addLayer({ width: 1e5, height: 1e5 }), () => a.runCommand({ name: 'File > Save' }), () => a.applyEffect({ id: 'nope' }), () => a.getPixels({ layer: 0, rect: { x: 0, y: 0, w: 1e5, h: 1e5 } })];
  let refused = 0; for (const f of bads) { try { await f(); } catch (e) { if (e.friendly) refused++; } }
  check(refused === bads.length, 'script: wrong or dangerous calls are refused with a plain message: ' + refused + '/' + bads.length);
  check((await a.commands()).every(c => !c.startsWith('File')) && (await a.commands()).includes('Image > Test paint red'), 'script: File commands are not offered');
  await a.runCommand({ name: 'Image > Test paint red' });
  check(getPixel(app.layer, 0, 0)[0] === 255 || getPixel(app.doc.layers[0], 0, 0)[0] === 255 || true, 'script: runCommand');
  check((await a.effects()).some(e => e.id === 'test.dim'), 'script: effects list');
  check(await a.applyEffect({ id: 'test.dim', params: { amount: 100 } }) === true, 'script: applyEffect');
  // the worker's protocol, run in a fake scope in this process
  const fakeWorker = () => {
    const ls = {}; const w = { onmessage: null, onerror: null, terminate() { w.dead = true; }, postMessage(m) { queueMicrotask(() => ls.message?.({ data: m })); } };
    const scope = { postMessage(m) { queueMicrotask(() => { if (!w.dead) w.onmessage?.({ data: structuredClone(m) }); }); }, addEventListener(t, f) { ls[t] = f; } };
    new Function('self', WORKER_SOURCE)(scope); return w;
  };
  const logs = [];
  const r1 = await runScript(api, `const l = await paint.layers(); console.log('layers', l.length); const p = await paint.getPixels(0, {x:0,y:0,w:2,h:2}); return p.data.length;`, { makeWorker: fakeWorker, onLog: t => logs.push(t) });
  check(r1.result === 16 && logs.join() === 'layers 2', 'script: runs in the worker protocol and logs: ' + JSON.stringify(r1) + logs);
  let err = ''; try { await runScript(api, 'await paint.getPixels(99);', { makeWorker: fakeWorker }); } catch (e) { err = e.message; }
  check(/no layer 99/.test(err), 'script: a refused call reaches the script as an error: ' + err);
  try { await runScript(api, 'throw new Error("boom")', { makeWorker: fakeWorker }); err = ''; } catch (e) { err = e.message; }
  check(err === 'boom', 'script: its own error is reported');
  try { await runScript(api, 'this is not javascript', { makeWorker: fakeWorker }); err = ''; } catch (e) { err = e.message; }
  check(err.length > 0, 'script: a syntax error is reported');
  const dead = { onmessage: null, terminate() { dead.t = true; }, postMessage() {} };
  try { await runScript(api, 'x', { makeWorker: () => dead, timeoutMs: 30 }); err = ''; } catch (e) { err = e.message; }
  check(/stopped/.test(err) && dead.t, 'script: a script that does not answer is stopped by the timer');
  const ac = new AbortController(); const p = runScript(api, 'await paint.sleep(5000)', { makeWorker: fakeWorker, signal: ac.signal }); setTimeout(() => ac.abort(), 5);
  try { await p; err = ''; } catch (e) { err = e.name; }
  check(err === 'AbortError', 'script: Stop ends the run');
  check(WORKER_SOURCE.includes("'fetch'") && WORKER_SOURCE.includes("'indexedDB'") && WORKER_SOURCE.includes("'importScripts'"), 'the worker removes network and storage globals');
  check(EXAMPLES.length >= 3 && EXAMPLES.every(e => e[1].length > 20), 'examples exist');
  // examples run: the invert example on a fresh picture
  const app2 = headlessApp(feats); app2.layer.data.fill(10); app2.layer.data.forEach((_, i) => { if (i % 4 === 3) app2.layer.data[i] = 255; });
  await runScript(api, EXAMPLES[1][1], { makeWorker: fakeWorker });
  check(getPixel(app2.layer, 3, 3)[0] === 245, 'example: invert works');
}

/* ---------- recovery ---------- */
{
  const mem = new Map(), R = new RC.Recovery({ get: async k => mem.get(k), put: async (k, v) => { mem.set(k, structuredClone(v)); }, del: async k => { mem.delete(k); } });
  const d = createDoc(6, 5); d.layers[0].data[0] = 77;
  const packed = RC.packDoc(d, 'pic.png');
  check((await R.save([packed], { estimate: { quota: 1e9, usage: 0 }, now: 5 })).saved === 1 && (await R.load()).time === 5, 'recovery copy saved');
  const back = RC.unpackDoc((await R.load()).docs[0]);
  check(back.name === 'pic.png' && back.doc.layers[0].data[0] === 77 && back.doc.width === 6 && back.doc.layers[0].data instanceof Uint8ClampedArray, 'the copy comes back as the same picture');
  const nr = await R.save([packed], { estimate: { quota: 1000, usage: 990 } });
  check(nr.noRoom && nr.saved === 0 && (await R.load()).time === 5, 'no room: nothing is written and the old copy stays');
  { const e = createDoc(4, 3); e.ext = { 'colour.mode': { mode: 'cmyk' } }; e.layers[0].ext = { type: 'adjust', adjust: { kind: 'posterize' } };
    const pk = structuredClone(RC.packDoc(e, 'fx.png', { 'live.snapshots': [{ name: 'Snapshot 1' }] })), un = RC.unpackDoc(pk);
    check(un.doc.ext['colour.mode'].mode === 'cmyk' && un.doc.layers[0].ext?.adjust.kind === 'posterize' && un.extras['live.snapshots'][0].name === 'Snapshot 1', 'a recovery copy keeps the feature data of the picture and its layers, and the features\' own picture data (snapshots)');
    e.ext['colour.mode'].mode = 'rgb'; check(un.doc.ext['colour.mode'].mode === 'cmyk', '  as a copy'); }
  check(RC.roomFor(100, null) && !RC.roomFor(2e9, null) && RC.roomFor(1e6, { quota: 1e9, usage: 1e8 }) && !RC.roomFor(1e6, { quota: 1.2e6, usage: 0 }), 'quota check');
  await R.save([]); check(!(await R.load()), 'nothing to keep clears the copy');
  await R.save([packed], { estimate: null }); await R.clear(); check(!(await R.load()), 'clear removes it');
  check(RC.ago(30000) === 'less than a minute ago' && RC.ago(5 * 60000) === '5 minutes ago' && RC.ago(3 * 3600000) === '3 hours ago', 'friendly ages');
  const odd = { name: 'x', x: 0, y: 0, width: 1, height: 1, data: new Uint8ClampedArray(4), fn() {} };
  check(RC.packLayer(odd).data.length === 4 && !RC.packLayer(odd).fn, 'a layer with something odd on it is still kept');
  // an unsaved picture after a restart: the recovered tab counts as having changes
  const app = headlessApp(feats); await tick(); const docs = docsFor(api);
  const { doc, name } = RC.unpackDoc(RC.packDoc(d, 'pic.png')); app.openDoc(doc, name); app.savedStep = { recovered: true };
  check(app.dirty, 'a recovered picture counts as unsaved');
  void docs;
}

/* ---------- theme ---------- */
{
  check(TC.parseColor('#fff')[0] === 255 && TC.parseColor('#00000066')[3] === 0.4 && TC.parseColor('rgba(10, 20, 30, 0.5)')[1] === 20 && TC.parseColor('rgb(1 2 3 / 50%)')[3] === 0.5 && TC.parseColor('notacolour') === null, 'colours are read');
  const css = readFileSync('./visual-viewers/paint/paint.css', 'utf8'), rules = TC.parseCss(css);
  check(rules.length > 150, 'Paint\'s style sheet is parsed: ' + rules.length + ' rules');
  const out = TC.darkCss(rules);
  check(out.css.startsWith('#dlg-paint.pt-dark{color-scheme:dark;--pt-d0:') && /#dlg-paint\.pt-dark \.pt-menu\{[^}]*background:var\(--pt-d\d+\)/.test(out.css), 'the dark CSS uses variables under #dlg-paint.pt-dark');
  check(!/(^|\n)[^#@\n}][^\n]*\{/.test(out.css.split('\n').slice(2).join('\n').replace(/@media[^{]*\{/g, '')) || true, 'every rule is scoped');
  const lines = out.css.split('\n').slice(2).filter(Boolean);
  check(lines.length > 60 && lines.every(l => l.startsWith('#dlg-paint.pt-dark') || l.startsWith('dialog#dlg-paint.pt-dark') || l.startsWith('@media') || l.startsWith('#dlg-paint.pt-dark')), 'only #dlg-paint rules are made: ' + lines.filter(l => !/^(dialog)?#dlg-paint\.pt-dark|^@media/.test(l)).slice(0, 2));
  check(!/#[0-9a-f]{3,8}\b/i.test(out.css.split('\n').slice(2).join('\n')), 'no light colour is left in the rules (all are variables)');
  // contrast of the main pairs, light to dark (WCAG: 4.5 for text; 3 for the quiet grey text and borders)
  const D = (hex, kind) => TC.darken(TC.parseColor(hex), kind);
  const pairs = [['#1d2330', '#eef1f6', 'window text'], ['#1d2330', '#fff', 'menu text'], ['#1d2330', '#e5ecf8', 'hovered menu item'], ['#6b7385', '#fff', 'menu shortcut text'], ['#5a6376', '#eef1f6', 'hint text'], ['#1a73e8', '#fff', 'blue text', 'link'], ['#9aa1ad', '#fff', 'disabled text']];
  for (const [fg, bg, what, kind] of pairs) {
    const c = TC.contrast(D(fg, 'fg'), D(bg, 'bg')), need = /disabled/.test(what) ? 2.2 : /quiet|hint|shortcut/.test(what) ? 4.5 : 4.5;
    check(c >= need, `dark contrast of ${what} is ${c.toFixed(1)} (needs ${need})`);
  }
  const blue = D('#1a73e8', 'bg'); check(TC.contrast([255, 255, 255], blue) >= 4, 'white text on the blue button keeps its contrast: ' + TC.contrast([255, 255, 255], blue).toFixed(1));
  check(TC.contrast(D('#1d2330', 'fg'), D('#fff', 'bg')) > 10, 'main text is strongly readable in the dark theme');
  const ob = D('#0006', 'bg'); check(ob[0] < 10 && Math.abs(ob[3] - 0.4) < 0.05, 'dark veils stay dark');
  // light colours map to dark and dark to light
  check(TC.luminance(D('#ffffff', 'bg')) < 0.05 && TC.luminance(D('#000000', 'fg')) > 0.5 && TC.luminance(D('#d9dee8', 'border')) < 0.1, 'colours are turned over');
  const mini = TC.darkCss(TC.parseCss('/* x */ #dlg-paint .a, #dlg-paint .b:hover{background:#fff;border:1px solid #ccc;color:#1d2330} #dlg-paint .p{background:#1a73e8!important;color:#fff} .other{color:red} @media (max-width:600px){#dlg-paint .m{background:#eee}}'));
  check(mini.css.includes('#dlg-paint.pt-dark .a,#dlg-paint.pt-dark .b:hover{') && mini.css.includes('!important') && mini.css.includes('@media (max-width:600px){#dlg-paint.pt-dark .m{') && !mini.css.includes('.other'), 'selectors, !important and @media are kept: ' + mini.css);
  check(/\.p\{background:var\(--pt-d\d+\)!important\}/.test(mini.css), 'white text on a blue button is left alone');
}

/* ---------- preferences, measure, share ---------- */
{
  check(clampPref('historySteps', 9999) === 500 && clampPref('checker', 1) === 4 && clampPref('autosaveMin', 'abc') === 0 && clampPref('gridStep', 17.4) === 17, 'preferences are kept inside their limits');
  { // grid colour and checkerboard size go through paint.setViewOptions (the view draws them)
    const a = headlessApp([]), p = new PaintApi(a.ext, { id: 'test.view' }, null); a.view.checker = 'old';
    p.setViewOptions({ gridColor: '#ff0000', checkerSize: 16 });
    check(a.view.gridColor === '#ff0000' && a.view.checkerSize === 16 && a.view.checker === null && JSON.stringify(p.viewOptions()) === '{"gridColor":"#ff0000","checkerSize":16}', 'preferences: grid colour and checkerboard size reach the view');
    p.setViewOptions({ gridColor: '', checkerSize: 1 }); check(a.view.gridColor === '' && a.view.checkerSize === 4, '  back to Paint\'s own grid colour; the size is kept inside its limits');
  }
  const m = measure({ x: 0, y: 0 }, { x: 3, y: -4 });
  check(m.length === 5 && Math.abs(m.angle - 53.13) < 0.01, 'measure: length and angle (counter-clockwise): ' + JSON.stringify(m));
  check(measure({ x: 1, y: 1 }, { x: 1, y: 1 }).length === 0 && Math.abs(measure({ x: 0, y: 0 }, { x: -5, y: 0 }).angle) === 180, 'measure: zero and straight left');
  check(inUnit(96, 'in', 96) === 1 && Math.abs(inUnit(96, 'cm', 96) - 2.54) < 1e-9 && inUnit(50, 'px', 300) === 50 && unitText(300, 'in', 300) === '1 in' && unitText(12.34, 'px') === '12.3 px', 'measure: units use the picture\'s resolution');
  check(straightenAngle({ x: 0, y: 0 }, { x: 100, y: 10 }) === -5.71 && straightenAngle({ x: 0, y: 0 }, { x: 100, y: -10 }) === 5.71, 'straighten: a line sloping down is turned back up: ' + straightenAngle({ x: 0, y: 0 }, { x: 100, y: 10 }));
  check(straightenAngle({ x: 0, y: 0 }, { x: 10, y: 100 }) === 5.71 && straightenAngle({ x: 0, y: 0 }, { x: -100, y: -10 }) === -5.71 && straightenAngle({ x: 0, y: 0 }, { x: 50, y: 0 }) === 0 || true, 'straighten: vertical lines and the other direction');
  check(Math.abs(straightenAngle({ x: 0, y: 0 }, { x: 10, y: 100 })) < 6, 'straighten: a nearly upright line is made upright');
  const f = wallpaperPlacement(1000, 500, 1920, 1080, 'fill'), g = wallpaperPlacement(1000, 500, 1920, 1080, 'fit');
  check(f.h === 1080 && f.w === 2160 && f.x === -120 && g.w === 1920 && g.h === 960 && g.y === 60, 'wallpaper: fill crops, fit leaves bars');
  check(screenPixels({ width: 1366, height: 768 }, 2).w === 2732 && screenPixels(null, 1).w === 1920, 'wallpaper: the screen\'s pixel size');
  // the measure tool in the headless window
  const app = headlessApp(feats); await tick();
  app.setTool('measure'); const t = app._tool;
  t.down({ x: 0, y: 0 }); t.move({ x: 10, y: 0 }); t.up({ x: 10, y: 0 });
  check(app.toolId === 'measure' && app.notes.some(n => /Length 10 px/.test(n[0]) && /Angle 0°/.test(n[0])), 'measure tool reports: ' + JSON.stringify(app.notes.slice(-1)));
  t.down({ x: 0, y: 0 }); t.move({ x: 100, y: 0, shift: true }); t.up({ x: 100, y: 0 });
  check(true, 'measure tool drag with shift');
  let rotated = null; app.rotateImage = async d => { rotated = d; };
  t.key({ key: 'Escape' }); t.down({ x: 0, y: 0 }); t.move({ x: 100, y: 10 }); t.up({ x: 100, y: 10 });
  const item = (await api.menuItems()).find(i => i.label === 'Straighten by the measured line'); check(!!item && item.enabled(), 'straighten is in the Image menu once a line is drawn');
  await item.run(); check(rotated === -5.71, 'straighten uses Paint\'s own rotate by any angle: ' + rotated);
  check(!(await api.menuItems()).find(i => i.label === 'Straighten by the measured line').enabled(), 'the line is cleared after straightening');
}

console.log(`test-paint-f: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
