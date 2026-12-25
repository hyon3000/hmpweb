// Geometry pack, part 2: pixel and retro looks and the "stylize" effects built on cells and triangles.
// Pixel art, Dithering, Facet, Fragment, Text art (ASCII), Low poly, Trace contour, Extrude.
import { clone, rng, hash2, luma, clamp, eachRow, check } from './core.mjs?v=7a922d3f';
import { medianData } from './blur.mjs?v=8f40336d';
import { blockMean, blockExpand } from './pack-geometry-grid.mjs?v=877441a4';
import { medianCut, makePalette, ditherPixels } from './pack-geometry-quantize.mjs?v=285449aa';

const rgbaOf = (img, data) => ({ width: img.width, height: img.height, data });

// ---------- small bitmap font for Text art: 5 x 7 pixels per character, so it looks the same everywhere ----------
const FONT = {
  '.': ['     ', '     ', '     ', '     ', '     ', ' ##  ', ' ##  '],
  ',': ['     ', '     ', '     ', '     ', ' ##  ', ' ##  ', '#    '],
  ':': ['     ', ' ##  ', ' ##  ', '     ', ' ##  ', ' ##  ', '     '],
  '-': ['     ', '     ', '     ', '#####', '     ', '     ', '     '],
  '=': ['     ', '     ', '#####', '     ', '#####', '     ', '     '],
  '+': ['     ', '  #  ', '  #  ', '#####', '  #  ', '  #  ', '     '],
  '*': ['     ', '# # #', ' ### ', '#####', ' ### ', '# # #', '     '],
  o: ['     ', '     ', ' ### ', '#   #', '#   #', ' ### ', '     '],
  x: ['     ', '#   #', ' # # ', '  #  ', ' # # ', '#   #', '     '],
  '%': ['##  #', '##  #', '   # ', '  #  ', ' #   ', '#  ##', '#  ##'],
  '#': [' # # ', ' # # ', '#####', ' # # ', '#####', ' # # ', ' # # '],
  '8': [' ### ', '#   #', '#   #', ' ### ', '#   #', '#   #', ' ### '],
  '@': [' ### ', '#   #', '# ###', '# # #', '# ## ', '#    ', ' ### '],
  M: ['#   #', '## ##', '# # #', '# # #', '#   #', '#   #', '#   #'],
  W: ['#   #', '#   #', '#   #', '# # #', '# # #', '## ##', '#   #'],
  ' ': ['     ', '     ', '     ', '     ', '     ', '     ', '     '],
};
// characters from light to dark ink (sorted by how many dots they have)
export const RAMP = Object.keys(FONT).sort((a, b) => FONT[a].join('').split('#').length - FONT[b].join('').split('#').length);
const glyphBits = ch => FONT[ch].map(r => Array.from(r, c => (c === '#' ? 1 : 0)));
// coverage (0..255) of one character in a cw x ch cell: the dots are smoothed, then cut sharp again, so big letters stay round
function glyphCoverage(chr, cw, chh) {
  const g = glyphBits(chr), out = new Uint8Array(cw * chh), at = (x, y) => (x < 0 || y < 0 || x > 4 || y > 6 ? 0 : g[y][x]);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const gx = ((x + 0.5) / cw * 1.3 - 0.15) * 5 - 0.5, gy = ((y + 0.5) / chh * 1.2 - 0.1) * 7 - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    const v = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    const t = clamp((v - 0.3) / 0.4, 0, 1);
    out[y * cw + x] = t * t * (3 - 2 * t) * 255;
  }
  return out;
}

// ---------- Delaunay triangulation (Bowyer-Watson) ----------
// pts: Float64Array x0,y0,x1,y1...; returns { tv: Int32Array of vertex triples, count } without the helper triangle.
export function delaunay(pts, n, opts) {
  let minX = 1e30, minY = 1e30, maxX = -1e30, maxY = -1e30;
  for (let i = 0; i < n; i++) { const x = pts[2 * i], y = pts[2 * i + 1]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const d = Math.max(maxX - minX, maxY - minY, 1) * 30, mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const X = new Float64Array(n + 3), Y = new Float64Array(n + 3);
  for (let i = 0; i < n; i++) { X[i] = pts[2 * i]; Y[i] = pts[2 * i + 1]; }
  X[n] = mx - d; Y[n] = my - d; X[n + 1] = mx + d; Y[n + 1] = my - d; X[n + 2] = mx; Y[n + 2] = my + d;
  const cap = 2 * (n + 3) + 16, tv = new Int32Array(cap * 3), cx = new Float64Array(cap), cy = new Float64Array(cap), cr = new Float64Array(cap);
  let nt = 0;
  const addTri = (a, b, c) => {
    const ax = X[a], ay = Y[a], bx = X[b] - ax, by = Y[b] - ay, ex = X[c] - ax, ey = Y[c] - ay, g = 2 * (bx * ey - by * ex);
    let ux, uy;
    if (Math.abs(g) < 1e-12) { ux = (X[a] + X[b] + X[c]) / 3 - ax; uy = (Y[a] + Y[b] + Y[c]) / 3 - ay; cr[nt] = 1e-9; }          // flat triangle: nearly never "contains" anything
    else { const b2 = bx * bx + by * by, e2 = ex * ex + ey * ey; ux = (ey * b2 - by * e2) / g; uy = (bx * e2 - ex * b2) / g; cr[nt] = ux * ux + uy * uy; }
    cx[nt] = ax + ux; cy[nt] = ay + uy; tv[nt * 3] = a; tv[nt * 3 + 1] = b; tv[nt * 3 + 2] = c; nt++;
  };
  addTri(n, n + 1, n + 2);
  const bad = new Int32Array(cap), ea = new Int32Array(cap * 3), eb = new Int32Array(cap * 3);
  for (let p = 0; p < n; p++) {
    if ((p & 255) === 0) check(opts);
    const px = X[p], py = Y[p];
    let nb = 0;
    for (let t = 0; t < nt; t++) { const dx = px - cx[t], dy = py - cy[t]; if (dx * dx + dy * dy < cr[t] * (1 - 1e-10)) bad[nb++] = t; }
    let ne = 0;
    for (let k = 0; k < nb; k++) {
      const t = bad[k] * 3;
      for (let e = 0; e < 3; e++) {
        const a = tv[t + e], b = tv[t + (e + 1) % 3];
        let dup = -1;
        for (let q = 0; q < ne; q++) if ((ea[q] === a && eb[q] === b) || (ea[q] === b && eb[q] === a)) { dup = q; break; }
        if (dup >= 0) { ne--; ea[dup] = ea[ne]; eb[dup] = eb[ne]; } else { ea[ne] = a; eb[ne] = b; ne++; }
      }
    }
    for (let k = nb - 1; k >= 0; k--) {                       // bad[] is ascending, so removing from the back keeps the rest valid
      const t = bad[k], last = --nt;
      if (t !== last) { tv[t * 3] = tv[last * 3]; tv[t * 3 + 1] = tv[last * 3 + 1]; tv[t * 3 + 2] = tv[last * 3 + 2]; cx[t] = cx[last]; cy[t] = cy[last]; cr[t] = cr[last]; }
    }
    for (let q = 0; q < ne && nt < cap; q++) addTri(ea[q], eb[q], p);
  }
  const keep = new Int32Array(nt * 3); let m = 0;
  for (let t = 0; t < nt; t++) { const a = tv[t * 3], b = tv[t * 3 + 1], c = tv[t * 3 + 2]; if (a >= n || b >= n || c >= n) continue; keep[m * 3] = a; keep[m * 3 + 1] = b; keep[m * 3 + 2] = c; m++; }
  return { tv: keep, count: m };
}

// fill a convex polygon (pixel centres at integer coordinates) by calling put(x, y) for the covered pixels
function fillPoly(vx, vy, n, w, h, put) {
  let y0 = 1e30, y1 = -1e30;
  for (let i = 0; i < n; i++) { if (vy[i] < y0) y0 = vy[i]; if (vy[i] > y1) y1 = vy[i]; }
  for (let y = Math.max(0, Math.ceil(y0 - 1e-9)); y <= Math.min(h - 1, Math.floor(y1 + 1e-9)); y++) {
    let xl = 1e30, xr = -1e30;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1, ay = vy[i], by = vy[j];
      if ((ay <= y && by >= y) || (by <= y && ay >= y)) {
        if (ay === by) { xl = Math.min(xl, vx[i], vx[j]); xr = Math.max(xr, vx[i], vx[j]); continue; }
        const x = vx[i] + (y - ay) * (vx[j] - vx[i]) / (by - ay);
        if (x < xl) xl = x; if (x > xr) xr = x;
      }
    }
    for (let x = Math.max(0, Math.ceil(xl - 1e-7)); x <= Math.min(w - 1, Math.floor(xr + 1e-7)); x++) put(x, y);
  }
}
function hull(px, py, n) {                                    // convex hull (monotone chain) of n points -> {x:[], y:[]}
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => px[a] - px[b] || py[a] - py[b]), cross = (o, a, b) => (px[a] - px[o]) * (py[b] - py[o]) - (py[a] - py[o]) * (px[b] - px[o]);
  const lo = [], up = [];
  for (const i of idx) { while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], i) <= 0) lo.pop(); lo.push(i); }
  for (let k = idx.length - 1; k >= 0; k--) { const i = idx[k]; while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], i) <= 0) up.pop(); up.push(i); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1));
  return { x: h.map(i => px[i]), y: h.map(i => py[i]) };
}

export const impl = {
  'pixel-art'(img, p, opts) {
    const { width: w, height: h } = img, s = Math.max(1, p.size), small = blockMean(img, s, s, opts), sw = small.width, sh = small.height, d = small.data;
    for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 128 ? 255 : 0;                    // crisp: a pixel is either there or not
    const pal = { colors: medianCut(d, p.colors, opts), grey: false, spread: 0 };
    pal.spread = 255 / Math.cbrt(Math.max(2, pal.colors.length));
    const q = ditherPixels(d, sw, sh, pal, p.dither ? 'bayer 4x4' : 'none', opts);
    if (p.outline) {
      const lum = new Float32Array(sw * sh), res = new Uint8ClampedArray(q);
      for (let i = 0; i < sw * sh; i++) lum[i] = q[i * 4 + 3] ? luma(q[i * 4], q[i * 4 + 1], q[i * 4 + 2]) : -1;
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        const i = y * sw + x;
        if (lum[i] < 0) continue;
        let edge = false;
        for (let k = 0; k < 4 && !edge; k++) {
          const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
          const l = lum[ny * sw + nx];
          if (l < 0 || lum[i] < l - 24) edge = true;
        }
        if (edge) { res[i * 4] = q[i * 4] * 0.3; res[i * 4 + 1] = q[i * 4 + 1] * 0.3; res[i * 4 + 2] = q[i * 4 + 2] * 0.3; }
      }
      return blockExpand({ width: sw, height: sh, data: res }, s, s, w, h, opts);
    }
    return blockExpand({ width: sw, height: sh, data: q }, s, s, w, h, opts);
  },

  dither(img, p, opts) {
    const { width: w, height: h } = img, s = Math.max(1, p.size);
    const src = s > 1 ? blockMean(img, s, s, opts) : img;
    const pal = makePalette(p.palette, src, p.colors, opts);
    const q = ditherPixels(src.data, src.width, src.height, pal, p.method, opts);
    return s > 1 ? blockExpand({ width: src.width, height: src.height, data: q }, s, s, w, h, opts) : rgbaOf(img, q);
  },

  facet(img, p, opts) {
    let cur = img;
    for (let k = 0; k < 2; k++) { check(opts); cur = rgbaOf(img, medianData(cur, p.size, opts, 3)); }
    return cur;
  },

  fragment(img, p, opts) {
    const { width: w, height: h, data: d } = img, k = p.distance, out = new Uint8ClampedArray(d.length);
    eachRow(h, opts, y => {
      const ya = clamp(y - k, 0, h - 1) * w, yb = clamp(y + k, 0, h - 1) * w, y0 = y * w;
      for (let x = 0; x < w; x++) {
        const q0 = (y0 + clamp(x - k, 0, w - 1)) * 4, q1 = (y0 + clamp(x + k, 0, w - 1)) * 4, q2 = (ya + x) * 4, q3 = (yb + x) * 4;
        const a0 = d[q0 + 3], a1 = d[q1 + 3], a2 = d[q2 + 3], a3 = d[q3 + 3], sa = a0 + a1 + a2 + a3, o = (y0 + x) * 4;
        if (sa === 0) continue;
        out[o] = (d[q0] * a0 + d[q1] * a1 + d[q2] * a2 + d[q3] * a3) / sa;
        out[o + 1] = (d[q0 + 1] * a0 + d[q1 + 1] * a1 + d[q2 + 1] * a2 + d[q3 + 1] * a3) / sa;
        out[o + 2] = (d[q0 + 2] * a0 + d[q1 + 2] * a1 + d[q2 + 2] * a2 + d[q3 + 2] * a3) / sa;
        out[o + 3] = sa / 4;
      }
    });
    return rgbaOf(img, out);
  },

  'ascii-art'(img, p, opts) {
    const { width: w, height: h } = img, cw = Math.max(2, p.size), chh = Math.max(3, Math.round(cw * 1.75));
    const cells = blockMean(img, cw, chh, opts), cov = RAMP.map(c => glyphCoverage(c, cw, chh)), out = new Uint8ClampedArray(w * h * 4);
    // stretch the cells' brightness over the whole ramp (2nd to 98th percentile), so flat pictures still use every letter
    const lums = []; for (let i = 0; i < cells.data.length; i += 4) if (cells.data[i + 3]) lums.push(luma(cells.data[i], cells.data[i + 1], cells.data[i + 2]) / 255);
    lums.sort((a, b) => a - b);
    const lo0 = lums.length ? lums[Math.floor(lums.length * 0.02)] : 0, hi0 = lums.length ? lums[Math.ceil(lums.length * 0.98) - 1] : 1, span = Math.max(0.08, hi0 - lo0), lo = (lo0 + hi0) / 2 - span / 2;
    const dark = p.background === 'black', bg = p.background === 'white' ? 255 : 0, opaque = p.background !== 'transparent';
    eachRow(cells.height, opts, cy => {
      for (let cx = 0; cx < cells.width; cx++) {
        const ci = (cy * cells.width + cx) * 4, a = cells.data[ci + 3];
        if (a === 0) continue;
        const r = cells.data[ci], g = cells.data[ci + 1], b = cells.data[ci + 2], lum = clamp((luma(r, g, b) / 255 - lo) / span, 0, 1);
        const t = dark ? lum : 1 - lum, c = cov[Math.round(clamp(t, 0, 1) * (RAMP.length - 1))];
        let fr, fg, fb;
        if (p.mode === 'mono') fr = fg = fb = p.background === 'black' ? 255 : 0; else { fr = r; fg = g; fb = b; }
        const x1 = Math.min(w, (cx + 1) * cw), y1 = Math.min(h, (cy + 1) * chh);
        for (let y = cy * chh; y < y1; y++) for (let x = cx * cw; x < x1; x++) {
          const k = c[(y - cy * chh) * cw + (x - cx * cw)] / 255, o = (y * w + x) * 4;
          if (opaque) { out[o] = bg + (fr - bg) * k; out[o + 1] = bg + (fg - bg) * k; out[o + 2] = bg + (fb - bg) * k; out[o + 3] = a; }
          else { out[o] = fr; out[o + 1] = fg; out[o + 2] = fb; out[o + 3] = a * k; }
        }
      }
    });
    return rgbaOf(img, out);
  },

  'low-poly'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length);
    if (w < 3 || h < 3) { out.set(d); return rgbaOf(img, out); }
    const s = Math.max(4, p.size), target = clamp(Math.round(w * h / (s * s)), 6, 6000), r = rng(p.seed);
    const pts = new Float64Array((target + 4 * 40 + 8) * 2 + 16), seen = new Set(); let n = 0;
    const add = (x, y) => { const k = Math.round(x) * 65536 + Math.round(y); if (seen.has(k)) return; seen.add(k); pts[2 * n] = x; pts[2 * n + 1] = y; n++; };
    const bx = Math.max(1, Math.min(40, Math.round(w / (s * 2)))), by = Math.max(1, Math.min(40, Math.round(h / (s * 2))));
    for (let i = 0; i <= bx; i++) { const x = i * (w - 1) / bx; add(x, 0); add(x, h - 1); }
    for (let i = 1; i < by; i++) { const y = i * (h - 1) / by; add(0, y); add(w - 1, y); }
    const lum = (x, y) => { const i = (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4; return luma(d[i], d[i + 1], d[i + 2]); };
    const bias = p.edge / 100;
    for (let tries = 0, want = target - n; tries < target * 40 && want > 0; tries++) {
      const x = Math.floor(r() * (w - 2)) + 1, y = Math.floor(r() * (h - 2)) + 1;
      const g = (Math.abs(lum(x + 2, y) - lum(x - 2, y)) + Math.abs(lum(x, y + 2) - lum(x, y - 2))) / 255;
      if (r() < (1 - bias) + bias * Math.min(1, g * 3)) { const before = n; add(x + 0.5 + (r() - 0.5) * 0.9, y + 0.5 + (r() - 0.5) * 0.9); if (n > before) want--; }
      if ((tries & 1023) === 0) check(opts);
    }
    const tri = delaunay(pts, n, opts), ids = new Int32Array(w * h).fill(-1), T = tri.count;
    const vx = [0, 0, 0], vy = [0, 0, 0];
    for (let t = 0; t < T; t++) {
      if ((t & 255) === 0) check(opts);
      for (let k = 0; k < 3; k++) { vx[k] = pts[2 * tri.tv[t * 3 + k]]; vy[k] = pts[2 * tri.tv[t * 3 + k] + 1]; }
      fillPoly(vx, vy, 3, w, h, (x, y) => { ids[y * w + x] = t; });
    }
    const sum = new Float64Array(T * 5);
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const t = ids[y * w + x]; if (t < 0) continue;
        const i = (y * w + x) * 4, a = d[i + 3], j = t * 5;
        sum[j] += d[i] * a; sum[j + 1] += d[i + 1] * a; sum[j + 2] += d[i + 2] * a; sum[j + 3] += a; sum[j + 4]++;
      }
    });
    eachRow(h, opts, y => {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, t = ids[y * w + x];
        if (t < 0) { out[i] = d[i]; out[i + 1] = d[i + 1]; out[i + 2] = d[i + 2]; out[i + 3] = d[i + 3]; continue; }
        const j = t * 5, sa = sum[j + 3];
        if (sa > 0) { out[i] = sum[j] / sa; out[i + 1] = sum[j + 1] / sa; out[i + 2] = sum[j + 2] / sa; out[i + 3] = sa / sum[j + 4]; }
      }
    });
    return rgbaOf(img, out);
  },

  'trace-contour'(img, p, opts) {
    const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), L = p.level, upper = p.edge === 'upper';
    eachRow(h, opts, y => {
      const ya = Math.max(0, y - 1) * w, yb = Math.min(h - 1, y + 1) * w, y0 = y * w;
      for (let x = 0; x < w; x++) {
        const xa = Math.max(0, x - 1), xb = Math.min(w - 1, x + 1), o = (y0 + x) * 4;
        const n = [(y0 + xa) * 4, (y0 + xb) * 4, (ya + x) * 4, (yb + x) * 4];
        for (let c = 0; c < 3; c++) {
          const v = d[o + c];
          let line = false;
          if (upper) { if (v >= L) for (const q of n) if (d[q + c] < L) { line = true; break; } }
          else if (v < L) for (const q of n) if (d[q + c] >= L) { line = true; break; }
          out[o + c] = line ? 0 : 255;
        }
        out[o + 3] = d[o + 3];
      }
    });
    return rgbaOf(img, out);
  },

  extrude(img, p, opts) {
    const { width: w, height: h } = img, s = Math.max(2, p.size), cells = blockMean(img, s, s, opts), cwid = cells.width, chei = cells.height;
    const out = new Uint8ClampedArray(w * h * 4), vcx = (w - 1) / 2, vcy = (h - 1) / 2, k = p.depth / 100 * 0.12, n = cwid * chei;
    const order = new Int32Array(n), key = new Float64Array(n), dep = new Float64Array(n);
    for (let c = 0; c < n; c++) {
      const cx = (c % cwid) * s + (s - 1) / 2, cy = Math.floor(c / cwid) * s + (s - 1) / 2, i = c * 4;
      dep[c] = p.height === 'level-based' ? luma(cells.data[i], cells.data[i + 1], cells.data[i + 2]) / 255 : hash2(c % cwid, (c / cwid) | 0, p.seed);
      key[c] = (cx - vcx) ** 2 + (cy - vcy) ** 2; order[c] = c;
    }
    order.sort((a, b) => key[b] - key[a] || a - b);
    const px = new Float64Array(8), py = new Float64Array(8), tx = new Float64Array(3), ty = new Float64Array(3);
    const paint = (r, g, b, a) => (x, y) => { const o = (y * w + x) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a; };
    for (let q = 0; q < n; q++) {
      if ((q & 1023) === 0) check(opts);
      const c = order[q], i = c * 4, a = cells.data[i + 3];
      if (a === 0) continue;
      const r = cells.data[i], g = cells.data[i + 1], b = cells.data[i + 2], x0 = (c % cwid) * s - 0.5, y0 = Math.floor(c / cwid) * s - 0.5;
      const mx = x0 + s / 2, my = y0 + s / 2, sx = (mx - vcx) * dep[c] * k, sy = (my - vcy) * dep[c] * k;
      if (p.type === 'pyramids') {
        const ax = mx + sx, ay = my + sy, cr = [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];
        const faces = [0, 1, 2, 3].map(f => { const A = cr[f], B = cr[(f + 1) % 4], ex = (A[0] + B[0]) / 2 - mx, ey = (A[1] + B[1]) / 2 - my; return { f, A, B, ord: ex * sx + ey * sy, light: [1.12, 0.78, 0.6, 0.95][f] }; });
        faces.sort((u, v) => v.ord - u.ord || u.f - v.f);
        for (const F of faces) {
          tx[0] = F.A[0]; ty[0] = F.A[1]; tx[1] = F.B[0]; ty[1] = F.B[1]; tx[2] = ax; ty[2] = ay;
          fillPoly(tx, ty, 3, w, h, paint(clamp(r * F.light, 0, 255), clamp(g * F.light, 0, 255), clamp(b * F.light, 0, 255), a));
        }
      } else {
        if (Math.abs(sx) + Math.abs(sy) > 0.5) {
          const bxs = [x0, x0 + s, x0 + s, x0], bys = [y0, y0, y0 + s, y0 + s];
          for (let j = 0; j < 4; j++) { px[j] = bxs[j]; py[j] = bys[j]; px[j + 4] = bxs[j] + sx; py[j + 4] = bys[j] + sy; }
          const H = hull(px, py, 8);
          fillPoly(H.x, H.y, H.x.length, w, h, paint(r * 0.55, g * 0.55, b * 0.55, a));
        }
        const bxs = [x0 + sx, x0 + s + sx, x0 + s + sx, x0 + sx], bys = [y0 + sy, y0 + sy, y0 + s + sy, y0 + s + sy];
        fillPoly(bxs, bys, 4, w, h, paint(r, g, b, a));
      }
    }
    return rgbaOf(img, out);
  },
};
