// Paint feature: brush dynamics (Photoshop's Brush Settings: tip shape, shape dynamics, scattering, colour dynamics,
// transfer) for every brush tool, and the pen settings (pressure curve; pressure on size, opacity and flow; pen tilt).
// Settings are kept per tool; the pen settings are shared. Options bar: "Brush settings…"; also Edit > Brush settings….
import { provide, provided, BRUSH_TOOLS, settingsTool } from './hook.mjs?v=a2ead4cb';
import { DYN_DEFAULTS, normDyn, normPen, dynActive } from './dynamics-core.mjs?v=a4cd430a';

export default {
  id: 'brushes.dynamics',
  name: 'Brush dynamics and pen settings',
  setup(paint) {
    const cache = new Map();
    let penCache = null, tilt = null;
    const dynOf = id => { id = settingsTool(id); if (!cache.has(id)) cache.set(id, normDyn(paint.settings.get('tool:' + id))); return cache.get(id); };
    const penOf = () => penCache ||= normPen(paint.settings.get('pen'));
    const buttons = new Map(); // tool id -> its "Brush settings…" button in the options bar
    const mark = id => { const b = buttons.get(id); b?.classList?.toggle('pt-bs-on', dynActive(dynOf(id)) || !!provided('tip')?.(id)); };
    const ctx = {
      dynOf, penOf,
      // only what differs from the defaults is kept
      saveDyn(id, d) { const n = normDyn(d), keep = {}; for (const k of Object.keys(DYN_DEFAULTS)) if (n[k] !== DYN_DEFAULTS[k]) keep[k] = n[k]; paint.settings.set('tool:' + id, keep); cache.set(id, n); mark(id); },
      savePen(p) { const n = normPen(p); paint.settings.set('pen', { curve: n.curve, points: n.curve === 'custom' ? n.points : undefined, minSize: n.minSize, flow: n.flow }); penCache = n; },
      tilt: () => tilt, setTilt(t) { tilt = t; }, mark,
    };
    provide(paint, 'dyn', dynOf);
    provide(paint, 'pen', penOf);
    provide(paint, 'tilt', () => tilt);
    provide(paint, 'markTool', mark);

    // pen tilt: Paint's pointer handling passes only the pressure, so the tilt is read from the pointer events themselves
    if (typeof window !== 'undefined' && window.addEventListener) {
      const onPen = e => { tilt = e.pointerType === 'pen' ? { x: e.tiltX || 0, y: e.tiltY || 0 } : null; };
      window.addEventListener('pointerdown', onPen, true);
      window.addEventListener('pointermove', onPen, true);
      paint.on('close', () => { window.removeEventListener('pointerdown', onPen, true); window.removeEventListener('pointermove', onPen, true); });
    }

    let open = null; // the open Brush settings window
    const openSettings = async (toolId = paint.tool) => {
      const id = settingsTool(toolId);
      if (open?.isOpen()) { open.show(id); return; }
      const { openBrushSettings } = await import('./settings-dialog.mjs?v=8507cc40');
      open = openBrushSettings(paint, ctx, id);
    };
    ctx.openSettings = openSettings;
    paint.on('tool', id => { if (open?.isOpen() && BRUSH_TOOLS.includes(id)) open.show(id); });

    for (const id of BRUSH_TOOLS) paint.addToolOptions([id], ui => {
      const b = ui.button({ label: 'Brush settings…', title: 'Brush tip shape, dynamics and pen pressure (like Photoshop\'s Brush Settings)', run: () => openSettings(id) });
      buttons.set(id, b); mark(id);
      return [b];
    });
    paint.addMenuItem({ menu: 'Edit', label: 'Brush settings…', after: 'Define brush preset…', run: () => openSettings() });
    paint.addCommand({ id: 'brushes.settings', name: 'Brush settings', run: (p, args) => openSettings(args?.tool) });
    paint.addStyle(new URL('./brushes.css?v=c1430c7d', import.meta.url).href);
  },
};
