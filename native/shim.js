// Runs in the page's own world before any page script (injected by preload.js). Local build only.
// Goal: the browser limits that make the web version ask the user to pick files do not exist here.
(() => {
  'use strict';
  const B = globalThis.__hmpBridge; if (!B || window.top !== window || window.opener || location.protocol !== 'http:') return;
  const N = globalThis.hmpNative = {
    isNative: true, platform: B.platform,
    pathOf: f => B.pathOf(f),
    // A real File for a local path, read through the app's own local server (ranges, no size limit, no prompt).
    async readLocalFile(p) {
      const st = B.stat(p); if (!st || !st.file) return null;
      const tok = B.token(p); if (!tok) return null;
      const r = await fetch(B.base() + '/__hmp_local/' + tok); if (!r.ok) return null;
      const blob = await r.blob();
      return new File([blob], st.name, { type: blob.type, lastModified: st.mtime });
    },
    isFolder: p => !!B.stat(p)?.dir,
    async readFolder(dir) {
      const files = [];
      for (const o of B.listFolder(dir)) { const f = await N.readLocalFile(o.full); if (f) { Object.defineProperty(f, 'webkitRelativePath', { value: o.rel }); files.push(f); } }
      return files;
    },
    async openFolder(dir) {
      const list = await N.readFolder(dir); const inp = document.getElementById('music-folder');
      if (inp && typeof inp.onchange === 'function' && list.length) { inp.onchange({ target: { files: list, value: '' } }); return true; }
      return false;
    }
  };
  // Files named on the command line, or sent by a second start of the app.
  const openPaths = async list => {
    if (document.readyState !== 'complete') await new Promise(r => addEventListener('load', r, { once: true }));
    await new Promise(r => setTimeout(r, 800));       // let the page finish wiring its drop handler
    const files = [];
    for (const p of list) {
      if (N.isFolder(p)) { await N.openFolder(p); continue; }
      const f = await N.readLocalFile(p); if (f) files.push(f);
    }
    if (!files.length) return;
    const dt = new DataTransfer(); files.forEach(f => dt.items.add(f));   // same path as dropping the files on the window
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true, bubbles: true }));
  };
  addEventListener('DOMContentLoaded', () => { const first = B.initialPaths(); if (first.length) openPaths(first); B.onOpenPaths(openPaths); });
  // 1. The File System Access pickers prompt; the local build reads paths directly instead. Make them "not available" so
  //    the page's own fallbacks (and the paths below) are used. showSaveFilePicker stays: saving somewhere is the user's choice.
  for (const k of ['showOpenFilePicker', 'showDirectoryPicker']) {
    try { Object.defineProperty(globalThis, k, { value: undefined, writable: true, configurable: true }); } catch {}
  }
  // 2. Hide the web-only "companion files" prompts: assets are served from the local folder.
  globalThis.hmpLocalBuild = true;

  // 3. Docking glue (the only window logic here): drag a dialog's caption out of the main window and it becomes its own OS window;
  //    move that window back over the main window and it merges again. The web app itself knows nothing about this.
  const proto = HTMLDialogElement.prototype, origModal = proto.showModal, origShow = proto.show, origClose = proto.close;
  const detached = new Map();                       // dialog -> { win, parent, next, modal, timer }
  const esc = v => String(v).replace(/["\\]/g, '\\$&');
  // The page looks its dialogs up in the main document: keep that working while one lives in another window.
  const dGet = Document.prototype.getElementById, dQ = Document.prototype.querySelector, dQA = Document.prototype.querySelectorAll;
  Document.prototype.getElementById = function (id) { const r = dGet.call(this, id); if (r || this !== document) return r; for (const d of detached.keys()) { if (d.id === id) return d; const f = d.querySelector('[id="' + esc(id) + '"]'); if (f) return f; } return null; };
  Document.prototype.querySelector = function (sel) { const r = dQ.call(this, sel); if (r || this !== document) return r; for (const d of detached.keys()) { try { const f = d.matches(sel) ? d : d.querySelector(sel); if (f) return f; } catch { return null; } } return null; };
  Document.prototype.querySelectorAll = function (sel) { const r = Array.from(dQA.call(this, sel)); if (this !== document) return r; for (const d of detached.keys()) { try { if (d.matches(sel)) r.push(d); r.push(...d.querySelectorAll(sel)); } catch {} } return r; };

  function detach(dlg, sx, sy, gx, gy) {
    if (detached.has(dlg) || !dlg.open) return;
    const r = dlg.getBoundingClientRect(), modal = dlg.matches(':modal');
    const w = window.open('about:blank', '_blank', `popup=yes,width=${Math.ceil(r.width)},height=${Math.ceil(r.height)},left=${Math.round(sx - gx)},top=${Math.round(sy - gy)}`);
    if (!w) return;
    const rec = { win: w, parent: dlg.parentNode, next: dlg.nextSibling, modal, timer: 0 };
    detached.set(dlg, rec);
    for (const n of document.querySelectorAll('style,link[rel="stylesheet"]')) w.document.head.append(w.document.importNode(n, true));
    w.document.documentElement.className = document.documentElement.className;
    w.document.body.style.cssText = 'margin:0;background:#f0f0f0;overflow:hidden';
    w.document.title = dlg.getAttribute('aria-label') || dlg.querySelector('.caption')?.textContent?.replace(/×/g, '').trim() || document.title;
    const st = w.document.createElement('style');
    st.textContent = 'dialog{position:static!important;display:block!important;margin:0!important;max-width:none!important;max-height:none!important;width:auto!important;box-shadow:none!important;border:0!important;transform:none!important;inset:auto!important}dialog>.caption{cursor:default!important}';
    w.document.head.append(st);
    origClose.call(dlg);                              // leave the main window's top layer first
    w.document.adoptNode(dlg); w.document.body.append(dlg); dlg.setAttribute('open', '');
    // Merge: when the popup stops moving with its centre over the main window, it goes back in.
    let last = '', still = 0, moved = false, home = '';
    rec.timer = setInterval(() => {
      if (w.closed) { clearInterval(rec.timer); return merge(dlg, false); }
      const pos = w.screenX + ',' + w.screenY; if (!home) home = pos;
      if (pos !== last) { last = pos; still = 0; if (pos !== home) moved = true; return; }
      if (!moved || ++still !== 3) return;
      moved = false;
      const cx = w.screenX + w.outerWidth / 2, cy = w.screenY + w.outerHeight / 2;
      if (cx > screenX && cx < screenX + outerWidth && cy > screenY && cy < screenY + outerHeight) merge(dlg, true);
    }, 150);
    w.addEventListener('pagehide', () => merge(dlg, false));
    setTimeout(() => dlg.addEventListener('close', function onc() { if (!detached.has(dlg)) return dlg.removeEventListener('close', onc); dlg.removeEventListener('close', onc); merge(dlg, false); }), 100); // after the close event our own origClose queued
    w.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); dlg.dispatchEvent(new Event('cancel', { cancelable: true })) && merge(dlg, false); } });
  }
  function merge(dlg, keepOpen) {
    const rec = detached.get(dlg); if (!rec) return; detached.delete(dlg); clearInterval(rec.timer);
    const w = rec.win; dlg.removeAttribute('open');
    try { document.adoptNode(dlg); (rec.parent.isConnected ? rec.parent : document.body).insertBefore(dlg, rec.next && rec.next.parentNode === rec.parent ? rec.next : null); } catch {}
    dlg.style.left = dlg.style.top = dlg.style.transform = '';
    if (keepOpen) (rec.modal ? origModal : origShow).call(dlg); else dlg.dispatchEvent(new Event('close'));
    try { w.close(); } catch {}
  }
  proto.close = function (rv) { const rec = detached.get(this); if (rec) { this.returnValue = rv ?? this.returnValue; merge(this, false); return; } return origClose.call(this, rv); };
  let drag = null;
  addEventListener('pointerdown', e => { const cap = e.target?.closest?.('dialog>.caption'); drag = cap && !e.target.closest('button') ? { dlg: cap.parentElement, gx: e.clientX - cap.parentElement.getBoundingClientRect().left, gy: e.clientY - cap.parentElement.getBoundingClientRect().top } : null; }, true);
  addEventListener('pointermove', e => { if (drag && (e.clientX < 0 || e.clientY < 0 || e.clientX > innerWidth || e.clientY > innerHeight)) { const d = drag; drag = null; try { detach(d.dlg, e.screenX, e.screenY, d.gx, d.gy); } catch (err) { globalThis.__hmpErr = String(err && err.stack || err); } } }, true);
  addEventListener('pointerup', () => { drag = null; }, true);
})();
