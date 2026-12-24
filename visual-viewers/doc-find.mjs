// MIT License. Copyright (c) HMP Web contributors.
// Ctrl+F inside document viewers. Loaded lazily (first Ctrl+F while a document is open); nothing here runs at page load.
// Memory is O(1) in the document size: PDFs and Word files are scanned page by page / paragraph range by range, only a tiny
// record per hit is kept (capped at MAX_HITS) and no text of the whole document is ever joined into one string.
// Any viewer can supply its own adapter: hmpDocFind.register(container, {iterate(query,opts,onHit,signal,onProgress), reveal(hit,ctx), clear(), focus?(), note?}).
const MAX_HITS = 10000, MAX_MARKS = 3000;
const registry = new WeakMap();

// ---- text matching (shared) ----
export const nfc = s => { try { return String(s).normalize('NFC'); } catch { return String(s); } };
// opt (Notepad-style find, notepad/notepad-core.mjs): { exact } keep the text exactly as typed (no trim, no whitespace folding, no NFC, so
// offsets stay valid), { wholeWord } only whole words, { regex } the query is a regular expression (invalid -> null). Without opt: unchanged.
export function makeMatcher(query, matchCase, opt) {
  if (opt && (opt.exact || opt.regex || opt.wholeWord)) {
    const q = String(query ?? ''); if (!q) return null;
    const flags = matchCase ? 'gu' : 'giu', word = '[\\p{L}\\p{N}_]';
    try {
      let src = opt.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (opt.wholeWord) src = (new RegExp('^' + word, 'u').test(q) ? '(?<!' + word + ')' : '') + '(?:' + src + ')' + (new RegExp(word + '$', 'u').test(q) ? '(?!' + word + ')' : '');
      return new RegExp(src, flags);
    } catch { return null; }
  }
  const q = nfc(query).trim();
  if (!q) return null;
  const src = q.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  return new RegExp(src, matchCase ? 'gu' : 'giu');
}
export function* matchesIn(text, re) {
  re.lastIndex = 0; let m;
  while ((m = re.exec(text))) { if (!m[0].length) { re.lastIndex++; continue; } yield m; }
}

// ---- DOM text map: text nodes of a subtree -> string + offset table ----
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
function domChunks(root, doc, limit = 40000) {
  // Returns a generator of {text, segs:[{node,start,end,exact}]}, bounded chunks of the mounted DOM.
  const win = doc.defaultView, vis = new Map(), disp = new Map();
  const visible = el => { if (!el) return true; let v = vis.get(el); if (v === undefined) { v = !el.closest('[hidden],[aria-hidden="true"],#hmp-docfind') && (el.getClientRects().length > 0 || win.getComputedStyle(el).display === 'contents'); vis.set(el, v); } return v; };
  const inline = el => { let d = disp.get(el); if (d === undefined) { d = win.getComputedStyle(el).display; d = d.startsWith('inline') && d !== 'inline-block' && d !== 'inline-flex' && d !== 'inline-grid' || d === 'contents'; disp.set(el, d); } return d; };
  const walker = doc.createTreeWalker(root, 4 | 1, { acceptNode: n => n.nodeType === 1 ? (SKIP.has(n.tagName) ? 2 : 3) : 1 });
  return (function* () {
    let text = '', segs = [], last = null;
    const flush = function* () { if (text) yield { text, segs }; text = ''; segs = []; last = null; };
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1) { if (n.tagName === 'BR' && text) text += '\n'; continue; }
      const p = n.parentElement; if (!p || !visible(p)) continue;
      const raw = n.nodeValue; if (!raw) continue;
      const t = nfc(raw);
      if (last && last !== p && !inline(p)) text += '\n';
      last = p;
      segs.push({ node: n, start: text.length, end: text.length + t.length, exact: t.length === raw.length });
      text += t;
      if (text.length >= limit) yield* flush();
    }
    yield* flush();
  })();
}
function rangeFromSegs(doc, segs, s, e) {
  let a = null, b = null;
  for (const g of segs) { if (!a && s < g.end) a = g; if (e <= g.end) { b = g; break; } if (e > g.start) b = g; }
  if (!a || !b) return null;
  const r = doc.createRange();
  try {
    if (a.exact) r.setStart(a.node, Math.max(0, s - a.start)); else r.setStart(a.node, 0);
    if (b.exact) r.setEnd(b.node, Math.min(b.node.nodeValue.length, Math.max(0, e - b.start))); else r.setEnd(b.node, b.node.nodeValue.length);
  } catch { return null; }
  return r;
}
export function rangesInDom(root, doc, re, cap) {
  const out = [];
  for (const ch of domChunks(root, doc)) for (const m of matchesIn(ch.text, re)) { const r = rangeFromSegs(doc, ch.segs, m.index, m.index + m[0].length); if (r) out.push({ range: r, ctx: ch.text.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20), pre: ch.text.slice(Math.max(0, m.index - 20), m.index), post: ch.text.slice(m.index + m[0].length, m.index + m[0].length + 20) }); if (out.length >= cap) return out; }
  return out;
}

// ---- highlighting (CSS Highlight API where it exists, otherwise the text selection; the document text is never modified) ----
const HL_CSS = '::highlight(hmp-find){background:#ffe14d;color:#000}::highlight(hmp-find-cur){background:#ff9632;color:#000}';
function ensureHlStyle(doc) {
  try {
    if (doc.getElementById('hmp-find-css')) return;
    const win = doc.defaultView;
    if (doc === document) { const st = doc.createElement('style'); st.id = 'hmp-find-css'; st.textContent = HL_CSS; doc.head.append(st); return; }
    const sh = new win.CSSStyleSheet(); sh.replaceSync(HL_CSS); doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sh];
    const m = doc.createElement('meta'); m.id = 'hmp-find-css'; doc.head.append(m);
  } catch {}
}
export function paint(doc, all, cur) {
  const win = doc.defaultView;
  try {
    if (win.CSS?.highlights && win.Highlight) {
      ensureHlStyle(doc);
      const hs = win.CSS.highlights;
      all && all.length ? hs.set('hmp-find', new win.Highlight(...all.slice(0, MAX_MARKS))) : hs.delete('hmp-find');
      cur ? hs.set('hmp-find-cur', new win.Highlight(cur)) : hs.delete('hmp-find-cur');
    } else if (cur) { const sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(cur); }
  } catch {}
}
export function unpaint(doc) { try { const w = doc.defaultView; w.CSS?.highlights?.delete('hmp-find'); w.CSS?.highlights?.delete('hmp-find-cur'); if (!w.CSS?.highlights) w.getSelection()?.removeAllRanges(); } catch {} }
export function scrollToRange(r) { try { const el = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement; el?.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {} }
export const tick = () => new Promise(r => setTimeout(r, 0));

// ---- adapters ----
export function domAdapter(container, { note = 'Searching the pages shown on screen' } = {}) {
  let marks = [];
  return {
    note,
    async iterate(query, opts, onHit, signal, onProgress) {
      const re = makeMatcher(query, opts.matchCase); if (!re) return { total: 0 };
      marks = []; let n = 0, chars = 0, chunks = 0;
      for (const ch of domChunks(container, document)) {
        chars += ch.text.length;
        for (const m of matchesIn(ch.text, re)) {
          const r = rangeFromSegs(document, ch.segs, m.index, m.index + m[0].length);
          if (r) { marks.push(r); onHit({ range: r }); if (++n >= opts.cap) return { total: n, truncated: true, chars }; }
        }
        if (++chunks % 20 === 0) { await tick(); if (signal.aborted) return { total: n }; }
      }
      return { total: n, chars, noText: chars === 0 };
    },
    reveal(hit) { const r = hit.range; if (!r || r.collapsed || !r.startContainer.isConnected) return false; paint(document, marks.filter(m => m.startContainer.isConnected), r); scrollToRange(r); return true; },
    clear() { marks = []; unpaint(document); }
  };
}

// Whole-document PDF search must not keep per-page parse state of thousands of pages alive (pdf.js caches it per document), so the
// search reads through a RECYCLED document: a private pdf.js document + worker over the same file (same range loader as the viewer),
// SEARCH_PAGES pages at a time, destroyed and reopened for the next range. Peak memory depends on SEARCH_PAGES, not on the page count.
const SEARCH_PAGES = 300, RANGE_CHUNK = 1024 * 1024;
// A failed or invalid range read would leave pdf.js waiting for data forever, so it rejects t.failure instead (the search then stops
// with a friendly note, see readFailed below) - the same pattern as staged-pdf-inspection.mjs.
function fileRangeTransport(lib, w, file) {
  const t = new lib.PDFDataRangeTransport(file.size, new w.Uint8Array(0), true);
  t.closed = false; t.failed = null;
  let fail; t.failure = new Promise((_, reject) => { fail = reject; }); t.failure.catch(() => {});
  const bad = e => { if (t.closed || t.failed) return; t.failed = e || new Error('PDF range read failed'); fail(t.failed); };
  t.requestDataRange = (begin, end) => {
    (async () => {
      if (t.closed) return;
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end < begin || end > file.size) throw new Error('PDF search requested an invalid file range.');
      const out = new w.Uint8Array(end - begin); // viewer-realm array (pdf.js instanceof checks)
      for (let q = begin; q < end && !t.closed; q += RANGE_CHUNK) {
        const part = new Uint8Array(await file.slice(q, Math.min(q + RANGE_CHUNK, end)).arrayBuffer());
        if (part.length !== Math.min(RANGE_CHUNK, end - q)) throw new Error('Short read from the PDF file.');
        out.set(part, q - begin);
      }
      if (!t.closed) t.onDataRange(begin, out);
    })().catch(bad);
  };
  return t;
}
// Resolves like p, but rejects as soon as the private document's range reads failed or the search was cancelled (never waits forever).
const readFailed = Symbol('read failed');
function guard(p, h, cancelled) {
  const stops = [p];
  if (h?.failure) stops.push(h.failure.catch(() => { throw readFailed; }));
  if (cancelled) stops.push(cancelled);
  return Promise.race(stops);
}
// One promise per search (not one listener per page) that rejects when the search is cancelled.
function whenAborted(signal) { const p = new Promise((_, reject) => { if (signal.aborted) reject(signal.reason); else signal.addEventListener('abort', () => reject(signal.reason), { once: true }); }); p.catch(() => {}); return p; }
async function openSearchDoc(win) {
  const lib = win.pdfjsLib, file = win.HMPPdfBridge?.getFile?.(), opts = win.PDFViewerApplicationOptions;
  if (!lib?.getDocument || !lib.PDFWorker || !lib.PDFDataRangeTransport || !file || !opts?.getAll) return null;
  const range = fileRangeTransport(lib, win, file);
  let worker = null, task = null;
  try {
    worker = new lib.PDFWorker({ name: 'hmp-find' });
    task = lib.getDocument({ ...opts.getAll(4), range, length: file.size, rangeChunkSize: RANGE_CHUNK, disableAutoFetch: true, disableStream: true, disableRange: false, useWasm: true, isEvalSupported: false, enableScripting: false, worker });
    const doc = await guard(task.promise, range);
    return { doc, failure: range.failure, async close() { range.closed = true; try { await task.destroy(); } catch {} try { worker.destroy(); } catch {} } };
  } catch { range.closed = true; try { await task?.destroy(); } catch {} try { worker?.destroy(); } catch {} return null; }
}
function pageText(items) { let t = ''; for (const it of items) if (typeof it.str === 'string') { t += it.str; if (it.hasEOL) t += '\n'; } return nfc(t); }
export function pdfAdapter(frame) {
  const win = () => frame.contentWindow, app = () => win()?.PDFViewerApplication;
  let token = 0;
  const textLayerOf = pv => pv?.div?.querySelector('.textLayer');
  return {
    focus() { try { win().focus(); } catch {} },
    async iterate(query, opts, onHit, signal, onProgress) {
      const re = makeMatcher(query, opts.matchCase); if (!re) return { total: 0 };
      const viewerDoc = app()?.pdfDocument; if (!viewerDoc) return { notReady: true, total: 0 };
      const pages = viewerDoc.numPages, cancelled = whenAborted(signal); let n = 0, chars = 0, h = null;
      try {
        for (let p = 1; p <= pages; p++) {
          if (signal.aborted) return { total: n };
          if (!h || (p - 1) % SEARCH_PAGES === 0) { // new private document every SEARCH_PAGES pages (falls back to the viewer's own document)
            if (h?.close) await h.close(); h = null;
            if (signal.aborted) return { total: n };
            const o = await openSearchDoc(win()); h = o && o.doc.numPages === pages ? o : (await o?.close(), { doc: viewerDoc });
          }
          let page = null;
          try { page = await guard(h.doc.getPage(p), h, cancelled); const tc = await guard(page.getTextContent(), h, cancelled); const text = pageText(tc.items); chars += text.length; let ord = 0; for (const m of matchesIn(text, re)) { onHit({ page: p, ord: ord++ }); if (++n >= opts.cap) { return { total: n, truncated: true, chars }; } } }
          catch (e) { if (e === readFailed) return { total: n, chars, readError: true }; if (signal.aborted) return { total: n }; /* an unreadable page is skipped */ }
          finally { try { page?.cleanup(); } catch {} }
          onProgress?.(p, pages);
          if (p % 25 === 0) await tick();
        }
      } finally { try { await h?.close?.(); } catch {} }
      return { total: n, chars, noText: chars === 0 };
    },
    async reveal(hit, { query, matchCase }) {
      const my = ++token, a = app(); if (!a?.pdfViewer) return false;
      try { a.pdfViewer.currentPageNumber = hit.page; } catch { return false; }
      const re = makeMatcher(query, matchCase), d = frame.contentDocument;
      for (let i = 0; i < 40 && my === token; i++) {
        const tl = textLayerOf(a.pdfViewer.getPageView(hit.page - 1));
        if (tl && tl.querySelector('span')) {
          const all = rangesInDom(tl, d, re, 500), cur = all[hit.ord]?.range;
          paint(d, all.map(x => x.range), cur); if (cur) scrollToRange(cur); else tl.scrollIntoView?.({ block: 'start' });
          return true;
        }
        await new Promise(r => setTimeout(r, 100));
      }
      return false;
    },
    clear() { token++; try { unpaint(frame.contentDocument); } catch {} }
  };
}

// Word (.docx): the text comes from the file itself (paragraph ranges, streamed), the view is moved to the match when its page is drawn.
export function docxAdapter(container, file) {
  const dom = domAdapter(container);
  let lastIndex = 0, token = 0, marks = [];
  const holder = () => container.querySelector('section > div');
  return {
    note: '',
    async iterate(query, opts, onHit, signal, onProgress) {
      const re = makeMatcher(query, opts.matchCase); if (!re) return { total: 0 };
      let mod; try { mod = await import('./office-region/word-region.mjs?v=952ecd44'); } catch { return dom.iterate(query, opts, onHit, signal, onProgress); }
      const STEP = 256; let first = 1, n = 0, chars = 0;
      try {
        for (;;) {
          if (signal.aborted) return { total: n };
          const r = await mod.readWordParagraphRange(file, first, first + STEP - 1, { signal });
          if (!r.paragraphs.length) break;
          for (const p of r.paragraphs) {
            const text = nfc(p.text); chars += text.length; let ord = 0;
            for (const m of matchesIn(text, re)) { onHit({ para: p.number, ord: ord++, ctx: text.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20) }); if (++n >= opts.cap) return { total: n, truncated: true, chars }; }
          }
          onProgress?.(first + STEP, null, 'paragraph ' + (first + STEP));
          if (r.paragraphs.length < STEP && r.complete !== false && r.paragraphs.length === 0) break;
          first += STEP; await tick();
        }
      } catch (e) { if (signal.aborted) return { total: n }; this.note = 'Searching the pages shown on screen'; return dom.iterate(query, opts, onHit, signal, onProgress); }
      return { total: n, chars, noText: chars === 0 };
    },
    async reveal(hit, { query, matchCase, hits, index }) {
      const my = ++token, re = makeMatcher(query, matchCase), h = holder(), from = lastIndex; lastIndex = index;
      for (let step = 0; step < 24 && my === token; step++) {
        const all = rangesInDom(container, document, re, 4000); marks = all.map(x => x.range);
        // align the on-screen matches with the file's hit list by their text context, then pick the same position
        const key = i => hits[i]?.ctx && nfc(hits[i].ctx).replace(/\s+/g, ' ');
        const ck = x => nfc(x.ctx).replace(/\s+/g, ' ');
        let found = -1;
        for (let s = Math.max(0, index - all.length); s <= index && s < hits.length; s++) {
          const j = index - s; if (j >= all.length) continue;
          let ok = true; for (let k = 0; k < Math.min(3, all.length - j - 0, hits.length - index); k++) { const a = key(index + k), b = ck(all[j + k]); if (a && b && !(a === b || a.includes(b) || b.includes(a))) { ok = false; break; } }
          if (ok) { found = j; break; }
        }
        if (found >= 0) { paint(document, marks, marks[found]); scrollToRange(marks[found]); return true; }
        if (!h) return false;
        const down = index >= from;
        h.scrollTop += (down ? 1 : -1) * Math.max(300, h.clientHeight * 0.8);
        await new Promise(r => setTimeout(r, 350));
      }
      return false;
    },
    clear() { token++; marks = []; unpaint(document); }
  };
}

// Whole-document adapters (doc-find-adapters.mjs) are loaded on first use; until they are ready, or if none fits, the old adapter answers.
function lazyAdapter(session, fallback) {
  let real = null, loading = null;
  const get = () => loading ||= import('./doc-find-adapters.mjs?v=02e14391').then(m => { real = m.adapterFor(session) || fallback; return real; }).catch(() => (real = fallback));
  return {
    get note() { return (real || fallback).note; },
    async iterate(...a) { return (await get()).iterate(...a); },
    async reveal(...a) { return (await get()).reveal(...a); },
    clear() { (real || fallback).clear?.(); },
    focus() { (real || fallback).focus?.(); }
  };
}
function detect(session) {
  const c = session.container, reg = registry.get(c); if (reg) return reg;
  const frame = c.querySelector('iframe[title="PDF document reader"]');
  if (frame) return pdfAdapter(frame);
  return lazyAdapter(session, c.querySelector('[data-hmp-html-doc="docx"]') && session.file ? docxAdapter(c, session.file) : domAdapter(c));
}

// ---- find bar ----
const CSS_BAR = `#hmp-docfind{position:absolute;top:46px;right:14px;z-index:60;max-width:calc(100% - 28px);box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;background:#2b2b2b;color:#fff;border:1px solid #555;border-radius:4px;box-shadow:0 2px 10px #0008;font:13px system-ui,Segoe UI,sans-serif}
#hmp-docfind input[type=text]{flex:1 1 140px;min-width:100px;width:180px;padding:4px 6px;background:#111;color:#fff;border:1px solid #666;border-radius:3px;font:inherit}
#hmp-docfind input[type=text]:focus{outline:2px solid #6aa9ff;outline-offset:0}
#hmp-docfind button{padding:3px 9px;background:#444;color:#fff;border:1px solid #666;border-radius:3px;font:inherit;cursor:pointer}
#hmp-docfind button:hover{background:#555}#hmp-docfind button:focus-visible{outline:2px solid #6aa9ff}
#hmp-docfind label{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
#hmp-docfind .hmp-df-count{min-width:70px;text-align:center;white-space:nowrap}
#hmp-docfind .hmp-df-note{flex:1 1 100%;font-size:12px;color:#bbb;min-height:0}#hmp-docfind .hmp-df-note:empty{display:none}`;
let api = null;
export function installDocFind() {
  if (api) return api;
  let bar = null, session = null, adapter = null, abort = null, hits = [], cur = -1, timer = 0, obs = null, query = '', gen = 0, status = '';
  const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
  let input, count, note, caseBox;
  function mkbar() {
    if (!document.getElementById('hmp-docfind-css')) { const st = el('style', { id: 'hmp-docfind-css', textContent: CSS_BAR }); document.head.append(st); }
    input = el('input', { type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'Find in document' }); input.setAttribute('aria-label', 'Find in document');
    count = el('span', { className: 'hmp-df-count', textContent: '' }); count.setAttribute('role', 'status'); count.setAttribute('aria-live', 'polite');
    const prev = el('button', { type: 'button', textContent: 'Prev', title: 'Previous match (Shift+Enter)' }); prev.setAttribute('aria-label', 'Previous match');
    const next = el('button', { type: 'button', textContent: 'Next', title: 'Next match (Enter)' }); next.setAttribute('aria-label', 'Next match');
    caseBox = el('input', { type: 'checkbox' }); const lab = el('label', {}, caseBox, 'Match case'); caseBox.setAttribute('aria-label', 'Match case');
    const close = el('button', { type: 'button', textContent: 'Close', title: 'Close (Esc)' }); close.setAttribute('aria-label', 'Close find bar');
    note = el('div', { className: 'hmp-df-note' }); note.setAttribute('role', 'status');
    bar = el('div', { id: 'hmp-docfind' }, input, count, prev, next, lab, close, note); bar.setAttribute('role', 'search'); bar.setAttribute('aria-label', 'Find in document');
    prev.onclick = () => step(-1); next.onclick = () => step(1); close.onclick = () => closeBar(true);
    caseBox.onchange = () => start(true);
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => start(false), 160); });
    bar.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closeBar(true); }
      else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); if (timer) { clearTimeout(timer); timer = 0; if (input.value !== query || !hits.length) { start(false); return; } } step(e.shiftKey ? -1 : 1); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); input.select(); }
    });
    bar.addEventListener('keyup', e => e.stopPropagation());
  }
  function setCount() {
    const capped = hits.length >= MAX_HITS ? '+' : '';
    count.textContent = !query ? '' : hits.length ? `${cur + 1} of ${hits.length}${capped}${running ? '…' : ''}` : running ? 'Searching…' : 'No matches';
  }
  let running = false;
  function setNote(t) { note.textContent = t || ''; }
  async function start(force) {
    clearTimeout(timer); timer = 0;
    if (!session || !session.container.isConnected) { closeBar(false); return; }
    const q = input.value; if (!force && q === query && hits.length) return;
    abort?.abort(); adapter.clear?.(); hits = []; cur = -1; query = q; const my = ++gen;
    if (!q.trim()) { running = false; setCount(); setNote(adapter.note); return; }
    abort = new AbortController(); running = true; setCount(); setNote(adapter.note);
    let lastUi = 0;
    const onHit = h => { if (my !== gen || hits.length >= MAX_HITS) return; hits.push(h); if (hits.length === 1) go(0); const t = performance.now(); if (t - lastUi > 120) { lastUi = t; setCount(); } };
    const onProgress = (p, n, label) => { if (my !== gen) return; const t = performance.now(); if (t - lastUi > 120) { lastUi = t; setNote(n ? `Searching… page ${p} of ${n}` : `Searching… ${label || ''}`.trim()); setCount(); } };
    let res;
    try { res = await adapter.iterate(q, { matchCase: caseBox.checked, cap: MAX_HITS }, onHit, abort.signal, onProgress); }
    catch { res = { total: hits.length }; }
    if (my !== gen) return;
    running = false; setCount();
    setNote(res?.readError ? 'Part of this file could not be read, so the search stopped early.' : res?.notReady ? 'The document is still opening. Try again in a moment.' : res?.noText && !hits.length ? (adapter.note ? 'Nothing to search on screen here.' : 'This document has no searchable text.') : adapter.note);
  }
  function go(i) {
    if (!hits.length) return; cur = ((i % hits.length) + hits.length) % hits.length; setCount();
    Promise.resolve(adapter.reveal(hits[cur], { query, matchCase: caseBox.checked, hits, index: cur })).catch(() => {});
  }
  function step(d) { if (timer) { start(false); return; } if (hits.length) go(cur + d); }
  function closeBar(refocus) {
    clearTimeout(timer); abort?.abort(); gen++; obs?.disconnect(); obs = null;
    try { adapter?.clear?.(); } catch {}
    const s = session, a = adapter; bar?.remove(); bar = null; session = adapter = null; hits = []; cur = -1; query = ''; running = false;
    if (refocus && s?.container.isConnected) { try { if (a?.focus) a.focus(); else { s.container.tabIndex = -1; s.container.focus({ preventScroll: true }); } } catch {} }
  }
  function open(sess) {
    if (!sess || !sess.container.isConnected) return;
    if (sess.notepad?.preferFind?.()) { sess.notepad.openFind(); return; } // text files that can be edited here: the Notepad-style Find / Replace panel (notepad/notepad-ui.mjs) uses the same matcher
    if (bar && session !== sess) closeBar(false);
    if (!bar) {
      session = sess; adapter = detect(sess); mkbar();
      const stage = document.getElementById('hmp-visual-stage') || sess.container.parentElement;
      stage.append(bar); setNote(adapter.note);
      obs = new MutationObserver(() => { if (session && !session.container.isConnected) closeBar(false); }); obs.observe(stage, { childList: true });
    }
    input.focus(); input.select();
  }
  api = { open, close: () => closeBar(false), isOpen: () => !!bar };
  globalThis.hmpDocFind = Object.assign(globalThis.hmpDocFind || {}, { register: (c, a) => registry.set(c, a), unregister: c => registry.delete(c), open, close: api.close, makeMatcher });
  return api;
}
