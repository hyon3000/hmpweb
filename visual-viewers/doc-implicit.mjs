// Click-to-edit for documents: no "Edit" button needed. Clicking in the text (or typing after selecting some text)
// puts the caret where you clicked, right in the text (doc-edit.mjs). There is no separate editor window. Edits are tracked by doc-edit.mjs; this module only
//  - starts editing on the first click / key / paste,
//  - shows a small "Edited — Save as…" chip while there are unsaved edits,
//  - maps Ctrl+S to the Save As dialog,
//  - says in one friendly line when a file cannot be edited (huge / older file type).
// Loaded after a document is shown; it holds a few listeners and nothing that grows with the file.
const FIELD = 'button,a,input,select,textarea,summary,label,[role=button],[role=slider],[role=menuitem],[role=tab],[contenteditable=""],[contenteditable=true],.hmp-editbar,.hde-chip,.hde-toast';
const MODAL = 'dialog[open]:not(#playlist):not(.hmp-offline-banner)'; // the playlist is a side panel, not a modal window
const BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,td,th,div,pre,blockquote,dd,dt,figcaption,article,section';

export function attachImplicit({ session, begin, getEdit, saveAs, blocked }) {
  const c = session.container; let starting = null, dead = false, noteShown = false, buf = [], toastTimer = 0;
  if (getComputedStyle(c).position === 'static') c.style.position = 'relative';
  const chip = Object.assign(document.createElement('button'), { type: 'button', className: 'hde-chip', hidden: true, textContent: 'Edited — Save as…', title: 'Your changes are not saved yet. Press Ctrl+S or click here to save a new copy. The original file is not changed.' });
  chip.style.cssText = 'position:absolute;right:16px;bottom:14px;z-index:9;font:13px system-ui,sans-serif;padding:5px 12px;border:1px solid #1a6fd6;border-radius:14px;background:#eaf3ff;color:#0d4a99;cursor:pointer;box-shadow:0 1px 4px #0003';
  chip.onclick = () => saveAs();
  const toast = Object.assign(document.createElement('div'), { className: 'hde-toast', hidden: true });
  toast.setAttribute('role', 'status');
  toast.style.cssText = 'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:13;max-width:min(560px,92%);font:13px system-ui,sans-serif;padding:7px 12px;border-radius:4px;background:#222;color:#fff;box-shadow:0 2px 8px #0006';
  c.append(chip, toast);
  function note(text) { toast.textContent = text; toast.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, 7000); }
  const live = () => !dead && c.isConnected;
  const isField = el => !!el && el !== document.body && !!el.closest?.('input,select,textarea,[contenteditable=""],[contenteditable=true]');

  // Where was the click? Text block, offset in it, and (for the plain-text viewer) the line number.
  function scroller(el) { for (let e = el; e && e !== c.parentElement; e = e.parentElement) { if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e; } return null; }
  function hintAt(x, y, target) {
    const h = { ratio: 0, x, y, target };
    let node = null, off = 0;
    try { const cp = document.caretPositionFromPoint?.(x, y); if (cp) { node = cp.offsetNode; off = cp.offset; } else { const r = document.caretRangeFromPoint?.(x, y); if (r) { node = r.startContainer; off = r.startOffset; } } } catch {}
    const sel = getSelection();
    if (sel && !sel.isCollapsed && c.contains(sel.anchorNode)) h.sel = sel.toString().slice(0, 2000);
    if ((!node || node.nodeType !== 3 || !c.contains(node)) && sel?.anchorNode?.nodeType === 3 && c.contains(sel.anchorNode)) { node = sel.anchorNode; off = sel.anchorOffset; }
    const sc = scroller(target || node?.parentElement);
    if (sc && x != null) { const r = sc.getBoundingClientRect(), span = Math.max(1, sc.scrollHeight); h.ratio = Math.min(1, Math.max(0, (sc.scrollTop + (y - r.top)) / span)); }
    if (node && node.nodeType === 3 && c.contains(node)) {
      let el = node.parentElement; while (el && el !== c && /^inline/.test(getComputedStyle(el).display)) el = el.parentElement;
      if (el && el !== c && !el.matches?.('article,section') ) {
        const r = document.createRange(); r.selectNodeContents(el); r.setEnd(node, Math.min(off, node.length));
        const text = el.textContent || '';
        h.offset = r.toString().length;
        if (text.length <= 2000) h.block = text; else h.snippet = text.slice(Math.max(0, h.offset - 24), h.offset + 24);
        const sib = el.parentElement, inp = c.querySelector('input[aria-label="Text block"]');
        if (inp && sib && sib.tagName === 'ARTICLE') { const n = Number(inp.value); if (Number.isFinite(n) && n >= 1) h.line = n - 1 + Array.prototype.indexOf.call(sib.children, el); }
      } else h.snippet = (node.textContent || '').slice(Math.max(0, off - 24), off + 24);
    }
    { const dr = node?.parentElement?.closest?.('[data-row]'), n = dr && parseInt(dr.firstChild?.textContent, 10); if (n >= 1 && c.contains(dr)) h.line = n - 1; } // code viewer: the row's own line number, so a click in a huge file opens the right section
    if (node && node.nodeType === 3 && c.contains(node)) { h.node = node; h.nodeOff = off; }
    return h;
  }

  // A press that the picture layer takes (a picture, also one drawn over text) must not open a text box or place a caret: the click belongs to the picture.
  async function pictureTookPress(x, y) {
    const pp = globalThis.hmpPicPress; if (!pp || x == null || performance.now() - pp.t > 4000 || Math.abs(pp.x - x) > 8 || Math.abs(pp.y - y) > 8) return false;
    if (pp.hit === undefined) { try { await pp.done; } catch {} }
    return !!pp.hit;
  }
  async function startWith(hint, at) {
    if (!live()) return null;
    if (at && await pictureTookPress(at.x, at.y)) return null;
    if (!starting) starting = (async () => {
      try {
        const de = await begin();
        if (!de) { dead = true; const m = typeof session.editMessage === 'function' ? session.editMessage() : session.editMessage; if (m) note(m); return null; }
        await de.locate(hint);
        return de;
      } finally { starting = null; }
    })();
    return starting;
  }
  async function replay() {
    const items = buf; buf = []; if (!items.length) return;
    const ta = document.activeElement; if (!ta) return;
    if (ta.isContentEditable && c.contains(ta)) { // edit in the page itself: replay the keys as ordinary editing commands
      for (const it of items) { try { if (it.t === 'del') document.execCommand('delete'); else if (it.t === 'fdel') document.execCommand('forwardDelete'); else if (it.t === 'enter') document.execCommand('insertParagraph'); else document.execCommand('insertText', false, it.s); } catch {} }
      return;
    }
    if (ta.tagName !== 'TEXTAREA' || ta.readOnly) return;
    for (const it of items) {
      let ok = false;
      try {
        if (it.t === 'del') ok = document.execCommand('delete'); else if (it.t === 'fdel') ok = document.execCommand('forwardDelete');
        else ok = document.execCommand('insertText', false, it.s);
      } catch {}
      if (!ok && it.s != null) { const a = ta.selectionStart, b = ta.selectionEnd; ta.setRangeText(it.s, a, b, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  }

  const click = async e => {
    if (!live() || e.button !== 0 || blocked()) return;
    if (e.target.closest?.(FIELD)) return;
    const s = getSelection(); if (s && !s.isCollapsed) return; // dragging to select text (for copying) must keep working
    const info = session.editInfo;
    if (info?.no) { if (!noteShown) { noteShown = true; note(info.no); } return; }
    if (await pictureTookPress(e.clientX, e.clientY)) return;
    await startWith(hintAt(e.clientX, e.clientY, e.target), { x: e.clientX, y: e.clientY });
    await replay();
  };
  c.addEventListener('click', click);
  // The PDF reader lives in a same-origin frame, so its clicks never reach this container: listen inside the frame (PDF only).
  const hooked = new WeakSet();
  const frameClick = async e => {
    if (!live() || e.button !== 0 || blocked()) return;
    const d = e.target.ownerDocument, t = e.target;
    if (t.closest?.('button,a,input,select,textarea,[contenteditable=true],.hmp-rb') || !t.closest?.('.textLayer,.page')) return;
    const sel = d.getSelection(); if (sel && !sel.isCollapsed) return;
    if ((d.defaultView?.PDFViewerApplication?.pdfViewer?.annotationEditorMode ?? 0) > 0) return;
    if (session.editInfo?.no) { if (!noteShown) { noteShown = true; note(session.editInfo.no); } return; }
    const fe = d.defaultView?.frameElement, fr = fe?.getBoundingClientRect(), fx = e.clientX + (fr ? fr.left + fe.clientLeft : 0), fy = e.clientY + (fr ? fr.top + fe.clientTop : 0);
    if (await pictureTookPress(fx, fy)) return;
    await startWith({ ratio: 0, frame: { doc: d, x: e.clientX, y: e.clientY, target: t } }, { x: fx, y: fy });
  };
  const frameKey = e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's' && live()) { const de = session.docEdit; if (de && de.dirty()) { e.preventDefault(); e.stopImmediatePropagation(); saveAs(); } } };
  const hookTimer = session.editInfo?.mode === 'rebuild' ? setInterval(() => {
    if (!live()) return;
    for (const f of c.querySelectorAll('iframe')) { let d = null; try { d = f.contentDocument; } catch {} if (!d?.body || hooked.has(d)) continue; hooked.add(d); d.addEventListener('click', frameClick); d.addEventListener('keydown', frameKey, true); }
  }, 500) : 0;

  const armed = () => {
    if (!live() || session.editInfo?.no || blocked()) return false;
    if (document.querySelector(MODAL)) return false;
    const a = document.activeElement; if (isField(a)) return false;
    const s = getSelection();
    if (s && !s.isCollapsed && c.contains(s.anchorNode)) return true;
    return !!starting || (!!a && a !== document.body && c.contains(a) && !a.closest?.('button,a,summary,label,[role=button]'));
  };
  const onKey = async e => {
    if (!live()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      const de = session.docEdit;
      if (!de || !(de.open || de.dirty()) || document.querySelector(MODAL)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (de.dirty()) saveAs(); else note('Nothing to save yet. Click in the text and type to make a change.');
      return;
    }
    if (mod && !e.altKey && !e.isComposing && !isField(document.activeElement) && !document.querySelector(MODAL)) { // undo / redo also work when no text box has the focus (for example right after an undo)
      const k = e.key.toLowerCase(), de = session.docEdit;
      if (de && k === 'z' && !e.shiftKey && de.canUndo()) { e.preventDefault(); e.stopImmediatePropagation(); de.undo(); return; }
      if (de && (k === 'y' || (k === 'z' && e.shiftKey)) && de.canRedo()) { e.preventDefault(); e.stopImmediatePropagation(); de.redo(); return; }
    }
    if (e.isComposing || e.key === 'Process' || mod || e.altKey) return;
    let item = null;
    if (e.key.length === 1) item = { t: 'ins', s: e.key }; else if (e.key === 'Backspace') item = { t: 'del' }; else if (e.key === 'Delete') item = { t: 'fdel' };
    else if (e.key === 'Enter' && session.docEdit?.mode === 'text') item = { t: 'ins', s: '\n' };
    else if (e.key === 'Enter' && (session.docEdit?.mode ?? session.editInfo?.mode) === 'md') item = { t: 'enter' };
    if (!item || !armed()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    buf.push(item);
    const s = getSelection(), a = document.activeElement;
    await startWith(hintAt(null, null, s?.anchorNode?.parentElement || a));
    await replay();
  };
  document.addEventListener('keydown', onKey, true);
  const onPaste = async e => {
    if (!armed()) return;
    const t = e.clipboardData?.getData('text/plain'); if (!t) return;
    e.preventDefault(); buf.push({ t: 'ins', s: t });
    await startWith(hintAt(null, null, getSelection()?.anchorNode?.parentElement));
    await replay();
  };
  document.addEventListener('paste', onPaste, true);

  // Web pages: the page lives in a frame, so it reports its own clicks, typing and undo keys (html-iframe.mjs).
  const onHtmlBegin = async () => {
    if (!live() || blocked()) return;
    if (session.editInfo?.no) { if (!noteShown) { noteShown = true; note(session.editInfo.no); } return; }
    const de = await startWith({ ratio: 0 });
    if (de) { c.hmpDocEdit = de; c.dispatchEvent(new CustomEvent('hmp-html-de')); }
  };
  const onHtmlHistory = e => { const de = getEdit(); if (e.detail?.save) { if (de?.dirty()) saveAs(); else note('Nothing to save yet. Click in the text and type to make a change.'); return; } if (e.detail?.redo) de?.redo(); else de?.undo(); };
  const onHtmlNote = e => note(String(e.detail || ''));
  c.addEventListener('hmp-html-begin', onHtmlBegin); c.addEventListener('hmp-html-history', onHtmlHistory); c.addEventListener('hmp-html-note', onHtmlNote);
  return {
    update() { const de = getEdit(); chip.hidden = !(de && de.dirty()); },
    note,
    destroy() { dead = true; clearTimeout(toastTimer); clearInterval(hookTimer); c.removeEventListener('click', click); c.removeEventListener('hmp-html-begin', onHtmlBegin); c.removeEventListener('hmp-html-history', onHtmlHistory); c.removeEventListener('hmp-html-note', onHtmlNote); document.removeEventListener('keydown', onKey, true); document.removeEventListener('paste', onPaste, true); chip.remove(); toast.remove(); },
  };
}
