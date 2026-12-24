// Paint text: the Character controls (checklist 167, 168, 169). Tracking, kerning, leading, scale, baseline shift, outline,
// warp and text-on-path, kept on the text layer (layer.text.fx) so it stays editable. The same controls are in the Character
// panel (Advanced view) and in small windows opened from the options bar. While a text is being typed they change it; without
// one they set the defaults of the next text.
import { normFx, defaultFx, WARP_STYLES } from './text-layout.mjs?v=0';
import { hex, parseHex } from '../../paint-ui.mjs?v=0';

export default {
  id: 'text.character',
  name: 'Character options (outline, spacing, warp, path)',
  setup(paint) {
    const ui = paint.ui, { h } = ui, app = () => paint.app;
    const box = () => { const t = app()._tool; return t && app().toolId === 'text' && t.box ? t : null; };
    const get = () => normFx(box()?.box.fx || app().opts.textFx);
    function set(mut) {
      const fx = structuredClone(get()); mut(fx);
      const a = app(); a.opts.textFx = { ...structuredClone(fx), path: null }; a.savePrefs?.(); // the defaults of the next text (a path belongs to one text)
      const t = box(); if (t) t.setStyle({ fx });
    }
    const field = (label, min, max, step, unit, read, write) => { const f = ui.numberField({ label, min, max, step, value: read(get()), unit, slider: true, onInput: v => set(fx => write(fx, v)) }); f.classList.add('pt-opt'); return f; };
    const choice = (label, choices, read, write) => { const s = h('select', { 'aria-label': label }, choices.map(([v, n]) => h('option', { value: v, textContent: n }))); s.value = read(get()); s.addEventListener('change', () => set(fx => write(fx, s.value))); return h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: label }), s); };
    const check = (label, read, write, title) => { const c = h('input', { type: 'checkbox', checked: !!read(get()) }); c.addEventListener('change', () => set(fx => write(fx, c.checked))); return h('label', { class: 'pt-opt pt-check', title: title || label }, c, h('span', { textContent: label })); };
    const group = (title, ...kids) => h('div', { class: 'pt-chargroup' }, h('h4', { textContent: title }), ...kids.filter(Boolean));

    const spacing = () => {
      const pairs = h('input', { type: 'text', value: get().kernPairs, placeholder: 'AV:-80, To:-40', 'aria-label': 'Kerning pairs' });
      pairs.addEventListener('input', () => set(fx => { fx.kernPairs = pairs.value; }));
      const row = h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: 'Pairs' }), pairs);
      const kernSel = choice('Kerning', [['metric', 'Metrics (the font’s own)'], ['none', 'None'], ['manual', 'Metrics + my pairs']], f => f.kerning, (f, v) => { f.kerning = v; row.hidden = v !== 'manual'; });
      row.hidden = get().kerning !== 'manual';
      return group('Spacing', kernSel, row, field('Tracking', -200, 1000, 5, '', f => f.tracking, (f, v) => { f.tracking = v; }),
        field('Leading', 50, 300, 1, '%', f => f.leading, (f, v) => { f.leading = v; }), field('Scale width', 10, 500, 1, '%', f => f.hscale, (f, v) => { f.hscale = v; }),
        field('Scale height', 10, 500, 1, '%', f => f.vscale, (f, v) => { f.vscale = v; }), field('Baseline', -200, 200, 1, 'px', f => f.baseline, (f, v) => { f.baseline = v; }));
    };
    const outline = () => {
      const col = h('input', { type: 'color', value: hex(get().outline.color), 'aria-label': 'Outline colour' });
      col.addEventListener('input', () => set(fx => { fx.outline.color = parseHex(col.value) || [0, 0, 0, 255]; }));
      return group('Outline', check('Outline', f => f.outline.on, (f, v) => { f.outline.on = v; }), field('Width', 1, 60, 1, 'px', f => f.outline.width, (f, v) => { f.outline.width = v; }),
        h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: 'Colour' }), col),
        choice('Position', [['outside', 'Outside'], ['center', 'Centre'], ['inside', 'Inside']], f => f.outline.pos, (f, v) => { f.outline.pos = v; }),
        check('Fill the letters', f => f.outline.fill !== false, (f, v) => { f.outline.fill = v; }, 'Off: only the outline is drawn'));
    };
    const warp = () => group('Warp text', choice('Style', WARP_STYLES, f => f.warp.style, (f, v) => { f.warp.style = v; }),
      field('Bend', -100, 100, 1, '%', f => f.warp.bend, (f, v) => { f.warp.bend = v; }), field('Horizontal distortion', -100, 100, 1, '%', f => f.warp.hdist, (f, v) => { f.warp.hdist = v; }),
      field('Vertical distortion', -100, 100, 1, '%', f => f.warp.vdist, (f, v) => { f.warp.vdist = v; }));
    const onPath = () => {
      const t = box(), p = t?.box.fx?.path;
      return group('Text on a path', ui.hint(p ? 'The text runs along the path.' : 'Click on a path with the Text tool to type along it.'),
        p ? field('Start', -2000, 5000, 1, 'px', f => f.path?.offset || 0, (f, v) => { if (f.path) f.path.offset = v; }) : null,
        p ? check('Other side', f => !!f.path?.reverse, (f, v) => { if (f.path) f.path.reverse = v; }) : null,
        p ? ui.button({ label: 'Take off the path', run: () => { set(fx => { fx.path = null; }); const t2 = box(); if (t2?.box.fx) t2.box.fx.path = null; t2?.setStyle({}); } }) : null);
    };
    const reset = () => ui.button({ label: 'Reset character options', run: () => { const a = app(); a.opts.textFx = undefined; a.savePrefs?.(); const t = box(); if (t) t.setStyle({ fx: { ...defaultFx(), path: t.box.fx?.path || null } }); } });
    const all = () => h('div', { class: 'pt-char' }, spacing(), outline(), warp(), onPath(), reset());

    function window_(title, build) {
      const body = h('div', { class: 'pt-char' }, build());
      paint.dialog(title, { body, buttons: [['Close', 'ok', { primary: true }]], modal: false, cls: 'pt-side' });
    }
    paint.addToolOptions(['text'], ui2 => [
      ui2.button({ label: 'Character…', title: 'Kerning, tracking, leading, scale, baseline, outline, warp and text on a path', run: () => window_('Character', all) }),
    ]);
    paint.addPanel({ id: 'text.character', name: 'Character', render: all });
  },
};
