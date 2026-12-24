// Group C (non-destructive editing): helpers shared by adjustment layers, live filters, smart objects, the .hmpaint file
// and snapshots. Pure where possible (Node tests import this file); canvas work only inside functions.
import { runHmp, loadFx, blendByMask } from '../../paint-adjust.mjs?v=0';
import { maskRegion, compositeInto, layerRect, intersect } from '../../paint-doc.mjs?v=0';

/* ---------- what kind of layer ---------- */
export const ADJUST = 'adjust', LIVE = 'live', SMART = 'smart';
export const typeOf = l => l?.ext?.type || null;
export const isAdjust = l => typeOf(l) === ADJUST;
export const isSmart = l => typeOf(l) === SMART;
export const liveFilters = l => (Array.isArray(l?.ext?.live?.filters) ? l.ext.live.filters : []);
export const hasLive = l => liveFilters(l).length > 0;
// A layer whose look is made by group C code (the pixel-only paths must rasterize it or say so)
export const isFeatureLayer = l => isAdjust(l) || isSmart(l) || hasLive(l);

/* ---------- small image helpers ---------- */
export const sides = m => typeof m === 'number' ? { left: m, right: m, top: m, bottom: m } : { left: 0, right: 0, top: 0, bottom: 0, ...(m || {}) };
export const copyImage = img => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
// rows x0..x0+w, y0..y0+h of img (all inside) as a new image
export function cutImage(img, x0, y0, w, h) {
  const out = new Uint8ClampedArray(w * h * 4), W = img.width;
  for (let j = 0; j < h; j++) out.set(img.data.subarray(((y0 + j) * W + x0) * 4, ((y0 + j) * W + x0 + w) * 4), j * w * 4);
  return { width: w, height: h, data: out };
}
export function pasteImage(dst, src, x0, y0) {
  for (let j = 0; j < src.height; j++) dst.data.set(src.data.subarray(j * src.width * 4, (j + 1) * src.width * 4), ((y0 + j) * dst.width + x0) * 4);
}
// img with a transparent border
export function padImage(img, p) {
  if (!p.left && !p.right && !p.top && !p.bottom) return img;
  const w = img.width + p.left + p.right, h = img.height + p.top + p.bottom, out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  pasteImage(out, img, p.left, p.top);
  return out;
}
// The part of a soft mask { x, y, width, height, data, background } inside rectangle r (document pixels), or null = all 255.
export function maskCut(mask, r) { return mask ? maskRegion({ mask: { background: 0, ...mask } }, r) : null; }
const full = (m, k) => { if (k !== 1) return false; if (!m) return true; for (let i = 0; i < m.length; i++) if (m[i] !== 255) return false; return true; };
// Mixes out (the filtered picture) over img (the picture before it), like a smart filter's blending options:
// normal = a cross-fade by mask x opacity; other modes composite out over img with the W3C blend formulas.
export function mixResult(img, out, { blend = 'normal', opacity = 1, mask = null } = {}) {
  const k = Math.max(0, Math.min(1, opacity ?? 1));
  if ((blend || 'normal') === 'normal') {
    if (full(mask, k)) return out;
    const m = new Uint8Array(img.width * img.height);
    for (let i = 0; i < m.length; i++) m[i] = Math.round((mask ? mask[i] : 255) * k);
    return blendByMask(img, copyImage(out), m);
  }
  const res = copyImage(img);
  compositeInto(res, out, blend, k, mask);
  return res;
}

/* ---------- the effects (one list for adjustment layers and live filters) ---------- */
let list = null, listP = null;
const waiting = new Set();
// The effects list now (null while it loads; onReady runs when it is there)
export function effectsNow(app, onReady) {
  if (list) return list;
  if (onReady) waiting.add(onReady);
  listP ||= Promise.resolve(app.effectList()).then(l => { list = l; for (const f of waiting) { try { f(); } catch { /* a view that is gone */ } } waiting.clear(); return l; }, () => { listP = null; return []; });
  return null;
}
export async function effects(app) { return list || (await (listP || (effectsNow(app), listP))) || []; }
export const effectById = (l, id) => (l || []).find(e => e.id === id) || null;
export function resetEffectsForTests() { list = null; listP = null; waiting.clear(); }

// Margin an effect needs around the picture (blur, glow, shadow), as { left, right, top, bottom }
export function marginOf(app, e, params) {
  try {
    if (e.source === 'fx') return sides(app.fxModule?.margin ? app.fxModule.margin(e.id, params) : 0);
    if (e.source === 'ext' && e.margin) return sides(e.margin(params));
  } catch { /* no margin */ }
  return sides(0);
}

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
  if (e.source === 'hmp') { const scratch = {}; return (img, params) => runHmp(e, copyImage(img), params, scratch); }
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
      const r = s.apply(copyImage(img), fx?.normalize ? fx.normalize(meta, params) : params, { signal: null, onProgress() {}, paint: s.api });
      return r && typeof r.then !== 'function' && r.data ? r : null;
    };
  }
  return null;
}
// Loads a library filter's code so syncRunner() can answer at once
export async function loadRunner(app, e) { if (e?.source === 'fx') { const a = ensureFx(e.id); if (typeof a !== 'function') await a.catch(() => null); } }

/* ---------- canvases (page only) ---------- */
export const isScreen = (view, c) => !!view && (c.canvas === view.comp || c.canvas === view.grp);
// The part of the target canvas the document covers (integer device pixels), or null
export function targetRect(m, W, H, cw, ch) {
  const xs = [m[4], m[0] * W + m[4], m[2] * H + m[4], m[0] * W + m[2] * H + m[4]], ys = [m[5], m[1] * W + m[5], m[3] * H + m[5], m[1] * W + m[3] * H + m[5]];
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), x1 = Math.min(cw, Math.ceil(Math.max(...xs))), y1 = Math.min(ch, Math.ceil(Math.max(...ys)));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
export function canvasOf(w, h, old) { const c = old || document.createElement('canvas'); if (c.width !== w) c.width = w; if (c.height !== h) c.height = h; return c; }
export function resetCtx(g) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
// A layer mask drawn into the target's matte canvas (as paint-view.mjs drawLayer does for picture layers)
export function drawMatte(view, o, mask, m, smooth) {
  const mc = view.maskCacheOf(mask), cv = o.matte, g = cv.getContext('2d');
  resetCtx(g); g.clearRect(0, 0, cv.width, cv.height);
  const bg = mask.background ?? 0;
  if (bg) { g.fillStyle = `rgba(0,0,0,${bg / 255})`; g.fillRect(0, 0, cv.width, cv.height); }
  g.setTransform(...m); g.clearRect(mask.x, mask.y, mask.width, mask.height); g.imageSmoothingEnabled = smooth; g.drawImage(mc.canvas, mask.x, mask.y);
  resetCtx(g);
  return cv;
}

/* ---------- history: did pixels of this buffer change? ---------- */
// A cheap fingerprint of the history (undo, redo, a new step) and the buffers the open step has touched so far.
const stepIds = new WeakMap(); let nextStep = 1;
const stepId = s => { if (!s) return 0; let id = stepIds.get(s); if (!id) stepIds.set(s, id = nextStep++); return id; };
export function historyKey(h) { return h ? h.index + ':' + h.steps.length + ':' + stepId(h.steps[h.index - 1]) + ':' + stepId(h.steps[h.index]) : ''; }
export const openTiles = (h, buf) => (h?.cur?.tiles || []).filter(t => t.buf === buf);
// The rectangle (in buffer pixels) where a and b (Uint32 views of the same size w x h) differ, or null
export function diffBox(a, b, w, h, r = { x: 0, y: 0, w, h }) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = r.y; y < r.y + r.h; y++) {
    const o = y * w;
    let i = r.x; const end = r.x + r.w;
    while (i < end && a[o + i] === b[o + i]) i++;
    if (i === end) continue;
    let j = end - 1; while (j > i && a[o + j] === b[o + j]) j--;
    if (i < x0) x0 = i; if (j > x1) x1 = j; if (y < y0) y0 = y; y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
export const unite = (a, b) => !a ? b : !b ? a : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(a.x + a.w, b.x + b.w) - Math.min(a.x, b.x), h: Math.max(a.y + a.h, b.y + b.h) - Math.min(a.y, b.y) };
export { layerRect, intersect };

/* ---------- messages ---------- */
const told = new WeakMap();
// A note shown once per document and topic
export function tellOnce(paint, topic, text) {
  const d = paint.doc; if (!d) return;
  let s = told.get(d); if (!s) told.set(d, s = new Set());
  if (s.has(topic)) return; s.add(topic); paint.toast(text);
}
