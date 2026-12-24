// HMP drawing renderer: viewer for OpenDocument drawings (odg, otg, fodg).
// One canvas per visible page, continuous vertical scroll, zoom (fit width, Ctrl+wheel, pinch), selectable text layer.
// Parsing and painting run in workers and are streamed, so a huge drawing opens at its first page quickly.
const W_URL = new URL('./odg-worker.mjs?v=57dadd74', import.meta.url), IW_URL = new URL('./odg-index-worker.mjs?v=da474a79', import.meta.url);
const GAP = 12, MAX_LIVE = 5, PIX_BUDGET = 8e6;
let cssDone = false;
function addCss() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmpOdg{display:flex;flex-direction:column;height:100%;width:100%;min-height:0;background:#d9dce0;color:#222;font:13px system-ui,sans-serif}'
    + '.hmpOdg .bar{flex:none;display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:5px 8px;background:#f3f4f6;border-bottom:1px solid #c5c9ce}'
    + '.hmpOdg .bar button{min-width:30px;height:28px;border:1px solid #aab0b7;background:#fff;border-radius:4px;cursor:pointer;font:inherit;color:#222}'
    + '.hmpOdg .bar button:disabled{opacity:.45;cursor:default}.hmpOdg .bar input{width:54px;height:26px;border:1px solid #aab0b7;border-radius:4px;text-align:center;font:inherit}'
    + '.hmpOdg .bar .sp{flex:1}.hmpOdg .bar .st{color:#444;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}'
    + '.hmpOdg .scr{position:relative;flex:1;min-height:0;overflow:auto;touch-action:pan-x pan-y}'
    + '.hmpOdg .col{position:relative;margin:0 auto}'
    + '.hmpOdg .pg{position:absolute;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.35);overflow:hidden}'
    + '.hmpOdg .pg canvas{position:absolute;display:block}'
    + '.hmpOdg .pg .lab{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;align-items:center;justify-content:center;color:#889;pointer-events:none}'
    + '.hmpOdg .pg .prog{position:absolute;left:8px;top:8px;background:rgba(255,255,255,.92);border:1px solid #bbb;border-radius:12px;padding:2px 9px;color:#333;font-size:12px;z-index:5;pointer-events:none}'
    + '.hmpOdg .tl{position:absolute;left:0;top:0;transform-origin:0 0;z-index:2;line-height:1}'
    + '.hmpOdg .tl span,.hmpOdg .tl a{position:absolute;color:transparent;white-space:pre;cursor:text;transform-origin:0 0;user-select:text;-moz-user-select:text;-webkit-user-select:text;text-decoration:none}'
    + '.hmpOdg .tl a{cursor:pointer}.hmpOdg .tl ::selection{background:rgba(0,90,200,.35);color:transparent}'
    + '.hmpOdg .lk{position:absolute;z-index:1;display:block}'
    + '.hmpOdg .note{margin:48px auto;max-width:520px;padding:18px 22px;background:#fff;border:1px solid #c5c9ce;border-radius:8px;text-align:center;font-size:15px;line-height:1.5}'
    + '@media print{.hmpOdg .tl{display:none!important}}';
  document.head.append(s);
}
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
export async function mountOdg(file, container, opts = {}) {
  const signal = opts.signal; signal?.throwIfAborted();
  addCss();
  const root = el('section', 'hmpOdg'); root.dataset.hmpOdg = '';
  const bar = el('div', 'bar'), scr = el('div', 'scr'), col = el('div', 'col');
  const bPrev = el('button', '', '◀'), bNext = el('button', '', '▶'), inp = el('input'), cnt = el('span', 'cnt', '');
  const bOut = el('button', '', '−'), zl = el('span', 'zl', ''), bIn = el('button', '', '+'), bFit = el('button', '', 'Fit width'), sp = el('span', 'sp'), st = el('span', 'st', 'Opening drawing…');
  inp.type = 'text'; inp.inputMode = 'numeric'; inp.value = '1'; inp.setAttribute('aria-label', 'Page number');
  bPrev.title = 'Previous page'; bNext.title = 'Next page'; bOut.title = 'Zoom out'; bIn.title = 'Zoom in'; bFit.title = 'Fit the page to the window width';
  for (const b of [bPrev, bNext, bOut, bIn, bFit]) b.type = 'button';
  bar.append(bPrev, inp, cnt, bNext, bOut, zl, bIn, bFit, sp, st);
  scr.append(col); root.append(bar, scr); container.append(root);
  const dpr = () => Math.min(2, globalThis.devicePixelRatio || 1);
  let closed = false, opened = false, z = 1, fit = true, defW = 794, defH = 1123;
  let offs = [], indexDone = false, count = 0, current = 1, scrollFrame = 0, resizeTimer = 0;
  const dims = new Map(); // n -> [w,h] page sizes that differ from the default
  const live = new Map(); // n -> slot
  const infoAsked = new Set();
  let jobSeq = 0;
  const worker = new Worker(W_URL, { type: 'module' });
  let iworker = null;
  const note = (msg) => { col.replaceChildren(); const n = el('div', 'note', msg); col.style.height = 'auto'; col.style.width = 'auto'; col.append(n); st.textContent = ''; };
  const fail = (msg) => { note(msg); try { container.dispatchEvent(new CustomEvent('hmp-viewer-failed', { detail: msg })); } catch {} };
  const dimOf = (n) => dims.get(n) || [defW, defH];
  // vertical offset of page n (1-based) in the column, in CSS px
  const sortedDims = () => [...dims.keys()].sort((a, b) => a - b);
  let sd = [];
  const top = (n) => { let t = GAP + (n - 1) * (defH * z + GAP); for (const k of sd) { if (k >= n) break; t += (dims.get(k)[1] - defH) * z; } return t; };
  const colW = () => { let m = defW; for (const d of dims.values()) if (d[0] > m) m = d[0]; return m * z; };
  const totalH = () => top(count + 1);
  function pageAt(y) { // binary search the page whose top <= y
    let lo = 1, hi = Math.max(1, count);
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (top(m) <= y) lo = m; else hi = m - 1; }
    return lo;
  }
  function layoutCol() {
    sd = sortedDims();
    col.style.width = colW() + 'px'; col.style.height = totalH() + 'px';
  }
  function updateLabels() {
    cnt.textContent = '/ ' + count + (indexDone ? '' : '+');
    zl.textContent = Math.round(z * 100) + '%';
    bPrev.disabled = current <= 1; bNext.disabled = current >= count;
    if (document.activeElement !== inp) inp.value = String(current);
  }
  function fitZoom() { const w = Math.max(100, scr.clientWidth - 24); return Math.max(0.02, Math.min(8, w / Math.max(1, defW))); }
  // ---- slots
  function makeSlot(n) {
    const pg = el('div', 'pg'); pg.dataset.hmpPage = String(n);
    const lab = el('div', 'lab', 'Page ' + n); pg.append(lab);
    const canvas = document.createElement('canvas'); canvas.style.display = 'none'; pg.append(canvas);
    const s = { n, pg, canvas, lab, ctx: null, job: 0, win: null, S: 0, tl: null, links: [], prog: null, rendered: null, wantKey: '' };
    col.append(pg); return s;
  }
  function place(s) {
    const [w, h] = dimOf(s.n);
    s.pg.dataset.hmpPxW = String(w); s.pg.dataset.hmpPxH = String(h); // page size in CSS px at 96 dpi (picture placing reads it, doc-picture-dom.mjs)
    const x = Math.max(0, (colW() - w * z) / 2);
    Object.assign(s.pg.style, { left: x + 'px', top: top(s.n) + 'px', width: w * z + 'px', height: h * z + 'px' });
    if (s.win) Object.assign(s.canvas.style, { left: s.win.x * z + 'px', top: s.win.y * z + 'px', width: s.win.w * z + 'px', height: s.win.h * z + 'px' });
    if (s.tl) s.tl.style.transform = `scale(${z})`;
    for (const a of s.links) { const q = a.dataset.px.split(',').map(Number); Object.assign(a.style, { left: q[0] * z + 'px', top: q[1] * z + 'px', width: q[2] * z + 'px', height: q[3] * z + 'px' }); }
  }
  function release(s) {
    if (s.job) { worker.postMessage({ type: 'cancel', id: s.job }); s.job = 0; }
    s.tl?.remove(); s.links.forEach(a => a.remove()); s.canvas.width = 1; s.canvas.height = 1; s.pg.remove(); live.delete(s.n);
  }
  function viewportPage(s) { // visible rectangle in page space
    const [w, h] = dimOf(s.n);
    const t = top(s.n), vt = (scr.scrollTop - t) / z, vb = (scr.scrollTop + scr.clientHeight - t) / z;
    const l = Math.max(0, (colW() - w * z) / 2), vl = (scr.scrollLeft - l) / z, vr = (scr.scrollLeft + scr.clientWidth - l) / z;
    return { x: vl, y: vt, x2: vr, y2: vb, w, h };
  }
  function windowFor(s) {
    const [w, h] = dimOf(s.n); const d = dpr();
    let S = z * d;
    if (w * h * S * S <= PIX_BUDGET) return { win: { x: 0, y: 0, w, h }, S };
    const v = viewportPage(s); const mx = (v.x2 - v.x) * 0.3, my = (v.y2 - v.y) * 0.3;
    let x0 = Math.max(0, v.x - mx), y0 = Math.max(0, v.y - my), x1 = Math.min(w, v.x2 + mx), y1 = Math.min(h, v.y2 + my);
    if (x1 <= x0) { x0 = 0; x1 = Math.min(w, 100); } if (y1 <= y0) { y0 = 0; y1 = Math.min(h, 100); }
    const ww = x1 - x0, wh = y1 - y0;
    if (ww * wh * S * S > PIX_BUDGET) S = Math.sqrt(PIX_BUDGET / (ww * wh));
    return { win: { x: x0, y: y0, w: ww, h: wh }, S };
  }
  function needsRender(s) {
    const [w, h] = dimOf(s.n);
    const key = s.wantKey;
    if (!s.rendered) return true;
    if (s.rendered.key !== key) return true;
    if (s.rendered.full) return false;
    const v = viewportPage(s), r = s.rendered.win;
    return v.x < r.x - 1 || v.y < r.y - 1 || v.x2 > r.x + r.w + 1 || v.y2 > r.y + r.h + 1;
  }
  function request(s) {
    const [w, h] = dimOf(s.n);
    if (s.n > offs.length) return;
    if (s.job) worker.postMessage({ type: 'cancel', id: s.job });
    const { win, S } = windowFor(s);
    const id = ++jobSeq; s.job = id; s.win = win;
    s.pending = { key: s.wantKey, win, S, full: win.w >= w && win.h >= h };
    const end = s.n < offs.length ? offs[s.n] : 0;
    if (!s.prog) { s.prog = el('div', 'prog', 'Drawing 0%…'); s.pg.append(s.prog); }
    worker.postMessage({ type: 'render', id, n: s.n, offset: offs[s.n - 1], end, S, win, pageCount: indexDone ? count : Math.max(count, s.n) });
  }
  function sync() {
    if (closed || !opened) return;
    const t = scr.scrollTop, b = t + scr.clientHeight;
    const first = pageAt(Math.max(0, t - scr.clientHeight * 0.6)), last = pageAt(b + scr.clientHeight * 0.6);
    const mid = pageAt((t + b) / 2);
    if (mid !== current) { current = mid; updateLabels(); }
    const wanted = [];
    for (let n = first; n <= Math.min(last, count); n++) wanted.push(n);
    wanted.sort((a, b2) => Math.abs(a - current) - Math.abs(b2 - current));
    const keep = new Set(wanted.slice(0, MAX_LIVE));
    for (const [n, s] of [...live]) if (!keep.has(n)) release(s);
    for (const n of keep) {
      let s = live.get(n);
      if (!s) { s = makeSlot(n); live.set(n, s); }
      s.wantKey = z.toFixed(4) + '|' + dpr();
      place(s);
      if (!infoAsked.has(n) && offs[n - 1] !== undefined && !dims.has(n)) { infoAsked.add(n); worker.postMessage({ type: 'info', n, offset: offs[n - 1] }); }
      if (!s.job) { if (needsRender(s)) request(s); } else if (s.pending && s.pending.key !== s.wantKey) request(s);
    }
  }
  const schedule = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; sync(); }); };
  function setZoom(nz, anchor) {
    nz = Math.max(0.03, Math.min(8, nz)); if (Math.abs(nz - z) < 1e-6) return;
    const ay = anchor ? anchor.y : scr.clientHeight / 2, ax = anchor ? anchor.x : scr.clientWidth / 2;
    const docY = (scr.scrollTop + ay) / z, docX = (scr.scrollLeft + ax) / z;
    const pg = current, pgOff = (scr.scrollTop + ay - top(pg)) / z;
    z = nz; layoutCol();
    scr.scrollTop = top(pg) + pgOff * z - ay; scr.scrollLeft = docX * z - ax;
    for (const s of live.values()) { place(s); s.wantKey = z.toFixed(4) + '|' + dpr(); }
    updateLabels(); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { for (const s of live.values()) if (needsRender(s)) request(s); }, 140);
    schedule();
  }
  // ---- worker messages
  worker.onmessage = ({ data: m }) => {
    if (closed) { try { m.bitmap?.close?.(); } catch {} return; }
    switch (m.type) {
      case 'opened': {
        if (m.encrypted) { note('This drawing is password protected.'); return; }
        if (m.error) { fail('This drawing could not be read. The file may be damaged or is not an OpenDocument drawing.'); return; }
        if (!m.pages) { note('No pages could be found in this drawing. The file may be empty or damaged.'); return; }
        opened = true; offs = [m.first]; count = 1; st.textContent = ''; startIndex();
        layoutCol(); updateLabels(); sync(); break;
      }
      case 'geom': {
        if (m.error) return;
        const first = m.n === 1 && !dimsFirst;
        if (first) { dimsFirst = true; defW = m.w; defH = m.h; if (fit) z = fitZoom(); layoutCol(); for (const s of live.values()) { place(s); s.wantKey = z.toFixed(4) + '|' + dpr(); } updateLabels(); schedule(); return; }
        if (Math.abs(m.w - defW) > 0.5 || Math.abs(m.h - defH) > 0.5) { const keepTop = scr.scrollTop - top(current); dims.set(m.n, [m.w, m.h]); layoutCol(); for (const s of live.values()) place(s); scr.scrollTop = top(current) + keepTop; }
        break;
      }
      case 'frame': {
        const job = printJobs.get(m.id);
        if (job) { if (m.done || m.error) { printJobs.delete(m.id); job(m); } else { try { m.bitmap?.close?.(); } catch {} } break; }
        onFrame(m); break;
      }
      case 'decode': decodeForWorker(m); break;
    }
  };
  let dimsFirst = false;
  worker.onerror = () => { if (!opened && !closed) fail('This drawing could not be opened in this browser.'); };
  function onFrame(m) {
    let s = null; for (const x of live.values()) if (x.job === m.id) { s = x; break; }
    if (!s) { try { m.bitmap?.close?.(); } catch {} return; }
    if (m.error) { s.job = 0; s.prog?.remove(); s.prog = null; s.lab.textContent = 'This page could not be drawn.'; return; }
    const cv = s.canvas;
    if (!s.ctx) s.ctx = cv.getContext('bitmaprenderer');
    cv.style.display = 'block'; s.lab.style.display = 'none'; root.dataset.odgFirst ||= '1';
    try { s.ctx.transferFromImageBitmap(m.bitmap); } catch { try { cv.width = m.bitmap.width; cv.height = m.bitmap.height; cv.getContext('2d').drawImage(m.bitmap, 0, 0); } catch {} }
    s.win = s.pending.win; place(s);
    if (!m.done) { if (s.prog) s.prog.textContent = 'Drawing ' + Math.round((m.progress || 0) * 100) + '%…'; if (s.n === current) st.textContent = 'Drawing ' + Math.round((m.progress || 0) * 100) + '%…'; return; }
    s.job = 0; s.prog?.remove(); s.prog = null; s.rendered = s.pending;
    if (m.w && (Math.abs(m.w - dimOf(s.n)[0]) > 0.5 || Math.abs(m.h - dimOf(s.n)[1]) > 0.5) && s.n !== 1) { dims.set(s.n, [m.w, m.h]); layoutCol(); place(s); }
    buildText(s, m);
    if (s.n === current) { const msg = []; if (m.damaged) msg.push('This page looks damaged; the part that could be read is shown.'); if (m.warn?.length) msg.push(m.warn[0]); st.textContent = msg.join(' '); }
    s.info = { shapes: m.shapes, ms: m.ms, damaged: m.damaged };
    root.dataset.odgRendered = String((+root.dataset.odgRendered || 0) + 1);
    if (needsRender(s)) request(s);
  }
  let mctx = null;
  function buildText(s, m) {
    s.tl?.remove(); s.links.forEach(a => a.remove()); s.tl = null; s.links = [];
    const runs = m.runs || [];
    if (runs.length) {
      const tl = el('div', 'tl'); tl.style.cssText = `width:${dimOf(s.n)[0]}px;height:${dimOf(s.n)[1]}px;transform:scale(${z})`;
      mctx ??= document.createElement('canvas').getContext('2d');
      const frag = document.createDocumentFragment();
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i], nx = runs[i + 1];
        const a = r.href ? document.createElement('a') : document.createElement('span');
        if (r.href) { a.href = r.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        const same = nx && Math.abs(nx.y - r.y) < r.fs * 0.5 && !r.rot;
        a.textContent = r.t + (!nx || !same ? '\n' : (nx.x > r.x + r.w + r.fs * 0.15 ? ' ' : ''));
        mctx.font = `${r.b ? 'bold ' : ''}${r.i ? 'italic ' : ''}${r.fs}px ${r.font}`;
        const mw = mctx.measureText(r.t).width, sx = mw > 0 && r.w > 0 ? Math.max(0.3, Math.min(3, r.w / mw)) : 1;
        a.style.cssText = `left:${r.x}px;top:${r.y - r.fs * 0.85}px;font:${r.b ? 'bold ' : ''}${r.i ? 'italic ' : ''}${r.fs}px ${r.font};line-height:1;transform:rotate(${r.rot}rad) scaleX(${sx})`;
        frag.append(a);
      }
      tl.append(frag); s.pg.append(tl); s.tl = tl;
    }
    for (const L of m.links || []) {
      if (!/^(https?:|mailto:)/i.test(L.href)) continue;
      const a = el('a', 'lk'); a.href = L.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.style.cssText = `left:${L.p[0] * z}px;top:${L.p[1] * z}px;width:${L.p[2] * z}px;height:${L.p[3] * z}px`; a.dataset.px = L.p.join(',');
      s.pg.append(a); s.links.push(a);
    }
  }
  async function decodeForWorker(m) {
    let bitmap = null;
    try {
      if (m.kind === 'svg') {
        const url = URL.createObjectURL(new Blob([m.bytes], { type: 'image/svg+xml' }));
        try {
          const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode();
          let w = img.naturalWidth || 300, h = img.naturalHeight || 150; const k = Math.min(4, Math.max(1, (m.hint || 800) / Math.max(w, h)));
          w = Math.min(4096, Math.max(1, Math.round(w * k))); h = Math.min(4096, Math.max(1, Math.round(h * k)));
          const c = new OffscreenCanvas(w, h); c.getContext('2d').drawImage(img, 0, 0, w, h); bitmap = await createImageBitmap(c);
        } finally { URL.revokeObjectURL(url); }
      } else {
        const { renderMetafile } = await import('../office-region/emf-render.mjs?v=c4d20225');
        const r = await renderMetafile(new Uint8Array(m.bytes), { width: Math.min(2048, m.hint || 800) });
        bitmap = await createImageBitmap(r.canvas); r.canvas.width = r.canvas.height = 1;
      }
    } catch { bitmap = null; }
    if (closed) { bitmap?.close?.(); return; }
    worker.postMessage({ type: 'decoded', rid: m.rid, bitmap }, bitmap ? [bitmap] : []);
  }
  function startIndex() {
    try {
      iworker = new Worker(IW_URL, { type: 'module' });
      iworker.onmessage = ({ data: m }) => {
        if (closed) return;
        if (m.type === 'pages') {
          const a = m.offs; let i = 0;
          if (offs.length && a.length && a[0] === offs[0]) i = 1; // first page is already known
          for (; i < a.length; i++) offs.push(a[i]);
          if (offs.length > count) { count = offs.length; layoutCol(); updateLabels(); schedule(); }
        } else if (m.type === 'done') {
          indexDone = true; layoutCol(); updateLabels(); iworker.terminate(); iworker = null;
          root.dataset.odgPages = String(count);
        }
      };
      iworker.onerror = () => { indexDone = true; updateLabels(); };
      iworker.postMessage({ type: 'scan', file });
    } catch { indexDone = true; }
  }
  // ---- interactions
  scr.addEventListener('scroll', schedule, { passive: true });
  scr.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); fit = false; const r = scr.getBoundingClientRect(); setZoom(z * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), { x: e.clientX - r.left, y: e.clientY - r.top }); }, { passive: false });
  const ptr = new Map(); let pinch0 = 0, z0 = 1;
  scr.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; ptr.set(e.pointerId, e); if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); z0 = z; } });
  scr.addEventListener('pointermove', (e) => { if (!ptr.has(e.pointerId)) return; ptr.set(e.pointerId, e); if (ptr.size === 2 && pinch0 > 0) { const [a, b] = [...ptr.values()]; const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); fit = false; const r = scr.getBoundingClientRect(); setZoom(z0 * d / pinch0, { x: (a.clientX + b.clientX) / 2 - r.left, y: (a.clientY + b.clientY) / 2 - r.top }); } });
  const up = (e) => { ptr.delete(e.pointerId); if (ptr.size < 2) pinch0 = 0; };
  scr.addEventListener('pointerup', up); scr.addEventListener('pointercancel', up);
  bIn.onclick = () => { fit = false; setZoom(z * 1.25); }; bOut.onclick = () => { fit = false; setZoom(z / 1.25); };
  bFit.onclick = () => { fit = true; setZoom(fitZoom()); };
  const go = (n) => { n = Math.max(1, Math.min(count, n | 0)); scr.scrollTop = top(n) - 6; current = n; updateLabels(); schedule(); };
  bPrev.onclick = () => go(current - 1); bNext.onclick = () => go(current + 1);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const n = parseInt(inp.value, 10); if (n > 0) go(n); inp.blur(); } e.stopPropagation(); });
  inp.addEventListener('focus', () => inp.select());
  const ro = new ResizeObserver(() => { if (fit && opened) { z = fitZoom(); layoutCol(); for (const s of live.values()) { place(s); s.wantKey = z.toFixed(4) + '|' + dpr(); } clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { for (const s of live.values()) if (needsRender(s)) request(s); }, 140); updateLabels(); } schedule(); });
  ro.observe(scr);
  // ---- print / save source
  // Print renders wait by request id, so concurrent renders cannot clobber each other; closing the viewer settles them with null.
  const printJobs = new Map();
  root.hmpPrintSource = {
    count: null,
    current: () => current,
    async render(n, scaleOverride) {
      if (!opened || n < 1 || n > Math.max(count, 1) || offs[n - 1] === undefined) return null;
      const [w, h] = dimOf(n); const S = scaleOverride || Math.min(2, Math.sqrt(12e6 / (w * h)));
      const id = ++jobSeq + 1e6;
      if (closed) return null;
      const frame = await new Promise((res) => {
        printJobs.set(id, res);
        worker.postMessage({ type: 'render', id, n, offset: offs[n - 1], end: offs[n] || 0, S, win: { x: 0, y: 0, w, h }, pageCount: count });
      });
      if (!frame?.bitmap) return null;
      if (closed) { frame.bitmap.close?.(); return null; }
      const c = document.createElement('canvas'); c.width = frame.bitmap.width; c.height = frame.bitmap.height;
      c.getContext('2d').drawImage(frame.bitmap, 0, 0); frame.bitmap.close?.();
      return { canvas: c, wPt: w * 0.75, hPt: h * 0.75 };
    }
  };
  root.hmpOdg = { get pages() { return count; }, get zoom() { return z; }, live, setZoom: (v) => { fit = false; setZoom(v); }, go, get offs() { return offs; }, get indexDone() { return indexDone; } };
  const cleanup = () => {
    if (closed) return; closed = true; signal?.removeEventListener('abort', cleanup);
    for (const res of printJobs.values()) res(null); printJobs.clear();
    clearTimeout(resizeTimer); cancelAnimationFrame(scrollFrame); ro.disconnect();
    for (const s of [...live.values()]) release(s);
    try { worker.terminate(); } catch {} try { iworker?.terminate(); } catch {}
    root.remove();
  };
  signal?.addEventListener('abort', cleanup, { once: true });
  worker.postMessage({ type: 'open', file });
  return cleanup;
}
