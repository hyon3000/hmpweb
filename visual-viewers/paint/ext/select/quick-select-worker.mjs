// Paint: the Quick selection brush off the page (quick-select-core.mjs). The worker keeps the picture and the selection the
// stroke started from, so a stroke sends only its points:
//   { op: 'image', key, width, height, data }      the picture (a copy)                  -> { ok }
//   { op: 'base', key, id, sel }                    the selection a stroke starts from    -> { ok }
//   { op: 'stroke', key, id, strokes, mode, preview, refine }
//        -> preview: { change, sw, sh, x, y, w, h } (what would change, on the small working copy of picture part x, y, w, h)
//        -> else:    { mask } (the new selection, full size)
// A job for a picture or base it does not have answers { missing: true }; errors answer { error }.
import { planLevel, prepare, shrinkSelection, segmentLevel, finalMask, PREVIEW_PX, FINAL_PX } from './quick-select-core.mjs?v=30e65593';

let img = null, key = '', levels = new Map(), base = { id: -1, sel: null, low: new Map() };
// the working copy for these strokes: the whole picture (kept for the next strokes) or a part near them (made each time)
function levelFor(strokes, budget) {
  const plan = planLevel(img.width, img.height, strokes, budget), whole = plan.w === img.width && plan.h === img.height;
  if (!whole) { const lv = prepare(img, plan.budget, plan); return { lv, low: shrinkSelection(lv, base.sel) }; }
  if (!levels.has(budget)) levels.set(budget, prepare(img, budget));
  const lv = levels.get(budget);
  if (!base.low.has(budget)) base.low.set(budget, shrinkSelection(lv, base.sel));
  return { lv, low: base.low.get(budget) };
}
self.addEventListener('message', ev => {
  const m = ev.data || {}, n = m.n;
  try {
    if (m.op === 'image') { img = { width: m.width, height: m.height, data: m.data }; key = m.key; levels = new Map(); base = { id: -1, sel: null, low: new Map() }; self.postMessage({ n, ok: true }); return; }
    if (m.key !== key || !img) { self.postMessage({ n, missing: true }); return; }
    if (m.op === 'base') { base = { id: m.id, sel: m.sel || null, low: new Map() }; self.postMessage({ n, ok: true }); return; }
    if (m.op === 'stroke') {
      if (m.id !== base.id) { self.postMessage({ n, missing: true }); return; }
      const { lv, low } = levelFor(m.strokes, m.preview ? PREVIEW_PX : FINAL_PX);
      const res = segmentLevel(lv, { strokes: m.strokes, mode: m.mode, selLow: low, iterations: m.preview ? 1 : 2 });
      if (m.preview) { self.postMessage({ n, change: res.change, sw: lv.sw, sh: lv.sh, x: lv.X0, y: lv.Y0, w: lv.cw, h: lv.ch }, [res.change.buffer]); return; }
      const mask = finalMask(img, lv, res, base.sel, m.mode, m.refine !== false);
      self.postMessage({ n, mask }, [mask.buffer]);
      return;
    }
    self.postMessage({ n, error: 'unknown job' });
  } catch (e) {
    self.postMessage({ n, error: 'The selection could not be worked out for this picture.' });
  }
});
self.postMessage({ ready: true }); // paint-jobs.mjs: this worker loaded
