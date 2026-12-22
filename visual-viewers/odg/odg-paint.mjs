// HMP drawing renderer: paints one drawing page (shapes, styles, text, pictures) onto a 2D canvas context.
// Written from the OASIS OpenDocument 1.3 specification (draw:, svg:, style:, fo:). Own MIT code. Works in workers.
import { len, pct, bool, angle, color, rgb, hex, mix, scaleColor, mul, ID, parseTransform } from './odg-style.mjs?v=cc63899f';
import { kids, kid, textOf } from './odg-xml.mjs';
import { parseSvgPath, parsePoints, bounds, toPath, mapOps, endTangents, makeEnv, runEnhancedPath, presetPath, PRESET_TEXT } from './odg-geom.mjs';
import { flatten, layout, paint as paintLines, fontInfo, measure } from './odg-text.mjs?v=87490d6c';
const DEG = Math.PI / 180;
const MAX_RUNS = 20000, MAX_RUN_CHARS = 400000;
const TEXT_KINDS = new Set(['draw:rect', 'draw:ellipse', 'draw:circle', 'draw:custom-shape', 'draw:polygon', 'draw:polyline', 'draw:path', 'draw:line', 'draw:connector', 'draw:measure', 'draw:caption', 'draw:regular-polygon']);
export class Painter {
  constructor(ctx, styles, o) {
    this.ctx = ctx; this.styles = styles; this.S = o.S; this.ox = o.ox; this.oy = o.oy; this.ww = o.ww; this.wh = o.wh;
    this.pageNo = o.pageNo || 1; this.pageCount = o.pageCount || 1; this.fillBitmaps = o.fillBitmaps || new Map(); this.getImage = o.getImage || (async () => null);
    this.m = ID; this.stack = []; this.runs = []; this.runChars = 0; this.links = []; this.curLink = null; this.shapes = 0; this.drawn = 0; this.warn = new Set();
    this.pcache = new WeakMap(); this.layerCache = new Map();
    this.apply();
  }
  apply() { const m = this.m, S = this.S; this.ctx.setTransform(S * m[0], S * m[1], S * m[2], S * m[3], S * (m[4] - this.ox), S * (m[5] - this.oy)); }
  scaleNow() { const m = this.m; return this.S * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || this.S; }
  // ---- groups
  begin(attrs) {
    this.stack.push(this.m);
    if (this.stack.length > 256) return;
    const t = attrs['draw:transform'];
    if (t) { this.m = mul(this.m, parseTransform(t)); this.apply(); }
  }
  end() { const m = this.stack.pop(); if (m) { this.m = m; this.apply(); } }
  hidden(a) { const l = a['draw:layer']; if (!l) return false; const d = this.styles.layers.get(l); return d === 'none' || d === 'printer'; }
  // ---- visibility
  visible(x, y, w, h, pad = 2) {
    const m = this.m;
    const xs = [x, x + w, x, x + w], ys = [y, y, y + h, y + h];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 4; i++) { const px = m[0] * xs[i] + m[2] * ys[i] + m[4], py = m[1] * xs[i] + m[3] * ys[i] + m[5]; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; pad *= k;
    return !(x1 + pad < this.ox || x0 - pad > this.ox + this.ww || y1 + pad < this.oy || y0 - pad > this.oy + this.wh);
  }
  // ---- paint style
  pstyle(gp, gname) {
    let r = this.pcache.get(gp);
    if (r) return r;
    const S = this.styles;
    r = { fill: 'none', stroke: 'none' };
    const f = gp['draw:fill'];
    if (f === 'solid') { r.fill = 'solid'; r.fillColor = color(gp['draw:fill-color'], '#729fcf'); }
    else if (f === 'gradient') { r.fill = 'gradient'; r.grad = S.gradients.get(gp['draw:fill-gradient-name']); if (!r.grad) r.fill = 'none'; }
    else if (f === 'hatch') { r.fill = 'hatch'; r.hatch = S.hatches.get(gp['draw:fill-hatch-name']); r.hatchSolid = bool(gp['draw:fill-hatch-solid']); r.fillColor = color(gp['draw:fill-color']); if (!r.hatch) r.fill = r.hatchSolid ? 'solid' : 'none'; }
    else if (f === 'bitmap') { r.fill = 'bitmap'; r.img = gp['draw:fill-image-name']; r.imgW = gp['draw:fill-image-width']; r.imgH = gp['draw:fill-image-height']; r.repeat = gp['style:repeat'] || 'repeat'; r.ref = gp['draw:fill-image-ref-point']; r.refX = gp['draw:fill-image-ref-point-x']; r.refY = gp['draw:fill-image-ref-point-y']; }
    r.opacity = gp['draw:opacity'] != null ? pct(gp['draw:opacity']) / 100 : 1;
    if (gp['draw:opacity-name']) { const o = S.opacities.get(gp['draw:opacity-name']); if (o) r.opacity = Math.max(0, Math.min(1, (pct(o['draw:start'], 100) + pct(o['draw:end'], 100)) / 200)); }
    if (gp['draw:transparency'] != null) r.opacity = Math.max(0, 1 - pct(gp['draw:transparency'], 0) / 100);
    const st = gp['draw:stroke'];
    if (st === 'solid' || st === 'dash') {
      r.stroke = st; r.strokeColor = color(gp['svg:stroke-color'], '#3465a4'); r.strokeW = len(gp['svg:stroke-width'], 0);
      r.strokeOpacity = gp['svg:stroke-opacity'] != null ? pct(gp['svg:stroke-opacity']) / 100 : 1;
      r.join = ({ round: 'round', bevel: 'bevel', miter: 'miter', middle: 'miter' })[gp['draw:stroke-linejoin']] || 'miter';
      r.cap = ({ round: 'round', square: 'square', butt: 'butt' })[gp['svg:stroke-linecap']] || 'butt';
      if (st === 'dash') {
        const d = S.dashes.get(gp['draw:stroke-dash']); const w = Math.max(1, r.strokeW);
        if (d) {
          const L = (v, def) => (v == null ? def : v.endsWith('%') ? parseFloat(v) / 100 * w : len(v, def));
          const n1 = +(d['draw:dots1'] ?? 1), l1 = L(d['draw:dots1-length'], w), n2 = +(d['draw:dots2'] ?? 0), l2 = L(d['draw:dots2-length'], w), gap = L(d['draw:distance'], w);
          const arr = []; for (let i = 0; i < Math.min(n1, 20); i++) arr.push(Math.max(l1, 0.1), Math.max(gap, 0.1)); for (let i = 0; i < Math.min(n2, 20); i++) arr.push(Math.max(l2, 0.1), Math.max(gap, 0.1));
          r.dash = arr.length ? arr : [w * 3, w * 2];
          if (d['draw:style'] === 'round') r.cap = 'round';
        } else r.dash = [w * 4, w * 3];
      }
    }
    if (gp['draw:shadow'] === 'visible') r.shadow = { dx: len(gp['draw:shadow-offset-x'], 3.8), dy: len(gp['draw:shadow-offset-y'], 3.8), color: color(gp['draw:shadow-color'], '#808080'), a: gp['draw:shadow-opacity'] != null ? pct(gp['draw:shadow-opacity']) / 100 : 1, blur: len(gp['draw:shadow-blur'], 0) };
    r.ms = gp['draw:marker-start']; r.me = gp['draw:marker-end'];
    r.msw = len(gp['draw:marker-start-width'], 0); r.mew = len(gp['draw:marker-end-width'], 0);
    r.msc = bool(gp['draw:marker-start-center']); r.mec = bool(gp['draw:marker-end-center']);
    const pad = gp['fo:padding'];
    r.pad = [len(gp['fo:padding-left'] ?? pad, 0), len(gp['fo:padding-top'] ?? pad, 0), len(gp['fo:padding-right'] ?? pad, 0), len(gp['fo:padding-bottom'] ?? pad, 0)];
    r.vAlign = gp['draw:textarea-vertical-align'] || null; r.hAlign = gp['draw:textarea-horizontal-align'] || null;
    r.autoGrow = bool(gp['draw:auto-grow-height']); r.wrap = gp['fo:wrap-option'] || 'wrap'; r.fit = gp['draw:fit-to-size'] === 'true' || gp['draw:fit-to-size'] === 'all' || gp['style:shrink-to-fit'] === 'true';
    r.mirror = gp['style:mirror']; r.clip = gp['fo:clip']; r.rotText = gp['style:rotation-angle'];
    r.luminance = gp['draw:luminance']; r.tp = null;
    this.pcache.set(gp, r);
    return r;
  }
  // ---- filling and stroking
  paintPath(path, st, bb, o = {}) {
    const ctx = this.ctx;
    const fill = o.fill !== false && st.fill !== 'none' && o.closed !== false, stroke = o.stroke !== false && st.stroke !== 'none';
    if (!fill && !stroke) return;
    const rule = o.evenodd ? 'evenodd' : 'nonzero';
    if (this.curLink && bb) this.links.push({ href: this.curLink, p: this.pageBox(bb) });
    if (fill) {
      ctx.save();
      if (st.shadow) this.shadow(st);
      ctx.globalAlpha = st.opacity;
      this.fillWith(path, st, bb, rule);
      ctx.restore();
    }
    if (stroke) {
      ctx.save();
      if (st.shadow && !fill) this.shadow(st);
      ctx.globalAlpha = st.strokeOpacity * (st.opacity < 1 && !fill ? st.opacity : 1);
      const sc = this.scaleNow();
      ctx.lineWidth = st.strokeW > 0 ? st.strokeW : 1 / sc;
      ctx.strokeStyle = st.strokeColor; ctx.lineJoin = st.join; ctx.lineCap = st.cap; ctx.miterLimit = 8;
      if (st.dash) ctx.setLineDash(st.dash.map(v => v)); else ctx.setLineDash([]);
      ctx.stroke(path);
      ctx.restore();
    }
  }
  shadow(st) {
    const sh = st.shadow, ctx = this.ctx, S = this.S, k = Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2])) || 1;
    // canvas shadow offsets are in device pixels and ignore the transform; rotate the offset by the matrix
    const dx = sh.dx * this.m[0] + sh.dy * this.m[2], dy = sh.dx * this.m[1] + sh.dy * this.m[3];
    const [r, g, b] = rgb(sh.color);
    ctx.shadowColor = `rgba(${r},${g},${b},${sh.a})`; ctx.shadowOffsetX = dx * S; ctx.shadowOffsetY = dy * S; ctx.shadowBlur = sh.blur * S * k / 2;
  }
  pageBox(bb) {
    const m = this.m; const xs = [bb[0], bb[0] + bb[2], bb[0], bb[0] + bb[2]], ys = [bb[1], bb[1], bb[1] + bb[3], bb[1] + bb[3]];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 4; i++) { const px = m[0] * xs[i] + m[2] * ys[i] + m[4], py = m[1] * xs[i] + m[3] * ys[i] + m[5]; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    return [x0, y0, x1 - x0, y1 - y0];
  }
  fillWith(path, st, bb, rule) {
    const ctx = this.ctx;
    switch (st.fill) {
      case 'solid': ctx.fillStyle = st.fillColor; ctx.fill(path, rule); break;
      case 'gradient': ctx.save(); ctx.clip(path, rule); this.gradient(st.grad, bb); ctx.restore(); break;
      case 'hatch': if (st.hatchSolid && st.fillColor) { ctx.fillStyle = st.fillColor; ctx.fill(path, rule); } ctx.save(); ctx.clip(path, rule); this.hatch(st.hatch, bb); ctx.restore(); break;
      case 'bitmap': {
        const img = this.fillBitmaps.get(st.img);
        if (!img) { ctx.fillStyle = '#e6e6e6'; ctx.fill(path, rule); break; }
        ctx.save(); ctx.clip(path, rule); this.bitmapFill(img, st, bb); ctx.restore(); break;
      }
    }
  }
  gradient(g, bb) {
    const ctx = this.ctx; const [x, y, w, h] = bb;
    const style = g['draw:style'] || 'linear';
    const i0 = pct(g['draw:start-intensity'], 100) / 100, i1 = pct(g['draw:end-intensity'], 100) / 100;
    const c0 = scaleColor(color(g['draw:start-color'], '#000000'), i0), c1 = scaleColor(color(g['draw:end-color'], '#ffffff'), i1);
    const ang = angle(g['draw:angle'], 0) / (/(deg|rad|grad)$/.test(g['draw:angle'] || '') ? 1 : 10);
    const border = Math.min(99, Math.max(0, pct(g['draw:border'], 0))) / 100;
    const cx = x + w * pct(g['draw:cx'], 50) / 100, cy = y + h * pct(g['draw:cy'], 50) / 100;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(-ang * DEG);
    const lin = style === 'linear' || style === 'axial';
    const ca = Math.abs(Math.cos(ang * DEG)), sa = Math.abs(Math.sin(ang * DEG));
    const ext = (style === 'linear' || style === 'axial') ? (w * sa + h * ca) : Math.hypot(w, h);
    const big = Math.hypot(w, h) * 2 + 10;
    if (style === 'linear') {
      const gr = ctx.createLinearGradient(0, -ext / 2, 0, ext / 2);
      gr.addColorStop(0, c0); if (border > 0) gr.addColorStop(border, c0); gr.addColorStop(1, c1);
      ctx.fillStyle = gr; ctx.fillRect(-big, -big, big * 2, big * 2);
    } else if (style === 'axial') {
      const gr = ctx.createLinearGradient(0, -ext / 2, 0, ext / 2);
      gr.addColorStop(0, c1); gr.addColorStop(0.5, c0); gr.addColorStop(1, c1);
      if (border > 0) { gr.addColorStop(0.5 - border / 2, c1); }
      ctx.fillStyle = gr; ctx.fillRect(-big, -big, big * 2, big * 2);
    } else if (style === 'radial') {
      const R = Math.hypot(w, h) / 2 * (1 - border * 0.5);
      const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, R); gr.addColorStop(0, c1); gr.addColorStop(1, c0);
      ctx.fillStyle = c0; ctx.fillRect(-big, -big, big * 2, big * 2); ctx.fillStyle = gr; ctx.fillRect(-big, -big, big * 2, big * 2);
    } else if (style === 'ellipsoid') {
      ctx.fillStyle = c0; ctx.fillRect(-big, -big, big * 2, big * 2);
      ctx.save(); ctx.scale(w / Math.max(h, 1e-6), 1); const R = Math.hypot(w, h) / 2 * 1.0 * (h / Math.max(w, 1e-6)) * (w / Math.max(h, 1e-6));
      const r = Math.max(h, 1) * Math.SQRT1_2 * 1.414; const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, r); gr.addColorStop(0, c1); gr.addColorStop(1, c0);
      ctx.fillStyle = gr; ctx.fillRect(-big, -big, big * 2, big * 2); ctx.restore();
    } else { // square, rectangular: nested rectangles from the outside in
      const rw = w * ca + h * sa, rh = w * sa + h * ca;
      const sq = style === 'square', n = 48, bw = sq ? Math.max(rw, rh) : rw, bh = sq ? Math.max(rw, rh) : rh;
      ctx.fillStyle = c0; ctx.fillRect(-big, -big, big * 2, big * 2);
      for (let i = 0; i < n; i++) { const t = i / n; if (t < border) continue; const k = 1 - t; ctx.fillStyle = mix(c0, c1, (t - border) / (1 - border)); ctx.fillRect(-bw * k / 2, -bh * k / 2, bw * k, bh * k); }
    }
    ctx.restore();
  }
  hatch(hd, bb) {
    const ctx = this.ctx; const [x, y, w, h] = bb;
    const rot = angle(hd['draw:rotation'], 0) / (/(deg|rad|grad)$/.test(hd['draw:rotation'] || '') ? 1 : 10), dist = Math.max(len(hd['draw:distance'], 4), 1.5), col = color(hd['draw:color'], '#000000'), style = hd['draw:style'] || 'single';
    const R = Math.hypot(w, h) / 2 + 2, cx = x + w / 2, cy = y + h / 2;
    ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = col; ctx.lineWidth = 1 / this.scaleNow();
    const sets = style === 'single' ? [rot] : style === 'double' ? [rot, rot + 90] : [rot, rot + 90, rot + 45];
    const n = Math.min(4000, Math.ceil(R * 2 / dist));
    ctx.beginPath();
    for (const a of sets) { ctx.save(); ctx.rotate(-a * DEG); for (let i = 0; i <= n; i++) { const yy = -R + i * dist; ctx.moveTo(-R, yy); ctx.lineTo(R, yy); } ctx.restore(); }
    ctx.stroke(); ctx.restore();
  }
  bitmapFill(img, st, bb) {
    const ctx = this.ctx; const [x, y, w, h] = bb;
    const iw = img.width, ih = img.height;
    if (st.repeat === 'stretch') { ctx.drawImage(img, x, y, w, h); return; }
    let tw = st.imgW ? (st.imgW.endsWith('%') ? parseFloat(st.imgW) / 100 * w : len(st.imgW, iw)) : iw * 96 / 96, th = st.imgH ? (st.imgH.endsWith('%') ? parseFloat(st.imgH) / 100 * h : len(st.imgH, ih)) : ih;
    if (!(tw > 0)) tw = iw; if (!(th > 0)) th = ih;
    let ax = x, ay = y;
    const rp = st.ref || 'top-left';
    ax = x + w / 2 - tw / 2; ay = y + h / 2 - th / 2; // centred on each axis unless a side is named (draw:fill-image-ref-point 'top' = top centre, 'left' = middle left)
    if (/^top/.test(rp)) ay = y; if (/^bottom/.test(rp)) ay = y + h - th; if (/left$/.test(rp)) ax = x; if (/right$/.test(rp)) ax = x + w - tw;
    if (st.refX) ax += pct(st.refX, 0) / 100 * tw - 0; if (st.refY) ay += pct(st.refY, 0) / 100 * th - 0;
    if (st.repeat === 'no-repeat') { ctx.drawImage(img, ax, ay, tw, th); return; }
    const x0 = Math.floor((x - ax) / tw) * tw + ax, y0 = Math.floor((y - ay) / th) * th + ay;
    const nx = Math.ceil((x + w - x0) / tw), ny = Math.ceil((y + h - y0) / th);
    if (nx * ny > 40000) { ctx.drawImage(img, x, y, w, h); return; }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) ctx.drawImage(img, x0 + i * tw, y0 + j * th, tw, th);
  }
  // ---- page background
  background(dp, w, h) {
    if (!dp || !dp['draw:fill'] || dp['draw:fill'] === 'none') return;
    const st = this.pstyle(dp);
    const p = new Path2D(); p.rect(0, 0, w, h);
    this.ctx.save(); st.shadow = undefined; this.paintPath(p, { ...st, stroke: 'none' }, [0, 0, w, h]); this.ctx.restore();
  }
  // ---- shapes
  gpOf(a) { return this.styles.graphic(a['draw:style-name'] || a['presentation:style-name']); }
  tree(node) {
    if (typeof node === 'string') return;
    if (node.n === 'draw:g' || node.n === 'draw:a') {
      const isG = node.n === 'draw:g', sv = this.curLink;
      if (isG) this.begin(node.a); else this.curLink = node.a['xlink:href'] || sv;
      let chain = null;
      for (const c of node.c) {
        if (typeof c === 'string') continue;
        if (chain) chain = chain.then(() => this.tree(c));
        else { const r = this.tree(c); if (r && r.then) chain = r; }
      }
      const done = () => { if (isG) this.end(); else this.curLink = sv; };
      if (chain) return chain.then(done, done);
      done(); return;
    }
    return this.shape(node);
  }
  shape(node) {
    const a = node.a, n = node.n;
    if (this.hidden(a)) return;
    this.shapes++;
    const saved = this.m;
    const t = a['draw:transform'];
    if (t) { this.m = mul(this.m, parseTransform(t)); this.apply(); }
    let ret;
    try { ret = this.shape2(node, n, a); }
    catch (e) { this.warn.add('Some shapes could not be drawn.' + (globalThis.__odgDebug ? ' [' + n + ': ' + (e && e.message) + ' @' + (e && e.stack || '').split('\n')[0] + ']' : '')); if (!this.errShown) { this.errShown = true; console.warn('odg shape error', n, e && e.stack || e); } }
    if (ret && typeof ret.then === 'function') {
      return ret.catch(() => {}).finally(() => { this.m = saved; this.apply(); });
    }
    if (t) { this.m = saved; this.apply(); }
    return undefined;
  }
  shape2(node, n, a) {
    switch (n) {
      case 'draw:rect': return this.rect(node, a);
      case 'draw:ellipse': case 'draw:circle': return this.ellipse(node, a);
      case 'draw:line': return this.lineShape(node, a);
      case 'draw:polyline': case 'draw:polygon': return this.poly(node, a, n === 'draw:polygon');
      case 'draw:path': return this.pathShape(node, a);
      case 'draw:custom-shape': return this.custom(node, a);
      case 'draw:connector': return this.connector(node, a);
      case 'draw:measure': return this.measureShape(node, a);
      case 'draw:caption': return this.caption(node, a);
      case 'draw:frame': return this.frame(node, a);
      case 'draw:regular-polygon': return this.regular(node, a);
      case 'draw:g': case 'draw:a': return this.tree(node);
      case 'dr3d:scene': return this.scene3d(node, a);
      case 'draw:control': case 'draw:page-thumbnail': case 'office:event-listeners': case 'svg:title': case 'svg:desc': case 'draw:glue-point': case 'office:annotation': case 'office:forms': case 'presentation:notes': case 'anim:par': case 'draw:image-map': case 'draw:layer-set': return;
      case 'table:table': { const w = len(a['svg:width'], 300); return this.table(node, { x: len(a['svg:x'], 0), y: len(a['svg:y'], 0), w, h: len(a['svg:height'], 100) }, this.gpOf(a)); }
      default:
        if (n.startsWith('draw:') || n.startsWith('dr3d:')) this.warn.add('Some unsupported shapes were skipped.');
    }
  }
  geomRect(a) { return [len(a['svg:x'], 0, 0), len(a['svg:y'], 0, 0), len(a['svg:width'], 0), len(a['svg:height'], 0)]; }
  rect(node, a) {
    const [x, y, w, h] = this.geomRect(a);
    if (!this.visible(x, y, w, h, this.reach(a))) return;
    const st = this.pstyle(this.gpOf(a));
    const p = new Path2D();
    let rx = len(a['svg:rx'], 0), ry = len(a['svg:ry'], 0);
    const cr = len(a['draw:corner-radius'], 0); if (cr && !rx && !ry) { rx = cr; ry = cr; }
    rx = Math.min(rx, w / 2); ry = Math.min(ry || rx, h / 2); if (!rx) ry = 0; else if (!ry) ry = rx;
    if (rx > 0 && ry > 0) { p.moveTo(x + rx, y); p.lineTo(x + w - rx, y); p.ellipse(x + w - rx, y + ry, rx, ry, 0, -Math.PI / 2, 0); p.lineTo(x + w, y + h - ry); p.ellipse(x + w - rx, y + h - ry, rx, ry, 0, 0, Math.PI / 2); p.lineTo(x + rx, y + h); p.ellipse(x + rx, y + h - ry, rx, ry, 0, Math.PI / 2, Math.PI); p.lineTo(x, y + ry); p.ellipse(x + rx, y + ry, rx, ry, 0, Math.PI, Math.PI * 1.5); p.closePath(); }
    else p.rect(x, y, w, h);
    this.paintPath(p, st, [x, y, w, h]);
    this.shapeText(node, { x, y, w, h }, st, 'middle');
  }
  reach(a) { const gp = this.gpOf(a); const st = this.pstyle(gp); return (st.strokeW || 1) * 2 + (st.shadow ? Math.abs(st.shadow.dx) + Math.abs(st.shadow.dy) + st.shadow.blur : 0) + 2; }
  ellipse(node, a) {
    const [x, y, w, h] = this.geomRect(a);
    if (!this.visible(x, y, w, h, this.reach(a))) return;
    const st = this.pstyle(this.gpOf(a));
    const p = new Path2D(), cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
    const kind = a['draw:kind'] || 'full'; let closed = true;
    if (kind === 'full' || rx <= 0 || ry <= 0) p.ellipse(cx, cy, Math.max(rx, 0), Math.max(ry, 0), 0, 0, Math.PI * 2);
    else {
      const a0 = angle(a['draw:start-angle'], 0), a1raw = angle(a['draw:end-angle'], 360);
      let d = a1raw - a0; d = ((d % 360) + 360) % 360; if (d === 0 && a1raw !== a0) d = 360; if (d === 0) d = 360;
      const t0 = -a0 * DEG, t1 = t0 - d * DEG;
      if (kind === 'section') { p.moveTo(cx, cy); p.ellipse(cx, cy, rx, ry, 0, t0, t1, true); p.closePath(); }
      else if (kind === 'cut') { p.ellipse(cx, cy, rx, ry, 0, t0, t1, true); p.closePath(); }
      else { p.ellipse(cx, cy, rx, ry, 0, t0, t1, true); closed = false; }
    }
    this.paintPath(p, st, [x, y, w, h], { closed });
    this.shapeText(node, { x, y, w, h }, st, 'middle');
  }
  lineShape(node, a) {
    const x1 = len(a['svg:x1'], 0), y1 = len(a['svg:y1'], 0), x2 = len(a['svg:x2'], 0), y2 = len(a['svg:y2'], 0);
    const bx = Math.min(x1, x2), by = Math.min(y1, y2), bw = Math.abs(x2 - x1), bh = Math.abs(y2 - y1);
    if (!this.visible(bx, by, bw, bh, this.reach(a) + 20)) return;
    const st = this.pstyle(this.gpOf(a));
    this.strokeOps([0, x1, y1, 1, x2, y2], st, [bx, by, bw, bh]);
    this.shapeText(node, { x: bx, y: by, w: bw, h: bh }, st, 'middle');
  }
  // open path with end markers
  strokeOps(ops, st, bb) {
    const tg = endTangents(ops);
    let o = ops;
    const sw = Math.max(st.strokeW, 1);
    const mk = (name, wd, center) => { const d = this.styles.markers.get(name); if (!d || !d['svg:d']) return null; const vb = (d['svg:viewBox'] || '0 0 20 30').split(/[\s,]+/).map(Number); const w = wd > 0 ? wd : sw * 3; return { d, vb, w, center, ops: parseSvgPath(d['svg:d']) }; };
    const ms = st.ms && st.stroke !== 'none' ? mk(st.ms, st.msw, st.msc) : null, me = st.me && st.stroke !== 'none' ? mk(st.me, st.mew, st.mec) : null;
    if (tg && (ms || me) && o.length >= 6 && o[0] === 0 && o[3] === 1 && o.length === 6) { // simple line: shorten under the arrow head
      o = o.slice(); const L = Math.hypot(o[4] - o[1], o[5] - o[2]);
      const cut = (mm) => (mm && !mm.center ? mm.w * mm.vb[3] / mm.vb[2] * 0.9 : 0);
      const cs = cut(ms), ce = cut(me);
      if (L > cs + ce + 0.01) { const ux = (o[4] - o[1]) / L, uy = (o[5] - o[2]) / L; o[1] += ux * cs; o[2] += uy * cs; o[4] -= ux * ce; o[5] -= uy * ce; }
    }
    const p = new Path2D(); toPath(o, p);
    this.paintPath(p, st, bb, { closed: false });
    if (tg) {
      const draw = (mm, t) => {
        if (!mm) return; const ctx = this.ctx; const [px, py, dx, dy] = t; const L = Math.hypot(dx, dy) || 1; const s = mm.w / (mm.vb[2] || 1);
        ctx.save(); ctx.translate(px, py); ctx.rotate(Math.atan2(dy / L, dx / L) + Math.PI / 2);
        ctx.scale(s, s); ctx.translate(-(mm.vb[0] + mm.vb[2] / 2), mm.center ? -(mm.vb[1] + mm.vb[3] / 2) : -mm.vb[1]);
        const mp = new Path2D(); toPath(mm.ops, mp); ctx.fillStyle = st.strokeColor; ctx.globalAlpha = st.strokeOpacity; ctx.fill(mp);
        ctx.restore();
      };
      draw(ms, tg.s); draw(me, tg.e);
    }
  }
  viewMap(a, x, y, w, h) {
    const vb = a['svg:viewBox']; let vx = 0, vy = 0, vw = w, vh = h;
    if (vb) { const q = vb.trim().split(/[\s,]+/).map(Number); if (q.length === 4 && q[2] > 0 && q[3] > 0) [vx, vy, vw, vh] = q; }
    const sx = vw ? w / vw : 1, sy = vh ? h / vh : 1;
    return [sx, sy, x - vx * sx, y - vy * sy];
  }
  poly(node, a, closed) {
    const [x, y, w, h] = this.geomRect(a);
    if (!this.visible(x, y, w, h, this.reach(a))) return;
    const ops = parsePoints(a['draw:points'] || ''); if (!ops.length) return;
    const [sx, sy, ox, oy] = this.viewMap(a, x, y, w, h);
    const m = mapOps(ops, sx, sy, ox, oy); const st = this.pstyle(this.gpOf(a));
    if (closed) { m.push(3); const p = new Path2D(); toPath(m, p); this.paintPath(p, st, [x, y, w, h]); }
    else this.strokeOps(m, st, [x, y, w, h]);
    this.shapeText(node, { x, y, w, h }, st, 'middle');
  }
  pathShape(node, a) {
    const [x, y, w, h] = this.geomRect(a);
    const ops = parseSvgPath(a['svg:d'] || ''); if (!ops.length) return;
    if (!this.visible(x, y, w, h, this.reach(a) + 2)) return;
    const [sx, sy, ox, oy] = this.viewMap(a, x, y, w, h);
    const m = mapOps(ops, sx, sy, ox, oy); const st = this.pstyle(this.gpOf(a));
    const closedAll = ops.includes(3);
    if (!closedAll && st.fill === 'none') this.strokeOps(m, st, [x, y, w, h]);
    else { const p = new Path2D(); toPath(m, p); this.paintPath(p, st, [x, y, w, h], { closed: true }); }
    this.shapeText(node, { x, y, w, h }, st, 'middle');
  }
  regular(node, a) {
    const [x, y, w, h] = this.geomRect(a); const n = Math.max(3, +a['draw:corners'] || 5);
    if (!this.visible(x, y, w, h, this.reach(a))) return;
    const ops = []; for (let i = 0; i < n; i++) { const t = -Math.PI / 2 + i * 2 * Math.PI / n; ops.push(i ? 1 : 0, x + w / 2 + w / 2 * Math.cos(t), y + h / 2 + h / 2 * Math.sin(t)); } ops.push(3);
    const st = this.pstyle(this.gpOf(a)); const p = new Path2D(); toPath(ops, p); this.paintPath(p, st, [x, y, w, h]);
  }
  custom(node, a) {
    const [x, y, w, h] = this.geomRect(a);
    if (!this.visible(x, y, w, h, this.reach(a))) return;
    const st = this.pstyle(this.gpOf(a));
    const eg = kid(node, 'draw:enhanced-geometry');
    let groups = null, view = [0, 0, 21600, 21600], textArea = null, env = null;
    if (eg) {
      const ga = eg.a;
      if (ga['svg:viewBox']) { const q = ga['svg:viewBox'].trim().split(/[\s,]+/).map(Number); if (q.length === 4 && q[2] > 0 && q[3] > 0) view = q; }
      const eqs = new Map(); for (const c of eg.c) if (typeof c !== 'string' && c.n === 'draw:equation') eqs.set(c.a['draw:name'], c.a['draw:formula'] || '');
      const mods = (ga['draw:modifiers'] || '').trim().split(/\s+/).filter(Boolean).map(parseFloat);
      env = makeEnv(eqs, mods, view, w, h);
      let pathStr = ga['draw:enhanced-path'];
      if (!pathStr) { pathStr = presetPath(ga['draw:type']); if (!pathStr) this.warn.add('Some custom shapes are shown as plain boxes.'); }
      if (pathStr) { try { groups = runEnhancedPath(pathStr, env); } catch { groups = null; } }
      const ta = (ga['draw:text-areas'] || '').trim();
      if (ta) { const t = ta.split(/\s+/); if (t.length >= 4) { const v = t.slice(0, 4).map(s => env.value(s)); textArea = v; } }
      else if (!ga['draw:enhanced-path'] && PRESET_TEXT[ga['draw:type']]) textArea = PRESET_TEXT[ga['draw:type']];
    }
    if (!groups || !groups.length) groups = [{ ops: [0, 0, 0, 1, view[2], 0, 1, view[2], view[3], 1, 0, view[3], 3], fill: true, stroke: true }];
    const sx = w / view[2], sy = h / view[3];
    let ox = x - view[0] * sx, oy = y - view[1] * sy, msx = sx, msy = sy;
    if (eg && eg.a['draw:mirror-horizontal'] === 'true') { msx = -sx; ox = x + w + view[0] * sx; }
    if (eg && eg.a['draw:mirror-vertical'] === 'true') { msy = -sy; oy = y + h + view[1] * sy; }
    const type = eg?.a['draw:type'];
    const all = new Path2D(); let idx = 0;
    for (const g of groups) {
      const p = new Path2D(); toPath(g.ops, p, msx, msy, ox, oy);
      const o = { fill: g.fill, stroke: g.stroke, evenodd: true, closed: true };
      let st2 = st;
      if (type === 'smiley' && idx > 0 && idx < 3 && st.fill === 'solid') st2 = { ...st, fillColor: scaleColor(st.fillColor, 0.6) };
      this.paintPath(p, st2, [x, y, w, h], o);
      idx++;
    }
    let area = { x, y, w, h };
    if (textArea) area = { x: x + (textArea[0] - view[0]) * sx, y: y + (textArea[1] - view[1]) * sy, w: (textArea[2] - textArea[0]) * sx, h: (textArea[3] - textArea[1]) * sy };
    this.shapeText(node, area, st, 'middle');
  }
  connector(node, a) {
    const x1 = len(a['svg:x1'], 0), y1 = len(a['svg:y1'], 0), x2 = len(a['svg:x2'], 0), y2 = len(a['svg:y2'], 0);
    let ops = null, bb;
    if (a['svg:d']) {
      const raw = parseSvgPath(a['svg:d']); const b = bounds(raw);
      const x = len(a['svg:x'], b ? b[0] : 0), y = len(a['svg:y'], b ? b[1] : 0), w = len(a['svg:width'], b ? b[2] - b[0] : 0), h = len(a['svg:height'], b ? b[3] - b[1] : 0);
      if (a['svg:width'] != null) { const [sx, sy, ox, oy] = this.viewMap(a, x, y, w, h); ops = mapOps(raw, sx, sy, ox, oy); } else { const u = 96 / 2540; ops = mapOps(raw, u, u, 0, 0); } // no frame: path units are 1/100 mm
    } else if (a['draw:points']) { ops = parsePoints(a['draw:points']); const [x, y, w, h] = this.geomRect(a); const [sx, sy, ox, oy] = this.viewMap(a, x, y, w, h); ops = mapOps(ops, sx, sy, ox, oy); }
    else {
      const type = a['draw:type'] || 'standard';
      if (type === 'curve') { const mx = (x1 + x2) / 2; ops = [0, x1, y1, 2, mx, y1, mx, y2, x2, y2]; }
      else if (type === 'line' || type === 'lines' && false) ops = [0, x1, y1, 1, x2, y2];
      else { const mx = (x1 + x2) / 2; ops = [0, x1, y1, 1, mx, y1, 1, mx, y2, 1, x2, y2]; if (type === 'lines') ops = [0, x1, y1, 1, x2, y2]; }
    }
    bb = bounds(ops) || [x1, y1, 0, 0]; bb = [bb[0], bb[1], bb[2] - bb[0], bb[3] - bb[1]];
    if (!this.visible(bb[0], bb[1], bb[2], bb[3], this.reach(a) + 20)) return;
    const st = this.pstyle(this.gpOf(a));
    this.strokeOps(ops, st, bb);
    this.shapeText(node, { x: bb[0], y: bb[1], w: bb[2], h: bb[3] }, st, 'middle');
  }
  measureShape(node, a) {
    const x1 = len(a['svg:x1'], 0), y1 = len(a['svg:y1'], 0), x2 = len(a['svg:x2'], 0), y2 = len(a['svg:y2'], 0);
    const bx = Math.min(x1, x2), by = Math.min(y1, y2), bw = Math.abs(x2 - x1), bh = Math.abs(y2 - y1);
    if (!this.visible(bx, by, bw, bh, this.reach(a) + 30)) return;
    const st = this.pstyle(this.gpOf(a));
    this.strokeOps([0, x1, y1, 1, x2, y2], st, [bx, by, bw, bh]);
    const L = Math.hypot(x2 - x1, y2 - y1), ang = Math.atan2(y2 - y1, x2 - x1);
    const ctx = this.ctx; const saved = this.m;
    this.m = mul(this.m, [Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), (x1 + x2) / 2, (y1 + y2) / 2]); this.apply();
    this.shapeText(node, { x: -L / 2, y: -20, w: L, h: 20 }, { ...st, pad: [0, 0, 0, 2] }, 'bottom');
    this.m = saved; this.apply();
  }
  caption(node, a) {
    const [x, y, w, h] = this.geomRect(a);
    const px = len(a['draw:caption-point-x'], 0) + x, py = len(a['draw:caption-point-y'], 0) + y;
    if (!this.visible(Math.min(x, px), Math.min(y, py), Math.abs(px - x) + w, Math.abs(py - y) + h, this.reach(a))) return;
    const st = this.pstyle(this.gpOf(a)); const p = new Path2D(); p.rect(x, y, w, h);
    // pointer wedge from the nearest side of the box to the caption point
    const cx = x + w / 2, cy = y + h / 2; const wedge = new Path2D();
    const side = Math.abs(px - cx) / w > Math.abs(py - cy) / h ? (px < cx ? 'l' : 'r') : (py < cy ? 't' : 'b');
    const q = Math.min(w, h) * 0.12;
    if (side === 'l') { wedge.moveTo(x, cy - q); wedge.lineTo(px, py); wedge.lineTo(x, cy + q); } else if (side === 'r') { wedge.moveTo(x + w, cy - q); wedge.lineTo(px, py); wedge.lineTo(x + w, cy + q); } else if (side === 't') { wedge.moveTo(cx - q, y); wedge.lineTo(px, py); wedge.lineTo(cx + q, y); } else { wedge.moveTo(cx - q, y + h); wedge.lineTo(px, py); wedge.lineTo(cx + q, y + h); }
    wedge.closePath(); wedge.addPath(p);
    this.paintPath(wedge, st, [Math.min(x, px), Math.min(y, py), Math.abs(px - x) + w, Math.abs(py - y) + h], { evenodd: false });
    this.shapeText(node, { x, y, w, h }, st, 'middle');
  }
  scene3d(node, a) {
    const [x, y, w, h] = this.geomRect(a);
    if (!this.visible(x, y, w, h, 2)) return;
    this.placeholder({ x, y, w, h }, 'This 3D shape is shown as a box', true);
  }
  placeholder(r, label, box3d = false) {
    const ctx = this.ctx; ctx.save();
    ctx.fillStyle = '#f1f3f5'; ctx.strokeStyle = '#98a2ab'; ctx.lineWidth = 1 / this.scaleNow(); ctx.fillRect(r.x, r.y, r.w, r.h); ctx.strokeRect(r.x, r.y, r.w, r.h);
    if (box3d) { const k = Math.min(r.w, r.h) * 0.18; ctx.beginPath(); ctx.moveTo(r.x, r.y + k); ctx.lineTo(r.x + k, r.y); ctx.lineTo(r.x + r.w, r.y); ctx.lineTo(r.x + r.w, r.y + r.h - k); ctx.lineTo(r.x + r.w - k, r.y + r.h); ctx.lineTo(r.x, r.y + r.h); ctx.closePath(); ctx.moveTo(r.x, r.y + k); ctx.lineTo(r.x + r.w - k, r.y + k); ctx.lineTo(r.x + r.w - k, r.y + r.h); ctx.moveTo(r.x + r.w - k, r.y + k); ctx.lineTo(r.x + r.w, r.y); ctx.stroke(); }
    else { const k = Math.min(r.w, r.h, 40) * 0.5; const cx = r.x + r.w / 2, cy = r.y + r.h / 2 - 8; ctx.strokeRect(cx - k / 2, cy - k / 2, k, k); ctx.beginPath(); ctx.moveTo(cx - k / 2, cy + k / 4); ctx.lineTo(cx - k / 6, cy - k / 8); ctx.lineTo(cx + k / 8, cy + k / 6); ctx.lineTo(cx + k / 2, cy - k / 5); ctx.stroke(); }
    const fs = Math.max(6, Math.min(14, r.w / (label.length * 0.5 + 1), r.h * 0.5)); const fi = { font: `${fs}px sans-serif`, size: fs, family: 'sans-serif', color: '#5b6670', ul: false, st: false, sup: 0 };
    this.text(label, r.x + r.w / 2 - measure(ctx, fi.font, label) / 2, r.y + r.h - fs * 0.6, fi, 1);
    ctx.restore();
  }
  // ---- frames (text boxes, pictures, objects, tables)
  frame(node, a) {
    const x = len(a['svg:x'], 0), y = len(a['svg:y'], 0), w = len(a['svg:width'], 0), h = len(a['svg:height'], 0) || len(a['fo:min-height'], 0);
    const gp = this.gpOf(a); const st = this.pstyle(gp);
    let tb = null, imgs = [], obj = null, plugin = null, table = null;
    for (const c of node.c) {
      if (typeof c === 'string') continue;
      if (c.n === 'draw:text-box') tb = c; else if (c.n === 'draw:image') imgs.push(c);
      else if (c.n === 'draw:object' || c.n === 'draw:object-ole') obj = c; else if (c.n === 'draw:plugin' || c.n === 'draw:applet' || c.n === 'draw:floating-frame') plugin = c;
      else if (c.n === 'table:table') table = c;
    }
    // frames hold a text box that may grow; use its minimum height from the text box as well
    let hh = h; if (tb) hh = Math.max(h, len(tb.a['fo:min-height'], 0));
    if (!this.visible(x, y, w, Math.max(hh, 1), this.reach(a) + 4)) return;
    if (tb) {
      const paras = flatten(this.styles, tb, this.tpOf(a, gp), { pageNo: this.pageNo, pageCount: this.pageCount, defaultPara: a['draw:text-style-name'] });
      let rect = { x, y, w, h: hh };
      const inner = { x: x + st.pad[0], y: y + st.pad[1], w: Math.max(1, w - st.pad[0] - st.pad[2]), h: Math.max(1, hh - st.pad[1] - st.pad[3]) };
      let lay = null;
      if (paras.length) { lay = layout(this.ctx, paras, inner.w, { wrap: st.wrap !== 'no-wrap' }); if (lay.total + st.pad[1] + st.pad[3] > rect.h && (st.autoGrow || tb.a['fo:min-height'] || true)) rect.h = Math.max(rect.h, Math.min(lay.total + st.pad[1] + st.pad[3], 20000)); }
      if (st.fill !== 'none' || st.stroke !== 'none') { const p = new Path2D(); p.rect(rect.x, rect.y, rect.w, rect.h); this.paintPath(p, st, [rect.x, rect.y, rect.w, rect.h]); }
      if (lay) this.drawLayout(lay, { x: inner.x, y: inner.y, w: inner.w, h: Math.max(1, rect.h - st.pad[1] - st.pad[3]) }, st, 'top');
      return;
    }
    if (table) { return this.table(table, { x, y, w, h }, gp); }
    if (imgs.length) {
      return this.picture(imgs, { x, y, w, h }, st, a);
    }
    if (obj || plugin) { this.placeholder({ x, y, w: Math.max(w, 4), h: Math.max(h, 4) }, obj ? 'Embedded object' : 'Embedded content'); return; }
    // empty frame with a border or background only
    if (st.fill !== 'none' || st.stroke !== 'none') { const p = new Path2D(); p.rect(x, y, w, h); this.paintPath(p, st, [x, y, w, h]); }
  }
  async picture(imgs, r, st, a) {
    let bm = null, tried = 0;
    for (const im of imgs) { try { bm = await this.getImage(im, r); } catch { bm = null; } tried++; if (bm) break; }
    const ctx = this.ctx;
    if (this.curLink) this.links.push({ href: this.curLink, p: this.pageBox([r.x, r.y, r.w, r.h]) });
    if (!bm) { this.warn.add('Some pictures could not be shown.'); this.placeholder(r, "Picture can't be shown"); return; }
    ctx.save();
    if (st.opacity < 1) ctx.globalAlpha = st.opacity;
    if (st.shadow) this.shadow(st);
    let sx = 0, sy = 0, sw = bm.width, sh = bm.height;
    const clip = st.clip && /rect\(/.test(st.clip) ? st.clip.replace(/rect\(|\)/g, '').split(/[\s,]+/).filter(Boolean).map(v => len(v, 0)) : null;
    if (clip && clip.length === 4 && (clip[0] || clip[1] || clip[2] || clip[3])) { // t r b l insets in the image's natural size
      const nw = bm.width, nh = bm.height; const k = 1; sx = Math.min(nw - 1, Math.max(0, clip[3] * k)); sy = Math.min(nh - 1, Math.max(0, clip[0] * k)); sw = Math.max(1, nw - sx - clip[1] * k); sh = Math.max(1, nh - sy - clip[2] * k);
    }
    if (st.mirror && /horizontal/.test(st.mirror)) { ctx.translate(r.x + r.w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(r.x + r.w / 2), 0); }
    if (st.mirror && /vertical/.test(st.mirror)) { ctx.translate(0, r.y + r.h / 2); ctx.scale(1, -1); ctx.translate(0, -(r.y + r.h / 2)); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bm, sx, sy, sw, sh, r.x, r.y, r.w, r.h);
    ctx.restore();
    if (st.stroke !== 'none') { const p = new Path2D(); p.rect(r.x, r.y, r.w, r.h); this.paintPath(p, { ...st, fill: 'none', shadow: undefined }, [r.x, r.y, r.w, r.h]); }
  }
  // ---- text
  tpOf(a, gp) { const tp = this.styles.props('graphic', a['draw:style-name'] || '', 'tp'); return tp; }
  shapeText(node, rect, st, defV) {
    let has = false;
    for (const c of node.c) if (typeof c !== 'string' && (c.n === 'text:p' || c.n === 'text:h' || c.n === 'text:list')) { has = true; break; }
    if (!has) return;
    const tp = this.styles.props('graphic', node.a['draw:style-name'] || node.a['presentation:style-name'] || '', 'tp');
    const paras = flatten(this.styles, node, tp, { pageNo: this.pageNo, pageCount: this.pageCount, defaultPara: node.a['draw:text-style-name'], basePP: this.styles.props('graphic', node.a['draw:style-name'] || node.a['presentation:style-name'] || '', 'pp') });
    if (!paras.length) return;
    const pad = st.pad;
    const inner = { x: rect.x + pad[0], y: rect.y + pad[1], w: Math.max(1, rect.w - pad[0] - pad[2]), h: Math.max(1, rect.h - pad[1] - pad[3]) };
    const lay = layout(this.ctx, paras, inner.w, { wrap: st.wrap !== 'no-wrap' });
    this.drawLayout(lay, inner, st, defV);
  }
  drawLayout(lay, box, st, defV) {
    const ctx = this.ctx; let scale = 1;
    if (st.fit && lay.total > box.h && box.h > 0) scale = Math.max(0.2, box.h / lay.total);
    const v = st.vAlign || defV;
    paintLines(this, lay, box, { vAlign: v === 'justify' ? 'top' : v, scale });
  }
  text(t, x, y, fi, scale, href, aw) {
    const ctx = this.ctx, x0 = x, y0 = y;
    ctx.save();
    if (scale !== 1) { ctx.translate(x, y); ctx.scale(scale, scale); x = 0; y = 0; }
    const sup = fi.sup ? -fi.sup / 100 * fi.size * 1.7 : 0;
    ctx.font = fi.font;
    const w = aw !== undefined ? aw / scale : measure(ctx, fi.font, t);
    if (fi.bg) { ctx.fillStyle = fi.bg; ctx.fillRect(x, y + sup - fi.size * 0.9, w, fi.size * 1.15); }
    let col = fi.color; if (href && col === '#000000') col = '#0b57d0';
    ctx.fillStyle = col;
    ctx.fillText(t, x, y + sup);
    if (fi.ul || href) ctx.fillRect(x, y + sup + fi.size * 0.1, w, Math.max(0.5, fi.size / 18));
    if (fi.st) ctx.fillRect(x, y + sup - fi.size * 0.28, w, Math.max(0.5, fi.size / 18));
    ctx.restore();
    if (this.runs.length >= MAX_RUNS || this.runChars > MAX_RUN_CHARS || !t.trim()) return;
    this.runChars += t.length;
    const m = this.m, k = Math.hypot(m[0], m[1]), yy = y0 + sup * scale;
    this.runs.push({ t, x: m[0] * x0 + m[2] * yy + m[4], y: m[1] * x0 + m[3] * yy + m[5], fs: fi.size * scale * k, font: fi.family, rot: Math.atan2(m[1], m[0]), w: w * scale * k, href: href && /^(https?:|mailto:)/i.test(href) ? href : null, b: fi.bold, i: fi.italic });
  }
  // ---- tables inside frames
  table(node, rect, gp) {
    const S = this.styles;
    const cols = []; const rows = [];
    const addCols = (n) => { for (const c of n.c) { if (typeof c === 'string') continue; if (c.n === 'table:table-column') { const rep = Math.min(+c.a['table:number-columns-repeated'] || 1, 200); const sty = S.style('table-column', c.a['table:style-name']); const wv = len(sty?.col?.['style:column-width'], 80); for (let i = 0; i < rep; i++) cols.push(wv); } else if (/^table:table-(header-)?columns$/.test(c.n)) addCols(c); } };
    addCols(node);
    const addRows = (n) => { for (const c of n.c) { if (typeof c === 'string') continue; if (c.n === 'table:table-row') { const rep = Math.min(+c.a['table:number-rows-repeated'] || 1, 500); for (let i = 0; i < rep; i++) rows.push(c); } else if (/^table:table-(header-)?rows$/.test(c.n)) addRows(c); } };
    addRows(node);
    if (!cols.length || !rows.length || rows.length > 2000 || cols.length > 100) { this.placeholder(rect, 'Table'); return; }
    const total = cols.reduce((s, v) => s + v, 0); const k = rect.w > 0 && total > 0 ? rect.w / total : 1;
    const xs = [rect.x]; for (const c of cols) xs.push(xs.at(-1) + c * k);
    const ctx = this.ctx; let y = rect.y;
    const cells = [];
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r]; const rs = S.style('table-row', row.a['table:style-name']);
      let rh = len(rs?.row?.['style:row-height'], len(rs?.row?.['style:min-row-height'], 24));
      let ci = 0;
      for (const cell of row.c) {
        if (typeof cell === 'string') continue;
        const span = +cell.a['table:number-columns-spanned'] || 1, rep = Math.min(+cell.a['table:number-columns-repeated'] || 1, 100);
        if (cell.n === 'table:covered-table-cell') { ci += rep; continue; }
        if (cell.n !== 'table:table-cell') continue;
        for (let q = 0; q < rep; q++) {
          const cs = S.style('table-cell', cell.a['table:style-name']); const tc = cs?.tc || {};
          const x0 = xs[Math.min(ci, cols.length)], x1 = xs[Math.min(ci + span, cols.length)];
          const pad = len(tc['fo:padding'], 4);
          const paras = flatten(S, cell, S.props('table-cell', cell.a['table:style-name'] || '', 'tp'), { pageNo: this.pageNo, pageCount: this.pageCount });
          let lay = null; if (paras.length) { lay = layout(ctx, paras, Math.max(4, x1 - x0 - 2 * pad)); rh = Math.max(rh, lay.total + 2 * pad); }
          cells.push({ r, x0, x1, tc, lay, pad, rowSpan: +cell.a['table:number-rows-spanned'] || 1 });
          ci += span;
        }
      }
      rows[r] = { h: rh, y };
      for (const c of cells) if (c.r === r) c.y = y;
      y += rh;
    }
    const ys = rows.map(r => r.y);
    for (const c of cells) {
      const yb = c.rowSpan > 1 ? (rows[Math.min(rows.length - 1, c.r + c.rowSpan - 1)].y + rows[Math.min(rows.length - 1, c.r + c.rowSpan - 1)].h) : (c.y + rows[c.r].h);
      const bg = color(c.tc['fo:background-color']); if (bg) { ctx.fillStyle = bg; ctx.fillRect(c.x0, c.y, c.x1 - c.x0, yb - c.y); }
      const bd = (v) => { if (!v || v === 'none') return null; const m = /([\d.]+\w*)\s+(\w+)\s+(#[0-9a-fA-F]{3,6})/.exec(v); return m ? { w: Math.max(0.5, len(m[1], 1)), c: color(m[3], '#000') } : null; };
      const sides = { t: bd(c.tc['fo:border-top'] ?? c.tc['fo:border']), b: bd(c.tc['fo:border-bottom'] ?? c.tc['fo:border']), l: bd(c.tc['fo:border-left'] ?? c.tc['fo:border']), r: bd(c.tc['fo:border-right'] ?? c.tc['fo:border']) };
      ctx.save(); for (const [s, ln] of Object.entries(sides)) { if (!ln) continue; ctx.strokeStyle = ln.c; ctx.lineWidth = ln.w; ctx.beginPath(); if (s === 't') { ctx.moveTo(c.x0, c.y); ctx.lineTo(c.x1, c.y); } else if (s === 'b') { ctx.moveTo(c.x0, yb); ctx.lineTo(c.x1, yb); } else if (s === 'l') { ctx.moveTo(c.x0, c.y); ctx.lineTo(c.x0, yb); } else { ctx.moveTo(c.x1, c.y); ctx.lineTo(c.x1, yb); } ctx.stroke(); } ctx.restore();
      if (c.lay) paintLines(this, c.lay, { x: c.x0 + c.pad, y: c.y + c.pad, w: c.x1 - c.x0 - 2 * c.pad, h: yb - c.y - 2 * c.pad }, { vAlign: c.tc['style:vertical-align'] === 'middle' ? 'middle' : c.tc['style:vertical-align'] === 'bottom' ? 'bottom' : 'top' });
    }
  }
}
