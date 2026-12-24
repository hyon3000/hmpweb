// Paint: the brush engine. A stroke lays stamps along the pointer path onto a pixel buffer (a layer, RGBA, or a mask,
// one byte per pixel), with size, hardness, opacity, flow, spacing and pen pressure.
//
// Painting and erasing use a stroke coverage buffer: stamps build up coverage (flow), and every touched pixel is recomputed
// from its colour before the stroke and the coverage times the opacity. So opacity is the most a single stroke can cover,
// and crossing your own stroke does not darken it (as in Photoshop and GIMP). Clone also works this way. The retouch tools
// (healing, smudge, blur, sharpen, dodge, burn, sponge) change the pixels under each stamp directly.
// Pure: no DOM. The caller makes sure the buffer covers the area being painted (layers grow before a stroke starts).

import { TILE } from './paint-doc.mjs?v=0';

// Brush styles (the Windows Paint set) with their stamp settings. alpha: the style's own strength; accumulate 'max' means
// paint does not build up inside one stroke (marker, watercolour).
export const BRUSHES = Object.freeze([
  { id: 'brush', name: 'Brush', nib: 'round', hardness: 0.75, spacing: 0.08, accumulate: 'build' },
  { id: 'calligraphy1', name: 'Calligraphy brush 1', nib: 'flat', angle: 45, ratio: 0.2, hardness: 0.9, spacing: 0.04, accumulate: 'build' },
  { id: 'calligraphy2', name: 'Calligraphy brush 2', nib: 'flat', angle: 135, ratio: 0.2, hardness: 0.9, spacing: 0.04, accumulate: 'build' },
  { id: 'airbrush', name: 'Airbrush', nib: 'spray', hardness: 1, spacing: 0.12, accumulate: 'build', flow: 0.35 },
  { id: 'oil', name: 'Oil brush', nib: 'bristle', hardness: 0.8, spacing: 0.06, accumulate: 'build' },
  { id: 'crayon', name: 'Crayon', nib: 'round', hardness: 0.9, spacing: 0.08, accumulate: 'build', grain: 0.6 },
  { id: 'marker', name: 'Marker', nib: 'square', hardness: 0.95, spacing: 0.06, accumulate: 'max', alpha: 0.55 },
  { id: 'natural-pencil', name: 'Natural pencil', nib: 'round', hardness: 0.85, spacing: 0.1, accumulate: 'build', grain: 0.4, alpha: 0.85, sizeScale: 0.5 },
  { id: 'watercolour', name: 'Watercolour brush', nib: 'round', hardness: 0.15, spacing: 0.08, accumulate: 'max', alpha: 0.5, wet: true, grain: 0.15 },
]);
export const PENCIL = Object.freeze({ id: 'pencil', name: 'Pencil', nib: 'pixel', hardness: 1, spacing: 0, accumulate: 'max' });
export const brushById = id => id === 'pencil' ? PENCIL : BRUSHES.find(b => b.id === id) || BRUSHES[0];

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
// Small fast random numbers with a seed (strokes look the same when replayed in tests).
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
// Paper grain: smooth value noise in document pixels, 0..1.
function grainAt(x, y) {
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263) | 0; n = (n ^ (n >>> 13)) * 1274126177 | 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const s = 0.55, X = x * s, Y = y * s, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j;
  const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1), u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export class Stroke {
  // o: { target: {x, y, width, height, data}, history (inside a step), tool: 'paint'|'erase'|'clone'|'heal'|'smudge'|'blur'|
  //   'sharpen'|'dodge'|'burn'|'sponge', brush: id, size, opacity 0..1, flow 0..1, hardness 0..1 (undefined = the style's),
  //   spacing (fraction of the size), color [r,g,b,a] (for masks only r is used as the grey level), sel (document mask or
  //   null), lockAlpha, eraseTo ([r,g,b,a] to paint instead of erasing), source [dx, dy] (clone / heal: source = point +
  //   offset), range 'shadows'|'midtones'|'highlights' and exposure 0..1 (dodge / burn), mode 'saturate'|'desaturate'
  //   (sponge), strength 0..1 (smudge, blur, sharpen), pressureSize, pressureOpacity, seed }
  constructor(o) {
    this.o = o; this.t = o.target; this.style = brushById(o.tool === 'paint' || o.tool === 'erase' ? o.brush || 'brush' : 'brush');
    if (o.nib) this.style = { ...this.style, nib: o.nib };
    this.bpp = this.t.data.length === this.t.width * this.t.height ? 1 : 4;
    this.tiles = new Map(); this.last = null; this.residual = 0; this.length = 0; this.dirty = null;
    this.random = rng(o.seed ?? (Math.random() * 4294967296));
    this.direct = !['paint', 'erase', 'clone'].includes(o.tool);
    if (this.style.nib === 'bristle') this.makeBristles();
    this.pickup = null; // smudge colour carried along
  }
  get size() { return Math.max(1, (this.o.size || 1) * (this.style.sizeScale || 1)); }
  makeBristles() {
    const n = Math.max(6, Math.min(48, Math.round(this.size / 2)));
    this.bristles = Array.from({ length: n }, () => { const a = this.random() * Math.PI * 2, r = Math.sqrt(this.random()) * 0.85; return { x: Math.cos(a) * r, y: Math.sin(a) * r, k: 0.45 + 0.55 * this.random(), w: 0.08 + 0.1 * this.random() }; });
  }
  // The stroke moves to (x, y) (document pixels); pressure 0..1.
  add(x, y, pressure = 1) {
    if (!this.last) { this.last = { x, y, p: pressure }; this.stamp(x, y, pressure); return; }
    const L = this.last, dx = x - L.x, dy = y - L.y, dist = Math.hypot(dx, dy);
    if (!dist) return;
    const step = this.style.nib === 'pixel' ? 0.5 : Math.max(0.5, this.size * (this.o.spacing ?? this.style.spacing));
    let t = step - this.residual;
    while (t <= dist) { const f = t / dist; this.stamp(L.x + dx * f, L.y + dy * f, L.p + (pressure - L.p) * f, dx / dist, dy / dist); t += step; }
    this.residual = dist - (t - step);
    this.length += dist;
    this.last = { x, y, p: pressure };
  }
  // Airbrush keeps spraying while the pointer stands still.
  tick() { if (this.last && this.style.nib === 'spray') this.stamp(this.last.x, this.last.y, this.last.p); }
  end() {
    if (this.style.wet && !this.direct) this.wetEdges();
    const d = this.dirty; this.tiles.clear();
    return d;
  }
  takeDirty() { const d = this.dirty; this.dirty = null; return d; }
  mark(x0, y0, x1, y1) {
    const r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, d = this.dirty;
    this.dirty = !d ? r : { x: Math.min(d.x, r.x), y: Math.min(d.y, r.y), w: Math.max(d.x + d.w, r.x + r.w) - Math.min(d.x, r.x), h: Math.max(d.y + d.h, r.y + r.h) - Math.min(d.y, r.y) };
  }
  // tile bookkeeping: original pixels (before the stroke) and the coverage of this stroke
  tile(tx, ty) {
    const key = ty * 65536 + tx;
    let t = this.tiles.get(key);
    if (t) return t;
    const T = this.t, x = tx * TILE, y = ty * TILE, w = Math.min(TILE, T.width - x), h = Math.min(TILE, T.height - y), bpp = this.bpp;
    this.o.history?.touch(T, { x: T.x + x, y: T.y + y, w, h });
    const orig = new (bpp === 1 ? Uint8Array : Uint8ClampedArray)(w * h * bpp);
    for (let j = 0; j < h; j++) orig.set(T.data.subarray(((y + j) * T.width + x) * bpp, ((y + j) * T.width + x + w) * bpp), j * w * bpp);
    t = { x, y, w, h, orig, cov: this.direct ? null : new Float32Array(w * h) };
    this.tiles.set(key, t);
    return t;
  }
  // Pixel of the buffer as it was before the stroke (local coordinates); outside = transparent.
  origPixel(i, j, out) {
    const T = this.t;
    if (i < 0 || j < 0 || i >= T.width || j >= T.height) { out[0] = out[1] = out[2] = out[3] = 0; return out; }
    const t = this.tiles.get(Math.floor(j / TILE) * 65536 + Math.floor(i / TILE));
    if (t) { const o = ((j - t.y) * t.w + (i - t.x)) * this.bpp; for (let c = 0; c < 4; c++) out[c] = this.bpp === 1 ? t.orig[o] : t.orig[o + c]; }
    else { const o = (j * T.width + i) * this.bpp; for (let c = 0; c < 4; c++) out[c] = this.bpp === 1 ? T.data[o] : T.data[o + c]; }
    return out;
  }
  // Stamp coverage (0..1) of local pixel (i, j) for a stamp centred at local (cx, cy) with radius R.
  nibCoverage(i, j, cx, cy, R, hardness, dirX, dirY) {
    const s = this.style, dx = i + 0.5 - cx, dy = j + 0.5 - cy;
    switch (s.nib) {
      case 'pixel': { // hard pixels, no smoothing: a square for 1-2 px, a disc above
        const half = this.size / 2;
        if (this.size <= 2.5) return dx >= -half && dx < half && dy >= -half && dy < half ? 1 : 0;
        return dx * dx + dy * dy <= half * half ? 1 : 0;
      }
      case 'square': return edge(R - Math.abs(dx), hardness, R) * edge(R - Math.abs(dy), hardness, R);
      case 'flat': {
        const a = s.angle * Math.PI / 180, u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a), rv = Math.max(0.75, R * s.ratio);
        const d = Math.sqrt((u / R) ** 2 + (v / rv) ** 2);
        return clamp01((1 - d) * rv + 0.5);
      }
      case 'bristle': {
        let c = 0;
        // bristles turn with the stroke direction so streaks follow the movement
        const ca = dirX ?? 1, sa = dirY ?? 0;
        for (const b of this.bristles) {
          const bx = (b.x * ca - b.y * sa) * R, by = (b.x * sa + b.y * ca) * R, rr = Math.max(0.7, b.w * R * 2);
          const d = Math.hypot(dx - bx, dy - by);
          if (d < rr + 0.5) c = Math.max(c, clamp01(rr + 0.5 - d) * b.k);
        }
        return c;
      }
      default: { const d = Math.hypot(dx, dy); return edge(R - d, hardness, R); }
    }
  }
  stamp(x, y, pressure, dirX, dirY) {
    const o = this.o, T = this.t, s = this.style;
    const ps = o.pressureSize === false ? 1 : 0.15 + 0.85 * clamp01(pressure);
    const R = Math.max(0.5, this.size * ps / 2), cx = x - T.x, cy = y - T.y;
    const hardness = o.hardness ?? s.hardness;
    let amount = (o.flow ?? s.flow ?? 1) * (o.pressureOpacity ? clamp01(pressure) : 1);
    if (s.nib === 'bristle') amount *= Math.max(0.35, 1 - this.length / (this.size * 60)); // oil paint runs out along the stroke
    const pad = s.nib === 'pixel' ? 1 : 1.5;
    const i0 = Math.max(0, Math.floor(cx - R - pad)), j0 = Math.max(0, Math.floor(cy - R - pad));
    const i1 = Math.min(T.width, Math.ceil(cx + R + pad)), j1 = Math.min(T.height, Math.ceil(cy + R + pad));
    if (i1 <= i0 || j1 <= j0) return;
    if (this.direct) return this.directStamp(i0, j0, i1, j1, cx, cy, R, hardness, amount);
    const spray = s.nib === 'spray' ? this.sprayDots(cx, cy, R) : null;
    const max = s.accumulate === 'max', grain = s.grain ? s.grain : 0;
    for (let ty = Math.floor(j0 / TILE); ty * TILE < j1; ty++) for (let tx = Math.floor(i0 / TILE); tx * TILE < i1; tx++) {
      const t = this.tile(tx, ty);
      const a0 = Math.max(i0, t.x), a1 = Math.min(i1, t.x + t.w), b0 = Math.max(j0, t.y), b1 = Math.min(j1, t.y + t.h);
      for (let j = b0; j < b1; j++) for (let i = a0; i < a1; i++) {
        let c = spray ? spray(i, j) : this.nibCoverage(i, j, cx, cy, R, hardness, dirX, dirY);
        if (c <= 0) continue;
        if (grain) { const g = grainAt(i + T.x, j + T.y); c *= clamp01((g - grain * (1 - 0.5 * pressure) + 0.25) * 2.2); if (c <= 0) continue; }
        const k = (j - t.y) * t.w + (i - t.x), v = c * amount, old = t.cov[k];
        t.cov[k] = max ? (v > old ? v : old) : old + v * (1 - old);
      }
      this.recompose(t, a0, b0, a1, b1);
    }
    this.mark(T.x + i0, T.y + j0, T.x + i1, T.y + j1);
  }
  sprayDots(cx, cy, R) {
    const n = Math.max(6, Math.round(R * R * 0.35)), dots = new Map();
    for (let k = 0; k < n; k++) {
      const a = this.random() * Math.PI * 2, r = R * Math.sqrt(this.random()) * (0.6 + 0.4 * this.random());
      const i = Math.floor(cx + Math.cos(a) * r), j = Math.floor(cy + Math.sin(a) * r), key = j * 1e6 + i;
      dots.set(key, Math.min(1, (dots.get(key) || 0) + 0.6));
    }
    return (i, j) => dots.get(j * 1e6 + i) || 0;
  }
  // Recomputes pixels of a tile from the original colour and the stroke coverage.
  recompose(t, a0, b0, a1, b1) {
    const o = this.o, T = this.t, D = T.data, bpp = this.bpp, sel = o.sel, selW = sel?.width;
    const opacity = (o.opacity ?? 1) * (this.style.alpha ?? 1), tool = o.tool;
    const col = tool === 'erase' && o.eraseTo ? o.eraseTo : o.color || [0, 0, 0, 255];
    const erase = tool === 'erase' && !o.eraseTo, clone = tool === 'clone', src = [0, 0, 0, 0];
    const [dx, dy] = o.source || [0, 0];
    for (let j = b0; j < b1; j++) for (let i = a0; i < a1; i++) {
      const k = (j - t.y) * t.w + (i - t.x);
      let a = t.cov[k] * opacity;
      if (sel) { const X = i + T.x, Y = j + T.y; a *= X >= 0 && Y >= 0 && X < sel.width && Y < sel.height ? sel.data[Y * selW + X] / 255 : 0; }
      const p = (j * T.width + i) * bpp, q = k * bpp;
      if (bpp === 1) { const d = t.orig[q]; D[p] = Math.round(d + ((erase ? 0 : col[0]) - d) * a); continue; }
      const dr = t.orig[q], dg = t.orig[q + 1], db = t.orig[q + 2], da = t.orig[q + 3] / 255;
      if (a <= 0) { D[p] = dr; D[p + 1] = dg; D[p + 2] = db; D[p + 3] = t.orig[q + 3]; continue; }
      if (erase) { D[p] = dr; D[p + 1] = dg; D[p + 2] = db; D[p + 3] = Math.round(da * (1 - a) * 255); continue; }
      let sr = col[0], sg = col[1], sb = col[2], sa = col[3] / 255;
      if (clone) { this.origPixel(i + dx, j + dy, src); sr = src[0]; sg = src[1]; sb = src[2]; sa = src[3] / 255; }
      sa *= a;
      if (o.lockAlpha) { D[p] = dr + (sr - dr) * sa; D[p + 1] = dg + (sg - dg) * sa; D[p + 2] = db + (sb - db) * sa; D[p + 3] = t.orig[q + 3]; continue; }
      if (clone) { // the source replaces the pixel by the coverage (it may also be transparent)
        const oa = da * (1 - a) + (src[3] / 255) * a;
        if (oa <= 0) { D[p] = D[p + 1] = D[p + 2] = D[p + 3] = 0; continue; }
        const ws = (src[3] / 255) * a, wd = da * (1 - a);
        D[p] = (sr * ws + dr * wd) / oa; D[p + 1] = (sg * ws + dg * wd) / oa; D[p + 2] = (sb * ws + db * wd) / oa; D[p + 3] = Math.round(oa * 255);
        continue;
      }
      const oa = sa + da * (1 - sa);
      D[p] = (sr * sa + dr * da * (1 - sa)) / oa; D[p + 1] = (sg * sa + dg * da * (1 - sa)) / oa; D[p + 2] = (sb * sa + db * da * (1 - sa)) / oa;
      D[p + 3] = Math.round(oa * 255);
    }
  }
  // Watercolour: paint gathers at the edges of the wet area once the stroke ends.
  wetEdges() {
    for (const t of this.tiles.values()) {
      let any = false;
      for (let k = 0; k < t.cov.length; k++) { const c = t.cov[k]; if (c > 0) { t.cov[k] = Math.min(1, c * (0.7 + 2.4 * c * (1 - c))); any = true; } }
      if (any) this.recompose(t, t.x, t.y, t.x + t.w, t.y + t.h);
    }
  }
  /* ---------- retouch tools ---------- */
  directStamp(i0, j0, i1, j1, cx, cy, R, hardness, amount) {
    const o = this.o, T = this.t, D = T.data, sel = o.sel, tool = o.tool, bpp = this.bpp;
    if (bpp !== 4) return;
    for (let ty = Math.floor(j0 / TILE); ty * TILE < j1; ty++) for (let tx = Math.floor(i0 / TILE); tx * TILE < i1; tx++) this.tile(tx, ty);
    const w = i1 - i0, h = j1 - j0, strength = clamp01(o.strength ?? 0.5) * amount;
    const cov = new Float32Array(w * h);
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      let c = this.nibCoverage(i, j, cx, cy, R, hardness);
      if (sel && c > 0) { const X = i + T.x, Y = j + T.y; c *= X >= 0 && Y >= 0 && X < sel.width && Y < sel.height ? sel.data[Y * sel.width + X] / 255 : 0; }
      cov[(j - j0) * w + (i - i0)] = c;
    }
    const idx = (i, j) => (j * T.width + i) * 4;
    if (tool === 'smudge') {
      // the colour picked up at the previous stamp is pushed into this one, then picked up again
      const pick = new Float32Array(w * h * 4);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { const p = idx(i, j), q = ((j - j0) * w + (i - i0)) * 4; for (let c = 0; c < 4; c++) pick[q + c] = D[p + c]; }
      if (this.pickup && this.pickup.w === w && this.pickup.h === h) {
        const P = this.pickup.data, k = clamp01(o.strength ?? 0.6);
        for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
          const q = (j - j0) * w + (i - i0), c = cov[q] * k;
          if (c <= 0) continue;
          const p = idx(i, j);
          for (let ch = 0; ch < 4; ch++) D[p + ch] = D[p + ch] + (P[q * 4 + ch] - D[p + ch]) * c;
          for (let ch = 0; ch < 4; ch++) pick[q * 4 + ch] = P[q * 4 + ch] + (D[p + ch] - P[q * 4 + ch]) * (1 - k);
        }
      }
      this.pickup = { w, h, data: pick };
    } else if (tool === 'blur' || tool === 'sharpen') {
      const blurred = boxBlurRegion(D, T.width, T.height, i0, j0, w, h, Math.max(1, Math.round(R / 4)));
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const q = (j - j0) * w + (i - i0), c = cov[q] * strength;
        if (c <= 0) continue;
        const p = idx(i, j);
        for (let ch = 0; ch < 3; ch++) { const v = D[p + ch], b = blurred[q * 4 + ch]; D[p + ch] = tool === 'blur' ? v + (b - v) * c : v + (v - b) * c * 1.5; }
        if (tool === 'blur') D[p + 3] = D[p + 3] + (blurred[q * 4 + 3] - D[p + 3]) * c;
      }
    } else if (tool === 'dodge' || tool === 'burn') {
      const range = o.range || 'midtones', exp = clamp01(o.exposure ?? 0.5) * amount;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const q = (j - j0) * w + (i - i0), c = cov[q] * exp;
        if (c <= 0) continue;
        const p = idx(i, j), L = (0.2126 * D[p] + 0.7152 * D[p + 1] + 0.0722 * D[p + 2]) / 255;
        const wgt = range === 'shadows' ? (1 - L) ** 2 : range === 'highlights' ? L * L : 1 - Math.abs(2 * L - 1) ** 2;
        const k = c * wgt * 0.5;
        for (let ch = 0; ch < 3; ch++) { const v = D[p + ch]; D[p + ch] = tool === 'dodge' ? v + (255 - v) * k : v * (1 - k); }
      }
    } else if (tool === 'sponge') {
      const sign = o.mode === 'desaturate' ? -1 : 1;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const q = (j - j0) * w + (i - i0), c = cov[q] * strength * 0.5;
        if (c <= 0) continue;
        const p = idx(i, j), L = 0.2126 * D[p] + 0.7152 * D[p + 1] + 0.0722 * D[p + 2], f = 1 + sign * c;
        for (let ch = 0; ch < 3; ch++) D[p + ch] = L + (D[p + ch] - L) * f;
      }
    } else if (tool === 'heal') {
      // frequency split: the source's detail on top of this area's own smooth colour
      const [sx, sy] = o.source || [0, 0], r = Math.max(2, Math.round(R / 2)), px = [0, 0, 0, 0];
      const pad = r * 2, X0 = i0 - pad, Y0 = j0 - pad, W2 = w + 2 * pad, H2 = h + 2 * pad;
      const S = new Float32Array(W2 * H2 * 4), Tg = new Float32Array(W2 * H2 * 4);
      for (let j = 0; j < H2; j++) for (let i = 0; i < W2; i++) {
        const q = (j * W2 + i) * 4;
        this.origPixel(X0 + i + sx, Y0 + j + sy, px); S.set(px, q);
        const ii = Math.min(T.width - 1, Math.max(0, X0 + i)), jj = Math.min(T.height - 1, Math.max(0, Y0 + j)), p = idx(ii, jj);
        Tg[q] = D[p]; Tg[q + 1] = D[p + 1]; Tg[q + 2] = D[p + 2]; Tg[q + 3] = D[p + 3];
      }
      const lowS = blurFloat(S, W2, H2, r), lowT = blurFloat(Tg, W2, H2, r);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const q = (j - j0) * w + (i - i0), c = cov[q] * clamp01((o.opacity ?? 1) * amount);
        if (c <= 0) continue;
        const p = idx(i, j), e = ((j - Y0) * W2 + (i - X0)) * 4;
        for (let ch = 0; ch < 3; ch++) { const healed = S[e + ch] - lowS[e + ch] + lowT[e + ch]; D[p + ch] = D[p + ch] + (healed - D[p + ch]) * c; }
      }
    }
    this.mark(T.x + i0, T.y + j0, T.x + i1, T.y + j1);
  }
}
// Edge profile: dist = distance inside the nib edge (pixels); hardness 1 = a crisp anti-aliased edge, lower = softer.
function edge(dist, hardness, R) {
  if (hardness >= 0.999 || R < 1.5) return clamp01(dist + 0.5);
  const soft = Math.max(1, R * (1 - hardness));
  if (dist >= soft) return 1;
  if (dist <= -0.5) return 0;
  const t = clamp01((dist + 0.5) / (soft + 0.5));
  return t * t * (3 - 2 * t);
}
// Box blur (2 passes) of a region of an RGBA buffer, edges clamped; returns Float32 RGBA of w x h.
function boxBlurRegion(D, W, H, x0, y0, w, h, r) {
  const pad = r * 2, W2 = w + pad * 2, H2 = h + pad * 2, a = new Float32Array(W2 * H2 * 4);
  for (let j = 0; j < H2; j++) for (let i = 0; i < W2; i++) {
    const ii = Math.min(W - 1, Math.max(0, x0 - pad + i)), jj = Math.min(H - 1, Math.max(0, y0 - pad + j)), p = (jj * W + ii) * 4, q = (j * W2 + i) * 4;
    a[q] = D[p]; a[q + 1] = D[p + 1]; a[q + 2] = D[p + 2]; a[q + 3] = D[p + 3];
  }
  const b = blurFloat(a, W2, H2, r), out = new Float32Array(w * h * 4);
  for (let j = 0; j < h; j++) out.set(b.subarray(((j + pad) * W2 + pad) * 4, ((j + pad) * W2 + pad + w) * 4), j * w * 4);
  return out;
}
function blurFloat(src, W, H, r) {
  const a = new Float32Array(src), b = new Float32Array(src.length), n = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < H; j++) for (let ch = 0; ch < 4; ch++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[(j * W + Math.min(W - 1, Math.max(0, k))) * 4 + ch];
      for (let i = 0; i < W; i++) { b[(j * W + i) * 4 + ch] = s / n; s += a[(j * W + Math.min(W - 1, i + r + 1)) * 4 + ch] - a[(j * W + Math.max(0, i - r)) * 4 + ch]; }
    }
    for (let i = 0; i < W; i++) for (let ch = 0; ch < 4; ch++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += b[(Math.min(H - 1, Math.max(0, k)) * W + i) * 4 + ch];
      for (let j = 0; j < H; j++) { a[(j * W + i) * 4 + ch] = s / n; s += b[(Math.min(H - 1, j + r + 1) * W + i) * 4 + ch] - b[(Math.max(0, j - r) * W + i) * 4 + ch]; }
    }
  }
  return a;
}
