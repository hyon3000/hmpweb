// Scripting (checklist 238): the sandbox. A script runs in a Web Worker made from a data: URL (so it has an opaque origin: it
// cannot reach HMP's storage or pages) with network and storage globals removed; it talks to Paint only through messages, and
// every message is checked here (makeApi) before anything happens. A script that never ends is stopped by a timer.

// Source of the worker (one string, so it can be started from a data: URL; no imports).
export const WORKER_SOURCE = `'use strict';
(() => {
  const post = self.postMessage.bind(self), listen = self.addEventListener.bind(self);
  const kill = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'indexedDB', 'caches', 'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'navigator', 'WebTransport', 'IDBFactory', 'FileReaderSync', 'close', 'postMessage', 'onmessage'];
  for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of kill) { try { Object.defineProperty(o, k, { value: undefined, configurable: true, writable: true }); } catch (e) { try { delete o[k]; } catch (e2) {} } }
  const pending = new Map(); let n = 0;
  const call = (method, args) => new Promise((res, rej) => { const id = ++n; pending.set(id, { res, rej }); post({ call: id, method, args }); });
  const log = (...a) => post({ log: a.map(x => { try { return typeof x === 'string' ? x : JSON.stringify(x); } catch (e) { return String(x); } }).join(' ') });
  const paint = Object.freeze({
    doc: () => call('doc'), layers: () => call('layers'), selection: () => call('selection'), effects: () => call('effects'), commands: () => call('commands'),
    getPixels: (layer, rect) => call('getPixels', { layer, rect }),
    setPixels: (layer, img, x, y) => call('setPixels', { layer, img, x, y }),
    addLayer: o => call('addLayer', o || {}),
    setActive: layer => call('setActive', { layer }),
    runCommand: name => call('runCommand', { name }),
    applyEffect: (id, params) => call('applyEffect', { id, params: params || {} }),
    log, sleep: ms => new Promise(r => setTimeout(r, Math.min(+ms || 0, 10000))),
  });
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  listen('message', e => {
    const m = e.data || {};
    if (m.reply) { const p = pending.get(m.reply); if (!p) return; pending.delete(m.reply); if (m.error) p.rej(new Error(m.error)); else p.res(m.result); return; }
    if (m.run) {
      let f; try { f = new AsyncFunction('paint', 'console', m.code); } catch (err) { post({ error: String(err && err.message || err) }); return; }
      f(paint, { log, warn: log, error: log, info: log }).then(r => post({ done: true, result: r === undefined ? null : (() => { try { return JSON.parse(JSON.stringify(r)); } catch (e) { return String(r); } })() }), err => post({ error: String(err && err.message || err) }));
    }
  });
  post({ ready: true });
})();
`;

const friendly = m => Object.assign(new Error(m), { friendly: true });
const int = (v, what) => { if (!Number.isInteger(v)) throw friendly(`${what} must be a whole number.`); return v; };

// The calls a script may make. paint: the feature API. Pixel pictures are { width, height, data }.
export function makeApi(paint, { maxPixels = 5e7, blocked = ['File'] } = {}) {
  const layerAt = i => { int(i, 'The layer number'); if (i < 0 || i >= paint.layers.length) throw friendly(`There is no layer ${i}. The picture has ${paint.layers.length} layers (0 is the bottom one).`); return paint.layers[i]; };
  const rectOf = (l, r) => {
    if (r == null) return { x: l.x, y: l.y, w: l.width, h: l.height };
    const o = { x: int(r.x, 'x'), y: int(r.y, 'y'), w: int(r.w, 'w'), h: int(r.h, 'h') };
    if (o.w < 1 || o.h < 1 || o.w * o.h > maxPixels) throw friendly('That area is empty or too big.');
    return o;
  };
  const imgOf = img => {
    if (!img || !Number.isInteger(img.width) || !Number.isInteger(img.height) || img.width < 1 || img.height < 1 || img.width * img.height > maxPixels) throw friendly('The picture needs a width, a height and data, and must not be too big.');
    const d = img.data; if (!d || typeof d.length !== 'number' || d.length !== img.width * img.height * 4) throw friendly('The pixel data must have width × height × 4 numbers (red, green, blue, alpha).');
    return { width: img.width, height: img.height, data: d instanceof Uint8ClampedArray ? d : Uint8ClampedArray.from(d) };
  };
  const menu = async () => (await paint.menuItems()).filter(i => !blocked.includes(i.path[0]) && !/Script|Batch|Actions|Preferences/.test(i.path.join(' ')));
  return {
    doc: () => ({ width: paint.doc.width, height: paint.doc.height, resolution: paint.doc.resolution || 96, layerCount: paint.layers.length, activeLayer: paint.activeIndex, fileName: paint.fileName }),
    layers: () => paint.layers.map((l, i) => ({ index: i, name: l.name, x: l.x, y: l.y, width: l.width, height: l.height, visible: l.visible !== false, opacity: l.opacity ?? 1, blend: l.blend || 'normal', locked: !!l.locked })),
    selection: () => { const b = paint.selectionBounds(); return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null; },
    getPixels: ({ layer, rect }) => { const l = layerAt(layer), r = rectOf(l, rect), img = paint.read(l, r); return { x: r.x, y: r.y, width: img.width, height: img.height, data: img.data }; },
    setPixels: async ({ layer, img, x, y }) => { const l = layerAt(layer), im = imgOf(img); await paint.step('Script: set pixels', async () => { paint.write(l, im, int(x ?? l.x, 'x'), int(y ?? l.y, 'y')); }); return true; },
    addLayer: async o => {
      const w = int(o.width ?? paint.doc.width, 'width'), h = int(o.height ?? paint.doc.height, 'height');
      if (w < 1 || h < 1 || w * h > maxPixels) throw friendly('That layer is too big.');
      const opt = { name: String(o.name || 'Script layer').slice(0, 80), x: int(o.x ?? 0, 'x'), y: int(o.y ?? 0, 'y') };
      if (o.data) opt.data = imgOf({ width: w, height: h, data: o.data }).data; else if (Array.isArray(o.fill) && o.fill.length >= 3) opt.fill = o.fill.slice(0, 4).map(v => Math.max(0, Math.min(255, +v | 0)));
      const l = paint.createLayer(w, h, opt); paint.addLayer(l, { name: 'Script: add layer' });
      return paint.layers.indexOf(l);
    },
    setActive: ({ layer }) => { layerAt(layer); paint.setActive(layer); return true; },
    effects: async () => (await paint.app.effectList()).map(e => ({ id: e.id, name: e.name, group: e.group, params: (e.params || []).map(p => p.key) })),
    commands: async () => (await menu()).map(i => i.path.join(' > ')),
    runCommand: async ({ name }) => {
      const want = String(name || '').replace(/\s*>\s*/g, ' > '), it = (await menu()).find(i => i.path.join(' > ') === want || i.path.join(' > ').replace(/[….]+(?= >|$)/g, '') === want.replace(/[….]+(?= >|$)/g, ''));
      if (!it) throw friendly(`There is no menu command "${name}". paint.commands() lists them.`);
      if (!it.enabled()) throw friendly(`"${name}" cannot be used right now.`);
      await paint.app.commitPending(); await it.run(); return true;
    },
    applyEffect: async ({ id, params }) => {
      const e = (await paint.app.effectList()).find(x => x.id === id); if (!e) throw friendly(`There is no effect "${id}". paint.effects() lists them.`);
      const { applyEffect } = await import('../../paint-effects.mjs?v=0');
      await paint.app.commitPending();
      const ok = await applyEffect(paint.app, e, params && typeof params === 'object' ? params : {});
      return !!ok;
    },
  };
}

// One run of a script. Resolves { result, log: [] }; rejects with a friendly Error. host: { onLog, timeoutMs }.
export function runScript(paint, code, { onLog, timeoutMs = 60000, signal, makeWorker } = {}) {
  const api = makeApi(paint);
  return new Promise((resolve, reject) => {
    let w = null, timer = 0, settled = false, note = '';
    const end = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); try { w?.terminate(); } catch { /* gone */ } fn(v); };
    const make = makeWorker || (() => {
      if (typeof Worker === 'undefined') throw friendly('Scripts need a browser that can run background workers.');
      try { return { w: new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(WORKER_SOURCE)), isolated: true }; }
      catch { // data: workers blocked: a blob worker still has no network or storage globals, but it shares HMP's origin
        return { w: new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }))), isolated: false };
      }
    });
    let made; try { made = make(); } catch (e) { return reject(e); }
    w = made.w ?? made; if (made.isolated === false) note = 'This browser did not allow a fully separate script worker, so a simpler protection is used.';
    if (note) onLog?.(note);
    timer = setTimeout(() => end(reject, friendly(`The script ran for more than ${Math.round(timeoutMs / 1000)} seconds and was stopped.`)), timeoutMs);
    signal?.addEventListener('abort', () => end(reject, Object.assign(new Error('Stopped.'), { name: 'AbortError' })));
    w.onerror = e => { e.preventDefault?.(); end(reject, friendly('The script could not be started.')); };
    w.onmessage = async e => {
      const m = e.data || {};
      if (m.ready) { w.postMessage({ run: true, code: String(code) }); return; }
      if (m.log !== undefined) { onLog?.(String(m.log).slice(0, 2000)); return; }
      if (m.done) return end(resolve, { result: m.result });
      if (m.error !== undefined) return end(reject, friendly(String(m.error).slice(0, 400)));
      if (m.call) {
        const fn = Object.prototype.hasOwnProperty.call(api, m.method) ? api[m.method] : null;
        try {
          if (!fn) throw friendly(`paint.${m.method} does not exist.`);
          const result = await fn(m.args || {});
          if (!settled) w.postMessage({ reply: m.call, result });
        } catch (err) { if (!settled) w.postMessage({ reply: m.call, error: err?.friendly ? err.message : 'That did not work.' }); }
      }
    };
  });
}
