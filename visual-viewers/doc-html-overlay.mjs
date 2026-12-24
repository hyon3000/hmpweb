// In-place editing for documents drawn as HTML pages (mount-docx-html.mjs). Clicking a paragraph makes THAT paragraph editable
// where it is drawn; every change goes to the shared edit store (doc-edit.mjs) keyed "<part>:<paragraph number>", exactly like
// the canvas overlay, so Save As, undo and redo work unchanged. The file itself is never touched.
// Paragraphs carry data-i = paragraph number in word/document.xml (same numbering as doc-edit-xml.scan).
import { FMT, makeFmt, paintBlock, readSpans, commitTyping, shiftBase, basePtOf, spansSig } from './doc-fmt-dom.mjs?v=e67635b8';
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
  const wired = new WeakSet(), baseCache = new Map();
  const baseOf = it => { if (!baseCache.has(it.key)) { let b; try { b = model.fmt?.base?.(it); } catch { b = undefined; } baseCache.set(it.key, Array.isArray(b) ? b : undefined); } return baseCache.get(it.key); };
  const wrapOf = el => el.querySelector(':scope>[data-fb]');
  const touched = it => store.edits.has(it.key) || store.edits.has(FMT + it.key);
  const fmtStale = (el, it) => { const w = wrapOf(el); return spansSig(w ? readSpans(w) : []) !== spansSig(store.edits.get(FMT + it.key) || []); };
  const fmt = makeFmt({
    store, onChange: () => ui.onEdit?.(), kind: model.fmt?.kind, caps: model.fmt?.caps, fonts: () => model.fmt?.fonts?.(),
    find() {
      const sel = getSelection(), n = sel?.anchorNode, host = n && (n.nodeType === 1 ? n : n.parentElement), el = host?.closest?.('p[data-i]');
      if (!el || !el.isContentEditable || !container.contains(el)) return null;
      const it = byI.get(+el.dataset.i); if (!it) return null;
      const base = baseOf(it);
      return { key: it.key, block: wrapOf(el) || el, editable: el, orig: it.para.text, base, basePt: basePtOf(base), prepare: () => { if (!wrapOf(el)) put(el, it); return wrapOf(el); } };
    },
  });
  function wire(el, it) {
    el.contentEditable = 'true'; el.spellcheck = false; el.setAttribute('role', 'textbox'); el.setAttribute('aria-label', 'Edit this paragraph');
    el.style.outline = '2px solid #1a6fd6'; el.style.outlineOffset = '1px'; el.style.cursor = 'text';
    if (wired.has(el)) return; wired.add(el);
    el.addEventListener('beforeinput', e => { fmt.beforeinput(e); });
    el.addEventListener('keydown', e => { if (fmt.shortcut(e)) return; if (e.key === 'Enter') { e.preventDefault(); ui.toast('Splitting a paragraph is not available here. You can change its words.'); } });
    el.addEventListener('paste', e => { e.preventDefault(); const t = (e.clipboardData?.getData('text/plain') || '').replace(/[\r\n]+/g, ' '); document.execCommand('insertText', false, t); });
    el.addEventListener('input', () => {
      if (dead) return; const now = textOf(el).replace(/[\r\n]+/g, ' ');
      commitTyping(store, it.key, now === it.para.text ? undefined : now, wrapOf(el)); ui.onEdit?.();
    });
    el.addEventListener('blur', () => { el.style.outline = ''; });
  }
  function put(el, it) { // show the current (edited) wording of a paragraph that was changed
    if (!orig.has(el)) orig.set(el, el.innerHTML);
    const keep = [...el.querySelectorAll('[data-x]')].filter(e => e.parentNode === el && e.previousSibling == null);
    const sp = el.querySelector('span:not([data-x])'), st = sp?.getAttribute('style') || '';
    const w = document.createElement('span'), text = valueOf(it), base = baseOf(it); w.dataset.fb = '1';
    if (st) w.setAttribute('style', st);
    paintBlock(w, text, store.edits.get(FMT + it.key) || [], { base: shiftBase(base, it.para.text, text), basePt: basePtOf(base) });
    el.replaceChildren(...keep.map(k => k.cloneNode(true)), w);
  }
  function refreshAll() {
    for (const el of container.querySelectorAll('[data-hmp-html-doc] p[data-i]')) {
      const it = byI.get(+el.dataset.i); if (!it) continue;
      const edited = touched(it);
      if (edited) { if (textOf(el) !== valueOf(it) || fmtStale(el, it)) put(el, it); } else if (orig.has(el)) { el.innerHTML = orig.get(el); orig.delete(el); }
    }
  }
  const mo = new MutationObserver(() => { if (!dead) queueMicrotask(refreshEdited); });
  function refreshEdited() { // pages that scroll back into view show their edits again
    for (const el of container.querySelectorAll('[data-hmp-html-doc] p[data-i]:not([contenteditable])')) { const it = byI.get(+el.dataset.i); if (it && touched(it) && (textOf(el) !== valueOf(it) || fmtStale(el, it))) put(el, it); }
  }
  const root = container.querySelector('[data-hmp-html-doc]'); if (root) mo.observe(root, { childList: true, subtree: true });
  return {
    fmt,
    // Picture placing: the nearest paragraph (store key) and its drawn rectangle; no box is opened. Far from any text: estimated from h.ratio.
    async paraAt(h = {}) {
      const el = paraAt(h), it = el && byI.get(+el.dataset.i);
      if (it) { const r = el.getBoundingClientRect(); return { key: it.key, part: model.partOf?.(it) || undefined, rect: { top: r.top, bottom: r.bottom, height: r.height } }; }
      const all = items.filter(x => x.pi === 0); if (!all.length) return null;
      const f = all[Math.min(all.length - 1, Math.max(0, Math.round((h.ratio ?? 0) * (all.length - 1))))]; return { key: f.key, part: model.partOf?.(f) || undefined, rect: null };
    },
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
