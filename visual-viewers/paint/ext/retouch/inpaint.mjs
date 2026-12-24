// Content-aware fill: PatchMatch inpainting, a JavaScript port of PyPatchMatch's inpainting (MIT, (c) 2020 Jiayuan Mao,
// https://github.com/vacancy/PyPatchMatch), which follows Younesse Andam's PatchMatch (MIT, (c) 2012) and the version of
// Xavier Philippeau. Licences: licenses/PyPatchMatch-MIT.txt and licenses/PatchMatch-younesse-MIT.txt.
//
// The hole is filled coarse to fine over an image pyramid; at each level an EM loop matches patches both ways
// (nearest-neighbour fields "source -> target" and "target -> source", found with PatchMatch's propagation and random
// search) and every pixel takes the vote of the patches covering it. Additions here: an alpha channel (premultiplied colour)
// when the picture has transparency, early termination in the patch distance (same result, much faster), progress and
// cancelling, a pyramid that stops at a sensible size, and a seeded random generator (the same input gives the same fill).
// Colour adaptation (option adapt): instead of averaging the patches' votes (which softens texture), each hole pixel
// takes the pixel its patch was matched to, and the fill is rebuilt in the gradient domain (as in "Image Melding",
// Darabi et al. 2012) with the picture around the hole as the edge: crisp texture, and where pieces from differently lit
// places meet, brightness and colour change smoothly instead of in a step.
// Pure: no DOM; runs in a worker (inpaint-worker.mjs) or on the page.
import { membrane } from './poisson.mjs?v=0';

const DIST_SCALE = 65535, SSD_SCALE = 9 * 255 * 255;
let SIM = null; // distance (0..65535) -> similarity weight
function similarity() {
  if (SIM) return SIM;
  const base = [1.0, 0.99, 0.96, 0.83, 0.38, 0.11, 0.02, 0.005, 0.0006, 0.0001, 0], n = DIST_SCALE + 1;
  SIM = new Float64Array(n);
  for (let i = 0; i < n; i++) { const t = i / n, j = Math.floor(100 * t), k = j + 1, vj = j < 11 ? base[j] : 0, vk = k < 11 ? base[k] : 0; SIM[i] = vj + (100 * t - j) * (vk - vj); }
  return SIM;
}
function rng(seed) { let a = (seed | 0) ^ 0x2545f491; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; }; }

// A picture with a hole: img (w*h*C bytes; C = 3, or 4 with premultiplied colour and alpha), mask (1 = unknown),
// gmask (1 = not part of the problem at all: neither filled nor used as a source), gradients made when needed.
class MaskedImage {
  constructor(w, h, C, img, mask, gmask = null) { this.w = w; this.h = h; this.C = C; this.img = img || new Uint8Array(w * h * C); this.mask = mask || new Uint8Array(w * h); this.g = gmask; this.gx = null; this.gy = null; }
  clone() { const m = new MaskedImage(this.w, this.h, this.C, this.img.slice(), this.mask.slice(), this.g); m.gx = this.gx && this.gx.slice(); m.gy = this.gy && this.gy.slice(); return m; }
  grads() {
    if (this.gx) return;
    const { w, h, C, img } = this, gx = this.gx = new Uint8Array(w * h * C), gy = this.gy = new Uint8Array(w * h * C), row = w * C;
    for (let i = 1; i < h - 1; i++) for (let j = C; j < row - C; j++) {
      const p = i * row + j;
      gy[p] = ((img[p + row] >> 1) - (img[p - row] >> 1)) + 128;
      gx[p] = ((img[p + C] >> 1) - (img[p - C] >> 1)) + 128;
    }
  }
  // 1 where a hole pixel lies within the patch radius p (the patch is not fully known)
  nearHole(p) {
    const { w, h, mask, g } = this, rowHit = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) { let cnt = 0; const r = y * w; const on = x => mask[r + x] && !(g && g[r + x]) ? 1 : 0;
      for (let x = 0; x < Math.min(w, p); x++) cnt += on(x);
      for (let x = 0; x < w; x++) { if (x + p < w) cnt += on(x + p); if (x - p - 1 >= 0) cnt -= on(x - p - 1); rowHit[r + x] = cnt > 0 ? 1 : 0; } }
    for (let x = 0; x < w; x++) { let cnt = 0;
      for (let y = 0; y < Math.min(h, p); y++) cnt += rowHit[y * w + x];
      for (let y = 0; y < h; y++) { if (y + p < h) cnt += rowHit[(y + p) * w + x]; if (y - p - 1 >= 0) cnt -= rowHit[(y - p - 1) * w + x]; out[y * w + x] = cnt > 0 ? 1 : 0; } }
    return out;
  }
  downsample() {
    const K = [1, 5, 10, 10, 5, 1], { w, h, C, img, mask, g } = this, nw = w >> 1, nh = h >> 1;
    const r = new MaskedImage(nw, nh, C, null, null, g ? new Uint8Array(nw * nh) : null), acc = new Array(C).fill(0);
    for (let y = 0; y < h - 1; y += 2) for (let x = 0; x < w - 1; x += 2) {
      let ksum = 0, gm = true; acc.fill(0);
      for (let dy = -2; dy <= 3; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -2; dx <= 3; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue;
          const p = yy * w + xx;
          if (!(g && g[p])) gm = false;
          if (!mask[p]) { const k = K[2 + dy] * K[2 + dx]; for (let c = 0; c < C; c++) acc[c] += img[p * C + c] * k; ksum += k; }
        } }
      const q = (y >> 1) * nw + (x >> 1);
      if (g) r.g[q] = gm ? 1 : 0;
      if (ksum > 0) { for (let c = 0; c < C; c++) r.img[q * C + c] = Math.floor(acc[c] / ksum); r.mask[q] = 0; } else r.mask[q] = 1;
    }
    return r;
  }
  upsample(nw, nh, gmask) {
    const { w, h, C, img, mask } = this, r = new MaskedImage(nw, nh, C, null, null, gmask || null);
    for (let y = 0; y < nh; y++) { const yy = Math.floor(y * h / nh);
      for (let x = 0; x < nw; x++) { const xx = Math.floor(x * w / nw), s = yy * w + xx, t = y * nw + x;
        if (gmask && gmask[t]) { r.mask[t] = 1; continue; }
        if (mask[s]) r.mask[t] = 1; else { for (let c = 0; c < C; c++) r.img[t * C + c] = img[s * C + c]; }
      } }
    return r;
  }
}

// Patch distance (PyPatchMatch's PatchSSD: colour and gradients over a (2p+1)^2 patch; unknown or outside pixels count
// as the largest difference), 0..65535. Stops early once it cannot beat `cut` (then the answer is >= cut, which is all
// the caller needs to know).
function patchDistance(S, ys, xs, T, yt, xt, p, cut = DIST_SCALE) {
  const C = S.C, Sw = S.w, Sh = S.h, Tw = T.w, Th = T.h, n = (2 * p + 1) * (2 * p + 1);
  const limit = cut >= DIST_SCALE ? Infinity : (cut + 1) * SSD_SCALE * n / DIST_SCALE;
  const Si = S.img, Ti = T.img, Sgx = S.gx, Tgx = T.gx, Sgy = S.gy, Tgy = T.gy, Sm = S.mask, Tm = T.mask, Sg = S.g, Tg = T.g;
  let dist = 0;
  for (let dy = -p; dy <= p; dy++) {
    const yys = ys + dy, yyt = yt + dy;
    if (yys <= 0 || yys >= Sh - 1 || yyt <= 0 || yyt >= Th - 1) { dist += SSD_SCALE * (2 * p + 1); if (dist > limit) return DIST_SCALE; continue; }
    const rs = yys * Sw, rt = yyt * Tw;
    for (let dx = -p; dx <= p; dx++) {
      const xxs = xs + dx, xxt = xt + dx;
      if (xxs <= 0 || xxs >= Sw - 1 || xxt <= 0 || xxt >= Tw - 1) { dist += SSD_SCALE; continue; }
      const is = rs + xxs, it = rt + xxt;
      if (Sm[is] || Tm[it] || (Sg && Sg[is]) || (Tg && Tg[it])) { dist += SSD_SCALE; continue; }
      const a = is * C, b = it * C;
      for (let c = 0; c < C; c++) { const d0 = Si[a + c] - Ti[b + c], d1 = Sgx[a + c] - Tgx[b + c], d2 = Sgy[a + c] - Tgy[b + c]; dist += d0 * d0 + d1 * d1 + d2 * d2; }
    }
    if (dist > limit) return DIST_SCALE;
  }
  const res = Math.floor(DIST_SCALE * (dist / SSD_SCALE) / n);
  return res < 0 || res > DIST_SCALE ? DIST_SCALE : res;
}

class NNF {
  constructor(source, target, p, rand) { this.S = source; this.T = target; this.p = p; this.rand = rand; this.f = new Int32Array(source.w * source.h * 3); }
  dist(ys, xs, yt, xt, cut) { return patchDistance(this.S, ys, xs, this.T, yt, xt, this.p, cut); }
  // near: 1 where the patch touches the hole; elsewhere the field is the identity (the pixel matches itself)
  randomize(reset = true, near = null, retries = 20) {
    const { S, T, f, rand } = this, w = S.w, h = S.h;
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      const q = i * w + j; if (S.g && S.g[q]) continue;
      if (near && !near[q]) { this.identity(i, j); continue; }
      let d = reset ? DIST_SCALE : f[q * 3 + 2];
      if (d < DIST_SCALE) continue;
      let it = 0, jt = 0;
      for (let t = 0; t < retries; t++) {
        it = rand() % T.h; jt = rand() % T.w;
        if (T.g && T.g[it * T.w + jt]) continue;
        d = this.dist(i, j, it, jt);
        if (d < DIST_SCALE) break;
      }
      f[q * 3] = it; f[q * 3 + 1] = jt; f[q * 3 + 2] = d;
    }
  }
  initFrom(other, near = null) {
    const { S, f } = this, w = S.w, h = S.h, ow = other.S.w, oh = other.S.h, fi = h / oh, fj = w / ow;
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      const q = i * w + j; if (S.g && S.g[q]) continue;
      if (near && !near[q]) { this.identity(i, j); continue; }
      const il = Math.floor(Math.min(i / fi, oh - 1)), jl = Math.floor(Math.min(j / fj, ow - 1)), o = (il * ow + jl) * 3;
      const yt = Math.min(this.T.h - 1, Math.floor(other.f[o] * fi)), xt = Math.min(this.T.w - 1, Math.floor(other.f[o + 1] * fj));
      f[q * 3] = yt; f[q * 3 + 1] = xt; f[q * 3 + 2] = this.dist(i, j, yt, xt);
    }
    this.randomize(false, near);
  }
  identity(i, j) { const q = (i * this.S.w + j) * 3; this.f[q] = i; this.f[q + 1] = j; this.f[q + 2] = 0; }
  minimize(passes, abort) {
    const { S, f } = this, w = S.w, h = S.h;
    while (passes--) {
      for (let i = 0; i < h; i++) { if ((i & 31) === 0) abort(); for (let j = 0; j < w; j++) { const q = i * w + j; if (S.g && S.g[q]) continue; if (f[q * 3 + 2] > 0) this.link(i, j, 1); } }
      for (let i = h - 1; i >= 0; i--) { if ((i & 31) === 0) abort(); for (let j = w - 1; j >= 0; j--) { const q = i * w + j; if (S.g && S.g[q]) continue; if (f[q * 3 + 2] > 0) this.link(i, j, -1); } }
    }
  }
  link(y, x, dir) {
    const { S, T, f, rand } = this, w = S.w, h = S.h, q = (y * w + x) * 3;
    // propagation from the neighbour above (below) and to the left (right)
    if (y - dir >= 0 && y - dir < h && !(S.g && S.g[(y - dir) * w + x])) {
      const o = ((y - dir) * w + x) * 3, yp = f[o] + dir, xp = f[o + 1];
      if (yp >= 0 && yp < T.h) { const dp = this.dist(y, x, yp, xp, f[q + 2]); if (dp < f[q + 2]) { f[q] = yp; f[q + 1] = xp; f[q + 2] = dp; } }
    }
    if (x - dir >= 0 && x - dir < w && !(S.g && S.g[y * w + x - dir])) {
      const o = (y * w + x - dir) * 3, yp = f[o], xp = f[o + 1] + dir;
      if (xp >= 0 && xp < T.w) { const dp = this.dist(y, x, yp, xp, f[q + 2]); if (dp < f[q + 2]) { f[q] = yp; f[q + 1] = xp; f[q + 2] = dp; } }
    }
    // random search in a window that halves each time
    let scale = Math.floor((Math.min(T.h, T.w) - 1) / 2);
    while (scale > 0) {
      let yp = f[q] + (rand() % (2 * scale + 1) - scale), xp = f[q + 1] + (rand() % (2 * scale + 1) - scale);
      yp = yp < 0 ? 0 : yp >= T.h ? T.h - 1 : yp; xp = xp < 0 ? 0 : xp >= T.w ? T.w - 1 : xp;
      if (T.g && T.g[yp * T.w + xp]) scale >>= 1;
      const dp = this.dist(y, x, yp, xp, f[q + 2]);
      if (dp < f[q + 2]) { f[q] = yp; f[q + 1] = xp; f[q + 2] = dp; }
      scale >>= 1;
    }
  }
}

// Fills the hole. img: RGBA bytes (w*h*4, straight alpha); hole: 1 per pixel to fill (w*h); exclude: optional 1 per pixel
// that must neither be filled nor be copied from (outside the sampling area). opts: { patch (radius, default 4), seed,
// adapt (colour adaptation), progress(0..1), aborted() -> true to stop (throws an AbortError) }. Returns RGBA bytes
// (w*h*4): the hole filled, the rest unchanged.
export function inpaint(img, w, h, hole, { exclude = null, patch = 4, seed = 1212, adapt = false, progress = null, aborted = null } = {}) {
  const N = w * h;
  let alpha = false; for (let p = 0; p < N; p++) if (img[p * 4 + 3] < 255 && !(exclude && exclude[p])) { alpha = true; break; }
  const C = alpha ? 4 : 3, src = new Uint8Array(N * C), mask = new Uint8Array(N);
  let holes = 0;
  for (let p = 0; p < N; p++) {
    const a = img[p * 4 + 3];
    if (alpha) { src[p * 4] = Math.round(img[p * 4] * a / 255); src[p * 4 + 1] = Math.round(img[p * 4 + 1] * a / 255); src[p * 4 + 2] = Math.round(img[p * 4 + 2] * a / 255); src[p * 4 + 3] = a; }
    else { src[p * 3] = img[p * 4]; src[p * 3 + 1] = img[p * 4 + 1]; src[p * 3 + 2] = img[p * 4 + 2]; }
    if (hole[p] && !(exclude && exclude[p])) { mask[p] = 1; holes++; }
  }
  const out = new Uint8ClampedArray(img);
  if (!holes) return out;
  const gm = exclude ? Uint8Array.from(exclude, v => v ? 1 : 0) : null;
  const abort = () => { if (aborted && aborted()) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' }); };
  // the pyramid (it stops once a level is small; the hole must keep some known pixels around it)
  const pyramid = [new MaskedImage(w, h, C, src, mask, gm)];
  for (let s = pyramid[0]; s.h > 2 * patch + 1 && s.w > 2 * patch + 1;) { s = s.downsample(); pyramid.push(s); }
  const unknown = m => m.mask.every((v, i) => v || (m.g && m.g[i]));
  while (pyramid.length > 1 && unknown(pyramid.at(-1))) pyramid.pop(); // nothing known left there
  const sim = similarity(), rand = rng(seed), L = pyramid.length;
  // work estimate for the progress bar: EM iterations x pixels per level
  const work = pyramid.map((m, l) => (1 + 2 * l) * m.w * m.h), total = work.reduce((a, b) => a + b, 0) || 1;
  let done = 0;
  let s2t = null, t2s = null, target = null;
  for (let level = L - 1; level >= 0; level--) {
    abort();
    const source = pyramid[level], near = source.nearHole(patch);
    source.grads();
    if (level === L - 1) {
      target = source.clone(); target.mask.fill(0); target.gx = null; target.gy = null; target.grads();
      s2t = new NNF(source, target, patch, rand); s2t.randomize(true, near);
      t2s = new NNF(target, source, patch, rand); t2s.randomize(true, near);
    } else {
      target.grads();
      const a = new NNF(source, target, patch, rand); a.initFrom(s2t, near); s2t = a;
      const b = new NNF(target, source, patch, rand); b.initFrom(t2s, near); t2s = b;
    }
    const emIters = 1 + 2 * level, nnfIters = Math.min(7, 1 + level);
    let newTarget = null;
    for (let em = 0; em < emIters; em++) {
      abort();
      if (em > 0) { s2t.T = newTarget; t2s.S = newTarget; target = newTarget; }
      for (let i = 0; i < source.h; i++) for (let j = 0; j < source.w; j++) if (!near[i * source.w + j]) { s2t.identity(i, j); t2s.identity(i, j); }
      s2t.minimize(nnfIters, abort); t2s.minimize(nnfIters, abort);
      let newSource, up = false;
      if (level >= 1 && em === emIters - 1) { newSource = pyramid[level - 1]; newTarget = target.upsample(newSource.w, newSource.h, newSource.g); up = true; }
      else { newSource = pyramid[level]; newTarget = target.clone(); }
      const vote = new Float32Array(newTarget.w * newTarget.h * (C + 1));
      selfVotes(s2t, t2s, vote, newSource, up, patch, C);
      expectation(s2t, true, vote, newSource, up, patch, sim, C);
      expectation(t2s, false, vote, newSource, up, patch, sim, C);
      maximization(newTarget, vote, C);
      newTarget.gx = null; newTarget.gy = null; newTarget.grads();
      done += work[level] / emIters;
      progress?.(Math.min(0.999, done / total));
    }
    target = newTarget;
  }
  if (adapt) stitch(t2s, pyramid[0], target, mask, C, aborted);
  // back to RGBA: only the hole changes
  for (let p = 0; p < N; p++) {
    if (!mask[p]) continue;
    if (alpha) { const a = target.img[p * 4 + 3]; out[p * 4 + 3] = a; for (let c = 0; c < 3; c++) out[p * 4 + c] = a ? Math.min(255, Math.round(target.img[p * 4 + c] * 255 / a)) : 0; }
    else { out[p * 4] = target.img[p * 3]; out[p * 4 + 1] = target.img[p * 3 + 1]; out[p * 4 + 2] = target.img[p * 3 + 2]; out[p * 4 + 3] = 255; }
  }
  progress?.(1);
  return out;
}

// Each patch votes for the pixels it covers, weighted by how well it matched.
function expectation(nnf, s2t, vote, source, up, p, sim, C) {
  const S = nnf.S, T = nnf.T, f = nnf.f, sw = S.w, sh = S.h, tw = T.w, th = T.h, V = C + 1;
  const img = source.img, m = source.mask, g = source.g, W = source.w;
  for (let i = 0; i < sh; i++) for (let j = 0; j < sw; j++) {
    const q = i * sw + j; if (S.g && S.g[q]) continue;
    const yp = f[q * 3], xp = f[q * 3 + 1], wgt = sim[f[q * 3 + 2]];
    if (wgt <= 0 || (yp === i && xp === j && f[q * 3 + 2] === 0)) continue; // matched to itself: counted in selfVotes
    for (let di = -p; di <= p; di++) {
      let ys = i + di, yt = yp + di;
      if (ys < 0 || ys >= sh || yt < 0 || yt >= th) continue;
      for (let dj = -p; dj <= p; dj++) {
        let xs = j + dj, xt = xp + dj;
        if (xs < 0 || xs >= sw || xt < 0 || xt >= tw) continue;
        if (S.g && S.g[ys * sw + xs]) continue;
        if (T.g && T.g[yt * tw + xt]) continue;
        let a = ys, b = xs, c = yt, d = xt;
        if (!s2t) { a = yt; b = xt; c = ys; d = xs; }
        if (up) {
          for (let uy = 0; uy < 2; uy++) for (let ux = 0; ux < 2; ux++) {
            const sp = (2 * a + uy) * W + (2 * b + ux); if (m[sp] || (g && g[sp])) continue;
            const tp = ((2 * c + uy) * W + (2 * d + ux)) * V, s0 = sp * C;
            for (let k = 0; k < C; k++) vote[tp + k] += img[s0 + k] * wgt;
            vote[tp + C] += wgt;
          }
        } else {
          const sp = a * W + b; if (m[sp] || (g && g[sp])) continue;
          const tp = (c * W + d) * V, s0 = sp * C;
          for (let k = 0; k < C; k++) vote[tp + k] += img[s0 + k] * wgt;
          vote[tp + C] += wgt;
        }
      }
    }
  }
}
// The votes of the patches matched to themselves (most of the picture), all at once: a pixel gets its own value once for
// every such patch covering it. Same sums as voting patch by patch, in time proportional to the picture.
function selfVotes(a, b, vote, source, up, p, C) {
  const S = a.S, w = S.w, h = S.h, g = S.g, V = C + 1, I = new Uint8Array(w * h);
  for (const nnf of [a, b]) { const f = nnf.f; for (let i = 0, q = 0; i < h; i++) for (let j = 0; j < w; j++, q++) if (!(g && g[q]) && f[q * 3] === i && f[q * 3 + 1] === j && f[q * 3 + 2] === 0) I[q]++; }
  // box sums of radius p (clipped at the edges)
  const row = new Int32Array(w * h), box = new Int32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; const r = y * w; for (let x = 0; x < Math.min(w, p); x++) s += I[r + x]; for (let x = 0; x < w; x++) { if (x + p < w) s += I[r + x + p]; if (x - p - 1 >= 0) s -= I[r + x - p - 1]; row[r + x] = s; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let y = 0; y < Math.min(h, p); y++) s += row[y * w + x]; for (let y = 0; y < h; y++) { if (y + p < h) s += row[(y + p) * w + x]; if (y - p - 1 >= 0) s -= row[(y - p - 1) * w + x]; box[y * w + x] = s; } }
  const img = source.img, m = source.mask, sg = source.g, W = source.w;
  for (let y = 0, r = 0; y < h; y++) for (let x = 0; x < w; x++, r++) {
    const cnt = box[r]; if (!cnt || (g && g[r])) continue;
    if (!up) { if (m[r] || (sg && sg[r])) continue; for (let k = 0; k < C; k++) vote[r * V + k] += img[r * C + k] * cnt; vote[r * V + C] += cnt; continue; }
    for (let uy = 0; uy < 2; uy++) for (let ux = 0; ux < 2; ux++) {
      const sp = (2 * y + uy) * W + (2 * x + ux); if (m[sp] || (sg && sg[sp])) continue;
      for (let k = 0; k < C; k++) vote[sp * V + k] += img[sp * C + k] * cnt; vote[sp * V + C] += cnt;
    }
  }
}
// Colour adaptation, sharp: each hole pixel takes the pixel its own patch was matched to (no averaging, so the texture
// stays crisp). Every pixel edge in and around the hole then gets the gradient the source has there (where two copied
// pieces meet, the gradients beside each piece's source, so the step between the pieces goes away), and Poisson's equation
// rebuilds the fill from those gradients with the picture around the hole fixed: brightness and colour flow smoothly
// from the surroundings. Solved in the hole's box only.
function stitch(t2s, source, F, hole, C, aborted) {
  const W = F.w, H = F.h, f = t2s.f, S = source.img, m = source.mask, Fi = F.img;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hole[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(W - 1, x1 + 1); y1 = Math.min(H - 1, y1 + 1);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, N = w * h, G = (x, y) => (y0 + y) * W + x0 + x; // box pixel -> picture pixel
  const known = q => !m[q], from = new Int32Array(N), val = new Float32Array(N * C), inside = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x, q = G(x, y);
    if (!hole[q]) { from[k] = q; for (let c = 0; c < C; c++) val[k * C + c] = S[q * C + c]; continue; }
    inside[k] = 1;
    const sq = f[q * 3] * W + f[q * 3 + 1];
    if (sq >= 0 && known(sq)) { from[k] = sq; for (let c = 0; c < C; c++) val[k * C + c] = S[sq * C + c]; }
    else { from[k] = -1; for (let c = 0; c < C; c++) val[k * C + c] = Fi[q * C + c]; }
  }
  // the gradient wanted on each edge (k, k + step in the box; step in the picture sp): forward differences
  const gx = new Float32Array(N * C), gy = new Float32Array(N * C), want = new Float64Array(C);
  const edge = (k, r, sp, E) => {
    const a = from[k], b = from[r]; let n = 0; want.fill(0);
    if (a >= 0 && (sp === 1 ? (a % W) + 1 < W : a + W < W * H) && known(a + sp)) { n++; for (let c = 0; c < C; c++) want[c] += S[(a + sp) * C + c] - S[a * C + c]; }
    if (b >= 0 && (sp === 1 ? b % W > 0 : b - W >= 0) && known(b - sp)) { n++; for (let c = 0; c < C; c++) want[c] += S[b * C + c] - S[(b - sp) * C + c]; }
    if (n) for (let c = 0; c < C; c++) E[k * C + c] = want[c] / n;
    else for (let c = 0; c < C; c++) E[k * C + c] = val[r * C + c] - val[k * C + c];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    if (x + 1 < w && (inside[k] || inside[k + 1])) edge(k, k + 1, 1, gx);
    if (y + 1 < h && (inside[k] || inside[k + w])) edge(k, k + w, W, gy);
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
    for (let c = 0; c < C; c++) { const v = val[k * C + c]; Fi[q * C + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
  }
  if (C === 4) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { // premultiplied colour may not exceed alpha
    const k = y * w + x; if (!inside[k]) continue;
    const q = G(x, y) * 4, al = Fi[q + 3]; for (let c = 0; c < 3; c++) if (Fi[q + c] > al) Fi[q + c] = al;
  }
}
function maximization(T, vote, C) {
  const V = C + 1;
  for (let p = 0; p < T.w * T.h; p++) {
    if (T.g && T.g[p]) continue;
    const ws = vote[p * V + C];
    if (ws > 0) { for (let k = 0; k < C; k++) { const v = vote[p * V + k] / ws; T.img[p * C + k] = v < 0 ? 0 : v > 255 ? 255 : Math.floor(v); } }
    T.mask[p] = 0;
  }
}
