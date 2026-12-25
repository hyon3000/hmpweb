// Paint: Cage (Edit > Transform > Cage, like GIMP's Cage transform). Click points around the part to change and close the
// cage (click the first point, or Enter); then drag the cage's points and the inside follows smoothly (mean value
// coordinates). Shift+click picks several points, a box drag picks the points inside it. "Fill the original place" puts
// colour 2 where the part was (otherwise the original stays under it, as in GIMP). Enter applies, Esc cancels, Ctrl+Z steps back.
import { MeshTool, applyButtons, qualityChoice, square, polyline, BLUE } from './mesh-tool.mjs?v=9492d2d7';

let current = null, deform = null;
const loadDeform = () => (deform ||= import('./deform.mjs?v=46c60227'));

class CageTool extends MeshTool {
  constructor(paint) { super(paint, 'Cage'); this.D = null; this.reset(); }
  reset() { this.src = []; this.dst = []; this.closed = false; this.picked = new Set(); this.tables = new Map(); this.band = null; this.hoverPt = null; }
  get mode() { return this.paint.settings.get('mode', 'deform'); }
  get fill() { return !!this.paint.settings.get('fill', false); }
  busy() { return this.src.length > 0; }
  async activate() {
    current = this;
    await this.ready(); this.D = await loadDeform();
    if (current !== this || this.paint.tool !== 'cage') return;
    this.paint.toast('Cage: click points around the part to change, then click the first point (or press Enter) to close the cage.');
  }
  // the cage closes: the inside is lifted and the session starts
  lift() {
    const D = this.D, poly = Float64Array.from(this.src), n = poly.length / 2;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, poly[i * 2]); x1 = Math.max(x1, poly[i * 2]); y0 = Math.min(y0, poly[i * 2 + 1]); y1 = Math.max(y1, poly[i * 2 + 1]); }
    const rect = { x: Math.floor(x0) - 1, y: Math.floor(y0) - 1, w: Math.ceil(x1) - Math.floor(x0) + 2, h: Math.ceil(y1) - Math.floor(y0) + 2 };
    const keep = { src: this.src.slice(), dst: this.dst.slice(), closed: true, picked: this.picked }, steps = this.steps;
    if (!this.open({ region: { rect, mask: D.polygonMask(poly, rect) }, hole: this.fill ? 'colour' : 'keep' })) { this.reset(); return false; }
    Object.assign(this, keep); this.steps = steps; this.tables = new Map(); this.region = rect;
    this.update();
    return true;
  }
  // the first point clicked again (or Enter): the cage is closed and its inside lifted
  closeCage() {
    this.remember(); this.closed = true;
    if (!this.lift()) return;
    this.paint.settings.set('mode', 'deform'); syncOptions();
    this.paint.toast('Now drag the cage\'s points (Shift+click picks several); the inside follows. Enter applies.');
  }
  snapshot() { return { src: this.src.slice(), dst: this.dst.slice(), closed: this.closed }; }
  restore(s) {
    const reopen = s.closed !== this.closed || s.src.some((v, i) => v !== this.src[i]);
    Object.assign(this, { src: s.src, dst: s.dst, closed: s.closed }); this.picked = new Set();
    if (!s.closed) { const steps = this.steps; this.ses?.end(); this.ses = null; this.editing = this.src.length > 0; this.steps = steps; }
    else if (reopen) this.lift();
  }
  update(fast) { if (this.closed) super.update(fast); else this.paint.view.redrawOverlay(); }
  // the mesh: a grid over the cage's box, the cells in or near the cage; each vertex a fixed mix of the cage's corners
  mesh(full) {
    const D = this.D, r = this.region, side = Math.max(r.w, r.h), g = full ? Math.max(3, Math.min(12, side / 160)) : Math.max(6, side / 48);
    let t = this.tables.get(g);
    if (!t) {
      const poly = Float64Array.from(this.src), nx = Math.max(1, Math.ceil(r.w / g)), ny = Math.max(1, Math.ceil(r.h / g)), reach = g * 0.75 + 2;
      const grid = this.E.gridMesh(r.x, r.y, nx * g, ny * g, nx, ny, (i, j) => { const cx = r.x + (i + 0.5) * g, cy = r.y + (j + 0.5) * g; return D.insidePolygon(poly, cx, cy) || D.polygonDistance(poly, cx, cy) < reach; });
      const m = this.E.compactMesh(grid.uv, grid.tris);
      t = { uv: m.uv, tris: m.tris, table: D.mvcTable(poly, m.uv), n: m.uv.length / 2 };
      this.tables.set(g, t);
    }
    return { uv: t.uv, tris: t.tris, xy: D.applyTable(t.table, Float64Array.from(this.dst), t.n) };
  }
  pointAt(p) { let k = -1, best = Infinity; for (let i = 0; i < this.dst.length; i += 2) { const d = Math.hypot(this.dst[i] - p.x, this.dst[i + 1] - p.y); if (d < best && this.near(p, this.dst[i], this.dst[i + 1])) { best = d; k = i / 2; } } return k; }
  down(p) {
    if (!this.D || this.applying) return;
    const k = this.pointAt(p);
    if (!this.closed) {
      if (k === 0 && this.src.length >= 6) { this.closeCage(); return; }
      if (k >= 0) { this.remember(); this.drag = { what: 'adjust', k: [k], last: p }; return; }
      this.remember(); this.src.push(p.x, p.y); this.dst.push(p.x, p.y); this.editing = true; this.paint.view.redrawOverlay(); return;
    }
    if (k >= 0) {
      if (p.shift) { if (this.picked.has(k)) this.picked.delete(k); else this.picked.add(k); this.paint.view.redrawOverlay(); if (!this.picked.has(k)) return; }
      else if (!this.picked.has(k)) this.picked = new Set([k]);
      this.remember(); this.drag = { what: this.mode === 'create' ? 'adjust' : 'move', k: [...this.picked], last: p };
      return;
    }
    this.drag = { what: 'band', a: p, b: p, add: p.shift };
  }
  move(p) {
    const d = this.drag; if (!d) return;
    if (d.what === 'band') { d.b = p; this.paint.view.redrawOverlay(); return; }
    const dx = p.x - d.last.x, dy = p.y - d.last.y; d.last = p;
    for (const k of d.k) { this.dst[k * 2] += dx; this.dst[k * 2 + 1] += dy; if (d.what === 'adjust') { this.src[k * 2] += dx; this.src[k * 2 + 1] += dy; } }
    if (d.what === 'move') this.update(true); else this.paint.view.redrawOverlay();
  }
  up() {
    const d = this.drag; this.drag = null; if (!d) return;
    if (d.what === 'band') {
      const x0 = Math.min(d.a.x, d.b.x), x1 = Math.max(d.a.x, d.b.x), y0 = Math.min(d.a.y, d.b.y), y1 = Math.max(d.a.y, d.b.y);
      const s = d.add ? new Set(this.picked) : new Set();
      for (let i = 0; i < this.dst.length; i += 2) if (this.dst[i] >= x0 && this.dst[i] <= x1 && this.dst[i + 1] >= y0 && this.dst[i + 1] <= y1) s.add(i / 2);
      this.picked = s; this.paint.view.redrawOverlay(); return;
    }
    if (d.what === 'adjust' && this.closed) { this.lift(); return; } // a new cage: lift its inside again
    this.update();
  }
  cancelDrag() { if (this.drag) { this.drag = null; if (this.steps.length) this.cancel(); } }
  hover(p) { if (!this.D) return; const k = this.pointAt(p); this.hoverPt = p; this.paint.setCursor?.(k >= 0 ? (this.closed || k !== 0 ? 'move' : 'pointer') : this.closed ? null : 'crosshair'); this.paint.view.redrawOverlay(); }
  key(e) {
    if (!this.closed && e.key === 'Enter' && this.src.length >= 6) { this.closeCage(); return true; }
    if (!this.closed && (e.key === 'Backspace' || e.key === 'Delete') && this.src.length) { this.remember(); this.src.splice(-2); this.dst.splice(-2); this.editing = this.src.length > 0; this.paint.view.redrawOverlay(); return true; }
    if (this.closed && (e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) { this.picked = new Set(Array.from({ length: this.dst.length / 2 }, (_, i) => i)); this.paint.view.redrawOverlay(); return true; }
    return super.key(e);
  }
  close() { super.close(); this.reset(); }
  done() { super.done(); this.reset(); }
  dropped() { this.reset(); this.paint.setCursor?.(null); }
  // the cage while it is being placed has no session yet: Paint still asks before other commands
  commit() { if (!this.closed) { this.reset(); this.editing = false; this.paint.view.redrawOverlay(); return; } super.commit(); }
  overlay(o, v) {
    const n = this.dst.length / 2; if (!n) return;
    const pts = this.dst.slice();
    if (!this.closed && this.hoverPt && !this.drag) pts.push(this.hoverPt.x, this.hoverPt.y);
    polyline(o, v, pts, this.closed, this.closed ? null : [5, 4]);
    for (let i = 0; i < n; i++) square(o, v, this.dst[i * 2], this.dst[i * 2 + 1], this.picked.has(i) ? BLUE : i === 0 && !this.closed ? '#ffe08a' : '#fff');
    const d = this.drag;
    if (d?.what === 'band') { o.strokeStyle = BLUE; o.lineWidth = v.dpr; o.setLineDash([4 * v.dpr, 3 * v.dpr]); o.strokeRect(v.sx(Math.min(d.a.x, d.b.x)), v.sy(Math.min(d.a.y, d.b.y)), Math.abs(d.b.x - d.a.x) * v.zoom * v.dpr, Math.abs(d.b.y - d.a.y) * v.zoom * v.dpr); o.setLineDash([]); }
  }
}

function syncOptions() { current?.paint.refreshOptions?.(); }

export default {
  id: 'transform.cage',
  name: 'Cage',
  setup(paint) {
    paint.addTool({
      id: 'cage', name: 'Cage', icon: '⌬', group: 'move',
      create: p => new CageTool(p),
      options: ui => [
        ui.choice({ label: 'Mode', key: 'mode', default: 'deform', choices: [['create', 'Make or adjust the cage'], ['deform', 'Move the cage to bend the picture']] }),
        ui.check({ label: 'Fill the original place with colour 2', key: 'fill', onChange: () => { const t = current; if (t?.closed && t.ses?.active) t.lift(); } }),
        qualityChoice(ui), ...applyButtons(ui, () => current),
      ],
    });
    paint.addMenuItem({ menu: 'Edit/Transform', label: 'Cage', after: 'Puppet warp', run: p => p.setTool('cage') });
  },
};
