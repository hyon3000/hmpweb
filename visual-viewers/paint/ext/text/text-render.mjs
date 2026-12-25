// Paint text: draws text that uses the advanced options (outline, spacing, scale, baseline, path, warp) into pixels.
// Called by renderText() in paint-tools.mjs only when hasAdvanced(t); plain text keeps Paint's own simple drawing.
import { normFx, layoutLine, pathSampler, glyphsOnPath, warpImage } from './text-layout.mjs?v=fac0f6d8';

// helpers = { fontCss, wrapText, css } of paint-tools.mjs (passed in so this file imports nothing from it)
export function renderAdvancedText(t, { fontCss, wrapText, css }) {
  const fx = normFx(t.fx), size = t.size, hs = (+fx.hscale || 100) / 100, vs = (+fx.vscale || 100) / 100;
  const ol = fx.outline, ow = ol.on ? Math.max(0, +ol.width || 0) : 0;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
  const probe = mk(4, 4).getContext('2d');
  probe.font = fontCss(t); probe.fontKerning = fx.kerning === 'none' ? 'none' : 'normal';
  const measure = s => probe.measureText(s).width;
  const ascent = probe.measureText('M').fontBoundingBoxAscent || size * 0.8;
  const lh = Math.ceil(size * (+fx.leading || 125) / 100);
  const pad = Math.ceil(ow + Math.abs(+fx.baseline || 0) + size * 0.3 + 2);
  const onPath = !!(fx.path && fx.path.points?.length > 1);
  const lines = onPath ? [String(t.content).replace(/\s*\n\s*/g, ' ')] : wrapText(probe, t.content, t.w ? t.w / hs : 0);
  const laid = lines.map(s => layoutLine(s, measure, fx, size));
  let W, H, ox = 0, oy = 0; const glyphs = [], decor = []; // glyphs: { ch, x, y (baseline), a (turn), ax (left edge from x) }
  if (onPath) {
    const sampler = pathSampler(fx.path.points, !!fx.path.closed, !!fx.path.reverse), off = +fx.path.offset || 0;
    const placed = glyphsOnPath(laid[0].glyphs, sampler, off);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of placed) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    if (!placed.length) x0 = y0 = x1 = y1 = 0;
    const m = size * 1.3 + pad;
    ox = Math.floor(x0 - m); oy = Math.floor(y0 - m); W = Math.ceil(x1 - x0 + 2 * m); H = Math.ceil(y1 - y0 + 2 * m);
    for (const q of placed) if (!q.off && q.ch !== ' ') glyphs.push({ ch: q.ch, x: q.x - ox, y: q.y - oy, a: q.a, ax: -q.w / 2 }); // baseline on the path, letter centred
  } else {
    const wTxt = Math.max(1, ...laid.map(l => l.width)), boxW = t.w || Math.ceil(wTxt + 2);
    W = boxW + 2 * pad; H = Math.max(t.h || 0, lines.length * lh) + 2 * pad; ox = Math.round(t.x) - pad; oy = Math.round(t.y) - pad;
    const align = t.align || 'left';
    laid.forEach((l, k) => {
      const x0 = align === 'center' ? (boxW - l.width) / 2 : align === 'right' ? boxW - l.width - 1 : 1;
      const yb = k * lh + (lh - size) / 2 + ascent - (+fx.baseline || 0);
      for (const q of l.glyphs) if (q.ch !== ' ') glyphs.push({ ch: q.ch, x: pad + x0 + q.x, y: pad + yb, a: 0, ax: 0 });
      decor.push({ x: pad + x0, y: pad + yb, w: l.width });
    });
  }
  const cv = mk(W, H), g = cv.getContext('2d');
  if (t.opaque && !onPath) { g.fillStyle = css(t.bg); g.fillRect(0, 0, cv.width, cv.height); }
  const setup = c => { c.font = fontCss(t); c.fontKerning = 'none'; c.textBaseline = 'alphabetic'; c.lineJoin = 'round'; c.lineCap = 'round'; c.miterLimit = 2; };
  const glyphPass = (c, mode) => {
    for (const q of glyphs) {
      c.save(); c.translate(q.x, q.y); if (q.a) c.rotate(q.a); c.scale(hs, vs);
      if (mode === 'stroke') c.strokeText(q.ch, q.ax / hs, 0); else c.fillText(q.ch, q.ax / hs, 0);
      c.restore();
    }
  };
  const ring = inside => { // a stroke kept to the outside or to the inside of the letters, made on its own canvas
    const tc = mk(cv.width, cv.height), c = tc.getContext('2d'); setup(c);
    c.strokeStyle = css(ol.color); c.lineWidth = ow * 2; glyphPass(c, 'stroke');
    c.globalCompositeOperation = inside ? 'destination-in' : 'destination-out'; c.fillStyle = '#000'; glyphPass(c, 'fill');
    g.drawImage(tc, 0, 0);
  };
  setup(g); g.fillStyle = css(t.color);
  const fillOn = !ol.on || ol.fill !== false;
  if (!ol.on || ow <= 0) glyphPass(g, 'fill');
  else if (ol.pos === 'outside') { ring(false); if (fillOn) glyphPass(g, 'fill'); }
  else if (ol.pos === 'inside') { if (fillOn) glyphPass(g, 'fill'); ring(true); }
  else { if (fillOn) glyphPass(g, 'fill'); g.strokeStyle = css(ol.color); g.lineWidth = ow; glyphPass(g, 'stroke'); }
  if (!onPath && fillOn) for (const d of decor) {
    const th = Math.max(1, size / 14); g.fillStyle = css(t.color);
    if (t.underline) g.fillRect(d.x, d.y + size * 0.15, d.w, th);
    if (t.strike) g.fillRect(d.x, d.y - size * 0.3, d.w, th);
  }
  let img = { width: cv.width, height: cv.height, data: g.getImageData(0, 0, cv.width, cv.height).data };
  if (!onPath && fx.warp.style !== 'none') {
    if (!t.opaque) { const c = trimImage(img); if (c) { img = c.img; ox += c.x; oy += c.y; } } // the warp bends the letters, not the empty text box
    const r = warpImage(img, fx.warp); img = r.img; ox += r.ox; oy += r.oy;
  }
  return { img, x: ox, y: oy };
}

// The picture cut to its visible part (plus 1 px): { img, x, y } (x, y = how far the new corner is from the old), or null when empty.
export function trimImage(img) {
  const { width: w, height: h, data } = img; let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w - 1, x1 + 1); y1 = Math.min(h - 1, y1 + 1);
  const nw = x1 - x0 + 1, nh = y1 - y0 + 1, out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) out.set(data.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + nw) * 4), y * nw * 4);
  return { img: { width: nw, height: nh, data: out }, x: x0, y: y0 };
}
