// Word 97-2003 files (.doc .dot) that hold pictures: the page-by-page preview draws them (paragraphs, tables, pictures, pages of paper).
// No size limit: the file is read in pieces. The text is cut into parts of about CHUNK characters (always at a paragraph end);
// only the parts near the screen are read from the file (legacy worker, rebuild/doc/doc-model.mjs openDocReader: piece table, formatting and
// each picture are read on demand with random access) and drawn by legacy-doc-dom.mjs. Parts far from the screen are taken out again,
// so memory stays the same for a 3 MB and a 3 GB file. The total height is estimated until the parts are measured.
// A file without pictures and any failure go to `fallback()`: the plain text preview, which is not touched.
import {workerRpc} from './worker-rpc.mjs?v=96ad73ac';
const CHUNK = 12000;       // characters per part (about 4 pages of text)
const MAX_LIVE = 6;        // parts kept drawn at the same time
const PX_PER_CP = 0.4;     // first guess of the height of one character, until parts are measured

const PLACEHOLDER = (() => { try { return new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mPcvmPnfwAHqwO9lVxz2gAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], {type: 'image/png'}); } catch { return null; } })();

/** Pictures the browser cannot show itself (EMF, WMF) are drawn once into a PNG by the shared metafile renderer. */
async function blobsOf(media) {
  const out = [];
  for (const m of media) {
    if (m.mime === 'image/x-emf' || m.mime === 'image/x-wmf') {
      try {
        const {renderMetafile} = await import('./emf-render.mjs?v=c4d20225');
        const canvas = (await renderMetafile(new Uint8Array(m.bytes), {})).canvas;
        const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
        out.push(blob || PLACEHOLDER);
        canvas.width = canvas.height = 1;
      } catch { out.push(PLACEHOLDER); }
    } else out.push(new Blob([m.bytes], {type: m.mime}));
  }
  return out;
}

export async function mountLegacyDoc(file, container, {signal, fallback}) {
  let rpc = null, root = null, io = null, stopped = false;
  const chunks = [];
  const stop = () => {
    stopped = true;
    try { io?.disconnect(); } catch {}
    for (const c of chunks) { try { c.cleanup?.(); } catch {} c.cleanup = null; }
    rpc?.close(); rpc = null; root?.remove(); root = null;
  };
  try {
    rpc = workerRpc(() => new Worker(new URL('./legacy-worker.mjs?v=4100061d', import.meta.url), {type: 'module'}), {timeout: 120000, name: 'Document'});
    signal?.throwIfAborted();
    await rpc.request('open', {file, section: 1, first: 1, col: 1}); // the worker's session must exist (it also rejects protected or damaged files)
    const info = (await rpc.request('dopen', {file})).result;
    if (!info?.hasData || !(info.ccp > 0)) { stop(); return await fallback(); }
    const {renderLegacyDocRange} = await import('./legacy-doc-dom.mjs?v=24e1d1fc');
    const total = Math.ceil(info.ccp / CHUNK);

    root = document.createElement('div');
    root.dataset.hmpDocModel = '1';
    root.dataset.hmpDocParts = String(total);
    Object.assign(root.style, {height: '100%', overflow: 'auto', background: '#e6e6e6', padding: '4px 8px', boxSizing: 'border-box'});
    let measured = 0, measuredCp = 0, perCp = PX_PER_CP;
    const estimate = () => Math.round(CHUNK * perCp);
    for (let i = 0; i < total; i++) {
      const el = document.createElement('div');
      el.dataset.hmpDocPart = String(i);
      el.style.height = estimate() + 'px';
      el.style.overflow = 'hidden';
      root.append(el);
      chunks.push({i, el, state: 'idle', h: null, cleanup: null, near: false});
    }
    container.append(root);

    const changed = () => { try { root?.dispatchEvent(new CustomEvent('hmp-doc-pages', {bubbles: true})); } catch {} };
    const firstNear = () => { const k = chunks.find((c) => c.near); return k ? k.i : 0; };
    async function load(c) {
      if (stopped || c.state !== 'loading') return;
      if (!c.near) { c.state = 'idle'; return; }   // scrolled past while waiting in the line: do not read it
      try {
        const a = c.i * CHUNK, b = Math.min(info.ccp, a + CHUNK), t0 = performance.now();
        const r = (await rpc.request('drange', {a, b: c.i === total - 1 ? info.ccp : b})).result;
        if (stopped) return;
        const tRead = performance.now() - t0;
        const blobs = await blobsOf(r.media);
        if (stopped || !c.near && chunks.filter((k) => k.state === 'ready').length >= MAX_LIVE) { c.state = 'idle'; return; }
        const before = c.el.offsetHeight, rr = root.getBoundingClientRect(), above = c.el.getBoundingClientRect().bottom <= rr.top;
        c.el.textContent = '';
        c.el.style.height = ''; c.el.style.overflow = '';
        const cleanup = renderLegacyDocRange(c.el, {}, {blocks: r.blocks, blobOf: (k) => blobs[k], pageBase: c.i * 1000});
        c.cleanup = cleanup; c.state = 'ready';
        c.h = c.el.offsetHeight;
        if (above) root.scrollTop += c.h - before;
        measured += c.h; measuredCp += Math.max(1, r.b - r.a); perCp = measured / measuredCp;
        for (const k of chunks) if (k.state !== 'ready' && k.i > firstNear() && k.h === null) k.el.style.height = estimate() + 'px';
        evict();
        try { performance.mark('hmp-doc-part', { detail: { part: c.i, readMs: Math.round(tRead), totalMs: Math.round(performance.now() - t0), at: Math.round(performance.now()) } }); } catch { /* timing is optional */ }
        changed();
      } catch (e) {
        c.state = 'idle'; c.failed = (c.failed || 0) + 1;
        if (!stopped) console.debug('Word picture view part:', e);
        if (c.i === 0 && !c.h) throw e;
      }
    }
    function evict() {
      const live = chunks.filter((c) => c.state === 'ready');
      if (live.length <= MAX_LIVE) return;
      const mid = firstNear();
      live.sort((x, y) => Math.abs(y.i - mid) - Math.abs(x.i - mid));
      for (const c of live) {
        if (chunks.filter((k) => k.state === 'ready').length <= MAX_LIVE) break;
        if (c.near) continue;
        const h = c.el.offsetHeight; c.cleanup?.(); c.cleanup = null; c.el.textContent = '';
        c.el.style.height = h + 'px'; c.el.style.overflow = 'hidden'; c.state = 'idle'; c.h = h;
      }
    }
    // One reader at a time (the worker answers one request at a time), but never a queue of old wishes: each time it is free, the part
    // nearest to the middle of the screen that is still wanted goes first, so a jump reads and draws the target part before its neighbours.
    let running = false;
    const nextWanted = () => {
      const vr = root.getBoundingClientRect(), mid = (vr.top + vr.bottom) / 2; let best = null, bd = Infinity;
      for (const c of chunks) {
        if (!c.near || c.state !== 'idle' || (c.failed || 0) >= 2) continue;
        const r = c.el.getBoundingClientRect(), d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (d < bd) { bd = d; best = c; }
      }
      return best;
    };
    const pump = async () => {
      if (running || stopped) return;
      running = true;
      try { for (let c; !stopped && (c = nextWanted());) { c.state = 'loading'; await load(c).catch(() => {}); } } finally { running = false; }
    };
    io = new IntersectionObserver((entries) => {
      for (const e of entries) chunks[+e.target.dataset.hmpDocPart].near = e.isIntersecting;
      pump();
    }, {root, rootMargin: '60% 0px'});
    // The first page: read at once, so the view is not empty when it opens.
    chunks[0].state = 'loading'; chunks[0].near = true;
    await load(chunks[0]);
    if (stopped) return () => {};
    for (const c of chunks) io.observe(c.el);
    signal?.addEventListener('abort', stop, {once: true});
    const cleanup = () => stop();
    cleanup.pictures = true;
    return cleanup;
  } catch (e) {
    stop();
    signal?.throwIfAborted();
    console.debug('Word picture view:', e);
    return await fallback();
  }
}
