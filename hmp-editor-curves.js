/* Piecewise-linear envelopes in normalized clip time. Shared with the audio worker. */
(() => {
  'use strict';
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  function value(points, x, fallback) {
    if (!points?.length) return fallback;
    if (x <= points[0].x) return points[0].y;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (x <= b.x) return a.y + (b.y - a.y) * ((x - a.x) / (b.x - a.x));
    }
    return points.at(-1).y;
  }

  function integral(points) {
    const nodes = [{ x: 0, y: value(points, 0, 1) },
      ...(points || []).filter(p => p.x > 0 && p.x < 1), { x: 1, y: value(points, 1, 1) }];
    const segments = [];
    let area = 0;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i];
      segments.push({ from: a.x, to: b.x, y: a.y, slope: (b.y - a.y) / (b.x - a.x), area });
      area += (a.y + b.y) * (b.x - a.x) * 0.5;
    }
    return {
      mean: area,
      at(x) {
        if (x < 0) return x * nodes[0].y;
        if (x >= 1) return area + (x - 1) * nodes.at(-1).y;
        const part = segments.find(s => x <= s.to), d = x - part.from;
        return part.area + d * (part.y + 0.5 * part.slope * d);
      },
    };
  }

  // Keep endpoint values when a clip is split, trimmed or extended.
  function slice(points, from, to) {
    if (!points?.length) return [];
    return [{ x: 0, y: value(points, from) },
      ...points.filter(p => from < p.x && p.x < to).map(p => ({ x: (p.x - from) / (to - from), y: p.y })),
      { x: 1, y: value(points, to) }];
  }

  globalThis.HMPEditCurves = { clamp, value, integral, slice };
})();
