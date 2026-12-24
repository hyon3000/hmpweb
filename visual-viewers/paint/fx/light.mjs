// Light = layer effects. They work on the layer's own transparency (alpha): shadows, glows, strokes, bevel.
// They never grow the picture: leave transparent room around the layer (see margin() in index.mjs).
import { clamp, parseColor, gaussBuf, distanceToZero, overPx, clone, check } from './core.mjs?v=0';

const alphaPlane = d => { const n = d.length >> 2, A = new Float32Array(n); for (let p = 0; p < n; p++) A[p] = d[p * 4 + 3] / 255; return A; };
// grow (e>0) or shrink (e<0) a soft shape by e pixels, edges anti-aliased
function grow(S, w, h, e, opts) {
  if (e === 0) return S;
  const n = w * h, on = new Uint8Array(n), out = new Float32Array(n);
  if (e > 0) {
    for (let p = 0; p < n; p++) on[p] = S[p] < 0.5 ? 1 : 0;                 // distance of outside pixels to the nearest inside pixel
    const dist = distanceToZero(on, w, h, opts);
    for (let p = 0; p < n; p++) out[p] = Math.max(S[p], clamp(e + 1 - dist[p], 0, 1) * (on[p] ? 1 : 0), on[p] ? 0 : S[p]);
  } else {
    for (let p = 0; p < n; p++) on[p] = S[p] >= 0.5 ? 1 : 0;                // distance of inside pixels to the nearest outside pixel
    const dist = distanceToZero(on, w, h, opts), k = -e;
    for (let p = 0; p < n; p++) out[p] = on[p] ? Math.min(S[p], clamp(dist[p] - k + 0.5, 0, 1)) : 0;
  }
  return out;
}
const soften = (S, w, h, size, opts) => (size > 0.3 ? gaussBuf(Float32Array.from(S), w, h, 1, size / 2, size / 2, opts) : S);
const shifted = (S, w, h, x, y, dx, dy) => { const sx = x - dx, sy = y - dy; return sx < 0 || sy < 0 || sx >= w || sy >= h ? 0 : S[sy * w + sx]; };

// shape painted BEHIND the picture (drop shadow, outer glow)
function behind(img, color, op, size, spreadPx, dx, dy, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), c = parseColor(color);
  const S = soften(grow(alphaPlane(d), w, h, spreadPx, opts), w, h, size, opts);
  dx = Math.round(dx); dy = Math.round(dy);
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const a = shifted(S, w, h, x, y, dx, dy) * op;
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = a * 255 + 0.5;
      overPx(out, i, d[i], d[i + 1], d[i + 2], d[i + 3] / 255);
    }
  }
  return { width: w, height: h, data: out };
}
// shape painted ON TOP, only where the layer is (inner shadow, inner glow)
function inside(img, color, op, strength, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d), c = parseColor(color);
  for (let y = 0; y < h; y++) { if ((y & 63) === 0) check(opts); for (let x = 0, i = y * w * 4, p = y * w; x < w; x++, i += 4, p++) { const a = strength(x, y, p) * op * (d[i + 3] / 255); if (a > 0) overPx(out, i, c[0], c[1], c[2], a); } }
  return { width: w, height: h, data: out };
}
const polar = (angle, dist) => { const a = angle * Math.PI / 180; return [Math.cos(a) * dist, Math.sin(a) * dist]; };

export const impl = {
  'drop-shadow'(img, p, opts) { const [dx, dy] = polar(p.angle, p.distance); return behind(img, p.color, p.opacity / 100, p.size, p.spread / 100 * p.size, dx, dy, opts); },
  'outer-glow'(img, p, opts) { return behind(img, p.color, p.opacity / 100, p.size, p.spread, 0, 0, opts); },
  'inner-shadow'(img, p, opts) {
    const { width: w, height: h, data: d } = img, [dx, dy] = polar(p.angle, p.distance), B = alphaPlane(d).map(v => 1 - v);
    const S = soften(grow(B, w, h, p.spread / 100 * p.size, opts), w, h, p.size, opts), ox = Math.round(-dx), oy = Math.round(-dy);
    return inside(img, p.color, p.opacity / 100, (x, y) => shifted(S, w, h, x, y, ox, oy), opts);
  },
  'inner-glow'(img, p, opts) {
    const { width: w, height: h, data: d } = img, B = alphaPlane(d).map(v => 1 - v), S = soften(B, w, h, p.size, opts), edge = p.source === 'edge';
    return inside(img, p.color, p.opacity / 100, (x, y, q) => { const v = clamp(S[q] * 2, 0, 1); return edge ? v : 1 - v; }, opts);
  },
  stroke(img, p, opts) {
    const { width: w, height: h, data: d } = img, size = p.size, c = parseColor(p.color), op = p.opacity / 100;
    if (size <= 0) return clone(img);
    const n = w * h, A = alphaPlane(d), inn = new Uint8Array(n), outside = new Uint8Array(n);
    for (let q = 0; q < n; q++) { inn[q] = A[q] >= 0.5 ? 1 : 0; outside[q] = inn[q] ? 0 : 1; }
    const wantOut = p.position !== 'inside', wantIn = p.position !== 'outside', r = p.position === 'center' ? size / 2 : size;
    const dOut = wantOut ? distanceToZero(outside, w, h, opts) : null, dIn = wantIn ? distanceToZero(inn, w, h, opts) : null;
    const out = new Uint8ClampedArray(n * 4);
    for (let y = 0; y < h; y++) {
      if ((y & 63) === 0) check(opts);
      for (let x = 0, q = y * w; x < w; x++, q++) {
        const i = q * 4;
        const co = wantOut && !inn[q] ? clamp(r - dOut[q] + 1, 0, 1) * op : 0, ci = wantIn && inn[q] ? clamp(r - dIn[q] + 1, 0, 1) * op * A[q] : 0;
        out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = co * 255 + 0.5;
        overPx(out, i, d[i], d[i + 1], d[i + 2], d[i + 3] / 255);
        if (ci > 0) overPx(out, i, c[0], c[1], c[2], ci);
      }
    }
    return { width: w, height: h, data: out };
  },
  'bevel-emboss'(img, p, opts) {
    const { width: w, height: h, data: d } = img, A = alphaPlane(d), H = gaussBuf(Float32Array.from(A), w, h, 1, p.size / 2, p.size / 2, opts), out = new Uint8ClampedArray(d);
    const a = p.angle * Math.PI / 180, alt = p.altitude * Math.PI / 180, L = [Math.cos(alt) * Math.cos(a), -Math.cos(alt) * Math.sin(a), Math.sin(alt)], hi = parseColor(p.highlight), sh = parseColor(p.shadow), op = p.opacity / 100, k = p.depth / 100 * p.size * 0.5;
    const at = (x, y) => H[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    for (let y = 0; y < h; y++) {
      if ((y & 63) === 0) check(opts);
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        if (d[i + 3] === 0) continue;
        const gx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * k, gy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * k, inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
        const s = (-gx * L[0] - gy * L[1] + L[2]) * inv - L[2], m = d[i + 3] / 255;
        if (s > 0) overPx(out, i, hi[0], hi[1], hi[2], clamp(s * 2.2, 0, 1) * op * m); else overPx(out, i, sh[0], sh[1], sh[2], clamp(-s * 2.2, 0, 1) * op * m);
      }
    }
    return { width: w, height: h, data: out };
  },
};
