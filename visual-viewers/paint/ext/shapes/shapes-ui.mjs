// Paint shapes: pattern fill, "Define pattern from selection" (checklist 182) and editable vector shape layers (188).
//  - Pattern… (options bar of the Shape tool): choose a built-in or own pattern, its colours, scale and offset.
//  - A shape put down as a layer ("As a new layer") stays a shape layer: double-click it with the Shape tool (or Layer > Edit
//    shape) to change its geometry, fill, pattern and stroke again; Layer > Rasterize > Text or shape makes it pixels.
//  - On screen a shape layer is drawn from its shape, so it stays sharp when zoomed in (the layer's pixels are used for files).
import { hex, parseHex } from '../../paint-ui.mjs?v=ff480f9c';
import { drawShapeOn } from '../../paint-tools.mjs?v=6ff4752f';
import { BUILTIN_PATTERNS, defaultPattern, patternTile, encodeTile, limitTile, customTiles, resolveShapePattern } from './shape-fill.mjs?v=2183617a';

export default {
  id: 'shapes.vector',
  name: 'Pattern fill and editable shape layers',
  setup(paint) {
    const ui = paint.ui, { h } = ui;
    paint.addStyle(new URL('./shapes.css?v=512b09e5', import.meta.url));
    const own = () => paint.settings.get('patterns', []);
    const loadOwn = () => { for (const p of own()) customTiles.set(p.name, { w: p.w, h: p.h, b64: p.b64 }); };
    loadOwn();
    const tool = () => ['shape', 'line', 'curve'].includes(paint.tool) ? paint.activeTool : null;
    const current = () => paint.option('shapePattern') || null;
    // the pattern of the shape being drawn, else the default of the next shapes
    function apply(p) {
      paint.setOption('shapePattern', p ? JSON.parse(JSON.stringify(p)) : undefined);
      const t = tool(); if (t?.s && t.s.p === undefined) t.restyle({ pattern: resolveShapePattern(p) });
    }
    function thumb(p) {
      const cv = document.createElement('canvas'); const t = patternTile(p); cv.width = t.width; cv.height = t.height;
      cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0); return cv;
    }
    function openPattern() {
      let p = current() || null;
      const colours = { fg: paint.color('fg'), bg: paint.color('bg') };
      const mkp = id => ({ ...(p || defaultPattern()), id, name: undefined, fg: p?.fg || colours.fg, bg: p?.bg || colours.bg });
      const grid = h('div', { class: 'pt-patgrid', role: 'listbox', 'aria-label': 'Patterns' });
      const scale = ui.numberField({ label: 'Scale', min: 10, max: 800, step: 5, value: p?.scale ?? 100, unit: '%', slider: true, onInput: v => change({ scale: v }) });
      const ox = ui.numberField({ label: 'Offset X', min: -500, max: 500, step: 1, value: p?.ox ?? 0, unit: 'px', slider: true, onInput: v => change({ ox: v }) });
      const oy = ui.numberField({ label: 'Offset Y', min: -500, max: 500, step: 1, value: p?.oy ?? 0, unit: 'px', slider: true, onInput: v => change({ oy: v }) });
      const c1 = h('input', { type: 'color', value: hex(p?.fg || colours.fg), 'aria-label': 'Pattern colour 1' }), c2 = h('input', { type: 'color', value: hex(p?.bg || colours.bg), 'aria-label': 'Pattern colour 2' });
      c1.addEventListener('input', () => change({ fg: parseHex(c1.value) })); c2.addEventListener('input', () => change({ bg: parseHex(c2.value) }));
      const note = h('p', { class: 'pt-hint', textContent: '' });
      function change(patch) { if (!p) return; p = { ...p, ...patch }; apply(p); }
      function pick(id, name) { p = { ...mkp(id), scale: p?.scale ?? 100, ox: p?.ox ?? 0, oy: p?.oy ?? 0 }; if (id === 'custom') p.name = name; apply(p); draw(); }
      function draw() {
        const cells = [['none', 'No pattern'], ...BUILTIN_PATTERNS, ...own().map(o => ['custom:' + o.name, o.name])];
        grid.replaceChildren(...cells.map(([id, name]) => {
          const isCustom = id.startsWith('custom:'), key = isCustom ? 'custom' : id;
          const on = id === 'none' ? !p : p && p.id === key && (!isCustom || p.name === id.slice(7));
          const b = h('button', { type: 'button', class: 'pt-patcell' + (on ? ' on' : ''), role: 'option', title: name, 'aria-selected': String(!!on), autofocus: !!on });
          if (id === 'none') b.append(h('span', { textContent: '✕', style: 'font-size:28px;line-height:42px' }));
          else b.append(thumb(isCustom ? { id: 'custom', tile: own().find(o => o.name === id.slice(7)), fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] } : { id, fg: p?.fg || colours.fg, bg: p?.bg || colours.bg }));
          b.append(h('span', { class: 'pt-patname', textContent: name })); // the whole name, on two lines when needed
          b.addEventListener('click', () => { if (id === 'none') { p = null; apply(null); draw(); } else pick(key, isCustom ? id.slice(7) : undefined); });
          return b;
        }));
      }
      const define = ui.button({ label: 'Define pattern from selection', title: 'Makes a pattern from the selected area of the picture', run: () => {
        const r = paint.selectionBounds();
        if (!r || r.w < 2 || r.h < 2) { note.textContent = 'Select an area of the picture first, then try again.'; return; }
        const img = limitTile(paint.composite(r, {}));
        const list = own(), name = `My pattern ${(list.reduce((m, o) => Math.max(m, +(/(\d+)$/.exec(o.name) || [])[1] || 0), 0)) + 1}`, tile = encodeTile(img);
        paint.settings.set('patterns', [...list, { name, ...tile }].slice(-12)); loadOwn();
        pick('custom', name); note.textContent = `Saved as "${name}".`;
      } });
      const del = ui.button({ label: 'Remove my pattern', run: () => { if (p?.id !== 'custom') { note.textContent = 'Pick one of your own patterns to remove it.'; return; } paint.settings.set('patterns', own().filter(o => o.name !== p.name)); customTiles.delete(p.name); p = null; apply(null); draw(); } });
      draw();
      // both colours on one row above the patterns (drawn in them), so they are on screen without scrolling, also on a phone
      const colourRow = h('div', { class: 'pt-patcolours' }, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Colour 1' }), c1), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Colour 2' }), c2));
      paint.dialog('Pattern fill for shapes', { body: h('div', { class: 'pt-patwin' }, colourRow, grid, scale, ox, oy,
        h('div', { class: 'pt-patbtns' }, define, del), note), buttons: [['Close', 'ok', { primary: true }]], modal: false, cls: 'pt-side' });
    }
    const editLayer = () => {
      const l = paint.layer;
      if (!l?.shape) { paint.toast('Pick a shape layer first. Shapes put down with "As a new layer" are shape layers.'); return; }
      const id = l.shape.id, tid = id === 'line' ? 'line' : id === 'curve' ? 'curve' : 'shape';
      paint.setTool(tid); if (!paint.activeTool?.reedit?.(l)) paint.toast('This shape could not be opened.');
    };
    paint.addToolOptions(['shape'], u => [
      u.button({ label: 'Pattern…', title: 'Fill the shape with a pattern', run: openPattern }),
      u.button({ label: 'Edit shape layer', title: 'Change the shape of the selected shape layer (or double-click it)', run: editLayer }),
    ]);
    paint.addCommand({ id: 'shapes.edit', name: 'Edit the shape layer', run: editLayer, enabled: p => !!p.layer?.shape });
    paint.addMenuItem({ menu: 'Layer', label: 'Edit shape', run: editLayer, enabled: p => !!p.layer?.shape });

    // crisp shape layers: when zoomed in, the layer's pixels are replaced on screen by the shape drawn at that zoom (not while the
    // shape is open for editing, with layer styles or a fill below 100 %); files keep using the pixels
    const crisp = (t, { layer: l, zoom, editing, styled }) => {
      const s = l.shape; if (!s || zoom <= 1.01 || editing || styled || (l.fill ?? 1) !== 1) return;
      t.clearRect(l.x, l.y, l.width, l.height);
      t.save(); t.beginPath(); t.rect(l.x, l.y, l.width, l.height); t.clip(); drawShapeOn(t, s); t.restore();
    };
    const drawn = new WeakMap(); // layer -> remove function
    function sync() {
      for (const l of paint.layers) {
        if (l.shape && !drawn.has(l)) drawn.set(l, paint.drawOnLayer(l, crisp));
        else if (!l.shape && drawn.has(l)) { drawn.get(l)(); drawn.delete(l); } // rasterized
      }
    }
    for (const ev of ['history', 'doc']) paint.on(ev, () => { try { sync(); } catch { /* only a sharper picture */ } });
  },
};
