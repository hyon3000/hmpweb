// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Text recognition (OCR) for scanned PDFs in the PDF viewer. Loaded lazily by pdf-viewer-dev2.mjs after a PDF is open.
// Flow: sample a few pages -> if the document looks scanned, a slim bar asks permission -> on consent the model files are
// downloaded (cached), pages are recognised one at a time (nearest to the reading position first) in a worker, results go to
// IndexedDB (ocr-store.mjs) and become an invisible DOM text layer (ocr-layer.mjs). Save writes the text into a copy of the
// file (ocr-pdf-write.mjs). The original file is never modified. Nothing is uploaded.
import { looksScanned } from './ocr-detect.mjs?v=edf617e4';
import { docKeyOf, openStore } from './ocr-store.mjs?v=d1a35df9';
import { attachLayer } from './ocr-layer.mjs?v=e44712d5';

const MAX_PIXELS = 16_000_000, TARGET_DPI = 200;
const declined = new Set(), prompted = new Set(); // per file name + size, this session only
const FRIENDLY_FAIL = 'Text recognition could not start. The document still opens normally.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** attachOcr({frame, root, file, signal}) -> {destroy()} ; `root` is the viewer section (the bar is inserted above the frame). */
export function attachOcr({ frame, root, container, file, signal }) {
  let destroyed = false, session = null;
  const start = async () => {
    for (let i = 0; i < 400 && !destroyed; i++) { // wait for the viewer application
      const app = frame.contentWindow?.PDFViewerApplication;
      if (app?.initialized && app.eventBus) return app;
      await sleep(50);
    }
    return null;
  };
  (async () => {
    const app = await start(); if (!app || destroyed) return;
    const onLoaded = () => { if (!destroyed) void begin(app); };
    app.eventBus.on('documentloaded', onLoaded);
    session = { app, onLoaded };
    if (app.pdfDocument) onLoaded();
  })().catch((e) => console.debug('OCR attach', e));
  let current = null;
  async function begin(app) {
    current?.destroy(); current = null;
    const f = frame.contentWindow.HMPPdfBridge?.getFile?.() || file;
    if (!f) return;
    const c = createController({ app, root, frame, file: f, container });
    current = c; c.init().catch((e) => console.debug('OCR init', e));
  }
  signal?.addEventListener('abort', () => api.destroy(), { once: true });
  const api = { destroy() { destroyed = true; try { session?.app.eventBus.off('documentloaded', session.onLoaded); } catch { /* gone */ } current?.destroy(); current = null; } };
  return api;
}

function createController({ app, root, frame, file, container }) {
  const pdf = app.pdfDocument, pdfjs = frame.contentWindow.pdfjsLib, N = pdf.numPages;
  const abort = new AbortController();
  const fileKey = file.name + '|' + file.size;
  let store = null, layer = null, engine = null, bar = null, chip = null, running = false, paused = false, stopped = false, destroyed = false;
  let includeBox = null, restoreDownload = null, note = '', findTimer = 0, findReg = false, findToken = 0;
  const el = (tag, style, text) => { const e = document.createElement(tag); if (style) Object.assign(e.style, style); if (text) e.textContent = text; return e; };
  const btn = (text, fn, primary) => { const b = el('button', { font: '13px system-ui,sans-serif', padding: '3px 10px', cursor: 'pointer', color: '#111', border: '1px solid #6b7686', borderRadius: '4px', background: primary ? '#cfe3ff' : '#fff' }, text); b.type = 'button'; b.addEventListener('click', () => Promise.resolve().then(fn).catch((e) => console.debug('OCR button', e))); return b; };
  const barBase = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '6px 10px', flex: '0 0 auto', background: '#e9edf3', color: '#111', font: '13px system-ui,sans-serif', borderBottom: '1px solid #b9c2d0' };
  const mount = (node) => { bar?.remove(); bar = node; if (node) root.insertBefore(node, frame); };

  async function init() {
    store = openStore(await docKeyOf(file)); await store.ready; store.setTotal(N);
    if (destroyed) return;
    layer = attachLayer({ app, store, onEdit: () => updateChip() });
    hookSave();
    findTimer = setInterval(() => { if (store.meta.done > 0) void registerFind(); }, 1500);
    if (store.meta.done > 0) { // this file was recognised before: the text is simply there
      layer.refreshAll();
      showChip();
      return;
    }
    if (declined.has(fileKey) || prompted.has(fileKey)) return;
    // first page drawn, then a short idle, then the cheap sample
    await new Promise((res) => { if (app.pdfViewer.getPageView(0)?.renderingState === 3) res(); else { const h = () => { app.eventBus.off('pagerendered', h); res(); }; app.eventBus.on('pagerendered', h); setTimeout(res, 4000); } });
    await sleep(500); if (destroyed) return;
    let r; try { r = await looksScanned(pdf, pdfjs, { signal: abort.signal }); } catch { return; }
    if (destroyed || !r.scanned) return;
    prompted.add(fileKey);
    showConsent();
  }

  function showConsent() {
    const b = el('div', barBase);
    b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Text recognition');
    b.append(el('span', { flex: '1 1 320px' }, 'This document looks scanned, so its text can’t be selected or searched yet. Run text recognition (OCR)? It runs on your device in the background; nothing is uploaded.'),
      el('span', { color: '#445', fontSize: '12px' }, 'Languages: Korean + English'),
      btn('Run text recognition', () => { mount(null); void run(); }, true),
      btn('Not now', () => { declined.add(fileKey); mount(null); }));
    mount(b);
  }

  function showChip() {
    const b = el('div', { ...barBase, padding: '4px 10px', gap: '6px' }); chip = { b, text: el('span', { flex: '1 1 260px' }), pause: null, stop: null };
    chip.pause = btn('Pause', () => { paused = !paused; chip.pause.textContent = paused ? 'Resume' : 'Pause'; updateChip(); });
    chip.stop = btn('Stop', () => { stopped = true; engine?.dispose(); engine = null; updateChip(); });
    chip.cont = btn('Continue recognising', () => { void run(); });
    chip.save = btn('Save with text', () => { app.downloadOrSave?.(); });
    includeBox = el('input'); includeBox.type = 'checkbox'; includeBox.checked = true;
    const lab = el('label', { display: 'inline-flex', gap: '4px', alignItems: 'center', cursor: 'pointer', fontSize: '12px' }); lab.append(includeBox, document.createTextNode('Include recognised text when saving'));
    chip.lab = lab; chip.close = btn('Hide', () => mount(null));
    b.append(chip.text, chip.pause, chip.stop, chip.cont, chip.save, lab, chip.close);
    mount(b); updateChip();
  }
  function updateChip() {
    if (!chip || destroyed) return;
    const done = store.meta.done, ed = store.editCount;
    const finished = done >= N || (store.meta.stoppedAt > 0);
    chip.pause.hidden = chip.stop.hidden = !running; chip.cont.hidden = running || finished;
    chip.save.hidden = chip.lab.hidden = done === 0;
    if (running) chip.text.textContent = note || (paused ? `Paused at page ${done} of ${N}` : `Recognising text… page ${Math.min(N, done + 1)} of ${N}`);
    else if (store.meta.stoppedAt) chip.text.textContent = `Text recognition stopped at page ${store.meta.stoppedAt}: the stored text limit was reached.`;
    else if (finished) chip.text.textContent = `Text recognised on ${done} page${done === 1 ? '' : 's'}.` + (ed ? ` ${ed} edit${ed === 1 ? '' : 's'}.` : '') + ' Select, copy or search it like normal text.' + (note ? ' ' + note : '');
    else chip.text.textContent = `Recognised ${done} of ${N} pages.` + (stopped ? ' Stopped.' : '') + (note ? ' ' + note : '');
  }

  // ---- the recognition loop ----
  const nextPage = () => {
    const cur = (app.pdfViewer.currentPageNumber || 1) - 1; let best = -1, bd = 1e9;
    // nearest to the reading position first, then outward (forward preferred); O(N) over a tiny typed check per step is fine up to thousands
    const have = new Set(store.meta.pages);
    for (let d = 0; d < N; d++) { for (const i of [cur + d, cur - d - 1]) if (i >= 0 && i < N && !have.has(i) && !skip.has(i)) return i; }
    void best; void bd; return -1;
  };
  const skip = new Set();
  async function run() {
    if (running || destroyed) return;
    running = true; paused = false; stopped = false; note = ''; if (!chip) showChip(); else mount(chip.b);
    updateChip();
    try {
      const { createOcrEngine, OCR_DOWNLOAD_MB } = await import('./ocr-engine.mjs?v=abafdad4');
      note = `Downloading text-recognition data (${OCR_DOWNLOAD_MB} MB)…`; updateChip();
      engine = createOcrEngine({ onDownload: (a, t) => { note = `Downloading text-recognition data (${Math.round(t / 1048576)} MB)… ${Math.round(a / t * 100)}%`; updateChip(); } });
      await engine.start(); note = ''; updateChip();
      while (!stopped && !destroyed) {
        while (paused && !stopped && !destroyed) await sleep(200);
        if (stopped || destroyed) break;
        const i = nextPage(); if (i < 0) break;
        const ok = await doPage(i);
        if (ok === 'limit') break;
        updateChip(); await sleep(40); // breathing room: keeps scrolling and typing smooth
      }
    } catch (e) {
      console.debug('OCR run', e);
      if (!destroyed && !stopped) { note = e?.message === FRIENDLY_FAIL || !store.meta.done ? FRIENDLY_FAIL : 'Text recognition paused: ' + (e?.friendly ? e.message : 'something went wrong. What was recognised so far is kept.'); }
    } finally {
      running = false; try { engine?.dispose(); } catch { /* done */ } engine = null; await store?.flush(); updateChip();
    }
  }

  async function doPage(i) {
    const page = await pdf.getPage(i + 1);
    let canvas = null;
    try {
      const [x0, y0, x1, y1] = page.view; const base = page.getViewport({ scale: 1 });
      const scale = Math.min(TARGET_DPI / 72, Math.sqrt(MAX_PIXELS / Math.max(1, base.width * base.height)));
      const vp = page.getViewport({ scale });
      // pages that already carry real text are left alone
      const tc = await page.getTextContent(); let chars = 0; for (const it of tc.items) if (typeof it.str === 'string') chars += it.str.replace(/\s+/g, '').length;
      if (chars >= 8) { await store.put({ i, view: [x0, y0, x1, y1], lines: [] }); return 'text'; }
      canvas = frame.contentDocument.createElement('canvas'); canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
      const res = await engine.recognize(canvas, { maxSide: Math.max(1280, Math.min(2000, Math.round(Math.max(canvas.width, canvas.height) * 0.65))) });
      const sx = canvas.width / vp.width; // device pixel ratio of the canvas vs viewport units (1 here)
      const lines = res.lines.map((l) => {
        const cx = l.cx / sx, cy = l.cy / sx, a = (l.a || 0) * Math.PI / 180;
        const p0 = vp.convertToPdfPoint(cx, cy), p1 = vp.convertToPdfPoint(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10);
        const th = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI;
        return [l.t, Math.round(p0[0] * 10), Math.round(p0[1] * 10), Math.round(l.w / sx / scale * 10), Math.round(l.h / sx / scale * 10), Math.round(th * 100), Math.round(l.c * 100), l.nl === false ? 0 : 1];
      });
      const ok = await store.put({ i, view: [x0, y0, x1, y1], lines });
      if (!ok) return 'limit';
      layer?.refresh(i);
      return 'ok';
    } catch (e) {
      if (e?.name === 'RenderingCancelledException') return 'cancel';
      if (stopped || destroyed) return 'cancel';
      if (e?.why !== undefined || e?.message === FRIENDLY_FAIL) throw e;
      console.debug('OCR page', i, e); skip.add(i); return 'skip'; // one bad page never stops the rest
    } finally { if (canvas) { canvas.width = 1; canvas.height = 1; } page.cleanup?.(); }
  }

  // ---- document-wide find (Ctrl+F): the app's find (doc-find.mjs) gets a data adapter that also reads the recognised text ----
  async function registerFind() {
    const hf = globalThis.hmpDocFind; if (findReg || !hf?.register || !container) return;
    findReg = true; clearInterval(findTimer);
    try {
      const df = await import('../doc-find.mjs?v=34b30e57'), inner = df.pdfAdapter(frame);
      const textOf = (rec) => df.nfc(rec.lines.map((l, k) => l[0] + (k + 1 < rec.lines.length ? (rec.lines[k + 1][7] === 0 ? '\t' : '\n') : '')).join(''));
      hf.register(container, {
        focus: inner.focus,
        async iterate(query, opts, onHit, signal, onProgress) {
          const re = df.makeMatcher(query, opts.matchCase); if (!re) return { total: 0 };
          let n = 0, chars = 0;
          for (let p = 1; p <= N; p++) {
            if (signal.aborted) return { total: n };
            let text = '', ocr = false;
            const rec = store.meta.pages.includes(p - 1) ? await store.get(p - 1) : null;
            if (rec && rec.lines.length) { text = textOf(rec); ocr = true; }
            else { let page = null; try { page = await pdf.getPage(p); const tc = await page.getTextContent(); text = df.nfc(tc.items.map((it) => (typeof it.str === 'string' ? it.str + (it.hasEOL ? '\n' : '') : '')).join('')); } catch { /* skipped */ } finally { try { page?.cleanup(); } catch { /* ok */ } } }
            chars += text.length; let ord = 0;
            for (const m of df.matchesIn(text, re)) { onHit({ page: p, ord: ord++, ocr }); if (++n >= opts.cap) return { total: n, capped: true }; }
            onProgress?.(p, N); if (p % 25 === 0) await df.tick();
          }
          return { total: n, chars, noText: chars === 0 };
        },
        async reveal(hit, ctx) {
          if (!hit.ocr) return inner.reveal(hit, ctx);
          const my = ++findToken; try { app.pdfViewer.currentPageNumber = hit.page; } catch { return false; }
          const re = df.makeMatcher(ctx.query, ctx.matchCase), d = frame.contentDocument;
          for (let i = 0; i < 40 && my === findToken; i++) {
            const lay = app.pdfViewer.getPageView(hit.page - 1)?.div?.querySelector('.hmp-ocr-layer');
            if (lay && lay.querySelector('span')) { const all = df.rangesInDom(lay, d, re, 500), cur = all[hit.ord]?.range; df.paint(d, all.map((x) => x.range), cur); if (cur) df.scrollToRange(cur); return true; }
            await sleep(100);
          }
          return false;
        },
        clear() { findToken++; inner.clear(); },
      });
    } catch (e) { findReg = false; console.debug('OCR find adapter', e); }
  }

  // ---- saving ----
  function hookSave() {
    const dm = app.downloadManager; if (!dm || dm.__hmpOcr) return;
    const orig = dm.download.bind(dm); dm.__hmpOcr = true;
    dm.download = async (data, url, filename, isAttachment) => {
      try {
        const want = store && store.meta.done > 0 && ((includeBox ? includeBox.checked : true) || store.editCount > 0);
        if (want) {
          const src = data ? new Blob([data], { type: 'application/pdf' }) : file;
          const w = await import('./ocr-pdf-write.mjs?v=9a781986');
          const r = await w.writeOcrText(src, {
            pageIndices: [...store.meta.pages].sort((a, b) => a - b), includeText: includeBox ? includeBox.checked : true,
            getPage: async (i) => {
              const rec = await store.get(i); if (!rec) return null; const ed = store.editsOf(i);
              return { lines: rec.lines.map((l, k) => ({ t: l[0], x: l[1] / 10, y: l[2] / 10, w: l[3] / 10, h: l[4] / 10, a: l[5] / 100, c: l[6] / 100, e: ed?.has(k) ? ed.get(k) : undefined })) };
            },
            loadEditFont: async () => { const rel = 'assets/fonts/nanum/NanumGothic-Regular.ttf'; const r2 = globalThis.hmpFetchAsset ? await globalThis.hmpFetchAsset(rel) : await fetch(globalThis.hmpAssetUrl ? globalThis.hmpAssetUrl(rel) : new URL('../../' + rel, import.meta.url).href); if (!r2.ok) throw new Error('font'); return r2.arrayBuffer(); },
            onProgress: (p) => { note = `Saving… ${p}%`; updateChip(); }, signal: abort.signal,
          });
          note = r.notes.join(' '); updateChip();
          const name = String(filename || 'document.pdf').replace(/\.pdf$/i, '') + ' (searchable).pdf';
          return orig(r.blob, url, name, isAttachment);
        }
      } catch (e) {
        console.debug('OCR save', e); note = e?.friendly ? e.message + ' The normal copy was saved instead.' : 'The recognised text could not be added, so the normal copy was saved instead.'; updateChip();
      }
      return orig(data, url, filename, isAttachment);
    };
    restoreDownload = () => { dm.download = orig; dm.__hmpOcr = false; };
  }

  return {
    init,
    // for the app-wide document find and tests
    textOfPage: async (i) => { const r = await store?.get(i); return r ? r.lines.map((l) => l[0]).join('\n') : ''; },
    destroy() { destroyed = true; stopped = true; clearInterval(findTimer); try { globalThis.hmpDocFind?.unregister?.(container); } catch { /* ok */ } abort.abort(); try { engine?.dispose(); } catch { /* done */ } layer?.destroy(); restoreDownload?.(); bar?.remove(); store?.close(); },
  };
}
