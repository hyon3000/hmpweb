// Paint feature: the Patch tool (Photoshop's healing group). Draw around the area to repair (or use any selection), then
// drag the selection: with Patch: Source, drag it onto a good area and that area's texture replaces the selected part;
// with Destination, drag it to copy the selected part there. The copied pixels keep their detail while their colour and
// brightness bend to meet the picture around them (seamless cloning, poisson.mjs), so no edge shows. Diffusion (1-7)
// widens the soft edge that mixes the patch in. The drag previews on the picture; the patch is one undo step.
import { polygonMask, featherMask, maskBounds } from '../../paint-mask.mjs?v=0';
import { seamlessClone } from './poisson.mjs?v=0';
import { retouchPreview, wrapHint } from './preview.mjs?v=0';

const WORKER = new URL('./inpaint-worker.mjs?v=0', import.meta.url);
const NOT_LAYER = 'This tool works on picture layers. Switch off quick mask or mask painting first.';
const LIVE_PIXELS = 60000;   // bigger areas preview as a plain copy while dragging (the blend comes on release)
const WORKER_PIXELS = 250000; // bigger areas blend in the worker, with progress and Cancel
export const DIFFUSION = [0, 0, 1, 2, 3, 4, 6, 8]; // diffusion 1..7 -> soft edge width in pixels

// The patch of rectangle r: dst and src are RGBA pictures of r (the place being patched and the pixels copied in), region the
// selection there (0..255). Seamless cloning, then a soft edge of `soft` pixels.
export function patchPixels(dst, src, region, w, h, { soft = 0, aborted = null } = {}) {
  let reg = region;
  if (soft > 0) { const f = featherMask({ width: w, height: h, data: region }, 2 * soft).data; reg = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) reg[p] = Math.max(region[p], f[p]); }
  return { width: w, height: h, data: seamlessClone(dst.data, src.data, reg, w, h, { aborted }) };
}
// The selection's outline as line pieces [x0, y0, x1, y1] (document pixels), for drawing it while it is dragged.
export function outline(sel, b) {
  const W = sel.width, on = (x, y) => x >= 0 && y >= 0 && x < W && y < sel.height && sel.data[y * W + x] >= 128, segs = [];
  for (let y = b.y; y <= b.y + b.h; y++) { let start = -1; for (let x = b.x; x <= b.x + b.w; x++) { const edge = x < b.x + b.w && on(x, y) !== on(x, y - 1); if (edge && start < 0) start = x; if (!edge && start >= 0) { segs.push([start, y, x, y]); start = -1; } } }
  for (let x = b.x; x <= b.x + b.w; x++) { let start = -1; for (let y = b.y; y <= b.y + b.h; y++) { const edge = y < b.y + b.h && on(x, y) !== on(x - 1, y); if (edge && start < 0) start = y; if (!edge && start >= 0) { segs.push([x, start, x, y]); start = -1; } } }
  return segs;
}
const options = paint => ({ mode: paint.settings.get('mode', 'source') === 'destination' ? 'destination' : 'source', diffusion: Math.max(1, Math.min(7, Math.round(+paint.settings.get('diffusion', 5)) || 5)) });

class PatchTool {
  wantsAll = true;
  constructor(paint) { this.paint = paint; this.lasso = null; this.drag = null; this.frame = 0; }
  activate() { this.paint.toast('Patch: draw around the area to repair, then drag it onto a good area.'); }
  deactivate() { this.cancelDrag(); this.paint.toast(''); } // the hint is about this tool only
  inside(p) { const s = this.paint.selection, x = Math.floor(p.x), y = Math.floor(p.y); return !!s && x >= 0 && y >= 0 && x < s.width && y < s.height && s.data[y * s.width + x] >= 128; }
  down(p) {
    const paint = this.paint;
    this.cancelDrag();
    if (this.inside(p) && !p.shift && !p.alt) {
      const t = paint.target(); if (!t) return;
      if (t.kind !== 'layer') { paint.toast(NOT_LAYER); return; }
      const sel = paint.selection, b = maskBounds(sel, 1); if (!b) return;
      // the soft edge (featherMask: three box blurs of radius `soft`) reaches 3 × soft pixels out; 2 more stay unchanged
      const o = options(paint), soft = DIFFUSION[o.diffusion], pad = 3 * soft + 2, D = paint.doc;
      const r = { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad) }; r.w = Math.min(D.width, b.x + b.w + pad) - r.x; r.h = Math.min(D.height, b.y + b.h + pad) - r.y;
      const region = paint.selectionIn(r); let count = 0; for (const v of region) if (v) count++;
      this.drag = { layer: t.target, start: { x: p.x, y: p.y }, dx: 0, dy: 0, b, r, region, count, o, soft, segs: outline(sel, b), pv: null };
      return;
    }
    this.lasso = { pts: [[p.x, p.y]], op: p.shift ? 'add' : p.alt ? 'subtract' : 'new' };
    paint.view.redrawOverlay();
  }
  move(p) {
    if (this.lasso) { const L = this.lasso.pts, q = L.at(-1); if (Math.hypot(p.x - q[0], p.y - q[1]) >= 0.75) L.push([p.x, p.y]); this.paint.view.redrawOverlay(); return; }
    const d = this.drag; if (!d) return;
    [d.dx, d.dy] = this.offset(p);
    if (!this.frame) this.frame = (globalThis.requestAnimationFrame || setTimeout)(() => { this.frame = 0; this.preview(); });
    this.paint.view.redrawOverlay();
  }
  // The drag offset; with Source the area copied from (and the edge around it) stays inside the picture.
  offset(p) {
    const d = this.drag, D = this.paint.doc, r = d.r;
    let dx = Math.round(p.x - d.start.x), dy = Math.round(p.y - d.start.y);
    if (d.o.mode === 'source') { dx = Math.max(-r.x, Math.min(D.width - r.x - r.w, dx)); dy = Math.max(-r.y, Math.min(D.height - r.y - r.h, dy)); }
    return [dx, dy];
  }
  // Where the patch goes and where its pixels come from, for the current offset.
  places() {
    const d = this.drag, D = this.paint.doc, r = d.r;
    if (d.o.mode === 'source') return { to: r, from: { x: r.x + d.dx, y: r.y + d.dy, w: r.w, h: r.h }, region: d.region };
    // destination: the selected pixels go to the moved place (the part inside the picture)
    const to = { x: Math.max(0, r.x + d.dx), y: Math.max(0, r.y + d.dy) }; to.w = Math.min(D.width, r.x + d.dx + r.w) - to.x; to.h = Math.min(D.height, r.y + d.dy + r.h) - to.y;
    const region = new Uint8Array(Math.max(0, to.w * to.h));
    for (let y = 0; y < to.h; y++) for (let x = 0; x < to.w; x++) region[y * to.w + x] = d.region[(to.y - d.dy - r.y + y) * r.w + (to.x - d.dx - r.x + x)];
    return { to, from: { x: to.x - d.dx, y: to.y - d.dy, w: to.w, h: to.h }, region };
  }
  preview() {
    const d = this.drag; if (!d) return;
    const paint = this.paint;
    if (!d.dx && !d.dy) { d.pv?.hide(); return; }
    try {
      const { to, from, region } = this.places(); if (to.w < 1 || to.h < 1) { d.pv?.hide(); return; }
      const dst = paint.read(d.layer, to), src = paint.read(d.layer, from);
      let img;
      if (d.count <= LIVE_PIXELS) img = patchPixels(dst, src, region, to.w, to.h, { soft: d.soft });
      else { img = { width: to.w, height: to.h, data: new Uint8ClampedArray(dst.data) }; for (let q = 0; q < region.length; q++) { const k = region[q] / 255; if (!k) continue; for (let c = 0; c < 4; c++) img.data[q * 4 + c] += (src.data[q * 4 + c] - dst.data[q * 4 + c]) * k; } }
      d.pv ||= retouchPreview(paint, d.layer);
      d.pv.show(img, to);
    } catch { /* the preview is a convenience */ }
  }
  async up(p) {
    const paint = this.paint;
    if (this.lasso) {
      const { pts, op } = this.lasso; this.lasso = null; paint.view.redrawOverlay();
      let len = 0; for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
      if (pts.length < 3 || len < 3) { if (op === 'new' && paint.selection) paint.setSelection(null, 'Deselect'); return; } // a click outside: deselect, as in Photoshop
      const D = paint.doc, m = polygonMask(D.width, D.height, pts);
      paint.applySelection(m, op);
      return;
    }
    const d = this.drag; if (!d) return;
    if (p) [d.dx, d.dy] = this.offset(p);
    if (this.frame) { (globalThis.cancelAnimationFrame || clearTimeout)(this.frame); this.frame = 0; }
    const pv = d.pv; d.pv = null;
    if (!d.dx && !d.dy) { pv?.stop(); this.drag = null; paint.view.redrawOverlay(); return; }
    const { to, from, region } = this.places();
    this.drag = null; paint.view.redrawOverlay();
    if (to.w < 1 || to.h < 1) { pv?.stop(); return; }
    const dst = paint.read(d.layer, to), src = paint.read(d.layer, from);
    try {
      let img;
      if (d.count > WORKER_PIXELS) {
        img = await paint.job('Patch', async ({ signal }) => {
          const msg = { op: 'clone', dst: dst.data.slice(), src: src.data.slice(), region: region.slice(), w: to.w, h: to.h, soft: d.soft };
          const res = await paint.runInWorker(WORKER, msg, { transfer: [msg.dst.buffer, msg.src.buffer, msg.region.buffer], signal, fallback: () => patchPixels(dst, src, region, to.w, to.h, { soft: d.soft, aborted: () => !!signal?.aborted }) });
          if (res?.error) throw new Error(res.error);
          return res.data ? res : { width: to.w, height: to.h, data: new Uint8ClampedArray(res.img) };
        });
      } else img = patchPixels(dst, src, region, to.w, to.h, { soft: d.soft });
      pv?.stop();
      const moveSel = d.o.mode === 'destination';
      await paint.step('Patch', () => {
        paint.write(d.layer, img, to.x, to.y);
        if (moveSel) { // the selection goes with the copy, as in Photoshop
          const D = paint.doc, sel = paint.selection, m = paint.makeMask();
          for (let y = 0; y < D.height; y++) { const sy = y - d.dy; if (sy < 0 || sy >= D.height) continue; for (let x = 0; x < D.width; x++) { const sx = x - d.dx; if (sx >= 0 && sx < D.width) m.data[y * D.width + x] = sel.data[sy * D.width + sx]; } }
          paint.setSelection(m, 'Patch');
        }
      }, { selection: moveSel });
    } catch (err) {
      pv?.stop();
      if (err?.name === 'AbortError') paint.toast('Stopped. The picture was not changed.');
      else paint.toast(err?.friendly ? err.message : 'The patch did not work this time. Try a smaller area.', 'error');
    }
  }
  cancelDrag() {
    if (this.frame) { (globalThis.cancelAnimationFrame || clearTimeout)(this.frame); this.frame = 0; }
    this.drag?.pv?.stop(); this.drag = null; this.lasso = null; this.paint.view?.redrawOverlay?.();
  }
  key(e) { if (e.key === 'Escape' && (this.drag || this.lasso)) { this.cancelDrag(); return true; } return false; }
  overlay(ctx, view) {
    const k = view.zoom * view.dpr;
    const line = (draw) => { ctx.save(); ctx.lineWidth = 3 * view.dpr; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.beginPath(); draw(); ctx.stroke(); ctx.lineWidth = view.dpr; ctx.strokeStyle = '#1a62d6'; ctx.setLineDash([4 * view.dpr, 3 * view.dpr]); ctx.beginPath(); draw(); ctx.stroke(); ctx.restore(); };
    if (this.lasso) { const L = this.lasso.pts; line(() => { ctx.moveTo(view.sx(L[0][0]), view.sy(L[0][1])); for (const [x, y] of L) ctx.lineTo(view.sx(x), view.sy(y)); }); return; }
    const d = this.drag; if (!d || (!d.dx && !d.dy) || k <= 0) return;
    if (d.segs.length > 20000) { const b = d.b; line(() => ctx.rect(view.sx(b.x + d.dx), view.sy(b.y + d.dy), b.w * k, b.h * k)); return; }
    line(() => { for (const [x0, y0, x1, y1] of d.segs) { ctx.moveTo(view.sx(x0 + d.dx), view.sy(y0 + d.dy)); ctx.lineTo(view.sx(x1 + d.dx), view.sy(y1 + d.dy)); } });
  }
}

export default {
  id: 'retouch.patch',
  name: 'Patch tool',
  setup(paint) {
    paint.addStyle(new URL('./retouch.css?v=0', import.meta.url).href); // the hint's wrapping in the options bar's More panel
    paint.addTool({
      id: 'patch', name: 'Patch', icon: '▣', cursor: 'crosshair', after: 'heal', group: 'healing',
      create: () => new PatchTool(paint),
      options: ui => [
        ui.choice({ label: 'Patch', key: 'mode', default: 'source', choices: [['source', 'Source'], ['destination', 'Destination']] }),
        ui.number({ label: 'Diffusion', key: 'diffusion', default: 5, min: 1, max: 7 }),
        wrapHint(ui.hint('Draw around the area to repair, then drag it onto a good area (Source). Destination copies the selected part to where you drag it.')),
      ],
    });
  },
};
