// PDF import (checklist 217). Opening a PDF (File > Open, drag and drop, Paste from file, Open as layers) shows the pages and asks:
// - Open: "This page", "Every page as a layer" or "Pages from–to as layers" (page 1 at the bottom, layers named 'Page N').
// - Resolution: 72, 150 or 300 dpi, or a custom one (the picture keeps it as its resolution).
// - Background: white (as the paper looks) or transparent.
// Page thumbnails (and a page number field for long files) choose the page. A password-protected PDF asks for its password with
// HMP's password dialog. A page too big for one picture opens as a smaller copy after asking (Very big picture); many pages open
// only while they fit the device's memory, with a note saying which ones opened. Pages are drawn by HMP's PDF.js (pdf-render.mjs).
let seq = 0;
const THUMBS = 48;                       // thumbnails shown at once; long files move this window with the page field
const FIRST_SIZES = 100;                 // page sizes read before the window opens (the rest when they are needed)
const clampDpi = v => Math.min(2400, Math.max(10, Math.round(+v || 150)));

async function askPassword(o) { const m = await import('../../../password-prompt.mjs?v=5019913a'); return m.askPassword(o); }

// The window: thumbnails, which pages, resolution and background. Resolves with the choice, or null for Cancel.
async function chooseDialog(paint, R, doc, sizes, fileName, limits) {
  const { h } = paint.ui, s = paint.settings, id = ++seq, N = doc.numPages;
  const mode0 = N > 1 ? s.get('mode', 'page') : 'page', dpiSel0 = s.get('dpi', 150), custom0 = clampDpi(s.get('customDpi', 200));
  let page = 1, closed = false;
  const radio = (value, label, on) => { const i = h('input', { type: 'radio', name: 'pdfi-mode-' + id, value, 'aria-label': label }); i.checked = !!on; return i; };
  const numIn = (label, value, width = '64px') => h('input', { type: 'number', min: 1, max: N, step: 1, value: String(value), class: 'pt-num', 'aria-label': label, style: { width } });
  const row = (...k) => h('div', { class: 'pt-row' }, ...k), opt = (input, text, ...more) => h('label', { class: 'pt-check' }, input, h('span', { textContent: text }), ...more);
  const rPage = radio('page', 'This page', mode0 === 'page'), rAll = radio('all', 'Every page as a layer', mode0 === 'all'), rRange = radio('range', 'Pages from–to as layers', mode0 === 'range');
  const pageIn = numIn('Page', 1), fromIn = numIn('From page', 1, '58px'), toIn = numIn('To page', N, '58px');
  const dpiSel = h('select', { 'aria-label': 'Resolution' }, [...R.DPI_CHOICES.map(v => h('option', { value: String(v), textContent: v + ' dpi' })), h('option', { value: 'custom', textContent: 'Custom…' })]);
  dpiSel.value = R.DPI_CHOICES.includes(+dpiSel0) ? String(dpiSel0) : dpiSel0 === 'custom' ? 'custom' : '150';
  const customIn = h('input', { type: 'number', min: 10, max: 2400, step: 1, value: String(custom0), class: 'pt-num', 'aria-label': 'Custom resolution', style: { width: '72px' } });
  const customRow = h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } }, customIn, h('span', { class: 'pt-unit', textContent: 'dpi' }));
  const bg = h('select', { 'aria-label': 'Background' }, h('option', { value: 'white', textContent: 'White' }), h('option', { value: 'transparent', textContent: 'Transparent' }));
  bg.value = s.get('background', 'white') === 'transparent' ? 'transparent' : 'white';
  const info = h('p', { class: 'pt-hint', role: 'status' });
  // thumbnails: a window of up to THUMBS pages around the chosen page, drawn one after another as they come into view
  const grid = h('div', { class: 'pt-pdfi-grid', role: 'listbox', 'aria-label': 'Pages', style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))', gap: '6px', maxHeight: 'min(34vh, 300px)', overflow: 'auto', padding: '4px', background: '#eef1f6', border: '1px solid #d4d9e3', borderRadius: '6px', margin: '4px 0 6px' } });
  const cells = new Map(), queue = [];
  let winStart = 0, drawing = false;
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { const n = +e.target.dataset.page; if (!queue.includes(n)) queue.push(n); io.unobserve(e.target); } pump(); }, { root: grid }) : null;
  async function pump() {
    if (drawing || closed) return; drawing = true;
    try {
      while (queue.length && !closed) {
        const n = queue.shift(), c = cells.get(n); if (!c || c.drawn) continue;
        try { const cv = await R.renderThumb(doc.pdf, n, 70, 92); if (closed) break; c.drawn = true; cv.style.display = 'block'; cv.style.margin = '0 auto'; cv.style.boxShadow = '0 1px 3px #0003'; cv.style.background = '#fff'; c.pic.replaceChildren(cv); }
        catch { c.drawn = true; c.pic.textContent = '?'; }
      }
    } finally { drawing = false; }
  }
  const buildWindow = () => {
    const start = Math.max(1, Math.min(page - Math.floor(THUMBS / 3), N - THUMBS + 1)), end = Math.min(N, start + THUMBS - 1);
    if (start === winStart && grid.childElementCount) return; winStart = start;
    io?.disconnect(); cells.clear(); queue.length = 0; grid.replaceChildren();
    for (let n = start; n <= end; n++) {
      const pic = h('div', { style: { height: '94px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8a93a6' } });
      // the chosen page's thumbnail takes the focus when the window opens (not the page field, which would open a phone's keyboard)
      const btn = h('button', { type: 'button', role: 'option', title: 'Page ' + n, 'aria-label': 'Page ' + n, autofocus: n === page && !grid.childElementCount, dataset: { page: String(n) }, style: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '2px', padding: '4px', border: '2px solid transparent', borderRadius: '5px', background: 'transparent', cursor: 'pointer', minWidth: '0' } }, pic, h('span', { textContent: String(n), style: { fontSize: '12px', textAlign: 'center' } }));
      btn.addEventListener('click', () => setPage(n, true));
      btn.addEventListener('dblclick', () => { setPage(n, true); rPage.checked = true; sync(); });
      cells.set(n, { btn, pic, drawn: false }); grid.append(btn);
      if (io) io.observe(btn); else queue.push(n);
    }
    pump();
  };
  const mark = () => {
    const pages = new Set(choice().pages);
    for (const [n, c] of cells) { const on = n === page, inSel = pages.has(n); c.btn.style.borderColor = on ? '#1a73e8' : inSel ? '#9cc0f5' : 'transparent'; c.btn.style.background = inSel ? '#dde9fb' : 'transparent'; c.btn.setAttribute('aria-selected', String(on)); }
  };
  const setPage = (n, scroll) => {
    page = Math.min(N, Math.max(1, Math.round(+n || 1))); pageIn.value = String(page);
    buildWindow(); sync();
    if (scroll) cells.get(page)?.btn.scrollIntoView?.({ block: 'nearest' });
    if (!sizes[page - 1]) { const p = page; R.pageSize(doc.pdf, p).then(v => { sizes[p - 1] = v; if (!closed) sync(); }, () => {}); } // a long file: sizes past the first pages come when asked
  };
  const dpi = () => dpiSel.value === 'custom' ? clampDpi(customIn.value) : +dpiSel.value;
  const choice = () => {
    const mode = N < 2 ? 'page' : rAll.checked ? 'all' : rRange.checked ? 'range' : 'page';
    return { mode, page, from: +fromIn.value || 1, to: +toIn.value || N, pages: R.choosePages(N, { mode, page, from: fromIn.value, to: toIn.value }), dpi: dpi(), transparent: bg.value === 'transparent' };
  };
  const sync = () => {
    customRow.hidden = dpiSel.value !== 'custom';
    for (const el of [fromIn, toIn]) el.disabled = !rRange.checked;
    const c = choice(), known = c.pages.every(n => sizes[n - 1]), est = sizes[c.pages[0] - 1] || sizes[page - 1] || sizes[0];
    const plan = R.planImport({ sizes: n => sizes[n - 1] || est, pages: c.pages, dpi: c.dpi, budget: limits.budget });
    const first = plan.open[0], fit = R.fitScale(plan.open, limits.maxPixels);
    let t = c.pages.length === 1 ? `Picture: ${first.w.toLocaleString()} × ${first.h.toLocaleString()} pixels.` : `${c.pages.length} layers, ${known ? '' : 'about '}${plan.width.toLocaleString()} × ${plan.height.toLocaleString()} pixels.`;
    if (fit.k < 1) t += ' That is very big, so Paint will offer to open a smaller copy.';
    else if (plan.dropped.length) t += ` That is too much for this device at once, so only ${plan.open.length === 1 ? 'the first page' : 'the first ' + plan.open.length + ' pages'} will open.`;
    info.textContent = t;
    mark();
  };
  pageIn.addEventListener('change', () => setPage(pageIn.value, true));
  pageIn.addEventListener('input', () => { const v = +pageIn.value; if (v >= 1 && v <= N) setPage(v, true); });
  for (const el of [rPage, rAll, rRange, dpiSel, bg]) el.addEventListener('change', sync);
  for (const el of [fromIn, toIn, customIn]) el.addEventListener('input', sync);
  const head = h('p', { class: 'pt-msg', textContent: N === 1 ? `"${fileName}" has 1 page.` : `"${fileName}" has ${N} pages. Pick a page, or open several as layers.` });
  const body = h('div', { class: 'pt-pdfi' }, head, grid,
    N > 1 ? row(h('span', { class: 'pt-label', textContent: 'Page' }), pageIn, h('span', { textContent: 'of ' + N })) : null,
    N > 1 ? h('div', { class: 'pt-sub', textContent: 'Open' }) : null,
    N > 1 ? row(opt(rPage, 'This page')) : null,
    N > 1 ? row(opt(rAll, 'Every page as a layer')) : null,
    N > 1 ? row(opt(rRange, 'Pages from', fromIn, h('span', { textContent: 'to' }), toIn, h('span', { textContent: 'as layers' }))) : null,
    h('div', { class: 'pt-sub', textContent: 'Picture' }),
    row(h('span', { class: 'pt-label', textContent: 'Resolution' }), dpiSel, customRow),
    row(h('span', { class: 'pt-label', textContent: 'Background' }), bg),
    info);
  buildWindow(); sync();
  const dlg = paint.dialog('Import PDF', { body, buttons: [['Open', 'ok', { primary: true }], ['Cancel', 'cancel']] });
  const r = await dlg.result;
  closed = true; io?.disconnect();
  for (const c of cells.values()) { const cv = c.pic.querySelector('canvas'); if (cv) cv.width = 0; }
  if (r !== 'ok') return null;
  const c = choice();
  if (N > 1) s.set('mode', c.mode);
  s.set('dpi', dpiSel.value === 'custom' ? 'custom' : +dpiSel.value); if (dpiSel.value === 'custom') s.set('customDpi', c.dpi);
  s.set('background', c.transparent ? 'transparent' : 'white');
  return c;
}

async function openPdfFile(paint, file) {
  const R = await import('./pdf-render.mjs?v=5a952eab');
  const name = file?.name || 'document.pdf';
  const doc = await paint.job('Reading the PDF…', ({ signal }) => R.openPdf(file, { askPassword, fileName: name, signal }));
  if (!doc) return null;                                                     // the password question was cancelled
  try {
    const N = doc.numPages;
    if (!(N > 0)) throw paint.friendly('This PDF has no pages.');
    const sizes = new Array(N);
    await paint.job('Reading the PDF…', async ({ signal, progress }) => {
      const n1 = Math.min(N, FIRST_SIZES);
      for (let n = 1; n <= n1; n++) { if (signal.aborted) throw paint.abortError(); sizes[n - 1] = await R.pageSize(doc.pdf, n); progress(n / n1); }
    });
    const maxPixels = await paint.files.maxPixels(), limits = { maxPixels, budget: Math.min(R.MAX_TOTAL, maxPixels * 4) };
    const c = await chooseDialog(paint, R, doc, sizes, name, limits);
    if (!c) return null;
    // the plan, with the sizes of the chosen pages read in order only as far as they can fit the budget (later pages do not open)
    const planned = scale => paint.job('Reading the PDF…', async ({ signal, progress }) => {
      for (;;) {
        const plan = R.planImport({ sizes, pages: c.pages, dpi: c.dpi, scale, budget: limits.budget });
        if (!plan.missing) return plan;
        if (signal.aborted) throw paint.abortError();
        const i = c.pages.indexOf(plan.missing);
        for (const n of c.pages.slice(i, i + 32)) if (!sizes[n - 1]) sizes[n - 1] = await R.pageSize(doc.pdf, n);
        progress(i / c.pages.length);
      }
    });
    let plan = await planned(1);
    // the biggest page must fit one picture: ask about a smaller copy (all pages get the same scale, so they stay in proportion)
    const fit = R.fitScale(plan.open, maxPixels);
    if (fit.k < 1) {
      const smaller = await paint.files.offerSmaller(fit.page.w, fit.page.h);
      if (!smaller) return null;
      plan = await planned(Math.min(smaller.k, fit.k));
    }
    const layers = await paint.job(plan.open.length > 1 ? 'Opening the pages…' : 'Opening the page…', async ({ signal, progress }) => {
      const out = [], total = plan.open.reduce((t, p) => t + p.w * p.h, 0) || 1; let done = 0;
      for (const p of plan.open) {
        if (signal.aborted) throw paint.abortError();
        const img = await R.renderPage(doc.pdf, p.n, { scale: plan.scale, width: p.w, height: p.h, transparent: c.transparent, signal, onBand: f => progress((done + f * p.w * p.h) / total) });
        out.push(paint.createLayer(img.width, img.height, { name: 'Page ' + p.n, data: img.data }));
        done += p.w * p.h; progress(done / total);
      }
      return out;
    });
    const width = Math.max(...layers.map(l => l.width)), height = Math.max(...layers.map(l => l.height));
    return { doc: { width, height, resolution: plan.dpi, layers }, notes: R.importNotes({ numPages: N, plan, layers: c.mode !== 'page' }) };
  } finally { doc.close(); }
}

export default {
  id: 'files.pdf-import',
  name: 'PDF import',
  setup(paint) {
    paint.addFormat({ id: 'files.pdf-open', name: 'PDF document', ext: ['pdf'], open: (file, p) => openPdfFile(p, file) });
  },
};
