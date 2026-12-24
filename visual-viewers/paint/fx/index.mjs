// HMP Paint filter library. list() / get(id) / run(id, img, params, opts) / histogram(img, mask) / margin(id, params).
// img = { width, height, data: Uint8ClampedArray RGBA, straight alpha }.  Filters never change their input.
import { META as BASE_META, effectMargin } from './meta.mjs?v=0';
import { PACK_META, PACK_MODS } from './packs.mjs?v=0';
import { stripped } from './strips.mjs?v=0';
import { mixMask, clone, parseColor, clamp } from './core.mjs?v=0';

const META = [...BASE_META, ...PACK_META];
export { META };
const byId = new Map(META.map(m => [m.id, m]));
const MODS = { ...PACK_MODS, adjust: () => import('./adjust.mjs?v=0'), blur: () => import('./blur.mjs?v=0'), sharpen: () => import('./sharpen.mjs?v=0'), noise: () => import('./noise.mjs?v=0'), distort: () => import('./distort.mjs?v=0'), stylize: () => import('./stylize.mjs?v=0'), render: () => import('./render.mjs?v=0'), light: () => import('./light.mjs?v=0') };
const cache = new Map();

const publicMeta = m => ({ id: m.id, name: m.name, group: m.group, params: m.params, preview: m.preview, ...(m.sizeChange ? { sizeChange: true } : {}), tier: m.tier });
export function list() { return META.map(publicMeta); }
export function margin(id, params) { return effectMargin(id, params || {}); }

// Fill in defaults and keep numbers inside their limits.
export function normalize(meta, params) {
  const out = {}, p = params || {};
  for (const d of meta.params) {
    let v = p[d.key];
    if (v === undefined || v === null) v = d.default;
    if (d.type === 'number' || d.type === 'int' || d.type === 'angle') {
      v = Number(v); if (!Number.isFinite(v)) v = d.default;
      if (d.type === 'int') v = Math.round(v);
      if (d.type !== 'angle') v = clamp(v, d.min, d.max);
    } else if (d.type === 'bool') v = !!v;
    else if (d.type === 'choice') { if (!d.choices.includes(v)) v = d.default; }
    else if (d.type === 'levels') { const s = { ...d.default, ...(typeof v === 'object' ? v : {}) }; for (const k of Object.keys(s)) s[k] = Number(s[k]); if (!(s.gamma > 0)) s.gamma = 1; v = s; }
    else if (d.type === 'point') { const o = typeof v === 'object' && v ? v : d.default; v = { x: Number.isFinite(+o.x) ? +o.x : 0.5, y: Number.isFinite(+o.y) ? +o.y : 0.5 }; }
    else if (d.type === 'color') { const c = parseColor(v, parseColor(d.default)); v = '#' + c.map(n => clamp(n, 0, 255).toString(16).padStart(2, '0')).join(''); }
    else if (d.type === 'text') v = typeof v === 'string' ? v : '';
    out[d.key] = v;
  }
  if (Array.isArray(p.stops)) out.stops = p.stops;     // gradient map: optional own colour stops [{pos, color}]
  return out;
}

export async function get(id) {
  const meta = byId.get(id);
  if (!meta) throw new Error('This effect is not available.');
  if (!cache.has(id)) cache.set(id, MODS[meta.mod]().then(m => m.impl[id]));
  const fn = await cache.get(id), pub = publicMeta(meta);
  const apply = (img, params, opts = {}) => {
    if (!img || !(img.width >= 1) || !(img.height >= 1)) throw new Error('There is no picture to work on.');
    const p = normalize(meta, params);
    const out = stripped(id, fn, img, p, opts);
    const same = out === img;
    const res = same ? clone(img) : out;
    if (opts.mask && !meta.sizeChange && opts.mask.length >= img.width * img.height) mixMask(img, res, opts.mask);
    if (opts.onProgress) opts.onProgress(1);
    return res;
  };
  return { meta: pub, apply };
}

// ---- worker side of run() ----
let worker = null, workerFactory = null, seq = 0;
export function useWorkerFactory(fn) { workerFactory = fn; dropWorker(); }   // tests and special hosts
function dropWorker() { if (worker) { try { worker.terminate(); } catch (e) { /* already gone */ } } worker = null; }
function makeWorker() {
  if (workerFactory) return workerFactory();
  if (typeof Worker === 'undefined') return null;
  try { return new Worker(new URL('./worker.js?v=0', import.meta.url), { type: 'module' }); } catch (e) { return null; }
}
function viaWorker(id, img, params, opts) {
  return new Promise((resolve, reject) => {
    if (!worker) worker = makeWorker();
    if (!worker) return reject(Object.assign(new Error('no worker'), { fallback: true }));
    const w = worker, n = ++seq;
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); if (opts.signal) opts.signal.removeEventListener('abort', onAbort); fn(v); };
    const onMsg = ev => {
      const m = ev.data || {};
      if (m.n !== n) return;
      if (m.progress !== undefined) { if (opts.onProgress) opts.onProgress(m.progress); return; }
      if (m.error) return finish(reject, Object.assign(new Error(m.error), { name: m.aborted ? 'AbortError' : 'Error' }));
      finish(resolve, { width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) });
    };
    const onErr = () => { if (worker === w) dropWorker(); finish(reject, Object.assign(new Error('worker failed'), { fallback: true })); };
    const onAbort = () => { if (worker === w) dropWorker(); finish(reject, Object.assign(new Error('Cancelled'), { name: 'AbortError' })); };
    w.addEventListener('message', onMsg); w.addEventListener('error', onErr);
    if (opts.signal) { if (opts.signal.aborted) return onAbort(); opts.signal.addEventListener('abort', onAbort); }
    const buffer = img.data.slice().buffer, mask = opts.mask ? opts.mask.slice() : null;     // copies: the caller's picture stays intact
    try { w.postMessage({ n, id, width: img.width, height: img.height, buffer, params, mask: mask && mask.buffer }, mask ? [buffer, mask.buffer] : [buffer]); }
    catch (e) { onErr(); }
  });
}

export async function run(id, img, params, opts = {}) {
  if (opts.signal && opts.signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
  try {
    return await viaWorker(id, img, params, opts);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    if (!e.fallback) throw new Error('This effect could not be applied to this picture.', { cause: e });
  }
  const f = await get(id);                       // no worker here (or it failed to start): run on the main thread
  try { return f.apply(img, params, opts); } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('This effect could not be applied to this picture.', { cause: e });
  }
}

// ---- histogram for the Paint UI ----
export function histogram(img, mask) {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), a = new Uint32Array(256), l = new Uint32Array(256);
  const d = img.data, n = img.width * img.height;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (mask && mask[p] === 0) continue;
    r[d[i]]++; g[d[i + 1]]++; b[d[i + 2]]++; a[d[i + 3]]++;
    l[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
  }
  return { r, g, b, a, luma: l };
}
