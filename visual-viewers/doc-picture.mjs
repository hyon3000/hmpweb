// Place pictures in any document: drag a picture file onto the page (or paste it, or use "Insert picture…"), put it where you want it,
// move / resize it, and save. Loaded on the FIRST drop, paste or button press (never at startup). The original file is never changed;
// every picture is one entry 'pic:<n>' of the shared edit store (doc-edit.mjs makeStore), so Undo, Redo, Revert all and the
// "Edited — Save as…" chip work like they do for text edits. Save As hands the pictures to the writer of the file type.
//
// PICTURE (the contract shared with the writers; PNG or JPEG bytes only, never re-encoded after this point):
//   { image: { bytes: Uint8Array, mime: 'image/png' | 'image/jpeg', pxWidth, pxHeight, name }, width, height /* pt */,
//     at: { kind: 'flow', para, after, page?, x?, y? } | { kind: 'page', page, x, y } | { kind: 'cell', sheet, row, col, dx, dy } }
//
// ADAPTER INTERFACE (what a view must give to attachPictures; the document views are in doc-picture-dom.mjs, a spreadsheet grid
// writes its own, see the end of this comment):
//   attachPictures(container, {
//     store,                              // the shared edit store (makeStore)
//     toast(text),                        // one friendly line for the user
//     onChange?(),                        // optional: called after a picture was added / moved / removed
//     locate(clientX, clientY) -> Promise<at | null>,   // the `at` of a point on the view (null: not on a page / cell)
//     boxRect(at, w, h) -> {left, top, width, height} | null,   // client rectangle of a w x h pt picture at `at` (null: not on screen now)
//     pageSize?(at) -> {w, h} | null,     // page size in pt, to keep the picture on the page and half the page wide at most
//     viewport?() -> DOMRect,             // visible area of the view (default: container); pictures are clipped to it
//     subscribe?(fn) -> unsubscribe,      // call fn when the view scrolls / zooms / redraws, so the pictures follow
//   }) -> { add(file, clientX, clientY), dropped({files, uri, html, x, y}), pick(), pasted(files), refresh(), relayout(), select(key),
//           deselect(), count(), destroy() }
//   A spreadsheet grid: locate() returns {kind:'cell', sheet, row, col, dx, dy} from its own cell hit-test, boxRect() the cell's
//   rectangle plus (dx, dy) scaled to screen pixels; pt are 1/72 inch at 100% zoom.
import { prepareImage } from './doc-picture-image.mjs?v=c81773d3';
import { isImageFile } from './doc-picture-keys.mjs?v=a9f103c9';

import { PIC, isPicKey, picturesOf, textKindOf, PICK_ACCEPT, editsOf } from './doc-picture-keys.mjs?v=a9f103c9';
export { PIC, isPicKey, picturesOf, textKindOf, editsOf };
export const LIMITS = { count: 60, bytes: 96 * 1024 * 1024, textBytes: 8 * 1024 * 1024 };
export const HINT_SAVE_FIRST = 'Save the picture to your computer first, then drag the file here.';
export const MSG_STATUS = 'Drag to move · corners to resize · Delete to remove';
export const MSG_NO_WRITER = "Pictures can't be saved in this file type yet.";
const PT = 0.75; // pt per CSS pixel at 96 dpi

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmp-pic-layer{position:fixed;inset:0;z-index:7;pointer-events:none;overflow:hidden}'
    + '.hmp-pic{position:fixed;box-sizing:border-box;pointer-events:auto;touch-action:none;cursor:move;user-select:none;-webkit-user-select:none;-moz-user-select:none;outline:none}'
    + '.hmp-pic>img{display:block;width:100%;height:100%;pointer-events:none;-webkit-user-drag:none;user-select:none}'
    + '.hmp-pic[data-sel]{outline:1px solid #1a6fd6}'
    + '.hmp-pic>i{position:absolute;width:8px;height:8px;box-sizing:border-box;background:#fff;border:1px solid #1a6fd6;display:none}'
    + '.hmp-pic[data-sel]>i{display:block}.hmp-pic>i[data-h=nw]{left:-4px;top:-4px;cursor:nwse-resize}.hmp-pic>i[data-h=ne]{right:-4px;top:-4px;cursor:nesw-resize}'
    + '.hmp-pic>i[data-h=sw]{left:-4px;bottom:-4px;cursor:nesw-resize}.hmp-pic>i[data-h=se]{right:-4px;bottom:-4px;cursor:nwse-resize}'
    + '.hmp-pic-status{position:fixed;z-index:13;transform:translateX(-50%);font:13px system-ui,sans-serif;padding:4px 10px;border-radius:4px;background:#1a3d6e;color:#fff;box-shadow:0 1px 4px #0004;pointer-events:none;white-space:nowrap}'
    + '.hmp-pic-shield{position:fixed;z-index:30;background:rgba(26,111,214,.10);outline:3px dashed #1a6fd6;outline-offset:-3px;display:flex;align-items:center;justify-content:center;font:600 16px system-ui,sans-serif;color:#0d4a99}';
  document.head.append(s);
}
const nextN = store => { let m = 0; for (const k of store.edits.keys()) if (isPicKey(k)) m = Math.max(m, +k.slice(PIC.length) || 0); return m + 1; };
const sizeOf = store => { let n = 0, b = 0; for (const [k, v] of store.edits) if (isPicKey(k)) { n++; b += v.image?.bytes?.length || 0; } return { n, b }; };

export function attachPictures(container, A) {
  css();
  const { store } = A, toast = t => A.toast?.(t);
  const layer = Object.assign(document.createElement('div'), { className: 'hmp-pic-layer' });
  const status = Object.assign(document.createElement('div'), { className: 'hmp-pic-status', textContent: MSG_STATUS, hidden: true });
  status.setAttribute('role', 'status');
  document.body.append(layer, status);
  const els = new Map(), urls = new Map(); // key -> element; bytes -> object URL
  let sel = null, dead = false, raf = 0, drag = null;
  const vp = () => { const r = (A.viewport ? A.viewport() : container.getBoundingClientRect()); return r; };
  const urlOf = bytes => { let u = urls.get(bytes); if (!u) { u = URL.createObjectURL(new Blob([bytes])); urls.set(bytes, u); } return u; };
  const pxPerPt = at => { const r = A.boxRect(at, 100, 100); return r ? r.width / 100 : 0; };

  function buildEl(key, pic) {
    const w = document.createElement('div'); w.className = 'hmp-pic'; w.dataset.key = key; w.tabIndex = 0; w.setAttribute('role', 'img'); w.setAttribute('aria-label', 'Picture ' + (pic.image.name || ''));
    const img = new Image(); img.alt = ''; img.draggable = false; img.src = urlOf(pic.image.bytes); w.append(img);
    for (const h of ['nw', 'ne', 'sw', 'se']) { const i = document.createElement('i'); i.dataset.h = h; w.append(i); }
    w.addEventListener('pointerdown', e => down(e, key, w));
    w.addEventListener('keydown', e => keys(e, key));
    layer.append(w); return w;
  }
  function paint() {
    raf = 0; if (dead) return;
    const v = vp(); layer.style.clipPath = `inset(${Math.max(0, v.top)}px ${Math.max(0, innerWidth - v.right)}px ${Math.max(0, innerHeight - v.bottom)}px ${Math.max(0, v.left)}px)`;
    const seen = new Set();
    for (const [key, pic] of store.edits) {
      if (!isPicKey(key)) continue; seen.add(key);
      let w = els.get(key); if (!w) { w = buildEl(key, pic); els.set(key, w); }
      if (drag && drag.key === key) continue; // the box follows the pointer meanwhile
      const r = A.boxRect(pic.at, pic.width, pic.height);
      if (!r) { w.style.display = 'none'; continue; }
      w.style.display = ''; w.style.left = r.left + 'px'; w.style.top = r.top + 'px'; w.style.width = r.width + 'px'; w.style.height = r.height + 'px';
      if (w.firstChild.src !== urlOf(pic.image.bytes)) w.firstChild.src = urlOf(pic.image.bytes);
    }
    for (const [key, w] of els) if (!seen.has(key)) { w.remove(); els.delete(key); if (sel === key) sel = null; }
    for (const [key, w] of els) { if (key === sel) w.dataset.sel = '1'; else delete w.dataset.sel; }
    const s = sel && els.get(sel);
    if (s && s.style.display !== 'none') { const r = s.getBoundingClientRect(); status.hidden = false; status.style.left = Math.min(innerWidth - 150, Math.max(150, v.left + v.width / 2)) + 'px'; status.style.top = Math.max(4, v.top + 6) + 'px'; } else status.hidden = true;
  }
  const relayout = () => { if (!raf && !dead) raf = requestAnimationFrame(paint); };
  const refresh = () => { paint(); };
  const unsub = A.subscribe?.(relayout);
  addEventListener('resize', relayout); addEventListener('scroll', relayout, true);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null; ro?.observe(container);
  const mo = new MutationObserver(ms => { if (ms.some(m => !layer.contains(m.target) && m.target !== status)) relayout(); }); mo.observe(container, { childList: true, subtree: true });
  const tick = setInterval(() => { if (!dead && els.size) relayout(); }, 600);

  const select = key => { sel = key; paint(); els.get(key)?.focus({ preventScroll: true }); };
  const deselect = () => { sel = null; paint(); };
  const change = (key, before, after) => { store.group([{ key, before, after }]); A.onChange?.(); paint(); };
  const wantsOut = e => { if (!sel || dead) return; const t = e.target; if (t?.closest?.('.hmp-pic')) return; deselect(); };
  document.addEventListener('pointerdown', wantsOut, true);

  // ---- move and resize with the pointer (mouse or finger) ----
  function down(e, key, w) {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (sel !== key) { sel = key; paint(); }
    w.focus({ preventScroll: true });
    const pic = store.edits.get(key), r = w.getBoundingClientRect(), h = e.target?.dataset?.h || null;
    drag = { key, h, x0: e.clientX, y0: e.clientY, r0: { left: r.left, top: r.top, width: r.width, height: r.height }, pic, moved: false };
    try { w.setPointerCapture(e.pointerId); } catch {}
    const move = ev => {
      const dx = ev.clientX - drag.x0, dy = ev.clientY - drag.y0; if (Math.abs(dx) + Math.abs(dy) > 1) drag.moved = true;
      let { left, top, width, height } = drag.r0;
      if (!h) { left += dx; top += dy; }
      else {
        const ratio = drag.r0.width / Math.max(1, drag.r0.height), east = h.includes('e'), south = h.includes('s');
        let nw = Math.max(12, east ? drag.r0.width + dx : drag.r0.width - dx), nh = Math.max(12, south ? drag.r0.height + dy : drag.r0.height - dy);
        if (!ev.shiftKey) { // keep the shape: follow the bigger change
          const sw = nw / drag.r0.width, sh = nh / drag.r0.height, s = Math.abs(sw - 1) >= Math.abs(sh - 1) ? sw : sh; nw = Math.max(12, drag.r0.width * s); nh = nw / ratio;
        }
        width = nw; height = nh; if (!east) left = drag.r0.left + drag.r0.width - nw; if (!south) top = drag.r0.top + drag.r0.height - nh;
      }
      Object.assign(w.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' }); drag.cur = { left, top, width, height };
    };
    const up = async () => {
      w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', up); w.removeEventListener('pointercancel', up);
      const d = drag; drag = null;
      if (d.moved && d.cur) {
        try {
          const at = await A.locate(d.cur.left + 0.5, d.cur.top + 0.5), k = at && pxPerPt(at);
          if (at && k) { const next = { ...d.pic, at: keepOnPage(at, d.cur.width / k, d.cur.height / k), width: d.cur.width / k, height: d.cur.height / k }; change(d.key, d.pic, next); }
        } catch (err) { console.debug('picture move', err); }
      }
      paint();
    };
    w.addEventListener('pointermove', move); w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up);
  }
  function keepOnPage(at, w, h) {
    const ps = A.pageSize?.(at); if (!ps || at.x == null) return at;
    const x = Math.max(0, Math.min(at.x, Math.max(0, ps.w - w))), y = Math.max(0, Math.min(at.y, Math.max(0, ps.h - h)));
    return { ...at, x, y };
  }
  // ---- keyboard: arrows nudge (Shift = bigger steps), Delete removes, Enter / Escape finish ----
  function keys(e, key) {
    const pic = store.edits.get(key); if (!pic) return;
    const step = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (mv) {
      e.preventDefault(); e.stopPropagation(); const at = pic.at;
      const next = at.kind === 'cell' ? { ...at, dx: (at.dx || 0) + mv[0], dy: (at.dy || 0) + mv[1] } : { ...at, x: (at.x || 0) + mv[0], y: (at.y || 0) + mv[1] };
      store.typing(key, { ...pic, at: next }); A.onChange?.(); paint();
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); store.flush(); change(key, store.edits.get(key), undefined); sel = null; paint(); }
    else if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); store.flush(); deselect(); }
  }
  // Delete / Enter also work when the focus is somewhere else on the page (but never while typing in a field).
  const onDocKey = e => {
    if (!sel || dead || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = document.activeElement; if (a && a !== document.body && a.closest?.('input,textarea,select,[contenteditable=""],[contenteditable=true]')) return;
    if (a?.closest?.('.hmp-pic')) return;
    if (['Delete', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) keys(e, sel);
  };
  document.addEventListener('keydown', onDocKey, true);

  // ---- adding ----
  async function add(file, cx, cy, opt = {}) {
    const { n, b } = sizeOf(store);
    if (n >= LIMITS.count) { toast('That is a lot of pictures for one document. Save this copy first, then continue in the new file.'); return null; }
    let prep; try { prep = await prepareImage(file, file.name); } catch (e) { toast(e?.friendly ? e.message : "This picture can't be read here. Try a PNG or JPEG copy of it."); return null; }
    if (b + prep.image.bytes.length > LIMITS.bytes) { toast('The pictures in this document are getting very large. Save this copy first, then continue in the new file.'); return null; }
    let at = await A.locate(cx, cy);
    if (!at) { toast('Drop the picture on a page of the document.'); return null; }
    const ps = A.pageSize?.(at);
    let w = prep.image.pxWidth * PT, h = prep.image.pxHeight * PT; // natural size at 96 dpi
    const cap = ps ? ps.w / 2 : Math.max(60, vp().width * PT / 2);
    if (w > cap) { h = h * cap / w; w = cap; }
    if (opt.center) { const k = pxPerPt(at); if (k && at.kind !== 'cell') at = { ...at, x: (at.x || 0) - w / 2, y: (at.y || 0) - h / 2 }; }
    at = keepOnPage(at, w, h);
    const key = PIC + nextN(store), pic = { image: prep.image, width: w, height: h, at };
    change(key, undefined, pic); select(key);
    toast(prep.note || at.hint || 'Picture added. Drag it to move it, or press Delete to remove it.');
    return key;
  }
  async function dropped({ files = [], uri = '', html = '', x, y }) {
    const imgs = files.filter(isImageFile);
    if (imgs.length) { let i = 0; for (const f of imgs) { await add(f, x + i * 18, y + i * 18); i++; } return true; }
    // A picture dragged from a web page: the file itself was not given, so try its address (only addresses this page may read).
    let u = (uri || '').split(/\r?\n/).find(l => l && !l.startsWith('#')) || '';
    if (!u && html) { const m = /<img[^>]+src\s*=\s*["']([^"']+)["']/i.exec(html); if (m) u = m[1]; }
    if (u) {
      try {
        const abs = new URL(u, location.href);
        if (abs.protocol === 'data:' || abs.protocol === 'blob:' || abs.origin === location.origin) {
          const res = await fetch(abs.href); if (res.ok) { const b = await res.blob(); if (/^image\//.test(b.type) || isImageFile({ name: abs.pathname })) { await add(Object.assign(b, { name: decodeURIComponent(abs.pathname.split('/').pop() || 'picture') }), x, y); return true; } }
        }
      } catch { /* fall through to the hint */ }
    }
    toast(HINT_SAVE_FIRST); return false;
  }
  function pick() {
    const inp = Object.assign(document.createElement('input'), { type: 'file', accept: PICK_ACCEPT, multiple: true });
    inp.style.cssText = 'position:fixed;left:-9999px'; document.body.append(inp);
    const done = () => inp.remove();
    inp.addEventListener('change', async () => { const fs = [...inp.files]; done(); const v = vp(); let i = 0; for (const f of fs) { if (isImageFile(f)) await add(f, v.left + v.width / 2 + i * 18, v.top + Math.min(v.height / 2, 240) + i * 18, { center: true }); else toast("That file is not a picture. Choose a PNG, JPEG or similar picture file."); i++; } });
    inp.addEventListener('cancel', done); inp.click();
  }
  async function pasted(files) { // also used for files chosen with the Insert picture button: placed in the middle of what is on screen
    const v = vp(); let i = 0; for (const f of files) { if (!isImageFile(f)) { toast('That file is not a picture. Choose a PNG, JPEG or similar picture file.'); continue; } await add(f, v.left + v.width / 2 + i * 18, v.top + Math.min(v.height / 2, 240) + i * 18, { center: true }); i++; } }

  paint();
  return {
    add, dropped, pick, pasted, refresh, relayout, select, deselect, count: () => sizeOf(store).n,
    get selected() { return sel; },
    destroy() { dead = true; cancelAnimationFrame(raf); clearInterval(tick); unsub?.(); removeEventListener('resize', relayout); removeEventListener('scroll', relayout, true); ro?.disconnect(); mo.disconnect(); document.removeEventListener('pointerdown', wantsOut, true); document.removeEventListener('keydown', onDocKey, true); layer.remove(); status.remove(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); },
  };
}

// ---- Save As helpers (used by doc-edit.mjs; the writers are separate modules written by others) ----
const friendlyErr = m => Object.assign(new Error(m), { friendly: true, hmpFriendly: true });
// A writer module that is not there (yet), or that fails to load, must not break Save As: say so in plain words.
export async function writer(path) {
  try { return await import(path); } catch (e) { console.debug('picture writer unavailable', path, e); throw friendlyErr(MSG_NO_WRITER); }
}
// Zip packages (docx pptx odf hwpx odg): pictures go into the parts that the text edits already changed. rep = Map(part -> bytes).
// `parts` = the editor's own part list (names in the order the editor numbers them: a paragraph id is '<index in parts>:<n>'), so ids
// survive split / merged / removed paragraphs; `names` = every part name of the package (saves probing for missing parts).
export async function zipAddPictures(kind, rep, readOriginal, pictures, { parts, names, edits } = {}) {
  const m = await writer('./doc-picture-xml.mjs'); if (typeof m.addPictures !== 'function') throw friendlyErr(MSG_NO_WRITER);
  const original = async name => { try { return (await readOriginal(name)) ?? null; } catch { return null; } };
  const getPart = async name => (rep.has(name) ? rep.get(name) : await original(name));
  let more; try { more = await m.addPictures(kind, getPart, pictures, { ...(parts ? { parts } : {}), ...(edits ? { edits } : {}), ...(names ? { names: [...new Set([...names, ...rep.keys()])] } : {}), original }); } catch (e) { console.debug('addPictures failed', e); throw friendlyErr(e?.friendly || e?.code ? e.message : 'The pictures could not be added to this file.'); }
  for (const [k, v] of more) rep.set(k, v);
}
export async function flatOdfAddPictures(xmlText, pictures, { edits } = {}) {
  const m = await writer('./doc-picture-xml.mjs'); if (typeof m.addPicturesFlatOdf !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.addPicturesFlatOdf(xmlText, pictures, edits ? { edits } : {}); } catch (e) { console.debug('addPicturesFlatOdf failed', e); throw friendlyErr(e?.friendly || e?.code ? e.message : 'The pictures could not be added to this file.'); }
}
export async function pdfWithPictures(file, pictures, opt) {
  const m = await writer('./rebuild/pdf/pdf-pictures.mjs'); if (typeof m.savePdfWithPictures !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.savePdfWithPictures(file, pictures, opt); } catch (e) { console.debug('savePdfWithPictures failed', e); throw friendlyErr(e?.friendly || e?.code ? e.message : 'The pictures could not be added to this PDF.'); }
}
export async function dviAsPdf(source, pictures) {
  const m = await writer('./rebuild/pdf/pdf-pictures.mjs'); if (typeof m.saveDviAsPdf !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.saveDviAsPdf(source, pictures); } catch (e) { console.debug('saveDviAsPdf failed', e); throw friendlyErr('The pictures could not be added to this file.'); }
}
// The ids the text writer takes ('line:<n>'): the views give a bare 0-based line number (after remapLines); this is the one place that
// turns it into the writer's own id. A line past the last real line (the empty piece after a final newline) means "after the last line".
export function textPlaces(text, pictures) {
  const real = Math.max(1, text.split('\n').length - (text.endsWith('\n') ? 1 : 0));
  return pictures.map(p => {
    if (typeof p.at?.para !== 'number') return p;
    const past = p.at.para >= real;
    return { ...p, at: { ...p.at, para: 'line:' + (past ? real - 1 : p.at.para), ...(past ? { after: true } : {}) } };
  });
}
export async function textWithPictures(kind, text, pictures, opt) {
  const m = await writer('./rebuild/text/text-pictures.mjs?v=55d03ece'); if (typeof m.saveTextWithPictures !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.saveTextWithPictures(kind, text, textPlaces(text, pictures), opt); } catch (e) { console.debug('saveTextWithPictures failed', e); throw friendlyErr(e?.friendly || e?.code ? e.message : 'The pictures could not be added to this file.'); }
}
// The rebuilt formats (RTF, HWP, DOC, PPT) name a paragraph 'p<N>' / '<section>:<n>' / 's<slide>.sh<n>.p<m>'; the editor's store key adds a
// leading '0:' (its one part). The writers take the id without it.
export function rebuildPlaces(pictures) {
  return pictures.map(p => (typeof p.at?.para === 'string' && /^0:/.test(p.at.para) ? { ...p, at: { ...p.at, para: p.at.para.slice(2) } } : p));
}
// Text family: the editor names a paragraph by its line number at the time the picture was placed (and remembers the line's words in
// at.anchor); the writer gets the line number in the FINAL text, found again by those words when lines were added or removed since.
export function remapLines(finalText, pictures) {
  const lines = finalText.split('\n').map(l => l.replace(/\r$/, '').trim().slice(0, 200));
  return pictures.map(pic => {
    const at = { ...pic.at }, anchor = at.anchor; delete at.anchor;
    let L = Number.isInteger(at.para) ? Math.min(Math.max(0, at.para), lines.length - 1) : lines.length - 1;
    if (!Number.isInteger(pic.at.para)) at.after = true;
    else if (anchor && lines[L] !== anchor) { for (let d = 1; d < lines.length; d++) { if (lines[L - d] === anchor) { L -= d; break; } if (lines[L + d] === anchor) { L += d; break; } } }
    at.para = L; return { ...pic, at };
  });
}
// The file name extension the writer will give a text file that has pictures (learned once from the writer with a tiny sample), so the
// Save As list shows the right type.
const extCache = new Map();
export async function textPictureExt(kind, want = 'ext') {
  if (!extCache.has(kind)) {
    let r = null;
    try {
      const m = await import('./rebuild/text/text-pictures.mjs?v=55d03ece'), png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      r = await m.saveTextWithPictures(kind, 'x\n', [{ image: { bytes: png, mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'x.png' }, width: 1, height: 1, at: { kind: 'flow', para: 'line:0', after: true } }], { name: 'x', encoding: 'utf-8' });
    } catch { r = null; }
    extCache.set(kind, r ? { ext: r.ext || null, note: r.note || '' } : { ext: null, note: '' });
  }
  return extCache.get(kind)[want];
}

// The glue the page uses: the picture UI for a document view that is being edited (de = the api of doc-edit.mjs startEditing).
export async function attachDocPictures({ session, de, file, ext, toast, onChange }) {
  const adapter = de.mode === 'sheet' ? (await import('./sheet-picture-edit.mjs?v=7971b25e')).makeSheetAdapter({ container: session.container })
    : (await import('./doc-picture-dom.mjs?v=f99757c6')).makeDomAdapter({ container: session.container, api: de, file, ext });
  const ctl = attachPictures(session.container, { ...adapter, store: de.store, toast, onChange });
  if (de.textKind) Promise.all([textPictureExt(de.textKind), textPictureExt(de.textKind, 'note')]).then(([e, n]) => { if (e) de.pictureExt = e; de.pictureNote = n || ''; });
  return ctl;
}
