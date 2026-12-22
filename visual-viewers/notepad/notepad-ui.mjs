// Notepad for text files: File / Edit / View menus, Find + Replace, Go To, Font, zoom, word wrap, a Windows-style status bar,
// Save with encoding + line ending, and drafts of unsaved changes. It drives the text editor of doc-edit.mjs (the typing surface
// laid over the viewer) through its `nav` object; the logic lives in notepad-core.mjs (find / replace / position / line endings) and
// code/encoding.mjs (encodings). Loaded only when a text or code file is opened; nothing here grows with the file.
import * as C from './notepad-core.mjs?v=223';
import { encodingNames } from '../code/encoding.mjs?v=223';

const KEY = 'hmp.notepad.v1', DRAFTS = 'hmp.notepad.drafts.v1', MAX_DRAFT = 1000000, AUTO_BEGIN = 32 * 1024 * 1024, MODAL = 'dialog[open]:not(#playlist):not(.hmp-offline-banner)';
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
#hmp-visual-stage.hnp-on>.hnp-bar{height:auto;width:100%}
#hmp-visual-stage.hnp-on>.hnp-panel{height:auto;width:min(440px,calc(100% - 24px))}
#hmp-visual-stage.hnp-on>div:not(.hnp-bar):not(.hmp-editbar):not(.hnp-panel):not(#hmp-docfind){flex:1 1 0;min-height:0;height:auto}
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
.hnp-panel{position:absolute;right:16px;top:36px;z-index:30;background:#f7f7f7;color:#111;border:1px solid #aaa;border-radius:5px;box-shadow:0 4px 16px #0005;padding:10px 12px;font:13px "Segoe UI",system-ui,sans-serif;width:min(440px,calc(100% - 24px));box-sizing:border-box}
.hnp-panel[hidden]{display:none}.hnp-panel h3{margin:0 0 8px;font:600 13px "Segoe UI",system-ui,sans-serif}
.hnp-panel label.hnp-row{display:flex;align-items:center;gap:8px;margin:4px 0}.hnp-panel label.hnp-row>span{width:90px;flex:none}.hnp-panel input[type=text],.hnp-panel input[type=number],.hnp-panel select{flex:1 1 auto;min-width:0;font:inherit;padding:4px 6px;min-height:30px;box-sizing:border-box}
.hnp-opts{display:flex;flex-wrap:wrap;gap:2px 14px;margin:6px 0}.hnp-opts label{display:flex;align-items:center;gap:4px;min-height:26px}
.hnp-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.hnp-btns button{font:inherit;padding:4px 12px;min-height:32px}
.hnp-msg{min-height:18px;margin-top:6px;color:#333}.hnp-sample{border:1px solid #bbb;background:#fff;padding:10px;margin:6px 0;min-height:48px;overflow:hidden}
.hnp-notice{flex:none;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#fff4ce;color:#3d3000;border-top:1px solid #e6d38a;padding:5px 12px;font:13px "Segoe UI",system-ui,sans-serif}.hnp-notice[hidden]{display:none}.hnp-notice button{font:inherit;padding:2px 10px;min-height:28px}
.hnp-plain [data-hl-backdrop]{display:none!important}.hnp-plain textarea.hl-themed{color:#e0e5ee!important;background:#141923!important;padding:8px!important}
@media (max-width:600px){#hmp-visual-stage.hnp-on>.hnp-panel{width:auto}.hnp-bar>button.hnp-m{min-height:42px;padding:6px 14px}.hnp-pop button{min-height:42px}.hnp-panel{right:6px;left:6px;width:auto}.hnp-status>*{padding:6px 8px}}
@media print{.hnp-bar,.hnp-panel,.hnp-notice{display:none!important}}`;
  document.head.append(st);
}
const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); } e.append(...kids); return e; };

// ---- drafts: unsaved changes survive a reload (small files only; the file itself is never touched) ----
const draftKey = f => f.name + '|' + f.size + '|' + f.lastModified;
function draftLoad(f) { try { const all = JSON.parse(localStorage.getItem(DRAFTS) || '{}'); return all[draftKey(f)] || null; } catch { return null; } }
function draftSave(f, data) {
  try {
    const all = JSON.parse(localStorage.getItem(DRAFTS) || '{}'), k = draftKey(f);
    if (data) { delete all[k]; all[k] = data; } else delete all[k];
    for (const old of Object.keys(all).slice(0, -8)) delete all[old]; // keep the last few
    localStorage.setItem(DRAFTS, JSON.stringify(all)); return true;
  } catch { return false; }
}

export function attachNotepad({ session, stage, begin, getEdit, saveAs, openFile, note, autoBegin = false }) {
  css();
  const c = session.container, file = session.file, S = loadSettings();
  let dead = false, panelOpen = null, lastFind = { q: '', matchCase: false, wholeWord: false, wrap: true, regex: false, dir: 'down' }, repl = '', timer = 0, draftTimer = 0, lastKey = '', lastDirty = null, draftNote = false;
  const save = () => saveSettings(S);
  const live = () => !dead && c.isConnected;

  // ---- editor access ----
  async function editor() { // the text editor, with the typing surface on screen
    const de = await begin(); if (!de?.nav) return null;
    if (!de.nav.textarea && de.nav.sections) await de.nav.show(de.nav.cur);
    return de;
  }
  const taOf = de => de?.nav?.textarea || null;
  const say = (t, ms) => note?.(t, ms);
  const fireInput = ta => ta.dispatchEvent(new Event('input', { bubbles: true }));
  function insert(ta, text) { ta.focus(); let ok = false; try { ok = document.execCommand('insertText', false, text); } catch {} if (!ok) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); fireInput(ta); } }

  // ---- notice strip (friendly warnings with an optional button) ----
  const notice = h('div', { class: 'hnp-notice hnp-bar', hidden: true, role: 'status' });
  let noticeTimer = 0;
  function warn(text, actions = []) {
    notice.replaceChildren(h('span', {}, text), ...actions.map(([t, f]) => h('button', { type: 'button', onclick: () => { notice.hidden = true; f(); } }, t)), h('button', { type: 'button', onclick: () => { notice.hidden = true; } }, 'Dismiss'));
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
      { t: 'New', k: 'Ctrl+N', f: () => newDoc() }, { t: 'Open…', k: 'Ctrl+O', f: () => document.getElementById('midi')?.click() }, '-',
      { t: 'Save', k: 'Ctrl+S', f: () => saveNow() }, { t: 'Save as…', k: 'Ctrl+Shift+S', f: () => saveAs() }, '-',
      { t: 'Print…', k: 'Ctrl+P', f: () => globalThis.hmpPrint?.open() }, { t: 'Close', f: () => document.getElementById('stop')?.click() },
    ],
    Edit: () => [
      { t: 'Undo', k: 'Ctrl+Z', on: () => !!getEdit()?.canUndo(), f: () => getEdit()?.undo() }, { t: 'Redo', k: 'Ctrl+Y', on: () => !!getEdit()?.canRedo(), f: () => getEdit()?.redo() }, '-',
      { t: 'Cut', k: 'Ctrl+X', f: () => clip('cut') }, { t: 'Copy', k: 'Ctrl+C', f: () => clip('copy') }, { t: 'Paste', k: 'Ctrl+V', f: () => paste() }, { t: 'Delete', k: 'Del', f: () => clip('delete') }, '-',
      { t: 'Find…', k: 'Ctrl+F', f: () => openFind(false) }, { t: 'Find next', k: 'F3', f: () => findNext('down') }, { t: 'Find previous', k: 'Shift+F3', f: () => findNext('up') },
      { t: 'Replace…', k: 'Ctrl+H', f: () => openFind(true) }, { t: 'Go to…', k: 'Ctrl+G', on: () => !S.wrap, f: () => openGoto() }, '-',
      { t: 'Select all', k: 'Ctrl+A', f: () => selectAll() }, { t: 'Time/Date', k: 'F5', f: () => timeDate() },
    ],
    View: () => [
      { t: 'Zoom in', k: 'Ctrl+Plus', f: () => zoom(1) }, { t: 'Zoom out', k: 'Ctrl+Minus', f: () => zoom(-1) }, { t: 'Restore default zoom', k: 'Ctrl+0', f: () => zoom(0) }, '-',
      { t: 'Font…', f: () => openFont() }, { t: 'Status bar', ck: () => S.status, f: () => { S.status = !S.status; save(); applyChrome(); } }, { t: 'Word wrap', ck: () => S.wrap, f: () => { S.wrap = !S.wrap; save(); applyAll(); if (S.wrap) panelOpen === goto && closePanel(); } },
    ],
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
    const dirty = !!de?.dirty(); if (dirty !== lastDirty || force) { lastDirty = dirty; title.textContent = (dirty ? '● ' : '') + file.name; }
    if (de && dirty) scheduleDraft(de); else if (!dirty && lastDirty === false) {}
  }
  function applyChrome() { statusbar.hidden = !S.status; refresh(true); }

  // ---- view: font, zoom, word wrap (applied to every typing surface that appears) ----
  function applyView(ta) {
    const f = S.font, plain = S.wrap || S.zoom !== 100 || !!f.family || f.style !== 'Regular' || !!f.size;
    c.classList.toggle('hnp-plain', plain);
    ta.wrap = S.wrap ? 'soft' : 'off'; ta.style.whiteSpace = S.wrap ? 'pre-wrap' : 'pre'; ta.style.overflowX = S.wrap ? 'hidden' : 'auto';
    for (const k of ['fontFamily', 'fontStyle', 'fontWeight', 'fontSize']) ta.style[k] = '';
    if (plain) { const css = C.fontCss({ family: f.family, style: f.style, size: f.size || 10.5 }, S.zoom); for (const [k, v] of Object.entries(css)) if (v) ta.style[k] = v; if (!f.family) ta.style.fontFamily = ''; }
    ta.setAttribute('aria-label', (ta.getAttribute('aria-label') || 'Text').replace(/^Text editor, |^/, ''));
  }
  function applyAll() { for (const ta of c.querySelectorAll('textarea.hde-text')) applyView(ta); refresh(true); if (!getEdit()) editor(); }
  const obs = new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('textarea.hde-text')) applyView(n); else n.querySelectorAll?.('textarea.hde-text').forEach(applyView); } });
  obs.observe(c, { childList: true, subtree: true });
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
    const ta = taOf(getEdit()), sel = ta && ta.selectionEnd > ta.selectionStart && !/\n/.test(ta.value.slice(ta.selectionStart, ta.selectionEnd)) ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
    if (sel) fq.value = sel; else if (!fq.value) fq.value = lastFind.q;
    rRow.hidden = bRep.hidden = bAll.hidden = !withReplace; fPanel.querySelector('h3').textContent = withReplace ? 'Replace' : 'Find'; fmsg.textContent = '';
    showPanel(fPanel); fq.focus(); fq.select(); if (!getEdit()) editor().then(() => { if (panelOpen === fPanel) fq.focus(); });
  }
  async function find(dir, keepFocus = true) {
    const q = fq.value || lastFind.q; if (!q) { openFind(false); return null; }
    const de = await editor(); if (!de) return null; const nav = de.nav; nav.sync();
    const ta = nav.textarea, o = findOpts(); lastFind = { ...lastFind, q, ...o, dir };
    const from = ta ? { k: nav.cur, off: dir === 'down' ? ta.selectionEnd : ta.selectionStart } : { k: 0, off: 0 };
    const r = await C.findAcross({ count: nav.sections, read: nav.read, from, query: q, dir, ...o });
    if (r?.error) { fmsg.textContent = 'That is not a valid pattern. Check the regular expression.'; say(fmsg.textContent, 4000); return null; }
    if (!r) { fmsg.textContent = C.notFoundMessage(q); say(fmsg.textContent, 3000); return null; }
    if (r.k !== nav.cur || !nav.textarea) await nav.show(r.k);
    nav.caretTo(r.start, r.end - r.start);
    fmsg.textContent = r.wrapped ? 'Search wrapped around the ' + (dir === 'down' ? 'end' : 'start') + ' of the file.' : '';
    if (keepFocus && panelOpen === fPanel) fq.focus();
    return r;
  }
  const findNext = dir => { if (!fq.value && !lastFind.q) return openFind(false); fq.value ||= lastFind.q; return find(dir, false); };
  async function replaceOne() {
    const de = await editor(); if (!de) return; const nav = de.nav; nav.sync(); const ta = nav.textarea; if (!ta) return;
    const o = findOpts(), q = fq.value, rep = C.replacementFor(ta.value, ta.selectionStart, ta.selectionEnd, q, fr.value, o);
    if (rep !== null) { ta.setRangeText(rep, ta.selectionStart, ta.selectionEnd, 'end'); fireInput(ta); nav.sync(); }
    await find('down');
  }
  async function replaceEverywhere() {
    const q = fq.value; if (!q) return;
    const de = await editor(); if (!de) return; const nav = de.nav; nav.sync(); const o = findOpts(), items2 = [];
    fmsg.textContent = 'Replacing…';
    const r = await C.replaceAllAcross({ count: nav.sections, read: nav.read, write: async (k, t) => { items2.push([k, t]); }, query: q, repl: fr.value, maxSections: nav.maxNewSections(), maxChars: 32 * 1024 * 1024, ...o });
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

  // ---- file: new / save ----
  function newDoc() { const f = new File([], 'Untitled.txt', { type: 'text/plain', lastModified: 0 }); f.hmpNewDoc = true; openFile?.(f); }
  async function saveNow() {
    const de = getEdit(); de?.flush?.();
    if (!de || !de.dirty()) { say('Nothing to save yet. Click in the text and type to make a change.', 3000); return; }
    const hnd = session.npHandle;
    if (!hnd) { saveAs(); return; }
    try {
      const w = await hnd.createWritable(); let ok = false;
      try { await de.exportTo({ format: 'same', onChunk: u => w.write(u), onProgress: p => say('Saving… ' + p + '%', 1500) }); await w.close(); ok = true; } finally { if (!ok) await w.abort().catch(() => {}); }
      de.markSaved(); draftSave(file, null); say('Saved: ' + hnd.name, 3000);
      if (hnd.name === file.name) { const f = await hnd.getFile(); openFile?.(f); } // the open file was just replaced: show the saved one
    } catch (e) { console.warn('[HMP] Save failed, using Save As', e); session.npHandle = null; saveAs(); }
  }
  session.onSavedAs = hnd => { session.npHandle = hnd; };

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

  // ---- drafts ----
  function scheduleDraft(de) {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      if (!live() || !de.dirty()) return;
      const data = de.nav.dump(), chars = data.reduce((a, x) => a + x[1].length, 0);
      if (chars > MAX_DRAFT) { if (!draftNote) { draftNote = true; say('This file is too large to keep a backup of your unsaved changes. Please save soon.', 6000); } return; }
      draftSave(file, { t: Date.now(), d: data, o: { ...de.nav.saveOpts } });
    }, 1500);
  }
  async function offerDraft(de) {
    const d = draftLoad(file); if (!d || !Array.isArray(d.d) || de.dirty()) return;
    warn('You have unsaved changes from your last visit to this file.', [['Restore them', async () => { try { await de.nav.restore(d.d); if (d.o) de.nav.setSaveOptions({ encoding: d.o.encoding, bom: d.o.bom, ...(d.o.eolSet ? { eol: d.o.eol } : {}) }); } catch {} refresh(true); }], ['Discard them', () => draftSave(file, null)]]);
  }

  // ---- keyboard ----
  const onKey = e => {
    if (!live() || e.isComposing || document.querySelector(MODAL)) return;
    const t = e.target; if (t && t !== document.body && !stage.contains(t)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key, lk = k.toLowerCase();
    let run = null;
    if (mod && !e.altKey) {
      if (lk === 'f' && !e.shiftKey) { if (api.preferFind()) run = () => openFind(false); } else if (lk === 'h' && !e.shiftKey) run = () => openFind(true);
      else if (lk === 'g' && !e.shiftKey) run = () => openGoto(); else if (lk === 'n' && !e.shiftKey) run = () => newDoc();
      else if (lk === 's') run = e.shiftKey ? () => saveAs() : () => saveNow();
      else if (k === '+' || k === '=' || e.code === 'NumpadAdd') run = () => zoom(1); else if (k === '-' || k === '_' || e.code === 'NumpadSubtract') run = () => zoom(-1); else if (k === '0' || e.code === 'Numpad0') run = () => zoom(0);
    } else if (!mod && !e.altKey) {
      if (k === 'F3') run = () => findNext(e.shiftKey ? 'up' : 'down'); else if (k === 'F5' && !e.shiftKey) run = () => timeDate();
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
  stage.insertBefore(menubar, c); stage.insertBefore(notice, c); stage.classList.add('hnp-on'); c.after(statusbar); stage.append(fPanel, gPanel, ftPanel);
  title.textContent = file.name; applyChrome();
  timer = setInterval(() => refresh(false), 250);
  const api = {
    openFind: () => openFind(false), preferFind: () => file.size <= AUTO_BEGIN || !!getEdit()?.open, openReplace: () => openFind(true), openGoto, openFont, find, findNext, newDoc, saveNow, zoom, settings: S, refresh,
    destroy() {
      dead = true; clearInterval(timer); clearTimeout(draftTimer); clearTimeout(noticeTimer); obs.disconnect(); document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDoc, true);
      c.removeEventListener('wheel', onWheel, true); saveAsBtn?.removeEventListener('click', onSaveAsClick); document.getElementById('hnp-saveas-rows')?.remove();
      for (const e of [menubar, notice, statusbar, fPanel, gPanel, ftPanel]) e.remove(); document.querySelectorAll('.hnp-pop').forEach(p => p.remove()); stage.classList.remove('hnp-on'); c.classList.remove('hnp-plain');
    },
  };
  session.notepad = api;
  session.controller?.signal.addEventListener('abort', () => api.destroy(), { once: true });
  // A plain text file of moderate size opens straight into the typing surface (like Notepad); code and huge files start editing on the first click.
  if (autoBegin && file.size <= AUTO_BEGIN) editor().then(async de => { if (de?.nav && live()) { await de.nav.show(0); for (const ta of c.querySelectorAll('textarea.hde-text')) { applyView(ta); try { ta.setSelectionRange(0, 0); ta.scrollTop = 0; } catch {} } offerDraft(de); refresh(true); } }).catch(() => {});
  else begin && getEdit() && offerDraft(getEdit());
  return api;
}
