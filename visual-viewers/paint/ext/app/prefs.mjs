// Preferences (checklist 241): Edit > Preferences… One window for units, rulers, grid, checkerboard, history, memory,
// autosave, theme and the shortcuts. Everything is kept in settings and applied at once (and again at the next start).
import { store, later, mp } from './store.mjs?v=0';
import { MODES } from './theme.mjs?v=0';
import { docsFor } from './docs.mjs?v=0';

// Pure: the settings with their limits (used by the window and by tests).
export const LIMITS = { gridStep: [0, 1024], checker: [4, 32], historySteps: [5, 500], memoryMp: [0, 400], autosaveMin: [0, 60], scriptSeconds: [5, 600] };
export const clampPref = (key, v) => { const [lo, hi] = LIMITS[key]; v = Math.round(+v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };
// A checkerboard tile pattern of `size` css pixels (canvas pattern made by the caller's canvas factory).
export function checkerPattern(ctx, size, make = () => document.createElement('canvas')) {
  const c = make(); c.width = c.height = size * 2;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size * 2, size * 2); g.fillStyle = '#d6d6d6'; g.fillRect(0, 0, size, size); g.fillRect(size, size, size, size);
  return ctx.createPattern(c, 'repeat');
}

export default {
  id: 'app.prefs',
  name: 'Preferences',
  setup(paint) {
    const h = paint.ui.h, app = paint.app;
    paint.addStyle(new URL('./app.css?v=0', import.meta.url));
    paint.addMenuItem({ menu: 'Edit', label: 'Preferences…', after: 'Keyboard shortcuts…', run: () => dialog() });
    paint.addCommand({ id: 'app.prefs-open', name: 'Open Preferences', run: () => dialog() });

    let gridPatched = false;
    function applyGrid() {
      const v = app.view; if (!v) return;
      v.gridStep = store.get('gridStep', 0);
      if (!gridPatched && typeof v.drawGrid === 'function') { // the grid's colour: the same drawing with another stroke colour
        gridPatched = true;
        const orig = v.drawGrid.bind(v);
        v.drawGrid = o => { const col = store.get('gridColor', ''); if (!col) return orig(o); return orig(new Proxy(o, { get: (t, k) => { const x = t[k]; return typeof x === 'function' ? x.bind(t) : x; }, set: (t, k, val) => { t[k] = k === 'strokeStyle' ? col : val; return true; } })); };
      }
      v.drawOverlay?.();
    }
    function applyChecker() {
      const v = app.view, n = store.get('checker', 8); if (!v || typeof document === 'undefined') return;
      const ctx = document.createElement('canvas').getContext('2d');
      v.checker = checkerPattern(ctx, Math.round(n * (v.dpr || 1)));
      v.invalidateAll?.();
    }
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
