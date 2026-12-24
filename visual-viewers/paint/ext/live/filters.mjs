// Group C, checklist 22: live filters (GIMP 3 non-destructive filters, Photoshop smart filters). Any effect of the Effects
// and Adjustments menus can sit on a layer as an entry that can be turned off, moved, changed again (its own settings
// window with the saved values), limited to a selection, and mixed with a blend mode and an opacity. The entries are
// listed under the layer in the Layers panel. Layer > Live filters > Apply puts them into the pixels.
import { BLENDS } from '../../paint-doc.mjs?v=0';
import { groupsOf } from '../../paint-effects.mjs?v=0';
import { LIVE, SMART, liveFilters, effects, effectById, tellOnce, typeOf } from './common.mjs?v=0';
import { drawLive, runChain, maskAt, forget } from './live-render.mjs?v=0';

const defaultsOf = e => Object.fromEntries((e.params || []).map(p => [p.key, p.default && typeof p.default === 'object' ? JSON.parse(JSON.stringify(p.default)) : p.default]));
const clone = v => JSON.parse(JSON.stringify(v));
const copyEntry = f => ({ ...f, params: clone(f.params || {}), ...(f.mask ? { mask: { ...f.mask, data: new Uint8Array(f.mask.data) } } : {}) });

// The selection as a filter limit (cut to its box; outside it the filter does not show)
function selectionMask(paint) {
  const s = paint.selection, b = s && paint.selectionBounds(); if (!b) return null;
  const data = new Uint8Array(b.w * b.h);
  for (let j = 0; j < b.h; j++) data.set(s.data.subarray((b.y + j) * s.width + b.x, (b.y + j) * s.width + b.x + b.w), j * b.w);
  return { x: b.x, y: b.y, width: b.w, height: b.h, data };
}
// Keeps a new filter list on the layer (one undo step). Masks are kept in document pixels with today's layer box.
export function saveFilters(paint, l, filters, name) {
  const anchor = l.ext?.live?.anchor, now = { x: l.x, y: l.y, w: l.width, h: l.height };
  const list = filters.map(f => f.mask ? { ...f, mask: maskAt(f, l, anchor) } : f);
  const ext = { ...(l.ext || {}) };
  if (list.length) { ext.live = { ...(l.ext?.live || {}), filters: list, anchor: now }; if (!ext.type) ext.type = LIVE; }
  else { delete ext.live; if (ext.type === LIVE) delete ext.type; }
  paint.setLayer(l, { ext }, name);
}
export function addFilterEntry(paint, l, e, params, { mask = selectionMask(paint) } = {}) {
  const entry = { id: e.id, name: e.name, params: { ...defaultsOf(e), ...clone(params || {}) }, on: true, blend: 'normal', opacity: 1, ...(mask ? { mask } : {}) };
  saveFilters(paint, l, [...liveFilters(l).map(copyEntry), entry], 'Live filter: ' + e.name);
  return entry;
}

/* ---------- the settings window of one entry (new or kept) ---------- */
export async function editEntry(paint, l, { index = -1, e = null, params = null } = {}) {
  const list = await effects(paint.app), cur = liveFilters(l).map(copyEntry);
  const old = index >= 0 ? cur[index] : null;
  e ||= effectById(list, old?.id);
  if (!e) { paint.toast('This filter is not available in this version of Paint; it stays on the layer as it is.'); return; }
  const sel = selectionMask(paint);
  const entry = old ? copyEntry(old) : { id: e.id, name: e.name, params: { ...defaultsOf(e), ...clone(params || {}) }, on: true, blend: 'normal', opacity: 1, ...(sel ? { mask: sel } : {}) };
  const ui = paint.ui, h = ui.h, values = entry.params;
  const pv = paint.preview(l);
  let ac = null, seq = 0, timer = 0;
  const filtersNow = () => { const f = cur.slice(); if (index >= 0) f[index] = entry; else f.push(entry); return f; };
  const update = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      ac?.abort(); ac = new AbortController(); const my = ++seq;
      runChain(paint.app, { x: l.x, y: l.y, width: l.width, height: l.height, data: l.data }, filtersNow(), list, { signal: ac.signal, anchor: l.ext?.live?.anchor, owner: l })
        .then(out => { if (my === seq) pv.show(out, { x: out.x, y: out.y, w: out.width, h: out.height }); }, () => {});
    }, 60);
  };
  let controls = e.params?.length ? ui.paramControls(e.params, values, update) : ui.hint('This filter has no settings.');
  const blend = h('select', { 'aria-label': 'Blend mode' }, BLENDS.map(([v, n]) => h('option', { value: v, textContent: n })));
  blend.value = entry.blend || 'normal'; blend.addEventListener('change', () => { entry.blend = blend.value; update(); });
  const op = ui.numberField({ label: 'Opacity', min: 0, max: 100, step: 1, value: Math.round((entry.opacity ?? 1) * 100), unit: '%', onInput: v => { entry.opacity = Math.max(0, Math.min(100, v)) / 100; update(); } });
  const limit = h('input', { type: 'checkbox', checked: !!entry.mask, disabled: !entry.mask && !sel });
  limit.addEventListener('change', () => { if (limit.checked) entry.mask = sel || entry.mask; else delete entry.mask; update(); });
  const resel = sel && old?.mask ? ui.button({ label: 'Use the current selection', run: () => { entry.mask = sel; limit.checked = true; update(); } }) : null;
  const body = h('div', { class: 'pt-effect pt-live-entry' }, controls,
    h('div', { class: 'pt-sub', textContent: 'Mixing' }),
    h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Blend' }), blend), op,
    h('label', { class: 'pt-field pt-check' }, limit, h('span', { textContent: 'Only inside the selection' })), resel,
    ui.hint('The layer keeps its own pixels: this filter can be changed or taken away at any time.'));
  update();
  const dlg = paint.dialog((old ? '' : 'Live filter: ') + e.name, { body, cls: 'pt-effect-dlg pt-side', modal: false, buttons: [['Reset', 'reset'], ['OK', 'ok', { primary: true }], ['Cancel', 'cancel']],
    onButton: v => { if (v !== 'reset') return; for (const k of Object.keys(values)) delete values[k]; Object.assign(values, defaultsOf(e)); const fresh = e.params?.length ? ui.paramControls(e.params, values, update) : controls; controls.replaceWith(fresh); controls = fresh; update(); return false; } });
  const res = await dlg.result;
  clearTimeout(timer); ac?.abort(); seq++; pv.stop();
  if (res !== 'ok' || !paint.layers.includes(l)) return;
  const now = liveFilters(l).map(copyEntry); // the layer's list now (it may have changed while the window was open)
  if (index >= 0 && index < now.length && now[index].id === entry.id) now[index] = entry; else now.push(entry);
  saveFilters(paint, l, now, (old ? 'Change live filter: ' : 'Live filter: ') + e.name);
}

/* ---------- choosing an effect ---------- */
export async function pickEffect(paint, title = 'Add a live filter') {
  const list = (await effects(paint.app)).filter(e => e.id !== 'hmp:chroma-key');
  const h = paint.ui.h;
  const search = h('input', { type: 'search', placeholder: 'Search effects', 'aria-label': 'Search effects' });
  const pick = h('select', { size: 12, class: 'pt-live-pick', 'aria-label': 'Effects' });
  const fill = () => {
    const q = search.value.trim().toLowerCase(); pick.textContent = '';
    for (const g of groupsOf(list)) {
      const items = list.filter(e => e.group === g && (!q || e.name.toLowerCase().includes(q)));
      if (items.length) pick.append(h('optgroup', { label: g }, items.map(e => h('option', { value: e.id, textContent: e.name }))));
    }
    if (pick.options.length) pick.selectedIndex = 0;
  };
  fill(); search.addEventListener('input', fill);
  let chosen = null;
  const d = paint.dialog(title, { body: h('div', { class: 'pt-live-picker' }, search, pick, paint.ui.hint('The filter is added to the layer as a live filter: it can be changed or taken away later.')),
    buttons: [['Next', 'ok', { primary: true }], ['Cancel', 'cancel']], onButton: v => { if (v === 'ok') { chosen = list.find(e => e.id === pick.value) || null; if (!chosen) return false; } } });
  pick.addEventListener('dblclick', () => { chosen = list.find(e => e.id === pick.value) || null; if (chosen) d.close('ok'); });
  const r = await d.result;
  return r === 'ok' ? chosen : null;
}
export async function addLiveFilter(paint, l = paint.layer) {
  if (!l) return;
  if (typeOf(l) && typeOf(l) !== LIVE && typeOf(l) !== SMART) { paint.toast('Live filters go on picture layers and smart objects. Pick one in the Layers panel.'); return; }
  const e = await pickEffect(paint); if (!e) return;
  await editEntry(paint, l, { e });
}
// Puts the filters into the layer's pixels (one undo step)
export async function applyFilters(paint, l = paint.layer) {
  if (!l || !liveFilters(l).length) return;
  if (typeOf(l) === SMART) { paint.toast('This is a smart object: rasterize it (Layer > Smart object > Rasterize) to put its filters into pixels.'); return; }
  const list = await effects(paint.app), on = liveFilters(l).filter(f => f.on !== false);
  const out = await paint.job('Applying the live filters…', ({ signal }) => runChain(paint.app, { x: l.x, y: l.y, width: l.width, height: l.height, data: l.data.slice() }, on, list, { signal, anchor: l.ext?.live?.anchor, owner: l }));
  await paint.step('Apply live filters', () => {
    if (on.length) paint.setPixels(l, out, out.x, out.y);
    const ext = { ...l.ext }; delete ext.live; if (ext.type === LIVE) delete ext.type;
    paint.setLayer(l, { ext });
  });
  forget(l);
}

/* ---------- the entries under the layer in the Layers panel ---------- */
function rows(l, paint) {
  const list = liveFilters(l); if (!list.length) return [];
  const h = paint.ui.h, out = [];
  const btn = (text, title, run) => { const b = h('button', { type: 'button', class: 'pt-mini pt-live-btn', title, 'aria-label': title, textContent: text }); b.addEventListener('click', ev => { ev.stopPropagation(); run(); }); return b; };
  const save = (filters, name) => saveFilters(paint, l, filters, name);
  const allOn = list.every(f => f.on !== false);
  const head = h('div', { class: 'pt-liverow pt-livehead' },
    btn(allOn ? '👁︎' : '·', allOn ? 'Turn all live filters off' : 'Turn all live filters on', () => save(list.map(f => ({ ...copyEntry(f), on: !allOn })), allOn ? 'Turn live filters off' : 'Turn live filters on')),
    h('span', { class: 'pt-live-name', textContent: 'Live filters' }),
    btn('＋', 'Add a live filter', () => { paint.setActive(paint.layers.indexOf(l)); addLiveFilter(paint, l).catch(err => paint.fail(err)); }));
  out.push(head);
  for (let i = list.length - 1; i >= 0; i--) { // the last filter on top, as layers
    const f = list[i];
    const eye = btn(f.on !== false ? '👁︎' : '·', f.on !== false ? 'Turn this filter off' : 'Turn this filter on', () => { const n = list.map(copyEntry); n[i].on = !(f.on !== false); save(n, (n[i].on ? 'Turn on ' : 'Turn off ') + f.name); });
    const name = h('button', { type: 'button', class: 'pt-live-name pt-live-open', title: 'Change the settings', textContent: f.name + (f.mask ? ' ◩' : '') + ((f.blend && f.blend !== 'normal') || (f.opacity ?? 1) < 1 ? ' ·' + Math.round((f.opacity ?? 1) * 100) + '%' : '') });
    name.addEventListener('click', ev => { ev.stopPropagation(); editEntry(paint, l, { index: i }).catch(err => paint.fail(err)); });
    const move = d => () => { const n = list.map(copyEntry); const [x] = n.splice(i, 1); n.splice(i + d, 0, x); save(n, 'Move live filter'); };
    out.push(h('div', { class: 'pt-liverow' + (f.on === false ? ' off' : ''), dataset: { i } }, eye, name,
      i < list.length - 1 ? btn('▲', 'Move up (applied later)', move(1)) : null, i > 0 ? btn('▼', 'Move down (applied earlier)', move(-1)) : null,
      btn('✕', 'Delete this filter', () => save(list.filter((_, k) => k !== i).map(copyEntry), 'Delete live filter: ' + f.name))));
  }
  return out;
}

export default {
  id: 'live.filters',
  name: 'Live filters',
  setup(paint) {
    paint.addStyle(new URL('./live.css?v=0', import.meta.url));
    paint.addLayerType({ type: LIVE, mark: 'ƒ', draw: drawLive, rows: (l, p) => rows(l, p) });
    paint.addMenuItem({ menu: 'Layer', label: 'Live filters', after: 'Layer style (shadow, glow, stroke, bevel)…', sub: [
      { label: 'Add live filter…', run: p => addLiveFilter(p) },
      { label: 'Apply live filters to the pixels', run: p => applyFilters(p), enabled: p => liveFilters(p.layer).length > 0 && typeOf(p.layer) !== SMART },
      { label: 'Delete all live filters', run: p => saveFilters(p, p.layer, [], 'Delete live filters'), enabled: p => liveFilters(p.layer).length > 0 },
    ] });
    paint.addMenuItem({ menu: 'Effects', label: 'Add as live filter…', separator: 'before', run: p => addLiveFilter(p) });
    paint.on('tool', id => { if (id === 'picker' && paint.layers.some(l => liveFilters(l).length)) tellOnce(paint, 'picker-live', 'The colour picker reads the layers\' own pixels: live filters are not included in the colour it picks.'); });
  },
};
export { rows as filterRows };
