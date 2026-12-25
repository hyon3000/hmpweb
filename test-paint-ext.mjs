// Paint extension points (visual-viewers/paint/ext/index.mjs, guide: docs/paint-extensions.md). A fake feature registers a
// tool, a filter, menu items, shortcuts, a panel, a file format, a command, a layer type and event handlers; the checks look
// for them where Paint's window and commands look, and check that one undo step takes each change back. Also the shared
// worker queue (paint-jobs.mjs) with fake workers. No browser.  Run: node test-paint-ext.mjs
import { App, DEFAULT_OPTS } from './visual-viewers/paint/paint.mjs?v=a2235004';
import { Ext, PaintApi, loadFeatures, parseKey, eventKey, keyLabel } from './visual-viewers/paint/ext/index.mjs?v=fb98e9f9';
import { FEATURES } from './visual-viewers/paint/ext/features.mjs?v=fb98e9f9';
import { createDoc, createLayer, getPixel, flattenRegion } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { makeMask } from './visual-viewers/paint/paint-mask.mjs?v=f048b3f6';
import { makeTool, clonePath } from './visual-viewers/paint/paint-tools.mjs?v=6ff4752f';
import { effectList, applyEffect } from './visual-viewers/paint/paint-effects.mjs?v=c1786244';
import { decodeFile, encode, saveFormats } from './visual-viewers/paint/paint-files.mjs?v=6e038783';
import { menuDefs, TOOLBOX, TOOL_GROUPS, toolSlots } from './visual-viewers/paint/paint-shell.mjs?v=72c8d443';
import { installPathCommands } from './visual-viewers/paint/paint-layers.mjs?v=fec5ddf4';
import { WorkerQueue } from './visual-viewers/paint/paint-jobs.mjs?v=82fe5375';

let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL', msg); } };
const tick = () => new Promise(r => setTimeout(r, 0));
// just enough of a page for the option controls (paint-ui.mjs h() and numberField)
class FakeEl {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, children: [], style: {}, dataset: {}, attrs: {}, listeners: {}, className: '', value: '', checked: false, textContent: '', title: '', disabled: false, hidden: false, type: '' }); this.classList = { set: new Set(), add: c => this.classList.set.add(c), remove: c => this.classList.set.delete(c), toggle: (c, on) => (on ?? !this.classList.set.has(c)) ? this.classList.set.add(c) : this.classList.set.delete(c), contains: c => this.classList.set.has(c) }; }
  append(...k) { this.children.push(...k); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(t) { for (const f of this.listeners[t] || []) f({ target: this }); }
}
globalThis.document ??= { createElement: t => new FakeEl(t), createTextNode: t => ({ nodeType: 3, textContent: String(t) }), head: new FakeEl('head') };
const quietly = async fn => { const w = console.warn; const said = []; console.warn = (...a) => said.push(a.map(String).join(' ')); try { await fn(); } finally { console.warn = w; } return said; };

// A Paint window without a browser: the App's own code with stand-ins for the window, the view and the stage.
function headlessApp(features, { w = 40, h = 30 } = {}) {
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
const red = (w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let k = 0; k < d.length; k += 4) { d[k] = 255; d[k + 3] = 255; } return { width: w, height: h, data: d }; };
const px = (app, x, y, li = app.active) => Array.from(getPixel(app.doc.layers[li], x, y));
const findItem = async (items, label) => { if (typeof items === 'function') items = await items(); return (items || []).find(it => it && it !== '-' && it.label === label) || null; };
const labels = async items => { if (typeof items === 'function') items = await items(); return (items || []).map(it => it === '-' ? '-' : it.label); };

/* ---------- the fake feature ---------- */
const log = [];
let enabledFlag = false, keptApi = null;
const fake = {
  id: 'test.fake',
  setup(paint) {
    keptApi = paint;
    paint.addTool({
      id: 'stamp-test', name: 'Test stamp', icon: '★', key: 'Shift+Y', cursor: 'cell', after: 'hand',
      create: p => ({
        down(pt) { p.beginStep('Test stamp'); this.dot(pt); },
        move(pt) { this.dot(pt); },
        up() { p.endStep(); },
        dot(pt) { const n = p.settings.get('size', 2); p.write(p.layer, red(n, n), Math.floor(pt.x), Math.floor(pt.y)); },
      }),
      options: ui => [ui.number({ label: 'Size', key: 'size', default: 2, min: 1, max: 9 })],
    });
    paint.addToolOptions(['brush', 'stamp-test'], ui => ui.hint('extra option'));
    paint.addFilter({
      id: 'test.invert', name: 'Test invert', group: 'Test',
      params: [{ key: 'amount', label: 'Amount', type: 'number', min: 0, max: 100, default: 100 }, { key: 'mode', label: 'Mode', type: 'choice', choices: [['all', 'All colours'], ['red', 'Red only']], default: 'all' }],
      apply(img, prm) {
        const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, k = prm.amount / 100;
        for (let i = 0; i < out.data.length; i += 4) for (let c = 0; c < (prm.mode === 'red' ? 1 : 3); c++) out.data[i + c] = Math.round(img.data[i + c] + (255 - 2 * img.data[i + c]) * k);
        return out;
      },
    });
    paint.addAdjustment({ id: 'test.same', name: 'Test same', apply: img => img }); // returns its input: Paint must copy it
    paint.addFilter({ id: 'test.grow', name: 'Test grow', group: 'Test', sizeChange: true, apply: img => { const o = red(img.width + 4, img.height + 2); return o; } });
    paint.addMenuItem({ menu: 'Image', label: 'Test after canvas size', after: 'Canvas size…', run: () => log.push('menu1') });
    paint.addMenuItem({ menu: 'Image', label: 'Test before crop', before: 'Crop to selection', separator: 'after', run: () => log.push('menu0') });
    paint.addMenuItem({ menu: 'Edit/Transform', label: 'Test transform item', after: 'Rotate 180°', run: () => log.push('transform') });
    paint.addMenuItem({ menu: 'Edit/Test sub', label: 'Deep item', key: 'Ctrl+Alt+Y', run: () => log.push('deep') });
    paint.addMenuItem({ menu: 'Tests', label: 'Own menu item', run: () => log.push('own'), enabled: () => enabledFlag, checked: () => true });
    paint.addMenuItem({ menu: 'Effects', label: 'Test effects item', separator: true, run: () => log.push('fx-menu') });
    paint.addShortcut('Shift+F9', () => log.push('shortcut'), { label: 'Test shortcut' });
    paint.addShortcut('Ctrl+S', () => log.push('custom save'), { label: 'Custom save', override: true });
    paint.addPanel({ id: 'test-panel', name: 'Test', render: () => 'panel body' });
    paint.addFormat({
      id: 'test.fakepic', name: 'Fake picture', ext: ['fakepic', '.FPX'], mime: 'image/x-fakepic',
      open: async file => { const [w, h] = (await file.text()).split('x').map(Number); return { img: { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(200) } }; },
      save: async p => ({ blob: new Blob([p.doc.width + 'x' + p.doc.height]), notes: ['fake'] }),
    });
    paint.addFormat({ id: 'test.bmp', name: 'BMP picture (test)', ext: 'bmp', mime: 'image/bmp', save: async () => ({ blob: new Blob(['bmp']), notes: [] }), quality: true });
    paint.addCommand({ id: 'test.cmd', name: 'Test command', key: 'Alt+F8', run: (p, args) => { log.push('cmd:' + (args?.n ?? '')); return 42; } });
    paint.addLayerType({ type: 'test-type', draw() {}, pixels: false, note: 'Nothing to paint here.', mark: '◑' });
    paint.on('history', () => log.push('history'));
    paint.on('tool', id => log.push('tool:' + id));
    paint.on('effect', e => log.push('effect:' + e.id + ':' + e.params.amount));
  },
};

/* ---------- keys ---------- */
{
  const k = parseKey('Ctrl+Shift+K');
  check(k && k.ctrl && k.shift && !k.alt && k.key === 'k', 'parseKey reads Ctrl+Shift+K');
  check(parseKey('Ctrl++')?.key === '+' && parseKey('Ctrl++').ctrl, 'parseKey reads Ctrl++');
  check(parseKey('Del')?.key === 'delete' && parseKey('Cmd+S').ctrl, 'parseKey: Del and Cmd');
  check(parseKey('') === null && parseKey('Ctrl+') === null, 'parseKey refuses an empty key');
  const e = eventKey({ key: '!', code: 'Digit1', shiftKey: true });
  check(e.key === '1' && e.shift, 'Shift+1 is still the 1 key');
  check(eventKey({ key: 'å', code: 'KeyA', altKey: true }).key === 'a', 'Alt+letter on a Mac is the letter');
  check(keyLabel(parseKey('alt+ctrl+g')) === 'Ctrl+Alt+G', 'key labels are written the same way: ' + keyLabel(parseKey('alt+ctrl+g')));
}

/* ---------- registering ---------- */
const app = headlessApp([fake]);
const ext = app.ext;
{
  check(ext.features.length === 1 && ext.tool('stamp-test')?.name === 'Test stamp', 'the fake tool is registered');
  const box = ext.toolbox(TOOLBOX), ids = box.map(r => r[0]);
  check(ids.indexOf('stamp-test') === ids.indexOf('hand') + 1, 'the tool sits after the hand in the toolbox');
  check(box.length === TOOLBOX.length + 1 && box.find(r => r[0] === 'stamp-test')[1] === '★', 'the toolbox has one more button with its icon');
  let threw = false; try { keptApi.addTool({ id: 'late', create: () => ({}) }); } catch { threw = true; }
  check(threw && !ext.tool('late'), 'registering after setup() is refused');
}

/* ---------- a feature tool: one undo step ---------- */
{
  app.setTool('stamp-test');
  check(app.toolId === 'stamp-test' && log.includes('tool:stamp-test'), 'the tool can be chosen, and features hear about it');
  check(app.view.stage.style.vars['--pt-cursor'] === 'cell', 'the tool\'s own cursor is used');
  const opts = ext.options('stamp-test');
  check(opts.length === 2, 'the options bar gets the tool\'s options and the extra ones: ' + opts.length);
  check(ext.options('brush').length === 1, 'options can be added to a built-in tool');
  opts[0].input.value = '3'; opts[0].input.fire('input');
  check(keptApi.settings.get('size') === 3, 'an option control keeps its value in the feature\'s settings');
  const steps = app.history.index;
  app.tool.down({ x: 5, y: 5 }); app.tool.move({ x: 12, y: 5 }); app.tool.up({ x: 12, y: 5 });
  check(app.history.index === steps + 1 && app.history.names()[steps] === 'Test stamp', 'a drag is one undo step: ' + app.history.names().join(','));
  check(px(app, 5, 5).join() === '255,0,0,255' && px(app, 13, 6).join() === '255,0,0,255', 'the tool painted');
  check(log.includes('history'), 'features hear about the change');
  await app.undo();
  check(px(app, 5, 5).join() === '255,255,255,255' && px(app, 13, 6).join() === '255,255,255,255', 'undo takes the stroke back');
  await app.redo();
  check(px(app, 5, 5).join() === '255,0,0,255', 'redo puts it back');
  await app.undo();
  // writing outside the layer grows it (and undo shrinks it again)
  const l = app.layer, w0 = l.width;
  await keptApi.step('Outside', () => keptApi.write(l, red(4, 4), 38, 10));
  check(l.width === 42 && px(app, 39, 11).join() === '255,0,0,255', 'write() grows the layer when needed: ' + l.width);
  await app.undo();
  check(app.layer.width === w0, 'undo shrinks it again');
  let err = null; try { keptApi.write(l, red(1, 1), 0, 0); } catch (e) { err = e; }
  check(err && /step/.test(err.message), 'write() outside a step is refused');
  // a failing step takes back what it did
  err = null;
  try { await keptApi.step('Broken', () => { keptApi.write(app.layer, red(3, 3), 1, 1); throw new Error('boom'); }); } catch (e) { err = e; }
  check(err?.message === 'boom' && px(app, 2, 2).join() === '255,255,255,255' && !app.history.active, 'a step that fails leaves the picture as it was');
  // locked layers
  app.layer.locked = true; err = null;
  try { await keptApi.step('Locked', () => keptApi.write(app.layer, red(1, 1), 0, 0)); } catch (e) { err = e; }
  check(err?.friendly && /locked/.test(err.message), 'a locked layer gives a plain message');
  app.layer.locked = false;
}

/* ---------- a feature filter: in the effects list, applied as one undo step ---------- */
{
  const all = await effectList(app);
  const e = all.find(x => x.id === 'test.invert');
  check(e && e.source === 'ext' && e.group === 'Test', 'the filter is in the effects list');
  check(all.filter(x => x.id === 'test.invert').length === 1, 'only once');
  check(all.find(x => x.id === 'test.same')?.group === 'Adjust', 'an adjustment goes into the Adjust group');
  const n = app.history.index;
  const ok = await applyEffect(app, e, { amount: 100 });
  check(ok && px(app, 3, 3).join() === '0,0,0,255', 'applying it changes the picture: ' + px(app, 3, 3));
  check(app.history.index === n + 1 && app.history.names()[n] === 'Test invert', 'as one undo step');
  check(log.includes('effect:test.invert:100'), 'features hear which effect was applied, with its settings (for actions)');
  await app.undo();
  check(px(app, 3, 3).join() === '255,255,255,255', 'undo takes the filter back');
  // choices given as [id, name] and missing settings get their defaults; out-of-range numbers are kept in range
  await applyEffect(app, e, { amount: 500, mode: 'red' });
  check(px(app, 3, 3).join() === '0,255,255,255', 'choice and range of settings: ' + px(app, 3, 3));
  await app.undo();
  // the selection limits it
  const m = makeMask(app.doc.width, app.doc.height); for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) m.data[y * m.width + x] = 255;
  app.sel = m;
  await applyEffect(app, e, { amount: 100 });
  check(px(app, 3, 3).join() === '0,0,0,255' && px(app, 20, 20).join() === '255,255,255,255', 'only the selection changes');
  await app.undo(); app.sel = null;
  // a filter that hands back its input
  const same = all.find(x => x.id === 'test.same'), before = px(app, 3, 3).join();
  await applyEffect(app, same, {});
  check(px(app, 3, 3).join() === before, 'a filter that returns its input changes nothing and breaks nothing');
  // a size-changing filter grows the layer and the canvas
  const grow = all.find(x => x.id === 'test.grow'), W = app.doc.width;
  check(grow?.sizeChange, 'size-changing filters say so');
  await applyEffect(app, grow, {});
  check(app.doc.width === W + 4, 'a size-changing filter grows the picture: ' + app.doc.width);
  await app.undo();
  check(app.doc.width === W, 'undo puts the size back');
}

/* ---------- menus, shortcuts, panels ---------- */
{
  const menus = app.shell.menus, get = name => menus.find(([n]) => n === name)?.[1];
  const image = await labels(get('Image'));
  check(image.indexOf('Test after canvas size') === image.indexOf('Canvas size…') + 1, 'a menu item after "Canvas size…": ' + image.slice(0, 7).join(' | '));
  check(image[0] === 'Test before crop' && image[1] === '-' && image[2] === 'Crop to selection', 'a menu item before another, with a separator');
  const transform = (await findItem(get('Edit'), 'Transform'))?.sub;
  const tl = await labels(transform);
  check(tl.indexOf('Test transform item') === tl.indexOf('Rotate 180°') + 1, 'a menu item in a submenu (Edit > Transform)');
  const sub = await findItem(get('Edit'), 'Test sub'), deep = sub && await findItem(sub.sub, 'Deep item');
  check(deep && deep.key === 'Ctrl+Alt+Y', 'a new submenu is made when needed, with the shortcut shown');
  const names = menus.map(([n]) => n);
  check(names.indexOf('Tests') === names.indexOf('Help') - 1, 'a new menu goes before Help: ' + names.join(' | '));
  const own = await findItem(get('Tests'), 'Own menu item');
  check(own.disabled() === true && own.checked() === true, 'enabled() and checked() work');
  enabledFlag = true;
  check(own.disabled() === false, '  and change with the state');
  own.run(); check(log.includes('own'), 'running a feature menu item');
  const fxl = await labels(get('Effects'));
  check(fxl.at(-1) === 'Test effects item' && fxl.at(-2) === '-', 'items can be added to a menu that is built when opened (Effects)');
  check(fxl.some(l => l.startsWith('Test (')), 'the filter\'s group shows in the Effects menu: ' + fxl.filter(l => /^Test/.test(l)).join(','));
  const adj = await labels(get('Adjustments'));
  check(adj.includes('Test same'), 'the adjustment shows in the Adjustments menu');
  const items = await ext.allMenuItems();
  check(items.some(i => i.path.join(' > ') === 'Edit > Test sub > Deep item') && items.some(i => i.path.join(' > ') === 'Image > Rotate 90° right'), 'every menu command can be listed (for actions and scripts): ' + items.length);
  // keys
  log.length = 0;
  check(ext.key({ key: 'Y', code: 'KeyY', shiftKey: true }) === true, 'the tool key is taken');
  app.setTool('brush'); await tick();
  ext.key({ key: 'Y', code: 'KeyY', shiftKey: true }); await tick();
  check(app.toolId === 'stamp-test', 'Shift+Y chooses the tool');
  ext.key({ key: 'y', code: 'KeyY', ctrlKey: true, altKey: true }); await tick();
  check(log.includes('deep'), 'a menu item\'s shortcut runs it');
  ext.key({ key: 'F9', code: 'F9', shiftKey: true }); await tick();
  check(log.includes('shortcut'), 'a shortcut runs');
  ext.key({ key: 'F8', code: 'F8', altKey: true }); await tick();
  check(log.includes('cmd:'), 'a command\'s key runs it');
  check(ext.key({ key: 's', code: 'KeyS', ctrlKey: true }) === false, 'a custom key is not taken after Paint\'s own keys');
  check(ext.key({ key: 's', code: 'KeyS', ctrlKey: true }, true) === true, '  but before them when it overrides');
  check(ext.key({ key: 'q', code: 'KeyQ' }) === false, 'other keys are left alone');
  // shortcuts written next to Paint's own menu items with Alt (Ctrl+Alt+C: canvas size, Alt+Ctrl+G: clipping mask)
  const canvasItem = await findItem(get('Image'), 'Canvas size…'), clipItem = await findItem(get('Layer'), 'Create / release clipping mask');
  canvasItem.run = () => log.push('canvas size'); clipItem.run = () => log.push('clip');
  check(ext.menuKey({ key: 'c', code: 'KeyC', ctrlKey: true, altKey: true }) && ext.menuKey({ key: 'g', code: 'KeyG', ctrlKey: true, altKey: true }), 'Ctrl+Alt shortcuts shown in the menus are found');
  await tick();
  check(log.includes('canvas size') && log.includes('clip'), '  and run their items');
  check(!ext.menuKey({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true }), '  other keys are left alone');
  const rows = ext.shortcutRows();
  check(rows.some(([k, v]) => k === 'Shift+Y' && v === 'Test stamp') && rows.some(([k]) => k === 'Shift+F9'), 'the keys are listed for Help > Keyboard shortcuts');
  // panels
  check(ext.panels().some(p => p.id === 'test-panel' && p.name === 'Test') && ext.renderPanel('test-panel') === 'panel body', 'the panel is listed and drawn');
}

/* ---------- formats ---------- */
{
  const f = await decodeFile(app, new File(['12x7'], 'pic.fakepic'));
  check(f?.img?.width === 12 && f.img.height === 7, 'a feature format opens its files');
  const g = await decodeFile(app, new File(['3x2'], 'PIC.FPX'));
  check(g?.img?.width === 3, 'any of its extensions, in any case');
  check(ext.openExtensions().join() === '.fakepic,.fpx', 'Open lists its extensions: ' + ext.openExtensions().join());
  const types = saveFormats(app);
  check(types.some(r => r[0] === 'fakepic' && r[1] === 'Fake picture'), 'Save as offers it');
  const bmp = types.filter(r => r[0] === 'bmp');
  check(bmp.length === 1 && bmp[0][1] === 'BMP picture (test)' && types.indexOf(bmp[0]) === 3, 'a format for a built-in type takes its place');
  const out = await encode(app, 'fakepic');
  check(out && await out.blob.text() === app.doc.width + 'x' + app.doc.height && out.notes[0] === 'fake', 'it saves');
}

/* ---------- commands, data on layers and the document, settings, layer types ---------- */
{
  log.length = 0;
  check(await keptApi.runCommand('test.cmd', { n: 7 }) === 42 && log.includes('cmd:7'), 'a command runs by id with arguments');
  check(keptApi.commands().some(c => c.id === 'test.cmd' && c.key === 'Alt+F8'), 'commands are listed');
  let err = null; try { await keptApi.runCommand('nope'); } catch (e) { err = e; }
  check(err?.friendly, 'an unknown command gives a plain message');
  const l = app.layer, n = app.history.index;
  keptApi.setLayerData(l, 'kind', { a: 1 }, 'Tag the layer');
  check(keptApi.layerData(l, 'kind')?.a === 1 && app.history.index === n + 1 && app.history.names()[n] === 'Tag the layer', 'feature data on a layer is one undo step');
  await app.undo();
  check(keptApi.layerData(l, 'kind') === undefined, 'undo takes the layer data back');
  await app.redo();
  check(keptApi.layerData(l, 'kind')?.a === 1, 'redo puts it back');
  keptApi.setDocData('mode', 'grey', 'Grey mode');
  check(keptApi.docData('mode') === 'grey', 'feature data on the document');
  await app.undo();
  check(keptApi.docData('mode') === undefined, 'undo takes it back');
  keptApi.settings.set('size', 5);
  check(keptApi.settings.get('size') === 5 && keptApi.settings.get('none', 'x') === 'x', 'settings are kept per feature');
  check(ext.layerType('test-type') && !ext.layerType('other'), 'layer types are registered');
  // a layer of a type without pixels: painting and filters say so and change nothing
  const adj = createLayer(app.doc.width, app.doc.height, { name: 'Adjustment' }); adj.ext = { type: 'test-type' };
  keptApi.addLayer(adj);
  check(app.layer === adj && app.paintTarget() === null && app.notes.at(-1)[0] === 'Nothing to paint here.', 'a layer type without pixels cannot be painted on: ' + JSON.stringify(app.notes.at(-1)));
  const inv = (await effectList(app)).find(x => x.id === 'test.invert'), i0 = app.history.index;
  check(await applyEffect(app, inv, {}) === false && app.history.index === i0, '  or filtered');
  await app.undo();
  // a new layer, and taking it away again
  const k = app.doc.layers.length;
  keptApi.addLayer(createLayer(10, 10, { name: 'Added' }));
  check(app.doc.layers.length === k + 1 && app.layer.name === 'Added', 'a feature can add a layer');
  await app.undo();
  check(app.doc.layers.length === k, 'one undo step takes it away');
  // selection
  const m = keptApi.makeMask(); m.data.fill(255, 0, 40);
  keptApi.setSelection(m, 'Test select');
  check(app.sel === m && keptApi.selectionBounds()?.w === 40, 'a feature can set the selection');
  await app.undo();
  check(app.sel === null, 'undo takes the selection back');
}

/* ---------- several documents ---------- */
{
  const first = keptApi.documentState(), w = app.doc.width;
  keptApi.openDocument(createDoc(64, 48), 'second.png');
  check(app.doc.width === 64 && app.fileName === 'second.png' && app.history.steps.length === 0, 'another document opens with its own history');
  const second = keptApi.documentState();
  await keptApi.switchDocument(first);
  check(app.doc.width === w && app.fileName === 'Untitled.png' && app.history.steps.length > 0, 'switching back brings the first one with its history');
  await keptApi.switchDocument(second);
  check(app.doc.width === 64, 'and forth');
  await keptApi.switchDocument(first);
}

/* ---------- the tool object, Paint's options, fonts, files.pick, drawing on a layer ---------- */
{
  app.setTool('brush');
  check(keptApi.activeTool && keptApi.activeTool === app._tool, 'activeTool is the object of the chosen tool');
  keptApi.setOption('shapeSize', 9);
  check(keptApi.option('shapeSize') === 9 && app.opts.shapeSize === 9 && keptApi.option('nothing', 'x') === 'x', 'option / setOption read and change Paint\'s tool options');
  let forced = 0; const so = app.shell.syncOptions; app.shell.syncOptions = f => { if (f) forced++; }; keptApi.refreshOptions(); app.shell.syncOptions = so;
  check(forced === 1, 'refreshOptions builds the options bar again');
  const f0 = keptApi.fonts.length;
  check(keptApi.addFont('Test Font') === true && keptApi.addFont('Test Font') === false && keptApi.addFont('  ') === false && keptApi.fonts.length === f0 + 1 && keptApi.fonts.includes('Test Font'), 'addFont adds a font once; fonts lists them');
  keptApi.fonts.push('Not added'); check(!keptApi.fonts.includes('Not added'), '  fonts is a copy');
  const pf = app.pickFile; let asked = null; app.pickFile = (a, m) => { asked = [a, m]; return Promise.resolve(m ? [] : null); };
  check(await keptApi.files.pick('.ttf') === null && asked[1] === false, 'files.pick gives one file (null when cancelled)');
  check(Array.isArray(await keptApi.files.pick('.png', true)) && asked[1] === true, '  and an array with multiple: true');
  app.pickFile = pf;
  // drawing on a layer's screen picture
  const L = app.layer, seen = [], fn = (ctx, info) => seen.push(info), ctx = { save() {}, restore() {} };
  const off = keptApi.drawOnLayer(L, fn), hook = app.view.extras.get(L)?.at(-1);
  check(typeof hook === 'function', 'drawOnLayer hooks into the layer\'s screen drawing');
  app.view.zoom = 4; app.view.app = app;
  hook(ctx, app.view);
  check(seen.length === 1 && seen[0].layer === L && seen[0].zoom === 4 && seen[0].editing === false && seen[0].styled === false, '  the function gets zoom, layer, editing and styled');
  keptApi.drawOnLayer(L, fn);
  check(app.view.extras.get(L).filter(x => x === hook).length === 1 && (hook(ctx, app.view), seen.length === 2), '  the same function on the same layer is kept once');
  keptApi.addLayer(createLayer(8, 8, { name: 'Drawn' })); const D = app.layer; keptApi.drawOnLayer(D, fn);
  check(app.view.extras.has(D), '  on a new layer too');
  await app.undo();
  check(!app.view.extras.has(D), 'a layer taken away by undo loses its hook (nothing keeps it alive)');
  await app.redo();
  check(app.view.extras.has(D), '  and gets it back with redo');
  await app.undo();
  const offBad = keptApi.drawOnLayer(L, () => { throw new Error('bad drawing'); });
  const said = await quietly(async () => { const hk = app.view.extras.get(L).at(-1); hk(ctx, app.view); hk(ctx, app.view); });
  check(said.length === 1 && seen.length === 4, 'a drawing that fails is left out (one console note), the others still draw: ' + said.length + ' ' + seen.length);
  off(); offBad(); app.view.zoom = 1;
  check(!app.view.extras.has(L), 'the remove functions take them off');
}

/* ---------- a feature that breaks is left out, whole ---------- */
{
  const said = await quietly(async () => {
    const bad = { id: 'test.bad', setup(p) { p.addTool({ id: 'bad-tool', create: () => ({}) }); p.addMenuItem({ menu: 'Image', label: 'Bad item', run() {} }); throw new Error('broken feature'); } };
    const asyncBad = { id: 'test.async', async setup(p) { p.addCommand({ id: 'async.cmd', run() {} }); } };
    const dupTool = { id: 'test.dup', setup(p) { p.addTool({ id: 'stamp-test', create: () => ({}) }); p.addCommand({ id: 'dup.ok', run: () => 1 }); } };
    const a2 = headlessApp([fake, bad, asyncBad, dupTool, fake]);
    check(!a2.ext.tool('bad-tool') && !(await labels(a2.shell.menus.find(([n]) => n === 'Image')[1])).includes('Bad item'), 'a feature whose setup() fails adds nothing');
    check(!a2.ext.commands().some(c => c.id === 'async.cmd'), 'a feature with an async setup() is left out');
    check(a2.ext.tool('stamp-test')?.feature === 'test.fake' && a2.ext.commands().some(c => c.id === 'dup.ok'), 'a taken tool id is refused, the rest of that feature stays');
    check(a2.ext.features.length === 2, 'a feature listed twice is used once: ' + a2.ext.features.map(f => f.feature.id).join(','));
  });
  check(said.length >= 4 && said.every(s => s.startsWith('[paint]')), 'each problem is one console note for developers: ' + said.length);
  const said2 = await quietly(async () => {
    const list = await loadFeatures([() => Promise.reject(new Error('missing file')), async () => ({ default: fake }), async () => ({ default: { id: 'no-setup' } }), () => new Promise(() => {})], { wait: 300 });
    check(list.length === 1 && list[0] === fake, 'a feature file that cannot load, has no setup() or never finishes loading is left out; Paint still starts');
  });
  check(said2.length === 3, 'and says so in the console: ' + said2.length);
}

/* ---------- the features in ext/features.mjs ---------- */
{
  const list = await loadFeatures(FEATURES);
  check(list.length === FEATURES.length, 'every listed feature loads: ' + list.map(f => f.id).join(', '));
  const a3 = headlessApp(list);
  check(a3.ext.features.length === list.length, 'and starts');
  const box = a3.ext.toolbox(TOOLBOX).map(r => r[0]);
  check(box.indexOf('magnifier') === box.indexOf('hand') + 1 && box.indexOf('picker') === box.indexOf('crop') + 1, 'the magnifier and the colour picker are in their old places');
  a3.setTool('magnifier');
  a3.tool.down({ x: 10, y: 10 }); a3.tool.up({ x: 10, y: 10 });
  check(a3.view.zooms.join() === '1', 'the magnifier zooms in on a click');
  a3.tool.down({ x: 10, y: 10, right: true }); a3.tool.up({ x: 10, y: 10, right: true });
  check(a3.view.zooms.join() === '1,-1', '  and out on a right click');
  a3.view.zoom = 1; a3.tool.down({ x: 2, y: 3 }); a3.tool.move({ x: 30, y: 25 }); a3.tool.up({ x: 30, y: 25 });
  check(a3.view.fitted?.w === 28 && a3.view.fitted.h === 22, 'a dragged box fills the window');
  check(a3.view.stage.style.vars['--pt-cursor'] === 'zoom-in', 'with the zoom cursor');
  await a3.ext.features[0].api.step('Paint red', () => a3.ext.features[0].api.write(a3.layer, red(5, 5), 0, 0));
  a3.advanced = true; a3.setTool('picker');
  check(!a3.view.stage.style.vars['--pt-cursor'], 'the picker has the normal cursor');
  a3.tool.down({ x: 2, y: 2 });
  check(a3.colors.fg.join() === '255,0,0,255', 'the colour picker takes colour 1');
  a3.tool.down({ x: 20, y: 20, right: true });
  check(a3.colors.bg.join() === '255,255,255,255', '  and colour 2 with a right click');
  a3.advanced = false; a3.prevTool = 'pencil'; a3.toolId = 'picker'; a3._tool = makeTool(a3, 'picker');
  a3.tool.down({ x: 2, y: 2 });
  check(a3.toolId === 'pencil', 'in the simple view it goes back to the tool used before, like Windows Paint');
  const popts = a3.ext.options('picker');
  check(popts.length >= 2, 'the picker has its options');
  const sample = popts[0].children.find(c => c.tagName === 'SELECT');
  sample.value = '3'; sample.fire('change');
  check(a3.opts.pickSize === 3, 'its Sample option sets Paint\'s own option (as a number): ' + JSON.stringify(a3.opts.pickSize));
  // text and shapes (D2): shape layers are drawn from their shape on the screen, through paint.drawOnLayer
  const sl = createLayer(10, 10, { name: 'Shape' }); sl.shape = { id: 'rect', x0: 0, y0: 0, x1: 10, y1: 10, width: 1, stroke: [0, 0, 0, 255], fill: null };
  a3.ext.features[0].api.addLayer(sl);
  check(a3.view.extras.get(sl)?.length === 1, 'a shape layer gets its sharp screen drawing (drawOnLayer)');
  check(a3.ext.features.find(f => f.feature.id === 'text.fonts')?.api.fonts.length >= 17, 'the fonts feature reads the Font list through paint.fonts');
}

/* ---------- the shared worker queue ---------- */
// A fake worker: answers each job after `ms` (in order), can crash before or after saying it is ready.
function fakeWorker({ ms = 5, crashAtStart = false, crashOn = null } = {}) {
  const w = { onmessage: null, onerror: null, terminated: false, listeners: {}, jobs: 0 };
  w.addEventListener = (t, f) => { (w.listeners[t] ||= []).push(f); };
  w.removeEventListener = () => {};
  const fire = (t, ev) => { for (const f of w.listeners[t] || []) f(ev); if (t === 'message') w.onmessage?.(ev); if (t === 'error') w.onerror?.(ev); };
  w.postMessage = msg => {
    w.jobs++;
    setTimeout(() => {
      if (w.terminated) return;
      if (crashOn !== null && msg.v === crashOn) { fire('error', { message: 'crash', preventDefault() {} }); return; }
      fire('message', { data: { n: msg.n, progress: 0.5 } });
      fire('message', { data: { n: msg.n, value: msg.v * 2 } });
    }, ms);
  };
  w.terminate = () => { w.terminated = true; };
  setTimeout(() => { if (crashAtStart) fire('error', { message: 'cannot start', preventDefault() {} }); else fire('message', { data: { ready: true } }); }, 1);
  return w;
}
{
  // no workers at all: every job says "do it on the page"
  const q0 = new WorkerQueue(() => null);
  let e0 = null; try { await q0.run({ v: 1 }); } catch (e) { e0 = e; }
  check(e0?.fallback, 'without workers a job asks for the page fallback');
  // jobs run one at a time, in order, each with its own progress
  let made = 0; const q = new WorkerQueue(() => { made++; return fakeWorker(); });
  const prog = [];
  const res = await Promise.all([1, 2, 3].map(v => q.run({ v }, { onProgress: p => prog.push(v + ':' + p) })));
  check(res.map(r => r.value).join() === '2,4,6' && made === 1, 'jobs share one worker and come back in order: ' + res.map(r => r.value) + ' / workers ' + made);
  check(prog.join() === '1:0.5,2:0.5,3:0.5', 'each job gets its own progress: ' + prog.join());
  // cancelling a waiting job leaves the others alone
  const acB = new AbortController();
  const pa = q.run({ v: 10 }), pb = q.run({ v: 20 }, { signal: acB.signal }), pc = q.run({ v: 30 });
  acB.abort();
  const [ra, rb, rc] = await Promise.allSettled([pa, pb, pc]);
  check(ra.value?.value === 20 && rb.status === 'rejected' && rb.reason?.name === 'AbortError' && rc.value?.value === 60, 'cancelling a waiting job leaves the others alone');
  // cancelling the running job ends only that one; the next starts in a new worker
  made = 0; const q2 = new WorkerQueue(() => { made++; return fakeWorker({ ms: 30 }); });
  const acR = new AbortController();
  const p1 = q2.run({ v: 1 }, { signal: acR.signal }), p2 = q2.run({ v: 2 }), p3 = q2.run({ v: 3 });
  setTimeout(() => acR.abort(), 10);
  const r = await Promise.allSettled([p1, p2, p3]);
  check(r[0].reason?.name === 'AbortError' && r[1].value?.value === 4 && r[2].value?.value === 6, 'cancelling the running job ends only that one');
  check(made === 2, '  and the next job runs in a fresh worker: ' + made);
  // a worker that cannot start: this job and later ones fall back to the page
  const q3 = new WorkerQueue(() => fakeWorker({ crashAtStart: true }));
  const f3 = await Promise.allSettled([q3.run({ v: 1 }), q3.run({ v: 2 })]);
  check(f3.every(x => x.reason?.fallback) && q3.broken, 'a worker that cannot start: the jobs fall back to the page');
  let e4 = null; try { await q3.run({ v: 3 }); } catch (e) { e4 = e; }
  check(e4?.fallback, '  later jobs too, at once');
  // a crash in the middle: only that job falls back, the next one gets a new worker
  made = 0; const q4 = new WorkerQueue(() => { made++; return fakeWorker({ crashOn: 2 }); });
  const f4 = await Promise.allSettled([q4.run({ v: 1 }), q4.run({ v: 2 }), q4.run({ v: 3 })]);
  check(f4[0].value?.value === 2 && f4[1].reason?.fallback && f4[2].value?.value === 6 && made === 2, 'a crash ends only the job it happened in: ' + JSON.stringify(f4.map(x => x.value?.value ?? (x.reason?.fallback ? 'fallback' : String(x.reason)))) + ' workers ' + made);
}

/* ---------- saving: one rule for which format wins, save transforms (paint.docForSaving), save handlers, flatten hooks ---------- */
{
  const warns = [], warn = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  const save1 = () => ({ blob: new Blob(['one']), notes: [] }), save2 = () => ({ blob: new Blob(['two']), notes: [] });
  const app = headlessApp([
    { id: 'test.first', setup(p) { p.addFormat({ id: 'first.psd', name: 'First PSD', ext: 'psd', mime: 'image/x-first', layered: true, save: save1 }); } },
    { id: 'test.second', setup(p) { p.addFormat({ id: 'second.psd', name: 'Second PSD', ext: ['psd', 'psb'], mime: 'image/x-second', open: () => null, save: save2 }); } },
  ]);
  console.warn = warn;
  check(app.ext.format('psd', 'save').spec.id === 'first.psd' && saveFormats(app).find(r => r[0] === 'psd')[1] === 'First PSD' && saveFormats(app).filter(r => r[0] === 'psd').length === 1, 'two features save .psd: the first one listed wins in format() and in the Save as list alike');
  check(app.ext.format('psd', 'open').spec.id === 'second.psd' && app.ext.format('psb', 'save').spec.id === 'second.psd', '  the second still opens .psd (nobody else does) and saves .psb');
  check(warns.some(w => /test\.second/.test(w) && /test\.first/.test(w) && /\.psd/.test(w) && /addSaveTransform/.test(w)) && !warns.some(w => /\.psb/.test(w)), '  and a warning names both features and points to addSaveTransform: ' + warns.join(' | '));
  check(new TextDecoder().decode(await (await encode(app, 'psd')).blob.arrayBuffer()) === 'one', '  Save as PSD uses the first one');
}
{
  const seen = [];
  const app = headlessApp([
    { id: 'test.transform', setup(p) {
      p.addSaveTransform(async (doc, info) => {
        await null; seen.push([info.ext, info.layered, doc.layers.length]);
        doc.layers.forEach((c, i) => { const l = info.source(c); if (l?.ext?.type === 'test.special') { doc.layers[i] = { ...c, data: new Uint8ClampedArray(c.data.length).fill(7) }; delete doc.layers[i].ext; info.note('Special layers were saved as pixels.'); info.note('Special layers were saved as pixels.'); } });
      });
    } },
    { id: 'test.broken', setup(p) { p.addSaveTransform(() => { throw new Error('boom'); }); p.addSaveTransform(doc => { doc.layers.pop(); }); } },
  ]);
  app.addLayer(createLayer(40, 30, { name: 'Special' }), null, 'Special'); app.doc.layers[1].ext = { type: 'test.special', x: 1 };
  const warns = [], warn = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  const d = await app.docForSaving({ ext: 'PSD' });
  console.warn = warn;
  check(seen.length === 1 && seen[0][0] === 'psd' && seen[0][1] === true && seen[0][2] === 2, 'a save transform gets the copy, the type written (lower case) and layered: ' + JSON.stringify(seen));
  check(d.layers[1].data[0] === 7 && !d.layers[1].ext && app.doc.layers[1].ext.type === 'test.special' && app.doc.layers[1].data[0] === 0, '  it changes the copy only (the picture keeps its special layer)');
  check(d.layers[0].name === 'Background' && d.layers[0] !== app.doc.layers[0] && d.notes.length === 1 && d.notes[0] === 'Special layers were saved as pixels.', '  copies of the other layers, and one note (said once): ' + JSON.stringify(d.notes));
  check(warns.some(w => /test\.broken/.test(w) && /failed/.test(w)) && warns.some(w => /number of layers/.test(w)), '  a transform that fails, or drops a layer, is left out (and named in a warning): ' + warns.length);
  const api = app.ext.features[0].api;
  console.warn = () => {}; const d2 = await api.docForSaving({ ext: 'ora' }); console.warn = warn; check(seen.at(-1)[0] === 'ora' && d2.layers[1].data[0] === 7, 'paint.docForSaving({ ext }) gives the same copy to a feature\'s writer');
  // a save handler claims Save (Ctrl+S, File > Save, the Save of a close question) for one document
  let calls = 0, answer = true; const doc = app.doc;
  api.setSaveHandler(doc, async () => { calls++; return answer; });
  app.saveAs = async () => { calls += 100; return true; };
  check(await app.save() === true && calls === 1, 'setSaveHandler: Save on that document runs the handler (true: saved)');
  answer = undefined; check(await app.save() === false && calls === 2, '  anything but true counts as not saved (a close question stays)');
  app.saveHandlers.delete(doc); api.setSaveHandler(doc, async () => { throw new Error('boom'); });
  const cerr = console.error; console.error = () => {}; const failed = await app.save(); console.error = cerr;
  check(failed === false && app.notes.some(n => /could not be saved/.test(n[0])), '  a handler that fails: not saved, a plain message');
  api.setSaveHandler(doc, null); calls = 0; await app.save();
  check(calls === 100, '  setSaveHandler(doc, null) gives Save back to Paint');
  delete app.saveAs;
}
{
  const app = headlessApp([{ id: 'test.flatten', setup(p) { p.addFlattenHook((doc, r) => doc === p.doc ? { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4).fill(9) } : null); } }]);
  const other = createDoc(4, 4);
  check(flattenRegion(app.doc, { x: 0, y: 0, w: 2, h: 2 }).data[0] === 9 && flattenRegion(other, { x: 0, y: 0, w: 2, h: 2 }).data[0] === 255, 'addFlattenHook: Paint\'s flatten uses the feature\'s picture where it gives one, else its own');
  app.ext.emit('close');
  check(flattenRegion(app.doc, { x: 0, y: 0, w: 2, h: 2 }).data[0] === 255, '  the hook goes when Paint closes');
}

/* ---------- helpers promoted into the API (round 3): documents, effects, pixels version, history steps, whole-picture event, guides, floats, picture data ---------- */
{
  const app = headlessApp([{ id: 'test.api3', setup(p) { p.addPictureData({ id: 'test.notes', get: doc => doc.__notes, set: (doc, v) => { doc.__notes = v; } }); } }], { w: 40, h: 30 });
  installPathCommands(app); await new Promise(r => setTimeout(r, 0));
  const api = app.ext.features[0].api, D = api.documents;
  // documents without the tabs feature: one picture
  check(D.list().length === 1 && D.active === 1 && D.tabs === false && D.get(1).width === 40 && D.get(2) === null && await D.switch(1) === true && await D.close(1) === false, 'documents without tabs: one picture, nothing to switch or close');
  check(api.addDocument(createDoc(8, 6), 'tab.png', { newTab: true }) === null && app.doc.width === 40, '  addDocument({ newTab }) without tabs: null, the open picture stays');
  const keep = app.doc; check(api.addDocument(createDoc(8, 6), 'new.png', { changed: true }) === 1 && app.doc.width === 8 && app.fileName === 'new.png' && app.dirty, '  addDocument() opens it in place; changed: true counts as unsaved');
  app.openDoc(keep, 'Untitled.png');
  // with a provider (the tabs feature)
  const calls = []; api.provideDocuments({ list: () => [{ id: 1, active: false }, { id: 7, active: true }], active: 7, tabsOn: () => true, switchTo: async id => { calls.push('switch ' + id); return true; }, close: async id => { calls.push('close ' + id); return true; }, drop: async id => { calls.push('drop ' + id); return true; }, addTemp: (doc, name) => { calls.push('temp ' + name); return 9; }, onChange: () => () => {} });
  const D2 = api.documents;
  check(D2.tabs && D2.active === 7 && D2.list().length === 2 && api.addDocument(createDoc(4, 4), 'b.png', { newTab: true }) === 9 && await D2.close(7, { discard: true }) && await D2.close(1) && await D2.switch(1), 'documents with tabs go to the tabs feature');
  check(calls.join() === 'temp b.png,drop 7,close 1,switch 1', '  addTemp, drop (discard), close (asks), switch: ' + calls.join());
  api.provideDocuments(null); check(api.documents.list().length === 1, '  provideDocuments(null): back to one picture');
  // pixels version and history steps
  const v0 = api.pixelsVersion, seen = []; const off = api.on('pixels', e => seen.push(e.version));
  await api.step('Paint', () => { const L = api.layer; api.touch(L, { x: 2, y: 3, w: 4, h: 2 }); L.data[(3 * L.width + 2) * 4] = 1; });
  const v1 = api.pixelsVersion, st = api.historyStep();
  check(v1 !== v0 && seen.includes(v1), 'pixelsVersion changes after a step that changes pixels, with a "pixels" event');
  check(st.name === 'Paint' && st.layers.length === 1 && st.layers[0].layer === api.layer && !st.layers[0].mask && st.layers[0].rect.x === 0 && st.layers[0].rect.w >= 6 && !st.structure && !st.selection, '  historyStep(): the layer whose pixels it changed, and the box: ' + JSON.stringify({ ...st, layers: st.layers.map(x => x.rect) }));
  api.pathStep('New path', () => { const pth = { name: 'P', closed: false, points: [{ x: 1, y: 1, hx: 0, hy: 0 }, { x: 9, y: 9, hx: 0, hy: 0 }] }; api.paths.push(pth); api.selectPath(pth); });
  check(api.pixelsVersion === v1 && api.historyStep().structure === true && api.currentPath === api.paths[0], '  a path step does not change it (and pathStep(name, fn) made the step, selectPath set the current path)');
  await app.undo(); await app.undo(); check(api.pixelsVersion !== v1, '  undo of a pixel step changes it');
  await app.redo(); await app.redo(); off();
  // pathStep(name) for a drag
  let h = api.pathStep('Move anchor points'); api.paths[0].points[0].x = 5; h.end(); h.end();
  check(app.history.names().at(-1) === 'Move anchor points' && api.paths[0].points[0].x === 5, 'pathStep(name) opens a step for a drag: end() makes it (once)');
  h = api.pathStep('Move anchor points'); api.paths[0].points[0].x = 30; h.cancel();
  check(api.paths[0].points[0].x === 5 && app.history.names().filter(n => n === 'Move anchor points').length === 1, '  cancel() puts the paths back, no step');
  check(api.subpathsOf(api.paths[0]).length === 1 && api.pathPolygons(api.paths[0])[0].length >= 2 && api.pathMask({ name: 'q', closed: true, points: [{ x: 2, y: 2, hx: 0, hy: 0 }, { x: 12, y: 2, hx: 0, hy: 0 }, { x: 12, y: 12, hx: 0, hy: 0 }, { x: 2, y: 12, hx: 0, hy: 0 }] }).data[7 * 40 + 7] === 255, 'subpathsOf, pathPolygons and pathMask (default: the picture size)');
  // whole-picture changes carry their matrix; listeners work inside the step
  const evs = []; const off2 = api.on('picture-transform', e => { evs.push({ ...e, open: app.history.active }); const L = api.layers[0]; api.setLayer(L, { ext: { ...(L.ext || {}), turned: (L.ext?.turned || 0) + 1 } }); });
  await app.rotateImage(90); off2();
  check(evs.length === 1 && evs[0].name === 'Rotate right' && JSON.stringify(evs[0].matrix) === '[0,1,-1,0,30,0]' && evs[0].width === 30 && evs[0].height === 40 && evs[0].oldWidth === 40 && evs[0].oldHeight === 30 && evs[0].open, '"picture-transform": name, matrix, sizes, inside the open step: ' + JSON.stringify(evs[0]));
  check(api.layers[0].ext.turned === 1 && api.paths[0].points[0].x === 30 - 1 && app.history.names().at(-1) === 'Rotate right', '  a listener\'s change and the paths are part of that one step');
  await app.undo(); check(!api.layers[0].ext?.turned && app.doc.width === 40 && api.paths[0].points[0].x === 5, '  and undo takes it all back');
  // effects
  const list = await api.effectList(), inv = list.find(e => e.id === 'threshold');
  check(list.length > 20 && inv, 'effectList(): Paint\'s effects (' + list.length + '), e.g. ' + inv?.id);
  check(await api.applyEffect('no-such-effect') === false, '  applyEffect(unknown id): false');
  const before = api.layer.data.slice(), nSteps = app.history.index;
  check(await api.applyEffect(inv.id, {}) === true && api.layer.data.some((v, k) => v !== before[k]) && app.history.index === nSteps + 1, '  applyEffect(id) changes the picture as one step: ' + app.history.names().at(-1));
  const img = { width: 2, height: 1, data: new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 255]) }, out = await api.runEffect(inv.id, img, {});
  check(out.width === 2 && out.data.some((v, k) => v !== img.data[k]) && img.data[0] === 10 && await api.runEffect('no-such-effect', img) === null, 'runEffect(id, image): a new image (the given one unchanged), null for an unknown effect');
  let run = api.effectRunner(inv.id, () => {}); for (let k = 0; !run && k < 40; k++) { await new Promise(r => setTimeout(r, 50)); run = api.effectRunner(inv.id); }
  check(typeof run === 'function' && run(img, {})?.width === 2 && api.effectRunner('no-such-effect') === null, 'effectRunner(id): runs at once (null for an unknown effect)');
  // guides, selected layers, status
  api.setGuides([{ axis: 'x', pos: 10 }, { axis: 'y', pos: '5' }, { axis: 'z', pos: 1 }, null]); app.view.guides = app.view.guides || [];
  check(JSON.stringify(api.guides) === '[{"axis":"x","pos":10},{"axis":"y","pos":5}]', 'guides / setGuides (bad ones left out): ' + JSON.stringify(api.guides));
  app.notes.length = 0; api.status('Hello.'); api.lockedNote(); check(app.notes[0][0] === 'Hello.' && /locked/.test(app.notes[1][0]) && Array.isArray(api.selectedLayers()), 'status(), lockedNote(), selectedLayers()');
  check(JSON.stringify(api.files.sniffSize(new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 0, 0, 0, 0, 200]))) === '{"w":256,"h":200}', 'files.sniffSize(bytes): a PNG\'s size from its header');
  // floating pictures (the page's Float is stood in for: it needs a canvas)
  app.floatImage = function (fimg, x, y, name, layer) { this.beginStep(name); this.float = { img: fimg, x, y, layer, name, quad: null, matrix: () => [2, 0, 0, 2, x, y], remove() {} }; return this.float; };
  const nLayers = api.layers.length, fl = api.float(red(4, 4), { x: 3, y: 2, name: 'Paste into', newLayer: 'Pasted', mask: { x: 0, y: 0, width: 40, height: 30, data: new Uint8Array(1200).fill(255) } });
  check(fl.active && api.layers.length === nLayers + 1 && fl.layer.name === 'Pasted' && fl.layer.mask && app.float.layer === fl.layer && app.history.active, 'float(img, { newLayer, mask }): a new layer with its mask, in the float\'s open step');
  fl.cancel(); check(!fl.active && api.layers.length === nLayers && !app.history.active, '  cancel() takes the layer away again');
  const pr = api.transformImage(red(4, 4), { x: 5, y: 6, hide: api.layer }); await new Promise(r => setTimeout(r, 0));
  check(app.float && api.layer.width === 1, 'transformImage(): handles round the picture, hide shows the layer empty meanwhile');
  await app.commitFloat(); const res = await pr;
  check(JSON.stringify(res) === '{"matrix":[2,0,0,2,5,6],"quad":null}' && api.layer.width === 40 && !app.history.active && !app.float, '  put down: { matrix, quad }, nothing drawn, the layer as before: ' + JSON.stringify(res));
  const pr2 = api.transformImage(red(4, 4)); await new Promise(r => setTimeout(r, 0)); await app.undo();
  check(await pr2 === null && !app.float, '  Undo (or Esc) while it floats: null');
  // picture data (kept elsewhere by a feature) for copies that keep everything
  app.doc.__notes = ['a']; check(JSON.stringify(api.pictureData()) === '{"test.notes":["a"]}', 'pictureData(): every feature\'s addPictureData');
  const d2 = createDoc(2, 2); api.restorePictureData({ 'test.notes': ['b'], other: 1 }, d2); check(d2.__notes[0] === 'b', '  restorePictureData() gives it back');
  delete app.floatImage;
}

/* ---------- core fixes found by the retouch and transform groups (round 4) ---------- */
{
  // the bucket with anti-aliasing: a white field left of a black line; the pixels along the edge get in-between values
  const app = headlessApp([], { w: 12, h: 6 }), L = app.doc.layers[0];
  for (let y = 0; y < 6; y++) for (let x = 0; x < 12; x++) L.data.set(x === 6 ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * 12 + x) * 4);
  app.colors.fg = [0, 0, 255, 255]; app.opts.antialias = true; app.opts.tolerance = 25;
  app.setTool('fill'); app._tool.down({ x: 2.5, y: 2.5 });
  const row = x => Array.from(getPixel(L, x, 2));
  check(row(2).join() === '0,0,255,255' && row(9).join() === '255,255,255,255', 'the bucket fills the field: ' + row(2) + ' / ' + row(9));
  check(row(5)[0] > 0 && row(5)[0] < 255 && row(6)[2] > 0 && row(6)[2] < 255, '  anti-aliased: the pixels on both sides of the edge are mixed (Windows Paint and Photoshop): ' + row(5) + ' | ' + row(6));
  await app.undo();
  app.opts.antialias = false; app._tool.down({ x: 2.5, y: 2.5 });
  check(row(5).join() === '0,0,255,255' && row(6).join() === '0,0,0,255', '  without anti-aliasing: hard edges ' + row(5) + ' | ' + row(6));
  // the magic wand: a soft selection edge with anti-aliasing on
  app.opts.antialias = true; app.setTool('wand'); app._tool.down({ x: 9.5, y: 2.5 });
  const sv = x => app.sel ? app.sel.data[2 * 12 + x] : -1;
  check(sv(9) === 255 && sv(7) > 0 && sv(7) < 255 && sv(6) > 0 && sv(6) < 255 && sv(2) === 0, 'the magic wand\'s anti-aliasing softens the selection edge: ' + [sv(2), sv(6), sv(7), sv(9)]);
  // selectionIn: the selection cut to a box; all 255 when nothing is selected (nothing selected = everything, as for effects)
  const api = app.ext.features.length ? app.ext.features[0].api : new PaintApi(app.ext, { id: 'test.r4' }, null);
  app.sel = null; check([...api.selectionIn({ x: 0, y: 0, w: 2, h: 1 })].join() === '255,255', 'selectionIn() without a selection: everything (255)');
  const sm = makeMask(12, 6); sm.data[0] = 9; app.sel = sm;
  check([...api.selectionIn({ x: -1, y: 0, w: 3, h: 1 })].join() === '0,9,0', '  with one: its values, 0 outside the picture');
  app.sel = null;
  // maskIn: null for a layer mask that is switched off (it does not apply), its bytes with evenIfOff (to move or resize it too)
  L.mask = { x: 1, y: 1, width: 2, height: 1, data: new Uint8Array([7, 8]), background: 255, enabled: false };
  check(api.maskIn(L, { x: 0, y: 1, w: 4, h: 1 }) === null, 'maskIn(): null while the mask is switched off');
  check([...api.maskIn(L, { x: 0, y: 1, w: 4, h: 1 }, { evenIfOff: true })].join() === '255,7,8,255', '  evenIfOff: its bytes all the same (the background outside its box)');
  const shown = flattenRegion(app.doc, { x: 1, y: 1, w: 1, h: 1 }).data[3]; L.mask.enabled = true; const hidden = flattenRegion(app.doc, { x: 1, y: 1, w: 1, h: 1 }).data[3];
  check(shown === 255 && hidden === 7, '  and the picture ignores a switched-off mask: ' + [shown, hidden]);
  delete L.mask;
  // runInWorker: a worker's { error } becomes a friendly error (its plain sentence); keepErrors hands the answer back
  const api2 = new PaintApi(app.ext, { id: 'test.worker' }, null), realQueue = app.ext.queue;
  app.ext.queue = () => ({ run: async () => ({ n: 1, error: 'The edges of this picture could not be found.' }) });
  let err = null; try { await api2.runInWorker('x.mjs', {}); } catch (e) { err = e; }
  check(err?.friendly === true && err.message === 'The edges of this picture could not be found.', 'runInWorker(): a worker that answers { error } throws a friendly error: ' + err?.message);
  check((await api2.runInWorker('x.mjs', {}, { keepErrors: true })).error === 'The edges of this picture could not be found.', '  keepErrors: true gives the answer back to read');
  app.ext.queue = () => ({ run: async () => { throw Object.assign(new Error('no worker'), { fallback: true }); } });
  check(await api2.runInWorker('x.mjs', {}, { fallback: () => 'on the page' }) === 'on the page', '  no worker: the fallback does the work on the page');
  app.ext.queue = realQueue;
}

/* ---------- tool groups (Photoshop-style toolbox slots) ---------- */
{
  const IDS = ['move', 'marquee', 'lasso', 'quick-select', 'crop', 'eyedropper', 'healing', 'brush', 'clone', 'history', 'eraser', 'fill', 'blur', 'dodge', 'pen', 'type', 'path-select', 'shape', 'hand', 'zoom'];
  check(Object.values(TOOL_GROUPS).every(g => IDS.includes(g)) && TOOLBOX.every(([id]) => TOOL_GROUPS[id]), 'every built-in tool has one of the agreed group ids');
  const warn = console.warn; console.warn = () => {};
  const app = headlessApp([{ id: 'test.groups', setup(p) {
    p.addTool({ id: 'bg-eraser', name: 'Background eraser', icon: '⌧', group: 'eraser', after: 'eraser', create: () => ({}) });
    p.addTool({ id: 'lonely', name: 'Lonely', icon: '?', create: () => ({}) });
  } }, { id: 'test.badgroup', setup(p) { p.addTool({ id: 'bad-group', name: 'Bad', group: 'Not a group', create: () => ({}) }); } }]);
  console.warn = warn;
  const slots = toolSlots(app), of = g => slots.find(s => s.group === g)?.tools.map(r => r[0]).join();
  check(of('eraser') === 'eraser,bg-eraser', 'a feature tool with a group goes into that group\'s slot: ' + of('eraser'));
  check(of('marquee') === 'select-rect,select-ellipse' && of('lasso') === 'select-free,select-poly' && of('brush') === 'brush,pencil' && of('fill') === 'fill,gradient' && of('blur') === 'blur,sharpen,smudge' && of('dodge') === 'dodge,burn,sponge' && of('shape') === 'line,curve,shape', 'Paint\'s own tools are in their groups, in Photoshop\'s order');
  check(slots.at(-1).group === null && slots.at(-1).tools.map(r => r[0]).join() === 'lonely', 'a tool without a group has a slot of its own');
  check(new Set(slots.filter(s => s.group).map(s => s.group)).size === slots.filter(s => s.group).length, 'one slot per group');
  check(slots.map(s => s.group).slice(0, 5).join() === 'move,marquee,lasso,quick-select,crop', 'the slots start like Photoshop\'s toolbox');
  check(!app.ext.tool('bad-group'), 'a group that is not a group id is refused (the feature is left out)');
}

/* ---------- paths follow whole-picture changes (rotate, flip, resize, any angle, skew, canvas size, crop); undo brings them back ---------- */
{
  const app = headlessApp([], { w: 40, h: 30 }); installPathCommands(app); await new Promise(r => setTimeout(r, 0));
  // a red 3 x 3 block centred on the first anchor (10.5, 5.5): after every change that anchor must still be on it
  const L = app.doc.layers[0]; for (let y = 4; y <= 6; y++) for (let x = 9; x <= 11; x++) L.data.set([255, 0, 0, 255], (y * L.width + x) * 4);
  const redAt = () => { const l = app.doc.layers[0]; let sx = 0, sy = 0, sw = 0; for (let y = 0; y < l.height; y++) for (let x = 0; x < l.width; x++) { const o = (y * l.width + x) * 4, w = l.data[o + 3] / 255 * Math.max(0, l.data[o] - Math.max(l.data[o + 1], l.data[o + 2])) / 255; sx += w * (l.x + x + 0.5); sy += w * (l.y + y + 0.5); sw += w; } return [sx / sw, sy / sw]; };
  const mk = () => ({ name: 'Outline', closed: true, points: [{ x: 10.5, y: 5.5, hx: 4, hy: 0 }, { x: 30, y: 5, hx: 0, hy: 0, ix: -2, iy: 3 }, { x: 20, y: 25, hx: 0, hy: 0 }],
    subs: [{ points: [{ x: 15, y: 10, hx: 1, hy: 1 }, { x: 18, y: 10, hx: 0, hy: 0 }, { x: 16, y: 14, hx: 0, hy: 0 }], closed: true, op: 'subtract' }] });
  app.pathStep('New path', () => { const p = mk(); app.paths.push(p); app.currentPath = p; });
  const norm = () => JSON.stringify(app.paths.map(clonePath)), orig = norm(); // (copies have their keys in one order)
  const q = (k, s = 0) => (s ? app.paths[0].subs[s - 1] : app.paths[0]).points[k];
  const at = (p, x, y, e = 1e-6) => Math.abs(p.x - x) < e && Math.abs(p.y - y) < e;
  const hd = (p, hx, hy, ix, iy) => Math.abs(p.hx - hx) < 1e-9 && Math.abs(p.hy - hy) < 1e-9 && (ix === undefined ? p.ix === undefined : Math.abs(p.ix - ix) < 1e-9 && Math.abs(p.iy - iy) < 1e-9);
  const offRed = (e = 0.6) => { const [x, y] = redAt(), p = q(0); return Math.hypot(p.x - x, p.y - y) < e ? '' : `anchor ${p.x.toFixed(2)},${p.y.toFixed(2)}, red ${x.toFixed(2)},${y.toFixed(2)}`; };
  const back = async name => { await app.undo(); check(norm() === orig && app.currentPath === app.paths[0] && app.doc.width === 40 && app.doc.height === 30, name + ': undo brings back the picture and the paths of before'); };
  // quarter turn right: (x, y) -> (H - y, x)
  await app.rotateImage(90);
  check(app.doc.width === 30 && app.doc.height === 40 && app.paths.length === 1 && app.currentPath === app.paths[0], 'rotate 90: the path stays (and stays the current path)');
  check(at(q(0), 24.5, 10.5) && hd(q(0), 0, 4) && at(q(1), 25, 30) && hd(q(1), 0, 0, -3, -2) && at(q(0, 1), 20, 15) && hd(q(0, 1), -1, 1) && app.paths[0].subs[0].op === 'subtract', 'rotate 90: anchors and handles of every sub-path turn with the picture ' + JSON.stringify(app.paths[0].points.slice(0, 2)));
  check(!offRed(), 'rotate 90: the path is on the same part of the picture ' + offRed());
  const turned = norm();
  await back('rotate 90');
  await app.redo(); check(norm() === turned && app.doc.width === 30, 'rotate 90: redo turns the paths again'); await app.undo();
  await app.rotateImage(-90); check(at(q(0), 5.5, 29.5) && hd(q(0), 0, -4) && !offRed(), 'rotate 90 left ' + offRed()); await back('rotate left');
  await app.rotateImage(180); check(at(q(0), 29.5, 24.5) && hd(q(0), -4, 0) && hd(q(1), 0, 0, 2, -3) && !offRed(), 'rotate 180 ' + offRed()); await back('rotate 180');
  await app.flipImage('h'); check(at(q(0), 29.5, 5.5) && hd(q(0), -4, 0) && hd(q(1), 0, 0, 2, 3) && !offRed(), 'flip horizontal ' + offRed()); await back('flip horizontal');
  await app.flipImage('v'); check(at(q(0), 10.5, 24.5) && hd(q(0), 4, 0) && hd(q(1), 0, 0, -2, -3) && !offRed(), 'flip vertical ' + offRed()); await back('flip vertical');
  await app.resizeImage(80, 60); check(app.doc.width === 80 && at(q(0), 21, 11) && hd(q(0), 8, 0) && hd(q(1), 0, 0, -4, 6) && !offRed(1), 'resize to twice the size ' + offRed(1)); await back('resize');
  const d01 = () => Math.hypot(q(1).x - q(0).x, q(1).y - q(0).y), d0 = d01();
  await app.rotateImage(30); check(app.doc.width > 40 && Math.abs(d01() - d0) < 1e-9 && Math.abs(Math.hypot(q(0).hx, q(0).hy) - 4) < 1e-9 && !offRed(), 'rotate 30°: the path turns about the picture centre, sizes kept ' + offRed()); await back('rotate 30°');
  await app.skewImage(15, 0); check(app.doc.width > 40 && !offRed(), 'skew ' + offRed()); await back('skew');
  await app.canvasSize(50, 40, 'c'); check(app.doc.width === 50 && at(q(0), 15.5, 10.5) && hd(q(0), 4, 0) && !offRed(), 'canvas size (centred) ' + offRed()); await back('canvas size');
  await app.cropTo({ x: 5, y: 2, w: 30, h: 25, angle: 0 }); check(app.doc.width === 30 && at(q(0), 5.5, 3.5) && !offRed(), 'crop ' + offRed()); await back('crop');
  await app.cropTo({ x: 4, y: 1, w: 30, h: 25, angle: 12 }); check(app.doc.width === 30 && !offRed(), 'crop with an angle ' + offRed()); await back('crop with an angle');
  // a path change after a turn, then undo twice
  await app.rotateImage(90); app.renamePath(app.paths[0], 'Renamed');
  await app.undo(); check(app.paths[0].name === 'Outline' && at(q(0), 24.5, 10.5), 'undo of a path change after a turn brings back the turned path');
  await back('rotate, then rename');
  // the canvas growing to hold an effect's result (fitCanvasTo, inside the effect's step) moves the paths with the picture
  app.beginStep('Grow'); app.fitCanvasTo({ x: -10, y: -4, w: 20, h: 20 }); app.endStep();
  check(app.doc.width === 50 && app.doc.height === 34 && at(q(0), 20.5, 9.5) && !offRed(), 'the canvas growing left and up moves the paths ' + offRed());
  await app.undo(); check(norm() === orig && app.doc.width === 40, 'canvas growth: undo brings back the paths of before');
  // without paths a whole-picture change keeps no path data
  const b = headlessApp([], { w: 20, h: 10 }); installPathCommands(b);
  await b.rotateImage(90); check(b.paths.length === 0 && !b.doc.ext?.paths && b.history.index === 1, 'without paths a turn is a plain step');
  await b.undo(); check(b.doc.width === 20 && b.paths.length === 0, '  and undo works');
}

console.log(`paint extension points: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
