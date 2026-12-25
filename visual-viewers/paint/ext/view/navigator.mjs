// Paint: the Navigator (Photoshop's Navigator panel, GIMP's Navigation dialog). A small copy of the whole picture with the
// part on screen outlined in red: drag the outline, or click anywhere on the copy, to move the view there; the slider,
// − / +, Fit and 100% zoom. It follows every zoom, scroll and turn of the view, and the picture after every change.
// It is a tab of the Advanced panels; Window > Navigator opens it.
import { ZOOMS } from '../../paint-view.mjs?v=559e5be6';
import { viewOf, showPanel } from './view-api.mjs?v=bbe3c53b';

const LZ0 = Math.log(ZOOMS[0]), LZ1 = Math.log(ZOOMS.at(-1));
// zoom <-> slider position 0..1000 (logarithmic, like the zoom slider in the status bar)
export const sliderOf = z => Math.round((Math.log(z) - LZ0) / (LZ1 - LZ0) * 1000);
export const zoomOf = s => Math.exp(LZ0 + (LZ1 - LZ0) * s / 1000);
// the size of the copy: the picture fitted into bw x bh (CSS px), never enlarged more than 4 times
export function thumbSize(w, h, bw, bh) { const k = Math.min(bw / w, bh / h, 4); return { k, w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; }
// the middle of the window in document pixels (the view turns about it, so this holds when the view is turned too)
export const viewCentre = v => ({ x: (v.W / 2 - v.px) / v.zoom, y: (v.H / 2 - v.py) / v.zoom });
// a polygon cut to the box x0..x1, y0..y1 (Sutherland–Hodgman): the frame stays on the copy when the view shows more
export function clipPoly(pts, x0, y0, x1, y1) {
  const cut = (P, inside, cross) => { const out = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], ia = inside(a), ib = inside(b); if (ia) out.push(a); if (ia !== ib) out.push(cross(a, b)); } return out; };
  const atX = (a, b, x) => [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])], atY = (a, b, y) => [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y];
  let P = pts;
  P = cut(P, p => p[0] >= x0, (a, b) => atX(a, b, x0)); if (!P.length) return P;
  P = cut(P, p => p[0] <= x1, (a, b) => atX(a, b, x1)); if (!P.length) return P;
  P = cut(P, p => p[1] >= y0, (a, b) => atY(a, b, y0)); if (!P.length) return P;
  return cut(P, p => p[1] <= y1, (a, b) => atY(a, b, y1));
}
export function insidePoly(pts, x, y) { let inside = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside; } return inside; }

class Navigator {
  constructor(paint) { this.paint = paint; this.el = null; this.stale = true; this.key = ''; }
  get view() { return viewOf(this.paint); }
  element() { // (the panels show it again after every change: the same element, with a new copy of the picture)
    if (!this.el) this.build();
    this.stale = true; this.schedule(); // measured once it is in the panel
    return this.el;
  }
  build() {
    const { h } = this.paint.ui, v = () => this.view;
    this.cv = h('canvas', { class: 'pt-nav-cv', 'aria-label': 'Navigator: drag the red frame to move the view' });
    this.box = h('div', { class: 'pt-nav-box' }, this.cv);
    this.slider = h('input', { type: 'range', min: 0, max: 1000, step: 1, 'aria-label': 'Navigator zoom' });
    this.slider.addEventListener('input', () => v()?.zoomTo(zoomOf(+this.slider.value)));
    const btn = (text, title, run) => { const b = h('button', { type: 'button', class: 'pt-nav-btn', textContent: text, title, 'aria-label': title }); b.addEventListener('click', () => { run(); this.paint.app.focusCanvas?.(); }); return b; };
    this.pct = btn('100%', 'Zoom: click to fit the picture in the window', () => v()?.fit());
    this.pct.classList.add('pt-nav-pct');
    const row1 = h('div', { class: 'pt-nav-row' }, btn('−', 'Zoom out', () => v()?.zoomStep(-1)), this.slider, btn('+', 'Zoom in', () => v()?.zoomStep(1)), this.pct);
    const row2 = h('div', { class: 'pt-nav-row' }, btn('Fit', 'Fit the picture in the window', () => v()?.fit()), btn('100%', 'Actual pixels (100%)', () => v()?.actual()), this.paint.ui.hint('Drag the red frame to move the view.'));
    this.el = h('div', { class: 'pt-nav' }, this.box, row1, row2);
    this.cv.addEventListener('pointerdown', e => this.down(e));
    this.cv.addEventListener('pointermove', e => this.move(e));
    const end = e => { if (!this.drag || e.pointerId !== this.drag.id) return; this.drag = null; this.cv.classList.remove('pt-dragging'); };
    this.cv.addEventListener('pointerup', end); this.cv.addEventListener('pointercancel', end);
    this.cv.addEventListener('wheel', e => { e.preventDefault(); const z = v(); if (z) z.zoomStep(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  }
  dirty() { this.stale = true; if (this.el?.isConnected) this.schedule(); }
  schedule() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.refresh(); }); }
  // a new copy of the picture when it changed (or the panel got another size); then the frame
  refresh() {
    const v = this.view, d = this.paint.doc; if (!v || !d || !this.el) return;
    const bw = Math.max(120, (this.box.clientWidth || 262) - 14), bh = Math.max(90, Math.min(220, Math.round(bw * 0.8)));
    const t = thumbSize(d.width, d.height, bw, bh), dpr = Math.min(2, globalThis.devicePixelRatio || 1), key = [d.width, d.height, t.w, t.h, dpr].join();
    if (this.stale || key !== this.key || !this.thumb) {
      this.key = key; this.stale = false; this.t = t;
      const side = Math.round(Math.max(t.w, t.h) * dpr);
      try { this.thumb = v.thumbnail(side); } catch { this.thumb = null; }
      this.cv.width = Math.round(t.w * dpr); this.cv.height = Math.round(t.h * dpr);
      this.cv.style.width = t.w + 'px'; this.cv.style.height = t.h + 'px';
      this.dpr = dpr;
    }
    this.drawFrame();
  }
  // the red frame: the part of the picture on screen (a turned box when the view is turned), the rest a little darker
  drawFrame() {
    const v = this.view, d = this.paint.doc; if (!v || !this.el?.isConnected || !this.t) return;
    if (this.key !== [d.width, d.height, this.t.w, this.t.h, this.dpr].join()) { this.stale = true; this.schedule(); return; }
    const g = this.cv.getContext('2d'), W = this.cv.width, H = this.cv.height, k = this.t.k * this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
    for (let y = 0; y < H; y += 8) for (let x = 0; x < W; x += 8) { g.fillStyle = ((x + y) / 8) % 2 ? '#d6d6d6' : '#fff'; g.fillRect(x, y, 8, 8); }
    if (this.thumb) { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(this.thumb, 0, 0, W, H); }
    const pts = v.visibleRect().corners.map(([x, y]) => [x * k, y * k]);
    this.frame = pts.map(([x, y]) => [x / this.dpr, y / this.dpr]);
    g.beginPath(); g.rect(0, 0, W, H); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
    g.fillStyle = 'rgba(20,30,50,.35)'; g.fill('evenodd');
    const lw = 2 * this.dpr, edge = clipPoly(pts, lw / 2, lw / 2, W - lw / 2, H - lw / 2); // (on the copy, also when the view shows more)
    if (edge.length > 2) { g.beginPath(); edge.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.lineWidth = lw; g.strokeStyle = '#e53935'; g.stroke(); }
    const z = v.zoom; this.slider.value = String(sliderOf(z)); this.pct.textContent = Math.round(z * 1000) / 10 + '%';
  }
  // pointer on the copy -> document point
  docAt(e) { const r = this.cv.getBoundingClientRect(), k = this.t.k; return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, cx: e.clientX - r.left, cy: e.clientY - r.top }; }
  down(e) {
    const v = this.view; if (!v || !this.t || (e.button !== 0 && e.pointerType === 'mouse')) return;
    e.preventDefault();
    const p = this.docAt(e), c = viewCentre(v);
    if (this.frame && insidePoly(this.frame, p.cx, p.cy)) this.drag = { id: e.pointerId, dx: c.x - p.x, dy: c.y - p.y };
    else { this.drag = { id: e.pointerId, dx: 0, dy: 0 }; v.centerOn(p.x, p.y); } // a click beside the frame jumps there
    try { this.cv.setPointerCapture(e.pointerId); } catch { /* fine */ }
    this.cv.classList.add('pt-dragging');
  }
  move(e) {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const p = this.docAt(e); this.view?.centerOn(p.x + this.drag.dx, p.y + this.drag.dy);
  }
  show() { showPanel(this.paint, 'navigator'); }
}

export default {
  id: 'view.navigator',
  name: 'Navigator',
  setup(paint) {
    paint.addStyle(new URL('./view.css?v=2cc93ffc', import.meta.url));
    const nav = new Navigator(paint);
    paint.addPanel({ id: 'navigator', name: 'Navigator', after: 'history', render: () => nav.element() });
    paint.addMenuItem({ menu: 'Window', label: 'Navigator', run: () => nav.show() });
    paint.on('view', () => nav.drawFrame());
    paint.on('history', () => nav.dirty());
    paint.on('doc', () => nav.dirty());
  },
};
