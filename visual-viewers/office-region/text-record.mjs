// Records the strings painted with fillText so a transparent selectable text layer can be placed over the canvas page.
// Coordinates are final canvas pixels. Works in workers (no DOM). At most MAX runs per page.
const MAX = 20000;
let runs = [];
export function recordText(ctx) {
  runs = [];
  const orig = ctx.fillText.bind(ctx);
  ctx.fillText = (t, x, y, mw) => {
    try {
      const s = String(t);
      if (runs.length < MAX && s.trim()) {
        const m = ctx.getTransform();
        runs.push({ t: s, x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f, font: ctx.font, s: Math.hypot(m.a, m.b), rot: Math.atan2(m.b, m.a), base: ctx.textBaseline });
      }
    } catch {}
    return orig(t, x, y, mw);
  };
}
export function takeText() { const r = runs; runs = []; return r; }
