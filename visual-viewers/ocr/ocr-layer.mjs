// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Invisible text layer for the PDF viewer: for every drawn page a div of real DOM text (transparent colour, positioned
// and scaled over each recognised line) so drag-selection, Ctrl+C, the browser's find and the app's document find work on a
// scanned page. Nothing visible is painted except (a) the normal selection highlight and (b) lines the user has edited,
// which show a white box with the new words (a preview of what Save writes). Styles are set through the CSSOM because the
// PDF.js viewer's content-security-policy forbids style sheets and style attributes injected as markup.
const FONT = '"Noto Sans CJK KR","Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo","NanumGothic",system-ui,sans-serif';
const measureCtx = (() => { try { return document.createElement('canvas').getContext('2d'); } catch { return null; } })();
const widthOf = (text, px) => { if (!measureCtx) return text.length * px * 0.8; measureCtx.font = px + 'px ' + FONT; return measureCtx.measureText(text).width; };
export const LAYER_CLASS = 'hmp-ocr-layer';

/** attachLayer({app, store, onEdit}) -> {refresh(pageIndex), refreshAll(), destroy()}
 *  app: the viewer's PDFViewerApplication (inside the frame). */
export function attachLayer({ app, store, onEdit }) {
  const win = app.appConfig?.appContainer?.ownerDocument?.defaultView || window;
  let off = false;
  const bus = app.eventBus;
  const onRendered = (e) => { if (!off) void renderPage(e.pageNumber - 1, e.source); };
  bus.on('pagerendered', onRendered);
  async function renderPage(i, pv) {
    pv = pv || app.pdfViewer.getPageView(i);
    if (!pv?.div || !pv.viewport) return;
    const old = pv.div.querySelector('.' + LAYER_CLASS); old?.remove();
    const rec = await store.get(i);
    if (off || !rec || !rec.lines.length || !pv.div.isConnected) return;
    const doc = pv.div.ownerDocument, vp = pv.viewport, edits = store.editsOf(i);
    const layer = doc.createElement('div'); layer.className = 'hmp-rb ' + LAYER_CLASS; layer.dataset.hmpOcrPage = String(i + 1); layer.setAttribute('lang', 'ko');
    const S = layer.style;
    S.position = 'absolute'; S.left = '0'; S.top = '0'; S.width = '100%'; S.height = '100%'; S.overflow = 'hidden'; S.pointerEvents = 'none'; S.zIndex = '3'; S.margin = '0'; S.padding = '0';
    S.userSelect = 'text'; S.setProperty('-moz-user-select', 'text'); S.lineHeight = '1'; S.whiteSpace = 'pre'; S.textAlign = 'left'; S.cursor = 'text';
    const frag = doc.createDocumentFragment();
    rec.lines.forEach((l, k) => {
      const shown = edits?.has(k) ? edits.get(k) : l[0];
      const x = l[1] / 10, y = l[2] / 10, w = l[3] / 10, h = l[4] / 10, th = l[5] / 100 * Math.PI / 180;
      const c = vp.convertToViewportPoint(x, y), p = vp.convertToViewportPoint(x + Math.cos(th), y + Math.sin(th));
      const phi = Math.atan2(p[1] - c[1], p[0] - c[0]), sc = vp.scale, W = w * sc, H = h * sc;
      const px = Math.max(4, H * 0.72), nat = widthOf(shown || ' ', px), kx = Math.max(0.2, Math.min(5, W / Math.max(1, nat)));
      const lcx = c[0] - (W / 2) * Math.cos(phi), lcy = c[1] - (W / 2) * Math.sin(phi);
      const sp = doc.createElement('span'), s = sp.style;
      sp.textContent = shown; sp.dataset.k = String(k);
      s.position = 'absolute'; s.left = lcx + 'px'; s.top = (lcy - H / 2) + 'px'; s.height = H + 'px'; s.lineHeight = H + 'px'; s.fontSize = px + 'px'; s.fontFamily = FONT;
      s.transformOrigin = '0 50%'; s.transform = `rotate(${phi}rad) scaleX(${kx})`; s.whiteSpace = 'pre'; s.pointerEvents = 'auto'; s.cursor = 'text';
      if (edits?.has(k)) { s.color = '#000'; s.background = '#fff'; s.width = Math.max(W / kx, nat) + 'px'; } else { s.color = 'transparent'; }
      sp.addEventListener('mousedown', (e) => { sp._down = [e.clientX, e.clientY]; });
      sp.addEventListener('mouseup', (e) => {
        if (e.button !== 0 || !sp._down) return;
        const moved = Math.hypot(e.clientX - sp._down[0], e.clientY - sp._down[1]); sp._down = null;
        const sel = doc.getSelection();
        if (moved < 4 && (!sel || sel.isCollapsed) && e.detail === 1) beginEdit(i, k, rec, sp, { x: lcx, y: lcy, W, H, phi, px });
      });
      frag.append(sp);
      // line breaks: a new text line starts a new row when copied; boxes on the same row stay on one line with a tab
      const nxt = rec.lines[k + 1];
      frag.append(doc.createTextNode(nxt && nxt[7] === 0 ? '\t' : '\n'));
    });
    layer.append(frag);
    pv.div.append(layer);
  }
  function beginEdit(i, k, rec, span, g) {
    const doc = span.ownerDocument, original = rec.lines[k][0], cur = store.editsOf(i)?.has(k) ? store.editsOf(i).get(k) : original;
    const inp = doc.createElement('input'), s = inp.style;
    inp.type = 'text'; inp.value = cur; inp.className = 'hmp-rb'; inp.setAttribute('aria-label', 'Edit recognised text');
    s.position = 'absolute'; s.left = g.x + 'px'; s.top = (g.y - g.H / 2 - 2) + 'px'; s.height = (g.H + 4) + 'px'; s.width = Math.max(g.W + 8, 120) + 'px'; s.boxSizing = 'border-box';
    s.font = g.px + 'px ' + FONT; s.padding = '0 2px'; s.margin = '0'; s.border = '1px solid #1a6fd6'; s.background = '#fff'; s.color = '#000'; s.zIndex = '9'; s.pointerEvents = 'auto';
    s.transformOrigin = '0 50%'; s.transform = `rotate(${g.phi}rad)`;
    span.parentNode.append(inp); inp.focus(); inp.select();
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      const v = inp.value; inp.remove();
      if (ok && v !== cur) { store.edit(i, k, v, original); onEdit?.(store.editCount); void renderPage(i); }
    };
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
    inp.addEventListener('keyup', (e) => e.stopPropagation()); inp.addEventListener('mousedown', (e) => e.stopPropagation()); inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('blur', () => finish(true));
  }
  return {
    refresh(i) { const pv = app.pdfViewer.getPageView(i); if (pv && pv.renderingState === 3) void renderPage(i, pv); },
    refreshAll() { const n = app.pdfViewer.pagesCount | 0; for (let i = 0; i < n; i++) { const pv = app.pdfViewer.getPageView(i); if (pv && pv.renderingState === 3 && pv.div?.isConnected) void renderPage(i, pv); } },
    destroy() { off = true; bus.off('pagerendered', onRendered); try { for (const d of app.appConfig.appContainer.ownerDocument.querySelectorAll('.' + LAYER_CLASS)) d.remove(); } catch { /* frame gone */ } },
  };
}
