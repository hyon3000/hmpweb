// Paint: the plumbing Warp, Cage and Puppet warp share as tools: a session that is open while the person edits (Paint
// then asks the tool to finish before any other command), Enter / Apply puts the result down (one undo step, full size in
// a worker), Esc / Cancel drops it, Ctrl+Z inside steps back one edit, choosing another tool applies. Also the handle
// drawing. The engine modules load the first time one of these tools is used.
export const HANDLE = 5; // handle half size, CSS px (as Paint's own handles)
export const BLUE = '#1a73e8';

let engine = null;
export const loadEngine = () => (engine ||= Promise.all([import('./mesh-session.mjs?v=4b796d60'), import('./mesh.mjs?v=25150d24')]).then(([s, m]) => ({ ...s, ...m })));

export class MeshTool {
  constructor(paint, name) { this.paint = paint; this.name = name; this.editing = false; this.steps = []; this.ses = null; this.E = null; this.applying = false; }
  get quality() { return this.paint.settings.get('quality', 'bicubic'); }
  async ready() { if (!this.E) this.E = await loadEngine(); return this.E; }
  // opens a session (lifts the part); false with a note when there is nothing to change
  open(opts) {
    this.close();
    const ses = new this.E.MeshSession(this.paint, this.name);
    if (!ses.start(opts)) return false;
    this.ses = ses; this.steps = []; this.editing = true;
    return true;
  }
  close() { this.ses?.end(); this.ses = null; this.editing = false; this.steps = []; this.drag = null; this.paint.view.redrawOverlay?.(); }
  // one edit the person can step back from (the state is the tool's own snapshot)
  remember() { this.steps.push(this.snapshot()); if (this.steps.length > 200) this.steps.shift(); }
  // Paint: finish now (another command, another tool)
  commit() {
    if (!this.ses?.active || this.applying) return;
    const mesh = this.mesh(true); this.editing = false;
    this.ses.applyNow(mesh, this.quality);
    this.done();
  }
  // Enter / Apply: full size in the worker, with progress and Cancel (the edit stays open when cancelled)
  async apply() {
    if (!this.ses?.active || this.applying) return;
    this.applying = true; this.editing = false;
    try {
      const ok = await this.ses.apply(this.mesh(true), this.quality);
      if (ok) this.done(); else this.editing = !!this.ses?.active;
    } catch (e) { this.editing = !!this.ses?.active; this.paint.fail(e, this.name + ' could not be applied.'); }
    finally { this.applying = false; this.paint.view.redrawOverlay(); }
  }
  // Undo inside the edit: one step back; with nothing left, the edit is dropped
  cancel() {
    if (this.steps.length) { this.restore(this.steps.pop()); this.update(); return; }
    this.close(); this.dropped?.();
  }
  done() { this.ses = null; this.steps = []; this.editing = false; this.drag = null; this.after?.(); this.paint.view.redrawOverlay(); }
  deactivate() { if (this.editing) this.commit(); else this.close(); }
  key(e) {
    if (e.key === 'Enter') { if (this.ses?.active) { this.apply(); return true; } return false; }
    // R (held to turn the view with a drag) must not pick another tool and end the edit
    if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey && (this.ses?.active || this.busy?.())) return true;
    if (e.key === 'Escape') { if (this.ses?.active || this.busy?.()) { this.close(); this.dropped?.(); this.paint.toast(this.name + ' was cancelled; the picture is unchanged.'); return true; } return false; }
    return false;
  }
  // the live picture for the current shape (fast while dragging)
  update(fast = false) { if (this.ses?.active) this.ses.showMesh(this.mesh(false), { fast }); this.paint.view.redrawOverlay(); }
  // distance in CSS pixels between a picture point and (x, y)
  near(p, x, y, r = HANDLE + 4) { const z = this.paint.view.zoom; return Math.hypot(p.x - x, p.y - y) * z <= r; }
}

// The buttons every one of these tools has in the options bar.
// Apply and Cancel stay at the right end of the options bar, always visible (like the Transform bar's)
export function applyButtons(ui, tool) {
  const cancel = ui.button({ label: '✖ Cancel', title: 'Drop the change (Esc)', run: () => { const t = tool(); if (t?.ses?.active || t?.busy?.()) { t.close(); t.dropped?.(); } } });
  cancel.classList.add('pt-pin');
  return [ui.button({ label: '✔ Apply', primary: true, title: 'Put the change into the picture (Enter)', run: () => tool()?.apply() }), cancel];
}
export const qualityChoice = ui => ui.choice({ label: 'Quality', key: 'quality', default: 'bicubic', choices: [['bicubic', 'Smooth (bicubic)'], ['bilinear', 'Fast (bilinear)']] });

// Handles in device pixels on the overlay (view: Paint's view; x, y picture pixels)
export function square(o, v, x, y, fill = '#fff') { const r = HANDLE * v.dpr, X = v.sx(x), Y = v.sy(y); o.fillStyle = fill; o.strokeStyle = BLUE; o.lineWidth = v.dpr; o.beginPath(); o.rect(X - r, Y - r, 2 * r, 2 * r); o.fill(); o.stroke(); }
export function dot(o, v, x, y, { fill = '#fff', stroke = BLUE, r = HANDLE - 1, ring = false } = {}) { const R = r * v.dpr, X = v.sx(x), Y = v.sy(y); o.beginPath(); o.arc(X, Y, R, 0, Math.PI * 2); o.fillStyle = fill; o.fill(); o.strokeStyle = stroke; o.lineWidth = v.dpr * (ring ? 2 : 1); o.stroke(); }
// a line through picture points (x0, y0, x1, y1, ...), white under blue so it shows on any picture
export function polyline(o, v, pts, close = false, dash = null) {
  if (pts.length < 4) return;
  o.beginPath(); o.moveTo(v.sx(pts[0]), v.sy(pts[1])); for (let i = 2; i < pts.length; i += 2) o.lineTo(v.sx(pts[i]), v.sy(pts[i + 1])); if (close) o.closePath();
  o.lineWidth = 3 * v.dpr; o.strokeStyle = 'rgba(255,255,255,.7)'; o.setLineDash([]); o.stroke();
  o.lineWidth = v.dpr; o.strokeStyle = BLUE; if (dash) o.setLineDash(dash.map(d => d * v.dpr)); o.stroke(); o.setLineDash([]);
}
