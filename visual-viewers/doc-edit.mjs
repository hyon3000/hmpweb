// Click-to-edit: change the wording of existing text in documents, in place. Loaded on the first click or key.
// The original file is never modified; edits live in a small in-memory overlay and Save As writes a NEW file.
//  - plain text / source code / HTML / Markdown / JSON...: the file is cut into sections of 400 lines (sparse index,
//    8 bytes per section); only the section on screen is read; edited sections are kept in the overlay.
//  - Word, PowerPoint, OpenDocument, HWPX: paragraphs are read from the XML parts that hold text (limit below); Save As
//    rewrites only the changed parts and copies every other part of the package unchanged.
import { FORMATS, scan, applyEdits, firstDiff } from './doc-edit-xml.mjs?v=b8506a69';
import { readDirectory, readEntry, entryChunks, writePatched } from './doc-edit-zip.mjs?v=1b63028d';
import { sniffEncoding, encodeSource } from './code/encoding.mjs?v=43770277';
import { exportText, scanUnrepresentable } from './notepad/text-export.mjs?v=851aea74';
import { clampLine, lineOffset } from './notepad/notepad-core.mjs?v=9c7c5756';
import { isPicKey, picturesOf, pictureCount, pictureEditCount, pictureWork, pictureNoteFor, editsOf, hasEdits, textKindOf as textKindOfExt } from './doc-picture-keys.mjs?v=a9f103c9';

export const LIMITS = { part: 24 * 1024 * 1024, total: 64 * 1024 * 1024, lines: 400, singleSection: 2 * 1024 * 1024, sectionBytes: 8 * 1024 * 1024, editedSections: 500, editedChars: 64 * 1024 * 1024 };
export const ZIP_KINDS = { docx: 'docx', docm: 'docx', dotx: 'docx', dotm: 'docx', pptx: 'pptx', pptm: 'pptx', ppsx: 'pptx', ppsm: 'pptx', potx: 'pptx', potm: 'pptx', odt: 'odf', ott: 'odf', odp: 'odf', otp: 'odf', hwpx: 'hwpx' };
const ZIP_KIND_SET = { docx: 1, pptx: 1, odf: 1, hwpx: 1 };
const FRIENDLY = 'This file could not be prepared for text editing. You can still read it.';

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const s = document.createElement('style');
  s.textContent = '.hde-text{position:absolute;z-index:6;display:block;box-sizing:border-box;font:14px/1.45 ui-monospace,Menlo,Consolas,monospace;border:0;border-top:1px solid #c5ccd8;padding:8px;margin:0;resize:none;white-space:pre;overflow:auto;color:#111;background:#fff;outline:none}'
    + '.hde-text[hidden]{display:none}.hde-text[readonly]{background:#f3f3f3;color:#555}'
    + '.hmp-editbar{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;padding:5px 8px;background:#e9edf3;color:#111;font:14px system-ui,sans-serif;border-bottom:1px solid #b9c2d0}'
    + '.hmp-editbar button{font:inherit;padding:4px 10px;min-height:32px}.hmp-editbar [hidden]{display:none}.hmp-editbar button[aria-pressed=true]{background:#1a6fd6;color:#fff}'
    + '.hmp-editbar .hde-reason{color:#444;font-size:13px;flex:1 1 200px}@media (max-width:600px){.hmp-editbar button{min-height:40px}.hde-head button{min-height:40px}}';
  document.head.append(s);
}
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'style' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids); return e; };
const normText = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
const button = (text, onclick, title) => { const b = el('button', { type: 'button', textContent: text }); if (title) b.title = title; b.onclick = onclick; return b; };

// ---- shared overlay with undo / redo / revert all ------------------------------------------------------------------
export function makeStore(onChange) {
  const edits = new Map(); let undo = [], redo = [], version = 0, saved = 0;
  let pend = null, timer = 0, pendM = null;
  const apply = (key, val) => { if (val === undefined) edits.delete(key); else edits.set(key, val); version++; onChange(); };
  return {
    edits, get size() { return edits.size; },
    dirty: () => version !== saved, markSaved() { saved = version; onChange(); },
    // Typing is grouped: one Undo step per burst of keystrokes in one field.
    // Typing that changes two entries together (the words and their formatting): one Undo step for the whole burst.
    typingMulti(pairs) {
      if (pend) this.flush();
      if (pendM && pairs.some(([k]) => !pendM.has(k))) this.flush();
      if (!pendM) pendM = new Map();
      for (const [k, v] of pairs) { if (!pendM.has(k)) pendM.set(k, edits.get(k)); apply(k, v); }
      clearTimeout(timer); timer = setTimeout(() => this.flush(), 700);
    },
    typing(key, val) { if (pendM) this.flush(); if (pend && pend.key !== key) this.flush(); if (!pend) pend = { key, before: edits.get(key) }; apply(key, val); clearTimeout(timer); timer = setTimeout(() => this.flush(), 700); },
    flush() {
      clearTimeout(timer);
      if (pendM) { const m = pendM; pendM = null; const ch = [...m].map(([key, before]) => ({ key, before, after: edits.get(key) })).filter(c => JSON.stringify(c.before) !== JSON.stringify(c.after)); if (ch.length) { undo.push({ multi: ch, sz: 0 }); redo = []; onChange(); } }
      if (!pend) return; const p = pend; pend = null; this.push(p.key, p.before, edits.get(p.key)); },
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
    canUndo: () => undo.length > 0 || !!pend || !!pendM, canRedo: () => redo.length > 0,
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

// HWPX body sections in the package's own (spine) order: the one resolver in office-region/hwpx-package.mjs. A broken or
// unusual package returns null and partsFor falls back to the conventional Contents/sectionN.xml numbering.
async function hwpxParts(dir) {
  try {
    const { openHwpxPackage } = await import('./office-region/hwpx-package.mjs?v=b27fa239');
    const zip = {
      find: async paths => new Map(paths.filter(p => dir.byName.has(p)).map(p => [p, dir.byName.get(p)])),
      stream: async e => new Blob([await readEntry(dir, e.name, LIMITS.part)]).stream(),
    };
    const pkg = await openHwpxPackage(zip), out = [];
    for (const [i, s] of pkg.sections.entries()) out.push({ name: await pkg.resolve(s), title: 'Section ' + (i + 1) });
    return out.length ? out : null;
  } catch { return null; }
}

async function openPackage(file, kind, setStatus) {
  const dir = await readDirectory(file);
  const wanted = (kind === 'hwpx' && await hwpxParts(dir)) || partsFor(kind, dir.entries.map(e => e.name)).filter(p => dir.byName.has(p.name));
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

// The paragraph list used by in-place editing and by Save As (there is no separate list editor any more).
function mountParagraphs({ pkg, store }) {
  const items = [];
  pkg.parts.forEach((part, pi) => part.paras.forEach(para => items.push({ pi, para, key: pi + ':' + para.i })));
  const valueOf = it => { if (!store.edits.has(it.key)) return it.para.text; const v = store.edits.get(it.key); return typeof v === 'string' ? v : v?.gone ? '' : (v?.parts || [it.para.text]).join(' '); };
  return { refresh: () => {}, items, valueOf, locate: () => false };
}

async function zipEditor(ctx) {
  const { file, kind, setStatus, store } = ctx;
  let pkg;
  try { pkg = await openPackage(file, kind, setStatus); }
  catch (e) {
    if (e?.big) throw Object.assign(new Error('This document is too large to edit here, so it stays read-only. You can still read it all.'), { friendly: true });
    console.debug('doc-edit open failed', e); throw Object.assign(new Error(FRIENDLY), { friendly: true });
  }
  if (!pkg.parts.length) throw Object.assign(new Error('No editable text was found in this file.'), { friendly: true });
  const ui = mountParagraphs({ pkg, store });
  const textOf = () => { const lines = []; for (const it of ui.items) lines.push(ui.valueOf(it).replace(/\t/g, ' ')); return lines.join('\n') + '\n'; };
  // Character formatting (store keys 'fmt:<partIdx>:<paraIndex>' = SPANS): written by doc-edit-fmt.mjs; hwpx needs Contents/header.xml, odf reads styles.xml.
  const F = await import('./doc-edit-fmt.mjs?v=4f5cd1a6'), caps = (await import('./rebuild/common/charfmt.mjs?v=a7f94eec')).capsFor(kind), extra = {};
  let extraReady = null;
  const loadExtra = () => extraReady ||= (async () => {
    try {
      const nm = kind === 'hwpx' ? 'Contents/header.xml' : kind === 'odf' ? 'styles.xml' : null;
      if (nm && pkg.dir.byName.has(nm)) { const t = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await readEntry(pkg.dir, nm, LIMITS.part)); if (kind === 'hwpx') extra.header = t; else extra.styles = t; }
    } catch (e) { console.debug('doc-edit format extra', e); }
  })();
  loadExtra();
  const fmt = {
    kind, caps, ready: loadExtra,
    base: it => { try { return F.baseSpans(pkg.parts[it.pi].xml, pkg.parts[it.pi].cfg, it.para, extra); } catch (e) { console.debug('doc-edit base format', e); return []; } },
    fonts: () => { try { return F.fonts(FORMATS[kind], pkg.parts.map(p => p.xml), extra); } catch { return []; } },
  };
  return {
    refresh: ui.refresh, locate: ui.locate, fmt,
    overlayModel: { items: ui.items, store, partOf: it => pkg.parts[it.pi]?.name, scopeOf: (it, page) => (kind === 'pptx' ? (+/slide(\d+)\.xml$/.exec(pkg.parts[it.pi].name)?.[1] === page) : null) },
    hint: 'Click in any text and type. Layout and pictures stay as they are; the preview shows the original until you save.',
    async exportTo(format, onChunk, signal, onProgress) {
      if (format === 'txt') { await onChunk(new Blob([textOf()], { type: 'text/plain' })); return; }
      const rep = new Map(), enc = new TextEncoder();
      await loadExtra(); let ex = { ...extra };
      pkg.parts.forEach((part, pi) => {
        const m = new Map(), f = new Map();
        for (const para of part.paras) { const k = pi + ':' + para.i; if (store.edits.has(k)) m.set(para.i, store.edits.get(k)); const sp = store.edits.get('fmt:' + k); if (sp?.length) f.set(para.i, sp); }
        if (f.size) { const r = F.applyFormats(part.xml, part.cfg, m, f, ex); ex = r.extra || ex; if (r.xml !== part.xml) rep.set(part.name, enc.encode(r.xml)); }
        else if (m.size) { const out = applyEdits(part.xml, part.cfg, m, part.paras); if (out !== part.xml) rep.set(part.name, enc.encode(out)); }
      });
      if (ex.header && ex.header !== extra.header) rep.set('Contents/header.xml', enc.encode(ex.header));
      const pics = picturesOf(store), edits = editsOf(store);  // pictures go into the same parts, after this save's text edits (doc-picture-xml.mjs)
      if (pics.length || hasEdits(edits)) await (await import('./doc-picture.mjs?v=6670fd3a')).zipAddPictures(kind, rep, name => readEntry(pkg.dir, name, LIMITS.part), pics, { parts: pkg.parts.map(p => p.name), names: pkg.dir.entries.map(e => e.name), edits, chunks: name => entryChunks(pkg.dir, name) });
      await writePatched(pkg.dir, rep, onChunk, signal);
      onProgress?.(100);
    },
    canTxt: true,
  };
}

// ---- plain text / code ----------------------------------------------------------------------------------------------
async function buildIndex(file, enc, onProgress, signal) {
  const unit = enc.encoding.startsWith('utf-16') ? 2 : 1, be = enc.encoding === 'utf-16be', L = file.size <= LIMITS.singleSection ? Infinity : LIMITS.lines; // a small file is ONE section (Select All, Ctrl+End, Go To behave like Notepad)
  const offs = [enc.bom]; let lines = 0, pos = 0, sawCRLF = null, brk = 10;
  // Read in 1 MiB slices one after another (not a stream) so at most one slice is alive at a time.
  for (let at = 0; at < file.size; ) {
    signal?.throwIfAborted();
    const v = new Uint8Array(await file.slice(at, Math.min(file.size, at + (1 << 20))).arrayBuffer()); at += v.length;
    if (!v.length) break;
    let i = 0;
    if (pos === 0 && v.indexOf(10) < 0 && v.indexOf(13) >= 0) brk = 13; // old Mac files: CR alone ends a line
    if (sawCRLF === null) { const k = v.indexOf(10); if (k >= 0) sawCRLF = unit === 1 ? v[k - 1] === 13 : false; }
    while ((i = v.indexOf(brk, i)) >= 0) {
      const g = pos + i; i++;
      if (unit === 2 && (be ? !(g & 1) : (g & 1))) continue;
      lines++;
      if (lines % L === 0) offs.push(g + (unit === 2 && !be ? 2 : 1));
    }
    pos += v.length;
    onProgress?.(Math.round(pos / Math.max(1, file.size) * 100));
  }
  if (offs.length > 1 && offs.at(-1) >= file.size) offs.pop();
  return { offs, lines: lines + (pos > (offs.at(-1) ?? 0) ? 0 : 0), crlf: !!sawCRLF, cr: brk === 13, L };
}

async function textEditor(ctx) {
  const { file, setStatus, store } = ctx, attach = !!ctx.attach, host = ctx.container;
  setStatus?.('Preparing…');
  const enc = sniffEncoding(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), ctx.sourceEncoding || 'auto'); // sourceEncoding: File > Reopen with encoding
  const idx = await buildIndex(file, enc, p => setStatus?.('Preparing… ' + p + '%'), ctx.signal);
  const { offs } = idx, n = offs.length, end = k => k + 1 < n ? offs[k + 1] : file.size;
  const fileEol = idx.crlf ? '\r\n' : idx.cr ? '\r' : idx.lines ? '\n' : '\r\n', L = idx.L, origEol = idx.crlf ? 'crlf' : idx.cr ? 'cr' : idx.lines ? 'lf' : 'crlf'; // no line break yet: new lines are Windows (CRLF), as in Notepad
  const dec = new TextDecoder(enc.encoding, { fatal: !ctx.sourceEncoding, ignoreBOM: true }); // a chosen encoding shows every byte (wrong ones as ?), never refuses a section
  let cur = 0, ta = null, tracking = null;
  const ro = attach && typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  ro?.observe(host);
  // The typing surface sits exactly over the text area of the viewer (not over its toolbar), so you edit where you read.
  const surfaceEl = () => host.querySelector('[data-hmp-edit-surface]') || host;
  function fit() {
    if (!attach || !ta) return;
    const c = host.getBoundingClientRect(), r = surfaceEl().getBoundingClientRect();
    ta.style.left = (r.left - c.left + host.scrollLeft) + 'px'; ta.style.top = (r.top - c.top + host.scrollTop) + 'px';
    ta.style.width = r.width + 'px'; ta.style.height = r.height + 'px';
  }
  const backdropOf = t => { const b = t?.previousElementSibling; return b?.dataset?.hlBackdrop ? b : null; }; // the coloured text behind a code section
  const hideSurface = () => { commit(); store.flush(); if (ta) { ta.hidden = true; const b = backdropOf(ta); if (b) b.style.display = 'none'; } };
  const onBar = e => { if (ta && !ta.hidden && e.target !== ta && !e.target.closest?.('.hde-chip,.hde-toast') && e.target.closest?.('button,select,input,[role=slider]')) hideSurface(); };
  if (attach) host.addEventListener('pointerdown', onBar, true);
  async function load(k) {
    const size = end(k) - offs[k];
    if (size > LIMITS.sectionBytes) return { locked: 'This part has very long lines and cannot be edited here.' };
    try {
      const bytes = new Uint8Array(await file.slice(offs[k], end(k)).arrayBuffer());
      const text = dec.decode(bytes);
      const endsNl = /[\r\n]$/.test(text);
      const eol = /\r\n/.test(text) ? '\r\n' : /\n/.test(text) ? '\n' : /\r/.test(text) ? '\r' : fileEol;
      let disp = text.replace(/\r\n?/g, '\n'); if (endsNl && k < n - 1) disp = disp.slice(0, -1); // the last break of the file stays visible, so Ctrl+End lands on the empty last line like in Notepad
      if (endsNl && k === n - 1) return { disp, endsNl: false, eol };
      return { disp, endsNl, eol };
    } catch { return { locked: 'This part contains data that cannot be shown as text, so it cannot be edited.' }; }
  }
  function commit() {
    if (!tracking || !ta) return;
    const { k, sec } = tracking, v = ta.value;
    const had = store.edits.get(k), endsNl = had ? had.endsNl : sec.endsNl; // a joined section (closing line break consumed by a cross-border replace) stays joined
    if (v === sec.disp && endsNl === sec.endsNl) { if (had) store.typing(k, undefined); }
    else if (had && had.text === v && had.endsNl === endsNl) return; // nothing new since the last commit: no empty Undo step
    else {
      if (!had && store.edits.size >= LIMITS.editedSections) { ctx.toast?.('You have changed a lot of sections. Save them first, then continue in the new file.'); ta.value = sec.disp; return; }
      store.typing(k, { text: v, endsNl, eol: sec.eol });
    }
  }
  let token = 0;
  async function show(k) {
    commit(); store.flush();
    k = Math.min(n - 1, Math.max(0, k)); const my = ++token; cur = k;
    const had = store.edits.get(k), sec = await load(k);
    if (my !== token) return;
    if (sec.locked) ctx.toast?.(sec.locked);
    if (ta) { backdropOf(ta)?.remove(); ta.remove(); }
    ta = el('textarea', { className: 'hde-text', spellcheck: false, wrap: 'off' });
    ta.setAttribute('aria-label', 'Text, section ' + (k + 1));
    if (sec.locked) { ta.readOnly = true; ta.value = ''; tracking = null; }
    else {
      ta.value = had ? had.text : sec.disp;
      tracking = { k, sec };
      ta.oninput = () => commit();
    }
    if (attach) {
      host.append(ta); fit();
      const mine = ta;
      // Sections of 400 lines follow the reader invisibly: scrolling or arrow keys past either end load the neighbour.
      const edge = dir => { if (my !== token || mine !== ta || (dir > 0 ? cur >= n - 1 : cur <= 0)) return false; show(cur + dir).then(() => { if (ta) { ta.scrollTop = dir > 0 ? 0 : ta.scrollHeight; } }); return true; };
      ta.addEventListener('wheel', e => { if (e.deltaY > 0 && ta.scrollTop + ta.clientHeight >= ta.scrollHeight - 2) { if (edge(1)) e.preventDefault(); } else if (e.deltaY < 0 && ta.scrollTop <= 0) { if (edge(-1)) e.preventDefault(); } }, { passive: false });
      ta.addEventListener('keydown', e => {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || ta.readOnly) return;
        const v = ta.value, c = ta.selectionStart;
        if ((e.key === 'ArrowDown' || e.key === 'PageDown') && v.indexOf('\n', c) < 0 && ta.selectionEnd === c) { if (edge(1)) { e.preventDefault(); caretTo(0); } }
        else if ((e.key === 'ArrowUp' || e.key === 'PageUp') && v.lastIndexOf('\n', c - 1) < 0 && ta.selectionEnd === c) { if (edge(-1)) { e.preventDefault(); show(cur).then(() => caretTo(ta.value.length)); } }
      });
      ta.addEventListener('keydown', e => {
        if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) { e.preventDefault(); ctx.undo?.(); } else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); ctx.redo?.(); }
        // Ctrl+Home / Ctrl+End go to the start / end of the whole document (a big file is shown in sections).
        else if (!e.shiftKey && key === 'end' && cur < n - 1) { e.preventDefault(); show(n - 1).then(() => caretTo(ta.value.length)); }
        else if (!e.shiftKey && key === 'home' && cur > 0) { e.preventDefault(); show(0).then(() => caretTo(0)); }
      });
    }
  }
  if (!attach) await show(0);
  function caretTo(c, selLen = 0, yOff) {
    if (!ta || ta.readOnly) return; ta.hidden = false; fit(); ta.dispatchEvent(new Event('scroll')); ta.focus({ preventScroll: true });
    c = Math.min(ta.value.length, Math.max(0, c));
    try { ta.setSelectionRange(c, Math.min(ta.value.length, c + selLen)); } catch {}
    const ln = ta.value.slice(0, c).split('\n').length - 1, lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    ta.scrollTop = Math.max(0, ln * lh - (yOff != null ? Math.min(yOff, ta.clientHeight - lh) : ta.clientHeight / 2));
  }
  // hint: { line (0-based original line, when the preview knows it), block, snippet, offset, sel, ratio }
  async function locate(h = {}) {
    const lines = L; let k = cur, inSec = -1;
    if (Number.isFinite(h.line) && h.line >= 0) { k = Math.floor(h.line / lines); inSec = h.line - (k ? k * lines : 0); }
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
    caretTo(c, sl, h.y != null && attach ? h.y - surfaceEl().getBoundingClientRect().top : undefined);
  }
  ctx.setTitleNote?.(`${enc.encoding.toUpperCase()}${enc.bom ? ' with BOM' : ''} · ${n.toLocaleString('en-US')} sections`);
  // The edited section is merged line by line with the original text: lines before and after the change keep their exact
  // original text and line ending (even in files with mixed endings); only the changed lines use the section's line ending.
  const toks = raw => { const out = []; let i = 0; while (i < raw.length) { let j = i; while (j < raw.length && raw[j] !== '\n' && raw[j] !== '\r') j++; let e = ''; if (j < raw.length) e = raw[j] === '\r' && raw[j + 1] === '\n' ? '\r\n' : raw[j]; out.push({ t: raw.slice(i, j), e }); i = j + e.length; } return out; };
  const mergeEdit = (e, orig) => {
    let t;
    const O = toks(orig ?? ''), L = e.text.split('\n'), N = L.map((x, i) => ({ t: x, e: i < L.length - 1 || e.endsNl ? e.eol : '' }));
    if (orig == null || (e.text === '' && !e.endsNl)) { t = e.text.replace(/\n/g, e.eol); if (e.endsNl) t += e.eol; }
    else {
      const same = (a, b) => a.t === b.t && (a.e === '') === (b.e === '');
      let a = 0; while (a < O.length && a < N.length && same(O[a], N[a])) a++;
      let b = 0; while (b < O.length - a && b < N.length - a && same(O[O.length - 1 - b], N[N.length - 1 - b])) b++; const b0 = b;
      t = O.slice(0, a).map(x => x.t + x.e).join('') + N.slice(a, N.length - b).map((x, i) => x.t + (x.e && a + i < O.length - b0 && O[a + i].e ? O[a + i].e : x.e)).join('') + O.slice(O.length - b).map(x => x.t + x.e).join('');
    }
    return t;
  };
  const encodeEdit = (e, orig) => {
      try { return encodeSource(mergeEdit(e, orig), enc.encoding); } catch { throw Object.assign(new Error("A character you typed can't be saved in this file's text encoding. Please remove it and try again."), { friendly: true }); }
  };
  // Notepad-style access (visual-viewers/notepad/*): sections as text, line numbers, and how Save As writes the file.
  const saveOpts = { encoding: enc.encoding, bom: !!enc.bom, eol: origEol, eolSet: false };
  const sectionRead = async k => { const e = store.edits.get(k); if (e) return e.text; const sec = await load(k); return sec.locked ? '' : sec.disp; };
  const needsTranscode = () => saveOpts.encoding !== enc.encoding || saveOpts.bom !== !!enc.bom || saveOpts.eolSet;
  const exportArgs = () => ({ file, offs, end, src: enc, getEdit: k => store.edits.get(k), merge: mergeEdit });
  const nav = {
    sections: n, linesPerSection: L, totalLines: idx.lines + 1, origEol, saveOpts, sourceEncoding: enc,
    get cur() { return cur; }, get textarea() { return ta && !ta.hidden && ta.isConnected && !ta.readOnly ? ta : null; },
    sync() { commit(); store.flush(); }, // make the text on screen count as an edit before reading other sections
    read: async k => sectionRead(k),
    joined: k => { const e = store.edits.get(k); return !!e && !e.endsNl && k < n - 1; }, // closing line break consumed by a cross-border replace: glued to the next section
    show: async k => { await show(k); return ta; }, caretTo,
    // Replace the text of several sections as ONE undo step. Returns false when too many sections would be edited.
    async writeMany(items) {
      commit(); store.flush(); const changes = [];
      for (const [k, text, keepBreak] of items) { // keepBreak === false: the section's closing line break is gone (a match joined it to the next section)
        const sec = await load(k); if (sec.locked) continue;
        const endsNl = keepBreak === false ? false : sec.endsNl, had = store.edits.get(k), now = text === sec.disp && endsNl === sec.endsNl ? undefined : { text, endsNl, eol: sec.eol };
        if (had === now || (had && now && had.text === now.text && had.endsNl === now.endsNl)) continue;
        changes.push({ key: k, before: had, after: now });
      }
      const fresh = changes.filter(c => c.before === undefined && c.after !== undefined).length;
      if (store.edits.size + fresh > LIMITS.editedSections) return false;
      if (changes.length) { store.group(changes); tracking = null; await show(cur); ctx.container?.hmpHtmlRefreshed?.(cur, undefined, ta?.value); }
      return true;
    },
    maxNewSections: () => Math.max(0, LIMITS.editedSections - store.size),
    async gotoLine(line) {
      const target = clampLine(line, nav.totalLines), k = Math.min(n - 1, Math.floor((target - 1) / L));
      if (k !== cur || !ta) await show(k);
      if (!ta || ta.readOnly) return target;
      caretTo(lineOffset(ta.value, target - (k ? k * L : 0)).offset); return target;
    },
    optsDirty: false,
    setSaveOptions(o) { this.optsDirty = true; ctx.onChange?.(); if ('encoding' in o) saveOpts.encoding = o.encoding; if ('bom' in o) saveOpts.bom = !!o.bom; if ('eol' in o) { saveOpts.eol = o.eol; saveOpts.eolSet = true; } },
    needsTranscode,
    checkEncoding: (encoding, onProgress) => { commit(); store.flush(); return scanUnrepresentable(exportArgs(), { encoding }, onProgress); },
    // Unsaved changes survive a reload: the edited sections as plain data (the caller bounds the size).
    dump: () => { commit(); store.flush(); return [...store.edits].filter(([k]) => typeof k === 'number').map(([k, v]) => [k, v.text, v.endsNl, v.eol]); },
    async restore(list) { const ch = list.filter(x => Number.isInteger(x[0]) && x[0] >= 0 && x[0] < n && typeof x[1] === 'string').map(x => ({ key: x[0], before: store.edits.get(x[0]), after: { text: x[1], endsNl: !!x[2], eol: x[3] || fileEol } })); if (ch.length) { store.group(ch); tracking = null; await show(cur); } return ch.length; },
  };
  return {
    commit, locate, nav,
    get open() { return !!ta && !ta.hidden && ta.isConnected; },
    destroy() { ro?.disconnect(); host.removeEventListener('pointerdown', onBar, true); if (ta) { backdropOf(ta)?.remove(); ta.remove(); } },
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
      const k = Math.floor(line / L);
      if (k !== cur || !ta) await show(k);
      if (!ta || ta.readOnly) return false;
      const v = ta.value; let p = 0;
      for (let i = 0; i < line - (k ? k * L : 0); i++) { const j = v.indexOf('\n', p); if (j < 0) return false; p = j + 1; }
      const at = p + col; if (col < 0 || at + delLen > v.length) return false;
      ta.setRangeText(ins, at, at + delLen, 'preserve'); commit(); return true;
    },
    hint: 'Click in the text and type. Use Save As when you are done; the original file is never changed. Edited sections keep this file\'s line endings.',
    async exportTo(format, onChunk, signal, onProgress) {
      commit();
      if (needsTranscode()) { // another encoding, byte-order mark or line ending: rewrite the whole text section by section
        const bad = await scanUnrepresentable({ ...exportArgs(), signal }, saveOpts, p => onProgress?.(Math.round(p / 3)));
        if (bad.chars.length) throw Object.assign(new Error('Some characters (' + bad.chars.slice(0, 6).join(' ') + ') cannot be saved in this encoding. Choose UTF-8 instead.'), { friendly: true, hmpFriendly: true, chars: bad.chars });
        await exportText({ ...exportArgs(), signal }, { ...saveOpts, eol: saveOpts.eolSet ? saveOpts.eol : null }, onChunk, p => onProgress?.(33 + Math.round(p * .67))); return;
      }
      let run = 0;
      const ks = [...store.edits.keys()].filter(k => typeof k === 'number').sort((a, b) => a - b);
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

// ---- pictures ---------------------------------------------------------------------------------------------------------
// Formats with no text editing today (drawings, flat ODF, ...) or whose text editor cannot open the file: a picture-only editor. It has
// no text boxes; the pictures (store keys 'pic:<n>', see doc-picture.mjs) are written by the writer of the file type at Save As.
// ctx.kind: 'odg' | 'docx' | 'pptx' | 'odf' | 'hwpx' (zip packages) | 'flatodf' | 'pdf' | 'dvi'
const pdfPw = c => { try { for (const f of c?.querySelectorAll('iframe') || []) { const p = f.contentWindow?.__hmpPdfPw; if (p) return p; } } catch {} return ''; }; // the password typed when the PDF was opened (in memory, kept by the reader's window)
async function pictureOnlyEditor(ctx) {
  const { file, kind, store } = ctx, friendly = m => Object.assign(new Error(m), { friendly: true, hmpFriendly: true });
  const pdf = kind === 'pdf', dvi = kind === 'dvi', tex = kind === 'tex';
  // What the saved file is, when it is not the same type as the original (shown in the Save As dialog before saving).
  let note = '';
  if (dvi) note = (await import('./rebuild/pdf/pdf-pictures.mjs?v=91b5e94b')).DVI_NOTE;
  else if (tex) note = await (await import('./doc-picture.mjs?v=6670fd3a')).textPictureExt('tex', 'note');
  return {
    hint: 'Drag a picture file onto the page to add it. Save As writes a new file; the original is not changed.',
    outputExt: pdf || dvi ? 'pdf' : tex ? 'zip' : undefined, canTxt: false, pictureOnly: true, note,
    async exportTo(format, onChunk, signal, onProgress) {
      const pics = picturesOf(store), edits = editsOf(store); if (!pics.length && !hasEdits(edits)) throw friendly('There is nothing to save yet. Add or change a picture first, then save.');
      const P = await import('./doc-picture.mjs?v=6670fd3a'); onProgress?.(10);
      if (pdf) { const r = await P.pdfWithPictures(file, pics, { edits, ...(pdfPw(ctx.container) ? { password: pdfPw(ctx.container) } : {}) }); await onChunk(r.blob); if (r.note) ctx.toast?.(r.note); }
      else if (kind === 'flatodf') {
        if (file.size > LIMITS.part) throw friendly('This document is too large to add pictures to here.');
        const out = await P.flatOdfAddPictures(await file.text(), pics, { edits }); await onChunk(new Blob([out], { type: 'application/xml' }));
      } else if (tex) { // the LaTeX source goes through the text writer
        if (file.size > P.LIMITS.textBytes) throw friendly('This file is too large to add pictures to here. Pictures can be added to text files under 8 MB.');
        const text = await file.text(), r = await P.textWithPictures('tex', text, P.remapLines(text, pics), { name: file.name, encoding: 'utf-8', edits });
        await onChunk(r.blob); if (r.note) ctx.toast?.(r.note);
      } else if (dvi) { // pages are drawn by the DVI viewer's own renderer, then written as a PDF with the pictures on top
        if (file.size > P.LIMITS.textBytes * 4) throw friendly('This file is too large to add pictures to here.');
        const D = await import('./tex/dvi-view.mjs?v=9b3e02b5'), src = await D.openDvi(file);
        try { const r = await P.dviAsPdf(src, pics); await onChunk(r.blob); if (r.note) ctx.toast?.(r.note); } finally { src.close?.(); }
      } else {
        let dir; try { dir = await readDirectory(file); } catch { throw friendly('This file could not be prepared for saving. You can still read it.'); }
        const rep = new Map(); await P.zipAddPictures(kind, rep, name => readEntry(dir, name, LIMITS.part), pics, { names: dir.entries.map(e => e.name), edits, chunks: name => entryChunks(dir, name) });
        await writePatched(dir, rep, onChunk, signal);
      }
      onProgress?.(100);
    },
  };
}
// Text family (txt, html, md, tex): the whole edited text goes to saveTextWithPictures (rebuild/text/text-pictures.mjs). `inner` writes
// the file with its text edits as it always did; `limit` keeps this to documents of a sane size.
async function exportTextWithPictures({ inner, store, file, kind, encoding, signal, onChunk, onProgress, toast }) {
  const P = await import('./doc-picture.mjs?v=6670fd3a'), pics = picturesOf(store), edits = editsOf(store);
  if (file.size > P.LIMITS.textBytes) throw Object.assign(new Error('This file is too large to add pictures to here. Pictures can be added to text files under 8 MB.'), { friendly: true, hmpFriendly: true });
  const parts = []; await inner('same', c => { parts.push(c); }, signal, p => onProgress?.(Math.round(p * 0.6)));
  const decoded = /^utf-?16/i.test(encoding) ? new TextDecoder(encoding).decode(await new Blob(parts).arrayBuffer()) : await new Blob(parts).text();
  signal?.throwIfAborted();
  const r = await P.textWithPictures(kind, decoded, P.remapLines(decoded, pics), { name: file.name, encoding, edits });
  await onChunk(r.blob); if (r.note) toast?.(r.note); onProgress?.(100);
}

// Markdown's own editor (md-edit.mjs) returns its api directly: give it the same picture hooks as the other editors.
function withPictures(api, store, ctx, { textKind, encoding }) {
  for (const name of ['undo', 'redo', 'revert']) { const f = api[name]; api[name] = (...a) => { const r = f.apply(api, a); api.pics?.refresh(); return r; }; }
  const exp = api.exportTo, fmts = api.formats;
  Object.assign(api, { store, pictureCount: () => pictureCount(store), pictureEditCount: () => pictureEditCount(store), pics: null, textKind, pictureOnly: false, paraAt: async () => null });
  api.formats = () => (pictureWork(store) && api.pictureExt ? [{ value: api.pictureExt, label: 'Save as ' + api.pictureExt.toUpperCase() + ' (with pictures)' }] : null) ?? fmts();
  api.exportTo = async ({ format, onChunk, signal, onProgress }) => {
    if (format !== 'txt' && pictureWork(store)) return exportTextWithPictures({ inner: (f, c, sg, pr) => exp.call(api, { format: f, onChunk: c, signal: sg, onProgress: pr }), store, file: ctx.file, kind: textKind, encoding, signal, onChunk, onProgress, toast: ctx.toast });
    return exp.call(api, { format, onChunk, signal, onProgress });
  };
  Object.defineProperty(api, 'rebuildNote', { get() { const n = pictureWork(store); return n ? (api.pictureNote ? api.pictureNote + ' ' : '') + pictureNoteFor(store) : ''; } });
  return api;
}

// ---- entry ---------------------------------------------------------------------------------------------------------
// ctx: { file, mode: 'text' | 'docx' | 'pptx' | 'odf' | 'hwpx', ext, container, bar, status(text), onChange() }
export async function startEditing(ctx) {
  { const { recall } = await import('./password/unlocked.mjs?v=07e223bd'); const plain = recall(ctx.file); if (plain) ctx = { ...ctx, file: plain }; } // a password-protected file the user already unlocked: edit its plain copy
  // Markdown shown as a rendered page: edit right in the page (md-edit.mjs); other cases use the text editor below.
  if (ctx.mode === 'md') {
    try {
      let st = null; const a = await (await import('./md-edit.mjs?v=979e0fd0')).startMdEditing(ctx, cb => (st = makeStore(cb)));
      return withPictures(a, st, ctx, { textKind: 'md', encoding: 'utf-8', refresh: () => {} });
    } catch (e) { if (!e?.fallback) throw e; ctx = { ...ctx, mode: 'text' }; }
  }
  if (ctx.mode === 'sheet') return (await import('./sheet-picture-edit.mjs?v=7971b25e')).startSheetPictures(ctx, makeStore(() => ctx.onChange?.()));
  css();
  if (getComputedStyle(ctx.container).position === 'static') ctx.container.style.position = 'relative';
  const store = makeStore(() => ctx.onChange?.());
  const abort = new AbortController();
  let bar = null; // the shared formatting toolbar (doc-format-bar.mjs)
  const htmlFrame = ctx.mode === 'text' && /^x?html?$/i.test(ctx.ext || '') && !!ctx.container.querySelector('iframe');
  let impl;
  // declared outside the try: the picture-only fallback in the catch below needs it too
  const base = { ...ctx, store, signal: abort.signal, fmtRefresh: () => bar?.refresh(), setStatus: t => ctx.status?.(t), mountParagraphs, attach: ctx.mode === 'text' && !htmlFrame, undo: () => api.undo(), redo: () => api.redo() };
  try {
    impl = ctx.mode === 'pics' ? await pictureOnlyEditor({ ...base, kind: ctx.kind }) : ctx.mode === 'text' ? await textEditor(base) : ctx.mode === 'rebuild' ? await (await import('./doc-rebuild-edit.mjs?v=889d54e2')).rebuildEditor({ ...base, kind: ctx.kind }) : await zipEditor({ ...base, kind: ctx.mode });
  } catch (e) {
    // A picture was dropped but the text of this file cannot be edited (too large, no text parts, not editable): pictures still work.
    const picKind = ctx.mode === 'rebuild' ? (ctx.kind === 'pdf' ? 'pdf' : null) : ctx.mode in ZIP_KIND_SET ? ctx.mode : null;
    if (ctx.picturesFallback && picKind) { try { impl = await pictureOnlyEditor({ ...base, kind: picKind }); impl.fallbackNote = e?.friendly ? e.message : ''; } catch { impl = null; } }
    if (!impl) { abort.abort(); throw e; }
  }
  // Editing is always in place: pages drawn as canvas + text layer get boxes over the drawn paragraphs (doc-overlay.mjs),
  // rebuilt formats fit boxes over the drawn text, web pages are edited inside their own frame, plain text / code use a
  // typing surface laid exactly over the viewer's text. There is no separate list or section editor.
  if (impl.overlayModel && impl.fmt) impl.overlayModel.fmt = impl.fmt; // the overlays read the file's own formatting from it
  let ov = null; const wantOv = () => !!impl.overlayModel && !!ctx.container.querySelector('[data-hmp-page]');
  if (wantOv()) {
    try {
      ov = (await import('./doc-overlay.mjs?v=503cc8c2')).attachOverlay({ container: ctx.container, model: impl.overlayModel, ui: { toast: t => ctx.toast?.(t), undo: () => api.undo(), redo: () => api.redo(), onEdit: () => ctx.onChange?.() } });
    } catch (e) { console.debug('in-place editing unavailable', e); ov = null; }
  }
  if (!ov && impl.overlayModel && ctx.container.querySelector('[data-hmp-html-doc]')) { // Word pages drawn as HTML: edit the paragraph where it is drawn
    try { ov = (await import('./doc-html-overlay.mjs?v=0e8db1e0')).attachHtmlOverlay({ container: ctx.container, model: impl.overlayModel, ui: { toast: t => ctx.toast?.(t), onEdit: () => ctx.onChange?.() } }); }
    catch (e) { console.debug('in-place editing unavailable', e); ov = null; }
  }
  if (!ov && impl.makeOverlay) { // formats saved by rebuilding the file (RTF, HWP, DOC, PPT, PDF): boxes fitted over the drawn text
    try { ov = impl.makeOverlay({ undo: () => api.undo(), redo: () => api.redo() }); } catch (e) { console.debug('in-place editing unavailable', e); ov = null; }
  }
  // Character formatting: one toolbar for every overlay that has a formatting adapter and a format that can store it.
  if (ov?.fmt && impl.fmt) {
    const hintText = 'Select words, then use the buttons. Ctrl+B, Ctrl+I and Ctrl+U also work.';
    try {
      const m = await import('./doc-format-bar.mjs?v=9685bcc7');
      bar = m.createFormatBar({ container: ctx.container, caps: impl.fmt.caps, fonts: () => impl.fmt.fonts?.() || [], onApply: d => ov.fmt.apply(d), getState: () => ov.fmt.state(), hint: hintText });
    } catch (e) { console.debug('formatting bar unavailable', e); bar = null; }
    if (impl.hint) impl.hint += ' Select text to change its bold, size or colour.';
  }
  const textSurface = ctx.mode === 'text' && !htmlFrame;
  const textKind = ctx.mode === 'text' ? textKindOfExt(ctx.ext) : null; // txt / html / tex files carry pictures through the text writer
  const upperExt = (ctx.ext || '').toUpperCase();
  const api = {
    mode: ctx.mode, ext: ctx.ext, nav: impl.nav || null,
    get open() { return !!impl.open; },
    overlay: true,
    splice: (...a) => impl.splice ? impl.splice(...a) : Promise.resolve(false),
    // Nothing to open: the first click or key puts the caret where you clicked (see locate).
    begin() {},
    // Start editing where the user clicked. A click that hits no paragraph exactly goes to the nearest one; if there is no text
    // there at all, a small hint says so (never a dead end, never a separate editor).
    async locate(h) {
      if (impl.pictureOnly) { ctx.toast?.(impl.fallbackNote || 'Text cannot be changed in this file, but you can add pictures.'); return; }
      if (htmlFrame) return;
      if (ov) { if (await ov.locate(h)) return; ctx.toast?.('Click on text to edit it'); return; }
      if (textSurface) return impl.locate?.(h);
      ctx.toast?.('Click on text to edit it');
    },
    flush() { if (impl.commit) impl.commit(); store.flush(); },
    dirty: () => (store.dirty() && store.size > 0) || !!impl.nav?.optsDirty,
    count: () => store.size, canUndo: () => store.canUndo(), canRedo: () => store.canRedo(),
    undo() { const u = store.undo(); if (u) { if (textSurface || htmlFrame) impl.refresh(u); ov?.refresh(u); api.pics?.refresh(); } }, redo() { const u = store.redo(); if (u) { if (textSurface || htmlFrame) impl.refresh(u); ov?.refresh(u); api.pics?.refresh(); } },
    revert() { store.revertAll(); if (textSurface || htmlFrame) impl.refresh(); ov?.refresh(); api.pics?.refresh(); },
    // Pictures (doc-picture.mjs): the store holds them as 'pic:<n>'; the views ask the editors for the paragraph nearest to a point.
    store, pictureCount: () => pictureCount(store), pictureEditCount: () => pictureEditCount(store), pics: null, textKind: textKind || null, pictureOnly: !!impl.pictureOnly,
    paraAt: h => (ov?.paraAt ? ov.paraAt(h) : Promise.resolve(null)),
    get rebuildNote() { const n = pictureWork(store), base = [impl.note, n && api.pictureNote].filter(Boolean).join(' '); return n ? (base ? base + ' ' : '') + pictureNoteFor(store) : base; },
    formats: () => (textKind && pictureWork(store) && api.pictureExt ? [{ value: api.pictureExt, label: 'Save as ' + api.pictureExt.toUpperCase() + ' (with pictures)' }] : null) ?? impl.formats?.() ?? (impl.outputExt ? [{ value: impl.outputExt, label: 'Save as ' + impl.outputExt.toUpperCase() + ' (new file)' }] : [{ value: '__same__', label: 'Save as ' + upperExt }]).concat(impl.canTxt ? [{ value: 'txt', label: 'Save as TXT (text only)' }] : []),
    async exportTo({ format, onChunk, signal, onProgress }) {
      api.flush(); const fmtArg = format === 'txt' || format === 'hwp' ? format : 'same';
      if (textKind && fmtArg === 'same' && pictureWork(store)) return exportTextWithPictures({ inner: (f, c, sg, pr) => impl.exportTo(f, c, sg, pr), store, file: ctx.file, kind: textKind, encoding: impl.nav?.sourceEncoding?.encoding || 'utf-8', signal, onChunk, onProgress, toast: ctx.toast });
      await impl.exportTo(fmtArg, onChunk, signal, onProgress);
    },
    markSaved: () => { store.markSaved(); if (impl.nav) impl.nav.optsDirty = false; },
    destroy() { bar?.destroy(); ov?.destroy(); impl.destroy?.(); abort.abort(); },
  };
  return api;
}
