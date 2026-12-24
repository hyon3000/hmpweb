// Paint: the two deformations behind Cage and Puppet warp. No DOM; page, Node or worker.
// - Mean value coordinates (Floater 2003; the form for any simple polygon of Hormann and Floater 2006): every point inside
//   a cage is a fixed mix of the cage's corners, so moving the corners moves the inside smoothly (GIMP's Cage tool idea).
// - As-rigid-as-possible shape deformation (Sorkine and Alexa 2007, local / global steps; in 2D like Igarashi et al. 2005):
//   a triangle mesh bends at the pins while each part stays as unstretched as it can (Photoshop's Puppet Warp idea).
//   Rigid, Normal and Distort let the parts keep their size (rigid) or grow and shrink (distort).

// Mean value coordinates of point (x, y) for the polygon cage (x0, y0, x1, y1, ...): out[i] (sum 1). tmp: scratch of 3n.
export function mvc(cage, x, y, out = new Float64Array(cage.length / 2), tmp = new Float64Array(cage.length * 1.5)) {
  const n = cage.length / 2, sx = tmp.subarray(0, n), sy = tmp.subarray(n, 2 * n), r = tmp.subarray(2 * n, 3 * n);
  for (let i = 0; i < n; i++) { sx[i] = cage[i * 2] - x; sy[i] = cage[i * 2 + 1] - y; r[i] = Math.hypot(sx[i], sy[i]); }
  out.fill(0);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (r[i] < 1e-9) { out[i] = 1; return out; }
    const A = sx[i] * sy[j] - sx[j] * sy[i], D = sx[i] * sx[j] + sy[i] * sy[j];
    if (Math.abs(A) < 1e-9 * (r[i] * r[j] + 1e-12) && D < 0) { const s = r[i] + r[j]; out[i] = r[j] / s; out[j] = r[i] / s; return out; } // on an edge
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const Ap = sx[p] * sy[i] - sx[i] * sy[p], Dp = sx[p] * sx[i] + sy[p] * sy[i], Aq = sx[i] * sy[q] - sx[q] * sy[i], Dq = sx[i] * sx[q] + sy[i] * sy[q];
    let w = 0;
    if (Ap !== 0) w += (r[p] - Dp / r[i]) / Ap;
    if (Aq !== 0) w += (r[q] - Dq / r[i]) / Aq;
    out[i] = w; sum += w;
  }
  if (Math.abs(sum) < 1e-14) { out.fill(1 / n); return out; }
  for (let i = 0; i < n; i++) out[i] /= sum;
  return out;
}
// Coordinates of many points at once (pts: x0, y0, ...): a Float64Array of n points x m cage corners.
export function mvcTable(cage, pts) {
  const m = cage.length / 2, n = pts.length / 2, out = new Float64Array(n * m), tmp = new Float64Array(m * 3);
  for (let k = 0; k < n; k++) mvc(cage, pts[k * 2], pts[k * 2 + 1], out.subarray(k * m, (k + 1) * m), tmp);
  return out;
}
// Moved points from the table and the moved cage.
export function applyTable(table, cage2, n, out = new Float64Array(n * 2)) {
  const m = cage2.length / 2;
  for (let k = 0; k < n; k++) { let x = 0, y = 0; const o = k * m; for (let i = 0; i < m; i++) { const w = table[o + i]; x += w * cage2[i * 2]; y += w * cage2[i * 2 + 1]; } out[k * 2] = x; out[k * 2 + 1] = y; }
  return out;
}
// Is (x, y) inside the polygon (even-odd)?
export function insidePolygon(poly, x, y) {
  let c = false; const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) { const xi = poly[i * 2], yi = poly[i * 2 + 1], xj = poly[j * 2], yj = poly[j * 2 + 1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; }
  return c;
}
// Distance from (x, y) to the polygon's outline.
export function polygonDistance(poly, x, y) {
  let best = Infinity; const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[j * 2], ay = poly[j * 2 + 1], bx = poly[i * 2], by = poly[i * 2 + 1], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0, d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d < best) best = d;
  }
  return best;
}
// Antialiased polygon mask (0..255) of the box r ({ x, y, w, h }, document pixels): 4 x 4 samples per pixel near the outline.
export function polygonMask(poly, r) {
  const m = new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const cx = r.x + x + 0.5, cy = r.y + y + 0.5;
    if (polygonDistance(poly, cx, cy) > 0.75) { m[y * r.w + x] = insidePolygon(poly, cx, cy) ? 255 : 0; continue; }
    let k = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if (insidePolygon(poly, r.x + x + (i + 0.5) / 4, r.y + y + (j + 0.5) / 4)) k++;
    m[y * r.w + x] = Math.round(k * 255 / 16);
  }
  return m;
}

// ---------- as rigid as possible ----------
// Banded Cholesky (A = L Lᵀ) of a symmetric positive matrix kept as rows of its lower band (bw below the diagonal).
export class Band {
  constructor(n, bw) { this.n = n; this.bw = bw; this.a = new Float64Array(n * (bw + 1)); }
  idx(i, j) { return i * (this.bw + 1) + (j - i + this.bw); } // j <= i, i - j <= bw
  add(i, j, v) { if (j > i) [i, j] = [j, i]; this.a[this.idx(i, j)] += v; }
  factor() {
    const { n, bw, a } = this, W = bw + 1;
    for (let i = 0; i < n; i++) {
      const j0 = Math.max(0, i - bw);
      for (let j = j0; j <= i; j++) {
        let s = a[i * W + (j - i + bw)]; const k0 = Math.max(j0, j - bw);
        for (let k = k0; k < j; k++) s -= a[i * W + (k - i + bw)] * a[j * W + (k - j + bw)];
        if (j === i) { if (!(s > 1e-12)) return false; a[i * W + bw] = Math.sqrt(s); }
        else a[i * W + (j - i + bw)] = s / a[j * W + bw];
      }
    }
    return true;
  }
  solve(b, x = new Float64Array(this.n)) { // in place allowed (x === b)
    const { n, bw, a } = this, W = bw + 1;
    for (let i = 0; i < n; i++) { let s = b[i]; for (let k = Math.max(0, i - bw); k < i; k++) s -= a[i * W + (k - i + bw)] * x[k]; x[i] = s / a[i * W + bw]; }
    for (let i = n - 1; i >= 0; i--) { let s = x[i]; const k1 = Math.min(n - 1, i + bw); for (let k = i + 1; k <= k1; k++) s -= a[k * W + (i - k + bw)] * x[k]; x[i] = s / a[i * W + bw]; }
    return x;
  }
}

export const MODES = { rigid: 0, normal: 0.35, distort: 1 }; // how much each part may grow or shrink
const HOLD = 1e-5;

// rest: Float64Array (x, y per vertex); tris: Uint32Array. Pins: { t (triangle), b: [b0, b1, b2] (where in it), x, y (target) }.
export class Arap {
  constructor(rest, tris) {
    this.rest = rest; this.tris = tris; this.n = rest.length / 2;
    const n = this.n, w = new Map(), key = (i, j) => i < j ? i * n + j : j * n + i;
    const addW = (i, j, v) => { const k = key(i, j); w.set(k, (w.get(k) || 0) + v); };
    for (let t = 0; t < tris.length; t += 3) {
      const v = [tris[t], tris[t + 1], tris[t + 2]];
      for (let e = 0; e < 3; e++) { // half the cotangent of the angle at the third corner
        const i = v[e], j = v[(e + 1) % 3], o = v[(e + 2) % 3];
        const ax = rest[i * 2] - rest[o * 2], ay = rest[i * 2 + 1] - rest[o * 2 + 1], bx = rest[j * 2] - rest[o * 2], by = rest[j * 2 + 1] - rest[o * 2 + 1];
        const cr = Math.abs(ax * by - ay * bx); addW(i, j, cr > 1e-12 ? 0.5 * (ax * bx + ay * by) / cr : 0);
      }
    }
    const nb = Array.from({ length: n }, () => []); let bw = 1;
    for (const [k, v] of w) { const i = Math.floor(k / n), j = k % n, ww = Math.max(v, 1e-3); nb[i].push(j, ww); nb[j].push(i, ww); bw = Math.max(bw, Math.abs(i - j)); }
    this.nb = nb.map(a => Float64Array.from(a)); this.bw = bw;
    this.rot = new Float64Array(n * 4); this.pins = []; this.W = 1e3; this.band = null;
  }
  // a new set of pins (where they hold the mesh): the matrix is factored again
  setPins(pins) {
    this.pins = pins.map(p => ({ ...p }));
    const { n, bw, nb, tris, W } = this, A = new Band(n, bw);
    for (let i = 0; i < n; i++) { const L = nb[i]; let s = 0; for (let k = 0; k < L.length; k += 2) { s += L[k + 1]; if (L[k] < i) A.add(i, L[k], -L[k + 1]); } A.add(i, i, s); }
    for (const p of this.pins) { const v = [tris[p.t * 3], tris[p.t * 3 + 1], tris[p.t * 3 + 2]]; for (let a = 0; a < 3; a++) for (let b = 0; b <= a; b++) A.add(v[a], v[b], W * p.b[a] * p.b[b]); }
    // (the pin term adds W·b bᵀ; add() puts each pair once, so the off-diagonal pairs are added once on the lower side)
    if (!this.pins.length) { this.band = null; return false; }
    for (let i = 0; i < n; i++) A.add(i, i, HOLD); // a faint pull to where each point is now: parts without pins stay put
    this.band = A.factor() ? A : null;
    return !!this.band;
  }
  // iters local / global steps from cur (x, y per vertex, changed in place); alpha: 0 rigid ... 1 free to scale
  solve(cur, iters = 4, alpha = 0) {
    if (!this.band) return cur;
    const { n, nb, rest, rot, tris, pins, W } = this, bx = new Float64Array(n), by = new Float64Array(n);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) { // best turn (and size) of the part around each vertex
        const L = nb[i]; let c = 0, s = 0, ee = 0;
        for (let k = 0; k < L.length; k += 2) {
          const j = L[k], w = L[k + 1], ex = rest[i * 2] - rest[j * 2], ey = rest[i * 2 + 1] - rest[j * 2 + 1], fx = cur[i * 2] - cur[j * 2], fy = cur[i * 2 + 1] - cur[j * 2 + 1];
          c += w * (ex * fx + ey * fy); s += w * (ex * fy - ey * fx); ee += w * (ex * ex + ey * ey);
        }
        const h = Math.hypot(c, s); let co = 1, si = 0, sc = 1;
        if (h > 1e-12) { co = c / h; si = s / h; if (alpha && ee > 1e-12) sc = Math.pow(Math.max(0.05, h / ee), alpha); }
        rot[i * 4] = co * sc; rot[i * 4 + 1] = -si * sc; rot[i * 4 + 2] = si * sc; rot[i * 4 + 3] = co * sc;
      }
      for (let i = 0; i < n; i++) {
        const L = nb[i]; let sx = 0, sy = 0;
        for (let k = 0; k < L.length; k += 2) {
          const j = L[k], w = L[k + 1] / 2, ex = rest[i * 2] - rest[j * 2], ey = rest[i * 2 + 1] - rest[j * 2 + 1];
          const r0 = rot[i * 4] + rot[j * 4], r1 = rot[i * 4 + 1] + rot[j * 4 + 1], r2 = rot[i * 4 + 2] + rot[j * 4 + 2], r3 = rot[i * 4 + 3] + rot[j * 4 + 3];
          sx += w * (r0 * ex + r1 * ey); sy += w * (r2 * ex + r3 * ey);
        }
        bx[i] = sx; by[i] = sy;
      }
      for (const p of pins) { const v = [tris[p.t * 3], tris[p.t * 3 + 1], tris[p.t * 3 + 2]]; for (let a = 0; a < 3; a++) { bx[v[a]] += W * p.b[a] * p.x; by[v[a]] += W * p.b[a] * p.y; } }
      for (let i = 0; i < n; i++) { bx[i] += HOLD * cur[i * 2]; by[i] += HOLD * cur[i * 2 + 1]; }
      this.band.solve(bx, bx); this.band.solve(by, by);
      for (let i = 0; i < n; i++) { cur[i * 2] = bx[i]; cur[i * 2 + 1] = by[i]; }
    }
    return cur;
  }
}

// The triangle under (x, y) for vertex positions pos, with where in it: { t, b: [b0, b1, b2] } or null.
export function findTriangle(pos, tris, x, y, grid = null) {
  const test = t => {
    const a = tris[t * 3] * 2, b = tris[t * 3 + 1] * 2, c = tris[t * 3 + 2] * 2;
    const x0 = pos[a], y0 = pos[a + 1], d = (pos[b] - x0) * (pos[c + 1] - y0) - (pos[c] - x0) * (pos[b + 1] - y0);
    if (Math.abs(d) < 1e-12) return null;
    const l1 = ((x - x0) * (pos[c + 1] - y0) - (y - y0) * (pos[c] - x0)) / d, l2 = ((y - y0) * (pos[b] - x0) - (x - x0) * (pos[b + 1] - y0)) / d;
    return l1 >= -1e-6 && l2 >= -1e-6 && l1 + l2 <= 1 + 1e-6 ? { t, b: [1 - l1 - l2, l1, l2] } : null;
  };
  const list = grid ? grid(x, y) : null;
  if (list) { for (const t of list) { const r = test(t); if (r) return r; } return null; }
  for (let t = tris.length / 3 - 1; t >= 0; t--) { const r = test(t); if (r) return r; } // the last drawn (front) first
  return null;
}
