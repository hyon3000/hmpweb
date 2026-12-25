// Paint: Warp (Edit > Transform > Warp, like Photoshop's). Bends the selection, or the whole layer, with a grid: drag the
// corners, their handles or anywhere inside; or pick a style (Arc, Arch, Bulge, Flag, Wave, Fish, Rise, Fisheye, Inflate,
// Squeeze, Twist...) and set Bend and the distortions. Enter applies (one undo step), Esc cancels, Ctrl+Z steps back.
import { MeshTool, applyButtons, qualityChoice, square, dot, polyline, BLUE } from './mesh-tool.mjs?v=9492d2d7';

let current = null, model = null;
const loadModel = () => (model ||= import('./warp-model.mjs?v=6866bb2c'));
const STYLE_NAMES = [['custom', 'Custom'], ['arc', 'Arc'], ['arc-lower', 'Arc lower'], ['arc-upper', 'Arc upper'], ['arch', 'Arch'], ['bulge', 'Bulge'], ['shell-lower', 'Shell lower'], ['shell-upper', 'Shell upper'], ['flag', 'Flag'], ['wave', 'Wave'], ['fish', 'Fish'], ['rise', 'Rise'], ['fisheye', 'Fisheye'], ['inflate', 'Inflate'], ['squeeze', 'Squeeze'], ['twist', 'Twist']];

class WarpTool extends MeshTool {
  constructor(paint) { super(paint, 'Warp'); this.M = null; this.net = null; this.rect = null; }
  get st() { const s = this.paint.settings; return { style: s.get('style', 'custom'), bend: s.get('bend', 50), hdist: s.get('hdist', 0), vdist: s.get('vdist', 0), vertical: s.get('orient', 'h') === 'v' }; }
  async activate() {
    current = this;
    await this.ready(); this.M = await loadModel();
    if (current !== this || this.paint.tool !== 'warp') return;
    this.begin();
  }
  begin() {
    if (!this.open()) { this.paint.view.redrawOverlay(); return false; }
    this.rect = this.ses.rect; this.net = this.M.flatNet(this.rect); this.cur = this.st;
    if (this.st.style !== 'custom') this.paint.toast('Warp: drag the square on the top edge to bend, or pick Custom to drag the grid. Enter applies.');
    else this.paint.toast('Warp: drag the corners, their handles or inside the grid. Enter applies, Esc cancels.');
    this.update();
    return true;
  }
  snapshot() { return { net: new Float64Array(this.net), st: this.st }; }
  restore(s) { this.net = s.net; const set = this.paint.settings; set.set('style', s.st.style); set.set('bend', s.st.bend); set.set('hdist', s.st.hdist); set.set('vdist', s.st.vdist); set.set('orient', s.st.vertical ? 'v' : 'h'); this.cur = this.st; syncOptions(); }
  // an option changed (Paint has stored the new value already): one step back is the shape before it
  optionChanged() {
    const prev = this.cur || this.st, now = this.st;
    this.steps.push({ net: new Float64Array(this.net), st: prev });
    if (now.style === 'custom' && prev.style !== 'custom') this.net = this.M.fitNet(this.rect, prev); // the style becomes a grid to drag
    this.cur = now; if (now.style !== prev.style) syncOptions(); this.update();
  }
  mesh(full) {
    const r = this.rect, side = Math.max(r.w, r.h), n = full ? Math.max(24, Math.min(96, Math.ceil(side / 12))) : Math.max(12, Math.min(32, Math.ceil(side / 24)));
    return this.M.warpMesh(r, this.st, this.net, n);
  }
  // handles: the 16 control points (custom) or the bend handle (styles)
  points() { const pts = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) pts.push({ i, j, x: this.net[(j * 4 + i) * 2], y: this.net[(j * 4 + i) * 2 + 1] }); return pts; }
  bendHandle() { const p = this.M.stylePoint(this.rect, this.st, 0.5, 0); return { x: p[0], y: p[1] - 0 }; }
  down(p) {
    if (!this.M) return;
    if (!this.ses?.active) { if (!this.applying) this.begin(); return; }
    const st = this.st;
    if (st.style !== 'custom') {
      const b = this.bendHandle();
      if (this.near(p, b.x, b.y)) { this.remember(); this.drag = { what: 'bend', y0: p.y, bend0: st.bend }; return; }
      // anything else turns the style into a grid of its own, like Photoshop
      this.remember(); this.net = this.M.fitNet(this.rect, st); this.paint.settings.set('style', 'custom'); this.cur = this.st; syncOptions();
    }
    const pts = this.points();
    let hit = null, hd = Infinity;
    for (const q of pts) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (this.near(p, q.x, q.y) && d < hd) { hd = d; hit = q; } }
    if (hit) { if (!this.drag) this.remember(); this.drag = { what: 'point', k: (hit.j * 4 + hit.i) * 2, x0: p.x, y0: p.y, px: this.net[(hit.j * 4 + hit.i) * 2], py: this.net[(hit.j * 4 + hit.i) * 2 + 1] }; return; }
    const at = this.M.locate(this.rect, this.st, this.net, p.x, p.y);
    if (at) { if (!this.drag) this.remember(); this.drag = { what: 'surface', u: at.u, v: at.v, last: p }; return; }
    this.drag = null;
  }
  move(p) {
    const d = this.drag; if (!d) return;
    if (d.what === 'bend') { const b = Math.max(-100, Math.min(100, Math.round(d.bend0 - (p.y - d.y0) / Math.max(1, this.rect.h / 2) * 100))); this.paint.settings.set('bend', b); }
    else if (d.what === 'point') {
      const dx = p.x - d.x0, dy = p.y - d.y0, k = d.k, i = (k / 2) % 4, j = Math.floor(k / 8);
      const net = new Float64Array(this.net), ox = net[k], oy = net[k + 1];
      net[k] = d.px + dx; net[k + 1] = d.py + dy;
      // a corner carries its handles with it (as in Photoshop)
      if ((i === 0 || i === 3) && (j === 0 || j === 3)) for (const [di, dj] of [[i === 0 ? 1 : -1, 0], [0, j === 0 ? 1 : -1]]) { const q = ((j + dj) * 4 + (i + di)) * 2; net[q] += net[k] - ox; net[q + 1] += net[k + 1] - oy; }
      this.net = net;
    } else if (d.what === 'surface') { this.net = this.M.dragSurface(this.net, d.u, d.v, p.x - d.last.x, p.y - d.last.y); d.last = p; }
    this.update(true);
  }
  up() { if (this.drag) { const bend = this.drag.what === 'bend'; this.drag = null; this.cur = this.st; if (bend) syncOptions(); this.update(); } }
  cancelDrag() { if (this.drag) { this.drag = null; this.cancel(); } }
  hover(p) {
    if (!this.M || !this.ses?.active) return;
    const st = this.st;
    let cur = null;
    if (st.style !== 'custom') { const b = this.bendHandle(); if (this.near(p, b.x, b.y)) cur = 'ns-resize'; }
    if (!cur) for (const q of this.points()) if (st.style === 'custom' && this.near(p, q.x, q.y)) { cur = 'move'; break; }
    if (!cur && this.M.locate(this.rect, st, this.net, p.x, p.y)) cur = 'grab';
    this.paint.setCursor?.(cur);
  }
  after() { this.paint.setCursor?.(null); }
  dropped() { this.paint.setCursor?.(null); }
  overlay(o, v) {
    if (!this.ses?.active || !this.M) return;
    const r = this.rect, st = this.st, f = (u, w) => st.style === 'custom' ? this.M.evalNet(this.net, u, w) : this.M.stylePoint(r, st, u, w);
    const curve = (fixU, t0) => { const pts = []; for (let s = 0; s <= 24; s++) { const q = fixU ? f(t0, s / 24) : f(s / 24, t0); pts.push(q[0], q[1]); } return pts; };
    for (const t of [1 / 3, 2 / 3]) { polyline(o, v, curve(true, t), false, [4, 3]); polyline(o, v, curve(false, t), false, [4, 3]); }
    // the outline: top, right, bottom (backwards), left (backwards)
    const top = curve(false, 0), right = curve(true, 1), bottom = curve(false, 1), left = curve(true, 0), outline = [...top];
    for (let k = 0; k < right.length; k += 2) outline.push(right[k], right[k + 1]);
    for (let k = bottom.length - 2; k >= 0; k -= 2) outline.push(bottom[k], bottom[k + 1]);
    for (let k = left.length - 2; k >= 0; k -= 2) outline.push(left[k], left[k + 1]);
    polyline(o, v, outline, true);
    if (st.style === 'custom') {
      const P = (i, j) => [this.net[(j * 4 + i) * 2], this.net[(j * 4 + i) * 2 + 1]];
      o.strokeStyle = BLUE; o.lineWidth = v.dpr;
      for (const [ci, cj, hs] of [[0, 0, [[1, 0], [0, 1]]], [3, 0, [[2, 0], [3, 1]]], [0, 3, [[0, 2], [1, 3]]], [3, 3, [[3, 2], [2, 3]]]]) {
        const c = P(ci, cj);
        for (const [hi, hj] of hs) { const q = P(hi, hj); o.beginPath(); o.moveTo(v.sx(c[0]), v.sy(c[1])); o.lineTo(v.sx(q[0]), v.sy(q[1])); o.stroke(); dot(o, v, q[0], q[1]); }
      }
      for (const [i, j] of [[1, 1], [2, 1], [1, 2], [2, 2]]) { const q = P(i, j); dot(o, v, q[0], q[1], { fill: 'rgba(255,255,255,.6)', r: 2.5 }); }
      for (const [i, j] of [[0, 0], [3, 0], [0, 3], [3, 3]]) { const q = P(i, j); square(o, v, q[0], q[1]); }
    } else { const b = this.bendHandle(); square(o, v, b.x, b.y, '#ffe08a'); }
  }
}

// the options bar shows the style, bend... the tool changed (a drag made the style Custom, the bend handle, Ctrl+Z)
function syncOptions() { current?.paint.refreshOptions?.(); }

export default {
  id: 'transform.warp',
  name: 'Warp',
  setup(paint) {
    paint.addTool({
      id: 'warp', name: 'Warp', icon: '▦', group: 'move',
      create: p => new WarpTool(p),
      options: ui => {
        const change = () => { const t = current; if (t?.ses?.active) t.optionChanged(); else syncOptions(); };
        const custom = paint.settings.get('style', 'custom') === 'custom', styled = el => { el.hidden = custom; return el; };
        return [
          ui.choice({ label: 'Warp', key: 'style', default: 'custom', choices: STYLE_NAMES, onChange: change }),
          styled(ui.choice({ label: 'Direction', key: 'orient', default: 'h', choices: [['h', 'Horizontal'], ['v', 'Vertical']], onChange: change })),
          styled(ui.number({ label: 'Bend', key: 'bend', default: 50, min: -100, max: 100, unit: '%', onChange: change })),
          styled(ui.number({ label: 'H', key: 'hdist', default: 0, min: -100, max: 100, unit: '%', onChange: change })),
          styled(ui.number({ label: 'V', key: 'vdist', default: 0, min: -100, max: 100, unit: '%', onChange: change })),
          qualityChoice(ui),
          ui.button({ label: 'Reset', title: 'Back to the unchanged grid', run: () => { const t = current; if (!t?.ses?.active) return; t.remember(); t.net = t.M.flatNet(t.rect); paint.settings.set('style', 'custom'); t.cur = t.st; syncOptions(); t.update(); } }),
          ...applyButtons(ui, () => current)];
      },
    });
    paint.addMenuItem({ menu: 'Edit/Transform', label: 'Warp', after: 'Free transform (perspective: Ctrl+drag a corner)', run: p => { if (p.tool === 'warp' && current && !current.ses?.active) current.begin(); else p.setTool('warp'); } });
  },
};
