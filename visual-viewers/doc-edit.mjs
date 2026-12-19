// "Edit text": change the wording of existing text in documents. Loaded only when the user presses the button.
// The original file is never modified; edits live in a small in-memory overlay and Save As writes a NEW file.
//  - plain text / source code / HTML / Markdown / JSON...: the file is cut into sections of 400 lines (sparse index,
//    8 bytes per section); only the section on screen is read; edited sections are kept in the overlay.
//  - Word, PowerPoint, OpenDocument, HWPX: paragraphs are read from the XML parts that hold text (limit below); Save As
//    rewrites only the changed parts and copies every other part of the package unchanged.
import { FORMATS, scan, applyEdits } from './doc-edit-xml.mjs';
import { readDirectory, readEntry, writePatched } from './doc-edit-zip.mjs';
import { sniffEncoding, encodeSource } from './code/encoding.mjs';

export const LIMITS = { part: 24 * 1024 * 1024, total: 64 * 1024 * 1024, lines: 400, sectionBytes: 8 * 1024 * 1024, editedSections: 500, editedChars: 64 * 1024 * 1024 };
export const ZIP_KINDS = { docx: 'docx', docm: 'docx', dotx: 'docx', dotm: 'docx', pptx: 'pptx', pptm: 'pptx', ppsx: 'pptx', ppsm: 'pptx', potx: 'pptx', potm: 'pptx', odt: 'odf', ott: 'odf', odp: 'odf', otp: 'odf', hwpx: 'hwpx' };
const FRIENDLY = 'This file could not be prepared for text editing. You can still read it.';

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hde-panel{position:absolute;inset:0;z-index:6;background:#fff;color:#111;display:flex;flex-direction:column;font:15px system-ui,sans-serif}'
    + '.hde-panel[hidden]{display:none}.hde-head{flex:none;display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;padding:8px 10px;background:#eef3fa;border-bottom:1px solid #b9c7dc}'
    + '.hde-head input[type=text],.hde-head input[type=number]{font:inherit;padding:4px 6px;min-width:0;max-width:160px}.hde-head button{font:inherit;padding:4px 10px;min-height:32px}'
    + '.hde-hint{color:#345;font-size:13px;flex:1 1 220px}.hde-body{flex:1;min-height:0;overflow:auto;padding:10px 12px}'
    + '.hde-part{margin:14px 0 4px;font-weight:600;color:#245;font-size:13px;text-transform:none}.hde-p{display:block;width:100%;box-sizing:border-box;font:16px/1.4 system-ui,sans-serif;border:1px solid #d5dbe5;border-left:4px solid #d5dbe5;border-radius:3px;padding:5px 8px;margin:0 0 6px;resize:none;overflow:hidden;color:#111;background:#fff}'
    + '.hde-p.hde-edited{border-left-color:#1a6fd6;background:#f4f9ff}.hde-p[readonly]{background:#f3f3f3;color:#666}.hde-p:focus{outline:2px solid #1a6fd6;outline-offset:0}'
    + '.hde-text{display:block;width:100%;height:100%;box-sizing:border-box;font:14px/1.45 ui-monospace,Menlo,Consolas,monospace;border:1px solid #c5ccd8;padding:8px;resize:none;white-space:pre;overflow:auto;color:#111;background:#fff}'
    + '.hde-text[readonly]{background:#f3f3f3;color:#555}.hde-note{margin:6px 0;color:#7a4b00;font-size:13px}'
    + '.hmp-editbar{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;padding:5px 8px;background:#e9edf3;color:#111;font:14px system-ui,sans-serif;border-bottom:1px solid #b9c2d0}'
    + '.hmp-editbar button{font:inherit;padding:4px 10px;min-height:32px}.hmp-editbar [hidden]{display:none}.hmp-editbar button[aria-pressed=true]{background:#1a6fd6;color:#fff}'
    + '.hmp-editbar .hde-reason{color:#444;font-size:13px;flex:1 1 200px}@media (max-width:600px){.hmp-editbar button{min-height:40px}.hde-head button{min-height:40px}}';
  document.head.append(s);
}
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'style' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids); return e; };
const firstDiff = (a, b) => { const n = Math.min(a.length, b.length); let i = 0; while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i; };
const normText = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
const button = (text, onclick, title) => { const b = el('button', { type: 'button', textContent: text }); if (title) b.title = title; b.onclick = onclick; return b; };

// ---- shared overlay with undo / redo / revert all ------------------------------------------------------------------
export function makeStore(onChange) {
  const edits = new Map(); let undo = [], redo = [], version = 0, saved = 0;
  let pend = null, timer = 0;
  const apply = (key, val) => { if (val === undefined) edits.delete(key); else edits.set(key, val); version++; onChange(); };
  return {
    edits, get size() { return edits.size; },
    dirty: () => version !== saved, markSaved() { saved = version; onChange(); },
    // Typing is grouped: one Undo step per burst of keystrokes in one field.
    typing(key, val) { if (pend && pend.key !== key) this.flush(); if (!pend) pend = { key, before: edits.get(key) }; apply(key, val); clearTimeout(timer); timer = setTimeout(() => this.flush(), 700); },
    flush() { clearTimeout(timer); if (!pend) return; const p = pend; pend = null; this.push(p.key, p.before, edits.get(p.key)); },
    push(key, before, after) {
      if (before === after) return; const sz = v => (v == null ? 0 : typeof v === 'string' ? v.length : (v.text?.length ?? 0));
      undo.push({ key, before, after, sz: sz(before) + sz(after) }); redo = [];
      // The undo list is capped by count and by text size, so a long editing session stays small.
      let tot = 0; for (const u of undo) tot += u.sz || 0;
      while (undo.length > 1 && (undo.length > 500 || tot > 16 * 1024 * 1024)) tot -= undo.shift().sz || 0;
      onChange();
    },
    undo() { this.flush(); const u = undo.pop(); if (!u) return null; redo.push(u); if (u.multi) { for (const c of u.multi) { if (c.before === undefined) edits.delete(c.key); else edits.set(c.key, c.before); } version++; onChange(); } else if (u.all) { edits.clear(); for (const [k, v] of u.before) edits.set(k, v); version++; onChange(); } else apply(u.key, u.before); return u; },
    redo() { this.flush(); const u = redo.pop(); if (!u) return null; undo.push(u); if (u.multi) { for (const c of u.multi) { if (c.after === undefined) edits.delete(c.key); else edits.set(c.key, c.after); } version++; onChange(); } else if (u.all) { edits.clear(); for (const [k, v] of u.after) edits.set(k, v); version++; onChange(); } else apply(u.key, u.after); return u; },
    // One undo step that changes several entries at once (for example joining two blocks).
    group(changes) { this.flush(); for (const c of changes) { if (c.after === undefined) edits.delete(c.key); else edits.set(c.key, c.after); } version++; undo.push({ multi: changes, sz: 0 }); redo = []; onChange(); },
    revertAll() { this.flush(); if (!edits.size) return; undo.push({ all: true, before: new Map(edits), after: new Map() }); redo = []; edits.clear(); version++; onChange(); },
    canUndo: () => undo.length > 0 || !!pend, canRedo: () => redo.length > 0,
  };
}

// ---- Word / PowerPoint / OpenDocument / HWPX ------------------------------------------------------------------------
function partsFor(kind, names) {
  const num = r => n => { const m = r.exec(n); return m ? +m[1] : null; };
  const sorted = (r, title) => names.map(n => [n, num(r)(n)]).filter(x => x[1] !== null).sort((a, b) => a[1] - b[1]).map(x => ({ name: x[0], title: title(x[1]) }));
  if (kind === 'docx') {
    const out = [{ name: 'word/document.xml', title: 'Document text' }];
    out.push(...sorted(/^word\/header(\d*)\.xml$/, n => 'Header ' + (n || '')), ...sorted(/^word\/footer(\d*)\.xml$/, n => 'Footer ' + (n || '')));
    for (const [n, t] of [['word/footnotes.xml', 'Footnotes'], ['word/endnotes.xml', 'Endnotes']]) if (names.includes(n)) out.push({ name: n, title: t });
    return out;
  }
  if (kind === 'pptx') return [...sorted(/^ppt\/slides\/slide(\d+)\.xml$/, n => 'Slide ' + n), ...sorted(/^ppt\/notesSlides\/notesSlide(\d+)\.xml$/, n => 'Notes for slide ' + n)];
  if (kind === 'odf') return [{ name: 'content.xml', title: 'Document text' }];
  return sorted(/^Contents\/section(\d+)\.xml$/i, n => 'Section ' + (n + 1));
}

async function openPackage(file, kind, setStatus) {
  const dir = await readDirectory(file);
  const wanted = partsFor(kind, dir.entries.map(e => e.name)).filter(p => dir.byName.has(p.name));
  let total = 0;
  for (const p of wanted) { const en = dir.byName.get(p.name); if (en.usize > LIMITS.part) throw Object.assign(new Error('big'), { big: true }); total += en.usize; }
  if (total > LIMITS.total) throw Object.assign(new Error('big'), { big: true });
  const cfg = FORMATS[kind], parts = [], dec = new TextDecoder('utf-8', { ignoreBOM: true });
  for (const p of wanted) {
    setStatus?.('Reading text…');
    const bytes = await readEntry(dir, p.name, LIMITS.part);
    if (bytes[0] === 0xff || bytes[0] === 0xfe) continue; // UTF-16 parts: leave alone
    const xml = dec.decode(bytes), paras = scan(xml, cfg);
    if (paras.length) parts.push({ ...p, xml, paras, cfg });
  }
  return { dir, parts };
}

function mountParagraphs({ panel, head, body, pkg, store, onEdit }) {
  const items = [];
  pkg.parts.forEach((part, pi) => part.paras.forEach(para => items.push({ pi, para, key: pi + ':' + para.i })));
  const PAGE = 40; let page = 0, find = '';
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const info = el('span'), go = el('input', { type: 'number', min: 1, max: pages, value: 1, 'aria-label': 'Page of text' }), q = el('input', { type: 'text', placeholder: 'Find text', 'aria-label': 'Find text' });
  const valueOf = it => { if (!store.edits.has(it.key)) return it.para.text; const v = store.edits.get(it.key); return typeof v === 'string' ? v : v?.gone ? '' : (v?.parts || [it.para.text]).join(' '); };
  const sizeTa = ta => { ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 2) + 'px'; };
  function render(keepScroll) {
    const frag = document.createDocumentFragment(), sc = body.scrollTop;
    let lastPart = -1;
    for (const it of items.slice(page * PAGE, page * PAGE + PAGE)) {
      if (it.pi !== lastPart) { lastPart = it.pi; frag.append(el('div', { className: 'hde-part', textContent: pkg.parts[it.pi].title })); }
      const ta = el('textarea', { className: 'hde-p', rows: 1, value: valueOf(it), spellcheck: false, readOnly: it.para.locked });
      if (it.para.locked) ta.title = 'This paragraph has special content and cannot be changed here.';
      ta.setAttribute('aria-label', pkg.parts[it.pi].title + ', paragraph ' + (items.indexOf(it) + 1));
      ta.classList.toggle('hde-edited', store.edits.has(it.key));
      ta.oninput = () => { const v = ta.value; store.typing(it.key, v === it.para.text ? undefined : v); ta.classList.toggle('hde-edited', v !== it.para.text); sizeTa(ta); };
      ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); const all = [...body.querySelectorAll('textarea')]; all[all.indexOf(ta) + 1]?.focus(); } };
      frag.append(ta);
    }
    body.replaceChildren(frag);
    for (const ta of body.querySelectorAll('textarea')) sizeTa(ta);
    body.scrollTop = keepScroll ? sc : 0;
    info.textContent = `Page ${page + 1} of ${pages} · ${items.length.toLocaleString('en-US')} paragraphs`;
    go.value = page + 1;
  }
  const show = n => { page = Math.min(pages - 1, Math.max(0, n)); render(false); };
  go.onchange = () => show(go.valueAsNumber - 1);
  q.onkeydown = e => {
    if (e.key !== 'Enter') return; e.preventDefault();
    const t = q.value.toLowerCase(); if (!t) return;
    let start = find === t ? items.findIndex((_, i) => i > (q._at ?? -1) && valueOf(items[i]).toLowerCase().includes(t)) : items.findIndex(it => valueOf(it).toLowerCase().includes(t));
    if (start < 0) start = items.findIndex(it => valueOf(it).toLowerCase().includes(t));
    find = t; q._at = start;
    if (start < 0) { info.textContent = 'No match found'; return; }
    page = Math.floor(start / PAGE); render(false);
    const ta = body.querySelectorAll('textarea')[start - page * PAGE]; ta?.scrollIntoView({ block: 'center' }); ta?.focus();
  };
  head.append(button('Previous', () => show(page - 1)), button('Next', () => show(page + 1)), go, info, q);
  render(false);
  // Put the caret in paragraph number `idx` (shows the right page first).
  function focusItem(idx, caret, selLen = 0) {
    idx = Math.min(items.length - 1, Math.max(0, idx)); const p = Math.floor(idx / PAGE);
    if (p !== page) { page = p; render(false); }
    const ta = body.querySelectorAll('textarea')[idx - page * PAGE]; if (!ta) return;
    ta.focus({ preventScroll: true }); const c = Math.min(ta.value.length, Math.max(0, caret));
    try { ta.setSelectionRange(c, Math.min(ta.value.length, c + selLen)); } catch {}
    ta.scrollIntoView({ block: 'center' });
  }
  // Undo / redo: show the changed paragraph with the caret where the text differs.
  function refreshAfter(u) {
    if (!u || u.all || typeof u.key !== 'string') { render(true); return; }
    const idx = items.findIndex(it => it.key === u.key); if (idx < 0) { render(true); return; }
    const it = items[idx], now = valueOf(it), nb = u.before ?? it.para.text, na = u.after ?? it.para.text, other = nb === now ? na : nb;
    page = -1; focusItem(idx, firstDiff(now, other));
  }
  // hint: { block, snippet, offset, sel, ratio } from the place that was clicked in the preview.
  function locate(h = {}) {
    const want = normText(h.block || h.snippet || ''); let idx = -1;
    const near = Math.round((h.ratio ?? 0) * (items.length - 1));
    if (want.length >= 2) { let best = 1e12; items.forEach((it, i) => { const v = normText(valueOf(it)); if (v && (v === want || v.includes(want) || (want.length > 40 && want.includes(v) && v.length > 8))) { const d = Math.abs(i - near); if (d < best) { best = d; idx = i; } } }); }
    if (idx < 0) { idx = Math.max(0, Math.min(items.length - 1, near)); focusItem(idx, 0); return; }
    const v = valueOf(items[idx]), key = (h.block || h.snippet || '').trim(); let at = key ? v.indexOf(key) : -1; if (at < 0) at = 0;
    let c = at + Math.max(0, h.offset ?? 0); let sl = 0;
    if (h.sel) { const j = v.indexOf(h.sel); if (j >= 0) { c = j; sl = h.sel.length; } }
    focusItem(idx, c, sl);
  }
  return { refresh: u => (u === undefined ? render(true) : refreshAfter(u)), items, valueOf, locate, focusFirst: () => focusItem(0, 0) };
}

async function zipEditor(ctx) {
  const { file, kind, setStatus, panel, head, body, store } = ctx;
  let pkg;
  try { pkg = await openPackage(file, kind, setStatus); }
  catch (e) {
    if (e?.big) throw Object.assign(new Error('This document is too large to edit here, so it stays read-only. You can still read it all.'), { friendly: true });
    console.debug('doc-edit open failed', e); throw Object.assign(new Error(FRIENDLY), { friendly: true });
  }
  if (!pkg.parts.length) throw Object.assign(new Error('No editable text was found in this file.'), { friendly: true });
  const ui = mountParagraphs({ panel, head, body, pkg, store });
  const textOf = () => { const lines = []; for (const it of ui.items) lines.push(ui.valueOf(it).replace(/\t/g, ' ')); return lines.join('\n') + '\n'; };
  return {
    refresh: ui.refresh, locate: ui.locate,
    overlayModel: { items: ui.items, store, scopeOf: (it, page) => (kind === 'pptx' ? (+/slide(\d+)\.xml$/.exec(pkg.parts[it.pi].name)?.[1] === page) : null) },
    hint: 'Click in any text and type. Layout and pictures stay as they are; the preview shows the original until you save. Press Enter to jump to the next paragraph.',
    async exportTo(format, onChunk, signal, onProgress) {
      if (format === 'txt') { await onChunk(new Blob([textOf()], { type: 'text/plain' })); return; }
      const rep = new Map(), enc = new TextEncoder();
      pkg.parts.forEach((part, pi) => {
        const m = new Map();
        for (const para of part.paras) { const k = pi + ':' + para.i; if (store.edits.has(k)) m.set(para.i, store.edits.get(k)); }
        if (m.size) { const out = applyEdits(part.xml, part.cfg, m, part.paras); if (out !== part.xml) rep.set(part.name, enc.encode(out)); }
      });
      await writePatched(pkg.dir, rep, onChunk, signal);
      onProgress?.(100);
    },
    canTxt: true,
  };
}

// ---- plain text / code ----------------------------------------------------------------------------------------------
async function buildIndex(file, enc, onProgress, signal) {
  const unit = enc.encoding.startsWith('utf-16') ? 2 : 1, be = enc.encoding === 'utf-16be', L = LIMITS.lines;
  const offs = [enc.bom]; let lines = 0, pos = 0, sawCRLF = null;
  // Read in 1 MiB slices one after another (not a stream) so at most one slice is alive at a time.
  for (let at = 0; at < file.size; ) {
    signal?.throwIfAborted();
    const v = new Uint8Array(await file.slice(at, Math.min(file.size, at + (1 << 20))).arrayBuffer()); at += v.length;
    if (!v.length) break;
    let i = 0;
    if (sawCRLF === null) { const k = v.indexOf(10); if (k >= 0) sawCRLF = unit === 1 ? v[k - 1] === 13 : false; }
    while ((i = v.indexOf(10, i)) >= 0) {
      const g = pos + i; i++;
      if (unit === 2 && (be ? !(g & 1) : (g & 1))) continue;
      lines++;
      if (lines % L === 0) offs.push(g + (unit === 2 && !be ? 2 : 1));
    }
    pos += v.length;
    onProgress?.(Math.round(pos / Math.max(1, file.size) * 100));
  }
  if (offs.length > 1 && offs.at(-1) >= file.size) offs.pop();
  return { offs, lines: lines + (pos > (offs.at(-1) ?? 0) ? 0 : 0), crlf: !!sawCRLF };
}

async function textEditor(ctx) {
  const { file, setStatus, panel, head, body, store } = ctx;
  setStatus?.('Preparing…');
  const enc = sniffEncoding(new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
  const progress = el('span', { className: 'hde-hint', textContent: 'Preparing… 0%' });
  head.append(progress);
  const idx = await buildIndex(file, enc, p => { progress.textContent = 'Preparing… ' + p + '%'; }, ctx.signal);
  progress.remove();
  const { offs } = idx, n = offs.length, end = k => k + 1 < n ? offs[k + 1] : file.size;
  const fileEol = idx.crlf ? '\r\n' : '\n';
  const dec = new TextDecoder(enc.encoding, { fatal: true, ignoreBOM: true });
  let cur = 0, ta = null, tracking = null;
  const info = el('span'), go = el('input', { type: 'number', min: 1, value: 1, 'aria-label': 'Go to line' });
  const note = el('div', { className: 'hde-note', hidden: true });
  let editedChars = 0;
  async function load(k) {
    const size = end(k) - offs[k];
    if (size > LIMITS.sectionBytes) return { locked: 'This part has very long lines and cannot be edited here.' };
    try {
      const bytes = new Uint8Array(await file.slice(offs[k], end(k)).arrayBuffer());
      const text = dec.decode(bytes);
      const endsNl = /\n$/.test(text);
      const eol = /\r\n/.test(text) ? '\r\n' : /\n/.test(text) ? '\n' : /\r/.test(text) ? '\r' : fileEol;
      let disp = text.replace(/\r\n?/g, '\n'); if (endsNl) disp = disp.slice(0, -1);
      return { disp, endsNl, eol };
    } catch { return { locked: 'This part contains data that cannot be shown as text, so it cannot be edited.' }; }
  }
  function commit() {
    if (!tracking || !ta) return;
    const { k, sec } = tracking, v = ta.value;
    const had = store.edits.get(k);
    if (v === sec.disp) { if (had) store.typing(k, undefined); }
    else {
      if (!had && store.edits.size >= LIMITS.editedSections) { note.hidden = false; note.textContent = 'You have changed a lot of sections. Save them first, then continue in the new file.'; ta.value = sec.disp; return; }
      store.typing(k, { text: v, endsNl: sec.endsNl, eol: sec.eol });
    }
  }
  let token = 0;
  async function show(k) {
    commit(); store.flush();
    k = Math.min(n - 1, Math.max(0, k)); const my = ++token; cur = k;
    const had = store.edits.get(k), sec = await load(k);
    if (my !== token) return;
    note.hidden = !sec.locked; note.textContent = sec.locked || '';
    ta = el('textarea', { className: 'hde-text', spellcheck: false, wrap: 'off' });
    ta.setAttribute('aria-label', 'Text, section ' + (k + 1));
    if (sec.locked) { ta.readOnly = true; ta.value = ''; tracking = null; }
    else {
      ta.value = had ? had.text : sec.disp;
      tracking = { k, sec };
      ta.oninput = () => commit();
    }
    body.replaceChildren(note, ta);
    body.style.overflow = 'hidden'; body.style.display = 'flex'; body.style.flexDirection = 'column'; ta.style.flex = '1';
    const a = k * LIMITS.lines + 1, b = (k + 1) * LIMITS.lines;
    info.textContent = `Section ${(k + 1).toLocaleString('en-US')} of ${n.toLocaleString('en-US')} · original lines ${a.toLocaleString('en-US')}–${(sec.locked ? b : a + sec.disp.split('\n').length - 1).toLocaleString('en-US')}`;
    go.value = a;
  }
  go.onchange = () => show(Math.floor((go.valueAsNumber - 1) / LIMITS.lines));
  head.append(button('Previous', () => show(cur - 1)), button('Next', () => show(cur + 1)), go, info);
  await show(0);
  function caretTo(c, selLen = 0) {
    if (!ta || ta.readOnly) return; ta.focus({ preventScroll: true });
    c = Math.min(ta.value.length, Math.max(0, c));
    try { ta.setSelectionRange(c, Math.min(ta.value.length, c + selLen)); } catch {}
    const ln = ta.value.slice(0, c).split('\n').length - 1, lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    ta.scrollTop = Math.max(0, ln * lh - ta.clientHeight / 2);
  }
  // hint: { line (0-based original line, when the preview knows it), block, snippet, offset, sel, ratio }
  async function locate(h = {}) {
    const lines = LIMITS.lines; let k = cur, inSec = -1;
    if (Number.isFinite(h.line) && h.line >= 0) { k = Math.floor(h.line / lines); inSec = h.line - k * lines; }
    else if (Number.isFinite(h.ratio)) k = Math.round(h.ratio * (n - 1));
    k = Math.min(n - 1, Math.max(0, k));
    if (k !== cur || !ta) await show(k);
    if (!ta || ta.readOnly) return;
    const v = ta.value, key = (h.block || h.snippet || '').trim(); let c = -1;
    if (inSec >= 0) { let p = 0; for (let i = 0; i < inSec; i++) { const j = v.indexOf('\n', p); if (j < 0) { p = -1; break; } p = j + 1; } if (p >= 0) { const e = v.indexOf('\n', p), line = v.slice(p, e < 0 ? v.length : e); if (!key || normText(line).includes(normText(key).slice(0, 30)) || normText(key).includes(normText(line))) c = p + Math.min(line.length, h.offset ?? 0); } }
    if (c < 0 && key) { const j = v.indexOf(key); if (j >= 0) c = j + Math.max(0, h.offset ?? 0); else if (h.snippet) { const j2 = v.indexOf(h.snippet); if (j2 >= 0) c = j2 + Math.floor(h.snippet.length / 2); } }
    if (c < 0 && key.length >= 3) { // Markdown and similar: the preview shows the text without its markup, so compare without it
      const loose = x => normText(x).replace(/[*_`#>\[\]~|\\]/g, '').replace(/\s+/g, ' ').trim(), lk = loose(key); let p = 0;
      if (lk.length >= 3) for (;;) {
        const e = v.indexOf('\n', p), line = v.slice(p, e < 0 ? v.length : e), ll = loose(line);
        if (ll && (ll === lk || ll.includes(lk) || (lk.length > 20 && lk.includes(ll) && ll.length > 10))) { let seen = 0, i = 0; const want = h.offset ?? 0; for (; i < line.length && seen < want; i++) if (!/[*_`#>\[\]~|\\]/.test(line[i])) seen++; c = p + i; break; }
        if (e < 0) break; p = e + 1;
      }
    }
    if (c < 0) c = 0;
    let sl = 0; if (h.sel) { const j = v.indexOf(h.sel, Math.max(0, c - h.sel.length - 5)); if (j >= 0) { c = j; sl = h.sel.length; } }
    caretTo(c, sl);
  }
  ctx.setTitleNote?.(`${enc.encoding.toUpperCase()}${enc.bom ? ' with BOM' : ''} · ${n.toLocaleString('en-US')} sections`);
  // The edited section is merged line by line with the original text: lines before and after the change keep their exact
  // original text and line ending (even in files with mixed endings); only the changed lines use the section's line ending.
  const toks = raw => { const out = []; let i = 0; while (i < raw.length) { let j = i; while (j < raw.length && raw[j] !== '\n' && raw[j] !== '\r') j++; let e = ''; if (j < raw.length) e = raw[j] === '\r' && raw[j + 1] === '\n' ? '\r\n' : raw[j]; out.push({ t: raw.slice(i, j), e }); i = j + e.length; } return out; };
  const encodeEdit = (e, orig) => {
    let t;
    const O = toks(orig ?? ''), L = e.text.split('\n'), N = L.map((x, i) => ({ t: x, e: i < L.length - 1 || e.endsNl ? e.eol : '' }));
    if (orig == null || (e.text === '' && !e.endsNl)) { t = e.text.replace(/\n/g, e.eol); if (e.endsNl) t += e.eol; }
    else {
      const same = (a, b) => a.t === b.t && (a.e === '') === (b.e === '');
      let a = 0; while (a < O.length && a < N.length && same(O[a], N[a])) a++;
      let b = 0; while (b < O.length - a && b < N.length - a && same(O[O.length - 1 - b], N[N.length - 1 - b])) b++; const b0 = b;
      t = O.slice(0, a).map(x => x.t + x.e).join('') + N.slice(a, N.length - b).map((x, i) => x.t + (x.e && a + i < O.length - b0 && O[a + i].e ? O[a + i].e : x.e)).join('') + O.slice(O.length - b).map(x => x.t + x.e).join('');
    }
    try { return encodeSource(t, enc.encoding); } catch { throw Object.assign(new Error("A character you typed can't be saved in this file's text encoding. Please remove it and try again."), { friendly: true }); }
  };
  return {
    commit, locate,
    refresh: async u => {
      const pk = cur, pv = ta?.value; tracking = null;
      if (!u || u.all || typeof u.key !== 'number') { await show(cur); ctx.container?.hmpHtmlRefreshed?.(cur, pk === cur ? pv : undefined, ta?.value); return; }
      await show(u.key);
      const orig = tracking?.sec.disp ?? '', nb = u.before?.text ?? orig, na = u.after?.text ?? orig, now = ta?.value ?? '';
      caretTo(firstDiff(now, nb === now ? na : nb));
      ctx.container?.hmpHtmlRefreshed?.(u.key, nb === now ? na : nb, now);
    },
    // Change a few characters at (line, column) of the ORIGINAL numbering; used by in-place editing of web pages.
    async splice(line, col, delLen, ins) {
      const k = Math.floor(line / LIMITS.lines);
      if (k !== cur || !ta) await show(k);
      if (!ta || ta.readOnly) return false;
      const v = ta.value; let p = 0;
      for (let i = 0; i < line - k * LIMITS.lines; i++) { const j = v.indexOf('\n', p); if (j < 0) return false; p = j + 1; }
      const at = p + col; if (col < 0 || at + delLen > v.length) return false;
      ta.setRangeText(ins, at, at + delLen, 'preserve'); commit(); return true;
    },
    hint: 'Click in the text and type. Use Save As when you are done; the original file is never changed. Edited sections keep this file\'s line endings.',
    async exportTo(format, onChunk, signal, onProgress) {
      commit();
      let run = 0;
      const ks = [...store.edits.keys()].sort((a, b) => a - b);
      for (let i = 0; i < ks.length; i++) {
        signal?.throwIfAborted();
        const k = ks[i];
        if (offs[k] > run) await onChunk(file.slice(run, offs[k]));
        let orig = null; try { orig = dec.decode(new Uint8Array(await file.slice(offs[k], end(k)).arrayBuffer())); } catch {}
        const bytes = encodeEdit(store.edits.get(k), orig); await onChunk(bytes); run = end(k);
        onProgress?.(Math.round((i + 1) / ks.length * 90));
      }
      if (run < file.size) await onChunk(file.slice(run, file.size));
      onProgress?.(100);
    },
    canTxt: false,
  };
}

// ---- entry ---------------------------------------------------------------------------------------------------------
// ctx: { file, mode: 'text' | 'docx' | 'pptx' | 'odf' | 'hwpx', ext, container, bar, status(text), onChange() }
export async function startEditing(ctx) {
  // Markdown shown as a rendered page: edit right in the page (md-edit.mjs); other cases use the text editor below.
  if (ctx.mode === 'md') {
    try { return await (await import('./md-edit.mjs?v=206')).startMdEditing(ctx, makeStore); }
    catch (e) { if (!e?.fallback) throw e; ctx = { ...ctx, mode: 'text' }; }
  }
  css();
  const panel = el('div', { className: 'hde-panel', role: 'region' }); panel.setAttribute('aria-label', 'Edit text');
  const head = el('div', { className: 'hde-head' }), body = el('div', { className: 'hde-body' });
  const hint = el('div', { className: 'hde-hint' });
  head.append(hint); panel.append(head, body);
  if (getComputedStyle(ctx.container).position === 'static') ctx.container.style.position = 'relative';
  ctx.container.append(panel);
  const store = makeStore(() => ctx.onChange?.());
  const abort = new AbortController();
  let impl;
  try {
    const base = { ...ctx, panel, head, body, store, signal: abort.signal, setStatus: t => ctx.status?.(t) };
    impl = ctx.mode === 'text' ? await textEditor(base) : ctx.mode === 'rebuild' ? await (await import('./doc-rebuild-edit.mjs?v=206')).rebuildEditor({ ...base, kind: ctx.kind, mountParagraphs }) : await zipEditor({ ...base, kind: ctx.mode });
  } catch (e) { panel.remove(); abort.abort(); throw e; }
  hint.textContent = impl.hint;
  // Pages drawn as canvas + text layer: edit in place (doc-overlay.mjs). The list panel stays available as the Edit text button.
  const htmlFrame = ctx.mode === 'text' && /^x?html?$/i.test(ctx.ext || '') && !!ctx.container.querySelector('iframe');
  if (htmlFrame) panel.hidden = true; // the page itself is the editing surface (html-iframe.mjs + html-edit.mjs)
  let ov = null; const wantOv = () => !!impl.overlayModel && !!ctx.container.querySelector('[data-hmp-page]');
  if (wantOv()) {
    try {
      ov = (await import('./doc-overlay.mjs?v=206')).attachOverlay({ container: ctx.container, model: impl.overlayModel, ui: { toast: t => ctx.toast?.(t), undo: () => api.undo(), redo: () => api.redo(), onEdit: () => ctx.onChange?.() } });
      panel.hidden = true;
    } catch (e) { console.debug('in-place editing unavailable', e); ov = null; }
  }
  if (!ov && impl.makeOverlay) { // formats saved by rebuilding the file (RTF, HWP, DOC, PPT, PDF): boxes fitted over the drawn text
    try { ov = impl.makeOverlay({ undo: () => api.undo(), redo: () => api.redo() }); panel.hidden = true; } catch (e) { console.debug('in-place editing unavailable', e); ov = null; }
  }
  // Ctrl+Z / Ctrl+Y (also Ctrl+Shift+Z) act on the whole document's edit list, so they work across sections and pages.
  panel.addEventListener('keydown', e => {
    if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); api.undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); api.redo(); }
  });
  const upperExt = (ctx.ext || '').toUpperCase();
  const api = {
    mode: ctx.mode, ext: ctx.ext,
    get open() { return !panel.hidden; },
    overlay: !!ov || htmlFrame,
    splice: (...a) => impl.splice ? impl.splice(...a) : Promise.resolve(false),
    show() { panel.hidden = false; impl.refresh(); },
    // Start editing where the user clicked. In-place when the page has a text layer; otherwise (or when the click cannot be
    // matched to a paragraph) the list editor opens, so there is never a dead end.
    begin() { if (!ov && !htmlFrame) api.show(); },
    async locate(h) {
      if (htmlFrame) return;
      if (ov) { if (await ov.locate(h)) return; panel.hidden = false; impl.refresh(); }
      return impl.locate?.(h);
    },
    hide() { api.flush(); panel.hidden = true; ov?.refresh(); },
    flush() { if (impl.commit) impl.commit(); store.flush(); },
    dirty: () => store.dirty() && store.size > 0,
    count: () => store.size, canUndo: () => store.canUndo(), canRedo: () => store.canRedo(),
    undo() { const u = store.undo(); if (u) { if (!panel.hidden || htmlFrame) impl.refresh(u); ov?.refresh(u); } }, redo() { const u = store.redo(); if (u) { if (!panel.hidden || htmlFrame) impl.refresh(u); ov?.refresh(u); } },
    revert() { store.revertAll(); if (!panel.hidden || htmlFrame) impl.refresh(); ov?.refresh(); },
    rebuildNote: impl.note || '',
    formats: () => (impl.outputExt ? [{ value: impl.outputExt, label: 'Save as ' + impl.outputExt.toUpperCase() + ' (new file)' }] : [{ value: '__same__', label: 'Save as ' + upperExt }]).concat(impl.canTxt ? [{ value: 'txt', label: 'Save as TXT (text only)' }] : []),
    async exportTo({ format, onChunk, signal, onProgress }) { api.flush(); await impl.exportTo(format === 'txt' ? 'txt' : 'same', onChunk, signal, onProgress); },
    markSaved: () => store.markSaved(),
    destroy() { ov?.destroy(); impl.destroy?.(); abort.abort(); panel.remove(); },
  };
  return api;
}
