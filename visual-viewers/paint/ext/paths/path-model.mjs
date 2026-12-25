// Paint: path geometry for the path features (Direct selection tool, path operations, selection to path). No DOM, no
// Paint state: plain functions over the path model of paint-tools.mjs (a path is its first sub-path plus path.subs; an
// anchor is { x, y, hx, hy, ix?, iy? } with handles stored as offsets from the anchor).
import { subpathsOf, handleIn } from '../../paint-tools.mjs?v=6ff4752f';
import { fitCubic } from '../../../vendor/fit-curve/fit-curve.mjs?v=8bcaa0d4';
import { fitCubicWithin } from './trace.mjs?v=47733ede';

export { subpathsOf, handleIn };
const EPS = 1e-9;

// The cubic of the segment from anchor a to anchor b: [[x, y] x 4]
export function segmentCubic(a, b) {
  const [ix, iy] = handleIn(b);
  return [[a.x, a.y], [a.x + (a.hx || 0), a.y + (a.hy || 0)], [b.x + ix, b.y + iy], [b.x, b.y]];
}
// The segments of a sub-path: [{ k (start anchor), j (end anchor), P (cubic) }], the closing one included when closed
export function segmentsOf(sp) {
  const pts = sp.points, out = [];
  for (let k = 0; k + 1 < pts.length; k++) out.push({ k, j: k + 1, P: segmentCubic(pts[k], pts[k + 1]) });
  if (sp.closed && pts.length > 1) out.push({ k: pts.length - 1, j: 0, P: segmentCubic(pts.at(-1), pts[0]) });
  return out;
}
export const isStraight = P => Math.abs(P[1][0] - P[0][0]) + Math.abs(P[1][1] - P[0][1]) < 1e-9 && Math.abs(P[2][0] - P[3][0]) + Math.abs(P[2][1] - P[3][1]) < 1e-9;
export function cubicAt(P, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0], a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]];
}
const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
// de Casteljau: the two halves of cubic P at t
export function splitCubic(P, t) {
  const q0 = lerp(P[0], P[1], t), q1 = lerp(P[1], P[2], t), q2 = lerp(P[2], P[3], t), r0 = lerp(q0, q1, t), r1 = lerp(q1, q2, t), s = lerp(r0, r1, t);
  return [[P[0], q0, r0, s], [s, r1, q2, P[3]]];
}
// The point of cubic P nearest to p: { t, d, x, y }
export function nearestOnCubic(P, p) {
  let bt = 0, bd = Infinity;
  const N = 32;
  for (let i = 0; i <= N; i++) { const t = i / N, q = cubicAt(P, t), d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < bd) { bd = d; bt = t; } }
  let lo = Math.max(0, bt - 1 / N), hi = Math.min(1, bt + 1 / N); // golden-section search around the best sample
  const f = t => { const q = cubicAt(P, t); return (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; };
  for (let it = 0; it < 30; it++) { const m1 = lo + (hi - lo) * 0.382, m2 = lo + (hi - lo) * 0.618; if (f(m1) < f(m2)) hi = m2; else lo = m1; }
  const t = (lo + hi) / 2, q = cubicAt(P, t), d = Math.sqrt(f(t));
  return d * d <= bd ? { t, d, x: q[0], y: q[1] } : (q => ({ t: bt, d: Math.sqrt(bd), x: q[0], y: q[1] }))(cubicAt(P, bt));
}
// A cubic as a polyline (enough points that no chord is more than tol away from the curve)
export function flattenCubic(P, tol = 0.25, out = [], first = true) {
  const d = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]) + Math.hypot(P[2][0] - P[1][0], P[2][1] - P[1][1]) + Math.hypot(P[3][0] - P[2][0], P[3][1] - P[2][1]);
  const n = Math.max(1, Math.min(512, Math.ceil(Math.sqrt(d / tol) * 1.2)));
  if (first) out.push([P[0][0], P[0][1]]);
  for (let i = 1; i <= n; i++) out.push(cubicAt(P, i / n));
  return out;
}
// A sub-path as one polyline (closed ones without the repeated first point)
export function flattenSub(sp, tol = 0.25) {
  const segs = segmentsOf(sp), out = [];
  if (!sp.points.length) return out;
  if (!segs.length) return [[sp.points[0].x, sp.points[0].y]];
  segs.forEach((s, i) => flattenCubic(s.P, tol, out, i === 0));
  if (sp.closed && out.length > 1) out.pop();
  return out;
}
export const polyArea = poly => { let a = 0; for (let k = 0, n = poly.length; k < n; k++) { const p = poly[k], q = poly[(k + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

/* ----- anchors ----- */
const len = (x, y) => Math.hypot(x || 0, y || 0);
// A smooth anchor: two handles pointing in opposite directions (within about 2 degrees)
export function isSmooth(q) {
  const [ix, iy] = handleIn(q), a = len(q.hx, q.hy), b = len(ix, iy);
  if (a < 1e-6 || b < 1e-6) return false;
  return (q.hx * ix + q.hy * iy) / (a * b) < -0.9994;
}
export const hasHandles = q => len(q.hx, q.hy) > 1e-6 || len(...handleIn(q)) > 1e-6;
// Sets the incoming handle, dropping ix / iy when it is the mirror of the outgoing one
export function setIn(q, ix, iy) {
  if (Math.abs(ix + (q.hx || 0)) < 1e-9 && Math.abs(iy + (q.hy || 0)) < 1e-9) { delete q.ix; delete q.iy; } else { q.ix = ix; q.iy = iy; }
}
export function setOut(q, hx, hy) { const [ix, iy] = handleIn(q); q.hx = hx; q.hy = hy; setIn(q, ix, iy); }
// Moves one handle ('out' or 'in') of q to offset (dx, dy). A smooth anchor keeps its other handle opposite (with its own
// length), unless free (Alt) makes it a corner.
export function moveHandle(q, which, dx, dy, free = false) {
  const smooth = !free && isSmooth(q), [ix, iy] = handleIn(q);
  if (which === 'out') {
    let nix = ix, niy = iy;
    if (smooth) { const L = len(ix, iy), l = len(dx, dy); if (l > 1e-9) { nix = -dx / l * L; niy = -dy / l * L; } }
    q.hx = dx; q.hy = dy; setIn(q, nix, niy);
  } else {
    let nhx = q.hx || 0, nhy = q.hy || 0;
    if (smooth) { const L = len(q.hx, q.hy), l = len(dx, dy); if (l > 1e-9) { nhx = -dx / l * L; nhy = -dy / l * L; } }
    q.hx = nhx; q.hy = nhy; setIn(q, dx, dy);
  }
}
const neighbours = (sp, k) => {
  const pts = sp.points, n = pts.length, c = sp.closed && n > 2;
  return [k > 0 ? pts[k - 1] : c ? pts[n - 1] : null, k < n - 1 ? pts[k + 1] : c ? pts[0] : null];
};
// Corner <-> smooth: a smooth anchor (or one with handles) loses its handles; a corner gets handles along the line of its
// neighbours, a third of the way to each (Photoshop's Convert Point tool, a click).
export function toggleSmooth(sp, k) {
  const q = sp.points[k];
  if (hasHandles(q)) { q.hx = 0; q.hy = 0; delete q.ix; delete q.iy; return 'corner'; }
  const [a, b] = neighbours(sp, k);
  let dx, dy;
  if (a && b) { dx = b.x - a.x; dy = b.y - a.y; } else if (b) { dx = b.x - q.x; dy = b.y - q.y; } else if (a) { dx = q.x - a.x; dy = q.y - a.y; } else return 'corner';
  const l = len(dx, dy); if (l < 1e-9) return 'corner';
  const la = a ? len(q.x - a.x, q.y - a.y) / 3 : 0, lb = b ? len(b.x - q.x, b.y - q.y) / 3 : 0;
  q.hx = dx / l * (lb || la); q.hy = dy / l * (lb || la);
  setIn(q, -dx / l * (la || lb), -dy / l * (la || lb));
  return 'smooth';
}
// Pulls symmetric handles out of an anchor to offset (dx, dy) (Convert Point tool, a drag)
export function pullHandles(q, dx, dy) { q.hx = dx; q.hy = dy; delete q.ix; delete q.iy; }
// Adds an anchor on segment k (from anchor k to the next) at t without changing the shape; returns its index
export function insertAnchor(sp, k, t) {
  const pts = sp.points, j = (k + 1) % pts.length, a = pts[k], b = pts[j], P = segmentCubic(a, b);
  const [L, R] = splitCubic(P, t), s = L[3];
  const straight = isStraight(P);
  const n = { x: s[0], y: s[1], hx: straight ? 0 : R[1][0] - s[0], hy: straight ? 0 : R[1][1] - s[1] };
  if (!straight) { setIn(n, L[2][0] - s[0], L[2][1] - s[1]); setOut(a, L[1][0] - a.x, L[1][1] - a.y); setIn(b, R[2][0] - b.x, R[2][1] - b.y); }
  pts.splice(k + 1, 0, n);
  return k + 1;
}
// Deletes anchor k; the two segments around it become one curve close to their old shape (Delete Anchor Point tool).
// Returns false when the sub-path has too few anchors left to be a path (the caller removes it).
export function deleteAnchor(sp, k) {
  const pts = sp.points, n = pts.length;
  if (n <= 2) { pts.splice(k, 1); return pts.length >= 2; }
  const [a, b] = neighbours(sp, k);
  if (!a || !b) { // an end of an open sub-path: its segment goes with it
    pts.splice(k, 1);
    if (k === 0) { const f = pts[0]; setIn(f, 0, 0); } else { const l = pts.at(-1); setOut(l, 0, 0); }
    return pts.length >= 2;
  }
  const q = pts[k], P1 = segmentCubic(a, q), P2 = segmentCubic(q, b);
  if (isStraight(P1) && isStraight(P2)) { pts.splice(k, 1); return true; }
  const samples = flattenCubic(P1, 0.2); flattenCubic(P2, 0.2, samples, false);
  const tan = (p, h, far) => { const l = len(h[0], h[1]); if (l > 1e-9) return [h[0] / l, h[1] / l]; const d = [far[0] - p[0], far[1] - p[1]], m = len(d[0], d[1]) || 1; return [d[0] / m, d[1] / m]; };
  const tl = tan([a.x, a.y], [a.hx || 0, a.hy || 0], samples[Math.min(samples.length - 1, 3)]);
  const tr = tan([b.x, b.y], handleIn(b), samples[Math.max(0, samples.length - 4)]);
  // the closest single curve: tight fits first (those also adjust the spacing along the curve), then whatever one curve gives
  let c = null;
  for (const e of [0.25, 1, 4, 16]) { const cs = fitCubicWithin(samples, tl, tr, e); if (cs.length === 1) { c = cs[0]; break; } }
  c ||= fitCubic(samples, tl, tr, Infinity)[0];
  setOut(a, c[1][0] - a.x, c[1][1] - a.y); setIn(b, c[2][0] - b.x, c[2][1] - b.y);
  pts.splice(k, 1);
  return true;
}
// Drags segment P at t by (dx, dy): the handles change so the curve passes through the dragged point (Inkscape's
// weighting: near an end, mostly that end's handle moves). Returns the new [P1, P2].
export function dragCubic(P, t, dx, dy) {
  t = Math.min(0.98, Math.max(0.02, t));
  let w;
  if (t <= 1 / 6) w = 0;
  else if (t <= 0.5) w = Math.pow((6 * t - 1) / 2, 3) / 2;
  else if (t <= 5 / 6) w = (1 - Math.pow((6 * (1 - t) - 1) / 2, 3)) / 2 + 0.5;
  else w = 1;
  const f0 = (1 - w) / (3 * t * (1 - t) * (1 - t)), f1 = w / (3 * t * t * (1 - t));
  return [[P[1][0] + f0 * dx, P[1][1] + f0 * dy], [P[2][0] + f1 * dx, P[2][1] + f1 * dy]];
}

/* ----- hit testing (document pixels; tol is the reach in document pixels) ----- */
// What is under p on path: { type: 'handle', s, k, which } (only the handles in shown: a Set of 's:k' or 'all'),
// { type: 'anchor', s, k }, { type: 'segment', s, k, t, d } or null.
export function hitTest(path, p, tol, shown = 'all') {
  const subs = subpathsOf(path);
  let best = null, bd = tol;
  subs.forEach((sp, s) => sp.points.forEach((q, k) => {
    if (shown !== 'all' && !shown?.has?.(s + ':' + k)) return;
    const [ix, iy] = handleIn(q);
    for (const [which, dx, dy] of [['out', q.hx || 0, q.hy || 0], ['in', ix, iy]]) {
      if (len(dx, dy) < 1e-6) continue;
      const d = Math.hypot(p.x - q.x - dx, p.y - q.y - dy);
      if (d <= bd) { bd = d; best = { type: 'handle', s, k, which }; }
    }
  }));
  if (best) return best;
  bd = tol;
  subs.forEach((sp, s) => sp.points.forEach((q, k) => { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d <= bd) { bd = d; best = { type: 'anchor', s, k }; } }));
  if (best) return best;
  bd = tol;
  subs.forEach((sp, s) => { for (const g of segmentsOf(sp)) { const r = nearestOnCubic(g.P, [p.x, p.y]); if (r.d <= bd) { bd = r.d; best = { type: 'segment', s, k: g.k, t: r.t, d: r.d }; } } });
  return best;
}
// Even-odd inside test against the flattened sub-paths (for picking a filled path by clicking inside it)
export function insidePath(path, p) {
  let inside = false;
  for (const sp of subpathsOf(path)) {
    const poly = flattenSub(sp, 0.5); if (poly.length < 3) continue;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > p.y) !== (yj > p.y) && p.x < (xj - xi) * (p.y - yi) / (yj - yi + EPS) + xi) inside = !inside;
    }
  }
  return inside;
}
export function pathBox(path) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const sp of subpathsOf(path)) for (const [x, y] of flattenSub(sp, 0.5)) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return x0 <= x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
export function countAnchors(path) { return subpathsOf(path).reduce((n, sp) => n + sp.points.length, 0); }
// A path object from sub-paths (the first becomes the path itself)
export function pathFromSubs(name, subs) {
  const [first, ...rest] = subs.length ? subs : [{ points: [], closed: true }];
  const p = { name, points: first.points, closed: !!first.closed };
  if (first.op && first.op !== 'add') p.op = first.op;
  if (rest.length) p.subs = rest.map(s => { const c = { points: s.points, closed: !!s.closed }; if (s.op && s.op !== 'add') c.op = s.op; return c; });
  return p;
}
// Replaces the sub-paths of path in place (keeps its name)
export function setSubs(path, subs) {
  const p = pathFromSubs(path.name, subs);
  path.points = p.points; path.closed = p.closed;
  if (p.op) path.op = p.op; else delete path.op;
  if (p.subs) path.subs = p.subs; else delete path.subs;
  return path;
}
