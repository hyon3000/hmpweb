// Paint: the mesh engine of Warp, Cage and Puppet warp. A picture is cut into triangles; each triangle has where it came
// from (uv, picture pixels) and where it goes (xy). renderMesh fills every output pixel inside a moved triangle with the
// source at the same place in the triangle (an affine map per triangle), bilinear or bicubic, with extra samples where the
// triangle is squeezed so shrunk parts do not flicker. No DOM: runs on the page, in Node and in a worker.
import { tapInto, putAcc, overPx, check } from '../../fx/core.mjs?v=7a922d3f';

// Catmull-Rom weights for the 4 taps around a fraction t
function cubicW(t, w) {
  const t2 = t * t, t3 = t2 * t;
  w[0] = -0.5 * t3 + t2 - 0.5 * t; w[1] = 1.5 * t3 - 2.5 * t2 + 1; w[2] = -1.5 * t3 + 2 * t2 + 0.5 * t; w[3] = 0.5 * t3 - 0.5 * t2;
}
// Bicubic (Catmull-Rom) sample at x, y (pixel centres on whole numbers), alpha-weighted like fx/core.mjs tapInto, edge pixels
// repeated outside. Adds k x the premultiplied colour (0..255 scale, alpha 0..255) to acc.
export function tapCubic(d, w, h, x, y, k, acc, wx, wy) {
  const xi = Math.floor(x), yi = Math.floor(y); cubicW(x - xi, wx); cubicW(y - yi, wy);
  let r = 0, g = 0, b = 0, a = 0;
  for (let j = 0; j < 4; j++) {
    let yy = yi - 1 + j; yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
    const row = yy * w, wj = wy[j];
    for (let i = 0; i < 4; i++) {
      let xx = xi - 1 + i; xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
      const o = (row + xx) * 4, al = d[o + 3] * wx[i] * wj;
      r += d[o] * al; g += d[o + 1] * al; b += d[o + 2] * al; a += al;
    }
  }
  acc[0] += r / 255 * k; acc[1] += g / 255 * k; acc[2] += b / 255 * k; acc[3] += a * k;
}

// A regular grid of vertices (nx x ny cells) over the box x, y, w, h, two triangles per cell; keep(cx, cy) may drop cells.
export function gridMesh(x, y, w, h, nx, ny, keep = null) {
  const n = (nx + 1) * (ny + 1), uv = new Float64Array(n * 2), tris = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const v = j * (nx + 1) + i; uv[v * 2] = x + w * i / nx; uv[v * 2 + 1] = y + h * j / ny; }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (keep && !keep(i, j)) continue;
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    tris.push(a, b, d, a, d, c);
  }
  return { uv, tris: Uint32Array.from(tris), nx, ny };
}

// Drops vertices no triangle uses; returns { uv, tris, map } (map: old index -> new index or -1).
export function compactMesh(uv, tris) {
  const n = uv.length / 2, map = new Int32Array(n).fill(-1); let m = 0;
  for (const t of tris) if (map[t] < 0) map[t] = m++;
  // keep the old order (row by row), so neighbours stay close in the numbering (narrow band for the solver)
  m = 0; for (let v = 0; v < n; v++) if (map[v] >= 0) map[v] = m++;
  const out = new Float64Array(m * 2); for (let v = 0; v < n; v++) if (map[v] >= 0) { out[map[v] * 2] = uv[v * 2]; out[map[v] * 2 + 1] = uv[v * 2 + 1]; }
  return { uv: out, tris: Uint32Array.from(tris, t => map[t]), map };
}

// The box around the moved vertices (document pixels), or null.
export function meshBounds(xy, tris) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of tris) { const x = xy[t * 2], y = xy[t * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!(x1 >= x0)) return null;
  return { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1) - Math.floor(x0), h: Math.ceil(y1) - Math.floor(y0) };
}

// Draws the moved triangles "over" out. mesh: { uv, xy, tris } in document pixels. src: the source picture, at document
// position (o.sx, o.sy) with o.ks source pixels per document pixel (a smaller copy for previews). out: at document position
// (o.ox, o.oy) with o.k output pixels per document pixel. o.quality: 'bilinear' (default) or 'bicubic'; o.supersample: the
// most samples per side where a triangle is squeezed (default 4); o.signal / o.onProgress for long renders.
export function renderMesh(src, mesh, out, o = {}) {
  const { uv, xy, tris } = mesh, sx = o.sx || 0, sy = o.sy || 0, ks = o.ks || 1, ox = o.ox || 0, oy = o.oy || 0, k = o.k || 1;
  const cubic = o.quality === 'bicubic', maxSS = Math.max(1, o.supersample ?? 4), EPS = 1e-9;
  const W = out.width, H = out.height, D = out.data, S = src.data, SW = src.width, SH = src.height;
  const acc = new Float64Array(4), wx = new Float64Array(4), wy = new Float64Array(4), px = new Uint8ClampedArray(4);
  const nt = tris.length / 3;
  for (let t = 0; t < nt; t++) {
    if ((t & 255) === 0 && (o.signal || o.onProgress)) { check(o); o.onProgress?.(t / nt); }
    const a = tris[t * 3] * 2, b = tris[t * 3 + 1] * 2, c = tris[t * 3 + 2] * 2;
    const x0 = (xy[a] - ox) * k, y0 = (xy[a + 1] - oy) * k, x1 = (xy[b] - ox) * k, y1 = (xy[b + 1] - oy) * k, x2 = (xy[c] - ox) * k, y2 = (xy[c + 1] - oy) * k;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (!(Math.abs(area) > 1e-12)) continue;
    let minX = Math.floor(Math.min(x0, x1, x2)), maxX = Math.ceil(Math.max(x0, x1, x2)), minY = Math.floor(Math.min(y0, y1, y2)), maxY = Math.ceil(Math.max(y0, y1, y2));
    if (maxX < 0 || maxY < 0 || minX >= W || minY >= H) continue;
    if (minX < 0) minX = 0; if (minY < 0) minY = 0; if (maxX > W - 1) maxX = W - 1; if (maxY > H - 1) maxY = H - 1;
    // source pixels (tap coordinates: pixel centres on whole numbers)
    const u0 = (uv[a] - sx) * ks - 0.5, v0 = (uv[a + 1] - sy) * ks - 0.5, du1 = (uv[b] - sx) * ks - 0.5 - u0, dv1 = (uv[b + 1] - sy) * ks - 0.5 - v0, du2 = (uv[c] - sx) * ks - 0.5 - u0, dv2 = (uv[c + 1] - sy) * ks - 0.5 - v0;
    const inv = 1 / area, l1X = (y2 - y0) * inv, l1Y = -(x2 - x0) * inv, l2X = -(y1 - y0) * inv, l2Y = (x1 - x0) * inv;
    const uX = du1 * l1X + du2 * l2X, uY = du1 * l1Y + du2 * l2Y, vX = dv1 * l1X + dv2 * l2X, vY = dv1 * l1Y + dv2 * l2Y;
    const sig = Math.sqrt(Math.max(uX * uX + vX * vX, uY * uY + vY * vY)), n = sig > 1.25 ? Math.min(maxSS, Math.ceil(sig)) : 1, wt = 1 / (n * n);
    for (let Y = minY; Y <= maxY; Y++) {
      const py = Y + 0.5 - y0;
      for (let X = minX; X <= maxX; X++) {
        const pxx = X + 0.5 - x0, l1 = pxx * l1X + py * l1Y, l2 = pxx * l2X + py * l2Y;
        if (l1 < -EPS || l2 < -EPS || 1 - l1 - l2 < -EPS) continue;
        const u = u0 + du1 * l1 + du2 * l2, v = v0 + dv1 * l1 + dv2 * l2;
        acc[0] = acc[1] = acc[2] = acc[3] = 0;
        if (n === 1) { if (cubic) tapCubic(S, SW, SH, u, v, 1, acc, wx, wy); else tapInto(S, SW, SH, u, v, 1, acc); }
        else for (let j = 0; j < n; j++) { const fy = (j + 0.5) / n - 0.5; for (let i = 0; i < n; i++) { const fx = (i + 0.5) / n - 0.5, su = u + uX * fx + uY * fy, sv = v + vX * fx + vY * fy; if (cubic) tapCubic(S, SW, SH, su, sv, wt, acc, wx, wy); else tapInto(S, SW, SH, su, sv, wt, acc); } }
        if (acc[3] <= 0.5) continue;
        putAcc(px, 0, acc);
        const oi = (Y * W + X) * 4;
        if (px[3] === 255 || D[oi + 3] === 0) { D[oi] = px[0]; D[oi + 1] = px[1]; D[oi + 2] = px[2]; D[oi + 3] = px[3]; }
        else overPx(D, oi, px[0], px[1], px[2], px[3] / 255);
      }
    }
  }
  o.onProgress?.(1);
  return out;
}

// A copy of a picture with a clear border of p pixels (so sampling at its edge fades to transparent, not to the edge colour).
export function padImage(img, p = 1) {
  const w = img.width + 2 * p, h = img.height + 2 * p, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + p) * w + p) * 4);
  return { width: w, height: h, data };
}

// The worker's job and the page fallback: base picture (or a colour / nothing) with the moved piece drawn over it.
// msg: { piece: {width,height,data}, px, py (piece document position, with its clear border), mesh: { uv, xy, tris },
//        out: { x, y, w, h }, base?: {width,height,data} (the size of out), quality }
export function renderJob(msg, opts = {}) {
  const { piece, px, py, mesh, out: r, base, quality } = msg;
  const out = { width: r.w, height: r.h, data: base ? new Uint8ClampedArray(base.data) : new Uint8ClampedArray(r.w * r.h * 4) };
  renderMesh(piece, mesh, out, { sx: px, sy: py, ox: r.x, oy: r.y, quality, signal: opts.signal, onProgress: opts.onProgress });
  return out;
}
