// Paint: the Direct selection tool (A) for editing paths at any time, like Photoshop's Direct Selection, Add / Delete /
// Convert Anchor Point tools and Path Selection (whole shapes), in one tool with modes for touch screens:
//  - click an anchor to select it (Shift adds), drag to move the selected anchors; drag a box to select several
//  - drag a curve handle; a smooth anchor keeps its handles in line, Alt moves one handle alone (a corner)
//  - drag a curved segment to bend it, a straight segment to move it; double-click a segment to add an anchor there,
//    double-click an anchor to switch it between corner and smooth
//  - Alt+click (or the Whole shape mode) selects a whole sub-path; Delete removes the selected anchors (the path keeps its
//    shape as well as it can) or, with no anchor selected, the whole path; arrow keys nudge (Shift: 10 pixels)
// Every change is one undo step (the path history of paint-layers.mjs).
import { subpathsOf, segmentCubic, isStraight, hitTest, insidePath, moveHandle, toggleSmooth, pullHandles, insertAnchor, deleteAnchor, dragCubic } from './path-model.mjs?v=3b02e9c6';

const MODES = [['move', 'Move points'], ['add', 'Add point'], ['delete', 'Delete point'], ['convert', 'Convert point'], ['shape', 'Whole shape']];
const OPS = [['add', 'Combine shapes'], ['subtract', 'Subtract front shape'], ['intersect', 'Intersect shape areas'], ['exclude', 'Exclude overlapping shapes']];
const key = (s, k) => s + ':' + k;
const parse = kk => kk.split(':').map(Number);
let syncOptions = null; // the options bar shows the operation of the selected shape

class DirectSelect {
  constructor(paint) { this.paint = paint; this.app = paint.app; this.sel = new Set(); this.drag = null; this.hover = null; }
  get path() { const p = this.app.currentPath; return p && this.app.paths.includes(p) ? p : null; }
  get mode() { return this.paint.settings.get('mode', 'move'); }
  reach(p) { return (p?.type === 'touch' ? 16 : 7) / this.paint.view.zoom; }
  redraw() { this.paint.view.redrawOverlay(); syncOptions?.(this); }
  // the selected anchors that still exist (undo can take some away)
  prune() { const subs = subpathsOf(this.path); for (const kk of [...this.sel]) { const [s, k] = parse(kk); if (!subs[s]?.points[k]) this.sel.delete(kk); } }
  shown() { // handles of the selected anchors and of their neighbours (Photoshop)
    const set = new Set(), subs = subpathsOf(this.path);
    for (const kk of this.sel) {
      const [s, k] = parse(kk), sp = subs[s]; if (!sp) continue;
      const n = sp.points.length; set.add(kk);
      if (k > 0 || sp.closed) set.add(key(s, (k - 1 + n) % n));
      if (k < n - 1 || sp.closed) set.add(key(s, (k + 1) % n));
    }
    return set;
  }
  selectSub(s, add) { if (!add) this.sel.clear(); subpathsOf(this.path)[s]?.points.forEach((_, k) => this.sel.add(key(s, k))); }
  // which sub-path is under p: one whose line is near, else one whose inside it is (the last drawn wins)
  subAt(path, p) {
    const h = hitTest(path, p, this.reach(p), new Set());
    if (h) return h.s;
    const subs = subpathsOf(path);
    for (let s = subs.length - 1; s >= 0; s--) if (subs[s].points.length > 2 && insidePath({ points: subs[s].points, closed: true }, p)) return s;
    return -1;
  }
  otherPathAt(p) {
    for (let i = this.app.paths.length - 1; i >= 0; i--) {
      const q = this.app.paths[i]; if (q === this.path) continue;
      if (hitTest(q, p, this.reach(p), new Set()) || insidePath(q, p)) return q;
    }
    return null;
  }
  pick(path) { this.sel.clear(); this.app.selectPath(path); }
  startDrag(kind, p, extra = {}) { this.drag = { kind, p0: { x: p.x, y: p.y }, moved: false, ...extra }; }

  down(p) {
    const app = this.app, mode = this.mode;
    this.prune();
    let path = this.path;
    if (!app.paths.length) { this.paint.toast('There are no paths yet. Draw one with the Pen tool (P), or make one from a selection (Select > Selection to path).'); return; }
    const hit = path ? hitTest(path, p, this.reach(p), mode === 'move' || mode === 'convert' ? this.shown() : new Set()) : null;
    if (!hit) {
      const other = this.otherPathAt(p);
      if (other) { this.pick(other); path = other; if (mode === 'shape' || p.alt) { const s = this.subAt(path, p); if (s >= 0) { this.selectSub(s, false); this.startDrag('anchors', p, { orig: this.origOf() }); } } this.redraw(); return; }
      if (path && (mode === 'shape' || p.alt)) { const s = this.subAt(path, p); if (s >= 0) { this.selectSub(s, p.shift); this.startDrag('anchors', p, { orig: this.origOf() }); this.redraw(); return; } }
      this.startDrag('box', p, { x1: p.x, y1: p.y, add: p.shift });
      return;
    }
    const subs = subpathsOf(path), sp = subs[hit.s];
    if (mode === 'shape' || (p.alt && hit.type !== 'handle')) { // a whole sub-path
      if (!(p.shift && this.sel.has(key(hit.s, 0)))) this.selectSub(hit.s, p.shift);
      this.startDrag('anchors', p, { orig: this.origOf() }); this.redraw(); return;
    }
    if (mode === 'add') {
      if (hit.type !== 'segment') { this.paint.toast('Click on the line of the path to add an anchor point there.'); return; }
      const step = this.paint.pathStep('Add anchor point'); // (one undo step with the drag that follows)
      const k = insertAnchor(sp, hit.k, hit.t);
      this.sel.clear(); this.sel.add(key(hit.s, k));
      this.startDrag('anchors', p, { orig: this.origOf(), open: true, step, moved: true });
      this.redraw(); return;
    }
    if (mode === 'delete') {
      if (hit.type !== 'anchor') { this.paint.toast('Click on an anchor point (a small square) to delete it.'); return; }
      this.sel.clear(); this.sel.add(key(hit.s, hit.k)); this.deleteSelected(); return;
    }
    if (mode === 'convert') {
      if (hit.type === 'anchor') { this.sel.clear(); this.sel.add(key(hit.s, hit.k)); this.startDrag('pull', p, { s: hit.s, k: hit.k }); this.redraw(); return; }
      if (hit.type === 'handle') { this.startDrag('handle', p, { s: hit.s, k: hit.k, which: hit.which, free: true }); return; }
      this.paint.toast('Click an anchor point to switch it between corner and smooth, or drag from it to pull out curve handles.'); return;
    }
    // move points
    if (hit.type === 'handle') { this.startDrag('handle', p, { s: hit.s, k: hit.k, which: hit.which, free: !!p.alt }); return; }
    if (hit.type === 'anchor') {
      const kk = key(hit.s, hit.k);
      if (p.shift) { if (this.sel.has(kk)) { this.sel.delete(kk); this.redraw(); return; } this.sel.add(kk); }
      else if (!this.sel.has(kk)) { this.sel.clear(); this.sel.add(kk); }
      this.startDrag('anchors', p, { orig: this.origOf() }); this.redraw(); return;
    }
    // a segment: a straight one moves with its two anchors, a curved one bends
    const a = sp.points[hit.k], j = (hit.k + 1) % sp.points.length, b = sp.points[j], P = segmentCubic(a, b);
    if (isStraight(P)) { if (!p.shift) this.sel.clear(); this.sel.add(key(hit.s, hit.k)); this.sel.add(key(hit.s, j)); this.startDrag('anchors', p, { orig: this.origOf() }); }
    else { this.sel.clear(); this.startDrag('bend', p, { s: hit.s, k: hit.k, j, t: hit.t, P }); }
    this.redraw();
  }
  origOf() { const subs = subpathsOf(this.path), o = new Map(); for (const kk of this.sel) { const [s, k] = parse(kk), q = subs[s]?.points[k]; if (q) o.set(kk, [q.x, q.y]); } return o; }
  move(p) {
    const d = this.drag, app = this.app; if (!d) return;
    if (d.kind === 'box') { d.x1 = p.x; d.y1 = p.y; this.paint.view.redrawOverlay(); return; }
    const path = this.path; if (!path) return;
    let dx = p.x - d.p0.x, dy = p.y - d.p0.y;
    if (!d.moved) { if (Math.hypot(dx, dy) * this.paint.view.zoom < 3) return; d.moved = true; }
    if (!d.open) { d.open = true; d.step = this.paint.pathStep({ anchors: 'Move anchor points', handle: 'Move curve handle', bend: 'Bend segment', pull: 'Convert anchor point' }[d.kind]); }
    const subs = subpathsOf(path);
    if (d.kind === 'anchors') {
      if (p.shift && this.mode !== 'shape') { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4, l = Math.hypot(dx, dy) * Math.cos(Math.atan2(dy, dx) - a); dx = Math.cos(a) * l; dy = Math.sin(a) * l; }
      for (const [kk, [x, y]] of d.orig) { const [s, k] = parse(kk), q = subs[s]?.points[k]; if (q) { q.x = x + dx; q.y = y + dy; } }
    } else if (d.kind === 'handle') {
      const q = subs[d.s]?.points[d.k]; if (q) moveHandle(q, d.which, p.x - q.x, p.y - q.y, d.free || !!p.alt);
    } else if (d.kind === 'bend') {
      const sp = subs[d.s], a = sp?.points[d.k], b = sp?.points[d.j]; if (!a || !b) return;
      const [P1, P2] = dragCubic(d.P, d.t, dx, dy);
      moveHandle(a, 'out', P1[0] - a.x, P1[1] - a.y, !!p.alt); moveHandle(b, 'in', P2[0] - b.x, P2[1] - b.y, !!p.alt);
    } else if (d.kind === 'pull') {
      const q = subs[d.s]?.points[d.k]; if (q) pullHandles(q, p.x - q.x, p.y - q.y);
    }
    this.paint.view.redrawOverlay();
  }
  up(p) {
    const d = this.drag, app = this.app; this.drag = null; if (!d) return;
    if (d.kind === 'box') {
      const x0 = Math.min(d.p0.x, d.x1), x1 = Math.max(d.p0.x, d.x1), y0 = Math.min(d.p0.y, d.y1), y1 = Math.max(d.p0.y, d.y1);
      const tiny = (x1 - x0) * this.paint.view.zoom < 3 && (y1 - y0) * this.paint.view.zoom < 3, inBox = q => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
      if (tiny) { if (this.sel.size) this.sel.clear(); else if (!d.add) app.selectPath(null); this.redraw(); return; } // a click on nothing: deselect
      let path = this.path;
      const hits = q => { const out = []; subpathsOf(q).forEach((sp, s) => sp.points.forEach((a, k) => { if (inBox(a)) out.push(key(s, k)); })); return out; };
      let got = path ? hits(path) : [];
      if (!got.length) { const other = app.paths.find(q => q !== path && hits(q).length); if (other) { this.pick(other); path = other; got = hits(other); } }
      if (!d.add) this.sel.clear();
      for (const kk of got) this.sel.add(kk);
      this.redraw(); return;
    }
    if (d.kind === 'pull' && !d.moved) { // a click with Convert point: corner <-> smooth
      const sp = subpathsOf(this.path)[d.s];
      if (sp) this.paint.pathStep('Convert anchor point', () => toggleSmooth(sp, d.k));
      this.redraw(); return;
    }
    if (d.open) d.step.end();
    this.redraw();
  }
  cancelDrag() { const d = this.drag; this.drag = null; if (d?.open) d.step.cancel(); this.redraw(); }
  dblclick(p) {
    const path = this.path; if (!path || this.mode !== 'move') return;
    const hit = hitTest(path, p, this.reach(p), new Set());
    if (!hit) return;
    const sp = subpathsOf(path)[hit.s];
    if (hit.type === 'anchor') { this.paint.pathStep('Convert anchor point', () => toggleSmooth(sp, hit.k)); this.sel.clear(); this.sel.add(key(hit.s, hit.k)); }
    else if (hit.type === 'segment') { let k = 0; this.paint.pathStep('Add anchor point', () => { k = insertAnchor(sp, hit.k, hit.t); }); this.sel.clear(); this.sel.add(key(hit.s, k)); }
    this.redraw();
  }
  hover(p) {
    const path = this.path, h = path ? hitTest(path, p, this.reach(p), this.shown()) : null;
    const was = this.hover; this.hover = h;
    this.paint.setCursor(!h ? null : h.type === 'segment' ? (this.mode === 'add' ? 'copy' : 'pointer') : h.type === 'anchor' && this.mode === 'delete' ? 'not-allowed' : 'move');
    if ((was?.type || '') + (was?.s ?? '') + (was?.k ?? '') !== (h?.type || '') + (h?.s ?? '') + (h?.k ?? '')) this.paint.view.redrawOverlay();
  }
  // Deletes the selected anchors; a sub-path left with fewer than two goes, and a path with nothing left goes too
  deleteSelected() {
    const app = this.app, path = this.path; if (!path) return;
    const byS = new Map();
    for (const kk of this.sel) { const [s, k] = parse(kk); if (!byS.has(s)) byS.set(s, []); byS.get(s).push(k); }
    if (!byS.size) return;
    this.paint.pathStep(this.sel.size > 1 ? 'Delete anchor points' : 'Delete anchor point', () => {
      const subs = subpathsOf(path), keep = [];
      subs.forEach((sp, s) => {
        const ks = (byS.get(s) || []).sort((a, b) => b - a);
        let alive = true;
        if (sp.points.length - ks.length < 2) alive = false; // fewer than two anchors left: the whole sub-path goes
        else for (const k of ks) if (!deleteAnchor(sp, k)) { alive = false; break; }
        if (alive && sp.points.length >= 2) keep.push(sp);
      });
      if (!keep.length) { app.paths.splice(app.paths.indexOf(path), 1); app.currentPath = null; return; }
      const [first, ...rest] = keep;
      if (first !== path) { path.points = first.points; path.closed = first.closed; if (first.op && first.op !== 'add') path.op = first.op; else delete path.op; }
      if (rest.length) path.subs = rest; else delete path.subs;
    });
    this.sel.clear(); this.redraw();
  }
  key(e) {
    const app = this.app, path = this.path; this.prune();
    if (!path) return false;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey) {
      if (this.sel.size) this.deleteSelected();
      else { app.deletePath(path); this.paint.toast(`Deleted "${path.name}". Undo (Ctrl+Z) brings it back.`); }
      return true;
    }
    const step = e.shiftKey ? 10 : 1, mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (mv && this.sel.size) {
      const subs = subpathsOf(path);
      this.paint.pathStep('Nudge anchor points', () => { for (const kk of this.sel) { const [s, k] = parse(kk), q = subs[s]?.points[k]; if (q) { q.x += mv[0]; q.y += mv[1]; } } });
      this.redraw(); return true;
    }
    if (e.key === 'Escape') { if (this.sel.size) this.sel.clear(); else app.selectPath(null); this.redraw(); return true; }
    return false;
  }
  activate() {
    const app = this.app;
    if (!app.currentPath && app.paths.length === 1) app.selectPath(app.paths[0]);
    if (!app.paths.length) this.paint.toast('Draw a path with the Pen tool (P) first, or make one from a selection; then edit it here.');
    this.unlisten = this.paint.on('history', () => { this.prune(); syncOptions?.(this); });
  }
  deactivate() { this.unlisten?.(); this.drag = null; this.paint.setCursor(null); }
  overlay(o, v) {
    const app = this.app, path = this.path;
    this.prune();
    this.paint.drawPaths(o, { current: path, handles: this.shown(), selected: this.sel });
    const h = this.hover;
    if (path && h?.type === 'segment' && !this.drag) { // the segment under the pointer
      const sp = subpathsOf(path)[h.s], a = sp?.points[h.k], b = sp?.points[(h.k + 1) % (sp?.points.length || 1)];
      if (a && b) { const P = segmentCubic(a, b); o.save(); o.setTransform(...v.viewMatrix()); o.lineWidth = 3 / v.zoom; o.strokeStyle = 'rgba(26,115,232,0.55)'; o.beginPath(); o.moveTo(...P[0]); o.bezierCurveTo(...P[1], ...P[2], ...P[3]); o.stroke(); o.restore(); }
    }
    const d = this.drag;
    if (d?.kind === 'box') {
      const X0 = v.sx(Math.min(d.p0.x, d.x1)), Y0 = v.sy(Math.min(d.p0.y, d.y1)), X1 = v.sx(Math.max(d.p0.x, d.x1)), Y1 = v.sy(Math.max(d.p0.y, d.y1));
      o.save(); o.fillStyle = 'rgba(26,115,232,0.08)'; o.strokeStyle = '#1a73e8'; o.lineWidth = v.dpr; o.setLineDash([4 * v.dpr, 3 * v.dpr]);
      o.fillRect(X0, Y0, X1 - X0, Y1 - Y0); o.strokeRect(X0, Y0, X1 - X0, Y1 - Y0); o.restore();
    }
  }
}
// The operation of the sub-paths that have selected anchors ('' when none or mixed)
function selectedOp(tool) {
  const path = tool?.path; if (!path || !tool.sel.size) return '';
  const subs = subpathsOf(path), ops = new Set([...tool.sel].map(kk => subs[parse(kk)[0]]?.op || 'add'));
  return ops.size === 1 ? [...ops][0] : '';
}
function setSelectedOp(paint, tool, op) {
  const path = tool?.path, app = paint.app;
  if (!path || !tool.sel.size) { paint.toast('Select a shape first: Alt+click it, or pick the Whole shape mode and click it.'); return false; }
  const subs = subpathsOf(path), ss = new Set([...tool.sel].map(kk => parse(kk)[0]));
  paint.pathStep('Shape operation', () => { for (const s of ss) { const sp = subs[s]; if (!sp) continue; if (op === 'add') delete sp.op; else sp.op = op; } });
  tool.redraw(); return true;
}

export default {
  id: 'paths.direct-select',
  name: 'Direct selection (edit paths)',
  setup(paint) {
    let current = null;
    paint.addTool({
      id: 'direct-select', name: 'Direct selection', icon: '↖', key: 'A', after: 'pen', cursor: 'default',
      create: p => (current = new DirectSelect(p)),
      options: (ui, p) => {
        const h = ui.h, opSel = h('select', { 'aria-label': 'Shape operation', title: 'How the selected shape mixes with the shapes before it in the path' }, h('option', { value: '', textContent: '(select a shape)', disabled: true }), OPS.map(([v, n]) => h('option', { value: v, textContent: n })));
        const sync = t => { if (t) current = t; opSel.value = selectedOp(current); };
        opSel.addEventListener('change', () => { if (!setSelectedOp(p, current, opSel.value)) sync(); });
        syncOptions = sync;
        queueMicrotask(() => sync());
        const merge = p.commands().some(c => c.id === 'paths.merge') ? ui.button({ label: 'Merge shapes', title: 'Work out the shapes of the path into one outline', run: q => q.runCommand('paths.merge') }) : null;
        return [ui.choice({ label: 'Mode', key: 'mode', default: 'move', choices: MODES, onChange: () => { current?.sel.clear(); p.view.redrawOverlay(); } }), h('label', { class: 'pt-opt pt-field' }, h('span', { class: 'pt-label', textContent: 'Shape' }), opSel), merge];
      },
    });
  },
};
export { DirectSelect };
