// Shared helpers of the Paint filter library: colours, random numbers, blur primitives, sampling, distance transform.
// Pictures are { width, height, data: Uint8ClampedArray } RGBA, NOT premultiplied. Nothing here changes its input.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp8 = v => (v < 0 ? 0 : v > 255 ? 255 : v);
export const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

export function parseColor(c, fallback = [0, 0, 0]) {
  if (Array.isArray(c)) return [c[0] | 0, c[1] | 0, c[2] | 0];
  if (typeof c !== 'string') return fallback.slice();
  let s = c.trim().replace(/^#/, '');
  if (s.length === 3) s = s.replace(/./g, m => m + m);
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s)) return fallback.slice();
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function rng(seed) {                 // mulberry32, repeatable
  let a = (seed | 0) ^ 0x9e3779b9;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.gauss = () => { let u = 0; while (u === 0) u = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next()); };
  return next;
}
export function hash2(x, y, seed) {          // stateless integer hash -> 0..1
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function blank(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
export function clone(img) { return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }; }

export function abortError() { const e = new Error('Cancelled'); e.name = 'AbortError'; return e; }
export function check(opts) { if (opts && opts.signal && opts.signal.aborted) throw abortError(); }
// Visit rows 0..h-1, checking for cancel and reporting progress every strip of rows.
export function eachRow(h, opts, fn, lo = 0, hi = 1, strip = 64) {
  for (let y = 0; y < h; y++) {
    if (y % strip === 0) { check(opts); if (opts && opts.onProgress) opts.onProgress(lo + (hi - lo) * y / h); }
    fn(y);
  }
}

// ---- premultiplied float working copy ----
export function toPremul(data) {
  const n = data.length, f = new Float32Array(n);
  for (let i = 0; i < n; i += 4) { const a = data[i + 3], k = a / 255; f[i] = data[i] * k; f[i + 1] = data[i + 1] * k; f[i + 2] = data[i + 2] * k; f[i + 3] = a; }
  return f;
}
export function fromPremul(f, out) {
  const n = f.length;
  for (let i = 0; i < n; i += 4) {
    const a = f[i + 3];
    if (a <= 0.0001) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
    const k = 255 / a;
    out[i] = f[i] * k; out[i + 1] = f[i + 1] * k; out[i + 2] = f[i + 2] * k; out[i + 3] = a;
  }
  return out;
}

// ---- box blur with edge extension, any radius (closed-form start, so a huge radius costs nothing extra) ----
function boxH(buf, w, h, nch, r, opts) {
  if (r <= 0 || w < 2) return;
  const row = new Float32Array(w), norm = 1 / (2 * r + 1);
  for (let c = 0; c < nch; c++) {
    for (let y = 0; y < h; y++) {
      if ((y & 63) === 0) check(opts);
      const base = y * w * nch + c;
      for (let x = 0; x < w; x++) row[x] = buf[base + x * nch];
      let s = r * row[0];
      const top = Math.min(r, w - 1);
      for (let j = 0; j <= top; j++) s += row[j];
      if (r > w - 1) s += (r - (w - 1)) * row[w - 1];
      for (let x = 0; x < w; x++) {
        buf[base + x * nch] = s * norm;
        s += row[Math.min(x + r + 1, w - 1)] - row[Math.max(x - r, 0)];
      }
    }
  }
}
function boxV(src, dst, w, h, nch, r, opts) {
  if (r <= 0 || h < 2) { dst.set(src); return; }
  const rowLen = w * nch, sums = new Float64Array(rowLen), norm = 1 / (2 * r + 1);
  const rowAt = y => Math.min(Math.max(y, 0), h - 1) * rowLen;
  let o = rowAt(0);
  for (let i = 0; i < rowLen; i++) sums[i] = r * src[o + i];
  const top = Math.min(r, h - 1);
  for (let j = 0; j <= top; j++) { o = j * rowLen; for (let i = 0; i < rowLen; i++) sums[i] += src[o + i]; }
  if (r > h - 1) { o = (h - 1) * rowLen; const m = r - (h - 1); for (let i = 0; i < rowLen; i++) sums[i] += m * src[o + i]; }
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    const d = y * rowLen, add = rowAt(y + r + 1), sub = rowAt(y - r);
    for (let i = 0; i < rowLen; i++) { dst[d + i] = sums[i] * norm; sums[i] += src[add + i] - src[sub + i]; }
  }
}
export function boxBlurBuf(buf, w, h, nch, rx, ry, passes = 1, opts) {
  rx = Math.round(rx); ry = Math.round(ry);
  let a = buf, b = null;
  if (rx > 0) for (let k = 0; k < passes; k++) boxH(a, w, h, nch, rx, opts);
  if (ry > 0) {
    b = new Float32Array(a.length);
    for (let k = 0; k < passes; k++) { boxV(a, b, w, h, nch, ry, opts); const t = a; a = b; b = t; }
  }
  return a;                                       // may be a new buffer; the old one is garbage
}
function gaussBoxRadii(sigma, n = 3) {
  const wi = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wi); if (wl % 2 === 0) wl--;
  const wu = wl + 2, m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const out = []; for (let i = 0; i < n; i++) out.push(((i < m ? wl : wu) - 1) / 2);
  return out;
}
// rows or columns a Gaussian of this sigma reaches (sum of its three box radii)
export function gaussSupport(sigma) { return sigma > 0.3 ? gaussBoxRadii(sigma).reduce((a, b) => a + b, 0) + 1 : 0; }
// Gaussian (three box passes) on a float buffer with nch interleaved channels.
export function gaussBuf(buf, w, h, nch, sx, sy = sx, opts) {
  const rx = sx > 0.3 ? gaussBoxRadii(sx) : [], ry = sy > 0.3 ? gaussBoxRadii(sy) : [];
  let a = buf;
  for (const r of rx) boxH(a, w, h, nch, r, opts);
  if (ry.length) {
    let b = new Float32Array(a.length);
    for (const r of ry) { boxV(a, b, w, h, nch, r, opts); const t = a; a = b; b = t; }
  }
  return a;
}
// Gaussian blur of a straight RGBA picture, premultiplied inside. sigma in pixels. Returns a new Uint8ClampedArray.
export function blurRGBA(img, sx, sy = sx, opts) {
  const f = toPremul(img.data), g = gaussBuf(f, img.width, img.height, 4, sx, sy, opts);
  return fromPremul(g, new Uint8ClampedArray(img.data.length));
}

// ---- bilinear sampling of a straight RGBA picture, weighted by alpha; adds weight*premultiplied colour into acc[0..3] ----
export function tapInto(d, w, h, x, y, k, acc) {
  if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
  if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
  const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
  const w00 = (1 - fx) * (1 - fy) * k, w10 = fx * (1 - fy) * k, w01 = (1 - fx) * fy * k, w11 = fx * fy * k;
  const a00 = d[i00 + 3] * w00, a10 = d[i10 + 3] * w10, a01 = d[i01 + 3] * w01, a11 = d[i11 + 3] * w11;
  acc[0] += (d[i00] * a00 + d[i10] * a10 + d[i01] * a01 + d[i11] * a11) / 255;
  acc[1] += (d[i00 + 1] * a00 + d[i10 + 1] * a10 + d[i01 + 1] * a01 + d[i11 + 1] * a11) / 255;
  acc[2] += (d[i00 + 2] * a00 + d[i10 + 2] * a10 + d[i01 + 2] * a01 + d[i11 + 2] * a11) / 255;
  acc[3] += a00 + a10 + a01 + a11;
}
// Write an accumulated premultiplied sum (total weight 1 already applied) back as a straight pixel.
export function putAcc(out, i, acc) {
  const a = acc[3];
  if (a <= 0.001) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; return; }
  const k = 255 / a;
  out[i] = acc[0] * k; out[i + 1] = acc[1] * k; out[i + 2] = acc[2] * k; out[i + 3] = a;
}
// Build a picture by asking where each output pixel comes from: map(x, y, o) sets o[0], o[1] (source coordinates).
export function warp(img, map, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), acc = new Float64Array(4), o = [0, 0];
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      o[0] = x; o[1] = y; map(x, y, o);
      acc[0] = acc[1] = acc[2] = acc[3] = 0;
      tapInto(d, w, h, o[0], o[1], 1, acc);
      putAcc(out, (y * w + x) * 4, acc);
    }
  });
  return { width: w, height: h, data: out };
}

// ---- Euclidean distance transform (Felzenszwalb): for every pixel the distance to the nearest pixel where on[i]===0 ----
function edt1(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  const cut = (q, p) => ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
  for (let q = 1; q < n; q++) {
    let s = cut(q, v[k]);
    while (s <= z[k]) { k--; s = cut(q, v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
}
export function distanceToZero(on, w, h, opts) {   // on: Uint8Array/Float32Array, 0 = background; result Float32Array of distances
  const INF = 1e12, g = new Float32Array(w * h), n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = on[y * w + x] ? INF : 0;
    edt1(f, h, d, v, z); for (let y = 0; y < h; y++) g[y * w + x] = d[y];
    if ((x & 63) === 0) check(opts);
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    edt1(f, w, d, v, z); for (let x = 0; x < w; x++) g[y * w + x] = Math.sqrt(d[x]);
    if ((y & 63) === 0) check(opts);
  }
  return g;
}

// ---- seeded gradient noise ----
export function makeNoise(seed) {
  const perm = new Uint8Array(512), r = rng(seed);
  const p = new Uint8Array(256); for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)), t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const grad = (h, x, y) => { switch (h & 7) { case 0: return x + y; case 1: return x - y; case 2: return -x + y; case 3: return -x - y; case 4: return x; case 5: return -x; case 6: return y; default: return -y; } };
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), X = xi & 255, Y = yi & 255, xf = x - xi, yf = y - yi, u = fade(xf), v = fade(yf);
    const aa = perm[perm[X] + Y], ab = perm[perm[X] + Y + 1], ba = perm[perm[X + 1] + Y], bb = perm[perm[X + 1] + Y + 1];
    const x1 = grad(aa, xf, yf) + u * (grad(ba, xf - 1, yf) - grad(aa, xf, yf));
    const x2 = grad(ab, xf, yf - 1) + u * (grad(bb, xf - 1, yf - 1) - grad(ab, xf, yf - 1));
    return (x1 + v * (x2 - x1)) * 0.7071;           // about -1..1
  };
  noise.fbm = (x, y, oct, gain = 0.5) => { let s = 0, a = 1, f = 1, t = 0; for (let i = 0; i < oct; i++) { s += a * noise(x * f, y * f); t += a; a *= gain; f *= 2; } return s / t; };
  return noise;
}

// ---- mixing a filtered result into the source through a soft selection mask (premultiplied mix, so edges stay clean) ----
export function mixMask(src, dst, mask) {
  const s = src.data, d = dst.data, n = src.width * src.height;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const m = mask[p];
    if (m === 255) continue;
    if (m === 0) { d[i] = s[i]; d[i + 1] = s[i + 1]; d[i + 2] = s[i + 2]; d[i + 3] = s[i + 3]; continue; }
    const k = m / 255, sa = s[i + 3], da = d[i + 3], a = sa + (da - sa) * k;
    if (a <= 0.001) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; continue; }
    const ws = sa * (1 - k), wd = da * k, t = 1 / (ws + wd);
    d[i] = (s[i] * ws + d[i] * wd) * t; d[i + 1] = (s[i + 1] * ws + d[i + 1] * wd) * t; d[i + 2] = (s[i + 2] * ws + d[i + 2] * wd) * t; d[i + 3] = a;
  }
}
// straight-alpha "over": paint colour (r,g,b) with alpha a (0..1) over the pixel at i
export function overPx(d, i, r, g, b, a) {
  if (a <= 0) return;
  const da = d[i + 3] / 255, oa = a + da * (1 - a);
  if (oa <= 0) return;
  const k = 1 / oa;
  d[i] = (r * a + d[i] * da * (1 - a)) * k; d[i + 1] = (g * a + d[i + 1] * da * (1 - a)) * k; d[i + 2] = (b * a + d[i + 2] * da * (1 - a)) * k; d[i + 3] = oa * 255;
}
export function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hsl2rgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
