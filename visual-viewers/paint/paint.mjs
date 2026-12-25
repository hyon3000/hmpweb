// Paint (File > Tools > Paint): Windows Paint, with the layers, selections, transforms, adjustments and effects of
// Photoshop and GIMP. This module holds the picture, the history, the selection and every command; paint-shell.mjs
// builds the window (menus, ribbon, toolbox, panels, status bar) and the dialogs.
import { createDoc, createLayer, copyLayer, layerRect, intersect, union, readRegion, writeRegion, growLayer, compositeInto, contentBounds, History, getPixel, flattenRegion } from './paint-doc.mjs?v=87b894ff';
import { makeMask, cloneMask, combine, invertMask, isEmpty, maskBounds, featherMask, smoothMask, growMask, shrinkMask, borderMask, floodMask } from './paint-mask.mjs?v=f048b3f6';
import { affine, chain, translate, rotation, scaling, skewing, bounds as mBounds, pixelBox, rotate90, flipH, flipV, resize as resizeImg, decompose, apply as applyM } from './paint-geom.mjs?v=30277c2e';
import { renderGradient, putThrough, solidImage, patternImage, makePattern } from './paint-fill.mjs?v=ef2b0380';
import { View, composite } from './paint-view.mjs?v=559e5be6';
import { attachPointer, makeTool, Float, selHandles } from './paint-tools.mjs?v=6ff4752f';
import { h, openDialog } from './paint-ui.mjs?v=ff480f9c';
import { installLayerCommands, installPathCommands, addLayers } from './paint-layers.mjs?v=fec5ddf4';
import { effectList, effectDialog, gallery, repeatLast, fadeLast } from './paint-effects.mjs?v=c1786244';
import { decodeFile, docFromImage, viewerPicture, encode, writeFile, saveAsDialog, saveFormats, writeClipboard, readClipboard, printPicture, maxPixels, extOf, baseName, imageOfCanvas } from './paint-files.mjs?v=6e038783';
import { buildShell } from './paint-shell.mjs?v=72c8d443';
import { loadFeatures, Ext } from './ext/index.mjs?v=fb98e9f9';

// The features listed in ext/features.mjs (tools, menus, panels, filters, formats... added through ext/index.mjs).
const FEATURES = await loadFeatures();

export const DEFAULT_OPTS = {
  brush: 'brush', size: 8, pencilSize: 1, opacity: 100, flow: 100, hardness: 80, hardnessSet: false, spacing: 25, spacingSet: false,
  eraserSoft: false, eraseTransparent: false, aligned: true, range: 'midtones', exposure: 50, spongeMode: 'desaturate', strength: 50,
  pressureSize: true, pressureOpacity: false, tolerance: 25, contiguous: true, sampleAll: false, antialias: true, fillWith: 'colour',
  pattern: 'checker', patternSize: 16, fillOpacity: 100, selMode: 'new', transparentSel: false, autoSelect: false, feather: 0,
  font: 'Segoe UI', textSize: 24, bold: false, italic: false, underline: false, strike: false, align: 'left', textOpaque: false,
  shape: 'rect', outline: 'fg', fillMode: 'none', shapeSize: 3, dash: 'solid', radius: 16, shapeLayers: false,
  gradType: 'linear', gradPreset: 'fg-bg', gradReverse: false, gradRepeat: 'none', gradDither: true, gradOpacity: 100, gradStops: null,
  cropRatio: 'free', filter: 'bicubic', pickSize: 1,
};
const PREFS = 'hmp-paint-prefs';
const friendly = m => Object.assign(new Error(m), { friendly: true });
const docRect = d => ({ x: 0, y: 0, w: d.width, h: d.height });
const contains = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
const MAX_SIDE = 16384;

export function mount(dialog) {
  const app = new App(dialog);
  return {
    app,
    onOpen: () => app.onOpen(),
    onClose: () => app.onClose(),
    confirmClose: () => app.confirmClose(),
    openFile: f => app.openFile(f),
  };
}

export class App {
  constructor(dialog) {
    this.dialog = dialog;
    this.opts = { ...DEFAULT_OPTS, ...loadPrefs().opts };
    this.advanced = !!loadPrefs().advanced;
    this.units = loadPrefs().units || 'px';
    this.colors = { fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] };
    this.recent = loadPrefs().recent || []; this.custom = loadPrefs().custom || [];
    this.toolSlots = loadPrefs().toolSlots || {};
    this.saveHandlers = new WeakMap(); // document -> a feature's own Save (setSaveHandler) // the tool each toolbox group shows (the one chosen last)
    this.sel = null; this.float = null; this.quickMask = false; this.editMask = false;
    this.paths = []; this.currentPath = null; this.picked = new Set(); this.scratch = {};
    this.toolId = 'brush'; this.prevTool = 'brush'; this.pointPick = null; this.clip = null;
    this.fileName = 'Untitled.png'; this.fileHandle = null; this.openedAs = 'New picture';
    this.styleCache = new WeakMap();
    this.refreshPanels = () => {};
    this.doc = createDoc(800, 600);
    this.active = 0;
    this.history = this.makeHistory();
    installLayerCommands(this); installPathCommands(this);
    this.ext = new Ext(this, FEATURES); // before the window: the features' tools, menus and panels are part of it
    this.shell = buildShell(this); // the window: builds .pt-stage, the view's canvases, menus and panels
    this.view = new View(this, this.shell.wrap);
    attachPointer(this);
    this._tool = makeTool(this, this.toolId);
    this.noTool = { down() {}, move() {}, up() {}, hover() {} };
    this.pickTool = { down: p => { const cb = this.pointPick; this.pointPick = null; this.view.stage.classList.remove('pt-picking'); cb?.(p); }, move() {}, up() {}, hover() {} };
    this.installKeys();
    // long commands count as work in progress (app.working), so the window and tests can tell when the picture is ready
    this.working = 0;
    for (const k of ['rotateImage', 'resizeImage', 'skewImage', 'canvasSize', 'cropTo', 'flipImage', 'openFile', 'pasteFile', 'openAsLayers', 'newImage', 'save', 'saveAs', 'copyToFile']) {
      const f = this[k].bind(this);
      this[k] = async (...args) => { this.working++; try { return await f(...args); } finally { this.working--; } };
    }
    dialog.addEventListener('cancel', e => e.preventDefault()); // Esc never closes Paint
    dialog.addEventListener('close', () => { if (this.closing) return; if (this.dirty) { dialog.showModal(); this.requestClose(); } });
    this.shell.sync();
  }
  get tool() { return this.pointPick ? this.pickTool : this.effectDialogOpen ? this.noTool : this._tool; }
  get layer() { return this.doc.layers[this.active] || null; }
  get dirty() { const H = this.history, cur = H.index ? H.steps[H.index - 1] : null; return cur !== this.savedStep || (H.index === 0 && this.trimmed); }
  makeHistory() {
    const H = new History(this.doc, { onChange: () => this.afterHistory() });
    const trim = H.trim.bind(H); H.trim = () => { const n = H.steps.length; trim(); if (H.steps.length < n) this.trimmed = true; };
    this.savedStep = null; this.trimmed = false;
    return H;
  }
  afterHistory() { this.shell?.sync(); this.refreshPanels(); this.ext?.emit('history'); this.pixelsNow(); }
  // 'pixels' (paint.on): pixels or layers may have changed (paint.pixelsVersion is new)
  pixelsNow() { const v = this.history?.version; if (v !== undefined && v !== this.seenPixels) { this.seenPixels = v; this.ext?.emit('pixels', { version: v }); } }

  /* ---------- opening and closing ---------- */
  async onOpen() {
    this.closing = false;
    this.addPageGuards();
    this.view.resize(); this.view.fit();
    if (!this.started) {
      this.started = true;
      const gen = this.docGen;
      const v = await viewerPicture(this).catch(() => null);
      if (v && !v.cancelled && !this.dirty && gen === this.docGen) { // (not when a file was opened meanwhile)
        if (v.img) { this.openDoc(docFromImage(v.img), v.name || 'Picture.png'); this.status(`Editing "${v.name || 'the picture'}" from HMP's viewer. Save keeps your changes in a new file.`); }
        else if (v.file) await this.openFile(v.file);
      }
    }
    this.focusCanvas();
  }
  onClose() { this.removePageGuards(); this._tool?.deactivate?.(); this.ext?.emit('close'); }
  async confirmClose() {
    await this.commitPending();
    if (!this.dirty) { this.closing = true; return true; }
    const r = await openDialog(this, 'Paint', { body: h('p', { class: 'pt-msg', textContent: `Save changes to ${this.fileName}?` }), buttons: [['Save', 'save', { primary: true }], ["Don't save", 'discard'], ['Cancel', 'cancel']] }).result;
    if (r === 'cancel') return false;
    if (r === 'save' && !await this.save()) return false;
    this.closing = true;
    return true;
  }
  async requestClose() { if (globalThis.hmpTools?.close) await globalThis.hmpTools.close('paint'); else if (await this.confirmClose()) this.dialog.close(); }
  // While Paint is open: Ctrl+P prints the picture, and pictures dropped on Paint come to Paint (not to the page behind).
  addPageGuards() {
    if (this.guards) return;
    const inPaint = e => this.dialog.open && (this.dialog.contains(e.target) || e.target === document.body || e.target === document.documentElement);
    const key = e => {
      if (!this.dialog.open) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); e.stopImmediatePropagation(); this.commitPending().then(() => printPicture(this)); return; }
      // the focused button went away (a menu closed): the keys still belong to Paint
      if ((e.target === document.body || e.target === document.documentElement) && !this.dialog.querySelector('dialog.pt-dlg[open]')) { this.focusCanvas(); this.onKey?.(e); if (e.defaultPrevented) e.stopImmediatePropagation(); }
    };
    const over = e => { if (!inPaint(e) || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); e.stopImmediatePropagation(); e.dataTransfer.dropEffect = 'copy'; };
    const drop = e => { if (!inPaint(e) || !e.dataTransfer?.files?.length) return; e.preventDefault(); e.stopImmediatePropagation(); this.dropFiles([...e.dataTransfer.files]); };
    const paste = e => { if (!this.dialog.open || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return; const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); e.stopImmediatePropagation(); this.pasteFile(f); } else if (this.clip) { e.preventDefault(); this.pasteImage(this.clip.img, 'Paste'); } };
    this.guards = [['keydown', key], ['dragenter', over], ['dragover', over], ['drop', drop], ['paste', paste]];
    for (const [t, f] of this.guards) window.addEventListener(t, f, true);
  }
  removePageGuards() { for (const [t, f] of this.guards || []) window.removeEventListener(t, f, true); this.guards = null; }

  /* ---------- small helpers other modules use ---------- */
  status(text, kind) { this.shell?.message(text, kind); }
  fail(err, fallback) {
    if (err?.name === 'AbortError') { this.status('Stopped.'); return; }
    console.warn('[paint]', err);
    this.status(err?.friendly || err?.hmpFriendly ? err.message : fallback || 'That did not work. Try again, or try a smaller picture.', 'error');
  }
  lockedNote() { this.status('This layer is locked. Unlock it in the Layers panel (Advanced) to change it.'); }
  focusCanvas() { this.view?.stage.focus({ preventScroll: true }); }
  progress(text, onCancel, o = {}) { return this.shell.progress(text, onCancel, o); }
  pickPointOnce(cb) { this.pointPick = cb; this.view.stage.classList.add('pt-picking'); this.status('Click the picture to choose the point.'); }
  pickFile(accept, multiple = false) {
    return new Promise(res => {
      const inp = h('input', { type: 'file', accept, hidden: true }); inp.multiple = multiple;
      inp.addEventListener('change', () => { res(multiple ? [...inp.files] : inp.files[0] || null); inp.remove(); });
      inp.addEventListener('cancel', () => { res(multiple ? [] : null); inp.remove(); });
      this.dialog.append(inp); inp.click();
    });
  }
  baseName() { return baseName(this.fileName); }
  savePrefs() { try { localStorage.setItem(PREFS, JSON.stringify({ opts: this.opts, advanced: this.advanced, units: this.units, recent: this.recent.slice(0, 16), custom: this.custom.slice(0, 16), toolSlots: this.toolSlots })); } catch { /* private mode */ } }
  setColor(which, c) { this.colors[which] = c.slice(); const k = c.slice(0, 3).join(); this.recent = [c.slice(), ...this.recent.filter(x => x.slice(0, 3).join() !== k)].slice(0, 16); this.shell.sync(); this.tool?.setStyle?.(which === 'fg' ? { color: c.slice() } : { bg: c.slice() }); this._tool?.restyle?.(which === 'fg' ? { stroke: c.slice() } : {}); this.savePrefs(); }
  addCustom(c) { this.custom = [c.slice(), ...this.custom].slice(0, 16); this.savePrefs(); }
  setOpt(k, v) { this.opts[k] = v; this.savePrefs(); this.shell.syncOptions?.(); }
  setAdvanced(on) { this.commitPending(); this.advanced = !!on; this.savePrefs(); this.shell.sync(); this.view.resize(); this.refreshPanels(); }
  sampleColor(p) {
    const n = this.opts.pickSize || 1, X = Math.floor(p.x) - (n >> 1), Y = Math.floor(p.y) - (n >> 1), d = this.doc;
    if (X + n <= 0 || Y + n <= 0 || X >= d.width || Y >= d.height) return null;
    const img = this.opts.sampleAll === false && this.layer ? readRegion(this.layer, { x: X, y: Y, w: n, h: n }) : flattenRegion(d, { x: X, y: Y, w: n, h: n }, { layers: d.layers.filter(l => l.visible) });
    let r = 0, g = 0, b = 0, a = 0;
    for (let k = 0; k < n * n; k++) { const A = img.data[k * 4 + 3]; r += img.data[k * 4] * A; g += img.data[k * 4 + 1] * A; b += img.data[k * 4 + 2] * A; a += A; }
    return a ? [Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / (n * n))] : [255, 255, 255, 0];
  }
  pickColor(p, which) { const c = this.sampleColor(p); if (!c) return; this.setColor(which, c[3] ? [c[0], c[1], c[2], 255] : this.colors[which]); }
  linkedLayers(l) { if (!l) return []; const s = this.selectedLayers(); if (s.length > 1 && s.includes(l)) return s.filter(x => !x.locked && !x.lockPosition); return l.link ? this.doc.layers.filter(x => x.link === l.link && !x.locked && !x.lockPosition) : [l]; }
  selectedLayers() { return this.doc.layers.filter(l => this.picked.has(l)); }
  setActive(i) {
    if (i === this.active && this.doc.layers[i]) { this.refreshPanels(); return; }
    this.commitPending();
    this.active = Math.max(0, Math.min(this.doc.layers.length - 1, i));
    if (!this.layer?.mask) this.editMask = false;
    this.refreshPanels(); this.shell.sync();
  }
  onLayers() { this.refreshPanels(); this.shell.sync(); }
  setTool(id) {
    if (id === this.toolId && this._tool) { this.shell.sync(); return; }
    this._tool?.deactivate?.();
    if (id !== 'picker') this.prevTool = this.toolId;
    this.toolId = id; this._tool = makeTool(this, id); this._tool.activate?.();
    const st = this.view.stage, cur = this.ext.tool(id)?.cursor;
    st.style.cursor = '';
    if (cur) st.style.setProperty('--pt-cursor', cur); else st.style.removeProperty('--pt-cursor');
    st.dataset.tool = id;
    this.shell.sync(); this.view.drawOverlay();
    this.ext.emit('tool', id);
  }
  // Finishes text being typed, a shape being edited and a floating picture. Resolves when all is in the picture.
  commitPending() { if (this.editingTool()) this._tool.commit?.(); return this.float ? this.commitFloat() : Promise.resolve(); }
  // the text tool with a text box open, a shape / line / curve still being edited, or a feature's tool with unfinished work (editing: true)
  editingTool() { const t = this._tool; return !!t && typeof t.cancel === 'function' && ((t.box && typeof t.box === 'object') || !!t.s || t.editing === true); }

  /* ---------- history ---------- */
  beginStep(name, selectionStep) {
    const s = this.history.begin(name);
    this.history.saveSelection(this.sel);
    if (selectionStep && this.pendingSelTarget) { this.sel = this.pendingSelTarget; this.pendingSelTarget = null; }
    return s;
  }
  endStep(selNow) {
    if (selNow !== undefined) this.sel = selNow;
    const s = this.history.end(this.sel);
    if (this.history.depth === 0) { this.view.selChanged(); this.shell.sync(); this.refreshPanels(); }
    return s;
  }
  cancelStep() {
    const s = this.history.cur, before = s?.selBefore;
    this.history.cancel();
    if (before !== undefined) this.sel = before;
    this.view.invalidateAll(); this.view.selChanged();
  }
  async undo() {
    if (this.float) { this.cancelFloat(); return; }
    if (this.editingTool()) { this._tool.cancel(); return; } // text or a shape not yet put down: undo drops it
    const s = this.history.undo(); if (!s) { this.status('Nothing to undo.'); return; }
    if (s.selBefore !== undefined) this.sel = s.selBefore;
    this.fixActive(); this.view.invalidateAll(); this.view.selChanged(); this.status('Undid: ' + s.name);
  }
  async redo() {
    await this.commitPending();
    const s = this.history.redo(); if (!s) { this.status('Nothing to redo.'); return; }
    if (s.selAfter !== undefined) this.sel = s.selAfter;
    this.fixActive(); this.view.invalidateAll(); this.view.selChanged(); this.status('Redid: ' + s.name);
  }
  jumpHistory(i) { this.commitPending(); const list = this.history.jump(i); for (const s of list) { if (this.history.index >= this.history.steps.indexOf(s) + 1) { if (s.selAfter !== undefined) this.sel = s.selAfter; } else if (s.selBefore !== undefined) this.sel = s.selBefore; } this.fixActive(); this.view.invalidateAll(); this.view.selChanged(); }
  fixActive() { if (this.active >= this.doc.layers.length) this.active = this.doc.layers.length - 1; if (this.active < 0) this.active = 0; for (const l of [...this.picked]) if (!this.doc.layers.includes(l)) this.picked.delete(l); if (this.view && (this.view.W && (this.sel && (this.sel.width !== this.doc.width || this.sel.height !== this.doc.height)))) this.sel = null; this.view?.clampPan(); }

  /* ---------- where painting goes ---------- */
  paintTarget() {
    if (this.quickMask) { const m = this.sel ? cloneMask(this.sel) : makeMask(this.doc.width, this.doc.height); this.pendingSelTarget = m; return { kind: 'selection', target: m }; }
    const l = this.layer; if (!l) return null;
    if (this.editMask && l.mask) return { kind: 'mask', target: l.mask };
    const lt = l.ext?.type ? this.ext.layerType(l.ext.type) : null; // a feature's layer without pixels (an adjustment layer): only its mask can be painted
    if (lt && lt.pixels === false) { this.status(lt.note || 'This layer has no pixels to paint on. Pick a picture layer, or paint on its mask.'); return null; }
    if (l.locked || l.lockPixels) { this.lockedNote(); return null; }
    if (!l.visible) { this.status('This layer is hidden. Show it (the eye in the Layers panel) to paint on it.'); return null; }
    if (l.text || l.shape) { this.rasterizeLayer(l, true); }
    return { kind: 'layer', target: l };
  }
  eraseToColour() { const l = this.layer; if (this.opts.eraseTransparent) return false; return this.advanced ? l === this.doc.layers[0] && /^Background$/.test(l.name) : true; }
  // Makes sure the layer covers the whole picture (inside an open step), so painting reaches every pixel.
  coverDoc(l) { const d = docRect(this.doc); if (contains(layerRect(l), d)) return; this.history.saveStructure(); growLayer(l, union(layerRect(l), d)); this.view.invalidate(l); }
  padLayer(l, p) { this.history.saveStructure(); growLayer(l, { x: l.x - p.left, y: l.y - p.top, w: l.width + p.left + p.right, h: l.height + p.top + p.bottom }); this.view.invalidate(l); }
  rasterizeLayer(l, quiet) { if (!l.text && !l.shape) return; const own = !this.history.active; if (own) this.beginStep('Rasterize layer', false); this.history.saveStructure(); delete l.text; delete l.shape; if (own) this.endStep(); if (quiet) this.status('The text or shape is now ordinary pixels (it can no longer be edited as text or shape).'); }
  addLayer(layer, extra, name) { Object.assign(layer, extra || {}); this.beginStep(name || 'New layer', false); this.history.saveStructure(); this.doc.layers.splice(this.active + 1, 0, layer); this.active++; this.endStep(); this.view.invalidateAll(); }
  // Puts pixels (text, a shape, a pasted picture) onto the active layer (inside the selection when there is one).
  pasteInto(r, name) {
    const l = this.layer; if (!l) return;
    if (l.locked || l.lockPixels) { this.lockedNote(); return; }
    const box = intersect({ x: r.x, y: r.y, w: r.img.width, h: r.img.height }, docRect(this.doc)); if (!box) return;
    this.beginStep(name || 'Paste'); this.coverDoc(l); this.history.touch(l, box);
    const base = readRegion(l, box), src = readRegion({ x: r.x, y: r.y, width: r.img.width, height: r.img.height, data: r.img.data }, box);
    const m = this.sel ? this.selCut(box) : null;
    compositeInto(base, src, 'normal', 1, m);
    if (l.lockAlpha) { const old = readRegion(l, box); for (let k = 3; k < base.data.length; k += 4) base.data[k] = old.data[k]; }
    writeRegion(l, base, box.x, box.y); this.view.invalidate(l, box); this.endStep();
  }

  /* ---------- selection ---------- */
  setSelection(m, name = 'Select') {
    if (m && isEmpty(m)) m = null;
    if (m === this.sel) return;
    this.beginStep(name); this.sel = m; this.endStep();
    this.view.selChanged(); this.shell.sync();
  }
  applySelection(m, op = 'new') {
    let s = m;
    const fe = +this.opts.feather || 0; if (fe > 0 && s) s = featherMask(s, fe);
    if (op !== 'new' && this.sel) s = combine(this.sel, s, op);
    else if (op === 'intersect') s = null;
    else if (op === 'subtract') s = this.sel;
    this.setSelection(s && !isEmpty(s) ? s : null, { new: 'Select', add: 'Add to selection', subtract: 'Take from selection', intersect: 'Intersect selection' }[op] || 'Select');
  }
  selBounds() { const s = this.sel; if (!s) return null; if (this._sb?.s !== s) this._sb = { s, b: maskBounds(s, 1) }; return this._sb.b; }
  selCut(r) {
    const s = this.sel, m = new Uint8Array(r.w * r.h);
    if (!s) return m.fill(255);
    for (let j = 0; j < r.h; j++) { const Y = r.y + j; if (Y < 0 || Y >= s.height) continue; for (let i = 0; i < r.w; i++) { const X = r.x + i; if (X >= 0 && X < s.width) m[j * r.w + i] = s.data[Y * s.width + X]; } }
    return m;
  }
  selectionHandleHit(p) {
    const b = this.selBounds(); if (!b) return null;
    const lim = 7 / this.view.zoom, hs = selHandles(b); hs.rot = [b.x + b.w / 2, b.y - 24 / this.view.zoom];
    for (const [k, [x, y]] of Object.entries(hs)) if (Math.abs(p.x - x) <= lim && Math.abs(p.y - y) <= lim) return k;
    return p.x >= b.x && p.y >= b.y && p.x <= b.x + b.w && p.y <= b.y + b.h ? 'move' : null;
  }
  selectAll() { this.commitPending(); this.setSelection(makeMask(this.doc.width, this.doc.height, 255), 'Select all'); }
  deselect() { this.commitPending(); if (this.sel) { this.lastSel = this.sel; this.setSelection(null, 'Deselect'); } }
  reselect() { if (this.lastSel && this.lastSel.width === this.doc.width && this.lastSel.height === this.doc.height) this.setSelection(this.lastSel, 'Reselect'); }
  invertSelection() { this.commitPending(); this.setSelection(this.sel ? invertMask(this.sel) : makeMask(this.doc.width, this.doc.height, 255), 'Invert selection'); }
  modifySelection(kind, n) {
    if (!this.sel) { this.status('Make a selection first.'); return; }
    const f = { feather: m => featherMask(m, n), smooth: m => smoothMask(m, n), grow: m => growMask(m, n), shrink: m => shrinkMask(m, n), border: m => borderMask(m, n) }[kind];
    this.setSelection(f(this.sel), { feather: 'Feather', smooth: 'Smooth selection', grow: 'Expand selection', shrink: 'Contract selection', border: 'Border selection' }[kind]);
  }
  selectSimilar() {
    const l = this.layer, b = this.selBounds(); if (!l || !b) { this.status('Make a selection first.'); return; }
    const c = getPixel(l, Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2)), d = this.doc;
    const m = floodMask(l, Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), { tolerance: this.opts.tolerance * 255 / 100, contiguous: false, width: d.width, height: d.height, ox: l.x, oy: l.y });
    void c; this.setSelection(combine(this.sel, m, 'add'), 'Similar');
  }
  setQuickMask(on) { this.commitPending(); this.quickMask = on; this.view.selChanged(); this.view.invalidate(); this.shell.sync(); this.status(on ? 'Quick mask: paint with black to take away from the selection, with white to add. Press Q again to finish.' : 'Quick mask is off.'); }
  saveSelectionChannel() { if (!this.sel) { this.status('Make a selection first.'); return; } (this.doc.channels ||= []).push({ name: 'Selection ' + (this.doc.channels.length + 1), mask: this.sel }); this.refreshPanels(); this.status('The selection is saved (Channels panel).'); }
  channelToSelection(ch) {
    const d = this.doc, img = flattenRegion(d, docRect(d), { layers: d.layers.filter(l => l.visible) }), m = makeMask(d.width, d.height), k = { r: 0, g: 1, b: 2, a: 3 }[ch];
    for (let p = 0; p < m.data.length; p++) m.data[p] = img.data[p * 4 + k];
    this.setSelection(m, 'Load channel as selection');
  }

  /* ---------- floating pictures (moving a selection, pasting, free transform) ---------- */
  liftSelection({ copy = false } = {}) {
    const l = this.layer; if (!l) return null;
    if (this.float) return this.float;
    const b = this.selBounds(); if (!b) return null;
    if (!copy && (l.locked || l.lockPixels)) { this.lockedNote(); return null; }
    const r = intersect(b, layerRect(l)) || b;
    const img = readRegion(l, r), m = this.selCut(r), bg = this.colors.bg, transp = this.opts.transparentSel && !this.advanced;
    for (let p = 0; p < m.length; p++) {
      let a = img.data[p * 4 + 3] * m[p] / 255;
      if (transp && Math.abs(img.data[p * 4] - bg[0]) + Math.abs(img.data[p * 4 + 1] - bg[1]) + Math.abs(img.data[p * 4 + 2] - bg[2]) < 6) a = 0;
      img.data[p * 4 + 3] = a;
    }
    this.beginStep(copy ? 'Copy selection' : 'Move selection');
    if (!copy) { // the hole: colour 2 (Windows Paint and the background layer) or transparency
      this.coverDoc(l); this.history.touch(l, r);
      const base = readRegion(l, r), toColour = this.eraseToColour();
      for (let p = 0; p < m.length; p++) {
        const k = m[p] / 255; if (!k) continue; const o = p * 4;
        if (toColour) { for (let c = 0; c < 3; c++) base.data[o + c] = base.data[o + c] * (1 - k) + bg[c] * k; base.data[o + 3] = Math.max(base.data[o + 3], 255 * k); }
        else base.data[o + 3] = base.data[o + 3] * (1 - k);
      }
      writeRegion(l, base, r.x, r.y); this.view.invalidate(l, r);
    }
    this.sel = null;
    this.float = new Float(this, { img, x: r.x, y: r.y, layer: l, name: copy ? 'Copy' : 'Move' });
    this.view.selChanged(); this.shell.sync();
    return this.float;
  }
  // A new floating picture (pasted, or Ctrl+T on a layer) inside its own open step.
  floatImage(img, x, y, name = 'Paste', layer = this.layer) {
    this.beginStep(name);
    this.float = new Float(this, { img, x, y, layer, name, pasted: true });
    this.shell.sync(); this.onFloatChange();
    return this.float;
  }
  // paint.float / paint.transformImage: a floating picture with handles in its own open step. newLayer: { name, mask } puts it on
  // a new layer above the active one (made in the same step: cancel and undo take it away); matrix / quad: where it starts;
  // hide: a layer shown empty meanwhile; claim(result): put down, nothing is drawn and claim gets { matrix, quad } (the step is
  // given up, the caller makes its own); cancelled, claim gets null.
  floatOn(img, { x = 0, y = 0, name = 'Paste', layer = this.layer, newLayer = null, matrix = null, quad = null, hide = null, claim = null } = {}) {
    const d = this.doc, src = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    let l = layer;
    if (newLayer) { l = createLayer(d.width, d.height, { name: newLayer.name || 'Layer' }); if (newLayer.mask) l.mask = newLayer.mask; }
    const f = this.floatImage(src, x, y, name, l);
    if (newLayer || hide) this.history.saveStructure();
    if (newLayer) { d.layers.splice(Math.min(d.layers.length, this.active + 1), 0, l); this.onLayers?.(); this.refreshPanels?.(); }
    if (hide) Object.assign(hide, { width: 1, height: 1, data: new Uint8ClampedArray(4) });
    if (matrix) { const k = decompose(matrix), c = applyM(matrix, img.width / 2, img.height / 2); Object.assign(f, { cx: c[0], cy: c[1], sx: k.scaleX, sy: k.scaleY, angle: k.angle, skx: k.skewX, sky: 0 }); }
    if (quad) f.quad = quad.map(p => [p[0], p[1]]);
    if (claim) f.claim = claim;
    this.view.invalidateAll(); this.view.invalidate(); this.onFloatChange();
    return { f, layer: l };
  }
  onFloatChange() { this.shell?.syncFloat?.(); }
  async commitFloat() {
    const f = this.float; if (!f) return;
    if (f.claim) { const r = { matrix: f.matrix(), quad: f.quad ? f.quad.map(p => [p[0], p[1]]) : null }; f.remove(); this.float = null; this.cancelStep(); this.view.invalidateAll(); this.shell.sync(); f.claim(r); return; }
    if (this.committing) return this.committing;
    const big = f.w * f.h > 2e6;
    const run = async () => {
      let out;
      try {
        if (big) { const bar = this.progress('Putting the picture down…', null); try { out = await f.render(v => bar.set(v)); } finally { bar.done(); } }
        else out = f.render(null, true);
      } catch (e) { this.fail(e, 'The picture could not be put down.'); this.cancelFloat(); return; }
      f.remove(); this.float = null;
      const l = f.layer;
      if (!this.doc.layers.includes(l)) { this.cancelStep(); return; }
      const box = intersect({ x: out.x, y: out.y, w: out.img.width, h: out.img.height }, union(docRect(this.doc), layerRect(l)));
      if (box) {
        this.coverDoc(l); this.history.touch(l, box);
        const base = readRegion(l, box), src = readRegion({ x: out.x, y: out.y, width: out.img.width, height: out.img.height, data: out.img.data }, box);
        compositeInto(base, src, 'normal', 1, null);
        writeRegion(l, base, box.x, box.y); this.view.invalidate(l, box);
      }
      let sel = null;
      if (this.advanced && box) { // the selection follows the picture
        const d = this.doc, m = makeMask(d.width, d.height), cut = intersect(box, docRect(d));
        if (cut) for (let j = 0; j < cut.h; j++) for (let i = 0; i < cut.w; i++) { const X = cut.x + i, Y = cut.y + j, sx = X - out.x, sy = Y - out.y; m.data[Y * d.width + X] = out.img.data[(sy * out.img.width + sx) * 4 + 3]; }
        sel = isEmpty(m) ? null : m;
      }
      this.endStep(sel);
      this.shell.sync();
    };
    this.committing = run().finally(() => { this.committing = null; });
    return this.committing;
  }
  cancelFloat() { const f = this.float; if (!f) return; f.remove(); this.float = null; this.cancelStep(); this.shell.sync(); if (f.claim) { this.view.invalidateAll(); f.claim(null); } }
  // Ctrl/Alt+drag: leave a copy where the picture is now and go on moving it.
  stampFloat() {
    const f = this.float; if (!f) return;
    const out = f.render(null, true), l = f.layer, box = intersect({ x: out.x, y: out.y, w: out.img.width, h: out.img.height }, docRect(this.doc)); if (!box) return;
    this.coverDoc(l); this.history.touch(l, box);
    const base = readRegion(l, box); compositeInto(base, readRegion({ x: out.x, y: out.y, width: out.img.width, height: out.img.height, data: out.img.data }, box), 'normal', 1, null);
    writeRegion(l, base, box.x, box.y); this.view.invalidate(l, box);
  }
  // Ctrl+T: free transform of the selection, or of the whole active layer.
  async freeTransform() {
    await this.commitPending();
    const lt = this.layer?.ext?.type ? this.ext.layerType(this.layer.ext.type) : null; // a feature's layer type transforms its own way (a smart object: from its kept original)
    if (lt?.transform) return lt.transform(this.layer, lt.api);
    if (this.sel) return this.liftSelection({});
    const l = this.layer; if (!l) return null;
    if (l.locked || l.lockPixels || l.lockPosition) { this.lockedNote(); return null; }
    const b = contentBounds(l); if (!b) { this.status('This layer is empty.'); return null; }
    const img = readRegion(l, b);
    this.beginStep('Free transform'); this.history.touch(l, b);
    writeRegion(l, { width: b.w, height: b.h, data: new Uint8ClampedArray(b.w * b.h * 4) }, b.x, b.y); this.view.invalidate(l, b);
    this.float = new Float(this, { img, x: b.x, y: b.y, layer: l, name: 'Free transform' });
    this.shell.sync(); this.onFloatChange();
    this.status('Drag the corners to scale (Shift keeps the shape), the round handle to turn, Ctrl+corner for perspective. Enter puts it down.');
    return this.float;
  }

  /* ---------- clipboard ---------- */
  selectionImage(merged = false) {
    const d = this.doc, b = this.sel ? this.selBounds() : docRect(d); if (!b) return null;
    const r = intersect(b, docRect(d)); if (!r) return null;
    const img = merged ? imageOfCanvas(composite(this.view, d.layers, r)) : readRegion(this.layer, r);
    if (this.sel) { const m = this.selCut(r); for (let p = 0; p < m.length; p++) img.data[p * 4 + 3] = img.data[p * 4 + 3] * m[p] / 255; }
    return { img, x: r.x, y: r.y };
  }
  async copy(merged = false) {
    await this.commitPending();
    const s = this.selectionImage(merged); if (!s) return false;
    const ok = await writeClipboard(this, s.img); this.clipPos = { x: s.x, y: s.y };
    this.status(ok ? 'Copied.' : 'Copied inside Paint. (This browser does not let web pages put pictures on the system clipboard.)');
    return true;
  }
  async cut() {
    if (!await this.copy()) return;
    this.clearSelection('Cut');
  }
  clearSelection(name = 'Delete') {
    const l = this.layer; if (!l) return;
    if (l.locked || l.lockPixels) { this.lockedNote(); return; }
    const r = this.sel ? intersect(this.selBounds(), layerRect(l)) : layerRect(l); if (!r) return;
    const m = this.sel ? this.selCut(r) : null, toColour = this.eraseToColour(), bg = this.colors.bg;
    this.beginStep(name); this.history.touch(l, r);
    const img = readRegion(l, r);
    for (let p = 0; p < r.w * r.h; p++) { const k = m ? m[p] / 255 : 1; if (!k) continue; const o = p * 4; if (toColour) { for (let c = 0; c < 3; c++) img.data[o + c] = img.data[o + c] * (1 - k) + bg[c] * k; img.data[o + 3] = Math.max(img.data[o + 3], 255 * k); } else img.data[o + 3] *= 1 - k; }
    writeRegion(l, img, r.x, r.y); this.view.invalidate(l, r); this.endStep();
  }
  async paste(asLayer = false) {
    await this.commitPending();
    const f = await readClipboard();
    if (f) return this.pasteFile(f, asLayer);
    if (this.clip) return this.pasteImage(this.clip.img, 'Paste', asLayer, this.clipPos);
    this.status('There is no picture to paste. Copy a picture first, or use "Paste from file".');
  }
  async pasteFromFile() { const f = await this.pickFile(this.openAccept()); if (f) this.pasteFile(f); }
  async pasteFile(file, asLayer = false) {
    await this.commitPending();
    try {
      const r = await decodeFile(this, file); if (!r) return;
      const img = r.img || imageOfCanvas(composite(this.view, r.doc.layers, docRect(r.doc)));
      this.pasteImage(img, 'Paste', asLayer);
    } catch (e) { this.fail(e, "This picture can't be pasted."); }
  }
  // A pasted picture floats at the top-left of the view (or where it was copied from) until it is put down.
  async pasteImage(img, name = 'Paste', asLayer = false, at = null) {
    await this.commitPending();
    const d = this.doc;
    if (img.width * img.height > maxPixels()) { this.status('That picture is too big to paste here.'); return; }
    if (img.width > d.width || img.height > d.height) {
      const r = await openDialog(this, 'Paste', { body: h('p', { class: 'pt-msg', textContent: `The picture being pasted (${img.width} × ${img.height}) is bigger than the canvas (${d.width} × ${d.height}). Make the canvas bigger?` }), buttons: [['Make it bigger', 'grow', { primary: true }], ['Keep the size', 'keep']] }).result;
      if (r === 'grow') await this.canvasSize(Math.max(d.width, img.width), Math.max(d.height, img.height), 'nw', this.advanced ? null : this.colors.bg);
    }
    const v = this.view, x = at ? at.x : Math.max(0, Math.round(-v.px / v.zoom)), y = at ? at.y : Math.max(0, Math.round(-v.py / v.zoom));
    if (asLayer || this.advanced) {
      const l = createLayer(img.width, img.height, { name: 'Pasted', x, y, data: new Uint8ClampedArray(img.data) });
      this.addLayer(l, null, 'Paste as new layer');
      this.status('Pasted as a new layer. Use the Move tool (V) to place it.');
      return;
    }
    this.sel = null; this.view.selChanged();
    this.floatImage({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, x, y, name);
    this.setTool(this.toolId.startsWith('select') ? this.toolId : 'select-rect');
    this.status('Drag the pasted picture where you want it, then click outside it (or press Enter).');
  }

  /* ---------- whole-picture changes ---------- */
  checkSize(w, hgt) {
    if (!(w >= 1 && hgt >= 1)) throw friendly('Type a width and height of at least 1 pixel.');
    if (w > MAX_SIDE || hgt > MAX_SIDE || w * hgt > maxPixels()) throw friendly(`That is too big for this device. Keep it under ${Math.round(maxPixels() / 1e6)} million pixels and ${MAX_SIDE} pixels a side.`);
  }
  // runs fn on every layer (and its mask) inside one step; fn(l) returns { data, width, height, x, y } or null.
  // matrix: the affine change of the picture's points (paint-geom.mjs), which the paths follow; without it the paths go.
  // Undo brings back the picture and the paths of before.
  eachLayer(name, fn, { width, height, keepSel = false, matrix = null } = {}) {
    const paths = this.paths.length > 0, W0 = this.doc.width, H0 = this.doc.height;
    if (paths) this.beginPathStep(name); // (opens the step with the paths of now kept for undo)
    else { this.beginStep(name, false); this.history.saveStructure(); }
    for (const l of this.doc.layers) {
      const r = fn({ width: l.width, height: l.height, data: l.data, x: l.x, y: l.y }, l, false);
      if (r) Object.assign(l, { width: r.width, height: r.height, data: r.data, x: r.x, y: r.y });
      if (l.mask) {
        const m = l.mask, bgv = m.background ?? 0, inv = bgv === 255;
        const mi = { width: m.width, height: m.height, data: new Uint8ClampedArray(m.width * m.height * 4), x: m.x, y: m.y };
        for (let p = 0; p < m.data.length; p++) mi.data[p * 4 + 3] = inv ? 255 - m.data[p] : m.data[p];
        const rm = fn(mi, l, true);
        if (rm) { const md = new Uint8Array(rm.width * rm.height); for (let p = 0; p < md.length; p++) md[p] = inv ? 255 - rm.data[p * 4 + 3] : rm.data[p * 4 + 3]; l.mask = { ...m, x: rm.x, y: rm.y, width: rm.width, height: rm.height, data: md }; }
      }
      delete l.text; delete l.shape;
    }
    if (width) { this.doc.width = width; this.doc.height = height; }
    if (!keepSel) this.sel = null;
    if (paths) this.transformPaths(matrix);
    this.pictureMoved(name, matrix, W0, H0);
    if (paths) this.endPathStep(); else this.endStep();
    this.view.invalidateAll(); this.view.fit(); this.shell.sync();
  }
  // A whole-picture change (turn, flip, resize, skew, canvas size, crop) inside its open step: features move their own data
  // with the picture ('picture-transform' event: matrix maps old picture pixels to new ones; paths are moved by Paint itself).
  pictureMoved(name, matrix, oldWidth, oldHeight) {
    if (matrix) this.ext?.emit('picture-transform', { name, matrix: matrix.slice(), width: this.doc.width, height: this.doc.height, oldWidth, oldHeight });
  }
  async resizeImage(w, hgt, filter = this.opts.filter) {
    await this.commitPending();
    const d = this.doc; this.checkSize(w, hgt);
    const sx = w / d.width, sy = hgt / d.height, bar = this.progress('Resizing…', null);
    await new Promise(r => setTimeout(r, 30));
    try {
      this.eachLayer('Resize', img => {
        const nw = Math.max(1, Math.round(img.width * sx)), nh = Math.max(1, Math.round(img.height * sy));
        return { ...resizeImg(img, nw, nh, { filter }), x: Math.round(img.x * sx), y: Math.round(img.y * sy) };
      }, { width: w, height: hgt, matrix: scaling(sx, sy) });
      if (d.resolution) { /* print size changes; resolution stays */ }
    } finally { bar.done(); }
  }
  async resizeSelection(px, py) { const f = this.float || await this.freeTransform(); if (!f) return; f.setScale(px, py); this.onFloatChange(); }
  // Skew (degrees): the canvas grows to hold the slanted picture.
  async skewImage(dx, dy) {
    await this.commitPending();
    const d = this.doc; if (!dx && !dy) return;
    const S = skewing(dx, dy), b = pixelBox(mBounds(d.width, d.height, S)), M = chain(S, translate(-b.x, -b.y));
    this.checkSize(b.w, b.h);
    const bar = this.progress('Skewing…', null); await new Promise(r => setTimeout(r, 30));
    try { this.eachLayer('Skew', img => { const o = affine(img, chain(translate(img.x, img.y), M), { filter: this.opts.filter }); return { ...o.img, x: o.x, y: o.y }; }, { width: b.w, height: b.h, matrix: M }); }
    finally { bar.done(); }
  }
  // Rotate by any angle (degrees, clockwise). grow: the canvas grows to hold the corners; background: colour 2 or null.
  async rotateImage(deg, { grow = true, background = null, filter = this.opts.filter } = {}) {
    await this.commitPending();
    const d = this.doc, q = ((deg % 360) + 360) % 360;
    if (!q) return;
    if (q % 90 === 0) { // quarter turns: exact, no resampling
      const turns = q / 90, W = d.width, H = d.height, nw = turns % 2 ? H : W, nh = turns % 2 ? W : H;
      return this.eachLayer(q === 180 ? 'Rotate 180°' : turns === 1 ? 'Rotate right' : 'Rotate left', img => {
        const out = rotate90(img, turns);
        const x = turns === 1 ? H - (img.y + img.height) : turns === 2 ? W - (img.x + img.width) : img.y;
        const y = turns === 1 ? img.x : turns === 2 ? H - (img.y + img.height) : W - (img.x + img.width);
        return { ...out, x, y };
      }, { width: nw, height: nh, matrix: turns === 1 ? [0, 1, -1, 0, H, 0] : turns === 2 ? [-1, 0, 0, -1, W, H] : [0, -1, 1, 0, 0, W] });
    }
    const R = rotation(deg), b = grow ? pixelBox(mBounds(d.width, d.height, chain(translate(-d.width / 2, -d.height / 2), R))) : { x: -d.width / 2, y: -d.height / 2, w: d.width, h: d.height };
    const W = grow ? b.w : d.width, H = grow ? b.h : d.height;
    this.checkSize(W, H);
    const M = chain(translate(-d.width / 2, -d.height / 2), R, translate(W / 2, H / 2));
    const bar = this.progress('Rotating…', null); await new Promise(r => setTimeout(r, 30));
    try {
      const bottom = this.doc.layers[0];
      this.eachLayer('Rotate ' + (+deg.toFixed(2)) + '°', (img, l, isMask) => {
        const o = affine(img, chain(translate(img.x, img.y), M), { filter, rect: l === bottom && !isMask && background ? { x: 0, y: 0, w: W, h: H } : undefined });
        if (l === bottom && !isMask && background) { // the new corners of the background get colour 2
          const base = solidImage({ x: 0, y: 0, w: W, h: H }, background); compositeInto(base, o.img, 'normal', 1, null); return { ...base, x: 0, y: 0 };
        }
        return { ...o.img, x: o.x, y: o.y };
      }, { width: W, height: H, matrix: M });
    } finally { bar.done(); }
  }
  async flipImage(axis) {
    await this.commitPending();
    if (this.sel) { const f = this.liftSelection({}); if (f) { f.flip(axis); this.commitFloat(); } return; }
    const d = this.doc;
    this.eachLayer(axis === 'h' ? 'Flip horizontal' : 'Flip vertical', img => ({ ...(axis === 'h' ? flipH(img) : flipV(img)), x: axis === 'h' ? d.width - img.x - img.width : img.x, y: axis === 'v' ? d.height - img.y - img.height : img.y }), { keepSel: false, matrix: axis === 'h' ? [-1, 0, 0, 1, d.width, 0] : [1, 0, 0, -1, 0, d.height] });
  }
  async rotateSelection(deg) { const f = this.float || this.liftSelection({}); if (!f) return; f.setAngle(deg); this.onFloatChange(); }
  // Canvas size: anchor 'nw' 'n' 'ne' 'w' 'c' 'e' 'sw' 's' 'se'; the background layer grows with colour 2 (or stays clear).
  async canvasSize(w, hgt, anchor = 'c', background = null) {
    await this.commitPending();
    const d = this.doc; this.checkSize(w, hgt);
    const ax = anchor.includes('w') ? 0 : anchor.includes('e') ? 1 : 0.5, ay = anchor.startsWith('n') ? 0 : anchor.startsWith('s') ? 1 : 0.5;
    const dx = Math.round((w - d.width) * ax), dy = Math.round((hgt - d.height) * ay), bottom = d.layers[0];
    this.eachLayer('Canvas size', (img, l, isMask) => {
      if (isMask) return { ...img, x: img.x + dx, y: img.y + dy };
      if (l === bottom && background && /^Background$/.test(l.name)) {
        const base = solidImage({ x: 0, y: 0, w, h: hgt }, background); compositeInto(base, readRegion({ ...img, x: img.x + dx, y: img.y + dy }, { x: 0, y: 0, w, h: hgt }), 'normal', 1, null); return { ...base, x: 0, y: 0 };
      }
      return { ...img, x: img.x + dx, y: img.y + dy };
    }, { width: w, height: hgt, matrix: translate(dx, dy) });
  }
  // The canvas grows (never shrinks) to hold rectangle r (document pixels); everything keeps its place on screen.
  fitCanvasTo(r) {
    const d = this.doc, x0 = Math.min(0, r.x), y0 = Math.min(0, r.y), x1 = Math.max(d.width, r.x + r.w), y1 = Math.max(d.height, r.y + r.h);
    if (x0 === 0 && y0 === 0 && x1 === d.width && y1 === d.height) return false;
    const paths = this.paths.length > 0, W0 = d.width, H0 = d.height;
    if (paths) this.beginPathStep('Canvas size'); // (inside the open step: the paths move with the picture)
    this.history.saveStructure();
    for (const l of d.layers) { l.x -= x0; l.y -= y0; if (l.mask) l.mask = { ...l.mask, x: l.mask.x - x0, y: l.mask.y - y0 }; }
    d.width = x1 - x0; d.height = y1 - y0;
    if (paths) this.transformPaths(translate(-x0, -y0));
    this.pictureMoved('Canvas size', translate(-x0, -y0), W0, H0);
    if (paths) this.endPathStep();
    if (this.sel) this.sel = null;
    this.view.px += x0 * this.view.zoom; this.view.py += y0 * this.view.zoom; this.view.fit();
    return true;
  }
  async cropToSelection() {
    await this.commitPending();
    const b = this.selBounds(); if (!b) { this.status('Make a selection first, then crop to it.'); return; }
    const r = intersect(b, docRect(this.doc)); if (!r) return;
    this.cropTo({ ...r, angle: 0 });
  }
  async trimTransparent() { const d = this.doc, b = flattenRegion(d, docRect(d)), l = { x: 0, y: 0, width: d.width, height: d.height, data: b.data }, c = contentBounds(l); if (!c) { this.status('The picture is empty.'); return; } this.cropTo({ ...c, angle: 0 }); }
  // Crop to c = { x, y, w, h, angle }: with an angle the picture is first turned so the box is level.
  async cropTo(c) {
    await this.commitPending();
    const w = Math.round(c.w), hgt = Math.round(c.h); this.checkSize(w, hgt);
    const M = c.angle ? chain(translate(-(c.x + c.w / 2), -(c.y + c.h / 2)), rotation(-c.angle), translate(w / 2, hgt / 2)) : translate(-Math.round(c.x), -Math.round(c.y));
    const frame = { x: 0, y: 0, w, h: hgt };
    const bar = c.angle ? this.progress('Cropping…', null) : null; if (bar) await new Promise(r => setTimeout(r, 30));
    try {
      this.eachLayer('Crop', (img, l, isMask) => {
        if (!c.angle) { const x = img.x + M[4], y = img.y + M[5], cut = intersect({ x, y, w: img.width, h: img.height }, frame); if (!cut) return isMask ? { ...img, x, y } : { width: 1, height: 1, data: new Uint8ClampedArray(4), x: 0, y: 0 }; return { ...readRegion({ ...img, x, y }, cut), x: cut.x, y: cut.y }; }
        const o = affine(img, chain(translate(img.x, img.y), M), { filter: this.opts.filter }), cut = intersect({ x: o.x, y: o.y, w: o.img.width, h: o.img.height }, frame);
        if (!cut) return { width: 1, height: 1, data: new Uint8ClampedArray(4), x: 0, y: 0 };
        return { ...readRegion({ ...o.img, x: o.x, y: o.y }, cut), x: cut.x, y: cut.y };
      }, { width: w, height: hgt, matrix: M });
    } finally { bar?.done(); }
    if (this.toolId === 'crop') this.setTool(this.prevTool && this.prevTool !== 'crop' ? this.prevTool : 'select-rect');
  }
  fillGradient(g) {
    const t = this.paintTarget(); if (!t) return;
    const o = this.opts, fg = this.colors.fg, bg = this.colors.bg;
    const presets = { 'fg-bg': [fg, bg], 'fg-clear': [fg, [fg[0], fg[1], fg[2], 0]], 'black-white': [[0, 0, 0, 255], [255, 255, 255, 255]], rainbow: [[255, 0, 0, 255], [255, 165, 0, 255], [255, 255, 0, 255], [0, 160, 0, 255], [0, 90, 255, 255], [128, 0, 200, 255]] };
    const stops = o.gradPreset === 'custom' && o.gradStops?.length ? o.gradStops.map(s => ({ t: s.t, color: s.color })) : (presets[o.gradPreset] || presets['fg-bg']).map((c, k, a) => ({ t: k / (a.length - 1), color: c }));
    const d = this.doc, r = this.sel ? intersect(this.selBounds(), docRect(d)) : docRect(d); if (!r) return;
    const img = renderGradient(r, { type: o.gradType, x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, stops, reverse: o.gradReverse, repeat: o.gradRepeat, dither: o.gradDither });
    this.beginStep('Gradient', t.kind === 'selection');
    if (t.kind === 'layer') {
      const l = t.target; this.coverDoc(l); this.history.touch(l, r);
      putThrough(l, r, img, { sel: this.sel, opacity: o.gradOpacity / 100, lockAlpha: !!l.lockAlpha }); this.view.invalidate(l, r);
      this.endStep();
    } else { // a mask or the quick mask: the gradient's brightness
      const m = t.target; if (t.kind === 'mask') this.history.touch(m, r);
      for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) { const X = r.x + i - (m.x || 0), Y = r.y + j - (m.y || 0); if (X < 0 || Y < 0 || X >= m.width || Y >= m.height) continue; const p = (j * r.w + i) * 4, v = (img.data[p] * 0.299 + img.data[p + 1] * 0.587 + img.data[p + 2] * 0.114) * img.data[p + 3] / 255; m.data[Y * m.width + X] = v; }
      this.view.invalidate(m, r); this.endStep(t.kind === 'selection' ? m : undefined);
    }
  }
  fillSelection(what = 'fg') {
    const l = this.layer; if (!l) return; if (l.locked || l.lockPixels) { this.lockedNote(); return; }
    const d = this.doc, r = this.sel ? intersect(this.selBounds(), docRect(d)) : docRect(d); if (!r) return;
    const img = what === 'pattern' ? patternImage(makePattern(this.opts.pattern, this.colors.fg, this.colors.bg, this.opts.patternSize), r) : solidImage(r, what === 'bg' ? this.colors.bg : this.colors.fg);
    this.beginStep('Fill'); this.coverDoc(l); this.history.touch(l, r); putThrough(l, r, img, { sel: this.sel, lockAlpha: !!l.lockAlpha }); this.view.invalidate(l, r); this.endStep();
  }
  strokeSelection(width = 2) {
    if (!this.sel) { this.status('Make a selection first.'); return; }
    const l = this.layer; if (!l || l.locked || l.lockPixels) { this.lockedNote(); return; }
    const d = this.doc, ring = combine(growMask(this.sel, width / 2), shrinkMask(this.sel, width / 2), 'subtract'), r = maskBounds(ring, 1); if (!r) return;
    const img = solidImage(r, this.colors.fg);
    this.beginStep('Stroke selection'); this.coverDoc(l); this.history.touch(l, r); putThrough(l, r, img, { mask: { x: 0, y: 0, width: d.width, height: d.height, data: ring.data }, lockAlpha: !!l.lockAlpha }); this.view.invalidate(l, r); this.endStep();
  }

  /* ---------- layer styles (kept on the layer, drawn from their own render) ---------- */
  hasStyles(l) { return !!l?.styles?.some(s => s.on); }
  styleChanged(l) { this.styleCache.delete(l); this.view.invalidate(); this.refreshPanels(); }
  styled(l) {
    if (!this.hasStyles(l) || this.history.active) return null;
    const key = [this.history.index, this.history.steps.length, l.x, l.y, l.width, l.height, JSON.stringify(l.styles)].join('|');
    const c = this.styleCache.get(l);
    if (c?.key === key) return c.out;
    if (c?.busy === key) return c.out || null;
    const entry = { key: null, busy: key, out: c?.out || null };
    this.styleCache.set(l, entry);
    this.renderStyles(l).then(out => { if (this.styleCache.get(l) !== entry) return; entry.key = key; entry.busy = null; entry.out = out; this.view.invalidate(); }, () => { entry.busy = null; });
    return entry.out;
  }
  async renderStyles(l) {
    const fx = this.fxModule || await (await import('./paint-adjust.mjs?v=f7dce328')).loadFx(); this.fxModule ||= fx;
    let img = { width: l.width, height: l.height, data: new Uint8ClampedArray(l.data) }, x = l.x, y = l.y;
    for (const s of l.styles.filter(s => s.on)) {
      const m = fx.margin(s.id, s.params) || {}, L = Math.ceil(m.left || 0), T = Math.ceil(m.top || 0), R = Math.ceil(m.right || 0), B = Math.ceil(m.bottom || 0);
      if (L || T || R || B) { img = readRegion({ ...img, x: 0, y: 0 }, { x: -L, y: -T, w: img.width + L + R, h: img.height + T + B }); x -= L; y -= T; }
      img = await fx.run(s.id, img, s.params);
    }
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    cv.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    return { canvas: cv, x, y, includesLayer: true, img };
  }
  drawnRect(l) { const c = this.styleCache.get(l)?.out; return c ? { x: c.x, y: c.y, w: c.canvas.width, h: c.canvas.height } : layerRect(l); }
  async rasterizeStyle(l = this.layer) {
    if (!this.hasStyles(l)) { this.status('This layer has no layer style.'); return; }
    const out = await this.renderStyles(l);
    this.beginStep('Rasterize layer style', false); this.history.saveStructure();
    Object.assign(l, { x: out.x, y: out.y, width: out.img.width, height: out.img.height, data: out.img.data, styles: null });
    this.endStep(); this.styleChanged(l);
  }
  // A copy for saving in a layered type (PSD, ORA, XCF, ...): styles become pixels, masks cover their layer (outside a mask's
  // box the layer would be hidden), then the features' save transforms run (paint.addSaveTransform: an adjustment layer
  // becomes the pixels it shows). One copy per layer, in order. .notes: sentences for the person about what had to change.
  async docForSaving({ ext = '', layered = true } = {}) {
    const d = this.doc, out = { width: d.width, height: d.height, resolution: d.resolution, layers: [] }, from = new Map();
    for (const l of d.layers) {
      const c = copyLayer(l, l.name); c.visible = l.visible; c.opacity = l.opacity; c.blend = l.blend; if (l.group) c.group = [...l.group]; c.locked = !!l.locked;
      if (this.hasStyles(l)) { const s = await this.renderStyles(l); Object.assign(c, { x: s.x, y: s.y, width: s.img.width, height: s.img.height, data: s.img.data }); }
      if (l.mask) {
        const m = l.mask, r = union({ x: m.x, y: m.y, w: m.width, h: m.height }, layerRect(c)), data = new Uint8Array(r.w * r.h).fill(m.background ?? 0);
        for (let j = 0; j < m.height; j++) data.set(m.data.subarray(j * m.width, (j + 1) * m.width), (j + m.y - r.y) * r.w + (m.x - r.x));
        c.mask = { x: r.x, y: r.y, width: r.w, height: r.h, data, enabled: m.enabled !== false };
      }
      out.layers.push(c); from.set(c, l);
    }
    out.notes = [];
    const info = { ext: String(ext || '').toLowerCase(), layered, source: c => from.get(c) || null, note: t => { if (t && !out.notes.includes(t)) out.notes.push(String(t)); } };
    for (const t of this.ext?.saveTransforms || []) {
      const before = out.layers.slice(); // (put back when the transform fails or breaks the one-copy-per-layer rule)
      try { await t.fn(out, info); } catch (e) { console.warn(`[paint] the save transform of "${t.feature}" failed; saved without it`, e); out.layers = before; continue; }
      if (!Array.isArray(out.layers) || out.layers.length !== before.length) { console.warn(`[paint] the save transform of "${t.feature}" changed the number of layers (keep one copy per layer); saved without it`); out.layers = before; }
    }
    return out;
  }

  /* ---------- files ---------- */
  async newImage(w, hgt, background) {
    await this.commitPending();
    this.checkSize(w, hgt);
    const doc = createDoc(w, hgt, { background: background || [255, 255, 255, 255] });
    if (!background) doc.layers[0].data.fill(0);
    this.openDoc(doc, 'Untitled.png');
    this.openedAs = 'New picture';
  }
  openDoc(doc, name, notes = []) {
    this._tool?.deactivate?.(); if (this.float) { this.float.remove(); this.float = null; }
    this.docGen = (this.docGen || 0) + 1; this.status(''); // a note about the old picture does not stay under the new one
    for (const l of doc.layers) if (!(l.data instanceof Uint8ClampedArray)) l.data = new Uint8ClampedArray(l.data.buffer || l.data);
    this.doc = doc; this.active = doc.layers.length - 1; this.sel = null; this.lastSel = null; this.paths = []; this.currentPath = null; this.picked.clear(); this.editMask = false; this.quickMask = false;
    this.history = this.makeHistory(); this.lastEffect = null;
    this.fileName = name || 'Untitled.png'; this.fileHandle = null; this.openedAs = 'Open ' + this.fileName;
    this.styleCache = new WeakMap();
    this._tool = makeTool(this, this.toolId); this._tool.activate?.();
    this.view.caches = new WeakMap(); this.view.maskCaches = new WeakMap(); this.view.extras.clear();
    this.view.fit(); this.view.invalidateAll(); this.view.selChanged();
    if (doc.layers.length > 1 && !this.advanced) this.status(`This picture has ${doc.layers.length} layers. Turn on Advanced to see them.`);
    if (notes?.length) this.status(notes.join(' '));
    this.shell.sync(); this.refreshPanels();
    this.ext.emit('doc'); this.pixelsNow();
  }
  // Several documents (a feature keeps the others): everything that belongs to the open picture, and switching to another.
  docState() {
    const v = this.view;
    return { doc: this.doc, history: this.history, active: this.active, sel: this.sel, lastSel: this.lastSel, paths: this.paths, currentPath: this.currentPath, picked: new Set(this.picked),
      fileName: this.fileName, fileHandle: this.fileHandle, openedAs: this.openedAs, savedStep: this.savedStep, trimmed: this.trimmed, lastEffect: this.lastEffect,
      styleCache: this.styleCache, editMask: this.editMask, docGen: this.docGen, zoom: v.zoom, px: v.px, py: v.py, fitted: v.fitted };
  }
  async setDocState(s) {
    await this.commitPending();
    this._tool?.deactivate?.();
    Object.assign(this, { doc: s.doc, history: s.history, active: s.active, sel: s.sel, lastSel: s.lastSel, paths: s.paths, currentPath: s.currentPath, picked: new Set(s.picked || []),
      fileName: s.fileName, fileHandle: s.fileHandle, openedAs: s.openedAs, savedStep: s.savedStep, trimmed: s.trimmed, lastEffect: s.lastEffect, styleCache: s.styleCache || new WeakMap(), editMask: !!s.editMask, docGen: s.docGen, quickMask: false });
    this.fixActive();
    this._tool = makeTool(this, this.toolId); this._tool.activate?.();
    const v = this.view; v.caches = new WeakMap(); v.maskCaches = new WeakMap(); v.extras.clear();
    if (s.zoom) { v.zoom = s.zoom; v.px = s.px; v.py = s.py; v.fitted = s.fitted; v.clampPan(); } else v.fit();
    v.invalidateAll(); v.invalidate(); v.selChanged();
    this.shell.sync(); this.refreshPanels(); this.onView?.();
    this.ext.emit('doc'); this.pixelsNow();
  }
  // what Open, drop and Paste from file accept: the browser's pictures, the io library's files and the features' formats
  openAccept(more = '') { return 'image/*,.psd,.psb,.ora,.xcf,.tif,.tiff,.bmp,.ico,.svg,.webp,.avif,.heic,.jxl,.tga,.pcx' + more + this.ext.openExtensions().map(e => ',' + e).join(''); }
  async open() { await this.commitPending(); if (this.dirty && !await this.confirmDiscard()) return; const f = await this.pickFile(this.openAccept()); if (f) await this.openFile(f); }
  async confirmDiscard() { const r = await openDialog(this, 'Paint', { body: h('p', { class: 'pt-msg', textContent: `Save changes to ${this.fileName} first?` }), buttons: [['Save', 'save', { primary: true }], ["Don't save", 'discard'], ['Cancel', 'cancel']] }).result; if (r === 'cancel') return false; if (r === 'save') return this.save(); return true; }
  async openFile(file) {
    if (!file) return;
    const bar = this.progress('Opening ' + file.name + '…', null);
    try {
      const r = await decodeFile(this, file);
      bar.done();
      if (!r) return;
      if (r.doc) this.openDoc(r.doc, file.name, r.notes);
      else this.openDoc(docFromImage(r.img), file.name);
      this.fileName = file.name; this.shell.sync();
    } catch (e) { bar.done(); this.fail(e, "Paint can't open this picture."); }
  }
  async openAsLayers(files) {
    if (!files) files = await this.pickFile(this.openAccept(), true);
    if (!files?.length) return;
    const list = [];
    for (const f of files) {
      try { const r = await decodeFile(this, f); if (!r) continue; if (r.doc) for (const l of r.doc.layers) list.push({ ...l, name: l.name }); else list.push({ name: baseName(f.name), x: 0, y: 0, width: r.img.width, height: r.img.height, data: r.img.data }); }
      catch (e) { this.fail(e, `"${f.name}" could not be opened.`); }
    }
    if (list.length) { addLayers(this, list, files.length > 1 ? 'Open as layers' : 'Place picture'); this.status(`${list.length} layer${list.length > 1 ? 's' : ''} added.`); }
  }
  async dropFiles(files) {
    const own = this.ext.openExtensions().map(e => e.slice(1));
    const pics = files.filter(f => /^image\//.test(f.type) || /\.(psd|psb|ora|xcf|tiff?|bmp|ico|svg|webp|avif|heic|jxl|tga|pcx)$/i.test(f.name) || own.includes(extOf(f.name)));
    if (!pics.length) { this.status('Drop a picture file to open it in Paint.'); return; }
    if (this.isBlank() && pics.length === 1) return this.openFile(pics[0]);
    if (this.advanced || pics.length > 1) return this.openAsLayers(pics);
    return this.pasteFile(pics[0]);
  }
  isBlank() { return !this.dirty && this.openedAs === 'New picture' && this.history.steps.length === 0; }
  // A feature that keeps this picture elsewhere (a smart object's contents) saves it its own way (paint.setSaveHandler)
  setSaveHandler(doc, fn) { if (!doc) return; const m = this.saveHandlers ||= new WeakMap(); if (typeof fn === 'function') m.set(doc, fn); else m.delete(doc); }
  async save() {
    await this.commitPending();
    const own = this.saveHandlers?.get(this.doc);
    if (own) { try { return (await own()) === true; } catch (e) { this.fail(e, 'The picture could not be saved. Try File > Save as.'); return false; } }
    const ext = extOf(this.fileName), type = ext === 'jpeg' ? 'jpg' : ext === 'tiff' ? 'tif' : ext;
    if (!this.fileHandle || !saveFormats(this).some(f => f[0] === type)) return this.saveAs();
    return this.writeAs(type, baseName(this.fileName), 0.92, this.fileHandle);
  }
  async saveAs() {
    await this.commitPending();
    const o = await saveAsDialog(this); if (!o) return false;
    return this.writeAs(o.ext, o.name, o.quality, null);
  }
  async writeAs(ext, name, quality, handle) {
    const bar = this.progress('Saving…', null);
    try {
      const r = await encode(this, ext, { quality });
      if (!r) { bar.done(); return false; } // a format's own options window was cancelled
      const outExt = r.ext || ext, out = await writeFile(this, r.blob, name + '.' + outExt, outExt, handle);
      bar.done();
      if (!out) return false;
      this.fileName = out.name; this.fileHandle = out.handle || null;
      this.savedStep = this.history.index ? this.history.steps[this.history.index - 1] : null; this.trimmed = false;
      this.shell.sync();
      this.status((out.where === 'download' ? `Saved ${out.name} (look in your downloads).` : `Saved ${out.name}.`) + (r.notes?.length ? ' ' + r.notes.join(' ') : ''));
      this.ext?.emit('save', { name: out.name, ext: outExt, where: out.where || 'file' });
      return true;
    } catch (e) { bar.done(); this.fail(e, 'The picture could not be saved. Try PNG.'); return false; }
  }
  async saveBlob(blob, name, ext) { const out = await writeFile(this, blob, name, ext, null); return out; }
  async copyToFile() {
    await this.commitPending();
    const s = this.selectionImage(false); if (!s) return;
    const o = await saveAsDialog(this, { selectionOnly: true }); if (!o) return;
    const cv = document.createElement('canvas'); cv.width = s.img.width; cv.height = s.img.height; cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(s.img.data), s.img.width, s.img.height), 0, 0);
    try { const r = await encode(this, o.ext, { quality: o.quality, canvas: cv }); if (!r) return; const out = await writeFile(this, r.blob, o.name + '.' + (r.ext || o.ext), r.ext || o.ext, null); if (out) this.status(`Saved the selection as ${out.name}.`); }
    catch (e) { this.fail(e, 'The selection could not be saved.'); }
  }
  print() { this.commitPending().then(() => printPicture(this)); }

  /* ---------- effects ---------- */
  effectList() { return effectList(this); }
  async openEffect(e) { await this.commitPending(); return effectDialog(this, e); }
  async openGallery(group) { await this.commitPending(); return gallery(this, group); }
  repeatEffect() { return this.commitPending().then(() => repeatLast(this)); }
  fadeEffect() { return fadeLast(this); }

  /* ---------- keyboard ---------- */
  installKeys() {
    const root = this.dialog;
    this.onKey = e => {
      const t = e.target, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
      if (t.closest?.('.pt-dlg')) return; // sub-windows handle their own keys
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (typing && !(ctrl && ['s', 'o', 'n'].includes(k))) return;
      if (this._tool?.key?.(e)) { e.preventDefault(); return; }
      const run = fn => { e.preventDefault(); e.stopPropagation(); Promise.resolve().then(fn).catch(err => this.fail(err)); };
      const extKey = override => { if (!this.ext.key(e, override)) return false; e.preventDefault(); e.stopPropagation(); return true; };
      if (extKey(true)) return; // shortcuts a feature puts before Paint's own (custom shortcuts)
      if (k === ' ' && !ctrl) { e.preventDefault(); if (!e.repeat) { this.setSpace?.(true); const up = ev => { if (ev.key === ' ') { this.setSpace?.(false); root.removeEventListener('keyup', up); } }; root.addEventListener('keyup', up); } return; }
      if (ctrl) {
        if (e.altKey && this.ext.menuKey(e)) { e.preventDefault(); e.stopPropagation(); return; } // Ctrl+Alt+C canvas size, Ctrl+Alt+I resize, Alt+Ctrl+G clipping mask...
        const map = {
          z: () => e.shiftKey ? this.redo() : this.undo(), y: () => this.redo(), a: () => this.selectAll(), d: () => this.deselect(), c: () => this.copy(e.shiftKey), x: e.shiftKey ? null : () => this.cut(), // (Shift+Ctrl+X: Liquify, as in Photoshop)
          v: () => this.paste(e.shiftKey), s: () => e.shiftKey ? this.saveAs() : this.save(), o: () => this.open(), n: () => e.shiftKey ? this.newLayer() : this.shell.newDialog(), t: () => this.freeTransform(),
          j: () => this.layerVia(e.shiftKey), e: () => e.shiftKey && e.altKey ? this.stampVisible() : e.shiftKey ? this.mergeVisible() : this.mergeDown(), g: () => e.shiftKey ? this.ungroupLayers() : this.groupLayers(),
          f: () => e.shiftKey ? this.fadeEffect() : this.repeatEffect(), r: () => this.view.setRulers(!this.view.showRulers), "'": () => { this.view.showGrid = !this.view.showGrid; this.view.drawOverlay(); }, i: e.shiftKey ? () => this.invertSelection() : null, // Ctrl+I alone is free for a feature (Photoshop: invert colours)
          0: () => this.view.fit(), 1: () => this.view.actual(), '=': () => this.view.zoomStep(1), '+': () => this.view.zoomStep(1), '-': () => this.view.zoomStep(-1), w: () => this.requestClose(), e2: null,
          pageup: null,
        };
        const f = map[k]; if (f) run(f);
        else if (k === 'PageUp' || k === 'PageDown') run(() => this.view.zoomStep(k === 'PageUp' ? 1 : -1));
        else extKey(false);
        return;
      }
      if (k === 'Escape') { e.preventDefault(); if (this.pointPick) { this.pointPick = null; this.view.stage.classList.remove('pt-picking'); return; } if (this.float) return this.cancelFloat(); if (this.sel) return this.deselect(); return; }
      if (k === 'Enter') { if (this.float) run(() => this.commitFloat()); return; }
      if (k === 'Delete' || k === 'Backspace') { run(() => this.float ? this.cancelFloat() : this.clearSelection()); return; }
      if (k === 'F11') { run(() => this.shell.fullScreen()); return; }
      // Shift + a tool's letter goes round the tools of its group (Photoshop): Shift+M rectangle -> ellipse -> rectangle ...
      if (e.shiftKey && !e.altKey && /^[a-z]$/.test(k) && this.shell.cycleTool?.(k)) { e.preventDefault(); e.stopPropagation(); return; }
      const tools = { b: 'brush', n: 'pencil', e: 'eraser', v: 'move', m: e.shiftKey ? 'select-ellipse' : 'select-rect', l: e.shiftKey ? 'select-poly' : 'select-free', w: 'wand', c: 'crop', t: 'text', g: e.shiftKey ? 'fill' : 'gradient', u: 'shape', p: 'pen', h: 'hand', s: 'clone', j: 'heal', o: e.shiftKey ? 'burn' : 'dodge', r: 'blur', k: 'fill' }; // I and Z: the picker and magnifier features
      if (tools[k] && !e.altKey) { run(() => this.setTool(tools[k])); return; }
      if (k === 'x') { run(() => { const f = this.colors.fg; this.colors.fg = this.colors.bg; this.colors.bg = f; this.shell.sync(); }); return; }
      if (k === 'd') { run(() => { this.colors.fg = [0, 0, 0, 255]; this.colors.bg = [255, 255, 255, 255]; this.shell.sync(); }); return; }
      if (k === 'q') { run(() => this.setQuickMask(!this.quickMask)); return; }
      if (k === '[' || k === ']') { run(() => { const key = this.toolId === 'pencil' ? 'pencilSize' : this.toolId === 'shape' || this.toolId === 'line' || this.toolId === 'curve' ? 'shapeSize' : 'size'; const v = this.opts[key]; this.setOpt(key, Math.max(1, Math.min(1000, Math.round(k === ']' ? v * 1.2 + 1 : v / 1.2 - (v > 1 ? 1 : 0))))); this.view.drawOverlay(); }); return; }
      if (/^[0-9]$/.test(k) && this._tool && ['brush', 'eraser', 'clone', 'heal'].includes(this.toolId)) { run(() => this.setOpt('opacity', k === '0' ? 100 : +k * 10)); return; }
      if (k === '+' || k === '=') { run(() => this.view.zoomStep(1)); return; }
      if (k === '-') { run(() => this.view.zoomStep(-1)); return; }
      extKey(false); // the features' tools and shortcuts (Paint's own keys come first)
    };
    root.addEventListener('keydown', this.onKey);
  }
}

function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS) || '{}') || {}; } catch { return {}; } }
