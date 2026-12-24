// MIT License. Copyright (c) HMP Web contributors.
// The ONE reading shell for every book that is shown as HTML (EPUB, MOBI/AZW3, FB2): contents panel, previous/next, scroll or paged
// reading, font size, light/dark/sepia, remembered position, whole-book Ctrl+F (through doc-find.mjs) and print.
// A book object supplies: {kind, meta, rtl, chapters:[{title}], toc:[{title,depth,ch,frag}], chapter(i)->{nodes(),css,vertical,rtl,lang,bodyAttrs,revoke}, searchBody(i), cover(), dispose()}.
// Each chapter is shown inside a sandboxed frame without scripts; nothing a book contains can run or reach the network.
const PREF_KEY = 'hmp-ebook-prefs', POS_KEY = 'hmp-ebook-positions';
const THEMES = { light: { bg: '#ffffff', fg: '#1c1c1c', link: '#0b57d0', ui: '#f3f3f3', uifg: '#222', bd: '#d4d4d4' }, sepia: { bg: '#f4ecd8', fg: '#4a3a28', link: '#8a4b08', ui: '#eadfc6', uifg: '#3d2f20', bd: '#cdbd9a' }, dark: { bg: '#15171c', fg: '#d8dadf', link: '#8ab4f8', ui: '#23262d', uifg: '#e4e6ea', bd: '#3a3e47' } };
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: reading still works */ } } };
const SKELETON = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src blob: data:; style-src \'unsafe-inline\' blob:; font-src blob: data:"><style id="bk"></style><style id="th"></style></head><body></body></html>';
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'dfn', 'em', 'font', 'i', 'kbd', 'mark', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'tt', 'u', 'var', 'wbr', 'img']);
const CSS = `#hmp-visual-stage>#hmp-docfind{width:auto;height:auto}
.hmpbk{--ui:#f3f3f3;--uifg:#222;--bd:#d4d4d4;--bg:#fff;height:100%;display:flex;flex-direction:column;background:var(--bg);color:var(--uifg);font:13px "Segoe UI",system-ui,sans-serif;position:relative;outline:none}
.hmpbk *{box-sizing:border-box}.hmpbk [hidden]{display:none!important}
.hmpbk-bar{flex:none;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 8px;background:var(--ui);color:var(--uifg);border-bottom:1px solid var(--bd)}
.hmpbk-bar button,.hmpbk-bar select{font:inherit;padding:3px 10px;border:1px solid var(--bd);border-radius:5px;background:var(--bg);color:var(--uifg);cursor:pointer;min-height:28px}
.hmpbk-bar button:hover:not(:disabled){border-color:#4a90e2}.hmpbk-bar button:focus-visible,.hmpbk-bar select:focus-visible,.hmpbk-toc button:focus-visible{outline:2px solid #4a90e2;outline-offset:1px}
.hmpbk-bar button:disabled{opacity:.45;cursor:default}.hmpbk-title{flex:1 1 120px;min-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;text-align:center}
.hmpbk-main{flex:1;min-height:0;display:flex;position:relative}.hmpbk-view{flex:1;min-width:0;position:relative}
.hmpbk-view iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:var(--bg)}
.hmpbk-toc{flex:none;width:300px;max-width:85%;overflow:auto;background:var(--ui);color:var(--uifg);border-right:1px solid var(--bd);padding:10px;z-index:3}
@media(max-width:700px){.hmpbk-toc{position:absolute;inset:0 auto 0 0;box-shadow:2px 0 12px rgba(0,0,0,.35)}}
.hmpbk-toc h2{font-size:15px;margin:6px 0 2px}.hmpbk-toc .meta{opacity:.75;margin:0 0 8px;font-size:12px}.hmpbk-toc img{display:block;max-width:120px;max-height:170px;margin:0 0 8px;border:1px solid var(--bd)}
.hmpbk-toc ul{list-style:none;margin:0;padding:0}.hmpbk-toc li button{display:block;width:100%;text-align:left;font:inherit;background:none;border:0;border-radius:4px;color:inherit;padding:5px 6px;cursor:pointer}
.hmpbk-toc li button:hover{background:rgba(127,127,127,.2)}.hmpbk-toc li button[aria-current=true]{background:rgba(74,144,226,.28);font-weight:600}
.hmpbk-foot{flex:none;padding:3px 10px;font-size:12px;background:var(--ui);color:var(--uifg);border-top:1px solid var(--bd);display:flex;justify-content:space-between;gap:8px}
.hmpbk-note{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;background:var(--bg);color:var(--uifg);z-index:2;font-size:14px}`;

export async function mountBook(book, file, container, { signal, onClose } = {}) {
  if (!document.getElementById('hmpbk-css')) document.head.append(el('style', { id: 'hmpbk-css', textContent: CSS }));
  const prefs = Object.assign({ theme: 'light', size: 18, mode: 'scroll' }, store.get(PREF_KEY) || {});
  prefs.size = clamp(Number(prefs.size) || 18, 10, 40);
  if (!THEMES[prefs.theme]) prefs.theme = 'light';
  const posKey = [file.name, file.size, file.lastModified].join('|');
  const N = book.chapters.length;
  let cur = -1, seq = 0, disposed = false, chData = null, revokePrev = null, pages = 1, page = 0, vertical = false, vlr = false, rtlDoc = !!book.rtl, wantFrac = 0, saveTimer = 0, readyCh = false;
  let cleanups = [];

  const root = el('section', { className: 'hmpbk', tabIndex: 0 }); root.setAttribute('aria-label', 'E-book reader: ' + (book.meta.title || file.name));
  const bTog = el('button', { type: 'button', textContent: 'Contents', title: 'Show the table of contents' }); bTog.setAttribute('aria-expanded', 'false');
  const bPrev = el('button', { type: 'button', textContent: '◀ Prev', title: 'Previous page (Left arrow / Page Up)' }), bNext = el('button', { type: 'button', textContent: 'Next ▶', title: 'Next page (Right arrow / Page Down)' });
  const title = el('div', { className: 'hmpbk-title', textContent: book.meta.title || file.name });
  const bSmall = el('button', { type: 'button', textContent: 'A−', title: 'Smaller text' }), bBig = el('button', { type: 'button', textContent: 'A+', title: 'Larger text' });
  bSmall.setAttribute('aria-label', 'Smaller text'); bBig.setAttribute('aria-label', 'Larger text');
  const selTheme = el('select', { title: 'Colors' }); selTheme.setAttribute('aria-label', 'Colors');
  for (const [v, t] of [['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']]) selTheme.append(el('option', { value: v, textContent: t }));
  const selMode = el('select', { title: 'Reading style' }); selMode.setAttribute('aria-label', 'Reading style');
  for (const [v, t] of [['scroll', 'Scroll'], ['pages', 'Pages']]) selMode.append(el('option', { value: v, textContent: t }));
  const bFind = el('button', { type: 'button', textContent: 'Find', title: 'Search the whole book (Ctrl+F)' });
  const bar = el('div', { className: 'hmpbk-bar' }, bTog, bPrev, bNext, title, bSmall, bBig, selTheme, selMode, bFind);
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Reading controls');
  const toc = el('nav', { className: 'hmpbk-toc' }); toc.setAttribute('aria-label', 'Table of contents'); toc.hidden = true;
  const view = el('div', { className: 'hmpbk-view' });
  const frame = el('iframe', { title: 'Book page: ' + (book.meta.title || file.name) });
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals'); frame.referrerPolicy = 'no-referrer';
  const note = el('div', { className: 'hmpbk-note' }); note.hidden = true; note.setAttribute('role', 'status');
  view.append(frame, note);
  const main = el('div', { className: 'hmpbk-main' }, toc, view);
  const footL = el('span'), footR = el('span'); footL.setAttribute('role', 'status');
  const foot = el('div', { className: 'hmpbk-foot' }, footL, footR);
  root.append(bar, main, foot); container.append(root);
  selTheme.value = prefs.theme; selMode.value = prefs.mode;
  const savePrefs = () => store.set(PREF_KEY, { theme: prefs.theme, size: prefs.size, mode: prefs.mode });
  const D = () => { try { return frame.contentDocument; } catch { return null; } };
  const showNote = t => { note.textContent = t || ''; note.hidden = !t; };

  // ---- theme / layout ----
  function themeVars() { const t = THEMES[prefs.theme]; root.style.setProperty('--ui', t.ui); root.style.setProperty('--uifg', t.uifg); root.style.setProperty('--bd', t.bd); root.style.setProperty('--bg', t.bg); }
  const paged = () => prefs.mode === 'pages';
  // Vertical writing, paged: lines stack right-to-left (vertical-rl) or left-to-right (vertical-lr); a page is a whole number of lines wide and the BODY is the scroller
  // (the next page is further left / right), so the flow of the book is the reading direction and Left/Right arrows turn pages the way a Japanese book does.
  const vPaged = () => vertical && paged();
  const sc = d => (vPaged() ? d.body : d.scrollingElement || d.documentElement);
  const pageW = () => { const W = Math.max(1, frame.clientWidth); if (!vPaged()) return W; const lh = vLine(); return Math.max(lh, Math.floor((W - 2 * Math.min(56, W * 0.06)) / lh) * lh); };
  const vLine = () => Math.max(12, Math.round(prefs.size * 1.8));
  const flipKeys = () => (vertical ? !vlr : rtlDoc); // true: the next page is to the left
  function layoutCss() {
    const t = THEMES[prefs.theme], W = Math.max(200, frame.clientWidth), H = Math.max(200, frame.clientHeight);
    let css = `html{background:${t.bg}!important;color-scheme:${prefs.theme === 'dark' ? 'dark' : 'light'}}body{background:${t.bg}!important;color:${t.fg}!important;font-size:${prefs.size}px!important;line-height:1.6;overflow-wrap:break-word;margin:0}`;
    if (prefs.theme !== 'light') css += `body *:not(svg):not(svg *){color:inherit!important;background-color:transparent!important;border-color:currentColor}a,a *{color:${t.link}!important}`;
    css += 'img,svg{max-width:100%;height:auto;object-fit:contain}table{max-width:100%}pre{white-space:pre-wrap}';
    if (vPaged()) {
      const lh = vLine(), cw = pageW(), m = Math.floor((W - cw) / 2), py = 24;
      css += `html{overflow:hidden!important;height:100%}body{position:static!important;width:${cw}px!important;height:${H - 2 * py}px!important;margin:${py}px ${m}px!important;padding:0!important;max-width:none!important;overflow:hidden!important;line-height:${lh}px!important}img,svg{max-height:${H - 2 * py}px;max-width:${cw}px}`;
    } else if (vertical) css += `html{overflow-x:auto;overflow-y:hidden;height:100%}body{max-width:none;height:100%;margin:0;padding:24px 28px}`;
    else if (paged()) {
      const px = Math.round(Math.min(56, W * 0.06)), py = 24, cw = W - 2 * px;
      css += `html{overflow:hidden!important;height:100%}body{width:${cw}px!important;height:${H - 2 * py}px!important;margin:${py}px ${px}px!important;padding:0!important;column-width:${cw}px;column-gap:${2 * px}px;column-fill:auto;max-width:none!important}img,svg{max-height:${H - 2 * py}px;break-inside:avoid}h1,h2,h3{break-after:avoid}`;
    } else css += 'html{overflow-y:auto}body{max-width:44em;margin:0 auto!important;padding:20px 22px 60px}';
    css += '@media print{html{overflow:visible!important;height:auto!important}body{width:auto!important;height:auto!important;column-width:auto!important;margin:0!important;max-width:none!important;padding:0!important;background:#fff!important;color:#000!important}body *{color:#000!important}}';
    return css;
  }
  function measure() {
    const d = D(); if (!d?.documentElement) return;
    const se = sc(d), W = pageW();
    pages = paged() ? Math.max(1, Math.ceil(se.scrollWidth / W - 0.02)) : 1;
  }
  function applyLayout(keep = true) {
    const d = D(); if (!d?.getElementById('th')) return;
    const f = keep && readyCh ? getFrac() : wantFrac;
    if (vertical) vlr = /-lr/.test(d.defaultView.getComputedStyle(d.body).writingMode);
    themeVars(); d.getElementById('th').textContent = layoutCss();
    d.documentElement.lang = chData?.lang || book.meta.language || '';
    d.documentElement.dir = rtlDoc && !vertical ? 'rtl' : 'ltr';
    if (vertical) vlr = /-lr/.test(d.defaultView.getComputedStyle(d.body).writingMode);
    measure(); setFrac(f); updateUi();
  }
  function getFrac() {
    const d = D(); if (!d?.documentElement) return 0; const se = d.scrollingElement || d.documentElement;
    if (paged()) return pages > 1 ? page / (pages - 1) : 0;
    if (vertical) { const m = se.scrollWidth - se.clientWidth; return m > 0 ? Math.abs(se.scrollLeft) / m : 0; }
    const m = se.scrollHeight - se.clientHeight; return m > 0 ? se.scrollTop / m : 0;
  }
  function setFrac(f) {
    const d = D(); if (!d?.documentElement) return; const se = d.scrollingElement || d.documentElement; f = clamp(f || 0, 0, 1);
    if (paged()) goPage(Math.round(f * (pages - 1)), false);
    else if (vertical) { const m = se.scrollWidth - se.clientWidth, dir = d.defaultView.getComputedStyle(d.body).writingMode.includes('-lr') ? 1 : -1; se.scrollLeft = dir * f * m; }
    else se.scrollTop = f * (se.scrollHeight - se.clientHeight);
  }
  function goPage(p, save = true) {
    const d = D(); if (!d) return; const se = sc(d), W = pageW();
    page = clamp(p, 0, pages - 1); se.scrollLeft = (vertical ? (vlr ? 1 : -1) : rtlDoc ? -1 : 1) * page * W; if (save) { updateUi(); scheduleSave(); } else updateUi();
  }
  function pageOf(elm) { // which page holds an element (paged mode)
    const d = D(), se = sc(d), W = pageW(), r = elm.getBoundingClientRect();
    if (vPaged()) { const b = d.body.getBoundingClientRect(); const off = vlr ? r.left + 1 - b.left + se.scrollLeft : b.right - (r.right - 1) - se.scrollLeft; return clamp(Math.floor(off / W), 0, pages - 1); }
    const x = r.left + 1 + se.scrollLeft; return clamp(rtlDoc ? Math.floor((W - x) / W) : Math.floor(x / W), 0, pages - 1);
  }
  function scrollToElm(elm) { if (paged()) goPage(pageOf(elm)); else { elm.scrollIntoView({ block: 'start', inline: 'start' }); scheduleSave(); updateUi(); } }

  // ---- position ----
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(savePos, 400); }
  function savePos() {
    if (!readyCh || cur < 0) return;
    const all = store.get(POS_KEY) || {}; delete all[posKey]; all[posKey] = { ch: cur, f: Math.round(getFrac() * 10000) / 10000 };
    const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k];
    store.set(POS_KEY, all);
  }
  function updateUi() {
    const label = (chData && book.chapters[cur]?.title) || '';
    footL.textContent = `Chapter ${cur + 1} of ${N}` + (label ? ' - ' + label : '');
    footR.textContent = paged() ? `Page ${page + 1} of ${pages}` : `${Math.round(getFrac() * 100)}%`;
    bPrev.disabled = paged() ? (cur <= 0 && page <= 0) : cur <= 0; bNext.disabled = paged() ? (cur >= N - 1 && page >= pages - 1) : cur >= N - 1;
    bPrev.title = paged() ? 'Previous page (Left arrow / Page Up)' : 'Previous chapter ([)'; bNext.title = paged() ? 'Next page (Right arrow / Page Down)' : 'Next chapter (])';
    for (const b of toc.querySelectorAll('button[data-ch]')) b.setAttribute('aria-current', String(Number(b.dataset.ch) === cur && b.dataset.cur === '1'));
  }

  // ---- chapter loading ----
  const friendly = e => e?.code === 'too-big' ? 'This part of the book is too large to show.' : e?.code === 'drm' ? 'This book is protected by DRM and cannot be opened.' : 'This part of the book could not be shown. Try the next chapter.';
  async function show(i, pos = {}) {
    if (disposed) return; i = clamp(i, 0, N - 1); const my = ++seq; readyCh = false;
    let ch;
    try { ch = await book.chapter(i); } catch (e) { if (my !== seq || disposed) return; console.warn('[HMP] chapter failed', e); ch = { nodes: () => [], css: '', revoke() {}, error: friendly(e) }; }
    if (my !== seq || disposed) { ch.revoke?.(); return; }
    await new Promise(res => { frame.addEventListener('load', res, { once: true }); frame.srcdoc = SKELETON; });
    if (my !== seq || disposed) { ch.revoke?.(); return; }
    revokePrev?.(); revokePrev = ch.revoke; chData = ch; cur = i;
    vertical = !!ch.vertical; rtlDoc = !!(ch.rtl ?? book.rtl);
    const d = D(); d.getElementById('bk').textContent = ch.css || '';
    for (const [k, v] of Object.entries(ch.bodyAttrs || {})) if (v) d.body.setAttribute(k, v);
    if (ch.error) d.body.append(Object.assign(d.createElement('p'), { textContent: ch.error }));
    else for (const n of ch.nodes()) d.body.append(d.importNode(n, true));
    hookDoc(d);
    page = 0; wantFrac = pos.end ? 1 : (pos.frac ?? 0);
    applyLayout(false); readyCh = true;
    if (pos.frag) { const t = d.getElementById(pos.frag) || d.querySelector(`[name="${CSS.escape(pos.frag)}"]`); if (t) scrollToElm(t); }
    if (pos.page != null) goPage(pos.page);
    for (const img of d.images) if (!img.complete) img.addEventListener('load', () => { if (my === seq && !disposed) { const f = getFrac(); measure(); setFrac(f); updateUi(); } }, { once: true });
    updateUi(); markToc(); scheduleSave();
    if (pos.focus !== false) { try { frame.contentWindow.focus(); } catch { /* ok */ } }
    if (pos.afterShow) pos.afterShow(d);
  }
  function hookDoc(d) {
    d.addEventListener('click', e => {
      const a = e.target.closest?.('a'); if (!a) return; e.preventDefault();
      const ext = a.getAttribute('data-hmp-ext'), c = a.getAttribute('data-hmp-ch'), frag = a.getAttribute('data-hmp-frag') || '';
      if (ext) { try { window.open(ext, '_blank', 'noopener,noreferrer'); } catch { /* popup blocked */ } }
      else if (c === 'self') { const t = frag && (d.getElementById(frag) || d.querySelector(`[name="${CSS.escape(frag)}"]`)); if (t) scrollToElm(t); }
      else if (c != null) show(Number(c), { frag });
    });
    d.addEventListener('keydown', onKey);
    d.addEventListener('scroll', () => { if (!readyCh) return; if (!paged()) { updateUi(); scheduleSave(); } }, { passive: true, capture: true });
    d.addEventListener('wheel', e => {
      if (!readyCh) return;
      if (vertical && !paged() && !e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { const se = d.scrollingElement; const dir = d.defaultView.getComputedStyle(d.body).writingMode.includes('-lr') ? 1 : -1; se.scrollLeft += dir * e.deltaY; e.preventDefault(); }
      else if (paged()) { e.preventDefault(); if (Math.abs(e.deltaY) > 4 && !wheelBusy) { wheelBusy = true; setTimeout(() => { wheelBusy = false; }, 280); step(e.deltaY > 0 ? 1 : -1); } }
    }, { passive: false });
  }
  let wheelBusy = false;
  function step(dir) { // one page (paged mode) or one chapter (scroll mode) forward / back
    if (!readyCh) return;
    if (paged()) { const p = page + dir; if (p >= 0 && p < pages) goPage(p); else if (dir > 0 && cur < N - 1) show(cur + 1, {}); else if (dir < 0 && cur > 0) show(cur - 1, { end: true }); }
    else if (dir > 0 && cur < N - 1) show(cur + 1, {}); else if (dir < 0 && cur > 0) show(cur - 1, {});
  }
  function onKey(e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); globalThis.hmpDocFindKey?.(e); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'p') { e.preventDefault(); e.stopPropagation(); globalThis.hmpPrint?.open?.(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (!paged() && t && t.ownerDocument === document && !t.closest?.('select,input,textarea,button')) { // focus is on the reader, not inside the page: scroll the page for the arrow / page keys
      const se = D()?.scrollingElement, big = se && se.clientHeight * 0.9, K = { PageDown: [0, big], ' ': [0, e.shiftKey ? -big : big], PageUp: [0, -big], ArrowDown: [0, 60], ArrowUp: [0, -60] };
      if (se && K[e.key] && !vertical && !(K[e.key][1] > 0 && se.scrollTop + se.clientHeight >= se.scrollHeight - 2) && !(K[e.key][1] < 0 && se.scrollTop <= 0)) { se.scrollBy(K[e.key][0], K[e.key][1]); e.preventDefault(); e.stopPropagation(); return; }
    } if (t?.closest?.('select,input,textarea') || (t?.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter'))) return;
    const d = D(), se = d?.scrollingElement; let used = true;
    const flip = flipKeys(), fwd = e.key === 'ArrowRight' && !flip || e.key === 'ArrowLeft' && flip;
    const back = e.key === 'ArrowLeft' && !flip || e.key === 'ArrowRight' && flip;
    if (e.key === ']') show(cur + 1, {});
    else if (e.key === '[') show(cur - 1, {});
    else if (paged() && (e.key === 'PageDown' || e.key === ' ' && !e.shiftKey || fwd)) step(1);
    else if (paged() && (e.key === 'PageUp' || e.key === ' ' && e.shiftKey || back)) step(-1);
    else if (!paged() && !vertical && se && (e.key === 'PageDown' || e.key === ' ' && !e.shiftKey || e.key === 'ArrowDown') && se.scrollTop + se.clientHeight >= se.scrollHeight - 2) step(1);
    else if (!paged() && !vertical && se && (e.key === 'PageUp' || e.key === ' ' && e.shiftKey || e.key === 'ArrowUp') && se.scrollTop <= 0 && cur > 0) show(cur - 1, { end: true });
    else if (!paged() && !vertical && fwd) step(1);
    else if (!paged() && !vertical && back) step(-1);
    else if (e.key === 'Home' && paged()) goPage(0);
    else if (e.key === 'End' && paged()) goPage(pages - 1);
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }

  // ---- contents panel ----
  const mkToc = async () => {
    const list = el('ul'), entries = book.toc.length ? book.toc : book.chapters.map((c, i) => ({ title: c.title || 'Part ' + (i + 1), depth: 0, ch: i, frag: '' }));
    const seen = new Set();
    for (const t of entries.slice(0, 5000)) {
      const first = !seen.has(t.ch); seen.add(t.ch);
      const b = el('button', { type: 'button', textContent: t.title }); b.dataset.ch = String(t.ch); b.dataset.cur = first ? '1' : '0'; b.style.paddingLeft = 6 + Math.min(t.depth, 6) * 14 + 'px';
      b.onclick = () => { show(t.ch, { frag: t.frag }); if (matchMedia('(max-width:700px)').matches) setToc(false); };
      list.append(el('li', {}, b));
    }
    const m = book.meta, head = el('div');
    head.append(el('h2', { textContent: m.title || file.name }));
    const sub = [m.author, m.language && 'Language: ' + m.language, m.publisher].filter(Boolean).join(' - ');
    if (sub) head.append(el('p', { className: 'meta', textContent: sub }));
    toc.append(head, list);
    book.cover?.().then(blob => { if (!blob || disposed) return; const u = URL.createObjectURL(blob); cleanups.push(() => URL.revokeObjectURL(u)); const im = el('img', { src: u, alt: 'Cover of ' + (m.title || 'the book') }); head.prepend(im); container.hmpBookCover = blob; container.dispatchEvent(new CustomEvent('hmp-ebook-cover', { detail: blob })); }).catch(() => { });
  };
  function markToc() { updateUi(); const b = toc.querySelector('button[aria-current=true]'); if (b && !toc.hidden) b.scrollIntoView({ block: 'nearest' }); }
  function setToc(on) { toc.hidden = !on; bTog.setAttribute('aria-expanded', String(on)); if (on) markToc(); }
  bTog.onclick = () => setToc(toc.hidden);
  bPrev.onclick = () => step(-1); bNext.onclick = () => step(1);
  bSmall.onclick = () => { prefs.size = clamp(prefs.size - 2, 10, 40); savePrefs(); applyLayout(); };
  bBig.onclick = () => { prefs.size = clamp(prefs.size + 2, 10, 40); savePrefs(); applyLayout(); };
  selTheme.onchange = () => { prefs.theme = selTheme.value; savePrefs(); applyLayout(); };
  selMode.onchange = () => { prefs.mode = selMode.value; savePrefs(); applyLayout(); };
  bFind.onclick = () => globalThis.hmpDocFindKey?.({ ctrlKey: true, key: 'f', code: 'KeyF', target: root, preventDefault() { }, stopPropagation() { } });
  root.addEventListener('keydown', onKey);
  const ro = new ResizeObserver(() => { if (readyCh && D()) applyLayout(); }); ro.observe(view);

  // ---- whole-book search (doc-find.mjs adapter) ----
  function collect(rootEl) { // text of a chapter with the offsets of its text nodes; identical for the detached copy and the shown copy
    const doc = rootEl.ownerDocument, w = doc.createTreeWalker(rootEl, 1 | 4);
    let text = '', segs = [], lastBlock = null;
    const blockOf = n => { let p = n.nodeType === 1 ? n : n.parentElement; while (p && INLINE.has(p.localName)) p = p.parentElement; return p; };
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 1) { if (n.localName === 'br') text += '\n'; continue; }
      const v = n.nodeValue; if (!v) continue;
      const b = blockOf(n); if (lastBlock && b !== lastBlock && text && !text.endsWith('\n')) text += '\n'; lastBlock = b;
      segs.push({ node: n, start: text.length, end: text.length + v.length }); text += v;
    }
    return { text, segs };
  }
  const rangeAt = (doc, segs, s, e) => { let a = null, b = null; for (const g of segs) { if (!a && s < g.end) a = g; if (e <= g.end) { b = g; break; } } if (!a || !b) return null; const r = doc.createRange(); try { r.setStart(a.node, Math.max(0, s - a.start)); r.setEnd(b.node, Math.min(b.node.nodeValue.length, e - b.start)); } catch { return null; } return r; };
  let hlMatcher = null;
  const finder = {
    note: 'Searching the whole book',
    async iterate(query, opts, onHit, sig, onProgress) {
      const dfm = await import('../doc-find.mjs?v=02e14391'); const re = dfm.makeMatcher(query, opts.matchCase); if (!re) return { total: 0 }; hlMatcher = { query, matchCase: opts.matchCase };
      let n = 0;
      for (let i = 0; i < N; i++) {
        if (sig.aborted || disposed) return { total: n };
        onProgress?.(i + 1, N);
        let body; try { body = await book.searchBody(i); } catch { continue; }
        const { text } = collect(body); let k = 0;
        for (const m of dfm.matchesIn(text, re)) { onHit({ ch: i, nth: k++, ctx: text.slice(Math.max(0, m.index - 24), m.index + m[0].length + 24).replace(/\s+/g, ' ') }); if (++n >= opts.cap) return { total: n, truncated: true }; }
        if (i % 4 === 3) await dfm.tick();
      }
      return { total: n };
    },
    async reveal(hit) {
      const dfm = await import('../doc-find.mjs?v=02e14391');
      if (hit.ch !== cur || !readyCh) await show(hit.ch, { focus: false });
      const d = D(); if (!d) return false;
      const re = dfm.makeMatcher(hlMatcher.query, hlMatcher.matchCase); if (!re) return false;
      const { text, segs } = collect(d.body), ranges = [];
      for (const m of dfm.matchesIn(text, re)) { const r = rangeAt(d, segs, m.index, m.index + m[0].length); if (r) ranges.push(r); }
      const r = ranges[hit.nth]; if (!r) return false;
      dfm.paint(d, ranges, r);
      const e = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement; if (e) scrollToElm(e);
      return true;
    },
    clear() { const d = D(); if (d) { try { import('../doc-find.mjs?v=02e14391').then(m => m.unpaint(d)); } catch { /* ok */ } } },
    focus() { try { frame.contentWindow.focus(); } catch { root.focus(); } }
  };
  import('../doc-find.mjs?v=02e14391').then(m => { if (disposed) return; m.installDocFind(); globalThis.hmpDocFind?.register?.(container, finder); }).catch(() => { });

  // ---- printing: the chapter on screen, as flowing text ----
  container.hmpPrintNow = async () => {
    if (!readyCh || disposed) return false;
    try { frame.contentWindow.focus(); frame.contentWindow.print(); return true; } catch { return false; }
  };

  // ---- api for tests and other panels ----
  container.hmpBook = { show, step, get state() { return { chapter: cur, chapters: N, page, pages, theme: prefs.theme, size: prefs.size, mode: prefs.mode, vertical, vlr, rtl: rtlDoc, frac: getFrac() }; }, frame, root, setToc };

  // ---- start ----
  mkToc();
  const saved = (store.get(POS_KEY) || {})[posKey];
  await show(saved && saved.ch >= 0 && saved.ch < N ? saved.ch : 0, { frac: saved?.f || 0, focus: false });
  try { frame.contentWindow.focus(); } catch { try { root.focus({ preventScroll: true }); } catch { /* ok */ } }
  const close = () => {
    if (disposed) return; disposed = true; seq++; clearTimeout(saveTimer); try { savePosNow(); } catch { /* ok */ }
    ro.disconnect(); globalThis.hmpDocFind?.unregister?.(container); delete container.hmpPrintNow; delete container.hmpBook;
    for (const c of cleanups) try { c(); } catch { /* ok */ } cleanups = [];
    revokePrev?.(); frame.srcdoc = ''; frame.remove(); book.dispose?.(); root.remove(); onClose?.();
  };
  function savePosNow() { if (cur >= 0) { const all = store.get(POS_KEY) || {}; delete all[posKey]; all[posKey] = { ch: cur, f: Math.round(getFrac() * 10000) / 10000 }; store.set(POS_KEY, all); } }
  signal?.addEventListener('abort', close, { once: true });
  if (signal?.aborted) close();
  return close;
}
