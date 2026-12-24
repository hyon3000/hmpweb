// Paint: the background eraser and the magic eraser (checklist 73), Photoshop's tools of those names. Both always erase to
// transparency, on a Background layer too (Paint's own eraser paints colour 2 there).
//
// Background eraser, a brush (Paint's brush engine through MaskStroke: Size, Hardness, pen pressure, the selection) that erases
// only colours close to a sampled colour:
// - Sampling: Continuous (the colour under the centre cross, sampled again as the brush moves), Once (the colour where the drag
//   started), Background swatch (colour 2). The cross samples the average of its 3 x 3 pixels, from the picture as it was
//   before the stroke, which evens out noise.
// - Limits: Contiguous (only what is connected to the centre through similar colours, inside the brush), Discontiguous.
// - Colour distance: CIE 1976 delta E in L*a*b* (sRGB, D65; rgb2lab of layers/channels.mjs), so equal steps look about equally
//   different; Tolerance 100% = delta E 100, the distance from black to white. Similarity is 1 up to half the tolerance and
//   falls smoothly (smoothstep) to 0 at the tolerance.
// - Protect foreground colour: colours close to colour 1 are kept, with the same similarity measured from colour 1 over a
//   range that is the tolerance, cut to 3/4 of the distance from colour 1 to the sample (so the sample stays erasable) but
//   never below a quarter of the tolerance.
// - Amount erased from a pixel = brush coverage x similarity x (1 - protection). It is kept as the maximum over the stroke
//   (crossing the stroke does not erase more) and applied to the pixel as it was before the stroke:
//   alpha = alpha_before x (1 - amount).
// - Colour decontamination: a partly erased pixel gets the colour F solved from C = a F + (1 - a) B with a = 1 - amount and B
//   the sample, clamped to 0..255, so edges keep no halo of the old background.
// - Soft edges: a pixel of an anti-aliased edge next to the erased background mixes the background colour B with the object
//   colour F beside it, and with similarity alone the part of the edge beyond the tolerance would keep a fringe of B. So within
//   4 px of the erased background, F is the colour within 4 px that is furthest from B, and a pixel C on the line from B to F
//   (C = a F + (1 - a) B + small noise) is erased by the background's share 1 - a instead of its similarity, and gets the colour
//   B + min(1, a / (1 - amount)) (F - B) plus its noise (the same decontamination, without magnifying the noise).
//
// Magic eraser, a click: erases the area of similar colour around the pixel clicked (Paint's flood fill with the Fill tool's
// tolerance rule, 0..100% of 255 per channel), or every similar pixel with Contiguous off. Anti-alias makes the pixels just
// outside the area partly transparent (the 3 x 3 average of the area); the area itself is erased fully, so no fringe of the
// erased colour is left. Sample all layers floods on the visible picture; Opacity erases partly. Limited to the selection
// (soft edges); one undo step. Colours are kept as they are. A click on a pixel that is already transparent erases nothing
// (it would only wear down the soft edge of an area erased before) and says so.
//
// A layer with locked transparency is not changed by either tool (one sentence says why). Pure helpers are exported for tests.
import { MaskStroke, Originals, brushSettings, brushControls, drawBrushOutline } from './stroke-mask.mjs?v=0';
import { floodMask, combine, maskBounds, growMask, makeMask } from '../../paint-mask.mjs?v=0';
import { intersect, layerRect, TILE } from '../../paint-doc.mjs?v=0';
import { rgb2lab } from '../../layers/channels.mjs?v=0';
import { boxBlurBuf } from '../../fx/core.mjs?v=0';

const NOT_LAYER = 'This tool works on picture layers. Switch off quick mask or mask painting first.';
const ALPHA_LOCKED = 'The transparency of this layer is locked, so nothing can be erased; turn off "Lock transparency" in the Layers panel first.';
const EDGE = 4; // px: how far from the erased background soft edges are looked for, and how far their object colour is looked for
const BG = { sampling: 'continuous', limits: 'contiguous', tolerance: 50, protect: false };
const MAGIC = { tolerance: 13, contiguous: true, antialias: true, allLayers: false, opacity: 100 };

/* ===================== colours (pure) ===================== */
// L*a*b* of an sRGB colour (0..255 per channel).
export function labOf(r, g, b, out = [0, 0, 0]) { return rgb2lab(r / 255, g / 255, b / 255, out); }
export const deltaE = (p, q) => { const a = p[0] - q[0], b = p[1] - q[1], c = p[2] - q[2]; return Math.sqrt(a * a + b * b + c * c); };
// How different two colours [r, g, b] look: CIE 1976 delta E (0 = the same, 100 = black to white).
export function colourDistance(c1, c2) { return deltaE(labOf(c1[0], c1[1], c1[2]), labOf(c2[0], c2[1], c2[2])); }
// 1 up to half the tolerance, falling smoothly to 0 at the tolerance (d and tol in delta E).
export function similarity(d, tol) {
  if (d <= tol / 2) return 1;
  if (d >= tol) return 0;
  const t = (d - tol / 2) / (tol / 2);
  return 1 - t * t * (3 - 2 * t);
}
// Amount erased (0..1) from brush coverage (0..1), similarity and protection.
export const eraseAmount = (cov, sim, protect = 0) => Math.max(0, Math.min(1, cov * sim * (1 - protect)));
// The range around colour 1 that "Protect foreground colour" keeps (delta E), given the sample's distance from colour 1.
export const protectRange = (sampleToFg, tol) => Math.max(tol / 4, Math.min(tol, 0.75 * sampleToFg));
// Colour decontamination: C = a F + (1 - a) B with a = 1 - e solved for F, clamped (e: the amount erased, B: the background).
// Fully erased (e >= 1) or untouched pixels keep their colour.
export function decontaminate(c, b, e, out = [0, 0, 0]) {
  if (e <= 0 || e >= 1) { out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return out; }
  const k = 1 / (1 - e);
  for (let i = 0; i < 3; i++) { const v = (c[i] - e * b[i]) * k; out[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
  return out;
}
// One pixel [r, g, b, a] erased by e (0..1) against the background colour b: alpha x (1 - e), colour decontaminated.
export function erasePixel(px, e, b) { const s = Uint8ClampedArray.from(px), d = new Uint8ClampedArray(4); erasePixelInto(s, d, 0, e, b); return Array.from(d); }
function erasePixelInto(src, dst, q, e, B) {
  const a = src[q + 3] * (1 - e);
  if (e >= 1 || a < 0.5) { dst[q] = src[q]; dst[q + 1] = src[q + 1]; dst[q + 2] = src[q + 2]; dst[q + 3] = 0; return; }
  const k = 1 / (1 - e);
  dst[q] = (src[q] - e * B[0]) * k; dst[q + 1] = (src[q + 1] - e * B[1]) * k; dst[q + 2] = (src[q + 2] - e * B[2]) * k; dst[q + 3] = a;
}
// The colour of a picture (RGBA), weighted by alpha: [r, g, b], or null when it is (almost) transparent.
export function meanColour(img) {
  const d = img.data; let r = 0, g = 0, b = 0, a = 0;
  for (let o = 0; o < d.length; o += 4) { const w = d[o + 3]; r += d[o] * w; g += d[o + 1] * w; b += d[o + 2] * w; a += w; }
  return a >= 128 ? [r / a, g / a, b / a] : null;
}

/* ===================== background eraser (pure parts) ===================== */
// 1 for the pixels of rectangle r (document pixels) whose centre lies within radius of the segment from (ax, ay) to (bx, by).
export function segmentMask(r, ax, ay, bx, by, radius) {
  const out = new Uint8Array(r.w * r.h), dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, R2 = radius * radius;
  for (let j = 0; j < r.h; j++) {
    const py = r.y + j + 0.5;
    for (let i = 0; i < r.w; i++) {
      const px = r.x + i + 0.5;
      let t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - ax - t * dx, ey = py - ay - t * dy;
      if (ex * ex + ey * ey <= R2) out[j * r.w + i] = 1;
    }
  }
  return out;
}
// L*a*b* of n RGBA pixels (3 numbers each; 0 for transparent pixels).
function labsOf(d, n) {
  const out = new Float32Array(n * 3), lab = [0, 0, 0];
  let last = -1;
  for (let k = 0; k < n; k++) {
    const q = k * 4; if (!d[q + 3]) continue;
    const key = (d[q] << 16) | (d[q + 1] << 8) | d[q + 2];
    if (key !== last) { labOf(d[q], d[q + 1], d[q + 2], lab); last = key; }
    out[k * 3] = lab[0]; out[k * 3 + 1] = lab[1]; out[k * 3 + 2] = lab[2];
  }
  return out;
}
// The L*a*b* of a layer as it was before the stroke (orig: Originals), worked out once per pixel in tiles of TILE x TILE
// document pixels, made the first time they are needed (the brush's steps overlap, so each pixel is looked at many times).
// At most LAB_TILES tiles are kept (about 38 MB; one step of the largest brush, 1000 px, needs at most 81), the ones used
// least recently are dropped first, so a long stroke over a huge picture does not keep taking memory.
const LAB_TILES = 192;
class LabTiles {
  constructor(orig) { this.orig = orig; this.tiles = new Map(); }
  tile(tx, ty) {
    const key = ty * 65536 + tx, tiles = this.tiles;
    let t = tiles.get(key);
    if (t) { tiles.delete(key); tiles.set(key, t); return t; } // a Map keeps its order: the most recently used last
    t = labsOf(this.orig.read({ x: tx * TILE, y: ty * TILE, w: TILE, h: TILE }).data, TILE * TILE);
    tiles.set(key, t);
    if (tiles.size > LAB_TILES) tiles.delete(tiles.keys().next().value);
    return t;
  }
  // rectangle r (document pixels, inside the picture): 3 numbers per pixel
  read(r) {
    const out = new Float32Array(r.w * r.h * 3);
    for (let ty = Math.floor(r.y / TILE); ty * TILE < r.y + r.h; ty++) for (let tx = Math.floor(r.x / TILE); tx * TILE < r.x + r.w; tx++) {
      const t = this.tile(tx, ty), x0 = Math.max(r.x, tx * TILE), x1 = Math.min(r.x + r.w, (tx + 1) * TILE), y0 = Math.max(r.y, ty * TILE), y1 = Math.min(r.y + r.h, (ty + 1) * TILE);
      for (let y = y0; y < y1; y++) out.set(t.subarray(((y - ty * TILE) * TILE + x0 - tx * TILE) * 3, ((y - ty * TILE) * TILE + x1 - tx * TILE) * 3), ((y - r.y) * r.w + x0 - r.x) * 3);
    }
    return out;
  }
}

// One step of the background eraser on a rectangle of w x h pixels (every array is of that rectangle):
//   before: RGBA before the stroke; out: RGBA now (changed where more gets erased); cov: brush coverage 0..255; acc: amount
//   erased so far 0..255 (changed); foot: 1 where the brush is in this step; seeds: indices of the pixels under the centre cross;
//   o: { sample: [r, g, b], tolerance (delta E), contiguous, protect: colour 1 [r, g, b] or null, edges (default true),
//        labs: the L*a*b* of before (3 per pixel; worked out here when missing) }.
// Returns the number of pixels changed.
export function backgroundEraseStep(before, out, cov, acc, foot, w, h, seeds, o) {
  const n = w * h, T = Math.max(0, +o.tolerance || 0), B = o.sample, bl = labOf(B[0], B[1], B[2]);
  const P = o.protect || null, pl = P ? labOf(P[0], P[1], P[2]) : null, Tp = P ? protectRange(deltaE(bl, pl), T) : 0;
  const dist = new Float32Array(n).fill(-1), sim = new Float32Array(n), prot = P ? new Float32Array(n) : null, pass = new Uint8Array(n);
  const labs = o.labs || labsOf(before, n), lab = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    if (!before[k * 4 + 3]) { if (foot[k]) pass[k] = 1; continue; } // already transparent: links areas, nothing to erase
    lab[0] = labs[k * 3]; lab[1] = labs[k * 3 + 1]; lab[2] = labs[k * 3 + 2];
    const d = deltaE(lab, bl);
    dist[k] = d;
    if (!foot[k]) continue;
    sim[k] = similarity(d, T);
    if (sim[k] > 0) pass[k] = 1;
    if (P) prot[k] = similarity(deltaE(lab, pl), Tp);
  }
  let region = pass; // Discontiguous: every similar pixel under the brush
  if (o.contiguous) { // Contiguous: what the centre cross reaches through similar (or transparent) pixels, inside the brush
    region = new Uint8Array(n);
    const stack = [];
    for (const k of seeds) if (k >= 0 && k < n && pass[k] && !region[k]) { region[k] = 1; stack.push(k); }
    while (stack.length) {
      const k = stack.pop(), x = k % w;
      if (x > 0 && pass[k - 1] && !region[k - 1]) { region[k - 1] = 1; stack.push(k - 1); }
      if (x < w - 1 && pass[k + 1] && !region[k + 1]) { region[k + 1] = 1; stack.push(k + 1); }
      if (k >= w && pass[k - w] && !region[k - w]) { region[k - w] = 1; stack.push(k - w); }
      if (k + w < n && pass[k + w] && !region[k + w]) { region[k + w] = 1; stack.push(k + w); }
    }
  }
  const edge = o.edges !== false && T > 0 ? edgeShares(before, dist, region, foot, w, h, B, T) : null;
  let changed = 0;
  for (let k = 0; k < n; k++) {
    if (!foot[k] || !cov[k] || !before[k * 4 + 3]) continue;
    const es = edge ? edge.share[k] : 0, s = es > 0 ? es : region[k] ? sim[k] : 0; // a soft-edge pixel: its background share
    if (s <= 0) continue;
    const e8 = Math.round(cov[k] * s * (P ? 1 - prot[k] : 1));
    if (e8 <= acc[k]) continue;
    acc[k] = e8;
    if (es > 0) edgePixelInto(before, out, k, e8 / 255, B, edge.F, 1 - es);
    else erasePixelInto(before, out, k * 4, e8 / 255, B);
    changed++;
  }
  return changed;
}
// A soft-edge pixel C = B + a (F - B) + r (r: what the two colours do not explain, e.g. noise) erased by e: the same
// decontamination with F known, B + min(1, a / (1 - e)) (F - B) + r, so the noise is not magnified at low alpha.
function edgePixelInto(src, dst, k, e, B, F, a) {
  const q = k * 4, A = src[q + 3] * (1 - e);
  if (e >= 1 || A < 0.5) { dst[q] = src[q]; dst[q + 1] = src[q + 1]; dst[q + 2] = src[q + 2]; dst[q + 3] = 0; return; }
  const f = Math.min(1, a / (1 - e));
  for (let c = 0; c < 3; c++) { const v = F[k * 3 + c] - B[c]; dst[q + c] = src[q + c] - a * v + f * v; }
  dst[q + 3] = A;
}

// Soft edges: for pixels within EDGE px of the erased background that are not plain background, the background's share of
// their colour (1 - a in C = a F + (1 - a) B, F = the object colour beside them) and F; share 0 where the pixel is not such a mix.
function edgeShares(before, dist, region, foot, w, h, B, T) {
  const n = w * h, src = makeMask(w, h), share = new Float32Array(n), F = new Float32Array(n * 3), out = { share, F };
  let any = false;
  for (let k = 0; k < n; k++) if (region[k]) { src.data[k] = 255; any = true; }
  if (!any) return out;
  const near = growMask(src, EDGE).data;
  for (let k = 0; k < n; k++) {
    const d = dist[k];
    if (!foot[k] || !near[k] || !(d > T / 2)) continue;
    const x = k % w, y = (k - x) / w, x0 = Math.max(0, x - EDGE), x1 = Math.min(w - 1, x + EDGE), y0 = Math.max(0, y - EDGE), y1 = Math.min(h - 1, y + EDGE);
    let dmax = -1;
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) { const q = j * w + i; if (dist[q] > dmax && before[q * 4 + 3] >= 128) dmax = dist[q]; }
    if (dmax < T) continue; // no object colour beside it
    let fr = 0, fg = 0, fb = 0, cnt = 0; // the object colour: the colours furthest from B (within delta E 8 of the furthest)
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const q = j * w + i, v = dist[q];
      if (v >= dmax - 8 && v >= T && before[q * 4 + 3] >= 128) { fr += before[q * 4]; fg += before[q * 4 + 1]; fb += before[q * 4 + 2]; cnt++; }
    }
    const vr = fr / cnt - B[0], vg = fg / cnt - B[1], vb = fb / cnt - B[2], vv = vr * vr + vg * vg + vb * vb;
    if (vv < 400) continue;
    const ur = before[k * 4] - B[0], ug = before[k * 4 + 1] - B[1], ub = before[k * 4 + 2] - B[2], a = (ur * vr + ug * vg + ub * vb) / vv;
    if (a <= 0 || a >= 1) continue;
    const len = Math.sqrt(vv), er = ur - a * vr, eg = ug - a * vg, eb = ub - a * vb;
    if (Math.sqrt(er * er + eg * eg + eb * eb) > Math.max(12, 0.15 * len)) continue; // not on the line from B to F
    if ((1 - a) * len < 10) continue; // within noise of the object colour
    share[k] = 1 - a; F[k * 3] = vr + B[0]; F[k * 3 + 1] = vg + B[1]; F[k * 3 + 2] = vb + B[2];
  }
  return out;
}

/* ===================== magic eraser (pure parts) ===================== */
// Anti-alias: pixels just outside the area become partly erased (the 3 x 3 average of the area); the area stays fully erased.
export function softenEdge(m) {
  const out = { width: m.width, height: m.height, data: new Uint8Array(m.data) }, b = maskBounds(m, 1);
  if (!b) return out;
  const x0 = Math.max(0, b.x - 1), y0 = Math.max(0, b.y - 1), x1 = Math.min(m.width, b.x + b.w + 1), y1 = Math.min(m.height, b.y + b.h + 1), w = x1 - x0, h = y1 - y0;
  let f = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) f[j * w + i] = m.data[(y0 + j) * m.width + x0 + i];
  f = boxBlurBuf(f, w, h, 1, 1, 1, 1);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (y0 + j) * m.width + x0 + i, v = Math.round(f[j * w + i]); if (v > out.data[k]) out.data[k] = v; }
  return out;
}
// Half-transparent pixels of the clicked colour (the colour fading out, such as the soft edge an earlier erase left) count as
// that colour. Paint's flood fill also compares transparency, so without this erasing a background would leave a faint outline
// of it around the parts erased before. Returns src itself, or a copy where those pixels are as opaque as the clicked one.
export function withFadedEdges(src, x, y, ox, oy, t) {
  const lx = Math.floor(x) - ox, ly = Math.floor(y) - oy, W = src.width, d = src.data;
  if (lx < 0 || ly < 0 || lx >= W || ly >= src.height) return src;
  const s = (ly * W + lx) * 4, r0 = d[s], g0 = d[s + 1], b0 = d[s + 2], a0 = d[s + 3];
  if (a0 < 16) return src; // a click on a (nearly) transparent pixel: unchanged
  let out = null;
  for (let o = 0; o < d.length; o += 4) {
    const a = d[o + 3]; // fully transparent pixels stay apart (their hidden colour says nothing)
    if (a >= 8 && a < a0 - t && Math.abs(d[o] - r0) <= t && Math.abs(d[o + 1] - g0) <= t && Math.abs(d[o + 2] - b0) <= t) (out ||= new Uint8ClampedArray(d))[o + 3] = a0;
  }
  return out ? { width: W, height: src.height, data: out } : src;
}
// The magic eraser's area (a document mask): pixels like the one at (x, y) of src (a layer at ox, oy, or a picture).
// o: { tolerance (0..100 %), contiguous, antialias, width, height (of the document), ox, oy, selection (a mask or null) }
export function magicEraserMask(src, x, y, { tolerance = MAGIC.tolerance, contiguous = true, antialias = true, width, height, ox = 0, oy = 0, selection = null } = {}) {
  const t = tolerance * 255 / 100;
  let m = floodMask(withFadedEdges(src, x, y, ox, oy, t), x, y, { tolerance: t, contiguous, width, height, ox, oy });
  if (antialias) m = softenEdge(m);
  if (selection) m = combine(m, selection, 'intersect');
  return m;
}
// img (rectangle r of the document) erased by mask m (document frame) times opacity 0..1: alpha x (1 - m x opacity).
// Returns { img: a new picture, changed: pixels whose alpha changed }.
export function eraseByMask(img, m, r, opacity = 1) {
  const out = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }, D = out.data;
  let changed = 0;
  for (let j = 0; j < r.h; j++) {
    const Y = r.y + j; if (Y < 0 || Y >= m.height) continue;
    for (let i = 0; i < r.w; i++) {
      const X = r.x + i; if (X < 0 || X >= m.width) continue;
      const v = m.data[Y * m.width + X], q = (j * r.w + i) * 4, a0 = D[q + 3];
      if (!v || !a0) continue;
      const a = Math.round(a0 * (1 - v / 255 * opacity));
      if (a !== a0) { D[q + 3] = a; changed++; }
    }
  }
  return { img: out, changed };
}

/* ===================== the tools ===================== */
const num = (v, lo, hi, d) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const pt = p => ({ x: p.x, y: p.y, pressure: p.pressure ?? 1 });
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, pressure: a.pressure + (b.pressure - a.pressure) * t });
const radiusAt = (bs, pressure) => Math.max(0.5, bs.size * (bs.pressureSize ? 0.15 + 0.85 * Math.max(0, Math.min(1, pressure)) : 1) / 2);
// the colour under the centre cross: the 3 x 3 pixels there, as they were before the stroke
const sampleAt = (orig, p) => meanColour(orig.read({ x: Math.floor(p.x) - 1, y: Math.floor(p.y) - 1, w: 3, h: 3 }));
function seedsIn(r, points) {
  const out = [];
  for (const p of points) {
    const cx = Math.floor(p.x) - r.x, cy = Math.floor(p.y) - r.y;
    for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) if (i >= 0 && j >= 0 && i < r.w && j < r.h) out.push(j * r.w + i);
  }
  return out;
}
const takeRect = (buf, W, r) => { const out = new Uint8Array(r.w * r.h); for (let j = 0; j < r.h; j++) out.set(buf.subarray((r.y + j) * W + r.x, (r.y + j) * W + r.x + r.w), j * r.w); return out; };
const putRect = (buf, W, r, src) => { for (let j = 0; j < r.h; j++) buf.set(src.subarray(j * r.w, (j + 1) * r.w), (r.y + j) * W + r.x); };

function bgOptions(paint) {
  const s = paint.settings, sampling = s.get('bgSampling', BG.sampling), limits = s.get('bgLimits', BG.limits);
  return {
    sampling: ['continuous', 'once', 'swatch'].includes(sampling) ? sampling : BG.sampling,
    contiguous: limits !== 'discontiguous',
    tolerance: num(s.get('bgTolerance', BG.tolerance), 0, 100, BG.tolerance),
    protect: !!s.get('bgProtect', BG.protect),
  };
}
function magicOptions(paint) {
  const s = paint.settings;
  return {
    tolerance: num(s.get('magicTolerance', MAGIC.tolerance), 0, 100, MAGIC.tolerance), contiguous: s.get('magicContiguous', MAGIC.contiguous) !== false,
    antialias: s.get('magicAntialias', MAGIC.antialias) !== false, allLayers: !!s.get('magicAllLayers', MAGIC.allLayers),
    opacity: num(s.get('magicOpacity', MAGIC.opacity), 1, 100, MAGIC.opacity),
  };
}

class BackgroundEraser {
  wantsAll = true;
  constructor(paint) { this.paint = paint; this.st = null; }
  activate() { this.paint.toast('Background eraser: drag over the background; colours like the one under the centre cross become transparent.'); }
  deactivate() { if (this.st) this.up(); this.paint.toast(''); } // a stroke in progress ends; the hint is about this tool only
  down(p) {
    const paint = this.paint;
    if (this.st) this.up();
    if (p.alt) { paint.pickColor(p, p.right ? 'bg' : 'fg'); return; } // like Paint's eraser: colour 1 to protect, colour 2 as the swatch
    const t = paint.target(); if (!t) return;
    if (t.kind !== 'layer') { paint.toast(NOT_LAYER); return; }
    const l = t.target;
    if (l.lockAlpha) { paint.toast(ALPHA_LOCKED); return; }
    const o = bgOptions(paint), d = paint.doc, bs = { ...brushSettings(paint), opacity: 1, flow: 1 }, R = bs.size / 2;
    paint.beginStep('Background eraser');
    paint.coverDoc(l);
    const orig = new Originals(l);
    let sample = null;
    if (o.sampling === 'swatch') sample = paint.color('bg').slice(0, 3);
    else if (o.sampling === 'once') { sample = sampleAt(orig, p); if (!sample) paint.toast('Start the drag on the colour you want to erase.'); }
    this.st = {
      l, o, bs, orig, labs: new LabTiles(orig), sample, fg: o.protect ? paint.color('fg').slice(0, 3) : null, W: d.width, acc: new Uint8Array(d.width * d.height),
      s: new MaskStroke(paint, { x: 0, y: 0, w: d.width, h: d.height }, bs), last: pt(p), pending: null,
      minStep: Math.max(0.5, R / 4), maxStep: Math.max(1, R / 2), wrote: false,
    };
    this.dab(this.st.last, this.st.last);
  }
  // Small moves wait until the brush has gone a quarter of its radius; long ones are cut into half-radius steps, each with its
  // own sample (Continuous).
  move(p) {
    const st = this.st; if (!st) return;
    const L = st.last, q = pt(p), dist = Math.hypot(q.x - L.x, q.y - L.y);
    if (dist < st.minStep) { st.pending = q; return; }
    st.pending = null;
    const n = Math.max(1, Math.ceil(dist / st.maxStep));
    let a = L;
    for (let k = 1; k <= n; k++) { const b = k === n ? q : lerp(L, q, k / n); this.dab(a, b); a = b; }
  }
  up() {
    const st = this.st; if (!st) return;
    if (st.pending) this.dab(st.last, st.pending);
    st.s.end(); this.st = null;
    if (st.wrote) this.paint.endStep(); else this.paint.cancelStep(); // a stroke that erased nothing leaves no undo step
  }
  cancelDrag() { if (!this.st) return; this.st = null; this.paint.cancelStep(); }
  // The brush goes from a to b: new coverage, then the pixels under the brush between a and b are erased by their amounts.
  dab(a, b) {
    const st = this.st, paint = this.paint, r = st.s.add(b);
    st.last = b;
    const sample = st.o.sampling === 'continuous' ? sampleAt(st.orig, b) : st.sample;
    if (!r || !sample) return;
    const foot = segmentMask(r, a.x, a.y, b.x, b.y, Math.max(radiusAt(st.bs, a.pressure), radiusAt(st.bs, b.pressure)) + 1.5);
    const before = st.orig.read(r), out = paint.read(st.l, r), acc = takeRect(st.acc, st.W, r);
    const n = backgroundEraseStep(before.data, out.data, st.s.coverageIn(r), acc, foot, r.w, r.h, seedsIn(r, [a, b]),
      { sample, tolerance: st.o.tolerance, contiguous: st.o.contiguous, protect: st.fg, labs: st.labs.read(r) });
    if (!n) return;
    putRect(st.acc, st.W, r, acc);
    paint.write(st.l, out, r.x, r.y);
    st.wrote = true;
  }
  hover() { this.paint.view.redrawOverlay(); }
  // the brush outline, and a cross at its centre: the point whose colour is erased
  overlay(ctx, view) {
    const c = view.cursor; if (!c) return;
    const size = brushSettings(this.paint).size, d = size * view.zoom * view.dpr;
    drawBrushOutline(ctx, view, size, c);
    if (d < 6) return; // a small brush is shown as a cross already
    const X = view.sx(c.x), Y = view.sy(c.y), arm = Math.max(2 * view.dpr, Math.min(5 * view.dpr, d / 2 - 2 * view.dpr));
    const cross = () => { ctx.beginPath(); ctx.moveTo(X - arm, Y); ctx.lineTo(X + arm, Y); ctx.moveTo(X, Y - arm); ctx.lineTo(X, Y + arm); ctx.stroke(); };
    ctx.lineWidth = 3 * view.dpr; ctx.strokeStyle = 'rgba(255,255,255,.8)'; cross();
    ctx.lineWidth = view.dpr; ctx.strokeStyle = 'rgba(0,0,0,.85)'; cross();
  }
}

class MagicEraser {
  constructor(paint) { this.paint = paint; }
  activate() { this.paint.toast('Magic eraser: click a colour to make it and the colours like it transparent.'); }
  deactivate() { this.paint.toast(''); } // the hint is about this tool only
  async down(p) {
    const paint = this.paint, d = paint.doc;
    if (p.alt) { paint.pickColor(p, p.right ? 'bg' : 'fg'); return; }
    const X = Math.floor(p.x), Y = Math.floor(p.y);
    if (X < 0 || Y < 0 || X >= d.width || Y >= d.height) return;
    const sel = paint.selection;
    if (sel && sel.data[Y * d.width + X] === 0) { paint.toast('Click inside the selection to erase there.'); return; }
    const t = paint.target(); if (!t) return;
    if (t.kind !== 'layer') { paint.toast(NOT_LAYER); return; }
    const l = t.target;
    if (l.lockAlpha) { paint.toast(ALPHA_LOCKED); return; }
    const o = magicOptions(paint);
    // a click on a clear pixel would only wear the soft edge of what is already erased down further
    if (!o.allLayers && !paint.read(l, { x: X, y: Y, w: 1, h: 1 }).data[3]) { paint.toast('That part is already transparent.'); return; }
    const src = o.allLayers ? paint.composite() : l;
    const m = magicEraserMask(src, X, Y, { tolerance: o.tolerance, contiguous: o.contiguous, antialias: o.antialias, width: d.width, height: d.height,
      ox: o.allLayers ? 0 : l.x, oy: o.allLayers ? 0 : l.y, selection: sel });
    const b = maskBounds(m, 1), r = b && intersect(b, layerRect(l));
    const res = r ? eraseByMask(paint.read(l, r), m, r, o.opacity / 100) : null;
    if (!res?.changed) { paint.toast('That part is already transparent.'); return; }
    await paint.step('Magic eraser', () => paint.write(l, res.img, r.x, r.y));
  }
}

export default {
  id: 'retouch.erasers',
  name: 'Background and magic erasers',
  setup(paint) {
    paint.addTool({
      id: 'bg-eraser', name: 'Background eraser', icon: '⌦', cursor: 'crosshair', after: 'eraser', group: 'eraser',
      create: p => new BackgroundEraser(p),
      options: ui => [
        ...brushControls(ui, { opacity: false, flow: false }),
        ui.choice({ label: 'Sampling', key: 'bgSampling', default: BG.sampling, choices: [['continuous', 'Continuous'], ['once', 'Once'], ['swatch', 'Background swatch']] }),
        ui.choice({ label: 'Limits', key: 'bgLimits', default: BG.limits, choices: [['contiguous', 'Contiguous'], ['discontiguous', 'Discontiguous']] }),
        ui.number({ label: 'Tolerance', key: 'bgTolerance', default: BG.tolerance, min: 0, max: 100, unit: '%' }),
        ui.check({ label: 'Protect foreground colour', key: 'bgProtect', default: BG.protect, title: 'Colours close to colour 1 are never erased' }),
      ],
    });
    paint.addTool({
      id: 'magic-eraser', name: 'Magic eraser', icon: '⌧', cursor: 'crosshair', after: 'bg-eraser', group: 'eraser',
      create: p => new MagicEraser(p),
      options: ui => [
        ui.number({ label: 'Tolerance', key: 'magicTolerance', default: MAGIC.tolerance, min: 0, max: 100, unit: '%' }),
        ui.check({ label: 'Contiguous', key: 'magicContiguous', default: MAGIC.contiguous, title: 'Only pixels connected to the one clicked' }),
        ui.check({ label: 'Anti-alias', key: 'magicAntialias', default: MAGIC.antialias, title: 'Soft edges' }),
        ui.check({ label: 'Sample all layers', key: 'magicAllLayers', default: MAGIC.allLayers, title: 'Look at all visible layers' }),
        ui.number({ label: 'Opacity', key: 'magicOpacity', default: MAGIC.opacity, min: 1, max: 100, unit: '%' }),
      ],
    });
  },
};
