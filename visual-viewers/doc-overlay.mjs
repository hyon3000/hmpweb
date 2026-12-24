// In-place text editing for documents drawn as canvas pages with a transparent text layer (Word, OpenDocument,
// PowerPoint, HWPX). Clicking a paragraph puts an editable box exactly over the drawn paragraph (same position, font, size,
// colour); you type right where the text is. The box stays over the page showing the new wording until you save.
// Nothing here touches the file: every change goes to the shared edit store (doc-edit.mjs), and Save As writes the new file.
// Memory: a few DOM boxes for edited paragraphs on pages that are on screen; a norm-text lookup of the paragraph list that
// doc-edit.mjs already keeps (one string per paragraph).
import { canSplit, canMergeWithPrev, norm, realAt, firstDiff } from './doc-edit-xml.mjs?v=b8506a69';
import { FMT, makeFmt, paintBlock, readSpans, commitTyping, shiftBase, basePtOf, spansSig } from './doc-fmt-dom.mjs?v=e67635b8';

// Drawn text layers sometimes lose the spaces between words, so paragraphs are matched without any whitespace.
const NUM = /^\d+[  ]/;
let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hmp-ov{position:absolute;z-index:5;background:#fff;margin:0;padding:0;white-space:pre-wrap;overflow-wrap:anywhere;cursor:text;outline:none;box-sizing:content-box;user-select:text;-moz-user-select:text;caret-shadow:none}'
    + '.hmpTextLayer .hmp-ov span{color:inherit;position:static;white-space:inherit;transform:none;cursor:text}.hmpTextLayer .hmp-ov::selection,.hmpTextLayer .hmp-ov ::selection{color:inherit}' // the page's transparent text layer must not hide the formatted pieces
    + '.hmp-ov:focus{box-shadow:0 0 0 2px #1a6fd6}.hmp-ov>div{min-height:1em}.hmp-ov[data-gone]{pointer-events:none}'
    + '.hmpSvgLayer{position:absolute;margin:0;padding:0;transform-origin:0 0;pointer-events:none;line-height:1;overflow:visible}.hmpSvgLayer>span{position:absolute;white-space:pre;color:transparent;transform-origin:0 0}.hmpSvgLayer .hmp-ov{pointer-events:auto}';
  document.head.append(s);
}

// model: { items: [{ pi, para, key }], store, scopeOf(item) -> page number or null }   ui: { toast(text), undo(), redo(), onEdit() }
export function attachOverlay({ container, model, ui }) {
  css();
  const { items, store } = model;
  const byText = new Map(); // norm(original text) -> [item index]
  items.forEach((it, i) => { const k = norm(it.para.text); if (k) (byText.get(k) || byText.set(k, []).get(k)).push(i); });
  const keyIdx = new Map(items.map((it, i) => [it.key, i]));
  const locs = new Map(); // key -> { page, nth }
  const els = new Map();  // key -> overlay element
  let dead = false;
  try { document.execCommand('defaultParagraphSeparator', false, 'div'); } catch {}

  const partsOf = it => {
    const ev = store.edits.get(it.key);
    if (ev === undefined) return [it.para.text];
    if (typeof ev === 'string') return [ev];
    if (ev.gone) return null;
    return ev.parts?.length ? ev.parts : [it.para.text];
  };
  const textAt = it => { const p = partsOf(it); return p ? p.join('\n') : ''; };

  const scoped = (O, page) => { const all = byText.get(O) || [], f = all.filter(i => model.scopeOf(items[i], page) !== false); return f.length ? f : all; };
  // ---- reading the drawn text layer ------------------------------------------------------------------------------
  const layerSpans = layer => [...layer.children].filter(e => e.tagName === 'SPAN');
  function infoOf(spans) {
    return spans.map(s => {
      const raw = s.textContent.replace(/\n$/, ''), a = norm(raw), b = NUM.test(raw) ? norm(raw.replace(NUM, '')) : null;
      return { s, raw, v: b !== null && b !== a ? [a, b] : [a], top: parseFloat(s.style.top) || 0, left: parseFloat(s.style.left) || 0 };
    });
  }
  // The group of consecutive lines whose joined text is exactly `O`, starting at line i.
  function groupAt(info, i, O) {
    for (const variant of [0, 1]) {
      let acc = '', j = i, pushed = 0;
      for (; j < info.length; j++) {
        const t = info[j].v[Math.min(variant, info[j].v.length - 1)];
        if (!t) continue;
        if (pushed && info[j].top - info[j - 1].top > 5 * (parseFloat(info[j].s.style.fontSize) || 20) + 40) break;
        const next = acc + t;
        if (!O.startsWith(next)) break;
        acc = next; pushed++;
        if (acc === O) return { from: i, to: j };
      }
    }
    return null;
  }
  function occurrences(info, O) { const out = []; for (let i = 0; i < info.length; ) { const g = groupAt(info, i, O); if (g) { out.push(g); i = g.to + 1; } else i++; } return out; }
  // Which drawn paragraph contains line i? Returns { O, from, to } for the longest joined group found around it.
  function groupAround(info, i) {
    let best = null;
    for (let s = Math.max(0, i - 12); s <= i; s++) for (let e = Math.min(info.length - 1, i + 12); e >= i; e--) {
      if (best && e - s <= best.to - best.from) continue;
      for (const variant of [0, 1]) {
        const parts = []; for (let k = s; k <= e; k++) { const t = info[k].v[Math.min(variant, info[k].v.length - 1)]; if (t) parts.push(t); }
        const O = parts.join('');
        { if (O && byText.has(O) && groupAt(info, s, O)?.to === e) { best = { O, from: s, to: e }; } }
        if (best && best.from === s && best.to === e) break;
      }
    }
    return best;
  }

  // ---- the editable box -------------------------------------------------------------------------------------------
  // Formatting (doc-fmt-dom.mjs): the file's own formatting of each paragraph (asked once, from the format's reader) and the user's
  // changes (store key 'fmt:<key>'), painted into the first part of the box. Formatting belongs to part 0 of a split paragraph.
  const baseCache = new Map();
  const baseOf = it => { if (!baseCache.has(it.key)) { let b; try { b = model.fmt?.base?.(it); } catch { b = undefined; } baseCache.set(it.key, Array.isArray(b) ? b : undefined); } return baseCache.get(it.key); };
  function paint(el, parts, it) {
    const frag = document.createDocumentFragment();
    for (const t of parts) { const d = document.createElement('div'); if (t) d.textContent = t; else d.append(document.createElement('br')); frag.append(d); }
    el.replaceChildren(frag);
    const spans = it && store.edits.get(FMT + it.key), base = it && baseOf(it);
    if (it && parts[0] && (spans?.length || base?.length) && el.firstElementChild) paintBlock(el.firstElementChild, parts[0], spans || [], { base: shiftBase(base, it.para.text, parts[0]), basePt: basePtOf(base) });
  }
  const fmtStale = (el, it) => { const b = el.firstElementChild; return !!b && spansSig(readSpans(b)) !== spansSig(store.edits.get(FMT + it.key) || []); };
  const fmt = makeFmt({
    store, onChange: () => ui.onEdit?.(), kind: model.fmt?.kind, caps: model.fmt?.caps, fonts: () => model.fmt?.fonts?.(),
    find() {
      const sel = getSelection(), n = sel?.anchorNode, host = n && (n.nodeType === 1 ? n : n.parentElement), el = host?.closest?.('.hmp-ov');
      if (!el || !el.isContentEditable || !container.contains(el)) return null;
      const it = items[keyIdx.get(el.dataset.key)], block = el.firstElementChild;
      if (!it || !block || block.tagName !== 'DIV' || !block.contains(sel.anchorNode) || !block.contains(sel.focusNode)) return null;
      const base = baseOf(it); return { key: it.key, block, editable: el, orig: it.para.text, base, basePt: basePtOf(base) };
    },
  });
  const readParts = el => { const kids = [...el.childNodes]; const out = []; for (const k of kids) out.push(k.nodeType === 3 ? k.data : k.textContent); const r = out.length ? out : ['']; return r.map(t => t.replace(/[\r\n]+/g, ' ')); };
  function ink(layer, box) { // darkest pixel colour under the original text, so the box looks the same
    try {
      const cv = layer.parentElement.querySelector('canvas'); if (!cv) return '#000';
      const k = cv.width / (layer.offsetWidth || cv.width), x = Math.max(0, Math.floor(box.x * k)), y = Math.max(0, Math.floor(box.y * k));
      const w = Math.min(cv.width - x, Math.ceil(box.w * k), 600), h = Math.min(cv.height - y, Math.ceil(box.h * k), 200);
      if (w < 1 || h < 1) return '#000';
      const d = cv.getContext('2d').getImageData(x, y, w, h).data; let best = 765, c = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) { const l = d[i] + d[i + 1] + d[i + 2]; if (d[i + 3] > 128 && l < best) { best = l; c = [d[i], d[i + 1], d[i + 2]]; } }
      return best > 600 ? '#000' : `rgb(${c[0]},${c[1]},${c[2]})`;
    } catch { return '#000'; }
  }
  // The text layer only approximates the drawn glyphs (size and width can differ), so the box is fitted to the real ink on
  // the canvas: first line's left edge, text width (-> font size), vertical centre, colour.
  function measure(layer, first, fs, hasNum) {
    try {
      const cv = layer.parentElement.querySelector('canvas'); if (!cv) return null;
      const k = cv.width / (layer.offsetWidth || cv.width), h = first.s.offsetHeight || fs;
      const x0 = Math.max(0, Math.floor((first.left - 2) * k)), y0 = Math.max(0, Math.floor((first.top - 0.85 * h) * k));
      const w = Math.min(cv.width - x0, Math.ceil((first.s.offsetWidth + 6) * k), 1600), hh = Math.min(cv.height - y0, Math.ceil(1.9 * h * k), 200);
      if (w < 2 || hh < 2) return null;
      const d = cv.getContext('2d').getImageData(x0, y0, w, hh).data, cols = new Uint8Array(w);
      const rowc = new Uint32Array(hh), isInk = i => d[i + 3] > 100 && d[i] + d[i + 1] + d[i + 2] < 600;
      for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (isInk((y * w + x) * 4)) rowc[y]++;
      let pk = 0; for (let y = 1; y < hh; y++) if (rowc[y] > rowc[pk]) pk = y;
      if (!rowc[pk]) return null;
      let ymin = pk, ymax = pk; while (ymin > 0 && (rowc[ymin - 1] || (ymin > 1 && rowc[ymin - 2]))) ymin--; while (ymax < hh - 1 && (rowc[ymax + 1] || (ymax < hh - 2 && rowc[ymax + 2]))) ymax++;
      let best = 765, col = [0, 0, 0];
      for (let y = ymin; y <= ymax; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, l = d[i] + d[i + 1] + d[i + 2]; if (isInk(i)) { cols[x] = 1; if (l < best) { best = l; col = [d[i], d[i + 1], d[i + 2]]; } } }
      const runs = []; let st = -1, last = -1; const gap = Math.max(6, fs * 1.2 * k);
      for (let x = 0; x < w; x++) if (cols[x]) { if (st < 0) st = x; else if (x - last > gap) { runs.push([st, last]); st = x; } last = x; }
      if (st >= 0) runs.push([st, last]);
      if (hasNum && runs.length > 1) runs.shift();
      return { l: (x0 + runs[0][0]) / k, r: (x0 + runs.at(-1)[1] + 1) / k, cy: (y0 + (ymin + ymax + 1) / 2) / k, colour: `rgb(${col[0]},${col[1]},${col[2]})` };
    } catch { return null; }
  }
  function build(layer, info, g, it, gone) {
    const sp = info.slice(g.from, g.to + 1).filter(x => x.v.some(Boolean)), first = sp[0], cs = getComputedStyle(first.s);
    const fs0 = parseFloat(cs.fontSize) || 14, scale = layer.getBoundingClientRect().width / (layer.offsetWidth || 1) || 1;
    const hasNum = NUM.test(first.raw) && first.v.length > 1 && info[g.from] === first;
    let pre = 0;
    if (hasNum) { try { const r = document.createRange(), m = NUM.exec(first.raw); r.setStart(first.s.firstChild, 0); r.setEnd(first.s.firstChild, m[0].length); pre = r.getBoundingClientRect().width / scale; } catch {} }
    let left = Math.min(...sp.map(x => x.left)) + pre, top = Math.min(...sp.map(x => x.top)), fs = fs0;
    const right = Math.min(Math.max(...sp.map(x => x.left + x.s.offsetWidth)), (layer.offsetWidth || 1e9) - 2), bottom = Math.max(...sp.map(x => x.top + x.s.offsetHeight));
    let lh = sp.length > 1 ? (sp.at(-1).top - sp[0].top) / (sp.length - 1) : fs0 * 1.2;
    let colour = '#000'; const mm = measure(layer, first, fs0, hasNum);
    if (mm) {
      colour = mm.colour; left = mm.l;
      try { // scale the font so the first line is as wide as the drawn one
        const c2 = document.createElement('canvas').getContext('2d'); c2.font = `${cs.fontStyle} ${cs.fontWeight} ${fs0}px ${cs.fontFamily}`;
        const ft = first.v.at(-1) || '', real = it.para.text, tw = c2.measureText(real.slice(0, realAt(real, ft.length)).trim()).width, ratio = (mm.r - mm.l) / (tw || 1);
        if (tw > 0 && ratio > 0.4 && ratio < 2.2 && (mm.r - mm.l) > 6) fs = fs0 * ratio;
      } catch {}
      if (sp.length === 1) lh = fs * 1.2;
      top = mm.cy - lh / 2;
    }
    const el = document.createElement('div');
    el.className = 'hmp-ov'; el.dataset.key = it.key;
    const wpx = Math.max(24, Math.max(right - left + 2, (mm ? mm.r - mm.l : 0) + 4) + fs * 0.3);
    el.style.cssText = `left:${left}px;top:${top}px;${sp.length === 1 ? `width:max-content;min-width:${wpx}px;white-space:pre;` : `width:${wpx}px;`}min-height:${Math.max(lh, sp.length * lh)}px;font:${cs.fontStyle} ${cs.fontWeight} ${fs}px ${cs.fontFamily};line-height:${lh}px;color:${colour}`;
    if (gone) { el.style.top = (top - 3) + 'px'; el.style.left = (left - 3) + 'px'; el.style.minHeight = (parseFloat(el.style.minHeight) + 7) + 'px'; el.style.minWidth = (wpx + 6) + 'px'; el.dataset.gone = '1'; el.setAttribute('aria-hidden', 'true'); }
    else { el.contentEditable = 'true'; el.spellcheck = false; el.setAttribute('role', 'textbox'); el.setAttribute('aria-multiline', 'true'); el.setAttribute('aria-label', 'Edit this paragraph'); wire(el, it); }
    layer.append(el); return el;
  }

  // ---- editing the box --------------------------------------------------------------------------------------------
  function setValue(it, parts, el) {
    const same = parts.length === 1 && parts[0] === it.para.text;
    commitTyping(store, it.key, same ? undefined : parts.length === 1 ? parts[0] : { parts }, el?.firstElementChild);
  }
  function caretAt(el, blockIdx, off) {
    const b = el.childNodes[Math.min(blockIdx, el.childNodes.length - 1)]; if (!b) return;
    const sel = getSelection(), r = document.createRange(), t = b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild : null;
    if (t) r.setStart(t, Math.min(off, t.length)); else r.setStart(b, 0);
    r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
  }
  function wire(el, it) {
    let composing = false;
    el.addEventListener('compositionstart', () => { composing = true; });
    el.addEventListener('compositionend', () => { composing = false; onInput(); });
    const onInput = () => {
      if (dead) return;
      const before = partsOf(it) || [''], parts = readParts(el);
      if (parts.length !== before.length) { store.flush(); setValue(it, parts, el); store.flush(); } else setValue(it, parts, el);
      ui.onEdit?.();
    };
    el.addEventListener('input', () => { if (!composing || true) onInput(); });
    el.addEventListener('beforeinput', e => {
      if (fmt.beforeinput(e)) return;
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
        if (!canSplit(it.para)) { e.preventDefault(); ui.toast('This paragraph has special content, so it cannot be split. You can still change its words.'); }
        return;
      }
      if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') {
        const t = e.dataTransfer?.getData('text/plain'); if (t != null) { e.preventDefault(); document.execCommand('insertText', false, t.replace(/[\r\n]+/g, ' ')); }
        return;
      }
      if (e.inputType === 'deleteContentBackward') {
        const sel = getSelection(); if (!sel.rangeCount || !sel.isCollapsed || !el.firstChild) return;
        const r = document.createRange(); r.selectNodeContents(el.firstChild);
        try { r.setEnd(sel.anchorNode, sel.anchorOffset); } catch { return; }
        if (r.toString().length === 0 && (el.firstChild.contains(sel.anchorNode) || el.firstChild === sel.anchorNode)) { e.preventDefault(); mergeUp(el, it); }
      }
    });
    el.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      if (fmt.shortcut(e)) return;
      if (mod && !e.altKey && !e.isComposing) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); ui.undo(); }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); ui.redo(); }
      }
    });
    el.addEventListener('blur', () => store.flush());
  }
  function mergeUp(el, it) {
    const idx = keyIdx.get(it.key), prev = items[idx - 1];
    if (!prev || !canSplit(it.para) || !canSplit(prev.para) || !canMergeWithPrev(prev.para, it.para) || prev.pi !== it.pi) { ui.toast('This paragraph cannot be joined with the one above it.'); return; }
    const pel = els.get(prev.key), layer = el.parentElement;
    const pParts = partsOf(prev); if (!pParts) return;
    const mine = readParts(el), caret = pParts.at(-1).length;
    const merged = [...pParts.slice(0, -1), pParts.at(-1) + mine[0], ...mine.slice(1)];
    store.flush();
    const bf1 = store.edits.get(prev.key), bf2 = store.edits.get(it.key), bf3 = store.edits.get(FMT + it.key);
    store.group([...(bf3 !== undefined ? [{ key: FMT + it.key, before: bf3, after: undefined }] : []), { key: prev.key, before: bf1, after: merged.length === 1 && merged[0] === prev.para.text ? undefined : merged.length === 1 ? merged[0] : { parts: merged } }, { key: it.key, before: bf2, after: { gone: true } }]);
    ui.onEdit?.();
    let target = pel;
    if (!target) { // the paragraph above has not been touched yet: place its box now
      const info = infoOf(layerSpans(layer)), pg = locate(layer, info, prev); if (pg) target = els.get(prev.key);
    }
    rebuildLayer(layer, prev.key);
    target = els.get(prev.key);
    if (target) { target.focus({ preventScroll: true }); caretAt(target, pParts.length - 1, caret); }
  }

  // Find this item's drawn lines on the layer and give it a box. Records where it is, so pages that are redrawn get it again.
  function locate(layer, info, it) {
    const O = norm(it.para.text); if (!O) return null;
    const page = Number(layer.closest('[data-hmp-page]')?.dataset.hmpPage) || 0;
    const occ = occurrences(info, O); if (!occ.length) return null;
    let nth = locs.get(it.key)?.page === page ? locs.get(it.key).nth : null;
    if (nth == null || !occ[nth]) {
      const cands = scoped(O, page);
      const rank = cands.indexOf(keyIdx.get(it.key)); nth = Math.max(0, Math.min(occ.length - 1, rank < 0 ? 0 : rank));
    }
    const g = occ[nth]; locs.set(it.key, { page, nth });
    els.get(it.key)?.remove();
    const el = build(layer, info, g, it, !partsOf(it));
    if (partsOf(it)) paint(el, partsOf(it), it);
    els.set(it.key, el); return { g, el };
  }
  function rebuildLayer(layer, exceptKey) {
    const page = Number(layer.closest('[data-hmp-page]')?.dataset.hmpPage) || 0;
    for (const [key, l] of locs) {
      if (l.page !== page) continue;
      const it = items[keyIdx.get(key)], has = store.edits.has(key) || store.edits.has(FMT + key), el = els.get(key);
      if (!has) { el?.remove(); els.delete(key); continue; }
      if (el && el.isConnected && el.parentElement === layer) {
        if (el.dataset.gone && partsOf(it)) { const info = infoOf(layerSpans(layer)); locate(layer, info, it); } else if (!el.dataset.gone && !partsOf(it)) { const info = infoOf(layerSpans(layer)); locate(layer, info, it); } else if (key !== exceptKey || true) { const want = partsOf(it); if (want && (readParts(el).join('\n') !== want.join('\n') || fmtStale(el, it))) paint(el, want, it); }
      } else { const info = infoOf(layerSpans(layer)); locate(layer, info, it); }
    }
  }

  // Pages come and go (only a few stay drawn): put edited paragraphs back on every layer that appears.
  const mo = new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || n.classList?.contains('hmp-ov')) continue;
      const layers = n.classList?.contains('hmpTextLayer') ? [n] : [...n.querySelectorAll?.('.hmpTextLayer') || []];
      for (const l of layers) if (locs.size) rebuildLayer(l);
      // a page picture that came back (scrolled away and back): give it its text layer again when it holds edited paragraphs
      if (locs.size) for (const im of n.tagName === 'IMG' ? [n] : [...n.querySelectorAll?.('img') || []]) { const hst = im.closest?.('[data-hmp-page]'); const pg = Number(hst?.dataset.hmpPage) || 0; if (hst && !hst.querySelector('.hmpTextLayer') && [...locs.values()].some(l => l.page === pg)) ensureSvgLayer(hst); }
    }
  });
  mo.observe(container, { childList: true, subtree: true });

  // ---- pages drawn as a picture of an SVG (HWPX, HWP) have no text layer: build one from the SVG's own text elements ------------
  const svgLayers = new WeakMap(); // img -> Promise<layer | null>
  async function readSvgLines(img) {
    const txt = await (await fetch(img.src)).text(), doc = new DOMParser().parseFromString(txt, 'image/svg+xml'), svg = doc.documentElement;
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), W = vb[2] || parseFloat(svg.getAttribute('width')) || 1, H = vb[3] || parseFloat(svg.getAttribute('height')) || 1;
    const chars = [...doc.querySelectorAll('text')].map(t => ({ ch: t.textContent, x: parseFloat(t.getAttribute('x')), y: parseFloat(t.getAttribute('y')), fs: parseFloat(t.getAttribute('font-size')) || 12, w: parseFloat(t.getAttribute('textLength')) || null, fam: t.getAttribute('font-family') || 'sans-serif', bold: /bold/.test(t.getAttribute('font-weight') || ''), ital: /italic/.test(t.getAttribute('font-style') || '') })).filter(c => c.ch && Number.isFinite(c.x) && Number.isFinite(c.y));
    const rows = new Map(), lines = [];
    for (const c of chars) { const k = Math.round(c.y * 2); (rows.get(k) || rows.set(k, []).get(k)).push(c); }
    for (const row of rows.values()) {
      row.sort((a, b) => a.x - b.x); let cur = null;
      for (const c of row) {
        const adv = c.w || c.fs * (c.ch.charCodeAt(0) > 0x2e80 ? 1 : 0.55);
        if (cur && c.x - cur.end > Math.max(c.fs * 2.2, 14)) cur = null;
        if (!cur) lines.push(cur = { text: '', x: c.x, y: c.y, end: c.x, fs: c.fs, fam: c.fam, bold: c.bold, ital: c.ital });
        if (cur.text && c.x - cur.end > c.fs * 0.3) cur.text += ' ';
        cur.text += c.ch; cur.end = Math.max(cur.end, c.x + adv);
      }
    }
    lines.sort((a, b) => a.y - b.y || a.x - b.x);
    return { lines, W, H };
  }
  function ensureSvgLayer(host) {
    const have = host.querySelector('.hmpTextLayer'); if (have) return Promise.resolve(have);
    const img = host.querySelector('img'); if (!img) return Promise.resolve(null);
    if (svgLayers.has(img)) return svgLayers.get(img);
    const p = (async () => {
      try {
        const { lines, W, H } = await readSvgLines(img); if (!lines.length || !img.isConnected) return null;
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        const layer = document.createElement('div'); layer.className = 'hmpTextLayer hmpSvgLayer'; layer.style.cssText = `width:${W}px;height:${H}px`;
        for (const l of lines) {
          const sp = document.createElement('span'); sp.textContent = l.text + '\n';
          sp.style.cssText = `left:${l.x}px;top:${l.y - l.fs * 0.85}px;font:${l.ital ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${l.fs}px ${l.fam}`;
          layer.append(sp);
        }
        const fit = () => { const k = img.clientWidth / W; layer.style.left = img.offsetLeft + 'px'; layer.style.top = img.offsetTop + 'px'; layer.style.transform = `scale(${k})`; };
        host.append(layer); fit();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null; ro?.observe(img); ro?.observe(host);
        return layer;
      } catch (e) { console.debug('page text unavailable', e); return null; }
    })();
    svgLayers.set(img, p); return p;
  }
  const hostAt = (x, y) => (x == null ? null : document.elementsFromPoint(x, y).map(e => e.closest?.('[data-hmp-page]')).find(e => e && container.contains(e)));
  // A click that did not land on a drawn word (between lines, in a margin, on a picture): the nearest drawn line of the page
  // under the pointer, when it is close enough to be what the person meant.
  function nearestSpan(h) {
    if (h.x == null || h.y == null) return null;
    const pg = document.elementsFromPoint(h.x, h.y).map(e => e.closest?.('[data-hmp-page]')).find(Boolean);
    if (!pg || !container.contains(pg)) return null;
    let best = null, bd = 1e12;
    for (const layer of pg.querySelectorAll('.hmpTextLayer')) for (const s of layerSpans(layer)) {
      if (s.closest('.hmp-ov') || !norm(s.textContent)) continue;
      const r = s.getBoundingClientRect(); if (r.width < 1) continue;
      const dy = h.y < r.top ? r.top - h.y : h.y > r.bottom ? h.y - r.bottom : 0, dx = h.x < r.left ? r.left - h.x : h.x > r.right ? h.x - r.right : 0;
      if (dy > Math.max(40, r.height * 3)) continue;
      const d = dy * 3 + dx; if (d < bd) { bd = d; best = { span: s, layer, off: h.x <= r.left + r.width / 2 ? 0 : s.textContent.length }; }
    }
    return best;
  }
  // The paragraph a single drawn line belongs to, when the grouped lines do not spell a whole paragraph exactly
  // (the line is only a part of the text): try every paragraph that contains it and see which one the lines add up to.
  function groupByContainment(info, i) {
    const t = info[i].v.at(-1); if (!t || t.length < 2) return null;
    let tried = 0;
    for (const [O] of byText) {
      if (!O.includes(t) || O.length === t.length) continue; if (++tried > 60) break;
      for (const g of occurrences(info, O)) if (g.from <= i && i <= g.to) return { O, from: g.from, to: g.to };
    }
    return null;
  }
  const api = {
    fmt,
    // h: hint from doc-implicit (h.node = text node of the clicked drawn line, h.nodeOff, h.x/h.y, h.ratio). Returns true when a box was opened.
    async locate(h = {}) {
      const host = hostAt(h.x, h.y); if (host) await ensureSvgLayer(host);
      return locateNow(h);
    },
    refresh(u) {
      for (const l of container.querySelectorAll('.hmpTextLayer')) rebuildLayer(l);
      const k = u && typeof u.key === 'string' ? u.key : null, el = k && els.get(k);
      if (el && el.isConnected && !el.dataset.gone) {
        const it = items[keyIdx.get(k)], now = textAt(it), other = typeof u.before !== 'undefined' || u.after !== undefined ? '' : now;
        el.focus({ preventScroll: true }); const nb = u.before, na = u.after;
        const sv = v => v === undefined ? it.para.text : typeof v === 'string' ? v : v.gone ? '' : v.parts.join('\n');
        const o = sv(nb) === now ? sv(na) : sv(nb); let at = firstDiff(now, o ?? other), b = 0; const parts = readParts(el);
        while (b < parts.length - 1 && at > parts[b].length) { at -= parts[b].length + 1; b++; }
        caretAt(el, b, at);
      }
    },
    destroy() { dead = true; mo.disconnect(); for (const e of els.values()) e.remove(); els.clear(); locs.clear(); },
  };
  // Which paragraph is this point on? Shared by locate (open a box there) and paraAt (picture placing asks only "which one").
  function resolve(h) {
    let node = h.node, span = node?.isConnected ? node.parentElement : null, layer = span?.closest?.('.hmpTextLayer');
    if (!layer) { const nr = nearestSpan(h); if (!nr) return null; span = nr.span; layer = nr.layer; h = { ...h, node: span.firstChild, nodeOff: nr.off }; }
    if (span.closest('.hmp-ov')) return { inBox: true };
    const spans = layerSpans(layer), info = infoOf(spans), i = spans.indexOf(span); if (i < 0) return null;
    const ga = groupAround(info, i) || groupByContainment(info, i); if (!ga) return null;
    const page = Number(layer.closest('[data-hmp-page]')?.dataset.hmpPage) || 0;
    const cands = scoped(ga.O, page);
    if (!cands.length) return null;
    const occ = occurrences(info, ga.O), nth = Math.max(0, occ.findIndex(o => o.from === ga.from));
    const want = (h.ratio ?? 0) * (items.length - 1);
    let pick = cands.find((k, r) => r === nth && cands.length === occ.length);
    if (pick === undefined) pick = cands.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
    return { h, span, layer, spans, info, i, ga, page, occ, it: items[pick] };
  }
  function locateNow(h = {}) {
    const r = resolve(h); if (!r) return false; if (r.inBox) return true;
    const { span, layer, info, i, ga, page, occ, it } = r; h = r.h;
    if (it.para.locked) { ui.toast('This text has special content and cannot be changed here.'); return true; }
    // chars before the click inside the paragraph
    let nsOff = 0; for (let k = ga.from; k < i; k++) nsOff += (info[k].v.at(-1) || '').length;
    const m = NUM.exec(info[i].raw); const pre = m && info[i].v.length > 1 ? m[0].length : 0;
    nsOff += norm(info[i].raw.slice(0, Math.max(0, (h.nodeOff ?? 0)))).length - (m && info[i].v.length > 1 ? norm(m[0]).length : 0);
    const off = realAt(it.para.text, Math.max(0, nsOff));
    let el = els.get(it.key);
    if (!el || !el.isConnected || el.parentElement !== layer) { locs.delete(it.key); const r2 = locate(layer, info, it); if (!r2) return false; el = r2.el; locs.set(it.key, { page, nth: occ.findIndex(o => o.from === ga.from) }); }
    if (el.dataset.gone) return false;
    el.focus({ preventScroll: true });
    const text = readParts(el); let rem = Math.min(off, text.join('\n').length), b = 0;
    while (b < text.length - 1 && rem > text[b].length) { rem -= text[b].length + 1; b++; }
    caretAt(el, b, rem);
    return true;
  }
  // Picture placing: the paragraph (store key) nearest to a point, its drawn rectangle and the package part it lives in. No box is opened.
  // When no drawn text is near the point, the paragraph is estimated from where the point is in the document (h.ratio).
  api.paraAt = async function (h = {}) {
    const host = hostAt(h.x, h.y); if (host) await ensureSvgLayer(host);
    let r = null; try { r = resolve({ ...h, node: null }); } catch { r = null; }
    if (r && !r.inBox) {
      const rects = r.info.slice(r.ga.from, r.ga.to + 1).map(x => x.s.getBoundingClientRect()).filter(q => q.width > 0);
      const top = Math.min(...rects.map(q => q.top)), bottom = Math.max(...rects.map(q => q.bottom));
      return { key: r.it.key, part: model.partOf?.(r.it) || undefined, rect: Number.isFinite(top) ? { top, bottom, height: bottom - top } : null };
    }
    if (!items.length) return null;
    const it = items[Math.min(items.length - 1, Math.max(0, Math.round((h.ratio ?? 0) * (items.length - 1))))];
    return { key: it.key, part: model.partOf?.(it) || undefined, rect: null };
  };
  return api;
}
