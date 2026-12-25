// Paint: the picture the selection tools look at (the active layer, or all visible layers with "All layers") and a key
// that changes only when those pixels may have changed (another picture, another layer, an undo step that changed pixels
// or layers; a new selection does not count). Shared by the Magnetic lasso and the Quick selection brush.
const ids = new WeakMap(); let nextId = 1;
const idOf = o => { if (!ids.has(o)) ids.set(o, nextId++); return ids.get(o); };

export function pictureKey(paint) {
  // paint.pixelsVersion: new whenever pixels or layers may have changed (not for a selection or a path)
  return [idOf(paint.doc), paint.pixelsVersion, paint.option('sampleAll', false) ? 'all' : idOf(paint.layer || paint.doc)].join('|');
}
// A copy of that picture, the size of the document: { width, height, data }
export function pictureImage(paint) {
  const d = paint.doc, r = { x: 0, y: 0, w: d.width, h: d.height };
  return paint.option('sampleAll', false) || !paint.layer ? paint.composite(r) : paint.read(paint.layer, r);
}
