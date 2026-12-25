// Paint: what Warp, Cage and Puppet warp share. A session lifts the part to change (the selection, or the whole layer's
// content, or a cage's inside), shows the moved part live over the picture, and puts it down as one undo step (full size,
// in a worker with progress and Cancel) or drops it. The place it came from becomes see-through, or colour 2 where Paint
// fills holes with colour 2 (simple view, and the Background layer), like Paint's own Move.
import { renderMesh, renderJob, padImage, meshBounds } from './mesh.mjs?v=25150d24';
import { shrinkImg } from '../../fx/pack-comic-util.mjs?v=dd265767';

const PAD = 2; // clear pixels around the lifted part (its edge is drawn smooth)
const inter = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), X = Math.min(a.x + a.w, b.x + b.w), Y = Math.min(a.y + a.h, b.y + b.h); return X > x && Y > y ? { x, y, w: X - x, h: Y - y } : null; };
const union = (a, b) => { if (!a) return b; if (!b) return a; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const grow = (r, p) => ({ x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p });
const layerRect = l => ({ x: l.x, y: l.y, w: l.width, h: l.height });

export class MeshSession {
  // name: the undo step's name ('Warp'); opts.region: { rect, mask (Uint8Array of rect) } instead of selection / layer
  constructor(paint, name) { this.paint = paint; this.name = name; this.active = false; this.preview = null; this.raf = 0; this.slow = 1; }

  // Lifts the part; false (with a note to the person) when there is nothing to change.
  // hole: 'auto' (see-through, or colour 2 where Paint fills holes with it), 'colour' (colour 2) or 'keep' (the original
  // stays under the moved part).
  start({ region = null, useSelection = true, hole = 'auto' } = {}) {
    const paint = this.paint, app = paint.app;
    if (app?.quickMask) { paint.toast('Leave quick mask mode first (Q), then use ' + this.name + '.'); return false; }
    if (app?.editMask) { paint.toast(this.name + ' changes the layer\'s pixels. Turn off "Paint on the mask" first.'); return false; }
    const t = paint.target(); if (!t) return false;
    if (t.kind !== 'layer') { paint.toast(this.name + ' works on a picture layer.'); return false; }
    const layer = t.target, doc = paint.doc, docR = { x: 0, y: 0, w: doc.width, h: doc.height }, lr = layerRect(layer);
    let rect, mask = null;
    if (region) { rect = inter(region.rect, lr); mask = region.mask ? { r: region.rect, m: region.mask } : null; }
    else if (useSelection && paint.selection) { const b = paint.selectionBounds(); rect = b && inter(b, lr); mask = { r: { x: 0, y: 0, w: doc.width, h: doc.height }, m: paint.selection.data }; }
    else rect = paint.contentBounds(layer);
    if (!rect) { paint.toast(paint.selection && useSelection ? 'The selection does not cover any of this layer.' : 'This layer is empty: there is nothing to change.'); return false; }
    const piece = paint.read(layer, rect);
    if (mask) for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) {
      const mx = rect.x + x - mask.r.x, my = rect.y + y - mask.r.y, v = mx >= 0 && my >= 0 && mx < mask.r.w && my < mask.r.h ? mask.m[my * mask.r.w + mx] : 0;
      const o = (y * rect.w + x) * 4 + 3; piece.data[o] = piece.data[o] * v / 255;
    }
    Object.assign(this, {
      layer, rect, mask, active: true, limit: union(docR, lr), padded: padImage(piece, PAD), px: rect.x - PAD, py: rect.y - PAD,
      hole, toColour: hole === 'colour' || (hole === 'auto' && !!app?.eraseToColour?.()), colour: paint.color('bg'), cache: new Map(), baseCache: null,
    });
    this.preview = paint.preview(layer);
    return true;
  }
  // The layer's pixels of r without the lifted part (or with colour 2 in its place).
  baseFull(r) {
    const { paint, layer, mask, rect, toColour, colour } = this, img = paint.read(layer, r), d = img.data;
    if (this.hole === 'keep') return img;
    const lr = layerRect(layer);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      const X = r.x + x, Y = r.y + y; if (X < rect.x || Y < rect.y || X >= rect.x + rect.w || Y >= rect.y + rect.h) continue;
      let s = 1; // how much of this pixel was lifted
      if (mask) { const mx = X - mask.r.x, my = Y - mask.r.y; s = mx >= 0 && my >= 0 && mx < mask.r.w && my < mask.r.h ? mask.m[my * mask.r.w + mx] / 255 : 0; }
      if (!s) continue;
      const o = (y * r.w + x) * 4;
      if (toColour && X >= lr.x && Y >= lr.y && X < lr.x + lr.w && Y < lr.y + lr.h) { for (let c = 0; c < 3; c++) d[o + c] = d[o + c] * (1 - s) + colour[c] * s; d[o + 3] = d[o + 3] * (1 - s) + 255 * s; }
      else d[o + 3] = d[o + 3] * (1 - s);
    }
    return img;
  }
  // The lifted part shrunk by the whole factor f (a copy is kept for each factor).
  pieceAt(f) {
    if (f <= 1) return this.padded;
    if (!this.cache.has(f)) this.cache.set(f, shrinkImg(this.padded, f));
    return this.cache.get(f);
  }
  // The layer without the lifted part over the whole area results may cover, shrunk by f (made in bands, kept per f).
  baseAt(f) {
    if (this.baseCache?.f === f) return this.baseCache.img;
    const L = this.limit, W = Math.ceil(L.w / f), H = Math.ceil(L.h / f), data = new Uint8ClampedArray(W * H * 4), band = 32 * f;
    for (let y = 0; y < L.h; y += band) {
      const r = { x: L.x, y: L.y + y, w: L.w, h: Math.min(band, L.h - y) }, part = f > 1 ? shrinkImg(this.baseFull(r), f) : this.baseFull(r);
      data.set(part.data.subarray(0, Math.min(part.data.length, data.length - (y / f) * W * 4)), (y / f) * W * 4);
    }
    this.baseCache = { f, img: { width: W, height: H, data } };
    return this.baseCache.img;
  }

  // The live picture: the visible part of the layer's area, at about screen size.
  showMesh(mesh, { fast = false } = {}) {
    if (!this.active) return;
    this.pending = { mesh, fast };
    if (this.raf || typeof requestAnimationFrame === 'undefined') { if (!this.raf) this.drawNow(); return; }
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.drawNow(); });
  }
  drawNow() {
    const p = this.pending; if (!p || !this.active) return;
    const t0 = performance.now(), v = this.paint.view, L = this.limit, vis = visibleRect(this.paint) || L;
    const P = inter(grow(vis, 2), L); if (!P) { this.preview.hide(); return; }
    let k = Math.min(1, (v.zoom || 1) * (v.dpr || 1), Math.sqrt(2.2e6 / (P.w * P.h)));
    if (p.fast) k /= this.slow;
    const f = Math.max(1, Math.floor(1 / k + 1e-6)), base = this.baseAt(f);
    // the visible part of the shrunk base (whole pixels of it), with the moved part drawn over it
    const i0 = Math.max(0, Math.floor((P.x - L.x) / f)), j0 = Math.max(0, Math.floor((P.y - L.y) / f));
    const i1 = Math.min(base.width, Math.ceil((P.x + P.w - L.x) / f)), j1 = Math.min(base.height, Math.ceil((P.y + P.h - L.y) / f));
    const w = i1 - i0, h = j1 - j0; if (w <= 0 || h <= 0) { this.preview.hide(); return; }
    const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 0; y < h; y++) out.data.set(base.data.subarray(((j0 + y) * base.width + i0) * 4, ((j0 + y) * base.width + i1) * 4), y * w * 4);
    const ox = L.x + i0 * f, oy = L.y + j0 * f;
    renderMesh(this.pieceAt(f), p.mesh, out, { sx: this.px, sy: this.py, ks: 1 / f, ox, oy, k: 1 / f, supersample: 2 });
    this.preview.show(out, { x: ox, y: oy, w: w * f, h: h * f });
    const ms = performance.now() - t0; this.lastMs = ms;
    if (p.fast) this.slow = Math.min(4, Math.max(1, this.slow * (ms > 45 ? 1.4 : ms < 15 ? 0.8 : 1)));
  }

  // The full-size job: base and moved part over the rectangle the result needs.
  job(mesh, quality) {
    const mb = meshBounds(mesh.xy, mesh.tris), A = inter(grow(union(this.rect, mb), 1), this.limit);
    if (!A) return null;
    return { piece: this.padded, px: this.px, py: this.py, mesh: { uv: mesh.uv, xy: mesh.xy, tris: mesh.tris }, out: A, base: this.baseFull(A), quality };
  }
  // Puts the result down: in the worker with progress and Cancel. Resolves true when done, false when stopped.
  async apply(mesh, quality, before) {
    const paint = this.paint, msg = this.job(mesh, quality);
    if (!msg) { this.end(); return true; }
    let res;
    try {
      res = await paint.job(this.name + '…', ({ signal, progress }) => paint.runInWorker(new URL('./mesh-worker.mjs?v=d1313acc', import.meta.url), msg, {
        signal, progress, transfer: [msg.base.data.buffer], fallback: () => ({ img: renderJob(msg.base.data.byteLength ? msg : this.job(mesh, quality), { signal, onProgress: progress }) }),
      }));
    } catch (e) { if (e?.name === 'AbortError') return false; throw e; }
    if (res?.error) throw paint.friendly(res.error);
    const img = res?.img; if (!img?.data) return false;
    before?.();
    const layer = this.layer, r = msg.out;
    this.end();
    await paint.step(this.name, () => { paint.write(layer, { width: img.width, height: img.height, data: img.data instanceof Uint8ClampedArray ? img.data : new Uint8ClampedArray(img.data) }, r.x, r.y); });
    return true;
  }
  // The same at once, on the page (when Paint asks a tool to finish before another command).
  applyNow(mesh, quality) {
    const paint = this.paint, msg = this.job(mesh, quality);
    const layer = this.layer; this.end();
    if (!msg) return;
    const img = renderJob(msg);
    paint.beginStep(this.name);
    try { paint.write(layer, img, msg.out.x, msg.out.y); paint.endStep(); } catch (e) { paint.cancelStep(); paint.fail(e); }
  }
  end() {
    if (this.raf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.raf);
    this.raf = 0; this.pending = null; this.active = false;
    this.preview?.stop(); this.preview = null; this.cache?.clear(); this.baseCache = null;
  }
}

// The part of the picture on screen (document pixels), from the view.
export function visibleRect(paint) {
  const v = paint.app?.view;
  if (v?.visibleRect) { const r = v.visibleRect(); return { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.w) + 1, h: Math.ceil(r.h) + 1 }; }
  const pv = paint.view; if (!pv?.toDoc || !pv.stage?.getBoundingClientRect) return null;
  const b = pv.stage.getBoundingClientRect(), a = pv.toDoc(b.left, b.top), c = pv.toDoc(b.right, b.bottom);
  return { x: Math.floor(Math.min(a.x, c.x)), y: Math.floor(Math.min(a.y, c.y)), w: Math.ceil(Math.abs(c.x - a.x)) + 1, h: Math.ceil(Math.abs(c.y - a.y)) + 1 };
}
