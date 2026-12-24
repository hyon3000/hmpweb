// Paint: layer commands and the panels of the Advanced view (Layers, History, Channels, Paths, Histogram, Adjustments,
// Filters). Separating a picture into layers and combining layers use the layer library (layers/index.mjs) when it is there.
import { createLayer, copyLayer, readRegion, writeRegion, layerRect, contentBounds, mergeDown as docMergeDown, applyMask, BLENDS, intersect, union } from './paint-doc.mjs';
import { makeMask, combine, maskBounds, invertMask, polygonMask, isEmpty } from './paint-mask.mjs';
import { composite } from './paint-view.mjs';
import { pathPolygon, pathCommands } from './paint-tools.mjs';
import { Stroke } from './paint-brush.mjs';
import { h, openDialog, numberField, paramControls } from './paint-ui.mjs';
import { STILL_ADDING } from './paint-adjust.mjs';

const canvasImage = cv => ({ width: cv.width, height: cv.height, data: cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data });
let layersLib = null, layersTried = null;
export async function loadLayersLib() { if (layersLib) return layersLib; layersTried ||= import('./layers/index.mjs?v=0').then(m => (layersLib = m), () => null); return layersTried; }

/* ===================== layer commands ===================== */
export function installLayerCommands(app) {
  const doc = () => app.doc;
  const insertAbove = (l, i = app.active) => { doc().layers.splice(i + 1, 0, l); app.active = i + 1; };
  Object.assign(app, {
    newLayer(name) { app.commitPending(); app.beginStep('New layer', false); app.history.saveStructure(); insertAbove(createLayer(doc().width, doc().height, { name: name || 'Layer ' + (doc().layers.length) })); app.endStep(); },
    duplicateLayer() { const l = app.layer; if (!l) return; app.commitPending(); app.beginStep('Duplicate layer', false); app.history.saveStructure(); const c = copyLayer(l); for (const k of ['text', 'shape', 'styles', 'clip', 'fill', 'lockAlpha', 'lockPixels', 'lockPosition']) if (l[k] !== undefined) c[k] = structuredClone(l[k]); insertAbove(c); app.endStep(); },
    deleteLayer() { const L = doc().layers; if (L.length < 2) { app.status('A picture needs at least one layer.'); return; } app.commitPending(); app.beginStep('Delete layer', false); app.history.saveStructure(); const gone = new Set(app.selectedLayers().length > 1 ? app.selectedLayers() : [app.layer]); if (gone.size >= L.length) gone.delete(L[0]); doc().layers = L.filter(l => !gone.has(l)); app.active = Math.min(app.active, doc().layers.length - 1); app.picked.clear(); app.endStep(); },
    renameLayer(l, name) { if (!name || name === l.name) return; app.beginStep('Rename layer', false); app.history.saveStructure(); l.name = name; app.endStep(); },
    moveLayer(from, to) { const L = doc().layers; to = Math.max(0, Math.min(L.length - 1, to)); if (from === to) return; app.commitPending(); app.beginStep('Move layer in the list', false); app.history.saveStructure(); const [l] = L.splice(from, 1); L.splice(to, 0, l); app.active = to; app.endStep(); },
    setLayerProp(l, key, value, name = 'Layer settings', merge = false) { if (l[key] === value) return; if (!merge || !app.history.active) { app.beginStep(name, false); app.history.saveStructure(); l[key] = value; app.endStep(); } else l[key] = value; app.view.invalidate(); },
    toggleVisible(l) { app.beginStep(l.visible ? 'Hide layer' : 'Show layer', false); app.history.saveStructure(); l.visible = !l.visible; app.endStep(); },
    // New layer via copy / via cut: the selected part (or the whole layer) becomes a new layer above.
    layerVia(cut) {
      const l = app.layer; if (!l) return;
      app.commitPending();
      const r = app.sel ? intersect(layerRect(l), app.selBounds() || { x: 0, y: 0, w: 0, h: 0 }) : layerRect(l);
      if (!r) { app.status('The selection does not touch this layer.'); return; }
      const img = readRegion(l, r), m = app.sel ? app.selCut(r) : null;
      if (m) for (let p = 0; p < m.length; p++) img.data[p * 4 + 3] = img.data[p * 4 + 3] * m[p] / 255;
      app.beginStep(cut ? 'Layer via cut' : 'Layer via copy', false); app.history.saveStructure();
      if (cut) {
        if (l.locked || l.lockPixels) { app.cancelStep(); app.lockedNote(); return; }
        app.history.touch(l, r); const keep = readRegion(l, r);
        for (let p = 0; p < r.w * r.h; p++) keep.data[p * 4 + 3] = keep.data[p * 4 + 3] * (255 - (m ? m[p] : 255)) / 255;
        writeRegion(l, keep, r.x, r.y);
      }
      insertAbove(createLayer(r.w, r.h, { name: l.name + (cut ? ' cut' : ' copy'), x: r.x, y: r.y, data: img.data }));
      app.endStep(); app.view.invalidateAll();
    },
    mergeDown() {
      const i = app.active; if (i <= 0) { app.status('There is no layer below to merge with.'); return; }
      app.commitPending(); app.beginStep('Merge down', false); app.history.saveStructure();
      const top = doc().layers[i], bottom = doc().layers[i - 1];
      if (!top.mask && !top.clip && !app.hasStyles(top) && (top.fill ?? 1) === 1 && !bottom.mask && !app.hasStyles(bottom)) docMergeDown(doc(), i); // pixel-exact merge
      else { const r = union(layerRect(bottom), app.drawnRect(top)), cv = composite(app.view, [{ ...bottom, opacity: 1, blend: 'normal', mask: null, styles: null }, top].map(x => x), r); replaceLayers([bottom, top], { name: bottom.name, x: r.x, y: r.y, ...canvasImage(cv), opacity: bottom.opacity, blend: bottom.blend }); }
      app.active = Math.max(0, i - 1); app.endStep(); app.view.invalidateAll();
    },
    mergeVisible() { const vis = doc().layers.filter(l => l.visible); if (vis.length < 2) { app.status('Two or more layers must be visible to merge them.'); return; } mergeList(vis, 'Merge visible'); },
    mergeSelected() { const s = app.selectedLayers(); if (s.length < 2) { app.status('Pick two or more layers in the list first (Ctrl+click or Shift+click).'); return; } mergeList(s, 'Merge layers'); },
    flattenImage() {
      app.commitPending(); app.beginStep('Flatten', false); app.history.saveStructure();
      const d = doc(), cv = composite(app.view, d.layers, { x: 0, y: 0, w: d.width, h: d.height });
      d.layers = [createLayer(d.width, d.height, { name: 'Background', data: canvasImage(cv).data })]; app.active = 0; app.picked.clear();
      app.endStep(); app.view.invalidateAll();
    },
    stampVisible() {
      app.commitPending(); app.beginStep('Stamp visible', false); app.history.saveStructure();
      const d = doc(), cv = composite(app.view, d.layers, { x: 0, y: 0, w: d.width, h: d.height });
      d.layers.push(createLayer(d.width, d.height, { name: 'Stamp', data: canvasImage(cv).data })); app.active = d.layers.length - 1;
      app.endStep();
    },
    layerFromBackground() { const l = doc().layers[0]; app.beginStep('Layer from background', false); app.history.saveStructure(); if (l.name === 'Background') l.name = 'Layer 0'; l.locked = false; l.lockPosition = false; l.lockAlpha = false; l.lockPixels = false; app.endStep(); },
    groupLayers() {
      const s = app.selectedLayers().length ? app.selectedLayers() : [app.layer], name = 'Group ' + (1 + new Set(doc().layers.flatMap(l => l.group || [])).size);
      app.beginStep('Group layers', false); app.history.saveStructure(); for (const l of s) l.group = [...(l.group || []), name];
      // members sit next to each other in the list
      const L = doc().layers, idx = L.indexOf(s.at(-1)); const rest = L.filter(l => !s.includes(l)); const pos = rest.indexOf(L.slice(idx + 1).find(l => !s.includes(l)) ?? null); doc().layers = pos < 0 ? [...rest, ...s] : [...rest.slice(0, pos), ...s, ...rest.slice(pos)];
      app.active = doc().layers.indexOf(s.at(-1)); app.endStep();
    },
    ungroupLayers() { const l = app.layer; if (!l?.group?.length) { app.status('This layer is not in a group.'); return; } const g = l.group.at(-1); app.beginStep('Ungroup', false); app.history.saveStructure(); for (const x of doc().layers) if (x.group?.at(-1) === g) { x.group = x.group.slice(0, -1); if (!x.group.length) delete x.group; } app.endStep(); },
    toggleClip() { const l = app.layer; if (!l || app.active === 0) { app.status('A clipping mask needs a layer below it.'); return; } app.setLayerProp(l, 'clip', !l.clip, l.clip ? 'Release clipping mask' : 'Create clipping mask'); },
    linkLayers() { const s = app.selectedLayers(); if (s.length < 2) { app.status('Pick two or more layers in the list first (Ctrl+click), then link them.'); return; } const id = 'link' + Date.now(); app.beginStep('Link layers', false); app.history.saveStructure(); for (const l of s) l.link = id; app.endStep(); },
    unlinkLayers() { const l = app.layer; if (!l?.link) return; app.beginStep('Unlink layers', false); app.history.saveStructure(); const id = l.link; for (const x of doc().layers) if (x.link === id) delete x.link; app.endStep(); },
    // masks
    addMask(kind) {
      const l = app.layer; if (!l) return;
      const d = doc(), r = union(layerRect(l), { x: 0, y: 0, w: d.width, h: d.height });
      const m = { x: r.x, y: r.y, width: r.w, height: r.h, data: new Uint8Array(r.w * r.h), enabled: true, background: kind === 'hide' || kind === 'hide-sel' ? 0 : 255 };
      if (kind === 'reveal') m.data.fill(255);
      if ((kind === 'reveal-sel' || kind === 'hide-sel')) {
        if (!app.sel) { app.status('Make a selection first.'); return; }
        const s = app.sel;
        for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) { const X = r.x + i, Y = r.y + j, v = X >= 0 && Y >= 0 && X < s.width && Y < s.height ? s.data[Y * s.width + X] : 0; m.data[j * r.w + i] = kind === 'reveal-sel' ? v : 255 - v; }
        m.background = kind === 'reveal-sel' ? 0 : 255;
      }
      app.beginStep('Add layer mask', false); app.history.saveStructure(); l.mask = m; app.endStep(); app.editMask = true; app.onLayers?.();
    },
    deleteMask() { const l = app.layer; if (!l?.mask) return; app.beginStep('Delete layer mask', false); app.history.saveStructure(); delete l.mask; app.editMask = false; app.endStep(); },
    applyLayerMask() { const l = app.layer; if (!l?.mask) return; app.beginStep('Apply layer mask', false); applyMask(l, app.history); app.editMask = false; app.endStep(); app.view.invalidateAll(); },
    toggleMask() { const l = app.layer; if (!l?.mask) return; app.beginStep(l.mask.enabled === false ? 'Enable layer mask' : 'Disable layer mask', false); app.history.saveStructure(); l.mask = { ...l.mask, enabled: l.mask.enabled === false }; app.endStep(); },
    invertLayerMask() { const l = app.layer; if (!l?.mask) return; app.beginStep('Invert layer mask', false); app.history.saveStructure(); const d = new Uint8Array(l.mask.data.length); for (let k = 0; k < d.length; k++) d[k] = 255 - l.mask.data[k]; l.mask = { ...l.mask, data: d, background: 255 - (l.mask.background ?? 0) }; app.endStep(); },
    maskToSelection() { const l = app.layer; if (!l?.mask) return; const d = doc(), s = makeMask(d.width, d.height), m = l.mask; for (let j = 0; j < d.height; j++) for (let i = 0; i < d.width; i++) { const x = i - m.x, y = j - m.y; s.data[j * d.width + i] = x >= 0 && y >= 0 && x < m.width && y < m.height ? m.data[y * m.width + x] : (m.background ?? 0); } app.setSelection(isEmpty(s) ? null : s, 'Mask to selection'); },
    // align and distribute (the picked layers, or linked ones; to the selection or the whole picture)
    alignLayers(how) {
      const s = app.selectedLayers().length > 1 ? app.selectedLayers() : app.linkedLayers(app.layer);
      const ref = app.sel ? app.selBounds() : (s.length > 1 ? null : { x: 0, y: 0, w: doc().width, h: doc().height });
      const boxes = s.map(l => [l, contentBounds(l)]).filter(([, b]) => b);
      if (!boxes.length) return;
      const R = ref || boxes.reduce((a, [, b]) => union(a, b), boxes[0][1]);
      app.beginStep('Align layers', false); app.history.saveStructure();
      for (const [l, b] of boxes) {
        let dx = 0, dy = 0;
        if (how === 'left') dx = R.x - b.x; if (how === 'right') dx = R.x + R.w - (b.x + b.w); if (how === 'hcenter') dx = Math.round(R.x + R.w / 2 - (b.x + b.w / 2));
        if (how === 'top') dy = R.y - b.y; if (how === 'bottom') dy = R.y + R.h - (b.y + b.h); if (how === 'vcenter') dy = Math.round(R.y + R.h / 2 - (b.y + b.h / 2));
        l.x += dx; l.y += dy; if (l.mask) { l.mask = { ...l.mask, x: l.mask.x + dx, y: l.mask.y + dy }; }
      }
      app.endStep();
    },
    distributeLayers(axis) {
      const s = app.selectedLayers().length > 2 ? app.selectedLayers() : app.linkedLayers(app.layer);
      const boxes = s.map(l => [l, contentBounds(l)]).filter(([, b]) => b);
      if (boxes.length < 3) { app.status('Pick three or more layers to spread them out evenly.'); return; }
      const c = ([, b]) => axis === 'h' ? b.x + b.w / 2 : b.y + b.h / 2;
      boxes.sort((a, b) => c(a) - c(b));
      const first = c(boxes[0]), last = c(boxes.at(-1)), step = (last - first) / (boxes.length - 1);
      app.beginStep('Distribute layers', false); app.history.saveStructure();
      boxes.forEach((e, k) => { const d = Math.round(first + step * k - c(e)); if (axis === 'h') e[0].x += d; else e[0].y += d; if (e[0].mask) e[0].mask = { ...e[0].mask, x: e[0].mask.x + (axis === 'h' ? d : 0), y: e[0].mask.y + (axis === 'h' ? 0 : d) }; });
      app.endStep();
    },
  });
  function mergeList(list, name) {
    app.commitPending(); app.beginStep(name, false); app.history.saveStructure();
    const d = doc(), r = list.reduce((a, l) => union(a, app.drawnRect(l)), app.drawnRect(list[0]));
    const cv = composite(app.view, d.layers.filter(l => list.includes(l)), r);
    replaceLayers(list, { name: list.at(-1).name, x: r.x, y: r.y, ...canvasImage(cv), opacity: 1, blend: 'normal' });
    app.endStep(); app.view.invalidateAll();
  }
  function replaceLayers(list, { name, x, y, width, height, data, opacity, blend }) {
    const d = doc(), top = list.reduce((a, l) => Math.max(a, d.layers.indexOf(l)), -1), n = createLayer(width, height, { name, x, y, data });
    n.opacity = opacity ?? 1; n.blend = blend || 'normal';
    d.layers = d.layers.flatMap((l, i) => i === top ? [n] : list.includes(l) ? [] : [l]);
    app.active = d.layers.indexOf(n); app.picked.clear();
  }
}

/* ===================== separate and combine (layer library) ===================== */
const LIB = [
  ['separateColors', 'Separate into layers by colours…', 'separate'], ['separateTones', 'Separate into layers by tones…', 'separate'], ['separateObjects', 'Separate objects into layers', 'separate'],
  ['separateTiles', 'Cut into tiles (layers)…', 'separate'], ['decompose', 'Channels to layers…', 'separate'], ['compose', 'Compose channels from layers', 'combine'],
  ['extractSubject', 'Select subject', 'select'], ['decontaminate', 'Decontaminate colours', 'separate'],
  ['align', 'Auto-align layers', 'combine'], ['focusStack', 'Auto-blend focus stack', 'combine'], ['exposureFusion', 'Merge exposures (HDR)', 'combine'],
  ['stackMedian', 'Stack: median (removes moving things)', 'combine'], ['stackMean', 'Stack: mean (less noise)', 'combine'],
];
export const LIB_MENU = LIB;
export async function runLib(app, fn) {
  const L = await loadLayersLib();
  if (!L || typeof L[fn] !== 'function') { app.status(STILL_ADDING); return; }
  const d = app.doc, l = app.layer, full = { x: 0, y: 0, w: d.width, h: d.height };
  const imgOf = x => readRegion(x, full), active = l ? imgOf(l) : null;
  const visible = d.layers.filter(x => x.visible).map(imgOf);
  const asLayers = res => (Array.isArray(res) ? res : res?.layers || []).filter(x => x && x.data);
  const stop = app.progress('Working…', null);
  try {
    let res;
    if (fn === 'extractSubject') {
      res = await L.extractSubject(active, {});
      const m = res?.data ? res : res?.mask;
      if (!m) { app.status('No subject was found.'); return; }
      const sel = makeMask(d.width, d.height); sel.data.set(m.data.subarray(0, sel.data.length));
      app.setSelection(sel, 'Select subject'); return;
    }
    if (fn === 'align') { const moves = await L.align(visible, {}); const out = L.applyAlign ? await L.applyAlign(visible, moves) : moves; return addLayers(app, asLayers(out).map((x, k) => ({ ...x, name: x.name || 'Aligned ' + (k + 1) })), 'Auto-align layers'); }
    const one = ['separateColors', 'separateTones', 'separateObjects', 'separateTiles', 'decompose', 'decontaminate'].includes(fn);
    res = await L[fn](one ? active : visible, {});
    const list = res?.data ? [res] : asLayers(res);
    if (!list.length) { app.status('Nothing came out of this.'); return; }
    addLayers(app, list.map((x, k) => ({ x: 0, y: 0, ...x, name: x.name || LIB.find(e => e[0] === fn)[1].replace(/[….]+$/, '') + ' ' + (k + 1) })), LIB.find(e => e[0] === fn)[1].replace(/[….]+$/, ''));
  } catch (e) { app.fail(e, 'This could not be done for this picture.'); } finally { stop.done(); }
}
export function addLayers(app, list, name) {
  if (!list.length) return;
  app.commitPending(); app.beginStep(name, false); app.history.saveStructure();
  for (const x of list) { const n = createLayer(x.width, x.height, { name: x.name, x: x.x || 0, y: x.y || 0, data: new Uint8ClampedArray(x.data) }); n.opacity = x.opacity ?? 1; n.visible = x.visible !== false; n.blend = x.blend || 'normal'; app.doc.layers.splice(app.active + 1, 0, n); app.active++; }
  app.endStep(); app.view.invalidateAll();
}

/* ===================== layer styles (kept on the layer, drawn from their own render) ===================== */
export async function layerStyleDialog(app) {
  const l = app.layer; if (!l) return;
  const fx = app.fxModule || await (await import('./paint-adjust.mjs')).loadFx();
  if (!fx?.list) { app.status(STILL_ADDING); return; }
  const light = fx.list().filter(m => m.group === 'Light');
  const styles = structuredClone(l.styles || []);
  const old = structuredClone(l.styles || null);
  const rows = h('div', { class: 'pt-styles' });
  const apply = () => { l.styles = styles.filter(s => s.on).length ? structuredClone(styles) : null; app.styleChanged(l); };
  for (const m of light) {
    let s = styles.find(x => x.id === m.id);
    const on = h('input', { type: 'checkbox', checked: !!s?.on });
    const params = s?.params || Object.fromEntries(m.params.map(p => [p.key, typeof p.default === 'object' && p.default ? structuredClone(p.default) : p.default]));
    const box = paramControls(app, m.params, params, () => { if (!s) { s = { id: m.id, params, on: true }; styles.push(s); on.checked = true; } apply(); });
    box.hidden = !s?.on;
    on.addEventListener('change', () => { if (!s) { s = { id: m.id, params, on: true }; styles.push(s); } s.on = on.checked; box.hidden = !on.checked; apply(); });
    rows.append(h('details', { open: !!s?.on }, h('summary', {}, h('label', { class: 'pt-check' }, on, h('span', { textContent: m.name }))), box));
  }
  const r = await openDialog(app, 'Layer style: ' + l.name, { body: h('div', {}, rows, h('p', { class: 'pt-hint', textContent: 'Styles stay editable: they follow the layer when you paint on it. Layer > Rasterize layer style makes them pixels.' })), wide: true }).result;
  if (r === 'ok') { const now = l.styles; l.styles = old; app.beginStep('Layer style', false); app.history.saveStructure(); l.styles = now; app.endStep(); app.styleChanged(l); }
  else { l.styles = old; app.styleChanged(l); }
}

/* ===================== panels ===================== */
export function buildPanels(app, host) {
  const tabs = [['layers', 'Layers'], ['history', 'History'], ['channels', 'Channels'], ['paths', 'Paths'], ['histogram', 'Histogram'], ['adjust', 'Adjustments'], ['filters', 'Filters']];
  const bar = h('div', { class: 'pt-tabs', role: 'tablist' }), body = h('div', { class: 'pt-panel-body' });
  let cur = 'layers';
  const show = id => { cur = id; for (const b of bar.children) b.setAttribute('aria-selected', String(b.dataset.id === id)); render(); };
  for (const [id, name] of tabs) { const b = h('button', { type: 'button', role: 'tab', dataset: { id }, textContent: name }); b.addEventListener('click', () => show(id)); bar.append(b); }
  host.append(bar, body);
  let pending = 0;
  const render = () => { pending = 0; if (host.hidden || !app.advanced) return; body.replaceChildren(({ layers: layersPanel, history: historyPanel, channels: channelsPanel, paths: pathsPanel, histogram: histogramPanel, adjust: adjustPanel, filters: filtersPanel })[cur](app)); };
  app.refreshPanels = () => { if (!pending) pending = requestAnimationFrame(render); };
  app.showPanel = show;
  show('layers');
}
function layersPanel(app) {
  const d = app.doc, l = app.layer, wrap = h('div', { class: 'pt-layers' });
  if (!l) return wrap;
  const blend = h('select', { 'aria-label': 'Blend mode', title: 'Blend mode' }, BLENDS.map(([id, name]) => h('option', { value: id, textContent: name })));
  blend.value = l.blend || 'normal'; blend.addEventListener('change', () => app.setLayerProp(l, 'blend', blend.value, 'Blend mode'));
  const op = numberField({ label: 'Opacity', min: 0, max: 100, step: 1, value: Math.round(l.opacity * 100), unit: '%', onInput: v => { l.opacity = v / 100; app.view.invalidate(); } });
  op.input.addEventListener('change', () => { const v = op.get() / 100; l.opacity = l.opacityStart ?? l.opacity; app.setLayerProp(l, 'opacity', v, 'Opacity'); });
  const fill = numberField({ label: 'Fill', min: 0, max: 100, step: 1, value: Math.round((l.fill ?? 1) * 100), unit: '%', onInput: v => { l.fill = v / 100; app.view.invalidate(); } });
  const locks = h('div', { class: 'pt-locks' }, h('span', { textContent: 'Lock:' }),
    ...[['lockAlpha', 'Transparency', '▦'], ['lockPixels', 'Pixels', '✎'], ['lockPosition', 'Position', '✥'], ['locked', 'All', '🔒︎']].map(([k, name, icon]) => {
      const b = h('button', { type: 'button', class: 'pt-lockbtn' + (l[k] ? ' on' : ''), title: 'Lock ' + name.toLowerCase(), 'aria-pressed': String(!!l[k]), textContent: icon, 'aria-label': 'Lock ' + name.toLowerCase() });
      b.addEventListener('click', () => app.setLayerProp(l, k, !l[k], (l[k] ? 'Unlock ' : 'Lock ') + name.toLowerCase())); return b;
    }));
  const list = h('div', { class: 'pt-layerlist', role: 'listbox', 'aria-label': 'Layers' });
  let lastGroup = '';
  for (let i = d.layers.length - 1; i >= 0; i--) {
    const x = d.layers[i], g = (x.group || []).join(' / ');
    if (g && g !== lastGroup) {
      const all = d.layers.filter(y => (y.group || []).join(' / ') === g), vis = all.some(y => y.visible);
      const eye = h('button', { type: 'button', class: 'pt-eye' + (vis ? ' on' : ''), title: 'Show or hide the group', textContent: vis ? '👁︎' : '·' });
      eye.addEventListener('click', () => { app.beginStep('Show or hide group', false); app.history.saveStructure(); for (const y of all) y.visible = !vis; app.endStep(); });
      list.append(h('div', { class: 'pt-grouprow' }, eye, h('span', { textContent: '📁︎ ' + g })));
    }
    lastGroup = g;
    const row = h('div', { class: 'pt-layerrow' + (i === app.active ? ' on' : '') + (app.picked.has(x) ? ' picked' : '') + (g ? ' ingroup' : ''), role: 'option', 'aria-selected': String(i === app.active), draggable: true, dataset: { i } });
    const eye = h('button', { type: 'button', class: 'pt-eye' + (x.visible ? ' on' : ''), title: x.visible ? 'Hide this layer' : 'Show this layer', 'aria-label': (x.visible ? 'Hide ' : 'Show ') + x.name, textContent: x.visible ? '👁︎' : '·' });
    eye.addEventListener('click', e => { e.stopPropagation(); app.toggleVisible(x); });
    const th = h('canvas', { width: 40, height: 30, class: 'pt-lthumb' }); drawLayerThumb(app, th, x);
    const parts = [eye, x.clip ? h('span', { class: 'pt-clipmark', title: 'Clipped to the layer below', textContent: '↳' }) : null, th];
    if (x.mask) { const mt = h('canvas', { width: 30, height: 30, class: 'pt-mthumb' + (app.editMask && i === app.active ? ' on' : '') + (x.mask.enabled === false ? ' off' : ''), title: 'Layer mask: click to paint on it' }); drawMaskThumb(mt, x.mask); mt.addEventListener('click', e => { e.stopPropagation(); app.setActive(i); app.editMask = !(app.editMask && i === app.active) || i !== app.active; app.refreshPanels(); app.onLayers?.(); }); parts.push(mt); }
    const name = h('span', { class: 'pt-lname', textContent: x.name });
    name.addEventListener('dblclick', e => { e.stopPropagation(); const inp = h('input', { type: 'text', value: x.name, class: 'pt-lrename', 'aria-label': 'Layer name' }); name.replaceWith(inp); inp.focus(); inp.select(); const done = () => { app.renameLayer(x, inp.value.trim()); app.refreshPanels(); }; inp.addEventListener('blur', done); inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.value = x.name; inp.blur(); } }); });
    parts.push(name);
    const marks = [x.locked ? '🔒︎' : x.lockPixels ? '✎' : x.lockPosition ? '✥' : x.lockAlpha ? '▦' : '', x.link ? '🔗︎' : '', app.hasStyles(x) ? 'fx' : '', x.text ? 'T' : ''].filter(Boolean).join(' ');
    if (marks) parts.push(h('span', { class: 'pt-lmarks', textContent: marks }));
    row.append(...parts);
    row.addEventListener('click', e => { if (e.shiftKey || e.ctrlKey || e.metaKey) { app.picked.has(x) ? app.picked.delete(x) : app.picked.add(x); app.picked.add(app.layer); } else { app.picked.clear(); app.editMask = false; } app.setActive(i); });
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-paint-layer', String(i)); e.dataTransfer.effectAllowed = 'move'; });
    row.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-paint-layer')) { e.preventDefault(); row.classList.add('pt-dropto'); } });
    row.addEventListener('dragleave', () => row.classList.remove('pt-dropto'));
    row.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); row.classList.remove('pt-dropto'); const from = +e.dataTransfer.getData('text/x-paint-layer'); if (Number.isFinite(from)) app.moveLayer(from, i); });
    list.append(row);
  }
  const btn = (label, title, fn) => { const b = h('button', { type: 'button', class: 'pt-iconbtn', title, 'aria-label': title, textContent: label }); b.addEventListener('click', fn); return b; };
  const tools = h('div', { class: 'pt-layertools' },
    btn('＋', 'New layer (Shift+Ctrl+N)', () => app.newLayer()), btn('⧉', 'Duplicate layer', () => app.duplicateLayer()), btn('📁︎', 'Group layers (Ctrl+G)', () => app.groupLayers()),
    btn('◐', 'Add a layer mask (shows the selection if there is one)', () => app.addMask(app.sel ? 'reveal-sel' : 'reveal')), btn('fx', 'Layer style (shadow, glow, stroke…)', () => layerStyleDialog(app)),
    btn('▲', 'Move layer up', () => app.moveLayer(app.active, app.active + 1)), btn('▼', 'Move layer down', () => app.moveLayer(app.active, app.active - 1)),
    btn('⤓', 'Merge down (Ctrl+E)', () => app.mergeDown()), btn('🗑︎', 'Delete layer', () => app.deleteLayer()));
  wrap.append(h('div', { class: 'pt-layerprops' }, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Blend' }), blend), op, fill, locks), list, tools);
  if (app.editMask && l.mask) wrap.append(h('p', { class: 'pt-hint', textContent: 'Painting changes the mask: black hides, white shows.' }));
  return wrap;
}
function drawLayerThumb(app, cv, l) {
  const g = cv.getContext('2d'), c = app.view.cacheOf(l), k = Math.min(cv.width / Math.max(1, app.doc.width), cv.height / Math.max(1, app.doc.height));
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#ddd';
  for (let y = 0; y < cv.height; y += 5) for (let x = (y / 5) % 2 * 5; x < cv.width; x += 10) g.fillRect(x, y, 5, 5);
  g.imageSmoothingQuality = 'high';
  g.drawImage(c.canvas, l.x * k + (cv.width - app.doc.width * k) / 2, l.y * k + (cv.height - app.doc.height * k) / 2, l.width * k, l.height * k);
}
function drawMaskThumb(cv, m) {
  const g = cv.getContext('2d'), k = Math.min(cv.width / m.width, cv.height / m.height), t = document.createElement('canvas'); t.width = m.width; t.height = m.height;
  const img = t.getContext('2d').createImageData(m.width, m.height); for (let p = 0; p < m.data.length; p++) { const v = m.data[p]; img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = v; img.data[p * 4 + 3] = 255; }
  t.getContext('2d').putImageData(img, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(t, 0, 0, m.width * k, m.height * k);
}
function historyPanel(app) {
  const H = app.history, list = h('div', { class: 'pt-histlist', role: 'listbox', 'aria-label': 'History' });
  const row = (i, name) => { const r = h('div', { class: 'pt-histrow' + (i === H.index ? ' on' : '') + (i > H.index ? ' undone' : ''), role: 'option', textContent: name }); r.addEventListener('click', () => app.jumpHistory(i)); return r; };
  list.append(row(0, app.openedAs || 'Open'));
  H.names().forEach((n, k) => list.append(row(k + 1, n)));
  setTimeout(() => list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }), 0);
  return h('div', {}, list, h('p', { class: 'pt-hint', textContent: 'Click a step to go back to it. Painting after going back removes the later steps.' }));
}
function channelsPanel(app) {
  const v = app.view, box = h('div', { class: 'pt-channels' });
  for (const [id, name] of [['rgb', 'RGB'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue'], ['a', 'Transparency']]) {
    const r = h('button', { type: 'button', class: 'pt-chrow' + (v.channel === id ? ' on' : ''), textContent: name, title: id === 'rgb' ? 'Show all colours' : 'Show only this channel (in grey). Ctrl+click: load it as a selection' });
    r.addEventListener('click', e => { if ((e.ctrlKey || e.metaKey) && id !== 'rgb') return app.channelToSelection(id); v.channel = id; v.invalidate(); app.refreshPanels(); });
    box.append(r);
  }
  box.append(h('div', { class: 'pt-sub', textContent: 'Saved selections' }));
  for (const [k, c] of (app.doc.channels || []).entries()) {
    const r = h('div', { class: 'pt-chrow' }, h('span', { textContent: c.name }));
    const load = h('button', { type: 'button', class: 'pt-mini', textContent: 'Load' }); load.addEventListener('click', () => app.setSelection(c.mask, 'Load selection'));
    const del = h('button', { type: 'button', class: 'pt-mini', textContent: 'Delete' }); del.addEventListener('click', () => { app.doc.channels.splice(k, 1); app.refreshPanels(); });
    r.append(load, del); box.append(r);
  }
  const save = h('button', { type: 'button', textContent: 'Save the selection' }); save.addEventListener('click', () => app.saveSelectionChannel());
  const split = h('button', { type: 'button', textContent: 'Channels to layers' }); split.addEventListener('click', () => runLib(app, 'decompose'));
  const join = h('button', { type: 'button', textContent: 'Layers to channels' }); join.addEventListener('click', () => runLib(app, 'compose'));
  box.append(h('div', { class: 'pt-row' }, save, split, join));
  return box;
}
function pathsPanel(app) {
  const box = h('div', { class: 'pt-paths' });
  if (!app.paths.length) box.append(h('p', { class: 'pt-hint', textContent: 'Draw a path with the Pen tool (P): click for corners, drag for curves, click the first point to close.' }));
  for (const p of app.paths) {
    const r = h('button', { type: 'button', class: 'pt-chrow' + (p === app.currentPath ? ' on' : ''), textContent: p.name + (p.closed ? '' : ' (open)') });
    r.addEventListener('click', () => { app.currentPath = p; app.refreshPanels(); app.view.drawOverlay(); });
    box.append(r);
  }
  const act = (label, fn) => { const b = h('button', { type: 'button', textContent: label, disabled: !app.currentPath }); b.addEventListener('click', fn); return b; };
  box.append(h('div', { class: 'pt-row' },
    act('Make selection', () => app.pathToSelection(app.currentPath)), act('Fill with colour 1', () => app.fillPath(app.currentPath)), act('Stroke with the brush', () => app.strokePath(app.currentPath)),
    act('Delete path', () => { app.paths.splice(app.paths.indexOf(app.currentPath), 1); app.currentPath = null; app.refreshPanels(); app.view.drawOverlay(); })));
  const pen = h('button', { type: 'button', textContent: 'Pen tool' }); pen.addEventListener('click', () => app.setTool('pen'));
  box.append(pen);
  return box;
}
function histogramPanel(app) {
  const box = h('div', { class: 'pt-histo' }), cv = h('canvas', { width: 256, height: 120, class: 'pt-histcv', 'aria-label': 'Histogram' }), sel = h('select', { 'aria-label': 'Channel' }, ['luma', 'r', 'g', 'b', 'a'].map(k => h('option', { value: k, textContent: { luma: 'Brightness', r: 'Red', g: 'Green', b: 'Blue', a: 'Transparency' }[k] })));
  const stats = h('p', { class: 'pt-hint' });
  const draw = async () => {
    const fx = app.fxModule || await (await import('./paint-adjust.mjs')).loadFx();
    if (!fx?.histogram) { stats.textContent = STILL_ADDING; return; }
    const l = app.layer, d = app.doc, full = { x: 0, y: 0, w: d.width, h: d.height };
    let img = readRegion(l, full); const k = Math.min(1, Math.sqrt(1e6 / (d.width * d.height)));
    if (k < 1) { const t = h('canvas', { width: d.width, height: d.height }); t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), d.width, d.height), 0, 0); const s = h('canvas', { width: Math.round(d.width * k), height: Math.round(d.height * k) }); s.getContext('2d').drawImage(t, 0, 0, s.width, s.height); img = { width: s.width, height: s.height, data: s.getContext('2d').getImageData(0, 0, s.width, s.height).data }; }
    const hst = fx.histogram(img, null)[sel.value], g = cv.getContext('2d'), mx = Math.max(1, ...hst);
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 120); g.fillStyle = { luma: '#444', r: '#d33', g: '#3a3', b: '#36d', a: '#888' }[sel.value];
    for (let i = 0; i < 256; i++) { const v = hst[i] / mx * 118; g.fillRect(i, 120 - v, 1, v); }
    let n = 0, sum = 0; for (let i = 0; i < 256; i++) { n += hst[i]; sum += hst[i] * i; }
    stats.textContent = n ? `Average ${(sum / n).toFixed(1)} · ${n.toLocaleString()} pixels (active layer)` : '';
  };
  sel.addEventListener('change', draw); draw();
  box.append(sel, cv, stats);
  return box;
}
function adjustPanel(app) {
  const box = h('div', { class: 'pt-adjlist' });
  app.effectList().then(list => { for (const e of list.filter(x => x.group === 'Adjust')) { const b = h('button', { type: 'button', textContent: e.name }); b.addEventListener('click', () => app.openEffect(e)); box.append(b); } });
  return box;
}
function filtersPanel(app) {
  const box = h('div', { class: 'pt-adjlist' });
  app.effectList().then(list => {
    const groups = [...new Set(list.filter(x => x.group !== 'Adjust').map(x => x.group))];
    for (const g of groups) { const b = h('button', { type: 'button', textContent: g + ' (' + list.filter(x => x.group === g).length + ')' }); b.addEventListener('click', () => app.openGallery(g)); box.append(b); }
    const all = h('button', { type: 'button', class: 'pt-primary', textContent: 'Effects gallery…' }); all.addEventListener('click', () => app.openGallery()); box.prepend(all);
  });
  return box;
}
// paths, used by the menus
export function installPathCommands(app) {
  Object.assign(app, {
    pathToSelection(path) { if (!path || path.points.length < 3) { app.status('The path needs three or more points to make a selection.'); return; } const d = app.doc; app.applySelection(polygonMask(d.width, d.height, pathPolygon({ ...path, closed: true }), true), 'new'); },
    fillPath(path) {
      if (!path || path.points.length < 3) return;
      const l = app.layer; if (!l || l.locked || l.lockPixels) { app.lockedNote(); return; }
      const d = app.doc, m = polygonMask(d.width, d.height, pathPolygon({ ...path, closed: true }), true), b = maskBounds(m, 1); if (!b) return;
      app.beginStep('Fill path'); app.coverDoc(l); app.history.touch(l, b);
      const img = readRegion(l, b), c = app.colors.fg, sel = app.sel;
      for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) { const X = b.x + i, Y = b.y + j; let a = m.data[Y * d.width + X] / 255 * c[3] / 255; if (sel) a *= sel.data[Y * d.width + X] / 255; if (!a) continue; const p = (j * b.w + i) * 4, da = img.data[p + 3] / 255, oa = a + da * (1 - a); for (let k = 0; k < 3; k++) img.data[p + k] = (c[k] * a + img.data[p + k] * da * (1 - a)) / oa; img.data[p + 3] = oa * 255; }
      writeRegion(l, img, b.x, b.y); app.view.invalidate(l, b); app.endStep();
    },
    strokePath(path) {
      if (!path || path.points.length < 2) return;
      const l = app.layer; if (!l || l.locked || l.lockPixels) { app.lockedNote(); return; }
      app.beginStep('Stroke path'); app.coverDoc(l);
      const o = app.opts, s = new Stroke({ target: l, history: app.history, tool: 'paint', brush: app.toolId === 'pencil' ? 'pencil' : o.brush, size: app.toolId === 'pencil' ? o.pencilSize : o.size, opacity: o.opacity / 100, flow: o.flow / 100, color: app.colors.fg, sel: app.sel });
      for (const [x, y] of pathPolygon(path)) s.add(x, y, 1);
      const r = s.end(); if (r) app.view.invalidate(l, r); app.endStep();
    },
  });
  void pathCommands; void combine; void invertMask;
}
