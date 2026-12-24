// Paint: Edit > Paste special > Paste into (Shift+Ctrl+Alt+V) and Paste outside, like Photoshop. The copied picture goes on a
// new layer whose layer mask is the selection (Paste outside: everything but the selection), so only that part shows. Until
// it is put down it floats: drag it, or scale and turn it with its handles, and it stays clipped to the mask while it moves;
// Enter or a click outside puts it down, Esc (or Undo) takes it all back. The whole paste is one undo step.
import { readClipboard } from '../../paint-files.mjs?v=0';
import { flattenRegion } from '../../paint-doc.mjs?v=0';

// The picture on the clipboard (the system's, then Paint's own copy), or null
async function clipboardPicture(paint) {
  const f = await readClipboard();
  if (f) {
    try { const r = await paint.files.decode(f); if (r?.img) return r.img; if (r?.doc) return flattenRegion(r.doc); } catch { /* not a picture Paint reads: try Paint's own copy */ }
  }
  return paint.app.clip?.img || null;
}
// A picture floating over a new layer (with an optional layer mask) inside one open undo step: put down, it lands on that
// layer; cancelled, the layer goes away again. Returns { layer, float }. (A helper for the feature API.)
export function floatOnNewLayer(paint, img, { name = 'Layer', mask = null, x = 0, y = 0, stepName = 'Paste' } = {}) {
  const app = paint.app, d = app.doc;
  const layer = paint.createLayer(d.width, d.height, { name });
  if (mask) layer.mask = mask;
  const float = app.floatImage({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, x, y, stepName, layer); // opens the step
  app.history.saveStructure(); // inside that step: cancel and undo remove the layer
  d.layers.splice(Math.min(d.layers.length, app.active + 1), 0, layer);
  app.view.invalidateAll(); app.view.invalidate(); app.onLayers?.(); app.refreshPanels?.();
  return { layer, float };
}
// The selection as a layer mask over the whole picture (Paste outside: the rest of the picture)
export function selectionMask(sel, outside = false) {
  const data = new Uint8Array(sel.width * sel.height);
  for (let k = 0; k < data.length; k++) data[k] = outside ? 255 - sel.data[k] : sel.data[k];
  return { x: 0, y: 0, width: sel.width, height: sel.height, data, enabled: true, background: outside ? 255 : 0 };
}
export async function pasteInto(paint, { outside = false, img = null } = {}) {
  const app = paint.app;
  await app.commitPending();
  const sel = paint.selection;
  if (!sel) { paint.toast(outside ? 'Select an area first: the picture is pasted around it.' : 'Select an area first: the picture is pasted inside it.'); return null; }
  img ||= await clipboardPicture(paint);
  if (!img?.width || !img?.height) { paint.toast('There is no picture to paste. Copy a picture first (Ctrl+C).'); return null; }
  if (img.width * img.height > await paint.files.maxPixels()) { paint.toast('That picture is too big to paste here.'); return null; }
  const d = app.doc, b = outside ? { x: 0, y: 0, w: d.width, h: d.height } : paint.selectionBounds() || { x: 0, y: 0, w: d.width, h: d.height };
  const x = Math.round(b.x + b.w / 2 - img.width / 2), y = Math.round(b.y + b.h / 2 - img.height / 2); // centred on the selection
  const name = outside ? 'Paste outside' : 'Paste into';
  const { layer } = floatOnNewLayer(paint, img, { name: outside ? 'Pasted outside' : 'Pasted into', mask: selectionMask(sel, outside), x, y, stepName: name });
  app.sel = null; app.view.selChanged(); // the selection became the mask (Esc or Undo bring it back)
  const off = paint.on('history', () => { // put down: no selection afterwards (Photoshop), and the new layer is the one to work on
    off();
    const i = app.doc.layers.indexOf(layer); if (i < 0) return;
    const H = app.history, s = H.steps[H.index - 1];
    if (s?.name === name && s.selAfter) { s.selAfter = null; app.sel = null; app.view.selChanged(); }
    if (app.advanced) app.setActive(i);
  });
  if (!String(app.toolId).startsWith('select')) app.setTool('select-rect'); // the selection tools move, scale and put down floating pictures
  paint.toast(`Drag the picture into place (only the part ${outside ? 'outside' : 'inside'} the selection shows), or drag its handles to scale or turn it. Enter puts it down, Esc cancels.`);
  return layer;
}

export default {
  id: 'select.paste-into',
  name: 'Paste into and Paste outside',
  setup(paint) {
    const enabled = p => !!p.selection;
    paint.addMenuItem({ menu: 'Edit', label: 'Paste special', after: 'Paste from file…', sub: [
      { label: 'Paste into', key: 'Shift+Ctrl+Alt+V', run: p => pasteInto(p), enabled },
      { label: 'Paste outside', run: p => pasteInto(p, { outside: true }), enabled },
    ] });
    paint.addCommand({ id: 'select.paste-into', name: 'Paste into', run: (p, args) => pasteInto(p, { img: args?.img || null }) });
    paint.addCommand({ id: 'select.paste-outside', name: 'Paste outside', run: (p, args) => pasteInto(p, { outside: true, img: args?.img || null }) });
  },
};
