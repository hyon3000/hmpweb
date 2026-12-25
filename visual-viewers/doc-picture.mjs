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
import { prepareImage } from './doc-picture-image.mjs?v=ca51e963';
import { isImageFile } from './doc-picture-keys.mjs?v=2b61863c';

import { PIC, IMG, ZORDER, isPicKey, isImgKey, picturesOf, textKindOf, PICK_ACCEPT, editsOf } from './doc-picture-keys.mjs?v=2b61863c';
export { PIC, isPicKey, picturesOf, textKindOf, editsOf };
export const LIMITS = { count: 60, bytes: 96 * 1024 * 1024, textBytes: 8 * 1024 * 1024 };
export const HINT_SAVE_FIRST = 'Save the picture to your computer first, then drag the file here.';
export const MSG_STATUS = 'Drag to move · handles to resize · double-click to crop · Delete removes';
export const MSG_CROP = 'Drag a handle to crop · Enter when done';
export const MSG_NO_WRITER = "Pictures can't be saved in this file type yet.";
const PT = 0.75; // pt per CSS pixel at 96 dpi

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmp-pic-layer{position:fixed;inset:0;z-index:7;pointer-events:none;overflow:hidden}'
    + '.hmp-pic{position:fixed;box-sizing:border-box;pointer-events:auto;touch-action:none;cursor:move;user-select:none;-webkit-user-select:none;-moz-user-select:none;outline:none}'
    + '.hmp-pic>.clip{position:absolute;inset:0;overflow:hidden;pointer-events:none}'
    + '.hmp-pic img{display:block;position:absolute;max-width:none;pointer-events:none;-webkit-user-drag:none;user-select:none}'
    + '.hmp-pic>.dim{position:absolute;max-width:none;opacity:.35;pointer-events:none;display:none}.hmp-pic[data-crop]>.dim{display:block}'
    + '.hmp-pic[data-sel]{outline:1px solid #1a6fd6}.hmp-pic[data-crop]{outline:2px solid #111}'
    + '.hmp-pic>i{position:absolute;width:9px;height:9px;box-sizing:border-box;background:#fff;border:1px solid #1a6fd6;display:none}'
    + '.hmp-pic[data-sel]>i{display:block}.hmp-pic[data-crop]>i{background:#111;border-color:#fff}.hmp-pic[data-fixed]>i{display:none}'
    + '.hmp-pic>i[data-h=nw]{left:-5px;top:-5px;cursor:nwse-resize}.hmp-pic>i[data-h=ne]{right:-5px;top:-5px;cursor:nesw-resize}'
    + '.hmp-pic>i[data-h=sw]{left:-5px;bottom:-5px;cursor:nesw-resize}.hmp-pic>i[data-h=se]{right:-5px;bottom:-5px;cursor:nwse-resize}'
    + '.hmp-pic>i[data-h=n]{left:calc(50% - 5px);top:-5px;cursor:ns-resize}.hmp-pic>i[data-h=s]{left:calc(50% - 5px);bottom:-5px;cursor:ns-resize}'
    + '.hmp-pic>i[data-h=w]{top:calc(50% - 5px);left:-5px;cursor:ew-resize}.hmp-pic>i[data-h=e]{top:calc(50% - 5px);right:-5px;cursor:ew-resize}'
    + '@media (pointer:coarse){.hmp-pic>i{width:18px;height:18px}.hmp-pic>i[data-h=nw]{left:-9px;top:-9px}.hmp-pic>i[data-h=ne]{right:-9px;top:-9px}.hmp-pic>i[data-h=sw]{left:-9px;bottom:-9px}.hmp-pic>i[data-h=se]{right:-9px;bottom:-9px}.hmp-pic>i[data-h=n]{left:calc(50% - 9px);top:-9px}.hmp-pic>i[data-h=s]{left:calc(50% - 9px);bottom:-9px}.hmp-pic>i[data-h=w]{top:calc(50% - 9px);left:-9px}.hmp-pic>i[data-h=e]{top:calc(50% - 9px);right:-9px}}'
    + '.hmp-pic-cover{position:fixed;pointer-events:none}'
    + '.hmp-pic-status{position:fixed;z-index:13;transform:translateX(-50%);font:13px system-ui,sans-serif;padding:4px 10px;border-radius:4px;background:#1a3d6e;color:#fff;box-shadow:0 1px 4px #0004;pointer-events:none;max-width:calc(100vw - 16px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.hmp-pic-shield{position:fixed;z-index:30;background:rgba(26,111,214,.10);outline:3px dashed #1a6fd6;outline-offset:-3px;display:flex;align-items:center;justify-content:center;font:600 16px system-ui,sans-serif;color:#0d4a99}';
  document.head.append(s);
}
const nextN = store => { let m = 0; for (const k of store.edits.keys()) if (isPicKey(k)) m = Math.max(m, +k.slice(PIC.length) || 0); return m + 1; };
const sizeOf = store => { let n = 0, b = 0; for (const [k, v] of store.edits) if (isPicKey(k)) { n++; b += v.image?.bytes?.length || 0; } return { n, b }; };
const ALL_CAN = { move: true, resize: true, crop: true, z: true, delete: true, copy: true };
const FLOW_ONLY_WHY = { z: 'Pictures in this file type stay in the line of text, so they cannot be put in front of or behind each other.' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let ownerSeq = 0;

export function attachPictures(container, A) {
  css();
  const { store } = A, toast = t => A.toast?.(t), owner = ++ownerSeq;
  const layer = Object.assign(document.createElement('div'), { className: 'hmp-pic-layer' });
  const status = Object.assign(document.createElement('div'), { className: 'hmp-pic-status', textContent: MSG_STATUS, hidden: true });
  status.setAttribute('role', 'status');
  document.body.append(layer, status);
  let G = null, bar = null, clipMod = null; // pic-geom.mjs, pic-bar.mjs and pic-clipboard.mjs: loaded together (see bootP at the end)
  const els = new Map(), covers = new Map(), urls = new Map(); // key -> element; id -> cover; bytes -> object URL
  const imgs = new Map(); // old picture id -> { p: Promise, image, url }
  const hid = new Map(); // element hidden because its picture is drawn here -> the visibility it had
  const hidRec = new Map(); // id -> the scanner record whose hide(true) is in effect
  const extraLift = new Set(); // old pictures drawn here only because they overlap a picture whose order changed
  let recs = new Map(), sel = null, cropping = false, dead = false, raf = 0, drag = null, scanSeq = 0, scanTimer = 0, lastTap = null;
  const vp = () => (A.viewport ? A.viewport() : container.getBoundingClientRect());
  const urlOf = bytes => { let u = urls.get(bytes); if (!u) { u = URL.createObjectURL(new Blob([bytes])); urls.set(bytes, u); } return u; };
  const pxPerPt = at => { const r = at && A.boxRect(at, 100, 100); return r ? r.width / 100 : 0; };

  // ---- the model of one picture: new ('pic:<n>') or one the file already holds ('img:<id>') ----
  const isOld = key => isImgKey(key), idOf = key => key.slice(IMG.length);
  const refOf = r => ({ page: r.page, part: r.part, x: r.x, y: r.y, width: r.width, height: r.height, crop: G.cropOf(r.crop), z: r.z, kind: r.kind });
  const baseEntry = r => ({ id: r.id, ref: refOf(r), width: r.width, height: r.height, crop: G.cropOf(r.crop) });
  const originalAt = r => r.at || { kind: 'page', page: r.page, x: r.x, y: r.y };
  // What the picture is now: { width, height, crop, at, deleted, can, why, rec } (null when unknown).
  function model(key) {
    if (!isOld(key)) {
      const p = store.edits.get(key); if (!p) return null;
      return { width: p.width, height: p.height, crop: G.cropOf(p.crop), at: p.at, can: A.flowOnly ? { ...ALL_CAN, z: false } : ALL_CAN, why: A.flowOnly ? FLOW_ONLY_WHY : {}, pic: p };
    }
    const rec = recs.get(idOf(key)), e = store.edits.get(key); if (!rec && !e) return null;
    const r = rec || { ...e.ref, id: e.id, can: {}, why: {} };
    return { width: e ? e.width : r.width, height: e ? e.height : r.height, crop: G.cropOf(e ? e.crop : r.crop), at: e?.at || originalAt(r), deleted: !!e?.deleted, can: Object.fromEntries(Object.keys(ALL_CAN).map(k => [k, !!r.can?.[k]])), movePage: !!r.can?.movePage, why: r.why || {}, rec: rec || null, kind: r.kind, page: e ? e.ref.page : r.page };
  }
  const boxOf = key => { const m = model(key); return m && m.at ? A.boxRect(m.at, m.width, m.height) : null; };
  const pageOf = key => { const m = model(key); if (!m) return null; const a = m.at; return a ? (a.kind === 'cell' ? a.sheet : a.page ?? null) : null; };

  // ---- the order of the pictures (new pictures on top of the file's own, then the 'zorder' ops) ----
  const zops = () => { const z = store.edits.get(ZORDER); return Array.isArray(z) ? z : []; };
  const idFor = key => (isOld(key) ? idOf(key) : key), keyFor = id => (id.startsWith(PIC) ? id : IMG + id);
  function orderAll() {
    const old = [...recs.values()].sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || (a.z ?? 0) - (b.z ?? 0)).map(r => r.id);
    const fresh = [...store.edits.keys()].filter(isPicKey).sort((a, b) => +a.slice(PIC.length) - +b.slice(PIC.length));
    return G.applyOps([...old.map(String), ...fresh], zops().map(o => ({ id: String(o.id), to: o.to })));
  }
  const livePictures = () => orderAll().filter(id => { const m = model(keyFor(id)); return m && !m.deleted; });

  // ---- one picture's element in the editing layer ----
  function buildEl(key) {
    const w = document.createElement('div'); w.className = 'hmp-pic'; w.dataset.key = key; w.tabIndex = 0; w.setAttribute('role', 'img');
    const clip = document.createElement('div'); clip.className = 'clip'; const img = new Image(); img.alt = ''; img.draggable = false; clip.append(img);
    const dim = new Image(); dim.alt = ''; dim.draggable = false; dim.className = 'dim';
    w.append(dim, clip);
    for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) { const i = document.createElement('i'); i.dataset.h = h; w.append(i); }
    w.addEventListener('pointerdown', e => {
      // The selected original is only an outline here (not drawn by us): a picture above it that is under the pointer takes the press.
      if (isOld(key) && !e.target?.dataset?.h && !liftedIds().has(idOf(key)) && (e.button == null || e.button === 0)) {
        const r = hitOld(e.clientX, e.clientY, document, 0, 0);
        if (r && IMG + r.id !== key) { e.preventDefault(); e.stopPropagation(); const k2 = IMG + r.id; select(k2); const w2 = els.get(k2); if (w2) down(e, k2, w2, { x: e.clientX, y: e.clientY, ox: 0, oy: 0, doc: document }); return; }
      }
      down(e, key, w);
    });
    w.addEventListener('keydown', e => keys(e, key));
    layer.append(w); return w;
  }
  const srcOf = key => { if (!isOld(key)) { const p = store.edits.get(key); return p ? urlOf(p.image.bytes) : ''; } return imgs.get(idOf(key))?.url || ''; };
  function drawEl(key, w, box, m, crop) {
    Object.assign(w.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
    const clip = w.querySelector('.clip'), dim = w.querySelector('.dim'), img = clip.firstChild, src = srcOf(key);
    for (const i of [img, dim]) if ((i.getAttribute('src') || '') !== src) { if (src) i.src = src; else i.removeAttribute('src'); }
    const f = G.imageInBox({ left: 0, top: 0, width: box.width, height: box.height }, crop);
    for (const i of [img, dim]) Object.assign(i.style, { left: f.left + 'px', top: f.top + 'px', width: f.width + 'px', height: f.height + 'px' });
    img.style.display = src ? '' : 'none';
    w.setAttribute('aria-label', 'Picture' + (m.pic?.image?.name ? ' ' + m.pic.image.name : ''));
  }
  const ready = id => !!imgs.get(id)?.url;
  function prefetch(id) {
    let i = imgs.get(id); if (i) return i.p;
    const rec = recs.get(id); if (!rec || typeof rec.image !== 'function') return Promise.resolve(false);
    i = { p: null, url: '', image: null };
    i.p = Promise.resolve().then(() => rec.image()).then(im => { if (!im?.bytes) throw new Error('no image'); i.image = im; i.url = urlOf(im.bytes); if (!dead) relayout(); return true; }).catch(e => { console.debug('picture image unavailable', e); imgs.delete(id); return false; });
    imgs.set(id, i); return i.p;
  }
  const liftedIds = () => { // old pictures drawn here (the file's own element is taken away)
    const s = new Set(extraLift);
    for (const [k, v] of store.edits) if (isImgKey(k) && v) s.add(idOf(k));
    for (const o of zops()) { s.add(String(o.id)); const t = o.to; if (t && typeof t === 'object') s.add(String(t.above ?? t.below)); }
    for (const id of [...s]) if (id.startsWith(PIC)) s.delete(id);
    return s;
  };
  // Views that can redraw without a picture give `hide(on)`; DOM views hide `el`; only canvas views without either get a flat cover.
  function setHidden(rec, on) {
    if (on && hidRec.get(rec.id) !== rec) { hidRec.set(rec.id, rec); try { rec.hide(true)?.catch?.(() => {}); } catch (e) { console.debug('picture hide', e); } }
    else if (!on && hidRec.has(rec.id)) { const r0 = hidRec.get(rec.id); hidRec.delete(rec.id); try { r0.hide(false)?.catch?.(() => {}); } catch (e) { console.debug('picture unhide', e); } }
  }

  function paint() {
    raf = 0; if (dead || !G) return;
    const v = vp(); layer.style.clipPath = `inset(${Math.max(0, v.top)}px ${Math.max(0, innerWidth - v.right)}px ${Math.max(0, innerHeight - v.bottom)}px ${Math.max(0, v.left)}px)`;
    const want = new Set();
    for (const k of store.edits.keys()) if (isPicKey(k)) want.add(k);
    const lift = liftedIds();
    for (const id of lift) { const r = recs.get(id); if (r) { const k = IMG + id; if (store.edits.get(k)?.deleted) continue; want.add(k); if (!imgs.has(id)) prefetch(id); } }
    if (sel && isOld(sel) && recs.has(idOf(sel)) && !store.edits.get(sel)?.deleted) want.add(sel);
    // the originals that are drawn here (or deleted) go away; the others show again
    const hide = new Set(), coverNeed = new Map(), hideNow = new Set();
    for (const [id, r] of recs) {
      const e = store.edits.get(IMG + id), on = !!(e?.deleted || ((e || lift.has(id)) && ready(id)));
      if (on) hideNow.add(id);
      if (typeof r.hide === 'function') { setHidden(r, on); continue; }
      if (!on) continue;
      if (r.el) hide.add(r.el); else { const b = A.boxRect(originalAt(r), r.width, r.height); if (b) coverNeed.set(id, { b, color: r.cover || '#fff' }); }
    }
    for (const [id, r] of [...hidRec]) if (!hideNow.has(id) || recs.get(id) !== r) setHidden(r, false);
    for (const el of hide) if (!hid.has(el)) { hid.set(el, el.style.visibility); el.style.visibility = 'hidden'; }
    for (const [el, old] of [...hid]) if (!hide.has(el)) { el.style.visibility = old; hid.delete(el); }
    for (const [id, c] of coverNeed) { let d = covers.get(id); if (!d) { d = Object.assign(document.createElement('div'), { className: 'hmp-pic-cover' }); layer.prepend(d); covers.set(id, d); } Object.assign(d.style, { left: c.b.left + 'px', top: c.b.top + 'px', width: c.b.width + 'px', height: c.b.height + 'px', background: c.color }); }
    for (const [id, d] of [...covers]) if (!coverNeed.has(id)) { d.remove(); covers.delete(id); }
    const order = orderAll(), pos = new Map(order.map((id, i) => [id, i + 2]));
    for (const key of [...want]) {
      const m = model(key); if (!m || m.deleted) { want.delete(key); continue; }
      let w = els.get(key); if (!w) { w = buildEl(key); els.set(key, w); }
      if (drag && drag.key === key) continue; // the box follows the pointer meanwhile
      const r = A.boxRect(m.at, m.width, m.height);
      if (!r) { w.style.display = 'none'; continue; }
      w.style.display = ''; w.style.zIndex = String(pos.get(idFor(key)) ?? 2);
      drawEl(key, w, r, m, m.crop);
    }
    for (const [key, w] of els) if (!want.has(key)) { w.remove(); els.delete(key); if (sel === key) { sel = null; cropping = false; } }
    for (const [key, w] of els) {
      if (key === sel) w.dataset.sel = '1'; else delete w.dataset.sel;
      if (key === sel && cropping) w.dataset.crop = '1'; else delete w.dataset.crop;
      const m = model(key); if (key === sel && m && !m.can.resize && !cropping) w.dataset.fixed = '1'; else delete w.dataset.fixed;
      // A picture that cannot be resized says why (also in the hint line), not only on the greyed Crop button.
      const why = w.dataset.fixed && m ? (m.why?.resize || m.why?.crop || '') : ''; if (why) w.title = why; else w.removeAttribute('title'); w.dataset.why = why;
    }
    if (sel) container.setAttribute('data-hmp-pic-sel', '1'); else container.removeAttribute('data-hmp-pic-sel');   // the text-format bar hides while a picture is selected
    const s = sel && els.get(sel);
    const sr = s && s.style.display !== 'none' ? s.getBoundingClientRect() : null, onScreen = !!sr && sr.right > v.left + 8 && sr.left < v.right - 8 && sr.bottom > v.top + 8 && sr.top < v.bottom - 8;
    if (s && onScreen) {
      status.hidden = false; status.textContent = cropping ? MSG_CROP : (s.dataset.why || MSG_STATUS);
      status.style.left = Math.min(innerWidth - 150, Math.max(150, v.left + v.width / 2)) + 'px'; status.style.top = Math.max(4, Math.min(innerHeight, v.bottom) - 34) + 'px';
      if (!drag) updateBar(s); else bar?.hide();
    } else { status.hidden = true; bar?.hide(); }
  }
  function updateBar(w) {
    const m = model(sel); if (!m || !bar) return;
    const pg = pageOf(sel), ids = livePictures().filter(id => pageOf(keyFor(id)) === pg), me = idFor(sel);
    bar.update({ cropping, can: m.can, why: m.why, cropped: G.isCropped(m.crop), clip: !!clipMod?.hasClip(), zok: Object.fromEntries(['front', 'forward', 'backward', 'back'].map(c => [c, G.canZ(c, me, ids)])) });
    const r = w.getBoundingClientRect(); bar.place({ left: r.left, top: r.top, width: r.width, height: r.height }, vp());
  }
  const relayout = () => { if (!raf && !dead) raf = requestAnimationFrame(paint); };
  const refresh = () => { scheduleScan(); paint(); };
  const unhideEl = el => { if (el && hid.has(el)) { el.style.visibility = hid.get(el); hid.delete(el); } };
  async function rescan() {
    if (!A.scan || dead) return false; const my = ++scanSeq; let list = [];
    try { list = await A.scan(); } catch (e) { console.debug('picture scan', e); }
    if (my !== scanSeq || dead) return false;
    const next = new Map(); for (const r of list || []) next.set(String(r.id), { ...r, id: String(r.id) });
    for (const [id, old] of recs) { const n = next.get(id); if (!n || n.el !== old.el) unhideEl(old.el); }
    recs = next; paint(); return true;
  }
  function scheduleScan(ms = 250) { if (!A.scan || dead) return; clearTimeout(scanTimer); scanTimer = setTimeout(() => { rescan(); }, ms); }
  const onView = () => { relayout(); scheduleScan(350); };
  const unsub = A.subscribe?.(onView);
  // A lazy view that draws its pages in parts fires a bubbling `hmp-doc-pages` event whenever parts load (docs/picture-editing.md section 6, item 17): look for pictures again.
  const onParts = e => { if (e.target?.nodeType === 1 && (container.contains(e.target) || e.target.contains(container))) { relayout(); scheduleScan(120); } };
  document.addEventListener('hmp-doc-pages', onParts);
  addEventListener('resize', onView); addEventListener('scroll', onView, true);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onView) : null; ro?.observe(container);
  const mo = new MutationObserver(ms => { if (ms.some(m => !layer.contains(m.target) && m.target !== status)) onView(); }); mo.observe(container, { childList: true, subtree: true });
  const tick = setInterval(() => { if (!dead && els.size) relayout(); }, 600);

  const select = key => { if (sel !== key) cropping = false; sel = key; if (isOld(key)) prefetch(idOf(key)); paint(); els.get(key)?.focus({ preventScroll: true }); };
  const deselect = () => { sel = null; cropping = false; paint(); };
  // One finished gesture = one Undo step. `after` undefined removes the entry.
  const change = (key, before, after) => { store.group([{ key, before, after }]); A.onChange?.(); paint(); };
  const wantsOut = e => { if (!sel || dead || e.__hmpPicHit) return; if (e.target?.closest?.('.hmp-pic,.hmp-pic-bar')) return; deselect(); };

  // The entry of an old picture after a change: dropped again when it equals what the file has.
  function oldEntry(key, patch) {
    const id = idOf(key), rec = recs.get(id), had = store.edits.get(key), base = had || (rec ? baseEntry(rec) : null); if (!base) return undefined;
    const e = { ...base, ...patch }; if (!e.at) delete e.at; if (!e.deleted) delete e.deleted;
    const r = base.ref; if (!e.at && !e.deleted && !zops().some(o => String(o.id) === id) && Math.abs(e.width - r.width) < 0.01 && Math.abs(e.height - r.height) < 0.01 && G.sameCrop(e.crop, r.crop)) return undefined;
    return e;
  }
  // Apply a change (patch of { width, height, crop, at, deleted }) to a picture.
  function commit(key, patch) {
    store.flush();
    if (!isOld(key)) { const p = store.edits.get(key); if (!p) return; const n = { ...p, ...patch }; if (patch.crop) n.crop = G.isCropped(patch.crop) ? patch.crop : undefined; if (!n.crop) delete n.crop; change(key, p, n); return; }
    const before = store.edits.get(key), after = oldEntry(key, patch); if (same(before, after)) return; change(key, before, after);
  }
  const typingCommit = (key, patch) => { // arrow keys: bursts are one Undo step
    if (!isOld(key)) { const p = store.edits.get(key); if (p) { store.typing(key, { ...p, ...patch }); A.onChange?.(); paint(); } return; }
    store.typing(key, oldEntry(key, patch)); A.onChange?.(); paint();
  };

  // ---- pointer: press on a picture ----
  const frames = new Map(); // document -> { ox, oy, fn, out }: an iframe document inside the page
  const eligible = () => !dead && !document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)');
  const inView = (x, y) => { const v = vp(); return x >= v.left && x <= v.right && y >= v.top && y <= v.bottom; };
  function overGlyphs(t, x, y) {
    if (/^(textarea|input)$/i.test(t.tagName)) return true;
    for (const n of t.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      const rg = t.ownerDocument.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) return true;
    }
    return false;
  }
  // Text that can be selected or edited under the pointer wins over a picture behind it.
  function textWins(rec, x, y, doc, ox, oy) {
    let list = []; try { list = doc.elementsFromPoint(x - ox, y - oy); } catch { return false; }
    for (const t of list) {
      if (t.closest?.('.hmp-pic-layer,.hmp-pic-bar,.hmp-pic-status')) continue;
      if (rec.el && (t === rec.el || rec.el.contains(t) || t.contains(rec.el))) return false;
      if (overGlyphs(t, x - ox, y - oy)) return true;
    }
    return false;
  }
  const SLACK = 5;   // a touch target a few px larger than the box: a tap right at the corner still selects
  function hitOld(x, y, doc, ox, oy) {
    const lift = liftedIds(); let best = null, bz = -1;
    const order = orderAll(), pos = new Map(order.map((id, i) => [id, i]));
    for (const [id, r] of recs) {
      if (lift.has(id) && ready(id)) continue; // drawn in the layer: it takes the press itself
      if (store.edits.get(IMG + id)?.deleted) continue;
      const b = boxOf(IMG + id); if (!b || x < b.left - SLACK || x > b.left + b.width + SLACK || y < b.top - SLACK || y > b.top + b.height + SLACK) continue;
      const z = pos.get(id) ?? 0; if (z >= bz) { best = r; bz = z; }
    }
    if (best && !best.overText && textWins(best, x, y, doc, ox, oy)) return null;   // overText: the picture is drawn in front of the text under it, so it wins there
    return best;
  }
  function onDocDown(e, doc, ox, oy) {
    if (!eligible() || !G || (e.button != null && e.button !== 0)) return;
    if (e.target?.closest?.('.hmp-pic,.hmp-pic-bar')) return;
    const x = e.clientX + ox, y = e.clientY + oy;
    if (!inView(x, y)) return;
    const r = hitOld(x, y, doc, ox, oy);
    if (!r) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation?.(); e.__hmpPicHit = true;
    globalThis.hmpPicPress = { x: x, y: y, t: performance.now(), hit: true, done: Promise.resolve() };   // the text editor reads this: the click that follows belongs to the picture, it must not open a text box
    const key = IMG + r.id; select(key);
    const w = els.get(key); if (w) down(e, key, w, { x, y, ox, oy, doc });
  }
  const mainDown = e => onDocDown(e, document, 0, 0);
  document.addEventListener('pointerdown', mainDown, true);
  document.addEventListener('pointerdown', wantsOut, true);
  const hookFrames = () => {
    const list = typeof A.frameDocs === 'function' ? A.frameDocs() : [];
    const seen = new Set(list.map(f => f.doc));
    for (const f of list) {
      const had = frames.get(f.doc);
      if (!had) {
        const o = { ox: f.ox, oy: f.oy, fn: e => onDocDown(e, f.doc, o.ox, o.oy), out: e => { if (sel && !e.__hmpPicHit) deselect(); } };
        f.doc.addEventListener('pointerdown', o.fn, true); f.doc.addEventListener('pointerdown', o.out); frames.set(f.doc, o);
      } else { had.ox = f.ox; had.oy = f.oy; }
    }
    for (const [d, o] of [...frames]) if (!seen.has(d)) { try { d.removeEventListener('pointerdown', o.fn, true); d.removeEventListener('pointerdown', o.out); } catch {} frames.delete(d); }
  };
  const hookTimer = setInterval(() => { if (!dead) hookFrames(); }, 700);

  // ---- move, resize and crop with the pointer (mouse or finger) ----
  function down(e, key, w, start) {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (sel !== key) { cropping = false; sel = key; if (isOld(key)) prefetch(idOf(key)); paint(); }
    w.focus({ preventScroll: true });
    const m = model(key); if (!m) return;
    const r = w.getBoundingClientRect(), h = e.target?.dataset?.h || null, px = start ? start.x : e.clientX, py = start ? start.y : e.clientY;
    drag = { key, h, x0: px, y0: py, r0: { left: r.left, top: r.top, width: r.width, height: r.height }, m, moved: false, mode: h ? (cropping ? 'crop' : 'resize') : (cropping ? 'none' : 'move'), crop: m.crop, cur: null };
    if ((drag.mode === 'move' && !m.can.move) || (drag.mode === 'resize' && !m.can.resize) || (drag.mode === 'crop' && !m.can.crop)) drag.mode = 'none';
    if (!start) { try { w.setPointerCapture(e.pointerId); } catch {} }
    const doc = start?.doc || document, ox = start?.ox || 0, oy = start?.oy || 0;
    const move = ev => {
      const d = drag; if (!d) return;
      const dx = ev.clientX + ox - d.x0, dy = ev.clientY + oy - d.y0; if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      if (!d.moved || d.mode === 'none') return;
      if (isOld(key) && !ready(idOf(key))) { prefetch(idOf(key)); return; } // the original picture is still being read
      let box = { ...d.r0 };
      if (d.mode === 'move') { box.left += dx; box.top += dy; }
      else if (d.mode === 'resize') box = G.resizeBox(d.r0, h, dx, dy, { free: ev.shiftKey, pin: m.kind === 'inline' });
      else { const c = G.cropBy(d.r0, d.m.crop, h, dx, dy); box = c.box; d.crop = c.crop; }
      d.cur = box;
      if (isOld(key) && !liftedIds().has(idOf(key))) { extraLift.add(idOf(key)); paint(); }
      drawEl(key, w, box, d.m, d.mode === 'crop' ? d.crop : d.m.crop); w.style.display = '';
      bar?.hide();
    };
    const finish = () => { for (const t of [doc, document]) { t.removeEventListener('pointermove', move, true); t.removeEventListener('pointerup', up, true); t.removeEventListener('pointercancel', up, true); } };
    const up = async ev => {
      finish(); try { w.releasePointerCapture(ev.pointerId); } catch {}
      const d = drag; if (!d) return;
      if (!d.moved || !d.cur) {
        drag = null;
        // a tap without moving: twice in a row on the same picture = crop
        const now = Date.now();
        if (lastTap && lastTap.key === key && now - lastTap.t < 450 && Math.hypot(lastTap.x - d.x0, lastTap.y - d.y0) < 8) { lastTap = null; if (!h) startCrop(); }
        else lastTap = { key, t: now, x: d.x0, y: d.y0 };
        paint(); return;
      }
      lastTap = null;
      try {
        const b = d.cur, patch = {}, k0 = pxPerPt(d.m.at) || 1, topLeft = Math.abs(b.left - d.r0.left) > 0.5 || Math.abs(b.top - d.r0.top) > 0.5;
        if (topLeft && !(d.mode === 'resize' && m.kind === 'inline')) {
          let at = await A.locate(b.left + 0.5, b.top + 0.5); const k = at && pxPerPt(at);
          if (at && k) {
            // a picture that is moved stays on its own page unless its scanner says it may leave it
            if (isOld(key) && !m.movePage && m.page != null && at.page != null && at.page !== m.page) at = { ...at, page: m.page };
            patch.at = keepOnPage(at, b.width / k, b.height / k); patch.width = b.width / k; patch.height = b.height / k;
          } else if (d.mode === 'move') { drag = null; paint(); return; }
        }
        if (d.mode !== 'move' && patch.width == null) { patch.width = b.width / k0; patch.height = b.height / k0; }
        if (d.mode === 'crop') patch.crop = d.crop;
        drag = null; commit(key, patch);
      } catch (err) { drag = null; console.debug('picture gesture', err); }
      paint();
    };
    for (const t of new Set([doc, document])) { t.addEventListener('pointermove', move, true); t.addEventListener('pointerup', up, true); t.addEventListener('pointercancel', up, true); }
  }
  function keepOnPage(at, w, h) {
    const ps = A.pageSize?.(at); if (!ps || at.x == null) return at;
    const x = Math.max(0, Math.min(at.x, Math.max(0, ps.w - w))), y = Math.max(0, Math.min(at.y, Math.max(0, ps.h - h)));
    return { ...at, x, y };
  }

  // ---- crop, order, clipboard, delete: the commands of the toolbar and the keys ----
  async function startCrop() {
    const m = sel && model(sel); if (!m) return;
    if (!m.can.crop) { toast(m.why.crop || "This picture can't be cropped."); return; }
    if (isOld(sel)) { const ok = await prefetch(idOf(sel)); if (!ok) { toast("This picture can't be cropped here."); return; } extraLift.add(idOf(sel)); }
    cropping = true; paint();
  }
  const endCrop = () => { if (!cropping) return; cropping = false; paint(); };
  function resetCrop() { // the picture shows whole again, keeping its place: its box grows by the cut-away parts
    const m = sel && model(sel); if (!m || !G.isCropped(m.crop) || !m.can.crop) return;
    const f = G.fullSize(m.width, m.height, m.crop), moved = m.at && m.at.x != null && (m.crop.l || m.crop.t);
    commit(sel, { width: f.w, height: f.h, crop: { l: 0, t: 0, r: 0, b: 0 }, ...(moved ? { at: { ...m.at, x: Math.max(0, m.at.x - m.crop.l * f.w), y: Math.max(0, m.at.y - m.crop.t * f.h) } } : {}) });
  }
  async function zCmd(cmd) {
    const key = sel, m = key && model(key); if (!m) return;
    if (!m.can.z) { toast(m.why.z || "This picture can't be moved forward or back."); return; }
    const me = idFor(key), pg = pageOf(key), ids = livePictures().filter(id => pageOf(keyFor(id)) === pg);
    const rects = new Map(); for (const id of ids) { const b = boxOf(keyFor(id)); if (b) rects.set(id, b); }
    const op = G.zCommand(cmd, me, ids, rects); if (!op) return;
    for (const o of G.overlapping(me, ids, rects)) if (!o.startsWith(PIC)) extraLift.add(o); // the screen must show the true order: the overlapping originals are drawn here too
    if (isOld(key)) extraLift.add(idOf(key));
    await Promise.all([...liftedIds()].filter(id => recs.has(id)).map(prefetch));
    store.flush(); const before = store.edits.get(ZORDER), changes = [{ key: ZORDER, before, after: [...(Array.isArray(before) ? before : []), { page: pg ?? null, id: me, to: op.to }] }];
    // an existing picture gets its entry too (ref copied, nothing else changed): the writers need its own crop and box
    if (isOld(key) && !store.edits.has(key) && recs.get(idOf(key))) changes.push({ key, before: undefined, after: baseEntry(recs.get(idOf(key))) });
    store.group(changes); A.onChange?.(); paint();
  }
  async function copySel() {
    const m = sel && model(sel); if (!m) return false;
    if (!m.can.copy) { toast(m.why.copy || "This picture can't be copied."); return false; }
    let image = m.pic?.image; if (!image) { await prefetch(idOf(sel)); image = imgs.get(idOf(sel))?.image; }
    if (!image) { toast("This picture can't be copied here."); return false; }
    const src = isOld(sel) ? (m.rec?.kind || recs.get(idOf(sel))?.kind || store.edits.get(sel)?.ref?.kind || null) : (m.pic?.at?.inline ? 'inline' : m.pic?.at?.kind === 'flow' ? 'floating' : null);
    const c = clipMod.setClip({ image, width: m.width, height: m.height, crop: m.crop, src }); c.owner = owner; c.key = sel; clipMod.toSystem(c);
    paint(); return true;
  }
  async function cutSel() { const m = sel && model(sel); if (!m) return; if (!m.can.delete) { toast(m.why.delete || "This picture can't be removed."); return; } if (await copySel()) deleteSel(); }
  function deleteSel() {
    const key = sel, m = key && model(key); if (!m) return;
    if (!m.can.delete) { toast(m.why.delete || "This picture can't be removed."); return; }
    store.flush();
    if (isOld(key)) change(key, store.edits.get(key), { ...(store.edits.get(key) || baseEntry(recs.get(idOf(key)))), deleted: true });
    else change(key, store.edits.get(key), undefined);
    sel = null; cropping = false; paint();
  }
  // Paste the copied picture: 18 pt below and right of the picture it came from (or the selected one) when that is on screen, else the middle of the view.
  async function pasteClip() {
    const c = clipMod?.getClip(); if (!c) return false;
    if (sizeOf(store).n >= LIMITS.count) { toast('That is a lot of pictures for one document. Save this copy first, then continue in the new file.'); return false; }
    const baseKey = sel || (c.owner === owner ? c.key : null), b = baseKey && boxOf(baseKey), v = vp(); let at = null;
    if (b) { const k = b.width / Math.max(1, model(baseKey).width); at = await A.locate(b.left + 18 * k + 0.5, b.top + 18 * k + 0.5); }
    const fits = a => { const r = a && A.boxRect(a, c.width, c.height); return !!r && r.left >= v.left - 1 && r.top >= v.top - 1 && r.left + Math.min(r.width, 40) <= v.right && r.top + Math.min(r.height, 40) <= v.bottom; };
    if (!fits(at)) {
      at = await A.locate(v.left + v.width / 2, v.top + Math.min(v.height / 2, 240));
      if (at && at.kind !== 'cell' && at.x != null) at = { ...at, x: Math.max(0, at.x - c.width / 2), y: Math.max(0, at.y - c.height / 2) };
    }
    if (!at) { toast('Click a page of the document first, then paste.'); return false; }
    at = keepOnPage(at, c.width, c.height);
    if (c.src === 'inline' && at.kind === 'flow') at = { ...at, inline: true }; // a copied picture that sat in a line of text is pasted into the paragraph at the paste point, not floated
    const key = PIC + nextN(store), pic = { image: c.image, width: c.width, height: c.height, at, ...(G.isCropped(c.crop) ? { crop: { ...c.crop } } : {}) };
    change(key, undefined, pic); select(key); c.owner = owner; c.key = key; return true;
  }
  const CMDS = { crop: () => (cropping ? endCrop() : startCrop()), done: endCrop, reset: resetCrop, front: () => zCmd('front'), forward: () => zCmd('forward'), backward: () => zCmd('backward'), back: () => zCmd('back'), copy: () => copySel(), cut: cutSel, del: deleteSel, paste: () => pasteClip() };
  const run = cmd => { try { const r = CMDS[cmd]?.(); r?.catch?.(err => console.debug('picture command', cmd, err)); } catch (err) { console.debug('picture command', cmd, err); } els.get(sel)?.focus({ preventScroll: true }); };

  // ---- keyboard: arrows nudge (Shift = bigger steps), Delete removes, Enter / Escape finish, Ctrl+C / X / V, Ctrl+] / [ ----
  function nudge(at, mv, m) {
    const next = at.kind === 'cell' ? { ...at, dx: (at.dx || 0) + mv[0], dy: (at.dy || 0) + mv[1] } : { ...at, x: (at.x || 0) + mv[0], y: (at.y || 0) + mv[1] };
    return { at: next, width: m.width, height: m.height };
  }
  function keys(e, key) {
    const m = model(key); if (!m) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey) {
      const lk = k.toLowerCase(), eat = () => { e.preventDefault(); e.stopPropagation(); };
      if (lk === 'c') { eat(); run('copy'); } else if (lk === 'x') { eat(); run('cut'); } else if (lk === 'v') { eat(); pasteSoon(true); }
      else if (k === ']' || k === '}') { eat(); run(e.shiftKey || k === '}' ? 'front' : 'forward'); }
      else if (k === '[' || k === '{') { eat(); run(e.shiftKey || k === '{' ? 'back' : 'backward'); }
      return;
    }
    const step = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
    if (mv) {
      e.preventDefault(); e.stopPropagation(); if (!m.can.move || !m.at) return;
      if (isOld(key) && !ready(idOf(key))) { prefetch(idOf(key)).then(() => { if (!dead) typingCommit(key, nudge(model(key).at, mv, model(key))); }); return; }
      typingCommit(key, nudge(m.at, mv, m));
    } else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); e.stopPropagation(); run('del'); }
    else if (k === 'Enter' || k === 'Escape') { e.preventDefault(); e.stopPropagation(); store.flush(); if (cropping) endCrop(); else deselect(); }
  }
  // Ctrl+V: the browser's paste event decides (a picture from another program wins); without one, HMP's own copy is pasted.
  let pasteTimer = 0, pasteSeen = false;
  const pasteSoon = force => { clearTimeout(pasteTimer); pasteSeen = false; pasteTimer = setTimeout(() => { if (!pasteSeen && !dead) pasteClip(); }, force ? 120 : 200); };
  const typingIn = a => !!(a && a !== document.body && a.closest?.('input,textarea,select,[contenteditable=""],[contenteditable=true]') && !a.closest?.('.hmp-pic'));
  const onPasteEvent = e => {
    if (dead) return; pasteSeen = true;
    if (typingIn(document.activeElement)) return;
    const fs = [...(e.clipboardData?.files || [])].filter(isImageFile);
    if (fs.length && !clipMod?.isOwnPaste(fs[0])) return; // a picture from another program: pasted() takes it
    if (!clipMod?.hasClip()) return;
    if (!fs.length && e.clipboardData?.getData?.('text/plain')) return; // text on the clipboard: not ours
    e.preventDefault(); e.stopImmediatePropagation(); pasteClip();
  };
  document.addEventListener('paste', onPasteEvent, true);
  // Keys also work when the focus is somewhere else on the page (but never while typing in a field).
  const onDocKey = e => {
    if (dead || !eligible() || typingIn(document.activeElement)) return;
    const a = document.activeElement, mod = e.ctrlKey || e.metaKey;
    if (!sel) { if (mod && !e.altKey && e.key.toLowerCase() === 'v' && clipMod?.hasClip() && (!a || a === document.body || container.contains(a))) pasteSoon(); return; }
    if (a?.closest?.('.hmp-pic')) return;
    if (!mod && !e.altKey && ['Delete', 'Backspace', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) keys(e, sel);
    else if (mod && !e.altKey && ['c', 'x', 'v', ']', '[', '}', '{'].includes(e.key.toLowerCase())) keys(e, sel);
  };
  document.addEventListener('keydown', onDocKey, true);

  // ---- adding ----
  async function place(image, cx, cy, opt = {}) {
    let at = await A.locate(cx, cy);
    if (!at) { toast('Drop the picture on a page of the document.'); return null; }
    const ps = A.pageSize?.(at);
    let w = image.pxWidth * PT, h = image.pxHeight * PT; // natural size at 96 dpi
    const cap = ps ? ps.w / 2 : Math.max(60, vp().width * PT / 2);
    if (w > cap) { h = h * cap / w; w = cap; }
    if (opt.center) { const k = pxPerPt(at); if (k && at.kind !== 'cell') at = { ...at, x: (at.x || 0) - w / 2, y: (at.y || 0) - h / 2 }; }
    at = keepOnPage(at, w, h);
    const key = PIC + nextN(store);
    change(key, undefined, { image, width: w, height: h, at }); select(key);
    return { key, at };
  }
  async function add(file, cx, cy, opt = {}) {
    const { n, b } = sizeOf(store);
    if (n >= LIMITS.count) { toast('That is a lot of pictures for one document. Save this copy first, then continue in the new file.'); return null; }
    let prep; try { prep = await prepareImage(file, file.name); } catch (e) { toast(e?.friendly ? e.message : "This picture can't be read here. Try a PNG or JPEG copy of it."); return null; }
    if (b + prep.image.bytes.length > LIMITS.bytes) { toast('The pictures in this document are getting very large. Save this copy first, then continue in the new file.'); return null; }
    const r = await place(prep.image, cx, cy, opt); if (!r) return null;
    toast(prep.note || r.at.hint || 'Picture added. Drag it to move it, or press Delete to remove it.');
    return r.key;
  }
  async function dropped({ files = [], uri = '', html = '', x, y }) {
    const imgsF = files.filter(isImageFile);
    if (imgsF.length) { let i = 0; for (const f of imgsF) { await add(f, x + i * 18, y + i * 18); i++; } return true; }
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
    await bootP; const v = vp(); let i = 0;
    for (const f of files) {
      if (clipMod?.isOwnPaste(f)) { await pasteClip(); continue; } // the PNG HMP itself put on the clipboard: the original picture is pasted instead
      if (!isImageFile(f)) { toast('That file is not a picture. Choose a PNG, JPEG or similar picture file.'); continue; }
      await add(f, v.left + v.width / 2 + i * 18, v.top + Math.min(v.height / 2, 240) + i * 18, { center: true }); i++;
    }
  }
  // A press the page saw before this module was loaded: select the picture under it (the same click).
  // Over the PDF reader the text under the pointer lives in the reader's frame, so the hit test looks there (as onDocDown does): a press on text,
  // also recognised text over a scanned page, must not select the picture behind it.
  async function press(cx, cy) {
    await bootP; if (!G) return false; if (!recs.size) await rescan();
    let at = { doc: document, ox: 0, oy: 0 };
    for (const f of (typeof A.frameDocs === 'function' ? A.frameDocs() : [])) { const r = f.doc.defaultView?.frameElement?.getBoundingClientRect(); if (r && cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) { at = f; break; } }
    const r = hitOld(cx, cy, at.doc, at.ox, at.oy); if (!r) return false;
    select(IMG + r.id); return true;
  }

  const bootP = Promise.all([import('./pic-geom.mjs?v=276631fc'), import('./pic-bar.mjs?v=c93706c2'), import('./pic-clipboard.mjs?v=aaae156c')]).then(([g, b, c]) => {
    if (dead) return; G = g; clipMod = c; bar = b.makeBar(cmd => run(cmd)); hookFrames(); paint(); return rescan();
  }).catch(e => console.debug('picture tools unavailable', e));
  paint();
  return {
    add, dropped, pick, pasted, press, refresh, relayout, select, deselect, count: () => sizeOf(store).n, ready: () => bootP,
    command: cmd => run(cmd), rescan,
    get selected() { return sel; }, get cropping() { return cropping; }, get existing() { return [...recs.values()]; },
    destroy() {
      dead = true; cancelAnimationFrame(raf); clearInterval(tick); clearInterval(hookTimer); clearTimeout(scanTimer); clearTimeout(pasteTimer); unsub?.();
      document.removeEventListener('hmp-doc-pages', onParts); removeEventListener('resize', onView); removeEventListener('scroll', onView, true); ro?.disconnect(); mo.disconnect();
      document.removeEventListener('pointerdown', mainDown, true); document.removeEventListener('pointerdown', wantsOut, true); document.removeEventListener('keydown', onDocKey, true); document.removeEventListener('paste', onPasteEvent, true);
      for (const [d, o] of frames) { try { d.removeEventListener('pointerdown', o.fn, true); d.removeEventListener('pointerdown', o.out); } catch {} } frames.clear();
      for (const r of hidRec.values()) { try { r.hide(false); } catch {} } hidRec.clear();
      for (const [el, old] of hid) el.style.visibility = old; hid.clear();
      layer.remove(); status.remove(); bar?.destroy(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear();
    },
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
// Warm-up: start every module the picture tools need at once, so they load side by side instead of one level after the other (the first press calls this
// while the text editor is still loading). The imports use the same URLs as the ones that follow, so the browser reuses them.
export function warm(ext) {
  return Promise.allSettled([import('./pic-geom.mjs?v=276631fc'), import('./pic-bar.mjs?v=c93706c2'), import('./pic-clipboard.mjs?v=aaae156c'), import('./doc-picture-dom.mjs?v=b06e7e75'),
    import('./pic-scan/index.mjs?v=e1ad3389').then(m => m.scannerFor(ext))]);
}
export async function zipAddPictures(kind, rep, readOriginal, pictures, { parts, names, edits, chunks } = {}) {
  const m = await writer('./doc-picture-xml.mjs'); if (typeof m.addPictures !== 'function') throw friendlyErr(MSG_NO_WRITER);
  const original = async name => { try { return (await readOriginal(name)) ?? null; } catch { return null; } };
  const whole = async fn => { const out = []; let n = 0; for await (const c of fn()) { out.push(c); n += c.length; } const b = new Uint8Array(n); let o = 0; for (const c of out) { b.set(c, o); o += c.length; } return b; };
  const had = new Set(rep.keys());   // what the text edits replaced BEFORE this save: a part's streamed bytes come from the package only while rep held nothing for it (a replacement set by this very save is read through its own `prev`)
  const getPart = async name => { if (!rep.has(name)) return await original(name); const v = rep.get(name); return typeof v === 'function' ? await whole(v) : v; };
  let more; try { more = await m.addPictures(kind, getPart, pictures, { ...(parts ? { parts } : {}), ...(edits ? { edits } : {}), ...(chunks ? { chunks: name => (had.has(name) ? null : chunks(name)) } : {}), ...(names ? { names: [...new Set([...names, ...rep.keys()])] } : {}), original }); } catch (e) { console.debug('addPictures failed', e); throw friendlyErr(e?.friendly || e?.hmpFriendly || e?.code ? e.message : 'The pictures could not be added to this file.'); }
  for (const [k, v] of more) rep.set(k, v);
}
export async function flatOdfAddPictures(xmlText, pictures, { edits } = {}) {
  const m = await writer('./doc-picture-xml.mjs'); if (typeof m.addPicturesFlatOdf !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.addPicturesFlatOdf(xmlText, pictures, edits ? { edits } : {}); } catch (e) { console.debug('addPicturesFlatOdf failed', e); throw friendlyErr(e?.friendly || e?.hmpFriendly || e?.code ? e.message : 'The pictures could not be added to this file.'); }
}
export async function pdfWithPictures(file, pictures, opt) {
  const m = await writer('./rebuild/pdf/pdf-pictures.mjs'); if (typeof m.savePdfWithPictures !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.savePdfWithPictures(file, pictures, opt); } catch (e) { console.debug('savePdfWithPictures failed', e); throw friendlyErr(e?.friendly || e?.hmpFriendly || e?.code ? e.message : 'The pictures could not be added to this PDF.'); }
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
  const m = await writer('./rebuild/text/text-pictures.mjs?v=46f64a88'); if (typeof m.saveTextWithPictures !== 'function') throw friendlyErr(MSG_NO_WRITER);
  try { return await m.saveTextWithPictures(kind, text, textPlaces(text, pictures), opt); } catch (e) { console.debug('saveTextWithPictures failed', e); throw friendlyErr(e?.friendly || e?.hmpFriendly || e?.code ? e.message : 'The pictures could not be added to this file.'); }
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
      const m = await import('./rebuild/text/text-pictures.mjs?v=46f64a88'), png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
      r = await m.saveTextWithPictures(kind, 'x\n', [{ image: { bytes: png, mime: 'image/png', pxWidth: 1, pxHeight: 1, name: 'x.png' }, width: 1, height: 1, at: { kind: 'flow', para: 'line:0', after: true } }], { name: 'x', encoding: 'utf-8' });
    } catch { r = null; }
    extCache.set(kind, r ? { ext: r.ext || null, note: r.note || '' } : { ext: null, note: '' });
  }
  return extCache.get(kind)[want];
}

// The glue the page uses: the picture UI for a document view that is being edited (de = the api of doc-edit.mjs startEditing).
export async function attachDocPictures({ session, de, file, ext, toast, onChange }) {
  const adapter = de.mode === 'sheet' ? (await import('./sheet-picture-edit.mjs?v=d29c3576')).makeSheetAdapter({ container: session.container })
    : (await import('./doc-picture-dom.mjs?v=b06e7e75')).makeDomAdapter({ container: session.container, api: de, file, ext });
  // Existing pictures: the scanner of the file's format family (pic-scan/index.mjs), lazily and only for what is on screen. No scanner: new pictures only.
  let reg = null, ac = null;
  const scan = async () => {
    reg ||= await import('./pic-scan/index.mjs?v=e1ad3389'); ac?.abort(); ac = new AbortController();
    return reg.scanPictures({ container: session.container, ext, file, api: de, pages: adapter.pages ? adapter.pages() : [], signal: ac.signal });
  };
  const ctl = attachPictures(session.container, { ...adapter, scan, store: de.store, toast, onChange });
  const destroy = ctl.destroy; ctl.destroy = () => { ac?.abort(); destroy(); };
  if (de.textKind) Promise.all([textPictureExt(de.textKind), textPictureExt(de.textKind, 'note')]).then(([e, n]) => { if (e) de.pictureExt = e; de.pictureNote = n || ''; });
  return ctl;
}
