// Paint: the picture on screen. Layers are drawn from their pixel data through one cached canvas per layer (only the
// changed rectangles are uploaded), blended with canvas compositing, then the overlay (selection outline, handles, grid,
// guides) is drawn on a second canvas so it can animate without redrawing the layers. Rulers sit above and left.
//
// The view can be turned (rotated about the middle of the picture area) and mirrored without changing the picture. Three
// spaces: document pixels; view space (CSS px of the picture area before the turn: x * zoom + px); and the screen (CSS px
// of the picture area as shown). toDoc() and toScreen() go all the way, so tools never see the turn. sx() / sy() give view
// space in device pixels: the overlay context a tool draws on is already turned (and viewMatrix() includes the turn), so
// marks land in the right place. Other views of the same picture (Window > New view) are Views registered in `mirrors`:
// they share the layer caches and redraw when the picture changes.
import { compositeOp } from './paint-doc.mjs?v=87b894ff';
import { outline } from './paint-mask.mjs?v=f048b3f6';

export const ZOOMS = [0.01, 0.02, 0.03, 0.05, 0.0625, 0.1, 0.125, 0.167, 0.25, 0.333, 0.5, 0.667, 1, 1.5, 2, 3, 4, 5, 6, 8, 12, 16, 24, 32];
const BACKDROP = '#c9d3e2';
const RULER = 18;
const mul = (m1, m2) => [ // m1 first, then m2 (canvas setTransform order)
  m2[0] * m1[0] + m2[2] * m1[1], m2[1] * m1[0] + m2[3] * m1[1], m2[0] * m1[2] + m2[2] * m1[3], m2[1] * m1[2] + m2[3] * m1[3],
  m2[0] * m1[4] + m2[2] * m1[5] + m2[4], m2[1] * m1[4] + m2[3] * m1[5] + m2[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const normDeg = a => { a = ((a + 180) % 360 + 360) % 360 - 180; return Math.abs(a) < 1e-9 ? 0 : a === -180 ? 180 : a; };

export class View {
  constructor(app, wrap) {
    this.app = app; this.wrap = wrap;
    this.stage = wrap.querySelector('.pt-stage');
    this.cv = this.stage.querySelector('.pt-cv'); this.ctx = this.cv.getContext('2d');
    this.ov = this.stage.querySelector('.pt-ov'); this.octx = this.ov.getContext('2d');
    this.rh = wrap.querySelector('.pt-ruler-h'); this.rv = wrap.querySelector('.pt-ruler-v');
    this.comp = document.createElement('canvas'); this.tmp = document.createElement('canvas'); this.matte = document.createElement('canvas'); this.grp = document.createElement('canvas');
    this.zoom = 1; this.px = 0; this.py = 0; this.dpr = 1; this.W = 0; this.H = 0;
    this.caches = new WeakMap(); this.maskCaches = new WeakMap();
    this.showGrid = false; this.showRulers = false; this.guides = []; this.snap = true; this.gridStep = 0; // 0 = automatic
    this.channel = 'rgb'; // or 'r', 'g', 'b', 'a' (show one channel in grey)
    this.extras = new Map(); // layer -> [fn(ctx in document space)]
    this.overlays = new Set(); // fn(octx, view) in screen space (device pixels; use view.sx / view.sy)
    this.hideLayer = null; // a layer drawn only through its extras (while it is being transformed)
    this.rotatePreview = 0; // whole-picture rotation preview (degrees) while the Rotate dialog is open
    this.rot = 0; this.flipped = false; // the view turned (degrees, clockwise) and mirrored; the picture itself is unchanged
    this.mirrors = new Set(); // other views of this picture (they redraw when it changes)
    this.ants = null; this.antsKey = null; this.antsPhase = 0;
    this.cursor = null; // document point under the pointer (rulers mark it)
    this.raf = 0; this.oraf = 0;
    this.checker = null;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.stage);
    this.antsTimer = setInterval(() => { if (this.ants && this.app.dialog.open) { this.antsPhase = (this.antsPhase + 1) % 8; this.drawOverlay(); } }, 140);
    this.resize();
  }
  destroy() { this.ro.disconnect(); clearInterval(this.antsTimer); cancelAnimationFrame(this.raf); cancelAnimationFrame(this.oraf); }
  get doc() { return this.app.doc; }
  // The zoom, the scroll position or the turn changed (the status bar, the navigator and the text box follow).
  changed() { this.app.onView?.(); }
  // A redraw of this view only (zoom, scroll, turn); invalidate() is for changes of the picture and redraws every view.
  schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => this.render()); }
  resize() {
    const r = this.stage.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    if (W === this.W && H === this.H && dpr === this.dpr) return;
    const first = !this.W;
    this.W = W; this.H = H; this.dpr = dpr;
    for (const c of [this.cv, this.ov, this.comp, this.tmp, this.matte, this.grp]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    if (this.showRulers) this.sizeRulers();
    if (first || this.fitted) this.fit(); else this.clampPan();
    this.schedule();
  }
  sizeRulers() {
    const r = this.stage.getBoundingClientRect(), d = this.dpr;
    this.rh.width = Math.round(r.width * d); this.rh.height = RULER * d;
    this.rv.width = RULER * d; this.rv.height = Math.round(r.height * d);
  }
  setRulers(on) { this.showRulers = on; this.wrap.classList.toggle('pt-rulers-on', on); requestAnimationFrame(() => { this.resize(); this.sizeRulers(); this.drawOverlay(); }); }
  /* ---------- coordinates ---------- */
  get turned() { return !!(this.rot || this.flipped); }
  // screen (CSS px in the picture area) -> view space, and back: the view turns about the middle of the picture area,
  // mirrored first (screen = centre + turn(mirror(view - centre)))
  toView(x, y) {
    if (!this.turned) return { x, y };
    const cx = this.W / 2, cy = this.H / 2, r = -this.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), dx = x - cx, dy = y - cy;
    const u = dx * c - dy * s, v = dx * s + dy * c;
    return { x: cx + (this.flipped ? -u : u), y: cy + v };
  }
  fromView(x, y) {
    if (!this.turned) return { x, y };
    const cx = this.W / 2, cy = this.H / 2, r = this.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), u = this.flipped ? cx - x : x - cx, v = y - cy;
    return { x: cx + u * c - v * s, y: cy + u * s + v * c };
  }
  toDoc(clientX, clientY) {
    const r = this.stage.getBoundingClientRect();
    if (!this.turned) return { x: (clientX - r.left - this.px) / this.zoom, y: (clientY - r.top - this.py) / this.zoom };
    const v = this.toView(clientX - r.left, clientY - r.top);
    return { x: (v.x - this.px) / this.zoom, y: (v.y - this.py) / this.zoom };
  }
  toScreen(x, y) { return this.turned ? this.fromView(x * this.zoom + this.px, y * this.zoom + this.py) : { x: x * this.zoom + this.px, y: y * this.zoom + this.py }; }
  // view-space position of a document point in device pixels (for overlay drawing: the overlay context is turned with the view)
  sx(x) { return (x * this.zoom + this.px) * this.dpr; }
  sy(y) { return (y * this.zoom + this.py) * this.dpr; }
  // view space -> screen in device pixels (identity unless the view is turned)
  turnMatrix() {
    if (!this.turned) return [1, 0, 0, 1, 0, 0];
    const r = this.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), f = this.flipped ? -1 : 1, cx = this.W * this.dpr / 2, cy = this.H * this.dpr / 2;
    const a = c * f, b = s * f, cc = -s, d = c;
    return [a, b, cc, d, cx - a * cx - cc * cy, cy - b * cx - d * cy];
  }
  // document -> screen in device pixels
  viewMatrix() { const z = this.zoom * this.dpr, m = [z, 0, 0, z, this.px * this.dpr, this.py * this.dpr]; return this.turned ? mul(m, this.turnMatrix()) : m; }
  // The part of the picture on screen (document pixels, a box around it when the view is turned).
  visibleRect() {
    const pts = [[0, 0], [this.W, 0], [this.W, this.H], [0, this.H]].map(([x, y]) => { const v = this.toView(x, y); return [(v.x - this.px) / this.zoom, (v.y - this.py) / this.zoom]; });
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, corners: pts };
  }
  /* ---------- turning the view ---------- */
  // Turns the view to deg (clockwise) and mirrors it or not; the picture point in the middle of the window stays there.
  setTurn(deg, flipped = this.flipped) {
    deg = normDeg(Number(deg) || 0); flipped = !!flipped;
    if (deg === this.rot && flipped === this.flipped) return;
    this.rot = deg; this.flipped = flipped; // the zoom stays (as in Photoshop); the picture keeps its place in the middle
    this.clampPan(); this.schedule(); this.drawOverlay(); this.changed();
  }
  // Puts document point (x, y) in the middle of the window.
  centerOn(x, y) {
    this.px = this.W / 2 - x * this.zoom; this.py = this.H / 2 - y * this.zoom; this.fitted = false;
    this.clampPan(); this.schedule(); this.changed();
  }
  // size of a w x h box on screen when the view is turned
  turnedSize(w, h) { if (!this.rot) return [w, h]; const r = this.rot * Math.PI / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r)); return [w * c + h * s, w * s + h * c]; }
  /* ---------- zoom and pan ---------- */
  // cx, cy: the point that stays put (screen CSS px in the picture area; the middle by default)
  zoomTo(z, cx = this.W / 2, cy = this.H / 2) {
    z = Math.max(ZOOMS[0], Math.min(ZOOMS.at(-1), z));
    if (this.turned) ({ x: cx, y: cy } = this.toView(cx, cy));
    const dx = (cx - this.px) / this.zoom, dy = (cy - this.py) / this.zoom;
    this.zoom = z; this.px = cx - dx * z; this.py = cy - dy * z; this.fitted = false;
    this.clampPan(); this.schedule(); this.changed();
  }
  zoomStep(dir, cx, cy) {
    const z = this.zoom;
    const next = dir > 0 ? ZOOMS.find(v => v > z * 1.001) : [...ZOOMS].reverse().find(v => v < z / 1.001);
    if (next) this.zoomTo(next, cx, cy);
  }
  fit() {
    const d = this.doc; if (!d || !this.W) return;
    const [w, h] = this.turnedSize(d.width, d.height);
    const z = Math.min(1, (this.W - 24) / w, (this.H - 24) / h);
    this.zoom = Math.max(ZOOMS[0], z); this.px = (this.W - d.width * this.zoom) / 2; this.py = (this.H - d.height * this.zoom) / 2;
    this.fitted = true; this.schedule(); this.changed();
  }
  actual() { this.zoomTo(1); }
  // View > Zoom to selection: rectangle r (document pixels) fills the window, centred
  fitRect(r) {
    if (!r || !this.W) return this.fit();
    const [w, h] = this.turnedSize(r.w, r.h);
    this.zoom = Math.max(ZOOMS[0], Math.min(ZOOMS.at(-1), (this.W - 24) / w, (this.H - 24) / h));
    this.px = this.W / 2 - (r.x + r.w / 2) * this.zoom; this.py = this.H / 2 - (r.y + r.h / 2) * this.zoom;
    this.fitted = false; this.clampPan(); this.schedule(); this.changed();
  }
  // dx, dy: screen CSS px (the picture follows the pointer also when the view is turned)
  panBy(dx, dy) {
    if (this.turned) { const v = this.toView(this.W / 2 + dx, this.H / 2 + dy); dx = v.x - this.W / 2; dy = v.y - this.H / 2; }
    this.px += dx; this.py += dy; this.fitted = false; this.clampPan(); this.schedule(); this.changed();
  }
  // keep at least part of the picture on screen
  clampPan() {
    const d = this.doc; if (!d) return;
    if (this.turned) return this.clampTurned();
    const w = d.width * this.zoom, h = d.height * this.zoom, m = 40;
    // smaller than the view: stays fully inside it; bigger: its edges may come in by a margin only
    this.px = w <= this.W ? Math.min(Math.max(this.px, 0), this.W - w) : Math.min(m, Math.max(this.W - w - m, this.px));
    this.py = h <= this.H ? Math.min(Math.max(this.py, 0), this.H - h) : Math.min(m, Math.max(this.H - h - m, this.py));
  }
  // the same rule for the turned picture's box on screen
  clampTurned() {
    const d = this.doc, m = 40, pts = [[0, 0], [d.width, 0], [d.width, d.height], [0, d.height]].map(([x, y]) => this.fromView(x * this.zoom + this.px, y * this.zoom + this.py));
    const x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y)), w = x1 - x0, h = y1 - y0;
    const nx = w <= this.W ? Math.min(Math.max(x0, 0), this.W - w) : Math.min(m, Math.max(this.W - w - m, x0));
    const ny = h <= this.H ? Math.min(Math.max(y0, 0), this.H - h) : Math.min(m, Math.max(this.H - h - m, y0));
    if (Math.abs(nx - x0) < 1e-9 && Math.abs(ny - y0) < 1e-9) return;
    const v = this.toView(this.W / 2 + nx - x0, this.H / 2 + ny - y0);
    this.px += v.x - this.W / 2; this.py += v.y - this.H / 2;
  }
  /* ---------- caches ---------- */
  cacheOf(l) {
    let c = this.caches.get(l);
    if (!c || c.data !== l.data || c.w !== l.width || c.h !== l.height) {
      const canvas = c?.canvas || document.createElement('canvas');
      canvas.width = Math.max(1, l.width); canvas.height = Math.max(1, l.height);
      c = { canvas, ctx: canvas.getContext('2d'), data: l.data, w: l.width, h: l.height, img: l.width && l.height ? new ImageData(l.data, l.width, l.height) : null, dirty: { x: 0, y: 0, w: l.width, h: l.height } };
      this.caches.set(l, c);
    }
    if (c.dirty && c.img) {
      const d = c.dirty, x = Math.max(0, d.x), y = Math.max(0, d.y), w = Math.min(c.w, d.x + d.w) - x, h = Math.min(c.h, d.y + d.h) - y;
      if (w > 0 && h > 0) c.ctx.putImageData(c.img, 0, 0, x, y, w, h);
      c.dirty = null;
    }
    return c;
  }
  maskCacheOf(m) {
    let c = this.maskCaches.get(m);
    if (!c || c.data !== m.data || c.w !== m.width || c.h !== m.height) {
      const canvas = c?.canvas || document.createElement('canvas');
      canvas.width = Math.max(1, m.width); canvas.height = Math.max(1, m.height);
      c = { canvas, ctx: canvas.getContext('2d'), data: m.data, w: m.width, h: m.height, rgba: new ImageData(Math.max(1, m.width), Math.max(1, m.height)), dirty: { x: 0, y: 0, w: m.width, h: m.height } };
      this.maskCaches.set(m, c);
    }
    if (c.dirty) {
      const d = c.dirty, x0 = Math.max(0, d.x), y0 = Math.max(0, d.y), x1 = Math.min(c.w, d.x + d.w), y1 = Math.min(c.h, d.y + d.h), A = c.rgba.data, M = m.data;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) A[(j * c.w + i) * 4 + 3] = M[j * c.w + i];
      if (x1 > x0 && y1 > y0) c.ctx.putImageData(c.rgba, 0, 0, x0, y0, x1 - x0, y1 - y0);
      c.dirty = null;
    }
    return c;
  }
  // Marks a changed rectangle (document pixels) of a layer, a layer mask or the selection, and schedules a redraw (of every
  // view of the picture: the other views share the caches).
  invalidate(target, r) {
    if (target) {
      const isMask = target.data && target.data.length === target.width * target.height && target !== this.app.sel;
      const map = isMask ? this.maskCaches : this.caches, c = map.get(target);
      if (c) {
        const lr = r ? { x: Math.floor(r.x - (target.x || 0)), y: Math.floor(r.y - (target.y || 0)), w: Math.ceil(r.w) + 1, h: Math.ceil(r.h) + 1 } : { x: 0, y: 0, w: target.width, h: target.height };
        c.dirty = !c.dirty ? lr : unite(c.dirty, lr);
      }
      if (target === this.app.sel) this.selChanged();
    }
    if (!this.raf) this.raf = requestAnimationFrame(() => this.render());
    for (const m of this.mirrors) m.schedule();
  }
  invalidateAll() { for (const l of this.doc.layers) { this.invalidate(l); if (l.mask) this.invalidate(l.mask); } }
  selChanged() { this.antsKey = null; this.quickCache = null; this.drawOverlay(); this.app.ext?.emit('selection'); for (const m of this.mirrors) m.selChanged(); }
  /* ---------- drawing ---------- */
  render() {
    this.raf = 0;
    const d = this.doc; if (!d || !this.W) return;
    if (this.turned) return this.renderTurned();
    const ctx = this.ctx, dpr = this.dpr, z = this.zoom, cw = this.cv.width, ch = this.cv.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = BACKDROP; ctx.fillRect(0, 0, cw, ch);
    const rot = this.rotatePreview;
    ctx.save();
    if (rot) { const [cx, cy] = [this.sx(d.width / 2), this.sy(d.height / 2)]; ctx.translate(cx, cy); ctx.rotate(rot * Math.PI / 180); ctx.translate(-cx, -cy); }
    const x0 = this.sx(0), y0 = this.sy(0), x1 = this.sx(d.width), y1 = this.sy(d.height);
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 6 * dpr; ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.shadowColor = 'transparent';
    if (!this.checker) this.checker = makeChecker(ctx, Math.round((this.checkerSize || 8) * dpr)); // (checkerSize, gridColor: paint.setViewOptions)
    ctx.fillStyle = this.checker; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // all layers into the composite (transparent), then onto the checkerboard
    const c = this.comp.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, cw, ch);
    c.save(); c.beginPath(); c.rect(x0, y0, x1 - x0, y1 - y0); c.clip();
    const smooth = z < 1;
    c.imageSmoothingEnabled = smooth; if (smooth) c.imageSmoothingQuality = 'high';
    drawLayers(this, c, d.layers, this.viewMatrix(), { tmp: this.tmp, matte: this.matte, grp: this.grp, w: cw, h: ch, hide: this.hideLayer, extras: this.extras });
    c.restore();
    if (this.channel !== 'rgb') showChannel(c, x0, y0, x1, y1, cw, ch, this.channel);
    ctx.drawImage(this.comp, 0, 0);
    if (this.app.quickMask) this.drawQuickMask(ctx);
    ctx.restore();
    this.drawOverlay();
  }
  // The same with the view turned or mirrored: the layers are drawn straight through the turned matrix (so the corners of
  // the window show the picture too), the paper and the checkerboard are the turned picture rectangle.
  renderTurned() {
    const d = this.doc, ctx = this.ctx, dpr = this.dpr, z = this.zoom, cw = this.cv.width, ch = this.cv.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = BACKDROP; ctx.fillRect(0, 0, cw, ch);
    let m = this.viewMatrix();
    if (this.rotatePreview) { const r = this.rotatePreview * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), hx = d.width / 2, hy = d.height / 2; m = mul([c, s, -s, c, hx - c * hx + s * hy, hy - s * hx - c * hy], m); }
    // the picture rectangle on screen, k device pixels inside (k < 0: outside). The paper and checkerboard stay a pixel
    // inside and the layers are clipped a pixel outside, so the slanting edges show the picture over the backdrop only.
    const rect = k => { const e = k / (z * dpr), p = new Path2D(), pts = [[e, e], [d.width - e, e], [d.width - e, d.height - e], [e, d.height - e]].map(([x, y]) => at(m, x, y)); pts.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); return { p, pts }; };
    const paper = rect(Math.min(1, d.width * z * dpr / 4, d.height * z * dpr / 4)).p, q = rect(0).pts;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 6 * dpr; ctx.fillStyle = '#fff'; ctx.fill(paper); ctx.restore();
    if (!this.checker) this.checker = makeChecker(ctx, Math.round(8 * dpr));
    ctx.fillStyle = this.checker; ctx.fill(paper);
    const c = this.comp.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, cw, ch);
    c.save(); c.clip(rect(-1).p);
    const smooth = z < 1 || (this.rot % 90 !== 0 && z < 3); // a turned picture is drawn smooth until its pixels are big squares
    c.imageSmoothingEnabled = smooth; if (smooth) c.imageSmoothingQuality = 'high';
    drawLayers(this, c, d.layers, m, { tmp: this.tmp, matte: this.matte, grp: this.grp, w: cw, h: ch, hide: this.hideLayer, extras: this.extras });
    c.restore();
    if (this.channel !== 'rgb') { const xs = q.map(p => p[0]), ys = q.map(p => p[1]); showChannel(c, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), cw, ch, this.channel); }
    ctx.drawImage(this.comp, 0, 0);
    if (this.app.quickMask) this.drawQuickMask(ctx);
    this.drawOverlay();
  }
  drawQuickMask(ctx) {
    const s = this.app.sel, d = this.doc;
    if (!this.quickCache) {
      const cv = document.createElement('canvas'); cv.width = d.width; cv.height = d.height;
      const g = cv.getContext('2d'), img = g.createImageData(d.width, d.height), A = img.data;
      for (let p = 0, n = d.width * d.height; p < n; p++) { const v = s ? 255 - s.data[p] : 0; A[p * 4] = 255; A[p * 4 + 3] = v >> 1; }
      g.putImageData(img, 0, 0); this.quickCache = cv;
    }
    ctx.save(); ctx.setTransform(...this.viewMatrix()); ctx.imageSmoothingEnabled = this.zoom < 1; ctx.drawImage(this.quickCache, 0, 0); ctx.restore();
  }
  drawOverlay() {
    for (const m of this.mirrors) m.drawOverlay();
    if (this.oraf) return;
    this.oraf = requestAnimationFrame(() => { this.oraf = 0; this.paintOverlay(); });
  }
  paintOverlay() {
    const o = this.octx, d = this.doc, dpr = this.dpr; if (!d) return;
    o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, this.ov.width, this.ov.height);
    const turned = this.turned;
    if (turned) o.setTransform(...this.turnMatrix()); // marks are drawn in view space; the context turns them with the picture
    if (this.showGrid) this.drawGrid(o);
    // selection outline (marching ants)
    const s = this.app.sel;
    if (s && !this.app.quickMask && !this.app.float) {
      if (this.antsKey !== s) { this.antsKey = s; const segs = outline(s); this.ants = segs ? pathOf(segs) : boxPath(s); }
      if (this.ants) {
        o.save(); o.setTransform(...this.viewMatrix());
        o.lineWidth = dpr / (this.zoom * dpr); o.setLineDash([4 / this.zoom, 4 / this.zoom]);
        o.strokeStyle = '#fff'; o.lineDashOffset = 0; o.stroke(this.ants);
        o.strokeStyle = '#000'; o.lineDashOffset = (4 - (this.antsPhase % 8)) / this.zoom; o.stroke(this.ants);
        o.restore();
      }
    } else if (!s) { this.ants = null; this.antsKey = null; }
    // guides
    if (this.guides.length) {
      o.save(); o.strokeStyle = '#00b7ff'; o.lineWidth = dpr;
      const far = turned ? Math.hypot(this.ov.width, this.ov.height) : 0; // turned: long enough to cross the whole window
      for (const g of this.guides) { o.beginPath(); if (g.axis === 'x') { const x = Math.round(this.sx(g.pos)) + 0.5; o.moveTo(x, -far); o.lineTo(x, this.ov.height + far); } else { const y = Math.round(this.sy(g.pos)) + 0.5; o.moveTo(-far, y); o.lineTo(this.ov.width + far, y); } o.stroke(); }
      o.restore();
    }
    // the tool's own marks: the brush outline, the box being dragged, crop and shape handles, the pen path...
    const t = this.app.tool, oc = turned ? this.turnedContext() : o;
    if (t?.overlay) { o.save(); try { t.overlay(oc, this); } catch (e) { console.warn('[paint] tool overlay', e); } o.restore(); }
    for (const f of this.overlays) { o.save(); try { f(oc, this); } catch (e) { console.warn('[paint] overlay', e); } o.restore(); }
    if (this.showRulers) this.drawRulers();
  }
  // The overlay context for marks while the view is turned: a rectangle over the whole overlay canvas (the crop tool's
  // shade, for one) still covers the whole window, whose corners lie outside that rectangle in view space.
  turnedContext() {
    if (this._tctx) return this._tctx;
    const o = this.octx, ov = this.ov, fns = new Map(), view = this;
    const whole = f => (x, y, w, h) => {
      if (x !== 0 || y !== 0 || w !== ov.width || h !== ov.height) return f.call(o, x, y, w, h);
      const a = view.rot * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), hw = (c * w + s * h) / 2 + 2, hh = (s * w + c * h) / 2 + 2;
      return f.call(o, w / 2 - hw, h / 2 - hh, 2 * hw, 2 * hh);
    };
    return (this._tctx = new Proxy(o, {
      get(t, k) {
        const v = t[k]; if (typeof v !== 'function') return v;
        let f = fns.get(k); if (!f) fns.set(k, f = ['rect', 'fillRect', 'strokeRect', 'clearRect'].includes(k) ? whole(v) : v.bind(t));
        return f;
      },
      set(t, k, v) { t[k] = v; return true; },
    }));
  }
  gridSpacing() {
    if (this.gridStep) return this.gridStep;
    if (this.zoom >= 6) return 1;
    for (const s of [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024]) if (s * this.zoom >= 14) return s;
    return 2048;
  }
  drawGrid(o) {
    const d = this.doc, s = this.gridSpacing(), dpr = this.dpr;
    if (this.turned) { // the lines of the part on screen, across the whole picture height / width (the context turns them)
      const v = this.visibleRect(), x0 = Math.max(0, Math.floor(v.x / s) * s), x1 = Math.min(d.width, Math.ceil(v.x + v.w)), y0 = Math.max(0, Math.floor(v.y / s) * s), y1 = Math.min(d.height, Math.ceil(v.y + v.h));
      o.save(); o.lineWidth = 1; o.strokeStyle = this.zoom >= 6 && s === 1 ? 'rgba(128,128,128,.45)' : 'rgba(80,120,200,.35)';
      o.beginPath();
      for (let x = x0; x <= x1; x += s) { const X = this.sx(x); o.moveTo(X, this.sy(Math.max(0, y0))); o.lineTo(X, this.sy(y1)); }
      for (let y = y0; y <= y1; y += s) { const Y = this.sy(y); o.moveTo(this.sx(Math.max(0, x0)), Y); o.lineTo(this.sx(x1), Y); }
      o.stroke(); o.restore();
      return;
    }
    const x0 = Math.max(0, Math.floor(-this.px / this.zoom / s) * s), x1 = Math.min(d.width, Math.ceil((this.W - this.px) / this.zoom));
    const y0 = Math.max(0, Math.floor(-this.py / this.zoom / s) * s), y1 = Math.min(d.height, Math.ceil((this.H - this.py) / this.zoom));
    o.save(); o.lineWidth = 1; o.strokeStyle = this.gridColor || (this.zoom >= 6 && s === 1 ? 'rgba(128,128,128,.45)' : 'rgba(80,120,200,.35)');
    o.beginPath();
    for (let x = x0; x <= x1; x += s) { const X = Math.round(this.sx(x)) + 0.5; o.moveTo(X, Math.max(0, this.sy(0))); o.lineTo(X, Math.min(this.ov.height, this.sy(d.height))); }
    for (let y = y0; y <= y1; y += s) { const Y = Math.round(this.sy(y)) + 0.5; o.moveTo(Math.max(0, this.sx(0)), Y); o.lineTo(Math.min(this.ov.width, this.sx(d.width)), Y); }
    o.stroke(); o.restore();
    void dpr;
  }
  drawRulers() {
    const unit = this.app.units || 'px', res = this.doc.resolution || 96, per = unit === 'in' ? res : unit === 'cm' ? res / 2.54 : 1;
    for (const [cv, axis] of [[this.rh, 'x'], [this.rv, 'y']]) {
      const g = cv.getContext('2d'), dpr = this.dpr, len = axis === 'x' ? cv.width : cv.height;
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, cv.width, cv.height);
      g.fillStyle = '#555'; g.strokeStyle = '#888'; g.font = `${9 * dpr}px Segoe UI, sans-serif`; g.lineWidth = 1;
      const pxPerUnit = per * this.zoom * dpr; // device pixels per unit
      let step = 1; for (const s of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]) { step = s; if (s * pxPerUnit >= 50 * dpr) break; }
      if (unit !== 'px' && pxPerUnit * 0.5 >= 40 * dpr) step = 0.5;
      const off = (axis === 'x' ? this.px : this.py) * dpr, from = Math.floor(-off / pxPerUnit / step) * step, to = (len - off) / pxPerUnit;
      g.beginPath();
      for (let u = from; u <= to; u += step) {
        const p = Math.round(off + u * pxPerUnit) + 0.5;
        for (let k = 1; k < 5; k++) { const q = Math.round(off + (u + step * k / 5) * pxPerUnit) + 0.5; if (axis === 'x') { g.moveTo(q, RULER * dpr); g.lineTo(q, RULER * dpr * 0.72); } else { g.moveTo(RULER * dpr, q); g.lineTo(RULER * dpr * 0.72, q); } }
        if (axis === 'x') { g.moveTo(p, RULER * dpr); g.lineTo(p, 0); g.fillText(String(+u.toFixed(1)), p + 2 * dpr, 9 * dpr); }
        else { g.moveTo(RULER * dpr, p); g.lineTo(0, p); g.save(); g.translate(9 * dpr, p + 2 * dpr); g.rotate(Math.PI / 2); g.fillText(String(+u.toFixed(1)), 0, 0); g.restore(); }
      }
      g.stroke();
      if (this.cursor) {
        const p = axis === 'x' ? this.sx(this.cursor.x) : this.sy(this.cursor.y);
        g.strokeStyle = '#d00'; g.beginPath(); if (axis === 'x') { g.moveTo(p, 0); g.lineTo(p, RULER * dpr); } else { g.moveTo(0, p); g.lineTo(RULER * dpr, p); } g.stroke();
      }
    }
  }
  // Snaps a document point to guides, the grid and the picture edges (when snapping is on and they are within 6 screen px).
  snapPoint(p) {
    if (!this.snap) return p;
    const lim = 6 / this.zoom, out = { ...p };
    const tryAxis = (k, cands) => { let best = null; for (const c of cands) { const d = Math.abs(p[k] - c); if (d <= lim && (best === null || d < Math.abs(p[k] - best))) best = c; } if (best !== null) out[k] = best; };
    const d = this.doc, xs = [0, d.width, d.width / 2], ys = [0, d.height, d.height / 2];
    for (const g of this.guides) (g.axis === 'x' ? xs : ys).push(g.pos);
    if (this.showGrid) { const s = this.gridSpacing(); if (s > 1) { xs.push(Math.round(p.x / s) * s); ys.push(Math.round(p.y / s) * s); } }
    tryAxis('x', xs); tryAxis('y', ys);
    return out;
  }
  // A small copy of the composite (for thumbnails, the navigator and previews).
  thumbnail(maxSide) {
    const d = this.doc, k = Math.min(1, maxSide / Math.max(d.width, d.height));
    return composite(this, d.layers, { x: 0, y: 0, w: d.width, h: d.height }, { scale: k });
  }
}
const unite = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
function makeChecker(ctx, s) {
  const c = document.createElement('canvas'); c.width = c.height = s * 2;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, s * 2, s * 2); g.fillStyle = '#d6d6d6'; g.fillRect(0, 0, s, s); g.fillRect(s, s, s, s);
  return ctx.createPattern(c, 'repeat');
}
function pathOf(segs) { const p = new Path2D(); for (let k = 0; k < segs.length; k += 4) { p.moveTo(segs[k], segs[k + 1]); p.lineTo(segs[k + 2], segs[k + 3]); } return p; }
function boxPath(s) {
  let x0 = s.width, y0 = s.height, x1 = -1, y1 = -1;
  for (let j = 0; j < s.height; j++) for (let i = 0; i < s.width; i++) if (s.data[j * s.width + i] >= 128) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; y1 = j; }
  if (x1 < 0) return null;
  const p = new Path2D(); p.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1); return p;
}
// Shows one channel of the composite as grey (the Channels panel).
function showChannel(c, x0, y0, x1, y1, cw, ch, which) {
  const X = Math.max(0, Math.floor(x0)), Y = Math.max(0, Math.floor(y0)), w = Math.min(cw, Math.ceil(x1)) - X, h = Math.min(ch, Math.ceil(y1)) - Y;
  if (w <= 0 || h <= 0) return;
  const img = c.getImageData(X, Y, w, h), d = img.data, k = { r: 0, g: 1, b: 2, a: 3 }[which];
  for (let p = 0; p < d.length; p += 4) { const v = d[p + k]; d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255; }
  c.putImageData(img, X, Y);
}

/* ---------- drawing layers with canvas compositing (screen and full-size output share this) ---------- */
// m: document -> target matrix; o: { tmp, matte, grp (scratch canvases of the target size), w, h, hide, extras }
export function drawLayers(view, c, layers, m, o) {
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    if (l.clip && i > 0) continue; // drawn with the layer it is clipped to
    const clipped = [];
    for (let j = i + 1; j < layers.length && layers[j].clip; j++) clipped.push(layers[j]);
    if (!l.visible || l.opacity <= 0) continue;
    const live = clipped.filter(x => x.visible && x.opacity > 0);
    if (!live.length) { drawAny(view, c, l, m, o); continue; }
    const g = o.grp.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, o.grp.width, o.grp.height);
    g.imageSmoothingEnabled = c.imageSmoothingEnabled;
    drawAny(view, g, l, m, o, { opacity: 1, op: 'source-over' });
    for (const x of live) drawAny(view, g, x, m, o, { op: 'source-atop' });
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = l.opacity; c.globalCompositeOperation = compositeOp(l.blend);
    c.drawImage(o.grp, 0, 0);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }
}
// A feature's layer type draws itself (an adjustment layer, a smart object), also inside a clipping group (force: the group's op)
function drawAny(view, c, l, m, o, force) {
  const type = l.ext?.type ? view.app.ext?.layerType(l.ext.type) : null;
  if (!type) return drawLayer(view, c, l, m, o, force);
  try { type.draw(c, l, m, o, view, force || {}); } catch (e) { console.warn('[paint] layer type ' + l.ext.type, e); }
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
}
export function drawLayer(view, c, l, m, o, force = {}) {
  const op = force.op || compositeOp(l.blend), opacity = force.opacity ?? l.opacity;
  const extras = o.extras?.get(l), mask = l.mask && l.mask.enabled !== false ? l.mask : null;
  const styled = view.app.styled?.(l); // layer styles (shadow, glow, stroke...) drawn from their own render
  const fill = l.fill ?? 1;
  const src = o.hide === l ? null : view.cacheOf(l);
  if (!mask && !extras?.length && !styled && fill === 1) {
    c.setTransform(...m); c.globalAlpha = opacity; c.globalCompositeOperation = op;
    if (src) c.drawImage(src.canvas, l.x, l.y);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return;
  }
  const t = o.tmp.getContext('2d');
  t.setTransform(1, 0, 0, 1, 0, 0); t.globalAlpha = 1; t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, o.tmp.width, o.tmp.height);
  t.imageSmoothingEnabled = c.imageSmoothingEnabled;
  t.setTransform(...m);
  if (styled) t.drawImage(styled.canvas, styled.x, styled.y);
  if (src && (!styled || !styled.includesLayer)) { t.globalAlpha = fill; t.drawImage(src.canvas, l.x, l.y); t.globalAlpha = 1; }
  if (extras) for (const f of extras) { t.save(); f(t, view); t.restore(); }
  if (mask) {
    const mc = view.maskCacheOf(mask), g = o.matte.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, o.matte.width, o.matte.height);
    const bg = mask.background ?? 0;
    if (bg) { g.fillStyle = `rgba(0,0,0,${bg / 255})`; g.fillRect(0, 0, o.matte.width, o.matte.height); }
    g.setTransform(...m); g.clearRect(mask.x, mask.y, mask.width, mask.height); g.imageSmoothingEnabled = c.imageSmoothingEnabled;
    g.drawImage(mc.canvas, mask.x, mask.y);
    t.setTransform(1, 0, 0, 1, 0, 0); t.globalCompositeOperation = 'destination-in'; t.drawImage(o.matte, 0, 0); t.globalCompositeOperation = 'source-over';
  }
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = opacity; c.globalCompositeOperation = op;
  c.drawImage(o.tmp, 0, 0);
  c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
}
// The layers composed into a new canvas covering rect (document pixels), optionally scaled; background [r,g,b,a] or none.
export function composite(view, layers, rect, { scale = 1, background = null, extras = null } = {}) {
  const w = Math.max(1, Math.round(rect.w * scale)), hgt = Math.max(1, Math.round(rect.h * scale));
  const mk = () => { const c = document.createElement('canvas'); c.width = w; c.height = hgt; return c; };
  const lay = mk(), lg = lay.getContext('2d');
  lg.imageSmoothingEnabled = scale < 1; lg.imageSmoothingQuality = 'high';
  const scratch = { w, h: hgt, extras, get tmp() { return this._t ||= mk(); }, get matte() { return this._m ||= mk(); }, get grp() { return this._g ||= mk(); } }; // made only when needed
  drawLayers(view, lg, layers, [scale, 0, 0, scale, -rect.x * scale, -rect.y * scale], scratch);
  for (const k of ['_t', '_m', '_g']) if (scratch[k]) scratch[k].width = 0;
  if (!(background && background[3])) return lay;
  const out = mk(), g = out.getContext('2d');
  g.fillStyle = `rgba(${background[0]},${background[1]},${background[2]},${background[3] / 255})`; g.fillRect(0, 0, w, hgt);
  g.drawImage(lay, 0, 0); lay.width = 0;
  return out;
}
