// MIT License. Copyright (c) HMP Web contributors.
// Comic book viewer: CBZ (ZIP), CBT (TAR), CBR (RAR), CB7 (7-Zip) - a stack of pictures in natural page order.
// Only the page list is read when a book opens. One or two pages are decoded at a time (the next one is prepared in advance),
// so memory does not depend on the number of pages. Pages the browser cannot decode fall back to the app's own image viewer.
import { naturalCompare, BookError } from './zip-reader.mjs?v=657d68d4';
import { openZipArchive, openTarArchive, openRarArchive } from './archive.mjs?v=cdc8d198';
import { parseXml, find, textOf, clean, decodeText } from './xml-lite.mjs?v=680701cc';

const IMG = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', jfif: 'image/jpeg' };
const extOf = n => (/\.([a-z0-9]+)$/i.exec(n) || [])[1]?.toLowerCase() || '';
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const PREF = 'hmp-comic-prefs', POS = 'hmp-ebook-positions';
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ok */ } } };
const CSS = `.hmpcmx{height:100%;display:flex;flex-direction:column;background:#202124;color:#e8e8e8;font:13px "Segoe UI",system-ui,sans-serif;outline:none}.hmpcmx *{box-sizing:border-box}.hmpcmx [hidden]{display:none!important}
.hmpcmx-bar{flex:none;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 8px;background:#2d2f33;border-bottom:1px solid #45484e}
.hmpcmx-bar button,.hmpcmx-bar select,.hmpcmx-bar input{font:inherit;padding:3px 9px;border:1px solid #55585f;border-radius:5px;background:#3a3d42;color:#eee;min-height:28px;cursor:pointer}
.hmpcmx-bar input[type=number]{width:64px;cursor:text}.hmpcmx-bar button:hover:not(:disabled){border-color:#6aa9ff}.hmpcmx-bar button:disabled{opacity:.45;cursor:default}.hmpcmx-bar button[aria-pressed=true]{background:#2f5fa8;border-color:#6aa9ff}
.hmpcmx-bar button:focus-visible,.hmpcmx-bar select:focus-visible,.hmpcmx-bar input:focus-visible{outline:2px solid #6aa9ff}.hmpcmx-title{flex:1 1 100px;min-width:50px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;font-weight:600}
.hmpcmx-stage{flex:1;min-height:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center;position:relative}.hmpcmx-stage.fit-page,.hmpcmx-stage.fit-height{align-items:center}
.hmpcmx-spread{display:flex;margin:auto;gap:0;align-items:center;justify-content:center;max-width:100%}.hmpcmx-page{display:block;background:#111}
.fit-width .hmpcmx-page{width:100%;height:auto}.fit-width .hmpcmx-spread{width:100%}.fit-width.two .hmpcmx-page{width:50%}
.fit-height .hmpcmx-page{height:var(--sh);width:auto}.fit-page .hmpcmx-page{max-height:var(--sh);max-width:100%;width:auto;height:auto}.fit-page.two .hmpcmx-page{max-width:50%}
.hmpcmx-stage.scrollmode{display:block;text-align:center}.hmpcmx-slot{margin:0 auto 4px;max-width:900px;background:#1a1b1d;position:relative}.hmpcmx-slot img{display:block;width:100%;height:auto}
.hmpcmx-foot{flex:none;padding:3px 10px;font-size:12px;background:#2d2f33;border-top:1px solid #45484e;display:flex;justify-content:space-between;gap:8px}.hmpcmx-msg{margin:auto;padding:24px;text-align:center;max-width:30em}`;

export async function mountComic(file, container, { signal, sniff } = {}) {
  const s = sniff || {};
  let arc;
  const kind = s.kind === 'rar' || s.kind === '7z' ? 'rar' : s.kind === 'tar' ? 'tar' : 'zip'; // 'rar' here means: RAR or 7-Zip (the shared reader sniffs which)
  // A big solid run is unpacked to disk the first time one of its members is needed. While the comic opens (ComicInfo.xml inside the run)
  // the share done shows in a plain status box; once the reader is on screen, in its footer and page area.
  let early = null, progress = p => { if (!early) { early = el('div'); early.style.cssText = 'height:100%;display:flex;align-items:center;justify-content:center;padding:24px;background:#1b1d22;color:#e6e6e6;font:15px "Segoe UI",system-ui,sans-serif;text-align:center'; early.setAttribute('role', 'status'); container.append(early); } early.textContent = 'Unpacking this big comic… ' + Math.round(clamp(p, 0, 1) * 100) + '%'; };
  arc = kind === 'rar' ? await openRarArchive(file, { signal, onProgress: p => progress?.(p) }) : kind === 'tar' ? await openTarArchive(file, { signal }) : await openZipArchive(file, { signal });
  if (arc.packed) throw new BookError('rar-packed', 'This comic uses RAR compression.');
  const pages = arc.entries.filter(e => IMG[extOf(e.name)] && !/(^|\/)(__MACOSX\/|\.)/.test(e.name)).map(e => e.name).sort(naturalCompare);
  if (!pages.length) throw new BookError('empty', 'No pictures were found in this comic archive.');
  const N = pages.length;
  let info = {}; const infoName = arc.entries.find(e => /(^|\/)ComicInfo\.xml$/i.test(e.name))?.name;
  if (infoName) { try { const x = parseXml(decodeText(await arc.bytes(infoName))), g = k => clean(textOf(find(x, k) || '')); info = { title: g('Title'), series: g('Series'), number: g('Number'), writer: g('Writer'), manga: g('Manga') }; } catch { /* metadata is optional */ } }
  early?.remove(); early = null;
  const title = [info.series, info.number && '#' + info.number, info.title].filter(Boolean).join(' ') || file.name.replace(/\.[^.]+$/, '');

  if (!document.getElementById('hmpcmx-css')) document.head.append(el('style', { id: 'hmpcmx-css', textContent: CSS }));
  const prefs = Object.assign({ fit: 'page', spread: false, mode: 'pages', rtl: /RightToLeft/i.test(info.manga || '') }, store.get(PREF) || {});
  if (/RightToLeft/i.test(info.manga || '')) prefs.rtl = true;
  const key = [file.name, file.size, file.lastModified].join('|');
  let cur = Math.min(N - 1, Math.max(0, (store.get(POS) || {})[key]?.pg ?? 0)), disposed = false, token = 0; const urls = new Map(); // page index -> {url, blob}
  const root = el('section', { className: 'hmpcmx', tabIndex: 0 }); root.setAttribute('aria-label', 'Comic book: ' + title);
  const bPrev = el('button', { type: 'button', textContent: '◀ Prev', title: 'Previous page' }), bNext = el('button', { type: 'button', textContent: 'Next ▶', title: 'Next page' });
  const num = el('input', { type: 'number', min: '1', max: String(N), value: '1' }); num.setAttribute('aria-label', 'Page number');
  const tot = el('span', { textContent: '/ ' + N });
  const selFit = el('select'); selFit.setAttribute('aria-label', 'Fit'); for (const [v, t] of [['page', 'Fit page'], ['width', 'Fit width'], ['height', 'Fit height'], ['orig', 'Original size']]) selFit.append(el('option', { value: v, textContent: t }));
  const selMode = el('select'); selMode.setAttribute('aria-label', 'Layout'); for (const [v, t] of [['pages', 'Page by page'], ['scroll', 'Scroll']]) selMode.append(el('option', { value: v, textContent: t }));
  const bSpread = el('button', { type: 'button', textContent: 'Two pages', title: 'Show two pages side by side' }), bRtl = el('button', { type: 'button', textContent: 'Right to left', title: 'Right-to-left reading (manga)' });
  const bar = el('div', { className: 'hmpcmx-bar' }, bPrev, bNext, el('label', {}, 'Page '), num, tot, el('div', { className: 'hmpcmx-title', textContent: title }), selFit, selMode, bSpread, bRtl); bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Comic controls');
  const stage = el('div', { className: 'hmpcmx-stage' }); stage.tabIndex = -1;
  const footL = el('span'), footR = el('span', { textContent: [info.writer, N + ' pages'].filter(Boolean).join(' - ') }); footL.setAttribute('role', 'status');
  root.append(bar, stage, el('div', { className: 'hmpcmx-foot' }, footL, footR)); container.append(root);
  selFit.value = prefs.fit; selMode.value = prefs.mode;
  progress = p => { if (!disposed) { const t = 'Unpacking this big comic… ' + Math.round(clamp(p, 0, 1) * 100) + '%'; footL.textContent = t; if (!stage.firstChild || stage.firstChild.className === 'hmpcmx-msg') stage.replaceChildren(el('div', { className: 'hmpcmx-msg', textContent: t })); } };
  const save = () => store.set(PREF, { fit: prefs.fit, spread: prefs.spread, mode: prefs.mode, rtl: prefs.rtl });
  const savePos = () => { const all = store.get(POS) || {}; delete all[key]; all[key] = { pg: cur }; for (const k of Object.keys(all).slice(0, Math.max(0, Object.keys(all).length - 300))) delete all[k]; store.set(POS, all); };

  async function urlFor(i) {
    if (urls.has(i)) return urls.get(i);
    const name = pages[i], p = (async () => { const b = await arc.blob(name, IMG[extOf(name)]); return { url: URL.createObjectURL(b), blob: b, name }; })();
    urls.set(i, p); return p;
  }
  function drop(keep) { for (const [i, p] of urls) if (!keep.has(i)) { urls.delete(i); p.then(v => URL.revokeObjectURL(v.url)).catch(() => { }); } }
  const sh = () => (stage.clientHeight - 4) + 'px';
  function pageImg(v, i) { // an <img>; a picture the browser cannot decode is shown through the app's image viewer instead
    const im = el('img', { className: 'hmpcmx-page', alt: 'Page ' + (i + 1), src: v.url, decoding: 'async' }); im.draggable = false;
    im.addEventListener('error', () => fallback(im, v, i), { once: true }); return im;
  }
  async function fallback(im, v, i) {
    const mount = globalThis.hmpVisualViewers?.get(extOf(v.name)), host = el('div'); host.style.cssText = 'position:relative;width:100%;height:' + sh() + ';min-width:60vw'; im.replaceWith(host);
    try { if (typeof mount === 'function') { const f = new File([v.blob], v.name.split('/').pop(), { type: IMG[extOf(v.name)] }); await mount(f, host, { signal }); } else host.textContent = 'This page could not be shown.'; } catch { host.textContent = 'This page could not be shown.'; }
  }
  const isRtl = () => prefs.rtl;
  function spreadAt(i) { return prefs.spread && prefs.mode === 'pages' && i > 0 && i + 1 < N ? [i, i + 1] : [i]; }
  async function render(keepScroll) {
    const my = ++token; stage.className = 'hmpcmx-stage fit-' + prefs.fit + (prefs.spread ? ' two' : '') + (prefs.mode === 'scroll' ? ' scrollmode' : ''); stage.style.setProperty('--sh', sh());
    if (prefs.mode === 'scroll') return renderScroll(my);
    let group = spreadAt(cur); // two-page pairs are (1,2) (3,4)... the cover (page 0) is alone
    if (group.length === 2 && cur % 2 === 0) { cur = Math.max(1, cur - 1); group = spreadAt(cur); }
    let why = ''; const vs = await Promise.all(group.map(urlFor).map(p => p.catch(e => { why = ['no-disk', 'window-too-big', 'too-big'].includes(e?.code) ? e.message : why; return null; })));
    if (my !== token || disposed) return;
    const sp = el('div', { className: 'hmpcmx-spread' }), imgs = vs.map((v, k) => v ? pageImg(v, group[k]) : el('div', { className: 'hmpcmx-msg', textContent: why || 'This page could not be shown.' }));
    if (group.length === 2 && isRtl()) imgs.reverse();
    sp.append(...imgs); stage.replaceChildren(sp); stage.scrollTop = 0; stage.scrollLeft = 0;
    // landscape first page of a pair: show it alone
    if (group.length === 2) await Promise.all(imgs.map(im => im.decode?.().catch(() => { })));
    if (my !== token || disposed) return;
    if (group.length === 2) { const first = imgs[isRtl() ? 1 : 0]; if (first.naturalWidth > first.naturalHeight) { sp.replaceChildren(first); } }
    const keep = new Set(group); const nxt = Math.min(N - 1, group.at(-1) + 1); keep.add(nxt); keep.add(Math.max(0, group[0] - 1)); drop(keep); urlFor(nxt).catch(() => { });
    ui();
  }
  let io = null;
  function renderScroll(my) {
    io?.disconnect(); stage.replaceChildren(); const slots = [];
    for (let i = 0; i < N; i++) { const sl = el('div', { className: 'hmpcmx-slot' }); sl.dataset.i = String(i); sl.style.minHeight = '60vh'; slots.push(sl); stage.append(sl); }
    io = new IntersectionObserver(async es => {
      for (const e of es) {
        const sl = e.target, i = Number(sl.dataset.i);
        if (e.isIntersecting) { if (sl.firstChild) continue; try { const v = await urlFor(i); if (disposed || my !== token) return; const im = pageImg(v, i); im.addEventListener('load', () => { sl.style.minHeight = ''; }, { once: true }); sl.replaceChildren(im); } catch (e) { sl.textContent = ['no-disk', 'window-too-big', 'too-big'].includes(e?.code) ? e.message : 'This page could not be shown.'; } }
        else if (sl.firstChild) { sl.style.minHeight = sl.offsetHeight + 'px'; sl.replaceChildren(); const p = urls.get(i); urls.delete(i); p?.then(v => URL.revokeObjectURL(v.url)).catch(() => { }); }
      }
      const mid = stage.getBoundingClientRect(), vis = slots.find(sl => { const r = sl.getBoundingClientRect(); return r.bottom > mid.top + mid.height / 3; }); if (vis) { cur = Number(vis.dataset.i); ui(true); }
    }, { root: stage, rootMargin: '1500px 0px' });
    for (const sl of slots) io.observe(sl);
    slots[cur]?.scrollIntoView({ block: 'start' }); ui(true);
  }
  function ui(fromScroll) {
    const g = spreadAt(cur); num.value = String(cur + 1); footL.textContent = g.length === 2 ? `Pages ${g[0] + 1}-${g[1] + 1} of ${N}` : `Page ${cur + 1} of ${N}`;
    bPrev.disabled = cur <= 0; bNext.disabled = (g.at(-1) ?? cur) >= N - 1; bSpread.setAttribute('aria-pressed', String(prefs.spread)); bRtl.setAttribute('aria-pressed', String(prefs.rtl)); bSpread.disabled = prefs.mode === 'scroll'; selFit.disabled = prefs.mode === 'scroll';
    savePos();
  }
  function go(i) { i = clamp(i, 0, N - 1); if (prefs.mode === 'scroll') { cur = i; stage.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'start' }); ui(true); } else { cur = i; render(); } }
  function step(dir) { // dir: +1 forward in reading order
    const g = spreadAt(cur); if (dir > 0) go((g.at(-1) ?? cur) + 1); else go(cur - 1);
  }
  bPrev.onclick = () => step(-1); bNext.onclick = () => step(1);
  num.onchange = () => go(parseInt(num.value, 10) - 1 || 0);
  num.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(parseInt(num.value, 10) - 1 || 0); root.focus(); } });
  selFit.onchange = () => { prefs.fit = selFit.value; save(); render(); };
  selMode.onchange = () => { prefs.mode = selMode.value; save(); render(); };
  bSpread.onclick = () => { prefs.spread = !prefs.spread; save(); render(); };
  bRtl.onclick = () => { prefs.rtl = !prefs.rtl; save(); render(); };
  root.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,select')) return;
    const l = e.key === 'ArrowLeft', r = e.key === 'ArrowRight'; let used = true;
    if (prefs.mode === 'scroll') { if (e.key === 'Home') go(0); else if (e.key === 'End') go(N - 1); else used = false; }
    else if (r) step(isRtl() ? -1 : 1); else if (l) step(isRtl() ? 1 : -1);
    else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) { const st = stage; if (st.scrollTop + st.clientHeight < st.scrollHeight - 4 && e.key !== 'PageDown') used = false; else step(1); }
    else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) step(-1);
    else if (e.key === 'Home') go(0); else if (e.key === 'End') go(N - 1);
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  });
  stage.addEventListener('click', e => { if (prefs.mode !== 'pages' || e.target.closest('input,select,button')) return; const r = stage.getBoundingClientRect(), left = e.clientX - r.left < r.width / 2; step(left === isRtl() ? 1 : -1); });
  const ro = new ResizeObserver(() => { if (!disposed && prefs.fit === 'height' || prefs.fit === 'page') stage.style.setProperty('--sh', sh()); }); ro.observe(stage);
  container.hmpBook = { get state() { return { page: cur, pages: N, fit: prefs.fit, spread: prefs.spread, rtl: prefs.rtl, mode: prefs.mode, title }; }, go, step, root, stage, comic: true };
  container.hmpPrintNow = async () => {
    const g = spreadAt(cur), vs = await Promise.all(g.map(urlFor)); const f = el('iframe'); f.style.cssText = 'position:fixed;left:-9999px;width:800px;height:600px;border:0'; document.body.append(f);
    f.srcdoc = '<!doctype html><style>@page{margin:8mm}body{margin:0}img{display:block;max-width:100%;max-height:96vh;margin:0 auto}</style>' + vs.map(v => '<img src="' + v.url + '">').join('');
    await new Promise(r => { f.onload = r; }); try { f.contentWindow.focus(); f.contentWindow.print(); } finally { setTimeout(() => f.remove(), 2000); } return true;
  };
  urlFor(0).then(v => { if (!disposed) { container.hmpBookCover = v.blob; container.dispatchEvent(new CustomEvent('hmp-ebook-cover', { detail: v.blob })); } }).catch(() => { });
  await render();
  try { root.focus({ preventScroll: true }); } catch { /* ok */ }
  const close = () => { if (disposed) return; disposed = true; token++; io?.disconnect(); ro.disconnect(); for (const p of urls.values()) p.then(v => URL.revokeObjectURL(v.url)).catch(() => { }); urls.clear(); delete container.hmpPrintNow; delete container.hmpBook; root.remove(); arc.dispose?.(); };
  signal?.addEventListener('abort', close, { once: true }); if (signal?.aborted) close();
  return close;
}
