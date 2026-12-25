// Paint: the live-wire behind the Magnetic lasso (Photoshop) / Intelligent scissors (GIMP); Mortensen and Barrett,
// "Intelligent Scissors for Image Composition" (SIGGRAPH 1995). edgeCost() makes the cost of walking through each pixel
// (low on edges: strong colour gradient, a Laplacian zero crossing; the walking direction should follow the edge); it is
// heavy and runs in livewire-worker.mjs. LiveWire finds the cheapest pixel path between two points inside a corridor
// around where the pointer went (Width), which keeps it fast and keeps it on the edge the person is tracing. Pure.
import { gaussBuf } from '../../fx/core.mjs?v=7a922d3f';
import { resizeArea } from '../../layers/util.mjs?v=f3f2b050';

export const MAX_MAP = 12e6; // bigger pictures get a smaller edge map (the lasso still works in picture pixels)
const WZ = 0.3, WG = 0.45, WD = 0.25, EPS = 0.04; // weights: zero crossing, gradient, direction; and a little for length
const SQ2 = Math.SQRT2;

// The edge map of an RGBA picture: { width, height, scale (picture px per map px), cost: Float32Array (zero crossing and
// gradient terms, 0..0.75), dir: Int8Array (2 per pixel: unit gradient direction x 127, 0 where there is no edge) }.
// contrast (1..100 %): edges whose colour step is weaker than this are left out, like Photoshop's Contrast.
export function edgeCost(img, { contrast = 10, signal = null, onProgress = null } = {}) {
  let src = img, scale = 1;
  if (img.width * img.height > MAX_MAP) { scale = Math.sqrt(img.width * img.height / MAX_MAP); src = resizeArea(img, Math.round(img.width / scale), Math.round(img.height / scale)); scale = img.width / src.width; }
  const W = src.width, H = src.height, n = W * H, d = src.data, check = () => { if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' }); };
  const c = new Float32Array(n * 3); // colour over middle grey, so the edge of a transparent area counts
  for (let p = 0, i = 0; p < n; p++, i += 4) { const a = d[i + 3] / 255, g = 128 * (1 - a); c[p * 3] = d[i] * a + g; c[p * 3 + 1] = d[i + 1] * a + g; c[p * 3 + 2] = d[i + 2] * a + g; }
  const b = gaussBuf(c, W, H, 3, 1, 1, { signal });
  onProgress?.(0.3); check();
  const G = new Float32Array(n), dir = new Int8Array(n * 2), lum = new Float32Array(n);
  for (let p = 0; p < n; p++) lum[p] = (b[p * 3] + b[p * 3 + 1] + b[p * 3 + 2]) / 3;
  for (let y = 0; y < H; y++) {
    const ym = y > 0 ? y - 1 : y, yp = y < H - 1 ? y + 1 : y;
    for (let x = 0; x < W; x++) {
      const xm = x > 0 ? x - 1 : x, xp = x < W - 1 ? x + 1 : x;
      let best = 0, bx = 0, by = 0;
      for (let k = 0; k < 3; k++) { // Sobel on each colour channel; the strongest one counts
        const A = b[(ym * W + xm) * 3 + k], B = b[(ym * W + x) * 3 + k], C = b[(ym * W + xp) * 3 + k], D = b[(y * W + xm) * 3 + k], F = b[(y * W + xp) * 3 + k], Gg = b[(yp * W + xm) * 3 + k], Hh = b[(yp * W + x) * 3 + k], I = b[(yp * W + xp) * 3 + k];
        const gx = (C + 2 * F + I) - (A + 2 * D + Gg), gy = (Gg + 2 * Hh + I) - (A + 2 * B + C), m = gx * gx + gy * gy;
        if (m > best) { best = m; bx = gx; by = gy; }
      }
      const p = y * W + x, m = Math.sqrt(best);
      G[p] = m / 2.5; // about the colour step across the edge (0..255)
      if (m > 1e-6) { dir[p * 2] = Math.round(bx / m * 127); dir[p * 2 + 1] = Math.round(by / m * 127); }
    }
    if ((y & 127) === 0) check();
  }
  onProgress?.(0.65);
  const T = Math.max(1, contrast) / 100 * 255;
  // a robust top of the gradient scale (99.5th percentile), so one extreme pixel does not flatten everything
  const hist = new Uint32Array(1024); let cnt = 0;
  for (let p = 0; p < n; p += 3) { const v = Math.min(1023, G[p] * 2 | 0); hist[v]++; cnt++; }
  let acc = 0, top = 1023; for (let v = 1023; v >= 0; v--) { acc += hist[v]; if (acc > cnt * 0.005) { top = v; break; } }
  const Gmax = Math.max(T * 3, top / 2, T + 20);
  const lap = new Float32Array(n); // the Laplacian of the smoothed brightness
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const p = y * W + x; lap[p] = lum[p - 1] + lum[p + 1] + lum[p - W] + lum[p + W] - 4 * lum[p]; }
  const cost = new Float32Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, g = G[p];
    const fG = g < T ? 1 : 1 - Math.min(1, (g - T) / (Gmax - T));
    let fZ = 1;
    if (g >= 0.5 * T && x > 1 && y > 1 && x < W - 2 && y < H - 2) { // a zero crossing of the Laplacian, on the side nearer zero
      const L = lap[p], aL = Math.abs(L);
      for (const q of [p - 1, p + 1, p - W, p + W]) { const Lq = lap[q]; if ((L > 0) !== (Lq > 0) && aL <= Math.abs(Lq)) { fZ = 0; break; } }
    }
    if (g < 0.5 * T) { dir[p * 2] = 0; dir[p * 2 + 1] = 0; }
    cost[p] = WZ * fZ + WG * fG;
  }
  onProgress?.(1);
  return { width: W, height: H, scale, cost, dir };
}

// acos on [-1, 1] from a table (the direction term is worked out for every step of every search)
const ACOS = new Float32Array(513); for (let i = 0; i <= 512; i++) ACOS[i] = Math.acos(i / 256 - 1);
const acos = v => ACOS[Math.max(0, Math.min(512, Math.round((v + 1) * 256)))];
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [-1, 1], [1, -1]];

// A min-heap of (key, value) with typed arrays (duplicates allowed; stale entries are skipped by the caller)
class Heap {
  constructor(cap = 1024) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  push(key, val) {
    if (this.n === this.k.length) { const k = new Float64Array(this.n * 2), v = new Int32Array(this.n * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v; }
    let i = this.n++; const K = this.k, V = this.v;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() { // returns the value; the key is in this.top
    const K = this.k, V = this.v, rv = V[0]; this.top = K[0];
    const n = --this.n, key = K[n], val = V[n];
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= key) break; K[i] = K[c]; V[i] = V[c]; i = c; }
    K[i] = key; V[i] = val;
    return rv;
  }
}

export class LiveWire {
  constructor(map) { this.map = map; this.box = null; }
  // The corridor: discs of radius R around the points and capsules between consecutive points (map pixels)
  setCorridor(points, R) {
    const { width: W, height: H } = this.map;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of points) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const bx = Math.max(0, Math.floor(x0 - R - 1)), by = Math.max(0, Math.floor(y0 - R - 1)), ex = Math.min(W, Math.ceil(x1 + R + 2)), ey = Math.min(H, Math.ceil(y1 + R + 2));
    const bw = Math.max(1, ex - bx), bh = Math.max(1, ey - by), m = new Uint8Array(bw * bh), R2 = R * R;
    const cap = (ax, ay, cx, cy) => {
      const sx0 = Math.max(bx, Math.floor(Math.min(ax, cx) - R)), sy0 = Math.max(by, Math.floor(Math.min(ay, cy) - R)), sx1 = Math.min(ex - 1, Math.ceil(Math.max(ax, cx) + R)), sy1 = Math.min(ey - 1, Math.ceil(Math.max(ay, cy) + R));
      const dx = cx - ax, dy = cy - ay, l2 = dx * dx + dy * dy;
      for (let y = sy0; y <= sy1; y++) for (let x = sx0; x <= sx1; x++) {
        const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, ex2 = ax + t * dx - x, ey2 = ay + t * dy - y;
        if (ex2 * ex2 + ey2 * ey2 <= R2) m[(y - by) * bw + x - bx] = 1;
      }
    };
    if (points.length === 1) cap(points[0][0], points[0][1], points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) cap(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
    this.box = { x: bx, y: by, w: bw, h: bh, m };
    return this.box;
  }
  // The cheapest path of map pixels from a to b ([x, y] integers) inside the corridor: [[x, y], ...] from a to b, or null
  shortest(a, b) {
    const box = this.box, { width: W, cost, dir } = this.map; if (!box) return null;
    const { x: bx, y: by, w: bw, h: bh, m } = box, inside = (x, y) => x >= bx && y >= by && x < bx + bw && y < by + bh && m[(y - by) * bw + x - bx];
    if (!inside(a[0], a[1]) || !inside(b[0], b[1])) return null;
    const N = bw * bh, dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N), heap = new Heap(Math.min(N, 4096));
    const sI = (a[1] - by) * bw + a[0] - bx, tI = (b[1] - by) * bw + b[0] - bx;
    dist[sI] = 0; heap.push(0, sI);
    while (heap.n) {
      const i = heap.pop(), di = heap.top;
      if (done[i] || di > dist[i]) continue;
      done[i] = 1;
      if (i === tI) break;
      const ix = i % bw, iy = (i - ix) / bw, X = ix + bx, Y = iy + by, P = Y * W + X;
      const dpx = dir[P * 2 + 1] / 127, dpy = -dir[P * 2] / 127; // the edge runs across the gradient
      for (let k = 0; k < 8; k++) {
        const nx = ix + N8[k][0], ny = iy + N8[k][1];
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const j = ny * bw + nx; if (done[j] || !m[j]) continue;
        const Q = (ny + by) * W + nx + bx, diag = k >= 4, len = diag ? SQ2 : 1;
        let lx = N8[k][0] / len, ly = N8[k][1] / len;
        if (dpx * lx + dpy * ly < 0) { lx = -lx; ly = -ly; }
        const dqx = dir[Q * 2 + 1] / 127, dqy = -dir[Q * 2] / 127;
        const fD = (acos(dpx * lx + dpy * ly) + acos(lx * dqx + ly * dqy)) * (2 / (3 * Math.PI));
        const nd = di + (cost[Q] + WD * fD + EPS) * len;
        if (nd < dist[j]) { dist[j] = nd; prev[j] = i; heap.push(nd, j); }
      }
    }
    if (!done[tI]) return null;
    const out = [];
    for (let i = tI; i >= 0; i = prev[i]) { const ix = i % bw; out.push([ix + bx, (i - ix) / bw + by]); if (i === sI) break; }
    return out.reverse();
  }
  // The best edge pixel within R of p (map pixels): low cost, and near p when costs tie
  snap(p, R) {
    const { width: W, height: H, cost } = this.map, px = Math.round(p[0]), py = Math.round(p[1]);
    let best = null, bc = Infinity;
    for (let y = Math.max(0, Math.floor(py - R)); y <= Math.min(H - 1, Math.ceil(py + R)); y++) for (let x = Math.max(0, Math.floor(px - R)); x <= Math.min(W - 1, Math.ceil(px + R)); x++) {
      const d2 = (x - p[0]) ** 2 + (y - p[1]) ** 2; if (d2 > R * R) continue;
      const c = cost[y * W + x] + 0.12 * Math.sqrt(d2) / Math.max(1, R);
      if (c < bc) { bc = c; best = [x, y]; }
    }
    return best || [Math.max(0, Math.min(W - 1, px)), Math.max(0, Math.min(H - 1, py))];
  }
}

// The tracing itself, without the page: anchors, the cheapest paths between them, the live part to the pointer, and anchors
// laid automatically where the live path has stopped changing (Frequency). Points in and out are picture pixels.
//   width: how far from the pointer an edge is looked for (picture px); spacing: picture px between automatic anchors
//   (Infinity: none). map: an edge map from edgeCost(), or null (straight lines until it is ready).
export class LassoTrace {
  constructor(map, { width = 10, spacing = Infinity } = {}) {
    this.width = width; this.spacing = spacing; this.anchors = []; this.segs = []; this.traj = []; this.live = null; this.recent = []; this.cursor = null;
    this.setMap(map);
  }
  setMap(map) { // a new map (it may have another scale): what is traced so far keeps its place in the picture
    const s0 = this.s || 1, s1 = map?.scale || 1, f = q => [(q[0] + 0.5) * s0 / s1 - 0.5, (q[1] + 0.5) * s0 / s1 - 0.5];
    this.map = map || null; this.lw = map ? new LiveWire(map) : null; this.s = s1;
    if (s0 !== s1 && this.anchors) { this.anchors = this.anchors.map(f); this.segs = this.segs.map(sg => sg.map(f)); this.traj = this.traj.map(f); this.live = null; this.recent = []; }
  }
  toMap(p) { return [p[0] / this.s - 0.5, p[1] / this.s - 0.5]; }
  toDoc(q) { return [(q[0] + 0.5) * this.s, (q[1] + 0.5) * this.s]; }
  get R() { return Math.max(1, this.width / this.s); }
  get started() { return this.anchors.length > 0; }
  last() { return this.anchors[this.anchors.length - 1]; }
  // the pixel the trace goes to for pointer p: the best edge near it (map px)
  target(p) {
    const q = this.toMap(p);
    if (!this.lw) return [q[0], q[1]];
    return this.lw.snap(q, this.R);
  }
  start(p) { const a = this.target(p); this.anchors = [a]; this.segs = []; this.traj = [this.toMap(p)]; this.live = null; this.recent = []; this.cursor = p; }
  // the pointer moved to p: the live path follows; returns true when an anchor was laid automatically
  update(p) {
    if (!this.started) return false;
    this.cursor = p;
    const q = this.toMap(p), t = this.traj, l = t[t.length - 1];
    if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) >= 0.75) t.push(q);
    this.live = this.route(this.last(), this.target(p), [this.last(), ...t]);
    if (!this.lw || !isFinite(this.spacing) || this.live.length < 3) return false;
    this.recent.push(this.live); if (this.recent.length > 4) this.recent.shift();
    if (this.recent.length < 4) return false;
    let k = 0, arc = 0; const D = this.spacing / this.s, first = this.recent[0]; // the part that stayed the same in the last few updates
    for (; k < first.length - 1; k++) {
      if (!this.recent.every(c => c.length > k + 1 && c[k + 1][0] === first[k + 1][0] && c[k + 1][1] === first[k + 1][1])) break;
      arc += Math.hypot(first[k + 1][0] - first[k][0], first[k + 1][1] - first[k][1]);
      if (arc >= D) { this.freeze(k + 1); return true; }
    }
    return false;
  }
  route(a, b, corridor) {
    if (this.lw) { this.lw.setCorridor(corridor, this.R); const c = this.lw.shortest([Math.round(a[0]), Math.round(a[1])], [Math.round(b[0]), Math.round(b[1])]); if (c) return c; }
    return [a, b];
  }
  // makes live[0..k] a fixed segment ending in a new anchor
  freeze(k) {
    const live = this.live; if (!live || k < 1) return;
    const seg = live.slice(0, k + 1), a = seg[seg.length - 1];
    this.segs.push(seg); this.anchors.push(a);
    let best = 0, bd = Infinity; this.traj.forEach((q, i) => { const d = Math.hypot(q[0] - a[0], q[1] - a[1]); if (d < bd) { bd = d; best = i; } });
    this.traj = this.traj.slice(best + 1);
    this.live = live.slice(k); this.recent = [];
  }
  // a click: an anchor at the end of the live path (straight: a straight segment to p instead, Photoshop's Alt+click)
  add(p, straight = false) {
    if (!this.started) { this.start(p); return; }
    if (straight) { const a = this.toMap(p); this.segs.push([this.last(), a]); this.anchors.push(a); this.traj = []; this.live = null; this.recent = []; return; }
    this.update(p);
    if (this.live && this.live.length > 1) this.freeze(this.live.length - 1);
  }
  // takes the last anchor away (Backspace); false when nothing is left
  removeLast() {
    if (this.anchors.length <= 1) { this.anchors = []; this.segs = []; this.live = null; return false; }
    this.anchors.pop(); this.segs.pop(); this.traj = []; this.live = null; this.recent = [];
    if (this.cursor) this.update(this.cursor);
    return true;
  }
  nearFirst(p, tol) { const f = this.anchors[0]; if (!f || this.anchors.length < 2) return false; const d = this.toDoc(f); return Math.hypot(p[0] - d[0], p[1] - d[1]) <= tol; }
  // The closed outline in picture pixels (the last part goes along the edge back to the first anchor), or null
  close() {
    if (this.anchors.length < 2 && !(this.live && this.live.length > 2)) return null;
    if (this.live && this.live.length > 1) { this.segs.push(this.live); this.anchors.push(this.live[this.live.length - 1]); this.live = null; }
    const a = this.last(), f = this.anchors[0];
    if (Math.hypot(a[0] - f[0], a[1] - f[1]) > 1.5) this.segs.push(this.route(a, f, [a, ...this.traj, f]));
    const pts = [];
    for (const s of this.segs) for (let i = 0; i < s.length; i++) { const q = s[i], l = pts[pts.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) pts.push(q); }
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length < 3) return null;
    return smoothLoop(pts).map(q => this.toDoc(q));
  }
  // what to draw: the fixed segments and the live one, in picture pixels
  drawn() { return { segs: this.segs.map(s => s.map(q => this.toDoc(q))), live: this.live ? this.live.map(q => this.toDoc(q)) : null, anchors: this.anchors.map(q => this.toDoc(q)) }; }
}
// A light [1 2 1] smoothing of a closed pixel path, twice: the staircase of the pixel steps goes, the shape stays
export function smoothLoop(pts) {
  let a = pts;
  for (let pass = 0; pass < 2; pass++) { const n = a.length, b = new Array(n); for (let i = 0; i < n; i++) { const p = a[(i - 1 + n) % n], q = a[i], r = a[(i + 1) % n]; b[i] = [(p[0] + 2 * q[0] + r[0]) / 4, (p[1] + 2 * q[1] + r[1]) / 4]; } a = b; }
  return a;
}
