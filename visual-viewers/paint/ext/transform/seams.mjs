// Paint: content-aware scale, the engine (seam carving). Pure: no DOM, so it runs on the page, in seams-worker.mjs and in
// Node tests alike. Written from the papers, not from other programs' code:
//   S. Avidan, A. Shamir, "Seam carving for content-aware image resizing", SIGGRAPH 2007 (seams, enlarging by duplicating
//   the first n seams of the removal order, in steps of at most about half the size);
//   M. Rubinstein, A. Shamir, S. Avidan, "Improved seam carving for video retargeting", SIGGRAPH 2008 (forward energy: a
//   seam costs the new edges its removal creates, so straight lines and smooth areas break less).
//
// A seam is an 8-connected path of one pixel per row. Removing seams one after another gives the removal order: for every
// pixel, the number of the seam that takes it (KEPT for pixels that stay). Any width down to the last seam found is then one
// cheap gather (keep the pixels whose number is >= n), and enlarging duplicates the pixels of the first n seams. Heights are
// the same code on the picture turned on its side (transposed). Colour differences are taken on premultiplied RGBA, so
// transparent pixels count as one flat colour and the edge of a cut-out object is an edge. A "protect" level per pixel (from
// a selection or a saved channel, and optionally from skin tones) adds a large cost; cumulative costs are Float64, so a
// protected pixel (1e8) always outweighs any path through unprotected pixels and big sums keep their small differences.
//
// Pictures up to EXACT_MAX pixels are carved exactly (every seam is the cheapest one at full size). Bigger pictures are
// carved exactly on a reduced copy (about SMALL_MAX pixels) and each of its seams then becomes as many full-size seams,
// found by the same dynamic programming in a narrow corridor around the reduced seam (see orderLarge), so full-size seams
// stay true 8-connected seams that follow the picture's own detail and never jump between rows.
import { colorRange } from '../../layers/select.mjs?v=cd80cfc7';
import { alphaBounds, cropData } from '../../layers/util.mjs?v=f3f2b050';
import { resize } from '../../paint-geom.mjs?v=30277c2e';

export const KEPT = 0xFFFF;        // removal order value of pixels no seam takes
export const EXACT_MAX = 1e6;      // pixels: carved exactly at full size up to this (1 MP, 30 % narrower: about 1.5 s)
export const SMALL_MAX = 0.5e6;    // pixels: size of the reduced copy for bigger pictures
export const MAX_PIXELS = 25e6;    // the biggest picture (before or after) content-aware scale takes on
export const MAX_GROW = 3;         // at most three times as wide or tall

const friendly = m => Object.assign(new Error(m), { friendly: true });

/* ---------- protection levels ---------- */
// One byte per pixel: 0 nothing, 1..127 skin tones (soft), 128..255 protected (selection or saved channel). LUT: its cost.
export const LUT = new Float64Array(256);
for (let v = 1; v < 128; v++) LUT[v] = 1e6 * v / 127;
for (let v = 128; v < 256; v++) LUT[v] = 1e6 + (1e8 - 1e6) * (v - 127) / 128;
// protect: Uint8Array mask 0..255 (or null); skin: Uint8Array skin weights 0..255 (or null). Null when neither is given.
// Mask values below 13 (5 %: the faint tail of a feathered or colour-range selection) do not protect.
export function protectLevels(n, protect, skin) {
  if (!protect && !skin) return null;
  const out = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const q = protect ? protect[p] : 0, s = skin ? skin[p] >> 1 : 0;
    out[p] = q > 12 ? 128 + (q >> 1) : s;
  }
  return out;
}
// Skin-coloured pixels, 0..255: the soft skin rule of Select > Colour range > Skin tones (layers/select.mjs), so "skin"
// means the same thing everywhere in Paint (a hue band around orange in Lab, with chroma and lightness limits, smooth edges).
export const skinWeights = img => colorRange(img, { range: 'skin' });

/* ---------- pixels ---------- */
// Premultiplied RGBA packed in one Int32: r | g << 8 | b << 16 | a << 24 (the same on every machine).
export function packPremul(img) {
  const { width: W, height: H, data: d } = img, n = W * H, out = new Int32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const a = d[i + 3];
    if (a === 255) out[p] = d[i] | d[i + 1] << 8 | d[i + 2] << 16 | 255 << 24;
    else if (a) { const k = a / 255; out[p] = (d[i] * k + 0.5 | 0) | (d[i + 1] * k + 0.5 | 0) << 8 | (d[i + 2] * k + 0.5 | 0) << 16 | a << 24; }
  }
  return out;
}
// |a - b| summed over the four channels of two packed pixels (Math.abs: no branches that depend on the picture)
const diff = (a, b) => Math.abs((a & 255) - (b & 255)) + Math.abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.abs((a >>> 24) - (b >>> 24));
const mixPremul = (a, b) => ((a & 255) + (b & 255) + 1 >> 1) | ((a >> 8 & 255) + (b >> 8 & 255) + 1 >> 1) << 8 | ((a >> 16 & 255) + (b >> 16 & 255) + 1 >> 1) << 16 | ((a >>> 24) + (b >>> 24) + 1 >> 1) << 24;
const mix8 = (a, b) => a + b + 1 >> 1;
// two straight-alpha RGBA pixels as Uint32 words (this machine's byte order): colour weighted by alpha
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const mixRGBA = LE
  ? (p, q) => { const pa = p >>> 24, qa = q >>> 24, s = pa + qa; if (!s) return 0; const h = s >> 1; return ((((p & 255) * pa + (q & 255) * qa + h) / s | 0) | (((p >>> 8 & 255) * pa + (q >>> 8 & 255) * qa + h) / s | 0) << 8 | (((p >>> 16 & 255) * pa + (q >>> 16 & 255) * qa + h) / s | 0) << 16 | (s + 1 >> 1) << 24) >>> 0; }
  : (p, q) => { const pa = p & 255, qa = q & 255, s = pa + qa; if (!s) return 0; const h = s >> 1; return ((((p >>> 24) * pa + (q >>> 24) * qa + h) / s | 0) << 24 | (((p >>> 16 & 255) * pa + (q >>> 16 & 255) * qa + h) / s | 0) << 16 | (((p >>> 8 & 255) * pa + (q >>> 8 & 255) * qa + h) / s | 0) << 8 | (s + 1 >> 1)) >>> 0; };

/* ---------- exact seam carving ---------- */
// Removes the cheapest forward-energy seam, one call at a time; ord fills with the removal order. P: packed pixels, L:
// protection levels (or null), W x H. Rows keep their stride W; the live width w shrinks by one per seam.
// The three forward-energy terms of every live pixel are kept (CU: the new edge between its left and right neighbours;
// DL / DR: between the pixel above and its left / right neighbour) and only the few next to a removed pixel are made again.
export class Carver {
  constructor(P, L, W, H) {
    this.W = W; this.H = H; this.w = W; this.k = 0;
    const N = W * H;
    this.P = new Int32Array(P); this.Q = L ? new Uint8Array(L) : null;
    const X = this.X = new Uint16Array(N); // original column of each live pixel
    for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++) X[o++] = x;
    this.ord = new Uint16Array(N).fill(KEPT);
    this.CU = new Uint16Array(N); this.DL = new Uint16Array(N); this.DR = new Uint16Array(N);
    this.C = new Int8Array(N); this.m0 = new Float64Array(W); this.m1 = new Float64Array(W); this.path = new Int32Array(H);
    for (let y = 0; y < H; y++) this.terms(y, 0, W - 1);
  }
  // the cached terms of live pixels x0..x1 of row y
  terms(y, x0, x1) {
    const { W, P, CU, DL, DR } = this, w = this.w, b = y * W;
    for (let x = x0; x <= x1; x++) {
      const o = b + x, c = P[o], l = x > 0 ? P[o - 1] : c, r = x < w - 1 ? P[o + 1] : c;
      CU[o] = diff(l, r);
      if (y) { const u = P[o - W]; DL[o] = diff(u, l); DR[o] = diff(u, r); }
    }
  }
  step() {
    const { W, H, P, Q, C, path, CU, DL, DR } = this, w = this.w;
    if (w <= 1) return false;
    let mp = this.m0, mc = this.m1;
    for (let x = 0; x < w; x++) mp[x] = CU[x] + (Q ? LUT[Q[x]] : 0);
    for (let y = 1; y < H; y++) {
      const b = y * W;
      { // left edge (no pixel up-left of it)
        const cu = CU[b]; let best = mp[0] + cu, dir = 0; const v = mp[1] + cu + DR[b]; if (v < best) { best = v; dir = 1; }
        mc[0] = Q ? best + LUT[Q[b]] : best; C[b] = dir;
      }
      for (let x = 1; x < w - 1; x++) {
        const o = b + x, cu = CU[o];
        let best = mp[x] + cu, dir = 0, v = mp[x - 1] + cu + DL[o];
        if (v < best) { best = v; dir = -1; }
        v = mp[x + 1] + cu + DR[o];
        if (v < best) { best = v; dir = 1; }
        mc[x] = Q ? best + LUT[Q[o]] : best; C[o] = dir;
      }
      { // right edge
        const x = w - 1, o = b + x, cu = CU[o]; let best = mp[x] + cu, dir = 0; const v = mp[x - 1] + cu + DL[o]; if (v < best) { best = v; dir = -1; }
        mc[x] = Q ? best + LUT[Q[o]] : best; C[o] = dir;
      }
      const t = mp; mp = mc; mc = t;
    }
    let x = 0, best = mp[0];
    for (let i = 1; i < w; i++) if (mp[i] < best) { best = mp[i]; x = i; }
    for (let y = H - 1; y > 0; y--) { path[y] = x; x += C[y * W + x]; }
    path[0] = x;
    const k = this.k, X = this.X, ord = this.ord;
    for (let y = 0; y < H; y++) {
      const b = y * W, p = b + path[y], e = b + w;
      ord[b + X[p]] = k;
      if (p + 1 < e) { P.copyWithin(p, p + 1, e); X.copyWithin(p, p + 1, e); CU.copyWithin(p, p + 1, e); DL.copyWithin(p, p + 1, e); DR.copyWithin(p, p + 1, e); if (Q) Q.copyWithin(p, p + 1, e); }
    }
    this.w = w - 1; this.k = k + 1;
    for (let y = 0; y < H; y++) { // the terms next to the removed pixels (this row's and the row above's)
      const s = path[y], t = y ? path[y - 1] : s;
      this.terms(y, Math.max(0, Math.min(s, t) - 1), Math.min(w - 2, Math.max(s, t) + 1));
    }
    return true;
  }
}

/* ---------- big pictures: a reduced copy guides full-size seams ---------- */
// Area average of packed premultiplied pixels (W x H -> w x h).
export function downPacked(P, W, H, w, h) {
  const tmp = new Float32Array(w * H * 4), sx = W / w, sy = H / h, out = new Int32Array(w * h);
  for (let y = 0; y < H; y++) {
    const ro = y * W;
    for (let X = 0; X < w; X++) {
      const a = X * sx, b = (X + 1) * sx, i0 = Math.floor(a), i1 = Math.min(W - 1, Math.ceil(b) - 1);
      let r = 0, g = 0, bl = 0, al = 0, ws = 0;
      for (let i = i0; i <= i1; i++) { const wt = Math.min(b, i + 1) - Math.max(a, i), v = P[ro + i]; r += (v & 255) * wt; g += (v >> 8 & 255) * wt; bl += (v >> 16 & 255) * wt; al += (v >>> 24) * wt; ws += wt; }
      const o = (y * w + X) * 4; tmp[o] = r / ws; tmp[o + 1] = g / ws; tmp[o + 2] = bl / ws; tmp[o + 3] = al / ws;
    }
  }
  for (let Y = 0; Y < h; Y++) {
    const a = Y * sy, b = (Y + 1) * sy, j0 = Math.floor(a), j1 = Math.min(H - 1, Math.ceil(b) - 1);
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, bl = 0, al = 0, ws = 0;
      for (let j = j0; j <= j1; j++) { const wt = Math.min(b, j + 1) - Math.max(a, j), o = (j * w + x) * 4; r += tmp[o] * wt; g += tmp[o + 1] * wt; bl += tmp[o + 2] * wt; al += tmp[o + 3] * wt; ws += wt; }
      out[Y * w + x] = (r / ws + 0.5 | 0) | (g / ws + 0.5 | 0) << 8 | (bl / ws + 0.5 | 0) << 16 | (al / ws + 0.5 | 0) << 24;
    }
  }
  return out;
}
// Maximum of the bytes each reduced pixel covers (a pixel touching a protected one is protected).
export function downMax(L, W, H, w, h) {
  const out = new Uint8Array(w * h);
  for (let Y = 0; Y < h; Y++) {
    const j0 = Math.floor(Y * H / h), j1 = Math.max(j0 + 1, Math.ceil((Y + 1) * H / h));
    for (let j = j0; j < j1 && j < H; j++) {
      const ro = j * W, oo = Y * w;
      for (let X = 0; X < w; X++) {
        const i0 = Math.floor(X * W / w), i1 = Math.max(i0 + 1, Math.ceil((X + 1) * W / w));
        let m = out[oo + X];
        for (let i = i0; i < i1 && i < W; i++) if (L[ro + i] > m) m = L[ro + i];
        out[oo + X] = m;
      }
    }
  }
  return out;
}
// Carves cnt seams inside a corridor of the full-size picture: per row the live pixels L[y] .. L[y] + C0 - 1 around the
// guide (the reduced seam, in live coordinates). L moves at most one pixel per row, so every seam found is 8-connected in
// the live picture; the pixels just outside the corridor give the forward-energy terms at its edges. X (original column of
// each live pixel, stride W, live width cw) is updated: the corridor loses cnt pixels per row and the rest of the row moves.
function carveCorridor(src, lv, W, H, X, cw, ord, base, cnt, guide) {
  const m = Math.max(2, cnt), C0 = Math.min(cw, cnt + 2 * m), hi = cw - C0, L = new Int32Array(H);
  for (let y = 0; y < H; y++) L[y] = Math.round(guide[y] - cnt / 2) - m;
  for (let y = 1; y < H; y++) { const a = L[y - 1]; if (L[y] < a - 1) L[y] = a - 1; else if (L[y] > a + 1) L[y] = a + 1; }
  for (let y = H - 2; y >= 0; y--) { const a = L[y + 1]; if (L[y] < a - 1) L[y] = a - 1; else if (L[y] > a + 1) L[y] = a + 1; }
  for (let y = 0; y < H; y++) L[y] = L[y] < 0 ? 0 : L[y] > hi ? hi : L[y];
  const cP = new Int32Array(C0 * H), cQ = lv ? new Uint8Array(C0 * H) : null, cX = new Uint16Array(C0 * H), lo = new Int32Array(H), ro = new Int32Array(H);
  for (let y = 0; y < H; y++) {
    const b = y * W, s = b + L[y], cb = y * C0;
    for (let i = 0; i < C0; i++) { const xo = X[s + i]; cX[cb + i] = xo; cP[cb + i] = src[b + xo]; if (cQ) cQ[cb + i] = lv[b + xo]; }
    if (L[y] > 0) lo[y] = src[b + X[s - 1]];
    if (L[y] + C0 < cw) ro[y] = src[b + X[s + C0]];
  }
  const Cd = new Int8Array(C0 * H), path = new Int32Array(H);
  let mp = new Float64Array(C0), mc = new Float64Array(C0);
  for (let t = 0; t < cnt; t++) {
    const n = C0 - t;
    {
      const atL = L[0] === 0, atR = L[0] + C0 >= cw;
      for (let i = 0; i < n; i++) { const c = cP[i], l = i > 0 ? cP[i - 1] : atL ? c : lo[0], r = i < n - 1 ? cP[i + 1] : atR ? c : ro[0]; mp[i] = diff(l, r) + (cQ ? LUT[cQ[i]] : 0); }
    }
    for (let y = 1; y < H; y++) {
      const cb = y * C0, pb = cb - C0, d = L[y] - L[y - 1], atL = L[y] === 0, atR = L[y] + C0 >= cw;
      for (let i = 0; i < n; i++) {
        const c = cP[cb + i], l = i > 0 ? cP[cb + i - 1] : atL ? c : lo[y], r = i < n - 1 ? cP[cb + i + 1] : atR ? c : ro[y];
        const j = i + d, u = j < 0 ? lo[y - 1] : j >= n ? ro[y - 1] : cP[pb + j], cu = diff(l, r); // j: the pixel above, in row y - 1's corridor
        let best = Infinity, dir = 0;
        if (j >= 0 && j < n) best = mp[j] + cu;
        if (j >= 1 && j <= n) { const v = mp[j - 1] + cu + diff(u, l); if (v < best) { best = v; dir = -1; } }
        if (j >= -1 && j < n - 1) { const v = mp[j + 1] + cu + diff(u, r); if (v < best) { best = v; dir = 1; } }
        mc[i] = cQ ? best + LUT[cQ[cb + i]] : best; Cd[cb + i] = dir;
      }
      const tmp = mp; mp = mc; mc = tmp;
    }
    let x = 0, bv = mp[0];
    for (let i = 1; i < n; i++) if (mp[i] < bv) { bv = mp[i]; x = i; }
    for (let y = H - 1; y > 0; y--) { path[y] = x; x += L[y] - L[y - 1] + Cd[y * C0 + x]; }
    path[0] = x;
    for (let y = 0; y < H; y++) {
      const cb = y * C0, p = cb + path[y], e = cb + n;
      ord[y * W + cX[p]] = base + t;
      if (p + 1 < e) { cP.copyWithin(p, p + 1, e); cX.copyWithin(p, p + 1, e); if (cQ) cQ.copyWithin(p, p + 1, e); }
    }
  }
  for (let y = 0; y < H; y++) {
    const b = y * W, s = b + L[y];
    if (L[y] + C0 < cw) X.copyWithin(s + C0 - cnt, s + C0, b + cw);
    X.set(cX.subarray(y * C0, y * C0 + C0 - cnt), s);
  }
}
// Removal order of n seams of a big picture: exact seams on a reduced copy; each reduced seam (about W / w pixels wide at
// full size) becomes that many full-size seams, carved in a corridor around it (carveCorridor). The guide is placed exactly
// where the reduced seam's own pixels are now (looked up in X at one full row per reduced row) and runs straight between.
export function* orderLarge(P, L, W, H, n, { smallMax = SMALL_MAX } = {}) {
  const k = Math.min(1, Math.sqrt(smallMax / (W * H)));
  const w = Math.max(3, Math.min(W, Math.round(W * k))), h = Math.max(1, Math.min(H, Math.round(H * k))), sx = W / w;
  const sP = downPacked(P, W, H, w, h), sL = L ? downMax(L, W, H, w, h) : null;
  const ns = Math.min(w - 1, Math.ceil(n / sx) + 1), small = new Carver(sP, sL, w, h);
  for (let i = 0; i < ns; i++) { small.step(); if ((i & 3) === 3) yield 0.45 * (i + 1) / ns; }
  const paths = new Uint16Array(ns * h);
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) { const s = small.ord[r * w + x]; if (s < ns) paths[s * h + r] = x; }
  const X = new Uint16Array(W * H), ord = new Uint16Array(W * H).fill(KEPT), guide = new Float64Array(H);
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++) X[o++] = x;
  let cw = W, done = 0;
  for (let s = 0; s < ns && done < n; s++) {
    const cnt = Math.min(n, Math.round((s + 1) * sx)) - done;
    if (cnt <= 0) continue;
    let py = -1, pg = 0;
    for (let r = 0; r < h; r++) {
      const y = Math.min(H - 1, Math.max(0, Math.round((r + 0.5) * H / h - 0.5))), g = (paths[s * h + r] + 0.5) * sx, b = y * W;
      let a = 0, z = cw; while (a < z) { const mid = a + z >> 1; if (X[b + mid] < g) a = mid + 1; else z = mid; }
      if (py < 0) for (let yy = 0; yy <= y; yy++) guide[yy] = a;
      else for (let yy = py + 1; yy <= y; yy++) guide[yy] = pg + (a - pg) * (yy - py) / (y - py);
      py = y; pg = a;
    }
    for (let yy = py + 1; yy < H; yy++) guide[yy] = pg;
    carveCorridor(P, L, W, H, X, cw, ord, done, cnt, guide);
    done += cnt; cw -= cnt;
    if ((s & 3) === 3) yield 0.45 + 0.55 * done / n;
  }
  if (done < n) carveCorridor(P, L, W, H, X, cw, ord, done, n - done, guide.fill(cw / 2)); // (shrinking to a few pixels: the rest of the row)
  return ord;
}
// The removal order of the n cheapest seams (exact up to EXACT_MAX pixels, guided by a reduced copy above). Generator:
// yields progress 0..1 now and then, returns Uint16Array(W * H).
export function* orderSeams(P, L, W, H, n, { exactMax = EXACT_MAX, smallMax = SMALL_MAX } = {}) {
  n = Math.max(0, Math.min(W - 1, n | 0));
  if (!n) return new Uint16Array(W * H).fill(KEPT);
  if (W * H > exactMax && W >= 8) return yield* orderLarge(P, L, W, H, n, { smallMax });
  const c = new Carver(P, L, W, H), every = Math.max(1, Math.round(2e6 / (W * H)));
  for (let i = 0; i < n; i++) { c.step(); if (i % every === every - 1) yield (i + 1) / n; }
  return c.ord;
}

/* ---------- gathers ---------- */
// Keeps the pixels whose removal number is >= n (each row loses exactly n). src: one element per pixel (any typed array).
export function shrinkRows(src, W, H, ord, n) {
  const w = W - n, out = new src.constructor(w * H);
  for (let y = 0; y < H; y++) { let o = y * w; const b = y * W, e = b + W; for (let p = b; p < e; p++) if (ord[p] >= n) out[o++] = src[p]; }
  return out;
}
// Duplicates the pixels of the first n seams: each gets a new neighbour on its right, mix(itself, its right neighbour).
export function growRows(src, W, H, ord, n, mix) {
  const w = W + n, out = new src.constructor(w * H);
  for (let y = 0; y < H; y++) {
    let o = y * w; const b = y * W;
    for (let x = 0; x < W; x++) { const v = src[b + x]; out[o++] = v; if (ord[b + x] < n) out[o++] = x + 1 < W ? mix(v, src[b + x + 1]) : v; }
  }
  return out;
}
// The picture turned on its side (rows become columns), in 64 x 64 blocks.
export function transpose(src, W, H) {
  const out = new src.constructor(W * H);
  for (let y0 = 0; y0 < H; y0 += 64) for (let x0 = 0; x0 < W; x0 += 64) {
    const y1 = Math.min(H, y0 + 64), x1 = Math.min(W, x0 + 64);
    for (let y = y0; y < y1; y++) { const b = y * W; for (let x = x0; x < x1; x++) out[x * H + y] = src[b + x]; }
  }
  return out;
}

/* ---------- plans: the passes that take a W x H picture to tw x th ---------- */
// Widths first, then heights; enlarging in steps of at most half the size. Each step: { axis, w, h (its picture, turned on
// its side for heights), n, grow }.
export function planSteps(W, H, tw, th) {
  const steps = [];
  for (let w = W; w !== tw;) { const grow = tw > w, n = grow ? Math.min(tw - w, Math.max(1, w >> 1)) : w - tw; steps.push({ axis: 'x', w, h: H, n, grow }); w += grow ? n : -n; }
  for (let hh = H; hh !== th;) { const grow = th > hh, n = grow ? Math.min(th - hh, Math.max(1, hh >> 1)) : hh - th; steps.push({ axis: 'y', w: hh, h: tw, n, grow }); hh += grow ? n : -n; }
  return steps;
}
// A size in whole pixels (at least 1); fallback when it is not a number.
const side = (v, fallback) => Number.isFinite(+v) && v !== null && v !== '' ? Math.max(1, Math.round(+v)) : fallback;
// Runs a progress generator and maps its 0..1 to a .. a + b.
function* within(gen, a, b) { let r = gen.next(); while (!r.done) { yield a + b * r.value; r = gen.next(); } return r.value; }
// The plan for one picture: { W, H, outW, outH, passes: [{ axis, w, h, n, grow, order }] }. img: straight RGBA; protect:
// Uint8Array mask (0..255) or null; skin: protect skin tones. Generator (progress), returns the plan.
export function* planGen(img, { protect = null, skin = false, width, height, exactMax, smallMax } = {}) {
  const W = img.width, H = img.height, tw = side(width, W), th = side(height, H);
  const steps = planSteps(W, H, tw, th);
  if (!steps.length) return { W, H, outW: W, outH: H, passes: [] };
  let P = packPremul(img), Lv = protectLevels(W * H, protect, skin ? skinWeights(img) : null);
  const cost = s => s.n * Math.min(s.w * s.h, (exactMax || EXACT_MAX) * 2) + s.w * s.h / 4, total = steps.reduce((a, s) => a + cost(s), 0);
  let done = 0, w = W, h = H, turned = false;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.axis === 'y' && !turned) { P = transpose(P, w, h); if (Lv) Lv = transpose(Lv, w, h); [w, h] = [h, w]; turned = true; }
    s.order = yield* within(orderSeams(P, Lv, w, h, s.n, { exactMax, smallMax }), done / total, cost(s) / total);
    if (i < steps.length - 1) {
      P = s.grow ? growRows(P, w, h, s.order, s.n, mixPremul) : shrinkRows(P, w, h, s.order, s.n);
      if (Lv) Lv = s.grow ? growRows(Lv, w, h, s.order, s.n, mix8) : shrinkRows(Lv, w, h, s.order, s.n);
    }
    w += s.grow ? s.n : -s.n; done += cost(s);
    yield done / total;
  }
  return { W, H, outW: tw, outH: th, passes: steps };
}
// Applies a plan to a picture of the plan's size: straight RGBA ({ width, height, data }) or one byte per pixel ({ width,
// height, data: Uint8Array, channels: 1 }, masks). Returns a new picture of the plan's output size, of the same kind.
export function applyPlan(plan, img) {
  const one = img.channels === 1, W = img.width, H = img.height, d = img.data;
  if (W !== plan.W || H !== plan.H) throw friendly('The picture changed size while it was being worked on. Try again.');
  let a = one ? new Uint8Array(d.buffer, d.byteOffset, W * H) : d.byteOffset % 4 ? new Uint32Array(new Uint8ClampedArray(d).buffer) : new Uint32Array(d.buffer, d.byteOffset, W * H);
  if (!plan.passes.length) a = a.slice();
  let w = W, h = H, turned = false;
  for (const s of plan.passes) {
    if (s.axis === 'y' && !turned) { a = transpose(a, w, h); [w, h] = [h, w]; turned = true; }
    a = s.grow ? growRows(a, w, h, s.order, s.n, one ? mix8 : mixRGBA) : shrinkRows(a, w, h, s.order, s.n);
    w += s.grow ? s.n : -s.n;
  }
  if (turned) { a = transpose(a, w, h); [w, h] = [h, w]; }
  return one ? { width: w, height: h, data: a, channels: 1 } : { width: w, height: h, data: new Uint8ClampedArray(a.buffer, a.byteOffset, w * h * 4) };
}
// Plain resize to the final size (the part of the change that is not content-aware: Amount below 100 %).
export function finish(img, fw, fh, filter = 'bicubic') {
  if (img.width === fw && img.height === fh) return img;
  if (img.channels !== 1) return resize(img, fw, fh, { filter });
  const n = img.width * img.height, rgba = { width: img.width, height: img.height, data: new Uint8ClampedArray(n * 4) };
  for (let p = 0; p < n; p++) rgba.data[p * 4 + 3] = img.data[p];
  const out = resize(rgba, fw, fh, { filter }), m = new Uint8Array(fw * fh);
  for (let p = 0; p < m.length; p++) m[p] = out.data[p * 4 + 3];
  return { width: fw, height: fh, data: m, channels: 1 };
}
// The content-aware part of a change from W x H to fw x fh with amount 0..1: the rest is plain resizing.
export const contentSize = (W, H, fw, fh, amount) => ({ width: Math.max(1, Math.round(W + (fw - W) * amount)), height: Math.max(1, Math.round(H + (fh - H) * amount)) });

/* ---------- the live preview: a small copy, its removal orders kept between calls ---------- */
// The first pass of each direction comes from a carver that is kept and only carves on when more seams are needed (so
// dragging the width is a gather); heights get one carver per width. Later passes (enlarging past 150 %) are made fresh.
let pv = null;
function* need(c, n) { let i = 0; while (c.k < n && c.step()) if ((++i & 15) === 0) yield 0; return c.ord; }
function* previewGen(m) {
  const W = m.width, H = m.height;
  if (!pv || pv.key !== m.key || pv.W !== W || pv.H !== H) {
    const img = { width: W, height: H, data: new Uint8ClampedArray(u8c(m.data)) }, protect = m.protect ? u8(m.protect) : null;
    pv = { key: m.key, W, H, img, P: packPremul(img), L: protectLevels(W * H, protect, m.skin ? skinWeights(img) : null), cx: null, ys: new Map() };
  }
  const tw = side(m.tw, W), th = side(m.th, H), steps = planSteps(W, H, tw, th);
  const xs = steps.filter(s => s.axis === 'x'), ys = steps.filter(s => s.axis === 'y'), gather = (A, s, w, h, mix) => s.grow ? growRows(A, w, h, s.order, s.n, mix) : shrinkRows(A, w, h, s.order, s.n);
  let P = pv.P, L = pv.L, w = W, h = H;
  for (let i = 0; i < xs.length; i++) {
    const s = xs[i];
    if (i === 0) { pv.cx ||= new Carver(P, L, w, h); s.order = yield* need(pv.cx, s.n); } else s.order = yield* orderSeams(P, L, w, h, s.n);
    if (i < xs.length - 1 || (ys.length && !pv.ys.has(tw))) { P = gather(P, s, w, h, mixPremul); if (L) L = gather(L, s, w, h, mix8); }
    w += s.grow ? s.n : -s.n;
  }
  if (ys.length) {
    let y = pv.ys.get(tw);
    if (!y) { if (pv.ys.size > 6) pv.ys.clear(); const Pt = transpose(P, w, h), Lt = L && transpose(L, w, h); y = { P: Pt, L: Lt, c: new Carver(Pt, Lt, h, w) }; pv.ys.set(tw, y); }
    P = y.P; L = y.L; [w, h] = [h, w];
    for (let i = 0; i < ys.length; i++) {
      const s = ys[i];
      if (i === 0) s.order = yield* need(y.c, s.n); else s.order = yield* orderSeams(P, L, w, h, s.n);
      if (i < ys.length - 1) { P = gather(P, s, w, h, mixPremul); if (L) L = gather(L, s, w, h, mix8); }
      w += s.grow ? s.n : -s.n;
    }
  }
  const plan = { W, H, outW: tw, outH: th, passes: steps };
  return finish(applyPlan(plan, pv.img), side(m.fw, tw), side(m.fh, th), m.filter);
}

/* ---------- jobs (the worker's messages; the page runs the same code when no worker can start) ---------- */
const u8c = v => v instanceof Uint8ClampedArray ? v : v instanceof ArrayBuffer ? new Uint8ClampedArray(v) : new Uint8ClampedArray(v.buffer, v.byteOffset, v.byteLength);
const u8 = v => v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const own = a => a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a : a.slice(); // a buffer that can be transferred whole
// m.op: 'plan' { width, height, data (RGBA), protect, skin, tw, th } -> { plan }
//       'apply' { plan, width, height, data, channels (4 | 1), fw, fh, filter, trim } -> { width, height, data, x, y }
//       'preview' { key, width, height, data, protect, skin, tw, th, fw, fh, filter } -> { width, height, data }
// Generator: yields progress 0..1, returns { result, transfer }.
export function* runJob(m) {
  if (m.op === 'plan') {
    if (!(m.width >= 1 && m.height >= 1) || m.width * m.height > MAX_PIXELS * 1.01) throw friendly('This picture is too big for content-aware scale.');
    const img = { width: m.width, height: m.height, data: u8c(m.data) };
    const plan = yield* planGen(img, { protect: m.protect ? u8(m.protect) : null, skin: !!m.skin, width: m.tw, height: m.th, exactMax: m.exactMax, smallMax: m.smallMax });
    return { result: { plan }, transfer: plan.passes.map(s => s.order.buffer) };
  }
  if (m.op === 'apply') {
    const one = m.channels === 1, img = { width: m.width, height: m.height, data: one ? u8(m.data) : u8c(m.data), channels: one ? 1 : 4 };
    let out = finish(applyPlan(m.plan, img), m.fw ?? m.plan.outW, m.fh ?? m.plan.outH, m.filter);
    let x = 0, y = 0;
    if (m.trim && !one) { // a layer smaller than the canvas stays as small as its pixels
      const b = alphaBounds(out.data, out.width, out.height);
      if (!b) return { result: { width: 1, height: 1, x: 0, y: 0, empty: true, data: new Uint8ClampedArray(4).buffer }, transfer: [] };
      if (b.width !== out.width || b.height !== out.height) { out = { width: b.width, height: b.height, data: cropData(out.data, out.width, b) }; x = b.x; y = b.y; }
    }
    const data = own(out.data);
    yield 1;
    return { result: { width: out.width, height: out.height, x, y, data: data.buffer }, transfer: [data.buffer] };
  }
  if (m.op === 'preview') {
    const out = yield* previewGen(m), data = own(out.data);
    return { result: { width: out.width, height: out.height, data: data.buffer }, transfer: [data.buffer] };
  }
  throw friendly('Content-aware scale cannot do that.');
}
// Runs a job generator at once (in the worker); onProgress gets 0..1.
export function runSync(gen, onProgress) {
  let r = gen.next();
  while (!r.done) { onProgress?.(r.value); r = gen.next(); }
  return r.value;
}
// Runs a job generator on the page in slices of about 30 ms, so the page stays usable; signal: an AbortSignal.
export async function runAsync(gen, { signal = null, onProgress = null } = {}) {
  const stop = () => { if (signal?.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' }); };
  stop();
  let r = gen.next(), t = Date.now();
  while (!r.done) {
    onProgress?.(r.value);
    if (Date.now() - t > 30) { await new Promise(res => setTimeout(res, 0)); t = Date.now(); stop(); }
    r = gen.next();
  }
  stop();
  return r.value;
}
