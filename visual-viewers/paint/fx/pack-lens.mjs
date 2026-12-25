// The lens effect pack: the code of the effects listed in pack-lens.meta.mjs. Helpers come from core.mjs and the other filter files.
// Private helpers here (nothing existing gives them): shrink/grow/gblur (Gaussian at 1/k size for big radii), varBlur (per-pixel blur radius
// from a map, blended between blur levels), lens kernel (polygon/disc convolution with row prefix sums), shifted bilinear copy, small tone mix.
import { gaussBuf, toPremul, fromPremul, clamp, luma, rng, hash2, makeNoise, eachRow, check, clone, parseColor, warp, rgb2hsl } from './core.mjs?v=7a922d3f';
import { impl as noiseImpl } from './noise.mjs?v=b7103246';

const SM = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const RAD = Math.PI / 180;
const u8 = n => new Uint8ClampedArray(n);

// ---- scale helpers on interleaved float buffers ----
function shrink(f, w, h, k, nch, opts) {
  const w2 = Math.ceil(w / k), h2 = Math.ceil(h / k), o = new Float32Array(w2 * h2 * nch);
  eachRow(h, opts, y => {
    const ob = ((y / k) | 0) * w2 * nch, fb = y * w * nch;
    for (let x = 0; x < w; x++) { const ox = ob + ((x / k) | 0) * nch, fx = fb + x * nch; for (let c = 0; c < nch; c++) o[ox + c] += f[fx + c]; }
  });
  for (let Y = 0; Y < h2; Y++) {
    const ch = Math.min(k, h - Y * k);
    for (let X = 0; X < w2; X++) { const inv = 1 / (Math.min(k, w - X * k) * ch), i = (Y * w2 + X) * nch; for (let c = 0; c < nch; c++) o[i + c] *= inv; }
  }
  return { data: o, w: w2, h: h2 };
}
// bilinear enlargement of a w2*h2 buffer (made by shrink with factor k) back to w*h
function grow(lo, w2, h2, k, w, h, nch, opts, need) {
  const o = new Float32Array(w * h * nch), x0 = new Int32Array(w), x1 = new Int32Array(w), fx = new Float32Array(w);
  for (let x = 0; x < w; x++) { let s = (x + 0.5) / k - 0.5; s = s < 0 ? 0 : s > w2 - 1 ? w2 - 1 : s; const a = s | 0; x0[x] = a * nch; x1[x] = Math.min(a + 1, w2 - 1) * nch; fx[x] = s - a; }
  eachRow(h, opts, y => {
    if (need && !need[y]) return;
    let s = (y + 0.5) / k - 0.5; s = s < 0 ? 0 : s > h2 - 1 ? h2 - 1 : s;
    const a = s | 0, fy = s - a, ra = a * w2 * nch, rb = Math.min(a + 1, h2 - 1) * w2 * nch, ob = y * w * nch;
    for (let x = 0; x < w; x++) {
      const t = fx[x], i0 = x0[x], i1 = x1[x], d = ob + x * nch;
      for (let c = 0; c < nch; c++) { const top = lo[ra + i0 + c] + (lo[ra + i1 + c] - lo[ra + i0 + c]) * t, bot = lo[rb + i0 + c] + (lo[rb + i1 + c] - lo[rb + i0 + c]) * t; o[d + c] = top + (bot - top) * fy; }
    }
  });
  return o;
}
// Gaussian of a float buffer (new buffer back). Big sigmas run at 1/k size, so a huge radius stays cheap.
function gblur(f, w, h, sigma, nch, opts, need) {
  if (sigma <= 0.3) return f.slice();
  if (sigma <= 2 || Math.min(w, h) < 8) return gaussBuf(f.slice(), w, h, nch, sigma, sigma, opts);
  let k = 1; while (sigma / k > 1.9 && Math.min(w, h) / (k * 2) >= 4) k *= 2;
  const lo = shrink(f, w, h, k, nch, opts), b = gaussBuf(lo.data, lo.w, lo.h, nch, sigma / k, sigma / k, opts);
  return grow(b, lo.w, lo.h, k, w, h, nch, opts, need);
}
const toU8 = (f, n) => fromPremul(f, u8(n));
const buf8 = img => u8(img.data.length);
const rgbaFrom = (img, data) => ({ width: img.width, height: img.height, data });

// ---- blur whose radius changes per pixel: sig = Float32 map of sigma per pixel (px) ----
function varBlur(img, sig, maxSigma, opts) {
  const { width: w, height: h, data: d } = img, n = w * h;
  if (!(maxSigma > 0.3)) return clone(img);
  const f = toPremul(d), lv = [0];
  for (let s = 1.5; ; s *= 2) { if (s >= maxSigma * 0.999) { lv.push(maxSigma); break; } lv.push(s); }
  const rmn = new Float32Array(h).fill(Infinity), rmx = new Float32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0, p = y * w; x < w; x++, p++) { const s = sig[p]; if (s < rmn[y]) rmn[y] = s; if (s > rmx[y]) rmx[y] = s; }
  const acc = new Float32Array(f.length), L = lv.length, need = new Uint8Array(h);
  for (let k = 0; k < L; k++) {
    const lo = k > 0 ? lv[k - 1] : -1, hi = k < L - 1 ? lv[k + 1] : Infinity, mid = lv[k];
    let any = false; for (let y = 0; y < h && !any; y++) if (rmx[y] > lo && rmn[y] < hi) any = true;
    if (!any) continue;
    check(opts);
    for (let y = 0; y < h; y++) need[y] = rmx[y] > lo && rmn[y] < hi ? 1 : 0;
    const B = k === 0 ? f : gblur(f, w, h, mid, 4, opts, need);
    for (let y = 0; y < h; y++) {
      if (!(rmx[y] > lo && rmn[y] < hi)) continue;
      for (let x = 0, p = y * w, i = p * 4; x < w; x++, p++, i += 4) {
        const s = sig[p]; let t = 0;
        if (s >= mid) { if (k < L - 1) { if (s < hi) t = (hi - s) / (hi - mid); } else t = 1; }
        else if (k > 0 && s > lo) t = (s - lo) / (mid - lo);
        if (t > 0) { acc[i] += B[i] * t; acc[i + 1] += B[i + 1] * t; acc[i + 2] += B[i + 2] * t; acc[i + 3] += B[i + 3] * t; }
      }
    }
  }
  return rgbaFrom(img, toU8(acc, d.length));
}


// weight 0..1 for "small bright spot": above the threshold AND clearly brighter than its surroundings (so big clouds and walls are left alone)
function specMask(f, w, h, thr, opts) {
  const n = w * h, l = new Float32Array(n), m = new Float32Array(n);
  for (let q = 0, i = 0; q < n; q++, i += 4) { const a = f[i + 3]; l[q] = a > 0 ? luma(f[i], f[i + 1], f[i + 2]) * 255 / a : 0; }
  const loc = gblur(l, w, h, 5, 1, opts);
  for (let q = 0; q < n; q++) m[q] = SM((l[q] - thr) / Math.max(1, (255 - thr) * 0.5 + 6)) * SM((l[q] - loc[q] - 20) / 50);
  return m;
}

// ---- small saturation / contrast mix on straight RGBA, in place (toy colours) ----
function toneMix(d, sat, con, opts, h, w) {
  if (sat <= 0 && con <= 0) return;
  const s = 1 + sat, c = 1 + con;
  eachRow(h, opts, y => {
    for (let i = y * w * 4, e = i + w * 4; i < e; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2], l = luma(r, g, b);
      d[i] = 128 + (l + (r - l) * s - 128) * c; d[i + 1] = 128 + (l + (g - l) * s - 128) * c; d[i + 2] = 128 + (b - l) * s * c + (l - 128) * c;
    }
  });
}

// ---- tilt-shift ----
function tiltShift(img, p, opts) {
  const { width: w, height: h } = img, S = Math.min(w, h), sig = new Float32Array(w * h);
  const a = p.angle * RAD, nx = -Math.sin(a), ny = Math.cos(a), cx = p.center.x * w, cy = p.center.y * h;
  const half = p.size / 100 * S / 2, tr = Math.max(1e-3, p.transition / 100 * S);
  eachRow(h, opts, y => { for (let x = 0; x < w; x++) { const dd = Math.abs((x + 0.5 - cx) * nx + (y + 0.5 - cy) * ny); sig[y * w + x] = p.blur * SM((dd - half) / tr); } });
  const o = varBlur(img, sig, p.blur, opts);
  toneMix(o.data, p.saturation / 100 * 0.8, p.contrast / 100 * 0.35, opts, h, w);
  return o;
}
// ---- iris blur ----
function irisBlur(img, p, opts) {
  const { width: w, height: h } = img, S = Math.min(w, h), sig = new Float32Array(w * h);
  const a = p.angle * RAD, ca = Math.cos(a), sa = Math.sin(a), cx = p.center.x * w, cy = p.center.y * h;
  const rx = Math.max(1, p.size / 100 * S / 2), ry = Math.max(1, rx * p.roundness / 100), fe = Math.max(0.001, p.feather / 100);
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, u = (dx * ca + dy * sa) / rx, v = (-dx * sa + dy * ca) / ry, r = Math.sqrt(u * u + v * v);
      sig[y * w + x] = p.blur * SM((r - (1 - fe)) / (2 * fe));
    }
  });
  return varBlur(img, sig, p.blur, opts);
}
// ---- field blur ----
function fieldBlur(img, p, opts) {
  const { width: w, height: h } = img, sig = new Float32Array(w * h);
  const x1 = p.p1.x * w, y1 = p.p1.y * h, ex = p.p2.x * w - x1, ey = p.p2.y * h - y1, L2 = ex * ex + ey * ey;
  const mx = Math.max(p.amount1, p.amount2);
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      const t = L2 < 1e-6 ? 0 : clamp(((x + 0.5 - x1) * ex + (y + 0.5 - y1) * ey) / L2, 0, 1);
      sig[y * w + x] = p.amount1 + (p.amount2 - p.amount1) * t;
    }
  });
  return varBlur(img, sig, mx, opts);
}

// ---- lens blur: convex kernel (disc / polygon), each kernel row is a span summed through row prefix sums ----
function kernelRows(shape, r, rot) {
  const nv = shape === 'hexagon' ? 6 : shape === 'octagon' ? 8 : 0, poly = [];
  for (let i = 0; i < nv; i++) { const a = rot + i * 2 * Math.PI / nv; poly.push([Math.cos(a) * r, Math.sin(a) * r]); }
  const span = y => {                                     // [left, right] of the shape on the line at height y, or null
    if (!nv) { const t = r * r - y * y; if (t <= 0) return null; const s = Math.sqrt(t); return [-s, s]; }
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < nv; i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % nv];
      if ((ay <= y && by > y) || (by <= y && ay > y)) { const x = ax + (y - ay) / (by - ay) * (bx - ax); if (x < lo) lo = x; if (x > hi) hi = x; }
    }
    return hi > lo ? [lo, hi] : null;
  };
  const rows = [], m = Math.ceil(r + 0.5), sub = [-0.375, -0.125, 0.125, 0.375];
  for (let dy = -m; dy <= m; dy++) {
    let wsum = 0, lsum = 0;
    for (const s of sub) { const sp = span(dy + s); if (sp) { wsum += sp[1] - sp[0]; lsum += (sp[1] - sp[0]) * sp[0]; } }
    if (wsum <= 1e-6) continue;
    rows.push({ dy, l: lsum / wsum + 0.5, wd: wsum / 4 });
  }
  return rows;
}
function convolveKernel(f, w, h, rows, opts) {           // f: premultiplied Float32 RGBA, edges extended
  let tot = 0; for (const r of rows) tot += r.wd;
  const P = Math.ceil(Math.max(...rows.map(r => Math.abs(r.l) + r.wd))) + 3, W2 = w + 2 * P, stride = (W2 + 1) * 4, C = new Float64Array(stride * h);
  eachRow(h, opts, y => {
    const b = y * stride, s = y * w * 4; let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
    for (let i = 0; i < W2; i++) {
      const x = i < P ? 0 : i >= P + w ? w - 1 : i - P, j = s + x * 4, o = b + (i + 1) * 4;
      r0 += f[j]; g0 += f[j + 1]; b0 += f[j + 2]; a0 += f[j + 3];
      C[o] = r0; C[o + 1] = g0; C[o + 2] = b0; C[o + 3] = a0;
    }
  }, 0, 0.3);
  const kn = rows.length, dys = new Int32Array(kn), ia = new Int32Array(kn), fa = new Float64Array(kn), ib = new Int32Array(kn), fb = new Float64Array(kn);
  rows.forEach((r, j) => { dys[j] = r.dy; const a = r.l, b = r.l + r.wd; ia[j] = Math.floor(a); fa[j] = a - ia[j]; ib[j] = Math.floor(b); fb[j] = b - ib[j]; });
  const out = new Float32Array(f.length), inv = 1 / tot;
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, bl = 0, al = 0;
      for (let j = 0; j < kn; j++) {
        let yy = y + dys[j]; yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
        const base = yy * stride, A = base + (x + P + ia[j]) * 4, B = base + (x + P + ib[j]) * 4, ga = 1 - fa[j], gb = 1 - fb[j];
        r += gb * C[B] + fb[j] * C[B + 4] - ga * C[A] - fa[j] * C[A + 4];
        g += gb * C[B + 1] + fb[j] * C[B + 5] - ga * C[A + 1] - fa[j] * C[A + 5];
        bl += gb * C[B + 2] + fb[j] * C[B + 6] - ga * C[A + 2] - fa[j] * C[A + 6];
        al += gb * C[B + 3] + fb[j] * C[B + 7] - ga * C[A + 3] - fa[j] * C[A + 7];
      }
      const o = (y * w + x) * 4; out[o] = r * inv; out[o + 1] = g * inv; out[o + 2] = bl * inv; out[o + 3] = al * inv;
    }
  }, 0.3, 1);
  return out;
}
function lensBlur(img, p, opts) {
  const { width: w, height: h, data: d } = img, R = p.radius;
  let res;
  if (R < 0.5) res = clone(img);
  else {
    const f = toPremul(d), gain = p.brightness * 0.12;
    if (gain > 0) { const m = specMask(f, w, h, p.threshold, opts); for (let q = 0, i = 0; q < m.length; q++, i += 4) if (m[q] > 0) { const g = 1 + gain * m[q]; f[i] *= g; f[i + 1] *= g; f[i + 2] *= g; } }
    let k = Math.max(1, Math.ceil(R / 6));
    while (k < 64 && (w * h) / (k * k) * (2 * R / k + 1) > 2.5e7) k++;
    const lo = k > 1 ? shrink(f, w, h, k, 4, opts) : { data: f, w, h };
    const rows = kernelRows(p.shape, R / k, p.rotation * RAD), o = convolveKernel(lo.data, lo.w, lo.h, rows, opts);
    const full = k > 1 ? grow(o, lo.w, lo.h, k, w, h, 4, opts) : o;
    for (let i = 0; i < full.length; i += 4) {                         // roll bright discs off smoothly instead of a hard clip
      const a = full[i + 3]; if (a <= 0) continue;
      const sc = 255 / a;
      for (let c = 0; c < 3; c++) { const v = full[i + c] * sc; if (v > 200) full[i + c] = (200 + 55 * (1 - Math.exp(-(v - 200) / 55))) / sc; }
    }
    res = rgbaFrom(img, toU8(full, d.length));
  }
  if (p.noise > 0) return noiseImpl['add-noise'](res, { amount: p.noise * 0.5, distribution: 'gaussian', mono: true, seed: p.seed }, opts);
  return res;
}

// ---- motion trail: copies shifted by constant fractional offsets (cheap bilinear) ----
function motionTrail(img, p, opts) {
  const { width: w, height: h, data: d } = img;
  if (p.distance < 0.5 || p.strength <= 0) return clone(img);
  const f = toPremul(d), n = p.count, a = p.angle * RAD, ux = Math.cos(a), uy = -Math.sin(a), gam = 1 + p.fade / 25;
  const wts = []; let sw = 0;
  for (let k = 1; k <= n; k++) { const t = Math.pow(1 - (k - 1) / n, gam); wts.push(t); sw += t; }
  const sc = (p.strength / 50) / sw; for (let k = 0; k < n; k++) wts[k] *= sc;
  const lighter = p.mode === 'lighter', acc = f.slice(), xa = new Int32Array(w), xb = new Int32Array(w);
  let tw = 1;
  for (let k = 1; k <= n; k++) {
    const dist = p.distance * k / n, sx = -ux * dist, sy = -uy * dist;     // copy k sits behind the picture: sample from further along -direction... shifts by +dist
    const ix = Math.floor(sx), fx = sx - ix, iy = Math.floor(sy), fy = sy - iy, wt = wts[k - 1];
    for (let x = 0; x < w; x++) { xa[x] = clamp(x + ix, 0, w - 1) * 4; xb[x] = clamp(x + ix + 1, 0, w - 1) * 4; }
    eachRow(h, opts, y => {
      const ra = clamp(y + iy, 0, h - 1) * w * 4, rb = clamp(y + iy + 1, 0, h - 1) * w * 4, o = y * w * 4;
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 4; c++) {
          const t = f[ra + xa[x] + c] + (f[ra + xb[x] + c] - f[ra + xa[x] + c]) * fx, b = f[rb + xa[x] + c] + (f[rb + xb[x] + c] - f[rb + xa[x] + c]) * fx, v = (t + (b - t) * fy) * wt;
          const i = o + x * 4 + c;
          if (lighter) { if (v > acc[i]) acc[i] = v; } else acc[i] += v;
        }
      }
    }, (k - 1) / n, k / n);
    tw += wt;
  }
  if (!lighter) { const inv = 1 / tw; for (let i = 0; i < acc.length; i++) acc[i] *= inv; }
  return rgbaFrom(img, toU8(acc, d.length));
}

// ---- glow family ----
function straightAt(S, i, out) { const a = S[i + 3]; if (a <= 0.01) { out[0] = out[1] = out[2] = 0; return; } const k = 255 / a; out[0] = S[i] * k; out[1] = S[i + 1] * k; out[2] = S[i + 2] * k; }
function orton(img, p, opts) {
  const { width: w, height: h, data: d } = img;
  if (p.amount <= 0) return clone(img);
  const f = toPremul(d), g = Math.pow(2, p.exposure);
  for (let i = 0; i < f.length; i += 4) { f[i] = Math.min(f[i] * g, f[i + 3]); f[i + 1] = Math.min(f[i + 1] * g, f[i + 3]); f[i + 2] = Math.min(f[i + 2] * g, f[i + 3]); }
  const S = gblur(f, w, h, p.radius, 4, opts), o = buf8(img), k = p.amount / 100, sat = 1 + p.saturation / 100 * 0.8, c = [0, 0, 0], e = [0, 0, 0];
  eachRow(h, opts, y => {
    for (let i = y * w * 4, end = i + w * 4; i < end; i += 4) {
      const a = d[i + 3]; o[i + 3] = a; if (a === 0) continue;
      straightAt(S, i, c); straightAt(f, i, e);
      // sharp overexposed copy and blurred copy stacked, then mixed back over the original
      const m = [0, 1, 2].map(j => 0.35 * e[j] + 0.65 * c[j]), l = luma(m[0], m[1], m[2]);
      for (let j = 0; j < 3; j++) { const v = l + (m[j] - l) * sat; o[i + j] = d[i + j] + (v - d[i + j]) * k; }
    }
  });
  return rgbaFrom(img, o);
}
function softFocus(img, p, opts) {
  const { width: w, height: h, data: d } = img;
  if (p.amount <= 0 || p.radius < 0.3) return clone(img);
  const S = gblur(toPremul(d), w, h, p.radius, 4, opts), o = buf8(img), k = p.amount / 100, hl = p.glow / 100, c = [0, 0, 0];
  eachRow(h, opts, y => {
    for (let i = y * w * 4, end = i + w * 4; i < end; i += 4) {
      o[i + 3] = d[i + 3]; if (d[i + 3] === 0) continue;
      straightAt(S, i, c);
      for (let j = 0; j < 3; j++) { const s = c[j], lit = s > d[i + j] ? s : d[i + j], m = s + (lit - s) * hl; o[i + j] = d[i + j] + (m - d[i + j]) * k; }
    }
  });
  return rgbaFrom(img, o);
}
function bloom(img, p, opts) {
  const { width: w, height: h, data: d } = img, n = w * h;
  if (p.intensity <= 0) return clone(img);
  const t = p.threshold, f = toPremul(d);
  for (let i = 0; i < f.length; i += 4) {                              // keep only what is brighter than the threshold (soft knee)
    const a = f[i + 3]; if (a <= 0) { f[i] = f[i + 1] = f[i + 2] = 0; continue; }
    const l = luma(f[i], f[i + 1], f[i + 2]) * 255 / a, k = l <= t ? 0 : SM((l - t) / Math.max(1, (255 - t) * 0.5 + 8)) * 1;
    f[i] *= k; f[i + 1] *= k; f[i + 2] *= k;
  }
  const A = gblur(f, w, h, p.radius, 4, opts), B = gblur(f, w, h, p.radius * 0.33, 4, opts), tint = parseColor(p.tint, [255, 255, 255]), o = buf8(img), g = p.intensity / 100 * 1.3;
  const tr = tint[0] / 255, tg = tint[1] / 255, tb = tint[2] / 255;
  eachRow(h, opts, y => {
    for (let i = y * w * 4, end = i + w * 4; i < end; i += 4) {
      o[i + 3] = d[i + 3];
      const ga = 0.6 * A[i] + 0.4 * B[i], gg = 0.6 * A[i + 1] + 0.4 * B[i + 1], gb = 0.6 * A[i + 2] + 0.4 * B[i + 2];
      o[i] = softAdd(d[i], ga * g * tr);
      o[i + 1] = softAdd(d[i + 1], gg * g * tg); o[i + 2] = softAdd(d[i + 2], gb * g * tb);
    }
  });
  return rgbaFrom(img, o);
}
// add light with a screen-like roll-off so the sum never clips hard
const softAdd = (v, add) => (add <= 0 ? v : 255 - (255 - v) * Math.exp(-add / 255 * 1.4));

function anamorphic(img, p, opts) {
  const { width: w, height: h, data: d } = img;
  if (p.intensity <= 0) return clone(img);
  const f = toPremul(d), m = specMask(f, w, h, p.threshold, opts);
  for (let q = 0, i = 0; q < m.length; q++, i += 4) { const k = m[q]; f[i] *= k; f[i + 1] *= k; f[i + 2] *= k; }
  const th = p.thickness, s1 = Math.max(0.3, p.length / 2.2), s2 = Math.max(0.3, p.length / 6);
  const A = gaussBuf(f.slice(), w, h, 4, s1, th, opts), B = gaussBuf(f, w, h, 4, s2, th, opts);
  const tint = parseColor(p.tint, [74, 125, 255]), o = buf8(img), g = p.intensity / 100 * Math.max(1, p.length) / 35;
  // a streak is normalised by its length; scale back up so a small highlight still gives a visible line
  const tr = tint[0] / 255, tg = tint[1] / 255, tb = tint[2] / 255;
  eachRow(h, opts, y => {
    for (let i = y * w * 4, end = i + w * 4; i < end; i += 4) {
      o[i + 3] = d[i + 3];
      const l = (0.55 * A[i + 1] + 0.45 * B[i + 1]) * g, l0 = (0.55 * A[i] + 0.45 * B[i]) * g, l2 = (0.55 * A[i + 2] + 0.45 * B[i + 2]) * g, m = (l + l0 + l2) / 3;
      o[i] = softAdd(d[i], m * tr + (l0 - m) * 0.2); o[i + 1] = softAdd(d[i + 1], m * tg); o[i + 2] = softAdd(d[i + 2], m * tb + (l2 - m) * 0.2);
    }
  });
  return rgbaFrom(img, o);
}

// ---- light leak: warm glows from the edges, built at low resolution and screened on ----
function lightLeak(img, p, opts) {
  const { width: w, height: h, data: d } = img;
  if (p.intensity <= 0) return clone(img);
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 360)), lw = Math.ceil(w / k), lh = Math.ceil(h / k), M = Math.max(w, h);
  const r = rng(p.seed * 31 + 7), noise = makeNoise(p.seed + 101), blobs = [], warm = p.warmth / 100;
  for (let i = 0; i < p.count; i++) {
    const side = Math.floor(r() * 4), u = r(), out = (r() - 0.35) * 0.1;
    const cx = side === 0 ? out * w : side === 1 ? (1 - out) * w : u * w, cy = side === 2 ? out * h : side === 3 ? (1 - out) * h : u * h;
    const hue = r() < 0.7 ? 8 + r() * 45 * (0.4 + warm) : 330 + r() * 25, size = (0.25 + r() * 0.45) * p.size / 100 * M;
    const al = side < 2 ? Math.PI / 2 : 0, rgb = hslFast(hue, 0.95, 0.5 + 0.1 * r());
    blobs.push({ cx, cy, sa: size * 0.55, sb: size * (1.1 + r() * 0.6), ca: Math.cos(al + (r() - 0.5) * 0.8), sn: Math.sin(al + (r() - 0.5) * 0.8), rgb, amp: 0.55 + r() * 0.6, ph: r() * 50 });
  }
  const L = new Float32Array(lw * lh * 3);
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const X = (x + 0.5) * k, Y = (y + 0.5) * k; let R = 0, G = 0, B = 0;
    for (const b of blobs) {
      const dx = X - b.cx, dy = Y - b.cy, u = (dx * b.ca + dy * b.sn) / b.sb, v = (-dx * b.sn + dy * b.ca) / b.sa, q = u * u + v * v;
      if (q > 14) continue;
      const wv = Math.exp(-0.5 * q) * b.amp * (0.78 + 0.45 * noise.fbm(X / M * 3 + b.ph, Y / M * 3, 3));
      R += wv * b.rgb[0]; G += wv * b.rgb[1]; B += wv * b.rgb[2];
    }
    const i = (y * lw + x) * 3; L[i] = R; L[i + 1] = G; L[i + 2] = B;
  }
  const o = buf8(img), gi = p.intensity / 100 * 2.2, x0 = new Int32Array(w), x1 = new Int32Array(w), fx = new Float32Array(w);
  for (let x = 0; x < w; x++) { let s = (x + 0.5) / k - 0.5; s = s < 0 ? 0 : s > lw - 1 ? lw - 1 : s; const a = s | 0; x0[x] = a * 3; x1[x] = Math.min(a + 1, lw - 1) * 3; fx[x] = s - a; }
  eachRow(h, opts, y => {
    let s = (y + 0.5) / k - 0.5; s = s < 0 ? 0 : s > lh - 1 ? lh - 1 : s;
    const a = s | 0, fy = s - a, ra = a * lw * 3, rb = Math.min(a + 1, lh - 1) * lw * 3;
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      o[i + 3] = d[i + 3];
      for (let c = 0; c < 3; c++) {
        const t = L[ra + x0[x] + c] + (L[ra + x1[x] + c] - L[ra + x0[x] + c]) * fx[x], b = L[rb + x0[x] + c] + (L[rb + x1[x] + c] - L[rb + x0[x] + c]) * fx[x];
        const add = Math.min(1, (t + (b - t) * fy) * gi);                    // screen
        o[i + c] = 255 - (255 - d[i + c]) * (1 - add);
      }
    }
  });
  return rgbaFrom(img, o);
}
function hslFast(h, s, l) { const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, i = Math.floor(((h % 360) + 360) % 360 / 60); const t = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][i % 6]; return [t[0] + m, t[1] + m, t[2] + m]; }

// ---- chromatic aberration: red and blue samples move in opposite radial directions ----
function chromatic(img, p, opts) {
  const { width: w, height: h, data: d } = img, o = buf8(img);
  const cx = p.center.x * w, cy = p.center.y * h, rmax = Math.max(1, Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)));
  const samp = (x, y, c, fallback) => {
    x = x < 0 ? 0 : x > w - 1 ? w - 1 : x; y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
    const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
    const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
    const w00 = (1 - fx) * (1 - fy) * d[i00 + 3], w10 = fx * (1 - fy) * d[i10 + 3], w01 = (1 - fx) * fy * d[i01 + 3], w11 = fx * fy * d[i11 + 3], s = w00 + w10 + w01 + w11;
    return s <= 0.001 ? fallback : (d[i00 + c] * w00 + d[i10 + c] * w10 + d[i01 + c] * w01 + d[i11 + c] * w11) / s;
  };
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, dx = x + 0.5 - cx, dy = y + 0.5 - cy, r = Math.hypot(dx, dy) || 1, s = p.amount * Math.pow(r / rmax, p.falloff), ux = dx / r * s, uy = dy / r * s;
      o[i] = samp(x + 0.5 - ux - 0.5, y - uy, 0, d[i]); o[i + 1] = d[i + 1]; o[i + 2] = samp(x + ux, y + uy, 2, d[i + 2]); o[i + 3] = d[i + 3];
    }
  });
  return rgbaFrom(img, o);
}

// ---- glitch ----
function glitch(img, p, opts) {
  const { width: w, height: h, data: d } = img, r = rng(p.seed * 977 + 13);
  let cur = u8(d.length); cur.set(d);
  const row = u8(w * 4);
  for (let s = 0; s < p.slices; s++) {                                     // slice shifts: a band of rows slides sideways (wraps)
    const y0 = Math.floor(r() * h), bh = Math.max(1, Math.floor(r() * r() * h * 0.12) + 1), sh = Math.round((r() * 2 - 1) * p.shift / 100 * w);
    for (let y = y0; y < Math.min(h, y0 + bh); y++) {
      if (sh === 0) break;
      const b = y * w * 4; row.set(cur.subarray(b, b + w * 4));
      for (let x = 0; x < w; x++) { const sx = ((x - sh) % w + w) % w; cur[b + x * 4] = row[sx * 4]; cur[b + x * 4 + 1] = row[sx * 4 + 1]; cur[b + x * 4 + 2] = row[sx * 4 + 2]; cur[b + x * 4 + 3] = row[sx * 4 + 3]; }
    }
  }
  for (let k = 0; k < p.blocks; k++) {                                     // corrupted blocks
    const bw = Math.max(1, Math.floor((0.03 + r() * 0.22) * w)), bh = Math.max(1, Math.floor((0.01 + r() * 0.06) * h));
    const x0 = Math.floor(r() * Math.max(1, w - bw + 1)), y0 = Math.floor(r() * Math.max(1, h - bh + 1)), mode = Math.floor(r() * 4);
    const sx = clamp(x0 + Math.round((r() * 2 - 1) * w * 0.25), 0, Math.max(0, w - bw)), sy = clamp(y0 + Math.round((r() * 2 - 1) * h * 0.08), 0, Math.max(0, h - bh));
    const tmp = u8(bw * bh * 4);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const s = ((sy + y) * w + sx + x) * 4, t = (y * bw + x) * 4; tmp[t] = cur[s]; tmp[t + 1] = cur[s + 1]; tmp[t + 2] = cur[s + 2]; tmp[t + 3] = cur[s + 3]; }
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const t = (y * bw + x) * 4, q = ((y0 + y) * w + x0 + x) * 4, a = tmp[t + 3];
      if (mode === 0) { cur[q] = tmp[t]; cur[q + 1] = tmp[t + 1]; cur[q + 2] = tmp[t + 2]; }
      else if (mode === 1) { cur[q] = tmp[t + 1]; cur[q + 1] = tmp[t + 2]; cur[q + 2] = tmp[t]; }
      else if (mode === 2) { cur[q] = 255 - tmp[t]; cur[q + 1] = 255 - tmp[t + 1]; cur[q + 2] = 255 - tmp[t + 2]; }
      else { const t0 = x * 4; cur[q] = tmp[t0]; cur[q + 1] = tmp[t0 + 1]; cur[q + 2] = tmp[t0 + 2]; }   // smear: the block repeats its first row
      cur[q + 3] = a || cur[q + 3];
    }
  }
  if (p.noise > 0) {                                                       // horizontal noise lines
    const n = Math.round(p.noise / 100 * h * 0.04) + 1;
    for (let k = 0; k < n; k++) {
      const y = Math.floor(r() * h), len = Math.floor((0.1 + r() * 0.8) * w), x0 = Math.floor(r() * (w - len + 1)), v = r() < 0.5 ? 255 : 0, a = 0.25 + r() * 0.5;
      for (let x = x0; x < x0 + len; x++) { const i = (y * w + x) * 4; if (cur[i + 3] === 0) continue; cur[i] += (v - cur[i]) * a; cur[i + 1] += (v - cur[i + 1]) * a; cur[i + 2] += (v - cur[i + 2]) * a; }
    }
  }
  const s = Math.round(p.split / 100 * w), o = buf8(img);                  // RGB split: red left, blue right (edges extended)
  eachRow(h, opts, y => {
    const b = y * w * 4;
    for (let x = 0; x < w; x++) {
      const xr = clamp(x - s, 0, w - 1), xb = clamp(x + s, 0, w - 1), i = b + x * 4;
      o[i] = cur[b + xr * 4]; o[i + 1] = cur[i + 1]; o[i + 2] = cur[b + xb * 4 + 2]; o[i + 3] = cur[i + 3];
    }
  });
  return rgbaFrom(img, o);
}

// ---- VHS: luma/chroma separated, chroma smeared sideways, rows wobble, noise lines ----
function vhs(img, p, opts) {
  const { width: w, height: h, data: d } = img, n = w * h, r = rng(p.seed * 53 + 5);
  const Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n);
  for (let q = 0, i = 0; q < n; q++, i += 4) { const R = d[i], G = d[i + 1], B = d[i + 2], l = luma(R, G, B); Y[q] = l; U[q] = (B - l) * 0.565; V[q] = (R - l) * 0.713; }
  const sc = w / 640, bl = p.bleed / 100 * 8 * sc, Yb = p.softness > 0.2 ? gaussBuf(Y, w, h, 1, p.softness * sc, 0, opts) : Y;
  const Ub = bl > 0.3 ? gaussBuf(U, w, h, 1, bl, 0, opts) : U, Vb = bl > 0.3 ? gaussBuf(V, w, h, 1, bl, 0, opts) : V;
  const o = buf8(img), nz = makeNoise(p.seed + 3), off = Math.round(p.bleed / 100 * 3 * sc);
  const band = r() * 0.5 + 0.35, bandW = 0.06 + r() * 0.05, wob = p.wobble / 100;
  const dxRow = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    const fy = y / h, b = Math.exp(-Math.pow((fy - band) / bandW, 2));
    dxRow[y] = wob * sc * (8 * nz(y * 0.07, 0.5) + 5 * Math.sin(y * 0.021 + p.seed) + 40 * b * nz(y * 0.4, 9) + (fy > 0.94 ? (fy - 0.94) * 600 * nz(y * 0.9, 4) : 0));
  }
  const lineAmt = p.lines / 100, staticAmt = p.noise / 100 * 80;
  eachRow(h, opts, y => {
    const rr = rng(p.seed * 7919 + y * 104729 + 11), sh = dxRow[y], si = Math.floor(sh), sf = sh - si;
    const streak = rr() < lineAmt * 0.03 ? 30 + rr() * 70 : 0, rb = y * w;
    for (let x = 0; x < w; x++) {
      const xa = clamp(x - si, 0, w - 1), xb = clamp(x - si - 1, 0, w - 1);
      const yy = Yb[rb + xa] + (Yb[rb + xb] - Yb[rb + xa]) * sf;
      const cu = clamp(xa - off, 0, w - 1), cv = clamp(xb - off, 0, w - 1);
      const u = Ub[rb + cu] + (Ub[rb + cv] - Ub[rb + cu]) * sf, v = Vb[rb + cu] + (Vb[rb + cv] - Vb[rb + cu]) * sf;
      const nse = staticAmt > 0 ? (rr() - 0.5) * staticAmt : 0, st = streak ? streak * (rr() * 0.6 + 0.4) * (x > w * 0.2 ? 1 : 0.3) : 0;
      const L = (yy - 128) * 0.92 + 128 + 4 + nse + st;
      const i = (rb + x) * 4, a = d[(rb + xa) * 4 + 3];
      const R = L + 1.403 * v, B = L + 1.77 * u;
      o[i] = R; o[i + 2] = B; o[i + 1] = (L - 0.299 * R - 0.114 * B) / 0.587; o[i + 3] = a;
    }
  });
  return rgbaFrom(img, o);
}

// ---- CRT ----
function crt(img, p, opts) {
  const { width: w, height: h } = img;
  const k = p.curvature / 100 * 0.35;
  const src = k > 0.001 ? warp(img, (x, y, o) => {
    const nx = (x + 0.5) / w * 2 - 1, ny = (y + 0.5) / h * 2 - 1, r2 = (nx * nx + ny * ny) / 2, s = (1 + k * r2) / (1 + k);
    o[0] = (nx * s + 1) / 2 * w - 0.5; o[1] = (ny * s + 1) / 2 * h - 0.5;
  }, opts) : img;
  const d = src.data, o = buf8(img), period = p.lineSize || Math.max(3, Math.round(h / 160)), cell = Math.max(1, Math.round(period / 3));
  let gl = null;
  if (p.bloom > 0) {
    const f = toPremul(d);
    for (let i = 0; i < f.length; i += 4) { const a = f[i + 3]; if (a <= 0) continue; const l = luma(f[i], f[i + 1], f[i + 2]) * 255 / a, t = SM((l - 120) / 135); f[i] *= t; f[i + 1] *= t; f[i + 2] *= t; }
    gl = gblur(f, w, h, Math.max(1.5, period * 0.9), 4, opts);
  }
  const sl = p.scanlines / 100, mk = p.mask / 100, bg = p.bloom / 100 * 0.9, comp = 1 + sl * 0.25 + mk * 0.35;
  eachRow(h, opts, y => {
    const ph = ((y + 0.5) / period) % 1, line = 1 - sl * Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * ph), 1.2) * 1.0;
    const ny = (y + 0.5) / h * 2 - 1;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, ch = Math.floor(x / cell) % 3, nx = (x + 0.5) / w * 2 - 1, edge = k > 0 ? 1 - 0.55 * Math.pow((nx * nx + ny * ny) / 2, 2.2) * (0.4 + 2 * k) : 1;
      for (let c = 0; c < 3; c++) {
        let v = d[i + c]; if (gl) v += gl[i + c] * bg;
        const m = 1 - mk * (c === ch ? 0 : 0.7);
        o[i + c] = v * line * m * comp * edge;
      }
      o[i + 3] = d[i + 3];
    }
  });
  return rgbaFrom(img, o);
}

// ---- pixel sorting ----
function pixelSort(img, p, opts) {
  const { width: w, height: h, data: d } = img, o = clone(img), o32 = new Uint32Array(o.data.buffer), n = w * h;
  const key = new Uint16Array(n);                                          // 0..4080 (16 steps per grey level)
  for (let q = 0, i = 0; q < n; q++, i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2]; let v;
    switch (p.by) {
      case 'hue': v = rgb2hsl(r, g, b)[0] / 360 * 255; break;
      case 'saturation': v = rgb2hsl(r, g, b)[1] * 255; break;
      case 'red': v = r; break; case 'green': v = g; break; case 'blue': v = b; break;
      default: v = luma(r, g, b);
    }
    key[q] = Math.round(clamp(v, 0, 255) * 16);
  }
  const lo = Math.round(Math.min(p.lower, p.upper) * 16), hi = Math.round(Math.max(p.lower, p.upper) * 16);
  const horiz = p.direction.startsWith('left') || p.direction.startsWith('right'), rev = p.direction.startsWith('right') || p.direction.startsWith('bottom');
  const lines = horiz ? h : w, len = horiz ? w : h, step = horiz ? 1 : w, lineStep = horiz ? w : 1;
  const tmp = new Float64Array(len), pix = new Uint32Array(len), src32 = new Uint32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  eachRow(lines, opts, L => {
    const base = L * lineStep;
    let t = 0;
    while (t < len) {
      const at = q => base + (rev ? len - 1 - q : q) * step;
      const inRun = q => { const j = at(q); return d[j * 4 + 3] > 0 && key[j] >= lo && key[j] <= hi; };
      if (!inRun(t)) { t++; continue; }
      let e = t; while (e < len && inRun(e)) e++;
      const m = e - t;
      if (m > 1) {
        for (let q = 0; q < m; q++) { const j = at(t + q); tmp[q] = key[j] * 4194304 + q; pix[q] = src32[j]; }
        const view = tmp.subarray(0, m); view.sort();
        for (let q = 0; q < m; q++) o32[at(t + q)] = pix[view[q] % 4194304];
      }
      t = e;
    }
  });
  return o;
}

export const impl = {
  'tilt-shift': tiltShift,
  'lens-blur': lensBlur,
  'iris-blur': irisBlur,
  'field-blur': fieldBlur,
  'motion-trail': motionTrail,
  'orton': orton,
  'soft-focus': softFocus,
  'light-leak': lightLeak,
  'bloom': bloom,
  'anamorphic-streaks': anamorphic,
  'chromatic-aberration': chromatic,
  'glitch': glitch,
  'vhs': vhs,
  'crt': crt,
  'pixel-sort': pixelSort,
};
