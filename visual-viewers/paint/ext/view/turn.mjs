// Paint: turn or mirror the view without changing the picture (Photoshop's Rotate View tool and View > Flip Horizontal,
// GIMP's View > Flip & Rotate). Hold R and drag on the picture to turn it, Shift for 15° steps, or pick the Rotate view
// tool (next to the hand; on a phone one finger turns the view); the pointer code in paint-tools.mjs does the drag.
// View > Rotate view has steps, the mirror and Reset; while the view is turned the status bar shows the angle with a Reset
// button. Every tool keeps hitting the right pixels: the view maps pointer positions back.
import { viewOf } from './view-api.mjs?v=bbe3c53b';

// The Rotate view tool: a drag turns the view about the middle of the window (the pointer code turns the view for a tool
// with turnsView); a compass in the middle points to the top of the picture. Esc or a double click: upright again.
class RotateViewTool {
  constructor(paint) { this.paint = paint; this.turnsView = true; }
  key(e) { const v = viewOf(this.paint); if (e.key === 'Escape' && v?.turned) { v.setTurn(0, false); return true; } return false; }
  dblclick() { viewOf(this.paint)?.setTurn(0, false); }
  overlay(o, v) {
    const c = o.canvas, d = v.dpr || 1, x = c.width / 2, y = c.height / 2, r = 22 * d; // the middle stays in the middle when turned
    o.save();
    o.lineWidth = 1.5 * d; o.strokeStyle = 'rgba(30,40,60,.7)'; o.fillStyle = 'rgba(255,255,255,.55)';
    o.beginPath(); o.arc(x, y, r, 0, Math.PI * 2); o.fill(); o.stroke();
    o.fillStyle = '#e53935'; o.beginPath(); o.moveTo(x, y - r + 3 * d); o.lineTo(x - 5 * d, y); o.lineTo(x + 5 * d, y); o.closePath(); o.fill(); // the top of the picture
    o.fillStyle = 'rgba(30,40,60,.8)'; o.beginPath(); o.moveTo(x, y + r - 3 * d); o.lineTo(x - 5 * d, y); o.lineTo(x + 5 * d, y); o.closePath(); o.fill();
    o.restore();
  }
}

export default {
  id: 'view.turn',
  name: 'Rotate or flip the view',
  setup(paint) {
    paint.addStyle(new URL('./view.css?v=2cc93ffc', import.meta.url));
    const v = () => viewOf(paint);
    const tip = () => { if (!paint.settings.get('tipShown', false)) { paint.settings.set('tipShown', true); paint.toast('Tip: hold R and drag on the picture to turn the view freely (Shift: 15° steps).'); } };
    const turnBy = d => { v().setTurn(v().rot + d); tip(); };
    paint.addMenuItem({
      menu: 'View', label: 'Rotate view', after: 'Zoom to selection',
      sub: [
        { label: 'Turn 15° left', run: () => turnBy(-15) },
        { label: 'Turn 15° right', run: () => turnBy(15) },
        { label: 'Turn 90° left', run: () => turnBy(-90) },
        { label: 'Turn 90° right', run: () => turnBy(90) },
        { label: 'Turn 180°', run: () => turnBy(180) },
        { label: 'Turn by dragging (Rotate view tool)', run: () => paint.setTool('rotate-view') },
        '-',
        { label: 'Flip the view horizontally', run: () => v().setTurn(v().rot, !v().flipped), checked: () => !!v().flipped },
        { label: 'Reset rotation and flip', run: () => v().setTurn(0, false), enabled: () => !!v().turned },
      ],
    });
    paint.addCommand({ id: 'view.rotate', name: 'Turn the view', run: (p, a = {}) => v().setTurn(a.deg ?? (v().rot + (a.by || 0)), a.flip ?? v().flipped) });
    paint.addCommand({ id: 'view.reset-turn', name: 'Reset the view rotation', run: () => v().setTurn(0, false) });

    // the Rotate view tool (in the hand's group of the toolbox) and its options: the angle, the mirror and Reset
    let angleF = null, flipC = null;
    paint.addTool({
      id: 'rotate-view', name: 'Rotate view', icon: '↻', group: 'hand', after: 'magnifier', cursor: 'grab', // (the magnifier keeps its place after the hand)
      create: p => new RotateViewTool(p),
      options: ui => {
        const view = v();
        angleF = ui.number({ label: 'Angle', min: -180, max: 180, step: 1, unit: '°', default: Math.round(view?.rot || 0), onChange: a => v().setTurn(a) });
        flipC = ui.check({ label: 'Mirror', title: 'Show the picture mirrored (the picture itself does not change)', default: !!view?.flipped, onChange: on => v().setTurn(v().rot, on) });
        return [angleF, flipC, ui.button({ label: 'Reset view', title: 'Show the picture upright again (Esc)', run: () => v().setTurn(0, false) })];
      },
    });

    // the status bar note: "↻ 30°" (and "mirrored") with Reset, only while the view is turned or mirrored
    let box = null, label = null;
    const build = () => {
      const slot = paint.slot('status'); if (!slot || typeof document === 'undefined') return false;
      const { h } = paint.ui;
      label = h('span', { class: 'pt-xturn-label', title: 'The view is turned (the picture itself is not). Hold R and drag to turn it.' });
      const reset = h('button', { type: 'button', textContent: 'Reset', title: 'Show the picture upright again', 'aria-label': 'Reset the view rotation' });
      reset.addEventListener('click', () => { v().setTurn(0, false); paint.app.focusCanvas?.(); });
      box = h('span', { class: 'pt-xturn', hidden: true }, label, reset);
      slot.append(box);
      return true;
    };
    const sync = () => {
      const view = v(); if (!view) return;
      // the Rotate view tool's options follow the view (not while the angle is being typed)
      if (angleF?.isConnected && !angleF.contains(document.activeElement)) angleF.set?.(Math.round(view.rot));
      if (flipC?.isConnected) { const c = flipC.querySelector('input'); if (c) c.checked = !!view.flipped; }
      if (!box && !build()) return;
      box.hidden = !view.turned;
      label.textContent = (view.rot ? '↻ ' + (+view.rot.toFixed(1)) + '°' : '') + (view.flipped ? (view.rot ? ' · ' : '') + '⇋ mirrored' : '');
    };
    // each picture keeps its own turn (pictures in tabs, as each window in Photoshop); a newly opened picture is upright
    const turns = new WeakMap(); let shown = null;
    const docChanged = () => {
      const view = v(), doc = paint.doc; if (!view || !doc || doc === shown) return;
      if (shown) turns.set(shown, { rot: view.rot, flipped: view.flipped });
      shown = doc;
      const t = turns.get(doc) || { rot: 0, flipped: false };
      if (t.rot !== view.rot || t.flipped !== view.flipped) { const fitted = view.fitted; view.setTurn(t.rot, t.flipped); if (fitted) view.fit(); }
    };
    paint.on('view', () => { if (!shown) shown = paint.doc; sync(); });
    paint.on('doc', () => { docChanged(); sync(); });
  },
};
