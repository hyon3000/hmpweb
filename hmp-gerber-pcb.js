/* HMP Gerber (+ Excellon) -> KiCad PCB reverse conversion for Save As. MIT, clean-room: written only from the public
   RS-274X / X2 and Excellon format descriptions and the documented .kicad_pcb file format (no code of any CAD program was read).
   Pipeline: read each layer into small geometry primitives (capsules and polygons), find which copper objects touch each other
   with a spatial grid + union-find (typed arrays), join layers through plated holes, name the nets (X2 %TO.N when present, else
   Net-1, Net-2 ...) and write tracks, vias, pads inside footprints, zones and graphics. */
(function (g) {
  'use strict';
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const TAU = Math.PI * 2;

  /* ---------- expression evaluator for aperture macros ($n variables, x or X multiply) ---------- */
  function evalExpr(s, v) {
    let i = 0; s = s.replace(/\s+/g, '');
    const atom = () => {
      if (s[i] === '-') { i++; return -atom(); } if (s[i] === '+') { i++; return atom(); }
      if (s[i] === '(') { i++; const n = sum(); i++; return n; }
      const m = /^(?:\$(\d+)|(\d*\.?\d+(?:[eE][-+]?\d+)?))/.exec(s.slice(i)); if (!m) throw Error('expr'); i += m[0].length; return m[1] ? (v[+m[1]] ?? 0) : +m[2];
    };
    const prod = () => { let a = atom(); while (i < s.length && /[xX*\/]/.test(s[i])) { const op = s[i++], b = atom(); a = op === '/' ? a / b : a * b; } return a; };
    const sum = () => { let a = prod(); while (i < s.length && /[-+]/.test(s[i])) { const op = s[i++], b = prod(); a = op === '-' ? a - b : a + b; } return a; };
    const r = sum(); if (!Number.isFinite(r)) throw Error('expr'); return r;
  }
  const rotp = (x, y, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
  const circlePoly = (cx, cy, r, n = 24) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos(TAU * i / n), cy + r * Math.sin(TAU * i / n)]);
  // Expands a macro into primitives relative to the flash centre: {c:[x0,y0,x1,y1,r]} capsule or {p:[[x,y]...]} polygon
  function macroPrims(lines, params) {
    const v = [0, ...params], out = [];
    for (let line of lines) {
      line = line.trim(); if (!line || /^0(\s|$)/.test(line)) continue;
      const asg = /^\$(\d+)\s*=(.*)$/.exec(line); if (asg) { v[+asg[1]] = evalExpr(asg[2], v); continue; }
      const n = line.split(',').map(e => evalExpr(e, v)), k = n[0], on = n[1] === 1; if (!on && k !== 7 && k !== 6) continue;
      let rot = 0, prim = null;
      if (k === 1) { rot = n[5] || 0; const [x, y] = rotp(n[3], n[4], rot); prim = { c: [x, y, x, y, n[2] / 2] }; }
      else if (k === 20 || k === 2) { rot = n[7] || 0; const a = rotp(n[3], n[4], rot), b = rotp(n[5], n[6], rot); prim = { c: [a[0], a[1], b[0], b[1], n[2] / 2] }; }
      else if (k === 21) { rot = n[6] || 0; const w = n[2] / 2, h = n[3] / 2; prim = { p: [[-w, -h], [w, -h], [w, h], [-w, h]].map(q => rotp(q[0] + n[4], q[1] + n[5], rot)) }; }
      else if (k === 22) { rot = n[6] || 0; const w = n[2], h = n[3]; prim = { p: [[0, 0], [w, 0], [w, h], [0, h]].map(q => rotp(q[0] + n[4], q[1] + n[5], rot)) }; }
      else if (k === 4) { const c = n[2]; rot = n[n.length - 1] || 0; const p = []; for (let j = 0; j < c; j++) p.push(rotp(n[3 + 2 * j], n[4 + 2 * j], rot)); prim = { p }; }
      else if (k === 5) { const c = Math.max(3, n[2] | 0); rot = n[6] || 0; prim = { p: Array.from({ length: c }, (_, j) => rotp(n[3] + n[5] / 2 * Math.cos(TAU * j / c), n[4] + n[5] / 2 * Math.sin(TAU * j / c), rot)) }; }
      else if (k === 6) { rot = n[9] || 0; const [x, y] = rotp(n[2], n[3], rot); prim = { c: [x, y, x, y, n[4] / 2] }; }
      else if (k === 7) { rot = n[9] || 0; const [x, y] = rotp(n[2], n[3], rot); prim = { c: [x, y, x, y, n[4] / 2] }; }
      if (prim) out.push(prim);
    }
    return out;
  }

  /* ---------- Gerber reader ---------- */
  async function readGerber(file, signal) {
    const objs = [], attrsFile = {}, st = { unit: 1, fmt: [2, 4, 2, 4], zero: 'L', abs: true, clear: false, mode: 1, quad: 'M', x: 0, y: 0, ap: null, at: {}, region: null, contour: null };
    const aps = new Map(), macros = new Map(); let sr = null, ab = null, abStack = [], notes = new Set(), unitSeen = false;
    const cv = (s, ip, dp) => {
      if (s.includes('.')) return +s * st.unit;
      const neg = s[0] === '-'; let d = s.replace(/^[+-]/, '');
      if (st.zero === 'T') d = d.padEnd(ip + dp, '0');
      return (neg ? -1 : 1) * Number(d) / 10 ** dp * st.unit;
    };
    /* step and repeat: the repeated copies are kept in memory here, so at most SR_MAX objects in all (the first repeats), with a note */
    const SR_MAX = 200000;
    const runSR = (b, add) => { const total = b.nx * b.ny, n = Math.min(total, Math.max(1, Math.floor(SR_MAX / Math.max(1, b.buf.length)))); if (n < total) notes.add('Only the first ' + n.toLocaleString('en-US') + ' of ' + total.toLocaleString('en-US') + ' repeats of a repeated pattern were kept.'); let k = 0; for (let iy = 0; iy < b.ny && k < n; iy++) for (let ix = 0; ix < b.nx && k < n; ix++) { k++; for (const o of b.buf) add(move(o, ix * b.i, iy * b.j)); } };
    const push = o => {
      if (sr && !ab) { sr.buf.push(o); return; }
      if (ab) { ab.objs.push(o); return; }
      objs.push(o);
    };
    const apDef = code => aps.get(code);
    const flashPrims = (ap, x, y) => {
      if (ap.t === 'C') return [{ c: [x, y, x, y, ap.p[0] / 2] }];
      if (ap.t === 'R') { const w = ap.p[0] / 2, h = ap.p[1] / 2; return [{ p: [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]] }]; }
      if (ap.t === 'O') { const w = ap.p[0], h = ap.p[1]; return w >= h ? [{ c: [x - (w - h) / 2, y, x + (w - h) / 2, y, h / 2] }] : [{ c: [x, y - (h - w) / 2, x, y + (h - w) / 2, w / 2] }]; }
      if (ap.t === 'P') { const nn = Math.max(3, ap.p[1] | 0), r = ap.p[0] / 2, a0 = (ap.p[2] || 0) * Math.PI / 180; return [{ p: Array.from({ length: nn }, (_, j) => [x + r * Math.cos(a0 + TAU * j / nn), y + r * Math.sin(a0 + TAU * j / nn)]) }]; }
      if (ap.t === 'M') return ap.prims.map(q => q.c ? { c: [q.c[0] + x, q.c[1] + y, q.c[2] + x, q.c[3] + y, q.c[4]] } : { p: q.p.map(pt => [pt[0] + x, pt[1] + y]) });
      return [];
    };
    const widthOf = ap => !ap ? 0.1 : ap.t === 'C' ? ap.p[0] : Math.min(ap.p[0] || 0.1, ap.p[1] || ap.p[0] || 0.1);
    const move = (o, dx, dy) => {
      const q = { ...o }; if (q.x0 !== undefined) { q.x0 += dx; q.y0 += dy; q.x1 += dx; q.y1 += dy; }
      if (q.cx !== undefined) { q.cx += dx; q.cy += dy; } if (q.x !== undefined) { q.x += dx; q.y += dy; }
      if (q.prims) q.prims = q.prims.map(p => p.c ? { c: [p.c[0] + dx, p.c[1] + dy, p.c[2] + dx, p.c[3] + dy, p.c[4]] } : { p: p.p.map(a => [a[0] + dx, a[1] + dy]) });
      if (q.rings) q.rings = q.rings.map(r => r.map(a => [a[0] + dx, a[1] + dy])); return q;
    };
    const flash = (x, y) => {
      const ap = st.ap; if (!ap) return;
      if (ap.t === 'B') { for (const o of ap.objs) push({ ...move(o, x, y), at: st.at }); return; }
      push({ k: 'f', x, y, ap, prims: flashPrims(ap, x, y), clear: st.clear, at: st.at });
    };
    const arcPoints = (x0, y0, x1, y1, cx, cy, cw) => {
      const r = Math.hypot(x0 - cx, y0 - cy); let a0 = Math.atan2(y0 - cy, x0 - cx), a1 = Math.atan2(y1 - cy, x1 - cx), d;
      if (cw) { d = -((a0 - a1) % TAU + TAU) % TAU; if (d === 0 || Math.hypot(x1 - x0, y1 - y0) < 1e-9) d = -TAU; } else { d = ((a1 - a0) % TAU + TAU) % TAU; if (d === 0 || Math.hypot(x1 - x0, y1 - y0) < 1e-9) d = TAU; }
      const n = Math.max(4, Math.ceil(Math.abs(d) * Math.sqrt(Math.max(.2, r) / .004)) | 0), pts = [];
      for (let i = 1; i <= Math.min(n, 2000); i++) pts.push([cx + r * Math.cos(a0 + d * i / Math.min(n, 2000)), cy + r * Math.sin(a0 + d * i / Math.min(n, 2000))]);
      return pts;
    };
    const block = c => {
      c = c.replace(/\s+/g, ''); if (!c || c.startsWith('G04')) return;
      if (c === 'M02' || c === 'M00') return;
      let m;
      if (c === 'G36') { st.region = []; st.contour = null; return; }
      if (c === 'G37') { if (st.contour && st.contour.length > 2) st.region.push(st.contour); if (st.region?.length) push({ k: 'r', rings: st.region, clear: st.clear, at: st.at }); st.region = null; st.contour = null; return; }
      if ((m = /^G0?([123])(.*)$/.exec(c)) && !/^G(36|37|70|71|74|75|90|91)/.test(c)) { st.mode = +m[1]; c = m[2]; if (!c) return; }
      c = c.replace(/^G54/, '');
      if (c === 'G75') { st.quad = 'M'; return; } if (c === 'G74') { st.quad = 'S'; return; }
      if (c === 'G70') { st.unit = 25.4; return; } if (c === 'G71') { st.unit = 1; return; } if (c === 'G90') { st.abs = true; return; } if (c === 'G91') { st.abs = false; return; }
      if ((m = /^D(\d+)$/.exec(c)) && +m[1] >= 10) { const a = aps.get(+m[1]); if (a) st.ap = a; else notes.add('A layer uses an undefined aperture.'); return; }
      const f = {}, re = /([XYIJD])([+-]?\d*\.?\d+)/g; let last = 0, mm;
      while ((mm = re.exec(c))) { if (mm.index !== last) return; f[mm[1]] = mm[2]; last = re.lastIndex; } if (last !== c.length) return;
      const nx = f.X === undefined ? st.x : (st.abs ? 0 : st.x) + cv(f.X, st.fmt[0], st.fmt[1]), ny = f.Y === undefined ? st.y : (st.abs ? 0 : st.y) + cv(f.Y, st.fmt[2], st.fmt[3]);
      const d = f.D !== undefined ? +f.D : st.op || 2; st.op = d;
      if (d === 3) flash(nx, ny);
      else if (d === 2) { if (st.region) { if (st.contour && st.contour.length > 2) st.region.push(st.contour); st.contour = [[nx, ny]]; } }
      else if (d === 1) {
        const arc = st.mode !== 1; let cx, cy;
        if (arc) {
          const i = cv(f.I || '0', st.fmt[0], st.fmt[1]), j = cv(f.J || '0', st.fmt[2], st.fmt[3]);
          if (st.quad === 'M') { cx = st.x + i; cy = st.y + j; }
          else { let best = 1e9; for (const si of [-1, 1]) for (const sj of [-1, 1]) { const px = st.x + si * Math.abs(i), py = st.y + sj * Math.abs(j), e = Math.abs(Math.hypot(nx - px, ny - py) - Math.hypot(st.x - px, st.y - py)); if (e < best) { best = e; cx = px; cy = py; } } }
        }
        if (st.region) {
          if (!st.contour) st.contour = [[st.x, st.y]];
          if (arc) for (const p of arcPoints(st.x, st.y, nx, ny, cx, cy, st.mode === 2)) st.contour.push(p); else st.contour.push([nx, ny]);
        } else if (st.ap) {
          const w = widthOf(st.ap); if (st.ap.t !== 'C') notes.add('A non-round draw aperture was approximated by its narrow side.');
          if (arc) push({ k: 'a', x0: st.x, y0: st.y, x1: nx, y1: ny, cx, cy, cw: st.mode === 2, w, clear: st.clear, at: st.at });
          else push({ k: 's', x0: st.x, y0: st.y, x1: nx, y1: ny, w, clear: st.clear, at: st.at });
        }
      }
      st.x = nx; st.y = ny;
    };
    const ext = raw => {
      if (raw.startsWith('AM')) { const [name, ...rest] = raw.slice(2).split('*'); macros.set(name, rest.filter(Boolean)); return; }
      for (const cmd of raw.split('*').filter(Boolean)) {
        let m;
        if ((m = /^FS([LTD])([AI])X(\d)(\d)Y(\d)(\d)$/.exec(cmd))) { st.zero = m[1] === 'T' ? 'T' : 'L'; st.abs = m[2] === 'A'; st.fmt = [+m[3], +m[4], +m[5], +m[6]]; }
        else if (cmd === 'MOMM' || cmd === 'MOIN') { st.unit = cmd === 'MOMM' ? 1 : 25.4; unitSeen = true; }
        else if ((m = /^ADD(\d+)([A-Za-z_.$][\w.$]*)(?:,(.*))?$/.exec(cmd))) {
          const p = (m[3] || '').split(/[xX]/).filter(s => s !== '').map(Number).map(x => x * st.unit), nm = m[2], code = +m[1]; // sizes in mm
          if (nm === 'C' || nm === 'R' || nm === 'O') aps.set(code, { t: nm, p, name: nm });
          else if (nm === 'P') aps.set(code, { t: 'P', p: [p[0], p[1] / st.unit, (p[2] || 0) / st.unit], name: 'P' });
          else if (macros.has(nm)) { let prims = []; try { prims = macroPrims(macros.get(nm), (m[3] || '').split(/[xX]/).filter(s => s !== '').map(Number).map(x => x)).map(q => q.c ? { c: q.c.map(z => z * st.unit) } : { p: q.p.map(a => [a[0] * st.unit, a[1] * st.unit]) }); } catch (e) { notes.add('A custom pad shape could not be read and was skipped.'); } aps.set(code, { t: 'M', prims, name: nm, raw: (m[3] || '').split(/[xX]/).filter(s => s !== '').map(Number).map(x => x * st.unit) }); }
        } else if (cmd === 'LPD') st.clear = false; else if (cmd === 'LPC') st.clear = true;
        else if ((m = /^SR(?:X(\d+)Y(\d+)I([-\d.]+)J([-\d.]+))?$/.exec(cmd))) {
          if (sr) { const b = sr; sr = null; runSR(b, push); }
          if (m[1]) sr = { nx: Math.min(+m[1], 4096), ny: Math.min(+m[2], 4096), i: +m[3] * st.unit, j: +m[4] * st.unit, buf: [] };
        } else if ((m = /^AB(?:D(\d+))?$/.exec(cmd))) {
          if (m[1]) { ab = { code: +m[1], objs: [] }; abStack.push(ab); } else if (ab) { aps.set(ab.code, { t: 'B', objs: ab.objs }); abStack.pop(); ab = abStack.at(-1) || null; }
        } else if (cmd.startsWith('TF.')) { const [k, ...v] = cmd.slice(3).split(','); attrsFile[k] = v.join(','); }
        else if (cmd.startsWith('TO.')) { const [k, ...v] = cmd.slice(3).split(','); st.at = { ...st.at, [k]: v.join(',') }; }
        else if (cmd.startsWith('TA.')) { const [k, ...v] = cmd.slice(3).split(','); st.at = { ...st.at, ['A' + k]: v.join(',') }; }
        else if (cmd === 'TD' || cmd === 'TD.TO' || cmd.startsWith('TD.')) { st.at = {}; }
      }
    };
    const dec = new TextDecoder('utf-8'), rd = file.stream().getReader(); let cur = '', inExt = false, n = 0;
    for (;;) {
      signal?.throwIfAborted(); const { done, value } = await rd.read(); const chunk = done ? dec.decode() : dec.decode(value, { stream: true });
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];
        if (ch === '%') { if (inExt) { ext(cur); cur = ''; inExt = false; } else { if (cur.trim()) { block(cur); } cur = ''; inExt = true; } }
        else if (ch === '*' && !inExt) { block(cur); cur = ''; }
        else cur += ch;
      }
      if (++n % 8 === 0) await tick();
      if (done) break;
    }
    if (sr) { const b = sr; sr = null; runSR(b, o => objs.push(o)); }
    if (!unitSeen && !objs.length) throw fail('This file does not look like a Gerber layer.');
    return { objs, attrs: attrsFile, notes: [...notes] };
  }

  /* ---------- Excellon reader ---------- */
  async function readDrill(file, signal) {
    const text = await file.text(); const holes = [], tools = new Map(); let unit = 1, tool = 0, zero = 'T', fmt = null, route = false, down = false, x = 0, y = 0, plated = null, px = null, py = null;
    const val = s => { if (s.includes('.')) return +s * unit; const neg = s[0] === '-'; let d = s.replace(/^[+-]/, ''); const f = fmt || (unit === 1 ? [3, 3] : [2, 4]); if (zero === 'L') d = d.padEnd(f[0] + f[1], '0'); return (neg ? -1 : 1) * Number(d) / 10 ** f[1] * unit; };
    for (let raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue; let m;
      if (line.startsWith(';')) { if ((m = /TF\.FileFunction,(Plated|NonPlated)/i.exec(line))) plated = /^Plated/i.test(m[1]); if ((m = /FILE_FORMAT\s*=\s*(\d+):(\d+)/.exec(line))) fmt = [+m[1], +m[2]]; continue; }
      if ((m = /^(METRIC|INCH)(?:,(LZ|TZ))?(?:,(0+)\.(0+))?/.exec(line))) { unit = m[1] === 'METRIC' ? 1 : 25.4; if (m[2]) zero = m[2] === 'LZ' ? 'L' : 'T'; if (m[3]) fmt = [m[3].length, m[4].length]; continue; }
      if ((m = /^T(\d+)(?:.*?C([\d.]+))?/.exec(line)) && !/^T\d+[XY]/.test(line)) { if (m[2]) tools.set(+m[1], +m[2] * unit); else tool = +m[1]; continue; }
      if (line === 'M15') { down = true; continue; } if (line === 'M16' || line === 'M17') { down = false; continue; }
      if (/^G0?5/.test(line)) { route = false; continue; }
      let body = line; if (/^G0?0/.test(body)) { route = true; body = body.slice(3); } else if (/^G0?1/.test(body)) { route = true; body = body.slice(3); }
      if (!/^[XY]/.test(body)) continue;
      const xs = /X([-+\d.]+)/.exec(body), ys = /Y([-+\d.]+)/.exec(body);
      if (body.includes('G85')) { const [a, b] = body.split('G85'), pa = pt(a), pb = pt(b, pa); holes.push({ d: tools.get(tool) || 0.3, x: pa[0], y: pa[1], x2: pb[0], y2: pb[1] }); x = pb[0]; y = pb[1]; continue; }
      function pt(s, d = [x, y]) { const a = /X([-+\d.]+)/.exec(s), b = /Y([-+\d.]+)/.exec(s); return [a ? val(a[1]) : d[0], b ? val(b[1]) : d[1]]; }
      const p = pt(body);
      if (route) { if (down && px !== null) holes.push({ d: tools.get(tool) || 0.3, x: px, y: py, x2: p[0], y2: p[1] }); px = p[0]; py = p[1]; }
      else holes.push({ d: tools.get(tool) || 0.3, x: p[0], y: p[1] });
      x = p[0]; y = p[1];
    }
    if (!tools.size && !holes.length) throw fail('This file does not look like a drill file.');
    return { holes, plated };
  }

  /* ---------- classification of layers ---------- */
  function classify(name, tf, fallbackIdx) {
    const n = name.toLowerCase();
    if (tf) {
      const p = tf.split(','), k = p[0];
      if (k === 'Copper') { const side = p[2] || 'Top'; return { type: 'cu', pos: side === 'Top' ? 0 : side === 'Bot' ? 999 : parseInt((p[1] || 'L2').slice(1)) || 2 }; }
      if (k === 'Soldermask') return { type: 'mask', bot: p[1] === 'Bot' }; if (k === 'Legend') return { type: 'silk', bot: p[1] === 'Bot' };
      if (k === 'Paste') return { type: 'paste', bot: p[1] === 'Bot' }; if (k === 'Profile') return { type: 'edge' };
    }
    const T = [[/(^|[-_.])f[_.]cu|\.gtl$|top[_]?(copper|layer)|\.cmp$/, { type: 'cu', pos: 0 }], [/(^|[-_.])b[_.]cu|\.gbl$|bottom[_]?(copper|layer)|\.sol$/, { type: 'cu', pos: 999 }],
      [/in(\d+)[_.]cu/, null], [/\.g(\d+)$|\.gl(\d+)$/, null], [/f[_.]mask|\.gts$|top[_]?(solder)?mask|\.stc$/, { type: 'mask', bot: false }], [/b[_.]mask|\.gbs$|bottom[_]?(solder)?mask|\.sts$/, { type: 'mask', bot: true }],
      [/f[_.](silk|legend)|\.gto$|top[_]?silk|\.plc$/, { type: 'silk', bot: false }], [/b[_.](silk|legend)|\.gbo$|bottom[_]?silk|\.pls$/, { type: 'silk', bot: true }],
      [/f[_.]paste|\.gtp$|top[_]?paste/, { type: 'paste', bot: false }], [/b[_.]paste|\.gbp$|bottom[_]?paste/, { type: 'paste', bot: true }],
      [/edge[_.]?cuts|\.gko$|\.gm1$|\.gml$|outline|\.gm\d$|profile/, { type: 'edge' }]];
    for (const [re, v] of T) { const m = re.exec(n); if (!m) continue; if (v) return v; const i = parseInt(m[1] || m[2]); if (i) return { type: 'cu', pos: i + (/in\d/.test(n) ? 1 : 0) }; }
    return { type: 'other' };
  }

  /* ---------- geometry tests ---------- */
  const sq = v => v * v;
  function segSegDist(ax, ay, bx, by, cx, cy, dx, dy) {
    const ux = bx - ax, uy = by - ay, vx = dx - cx, vy = dy - cy, wx = ax - cx, wy = ay - cy;
    const a = ux * ux + uy * uy, b = ux * vx + uy * vy, c = vx * vx + vy * vy, d = ux * wx + uy * wy, e = vx * wx + vy * wy, D = a * c - b * b;
    let sN, sD = D, tN, tD = D;
    if (D < 1e-18) { sN = 0; sD = 1; tN = e; tD = c; } else { sN = b * e - c * d; tN = a * e - b * d; if (sN < 0) { sN = 0; tN = e; tD = c; } else if (sN > sD) { sN = sD; tN = e + b; tD = c; } }
    if (tN < 0) { tN = 0; if (-d < 0) sN = 0; else if (-d > a) sN = sD; else { sN = -d; sD = a; } } else if (tN > tD) { tN = tD; if (-d + b < 0) sN = 0; else if (-d + b > a) sN = sD; else { sN = -d + b; sD = a; } }
    const sc = Math.abs(sN) < 1e-12 ? 0 : sN / sD, tc = Math.abs(tN) < 1e-12 ? 0 : tN / tD;
    // true intersection check for crossing segments
    const o = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    if (o(ax, ay, bx, by, cx, cy) * o(ax, ay, bx, by, dx, dy) < 0 && o(cx, cy, dx, dy, ax, ay) * o(cx, cy, dx, dy, bx, by) < 0) return 0;
    return Math.hypot(wx + sc * ux - tc * vx, wy + sc * uy - tc * vy);
  }
  function inPoly(p, x, y) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
  function primBox(p) { if (p.c) { const r = p.c[4]; return [Math.min(p.c[0], p.c[2]) - r, Math.min(p.c[1], p.c[3]) - r, Math.max(p.c[0], p.c[2]) + r, Math.max(p.c[1], p.c[3]) + r]; } let b = [1e18, 1e18, -1e18, -1e18]; for (const q of p.p) { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] > b[3]) b[3] = q[1]; } return b; }
  const EPS = 1e-3;
  function primTouch(a, b) {
    if (a.c && b.c) return segSegDist(a.c[0], a.c[1], a.c[2], a.c[3], b.c[0], b.c[1], b.c[2], b.c[3]) <= a.c[4] + b.c[4] + EPS;
    if (a.p && b.c) return primTouch(b, a);
    if (a.c) { const [x0, y0, x1, y1, r] = a.c, P = b.p; if (inPoly(P, x0, y0) || inPoly(P, x1, y1)) return true; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if (segSegDist(x0, y0, x1, y1, P[i][0], P[i][1], P[j][0], P[j][1]) <= r + EPS) return true; return false; }
    const A = a.p, B = b.p; if (inPoly(B, A[0][0], A[0][1]) || inPoly(A, B[0][0], B[0][1])) return true;
    for (let i = 0, j = A.length - 1; i < A.length; j = i++) for (let k = 0, l = B.length - 1; k < B.length; l = k++) if (segSegDist(A[i][0], A[i][1], A[j][0], A[j][1], B[k][0], B[k][1], B[l][0], B[l][1]) <= EPS) return true;
    return false;
  }
  const boxHit = (a, b) => a[0] <= b[2] + EPS && b[0] <= a[2] + EPS && a[1] <= b[3] + EPS && b[1] <= a[3] + EPS;
  const objTouch = (A, B) => { if (!boxHit(A.box, B.box)) return false; for (let i = 0; i < A.prims.length; i++) { if (!boxHit(A.pb[i], B.box)) continue; for (let j = 0; j < B.prims.length; j++) if (boxHit(A.pb[i], B.pb[j]) && primTouch(A.prims[i], B.prims[j])) return true; } return false; };

  // Uniform grid over object bounding boxes (typed arrays)
  class Grid {
    constructor(items) {
      const n = items.length; this.items = items; let minx = 1e18, miny = 1e18, maxx = -1e18, maxy = -1e18; const sz = [];
      for (const o of items) { minx = Math.min(minx, o.box[0]); miny = Math.min(miny, o.box[1]); maxx = Math.max(maxx, o.box[2]); maxy = Math.max(maxy, o.box[3]); sz.push(Math.max(o.box[2] - o.box[0], o.box[3] - o.box[1])); }
      if (!n) { minx = miny = 0; maxx = maxy = 1; }
      sz.sort((a, b) => a - b); let cell = Math.min(10, Math.max(.25, (sz[n >> 1] || 1) * 2)); const W = maxx - minx + 1e-6, H = maxy - miny + 1e-6;
      while ((W / cell) * (H / cell) > 4e6) cell *= 2;
      this.cell = cell; this.x0 = minx; this.y0 = miny; this.nx = Math.max(1, Math.ceil(W / cell)); this.ny = Math.max(1, Math.ceil(H / cell));
      const cells = this.nx * this.ny; this.start = new Uint32Array(cells + 1); this.big = [];
      const rng = o => [Math.floor((o.box[0] - minx) / cell), Math.floor((o.box[1] - miny) / cell), Math.floor((o.box[2] - minx) / cell), Math.floor((o.box[3] - miny) / cell)];
      const isBig = o => { const r = rng(o); return (r[2] - r[0] + 1) * (r[3] - r[1] + 1) > 2048; };
      items.forEach((o, i) => { if (isBig(o)) { this.big.push(i); o.big = true; return; } const r = rng(o); for (let y = r[1]; y <= r[3]; y++) for (let x = r[0]; x <= r[2]; x++) this.start[y * this.nx + x + 1]++; });
      for (let i = 0; i < cells; i++) this.start[i + 1] += this.start[i];
      const fill = this.start.slice(0, cells); this.data = new Uint32Array(this.start[cells]);
      items.forEach((o, i) => { if (o.big) return; const r = rng(o); for (let y = r[1]; y <= r[3]; y++) for (let x = r[0]; x <= r[2]; x++) this.data[fill[y * this.nx + x]++] = i; });
    }
    query(box, cb) { // calls cb(index) for items in the cells of box (may repeat), plus big items
      const c = this.cell, x0 = Math.max(0, Math.floor((box[0] - this.x0) / c)), x1 = Math.min(this.nx - 1, Math.floor((box[2] - this.x0) / c)), y0 = Math.max(0, Math.floor((box[1] - this.y0) / c)), y1 = Math.min(this.ny - 1, Math.floor((box[3] - this.y0) / c));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = y * this.nx + x; for (let i = this.start[k]; i < this.start[k + 1]; i++) cb(this.data[i]); }
      for (const i of this.big) cb(i);
    }
  }
  class DSU { constructor(n) { this.p = new Int32Array(n); for (let i = 0; i < n; i++) this.p[i] = i; } f(a) { while (this.p[a] !== a) { this.p[a] = this.p[this.p[a]]; a = this.p[a]; } return a; } u(a, b) { a = this.f(a); b = this.f(b); if (a !== b) this.p[a] = b; } }

  function prepObj(o) {
    if (!o.prims) {
      if (o.k === 's') o.prims = [{ c: [o.x0, o.y0, o.x1, o.y1, o.w / 2] }];
      else if (o.k === 'a') { // flatten arc into capsules
        const r = Math.hypot(o.x0 - o.cx, o.y0 - o.cy), a0 = Math.atan2(o.y0 - o.cy, o.x0 - o.cx), a1 = Math.atan2(o.y1 - o.cy, o.x1 - o.cx); let d;
        if (o.cw) { d = -(((a0 - a1) % TAU) + TAU) % TAU; if (d === 0) d = -TAU; } else { d = ((a1 - a0) % TAU + TAU) % TAU; if (d === 0) d = TAU; }
        const n = Math.max(2, Math.min(256, Math.ceil(Math.abs(d) / (Math.max(.05, Math.acos(Math.max(0, 1 - .02 / Math.max(r, .05)))))))); o.prims = [];
        let px = o.x0, py = o.y0; for (let i = 1; i <= n; i++) { const a = a0 + d * i / n, x = o.cx + r * Math.cos(a), y = o.cy + r * Math.sin(a); o.prims.push({ c: [px, py, x, y, o.w / 2] }); px = x; py = y; }
      } else if (o.k === 'r') o.prims = o.rings.map(r => ({ p: r }));
    }
    o.pb = o.prims.map(primBox); o.box = o.pb.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])], [1e18, 1e18, -1e18, -1e18]);
  }

  /* ---------- PCB text writer ---------- */
  const q = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const n6 = v => { const s = (+v.toFixed(6)).toString(); return s === '-0' ? '0' : s; };
  let tsN = 0; const ts = () => '(tstamp 00000000-0000-4000-8000-' + (++tsN).toString(16).padStart(12, '0') + ')';
  const KICAD_LAYERS = [[0, 'F.Cu', 'signal'], [31, 'B.Cu', 'signal'], [32, 'B.Adhes', 'user', 'B.Adhesive'], [33, 'F.Adhes', 'user', 'F.Adhesive'], [34, 'B.Paste', 'user'], [35, 'F.Paste', 'user'], [36, 'B.SilkS', 'user', 'B.Silkscreen'], [37, 'F.SilkS', 'user', 'F.Silkscreen'], [38, 'B.Mask', 'user'], [39, 'F.Mask', 'user'], [40, 'Dwgs.User', 'user', 'User.Drawings'], [41, 'Cmts.User', 'user', 'User.Comments'], [44, 'Edge.Cuts', 'user'], [45, 'Margin', 'user'], [46, 'B.CrtYd', 'user', 'B.Courtyard'], [47, 'F.CrtYd', 'user', 'F.Courtyard'], [48, 'B.Fab', 'user'], [49, 'F.Fab', 'user']];

  async function gerberToPcb({ files, signal, progress, out, name }) {
    const notes = [], layers = [], drills = []; let step = 0;
    for (const f of files) {
      signal?.throwIfAborted(); progress?.(Math.round(30 * step++ / files.length));
      const head = await f.slice(0, 2048).text(), isDrill = /\.(drl|xln|exc|txt)$/i.test(f.name) && /M48|METRIC|INCH/.test(head) || /^\s*M48/m.test(head) && !/%FS/.test(head);
      try {
        if (isDrill) { const d = await readDrill(f, signal); drills.push({ name: f.name, ...d, plated: d.plated ?? !/npth|non[-_ ]?plated/i.test(f.name) }); }
        else if (/%FS|%MO|G04|G75|G01|D\d\d\*/.test(head)) { const r = await readGerber(f, signal); const cls = classify(f.name, r.attrs.FileFunction || '', 0); if (r.attrs.FilePolarity === 'Negative') notes.push(f.name + ' is a negative layer; it was read as drawn.'); layers.push({ name: f.name, cls, ...r }); for (const nn of r.notes) if (!notes.includes(nn)) notes.push(nn); }
      } catch (e) { if (e?.name === 'AbortError') throw e; notes.push(f.name + ' could not be read and was skipped.'); }
    }
    if (!layers.length) throw fail('No Gerber layers could be read, so there is nothing to convert.');
    // copper stack
    const cu = layers.filter(l => l.cls.type === 'cu').sort((a, b) => a.cls.pos - b.cls.pos);
    if (!cu.length) notes.push('No copper layer was recognised; everything was placed on User layers.');
    cu.forEach((l, i) => { l.kn = cu.length === 1 ? 'F.Cu' : i === 0 ? 'F.Cu' : i === cu.length - 1 ? 'B.Cu' : 'In' + i + '.Cu'; });
    const knMap = { mask: b => b ? 'B.Mask' : 'F.Mask', silk: b => b ? 'B.SilkS' : 'F.SilkS', paste: b => b ? 'B.Paste' : 'F.Paste', edge: () => 'Edge.Cuts' };
    for (const l of layers) if (!l.kn) l.kn = knMap[l.cls.type] ? knMap[l.cls.type](l.cls.bot) : 'Dwgs.User';
    // objects
    for (const l of layers) if (l.cls.type === 'cu') { for (const o of l.objs) prepObj(o); l.objs = l.objs.filter(o => o.prims.length && Number.isFinite(o.box[0])); } // graphics layers need no geometry index
    // connectivity
    const copper = []; for (const l of cu) for (const o of l.objs) { if (o.clear) continue; o.layer = l.kn; o.id = copper.length; copper.push(o); }
    const dsu = new DSU(copper.length), grids = new Map(); let pairs = 0;
    for (const l of cu) {
      const items = l.objs.filter(o => !o.clear), G = new Grid(items); grids.set(l.kn, G);
      const test = (i, j) => { if (i === j) return; const A = items[i], B = items[j]; if (dsu.f(A.id) === dsu.f(B.id)) return; pairs++; if (objTouch(A, B)) dsu.u(A.id, B.id); };
      const nx = G.nx, ny = G.ny;
      for (let k = 0; k < nx * ny; k++) { const s = G.start[k], e = G.start[k + 1]; for (let a = s; a < e; a++) for (let b = a + 1; b < e; b++) test(G.data[a], G.data[b]); }
      for (const bi of G.big) G.query(items[bi].box, j => test(bi, j));
      await tick(); signal?.throwIfAborted();
    }
    progress?.(50);
    // holes
    const holes = []; for (const d of drills) for (const h of d.holes) holes.push({ ...h, plated: d.plated, y: h.y, y2: h.y2 });
    const flashAt = new Map();
    for (const h of holes) {
      h.hits = [];
      if (!h.plated) continue;
      const r = h.d / 2, box = [h.x - r, h.y - r, h.x + r, h.y + r], probe = { box, prims: [{ c: [h.x, h.y, h.x2 ?? h.x, h.y2 ?? h.y, r] }], pb: [box] };
      for (const l of cu) { const G = grids.get(l.kn), seen = new Set(); G.query(box, i => { if (seen.has(i)) return; seen.add(i); const o = G.items[i]; if (objTouch(probe, o)) { h.hits.push(o); } }); }
      for (let i = 1; i < h.hits.length; i++) dsu.u(h.hits[0].id, h.hits[i].id);
    }
    // join by X2 net names
    const byName = new Map(); for (const o of copper) { const n = o.at?.N; if (!n || n === 'N/C') continue; const f = byName.get(n); if (f === undefined) byName.set(n, o.id); else dsu.u(f, o.id); }
    // net numbering
    const compSize = new Map(), compName = new Map(); for (const o of copper) { const r = dsu.f(o.id); compSize.set(r, (compSize.get(r) || 0) + 1); const n = o.at?.N; if (n && n !== 'N/C' && !compName.has(r)) compName.set(r, n); }
    const netOf = new Map(), netNames = ['']; let auto = 0;
    const netId = o => { const r = dsu.f(o.id); if (netOf.has(r)) return netOf.get(r); const nm = compName.get(r); if ((compSize.get(r) || 0) < 2 && !nm) { netOf.set(r, 0); return 0; } netNames.push(nm || 'Net-' + (++auto)); const id = netNames.length - 1; netOf.set(r, id); return id; };
    for (const o of copper) o.net = netId(o);
    progress?.(60);

    // ---------- emit ----------
    const parts = [], tenc = new TextEncoder(); let buf = ''; const drain = async () => { for (const x of parts.splice(0)) { signal?.throwIfAborted(); await out.write(tenc.encode(x)); } }; const W = s => { buf += s; if (buf.length > 1 << 20) { parts.push(buf); buf = ''; } };
    const cuNames = cu.map(l => l.kn); const nCu = Math.max(2, cuNames.length);
    W('(kicad_pcb (version 20221018) (generator "hmp-web")\n  (general (thickness 1.6))\n  (paper "A4")\n  (layers\n');
    const innerN = cuNames.filter(n => /^In/.test(n)).length;
    for (const [id, nm, ty, alias] of KICAD_LAYERS) { if (id === 31) for (let i = 1; i <= innerN; i++) W('    (' + i + ' "In' + i + '.Cu" signal)\n'); W('    (' + id + ' ' + q(nm) + ' ' + ty + (alias ? ' ' + q(alias) : '') + ')\n'); }
    W('  )\n  (setup\n    (stackup\n      (layer "F.SilkS" (type "Top Silk Screen"))\n      (layer "F.Paste" (type "Top Solder Paste"))\n      (layer "F.Mask" (type "Top Solder Mask") (thickness 0.01))\n');
    const stack = ['F.Cu', ...Array.from({ length: innerN }, (_, i) => 'In' + (i + 1) + '.Cu'), 'B.Cu'];
    stack.forEach((n, i) => { W('      (layer ' + q(n) + ' (type "copper") (thickness 0.035))\n'); if (i < stack.length - 1) W('      (layer "dielectric ' + (i + 1) + '" (type "' + (i === 0 && stack.length === 2 ? 'core' : 'prepreg') + '") (thickness ' + n6(1.5 / (stack.length - 1)) + ') (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02))\n'); });
    W('      (layer "B.Mask" (type "Bottom Solder Mask") (thickness 0.01))\n      (layer "B.Paste" (type "Bottom Solder Paste"))\n      (layer "B.SilkS" (type "Bottom Silk Screen"))\n      (copper_finish "None")\n      (dielectric_constraints no)\n    )\n    (pad_to_mask_clearance 0)\n  )\n');
    for (let i = 0; i < netNames.length; i++) W('  (net ' + i + ' ' + q(netNames[i]) + ')\n');
    const kLayer = kn => q(kn);
    const stat = { nets: netNames.length - 1, tracks: 0, vias: 0, pads: 0, zones: 0, holes: holes.length, graphics: 0 };
    const shapeOf = o => { const a = o.ap; if (!a) return { sh: 'custom' }; if (a.t === 'C') return { sh: 'circle', w: a.p[0], h: a.p[0] }; if (a.t === 'R') return { sh: 'rect', w: a.p[0], h: a.p[1] }; if (a.t === 'O') return { sh: a.p[0] === a.p[1] ? 'circle' : 'oval', w: a.p[0], h: a.p[1] }; if (a.t === 'M' && /^(RR|ROUNDRECT|RoundRect)/i.test(a.name) && a.raw?.length >= 3) return { sh: 'roundrect', w: a.raw[0], h: a.raw[1], rr: a.raw[2] / Math.min(a.raw[0], a.raw[1]) }; return { sh: 'custom' }; };
    const polyOf = p => p.p || circlePoly(p.c[0], p.c[1], p.c[4]);
    // pads / vias from copper flashes
    const flashes = copper.filter(o => o.k === 'f'); const used = new Set(); const footprints = new Map(); let anon = 0; const nets = o => o.net;
    const fpFor = (ref, x, y) => { if (!ref) { const f = { ref: null, x, y, pads: [] }; footprints.set('~' + (anon++), f); return f; } let f = footprints.get(ref); if (!f) { f = { ref, x, y, pads: [], sx: 0, sy: 0, n: 0 }; footprints.set(ref, f); } return f; };
    const vias = [], thPads = [], npth = [];
    for (const h of holes) {
      if (!h.plated) { npth.push(h); continue; }
      const here = h.hits.filter(o => o.k === 'f' && !used.has(o) && Math.hypot(o.x - h.x, o.y - h.y) < Math.max(0.05, h.d / 2));
      const top = here[0], pin = here.find(o => o.at?.P), isVia = !pin && (here.some(o => /ViaPad/.test(o.at?.AAperFunction || '')) || (here.length && here.every(o => o.ap?.t === 'C') && h.d <= 0.65 && h.x2 === undefined));
      if (h.x2 !== undefined) { npth.push({ ...h, slot: true, platedSlot: true }); continue; }
      if (!here.length) { thPads.push({ h, o: null }); continue; }
      here.forEach(o => used.add(o));
      if (isVia) { vias.push({ x: h.x, y: h.y, size: Math.max(...here.map(o => o.ap.p[0])), drill: h.d, net: Math.max(...here.map(o => o.net)), layers: [...new Set(here.map(o => o.layer))] }); }
      else thPads.push({ h, o: pin || top, here });
    }
    for (const t of thPads) {
      const o = t.o, h = t.h, ref = o?.at?.C || o?.at?.P?.split(',')[0] || null, f = fpFor(ref, h.x, h.y), sp = o ? shapeOf(o) : { sh: 'circle', w: h.d + .6, h: h.d + .6 };
      f.pads.push({ x: h.x, y: h.y, num: o?.at?.P?.split(',')[1] ?? '', type: 'thru_hole', sp, drill: h.d, net: o ? o.net : 0, layers: '"*.Cu" "*.Mask"', prims: o?.prims });
    }
    for (const o of flashes) {
      if (used.has(o)) continue; const ref = o.at?.C || o.at?.P?.split(',')[0] || null, f = fpFor(ref, o.x, o.y), sp = shapeOf(o);
      f.pads.push({ x: o.x, y: o.y, num: o.at?.P?.split(',')[1] ?? '', type: 'smd', sp, net: o.net, layers: q(o.layer), prims: o.prims });
    }
    for (const h of npth) { const f = fpFor(null, h.x, h.y); if (h.x2 !== undefined) { const L = Math.hypot(h.x2 - h.x, h.y2 - h.y); f.x = (h.x + h.x2) / 2; f.y = (h.y + h.y2) / 2; f.pads.push({ x: f.x, y: f.y, num: '', type: 'np_thru_hole', sp: { sh: 'oval', w: L + h.d, h: h.d }, drill: h.d, slot: [L + h.d, h.d], ang: Math.atan2(h.y2 - h.y, h.x2 - h.x) * 180 / Math.PI, net: 0, layers: '"*.Cu" "*.Mask"' }); } else f.pads.push({ x: h.x, y: h.y, num: '', type: 'np_thru_hole', sp: { sh: 'circle', w: h.d, h: h.d }, drill: h.d, net: 0, layers: '"*.Cu" "*.Mask"' }); }
    // footprints
    let fpN = 0;
    for (const f of footprints.values()) {
      if (f.ref) { f.x = f.pads.reduce((s, p) => s + p.x, 0) / f.pads.length; f.y = f.pads.reduce((s, p) => s + p.y, 0) / f.pads.length; }
      const top = f.pads.some(p => p.layers === '"F.Cu"') || f.pads.every(p => p.type !== 'smd'), kn = top ? 'F.Cu' : 'B.Cu';
      W('  (footprint ' + q(f.ref ? 'HMP:' + f.ref : 'HMP:Pad') + ' (layer ' + q(kn) + ') ' + ts() + '\n    (at ' + n6(f.x) + ' ' + n6(-f.y) + ')\n    (attr ' + (f.pads.every(p => p.type === 'smd') ? 'smd' : 'through_hole') + ')\n    (fp_text reference ' + q(f.ref || 'REF**') + ' (at 0 0) (layer ' + q(kn === 'F.Cu' ? 'F.SilkS' : 'B.SilkS') + ') hide (effects (font (size 1 1) (thickness 0.15))))\n');
      f.pads.forEach((p, i) => {
        const sp = p.sp, nm = p.num !== '' ? p.num : (p.type === 'np_thru_hole' ? '' : String(i + 1)); stat.pads++;
        const netS = p.net ? ' (net ' + p.net + ' ' + q(netNames[p.net]) + ')' : '';
        const at = '(at ' + n6(p.x - f.x) + ' ' + n6(-(p.y - f.y)) + (p.ang ? ' ' + n6(-p.ang) : '') + ')';
        if (sp.sh === 'custom') {
          const poly = (p.prims || []).map(polyOf).filter(a => a.length > 2);
          W('    (pad ' + q(nm) + ' ' + p.type + ' custom ' + at + ' (size 0.1 0.1)' + (p.drill ? ' (drill ' + n6(p.drill) + ')' : '') + ' (layers ' + p.layers + ')' + netS + ' (options (clearance outline) (anchor circle)) (primitives');
          for (const pl of poly) W(' (gr_poly (pts' + pl.map(a => ' (xy ' + n6(a[0] - p.x) + ' ' + n6(-(a[1] - p.y)) + ')').join('') + ') (width 0) (fill yes))');
          W(') ' + ts() + ')\n');
        } else {
          const drill = p.slot ? ' (drill oval ' + n6(p.slot[0]) + ' ' + n6(p.slot[1]) + ')' : p.drill ? ' (drill ' + n6(p.drill) + ')' : '';
          W('    (pad ' + q(nm) + ' ' + p.type + ' ' + sp.sh + ' ' + at + ' (size ' + n6(sp.w) + ' ' + n6(sp.h) + ')' + drill + ' (layers ' + p.layers + ')' + (sp.sh === 'roundrect' ? ' (roundrect_rratio ' + n6(Math.min(.5, sp.rr || .25)) + ')' : '') + netS + ' ' + ts() + ')\n');
        }
      });
      W('  )\n'); if (++fpN % 500 === 0) { await drain(); await tick(); signal?.throwIfAborted(); }
    }
    for (const v of vias) { W('  (via (at ' + n6(v.x) + ' ' + n6(-v.y) + ') (size ' + n6(v.size) + ') (drill ' + n6(v.drill) + ') (layers "F.Cu" "B.Cu") (net ' + v.net + ') ' + ts() + ')\n'); stat.vias++; }
    const arcMid = o => { const r = Math.hypot(o.x0 - o.cx, o.y0 - o.cy), a0 = Math.atan2(o.y0 - o.cy, o.x0 - o.cx), a1 = Math.atan2(o.y1 - o.cy, o.x1 - o.cx); let d; if (o.cw) { d = -(((a0 - a1) % TAU) + TAU) % TAU; if (d === 0) d = -TAU; } else { d = ((a1 - a0) % TAU + TAU) % TAU; if (d === 0) d = TAU; } const am = a0 + d / 2; return { r, a0, d, mid: [o.cx + r * Math.cos(am), o.cy + r * Math.sin(am)] }; };
    const P2 = (x, y) => '(xy ' + n6(x) + ' ' + n6(-y) + ')';
    let gi = 0;
    for (const o of copper) {
      if ((++gi & 4095) === 0) await drain();
      if (o.k === 's') { W('  (segment (start ' + n6(o.x0) + ' ' + n6(-o.y0) + ') (end ' + n6(o.x1) + ' ' + n6(-o.y1) + ') (width ' + n6(o.w) + ') (layer ' + q(o.layer) + ') (net ' + o.net + ') ' + ts() + ')\n'); stat.tracks++; }
      else if (o.k === 'a') {
        const m = arcMid(o), full = Math.abs(Math.abs(m.d) - TAU) < 1e-6;
        if (full) { const am = [o.cx - (o.x0 - o.cx), o.cy - (o.y0 - o.cy)]; for (const [s, e] of [[[o.x0, o.y0], am], [am, [o.x0, o.y0]]]) { const mid = [o.cx + m.r * Math.cos(Math.atan2(s[1] - o.cy, s[0] - o.cx) + (o.cw ? -Math.PI / 2 : Math.PI / 2)), o.cy + m.r * Math.sin(Math.atan2(s[1] - o.cy, s[0] - o.cx) + (o.cw ? -Math.PI / 2 : Math.PI / 2))]; W('  (arc (start ' + n6(s[0]) + ' ' + n6(-s[1]) + ') (mid ' + n6(mid[0]) + ' ' + n6(-mid[1]) + ') (end ' + n6(e[0]) + ' ' + n6(-e[1]) + ') (width ' + n6(o.w) + ') (layer ' + q(o.layer) + ') (net ' + o.net + ') ' + ts() + ')\n'); stat.tracks++; } }
        else { W('  (arc (start ' + n6(o.x0) + ' ' + n6(-o.y0) + ') (mid ' + n6(m.mid[0]) + ' ' + n6(-m.mid[1]) + ') (end ' + n6(o.x1) + ' ' + n6(-o.y1) + ') (width ' + n6(o.w) + ') (layer ' + q(o.layer) + ') (net ' + o.net + ') ' + ts() + ')\n'); stat.tracks++; }
      } else if (o.k === 'r') {
        for (const ring of o.rings) { W('  (zone (net ' + o.net + ') (net_name ' + q(netNames[o.net]) + ') (layer ' + q(o.layer) + ') ' + ts() + ' (hatch edge 0.5)\n    (connect_pads (clearance 0.2)) (min_thickness 0.1) (filled_areas_thickness no)\n    (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5))\n    (polygon (pts' + ring.map(p => ' ' + P2(p[0], p[1])).join('') + '))\n    (filled_polygon (layer ' + q(o.layer) + ') (pts' + ring.map(p => ' ' + P2(p[0], p[1])).join('') + ')))\n'); stat.zones++; }
      }
    }
    // graphics: mask, paste, silk, edge, other
    for (const l of layers) {
      if (l.cls.type === 'cu') continue; const L = kLayer(l.kn);
      for (const o of l.objs) {
        if ((++gi & 4095) === 0) await drain();
        if (o.clear) continue; stat.graphics++;
        const stroke = w => '(stroke (width ' + n6(w) + ') (type solid))';
        if (o.k === 's') W('  (gr_line (start ' + n6(o.x0) + ' ' + n6(-o.y0) + ') (end ' + n6(o.x1) + ' ' + n6(-o.y1) + ') ' + stroke(o.w) + ' (layer ' + L + ') ' + ts() + ')\n');
        else if (o.k === 'a') { const m = arcMid(o); if (Math.abs(Math.abs(m.d) - TAU) < 1e-6) W('  (gr_circle (center ' + n6(o.cx) + ' ' + n6(-o.cy) + ') (end ' + n6(o.x0) + ' ' + n6(-o.y0) + ') ' + stroke(o.w) + ' (fill none) (layer ' + L + ') ' + ts() + ')\n'); else W('  (gr_arc (start ' + n6(o.x0) + ' ' + n6(-o.y0) + ') (mid ' + n6(m.mid[0]) + ' ' + n6(-m.mid[1]) + ') (end ' + n6(o.x1) + ' ' + n6(-o.y1) + ') ' + stroke(o.w) + ' (layer ' + L + ') ' + ts() + ')\n'); }
        else if (o.k === 'f') {
          const a = o.ap;
          if (a?.t === 'C') W('  (gr_circle (center ' + n6(o.x) + ' ' + n6(-o.y) + ') (end ' + n6(o.x + a.p[0] / 2) + ' ' + n6(-o.y) + ') ' + stroke(0) + ' (fill solid) (layer ' + L + ') ' + ts() + ')\n');
          else if (a?.t === 'R') W('  (gr_rect (start ' + n6(o.x - a.p[0] / 2) + ' ' + n6(-(o.y + a.p[1] / 2)) + ') (end ' + n6(o.x + a.p[0] / 2) + ' ' + n6(-(o.y - a.p[1] / 2)) + ') ' + stroke(0) + ' (fill solid) (layer ' + L + ') ' + ts() + ')\n');
          else for (const pr of o.prims) W('  (gr_poly (pts' + polyOf(pr).map(p => ' ' + P2(p[0], p[1])).join('') + ') ' + stroke(0) + ' (fill solid) (layer ' + L + ') ' + ts() + ')\n');
        } else if (o.k === 'r') for (const ring of o.rings) W('  (gr_poly (pts' + ring.map(p => ' ' + P2(p[0], p[1])).join('') + ') ' + stroke(0) + ' (fill solid) (layer ' + L + ') ' + ts() + ')\n');
      }
      await drain(); await tick(); signal?.throwIfAborted();
    }
    W(')\n'); parts.push(buf);
    progress?.(90);
    await drain();
    notes.push('Nets: ' + stat.nets + ' (' + (byName.size ? byName.size + ' named by X2 attributes, the rest' : 'all') + ' inferred from touching copper and plated holes); ' + stat.tracks + ' track pieces, ' + stat.vias + ' vias, ' + stat.pads + ' pads, ' + stat.zones + ' filled areas, ' + stat.graphics + ' graphic items.');
    notes.push('Part names, values, footprint libraries and the schematic cannot be recovered from Gerber' + (footprints.size ? '' : '') + '; the board is editable but is not a design source.');
    return { notes, stat, pairs };
  }

  g.HMPGerberPcb = { gerberToPcb, readGerber, readDrill, classify, fail, tick };
})(globalThis);
