// Preferences (checklist 241): Edit > Preferences… One window for units, rulers, grid, checkerboard, history, memory,
// autosave, theme and the shortcuts. Everything is kept in settings and applied at once (and again at the next start).
import { store, later, mp } from './store.mjs?v=70f6a263';
import { MODES } from './theme.mjs?v=1e2fa035';
import { docsFor } from './docs.mjs?v=da8ea3ac';

// Pure: the settings with their limits (used by the window and by tests).
export const LIMITS = { gridStep: [0, 1024], checker: [4, 32], historySteps: [5, 500], memoryMp: [0, 400], autosaveMin: [0, 60], scriptSeconds: [5, 600] };
export const clampPref = (key, v) => { const [lo, hi] = LIMITS[key]; v = Math.round(+v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };

export default {
  id: 'app.prefs',
  name: 'Preferences',
  setup(paint) {
    const h = paint.ui.h, app = paint.app;
    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'Edit', label: 'Preferences…', after: 'Keyboard shortcuts…', run: () => dialog() });
    paint.addCommand({ id: 'app.prefs-open', name: 'Open Preferences', run: () => dialog() });

    function applyGrid() {
      const v = app.view; if (!v) return;
      v.gridStep = store.get('gridStep', 0);
      paint.setViewOptions({ gridColor: store.get('gridColor', '') }); // (redraws the grid)
    }
    function applyChecker() { paint.setViewOptions({ checkerSize: store.get('checker', 8) }); }
    function applyHistory() {
      const n = store.get('historySteps', 100);
      if (app.history) app.history.maxSteps = n;
      for (const t of docsFor(paint).tabs) if (t.state?.history) t.state.history.maxSteps = n;
    }
    function applyAll() {
      applyGrid(); applyHistory();
      if (store.get('checker', 8) !== 8) applyChecker();
      const r = store.get('rulers'); if (typeof r === 'boolean' && app.view && app.view.showRulers !== r) app.view.setRulers(r);
    }
    later(() => { applyAll(); });
    paint.on('doc', () => applyHistory());

    async function dialog() {
      const num = (label, key, unit, note) => { const [lo, hi] = LIMITS[key]; const f = paint.ui.numberField({ label, min: lo, max: hi, step: 1, value: store.get(key, { gridStep: 0, checker: 8, historySteps: 100, memoryMp: 0, autosaveMin: 2, scriptSeconds: 60 }[key]), unit, slider: false, onInput: v => { store.set(key, clampPref(key, v)); ({ gridStep: applyGrid, checker: applyChecker, historySteps: applyHistory })[key]?.(); } }); return [f, note ? h('span', { class: 'pt-hint', textContent: note }) : null]; };
      const sel = (label, options, value, onChange) => { const s = h('select', { 'aria-label': label }, options.map(([v, n]) => h('option', { value: String(v), textContent: n }))); s.value = String(value); s.addEventListener('change', () => onChange(s.value)); return s; };
      const chk = (label, on, fn) => { const c = h('input', { type: 'checkbox', checked: !!on }); c.addEventListener('change', () => fn(c.checked)); return h('label', { class: 'pt-check' }, c, ' ' + label); };
      let one = 32e6; try { one = await paint.files.maxPixels(); } catch { /* default */ }
      const color = h('input', { type: 'color', value: store.get('gridColor', '') || '#5078c8', 'aria-label': 'Grid colour' });
      color.addEventListener('input', () => { store.set('gridColor', color.value); applyGrid(); });
      const resetColor = h('button', { type: 'button', class: 'pt-mini', textContent: 'Automatic' }); resetColor.addEventListener('click', () => { store.del('gridColor'); applyGrid(); });
      const keys = h('button', { type: 'button', class: 'pt-mini', textContent: 'Keyboard shortcuts…' }); keys.addEventListener('click', () => { Promise.resolve(paint.runCommand('app.shortcuts-open')).catch(e => paint.fail(e)); });
      const body = h('div', { class: 'pt-app-grid' },
        h('label', { textContent: 'Units' }), sel('Units', [['px', 'Pixels'], ['cm', 'Centimetres'], ['in', 'Inches']], app.units || 'px', v => { app.units = v; app.savePrefs(); app.shell.sync(); app.view.drawOverlay(); }),
        h('label', { textContent: 'Pictures' }), chk('Open pictures in tabs (several at once)', store.get('tabs', true) !== false, v => store.set('tabs', v)),
        h('label', { textContent: 'Rulers' }), chk('Show rulers', app.view?.showRulers, v => { store.set('rulers', v); app.view.setRulers(v); }),
        h('label', { textContent: 'Grid' }), h('div', {}, chk('Show the grid', app.view?.showGrid, v => { app.view.showGrid = v; app.view.drawOverlay(); }), ...num('Size', 'gridStep', 'px', '0 = automatic'), h('div', { class: 'pt-row' }, h('span', { textContent: 'Colour' }), color, resetColor)),
        h('label', { textContent: 'Checkerboard' }), h('div', {}, ...num('Square size', 'checker', 'px')),
        h('label', { textContent: 'History' }), h('div', {}, ...num('Steps to keep', 'historySteps', 'steps', 'More steps use more memory')),
        h('label', { textContent: 'Memory' }), h('div', {}, ...num('Pictures together', 'memoryMp', 'M px', `0 = automatic (${mp(one * 2)})`)),
        h('label', { textContent: 'Autosave' }), h('div', {}, ...num('Every', 'autosaveMin', 'min', '0 = off. A recovery copy is also kept when the page is hidden.')),
        h('label', { textContent: 'Scripts' }), h('div', {}, ...num('Stop a script after', 'scriptSeconds', 'sec')),
        h('label', { textContent: 'Theme' }), sel('Theme', MODES, store.get('theme', 'auto'), v => store.set('theme', v)),
        h('label', { textContent: 'Keys' }), keys);
      const r = await paint.dialog('Preferences', { body, wide: true, buttons: [['Put everything back to the defaults', 'reset'], ['Done', 'ok', { primary: true }]], onButton: v => { if (v === 'reset') { for (const k of [...Object.keys(LIMITS), 'gridColor', 'theme', 'rulers', 'tabs']) store.del(k); app.units = 'px'; app.savePrefs(); app.view.showGrid = false; app.view.setRulers(false); applyAll(); applyChecker(); app.shell.sync(); paint.toast('Preferences are back to the defaults.'); return true; } return true; } }).result;
      void r;
    }
  },
};
