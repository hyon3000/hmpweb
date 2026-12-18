/* HMP PCB -> Gerber (RS-274X / X2) + Excellon writer for Save As. MIT, written from the public Gerber and Excellon format
   specifications. One streaming pass over the board: each layer is built in a small string buffer that is moved into a Blob
   every ~1 MB, then every layer is written into one stored (no compression) ZIP with CRC-32. */
(function (g) {
  'use strict';
  const enc = new TextEncoder();
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crcUpdate = (c, u8) => { for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return c; };

  /* ---------- stored ZIP writer: out.write(Uint8Array) ---------- */
  async function writeZip(out, files, signal) { // files: [{name, blob}]
    const central = []; let offset = 0;
    const dosT = 0, dosD = ((2020 - 1980) << 9) | (1 << 5) | 1;
    const put = async u8 => { await out.write(u8); offset += u8.length; };
    for (const f of files) {
      signal?.throwIfAborted();
      let crc = 0xffffffff;
      const rd = f.blob.stream().getReader();
      for (;;) { const { done, value } = await rd.read(); if (done) break; crc = crcUpdate(crc, value); }
      crc = (crc ^ 0xffffffff) >>> 0;
      const name = enc.encode(f.name), size = f.blob.size;
      if (size >= 0xffffffff) throw fail('One of the Gerber layers is too large for a ZIP file.');
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosT, true); h.setUint16(12, dosD, true); h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true);
      h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      central.push({ name, crc, size, off: offset });
      await put(new Uint8Array(h.buffer)); await put(name);
      const rd2 = f.blob.stream().getReader();
      for (;;) { signal?.throwIfAborted(); const { done, value } = await rd2.read(); if (done) break; await put(value); }
    }
    const start = offset;
    for (const c of central) {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true); h.setUint16(4, 20, true); h.setUint16(6, 20, true); h.setUint16(8, 0x0800, true);
      h.setUint16(12, dosT, true); h.setUint16(14, dosD, true); h.setUint32(16, c.crc, true); h.setUint32(20, c.size, true); h.setUint32(24, c.size, true);
      h.setUint16(28, c.name.length, true); h.setUint32(42, c.off, true);
      await put(new Uint8Array(h.buffer)); await put(c.name);
    }
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, central.length, true); e.setUint16(10, central.length, true);
    e.setUint32(12, offset - start, true); e.setUint32(16, start, true);
    await put(new Uint8Array(e.buffer));
  }

  /* ---------- tiny stroke font (own design): glyph = polylines on a 4 x 6 grid, y up ---------- */
  const F = {
    '0': '0,0 4,0 4,6 0,6 0,0;0,0 4,6', '1': '1,5 2,6 2,0;1,0 3,0', '2': '0,5 1,6 3,6 4,5 4,4 0,0 4,0', '3': '0,5 1,6 3,6 4,5 4,4 3,3 1,3;3,3 4,2 4,1 3,0 1,0 0,1',
    '4': '3,0 3,6 0,2 4,2', '5': '4,6 0,6 0,3 3,3 4,2 4,1 3,0 1,0 0,1', '6': '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,2 3,3 0,3', '7': '0,6 4,6 1,0',
    '8': '1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3 1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3', '9': '0,1 1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,4 1,3 4,3',
    A: '0,0 0,4 2,6 4,4 4,0;0,3 4,3', B: '0,0 0,6 3,6 4,5 4,4 3,3 0,3;3,3 4,2 4,1 3,0 0,0', C: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1', D: '0,0 0,6 3,6 4,5 4,1 3,0 0,0',
    E: '4,6 0,6 0,0 4,0;0,3 3,3', F: '4,6 0,6 0,0;0,3 3,3', G: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2,3', H: '0,0 0,6;4,0 4,6;0,3 4,3', I: '1,0 3,0;2,0 2,6;1,6 3,6',
    J: '4,6 4,1 3,0 1,0 0,1', K: '0,0 0,6;4,6 0,3 4,0', L: '0,6 0,0 4,0', M: '0,0 0,6 2,3 4,6 4,0', N: '0,0 0,6 4,0 4,6', O: '0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0 0,1',
    P: '0,0 0,6 3,6 4,5 4,4 3,3 0,3', Q: '0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0 0,1;2,2 4,0', R: '0,0 0,6 3,6 4,5 4,4 3,3 0,3;2,3 4,0', S: '4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1',
    T: '0,6 4,6;2,6 2,0', U: '0,6 0,1 1,0 3,0 4,1 4,6', V: '0,6 2,0 4,6', W: '0,6 1,0 2,3 3,0 4,6', X: '0,0 4,6;0,6 4,0', Y: '0,6 2,3 4,6;2,3 2,0', Z: '0,6 4,6 0,0 4,0',
    '.': '2,0 2,.3', ',': '2,.5 1,-1', '-': '1,3 3,3', '+': '1,3 3,3;2,2 2,4', '_': '0,0 4,0', '/': '0,0 4,6', ':': '2,1 2,1.3;2,4 2,4.3', '=': '1,2 3,2;1,4 3,4',
    '(': '3,6 1,4 1,2 3,0', ')': '1,6 3,4 3,2 1,0', '*': '0,1 4,5;0,5 4,1;2,0 2,6', '#': '1,0 1,6;3,0 3,6;0,2 4,2;0,4 4,4', '%': '0,0 4,6;0,5 0,6 1,6 1,5 0,5;3,1 3,0 4,0 4,1 3,1',
    '!': '2,6 2,2;2,0 2,.3', '?': '0,5 1,6 3,6 4,5 4,4 2,3 2,2;2,0 2,.3', '<': '4,6 0,3 4,0', '>': '0,6 4,3 0,0', '\'': '2,6 2,4', '"': '1,6 1,4;3,6 3,4', '~': '0,2 1,3 3,2 4,3',
    '[': '3,6 1,6 1,0 3,0', ']': '1,6 3,6 3,0 1,0', '|': '2,0 2,6', '&': '4,0 0,4 0,5 1,6 2,5 0,2 0,1 1,0 3,0 4,2', '@': '3,2 2,2 2,4 3,4 3,2 4,2 4,5 3,6 1,6 0,5 0,1 1,0 3,0', '$': '4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1;2,-1 2,7',
  };
  const GLYPH = {};
  for (const k in F) GLYPH[k] = F[k].split(';').map(s => s.split(' ').map(p => p.split(',').map(Number)));

  /* ---------- KiCad layer table ---------- */
  const NORM = { 'F.Silkscreen': 'F.SilkS', 'B.Silkscreen': 'B.SilkS', 'F.Adhesive': 'F.Adhes', 'B.Adhesive': 'B.Adhes' };
  function layerSpec(name, nCu, inner) {
    const n = NORM[name] || name;
    if (n === 'F.Cu') return { key: n, tag: 'F_Cu', ext: 'gtl', fn: 'Copper,L1,Top', cu: true };
    if (n === 'B.Cu') return { key: n, tag: 'B_Cu', ext: 'gbl', fn: 'Copper,L' + nCu + ',Bot', cu: true };
    let m = /^In(\d+)\.Cu$/.exec(n); if (m) return { key: n, tag: 'In' + m[1] + '_Cu', ext: 'gbr', fn: 'Copper,L' + (+m[1] + 1) + ',Inr', cu: true };
    const t = { 'F.Mask': ['F_Mask', 'gts', 'Soldermask,Top'], 'B.Mask': ['B_Mask', 'gbs', 'Soldermask,Bot'], 'F.SilkS': ['F_Silkscreen', 'gto', 'Legend,Top'], 'B.SilkS': ['B_Silkscreen', 'gbo', 'Legend,Bot'],
      'F.Paste': ['F_Paste', 'gbr', 'Paste,Top'], 'B.Paste': ['B_Paste', 'gbr', 'Paste,Bot'], 'Edge.Cuts': ['Edge_Cuts', 'gm1', 'Profile,NP'] }[n];
    return t ? { key: n, tag: t[0], ext: t[1], fn: t[2], cu: false } : null;
  }
  const f6 = v => { const n = Math.round(v * 1e6); return n === 0 ? '0' : String(n); };
  const fmm = v => (+v.toFixed(6)).toString();
  const clean = s => String(s ?? '').replace(/[,*%\\\r\n]/g, '_');

  /* ---------- one Gerber layer under construction ---------- */
  class Layer {
    constructor(spec) { this.spec = spec; this.ap = new Map(); this.next = 10; this.parts = []; this.buf = ''; this.cur = 0; this.x = NaN; this.y = NaN; this.attr = ''; this.n = 0; this.macros = new Set(); this.size = 0; }
    w(s) { this.buf += s; if (this.buf.length > 1048576) { this.size += this.buf.length; this.parts.push(this.buf); this.buf = ''; } }
    apt(def, macro) { let d = this.ap.get(def); if (!d) { d = this.next++; this.ap.set(def, d); if (macro) this.macros.add(macro); } if (this.cur !== d) { this.w('D' + d + '*\n'); this.cur = d; } }
    at(attr) { if (attr !== this.attr) { this.w('%TD*%\n' + attr); this.attr = attr; } }
    move(x, y) { if (x !== this.x || y !== this.y) { this.w('X' + f6(x) + 'Y' + f6(-y) + 'D02*\n'); this.x = x; this.y = y; } }
    line(x0, y0, x1, y1, w) { this.apt('C,' + fmm(w)); this.move(x0, y0); this.w('X' + f6(x1) + 'Y' + f6(-y1) + 'D01*\n'); this.x = x1; this.y = y1; this.n++; }
    poly(pts, w) { this.apt('C,' + fmm(w)); this.move(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) { this.w('X' + f6(pts[i][0]) + 'Y' + f6(-pts[i][1]) + 'D01*\n'); } const l = pts[pts.length - 1]; this.x = l[0]; this.y = l[1]; this.n++; }
    // arc given by centre o, radius r, screen angles s,e (parser convention) and flag ccw (see notes): ccw=false -> G02 in Y-up
    arc(o, r, s, e, ccw, w) {
      this.apt('C,' + fmm(w));
      const sx = o[0] + r * Math.cos(s), sy = o[1] + r * Math.sin(s); let ex = o[0] + r * Math.cos(e), ey = o[1] + r * Math.sin(e);
      if (Math.abs(s - e) < 1e-9) { ex = sx; ey = sy; }
      this.move(sx, sy);
      this.w((ccw ? 'G03*\n' : 'G02*\n') + 'X' + f6(ex) + 'Y' + f6(-ey) + 'I' + f6(o[0] - sx) + 'J' + f6(-(o[1] - sy)) + 'D01*\nG01*\n'); this.x = ex; this.y = ey; this.n++;
    }
    region(pts) { if (pts.length < 3) return; this.w('G36*\n'); this.x = NaN; this.move(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) this.w('X' + f6(pts[i][0]) + 'Y' + f6(-pts[i][1]) + 'D01*\n'); this.w('X' + f6(pts[0][0]) + 'Y' + f6(-pts[0][1]) + 'D01*\nG37*\n'); this.x = NaN; this.n++; }
    flash(def, x, y, macro) { this.apt(def, macro); this.w('X' + f6(x) + 'Y' + f6(-y) + 'D03*\n'); this.x = x; this.y = y; this.n++; }
    header(project, nCu) {
      const s = this.spec, d = new Date().toISOString().replace(/\.\d+Z$/, '+00:00');
      let h = 'G04 Created by HMP Web, Save As*\n%TF.GenerationSoftware,HMP Web,Save As,1*%\n%TF.CreationDate,' + d + '*%\n%TF.ProjectId,' + clean(project) + ',00000000-0000-4000-8000-000000000000,1*%\n%TF.SameCoordinates,Original*%\n%TF.FileFunction,' + s.fn + '*%\n%TF.FilePolarity,Positive*%\n%FSLAX46Y46*%\n%MOMM*%\n';
      for (const m of this.macros) h += MACROS[m];
      for (const [def, d2] of this.ap) { const [t, rest] = [def.slice(0, def.indexOf(',')), def.slice(def.indexOf(',') + 1)]; h += '%ADD' + d2 + t + ',' + rest.split(',').join('X') + '*%\n'; }
      return h + 'G75*\n%LPD*%\nG01*\n';
    }
    blob(project, nCu) { return new Blob([this.header(project, nCu), ...this.parts, this.buf, '%TD*%\nM02*\n'], { type: 'application/octet-stream' }); }
  }
  const MACROS = { RR: '%AMRR*\n0 Rounded rectangle*\n21,1,$1,$2-2x$3,0,0,0*\n21,1,$1-2x$3,$2,0,0,0*\n1,1,2x$3,$1/2-$3,$2/2-$3*\n1,1,2x$3,0-$1/2+$3,$2/2-$3*\n1,1,2x$3,0-$1/2+$3,0-$2/2+$3*\n1,1,2x$3,$1/2-$3,0-$2/2+$3*%\n' };

  /* ---------- geometry helpers (screen coordinates, mm) ---------- */
  const rot = (p, a) => { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); return [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]; };
  // simple, safe rounded outline for non-orthogonal oval / roundrect pads
  function roundedPts(o) {
    const w = o.sx / 2, h = o.sy / 2, r = o.shape === 'oval' ? Math.min(w, h) : Math.min(w, h) * Math.min(.5, o.round || .25), cx = w - r, cy = h - r, pts = [];
    const corners = [[cx, cy, 0], [-cx, cy, 90], [-cx, -cy, 180], [cx, -cy, 270]];
    for (const [ox, oy, a0] of corners) for (let i = 0; i <= 6; i++) { const a = (a0 + 15 * i) * Math.PI / 180; pts.push([ox + r * Math.cos(a), oy + r * Math.sin(a)]); }
    return pts.map(p => { const q = rot(p, o.angle || 0); return [o.o[0] + q[0], o.o[1] + q[1]]; });
  }

  function drawPad(L, o, notes) {
    const x = o.o[0], y = o.o[1], a = (((o.angle || 0) % 360) + 360) % 360, ortho = a % 90 === 0 || Math.abs((a % 90)) < 1e-6, swap = a % 180 === 90;
    let sx = o.sx, sy = o.sy; if (swap) [sx, sy] = [sy, sx];
    if (o.shape === 'circle') return L.flash('C,' + fmm(Math.max(sx, sy)), x, y);
    if (o.shape === 'oval') { if (ortho) return L.flash(sx === sy ? 'C,' + fmm(sx) : 'O,' + fmm(sx) + ',' + fmm(sy), x, y); return L.region(roundedPts(o)); }
    if (o.shape === 'roundrect') { if (ortho) { const r = Math.min(sx, sy) * Math.min(.5, o.round || .25); return L.flash('RR,' + fmm(sx) + ',' + fmm(sy) + ',' + fmm(r), x, y, 'RR'); } return L.region(roundedPts(o)); }
    if (ortho) return L.flash('R,' + fmm(sx) + ',' + fmm(sy), x, y);
    const w = o.sx / 2, h = o.sy / 2; L.region([[w, h], [-w, h], [-w, -h], [w, -h]].map(p => { const q = rot(p, o.angle); return [x + q[0], y + q[1]]; }));
  }

  function drawText(L, o) {
    const u = o.size * 0.9 / 6, adv = 5.4 * u, text = String(o.text).toUpperCase(), n = text.length, W = n * adv - 1.4 * u, sw = Math.max(.05, o.size * .15);
    const ox = o.align === 'left' ? 0 : o.align === 'right' ? -W : -W / 2, oy = o.baseline === 'top' ? -6 * u : o.baseline === 'bottom' ? 0 : -3 * u;
    for (let i = 0; i < n; i++) {
      const gl = GLYPH[text[i]]; if (!gl) continue;
      for (const stroke of gl) {
        const pts = stroke.map(p => { const q = rot([ox + i * adv + p[0] * u, -(oy + p[1] * u)], o.angle || 0); return [o.o[0] + q[0], o.o[1] + q[1]]; });
        if (pts.length === 1) continue;
        L.poly(pts, sw);
      }
    }
  }

  /* ---------- main ---------- */
  async function pcbToGerberZip({ file, signal, progress, out, name, netAttrs = !g.HMP_NO_NETATTR }) {
    const P = await import(new URL('visual-viewers/kicad/parse.mjs', document.baseURI).href);
    const notes = [], meta = { wild: true, warn: m => notes.push(m), layers: null };
    const layers = new Map(), pth = new Map(), npth = new Map(), seen = new Set();
    const project = name.replace(/-gerbers$/i, '');
    let count = 0, total = 0, textSkipped = 0;
    const ncu = () => (meta.layers || ['F.Cu', 'B.Cu']).filter(n => n.endsWith('.Cu')).length || 2;
    const copperNames = () => (meta.layers || ['F.Cu', 'B.Cu']).filter(n => n.endsWith('.Cu'));
    const L = key => { let l = layers.get(key); if (!l) { const spec = layerSpec(key, ncu()); if (!spec) return null; l = new Layer(spec); layers.set(key, l); } return l; };
    const attrOf = (o, kind) => {
      if (!netAttrs) return '';
      const i = o.info || {}; let a = '';
      if (kind) a += '%TA.AperFunction,' + kind + '*%\n';
      if (i.ref) a += '%TO.C,' + clean(i.ref) + '*%\n';
      if (i.ref && i.pad !== undefined) a += '%TO.P,' + clean(i.ref) + ',' + clean(i.pad) + '*%\n';
      if (i.net) a += '%TO.N,' + clean(i.net) + '*%\n';
      return a;
    };
    const addHole = (map, d, x, y, slotLen, ang) => { const key = fmm(d[0]); let t = map.get(key); if (!t) { t = []; map.set(key, t); } t.push([x, y, slotLen, ang]); };
    function holeOf(o) {
      if (!o.hole || !(o.hole[0] > 0)) return;
      const k = o.o[0].toFixed(4) + ',' + o.o[1].toFixed(4) + ',' + o.hole[0] + ',' + o.hole[1]; if (seen.has(k)) return; seen.add(k);
      const map = o.ptype === 'np_thru_hole' ? npth : pth, hx = o.hole[0], hy = o.hole[1] || hx;
      if (Math.abs(hx - hy) > 1e-6) { const major = Math.max(hx, hy), minor = Math.min(hx, hy), vertical = hy > hx; addHole(map, [minor], o.o[0], o.o[1], major - minor, (o.angle || 0) + (vertical ? 90 : 0)); }
      else addHole(map, [hx], o.o[0], o.o[1], 0, 0);
    }
    const emit = async o => {
      count++; if (count % 3000 === 0) { signal?.throwIfAborted(); progress?.(Math.min(90, Math.round(100 * (1 - Math.exp(-count / 40000))))); await tick(); }
      const lname = o.l;
      if (lname === 'Vias') {
        holeOf(o); const hasAt = attrOf(o, 'ViaPad');
        for (const cn of copperNames()) { const l = L(cn); l.at(hasAt); l.flash('C,' + fmm(o.sx), o.o[0], o.o[1]); }
        return;
      }
      if (o.t === 'pad') holeOf(o);
      const l = L(lname); if (!l) return;
      const isCu = l.spec.cu;
      if (o.t === 'pad') {
        if (isCu && o.ptype === 'np_thru_hole') return;
        l.at(isCu ? attrOf(o, o.ptype === 'smd' ? 'SMDPad,CuDef' : o.ptype === 'thru_hole' ? 'ComponentPad' : '') : ''); drawPad(l, o, notes); return;
      }
      l.at(isCu ? attrOf(o, o.t === 'line' || o.t === 'arc' ? 'Conductor' : '') : '');
      if (o.t === 'line') { const p = o.p, w = o.w || .15; if (p.length === 2) l.line(p[0][0], p[0][1], p[1][0], p[1][1], w); else l.poly(p, w); }
      else if (o.t === 'arc') l.arc(o.o, o.r, o.s, o.e, o.ccw, o.w || .15);
      else if (o.t === 'circle') {
        if (o.fill) l.flash('C,' + fmm(2 * o.r + (o.w || 0)), o.o[0], o.o[1]);
        else { l.arc(o.o, o.r, 0, 2 * Math.PI, false, o.w || .15); }
      } else if (o.t === 'poly') {
        if (o.fill) { l.region(o.p); if (o.w > 0 && !isCu) l.poly([...o.p, o.p[0]], o.w); }
        else l.poly([...o.p, o.p[0]], o.w || .15);
      } else if (o.t === 'text') { drawText(l, o); }
      else if (o.t === 'bezier') l.poly(o.p, o.w || .15);
    };
    try { total = await P.parse(file, emit, meta); }
    catch (e) { if (e?.name === 'AbortError') throw e; throw fail('This PCB file could not be read, so it cannot be converted to Gerber. Open it again and check that it is a valid KiCad board.'); }
    signal?.throwIfAborted();
    if (!layers.size) throw fail('Nothing on this board could be converted to Gerber layers.');
    const n = ncu(), files = [];
    const order = ['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.SilkS', 'B.SilkS', 'F.Paste', 'B.Paste', 'Edge.Cuts'];
    const keys = [...layers.keys()].sort((a, b) => (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)));
    for (const k of keys) { const l = layers.get(k); files.push({ name: project + '-' + l.spec.tag + '.' + l.spec.ext, blob: l.blob(project, n) }); layers.delete(k); }
    const drill = (map, plated, tag) => {
      if (!map.size) return;
      const tools = [...map.keys()].sort((a, b) => a - b); let s = 'M48\n; DRILL file {HMP Web} date ' + new Date().toISOString() + '\n; FORMAT={-:-/ absolute / metric / decimal}\n; #@! TF.FileFunction,' + (plated ? 'Plated,1,' + n + ',PTH' : 'NonPlated,1,' + n + ',NPTH') + '\nFMAT,2\nMETRIC,TZ\n';
      tools.forEach((d, i) => { s += 'T' + (i + 1) + 'C' + (+d).toFixed(3) + '\n'; });
      s += '%\nG90\nG05\n';
      tools.forEach((d, i) => { s += 'T' + (i + 1) + '\n'; for (const [x, y, len, ang] of map.get(d)) { if (len > 0) { const dx = Math.cos(ang * Math.PI / 180) * len / 2, dy = -Math.sin(ang * Math.PI / 180) * len / 2; s += 'X' + (x - dx).toFixed(4) + 'Y' + (-(y - dy)).toFixed(4) + 'G85X' + (x + dx).toFixed(4) + 'Y' + (-(y + dy)).toFixed(4) + '\n'; } else s += 'X' + x.toFixed(4) + 'Y' + (-y).toFixed(4) + '\n'; } });
      files.push({ name: project + tag + '.drl', blob: new Blob([s + 'T0\nM30\n']) });
    };
    drill(pth, true, ''); drill(npth, false, '-NPTH');
    progress?.(95);
    await writeZip(out, files, signal);
    notes.push(files.length + ' files in the ZIP (' + n + ' copper layer' + (n > 1 ? 's' : '') + (pth.size || npth.size ? ', drill files' : '') + ').');
    notes.push('Gerber has no netlist; net names are included as X2 attributes. Text is drawn with a simple stroke font and board-specific fonts are not kept.');
    return { notes, layers: files.length };
  }

  g.HMPPcbGerber = { pcbToGerberZip, writeZip, crcUpdate, CRC, fail, tick, layerSpec };
})(globalThis);
