// Paint: the perspective clone (GIMP's Perspective Clone tool; checklist 93). Two modes, chosen in the options bar:
//  - Modify plane: a four-cornered plane with a perspective grid lies over the picture. Drag its corners onto a flat surface
//    that goes into the distance (a floor, a wall, a road), or drag inside it to move it all. It starts as the whole picture
//    (no perspective). Then press Done: clone (or Enter).
//  - Clone: Alt+click (or Ctrl+click, or Set source and a click) the place to copy from, then paint. The copy follows the
//    plane, so it gets smaller where the surface goes away and bigger where it comes closer.
// The plane is the rectangle 0..W x 0..H (the picture's size) seen through the homography of its corners: F maps picture
// points to the plane, G = F⁻¹ maps back, and a pixel p takes the colour at G(F(p) + Δ), where Δ = F(source point) -
// F(first point of the stroke) (kept for the next strokes while Aligned is on). The brush coverage comes from Paint's brush
// engine (MaskStroke: size, hardness, opacity, flow, pen pressure, selection), the copy is sampled from the pixels as they
// were before the stroke (bilinear on premultiplied colour, several samples per pixel where the copy gets smaller) and mixed
// in by coverage. The plane belongs to the picture (kept per document, reset when the picture size changes); changing it is
// not an undo step, as in GIMP. Each stroke is one undo step. No DOM at import time.
import { homography, convex } from '../../paint-geom.mjs?v=0';
import { TILE, union } from '../../paint-doc.mjs?v=0';
import { brushSettings, brushControls, MaskStroke, Originals, mixByCoverage, drawBrushOutline } from './stroke-mask.mjs?v=0';
import { wrapHint } from './preview.mjs?v=0';

const TOOL = 'persp-clone';
const HANDLE = 5; // corner handle half size, CSS px (as Paint's transform handles)
const GRID = 4; // grid cells along each side of the plane
const EPS = 1e-9;
const HINT = {
  plane: 'Drag the corners of the grid onto a flat surface that goes into the distance (a floor, a wall), then press Done: clone.',
  clone: 'Alt+click (or Ctrl+click) where to copy from, then paint. The copy shrinks and grows with the plane.',
};
const PAINT_NOW = 'Paint where the copy should go; it follows the perspective plane.';
const BEYOND = 'Nothing can be copied there: that point lies beyond the horizon of the perspective plane.';

/* ===================== the plane (pure) ===================== */
// The corners of a w x h picture: top-left, top-right, bottom-right, bottom-left (the plane's starting shape).
export const fullQuad = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
const quadArea = q => { let s = 0; for (let k = 0; k < 4; k++) { const a = q[k], b = q[(k + 1) % 4]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
// true for a usable plane: 4 finite corners forming a convex quadrilateral that is neither crossed nor flat
export function goodQuad(q) {
  return Array.isArray(q) && q.length === 4 && q.every(p => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1])) && convex(q) && quadArea(q) >= 1;
}
// The plane of quad (picture points) seen as the rectangle 0..w x 0..h: { quad, w, h, F, G, sF, toPlane(x, y), fromPlane(u, v) }
// (3 x 3 homographies F: picture -> plane and G: plane -> picture; toPlane / fromPlane give [x, y] or null beyond the plane's
// horizon), or null when the quad is not usable. A quad equal to the picture gives the identity.
export function planeMap(quad, w, h) {
  if (!goodQuad(quad) || !(w > 0) || !(h > 0)) return null;
  const rect = fullQuad(w, h), F = homography(quad, rect), G = homography(rect, quad);
  if (!F || !G || !F.every(Number.isFinite) || !G.every(Number.isFinite)) return null;
  // F's denominator changes sign at the horizon; the plane is on the side of the quad's centre. (G's is positive on the
  // whole rectangle, which maps to the finite quad, and h[8] = 1 at its corner (0, 0).)
  const cx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4, cy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
  const sF = F[6] * cx + F[7] * cy + F[8] < 0 ? -1 : 1;
  return {
    quad: quad.map(p => [p[0], p[1]]), w, h, F, G, sF,
    toPlane(x, y) { const d = F[6] * x + F[7] * y + F[8]; return d * sF > EPS ? [(F[0] * x + F[1] * y + F[2]) / d, (F[3] * x + F[4] * y + F[5]) / d] : null; },
    fromPlane(u, v) { const d = G[6] * u + G[7] * v + G[8]; return d > EPS ? [(G[0] * u + G[1] * v + G[2]) / d, (G[3] * u + G[4] * v + G[5]) / d] : null; },
  };
}
// Δ (plane coordinates) from the first point of a stroke to the source point, both taken at their pixel centres, so a plane
// that is the whole picture copies whole pixels like the clone stamp; null when either lies beyond the horizon.
export function planeDelta(pm, src, first) {
  const c = v => Math.floor(v) + 0.5, a = pm.toPlane(c(src.x), c(src.y)), b = pm.toPlane(c(first.x), c(first.y));
  return a && b ? [a[0] - b[0], a[1] - b[1]] : null;
}
// The destination -> source mapping of the copy: map(x, y, out) writes the source point of document point (x, y) into out
// and returns true, or returns false when there is none (beyond the plane's horizon).
export function sourceMap(pm, delta) {
  const { F, G, sF } = pm, du = delta[0], dv = delta[1];
  return (x, y, out) => {
    let d = F[6] * x + F[7] * y + F[8];
    if (!(d * sF > EPS)) return false;
    const u = (F[0] * x + F[1] * y + F[2]) / d + du, v = (F[3] * x + F[4] * y + F[5]) / d + dv;
    d = G[6] * u + G[7] * v + G[8];
    if (!(d > EPS)) return false;
    out[0] = (G[0] * u + G[1] * v + G[2]) / d; out[1] = (G[3] * u + G[4] * v + G[5]) / d;
    return Number.isFinite(out[0]) && Number.isFinite(out[1]);
  };
}
// Samples per pixel [across, down] for copying rectangle r through map: one where the copy is as big as its source or
// bigger, more where it is smaller (so fine patterns are averaged, not broken up), at most 4 x 4.
export function samplesFor(map, r) {
  const a = [0, 0], b = [0, 0], c = [0, 0];
  let fx = 0, fy = 0;
  for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [r.x + r.w / 2, r.y + r.h / 2]]) {
    if (!map(x, y, a) || !map(x + 1, y, b) || !map(x, y + 1, c)) continue;
    fx = Math.max(fx, Math.hypot(b[0] - a[0], b[1] - a[1])); fy = Math.max(fy, Math.hypot(c[0] - a[0], c[1] - a[1]));
  }
  const n = f => f <= 1.25 ? 1 : Math.min(4, Math.ceil(f));
  return [n(fx), n(fy)];
}

/* ===================== sampling (pure) ===================== */
// Bilinear samples of a layer's pixels (src: an Originals of the layer, or anything with tile(tx, ty) -> { x, y, w, h, d } in
// layer pixels), on premultiplied colour so transparent edges never darken; outside the layer counts as transparent.
// layer: { x, y, width, height } (document position and size).
export class LayerSampler {
  constructor(src, layer) { this.src = src; this.x = layer.x || 0; this.y = layer.y || 0; this.w = layer.width; this.h = layer.height; this.key = -1; this.t = null; }
  // Adds weight k of the colour at document point (x, y) (pixel centres at +0.5) into acc = [r·a, g·a, b·a, a].
  tap(x, y, k, acc) {
    const X = x - this.x - 0.5, Y = y - this.y - 0.5;
    if (!(X > -1 && Y > -1 && X < this.w && Y < this.h)) return; // all four neighbours outside (or not a number): transparent
    const i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j;
    this.px(i, j, (1 - fx) * (1 - fy) * k, acc); this.px(i + 1, j, fx * (1 - fy) * k, acc);
    this.px(i, j + 1, (1 - fx) * fy * k, acc); this.px(i + 1, j + 1, fx * fy * k, acc);
  }
  px(i, j, wt, acc) {
    if (!(wt > 0) || i < 0 || j < 0 || i >= this.w || j >= this.h) return;
    const tx = (i / TILE) | 0, ty = (j / TILE) | 0, key = ty * 65536 + tx;
    if (key !== this.key) { this.t = this.src.tile(tx, ty); this.key = key; }
    const t = this.t, d = t.d, o = ((j - t.y) * t.w + (i - t.x)) * 4, a = d[o + 3] * wt;
    if (a > 0) { acc[0] += d[o] * a; acc[1] += d[o + 1] * a; acc[2] += d[o + 2] * a; acc[3] += a; }
  }
}
// A sampler of a plain picture { width, height, data } placed at 0, 0.
export const imageSampler = img => new LayerSampler({ tile: () => ({ x: 0, y: 0, w: img.width, h: img.height, d: img.data }) }, { x: 0, y: 0, width: img.width, height: img.height });
// acc (weights adding up to 1) -> straight colour at D[o..o+3]
function put(D, o, acc) {
  const a = acc[3];
  if (!(a >= 0.5)) { D[o] = D[o + 1] = D[o + 2] = D[o + 3] = 0; return; }
  D[o] = acc[0] / a; D[o + 1] = acc[1] / a; D[o + 2] = acc[2] / a; D[o + 3] = a;
}
// The colour [r, g, b, a] of a plain picture at point (x, y) (its pixel centres at +0.5), bilinear; outside it is transparent.
export function sampleBilinear(img, x, y, out = [0, 0, 0, 0]) {
  const acc = [0, 0, 0, 0]; imageSampler(img).tap(x, y, 1, acc); put(out, 0, acc);
  return out;
}
// The pixels of rectangle r (document pixels) copied through map: each pixel takes the source colour at map(point), averaged
// over nx x ny points inside the pixel. need (optional, r.w * r.h): only pixels with need[i] > 0 are made. Returns
// { img, ok }: ok[i] = 0 where a pixel has no source (beyond the plane's horizon) or was not needed.
export function copyThrough(sampler, map, r, nx = 1, ny = 1, need = null) {
  const n = r.w * r.h, img = { width: r.w, height: r.h, data: new Uint8ClampedArray(n * 4) }, ok = new Uint8Array(n);
  const D = img.data, acc = new Float64Array(4), s = [0, 0], all = nx * ny, k = 1 / all;
  for (let j = 0, p = 0; j < r.h; j++) for (let i = 0; i < r.w; i++, p++) {
    if (need && !need[p]) continue;
    acc[0] = acc[1] = acc[2] = acc[3] = 0;
    let good = 0;
    for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++) {
      if (!map(r.x + i + (a + 0.5) / nx, r.y + j + (b + 0.5) / ny, s)) continue;
      good++; sampler.tap(s[0], s[1], k, acc);
    }
    if (!good) continue;
    if (good < all) { const f = all / good; acc[0] *= f; acc[1] *= f; acc[2] *= f; acc[3] *= f; }
    ok[p] = 1; put(D, p * 4, acc);
  }
  return { img, ok };
}
// The copy of one stroke: the brush passes over the same pixels many times, so each pixel is sampled once per stroke and kept
// (per 128 x 128 tile of the picture; rectangles inside the picture).
export class StrokeCopy {
  constructor(sampler, map) { this.sampler = sampler; this.map = map; this.tiles = new Map(); }
  tile(tx, ty) {
    const k = ty * 65536 + tx;
    let t = this.tiles.get(k);
    if (!t) { t = { c: new Uint8ClampedArray(TILE * TILE * 4), s: new Uint8Array(TILE * TILE) }; this.tiles.set(k, t); } // s: 0 not yet, 1 copied, 2 no source
    return t;
  }
  // fn(tile, index in the tile, index in r, length) for each row piece of r inside one tile
  runs(r, fn) {
    for (let ty = Math.floor(r.y / TILE); ty * TILE < r.y + r.h; ty++) for (let tx = Math.floor(r.x / TILE); tx * TILE < r.x + r.w; tx++) {
      const t = this.tile(tx, ty), X = tx * TILE, Y = ty * TILE, x0 = Math.max(r.x, X), x1 = Math.min(r.x + r.w, X + TILE), y0 = Math.max(r.y, Y), y1 = Math.min(r.y + r.h, Y + TILE);
      for (let y = y0; y < y1; y++) fn(t, (y - Y) * TILE + (x0 - X), (y - r.y) * r.w + (x0 - r.x), x1 - x0);
    }
  }
  // The copied pixels of rectangle r where need[i] > 0, as copyThrough gives them ({ img, ok }).
  get(r, need) {
    const n = r.w * r.h, img = { width: r.w, height: r.h, data: new Uint8ClampedArray(n * 4) }, ok = new Uint8Array(n), D = img.data, todo = new Uint8Array(n);
    let missing = 0;
    this.runs(r, (t, ti, p, len) => {
      for (let k = 0; k < len; k++, ti++, p++) {
        if (!need[p]) continue;
        const s = t.s[ti];
        if (!s) { todo[p] = 1; missing++; } else if (s === 1) { ok[p] = 1; const a = ti * 4, b = p * 4; D[b] = t.c[a]; D[b + 1] = t.c[a + 1]; D[b + 2] = t.c[a + 2]; D[b + 3] = t.c[a + 3]; }
      }
    });
    if (!missing) return { img, ok };
    const [nx, ny] = samplesFor(this.map, r), fresh = copyThrough(this.sampler, this.map, r, nx, ny, todo), F = fresh.img.data;
    this.runs(r, (t, ti, p, len) => {
      for (let k = 0; k < len; k++, ti++, p++) {
        if (!todo[p]) continue;
        if (!fresh.ok[p]) { t.s[ti] = 2; continue; }
        t.s[ti] = 1; ok[p] = 1;
        const a = ti * 4, b = p * 4; t.c[a] = D[b] = F[b]; t.c[a + 1] = D[b + 1] = F[b + 1]; t.c[a + 2] = D[b + 2] = F[b + 2]; t.c[a + 3] = D[b + 3] = F[b + 3];
      }
    });
    return { img, ok };
  }
}

/* ===================== the plane of each picture ===================== */
// document -> { w, h, quad, pm, mode: 'plane' | 'clone', src, delta, pickNext }. Kept for each open picture; not an undo step.
const STATES = new WeakMap();
// The perspective clone state of a document (read-only; for tests), or null before the tool first looked at it.
export const planeState = doc => STATES.get(doc) || null;
const freshState = (w, h) => ({ w, h, quad: fullQuad(w, h), pm: planeMap(fullQuad(w, h), w, h), mode: 'plane', src: null, delta: null, pickNext: false });

// The plane of the open picture and the option controls that show its mode (one per Paint window).
function planes(paint) {
  const ctl = { sel: null, done: null, pick: null, hint: null };
  const P = {
    ctl,
    get() {
      const d = paint.doc;
      let s = STATES.get(d);
      if (!s) { s = freshState(d.width, d.height); STATES.set(d, s); return s; }
      if (s.w !== d.width || s.h !== d.height) { // cropped, resized, a new canvas size, or such a step undone
        Object.assign(s, freshState(d.width, d.height));
        if (paint.tool === TOOL) paint.toast('The picture size changed, so the perspective plane covers the whole picture again.');
        P.sync();
      }
      return s;
    },
    // A new shape for the plane; false (nothing changes) when it is crossed or flat.
    setQuad(q) { const s = P.get(), pm = planeMap(q, s.w, s.h); if (!pm) return false; s.quad = pm.quad; s.pm = pm; s.delta = null; return true; },
    reset() { const s = P.get(); P.setQuad(fullQuad(s.w, s.h)); paint.toast('The plane covers the whole picture again (no perspective).'); paint.view.redrawOverlay(); },
    setMode(m) {
      const s = P.get(); m = m === 'clone' ? 'clone' : 'plane';
      const changed = s.mode !== m; s.mode = m; s.pickNext = false; P.sync();
      if (!changed) return;
      paint.toast(m === 'plane' ? HINT.plane : s.src ? PAINT_NOW : HINT.clone);
      paint.view.redrawOverlay();
    },
    // The options bar shows the open picture's mode (the bar is made again only when another tool is chosen).
    sync() {
      const m = P.get().mode;
      if (ctl.sel) ctl.sel.value = m;
      if (ctl.done) ctl.done.hidden = m !== 'plane';
      if (ctl.pick) ctl.pick.hidden = m !== 'clone';
      if (ctl.hint) ctl.hint.textContent = HINT[m];
    },
  };
  return P;
}
const selectIn = el => el?.querySelector?.('select') || (el?.children || []).find(c => c?.tagName === 'SELECT') || null;

/* ===================== the tool ===================== */
class PerspClone {
  constructor(paint, P) { this.paint = paint; this.P = P; this.wantsAll = true; this.stroke = null; this.drag = null; this.last = null; this.dirty = null; this.raf = 0; this.look = null; }
  activate() { const s = this.P.get(); this.P.sync(); this.paint.toast(s.mode === 'plane' ? HINT.plane : s.src ? PAINT_NOW : HINT.clone); this.paint.view.redrawOverlay(); }
  deactivate() { if (this.stroke) this.up(this.last || {}); this.drag = null; this.setLook(null); this.paint.toast(''); }
  setLook(css) { if (css !== this.look) { this.look = css; this.paint.setCursor(css); } }

  down(p) {
    if (this.stroke) this.up(); // a down without an up (a lost pointer): finish that stroke first
    this.drag = null;
    const paint = this.paint, s = this.P.get();
    if (s.mode === 'plane') return this.planeDown(p, s);
    if (p.alt || p.ctrl || s.pickNext) return this.setSource(p, s);
    if (!s.src) { paint.toast('First Alt+click (or Ctrl+click) the place to copy from.'); return; }
    const t = paint.target(); if (!t) return; // it said why (a locked or hidden layer)
    if (t.kind !== 'layer') { paint.toast('This tool works on picture layers. Switch off quick mask or mask painting first.'); return; }
    if (!s.pm) { paint.toast('The perspective plane cannot be used. Press Reset plane.', 'error'); return; }
    let delta = paint.settings.get('aligned', true) ? s.delta : null;
    if (!delta) { delta = planeDelta(s.pm, s.src, p); if (!delta) { paint.toast(BEYOND); return; } s.delta = delta; }
    const layer = t.target, d = paint.doc;
    paint.beginStep('Perspective clone');
    try {
      paint.coverDoc(layer); // the layer must not grow during the stroke (Originals)
      this.layer = layer; this.map = sourceMap(s.pm, delta);
      this.orig = new Originals(layer); this.copy = new StrokeCopy(new LayerSampler(this.orig, layer), this.map);
      this.stroke = new MaskStroke(paint, { x: 0, y: 0, w: d.width, h: d.height }, brushSettings(paint));
      this.last = p;
      const r = this.stroke.add(p); if (r) this.apply(r);
    } catch (e) { this.abort(); throw e; }
    paint.view.redrawOverlay();
  }
  move(p) {
    if (this.drag) { this.planeMove(p); return; }
    if (!this.stroke) return;
    this.last = p;
    const r = this.stroke.add(p); if (r) this.queue(r);
  }
  up() {
    if (this.drag) { this.drag = null; this.paint.view.redrawOverlay(); return; }
    if (!this.stroke) return;
    this.cancelFrame();
    const e = this.stroke.end(); if (e) this.dirty = this.dirty ? union(this.dirty, e) : e;
    try { this.flush(); } catch (err) { this.abort(); throw err; }
    this.stroke = null; this.orig = null; this.copy = null; this.layer = null;
    this.paint.endStep(); this.paint.view.redrawOverlay();
  }
  cancelDrag() {
    if (this.drag) { this.P.setQuad(this.drag.q0); this.drag = null; this.paint.view.redrawOverlay(); return; }
    if (this.stroke) this.abort();
  }
  abort() { this.cancelFrame(); this.dirty = null; this.stroke = null; this.orig = null; this.copy = null; this.layer = null; this.paint.cancelStep(); this.paint.view.redrawOverlay(); }
  // Changed rectangles are put in once per frame (they overlap a lot while the pointer moves).
  queue(r) {
    this.dirty = this.dirty ? union(this.dirty, r) : r;
    if (this.raf) return;
    if (typeof requestAnimationFrame !== 'function') { this.flush(); return; }
    const id = this.raf = requestAnimationFrame(() => {
      if (this.raf !== id) return;
      this.raf = 0;
      try { this.flush(); } catch (e) { this.abort(); this.paint.fail(e); }
    });
  }
  cancelFrame() { if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf); this.raf = 0; }
  flush() { const r = this.dirty; this.dirty = null; if (r && this.stroke) this.apply(r); }
  // The copy in rectangle r: the pixels before the stroke mixed with the copied pixels by the stroke's coverage.
  apply(r) {
    const cov = this.stroke.coverageIn(r);
    if (!cov.some(c => c)) return;
    const { img, ok } = this.copy.get(r, cov); // each pixel's copy is made once per stroke
    for (let i = 0; i < cov.length; i++) if (!ok[i]) cov[i] = 0; // no source (beyond the horizon): left as it is
    this.paint.write(this.layer, mixByCoverage(this.orig.read(r), img, cov), r.x, r.y);
  }
  setSource(p, s) {
    s.pickNext = false;
    if (s.pm && !s.pm.toPlane(Math.floor(p.x) + 0.5, Math.floor(p.y) + 0.5)) { this.paint.toast('That point lies beyond the horizon of the perspective plane. Alt+click a point on the plane.'); return; }
    s.src = { x: p.x, y: p.y }; s.delta = null;
    this.paint.toast('Source point set. Now paint where the copy should go.');
    this.paint.view.redrawOverlay();
  }

  /* ----- Modify plane ----- */
  // -1: nothing, 0..3: a corner, 4: inside the plane (moves it all)
  hit(p, s) {
    const z = this.paint.view.zoom || 1, lim = (p.type === 'touch' ? 16 : HANDLE + 4) / z;
    let k = -1, best = Infinity;
    s.quad.forEach(([x, y], i) => { const d = Math.max(Math.abs(p.x - x), Math.abs(p.y - y)); if (d <= lim && d < best) { best = d; k = i; } });
    if (k >= 0) return k;
    const u = s.pm?.toPlane(p.x, p.y);
    return u && u[0] >= 0 && u[1] >= 0 && u[0] <= s.w && u[1] <= s.h ? 4 : -1;
  }
  planeDown(p, s) {
    if (p.alt || p.ctrl) { this.paint.toast('Choose Mode: Clone (or press Done: clone) first, then Alt+click where to copy from.'); return; }
    const k = this.hit(p, s); if (k < 0) return;
    this.drag = { k, x0: p.x, y0: p.y, q0: s.quad.map(c => c.slice()), warned: false };
  }
  planeMove(p) {
    const d = this.drag, dx = p.x - d.x0, dy = p.y - d.y0;
    const q = d.q0.map((c, i) => d.k === 4 || d.k === i ? [c[0] + dx, c[1] + dy] : c.slice());
    if (!this.P.setQuad(q)) { // crossed or flat: the plane keeps its last good shape
      if (!d.warned) { d.warned = true; this.paint.toast('The corners of the plane cannot cross or lie in a line, so it keeps its last good shape.'); }
      return;
    }
    this.paint.view.redrawOverlay();
  }
  key(e) {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || this.P.get().mode !== 'plane') return false;
    this.P.setMode('clone'); // Done: clone
    return true;
  }
  hover(p) {
    const s = this.P.get();
    if (s.mode === 'plane') { const k = this.hit(p, s); this.setLook(k < 0 ? null : k === 4 ? 'move' : 'pointer'); } else this.setLook(null);
    this.paint.view.redrawOverlay();
  }

  /* ----- marks over the picture (device pixels) ----- */
  overlay(o, v) {
    const s = this.P.get(), pm = s.pm, dpr = v.dpr || 1, X = x => v.sx(x), Y = y => v.sy(y);
    const outline = () => { o.beginPath(); s.quad.forEach(([x, y], k) => k ? o.lineTo(X(x), Y(y)) : o.moveTo(X(x), Y(y))); o.closePath(); };
    if (s.mode === 'plane') {
      // the grid, drawn through the plane so its lines meet where the surface goes away
      o.beginPath();
      if (pm) for (let k = 1; k < GRID; k++) {
        const t = k / GRID;
        for (const [a, b] of [[[t * s.w, 0], [t * s.w, s.h]], [[0, t * s.h], [s.w, t * s.h]]]) {
          const A = pm.fromPlane(a[0], a[1]), B = pm.fromPlane(b[0], b[1]);
          if (A && B) { o.moveTo(X(A[0]), Y(A[1])); o.lineTo(X(B[0]), Y(B[1])); }
        }
      }
      o.lineWidth = 3 * dpr; o.strokeStyle = 'rgba(255,255,255,.5)'; o.stroke();
      o.lineWidth = dpr; o.strokeStyle = 'rgba(26,115,232,.85)'; o.stroke();
      outline(); o.lineWidth = 3 * dpr; o.strokeStyle = 'rgba(255,255,255,.8)'; o.stroke();
      o.lineWidth = 1.5 * dpr; o.strokeStyle = '#1a73e8'; o.stroke();
      const r = HANDLE * dpr;
      for (const [x, y] of s.quad) { o.beginPath(); o.rect(X(x) - r, Y(y) - r, 2 * r, 2 * r); o.fillStyle = '#fff'; o.fill(); o.lineWidth = dpr; o.strokeStyle = '#1a73e8'; o.stroke(); }
      return;
    }
    outline(); o.lineWidth = dpr; o.strokeStyle = 'rgba(26,115,232,.55)'; o.setLineDash([6 * dpr, 4 * dpr]); o.stroke(); o.setLineDash([]);
    drawBrushOutline(o, v, brushSettings(this.paint).size);
    const m = this.marker(s, v.cursor); if (!m) return;
    o.strokeStyle = '#e33'; o.lineWidth = 1.5 * dpr; const cx = X(m.x), cy = Y(m.y), rr = 7 * dpr;
    o.beginPath(); o.moveTo(cx - rr, cy); o.lineTo(cx + rr, cy); o.moveTo(cx, cy - rr); o.lineTo(cx, cy + rr); o.stroke();
  }
  // Where the copy comes from: through the plane from the pointer while painting (and while hovering when Aligned keeps the
  // offset), otherwise the source point itself.
  marker(s, cursor) {
    if (!s.src) return null;
    const at = this.stroke ? this.last : cursor;
    if (!at || !s.delta || !s.pm || !(this.stroke || this.paint.settings.get('aligned', true))) return s.src;
    const out = [0, 0];
    return (this.stroke ? this.map : sourceMap(s.pm, s.delta))(at.x, at.y, out) ? { x: out[0], y: out[1] } : null;
  }
}

export default {
  id: 'retouch.persp-clone',
  name: 'Perspective clone',
  setup(paint) {
    paint.addStyle(new URL('./retouch.css?v=0', import.meta.url).href); // the hint's wrapping in the options bar's More panel
    const P = planes(paint);
    paint.addTool({
      id: TOOL, name: 'Perspective clone', icon: '▱', cursor: 'crosshair', after: 'clone', group: 'clone',
      create: api => new PerspClone(api, P),
      options: ui => {
        // the setting only remembers the last choice; each picture keeps its own mode with its plane
        const mode = ui.choice({ label: 'Mode', key: 'mode', default: 'plane', choices: [['plane', 'Modify plane'], ['clone', 'Clone']], onChange: v => P.setMode(v) });
        const reset = ui.button({ label: 'Reset plane', title: 'Make the plane the whole picture again (no perspective)', run: () => P.reset() });
        const done = ui.button({ label: 'Done: clone', primary: true, title: 'Use this plane and start cloning (Enter)', run: () => P.setMode('clone') });
        const pick = ui.button({ label: 'Set source', title: 'Click this, then click the place to copy from (the same as Alt+click; handy on touch screens)', run: () => { P.setMode('clone'); P.get().pickNext = true; paint.toast('Click the place to copy from.'); } });
        const hint = wrapHint(ui.hint(''));
        Object.assign(P.ctl, { sel: selectIn(mode), done, pick, hint });
        P.sync();
        return [mode, reset, done, pick, ...brushControls(ui), ui.check({ label: 'Aligned', key: 'aligned', default: true, title: 'On: each stroke goes on copying from where the last one left off. Off: each stroke starts again at the source point.' }), hint];
      },
    });
    // another picture, or a change that altered the picture size while the tool is in use
    paint.on('doc', () => { P.sync(); if (paint.tool === TOOL) paint.view.redrawOverlay(); });
    paint.on('history', () => { if (paint.tool === TOOL) P.get(); });
  },
};
