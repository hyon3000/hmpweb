// Settings of the app features (Preferences, shortcuts, actions, scripts, autosave): one small store in localStorage
// ('hmp-paint-app'), with a copy in memory when the browser does not keep it (private mode, tests).
const KEY = 'hmp-paint-app';
let mem = null;
const listeners = new Set();
function read() {
  if (mem) return mem;
  try { mem = JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}') || {}; } catch { mem = {}; }
  return mem;
}
function write() { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(mem)); } catch { /* kept for this visit */ } }
export const store = {
  get(key, fallback) { const v = read()[key]; return v === undefined ? fallback : v; },
  set(key, value) { read()[key] = value; write(); for (const f of listeners) { try { f(key, value); } catch { /* a listener must not stop the others */ } } },
  del(key) { delete read()[key]; write(); for (const f of listeners) { try { f(key, undefined); } catch { /* same */ } } },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  reset() { mem = {}; write(); },
};
// A friendly "N megapixels" text.
export const mp = n => (n / 1e6 >= 10 ? Math.round(n / 1e6) : Math.round(n / 1e5) / 10) + ' megapixels';
// One place for "run once Paint's window exists" (features are set up before the window is built).
export function later(fn) { setTimeout(() => { try { fn(); } catch (e) { console.warn('[paint] app feature', e); } }, 0); }
