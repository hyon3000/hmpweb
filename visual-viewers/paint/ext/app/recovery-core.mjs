// Autosave and crash recovery (checklist 239): the parts that need no browser. The recovery copy is ONE record ('latest') in
// IndexedDB holding every picture with unsaved changes; storage is an adapter { get, put, del } so tests use a Map.
const KEY = 'latest';
// A copy of a layer that IndexedDB can keep (no functions); pixel arrays stay typed arrays.
export function packLayer(l) {
  try { return structuredClone(l); } catch { /* a feature put something odd on it: keep the picture parts */ }
  const o = { name: l.name, x: l.x, y: l.y, width: l.width, height: l.height, data: new Uint8ClampedArray(l.data), opacity: l.opacity, visible: l.visible, blend: l.blend, locked: l.locked };
  if (l.mask?.data) o.mask = { ...l.mask, data: new Uint8Array(l.mask.data) };
  return o;
}
// A picture: its layers, the features' data of the document (doc.ext) and of the picture kept elsewhere (paint.pictureData)
export const packDoc = (doc, name, extras = null) => {
  const out = { name, width: doc.width, height: doc.height, resolution: doc.resolution, layers: doc.layers.map(packLayer) };
  for (const [k, v] of [['ext', doc.ext], ['extras', extras && Object.keys(extras).length ? extras : undefined]]) if (v !== undefined) { try { out[k] = structuredClone(v); } catch { /* not copyable: the picture is kept without it */ } }
  return out;
};
export const bytesOf = docs => docs.reduce((n, d) => n + d.layers.reduce((m, l) => m + (l.data?.length || 0) + (l.mask?.data?.length || 0), 0), 0);
// Is there room? estimate: { quota, usage } from navigator.storage.estimate(), or null when the browser cannot tell (then: yes, up to 1 GB).
export function roomFor(bytes, estimate) {
  if (!estimate || !estimate.quota) return bytes < 1e9;
  return estimate.quota - (estimate.usage || 0) > bytes * 1.25 + 5e6;
}
export const unpackDoc = d => ({ doc: { width: d.width, height: d.height, resolution: d.resolution, layers: d.layers.map(l => ({ ...l, data: l.data instanceof Uint8ClampedArray ? l.data : new Uint8ClampedArray(l.data) })), ...(d.ext ? { ext: d.ext } : {}) }, name: d.name, extras: d.extras || null });
export class Recovery {
  constructor(adapter) { this.db = adapter; }
  async save(docs, { estimate = null, now = Date.now() } = {}) {
    if (!docs.length) { await this.db.del(KEY); return { saved: 0 }; }
    const bytes = bytesOf(docs);
    if (!roomFor(bytes, estimate)) return { saved: 0, noRoom: true };
    await this.db.put(KEY, { time: now, docs });
    return { saved: docs.length, bytes };
  }
  load() { return this.db.get(KEY); }
  clear() { return this.db.del(KEY); }
}
// The adapter over IndexedDB (browser only).
export function idbAdapter(name = 'hmp-paint-recovery') {
  let open = null;
  const db = () => open ||= new Promise((res, rej) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('r'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = (mode, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('r', mode), q = fn(t.objectStore('r')); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }));
  return { get: k => tx('readonly', s => s.get(k)), put: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) };
}
export const ago = ms => { const m = Math.round(ms / 60000); return ms < 60000 ? 'less than a minute ago' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 1440 ? `${Math.round(m / 60)} hour${Math.round(m / 60) === 1 ? '' : 's'} ago` : `${Math.round(m / 1440)} day${Math.round(m / 1440) === 1 ? '' : 's'} ago`; };
