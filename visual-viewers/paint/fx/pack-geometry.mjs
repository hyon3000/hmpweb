// The geometry effect pack: the code of the effects listed in pack-geometry.meta.mjs.
// Distortions here; pixel / retro / cell looks in pack-geometry-pixel.mjs; palettes and dithering in pack-geometry-quantize.mjs.
// Helpers come from core.mjs (warp, makeNoise, gaussBuf, ...) and blur.mjs (medianData).
import { warp, clone, gaussBuf, makeNoise, luma, clamp, eachRow, check } from './core.mjs?v=7a922d3f';
import { impl as pixel } from './pack-geometry-pixel.mjs?v=3919f0ef';

const TAU = Math.PI * 2, rad = d => d * Math.PI / 180, mod = (a, n) => ((a % n) + n) % n;
// 32-bit view of a picture's pixels (copies first when the array does not start on a 4-byte boundary)
const u32 = d => (d.byteOffset % 4 ? new Uint32Array(Uint8Array.from(d).buffer) : new Uint32Array(d.buffer, d.byteOffset, d.length >> 2));
const tri = t => (2 / Math.PI) * Math.asin(Math.sin(t));

// ---------- Other: grow / shrink (van Herk running max or min along rows; the pad value never wins, so edges are simply extended) ----------
function runRows(src, dst, w, h, r, isMax, opts) {
  if (r <= 0) { dst.set(src); return; }
  const k = 2 * r + 1, L = w + 2 * r, id = isMax ? 0 : 255, pad = new Uint8Array(L), g = new Uint8Array(L), s = new Uint8Array(L);
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    pad.fill(id); pad.set(src.subarray(y * w, y * w + w), r);
    for (let i = 0; i < L; i++) { const v = pad[i]; g[i] = i % k === 0 ? v : (isMax ? (v > g[i - 1] ? v : g[i - 1]) : (v < g[i - 1] ? v : g[i - 1])); }
    for (let i = L - 1; i >= 0; i--) { const v = pad[i]; s[i] = i === L - 1 || (i + 1) % k === 0 ? v : (isMax ? (v > s[i + 1] ? v : s[i + 1]) : (v < s[i + 1] ? v : s[i + 1])); }
    const o = y * w;
    for (let x = 0; x < w; x++) { const a = s[x], b = g[x + 2 * r]; dst[o + x] = isMax ? (a > b ? a : b) : (a < b ? a : b); }
  }
}
function transpose(src, w, h) { const o = new Uint8Array(src.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = src[y * w + x]; return o; }
function spread(img, r, shape, isMax, opts) {
  const { width: w, height: h, data: d } = img, n = w * h, out = new Uint8ClampedArray(d), id = isMax ? 0 : 255;
  const plane = new Uint8Array(n), tmp = new Uint8Array(n);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) plane[i] = d[i * 4 + 3] === 0 ? id : d[i * 4 + c];
    let res;
    if (shape === 'square') {
      runRows(plane, tmp, w, h, r, isMax, opts);
      const t = transpose(tmp, w, h), t2 = new Uint8Array(n); runRows(t, t2, h, w, r, isMax, opts); res = transpose(t2, h, w);
    } else {
      res = new Uint8Array(n).fill(id);
      const byWidth = new Map();
      for (let dy = -r; dy <= r; dy++) { const hw = Math.floor(Math.sqrt(r * r - dy * dy) + 1e-9); if (!byWidth.has(hw)) byWidth.set(hw, []); byWidth.get(hw).push(dy); }
      for (const [hw, dys] of byWidth) {
        runRows(plane, tmp, w, h, hw, isMax, opts);
        for (const dy of dys) for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y++) {
          const a = y * w, b = (y + dy) * w;
          if (isMax) for (let x = 0; x < w; x++) { if (tmp[b + x] > res[a + x]) res[a + x] = tmp[b + x]; }
          else for (let x = 0; x < w; x++) { if (tmp[b + x] < res[a + x]) res[a + x] = tmp[b + x]; }
        }
      }
    }
    for (let i = 0; i < n; i++) if (d[i * 4 + 3] !== 0) out[i * 4 + c] = res[i];
  }
  return { width: w, height: h, data: out };
}

export function parseKernel(s) {            // 25 numbers, any separators; anything else gives the "change nothing" kernel
  const id = new Float64Array(25); id[12] = 1;
  const parts = String(s == null ? '' : s).split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 25) return id;
  const v = parts.map(Number);
  if (v.some(x => !Number.isFinite(x))) return id;
  return Float64Array.from(v, x => clamp(x, -9999, 9999));
}

export const impl = {
  ...pixel,

  // ---------- Distort ----------
  kaleidoscope(img, p, opts) {
    const { width: w, height: h } = img, cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), seg = TAU / p.segments, rot = rad(p.rotation), z = 100 / p.zoom;
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
      if (r === 0) return;
      const th = Math.atan2(dy, dx) - rot;
      let t = th - seg * Math.floor(th / seg);
      if (t > seg / 2) t = seg - t;
      const a = t + rot;
      o[0] = cx + z * r * Math.cos(a); o[1] = cy + z * r * Math.sin(a);
    }, opts);
  },

  mirror(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), s32 = u32(d), o32 = new Uint32Array(out.buffer);
    const ax = Math.round(p.axis / 100 * w), ay = Math.round(p.axis / 100 * h), m = p.mode;
    const fx = x => { if (m === 'left to right' || m === 'four ways') return x < ax ? x : 2 * ax - 1 - x; if (m === 'right to left') return x >= w - ax ? x : 2 * (w - ax) - 1 - x; return x; };
    const fy = y => { if (m === 'top to bottom' || m === 'four ways') return y < ay ? y : 2 * ay - 1 - y; if (m === 'bottom to top') return y >= h - ay ? y : 2 * (h - ay) - 1 - y; return y; };
    const xs = new Int32Array(w); for (let x = 0; x < w; x++) xs[x] = clamp(fx(x), 0, w - 1);
    eachRow(h, opts, y => { const r = clamp(fy(y), 0, h - 1) * w, o = y * w; for (let x = 0; x < w; x++) o32[o + x] = s32[r + xs[x]]; });
    return { width: w, height: h, data: out };
  },

  shear(img, p, opts) {
    const { width: w, height: h } = img, side = p.direction === 'sideways', len = side ? h : w, amt = p.amount / 100 * 0.25 * (side ? w : h), wrap = p.edges === 'wrap around', span = side ? w : h;
    const f = t => (p.curve === 'arc' ? Math.sin(Math.PI * t) : p.curve === 'S' ? 2 * (3 * t * t - 2 * t * t * t) - 1 : Math.sin(2 * TAU * t));
    return warp(img, (x, y, o) => {
      const t = len > 1 ? (side ? y : x) / (len - 1) : 0, sh = amt * f(t);
      if (side) o[0] = wrap ? mod(x - sh, span) : x - sh; else o[1] = wrap ? mod(y - sh, span) : y - sh;
    }, opts);
  },

  zigzag(img, p, opts) {
    const { width: w, height: h } = img, cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), Rm = Math.max(1, Math.hypot(w, h) / 2), A = p.amount / 100, k = TAU * p.ridges / Rm, amp = A * 0.06 * Rm * Math.min(1, 12 / p.ridges + 0.3);
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
      if (r === 0) return;
      if (p.style === 'around centre') {
        const a = A * 0.8 * Math.sin(k * r) * Math.max(0, 1 - r / Rm), c = Math.cos(a), s = Math.sin(a);
        o[0] = cx + dx * c - dy * s; o[1] = cy + dx * s + dy * c;
      } else {
        const rr = r + (p.style === 'pond ripples' ? amp * Math.sin(k * r) * (1 - 0.5 * r / Rm) : amp * tri(k * r)), f = rr / r;
        o[0] = cx + dx * f; o[1] = cy + dy * f;
      }
    }, opts);
  },

  displace(img, p, opts) {
    const { width: w, height: h, data: d } = img, hs = p.hscale, vs = p.vscale;
    if (p.source === 'noise') {
      const nx = makeNoise(p.seed * 2 + 1), ny = makeNoise(p.seed * 2 + 2), sc = p.noiseSize;
      return warp(img, (x, y, o) => { o[0] = x + hs * 2 * nx.fbm(x / sc, y / sc, 3); o[1] = y + vs * 2 * ny.fbm(x / sc + 31.7, y / sc + 17.3, 3); }, opts);
    }
    let m = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) m[i] = luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) / 255 - 0.5;
    if (p.smooth > 0.3) m = gaussBuf(m, w, h, 1, p.smooth, p.smooth, opts);
    return warp(img, (x, y, o) => { const v = m[y * w + x] * 2; o[0] = x + hs * v; o[1] = y + vs * v; }, opts);
  },

  droste(img, p, opts) {
    const { width: w, height: h } = img, cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), R0 = Math.max(1, Math.min(w, h) / 2), L = Math.log(p.shrink), a = p.arms * L / TAU, rot = rad(p.rotation);
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy);
      if (r < 1e-6) return;
      const th = Math.atan2(dy, dx), u = mod(Math.log(r / R0) - a * (th + rot), L), rs = R0 * Math.exp(u - L);
      o[0] = cx + rs * Math.cos(th); o[1] = cy + rs * Math.sin(th);
    }, opts);
  },

  // ---------- Other ----------
  offset(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), s32 = u32(d), o32 = new Uint32Array(out.buffer);
    const dx = p.x, dy = p.y, m = p.edges, xs = new Int32Array(w);
    for (let x = 0; x < w; x++) { const sx = x - dx; xs[x] = m === 'wrap around' ? mod(sx, w) : (sx < 0 || sx >= w) && m === 'transparent' ? -1 : clamp(sx, 0, w - 1); }
    eachRow(h, opts, y => {
      const sy = y - dy, o = y * w;
      if (m === 'transparent' && (sy < 0 || sy >= h)) return;
      const r = (m === 'wrap around' ? mod(sy, h) : clamp(sy, 0, h - 1)) * w;
      for (let x = 0; x < w; x++) if (xs[x] >= 0) o32[o + x] = s32[r + xs[x]];
    });
    return { width: w, height: h, data: out };
  },
  maximum(img, p, opts) { return spread(img, p.radius, p.shape, true, opts); },
  minimum(img, p, opts) { return spread(img, p.radius, p.shape, false, opts); },

  'custom-kernel'(img, p, opts) {
    const { width: w, height: h, data: d } = img, K = parseKernel(p.kernel), out = new Uint8ClampedArray(d.length), taps = [];
    let sum = 0;
    for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) { const v = K[j * 5 + i]; sum += v; if (v !== 0) taps.push([i - 2, j - 2, v]); }
    const sc = p.scale === 0 ? (Math.abs(sum) > 1e-9 ? sum : 1) : p.scale, off = p.offset, nt = taps.length;
    const tdx = Int32Array.from(taps, t => t[0]), tdy = Int32Array.from(taps, t => t[1]), twt = Float64Array.from(taps, t => t[2] / sc);
    const xs = new Int32Array(w + 4); for (let i = 0; i < w + 4; i++) xs[i] = clamp(i - 2, 0, w - 1);
    const rowBase = new Int32Array(nt);
    eachRow(h, opts, y => {
      for (let t = 0; t < nt; t++) rowBase[t] = clamp(y + tdy[t], 0, h - 1) * w;
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        for (let t = 0; t < nt; t++) { const q = (rowBase[t] + xs[x + 2 + tdx[t]]) * 4, k = twt[t]; r += d[q] * k; g += d[q + 1] * k; b += d[q + 2] * k; }
        const o = (y * w + x) * 4;
        out[o] = r + off; out[o + 1] = g + off; out[o + 2] = b + off; out[o + 3] = d[o + 3];
      }
    });
    return { width: w, height: h, data: out };
  },

  seamless(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), hx = p.direction !== 'up-down only', hy = p.direction !== 'sideways only';
    const ox = hx ? Math.floor(w / 2) : 0, oy = hy ? Math.floor(h / 2) : 0, bw = Math.max(1, p.blend / 100 * (w - 1) / 2), bh = Math.max(1, p.blend / 100 * (h - 1) / 2);
    const ramp = (v, b) => { const t = clamp(v / b, 0, 1); return t * t * (3 - 2 * t); };
    const wx = new Float64Array(w); for (let x = 0; x < w; x++) wx[x] = hx ? ramp(Math.min(x, w - 1 - x), bw) : 1;
    eachRow(h, opts, y => {
      const wy = hy ? ramp(Math.min(y, h - 1 - y), bh) : 1, sy = mod(y + oy, h);
      for (let x = 0; x < w; x++) {
        const k = wx[x] * wy, i = (y * w + x) * 4, j = (sy * w + mod(x + ox, w)) * 4;
        if (k >= 1) { out[i] = d[i]; out[i + 1] = d[i + 1]; out[i + 2] = d[i + 2]; out[i + 3] = d[i + 3]; continue; }
        const a0 = d[i + 3] * k, a1 = d[j + 3] * (1 - k), a = a0 + a1;
        if (a <= 0) continue;
        out[i] = (d[i] * a0 + d[j] * a1) / a; out[i + 1] = (d[i + 1] * a0 + d[j + 1] * a1) / a; out[i + 2] = (d[i + 2] * a0 + d[j + 2] * a1) / a; out[i + 3] = a;
      }
    });
    return { width: w, height: h, data: out };
  },
};
