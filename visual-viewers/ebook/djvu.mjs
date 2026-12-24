// MIT License. Copyright (c) HMP Web contributors.
// DjVu viewer: one page at a time (the container reader in djvu-doc.mjs reads only the page being shown), page buttons, page number box, fit width / page / height,
// zoom, arrow keys, remembered page. Pages made of a JB2 bitonal layer (scanned books) are drawn for real; the colour / photo wavelet layers (IW44) are not drawn yet
// and a friendly note says so. A page that cannot be drawn at all shows a note instead of a blank screen.
import { openDjvu, DjvuError } from './djvu-doc.mjs';

const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const PREF = 'hmp-djvu-prefs', POS = 'hmp-ebook-positions';
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ok */ } } };
const CSS = `.hmpdjv{height:100%;display:flex;flex-direction:column;background:#202124;color:#e8e8e8;font:13px "Segoe UI",system-ui,sans-serif;outline:none}.hmpdjv *{box-sizing:border-box}.hmpdjv [hidden]{display:none!important}
.hmpdjv-bar{flex:none;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 8px;background:#2d2f33;border-bottom:1px solid #45484e}
.hmpdjv-bar button,.hmpdjv-bar select,.hmpdjv-bar input{font:inherit;padding:3px 9px;border:1px solid #55585f;border-radius:5px;background:#3a3d42;color:#eee;min-height:28px;cursor:pointer}.hmpdjv-bar input{width:5em;cursor:text}
.hmpdjv-bar button:disabled{opacity:.45;cursor:default}.hmpdjv-title{flex:1;min-width:6em;text-align:center;opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hmpdjv-stage{flex:1;min-height:0;overflow:auto;display:flex;align-items:flex-start;background:#303134;scrollbar-width:thin;scrollbar-color:#6b6e75 #303134}.hmpdjv-stage canvas{position:static;inset:auto;touch-action:auto;display:block;margin:auto;background:#fff;box-shadow:0 0 8px #0008}
.hmpdjv-foot{flex:none;padding:3px 10px;font-size:12px;background:#2d2f33;border-top:1px solid #45484e;display:flex;justify-content:space-between;gap:8px}.hmpdjv-msg{margin:auto;padding:24px;text-align:center;max-width:30em;line-height:1.5}`;
const MAX_CANVAS = 16e6; // pixels: bigger pages are averaged down

export async function mountDjvu(file, container, { signal } = {}) {
  let doc;
  try { doc = await openDjvu(file, { signal }); }
  catch (e) { if (e?.name === 'AbortError') throw e; if (e instanceof DjvuError) throw Object.assign(new Error(e.message), { name: 'BookError', code: e.code === 'indirect' ? 'djvu-indirect' : 'corrupt' }); throw Object.assign(new Error('This DjVu file looks damaged.'), { name: 'BookError', code: 'corrupt' }); }
  const N = doc.count;
  if (!document.getElementById('hmpdjv-css')) document.head.append(el('style', { id: 'hmpdjv-css', textContent: CSS }));
  const prefs = Object.assign({ fit: 'width', zoom: 100 }, store.get(PREF) || {});
  const key = [file.name, file.size, file.lastModified].join('|');
  let cur = clamp((store.get(POS) || {})[key]?.pg ?? 0, 0, N - 1), disposed = false, token = 0, info = null, status = '';
  const root = el('section', { className: 'hmpdjv', tabIndex: 0 }); root.setAttribute('aria-label', 'DjVu book: ' + file.name);
  const bPrev = el('button', { type: 'button', textContent: '◀ Prev', title: 'Previous page (Left arrow)' }), bNext = el('button', { type: 'button', textContent: 'Next ▶', title: 'Next page (Right arrow)' });
  const num = el('input', { type: 'number', min: '1', max: String(N), value: '1' }); num.setAttribute('aria-label', 'Page number');
  const selFit = el('select'); selFit.setAttribute('aria-label', 'Fit'); for (const [v, t] of [['width', 'Fit width'], ['page', 'Fit page'], ['height', 'Fit height'], ['zoom', 'Zoom']]) selFit.append(el('option', { value: v, textContent: t }));
  const bZ1 = el('button', { type: 'button', textContent: '−', title: 'Zoom out' }), bZ2 = el('button', { type: 'button', textContent: '+', title: 'Zoom in' });
  const bar = el('div', { className: 'hmpdjv-bar' }, bPrev, bNext, el('label', {}, 'Page '), num, el('span', { textContent: '/ ' + N }), el('div', { className: 'hmpdjv-title', textContent: file.name.replace(/\.[^.]+$/, '') }), selFit, bZ1, bZ2); bar.setAttribute('role', 'toolbar');
  const stage = el('div', { className: 'hmpdjv-stage' }); stage.tabIndex = -1;
  const footL = el('span'), footR = el('span'); footL.setAttribute('role', 'status');
  root.append(bar, stage, el('div', { className: 'hmpdjv-foot' }, footL, footR)); container.append(root);
  selFit.value = prefs.fit;
  const save = () => store.set(PREF, { fit: prefs.fit, zoom: prefs.zoom });
  const savePos = () => { const all = store.get(POS) || {}; delete all[key]; all[key] = { pg: cur }; for (const k of Object.keys(all).slice(0, Math.max(0, Object.keys(all).length - 300))) delete all[k]; store.set(POS, all); };

  function paintCounts(p) { // a very large page (over 64 MP) arrives already reduced: cells hold black-pixel counts
    const m = p.mask, w = m.rw, h = m.rh, s2 = m.scale * m.scale, cv = el('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'), im = g.createImageData(w, h), d = im.data, c = m.counts;
    for (let i = 0; i < w * h; i++) { const v = 255 - Math.round(255 * Math.min(1, c[i] / s2)); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
    g.putImageData(im, 0, 0); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Page ' + (cur + 1)); return cv;
  }
  function paint(p) { // the mask (1 = black) to a canvas; very large pages are averaged down so memory stays small
    if (p.mask?.counts) return paintCounts(p);
    const W = p.width, H = p.height, s = Math.max(1, Math.ceil(Math.sqrt(W * H / MAX_CANVAS))), w = Math.ceil(W / s), h = Math.ceil(H / s);
    const cv = el('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d'), im = g.createImageData(w, h), d = im.data, bits = p.mask?.bits;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 255;
      if (bits) { let c = 0, m = 0; for (let yy = 0; yy < s; yy++) { const Y = y * s + yy; if (Y >= H) break; for (let xx = 0; xx < s; xx++) { const X = x * s + xx; if (X >= W) break; c += bits[Y * W + X]; m++; } } v = 255 - Math.round(255 * c / Math.max(1, m)); }
      const o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
    }
    g.putImageData(im, 0, 0); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Page ' + (cur + 1)); return cv;
  }
  function size(cv) {
    const sw = stage.clientWidth - 16, sh = stage.clientHeight - 16, r = cv.width / cv.height; let w;
    if (prefs.fit === 'width') w = sw; else if (prefs.fit === 'height') w = sh * r; else if (prefs.fit === 'page') w = Math.min(sw, sh * r); else w = Math.min(cv.width, 1200) * prefs.zoom / 100;
    cv.style.width = Math.max(40, Math.round(w)) + 'px'; cv.style.height = 'auto';
  }
  async function render() {
    const my = ++token; num.value = String(cur + 1); ui();
    let p;
    try { p = await doc.page(cur); } catch (e) { if (my !== token || disposed) return; console.warn('[HMP] djvu page failed', e); stage.replaceChildren(el('div', { className: 'hmpdjv-msg', textContent: e instanceof DjvuError ? e.message : 'This page could not be decoded.' })); info = null; status = 'This page could not be shown'; ui(); return; }
    if (my !== token || disposed) return;
    info = { width: p.width, height: p.height, layers: p.layers, chunks: p.chunks };
    if (!p.mask) {
      const photo = p.unsupported === 'photo';
      stage.replaceChildren(el('div', { className: 'hmpdjv-msg', textContent: photo ? "This DjVu page is a photo or colour picture, and that page type isn't supported yet. Pages made of scanned text open normally." : 'This DjVu page has nothing to show.' }));
      status = photo ? 'Picture page: not supported yet' : 'Empty page'; ui(); return;
    }
    const cv = paint(p); size(cv); stage.replaceChildren(cv); stage.scrollTop = 0; stage.scrollLeft = 0;
    status = p.layers.length ? `${p.width} × ${p.height} · colour and photo layers are not drawn yet (text and line art are)` : `${p.width} × ${p.height}`; if (p.mask.counts) status += ' · very large page, shown at reduced size'; ui();
  }
  function ui() { footL.textContent = `Page ${cur + 1} of ${N}`; footR.textContent = status; bPrev.disabled = cur <= 0; bNext.disabled = cur >= N - 1; bZ1.disabled = bZ2.disabled = prefs.fit !== 'zoom'; savePos(); }
  function go(i) { i = clamp(i | 0, 0, N - 1); if (i === cur && stage.firstChild) return; cur = i; status = ''; render(); }
  bPrev.onclick = () => go(cur - 1); bNext.onclick = () => go(cur + 1);
  num.onchange = () => go((parseInt(num.value, 10) || 1) - 1);
  num.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go((parseInt(num.value, 10) || 1) - 1); root.focus(); } });
  selFit.onchange = () => { prefs.fit = selFit.value; save(); const cv = stage.querySelector('canvas'); if (cv) size(cv); ui(); };
  const zoom = f => { prefs.zoom = clamp(Math.round(prefs.zoom * f), 25, 400); save(); const cv = stage.querySelector('canvas'); if (cv) size(cv); };
  bZ1.onclick = () => zoom(1 / 1.25); bZ2.onclick = () => zoom(1.25);
  root.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,select')) return; let used = true;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') go(cur + 1); else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(cur - 1);
    else if (e.key === 'Home') go(0); else if (e.key === 'End') go(N - 1); else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  });
  const ro = new ResizeObserver(() => { const cv = stage.querySelector('canvas'); if (cv && !disposed) size(cv); }); ro.observe(stage);
  container.hmpBook = { get state() { return { page: cur, pages: N, fit: prefs.fit, djvu: true, info, status }; }, go, root, stage, djvu: true };
  await render();
  try { root.focus({ preventScroll: true }); } catch { /* ok */ }
  const close = () => { if (disposed) return; disposed = true; token++; ro.disconnect(); stage.replaceChildren(); root.remove(); delete container.hmpBook; };
  signal?.addEventListener('abort', close, { once: true }); if (signal?.aborted) close();
  return close;
}
