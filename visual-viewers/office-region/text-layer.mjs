// Transparent, selectable text over a canvas page rendered from PDF.js (drag to select, Ctrl+C, touch long-press).
// Built lazily per displayed page, capped at MAX_CHARS characters, removed together with the page.
const MAX_CHARS = 200000;
let cssDone = false;
function addCss() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmpTextLayer{position:absolute;left:0;top:0;overflow:clip;line-height:1;text-align:initial;transform-origin:0 0;z-index:2;'
    + 'text-size-adjust:none;forced-color-adjust:none;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor)*var(--min-font-size));--min-font-size-inv:calc(1/var(--min-font-size))}'
    + '.hmpTextLayer :is(span,br){color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0 0;-webkit-user-select:text;user-select:text;-moz-user-select:text}'
    + '.hmpTextLayer>:not(.markedContent),.hmpTextLayer .markedContent span:not(.markedContent){--font-height:0;font-size:calc(var(--text-scale-factor)*var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}'
    + '.hmpTextLayer .markedContent{display:contents}.hmpTextLayer ::selection{background:rgba(0,90,200,.35);color:transparent}'
    + '@media print{.hmpTextLayer{display:none!important}}';
  document.head.append(s);
}
// wrap: position:relative element that is as wide as the displayed canvas. Returns {destroy} or null (page keeps working without it).
export async function addPdfTextLayer(pdfjs, page, viewport, wrap) {
  try {
    if (!pdfjs?.TextLayer) return null;
    addCss();
    const tc = await page.getTextContent({ includeMarkedContent: false, disableNormalization: true });
    let chars = 0, n = 0;
    for (const it of tc.items) { chars += (it.str || '').length; n++; if (chars > MAX_CHARS) break; }
    const items = tc.items.slice(0, n);
    if (!items.length) return null;
    const layer = document.createElement('div');
    layer.className = 'hmpTextLayer';
    layer.style.cssText = `width:${viewport.width}px;height:${viewport.height}px;--total-scale-factor:${viewport.scale};--scale-round-x:1px;--scale-round-y:1px`;
    wrap.append(layer);
    const tl = new pdfjs.TextLayer({ textContentSource: { items, styles: tc.styles, lang: tc.lang }, container: layer, viewport });
    await tl.render();
    const fit = () => { const w = wrap.clientWidth; if (w > 0) layer.style.transform = `scale(${w / viewport.width})`; };
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    ro?.observe(wrap); fit();
    return { destroy() { ro?.disconnect(); try { tl.cancel(); } catch {} layer.remove(); } };
  } catch (e) { console.debug('Text layer unavailable:', e); return null; }
}
// Selectable text over a canvas page painted by our own renderer: runs = [{t,x,y,font,s,rot,w}] in page units (w,h = page size).
export function addRunsTextLayer(runs, width, height, wrap) {
  if (!runs?.length || !(width > 0)) return null;
  addCss();
  const layer = document.createElement('div');
  layer.className = 'hmpTextLayer';
  layer.style.cssText = `width:${width}px;height:${height}px`;
  const frag = document.createDocumentFragment();
  // (a run with nm:true is never merged with its neighbours: the paragraph numbers of the text previews are their own clickable text)
  // Glyph-by-glyph painters: merge neighbours on the same line with the same font into one run so copied text stays readable.
  const merged = [];
  for (const r of runs) {
    const p = merged.at(-1), fs0 = parseFloat(/(\d+(?:\.\d+)?)px/.exec(r.font || '')?.[1] || 14) * (r.s || 1);
    if (p && !p.nm && !r.nm && p.font === r.font && p.s === r.s && !r.rot && !p.rot && Math.abs(p.y - r.y) < fs0 * 0.3 && r.x >= p.ex - fs0 * 0.3 && r.x - p.ex < fs0 * 2.5 && p.t.length < 4000) {
      p.t += (r.x - p.ex > fs0 * 0.35 && !/\s$/.test(p.t) ? ' ' : '') + r.t; p.ex = Math.max(p.ex, r.x + (r.w || fs0 * 0.55 * r.t.length));
    } else merged.push({ ...r, ex: r.x + (r.w || fs0 * 0.55 * r.t.length) });
  }
  runs = merged;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i], nx = runs[i + 1];
    const sp = document.createElement('span'), m = /(\d+(?:\.\d+)?)px\s+(.*)$/.exec(r.font || '');
    const fs = (m ? parseFloat(m[1]) : 14) * (r.s || 1);
    sp.textContent = r.t + (!nx || r.nm || Math.abs(nx.y - r.y) > fs * 0.5 ? '\n' :   // (a paragraph number is its own line: no trailing space, so the click-to-edit box does not take it for the start of the paragraph)
       (nx.x > r.x + (r.w || 0) + fs * 0.15 ? ' ' : ''));
    sp.style.cssText = `left:${r.x}px;top:${r.y - (r.base === 'middle' ? fs * 0.5 : r.base === 'alphabetic' || r.base === 'bottom' || r.base === 'ideographic' ? fs * 0.85 : 0)}px;font:${fs}px ${m ? m[2] : 'sans-serif'};line-height:1;transform:rotate(${r.rot || 0}rad)`;
    frag.append(sp);
  }
  layer.append(frag); wrap.append(layer);
  const fit = () => { const w = wrap.clientWidth; if (w > 0) layer.style.transform = `scale(${w / width})`; };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  ro?.observe(wrap); fit();
  return { destroy() { ro?.disconnect(); layer.remove(); } };
}
