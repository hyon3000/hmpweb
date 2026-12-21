// Records the strings painted with fillText so a transparent selectable text layer can be placed over the canvas page.
// Coordinates are final canvas pixels. Works in workers (no DOM). At most MAX runs per page.
// Every recordText() call has its own list, so page renders that overlap (awaiting images, fonts, blobs) never mix
// their runs. Read them back with takeText(key), where key is the context, the optional `owner` object given to
// recordText (any per-render object, for callers that never see the context) or the returned recorder.
const MAX = 20000;
const recorders = new WeakMap();
let last = null;
export function recordText(ctx, owner) {
  const runs = [];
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
  const rec = { take: () => runs.splice(0) };
  recorders.set(ctx, rec);
  if (owner && typeof owner === 'object') recorders.set(owner, rec);
  last = rec;
  return rec;
}
// Returns and clears the runs of one render. Without a key (old callers only) it uses the most recent recordText
// call, which is only correct when renders never overlap: pass the context or owner instead.
export function takeText(key) {
  const rec = key === undefined ? last : key && typeof key.take === 'function' ? key : recorders.get(key);
  return rec ? rec.take() : [];
}
