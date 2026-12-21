// Slide show mode for presentations (F5 / Shift+F5 / "Slide show" button). MIT.
// Works on any presentation path: a viewer-published page source (container.hmpPrintSource), the built-in PDF reader iframe,
// or canvases already on screen. Memory is O(1): at most the previous, current and next slide rasters are alive.
const SLIDE_EXT = /\.(pptx|pptm|ppsx|ppsm|potx|potm|ppt|pps|pot|odp|otp|fodp)$/i;
const TEXTY = /^(input|textarea|select)$/i;
let show = null, btn = null, timer = 0;

const sessionNow = () => { try { return globalThis.hmpVisualSessionNow?.() || null; } catch { return null; } };
const slideSession = () => { const s = sessionNow(); return s && s.container?.isConnected && s.cleanup && SLIDE_EXT.test(s.file?.name || '') ? s : null; };
const typing = t => !!t && (TEXTY.test(t.tagName || '') || t.isContentEditable);

// ---- page sources: {count|null, current(), scrollTo(n), render(n, w, h, dpr) -> canvas|null} ----
function resolveSource(container) {
  const ps = container.hmpPrintSource || container.querySelector('*')?.hmpPrintSource || [...container.querySelectorAll('[data-hmp-print]')].map(e => e.hmpPrintSource).find(Boolean);
  if (ps) return {
    count: ps.count ?? null, current: () => ps.current?.() ?? 1, scrollTo: scrollSlot(container),
    async render(n) { const r = await ps.render(n); return r ? (r.canvas || r) : null; }
  };
  for (const frame of container.querySelectorAll('iframe')) {
    let app; try { app = frame.contentWindow?.PDFViewerApplication; } catch { continue; }
    const doc = app?.pdfDocument; if (!doc) continue;
    return {
      count: doc.numPages, current: () => app.pdfViewer?.currentPageNumber || 1,
      scrollTo: n => { try { app.pdfViewer.currentPageNumber = n; } catch {} },
      async render(n, w, h, dpr) {
        if (n < 1 || n > doc.numPages) return null;
        const page = await doc.getPage(n);
        try {
          const base = page.getViewport({ scale: 1 }); let k = Math.min(w / base.width, h / base.height) * dpr;
          k = Math.min(k, 4096 / Math.max(base.width, base.height));
          const vp = page.getViewport({ scale: Math.max(k, 0.1) }), c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
          await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, background: '#ffffff' }).promise;
          return c;
        } finally { page.cleanup?.(); }
      }
    };
  }
  const slots = () => [...container.querySelectorAll('[data-hmp-page]')].map(el => ({ el, n: Number(el.dataset.hmpPage), v: el.querySelector('canvas') })).filter(s => s.v && s.n >= 1);
  if (slots().length) return {
    count: null, scrollTo: scrollSlot(container),
    current() { let best = 1, d = 1e12; const mid = innerHeight / 2; for (const s of slots()) { const b = s.el.getBoundingClientRect(), dd = Math.abs((b.top + b.bottom) / 2 - mid); if (dd < d) { d = dd; best = s.n; } } return best; },
    async render(n) { const s = slots().find(x => x.n === n); if (!s) return null; const c = document.createElement('canvas'); c.width = s.v.width; c.height = s.v.height; c.getContext('2d').drawImage(s.v, 0, 0); return c; }
  };
  return null;
}
const scrollSlot = container => n => { try { container.querySelector(`[data-hmp-page="${n}"]`)?.scrollIntoView({ block: 'center' }); } catch {} };

// ---- the show ----
async function start(fromCurrent) {
  if (show) return;
  const s = slideSession(); if (!s) return;
  const src = resolveSource(s.container);
  if (!src) { note('Slide show is not available for this presentation.'); return; }
  const dpr = () => Math.max(1, devicePixelRatio || 1);
  const ov = document.createElement('div'); ov.id = 'hmp-slideshow'; ov.tabIndex = -1; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Slide show');
  ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#000;color:#fff;outline:none;overflow:hidden;font:14px Segoe UI,system-ui,sans-serif;touch-action:none;user-select:none';
  const cv = document.createElement('canvas'); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  const bar = document.createElement('div'); bar.style.cssText = 'position:absolute;left:0;bottom:0;height:3px;background:#4da3ff;width:0;transition:width .2s;opacity:0';
  const cnt = document.createElement('div'); cnt.style.cssText = 'position:absolute;right:14px;bottom:12px;padding:3px 9px;border-radius:12px;background:#0009;opacity:0;transition:opacity .4s;pointer-events:none';
  const hint = document.createElement('div'); hint.style.cssText = 'position:absolute;left:50%;top:18px;transform:translateX(-50%);padding:6px 14px;border-radius:4px;background:#000c;border:1px solid #fff4;opacity:0;transition:opacity .4s;pointer-events:none';
  const msg = document.createElement('div'); msg.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;pointer-events:none;color:#ccc;font-size:18px';
  const cover = document.createElement('div'); cover.style.cssText = 'position:absolute;inset:0;display:none;background:#000';
  ov.append(cv, msg, cover, bar, cnt, hint);
  const st = show = { ov, src, n: 1, total: src.count, cache: new Map(), typed: '', cover: '', gen: 0, last: 1, fs: false, closed: false, timers: {}, wheelAt: 0 };
  document.body.append(ov);
  const prevFocus = document.activeElement;
  try { prevFocus?.blur?.(); } catch {}
  ov.focus({ preventScroll: true });
  const vw = () => ov.clientWidth || innerWidth, vh = () => ov.clientHeight || innerHeight;

  const fade = (el, ms = 2000, key = 'f') => { el.style.opacity = '1'; clearTimeout(st.timers[key + el.tagName + (el === cnt)]); st.timers[key + el.tagName + (el === cnt)] = setTimeout(() => { el.style.opacity = '0'; }, ms); };
  const label = () => { cnt.textContent = st.typed ? `Go to slide: ${st.typed}` : st.total ? `${st.n} / ${st.total}` : `${st.n}`; if (st.total) bar.style.width = (100 * st.n / st.total) + '%'; fade(cnt); if (st.total) fade(bar); };
  const flash = (t, ms = 3500) => { hint.textContent = t; fade(hint, ms, 'h'); };
  const free = c => { if (c) { try { c.width = c.height = 0; } catch {} } };

  function paint(c) {
    const W = vw(), H = vh(), d = dpr();
    cv.width = Math.max(1, Math.round(W * d)); cv.height = Math.max(1, Math.round(H * d));
    const g = cv.getContext('2d', { alpha: false }); g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height);
    if (!c || !c.width || !c.height) return;
    const k = Math.min(cv.width / c.width, cv.height / c.height), w = Math.round(c.width * k), h = Math.round(c.height * k);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(c, Math.round((cv.width - w) / 2), Math.round((cv.height - h) / 2), w, h);
  }
  function load(n) { // cached promise per slide; resolves to a canvas or null (end) or an Error marker
    if (!st.cache.has(n)) st.cache.set(n, st.src.render(n, vw(), vh(), dpr()).then(c => c, e => { console.debug('slide show render', e); return new Error('x'); }));
    return st.cache.get(n);
  }
  function trim() { // keep previous, current, next only
    for (const [k, p] of [...st.cache]) if (Math.abs(k - st.n) > 1) { st.cache.delete(k); p.then(c => { if (c && c.width !== undefined) free(c); }); }
  }
  async function go(n, fromBlack) {
    if (st.closed) return; n = Math.max(1, Math.floor(n) || 1); if (st.total) n = Math.min(n, st.total);
    const gen = ++st.gen; const c = await load(n);
    if (gen !== st.gen || st.closed) return;
    if (c === null) { // past the last slide
      if (st.total === null && n > 1) { st.total = n - 1; if (st.n === n - 1) { label(); } else await go(n - 1); }
      if (!st.total) { msg.textContent = 'There are no slides to show.'; }
      else if (st.n === st.total) flash('End of the slide show. Click or press Esc to exit.', 3000);
      return;
    }
    st.n = n; st.last = n; if (!fromBlack) setCover('');
    msg.textContent = c instanceof Error ? `Slide ${n} could not be drawn. Press the arrow keys to continue.` : '';
    paint(c instanceof Error ? null : c); label(); trim();
    if (st.n < (st.total || 1e9) && msgEnd()) hint.style.opacity = '0';
    if (!st.total || n < st.total) load(n + 1); // pre-render the next slide
    if (n > 1) load(n - 1);
  }
  function setCover(kind) { st.cover = kind; cover.style.display = kind ? 'block' : 'none'; cover.style.background = kind === 'white' ? '#fff' : '#000'; }
  const next = () => { if (st.cover) setCover(''); else if (!st.total || st.n < st.total) go(st.n + 1); else flash('End of the slide show. Click or press Esc to exit.', 3000); };
  const prev = () => { if (st.cover) setCover(''); else go(st.n - 1); };
  async function lastSlide() {
    if (st.total) return go(st.total);
    let hi = st.n, ok = true; // unknown count: probe, then binary search (renders are discarded)
    const has = async n => { const c = await st.src.render(n, vw(), vh(), dpr()).catch(() => null); const y = !!c; free(c); return y; };
    flash('Finding the last slide…'); let lo = st.n;
    while (await has(hi * 2) && hi < 100000) { lo = hi * 2; hi = lo; }
    let top = hi * 2; while (top - lo > 1) { const m = (lo + top) >> 1; if (await has(m)) lo = m; else top = m; }
    st.total = lo; go(lo);
  }
  function exit() {
    if (st.closed) return; st.closed = true; show = null; st.gen++;
    Object.values(st.timers).forEach(clearTimeout); clearTimeout(st.hide);
    for (const p of st.cache.values()) p.then(c => { if (c && c.width !== undefined) free(c); }); st.cache.clear();
    free(cv); document.removeEventListener('keydown', onKey, true); document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('webkitfullscreenchange', onFs);
    removeEventListener('resize', onResize); ov.remove();
    if (fsEl() === ov || (fsEl() && st.fs)) { try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document); } catch {} }
    try { st.src.scrollTo?.(st.last); } catch {}
    try { s.container.isConnected && (prevFocus?.isConnected ? prevFocus.focus({ preventScroll: true }) : 0); } catch {}
  }
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const onFs = () => { if (st.fs && !fsEl() && !st.closed) exit(); else if (fsEl() === ov) st.fs = true; };
  const onResize = () => { if (!st.closed) load(st.n).then(c => !st.closed && paint(c instanceof Error ? null : c)); };
  function onKey(e) {
    if (st.closed) return;
    const k = e.key; e.stopImmediatePropagation();
    if (e.ctrlKey || e.metaKey || e.altKey) { if (k === 'F5' || k === 'r' || k === 'R') e.preventDefault(); return; }
    const handled = () => e.preventDefault();
    if (k === 'Escape') { handled(); exit(); return; }
    if (/^[0-9]$/.test(k)) { handled(); if (st.typed.length < 6) st.typed += k; label(); return; }
    if (k === 'Enter' && st.typed) { handled(); const n = +st.typed; st.typed = ''; go(n); return; }
    if (st.typed && k === 'Backspace') { handled(); st.typed = st.typed.slice(0, -1); label(); return; }
    if (st.typed) st.typed = '';
    if (k === 'F5') { handled(); return; }
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Spacebar', 'Enter', 'n', 'N'].includes(k)) { handled(); next(); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'].includes(k)) { handled(); prev(); }
    else if (k === 'Home') { handled(); setCover(''); go(1); }
    else if (k === 'End') { handled(); setCover(''); lastSlide(); }
    else if (k === 'b' || k === 'B' || k === '.') { handled(); setCover(st.cover === 'black' ? '' : 'black'); }
    else if (k === 'w' || k === 'W' || k === ',') { handled(); setCover(st.cover === 'white' ? '' : 'white'); }
    else if (k === 'F11') { /* leave the browser's own full-screen key alone */ }
    else handled();
  }
  // mouse: click = next, right click = previous, wheel, swipe; cursor hides after 2 s
  const showCursor = () => { ov.style.cursor = ''; clearTimeout(st.hide); st.hide = setTimeout(() => { if (!st.closed) ov.style.cursor = 'none'; }, 2000); };
  ov.addEventListener('mousemove', showCursor); showCursor();
  let sx = 0, sy = 0, swiped = false;
  ov.addEventListener('pointerdown', e => { sx = e.clientX; sy = e.clientY; swiped = false; });
  ov.addEventListener('pointerup', e => {
    if (e.button > 0) return; const dx = e.clientX - sx, dy = e.clientY - sy;
    if (e.pointerType !== 'mouse' && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { swiped = true; dx < 0 ? next() : prev(); }
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) { if (st.total && st.n >= st.total && !st.cover && msgEnd()) exit(); else next(); }
  });
  const msgEnd = () => hint.style.opacity === '1' && /End of the slide show/.test(hint.textContent);
  ov.addEventListener('contextmenu', e => { e.preventDefault(); prev(); });
  ov.addEventListener('wheel', e => { e.preventDefault(); const t = Date.now(); if (t - st.wheelAt < 250) return; st.wheelAt = t; e.deltaY > 0 || e.deltaX > 0 ? next() : prev(); }, { passive: false });
  document.addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onFs); document.addEventListener('webkitfullscreenchange', onFs);

  // real full screen if the browser allows it, otherwise the overlay alone plus a friendly hint
  let ok = false;
  try {
    const req = ov.requestFullscreen || ov.webkitRequestFullscreen;
    if (req) { const r = req.call(ov); if (r && r.then) await r; ok = true; }
  } catch { ok = false; }
  if (st.closed) return;
  st.fs = !!fsEl();
  if (!st.fs) flash('Press F11 for full screen', 4500);
  const first = fromCurrent ? Math.max(1, Number(src.current?.()) || 1) : 1;
  st.n = first; await go(first);
  if (!st.total && st.n === first && !st.cache.size) exit();
  ov.focus({ preventScroll: true });
}
function note(t) { try { globalThis.hmpPrint?.note?.(t); } catch {} }

// ---- wiring: F5 key (also inside the PDF reader frame) and the toolbar button ----
function onPageKey(e) {
  if (e.key !== 'F5' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || show) return;
  if (typing(e.target) || document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')) return;
  if (!slideSession()) return; // no presentation open: the browser reloads as usual
  e.preventDefault(); e.stopImmediatePropagation(); start(e.shiftKey);
}
const hooked = new WeakSet();
function poll() {
  const s = slideSession();
  if (s) {
    for (const f of s.container.querySelectorAll('iframe')) { try { const w = f.contentWindow; if (w && !hooked.has(w)) { hooked.add(w); w.addEventListener('keydown', onPageKey, true); } } catch {} }
    const host = document.getElementById('hmp-visual-stage');
    if (!btn || !btn.isConnected) {
      btn = document.createElement('button'); btn.type = 'button'; btn.id = 'hmp-slideshow-btn'; btn.textContent = 'Slide show'; btn.title = 'Start slide show (F5)';
      btn.setAttribute('aria-label', 'Start slide show (F5)');
      btn.style.cssText = 'position:absolute;right:14px;top:6px;z-index:5;padding:4px 12px;font:12px Segoe UI,system-ui,sans-serif;cursor:pointer;border:1px solid #888;border-radius:3px;background:#f4f4f4;color:#111';
      btn.addEventListener('click', e => { e.stopPropagation(); start(e.shiftKey); });
    }
    if (host && btn.parentElement !== host) { if (getComputedStyle(host).position === 'static') host.style.position = 'relative'; host.append(btn); }
    btn.hidden = !!show;
  } else { if (btn) { btn.remove(); btn = null; } const cur = sessionNow(); if (!show && timer && !(cur && cur.container?.isConnected && SLIDE_EXT.test(cur.file?.name || ''))) { clearInterval(timer); timer = 0; } } // no presentation open: stop polling
}
export function installSlideshow() {
  if (!globalThis.__hmpSlideshow) { globalThis.__hmpSlideshow = { start, active: () => !!show }; document.addEventListener('keydown', onPageKey, true); }
  if (!timer) timer = setInterval(poll, 600);
  poll();
}
