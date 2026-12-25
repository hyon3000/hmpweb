// Paint: the pixels of a layer as they were at another state of the history (an earlier one, or one that was undone), read
// from Paint's own tile history (paint-doc.mjs, class History) without changing the picture, the history or anything else.
// The History brush (history-brush.mjs) paints from it. Pure: no DOM; it only reads.
//
// State J is the picture after the first J steps of history.steps: 0 is before the first step kept (the picture as it was
// opened, unless the oldest steps were dropped), history.index is the picture now.
//
// What the history keeps (paint-doc.mjs): per step, the 128 x 128 tiles of each pixel buffer it changed ({ buf, x, y, data },
// buf being a layer's data array at the time), and when it changed the layer list or a layer's settings, snapshots of the
// structure before and after it (document size, the list of layer objects, each layer's place, size and pixel buffer by
// reference; a layer that grows gets a new buffer and the old one lives on in the snapshot). Undo and redo swap the saved tiles
// with the buffers, so the tiles of an applied step (k < index) hold the pixels from before the step, and those of an undone
// step the pixels after it. Undoing a step puts its tiles back (last tile first), then restores its "before" snapshot; redoing
// restores its "after" snapshot, then puts its tiles back.
//
// So the layer L at state J is exactly what undo or redo would leave:
//  - its place, size and buffer B: from the "before" snapshot of the FIRST step in [J, index) that has one (undoing restores it
//    last), or for J > index from the "after" snapshot of the LAST step in [index, J) that has one (redoing restores it last);
//    with no such step, as the layer is now (or as it was before the open step, history.cur, when that step changed the layer
//    list). L not in that layer list: it did not exist then.
//  - each tile of B: for J <= index, the copy saved by the FIRST step in [J, index) that changed that tile of B (undoing puts
//    the copies back from the last step to the first, so the first one stays); for J > index, the copy saved by the LAST step
//    in [index, J) that changed it; when no step in between changed it, B's pixels now. (B may not belong to any layer now:
//    nothing has written into it since then.) While a step is open (a stroke being painted), a tile it already changed is read
//    from the copy it saved before changing it, so the stroke never sees its own pixels.
// Nothing is copied ahead of time: the saved copies are used as they are (undo and redo replace a step's copy with a new array
// and never write into the old one), and a tile of B that has to come from B itself is copied the first time it is read.
import { TILE, intersect } from '../../paint-doc.mjs?v=87b894ff';

// The state an entry of the history leads to: k + 1 for history.steps[k], 0 for null (the start); -1 when the step is no
// longer in the history (dropped from the start, or removed when the picture was changed after going back).
export function stateOf(history, step) {
  if (!step) return 0;
  const k = history.steps.indexOf(step);
  return k < 0 ? -1 : k + 1;
}

// The structure snapshot that holds the layer list at state J, or null when it is the one of the document now (taken before
// the open step's changes when that step saved one).
export function structureAt(history, J) {
  const { steps, index } = history;
  if (J < index) { for (let k = J; k < index; k++) if (steps[k].before) return steps[k].before; }
  else if (J > index) { for (let k = J - 1; k >= index; k--) if (steps[k].after) return steps[k].after; }
  return history.cur?.before || null;
}

// Layer `layer` of document `doc` at state J of `history`: a LayerState (ok: true, the layer's place and size then, the
// canvas size then, read(r), tile(tx, ty), image()), or { ok: false, reason: 'state' | 'layer' } when J is not a state of
// this history or the layer was not in the picture at that state. Valid until the history records, undoes or redoes a step
// (a step that is open, such as the stroke being painted, may go on: see above).
export function layerAtState(history, doc, layer, J) {
  if (!Number.isInteger(J) || J < 0 || J > history.steps.length) return { ok: false, reason: 'state' };
  const snap = structureAt(history, J);
  let g;
  if (snap) {
    const i = snap.layers.indexOf(layer);
    if (i < 0) return { ok: false, reason: 'layer' };
    const p = snap.props[i];
    g = { x: p.x, y: p.y, width: p.width, height: p.height, data: p.data, docWidth: snap.width, docHeight: snap.height };
  } else {
    if (!doc.layers.includes(layer)) return { ok: false, reason: 'layer' };
    g = { x: layer.x, y: layer.y, width: layer.width, height: layer.height, data: layer.data, docWidth: doc.width, docHeight: doc.height };
  }
  if (!(g.width >= 0 && g.height >= 0) || !g.data || g.data.length < g.width * g.height * 4) return { ok: false, reason: 'layer' };
  return new LayerState(history, g, J);
}

const keyOf = (x, y) => (y / TILE) * 65536 + x / TILE;

export class LayerState {
  constructor(history, g, J) {
    this.ok = true; this.J = J; this.history = history;
    this.x = g.x; this.y = g.y; this.width = g.width; this.height = g.height; this.docWidth = g.docWidth; this.docHeight = g.docHeight;
    this.buf = g.data;
    this.saved = new Map(); // tile key -> the copy a step between J and now saved of that tile of the buffer
    this.tiles = new Map(); // tile key -> { x, y, w, h, d } handed out
    this.open = null; this.openSeen = 0; this.openTiles = new Map(); // the open step's copies (it may grow while being read)
    const { steps, index } = history;
    if (J <= index) for (let k = J; k < index; k++) this.take(steps[k].tiles, true); // the first step that changed a tile wins
    else for (let k = index; k < J; k++) this.take(steps[k].tiles, false); // the last one wins
  }
  ours(t) { return t.buf === this.buf && t.bpp === 4 && t.bw === this.width; }
  take(list, keepFirst) {
    for (const t of list) {
      if (!this.ours(t)) continue;
      const k = keyOf(t.x, t.y);
      if (!keepFirst || !this.saved.has(k)) this.saved.set(k, t.data);
    }
  }
  // The copy the open step saved of tile (x, y) before changing it, or null.
  fromOpenStep(k) {
    const cur = this.history.cur;
    if (!cur) return null;
    if (cur !== this.open) { this.open = cur; this.openSeen = 0; this.openTiles.clear(); }
    const list = cur.tiles;
    for (; this.openSeen < list.length; this.openSeen++) {
      const t = list[this.openSeen];
      if (this.ours(t)) { const q = keyOf(t.x, t.y); if (!this.openTiles.has(q)) this.openTiles.set(q, t.data); }
    }
    return this.openTiles.get(k) || null;
  }
  // Tile (tx, ty) of the layer at that state, in layer pixels: { x, y, w, h, d } (d: RGBA of w x h; do not change it).
  tile(tx, ty) {
    const k = ty * 65536 + tx;
    let t = this.tiles.get(k);
    if (t) return t;
    const x = tx * TILE, y = ty * TILE, w = Math.min(TILE, this.width - x), h = Math.min(TILE, this.height - y);
    let d = this.saved.get(k) || this.fromOpenStep(k);
    if (!d || d.length !== w * h * 4) {
      d = new Uint8ClampedArray(w * h * 4);
      const B = this.buf, W = this.width;
      for (let j = 0; j < h; j++) d.set(B.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4);
    }
    t = { x, y, w, h, d };
    this.tiles.set(k, t);
    return t;
  }
  // Rectangle r (document pixels) of the layer at that state; transparent outside the layer as it was then.
  read(r) {
    const out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) };
    const b = intersect(r, { x: this.x, y: this.y, w: this.width, h: this.height });
    if (!b) return out;
    const lx0 = b.x - this.x, ly0 = b.y - this.y, lx1 = lx0 + b.w, ly1 = ly0 + b.h;
    for (let ty = Math.floor(ly0 / TILE); ty * TILE < ly1; ty++) for (let tx = Math.floor(lx0 / TILE); tx * TILE < lx1; tx++) {
      const t = this.tile(tx, ty), x0 = Math.max(lx0, t.x), x1 = Math.min(lx1, t.x + t.w), y0 = Math.max(ly0, t.y), y1 = Math.min(ly1, t.y + t.h);
      for (let j = y0; j < y1; j++) out.data.set(t.d.subarray(((j - t.y) * t.w + (x0 - t.x)) * 4, ((j - t.y) * t.w + (x1 - t.x)) * 4), ((j + this.y - r.y) * r.w + (x0 + this.x - r.x)) * 4);
    }
    return out;
  }
  // The whole layer at that state: { x, y, width, height, data } (a copy).
  image() { const img = this.read({ x: this.x, y: this.y, w: this.width, h: this.height }); return { x: this.x, y: this.y, width: this.width, height: this.height, data: img.data }; }
}
