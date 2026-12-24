// Paint: the History brush (Photoshop's History Brush tool, key Y; checklist 90). It paints the picture back as it was at a
// chosen step of the history (the source): where the brush goes, the pixels of the layer become what they were at that step,
// colour and transparency, mixed with the pixels from before the stroke by the brush's coverage.
//
// - The source starts as the picture as it was opened (the first row of the History panel). Choose another in the options bar
//   (Source) or with the brush mark at the left of each row of the History panel (Advanced view), as Photoshop's "Set the
//   source for the history brush" column; that does not go back to the step. An undone step can be chosen too (paint a filter
//   back in after undoing it); painting removes the undone steps, so that source lasts for one stroke. The source is kept per
//   picture, as the step itself (not its number), so it stays right when the oldest steps are dropped from the history.
// - The pixels come from Paint's own tile history (history-state.mjs): nothing is undone or redone, and only the tiles under
//   the brush are read. A layer is followed through the steps by its object, so it works when the layer grew, moved, was
//   merged into, or had an effect since; the pixels are put back where they were on the canvas.
// - The brush is Paint's brush engine through MaskStroke (stroke-mask.mjs): Size, Hardness, Opacity, Flow, pen pressure, the
//   brush tips and dynamics of ext/brushes, and the selection with its soft edges. Each pixel is the source pixel mixed over
//   the pixel before the stroke by the stroke's coverage (premultiplied), so crossing the stroke again never goes beyond the
//   opacity (Photoshop's history brush at flow 100 %); full coverage gives the source pixel exactly. One undo step "History
//   brush" per stroke; a stroke that changes nothing leaves none.
// - Refused with one sentence (nothing changes): a layer that did not exist at the source step, a canvas that had another size
//   then (as Photoshop), quick mask and mask painting, and the locked or hidden layers Paint's target() refuses. A source step
//   that is gone (dropped from the start of the history, or removed by painting after going back) falls back to the oldest
//   state kept, said once.
// No DOM at import time. The History panel marks are a small, guarded decoration of the core panel (a MutationObserver on the
// panels, removed when Paint closes).
import { MaskStroke, Originals, brushSettings, brushControls, mixByCoverage, drawBrushOutline } from './stroke-mask.mjs?v=0';
import { union } from '../../paint-doc.mjs?v=0';
import { layerAtState, stateOf } from './history-state.mjs?v=0';
import { wrapHint } from './preview.mjs?v=0';

const TOOL = 'history-brush';
export const ICON = '↺';
const STEP_NAME = 'History brush';
const NOT_LAYER = 'This tool works on picture layers. Switch off quick mask or mask painting first.';
const NO_LAYER = 'This layer did not exist at the chosen history step, so there is nothing to paint back; pick a later step in Source, or another layer.';
const OTHER_SIZE = 'The canvas had another size at the chosen history step, so the History brush cannot paint from it; pick a step after the size change.';
const NOTHING = 'Nothing changed: this part already looks as it did at the chosen history step.';
const OLD_GONE = 'The History no longer reaches back to the opened picture, so the History brush paints from the oldest state kept.';
export const HINT = 'Paints the picture back as it was at the chosen history step. Pick the step with the brush mark in the History panel, or in Source.';
const quote = s => '"' + String(s) + '"';

/* ===================== the source of each picture ===================== */
// One per Paint window. Per history object (each open picture has its own): the chosen step, and what is needed to notice that
// old steps were dropped (then state 0 is no longer the opened picture) or that the chosen step went away.
function sources(paint) {
  const recs = new WeakMap();
  const H = () => paint.app.history;
  const rec = () => {
    const h = H();
    let r = recs.get(h);
    if (!r) { r = { step: null, pos: -1, first: h.steps[0] || null, index: h.index, trimmed: !!paint.app.trimmed, lost: null, toldOld: false }; recs.set(h, r); }
    return r;
  };
  const S = {
    select: null, listed: [null], widest: 0, // the Source list of the options bar, the states it lists, its longest label
    rec,
    // After every change of the history (and before using the source): steps dropped from the start, a chosen step gone.
    observe() {
      const h = H(), r = rec();
      // the first step changed although it was applied: old steps were dropped (a new step after undoing everything starts a
      // new list instead, and then the index was 0)
      if (r.index > 0 && h.steps[0] !== r.first) r.trimmed = true;
      if (paint.app.trimmed) r.trimmed = true;
      if (r.step && !h.steps.includes(r.step)) {
        r.lost = { name: r.step.name, cut: r.pos >= r.index }; // it was undone: removed by painting after going back; else dropped
        r.step = null;
      }
      r.first = h.steps[0] || null; r.index = h.index; r.pos = r.step ? h.steps.indexOf(r.step) : -1;
    },
    state() { const r = rec(); return r.step ? Math.max(0, stateOf(H(), r.step)) : 0; },
    // State J for messages: "Open photo.png", "Brush" (step 3), or the oldest state kept.
    label(J = S.state()) {
      if (J) { const s = H().steps[J - 1]; return s ? `${quote(s.name)} (step ${J})` : 'that step'; }
      return rec().trimmed ? 'the oldest state kept' : quote(paint.app.openedAs || 'Open');
    },
    // Chooses the source (a step of the history, or null for the start). say: tell the person (the History panel marks).
    set(step, say = false) {
      const h = H(), r = rec();
      if (step && !h.steps.includes(step)) return;
      r.step = step || null; r.pos = step ? h.steps.indexOf(step) : -1; r.lost = null;
      S.fillSelect(); S.onChange?.();
      if (say) paint.toast('The History brush now paints from ' + S.label() + '.');
    },
    // The message about a source that went away (or about the start being dropped), once; null when there is none.
    takeNote() {
      const r = rec();
      if (r.lost) {
        const l = r.lost; r.lost = null;
        if (r.trimmed) r.toldOld = true;
        return l.cut ? `${quote(l.name)} is gone from the History (painting after going back removes the later steps), so the History brush now paints from ${S.label(0)}.`
          : `${quote(l.name)} has dropped off the start of the History, so the History brush now paints from the oldest state kept.`;
      }
      if (!r.step && r.trimmed && !r.toldOld) { r.toldOld = true; return OLD_GONE; }
      return null;
    },
    // The Source list: the opened picture (or the oldest state kept), then the steps; the picture now and undone steps marked.
    fillSelect() {
      const sel = S.select; if (!sel) return;
      const h = H(), r = rec(), J = S.state();
      S.listed = [null, ...h.steps];
      const name = k => {
        const base = k ? `${k}. ${h.steps[k - 1].name}` : r.trimmed ? 'Oldest state kept' : paint.app.openedAs || 'Open';
        return base + (k === h.index ? ' (now)' : k > h.index ? ' (undone)' : '');
      };
      const labels = S.listed.map((s, k) => name(k));
      sel.replaceChildren(...labels.map((t, k) => paint.ui.h('option', { value: String(k), textContent: t })));
      sel.value = String(J);
      S.widest = Math.max(...labels.map(t => t.length));
    },
    // The layer as it was at the source state: { ok: true, src, J } or { ok: false, message }.
    resolve(layer) {
      S.observe();
      const J = S.state(), src = layerAtState(H(), paint.doc, layer, J);
      if (!src.ok) return { ok: false, message: NO_LAYER };
      if (src.docWidth !== paint.doc.width || src.docHeight !== paint.doc.height) return { ok: false, message: OTHER_SIZE };
      return { ok: true, src, J };
    },
  };
  return S;
}

/* ===================== the marks in the History panel ===================== */
const BTN_STATE = new WeakMap(); // mark button -> { state: the history entry of its row (a step, or null for the first row), pick }
const hasClass = (el, c) => (' ' + (el?.className || '') + ' ').includes(' ' + c + ' ');
// Puts a History-brush mark at the left of each row of the History panel's list (list: its .pt-histlist element): clicking it
// chooses that row's state as the source, without going back to it. states: the entries of the rows ([null, ...steps]); chosen:
// the index of the source's row (its mark is pressed: aria-pressed="true", not the class "on": the panel scrolls to the first
// ".on" it finds, which must stay the current step's row); pick(entry) is called on a click; h: Paint's element maker. Rows
// made for another history (another number of rows) are left alone: the panel is made again soon. Returns the marks added.
export function decorateHistoryRows(list, { states, chosen, pick, h, icon = ICON }) {
  const rows = Array.from(list?.children || []).filter(el => hasClass(el, 'pt-histrow'));
  if (!rows.length || rows.length !== states.length) return 0;
  let added = 0;
  rows.forEach((row, i) => {
    let b = Array.from(row.children || []).find(c => hasClass(c, 'pt-histbrush'));
    if (!b) {
      b = h('button', { type: 'button', class: 'pt-histbrush', textContent: icon });
      b.addEventListener('click', e => { e.stopPropagation(); e.preventDefault?.(); const m = BTN_STATE.get(b); if (m) m.pick(m.state); });
      row.prepend(b); added++;
    }
    BTN_STATE.set(b, { state: states[i], pick });
    const on = i === chosen;
    if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
    const tip = on ? 'The History brush paints from this step' : 'Paint from this step with the History brush';
    if (b.title !== tip) { b.title = tip; b.setAttribute('aria-label', tip); }
  });
  return added;
}
// Keeps the marks on the History panel: the panel is made again after every change, so a MutationObserver on the panels puts
// them back. Everything is guarded: no panels (simple view, Node), no MutationObserver, or a failing decoration change nothing.
function panelMarks(paint, S) {
  let obs = null, host = null;
  const decorate = () => {
    try {
      const list = host?.querySelector?.('.pt-histlist'); if (!list) return;
      decorateHistoryRows(list, { states: [null, ...paint.app.history.steps], chosen: S.state(), pick: s => S.set(s, true), h: paint.ui.h });
    } catch (e) { console.warn('[paint] history brush: the History panel marks failed', e); }
  };
  const ensure = () => {
    try {
      if (typeof MutationObserver !== 'function' || (obs && host?.isConnected !== false)) return; // (called on every zoom and scroll)
      const el = paint.app?.dialog?.querySelector?.('.pt-panels');
      if (!el || (obs && host === el)) return;
      obs?.disconnect();
      host = el; obs = new MutationObserver(decorate);
      obs.observe(el, { childList: true, subtree: true });
      decorate();
    } catch (e) { obs = null; host = null; console.warn('[paint] history brush: no marks in the History panel', e); }
  };
  const stop = () => { try { obs?.disconnect(); } catch { /* gone already */ } obs = null; host = null; };
  return { ensure, decorate, stop };
}

/* ===================== the tool ===================== */
class HistoryBrush {
  constructor(paint, S) { this.paint = paint; this.S = S; this.wantsAll = true; this.st = null; this.dirty = null; this.raf = 0; }
  activate() {
    const S = this.S; S.observe();
    this.S.marks?.ensure();
    this.paint.toast(S.takeNote() || 'History brush: paints the picture back as it was at ' + S.label() + '.');
  }
  deactivate() { if (this.st) this.up(); this.paint.toast(''); } // a stroke in progress ends; the hint is about this tool only
  down(p) {
    if (this.st) this.up(); // a down without an up (a lost pointer): finish that stroke first
    const paint = this.paint, t = paint.target(); if (!t) return; // it said why (a locked or hidden layer)
    if (t.kind !== 'layer') { paint.toast(NOT_LAYER); return; }
    const layer = t.target, res = this.S.resolve(layer);
    if (!res.ok) { paint.toast(res.message); return; }
    const note = this.S.takeNote(); if (note) paint.toast(note);
    const d = paint.doc;
    paint.beginStep(STEP_NAME);
    try {
      paint.coverDoc(layer); // the layer must not grow during the stroke (Originals)
      this.st = { layer, src: res.src, orig: new Originals(layer), changed: false, painted: false,
        stroke: new MaskStroke(paint, { x: 0, y: 0, w: d.width, h: d.height }, brushSettings(paint)) };
      const r = this.st.stroke.add(p); if (r) this.apply(r);
    } catch (e) { this.abort(); throw e; }
    paint.view.redrawOverlay();
  }
  move(p) { const st = this.st; if (!st) return; const r = st.stroke.add(p); if (r) this.queue(r); }
  up() {
    const st = this.st; if (!st) return;
    this.cancelFrame();
    const e = st.stroke.end(); if (e) this.dirty = this.dirty ? union(this.dirty, e) : e;
    try { this.flush(); } catch (err) { this.abort(); throw err; }
    this.st = null;
    if (st.changed) this.paint.endStep();
    else { this.paint.cancelStep(); if (st.painted) this.paint.toast(NOTHING); } // a stroke that changed nothing leaves no undo step
    this.paint.view.redrawOverlay();
  }
  cancelDrag() { if (this.st) this.abort(); }
  abort() { this.cancelFrame(); this.dirty = null; this.st = null; this.paint.cancelStep(); this.paint.view.redrawOverlay(); }
  // Changed rectangles are put in once per frame (they overlap a lot while the pointer moves).
  queue(r) {
    this.dirty = this.dirty ? union(this.dirty, r) : r;
    if (this.raf) return;
    if (typeof requestAnimationFrame !== 'function') { this.flush(); return; }
    const id = this.raf = requestAnimationFrame(() => {
      if (this.raf !== id) return;
      this.raf = 0;
      try { this.flush(); } catch (e) { this.abort(); this.paint.fail(e); }
    });
  }
  cancelFrame() { if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf); this.raf = 0; }
  flush() { const r = this.dirty; this.dirty = null; if (r && this.st) this.apply(r); }
  // Rectangle r: the source pixels mixed over the pixels before the stroke by the stroke's coverage.
  apply(r) {
    const st = this.st, cov = st.stroke.coverageIn(r);
    if (!cov.some(c => c)) return;
    st.painted = true;
    const before = st.orig.read(r), src = st.src.read(r), out = mixByCoverage(before, src, cov);
    // Locked transparency (write() keeps the alpha): the colours come back where there are pixels, clear pixels stay as they are.
    const B = before.data, S = src.data, O = out.data, lockA = !!st.layer.lockAlpha;
    for (let p = 0; p < cov.length; p++) {
      const c = cov[p]; if (!c) continue;
      const o = p * 4;
      if (lockA && !B[o + 3]) { O[o] = B[o]; O[o + 1] = B[o + 1]; O[o + 2] = B[o + 2]; O[o + 3] = 0; continue; }
      if (c === 255) { O[o] = S[o]; O[o + 1] = S[o + 1]; O[o + 2] = S[o + 2]; O[o + 3] = S[o + 3]; } // fully covered: the source pixel exactly
      if (!st.changed && (O[o] !== B[o] || O[o + 1] !== B[o + 1] || O[o + 2] !== B[o + 2] || (!lockA && O[o + 3] !== B[o + 3]))) st.changed = true;
    }
    this.paint.write(st.layer, out, r.x, r.y);
  }
  hover() { this.paint.view.redrawOverlay(); }
  overlay(ctx, view) { drawBrushOutline(ctx, view, brushSettings(this.paint).size); }
}

export default {
  id: 'retouch.history-brush',
  name: 'History brush',
  setup(paint) {
    paint.addStyle(new URL('./retouch.css?v=0', import.meta.url).href); // the History panel marks (shared with the other retouch tools; loaded once)
    const S = sources(paint), marks = panelMarks(paint, S);
    S.marks = marks;
    S.onChange = () => marks.decorate();
    paint.addTool({
      id: TOOL, name: 'History brush', icon: ICON, key: 'Y', cursor: 'crosshair', after: 'clone', group: 'history',
      create: api => new HistoryBrush(api, S),
      options: ui => {
        const sel = ui.h('select', { 'aria-label': 'Source', title: 'The history step the History brush paints from' });
        sel.addEventListener('change', () => { const k = +sel.value; S.set(k > 0 ? S.listed[k] || null : null); });
        S.select = sel; S.observe(); S.fillSelect();
        return [
          ui.h('label', { class: 'pt-opt pt-field', title: 'The history step the History brush paints from' }, ui.h('span', { class: 'pt-label', textContent: 'Source' }), sel),
          ...brushControls(ui),
          ui.check({ label: 'Pen pressure: size', opt: 'pressureSize', default: true }),
          ui.check({ label: 'Pen pressure: opacity', opt: 'pressureOpacity', default: false }),
          wrapHint(ui.hint(HINT)),
        ];
      },
    });
    // After a change of the history: the Source list is brought up to date in place; when its longest label changed while the
    // tool is in use, the options bar is made again (once per frame) so it fits its row again.
    let barFrame = 0;
    const refitBar = () => { barFrame = 0; if (paint.tool === TOOL) paint.refreshOptions(); };
    const refresh = () => {
      const widest = S.widest;
      S.observe(); S.fillSelect(); marks.ensure();
      if (paint.tool !== TOOL) return;
      const n = S.takeNote(); if (n) paint.toast(n); // said at once while the tool is in use, else the next time
      if (S.widest !== widest && !barFrame) { if (typeof requestAnimationFrame === 'function') barFrame = requestAnimationFrame(refitBar); else refitBar(); }
    };
    paint.on('history', refresh);
    paint.on('doc', refresh);
    paint.on('view', () => marks.ensure()); // the window exists by now (it does not yet while setup runs)
    paint.on('tool', () => marks.ensure());
    paint.on('close', () => marks.stop());
  },
};
