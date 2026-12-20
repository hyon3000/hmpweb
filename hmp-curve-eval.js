/* HMP time-curve evaluation for the audio editors (pure maths, no DOM; loads in pages and workers).
 * A curve is a plain array of points {x: 0..1 of the selection, y: value, m?: 's' (step) | 'c' (smooth)}; an empty array means "no curve".
 * m on a point describes the segment that STARTS at that point (no m = straight line), like the player's graphs.
 * HmpCurve.evaluator(points) -> f(x) (flat before the first and after the last point; null when there are no usable points).
 * The effects call f((absoluteSampleIndex) / (selectionLength - 1)) so a long file processed in chunks gets the same values as one pass. */
(function (g) {
  'use strict';
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  // Sorted, finite, de-duplicated (the last point at one x wins), x clamped to 0..1.
  function clean(points) {
    const m = new Map();
    for (const p of Array.isArray(points) ? points : []) { const x = Number(p && p.x), y = Number(p && p.y); if (Number.isFinite(x) && Number.isFinite(y)) m.set(clamp(x, 0, 1), { x: clamp(x, 0, 1), y, m: p.m === 's' || p.m === 'c' ? p.m : '' }); }
    return [...m.values()].sort((a, b) => a.x - b.x);
  }
  // Step and smooth segments become dense straight segments (monotone cubic, Fritsch-Carlson), so evaluation is linear-only.
  function flatten(p) {
    if (!p.some(q => q.m)) return p;
    const n = p.length, K = Math.max(1, Math.min(16, Math.floor(4000 / n))), out = [{ x: p[0].x, y: p[0].y }], d = [], t = new Array(n).fill(0);
    for (let i = 0; i + 1 < n; i++) d.push((p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x));
    if (n > 1) {
      t[0] = d[0]; t[n - 1] = d[n - 2];
      for (let i = 1; i < n - 1; i++) t[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
      for (let i = 0; i + 1 < n; i++) { if (d[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; } const a = t[i] / d[i], b = t[i + 1] / d[i], h = Math.hypot(a, b); if (h > 3) { t[i] = 3 * a / h * d[i]; t[i + 1] = 3 * b / h * d[i]; } }
    }
    for (let i = 0; i + 1 < n; i++) {
      const a = p[i], b = p[i + 1], w = b.x - a.x;
      if (a.m === 's') { const e = b.x - Math.min(1e-7, w / 4); if (e > a.x) out.push({ x: e, y: a.y }); }
      else if (a.m === 'c') for (let k = 1; k < K; k++) { const s = k / K, s2 = s * s, s3 = s2 * s; out.push({ x: a.x + w * s, y: (2 * s3 - 3 * s2 + 1) * a.y + (s3 - 2 * s2 + s) * w * t[i] + (-2 * s3 + 3 * s2) * b.y + (s3 - s2) * w * t[i + 1] }); }
      out.push({ x: b.x, y: b.y });
    }
    return out;
  }
  function evaluator(points) {
    const c = clean(points); if (!c.length) return null;
    const f = flatten(c), n = f.length, X = Float64Array.from(f, q => q.x), Y = Float64Array.from(f, q => q.y); let k = 0;
    return x => {
      if (!(x > X[0])) return Y[0]; if (x >= X[n - 1]) return Y[n - 1];
      if (!(X[k] <= x && x < X[k + 1])) { // sequential access moves one segment on; anything else binary-searches
        if (k + 2 < n && X[k + 1] <= x && x < X[k + 2]) k++;
        else { let lo = 0, hi = n - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (X[mid] <= x) lo = mid; else hi = mid; } k = lo; }
      }
      return Y[k] + (Y[k + 1] - Y[k]) * (x - X[k]) / (X[k + 1] - X[k]);
    };
  }
  // Convenience for the effects: returns null (no curve) or f(sampleIndexInSelection) with the value in the curve's own units.
  // total = selection length in samples (ctx.total || chunk length); the last sample of the selection is x = 1.
  function perSample(points, total) { const f = evaluator(points); if (!f) return null; const den = Math.max(1, total - 1); return i => f(i / den); }
  function maxY(points, fallback) { const c = clean(points); let m = fallback; for (const q of c) if (q.y > m) m = q.y; return m; }
  g.HmpCurve = { clean, flatten, evaluator, perSample, maxY };
})(typeof globalThis !== 'undefined' ? globalThis : self);
