// The document views as an adapter for doc-picture.mjs (attachPictures): from a point on the screen to a place in the document
// ("at" of the picture contract) and back. Nothing here owns a second paragraph hit-test: flow documents ask the editor that already
// has one (api.paraAt, implemented next to each editor's own locate in doc-overlay / doc-html-overlay / doc-rebuild-edit).
//   fixed layout  (PDF, slides, ODG pages)  -> { kind:'page', page, x, y }               pt from the page's top-left, page 0-based
//   paged flow    (Word, ODT, HWP/HWPX, RTF...) -> { kind:'flow', para, after, page, x, y }
//   unpaged flow  (HTML, Markdown, text)    -> { kind:'flow', para(line), after, x, y }   x, y from the top-left of the content
// Page size in pt comes from the page itself: data-hmp-pt-w / data-hmp-pt-h, else data-hmp-px-w / -h (CSS px at 96 dpi), else the
// natural CSS width of the page box; the PDF reader gives the page's own size. So zoom and scroll never matter.
const PT = 0.75;
const FIXED = /^(pdf|ppt|pptx|pptm|pps|ppsx|ppsm|pot|potx|potm|odp|otp|fodp|odg|otg|fodg|dvi)$/i;
const HTML = /^x?html?$/i, TEX = /^(tex|ltx|latex)$/i;

export const isFixedExt = ext => FIXED.test(ext || '');
export const scrollerOf = el => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e; return null; };

export function makeDomAdapter({ container, api, file, ext, readText }) {
  const flowOnly = /^(rtf|x?html?|md|markdown|txt|text|tex|ltx|latex)$/i.test(ext || '');
  const fixed = isFixedExt(ext), isHtml = HTML.test(ext || ''), isMdNow = () => !!container.querySelector('.hmpmd-body');
  const html = { scroll: { x: 0, y: 0 }, waiting: new Map(), seq: 0 };
  const frameOf = () => (isHtml ? container.querySelector('iframe') : null);
  const onMsg = e => {
    const d = e.detail; if (!d) return;
    if (d.hmpHtmlView === 'scroll') { html.scroll = { x: d.x || 0, y: d.y || 0 }; listeners.forEach(f => f()); }
    else if (d.hmpHtmlView === 'probed') { const r = html.waiting.get(d.id); if (r) { html.waiting.delete(d.id); r(d); } }
  };
  container.addEventListener('hmp-html-msg', onMsg);

  // ---- pages ---------------------------------------------------------------------------------------------------------
  function pdfPages() {
    const out = [];
    for (const f of container.querySelectorAll('iframe')) {
      let d, app; try { d = f.contentDocument; app = f.contentWindow?.PDFViewerApplication; } catch { continue; }
      if (!d || !app?.pdfViewer) continue;
      const fr = f.getBoundingClientRect(), ox = fr.left + f.clientLeft, oy = fr.top + f.clientTop;
      for (const el of d.querySelectorAll('.page[data-page-number]')) {
        const n = +el.dataset.pageNumber, pv = app.pdfViewer.getPageView?.(n - 1), view = pv?.pdfPage?.view; if (!view) continue;
        let w = view[2] - view[0], h = view[3] - view[1]; if (((pv.rotation || 0) + (pv.pdfPage.rotate || 0)) % 180) [w, h] = [h, w];
        const inner = el.querySelector('.canvasWrapper') || el, r = inner.getBoundingClientRect(); if (!r.width) continue;
        out.push({ index: n - 1, el, rect: { left: r.left + ox, top: r.top + oy, width: r.width, height: r.height }, ptW: w, ptH: h });
      }
    }
    return out;
  }
  function pagesNow() {
    const pdf = pdfPages(); if (pdf.length) return pdf;
    const out = [];
    for (const el of container.querySelectorAll('[data-hmp-page],[data-page],.hmp-dxp,.rtf-paper')) {
      if (el.closest('.hmp-pic-layer')) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const ds = el.dataset, index = ds.hmpPage ? +ds.hmpPage - 1 : ds.page ? +ds.page - 1 : ds.hmpDocxPage ? +ds.hmpDocxPage - 1 : 0;
      const im = el.querySelector(':scope > img'); // pages drawn as a picture of an SVG (HWPX, HWP): the picture's own size is the page size at 96 dpi
      if (im && im.naturalWidth > 0) { const ir = im.getBoundingClientRect(); if (ir.width > 0) { out.push({ index, el, rect: { left: ir.left, top: ir.top, width: ir.width, height: ir.height }, ptW: im.naturalWidth * PT, ptH: im.naturalHeight * PT }); continue; } }
      let ptW, ptH;
      if (ds.hmpPtW && ds.hmpPtH) { ptW = +ds.hmpPtW; ptH = +ds.hmpPtH; }
      else if (ds.hmpPxW) { ptW = +ds.hmpPxW * PT; ptH = ds.hmpPxH ? +ds.hmpPxH * PT : ptW * r.height / r.width; }
      else {
        const cv = el.querySelector('canvas'); // pages drawn from a PDF at 100% (continuous Word / ODF / slide view): the canvas has the page's own size in pt
        if (cv && cv.width > 0 && cv.style.width === '100%' && cv.style.height === 'auto') { ptW = cv.width; ptH = cv.height; }
        else { ptW = (el.offsetWidth || r.width) * PT; ptH = ptW * r.height / r.width; }
      }
      out.push({ index, el, rect: { left: r.left, top: r.top, width: r.width, height: r.height }, ptW, ptH });
    }
    return out;
  }
  const pageNear = (list, cy) => {
    let best = null, bd = 1e12;
    for (const p of list) { const d = cy < p.rect.top ? p.rect.top - cy : cy > p.rect.top + p.rect.height ? cy - p.rect.top - p.rect.height : 0; if (d < bd) { bd = d; best = p; } }
    return best;
  };
  const inPage = (p, cx, cy) => cx >= p.rect.left && cx <= p.rect.left + p.rect.width && cy >= p.rect.top && cy <= p.rect.top + p.rect.height;

  // ---- unpaged views (HTML in its frame, Markdown, plain text) ----------------------------------------------------------
  const textArea = () => { const t = container.querySelector('textarea.hde-text'); return t && !t.hidden && t.isConnected ? t : null; };
  function origin() {
    if (isHtml) { const f = frameOf(); if (!f) return null; const r = f.getBoundingClientRect(); return { left: r.left + f.clientLeft - html.scroll.x, top: r.top + f.clientTop - html.scroll.y, k: 1 / PT }; }
    const ta = textArea(); if (ta) { const r = ta.getBoundingClientRect(); return { left: r.left - ta.scrollLeft, top: r.top - ta.scrollTop, k: 1 / PT }; }
    const body = container.querySelector('.hmpmd-body') || container.querySelector('[data-hmp-edit-surface]') || container, sc = scrollerOf(body) || body, r = sc.getBoundingClientRect();
    return { left: r.left - sc.scrollLeft, top: r.top - sc.scrollTop, k: 1 / PT };
  }
  const lineAnchor = s => String(s ?? '').trim().slice(0, 200);
  async function textHit(cx, cy) { // plain text: the line under the point
    const ta = textArea();
    if (ta) {
      const r = ta.getBoundingClientRect(), cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || 20, pad = parseFloat(cs.paddingTop) || 0;
      const lines = ta.value.split('\n'), idx = Math.max(0, Math.min(lines.length - 1, Math.floor((cy - r.top - pad + ta.scrollTop) / lh)));
      const per = api?.nav?.linesPerSection, sec = api?.nav?.cur || 0, base = Number.isFinite(per) ? sec * per : 0;
      const mid = r.top + pad - ta.scrollTop + (idx + 0.5) * lh;
      return { para: base + idx, anchor: lineAnchor(lines[idx]), after: cy > mid };
    }
    const surface = container.querySelector('[data-hmp-edit-surface]'); if (!surface) return null;
    let row = null; for (const e of document.elementsFromPoint(cx, cy)) if (e.parentElement === surface) { row = e; break; }
    if (!row) { let bd = 1e12; for (const c of surface.children) { const r = c.getBoundingClientRect(), d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0; if (d < bd) { bd = d; row = c; } } }
    if (!row) return null;
    const inp = container.querySelector('input[aria-label="Text block"]'), first = Number(inp?.value) >= 1 ? Number(inp.value) - 1 : 0, r = row.getBoundingClientRect();
    return { para: first + Array.prototype.indexOf.call(surface.children, row), anchor: lineAnchor(row.textContent), after: cy > r.top + r.height / 2 };
  }
  async function mdHit(cx, cy) { // Markdown: the block under the point; para = line where the block starts (or ends, when "after")
    const body = container.querySelector('.hmpmd-body'), mdApi = body?.hmpMdEdit; if (!body || !mdApi?.starts) return null;
    let blk = null; for (const e of document.elementsFromPoint(cx, cy)) { const b = e.closest?.('[data-blk]'); if (b && body.contains(b)) { blk = b; break; } }
    if (!blk) { let bd = 1e12; for (const b of body.querySelectorAll('[data-blk]')) { const r = b.getBoundingClientRect(), d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0; if (d < bd) { bd = d; blk = b; } } }
    if (!blk) return null;
    const n = +blk.dataset.blk, start = mdApi.starts.a[n], len = mdApi.lens.a[n], r = blk.getBoundingClientRect(), after = cy > r.top + r.height / 2;
    if (!Number.isFinite(start) || (mdApi.file?.size || 0) > 8 * 1024 * 1024) return null;
    const head = await mdApi.file.slice(0, start).text(), blockText = await mdApi.file.slice(start, start + len).text();
    const startLine = head.split('\n').length - 1, lines = blockText.replace(/\n+$/, '').split('\n'), endLine = startLine + lines.length - 1;
    return { para: after ? endLine : startLine, anchor: lineAnchor(after ? lines.at(-1) : lines[0]), after };
  }
  function probe(f, x, y) { // the page inside the sandboxed frame answers (html-iframe.mjs): the block at (x, y)
    return new Promise(res => { const id = ++html.seq; html.waiting.set(id, res); setTimeout(() => { if (html.waiting.delete(id)) res(null); }, 1500); try { f.contentWindow.postMessage({ hmpHtmlView: 'probe', id, x, y }, '*'); } catch { res(null); } });
  }
  let srcCache = null;
  async function htmlHit(cx, cy) {
    const f = frameOf(); if (!f) return null; const fr = f.getBoundingClientRect();
    const d = await probe(f, cx - fr.left - f.clientLeft, cy - fr.top - f.clientTop); if (!d) return null;
    if (d.scrollX != null) html.scroll = { x: d.scrollX, y: d.scrollY };
    let src = ''; try { src = await (srcCache ||= (readText ? readText() : file.text())); } catch { src = ''; }
    const words = String(d.text || '').replace(/\s+/g, ' ').trim(), after = d.bottom != null ? cy - fr.top - f.clientTop > (d.top + d.bottom) / 2 : true;
    const find = (needle, from) => { // the words of the page text, with anything that is not a word (tags, spaces) allowed between them
      const ws = needle.split(' ').filter(Boolean).slice(0, 8).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); if (!ws.length) return -1;
      const m = new RegExp(ws.join('(?:\\s|<[^>]*>)+'), 'i').exec(src.slice(from)); return m ? from + m.index : -1;
    };
    const lineAt = i => { let n = 0, j = -1; while ((j = src.indexOf('\n', j + 1)) >= 0 && j < i) n++; return n; };
    let i0 = find(words.slice(0, 60), 0);
    if (i0 < 0 && words.length > 20) i0 = find(words.slice(0, 20), 0);
    if (i0 < 0) return { para: Math.max(0, src.split('\n').length - 1), anchor: '', after: true, miss: true };
    let i1 = i0; if (after) { const tail = words.slice(-40), k = find(tail, i0); if (k >= 0) i1 = k; }
    const L = lineAt(after ? i1 : i0), lines = src.split('\n');
    return { para: L, anchor: lineAnchor(lines[L]), after };
  }

  const pageList = () => pagesNow();
  const ratioOf = (list, p, cy) => { const n = Math.max(1, list.length), pos = Math.max(0, [...list].sort((a, b) => a.index - b.index).findIndex(q => q.index === p.index)); /* page numbers may skip (a lazy view numbers part*1000+n) */ return (pos + Math.min(1, Math.max(0, (cy - p.rect.top) / Math.max(1, p.rect.height)))) / n; };

  const A = {
    flowOnly,
    pages: () => pagesNow(),   // the page list for the picture scanners (ctx.pages): [{ index, el, rect, ptW, ptH }]
    frameDocs() { // the documents of iframes (the PDF reader) that picture presses must be seen in
      const out = [];
      for (const f of container.querySelectorAll('iframe')) { let d; try { d = f.contentDocument; } catch { continue; } if (d) { const r = f.getBoundingClientRect(); out.push({ doc: d, ox: r.left + f.clientLeft, oy: r.top + f.clientTop }); } }
      return out;
    },
    // ---- to the document --------------------------------------------------------------------------------------------
    async locate(cx, cy) {
      const unpaged = !fixed && (isHtml || isMdNow() || !!textArea() || !!container.querySelector('[data-hmp-edit-surface]')) && !pageList().length;
      if (unpaged) {
        const o = origin(); if (!o) return null;
        const hit = isHtml ? await htmlHit(cx, cy) : isMdNow() ? await mdHit(cx, cy) : await textHit(cx, cy);
        if (!hit) return null;
        return { kind: 'flow', para: hit.para, after: hit.after, x: Math.max(0, (cx - o.left) / o.k), y: Math.max(0, (cy - o.top) / o.k), ...(hit.anchor ? { anchor: hit.anchor } : {}) };
      }
      const list = pageList(); if (!list.length) return null;
      const p = list.find(q => inPage(q, cx, cy)) || pageNear(list, cy); if (!p) return null;
      const k = p.rect.width / p.ptW, x = Math.max(0, Math.min(p.ptW, (cx - p.rect.left) / k)), y = Math.max(0, Math.min(p.ptH, (cy - p.rect.top) / k));
      if (fixed) return { kind: 'page', page: p.index, x, y };
      let hit = null; try { hit = await api?.paraAt?.({ x: cx, y: cy, ratio: ratioOf(list, p, cy), page: p.index }); } catch (e) { console.debug('paraAt', e); }
      const at = { kind: 'flow', para: hit?.key ?? null, after: hit?.rect ? cy > hit.rect.top + hit.rect.height / 2 : false, page: p.index, x, y };
      if (TEX.test(ext || '')) { // the typeset page has no source lines: the picture goes to the end of the LaTeX source (before \end{document})
        let src = ''; try { src = await (srcCache ||= (readText ? readText() : file.text())); } catch { src = ''; }
        const lines = src.split('\n'); let L = lines.length - 1; while (L > 0 && !lines[L].trim()) L--;
        at.para = L; at.after = !/\\end\s*\{document\}/.test(lines[L] || ''); at.anchor = lineAnchor(lines[L]);
        at.hint = 'Picture added. In a LaTeX file it goes at the end of the document, before \\end{document}.';
      }
      if (hit?.part) at.part = hit.part;
      return at;
    },
    // ---- back to the screen -----------------------------------------------------------------------------------------
    boxRect(at, w, h) {
      if (at.page != null && (at.kind === 'page' || (at.kind === 'flow' && pageList().length))) {
        const p = pageList().find(q => q.index === at.page); if (!p) return null;
        const k = p.rect.width / p.ptW; return { left: p.rect.left + at.x * k, top: p.rect.top + at.y * k, width: w * k, height: h * k };
      }
      const o = origin(); if (!o || at.x == null) return null;
      return { left: o.left + at.x * o.k, top: o.top + at.y * o.k, width: w * o.k, height: h * o.k };
    },
    pageSize(at) { if (at.page == null) return null; const p = pageList().find(q => q.index === at.page); return p ? { w: p.ptW, h: p.ptH } : null; },
    viewport() {
      const r = container.getBoundingClientRect(); const f = frameOf() || container.querySelector('iframe');
      if (f) { const fr = f.getBoundingClientRect(); return { left: fr.left, top: fr.top, right: fr.right, bottom: fr.bottom, width: fr.width, height: fr.height }; }
      const sc = scrollerOf(container.querySelector('[data-hmp-page],.hmp-dxp,.rtf-paper') || container) ; const sr = sc && container.contains(sc) ? sc.getBoundingClientRect() : r;
      return { left: sr.left, top: sr.top, right: sr.right, bottom: sr.bottom, width: sr.width, height: sr.height };
    },
    subscribe(fn) {
      listeners.add(fn); const hooked = new WeakSet();
      const hook = () => { for (const f of container.querySelectorAll('iframe')) { let d; try { d = f.contentDocument; } catch {} if (d && !hooked.has(d)) { hooked.add(d); d.addEventListener('scroll', fn, true); try { f.contentWindow.addEventListener('resize', fn); } catch {} } } };
      hook(); const t = setInterval(hook, 700);
      return () => { listeners.delete(fn); clearInterval(t); container.removeEventListener('hmp-html-msg', onMsg); };
    },
  };
  const listeners = new Set();
  return A;
}
