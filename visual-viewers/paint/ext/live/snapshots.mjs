// Group C, checklist 228: named snapshots (Photoshop's History snapshots). "New snapshot" keeps the whole picture as it is
// now under a name; clicking a snapshot brings that picture back (one step, so Undo returns to where you were); snapshots
// can be renamed and deleted. As in Photoshop they are not undone by Undo. They are kept in .hmpaint project files.
import { copyLayer } from '../../paint-doc.mjs?v=87b894ff';

const lists = new WeakMap(); // document -> [{ name, time, doc: { width, height, resolution, layers, ext } }]
const thumbs = new WeakMap(); // snapshot -> canvas
export const snapshotsOf = doc => lists.get(doc) || [];
export function setSnapshots(doc, list) { if (Array.isArray(list) && list.length) lists.set(doc, list.filter(s => s?.doc?.layers)); else lists.delete(doc); }
const cloneExt = v => v === undefined ? undefined : typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
const copies = layers => layers.map(l => copyLayer(l, l.name));
const bytesOf = s => s.doc.layers.reduce((n, l) => n + l.data.length + (l.mask?.data.length || 0), 0);

export function takeSnapshot(paint, name) {
  const d = paint.doc, list = snapshotsOf(d).slice();
  const s = { name: name || 'Snapshot ' + (list.length + 1), time: Date.now(), doc: { width: d.width, height: d.height, resolution: d.resolution, layers: copies(d.layers), ext: cloneExt(d.ext) } };
  list.push(s); lists.set(d, list);
  thumbs.set(s, thumbCanvas(paint, d.layers, d.width, d.height, false)); // drawn from the picture on screen (live filter results are ready)
  paint.app.refreshPanels?.();
  const mb = bytesOf(s) / 1048576;
  paint.toast(mb > 200 ? `Snapshot kept. It holds a full copy of the picture (${Math.round(mb)} MB of memory); delete snapshots you no longer need.` : 'Snapshot kept: click it in the Snapshots panel to go back to this picture.');
  return s;
}
export async function restoreSnapshot(paint, s) {
  if (!s?.doc) return;
  await paint.step('Snapshot: ' + s.name, () => {
    paint.saveStructure();
    const d = paint.doc, active = paint.layers.indexOf(paint.layer);
    d.layers.splice(0, d.layers.length, ...copies(s.doc.layers)); // copies: the snapshot itself never changes
    d.width = s.doc.width; d.height = s.doc.height; d.resolution = s.doc.resolution;
    if (s.doc.ext === undefined) delete d.ext; else d.ext = cloneExt(s.doc.ext);
    paint.setActive(Math.max(0, Math.min(d.layers.length - 1, active)));
    paint.view.redraw();
  });
  paint.view.fit();
}
function removeSnapshot(paint, s) { setSnapshots(paint.doc, snapshotsOf(paint.doc).filter(x => x !== s)); paint.app.refreshPanels?.(); }
async function renameSnapshot(paint, s) {
  const h = paint.ui.h, input = h('input', { type: 'text', value: s.name, 'aria-label': 'Name' });
  const d = paint.dialog('Rename snapshot', { body: h('div', { class: 'pt-field' }, input), buttons: [['OK', 'ok', { primary: true }], ['Cancel', 'cancel']], onOpen: () => { input.focus(); input.select(); } });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); d.close('ok'); } });
  if (await d.result === 'ok' && input.value.trim()) { s.name = input.value.trim().slice(0, 80); paint.app.refreshPanels?.(); }
}
function thumbCanvas(paint, layers, W, H, exact) {
  const k = Math.min(48 / W, 36 / H, 1), out = document.createElement('canvas'); out.width = Math.max(1, Math.round(W * k)); out.height = Math.max(1, Math.round(H * k));
  try {
    // a snapshot read from a file: drawn at full size (its live filters are made then), unless that is very big
    const c = paint.renderCanvas({ x: 0, y: 0, w: W, h: H }, { layers, scale: exact && W * H <= 4e6 ? 1 : k, background: [255, 255, 255, 255] });
    const g = out.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, out.width, out.height); c.width = 0;
  } catch { /* an empty thumbnail */ }
  return out;
}
function thumbOf(paint, s) {
  let c = thumbs.get(s); if (c) return c;
  c = thumbCanvas(paint, s.doc.layers, s.doc.width, s.doc.height, true);
  thumbs.set(s, c);
  return c;
}
function panel(paint) {
  const h = paint.ui.h, list = snapshotsOf(paint.doc);
  const add = h('button', { type: 'button', class: 'pt-obtn', textContent: '＋ New snapshot', title: 'Keep the picture as it is now' });
  add.addEventListener('click', () => takeSnapshot(paint));
  const rows = list.map(s => {
    const t = thumbOf(paint, s), view = h('canvas', { width: t.width, height: t.height });
    view.getContext('2d').drawImage(t, 0, 0);
    const go = h('button', { type: 'button', class: 'pt-snapname', title: 'Go back to this picture (Undo returns)', textContent: s.name });
    go.addEventListener('click', () => restoreSnapshot(paint, s).catch(e => paint.fail(e)));
    go.addEventListener('dblclick', e => { e.preventDefault(); renameSnapshot(paint, s); });
    const time = h('small', { textContent: new Date(s.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    const ren = h('button', { type: 'button', class: 'pt-mini pt-live-btn', title: 'Rename', 'aria-label': 'Rename ' + s.name, textContent: '✎' });
    ren.addEventListener('click', () => renameSnapshot(paint, s));
    const del = h('button', { type: 'button', class: 'pt-mini pt-live-btn', title: 'Delete', 'aria-label': 'Delete ' + s.name, textContent: '✕' });
    del.addEventListener('click', () => removeSnapshot(paint, s));
    return h('div', { class: 'pt-snaprow' }, view, go, time, ren, del);
  });
  return h('div', { class: 'pt-snaps' }, add, ...rows,
    paint.ui.hint(list.length ? 'Click a snapshot to go back to it. Snapshots are kept in .hmpaint project files.' : 'A snapshot keeps the whole picture as it is now, to come back to it later.'));
}

export default {
  id: 'live.snapshots',
  name: 'Snapshots',
  setup(paint) {
    paint.addStyle(new URL('./live.css?v=3600acf1', import.meta.url));
    paint.addPanel({ id: 'snapshots', name: 'Snapshots', after: 'history', render: p => panel(p) });
    paint.addMenuItem({ menu: 'Edit', label: 'New snapshot', after: 'Redo', run: p => takeSnapshot(p) });
    // copies that keep everything (crash recovery) keep the snapshots too
    paint.addPictureData({ id: 'live.snapshots', get: doc => { const l = snapshotsOf(doc); return l.length ? l : undefined; }, set: (doc, list) => setSnapshots(doc, list) });
  },
};
