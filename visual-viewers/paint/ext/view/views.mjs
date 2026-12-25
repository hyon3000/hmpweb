// Paint: several views of one picture (Photoshop's Window > Arrange > New Window, GIMP's View > New View). Window > New
// view splits the picture area in two: the second view has its own zoom, scroll and turn (hold R and drag in it), shows
// the same layers, selection, floating pictures and tool marks, and is redrawn as you paint in either view. Side by side
// or one above the other (narrow windows start with one above the other); drag the bar between them to share the room.
import { View } from '../../paint-view.mjs?v=559e5be6';
import { attachPointer } from '../../paint-tools.mjs?v=6ff4752f';
import { viewOf, viewArea, appOf } from './view-api.mjs?v=bbe3c53b';

// A View of the main view's picture with its own zoom, scroll and turn. It uses the main view's layer caches (so a change is
// uploaded once), its floating pictures and previews (extras), feature marks (overlays), guides, grid and channel; the main
// view redraws it whenever the picture changes (View.mirrors in paint-view.mjs).
export class MirrorView extends View {
  constructor(app, pane, main, onChange) { super(app, pane); this.main = main; this.onChangeFn = onChange; }
  own(k, make) { return (this['_' + k] ||= make()); }
  get caches() { return this.main ? this.main.caches : this.own('caches', () => new WeakMap()); } set caches(v) { /* the main view's */ }
  get maskCaches() { return this.main ? this.main.maskCaches : this.own('maskCaches', () => new WeakMap()); } set maskCaches(v) { /* the main view's */ }
  get extras() { return this.main ? this.main.extras : this.own('extras', () => new Map()); } set extras(v) { /* the main view's */ }
  get overlays() { return this.main ? this.main.overlays : this.own('overlays', () => new Set()); } set overlays(v) { /* the main view's */ }
  get hideLayer() { return this.main?.hideLayer ?? null; } set hideLayer(v) { /* the main view's */ }
  get guides() { return this.main?.guides || []; } set guides(v) { /* the main view's */ }
  get showGrid() { return !!this.main?.showGrid; } set showGrid(v) { /* the main view's */ }
  get gridStep() { return this.main?.gridStep || 0; } set gridStep(v) { /* the main view's */ }
  get channel() { return this.main?.channel || 'rgb'; } set channel(v) { /* the main view's */ }
  get rotatePreview() { return this.main?.rotatePreview || 0; } set rotatePreview(v) { /* the main view's */ }
  changed() { this.onChangeFn?.(this); }
  selChanged() { this.antsKey = null; this.quickCache = null; this.drawOverlay(); } // (the main view tells the features)
  invalidate(target, r) { if (this.main) this.main.invalidate(target, r); else super.invalidate(target, r); } // changes go through the main view
  destroy() { super.destroy(); this.detach?.(); this.detach = null; this.main?.mirrors.delete(this); this.main = null; }
}

// Where the bar between the views is (percent of the picture area), from a pointer position.
export function splitAt(rect, x, y, orient) {
  const f = orient === 'h' ? (x - rect.left) / Math.max(1, rect.width) : (y - rect.top) / Math.max(1, rect.height);
  return Math.round(Math.min(85, Math.max(15, f * 100)) * 10) / 10;
}

class Views {
  constructor(paint) { this.paint = paint; this.mv = null; this.orient = 'h'; this.pos = 50; }
  get open() { return !!this.mv; }
  newView() {
    const paint = this.paint, app = appOf(paint), main = viewOf(paint), area = viewArea(paint);
    if (this.mv) { this.flash(); return; }
    if (!app || !main || !area || typeof document === 'undefined') { paint.toast('A second view cannot be opened here.'); return; }
    const { h } = paint.ui;
    this.orient = area.clientWidth >= area.clientHeight * 1.1 ? 'h' : 'v';
    const stage = h('div', { class: 'pt-stage', tabindex: '-1', 'aria-label': 'Second view of the picture' }, h('canvas', { class: 'pt-cv' }), h('canvas', { class: 'pt-ov' }));
    const btn = (text, title, run, cls = '') => { const b = h('button', { type: 'button', textContent: text, title, 'aria-label': title, class: cls }); b.addEventListener('click', e => { e.stopPropagation(); run(); }); return b; };
    this.pct = btn('100%', 'Fit the picture in this view', () => this.mv?.fit(), 'pt-xv-pct');
    this.turnBtn = btn('↻', 'Show this view upright again', () => this.mv?.setTurn(0, false));
    this.flipBtn = btn('⇆', 'Put the views one above the other', () => this.arrange(this.orient === 'h' ? 'v' : 'h'));
    const bar = h('div', { class: 'pt-xv-bar' }, h('span', { class: 'pt-xv-name', textContent: 'View 2' }),
      btn('−', 'Zoom out in this view', () => this.mv?.zoomStep(-1)), this.pct, btn('+', 'Zoom in in this view', () => this.mv?.zoomStep(1)),
      btn('1:1', 'Actual pixels (100%) in this view', () => this.mv?.actual()), this.turnBtn, this.flipBtn, btn('×', 'Close this view', () => this.close()));
    this.pane = h('div', { class: 'pt-xv-pane' }, stage, bar);
    this.split = h('div', { class: 'pt-xv-split', role: 'separator', title: 'Drag to share the room between the views (double-click: half and half)' });
    this.area = area;
    area.classList.add('pt-xv-' + this.orient); area.style.setProperty('--pt-xv', this.pos + '%');
    area.append(this.split, this.pane);
    this.dragSplit();
    const mv = this.mv = new MirrorView(app, this.pane, main, () => this.syncBar());
    main.mirrors.add(mv);
    mv.detach = attachPointer(app, mv);
    this.syncTool();
    mv.resize(); mv.fit(); main.resize();
    this.syncBar();
    paint.toast('Second view open: paint in either one; each has its own zoom and turn.');
  }
  close() {
    const mv = this.mv; if (!mv) return;
    this.mv = null; mv.destroy();
    this.pane?.remove(); this.split?.remove();
    this.area?.classList.remove('pt-xv-h', 'pt-xv-v'); this.area?.style.removeProperty('--pt-xv');
    viewOf(this.paint)?.resize(); viewOf(this.paint)?.drawOverlay();
  }
  arrange(orient) {
    if (!this.mv || orient === this.orient) return;
    this.area.classList.replace('pt-xv-' + this.orient, 'pt-xv-' + orient); this.orient = orient;
    this.syncBar(); this.mv.resize(); viewOf(this.paint)?.resize();
  }
  dragSplit() {
    const s = this.split; let id = null;
    s.addEventListener('pointerdown', e => { id = e.pointerId; s.setPointerCapture(id); s.classList.add('pt-dragging'); e.preventDefault(); });
    s.addEventListener('pointermove', e => { if (e.pointerId !== id) return; this.pos = splitAt(this.area.getBoundingClientRect(), e.clientX, e.clientY, this.orient); this.area.style.setProperty('--pt-xv', this.pos + '%'); });
    const end = e => { if (e.pointerId !== id) return; id = null; s.classList.remove('pt-dragging'); };
    s.addEventListener('pointerup', end); s.addEventListener('pointercancel', end);
    s.addEventListener('dblclick', () => { this.pos = 50; this.area.style.setProperty('--pt-xv', '50%'); });
  }
  syncBar() {
    const mv = this.mv; if (!mv || !this.pct) return;
    this.pct.textContent = Math.round(mv.zoom * 1000) / 10 + '%';
    this.turnBtn.hidden = !mv.turned; this.turnBtn.textContent = '↻ ' + (+mv.rot.toFixed(1)) + '°' + (mv.flipped ? ' ⇋' : '');
    this.flipBtn.textContent = this.orient === 'h' ? '⇅' : '⇆';
    const t = this.orient === 'h' ? 'Put the views one above the other' : 'Put the views side by side'; this.flipBtn.title = t; this.flipBtn.setAttribute('aria-label', t);
  }
  syncTool() { // the pointer looks the same in both views
    if (!this.mv) return;
    const st = this.mv.stage, main = viewOf(this.paint)?.stage;
    st.dataset.tool = this.paint.tool || '';
    const cur = main?.style.getPropertyValue('--pt-cursor'); if (cur) st.style.setProperty('--pt-cursor', cur); else st.style.removeProperty('--pt-cursor');
  }
  flash() { const b = this.pane?.querySelector('.pt-xv-name'); if (!b) return; b.animate?.([{ background: '#ffe08a' }, { background: 'rgba(255,255,255,.85)' }], { duration: 700 }); }
}

export default {
  id: 'view.views',
  name: 'Several views of one picture',
  setup(paint) {
    paint.addStyle(new URL('./view.css?v=2cc93ffc', import.meta.url));
    const v = new Views(paint);
    paint.addMenuItem({ menu: 'Window', label: 'New view', run: () => v.newView(), enabled: () => !v.open });
    paint.addMenuItem({ menu: 'Window', label: 'Views side by side', run: () => v.arrange('h'), enabled: () => v.open, checked: () => v.open && v.orient === 'h' });
    paint.addMenuItem({ menu: 'Window', label: 'Views one above the other', run: () => v.arrange('v'), enabled: () => v.open, checked: () => v.open && v.orient === 'v' });
    paint.addMenuItem({ menu: 'Window', label: 'Close the second view', run: () => v.close(), enabled: () => v.open, separator: 'after' });
    paint.addCommand({ id: 'view.new-view', name: 'New view of the picture', run: () => v.newView() });
    paint.addCommand({ id: 'view.close-view', name: 'Close the second view', run: () => v.close() });
    paint.on('doc', () => { if (v.mv) { v.mv.fit(); v.mv.drawOverlay(); } });
    paint.on('tool', () => v.syncTool());
  },
};
