// Paint: the Liquify engine (Photoshop's Filter > Liquify). No DOM: it runs on the page, in a worker and in Node tests.
//
// The layer is bent by a backward displacement field D kept on a grid of nodes every s pixels (s grows with the picture, so
// a big one keeps about 1.5 million nodes): output pixel p shows the source at p + D(p), with D bilinear between the nodes.
// A brush dab replaces D by D'(p) = (q(p) - p) + D(q(p)), where q is the dab's own small backward map (where the pixel now
// at p came from: forward warp, push, twirl, pucker, bloat). Dabs therefore compose exactly, and the picture is resampled
// only once, when it is drawn: a hundred dabs do not blur it. Reconstruct shrinks D toward 0, Smooth moves D toward its
// local average, and the freeze mask F (0..1 per node) holds nodes still. The tools' weights are the brush falloff (Density
// shapes it), Pressure (and pen pressure) and 1 - F; the tools that work while the pointer stands still (twirl, pucker,
// bloat, reconstruct, smooth) work at a speed set by Rate, per second, like Photoshop's.
//
// Drawing: renderView fills a part of a screen-sized RGBA buffer from smaller copies of the layer (1/2, 1/4, ...: the one
// that fits the zoom and how much the field squeezes each place), so a dab only redraws its own rectangle at screen size.
// renderFull makes the final picture at full size: bicubic where the picture keeps its size or grows, several bilinear
// samples per pixel where it is squeezed (no aliasing), exact copies where the field is untouched; outside the layer is
// transparent ("Pin edges" repeats the edge instead).
//
// Coordinates here put pixel centres on whole numbers (pixel i at x = i, like fx/core.mjs tapInto); node (i, j) is at
// (i * s, j * s). Paint's own coordinates (pixel i covers [i, i + 1)) are these plus 0.5.
import { tapInto, putAcc } from '../../fx/core.mjs?v=7a922d3f';
import { shrinkImg } from '../../fx/pack-comic-util.mjs?v=dd265767';
import { tapCubic } from './mesh.mjs?v=25150d24';

export const NODES = 1.5e6;
// Grid spacing for a w x h layer: 1 up to 1.5 megapixels, 2 up to 6, ...
export const fieldSpacing = (w, h) => Math.max(1, Math.ceil(Math.sqrt((w * h) / NODES)));
const TILE = 32, LUT_N = 1024, MAX_UNDO_BYTES = 256 * 1048576, MAX_UNDO = 200;
const SPAN = new Int32Array(2), SPAN_EMPTY = new Int32Array(2);
// log2 to about 0.01 (plenty to choose a smaller copy of the layer), quick: the exponent bits and a curve through the mantissa
const LOG_F = new Float32Array(1), LOG_I = new Int32Array(LOG_F.buffer);
function quickLog2(x) {
  LOG_F[0] = x;
  const bits = LOG_I[0], e = (bits >> 23) - 127;
  LOG_I[0] = (bits & 0x7fffff) | 0x3f800000;
  const m = LOG_F[0];
  return e + (-0.34484843 * m + 2.02466578) * m - 1.67487759;
}

// The tools, their Photoshop keys and how they work: 'move' (follow the pointer), 'still' (work while held, Rate), 'mask'.
export const TOOLS = Object.freeze([
  { id: 'warp', name: 'Forward warp', key: 'W', kind: 'move', tip: 'Drag to push the picture along with the brush.' },
  { id: 'reconstruct', name: 'Reconstruct', key: 'R', kind: 'still', tip: 'Brush over a change, or hold the button down, to take it back little by little.' },
  { id: 'smooth', name: 'Smooth', key: 'E', kind: 'still', tip: 'Brush over a change to even out its bumps.' },
  { id: 'twirl', name: 'Twirl clockwise', key: 'C', kind: 'still', tip: 'Hold the button down or drag to turn the picture clockwise (hold Alt for the other way).' },
  { id: 'twirl-ccw', name: 'Twirl counter-clockwise', key: 'Alt+C', kind: 'still', tip: 'Hold the button down or drag to turn the picture counter-clockwise.' },
  { id: 'pucker', name: 'Pucker', key: 'S', kind: 'still', tip: 'Hold the button down or drag to pull the picture in toward the middle of the brush (Alt: bloat).' },
  { id: 'bloat', name: 'Bloat', key: 'B', kind: 'still', tip: 'Hold the button down or drag to push the picture out from the middle of the brush (Alt: pucker).' },
  { id: 'push', name: 'Push left', key: 'O', kind: 'move', tip: 'Drag up to move pixels to the left, down to move them to the right (Alt: the other way).' },
  { id: 'freeze', name: 'Freeze mask', key: 'F', kind: 'mask', tip: 'Paint over parts that must not change; they show in red.' },
  { id: 'thaw', name: 'Thaw mask', key: 'D', kind: 'mask', tip: 'Paint over frozen parts to free them again.' },
  { id: 'hand', name: 'Hand', key: 'H', kind: 'view', tip: 'Drag to move around the picture (or hold Space while using another tool).' },
  { id: 'zoom', name: 'Zoom', key: 'Z', kind: 'view', tip: 'Click to zoom in, Alt+click to zoom out (Ctrl+wheel zooms too).' },
]);
export const tool = id => TOOLS.find(t => t.id === id) || null;
// Holding Alt turns a tool into its opposite, as in Photoshop.
const OPPOSITE = { twirl: 'twirl-ccw', 'twirl-ccw': 'twirl', pucker: 'bloat', bloat: 'pucker' };
export const DEFAULTS = Object.freeze({ size: 100, density: 50, pressure: 100, rate: 80, stylus: true, pin: false });

// Speeds of the tools that work while the pointer stands still, per second at Rate 100, Pressure 100, in the brush centre.
export const SPEED = Object.freeze({ twirl: 1.5 * Math.PI, scale: 0.9, reconstruct: 2.5, smooth: 4, push: 0.5 });

/* ===================== the brush ===================== */
const smoothstep = (a, b, x) => { if (x <= a) return 0; if (x >= b) return 1; const t = (x - a) / (b - a); return t * t * (3 - 2 * t); };
// Brush weight at t = distance / radius (0..1), dn = Density 0..1: smooth everywhere (no ring at the edge), full strength
// over the inner 60 % of the brush at Density 100, a soft peak in the middle at Density 0.
export function falloff(t, dn) {
  if (t >= 1) return 0;
  const v = 1 - smoothstep(0.6 * dn, 1, t), p = 1 + 2 * (1 - dn);
  return p === 1 ? v : Math.pow(v, p);
}
const luts = new Map();
// The falloff by t squared (so no square root per node), with its steepest slope (per radius) for the warp's step length.
export function brushLut(density) {
  const key = Math.max(0, Math.min(100, Math.round(density)));
  let lut = luts.get(key);
  if (lut) return lut;
  const dn = key / 100;
  lut = new Float32Array(LUT_N + 2);
  for (let i = 0; i < LUT_N; i++) lut[i] = falloff(Math.sqrt(i / LUT_N), dn);
  let m = 0;
  for (let i = 1; i <= 512; i++) m = Math.max(m, Math.abs(falloff(i / 512, dn) - falloff((i - 1) / 512, dn)) * 512);
  lut.slope = m;
  luts.set(key, lut);
  return lut;
}
const lutAt = (lut, t2) => { const x = t2 * LUT_N, k = x | 0; return lut[k] + (lut[k + 1] - lut[k]) * (x - k); };

/* ===================== the field ===================== */
export class LiquifyField {
  constructor(w, h, { spacing = 0 } = {}) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    const s = Math.max(1, Math.round(spacing) || fieldSpacing(w, h));
    this.w = w; this.h = h; this.s = s;
    this.gw = Math.ceil((w - 1) / s) + 1; this.gh = Math.ceil((h - 1) / s) + 1;
    const n = this.gw * this.gh;
    this.d = new Float32Array(n * 2);  // backward displacement (dx, dy) per node, in pixels
    this.fu = new Float32Array(n);     // freeze painted with the Freeze and Thaw tools
    this.fs = null;                    // frozen because it is outside the selection (or null)
    this.f = new Float32Array(n);      // what the tools obey: the larger of the two
    this.lc = new Float32Array(n);     // log2 of how much the cell right and below a node squeezes the picture (previews)
    this.tw = Math.ceil(this.gw / TILE);
    this.dirty = null; this.undoList = []; this.redoList = []; this.cur = null; this.version = 0;
    this.scratch = new Float32Array(1024);
  }
  get nodes() { return this.gw * this.gh; }

  /* ----- reading ----- */
  // D at a point (engine coordinates), bilinear between the nodes (edge nodes repeat outside)
  sample(x, y, out = { dx: 0, dy: 0 }) {
    const { gw, gh, d, s } = this;
    let u = x / s, v = y / s;
    if (!(u > 0)) u = 0; else if (u > gw - 1) u = gw - 1;
    if (!(v > 0)) v = 0; else if (v > gh - 1) v = gh - 1;
    const i0 = u | 0, j0 = v | 0, i1 = i0 < gw - 1 ? i0 + 1 : i0, j1 = j0 < gh - 1 ? j0 + 1 : j0, fu = u - i0, fv = v - j0;
    const a = (j0 * gw + i0) * 2, b = (j0 * gw + i1) * 2, c = (j1 * gw + i0) * 2, e = (j1 * gw + i1) * 2;
    const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
    out.dx = d[a] * w00 + d[b] * w10 + d[c] * w01 + d[e] * w11;
    out.dy = d[a + 1] * w00 + d[b + 1] * w10 + d[c + 1] * w01 + d[e + 1] * w11;
    return out;
  }
  // the freeze (0..1) at a point, bilinear
  freezeAt(x, y) {
    const { gw, gh, f, s } = this;
    let u = x / s, v = y / s;
    if (!(u > 0)) u = 0; else if (u > gw - 1) u = gw - 1;
    if (!(v > 0)) v = 0; else if (v > gh - 1) v = gh - 1;
    const i0 = u | 0, j0 = v | 0, i1 = i0 < gw - 1 ? i0 + 1 : i0, j1 = j0 < gh - 1 ? j0 + 1 : j0, fu = u - i0, fv = v - j0;
    return (f[j0 * gw + i0] * (1 - fu) + f[j0 * gw + i1] * fu) * (1 - fv) + (f[j1 * gw + i0] * (1 - fu) + f[j1 * gw + i1] * fu) * fv;
  }
  isZero() { const d = this.d; for (let k = 0; k < d.length; k++) if (d[k] !== 0) return false; return true; }
  // The largest displacement (pixels), for tests and messages.
  maxShift() { const d = this.d; let m = 0; for (let k = 0; k < d.length; k += 2) { const v = d[k] * d[k] + d[k + 1] * d[k + 1]; if (v > m) m = v; } return Math.sqrt(m); }
  // The changed node rectangle since the last call: { i0, j0, i1, j1 } (i1, j1 excluded), or null.
  takeDirty() { const r = this.dirty; this.dirty = null; return r; }
  // Plain data for a worker message (D copied).
  export() { return { w: this.w, h: this.h, s: this.s, gw: this.gw, gh: this.gh, d: new Float32Array(this.d) }; }
  // Takes D (and the painted freeze) of an earlier field of the same size (Load last mesh) as one undoable change.
  load(saved) {
    if (!saved || saved.gw !== this.gw || saved.gh !== this.gh || saved.s !== this.s) return false;
    this._op(() => { this._save(0, 0, this.gw, this.gh); this.d.set(saved.d); if (saved.fu) this.fu.set(saved.fu); this._freezeAll(); this._touch(0, 0, this.gw, this.gh); });
    return true;
  }
  // Frozen outside the selection: frozen(x, y) gives 0..1 for a pixel of the layer (Photoshop works on the selection only).
  setFrozenOutside(frozen) {
    const { gw, gh, s, w, h } = this, fs = new Float32Array(gw * gh);
    let any = false;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const v = Math.max(0, Math.min(1, frozen(Math.min(w - 1, i * s), Math.min(h - 1, j * s)))); fs[j * gw + i] = v; if (v) any = true; }
    this.fs = any ? fs : null;
    this._freezeAll(); this._dirty(0, 0, gw, gh);
  }

  /* ----- undo inside the dialog: each stroke keeps the node tiles it changed ----- */
  begin(name = 'stroke') { if (!this.cur) this.cur = { name, tiles: new Map(), bytes: 0 }; }
  end() {
    const e = this.cur; this.cur = null;
    if (!e || !e.tiles.size) return false;
    this.undoList.push(e); this.redoList.length = 0;
    let bytes = this.undoList.reduce((n, x) => n + x.bytes, 0);
    while (this.undoList.length > 1 && (this.undoList.length > MAX_UNDO || bytes > MAX_UNDO_BYTES)) bytes -= this.undoList.shift().bytes;
    return true;
  }
  // Takes back the open stroke without keeping it (a second finger arrived: it was a pinch, not a stroke).
  cancel() { const e = this.cur; this.cur = null; if (e) this._swap(e); }
  get canUndo() { return this.undoList.length > 0 && !this.cur; }
  get canRedo() { return this.redoList.length > 0 && !this.cur; }
  undo() { if (!this.canUndo) return false; const e = this.undoList.pop(); this._swap(e); this.redoList.push(e); return true; }
  redo() { if (!this.canRedo) return false; const e = this.redoList.pop(); this._swap(e); this.undoList.push(e); return true; }
  _op(fn) { const own = !this.cur; if (own) this.begin(); try { fn(); } finally { if (own) this.end(); } }
  _save(i0, j0, i1, j1) {
    const cur = this.cur, { gw, gh, d, fu } = this;
    for (let ty = (j0 / TILE) | 0; ty * TILE < j1; ty++) for (let tx = (i0 / TILE) | 0; tx * TILE < i1; tx++) {
      const k = ty * this.tw + tx;
      if (cur.tiles.has(k)) continue;
      const x = tx * TILE, y = ty * TILE, w = Math.min(TILE, gw - x), h = Math.min(TILE, gh - y);
      const td = new Float32Array(w * h * 2), tf = new Float32Array(w * h);
      for (let j = 0; j < h; j++) { const row = (y + j) * gw + x; td.set(d.subarray(row * 2, (row + w) * 2), j * w * 2); tf.set(fu.subarray(row, row + w), j * w); }
      cur.tiles.set(k, { x, y, w, h, d: td, fu: tf });
      cur.bytes += td.byteLength + tf.byteLength + 64;
    }
  }
  // Swaps the kept tiles with the field (undo and redo are the same move).
  _swap(e) {
    const { gw, d, fu } = this;
    for (const t of e.tiles.values()) {
      for (let j = 0; j < t.h; j++) {
        const row = (t.y + j) * gw + t.x;
        for (let k = 0, a = row * 2, b = j * t.w * 2; k < t.w * 2; k++, a++, b++) { const v = d[a]; d[a] = t.d[b]; t.d[b] = v; }
        for (let k = 0, a = row, b = j * t.w; k < t.w; k++, a++, b++) { const v = fu[a]; fu[a] = t.fu[b]; t.fu[b] = v; }
      }
      this._freezeRect(t.x, t.y, t.x + t.w, t.y + t.h);
      this._touch(t.x, t.y, t.x + t.w, t.y + t.h);
    }
  }
  _freezeRect(i0, j0, i1, j1) {
    const { gw, fu, fs, f } = this;
    for (let j = j0; j < j1; j++) for (let i = i0, k = j * gw + i0; i < i1; i++, k++) f[k] = fs && fs[k] > fu[k] ? fs[k] : fu[k];
  }
  _freezeAll() { this._freezeRect(0, 0, this.gw, this.gh); }
  // After nodes [i0, i1) x [j0, j1) changed (only inside the circle r around cx, cy when r is given): the squeeze of the
  // cells around them, and the dirty rectangle.
  _touch(i0, j0, i1, j1, cx = 0, cy = 0, rad = 0) {
    const { gw, gh, d, lc, s } = this, k2 = 1 / (2 * s);
    const a0 = Math.max(0, i0 - 1), b0 = Math.max(0, j0 - 1), a1 = Math.min(gw, i1), b1 = Math.min(gh, j1);
    for (let j = b0; j < b1; j++) {
      const jn = j < gh - 1 ? j + 1 : j;
      let lo = a0, hi = a1;
      if (rad > 0) { const sp = this._span(j, cx, cy, rad + 2 * s, a0, a1); lo = Math.max(a0, sp[0] - 1); hi = sp[1]; } // a cell with a changed corner
      for (let i = lo; i < hi; i++) {
        const iN = i < gw - 1 ? i + 1 : i, p00 = (j * gw + i) * 2, p10 = (j * gw + iN) * 2, p01 = (jn * gw + i) * 2, p11 = (jn * gw + iN) * 2;
        const xx = ((d[p10] - d[p00]) + (d[p11] - d[p01])) * k2, yx = ((d[p10 + 1] - d[p00 + 1]) + (d[p11 + 1] - d[p01 + 1])) * k2;
        const xy = ((d[p01] - d[p00]) + (d[p11] - d[p10])) * k2, yy = ((d[p01 + 1] - d[p00 + 1]) + (d[p11 + 1] - d[p10 + 1])) * k2;
        const c1 = (1 + xx) * (1 + xx) + yx * yx, c2 = xy * xy + (1 + yy) * (1 + yy), c = c1 > c2 ? c1 : c2;
        lc[j * gw + i] = c > 1.0000001 || c < 0.9999999 ? 0.5 * quickLog2(c > 1 / 256 ? c : 1 / 256) : 0;
      }
    }
    this._dirty(i0, j0, i1, j1);
  }
  // The view must draw again what nodes [i0, i1) x [j0, j1) reach (D or the freeze changed there).
  _dirty(i0, j0, i1, j1) {
    const { gw, gh } = this, a0 = Math.max(0, i0 - 1), b0 = Math.max(0, j0 - 1), r = this.dirty;
    if (!r) this.dirty = { i0: a0, j0: b0, i1: Math.min(gw, i1 + 1), j1: Math.min(gh, j1 + 1) };
    else { if (a0 < r.i0) r.i0 = a0; if (b0 < r.j0) r.j0 = b0; if (i1 + 1 > r.i1) r.i1 = Math.min(gw, i1 + 1); if (j1 + 1 > r.j1) r.j1 = Math.min(gh, j1 + 1); }
    this.version++;
  }
  // The nodes a brush of radius r around cx, cy can reach: [i0, j0, i1, j1] or null.
  _box(cx, cy, r) {
    const s = this.s, i0 = Math.max(0, Math.ceil((cx - r) / s)), i1 = Math.min(this.gw, Math.floor((cx + r) / s) + 1);
    const j0 = Math.max(0, Math.ceil((cy - r) / s)), j1 = Math.min(this.gh, Math.floor((cy + r) / s) + 1);
    return i1 > i0 && j1 > j0 ? [i0, j0, i1, j1] : null;
  }
  _tmp(n) { if (this.scratch.length < n) this.scratch = new Float32Array(Math.max(n, this.scratch.length * 2)); return this.scratch; }
  // The nodes of row j inside the circle of radius r around cx, cy, within [i0, i1): [lo, hi) (empty when lo >= hi).
  _span(j, cx, cy, r, i0, i1) {
    const ey = j * this.s - cy, rem = r * r - ey * ey;
    if (!(rem > 0)) return SPAN_EMPTY;
    const hw = Math.sqrt(rem), s = this.s;
    SPAN[0] = Math.max(i0, Math.ceil((cx - hw) / s)); SPAN[1] = Math.min(i1, Math.floor((cx + hw) / s) + 1);
    return SPAN;
  }

  /* ----- the tools (one dab each; b = { r: radius, lut: brushLut(density), strength: 0..1 }) ----- */
  // Forward warp: the pixels under the brush follow the pointer moving by (dx, dy) from (cx, cy).
  warp(cx, cy, dx, dy, b) { this._bend(0, cx, cy, b, dx, dy); }
  // Push left: the pixels under the brush move by (dx, dy) (the caller gives the sideways direction).
  push(cx, cy, dx, dy, b) { this._bend(1, cx, cy, b, dx, dy); }
  // Twirl: turns the pixels about the brush centre by angle (radians in the centre; positive = clockwise on screen).
  twirl(cx, cy, angle, b) { this._bend(2, cx, cy, b, angle, 0); }
  // Pucker (k > 0, the pixels move toward the centre by the fraction k) and bloat (k < 0, away from it).
  scale(cx, cy, k, b) { this._bend(3, cx, cy, b, k, 0); }
  _bend(kind, cx, cy, b, a1, a2) {
    const box = this._box(cx, cy, b.r);
    if (box) this._op(() => this._bendBox(kind, cx, cy, b, a1, a2, box)); // (the loop in its own method: its values stay local)
  }
  _bendBox(kind, cx, cy, b, a1, a2, box) {
    {
      const [i0, j0, i1, j1] = box, bw = i1 - i0, bh = j1 - j0;
      this._save(i0, j0, i1, j1);
      const { d, f, s, gw, gh } = this, lut = b.lut, st = b.strength, ir2 = 1 / (b.r * b.r), inv = 1 / s, gwm = gw - 1, ghm = gh - 1;
      const tmp = this._tmp(bw * bh * 2);
      for (let j = j0; j < j1; j++) {
        const py = j * s, ey = py - cy, sp = this._span(j, cx, cy, b.r, i0, i1), lo = sp[0], hi = sp[1];
        for (let i = lo; i < hi; i++) {
          const o = ((j - j0) * bw + (i - i0)) * 2, px = i * s, ex = px - cx, t2 = (ex * ex + ey * ey) * ir2, node = j * gw + i;
          const keep = 1 - f[node];
          const wv = t2 < 1 && keep > 0 ? lutAt(lut, t2) * st * keep : 0;
          if (!(wv > 0)) { tmp[o] = NaN; continue; }
          let qx, qy;
          if (kind === 0) { // q = p - W(|q - c|) delta: two fixed-point steps from W(|p - c|)
            qx = px - wv * a1; qy = py - wv * a2;
            const fx = qx - cx, fy = qy - cy, u2 = (fx * fx + fy * fy) * ir2, w2 = u2 < 1 ? lutAt(lut, u2) * st * keep : 0;
            qx = px - w2 * a1; qy = py - w2 * a2;
          } else if (kind === 1) { qx = px - wv * a1; qy = py - wv * a2; }
          else if (kind === 2) { const th = wv * a1, c = Math.cos(th), sn = Math.sin(th); qx = cx + ex * c + ey * sn; qy = cy - ex * sn + ey * c; }
          else { const m = 1 + wv * a1; qx = cx + ex * m; qy = cy + ey * m; }
          // D'(p) = q - p + D(q), D(q) bilinear from the field before this dab
          let u = qx * inv, v = qy * inv;
          if (!(u > 0)) u = 0; else if (u > gwm) u = gwm;
          if (!(v > 0)) v = 0; else if (v > ghm) v = ghm;
          const n0 = u | 0, m0 = v | 0, n1 = n0 < gwm ? n0 + 1 : n0, m1 = m0 < ghm ? m0 + 1 : m0, fu = u - n0, fv = v - m0;
          const A = (m0 * gw + n0) * 2, B = (m0 * gw + n1) * 2, C = (m1 * gw + n0) * 2, E = (m1 * gw + n1) * 2;
          const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
          tmp[o] = qx - px + d[A] * w00 + d[B] * w10 + d[C] * w01 + d[E] * w11;
          tmp[o + 1] = qy - py + d[A + 1] * w00 + d[B + 1] * w10 + d[C + 1] * w01 + d[E + 1] * w11;
        }
      }
      for (let j = j0; j < j1; j++) {
        const sp = this._span(j, cx, cy, b.r, i0, i1), lo = sp[0], hi = sp[1];
        for (let i = lo; i < hi; i++) {
          const o = ((j - j0) * bw + (i - i0)) * 2;
          if (tmp[o] === tmp[o]) { const k = (j * gw + i) * 2; d[k] = tmp[o]; d[k + 1] = tmp[o + 1]; }
        }
      }
      this._touch(i0, j0, i1, j1, cx, cy, b.r);
    }
  }
  // Reconstruct: D shrinks toward 0 by the fraction amount (times the brush weight).
  reconstruct(cx, cy, amount, b) {
    const box = this._box(cx, cy, b.r);
    if (!box) return;
    this._op(() => {
      const [i0, j0, i1, j1] = box;
      this._save(i0, j0, i1, j1);
      const { d, f, s, gw } = this, ir2 = 1 / (b.r * b.r);
      for (let j = j0; j < j1; j++) {
        const sp = this._span(j, cx, cy, b.r, i0, i1), lo = sp[0], hi = sp[1], ey = j * s - cy;
        for (let i = lo; i < hi; i++) {
          const ex = i * s - cx, t2 = (ex * ex + ey * ey) * ir2, node = j * gw + i;
          if (t2 >= 1) continue;
          const k = lutAt(b.lut, t2) * b.strength * (1 - f[node]) * amount;
          if (!(k > 0)) continue;
          const m = k >= 1 ? 0 : 1 - k;
          d[node * 2] *= m; d[node * 2 + 1] *= m;
        }
      }
      this._touch(i0, j0, i1, j1, cx, cy, b.r);
    });
  }
  // Smooth: D moves toward its average over a neighbourhood that grows with the brush, by the fraction amount.
  smooth(cx, cy, amount, b) {
    const box = this._box(cx, cy, b.r);
    if (!box) return;
    this._op(() => {
      const [i0, j0, i1, j1] = box, { d, f, s, gw, gh } = this;
      this._save(i0, j0, i1, j1);
      const rad = Math.max(1, Math.min(16, Math.round(b.r / s / 4)));
      // box average of D over (2 rad + 1)^2 nodes (edges repeat) with running sums: rows first, then columns
      const y0 = Math.max(0, j0 - rad), y1 = Math.min(gh, j1 + rad), bw = i1 - i0, H = y1 - y0, n2 = bw * 2;
      const rowAvg = this._tmp(n2 * H), cs = new Float64Array(n2), norm = 1 / (2 * rad + 1), gwm = gw - 1;
      const cx_ = x => x < 0 ? 0 : x > gwm ? gwm : x, cy_ = y => y < y0 ? y0 : y >= y1 ? y1 - 1 : y;
      for (let y = y0; y < y1; y++) {
        const row = y * gw;
        let sx = 0, sy = 0;
        for (let t = -rad; t <= rad; t++) { const k = (row + cx_(i0 + t)) * 2; sx += d[k]; sy += d[k + 1]; }
        for (let x = i0, o = (y - y0) * n2; x < i1; x++, o += 2) {
          rowAvg[o] = sx * norm; rowAvg[o + 1] = sy * norm;
          const add = (row + cx_(x + 1 + rad)) * 2, sub = (row + cx_(x - rad)) * 2;
          sx += d[add] - d[sub]; sy += d[add + 1] - d[sub + 1];
        }
      }
      for (let t = -rad; t <= rad; t++) { const o = (cy_(j0 + t) - y0) * n2; for (let x = 0; x < n2; x++) cs[x] += rowAvg[o + x]; }
      const ir2 = 1 / (b.r * b.r);
      for (let j = j0; j < j1; j++) {
        const sp = this._span(j, cx, cy, b.r, i0, i1), lo = sp[0], hi = sp[1], ey = j * s - cy;
        for (let i = lo; i < hi; i++) {
          const ex = i * s - cx, t2 = (ex * ex + ey * ey) * ir2, node = j * gw + i;
          if (t2 >= 1) continue;
          let k = lutAt(b.lut, t2) * b.strength * (1 - f[node]) * amount;
          if (!(k > 0)) continue;
          if (k > 1) k = 1;
          const o = (i - i0) * 2;
          d[node * 2] += (cs[o] * norm - d[node * 2]) * k; d[node * 2 + 1] += (cs[o + 1] * norm - d[node * 2 + 1]) * k;
        }
        const add = (cy_(j + 1 + rad) - y0) * n2, sub = (cy_(j - rad) - y0) * n2; // the column sums move one row down
        for (let x = 0; x < n2; x++) cs[x] += rowAvg[add + x] - rowAvg[sub + x];
      }
      this._touch(i0, j0, i1, j1, cx, cy, b.r);
    });
  }
  // Freeze (on) or thaw (off) with the brush.
  paintFreeze(cx, cy, on, b) {
    const box = this._box(cx, cy, b.r);
    if (!box) return;
    this._op(() => {
      const [i0, j0, i1, j1] = box, { fu, s, gw } = this, ir2 = 1 / (b.r * b.r);
      this._save(i0, j0, i1, j1);
      for (let j = j0; j < j1; j++) {
        const sp = this._span(j, cx, cy, b.r, i0, i1), lo = sp[0], hi = sp[1], ey = j * s - cy;
        for (let i = lo; i < hi; i++) {
          const ex = i * s - cx, t2 = (ex * ex + ey * ey) * ir2;
          if (t2 >= 1) continue;
          const wv = lutAt(b.lut, t2) * b.strength, k = j * gw + i;
          if (on) { if (wv > fu[k]) fu[k] = wv; } else if (1 - wv < fu[k]) fu[k] = Math.max(0, 1 - wv);
        }
      }
      this._freezeRect(i0, j0, i1, j1);
      this._dirty(i0, j0, i1, j1);
    });
  }
  // Restore all (D = 0 everywhere, frozen parts too, like Photoshop), Thaw all, Freeze all, Invert the freeze.
  restoreAll() { if (this.isZero()) return false; this._op(() => { this._save(0, 0, this.gw, this.gh); this.d.fill(0); this._touch(0, 0, this.gw, this.gh); }); return true; }
  thawAll() { this._all(() => this.fu.fill(0)); }
  freezeAll() { this._all(() => this.fu.fill(1)); }
  invertFreeze() { this._all(() => { const fu = this.fu; for (let k = 0; k < fu.length; k++) fu[k] = 1 - fu[k]; }); }
  _all(fn) { this._op(() => { this._save(0, 0, this.gw, this.gh); fn(); this._freezeAll(); this._dirty(0, 0, this.gw, this.gh); }); }

  /* ----- the mesh (Show mesh): where lines of the source grid went ----- */
  // Points of the source grid every step pixels, moved forward (x + D(x) = q solved by fixed-point steps): { nx, ny, pts }.
  // area { x0, y0, x1, y1 } (engine coordinates, grown here by the largest shift) keeps it to what can show on screen.
  mesh(step, area = null) {
    const xs = [], ys = [], o = { dx: 0, dy: 0 }, m = area ? this.maxShift() + step : 0;
    const ax0 = area ? Math.max(0, Math.floor((area.x0 - m) / step) * step) : 0, ax1 = area ? Math.min(this.w - 1, area.x1 + m) : this.w - 1;
    const ay0 = area ? Math.max(0, Math.floor((area.y0 - m) / step) * step) : 0, ay1 = area ? Math.min(this.h - 1, area.y1 + m) : this.h - 1;
    for (let x = ax0; x < ax1 + step; x += step) xs.push(Math.min(x, this.w - 1));
    for (let y = ay0; y < ay1 + step; y += step) ys.push(Math.min(y, this.h - 1));
    const nx = xs.length, ny = ys.length, pts = new Float32Array(nx * ny * 2);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const qx = xs[i], qy = ys[j];
      let x = qx, y = qy;
      for (let k = 0; k < 6; k++) { this.sample(x, y, o); x = qx - o.dx; y = qy - o.dy; }
      pts[(j * nx + i) * 2] = x; pts[(j * nx + i) * 2 + 1] = y;
    }
    return { nx, ny, pts };
  }
}

/* ===================== strokes: spacing along the path and the timer of the still tools ===================== */
// One press of the pointer. o: { tool, size, density, pressure (1..100), rate (0..100), stylus, alt }; times in ms.
export class Stroke {
  constructor(field, o) {
    this.field = field;
    const t = o.alt && OPPOSITE[o.tool] ? OPPOSITE[o.tool] : o.tool;
    this.tool = t; this.kind = tool(t)?.kind || 'view';
    this.o = o; this.alt = !!o.alt;
    this.r = Math.max(0.5, (Number(o.size) || DEFAULTS.size) / 2);
    this.lut = brushLut(o.density ?? DEFAULTS.density);
    this.rate = Math.max(0.02, Math.min(1, (o.rate ?? DEFAULTS.rate) / 100));
    this.last = null; this.cur = null; this.tickAt = 0; this.tickPos = null; this.dabs = 0; this.carry = 0;
  }
  brush(p) {
    const pen = p.pen && this.o.stylus !== false ? Math.max(0.05, Math.min(1, p.pressure ?? 1)) : 1;
    return { r: this.r, lut: this.lut, strength: Math.max(0.01, Math.min(1, (this.o.pressure ?? DEFAULTS.pressure) / 100)) * pen };
  }
  down(x, y, t = 0, pressure = 1, pen = false) {
    const p = { x, y, pressure, pen };
    this.field.begin(this.tool);
    this.last = p; this.cur = p; this.tickPos = p; this.tickAt = t;
    if (this.kind === 'mask') this.maskDab(p);
  }
  move(x, y, t = 0, pressure = 1, pen = false, flush = false) {
    const p = { x, y, pressure, pen }, l = this.last;
    this.cur = p;
    if (!l) return;
    const ddx = x - l.x, ddy = y - l.y, len = Math.sqrt(ddx * ddx + ddy * ddy);
    if (this.kind === 'move') {
      if (len < 1e-6) return;
      // steps short enough that the bend stays smooth; moves shorter than a quarter step (and 4 % of the radius) wait for more
      const b = this.brush(p), stepLen = Math.max(0.25, 0.5 * this.r / (this.lut.slope * b.strength || 1));
      if (!flush && len < Math.min(stepLen * 0.25, Math.max(0.5, this.r * 0.04))) return;
      const n = Math.min(400, Math.ceil(len / stepLen)), sx = ddx / n, sy = ddy / n;
      for (let k = 0; k < n; k++) {
        const cx = l.x + sx * k, cy = l.y + sy * k;
        if (this.tool === 'warp') this.field.warp(cx, cy, sx, sy, b);
        else { const g = SPEED.push * (this.alt ? -1 : 1); this.field.push(cx, cy, sy * g, -sx * g, b); } // left of the way the pointer goes
        this.dabs++;
      }
      this.last = p;
    } else if (this.kind === 'mask') { // a dab every quarter of the radius along the way (carry: distance since the last one)
      const gap = Math.max(1, this.r * 0.25);
      for (let at = gap - this.carry; at <= len; at += gap) this.maskDab({ x: l.x + ddx * at / len, y: l.y + ddy * at / len, pressure, pen });
      this.carry = (this.carry + len) % gap;
      this.last = p;
    }
  }
  maskDab(p) { this.field.paintFreeze(p.x, p.y, this.tool === 'freeze', this.brush(p)); this.dabs++; }
  // The still tools: their work for the time since the last tick, spread along the way the pointer went meanwhile.
  tick(t) {
    if (this.kind !== 'still' || !this.cur) return;
    const dt = Math.min(0.1, Math.max(0, (t - this.tickAt) / 1000));
    this.tickAt = t;
    if (!(dt > 0)) return;
    const a = this.tickPos, c = this.cur, ddx = c.x - a.x, ddy = c.y - a.y, len = Math.sqrt(ddx * ddx + ddy * ddy);
    const n = Math.max(1, Math.min(64, Math.ceil(len / Math.max(1, this.r * 0.25)))), part = dt / n, b = this.brush(c);
    for (let k = 1; k <= n; k++) {
      const x = a.x + ddx * k / n, y = a.y + ddy * k / n, rate = this.rate * part;
      switch (this.tool) {
        case 'twirl': this.field.twirl(x, y, SPEED.twirl * rate, b); break;
        case 'twirl-ccw': this.field.twirl(x, y, -SPEED.twirl * rate, b); break;
        case 'pucker': this.field.scale(x, y, SPEED.scale * rate, b); break;
        case 'bloat': this.field.scale(x, y, -SPEED.scale * rate, b); break;
        case 'reconstruct': this.field.reconstruct(x, y, SPEED.reconstruct * rate, b); break;
        case 'smooth': this.field.smooth(x, y, SPEED.smooth * rate, b); break;
      }
      this.dabs++;
    }
    this.tickPos = c;
  }
  up(t) {
    const c = this.cur, l = this.last;
    if (this.kind === 'move' && c && l && (c.x !== l.x || c.y !== l.y)) this.move(c.x, c.y, t, c.pressure, c.pen, true); // the rest of the way
    if (t !== undefined) this.tick(t);
    return this.field.end();
  }
}

/* ===================== smaller copies for the preview ===================== */
// Level 0 is the layer itself; each next level is half the size (area average in premultiplied colour, fx library), down
// to ~16 px. k: level pixels per layer pixel (texel x of level L covers layer pixels [x 2^L, (x + 1) 2^L)).
export function buildLevels(img, { minSide = 16 } = {}) {
  const levels = [{ data: img.data, w: img.width, h: img.height, k: 1 }];
  let cur = img, k = 1;
  while (Math.max(cur.width, cur.height) > minSide && levels.length < 16) {
    cur = shrinkImg(cur, 2); k /= 2;
    levels.push({ data: cur.data, w: cur.width, h: cur.height, k });
  }
  return levels;
}

/* ===================== drawing the preview ===================== */
// Fills rect (device pixels, already inside out) of out (a screen-sized RGBA buffer) with the liquified layer on a
// checkerboard: device pixel X shows the layer point x = (X + 0.5 - ox) / zd (Paint coordinates). view: { zd, ox, oy }.
// o: { pin, mask (show the freeze in red), bg [r, g, b] outside the layer, checker (device px per square), lodBias }.
export function renderView(field, levels, view, out, rect, o = {}) {
  const { zd, ox, oy } = view, { w, h, s, gw, gh, d, f, lc } = field;
  const OW = out.width, D = out.data, bg = o.bg || [201, 211, 226], cs = Math.max(1, o.checker || 8), pin = !!o.pin, showMask = !!o.mask;
  const X0 = Math.max(0, rect.x | 0), Y0 = Math.max(0, rect.y | 0), X1 = Math.min(OW, Math.ceil(rect.x + rect.w)), Y1 = Math.min(out.height, Math.ceil(rect.y + rect.h));
  if (X1 <= X0 || Y1 <= Y0) return;
  const inv = 1 / zd, invS = 1 / s, gwm = gw - 1, ghm = gh - 1, nL = levels.length - 1;
  const lp = Math.log2(Math.max(1e-6, inv)) + (o.lodBias ?? 0.3);
  const n = X1 - X0, colE = new Float64Array(n), colI = new Int32Array(n), colI1 = new Int32Array(n), colF = new Float64Array(n), colIn = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const xa = (X0 + k + 0.5 - ox) * inv;
    colIn[k] = xa >= 0 && xa < w ? 1 : 0;
    const ex = xa - 0.5; colE[k] = ex;
    let u = ex * invS; if (!(u > 0)) u = 0; else if (u > gwm) u = gwm;
    const i0 = u | 0; colI[k] = i0; colI1[k] = i0 < gwm ? i0 + 1 : i0; colF[k] = u - i0;
  }
  const bgR = bg[0], bgG = bg[1], bgB = bg[2];
  let lastL = -1, ld = levels[0].data, lw = 1, lh = 1, lk = 1, lwm = 0, lhm = 0;
  for (let Y = Y0; Y < Y1; Y++) {
    const ya = (Y + 0.5 - oy) * inv, inY = ya >= 0 && ya < h, ey = ya - 0.5;
    let v = ey * invS; if (!(v > 0)) v = 0; else if (v > ghm) v = ghm;
    const j0 = v | 0, j1 = j0 < ghm ? j0 + 1 : j0, fv = v - j0, r0 = j0 * gw, r1 = j1 * gw, cy = ((Y - oy) / cs) & 1; // squares fixed to the layer
    let oi = (Y * OW + X0) * 4;
    for (let k = 0; k < n; k++, oi += 4) {
      if (!inY || !colIn[k]) { D[oi] = bgR; D[oi + 1] = bgG; D[oi + 2] = bgB; D[oi + 3] = 255; continue; }
      const i0 = colI[k], i1 = colI1[k], fu = colF[k];
      const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
      const A = r0 + i0, B = r0 + i1, C = r1 + i0, E = r1 + i1;
      const qx = colE[k] + d[A * 2] * w00 + d[B * 2] * w10 + d[C * 2] * w01 + d[E * 2] * w11;
      const qy = ey + d[A * 2 + 1] * w00 + d[B * 2 + 1] * w10 + d[C * 2 + 1] * w01 + d[E * 2 + 1] * w11;
      let L = lp + lc[A];
      L = L <= 0 ? 0 : L >= nL ? nL : L | 0;
      if (L !== lastL) { const lv = levels[L]; lastL = L; ld = lv.data; lw = lv.w; lh = lv.h; lk = lv.k; lwm = lw - 1; lhm = lh - 1; }
      let lx = (qx + 0.5) * lk - 0.5, ly = (qy + 0.5) * lk - 0.5, cw = 1;
      if (!pin) { // outside the layer is transparent: the bilinear tap loses the part of its weight that falls outside
        if (lx < 0) cw = lx > -1 ? cw * (1 + lx) : 0; else if (lx > lwm) cw = lx < lw ? cw * (lw - lx) : 0;
        if (ly < 0) cw = ly > -1 ? cw * (1 + ly) : 0; else if (ly > lhm) cw = ly < lh ? cw * (lh - ly) : 0;
      }
      // bilinear tap weighted by alpha (fx/core.mjs tapInto, written out here: this loop runs for every screen pixel)
      let r = 0, g = 0, bb = 0, a = 0;
      if (cw > 0) {
        if (lx < 0) lx = 0; else if (lx > lwm) lx = lwm;
        if (ly < 0) ly = 0; else if (ly > lhm) ly = lhm;
        const x0 = lx | 0, y0 = ly | 0, x1 = x0 < lwm ? x0 + 1 : x0, y1 = y0 < lhm ? y0 + 1 : y0, ax = lx - x0, ay = ly - y0;
        const p00 = (y0 * lw + x0) * 4, p10 = (y0 * lw + x1) * 4, p01 = (y1 * lw + x0) * 4, p11 = (y1 * lw + x1) * 4;
        const a00 = ld[p00 + 3] * (1 - ax) * (1 - ay) * cw, a10 = ld[p10 + 3] * ax * (1 - ay) * cw, a01 = ld[p01 + 3] * (1 - ax) * ay * cw, a11 = ld[p11 + 3] * ax * ay * cw;
        a = a00 + a10 + a01 + a11;
        if (a > 0) {
          const kk = 1 / 255;
          r = (ld[p00] * a00 + ld[p10] * a10 + ld[p01] * a01 + ld[p11] * a11) * kk;
          g = (ld[p00 + 1] * a00 + ld[p10 + 1] * a10 + ld[p01 + 1] * a01 + ld[p11 + 1] * a11) * kk;
          bb = (ld[p00 + 2] * a00 + ld[p10 + 2] * a10 + ld[p01 + 2] * a01 + ld[p11 + 2] * a11) * kk;
        }
      }
      if (a < 254.5) { const c = ((((X0 + k - ox) / cs) & 1) ^ cy) ? 214 : 255, t = 1 - a / 255; r += c * t; g += c * t; bb += c * t; }
      if (showMask) {
        const fz = f[A] * w00 + f[B] * w10 + f[C] * w01 + f[E] * w11;
        if (fz > 0.002) { const t = 0.5 * fz; r += (255 - r) * t; g -= g * t; bb -= bb * t; }
      }
      D[oi] = r; D[oi + 1] = g; D[oi + 2] = bb; D[oi + 3] = 255;
    }
  }
}

// The device rectangle (inside OW x OH) that changed nodes r = { i0, j0, i1, j1 } can reach in view { zd, ox, oy }, or null.
export function viewRect(field, r, view, OW, OH) {
  const s = field.s, k = view.zd;
  const x0 = Math.floor((r.i0 * s - 0.5) * k + view.ox) - 1, x1 = Math.ceil(((r.i1 - 1) * s + 1.5) * k + view.ox) + 1;
  const y0 = Math.floor((r.j0 * s - 0.5) * k + view.oy) - 1, y1 = Math.ceil(((r.j1 - 1) * s + 1.5) * k + view.oy) + 1;
  const X0 = Math.max(0, x0), Y0 = Math.max(0, y0), X1 = Math.min(OW, x1), Y1 = Math.min(OH, y1);
  return X1 > X0 && Y1 > Y0 ? { x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0 } : null;
}

/* ===================== the full-size picture ===================== */
// The liquified layer at full size. src: the layer's pixels with a clear border of pad pixels on each side (pad 0 with
// Pin edges: the edge repeats); w, h: the layer's size; fld: field data ({ s, gw, gh, d }). Rows y0..y1-1 go into out
// (made when missing). Exact copies where the four nodes of a cell are 0; bicubic where the picture keeps its size or
// grows; 2 x 2 to 8 x 8 bilinear samples per pixel where it is squeezed.
export function renderRows(src, pad, w, h, fld, out, y0 = 0, y1 = h) {
  const { s, gw, gh, d } = fld, S = src.data, SW = src.width, SH = src.height, O = out.data;
  const acc = new Float64Array(4), wx = new Float64Array(4), wy = new Float64Array(4);
  const gwm = gw - 1, ghm = gh - 1, invS = 1 / s, k2 = 1 / (2 * s);
  for (let y = y0; y < y1; y++) {
    let v = y * invS; if (v > ghm) v = ghm;
    const j0 = v | 0, j1 = j0 < ghm ? j0 + 1 : j0, fv = v - j0, r0 = j0 * gw, r1 = j1 * gw, srow = (y + pad) * SW + pad;
    let run = -1; // start of a run of untouched cells, copied in one go
    for (let i0 = 0; i0 * s < w; i0++) {
      const i1 = i0 < gwm ? i0 + 1 : i0, xa = i0 * s, xb = Math.min(w, xa + s);
      const A = (r0 + i0) * 2, B = (r0 + i1) * 2, C = (r1 + i0) * 2, E = (r1 + i1) * 2;
      if (d[A] === 0 && d[A + 1] === 0 && d[B] === 0 && d[B + 1] === 0 && d[C] === 0 && d[C + 1] === 0 && d[E] === 0 && d[E + 1] === 0) {
        if (run < 0) run = xa;
        if (xb === w) O.set(S.subarray((srow + run) * 4, (srow + w) * 4), (y * w + run) * 4);
        continue;
      }
      if (run >= 0) { O.set(S.subarray((srow + run) * 4, (srow + xa) * 4), (y * w + run) * 4); run = -1; }
      // how much this cell squeezes the picture: the lengths of the source steps for one output pixel
      const xx = 1 + ((d[B] - d[A]) + (d[E] - d[C])) * k2, yx = ((d[B + 1] - d[A + 1]) + (d[E + 1] - d[C + 1])) * k2;
      const xy = ((d[C] - d[A]) + (d[E] - d[B])) * k2, yy = 1 + ((d[C + 1] - d[A + 1]) + (d[E + 1] - d[B + 1])) * k2;
      const sig = Math.sqrt(Math.max(xx * xx + yx * yx, xy * xy + yy * yy)), nss = sig > 1.25 ? Math.min(8, Math.ceil(sig)) : 1, wt = 1 / (nss * nss);
      for (let x = xa; x < xb; x++) {
        const fu = s === 1 ? 0 : (x - xa) * invS, w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
        const qx = x + pad + d[A] * w00 + d[B] * w10 + d[C] * w01 + d[E] * w11, qy = y + pad + d[A + 1] * w00 + d[B + 1] * w10 + d[C + 1] * w01 + d[E + 1] * w11;
        acc[0] = acc[1] = acc[2] = acc[3] = 0;
        if (nss === 1) tapCubic(S, SW, SH, qx, qy, 1, acc, wx, wy);
        else for (let b = 0; b < nss; b++) { const oy = (b + 0.5) / nss - 0.5; for (let a = 0; a < nss; a++) { const ox = (a + 0.5) / nss - 0.5; tapInto(S, SW, SH, qx + xx * ox + xy * oy, qy + yx * ox + yy * oy, wt, acc); } }
        putAcc(O, (y * w + x) * 4, acc);
      }
    }
  }
  return out;
}
// The whole picture: { width, height, data }. Bands of rows, with progress and Cancel (signal) between them; async yields
// to the page between bands (the page fallback), otherwise it runs straight through (the worker).
export function renderFull(src, pad, w, h, fld, { onProgress = null, signal = null } = {}) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, band = Math.max(1, Math.floor(262144 / w));
  for (let y = 0; y < h; y += band) {
    if (signal?.aborted) throw abortError();
    renderRows(src, pad, w, h, fld, out, y, Math.min(h, y + band));
    onProgress?.(Math.min(1, (y + band) / h));
  }
  return out;
}
export async function renderFullAsync(src, pad, w, h, fld, { onProgress = null, signal = null } = {}) {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, band = Math.max(1, Math.floor(131072 / w));
  for (let y = 0; y < h; y += band) {
    if (signal?.aborted) throw abortError();
    renderRows(src, pad, w, h, fld, out, y, Math.min(h, y + band));
    onProgress?.(Math.min(1, (y + band) / h));
    await new Promise(r => setTimeout(r, 0));
  }
  if (signal?.aborted) throw abortError();
  return out;
}
const abortError = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
