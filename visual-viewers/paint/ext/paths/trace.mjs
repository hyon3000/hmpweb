// Paint: selection to path. Traces the outline of a mask into Bézier sub-paths (Photoshop: Make Work Path with a
// tolerance; GIMP: Selection to Path). The outline comes from marching squares (maskContours, sub-pixel), corners are
// found where the outline turns sharply in a short stretch and placed where the straight edges on both sides meet, the
// stretches between corners become straight segments or Bézier curves fitted within the tolerance (fit-curve, MIT,
// visual-viewers/vendor/fit-curve), holes become sub-paths that subtract. Pure: also runs in trace-worker.mjs.
import { maskContours } from '../../paint-mask.mjs?v=f048b3f6';
import { fitCubic } from '../../../vendor/fit-curve/fit-curve.mjs?v=8bcaa0d4';

const DEG = Math.PI / 180;
const norm = (x, y) => { const l = Math.hypot(x, y); return l > 1e-12 ? [x / l, y / l] : [0, 0]; };
const angleBetween = (a, b) => { const la = Math.hypot(a[0], a[1]), lb = Math.hypot(b[0], b[1]); if (la < 1e-9 || lb < 1e-9) return 0; return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (la * lb)))); };

// A closed polyline with arc lengths, and the point at any arc length (wrapping around)
function loop(pts) {
  const n = pts.length, s = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) { const p = pts[k], q = pts[(k + 1) % n]; s[k + 1] = s[k] + Math.hypot(q[0] - p[0], q[1] - p[1]); }
  const L = s[n];
  const at = u => {
    u = ((u % L) + L) % L;
    let lo = 0, hi = n; // s[lo] <= u < s[lo + 1]
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= u) lo = m; else hi = m; }
    const p = pts[lo], q = pts[(lo + 1) % n], d = s[lo + 1] - s[lo], t = d > 1e-12 ? (u - s[lo]) / d : 0;
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  };
  return { n, s, L, at };
}
// The straight line through the outline between arc lengths u0 and u1: { c (a point on it), d (unit direction) }
function lineThrough(at, u0, u1) {
  const m = Math.max(3, Math.ceil((u1 - u0) / 0.5)), P = [];
  for (let i = 0; i <= m; i++) P.push(at(u0 + (u1 - u0) * i / m));
  let cx = 0, cy = 0; for (const p of P) { cx += p[0]; cy += p[1]; } cx /= P.length; cy /= P.length;
  let xx = 0, xy = 0, yy = 0; for (const p of P) { const x = p[0] - cx, y = p[1] - cy; xx += x * x; xy += x * y; yy += y * y; }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy);
  let d = [Math.cos(th), Math.sin(th)];
  const e = [P.at(-1)[0] - P[0][0], P.at(-1)[1] - P[0][1]]; if (d[0] * e[0] + d[1] * e[1] < 0) d = [-d[0], -d[1]];
  return { c: [cx, cy], d };
}
// The corners of a closed outline: [{ u (arc length), p (position) }]
function findCorners(lp, pts, w, thr) {
  const { n, s, L, at } = lp;
  if (L < 6 * w) return [];
  const th = new Float64Array(n), ok = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const p = pts[k], a = at(s[k] - w), b = at(s[k] + w);
    th[k] = angleBetween([p[0] - a[0], p[1] - a[1]], [b[0] - p[0], b[1] - p[1]]);
    if (th[k] < thr) continue;
    const ws = Math.max(1.5, w / 2), a2 = at(s[k] - ws), b2 = at(s[k] + ws); // a corner turns within a short stretch; a tight curve does not
    if (angleBetween([p[0] - a2[0], p[1] - a2[1]], [b2[0] - p[0], b2[1] - p[1]]) >= 0.6 * th[k]) ok[k] = 1;
  }
  const out = [];
  for (let k = 0; k < n; k++) {
    if (!ok[k]) continue;
    let best = true;
    for (let j = (k + 1) % n; j !== k; j = (j + 1) % n) { // the largest turn within w on both sides
      const du = Math.abs(s[j] - s[k]), d = Math.min(du, L - du);
      if (d > w) break;
      if (th[j] > th[k]) { best = false; break; }
    }
    if (best) for (let j = (k - 1 + n) % n; j !== k; j = (j - 1 + n) % n) {
      const du = Math.abs(s[j] - s[k]), d = Math.min(du, L - du);
      if (d > w) break;
      if (th[j] > th[k] || (th[j] === th[k] && ok[j] && out.some(c => c.k === j))) { best = false; break; }
    }
    if (best) out.push({ k, u: s[k], p: pts[k] });
  }
  for (let i = out.length - 1; i > 0 && out.length > 1; i--) if (out[i].u - out[i - 1].u < w / 2) out.splice(i, 1); // equal turns side by side: one corner
  if (out.length > 1 && out[0].u + L - out.at(-1).u < w / 2) out.pop();
  // where the straight edges on both sides meet, when they do so close by
  for (let i = 0; i < out.length; i++) {
    const c = out[i], prev = out[(i - 1 + out.length) % out.length], next = out[(i + 1) % out.length];
    const gapB = out.length > 1 ? ((c.u - prev.u) % L + L) % L || L : L, gapA = out.length > 1 ? ((next.u - c.u) % L + L) % L || L : L;
    const reachB = Math.min(6, 0.45 * gapB), reachA = Math.min(6, 0.45 * gapA);
    if (reachB < 1.5 || reachA < 1.5) continue;
    const A = lineThrough(lp.at, c.u - reachB, c.u - 0.75), B = lineThrough(lp.at, c.u + 0.75, c.u + reachA);
    const det = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    if (Math.abs(det) < Math.sin(20 * DEG)) continue;
    const t = ((B.c[0] - A.c[0]) * B.d[1] - (B.c[1] - A.c[1]) * B.d[0]) / det, X = [A.c[0] + A.d[0] * t, A.c[1] + A.d[1] * t];
    if (Math.hypot(X[0] - c.p[0], X[1] - c.p[1]) <= 1.6) c.p = X;
  }
  return out;
}
// Points every h along the outline from arc length u0 to u1 (u1 may pass L), lightly smoothed; the ends are exact.
function stretch(at, u0, u1, p0, p1) {
  const len = u1 - u0, h = Math.min(1, len / 6), m = Math.max(2, Math.ceil(len / h)), raw = [];
  for (let i = 0; i <= m; i++) raw.push(i === 0 ? p0 : i === m ? p1 : at(u0 + len * i / m));
  const out = raw.map(p => [p[0], p[1]]);
  for (let i = 1; i < m; i++) { // a triangle filter two samples wide, narrower near the ends
    const r = Math.min(2, i, m - i); if (r < 1) continue;
    let x = 0, y = 0, wsum = 0;
    for (let j = -r; j <= r; j++) { const wt = r + 1 - Math.abs(j); x += raw[i + j][0] * wt; y += raw[i + j][1] * wt; wsum += wt; }
    out[i] = [x / wsum, y / wsum];
  }
  return out;
}
// fit-curve tries better parameter values only when its first fit is within error squared (it works with squared
// distances): with an error under one pixel that never happens and it splits at once, into too many pieces. Fitting in
// coordinates scaled by 4 / e makes it try whenever the first fit is within 4 e (the usual rule of Schneider's method),
// with the same final tolerance e (picture pixels). Returns cubics [[x, y] x 4].
export function fitCubicWithin(P, tL, tR, e) {
  const S = 4 / e, o = P[0], Q = P.map(([x, y]) => [(x - o[0]) * S, (y - o[1]) * S]);
  return fitCubic(Q, tL, tR, (e * S) ** 2).map(c => c.map(([x, y]) => [x / S + o[0], y / S + o[1]]));
}
// One cubic for points P, the same way, without the splitting fit-curve goes on to when it does not fit (stopped through its
// progress report: a split hands on a part of the points). Returns { bez, fits, split }: split is the index of the point
// furthest off, where fit-curve would split.
const STOP = Symbol('stop');
export function fitOneCubic(P, tL, tR, e) {
  const S = 4 / e, o = P[0], Q = P.map(([x, y]) => [(x - o[0]) * S, (y - o[1]) * S]), back = c => c.map(([x, y]) => [x / S + o[0], y / S + o[1]]);
  let last = null, cs = null;
  try { cs = fitCubic(Q, tL, tR, (e * S) ** 2, r => { if (r.points !== Q) throw STOP; last = r; }); } catch (x) { if (x !== STOP) throw x; }
  if (cs?.length === 1) return { bez: back(cs[0]), fits: true, split: -1 };
  return last ? { bez: back(last.bez), fits: false, split: last.maxPoint } : { bez: back(cs[0]), fits: false, split: P.length >> 1 };
}
// Fits a closed outline (an array of [x, y]) with anchors { x, y, hx, hy, ix?, iy? } within tolerance (document pixels).
export function fitOutline(input, { tolerance = 2, cornerAngle = 40 } = {}) {
  const pts = [];
  for (const p of input) { const q = pts.at(-1); if (!q || Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) > 1e-7) pts.push([p[0], p[1]]); }
  while (pts.length > 1 && Math.abs(pts[0][0] - pts.at(-1)[0]) + Math.abs(pts[0][1] - pts.at(-1)[1]) <= 1e-7) pts.pop();
  if (pts.length < 3) return [];
  const tol = Math.max(0.1, tolerance), lp = loop(pts), { L, at } = lp;
  if (L < 1e-6) return [];
  const w = Math.max(1.5, Math.min(6, 1 + tol, L / 8));
  let marks = findCorners(lp, pts, w, cornerAngle * DEG).map(c => ({ u: c.u, p: c.p, corner: true }));
  // the direction of the outline at a smooth point: the chord over a stretch around it (wide enough to even out the steps of
  // a hard edge; at the same point, the two curves that meet there use the same direction, so the anchor stays smooth)
  const span = Math.max(w, Math.min(16, L / 16));
  const tangentAt = u => { const a = at(u - span / 2), b = at(u + span / 2); return norm(b[0] - a[0], b[1] - a[1]); };
  const dirOf = m => (m.t ||= tangentAt(m.u));
  if (!marks.length) { // a loop without corners starts where it turns most (seen over a wide stretch: an oval's ends), and is split in two
    let bu = 0, bt = -1;
    const W = Math.max(w, L / 16);
    for (let k = 0; k < lp.n; k++) { const a = at(lp.s[k] - W), b = at(lp.s[k] + W), p = at(lp.s[k]), t = angleBetween([p[0] - a[0], p[1] - a[1]], [b[0] - p[0], b[1] - p[1]]); if (t > bt) { bt = t; bu = lp.s[k]; } }
    marks = [{ u: bu, p: at(bu), corner: false }];
  }
  // stretches that bend round too far (a loop, an arc of more than about 140 degrees) get a smooth point half-way: an oval
  // gets four anchors, like Photoshop's, which are easy to edit (a speck: two are enough)
  const runs = [];
  const split = (a, b, depth) => {
    let len = ((b.u - a.u) % L + L) % L; if (len < 1e-9) len = L;
    const chord = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    if (depth < 8 && len > 3 && chord < (L > 24 && len > 12 ? 0.8 : 0.55) * len) { const u = a.u + len / 2, m = { u: u % L, p: at(u), corner: false }; split(a, m, depth + 1); split(m, b, depth + 1); return; }
    runs.push({ a, b, len });
  };
  marks.sort((x, y) => x.u - y.u);
  for (let i = 0; i < marks.length; i++) split(marks[i], marks[(i + 1) % marks.length], 0);
  const beziers = [], e = Math.max(0.35, 0.5 * tol); // curves keep closer than the tolerance: it smooths away wiggles, not the shape
  // one stretch as one cubic; when that is not close enough, its two halves (split at a smooth point in the middle, where the
  // outline's direction is known well), and so on
  const fitRun = (a, b, len, depth) => {
    const P = stretch(at, a.u, a.u + len, a.p, b.p), p0 = P[0], p3 = P.at(-1);
    if (depth === 0) { // straight when the whole stretch stays near its chord
      let dev = 0;
      const cx = p3[0] - p0[0], cy = p3[1] - p0[1], cl = Math.hypot(cx, cy);
      for (const q of P) { const d = cl > 1e-9 ? Math.abs((q[0] - p0[0]) * cy - (q[1] - p0[1]) * cx) / cl : Math.hypot(q[0] - p0[0], q[1] - p0[1]); if (d > dev) dev = d; }
      if (P.length < 4 || (dev <= Math.max(0.6, 0.5 * tol) && cl > 1e-9 && a.corner && b.corner) || dev <= Math.min(0.25, 0.5 * tol)) { beziers.push([p0, p0, p3, p3]); return; }
    }
    // tangents: one-sided at corners (second order), the outline's own direction at smooth points
    const l = Math.min(len / 3, Math.max(2, tol)), q = u => at(a.u + u);
    const tL = a.corner ? (() => { const s1 = q(l / 2), s2 = q(l); return norm(4 * s1[0] - s2[0] - 3 * p0[0], 4 * s1[1] - s2[1] - 3 * p0[1]); })() : dirOf(a);
    const tR = b.corner ? (() => { const s1 = q(len - l / 2), s2 = q(len - l); return norm(4 * s1[0] - s2[0] - 3 * p3[0], 4 * s1[1] - s2[1] - 3 * p3[1]); })() : (t => [-t[0], -t[1]])(dirOf(b));
    // the fit sees every point (1 px apart) for close tolerances, every second one from tolerance 2 (finer detail is smoothed
    // away there anyway): half the work
    if (depth >= 7 || len < 6) { beziers.push(...fitCubicWithin(P, tL, tR, e)); return; } // short: as many pieces as it takes
    const n1 = P.length - 1, step = len > 24 && tol >= 2 ? 2 : 1, F = step > 1 ? P.filter((_, i) => i % step === 0 || i === n1) : P;
    const one = fitOneCubic(F, tL, tR, e);
    if (one.fits) { beziers.push(one.bez); return; }
    // split where the single cubic was furthest off (where fit-curve would split), or in the middle
    let k = Math.min(n1, one.split * step);
    if (k < 3 || k > n1 - 3) k = n1 >> 1;
    const du = len * k / n1, m = { u: (a.u + du) % L, p: at(a.u + du), corner: false };
    fitRun(a, m, du, depth + 1); fitRun(m, b, len - du, depth + 1);
  };
  for (const r of runs) fitRun(r.a, r.b, r.len, 0);
  const N = beziers.length, anchors = [];
  for (let i = 0; i < N; i++) { const b = beziers[i]; anchors.push({ x: b[0][0], y: b[0][1], hx: b[1][0] - b[0][0], hy: b[1][1] - b[0][1] }); }
  for (let i = 0; i < N; i++) {
    const b = beziers[i], q = anchors[(i + 1) % N];
    const ix = b[2][0] - b[3][0], iy = b[2][1] - b[3][1];
    if (Math.abs(q.hx) < 1e-4 && Math.abs(q.hy) < 1e-4) { q.hx = 0; q.hy = 0; }
    if (Math.abs(ix + q.hx) > 1e-6 || Math.abs(iy + q.hy) > 1e-6) { q.ix = Math.abs(ix) < 1e-4 ? 0 : ix; q.iy = Math.abs(iy) < 1e-4 ? 0 : iy; }
  }
  for (const a of anchors) for (const k of ['x', 'y', 'hx', 'hy', 'ix', 'iy']) if (a[k] !== undefined) a[k] = Math.round(a[k] * 1000) / 1000;
  return anchors;
}
// The outline of mask (>= threshold) as sub-paths: [{ points, closed: true, op: 'add' | 'subtract' }], an enclosing outline
// before what it encloses (so the operations work out the area in order). Specks smaller than the tolerance are left out.
export function traceMask(mask, { tolerance = 2, threshold = 128, onProgress = null } = {}) {
  const tol = Math.max(0.1, Math.min(50, +tolerance || 2));
  const contours = maskContours(mask, threshold).filter(c => Math.abs(c.area) >= 0.25 * tol * tol + 0.3);
  for (const c of contours) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of c.points) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } c.box = (x1 - x0) * (y1 - y0); }
  contours.sort((a, b) => b.box - a.box);
  const total = contours.reduce((n, c) => n + c.points.length, 0) || 1, out = [];
  let done = 0, last = 0;
  for (const c of contours) {
    const points = fitOutline(c.points, { tolerance: tol });
    if (points.length >= 2) out.push({ points, closed: true, op: c.area > 0 ? 'add' : 'subtract' });
    done += c.points.length;
    if (onProgress && done / total - last > 0.02) { last = done / total; onProgress(last); }
  }
  return out;
}
