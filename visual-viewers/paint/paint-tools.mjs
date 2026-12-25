// Paint: the tools. Each tool gets pointer events in document pixels and works on the active layer (or the selection in
// quick-mask mode, or the layer mask when "Edit mask" is on). Pixels that are being moved, scaled, rotated or skewed live in
// a Float until it is put down (committed); shapes and text stay editable until they are committed too.
import { Stroke } from './paint-brush.mjs?v=d354ff1a';
import { floodMask, rectMask, ellipseMask, polygonMask, combine, maskBounds, featherMask, makeMask } from './paint-mask.mjs?v=f048b3f6';
import { flattenRegion, createLayer, getPixel } from './paint-doc.mjs?v=87b894ff';
import { affine, perspective, chain, translate, scaling, rotation, skewing, apply } from './paint-geom.mjs?v=30277c2e';
import { shapePath, toPath2D, flatten as flattenPath, SHAPES } from './paint-shapes.mjs?v=967ea750';
import { putThrough, solidImage, patternImage, makePattern } from './paint-fill.mjs?v=ef2b0380';
import { hasAdvanced } from './ext/text/text-layout.mjs?v=fac0f6d8'; // D2: advanced text (outline, spacing, path, warp) and pattern-filled shapes
import { renderAdvancedText } from './ext/text/text-render.mjs?v=e88e1779';
import { patternFill, resolveShapePattern } from './ext/shapes/shape-fill.mjs?v=2183617a';

const HANDLE = 5; // handle half size, CSS px
const docRect = d => ({ x: 0, y: 0, w: d.width, h: d.height });
export const css = c => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] ?? 255) / 255})`;
export const TOOL_NAMES = {
  pencil: 'Pencil', brush: 'Brush', eraser: 'Eraser', fill: 'Fill with colour', text: 'Text',
  line: 'Line', curve: 'Curve', shape: 'Shapes', 'select-rect': 'Rectangular selection', 'select-free': 'Free-form selection',
  'select-ellipse': 'Elliptical selection', 'select-poly': 'Polygonal selection', wand: 'Magic wand', move: 'Move', crop: 'Crop',
  gradient: 'Gradient', clone: 'Clone stamp', heal: 'Healing brush', smudge: 'Smudge', blur: 'Blur', sharpen: 'Sharpen', dodge: 'Dodge',
  burn: 'Burn', sponge: 'Sponge', pen: 'Pen (paths)', hand: 'Hand (move the view)',
};

/* ===================== pointer plumbing ===================== */
// Pointer events of a view's stage go to the active tool in document pixels. view: the main view, or another view of the
// same picture (Window > New view); detach() undoes it. Holding R and dragging turns the view (Shift: 15° steps); when R
// was only held for that, the tool from before comes back on release (R alone still picks the blur tool). A tool with
// turnsView (the Rotate view tool) turns the view with every drag, a finger's too.
export function attachPointer(app, view = app.view) {
  const st = view.stage, pointers = new Map(), main = view === app.view;
  let pan = null, pinch = null, active = null, spaceDown = false, last = null, turn = null;
  const point = e => {
    const p = view.toDoc(e.clientX, e.clientY);
    p.pressure = e.pointerType === 'pen' ? (e.pressure || 0.5) : 1;
    p.button = e.button; p.right = e.button === 2 || (e.buttons & 2) === 2; p.shift = e.shiftKey; p.alt = e.altKey; p.ctrl = e.ctrlKey || e.metaKey;
    p.type = e.pointerType; p.clientX = e.clientX; p.clientY = e.clientY;
    return p;
  };
  const angleAt = e => { const r = st.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - view.H / 2, e.clientX - r.left - view.W / 2) * 180 / Math.PI; };
  const down = e => {
    if (e.target !== st && !e.target.classList?.contains('pt-cv') && !e.target.classList?.contains('pt-ov')) return; // the text box and its grip
    if (e.button === 1 || (e.button === 0 && (spaceDown || app.toolId === 'hand'))) { pan = { x: e.clientX, y: e.clientY, id: e.pointerId }; st.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    const turning = (app.turnKey?.held && e.pointerType !== 'touch') || (app.tool?.turnsView && !turn); // R held, or the Rotate view tool
    if (e.button === 0 && turning) { turn = { id: e.pointerId, a0: angleAt(e), r0: view.rot }; if (app.turnKey?.held) app.turnKey.used = true; try { st.setPointerCapture(e.pointerId); } catch { /* fine */ } e.preventDefault(); return; }
    if (e.pointerType === 'touch') {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) { // a second finger: pinch and pan instead of drawing
        if (active !== null) { app.tool?.cancelDrag?.(); active = null; }
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, z: view.zoom };
        return;
      }
      if (pointers.size > 2) return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    if (!main && app.toolId === 'text') { app.status('Type text in the main view.'); return; } // its text box lives there
    app.focusCanvas();
    try { st.setPointerCapture(e.pointerId); } catch { /* fine */ }
    active = e.pointerId; last = { x: e.clientX, y: e.clientY };
    try { app.tool?.down?.(point(e), e); } catch (err) { active = null; app.fail(err); }
  };
  const move = e => {
    const p = point(e);
    view.cursor = p; app.onCursor?.(p);
    if (pan && e.pointerId === pan.id) { view.panBy(e.clientX - pan.x, e.clientY - pan.y); pan.x = e.clientX; pan.y = e.clientY; return; }
    if (turn && e.pointerId === turn.id) { let a = turn.r0 + angleAt(e) - turn.a0; if (e.shiftKey) a = Math.round(a / 15) * 15; view.setTurn?.(a); return; }
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, r = st.getBoundingClientRect();
        view.panBy(cx - pinch.cx, cy - pinch.cy); pinch.cx = cx; pinch.cy = cy;
        view.zoomTo(pinch.z * d / (pinch.d || 1), cx - r.left, cy - r.top);
        return;
      }
    }
    if (active === e.pointerId) {
      last = { x: e.clientX, y: e.clientY };
      try {
        const list = app.tool?.wantsAll && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        if (list.length > 1) for (const ce of list) app.tool.move?.(point(ce), ce);
        else app.tool?.move?.(p, e);
      } catch (err) { app.fail(err); }
    } else app.tool?.hover?.(p, e);
    if (view.showRulers || app.tool?.overlay) app.view.drawOverlay(); // (every view draws the tool's marks)
  };
  const up = e => {
    if (pointers.has(e.pointerId)) { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; }
    if (pan && e.pointerId === pan.id) { pan = null; return; }
    if (turn && e.pointerId === turn.id) { turn = null; return; }
    if (active !== e.pointerId) return;
    active = null;
    try {
      if (last && (last.x !== e.clientX || last.y !== e.clientY)) app.tool?.move?.(point(e), e); // the pointer moved again without a move event
      last = null;
      app.tool?.up?.(point(e), e);
    } catch (err) { app.fail(err); }
  };
  const cancel = e => { if (active === e.pointerId) { active = null; app.tool?.cancelDrag?.(); } pointers.delete(e.pointerId); pinch = null; pan = null; turn = null; };
  const leave = () => { view.cursor = null; app.onCursor?.(null); app.view.drawOverlay(); };
  const menu = e => e.preventDefault();
  const dbl = e => { try { app.tool?.dblclick?.(point(e), e); } catch (err) { app.fail(err); } };
  const wheel = e => {
    e.preventDefault();
    const r = st.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) view.zoomTo(view.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    else { const k = e.deltaMode ? 16 : 1; view.panBy(-(e.shiftKey ? e.deltaY : e.deltaX) * k, -(e.shiftKey ? 0 : e.deltaY) * k); }
  };
  const on = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', cancel], ['pointerleave', leave], ['contextmenu', menu], ['dblclick', dbl]];
  for (const [t, f] of on) st.addEventListener(t, f);
  st.addEventListener('wheel', wheel, { passive: false });
  const space = flag => { spaceDown = flag; st.classList.toggle('pt-panning', flag); };
  (app.spaceFns ||= new Set()).add(space);
  app.setSpace = flag => { for (const f of app.spaceFns) f(flag); };
  if (main && app.dialog?.addEventListener && !app.turnKey) watchTurnKey(app);
  return () => { for (const [t, f] of on) st.removeEventListener(t, f); st.removeEventListener('wheel', wheel); app.spaceFns.delete(space); };
}
// Keeps app.turnKey.held while R is down (no Ctrl/Alt, not typing). The keys still reach Paint, so R alone picks the blur tool.
function watchTurnKey(app) {
  const k = app.turnKey = { held: false, used: false, tool: null }, isR = e => e.key === 'r' || e.key === 'R';
  const typing = t => /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '') || t?.isContentEditable || !!t?.closest?.('.pt-dlg');
  app.dialog.addEventListener('keydown', e => { if (isR(e) && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target) && !k.held) { k.held = true; k.used = false; k.tool = app.toolId; } }, true);
  app.dialog.addEventListener('keyup', e => { if (!isR(e) || !k.held) return; k.held = false; if (k.used && k.tool && app.toolId !== k.tool) app.setTool(k.tool); k.used = false; }, true);
  globalThis.addEventListener?.('blur', () => { k.held = false; k.used = false; });
}

/* ===================== the floating picture (move, scale, rotate, skew, perspective) ===================== */
export class Float {
  // img: pixels; x, y: document position of its top-left; layer: where it goes when committed.
  constructor(app, { img, x, y, layer, name = 'Move', pasted = false }) {
    this.app = app; this.img = img; this.layer = layer; this.name = name; this.pasted = pasted;
    this.w = img.width; this.h = img.height;
    this.cx = x + this.w / 2; this.cy = y + this.h / 2; this.sx = 1; this.sy = 1; this.angle = 0; this.skx = 0; this.sky = 0; this.quad = null;
    this.canvas = document.createElement('canvas'); this.canvas.width = Math.max(1, this.w); this.canvas.height = Math.max(1, this.h);
    if (this.w && this.h) this.canvas.getContext('2d').putImageData(new ImageData(img.data, this.w, this.h), 0, 0);
    this.drawFn = ctx => this.draw(ctx);
    const list = app.view.extras.get(layer) || []; list.push(this.drawFn); app.view.extras.set(layer, list);
    this.overlayFn = (o, v) => this.drawHandles(o, v);
    app.view.overlays.add(this.overlayFn);
    app.view.invalidate();
  }
  matrix() { return chain(translate(-this.w / 2, -this.h / 2), scaling(this.sx, this.sy), skewing(this.skx, this.sky), rotation(this.angle), translate(this.cx, this.cy)); }
  corners() { if (this.quad) return this.quad; const m = this.matrix(); return [[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]].map(([u, v]) => apply(m, u, v)); }
  draw(ctx) {
    if (this.quad) return drawQuad(ctx, this.canvas, this.quad);
    ctx.transform(...this.matrix());
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.canvas, 0, 0);
  }
  handles() {
    const c = this.corners(), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const hs = { nw: c[0], ne: c[1], se: c[2], sw: c[3] };
    if (!this.quad) Object.assign(hs, { n: mid(c[0], c[1]), e: mid(c[1], c[2]), s: mid(c[2], c[3]), w: mid(c[3], c[0]) });
    if (!this.quad) { // rotation handle: above the top edge, 24 screen px away from it
      const top = mid(c[0], c[1]), dx = top[0] - this.cx, dy = top[1] - this.cy, len = Math.hypot(dx, dy) || 1, off = 24 / this.app.view.zoom;
      hs.rot = [top[0] + dx / len * off, top[1] + dy / len * off];
    }
    return hs;
  }
  drawHandles(o, v) {
    const c = this.corners(), dpr = v.dpr;
    o.lineWidth = dpr; o.strokeStyle = '#1a73e8'; o.setLineDash([5 * dpr, 3 * dpr]);
    o.beginPath(); c.forEach(([x, y], k) => k ? o.lineTo(v.sx(x), v.sy(y)) : o.moveTo(v.sx(x), v.sy(y))); o.closePath(); o.stroke();
    o.setLineDash([]);
    const hs = this.handles();
    if (hs.rot) { const top = [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2]; o.beginPath(); o.moveTo(v.sx(top[0]), v.sy(top[1])); o.lineTo(v.sx(hs.rot[0]), v.sy(hs.rot[1])); o.stroke(); }
    for (const [k, [x, y]] of Object.entries(hs)) {
      const X = v.sx(x), Y = v.sy(y), s = HANDLE * dpr;
      o.fillStyle = k === 'rot' ? '#1a73e8' : '#fff'; o.strokeStyle = '#1a73e8';
      o.beginPath(); if (k === 'rot') o.arc(X, Y, s, 0, Math.PI * 2); else o.rect(X - s, Y - s, 2 * s, 2 * s); o.fill(); o.stroke();
    }
    if (this.label) { o.font = `${11 * dpr}px Segoe UI, sans-serif`; const X = v.sx(c[2][0]) + 8 * dpr, Y = v.sy(c[2][1]) + 16 * dpr, w = o.measureText(this.label).width; o.fillStyle = 'rgba(0,0,0,.7)'; o.fillRect(X - 3 * dpr, Y - 12 * dpr, w + 6 * dpr, 16 * dpr); o.fillStyle = '#fff'; o.fillText(this.label, X, Y); }
  }
  hit(p) {
    const lim = (HANDLE + 4) / this.app.view.zoom;
    for (const [k, [x, y]] of Object.entries(this.handles())) if (Math.abs(p.x - x) <= lim && Math.abs(p.y - y) <= lim) return k;
    return inQuad(this.corners(), p.x, p.y) ? 'move' : null;
  }
  start(p, what) { this.drag = { what, p0: p, s: { cx: this.cx, cy: this.cy, sx: this.sx, sy: this.sy, angle: this.angle, quad: this.quad && this.quad.map(q => q.slice()) } }; }
  dragTo(p) {
    const d = this.drag; if (!d) return;
    const s = d.s, what = d.what;
    if (what === 'move') {
      let dx = p.x - d.p0.x, dy = p.y - d.p0.y;
      if (p.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (this.quad) this.quad = s.quad.map(([x, y]) => [x + dx, y + dy]);
      else { this.cx = s.cx + dx; this.cy = s.cy + dy; }
    } else if (what === 'rot') {
      let a = Math.atan2(p.y - this.cy, p.x - this.cx) * 180 / Math.PI + 90;
      if (p.shift) a = Math.round(a / 15) * 15;
      this.angle = norm180(a);
    } else if (this.quad || (p.ctrl && what.length === 2)) { // perspective / distort: corners move freely
      if (!this.quad) { this.quad = this.corners().map(q => q.slice()); d.s.quad = this.quad.map(q => q.slice()); }
      const k = { nw: 0, ne: 1, se: 2, sw: 3 }[what]; if (k === undefined) return;
      const q = d.s.quad.map(c => c.slice()); q[k] = [p.x, p.y]; this.quad = q;
    } else this.scaleBy(p, what, s);
    this.label = this.quad ? 'Perspective' : `${Math.round(Math.abs(this.w * this.sx))} × ${Math.round(Math.abs(this.h * this.sy))} px · ${+this.angle.toFixed(1)}°`;
    this.app.view.invalidate(); this.app.onFloatChange?.();
  }
  scaleBy(p, what, s) {
    const a = s.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    // the pointer in the box's own frame (centre at 0, not turned)
    const qx = (p.x - s.cx) * cos + (p.y - s.cy) * sin, qy = -(p.x - s.cx) * sin + (p.y - s.cy) * cos;
    const W = this.w * s.sx, H = this.h * s.sy;
    let l = -W / 2, r = W / 2, t = -H / 2, b = H / 2;
    if (what.includes('e')) r = qx; if (what.includes('w')) l = qx; if (what.includes('s')) b = qy; if (what.includes('n')) t = qy;
    if (p.alt) { if (what.includes('e')) l = -r; if (what.includes('w')) r = -l; if (what.includes('s')) t = -b; if (what.includes('n')) b = -t; }
    if (p.shift && what.length === 2 && W && H) { // keep the proportions
      const k = Math.max(Math.abs((r - l) / W), Math.abs((b - t) / H)), nw = Math.sign((r - l) * W || 1) * Math.abs(W) * k, nh = Math.sign((b - t) * H || 1) * Math.abs(H) * k;
      if (what.includes('w')) l = r - nw * Math.sign(W || 1); else r = l + nw * Math.sign(W || 1);
      if (what.includes('n')) t = b - nh * Math.sign(H || 1); else b = t + nh * Math.sign(H || 1);
    }
    const minW = 1 / Math.max(1, this.w), minH = 1 / Math.max(1, this.h);
    let sx = (r - l) / this.w, sy = (b - t) / this.h;
    if (Math.abs(sx) < minW) sx = minW * Math.sign(sx || 1); if (Math.abs(sy) < minH) sy = minH * Math.sign(sy || 1);
    this.sx = sx; this.sy = sy;
    const mx = (l + r) / 2, my = (t + b) / 2;
    this.cx = s.cx + mx * cos - my * sin; this.cy = s.cy + mx * sin + my * cos;
  }
  end() { this.drag = null; this.label = null; this.app.view.drawOverlay(); this.app.onFloatChange?.(); }
  setAngle(a) { this.quad = null; this.angle = norm180(+a || 0); this.app.view.invalidate(); }
  setScale(px, py) { this.quad = null; this.sx = (px || 100) / 100 * Math.sign(this.sx || 1); this.sy = (py || 100) / 100 * Math.sign(this.sy || 1); this.app.view.invalidate(); }
  setSkew(x, y) { this.quad = null; this.skx = Math.max(-80, Math.min(80, +x || 0)); this.sky = Math.max(-80, Math.min(80, +y || 0)); this.app.view.invalidate(); }
  flip(axis) { this.quad = null; if (axis === 'h') this.sx = -this.sx; else this.sy = -this.sy; this.app.view.invalidate(); }
  remove() {
    const v = this.app.view, list = (v.extras.get(this.layer) || []).filter(f => f !== this.drawFn);
    if (list.length) v.extras.set(this.layer, list); else v.extras.delete(this.layer);
    v.overlays.delete(this.overlayFn); v.invalidate();
  }
  // The transformed pixels: { img, x, y } in document pixels.
  // sync: compute now and return the result (not a promise); otherwise big pictures are done in slices with progress.
  render(onProgress, sync = false) {
    const filter = this.app.opts.filter || 'bicubic', big = !sync && this.w * this.h > 2e6;
    if (this.quad) return perspective(this.img, this.quad, { filter, async: big, onProgress });
    const m = this.matrix();
    if (this.sx === 1 && this.sy === 1 && !this.angle && !this.skx && !this.sky && Number.isInteger(m[4]) && Number.isInteger(m[5])) return { img: this.img, x: m[4], y: m[5] };
    return affine(this.img, m, { filter, async: big, onProgress });
  }
}
const norm180 = a => { a = ((a + 180) % 360 + 360) % 360 - 180; return Math.abs(a) < 1e-9 ? 0 : a; };
function inQuad(q, x, y) { let inside = false; for (let i = 0, j = 3; i < 4; j = i++) { const [xi, yi] = q[i], [xj, yj] = q[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside; } return inside; }
// Perspective preview: the picture cut into small triangles, each drawn with its own affine transform.
function drawQuad(ctx, img, quad) {
  const N = 10, W = img.width, H = img.height;
  const P = (u, v) => { const top = [quad[0][0] + (quad[1][0] - quad[0][0]) * u, quad[0][1] + (quad[1][1] - quad[0][1]) * u], bot = [quad[3][0] + (quad[2][0] - quad[3][0]) * u, quad[3][1] + (quad[2][1] - quad[3][1]) * u]; return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v]; };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u0 = i / N, u1 = (i + 1) / N, v0 = j / N, v1 = (j + 1) / N, a = P(u0, v0), b = P(u1, v0), c = P(u1, v1), d = P(u0, v1);
    tri(ctx, img, [u0 * W, v0 * H], [u1 * W, v0 * H], [u1 * W, v1 * H], a, b, c);
    tri(ctx, img, [u0 * W, v0 * H], [u1 * W, v1 * H], [u0 * W, v1 * H], a, c, d);
  }
}
function tri(ctx, img, s0, s1, s2, d0, d1, d2) {
  ctx.save(); ctx.beginPath();
  const cx = (d0[0] + d1[0] + d2[0]) / 3, cy = (d0[1] + d1[1] + d2[1]) / 3, g = p => [p[0] + (p[0] - cx) * 0.02, p[1] + (p[1] - cy) * 0.02];
  ctx.moveTo(...g(d0)); ctx.lineTo(...g(d1)); ctx.lineTo(...g(d2)); ctx.closePath(); ctx.clip();
  const den = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]);
  if (Math.abs(den) > 1e-9) {
    const a = ((d1[0] - d0[0]) * (s2[1] - s0[1]) - (d2[0] - d0[0]) * (s1[1] - s0[1])) / den, c = ((d2[0] - d0[0]) * (s1[0] - s0[0]) - (d1[0] - d0[0]) * (s2[0] - s0[0])) / den;
    const b = ((d1[1] - d0[1]) * (s2[1] - s0[1]) - (d2[1] - d0[1]) * (s1[1] - s0[1])) / den, d = ((d2[1] - d0[1]) * (s1[0] - s0[0]) - (d1[1] - d0[1]) * (s2[0] - s0[0])) / den;
    ctx.transform(a, b, c, d, d0[0] - a * s0[0] - c * s0[1], d0[1] - b * s0[0] - d * s0[1]);
    ctx.drawImage(img, 0, 0);
  }
  ctx.restore();
}

/* ===================== tools ===================== */
class Tool {
  constructor(app, id) { this.app = app; this.id = id; }
  activate() {}
  deactivate() { this.commit?.(); }
}

// Brushes, pencil, eraser, clone, healing, smudge, blur, sharpen, dodge, burn, sponge.
const RETOUCH = ['clone', 'heal', 'smudge', 'blur', 'sharpen', 'dodge', 'burn', 'sponge'];
export class PaintTool extends Tool {
  wantsAll = true;
  down(p) {
    const app = this.app, o = app.opts, id = this.id;
    if (p.alt && (id === 'pencil' || id === 'brush' || id === 'eraser')) { app.pickColor(p, p.right ? 'bg' : 'fg'); return; }
    if ((id === 'clone' || id === 'heal') && (p.alt || p.ctrl)) { this.sourcePoint = { x: p.x, y: p.y }; this.offset = null; app.status('Source point set. Now paint where the copy should go.'); app.view.drawOverlay(); return; }
    if ((id === 'clone' || id === 'heal') && !this.sourcePoint) { app.status('First Alt+click (or Ctrl+click) the place to copy from.'); return; }
    const t = app.paintTarget(); if (!t) return;
    if (t.kind !== 'layer' && RETOUCH.includes(id)) { app.status('This tool works on pictures; switch off quick mask or mask editing first.'); return; }
    const tool = { pencil: 'paint', brush: 'paint', eraser: 'erase' }[id] || id;
    let color = p.right ? app.colors.bg : app.colors.fg;
    if (t.kind !== 'layer') { const g = Math.round(0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2]); color = [g, g, g, 255]; }
    const eraseTo = id === 'eraser' && (t.kind === 'layer' ? app.eraseToColour() : true) ? (t.kind === 'layer' ? (p.right ? app.colors.fg : app.colors.bg) : [0, 0, 0, 255]) : null;
    if ((id === 'clone' || id === 'heal') && (!this.offset || !o.aligned)) this.offset = [Math.round(this.sourcePoint.x - p.x), Math.round(this.sourcePoint.y - p.y)];
    app.beginStep(TOOL_NAMES[id] || 'Paint', t.kind === 'selection');
    if (t.kind === 'layer') app.coverDoc(t.target);
    const brush = id === 'pencil' ? 'pencil' : id === 'brush' ? o.brush : 'brush';
    const soft = id === 'eraser' ? o.eraserSoft : true;
    this.stroke = new Stroke({
      target: t.target, history: t.kind === 'selection' ? null : app.history, tool, brush, size: id === 'pencil' ? o.pencilSize : o.size,
      opacity: id === 'pencil' ? 1 : o.opacity / 100, flow: id === 'pencil' ? 1 : o.flow / 100,
      hardness: id === 'pencil' ? undefined : id === 'eraser' && !soft ? 1 : o.hardnessSet || RETOUCH.includes(id) || id === 'eraser' ? o.hardness / 100 : undefined,
      spacing: o.spacingSet ? o.spacing / 100 : undefined, color, sel: t.kind === 'selection' ? null : app.sel,
      lockAlpha: t.kind === 'layer' && !!(t.target.lockAlpha), eraseTo, nib: id === 'eraser' && !soft ? 'square' : undefined,
      source: this.offset, range: o.range, exposure: o.exposure / 100, mode: o.spongeMode, strength: o.strength / 100,
      pressureSize: o.pressureSize !== false, pressureOpacity: !!o.pressureOpacity,
    });
    this.kind = t.kind; this.target = t.target;
    this.stroke.add(p.x, p.y, p.pressure);
    this.flush();
    if (this.stroke.style.nib === 'spray') this.timer = setInterval(() => { this.stroke?.tick(); this.flush(); }, 60);
    this.last = p;
  }
  flush() { const d = this.stroke?.takeDirty(); if (d) this.app.view.invalidate(this.target, d); }
  move(p) {
    if (!this.stroke) return;
    this.stroke.add(p.x, p.y, p.pressure); this.last = p;
    if (!this.pending) { this.pending = true; requestAnimationFrame(() => { this.pending = false; this.flush(); }); }
  }
  up() {
    if (!this.stroke) return;
    clearInterval(this.timer); this.timer = 0;
    const d = this.stroke.end(); if (d) this.app.view.invalidate(this.target, d); this.flush();
    this.stroke = null;
    this.app.endStep(this.kind === 'selection' ? this.target : undefined);
  }
  cancelDrag() { if (!this.stroke) return; clearInterval(this.timer); this.stroke = null; this.app.cancelStep(); }
  hover() { this.app.view.drawOverlay(); }
  overlay(o, v) {
    const c = v.cursor; if (!c) return;
    const size = (this.id === 'pencil' ? this.app.opts.pencilSize : this.app.opts.size) * v.zoom * v.dpr;
    if (size >= 6) { o.lineWidth = v.dpr; o.strokeStyle = 'rgba(0,0,0,.6)'; o.beginPath(); o.arc(v.sx(c.x), v.sy(c.y), size / 2, 0, Math.PI * 2); o.stroke(); o.strokeStyle = 'rgba(255,255,255,.7)'; o.beginPath(); o.arc(v.sx(c.x), v.sy(c.y), size / 2 + v.dpr, 0, Math.PI * 2); o.stroke(); }
    if (this.sourcePoint && (this.id === 'clone' || this.id === 'heal')) {
      const s = this.offset && this.last ? { x: (this.stroke ? this.last.x : c.x) + this.offset[0], y: (this.stroke ? this.last.y : c.y) + this.offset[1] } : this.sourcePoint;
      o.strokeStyle = '#e33'; o.lineWidth = 1.5 * v.dpr; const X = v.sx(s.x), Y = v.sy(s.y), r = 7 * v.dpr; o.beginPath(); o.moveTo(X - r, Y); o.lineTo(X + r, Y); o.moveTo(X, Y - r); o.lineTo(X, Y + r); o.stroke();
    }
  }
}

export class FillTool extends Tool {
  down(p) {
    const app = this.app, o = app.opts, d = app.doc;
    if (p.alt) { app.pickColor(p, p.right ? 'bg' : 'fg'); return; }
    const X = Math.floor(p.x), Y = Math.floor(p.y);
    if (X < 0 || Y < 0 || X >= d.width || Y >= d.height) return;
    if (app.sel && app.sel.data[Y * d.width + X] === 0) { app.status('Click inside the selection to fill it.'); return; }
    const t = app.paintTarget(); if (!t) return;
    if (t.kind !== 'layer') { app.status('The bucket fills pictures; switch off quick mask or mask editing first.'); return; }
    const color = p.right ? app.colors.bg : app.colors.fg;
    app.beginStep('Fill');
    const l = t.target; app.coverDoc(l);
    const src = o.sampleAll ? { ...flattenRegion(d, docRect(d)), x: 0, y: 0 } : l;
    let m = floodMask(src, X, Y, { tolerance: o.tolerance * 255 / 100, contiguous: o.contiguous !== false, width: d.width, height: d.height, ox: src.x || 0, oy: src.y || 0 });
    if (o.antialias) m = featherMask(m, 0.75);
    if (app.sel) m = combine(m, app.sel, 'intersect');
    const b = maskBounds(m, 1); if (!b) { app.cancelStep(); return; }
    app.history.touch(l, b);
    const fillImg = o.fillWith === 'pattern' ? patternImage(makePattern(o.pattern || 'checker', color, app.colors.bg, o.patternSize || 16), b) : solidImage(b, color);
    putThrough(l, b, fillImg, { mask: m, opacity: (o.fillOpacity ?? 100) / 100, lockAlpha: !!l.lockAlpha });
    app.view.invalidate(l, b);
    app.endStep();
  }
}

// The colour picker and the magnifier are features now: ext/tools/picker.mjs and ext/tools/magnifier.mjs.
export class HandTool extends Tool {}

/* ----- selections ----- */
export class SelectTool extends Tool {
  // id: select-rect, select-ellipse, select-free (lasso), select-poly (polygonal lasso), wand
  down(p) {
    const app = this.app;
    if (app.float) { // a floating picture: transform it, or put it down when clicking outside
      const h = app.float.hit(p);
      if (h) { if (p.ctrl && h === 'move') app.stampFloat(); app.float.start(p, h); this.mode = 'float'; return; }
      app.commitFloat();
    }
    if (app.sel && !app.advanced && this.id !== 'wand' && this.id !== 'select-poly') { // Windows Paint: drag the selection or its handles
      const h = app.selectionHandleHit(p);
      if (h) { const f = app.liftSelection({ copy: p.ctrl }); if (f) { f.start(p, h); this.mode = 'float'; } return; }
    }
    if (app.sel && app.advanced && this.id !== 'wand' && this.id !== 'select-poly' && !p.shift && !p.alt && (app.opts.selMode || 'new') === 'new' && insideSel(app, p)) { this.mode = 'shift'; this.p0 = p; this.base = app.sel; this.dx = this.dy = 0; return; }
    this.op = p.shift && p.alt ? 'intersect' : p.shift ? 'add' : p.alt ? 'subtract' : app.opts.selMode || 'new';
    if (this.id === 'wand') return this.wand(p);
    if (this.id === 'select-poly') {
      if (!this.poly) this.poly = [[p.x, p.y]];
      else { const f = this.poly[0]; if (this.poly.length > 2 && Math.hypot(p.x - f[0], p.y - f[1]) * app.view.zoom < 8) return this.finishPoly(); this.poly.push([p.x, p.y]); }
      app.view.drawOverlay(); return;
    }
    this.mode = 'draw'; this.p0 = app.view.snapPoint(p); this.p1 = this.p0; this.pts = [[p.x, p.y]]; this.shift = false; this.altc = false;
  }
  move(p) {
    const app = this.app;
    if (this.mode === 'float') { app.float?.dragTo(p); return; }
    if (this.mode === 'shift') { this.dx = Math.round(p.x - this.p0.x); this.dy = Math.round(p.y - this.p0.y); app.view.drawOverlay(); return; }
    if (this.mode !== 'draw') return;
    this.p1 = app.view.snapPoint(p); this.shift = p.shift && this.op === 'new'; this.altc = p.alt && this.op === 'new';
    if (this.id === 'select-free') this.pts.push([p.x, p.y]);
    app.view.drawOverlay(); app.onSelDrag?.(this.id === 'select-free' ? null : this.box());
  }
  hover(p) {
    if (this.poly) { this.hoverP = p; this.app.view.drawOverlay(); }
    const app = this.app, h = app.float ? app.float.hit(p) : app.sel && !app.advanced ? app.selectionHandleHit(p) : null;
    app.view.stage.style.cursor = !h ? '' : h === 'move' ? 'move' : h === 'rot' ? 'grab' : cursorFor(h, app.float?.angle || 0);
  }
  box() {
    let { x: x0, y: y0 } = this.p0, { x: x1, y: y1 } = this.p1;
    if (this.shift) { const s = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)); x1 = x0 + Math.sign(x1 - x0 || 1) * s; y1 = y0 + Math.sign(y1 - y0 || 1) * s; }
    if (this.altc) { x0 = 2 * x0 - x1; y0 = 2 * y0 - y1; }
    const x = Math.round(Math.min(x0, x1)), y = Math.round(Math.min(y0, y1));
    return { x, y, w: Math.round(Math.max(x0, x1)) - x, h: Math.round(Math.max(y0, y1)) - y };
  }
  up() {
    const app = this.app, d = app.doc;
    if (this.mode === 'float') { this.mode = null; app.float?.end(); return; }
    if (this.mode === 'shift') { this.mode = null; if (this.dx || this.dy) app.setSelection(shiftMask(this.base, this.dx, this.dy), 'Move selection outline'); this.dx = this.dy = 0; app.view.drawOverlay(); return; }
    if (this.mode !== 'draw') return;
    this.mode = null;
    let m = null;
    if (this.id === 'select-free') { if (this.pts.length > 2) m = polygonMask(d.width, d.height, this.pts, app.opts.antialias !== false); }
    else {
      const r = this.box();
      if (r.w >= 1 && r.h >= 1) m = this.id === 'select-ellipse' ? ellipseMask(d.width, d.height, r.x, r.y, r.x + r.w, r.y + r.h, app.opts.antialias !== false) : rectMask(d.width, d.height, r.x, r.y, r.x + r.w, r.y + r.h);
    }
    this.pts = null; app.onSelDrag?.(null);
    if (!m) { if (this.op === 'new') app.setSelection(null, 'Deselect'); app.view.drawOverlay(); return; }
    app.applySelection(m, this.op);
  }
  cancelDrag() { this.mode = null; this.pts = null; this.app.view.drawOverlay(); }
  dblclick() { if (this.poly) this.finishPoly(); }
  key(e) {
    if (this.poly && e.key === 'Enter') { this.finishPoly(); return true; }
    if (this.poly && e.key === 'Escape') { this.poly = null; this.app.view.drawOverlay(); return true; }
    if (this.poly && e.key === 'Backspace') { this.poly.pop(); if (!this.poly.length) this.poly = null; this.app.view.drawOverlay(); return true; }
    return false;
  }
  finishPoly() {
    const app = this.app, d = app.doc, pts = this.poly; this.poly = null; this.hoverP = null;
    if (pts && pts.length > 2) app.applySelection(polygonMask(d.width, d.height, pts, app.opts.antialias !== false), this.op || 'new');
    app.view.drawOverlay();
  }
  wand(p) {
    const app = this.app, d = app.doc, o = app.opts, X = Math.floor(p.x), Y = Math.floor(p.y);
    if (X < 0 || Y < 0 || X >= d.width || Y >= d.height) return;
    const l = app.layer, src = o.sampleAll || !l ? { ...flattenRegion(d, docRect(d)), x: 0, y: 0 } : l;
    let m = floodMask(src, X, Y, { tolerance: o.tolerance * 255 / 100, contiguous: o.contiguous !== false, width: d.width, height: d.height, ox: src.x || 0, oy: src.y || 0 });
    if (o.antialias !== false) m = featherMask(m, 0.6);
    app.applySelection(m, this.op);
  }
  deactivate() { if (this.poly) this.finishPoly(); }
  overlay(o, v) {
    const dpr = v.dpr;
    o.lineWidth = dpr; o.setLineDash([4 * dpr, 4 * dpr]);
    const ants = () => { o.strokeStyle = '#fff'; o.lineDashOffset = 0; o.stroke(); o.strokeStyle = '#000'; o.lineDashOffset = 4 * dpr; o.stroke(); };
    if (this.mode === 'draw') {
      o.beginPath();
      if (this.id === 'select-free') this.pts.forEach(([x, y], k) => k ? o.lineTo(v.sx(x), v.sy(y)) : o.moveTo(v.sx(x), v.sy(y)));
      else { const r = this.box(); if (this.id === 'select-ellipse') o.ellipse(v.sx(r.x + r.w / 2), v.sy(r.y + r.h / 2), Math.max(0.1, r.w / 2 * v.zoom * dpr), Math.max(0.1, r.h / 2 * v.zoom * dpr), 0, 0, Math.PI * 2); else o.rect(v.sx(r.x), v.sy(r.y), r.w * v.zoom * dpr, r.h * v.zoom * dpr); }
      ants();
    }
    if (this.poly) { o.beginPath(); this.poly.forEach(([x, y], k) => k ? o.lineTo(v.sx(x), v.sy(y)) : o.moveTo(v.sx(x), v.sy(y))); if (this.hoverP) o.lineTo(v.sx(this.hoverP.x), v.sy(this.hoverP.y)); ants(); }
    if (this.mode === 'shift' && (this.dx || this.dy)) { const b = maskBounds(this.base); if (b) { o.beginPath(); o.rect(v.sx(b.x + this.dx), v.sy(b.y + this.dy), b.w * v.zoom * dpr, b.h * v.zoom * dpr); ants(); } }
    o.setLineDash([]);
    if (!this.app.advanced && this.app.sel && !this.app.float && this.mode !== 'draw') drawSelHandles(o, v, this.app.selBounds());
  }
}
const insideSel = (app, p) => { const X = Math.floor(p.x), Y = Math.floor(p.y), s = app.sel; return X >= 0 && Y >= 0 && X < s.width && Y < s.height && s.data[Y * s.width + X] >= 128; };
export function shiftMask(m, dx, dy) {
  const out = makeMask(m.width, m.height), W = m.width, H = m.height;
  for (let j = 0; j < H; j++) { const sj = j - dy; if (sj < 0 || sj >= H) continue; for (let i = 0; i < W; i++) { const si = i - dx; if (si >= 0 && si < W) out.data[j * W + i] = m.data[sj * W + si]; } }
  return out;
}
export function selHandles(b) {
  if (!b) return {};
  const x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  return { nw: [x0, y0], n: [mx, y0], ne: [x1, y0], e: [x1, my], se: [x1, y1], s: [mx, y1], sw: [x0, y1], w: [x0, my] };
}
function drawSelHandles(o, v, b) {
  if (!b) return;
  const dpr = v.dpr, s = (HANDLE - 1) * dpr, hs = selHandles(b), top = [b.x + b.w / 2, b.y], rot = [top[0], top[1] - 24 / v.zoom];
  o.strokeStyle = '#1a73e8'; o.lineWidth = dpr; o.beginPath(); o.moveTo(v.sx(top[0]), v.sy(top[1])); o.lineTo(v.sx(rot[0]), v.sy(rot[1])); o.stroke();
  for (const [x, y] of Object.values(hs)) { o.fillStyle = '#fff'; o.fillRect(v.sx(x) - s, v.sy(y) - s, 2 * s, 2 * s); o.strokeRect(v.sx(x) - s, v.sy(y) - s, 2 * s, 2 * s); }
  o.fillStyle = '#1a73e8'; o.beginPath(); o.arc(v.sx(rot[0]), v.sy(rot[1]), s + dpr, 0, Math.PI * 2); o.fill();
}
const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
export function cursorFor(h, angle) {
  const base = { n: 0, ne: 1, e: 2, se: 3, s: 0, sw: 1, w: 2, nw: 3 }[h];
  return base === undefined ? 'move' : CURSORS[(base + Math.round(angle / 45) + 8) % 4];
}

/* ----- move tool (also free transform's home tool) ----- */
export class MoveTool extends Tool {
  down(p) {
    const app = this.app;
    if (app.float) {
      const h = app.float.hit(p);
      if (h) { if (p.alt && h === 'move') app.stampFloat(); app.float.start(p, h); this.mode = 'float'; return; }
      app.commitFloat();
    }
    if (app.sel) { const f = app.liftSelection({ copy: p.alt }); if (f) { f.start(p, 'move'); this.mode = 'float'; } return; }
    // auto-select: the top visible layer that has a pixel under the pointer
    if (app.opts.autoSelect || p.ctrl) {
      const X = Math.floor(p.x), Y = Math.floor(p.y), L = app.doc.layers;
      for (let i = L.length - 1; i >= 0; i--) { const l = L[i]; if (l.visible && l.opacity > 0 && getPixel(l, X, Y)[3] > 12) { if (i !== app.active) app.setActive(i); break; } }
    }
    const l = app.layer; if (!l) return;
    if (l.locked || l.lockPosition) { app.lockedNote(); return; }
    const group = app.linkedLayers(l);
    this.mode = 'layer'; this.p0 = p; this.start = group.map(x => [x, x.x, x.y, x.mask?.x, x.mask?.y]);
    app.beginStep('Move layer', false); app.history.saveStructure();
  }
  move(p) {
    if (this.mode === 'float') return this.app.float?.dragTo(p);
    if (this.mode !== 'layer') return;
    let dx = Math.round(p.x - this.p0.x), dy = Math.round(p.y - this.p0.y);
    if (p.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    for (const [l, x, y, mx, my] of this.start) { l.x = x + dx; l.y = y + dy; if (l.mask && mx !== undefined) { l.mask.x = mx + dx; l.mask.y = my + dy; } } // the mask moves with its layer
    this.app.view.invalidate();
  }
  up() {
    if (this.mode === 'float') { this.app.float?.end(); this.mode = null; return; }
    if (this.mode === 'layer') { this.mode = null; this.app.endStep(); }
  }
  cancelDrag() { if (this.mode === 'layer') { this.mode = null; this.app.cancelStep(); } }
  hover(p) { const f = this.app.float, h = f?.hit(p); this.app.view.stage.style.cursor = !h ? '' : h === 'move' ? 'move' : h === 'rot' ? 'grab' : cursorFor(h, f.angle); }
  key(e) {
    const step = e.shiftKey ? 10 : 1, k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!k) return false;
    const app = this.app;
    if (app.float) { app.float.cx += k[0]; app.float.cy += k[1]; app.view.invalidate(); app.onFloatChange?.(); return true; }
    if (app.sel) { const f = app.liftSelection({}); if (f) { f.cx += k[0]; f.cy += k[1]; app.view.invalidate(); } return true; }
    const l = app.layer; if (!l || l.locked || l.lockPosition) return true;
    const group = app.linkedLayers(l);
    app.beginStep('Move layer', false); app.history.saveStructure();
    for (const x of group) { x.x += k[0]; x.y += k[1]; if (x.mask) { x.mask.x += k[0]; x.mask.y += k[1]; } }
    app.endStep();
    return true;
  }
}

/* ----- text ----- */
export const FONTS = ['Segoe UI', 'Arial', 'Calibri', 'Times New Roman', 'Georgia', 'Courier New', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Comic Sans MS', 'Impact', 'Malgun Gothic', 'Noto Sans KR', 'serif', 'sans-serif', 'monospace', 'cursive'];
const GENERIC_FONTS = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace)$/i;
const SERIF_FONTS = /^(times new roman|times|georgia|garamond|cambria|book antiqua|palatino linotype|batang|nanum ?myeongjo|noto serif( kr)?)$/i;
const MONO_FONTS = /^(courier new|courier|consolas|lucida console|menlo|monaco|d2coding|nanum ?gothic ?coding)$/i;
// Font name -> CSS font with a generic family after it, so a computer without that font (e.g. 'Segoe UI' outside Windows) falls back to a look of the same kind instead of the browser's serif
export function fontCss(t, scale = 1) {
  const name = String(t.font || 'sans-serif').replace(/^['"]|['"]$/g, ''), list = name.includes(','), f = list ? String(t.font) : /\s/.test(name) ? `'${name}'` : name;
  const generic = list || GENERIC_FONTS.test(name) ? '' : `, ${SERIF_FONTS.test(name) ? 'serif' : MONO_FONTS.test(name) ? 'monospace' : 'sans-serif'}`;
  return `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${Math.max(1, t.size * scale)}px ${f}${generic}`; }
// Lines of text wrapped to width (document pixels) with ctx.font already set.
export function wrapText(ctx, text, width) {
  const out = [];
  for (const para of String(text).split('\n')) {
    if (!width || ctx.measureText(para).width <= width) { out.push(para); continue; }
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const tryLine = line + word;
      if (ctx.measureText(tryLine).width <= width) { line = tryLine; continue; }
      if (line.trim()) { out.push(line.trimEnd()); line = ''; }
      if (/^\s+$/.test(word)) continue;
      if (ctx.measureText(word).width <= width) { line = word; continue; }
      for (const ch of word) { if (line && ctx.measureText(line + ch).width > width) { out.push(line); line = ch; } else line += ch; } // one long word: broken by characters
    }
    out.push(line);
  }
  return out;
}
// The text as pixels: { img, x, y } in document pixels.
export function renderText(t) {
  if (hasAdvanced(t)) return renderAdvancedText(t, { fontCss, wrapText, css }); // outline, spacing, scale, path or warp (ext/text)
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  g.font = fontCss(t);
  const lines = wrapText(g, t.content, t.w), lh = Math.ceil(t.size * 1.25);
  const w = Math.max(1, Math.ceil(t.w || Math.max(1, ...lines.map(s => g.measureText(s).width)) + 2)), h = Math.max(1, Math.ceil(Math.max(t.h || 0, lines.length * lh)));
  cv.width = w; cv.height = h;
  if (t.opaque) { g.fillStyle = css(t.bg); g.fillRect(0, 0, w, h); }
  g.font = fontCss(t); g.textBaseline = 'top'; g.fillStyle = css(t.color);
  const align = t.align || 'left';
  lines.forEach((s, k) => {
    const lw = g.measureText(s).width, x = align === 'center' ? (w - lw) / 2 : align === 'right' ? w - lw - 1 : 1, y = k * lh + (lh - t.size) / 2;
    g.fillText(s, x, y);
    const th = Math.max(1, t.size / 14);
    if (t.underline) g.fillRect(x, y + t.size * 0.95, lw, th);
    if (t.strike) g.fillRect(x, y + t.size * 0.55, lw, th);
  });
  return { img: { width: w, height: h, data: g.getImageData(0, 0, w, h).data }, x: Math.round(t.x), y: Math.round(t.y) };
}
export class TextTool extends Tool {
  down(p) {
    const app = this.app;
    if (this.box) {
      const b = this.box, z = app.view.zoom, inside = p.x >= b.x - 4 / z && p.y >= b.y - 4 / z && p.x <= b.x + b.w + 4 / z && p.y <= b.y + (this.ed ? this.ed.offsetHeight / z : 0) + 4 / z;
      if (!inside) this.commit();
      return;
    }
    if (app.advanced) for (let i = app.doc.layers.length - 1; i >= 0; i--) { // an existing text layer under the pointer: edit it again
      const l = app.doc.layers[i];
      if (l.text && l.visible && p.x >= l.x && p.y >= l.y && p.x <= l.x + l.width && p.y <= l.y + l.height) { app.setActive(i); this.open({ ...l.text }, l); return; }
    }
    const onPath = this.pathAt?.(p); // a click on a pen path types along it (ext/text)
    if (onPath) { this.open(onPath, null); return; }
    this.drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  }
  // The pen path under the pointer (within 6 screen px) as the start of a text that runs along it, or null.
  pathAt(p) {
    const app = this.app, o = app.opts, lim = 6 / app.view.zoom;
    for (const path of app.paths || []) {
      const poly = pathPolygon(path); if (poly.length < 2) continue;
      const pts = path.closed ? poly.concat([poly[0]]) : poly;
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1, k = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / L));
        if (Math.hypot(p.x - (ax + dx * k), p.y - (ay + dy * k)) > lim) continue;
        return { content: '', x: Math.round(poly[0][0]), y: Math.round(poly[0][1]), w: 240, h: 0, font: o.font, size: o.textSize, bold: !!o.bold, italic: !!o.italic, underline: false, strike: false, align: 'left', color: app.colors.fg.slice(), bg: app.colors.bg.slice(), opaque: false,
          fx: { ...structuredClone(o.textFx || {}), path: { points: poly.map(q => [q[0], q[1]]), closed: !!path.closed, offset: 0, reverse: false } } };
      }
    }
    return null;
  }
  move(p) { if (this.drag) { this.drag.x1 = p.x; this.drag.y1 = p.y; this.app.view.drawOverlay(); } }
  up() {
    if (!this.drag) return;
    const d = this.drag, app = this.app, o = app.opts, z = app.view.zoom; this.drag = null;
    const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
    this.open({ content: '', x: Math.round(Math.min(d.x0, d.x1)), y: Math.round(Math.min(d.y0, d.y1)), w: w * z > 12 ? Math.round(w) : Math.max(60, Math.round(o.textSize * 12)), h: h * z > 12 ? Math.round(h) : 0,
      font: o.font, size: o.textSize, bold: !!o.bold, italic: !!o.italic, underline: !!o.underline, strike: !!o.strike, align: o.align || 'left', color: app.colors.fg.slice(), bg: app.colors.bg.slice(), opaque: !!o.textOpaque, ...(o.textFx ? { fx: structuredClone(o.textFx) } : {}) }, null);
  }
  open(t, layer) {
    const app = this.app;
    this.box = t; this.layer = layer;
    if (layer) { layer.visible = false; app.view.invalidate(); }
    const ed = this.ed = document.createElement('textarea');
    ed.className = 'pt-text'; ed.value = t.content; ed.spellcheck = false; ed.setAttribute('aria-label', 'Text');
    ed.addEventListener('input', () => { t.content = ed.value; this.fit(); this.preview(); });
    ed.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); this.cancel(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.commit(); } });
    const grip = this.grip = document.createElement('div'); grip.className = 'pt-text-grip'; grip.title = 'Drag to move the text';
    grip.addEventListener('pointerdown', e => {
      e.stopPropagation(); e.preventDefault(); grip.setPointerCapture(e.pointerId);
      const s = { x: e.clientX, y: e.clientY, bx: t.x, by: t.y };
      const mv = ev => { t.x = Math.round(s.bx + (ev.clientX - s.x) / app.view.zoom); t.y = Math.round(s.by + (ev.clientY - s.y) / app.view.zoom); this.place(); };
      const upf = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', upf); };
      grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', upf);
    });
    this.ro = new ResizeObserver(() => { if (!this.ed || this.placing) return; t.w = Math.max(8, Math.round(ed.offsetWidth / app.view.zoom)); });
    this.ro.observe(ed);
    app.view.stage.append(ed, grip);
    this.place(); setTimeout(() => ed.focus(), 0);
    app.onTextEdit?.(true);
  }
  // keeps the text box on the picture when zooming or scrolling, with the current font and colours
  place() {
    const ed = this.ed, t = this.box; if (!ed) return;
    const v = this.app.view, s = v.toScreen(t.x, t.y), z = v.zoom;
    this.placing = true;
    Object.assign(ed.style, { left: s.x + 'px', top: s.y + 'px', width: (t.w * z) + 'px', font: fontCss(t, z), lineHeight: (Math.ceil(t.size * 1.25) * z) + 'px', color: css(t.color), background: t.opaque ? css(t.bg) : 'transparent', textDecoration: [t.underline && 'underline', t.strike && 'line-through'].filter(Boolean).join(' ') || 'none', textAlign: t.align || 'left' });
    this.fit(); this.preview();
    Object.assign(this.grip.style, { left: (s.x - 16) + 'px', top: (s.y - 16) + 'px' });
    requestAnimationFrame(() => { this.placing = false; });
  }
  // With advanced text options (outline, path, warp, ...) the real result is shown under the transparent editing box while typing.
  preview() {
    const t = this.box, ed = this.ed; if (!t || !ed) return;
    if (!hasAdvanced(t)) { this.pv?.remove(); this.pv = null; ed.style.color = css(t.color); ed.style.caretColor = ''; return; }
    if (this.pvBusy) return; this.pvBusy = true;
    requestAnimationFrame(() => {
      this.pvBusy = false; if (!this.box || this.box !== t) return;
      try {
        const r = renderText(t), v = this.app.view, z = v.zoom, s = v.toScreen(r.x, r.y);
        const cv = this.pv ||= Object.assign(document.createElement('canvas'), { className: 'pt-text-preview' });
        cv.width = r.img.width; cv.height = r.img.height; cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.img.data), r.img.width, r.img.height), 0, 0);
        Object.assign(cv.style, { position: 'absolute', left: s.x + 'px', top: s.y + 'px', width: r.img.width * z + 'px', height: r.img.height * z + 'px', pointerEvents: 'none' });
        if (!cv.isConnected) ed.before(cv);
        ed.style.caretColor = css(t.color); ed.style.color = 'transparent';
      } catch { /* the preview is only a help */ }
    });
  }
  fit() { const ed = this.ed; if (!ed) return; const z = this.app.view.zoom, t = this.box; ed.style.height = 'auto'; ed.style.height = Math.max(ed.scrollHeight, (t.h || 0) * z, Math.ceil(t.size * 1.25) * z + 4) + 'px'; }
  setStyle(patch) { if (!this.box) return; Object.assign(this.box, patch); this.place(); }
  commit() {
    const app = this.app, t = this.box; if (!t) return;
    const layer = this.layer; this.close();
    if (!t.content.trim()) { if (layer) { layer.visible = true; app.view.invalidate(); } return; }
    const r = renderText(t);
    if (layer) { // a text layer: its pixels are made again from the text settings
      layer.visible = true;
      app.beginStep('Edit text', false); app.history.saveStructure();
      Object.assign(layer, { x: r.x, y: r.y, width: r.img.width, height: r.img.height, data: r.img.data, text: { ...t }, name: 'Text: ' + t.content.slice(0, 24) });
      app.endStep(); return;
    }
    if (app.advanced) { app.addLayer(createLayer(r.img.width, r.img.height, { name: 'Text: ' + t.content.slice(0, 24), x: r.x, y: r.y, data: r.img.data }), { text: { ...t } }, 'Text'); return; }
    app.pasteInto(r, 'Text');
  }
  cancel() { const l = this.layer; this.close(); if (l) { l.visible = true; this.app.view.invalidate(); } }
  close() { this.ro?.disconnect(); this.pv?.remove(); this.pv = null; this.ed?.remove(); this.grip?.remove(); this.ed = null; this.grip = null; this.box = null; this.layer = null; this.app.onTextEdit?.(false); }
  deactivate() { this.commit(); }
  overlay(o, v) { if (!this.drag) return; const d = this.drag; o.strokeStyle = '#555'; o.lineWidth = v.dpr; o.setLineDash([3 * v.dpr, 3 * v.dpr]); o.strokeRect(v.sx(Math.min(d.x0, d.x1)), v.sy(Math.min(d.y0, d.y1)), Math.abs(d.x1 - d.x0) * v.zoom * v.dpr, Math.abs(d.y1 - d.y0) * v.zoom * v.dpr); }
}

/* ----- line, curve and shapes (editable until committed) ----- */
export function shapeCommands(s) {
  if (s.id === 'line') return [['M', s.p[0][0], s.p[0][1]], ['L', s.p[1][0], s.p[1][1]]];
  if (s.id === 'curve') return [['M', s.p[0][0], s.p[0][1]], ['C', s.p[1][0], s.p[1][1], s.p[2][0], s.p[2][1], s.p[3][0], s.p[3][1]]];
  if (s.id === 'polygon') return s.p.map(([x, y], k) => [k ? 'L' : 'M', x, y]).concat(s.closed ? [['Z']] : []);
  return shapePath(s.id, s.x0, s.y0, s.x1, s.y1, { radius: s.radius });
}
export function drawShapeOn(ctx, s) {
  const cmds = shapeCommands(s);
  if (s.angle && !s.p) { const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2; ctx.translate(cx, cy); ctx.rotate(s.angle * Math.PI / 180); ctx.translate(-cx, -cy); }
  const P = toPath2D(cmds);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.imageSmoothingEnabled = true;
  const open = s.id === 'line' || s.id === 'curve' || (s.id === 'polygon' && !s.closed);
  const pat = !open && s.pattern ? patternFill(ctx, s.pattern) : null; // a pattern fill (ext/shapes)
  if (!open && (s.fill || pat)) { ctx.fillStyle = pat || css(s.fill); ctx.fill(P); }
  if (s.stroke && s.width > 0) {
    ctx.strokeStyle = css(s.stroke); ctx.lineWidth = s.width;
    if (s.dash === 'dash') ctx.setLineDash([s.width * 3, s.width * 2]); else if (s.dash === 'dot') ctx.setLineDash([0.1, s.width * 2]);
    ctx.stroke(P);
  }
}
export function shapeBounds(s) {
  const pts = s.p ? s.p : [[s.x0, s.y0], [s.x1, s.y1]];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (s.angle && !s.p) { const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.hypot(x1 - x0, y1 - y0) / 2; x0 = cx - r; x1 = cx + r; y0 = cy - r; y1 = cy + r; }
  const m = (s.width || 0) / 2 + 2 + (s.id.startsWith('callout') ? Math.max(x1 - x0, y1 - y0) * 0.6 : 0);
  return { x: Math.floor(x0 - m), y: Math.floor(y0 - m), w: Math.ceil(x1 - x0 + 2 * m) + 1, h: Math.ceil(y1 - y0 + 2 * m) + 1 };
}
export function renderShape(s) {
  const b = shapeBounds(s), cv = document.createElement('canvas'); cv.width = Math.max(1, b.w); cv.height = Math.max(1, b.h);
  const g = cv.getContext('2d'); g.translate(-b.x, -b.y);
  drawShapeOn(g, s);
  return { img: { width: cv.width, height: cv.height, data: g.getImageData(0, 0, cv.width, cv.height).data }, x: b.x, y: b.y };
}
export class ShapeTool extends Tool {
  // id: 'line', 'curve' or 'shape' (app.opts.shape names which)
  down(p) {
    const app = this.app;
    if (p.alt) { app.pickColor(p, p.right ? 'bg' : 'fg'); return; }
    const s = this.s;
    if (s) {
      if (s.id === 'curve' && s.phase < 3) { s.phase++; this.drag = { what: 'c' + s.phase, p0: p }; this.bend(p); return; } // the two bends after the first line
      if (s.id === 'polygon' && !s.closed) {
        const f = s.p[0];
        if (s.p.length > 2 && Math.hypot(p.x - f[0], p.y - f[1]) * app.view.zoom < 8) { s.closed = true; app.view.invalidate(); app.view.drawOverlay(); return; } // a click on the first corner closes it
        s.p.push([p.x, p.y]); this.drag = { what: 'p' + (s.p.length - 1), p0: p }; app.view.invalidate(); return;
      }
      const h = this.hit(p);
      if (h) { this.drag = { what: h, p0: p, s0: JSON.parse(JSON.stringify(s)) }; return; }
      this.commit();
    }
    const id = this.id === 'shape' ? app.opts.shape || 'rect' : this.id, o = app.opts;
    const color = p.right ? app.colors.bg : app.colors.fg, other = p.right ? app.colors.fg : app.colors.bg;
    const pick = mode => mode === 'fg' ? color.slice() : mode === 'bg' ? other.slice() : null;
    const q = app.view.snapPoint(p), lineLike = id === 'line' || id === 'curve';
    const base = { id, width: o.shapeSize, dash: o.dash || 'solid', angle: 0, stroke: lineLike ? color.slice() : pick(o.outline ?? 'fg'), fill: lineLike ? null : pick(o.fillMode ?? 'none'), radius: o.radius, ...(!lineLike && o.shapePattern ? { pattern: resolveShapePattern(o.shapePattern) } : {}) };
    if (!base.stroke && !base.fill) base.stroke = color.slice();
    if (id === 'curve') this.s = { ...base, p: [[q.x, q.y], [q.x, q.y], [q.x, q.y], [q.x, q.y]], phase: 1 };
    else if (id === 'line') this.s = { ...base, p: [[q.x, q.y], [q.x, q.y]], phase: 3 };
    else if (id === 'polygon') this.s = { ...base, p: [[q.x, q.y], [q.x, q.y]], closed: false };
    else this.s = { ...base, x0: q.x, y0: q.y, x1: q.x, y1: q.y };
    this.drag = { what: 'new', p0: q };
    this.attach();
  }
  attach() {
    const app = this.app, l = app.layer; this.layer = l;
    this.fn ||= ctx => { if (this.s) drawShapeOn(ctx, this.s); };
    const list = (app.view.extras.get(l) || []).filter(f => f !== this.fn); list.push(this.fn); app.view.extras.set(l, list);
    app.view.invalidate(); app.onShapeEdit?.(true);
  }
  detach() { const v = this.app.view, l = this.layer; if (!l) return; const list = (v.extras.get(l) || []).filter(f => f !== this.fn); if (list.length) v.extras.set(l, list); else v.extras.delete(l); v.invalidate(); this.layer = null; }
  bend(p) { const s = this.s; if (s.phase === 2) { s.p[1] = [p.x, p.y]; s.p[2] = [p.x, p.y]; } else s.p[2] = [p.x, p.y]; this.app.view.invalidate(); }
  move(p) {
    const s = this.s, d = this.drag; if (!s || !d) return;
    const q = this.app.view.snapPoint(p);
    if (d.what === 'new') {
      if (s.id === 'polygon') s.p[s.p.length - 1] = [q.x, q.y];
      else if (s.p) {
        let x = q.x, y = q.y; const a0 = s.p[0];
        if (p.shift) { const a = Math.round(Math.atan2(y - a0[1], x - a0[0]) / (Math.PI / 4)) * Math.PI / 4, r = Math.hypot(x - a0[0], y - a0[1]); x = a0[0] + Math.cos(a) * r; y = a0[1] + Math.sin(a) * r; }
        s.p[s.p.length - 1] = [x, y];
        if (s.id === 'curve') { s.p[1] = [a0[0] + (x - a0[0]) / 3, a0[1] + (y - a0[1]) / 3]; s.p[2] = [a0[0] + 2 * (x - a0[0]) / 3, a0[1] + 2 * (y - a0[1]) / 3]; }
      } else { let x1 = q.x, y1 = q.y; if (p.shift) { const m = Math.max(Math.abs(x1 - s.x0), Math.abs(y1 - s.y0)); x1 = s.x0 + Math.sign(x1 - s.x0 || 1) * m; y1 = s.y0 + Math.sign(y1 - s.y0 || 1) * m; } s.x1 = x1; s.y1 = y1; }
    } else if (d.what === 'c2' || d.what === 'c3') this.bend(q);
    else if (d.what[0] === 'p') s.p[+d.what.slice(1)] = [q.x, q.y];
    else if (d.what === 'move') { const dx = q.x - d.p0.x, dy = q.y - d.p0.y, s0 = d.s0; if (s.p) s.p = s0.p.map(([x, y]) => [x + dx, y + dy]); else { s.x0 = s0.x0 + dx; s.x1 = s0.x1 + dx; s.y0 = s0.y0 + dy; s.y1 = s0.y1 + dy; } }
    else if (d.what === 'rot') { const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2; let a = Math.atan2(q.y - cy, q.x - cx) * 180 / Math.PI + 90; if (p.shift) a = Math.round(a / 15) * 15; s.angle = norm180(a); }
    else { // box handles (the shape is not turned: handles of a turned shape are only for moving and turning)
      const s0 = d.s0; let L = Math.min(s0.x0, s0.x1), R = Math.max(s0.x0, s0.x1), T = Math.min(s0.y0, s0.y1), B = Math.max(s0.y0, s0.y1);
      if (d.what.includes('w')) L = q.x; if (d.what.includes('e')) R = q.x; if (d.what.includes('n')) T = q.y; if (d.what.includes('s')) B = q.y;
      s.x0 = L; s.x1 = R; s.y0 = T; s.y1 = B;
    }
    this.app.view.invalidate(); this.app.view.drawOverlay();
  }
  up() {
    const s = this.s, d = this.drag; this.drag = null; if (!s || !d) return;
    if (d.what === 'new' && s.id === 'polygon') { if (s.p.length === 2 && Math.hypot(s.p[1][0] - s.p[0][0], s.p[1][1] - s.p[0][1]) * this.app.view.zoom < 3) s.p.pop(); return; } // a click (no drag) starts with one corner
    if (d.what === 'new') {
      const z = this.app.view.zoom, tiny = s.p ? Math.hypot(s.p.at(-1)[0] - s.p[0][0], s.p.at(-1)[1] - s.p[0][1]) * z < 3 : Math.abs(s.x1 - s.x0) * z < 3 && Math.abs(s.y1 - s.y0) * z < 3;
      if (tiny) { this.s = null; this.detach(); this.app.onShapeEdit?.(false); this.app.view.drawOverlay(); return; }
    }
    this.app.view.drawOverlay();
  }
  dblclick(p) {
    const s = this.s;
    if (s?.id === 'polygon' && !s.closed) { s.p.pop(); if (s.p.length > 2) s.closed = true; this.app.view.invalidate(); this.app.view.drawOverlay(); return; }
    if (!s && p) { const l = this.shapeLayerAt(p); if (l) this.reedit(l); } // a double click on a shape layer edits it again
  }
  // The top shape layer with ink under the point p; else the top one whose box holds p (an outline has no ink inside); else null.
  shapeLayerAt(p) {
    const ls = this.app.doc.layers, inBox = l => p.x >= l.x && p.y >= l.y && p.x < l.x + l.width && p.y < l.y + l.height;
    for (let i = ls.length - 1; i >= 0; i--) { const l = ls[i]; if (l.shape && l.visible && inBox(l) && l.data[((Math.floor(p.y) - l.y) * l.width + (Math.floor(p.x) - l.x)) * 4 + 3] > 8) return l; }
    for (let i = ls.length - 1; i >= 0; i--) { const l = ls[i]; if (l.shape && l.visible && inBox(l)) return l; }
    return null;
  }
  // Opens the shape of a shape layer for editing again (geometry, fill, stroke); Done puts it back into the same layer.
  reedit(layer) {
    const app = this.app; if (!layer?.shape) return false;
    this.commit();
    const i = app.doc.layers.indexOf(layer); if (i < 0) return false;
    app.setActive(i);
    this.s = JSON.parse(JSON.stringify(layer.shape)); this.editing = layer; app.view.hideLayer = layer;
    this.attach(); app.view.drawOverlay();
    return true;
  }
  endEditing() { if (this.editing) { this.editing = null; this.app.view.hideLayer = null; } }
  handles() {
    const s = this.s; if (!s) return {};
    if (s.p) return Object.fromEntries(s.p.map((q, k) => ['p' + k, q]));
    const b = { x: Math.min(s.x0, s.x1), y: Math.min(s.y0, s.y1), w: Math.abs(s.x1 - s.x0), h: Math.abs(s.y1 - s.y0) };
    const hs = selHandles(b); hs.rot = [b.x + b.w / 2, b.y - 24 / this.app.view.zoom];
    if (s.angle) { const cx = b.x + b.w / 2, cy = b.y + b.h / 2, a = s.angle * Math.PI / 180; for (const k in hs) { const [x, y] = hs[k]; hs[k] = [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]; } }
    return hs;
  }
  hit(p) {
    const s = this.s, lim = (HANDLE + 4) / this.app.view.zoom;
    for (const [k, [x, y]] of Object.entries(this.handles())) if (Math.abs(p.x - x) <= lim && Math.abs(p.y - y) <= lim) { if (s.angle && k !== 'rot' && k[0] !== 'p') continue; return k; }
    const b = shapeBounds(s);
    return p.x >= b.x && p.y >= b.y && p.x <= b.x + b.w && p.y <= b.y + b.h ? 'move' : null;
  }
  hover(p) { if (!this.s) return; const h = this.hit(p); this.app.view.stage.style.cursor = !h ? '' : h === 'move' ? 'move' : h === 'rot' ? 'grab' : h[0] === 'p' ? 'pointer' : cursorFor(h, this.s.angle || 0); }
  restyle(patch) { if (!this.s) return; Object.assign(this.s, patch); this.app.view.invalidate(); }
  commit() {
    const s = this.s; if (!s) return;
    this.s = null; this.detach(); this.app.onShapeEdit?.(false);
    if (s.id === 'polygon' && s.p.length < 2) { this.endEditing(); this.app.view.invalidate(); return; }
    if (this.editing) { // a shape layer being edited again: the same layer gets the new picture and settings, in one undo step
      const L = this.editing, app = this.app, r = renderShape(s); this.endEditing();
      app.beginStep('Edit shape', false); app.history.saveStructure();
      Object.assign(L, { x: r.x, y: r.y, width: r.img.width, height: r.img.height, data: r.img.data, shape: JSON.parse(JSON.stringify(s)) });
      app.endStep(); app.view.invalidate(); return;
    }
    const r = renderShape(s), app = this.app, name = SHAPES.find(x => x.id === s.id)?.name || 'Shape';
    if (app.advanced && app.opts.shapeLayers) { app.addLayer(createLayer(r.img.width, r.img.height, { name, x: r.x, y: r.y, data: r.img.data }), { shape: s }, name); return; }
    app.pasteInto(r, name);
  }
  cancel() { this.s = null; this.detach(); this.endEditing(); this.app.onShapeEdit?.(false); this.app.view.invalidate(); this.app.view.drawOverlay(); }
  key(e) {
    const s = this.s; if (!s) return false;
    if (e.key === 'Enter') { if (s.id === 'polygon' && !s.closed && s.p.length > 2) { s.closed = true; this.app.view.invalidate(); this.app.view.drawOverlay(); } else this.commit(); return true; }
    if (e.key === 'Escape') { this.cancel(); return true; }
    return false;
  }
  deactivate() { this.commit(); }
  overlay(o, v) {
    const s = this.s; if (!s) return;
    const dpr = v.dpr; o.lineWidth = dpr; o.strokeStyle = '#1a73e8';
    if (!s.p) {
      const b = { x: Math.min(s.x0, s.x1), y: Math.min(s.y0, s.y1), w: Math.abs(s.x1 - s.x0), h: Math.abs(s.y1 - s.y0) };
      o.setLineDash([4 * dpr, 3 * dpr]); o.save();
      if (s.angle) { const cx = v.sx(b.x + b.w / 2), cy = v.sy(b.y + b.h / 2); o.translate(cx, cy); o.rotate(s.angle * Math.PI / 180); o.translate(-cx, -cy); }
      o.strokeRect(v.sx(b.x), v.sy(b.y), b.w * v.zoom * dpr, b.h * v.zoom * dpr); o.restore(); o.setLineDash([]);
    }
    if (s.id === 'curve' && s.phase < 3 && this.drag) return;
    for (const [k, [x, y]] of Object.entries(this.handles())) { const X = v.sx(x), Y = v.sy(y), r = (HANDLE - 1) * dpr; o.fillStyle = k === 'rot' ? '#1a73e8' : '#fff'; o.beginPath(); if (k === 'rot' || k[0] === 'p') o.arc(X, Y, r + dpr, 0, Math.PI * 2); else o.rect(X - r, Y - r, 2 * r, 2 * r); o.fill(); o.stroke(); }
  }
}

/* ----- gradient ----- */
export class GradientTool extends Tool {
  down(p) { if (p.alt) { this.app.pickColor(p, p.right ? 'bg' : 'fg'); return; } this.g = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; }
  move(p) {
    if (!this.g) return;
    let x = p.x, y = p.y;
    if (p.shift) { const a = Math.round(Math.atan2(y - this.g.y0, x - this.g.x0) / (Math.PI / 4)) * Math.PI / 4, r = Math.hypot(x - this.g.x0, y - this.g.y0); x = this.g.x0 + Math.cos(a) * r; y = this.g.y0 + Math.sin(a) * r; }
    this.g.x1 = x; this.g.y1 = y; this.app.view.drawOverlay();
  }
  up() { const g = this.g; this.g = null; if (!g) return; if (Math.hypot(g.x1 - g.x0, g.y1 - g.y0) < 1) { this.app.view.drawOverlay(); return; } this.app.fillGradient(g); }
  cancelDrag() { this.g = null; this.app.view.drawOverlay(); }
  overlay(o, v) {
    const g = this.g; if (!g) return;
    o.strokeStyle = '#fff'; o.lineWidth = 3 * v.dpr; o.beginPath(); o.moveTo(v.sx(g.x0), v.sy(g.y0)); o.lineTo(v.sx(g.x1), v.sy(g.y1)); o.stroke();
    o.strokeStyle = '#000'; o.lineWidth = v.dpr; o.stroke();
    for (const [x, y] of [[g.x0, g.y0], [g.x1, g.y1]]) { o.fillStyle = '#fff'; o.beginPath(); o.arc(v.sx(x), v.sy(y), 4 * v.dpr, 0, Math.PI * 2); o.fill(); o.stroke(); }
  }
}

/* ----- crop with rotation and aspect ratio ----- */
export class CropTool extends Tool {
  activate() { const d = this.app.doc, b = this.app.sel ? maskBounds(this.app.sel) : null; this.c = b ? { x: b.x, y: b.y, w: b.w, h: b.h, angle: 0 } : { x: 0, y: 0, w: d.width, h: d.height, angle: 0 }; this.app.onCropChange?.(this.c); this.app.view.drawOverlay(); }
  ratio() { const r = this.app.opts.cropRatio || 'free'; if (r === 'free') return 0; if (r === 'original') return this.app.doc.width / this.app.doc.height; const [a, b] = r.split(':').map(Number); return a / b; }
  handles() {
    const c = this.c; if (!c) return {};
    const hs = selHandles(c); hs.rot = [c.x + c.w / 2, c.y - 24 / this.app.view.zoom];
    if (c.angle) { const cx = c.x + c.w / 2, cy = c.y + c.h / 2, a = c.angle * Math.PI / 180; for (const k in hs) { const [x, y] = hs[k]; hs[k] = [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]; } }
    return hs;
  }
  down(p) {
    const lim = (HANDLE + 4) / this.app.view.zoom, c = this.c;
    for (const [k, [x, y]] of Object.entries(this.handles())) if (Math.abs(p.x - x) <= lim && Math.abs(p.y - y) <= lim) { if (c.angle && k !== 'rot') continue; this.drag = { what: k, p0: p, c0: { ...c } }; return; }
    if (c && p.x >= c.x && p.y >= c.y && p.x <= c.x + c.w && p.y <= c.y + c.h) { this.drag = { what: 'move', p0: p, c0: { ...c } }; return; }
    this.drag = { what: 'new', p0: p, c0: { x: p.x, y: p.y, w: 0, h: 0, angle: 0 } };
  }
  move(p) {
    const d = this.drag; if (!d) return;
    const c0 = d.c0, R = this.ratio();
    let c;
    if (d.what === 'move') c = { ...c0, x: Math.round(c0.x + p.x - d.p0.x), y: Math.round(c0.y + p.y - d.p0.y) };
    else if (d.what === 'rot') { const cx = c0.x + c0.w / 2, cy = c0.y + c0.h / 2; let a = Math.atan2(p.y - cy, p.x - cx) * 180 / Math.PI + 90; if (p.shift) a = Math.round(a / 15) * 15; c = { ...c0, angle: norm180(a) }; }
    else {
      const w = d.what === 'new' ? 'se' : d.what;
      let L = c0.x, T = c0.y, Rt = c0.x + c0.w, B = c0.y + c0.h;
      if (d.what === 'new') { L = d.p0.x; T = d.p0.y; Rt = p.x; B = p.y; }
      else { if (w.includes('w')) L = p.x; if (w.includes('e')) Rt = p.x; if (w.includes('n')) T = p.y; if (w.includes('s')) B = p.y; }
      let W = Math.abs(Rt - L), H = Math.abs(B - T);
      if (R && W && H) { if (w === 'n' || w === 's') W = H * R; else if (w === 'e' || w === 'w') H = W / R; else if (W / H > R) H = W / R; else W = H * R; }
      const x = Rt >= L ? (w.includes('w') && d.what !== 'new' ? Rt - W : L) : L - W, y = B >= T ? (w.includes('n') && d.what !== 'new' ? B - H : T) : T - H;
      c = { x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(W)), h: Math.max(1, Math.round(H)), angle: c0.angle || 0 };
    }
    this.c = c; this.app.onCropChange?.(c); this.app.view.drawOverlay();
  }
  up() { this.drag = null; }
  key(e) { if (e.key === 'Enter') { this.apply(); return true; } if (e.key === 'Escape') { this.activate(); return true; } return false; }
  apply() { if (this.c && this.c.w >= 1 && this.c.h >= 1) this.app.cropTo(this.c); }
  overlay(o, v) {
    const c = this.c; if (!c) return;
    const dpr = v.dpr, cx = v.sx(c.x + c.w / 2), cy = v.sy(c.y + c.h / 2);
    o.save(); o.fillStyle = 'rgba(0,0,0,.45)';
    o.beginPath(); o.rect(0, 0, o.canvas.width, o.canvas.height);
    o.translate(cx, cy); o.rotate((c.angle || 0) * Math.PI / 180); o.translate(-cx, -cy);
    o.rect(v.sx(c.x), v.sy(c.y), c.w * v.zoom * dpr, c.h * v.zoom * dpr);
    o.fill('evenodd');
    o.strokeStyle = '#fff'; o.lineWidth = dpr; o.strokeRect(v.sx(c.x), v.sy(c.y), c.w * v.zoom * dpr, c.h * v.zoom * dpr);
    o.strokeStyle = 'rgba(255,255,255,.5)'; o.beginPath();
    for (const k of [1, 2]) { o.moveTo(v.sx(c.x + c.w * k / 3), v.sy(c.y)); o.lineTo(v.sx(c.x + c.w * k / 3), v.sy(c.y + c.h)); o.moveTo(v.sx(c.x), v.sy(c.y + c.h * k / 3)); o.lineTo(v.sx(c.x + c.w), v.sy(c.y + c.h * k / 3)); }
    o.stroke(); o.restore();
    o.strokeStyle = '#1a73e8'; o.lineWidth = dpr;
    for (const [k, [x, y]] of Object.entries(this.handles())) { if (c.angle && k !== 'rot') continue; const X = v.sx(x), Y = v.sy(y), r = (HANDLE - 1) * dpr; o.fillStyle = k === 'rot' ? '#1a73e8' : '#fff'; o.beginPath(); if (k === 'rot') o.arc(X, Y, r + dpr, 0, Math.PI * 2); else o.rect(X - r, Y - r, 2 * r, 2 * r); o.fill(); o.stroke(); }
    o.font = `${11 * dpr}px Segoe UI, sans-serif`; o.fillStyle = '#fff'; o.fillText(`${c.w} × ${c.h}${c.angle ? ' · ' + (+c.angle.toFixed(1)) + '°' : ''}`, v.sx(c.x) + 4 * dpr, v.sy(c.y + c.h) + 14 * dpr);
  }
}

/* ----- pen tool: paths that become selections, strokes or fills ----- */
// A path is { name, points, closed, op?, subs? }. The path object is its first sub-path; subs holds the others,
// [{ points, closed, op? }] (the holes of a traced selection, shapes combined with path operations). op says how a
// sub-path's area mixes with the ones before it: 'add' (the default), 'subtract', 'intersect' or 'exclude'.
// An anchor is { x, y, hx, hy, ix?, iy? }: (hx, hy) is its outgoing handle and (ix, iy) its incoming handle when that is
// not the mirror of the outgoing one (a corner with two handles, or a smooth point with handles of different lengths).
// Every change to the paths is one undo step (app.beginPathStep / endPathStep / pathStep, paint-layers.mjs).
export const subpathsOf = path => path ? [path, ...(path.subs || [])] : [];
export const handleIn = q => q.ix !== undefined ? [q.ix, q.iy] : [-(q.hx || 0), -(q.hy || 0)];
const cloneAnchor = q => { const c = { x: q.x, y: q.y, hx: q.hx || 0, hy: q.hy || 0 }; if (q.ix !== undefined) { c.ix = q.ix; c.iy = q.iy; } return c; };
const cloneSub = s => { const c = { points: s.points.map(cloneAnchor), closed: !!s.closed }; if (s.op && s.op !== 'add') c.op = s.op; return c; };
export function clonePath(p) { const c = { name: p.name, ...cloneSub(p) }; if (p.subs?.length) c.subs = p.subs.map(cloneSub); return c; }
// A copy of path p through the affine matrix m = [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y + f; paint-geom.mjs):
// the anchors move, the handles (offsets from their anchor) turn and stretch with it. For whole-picture changes (rotate, flip,
// resize, skew, crop, canvas size), so the paths stay on the same parts of the picture.
export function transformPath(p, m) {
  const c = clonePath(p), lin = (x, y) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
  for (const sp of subpathsOf(c)) for (const q of sp.points) {
    const x = q.x, y = q.y;
    q.x = m[0] * x + m[2] * y + m[4]; q.y = m[1] * x + m[3] * y + m[5];
    [q.hx, q.hy] = lin(q.hx, q.hy);
    if (q.ix !== undefined) [q.ix, q.iy] = lin(q.ix, q.iy);
  }
  return c;
}
export function newPathName(app, base = 'Path', bare = false) { const have = new Set(app.paths.map(p => p.name)); if (bare && !have.has(base)) return base; let n = bare ? 2 : 1; while (have.has(base + ' ' + n)) n++; return base + ' ' + n; }
export function removePath(app, path) { const i = app.paths.indexOf(path); if (i >= 0) app.paths.splice(i, 1); if (app.currentPath === path) app.currentPath = null; }
// The anchor of a path nearest to p within tol (document pixels): { s (sub-path), k (anchor) } or null
export function findAnchor(path, p, tol) {
  let best = null, bd = tol;
  subpathsOf(path).forEach((sp, s) => sp.points.forEach((q, k) => { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d <= bd) { bd = d; best = { s, k }; } }));
  return best;
}
export class PenTool extends Tool {
  down(p) {
    const app = this.app, z = app.view.zoom, now = performance.now(), last = this.lastAdd;
    this.lastAdd = null;
    let path = app.currentPath;
    if (path && !path.closed && path.points.length) {
      const pts = path.points, f = pts[0], q = pts.at(-1);
      // the second click of a double-click adds nothing: the double-click finishes the path
      if (last && now - last < 450 && Math.hypot(p.x - q.x, p.y - q.y) * z < 5) return;
      if (pts.length > 2 && Math.hypot(p.x - f.x, p.y - f.y) * z < 8) { // the first point: close the path (a drag shapes the closing curve)
        app.beginPathStep('Close path'); path.closed = true; this.drag = { s: 0, k: 0, close: true };
        app.view.drawOverlay(); return;
      }
      app.beginPathStep('Add anchor point');
      pts.push({ x: p.x, y: p.y, hx: 0, hy: 0 });
      this.drag = { s: 0, k: pts.length - 1 };
    } else {
      const hit = path && findAnchor(path, p, 7 / z);
      if (hit) { app.beginPathStep('Move anchor point'); this.drag = { ...hit, edit: true }; return; } // a finished path: drag its anchors
      app.beginPathStep('New path');
      path = { name: newPathName(app), points: [{ x: p.x, y: p.y, hx: 0, hy: 0 }], closed: false };
      app.paths.push(path); app.currentPath = path;
      this.drag = { s: 0, k: 0 };
    }
    this.lastAdd = now;
    app.view.drawOverlay();
  }
  move(p) {
    const d = this.drag, path = this.app.currentPath; if (!d || !path) return;
    const q = subpathsOf(path)[d.s]?.points[d.k]; if (!q) return;
    if (d.edit) { q.x = p.x; q.y = p.y; }
    else {
      const hx = p.x - q.x, hy = p.y - q.y;
      if (d.close && !d.moved && Math.hypot(hx, hy) * this.app.view.zoom < 3) return; // a click on the first point keeps its handles
      d.moved = true;
      if (p.alt) { if (q.ix === undefined) { q.ix = -q.hx; q.iy = -q.hy; } } // Alt: only the outgoing handle moves (a corner)
      else { delete q.ix; delete q.iy; }
      q.hx = hx; q.hy = hy;
    }
    this.app.view.drawOverlay();
  }
  up() { if (this.drag) { this.drag = null; this.app.endPathStep(); } }
  cancelDrag() { if (this.drag) { this.drag = null; this.app.cancelPathStep(); } }
  dblclick() { const app = this.app, path = app.currentPath; if (path && !path.closed) { app.currentPath = null; app.refreshPanels(); app.view.drawOverlay(); } }
  key(e) {
    const app = this.app, path = app.currentPath;
    if (e.key === 'Enter' && path) { app.currentPath = null; app.refreshPanels(); app.view.drawOverlay(); return true; }
    if (e.key === 'Escape' && path) { if (!path.closed && path.points.length < 2) app.pathStep('Delete path', () => removePath(app, path)); app.currentPath = null; app.refreshPanels(); app.view.drawOverlay(); return true; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && path && !path.closed && !this.drag) { // the last anchor of the path being drawn
      app.pathStep('Delete anchor point', () => { path.points.pop(); if (!path.points.length) removePath(app, path); }); return true;
    }
    return false;
  }
  overlay(o, v) {
    const app = this.app, path = app.currentPath;
    drawPaths(o, v, app);
    const c = v.cursor, q = path && !path.closed && !this.drag ? path.points.at(-1) : null;
    if (q && c) { // the next segment, to where the pointer is
      o.save(); o.setTransform(...v.viewMatrix()); o.lineWidth = 1 / v.zoom; o.setLineDash([4 / v.zoom, 3 / v.zoom]); o.strokeStyle = '#1a73e8';
      o.beginPath(); o.moveTo(q.x, q.y); o.bezierCurveTo(q.x + q.hx, q.y + q.hy, c.x, c.y, c.x, c.y); o.stroke(); o.restore();
    }
  }
}
// Draws every path (the current one in blue, with its anchors). handles: 'all' (every anchor of the current path), or a
// Set of 's:k' keys whose handles show (the Direct selection tool); selected: a Set of 's:k' keys drawn filled.
// only: just the current path; anchors: false draws the lines alone (the path shown while another tool is in use)
export function drawPaths(o, v, app, { current = app.currentPath, handles = 'all', selected = null, only = false, anchors = true } = {}) {
  for (const path of only ? (current && app.paths.includes(current) ? [current] : []) : app.paths) {
    o.save(); o.setTransform(...v.viewMatrix()); o.lineWidth = (path === current ? 1.5 : 1.2) / v.zoom; o.strokeStyle = path === current ? '#1a73e8' : '#3a8';
    o.stroke(toPath2D(pathCommands(path))); o.restore();
  }
  if (!anchors || !current || !app.paths.includes(current)) return;
  const r = 3.5 * v.dpr, hr = 2.8 * v.dpr;
  subpathsOf(current).forEach((sp, s) => sp.points.forEach((q, k) => {
    const X = v.sx(q.x), Y = v.sy(q.y), key = s + ':' + k;
    if (handles === 'all' || handles?.has?.(key)) {
      const [ix, iy] = handleIn(q);
      for (const [dx, dy] of [[q.hx, q.hy], [ix, iy]]) {
        if (!dx && !dy) continue;
        const HX = v.sx(q.x + dx), HY = v.sy(q.y + dy);
        o.strokeStyle = '#1a73e8'; o.lineWidth = v.dpr; o.beginPath(); o.moveTo(X, Y); o.lineTo(HX, HY); o.stroke();
        o.fillStyle = '#1a73e8'; o.beginPath(); o.arc(HX, HY, hr, 0, Math.PI * 2); o.fill();
      }
    }
    o.fillStyle = selected?.has(key) ? '#1a73e8' : '#fff'; o.strokeStyle = '#1a73e8'; o.lineWidth = v.dpr;
    o.fillRect(X - r, Y - r, 2 * r, 2 * r); o.strokeRect(X - r, Y - r, 2 * r, 2 * r);
  }));
}
// A pen path as drawing commands, every sub-path (M ... C ... Z).
export function pathCommands(path) {
  const cmds = [];
  for (const sp of subpathsOf(path)) {
    const pts = sp.points;
    if (!pts?.length) continue;
    cmds.push(['M', pts[0].x, pts[0].y]);
    const seg = (a, b) => { const [ix, iy] = handleIn(b); cmds.push(['C', a.x + (a.hx || 0), a.y + (a.hy || 0), b.x + ix, b.y + iy, b.x, b.y]); };
    for (let k = 1; k < pts.length; k++) seg(pts[k - 1], pts[k]);
    if (sp.closed && pts.length > 1) { seg(pts.at(-1), pts[0]); cmds.push(['Z']); }
  }
  return cmds;
}
// The first sub-path as a polygon, and every sub-path as polygons (open ones are not closed here) in subpathsOf order.
export const pathPolygon = path => flattenPath(pathCommands(path), 0.35)[0] || [];
export const pathPolygons = (path, tol = 0.35) => subpathsOf(path).map(sp => sp.points?.length ? flattenPath(pathCommands({ points: sp.points, closed: sp.closed }), tol)[0] || [] : []);

export function makeTool(app, id) {
  const own = app.ext?.makeTool(id); // a feature's tool (ext/index.mjs)
  if (own) return own;
  if (['pencil', 'brush', 'eraser', ...RETOUCH].includes(id)) return new PaintTool(app, id);
  if (id === 'fill') return new FillTool(app, id);
  if (id === 'hand') return new HandTool(app, id);
  if (id.startsWith('select-') || id === 'wand') return new SelectTool(app, id);
  if (id === 'move') return new MoveTool(app, id);
  if (id === 'text') return new TextTool(app, id);
  if (id === 'line' || id === 'curve' || id === 'shape') return new ShapeTool(app, id);
  if (id === 'gradient') return new GradientTool(app, id);
  if (id === 'crop') return new CropTool(app, id);
  if (id === 'pen') return new PenTool(app, id);
  return new PaintTool(app, 'brush');
}
