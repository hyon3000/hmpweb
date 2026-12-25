// Paint: the Magnetic lasso (Photoshop) / Intelligent scissors (GIMP). Click once, then move along the edge of what you
// want: the line snaps to the edge and lays anchor points by itself (Frequency). Click to add an anchor yourself, Alt+click
// for a straight piece, Backspace takes the last anchor away, and double-click, Enter or a click on the first anchor closes
// it (along the edge back to the start); Esc cancels. Shift / Alt at the first click add to / take from the selection.
// On a touch screen: drag along the edge and lift to add an anchor; tap the first anchor or press Close to finish.
// The edge map is made in a worker when the tool is picked (livewire-worker.mjs); until it is ready the lines are straight.
import { LassoTrace, edgeCost } from './livewire.mjs?v=d1f33fa4';
import { polygonMask } from '../../paint-mask.mjs?v=f048b3f6';
import { pictureKey, pictureImage } from './picture-source.mjs?v=af954527';

const WORKER = new URL('./livewire-worker.mjs?v=d34c60e1', import.meta.url);
// screen pixels between automatic anchors for a Frequency (Photoshop: 0..100, 57 by default)
export const spacingFor = freq => { const f = Math.max(0, Math.min(100, +freq || 0)); return f <= 0 ? 250 : 15 + 160 * (1 - f / 100) ** 2; };

// One edge map per Paint window, made again when the picture, the layer, Contrast or All layers changed
const maps = new WeakMap(); // the feature's paint object -> its edge map state
export function edgeMaps(paint) {
  if (maps.has(paint)) return maps.get(paint);
  const st = { key: '', map: null, busy: null, ac: null, waiters: new Set() };
  maps.set(paint, st);
  st.keyNow = () => pictureKey(paint) + '|' + paint.settings.get('contrast', 10);
  st.get = () => (st.key === st.keyNow() ? st.map : null);
  st.ensure = () => {
    const key = st.keyNow();
    if (st.key === key && st.map) return Promise.resolve(st.map);
    if (st.busy?.key === key) return st.busy.promise;
    st.ac?.abort();
    const ac = st.ac = new AbortController(), img = pictureImage(paint), contrast = paint.settings.get('contrast', 10);
    const data = new Uint8ClampedArray(img.data);
    const promise = paint.runInWorker(WORKER, { width: img.width, height: img.height, data, contrast }, { transfer: [data.buffer], signal: ac.signal, fallback: () => edgeCost(img, { contrast }) })
      .then(m => { if (m?.error) throw paint.friendly(m.error); if (st.busy?.promise === promise) st.busy = null; if (ac.signal.aborted) return null; st.key = key; st.map = m; for (const f of st.waiters) f(m); return m; })
      .catch(e => { if (st.busy?.promise === promise) st.busy = null; if (e?.name !== 'AbortError') console.warn('[paint] magnetic lasso edges', e); return null; });
    st.busy = { key, promise };
    return promise;
  };
  return st;
}

class MagneticLasso {
  constructor(paint) { this.paint = paint; this.view = paint.view; this.tr = new LassoTrace(null, {}); this.op = 'new'; this.touch = null; }
  get editing() { return this.tr.started; }
  opts() { const s = this.paint.settings, z = this.view.zoom; return { width: Math.max(+s.get('width', 10) || 10, 3 / z), spacing: spacingFor(s.get('frequency', 57)) / z }; }
  sync() { const o = this.opts(); this.tr.width = o.width; this.tr.spacing = o.spacing; }
  activate() {
    const st = this.edges = edgeMaps(this.paint);
    this.onMap = m => { if (this.tr.started && m && this.tr.map !== m) { this.tr.setMap(m); if (this.tr.cursor) this.tr.update(this.tr.cursor); this.view.redrawOverlay(); } };
    st.waiters.add(this.onMap);
    st.ensure();
  }
  deactivate() { this.edges?.waiters.delete(this.onMap); this.reset(); this.paint.setCursor(null); }
  reset() { this.tr = new LassoTrace(this.tr.map, {}); this.touch = null; this.view.redrawOverlay(); }
  ready() { // the current edge map (or null while it is made: straight lines meanwhile)
    const st = this.edges, m = st?.get();
    if (m) { if (this.tr.map !== m) this.tr.setMap(m); return m; }
    st?.ensure();
    return null;
  }
  closeTol() { return (this.touchType ? 14 : 8) / this.view.zoom; }
  down(p) {
    this.sync(); this.ready(); this.touchType = p.type === 'touch';
    const tr = this.tr, pt = [p.x, p.y];
    if (!tr.started) {
      this.op = p.shift && p.alt ? 'intersect' : p.shift ? 'add' : p.alt ? 'subtract' : this.paint.option('selMode', 'new') || 'new';
      tr.start(pt);
      if (!tr.map) this.paint.toast('Finding the edges of the picture… the line follows them in a moment.');
      this.touch = this.touchType ? { x: p.clientX, y: p.clientY, first: true } : null;
      this.view.redrawOverlay(); return;
    }
    if (tr.nearFirst(pt, this.closeTol())) { this.finish(); return; }
    if (this.touchType) { this.touch = { x: p.clientX, y: p.clientY }; tr.update(pt); }
    else tr.add(pt, !!p.alt);
    this.view.redrawOverlay();
  }
  move(p) { if (!this.tr.started) return; this.sync(); this.ready(); this.tr.update([p.x, p.y]); this.view.redrawOverlay(); }
  hover(p) { if (!this.tr.started) { this.view.redrawOverlay(); return; } this.move(p); }
  up(p) {
    const t = this.touch; this.touch = null;
    if (!t || !this.tr.started) return;
    const moved = Math.hypot(p.clientX - t.x, p.clientY - t.y) > 4;
    if (t.first && !moved) return; // the first tap only starts
    this.tr.add([p.x, p.y]); // a finger lifted (or a tap): an anchor there
    this.view.redrawOverlay();
  }
  cancelDrag() { this.touch = null; }
  dblclick() { if (this.tr.started) this.finish(); }
  key(e) {
    if (!this.tr.started) return false;
    if (e.key === 'Enter') { this.finish(); return true; }
    if (e.key === 'Escape') { this.reset(); return true; }
    if (e.key === 'Backspace' || e.key === 'Delete') { if (!this.tr.removeLast()) this.reset(); this.view.redrawOverlay(); return true; }
    return false;
  }
  commit() { if (this.tr.started) this.finish(); }
  cancel() { this.reset(); }
  finish() {
    const poly = this.tr.close();
    this.reset();
    if (!poly || poly.length < 3) { this.paint.toast('Go round the area with a few anchor points before closing the selection.'); return; }
    const d = this.paint.doc, m = polygonMask(d.width, d.height, poly, this.paint.option('antialias', true) !== false);
    this.paint.applySelection(m, this.op);
  }
  overlay(o, v) {
    const c = v.cursor, R = this.tr.width || this.opts().width;
    if (c && R * v.zoom >= 3) { o.save(); o.strokeStyle = 'rgba(0,0,0,0.45)'; o.lineWidth = v.dpr; o.setLineDash([3 * v.dpr, 3 * v.dpr]); o.beginPath(); o.arc(v.sx(c.x), v.sy(c.y), R * v.zoom * v.dpr, 0, Math.PI * 2); o.stroke(); o.restore(); }
    if (!this.tr.started) return;
    const { segs, live, anchors } = this.tr.drawn();
    const line = (pts, color, width, dash) => { if (!pts || pts.length < 2) return; o.save(); o.strokeStyle = color; o.lineWidth = width * v.dpr; if (dash) o.setLineDash(dash.map(x => x * v.dpr)); o.beginPath(); o.moveTo(v.sx(pts[0][0]), v.sy(pts[0][1])); for (let i = 1; i < pts.length; i++) o.lineTo(v.sx(pts[i][0]), v.sy(pts[i][1])); o.stroke(); o.restore(); };
    for (const s of segs) { line(s, '#fff', 3); line(s, '#1a73e8', 1.5); }
    line(live, '#fff', 3); line(live, '#ff7a00', 1.5, [5, 3]);
    const r = 3 * v.dpr, near = c && this.tr.nearFirst([c.x, c.y], this.closeTol());
    anchors.forEach(([x, y], i) => {
      const X = v.sx(x), Y = v.sy(y), rr = i === 0 ? r * (near ? 2 : 1.4) : r;
      o.fillStyle = i === 0 && near ? '#1a73e8' : '#fff'; o.strokeStyle = '#1a73e8'; o.lineWidth = v.dpr;
      o.fillRect(X - rr, Y - rr, 2 * rr, 2 * rr); o.strokeRect(X - rr, Y - rr, 2 * rr, 2 * rr);
    });
  }
}

export default {
  id: 'select.magnetic-lasso',
  name: 'Magnetic lasso',
  setup(paint) {
    let current = null;
    const remap = () => { edgeMaps(paint).ensure(); };
    paint.addTool({
      id: 'magnetic-lasso', name: 'Magnetic lasso', icon: '🧲', after: 'select-poly', cursor: 'crosshair',
      create: p => (current = new MagneticLasso(p)),
      options: ui => [
        ui.number({ label: 'Width', key: 'width', min: 1, max: 256, step: 1, unit: 'px', default: 10 }),
        ui.number({ label: 'Contrast', key: 'contrast', min: 1, max: 100, step: 1, unit: '%', default: 10, onChange: remap }),
        ui.number({ label: 'Frequency', key: 'frequency', min: 0, max: 100, step: 1, default: 57 }),
        ui.choice({ label: 'Mode', opt: 'selMode', default: 'new', choices: [['new', 'New'], ['add', 'Add (Shift)'], ['subtract', 'Subtract (Alt)'], ['intersect', 'Intersect']] }),
        ui.number({ label: 'Feather', opt: 'feather', min: 0, max: 250, step: 1, unit: 'px', default: 0 }),
        ui.check({ label: 'Smooth edges', opt: 'antialias', default: true }),
        ui.check({ label: 'All layers', opt: 'sampleAll', title: 'Find edges in all visible layers, not only the active one', onChange: remap }),
        ui.button({ label: '✔ Close', title: 'Close the selection (or double-click, or press Enter)', primary: true, run: () => current?.commit() }),
      ],
    });
  },
};
export { MagneticLasso };
