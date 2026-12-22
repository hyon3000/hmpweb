/* HMP equalizer maths, shared by every place that uses the graphical equalizer:
 *   - the playback "FFT Equalizer" (Play Settings),  - the audio editors' Equalizer effect (offline, in workers).
 * One definition of the frequency axis (20 Hz-20 kHz, log), the gain range (+-24 dB), the straight-line-in-dB interpolation
 * between points and the FFT gain bins, so both always give the same frequency response.
 * No DOM: runs in a page, a worker or a test harness. Exposes globalThis.HmpEqMath. */
(function (g) {
  'use strict';
  const EQ_MIN = 20, EQ_MAX = 20000, EQ_DB = 24, EQ_GAP = 0.0001;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const freqX = f => clamp(Math.log(Math.max(EQ_MIN, f) / EQ_MIN) / Math.log(EQ_MAX / EQ_MIN), 0, 1);
  const xFreq = x => EQ_MIN * (EQ_MAX / EQ_MIN) ** clamp(x, 0, 1);
  // Gain (dB) of the curve at horizontal position x (0..1 on the log-frequency axis): flat outside the first/last point, straight lines between points.
  function eqDbAt(points, x) {
    if (!points.length) return 0;
    if (x <= points[0].x) return points[0].db;
    for (let i = 1; i < points.length; i++) {
      const b = points[i];
      if (x <= b.x) { const a = points[i - 1]; return a.db + (b.db - a.db) * (x - a.x) / (b.x - a.x); }
    }
    return points[points.length - 1].db;
  }
  // Linear gains for the n/2+1 bins of an n-point FFT at sample rate `rate`.
  function eqBins(points, n, rate) { return Float32Array.from({ length: n / 2 + 1 }, (_, k) => 10 ** (eqDbAt(points, freqX(k * rate / n)) / 20)); }
  function moveEqPoint(points, i, x, db) { const p = points[i]; if (!p) return; const lo = i ? points[i - 1].x + EQ_GAP : 0, hi = i + 1 < points.length ? points[i + 1].x - EQ_GAP : 1; p.x = clamp(x, lo, hi); p.db = clamp(db, -EQ_DB, EQ_DB); }
  function addEqPoint(points, x) { x = clamp(x, 0, 1); if (points.some(p => Math.abs(p.x - x) < EQ_GAP)) return -1; const db = eqDbAt(points, x), i = points.findIndex(p => p.x > x), at = i < 0 ? points.length : i; points.splice(at, 0, { x, db }); return at; }
  // Point-list operations used by the editor UI (pure, no DOM, so they are unit-tested).
  // Insert a point at x; if that spot is taken (within EQ_GAP of another point) try just beside it. Returns the new index or -1. Gain = the curve's gain there.
  function insertEqPoint(points, x) { for (const u of [x, x + 2.5 * EQ_GAP, x - 2.5 * EQ_GAP]) { if (u < 0 || u > 1) continue; const at = addEqPoint(points, u); if (at >= 0) return at; } return -1; }
  // "+": new point midway (log-frequency axis) between point `sel` and the next one (or the top end), on the current curve. Returns the new index or -1.
  function addEqAfter(points, sel) { if (!points.length) return addEqPoint(points, 0.5); const i = sel >= 0 && sel < points.length ? sel : points.length - 1, x1 = i + 1 < points.length ? points[i + 1].x : 1; return insertEqPoint(points, (points[i].x + x1) / 2); }
  // "-": remove point i; refuses (-1) when that would leave no point. Returns the index to select afterwards (a neighbour).
  function removeEqPoint(points, i) { if (!(i >= 0 && i < points.length) || points.length < 2) return -1; points.splice(i, 1); return Math.min(i, points.length - 1); }
  // Set point i from typed values (frequency in Hz, gain in dB): both are clamped to the valid range and to the neighbours.
  function setEqPoint(points, i, freq, db) { moveEqPoint(points, i, freqX(clamp(freq, EQ_MIN, EQ_MAX)), db); }
  // Clean untrusted points (saved presets, old operations): finite numbers only, sorted by x, gain limited to +-EQ_DB.
  function cleanPoints(points) {
    if (!Array.isArray(points)) return [];
    const out = points.filter(p => p && Number.isFinite(+p.x) && Number.isFinite(+p.db)).map(p => ({ x: clamp(+p.x, 0, 1), db: clamp(+p.db, -EQ_DB, EQ_DB) })).sort((a, b) => a.x - b.x);
    return out.filter((p, i) => !i || p.x - out[i - 1].x >= EQ_GAP * 0.5);
  }
  // FFT size the playback equalizer uses for a sample rate (same choice in the offline version).
  const eqFftSize = rate => rate >= 88200 ? 8192 : 4096;
  g.HmpEqMath = { EQ_MIN, EQ_MAX, EQ_DB, EQ_GAP, freqX, xFreq, eqDbAt, eqBins, moveEqPoint, addEqPoint, cleanPoints, eqFftSize, insertEqPoint, addEqAfter, removeEqPoint, setEqPoint };
})(typeof globalThis !== 'undefined' ? globalThis : self);
