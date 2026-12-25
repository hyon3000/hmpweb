// Paint's window: title bar, menus, the Windows Paint ribbon (simple view), the toolbox and panels (Advanced), the tool
// options bar, the status bar with zoom, the progress bar, and the dialogs for whole-picture changes.
import { h, openDialog, numberField, PALETTE, editColours, hex, parseHex, toPx, fromPx, fmtUnit } from './paint-ui.mjs?v=ff480f9c';
import { BRUSHES } from './paint-brush.mjs?v=d354ff1a';
import { SHAPES, shapePath, toPath2D } from './paint-shapes.mjs?v=967ea750';
import { GRADIENTS, PATTERNS } from './paint-fill.mjs?v=ef2b0380';
import { FILTERS } from './paint-geom.mjs?v=30277c2e';
import { BLENDS } from './paint-doc.mjs?v=87b894ff';
import { TOOL_NAMES, FONTS, css } from './paint-tools.mjs?v=6ff4752f';
import { ZOOMS } from './paint-view.mjs?v=559e5be6';
import { buildPanels, layerStyleDialog, libOperations, runLibOp, openFrames } from './paint-layers.mjs?v=fec5ddf4';
import { groupsOf } from './paint-effects.mjs?v=c1786244';

const SEP = '-';
const isNarrow = app => app.shell.root.clientWidth < 640;
// Paint's own tools, in Photoshop's order; the features' tools (ext/features.mjs, e.g. the colour picker and the magnifier)
// go in their places (after / before a tool id).
export const TOOLBOX = [
  ['move', '✥', 'V'], ['select-rect', '⬚', 'M'], ['select-ellipse', '◯', 'Shift+M'], ['select-free', '➰', 'L'], ['select-poly', '⬠', 'Shift+L'], ['wand', '✨', 'W'],
  ['crop', '⌗', 'C'], ['heal', '✚', 'J'], ['brush', '🖌', 'B'], ['pencil', '✏', 'N'], ['clone', '⎘', 'S'], ['eraser', '⌫', 'E'], ['fill', '🪣', 'K'], ['gradient', '▤', 'G'],
  ['blur', '💧︎', 'R'], ['sharpen', '△', ''], ['smudge', '☝', ''], ['dodge', '◐', 'O'], ['burn', '◑', 'Shift+O'], ['sponge', '◍', ''],
  ['pen', '✒', 'P'], ['text', 'T', 'T'], ['line', '╱', ''], ['curve', '∿', ''], ['shape', '⬟', 'U'], ['hand', '✋', 'H'],
];
// Tool groups, like Photoshop's: the toolbox shows one slot per group with the group's last-used tool, and the others in the
// slot's flyout. A feature's tool names its group with addTool({ group }); these are the groups of Paint's own tools and of
// the features' tools that came before groups. A tool without a group has a slot of its own.
export const TOOL_GROUPS = {
  move: 'move', 'select-rect': 'marquee', 'select-ellipse': 'marquee', 'select-free': 'lasso', 'select-poly': 'lasso', 'magnetic-lasso': 'lasso',
  'quick-select': 'quick-select', wand: 'quick-select', crop: 'crop', picker: 'eyedropper', measure: 'eyedropper', heal: 'healing',
  brush: 'brush', pencil: 'brush', clone: 'clone', eraser: 'eraser', fill: 'fill', gradient: 'fill', blur: 'blur', sharpen: 'blur', smudge: 'blur',
  dodge: 'dodge', burn: 'dodge', sponge: 'dodge', pen: 'pen', text: 'type', 'direct-select': 'path-select', line: 'shape', curve: 'shape', shape: 'shape',
  hand: 'hand', magnifier: 'zoom',
};
const ICON = Object.fromEntries(TOOLBOX.map(([id, i]) => [id, i]));
const iconOf = (app, id) => app.ext?.tool(id)?.icon || ICON[id] || '';
const nameOf = (app, id) => app.ext?.tool(id)?.name || TOOL_NAMES[id] || '';
const hasTool = (app, id) => !!(ICON[id] || app.ext?.tool(id));
export const groupOf = (app, id) => app.ext?.tool(id)?.group || TOOL_GROUPS[id] || null;
// The letter of a tool key that Shift+letter goes round with ('M' and 'Shift+M' -> 'm'; 'Alt+R' and '' -> '')
const keyLetter = k => { const s = String(k || '').replace(/^shift\+/i, ''); return /^[a-z]$/i.test(s) ? s.toLowerCase() : ''; };
// The toolbox slots in order: [{ group, tools: [[id, icon, key], ...] }] (every tool of a group in the slot of its first tool)
export function toolSlots(app) {
  const out = [], byGroup = new Map();
  for (const row of app.ext ? app.ext.toolbox(TOOLBOX) : TOOLBOX) {
    const g = groupOf(app, row[0]), s = g ? byGroup.get(g) : null;
    if (s) { s.tools.push(row); continue; }
    const slot = { group: g, tools: [row] }; out.push(slot); if (g) byGroup.set(g, slot);
  }
  return out;
}

export function buildShell(app) {
  const root = app.dialog;
  root.querySelector('.pt-loading')?.remove();
  const title = h('span', { class: 'pt-title' });
  const adv = h('input', { type: 'checkbox', 'aria-label': 'Advanced' });
  adv.addEventListener('change', () => app.setAdvanced(adv.checked));
  const closeBtn = h('button', { type: 'button', class: 'pt-close', 'aria-label': 'Close Paint', title: 'Close Paint', textContent: '×' });
  closeBtn.addEventListener('click', () => app.requestClose());
  const titlebar = h('div', { class: 'pt-titlebar' }, h('span', { class: 'pt-logo', 'aria-hidden': 'true', textContent: '🎨' }), title, h('label', { class: 'pt-advswitch', title: 'Show layers, history, channels, paths and the full toolbox (like Photoshop or GIMP)' }, adv, h('span', { textContent: 'Advanced' })), closeBtn);
  const menubar = h('div', { class: 'pt-menubar', role: 'menubar', 'aria-label': 'Paint menus' });
  const ribbon = h('div', { class: 'pt-ribbon', role: 'toolbar', 'aria-label': 'Home' });
  const optbar = h('div', { class: 'pt-optbar', role: 'toolbar', 'aria-label': 'Tool options' });
  const toolbox = h('div', { class: 'pt-toolbox', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical' });
  const stage = h('div', { class: 'pt-stage', tabindex: '0', 'aria-label': 'Picture' }, h('canvas', { class: 'pt-cv' }), h('canvas', { class: 'pt-ov' }));
  const wrap = h('div', { class: 'pt-canvaswrap' }, h('div', { class: 'pt-corner' }), h('canvas', { class: 'pt-ruler-h' }), h('canvas', { class: 'pt-ruler-v' }), stage);
  const panels = h('div', { class: 'pt-panels', 'aria-label': 'Panels' });
  const panelToggle = h('button', { type: 'button', class: 'pt-paneltoggle', textContent: 'Layers ▸', title: 'Show or hide the panels' });
  panelToggle.addEventListener('click', () => { appEl.classList.toggle('pt-panels-open'); panelToggle.textContent = appEl.classList.contains('pt-panels-open') ? '✕ Close panels' : 'Layers ▸'; app.view.resize(); app.refreshPanels(); });
  const status = h('div', { class: 'pt-statusbar' });
  const progress = h('div', { class: 'pt-progress', hidden: true, role: 'status' });
  const slots = { top: h('div', { class: 'pt-slot pt-slot-top' }), status: h('span', { class: 'pt-slot pt-slot-status' }) }; // empty places for the features' own bars
  const appEl = h('div', { class: 'pt-app' }, titlebar, menubar, ribbon, optbar, slots.top, h('div', { class: 'pt-body' }, toolbox, wrap, panels, panelToggle), status, progress);
  root.append(appEl);
  const shell = { root: appEl, wrap, stage, slot: name => slots[name] || null };
  app.shell = shell;

  /* ----- status bar ----- */
  const sCursor = h('span', { class: 'pt-s-cursor', title: 'Pointer position' }), sSel = h('span', { class: 'pt-s-sel', title: 'Selection size' }), sSize = h('span', { class: 'pt-s-size', title: 'Picture size' });
  const sMsg = h('span', { class: 'pt-s-msg', role: 'status', 'aria-live': 'polite' });
  const zOut = h('button', { type: 'button', class: 'pt-zbtn', textContent: '−', title: 'Zoom out', 'aria-label': 'Zoom out' }), zIn = h('button', { type: 'button', class: 'pt-zbtn', textContent: '+', title: 'Zoom in', 'aria-label': 'Zoom in' });
  const zSlider = h('input', { type: 'range', min: 0, max: 1000, step: 1, 'aria-label': 'Zoom', class: 'pt-zslider' }), zPct = h('button', { type: 'button', class: 'pt-zpct', title: 'Fit the picture in the window (click), or type a zoom' });
  const lz0 = Math.log(ZOOMS[0]), lz1 = Math.log(ZOOMS.at(-1));
  zSlider.addEventListener('input', () => app.view.zoomTo(Math.exp(lz0 + (lz1 - lz0) * zSlider.value / 1000)));
  zOut.addEventListener('click', () => app.view.zoomStep(-1)); zIn.addEventListener('click', () => app.view.zoomStep(1));
  zPct.addEventListener('click', () => app.view.fit());
  status.append(sCursor, sSel, sSize, sMsg, slots.status, h('span', { class: 'pt-zoom' }, zOut, zSlider, zIn, zPct));
  let msgTimer = 0;
  shell.message = (text, kind) => { sMsg.textContent = text || ''; sMsg.className = 'pt-s-msg' + (kind === 'error' ? ' pt-err' : ''); sMsg.title = text || ''; clearTimeout(msgTimer); if (text) msgTimer = setTimeout(() => { if (sMsg.textContent === text) sMsg.textContent = ''; }, kind === 'error' ? 12000 : 7000); };
  const syncStatus = () => {
    const d = app.doc, u = app.units, res = d.resolution || 96, b = app.selBounds?.();
    sSize.textContent = `${fmtUnit(d.width, u, res)} × ${fmtUnit(d.height, u, res)}${u === 'px' ? ' px' : ' ' + u}`;
    sSel.textContent = b ? `▭ ${fmtUnit(b.w, u, res)} × ${fmtUnit(b.h, u, res)}` : app.float ? `▭ ${Math.round(Math.abs(app.float.w * app.float.sx))} × ${Math.round(Math.abs(app.float.h * app.float.sy))}` : '';
    const z = app.view?.zoom || 1; zPct.textContent = Math.round(z * 1000) / 10 + '%'; zSlider.value = String(Math.round((Math.log(z) - lz0) / (lz1 - lz0) * 1000));
  };
  app.onCursor = p => { sCursor.textContent = p ? `✛ ${fmtUnit(Math.floor(p.x), app.units, app.doc.resolution || 96)}, ${fmtUnit(Math.floor(p.y), app.units, app.doc.resolution || 96)}` : ''; };
  app.onView = () => { syncStatus(); app._tool?.place?.(); app.ext?.emit('view'); };
  app.onSelDrag = r => { sSel.textContent = r ? `▭ ${r.w} × ${r.h}` : ''; };

  /* ----- progress bar with Cancel ----- */
  shell.progress = (text, onCancel, o = {}) => {
    const bar = h('progress', { max: 1 }), label = h('span', { textContent: text }), cancel = onCancel ? h('button', { type: 'button', textContent: 'Cancel' }) : null;
    cancel?.addEventListener('click', () => { cancel.disabled = true; label.textContent = 'Stopping…'; onCancel(); });
    let shown = false, done = false;
    const show = () => { if (done) return; shown = true; progress.replaceChildren(label, bar, cancel || ''); progress.hidden = false; };
    const t = o.now ? (show(), 0) : setTimeout(show, 350);
    return { set(v) { if (Number.isFinite(v)) bar.value = Math.max(0, Math.min(1, v)); else bar.removeAttribute('value'); }, done() { done = true; clearTimeout(t); if (shown) progress.hidden = true; } };
  };

  /* ----- menus ----- */
  // The open menu and its submenus are siblings in the window (so a long menu can scroll without cutting off its submenus);
  // levels[0] is the menu under the menu-bar button, levels[k] the submenu opened from levels[k - 1].
  let levels = [], openBtn = null;
  const closeFrom = n => { while (levels.length > n) levels.pop()?.remove(); };
  const closeMenus = () => { closeFrom(0); openBtn?.setAttribute('aria-expanded', 'false'); openBtn = null; };
  shell.closeMenus = closeMenus;
  // path: the menu names down to the item, e.g. ['Image', 'Rotate 90° right'] (features can record and replay it)
  const runItem = (it, path) => { closeMenus(); app.focusCanvas(); if (!it.quiet) app.ext?.emit('command', { path, label: it.label }); Promise.resolve().then(() => it.run()).catch(e => app.fail(e)); }; // quiet: not a command (a tool from a toolbox flyout)
  const place = (el, x, y) => { const pr = appEl.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight; Object.assign(el.style, { left: Math.max(0, Math.min(x, pr.width - w)) + 'px', top: Math.max(0, Math.min(y, pr.height - hh)) + 'px' }); };
  const renderMenu = async (items, host, back, level = 0, path = []) => {
    host.replaceChildren();
    if (back) { const b = h('button', { type: 'button', class: 'pt-mi pt-back', role: 'menuitem', textContent: '‹ ' + back.label }); b.addEventListener('click', () => renderMenu(back.items, host, back.back, level, back.path)); host.append(b); }
    if (typeof items === 'function') { host.append(h('div', { class: 'pt-mi pt-dim', textContent: 'Loading…' })); items = await items(); host.replaceChildren(...[...host.children].filter(c => c.classList.contains('pt-back'))); }
    for (const it of items) {
      if (!it) continue;
      if (it === SEP) { host.append(h('div', { class: 'pt-msep', role: 'separator' })); continue; }
      const dis = it.disabled?.(), chk = it.checked?.();
      const b = h('button', { type: 'button', class: 'pt-mi' + (it.sub ? ' pt-hassub' : ''), role: it.checked ? 'menuitemcheckbox' : 'menuitem', disabled: !!dis, 'aria-checked': it.checked ? String(!!chk) : null, 'aria-haspopup': it.sub ? 'menu' : null },
        h('span', { class: 'pt-mcheck', textContent: chk ? '✓' : '' }), h('span', { class: 'pt-mlabel', textContent: it.label }), h('span', { class: 'pt-mkey', textContent: it.sub ? '▸' : it.key || '' }));
      if (it.sub) {
        const open = () => {
          if (!host.isConnected) return;
          if (isNarrow(app)) { renderMenu(it.sub, host, { label: it.label, items, back, path }, level, [...path, it.label]).then(() => host.querySelector('.pt-mi:not([disabled])')?.focus({ preventScroll: true })); return; } // phones: the submenu replaces the menu, with a way back
          if (levels[level + 1]?._owner === b) return;
          closeFrom(level + 1);
          const sub = h('div', { class: 'pt-menu pt-submenu', role: 'menu', 'aria-label': it.label });
          sub._owner = b; appEl.append(sub); levels[level + 1] = sub;
          const r = b.getBoundingClientRect(), pr = appEl.getBoundingClientRect();
          renderMenu(it.sub, sub, null, level + 1, [...path, it.label]).then(() => { const w = sub.offsetWidth; let x = r.right - pr.left - 2; if (x + w > pr.width) x = r.left - pr.left - w + 2; place(sub, x, r.top - pr.top - 4); });
        };
        b.addEventListener('click', open);
        b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { clearTimeout(b._t); b._t = setTimeout(open, 120); } });
        b.addEventListener('pointerleave', () => clearTimeout(b._t));
      } else {
        b.addEventListener('click', () => runItem(it, [...path, it.label]));
        b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !isNarrow(app)) closeFrom(level + 1); });
      }
      host.append(b);
    }
  };
  // o.side 'right': to the right of the button, or of element o.beside (the toolbox flyouts), else under the button;
  // o.label names the menu; o.className adds a class
  const openMenu = (btn, items, o = {}) => {
    closeMenus();
    const m = h('div', { class: 'pt-menu' + (o.className ? ' ' + o.className : ''), role: 'menu', 'aria-label': o.label || null });
    appEl.append(m); levels = [m]; openBtn = btn; btn.setAttribute('aria-expanded', 'true');
    renderMenu(items, m, null, 0, [btn.dataset.menu || (btn.title || btn.textContent).replace(/\s*▾$/, '').trim()]).then(() => {
      if (levels[0] !== m) return;
      const r = btn.getBoundingClientRect(), pr = appEl.getBoundingClientRect();
      if (o.side === 'right') place(m, (o.beside || btn).getBoundingClientRect().right - pr.left + 2, r.top - pr.top); else place(m, r.left - pr.left, r.bottom - pr.top);
      (m.querySelector('.pt-mi[aria-checked="true"]:not([disabled])') || m.querySelector('.pt-mi:not([disabled])'))?.focus({ preventScroll: true });
    });
  };
  shell.openMenu = openMenu;
  shell.menuOpenFor = btn => levels.length > 0 && openBtn === btn;
  appEl.addEventListener('pointerdown', e => { if (levels.length && !e.target.closest('.pt-menu') && !e.target.closest('.pt-menubtn') && !e.target.closest('.pt-ddbtn')) closeMenus(); }, true);
  appEl.addEventListener('keydown', e => {
    if (!levels.length) return;
    const cur = document.activeElement, menu = cur?.closest('.pt-menu'), level = Math.max(0, levels.indexOf(menu));
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (level > 0) { const owner = levels[level]._owner; closeFrom(level); owner?.focus(); return; } const b = openBtn; closeMenus(); b?.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const list = [...(menu || levels[0]).querySelectorAll(':scope > .pt-mi:not([disabled])')], i = list.indexOf(cur); list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus(); }
    if (e.key === 'ArrowRight' && cur?.classList.contains('pt-hassub')) { e.preventDefault(); cur.click(); setTimeout(() => levels.at(-1)?.querySelector('.pt-mi:not([disabled])')?.focus(), 200); }
    if (e.key === 'ArrowLeft' && level > 0) { e.preventDefault(); const owner = levels[level]._owner; closeFrom(level); owner?.focus(); }
  });
  const MENUS = app.ext ? app.ext.menus(menuDefs(app)) : menuDefs(app); // with the features' menu items
  shell.menus = MENUS;
  for (const [name, items] of MENUS) {
    const b = h('button', { type: 'button', class: 'pt-menubtn', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', textContent: name, dataset: { menu: name } });
    b.addEventListener('click', () => openBtn === b ? closeMenus() : openMenu(b, items));
    b.addEventListener('pointerenter', e => { if (levels.length && openBtn && openBtn !== b && openBtn.classList.contains('pt-menubtn') && e.pointerType === 'mouse') openMenu(b, items); });
    menubar.append(b);
  }

  /* ----- ribbon (simple view, like Windows Paint) ----- */
  buildRibbon(app, ribbon, openMenu);
  /* ----- toolbox (Advanced): one slot per tool group ----- */
  const tools = buildToolbox(app, toolbox, openMenu);
  Object.assign(shell, { toolSlots: () => tools.slots, cycleTool: tools.cycle, syncTools: tools.rebuild, toolName: id => nameOf(app, id) });
  const swatchFg = h('button', { type: 'button', class: 'pt-tb-fg', title: 'Colour 1 (click to change)', 'aria-label': 'Colour 1' }), swatchBg = h('button', { type: 'button', class: 'pt-tb-bg', title: 'Colour 2 (click to change)', 'aria-label': 'Colour 2' });
  swatchFg.addEventListener('click', () => editColours(app, 'fg')); swatchBg.addEventListener('click', () => editColours(app, 'bg'));
  const swap = h('button', { type: 'button', class: 'pt-tb-swap', title: 'Swap colours (X)', 'aria-label': 'Swap colours', textContent: '⇄' });
  swap.addEventListener('click', () => { const f = app.colors.fg; app.colors.fg = app.colors.bg; app.colors.bg = f; app.shell.sync(); });
  const qm = h('button', { type: 'button', class: 'pt-tool pt-qm', title: 'Quick mask (Q): paint the selection', 'aria-label': 'Quick mask', textContent: '◘' });
  qm.addEventListener('click', () => app.setQuickMask(!app.quickMask));
  toolbox.append(h('div', { class: 'pt-tb-colors' }, swatchFg, swatchBg, swap), qm);
  tools.fit();
  /* ----- panels (Advanced) ----- */
  buildPanels(app, panels);

  /* ----- options bar ----- */
  optionsRow(app, optbar);
  let optKey = '';
  shell.syncOptions = force => { const k = app.toolId + '|' + !!app.float + '|' + app.advanced + '|' + (app.float ? '' : app.opts.brush); if (k === optKey && !force) return; optKey = k; buildOptions(app, optbar); };
  shell.syncFloat = () => { if (!app.float) return; const f = app.float, set = (n, v) => { const el = optbar.querySelector(`[data-f="${n}"]`); if (el && document.activeElement !== el) el.value = String(v); }; set('w', Math.round(Math.abs(f.sx) * 1000) / 10); set('h', Math.round(Math.abs(f.sy) * 1000) / 10); set('a', Math.round(f.angle * 100) / 100); set('x', Math.round(f.cx - Math.abs(f.w * f.sx) / 2)); set('y', Math.round(f.cy - Math.abs(f.h * f.sy) / 2)); syncStatus(); };

  /* ----- keeping everything in step ----- */
  shell.sync = () => {
    title.textContent = (app.dirty ? '• ' : '') + app.fileName + ' - Paint';
    adv.checked = app.advanced;
    appEl.classList.toggle('pt-adv', app.advanced);
    tools.sync(); // (a slot shows the tool of its group chosen last)
    for (const b of appEl.querySelectorAll('[data-tool]')) { const on = b.dataset.tool === app.toolId; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    swatchFg.style.background = css(app.colors.fg); swatchBg.style.background = css(app.colors.bg);
    qm.classList.toggle('on', app.quickMask);
    panelToggle.textContent = appEl.classList.contains('pt-panels-open') ? '✕ Close panels' : 'Layers ▸';
    shell.syncRibbon?.();
    shell.syncOptions();
    syncStatus();
  };
  shell.fullScreen = () => { const on = !appEl.classList.contains('pt-full'); appEl.classList.toggle('pt-full', on); try { if (on) root.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen(); } catch { /* fine */ } setTimeout(() => app.view.resize(), 50); };
  shell.newDialog = () => newDialog(app);
  return shell;
}

/* ===================== toolbox ===================== */
// The Advanced toolbox: one slot per tool group, showing the group's last-used tool, with a corner mark when the group has
// more tools. Holding the slot, a right-click or a click on the mark opens a flyout with the group's tools and their keys.
// Shift + the key of a group's tool goes round the group (Photoshop); the keys alone choose their own tools as before.
// The slots take more columns when the window is too short for them, so every tool, the colours and quick mask stay on screen.
function buildToolbox(app, toolbox, openMenu) {
  app.toolSlots ||= {};
  const box = h('div', { class: 'pt-tbslots' }); // (display: contents: the slots are cells of the toolbox grid)
  toolbox.prepend(box);
  let slots = [], btns = [], holdT = 0, lastFit = '';
  const shownOf = s => { const id = app.toolSlots[s.group]; return s.group && s.tools.some(r => r[0] === id) ? id : s.tools[0][0]; };
  const letterOf = s => s.tools.map(r => keyLetter(r[2])).find(Boolean) || '';
  const show = (b, s) => {
    const id = shownOf(s), row = s.tools.find(r => r[0] === id), others = s.tools.filter(r => r[0] !== id);
    if (b.dataset.tool === id && b._n === s.tools.length) return;
    b.dataset.tool = id; b._n = s.tools.length;
    b.firstChild.textContent = row[1];
    b.setAttribute('aria-label', nameOf(app, id));
    b.title = nameOf(app, id) + (row[2] ? ' (' + row[2] + ')' : '') + (others.length ? ' · hold or right-click for ' + others.map(r => nameOf(app, r[0])).join(', ') : '');
  };
  const flyout = (s, b) => {
    if (app.shell?.menuOpenFor?.(b)) return;
    const cur = shownOf(s), letter = letterOf(s);
    const items = s.tools.map(([id, icon, key]) => ({ label: icon + '\u2002' + nameOf(app, id), key: key || '', run: () => app.setTool(id), checked: () => id === cur, quiet: true }));
    if (letter) items.push(SEP, { label: 'Shift+' + letter.toUpperCase() + ' goes round these tools', run() {}, disabled: () => true, quiet: true });
    openMenu(b, items, { side: 'right', beside: toolbox, label: nameOf(app, cur) + ' and similar tools', className: 'pt-flyout' });
  };
  const make = s => {
    const many = s.tools.length > 1;
    const b = h('button', { type: 'button', class: 'pt-tool pt-slot', dataset: { group: s.group || '' }, 'aria-haspopup': many ? 'menu' : null }, h('span', { class: 'pt-ticon' }), many ? h('span', { class: 'pt-tmark', 'aria-hidden': 'true' }) : null);
    show(b, s);
    b.addEventListener('pointerdown', e => { b._held = false; clearTimeout(holdT); if (e.button === 0 && many) holdT = setTimeout(() => { b._held = true; flyout(s, b); }, 450); });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(t, () => clearTimeout(holdT));
    b.addEventListener('click', e => {
      if (b._held) { b._held = false; return; } // held: the flyout is open, the tool stays
      if (many && e.target.closest?.('.pt-tmark')) { flyout(s, b); return; }
      app.setTool(b.dataset.tool);
    });
    b.addEventListener('contextmenu', e => { e.preventDefault(); if (many) flyout(s, b); });
    return b;
  };
  const set = n => { toolbox.style.setProperty('--pt-tbcols', String(n)); toolbox.classList.toggle('pt-tb-1', n === 1); };
  const fit = () => {
    const hgt = toolbox.isConnected ? toolbox.clientHeight : 0; if (!hgt || typeof getComputedStyle !== 'function') return; // hidden: the simple view
    const base = parseInt(getComputedStyle(toolbox).getPropertyValue('--pt-tbbase'), 10) || 2, key = hgt + '|' + base + '|' + slots.length;
    if (key === lastFit) return;
    lastFit = key;
    let n = base; set(n);
    while (n < 4 && toolbox.scrollHeight > toolbox.clientHeight + 1) set(++n);
  };
  if (typeof ResizeObserver === 'function') { let raf = 0; new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); }).observe(toolbox); }
  const rebuild = () => { slots = toolSlots(app); btns = slots.map(make); box.replaceChildren(...btns); lastFit = ''; fit(); app.shell?.sync?.(); };
  rebuild();
  return {
    get slots() { return slots.map(s => ({ group: s.group, tools: s.tools.map(r => r.slice()), shown: shownOf(s) })); },
    rebuild, fit,
    // the slot of the chosen tool shows it from now on (kept between visits)
    sync() {
      const g = groupOf(app, app.toolId);
      if (g && app.toolSlots[g] !== app.toolId && slots.some(s => s.group === g && s.tools.some(r => r[0] === app.toolId))) { app.toolSlots[g] = app.toolId; app.savePrefs?.(); }
      slots.forEach((s, k) => show(btns[k], s));
    },
    // Shift + letter: the next tool of the group that has a tool with that key; false when no group has it
    cycle(letter) {
      const s = slots.find(x => x.tools.some(r => keyLetter(r[2]) === letter)); if (!s) return false;
      const ids = s.tools.map(r => r[0]), from = ids.includes(app.toolId) ? app.toolId : shownOf(s);
      app.setTool(ids[(ids.indexOf(from) + 1) % ids.length]);
      return true;
    },
  };
}

/* ===================== menus ===================== */
const M = (label, run, o = {}) => ({ label, run, ...o });
// Paint's own menus (no DOM is made here, so tests can read them); the features' items are merged in by app.ext.menus().
export function menuDefs(app) {
  const noSel = () => !app.sel, noFloat = () => !app.float, one = () => app.doc.layers.length < 2;
  const lib = async group => { const ops = await libOperations(); const list = ops.filter(o => o.group === group).map(o => M(o.name, () => runLibOp(app, o))); return list.length ? list : [M('This part of Paint is still being added.', () => {}, { disabled: () => true })]; };
  const effectsOf = async group => { const all = await app.effectList(); const list = all.filter(e => e.group === group); if (group === 'Sharpen') list.sort((a, b) => (/blurry/i.test(b.name) ? 1 : 0) - (/blurry/i.test(a.name) ? 1 : 0)); return list.map(e => M(e.name + (e.params?.length ? '…' : ''), () => app.openEffect(e))); };
  const transform = [M('Scale…', () => resizeDialog(app)), M('Rotate by any angle…', () => rotateDialog(app)), M('Skew…', () => resizeDialog(app, true)), M('Free transform (perspective: Ctrl+drag a corner)', () => app.freeTransform(), { key: 'Ctrl+T' }), SEP,
    M('Rotate 90° right', () => app.sel ? rot(app, 90) : app.rotateImage(90)), M('Rotate 90° left', () => app.sel ? rot(app, -90) : app.rotateImage(-90)), M('Rotate 180°', () => app.sel ? rot(app, 180) : app.rotateImage(180)), M('Flip horizontal', () => app.flipImage('h')), M('Flip vertical', () => app.flipImage('v'))];
  return [
    ['File', [M('New…', () => newDialog(app), { key: 'Ctrl+N' }), M('Open…', () => app.open(), { key: 'Ctrl+O' }), M('Open as layers…', () => app.openAsLayers()), M('Open animation frames as layers…', () => openFrames(app)), M('Edit the picture open in HMP', () => editViewerPicture(app)), SEP,
      M('Save', () => app.save(), { key: 'Ctrl+S' }), M('Save as…', () => app.saveAs(), { key: 'Shift+Ctrl+S' }), M('Copy the selection to a file…', () => app.copyToFile()), M('Save layers as animation (GIF/APNG)…', () => runLibOp(app, 'layersToAnimation'), { disabled: one }), M('Export layers as PNG files (zip)…', () => runLibOp(app, 'exportLayers')), SEP,
      M('Print…', () => app.print(), { key: 'Ctrl+P' }), M('Image properties…', () => propertiesDialog(app)), SEP, M('Close Paint', () => app.requestClose())]],
    ['Edit', [M('Undo', () => app.undo(), { key: 'Ctrl+Z', disabled: () => !app.history.canUndo && !app.float }), M('Redo', () => app.redo(), { key: 'Ctrl+Y', disabled: () => !app.history.canRedo }), SEP,
      M('Cut', () => app.cut(), { key: 'Ctrl+X' }), M('Copy', () => app.copy(), { key: 'Ctrl+C' }), M('Copy merged', () => app.copy(true), { key: 'Shift+Ctrl+C' }), M('Paste', () => app.paste(), { key: 'Ctrl+V' }), M('Paste as new layer', () => app.paste(true), { key: 'Shift+Ctrl+V' }), M('Paste from file…', () => app.pasteFromFile()), M('Delete', () => app.clearSelection(), { key: 'Del' }), SEP,
      M('Fill with colour 1', () => app.fillSelection('fg')), M('Fill with colour 2', () => app.fillSelection('bg')), M('Fill with pattern', () => app.fillSelection('pattern')), M('Stroke the selection…', () => numberDialog(app, 'Stroke the selection', 'Width', 3, 1, 250, 'px').then(v => v && app.strokeSelection(v)), { disabled: noSel }), SEP,
      M('Free transform', () => app.freeTransform(), { key: 'Ctrl+T' }), { label: 'Transform', sub: transform }, SEP, M('Put down the floating picture', () => app.commitFloat(), { key: 'Enter', disabled: noFloat })]],
    ['View', [M('Zoom in', () => app.view.zoomStep(1), { key: 'Ctrl++' }), M('Zoom out', () => app.view.zoomStep(-1), { key: 'Ctrl+−' }), M('100%', () => app.view.actual(), { key: 'Ctrl+1' }), M('Fit in window', () => app.view.fit(), { key: 'Ctrl+0' }), M('Zoom to selection', () => app.view.fitRect(app.selBounds()), { disabled: noSel }), SEP,
      M('Rulers', () => app.view.setRulers(!app.view.showRulers), { key: 'Ctrl+R', checked: () => app.view.showRulers }), M('Gridlines', () => { app.view.showGrid = !app.view.showGrid; app.view.drawOverlay(); }, { key: "Ctrl+'", checked: () => app.view.showGrid }),
      M('Snap to grid and guides', () => { app.view.snap = !app.view.snap; }, { checked: () => app.view.snap }), M('New guide…', () => guideDialog(app)), M('Clear guides', () => { app.view.guides = []; app.view.drawOverlay(); }), SEP,
      { label: 'Units', sub: [['px', 'Pixels'], ['cm', 'Centimetres'], ['in', 'Inches']].map(([u, n]) => M(n, () => { app.units = u; app.savePrefs(); app.shell.sync(); app.view.drawOverlay(); }, { checked: () => app.units === u })) },
      { label: 'Show channel', sub: [['rgb', 'All colours'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue'], ['a', 'Transparency']].map(([c, n]) => M(n, () => { app.view.channel = c; app.view.invalidate(); }, { checked: () => app.view.channel === c })) },
      SEP, M('Full screen', () => app.shell.fullScreen(), { key: 'F11' }), M('Advanced (layers, history, panels)', () => app.setAdvanced(!app.advanced), { checked: () => app.advanced })]],
    ['Image', [M('Crop to selection', () => app.cropToSelection(), { disabled: noSel }), M('Trim transparent edges', () => app.trimTransparent()), M('Resize and skew…', () => resizeDialog(app), { key: 'Ctrl+Alt+I' }), M('Canvas size…', () => canvasDialog(app), { key: 'Ctrl+Alt+C' }), SEP,
      M('Rotate 90° right', () => app.rotateImage(90)), M('Rotate 90° left', () => app.rotateImage(-90)), M('Rotate 180°', () => app.rotateImage(180)), M('Rotate by any angle…', () => rotateDialog(app)), M('Flip horizontal', () => app.flipImage('h')), M('Flip vertical', () => app.flipImage('v')), SEP,
      M('Image properties…', () => propertiesDialog(app)), M('Flatten image', () => app.flattenImage(), { disabled: one })]],
    ['Layer', [M('New layer', () => app.newLayer(), { key: 'Shift+Ctrl+N' }), M('Duplicate layer', () => app.duplicateLayer()), M('Delete layer', () => app.deleteLayer(), { disabled: one }), M('Layer properties…', () => layerPropsDialog(app)), SEP,
      M('Layer style (shadow, glow, stroke, bevel)…', () => layerStyleDialog(app)), { label: 'Rasterize', sub: [M('Text or shape', () => app.rasterizeLayer(app.layer)), M('Layer style', () => app.rasterizeStyle())] },
      { label: 'Layer mask', sub: [M('Reveal all', () => app.addMask('reveal')), M('Hide all', () => app.addMask('hide')), M('Reveal selection', () => app.addMask('reveal-sel'), { disabled: noSel }), M('Hide selection', () => app.addMask('hide-sel'), { disabled: noSel }), SEP,
        M('Paint on the mask', () => { app.editMask = !app.editMask; app.onLayers(); }, { checked: () => app.editMask, disabled: () => !app.layer?.mask }), M('Turn the mask off / on', () => app.toggleMask(), { disabled: () => !app.layer?.mask }), M('Invert the mask', () => app.invertLayerMask(), { disabled: () => !app.layer?.mask }),
        M('Apply the mask', () => app.applyLayerMask(), { disabled: () => !app.layer?.mask }), M('Delete the mask', () => app.deleteMask(), { disabled: () => !app.layer?.mask }), M('Mask to selection', () => app.maskToSelection(), { disabled: () => !app.layer?.mask })] },
      M('Create / release clipping mask', () => app.toggleClip(), { key: 'Alt+Ctrl+G' }), SEP, M('Group layers', () => app.groupLayers(), { key: 'Ctrl+G' }), M('Ungroup', () => app.ungroupLayers(), { key: 'Shift+Ctrl+G' }), M('Link layers', () => app.linkLayers()), M('Unlink layers', () => app.unlinkLayers()), SEP,
      { label: 'Arrange', sub: [M('Bring to front', () => app.moveLayer(app.active, app.doc.layers.length - 1)), M('Bring forward', () => app.moveLayer(app.active, app.active + 1)), M('Send backward', () => app.moveLayer(app.active, app.active - 1)), M('Send to back', () => app.moveLayer(app.active, 0))] },
      { label: 'Align', sub: [['left', 'Left edges'], ['hcenter', 'Horizontal centres'], ['right', 'Right edges'], ['top', 'Top edges'], ['vcenter', 'Vertical centres'], ['bottom', 'Bottom edges']].map(([k, n]) => M(n, () => app.alignLayers(k))) },
      { label: 'Distribute', sub: [M('Horizontally', () => app.distributeLayers('h')), M('Vertically', () => app.distributeLayers('v'))] }, SEP,
      M('New layer via copy', () => app.layerVia(false), { key: 'Ctrl+J' }), M('New layer via cut', () => app.layerVia(true), { key: 'Shift+Ctrl+J' }), M('Layer from background', () => app.layerFromBackground()), SEP,
      M('Merge down', () => app.mergeDown(), { key: 'Ctrl+E' }), M('Merge selected layers', () => app.mergeSelected()), M('Merge visible', () => app.mergeVisible(), { key: 'Shift+Ctrl+E' }), M('Stamp visible (merged copy on top)', () => app.stampVisible(), { key: 'Ctrl+Alt+Shift+E' }), M('Flatten image', () => app.flattenImage(), { disabled: one }), SEP,
      { label: 'Separate into layers', sub: () => lib('Separate') }, { label: 'Combine layers', sub: async () => [...await lib('Combine')] }, SEP,
      M('Open files as layers…', () => app.openAsLayers()), M('Export layers as PNG files (zip)…', () => runLibOp(app, 'exportLayers'))]],
    ['Select', [M('All', () => app.selectAll(), { key: 'Ctrl+A' }), M('Deselect', () => app.deselect(), { key: 'Ctrl+D', disabled: noSel }), M('Reselect', () => app.reselect()), M('Invert', () => app.invertSelection(), { key: 'Shift+Ctrl+I' }), SEP,
      { label: 'Select subject and colours', sub: () => lib('Select') }, M('Similar colours', () => app.selectSimilar(), { disabled: noSel }), SEP,
      { label: 'Modify', sub: [['feather', 'Feather…', 'Feather radius'], ['smooth', 'Smooth…', 'Smoothing radius'], ['grow', 'Expand…', 'Expand by'], ['shrink', 'Contract…', 'Contract by'], ['border', 'Border…', 'Border width']].map(([k, n, l]) => M(n, () => numberDialog(app, n.replace('…', ''), l, k === 'feather' ? 4 : 2, 1, 500, 'px').then(v => v && app.modifySelection(k, v)), { disabled: noSel })) },
      M('Transparent selection (colour 2 left out when moving)', () => app.setOpt('transparentSel', !app.opts.transparentSel), { checked: () => app.opts.transparentSel }), SEP,
      M('Quick mask (paint the selection)', () => app.setQuickMask(!app.quickMask), { key: 'Q', checked: () => app.quickMask }), M('Save the selection', () => app.saveSelectionChannel(), { disabled: noSel }),
      { label: 'Load a channel as selection', sub: [['r', 'Red'], ['g', 'Green'], ['b', 'Blue'], ['a', 'Transparency']].map(([c, n]) => M(n, () => app.channelToSelection(c))) }]],
    ['Adjustments', async () => { const all = await app.effectList(); const adj = all.filter(e => e.group === 'Adjust'); return [...adj.filter(e => e.source === 'hmp'), SEP, ...adj.filter(e => e.source !== 'hmp')].map(e => e === SEP ? SEP : M(e.name + (e.params?.length ? '…' : ''), () => app.openEffect(e))).concat([SEP, M('Histogram', () => { app.setAdvanced(true); app.showPanel?.('histogram'); app.shell.root.classList.add('pt-panels-open'); })]); }],
    ['Effects', async () => {
      const all = await app.effectList(), fix = all.find(e => /blurry/i.test(e.name)), L = app.lastEffect;
      return [M('Effects gallery (all ' + all.length + ')…', () => app.openGallery()), M(L ? 'Repeat: ' + L.e.name : 'Repeat last effect', () => app.repeatEffect(), { key: 'Ctrl+F', disabled: () => !app.lastEffect }), M('Fade the last effect…', () => app.fadeEffect(), { key: 'Shift+Ctrl+F', disabled: () => !app.lastEffect?.r }), SEP,
        ...(fix ? [M('★ ' + fix.name + '…', () => app.openEffect(fix)), SEP] : []),
        ...groupsOf(all).filter(g => g !== 'Adjust').map(g => ({ label: g + ' (' + all.filter(e => e.group === g).length + ')', sub: () => effectsOf(g) }))];
    }],
    ['Help', [M('Keyboard shortcuts', () => shortcutsDialog(app)), M('About Paint', () => openDialog(app, 'About Paint', { body: h('div', { class: 'pt-msg' }, h('p', { textContent: 'Paint draws and edits pictures on your computer. Nothing is uploaded.' }), h('p', { textContent: 'Simple view works like Windows Paint. Advanced adds layers, masks, history, channels, paths and the full toolbox, like Photoshop or GIMP.' })), buttons: [['OK', 'ok', { primary: true }]] }))]],
  ];
}
const rot = (app, deg) => { const f = app.float || app.liftSelection({}); if (!f) return; f.setAngle((f.angle || 0) + deg); app.onFloatChange(); };
async function editViewerPicture(app) {
  const { viewerPicture, docFromImage } = await import('./paint-files.mjs?v=6e038783');
  const v = await viewerPicture(app);
  if (!v) { app.status('No picture is open in HMP. Open one with File > Open first.'); return; }
  if (v.cancelled) return;
  if (app.dirty && !await app.confirmDiscard()) return;
  if (v.img) app.openDoc(docFromImage(v.img), v.name || 'Picture.png'); else if (v.file) app.openFile(v.file);
}

/* ===================== ribbon ===================== */
function buildRibbon(app, ribbon, openMenu) {
  const grp = (name, ...kids) => h('div', { class: 'pt-rgroup', role: 'group', 'aria-label': name }, h('div', { class: 'pt-rbody' }, ...kids), h('div', { class: 'pt-rname', textContent: name }));
  const big = (icon, label, run, title) => { const b = h('button', { type: 'button', class: 'pt-rbig', title: title || label }, h('span', { class: 'pt-ricon', textContent: icon }), h('span', { textContent: label })); b.addEventListener('click', run); return b; };
  const small = (icon, label, run, title, data) => { const b = h('button', { type: 'button', class: 'pt-rsmall', title: title || label, 'aria-label': label, dataset: data || {} }, h('span', { class: 'pt-ricon', textContent: icon }), h('span', { class: 'pt-rlabel', textContent: label })); b.addEventListener('click', run); return b; };
  const dd = (icon, label, items, title) => { const b = h('button', { type: 'button', class: 'pt-rbig pt-ddbtn', title: title || label, 'aria-haspopup': 'menu' }, h('span', { class: 'pt-ricon', textContent: icon }), h('span', { textContent: label + ' ▾' })); b.addEventListener('click', () => openMenu(b, typeof items === 'function' ? items() : items)); return b; };
  const T = (id, label) => hasTool(app, id) ? small(iconOf(app, id), label || nameOf(app, id), () => app.setTool(id), nameOf(app, id), { tool: id }) : null;
  // clipboard
  ribbon.append(grp('Clipboard', dd('📋', 'Paste', [M('Paste', () => app.paste(), { key: 'Ctrl+V' }), M('Paste from file…', () => app.pasteFromFile()), M('Paste as new layer', () => app.paste(true))]), h('div', { class: 'pt-rcol' }, small('✂', 'Cut', () => app.cut(), 'Cut (Ctrl+X)'), small('⧉', 'Copy', () => app.copy(), 'Copy (Ctrl+C)'))));
  // image
  const selItems = () => [M('Rectangular selection', () => app.setTool('select-rect')), M('Free-form selection', () => app.setTool('select-free')), M('Magic wand', () => app.setTool('wand')), SEP, M('Select all', () => app.selectAll(), { key: 'Ctrl+A' }), M('Invert selection', () => app.invertSelection()), M('Delete', () => app.clearSelection(), { key: 'Del' }), SEP, M('Transparent selection', () => app.setOpt('transparentSel', !app.opts.transparentSel), { checked: () => app.opts.transparentSel })];
  const rotItems = () => [M('Rotate right 90°', () => app.sel ? rot(app, 90) : app.rotateImage(90)), M('Rotate left 90°', () => app.sel ? rot(app, -90) : app.rotateImage(-90)), M('Rotate 180°', () => app.sel ? rot(app, 180) : app.rotateImage(180)), M('Flip vertical', () => app.flipImage('v')), M('Flip horizontal', () => app.flipImage('h')), SEP, M('Rotate by any angle…', () => rotateDialog(app)), M('Scale by any amount…', () => resizeDialog(app))];
  ribbon.append(grp('Image', dd('⬚', 'Select', selItems), h('div', { class: 'pt-rcol' }, small('⌗', 'Crop', () => app.sel ? app.cropToSelection() : app.setTool('crop'), 'Crop (to the selection, or drag a crop box)'), small('⤢', 'Resize', () => resizeDialog(app), 'Resize and skew'), small('⟳', 'Rotate', () => openMenu(ribbon.querySelector('.pt-rotbtn'), rotItems()), 'Rotate or flip'))));
  ribbon.querySelector('.pt-rgroup:last-child .pt-rcol button:last-child').classList.add('pt-rotbtn');
  // tools
  ribbon.append(grp('Tools', h('div', { class: 'pt-rgrid3' }, T('pencil'), T('fill', 'Fill'), T('text'), T('eraser'), T('picker', 'Picker'), T('magnifier', 'Zoom'))));
  // brushes
  const brushBtn = h('button', { type: 'button', class: 'pt-rbig pt-ddbtn', title: 'Brushes', 'aria-haspopup': 'menu', dataset: { tool: 'brush' } }, h('span', { class: 'pt-ricon', textContent: '🖌' }), h('span', { textContent: 'Brushes ▾' }));
  brushBtn.addEventListener('click', () => openMenu(brushBtn, BRUSHES.map(b => M(b.name, () => { app.setOpt('brush', b.id); app.setTool('brush'); }, { checked: () => app.opts.brush === b.id && app.toolId === 'brush' }))));
  ribbon.append(grp('Brushes', brushBtn));
  // effects: the gallery, and "Fix blurry photo" (makes the soft edges of an out-of-focus photo crisp) one click away
  const effectsBtn = small('✨', 'Effects', () => app.openGallery(), 'Effects: sepia tone, cartoon, oil paint and many more');
  const fixBtn = small('🔍', 'Fix blurry photo', async () => { const all = await app.effectList(), f = all.find(e => /blurry/i.test(e.name)) || all.find(e => e.id === 'unsharp-mask') || all.find(e => e.group === 'Sharpen'); if (f) app.openEffect(f); }, 'Fix blurry photo: makes the soft edges of an out-of-focus photo crisp again');
  const adjBtn = small('🎚', 'Adjust colours', () => openMenu(adjBtn, async () => { const all = await app.effectList(); return all.filter(e => e.group === 'Adjust').map(e => M(e.name + (e.params?.length ? '…' : ''), () => app.openEffect(e))); }), 'Brightness, contrast, hue, saturation, gamma and the other picture adjustments');
  ribbon.append(grp('Effects', h('div', { class: 'pt-rcol' }, effectsBtn, fixBtn, adjBtn)));
  // shapes
  const shapeGrid = h('div', { class: 'pt-shapegrid', role: 'listbox', 'aria-label': 'Shapes' });
  for (const s of SHAPES) {
    const cv = h('canvas', { width: 22, height: 22 }); drawShapeIcon(cv, s.id);
    const b = h('button', { type: 'button', class: 'pt-shapebtn', title: s.name, 'aria-label': s.name, role: 'option', dataset: { shape: s.id } }, cv);
    b.addEventListener('click', () => { if (s.id === 'line' || s.id === 'curve') app.setTool(s.id); else { app.setOpt('shape', s.id); app.setTool('shape'); } app.shell.sync(); });
    shapeGrid.append(b);
  }
  const outlineItems = () => [['none', 'No outline'], ['fg', 'Solid colour (colour 1)'], ['bg', 'Colour 2']].map(([k, n]) => M(n, () => { app.setOpt('outline', k); app._tool?.restyle?.({ stroke: k === 'none' ? null : (k === 'fg' ? app.colors.fg : app.colors.bg).slice() }); }, { checked: () => app.opts.outline === k }))
    .concat([SEP, ...[['solid', 'Solid line'], ['dash', 'Dashed'], ['dot', 'Dotted']].map(([k, n]) => M(n, () => { app.setOpt('dash', k); app._tool?.restyle?.({ dash: k }); }, { checked: () => app.opts.dash === k }))]);
  const fillItems = () => [['none', 'No fill'], ['bg', 'Solid colour (colour 2)'], ['fg', 'Colour 1']].map(([k, n]) => M(n, () => { app.setOpt('fillMode', k); app._tool?.restyle?.({ fill: k === 'none' ? null : (k === 'fg' ? app.colors.fg : app.colors.bg).slice() }); }, { checked: () => app.opts.fillMode === k }));
  ribbon.append(grp('Shapes', shapeGrid, h('div', { class: 'pt-rcol' }, dd('▢', 'Outline', outlineItems), dd('■', 'Fill', fillItems))));
  // size
  const sizeBtn = dd('≡', 'Size', () => { const key = app.toolId === 'pencil' ? 'pencilSize' : ['shape', 'line', 'curve'].includes(app.toolId) ? 'shapeSize' : 'size', list = key === 'pencilSize' ? [1, 2, 3, 4] : key === 'shapeSize' ? [1, 3, 5, 8] : [4, 8, 16, 32]; return list.map(v => M(v + ' px', () => { app.setOpt(key, v); app._tool?.restyle?.({ width: v }); }, { checked: () => app.opts[key] === v })).concat([SEP, M('Other size…', () => numberDialog(app, 'Size', 'Size', app.opts[key], 1, 1000, 'px').then(v => v && app.setOpt(key, v)))]); }, 'Size of the pencil, brush, eraser or shape outline');
  ribbon.append(grp('Size', sizeBtn));
  // colours
  const c1 = h('button', { type: 'button', class: 'pt-rcolor pt-c1', title: 'Colour 1: left mouse button. Click, then pick a colour from the palette.' }, h('span', { class: 'pt-chip' }), h('span', { textContent: 'Colour 1' }));
  const c2 = h('button', { type: 'button', class: 'pt-rcolor pt-c2', title: 'Colour 2: right mouse button and the eraser. Click, then pick a colour from the palette.' }, h('span', { class: 'pt-chip' }), h('span', { textContent: 'Colour 2' }));
  let which = 'fg';
  c1.addEventListener('click', () => { which = 'fg'; sync(); }); c2.addEventListener('click', () => { which = 'bg'; sync(); });
  const pal = h('div', { class: 'pt-palette', role: 'listbox', 'aria-label': 'Palette' });
  const fillPal = () => {
    pal.replaceChildren(...[...PALETTE.map(x => parseHex(x)), ...app.custom.slice(0, 10)].filter(Boolean).map(c => { const b = h('button', { type: 'button', class: 'pt-pcol', style: { background: css(c) }, title: hex(c), 'aria-label': 'Colour ' + hex(c) }); b.addEventListener('click', () => app.setColor(which, c)); b.addEventListener('contextmenu', e => { e.preventDefault(); app.setColor('bg', c); }); return b; }));
  };
  fillPal();
  const editBtn = big('🎨', 'Edit colours', async () => { await editColours(app, which); fillPal(); }, 'Edit colours: any colour, with the colour picker');
  ribbon.append(grp('Colours', h('div', { class: 'pt-rcol2' }, c1, c2), pal, editBtn));
  app.shell.fillPalette = fillPal;
  const sync = () => {
    c1.querySelector('.pt-chip').style.background = css(app.colors.fg); c2.querySelector('.pt-chip').style.background = css(app.colors.bg);
    c1.classList.toggle('on', which === 'fg'); c2.classList.toggle('on', which === 'bg');
    for (const b of shapeGrid.children) b.classList.toggle('on', (app.toolId === 'shape' && b.dataset.shape === app.opts.shape) || b.dataset.shape === app.toolId);
    brushBtn.classList.toggle('on', app.toolId === 'brush');
  };
  app.shell.syncRibbon = sync;
}
function drawShapeIcon(cv, id) {
  const g = cv.getContext('2d'); g.strokeStyle = '#333'; g.lineWidth = 1.3; g.lineJoin = 'round';
  if (id === 'line') { g.beginPath(); g.moveTo(3, 19); g.lineTo(19, 3); g.stroke(); return; }
  if (id === 'curve') { g.beginPath(); g.moveTo(3, 18); g.bezierCurveTo(6, 0, 16, 22, 19, 4); g.stroke(); return; }
  if (id === 'polygon') { g.beginPath(); g.moveTo(4, 18); g.lineTo(6, 6); g.lineTo(14, 3); g.lineTo(19, 12); g.lineTo(11, 19); g.closePath(); g.stroke(); return; }
  try { g.stroke(toPath2D(shapePath(id, 3, 3, 19, 19, { radius: 5 }))); } catch { g.strokeRect(4, 4, 14, 14); }
}

/* ===================== tool options bar ===================== */
function buildOptions(app, bar) {
  const o = app.opts, id = app.toolId, kids = [];
  const num = (label, key, min, max, step = 1, unit = '', after) => { const f = numberField({ label, min, max, step, value: o[key], unit, slider: true, onInput: v => { app.opts[key] = v; app.savePrefs(); after?.(v); app.view.drawOverlay(); } }); f.classList.add('pt-opt'); return f; };
  const sel = (label, key, choices, after) => { const s = h('select', { 'aria-label': label }, choices.map(([v, n]) => h('option', { value: v, textContent: n }))); s.value = String(o[key]); s.addEventListener('change', () => { app.setOpt(key, s.value); after?.(s.value); }); return h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: label }), s); };
  const chk = (label, key, after, title) => { const c = h('input', { type: 'checkbox', checked: !!o[key] }); c.addEventListener('change', () => { app.setOpt(key, c.checked); after?.(c.checked); }); return h('label', { class: 'pt-opt pt-check', title: title || label }, c, h('span', { textContent: label })); };
  const btn = (label, run, title, cls = '') => { const b = h('button', { type: 'button', class: 'pt-opt pt-obtn ' + cls, title: title || label, textContent: label }); b.addEventListener('click', run); return b; };
  kids.push(h('span', { class: 'pt-optname', textContent: iconOf(app, id) + ' ' + nameOf(app, id) }));
  if (app.float) {
    const f = app.float, field = (label, key, v, unit, apply, step = 0.1) => { const inp = h('input', { type: 'number', step, value: String(v), class: 'pt-num', 'aria-label': label, dataset: { f: key } }); inp.addEventListener('input', () => { const x = parseFloat(inp.value); if (Number.isFinite(x)) { apply(x); app.onFloatChange(); } }); return h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: label }), inp, unit ? h('span', { class: 'pt-unit', textContent: unit }) : null); };
    let keep = true;
    const keepBox = h('input', { type: 'checkbox', checked: true }); keepBox.addEventListener('change', () => { keep = keepBox.checked; });
    kids.length = 0;
    kids.push(h('span', { class: 'pt-optname', textContent: '⤡ Transform' }),
      field('X', 'x', Math.round(f.cx - Math.abs(f.w * f.sx) / 2), 'px', v => { f.cx = v + Math.abs(f.w * f.sx) / 2; app.view.invalidate(); }, 1),
      field('Y', 'y', Math.round(f.cy - Math.abs(f.h * f.sy) / 2), 'px', v => { f.cy = v + Math.abs(f.h * f.sy) / 2; app.view.invalidate(); }, 1),
      field('W', 'w', Math.round(Math.abs(f.sx) * 1000) / 10, '%', v => { f.setScale(v, keep ? v : Math.abs(f.sy) * 100); if (keep) bar.querySelector('[data-f="h"]').value = String(v); }),
      h('label', { class: 'pt-opt pt-check', title: 'Keep the proportions' }, keepBox, h('span', { textContent: '🔗' })),
      field('H', 'h', Math.round(Math.abs(f.sy) * 1000) / 10, '%', v => { f.setScale(keep ? v : Math.abs(f.sx) * 100, v); if (keep) bar.querySelector('[data-f="w"]').value = String(v); }),
      field('Angle', 'a', Math.round(f.angle * 100) / 100, '°', v => f.setAngle(v)),
      field('Skew H', 'kx', f.skx, '°', v => f.setSkew(v, f.sky)), field('Skew V', 'ky', f.sky, '°', v => f.setSkew(f.skx, v)),
      btn('⇋', () => f.flip('h'), 'Flip horizontal'), btn('⥮', () => f.flip('v'), 'Flip vertical'),
      sel('Quality', 'filter', FILTERS.map(x => [x.id, x.name])),
      btn('✔ Apply', () => app.commitFloat(), 'Put the picture down (Enter)', 'pt-primary'), btn('✖ Cancel', () => app.cancelFloat(), 'Cancel (Esc)', 'pt-pin'));
    fillOptions(bar, kids, 'float'); return;
  }
  const brushLike = ['brush', 'eraser', 'clone', 'heal', 'smudge', 'blur', 'sharpen', 'dodge', 'burn', 'sponge'].includes(id);
  if (id === 'pencil') kids.push(num('Size', 'pencilSize', 1, 100, 1, 'px'));
  if (id === 'brush') kids.push(sel('Brush', 'brush', BRUSHES.map(b => [b.id, b.name])));
  if (brushLike) kids.push(num('Size', 'size', 1, 1000, 1, 'px'));
  if (['brush', 'eraser', 'clone', 'heal'].includes(id)) kids.push(num('Opacity', 'opacity', 1, 100, 1, '%'));
  if (id === 'brush' || id === 'eraser') kids.push(num('Flow', 'flow', 1, 100, 1, '%'));
  if (brushLike && id !== 'eraser') kids.push(num('Hardness', 'hardness', 0, 100, 1, '%', () => { app.opts.hardnessSet = true; }));
  if (id === 'eraser') kids.push(chk('Soft edge', 'eraserSoft'), chk('Erase to transparency', 'eraseTransparent', null, 'Off: the eraser paints colour 2, like Windows Paint'));
  if (id === 'clone' || id === 'heal') kids.push(chk('Aligned', 'aligned'), h('span', { class: 'pt-hint', textContent: 'Alt+click (or Ctrl+click) where to copy from' }));
  if (id === 'smudge' || id === 'blur' || id === 'sharpen' || id === 'sponge') kids.push(num('Strength', 'strength', 1, 100, 1, '%'));
  if (id === 'dodge' || id === 'burn') kids.push(sel('Range', 'range', [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights']]), num('Exposure', 'exposure', 1, 100, 1, '%'));
  if (id === 'sponge') kids.push(sel('Mode', 'spongeMode', [['desaturate', 'Less colour'], ['saturate', 'More colour']]));
  if (id === 'brush' || brushLike) kids.push(chk('Pen pressure: size', 'pressureSize'), chk('Pen pressure: opacity', 'pressureOpacity'));
  if (id === 'fill' || id === 'wand') kids.push(num('Tolerance', 'tolerance', 0, 100, 1, '%'), chk('Contiguous', 'contiguous', null, 'Only pixels connected to the one clicked'), chk('All layers', 'sampleAll', null, 'Look at all visible layers'));
  if (id === 'fill') kids.push(sel('Fill with', 'fillWith', [['colour', 'Colour'], ['pattern', 'Pattern']]), sel('Pattern', 'pattern', PATTERNS.map(([v, n]) => [v, n])), num('Opacity', 'fillOpacity', 1, 100, 1, '%'));
  if (id.startsWith('select-') || id === 'wand') kids.push(sel('Mode', 'selMode', [['new', 'New'], ['add', 'Add (Shift)'], ['subtract', 'Subtract (Alt)'], ['intersect', 'Intersect']]), num('Feather', 'feather', 0, 250, 1, 'px'), chk('Smooth edges', 'antialias'), chk('Transparent selection', 'transparentSel', null, 'Colour 2 is left out when the selection is moved'));
  if (id === 'select-rect' || id === 'select-free' || id === 'select-ellipse' || id === 'select-poly') kids.push(btn('Select all', () => app.selectAll()), btn('Invert', () => app.invertSelection()), btn('Crop', () => app.cropToSelection()));
  if (id === 'text') {
    const ts = p => app._tool?.setStyle?.(p);
    kids.push(sel('Font', 'font', FONTS.map(f => [f, f]), v => ts({ font: v })), num('Size', 'textSize', 4, 400, 1, 'px', v => ts({ size: v })),
      ...[['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['underline', 'U', 'Underline'], ['strike', 'S', 'Strikethrough']].map(([k, l, t]) => { const b = btn(l, () => { app.setOpt(k, !app.opts[k]); ts({ [k]: app.opts[k] }); b.classList.toggle('on', app.opts[k]); }, t, 'pt-fmt pt-' + k); b.classList.toggle('on', !!o[k]); return b; }),
      sel('Align', 'align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], v => ts({ align: v })), sel('Background', 'textOpaque', [['false', 'Transparent'], ['true', 'Opaque (colour 2)']], v => { app.opts.textOpaque = v === 'true'; ts({ opaque: v === 'true', bg: app.colors.bg.slice() }); }),
      btn('✔ Done', () => app._tool?.commit?.(), 'Put the text on the picture (Ctrl+Enter)', 'pt-primary'));
  }
  if (id === 'line' || id === 'curve' || id === 'shape') {
    const rs = p => app._tool?.restyle?.(p);
    if (id === 'shape' && app.advanced) kids.push(sel('Shape', 'shape', SHAPES.filter(s => s.id !== 'line' && s.id !== 'curve').map(s => [s.id, s.name])));
    kids.push(num('Size', 'shapeSize', 1, 200, 1, 'px', v => rs({ width: v })));
    if (id === 'shape') kids.push(sel('Outline', 'outline', [['fg', 'Colour 1'], ['bg', 'Colour 2'], ['none', 'None']], v => rs({ stroke: v === 'none' ? null : (v === 'fg' ? app.colors.fg : app.colors.bg).slice() })), sel('Fill', 'fillMode', [['none', 'None'], ['bg', 'Colour 2'], ['fg', 'Colour 1']], v => rs({ fill: v === 'none' ? null : (v === 'fg' ? app.colors.fg : app.colors.bg).slice() })));
    kids.push(sel('Line', 'dash', [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']], v => rs({ dash: v })));
    if (id === 'shape') kids.push(num('Corner', 'radius', 0, 200, 1, 'px', v => rs({ radius: v })));
    if (app.advanced && id === 'shape') kids.push(chk('As a new layer', 'shapeLayers'));
    kids.push(btn('✔ Done', () => app._tool?.commit?.(), 'Put the shape on the picture (Enter)', 'pt-primary'));
  }
  if (id === 'gradient') kids.push(sel('Type', 'gradType', GRADIENTS.map(([v, n]) => [v, n])), sel('Colours', 'gradPreset', [['fg-bg', 'Colour 1 to colour 2'], ['fg-clear', 'Colour 1 to transparent'], ['black-white', 'Black to white'], ['rainbow', 'Rainbow'], ['custom', 'My colours…']], v => { if (v === 'custom') gradientDialog(app); }), chk('Reverse', 'gradReverse'), sel('Repeat', 'gradRepeat', [['none', 'No'], ['repeat', 'Repeat'], ['mirror', 'Mirror']]), num('Opacity', 'gradOpacity', 1, 100, 1, '%'), btn('Edit colours…', () => gradientDialog(app)));
  if (id === 'crop') {
    kids.push(sel('Ratio', 'cropRatio', [['free', 'Free'], ['original', 'Original'], ['1:1', '1:1 square'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'], ['3:4', '3:4'], ['2:3', '2:3'], ['9:16', '9:16']]));
    const t = app._tool, ang = h('input', { type: 'number', step: 0.1, value: String(t?.c?.angle || 0), class: 'pt-num', 'aria-label': 'Crop angle' });
    ang.addEventListener('input', () => { const v = parseFloat(ang.value); if (Number.isFinite(v) && app._tool?.c) { app._tool.c.angle = v; app.view.drawOverlay(); } });
    app.onCropChange = c => { if (document.activeElement !== ang) ang.value = String(Math.round((c.angle || 0) * 10) / 10); };
    kids.push(h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: 'Angle' }), ang, h('span', { class: 'pt-unit', textContent: '°' })), btn('✔ Crop', () => app._tool?.apply?.(), 'Crop (Enter)', 'pt-primary'), btn('Reset', () => app._tool?.activate?.()));
  }
  if (id === 'move') kids.push(chk('Auto-select layer', 'autoSelect', null, 'Clicking picks the layer under the pointer (or hold Ctrl)'), btn('Free transform (Ctrl+T)', () => app.freeTransform()));
  if (id === 'pen') kids.push(btn('Make selection', () => app.pathToSelection(app.currentPath || app.paths.at(-1))), btn('Fill', () => app.fillPath(app.currentPath || app.paths.at(-1))), btn('Stroke with brush', () => app.strokePath(app.currentPath || app.paths.at(-1))));
  if (app.ext) kids.push(...app.ext.options(id)); // a feature tool's options, and options features add to any tool
  if (app.editMask && app.layer?.mask) kids.push(h('span', { class: 'pt-maskbadge', textContent: '◐ Painting on the layer mask' }));
  if (app.quickMask) kids.push(h('span', { class: 'pt-maskbadge', textContent: '◘ Quick mask' }));
  fillOptions(bar, kids, id);
}
// The bar is one row of fixed height (the picture never jumps). The main buttons (class pt-primary or pt-pin: Done, Apply,
// Cancel, Crop, and a feature's ui.button({ primary: true })) stay at its right end; the controls that do not fit go into
// "» More", a box that opens over the picture. They are the same elements, moved, so they keep working.
function optionsRow(app, bar) {
  const more = h('button', { type: 'button', class: 'pt-obtn pt-optmore', textContent: '» More', title: 'More options for this tool', 'aria-haspopup': 'true', 'aria-expanded': 'false', hidden: true });
  const f = bar._fit = { more, end: h('span', { class: 'pt-optend' }), pop: h('div', { class: 'pt-optpop', role: 'group', 'aria-label': 'More tool options', hidden: true }), name: null, items: [], key: '' };
  more.addEventListener('click', e => { showMore(bar, f.pop.hidden); if (!f.pop.hidden && !e.detail) f.pop.querySelector('input:not([type=range]),select,button,textarea')?.focus(); });
  app.dialog.addEventListener('pointerdown', e => {
    if (f.pop.hidden || f.pop.contains(e.target) || more.contains(e.target)) return;
    showMore(bar, false);
    if (app.view?.stage.contains(e.target)) { e.preventDefault(); e.stopPropagation(); } // a click on the picture only closes the box
  }, true);
  app.dialog.addEventListener('keydown', e => { if (e.key !== 'Escape' || f.pop.hidden) return; e.preventDefault(); e.stopPropagation(); const inside = f.pop.contains(document.activeElement); showMore(bar, false); if (inside) more.focus(); }, true);
  f.pop.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.classList.contains('pt-fmt')) showMore(bar, false); }); // an action closes it, like a menu (B, I, U, S stay)
  app.dialog.addEventListener('close', () => showMore(bar, false));
  let w = -1;
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (bar.clientWidth !== w) { w = bar.clientWidth; fitOptions(bar); } }).observe(bar);
}
function fillOptions(bar, kids, key) {
  const f = bar._fit, list = kids.filter(Boolean).map(x => x.nodeType === 1 ? x : h('span', { class: 'pt-hint', textContent: x.textContent ?? String(x) }));
  f.name = list[0]?.classList.contains('pt-optname') ? list.shift() : null;
  const pin = el => el.classList.contains('pt-primary') || el.classList.contains('pt-pin');
  f.items = list.filter(el => !pin(el));
  const keepOpen = !f.pop.hidden && f.key === key; f.key = key;
  f.end.replaceChildren(f.more, ...list.filter(pin)); f.pop.replaceChildren();
  bar.replaceChildren(...(f.name ? [f.name] : []), ...f.items, f.end, f.pop);
  fitOptions(bar);
  showMore(bar, keepOpen);
}
// Puts back into the row as many controls as fit (in their order) and the rest into the More box.
function fitOptions(bar) {
  const f = bar._fit; if (!f || !bar.clientWidth) return; // not on screen yet: done when it gets its size
  const { items, end, more, pop } = f, focus = document.activeElement;
  for (const el of items) if (el.parentNode !== bar) bar.insertBefore(el, end);
  more.hidden = true;
  const cs = getComputedStyle(bar), gap = parseFloat(cs.columnGap) || 0, right = bar.getBoundingClientRect().right - (parseFloat(cs.paddingRight) || 0) + 0.5;
  if (end.getBoundingClientRect().right > right) {
    more.hidden = false;
    const endW = end.getBoundingClientRect().width;
    let edge = f.name ? f.name.getBoundingClientRect().right : bar.getBoundingClientRect().left;
    const edges = items.map(el => { const r = el.getBoundingClientRect(); if (r.width) edge = r.right; return edge; });
    let k = items.length;
    while (k > 0 && edges[k - 1] + gap + endW > right) k--;
    for (let i = items.length - 1; i >= k; i--) pop.prepend(items[i]);
  }
  if (!pop.children.length) showMore(bar, false); else if (!pop.hidden) placeMore(bar);
  if (focus && focus !== document.activeElement && focus.isConnected) focus.focus({ preventScroll: true });
}
function showMore(bar, on) {
  const { more, pop } = bar._fit; on = !!on && pop.children.length > 0;
  pop.hidden = !on; more.setAttribute('aria-expanded', String(on)); more.classList.toggle('on', on);
  if (on) placeMore(bar);
}
// Under the bar, its right side under the More button, inside the window.
function placeMore(bar) {
  const { more, pop } = bar._fit, b = bar.getBoundingClientRect(), m = more.getBoundingClientRect(), vw = document.documentElement.clientWidth || innerWidth;
  Object.assign(pop.style, { top: Math.round(b.bottom + 2) + 'px', left: '6px', maxHeight: Math.max(120, innerHeight - b.bottom - 12) + 'px' });
  const w = pop.offsetWidth;
  pop.style.left = Math.round(Math.max(6, Math.min(m.right - w, vw - w - 6))) + 'px';
}

/* ===================== dialogs ===================== */
export async function numberDialog(app, title, label, value, min, max, unit) {
  const f = numberField({ label, min, max, step: 1, value, unit });
  const r = await openDialog(app, title, { body: f }).result;
  const v = f.get();
  return r === 'ok' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : null;
}
async function newDialog(app) {
  await app.commitPending();
  const d = app.doc, units = app.units;
  const w = numberField({ label: 'Width', min: 1, max: 16384, step: 1, value: d.width, unit: 'px', slider: false }), hh = numberField({ label: 'Height', min: 1, max: 16384, step: 1, value: d.height, unit: 'px', slider: false });
  const bg = h('select', { 'aria-label': 'Background' }, h('option', { value: 'white', textContent: 'White' }), h('option', { value: 'colour2', textContent: 'Colour 2' }), h('option', { value: 'clear', textContent: 'Transparent' }));
  const presets = h('div', { class: 'pt-row' }, ...[['800 × 600', 800, 600], ['1280 × 720 (HD)', 1280, 720], ['1920 × 1080', 1920, 1080], ['A4 (150 dpi)', 1240, 1754], ['Square 1080', 1080, 1080]].map(([n, a, b]) => { const x = h('button', { type: 'button', class: 'pt-mini', textContent: n }); x.addEventListener('click', () => { w.set(a); hh.set(b); }); return x; }));
  void units;
  const r = await openDialog(app, 'New picture', { body: h('div', {}, presets, w, hh, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Background' }), bg)) }).result;
  if (r !== 'ok') return;
  if (app.dirty && !await app.confirmDiscard()) return;
  try { await app.newImage(Math.round(w.get()), Math.round(hh.get()), bg.value === 'white' ? [255, 255, 255, 255] : bg.value === 'colour2' ? app.colors.bg.slice() : null); }
  catch (e) { app.fail(e); }
}
// Resize and skew (Windows Paint), by percentage or pixels, with a choice of quality. Works on the selection when there is one.
async function resizeDialog(app, skewFirst = false) {
  await app.commitPending();
  const d = app.doc, onSel = !!(app.sel || app.float), base = onSel ? (app.float ? { w: app.float.w, h: app.float.h } : app.selBounds()) : { w: d.width, h: d.height };
  let mode = 'pct', keep = true;
  const pct = h('input', { type: 'radio', name: 'pt-rs-mode', checked: true }), px = h('input', { type: 'radio', name: 'pt-rs-mode' });
  const W = numberField({ label: 'Horizontal', min: 0.01, max: 100000, step: 0.1, value: 100, unit: '%', slider: false }), H = numberField({ label: 'Vertical', min: 0.01, max: 100000, step: 0.1, value: 100, unit: '%', slider: false });
  const keepBox = h('input', { type: 'checkbox', checked: true });
  const skx = numberField({ label: 'Skew horizontal', min: -89, max: 89, step: 0.5, value: 0, unit: '°' }), sky = numberField({ label: 'Skew vertical', min: -89, max: 89, step: 0.5, value: 0, unit: '°' });
  const filter = h('select', { 'aria-label': 'Quality' }, FILTERS.map(f => h('option', { value: f.id, textContent: f.name }))); filter.value = app.opts.filter;
  const info = h('p', { class: 'pt-hint' });
  const toPxv = () => mode === 'pct' ? [base.w * W.get() / 100, base.h * H.get() / 100] : [W.get(), H.get()];
  const upd = () => { const [a, b] = toPxv(); info.textContent = `New size: ${Math.max(1, Math.round(a))} × ${Math.max(1, Math.round(b))} pixels` + (onSel ? ' (the selection)' : ''); };
  const setMode = m => { const [a, b] = toPxv(); mode = m; for (const f of [W, H]) f.querySelector('.pt-unit').textContent = m === 'pct' ? '%' : 'px'; if (m === 'pct') { W.set(+(a / base.w * 100).toFixed(2)); H.set(+(b / base.h * 100).toFixed(2)); } else { W.set(Math.round(a)); H.set(Math.round(b)); } upd(); };
  pct.addEventListener('change', () => setMode('pct')); px.addEventListener('change', () => setMode('px'));
  keepBox.addEventListener('change', () => { keep = keepBox.checked; });
  W.input.addEventListener('input', () => { if (keep) H.set(mode === 'pct' ? W.get() : Math.round(W.get() * base.h / base.w)); upd(); });
  H.input.addEventListener('input', () => { if (keep) W.set(mode === 'pct' ? H.get() : Math.round(H.get() * base.w / base.h)); upd(); });
  upd();
  const body = h('div', { class: 'pt-resize' }, h('div', { class: 'pt-sub', textContent: 'Resize' }), h('div', { class: 'pt-row' }, h('label', { class: 'pt-check' }, pct, h('span', { textContent: 'Percentage' })), h('label', { class: 'pt-check' }, px, h('span', { textContent: 'Pixels' }))),
    W, H, h('label', { class: 'pt-check' }, keepBox, h('span', { textContent: 'Keep the proportions' })), info, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Quality' }), filter),
    h('div', { class: 'pt-sub', textContent: 'Skew (degrees)' }), skx, sky);
  const r = await openDialog(app, 'Resize and skew', { body, onOpen: dlg => { if (skewFirst) setTimeout(() => skx.input.focus(), 30); void dlg; } }).result;
  if (r !== 'ok') return;
  app.setOpt('filter', filter.value);
  try {
    const [a, b] = toPxv(), nw = Math.max(1, Math.round(a)), nh = Math.max(1, Math.round(b));
    if (onSel) {
      const f = app.float || app.liftSelection({}); if (!f) return;
      f.setScale(nw / f.w * 100, nh / f.h * 100); if (skx.get() || sky.get()) f.setSkew(skx.get(), sky.get()); app.onFloatChange();
      app.status('Drag the selection where you want it, then press Enter (or click outside it).');
    } else {
      if (nw !== d.width || nh !== d.height) await app.resizeImage(nw, nh, filter.value);
      if (skx.get() || sky.get()) await app.skewImage(skx.get(), sky.get());
    }
  } catch (e) { app.fail(e); }
}
// Rotate by any angle: a number (e.g. 12.5 or -37), a dial to drag, presets; live preview on the picture.
export async function rotateDialog(app) {
  await app.commitPending();
  const onSel = !!(app.sel || app.float);
  const f = onSel ? (app.float || app.liftSelection({})) : null;
  const a0 = f ? f.angle : 0;
  const angle = h('input', { type: 'number', step: 0.1, min: -360, max: 360, value: String(a0), class: 'pt-num pt-anglein', 'aria-label': 'Angle in degrees' });
  const slider = h('input', { type: 'range', min: -180, max: 180, step: 0.1, value: String(a0), 'aria-label': 'Angle' });
  const dial = h('canvas', { width: 120, height: 120, class: 'pt-dial', 'aria-label': 'Drag to turn' });
  const grow = h('input', { type: 'checkbox', checked: true }), bgSel = h('select', { 'aria-label': 'New corners' }, h('option', { value: 'bg', textContent: 'Colour 2' }), h('option', { value: 'clear', textContent: 'Transparent' }));
  bgSel.value = app.advanced || app.doc.layers.length > 1 ? 'clear' : 'bg';
  const filter = h('select', { 'aria-label': 'Quality' }, FILTERS.map(x => h('option', { value: x.id, textContent: x.name }))); filter.value = app.opts.filter;
  let deg = a0;
  const drawDial = () => { const g = dial.getContext('2d'), c = 60; g.clearRect(0, 0, 120, 120); g.strokeStyle = '#8a93a6'; g.lineWidth = 2; g.beginPath(); g.arc(c, c, 50, 0, Math.PI * 2); g.stroke(); for (let k = 0; k < 24; k++) { const t = k * Math.PI / 12; g.beginPath(); g.moveTo(c + Math.sin(t) * (k % 6 ? 46 : 42), c - Math.cos(t) * (k % 6 ? 46 : 42)); g.lineTo(c + Math.sin(t) * 50, c - Math.cos(t) * 50); g.stroke(); } const t = deg * Math.PI / 180; g.strokeStyle = '#1a73e8'; g.lineWidth = 3; g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.sin(t) * 44, c - Math.cos(t) * 44); g.stroke(); g.fillStyle = '#1a73e8'; g.beginPath(); g.arc(c + Math.sin(t) * 44, c - Math.cos(t) * 44, 6, 0, Math.PI * 2); g.fill(); };
  const set = (v, from) => {
    if (!Number.isFinite(v)) return; deg = v;
    if (from !== 'num') angle.value = String(Math.round(v * 100) / 100);
    if (from !== 'slider') slider.value = String(((v + 180) % 360 + 360) % 360 - 180);
    drawDial();
    if (f) { f.setAngle(v); app.onFloatChange(); } else { app.view.rotatePreview = v; app.view.invalidate(); }
  };
  angle.addEventListener('input', () => set(parseFloat(angle.value), 'num'));
  slider.addEventListener('input', () => set(parseFloat(slider.value), 'slider'));
  dial.addEventListener('pointerdown', e => {
    dial.setPointerCapture(e.pointerId);
    const mv = ev => { const r = dial.getBoundingClientRect(); let a = Math.atan2(ev.clientX - r.left - r.width / 2, -(ev.clientY - r.top - r.height / 2)) * 180 / Math.PI; if (ev.shiftKey) a = Math.round(a / 15) * 15; set(Math.round(a * 10) / 10); };
    mv(e); dial.addEventListener('pointermove', mv); dial.addEventListener('pointerup', () => dial.removeEventListener('pointermove', mv), { once: true });
  });
  const presets = h('div', { class: 'pt-row' }, ...[['↻ 90° right', 90], ['↺ 90° left', -90], ['180°', 180], ['0°', 0]].map(([n, v]) => { const b = h('button', { type: 'button', class: 'pt-mini', textContent: n }); b.addEventListener('click', () => set(v)); return b; }));
  const flips = h('div', { class: 'pt-row' }, ...[['⇋ Flip horizontal', 'h'], ['⥮ Flip vertical', 'v']].map(([n, ax]) => { const b = h('button', { type: 'button', class: 'pt-mini', textContent: n }); b.addEventListener('click', () => { if (f) f.flip(ax); else { d.close('cancel'); app.flipImage(ax); } }); return b; }));
  drawDial();
  const body = h('div', { class: 'pt-rotate' }, h('div', { class: 'pt-rotrow' }, dial, h('div', {}, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Angle' }), angle, h('span', { class: 'pt-unit', textContent: '° (clockwise)' })), slider, presets)), flips,
    onSel ? h('p', { class: 'pt-hint', textContent: 'Turns the selection. You can also drag its round handle on the picture.' }) : h('div', {}, h('label', { class: 'pt-check' }, grow, h('span', { textContent: 'Make the canvas bigger to fit the corners' })), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'New corners' }), bgSel)),
    h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Quality' }), filter));
  const d = openDialog(app, onSel ? 'Rotate the selection' : 'Rotate by any angle', { body, modal: false, cls: 'pt-side' });
  const r = await d.result;
  app.view.rotatePreview = 0; app.view.invalidate();
  app.setOpt('filter', filter.value);
  if (r !== 'ok') { if (f) { f.setAngle(a0); app.onFloatChange(); } return; }
  if (f) { app.commitFloat(); return; }
  try { await app.rotateImage(deg, { grow: grow.checked, background: bgSel.value === 'bg' ? app.colors.bg.slice() : null, filter: filter.value }); } catch (e) { app.fail(e); }
}
async function canvasDialog(app) {
  await app.commitPending();
  const d = app.doc, res = d.resolution || 96;
  let unit = app.units;
  const W = numberField({ label: 'Width', min: 0.01, max: 100000, step: 1, value: fromPx(d.width, unit, res), unit, slider: false }), H = numberField({ label: 'Height', min: 0.01, max: 100000, step: 1, value: fromPx(d.height, unit, res), unit, slider: false });
  const u = h('select', { 'aria-label': 'Units' }, [['px', 'Pixels'], ['cm', 'Centimetres'], ['in', 'Inches']].map(([v, n]) => h('option', { value: v, textContent: n }))); u.value = unit;
  u.addEventListener('change', () => { const a = toPx(W.get(), unit, res), b = toPx(H.get(), unit, res); unit = u.value; W.set(+fromPx(a, unit, res).toFixed(3)); H.set(+fromPx(b, unit, res).toFixed(3)); for (const f of [W, H]) f.querySelector('.pt-unit').textContent = unit; });
  let anchor = 'c';
  const grid = h('div', { class: 'pt-anchor', role: 'radiogroup', 'aria-label': 'Anchor' }, ...['nw', 'n', 'ne', 'w', 'c', 'e', 'sw', 's', 'se'].map(k => { const b = h('button', { type: 'button', class: 'pt-anc' + (k === 'c' ? ' on' : ''), role: 'radio', 'aria-label': 'Anchor ' + k, dataset: { a: k } }); b.addEventListener('click', () => { anchor = k; for (const x of grid.children) x.classList.toggle('on', x === b); }); return b; }));
  const bg = h('select', { 'aria-label': 'New area' }, h('option', { value: 'bg', textContent: 'Colour 2' }), h('option', { value: 'white', textContent: 'White' }), h('option', { value: 'clear', textContent: 'Transparent' })); bg.value = app.advanced ? 'clear' : 'bg';
  const r = await openDialog(app, 'Canvas size', { body: h('div', {}, h('p', { class: 'pt-hint', textContent: `Now ${d.width} × ${d.height} pixels. The picture is not stretched; the edges are cut or extended.` }), W, H, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Units' }), u), h('div', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Anchor' }), grid), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'New area' }), bg)) }).result;
  if (r !== 'ok') return;
  try { await app.canvasSize(Math.round(toPx(W.get(), unit, res)), Math.round(toPx(H.get(), unit, res)), anchor, bg.value === 'clear' ? null : bg.value === 'white' ? [255, 255, 255, 255] : app.colors.bg.slice()); } catch (e) { app.fail(e); }
}
async function propertiesDialog(app) {
  const d = app.doc;
  let unit = app.units;
  const res = numberField({ label: 'Resolution', min: 1, max: 10000, step: 1, value: d.resolution || 96, unit: 'dpi', slider: false });
  const u = h('select', { 'aria-label': 'Units' }, [['px', 'Pixels'], ['cm', 'Centimetres'], ['in', 'Inches']].map(([v, n]) => h('option', { value: v, textContent: n }))); u.value = unit;
  const W = numberField({ label: 'Width', min: 0.01, max: 100000, step: 1, value: +fromPx(d.width, unit, d.resolution || 96).toFixed(3), unit, slider: false }), H = numberField({ label: 'Height', min: 0.01, max: 100000, step: 1, value: +fromPx(d.height, unit, d.resolution || 96).toFixed(3), unit, slider: false });
  u.addEventListener('change', () => { const r = res.get() || 96, a = toPx(W.get(), unit, r), b = toPx(H.get(), unit, r); unit = u.value; W.set(+fromPx(a, unit, r).toFixed(3)); H.set(+fromPx(b, unit, r).toFixed(3)); for (const f of [W, H]) f.querySelector('.pt-unit').textContent = unit; });
  const info = h('p', { class: 'pt-hint', textContent: `${d.layers.length} layer${d.layers.length > 1 ? 's' : ''} · file: ${app.fileName}` });
  const r = await openDialog(app, 'Image properties', { body: h('div', {}, info, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Units' }), u), res, W, H, h('p', { class: 'pt-hint', textContent: 'Changing the width or height here makes the canvas bigger or smaller (the picture is not stretched). Use Resize to stretch it.' })) }).result;
  if (r !== 'ok') return;
  app.units = u.value; app.savePrefs();
  const rv = res.get(); if (rv > 0 && rv !== d.resolution) { app.beginStep('Resolution', false); app.history.saveStructure(); d.resolution = rv; app.endStep(); }
  const nw = Math.round(toPx(W.get(), unit, rv)), nh = Math.round(toPx(H.get(), unit, rv));
  if (nw !== d.width || nh !== d.height) { try { await app.canvasSize(nw, nh, 'nw', app.advanced ? null : app.colors.bg.slice()); } catch (e) { app.fail(e); } }
  app.shell.sync(); app.view.drawOverlay();
}
async function guideDialog(app) {
  const o = h('select', { 'aria-label': 'Direction' }, h('option', { value: 'v', textContent: 'Vertical' }), h('option', { value: 'h', textContent: 'Horizontal' }));
  const p = numberField({ label: 'Position', min: -100000, max: 100000, step: 1, value: Math.round(app.doc.width / 2), unit: 'px', slider: false });
  const r = await openDialog(app, 'New guide', { body: h('div', {}, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Direction' }), o), p) }).result;
  if (r !== 'ok') return;
  app.view.guides.push({ axis: o.value, pos: p.get() }); if (!app.view.showRulers) app.view.setRulers(true); app.view.drawOverlay();
}
async function layerPropsDialog(app) {
  const l = app.layer; if (!l) return;
  const name = h('input', { type: 'text', value: l.name, 'aria-label': 'Layer name', class: 'pt-wideinput' });
  const blend = h('select', { 'aria-label': 'Blend mode' }, BLENDS.map(([v, n]) => h('option', { value: v, textContent: n }))); blend.value = l.blend || 'normal';
  const op = numberField({ label: 'Opacity', min: 0, max: 100, step: 1, value: Math.round(l.opacity * 100), unit: '%' });
  const r = await openDialog(app, 'Layer properties', { body: h('div', {}, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Name' }), name), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Blend mode' }), blend), op) }).result;
  if (r !== 'ok') return;
  app.beginStep('Layer properties', false); app.history.saveStructure(); l.name = name.value.trim() || l.name; l.blend = blend.value; l.opacity = op.get() / 100; app.endStep(); app.view.invalidate();
}
async function gradientDialog(app) {
  const o = app.opts, stops = (o.gradStops?.length ? o.gradStops : [{ t: 0, color: app.colors.fg.slice() }, { t: 1, color: app.colors.bg.slice() }]).map(s => ({ t: s.t, color: s.color.slice() }));
  const list = h('div', { class: 'pt-stops' }), bar = h('canvas', { width: 280, height: 24, class: 'pt-gradbar' });
  const draw = () => { const g = bar.getContext('2d'), gr = g.createLinearGradient(0, 0, 280, 0); for (const s of [...stops].sort((a, b) => a.t - b.t)) gr.addColorStop(Math.max(0, Math.min(1, s.t)), css(s.color)); g.clearRect(0, 0, 280, 24); g.fillStyle = gr; g.fillRect(0, 0, 280, 24); };
  const fill = () => {
    list.replaceChildren(...stops.map((s, k) => {
      const c = h('input', { type: 'color', value: hex(s.color), 'aria-label': 'Colour of stop ' + (k + 1) }), pos = h('input', { type: 'number', min: 0, max: 100, step: 1, value: String(Math.round(s.t * 100)), class: 'pt-num', 'aria-label': 'Position %' }), a = h('input', { type: 'number', min: 0, max: 100, step: 1, value: String(Math.round(s.color[3] / 2.55)), class: 'pt-num', 'aria-label': 'Opacity %' });
      c.addEventListener('input', () => { const p = parseHex(c.value, s.color[3]); if (p) s.color = p; draw(); }); pos.addEventListener('input', () => { s.t = Math.max(0, Math.min(100, +pos.value || 0)) / 100; draw(); }); a.addEventListener('input', () => { s.color[3] = Math.round(Math.max(0, Math.min(100, +a.value || 0)) * 2.55); draw(); });
      const del = h('button', { type: 'button', class: 'pt-mini', textContent: 'Remove', disabled: stops.length <= 2 }); del.addEventListener('click', () => { stops.splice(k, 1); fill(); draw(); });
      return h('div', { class: 'pt-row' }, c, h('span', { textContent: 'at' }), pos, h('span', { textContent: '%  opacity' }), a, h('span', { textContent: '%' }), del);
    }));
  };
  const add = h('button', { type: 'button', class: 'pt-mini', textContent: 'Add a colour' }); add.addEventListener('click', () => { stops.push({ t: 0.5, color: app.colors.fg.slice() }); fill(); draw(); });
  fill(); draw();
  const r = await openDialog(app, 'Gradient colours', { body: h('div', {}, bar, list, add) }).result;
  if (r === 'ok') { app.opts.gradStops = stops; app.setOpt('gradPreset', 'custom'); }
}
function shortcutsDialog(app) {
  const rows = [['Ctrl+Z / Ctrl+Y', 'Undo / redo (Ctrl+Shift+Z also redoes)'], ['Ctrl+C / X / V', 'Copy / cut / paste (Shift+Ctrl+V: paste as a new layer)'], ['Ctrl+A / Ctrl+D / Shift+Ctrl+I', 'Select all / deselect / invert'], ['Ctrl+T', 'Free transform (any angle, scale, skew, perspective)'],
    ['Enter / Esc', 'Put down / cancel the floating picture'], ['Ctrl+S / Shift+Ctrl+S', 'Save / save as'], ['Ctrl+O / Ctrl+N', 'Open / new'], ['Ctrl+P', 'Print'], ['Ctrl+J / Shift+Ctrl+J', 'New layer via copy / via cut'], ['Ctrl+E / Shift+Ctrl+E', 'Merge down / merge visible'], ['Ctrl+Alt+Shift+E', 'Stamp visible'],
    ['Ctrl+G / Shift+Ctrl+G', 'Group / ungroup layers'], ['Ctrl+F / Shift+Ctrl+F', 'Repeat / fade the last effect'], ['Ctrl+R / Ctrl+\'', 'Rulers / gridlines'], ['Ctrl+0 / Ctrl+1 / Ctrl+ + −', 'Fit / 100% / zoom'], ['Space + drag', 'Move the view (also the middle mouse button, two fingers)'],
    ['B N E', 'Brush, pencil, eraser'], ['V M L W', 'Move, rectangle / ellipse (Shift), lasso / polygon (Shift), magic wand'], ['C T G K', 'Crop, text, gradient, fill'], ['U P H', 'Shapes, pen, hand'], ['S J O R', 'Clone, healing, dodge (Shift: burn), blur'], ['[ ]', 'Smaller / bigger brush'], ['X / D', 'Swap colours / black and white'], ['Q', 'Quick mask'], ['0–9', 'Brush opacity'], ['Shift / Alt while drawing', 'Straight, square or from the centre; add / take away from a selection']];
  rows.push(...(app.ext?.shortcutRows() || [])); // the features' tools and commands
  return openDialog(app, 'Keyboard shortcuts', { body: h('table', { class: 'pt-keys' }, rows.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', { textContent: k })), h('td', { textContent: v })))), buttons: [['OK', 'ok', { primary: true }]], wide: true });
}
