// ONE formatting toolbar for every document that is in text-edit mode (Bold, Italic, Underline, Strike-through, size, colour,
// font). It shows while the caret / selection is inside editable text and is hidden otherwise. It owns no formatting logic:
// getState() says what the selection looks like, onApply(delta) changes it (doc-fmt-dom.mjs does both for every overlay).
import { COMMON_SIZES, COMMON_FONTS, BUNDLED_FONTS, CAP_REASON, MIXED, normSize, pushRecent } from './rebuild/common/charfmt.mjs?v=a7f94eec';
import { fontSubstitute } from './office-region/font-fallback.mjs?v=67bf10ea';
import { cssFamily } from './doc-fmt-dom.mjs?v=e67635b8';

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmp-fmtbar{position:absolute;left:0;right:0;top:0;z-index:8;box-shadow:0 2px 6px #0003;border-bottom:1px solid #b9c2d0}.hmp-fmtbar[hidden]{display:none}[data-hmp-pic-sel] .hmp-fmtbar{display:none!important}'
    + '@media(max-width:600px){.hmp-fmtbar .hde-reason{display:none}}.hmp-fmtbar .hmp-fg{display:flex;gap:4px;align-items:center}'
    + '.hmp-fmtbar button,.hmp-fmtbar select,.hmp-fmtbar input{font:inherit;min-height:32px;box-sizing:border-box}.hmp-fmtbar input[type=color]{width:36px;padding:1px;cursor:pointer}'
    + '.hmp-fmtbar .hmp-fsz{width:4.2em;text-align:center}.hmp-fmtbar .hmp-sw{min-width:22px;width:22px;height:22px;min-height:22px;padding:0;border:1px solid #888;border-radius:3px}'
    + '.hmp-fmtbar button[aria-pressed=mixed]{background:repeating-linear-gradient(135deg,#dbe6f5,#dbe6f5 4px,#fff 4px,#fff 8px);outline:2px dashed #1a6fd6;outline-offset:-3px}'
    + '.hmp-fmtbar button:disabled,.hmp-fmtbar select:disabled,.hmp-fmtbar input:disabled{opacity:.45;cursor:not-allowed}'
    + '@media (max-width:600px){.hmp-fmtbar button,.hmp-fmtbar select,.hmp-fmtbar input{min-height:40px;min-width:40px}.hmp-fmtbar .hmp-sw{width:32px;height:32px;min-height:32px}}';
  document.head.append(s);
}
const RECENT_KEY = 'hmp-fmt-recent-colours';
const loadRecent = () => { try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => /^#[0-9a-f]{6}$/.test(x)).slice(0, 8) : []; } catch { return []; } };
const saveRecent = l => { try { localStorage.setItem(RECENT_KEY, JSON.stringify(l)); } catch {} };

// Is a font installed here? Text in it is measured against two generic fonts; the same width twice means the font was not found.
const avail = new Map();
export function fontAvailable(name) {
  if (BUNDLED_FONTS.includes(name)) return true;
  if (avail.has(name)) return avail.get(name);
  let ok = true;
  try {
    const c = document.createElement('canvas').getContext('2d'), probe = 'mmmmmmmmmmlliWWQ0123 한글';
    const w = f => { c.font = '64px ' + f; return c.measureText(probe).width; };
    const q = '"' + String(name).replace(/["\\]/g, '') + '"';
    ok = w(q + ',monospace') !== w('monospace') || w(q + ',serif') !== w('serif') || w(q + ',sans-serif') !== w('sans-serif');
  } catch { ok = true; }
  avail.set(name, ok); return ok;
}
export function fontNoteText(name) {
  if (!name || fontAvailable(name)) return '';
  const sub = fontSubstitute(name), first = sub ? sub.split('","')[0] : '';
  return '\u201c' + name + '\u201d is not installed here, so the preview shows ' + (first ? '\u201c' + first + '\u201d' : 'a similar font') + ' instead. The file still keeps \u201c' + name + '\u201d.';
}

// opts: { container, caps, fonts(): [names in the document], onApply(delta), getState(): state | null, hint }
export function createFormatBar({ container, caps = {}, fonts, onApply, getState, hint = '' }) {
  css();
  const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'style' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids); return e; };
  const bar = el('div', { className: 'hmp-editbar hmp-fmtbar', hidden: true });
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Text formatting');
  const ctl = []; // every control: [element, property]
  const reg = (e, prop) => { ctl.push([e, prop]); return e; };
  let state = null, recent = loadRecent(), chosenFont = '';

  const toggles = {};
  const tg = (prop, label, tip, inner) => {
    const b = reg(el('button', { type: 'button', title: tip }), prop); b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', 'false'); b.append(inner);
    b.onclick = () => { if (b.disabled) return; const v = state?.[prop]; onApply({ [prop]: v === true ? false : true }); refresh(); };
    toggles[prop] = b; return b;
  };
  const mk = (t, s) => { const e = document.createElement(t); e.textContent = s; return e; };
  const g1 = el('span', { className: 'hmp-fg' }, tg('bold', 'Bold', 'Bold (Ctrl+B)', mk('b', 'B')), tg('italic', 'Italic', 'Italic (Ctrl+I)', mk('i', 'I')), tg('underline', 'Underline', 'Underline (Ctrl+U)', mk('u', 'U')), tg('strike', 'Strikethrough', 'Strikethrough (Ctrl+Shift+X)', mk('s', 'S')));

  const font = reg(el('select', { title: 'Font' }), 'font'); font.setAttribute('aria-label', 'Font');
  font.onchange = () => { if (!font.value) return; chosenFont = font.value; onApply({ font: font.value }); refresh(); };

  const dlId = 'hmp-fmt-sizes-' + Math.random().toString(36).slice(2, 7);
  const sizeIn = reg(el('input', { type: 'text', className: 'hmp-fsz', title: 'Font size in points', placeholder: 'Size' }), 'size');
  sizeIn.setAttribute('aria-label', 'Font size in points'); sizeIn.setAttribute('inputmode', 'decimal'); sizeIn.setAttribute('list', dlId); sizeIn.autocomplete = 'off';
  const dl = el('datalist', { id: dlId }); for (const n of COMMON_SIZES) dl.append(el('option', { value: String(n) }));
  let lastSize = ''; // Enter applies the size and moves the focus into the text, which fires 'change' once more: skip that echo (inside a frame the caret has moved by then)
  const setSize = v => { const n = normSize(v); if (n !== null) { lastSize = String(v).trim(); onApply({ size: n }); } refresh(true); };
  sizeIn.onchange = () => { if (sizeIn.value.trim() === lastSize) { lastSize = ''; return; } setSize(sizeIn.value); };
  sizeIn.onfocus = () => { lastSize = ''; };
  sizeIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); setSize(sizeIn.value); } };
  const step = dir => {
    const cur = typeof state?.size === 'number' ? state.size : DEFAULT_SIZE;
    const next = dir > 0 ? (COMMON_SIZES.find(n => n > cur) ?? cur + 4) : ([...COMMON_SIZES].reverse().find(n => n < cur) ?? Math.max(1, cur - 1));
    setSize(next);
  };
  const DEFAULT_SIZE = 11;
  const smaller = reg(el('button', { type: 'button', title: 'Smaller text', textContent: 'A\u2212' }), 'size'), larger = reg(el('button', { type: 'button', title: 'Larger text', textContent: 'A+' }), 'size');
  smaller.setAttribute('aria-label', 'Smaller text'); larger.setAttribute('aria-label', 'Larger text');
  smaller.onclick = () => step(-1); larger.onclick = () => step(1);
  const g2 = el('span', { className: 'hmp-fg' }, smaller, sizeIn, dl, larger);

  const colour = reg(el('input', { type: 'color', title: 'Text colour', value: '#000000' }), 'color'); colour.setAttribute('aria-label', 'Text colour');
  colour.onchange = () => applyColour(colour.value);
  const auto = reg(el('button', { type: 'button', title: 'Automatic colour (the document\u2019s own text colour)', textContent: 'Auto' }), 'color'); auto.setAttribute('aria-label', 'Automatic text colour');
  auto.onclick = () => { onApply({ color: 'auto' }); refresh(); };
  const swatches = el('span', { className: 'hmp-fg' }); swatches.setAttribute('role', 'group'); swatches.setAttribute('aria-label', 'Recent colours');
  function applyColour(c) { recent = pushRecent(recent, c); saveRecent(recent); drawSwatches(); onApply({ color: c }); refresh(); }
  function drawSwatches() {
    swatches.replaceChildren();
    for (const c of recent) { const b = reg(el('button', { type: 'button', className: 'hmp-sw', title: 'Colour ' + c }), 'color'); b.style.background = c; b.setAttribute('aria-label', 'Colour ' + c); b.onclick = () => applyColour(c); swatches.append(b); if (caps.color === false) { b.disabled = true; b.title = CAP_REASON; } }
  }
  drawSwatches();
  const g3 = el('span', { className: 'hmp-fg' }, colour, swatches, auto);
  const note = el('span', { className: 'hde-reason', textContent: hint }); note.title = hint; note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
  bar.append(g1, font, g2, g3, note);
  container.append(bar);

  // Buttons never take the focus away from the text, so the selection stays.
  bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  bar.addEventListener('keydown', e => { // arrow keys move between the buttons
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const t = e.target; if (!(t.tagName === 'BUTTON' || t.type === 'color')) return;
    const list = [...bar.querySelectorAll('button:not(:disabled),input,select')], i = list.indexOf(t); if (i < 0) return;
    e.preventDefault(); list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length].focus();
  });
  for (const [e, prop] of ctl) if (prop && caps[prop] === false) { e.disabled = true; e.title = CAP_REASON; }

  let fontSig = '';
  function fillFonts(current) {
    const inDoc = (fonts?.() || []).filter(Boolean), more = [...COMMON_FONTS].filter(f => !inDoc.some(d => d.toLowerCase() === f.toLowerCase()));
    const all = [...inDoc, ...more]; if (current && !all.some(f => f.toLowerCase() === current.toLowerCase())) all.unshift(current);
    const key = all.join('|') + '#' + inDoc.length; if (key === fontSig) return; fontSig = key;
    font.replaceChildren(el('option', { value: '', textContent: 'Font' }));
    const add = (label, names) => { if (!names.length) return; const og = el('optgroup', { label }); for (const n of names) { const o = el('option', { value: n, textContent: n }); o.style.fontFamily = cssFamily(n); og.append(o); } font.append(og); };
    add('In this document', all.filter(f => inDoc.includes(f) || f === current && !more.includes(f)));
    add('Common fonts', more);
  }

  function place(rect) { // the bar sits on top; when the text being edited is under it, it moves to the bottom
    bar.dataset.pos = 'top';
    const c = container.getBoundingClientRect(), bh = bar.offsetHeight;
    // The bottom edge of the room below: the container's, or the top of the highest strip floating over it (the edit chip, the picture hint).
    let limit = c.bottom - 4;
    for (const o of document.querySelectorAll('.hmp-editbar:not(.hmp-fmtbar),.hmp-pic-status,.hde-chip')) {
      if (o.hidden || !o.offsetParent && getComputedStyle(o).position !== 'fixed') continue;
      const r = o.getBoundingClientRect(); if (r.width && r.height && r.bottom > c.top && r.top < c.bottom && r.right > c.left && r.left < c.right) limit = Math.min(limit, r.top - 6);
    }
    const textUnderTop = !!rect && rect.top < c.top + bh + 4 && rect.bottom > c.top;
    if (textUnderTop) {
      if (rect.bottom > limit - bh - 2 && rect.top < limit) { container.scrollTop -= Math.max(0, c.top + bh + 8 - rect.top); }   // no room below the text: keep the bar on top and bring the text down under it
      else bar.dataset.pos = 'bottom';
    }
    // Only `top` is ever set (never top and bottom together): a bottom bar is measured from what is on screen now, so it stays put while scrolling.
    bar.style.bottom = 'auto';
    bar.style.top = Math.max(0, bar.dataset.pos === 'bottom' ? container.scrollTop + (limit - c.top) - bh : container.scrollTop) + 'px';
  }
  function refresh(keepSize) {
    let st = null; try { st = getState(); } catch { st = null; }
    state = st;
    const inBar = bar.contains(document.activeElement);
    if (!st || container.hasAttribute('data-hmp-pic-sel')) { if (!inBar || st) bar.hidden = true; return; }   // no text selection while a picture is selected
    bar.hidden = false;
    for (const p of ['bold', 'italic', 'underline', 'strike']) { const v = st[p]; toggles[p].setAttribute('aria-pressed', v === MIXED ? 'mixed' : v === true ? 'true' : 'false'); }
    if (document.activeElement !== sizeIn || keepSize) { const v = st.size; sizeIn.value = typeof v === 'number' ? String(v) : ''; sizeIn.placeholder = v === MIXED ? 'Mixed' : 'Size'; }
    const fv = typeof st.font === 'string' ? st.font : ''; fillFonts(fv); font.value = fv; if (!fv) font.selectedIndex = 0; font.options[0].textContent = st.font === MIXED ? 'Mixed' : 'Font';
    if (typeof st.color === 'string' && /^#[0-9a-f]{6}$/i.test(st.color)) colour.value = st.color.toLowerCase();
    note.textContent = (fv && fv === chosenFont && fontNoteText(fv)) || hint;
    place(st.rect);
  }
  let raf = 0; const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); }); };
  document.addEventListener('selectionchange', soon);
  container.addEventListener('keyup', soon); container.addEventListener('pointerup', soon); container.addEventListener('input', soon);
  container.addEventListener('scroll', soon);
  const picObs = new MutationObserver(() => refresh()); picObs.observe(container, { attributes: true, attributeFilter: ['data-hmp-pic-sel'] });
  return { el: bar, refresh, destroy() { picObs.disconnect(); document.removeEventListener('selectionchange', soon); container.removeEventListener('keyup', soon); container.removeEventListener('pointerup', soon); container.removeEventListener('input', soon); container.removeEventListener('scroll', soon); cancelAnimationFrame(raf); bar.remove(); } };
}
