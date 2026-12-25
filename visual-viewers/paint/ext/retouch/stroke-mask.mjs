// Paint retouch tools: a brush stroke that only records how much of each pixel it covers, made by Paint's own brush engine
// (size, hardness, opacity, flow, spacing, pen pressure, and the brush tips and dynamics of ext/brushes). Tools that copy or
// erase pixels in their own way (history brush, perspective clone, background eraser) mix their pixels in from it:
//
//   const area = paint.step / beginStep ... paint.coverDoc(layer); const s = new MaskStroke(paint, docRect, brushSettings(paint));
//   const orig = new Originals(layer);
//   on each move: const r = s.add(p); if (r) { const before = orig.read(r), cov = s.coverageIn(r); ...; paint.write(layer, out, r.x, r.y); }
//
// The coverage already includes the opacity and the selection (soft edges too). Pure apart from drawBrushOutline (a canvas).
import { Stroke } from '../../paint-brush.mjs?v=d354ff1a';
import { TILE, intersect } from '../../paint-doc.mjs?v=87b894ff';

// The brush settings Paint's brush tools share (options bar: Size, Hardness, Opacity, Flow, pen pressure).
export function brushSettings(paint) {
  const g = (opt, d) => { const v = paint.ui.get({ opt, default: d }); return v === undefined || v === null ? d : v; };
  return {
    size: Math.max(1, +g('size', 8) || 8), hardness: Math.max(0, Math.min(1, (+g('hardness', 80) || 0) / 100)),
    opacity: Math.max(0.01, Math.min(1, (+g('opacity', 100) || 100) / 100)), flow: Math.max(0.01, Math.min(1, (+g('flow', 100) || 100) / 100)),
    pressureSize: g('pressureSize', true) !== false, pressureOpacity: !!g('pressureOpacity', false),
  };
}

// Options-bar controls for those shared settings (Size, Hardness, Opacity, Flow), bound to Paint's own options.
export function brushControls(ui, { hardness = true, opacity = true, flow = true } = {}) {
  return [
    ui.number({ label: 'Size', opt: 'size', default: 8, min: 1, max: 1000, unit: 'px' }),
    hardness ? ui.number({ label: 'Hardness', opt: 'hardness', default: 80, min: 0, max: 100, unit: '%' }) : null,
    opacity ? ui.number({ label: 'Opacity', opt: 'opacity', default: 100, min: 1, max: 100, unit: '%' }) : null,
    flow ? ui.number({ label: 'Flow', opt: 'flow', default: 100, min: 1, max: 100, unit: '%' }) : null,
  ].filter(Boolean);
}

export class MaskStroke {
  // area: the rectangle (document pixels) the stroke may cover, e.g. the picture { x: 0, y: 0, w, h }.
  // o: { size, hardness, opacity, flow, spacing?, pressureSize, pressureOpacity, seed?, selection? (default: the selection) }
  constructor(paint, area, o = {}) {
    this.area = { x: Math.round(area.x), y: Math.round(area.y), w: Math.max(1, Math.round(area.w)), h: Math.max(1, Math.round(area.h)) };
    this.cov = { x: this.area.x, y: this.area.y, width: this.area.w, height: this.area.h, data: new Uint8Array(this.area.w * this.area.h) };
    const sel = o.selection === undefined ? paint.selection : o.selection;
    this.stroke = new Stroke({
      target: this.cov, history: null, tool: 'paint', brush: 'brush', size: o.size || 8, hardness: o.hardness ?? 0.8,
      opacity: o.opacity ?? 1, flow: o.flow ?? 1, spacing: o.spacing, color: [255, 255, 255, 255], sel: sel || null,
      pressureSize: o.pressureSize !== false, pressureOpacity: !!o.pressureOpacity, seed: o.seed,
    });
  }
  // The stroke moves to p ({ x, y, pressure }); returns the rectangle whose coverage changed (document pixels), or null.
  add(p) { this.stroke.add(p.x, p.y, p.pressure ?? 1); return this.clip(this.stroke.takeDirty()); }
  // Airbrush-style tools: one more stamp where the pointer stands.
  tick() { this.stroke.tick(); return this.clip(this.stroke.takeDirty()); }
  end() { return this.clip(this.stroke.end()); }
  clip(r) { return r ? intersect(r, this.area) : null; }
  // Coverage 0..255 of rectangle r (document pixels) as a Uint8Array of r.w * r.h (0 outside the area).
  coverageIn(r) {
    const c = this.cov, out = new Uint8Array(r.w * r.h), b = intersect(r, this.area);
    if (!b) return out;
    for (let j = b.y; j < b.y + b.h; j++) out.set(c.data.subarray((j - c.y) * c.width + (b.x - c.x), (j - c.y) * c.width + (b.x - c.x) + b.w), (j - r.y) * r.w + (b.x - r.x));
    return out;
  }
  at(x, y) { const c = this.cov, i = Math.floor(x) - c.x, j = Math.floor(y) - c.y; return i < 0 || j < 0 || i >= c.width || j >= c.height ? 0 : c.data[j * c.width + i]; }
}

// The pixels of a layer as they were before the stroke: each 128 x 128 tile is copied the first time it is read, so read a
// rectangle before writing into it. (The layer must not grow during the stroke: call paint.coverDoc(layer) first.)
export class Originals {
  constructor(layer) { this.l = layer; this.tiles = new Map(); this.data = layer.data; }
  tile(tx, ty) {
    const k = ty * 65536 + tx;
    let t = this.tiles.get(k);
    if (t) return t;
    const l = this.l, x = tx * TILE, y = ty * TILE, w = Math.min(TILE, l.width - x), h = Math.min(TILE, l.height - y), d = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) d.set(this.data.subarray(((y + j) * l.width + x) * 4, ((y + j) * l.width + x + w) * 4), j * w * 4);
    t = { x, y, w, h, d }; this.tiles.set(k, t);
    return t;
  }
  // Rectangle r (document pixels) as it was; transparent outside the layer.
  read(r) {
    const l = this.l, out = { width: r.w, height: r.h, data: new Uint8ClampedArray(r.w * r.h * 4) };
    const b = intersect(r, { x: l.x, y: l.y, w: l.width, h: l.height }); if (!b) return out;
    const lx0 = b.x - l.x, ly0 = b.y - l.y, lx1 = lx0 + b.w, ly1 = ly0 + b.h;
    for (let ty = Math.floor(ly0 / TILE); ty * TILE < ly1; ty++) for (let tx = Math.floor(lx0 / TILE); tx * TILE < lx1; tx++) {
      const t = this.tile(tx, ty), x0 = Math.max(lx0, t.x), x1 = Math.min(lx1, t.x + t.w), y0 = Math.max(ly0, t.y), y1 = Math.min(ly1, t.y + t.h);
      for (let j = y0; j < y1; j++) out.data.set(t.d.subarray(((j - t.y) * t.w + (x0 - t.x)) * 4, ((j - t.y) * t.w + (x1 - t.x)) * 4), ((j + l.y - r.y) * r.w + (x0 + l.x - r.x)) * 4);
    }
    return out;
  }
}

// Mixes src into dst by coverage cov (0..255 per pixel; premultiplied, so transparent pixels never bleed colour): the result
// of copying src over dst with that strength. All three are the same size; returns a new image.
export function mixByCoverage(dst, src, cov) {
  const n = dst.width * dst.height, D = dst.data, S = src.data, out = { width: dst.width, height: dst.height, data: new Uint8ClampedArray(D) }, O = out.data;
  for (let p = 0; p < n; p++) {
    const c = cov[p]; if (!c) continue;
    const k = c / 255, o = p * 4, da = D[o + 3] / 255, sa = S[o + 3] / 255, a = da * (1 - k) + sa * k;
    if (a <= 0) { O[o] = O[o + 1] = O[o + 2] = O[o + 3] = 0; continue; }
    const wd = da * (1 - k) / a, ws = sa * k / a;
    O[o] = D[o] * wd + S[o] * ws; O[o + 1] = D[o + 1] * wd + S[o + 1] * ws; O[o + 2] = D[o + 2] * wd + S[o + 2] * ws; O[o + 3] = Math.round(a * 255);
  }
  return out;
}

// The brush outline around the pointer, the way Paint's brush tools draw it (device pixels).
export function drawBrushOutline(ctx, view, size, at = view.cursor) {
  if (!at) return;
  const X = view.sx(at.x), Y = view.sy(at.y), d = size * view.zoom * view.dpr;
  if (d >= 6) {
    ctx.lineWidth = view.dpr; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.beginPath(); ctx.arc(X, Y, d / 2, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.arc(X, Y, d / 2 + view.dpr, 0, Math.PI * 2); ctx.stroke();
  } else {
    const r = 5 * view.dpr; ctx.lineWidth = view.dpr; ctx.strokeStyle = 'rgba(0,0,0,.7)';
    ctx.beginPath(); ctx.moveTo(X - r, Y); ctx.lineTo(X + r, Y); ctx.moveTo(X, Y - r); ctx.lineTo(X, Y + r); ctx.stroke();
  }
}
