// Auto-align photos of the same scene (hand-held shots, a bracketed series). Coarse-to-fine: a brute-force search on a tiny copy finds the rough shift / turn / zoom,
// then Gauss-Newton (Lucas-Kanade) on locally normalised images refines it level by level. Local normalisation (subtract the local mean, divide by the local
// contrast) makes the match ignore brightness and exposure differences; a robust weight ignores things that moved.
// A transform { dx, dy, angle, scale } moves a picture onto the reference:  p' = scale * R(angle) * (p - c) + c + (dx, dy),  c = the picture's centre,
// R = the usual rotation (angle in degrees, positive = clockwise on screen).
import { check, checkImg, resizeArea, makeLayer, fail, progress } from './util.mjs?v=f3f2b050';
import { reduce } from './pyramid.mjs?v=5f707777';
import { gaussBuf } from '../fx/core.mjs?v=7a922d3f';

const RAD = Math.PI / 180;
function grayOf(l, maxSide) {
  let im = { width: l.width, height: l.height, data: l.data }, f = 1;
  if (Math.max(l.width, l.height) > maxSide) { f = Math.max(l.width, l.height) / maxSide; im = resizeArea(im, Math.round(l.width / f), Math.round(l.height / f)); }
  const n = im.width * im.height, g = new Float32Array(n), v = new Uint8Array(n);
  for (let p = 0; p < n; p++) { const i = p * 4; g[p] = 0.299 * im.data[i] + 0.587 * im.data[i + 1] + 0.114 * im.data[i + 2]; v[p] = im.data[i + 3] > 0 ? 1 : 0; }
  return { g, v, w: im.width, h: im.height, f: l.width / im.width };
}
// local normalisation: (g - mean) / (local deviation + floor)
function normalise(g, w, h, sigma) {
  const m = gaussBuf(g.slice(), w, h, 1, sigma, sigma), dev = new Float32Array(g.length);
  for (let i = 0; i < g.length; i++) { const e = g[i] - m[i]; dev[i] = e * e; }
  const s = gaussBuf(dev, w, h, 1, sigma, sigma), out = new Float32Array(g.length);
  for (let i = 0; i < g.length; i++) out[i] = (g[i] - m[i]) / Math.sqrt(s[i] + 9);   // 9: a deviation of 3 grey levels counts as "flat"
  return out;
}
function levelsOf(G) {
  const L = []; let g = G.g, v = G.v, w = G.w, h = G.h;
  for (;;) {
    L.push({ w, h, n: normalise(g, w, h, 5), g, v });
    if (Math.min(w, h) < 56) break;
    const g2 = reduce(g, w, h, 1), w2 = (w + 1) >> 1, h2 = (h + 1) >> 1, v2 = new Uint8Array(w2 * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) v2[y * w2 + x] = v[Math.min(h - 1, 2 * y) * w + Math.min(w - 1, 2 * x)];
    g = g2; v = v2; w = w2; h = h2;
  }
  return L;
}
const bil = (a, w, h, u, v) => {            // continuous coordinates, pixel i centre at i + 0.5; returns NaN outside
  const x = u - 0.5, y = v - 0.5;
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
  const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
  return (a[y0 * w + x0] * (1 - fx) + a[y0 * w + x1] * fx) * (1 - fy) + (a[y1 * w + x0] * (1 - fx) + a[y1 * w + x1] * fx) * fy;
};
// params: [tx, ty, theta(rad), s]: reference point q maps to the source at p = c + s R(theta) (q - c) + t
function ncc(R, S, par, raw) {
  const RA = raw ? R.g : R.n, SA = raw ? S.g : S.n;
  const { w, h } = R, cx = w / 2, cy = h / 2, c = Math.cos(par[2]) * par[3], s = Math.sin(par[2]) * par[3];
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const q = y * w + x; if (!R.v[q]) continue;
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, v = bil(SA, S.w, S.h, cx + c * dx - s * dy + par[0], cy + s * dx + c * dy + par[1]); if (v !== v) continue;
    const a = RA[q]; n++; sa += a; sb += v; saa += a * a; sbb += v * v; sab += a * v;
  }
  if (n < w * h * 0.25) return -1;
  const va = saa - sa * sa / n, vb = sbb - sb * sb / n; return va > 1e-6 && vb > 1e-6 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : -1;
}
function refine(R, S, par, free, iters) {          // Gauss-Newton on the sum of squared differences, free = which of the 4 parameters may move
  const { w, h } = R, cx = w / 2, cy = h / 2, gx = new Float32Array(w * h), gy = new Float32Array(w * h), Sn = S.n, sw = S.w, sh = S.h;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = y * sw + x; gx[i] = (Sn[y * sw + Math.min(sw - 1, x + 1)] - Sn[y * sw + Math.max(0, x - 1)]) / 2; }
  const gxS = gx, gyS = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) gyS[y * sw + x] = (Sn[Math.min(sh - 1, y + 1) * sw + x] - Sn[Math.max(0, y - 1) * sw + x]) / 2;
  let lambda = 1e-3, prevCost = Infinity;
  const idx = [0, 1, 2, 3].filter(k => free[k]), m = idx.length;
  for (let it = 0; it < iters; it++) {
    const th = par[2], s = par[3], c = Math.cos(th), sn = Math.sin(th), H = new Float64Array(m * m), g = new Float64Array(m), J = new Float64Array(4);
    let cost = 0, cnt = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const q = y * w + x; if (!R.v[q]) continue;
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, u = cx + s * (c * dx - sn * dy) + par[0], v = cy + s * (sn * dx + c * dy) + par[1];
      const val = bil(Sn, sw, sh, u, v); if (val !== val) continue;
      const Gx = bil(gxS, sw, sh, u, v), Gy = bil(gyS, sw, sh, u, v), e = R.n[q] - val, wgt = 1 / (1 + e * e);   // robust (Cauchy) weight: things that moved count less
      J[0] = Gx; J[1] = Gy; J[2] = Gx * s * (-sn * dx - c * dy) + Gy * s * (c * dx - sn * dy); J[3] = (Gx * (c * dx - sn * dy) + Gy * (sn * dx + c * dy)) * s;    // d/d(log s)
      cost += wgt * e * e; cnt++;
      for (let a = 0; a < m; a++) { const ja = J[idx[a]] * wgt; g[a] += ja * e; for (let b = a; b < m; b++) H[a * m + b] += ja * J[idx[b]]; }
    }
    if (cnt < w * h * 0.2) return false;
    for (let a = 0; a < m; a++) for (let b = 0; b < a; b++) H[a * m + b] = H[b * m + a];
    cost /= cnt;
    if (cost > prevCost) lambda = Math.min(1e4, lambda * 10); else lambda = Math.max(1e-6, lambda * 0.3);
    prevCost = Math.min(prevCost, cost);
    const A = new Float64Array(m * (m + 1));
    for (let a = 0; a < m; a++) { for (let b = 0; b < m; b++) A[a * (m + 1) + b] = H[a * m + b] * (a === b ? 1 + lambda : 1); A[a * (m + 1) + m] = g[a]; }
    for (let a = 0; a < m; a++) {                                  // Gauss-Jordan
      let p = a; for (let r = a + 1; r < m; r++) if (Math.abs(A[r * (m + 1) + a]) > Math.abs(A[p * (m + 1) + a])) p = r;
      if (Math.abs(A[p * (m + 1) + a]) < 1e-12) return true;
      if (p !== a) for (let b = 0; b <= m; b++) { const t = A[a * (m + 1) + b]; A[a * (m + 1) + b] = A[p * (m + 1) + b]; A[p * (m + 1) + b] = t; }
      for (let r = 0; r < m; r++) if (r !== a) { const f = A[r * (m + 1) + a] / A[a * (m + 1) + a]; for (let b = a; b <= m; b++) A[r * (m + 1) + b] -= f * A[a * (m + 1) + b]; }
    }
    let step = 0;
    for (let a = 0; a < m; a++) {
      const dlt = A[a * (m + 1) + m] / A[a * (m + 1) + a], k = idx[a];
      if (k === 3) { par[3] *= Math.exp(Math.max(-0.2, Math.min(0.2, dlt))); } else par[k] += Math.max(-8, Math.min(8, dlt));
      step += Math.abs(dlt) * (k === 2 ? w / 2 : k === 3 ? w / 2 : 1);
    }
    if (step < 1e-3) break;
  }
  return true;
}
export function alignOne(refL, srcL, o = {}, opts = o) {
  const allow = o.allow || 'move+rotate', rot = allow.includes('rotate'), scl = allow.includes('scale');
  const maxSide = Math.max(200, o.maxSide || 900);
  const f0 = Math.max(srcL.width, srcL.height) > maxSide ? Math.max(srcL.width, srcL.height) / maxSide : 1;
  const mk = l => { const G = grayOf(l, Math.max(l.width, l.height) / f0); return levelsOf(G); };
  const LR = mk(refL), LS = mk(srcL), top = Math.min(LR.length, LS.length) - 1;
  const best = { par: [0, 0, 0, 1], score: -2 }, R = LR[top], S = LS[top];
  const angles = rot ? [-24, -20, -16, -12, -8, -4, 0, 4, 8, 12, 16, 20, 24] : [0], scales = scl ? [0.88, 0.94, 1, 1.06, 1.12] : [1];
  const rx = Math.ceil(R.w * 0.5), ry = Math.ceil(R.h * 0.5);
  for (const A of angles) for (const sc of scales) {
    check(opts);
    for (let ty = -ry; ty <= ry; ty++) for (let tx = -rx; tx <= rx; tx++) {
      const sco = ncc(R, S, [tx, ty, A * RAD, sc], true); if (sco > best.score) { best.score = sco; best.par = [tx, ty, A * RAD, sc]; }
    }
  }
  const par = best.par.slice(), free = [true, true, rot, scl];
  for (let l = top; l >= 0; l--) {
    check(opts);
    const Rl = LR[l], Sl = LS[l];
    refine(Rl, Sl, par, free, l === top ? 40 : l === 0 ? 25 : 18);
    if (l > 0) { par[0] *= 2; par[1] *= 2; }
  }
  const finalScore = ncc(LR[0], LS[0], par);
  // reference -> source (par, at the working size, factor f = srcL.width / LS[0].w) turned round into source -> reference
  const f = srcL.width / LS[0].w, th = par[2], s = par[3], ti = -th, si = 1 / s, tx = par[0] * f, ty = par[1] * f;
  const dx = -si * (Math.cos(ti) * tx - Math.sin(ti) * ty), dy = -si * (Math.sin(ti) * tx + Math.cos(ti) * ty);
  return { dx, dy, angle: ti / RAD, scale: si, score: finalScore };
}
// Align every layer to layers[reference]. Layers are expected to be photos of the same size; a different size is put top-left on the reference.
export function align(layers, o = {}, opts = o) {
  if (!Array.isArray(layers) || layers.length < 2) throw fail('Choose at least two pictures to line up.', 'few-layers');
  const ref = Math.max(0, Math.min(layers.length - 1, (o.reference | 0)));
  for (const l of layers) checkImg(l);
  const out = [];
  layers.forEach((l, i) => {
    check(opts); progress(opts, i / layers.length);
    if (i === ref) { out.push({ dx: 0, dy: 0, angle: 0, scale: 1, score: 1 }); return; }
    out.push(alignOne(layers[ref], l, o, opts));
  });
  progress(opts, 1);
  return out;
}
// Move / turn / scale a layer by a transform from align(). The result has the same size and place as the layer; what comes in from outside is transparent.
export function applyAlign(layer, t, opts) {
  checkImg(layer);
  const { width: w, height: h, data: d } = layer, out = new Uint8ClampedArray(d.length), cx = w / 2, cy = h / 2, a = -(t.angle || 0) * RAD, si = 1 / (t.scale || 1), c = Math.cos(a) * si, s = Math.sin(a) * si;
  const dx0 = t.dx || 0, dy0 = t.dy || 0;
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    for (let x = 0; x < w; x++) {
      const qx = x + 0.5 - cx - dx0, qy = y + 0.5 - cy - dy0, u = cx + c * qx - s * qy - 0.5, v = cy + s * qx + c * qy - 0.5;   // source pixel index coordinates
      if (u < -0.5 || v < -0.5 || u > w - 0.5 || v > h - 0.5) continue;
      const uu = u < 0 ? 0 : u > w - 1 ? w - 1 : u, vv = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
      const x0 = uu | 0, y0 = vv | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = uu - x0, fy = vv - y0;
      const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
      const w00 = (1 - fx) * (1 - fy) * d[i00 + 3], w10 = fx * (1 - fy) * d[i10 + 3], w01 = (1 - fx) * fy * d[i01 + 3], w11 = fx * fy * d[i11 + 3], ws = w00 + w10 + w01 + w11, o = (y * w + x) * 4;
      if (ws <= 0) continue;
      out[o] = (d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11) / ws; out[o + 1] = (d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11) / ws; out[o + 2] = (d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11) / ws; out[o + 3] = ws;
    }
  }
  const r = makeLayer(layer.name, layer.x, layer.y, w, h, out); r.opacity = layer.opacity ?? 1; r.visible = layer.visible !== false; r.blend = layer.blend || 'normal';
  return r;
}
