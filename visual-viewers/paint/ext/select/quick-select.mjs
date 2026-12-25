// Paint: the Quick selection brush (Photoshop). Paint over part of what you want: the selection grows over the similar area
// around the stroke and stops at edges. The first stroke makes a new selection and the tool then adds (Shift adds too);
// Alt takes away. Auto-enhance smooths the edge and lets it follow the picture's edges more closely. While painting, the
// part that will change is shown; when the stroke ends the selection changes (one undo step per stroke). [ and ] change
// the brush size. The work runs in a worker (quick-select-worker.mjs) that keeps the picture between strokes.
import { quickSelect } from './quick-select-core.mjs?v=30e65593';
import { maskContours } from '../../paint-mask.mjs?v=f048b3f6';
import { pictureKey, pictureImage } from './picture-source.mjs?v=af954527';

const WORKER = new URL('./quick-select-worker.mjs?v=e303b951', import.meta.url);
const SIZE = 30; // brush diameter in picture pixels, as in Photoshop
const shared = new WeakMap(); // the feature's paint object -> what its worker holds { key, baseId, page }
const sameSelection = (sel, mask) => { if (!sel) { for (let k = 0; k < mask.length; k++) if (mask[k]) return false; return true; } const a = sel.data; if (a.length !== mask.length) return false; for (let k = 0; k < a.length; k++) if (a[k] !== mask[k]) return false; return true; };

class QuickSelect {
  constructor(paint) {
    this.paint = paint; this.view = paint.view; this.stroke = null; this.preview = null; this.chain = Promise.resolve(); this.pending = 0; this.mods = {};
    if (!shared.has(paint)) shared.set(paint, { key: '', baseId: 0, page: false });
    this.st = shared.get(paint);
  }
  get size() { return Math.max(1, +this.paint.settings.get('size', SIZE) || SIZE); }
  modeNow(p) { // the stroke's mode from the keys held and the Mode option
    const m = this.paint.settings.get('mode', 'new');
    return p.alt ? 'subtract' : p.shift ? 'add' : m === 'subtract' || m === 'add' ? m : 'new';
  }
  async run(msg, transfer = []) {
    try { return await this.paint.worker(WORKER).run(msg, { transfer }); }
    catch (e) { if (e?.fallback) { this.st.page = true; return { page: true }; } throw e; }
  }
  // The picture and the starting selection in the worker: { key, id }, or { page: true } where no worker can run
  async begin(baseSel, again = false) {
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
    if (r.missing) { st.key = ''; if (!again) return this.begin(baseSel, true); throw this.paint.friendly('The selection could not be worked out here.'); }
    return { key, id };
  }
  async strokeJob(s, preview) {
    let b = await s.started;
    if (b.page) return preview ? null : { mask: this.pageMask(s) };
    const msg = { op: 'stroke', strokes: [{ points: s.points.slice(), r: s.r }], mode: s.mode, preview, refine: this.paint.settings.get('enhance', true) };
    let r = await this.run({ ...msg, key: b.key, id: b.id });
    if (r.missing && !preview) { // the worker was started again (it holds nothing): send the picture again
      this.st.key = ''; s.started = this.begin(s.base); b = await s.started;
      if (b.page) return { mask: this.pageMask(s) };
      r = await this.run({ ...msg, key: b.key, id: b.id });
    }
    if (r.page) return preview ? null : { mask: this.pageMask(s) };
    if (r.error) throw this.paint.friendly(r.error);
    return r.missing ? null : r;
  }
  pageMask(s) { // no worker here: the same work on the page, at the end of the stroke only
    return quickSelect(pictureImage(this.paint), { strokes: [{ points: s.points, r: s.r }], mode: s.mode, sel: s.base ? s.base.data : null, refine: this.paint.settings.get('enhance', true) }).mask;
  }
  down(p) {
    const mode = this.modeNow(p);
    if (mode === 'subtract' && !this.paint.selection && !this.pending) { this.paint.toast('There is no selection to take from yet: paint without Alt first.'); return; }
    const s = this.stroke = { points: [[p.x, p.y]], r: this.size / 2, mode: mode === 'new' ? 'add' : mode, fresh: mode === 'new', base: null, last: [p.x, p.y], sent: 0, doc: this.paint.doc };
    // the stroke starts from the selection as it is once the strokes before it are done
    s.started = this.chain.then(() => { s.base = s.fresh ? null : this.paint.selection; return this.begin(s.base); });
    s.started.catch(() => {});
    this.preview = null;
    this.schedulePreview();
    this.view.redrawOverlay();
  }
  move(p) {
    this.mods = p;
    const s = this.stroke; if (!s) { this.view.redrawOverlay(); return; }
    const [lx, ly] = s.last;
    if (Math.hypot(p.x - lx, p.y - ly) >= Math.max(1, s.r / 4)) { s.points.push([p.x, p.y]); s.last = [p.x, p.y]; this.schedulePreview(); }
    this.view.redrawOverlay();
  }
  hover(p) { this.mods = p; this.view.redrawOverlay(); }
  // one preview at a time while painting, each with the stroke as it is then
  schedulePreview() {
    const s = this.stroke; if (!s || s.busy || s.points.length === s.sent || this.st.page) return;
    s.busy = true; s.sent = s.points.length;
    this.strokeJob(s, true).then(r => { if (r?.change && this.stroke === s) { this.preview = this.outline(r, s.mode === 'subtract'); this.view.redrawOverlay(); } })
      .catch(() => {}).finally(() => { s.busy = false; if (this.stroke === s) this.schedulePreview(); });
  }
  outline(r, sub) { // what would change, as outlines in picture pixels
    const m = { width: r.sw, height: r.sh, data: new Uint8Array(r.sw * r.sh) };
    for (let k = 0; k < m.data.length; k++) m.data[k] = r.change[k] ? 255 : 0;
    const fx = r.w / r.sw, fy = r.h / r.sh;
    return { sub, loops: maskContours(m).map(c => c.points.map(([x, y]) => [r.x + x * fx, r.y + y * fy])) };
  }
  up() {
    const s = this.stroke; if (!s) return;
    this.stroke = null; this.pending++;
    const paint = this.paint, slow = setTimeout(() => paint.toast('Selecting…'), 600);
    this.chain = this.chain.then(() => this.strokeJob(s, false)).then(r => {
      const d = paint.doc;
      if (!r?.mask || d !== s.doc || r.mask.length !== d.width * d.height) return; // another picture meanwhile
      if (sameSelection(paint.selection, r.mask)) return; // nothing changed: no undo step
      paint.setSelection({ width: d.width, height: d.height, data: r.mask }, s.mode === 'subtract' ? 'Quick selection: take away' : 'Quick selection');
      if (s.fresh && paint.settings.get('mode', 'new') === 'new') { paint.settings.set('mode', 'add'); paint.refreshOptions(); } // Photoshop: then it adds
    }).catch(e => paint.fail(e, 'The selection could not be worked out here.')).finally(() => {
      clearTimeout(slow); this.pending--;
      if (!this.pending && !this.stroke) { this.preview = null; this.view.redrawOverlay(); }
    });
  }
  cancelDrag() { this.stroke = null; this.preview = null; this.view.redrawOverlay(); }
  activate() { this.begin(null).catch(() => {}); } // the worker gets the picture now, so the first stroke is quick
  deactivate() { this.stroke = null; this.preview = null; }
  key(e) {
    if (e.key === 'Escape' && this.stroke) { this.cancelDrag(); return true; }
    if ((e.key === '[' || e.key === ']') && !e.ctrlKey && !e.metaKey && !e.altKey) { // brush size, like Paint's brushes
      const v = this.size, nv = Math.max(1, Math.min(1000, Math.round(e.key === ']' ? v * 1.2 + 1 : v / 1.2 - (v > 1 ? 1 : 0))));
      this.paint.settings.set('size', nv); this.paint.refreshOptions(); this.view.redrawOverlay();
      return true;
    }
    return false;
  }
  overlay(o, v) {
    const pv = this.preview;
    if (pv?.loops.length) {
      o.save(); o.beginPath();
      for (const pts of pv.loops) { if (pts.length < 2) continue; o.moveTo(v.sx(pts[0][0]), v.sy(pts[0][1])); for (let i = 1; i < pts.length; i++) o.lineTo(v.sx(pts[i][0]), v.sy(pts[i][1])); o.closePath(); }
      o.fillStyle = pv.sub ? 'rgba(217,48,37,0.2)' : 'rgba(26,115,232,0.2)'; o.fill('evenodd');
      o.lineWidth = 1.5 * v.dpr; o.setLineDash([4 * v.dpr, 3 * v.dpr]);
      o.strokeStyle = '#fff'; o.stroke();
      o.lineDashOffset = 3.5 * v.dpr; o.strokeStyle = pv.sub ? '#d93025' : '#1a73e8'; o.stroke();
      o.restore();
    }
    const c = v.cursor; if (!c) return;
    const R = Math.max(2, this.size / 2 * v.zoom * v.dpr), X = v.sx(c.x), Y = v.sy(c.y);
    o.save(); o.lineWidth = v.dpr;
    o.strokeStyle = 'rgba(255,255,255,0.9)'; o.beginPath(); o.arc(X, Y, R + v.dpr, 0, Math.PI * 2); o.stroke();
    o.strokeStyle = 'rgba(0,0,0,0.8)'; o.beginPath(); o.arc(X, Y, R, 0, Math.PI * 2); o.stroke();
    const mode = this.stroke ? (this.stroke.fresh ? 'new' : this.stroke.mode) : this.modeNow(this.mods), sign = mode === 'subtract' ? '−' : mode === 'add' ? '+' : '';
    if (sign) { // a small + or − beside the circle (the pointer is a cross in the middle)
      const k = 3.5 * v.dpr, sx = X + R * 0.72 + 6 * v.dpr, sy = Y + R * 0.72 + 6 * v.dpr;
      o.lineWidth = 3 * v.dpr; o.strokeStyle = '#fff'; o.beginPath(); o.moveTo(sx - k, sy); o.lineTo(sx + k, sy); if (sign === '+') { o.moveTo(sx, sy - k); o.lineTo(sx, sy + k); } o.stroke();
      o.lineWidth = 1.5 * v.dpr; o.strokeStyle = '#000'; o.stroke();
    }
    o.restore();
  }
}

export default {
  id: 'select.quick-select',
  name: 'Quick selection brush',
  setup(paint) {
    paint.addTool({
      id: 'quick-select', name: 'Quick selection', icon: '◌', after: 'wand', cursor: 'crosshair',
      create: p => new QuickSelect(p),
      options: ui => [
        ui.number({ label: 'Size', key: 'size', min: 1, max: 1000, step: 1, unit: 'px', default: SIZE, title: 'Brush size ([ and ] change it)' }),
        ui.choice({ label: 'Mode', key: 'mode', default: 'new', choices: [['new', 'New'], ['add', 'Add (Shift)'], ['subtract', 'Take away (Alt)']] }),
        ui.check({ label: 'Auto-enhance', key: 'enhance', default: true, title: 'A smoother edge that follows the edges of the picture more closely' }),
        ui.check({ label: 'All layers', opt: 'sampleAll', title: 'Look at all visible layers, not only the active one' }),
      ],
    });
  },
};
export { QuickSelect };
