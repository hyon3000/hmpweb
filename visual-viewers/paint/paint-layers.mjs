// Paint: layer commands and the panels of the Advanced view (Layers, History, Channels, Paths, Histogram, Adjustments,
// Filters). Separating a picture into layers and combining layers use the layer library (layers/index.mjs) when it is there.
import { createLayer, copyLayer, readRegion, writeRegion, layerRect, contentBounds, mergeDown as docMergeDown, applyMask, BLENDS, intersect, union } from './paint-doc.mjs?v=87b894ff';
import { makeMask, combine, maskBounds, invertMask, polygonMaskBox, isEmpty } from './paint-mask.mjs?v=f048b3f6';
import { composite } from './paint-view.mjs?v=559e5be6';
import { pathPolygons, subpathsOf, clonePath, transformPath, removePath, newPathName } from './paint-tools.mjs?v=6ff4752f';
import { Stroke } from './paint-brush.mjs?v=d354ff1a';
import { h, openDialog, numberField, paramControls } from './paint-ui.mjs?v=ff480f9c';
import { STILL_ADDING } from './paint-adjust.mjs?v=f7dce328';
import { WorkerQueue } from './paint-jobs.mjs?v=82fe5375';

const canvasImage = cv => ({ width: cv.width, height: cv.height, data: cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data });
let layersLib = null, layersTried = null;
export async function loadLayersLib() { if (layersLib) return layersLib; layersTried ||= import('./layers/index.mjs?v=0d84e39a').then(m => (layersLib = m), () => null); return layersTried; }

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
      if (!top.mask && !top.clip && !app.hasStyles(top) && (top.fill ?? 1) === 1 && !bottom.mask && !app.hasStyles(bottom) && !top.ext?.type && !bottom.ext?.type) docMergeDown(doc(), i); // pixel-exact merge (a feature's layer type is drawn by its own code: below)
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

/* ===================== separate, select and combine (the layer library) ===================== */
const friendlyErr = m => Object.assign(new Error(m), { friendly: true });
// One worker runs the operations one after another (paint-jobs.mjs): cancelling one never ends another.
const opJobs = new WorkerQueue(() => typeof Worker === 'undefined' ? null : new Worker(new URL('./paint-worker.mjs?v=c4ec3a8c', import.meta.url), { type: 'module' }));
// Runs a heavy operation with a progress bar and Cancel: in the worker, or here when no worker can start.
export async function runOp(app, op, args, title) {
  const ac = new AbortController(), bar = app.progress(title + '…', () => ac.abort(), { now: true });
  try {
    try {
      const m = await opJobs.run({ op, args }, { onProgress: v => bar.set(v), signal: ac.signal });
      if (m.error) throw friendlyErr(m.error);
      return m.res;
    } catch (e) { if (!e.fallback) throw e; }
    await new Promise(r => setTimeout(r, 40)); // let the progress bar show first
    const [L, ops] = await Promise.all([loadLayersLib(), import('./paint-ops.mjs?v=a41fbefc')]);
    if (!L) throw friendlyErr(STILL_ADDING);
    return ops.plain(ops.dispatch(L, op, args, { signal: ac.signal, onProgress: v => bar.set(v) }));
  } finally { bar.done(); }
}
const LABELS = { count: 'Number of colours', method: 'Method', smoothEdges: 'Smooth edges', minArea: 'Smallest area (pixels)', bands: 'Tone bands', base: 'Base', alphaThreshold: 'See-through below', background: 'Background', tolerance: 'Tolerance', rows: 'Rows', cols: 'Columns', overlap: 'Overlap (pixels)', mode: 'Channels', iterations: 'Passes', edgeRefine: 'Refine soft edges (hair)', amount: 'Amount', fuzziness: 'Fuzziness', range: 'Range', allow: 'Allow', radius: 'Detail radius', smoothness: 'Smoothness', contrast: 'Contrast weight', saturation: 'Colour weight', exposure: 'Exposure weight', format: 'Type', loop: 'Repeat (0 = for ever)', trim: 'Trim empty edges' };
const CHOICE_NAMES = { 'median-cut': 'Median cut (fast)', 'k-means': 'K-means (closer colours)', auto: 'Find it', none: 'Colours only', shadows: 'Shadows', midtones: 'Midtones', highlights: 'Highlights', skin: 'Skin tones', move: 'Move', 'move+rotate': 'Move and turn', 'move+rotate+scale': 'Move, turn and scale', gif: 'GIF', apng: 'APNG (more colours)', rgb: 'RGB', rgba: 'RGBA', hsv: 'HSV', hsl: 'HSL', lab: 'Lab', cmyk: 'CMYK', ycbcr: 'YCbCr', alpha: 'Transparency' };
export const opParams = op => (op.params || []).map(([key, type, def, a, b]) => {
  const label = LABELS[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
  if (type === 'choice') return { key, label, type, default: def, choices: a.map(c => [c, CHOICE_NAMES[c] || c]) };
  if (type === 'bool') return { key, label, type, default: def };
  return { key, label, type: type === 'int' ? 'int' : 'number', default: def, min: a, max: b, step: type === 'int' ? 1 : (b - a) / 100 };
});
// The library's operations, named in HMP's spelling (colour).
export async function libOperations() { const L = await loadLayersLib(); return L?.OPERATIONS ? L.OPERATIONS.map(o => ({ ...o, name: o.name.replace(/olor/g, 'olour') })) : []; }
const picked = app => { const s = app.selectedLayers(); return s.length > 1 ? s : app.doc.layers.filter(l => l.visible); };
const docRect = app => ({ x: 0, y: 0, w: app.doc.width, h: app.doc.height });
const visiblePicture = app => { const cv = composite(app.view, app.doc.layers, docRect(app)); return canvasImage(cv); };
const toLib = l => ({ name: l.name, x: l.x, y: l.y, width: l.width, height: l.height, data: new Uint8ClampedArray(l.data), opacity: l.opacity, visible: l.visible, blend: l.blend, ...(l.hi16?.length === l.width * l.height ? { hi16: new Uint16Array(l.hi16) } : {}) });
// Inserts layers from the library above the active layer, as they are, at their x/y (+ dx, dy), as one undo step.
export function addLayers(app, list, name, { dx = 0, dy = 0, group = null, hide = null } = {}) {
  if (!list.length) return [];
  app.commitPending(); app.beginStep(name, false); app.history.saveStructure();
  const made = [];
  for (const x of list) {
    const n = createLayer(x.width, x.height, { name: x.name || name, x: (x.x || 0) + dx, y: (x.y || 0) + dy, data: x.data instanceof Uint8ClampedArray ? x.data : new Uint8ClampedArray(x.data) });
    n.opacity = x.opacity ?? 1; n.visible = x.visible !== false; n.blend = x.blend || 'normal';
    if (x.hi16) n.hi16 = x.hi16; // exact channel values (the library uses them only where the pixel is unchanged)
    if (group) n.group = [...group];
    app.doc.layers.splice(app.active + 1, 0, n); app.active++; made.push(n);
  }
  if (hide) hide.visible = false;
  app.endStep(); app.view.invalidateAll();
  return made;
}
// Layer > Separate, Select, Layer > Combine, File (animation): one entry of OPERATIONS.
export async function runLibOp(app, opOrId) {
  app.working = (app.working || 0) + 1;
  try { return await runLibOpNow(app, opOrId); } finally { app.working--; }
}
async function runLibOpNow(app, opOrId) {
  const ops = await libOperations();
  const op = typeof opOrId === 'string' ? ops.find(o => o.id === opOrId) : opOrId;
  if (!op) { app.status(STILL_ADDING); return; }
  const params = Object.fromEntries(opParams(op).map(p => [p.key, p.default]));
  app.commitPending();
  if (['framesToLayers'].includes(op.id)) return openFrames(app);
  if (op.id === 'colorRange') return colorRangeDialog(app, op, params);
  const needsDialog = opParams(op).length && !['extractSubject', 'decontaminate'].includes(op.id);
  if (needsDialog) {
    const res = await openDialog(app, op.name.replace(/…$/, ''), { body: h('div', {}, paramControls(app, opParams(op), params, () => {}), opHint(app, op)), buttons: [['OK', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
    if (res !== 'ok') return;
  }
  const l = app.layer, title = op.name.replace(/…$/, '');
  try {
    if (op.group === 'Separate') {
      if (!l) return;
      const img = readRegion(l, layerRect(l));
      const res = await runOp(app, op.id, op.id === 'decompose' ? { img, mode: params.mode } : { img, o: params }, title);
      const list = (res.layers || []).map(x => ({ ...x, name: x.name && x.name.replace(/\b([Cc])olor\b/g, '$1olour') })); // HMP spells it "colour"
      if (!list.length) { app.status('Nothing came out of this picture.'); return; }
      const folder = (op.id === 'decompose' ? 'Channels (' + String(params.mode).toUpperCase() + ')' : title) + ' of ' + l.name;
      addLayers(app, list, title, { dx: l.x, dy: l.y, group: [...(l.group || []), folder], hide: l });
      app.status(`${list.length} layers made in the folder "${folder}". The original layer is hidden, not deleted.` + (res.notes?.length ? ' ' + res.notes.join(' ') : ''));
    } else if (op.id === 'compose') {
      const src = picked(app);
      const res = await runOp(app, 'compose', { layers: src.map(toLib), mode: params.mode }, title);
      addLayers(app, [{ ...res, name: 'Joined channels (' + String(params.mode).toUpperCase() + ')', x: src[0].x, y: src[0].y }], title);
    } else if (op.id === 'extractSubject') {
      const d = app.doc, b = app.sel ? app.selBounds() : null;
      const res = await runOp(app, 'extractSubject', { img: visiblePicture(app), o: { ...params, ...(b ? { rect: { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h } } : {}) } }, 'Finding the subject');
      const m = makeMask(d.width, d.height); m.data.set(res.mask.subarray(0, m.data.length));
      if (isEmpty(m)) { app.status('No subject was found. Draw a box around it with the rectangle selection and try again.'); return; }
      app.setSelection(m, 'Select subject');
      app.status('The subject is selected.' + (res.notes?.length ? ' ' + res.notes.join(' ') : '') + ' Layer > Layer mask > Reveal selection keeps only it.');
    } else if (op.id === 'decontaminate') {
      if (!l) return;
      if (!app.sel) { app.status('Select the subject first (Select > Select subject), then clean its edge colours.'); return; }
      const r = layerRect(l), img = readRegion(l, r), mask = app.selCut(r);
      const res = await runOp(app, 'decontaminate', { img, mask, o: params }, title);
      addLayers(app, [{ ...res, name: l.name + ' cut-out', x: r.x, y: r.y }], title, { hide: l });
      app.status('The cut-out is on a new layer; the original layer is hidden.');
    } else if (op.id === 'align') {
      const src = picked(app);
      if (src.length < 2) { app.status('Show (or pick) two or more photos of the same scene to line them up.'); return; }
      const res = await runOp(app, 'align', { layers: src.map(toLib), o: params }, title);
      app.beginStep(title, false); app.history.saveStructure();
      src.forEach((x, i) => { const y = res.layers[i]; if (y && y.data && y.width === x.width && y.height === x.height) { x.data = y.data instanceof Uint8ClampedArray ? y.data : new Uint8ClampedArray(y.data); } });
      app.endStep(); app.view.invalidateAll();
      app.status('The photos are lined up with the lowest one.');
    } else if (op.group === 'Combine') {
      const src = picked(app);
      if (src.length < 2) { app.status('Show (or pick) two or more photos of the same scene first.'); return; }
      const res = await runOp(app, op.id, { layers: src.map(toLib), o: params }, title);
      app.active = app.doc.layers.indexOf(src.at(-1));
      addLayers(app, [{ ...res, name: title, x: src[0].x, y: src[0].y }], title);
    } else if (op.id === 'layersToAnimation') await saveAnimation(app, params);
    else if (op.id === 'exportLayers') await exportAll(app, params);
    else app.status(STILL_ADDING);
  } catch (e) {
    if (e?.name === 'AbortError') { app.status('Stopped. Nothing was changed.'); return; }
    app.fail(e, 'This could not be done for this picture.');
  }
}
function opHint(app, op) {
  const t = { separateColors: 'Each colour goes to its own layer, like a screen print. Together they look like the picture.', separateTones: 'Shadows, midtones and highlights each go to their own layer.', separateObjects: 'Each separate thing on a plain or transparent background goes to its own layer.', separateTiles: 'The layer is cut into a grid of tiles, one layer each.', decompose: 'Each channel becomes a grey layer. Join channels puts them back exactly.', compose: 'Uses the picked layers (or all visible ones), from the bottom up, as the channels.', align: 'Lines up all visible (or picked) photos with the lowest one.', focusStack: 'Takes the sharpest part of each photo.', exposureFusion: 'Mixes dark, normal and bright photos into one with detail everywhere.', layersToAnimation: 'Every visible layer becomes one frame, from the bottom up.', exportLayers: 'Every layer is saved as its own PNG picture, all in one zip file.' }[op.id];
  return t ? h('p', { class: 'pt-hint', textContent: t }) : null;
}
// Select > Colour range: colours (colour 1 to start, or picked on the picture) or a tone range, with a fuzziness.
async function colorRangeDialog(app, op, params) {
  const colors = [hexOf(app.colors.fg)];
  const list = h('div', { class: 'pt-swatches' });
  const drawList = () => list.replaceChildren(...colors.map((c, k) => { const b = h('button', { type: 'button', class: 'pt-swatch', style: `background:${c}`, title: 'Remove this colour', 'aria-label': 'Remove colour ' + c }); b.addEventListener('click', () => { colors.splice(k, 1); drawList(); }); return b; }));
  drawList();
  const add = h('button', { type: 'button', class: 'pt-mini', textContent: 'Add a colour from the picture' });
  add.addEventListener('click', () => app.pickPointOnce(p => { const c = app.sampleColor(p); if (c) { colors.push(hexOf(c)); drawList(); } }));
  const body = h('div', {}, h('div', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Colours' }), list, add), paramControls(app, opParams(op), params, () => {}), h('p', { class: 'pt-hint', textContent: 'Selects every pixel near these colours, all over the picture (the magic wand only grows from where you click).' }));
  const res = await openDialog(app, 'Colour range', { body, buttons: [['OK', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (res !== 'ok') return;
  try {
    const d = app.doc, out = await runOp(app, 'colorRange', { img: visiblePicture(app), o: { ...params, range: params.range === 'none' ? undefined : params.range, colors: params.range === 'none' ? colors : [] } }, 'Colour range');
    const m = makeMask(d.width, d.height); m.data.set(out.subarray ? out.subarray(0, m.data.length) : out.mask.subarray(0, m.data.length));
    if (isEmpty(m)) { app.status('No pixels match. Raise the fuzziness or pick another colour.'); return; }
    app.applySelection(m, app.selMode || 'new');
  } catch (e) { if (e?.name !== 'AbortError') app.fail(e, 'This could not be done for this picture.'); }
}
const hexOf = c => '#' + [0, 1, 2].map(k => Math.round(c[k]).toString(16).padStart(2, '0')).join('');
// File > Open animation frames as layers (GIF, APNG, animated WebP): a new picture, one layer per frame.
export async function openFrames(app, file) {
  if (!file) file = await app.pickFile('.gif,.png,.apng,.webp,image/gif,image/png,image/webp');
  if (!file) return;
  const L = await loadLayersLib(); if (!L?.framesToLayers) { app.status(STILL_ADDING); return; }
  const ac = new AbortController(), bar = app.progress('Opening the frames…', () => ac.abort(), { now: true });
  try {
    const ext = (/\.([a-z0-9]+)$/i.exec(file.name) || [])[1]?.toLowerCase() || '';
    const res = await L.framesToLayers(file, ext, { signal: ac.signal, onProgress: v => bar.set(v) });
    bar.done();
    const W = Math.max(...res.layers.map(l => l.x + l.width)), H = Math.max(...res.layers.map(l => l.y + l.height));
    const doc = { width: W, height: H, resolution: 96, layers: res.layers.map(x => { const n = createLayer(x.width, x.height, { name: x.name, x: x.x || 0, y: x.y || 0, data: new Uint8ClampedArray(x.data) }); n.visible = x.visible !== false; n.opacity = x.opacity ?? 1; return n; }), animation: { delays: res.delays, loop: res.loop } };
    await app.openDoc(doc, file.name, res.notes);
    app.status(`${doc.layers.length} frames opened as layers.` + (res.notes?.length ? ' ' + res.notes.join(' ') : ''));
  } catch (e) { if (e?.name !== 'AbortError') app.fail(e, 'This file could not be opened as an animation.'); } finally { bar.done(); }
}
// File > Save layers as animation: every visible layer is a frame, bottom first.
async function saveAnimation(app, params) {
  const L = await loadLayersLib(); if (!L?.layersToAnimation) { app.status(STILL_ADDING); return; }
  const vis = app.doc.layers.filter(l => l.visible);
  if (vis.length < 2) { app.status('Show two or more layers: each visible layer becomes one frame.'); return; }
  const a = app.doc.animation, delays = a?.delays?.length === app.doc.layers.length ? app.doc.layers.map((l, k) => a.delays[k]).filter((_, k) => app.doc.layers[k].visible) : (params.delay || 100);
  const ac = new AbortController(), bar = app.progress('Making the animation…', () => ac.abort(), { now: true });
  try {
    const blob = await L.layersToAnimation(app.doc.layers.map(toLib), { format: params.format, loop: params.loop ?? a?.loop ?? 0, delays, width: app.doc.width, height: app.doc.height, signal: ac.signal, onProgress: v => bar.set(v) });
    bar.done();
    const ext = params.format === 'apng' ? 'png' : 'gif';
    const out = await app.saveBlob(new Blob([blob], { type: params.format === 'apng' ? 'image/apng' : 'image/gif' }), app.baseName() + ' animation.' + ext, ext);
    if (out) app.status(`Saved ${vis.length} frames as ${out.name}.`);
  } catch (e) { if (e?.name !== 'AbortError') app.fail(e, 'The animation could not be made.'); } finally { bar.done(); }
}
async function exportAll(app, params) {
  const L = await loadLayersLib(); if (!L?.exportLayers) { app.status(STILL_ADDING); return; }
  const ac = new AbortController(), bar = app.progress('Saving the layers…', () => ac.abort(), { now: true });
  try {
    const blob = await L.exportLayers(app.doc.layers.map(toLib), { trim: !!params.trim, signal: ac.signal, onProgress: v => bar.set(v) });
    bar.done();
    const out = await app.saveBlob(new Blob([blob], { type: 'application/zip' }), app.baseName() + ' layers.zip', 'zip');
    if (out) app.status(`Saved ${app.doc.layers.length} layers in ${out.name}.`);
  } catch (e) { if (e?.name !== 'AbortError') app.fail(e, 'The layers could not be saved.'); } finally { bar.done(); }
}

/* ===================== layer styles (kept on the layer, drawn from their own render) ===================== */
export async function layerStyleDialog(app) {
  const l = app.layer; if (!l) return;
  const fx = app.fxModule || await (await import('./paint-adjust.mjs?v=f7dce328')).loadFx();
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
const safeCall = fn => { try { fn(); return true; } catch (e) { console.warn('[paint] layer type thumbnail', e); return false; } };
export function buildPanels(app, host) {
  const tabs = [['layers', 'Layers'], ['history', 'History'], ['channels', 'Channels'], ['paths', 'Paths'], ['histogram', 'Histogram'], ['adjust', 'Adjustments'], ['filters', 'Filters']];
  for (const p of app.ext?.panels() || []) { const k = p.after ? tabs.findIndex(t => t[0] === p.after) : -1; tabs.splice(k < 0 ? tabs.length : k + 1, 0, [p.id, p.name]); } // the features' panels
  const bar = h('div', { class: 'pt-tabs', role: 'tablist' }), body = h('div', { class: 'pt-panel-body' });
  let cur = 'layers';
  const show = id => { cur = id; for (const b of bar.children) b.setAttribute('aria-selected', String(b.dataset.id === id)); render(); };
  for (const [id, name] of tabs) { const b = h('button', { type: 'button', role: 'tab', dataset: { id }, textContent: name }); b.addEventListener('click', () => show(id)); bar.append(b); }
  host.append(bar, body);
  let pending = 0;
  const own = { layers: layersPanel, history: historyPanel, channels: channelsPanel, paths: pathsPanel, histogram: histogramPanel, adjust: adjustPanel, filters: filtersPanel };
  const render = () => { pending = 0; if (host.hidden || !app.advanced) return; if (!app.view) { app.refreshPanels(); return; } /* the window is built before the view: a saved Advanced view draws its panels on the next frame */ body.replaceChildren(own[cur] ? own[cur](app) : app.ext.renderPanel(cur)); };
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
    const lt = x.ext?.type ? app.ext?.layerType(x.ext.type) : null; // a feature's layer type: its own thumbnail and mark, double-click changes it
    const th = h('canvas', { width: 40, height: 30, class: 'pt-lthumb' }); if (!lt?.thumb || !safeCall(() => lt.thumb(th, x, lt.api))) drawLayerThumb(app, th, x);
    if (lt?.edit) { th.title = 'Double-click to change'; th.addEventListener('dblclick', e => { e.stopPropagation(); Promise.resolve().then(() => lt.edit(x, lt.api)).catch(err => app.fail(err)); }); }
    const parts = [eye, x.clip ? h('span', { class: 'pt-clipmark', title: 'Clipped to the layer below', textContent: '↳' }) : null, th];
    if (x.mask) { const mt = h('canvas', { width: 30, height: 30, class: 'pt-mthumb' + (app.editMask && i === app.active ? ' on' : '') + (x.mask.enabled === false ? ' off' : ''), title: 'Layer mask: click to paint on it' }); drawMaskThumb(mt, x.mask); mt.addEventListener('click', e => { e.stopPropagation(); app.setActive(i); app.editMask = !(app.editMask && i === app.active) || i !== app.active; app.refreshPanels(); app.onLayers?.(); }); parts.push(mt); }
    const name = h('span', { class: 'pt-lname', textContent: x.name });
    name.addEventListener('dblclick', e => { e.stopPropagation(); const inp = h('input', { type: 'text', value: x.name, class: 'pt-lrename', 'aria-label': 'Layer name' }); name.replaceWith(inp); inp.focus(); inp.select(); const done = () => { app.renameLayer(x, inp.value.trim()); app.refreshPanels(); }; inp.addEventListener('blur', done); inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.value = x.name; inp.blur(); } }); });
    parts.push(name);
    const marks = [x.locked ? '🔒︎' : x.lockPixels ? '✎' : x.lockPosition ? '✥' : x.lockAlpha ? '▦' : '', x.link ? '🔗︎' : '', app.hasStyles(x) ? 'fx' : '', x.text ? 'T' : '', lt?.mark || ''].filter(Boolean).join(' ');
    if (marks) parts.push(h('span', { class: 'pt-lmarks', textContent: marks }));
    row.append(...parts.filter(Boolean));
    row.addEventListener('click', e => { if (e.shiftKey || e.ctrlKey || e.metaKey) { app.picked.has(x) ? app.picked.delete(x) : app.picked.add(x); app.picked.add(app.layer); } else { app.picked.clear(); app.editMask = false; } app.setActive(i); });
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-paint-layer', String(i)); e.dataTransfer.effectAllowed = 'move'; });
    row.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-paint-layer')) { e.preventDefault(); row.classList.add('pt-dropto'); } });
    row.addEventListener('dragleave', () => row.classList.remove('pt-dropto'));
    row.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); row.classList.remove('pt-dropto'); const from = +e.dataTransfer.getData('text/x-paint-layer'); if (Number.isFinite(from)) app.moveLayer(from, i); });
    list.append(row);
    if (lt?.rows) { try { list.append(...(lt.rows(x, lt.api) || [])); } catch (e) { console.warn('[paint] layer type rows', e); } } // e.g. a layer's live filters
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
  const split = h('button', { type: 'button', textContent: 'Split channels into layers' }); split.addEventListener('click', () => runLibOp(app, 'decompose'));
  const join = h('button', { type: 'button', textContent: 'Join channels' }); join.addEventListener('click', () => runLibOp(app, 'compose'));
  box.append(h('div', { class: 'pt-row' }, save, split, join));
  return box;
}
function pathsPanel(app) {
  const box = h('div', { class: 'pt-paths' }), cur = app.currentPath, has = id => !!app.ext?.commands?.().some(c => c.id === id);
  const run = (id, args) => Promise.resolve().then(() => app.ext.run(id, args)).catch(e => app.fail(e));
  if (!app.paths.length) box.append(h('p', { class: 'pt-hint', textContent: 'Draw a path with the Pen tool (P): click for corners, drag for curves, click the first point to close. Or make one from a selection.' }));
  const list = h('div', { class: 'pt-pathlist', role: 'listbox', 'aria-label': 'Paths' });
  for (const p of app.paths) {
    const n = subpathsOf(p).filter(s => s.points.length).length;
    const r = h('button', { type: 'button', class: 'pt-chrow' + (p === cur ? ' on' : ''), role: 'option', 'aria-selected': String(p === cur), title: 'Click to pick this path; double-click to rename it', textContent: p.name + (p.closed ? '' : ' (open)') + (n > 1 ? ` · ${n} shapes` : '') });
    r.addEventListener('click', () => app.selectPath(p));
    r.addEventListener('dblclick', () => renamePathDialog(app, p));
    list.append(r);
  }
  const act = (label, title, fn, on = !!cur) => { const b = h('button', { type: 'button', textContent: label, title, disabled: !on }); b.addEventListener('click', fn); return b; };
  box.append(list,
    h('div', { class: 'pt-row' },
      has('paths.from-selection') ? act('From selection…', 'Make a path from the outline of the selection (Photoshop: Make work path)', () => run('paths.from-selection'), !!app.sel) : null,
      act('Duplicate', 'Copy the path', () => app.duplicatePath(cur)), act('Rename…', 'Rename the path', () => renamePathDialog(app, cur)), act('Delete', 'Delete the path', () => app.deletePath(cur))),
    h('div', { class: 'pt-row' },
      act('Make selection', 'Select the area inside the path', () => app.pathToSelection(cur)), act('Fill with colour 1', 'Fill the area inside the path on the active layer', () => app.fillPath(cur)), act('Stroke with the brush', 'Paint along the path with the brush settings', () => app.strokePath(cur))));
  if (has('paths.combine') && cur && app.paths.length > 1) {
    const other = h('select', { 'aria-label': 'Combine with' }, app.paths.filter(p => p !== cur).map(p => h('option', { value: String(app.paths.indexOf(p)), textContent: p.name })));
    const op = (label, k, title) => act(label, title, () => run('paths.combine', { op: k, with: app.paths[+other.value] }));
    box.append(h('div', { class: 'pt-sub', textContent: 'Combine with another path' }), h('div', { class: 'pt-row' }, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'With' }), other)),
      h('div', { class: 'pt-row' }, op('Unite', 'unite', 'Both areas together'), op('Subtract', 'subtract', 'Take the other path away from this one'), op('Intersect', 'intersect', 'Keep only where both paths overlap'), op('Exclude', 'exclude', 'Keep where only one of them is')));
  }
  if (has('paths.merge') && cur && subpathsOf(cur).filter(s => s.points.length).length > 1) box.append(h('div', { class: 'pt-row' }, act('Merge shapes', 'Work out the shapes of this path with their operations (combine, subtract, intersect, exclude) into one outline', () => run('paths.merge'))));
  const tool = (id, label) => { if (id !== 'pen' && !app.ext?.tool(id)) return null; const b = h('button', { type: 'button', textContent: label }); b.addEventListener('click', () => app.setTool(id)); return b; };
  box.append(h('div', { class: 'pt-row' }, tool('pen', 'Pen tool'), tool('direct-select', 'Direct selection tool')));
  return box;
}
async function renamePathDialog(app, path) {
  if (!path) return;
  const inp = h('input', { type: 'text', value: path.name, 'aria-label': 'Name', class: 'pt-text' });
  const r = await openDialog(app, 'Rename path', { body: h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Name' }), inp) }).result;
  const name = inp.value.trim();
  if (r === 'ok' && name && name !== path.name) app.renamePath(path, name);
}
function histogramPanel(app) {
  const box = h('div', { class: 'pt-histo' }), cv = h('canvas', { width: 256, height: 120, class: 'pt-histcv', 'aria-label': 'Histogram' }), sel = h('select', { 'aria-label': 'Channel' }, ['luma', 'r', 'g', 'b', 'a'].map(k => h('option', { value: k, textContent: { luma: 'Brightness', r: 'Red', g: 'Green', b: 'Blue', a: 'Transparency' }[k] })));
  const stats = h('p', { class: 'pt-hint' });
  const draw = async () => {
    const fx = app.fxModule || await (await import('./paint-adjust.mjs?v=f7dce328')).loadFx();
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
// The area of a path as a soft mask W x H: every sub-path filled (non-zero) and mixed into the ones before it by its
// operation (add, subtract, intersect, exclude), like Photoshop's path operations. Open sub-paths count as closed.
export function pathMask(path, W, H) {
  const out = makeMask(W, H), O = out.data, polys = pathPolygons(path);
  subpathsOf(path).forEach((sp, k) => {
    const op = sp.op || 'add', box = polys[k].length >= 3 ? polygonMaskBox(W, H, polys[k], true) : null;
    if (op === 'intersect') { // everything outside the shape goes
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const o = j * W + i; if (!O[o]) continue;
        const v = box && i >= box.x && j >= box.y && i < box.x + box.w && j < box.y + box.h ? box.data[(j - box.y) * box.w + i - box.x] : 0;
        if (v < O[o]) O[o] = v;
      }
      return;
    }
    if (!box) return;
    for (let j = 0; j < box.h; j++) for (let i = 0; i < box.w; i++) {
      const v = box.data[j * box.w + i]; if (!v) continue;
      const o = (box.y + j) * W + box.x + i, a = O[o];
      O[o] = op === 'subtract' ? Math.min(a, 255 - v) : op === 'exclude' ? Math.round(a + v - 2 * a * v / 255) : Math.max(a, v);
    }
  });
  return out;
}
// Paths, used by the menus, the Paths panel, the Pen tool and the path features (ext/paths). Path changes are undo steps:
// a copy of the paths before and after goes into doc.ext.paths, and undo / redo bring the paths of that moment back.
export function installPathCommands(app) {
  let seen = null, open = null; // seen: the copy in doc.ext the live paths match; open: the copy taken when a change began
  const snap = () => ({ list: app.paths.map(clonePath), current: app.paths.indexOf(app.currentPath) });
  const hook = () => { if (app._pathHooks || !app.ext?.listen) return; app._pathHooks = true; app.ext.listen('history', () => app.syncPathsFromDoc()); app.ext.listen('doc', () => app.pathsFromDoc()); };
  queueMicrotask(hook);
  const changed = () => { app.refreshPanels(); app.view?.drawOverlay(); };
  const lockedLayer = () => { const l = app.layer; if (!l || l.locked || l.lockPixels) { app.lockedNote(); return null; } return l; };
  Object.assign(app, {
    // A change to the paths as one undo step: beginPathStep(name) before changing app.paths, endPathStep() after (a change
    // that turns out to change nothing leaves no step), cancelPathStep() to take it back. pathStep(name, fn) does all three.
    beginPathStep(name) {
      hook();
      const H = app.history;
      if (!H.cur || !H.cur.before) { app.doc.ext = { ...(app.doc.ext || {}), paths: snap() }; seen = app.doc.ext.paths; } // the paths as they are now, for undo
      open = { before: snap() };
      app.beginStep(name, false); H.saveStructure();
    },
    endPathStep() {
      const o = open; open = null;
      if (o) { const s = snap(); if (JSON.stringify(s.list) !== JSON.stringify(o.before.list)) { app.doc.ext = { ...(app.doc.ext || {}), paths: s }; seen = app.doc.ext.paths; } }
      app.endStep(); changed();
    },
    cancelPathStep() {
      const o = open; open = null;
      app.cancelStep();
      if (o) { app.paths = o.before.list.map(clonePath); app.currentPath = app.paths[o.before.current] || null; seen = app.doc.ext?.paths || null; }
      changed();
    },
    pathStep(name, fn) { app.beginPathStep(name); let r; try { r = fn(); } catch (e) { app.cancelPathStep(); throw e; } app.endPathStep(); return r; },
    // The paths follow a change of the whole picture: every anchor and handle goes through the affine matrix m (between
    // beginPathStep and endPathStep, so undo brings back the old paths with the old picture). Without m the paths go.
    transformPaths(m) {
      const cur = app.paths.indexOf(app.currentPath);
      app.paths = m ? app.paths.map(p => transformPath(p, m)) : [];
      app.currentPath = app.paths[cur] || null;
      app.onPathsChange?.();
    },
    // after undo or redo: the paths of that moment (new objects: tools find their anchors again by index)
    syncPathsFromDoc() {
      const s = app.doc.ext?.paths;
      if (!s || s === seen) return;
      seen = s; app.paths = s.list.map(clonePath); app.currentPath = app.paths[s.current] || null;
      app.onPathsChange?.(); app.view?.drawOverlay();
    },
    // another picture: its own paths (a file that keeps the document's data brings them back). Only a picture just opened:
    // one coming back from a tab brings its paths with it, and paths deleted on purpose stay deleted.
    pathsFromDoc() { const s = app.doc.ext?.paths; seen = s || null; if (s && !app.paths.length && !app.history?.steps?.length) { app.paths = s.list.map(clonePath); app.currentPath = null; changed(); } },
    selectPath(path) { app.currentPath = path || null; changed(); app.onPathsChange?.(); },
    deletePath(path) { if (path) app.pathStep('Delete path', () => removePath(app, path)); },
    duplicatePath(path) {
      if (!path) return;
      app.pathStep('Duplicate path', () => { const c = clonePath(path); c.name = newPathName(app, path.name.replace(/\s+\d+$/, '') + ' copy'); app.paths.splice(app.paths.indexOf(path) + 1, 0, c); app.currentPath = c; });
    },
    renamePath(path, name) { if (path && name) app.pathStep('Rename path', () => { path.name = String(name).slice(0, 80); }); },
    pathToSelection(path, op = 'new') {
      const d = app.doc, m = path ? pathMask(path, d.width, d.height) : null;
      if (!m || isEmpty(m)) { app.status(path ? 'This path does not enclose an area inside the picture, so it cannot make a selection.' : 'Pick a path first (Paths panel), or draw one with the Pen tool.'); return; }
      app.applySelection(m, op);
    },
    fillPath(path) {
      if (!path) return;
      const l = lockedLayer(); if (!l) return;
      const d = app.doc, m = pathMask(path, d.width, d.height), b = maskBounds(m, 1);
      if (!b) { app.status('This path does not enclose an area inside the picture.'); return; }
      app.beginStep('Fill path'); app.coverDoc(l); app.history.touch(l, b);
      const img = readRegion(l, b), c = app.colors.fg, sel = app.sel;
      for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) { const X = b.x + i, Y = b.y + j; let a = m.data[Y * d.width + X] / 255 * c[3] / 255; if (sel) a *= sel.data[Y * d.width + X] / 255; if (!a) continue; const p = (j * b.w + i) * 4, da = img.data[p + 3] / 255, oa = a + da * (1 - a); for (let k = 0; k < 3; k++) img.data[p + k] = (c[k] * a + img.data[p + k] * da * (1 - a)) / oa; img.data[p + 3] = oa * 255; }
      writeRegion(l, img, b.x, b.y); app.view.invalidate(l, b); app.endStep();
    },
    strokePath(path) {
      const polys = path ? pathPolygons(path).filter(q => q.length >= 2) : [];
      if (!polys.length) return;
      const l = lockedLayer(); if (!l) return;
      app.beginStep('Stroke path'); app.coverDoc(l);
      const o = app.opts, pencil = app.toolId === 'pencil';
      for (const poly of polys) { // every sub-path is its own stroke
        const s = new Stroke({ target: l, history: app.history, tool: 'paint', brush: pencil ? 'pencil' : o.brush, size: pencil ? o.pencilSize : o.size, opacity: o.opacity / 100, flow: o.flow / 100, color: app.colors.fg, sel: app.sel });
        for (const [x, y] of poly) s.add(x, y, 1);
        const r = s.end(); if (r) app.view.invalidate(l, r);
      }
      app.endStep();
    },
  });
  void combine; void invertMask;
}
