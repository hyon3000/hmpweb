// Synthetic pictures and measuring helpers for the sharp pack's tests (made in code; no files). Test-side only.
import { rng } from './core.mjs?v=7a922d3f';

const cl = (v, a, b) => (v < a ? a : v > b ? b : v);
const cov = d => cl(0.5 - d, 0, 1);                         // antialiased coverage from a signed distance in pixels
const ellipseD = (x, y, cx, cy, a, b) => { const u = (x - cx) / a, v = (y - cy) / b, f = Math.hypot(u, v) - 1, g = Math.hypot(u / a, v / b) || 1e-6; return f / g; };
const boxD = (x, y, x0, y0, x1, y1) => { const dx = Math.max(x0 - x, 0, x - x1), dy = Math.max(y0 - y, 0, y - y1); return Math.hypot(dx, dy) + Math.min(0, Math.max(Math.max(x0 - x, x - x1), Math.max(y0 - y, y - y1))); };
const segD = (x, y, ax, ay, bx, by, r) => { const px = x - ax, py = y - ay, vx = bx - ax, vy = by - ay, t = cl((px * vx + py * vy) / (vx * vx + vy * vy || 1), 0, 1); return Math.hypot(px - vx * t, py - vy * t) - r; };

// paint(x, y) -> [r,g,b] float 0..255; supersampled ss x ss for clean antialiasing
function render(w, h, paint, ss = 3) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) { const c = paint(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss); r += c[0]; g += c[1]; b += c[2]; }
    const i = (y * w + x) * 4, k = 1 / (ss * ss); d[i] = r * k; d[i + 1] = g * k; d[i + 2] = b * k; d[i + 3] = 255;
  }
  return { width: w, height: h, data: d };
}
const over = (c, col, a) => [c[0] + (col[0] - c[0]) * a, c[1] + (col[1] - c[1]) * a, c[2] + (col[2] - c[2]) * a];

// chart: grey, with a rotated square, discs, a Siemens star, text-like strokes and fine stripes
export function chart(S = 256) {
  const k = S / 256;
  return render(S, S, (x, y) => {
    x /= k; y /= k;
    let c = [150, 150, 150];
    c = over(c, [40, 40, 40], cov(boxD(x, y, 18, 18, 78, 78)));                              // square
    const rx = (x - 128) * Math.cos(0.5) + (y - 48) * Math.sin(0.5), ry = -(x - 128) * Math.sin(0.5) + (y - 48) * Math.cos(0.5);
    c = over(c, [235, 235, 235], cov(boxD(rx, ry, -26, -26, 26, 26)));                        // rotated square
    c = over(c, [30, 30, 30], cov(ellipseD(x, y, 205, 48, 28, 28)));                          // disc
    // Siemens star
    const sx = x - 64, sy = y - 176, rr = Math.hypot(sx, sy);
    if (rr < 52) c = over(c, Math.sin(Math.atan2(sy, sx) * 12) > 0 ? [20, 20, 20] : [240, 240, 240], cov(rr - 52));
    // text-like strokes: a few letters made of segments
    const L = (ax, ay, bx, by) => c = over(c, [15, 15, 15], cov(segD(x, y, ax, ay, bx, by, 1.4)));
    for (let i = 0; i < 4; i++) { const ox = 135 + i * 20; L(ox, 130, ox, 160); L(ox, 130, ox + 11, 130); L(ox, 145, ox + 9, 145); L(ox + 11, 130, ox + 11, 145); }
    for (let i = 0; i < 3; i++) { const ox = 135 + i * 24; L(ox, 175, ox + 12, 195); L(ox + 12, 175, ox, 195); L(ox + 14, 175, ox + 14, 195); }
    // fine stripes
    if (x > 140 && x < 240 && y > 205 && y < 248) c = over(c, Math.floor((x - 140) / 3) % 2 ? [30, 30, 30] : [225, 225, 225], cov(boxD(x, y, 140, 205, 240, 248)));
    return c;
  }, 3);
}
// a vertical step edge (dark | bright) with a little texture-free flat on both sides, for edge width measurements
export function step(S = 64, lo = 60, hi = 190, x0 = S / 2) { return render(S, S, x => { const a = cl(x - x0 + 0.5, 0, 1); return [lo + (hi - lo) * a, lo + (hi - lo) * a, lo + (hi - lo) * a]; }, 4); }

// photo-like picture: sky, hills, soft shapes, a face, text strokes, fine detail, a little noise
export function photo(w = 320, h = 240, seed = 3, noise = 1) {
  const r = rng(seed);
  const img = render(w, h, (x, y) => {
    const u = x / w, v = y / h;
    let c = [90 + 90 * v, 140 + 70 * v, 235 - 20 * v];                                          // sky gradient
    c = over(c, [250, 250, 245], 0.8 * cov(ellipseD(u, v, 0.78, 0.18, 0.13, 0.05) * w));         // cloud
    c = over(c, [250, 250, 245], 0.6 * cov(ellipseD(u, v, 0.7, 0.2, 0.09, 0.04) * w));
    const hill = 0.62 + 0.05 * Math.sin(u * 7) + 0.03 * Math.sin(u * 19 + 1);
    if (v > hill) { const g = 0.5 + 0.5 * Math.sin(x * 1.7 + Math.sin(y * 0.9) * 2) * Math.sin(y * 2.3); c = over(c, [60 + 40 * g, 120 + 50 * g, 50 + 20 * g], cov((hill - v) * h)); }   // grass with fine detail
    c = over(c, [200, 160, 130], cov(ellipseD(x, y, w * 0.3, h * 0.45, h * 0.22, h * 0.28)));    // face
    c = over(c, [60, 40, 30], cov(ellipseD(x, y, w * 0.3, h * 0.3, h * 0.24, h * 0.12)) * (y < h * 0.34 ? 1 : 0));   // hair
    for (const sx of [-1, 1]) {
      c = over(c, [245, 245, 245], cov(ellipseD(x, y, w * 0.3 + sx * h * 0.09, h * 0.42, h * 0.045, h * 0.025)));
      c = over(c, [40, 60, 90], cov(ellipseD(x, y, w * 0.3 + sx * h * 0.09, h * 0.42, h * 0.02, h * 0.02)));
      c = over(c, [70, 45, 30], cov(segD(x, y, w * 0.3 + sx * h * 0.13, h * 0.37, w * 0.3 + sx * h * 0.05, h * 0.365, 1.1)));
    }
    c = over(c, [150, 70, 70], cov(segD(x, y, w * 0.3 - h * 0.07, h * 0.58, w * 0.3 + h * 0.07, h * 0.58, 1.6)));    // mouth
    c = over(c, [180, 135, 110], 0.7 * cov(segD(x, y, w * 0.3, h * 0.43, w * 0.3 - 2, h * 0.52, 1.2)));              // nose
    c = over(c, [70, 90, 160], cov(boxD(x, y, w * 0.55, h * 0.5, w * 0.92, h * 0.88)) * 0.9);                       // blue sign board
    for (let i = 0; i < 5; i++) { const ox = w * 0.58 + i * w * 0.065; c = over(c, [250, 250, 250], cov(segD(x, y, ox, h * 0.6, ox, h * 0.7, 1.3))); c = over(c, [250, 250, 250], cov(segD(x, y, ox, h * 0.6, ox + w * 0.035, h * 0.6, 1.3))); c = over(c, [250, 250, 250], cov(segD(x, y, ox, h * 0.65, ox + w * 0.03, h * 0.65, 1.3))); }
    for (let i = 0; i < 8; i++) c = over(c, [250, 220, 90], cov(boxD(x, y, w * 0.58 + i * 5, h * 0.76, w * 0.58 + i * 5 + 2, h * 0.84)));  // fine bars
    return c;
  }, 3);
  return noise > 0 ? addNoise(img, noise, seed + 1) : img;
}
export function addNoise(img, sigma, seed = 5) {
  const rnd = rng(seed), out = new Uint8ClampedArray(img.data), d = img.data;
  const f = new Float32Array(img.data.length); f.set(d);
  for (let i = 0; i < d.length; i += 4) { const n = rnd.gauss() * sigma; f[i] += n; f[i + 1] += n * 0.8 + rnd.gauss() * sigma * 0.3; f[i + 2] += n * 0.8 + rnd.gauss() * sigma * 0.3; }
  for (let i = 0; i < d.length; i++) out[i] = i % 4 === 3 ? d[i] : f[i];
  return { width: img.width, height: img.height, data: out };
}
// quantising blurred floats to bytes would add error; blur in float and keep float when asked
const gaussKernel1 = s => { const r = Math.ceil(s * 4), k = new Float32Array(2 * r + 1); let t = 0; for (let i = -r; i <= r; i++) t += (k[i + r] = Math.exp(-i * i / (2 * s * s))); for (let i = 0; i < k.length; i++) k[i] /= t; return k; };
function convKernel(img, k, kw, kh, noiseSigma = 0, seed = 7) {   // direct 2-D convolution with edges extended; slow but exact
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), cx = kw >> 1, cy = kh >> 1, rnd = rng(seed);
  const taps = []; for (let j = 0; j < kh; j++) for (let i = 0; i < kw; i++) if (k[j * kw + i] > 1e-7) taps.push(i - cx, j - cy, k[j * kw + i]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, b = 0, c = 0;
    for (let t = 0; t < taps.length; t += 3) { const xx = cl(x - taps[t], 0, w - 1), yy = cl(y - taps[t + 1], 0, h - 1), i = (yy * w + xx) * 4, wt = taps[t + 2]; a += d[i] * wt; b += d[i + 1] * wt; c += d[i + 2] * wt; }
    const o = (y * w + x) * 4, n = noiseSigma ? rnd.gauss() * noiseSigma : 0;
    out[o] = a + n; out[o + 1] = b + n; out[o + 2] = c + n; out[o + 3] = 255;
  }
  return { width: w, height: h, data: out };
}
export function blurKnown(img, kind, size, angleDeg = 0, noiseSigma = 0, seed = 7) {
  let k, kw, kh;
  if (kind === 'gauss') { const g = gaussKernel1(size); kw = kh = g.length; k = new Float32Array(kw * kh); for (let j = 0; j < kh; j++) for (let i = 0; i < kw; i++) k[j * kw + i] = g[i] * g[j]; }
  else if (kind === 'disc') { const R = Math.ceil(size) + 1; kw = kh = 2 * R + 1; k = new Float32Array(kw * kh); let t = 0; for (let j = 0; j < kh; j++) for (let i = 0; i < kw; i++) { let c = 0; for (let sy = 0; sy < 6; sy++) for (let sx = 0; sx < 6; sx++) c += Math.hypot(i - R + (sx + 0.5) / 6 - 0.5, j - R + (sy + 0.5) / 6 - 0.5) <= size ? 1 : 0; t += (k[j * kw + i] = c); } for (let i = 0; i < k.length; i++) k[i] /= t; }
  else { const L = size, R = Math.ceil(L / 2) + 1, a = angleDeg * Math.PI / 180, dx = Math.cos(a), dy = -Math.sin(a); kw = kh = 2 * R + 1; k = new Float32Array(kw * kh); const n = Math.ceil(L * 12); let t = 0;
    for (let s = 0; s < n; s++) { const p = ((s + 0.5) / n - 0.5) * L, X = R + dx * p, Y = R + dy * p, x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0; k[y0 * kw + x0] += (1 - fx) * (1 - fy); k[y0 * kw + x0 + 1] += fx * (1 - fy); k[(y0 + 1) * kw + x0] += (1 - fx) * fy; k[(y0 + 1) * kw + x0 + 1] += fx * fy; t++; }
    for (let i = 0; i < k.length; i++) k[i] /= t; }
  return convKernel(img, k, kw, kh, noiseSigma, seed);
}

// ---- measuring ----
export function luma(img) { const d = img.data, n = img.width * img.height, y = new Float32Array(n); for (let p = 0; p < n; p++) y[p] = 0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2]; return y; }
export function psnr(a, b, border = 8) {
  const { width: w, height: h } = a, d = a.data, e = b.data; let s = 0, n = 0;
  for (let y = border; y < h - border; y++) for (let x = border; x < w - border; x++) { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) { const t = d[i + c] - e[i + c]; s += t * t; n++; } }
  return 10 * Math.log10(255 * 255 / Math.max(s / n, 1e-9));
}
// 10-90 % width (pixels) of a left-to-right step edge, averaged over the middle rows; plus overshoot in % of the step height
export function edgeStats(img, lo, hi) {
  const { width: w, height: h } = img, y = luma(img), prof = new Float64Array(w);
  const y0 = Math.floor(h * 0.25), y1 = Math.floor(h * 0.75);
  for (let r = y0; r < y1; r++) for (let x = 0; x < w; x++) prof[x] += y[r * w + x] / (y1 - y0);
  const a = lo + (hi - lo) * 0.1, b = lo + (hi - lo) * 0.9, cross = v => { for (let x = 1; x < w; x++) if (prof[x - 1] < v && prof[x] >= v) return x - 1 + (v - prof[x - 1]) / (prof[x] - prof[x - 1]); return NaN; };
  let mx = -1e9, mn = 1e9; for (let x = 0; x < w; x++) { mx = Math.max(mx, prof[x]); mn = Math.min(mn, prof[x]); }
  return { width: cross(b) - cross(a), overshoot: Math.max(mx - hi, lo - mn, 0) / (hi - lo) * 100 };
}
// standard deviation of the luma inside a (flat) window
export function flatNoise(img, x0, y0, x1, y1) { const y = luma(img), w = img.width; let s = 0, s2 = 0, n = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const v = y[j * w + i]; s += v; s2 += v * v; n++; } return Math.sqrt(Math.max(s2 / n - (s / n) ** 2, 0)); }

// ---- PNG writing (node only) for contact sheets ----
export async function writePng(path, img) {
  const { deflateSync } = await import('node:zlib'), fs = await import('node:fs');
  const { width: w, height: h, data } = img, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const crcT = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c; }
  const crc = b => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, b) => { const o = Buffer.alloc(12 + b.length); o.writeUInt32BE(b.length, 0); o.write(t, 4); b.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + b.length)), 8 + b.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  fs.writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
