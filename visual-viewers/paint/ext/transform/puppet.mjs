// Paint: Puppet warp (Edit > Transform > Puppet warp, like Photoshop's). A mesh covers the selection, or the layer's
// content; click to put pins on it and drag a pin: the rest bends as rigidly as it can (Rigid, Normal, Distort). Alt+click
// a pin (or Delete) removes it; Shift+click picks several. Enter applies (one undo step), Esc cancels, Ctrl+Z steps back.
import { MeshTool, applyButtons, qualityChoice, dot } from './mesh-tool.mjs?v=9492d2d7';

let current = null, deform = null;
const loadDeform = () => (deform ||= import('./deform.mjs?v=46c60227'));
const DENSITY = { fewer: 350, normal: 1000, more: 2800 }; // about how many mesh points

class PuppetTool extends MeshTool {
  constructor(paint) { super(paint, 'Puppet warp'); this.D = null; this.pins = []; this.picked = new Set(); }
  get opts() { const s = this.paint.settings; return { mode: s.get('mode', 'normal'), density: s.get('density', 'normal'), expansion: s.get('expansion', 2), showMesh: s.get('showMesh', true) }; }
  async activate() {
    current = this;
    await this.ready(); this.D = await loadDeform();
    if (current !== this || this.paint.tool !== 'puppet') return;
    this.begin();
  }
  begin() {
    if (!this.open()) { this.paint.view.redrawOverlay(); return false; }
    this.pins = []; this.picked = new Set();
    if (!this.build()) { this.close(); this.paint.toast('There is nothing to bend here.'); return false; }
    this.paint.toast('Puppet warp: click to put pins on the mesh, then drag a pin. Alt+click removes a pin. Enter applies.');
    this.update();
    return true;
  }
  // the mesh over the lifted part (opaque pixels, grown by Expansion), a grid with crossing diagonals
  build() {
    const { padded: img, px, py } = this.ses, W = img.width, H = img.height, a = img.data, o = this.opts, E = Math.max(0, Math.round(o.expansion));
    const S = new Int32Array((W + 1) * (H + 1)); let count = 0;
    for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { const on = a[(y * W + x) * 4 + 3] > 12 ? 1 : 0; row += on; count += on; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; } }
    if (!count) return false;
    const sum = (x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1); return x1 <= x0 || y1 <= y0 ? 0 : S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0]; };
    const g = Math.max(4, Math.min(120, Math.round(Math.sqrt(count / (DENSITY[o.density] || 1000)))));
    const x0 = -E - 1, y0 = -E - 1, nx = Math.ceil((W + 2 * E + 2) / g), ny = Math.ceil((H + 2 * E + 2) / g);
    const keep = (i, j) => sum(x0 + i * g - E, y0 + j * g - E, x0 + (i + 1) * g + E, y0 + (j + 1) * g + E) > 0;
    // cells, two triangles each, the diagonal turning from cell to cell (stiff the same way in every direction)
    const N = nx + 1, uv = new Float64Array(N * (ny + 1) * 2), tris = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const v = j * N + i; uv[v * 2] = px + x0 + i * g; uv[v * 2 + 1] = py + y0 + j * g; }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!keep(i, j)) continue;
      const A = j * N + i, B = A + 1, C = A + N, D = C + 1;
      if ((i + j) & 1) tris.push(A, B, C, B, D, C); else tris.push(A, B, D, A, D, C);
    }
    const m = this.E.compactMesh(uv, tris);
    this.rest = m.uv; this.tris = m.tris; this.cur = new Float64Array(m.uv); this.g = g;
    this.arap = new this.D.Arap(this.rest, this.tris);
    // pins kept from before (another density): put back where they were on the picture
    const old = this.pins; this.pins = [];
    for (const p of old) { const f = this.D.findTriangle(this.rest, this.tris, p.rx, p.ry); if (f) this.pins.push({ ...p, t: f.t, b: f.b }); }
    if (this.pins.length) { this.arap.setPins(this.pins); this.arap.solve(this.cur, 60, this.alpha); }
    return true;
  }
  get alpha() { return this.D.MODES[this.opts.mode] ?? 0.35; }
  snapshot() { return { pins: this.pins.map(p => ({ ...p, b: p.b.slice() })), cur: new Float64Array(this.cur) }; }
  restore(s) { this.pins = s.pins; this.cur = s.cur; this.picked = new Set(); this.arap.setPins(this.pins); }
  mesh() { return { uv: this.rest, xy: this.cur, tris: this.tris }; }
  pinAt(p) { let k = -1, best = Infinity; this.pins.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < best && this.near(p, q.x, q.y, 9)) { best = d; k = i; } }); return k; }
  down(p) {
    if (!this.D || this.applying) return;
    if (!this.ses?.active) { this.begin(); return; }
    const k = this.pinAt(p);
    if (k >= 0 && p.alt) { this.remember(); this.removePins([k]); return; }
    if (k >= 0) {
      if (p.shift) { if (this.picked.has(k)) { this.picked.delete(k); this.paint.view.redrawOverlay(); return; } this.picked.add(k); }
      else if (!this.picked.has(k)) this.picked = new Set([k]);
      this.remember(); this.drag = { last: p }; return;
    }
    const f = this.D.findTriangle(this.cur, this.tris, p.x, p.y);
    if (!f) { this.picked = new Set(); this.paint.view.redrawOverlay(); return; }
    this.remember();
    const v = [this.tris[f.t * 3], this.tris[f.t * 3 + 1], this.tris[f.t * 3 + 2]];
    let rx = 0, ry = 0; v.forEach((q, i) => { rx += f.b[i] * this.rest[q * 2]; ry += f.b[i] * this.rest[q * 2 + 1]; });
    this.pins.push({ t: f.t, b: f.b, x: p.x, y: p.y, rx, ry });
    this.picked = new Set([this.pins.length - 1]);
    this.arap.setPins(this.pins);
    this.drag = { last: p, fresh: true };
    this.paint.view.redrawOverlay();
  }
  move(p) {
    const d = this.drag; if (!d) return;
    const dx = p.x - d.last.x, dy = p.y - d.last.y; d.last = p;
    for (const k of this.picked) { this.pins[k].x += dx; this.pins[k].y += dy; }
    this.arap.pins = this.pins; this.arap.solve(this.cur, 4, this.alpha);
    this.update(true);
  }
  up() { if (!this.drag) return; this.drag = null; this.arap.pins = this.pins; this.arap.solve(this.cur, 24, this.alpha); this.update(); }
  cancelDrag() { if (this.drag) { this.drag = null; this.cancel(); } }
  removePins(list) {
    const drop = new Set(list); this.pins = this.pins.filter((_, i) => !drop.has(i)); this.picked = new Set();
    this.arap.setPins(this.pins);
    if (this.pins.length) this.arap.solve(this.cur, 24, this.alpha);
    this.update();
  }
  hover(p) { if (!this.D || !this.ses?.active) return; const k = this.pinAt(p); this.paint.setCursor?.(k >= 0 ? (p.alt ? 'not-allowed' : 'move') : this.D.findTriangle(this.cur, this.tris, p.x, p.y) ? 'crosshair' : null); }
  key(e) {
    if (this.ses?.active && (e.key === 'Delete' || e.key === 'Backspace') && this.picked.size) { this.remember(); this.removePins([...this.picked]); return true; }
    return super.key(e);
  }
  after() { this.paint.setCursor?.(null); this.pins = []; }
  dropped() { this.paint.setCursor?.(null); this.pins = []; }
  // Mode, Density and Expansion changed
  rebuild(what) {
    if (!this.ses?.active) return;
    this.remember();
    if (what === 'mode') { if (this.pins.length) this.arap.solve(this.cur, 40, this.alpha); }
    else this.build();
    this.update();
  }
  overlay(o, v) {
    if (!this.ses?.active || !this.cur) return;
    if (this.opts.showMesh) {
      const t = this.tris, c = this.cur; o.beginPath();
      for (let i = 0; i < t.length; i += 3) { const a = t[i] * 2, b = t[i + 1] * 2, d = t[i + 2] * 2; o.moveTo(v.sx(c[a]), v.sy(c[a + 1])); o.lineTo(v.sx(c[b]), v.sy(c[b + 1])); o.lineTo(v.sx(c[d]), v.sy(c[d + 1])); o.closePath(); }
      o.lineWidth = v.dpr; o.strokeStyle = 'rgba(40,40,40,.35)'; o.stroke();
    }
    this.pins.forEach((p, i) => { dot(o, v, p.x, p.y, { fill: '#ffd400', stroke: '#000', r: 5 }); if (this.picked.has(i)) dot(o, v, p.x, p.y, { fill: '#000', stroke: '#000', r: 2 }); });
  }
}

export default {
  id: 'transform.puppet',
  name: 'Puppet warp',
  setup(paint) {
    paint.addTool({
      id: 'puppet', name: 'Puppet warp', icon: '📌', group: 'move',
      create: p => new PuppetTool(p),
      options: ui => [
        ui.choice({ label: 'Mode', key: 'mode', default: 'normal', choices: [['rigid', 'Rigid'], ['normal', 'Normal'], ['distort', 'Distort']], onChange: () => current?.rebuild('mode') }),
        ui.choice({ label: 'Density', key: 'density', default: 'normal', choices: [['fewer', 'Fewer points'], ['normal', 'Normal'], ['more', 'More points']], onChange: () => current?.rebuild('mesh') }),
        ui.number({ label: 'Expansion', key: 'expansion', default: 2, min: 0, max: 50, unit: 'px', onChange: () => current?.rebuild('mesh') }),
        ui.check({ label: 'Show mesh', key: 'showMesh', default: true }),
        qualityChoice(ui),
        ui.button({ label: 'Remove all pins', run: () => { const t = current; if (t?.ses?.active && t.pins.length) { t.remember(); t.removePins(t.pins.map((_, i) => i)); t.cur = new Float64Array(t.rest); t.update(); } } }),
        ...applyButtons(ui, () => current),
      ],
    });
    paint.addMenuItem({ menu: 'Edit/Transform', label: 'Puppet warp', after: 'Warp', run: p => { if (p.tool === 'puppet' && current && !current.ses?.active) current.begin(); else p.setTool('puppet'); } });
  },
};
