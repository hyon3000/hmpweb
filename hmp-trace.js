/* HMP raster tracer for Save As (picture -> Gerber artwork / SVG). MIT, own code.
   1. prepare(): reads the picture in horizontal strips through the existing tile reader (HMPConvertImg.openSource) and box-averages it
      down to at most `maxSide` pixels on the long side, so memory depends on the output size, not on the picture size.
   2. mask / palette: threshold (luminance) or colour quantisation (median cut, 5 bits per channel look-up table).
   3. traceMask(): crack-following boundary tracer on the pixel grid (every boundary edge is visited once), Douglas-Peucker
      simplification, loops come out in an order where an enclosing loop always precedes the loops inside it. */
(function (g) {
  'use strict';
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

  async function prepare(file, { maxSide = 3000, color = false, signal, progress } = {}) {
    if (!g.HMPConvertImg?.openSource) throw fail('The picture reader is not available. Reload the page and try again.');
    let src; try { src = await HMPConvertImg.openSource(file); } catch { throw fail('This picture could not be read for tracing.'); }
    const page = await src.open(0, signal);
    try {
      const W = page.width, H = page.height, f = Math.max(1, Math.ceil(Math.max(W, H) / maxSide)), ow = Math.ceil(W / f), oh = Math.ceil(H / f);
      const lum = new Uint8Array(ow * oh), rgb = color ? new Uint8Array(ow * oh * 3) : null;
      const per = Math.max(f, Math.floor(4e6 / (W * 4) / f) * f), dst = new Uint8ClampedArray(W * Math.min(H, per) * 4);
      const sR = new Uint32Array(ow), sG = new Uint32Array(ow), sB = new Uint32Array(ow);
      for (let y0 = 0; y0 < H; y0 += per) {
        signal?.throwIfAborted(); const n = Math.min(per, H - y0); await page.rows(y0, n, dst, signal);
        for (let oy = 0; oy * f < n; oy++) {
          sR.fill(0); sG.fill(0); sB.fill(0); const r0 = oy * f, r1 = Math.min(n, r0 + f), cnt = (r1 - r0);
          for (let y = r0; y < r1; y++) { let p = y * W * 4; for (let x = 0; x < W; x++, p += 4) { const a = dst[p + 3], ox = (x / f) | 0; if (a === 255) { sR[ox] += dst[p]; sG[ox] += dst[p + 1]; sB[ox] += dst[p + 2]; } else { const k = 255 - a; sR[ox] += (dst[p] * a + 255 * k) / 255; sG[ox] += (dst[p + 1] * a + 255 * k) / 255; sB[ox] += (dst[p + 2] * a + 255 * k) / 255; } } }
          const row = ((y0 / f) | 0) + oy;
          for (let ox = 0; ox < ow; ox++) { const c = Math.min(f, W - ox * f) * cnt, r = sR[ox] / c, gg = sG[ox] / c, b = sB[ox] / c, i = row * ow + ox; lum[i] = (0.299 * r + 0.587 * gg + 0.114 * b + .5) | 0; if (rgb) { rgb[i * 3] = r + .5; rgb[i * 3 + 1] = gg + .5; rgb[i * 3 + 2] = b + .5; } }
        }
        progress?.(Math.round(100 * (y0 + n) / H)); await tick();
      }
      return { w: ow, h: oh, srcW: W, srcH: H, factor: f, lum, rgb, downscaled: f > 1 };
    } finally { page.close?.(); }
  }

  function makeMask(lum, t, invert) { const m = new Uint8Array(lum.length); for (let i = 0; i < lum.length; i++) m[i] = (lum[i] < t) !== invert ? 1 : 0; return m; }

  // median-cut palette from a sample; returns {pal:[[r,g,b]..], idx:Uint8Array}
  function quantize(rgb, w, h, n) {
    const total = w * h, step = Math.max(1, Math.floor(total / 150000)), px = [];
    for (let i = 0; i < total; i += step) px.push([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]]);
    let boxes = [px];
    while (boxes.length < n) {
      let bi = -1, bs = 0, ch = 0;
      boxes.forEach((b, i) => { if (b.length < 2) return; for (let c = 0; c < 3; c++) { let lo = 255, hi = 0; for (const p of b) { if (p[c] < lo) lo = p[c]; if (p[c] > hi) hi = p[c]; } const s = (hi - lo) * Math.sqrt(b.length); if (s > bs) { bs = s; bi = i; ch = c; } } });
      if (bi < 0) break; const b = boxes[bi].sort((p, q) => p[ch] - q[ch]), mid = b.length >> 1; boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
    }
    const pal = boxes.map(b => { let r = 0, gg = 0, bb = 0; for (const p of b) { r += p[0]; gg += p[1]; bb += p[2]; } const k = b.length || 1; return [Math.round(r / k), Math.round(gg / k), Math.round(bb / k)]; });
    const lut = new Uint8Array(32768);
    for (let r = 0; r < 32; r++) for (let gg = 0; gg < 32; gg++) for (let b = 0; b < 32; b++) { const R = r * 8 + 4, G = gg * 8 + 4, B = b * 8 + 4; let best = 0, bd = 1e9; pal.forEach((p, i) => { const d = (p[0] - R) ** 2 + (p[1] - G) ** 2 + (p[2] - B) ** 2; if (d < bd) { bd = d; best = i; } }); lut[(r << 10) | (gg << 5) | b] = best; }
    const idx = new Uint8Array(total); for (let i = 0; i < total; i++) idx[i] = lut[((rgb[i * 3] >> 3) << 10) | ((rgb[i * 3 + 1] >> 3) << 5) | (rgb[i * 3 + 2] >> 3)];
    return { pal, idx };
  }

  function simplify(P, tol) { // closed loop, P = Int32Array [x0,y0,x1,y1...] -> Int32Array
    const n = P.length >> 1; if (n <= 4 || tol <= 0) return P;
    let far = 0, fd = -1; for (let i = 1; i < n; i++) { const d = (P[i * 2] - P[0]) ** 2 + (P[i * 2 + 1] - P[1]) ** 2; if (d > fd) { fd = d; far = i; } }
    const keep = new Uint8Array(n); keep[0] = 1; keep[far] = 1; const stack = [[0, far], [far, n]], t2 = tol * tol;
    while (stack.length) {
      const [a, b] = stack.pop(); const ax = P[a * 2], ay = P[a * 2 + 1], bi = b % n, bx = P[bi * 2], by = P[bi * 2 + 1], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; let md = -1, mi = -1;
      for (let i = a + 1; i < b; i++) { const px = P[i * 2] - ax, py = P[i * 2 + 1] - ay; let d; if (L === 0) d = px * px + py * py; else { const c = Math.max(0, Math.min(1, (px * dx + py * dy) / L)); d = (px - c * dx) ** 2 + (py - c * dy) ** 2; } if (d > md) { md = d; mi = i; } }
      if (md > t2 && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(P[i * 2], P[i * 2 + 1]); return Int32Array.from(out);
  }
  // corners chamfered by half a pixel, in doubled units: removes the stair-step wobble of the raw crack outline
  const mids = P => { const n = P.length >> 1, o = new Int32Array(P.length * 2), sg = v => (v > 0) - (v < 0); for (let i = 0; i < n; i++) { const a = (i + n - 1) % n, b = (i + 1) % n, x = P[i * 2], y = P[i * 2 + 1]; o[i * 4] = 2 * x - sg(x - P[a * 2]); o[i * 4 + 1] = 2 * y - sg(y - P[a * 2 + 1]); o[i * 4 + 2] = 2 * x + sg(P[b * 2] - x); o[i * 4 + 3] = 2 * y + sg(P[b * 2 + 1] - y); } return o; };
  const area2 = P => { let s = 0; const n = P.length >> 1; for (let i = 0; i < n; i++) { const j = (i + 1) % n; s += P[i * 2] * P[j * 2 + 1] - P[j * 2] * P[i * 2 + 1]; } return s; };

  // returns {loops:[{pts:Int32Array,hole:bool}], vertices}
  async function traceMask(mask, w, h, { tol = 0.8, minArea = 3, cap = 2e6, signal, used } = {}) {
    used = used || new Uint8Array(w * h); used.fill(0);
    const fg = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
    const loops = []; let vertices = 0;
    const has = (x, y, d) => { // outgoing edge from vertex (x,y) in direction d unused? returns pixel index*4+bit or -1
      if (d === 0) { return fg(x, y) && !fg(x, y - 1) ? y * w + x : -1; }
      if (d === 1) { return fg(x - 1, y) && !fg(x, y) ? y * w + x - 1 : -1; }
      if (d === 2) { return fg(x - 1, y - 1) && !fg(x - 1, y) ? (y - 1) * w + x - 1 : -1; }
      return fg(x, y - 1) && !fg(x - 1, y - 1) ? (y - 1) * w + x : -1;
    };
    const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    const trace = (sx, sy, sd) => {
      const pts = []; let x = sx, y = sy, d = sd, lastD = -1;
      for (;;) {
        const pi = has(x, y, d); used[pi] |= 1 << d; if (d !== lastD) { pts.push(x, y); lastD = d; }
        x += DX[d]; y += DY[d];
        // next direction: right turn, straight, left turn (keeps diagonal touching foreground pixels apart)
        let nd = -1; for (const t of [1, 0, 3]) { const c = (d + t) & 3, e = has(x, y, c); if (e >= 0) { nd = c; break; } }
        if (nd < 0) break; d = nd;
        if (x === sx && y === sy && ((used[has(x, y, d)] >> d) & 1)) break;
      }
      return Int32Array.from(pts);
    };
    for (let y = 0; y < h; y++) {
      if ((y & 63) === 0) { signal?.throwIfAborted(); if ((y & 511) === 0) await tick(); }
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x] !== 1) continue;
        for (const d of [0, 3, 1, 2]) {
          let vx, vy, pi; // vertex that starts the edge of pixel (x,y)
          if (d === 0) { vx = x; vy = y; } else if (d === 1) { vx = x + 1; vy = y; } else if (d === 2) { vx = x + 1; vy = y + 1; } else { vx = x; vy = y + 1; }
          pi = has(vx, vy, d); if (pi !== y * w + x || (used[pi] >> d) & 1) continue;
          let P = mids(trace(vx, vy, d)); const a = area2(P); if (Math.abs(a) / 8 < minArea) continue;
          P = simplify(P, tol * 2); if (P.length < 6) continue; loops.push({ pts: P, hole: a < 0 }); vertices += P.length >> 1;
        }
      }
    }
    // enforce vertex cap by growing the tolerance
    let t = tol, guard = 0, capped = false;
    while (vertices > cap && guard++ < 8) { t *= 1.8; capped = true; vertices = 0; for (const l of loops) { l.pts = simplify(l.pts, t * 2); vertices += l.pts.length >> 1; } }
    return { loops: loops.filter(l => l.pts.length >= 6), vertices, capped, tol: t };
  }

  async function writeGerber(out, trace, w, h, widthMm, name) {
    const s = widthMm / w, f = v => Math.round(v * 1e6); let buf = '';
    const flush = async () => { if (buf) { await out.write(buf); buf = ''; } };
    buf += 'G04 Created by HMP Web, Save As (picture traced to artwork)*\n%TF.GenerationSoftware,HMP Web,Save As,1*%\n%TF.FileFunction,Legend,Top*%\n%TF.FilePolarity,Positive*%\n%FSLAX46Y46*%\n%MOMM*%\nG75*\n%LPD*%\nG01*\n';
    let pol = 'D';
    for (const l of trace.loops) {
      const want = l.hole ? 'C' : 'D'; if (want !== pol) { buf += '%LP' + want + '*%\n'; pol = want; }
      buf += 'G36*\n'; const P = l.pts, n = P.length >> 1;
      for (let i = 0; i <= n; i++) { const k = i % n; buf += 'X' + f(P[k * 2] / 2 * s) + 'Y' + f((h - P[k * 2 + 1] / 2) * s) + (i === 0 ? 'D02' : 'D01') + '*\n'; }
      buf += 'G37*\n'; if (buf.length > 1 << 20) await flush();
    }
    buf += 'M02*\n'; await flush();
  }

  const pathD = (P, smooth) => {
    const n = P.length >> 1; let d = ''; const X = i => P[(i % n) * 2] / 2, Y = i => P[(i % n) * 2 + 1] / 2;
    if (!smooth || n < 4) { d = 'M' + X(0) + ' ' + Y(0); for (let i = 1; i < n; i++) d += 'L' + X(i) + ' ' + Y(i); return d + 'Z'; }
    const mx = i => [(X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2];
    let m = mx(n - 1); d = 'M' + m[0] + ' ' + m[1];
    for (let i = 0; i < n; i++) { const c = mx(i); d += 'Q' + X(i) + ' ' + Y(i) + ' ' + c[0] + ' ' + c[1]; }
    return d + 'Z';
  };
  async function writeSvgBW(out, trace, w, h, smooth, invert) {
    let buf = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">\n<rect width="' + w + '" height="' + h + '" fill="#fff"/>\n<path fill="#000" fill-rule="evenodd" d="';
    for (const l of trace.loops) { buf += pathD(l.pts, smooth); if (buf.length > 1 << 20) { await out.write(buf); buf = ''; } }
    await out.write(buf + '"/>\n</svg>\n');
  }
  async function writeSvgColor(out, layers, w, h, smooth, bgColor) {
    await out.write('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">\n<rect width="' + w + '" height="' + h + '" fill="' + bgColor + '"/>\n');
    for (const L of layers) { let buf = '<path fill="' + L.fill + '" stroke="' + L.fill + '" stroke-width="0.6" stroke-linejoin="round" fill-rule="evenodd" d="'; for (const l of L.trace.loops) { buf += pathD(l.pts, smooth); if (buf.length > 1 << 20) { await out.write(buf); buf = ''; } } await out.write(buf + '"/>\n'); }
    await out.write('</svg>\n');
  }
  const hex = p => '#' + p.map(v => v.toString(16).padStart(2, '0')).join('');

  // full conversions
  async function toGerber({ file, opts, signal, progress, out, prep }) {
    const P = prep || await prepare(file, { maxSide: 4000, signal, progress: p => progress?.(Math.round(p * .5)) });
    const mask = makeMask(P.lum, opts.threshold, opts.invert);
    progress?.(55); const tr = await traceMask(mask, P.w, P.h, { tol: .6 + (opts.smooth || 0) * .4, cap: 2e6, signal });
    if (!tr.loops.length) throw fail('Nothing was traced: every pixel is on the same side of the threshold. Move the Threshold slider or tick Invert.');
    await writeGerber(out, tr, P.w, P.h, opts.widthMm || 50);
    const notes = ['Traced ' + tr.loops.length.toLocaleString() + ' outlines (' + tr.vertices.toLocaleString() + ' points) into filled Gerber regions at ' + (opts.widthMm || 50) + ' x ' + (P.h * (opts.widthMm || 50) / P.w).toFixed(1) + ' mm.'];
    if (P.downscaled) notes.push('The picture was reduced from ' + P.srcW + ' x ' + P.srcH + ' to ' + P.w + ' x ' + P.h + ' pixels before tracing.');
    if (tr.capped) notes.push('The outline was simplified more to stay under 2 million points.');
    return { notes };
  }
  async function toSvg({ file, opts, signal, progress, out, prep }) {
    if (opts.mode === 'embed') {
      if (file.size > 20 * 1048576) throw fail('Embedding is only offered for pictures up to 20 MB. Choose a traced SVG instead.');
      const dim = await new Promise(res => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res([i.naturalWidth, i.naturalHeight]); }; i.onerror = () => { URL.revokeObjectURL(u); res([0, 0]); }; i.src = u; });
      const mime = file.type || 'image/' + (file.name.split('.').pop() || 'png').toLowerCase().replace('jpg', 'jpeg');
      const head = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + (dim[0] || 800) + '" height="' + (dim[1] || 600) + '" viewBox="0 0 ' + (dim[0] || 800) + ' ' + (dim[1] || 600) + '">\n<image width="' + (dim[0] || 800) + '" height="' + (dim[1] || 600) + '" href="data:' + mime + ';base64,';
      await out.write(head);
      const rd = file.stream().getReader(); let carry = new Uint8Array(0);
      for (;;) { signal?.throwIfAborted(); const { done, value } = await rd.read(); let u = value || new Uint8Array(0); if (carry.length) { const m = new Uint8Array(carry.length + u.length); m.set(carry); m.set(u, carry.length); u = m; } const keep = done ? 0 : u.length % 3, use = u.subarray(0, u.length - keep); carry = u.slice(u.length - keep); let s = ''; for (let i = 0; i < use.length; i += 30000) s += String.fromCharCode.apply(null, use.subarray(i, i + 30000)); if (s) await out.write(btoa(s)); if (done) break; }
      await out.write('"/>\n</svg>\n');
      return { notes: ['The picture is stored inside the SVG as it is; this is not a vector trace.'] };
    }
    const color = opts.mode === 'color', P = prep || await prepare(file, { maxSide: 3000, color, signal, progress: p => progress?.(Math.round(p * .4)) });
    const smooth = (opts.smooth || 0) >= 2, tol = .6 + (opts.smooth || 0) * .4; let total = 0, capped = false;
    if (!color) {
      const mask = makeMask(P.lum, opts.threshold, opts.invert); progress?.(50); const tr = await traceMask(mask, P.w, P.h, { tol, cap: 1e6, signal });
      if (!tr.loops.length) throw fail('Nothing was traced: every pixel is on the same side of the threshold. Move the Threshold slider or tick Invert.');
      await writeSvgBW(out, tr, P.w, P.h, smooth); total = tr.vertices; capped = tr.capped;
    } else {
      const { pal, idx } = quantize(P.rgb, P.w, P.h, opts.colors || 8), counts = new Float64Array(pal.length); for (let i = 0; i < idx.length; i++) counts[idx[i]]++;
      const order = pal.map((_, i) => i).filter(i => counts[i] > 0).sort((a, b) => counts[b] - counts[a]), mask = new Uint8Array(P.w * P.h), used = new Uint8Array(P.w * P.h), layers = [];
      for (let k = 1; k < order.length; k++) {
        signal?.throwIfAborted(); const c = order[k]; for (let i = 0; i < idx.length; i++) mask[i] = idx[i] === c ? 1 : 0;
        const tr = await traceMask(mask, P.w, P.h, { tol, cap: 1e6 / order.length, signal, used, minArea: 4 }); if (tr.loops.length) { layers.push({ fill: hex(pal[c]), trace: tr }); total += tr.vertices; capped = capped || tr.capped; }
        progress?.(40 + Math.round(55 * k / order.length));
      }
      await writeSvgColor(out, layers, P.w, P.h, smooth, hex(pal[order[0]]));
    }
    const notes = ['Traced shapes (' + total.toLocaleString() + ' points). Tracing is an approximation: text and photographs become flat shapes.'];
    if (P.downscaled) notes.push('The picture was reduced from ' + P.srcW + ' x ' + P.srcH + ' to ' + P.w + ' x ' + P.h + ' pixels before tracing.');
    if (capped) notes.push('The outline was simplified more to stay under the point limit.');
    return { notes };
  }

  g.HMPTrace = { prepare, makeMask, quantize, traceMask, simplify, toGerber, toSvg, fail };
})(globalThis);
