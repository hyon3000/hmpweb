// Paint: the magnifier (Z). Click to zoom in, right-click or Alt+click to zoom out, drag a box to fill the window with it.
export default {
  id: 'tools.magnifier',
  name: 'Magnifier',
  setup(paint) {
    paint.addTool({
      id: 'magnifier', name: 'Magnifier', icon: '🔍', key: 'Z', cursor: 'zoom-in', after: 'hand',
      create: () => new Magnifier(paint),
      options: ui => [ui.button({ label: 'Zoom in', run: () => paint.view.zoomStep(1) }), ui.button({ label: 'Zoom out', run: () => paint.view.zoomStep(-1) }), ui.button({ label: '100%', run: () => paint.view.actual() }), ui.button({ label: 'Fit', run: () => paint.view.fit() })],
    });
  },
};

class Magnifier {
  constructor(paint) { this.paint = paint; this.start = null; this.end = null; }
  down(p) { this.start = p; this.end = null; }
  move(p) { if (this.start) { this.end = p; this.paint.view.redrawOverlay(); } }
  up(p) {
    const v = this.paint.view, s = this.start; this.start = null; this.end = null;
    if (!s) return;
    const w = Math.abs(p.x - s.x), h = Math.abs(p.y - s.y);
    if (w * v.zoom > 10 && h * v.zoom > 10 && !p.right) { v.fitRect({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w, h }); return; }
    const sc = v.toScreen(p.x, p.y);
    v.zoomStep(p.right || p.alt ? -1 : 1, sc.x, sc.y);
  }
  cancelDrag() { this.start = null; this.end = null; this.paint.view.redrawOverlay(); }
  overlay(o, v) {
    const s = this.start, e = this.end; if (!s || !e) return;
    o.strokeStyle = '#1a73e8'; o.lineWidth = v.dpr; o.setLineDash([4 * v.dpr, 3 * v.dpr]);
    o.strokeRect(v.sx(Math.min(s.x, e.x)), v.sy(Math.min(s.y, e.y)), Math.abs(e.x - s.x) * v.zoom * v.dpr, Math.abs(e.y - s.y) * v.zoom * v.dpr);
  }
}
