// Starts the score view worker (score-worker.mjs). If module workers are blocked or fail to start (old browsers, policies), the same
// worker code runs on the page itself instead, so the score always shows. MIT.
// host = { mode: 'worker' | 'page', post(msg, transfer), terminate(), claim(), canvasFor(canvasEl) -> { value, transfer } }
const WORKER_URL = new URL('./score-worker.mjs?v=ef39f1b8', import.meta.url);
export const MSG_INPAGE = 'Your browser does not allow background processing here, so the score is drawn on the main page. It still works, but large scores may feel slower.';

let page = null; // the one in-page instance (the worker module keeps global state, so only one view can use it at a time)
async function pageHost(onmessage) {
  if (!page) {
    const real = globalThis, own = { onmessage: null, sink: null, fonts: real.document?.fonts };
    own.postMessage = d => { const s = own.sink; if (s) setTimeout(() => s({ data: d })); };
    const proxy = new Proxy(real, {
      get(t, k) { if (k in own) return own[k]; const v = Reflect.get(t, k, t); return typeof v === 'function' ? v.bind(t) : v; },
      set(t, k, v) { if (k === 'onmessage') { own.onmessage = v; return true; } return Reflect.set(t, k, v, t); },
    });
    const had = Object.getOwnPropertyDescriptor(real, 'self');
    Object.defineProperty(real, 'self', { value: proxy, configurable: true, writable: true });
    try { await import('./score-worker.mjs?v=ef39f1b8'); }
    catch (e) { if (had) Object.defineProperty(real, 'self', had); else delete real.self; throw e; }
    page = own;
  }
  const me = { mode: 'page', dead: false };
  me.sink = d => { if (!me.dead) onmessage(d); };
  me.claim = () => { page.sink = me.sink; };
  me.post = (msg, transfer = []) => {
    let data = msg; try { data = structuredClone(msg, { transfer }); } catch { /* objects that cannot be cloned are handed over as they are */ }
    page.onmessage?.({ data });
  };
  me.terminate = () => { me.dead = true; if (page.sink === me.sink) page.sink = null; };
  me.canvasFor = el => ({ value: el.transferControlToOffscreen ? el.transferControlToOffscreen() : el, transfer: [] });
  me.claim();
  return me;
}

// onmessage(e) receives worker replies ({data}); onerror() is called if a running worker fails later.
export async function startViewHost(onmessage, onerror = () => {}) {
  if (!globalThis.__hmpForceInPage) {
    try {
      const w = new Worker(WORKER_URL, { type: 'module' });
      const ok = await new Promise(res => {
        const t = setTimeout(() => res(false), 8000);
        w.onmessage = () => { clearTimeout(t); res(true); }; w.onerror = ev => { ev.preventDefault?.(); clearTimeout(t); res(false); };
        w.postMessage({ cmd: 'ping', id: 0 });
      });
      if (ok) {
        w.onmessage = onmessage; w.onerror = ev => { ev.preventDefault?.(); onerror(); };
        return { mode: 'worker', post: (m, tr = []) => w.postMessage(m, tr), terminate: () => { try { w.terminate(); } catch { /* gone */ } }, claim() {}, canvasFor: el => { const o = el.transferControlToOffscreen(); return { value: o, transfer: [o] }; } };
      }
      try { w.terminate(); } catch { /* ignore */ }
    } catch { /* fall through to the page */ }
  }
  return pageHost(onmessage);
}
