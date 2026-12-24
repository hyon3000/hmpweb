// Paint: turn or mirror the view without changing the picture (Photoshop's Rotate View tool and View > Flip Horizontal,
// GIMP's View > Flip & Rotate). Hold R and drag on the picture to turn it, Shift for 15° steps (the pointer code in
// paint-tools.mjs does the drag); View > Rotate view has steps, the mirror and Reset; while the view is turned the status
// bar shows the angle with a Reset button. Every tool keeps hitting the right pixels: the view maps pointer positions back.
import { viewOf } from './view-api.mjs?v=0';

export default {
  id: 'view.turn',
  name: 'Rotate or flip the view',
  setup(paint) {
    paint.addStyle(new URL('./view.css?v=0', import.meta.url));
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
        '-',
        { label: 'Flip the view horizontally', run: () => v().setTurn(v().rot, !v().flipped), checked: () => !!v().flipped },
        { label: 'Reset rotation and flip', run: () => v().setTurn(0, false), enabled: () => !!v().turned },
      ],
    });
    paint.addCommand({ id: 'view.rotate', name: 'Turn the view', run: (p, a = {}) => v().setTurn(a.deg ?? (v().rot + (a.by || 0)), a.flip ?? v().flipped) });
    paint.addCommand({ id: 'view.reset-turn', name: 'Reset the view rotation', run: () => v().setTurn(0, false) });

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
      const view = v(); if (!view || (!box && !build())) return;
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
