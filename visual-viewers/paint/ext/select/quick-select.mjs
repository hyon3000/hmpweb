// Paint: the Quick selection brush (Photoshop). Paint over part of what you want: the selection grows over the similar area
// around the stroke and stops at edges. The first stroke makes a new selection and the tool then adds (Shift adds too);
// Alt takes away. Auto-enhance smooths the edge and lets it follow the picture's edges more closely. While painting, the
// outline it will make is shown; when the stroke ends the selection changes (one undo step per stroke). The work runs in
// a worker (quick-select-worker.mjs) that keeps the picture between strokes.
import { quickSelect } from './quick-select-core.mjs?v=0';
import { maskContours } from '../../paint-mask.mjs?v=0';
import { pictureKey, pictureImage } from './picture-source.mjs?v=0';

const WORKER = new URL('./quick-select-worker.mjs?v=0', import.meta.url);
let modeSelect = null; // the Mode control of the options bar (it switches to Add after the first stroke, like Photoshop)

// The worker's copy of the picture, shared by every Quick selection tool of a Paint window
function shared(paint) {
  const app = paint.app;
  return app._d1Quick ||= { key: '', baseId: 0, page: false };
}
class QuickSelect {
  constructor(paint) { this.paint = paint; this.app = paint.app; this.st = shared(paint); this.stroke = null; this.preview = null; this.chain = Promise.resolve(); }
  get size() { return Math.max(1, +this.app.opts.size || 20); }
  queue() { return this.paint.worker(WORKER); }
  async run(msg, transfer = []) {
    try { return await this.queue().run(msg, { transfer }); }
    catch (e) { if (e?.fallback) { this.st.page = true; return { page: true }; } throw e; }
  }
  // the picture and the starting selection in the worker; returns { key, id } (or { page: true } without a worker)
  async begin(baseSel) {
    const st = this.st, key = pictureKey(this.paint);
    if (st.page) return { page: true };
    if (st.key !== key) {
      const img = pictureImage(this.paint), data = new Uint8ClampedArray(img.data);
      const r = await this.run({ op: 'image', key, width: img.width, height: img.height, data }, [data.buffer]);
      if (r.page) return r;
      st.key = key;
    }
    const id = ++st.baseId, sel = baseSel ? new Uint8Array(baseSel.data) : null;
    const r = await this.run({ op: 'base', key, id, sel }, sel ? [sel.buffer] : []);
    if (r.page) return r;
    if (r.missing) { st.key = ''; return this.begin(baseSel); }
    return { key, id };
  }
  async strokeJob(s, preview) {
    const b = await s.started;
    if (b.page) return preview ? null : { mask: this.pageMask(s) };
    const msg = { op: 'stroke', key: b.key, id: b.id, strokes: [{ points: s.points.slice(), r: s.r }], mode: s.mode, preview, refine: this.paint.settings.get('enhance', true) };
    let r = await this.run(msg);
    if (r.missing && !preview) { this.st.key = ''; s.started = this.begin(s.base); const b2 = await s.started; if (b2.page) return { mask: this.pageMask(s) }; r = await this.run({ ...msg, key: b2.key, id: b2.id }); }
    if (r.error) throw this.paint.friendly(r.error);
    return r.missing ? null : r;
  }
  pageMask(s) { // no worker here: the same work on the page, at the end of the stroke only
    const img = pictureImage(this.paint);
    return quickSelect(img, { strokes: [{ points: s.points, r: s.r }], mode: s.mode, sel: s.base ? s.base.data : null, refine: this.paint.settings.get('enhance', true) }).mask;
  }
  down(p) {
    const app = this.app, setting = this.paint.settings.get('mode', 'new');
    const mode = p.alt ? 'subtract' : p.shift ? 'add' : setting === 'subtract' ? 'subtract' : setting === 'add' ? 'add' : 'new';
    if (mode === 'subtract' && !app.sel && !this.pending) { this.paint.toast('There is no selection to take from yet: paint without Alt first.'); return; }
    const s = this.stroke = { points: [[p.x, p.y]], r: this.size / 2, mode: mode === 'new' ? 'add' : mode, fresh: mode === 'new', base: null, last: [p.x, p.y], sent: 0 };
    // the stroke starts from the selection as it will be once the strokes before it are done
    s.started = this.chain.then(() => { s.base = s.fresh ? null : app.sel; return this.begin(s.base); });
    s.started.catch(() => {});
    this.schedulePreview();
    app.view.drawOverlay();
  }
  move(p) {
    const s = this.stroke; if (!s) return;
    const [lx, ly] = s.last;
    if (Math.hypot(p.x - lx, p.y - ly) < Math.max(1, s.r / 4)) return;
    s.points.push([p.x, p.y]); s.last = [p.x, p.y];
    this.schedulePreview();
  }
  hover() { this.app.view.drawOverlay(); }
  schedulePreview() {
    const s = this.stroke; if (!s || s.busy || s.points.length === s.sent || this.st.page) return;
    s.busy = true; s.sent = s.points.length;
    this.strokeJob(s, true).then(r => { if (r && this.stroke === s) { this.preview = this.outline(r.sel, r.sw, r.sh); this.app.view.drawOverlay(); } })
      .catch(() => {}).finally(() => { s.busy = false; if (this.stroke === s) this.schedulePreview(); });
  }
  outline(sel, sw, sh) { // the preview's outline in picture pixels
    const m = { width: sw, height: sh, data: new Uint8Array(sw * sh) }; for (let k = 0; k < m.data.length; k++) m.data[k] = sel[k] ? 255 : 0;
    const fx = this.app.doc.width / sw, fy = this.app.doc.height / sh;
    return maskContours(m).map(c => c.points.map(([x, y]) => [x * fx, y * fy]));
  }
  up() {
    const s = this.stroke; if (!s) return;
    this.stroke = null;
    this.pending = (this.pending || 0) + 1;
    const app = this.app, slow = setTimeout(() => this.paint.toast('Selecting…'), 500);
    this.chain = this.chain.then(() => this.strokeJob(s, false)).then(r => {
      if (r?.mask) this.paint.setSelection({ width: app.doc.width, height: app.doc.height, data: r.mask }, s.mode === 'subtract' ? 'Quick selection: take away' : 'Quick selection');
      if (s.fresh) { this.paint.settings.set('mode', 'add'); if (modeSelect) modeSelect.value = 'add'; } // Photoshop: after the first stroke the tool adds
    }).catch(e => this.paint.fail(e, 'The selection could not be worked out here.')).finally(() => {
      clearTimeout(slow); this.pending--; if (!this.pending && !this.stroke) { this.preview = null; app.view.drawOverlay(); }
    });
  }
  cancelDrag() { this.stroke = null; this.preview = null; this.app.view.drawOverlay(); }
  deactivate() { this.stroke = null; this.preview = null; }
  activate() { this.begin(null).catch(() => {}); } // the worker gets the picture now, so the first stroke is quick
  key(e) {
    if (e.key === 'Escape' && this.stroke) { this.cancelDrag(); return true; }
    return false;
  }
  overlay(o, v) {
    if (this.preview) {
      o.save(); o.setTransform(...v.viewMatrix()); o.lineWidth = 1.5 / v.zoom; o.setLineDash([4 / v.zoom, 3 / v.zoom]);
      for (const color of ['#fff', '#1a73e8']) {
        o.strokeStyle = color; o.lineDashOffset = color === '#fff' ? 3.5 / v.zoom : 0; o.beginPath();
        for (const pts of this.preview) { if (pts.length < 2) continue; o.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) o.lineTo(pts[i][0], pts[i][1]); o.closePath(); }
        o.stroke();
      }
      o.restore();
    }
    const c = v.cursor; if (!c) return;
    const R = this.size / 2 * v.zoom * v.dpr, X = v.sx(c.x), Y = v.sy(c.y), setting = this.paint.settings.get('mode', 'new');
    o.save(); o.lineWidth = v.dpr;
    o.strokeStyle = 'rgba(255,255,255,0.9)'; o.beginPath(); o.arc(X, Y, R + v.dpr, 0, Math.PI * 2); o.stroke();
    o.strokeStyle = 'rgba(0,0,0,0.8)'; o.beginPath(); o.arc(X, Y, R, 0, Math.PI * 2); o.stroke();
    const sign = this.stroke ? (this.stroke.mode === 'subtract' ? '−' : '+') : setting === 'subtract' ? '−' : setting === 'add' ? '+' : '';
    if (sign) { const k = 3 * v.dpr; o.beginPath(); o.moveTo(X - k, Y); o.lineTo(X + k, Y); if (sign === '+') { o.moveTo(X, Y - k); o.lineTo(X, Y + k); } o.stroke(); }
    o.restore();
  }
}

export default {
  id: 'select.quick-select',
  name: 'Quick selection brush',
  setup(paint) {
    paint.addTool({
      id: 'quick-select', name: 'Quick selection (paint to select)', icon: '◌', after: 'wand', cursor: 'crosshair',
      create: p => new QuickSelect(p),
      options: ui => {
        const mode = ui.choice({ label: 'Mode', key: 'mode', default: 'new', choices: [['new', 'New'], ['add', 'Add (Shift)'], ['subtract', 'Take away (Alt)']] });
        modeSelect = mode.querySelector?.('select') || null;
        return [
          ui.number({ label: 'Size', opt: 'size', min: 1, max: 500, step: 1, unit: 'px', default: 20 }), mode,
          ui.check({ label: 'Auto-enhance', key: 'enhance', default: true, title: 'A smoother edge that follows the edges of the picture more closely' }),
          ui.check({ label: 'All layers', opt: 'sampleAll', title: 'Look at all visible layers, not only the active one' }),
        ];
      },
    });
  },
};
export { QuickSelect };
