// Print for the document / picture / drawing viewers (File > Print..., Ctrl+P). Loaded lazily by the page shim (hmpPrint).
// Everything before the browser print queue is O(1) in the size of the document: the dialog reads page metadata only,
// and only the pages the user selected (at most PRINT_CAP per job) are rendered, one at a time, into a hidden print frame.
export const PRINT_CAP = 100;
const DPI = 150, DPI_BIG = 110, BIG_JOB = 40, MAX_SIDE = 4096, MAX_PIXELS = 9e6;
const FRIENDLY_FAIL = 'Printing could not start. Please allow printing for this page and try again.';
let live = null; // the one open dialog / job (so repeated Ctrl+P never stacks windows)
let opening = false; // true while the first openPrintDialog call waits for hmpPrintNow (a second call must not build another dialog)

// Screen bitmaps have no paper size: scale to fit an A4 sheet (landscape or portrait by shape), keeping the aspect ratio.
const fitPt = (w, h) => { const k = Math.min((w >= h ? 842 : 595) / w, (w >= h ? 595 : 842) / h); return [w * k, h * k]; };
const nextFrame = () => new Promise(r => setTimeout(r, 0));
const toBlob = (canvas, type = 'image/png') => new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('encode')), type));
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v)) || lo));
function pxScale(wPt, hPt, count) {
  let s = (count > BIG_JOB ? DPI_BIG : DPI) / 72;
  s = Math.min(s, MAX_SIDE / Math.max(wPt, hPt), Math.sqrt(MAX_PIXELS / (wPt * hPt)));
  return Math.max(s, 0.25);
}

// ---------- page sources: {name, count|null, current(), pages:{first,last}|null, render(n,{signal,count}) -> {blob,wPt,hPt}} ----------
function pdfSource(container) {
  for (const frame of container.querySelectorAll('iframe')) {
    let app; try { app = frame.contentWindow?.PDFViewerApplication; } catch { continue; }
    const doc = app?.pdfDocument;
    if (!doc) continue;
    return {
      kind: 'pdf', count: doc.numPages, current: () => clampInt(app.pdfViewer?.currentPageNumber ?? 1, 1, doc.numPages),
      async render(n, { count }) {
        const page = await doc.getPage(n);
        try {
          const rotation = ((page.rotate || 0) + (app.pdfViewer?.pagesRotation || 0)) % 360;
          const base = page.getViewport({ scale: 1, rotation });
          const vp = page.getViewport({ scale: pxScale(base.width, base.height, count), rotation });
          const canvas = frame.contentDocument.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height));
          await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: vp, intent: 'print', background: '#ffffff' }).promise;
          const blob = await toBlob(canvas);
          canvas.width = canvas.height = 0;
          return { blob, wPt: base.width, hPt: base.height };
        } finally { page.cleanup?.(); }
      }
    };
  }
  return null;
}
// A viewer may publish its own source: container.hmpPrintSource = {count|null, current(), render(n) -> canvas|{canvas,wPt,hPt}}.
function viewerSource(container) {
  const src = container.hmpPrintSource || container.querySelector('*')?.hmpPrintSource || [...container.querySelectorAll('[data-hmp-print]')].map(e => e.hmpPrintSource).find(Boolean);
  if (!src) return null;
  return {
    kind: 'viewer', count: src.count ?? null, current: () => clampInt(src.current?.() ?? 1, 1, src.count || 1e9),
    async render(n, { signal }) {
      const r = await src.render(n, { signal });
      if (!r) return null;
      const canvas = r.canvas || r, fit = fitPt(canvas.width, canvas.height), wPt = r.wPt || fit[0], hPt = r.hPt || fit[1];
      const blob = await toBlob(canvas); canvas.width = canvas.height = 0;
      return { blob, wPt, hPt };
    }
  };
}
// Elements already on screen (continuous office pages, HWP pages): only these exist, so only these can be printed.
function elementBitmap(el, maxSide = MAX_SIDE) {
  if (el.matches?.('canvas')) {
    const w = el.width, h = el.height, k = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(el, 0, 0, c.width, c.height);
    return Promise.resolve(c);
  }
  return new Promise((resolve, reject) => {
    let url = null, img = el;
    if (el.matches?.('svg')) { url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' })); img = new Image(); img.src = url; }
    const go = () => {
      const w = img.naturalWidth || el.clientWidth || 1, h = img.naturalHeight || el.clientHeight || 1, k = Math.min(1, maxSide / Math.max(w, h));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      try { g.drawImage(img, 0, 0, c.width, c.height); resolve(c); } catch (e) { reject(e); } finally { if (url) URL.revokeObjectURL(url); }
    };
    if (img.complete && img.naturalWidth) go(); else { img.onload = go; img.onerror = () => { if (url) URL.revokeObjectURL(url); reject(new Error('image')); }; }
  });
}
const visual = el => el.querySelector?.('canvas,img,svg') || (el.matches?.('canvas,img,svg') ? el : null);
function liveSource(container) {
  const slots = [...container.querySelectorAll('[data-hmp-page],[data-page]')].map(el => ({ el, n: Number(el.dataset.hmpPage || el.dataset.page), v: visual(el) })).filter(s => s.v && s.n >= 1);
  if (!slots.length) return null;
  slots.sort((a, b) => a.n - b.n);
  const by = new Map(slots.map(s => [s.n, s]));
  const first = slots[0].n, last = slots.at(-1).n;
  return {
    kind: 'live', count: null, pages: { first, last }, available: n => by.has(n),
    current() {
      const host = slots[0].el.parentElement?.parentElement || slots[0].el.parentElement, r = host?.getBoundingClientRect?.();
      const mid = r ? (r.top + r.bottom) / 2 : 0; let best = slots[0], d = Infinity;
      for (const s of slots) { const b = s.el.getBoundingClientRect(), dd = Math.abs((b.top + b.bottom) / 2 - mid); if (dd < d) { d = dd; best = s; } }
      return best.n;
    },
    async render(n) {
      const s = by.get(n); if (!s) return null;
      const c = await elementBitmap(s.v); const blob = await toBlob(c); const [wPt, hPt] = fitPt(c.width, c.height); c.width = c.height = 0;
      return { blob, wPt, hPt };
    }
  };
}
function singleSource(container, file) { // pictures and drawings: the one surface that is showing
  const cands = [...container.querySelectorAll('canvas,img,svg')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 40 && b.height > 40; });
  if (!cands.length) return null;
  cands.sort((a, b) => { const A = a.getBoundingClientRect(), B = b.getBoundingClientRect(); return B.width * B.height - A.width * A.height; });
  const el = cands[0];
  return {
    kind: 'single', count: 1, current: () => 1,
    async render() {
      let c = null;
      // Ordinary pictures: print the picture itself, not the zoomed view of it.
      if (file && file.size < 200 * 1024 * 1024 && /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name)) {
        let url = null;
        try {
          const img = new Image(); url = URL.createObjectURL(file.type ? file : file.slice(0, file.size, /\.svg$/i.test(file.name) ? 'image/svg+xml' : ''));
          img.src = url; await img.decode();
          if (img.naturalWidth * img.naturalHeight <= 120e6) c = await elementBitmap(img);
        } catch { c = null; } finally { if (url) URL.revokeObjectURL(url); }
      }
      if (!c) c = await elementBitmap(el);
      const blob = await toBlob(c), [wPt, hPt] = fitPt(c.width, c.height); c.width = c.height = 0;
      return { blob, wPt, hPt };
    }
  };
}
// Text viewers show a bounded window of blocks; that window is what is printed (as real text, not a picture).
function liveTextSource(container) { // pages shown as text only (e.g. a document whose page layout is unavailable)
  const pages = [...container.querySelectorAll('[data-hmp-page][data-live="true"]')].filter(e => e.textContent.trim());
  if (!pages.length) return null;
  const wrap = document.createElement('div');
  for (const p of pages.slice(0, PRINT_CAP)) { const d = p.cloneNode(true); d.removeAttribute('style'); d.style.breakAfter = 'page'; wrap.append(d); }
  return { kind: 'text', count: 1, current: () => 1, textEl: wrap };
}
function textSource(container) {
  const el = container.querySelector('article') || container.querySelector('[data-hmp-print-text]');
  if (!el || !el.textContent.trim()) return null;
  return { kind: 'text', count: 1, current: () => 1, textEl: el };
}
function resolveSource(container, file) { return pdfSource(container) || viewerSource(container) || liveSource(container) || textSource(container) || liveTextSource(container) || singleSource(container, file); }

// ---------- print frame ----------
const mm = pt => Math.round(pt * 25.4 / 72 * 100) / 100;
function buildFrame(items, textEl) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true'); frame.title = 'Print';
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0', opacity: '0', pointerEvents: 'none' });
  const sizes = new Map(); let css = 'html,body{margin:0;padding:0;background:#fff}';
  if (textEl) {
    css += '@page{size:A4;margin:15mm}body{font:12pt/1.45 system-ui,sans-serif;color:#000;white-space:pre-wrap;overflow-wrap:anywhere}';
    // Rendered Markdown (md-reader.mjs): print the formatted text, not pre-wrapped source.
    if (textEl.classList?.contains('hmpmd-body')) css += 'body{white-space:normal;line-height:1.5}h1,h2,h3,h4,h5,h6{break-after:avoid;line-height:1.25;margin:1em 0 .5em}h1{font-size:2em;border-bottom:1px solid #999}h2{font-size:1.5em;border-bottom:1px solid #bbb}h3{font-size:1.25em}h4,h5,h6{font-size:1em}pre{white-space:pre-wrap;border:1px solid #bbb;padding:8px;break-inside:avoid;font:10pt ui-monospace,monospace}code{font-family:ui-monospace,monospace}blockquote{margin-left:0;padding-left:1em;border-left:3px solid #999;color:#444}table{border-collapse:collapse}th,td{border:1px solid #888;padding:3px 8px}.md-tw{overflow:visible}img{max-width:100%}.hmpmd-body{max-width:none;padding:0}.md-fm{display:none}a{color:#000}';
  } else {
    for (const it of items) { const key = mm(it.wPt) + 'x' + mm(it.hPt); if (!sizes.has(key)) sizes.set(key, { name: 'p' + sizes.size, w: mm(it.wPt), h: mm(it.hPt) }); it.size = sizes.get(key); }
    const first = items[0].size;
    css += `@page{size:${first.w}mm ${first.h}mm;margin:0}`;
    for (const s of sizes.values()) css += `@page ${s.name}{size:${s.w}mm ${s.h}mm;margin:0}.${s.name}{page:${s.name};width:${s.w}mm;height:${s.h}mm}`;
    css += '.pg{display:block;overflow:hidden;break-inside:avoid;position:relative}.pg:not(:last-child){break-after:page}.pg img{display:block;width:100%;height:100%}';
  }
  frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><title>Print</title><style>' + css + '</style></head><body></body></html>';
  return new Promise((resolve, reject) => {
    frame.onload = () => {
      try {
        const doc = frame.contentDocument;
        if (textEl) {
          const copy = textEl.cloneNode(true);
          // Rendered Markdown: about the first 100 pages worth (approximately 1200 top-level blocks) is printed.
          if (copy.classList?.contains('hmpmd-body')) { copy.removeAttribute('style'); while (copy.children.length > 1200) copy.lastElementChild.remove(); }
          doc.body.append(doc.importNode(copy, true)); doc.body.firstChild.removeAttribute?.('style');
        }
        else {
          const waits = [];
          for (const it of items) {
            const div = doc.createElement('div'); div.className = 'pg ' + it.size.name;
            const img = doc.createElement('img'); img.alt = ''; img.src = it.url;
            waits.push(new Promise(r => { img.onload = img.onerror = r; }));
            div.append(img); doc.body.append(div);
          }
          Promise.all(waits).then(() => resolve(frame), reject);
          return;
        }
        resolve(frame);
      } catch (e) { reject(e); }
    };
    document.body.append(frame);
  });
}

// ---------- dialog ----------
function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
export async function openPrintDialog({ container, file, kind } = {}) {
  if (container?.dataset?.hmpPrintLocked) { globalThis.hmpPrint?.note?.('The author of this distribution document has turned printing off. Enter its password (the "Enter password" button) to print it.'); return; } // password/gate.mjs: HWP distribution document with the print lock
  if (live) { try { live.dialog.isConnected && !live.dialog.open && live.dialog.showModal(); live.dialog.querySelector('button')?.focus(); } catch {} return; }
  // A viewer that prints its own page (the HTML viewer) prints it directly; when it cannot, the dialog below explains.
  if (opening) return; // the first call is already starting the dialog and will show it
  if (container?.hmpPrintNow) {
    opening = true;
    let direct = false;
    try { direct = await container.hmpPrintNow().catch(() => false); } finally { opening = false; }
    if (direct) return;
  }
  if (live) return; // a dialog opened while we waited: show only one
  const note = msg => { const n = document.getElementById('file-status'); if (n) n.textContent = msg; };
  const src = container?.isConnected ? resolveSource(container, file) : null;
  const st = { aborted: false, urls: [], frame: null, busy: false, timer: 0, nextFrom: 0, doneNext: null };
  const dialog = el('dialog'); dialog.id = 'dlg-print'; dialog.setAttribute('aria-labelledby', 'print-title');
  const close = el('button', { type: 'button', textContent: '×' }); close.setAttribute('aria-label', 'Close'); close.dataset.close = '';
  dialog.append(el('div', { className: 'caption' }, el('span', { id: 'print-title', textContent: 'Print' }), close));
  const body = el('div', { className: 'dialogbody' }); body.style.minWidth = 'min(380px,calc(100vw - 40px))'; dialog.append(body);
  live = { dialog, st };
  const msg = el('p', { role: 'status' }); msg.style.cssText = 'margin:8px 0;min-height:1.3em';
  const bar = el('progress'); bar.style.width = '100%'; const showBar = on => { bar.hidden = !on; bar.style.display = on ? 'block' : 'none'; }; showBar(false);
  const go = el('button', { type: 'button', textContent: 'Print' }), nextBtn = el('button', { type: 'button', textContent: 'Print next pages', hidden: true }), cancel = el('button', { type: 'button', textContent: 'Cancel' });
  const actions = el('div', { className: 'tool-actions' }, go, nextBtn, cancel);

  function freeJob() {
    clearTimeout(st.timer); st.timer = 0;
    for (const u of st.urls) URL.revokeObjectURL(u);
    st.urls = [];
    if (st.frame) { try { for (const im of st.frame.contentDocument.images) im.removeAttribute('src'); } catch {} st.frame.srcdoc = ''; st.frame.remove(); st.frame = null; } // drop decoded bitmaps now
    removeEventListener('afterprint', st.after);
  }
  function destroy() {
    st.aborted = true; freeJob();
    if (live?.dialog === dialog) live = null;
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  close.onclick = destroy;
  dialog.addEventListener('cancel', e => { e.preventDefault(); destroy(); }); // Escape
  cancel.onclick = () => { if (st.busy) { st.aborted = true; freeJob(); idle('Printing was cancelled.'); } else destroy(); };
  function idle(text) { st.busy = false; showBar(false); go.disabled = false; nextBtn.disabled = false; msg.textContent = text || ''; }

  if (!src) {
    body.append(el('p', { textContent: 'Nothing is ready to print yet. Wait until the document has finished showing, then try again.' }), el('div', { className: 'tool-actions' }, cancel));
    cancel.textContent = 'OK';
    document.body.append(dialog); dialog.showModal(); return;
  }
  const title = el('p'); title.style.cssText = 'margin:0 0 8px;overflow-wrap:anywhere;max-width:420px';
  const known = src.count != null;
  const total = src.count, cur = src.current();
  const loaded = src.pages;
  title.textContent = (file?.name ? file.name + ' · ' : '') + (known ? (total === 1 ? '1 page' : total.toLocaleString('en-US') + ' pages') : loaded ? `pages ${loaded.first}–${loaded.last} are ready` : 'page count is worked out while printing');
  const mkRadio = (v, checked) => { const r = el('input', { type: 'radio', name: 'print-mode', value: v, checked }); return r; };
  const rCur = mkRadio('current', true), rRange = mkRadio('range', false), rAll = mkRadio('all', false);
  const num = (v, label) => { const i = el('input', { type: 'number', value: String(v) }); i.min = '1'; i.setAttribute('aria-label', label); i.style.width = '82px'; return i; };
  const from = num(cur, 'First page'), to = num(cur, 'Last page');
  if (known) { from.max = to.max = String(total); }
  const row = (...k) => { const d = el('div', { className: 'settingrow' }, ...k); return d; };
  const lab = (...k) => el('label', {}, ...k);
  const isText = src.kind === 'text', isSingle = src.kind === 'single';
  const hint = el('p'); hint.style.cssText = 'margin:6px 0;color:#444;max-width:420px';
  if (isText) { body.append(title, el('p', { textContent: 'This prints the part of the text that is showing now.' })); }
  else if (isSingle) { body.append(title, el('p', { textContent: 'This prints the picture or drawing as it is showing now.' })); }
  else {
    const allLabel = known ? `All pages (${total.toLocaleString('en-US')})` : loaded ? `All ready pages (${loaded.first}–${loaded.last})` : 'All pages (to the end)';
    body.append(title, row(lab(rCur, ` Current page (${cur})`)), row(lab(rRange, ' Pages '), from, el('span', { textContent: 'to' }), to), row(lab(rAll, ' ' + allLabel)));
    hint.textContent = `Only the pages you choose are prepared. Up to ${PRINT_CAP} pages are printed at a time` + (known && total > PRINT_CAP ? '; for more, use "Print next pages" afterwards.' : '.');
    if (loaded) hint.textContent = 'This kind of document can print the pages that are loaded on screen. Scroll to load other pages first.';
    body.append(hint);
    for (const i of [from, to]) i.addEventListener('focus', () => { rRange.checked = true; });
    for (const i of [from, to]) i.addEventListener('input', () => { rRange.checked = true; });
  }
  body.append(bar, msg, actions);
  document.body.append(dialog);

  async function run(a, b, isBatch) {
    if (st.busy) return;
    st.busy = true; st.aborted = false; go.disabled = true; nextBtn.disabled = true; nextBtn.hidden = true; showBar(true); bar.removeAttribute('value');
    const items = []; let textEl = null;
    try {
      if (isText) { textEl = src.textEl; }
      else {
        const n = b - a + 1; bar.max = n; bar.value = 0;
        for (let p = a; p <= b; p++) {
          if (st.aborted) return;
          msg.textContent = `Preparing page ${p - a + 1} of ${n}…`;
          await nextFrame();
          const r = await src.render(p, { count: n });
          if (st.aborted) return;
          if (!r) { if (items.length) { st.nextFrom = 0; break; } throw new Error('page ' + p + ' unavailable'); } // end of an open-ended document
          const url = URL.createObjectURL(r.blob); st.urls.push(url);
          items.push({ url, wPt: r.wPt, hPt: r.hPt }); bar.value = p - a + 1;
        }
      }
      msg.textContent = 'Opening the print window…';
      const frame = await buildFrame(items, textEl);
      if (st.aborted) { frame.remove(); return; }
      st.frame = frame; frame.contentWindow.focus();
      st.doneNext = isBatch ? isBatch : null;
      const finished = () => {
        if (!st.frame) return;
        freeJob();
        if (!live || live.dialog !== dialog) return;
        const nf = st.nextFrom;
        if (nf) { idle(`Pages ${a}–${b} sent to print.`); nextBtn.textContent = `Print next ${Math.min(PRINT_CAP, st.nextTo - nf + 1)} pages (${nf}–${Math.min(st.nextTo, nf + PRINT_CAP - 1)})`; nextBtn.hidden = false; nextBtn.onclick = () => launch(nf, st.nextTo, true); cancel.textContent = 'Close'; }
        else destroy();
      };
      st.after = finished; addEventListener('afterprint', finished); frame.contentWindow.addEventListener('afterprint', finished);
      st.timer = setTimeout(finished, 30 * 60 * 1000);
      showBar(false); msg.textContent = 'Print window is open.';
      await nextFrame();
      (globalThis.hmpPrint?.printFrame || (w => w.print()))(frame.contentWindow);
    } catch (e) {
      console.warn('[HMP] print failed', e);
      freeJob(); if (live?.dialog === dialog) idle(FRIENDLY_FAIL);
    }
  }
  function launch(a, b, isBatch) {
    if (st.busy) return;
    const end = Math.min(b, a + PRINT_CAP - 1);
    st.nextFrom = end < b ? end + 1 : 0; st.nextTo = b;
    run(a, end, isBatch);
  }
  go.onclick = () => {
    if (isText || isSingle) { st.nextFrom = 0; return run(1, 1, false); }
    const hi = known ? total : (loaded ? loaded.last : 1e9), lo = loaded ? loaded.first : 1;
    let a, b;
    if (rCur.checked) a = b = cur;
    else if (rAll.checked) { a = lo; b = hi; }
    else { a = Number(from.value); b = Number(to.value); }
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < lo || b < lo || (known && (a > total || b > total)) || (loaded && (a > hi || b > hi))) {
      msg.textContent = known ? `Please enter page numbers from 1 to ${total.toLocaleString('en-US')}.` : loaded ? `Only pages ${lo}–${hi} are ready. Scroll to load other pages, then try again.` : 'Please enter valid page numbers.'; return;
    }
    if (b < a) [a, b] = [b, a];
    if (loaded) { for (let p = a; p <= b; p++) if (!src.available(p)) { msg.textContent = `Page ${p} is not loaded yet. Scroll to it first, or pick pages ${lo}–${hi}.`; return; } }
    launch(a, b, false);
  };
  dialog.showModal();
  go.focus();
  const key = e => { if (e.key === 'Enter' && e.target?.tagName === 'INPUT' && e.target.type === 'number') { e.preventDefault(); go.click(); } };
  dialog.addEventListener('keydown', key);
  globalThis.hmpPrintState = () => ({ open: !!live, busy: st.busy, urls: st.urls.length, frame: !!st.frame });
}
export const printState = () => ({ open: !!live, urls: live?.st.urls.length ?? 0, frame: !!live?.st.frame });
