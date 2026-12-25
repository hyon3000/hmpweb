// Paint: the layered document and its history. Pure (no DOM), so it runs in Node tests too.
//
// Document model, shared with visual-viewers/paint/io (layered files) and the fx library:
//   Doc   = { width, height, resolution?, layers: Layer[] (bottom -> top) }
//   Layer = { name, x, y, width, height, data: Uint8ClampedArray RGBA (not premultiplied), opacity 0..1, visible, blend,
//             locked?, mask?: { x, y, width, height, data: Uint8Array 0..255, enabled }, group?: [folder names, outer first],
//             text?: {...}, shape?: {...} }
//   blend = a canvas globalCompositeOperation name, or 'normal' for source-over.
// Pixels outside a layer's rectangle are transparent; a layer grows when something is painted outside it.
//
// History keeps, per step, copies of the 128 x 128 tiles that changed (not whole pictures), plus a cheap snapshot of the
// layer list and layer settings when they changed. Undo and redo swap the saved tiles with the current ones, so each
// changed tile is stored once. Old steps are dropped when the step count or the memory budget is exceeded.

export const BLENDS = Object.freeze([
  ['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'],
  ['lighten', 'Lighten'], ['color-dodge', 'Colour dodge'], ['color-burn', 'Colour burn'], ['hard-light', 'Hard light'],
  ['soft-light', 'Soft light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'],
  ['saturation', 'Saturation'], ['color', 'Colour'], ['luminosity', 'Luminosity']]);
export const compositeOp = blend => !blend || blend === 'normal' ? 'source-over' : blend;
export const TILE = 128;

let nextId = 1;
const ids = new WeakMap();
// A stable id for a layer object (for the layer panel and the canvas caches).
export const layerId = l => { let id = ids.get(l); if (!id) { id = nextId++; ids.set(l, id); } return id; };

/* ---------- rectangles ---------- */
export const rect = (x, y, w, h) => ({ x, y, w, h });
export const layerRect = l => ({ x: l.x, y: l.y, w: l.width, h: l.height });
export function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
}
export function union(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
// Rectangle with integer edges that contains r.
export const snapRect = r => { const x = Math.floor(r.x), y = Math.floor(r.y); return { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y }; };

/* ---------- creating ---------- */
export function createLayer(width, height, { name = 'Layer', x = 0, y = 0, fill = null, data = null } = {}) {
  const l = { name, x, y, width, height, data: data || new Uint8ClampedArray(width * height * 4), opacity: 1, visible: true, blend: 'normal', locked: false };
  if (fill && fill[3] && !data) for (let o = 0; o < l.data.length; o += 4) { l.data[o] = fill[0]; l.data[o + 1] = fill[1]; l.data[o + 2] = fill[2]; l.data[o + 3] = fill[3]; }
  layerId(l);
  return l;
}
export function createDoc(width, height, { background = [255, 255, 255, 255], resolution = 96 } = {}) {
  return { width, height, resolution, layers: [createLayer(width, height, { name: 'Background', fill: background })] };
}
// A copy of a layer with its own pixels (and mask).
export function copyLayer(l, name = l.name + ' copy') {
  const c = { ...l, name, data: new Uint8ClampedArray(l.data) };
  if (l.mask) c.mask = { ...l.mask, data: new Uint8Array(l.mask.data) };
  if (l.group) c.group = [...l.group];
  if (l.text) c.text = structuredCloneSafe(l.text);
  if (l.shape) c.shape = structuredCloneSafe(l.shape);
  if (l.ext) c.ext = structuredCloneSafe(l.ext); // features' data on the layer (ext/index.mjs)
  ids.delete(c); layerId(c);
  return c;
}
const structuredCloneSafe = v => typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));

// The document as plain contract objects (no caches, no ids): for the io and fx libraries.
export function toContract(doc) {
  return { width: doc.width, height: doc.height, resolution: doc.resolution, layers: doc.layers.map(l => {
    const o = { name: l.name, x: l.x, y: l.y, width: l.width, height: l.height, data: l.data, opacity: l.opacity, visible: l.visible, blend: l.blend || 'normal' };
    if (l.locked) o.locked = true;
    if (l.mask) o.mask = { x: l.mask.x, y: l.mask.y, width: l.mask.width, height: l.mask.height, data: l.mask.data, enabled: l.mask.enabled !== false };
    if (l.group?.length) o.group = [...l.group];
    if (l.text) o.text = l.text;
    if (l.shape) o.shape = l.shape;
    return o;
  }) };
}
// A document read by the io library, checked and normalised (bad values never reach the editor).
export function fromContract(d) {
  const W = Math.max(1, Math.round(d.width)), H = Math.max(1, Math.round(d.height));
  const layers = [];
  for (const s of d.layers || []) {
    const w = Math.max(0, Math.round(s.width)), h = Math.max(0, Math.round(s.height));
    if (!w || !h || !(s.data?.length >= w * h * 4)) continue;
    const data = s.data instanceof Uint8ClampedArray ? s.data : new Uint8ClampedArray(s.data.buffer, s.data.byteOffset, w * h * 4);
    const l = createLayer(w, h, { name: String(s.name || 'Layer'), x: Math.round(s.x) || 0, y: Math.round(s.y) || 0, data });
    l.opacity = Number.isFinite(s.opacity) ? Math.max(0, Math.min(1, s.opacity)) : 1;
    l.visible = s.visible !== false;
    l.blend = BLENDS.some(b => b[0] === s.blend) ? s.blend : s.blend === 'source-over' ? 'normal' : 'normal';
    l.locked = !!s.locked;
    if (s.mask?.data && s.mask.width > 0 && s.mask.height > 0 && s.mask.data.length >= s.mask.width * s.mask.height)
      l.mask = { x: Math.round(s.mask.x) || 0, y: Math.round(s.mask.y) || 0, width: s.mask.width, height: s.mask.height, data: s.mask.data instanceof Uint8Array ? s.mask.data : Uint8Array.from(s.mask.data), enabled: s.mask.enabled !== false };
    if (Array.isArray(s.group) && s.group.length) l.group = s.group.map(String);
    if (s.text) l.text = s.text;
    if (s.shape) l.shape = s.shape;
    layers.push(l);
  }
  if (!layers.length) layers.push(createLayer(W, H, { name: 'Background', fill: [255, 255, 255, 255] }));
  return { width: W, height: H, resolution: Number(d.resolution) > 0 ? Number(d.resolution) : 96, layers };
}

/* ---------- pixels ---------- */
export function getPixel(l, x, y) {
  const i = x - l.x, j = y - l.y;
  if (i < 0 || j < 0 || i >= l.width || j >= l.height) return [0, 0, 0, 0];
  const o = (j * l.width + i) * 4;
  return [l.data[o], l.data[o + 1], l.data[o + 2], l.data[o + 3]];
}
// Region r (document pixels) of a layer as a new image; outside the layer is transparent.
export function readRegion(l, r) {
  const out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) }, c = intersect(r, layerRect(l));
  if (!c) return out;
  for (let j = c.y; j < c.y + c.h; j++) {
    const s = ((j - l.y) * l.width + (c.x - l.x)) * 4;
    out.data.set(l.data.subarray(s, s + c.w * 4), ((j - r.y) * r.w + (c.x - r.x)) * 4);
  }
  return out;
}
// Writes img (document position x, y) into the layer, replacing pixels (the layer must already cover the area).
export function writeRegion(l, img, x, y) {
  const c = intersect({ x, y, w: img.width, h: img.height }, layerRect(l));
  if (!c) return;
  for (let j = c.y; j < c.y + c.h; j++) {
    const s = ((j - y) * img.width + (c.x - x)) * 4;
    l.data.set(img.data.subarray(s, s + c.w * 4), ((j - l.y) * l.width + (c.x - l.x)) * 4);
  }
}
// The layer's pixels moved to cover r too (r is clipped to bounds, normally the document grown by a margin).
// Returns true when the layer's buffer was replaced. Call history.saveStructure() first.
export function growLayer(l, r, bounds) {
  const want = intersect(union(layerRect(l), snapRect(r)), bounds || union(layerRect(l), snapRect(r)));
  if (!want || (want.x >= l.x && want.y >= l.y && want.x + want.w <= l.x + l.width && want.y + want.h <= l.y + l.height)) return false;
  const nu = union(layerRect(l), want), data = new Uint8ClampedArray(nu.w * nu.h * 4);
  for (let j = 0; j < l.height; j++) data.set(l.data.subarray(j * l.width * 4, (j + 1) * l.width * 4), ((j + l.y - nu.y) * nu.w + (l.x - nu.x)) * 4);
  l.data = data; l.x = nu.x; l.y = nu.y; l.width = nu.w; l.height = nu.h;
  return true;
}
// Smallest rectangle holding the layer's visible pixels (alpha > 0), in document pixels; null if empty.
export function contentBounds(l) {
  const W = l.width, H = l.height, d = l.data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (d[(j * W + i) * 4 + 3]) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; y1 = j; }
  return x1 < 0 ? null : { x: l.x + x0, y: l.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/* ---------- compositing (CPU, used for merge, flatten, sampling and tests; the screen uses canvas compositing) ---------- */
const sep = {
  normal: (b, s) => s, multiply: (b, s) => b * s, screen: (b, s) => b + s - b * s,
  overlay: (b, s) => sep['hard-light'](s, b), darken: Math.min, lighten: Math.max,
  'color-dodge': (b, s) => b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)),
  'color-burn': (b, s) => b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s),
  'hard-light': (b, s) => s <= 0.5 ? b * 2 * s : sep.screen(b, 2 * s - 1),
  'soft-light': (b, s) => { if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b); const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b); return b + (2 * s - 1) * (d - b); },
  difference: (b, s) => Math.abs(b - s), exclusion: (b, s) => b + s - 2 * b * s,
};
const lum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;
function clipColor(c) {
  const l = lum(...c), n = Math.min(...c), x = Math.max(...c);
  if (n < 0) c = c.map(v => l + (v - l) * l / (l - n));
  if (x > 1) c = c.map(v => l + (v - l) * (1 - l) / (x - l));
  return c;
}
const setLum = (c, l) => { const d = l - lum(...c); return clipColor(c.map(v => v + d)); };
const sat = c => Math.max(...c) - Math.min(...c);
function setSat(c, s) {
  const out = [0, 0, 0], idx = [0, 1, 2].sort((a, b) => c[a] - c[b]), [mn, md, mx] = idx;
  if (c[mx] > c[mn]) { out[md] = (c[md] - c[mn]) * s / (c[mx] - c[mn]); out[mx] = s; }
  return out;
}
const nonsep = {
  hue: (b, s) => setLum(setSat(s, sat(b)), lum(...b)),
  saturation: (b, s) => setLum(setSat(b, sat(s)), lum(...b)),
  color: (b, s) => setLum(s, lum(...b)),
  luminosity: (b, s) => setLum(b, lum(...s)),
};
// Composites src over dst pixel by pixel (both images of the same size), in place in dst, with the W3C blend formulas.
// alpha: extra opacity 0..1; mask: optional Uint8Array (same size) multiplying the source alpha.
export function compositeInto(dst, src, blend = 'normal', alpha = 1, mask = null) {
  const D = dst.data, S = src.data, n = dst.width * dst.height, f = sep[blend], g = nonsep[blend];
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    let as = S[o + 3] / 255 * alpha;
    if (mask) as *= mask[p] / 255;
    if (as <= 0) continue;
    const ab = D[o + 3] / 255, ao = as + ab * (1 - as);
    const cs = [S[o] / 255, S[o + 1] / 255, S[o + 2] / 255], cb = [D[o] / 255, D[o + 1] / 255, D[o + 2] / 255];
    let mixed;
    if (ab <= 0 || blend === 'normal' || (!f && !g)) mixed = cs;
    else if (f) mixed = [f(cb[0], cs[0]), f(cb[1], cs[1]), f(cb[2], cs[2])];
    else mixed = g(cb, cs);
    for (let c = 0; c < 3; c++) {
      const csp = (1 - ab) * cs[c] + ab * mixed[c]; // source colour after blending with the backdrop
      D[o + c] = Math.round((as * csp + ab * cb[c] * (1 - as)) / ao * 255);
    }
    D[o + 3] = Math.round(ao * 255);
  }
}
// The layer's mask (or null when it has none or it is turned off) cut to rectangle r, as a Uint8Array of r.w * r.h.
// evenIfOff: the bytes of a turned-off mask too (for work that moves or resizes the mask with its layer).
// Outside the mask's own rectangle the mask's background value is used (mask.background; missing = 0 = hidden, as in the io
// library's files). Masks made in Paint carry background 255 (reveal all) or 0 (hide all).
export function maskRegion(l, r, { evenIfOff = false } = {}) {
  const m = l.mask;
  if (!m || (m.enabled === false && !evenIfOff)) return null;
  const out = new Uint8Array(r.w * r.h).fill(m.background ?? 0), c = intersect(r, { x: m.x, y: m.y, w: m.width, h: m.height });
  if (c) for (let j = c.y; j < c.y + c.h; j++) out.set(m.data.subarray((j - m.y) * m.width + (c.x - m.x), (j - m.y) * m.width + (c.x - m.x) + c.w), (j - r.y) * r.w + (c.x - r.x));
  return out;
}
// Features whose layers this flatten cannot draw (adjustment layers, live filters) give the region themselves, or null
// (paint.addFlattenHook, ext/index.mjs). addFlattenHook returns a function that takes the hook away again.
const flattenHooks = new Set(); let oneHook = null;
export function addFlattenHook(fn) { if (typeof fn !== 'function') return () => {}; flattenHooks.add(fn); return () => { flattenHooks.delete(fn); }; }
export function setFlattenHook(fn) { if (oneHook) flattenHooks.delete(oneHook); oneHook = typeof fn === 'function' ? fn : null; if (oneHook) flattenHooks.add(oneHook); } // (the single hook of before)
// Composite of the visible layers (or the given list) inside rectangle r, on transparent or on background [r,g,b,a].
export function flattenRegion(doc, r = { x: 0, y: 0, w: doc.width, h: doc.height }, { layers = doc.layers, background = null } = {}) {
  for (const f of flattenHooks) { const own = f(doc, r, { layers, background }); if (own) return own; }
  const out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) };
  if (background && background[3]) for (let o = 0; o < out.data.length; o += 4) out.data.set(background, o);
  for (const l of layers) {
    if (!l.visible || l.opacity <= 0) continue;
    if (!intersect(r, layerRect(l))) continue;
    compositeInto(out, readRegion(l, r), l.blend, l.opacity, maskRegion(l, r));
  }
  return out;
}

/* ---------- history ---------- */
let versions = 0; // History.version numbers, unique across all histories
// Did step s change pixels or layers (not only the document's feature data, such as paths)?
const changesPixels = s => s.tiles.length > 0 || (!!s.before && (!s.after || !sameStructure({ ...s.before, ext: null }, { ...s.after, ext: null })));
export class History {
  constructor(doc, { maxSteps = 100, maxBytes = 768 * 1048576, onChange = () => {} } = {}) {
    this.doc = doc; this.steps = []; this.index = 0; this.cur = null; this.depth = 0;
    this.version = ++versions; // a new number whenever pixels or layers may have changed (a step done, undone, redone or cancelled)
    this.maxSteps = maxSteps; this.maxBytes = maxBytes; this.onChange = onChange; this.selection = null; this.extra = null;
  }
  // Steps nest: only the outermost begin/end pair makes a history entry.
  begin(name) { if (this.depth++ === 0) this.cur = { name, tiles: [], keys: new Set(), before: null, after: null, selBefore: undefined, selAfter: undefined, bytes: 0 }; return this.cur; }
  get active() { return !!this.cur; }
  // Saves the tiles of a pixel buffer that rectangle r (document pixels) touches, once per step.
  // target: a layer, or a mask { x, y, width, height, data } (one byte per pixel).
  touch(target, r) {
    const cur = this.cur;
    if (!cur) throw new Error('history.touch outside a step');
    const bpp = target.data.length === target.width * target.height ? 1 : 4, buf = target.data, bw = target.width, bh = target.height;
    const lx0 = Math.max(0, Math.floor(r.x - target.x)), ly0 = Math.max(0, Math.floor(r.y - target.y));
    const lx1 = Math.min(bw, Math.ceil(r.x + r.w - target.x)), ly1 = Math.min(bh, Math.ceil(r.y + r.h - target.y));
    if (lx1 <= lx0 || ly1 <= ly0) return;
    const bufId = bufferId(buf);
    for (let ty = Math.floor(ly0 / TILE); ty * TILE < ly1; ty++) for (let tx = Math.floor(lx0 / TILE); tx * TILE < lx1; tx++) {
      const key = bufId + ':' + tx + ':' + ty;
      if (cur.keys.has(key)) continue;
      cur.keys.add(key);
      const x = tx * TILE, y = ty * TILE, w = Math.min(TILE, bw - x), h = Math.min(TILE, bh - y);
      const data = new (bpp === 1 ? Uint8Array : Uint8ClampedArray)(w * h * bpp);
      for (let j = 0; j < h; j++) data.set(buf.subarray(((y + j) * bw + x) * bpp, ((y + j) * bw + x + w) * bpp), j * w * bpp);
      cur.tiles.push({ buf, bw, bpp, x, y, w, h, data });
      cur.bytes += data.byteLength;
    }
  }
  // Snapshot of the layer list, the layer settings and the document size (before a structural change), once per step.
  saveStructure() { if (this.cur && !this.cur.before) this.cur.before = snapshot(this.doc); }
  saveSelection(sel) { if (this.cur && this.cur.selBefore === undefined) this.cur.selBefore = sel ?? null; }
  end(selectionNow) {
    if (--this.depth > 0) return null;
    const s = this.cur; this.cur = null; this.depth = 0;
    if (!s) return null;
    if (s.before) s.after = snapshot(this.doc);
    if (s.selBefore !== undefined) s.selAfter = selectionNow ?? null;
    const changed = s.tiles.length || (s.before && !sameStructure(s.before, s.after)) || (s.selBefore !== undefined && s.selBefore !== s.selAfter);
    if (!changed) return null;
    delete s.keys;
    if (s.before) s.bytes += retainedBytes(s.before, s.after);
    this.steps.length = this.index;
    this.steps.push(s); this.index++;
    if (changesPixels(s)) this.version = ++versions;
    this.trim();
    this.onChange();
    return s;
  }
  // Drops the open step and puts its saved tiles back (used when a tool is cancelled).
  cancel() {
    const s = this.cur; this.cur = null; this.depth = 0;
    if (!s) return;
    for (let k = s.tiles.length - 1; k >= 0; k--) putTile(s.tiles[k], s.tiles[k].data);
    if (s.before) restore(this.doc, s.before);
    if (changesPixels(s)) this.version = ++versions;
  }
  trim() {
    let bytes = this.steps.reduce((n, s) => n + s.bytes, 0);
    while (this.steps.length > 1 && this.index > 1 && (this.steps.length > this.maxSteps || bytes > this.maxBytes)) {
      bytes -= this.steps.shift().bytes; this.index--;
    }
  }
  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.steps.length; }
  // Returns the step undone (with .selBefore when the selection should change), or null.
  undo() {
    if (!this.index || this.cur) return null;
    const s = this.steps[--this.index];
    for (let k = s.tiles.length - 1; k >= 0; k--) swapTile(s.tiles[k]);
    if (s.before) restore(this.doc, s.before);
    if (changesPixels(s)) this.version = ++versions;
    this.onChange();
    return s;
  }
  redo() {
    if (this.index >= this.steps.length || this.cur) return null;
    const s = this.steps[this.index++];
    if (s.after) restore(this.doc, s.after);
    for (const t of s.tiles) swapTile(t);
    if (changesPixels(s)) this.version = ++versions;
    this.onChange();
    return s;
  }
  // Undo or redo until index steps are applied (the history panel).
  jump(index) { const out = []; while (this.index > index) out.push(this.undo()); while (this.index < index) out.push(this.redo()); return out.filter(Boolean); }
  names() { return this.steps.map(s => s.name); }
  clear() { this.steps = []; this.index = 0; this.cur = null; this.depth = 0; this.onChange(); }
}
const bufIds = new WeakMap(); let nextBuf = 1;
const bufferId = b => { let id = bufIds.get(b); if (!id) { id = nextBuf++; bufIds.set(b, id); } return id; };
function putTile(t, data) { for (let j = 0; j < t.h; j++) t.buf.set(data.subarray(j * t.w * t.bpp, (j + 1) * t.w * t.bpp), ((t.y + j) * t.bw + t.x) * t.bpp); }
function swapTile(t) {
  const now = new t.data.constructor(t.data.length);
  for (let j = 0; j < t.h; j++) now.set(t.buf.subarray(((t.y + j) * t.bw + t.x) * t.bpp, ((t.y + j) * t.bw + t.x + t.w) * t.bpp), j * t.w * t.bpp);
  putTile(t, t.data); t.data = now;
}
// A history step's view of the document: sizes, the layer list and each layer's settings and buffers (by reference).
const LAYER_KEYS = ['name', 'x', 'y', 'width', 'height', 'data', 'opacity', 'visible', 'blend', 'locked', 'mask', 'group', 'text', 'shape', 'lockAlpha', 'lockPixels', 'lockPosition', 'fill', 'clip', 'link', 'styles', 'hi16', 'ext'];
// doc.ext and layer.ext: features' data (ext/index.mjs), replaced as a whole object on each change so undo can keep the old one
function snapshot(doc) {
  return { width: doc.width, height: doc.height, resolution: doc.resolution, ext: doc.ext, layers: doc.layers.slice(),
    props: doc.layers.map(l => { const o = {}; for (const k of LAYER_KEYS) o[k] = l[k]; if (l.mask) o.maskProps = { ...l.mask }; return o; }) };
}
function restore(doc, s) {
  doc.width = s.width; doc.height = s.height; doc.resolution = s.resolution; doc.layers = s.layers.slice();
  if (s.ext === undefined) delete doc.ext; else doc.ext = s.ext;
  s.layers.forEach((l, i) => { const p = s.props[i]; for (const k of LAYER_KEYS) { if (p[k] === undefined) delete l[k]; else l[k] = p[k]; } if (p.maskProps) l.mask = { ...p.maskProps }; });
}
function sameStructure(a, b) {
  if (a.width !== b.width || a.height !== b.height || a.resolution !== b.resolution || a.ext !== b.ext || a.layers.length !== b.layers.length) return false;
  for (let i = 0; i < a.layers.length; i++) {
    if (a.layers[i] !== b.layers[i]) return false;
    for (const k of LAYER_KEYS) if (a.props[i][k] !== b.props[i][k]) return false;
    if (JSON.stringify(a.props[i].maskProps ? { ...a.props[i].maskProps, data: 0 } : 0) !== JSON.stringify(b.props[i].maskProps ? { ...b.props[i].maskProps, data: 0 } : 0)) return false;
  }
  return true;
}
// Bytes of pixel buffers that only the snapshot keeps alive (replaced or deleted layers).
function retainedBytes(before, after) {
  const live = new Set(after.props.flatMap(p => [p.data, p.mask?.data]));
  let n = 0;
  for (const p of before.props) { if (p.data && !live.has(p.data)) n += p.data.byteLength; if (p.mask?.data && !live.has(p.mask.data)) n += p.mask.data.byteLength; }
  return n;
}

/* ---------- layer operations (all inside a history step) ---------- */
// Merges layer i into the one below it. Returns the merged layer.
export function mergeDown(doc, i, history) {
  if (i <= 0 || i >= doc.layers.length) return null;
  history?.saveStructure();
  const top = doc.layers[i], bottom = doc.layers[i - 1];
  const r = union(layerRect(bottom), layerRect(top));
  const base = readRegion(bottom, r);
  // the bottom layer's own opacity, blend and mask stay as they are; the top one is baked in with its settings
  if (top.visible && top.opacity > 0) compositeInto(base, readRegion(top, r), top.blend, top.opacity, maskRegion(top, r));
  bottom.data = base.data; bottom.x = r.x; bottom.y = r.y; bottom.width = r.w; bottom.height = r.h;
  if (bottom.text) delete bottom.text;
  if (bottom.shape) delete bottom.shape;
  doc.layers.splice(i, 1);
  return bottom;
}
// One layer from all visible ones (hidden layers are dropped), on the document size.
export function flatten(doc, history, background = null) {
  history?.saveStructure();
  const r = { x: 0, y: 0, w: doc.width, h: doc.height }, img = flattenRegion(doc, r, { background });
  const l = createLayer(doc.width, doc.height, { name: 'Background', data: img.data });
  doc.layers = [l];
  return l;
}
// Merge visible: the visible layers become one layer at the position of the top visible layer; hidden ones stay.
export function mergeVisible(doc, history) {
  history?.saveStructure();
  const vis = doc.layers.filter(l => l.visible);
  if (vis.length < 2) return vis[0] || null;
  const r = { x: 0, y: 0, w: doc.width, h: doc.height }, img = flattenRegion(doc, r, { layers: vis });
  const l = createLayer(r.w, r.h, { name: 'Merged', data: img.data }), top = vis.at(-1);
  doc.layers = doc.layers.filter(x => !vis.includes(x) || x === top).map(x => x === top ? l : x);
  return l;
}
// Applies a layer's mask to its pixels and removes the mask.
export function applyMask(l, history) {
  if (!l.mask) return;
  history?.saveStructure();
  const r = layerRect(l), m = maskRegion(l, r, { evenIfOff: true }), data = new Uint8ClampedArray(l.data); // (a turned-off mask is applied too, as in GIMP)
  for (let p = 0; p < m.length; p++) data[p * 4 + 3] = Math.round(data[p * 4 + 3] * m[p] / 255);
  l.data = data; delete l.mask;
}
