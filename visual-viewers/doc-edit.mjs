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
const button = (text, onclick, title) => { const b = el('button', { type: 'button', textContent: text }); if (title) b.title = title; b.onclick = onclick; return b; };

// ---- shared overlay with undo / redo / revert all ------------------------------------------------------------------
function makeStore(onChange) {
  const edits = new Map(); let undo = [], redo = [], version = 0, saved = 0;
  let pend = null, timer = 0;
  const apply = (key, val) => { if (val === undefined) edits.delete(key); else edits.set(key, val); version++; onChange(); };
  return {
    edits, get size() { return edits.size; },
    dirty: () => version !== saved, markSaved() { saved = version; onChange(); },
    // Typing is grouped: one Undo step per burst of keystrokes in one field.
    typing(key, val) { if (pend && pend.key !== key) this.flush(); if (!pend) pend = { key, before: edits.get(key) }; apply(key, val); clearTimeout(timer); timer = setTimeout(() => this.flush(), 700); },
    flush() { clearTimeout(timer); if (!pend) return; const p = pend; pend = null; this.push(p.key, p.before, edits.get(p.key)); },
    push(key, before, after) { if (before === after) return; undo.push({ key, before, after }); if (undo.length > 500) undo.shift(); redo = []; onChange(); },
    undo() { this.flush(); const u = undo.pop(); if (!u) return null; redo.push(u); if (u.all) { edits.clear(); for (const [k, v] of u.before) edits.set(k, v); version++; onChange(); } else apply(u.key, u.before); return u; },
    redo() { this.flush(); const u = redo.pop(); if (!u) return null; undo.push(u); if (u.all) { edits.clear(); for (const [k, v] of u.after) edits.set(k, v); version++; onChange(); } else apply(u.key, u.after); return u; },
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
  const valueOf = it => store.edits.has(it.key) ? store.edits.get(it.key) : it.para.text;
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
  return { refresh: () => render(true), items, valueOf };
}

async function zipEditor(ctx) {
  const { file, kind, setStatus, panel, head, body, store } = ctx;
  let pkg;
  try { pkg = await openPackage(file, kind, setStatus); }
  catch (e) {
    if (e?.big) throw Object.assign(new Error('This document is too large for text editing here. You can still read it.'), { friendly: true });
    console.debug('doc-edit open failed', e); throw Object.assign(new Error(FRIENDLY), { friendly: true });
  }
  if (!pkg.parts.length) throw Object.assign(new Error('No editable text was found in this file.'), { friendly: true });
  const ui = mountParagraphs({ panel, head, body, pkg, store });
  const textOf = () => { const lines = []; for (const it of ui.items) lines.push(ui.valueOf(it).replace(/\t/g, ' ')); return lines.join('\n') + '\n'; };
  return {
    refresh: ui.refresh,
    hint: 'Change the wording of existing text. Layout and pictures stay as they are. The preview shows the original until you save.',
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
  const reader = file.stream().getReader();
  for (;;) {
    signal?.throwIfAborted();
    const { value: v, done } = await reader.read();
    if (done) break;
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
  ctx.setTitleNote?.(`${enc.encoding.toUpperCase()}${enc.bom ? ' with BOM' : ''} · ${n.toLocaleString('en-US')} sections`);
  const encodeEdit = e => {
    let t = e.text.replace(/\n/g, e.eol); if (e.endsNl) t += e.eol;
    try { return encodeSource(t, enc.encoding); } catch { throw Object.assign(new Error("A character you typed can't be saved in this file's text encoding. Please remove it and try again."), { friendly: true }); }
  };
  return {
    commit, refresh: () => { tracking = null; return show(cur); },
    hint: 'Change any text, then use Save As. The original file is never changed. Edited sections keep this file\'s line endings.',
    async exportTo(format, onChunk, signal, onProgress) {
      commit();
      let run = 0;
      const ks = [...store.edits.keys()].sort((a, b) => a - b);
      for (let i = 0; i < ks.length; i++) {
        signal?.throwIfAborted();
        const k = ks[i];
        if (offs[k] > run) await onChunk(file.slice(run, offs[k]));
        const bytes = encodeEdit(store.edits.get(k)); await onChunk(bytes); run = end(k);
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
    impl = ctx.mode === 'text' ? await textEditor(base) : await zipEditor({ ...base, kind: ctx.mode });
  } catch (e) { panel.remove(); abort.abort(); throw e; }
  hint.textContent = impl.hint;
  const upperExt = (ctx.ext || '').toUpperCase();
  const api = {
    mode: ctx.mode, ext: ctx.ext,
    get open() { return !panel.hidden; },
    show() { panel.hidden = false; impl.refresh(); },
    hide() { api.flush(); panel.hidden = true; },
    flush() { if (impl.commit) impl.commit(); store.flush(); },
    dirty: () => store.dirty() && store.size > 0,
    count: () => store.size, canUndo: () => store.canUndo(), canRedo: () => store.canRedo(),
    undo() { if (store.undo()) impl.refresh(); }, redo() { if (store.redo()) impl.refresh(); },
    revert() { store.revertAll(); impl.refresh(); },
    formats: () => [{ value: '__same__', label: 'Save as ' + upperExt }].concat(impl.canTxt ? [{ value: 'txt', label: 'Save as TXT (text only)' }] : []),
    async exportTo({ format, onChunk, signal, onProgress }) { api.flush(); await impl.exportTo(format === 'txt' ? 'txt' : 'same', onChunk, signal, onProgress); },
    markSaved: () => store.markSaved(),
    destroy() { abort.abort(); panel.remove(); },
  };
  return api;
}
