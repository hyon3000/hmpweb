// Paint: selections and fill regions as soft masks { width, height, data: Uint8Array 0..255 } in document pixels.
// Flood fill / magic wand with tolerance, select by colour, rectangle / ellipse / polygon masks with smooth edges,
// add / subtract / intersect, invert, feather, grow, shrink, border, smooth, and the outline used for the marching ants.
// Pure functions, no DOM.

export const makeMask = (width, height, value = 0) => { const m = { width, height, data: new Uint8Array(width * height) }; if (value) m.data.fill(value); return m; };
export const cloneMask = m => ({ width: m.width, height: m.height, data: new Uint8Array(m.data) });

/* ---------- flood fill / magic wand ---------- */
// Region of pixels similar to the pixel at (x, y): every channel (r, g, b, a) differs by at most tolerance (0..255), and
// a fading edge of the clicked colour belongs to it (the same colour, less opaque: an anti-aliased or softly erased edge), so
// filling or erasing a colour leaves no faint outline of it. Fully transparent pixels are all alike.
// contiguous: only pixels connected to (x, y) (4-neighbour); otherwise every similar pixel of the picture (select by colour).
// img may be offset inside the mask's frame by (ox, oy) (a layer smaller than the document). Returns a mask (0 or 255).
export function floodMask(img, x, y, { tolerance = 32, contiguous = true, width, height, ox = 0, oy = 0 } = {}) {
  const W = width ?? img.width, H = height ?? img.height, out = makeMask(W, H);
  const lx = Math.floor(x) - ox, ly = Math.floor(y) - oy, IW = img.width, IH = img.height, d = img.data;
  // a seed outside the layer means "transparent pixels": they are all alike
  const inside = lx >= 0 && ly >= 0 && lx < IW && ly < IH, s = inside ? (ly * IW + lx) * 4 : -1;
  const r0 = inside ? d[s] : 0, g0 = inside ? d[s + 1] : 0, b0 = inside ? d[s + 2] : 0, a0 = inside ? d[s + 3] : 0, t = Math.max(0, tolerance);
  // similarity of document pixel (i, j): pixels outside the layer count as transparent black
  const like = (i, j) => {
    const li = i - ox, lj = j - oy;
    let r = 0, g = 0, b = 0, a = 0;
    if (li >= 0 && lj >= 0 && li < IW && lj < IH) { const o = (lj * IW + li) * 4; r = d[o]; g = d[o + 1]; b = d[o + 2]; a = d[o + 3]; }
    // fully transparent pixels are alike whatever their hidden colour
    if (a === 0 && a0 === 0) return true;
    const near = Math.abs(r - r0) <= t && Math.abs(g - g0) <= t && Math.abs(b - b0) <= t;
    // the clicked colour fading out (a click on a nearly transparent pixel compares transparency as usual)
    if (near && a0 >= 16 && a >= 8 && a < a0) return true;
    return near && Math.abs(a - a0) <= t;
  };
  const sx = Math.floor(x), sy = Math.floor(y);
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return out;
  if (!contiguous) {
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (like(i, j)) out.data[j * W + i] = 255;
    return out;
  }
  // scanline fill with an explicit stack of seeds
  const m = out.data, stack = [sx, sy];
  while (stack.length) {
    const j = stack.pop(), i0 = stack.pop();
    if (m[j * W + i0] || !like(i0, j)) continue;
    let l = i0, r = i0;
    while (l > 0 && !m[j * W + l - 1] && like(l - 1, j)) l--;
    while (r < W - 1 && !m[j * W + r + 1] && like(r + 1, j)) r++;
    m.fill(255, j * W + l, j * W + r + 1);
    for (const nj of [j - 1, j + 1]) {
      if (nj < 0 || nj >= H) continue;
      let open = false;
      for (let i = l; i <= r; i++) {
        const ok = !m[nj * W + i] && like(i, nj);
        if (ok && !open) { stack.push(i, nj); open = true; } else if (!ok) open = false;
      }
    }
  }
  return out;
}

/* ---------- shapes ---------- */
export function rectMask(W, H, x0, y0, x1, y1) {
  const m = makeMask(W, H);
  const l = Math.max(0, Math.round(Math.min(x0, x1))), r = Math.min(W, Math.round(Math.max(x0, x1)));
  const t = Math.max(0, Math.round(Math.min(y0, y1))), b = Math.min(H, Math.round(Math.max(y0, y1)));
  for (let j = t; j < b; j++) m.data.fill(255, j * W + l, j * W + r);
  return m;
}
// Smooth-edged ellipse inscribed in the box (4 x 4 samples per edge pixel).
export function ellipseMask(W, H, x0, y0, x1, y1, smooth = true) {
  const m = makeMask(W, H), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
  if (rx < 0.5 || ry < 0.5) return m;
  const inE = (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  const t = Math.max(0, Math.floor(cy - ry)), b = Math.min(H, Math.ceil(cy + ry));
  for (let j = t; j < b; j++) {
    const yc = j + 0.5, dy = (yc - cy) / ry, half = dy * dy < 1 ? rx * Math.sqrt(1 - dy * dy) : 0;
    const l = Math.max(0, Math.floor(cx - half - 1)), r = Math.min(W, Math.ceil(cx + half + 1));
    for (let i = l; i < r; i++) {
      let v;
      const c00 = inE(i, j), c11 = inE(i + 1, j + 1), c10 = inE(i + 1, j), c01 = inE(i, j + 1);
      if (c00 && c11 && c10 && c01) v = 255;
      else if (!smooth) v = inE(i + 0.5, j + 0.5) ? 255 : 0;
      else { let n = 0; for (let a = 0; a < 4; a++) for (let c = 0; c < 4; c++) if (inE(i + (a + 0.5) / 4, j + (c + 0.5) / 4)) n++; v = Math.round(n * 255 / 16); }
      m.data[j * W + i] = v;
    }
  }
  return m;
}
// Polygon (free-form / lasso / polygonal lasso) filled with the non-zero rule; smooth edges use 4 sub-rows and exact
// horizontal coverage.
export function polygonMask(W, H, points, smooth = true) {
  const m = makeMask(W, H), n = points.length;
  if (n < 3) return m;
  const ys = points.map(p => p[1]), top = Math.max(0, Math.floor(Math.min(...ys))), bot = Math.min(H, Math.ceil(Math.max(...ys)));
  const SUB = smooth ? 4 : 1, acc = new Float32Array(W + 1);
  for (let j = top; j < bot; j++) {
    acc.fill(0);
    let any = false;
    for (let s = 0; s < SUB; s++) {
      const y = j + (s + 0.5) / SUB, xs = [];
      for (let k = 0; k < n; k++) {
        const [ax, ay] = points[k], [bx, by] = points[(k + 1) % n];
        if ((ay <= y && by > y) || (by <= y && ay > y)) xs.push([ax + (y - ay) * (bx - ax) / (by - ay), by > ay ? 1 : -1]);
      }
      if (!xs.length) continue;
      xs.sort((a, b) => a[0] - b[0]);
      let wind = 0;
      for (let k = 0; k < xs.length - 1; k++) {
        wind += xs[k][1];
        if (!wind) continue;
        const a = Math.max(0, xs[k][0]), b = Math.min(W, xs[k + 1][0]);
        if (b <= a) continue;
        any = true;
        if (!smooth) { const ia = Math.round(a), ib = Math.round(b); for (let i = ia; i < ib; i++) acc[i] = 1; continue; }
        const ia = Math.floor(a), ib = Math.floor(b);
        if (ia === ib) { acc[ia] += (b - a) / SUB; continue; }
        acc[ia] += (ia + 1 - a) / SUB;
        for (let i = ia + 1; i < ib; i++) acc[i] += 1 / SUB;
        if (ib < W) acc[ib] += (b - ib) / SUB;
      }
    }
    if (!any) continue;
    const row = j * W;
    for (let i = 0; i < W; i++) if (acc[i] > 0) m.data[row + i] = Math.min(255, Math.round(acc[i] * 255));
  }
  return m;
}

// The same filled polygon, made only over its own box (cut to W x H): { x, y, w, h, data } or null when it covers nothing.
export function polygonMaskBox(W, H, points, smooth = true) {
  if (points.length < 3) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const bx = Math.max(0, Math.floor(x0)), by = Math.max(0, Math.floor(y0)), bw = Math.min(W, Math.ceil(x1)) - bx, bh = Math.min(H, Math.ceil(y1)) - by;
  if (bw <= 0 || bh <= 0) return null;
  const m = polygonMask(bw, bh, points.map(([x, y]) => [x - bx, y - by]), smooth);
  return { x: bx, y: by, w: bw, h: bh, data: m.data };
}

/* ---------- contours (selection to path) ---------- */
// The outlines of the selected area (>= threshold) as closed polylines with sub-pixel corners: marching squares on the
// values at the pixel centres, the edge placed where the value crosses threshold - 0.5 (a soft edge gives the true outline,
// a hard edge runs along the pixel borders with 45° cuts at the corners). Returns [{ points: [[x, y], ...], area }]:
// area > 0 for an outer outline (the selection is on its left when walking it on screen), < 0 for a hole.
const MS = (() => { // for each case (corners a b c d = top-left, top-right, bottom-right, bottom-left, bits 8 4 2 1) and
  // saddle choice: the segments as [from edge, to edge] with the inside on the left. Edges 0 top, 1 right, 2 bottom, 3 left.
  const C = [[0, 0], [1, 0], [1, 1], [0, 1]], E = [[0, 1], [1, 2], [3, 2], [0, 3]], mid = e => [(C[E[e][0]][0] + C[E[e][1]][0]) / 2, (C[E[e][0]][1] + C[E[e][1]][1]) / 2];
  const shared = (e1, e2) => E[e1].find(c => E[e2].includes(c));
  const orient = (e1, e2, p, left) => { const s = mid(e1), t = mid(e2), cr = (t[0] - s[0]) * (p[1] - s[1]) - (t[1] - s[1]) * (p[0] - s[0]); return (cr < 0) === left ? [e1, e2] : [e2, e1]; };
  const table = [];
  for (let cs = 0; cs < 16; cs++) for (const centre of [false, true]) {
    const inside = [8, 4, 2, 1].map(b => (cs & b) !== 0), cross = [0, 1, 2, 3].filter(e => inside[E[e][0]] !== inside[E[e][1]]);
    let pairs;
    if (cross.length === 2) pairs = [cross];
    else if (cross.length === 4) { // saddle: either the two inside corners are joined through the centre or they are not
      const cutIn = !centre; // centre outside: each inside corner gets its own segment
      pairs = [[0, 3], [1, 2], [0, 1], [2, 3]].filter(([e1, e2]) => inside[shared(e1, e2)] === cutIn);
    } else pairs = [];
    table[cs * 2 + (centre ? 1 : 0)] = pairs.map(([e1, e2]) => {
      const q = shared(e1, e2);
      if (q !== undefined) return orient(e1, e2, C[q], inside[q]);
      return orient(e1, e2, C[inside.indexOf(true)], true);
    });
  }
  return table;
})();
export function maskContours(m, threshold = 128) {
  const b = maskBounds(m, threshold); if (!b) return [];
  const W = m.width, src = m.data, GW = b.w + 2, GH = b.h + 2, ox = b.x - 1, oy = b.y - 1, L = threshold - 0.5;
  const g = new Uint8Array(GW * GH); // the box with one empty sample on every side
  for (let j = 0; j < b.h; j++) g.set(src.subarray((b.y + j) * W + b.x, (b.y + j) * W + b.x + b.w), (j + 1) * GW + 1);
  const next = new Int32Array(GW * GH * 2).fill(-1); // edge id -> the edge the outline goes on to
  const eid = (i, j, e) => e === 0 ? (j * GW + i) * 2 : e === 1 ? (j * GW + i + 1) * 2 + 1 : e === 2 ? ((j + 1) * GW + i) * 2 : (j * GW + i) * 2 + 1;
  for (let j = 0; j < GH - 1; j++) for (let i = 0; i < GW - 1; i++) {
    const a = g[j * GW + i], bb = g[j * GW + i + 1], c = g[(j + 1) * GW + i + 1], d = g[(j + 1) * GW + i];
    const cs = (a >= threshold ? 8 : 0) | (bb >= threshold ? 4 : 0) | (c >= threshold ? 2 : 0) | (d >= threshold ? 1 : 0);
    if (cs === 0 || cs === 15) continue;
    const segs = MS[cs * 2 + ((cs === 5 || cs === 10) && (a + bb + c + d) / 4 >= L ? 1 : 0)];
    for (const [e1, e2] of segs) next[eid(i, j, e1)] = eid(i, j, e2);
  }
  const point = id => { // where the outline crosses edge id (document pixels; sample (i, j) sits at the centre of pixel (ox + i, oy + j))
    const v = id >> 1, i = v % GW, j = (v - i) / GW, vert = id & 1, a = g[v], c = vert ? g[v + GW] : g[v + 1], t = (L - a) / (c - a);
    return vert ? [ox + i + 0.5, oy + j + 0.5 + t] : [ox + i + 0.5 + t, oy + j + 0.5];
  };
  const out = [];
  for (let start = 0; start < next.length; start++) {
    if (next[start] < 0) continue;
    const pts = [];
    let id = start, area = 0, guard = next.length;
    while (id >= 0 && guard--) { pts.push(point(id)); const n = next[id]; next[id] = -1; id = n === start ? -1 : n; }
    for (let k = 0, n = pts.length; k < n; k++) { const p = pts[k], q = pts[(k + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    if (pts.length >= 3) out.push({ points: pts, area: -area / 2 });
  }
  return out;
}

/* ---------- combining ---------- */
// mode: 'replace' | 'add' | 'subtract' | 'intersect'. a may be null (no selection = nothing selected yet).
export function combine(a, b, mode = 'replace') {
  if (mode === 'replace') return cloneMask(b);
  if (!a) return mode === 'add' ? cloneMask(b) : makeMask(b.width, b.height);
  const out = makeMask(a.width, a.height), A = a.data, B = b.data, O = out.data;
  for (let i = 0; i < O.length; i++) {
    const x = A[i], y = B[i];
    O[i] = mode === 'add' ? Math.max(x, y) : mode === 'subtract' ? Math.min(x, 255 - y) : Math.min(x, y);
  }
  return out;
}
export function invertMask(m) { const out = makeMask(m.width, m.height); for (let i = 0; i < m.data.length; i++) out.data[i] = 255 - m.data[i]; return out; }
export function isEmpty(m) { const d = m.data; for (let i = 0; i < d.length; i++) if (d[i]) return false; return true; }
// Bounding box of the non-zero pixels: { x, y, w, h } or null.
export function maskBounds(m, threshold = 1) {
  const W = m.width, H = m.height, d = m.data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let j = 0; j < H; j++) {
    const row = j * W;
    let first = -1, last = -1;
    for (let i = 0; i < W; i++) if (d[row + i] >= threshold) { if (first < 0) first = i; last = i; }
    if (first < 0) continue;
    if (first < x0) x0 = first; if (last > x1) x1 = last; if (j < y0) y0 = j; y1 = j;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/* ---------- feather, grow, shrink, border, smooth ---------- */
// Box blur of radius r along rows then columns, three times (close to a Gaussian of sigma ~ r).
function boxBlur(src, W, H, r) {
  const a = Float32Array.from(src), b = new Float32Array(src.length), n = 2 * r + 1;
  const pass = (from, to, len, lines, step, lineStep) => {
    for (let l = 0; l < lines; l++) {
      const base = l * lineStep;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += from[base + Math.min(len - 1, Math.max(0, k)) * step];
      for (let i = 0; i < len; i++) {
        to[base + i * step] = sum / n;
        sum += from[base + Math.min(len - 1, i + r + 1) * step] - from[base + Math.max(0, i - r) * step];
      }
    }
  };
  for (let k = 0; k < 3; k++) { pass(a, b, W, H, 1, W); pass(b, a, H, W, W, 1); }
  return a;
}
// Soft edges: three box blurs of radius round(radius / 2), a spread (variance) of r (r + 1). Under a pixel (the anti-aliasing
// of the Fill tool, 0.75, and of the magic wand, 0.6) one [w, 1 - 2w, w] pass each way gives the same spread, so the pixels
// along the edge get in-between values there too.
export function featherMask(m, radius) {
  const half = Math.max(0, +radius || 0) / 2, r = Math.round(half);
  if (r >= 1) {
    const f = boxBlur(m.data, m.width, m.height, r), out = makeMask(m.width, m.height);
    for (let i = 0; i < f.length; i++) out.data[i] = Math.round(f[i]);
    return out;
  }
  if (!(half > 0)) return cloneMask(m);
  const W = m.width, H = m.height, w = half * (half + 1) / 2, c = 1 - 2 * w, a = Float32Array.from(m.data), b = new Float32Array(a.length), out = makeMask(W, H);
  for (let y = 0; y < H; y++) { const o = y * W; for (let x = 0; x < W; x++) b[o + x] = c * a[o + x] + w * (a[o + Math.max(0, x - 1)] + a[o + Math.min(W - 1, x + 1)]); }
  for (let y = 0; y < H; y++) { const o = y * W, up = Math.max(0, y - 1) * W, dn = Math.min(H - 1, y + 1) * W; for (let x = 0; x < W; x++) out.data[o + x] = Math.round(c * b[o + x] + w * (b[up + x] + b[dn + x])); }
  return out;
}
export function smoothMask(m, radius) {
  const f = featherMask(m, radius);
  for (let i = 0; i < f.data.length; i++) f.data[i] = f.data[i] >= 128 ? 255 : 0;
  return f;
}
// Squared Euclidean distance (in pixels) from every pixel to the nearest pixel where on(i) is true (Felzenszwalb).
function distance2(W, H, on) {
  const INF = 1e20, D = new Float32Array(W * H), n = Math.max(W, H);
  const f = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n), out = new Float64Array(n);
  const dt1 = len => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s;
      while (true) { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); if (s <= z[k] && k > 0) k--; else break; }
      if (s <= z[k]) { v[0] = q; z[0] = -INF; z[1] = INF; k = 0; continue; }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; out[q] = (q - p) * (q - p) + f[p]; }
  };
  for (let i = 0; i < W; i++) { for (let j = 0; j < H; j++) f[j] = on(j * W + i) ? 0 : INF; dt1(H); for (let j = 0; j < H; j++) D[j * W + i] = out[j]; }
  for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) f[i] = D[j * W + i]; dt1(W); for (let i = 0; i < W; i++) D[j * W + i] = out[i]; }
  return D;
}
export function growMask(m, r) {
  if (r <= 0) return cloneMask(m);
  const D = distance2(m.width, m.height, i => m.data[i] >= 128), out = cloneMask(m), r2 = r * r;
  for (let i = 0; i < D.length; i++) if (D[i] <= r2) out.data[i] = 255;
  return out;
}
export function shrinkMask(m, r) {
  if (r <= 0) return cloneMask(m);
  const D = distance2(m.width, m.height, i => m.data[i] < 128), out = cloneMask(m), r2 = r * r;
  for (let i = 0; i < D.length; i++) if (D[i] <= r2) out.data[i] = 0;
  return out;
}
// A band of the given width centred on the selection edge.
export function borderMask(m, width) {
  const h = Math.max(1, width / 2), g = growMask(m, h), s = shrinkMask(m, h);
  for (let i = 0; i < g.data.length; i++) g.data[i] = Math.max(0, g.data[i] - s.data[i]);
  return g;
}

/* ---------- outline (marching ants) ---------- */
// Edges between selected (>= threshold) and unselected pixels as segments [x0, y0, x1, y1, ...] in document pixels;
// horizontal runs and vertical runs are merged. Returns null when there would be more than max segments.
export function outline(m, threshold = 128, max = 400000) {
  const W = m.width, H = m.height, d = m.data, seg = [], b = maskBounds(m, threshold);
  if (!b) return seg;
  const on = (i, j) => i >= 0 && j >= 0 && i < W && j < H && d[j * W + i] >= threshold;
  const X0 = b.x, Y0 = b.y, X1 = b.x + b.w, Y1 = b.y + b.h;
  for (let j = Y0; j <= Y1; j++) { // horizontal edges on the line y = j
    let start = -1;
    for (let i = X0; i <= X1; i++) {
      const edge = i < X1 && on(i, j - 1) !== on(i, j);
      if (edge && start < 0) start = i;
      else if (!edge && start >= 0) { seg.push(start, j, i, j); start = -1; if (seg.length > max * 4) return null; }
    }
  }
  for (let i = X0; i <= X1; i++) { // vertical edges on the line x = i
    let start = -1;
    for (let j = Y0; j <= Y1; j++) {
      const edge = j < Y1 && on(i - 1, j) !== on(i, j);
      if (edge && start < 0) start = j;
      else if (!edge && start >= 0) { seg.push(i, start, i, j); start = -1; if (seg.length > max * 4) return null; }
    }
  }
  return seg;
}
