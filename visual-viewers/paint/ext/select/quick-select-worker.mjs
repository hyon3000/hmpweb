// Paint: the Quick selection brush off the page (quick-select-core.mjs). The worker keeps the picture and the selection the
// stroke started from, so a stroke sends only its points:
//   { op: 'image', key, width, height, data }      the picture (a copy)                  -> { ok }
//   { op: 'base', key, id, sel }                    the selection a stroke starts from    -> { ok }
//   { op: 'stroke', key, id, strokes, mode, preview, refine }  -> preview: { sel, sw, sh } (small); else: { mask } (full size)
// A job for a picture or base it does not have answers { missing: true }; errors answer { error }.
import { prepare, shrinkSelection, segmentLevel, finalMask, PREVIEW_PX, FINAL_PX } from './quick-select-core.mjs?v=0';

let img = null, key = '', levels = new Map(), base = { id: -1, sel: null, low: new Map() };
const level = px => { if (!levels.has(px)) levels.set(px, prepare(img, px)); return levels.get(px); };
self.addEventListener('message', ev => {
  const m = ev.data || {}, n = m.n;
  try {
    if (m.op === 'image') { img = { width: m.width, height: m.height, data: m.data }; key = m.key; levels = new Map(); base = { id: -1, sel: null, low: new Map() }; self.postMessage({ n, ok: true }); return; }
    if (m.key !== key || !img) { self.postMessage({ n, missing: true }); return; }
    if (m.op === 'base') { base = { id: m.id, sel: m.sel || null, low: new Map() }; self.postMessage({ n, ok: true }); return; }
    if (m.op === 'stroke') {
      if (m.id !== base.id) { self.postMessage({ n, missing: true }); return; }
      const px = m.preview ? PREVIEW_PX : FINAL_PX, lv = level(px);
      if (!base.low.has(px)) base.low.set(px, shrinkSelection(lv, base.sel));
      const res = segmentLevel(lv, { strokes: m.strokes, mode: m.mode, selLow: base.low.get(px), iterations: m.preview ? 1 : 2 });
      if (m.preview) { self.postMessage({ n, sel: res.sel, sw: lv.sw, sh: lv.sh }, [res.sel.buffer]); return; }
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
