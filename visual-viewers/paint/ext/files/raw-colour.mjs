// Camera raw: colour maths of the DNG specification (1.6, chapter 6) and the tone rendering.
//   - small matrix helpers (matrices are arrays of rows)
//   - CIE xy / XYZ, correlated colour temperature and tint (Robertson's method with the isotemperature lines of
//     Wyszecki & Stiles, Color Science, table 1(3.11)), the EXIF light sources of CalibrationIlluminant
//   - linear Bradford chromatic adaptation
//   - colourModel(profile): XYZtoCamera = AB * CC * CM interpolated in inverse colour temperature between the two
//     calibrations, camera neutral <-> white xy (iterative, as the specification says), and the camera to XYZ (D50)
//     matrix with or without ForwardMatrix
//   - XYZ (D50) to linear sRGB, the sRGB transfer curve, the default tone curve and ProfileToneCurve (cubic spline)
// No DOM; works in pages, workers and Node.

/* ---------- matrices ---------- */
export const ident = n => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => +(i === j)));
export const diag = v => v.map((x, i) => v.map((_, j) => (i === j ? x : 0)));
export const mmul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, a, k) => s + a * B[k][j], 0)));
export const mvec = (A, v) => A.map(r => r.reduce((s, a, k) => s + a * v[k], 0));
export const madd = (A, B, a = 1, b = 1) => A.map((r, i) => r.map((x, j) => a * x + b * B[i][j]));
export const mscale = (A, s) => A.map(r => r.map(x => x * s));
export const transpose = A => A[0].map((_, j) => A.map(r => r[j]));
export const rows = (flat, r, c) => (flat && flat.length >= r * c ? Array.from({ length: r }, (_, i) => Array.from(flat.slice(i * c, i * c + c), Number)) : null);
// Inverse of a square matrix (Gauss-Jordan with partial pivoting); null when it is singular.
export function inv(A) {
  const n = A.length, M = A.map((r, i) => [...r.map(Number), ...ident(n)[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (!(Math.abs(M[p][c]) > 1e-12)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let k = 0; k < 2 * n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) if (r !== c && M[r][c]) { const f = M[r][c]; for (let k = 0; k < 2 * n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map(r => r.slice(n));
}
// Pseudo inverse of an n x m matrix with n >= m (least squares): (At A)^-1 At.
export function pinv(A) { const At = transpose(A), X = inv(mmul(At, A)); return X ? mmul(X, At) : null; }

/* ---------- chromaticity ---------- */
export const D50 = Object.freeze({ x: 0.3457, y: 0.3585 }); // the PCS white of DNG and ICC
export const D55 = Object.freeze({ x: 0.3324, y: 0.3474 });
export const D65 = Object.freeze({ x: 0.3127, y: 0.3290 });
export const xyToXYZ = ({ x, y }) => [x / y, 1, (1 - x - y) / y];
export function XYZtoxy(v) { const s = v[0] + v[1] + v[2]; return s > 0 && v[1] > 0 ? { x: v[0] / s, y: v[1] / s } : null; }

// Robertson's isotemperature lines: [reciprocal megakelvin, u, v, slope] in CIE 1960 uv.
const ISO = [
  [0, 0.18006, 0.26352, -0.24341], [10, 0.18066, 0.26589, -0.25479], [20, 0.18133, 0.26846, -0.26876], [30, 0.18208, 0.27119, -0.28539],
  [40, 0.18293, 0.27407, -0.30470], [50, 0.18388, 0.27709, -0.32675], [60, 0.18494, 0.28021, -0.35156], [70, 0.18611, 0.28342, -0.37915],
  [80, 0.18740, 0.28668, -0.40955], [90, 0.18880, 0.28997, -0.44278], [100, 0.19032, 0.29326, -0.47888], [125, 0.19462, 0.30141, -0.58204],
  [150, 0.19962, 0.30921, -0.70471], [175, 0.20525, 0.31647, -0.84901], [200, 0.21142, 0.32312, -1.0182], [225, 0.21807, 0.32909, -1.2168],
  [250, 0.22511, 0.33439, -1.4512], [275, 0.23247, 0.33904, -1.7298], [300, 0.24010, 0.34308, -2.0637], [325, 0.24792, 0.34655, -2.4681],
  [350, 0.25591, 0.34951, -2.9641], [375, 0.26400, 0.35200, -3.5814], [400, 0.27218, 0.35407, -4.3633], [425, 0.28039, 0.35577, -5.3762],
  [450, 0.28863, 0.35714, -6.7262], [475, 0.29685, 0.35823, -8.5955], [500, 0.30505, 0.35907, -11.324], [525, 0.31320, 0.35968, -15.628],
  [550, 0.32129, 0.36011, -23.325], [575, 0.32931, 0.36038, -40.770], [600, 0.33724, 0.36051, -116.45],
];
const TINT = -3000; // tint units per uv distance (the scale Adobe's raw converters show)

// Correlated colour temperature (K) and tint of a white point xy.
export function xyToTemp({ x, y }) {
  const d = 1.5 - x + 6 * y, u = 2 * x / d, v = 3 * y / d;
  let lastDt = 0, lastDu = 0, lastDv = 0;
  for (let i = 1; i < ISO.length; i++) {
    const [, ui, vi, ti] = ISO[i], len = Math.hypot(1, ti), du = 1 / len, dv = ti / len;
    let dt = -(u - ui) * dv + (v - vi) * du; // signed distance from this isotemperature line
    if (dt <= 0 || i === ISO.length - 1) {
      dt = dt > 0 ? 0 : -dt;
      const f = i === 1 ? 0 : dt / (lastDt + dt), [r0, u0, v0] = ISO[i - 1];
      const temp = 1e6 / (r0 * f + ISO[i][0] * (1 - f));
      const uu = u - (u0 * f + ui * (1 - f)), vv = v - (v0 * f + vi * (1 - f));
      let ddu = du * (1 - f) + lastDu * f, ddv = dv * (1 - f) + lastDv * f; const l = Math.hypot(ddu, ddv); ddu /= l; ddv /= l;
      return { temp, tint: (uu * ddu + vv * ddv) * TINT };
    }
    lastDt = dt; lastDu = du; lastDv = dv;
  }
  return { temp: 5000, tint: 0 };
}
// The white point xy of a colour temperature (K) and tint.
export function tempToXy(temp, tint = 0) {
  const r = 1e6 / Math.max(1000, Math.min(1e6, temp)), off = tint / TINT;
  for (let i = 0; i < ISO.length - 1; i++) {
    if (r < ISO[i + 1][0] || i === ISO.length - 2) {
      const [r0, u0, v0, t0] = ISO[i], [r1, u1, v1, t1] = ISO[i + 1], f = (r1 - r) / (r1 - r0);
      let u = u0 * f + u1 * (1 - f), v = v0 * f + v1 * (1 - f);
      const l0 = Math.hypot(1, t0), l1 = Math.hypot(1, t1);
      let du = f / l0 + (1 - f) / l1, dv = f * t0 / l0 + (1 - f) * t1 / l1; const l = Math.hypot(du, dv); du /= l; dv /= l;
      u += du * off; v += dv * off;
      const d = u - 4 * v + 2;
      return { x: 1.5 * u / d, y: v / d };
    }
  }
  return D50;
}
// Colour temperature of an EXIF LightSource (the CalibrationIlluminant tags); 0 when unknown.
export function illuminantTemp(code) {
  switch (code) {
    case 17: case 3: return 2850;            // standard light A, tungsten
    case 24: return 3200;                    // ISO studio tungsten
    case 23: return 5000;                    // D50
    case 20: case 1: case 9: case 4: case 18: return 5500; // D55, daylight, fine weather, flash, standard light B
    case 21: case 19: case 10: return 6500;  // D65, standard light C, cloudy
    case 22: case 11: return 7500;           // D75, shade
    case 12: return (5700 + 7100) / 2;       // daylight fluorescent
    case 13: return (4600 + 5500) / 2;       // day white fluorescent
    case 14: case 2: return (3800 + 4500) / 2; // cool white fluorescent, fluorescent
    case 15: return (3250 + 3800) / 2;       // white fluorescent
    case 16: return (2600 + 3250) / 2;       // warm white fluorescent
    default: return 0;
  }
}

/* ---------- chromatic adaptation ---------- */
const BRADFORD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
const BRADFORD_INV = inv(BRADFORD);
// Linear Bradford: XYZ seen under white `from` -> XYZ under white `to` (both xy). Scalings are kept within 0.1 .. 10.
export function bradford(from, to) {
  const a = mvec(BRADFORD, xyToXYZ(from)).map(v => Math.max(v, 0)), b = mvec(BRADFORD, xyToXYZ(to)).map(v => Math.max(v, 0));
  const s = a.map((v, i) => Math.min(10, Math.max(0.1, v > 0 ? b[i] / v : 10)));
  return mmul(BRADFORD_INV, mmul(diag(s), BRADFORD));
}

/* ---------- output space: linear sRGB ---------- */
// sRGB (D65) primaries to XYZ, adapted to the D50 PCS white with Bradford; its inverse maps XYZ (D50) to linear sRGB,
// computed (not copied) so that the D50 white used here lands exactly on R = G = B = 1.
function primaries(r, g, b, w) {
  const P = transpose([r, g, b].map(xyToXYZ)), S = mvec(inv(P), xyToXYZ(w));
  return P.map(row => row.map((v, j) => v * S[j]));
}
export const SRGB_TO_XYZ_D50 = mmul(bradford(D65, D50), primaries({ x: 0.64, y: 0.33 }, { x: 0.30, y: 0.60 }, { x: 0.15, y: 0.06 }, D65));
export const XYZ_D50_TO_SRGB = inv(SRGB_TO_XYZ_D50);
// RIMM (ROMM / ProPhoto primaries, D50 white, linear): the space of the DNG ProfileGainTableMap
export const XYZ_D50_TO_RIMM = inv(primaries({ x: 0.7347, y: 0.2653 }, { x: 0.1596, y: 0.8404 }, { x: 0.0366, y: 0.0001 }, D50));
export const srgbEncode = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
export const srgbDecode = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/* ---------- the DNG colour model ---------- */
// p = { n, cm1, cm2 (n x 3), cc1, cc2 (n x n), ab (n), fm1, fm2 (3 x n), rm1, rm2 (3 x n), t1, t2 (colour temperatures of
// the calibration illuminants, 0 = unknown) }. Missing matrices are null; CameraCalibration defaults to identity.
export function colourModel(p) {
  const n = p.n;
  let s1 = { cm: p.cm1, cc: p.cc1 || ident(n), fm: p.fm1, rm: p.rm1, t: p.t1 || 0 };
  let s2 = p.cm2 ? { cm: p.cm2, cc: p.cc2 || ident(n), fm: p.fm2, rm: p.rm2, t: p.t2 || 0 } : null;
  if (!s2 || !(s1.t > 0) || !(s2.t > 0) || s1.t === s2.t) s2 = null; // one calibration: used for every white balance
  else if (s1.t > s2.t) [s1, s2] = [s2, s1];
  const AB = diag(p.ab && p.ab.length === n ? p.ab.map(v => (v > 0 ? v : 1)) : Array(n).fill(1));
  const D50XYZ = xyToXYZ(D50);
  // FM normalised so that it maps the unit vector exactly to the D50 white (it does so by definition)
  const normFm = m => { if (!m) return null; const w = m.map(r => r.reduce((a, b) => a + b, 0)); return w.every(v => v > 0) ? m.map((r, i) => r.map(v => v * D50XYZ[i] / w[i])) : null; };
  s1.fm = normFm(s1.fm); if (s2) s2.fm = normFm(s2.fm);
  const weight = xy => {
    if (!s2) return 1;
    const T = xyToTemp(xy).temp;
    if (T <= s1.t) return 1;
    if (T >= s2.t) return 0;
    return (1 / T - 1 / s2.t) / (1 / s1.t - 1 / s2.t);
  };
  const mix = (a, b, g) => (a && b ? madd(a, b, g, 1 - g) : a || b || null);
  const at = xy => { const g = weight(xy); return s2 ? { g, cm: mix(s1.cm, s2.cm, g), cc: mix(s1.cc, s2.cc, g), fm: mix(s1.fm, s2.fm, g), rm: mix(s1.rm, s2.rm, g) } : { g, ...s1 }; };
  const xyzToCamera = xy => { const s = at(xy); return mmul(AB, mmul(s.cc, s.cm)); };
  const invert = (M, rm) => (M.length === 3 ? inv(M) : rm ? (() => { const X = inv(mmul(rm, M)); return X ? mmul(X, rm) : null; })() : pinv(M));
  return {
    n,
    xyzToCamera,
    // White xy of a camera neutral (iterative; converges in a few steps)
    neutralToXy(neutral) {
      let last = D50;
      for (let pass = 0; pass < 30; pass++) {
        const Mi = invert(xyzToCamera(last), at(last).rm), next = Mi && XYZtoxy(mvec(Mi, neutral));
        if (!next || !(next.y > 0)) return last;
        if (Math.abs(next.x - last.x) + Math.abs(next.y - last.y) < 1e-7) return next;
        last = pass === 29 ? { x: (last.x + next.x) / 2, y: (last.y + next.y) / 2 } : next;
      }
      return last;
    },
    // Camera neutral of a white xy, scaled so its largest value is 1
    neutralFromXy(xy) { const v = mvec(xyzToCamera(xy), xyToXYZ(xy)), m = Math.max(...v); return v.map(x => Math.min(1, Math.max(0.001, x / (m > 0 ? m : 1)))); },
    // Camera (linear reference values) -> XYZ (D50) for white xy and camera neutral (the 3 x n matrix of the specification)
    cameraToXYZ(xy, neutral) {
      const s = at(xy), ABCC = mmul(AB, s.cc), iABCC = inv(ABCC);
      if (s.fm && iABCC) {
        const ref = mvec(iABCC, neutral);
        if (ref.every(v => v > 0)) return mmul(s.fm, mmul(diag(ref.map(v => 1 / v)), iABCC));
      }
      const C2X = invert(mmul(ABCC, s.cm), s.rm);
      return C2X ? mmul(bradford(xy, D50), C2X) : null;
    },
  };
}

/* ---------- tone ---------- */
// Monotone cubic interpolation (Fritsch-Carlson) through points [[x, y], ...] with increasing x.
export function monotone(pts) {
  const n = pts.length, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
  }
  return x => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
// Natural cubic spline through points (ProfileToneCurve: "DNG readers should interpolate the curve using a cubic spline").
export function cubicSpline(pts) {
  const n = pts.length; if (n < 3) return x => (n === 2 ? pts[0][1] + (pts[1][1] - pts[0][1]) * (x - pts[0][0]) / (pts[1][0] - pts[0][0] || 1) : x);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), M = new Float64Array(n), c = new Float64Array(n), dd = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) { // tridiagonal system for the second derivatives (Thomas algorithm), M0 = Mn-1 = 0
    const h0 = xs[i] - xs[i - 1], h1 = xs[i + 1] - xs[i], a = h0 / 6, b = (h0 + h1) / 3, r = (ys[i + 1] - ys[i]) / h1 - (ys[i] - ys[i - 1]) / h0;
    const den = b - a * c[i - 1]; c[i] = (h1 / 6) / den; dd[i] = (r - a * dd[i - 1]) / den;
  }
  for (let i = n - 2; i > 0; i--) M[i] = dd[i] - c[i] * M[i + 1];
  return x => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], A = (xs[i + 1] - x) / h, B = 1 - A;
    return A * ys[i] + B * ys[i + 1] + ((A * A * A - A) * M[i] + (B * B * B - B) * M[i + 1]) * h * h / 6;
  };
}
// Highlight shoulder: linear values 0 .. top (top > 1 after a brightening exposure) into 0 .. 1. Below the knee nothing
// changes; above it the values roll off smoothly (slope 1 at the knee) and reach exactly 1 at `top`.
export function shoulder(top, knee = 0.7) {
  if (!(top > 1)) return x => (x < 1 ? x : 1);
  const a = (top - knee) / (1 - knee); // the slope the curve must start with (in its own 0..1 units)
  let lo = 1e-6, hi = 60; // solve c / (1 - e^-c) = a for c
  for (let i = 0; i < 60; i++) { const c = (lo + hi) / 2; if (c / (1 - Math.exp(-c)) < a) lo = c; else hi = c; }
  const c = (lo + hi) / 2, den = 1 - Math.exp(-c);
  return x => (x <= knee ? x : x >= top ? 1 : knee + (1 - knee) * (1 - Math.exp(-c * (x - knee) / (top - knee))) / den);
}
// The default look, on sRGB-encoded values (so its shape is even to the eye): brighter middle tones and softly rolled-off
// highlights, a gentle toe in the deep shadows. Measured against the cameras' own JPEGs stored in DNGs of four cameras
// (Canon, Leica, Pentax, Ricoh): the camera pictures are about 1 EV brighter in the middle tones than the plain linear
// rendering, and their highlights are compressed; this curve follows their average.
const LOOK = monotone([[0, 0], [0.05, 0.035], [0.1, 0.088], [0.15, 0.156], [0.2, 0.236], [0.25, 0.322], [0.3, 0.407], [0.35, 0.488],
  [0.4, 0.562], [0.45, 0.627], [0.5, 0.68], [0.55, 0.722], [0.6, 0.755], [0.7, 0.821], [0.8, 0.883], [0.9, 0.943], [1, 1]]);
// Tone curve as a function linear -> linear on 0 .. top. curve: null (default look), 'linear' (no look, only the
// shoulder) or a function linear 0..1 -> 0..1 (a DNG ProfileToneCurve).
export function toneCurve(top, curve = null) {
  const sh = shoulder(top);
  if (curve === 'linear') return sh;
  if (typeof curve === 'function') return x => Math.min(1, Math.max(0, curve(sh(x))));
  return x => srgbDecode(LOOK(srgbEncode(sh(x))));
}
// A lookup table of fn on 0 .. top (n + 1 entries); read it with lut(table, top).
export function table(fn, top, n = 4096) { const t = new Float32Array(n + 1); for (let i = 0; i <= n; i++) t[i] = fn(i / n * top); return t; }
