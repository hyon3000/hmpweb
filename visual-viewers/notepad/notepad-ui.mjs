// Notepad for text files: File / Edit / View menus, Find + Replace, Go To, Font, zoom, word wrap, a Windows-style status bar,
// Save with encoding + line ending, drafts of unsaved changes, and TABS (several documents at once, each with its own editor, undo
// history, cursor and encoding; a tab of a huge file holds only its own 400-line window). It drives the text editor of doc-edit.mjs (the typing surface
// laid over the viewer) through its `nav` object; the logic lives in notepad-core.mjs (find / replace / position / line endings) and
// code/encoding.mjs (encodings). Loaded only when a text or code file is opened; nothing here grows with the file.
import * as C from './notepad-core.mjs?v=9c7c5756';
import { encodingNames, sourceEncodings } from '../code/encoding.mjs?v=43770277';

const KEY = 'hmp.notepad.v1', DRAFTS = 'hmp.notepad.drafts.v1', TABS = 'hmp.notepad.tabs.v1', MAX_DRAFT = 1000000, AUTO_BEGIN = 32 * 1024 * 1024, MODAL = 'dialog[open]:not(#playlist):not(.hmp-offline-banner)';
const FONTS = ['Consolas', 'Courier New', 'Lucida Console', 'Menlo', 'Monaco', 'DejaVu Sans Mono', 'Liberation Mono', 'Malgun Gothic', 'Segoe UI', 'Arial', 'Verdana', 'Tahoma', 'Times New Roman', 'Georgia', 'monospace', 'sans-serif', 'serif'];
const ENC_ITEMS = [['utf-8', 'UTF-8'], ['utf-8-bom', 'UTF-8 with BOM'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'], ['windows-1252', 'ANSI (Windows-1252)'], ['euc-kr', 'Korean (CP949)'], ['shift_jis', 'Japanese (Shift_JIS)'], ['gbk', 'Chinese Simplified (GBK)'], ['big5', 'Chinese Traditional (Big5)']];
const encKey = o => (o.encoding === 'utf-8' && o.bom ? 'utf-8-bom' : o.encoding);
const encOpts = k => (k === 'utf-8-bom' ? { encoding: 'utf-8', bom: true } : { encoding: k, bom: k.startsWith('utf-16') });
export const encLabel = o => (o.encoding === 'utf-16le' || o.encoding === 'utf-16be') && !o.bom ? encodingNames[o.encoding] + ' (no BOM)' : encodingNames[encKey(o)] || o.encoding;

const DEFAULTS = { wrap: false, zoom: 100, status: true, font: { family: '', style: 'Regular', size: 0 } };
function loadSettings() { try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); return { ...DEFAULTS, ...s, font: { ...DEFAULTS.font, ...(s.font || {}) }, zoom: C.clampZoom(s.zoom ?? 100) }; } catch { return { ...DEFAULTS, font: { ...DEFAULTS.font } }; } }
const saveSettings = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

let cssDone = false;
function css() {
  if (cssDone || document.getElementById('hnp-css')) return; cssDone = true;
  const st = document.createElement('style'); st.id = 'hnp-css';
  st.textContent = `
#hmp-visual-stage.hnp-on{display:flex;flex-direction:column}
#hmp-visual-stage.hnp-on>.hnp-bar,#hmp-visual-stage.hnp-on>.hnp-tabs{height:auto;width:100%}
#hmp-visual-stage.hnp-on>.hnp-panel{height:auto;width:min(440px,calc(100% - 24px))}
#hmp-visual-stage.hnp-on>div:not(.hnp-bar):not(.hnp-tabs):not(.hmp-editbar):not(.hnp-panel):not(#hmp-docfind){flex:1 1 0;min-height:0;height:auto}
#hmp-visual-stage.hnp-sec .hmp-editbar{display:none!important}
.hnp-bar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:0 2px;background:#f3f3f3;color:#111;font:13px "Segoe UI",system-ui,sans-serif;border-bottom:1px solid #d0d0d0;position:relative;z-index:12}
.hnp-status{border-top:1px solid #d0d0d0;border-bottom:0;gap:0;padding:0 4px;min-height:26px}
.hnp-status>*{padding:3px 12px;border-left:1px solid #d9d9d9;white-space:nowrap}.hnp-status>:first-child{border-left:0;flex:1 1 auto}
.hnp-status button{font:inherit;background:none;border:0;color:inherit;cursor:pointer}.hnp-status button:hover,.hnp-status button:focus-visible{background:#dde8f6}
.hnp-bar>button.hnp-m{font:inherit;background:none;border:0;padding:5px 12px;min-height:30px;cursor:pointer;color:inherit}
.hnp-bar>button.hnp-m:hover,.hnp-bar>button.hnp-m[aria-expanded=true]{background:#dde8f6}
.hnp-title{margin-left:auto;padding:0 10px;color:#555;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hnp-pop{position:absolute;z-index:40;min-width:230px;background:#fff;color:#111;border:1px solid #bbb;border-radius:4px;box-shadow:0 4px 14px #0004;padding:3px 0;font:13px "Segoe UI",system-ui,sans-serif}
.hnp-pop[hidden]{display:none}
.hnp-pop button{display:flex;width:100%;justify-content:space-between;gap:24px;text-align:left;font:inherit;border:0;background:none;padding:6px 14px 6px 24px;cursor:pointer;color:inherit;min-height:30px;position:relative}
.hnp-pop button:hover:not(:disabled),.hnp-pop button:focus-visible{background:#dde8f6;outline:0}.hnp-pop button:disabled{color:#999;cursor:default}
.hnp-pop button[aria-checked=true]::before{content:"\\2713";position:absolute;left:6px}.hnp-pop kbd{font:inherit;color:#666}.hnp-pop hr{border:0;border-top:1px solid #ddd;margin:3px 0}
.hnp-panel{position:absolute;right:16px;top:84px;z-index:30;background:#f7f7f7;color:#111;border:1px solid #aaa;border-radius:5px;box-shadow:0 4px 16px #0005;padding:10px 12px;font:13px "Segoe UI",system-ui,sans-serif;width:min(440px,calc(100% - 24px));box-sizing:border-box}
.hnp-panel[hidden]{display:none}.hnp-panel h3{margin:0 0 8px;font:600 13px "Segoe UI",system-ui,sans-serif}
.hnp-panel label.hnp-row{display:flex;align-items:center;gap:8px;margin:4px 0}.hnp-panel label.hnp-row>span{width:90px;flex:none}.hnp-panel input[type=text],.hnp-panel input[type=number],.hnp-panel select{flex:1 1 auto;min-width:0;font:inherit;padding:4px 6px;min-height:30px;box-sizing:border-box}
.hnp-opts{display:flex;flex-wrap:wrap;gap:2px 14px;margin:6px 0}.hnp-opts label{display:flex;align-items:center;gap:4px;min-height:26px}
.hnp-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.hnp-btns button{font:inherit;padding:4px 12px;min-height:32px}
.hnp-msg{min-height:18px;margin-top:6px;color:#333}.hnp-sample{border:1px solid #bbb;background:#fff;padding:10px;margin:6px 0;min-height:48px;overflow:hidden}
.hnp-tabs{flex:none;display:flex;align-items:flex-end;gap:2px;background:#e3e3e3;padding:4px 6px 0;overflow-x:auto;scrollbar-width:thin;border-bottom:1px solid #d0d0d0;font:13px "Segoe UI",system-ui,sans-serif;color:#222;position:relative;z-index:12}
.hnp-tab{flex:0 1 190px;min-width:96px;display:flex;align-items:center;gap:4px;min-height:32px;padding:0 2px 0 12px;background:#d3d3d3;border:1px solid #c4c4c4;border-bottom:0;border-radius:6px 6px 0 0;cursor:pointer;box-sizing:border-box}
.hnp-tab:hover{background:#dcdcdc}.hnp-tab[aria-selected=true]{background:#f3f3f3;font-weight:600}.hnp-tab:focus-visible{outline:2px solid #1a6fd6;outline-offset:-2px}
.hnp-tname{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hnp-dot{color:#c42b1c;font-size:12px;flex:none}.hnp-dot[hidden]{display:none}.hnp-rec{color:#1a6fd6;flex:none;font-size:12px}
.hnp-tab .hnp-x,.hnp-tabs .hnp-plus{font:inherit;border:0;background:none;color:inherit;cursor:pointer;min-width:28px;min-height:28px;border-radius:4px;flex:none}
.hnp-tab .hnp-x:hover,.hnp-tabs .hnp-plus:hover{background:#0002}.hnp-tabs .hnp-plus{font-size:16px;margin-bottom:2px}
.hnp-tabhost{position:relative;overflow:hidden;background:#fff}.hnp-surface{position:absolute;inset:0}
.hnp-panel.hnp-ask{left:50%;right:auto;top:84px;transform:translateX(-50%);width:min(460px,calc(100% - 24px))}.hnp-panel.hnp-ask p{margin:4px 0 6px}
.hnp-panel#hnp-reopen select{height:auto}
.hnp-notice{flex:none;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#fff4ce;color:#3d3000;border-top:1px solid #e6d38a;padding:5px 12px;font:13px "Segoe UI",system-ui,sans-serif}.hnp-notice[hidden]{display:none}.hnp-notice button{font:inherit;padding:2px 10px;min-height:28px}
.hnp-plain [data-hl-backdrop]{display:none!important}.hnp-plain textarea.hl-themed{color:#e0e5ee!important;background:#141923!important;padding:8px!important}
@media (max-width:600px){#hmp-visual-stage.hnp-on>.hnp-panel{width:auto}.hnp-panel.hnp-ask{left:6px;right:6px;transform:none;width:auto}.hnp-tab{min-height:40px}.hnp-bar>button.hnp-m{min-height:42px;padding:6px 14px}.hnp-pop button{min-height:42px}.hnp-panel{right:6px;left:6px;width:auto}.hnp-status>*{padding:6px 8px}}
@media print{.hnp-bar,.hnp-tabs,.hnp-panel,.hnp-notice{display:none!important}}`;
  document.head.append(st);
}
const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); } e.append(...kids); return e; };

// ---- drafts: unsaved changes survive a reload (small files only; the file itself is never touched) ----
const draftKey = f => f.name + '|' + f.size + '|' + f.lastModified;
const draftKeyT = t => (t.untitled ? 'untitled|' + t.name : draftKey(t.file)); // a new document (or a recovered draft) has no file: its draft is kept under its name
const draftsAll = () => { try { return JSON.parse(localStorage.getItem(DRAFTS) || '{}'); } catch { return {}; } };
let offeredThisLoad = false; // the "restore your tabs" question is asked once per page load, for the first file opened
function draftLoad(f) { try { const all = JSON.parse(localStorage.getItem(DRAFTS) || '{}'); return all[draftKey(f)] || null; } catch { return null; } }
function draftSave(t, data) {
  try {
    const all = draftsAll(), k = draftKeyT(t);
    if (data) { delete all[k]; all[k] = data; } else delete all[k];
    for (const old of Object.keys(all).slice(0, -16)) delete all[old]; // keep the last few (one per open tab)
    localStorage.setItem(DRAFTS, JSON.stringify(all)); return true;
  } catch { return false; }
}

function draftDrop(k) { try { const all = draftsAll(); if (k in all) { delete all[k]; localStorage.setItem(DRAFTS, JSON.stringify(all)); } } catch {} }

export function attachNotepad({ session, stage, begin, getEdit, saveAs, openFile, note, autoBegin = false }) {
  css();
  const c = session.container, file = session.file, S = loadSettings();
  // ---- tabs: tabs[0] is the file the viewer opened (its editor lives in the viewer's container c); every other tab has its own
  // container (a .hnp-tabhost) and its own editor. Only the active tab's editor is session.docEdit, so Save As, the edit strip and
  // the viewer's "unsaved" checks always talk to the tab you see. A tab keeps nothing but its editor: for a huge file that is a
  // sparse section index plus the one 400-line section on screen, so memory per tab does not grow with the file.
  let tabSeq = 0, untitledN = 0;
  const mkTab = (f, extra = {}) => ({ id: ++tabSeq, file: f, name: f.name, de: null, host: null, handle: null, view: null, timer: 0, noted: false, ...extra });
  const primary = mkTab(file, { primary: true, host: c });
  const tabs = [primary]; let active = primary;
  const rawExt = n => (/\.([^.\\/]+)$/.exec(n) || [])[1] || '';
  let dead = false, panelOpen = null, lastFind = { q: '', matchCase: false, wholeWord: false, wrap: true, regex: false, dir: 'down' }, repl = '', timer = 0, lastKey = '', lastDirty = null, crossHit = null, tabFree = false, hold = false, stateOff = false, stateJson = '', tick = 0, gate = null, quotaNoted = false;
  const save = () => saveSettings(S);
  const live = () => !dead && c.isConnected;

  // ---- editor access ----
  async function editor() { // the text editor, with the typing surface on screen
    // begin() starts the viewer's own editor (the first tab's) and caches its answer, so it is asked only while that tab has no editor yet
    const cur = active.primary ? session.docEdit || active.de : active.de;
    const de = cur || (active.primary ? await begin() : null); if (!de?.nav) return null;
    if (!de.nav.textarea && de.nav.sections) await de.nav.show(de.nav.cur);
    return de;
  }
  const taOf = de => de?.nav?.textarea || null;
  const say = (t, ms) => note?.(t, ms);
  const fireInput = ta => ta.dispatchEvent(new Event('input', { bubbles: true }));
  function insert(ta, text) { ta.focus(); let ok = false; try { ok = document.execCommand('insertText', false, text); } catch {} if (!ok) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); fireInput(ta); } }

  // ---- notice strip (friendly warnings with an optional button) ----
  const notice = h('div', { class: 'hnp-notice hnp-bar', hidden: true, role: 'status' });
  let noticeTimer = 0, noticeDone = null;
  const closeNotice = () => { const f = noticeDone; noticeDone = null; f?.(); }; // whoever asked is told when the question is answered, dismissed or replaced by another
  function warn(text, actions = [], onClose = null) {
    closeNotice(); noticeDone = onClose;
    notice.replaceChildren(h('span', {}, text), ...actions.map(([t, f]) => h('button', { type: 'button', onclick: () => { notice.hidden = true; f(); closeNotice(); } }, t)), h('button', { type: 'button', onclick: () => { notice.hidden = true; closeNotice(); } }, 'Dismiss'));
    notice.hidden = false; clearTimeout(noticeTimer); if (!actions.length) noticeTimer = setTimeout(() => { notice.hidden = true; }, 9000);
  }

  // ---- menus ----
  const menubar = h('div', { class: 'hnp-bar hnp-menubar', role: 'menubar', 'aria-label': 'Text editor menu' });
  const title = h('span', { class: 'hnp-title' }); let openPop = null;
  function closePop() { if (openPop) { openPop.pop.hidden = true; openPop.btn.setAttribute('aria-expanded', 'false'); openPop = null; } }
  function popup(anchor, items, { up = false } = {}) {
    closePop();
    const pop = h('div', { class: 'hnp-pop', role: 'menu' });
    for (const it of items) {
      if (it === '-') { pop.append(h('hr')); continue; }
      const b = h('button', { type: 'button', role: it.ck ? 'menuitemradio' : 'menuitem', disabled: it.on ? !it.on() : false }, h('span', {}, it.t), it.k ? h('kbd', {}, it.k) : '');
      if (it.ck) b.setAttribute('aria-checked', String(!!it.ck()));
      b.onclick = () => { closePop(); pop.remove(); it.f?.(); };
      pop.append(b);
    }
    anchor.parentElement.append(pop); anchor.setAttribute('aria-expanded', 'true');
    const r = anchor.getBoundingClientRect(), pr = anchor.parentElement.getBoundingClientRect();
    pop.style.left = Math.max(0, Math.min(r.left - pr.left, pr.width - 240)) + 'px';
    if (up) pop.style.bottom = (pr.bottom - r.top) + 'px'; else pop.style.top = (r.bottom - pr.top) + 'px';
    openPop = { pop, btn: anchor }; pop.querySelector('button:not(:disabled)')?.focus();
    pop.onkeydown = e => {
      const bs = [...pop.querySelectorAll('button:not(:disabled)')], i = bs.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]?.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]?.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); pop.remove(); anchor.focus(); }
    };
  }
  const items = {
    File: () => [
      { t: 'New tab', k: 'Ctrl+N', f: () => newDoc() }, { t: 'Open…', k: 'Ctrl+O', f: () => openFiles() }, '-',
      { t: 'Save', k: 'Ctrl+S', f: () => saveNow() }, { t: 'Save as…', k: 'Ctrl+Shift+S', f: () => saveAsNow() }, { t: 'Reopen with encoding…', on: () => !active.untitled, f: () => openReopen() }, '-',
      { t: 'Close tab', k: 'Ctrl+F4', f: () => closeTab(active) }, { t: 'Close all tabs', f: () => closeAll() },
      { t: 'Next tab', k: 'Ctrl+PageDown', on: () => tabs.length > 1, f: () => stepTab(1) }, { t: 'Previous tab', k: 'Ctrl+PageUp', on: () => tabs.length > 1, f: () => stepTab(-1) }, '-',
      { t: 'Print…', k: 'Ctrl+P', f: () => globalThis.hmpPrint?.open() },
    ],
    Edit: () => [
      { t: 'Undo', k: 'Ctrl+Z', on: () => !!getEdit()?.canUndo(), f: () => getEdit()?.undo() }, { t: 'Redo', k: 'Ctrl+Y', on: () => !!getEdit()?.canRedo(), f: () => getEdit()?.redo() }, '-',
      { t: 'Cut', k: 'Ctrl+X', f: () => clip('cut') }, { t: 'Copy', k: 'Ctrl+C', f: () => clip('copy') }, { t: 'Paste', k: 'Ctrl+V', f: () => paste() }, { t: 'Delete', k: 'Del', f: () => clip('delete') }, '-',
      { t: 'Find…', k: 'Ctrl+F', f: () => openFind(false) }, { t: 'Find next', k: 'F3', f: () => findNext('down') }, { t: 'Find previous', k: 'Shift+F3', f: () => findNext('up') },
      { t: 'Replace…', k: 'Ctrl+H', f: () => openFind(true) }, { t: 'Go to…', k: 'Ctrl+G', on: () => !S.wrap, f: () => openGoto() }, '-',
      { t: 'Select all', k: 'Ctrl+A', f: () => selectAll() }, { t: 'Time/Date', k: 'F5', f: () => timeDate() }, '-',
      { t: 'Indent line(s)', k: 'Tab', f: () => tabMenu(false) }, { t: 'Outdent line(s)', k: 'Shift+Tab', f: () => tabMenu(true) },
    ],
    View: () => [
      { t: 'Zoom in', k: 'Ctrl+Plus', f: () => zoom(1) }, { t: 'Zoom out', k: 'Ctrl+Minus', f: () => zoom(-1) }, { t: 'Restore default zoom', k: 'Ctrl+0', f: () => zoom(0) }, '-',
      { t: 'Font…', f: () => openFont() }, { t: 'Status bar', ck: () => S.status, f: () => { S.status = !S.status; save(); applyChrome(); } }, { t: 'Word wrap', ck: () => S.wrap, f: () => { S.wrap = !S.wrap; save(); applyAll(); if (S.wrap) panelOpen === goto && closePanel(); } },
    ],
    Help: () => [{ t: 'Keyboard shortcuts', k: '?', f: () => openKeys() }],
  };
  for (const name of Object.keys(items)) {
    const b = h('button', { type: 'button', class: 'hnp-m', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, name);
    b.onclick = e => { e.stopPropagation(); if (openPop?.btn === b) { closePop(); openPop.pop?.remove(); return; } document.querySelectorAll('.hnp-pop').forEach(p => p.remove()); popup(b, items[name]()); };
    menubar.append(b);
  }
  menubar.append(title);

  // ---- status bar ----
  const posEl = h('span', { 'aria-live': 'off' }, 'Ln 1, Col 1'), zoomEl = h('span', {}, '100%');
  const eolBtn = h('button', { type: 'button', 'aria-haspopup': 'menu', title: 'Line ending: click to change how it is saved' }, 'Windows (CRLF)');
  const encBtn = h('button', { type: 'button', 'aria-haspopup': 'menu', title: 'Encoding: click to change how it is saved' }, 'UTF-8');
  const statusbar = h('div', { class: 'hnp-bar hnp-status', role: 'status', 'aria-label': 'Status bar' }, posEl, zoomEl, eolBtn, encBtn);
  eolBtn.onclick = async e => { e.stopPropagation(); const de = await editor(); if (!de) return; const o = de.nav.saveOpts; popup(eolBtn, Object.entries(C.EOL_NAMES).map(([k, t]) => ({ t, ck: () => o.eol === k, f: () => { de.nav.setSaveOptions({ eol: k }); refresh(true); } })), { up: true }); };
  encBtn.onclick = async e => { e.stopPropagation(); const de = await editor(); if (!de) return; const o = de.nav.saveOpts; popup(encBtn, ENC_ITEMS.map(([k, t]) => ({ t, ck: () => encKey(o) === k, f: () => setEncoding(de, k) })), { up: true }); };
  async function setEncoding(de, k) {
    de.nav.setSaveOptions(encOpts(k)); refresh(true);
    if (['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be'].includes(k)) return;
    const my = ++encCheck; warn('Checking that every character fits in ' + encodingNames[k] + '…');
    try {
      const r = await de.nav.checkEncoding(k); if (my !== encCheck || dead) return;
      if (r.chars.length) warn('Some characters (' + r.chars.slice(0, 6).join(' ') + (r.more || r.chars.length > 6 ? ' …' : '') + ') cannot be saved as ' + encodingNames[k] + '. Saving would lose them.', [['Save as UTF-8 instead', () => { de.nav.setSaveOptions(encOpts('utf-8')); refresh(true); }]]);
      else notice.hidden = true;
    } catch { notice.hidden = true; }
  }
  let encCheck = 0;
  function refresh(force) {
    if (!live()) return;
    const de = getEdit(), nav = de?.nav, ta = nav?.textarea;
    if (ta) {
      const base = nav.cur ? nav.cur * nav.linesPerSection + 1 : 1, key = ta.value.length + ':' + ta.selectionStart + ':' + ta.selectionEnd + ':' + nav.cur;
      if (key !== lastKey || force) { lastKey = key; const p = C.position(ta.value, ta.selectionStart, ta.selectionEnd, base); posEl.textContent = 'Ln ' + p.line.toLocaleString('en-US') + ', Col ' + p.col.toLocaleString('en-US') + (p.sel ? ' (' + p.sel.toLocaleString('en-US') + ' selected)' : ''); }
    }
    if (nav) { eolBtn.textContent = C.EOL_NAMES[nav.saveOpts.eol] || ''; encBtn.textContent = encLabel(nav.saveOpts); }
    zoomEl.textContent = S.zoom + '%';
    const dirty = !!de?.dirty(); if (dirty !== lastDirty || force) { lastDirty = dirty; title.textContent = (dirty ? '● ' : '') + active.name; }
    enforceActive();
    for (const t of tabs) { t.dirty = !!deOf(t)?.dirty(); if (t.dirty && !t.timer) scheduleDraft(t); }
    renderTabs();
  }
  function applyChrome() { statusbar.hidden = !S.status; refresh(true); }

  // ---- view: font, zoom, word wrap (applied to every typing surface that appears) ----
  function applyView(ta) {
    const f = S.font, plain = S.wrap || S.zoom !== 100 || !!f.family || f.style !== 'Regular' || !!f.size;
    for (const t of tabs) t.host?.classList.toggle('hnp-plain', plain);
    ta.wrap = S.wrap ? 'soft' : 'off'; ta.style.whiteSpace = S.wrap ? 'pre-wrap' : 'pre'; ta.style.overflowX = S.wrap ? 'hidden' : 'auto';
    for (const k of ['fontFamily', 'fontStyle', 'fontWeight', 'fontSize']) ta.style[k] = '';
    if (plain) { const css = C.fontCss({ family: f.family, style: f.style, size: f.size || 10.5 }, S.zoom); for (const [k, v] of Object.entries(css)) if (v) ta.style[k] = v; if (!f.family) ta.style.fontFamily = ''; }
    ta.setAttribute('aria-label', (ta.getAttribute('aria-label') || 'Text').replace(/^Text editor, |^/, ''));
  }
  function applyAll() { for (const ta of stage.querySelectorAll('textarea.hde-text')) applyView(ta); refresh(true); if (!getEdit() && active.primary) editor(); }
  const obs = new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('textarea.hde-text')) applyView(n); else n.querySelectorAll?.('textarea.hde-text').forEach(applyView); } });
  obs.observe(c, { childList: true, subtree: true }); // (every tab's own container is watched too, see openTab)
  function zoom(dir) { S.zoom = dir === 0 ? 100 : C.stepZoom(S.zoom, dir); save(); applyAll(); say('Zoom ' + S.zoom + '%', 1200); }

  // ---- edit commands ----
  async function clip(kind) { const de = await editor(), ta = taOf(de); if (!ta) return; ta.focus(); try { document.execCommand(kind === 'delete' ? 'delete' : kind); } catch {} }
  async function paste() {
    const de = await editor(), ta = taOf(de); if (!ta) return; ta.focus();
    try { const t = await navigator.clipboard.readText(); if (t) insert(ta, t); } catch { say('Press Ctrl+V to paste. Your browser does not let this menu read the clipboard.', 5000); }
  }
  async function selectAll() { const de = await editor(), ta = taOf(de); if (!ta) return; ta.focus(); ta.select(); if (de.nav.sections > 1) say('Select all selects this part of the file (a very large file is edited 400 lines at a time).', 5000); }
  async function timeDate() { const de = await editor(), ta = taOf(de); if (ta) insert(ta, C.formatTimeDate(new Date())); }

  // ---- find / replace ----
  const panel = (id, label) => h('div', { class: 'hnp-panel', id, role: 'dialog', 'aria-label': label, hidden: true });
  const fPanel = panel('hnp-find', 'Find and replace'), gPanel = panel('hnp-goto', 'Go to line'), ftPanel = panel('hnp-font', 'Font');
  const goto = gPanel;
  function showPanel(p) { if (panelOpen && panelOpen !== p) panelOpen.hidden = true; panelOpen = p; p.hidden = false; closePop(); }
  function closePanel(back = true) { if (panelOpen) { panelOpen.hidden = true; panelOpen = null; } if (back) { const ta = taOf(getEdit()); ta?.focus(); } }
  const fq = h('input', { type: 'text', id: 'hnp-find-q', 'aria-label': 'Find what', spellcheck: false, autocomplete: 'off' }), fr = h('input', { type: 'text', id: 'hnp-find-r', 'aria-label': 'Replace with', spellcheck: false, autocomplete: 'off' });
  const chk = (id, label, v) => { const i = h('input', { type: 'checkbox', id, checked: v }); return [i, h('label', {}, i, label)]; };
  const [cCase, lCase] = chk('hnp-case', 'Match case', false), [cWord, lWord] = chk('hnp-word', 'Whole word', false), [cWrap, lWrap] = chk('hnp-wrap', 'Wrap around', true), [cRe, lRe] = chk('hnp-re', 'Regular expression', false);
  const rUp = h('input', { type: 'radio', name: 'hnp-dir', id: 'hnp-up' }), rDown = h('input', { type: 'radio', name: 'hnp-dir', id: 'hnp-down', checked: true });
  const fmsg = h('div', { class: 'hnp-msg', role: 'status', 'aria-live': 'polite' });
  const bNext = h('button', { type: 'button', id: 'hnp-next' }, 'Find next'), bRep = h('button', { type: 'button', id: 'hnp-replace' }, 'Replace'), bAll = h('button', { type: 'button', id: 'hnp-replace-all' }, 'Replace all'), bX = h('button', { type: 'button' }, 'Close');
  const rRow = h('label', { class: 'hnp-row' }, h('span', {}, 'Replace with'), fr);
  fPanel.append(h('h3', {}, 'Find'), h('label', { class: 'hnp-row' }, h('span', {}, 'Find what'), fq), rRow,
    h('div', { class: 'hnp-opts' }, lCase, lWord, lWrap, lRe, h('label', {}, rUp, 'Up'), h('label', {}, rDown, 'Down')), h('div', { class: 'hnp-btns' }, bNext, bRep, bAll, bX), fmsg);
  const findOpts = () => ({ matchCase: cCase.checked, wholeWord: cWord.checked, wrap: cWrap.checked, regex: cRe.checked });
  function openFind(withReplace) {
    const ta = taOf(getEdit()), onHit = !!crossHit && !!ta && ta.selectionStart === crossHit.start && ta.selectionEnd === ta.value.length, // the selection is a found match that goes on in the next section: keep the pattern
      sel = ta && !onHit && ta.selectionEnd > ta.selectionStart && !/\n/.test(ta.value.slice(ta.selectionStart, ta.selectionEnd)) ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
    if (sel) fq.value = sel; else if (!fq.value) fq.value = lastFind.q;
    rRow.hidden = bRep.hidden = bAll.hidden = !withReplace; fPanel.querySelector('h3').textContent = withReplace ? 'Replace' : 'Find'; fmsg.textContent = '';
    showPanel(fPanel); fq.focus(); fq.select(); if (!getEdit()) editor().then(() => { if (panelOpen === fPanel) fq.focus(); });
  }
  async function find(dir, keepFocus = true) {
    const q = fq.value || lastFind.q; if (!q) { openFind(false); return null; }
    const de = await editor(); if (!de) return null; const nav = de.nav; nav.sync();
    const ta = nav.textarea, o = findOpts(); lastFind = { ...lastFind, q, ...o, dir };
    const from = ta ? { k: nav.cur, off: dir === 'down' ? ta.selectionEnd : ta.selectionStart } : { k: 0, off: 0 };
    const r = await C.findAcross({ count: nav.sections, read: nav.read, joined: nav.joined, from, query: q, dir, ...o });
    if (r?.error) { fmsg.textContent = 'That is not a valid pattern. Check the regular expression.'; say(fmsg.textContent, 4000); return null; }
    if (!r) { fmsg.textContent = C.notFoundMessage(q); say(fmsg.textContent, 3000); return null; }
    if (r.k !== nav.cur || !nav.textarea) await nav.show(r.k);
    // A match that runs over the end of this 400-line section into the next one: the end of this section is selected, Replace handles both parts.
    const len = nav.textarea?.value.length ?? 0; crossHit = r.cross ? { k: r.k, start: r.start, end: r.end } : null;
    nav.caretTo(r.start, (r.cross ? len : r.end) - r.start);
    fmsg.textContent = r.cross ? 'This match continues into the next part of the file.' : r.wrapped ? 'Search wrapped around the ' + (dir === 'down' ? 'end' : 'start') + ' of the file.' : '';
    if (keepFocus && panelOpen === fPanel) fq.focus();
    return r;
  }
  const findNext = dir => { if (!fq.value && !lastFind.q) return openFind(false); fq.value ||= lastFind.q; return find(dir, false); };
  async function replaceOne() {
    const de = await editor(); if (!de) return; const nav = de.nav; nav.sync(); const ta = nav.textarea; if (!ta) return;
    const o = findOpts(), q = fq.value;
    const hit = crossHit; crossHit = null;
    if (hit && hit.k === nav.cur && ta.selectionStart === hit.start && ta.selectionEnd === ta.value.length && nav.cur + 1 < nav.sections) { // the match found over a section border
      const k = nav.cur, cur = ta.value, head = cur.slice(0, hit.start), next = await nav.read(k + 1), cr = C.crossReplacement(cur, next, hit.start, hit.end, q, fr.value, o, nav.joined(k) ? '' : '\n');
      if (cr && await nav.writeMany([[k, head + cr.text, false], [k + 1, next.slice(cr.nextFrom)]])) { nav.caretTo(head.length + cr.text.length); await find('down'); return; }
    }
    const rep = C.replacementFor(ta.value, ta.selectionStart, ta.selectionEnd, q, fr.value, o);
    if (rep !== null) { ta.setRangeText(rep, ta.selectionStart, ta.selectionEnd, 'end'); fireInput(ta); nav.sync(); }
    await find('down');
  }
  async function replaceEverywhere() {
    const q = fq.value; if (!q) return;
    const de = await editor(); if (!de) return; const nav = de.nav; nav.sync(); const o = findOpts(), items2 = [];
    fmsg.textContent = 'Replacing…';
    const r = await C.replaceAllAcross({ count: nav.sections, read: nav.read, joined: nav.joined, write: async (k, t, keep) => { items2.push([k, t, keep]); }, query: q, repl: fr.value, maxSections: nav.maxNewSections(), maxChars: 32 * 1024 * 1024, ...o });
    if (r.error) { fmsg.textContent = 'That is not a valid pattern. Check the regular expression.'; return; }
    if (r.tooMany) { fmsg.textContent = 'There are too many matches in this large file to replace at once. Narrow the search, or use Replace to go one by one.'; return; }
    if (!r.count) { fmsg.textContent = C.notFoundMessage(q); return; }
    if (!await nav.writeMany(items2)) { fmsg.textContent = 'This file has changed in too many places. Save it first, then continue in the new file.'; return; }
    fmsg.textContent = C.replacedMessage(r.count); say(fmsg.textContent, 4000); refresh(true);
  }
  bNext.onclick = () => find(rUp.checked ? 'up' : 'down'); bRep.onclick = replaceOne; bAll.onclick = replaceEverywhere; bX.onclick = () => closePanel();
  fPanel.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); if (e.target === fr && !bRep.hidden) replaceOne(); else find(e.shiftKey ? 'up' : rUp.checked ? 'up' : 'down'); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel(); } });

  // ---- go to line ----
  const gIn = h('input', { type: 'number', min: 1, step: 1, id: 'hnp-goto-n', 'aria-label': 'Line number' }), gMsg = h('div', { class: 'hnp-msg', role: 'status', 'aria-live': 'polite' }), gGo = h('button', { type: 'button', id: 'hnp-goto-go' }, 'Go to'), gX = h('button', { type: 'button' }, 'Cancel');
  gPanel.append(h('h3', {}, 'Go to line'), h('label', { class: 'hnp-row' }, h('span', {}, 'Line number'), gIn), gMsg, h('div', { class: 'hnp-btns' }, gGo, gX));
  async function openGoto() {
    if (S.wrap) { say('Go to is available when Word wrap is off (View menu).', 4000); return; }
    const de = await editor(); if (!de) return; const nav = de.nav, ta = nav.textarea;
    gIn.value = ta ? C.position(ta.value, ta.selectionStart, ta.selectionStart, nav.cur ? nav.cur * nav.linesPerSection + 1 : 1).line : 1; gMsg.textContent = 'Lines in the file: ' + nav.totalLines.toLocaleString('en-US');
    showPanel(gPanel); gIn.focus(); gIn.select();
  }
  async function doGoto() {
    const de = await editor(); if (!de) return; const want = Math.floor(Number(gIn.value)), at = await de.nav.gotoLine(want);
    if (Number.isFinite(want) && want > de.nav.totalLines) say('The file has ' + de.nav.totalLines.toLocaleString('en-US') + ' lines. Moved to the last line.', 4000);
    closePanel(false); de.nav.textarea?.focus(); return at;
  }
  gGo.onclick = doGoto; gX.onclick = () => closePanel(); gPanel.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doGoto(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel(); } });

  // ---- font ----
  const fFam = h('input', { type: 'text', id: 'hnp-font-family', list: 'hnp-fonts', 'aria-label': 'Font', placeholder: 'Default (monospace)' }), dl = h('datalist', { id: 'hnp-fonts' }, ...FONTS.map(f => h('option', { value: f })));
  const fSty = h('select', { id: 'hnp-font-style', 'aria-label': 'Font style' }, ...C.FONT_STYLES.map(s => h('option', { value: s }, s))), fSize = h('input', { type: 'number', min: 6, max: 96, step: 1, id: 'hnp-font-size', 'aria-label': 'Size in points' });
  const fSample = h('div', { class: 'hnp-sample' }, 'AaBbYyZz 가나다 あいう 中文'), fOk = h('button', { type: 'button', id: 'hnp-font-ok' }, 'OK'), fDef = h('button', { type: 'button' }, 'Default'), fNo = h('button', { type: 'button' }, 'Cancel');
  ftPanel.append(h('h3', {}, 'Font'), h('label', { class: 'hnp-row' }, h('span', {}, 'Font'), fFam, dl), h('label', { class: 'hnp-row' }, h('span', {}, 'Font style'), fSty), h('label', { class: 'hnp-row' }, h('span', {}, 'Size (pt)'), fSize), fSample, h('div', { class: 'hnp-btns' }, fOk, fDef, fNo));
  const sampleUpdate = () => { const css = C.fontCss({ family: fFam.value, style: fSty.value, size: Number(fSize.value) || 10.5 }, 100); Object.assign(fSample.style, css, { fontFamily: css.fontFamily || 'ui-monospace,Consolas,monospace' }); };
  fFam.oninput = fSty.onchange = fSize.oninput = sampleUpdate;
  function openFont() { fFam.value = S.font.family; fSty.value = S.font.style; fSize.value = S.font.size || 11; sampleUpdate(); showPanel(ftPanel); fFam.focus(); }
  fOk.onclick = () => { S.font = { family: fFam.value.trim(), style: fSty.value, size: Math.min(96, Math.max(6, Number(fSize.value) || 0)) }; if (S.font.size === 11 && !S.font.family && S.font.style === 'Regular') S.font.size = 0; save(); closePanel(); applyAll(); };
  fDef.onclick = () => { S.font = { ...DEFAULTS.font }; save(); closePanel(); applyAll(); }; fNo.onclick = () => closePanel();
  ftPanel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel(); } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); fOk.click(); } });

  // ---- tabs ----
  const tabbar = h('div', { class: 'hnp-tabs', role: 'tablist', 'aria-label': 'Open documents' });
  const plusBtn = h('button', { type: 'button', class: 'hnp-plus', title: 'New tab (Ctrl+N)', 'aria-label': 'New tab', onclick: () => newDoc() }, '+');
  let tabSig = '';
  const deOf = t => (t.primary && t === active ? session.docEdit || t.de : t.de);
  function enforceActive() { // the viewer starts its own editor lazily; keep session.docEdit pointing at the tab in front
    if (active.primary) { if (session.docEdit && active.de !== session.docEdit) active.de = session.docEdit; return; }
    if (session.docEdit !== active.de) { if (!primary.de && session.docEdit && !tabs.some(t => t.de === session.docEdit)) primary.de = session.docEdit; session.docEdit = active.de; }
  }
  function renderTabs(force) {
    const sig = tabs.map(t => t.id + ':' + t.name + ':' + (t.dirty ? 1 : 0)).join('|') + '#' + active.id;
    if (sig === tabSig && !force) return; tabSig = sig;
    const focusId = tabbar.contains(document.activeElement) ? document.activeElement.closest?.('[data-tab]')?.dataset.tab : null;
    const els = tabs.map(t => {
      const sel = t === active;
      const x = h('button', { type: 'button', class: 'hnp-x', tabindex: -1, 'aria-label': 'Close ' + t.name, title: 'Close tab (Ctrl+F4)', onclick: e => { e.stopPropagation(); closeTab(t); } }, '×');
      const el = h('div', { class: 'hnp-tab', role: 'tab', tabindex: sel ? 0 : -1, 'aria-selected': String(sel), 'data-tab': t.id, title: t.name + (t.dirty ? ' (unsaved changes)' : '') }, h('span', { class: 'hnp-tname' }, t.name), h('span', { class: 'hnp-dot', hidden: !t.dirty, 'aria-label': 'unsaved changes' }, '●'), x);
      el.onclick = () => activate(t); if (t.recovered) { el.title += ' (recovered draft: the original file is not reattached)'; el.querySelector('.hnp-tname').after(h('span', { class: 'hnp-rec', 'aria-hidden': 'true' }, '\u21BA')); }
      el.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } };
      el.onkeydown = e => {
        if (e.target !== el) return;
        const i = tabs.indexOf(t);
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(t); } else if (e.key === 'Delete') { e.preventDefault(); closeTab(t); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; activate(n, { focus: false }).then(() => tabbar.querySelector('[data-tab="' + n.id + '"]')?.focus()); }
      };
      return el;
    });
    tabbar.replaceChildren(...els, plusBtn);
    if (focusId) tabbar.querySelector('[data-tab="' + focusId + '"]')?.focus();
  }
  const saveView = t => { const ta = t.de?.nav?.textarea; if (ta) t.view = { s: ta.selectionStart, e: ta.selectionEnd, top: ta.scrollTop, left: ta.scrollLeft }; };
  async function activate(t, { focus = true } = {}) {
    if (!tabs.includes(t) || dead) return;
    if (t !== active) {
      enforceActive(); saveView(active); deOf(active)?.flush?.();
      if (active.host) active.host.style.display = 'none';
      active = t; t.host.style.display = '';
      session.docEdit = t.de; // null for the viewer's own file until it was edited: the viewer starts that editor on the first click
      stage.classList.toggle('hnp-sec', !t.primary); closePop(); notice.hidden = true; crossHit = null;
    }
    lastKey = ''; lastDirty = null; renderTabs(true);
    const de = t.de;
    if (de?.nav) {
      if (!de.nav.textarea) await de.nav.show(de.nav.cur);
      const restore = () => { const ta = active === t ? de.nav.textarea : null; if (!ta) return; applyView(ta); const v = t.view; if (v) { try { ta.setSelectionRange(v.s, v.e); } catch {} ta.scrollTop = v.top; ta.scrollLeft = v.left; } };
      restore(); setTimeout(restore, 80); if (focus && active === t) de.nav.textarea?.focus({ preventScroll: true });
    }
    refresh(true);
  }
  const stepTab = dir => { if (tabs.length > 1) activate(tabs[(tabs.indexOf(active) + dir + tabs.length) % tabs.length]); };
  async function startTab(t, extra = {}) {
    const m = await import('../doc-edit.mjs?v=29d06592');
    const de = await m.startEditing({ file: t.file, mode: 'text', kind: 'text', ext: rawExt(t.file.name), container: t.host, status: () => {}, toast: x => say(x, 4000), onChange: () => {}, ...extra });
    if (dead || !tabs.includes(t)) { de.destroy(); return null; }
    t.de = de; if (t === active) session.docEdit = de; return de;
  }
  async function openTab(f, extra = {}) {
    if (!extra.untitled) { const same = tabs.find(t => !t.untitled && t.file.name === f.name && t.file.size === f.size && t.file.lastModified === f.lastModified); if (same) { await activate(same); return same; } }
    const t = mkTab(f, extra);
    t.host = h('div', { class: 'hnp-tabhost', style: 'display:none' }, h('div', { class: 'hnp-surface', 'data-hmp-edit-surface': '' }));
    statusbar.before(t.host); obs.observe(t.host, { childList: true, subtree: true });
    tabs.push(t); renderTabs(true);
    try { if (!await startTab(t)) return null; }
    catch (e) { console.warn('[HMP] Could not open a tab', e); tabs.splice(tabs.indexOf(t), 1); t.host.remove(); renderTabs(true); say(e?.friendly ? e.message : 'This file could not be opened for editing here.', 6000); return null; }
    await activate(t); t.de.nav.textarea && t.de.nav.caretTo(0);
    offerDraft(t); return t;
  }
  function newDoc() {
    let nm; do { untitledN++; nm = untitledN === 1 ? 'Untitled.txt' : 'Untitled ' + untitledN + '.txt'; } while (tabs.some(x => x.name === nm)); // two tabs never share a name (the name keys the draft)
    const f = new File([], nm, { type: 'text/plain', lastModified: 0 }); f.hmpNewDoc = true;
    return openTab(f, { untitled: true });
  }
  const openInput = h('input', { type: 'file', multiple: true, id: 'hnp-open-input', 'aria-label': 'Open files in new tabs', tabindex: -1, style: 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0' });
  openInput.onchange = async () => { const fs = [...openInput.files]; openInput.value = ''; for (const f of fs) await openTab(f); };
  async function openFiles() { // File > Open opens in new tabs (the file you are editing stays where it is)
    if (typeof globalThis.showOpenFilePicker === 'function') {
      try { for (const hd of await globalThis.showOpenFilePicker({ multiple: true })) { const t = await openTab(await hd.getFile()); if (t && !t.handle) t.handle = hd; } return; }
      catch (e) { if (e?.name === 'AbortError') return; }
    }
    openInput.click();
  }
  // Question strip: Save / Don't save / Cancel (closing a tab), Reopen / Cancel. Resolves with the value of the chosen button; Esc = 'cancel'.
  const askPanel = panel('hnp-ask', 'Confirm'); askPanel.classList.add('hnp-ask'); askPanel.setAttribute('role', 'alertdialog');
  function ask(text, buttons) {
    return new Promise(res => {
      const done = v => { askPanel.hidden = true; if (panelOpen === askPanel) panelOpen = null; askPanel.onkeydown = null; res(v); };
      askPanel.replaceChildren(h('p', { id: 'hnp-ask-text' }, text), h('div', { class: 'hnp-btns' }, ...buttons.map(([t, v]) => h('button', { type: 'button', class: 'hnp-ask-' + v, onclick: () => done(v) }, t))));
      askPanel.setAttribute('aria-describedby', 'hnp-ask-text');
      askPanel.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done('cancel'); } };
      showPanel(askPanel); askPanel.querySelector('button')?.focus();
    });
  }
  async function closeTab(t) {
    if (!tabs.includes(t)) return true;
    if (t === active) enforceActive();
    deOf(t)?.flush?.();
    if (deOf(t)?.dirty()) {
      await activate(t, { focus: false });
      const r = await ask('Do you want to save the changes to ' + t.name + '?', [['Save', 'save'], ["Don't save", 'discard'], ['Cancel', 'cancel']]);
      if (r === 'cancel') { t.de?.nav?.textarea?.focus(); return false; }
      if (r === 'save') { if (!await saveTab(t, { pick: !(t.primary ? session.npHandle : t.handle), reload: false })) return false; }
      else draftSave(t, null);
    }
    removeTab(t); return true;
  }
  function removeTab(t) {
    const i = tabs.indexOf(t); if (i < 0) return;
    clearTimeout(t.timer); const de = deOf(t), wasActive = t === active;
    if (wasActive) session.docEdit = null;
    tabs.splice(i, 1); if (!t.primary) t.host.remove(); else c.style.display = 'none';
    try { de?.destroy(); } catch {}
    if (!tabs.length) { stateOff = true; try { localStorage.removeItem(TABS); } catch {} stage.classList.remove('hnp-sec'); renderTabs(true); document.getElementById('stop')?.click(); return; }
    if (wasActive) activate(tabs[Math.min(i, tabs.length - 1)]); else renderTabs(true);
  }
  async function closeAll() { for (const t of [...tabs]) if (!await closeTab(t)) return false; return true; }
  function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
  const setHandle = (t, hnd) => { t.handle = hnd; if (t.primary) session.npHandle = hnd; };
  // Write a tab's document: to its file handle when there is one (or the user picks one), otherwise the browser downloads the new file.
  async function saveTab(t, { pick = false, reload = true } = {}) {
    const de = deOf(t); if (!de) return true; de.flush();
    let hnd = pick ? null : (t.primary ? session.npHandle : t.handle) || null;
    if (!hnd && typeof globalThis.showSaveFilePicker === 'function') {
      try { hnd = await globalThis.showSaveFilePicker({ suggestedName: t.name, excludeAcceptAllOption: true, types: [{ accept: { 'application/octet-stream': ['.' + (rawExt(t.name) || 'txt')] } }] }); }
      catch (e) { if (e?.name === 'AbortError') return false; hnd = null; }
    }
    try {
      const prog = p => say('Saving… ' + p + '%', 1500);
      if (hnd) {
        const w = await hnd.createWritable(); let ok = false;
        try { await de.exportTo({ format: 'same', onChunk: u => w.write(u), onProgress: prog }); await w.close(); ok = true; } finally { if (!ok) await w.abort().catch(() => {}); }
        setHandle(t, hnd);
      } else { const parts = []; await de.exportTo({ format: 'same', onChunk: u => { parts.push(u); }, onProgress: prog }); download(new Blob(parts, { type: 'application/octet-stream' }), t.name); }
      de.markSaved(); draftSave(t, null); say(hnd ? 'Saved: ' + hnd.name : 'Download requested: ' + t.name, 3000);
      if (hnd && reload && hnd.name === t.file.name) { const f = await hnd.getFile(); if (tabs.length === 1) openFile?.(f); else await reloadTab(t, f); } // the open file was just replaced: show the saved one
      return true;
    } catch (e) { console.warn('[HMP] Save failed', e); say(e?.friendly ? e.message : 'The file could not be saved. Try Save as… and pick another place.', 6000); return false; }
  }
  // The same tab with a new editor on `f` (after a save, or File > Reopen with encoding): the old editor and its edits are dropped.
  async function reloadTab(t, f, extra = {}) {
    const old = deOf(t); t.file = f; t.name = f.name; t.untitled = false; t.view = null; t.noted = false; if (t === active) session.docEdit = null;
    try { old?.destroy(); } catch {} t.de = null;
    await startTab(t, extra);
    if (t === active && t.de) { session.docEdit = t.de; await t.de.nav.show(0); t.de.nav.caretTo(0); }
    renderTabs(true); refresh(true);
  }
  async function saveNow() {
    const t = active, de = getEdit(); de?.flush?.();
    if (!de || !de.dirty()) { say('Nothing to save yet. Click in the text and type to make a change.', 3000); return; }
    if (t.primary && !session.npHandle) { saveAs(); return; } // the Save As window (with its encoding and line ending rows)
    if (!await saveTab(t, { pick: !t.primary && !t.handle }) && t.primary && session.npHandle) { session.npHandle = null; saveAs(); }
  }
  function saveAsNow() { if (active.primary) saveAs(); else saveTab(active, { pick: true }); }
  session.onSavedAs = hnd => { session.npHandle = hnd; primary.handle = hnd; };
  const saveAsCapture = e => { if (!live() || active.primary) return; e.preventDefault(); e.stopImmediatePropagation(); saveTab(active, { pick: true }); }; // the Save As button belongs to the tab in front
  const onUnload = e => { if (tabs.some(t => deOf(t)?.dirty())) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload); window.addEventListener('pagehide', onHide); document.addEventListener('visibilitychange', onHide);

  // ---- File > Reopen with encoding ----
  const rePanel = panel('hnp-reopen', 'Reopen with encoding'), reSel = h('select', { id: 'hnp-reopen-enc', 'aria-label': 'Encoding' }, ...[['auto', 'Auto-detect'], ...sourceEncodings.slice(1).map(k => [k, encodingNames[k] || k])].map(([k, t]) => h('option', { value: k }, t)));
  const reOk = h('button', { type: 'button', id: 'hnp-reopen-ok' }, 'Reopen'), reNo = h('button', { type: 'button' }, 'Cancel'), reMsg = h('div', { class: 'hnp-msg', role: 'status' });
  rePanel.append(h('h3', {}, 'Reopen with encoding'), h('p', {}, 'Reads this file again and decodes it with the encoding you choose. Use it when letters look wrong.'), h('label', { class: 'hnp-row' }, h('span', {}, 'Encoding'), reSel), reMsg, h('div', { class: 'hnp-btns' }, reOk, reNo));
  async function openReopen() {
    if (active.untitled) { say('A new document has no file to reopen.', 3000); return; }
    const de = await editor(); reMsg.textContent = de?.dirty() ? 'You have unsaved changes in this tab. Reopening drops them.' : '';
    reSel.value = de?.nav?.sourceEncoding?.encoding && sourceEncodings.includes(de.nav.sourceEncoding.encoding) ? de.nav.sourceEncoding.encoding : 'auto';
    showPanel(rePanel); reSel.focus();
  }
  async function doReopen() {
    const t = active, de = await editor(); if (!de) return;
    if (de.dirty() && await ask('Reopening reads "' + t.name + '" again and drops your unsaved changes in this tab. Reopen anyway?', [['Reopen anyway', 'ok'], ['Cancel', 'cancel']]) !== 'ok') { showPanel(rePanel); return; }
    closePanel(false); draftSave(t, null); const k = reSel.value;
    try { await reloadTab(t, t.file, { sourceEncoding: k === 'auto' ? undefined : k }); say('Reopened as ' + (k === 'auto' ? 'auto-detected ' : '') + encLabel(getEdit()?.nav?.saveOpts || { encoding: 'utf-8' }), 4000); }
    catch (e) { console.warn('[HMP] Reopen failed', e); say('This file could not be reopened with that encoding.', 5000); }
  }
  reOk.onclick = doReopen; reNo.onclick = () => closePanel(); rePanel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel(); } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); doReopen(); } });

  // ---- Tab / Shift+Tab ----
  function tabKey(ta, shift) {
    const ed = C.tabEdit(ta.value, ta.selectionStart, ta.selectionEnd, shift);
    if (!ed || (ed.from === ed.to && !ed.insert)) return;
    ta.setSelectionRange(ed.from, ed.to);
    if (ed.insert) insert(ta, ed.insert); else { let ok = false; try { ok = document.execCommand('delete'); } catch {} if (!ok) { ta.setRangeText('', ed.from, ed.to, 'end'); fireInput(ta); } }
    ta.setSelectionRange(ed.start, ed.end);
  }
  async function tabMenu(shift) { const ta = taOf(await editor()); if (ta) { ta.focus(); tabKey(ta, shift); } }

  // ---- ? sheet ----
  const KEY_GROUPS = [
    { name: 'Tabs', items: [['Ctrl+N / Ctrl+T', 'New tab'], ['Ctrl+O', 'Open files in new tabs'], ['Ctrl+PageDown / Ctrl+Tab', 'Next tab'], ['Ctrl+PageUp / Ctrl+Shift+Tab', 'Previous tab'], ['Ctrl+1 … Ctrl+8', 'Go to that tab'], ['Ctrl+9', 'Go to the last tab'], ['Ctrl+F4 / Ctrl+W', 'Close tab (your browser may keep Ctrl+W, Ctrl+T and Ctrl+Tab for itself: use the × on the tab or the File menu)']] },
    { name: 'File', items: [['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save as…'], ['Ctrl+P', 'Print']] },
    { name: 'Edit', items: [['Ctrl+Z', 'Undo (each tab has its own history)'], ['Ctrl+Y', 'Redo'], ['Ctrl+X / Ctrl+C / Ctrl+V', 'Cut / copy / paste'], ['Ctrl+A', 'Select all'], ['F5', 'Insert time and date'], ['Tab', 'Insert a tab; with several lines selected, indent them'], ['Shift+Tab', 'Outdent the selected lines, or remove one tab before the caret'], ['Esc, then Tab', 'Leave the text box']] },
    { name: 'Find', items: [['Ctrl+F', 'Find'], ['F3 / Shift+F3', 'Find next / previous'], ['Ctrl+H', 'Replace'], ['Ctrl+G', 'Go to line']] },
    { name: 'View', items: [['Ctrl+Plus / Ctrl+Minus', 'Zoom in / out'], ['Ctrl+0', 'Restore default zoom'], ['Ctrl+mouse wheel', 'Zoom']] },
  ];
  let keysApi = null;
  const loadKeys = async () => {
    if (!globalThis.HmpEditorShortcuts) await new Promise(r => { const sc = document.createElement('script'); sc.src = new URL('../../hmp-editor-shortcuts.js?v=d1f48738', import.meta.url).href; sc.onload = sc.onerror = r; document.head.append(sc); });
    if (!keysApi && !dead && globalThis.HmpEditorShortcuts) keysApi = globalThis.HmpEditorShortcuts.attach({ dialog: stage, title: 'Text editor', groups: KEY_GROUPS });
    return keysApi;
  };
  async function openKeys() { (await loadKeys())?.open(); }

  // ---- Save As dialog: encoding and line ending rows ----
  function saveAsRows() {
    const form = document.getElementById('save-as-form'); if (!form) return;
    let rows = document.getElementById('hnp-saveas-rows');
    const de = getEdit(), nav = de?.nav;
    if (!nav) { if (rows) rows.hidden = true; return; }
    if (!rows) {
      const se = h('select', { id: 'hnp-sa-enc', 'aria-label': 'Encoding' }, ...ENC_ITEMS.map(([k, t]) => h('option', { value: k }, t))), sl = h('select', { id: 'hnp-sa-eol', 'aria-label': 'Line ending' }, ...Object.entries(C.EOL_NAMES).map(([k, t]) => h('option', { value: k }, t)));
      rows = h('div', { id: 'hnp-saveas-rows' }, h('p', {}, h('label', { for: 'hnp-sa-enc' }, 'Encoding '), se), h('p', {}, h('label', { for: 'hnp-sa-eol' }, 'Line ending '), sl));
      document.getElementById('save-as-format')?.closest('p')?.after(rows);
      se.onchange = async () => { const d = getEdit(); if (!d?.nav) return; await setEncoding(d, se.value); const st = document.getElementById('save-as-status'); if (st) st.textContent = ''; };
      sl.onchange = () => { getEdit()?.nav?.setSaveOptions({ eol: sl.value }); refresh(true); };
    }
    rows.hidden = false; rows.querySelector('#hnp-sa-enc').value = encKey(nav.saveOpts); rows.querySelector('#hnp-sa-eol').value = nav.saveOpts.eol;
  }
  const saveAsBtn = document.getElementById('file-save-as'), onSaveAsClick = () => setTimeout(saveAsRows, 30);
  saveAsBtn?.addEventListener('click', onSaveAsClick);

  // ---- drafts (one per tab) ----
  function scheduleDraft(t) {
    clearTimeout(t.timer);
    t.timer = setTimeout(() => { t.timer = 0; writeDraft(t); }, 1500);
  }
  function writeDraft(t) {
    const de = deOf(t); if (!de?.dirty()) return;
    const data = de.nav.dump(), chars = data.reduce((a, x) => a + x[1].length, 0), sig = data.map(x => x[0] + ':' + x[1].length + ':' + x[1].slice(0, 32) + x[1].slice(-32)).join('|');
    if (chars > MAX_DRAFT) { if (!t.noted) { t.noted = true; say('This file is too large to keep a backup of your unsaved changes. Please save soon.', 6000); } return; }
    if (sig !== t.draftSig) { t.draftSig = sig; if (!draftSave(t, { t: Date.now(), d: data, o: { ...de.nav.saveOpts } }) && !quotaNoted) { quotaNoted = true; say('Your browser has no room left to keep a backup of your unsaved changes. Please save soon.', 6000); } }
  }
  // ---- the set of open tabs survives a reload ----
  // Only light facts are stored here (name, size, cursor, scroll, encoding, which part is open): never file content. The unsaved text itself
  // lives in the per-tab drafts above (capped at MAX_DRAFT each), and a huge file keeps nothing but its identity and window position.
  const tabInfo = t => {
    const de = deOf(t), nav = de?.nav, ta = t === active ? nav?.textarea : null, v = ta ? { s: ta.selectionStart, e: ta.selectionEnd, top: ta.scrollTop, left: ta.scrollLeft } : t.view;
    return { name: t.name, size: t.file.size, mt: t.file.lastModified, un: !!t.untitled, n: nav?.sections || 1, k: nav?.cur || 0, dirty: !!de?.dirty(), dk: draftKeyT(t), v: v || null, o: nav ? { encoding: nav.saveOpts.encoding, bom: nav.saveOpts.bom, eol: nav.saveOpts.eol } : null };
  };
  function saveState() {
    if (dead || hold || stateOff) return;
    try { const j = JSON.stringify({ v: 1, a: tabs.indexOf(active), tabs: tabs.map(tabInfo) }); if (j !== stateJson) { stateJson = j; localStorage.setItem(TABS, j); } } catch {}
  }
  function onHide() { if (document.visibilityState === 'hidden' || document.visibilityState === undefined) { for (const t of tabs) { try { writeDraft(t); } catch {} } saveState(); } }
  async function doRestore(st, rest, drafts) {
    const made = [];
    for (const e of rest) {
      const d = drafts[e.dk]; if (!d) continue;
      let name = e.name; while (tabs.some(x => x.name === name)) name = name.replace(/(\.[^.]*)?$/, m => ' (recovered)' + m);
      const f = new File([], name, { type: 'text/plain', lastModified: 0 }); f.hmpNewDoc = true;
      const t = await openTab(f, { untitled: true, recovered: true }); if (!t?.de?.nav) continue;
      try { await t.de.nav.restore(d.d); if (d.o) t.de.nav.setSaveOptions({ encoding: d.o.encoding, bom: d.o.bom, ...(d.o.eolSet ? { eol: d.o.eol } : {}) }); } catch {}
      if (draftKeyT(t) !== e.dk) draftDrop(e.dk); // the text now lives in this tab (and its own draft), not in the old file's slot
      t.draftSig = ''; writeDraft(t); made.push([t, e]);
    }
    if (!made.length) return 0;
    const target = (made.find(([, e]) => e.i === st.a) || made[made.length - 1])[0];
    await activate(target, { focus: false });
    for (const [t, e] of made) t.view = e.v ? { ...e.v } : null;
    await activate(target); renderTabs(true);
    warn('Brought back ' + made.length + (made.length === 1 ? ' tab' : ' tabs') + ' with your unsaved text. The original ' + (made.length === 1 ? 'file is' : 'files are') + ' not reattached (the browser does not allow that): Save asks where to put each one.');
    return made.length;
  }
  function planRestore() { // once per page load: ask, never decide for the user
    if (offeredThisLoad) return; offeredThisLoad = true;
    let st = null; try { st = JSON.parse(localStorage.getItem(TABS) || 'null'); } catch {}
    if (!st || !Array.isArray(st.tabs)) return;
    const drafts = draftsAll(), same = e => !e.un && e.name === file.name && e.size === file.size && e.mt === file.lastModified, rest = [], other = []; let clean = 0;
    st.tabs.forEach((e, i) => {
      if (!e || typeof e.name !== 'string' || same(e)) return; e.i = i; const d = drafts[e.dk];
      if (d && Array.isArray(d.d) && d.d.length) (e.n <= 1 && d.d.every(x => x[0] === 0) ? rest : other).push(e); else clean++;
    });
    if (!rest.length && !other.length) return;
    hold = true; let chose = false, res; gate = new Promise(r => { res = r; });
    const release = () => { hold = false; res(); gate = null; };
    const names = l => l.map(e => e.name).join(', ');
    const text = (rest.length ? 'Last time you also had ' + names(rest) + ' open with unsaved text. Bring ' + (rest.length === 1 ? 'it' : 'them') + ' back?' : '')
      + (other.length ? (rest.length ? ' ' : '') + names(other) + (other.length === 1 ? ' is a large file with unsaved changes: open it again (File > Open) and you can get them back.' : ' are large files with unsaved changes: open them again (File > Open) and you can get them back.') : '')
      + (clean ? ' (' + clean + ' unchanged ' + (clean === 1 ? 'tab was' : 'tabs were') + ' not kept: open ' + (clean === 1 ? 'it' : 'them') + ' again from File > Open.)' : '');
    warn(text, rest.length ? [['Bring back ' + (rest.length === 1 ? 'the tab' : rest.length + ' tabs'), async () => { chose = true; try { await doRestore(st, rest, drafts); } catch (e) { console.warn('[HMP] Tab restore failed', e); } release(); }], ['Start fresh', () => { chose = true; try { localStorage.removeItem(TABS); } catch {} release(); }]] : [], () => { if (!chose) release(); });
    if (!rest.length) { chose = true; release(); } // nothing to bring back: just a hint, the file's own draft offer may follow
  }
  const afterGate = f => (gate ? gate.then(f) : f());
  async function offerDraft(t) {
    const de = deOf(t), d = t.untitled ? null : draftLoad(t.file); if (!de || !d || !Array.isArray(d.d) || de.dirty()) return;
    warn('You have unsaved changes from your last visit to ' + (tabs.length > 1 ? t.name + '.' : 'this file.'), [['Restore them', async () => { try { await de.nav.restore(d.d); if (d.o) de.nav.setSaveOptions({ encoding: d.o.encoding, bom: d.o.bom, ...(d.o.eolSet ? { eol: d.o.eol } : {}) }); } catch {} refresh(true); }], ['Discard them', () => draftSave(t, null)]]);
  }

  // ---- keyboard ----
  const onKey = e => {
    if (!live() || e.isComposing || document.querySelector(MODAL)) return;
    const t = e.target; if (t && t !== document.body && !stage.contains(t)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key, lk = k.toLowerCase(), inTa = !!t?.matches?.('textarea.hde-text'), wasFree = tabFree;
    tabFree = k === 'Escape' && inTa; // Esc, then Tab: the Tab key leaves the text box (keyboard users must not get stuck)
    let run = null;
    if (mod && !e.altKey) {
      if (lk === 'f' && !e.shiftKey) { if (api.preferFind()) run = () => openFind(false); } else if (lk === 'h' && !e.shiftKey) run = () => openFind(true);
      else if (lk === 'g' && !e.shiftKey) run = () => openGoto(); else if ((lk === 'n' || lk === 't') && !e.shiftKey) run = () => newDoc();
      else if (lk === 'o' && !e.shiftKey) run = () => openFiles(); else if (lk === 'w' && !e.shiftKey || lk === 'f4') run = () => closeTab(active);
      else if (lk === 'pagedown' || (lk === 'tab' && !e.shiftKey)) run = () => stepTab(1); else if (lk === 'pageup' || lk === 'tab') run = () => stepTab(-1);
      else if (/^[1-9]$/.test(k) && !e.shiftKey) run = () => { const i = k === '9' ? tabs.length - 1 : Number(k) - 1; if (tabs[i]) activate(tabs[i]); };
      else if (lk === 's') run = e.shiftKey ? () => saveAs() : () => saveNow();
      else if (k === '+' || k === '=' || e.code === 'NumpadAdd') run = () => zoom(1); else if (k === '-' || k === '_' || e.code === 'NumpadSubtract') run = () => zoom(-1); else if (k === '0' || e.code === 'Numpad0') run = () => zoom(0);
    } else if (!mod && !e.altKey) {
      if (k === 'F3') run = () => findNext(e.shiftKey ? 'up' : 'down'); else if (k === 'F5' && !e.shiftKey) run = () => timeDate();
      else if (k === 'Tab' && inTa && !t.readOnly && !wasFree) run = () => tabKey(t, e.shiftKey);
    }
    if (!run) return;
    e.preventDefault(); e.stopImmediatePropagation(); run();
  };
  document.addEventListener('keydown', onKey, true);
  const onWheel = e => { if (!(e.ctrlKey || e.metaKey) || !live()) return; e.preventDefault(); e.stopPropagation(); zoom(e.deltaY < 0 ? 1 : -1); };
  c.addEventListener('wheel', onWheel, { passive: false, capture: true });
  const onDoc = e => { if (openPop && !e.target.closest?.('.hnp-pop,.hnp-menubar,.hnp-status')) { closePop(); openPop?.pop?.remove(); } document.querySelectorAll('.hnp-pop').forEach(p => { if (!openPop || p !== openPop.pop) p.remove(); }); };
  document.addEventListener('pointerdown', onDoc, true);

  // ---- mount ----
  stage.insertBefore(menubar, c); menubar.before(tabbar); stage.insertBefore(notice, c); stage.classList.add('hnp-on'); c.after(statusbar); stage.append(fPanel, gPanel, ftPanel, rePanel, askPanel, openInput);
  title.textContent = file.name; renderTabs(true); applyChrome(); loadKeys();
  saveAsBtn?.addEventListener('click', saveAsCapture, true);
  timer = setInterval(() => { refresh(false); if (++tick % 6 === 0) saveState(); }, 250);
  const api = {
    tabs, activate, openTab, closeTab, openKeys, openReopen, stepTab, openFiles, saveTab, get active() { return active; },
    openFind: () => openFind(false), preferFind: () => active.file.size <= AUTO_BEGIN || !!getEdit()?.open, openReplace: () => openFind(true), openGoto, openFont, find, findNext, newDoc, saveNow, zoom, settings: S, refresh,
    destroy() {
      for (const t of tabs) { clearTimeout(t.timer); if (t !== active) { try { writeDraft(t); } catch {} } } if (!stateOff) { try { saveState(); } catch {} } // a tab you did not look at last is not lost either
      dead = true; clearInterval(timer); clearTimeout(noticeTimer); obs.disconnect(); window.removeEventListener('beforeunload', onUnload); window.removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onHide); saveAsBtn?.removeEventListener('click', saveAsCapture, true);
      for (const t of tabs) if (!t.primary) { try { t.de?.destroy(); } catch {} t.host?.remove(); }
      c.style.display = ''; if (session.docEdit && tabs.some(t => !t.primary && t.de === session.docEdit)) session.docEdit = null; document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDoc, true);
      c.removeEventListener('wheel', onWheel, true); saveAsBtn?.removeEventListener('click', onSaveAsClick); document.getElementById('hnp-saveas-rows')?.remove();
      for (const e of [tabbar, menubar, notice, statusbar, fPanel, gPanel, ftPanel, rePanel, askPanel, openInput]) e.remove(); stage.classList.remove('hnp-sec'); document.querySelectorAll('.hnp-pop').forEach(p => p.remove()); stage.classList.remove('hnp-on'); c.classList.remove('hnp-plain');
    },
  };
  session.notepad = api;
  session.controller?.signal.addEventListener('abort', () => api.destroy(), { once: true });
  planRestore();
  // A plain text file of moderate size opens straight into the typing surface (like Notepad); code and huge files start editing on the first click.
  if (autoBegin && file.size <= AUTO_BEGIN) editor().then(async de => { if (de?.nav && live()) { primary.de = de; await de.nav.show(0); for (const ta of c.querySelectorAll('textarea.hde-text')) { applyView(ta); try { ta.setSelectionRange(0, 0); ta.scrollTop = 0; } catch {} } afterGate(() => offerDraft(primary)); refresh(true); } }).catch(() => {});
  else begin && getEdit() && afterGate(() => offerDraft(primary));
  return api;
}
