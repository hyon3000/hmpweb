// Character formatting inside the editable boxes of every document overlay (doc-overlay.mjs, doc-html-overlay.mjs,
// doc-rebuild-edit.mjs). ONE adapter: it paints a paragraph's text as pieces with inline formatting (live preview), reads the
// formatting back from the box after every keystroke (so typing inside formatted text keeps it), maps the selection to
// paragraph offsets, works out the state of the toolbar buttons (the file's own formatting + the user's changes) and applies
// a toolbar change to the selected words (or the word at the caret). Own MIT code; the model is rebuild/common/charfmt.mjs.
// The user's changes are kept in the shared edit store under 'fmt:<paragraph key>' as a span list (replaced as a whole).
import { addDelta, cleanSpans, deltaOver, editSpans, mergeDelta, segments, MIXED, PROPS } from './rebuild/common/charfmt.mjs?v=a7f94eec';
import { fontSubstitute, SERIF_FACE } from './office-region/font-fallback.mjs?v=67bf10ea';

export const FMT = 'fmt:';
export const DEFAULT_PT = 11;
const sig = spans => JSON.stringify(spans || []);

// CSS family list for a font name: the name itself, the viewer's look-alike (font-fallback.mjs), then a generic family.
export function cssFamily(name) {
  const sub = fontSubstitute(name), generic = SERIF_FACE.test(name) ? 'serif' : 'sans-serif';
  return '"' + String(name).replace(/["\\]/g, '') + '"' + (sub ? ',"' + sub + '"' : '') + ',' + generic;
}
// Inline CSS for one delta. Sizes are in em of the box's own font size (basePt = the size the box text stands for), so the
// preview follows zooming and the page scale without any recalculation.
export function cssText(d, basePt) {
  const s = [];
  if (d.bold !== undefined) s.push('font-weight:' + (d.bold ? 'bold' : 'normal'));
  if (d.italic !== undefined) s.push('font-style:' + (d.italic ? 'italic' : 'normal'));
  if (d.underline !== undefined || d.strike !== undefined) s.push('text-decoration:' + ([d.underline && 'underline', d.strike && 'line-through'].filter(Boolean).join(' ') || 'none'));
  if (d.size !== undefined) s.push('font-size:' + (d.size / (basePt || DEFAULT_PT)).toFixed(4) + 'em');
  if (d.color !== undefined) s.push('color:' + (d.color === 'auto' ? '#000' : d.color));
  if (d.font !== undefined) s.push('font-family:' + cssFamily(d.font));
  return s.join(';');
}
export const basePtOf = (baseSpans, fallback = DEFAULT_PT) => { const f = (baseSpans || []).find(x => x.s === 0 && x.d?.size); return f ? f.d.size : fallback; };

// ---- the text of a block, with special children (pictures, fields) left out ------------------------------------------------
function* texts(block, skip) {
  const tw = block.ownerDocument.createTreeWalker(block, 4);
  for (let t = tw.nextNode(); t; t = tw.nextNode()) if (!(skip && t.parentElement?.closest(skip))) yield t;
}
export const blockText = (block, skip) => { let s = ''; for (const t of texts(block, skip)) s += t.data; return s; };
// Offset (in the block's text) of a DOM boundary point.
export function pointOffset(block, node, off, skip) {
  let acc = 0;
  const ref = node.nodeType === 1 ? node.childNodes[off] : null;
  for (const t of texts(block, skip)) {
    if (t === node) return acc + off;
    if (node.nodeType === 1) {
      const before = ref ? !!(ref.compareDocumentPosition(t) & 2) : (node.contains(t) || !!(node.compareDocumentPosition(t) & 2));
      if (!before) return acc;
    }
    acc += t.length;
  }
  return acc;
}
export function selectionIn(block, skip) {
  const sel = block.ownerDocument.getSelection?.(); if (!sel || !sel.rangeCount) return null;
  const a = sel.anchorNode, f = sel.focusNode; if (!a || !f || !block.contains(a) || !block.contains(f)) return null;
  const x = pointOffset(block, a, sel.anchorOffset, skip), y = pointOffset(block, f, sel.focusOffset, skip);
  return { s: Math.min(x, y), e: Math.max(x, y) };
}
export function setSelection(block, s, e, skip) {
  const d = block.ownerDocument, sel = d.getSelection(); if (!sel) return;
  const r = d.createRange(); let acc = 0, a = null, b = null, last = null;
  for (const t of texts(block, skip)) {
    last = t;
    if (!a && s <= acc + t.length) a = [t, s - acc];
    if (!b && e <= acc + t.length) { b = [t, e - acc]; break; }
    acc += t.length;
  }
  try {
    if (!a) a = last ? [last, last.length] : [block, 0]; if (!b) b = last ? [last, last.length] : a;
    r.setStart(a[0], a[1]); r.setEnd(b[0], b[1]); sel.removeAllRanges(); sel.addRange(r);
  } catch {}
}
const isWord = ch => !!ch && /[\p{L}\p{N}_]/u.test(ch);
export function wordAt(text, off) {
  let s = off, e = off;
  if (!isWord(text[off]) && isWord(text[off - 1])) { s = e = off - 1; }
  if (!isWord(text[s])) return { s: off, e: off };
  while (s > 0 && isWord(text[s - 1])) s--;
  while (e < text.length && isWord(text[e])) e++;
  return { s, e };
}

// ---- painting and reading ---------------------------------------------------------------------------------------------------
// The file's own formatting follows the text when the wording was changed (one replaced stretch, found from both ends).
export function shiftBase(base, orig, text) {
  if (!base?.length || orig === text) return base || [];
  let p = 0; const n = Math.min(orig.length, text.length); while (p < n && orig[p] === text[p]) p++;
  let q = 0; while (q < n - p && orig[orig.length - 1 - q] === text[text.length - 1 - q]) q++;
  return editSpans(base, p, orig.length - p - q, text.length - p - q);
}
// base (file's formatting) with the user's spans on top: one list, for the preview and for the toolbar state.
export function overlay(base, spans, len) {
  let out = (base || []).map(x => ({ ...x }));
  for (const sp of spans || []) out = addDelta(out, sp.s, sp.e, sp.d, len);
  return out;
}
const at = (spans, i) => { for (const x of spans) if (x.s <= i && i < x.e) return x.d; return null; };

// Paint `text` into `block` as pieces; data-f on a piece carries the user's delta (what readSpans reads back), the inline style
// shows the effective look (file's formatting + the user's).
export function paintBlock(block, text, spans, { base, basePt, skip } = {}) {
  const frag = block.ownerDocument.createDocumentFragment(), len = text.length;
  const cuts = new Set([0, len]); for (const x of [...(base || []), ...(spans || [])]) { if (x.s < len) cuts.add(Math.max(0, x.s)); if (x.e <= len) cuts.add(x.e); }
  const pts = [...cuts].filter(c => c >= 0 && c <= len).sort((a, b) => a - b), pt = basePt || basePtOf(base);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], piece = text.slice(a, b), ed = at(spans || [], a), eff = mergeDelta(at(base || [], a), ed);
    if (!eff) { frag.append(piece); continue; }
    const sp = block.ownerDocument.createElement('span');
    if (ed) sp.dataset.f = JSON.stringify(ed);
    sp.style.cssText = cssText(eff, pt); sp.textContent = piece; frag.append(sp);
  }
  if (skip) { // keep special children (fields, pictures) where they are: only the text pieces are replaced
    const keep = [...block.childNodes].filter(n => n.nodeType === 1 && n.matches?.(skip));
    block.replaceChildren(...keep, frag);
  } else block.replaceChildren(frag);
  if (!len && !skip && block.tagName === 'DIV' && !block.firstChild) block.append(block.ownerDocument.createElement('br'));
}
// The user's formatting as a span list, read from the pieces of the block (every text node reports the data-f above it).
export function readSpans(block, skip) {
  const raw = []; let acc = 0;
  for (const t of texts(block, skip)) {
    let d = null;
    for (let n = t.parentElement; n && n !== block.parentElement; n = n.parentElement) { if (n.dataset?.f) { try { d = JSON.parse(n.dataset.f); } catch {} break; } if (n === block) break; }
    if (d && t.length) raw.push({ s: acc, e: acc + t.length, d });
    acc += t.length;
  }
  return cleanSpans(raw, acc);
}
// Typing goes to the store together with the formatting that moved with the text (one Undo step per burst).
export function commitTyping(store, key, val, block, skip) {
  const fk = FMT + key, spans = block ? readSpans(block, skip) : [], cur = store.edits.get(fk);
  if (sig(spans) === sig(cur) || (!spans.length && cur === undefined)) store.typing(key, val);
  else store.typingMulti([[key, val], [fk, spans.length ? spans : undefined]]);
}
// Drop what the file already has, so a toggled-back change leaves no edit behind.
function prune(spans, base) {
  if (!base?.length) return spans;
  const out = [];
  for (const sp of spans) {
    const have = deltaOver(base, sp.s, sp.e), d = {};
    for (const k of PROPS) if (sp.d[k] !== undefined && have[k] !== sp.d[k]) d[k] = sp.d[k];
    if (Object.keys(d).length) out.push({ s: sp.s, e: sp.e, d });
  }
  return cleanSpans(out);
}

// ---- the adapter every overlay owns ------------------------------------------------------------------------------------------
// find(): the paragraph the selection is in, or null: { key, block, orig (original text), base (file's SPANS or undefined), basePt?,
//   refocus? } .  store: the shared edit store.  onChange(): tell the page something was edited.  skip: selector of special children.
export function makeFmt({ store, find, onChange, skip = '[data-x],math,img', fonts, caps, kind }) {
  let last = null; // the last selection that was inside text: { c, s, e }, kept while the toolbar has the focus
  const inBar = () => !!document.activeElement?.closest?.('.hmp-fmtbar');
  function now() {
    const c = find();
    if (c) { const r = selectionIn(c.block, skip); if (r) { last = { c, ...r }; return last; } }
    return inBar() && last?.c.block.isConnected ? last : null;
  }
  function range(h) {
    const text = blockText(h.c.block, skip);
    if (h.s !== h.e) return { s: h.s, e: h.e, text };
    return { ...wordAt(text, h.s), text };
  }
  const merged = (h, text) => { const base = shiftBase(h.c.base, h.c.orig, text); return { base, all: overlay(base, readSpans(h.c.block, skip), text.length) }; };
  const api = {
    kind, caps, fonts: () => { try { return (fonts?.() || []).filter(Boolean); } catch { return []; } },
    // The toolbar state: per property true / false / MIXED / undefined (the file does not say), or null when no caret is in text.
    state() {
      const h = now(); if (!h) return null;
      const text = blockText(h.c.block, skip), { all } = merged(h, text);
      let s = h.s, e = h.e; if (s === e) { const w = wordAt(text, s); if (w.e > w.s) { s = w.s; e = w.e; } else { s = Math.max(0, s - 1); e = Math.min(text.length, s + 1); } }
      const st = deltaOver(all, s, Math.max(e, s + 1)); st.mixed = MIXED;
      const rr = h.c.block.getBoundingClientRect(), fe = h.c.block.ownerDocument.defaultView?.frameElement, fr = fe ? fe.getBoundingClientRect() : { left: 0, top: 0 };
      st.rect = { left: rr.left + fr.left, top: rr.top + fr.top, right: rr.right + fr.left, bottom: rr.bottom + fr.top };
      return st;
    },
    // delta: the changed properties only. The selected words (or the word at the caret) get it; the box shows it at once.
    apply(delta) {
      const h = now(); if (!h) return false;
      const { s, e, text } = range(h); if (e <= s) return false;
      if (h.c.prepare) { const b = h.c.prepare(); if (b) h.c.block = b; }
      const before = store.edits.get(FMT + h.c.key), { base } = merged(h, text);
      const spans = prune(addDelta(readSpans(h.c.block, skip), s, e, delta, text.length), base);
      if (sig(spans) === sig(before || [])) return true;
      paintBlock(h.c.block, text, spans, { base, basePt: h.c.basePt || basePtOf(h.c.base), skip: h.c.special ? skip : undefined });
      store.group([{ key: FMT + h.c.key, before, after: spans.length ? spans : undefined }]);
      if (h.c.focus !== false) { try { (h.c.editable || h.c.block).focus({ preventScroll: true }); } catch {} }
      setSelection(h.c.block, h.s, h.e, skip); last = { c: h.c, s: h.s, e: h.e };
      onChange?.(); return true;
    },
    // Ctrl/Cmd + B, I, U (and Ctrl+Shift+X for strike-through). Returns true when the key was handled.
    shortcut(e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return false;
      const k = e.key.toLowerCase(), p = k === 'b' && !e.shiftKey ? 'bold' : k === 'i' && !e.shiftKey ? 'italic' : k === 'u' && !e.shiftKey ? 'underline' : k === 'x' && e.shiftKey ? 'strike' : null;
      if (!p) return false;
      e.preventDefault(); e.stopPropagation();
      if (caps && caps[p] === false) return true;
      const st = api.state(); if (!st) return true;
      api.apply({ [p]: st[p] === true ? false : true }); return true;
    },
    // beforeinput from the browser's own menus / phone keyboards (formatBold ...): same path.
    beforeinput(e) {
      const p = { formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline', formatStrikeThrough: 'strike' }[e.inputType];
      if (!p) return false; e.preventDefault(); if (caps && caps[p] === false) return true;
      const st = api.state(); if (st) api.apply({ [p]: st[p] === true ? false : true }); return true;
    },
    paint: (c, text, spans) => paintBlock(c.block, text, spans || [], { base: shiftBase(c.base, c.orig, text), basePt: c.basePt || basePtOf(c.base), skip: c.special ? skip : undefined }),
    skip,
  };
  return api;
}
export { segments, sig as spansSig };
