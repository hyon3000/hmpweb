// Cut the main subject out of a picture (like Photoshop's Select Subject / GIMP's Foreground Select) and clean the colours at its edge.
// GrabCut: a Gaussian mixture colour model for the subject and the background, and a graph cut (min-cut) on a reduced copy of the picture;
// then the mask is scaled back up and its edge band is refined with a guided filter, so hair and soft edges get partial alpha.
import { check, checkImg, resizeArea, fail, progress, NOTE_BIG } from './util.mjs?v=f3f2b050';
import { guidedFilter } from './pyramid.mjs?v=5f707777';
import { minCut, DIRS } from './maxflow.mjs?v=6ee015ae';
import { gaussBuf } from '../fx/core.mjs?v=7a922d3f';

const BG = 0, FG = 1, PBG = 2, PFG = 3;
const REG = 8;           // added to the colour variances: keeps flat colours from giving a singular model

// ---------- Gaussian mixture colour model (full 3x3 covariance) ----------
class Gmm {
  constructor(K) { this.K = K; this.w = new Float64Array(K); this.mu = new Float64Array(K * 3); this.inv = new Float64Array(K * 6); this.lc = new Float64Array(K); }
  setFrom(rgb, ids, comp, K) {                                  // comp[p] in 0..K-1 for every p in ids
    const cnt = new Float64Array(K), mu = new Float64Array(K * 3), cv = new Float64Array(K * 6);
    for (let t = 0; t < ids.length; t++) { const p = ids[t], k = comp[p], r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2]; cnt[k]++; mu[k * 3] += r; mu[k * 3 + 1] += g; mu[k * 3 + 2] += b; }
    for (let k = 0; k < K; k++) if (cnt[k]) { mu[k * 3] /= cnt[k]; mu[k * 3 + 1] /= cnt[k]; mu[k * 3 + 2] /= cnt[k]; }
    for (let t = 0; t < ids.length; t++) {
      const p = ids[t], k = comp[p], dr = rgb[p * 3] - mu[k * 3], dg = rgb[p * 3 + 1] - mu[k * 3 + 1], db = rgb[p * 3 + 2] - mu[k * 3 + 2];
      cv[k * 6] += dr * dr; cv[k * 6 + 1] += dr * dg; cv[k * 6 + 2] += dr * db; cv[k * 6 + 3] += dg * dg; cv[k * 6 + 4] += dg * db; cv[k * 6 + 5] += db * db;
    }
    const total = ids.length || 1;
    for (let k = 0; k < K; k++) {
      this.w[k] = cnt[k] / total;
      if (!cnt[k]) { this.lc[k] = -1e30; continue; }
      for (let c = 0; c < 6; c++) cv[k * 6 + c] /= cnt[k];
      cv[k * 6] += REG; cv[k * 6 + 3] += REG; cv[k * 6 + 5] += REG;
      const a = cv[k * 6], b = cv[k * 6 + 1], c = cv[k * 6 + 2], d = cv[k * 6 + 3], e = cv[k * 6 + 4], f = cv[k * 6 + 5];
      const det = a * (d * f - e * e) - b * (b * f - e * c) + c * (b * e - d * c);
      const id = 1 / det;
      this.inv[k * 6] = (d * f - e * e) * id; this.inv[k * 6 + 1] = (c * e - b * f) * id; this.inv[k * 6 + 2] = (b * e - c * d) * id;
      this.inv[k * 6 + 3] = (a * f - c * c) * id; this.inv[k * 6 + 4] = (b * c - a * e) * id; this.inv[k * 6 + 5] = (a * d - b * b) * id;
      this.mu[k * 3] = mu[k * 3]; this.mu[k * 3 + 1] = mu[k * 3 + 1]; this.mu[k * 3 + 2] = mu[k * 3 + 2];
      this.lc[k] = Math.log(Math.max(this.w[k], 1e-6)) - 0.5 * Math.log(det) - 2.756815599614018;     // 1.5 * ln(2 pi)
    }
  }
  logp(k, r, g, b) {
    const dr = r - this.mu[k * 3], dg = g - this.mu[k * 3 + 1], db = b - this.mu[k * 3 + 2], i = k * 6, v = this.inv;
    return this.lc[k] - 0.5 * (dr * (v[i] * dr + v[i + 1] * dg + v[i + 2] * db) + dg * (v[i + 1] * dr + v[i + 3] * dg + v[i + 4] * db) + db * (v[i + 2] * dr + v[i + 4] * dg + v[i + 5] * db));
  }
  // -log of the mixture density, and the most likely component
  cost(r, g, b, outK) {
    let best = -Infinity, bk = 0; const K = this.K, lp = this._lp || (this._lp = new Float64Array(K));
    for (let k = 0; k < K; k++) { const v = this.lc[k] < -1e29 ? -Infinity : this.logp(k, r, g, b); lp[k] = v; if (v > best) { best = v; bk = k; } }
    let s = 0; for (let k = 0; k < K; k++) s += Math.exp(lp[k] - best);
    if (outK) outK[0] = bk;
    return -(best + Math.log(s));
  }
}
function initGmm(rgb, ids, K, comp, opts) {
  const m = ids.length; K = Math.max(1, Math.min(K, Math.floor(m / 20) || 1));
  const sub = m > 30000 ? Int32Array.from({ length: 30000 }, (_, i) => ids[Math.floor(i * m / 30000)]) : ids;
  const lum = Float64Array.from(sub, p => 0.299 * rgb[p * 3] + 0.587 * rgb[p * 3 + 1] + 0.114 * rgb[p * 3 + 2]), order = Array.from(lum.keys()).sort((a, b) => lum[a] - lum[b]);
  let cen = Array.from({ length: K }, (_, k) => { const p = sub[order[Math.min(order.length - 1, Math.floor((k + 0.5) * order.length / K))]]; return [rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]]; });
  const asg = new Uint8Array(sub.length);
  for (let it = 0; it < 8; it++) {
    check(opts); const s = Array.from({ length: K }, () => [0, 0, 0, 0]);
    for (let t = 0; t < sub.length; t++) {
      const p = sub[t], r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2]; let bk = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const d = (r - cen[k][0]) ** 2 + (g - cen[k][1]) ** 2 + (b - cen[k][2]) ** 2; if (d < bd) { bd = d; bk = k; } }
      asg[t] = bk; s[bk][0] += r; s[bk][1] += g; s[bk][2] += b; s[bk][3]++;
    }
    cen = cen.map((c, k) => (s[k][3] ? [s[k][0] / s[k][3], s[k][1] / s[k][3], s[k][2] / s[k][3]] : c));
  }
  for (let t = 0; t < ids.length; t++) {                         // assign every pixel to the nearest centre
    const p = ids[t], r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2]; let bk = 0, bd = Infinity;
    for (let k = 0; k < K; k++) { const d = (r - cen[k][0]) ** 2 + (g - cen[k][1]) ** 2 + (b - cen[k][2]) ** 2; if (d < bd) { bd = d; bk = k; } }
    comp[p] = bk;
  }
  const g = new Gmm(K); g.setFrom(rgb, ids, comp, K); return g;
}


// What the background would look like at every pixel if it varies smoothly (a gradient, vignetting, a blurred room): the colours of the pixels known to be
// background are spread over a coarse grid and the gaps are filled by diffusion. Returns { est: Float32Array(n*3), sigma }.
function localBackground(rgb, lab, sw, sh) {
  const G = 40, gx = Math.max(2, Math.min(G, sw >> 2)), gy = Math.max(2, Math.min(G, sh >> 2)), cnt = new Float32Array(gx * gy), sum = new Float32Array(gx * gy * 3), n = sw * sh;
  for (let y = 0; y < sh; y++) { const cy = Math.min(gy - 1, (y * gy / sh) | 0); for (let x = 0; x < sw; x++) { const p = y * sw + x; if (lab[p] !== BG && lab[p] !== PBG) continue; const c = cy * gx + Math.min(gx - 1, (x * gx / sw) | 0); cnt[c]++; sum[c * 3] += rgb[p * 3]; sum[c * 3 + 1] += rgb[p * 3 + 1]; sum[c * 3 + 2] += rgb[p * 3 + 2]; } }
  const val = new Float32Array(gx * gy * 3), known = new Uint8Array(gx * gy);
  for (let c = 0; c < gx * gy; c++) if (cnt[c] >= 3) { known[c] = 1; for (let k = 0; k < 3; k++) val[c * 3 + k] = sum[c * 3 + k] / cnt[c]; }
  // a plane with a twist (1, x, y, x*y) fitted to the known cells carries a gradient across the part hidden by the subject; what it does not explain is diffused
  const fit = new Float64Array(gx * gy * 3), basis = (c) => { const x = ((c % gx) + 0.5) / gx * 2 - 1, y = (((c / gx) | 0) + 0.5) / gy * 2 - 1; return [1, x, y, x * y]; };
  {
    const M = new Float64Array(16), V = [new Float64Array(4), new Float64Array(4), new Float64Array(4)];
    for (let c = 0; c < gx * gy; c++) if (known[c]) { const b = basis(c), w8 = Math.min(cnt[c], 30); for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) M[i * 4 + j] += w8 * b[i] * b[j]; for (let k = 0; k < 3; k++) V[k][i] += w8 * b[i] * val[c * 3 + k]; } }
    for (let i = 0; i < 4; i++) M[i * 4 + i] += 1e-3 * (M[0] || 1);
    const solve = (rhs) => { const A = Array.from({ length: 4 }, (_, i) => [M[i * 4], M[i * 4 + 1], M[i * 4 + 2], M[i * 4 + 3], rhs[i]]); for (let a = 0; a < 4; a++) { let p = a; for (let r = a + 1; r < 4; r++) if (Math.abs(A[r][a]) > Math.abs(A[p][a])) p = r; [A[a], A[p]] = [A[p], A[a]]; for (let r = 0; r < 4; r++) if (r !== a && A[a][a]) { const f = A[r][a] / A[a][a]; for (let b = a; b < 5; b++) A[r][b] -= f * A[a][b]; } } return A.map((r, i) => (r[i] ? r[4] / r[i] : 0)); };
    const coef = V.map(solve);
    for (let c = 0; c < gx * gy; c++) { const b = basis(c); for (let k = 0; k < 3; k++) fit[c * 3 + k] = coef[k][0] * b[0] + coef[k][1] * b[1] + coef[k][2] * b[2] + coef[k][3] * b[3]; }
    for (let c = 0; c < gx * gy; c++) if (known[c]) for (let k = 0; k < 3; k++) val[c * 3 + k] -= fit[c * 3 + k];     // val now holds the residual
  }
  for (let round = 0; round < gx + gy; round++) {
    let left = 0; const add = [];
    for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++) {
      const c = y * gx + x; if (known[c]) continue; let a = 0, r = 0, g = 0, b = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= gx || Y >= gy) continue; const q = Y * gx + X; if (known[q]) { a++; r += val[q * 3]; g += val[q * 3 + 1]; b += val[q * 3 + 2]; } }
      if (a) add.push(c, r / a, g / a, b / a); else left++;
    }
    for (let i = 0; i < add.length; i += 4) { const c = add[i]; known[c] = 1; val[c * 3] = add[i + 1]; val[c * 3 + 1] = add[i + 2]; val[c * 3 + 2] = add[i + 3]; }
    if (!left) break;
  }
  for (let c = 0; c < gx * gy * 3; c++) val[c] += fit[c];
  const est = new Float32Array(n * 3);
  for (let y = 0; y < sh; y++) {
    let fy = (y + 0.5) * gy / sh - 0.5; fy = fy < 0 ? 0 : fy > gy - 1 ? gy - 1 : fy; const j = Math.min(gy - 2, fy | 0), ty = fy - j;
    for (let x = 0; x < sw; x++) {
      let fx = (x + 0.5) * gx / sw - 0.5; fx = fx < 0 ? 0 : fx > gx - 1 ? gx - 1 : fx; const i = Math.min(gx - 2, fx | 0), tx = fx - i, p = (y * sw + x) * 3;
      for (let k = 0; k < 3; k++) { const a = val[(j * gx + i) * 3 + k], b = val[(j * gx + i + 1) * 3 + k], c = val[((j + 1) * gx + i) * 3 + k], d = val[((j + 1) * gx + i + 1) * 3 + k]; est[p + k] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty; }
    }
  }
  let ss = 0, m = 0; for (let p = 0; p < n; p += 3) if (lab[p] === BG) { const i = p * 3; ss += (rgb[i] - est[i]) ** 2 + (rgb[i + 1] - est[i + 1]) ** 2 + (rgb[i + 2] - est[i + 2]) ** 2; m++; }
  const sigma = Math.max(7, Math.sqrt(ss / Math.max(1, m) / 3) * 1.3);
  return { est, sigma };
}
const localCost = (lb, rgb, p) => { const i = p * 3, s2 = lb.sigma * lb.sigma; return 1.5 * Math.log(2 * Math.PI * s2) + ((rgb[i] - lb.est[i]) ** 2 + (rgb[i + 1] - lb.est[i + 1]) ** 2 + (rgb[i + 2] - lb.est[i + 2]) ** 2) / (2 * s2) + 0.7; };

// marks: a Uint8Array mask (full size, non zero = marked) or a list of dabs [{x,y,radius?}|[x,y,radius?]]; drawn onto a small mask
function paintMarks(marks, W, H, w, h, dflt, out, val) {
  if (!marks) return;
  const sx = w / W, sy = h / H;
  if (marks instanceof Uint8Array || marks instanceof Uint8ClampedArray) {
    if (marks.length !== W * H) return;
    for (let y = 0; y < h; y++) { const Y = Math.min(H - 1, Math.floor((y + 0.5) / sy)); for (let x = 0; x < w; x++) if (marks[Y * W + Math.min(W - 1, Math.floor((x + 0.5) / sx))]) out[y * w + x] = val; }
    return;
  }
  for (const m of marks) {
    const mx = Array.isArray(m) ? m[0] : m.x, my = Array.isArray(m) ? m[1] : m.y, mr = (Array.isArray(m) ? m[2] : m.radius) ?? dflt;
    if (!Number.isFinite(mx) || !Number.isFinite(my)) continue;
    const cx = mx * sx, cy = my * sy, rr = Math.max(1, mr * sx);
    for (let y = Math.max(0, Math.floor(cy - rr)); y <= Math.min(h - 1, Math.ceil(cy + rr)); y++) for (let x = Math.max(0, Math.floor(cx - rr)); x <= Math.min(w - 1, Math.ceil(cx + rr)); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= rr * rr) out[y * w + x] = val;
  }
}
function rectOf(r, W, H) {
  if (!r) return null;
  const x0 = r.x ?? r.x0 ?? r.left, y0 = r.y ?? r.y0 ?? r.top, x1 = r.x1 ?? r.right ?? (x0 + r.width), y1 = r.y1 ?? r.bottom ?? (y0 + r.height);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const a = Math.max(0, Math.min(x0, x1)), b = Math.max(0, Math.min(y0, y1)), c = Math.min(W, Math.max(x0, x1)), d = Math.min(H, Math.max(y0, y1));
  return c - a >= 4 && d - b >= 4 ? { x0: a, y0: b, x1: c, y1: d } : null;
}

export function extractSubject(img, o = {}, opts = o) {
  checkImg(img);
  const { width: W, height: H } = img, maxPx = Math.max(20000, Math.min(1500000, o.maxPixels || 400000)), iterations = Math.max(1, Math.min(12, (o.iterations ?? 4) | 0)), K = 5;
  const f = Math.min(1, Math.sqrt(maxPx / (W * H))), w = Math.max(8, Math.round(W * f)), h = Math.max(8, Math.round(H * f));
  const small = f < 1 ? resizeArea(img, w, h, opts) : { width: W, height: H, data: img.data };
  const sw = small.width, sh = small.height, n = sw * sh, sd = small.data, rgb = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) { rgb[p * 3] = sd[p * 4]; rgb[p * 3 + 1] = sd[p * 4 + 1]; rgb[p * 3 + 2] = sd[p * 4 + 2]; }
  progress(opts, 0.02);
  // ---- start labels ----
  const lab = new Uint8Array(n).fill(PBG), rect = rectOf(o.rect, W, H), hasMarks = !!(o.fgMarks || o.bgMarks);
  const fx = sw / W, fy = sh / H, info = { usedRect: !!rect };
  if (rect) {
    const x0 = Math.round(rect.x0 * fx), x1 = Math.round(rect.x1 * fx), y0 = Math.round(rect.y0 * fy), y1 = Math.round(rect.y1 * fy);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) lab[y * sw + x] = (x >= x0 && x < x1 && y >= y0 && y < y1) ? PFG : BG;
  } else {                                                       // assume the subject is near the middle and the border is background
    const m = Math.max(2, Math.round(Math.min(sw, sh) * 0.03));
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) lab[y * sw + x] = (x < m || y < m || x >= sw - m || y >= sh - m) ? BG : PFG;
  }
  const marksBuf = new Uint8Array(n);
  paintMarks(o.bgMarks, W, H, sw, sh, Math.max(3, Math.min(W, H) * 0.01), marksBuf, 1); for (let p = 0; p < n; p++) if (marksBuf[p]) lab[p] = BG;
  marksBuf.fill(0); paintMarks(o.fgMarks, W, H, sw, sh, Math.max(3, Math.min(W, H) * 0.01), marksBuf, 1); for (let p = 0; p < n; p++) if (marksBuf[p]) lab[p] = FG;
  for (let p = 0; p < n; p++) if (sd[p * 4 + 3] < 8) lab[p] = BG;   // transparent is background
  if (hasMarks && !rect) {                                       // only marks: the rest is undecided, start it from the colour models
    for (let p = 0; p < n; p++) if (lab[p] === PFG) lab[p] = PBG;
  }
  // ---- grab-cut loop ----
  const idsOf = pred => { let c = 0; for (let p = 0; p < n; p++) if (pred(lab[p])) c++; const a = new Int32Array(c); c = 0; for (let p = 0; p < n; p++) if (pred(lab[p])) a[c++] = p; return a; };
  let fgIds = idsOf(l => l === FG || l === PFG), bgIds = idsOf(l => l === BG || l === PBG);
  if (!fgIds.length || !bgIds.length) throw fail('Could not tell the subject from the background. Draw a box around the subject, or paint a few strokes on it and on the background.', 'no-subject');
  const compF = new Uint8Array(n), compB = new Uint8Array(n);
  let gF = initGmm(rgb, fgIds, K, compF, opts), gB = initGmm(rgb, bgIds, K, compB, opts);
  if (!(o.fgMarks && o.bgMarks)) {                               // start the subject model from what the background cannot explain (not from the whole box, which is mostly background)
    const lb0 = localBackground(rgb, lab, sw, sh), cb = new Float32Array(n), known = [];
    for (let p = 0; p < n; p++) { cb[p] = Math.min(gB.cost(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]), localCost(lb0, rgb, p)); if (lab[p] === BG) known.push(cb[p]); }
    known.sort((a, b) => a - b); const thr = (known.length ? known[Math.floor(known.length * 0.97)] : 0) + 2;
    let surprising = 0, undecided = 0; for (let p = 0; p < n; p++) if (lab[p] === PFG || lab[p] === PBG) { undecided++; if (cb[p] > thr) surprising++; }
    if (surprising >= Math.max(30, undecided * 0.003)) {
      for (let p = 0; p < n; p++) if (lab[p] === PFG || lab[p] === PBG) lab[p] = cb[p] > thr ? PFG : PBG;
      if (!rect && !o.fgMarks) {                                 // a small core in the middle is certainly subject (where the background cannot explain the colour)
        const cx = sw / 2, cy = sh / 2, rx = sw * 0.1, ry = sh * 0.1;
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const p = y * sw + x; if (lab[p] === PFG && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 && cb[p] > thr + 4) lab[p] = FG; }
      }
      fgIds = idsOf(l => l === FG || l === PFG); bgIds = idsOf(l => l === BG || l === PBG);
      if (fgIds.length > 20 && bgIds.length > 20) { gF = initGmm(rgb, fgIds, K, compF, opts); gB = initGmm(rgb, bgIds, K, compB, opts); }
    }
  }
  // neighbour weights
  let sum = 0, cntE = 0;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const p = y * sw + x;
    for (let j = 0; j < 4; j++) { const [dx, dy] = DIRS[j * 2], nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue; const q = ny * sw + nx; sum += (rgb[p * 3] - rgb[q * 3]) ** 2 + (rgb[p * 3 + 1] - rgb[q * 3 + 1]) ** 2 + (rgb[p * 3 + 2] - rgb[q * 3 + 2]) ** 2; cntE++; }
  }
  const beta = 1 / (2 * (sum / Math.max(1, cntE)) + 1e-6), gamma = 50, wf = new Float32Array(n * 4), lam = 9 * gamma * 4;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const p = y * sw + x;
    for (let j = 0; j < 4; j++) { const [dx, dy] = DIRS[j * 2], nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue; const q = ny * sw + nx; const d2 = (rgb[p * 3] - rgb[q * 3]) ** 2 + (rgb[p * 3 + 1] - rgb[q * 3 + 1]) ** 2 + (rgb[p * 3 + 2] - rgb[q * 3 + 2]) ** 2; wf[p * 4 + j] = gamma * Math.exp(-beta * d2) / (dx && dy ? 1.4142 : 1); }
  }
  const srcC = new Float64Array(n), snkC = new Float64Array(n), kk = [0];
  for (let it = 0; it < iterations; it++) {
    check(opts); progress(opts, 0.05 + 0.6 * it / iterations);
    if (it > 0) {                                                // assign components, learn the models again
      for (let t = 0; t < fgIds.length; t++) { const p = fgIds[t]; gF.cost(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2], kk); compF[p] = kk[0]; }
      for (let t = 0; t < bgIds.length; t++) { const p = bgIds[t]; gB.cost(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2], kk); compB[p] = kk[0]; }
      gF.setFrom(rgb, fgIds, compF, K); gB.setFrom(rgb, bgIds, compB, K);
    }
    const lb = localBackground(rgb, lab, sw, sh);
    for (let p = 0; p < n; p++) {
      const l = lab[p];
      if (l === FG) { srcC[p] = lam; snkC[p] = 0; } else if (l === BG) { srcC[p] = 0; snkC[p] = lam; }
      else { const r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2]; srcC[p] = Math.min(lam, gB.cost(r, g, b), localCost(lb, rgb, p)); snkC[p] = Math.min(lam, gF.cost(r, g, b)); }
    }
    const seg = minCut(sw, sh, srcC, snkC, wf, opts);
    let changed = 0;
    for (let p = 0; p < n; p++) { const l = lab[p]; if (l === FG || l === BG) continue; const nl = seg[p] === 1 ? PFG : seg[p] === 0 ? PBG : l; if (nl !== l) { lab[p] = nl; changed++; } }
    fgIds = idsOf(l => l === FG || l === PFG); bgIds = idsOf(l => l === BG || l === PBG);
    if (!fgIds.length || !bgIds.length) throw fail('Could not tell the subject from the background. Try a tighter box, or paint a few strokes on the subject and on the background.', 'no-subject');
    if (changed === 0 && it > 0) break;
  }
  progress(opts, 0.7);
  const bin = new Uint8Array(n); for (let p = 0; p < n; p++) bin[p] = lab[p] === FG || lab[p] === PFG ? 1 : 0;
  // ---- back to full size, soft edge ----
  const mask = upsampleMask(img, bin, sw, sh, o.edgeRefine === undefined ? 1 : o.edgeRefine, rgb, opts);
  progress(opts, 1);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) if (mask[r + x] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; } }
  const bounds = x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const notes = f < 1 ? [NOTE_BIG] : [];
  return { mask, bounds, notes, workSize: { width: sw, height: sh } };
}

export function upsampleMask(img, bin, sw, sh, refine, rgbSmall, opts) { // also used by Paint's Quick selection (ext/select)
  const { width: W, height: H, data } = img, mask = new Uint8Array(W * H), sx = sw / W, sy = sh / H;
  // bilinear scale-up of the 0/1 mask
  const soft = new Float32Array(W * H), xs = new Int32Array(W), xf = new Float32Array(W);
  for (let x = 0; x < W; x++) { let v = (x + 0.5) * sx - 0.5; if (v < 0) v = 0; let i = Math.floor(v); if (i > sw - 1) i = sw - 1; xs[x] = i; xf[x] = i >= sw - 1 ? 0 : v - i; }
  for (let y = 0; y < H; y++) {
    if ((y & 63) === 0) check(opts);
    let v = (y + 0.5) * sy - 0.5; if (v < 0) v = 0; let j = Math.floor(v); if (j > sh - 1) j = sh - 1; const fy = j >= sh - 1 ? 0 : v - j, j1 = j + 1 < sh ? j + 1 : j;
    for (let x = 0; x < W; x++) { const i = xs[x], i1 = i + 1 < sw ? i + 1 : i, fx = xf[x], a = bin[j * sw + i], b = bin[j * sw + i1], c = bin[j1 * sw + i], d = bin[j1 * sw + i1]; soft[y * W + x] = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy; }
  }
  const scale = Math.max(1, 1 / Math.min(sx, sy));
  if (!refine || (scale < 1.01 && refine === true)) { for (let i = 0; i < mask.length; i++) mask[i] = soft[i] > 0.5 ? 255 : 0; if (!refine) return mask; }
  // the band around the edge where alpha is uncertain
  const R = Math.max(2, Math.round(scale * 1.5 * (typeof refine === 'number' ? refine : 1)));
  let bx0 = W, by0 = H, bx1 = -1, by1 = -1;
  const band = new Uint8Array(W * H);
  {
    // a pixel is in the band if the (soft) mask is not constant within radius R: cheap max/min via two box passes on 0/1 data
    const sm = soft.slice(), bl = gaussBuf(sm, W, H, 1, R * 0.7, R * 0.7, opts);
    for (let i = 0; i < W * H; i++) if (bl[i] > 0.01 && bl[i] < 0.99) band[i] = 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (band[y * W + x]) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
  }
  for (let i = 0; i < mask.length; i++) mask[i] = soft[i] >= 0.5 ? 255 : 0;
  if (bx1 < 0) return mask;
  // guide: the colour direction that best separates subject from background
  let fr = 0, fg = 0, fb = 0, fc = 0, br = 0, bg = 0, bb = 0, bc = 0;
  for (let p = 0; p < sw * sh; p++) { if (bin[p]) { fr += rgbSmall[p * 3]; fg += rgbSmall[p * 3 + 1]; fb += rgbSmall[p * 3 + 2]; fc++; } else { br += rgbSmall[p * 3]; bg += rgbSmall[p * 3 + 1]; bb += rgbSmall[p * 3 + 2]; bc++; } }
  let ux = fc && bc ? fr / fc - br / bc : 0.299, uy = fc && bc ? fg / fc - bg / bc : 0.587, uz = fc && bc ? fb / fc - bb / bc : 0.114;
  const un = Math.hypot(ux, uy, uz) || 1; ux /= un; uy /= un; uz /= un;
  const m = R * 3 + 2, cx0 = Math.max(0, bx0 - m), cy0 = Math.max(0, by0 - m), cx1 = Math.min(W - 1, bx1 + m), cy1 = Math.min(H - 1, by1 + m), cw = cx1 - cx0 + 1, ch = cy1 - cy0 + 1;
  const guide = new Float32Array(cw * ch), pin = new Float32Array(cw * ch);
  let gmin = Infinity, gmax = -Infinity;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const i = ((cy0 + y) * W + cx0 + x) * 4, v = data[i] * ux + data[i + 1] * uy + data[i + 2] * uz; guide[y * cw + x] = v; if (v < gmin) gmin = v; if (v > gmax) gmax = v; pin[y * cw + x] = soft[(cy0 + y) * W + cx0 + x]; }
  const gs = 1 / ((gmax - gmin) || 1); for (let i = 0; i < guide.length; i++) guide[i] = (guide[i] - gmin) * gs;
  const gf = guidedFilter(guide, pin, cw, ch, R, 1e-3, opts);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const gi = (cy0 + y) * W + cx0 + x; if (!band[gi]) continue;
    let a = gf[y * cw + x]; a = a < 0 ? 0 : a > 1 ? 1 : a; a = a * a * (3 - 2 * a);
    mask[gi] = Math.round(a * 255);
  }
  return mask;
}

// ---------- remove background colour from the soft edge ----------
// Foreground colour estimation by blur fusion (Forte & Pitie, 2021): the true colour of a half-transparent edge pixel is worked out from the solid
// subject colours and the background colours around it, in two passes (wide, then narrow).
export function decontaminate(img, mask, o = {}, opts = o) {
  checkImg(img);
  const { width: w, height: h, data: d } = img, n = w * h, amount = o.amount === undefined ? 1 : Math.max(0, Math.min(1, +o.amount));
  if (!mask || mask.length < n) throw fail('Decontaminate needs a mask the same size as the picture.', 'bad-mask');
  const A = new Float32Array(n), A1 = new Float32Array(n), I = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) { A[p] = mask[p] / 255; A1[p] = 1 - A[p]; I[p * 3] = d[p * 4]; I[p * 3 + 1] = d[p * 4 + 1]; I[p * 3 + 2] = d[p * 4 + 2]; }
  const rBig = Math.max(6, Math.min(w, h) / 20), rSmall = Math.max(1.5, Math.min(w, h) / 200);
  const fusion = (F, B, r) => {
    const FA = new Float32Array(n * 3), BA = new Float32Array(n * 3);
    for (let p = 0; p < n; p++) for (let c = 0; c < 3; c++) { FA[p * 3 + c] = F[p * 3 + c] * A[p]; BA[p * 3 + c] = B[p * 3 + c] * A1[p]; }
    const bFA = gaussBuf(FA, w, h, 3, r, r, opts), bBA = gaussBuf(BA, w, h, 3, r, r, opts), bA = gaussBuf(A.slice(), w, h, 1, r, r, opts), bA1 = gaussBuf(A1.slice(), w, h, 1, r, r, opts);
    const Fo = new Float32Array(n * 3), Bo = new Float32Array(n * 3);
    for (let p = 0; p < n; p++) {
      if ((p & 0xffff) === 0) check(opts);
      const a = A[p];
      for (let c = 0; c < 3; c++) {
        const i = p * 3 + c, bf = bA[p] > 1e-4 ? bFA[i] / bA[p] : I[i], bb = bA1[p] > 1e-4 ? bBA[i] / bA1[p] : I[i];
        const f = bf + a * (I[i] - a * bf - (1 - a) * bb); Fo[i] = f < 0 ? 0 : f > 255 ? 255 : f; Bo[i] = bb;
      }
    }
    return [Fo, Bo];
  };
  const [F1, B1] = fusion(I, I, rBig), [F2] = fusion(F1, B1, rSmall);
  const out = new Uint8ClampedArray(d.length);
  for (let p = 0; p < n; p++) {
    const a = A[p], i4 = p * 4, edge = a < 1;
    out[i4 + 3] = o.keepAlpha ? d[i4 + 3] : Math.round(a * d[i4 + 3]);
    for (let c = 0; c < 3; c++) out[i4 + c] = edge ? I[p * 3 + c] + (F2[p * 3 + c] - I[p * 3 + c]) * amount : I[p * 3 + c];
  }
  progress(opts, 1);
  return { width: w, height: h, data: out };
}
