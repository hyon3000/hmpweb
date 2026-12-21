// In-place editing for documents drawn as HTML pages (mount-docx-html.mjs). Clicking a paragraph makes THAT paragraph editable
// where it is drawn; every change goes to the shared edit store (doc-edit.mjs) keyed "<part>:<paragraph number>", exactly like
// the canvas overlay, so Save As, undo and redo work unchanged. The file itself is never touched.
// Paragraphs carry data-i = paragraph number in word/document.xml (same numbering as doc-edit-xml.scan).
const textOf = p => { const c = p.cloneNode(true); for (const e of c.querySelectorAll('[data-x],math,img,p')) e.remove(); return c.textContent.replace(/​/g, ''); };
export function attachHtmlOverlay({ container, model, ui }) {
  const { items, store } = model, byI = new Map();
  items.forEach(it => { if (it.pi === 0) byI.set(it.para.i, it); });
  const orig = new WeakMap(); let dead = false, cur = null;
  const valueOf = it => { const v = store.edits.get(it.key); return v === undefined ? it.para.text : typeof v === 'string' ? v : v.gone ? '' : (v.parts || [it.para.text]).join(' '); };
  const paraAt = h => {
    let el = h.target?.closest?.('p[data-i]');
    if (!el && h.x != null) { for (const e of document.elementsFromPoint(h.x, h.y)) { el = e.closest?.('p[data-i]'); if (el && container.contains(el)) break; el = null; } }
    if (!el && h.x != null) { // between lines: the nearest paragraph that is close enough
      let best = null, bd = 40;
      for (const p of container.querySelectorAll('[data-hmp-html-doc] p[data-i]')) { const r = p.getBoundingClientRect(); const d = h.y < r.top ? r.top - h.y : h.y > r.bottom ? h.y - r.bottom : 0; if (d < bd && h.x >= r.left - 40 && h.x <= r.right + 40) { bd = d; best = p; } }
      el = best;
    }
    return el && container.contains(el) ? el : null;
  };
  const wired = new WeakSet();
  function wire(el, it) {
    el.contentEditable = 'true'; el.spellcheck = false; el.setAttribute('role', 'textbox'); el.setAttribute('aria-label', 'Edit this paragraph');
    el.style.outline = '2px solid #1a6fd6'; el.style.outlineOffset = '1px'; el.style.cursor = 'text';
    if (wired.has(el)) return; wired.add(el);
    el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ui.toast('Splitting a paragraph is not available here. You can change its words.'); } });
    el.addEventListener('paste', e => { e.preventDefault(); const t = (e.clipboardData?.getData('text/plain') || '').replace(/[\r\n]+/g, ' '); document.execCommand('insertText', false, t); });
    el.addEventListener('input', () => {
      if (dead) return; const now = textOf(el).replace(/[\r\n]+/g, ' ');
      store.typing(it.key, now === it.para.text ? undefined : now); ui.onEdit?.();
    });
    el.addEventListener('blur', () => { el.style.outline = ''; });
  }
  function put(el, it) { // show the current (edited) wording of a paragraph that was changed
    if (!orig.has(el)) orig.set(el, el.innerHTML);
    const keep = [...el.querySelectorAll('[data-x]')].filter(e => e.parentNode === el && e.previousSibling == null);
    const sp = el.querySelector('span:not([data-x])'), st = sp?.getAttribute('style') || '';
    const nodes = [...keep.map(k => k.cloneNode(true)), Object.assign(document.createElement('span'), { textContent: valueOf(it) })];
    nodes.at(-1).setAttribute('style', st); el.replaceChildren(...nodes);
  }
  function refreshAll() {
    for (const el of container.querySelectorAll('[data-hmp-html-doc] p[data-i]')) {
      const it = byI.get(+el.dataset.i); if (!it) continue;
      const edited = store.edits.has(it.key);
      if (edited) { if (textOf(el) !== valueOf(it)) put(el, it); } else if (orig.has(el)) { el.innerHTML = orig.get(el); orig.delete(el); }
    }
  }
  const mo = new MutationObserver(() => { if (!dead) queueMicrotask(refreshEdited); });
  function refreshEdited() { // pages that scroll back into view show their edits again
    for (const el of container.querySelectorAll('[data-hmp-html-doc] p[data-i]:not([contenteditable])')) { const it = byI.get(+el.dataset.i); if (it && store.edits.has(it.key) && textOf(el) !== valueOf(it)) put(el, it); }
  }
  const root = container.querySelector('[data-hmp-html-doc]'); if (root) mo.observe(root, { childList: true, subtree: true });
  return {
    async locate(h = {}) {
      const el = paraAt(h); if (!el) return false;
      const it = byI.get(+el.dataset.i);
      if (!it) { ui.toast('This text cannot be changed here.'); return true; }
      if (it.para.locked) { ui.toast('This text has special content and cannot be changed here.'); return true; }
      if (cur && cur !== el) { cur.removeAttribute('contenteditable'); cur.style.outline = ''; }
      cur = el; if (!el.isContentEditable) wire(el, it);
      el.focus({ preventScroll: true });
      try {
        let node = null, off = 0; const cp = h.x != null && (document.caretPositionFromPoint?.(h.x, h.y));
        if (cp && el.contains(cp.offsetNode)) { node = cp.offsetNode; off = cp.offset; }
        const r = document.createRange(), s = getSelection();
        if (node) r.setStart(node, off); else { r.selectNodeContents(el); r.collapse(false); }
        r.collapse(true); s.removeAllRanges(); s.addRange(r);
      } catch {}
      return true;
    },
    refresh() { refreshAll(); },
    destroy() { dead = true; mo.disconnect(); },
  };
}
