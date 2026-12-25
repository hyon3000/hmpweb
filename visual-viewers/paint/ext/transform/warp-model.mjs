// Paint: the shape of a Warp (like Photoshop's Edit > Transform > Warp). Custom: one bicubic Bézier patch with 4 x 4 control
// points over the box (corners, their handles, four inner points); dragging inside the patch moves the surface under the
// pointer. Styles (Arc, Arch, Bulge, Flag, Wave, Fish, Rise, Fisheye, Inflate, Squeeze, Twist...) with Bend and
// horizontal / vertical distortion are exact formulas; switching a style to Custom fits the control points to it.
// The style formulas are this file's own (Photoshop's are not published); they give the same kinds of shapes.

export const STYLES = [
  ['custom', 'Custom'], ['arc', 'Arc'], ['arc-lower', 'Arc lower'], ['arc-upper', 'Arc upper'], ['arch', 'Arch'], ['bulge', 'Bulge'],
  ['shell-lower', 'Shell lower'], ['shell-upper', 'Shell upper'], ['flag', 'Flag'], ['wave', 'Wave'], ['fish', 'Fish'], ['rise', 'Rise'],
  ['fisheye', 'Fisheye'], ['inflate', 'Inflate'], ['squeeze', 'Squeeze'], ['twist', 'Twist'],
];

const bern = (t, out) => { const s = 1 - t; out[0] = s * s * s; out[1] = 3 * s * s * t; out[2] = 3 * s * t * t; out[3] = t * t * t; return out; };
const BU = new Float64Array(4), BV = new Float64Array(4);

// The 16 control points (x0, y0, x1, y1, ...; row j = v, column i = u) of an unchanged box.
export function flatNet(box) {
  const p = new Float64Array(32);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { p[(j * 4 + i) * 2] = box.x + box.w * i / 3; p[(j * 4 + i) * 2 + 1] = box.y + box.h * j / 3; }
  return p;
}
// The point of the patch at u, v (0..1, may go a little outside).
export function evalNet(net, u, v, out = [0, 0]) {
  bern(u, BU); bern(v, BV); let x = 0, y = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const w = BU[i] * BV[j], k = (j * 4 + i) * 2; x += w * net[k]; y += w * net[k + 1]; }
  out[0] = x; out[1] = y; return out;
}
// Moves the surface point at u, v by dx, dy with the smallest change of the control points (corners stay unless allowed).
export function dragSurface(net, u, v, dx, dy, { corners = false } = {}) {
  bern(Math.min(1, Math.max(0, u)), BU); bern(Math.min(1, Math.max(0, v)), BV);
  const w = new Float64Array(16); let s = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { if (!corners && (i === 0 || i === 3) && (j === 0 || j === 3)) continue; const b = BU[i] * BV[j]; w[j * 4 + i] = b; s += b * b; }
  if (s < 1e-12) return net;
  const out = new Float64Array(net);
  for (let q = 0; q < 16; q++) { out[q * 2] += w[q] * dx / s; out[q * 2 + 1] += w[q] * dy / s; }
  return out;
}

// Style formulas in box units: X, Y measured from the middle (−hw..hw, −hh..hh); bend B and distortions in −1..1.
function styleXY(style, X, Y, hw, hh, B) {
  const a = X / hw, b = Y / hh, t = (Y + hh) / (2 * hh); // a, b: −1..1; t: 0 at the top, 1 at the bottom
  switch (style) {
    case 'arc': {
      if (Math.abs(B) < 1e-6) return [X, Y];
      const R = 2 * hw / (B * Math.PI), th = X / R, r = Math.max(0, (R - Y) * Math.sign(R)) * Math.sign(R);
      return [r * Math.sin(th), R - r * Math.cos(th)];
    }
    case 'arc-lower': return [X, Y + B * hh * (1 - a * a) * t];
    case 'arc-upper': return [X, Y - B * hh * (1 - a * a) * (1 - t)];
    case 'arch': return [X, Y - B * hh * (1 - a * a)];
    case 'bulge': return [X, Y * (1 + B * (1 - a * a))];
    case 'shell-lower': return [X * (1 - 0.45 * B * (1 - t) * (1 - t)), Y + B * hh * (1 - a * a) * t * t];
    case 'shell-upper': return [X * (1 - 0.45 * B * t * t), Y - B * hh * (1 - a * a) * (1 - t) * (1 - t)];
    case 'flag': return [X, Y - B * hh * Math.sin(Math.PI * a)];
    case 'wave': return [X, Y - B * hh * Math.sin(Math.PI * a) * (0.35 - 0.65 * b)];
    case 'fish': { const u = (a + 1) / 2; return [X, Y * (1 + B * (1.1 * Math.sin(Math.PI * u) - 0.35 * Math.sin(2 * Math.PI * u)))]; }
    case 'rise': return [X, Y - B * hh * Math.sin(Math.PI / 2 * a)];
    case 'fisheye': { const r2 = Math.min(1, (a * a + b * b) / 2), k = 1 + B * 0.6 * (1 - r2) * (1 - r2); return [X * (1 + (k - 1) * 0.35), Y * k]; }
    case 'inflate': return [X * (1 + 0.5 * B * (1 - b * b)), Y * (1 + 0.5 * B * (1 - a * a))];
    case 'squeeze': return [X * (1 - 0.5 * B * (1 - b * b)), Y * (1 + 0.5 * B * (1 - a * a))];
    case 'twist': { const r = Math.min(1, Math.sqrt((a * a + b * b) / 2)), th = B * Math.PI / 2 * (1 - r) * (1 - r), c = Math.cos(th), s = Math.sin(th); return [X * c - Y * s, X * s + Y * c]; }
    default: return [X, Y];
  }
}
// The warped document point of box point (u, v) (0..1) for a style. st: { style, bend, hdist, vdist, vertical } (bend etc. in %).
export function stylePoint(box, st, u, v, out = [0, 0]) {
  const hw = box.w / 2, hh = box.h / 2, B = (st.bend ?? 50) / 100, Hd = (st.hdist || 0) / 100, Vd = (st.vdist || 0) / 100;
  let X = (u - 0.5) * box.w, Y = (v - 0.5) * box.h, P;
  if (st.vertical) { P = styleXY(st.style, Y, -X, hh, hw, B); P = [-P[1], P[0]]; } // the same shape turned a quarter
  else P = styleXY(st.style, X, Y, hw, hh, B);
  let [x, y] = P;
  // distortions: one side larger than the other, like a little perspective
  if (Hd) { const f = 1 + Hd * 0.5 * (x / hw); y *= f; x = x * (1 + Hd * 0.15 * (1 - Math.abs(x / hw))); }
  if (Vd) { const f = 1 + Vd * 0.5 * (y / hh); x *= f; }
  out[0] = box.x + hw + x; out[1] = box.y + hh + y; return out;
}

// Least-squares control points that follow a style (for "Custom" after a style), from a 9 x 9 grid of samples.
export function fitNet(box, st) {
  const n = 9, M = new Float64Array(16 * 16), R = new Float64Array(16 * 2), p = [0, 0];
  for (let jj = 0; jj < n; jj++) for (let ii = 0; ii < n; ii++) {
    const u = ii / (n - 1), v = jj / (n - 1); bern(u, BU); bern(v, BV); stylePoint(box, st, u, v, p);
    const w = new Float64Array(16); for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) w[j * 4 + i] = BU[i] * BV[j];
    for (let a = 0; a < 16; a++) { R[a * 2] += w[a] * p[0]; R[a * 2 + 1] += w[a] * p[1]; for (let b = 0; b < 16; b++) M[a * 16 + b] += w[a] * w[b]; }
  }
  // the corners stay exactly on the style's corners
  const net = new Float64Array(32), solve = col => { // Gauss-Jordan with partial pivoting on a copy
    const A = new Float64Array(M), y = new Float64Array(16); for (let a = 0; a < 16; a++) y[a] = R[a * 2 + col];
    for (let c = 0; c < 16; c++) {
      let piv = c; for (let r = c + 1; r < 16; r++) if (Math.abs(A[r * 16 + c]) > Math.abs(A[piv * 16 + c])) piv = r;
      if (piv !== c) { for (let k = 0; k < 16; k++) { const t = A[c * 16 + k]; A[c * 16 + k] = A[piv * 16 + k]; A[piv * 16 + k] = t; } const t = y[c]; y[c] = y[piv]; y[piv] = t; }
      const d = A[c * 16 + c]; if (Math.abs(d) < 1e-14) continue;
      for (let r = 0; r < 16; r++) { if (r === c) continue; const f = A[r * 16 + c] / d; if (!f) continue; for (let k = c; k < 16; k++) A[r * 16 + k] -= f * A[c * 16 + k]; y[r] -= f * y[c]; }
    }
    for (let a = 0; a < 16; a++) net[a * 2 + col] = y[a] / A[a * 16 + a];
  };
  solve(0); solve(1);
  for (const [i, j] of [[0, 0], [3, 0], [0, 3], [3, 3]]) { stylePoint(box, st, i / 3, j / 3, p); net[(j * 4 + i) * 2] = p[0]; net[(j * 4 + i) * 2 + 1] = p[1]; }
  return net;
}

// Vertices of the mesh for a warp: an (n+1) x (n+1) grid over u, v in −e..1+e (e: one picture pixel past the edge, so the
// edge of the picture is drawn smooth). Returns { uv, xy, tris }.
export function warpMesh(box, st, net, n) {
  const ex = 1 / Math.max(1, box.w), ey = 1 / Math.max(1, box.h), N = n + 1, uv = new Float64Array(N * N * 2), xy = new Float64Array(N * N * 2), p = [0, 0], tris = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = -ex + (1 + 2 * ex) * i / n, v = -ey + (1 + 2 * ey) * j / n, k = (j * N + i) * 2;
    uv[k] = box.x + u * box.w; uv[k + 1] = box.y + v * box.h;
    if (st.style === 'custom') evalNet(net, u, v, p); else stylePoint(box, st, u, v, p);
    xy[k] = p[0]; xy[k + 1] = p[1];
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * N + i, b = a + 1, c = a + N, d = c + 1; tris.push(a, b, d, a, d, c); }
  return { uv, xy, tris: Uint32Array.from(tris) };
}

// Finds u, v of the patch under a document point (Newton steps from the closest of a coarse grid), or null when outside.
export function locate(box, st, net, x, y) {
  const f = (u, v) => st.style === 'custom' ? evalNet(net, u, v) : stylePoint(box, st, u, v);
  let best = null, bd = Infinity;
  for (let j = 0; j <= 12; j++) for (let i = 0; i <= 12; i++) { const p = f(i / 12, j / 12), d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd) { bd = d; best = [i / 12, j / 12]; } }
  let [u, v] = best;
  for (let it = 0; it < 12; it++) {
    const p = f(u, v), h = 1e-4, pu = f(u + h, v), pv = f(u, v + h);
    const a = (pu[0] - p[0]) / h, b = (pv[0] - p[0]) / h, c = (pu[1] - p[1]) / h, d = (pv[1] - p[1]) / h, det = a * d - b * c;
    if (Math.abs(det) < 1e-12) break;
    const ex = x - p[0], ey = y - p[1]; u += (d * ex - b * ey) / det; v += (-c * ex + a * ey) / det;
  }
  const p = f(u, v);
  if (u < -0.01 || u > 1.01 || v < -0.01 || v > 1.01 || Math.hypot(p[0] - x, p[1] - y) > 1) return null;
  return { u, v };
}
