/* Keyframe interpolation for the media editor: linear, hold (step) and smooth (ease in/out) between points.
 * Points are {x: 0..1 of the clip, y: value}, sorted by x. The same function drives preview, export and tests. */
(() => {
  'use strict';
  const MODES = ['linear', 'hold', 'smooth'];
  function value(points, x, fallback, mode) {
    if (!points?.length) return fallback;
    if (x <= points[0].x) return points[0].y;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (x <= b.x) {
        const t = (x - a.x) / (b.x - a.x);
        if (mode === 'hold') return x >= b.x ? b.y : a.y;
        const u = mode === 'smooth' ? t * t * (3 - 2 * t) : t;
        return a.y + (b.y - a.y) * u;
      }
    }
    return points.at(-1).y;
  }
  globalThis.HMPEditorKeyframes = { MODES, value };
})();
