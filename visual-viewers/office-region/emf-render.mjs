// Own EMF / WMF -> canvas renderer (MIT, written from the public Microsoft specs [MS-EMF], [MS-WMF], [MS-EMFPLUS]).
// Never throws on unknown records (they are skipped). renderMetafile() throws only when the bytes are not a metafile at all.
// Lazily imported by the slide/page renderers; the returned canvas is owned (and released) by the caller.
import {CJK_SANS_TAIL} from './font-fallback.mjs?v=67bf10ea';
import {colorFromBgr} from './colors.mjs?v=7596fc6e';
import {PX_PER_MM} from './office-units.mjs?v=effa3dc7';
import {codePageOf, decodeHighBytes} from '../rtf/rtf-tables.mjs';
const MAX_RECORDS = 400000;
const FONT_TAIL = CJK_SANS_TAIL;
const MM_UNITS = {2: .1, 3: .01, 4: .254, 5: .0254, 6: 25.4 / 1440};
const GENERIC = /^(system|fixedsys|terminal|ms sans serif|ms serif|small fonts|modern|roman|script)$/i;
const rgb = colorFromBgr; // COLORREF -> '#rrggbb' (only ever assigned to canvas styles)
const clampCanvas = (w, h, maxEdge, maxPx) => {
  let k = Math.min(1, maxEdge / Math.max(w, h), Math.sqrt(maxPx / (w * h)));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
};
export function metafileKind(bytes) {
  if (!bytes || bytes.length < 18) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 88 && v.getUint32(0, true) === 1 && v.getUint32(40, true) === 0x464D4520) return 'emf';
  if (v.getUint32(0, true) === 0x9AC6CDD7) return 'wmf';
  const t = v.getUint16(0, true);
  if ((t === 1 || t === 2) && v.getUint16(2, true) === 9) return 'wmf';
  return null;
}
// ---- DIB decoding (1/4/8/16/24/32 bpp, RLE4/8, BITFIELDS, embedded JPEG/PNG) -> {w,h,data:Uint8ClampedArray}|{img:Blob}
function decodeDib(v, biOff, biLen, bitsOff, bitsLen, usage) {
  const size = v.getUint32(biOff, true);
  let w, h, bpp, comp = 0, used = 0, hdr = size, top = false;
  if (size === 12) { w = v.getUint16(biOff + 4, true); h = v.getUint16(biOff + 6, true); bpp = v.getUint16(biOff + 10, true); }
  else {
    w = v.getInt32(biOff + 4, true); h = v.getInt32(biOff + 8, true); bpp = v.getUint16(biOff + 14, true);
    comp = v.getUint32(biOff + 16, true); used = v.getUint32(biOff + 32, true);
    if (h < 0) { top = true; h = -h; }
  }
  if (comp === 4 || comp === 5) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset + bitsOff, Math.min(bitsLen, v.byteLength - bitsOff));
    return {blob: new Blob([bytes], {type: comp === 4 ? 'image/jpeg' : 'image/png'})};
  }
  if (!(w > 0 && h > 0) || w * h > 64e6) return null;
  let masks = null, palOff = biOff + hdr;
  if (comp === 3) {
    if (size === 40) { masks = [v.getUint32(palOff, true), v.getUint32(palOff + 4, true), v.getUint32(palOff + 8, true), 0]; palOff += 12; }
    else masks = [v.getUint32(biOff + 40, true), v.getUint32(biOff + 44, true), v.getUint32(biOff + 48, true), size >= 56 ? v.getUint32(biOff + 52, true) : 0];
  }
  const nPal = bpp <= 8 ? (used || (1 << bpp)) : 0, pal = new Uint32Array(Math.max(nPal, 1));
  const entry = size === 12 ? 3 : 4;
  for (let i = 0; i < nPal && palOff + (i + 1) * entry <= v.byteLength; i++) {
    const o = palOff + i * entry; pal[i] = 0xFF000000 | (v.getUint8(o) << 16) | (v.getUint8(o + 1) << 8) | v.getUint8(o + 2); // BGR -> stored as ABGR little-endian below
  }
  const out = new Uint8ClampedArray(w * h * 4), o32 = new Uint32Array(out.buffer);
  const px = (b, g, r) => 0xFF000000 | (b << 16) | (g << 8) | r; // little-endian RGBA
  const palPx = i => { const q = pal[i] || 0; return px(q & 255, (q >> 8) & 255, (q >> 16) & 255); };
  const base = v.byteOffset + bitsOff, avail = Math.max(0, Math.min(bitsLen || v.byteLength, v.byteLength - bitsOff));
  const u8 = new Uint8Array(v.buffer, base, avail);
  const put = (x, y, val) => { if (x >= 0 && x < w && y >= 0 && y < h) o32[(top ? y : h - 1 - y) * w + x] = val; };
  if (comp === 1 || comp === 2) {
    let x = 0, y = 0, p = 0;
    while (p + 1 < u8.length && y < h) {
      const n = u8[p++], c = u8[p++];
      if (n > 0) {
        for (let i = 0; i < n; i++) put(x++, y, palPx(comp === 1 ? c : (i & 1 ? c & 15 : c >> 4)));
      } else if (c === 0) { x = 0; y++; }
      else if (c === 1) break;
      else if (c === 2) { x += u8[p++]; y += u8[p++]; }
      else {
        for (let i = 0; i < c; i++) {
          const b = comp === 1 ? u8[p + i] : u8[p + (i >> 1)];
          put(x++, y, palPx(comp === 1 ? b : (i & 1 ? b & 15 : b >> 4)));
        }
        const bytes = comp === 1 ? c : (c + 1) >> 1; p += bytes + (bytes & 1);
      }
    }
    return {w, h, data: out};
  }
  const stride = ((w * bpp + 31) >> 5) << 2;
  const shiftOf = m => { if (!m) return [0, 0]; let s = 0; while (!((m >>> s) & 1)) s++; let b = 0; while ((m >>> (s + b)) & 1) b++; return [s, b]; };
  const M = masks || (bpp === 16 ? [0x7C00, 0x3E0, 0x1F, 0] : [0xFF0000, 0xFF00, 0xFF, 0]);
  const sh = M.map(shiftOf);
  const chan = (val, k) => { const [s, b] = sh[k]; if (!b) return 255; const m = (1 << b) - 1; return Math.round(((val >>> s) & m) * 255 / m); };
  let anyAlpha = false;
  for (let y = 0; y < h; y++) {
    const row = y * stride; if (row + stride > u8.length + 3) break;
    for (let x = 0; x < w; x++) {
      let val;
      if (bpp === 24) { const q = row + x * 3; val = px(u8[q], u8[q + 1], u8[q + 2]); }
      else if (bpp === 32) {
        const q = row + x * 4, raw = (u8[q] | (u8[q + 1] << 8) | (u8[q + 2] << 16) | (u8[q + 3] << 24)) >>> 0;
        if (masks) { val = px(chan(raw, 2), chan(raw, 1), chan(raw, 0)) & 0xFFFFFF; const al = M[3] ? chan(raw, 3) : 255; if (al !== 255) anyAlpha = true; val = (val | (al << 24)) >>> 0; }
        else { val = px(u8[q], u8[q + 1], u8[q + 2]); if (u8[q + 3]) anyAlpha = true; val = (val & 0xFFFFFF | (u8[q + 3] << 24)) >>> 0; }
      } else if (bpp === 16) { const q = row + x * 2, raw = u8[q] | (u8[q + 1] << 8); val = px(chan(raw, 2), chan(raw, 1), chan(raw, 0)); }
      else if (bpp === 8) val = palPx(u8[row + x]);
      else if (bpp === 4) { const b = u8[row + (x >> 1)]; val = palPx(x & 1 ? b & 15 : b >> 4); }
      else if (bpp === 1) val = palPx((u8[row + (x >> 3)] >> (7 - (x & 7))) & 1);
      else return null;
      o32[(top ? y : h - 1 - y) * w + x] = val;
    }
  }
  if (bpp === 32 && !anyAlpha) for (let i = 0; i < o32.length; i++) o32[i] |= 0xFF000000;
  return {w, h, data: out};
}
async function dibToCanvas(v, biOff, biLen, bitsOff, bitsLen, usage) {
  let d; try { d = decodeDib(v, biOff, biLen, bitsOff, bitsLen, usage); } catch { return null; }
  if (!d) return null;
  if (d.blob) { try { const bm = await createImageBitmap(d.blob), c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; c.getContext('2d').drawImage(bm, 0, 0); bm.close?.(); return c; } catch { return null; } }
  const c = document.createElement('canvas'); c.width = d.w; c.height = d.h;
  c.getContext('2d').putImageData(new ImageData(d.data, d.w, d.h), 0, 0); return c;
}
// ---- shared GDI-like device context
class DC {
  constructor(ctx, base, pxPerMm) {
    this.ctx = ctx; this.base = base; this.pxPerMm = pxPerMm;
    this.st = {map: 1, wo: [0, 0], we: [1, 1], vo: [0, 0], ve: [1, 1], world: new DOMMatrix(), pen: {w: 0, col: 0, style: 0, null: false}, brush: {col: 0xFFFFFF, null: false},
      font: null, tc: 0, bc: 0xFFFFFF, bkMode: 2, ta: 0, fill: 1, pos: [0, 0], arcCCW: true, miter: 10};
    this.stack = []; this.objs = new Map(); this.path = null; this.depth = 0; ctx.save(); this.apply();
  }
  mapMatrix() {
    const s = this.st, m = new DOMMatrix();
    let sx, sy;
    if (s.map === 7 || s.map === 8) { sx = s.ve[0] / (s.we[0] || 1); sy = s.ve[1] / (s.we[1] || 1); if (s.map === 7) { const k = Math.min(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * k; sy = Math.sign(sy || 1) * k; } }
    else if (MM_UNITS[s.map]) { sx = this.pxPerMm * MM_UNITS[s.map]; sy = -sx; }
    else { sx = 1; sy = 1; }
    // device = (logical - windowOrg) * scale + viewportOrg
    return m.translate(s.vo[0], s.vo[1]).scale(sx, sy).translate(-s.wo[0], -s.wo[1]);
  }
  apply() { const s = this.st, m = this.base.multiply(this.mapMatrix()).multiply(s.world); this.m = m; this.ctx.setTransform(m); }
  save() { this.stack.push({st: {...this.st, world: DOMMatrix.fromMatrix(this.st.world), wo: [...this.st.wo], we: [...this.st.we], vo: [...this.st.vo], ve: [...this.st.ve], pos: [...this.st.pos]}}); this.ctx.save(); }
  restore(n) {
    let k = n < 0 ? -n : this.stack.length - n + 1; if (!(k >= 1)) k = 1; k = Math.min(k, this.stack.length);
    let top; while (k-- > 0) { top = this.stack.pop(); this.ctx.restore(); }
    if (top) { this.st = top.st; this.apply(); }
  }
  resetClip() { if (!this.stack.length) { this.ctx.restore(); this.ctx.save(); this.apply(); } }
  setTransform(x, mode) {
    const s = this.st, X = new DOMMatrix([x[0], x[1], x[2], x[3], x[4], x[5]]);
    if (mode === 1) s.world = new DOMMatrix(); else if (mode === 2) s.world = s.world.multiply(X); else if (mode === 3) s.world = X.multiply(s.world); else if (mode === 4) s.world = X;
    this.apply();
  }
  strokeStyle(p) {
    const c = this.ctx, pen = this.st.pen, sc = Math.hypot(this.m.a, this.m.b) || 1;
    c.strokeStyle = rgb(pen.col); c.lineWidth = pen.w > 0 && !pen.cosmetic ? pen.w : 1 / sc;
    const st = pen.style & 15, u = Math.max(c.lineWidth, 1 / sc);
    c.setLineDash(st === 1 ? [u * 6, u * 2] : st === 2 ? [u, u * 2] : st === 3 ? [u * 6, u * 2, u, u * 2] : st === 4 ? [u * 6, u * 2, u, u * 2, u, u * 2] : st === 7 && pen.dash ? pen.dash : []);
    const cap = pen.style & 0xF00, join = pen.style & 0xF000;
    c.lineCap = pen.geom ? (cap === 0x100 ? 'butt' : cap === 0x200 ? 'square' : 'round') : 'round';
    c.lineJoin = pen.geom ? (join === 0x1000 ? 'bevel' : join === 0x2000 ? 'miter' : 'round') : 'round'; c.miterLimit = this.st.miter;
  }
  paint(p, doFill, doStroke) {
    const c = this.ctx, s = this.st;
    if (doFill && !s.brush.null) { c.fillStyle = s.brush.pattern ?? rgb(s.brush.col); c.fill(p, s.fill === 2 ? 'nonzero' : 'evenodd'); }
    if (doStroke && !s.pen.null) { this.strokeStyle(); c.stroke(p); }
  }
  shape(build, doFill = true, doStroke = true) { if (this.path) { build(this.path); return; } const p = new Path2D(); build(p); this.paint(p, doFill, doStroke); }
  fontCss(f) {
    if (!f) return null;
    const em = f.h < 0 ? -f.h : f.h / 1.15, face = (f.face || '').replace(/["'\\]/g, '');
    const fam = face && !GENERIC.test(face) ? `"${face}",${FONT_TAIL}` : FONT_TAIL;
    return {css: `${f.italic ? 'italic ' : ''}${f.weight >= 600 ? 'bold ' : ''}${Math.max(1, em)}px ${fam}`, em};
  }
  text(str, x, y, dx, opts) {
    const c = this.ctx, s = this.st, fc = this.fontCss(s.font) ?? this.fontCss({h: -12, weight: 400}); if (!str) return;
    c.save(); c.font = fc.css; c.fillStyle = rgb(s.tc); c.textBaseline = 'alphabetic';
    let ta = s.ta; if (ta & 1) { x = s.pos[0]; y = s.pos[1]; }
    const ang = -((s.font?.esc ?? 0) / 10) * Math.PI / 180;
    c.translate(x, y); if (this.m.d * this.m.a < 0 || this.m.d < 0 && this.m.a > 0) c.scale(1, -1); if (ang) c.rotate(ang);
    let total = 0; const adv = []; if (dx && dx.length) { for (let i = 0; i < str.length; i++) { adv.push(dx[i] ?? 0); total += dx[i] ?? 0; } } else total = c.measureText(str).width;
    const hz = ta & 6, vt = ta & 24, ox = hz === 6 ? -total / 2 : hz === 2 ? -total : 0, oy = vt === 24 ? 0 : vt === 8 ? -fc.em * .2 : fc.em * .8;
    if (s.bkMode === 2 && !(opts & 0)) { c.fillStyle = rgb(s.bc); c.fillRect(ox, oy - fc.em * .8, total, fc.em * 1.15); c.fillStyle = rgb(s.tc); }
    if (adv.length) { let cx = ox; for (let i = 0; i < str.length; i++) { c.fillText(str[i], cx, oy); cx += adv[i]; } } else c.fillText(str, ox, oy);
    if (s.font?.under || s.font?.strike) { c.strokeStyle = rgb(s.tc); c.lineWidth = Math.max(1, fc.em / 14); c.beginPath(); if (s.font.under) { c.moveTo(ox, oy + fc.em * .1); c.lineTo(ox + total, oy + fc.em * .1); } if (s.font.strike) { c.moveTo(ox, oy - fc.em * .3); c.lineTo(ox + total, oy - fc.em * .3); } c.stroke(); }
    c.restore(); if (ta & 1) s.pos = [x + total, y];
  }
  arc(p, l, t, r, b, sx, sy, ex, ey, kind) {
    const cx = (l + r) / 2, cy = (t + b) / 2, rx = Math.abs(r - l) / 2, ry = Math.abs(b - t) / 2; if (!rx || !ry) return;
    const a1 = Math.atan2((sy - cy) / ry, (sx - cx) / rx), a2 = Math.atan2((ey - cy) / ry, (ex - cx) / rx);
    const ccw = this.st.arcCCW, full = a1 === a2;
    const x1 = cx + rx * Math.cos(a1), y1 = cy + ry * Math.sin(a1);
    if (kind === 'pie') p.moveTo(cx, cy), p.lineTo(x1, y1); else if (kind === 'arcto' && this.path) p.lineTo(x1, y1); else p.moveTo(x1, y1);
    if (full) p.ellipse(cx, cy, rx, ry, 0, a1, a1 + (ccw ? -2 : 2) * Math.PI, ccw); else p.ellipse(cx, cy, rx, ry, 0, a1, a2, ccw);
    if (kind === 'pie') p.closePath(); else if (kind === 'chord') p.closePath();
    return [cx + rx * Math.cos(a2), cy + ry * Math.sin(a2)];
  }
  async blit(canvas, sx, sy, sw, sh, dx, dy, dw, dh, alpha, key) {
    if (!canvas || !dw || !dh) return;
    const c = this.ctx; sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(sw || canvas.width, canvas.width - sx); sh = Math.min(sh || canvas.height, canvas.height - sy);
    if (!(sw > 0 && sh > 0)) return;
    c.save(); if (alpha != null) c.globalAlpha = alpha;
    if (dw < 0 || dh < 0) { c.translate(dw < 0 ? dx : dx, dy); }
    c.imageSmoothingEnabled = true; c.drawImage(canvas, sx, sy, sw, sh, Math.min(dx, dx + dw), Math.min(dy, dy + dh), Math.abs(dw), Math.abs(dh)); c.restore();
  }
}
function addPoly(p, pts, close) { if (!pts.length) return; p.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]); if (close) p.closePath(); }
function addBez(p, pts) { p.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i + 2 < pts.length; i += 3) p.bezierCurveTo(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], pts[i + 2][0], pts[i + 2][1]); }
// ---------------------------------------------------------------- EMF
async function playEmf(bytes, ctx, outW, outH, signal) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), len = bytes.length;
  const i32 = o => v.getInt32(o, true), u32 = o => v.getUint32(o, true), f32 = o => v.getFloat32(o, true);
  let [bl, bt, br, bb] = [i32(8), i32(12), i32(16), i32(20)], [fl, ft, fr, fb] = [i32(24), i32(28), i32(32), i32(36)];
  const dev = [i32(72), i32(76)], mm = [i32(80), i32(84)], pxPerMm = mm[0] > 0 ? dev[0] / mm[0] : 3.78, pyPerMm = mm[1] > 0 ? dev[1] / mm[1] : pxPerMm;
  let rect;
  if (fr > fl && fb > ft && mm[0] > 0) rect = [fl * pxPerMm / 100, ft * pyPerMm / 100, fr * pxPerMm / 100, fb * pyPerMm / 100];
  else rect = [bl, bt, br + 1, bb + 1];
  if (!(rect[2] > rect[0] && rect[3] > rect[1])) throw Error('empty metafile');
  const base = new DOMMatrix().scale(outW / (rect[2] - rect[0]), outH / (rect[3] - rect[1])).translate(-rect[0], -rect[1]);
  const dc = new DC(ctx, base, pxPerMm);
  const nHandles = u32(56); const stock = n => {
    const col = [0xFFFFFF, 0xC0C0C0, 0x808080, 0x404040, 0, 0, 0xFFFFFF, 0, 0][n];
    if (n <= 5) return {t: 'b', null: n === 5, col};
    if (n <= 8) return {t: 'p', null: n === 8, col, w: 0, style: n === 8 ? 5 : 0};
    if (n === 18) return {t: 'b', col: 0xFFFFFF}; if (n === 19) return {t: 'p', col: 0, w: 0, style: 0};
    return {t: 'f', h: -12, weight: n === 13 ? 700 : 400, face: ''};
  };
  const select = o => { if (!o) return; const s = dc.st; if (o.t === 'p') s.pen = o; else if (o.t === 'b') s.brush = o; else if (o.t === 'f') s.font = o; };
  const pts = (o, n, wide) => { const a = []; for (let i = 0; i < n; i++) a.push(wide ? [i32(o + i * 8), i32(o + i * 8 + 4)] : [v.getInt16(o + i * 4, true), v.getInt16(o + i * 4 + 2, true)]); return a; };
  const rectAt = o => [i32(o), i32(o + 4), i32(o + 8), i32(o + 12)];
  let emfPlus = null; let dual = true;
  let pos = 0, n = 0;
  const text16 = (o, cnt) => { let s = ''; for (let i = 0; i < cnt && o + i * 2 + 2 <= len; i++) s += String.fromCharCode(v.getUint16(o + i * 2, true)); return s; };
  while (pos + 8 <= len && n++ < MAX_RECORDS) {
    const type = u32(pos), size = u32(pos + 4); if (size < 8 || pos + size > len) break;
    if ((n & 255) === 0) { await new Promise(r => setTimeout(r, 0)); signal?.throwIfAborted(); }
    const R = pos; pos += size;
    try {
      switch (type) {
        case 14: pos = len; break;
        case 70: { // GDICOMMENT: look for EMF+ header to learn if EMF records are also present
          if (size >= 24 && u32(R + 12) === 0x2B464D45 && !emfPlus) { const flags = v.getUint16(R + 18, true); emfPlus = {start: R + 16}; if (size >= 36) dual = (v.getUint32(R + 28, true) & 1) === 1; }
          break; }
        case 9: dc.st.we = [i32(R + 8), i32(R + 12)]; dc.apply(); break;
        case 10: dc.st.wo = [i32(R + 8), i32(R + 12)]; dc.apply(); break;
        case 11: dc.st.ve = [i32(R + 8), i32(R + 12)]; dc.apply(); break;
        case 12: dc.st.vo = [i32(R + 8), i32(R + 12)]; dc.apply(); break;
        case 17: { const m = u32(R + 8); dc.st.map = m; if (MM_UNITS[m] || m === 1) { dc.st.we = [1, 1]; dc.st.ve = [1, 1]; } dc.apply(); break; }
        case 31: dc.st.ve = [dc.st.ve[0] * i32(R + 8) / (i32(R + 12) || 1), dc.st.ve[1] * i32(R + 16) / (i32(R + 20) || 1)]; dc.apply(); break;
        case 32: dc.st.we = [dc.st.we[0] * i32(R + 8) / (i32(R + 12) || 1), dc.st.we[1] * i32(R + 16) / (i32(R + 20) || 1)]; dc.apply(); break;
        case 18: dc.st.bkMode = u32(R + 8); break;
        case 19: dc.st.fill = u32(R + 8); break;
        case 22: dc.st.ta = u32(R + 8); break;
        case 24: dc.st.tc = u32(R + 8) & 0xFFFFFF; break;
        case 25: dc.st.bc = u32(R + 8) & 0xFFFFFF; break;
        case 33: dc.save(); break;
        case 34: dc.restore(i32(R + 8)); break;
        case 35: dc.setTransform([f32(R + 8), f32(R + 12), f32(R + 16), f32(R + 20), f32(R + 24), f32(R + 28)], 4); break;
        case 36: dc.setTransform([f32(R + 8), f32(R + 12), f32(R + 16), f32(R + 20), f32(R + 24), f32(R + 28)], u32(R + 32)); break;
        case 57: dc.st.arcCCW = u32(R + 8) === 1; break;
        case 58: dc.st.miter = Math.max(1, u32(R + 8) || 10); break;
        case 27: dc.st.pos = [i32(R + 8), i32(R + 12)]; if (dc.path) dc.path.moveTo(...dc.st.pos); break;
        case 54: { const p0 = dc.st.pos, p1 = [i32(R + 8), i32(R + 12)]; dc.shape(p => { if (!dc.path) p.moveTo(...p0); p.lineTo(...p1); }, false, true); dc.st.pos = p1; break; }
        case 37: { const ih = u32(R + 8); if (ih & 0x80000000) select(stock(ih & 0x7FFFFFFF)); else select(dc.objs.get(ih)); break; }
        case 40: dc.objs.delete(u32(R + 8)); break;
        case 38: { const ih = u32(R + 8), style = u32(R + 12), w = i32(R + 16); dc.objs.set(ih, {t: 'p', style, w, col: u32(R + 24) & 0xFFFFFF, null: (style & 15) === 5, cosmetic: false}); break; }
        case 95: { const ih = u32(R + 8), style = u32(R + 28), w = u32(R + 32), col = u32(R + 40) & 0xFFFFFF, ne = u32(R + 48), dash = []; for (let i = 0; i < ne && i < 16; i++) dash.push(u32(R + 52 + i * 4)); dc.objs.set(ih, {t: 'p', style, w, col, null: (style & 15) === 5 || u32(R + 36) === 1, geom: (style & 0x30000) !== 0 || true, dash: dash.length ? dash : null, cosmetic: (style & 0x30000) === 0 && w <= 1 && false}); break; }
        case 39: { const ih = u32(R + 8), style = u32(R + 12); dc.objs.set(ih, {t: 'b', null: style === 1, col: u32(R + 16) & 0xFFFFFF}); break; }
        case 94: { const ih = u32(R + 8); const o = {t: 'b', col: 0x808080}; const bo = u32(R + 16), bs = u32(R + 20), go = u32(R + 24), gs = u32(R + 28); dc.objs.set(ih, o);
          dibToCanvas(v, R + bo, bs, R + go, gs, u32(R + 12)).then(cv => { if (cv) o.pattern = ctx.createPattern(cv, 'repeat'); }).catch(() => 0); await Promise.resolve(); break; }
        case 82: { const ih = u32(R + 8), h = i32(R + 12), esc = i32(R + 20), wt = i32(R + 28); let face = ''; for (let i = 0; i < 32; i++) { const ch = v.getUint16(R + 40 + i * 2, true); if (!ch) break; face += String.fromCharCode(ch); }
          dc.objs.set(ih, {t: 'f', h, esc, weight: wt, italic: v.getUint8(R + 32) !== 0, under: v.getUint8(R + 33) !== 0, strike: v.getUint8(R + 34) !== 0, face}); break; }
        case 59: dc.path = new Path2D(); break;
        case 60: break;
        case 61: dc.path?.closePath(); break;
        case 68: dc.path = null; break;
        case 62: case 63: case 64: { const p = dc.path; if (p) { dc.path = null; dc.paint(p, type !== 64, type !== 62); } break; }
        case 67: { const p = dc.path; dc.path = null; if (p) { const m = u32(R + 8); if (m === 5) dc.resetClip(); ctx.clip(p, dc.st.fill === 2 ? 'nonzero' : 'evenodd'); } break; }
        case 30: { const [l, t, r, b] = rectAt(R + 8); const p = new Path2D(); p.rect(l, t, r - l, b - t); ctx.clip(p); break; }
        case 29: { const [l, t, r, b] = rectAt(R + 8); const p = new Path2D(); p.rect(-1e7, -1e7, 2e7, 2e7); p.rect(l, t, r - l, b - t); ctx.clip(p, 'evenodd'); break; }
        case 75: { const cb = u32(R + 8), mode = u32(R + 12); if (cb === 0) { dc.resetClip(); break; } const cnt = u32(R + 16 + 8), p = new Path2D(); for (let i = 0; i < cnt && i < 20000; i++) { const [l, t, r, b] = rectAt(R + 16 + 32 + i * 16); p.rect(l, t, r - l, b - t); } if (mode === 5) dc.resetClip(); ctx.clip(p); break; }
        case 43: { const [l, t, r, b] = rectAt(R + 8); dc.shape(p => p.rect(l, t, r - l, b - t)); break; }
        case 42: { const [l, t, r, b] = rectAt(R + 8); dc.shape(p => { p.moveTo(r, (t + b) / 2); p.ellipse((l + r) / 2, (t + b) / 2, Math.abs(r - l) / 2, Math.abs(b - t) / 2, 0, 0, Math.PI * 2); }); break; }
        case 44: { const [l, t, r, b] = rectAt(R + 8), cw = i32(R + 24), ch = i32(R + 28); dc.shape(p => p.roundRect(Math.min(l, r), Math.min(t, b), Math.abs(r - l), Math.abs(b - t), [[Math.min(cw / 2, Math.abs(r - l) / 2), Math.min(ch / 2, Math.abs(b - t) / 2)]])); break; }
        case 45: case 46: case 47: case 55: { const [l, t, r, b] = rectAt(R + 8); let end; const kind = type === 45 ? 'arc' : type === 46 ? 'chord' : type === 47 ? 'pie' : 'arcto';
          dc.shape(p => { end = dc.arc(p, l, t, r, b, i32(R + 24), i32(R + 28), i32(R + 32), i32(R + 36), kind); }, kind !== 'arc' && kind !== 'arcto', true); if (end && kind === 'arcto') dc.st.pos = end; break; }
        case 41: { const cx = i32(R + 8), cy = i32(R + 12), rad = u32(R + 16), a0 = f32(R + 20) * Math.PI / 180, sw = f32(R + 24) * Math.PI / 180;
          dc.shape(p => { p.moveTo(...dc.st.pos); p.lineTo(cx + rad * Math.cos(a0), cy - rad * Math.sin(a0)); p.arc(cx, cy, rad, -a0, -(a0 + sw), sw > 0); }, false, true); break; }
        case 2: case 3: case 4: case 5: case 6: case 85: case 86: case 87: case 88: case 89: {
          const wide = type < 10, t = wide ? type : type - 83, cnt = u32(R + 24), a = pts(R + 28, Math.min(cnt, (size - 28) / (wide ? 8 : 4) | 0), wide);
          if (!a.length) break;
          if (t === 2) dc.shape(p => addBez(p, a), false, true);
          else if (t === 3) dc.shape(p => addPoly(p, a, true));
          else if (t === 4) dc.shape(p => addPoly(p, a, false), false, true);
          else if (t === 5) { const p0 = dc.st.pos; dc.shape(p => { if (!dc.path) p.moveTo(...p0); for (let i = 0; i + 2 < a.length; i += 3) p.bezierCurveTo(a[i][0], a[i][1], a[i + 1][0], a[i + 1][1], a[i + 2][0], a[i + 2][1]); }, false, true); dc.st.pos = a[a.length - 1]; }
          else if (t === 6) { const p0 = dc.st.pos; dc.shape(p => { if (!dc.path) p.moveTo(...p0); for (const q of a) p.lineTo(q[0], q[1]); }, false, true); dc.st.pos = a[a.length - 1]; }
          break; }
        case 7: case 8: case 90: case 91: { const wide = type < 10, np = u32(R + 24), tot = u32(R + 28); if (np > 100000) break; let o = R + 32 + np * 4; const all = pts(o, Math.min(tot, (size - 32 - np * 4) / (wide ? 8 : 4) | 0), wide), poly = type === 8 || type === 91;
          dc.shape(p => { let k = 0; for (let i = 0; i < np; i++) { const c = u32(R + 32 + i * 4); addPoly(p, all.slice(k, k + c), poly); k += c; } }, poly, !poly || true); break; }
        case 56: case 92: { const wide = type === 56, cnt = u32(R + 24); let o = R + 28; const a = pts(o, cnt, wide), tOff = o + cnt * (wide ? 8 : 4); let cur = dc.st.pos;
          dc.shape(p => { for (let i = 0; i < cnt; i++) { const f = v.getUint8(tOff + i) & 0xFF, t = f & 7; if (t === 6) p.moveTo(...a[i]); else if (t === 2) p.lineTo(...a[i]); else if (t === 4 && i + 2 < cnt) { p.bezierCurveTo(...a[i], ...a[i + 1], ...a[i + 2]); i += 2; } } }, false, true); break; }
        case 83: case 84: { const rx = i32(R + 36), ry = i32(R + 40), cnt = u32(R + 44), so = u32(R + 48), opt = u32(R + 52), dxo = u32(R + 72);
          let str; if (type === 84) str = text16(R + so, cnt); else { let s = ''; for (let i = 0; i < cnt; i++) s += String.fromCharCode(v.getUint8(R + so + i)); str = s; }
          let dx = null; if (dxo && R + dxo + cnt * 4 <= len) { dx = []; for (let i = 0; i < cnt; i++) dx.push(i32(R + dxo + i * 4)); }
          if (!dc.path) dc.text(str, rx, ry, dx, opt); break; }
        case 108: { const x = i32(R + 8), y = i32(R + 12), cnt = u32(R + 16), opt = u32(R + 20); let o = R + 36; if (!(opt & 0x100)) o += 16; let s = ''; if (opt & 0x200) for (let i = 0; i < cnt; i++) s += String.fromCharCode(v.getUint8(o + i)); else s = text16(o, cnt); dc.text(s, x, y, null, opt); break; }
        case 81: { const xd = i32(R + 24), yd = i32(R + 28), xs = i32(R + 32), ys = i32(R + 36), cxs = i32(R + 40), cys = i32(R + 44), bo = u32(R + 48), bs = u32(R + 52), go = u32(R + 56), gs = u32(R + 60), cxd = i32(R + 72), cyd = i32(R + 76);
          if (bs) { const cv = await dibToCanvas(v, R + bo, bs, R + go, gs, u32(R + 64)); await dc.blit(cv, xs, ys, cxs, cys, xd, yd, cxd, cyd); } break; }
        case 80: { const xd = i32(R + 24), yd = i32(R + 28), xs = i32(R + 32), ys = i32(R + 36), cx = i32(R + 40), cy = i32(R + 44), bo = u32(R + 48), bs = u32(R + 52), go = u32(R + 56), gs = u32(R + 60);
          if (bs) { const cv = await dibToCanvas(v, R + bo, bs, R + go, gs, u32(R + 64)); await dc.blit(cv, xs, ys, cx, cy, xd, yd, cx, cy); } break; }
        case 76: case 77: case 78: case 114: case 116: {
          const xd = i32(R + 24), yd = i32(R + 28), cxd = i32(R + 32), cyd = i32(R + 36), rop = u32(R + 40), xs = i32(R + 44), ys = i32(R + 48), bo = u32(R + 84), bs = u32(R + 88), go = u32(R + 92), gs = u32(R + 96);
          if (!bs) { if (rop === 0xF00021 || rop === 0x42 || rop === 0xFF0062) { const col = rop === 0x42 ? 0 : rop === 0xFF0062 ? 0xFFFFFF : null; const p = new Path2D(); p.rect(xd, yd, cxd, cyd); ctx.fillStyle = col == null ? (dc.st.brush.pattern ?? rgb(dc.st.brush.col)) : rgb(col); if (!(col == null && dc.st.brush.null)) ctx.fill(p); } break; }
          const cxs = type === 76 ? cxd : i32(R + 100), cys = type === 76 ? cyd : (type === 78 ? cyd : i32(R + 104));
          const cv = await dibToCanvas(v, R + bo, bs, R + go, gs, u32(R + 80));
          if (type === 116 && cv) { const kc = rop & 0xFFFFFF, x = cv.getContext('2d'), id = x.getImageData(0, 0, cv.width, cv.height), d = id.data; for (let i = 0; i < d.length; i += 4) if ((d[i] | (d[i + 1] << 8) | (d[i + 2] << 16)) === kc) d[i + 3] = 0; x.putImageData(id, 0, 0); }
          await dc.blit(cv, xs, ys, type === 78 || type === 76 ? cxd : cxs, type === 78 || type === 76 ? cyd : cys, xd, yd, cxd, cyd, type === 114 ? ((rop >>> 16) & 255) / 255 : null); break; }
        case 118: { const nv = u32(R + 24), nt = u32(R + 28), mode = u32(R + 32); if (mode > 1 || nv > 4096) break; const vx = []; for (let i = 0; i < nv; i++) { const o = R + 36 + i * 16; vx.push({x: i32(o), y: i32(o + 4), c: `rgb(${v.getUint16(o + 8, true) >> 8},${v.getUint16(o + 10, true) >> 8},${v.getUint16(o + 12, true) >> 8})`}); }
          let o = R + 36 + nv * 16; for (let i = 0; i < nt && i < 4096; i++, o += 8) { const a = vx[u32(o)], b = vx[u32(o + 4)]; if (!a || !b) continue; const l = Math.min(a.x, b.x), r = Math.max(a.x, b.x), t = Math.min(a.y, b.y), bt2 = Math.max(a.y, b.y); const g = mode === 0 ? ctx.createLinearGradient(a.x, 0, b.x, 0) : ctx.createLinearGradient(0, a.y, 0, b.y); g.addColorStop(0, a.c); g.addColorStop(1, b.c); ctx.fillStyle = g; ctx.fillRect(l, t, r - l, bt2 - t); } break; }
        default: break;
      }
    } catch (e) { if (e?.name === 'AbortError') throw e; }
  }
  if (emfPlus && !dual) { try { await playEmfPlusOnly(bytes, v, dc, ctx); } catch (e) { if (e?.name === 'AbortError') throw e; } }
}
// ---- EMF+ subset used only when the file has no EMF fallback records (non-dual). Skipped silently otherwise.
async function playEmfPlusOnly(bytes, v, dc, ctx) {
  const len = bytes.length, objs = new Map(); let pos = 100, page = {u: 2, s: 1}, world = new DOMMatrix(), stack = [];
  const argb = c => `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${((c >>> 24) & 255) / 255})`;
  const view = () => { const m = dc.base; const s = page.u === 0 || page.u === 2 ? 1 : 1; ctx.setTransform(m.multiply(world)); };
  const floatPts = (o, n, compressed) => { const a = []; for (let i = 0; i < n; i++) a.push(compressed ? [v.getInt16(o + i * 4, true), v.getInt16(o + i * 4 + 2, true)] : [v.getFloat32(o + i * 8, true), v.getFloat32(o + i * 8 + 4, true)]); return a; };
  const buildPath = (data) => { const p = new Path2D(), n = v.getUint32(data + 4, true), fl = v.getUint16(data + 8, true), comp = !!(fl & 0x4000), ps = comp ? 4 : 8; let o = data + 12; const a = floatPts(o, n, comp); o += n * ps; const t = []; for (let i = 0; i < n; i++) t.push(v.getUint8(o + i)); let start = true;
    for (let i = 0; i < n; i++) { const ty = t[i] & 15; if (ty === 0) { p.moveTo(...a[i]); start = false; } else if (ty === 1) p.lineTo(...a[i]); else if (ty === 3 && i + 2 < n) { p.bezierCurveTo(...a[i], ...a[i + 1], ...a[i + 2]); i += 2; } if (t[i] & 0x80) p.closePath(); } return p; };
  const penStroke = (pen) => { ctx.strokeStyle = pen.col; ctx.lineWidth = pen.w || 1; };
  view();
  while (pos + 12 <= len) {
    const ty = v.getUint16(pos, true), fl = v.getUint16(pos + 2, true), sz = v.getUint32(pos + 4, true), ds = v.getUint32(pos + 8, true); if (sz < 12 || pos + sz > len) break; const d = pos + 12, R = pos; pos += sz;
    if (ty === 0x4004 || ty === 0x4003) { /* header skipped / EOF */ if (ty === 0x4003) break; continue; }
    try {
      if (ty === 0x4008) { const id = fl & 255, kind = (fl >> 8) & 127; if (kind === 2) { objs.set(id, {t: 'b', col: argb(v.getUint32(d + 8, true))}); } else if (kind === 1) { const w = v.getFloat32(d + 8, true); const flags = v.getUint32(d + 12, true); let o = d + 16 + 4; /* PenData then brush */ o = d + 12 + 8; const penFlags = v.getUint32(d + 8, true); let off = d + 8 + 12 + 4; /* approx: skip optional */ objs.set(id, {t: 'p', w: w, col: 'rgba(0,0,0,1)', penData: true, d}); } else if (kind === 3) objs.set(id, {t: 'path', p: buildPath(d)}); else if (kind === 5) { objs.set(id, {t: 'img', d, size: ds, R}); } }
      else if (ty === 0x402A) { /* SetWorldTransform */ world = new DOMMatrix([v.getFloat32(d, true), v.getFloat32(d + 4, true), v.getFloat32(d + 8, true), v.getFloat32(d + 12, true), v.getFloat32(d + 16, true), v.getFloat32(d + 20, true)]); view(); }
      else if (ty === 0x402B) { world = new DOMMatrix(); view(); }
      else if (ty === 0x402C) { const X = new DOMMatrix([v.getFloat32(d, true), v.getFloat32(d + 4, true), v.getFloat32(d + 8, true), v.getFloat32(d + 12, true), v.getFloat32(d + 16, true), v.getFloat32(d + 20, true)]); world = (fl & 0x2000) ? world.multiply(X) : X.multiply(world); view(); }
      else if (ty === 0x401E) { stack.push(world); ctx.save(); }
      else if (ty === 0x401F) { if (stack.length) { world = stack.pop(); ctx.restore(); view(); } }
      else if (ty === 0x400A || ty === 0x400B) { /* FillRects / DrawRects */ const brushColor = ty === 0x400A ? (fl & 0x8000 ? argb(v.getUint32(d, true)) : null) : null; const cnt = v.getUint32(d + 4, true), comp = !!(fl & 0x4000); let o = d + 8; for (let i = 0; i < cnt; i++) { const r = comp ? [v.getInt16(o, true), v.getInt16(o + 2, true), v.getInt16(o + 4, true), v.getInt16(o + 6, true)] : [v.getFloat32(o, true), v.getFloat32(o + 4, true), v.getFloat32(o + 8, true), v.getFloat32(o + 12, true)]; o += comp ? 8 : 16; if (ty === 0x400A) { ctx.fillStyle = brushColor ?? objs.get(v.getUint32(d, true))?.col ?? '#000'; ctx.fillRect(r[0], r[1], r[2], r[3]); } } }
      else if (ty === 0x400D) { /* DrawLines pen id in flags low byte */ const pen = objs.get(fl & 255); const cnt = v.getUint32(d, true), comp = !!(fl & 0x4000); const a = floatPts(d + 4, cnt, comp); const p = new Path2D(); addPoly(p, a, false); ctx.strokeStyle = pen?.col ?? '#000'; ctx.lineWidth = pen?.w || 1; ctx.stroke(p); }
      else if (ty === 0x4014) { const br = fl & 0x8000 ? argb(v.getUint32(d, true)) : objs.get(v.getUint32(d, true))?.col ?? '#000'; const o = objs.get(fl & 255); if (o?.p) { ctx.fillStyle = br; ctx.fill(o.p); } }
      else if (ty === 0x4015) { const pen = objs.get(v.getUint32(d, true)), o = objs.get(fl & 255); if (o?.p) { ctx.strokeStyle = pen?.col ?? '#000'; ctx.lineWidth = pen?.w || 1; ctx.stroke(o.p); } }
      else if (ty === 0x4021 && ds >= 20) { /* DrawImage: image object id in flags */ const img = objs.get(fl & 255); if (img?.t === 'img') { const dd = img.d, type = v.getUint32(dd + 4, true); let bm = null; if (type === 1) { const w = v.getInt32(dd + 8, true), h = v.getInt32(dd + 12, true), stride = v.getInt32(dd + 16, true), pf = v.getInt32(dd + 20, true); if (w > 0 && h > 0 && w * h < 64e6 && (pf === 0x26200A || pf === 0xE200B || pf === 0x22009)) { const c = document.createElement('canvas'); c.width = w; c.height = h; const id = new ImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = dd + 24 + y * stride + x * 4; const j = (y * w + x) * 4; id.data[j] = v.getUint8(q + 2); id.data[j + 1] = v.getUint8(q + 1); id.data[j + 2] = v.getUint8(q); id.data[j + 3] = pf === 0x22009 ? 255 : v.getUint8(q + 3); } c.getContext('2d').putImageData(id, 0, 0); bm = c; } } else if (type === 2) { const blob = new Blob([new Uint8Array(v.buffer, v.byteOffset + dd + 8 + 8, Math.max(0, img.size - 16))]); try { const b = await createImageBitmap(blob); bm = b; } catch { /* unsupported image */ } }
        if (bm) { const comp = !!(fl & 0x4000); const o = d + 20; const sx = v.getFloat32(o, true), sy = v.getFloat32(o + 4, true), sw = v.getFloat32(o + 8, true), sh = v.getFloat32(o + 12, true), dx = v.getFloat32(o + 16, true), dy = v.getFloat32(o + 20, true), dw = v.getFloat32(o + 24, true), dh = v.getFloat32(o + 28, true); ctx.drawImage(bm, sx, sy, sw, sh, dx, dy, dw, dh); bm.close?.(); } } }
    } catch { /* skip record */ }
  }
}
// ---------------------------------------------------------------- WMF
async function playWmf(bytes, ctx, outW, outH, signal) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), len = bytes.length;
  const u16 = o => v.getUint16(o, true), i16 = o => v.getInt16(o, true), u32 = o => v.getUint32(o, true);
  let pos = 0, box = null, inch = 1440;
  if (u32(0) === 0x9AC6CDD7) { box = [i16(6), i16(8), i16(10), i16(12)]; inch = u16(14) || 1440; pos = 22; }
  const hdrSize = u16(pos + 2) * 2; pos += hdrSize || 18;
  const pxPerMm = PX_PER_MM;
  const base0 = new DOMMatrix();
  // placeable bbox is in logical units (twips if inch=1440); without it, learn extents from SETWINDOWEXT.
  let ext = box ? [Math.abs(box[2] - box[0]) || 1, Math.abs(box[3] - box[1]) || 1] : null, org = box ? [box[0], box[1]] : [0, 0];
  const recs = []; for (let p = pos, k = 0; p + 6 <= len && k++ < MAX_RECORDS;) { const sz = u32(p) * 2; if (sz < 6 || p + sz > len) break; recs.push([p, sz, u16(p + 4)]); p += sz; if (u16(p - sz + 4) === 0) break; }
  if (!box) { // use the last SETWINDOWEXT / SETWINDOWORG as picture extents (MM_ANISOTROPIC)
    let we = null, wo = [0, 0]; for (const [p, , f] of recs) { if (f === 0x020C) we = [i16(p + 8), i16(p + 6)]; if (f === 0x020B) wo = [i16(p + 8), i16(p + 6)]; }
    if (!we) throw Error('wmf without extents'); ext = [Math.abs(we[0]) || 1, Math.abs(we[1]) || 1]; org = wo;
  }
  const base = base0.scale(outW / ext[0], outH / ext[1]).translate(-org[0], -org[1]);
  const dc = new DC(ctx, base, pxPerMm);
  const objs = []; const alloc = o => { let i = objs.findIndex(x => x === undefined || x === null); if (i < 0) i = objs.length; objs[i] = o; return i; };
  // Font charset -> code page via the shared RTF tables (all Windows charsets, cached decoders, own IBM 437/850 tables).
  const decoder = cs => ({decode: bs => decodeHighBytes(bs, codePageOf(cs, 1252))});
  const select = o => { if (!o) return; const s = dc.st; if (o.t === 'p') s.pen = o; else if (o.t === 'b') s.brush = o; else if (o.t === 'f') s.font = o; };
  const pts = (o, n) => { const a = []; for (let i = 0; i < n; i++) a.push([i16(o + i * 4), i16(o + i * 4 + 2)]); return a; };
  let k = 0;
  for (const [R, size, fn] of recs) {
    if ((++k & 255) === 0) { await new Promise(r => setTimeout(r, 0)); signal?.throwIfAborted(); }
    const P = R + 6;
    try {
      switch (fn) {
        case 0x0102: dc.st.bkMode = u16(P); break;
        case 0x0106: dc.st.fill = u16(P); break;
        case 0x012E: dc.st.ta = u16(P); break;
        case 0x0209: dc.st.tc = u32(P) & 0xFFFFFF; break;
        case 0x0201: dc.st.bc = u32(P) & 0xFFFFFF; break;
        case 0x001E: dc.save(); break;
        case 0x0127: dc.restore(i16(P)); break;
        case 0x02FA: { const st = u16(P); objs[alloc(null)] = {t: 'p', style: st, w: i16(P + 2), col: u32(P + 6) & 0xFFFFFF, null: st === 5}; break; }
        case 0x02FC: { const st = u16(P); const id = alloc(null); objs[id] = {t: 'b', null: st === 1, col: u32(P + 2) & 0xFFFFFF}; break; }
        case 0x02FB: { const h = i16(P), esc = i16(P + 4), wt = i16(P + 8), cs = v.getUint8(P + 13); /* [MS-WMF] 2.2.1.2 Font: CharSet is byte 13 */ const bs = []; for (let i = 0; i < 32; i++) { const c = v.getUint8(P + 18 + i); if (!c) break; bs.push(c); } const face = decoder(cs).decode(new Uint8Array(bs));
          const id = alloc(null); objs[id] = {t: 'f', h, esc, weight: wt, italic: v.getUint8(P + 10) !== 0, under: v.getUint8(P + 11) !== 0, strike: v.getUint8(P + 12) !== 0, face, cs}; break; }
        case 0x00F7: case 0x01F9: case 0x06FF: case 0x0142: alloc({t: 'x'}); break;
        case 0x012D: select(objs[u16(P)]); break;
        case 0x01F0: { const i = u16(P); if (i < objs.length) objs[i] = null; break; }
        case 0x0214: dc.st.pos = [i16(P + 2), i16(P)]; break;
        case 0x0213: { const p0 = dc.st.pos, p1 = [i16(P + 2), i16(P)]; dc.shape(p => { p.moveTo(...p0); p.lineTo(...p1); }, false, true); dc.st.pos = p1; break; }
        case 0x041B: { const [b, r, t, l] = [i16(P), i16(P + 2), i16(P + 4), i16(P + 6)]; dc.shape(p => p.rect(l, t, r - l, b - t)); break; }
        case 0x0418: { const [b, r, t, l] = [i16(P), i16(P + 2), i16(P + 4), i16(P + 6)]; dc.shape(p => p.ellipse((l + r) / 2, (t + b) / 2, Math.abs(r - l) / 2, Math.abs(b - t) / 2, 0, 0, Math.PI * 2)); break; }
        case 0x061C: { const [ch, cw, b, r, t, l] = [i16(P), i16(P + 2), i16(P + 4), i16(P + 6), i16(P + 8), i16(P + 10)]; dc.shape(p => p.roundRect(l, t, r - l, b - t, [[cw / 2, ch / 2]])); break; }
        case 0x0817: case 0x081A: case 0x0830: { const [ey, ex, sy, sx, b, r, t, l] = [i16(P), i16(P + 2), i16(P + 4), i16(P + 6), i16(P + 8), i16(P + 10), i16(P + 12), i16(P + 14)]; const kind = fn === 0x0817 ? 'arc' : fn === 0x081A ? 'pie' : 'chord'; dc.shape(p => dc.arc(p, l, t, r, b, sx, sy, ex, ey, kind), kind !== 'arc', true); break; }
        case 0x0324: case 0x0325: { const n = u16(P), a = pts(P + 2, Math.min(n, (size - 8) / 4 | 0)); dc.shape(p => addPoly(p, a, fn === 0x0324), fn === 0x0324, true); break; }
        case 0x0538: { const np = u16(P); let o = P + 2 + np * 2, kk = 0; const counts = []; for (let i = 0; i < np; i++) counts.push(u16(P + 2 + i * 2)); const all = pts(o, Math.min(counts.reduce((a, b) => a + b, 0), (size - 8 - np * 2) / 4 | 0)); dc.shape(p => { for (const c of counts) { addPoly(p, all.slice(kk, kk + c), true); kk += c; } }); break; }
        case 0x0521: { const n = u16(P), bs = new Uint8Array(v.buffer, v.byteOffset + P + 2, n), o = P + 2 + n + (n & 1), y = i16(o), x = i16(o + 2); dc.text(decoder(dc.st.font?.cs).decode(bs), x, y, null, 0); break; }
        case 0x0A32: { const y = i16(P), x = i16(P + 2), n = u16(P + 4), opt = u16(P + 6); let o = P + 8; if (opt & 6) o += 8; const bs = new Uint8Array(v.buffer, v.byteOffset + o, n); o += n + (n & 1); let dx = null; if (o + n * 2 <= R + size) { dx = []; for (let i = 0; i < n; i++) dx.push(i16(o + i * 2)); }
          const s = decoder(dc.st.font?.cs).decode(bs); if (dx && s.length !== n) dx = null; dc.text(s, x, y, dx, opt); break; }
        case 0x0F43: { const rop = u32(P), usage = u16(P + 4), sh = i16(P + 6), sw = i16(P + 8), sy = i16(P + 10), sx = i16(P + 12), dh = i16(P + 14), dw = i16(P + 16), dy = i16(P + 18), dx = i16(P + 20); const bo = P + 22;
          const hs = u32(bo); const cv = await dibToCanvas(v, bo, hs, bo + hs + (u16(bo + 14) <= 8 ? 4 * (u32(bo + 32) || (1 << u16(bo + 14))) : 0), R + size - (bo + hs), usage); await dc.blit(cv, sx, sy, sw, sh, dx, dy, dw, dh); break; }
        case 0x0B41: { const rop = u32(P), sh = i16(P + 4), sw = i16(P + 6), sy = i16(P + 8), sx = i16(P + 10), dh = i16(P + 12), dw = i16(P + 14), dy = i16(P + 16), dx = i16(P + 18); const bo = P + 20, hs = u32(bo); const cv = await dibToCanvas(v, bo, hs, bo + hs + (u16(bo + 14) <= 8 ? 4 * (u32(bo + 32) || (1 << u16(bo + 14))) : 0), R + size - (bo + hs), 0); await dc.blit(cv, sx, sy, sw, sh, dx, dy, dw, dh); break; }
        case 0x0416: { const [b, r, t, l] = [i16(P), i16(P + 2), i16(P + 4), i16(P + 6)]; const p = new Path2D(); p.rect(l, t, r - l, b - t); ctx.clip(p); break; }
        default: break;
      }
    } catch (e) { if (e?.name === 'AbortError') throw e; }
  }
}
// ---------------------------------------------------------------- public API
// bytes: Uint8Array. Returns {canvas,kind,aspect}. width/height: wanted pixel size (default: natural size).
export async function renderMetafile(bytes, {width, height, maxEdge = 4096, maxPixels = 64e6, signal} = {}) {
  const kind = metafileKind(bytes); if (!kind) throw Error('not a metafile');
  let nw, nh;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === 'emf') {
    const mm = [v.getInt32(80, true), v.getInt32(84, true)], dev = [v.getInt32(72, true), v.getInt32(76, true)], fr = [v.getInt32(24, true), v.getInt32(28, true), v.getInt32(32, true), v.getInt32(36, true)];
    nw = (fr[2] - fr[0]) / 100 * (mm[0] > 0 ? dev[0] / mm[0] : 3.78) || v.getInt32(16, true) - v.getInt32(8, true) + 1; nh = (fr[3] - fr[1]) / 100 * (mm[1] > 0 ? dev[1] / mm[1] : 3.78) || v.getInt32(20, true) - v.getInt32(12, true) + 1;
  } else if (v.getUint32(0, true) === 0x9AC6CDD7) { const inch = v.getUint16(14, true) || 1440; nw = Math.abs(v.getInt16(10, true) - v.getInt16(6, true)) / inch * 96; nh = Math.abs(v.getInt16(12, true) - v.getInt16(8, true)) / inch * 96; }
  else { nw = 800; nh = 600; }
  if (!(nw > 0 && nh > 0)) { nw = 640; nh = 480; }
  const [cw, ch] = clampCanvas(width || nw, height || nh, maxEdge, maxPixels);
  const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d'); if (!ctx) throw Error('no canvas');
  try {
    if (kind === 'emf') await playEmf(bytes, ctx, cw, ch, signal); else await playWmf(bytes, ctx, cw, ch, signal);
  } catch (e) { canvas.width = canvas.height = 1; throw e; }
  return {canvas, kind, aspect: nw / nh};
}
