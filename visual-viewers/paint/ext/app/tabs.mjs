// Tabs for the open pictures (checklist 4) and dragging a layer or selection to another picture (233).
// The bar sits in Paint's top slot and shows only when two or more pictures are open, so a single picture looks as before
// (only the bar hides: other features' bars in that slot, such as a smart object's, stay).
import { docsFor } from './docs.mjs?v=da8ea3ac';
import { later } from './store.mjs?v=70f6a263';

const MIME = 'application/x-hmp-paint-drag';

// A layer copy for another picture: the pixels are copied at the start of the drag, with the layer mask and the features'
// data (an adjustment layer, live filters, a smart object stay what they are).
export function layerCopy(l) {
  const c = { name: l.name || 'Layer', x: l.x || 0, y: l.y || 0, width: l.width, height: l.height, data: new Uint8ClampedArray(l.data), opacity: l.opacity ?? 1, blend: l.blend || 'normal', visible: l.visible !== false };
  if (l.mask?.data) c.mask = { ...l.mask, data: new Uint8Array(l.mask.data) };
  if (l.ext) { try { c.ext = structuredClone(l.ext); } catch { /* something a copy cannot hold: the pixels go alone */ } }
  return c;
}
// Where a dropped layer goes in the other picture: where it was when it fits there, else in the middle.
export function dropPosition(l, doc) {
  const fits = l.x >= 0 && l.y >= 0 && l.x + l.width <= doc.width && l.y + l.height <= doc.height;
  return fits ? { x: l.x, y: l.y } : { x: Math.round((doc.width - l.width) / 2), y: Math.round((doc.height - l.height) / 2) };
}

export default {
  id: 'app.tabs',
  name: 'Several pictures at once',
  setup(paint) {
    const docs = docsFor(paint), h = paint.ui.h;
    let drag = null, bar = null, sig = '', timer = 0, hoverTimer = 0, hoverId = 0;

    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'File', label: 'New picture in a new tab', after: 'New…', run: () => docs.addBlank() });
    paint.addMenuItem({ menu: 'File', label: 'Close this picture', before: 'Close Paint', enabled: () => docs.tabs.length > 1, run: () => docs.close(docs.active) });
    const step = d => { const k = docs.tabs.findIndex(t => t.id === docs.active), n = docs.tabs.length; return docs.switchTo(docs.tabs[(k + d + n) % n].id); };
    paint.addMenuItem({ menu: 'Window', label: 'Next picture', run: () => step(1), enabled: () => docs.tabs.length > 1 });
    paint.addMenuItem({ menu: 'Window', label: 'Previous picture', run: () => step(-1), enabled: () => docs.tabs.length > 1 });
    paint.addMenuItem({ menu: 'Window', label: 'Open pictures', separator: 'before', sub: () => docs.list().map(i => ({ label: i.name + (i.dirty ? ' •' : ''), checked: () => i.id === docs.active, run: () => docs.switchTo(i.id) })) });

    // ----- the bar -----
    const render = force => {
      const slot = paint.slot('top'); if (!slot) return;
      const list = docs.list(), sel = !!paint.selection, s = list.map(i => i.id).join() + '|' + list.map(i => i.name + (i.dirty ? '*' : '') + (i.active ? '!' : '')).join() + '|' + sel;
      if (s === sig && !force) return;
      const same = list.map(i => i.id).join() === sig.split('|')[0];
      sig = s;
      if (!bar) { bar = h('div', { class: 'pt-tabs', role: 'tablist', 'aria-label': 'Open pictures' }); slot.append(bar); }
      bar.hidden = list.length < 2; // (only the bar: the slot stays for other features' bars)
      if (same && bar.children.length) { // same tabs: only update them, so a drag over a tab is not interrupted
        list.forEach((i, k) => update(bar.children[k], i));
        chip();
        return;
      }
      bar.replaceChildren(...list.map(make), plus(), chipEl());
      chip();
    };
    const update = (t, i) => {
      t.classList.toggle('on', i.active); t.setAttribute('aria-selected', String(i.active));
      t.querySelector('.pt-tab-name').textContent = i.name; t.querySelector('.pt-tab-dot').hidden = !i.dirty; t.title = `${i.name} (${i.width} × ${i.height})`;
    };
    const make = i => {
      const t = h('div', { class: 'pt-tab', role: 'tab', tabindex: '0', dataset: { id: String(i.id) } }, h('span', { class: 'pt-tab-dot', textContent: '●', title: 'Has changes that are not saved' }), h('span', { class: 'pt-tab-name' }),
        h('button', { type: 'button', class: 'pt-tab-x', 'aria-label': 'Close this picture', title: 'Close this picture', textContent: '×' }));
      update(t, i);
      t.addEventListener('click', e => { if (e.target.closest('.pt-tab-x')) docs.close(i.id).catch(x => paint.fail(x)); else docs.switchTo(i.id).catch(x => paint.fail(x)); });
      t.addEventListener('auxclick', e => { if (e.button === 1) docs.close(i.id).catch(x => paint.fail(x)); });
      t.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); docs.switchTo(i.id); } });
      t.addEventListener('dragover', e => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; t.classList.add('over'); if (hoverId !== i.id) { clearTimeout(hoverTimer); hoverId = i.id; hoverTimer = setTimeout(() => docs.switchTo(i.id), 550); } });
      t.addEventListener('dragleave', () => { t.classList.remove('over'); clearTimeout(hoverTimer); hoverId = 0; });
      t.addEventListener('drop', async e => { e.preventDefault(); t.classList.remove('over'); clearTimeout(hoverTimer); hoverId = 0; await dropOn(i.id); });
      return t;
    };
    const plus = () => { const b = h('button', { type: 'button', class: 'pt-tab-new', title: 'New picture in a new tab', 'aria-label': 'New picture in a new tab', textContent: '+' }); b.addEventListener('click', () => docs.addBlank().catch(x => paint.fail(x))); return b; };
    const chipEl = () => h('span', { class: 'pt-tab-chip', draggable: 'true', hidden: true, title: 'Drag this onto another picture\'s tab to copy the selected part there as a new layer', textContent: '⠿ Selection' });
    const chip = () => {
      const c = bar?.querySelector('.pt-tab-chip'); if (!c) return;
      c.hidden = !paint.selection;
      if (!c.dataset.on) { c.dataset.on = '1'; c.addEventListener('dragstart', e => { start(e, selectionCopy()); }); c.addEventListener('dragend', () => { drag = null; }); }
    };

    // ----- dragging (233) -----
    const start = (e, copy) => {
      if (!copy) { e.preventDefault(); return; }
      drag = copy; e.dataTransfer.setData(MIME, '1'); e.dataTransfer.effectAllowed = 'copy';
    };
    const selectionCopy = () => {
      const b = paint.selectionBounds(); if (!b) return null;
      const img = paint.composite(b), m = paint.selectionIn(b);
      for (let k = 0; k < m.length; k++) img.data[k * 4 + 3] = Math.round(img.data[k * 4 + 3] * m[k] / 255); // (selectionIn gives the bytes themselves)
      return { name: 'Selection from ' + paint.fileName, x: b.x, y: b.y, width: b.w, height: b.h, data: img.data, opacity: 1, blend: 'normal', visible: true };
    };
    const dropOn = async id => {
      const c = drag; drag = null; if (!c) return;
      try {
        if (id !== docs.active) await docs.switchTo(id);
        const pos = dropPosition(c, paint.doc), layer = paint.createLayer(c.width, c.height, { name: c.name, x: pos.x, y: pos.y, data: c.data });
        layer.opacity = c.opacity; layer.blend = c.blend;
        if (c.mask) layer.mask = { ...c.mask, x: (c.mask.x || 0) + pos.x - c.x, y: (c.mask.y || 0) + pos.y - c.y }; // (the mask moves with its layer)
        if (c.ext) layer.ext = c.ext; // (a feature layer stays one: text, adjustment, smart object...)
        await paint.step('Drop layer', () => paint.addLayer(layer)); // (addLayer's { name } would rename the layer: it keeps its own)
        paint.toast(`Added "${c.name}" as a new layer in ${paint.fileName}.`);
      } catch (e) { paint.fail(e, 'The layer could not be added to that picture.'); }
    };
    later(() => {
      const root = paint.app.dialog; if (!root) return;
      root.addEventListener('dragstart', e => { // a layer row of the Layers panel
        const row = e.target.closest?.('.pt-layerrow'); if (!row) return;
        const i = +e.dataTransfer.getData('text/x-paint-layer'); const l = paint.layers[i];
        if (docs.tabs.length > 1 && l) start(e, layerCopy(l));
      });
      root.addEventListener('dragend', () => { drag = null; });
      const stage = paint.view.stage;
      stage.addEventListener('dragover', e => { if (drag && e.dataTransfer.types.includes(MIME)) e.preventDefault(); });
      stage.addEventListener('drop', e => { if (drag && e.dataTransfer.types.includes(MIME)) { e.preventDefault(); e.stopPropagation(); void dropOn(docs.active); } });
      render(true);
      timer = setInterval(() => { if (!root.isConnected) return; render(); }, 600);
    });
    docs.onChange(() => render());
    paint.on('history', () => render());
    paint.on('selection', () => render());
    paint.on('doc', () => render());
    paint.on('close', () => { clearInterval(timer); });
  },
};
