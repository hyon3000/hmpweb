// Paint: the picture the selection tools look at (the active layer, or all visible layers with "All layers") and a key
// that changes only when those pixels may have changed (another picture, another layer, an undo step that changed pixels
// or layers; a new selection does not count). Shared by the Magnetic lasso and the Quick selection brush.
const ids = new WeakMap(); let nextId = 1;
const idOf = o => { if (!ids.has(o)) ids.set(o, nextId++); return ids.get(o); };

export function pictureKey(paint) {
  const app = paint.app, H = app.history, steps = H?.steps || [];
  let k = (H?.index ?? 0) - 1;
  while (k >= 0 && !(steps[k]?.tiles?.length || steps[k]?.before)) k--;
  return [idOf(app.doc), steps[k] ? idOf(steps[k]) : 0, app.opts.sampleAll ? 'all' : idOf(app.layer || app.doc)].join('|');
}
// A copy of that picture, the size of the document: { width, height, data }
export function pictureImage(paint) {
  const app = paint.app, d = app.doc, r = { x: 0, y: 0, w: d.width, h: d.height };
  return app.opts.sampleAll || !app.layer ? paint.composite(r) : paint.read(app.layer, r);
}
