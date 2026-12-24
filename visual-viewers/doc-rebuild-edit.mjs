// Click-to-type editing for formats that are saved by REBUILDING the file (visual-viewers/rebuild/): RTF, HWP (binary), legacy
// Word (.doc), legacy PowerPoint (.ppt/.pps) and PDF. Loaded only when the user first clicks into the text (never at startup).
// What the user sees is the normal viewer. A click finds the text line / paragraph under the pointer, fits an editable box exactly
// over it (same place, font, size, colour) and the typed words go to the shared edit store (doc-edit.mjs, undo / redo).
// Nothing is written until Save As: then the matching rebuild module writes a NEW file (rtf, hwpx, docx, pptx, pdf).
// A click is matched to the nearest paragraph on the page; where there is no text at all a small hint says so.
// Memory: the module's document model (bounded by its own limits) + one box per edited paragraph on screen. Huge files never get here.
import { norm, realAt, firstDiff } from './doc-edit-xml.mjs?v=b8506a69';
import { FMT, makeFmt, paintBlock, readSpans, commitTyping, shiftBase, basePtOf, setSelection, spansSig } from './doc-fmt-dom.mjs?v=e67635b8';
import { capsFor } from './rebuild/common/charfmt.mjs?v=a7f94eec';
import { isPicKey, isPicWorkKey, picturesOf, editsOf, hasEdits, pictureWork } from './doc-picture-keys.mjs?v=a9f103c9';
const MODS = { rtf: './rebuild/rtf/rtf-rebuild.mjs?v=50facbf3', hwp: './rebuild/hwp/hwp-rebuild.mjs?v=528377bd', doc: './rebuild/doc/doc-rebuild.mjs?v=8f710e9c', ppt: './rebuild/ppt/ppt-rebuild.mjs?v=e134033f', pdf: './rebuild/pdf/pdf-rebuild.mjs?v=91b5e94b' };
const friendly = (e, fallback) => (e && (e.code || e.friendly) && e.message ? e.message : fallback || 'This file could not be prepared for text editing. You can still read it.');
const cssDone = new WeakSet();
function css(doc) {
  if (cssDone.has(doc)) return; cssDone.add(doc);
  const s = doc.createElement('style');
  s.textContent = '.hmp-rb{position:absolute;z-index:6;margin:0;padding:0;overflow-wrap:anywhere;cursor:text;outline:none;box-sizing:content-box;user-select:text;-moz-user-select:text;text-align:left;text-indent:0;letter-spacing:normal}'
    + '.hmp-rb:focus{box-shadow:0 0 0 2px #1a6fd6}';
  doc.head.append(s);
}

export async function rebuildEditor(ctx) {
  const { file, kind, store, container, setStatus } = ctx;
  // A picture was clicked first (picturesFallback): say so, and for a big file say that it takes a moment.
  setStatus?.((ctx.picturesFallback ? 'Preparing pictures…' : 'Preparing text editing…') + (file.size > 50 * 1048576 ? ' This is a big file, it takes a moment.' : ''));
  const mod = await import(MODS[kind].includes('?') ? MODS[kind] : MODS[kind] + '?v=221');
  const tooBig = mod.tooBigNote || mod.VIEW_ONLY_NOTE || 'This document is too large to edit here, but you can still read it.';
  if (mod.limits?.maxBytes && file.size > mod.limits.maxBytes) throw Object.assign(new Error(tooBig), { friendly: true });
  let model;
  try { model = await mod.load(file, { signal: ctx.signal }); }
  catch (e) { console.debug('rebuild load failed', e); throw Object.assign(new Error(e?.code === 'too-big' ? tooBig : friendly(e)), { friendly: true }); }
  if (kind === 'pdf' && !model.editable) throw Object.assign(new Error(model.note || 'This PDF cannot be edited here, but you can still read it.'), { friendly: true });
  // ---- paragraph list: the model's stable ids (no list editor is shown) ----
  const items = [];
  if (kind === 'pdf') { for (const pg of model.pages) for (const r of pg.runs) items.push({ pi: 0, id: r.id, page: pg.number, para: { i: r.id, text: r.orig, locked: false }, key: '0:' + r.id }); }
  else for (const p of mod.paragraphs(model)) items.push({ pi: 0, id: p.id, para: { i: p.id, text: p.text, locked: false }, key: '0:' + p.id });
  if (!items.length) throw Object.assign(new Error('No editable text was found in this file.'), { friendly: true });
  const byKey = new Map(items.map((it, i) => [it.key, i]));
  const byNorm = new Map(); items.forEach((it, i) => { const k = norm(it.para.text); if (k) (byNorm.get(k) || byNorm.set(k, []).get(k)).push(i); });
  const note = (kind === 'pdf' || kind === 'hwp') && mod.describeChange ? mod.describeChange(model) : mod.note;
  const textOf = it => { const v = store.edits.get(it.key); return typeof v === 'string' ? v : it.para.text; };
  const ui = ctx.ui = { toast: t => ctx.toast?.(t) };
  let noted = false;
  const panelUi = ctx.mountParagraphs({ panel: ctx.panel, head: ctx.head, body: ctx.body, pkg: { parts: [{ title: 'Document text', paras: items.map(i => i.para) }] }, store });

  // ---- matching a drawn unit of text to a paragraph ----
  function pick(text, ratio) {
    const U = norm(text); if (!U) return null;
    let c = byNorm.get(U), q = 0;
    if (!c && U.length >= 3) { // the drawn text can be a part of a paragraph (wrapped lines) or can start with extra drawn text
      c = []; for (const [k, v] of byNorm) { const j = k.indexOf(U); if (j >= 0 || (k.length >= 3 && U.startsWith(k))) { for (const i of v) c.push(i); } }
      if (c.length) { const first = items[c[0]]; q = Math.max(0, norm(first.para.text).indexOf(U)); }
    }
    if (!c || !c.length) return null;
    const want = (ratio ?? 0) * (items.length - 1);
    return { i: c.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)), q };
  }

  // ---- boxes ----
  const boxes = new Map(); // key -> { el, geom, hostSel, root, host }
  const ros = new Map();   // host -> ResizeObserver
  let dead = false;
  const hostDims = h => { const r = h.getBoundingClientRect(); return { r, ox: r.left + h.clientLeft, oy: r.top + h.clientTop, w: h.clientWidth || r.width || 1, h: h.clientHeight || r.height || 1 }; }; // absolute boxes are positioned inside the border
  function layout(b) {
    const { r, w, h } = hostDims(b.host), g = b.geom, s = b.el.style;
    s.left = (g.fx * w) + 'px'; s.top = (g.fy * h) + 'px'; s.fontSize = (g.fs * (g.byH ? h : w)) + 'px'; s.lineHeight = (g.lh * (g.byH ? h : w)) + 'px';
    s.minWidth = (g.fw * w) + 'px'; s.minHeight = (g.fh * h) + 'px';
  }
  function watch(host) {
    if (ros.has(host) || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { for (const b of boxes.values()) if (b.host === host && b.el.isConnected) layout(b); });
    ro.observe(host); ros.set(host, ro);
  }
  const partsText = el => (el.textContent || '').replace(/[\r\n]+/g, ' ');
  function setCaret(el, off) { setSelection(el, off, off); }
  // Formatting (doc-fmt-dom.mjs): what the file already has (asked from the module's own reader) + the user's changes ('fmt:<key>').
  const baseCache = new Map();
  const baseOf = it => { if (!baseCache.has(it.key)) { let b; try { b = mod.baseSpans?.(model, it.id); } catch { b = undefined; } baseCache.set(it.key, Array.isArray(b) ? b : undefined); } return baseCache.get(it.key); };
  function paintBox(el, it, text) {
    const spans = store.edits.get(FMT + it.key), base = baseOf(it);
    if (!spans?.length && !base?.length) { el.textContent = text; return; }
    paintBlock(el, text, spans || [], { base: shiftBase(base, it.para.text, text), basePt: basePtOf(base, 12) });
  }
  const fmtStale = (el, it) => spansSig(readSpans(el)) !== spansSig(store.edits.get(FMT + it.key) || []);
  const hasEdit = key => store.edits.has(key) || store.edits.has(FMT + key);
  const selDocs = new WeakSet();
  function wire(el, it) {
    let comp = false;
    const onInput = () => {
      if (dead) return; const t = partsText(el);
      commitTyping(store, it.key, t === it.para.text ? undefined : t, el);
      if (!noted && note) { noted = true; ui.toast(note); }
      ctx.onChange?.();
    };
    el.addEventListener('compositionstart', () => { comp = true; });
    el.addEventListener('compositionend', () => { comp = false; onInput(); });
    el.addEventListener('input', onInput);
    el.addEventListener('beforeinput', e => {
      if (fmt.beforeinput(e)) return;
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') { e.preventDefault(); ui.toast('New lines cannot be added in this kind of file. Change the words in this line instead.'); return; }
      if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') { const t = e.dataTransfer?.getData('text/plain'); if (t != null) { e.preventDefault(); el.ownerDocument.execCommand('insertText', false, t.replace(/[\r\n]+/g, ' ')); } }
    });
    el.addEventListener('keydown', e => {
      if (fmt.shortcut(e)) return;
      const mod2 = e.ctrlKey || e.metaKey; if (!mod2 || e.altKey || e.isComposing) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); api.undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); api.redo(); }
    });
    el.addEventListener('blur', () => store.flush());
  }
  // u: { host, hostSel, root, rect (viewport px of the drawn text), fs (px), family, weight, style, colour, bg, multi, byH }
  function open(it, u, text) {
    const old = boxes.get(it.key); old?.el.remove();
    const doc = u.host.ownerDocument; css(doc);
    const { ox, oy, w, h } = hostDims(u.host);
    const el = doc.createElement('div'); el.className = 'hmp-rb'; el.dataset.key = it.key;
    const lh = u.lh || u.rect.height || u.fs * 1.2;
    const geom = { fx: (u.rect.left - ox) / w, fy: (u.rect.top - oy) / h, fw: Math.max(u.rect.width + 4, 16) / w, fh: Math.max(u.rect.height, lh) / h, fs: u.fs / (u.byH ? h : w), lh: lh / (u.byH ? h : w), byH: !!u.byH };
    el.style.cssText = `position:absolute;z-index:6;margin:0;padding:0;box-sizing:content-box;outline:2px solid #1a6fd6;cursor:text;overflow-wrap:anywhere;font-family:${u.family};font-weight:${u.weight};font-style:${u.style};color:${u.colour};background:${u.bg || '#fff'};white-space:${u.multi ? 'pre-wrap' : 'pre'};${u.multi ? '' : 'width:max-content;'}`;
    if (u.multi) el.style.width = (geom.fw * w) + 'px';
    el.contentEditable = 'true'; el.spellcheck = false; el.setAttribute('role', 'textbox'); el.setAttribute('aria-label', 'Edit this text');
    paintBox(el, it, text);
    if (!selDocs.has(doc)) { selDocs.add(doc); doc.addEventListener('selectionchange', () => ctx.fmtRefresh?.()); }
    if (getComputedStyle(u.host).position === 'static') u.host.style.position = 'relative';
    const b = { el, geom, host: u.host, hostSel: u.hostSel, root: u.root, u: { ...u, rect: null } };
    boxes.set(it.key, b); u.host.append(el); layout(b); watch(u.host); wire(el, it);
    return el;
  }
  // The viewer redraws pages (scrolling, zoom): put edited paragraphs back where they were.
  function reapply() {
    if (dead) return;
    for (const [key, b] of boxes) {
      const it = items[byKey.get(key)], has = hasEdit(key);
      if (!has) { if (b.el.isConnected) { if (b.el.ownerDocument.activeElement === b.el || document.activeElement?.closest?.('.hmp-fmtbar')) { if (partsText(b.el) !== it.para.text || fmtStale(b.el, it)) paintBox(b.el, it, it.para.text); } else b.el.remove(); } continue; } // keep the focused box so Redo (Ctrl+Y) still reaches it
      if (b.el.isConnected && b.el.parentNode === b.host && b.host.isConnected) { const t = textOf(it); if (partsText(b.el) !== t || fmtStale(b.el, it)) paintBox(b.el, it, t); continue; }
      const host = b.hostSel && b.root?.querySelector?.(b.hostSel); if (!host) continue;
      b.host = host; paintBox(b.el, it, textOf(it)); host.append(b.el); layout(b); watch(host);
    }
  }
  let rt = 0;
  const mo = new MutationObserver(ms => { if (ms.every(m => [...m.addedNodes, ...m.removedNodes].every(n => n.nodeType !== 1 || n.classList?.contains('hmp-rb') || n.parentElement?.closest?.('.hmp-rb') || m.target?.closest?.('.hmp-rb')))) return; clearTimeout(rt); rt = setTimeout(reapply, 120); });
  mo.observe(container, { childList: true, subtree: true });
  const frameMo = new Map();
  function watchFrames() {
    for (const f of container.querySelectorAll('iframe')) { let d; try { d = f.contentDocument; } catch {} if (d?.body && !frameMo.has(d)) { const m = new MutationObserver(() => { clearTimeout(rt); rt = setTimeout(reapply, 120); }); m.observe(d.body, { childList: true, subtree: true }); frameMo.set(d, m); } }
  }

  // ---- adapters: from a click to a drawn unit ----
  const fam = cs => cs.fontFamily;
  const cssOf = el => { const cs = getComputedStyle(el); return { family: fam(cs), weight: cs.fontWeight, style: cs.fontStyle, colour: cs.color, fs: parseFloat(cs.fontSize) || 14, lh: parseFloat(cs.lineHeight) || 0 }; };
  const unionRect = rng => { const rs = [...rng.getClientRects()].filter(r => r.width > 0 || r.height > 0); if (!rs.length) return rng.getBoundingClientRect(); let l = 1e9, t = 1e9, r = -1e9, b = -1e9; for (const x of rs) { l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom); } return { left: l, top: t, width: r - l, height: b - t, right: r, bottom: b }; };
  function ratioIn(el, y) { // where in the document the click is (0..1), used to choose between paragraphs with the same words
    for (let e = el; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) { const r = e.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.scrollTop + y - r.top) / Math.max(1, e.scrollHeight))); }
    return 0;
  }
  // RTF: the viewer draws <p> elements.
  function fromRtf(h) {
    const t = h.node?.parentElement || h.target; const p = t?.closest?.('.rtf-paper p,.rtf-paper li'); if (!p) return null;
    const host = p.closest('.rtf-paper'), rng = document.createRange(); rng.selectNodeContents(p);
    const first = p.querySelector('span') || p, c = cssOf(first);
    let off = 0; if (h.node && p.contains(h.node)) { const r2 = document.createRange(); r2.selectNodeContents(p); r2.setEnd(h.node, Math.min(h.nodeOff ?? 0, h.node.length)); off = r2.toString().length; }
    const rect = unionRect(rng), multi = rect.height > c.fs * 1.9;
    return { text: p.textContent, off, ratio: ratioIn(p, rect.top), u: { host, hostSel: '.rtf-paper', root: container, rect: multi ? { ...rect, width: p.getBoundingClientRect().width } : rect, ...c, multi } };
  }
  // Legacy .doc / .ppt: one pre-wrap block per page; paragraphs are separated by line breaks (table cells by tabs).
  function fromPlain(h) {
    const node = h.node; if (!node || node.nodeType !== 3) return null;
    const block = node.parentElement, host = block.closest('[data-hmp-page]'); if (!host) return null;
    const d = node.data, off = Math.min(h.nodeOff ?? 0, d.length);
    const ls = d.lastIndexOf('\n', off - 1) + 1, le0 = d.indexOf('\n', off), le = le0 < 0 ? d.length : le0;
    const cands = [[ls, le]]; const line = d.slice(ls, le);
    if (line.includes('\t')) { const a = d.lastIndexOf('\t', off - 1), b = d.indexOf('\t', off); const s0 = Math.max(ls, a + 1), e0 = b < 0 || b > le ? le : b; cands.unshift([s0, e0]); }
    const pg = Number(host.dataset.hmpPage) || 0, ratio = pg ? (pg - 1) / Math.max(1, (host.parentElement?.children.length || 1) - 1) : 0;
    for (const [s0, e0] of cands) {
      const text = d.slice(s0, e0); if (!norm(text) || !pick(text, ratio)) continue;
      const rng = document.createRange(); rng.setStart(node, s0); rng.setEnd(node, e0);
      const rect = unionRect(rng), c = cssOf(block), multi = rect.height > c.fs * 1.9;
      return { text, off: off - s0, ratio: ratioFromPage(host, rect), u: { host, hostSel: `[data-hmp-page="${host.dataset.hmpPage}"]`, root: container, rect, ...c, lh: c.lh || 0, multi } };
    }
    return null;
  }
  const ratioFromPage = (host, rect) => { const pages = [...host.parentElement.children].filter(e => e.dataset?.hmpPage); const n = Math.max(1, pages.length - 1), idx = Math.max(0, pages.indexOf(host)); const hr = host.getBoundingClientRect(); return (idx + Math.min(1, Math.max(0, (rect.top - hr.top) / Math.max(1, hr.height)))) / (n + 1); };
  // HWP: each page is a picture of an SVG; the SVG holds one <text> per character with its position.
  const svgCache = new WeakMap();
  async function svgLines(img) {
    if (svgCache.has(img)) return svgCache.get(img);
    const p = (async () => {
      const txt = await (await fetch(img.src)).text(), doc = new DOMParser().parseFromString(txt, 'image/svg+xml'), svg = doc.documentElement;
      const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number); const W = vb[2] || parseFloat(svg.getAttribute('width')) || 1, H = vb[3] || parseFloat(svg.getAttribute('height')) || 1;
      const chars = [...doc.querySelectorAll('text')].map(t => ({ ch: t.textContent, x: parseFloat(t.getAttribute('x')), y: parseFloat(t.getAttribute('y')), fs: parseFloat(t.getAttribute('font-size')) || 12, w: parseFloat(t.getAttribute('textLength')) || null, bold: /bold/.test(t.getAttribute('font-weight') || ''), ital: /italic/.test(t.getAttribute('font-style') || ''), fill: t.getAttribute('fill') || '#000', fam: t.getAttribute('font-family') || 'sans-serif' })).filter(c => c.ch && Number.isFinite(c.x) && Number.isFinite(c.y));
      const lines = []; // clusters on one baseline with no big gap
      const rows = new Map(); for (const c of chars) { const k = Math.round(c.y * 2); (rows.get(k) || rows.set(k, []).get(k)).push(c); }
      for (const row of rows.values()) {
        row.sort((a, b) => a.x - b.x); let cur = null;
        for (const c of row) { const adv = c.w || c.fs * (c.ch.charCodeAt(0) > 0x2e80 ? 1 : 0.55); if (cur && c.x - cur.end > Math.max(c.fs * 2.2, 14)) cur = null; if (!cur) lines.push(cur = { chars: [], text: '', x: c.x, y: c.y, end: c.x, fs: c.fs }); if (cur.chars.length && c.x - cur.end > c.fs * 0.3) cur.text += ' '; cur.chars.push({ c, at: cur.text.length }); cur.text += c.ch; cur.end = Math.max(cur.end, c.x + adv); }
      }
      lines.sort((a, b) => a.y - b.y || a.x - b.x);
      return { lines, W, H };
    })();
    svgCache.set(img, p); return p;
  }
  async function fromHwp(h) {
    const img = (h.target?.tagName === 'IMG' ? h.target : h.target?.querySelector?.('img')) || document.elementsFromPoint(h.x, h.y).find(e => e.tagName === 'IMG' && e.closest('[data-page]'));
    const host = img?.closest('[data-page]'); if (!host || h.x == null) return null;
    let sv; try { sv = await svgLines(img); } catch { return null; }
    const ir = img.getBoundingClientRect(), k = ir.width / sv.W, sx = (h.x - ir.left) / k, sy = (h.y - ir.top) / k;
    let best = -1, bd = 1e9; sv.lines.forEach((l, i) => { if (sx >= l.x - 4 && sx <= l.end + 4) { const d = Math.abs(sy - (l.y - l.fs * 0.3)); if (d < bd && d < l.fs * 1.2) { bd = d; best = i; } } });
    if (best < 0) { // between lines or beside a line: the nearest drawn line of this page
      sv.lines.forEach((l, i) => { const dy = Math.abs(sy - (l.y - l.fs * 0.3)), dx = sx < l.x ? l.x - sx : sx > l.end ? sx - l.end : 0, d = dy * 3 + dx; if (dy < l.fs * 3 && d < bd) { bd = d; best = i; } });
      if (best >= 0) { const l = sv.lines[best]; h = { ...h, x: ir.left + Math.min(l.end, Math.max(l.x, sx)) * k }; }
    }
    if (best < 0) return null;
    const lines = sv.lines, pgNo = Number(host.dataset.page) || 1, ratio = pgNo ? (pgNo - 1) / Math.max(1, host.parentElement.children.length - 1) : 0;
    // several drawn lines make one wrapped paragraph: find the group that spells a whole paragraph
    let g = null;
    for (let s = Math.max(0, best - 10); s <= best && !g; s++) for (let e = Math.min(lines.length - 1, best + 10); e >= best; e--) {
      if (e - s > 12) continue; const t = lines.slice(s, e + 1).map(l => l.text).join(''); if (byNorm.has(norm(t))) { g = { s, e, text: t }; break; }
    }
    if (!g) { const t = lines[best].text; if (!pick(t, ratio)) return null; g = { s: best, e: best, text: t }; }
    const grp = lines.slice(g.s, g.e + 1), first = grp[0], fc = first.chars[0].c;
    const left = Math.min(...grp.map(l => l.x)), right = Math.max(...grp.map(l => l.end)), top = first.y - first.fs * 0.9, bottom = grp.at(-1).y + grp.at(-1).fs * 0.25;
    let off = 0; for (let i = g.s; i < best; i++) off += lines[i].text.length; { let cs = 0; for (const { c, at } of lines[best].chars) if (c.x <= sx) cs = at; off += cs; }
    const lhs = grp.length > 1 ? (grp.at(-1).y - first.y) / (grp.length - 1) : first.fs * 1.25;
    return { text: g.text, off, ratio, u: { host, hostSel: `[data-page="${host.dataset.page}"]`, root: container, rect: { left: ir.left + left * k, top: ir.top + top * k, width: (right - left) * k, height: (bottom - top) * k }, fs: first.fs * k, lh: lhs * k, family: fc.fam, weight: fc.bold ? 'bold' : 'normal', style: fc.ital ? 'italic' : 'normal', colour: fc.fill, multi: grp.length > 1 } };
  }
  // PDF: the reader lives in a same-origin frame; its text layer holds one <span> per text item, in the model's order.
  const FAMS = { serif: '"Times New Roman",Times,serif', sans: 'Helvetica,Arial,sans-serif', 'sans-serif': 'Helvetica,Arial,sans-serif', mono: '"Courier New",Courier,monospace', monospace: '"Courier New",Courier,monospace' };
  function fromPdf(h) {
    const f = h.frame; if (!f) return null;
    let span = f.target?.closest?.('.textLayer span:not(.markedContent)') || f.doc.elementsFromPoint(f.x, f.y).find(e => e.matches?.('.textLayer span:not(.markedContent)'));
    if (!span) { // between lines or on a margin: the nearest drawn text item on that page
      const pg = f.doc.elementsFromPoint(f.x, f.y).find(e => e.matches?.('.page')); let bd = 1e12;
      for (const s of pg?.querySelectorAll('.textLayer span:not(.markedContent)') || []) {
        if (!s.textContent.trim() || s.classList.contains('hmp-rb')) continue;
        const r = s.getBoundingClientRect(), dy = f.y < r.top ? r.top - f.y : f.y > r.bottom ? f.y - r.bottom : 0, dx = f.x < r.left ? r.left - f.x : f.x > r.right ? f.x - r.right : 0, d = dy * 3 + dx;
        if (dy <= Math.max(30, r.height * 2.5) && d < bd) { bd = d; span = s; }
      }
      if (span) { const r = span.getBoundingClientRect(); f.x = Math.min(r.right - 1, Math.max(r.left + 1, f.x)); f.y = (r.top + r.bottom) / 2; }
    }
    if (!span) return null;
    const page = span.closest('.page'), layer = span.closest('.textLayer'); if (!page || !layer) return null;
    const pn = Number(page.dataset.pageNumber); const runs = items.filter(it => it.page === pn); if (!runs.length) return null;
    const spans = [...layer.querySelectorAll('span:not(.markedContent)')].filter(s => s.textContent !== '' && !s.classList.contains('hmp-rb'));
    const k = spans.indexOf(span), txt = span.textContent; let it = runs[k] && norm(model.pages[pn - 1].runs.find(r => r.id === runs[k].id)?.orig ?? '') === norm(txt) ? runs[k] : null;
    if (!it) { const c = runs.filter(r => norm(r.para.text) === norm(txt)); if (c.length) it = c.reduce((a, b) => (Math.abs(runs.indexOf(b) - k) < Math.abs(runs.indexOf(a) - k) ? b : a)); }
    if (!it) return null;
    const run = model.pages[pn - 1].runs.find(r => r.id === it.id), cs = f.doc.defaultView.getComputedStyle(span), rect = span.getBoundingClientRect();
    let off = 0; try { const r2 = f.doc.createRange(); r2.selectNodeContents(span); const cp = f.doc.caretPositionFromPoint?.(f.x, f.y); if (cp && span.contains(cp.offsetNode)) off = cp.offset; } catch {}
    let bg = '#fff'; try { const cv = page.querySelector('canvas'); if (cv) { const pr = cv.getBoundingClientRect(), kx = cv.width / pr.width, ky = cv.height / pr.height; const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(Math.max(0, Math.floor((rect.left - pr.left - 2) * kx)), Math.max(0, Math.floor((rect.top - pr.top + 1) * ky)), 1, 1).data; if (d[3] > 200) bg = `rgb(${d[0]},${d[1]},${d[2]})`; } } catch {}
    return { forced: it, text: it.para.text, off, ratio: 0, u: { host: page, hostSel: `.page[data-page-number="${pn}"]`, root: f.doc, rect, fs: parseFloat(cs.fontSize) || 12, lh: rect.height, family: FAMS[run.family] || FAMS.sans, weight: run.bold ? 'bold' : 'normal', style: run.italic ? 'italic' : 'normal', colour: run.color || '#000', bg, multi: false } };
  }

  // Open a box where the user clicked. h = hint from doc-implicit. Returns true when a box is open (false: the caller shows a small hint).
  // A click on blank paper between the lines (RTF / DOC / PPT): use the nearest drawn text of that page.
  function nearNode(h) {
    if (h.x == null || h.y == null) return h;
    const host = document.elementsFromPoint(h.x, h.y).map(e => e.closest?.('.rtf-paper,[data-hmp-page]')).find(e => e && container.contains(e)); if (!host) return h;
    const tw = document.createTreeWalker(host, NodeFilter.SHOW_TEXT); let best = null, bd = 1e12, n = 0;
    for (let t = tw.nextNode(); t && n < 4000; t = tw.nextNode(), n++) {
      if (!norm(t.data)) continue;
      const r = document.createRange(); r.selectNodeContents(t); const rs = [...r.getClientRects()]; if (!rs.length) continue;
      for (const q of rs) { const dy = h.y < q.top ? q.top - h.y : h.y > q.bottom ? h.y - q.bottom : 0, dx = h.x < q.left ? q.left - h.x : h.x > q.right ? h.x - q.right : 0, d = dy * 3 + dx; if (dy <= Math.max(40, q.height * 3) && d < bd) { bd = d; best = { t, q }; } }
    }
    if (!best) return h;
    let off = h.x <= best.q.left ? 0 : best.t.length;
    try { const cp = document.caretPositionFromPoint?.(Math.min(best.q.right - 1, Math.max(best.q.left + 1, h.x)), (best.q.top + best.q.bottom) / 2); if (cp && cp.offsetNode === best.t) off = cp.offset; } catch {}
    return { ...h, node: best.t, nodeOff: off };
  }
  // HWP only: the other places where HWP text is shown (Quick section view, saved preview) live in their own module.
  let hv = null;
  const hwpViews = async () => hv ||= (await import('./doc-rebuild-hwp-views.mjs?v=15529d68')).makeHwpViews({ container, norm, cssOf, unionRect, byKey, items, fromHwp, toast: t => ui.toast(t) });
  async function locateAsync(h = {}) {
    let g = null;
    if ((kind === 'rtf' || kind === 'doc' || kind === 'ppt') && !(h.node?.nodeType === 3 && container.contains(h.node))) h = nearNode(h);
    try { g = kind === 'rtf' ? fromRtf(h) : kind === 'doc' || kind === 'ppt' ? fromPlain(h) : kind === 'hwp' ? ((h.x == null ? null : await fromHwp(h)) || await (await hwpViews()).locate(h)) : fromPdf(h); } catch (e) { console.debug('locate failed', e); }
    if (!g) return false;
    const m = g.forced ? { i: byKey.get(g.forced.key), q: 0 } : pick(g.text, g.ratio); if (!m) { if (kind === 'hwp') { ui.toast('This part (for example a header, footer, text box or drawing) cannot be edited here. Click on normal text instead.'); return true; } return false; }
    const it = items[m.i], cur = textOf(it);
    let el = boxes.get(it.key)?.el;
    if (!el || !el.isConnected) el = open(it, g.u, cur);
    el.focus({ preventScroll: true });
    setCaret(el, Math.min(cur.length, realAt(cur, norm(g.text.slice(0, g.off)).length + m.q)));
    return true;
  }
  const locate = h => locateAsync(h);
  // Picture placing: the paragraph (id as named here) nearest to a point, without opening a box. rect = the drawn text (client px).
  async function paraAt(h = {}) {
    let g = null;
    if ((kind === 'rtf' || kind === 'doc' || kind === 'ppt') && !(h.node?.nodeType === 3 && container.contains(h.node))) h = nearNode(h);
    try { g = kind === 'rtf' ? fromRtf(h) : kind === 'doc' || kind === 'ppt' ? fromPlain(h) : kind === 'hwp' ? (h.x == null ? null : await fromHwp(h)) : null; } catch (e) { console.debug('paraAt failed', e); }
    const m = g && (g.forced ? { i: byKey.get(g.forced.key) } : pick(g.text, g.ratio));
    const it = m && items[m.i];
    if (it) { const r = g.u?.rect; return { key: it.key, rect: r ? { top: r.top, bottom: r.top + r.height, height: r.height } : null }; }
    const f = items[Math.min(items.length - 1, Math.max(0, Math.round((h.ratio ?? 0) * (items.length - 1))))]; return f ? { key: f.key, rect: null } : null;
  }
  const fmt = makeFmt({
    store, onChange: () => ctx.onChange?.(), kind, caps: capsFor(kind), fonts: () => mod.fonts?.(model),
    find() {
      for (const [key, b] of boxes) {
        if (!b.el.isConnected) continue;
        const sel = b.el.ownerDocument.getSelection(); if (!sel?.rangeCount || !b.el.contains(sel.anchorNode)) continue;
        const it = items[byKey.get(key)], base = baseOf(it);
        return { key, block: b.el, editable: b.el, orig: it.para.text, base, basePt: basePtOf(base, 12) };
      }
      return null;
    },
  });
  const ov = {
    fmt, locate, paraAt,
    refresh(u) {
      reapply();
      const k = u && typeof u.key === 'string' ? u.key : null, b = k && boxes.get(k);
      if (b && b.el.isConnected) { const it = items[byKey.get(k)], now = textOf(it), o = typeof u.before === 'string' ? u.before : it.para.text, o2 = typeof u.after === 'string' ? u.after : it.para.text; b.el.focus({ preventScroll: true }); setCaret(b.el, firstDiff(now, o === now ? o2 : o)); }
      else if (b && !b.el.isConnected && store.edits.has(k)) reapply();
    },
    destroy() { dead = true; clearTimeout(rt); mo.disconnect(); for (const m of frameMo.values()) m.disconnect(); for (const r of ros.values()) r.disconnect(); for (const b of boxes.values()) b.el.remove(); boxes.clear(); },
  };
  const fr = setInterval(() => { if (dead || !container.isConnected) { clearInterval(fr); return; } if (kind === 'pdf') watchFrames(); }, 700);
  const api = { undo: () => ctx.api?.undo(), redo: () => ctx.api?.redo() };

  // ---- saving ----
  const hasPictures = () => pictureWork(store);
  // The password the user typed when the PDF was opened (kept in memory by the PDF reader's window, for Save As of an encrypted PDF).
  const pdfPassword = () => { try { for (const f of container.querySelectorAll('iframe')) { const p = f.contentWindow?.__hmpPdfPw; if (p) return p; } } catch {} return ''; };
  let pictureIds = null; // doc-picture.mjs, loaded when the first save has pictures
  let fontChoice; // undefined: not asked yet; Uint8Array: chosen; null: continue without
  const applied = new Set();
  const appliedFmt = new Set();
  function syncModel() {
    const byId = new Map(), get = id => byId.get(id) || byId.set(id, { id }).get(id);
    for (const [key, v] of store.edits) {
      if (isPicWorkKey(key)) continue; // pictures are written by their own writer (see exportTo)
      if (key.startsWith(FMT)) { get(key.slice(FMT.length + 2)).fmt = Array.isArray(v) ? v : []; continue; }
      const t = typeof v === 'string' ? v : v?.gone ? '' : (v?.parts || []).join(' '), id = key.slice(2), o = get(id);
      if (kind === 'pdf' && v?.gone) o.remove = true; else o.text = t;
      applied.add(id);
    }
    for (const id of [...applied]) if (!store.edits.has('0:' + id)) { const it = items[byKey.get('0:' + id)]; if (it) get(id).text = it.para.text; applied.delete(id); }
    for (const id of byId.keys()) if (byId.get(id).fmt) appliedFmt.add(id);
    for (const id of [...appliedFmt]) if (!store.edits.has(FMT + '0:' + id)) { get(id).fmt = []; appliedFmt.delete(id); }
    const edits = [...byId.values()].filter(e => e.text !== undefined || e.remove || e.fmt);
    if (edits.length) mod.applyEdits(model, edits);
  }
  function askFont() {
    return new Promise(resolve => {
      const dlg = document.createElement('dialog'); dlg.style.cssText = 'max-width:min(92vw,460px);padding:14px 18px;font:14px system-ui,sans-serif';
      const p = document.createElement('p'); p.textContent = 'Some new letters are not in this PDF\'s own font. You can choose a font file for them (optional: .ttf, .otf or .ttc).';
      const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.ttf,.otf,.ttc,font/*', hidden: true });
      const pickBtn = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Choose a font file…' }), skip = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Use the built-in font' });
      const row = document.createElement('p'); row.append(pickBtn, ' ', skip); dlg.append(p, inp, row); document.body.append(dlg);
      const done = v => { try { dlg.close(); } catch {} dlg.remove(); resolve(v); };
      pickBtn.onclick = () => inp.click(); skip.onclick = () => done(null);
      inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; try { done(new Uint8Array(await f.arrayBuffer())); } catch { done(null); } };
      dlg.addEventListener('cancel', () => done(null)); dlg.showModal();
    });
  }
  return {
    fmt: { kind, base: it => baseOf(it), fonts: () => (mod.fonts?.(model) || []).map(f => (typeof f === 'string' ? f : f?.name)).filter(Boolean), caps: capsFor(kind) },
    refresh: panelUi.refresh, locate: panelUi.locate, makeOverlay: parent => { ctx.api = parent; return ov; },
    note, outputExt: mod.outputExt, rebuild: true, formats: mod.formatList ? () => mod.formatList(model).filter(f => !(f.value === 'hwp' && hasPictures())) : undefined, // extra Save As formats (HWP: .hwpx or .hwp; the binary .hwp cannot hold pictures)
    hint: 'Click in any text and type. The preview keeps your wording until you save. Save As writes a new ' + mod.outputExt.toUpperCase() + ' file; the original is not changed.',
    async exportTo(format, onChunk, signal, onProgress) {
      if (format === 'hwp' && hasPictures()) throw Object.assign(new Error('Pictures can be added when saving as HWPX. Choose HWPX to keep them.'), { friendly: true, hmpFriendly: true });
      syncModel(); onProgress?.(5);
      const raw = picturesOf(store), edits = editsOf(store), withEdits = hasEdits(edits), P = raw.length || withEdits ? (pictureIds ||= await import('./doc-picture.mjs?v=6670fd3a')) : null, pictures = P ? P.rebuildPlaces(raw) : [], textEdits = [...store.edits.keys()].some(k => !isPicWorkKey(k));
      if (kind === 'pdf' && (pictures.length || withEdits)) { // the PDF writer adds the pictures to the original file; the rebuilt model is only given when the words were changed too
        const r = await P.pdfWithPictures(file, pictures, { ...(textEdits ? { model, textEdits: true } : {}), ...(withEdits ? { edits } : {}), ...(pdfPassword() ? { password: pdfPassword() } : {}) });
        signal?.throwIfAborted(); await onChunk(r.blob); if (r.note) ui.toast(r.note); onProgress?.(100); return;
      }
      if (kind === 'pdf') {
        let opts = {};
        let miss = ''; try { miss = (await mod.checkFonts?.(model))?.missing || ''; } catch { miss = ''; }
        if (miss) { // only letters the PDF's own fonts lack: optional, never blocks saving (the built-in font is used otherwise)
          if (fontChoice === undefined) fontChoice = await askFont();
          if (fontChoice) opts.cjkFont = fontChoice;
        }
        try { opts.rasterize = mod.browserRasterizer?.(); } catch {}
        const r = await mod.save(model, { ...opts, onProgress: (n, total) => onProgress?.(5 + Math.round(n / total * 90)) });
        signal?.throwIfAborted(); await onChunk(r.blob);
        if (r.notice) ui.toast(r.notice); else if (r.warnings?.length) ui.toast(r.warnings[0]);
      } else if (mod.saveChunks) {
        for await (const c of mod.saveChunks(model, { signal, format: format === 'hwp' ? 'hwp' : undefined, ...(pictures.length ? { pictures } : {}), ...(withEdits ? { edits } : {}) })) { signal?.throwIfAborted(); await onChunk(c); }
      } else await onChunk(await mod.save(model, pictures.length || withEdits ? { ...(pictures.length ? { pictures } : {}), ...(withEdits ? { edits } : {}) } : undefined));
      onProgress?.(100);
    },
    canTxt: false,
    destroy() { ov.destroy(); clearInterval(fr); try { model.close?.(); } catch {} },
  };
}
