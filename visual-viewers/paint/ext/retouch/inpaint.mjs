// Content-aware fill: example-based image completion as in Wexler, Shechtman and Irani, "Space-time video completion"
// (CVPR 2004). Over an image pyramid, coarse to fine, every patch that touches the hole is matched to its most similar
// patch of the picture around it (one direction: hole -> picture), and each hole pixel becomes the vote of the matched
// patches covering it, weighted by how well they matched; matching and voting repeat (expectation-maximization). The vote
// seeks the mode of the votes (mean shift, as in the PAMI 2007 version of that paper) rather than their plain mean, so
// texture stays crisp. Known pixels never change.
// Nearest-neighbour search, deterministic:
// - each patch is described by its low-frequency 2D DCT coefficients (Ahmed, Natarajan and Rao 1974) in an orthonormal
//   opponent colour space, reduced further by principal component analysis;
// - those vectors go into a k-d tree (Friedman, Bentley and Finkel 1977), searched cell by cell in order of distance with
//   the (1 + eps) approximate stop of Arya, Mount, Netanyahu, Silverman and Wu (1998); the best few are then compared on
//   the whole patches;
// - on the finer levels each patch also tries every position of a small window around its own match from the coarser
//   level (or from its previous iteration): a plain local search.
// Deliberately not used: PatchMatch-style propagation (a patch trying its neighbours' offsets) and random search (random
// candidates in a shrinking window), because that method (Barnes et al. 2009) is claimed by Adobe's US 8,285,055 B1,
// in force until 2031. Everything used here is older published work (1974-2007). Nothing is random: the same picture and
// hole always give the same fill.
// Colour adaptation (option adapt): instead of the voted colours, each hole pixel takes the pixel its own patch was matched
// to, and the fill is rebuilt from the gradients of those pixels with the picture around the hole (its part inside the
// sampling area) as the edge (Poisson image editing, Pérez, Gangnet and Blake 2003; gradient-domain compositing as in
// Agarwala et al. 2004): crisp texture, and where pieces from differently lit places meet, brightness and colour change
// smoothly instead of in a step.
// Also: an alpha channel (premultiplied colour) when the picture has transparency, progress and cancelling.
// Pure: no DOM; runs in a worker (inpaint-worker.mjs) or on the page.
import { membrane } from './poisson.mjs?v=1d094d52';
import { distanceToZero } from '../../fx/core.mjs?v=7a922d3f';

const MAXSQ = 255 * 255;   // the largest squared difference of one channel
const MAXPTS = 250000;     // the most source patches one k-d tree holds (bigger areas: every 2nd or 3rd position)
const WINDOW = 2;          // the local search tries the positions within 2 pixels of a patch's own match
const CANDIDATES = 4, EPS = 1, LEAVES = 24; // k-d tree: 4 nearest, (1 + eps) stop with eps = 1, at most 24 leaves
const BANDWIDTH = 12;      // mean-shift vote: votes within about 12 levels of the best one count
const CHUNK = 32768;       // target patches described at a time (memory)

/* ---------------- pyramid ---------------- */
// A level: w x h pixels of C channels (floats; premultiplied colour when C = 4), hole (1 = to fill), usable (1 = may be
// copied from: known and inside the sampling area).
const makeLevel = (w, h, C) => ({ w, h, C, img: new Float32Array(w * h * C), hole: new Uint8Array(w * h), usable: new Uint8Array(w * h) });

// Half size: each coarse pixel stands for a 2 x 2 block and averages the known pixels under the binomial kernel 1 3 3 1.
// It is a hole only if its whole block is; it may be copied from if most of what it averages may be.
function halve(L) {
  const { w, h, C, img, hole, usable } = L, nw = w >> 1, nh = h >> 1, R = makeLevel(nw, nh, C), acc = new Float64Array(C), K = [1, 3, 3, 1];
  for (let Y = 0; Y < nh; Y++) for (let X = 0; X < nw; X++) {
    const Q = Y * nw + X, b = 2 * Y * w + 2 * X;
    if (hole[b] && hole[b + 1] && hole[b + w] && hole[b + w + 1]) { R.hole[Q] = 1; continue; }
    let wk = 0, wu = 0; acc.fill(0);
    for (let a = 0; a < 4; a++) {
      const y = 2 * Y - 1 + a; if (y < 0 || y >= h) continue;
      for (let c = 0; c < 4; c++) {
        const x = 2 * X - 1 + c; if (x < 0 || x >= w) continue;
        const q = y * w + x; if (hole[q]) continue;
        const k = K[a] * K[c]; wk += k; if (usable[q]) wu += k;
        for (let ch = 0; ch < C; ch++) acc[ch] += k * img[q * C + ch];
      }
    }
    for (let ch = 0; ch < C; ch++) R.img[Q * C + ch] = acc[ch] / wk;
    R.usable[Q] = 2 * wu >= wk ? 1 : 0;
  }
  return R;
}

// Counts of a 0/1 mask over the (2p+1)^2 window around every pixel (clipped at the edges).
function boxCount(m, w, h, p) {
  const row = new Int32Array(w * h), out = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w; let s = 0;
    for (let x = 0; x < Math.min(w, p); x++) s += m[r + x];
    for (let x = 0; x < w; x++) { if (x + p < w) s += m[r + x + p]; if (x - p - 1 >= 0) s -= m[r + x - p - 1]; row[r + x] = s; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y < Math.min(h, p); y++) s += row[y * w + x];
    for (let y = 0; y < h; y++) { if (y + p < h) s += row[(y + p) * w + x]; if (y - p - 1 >= 0) s -= row[(y - p - 1) * w + x]; out[y * w + x] = s; }
  }
  return out;
}

// What one level needs: the target patches (centres whose patch touches the hole and lies inside the picture, in raster
// order) and the source patches (centres whose whole patch may be copied from). When there are hardly any of those,
// patches whose centre may be copied from are used instead (partial: their unusable pixels count as the largest
// difference).
function prepLevel(L, p) {
  const { w, h } = L, N2 = (2 * p + 1) ** 2, hc = boxCount(L.hole, w, h, p), uc = boxCount(L.usable, w, h, p);
  let nn = 0, ns = 0, nu = 0;
  for (let y = p; y < h - p; y++) for (let x = p; x < w - p; x++) { const q = y * w + x; if (hc[q]) nn++; if (uc[q] === N2) ns++; if (L.usable[q]) nu++; }
  const partial = ns < 8, near = new Int32Array(nn), src = new Int32Array(partial ? nu : ns), nearIdx = new Int32Array(w * h).fill(-1), valid = new Uint8Array(w * h);
  let i = 0, j = 0;
  for (let y = p; y < h - p; y++) for (let x = p; x < w - p; x++) {
    const q = y * w + x;
    if (hc[q]) { nearIdx[q] = i; near[i++] = q; }
    if (partial ? L.usable[q] : uc[q] === N2) { valid[q] = 1; src[j++] = q; }
  }
  return { near, src, valid, nearIdx, partial };
}
// How far the deepest hole pixel is from the nearest known pixel.
function holeDepth(L) { const d = distanceToZero(L.hole, L.w, L.h); let m = 0; for (let q = 0; q < d.length; q++) if (d[q] > m) m = d[q]; return m; }

/* ---------------- patch descriptors: truncated 2D DCT, then PCA ---------------- */
const UCH = [4, 2, 2, 2];  // DCT functions per axis kept for the opponent channels: brightness, red-green, yellow-blue, alpha
function dctBasis(n, u) {
  const B = new Float64Array(u * n);
  for (let k = 0; k < u; k++) { const c = Math.sqrt((k ? 2 : 1) / n); for (let i = 0; i < n; i++) B[k * n + i] = c * Math.cos(Math.PI * (2 * i + 1) * k / (2 * n)); }
  return B;
}
const descSize = C => UCH.slice(0, C === 4 ? 4 : 3).reduce((a, u) => a + u * u, 0);

// Descriptors of the patches centred on the grid x = x0 + i*step (i < nx), y = y0 + j*step (j < ny) whose pick[] entry is
// in lo..hi-1, written to out at row pick[centre] - lo. Separable: a pass along rows, then along columns, a strip of rows
// at a time, with the inner loops along the grid's columns.
function describe(img, w, C, p, x0, y0, nx, ny, step, pick, lo, hi, out, abort = null) {
  const n = 2 * p + 1, nch = C === 4 ? 4 : 3, D = descSize(C), U = UCH.slice(0, nch);
  const R = U.reduce((a, u) => a + u, 0), xw = (nx - 1) * step + n, xa = x0 - p;
  const bases = U.map(u => dctBasis(n, u)), rowB = new Float64Array(R * n), chOf = new Int32Array(R);
  { let f = 0; U.forEach((u, ch) => { for (let k = 0; k < u; k++, f++) { rowB.set(bases[ch].subarray(k * n, k * n + n), f * n); chOf[f] = ch; } }); }
  const S = Math.max(1, Math.min(ny, Math.ceil(48 / step))), rowsMax = (S - 1) * step + n;
  const opp = new Float64Array(nch * xw), rb = new Float64Array(R * rowsMax * nx), tmp = new Float64Array(nx), res = new Float64Array(D * nx);
  const want = id => id >= lo && id < hi;
  for (let j0 = 0; j0 < ny; j0 += S) {
    abort?.();
    const j1 = Math.min(ny, j0 + S), ya = y0 + j0 * step - p, rows = (j1 - 1 - j0) * step + n;
    let any = false;
    for (let j = j0; j < j1 && !any; j++) { const rc = (y0 + j * step) * w + x0; for (let i = 0; i < nx; i++) if (want(pick[rc + i * step])) { any = true; break; } }
    if (!any) continue;
    // along rows: rb[f][r][i] = sum over k of rowB[f][k] * channel(ya + r, xa + i*step + k)
    for (let r = 0; r < rows; r++) {
      const base = ((ya + r) * w + xa) * C;
      for (let k = 0; k < xw; k++) {
        const o = base + k * C, cr = img[o], cg = img[o + 1], cb = img[o + 2];
        opp[k] = (cr + cg + cb) * 0.5773502691896258; opp[xw + k] = (cr - cg) * 0.7071067811865476; opp[2 * xw + k] = (cr + cg - 2 * cb) * 0.4082482904638631;
        if (nch === 4) opp[3 * xw + k] = img[o + 3];
      }
      for (let f = 0; f < R; f++) {
        const fb = f * n, ob = chOf[f] * xw, ro = (f * rowsMax + r) * nx;
        for (let i = 0; i < nx; i++) { const k0 = ob + i * step; let s = 0; for (let k = 0; k < n; k++) s += rowB[fb + k] * opp[k0 + k]; rb[ro + i] = s; }
      }
    }
    // along columns, then out to the picked patches
    for (let j = j0; j < j1; j++) {
      const r0 = (j - j0) * step, rc = (y0 + j * step) * w + x0;
      let d = 0, f0 = 0;
      for (let ch = 0; ch < nch; ch++) {
        const B = bases[ch], Uc = U[ch];
        for (let u = 0; u < Uc; u++) for (let v = 0; v < Uc; v++, d++) {
          tmp.fill(0);
          for (let a = 0; a < n; a++) { const b = B[v * n + a], ro = ((f0 + u) * rowsMax + r0 + a) * nx; for (let i = 0; i < nx; i++) tmp[i] += b * rb[ro + i]; }
          res.set(tmp, d * nx);
        }
        f0 += Uc;
      }
      for (let i = 0; i < nx; i++) { const id = pick[rc + i * step]; if (!want(id)) continue; const o = (id - lo) * D; for (let k = 0; k < D; k++) out[o + k] = res[k * nx + i]; }
    }
  }
}

// Eigenvalues and eigenvectors of a symmetric D x D matrix (cyclic Jacobi rotations), the largest first.
function eigen(A, D) {
  const a = Float64Array.from(A), V = new Float64Array(D * D);
  for (let i = 0; i < D; i++) V[i * D + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0, diag = 0;
    for (let i = 0; i < D; i++) { diag += a[i * D + i] ** 2; for (let j = i + 1; j < D; j++) off += a[i * D + j] ** 2; }
    if (off === 0 || off <= 1e-22 * diag) break;
    for (let p = 0; p < D; p++) for (let q = p + 1; q < D; q++) {
      const apq = a[p * D + q]; if (apq === 0) continue;
      const th = (a[q * D + q] - a[p * D + p]) / (2 * apq), t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < D; k++) { const x = a[k * D + p], y = a[k * D + q]; a[k * D + p] = c * x - s * y; a[k * D + q] = s * x + c * y; }
      for (let k = 0; k < D; k++) { const x = a[p * D + k], y = a[q * D + k]; a[p * D + k] = c * x - s * y; a[q * D + k] = s * x + c * y; }
      for (let k = 0; k < D; k++) { const x = V[k * D + p], y = V[k * D + q]; V[k * D + p] = c * x - s * y; V[k * D + q] = s * x + c * y; }
    }
  }
  const order = Array.from({ length: D }, (_, i) => i).sort((i, j) => a[j * D + j] - a[i * D + i] || i - j);
  return { values: order.map(i => Math.max(0, a[i * D + i])), vectors: order.map(i => Float64Array.from({ length: D }, (_, k) => V[k * D + i])) };
}

// Principal axes of the descriptors X (n x D; at most 8192 rows, taken evenly): the fewest axes that keep 97 % of the
// variance, at least 4 and at most 12.
function principal(X, n, D) {
  const stp = Math.max(1, Math.floor(n / 8192)), mean = new Float64Array(D), cov = new Float64Array(D * D), v = new Float64Array(D);
  let m = 0;
  for (let i = 0; i < n; i += stp) { m++; for (let a = 0; a < D; a++) mean[a] += X[i * D + a]; }
  for (let a = 0; a < D; a++) mean[a] /= m || 1;
  for (let i = 0; i < n; i += stp) {
    for (let a = 0; a < D; a++) v[a] = X[i * D + a] - mean[a];
    for (let a = 0; a < D; a++) { const va = v[a]; for (let b = a; b < D; b++) cov[a * D + b] += va * v[b]; }
  }
  for (let a = 0; a < D; a++) for (let b = a; b < D; b++) cov[b * D + a] = cov[a * D + b] /= m || 1;
  const { values, vectors } = eigen(cov, D), total = values.reduce((s, x) => s + x, 0) || 1;
  let d = 0, kept = 0;
  while (d < D && (d < 4 || (kept < 0.97 * total && d < 12))) kept += values[d++];
  const axes = new Float64Array(d * D); for (let j = 0; j < d; j++) axes.set(vectors[j], j * D);
  return { d, D, mean, axes };
}
function project(P, X, n, out) {
  const { d, D, mean, axes } = P;
  for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) { let s = 0; for (let a = 0; a < D; a++) s += axes[j * D + a] * (X[i * D + a] - mean[a]); out[i * d + j] = s; }
  return out;
}

/* ---------------- k-d tree (Friedman, Bentley and Finkel 1977) ---------------- */
// Hoare's FIND: rearranges idx[l..r] so that idx[m] has the m-th smallest coordinate j (smaller ones before, larger after).
function select(idx, pts, d, j, l, r, m) {
  while (r > l) {
    const a = pts[idx[l] * d + j], b = pts[idx[(l + r) >> 1] * d + j], c = pts[idx[r] * d + j];
    const piv = a < b ? (b < c ? b : a < c ? c : a) : (a < c ? a : b < c ? c : b);
    let i = l, k = r;
    while (i <= k) {
      while (pts[idx[i] * d + j] < piv) i++;
      while (pts[idx[k] * d + j] > piv) k--;
      if (i <= k) { const t = idx[i]; idx[i] = idx[k]; idx[k] = t; i++; k--; }
    }
    if (m <= k) r = k; else if (m >= i) l = i; else return;
  }
}
// n points of d coordinates (pts, n*d). Nodes split at the median of their widest coordinate; leaves hold up to `leaf`
// points. A split node keeps its cell's bounds along its cutting coordinate, for the incremental cell distances of the
// priority search.
export class KdTree {
  constructor(pts, n, d, leaf = 8) {
    const idx = new Int32Array(n); for (let i = 0; i < n; i++) idx[i] = i;
    const cap = 2 * Math.ceil(n / Math.max(1, leaf >> 1)) + 4;
    this.d = d; this.dim = new Int32Array(cap); this.cut = new Float64Array(cap); this.clo = new Float64Array(cap); this.chi = new Float64Array(cap);
    this.kid = new Int32Array(2 * cap); this.lo = new Int32Array(cap); this.hi = new Int32Array(cap);
    const blo = new Float64Array(d).fill(Infinity), bhi = new Float64Array(d).fill(-Infinity);
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) { const v = pts[i * d + j]; if (v < blo[j]) blo[j] = v; if (v > bhi[j]) bhi[j] = v; }
    this.blo = blo; this.bhi = bhi;
    let nodes = 1;
    const stack = [[0, 0, n, blo.slice(), bhi.slice()]];
    while (stack.length) {
      const [node, s, e, lo, hi] = stack.pop();
      this.lo[node] = s; this.hi[node] = e; this.dim[node] = -1;
      if (e - s <= leaf) continue;
      let bd = -1, bs = 0;
      for (let j = 0; j < d; j++) {
        let mn = Infinity, mx = -Infinity;
        for (let i = s; i < e; i++) { const v = pts[idx[i] * d + j]; if (v < mn) mn = v; if (v > mx) mx = v; }
        if (mx - mn > bs) { bs = mx - mn; bd = j; }
      }
      if (bd < 0) continue; // all the points are equal: one leaf
      const m = (s + e) >> 1;
      select(idx, pts, d, bd, s, e - 1, m);
      const cv = pts[idx[m] * d + bd], L = nodes++, R = nodes++;
      this.dim[node] = bd; this.cut[node] = cv; this.clo[node] = lo[bd]; this.chi[node] = hi[bd];
      this.kid[2 * node] = L; this.kid[2 * node + 1] = R;
      const lhi = hi.slice(); lhi[bd] = cv; const rlo = lo.slice(); rlo[bd] = cv;
      stack.push([R, m, e, rlo, hi], [L, s, m, lo, lhi]);
    }
    this.id = idx; this.P = new Float32Array(n * d); // the points in leaf order; id[] maps back
    for (let k = 0; k < n; k++) for (let j = 0; j < d; j++) this.P[k * d + j] = pts[idx[k] * d + j];
    this.hd = new Float64Array(nodes + 1); this.hn = new Int32Array(nodes + 1);
  }
  // The k nearest points to the query (d coordinates at offset qo of qa) by the priority search of Arya and Mount: cells
  // in order of their distance, stopping when the next cell is farther than the k-th best / eps2 (eps2 = (1 + eps)^2;
  // 1 = exact) or after maxLeaves leaves. Writes point numbers, nearest first, to oi and their squared distances to od;
  // returns how many it found.
  query(qa, qo, k, eps2, maxLeaves, oi, od) {
    const { d, P, id, dim, cut, clo, chi, kid, lo, hi, hd, hn, blo, bhi } = this;
    for (let t = 0; t < k; t++) { od[t] = Infinity; oi[t] = -1; }
    let rd = 0;
    for (let j = 0; j < d; j++) { const v = qa[qo + j]; if (v < blo[j]) rd += (blo[j] - v) ** 2; else if (v > bhi[j]) rd += (v - bhi[j]) ** 2; }
    hd[0] = rd; hn[0] = 0;
    let hs = 1, leaves = 0;
    while (hs > 0) {
      const bdist = hd[0]; let node = hn[0];
      hs--;
      if (hs > 0) { // the last entry goes to the top and sinks
        const ld = hd[hs], ln = hn[hs]; let i = 0;
        for (;;) { let c = 2 * i + 1; if (c >= hs) break; if (c + 1 < hs && hd[c + 1] < hd[c]) c++; if (hd[c] >= ld) break; hd[i] = hd[c]; hn[i] = hn[c]; i = c; }
        hd[i] = ld; hn[i] = ln;
      }
      if (bdist * eps2 >= od[k - 1]) break;
      while (dim[node] >= 0) { // down to a leaf; the far side of each split waits in the queue
        const j = dim[node], v = qa[qo + j], diff = v - cut[node];
        let near, far, bx;
        if (diff < 0) { near = kid[2 * node]; far = kid[2 * node + 1]; bx = clo[node] - v; }
        else { near = kid[2 * node + 1]; far = kid[2 * node]; bx = v - chi[node]; }
        if (bx < 0) bx = 0;
        const nd = bdist + diff * diff - bx * bx;
        if (nd * eps2 < od[k - 1]) {
          let i = hs++;
          while (i > 0) { const par = (i - 1) >> 1; if (hd[par] <= nd) break; hd[i] = hd[par]; hn[i] = hn[par]; i = par; }
          hd[i] = nd; hn[i] = far;
        }
        node = near;
      }
      for (let i = lo[node], e = hi[node]; i < e; i++) {
        const o = i * d, lim = od[k - 1]; let s = 0;
        for (let j = 0; j < d; j++) { const df = qa[qo + j] - P[o + j]; s += df * df; }
        if (s < lim) { let t = k - 1; while (t > 0 && od[t - 1] > s) { od[t] = od[t - 1]; oi[t] = oi[t - 1]; t--; } od[t] = s; oi[t] = id[i]; }
      }
      if (++leaves >= maxLeaves) break;
    }
    let found = 0; while (found < k && oi[found] >= 0) found++;
    return found;
  }
}

/* ---------------- matching and voting ---------------- */
// Sum of squared differences between the target patch at t (in T) and the source patch at s (in S), both of width w and
// inside the picture; it stops once it reaches cut (the answer is then >= cut).
function ssd(T, S, t, s, w, C, p, cut) {
  const n = (2 * p + 1) * C, rw = w * C;
  let a = (t - p - p * w) * C, b = (s - p - p * w) * C, d = 0;
  for (let y = 0; y <= 2 * p; y++, a += rw, b += rw) {
    for (let k = 0; k < n; k++) { const e = T[a + k] - S[b + k]; d += e * e; }
    if (d >= cut) return d;
  }
  return d;
}
// The same when some source pixels may not be copied from: each of those counts as the largest difference.
function ssdPartial(T, S, ok, t, s, w, C, p, cut) {
  let d = 0;
  for (let dy = -p; dy <= p; dy++) {
    for (let dx = -p; dx <= p; dx++) {
      const qt = (t + dy * w + dx) * C, qs = s + dy * w + dx;
      if (!ok[qs]) { d += C * MAXSQ; continue; }
      for (let c = 0; c < C; c++) { const e = T[qt + c] - S[qs * C + c]; d += e * e; }
    }
    if (d >= cut) return d;
  }
  return d;
}

// A level's working state: its target picture T (known pixels = the picture, the hole = the current fill) and, for every
// target patch, its match (a source centre, -1 = none yet), distance and vote weight.
function levelState(L, prep, p) {
  const n = prep.near.length, holeList = [];
  for (let q = 0; q < L.w * L.h; q++) if (L.hole[q]) holeList.push(q);
  return { L, ...prep, p, T: L.img.slice(), holeList: Int32Array.from(holeList), match: new Int32Array(n).fill(-1), dist: new Float64Array(n).fill(Infinity), wt: new Float32Array(n), tree: null, stride: 1 };
}

// The k-d tree of the level's source patches: every position, or every 2nd or 3rd when there are many more source than
// target patches (the window search around the tree's pick then finds the exact position) or too many to hold.
function buildIndex(st, abort) {
  const { L, src, p } = st, { w, C } = L, D = descSize(C);
  if (!src.length) return;
  const stride = Math.max(Math.ceil(Math.sqrt(src.length / MAXPTS)), Math.min(3, Math.floor(Math.sqrt(src.length / (2 * Math.max(1, st.near.length))))), 1);
  const pick = new Int32Array(L.w * L.h).fill(-1);
  let n = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (const q of src) { const y = (q / w) | 0, x = q - y * w; if (x % stride || y % stride) continue; pick[q] = n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!n) return;
  const ids = new Int32Array(n); for (const q of src) if (pick[q] >= 0) ids[pick[q]] = q;
  const X = new Float32Array(n * D);
  describe(L.img, w, C, p, x0, y0, (x1 - x0) / stride + 1, (y1 - y0) / stride + 1, stride, pick, 0, n, X, abort);
  const P = principal(X, n, D), pts = project(P, X, n, new Float32Array(n * P.d));
  abort();
  st.tree = new KdTree(pts, n, P.d); st.pca = P; st.srcOf = ids; st.stride = stride;
}
// The projected descriptors of target patches i0..i1-1 (in the current fill).
function targetQueries(st, i0, i1, X, Q) {
  const { L, near, nearIdx, p, T, pca } = st, { w, C } = L;
  let x0 = Infinity, x1 = -1;
  for (let i = i0; i < i1; i++) { const x = near[i] % w; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const y0 = (near[i0] / w) | 0, y1 = (near[i1 - 1] / w) | 0;
  describe(T, w, C, p, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 1, nearIdx, i0, i1, X);
  return project(pca, X, i1 - i0, Q);
}

// One matching pass: every target patch keeps the best of its own match, every position in a small window around it and,
// when asked, the k-d tree's few nearest source patches (all compared on the whole patches).
function search(st, useTree, abort, tick) {
  const { L, near, valid, partial, T, match, dist, p, tree } = st, { w, h, C, img: S, usable } = L;
  const D = partial ? (t, s, cut) => ssdPartial(T, S, usable, t, s, w, C, p, cut) : (t, s, cut) => ssd(T, S, t, s, w, C, p, cut);
  const around = (t, c, best, bd, rad) => {
    const cy = (c / w) | 0, cx = c - cy * w, ya = Math.max(p, cy - rad), yb = Math.min(h - 1 - p, cy + rad), xa = Math.max(p, cx - rad), xb = Math.min(w - 1 - p, cx + rad);
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const s = y * w + x; if (s === best || !valid[s]) continue;
      const v = D(t, s, bd); if (v < bd) { bd = v; best = s; }
    }
    st.best = best; return bd;
  };
  const tree_ = useTree && tree ? tree : null, d = tree_ ? st.pca.d : 0, eps2 = (1 + EPS) ** 2, oi = new Int32Array(CANDIDATES), od = new Float64Array(CANDIDATES);
  const X = tree_ ? new Float32Array(Math.min(CHUNK, near.length) * descSize(C)) : null, Q = tree_ ? new Float32Array(Math.min(CHUNK, near.length) * d) : null;
  for (let i0 = 0; i0 < near.length; i0 += CHUNK) {
    const i1 = Math.min(near.length, i0 + CHUNK);
    if (tree_) targetQueries(st, i0, i1, X, Q);
    for (let i = i0; i < i1; i++) {
      if ((i & 1023) === 0) { abort(); tick(i / near.length); }
      const t = near[i], own = match[i];
      let best = -1, bd = Infinity;
      if (own >= 0) { if (valid[own]) { best = own; bd = D(t, own, Infinity); } bd = around(t, own, best, bd, WINDOW); best = st.best; }
      if (tree_) {
        const n = tree_.query(Q, (i - i0) * d, CANDIDATES, eps2, LEAVES, oi, od);
        let picked = false;
        for (let c = 0; c < n; c++) { const s = st.srcOf[oi[c]]; if (s === best) continue; const v = D(t, s, bd); if (v < bd) { bd = v; best = s; picked = true; } }
        if (picked && st.stride > 1) { bd = around(t, best, best, bd, st.stride - 1); best = st.best; }
      }
      match[i] = best; dist[i] = bd;
    }
  }
}

// Vote weights exp(-d / (2 s^2)) on the mean squared difference d of each matched patch, s^2 its 75th percentile over the
// patches (Wexler et al.).
function weights(st) {
  const { match, dist, wt, p, L } = st, n2c = (2 * p + 1) ** 2 * L.C, m = [];
  for (let i = 0; i < match.length; i++) if (match[i] >= 0) m.push(dist[i] / n2c);
  if (!m.length) return;
  m.sort((a, b) => a - b);
  const s2 = Math.max(1, m[Math.min(m.length - 1, Math.floor(0.75 * m.length))]);
  for (let i = 0; i < match.length; i++) wt[i] = match[i] >= 0 ? Math.exp(-dist[i] / n2c / (2 * s2)) : 0;
}
// Voting: each hole pixel becomes the weighted mean of what the matched patches covering it say, then moves to the mode
// of those votes: starting from the vote of the best-matching patch, the weighted mean of the votes close to it in colour
// (one mean-shift step), so votes that disagree (another brightness, another texture) are not blended in.
function vote(st) {
  const { L, near, T, p, match, wt, nearIdx, holeList } = st, { w, h, C, img: S, hole, usable } = L, offs = [];
  for (let dy = -p; dy <= p; dy++) for (let dx = -p; dx <= p; dx++) offs.push(dy * w + dx);
  const acc = st.acc ||= new Float32Array(w * h * C), ws = st.ws ||= new Float32Array(w * h);
  for (const q of holeList) { ws[q] = 0; for (let c = 0; c < C; c++) acc[q * C + c] = 0; }
  for (let i = 0; i < near.length; i++) {
    const s = match[i], k = wt[i]; if (s < 0 || !(k > 0)) continue;
    const t = near[i];
    for (const o of offs) {
      const q = t + o; if (!hole[q]) continue;
      const sq = s + o; if (!usable[sq]) continue;
      ws[q] += k; const a = q * C, b = sq * C;
      for (let c = 0; c < C; c++) acc[a + c] += k * S[b + c];
    }
  }
  for (const q of holeList) { const k = ws[q]; if (k > 0) for (let c = 0; c < C; c++) T[q * C + c] = acc[q * C + c] / k; }
  const h2 = 2 * BANDWIDTH * BANDWIDTH, m = new Float64Array(C), num = new Float64Array(C);
  for (const q of holeList) {
    const y = (q / w) | 0, x = q - y * w, ya = Math.max(0, y - p), yb = Math.min(h - 1, y + p), xa = Math.max(0, x - p), xb = Math.min(w - 1, x + p);
    let bw = 0, bs = -1;
    for (let yy = ya; yy <= yb; yy++) for (let xx = xa; xx <= xb; xx++) {
      const i = nearIdx[yy * w + xx]; if (i < 0 || match[i] < 0 || !(wt[i] > bw)) continue;
      const s = match[i] + q - (yy * w + xx); if (usable[s]) { bw = wt[i]; bs = s; }
    }
    if (bs < 0) continue;
    for (let c = 0; c < C; c++) m[c] = S[bs * C + c];
    let den = 0; num.fill(0);
    for (let yy = ya; yy <= yb; yy++) for (let xx = xa; xx <= xb; xx++) {
      const i = nearIdx[yy * w + xx]; if (i < 0 || match[i] < 0 || !(wt[i] > 0)) continue;
      const s = match[i] + q - (yy * w + xx); if (!usable[s]) continue;
      let d2 = 0; for (let c = 0; c < C; c++) { const e = S[s * C + c] - m[c]; d2 += e * e; }
      const k = wt[i] * Math.exp(-d2 / h2); den += k;
      for (let c = 0; c < C; c++) num[c] += k * S[s * C + c];
    }
    if (den > 0) for (let c = 0; c < C; c++) T[q * C + c] = num[c] / den;
  }
}

// The coarser level's matches carried up: a patch starts from its parent's match, at the same offset; the fill to start
// from is the coarser fill, then the votes of the carried matches.
function upsample(prev, st) {
  const { L, near, match, wt, T, p } = st, w = L.w, C = L.C, pw = prev.L.w, ph = prev.L.h, PT = prev.T;
  for (let i = 0; i < near.length; i++) {
    const t = near[i], y = (t / w) | 0, x = t - y * w, Y = Math.min(ph - 1, y >> 1), X = Math.min(pw - 1, x >> 1), j = prev.nearIdx[Y * pw + X];
    if (j < 0 || prev.match[j] < 0) continue;
    const m = prev.match[j], my = (m / pw) | 0, mx = m - my * pw;
    const sy = Math.max(p, Math.min(L.h - 1 - p, 2 * my + y - 2 * Y)), sx = Math.max(p, Math.min(w - 1 - p, 2 * mx + x - 2 * X));
    match[i] = sy * w + sx; wt[i] = prev.wt[j];
  }
  for (const q of st.holeList) { const y = (q / w) | 0, x = q - y * w, Q = Math.min(ph - 1, y >> 1) * pw + Math.min(pw - 1, x >> 1); for (let c = 0; c < C; c++) T[q * C + c] = PT[Q * C + c]; }
  vote(st);
}

// Colour adaptation. sources(): the pixel each hole pixel copies: the one its own patch was matched to (by the picture's
// edge, where a pixel has no patch of its own, that of the best-matching patch covering it), and how well that patch
// matched. stitch(): every pixel edge in and around the hole gets the gradient the source has there; where two copied
// pieces meet, the gradient beside the source of the better-matched piece (averaging both would flatten the texture
// where many small pieces meet), with the slowly varying part of that choice taken from the average of both so the
// brightness does not drift. Poisson's equation then rebuilds the fill from those gradients with the picture around the
// hole fixed: the steps between pieces go away. Solved in the hole's box only.
// The mean of each channel of D (w x h x C) over the (2r+1)^2 window around every element, clipped at the edges.
function boxMean(D, w, h, C, r) {
  const tmp = new Float32Array(w * h * C), out = new Float32Array(w * h * C);
  for (let y = 0; y < h; y++) for (let c = 0; c < C; c++) {
    let s = 0, n = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) { s += D[(y * w + x + r) * C + c]; n++; }
      if (x - r - 1 >= 0) { s -= D[(y * w + x - r - 1) * C + c]; n--; }
      if (x >= 0) tmp[(y * w + x) * C + c] = s / n;
    }
  }
  for (let x = 0; x < w; x++) for (let c = 0; c < C; c++) {
    let s = 0, n = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) { s += tmp[((y + r) * w + x) * C + c]; n++; }
      if (y - r - 1 >= 0) { s -= tmp[((y - r - 1) * w + x) * C + c]; n--; }
      if (y >= 0) out[(y * w + x) * C + c] = s / n;
    }
  }
  return out;
}
function sources(st) {
  const { L, nearIdx, match, dist, p } = st, { w, h, usable } = L, from = new Int32Array(w * h).fill(-1), fit = new Float64Array(w * h);
  for (const q of st.holeList) {
    const own = nearIdx[q];
    if (own >= 0 && match[own] >= 0 && usable[match[own]]) { from[q] = match[own]; fit[q] = dist[own]; continue; }
    const y = (q / w) | 0, x = q - y * w;
    let bd = Infinity, bs = -1;
    for (let yy = Math.max(0, y - p); yy <= Math.min(h - 1, y + p); yy++) for (let xx = Math.max(0, x - p); xx <= Math.min(w - 1, x + p); xx++) {
      const i = nearIdx[yy * w + xx]; if (i < 0 || match[i] < 0 || !(dist[i] < bd)) continue;
      const s = match[i] + q - (yy * w + xx); if (usable[s]) { bd = dist[i]; bs = s; }
    }
    from[q] = bs; fit[q] = bd;
  }
  return { from, fit };
}
function stitch(L, T, { from: fromAt, fit }, C, aborted) {
  const W = L.w, H = L.h, S = L.img, hole = L.hole;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hole[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(W - 1, x1 + 1); y1 = Math.min(H - 1, y1 + 1);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, N = w * h, G = (x, y) => (y0 + y) * W + x0 + x; // box pixel -> picture pixel
  const known = q => !hole[q], from = new Int32Array(N), val = new Float32Array(N * C), inside = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x, q = G(x, y);
    if (!hole[q]) { from[k] = q; for (let c = 0; c < C; c++) val[k * C + c] = S[q * C + c]; continue; }
    inside[k] = 1;
    const sq = fromAt[q];
    if (sq >= 0 && known(sq)) { from[k] = sq; for (let c = 0; c < C; c++) val[k * C + c] = S[sq * C + c]; }
    else { from[k] = -1; for (let c = 0; c < C; c++) val[k * C + c] = T[q * C + c]; }
  }
  // Pixels outside the sampling area do not set the colours: beside the hole they hold the continuation of the copied
  // pixels next to them, so the fill keeps the sampling area's colours there.
  const usable = L.usable, acc = new Float64Array(C);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x; if (inside[k] || usable[G(x, y)]) continue;
    let n = 0; acc.fill(0);
    for (let d = 0; d < 4; d++) {
      const dx = d === 0 ? 1 : d === 1 ? -1 : 0, dy = d === 2 ? 1 : d === 3 ? -1 : 0, X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h || !inside[Y * w + X]) continue;
      const f = from[Y * w + X]; if (f < 0) continue;
      const fx = f % W - dx, fy = ((f / W) | 0) - dy; if (fx < 0 || fy < 0 || fx >= W || fy >= H || !usable[fy * W + fx]) continue;
      n++; for (let c = 0; c < C; c++) acc[c] += S[(fy * W + fx) * C + c];
    }
    if (n) for (let c = 0; c < C; c++) val[k * C + c] = acc[c] / n;
  }
  // The gradient wanted on each edge (k, k + step in the box; step in the picture sp), forward differences: E the chosen
  // one, A the average of both sides' (they differ only where two pieces meet).
  const gx = new Float32Array(N * C), gy = new Float32Array(N * C), ax = new Float32Array(N * C), ay = new Float32Array(N * C);
  const edge = (k, r, sp, E, A) => {
    const a = from[k], b = from[r], o = k * C;
    const okA = a >= 0 && (sp === 1 ? (a % W) + 1 < W : a + W < W * H) && known(a + sp), okB = b >= 0 && (sp === 1 ? b % W > 0 : b - W >= 0) && known(b - sp);
    if (okA && okB) {
      const pickA = fit[G(k % w, (k / w) | 0)] <= fit[G(r % w, (r / w) | 0)];
      for (let c = 0; c < C; c++) { const ga = S[(a + sp) * C + c] - S[a * C + c], gb = S[b * C + c] - S[(b - sp) * C + c]; A[o + c] = (ga + gb) / 2; E[o + c] = pickA ? ga : gb; }
    } else if (okA) for (let c = 0; c < C; c++) A[o + c] = E[o + c] = S[(a + sp) * C + c] - S[a * C + c];
    else if (okB) for (let c = 0; c < C; c++) A[o + c] = E[o + c] = S[b * C + c] - S[(b - sp) * C + c];
    else for (let c = 0; c < C; c++) A[o + c] = E[o + c] = val[r * C + c] - val[k * C + c];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    if (x + 1 < w && (inside[k] || inside[k + 1])) edge(k, k + 1, 1, gx, ax);
    if (y + 1 < h && (inside[k] || inside[k + w])) edge(k, k + w, W, gy, ay);
  }
  // E - A loses its slowly varying part (its mean over 9 x 9 edges): the choice adds texture, not a drift in brightness
  for (const [E, A] of [[gx, ax], [gy, ay]]) {
    for (let i = 0; i < N * C; i++) A[i] = E[i] - A[i];
    const B = boxMean(A, w, h, C, 4);
    for (let i = 0; i < N * C; i++) E[i] -= B[i];
  }
  // Poisson: the sum of (neighbour - pixel) = the divergence of the wanted gradients; the box's own edge is free
  const rhs = new Float32Array(N * C);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x; if (!inside[k]) continue;
    for (let c = 0; c < C; c++) rhs[k * C + c] = (x + 1 < w ? gx[k * C + c] : 0) - (x > 0 ? gx[(k - 1) * C + c] : 0) + (y + 1 < h ? gy[k * C + c] : 0) - (y > 0 ? gy[(k - w) * C + c] : 0);
  }
  membrane(w, h, inside, val, C, { rhs, aborted });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x; if (!inside[k]) continue;
    const q = G(x, y);
    for (let c = 0; c < C; c++) { const v = val[k * C + c]; T[q * C + c] = v < 0 ? 0 : v > 255 ? 255 : v; }
    if (C === 4) for (let c = 0; c < 3; c++) if (T[q * 4 + c] > T[q * 4 + 3]) T[q * 4 + c] = T[q * 4 + 3]; // premultiplied colour may not exceed alpha
  }
}

// Fills the hole. img: RGBA bytes (w*h*4, straight alpha); hole: 1 per pixel to fill (w*h); exclude: optional 1 per pixel
// that must neither be filled nor be copied from (outside the sampling area). opts: { patch (radius, default 4), seed
// (accepted for compatibility; the fill is deterministic and does not depend on it), adapt (colour adaptation),
// progress(0..1), aborted() -> true to stop (throws an AbortError) }. Returns RGBA bytes (w*h*4): the hole filled, the
// rest unchanged.
export function inpaint(img, w, h, hole, { exclude = null, patch = 4, seed = 1212, adapt = false, progress = null, aborted = null } = {}) {
  void seed;
  const N = w * h;
  let alpha = false; for (let q = 0; q < N; q++) if (img[q * 4 + 3] < 255 && !(exclude && exclude[q])) { alpha = true; break; }
  const C = alpha ? 4 : 3, L0 = makeLevel(w, h, C);
  let holes = 0;
  for (let q = 0; q < N; q++) {
    const a = img[q * 4 + 3], o = q * C;
    if (alpha) { L0.img[o] = img[q * 4] * a / 255; L0.img[o + 1] = img[q * 4 + 1] * a / 255; L0.img[o + 2] = img[q * 4 + 2] * a / 255; L0.img[o + 3] = a; }
    else { L0.img[o] = img[q * 4]; L0.img[o + 1] = img[q * 4 + 1]; L0.img[o + 2] = img[q * 4 + 2]; }
    const ex = exclude && exclude[q];
    if (hole[q] && !ex) { L0.hole[q] = 1; holes++; } else if (!ex) L0.usable[q] = 1;
  }
  const out = new Uint8ClampedArray(img);
  if (!holes) return out;
  const abort = () => { if (aborted && aborted()) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' }); };
  const p = Math.min(patch, Math.floor((Math.min(w, h) - 1) / 2));
  let T;
  if (p < 1) { // a picture too small for patches: a smooth fill
    T = L0.img.slice(); membrane(w, h, L0.hole, T, C, { aborted });
  } else {
    // the pyramid: halve while the hole is more than 3 patch radii deep and the smaller picture still has at least as many
    // whole patches to copy from as patches to fill
    const levels = [L0], preps = [prepLevel(L0, p)];
    let depth = holeDepth(L0);
    while (depth > 3 * p && (levels.at(-1).w >> 1) >= 2 * p + 3 && (levels.at(-1).h >> 1) >= 2 * p + 3) {
      abort();
      const next = halve(levels.at(-1)); if (!next.hole.some(v => v)) break;
      const prep = prepLevel(next, p); if (prep.partial || prep.src.length < Math.max(16, prep.near.length)) break;
      levels.push(next); preps.push(prep); depth = holeDepth(next);
    }
    // iterations: on the coarsest level enough for the fill to reach the middle of the hole (about one patch radius per
    // iteration; the k-d tree in the first three), then 4 per level (the tree in the first)
    const Lc = levels.length, top = Math.max(2, Math.min(12, Math.ceil(2 + 2 * depth / p)));
    const iters = levels.map((_, l) => l === Lc - 1 ? top : 4), treeIters = levels.map((_, l) => l === Lc - 1 ? 3 : 1);
    const work = preps.map((pr, l) => (pr.near.length + 1) * iters[l]), total = work.reduce((a, b) => a + b, 0) || 1;
    let done = 0, prev = null;
    for (let l = Lc - 1; l >= 0; l--) {
      abort();
      const st = levelState(levels[l], preps[l], p);
      buildIndex(st, abort);
      if (!prev) membrane(st.L.w, st.L.h, st.L.hole, st.T, C, { aborted });
      else { upsample(prev, st); prev.acc = prev.ws = null; }
      const share = work[l] / iters[l];
      for (let em = 0; em < iters[l]; em++) {
        abort();
        search(st, em < treeIters[l], abort, f => progress?.(Math.min(0.999, (done + f * share) / total)));
        weights(st); vote(st);
        done += share; progress?.(Math.min(0.999, done / total));
      }
      prev = st;
    }
    T = prev.T;
    if (adapt) stitch(L0, T, sources(prev), C, aborted);
  }
  // back to RGBA bytes: only the hole changes
  for (let q = 0; q < N; q++) {
    if (!L0.hole[q]) continue;
    if (alpha) { const af = T[q * 4 + 3], a = Math.round(af); out[q * 4 + 3] = a; for (let c = 0; c < 3; c++) out[q * 4 + c] = a ? Math.min(255, Math.round(T[q * 4 + c] * 255 / af)) : 0; }
    else { out[q * 4] = Math.round(T[q * 3]); out[q * 4 + 1] = Math.round(T[q * 3 + 1]); out[q * 4 + 2] = Math.round(T[q * 3 + 2]); out[q * 4 + 3] = 255; }
  }
  progress?.(1);
  return out;
}
