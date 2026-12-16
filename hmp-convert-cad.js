/* HMP CAD converter for Save As: streams an ASCII DXF file into SVG or vector PDF.
   Pass 1 reads the layer table, the byte ranges of blocks and the ENTITIES range (tiny tables).
   Pass 2 measures the drawing bounds, pass 3 writes one element per entity. Nothing is kept per
   entity, so memory stays flat for any drawing size. Supported: LINE, LWPOLYLINE, POLYLINE/VERTEX,
   CIRCLE, ARC, ELLIPSE, SOLID, 3DFACE, TEXT, MTEXT, POINT and INSERT (single insertions, nested
   blocks up to depth 8). Curves are flattened to short polylines. */
(function (g) {
  'use strict';
  const enc = new TextEncoder();
  const MAX_DEPTH = 8;
  const ACI = { 1: '#e00000', 2: '#b8b800', 3: '#00a000', 4: '#00a8a8', 5: '#0000e0', 6: '#b000b0' };
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const tick = () => new Promise(resolve => { const c = new MessageChannel(); c.port1.onmessage = () => resolve(); c.port2.postMessage(0); });
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ident = pts => pts;
  const fmt = v => (Number.isFinite(v) ? (Math.abs(v) < 1e-9 ? 0 : +v.toFixed(4)) : 0);

  // Streams {code, value, off} pairs over bytes [start, end). windows-1252 is one character per byte,
  // so `off` is an exact byte offset that later passes can seek to.
  async function* pairs(file, start, end, signal) {
    const reader = file.slice(start, end).stream().getReader();
    const dec = new TextDecoder('windows-1252');
    let carry = '', base = start, code = null, codeOff = 0;
    const feed = (line, off) => {
      if (code === null) { code = parseInt(line.trim(), 10); codeOff = off; return null; }
      const pr = { code, value: line.trim(), off: codeOff };
      code = null;
      return pr;
    };
    try {
      for (;;) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        const s = carry + (done ? '' : dec.decode(value, { stream: true }));
        let i = 0;
        for (;;) {
          const k = s.indexOf('\n', i);
          if (k < 0) break;
          const pr = feed(s.slice(i, k).replace(/\r$/, ''), base + i);
          if (pr) yield pr;
          i = k + 1;
        }
        carry = s.slice(i); base += i;
        if (done) break;
      }
      if (carry.length) { const pr = feed(carry.replace(/\r$/, ''), base); if (pr) yield pr; }
    } finally { reader.cancel().catch(() => {}); }
  }

  function num(codes, c, i = 0) { let k = 0; for (const p of codes) if (p.code === c && k++ === i) return Number(p.value); return undefined; }
  function all(codes, c) { return codes.filter(p => p.code === c).map(p => Number(p.value)); }

  function bulgeArc(x0, y0, x1, y1, b) {
    const dx = x1 - x0, dy = y1 - y0, chord = Math.hypot(dx, dy);
    if (!chord) return [x0, y0];
    const theta = 4 * Math.atan(b), r = chord / (2 * Math.sin(Math.abs(theta) / 2));
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const d = Math.sqrt(Math.max(0, r * r - chord * chord / 4)) * (Math.abs(b) > 1 ? -1 : 1);
    const cx = mx - dy / chord * d * (b > 0 ? 1 : -1), cy = my + dx / chord * d * (b > 0 ? 1 : -1);
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    const n = Math.max(2, Math.min(360, Math.ceil(Math.abs(theta) / (Math.PI / 90))));
    const pts = [];
    for (let i = 0; i < n; i++) { const a = a0 + theta * i / n; pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    pts.push(x1, y1);
    return pts;
  }

  function arcPts(cx, cy, r, a0, a1) {
    let sweep = a1 - a0; while (sweep <= 0) sweep += 2 * Math.PI;
    const n = Math.max(4, Math.min(720, Math.ceil(sweep / (Math.PI / 90))));
    const pts = [];
    for (let i = 0; i <= n; i++) { const a = a0 + sweep * i / n; pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    return pts;
  }

  // Entity -> primitives in world coordinates after tf. poly: {k, pts, closed, color}; text: {k, pts:[x,y], h, rot, s, color}
  function entityPrims(type, codes, tf) {
    const out = [];
    const colorIdx = num(codes, 62);
    const color = ACI[colorIdx] || '#000';
    const poly = (pts, closed) => { if (pts.length >= 4 && pts.every(Number.isFinite)) out.push({ k: 'poly', pts: tf(pts), closed, color }); };
    switch (type) {
      case 'LINE': poly([num(codes, 10), num(codes, 20), num(codes, 11), num(codes, 21)], false); break;
      case 'CIRCLE': { const cx = num(codes, 10), cy = num(codes, 20), r = num(codes, 40); poly(arcPts(cx, cy, r, 0, 2 * Math.PI).slice(0, -2), true); break; }
      case 'ARC': {
        const cx = num(codes, 10), cy = num(codes, 20), r = num(codes, 40);
        poly(arcPts(cx, cy, r, num(codes, 50) * Math.PI / 180, num(codes, 51) * Math.PI / 180), false); break;
      }
      case 'ELLIPSE': {
        const cx = num(codes, 10), cy = num(codes, 20), mx = num(codes, 11), my = num(codes, 21), ratio = num(codes, 40);
        const t0 = num(codes, 41) ?? 0, t1 = num(codes, 42) ?? 2 * Math.PI;
        const full = Math.abs(t1 - t0) < 1e-9 || Math.abs(Math.abs(t1 - t0) - 2 * Math.PI) < 1e-9;
        const major = Math.hypot(mx, my), minor = major * ratio, rot = Math.atan2(my, mx);
        let sweep = (t1 - t0) % (2 * Math.PI); if (sweep <= 0) sweep += 2 * Math.PI; if (full) sweep = 2 * Math.PI;
        const pts = [], n = 128;
        for (let i = 0; i <= n; i++) {
          const t = t0 + sweep * i / n, x = major * Math.cos(t), y = minor * Math.sin(t);
          pts.push(cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot));
        }
        poly(pts, full); break;
      }
      case 'SOLID': case '3DFACE': case 'TRACE': {
        const x = all(codes, 10), y = all(codes, 20), x2 = all(codes, 11), y2 = all(codes, 21), x3 = all(codes, 12), y3 = all(codes, 22);
        const x4 = all(codes, 13), y4 = all(codes, 23);
        poly([x[0], y[0], x2[0], y2[0], x4[0] ?? x3[0], y4[0] ?? y3[0], x3[0], y3[0]], true); break;
      }
      case 'POINT': { const x = num(codes, 10), y = num(codes, 20), d = 0.5; poly([x - d, y, x + d, y], false); poly([x, y - d, x, y + d], false); break; }
      case 'TEXT': case 'MTEXT': {
        const x = num(codes, 10), y = num(codes, 20), h = num(codes, 40) || 1, rot = (num(codes, 50) || 0) * Math.PI / 180;
        let s = codes.filter(p => p.code === 1 || (type === 'MTEXT' && p.code === 3)).map(p => p.value).join('');
        s = s.replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').replace(/[^\x20-\x7e]/g, '?');
        if (s) out.push({ k: 'text', pts: tf([x, y]), h, rot, s, color });
        break;
      }
      case 'LWPOLYLINE': {
        const xs = all(codes, 10), ys = all(codes, 20), bul = all(codes, 42), closed = !!((num(codes, 70) || 0) & 1);
        const n = Math.min(xs.length, ys.length), pts = [];
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n, b = bul[i] || 0;
          if (i === n - 1 && !closed) { pts.push(xs[i], ys[i]); break; }
          if (!b) { pts.push(xs[i], ys[i]); continue; }
          const seg = bulgeArc(xs[i], ys[i], xs[j], ys[j], b);
          pts.push(...seg.slice(0, -2));
        }
        if (n && !closed) { /* last point already pushed */ }
        poly(pts, closed); break;
      }
      default: break;
    }
    return out;
  }

  // Scale, rotate and translate for one INSERT (applied to every primitive inside the block).
  function insertTf(codes, outer) {
    const x = num(codes, 10) || 0, y = num(codes, 20) || 0, sx = num(codes, 41) ?? 1, sy = num(codes, 42) ?? 1;
    const rot = (num(codes, 50) || 0) * Math.PI / 180, c = Math.cos(rot), s = Math.sin(rot);
    return pts => {
      const local = new Array(pts.length);
      for (let i = 0; i < pts.length; i += 2) {
        const px = pts[i] * sx, py = pts[i + 1] * sy;
        local[i] = x + px * c - py * s; local[i + 1] = y + px * s + py * c;
      }
      return outer(local);
    };
  }

  // Pass 1: layer flags, block byte ranges, and the ENTITIES byte range.
  async function scan(file, signal) {
    const layers = new Map(), blocks = new Map();
    let entStart = -1, entEnd = file.size, section = '', cur = null, codes = [], curOff = 0, blockName = null, blockStart = 0, awaitName = false;
    const finish = () => {
      if (cur === 'LAYER' && section === 'TABLES') {
        const name = codes.find(p => p.code === 2)?.value;
        if (name) layers.set(name, { off: (num(codes, 62) ?? 7) < 0, frozen: !!((num(codes, 70) || 0) & 1) });
      }
      cur = null; codes = [];
    };
    for await (const p of pairs(file, 0, file.size, signal)) {
      if (awaitName && p.code === 2) { section = p.value; awaitName = false; if (section === 'ENTITIES' && entStart < 0) entStart = p.off; continue; }
      if (p.code === 0) {
        finish();
        if (p.value === 'SECTION') { awaitName = true; continue; }
        if (p.value === 'ENDSEC') { if (section === 'ENTITIES' && entEnd === file.size) entEnd = p.off; section = ''; continue; }
        if (p.value === 'EOF') break;
        cur = p.value; curOff = p.off;
        if (section === 'BLOCKS' && cur === 'BLOCK') { blockStart = p.off; blockName = null; }
        if (section === 'BLOCKS' && cur === 'ENDBLK') { if (blockName) blocks.set(blockName, { start: blockStart, end: p.off }); cur = null; }
        continue;
      }
      if (cur === 'BLOCK' && p.code === 2 && section === 'BLOCKS') { blockName = p.value; continue; }
      if (cur) codes.push(p);
    }
    finish();
    return { layers, blocks, entStart, entEnd };
  }

  // Walks entities in [start, end). emit receives primitives. Polylines are rebuilt from VERTEX groups.
  async function walk(ctx, start, end, tf, depth, emit) {
    let type = null, codes = [], poly = null, n = 0;
    const off = cs => { const l = cs.find(p => p.code === 8)?.value ?? '0'; const info = ctx.layers.get(l); return !!(info && (info.off || info.frozen)); };
    const handle = async (t, cs) => {
      if (t === 'POLYLINE') { poly = { codes: cs, verts: [] }; return; }
      if (t === 'VERTEX') { if (poly) poly.verts.push(cs); return; }
      if (t === 'SEQEND') {
        if (poly && !off(poly.codes)) {
          const synth = [];
          for (const v of poly.verts) synth.push({ code: 10, value: String(num(v, 10) ?? 0) }, { code: 20, value: String(num(v, 20) ?? 0) }, { code: 42, value: String(num(v, 42) ?? 0) });
          synth.push({ code: 70, value: String(num(poly.codes, 70) ?? 0) });
          for (const pr of entityPrims('LWPOLYLINE', synth, tf)) await emit(pr);
        }
        poly = null; return;
      }
      if (poly) return;
      if (off(cs)) return;
      if (t === 'INSERT') {
        if (depth >= MAX_DEPTH) return;
        const blk = ctx.blocks.get(cs.find(p => p.code === 2)?.value);
        if (blk) await walk(ctx, blk.start, blk.end, insertTf(cs, tf), depth + 1, emit);
        return;
      }
      for (const pr of entityPrims(t, cs, tf)) await emit(pr);
    };
    for await (const p of pairs(ctx.file, start, end, ctx.signal)) {
      if (p.code === 0) {
        if (type) await handle(type, codes);
        type = p.value; codes = [];
        if (++n % 2048 === 0) { await tick(); ctx.signal?.throwIfAborted(); }
      } else if (type) codes.push(p);
    }
    if (type) await handle(type, codes);
  }

  function makeCtx(file, sc, signal) { return { file, layers: sc.layers, blocks: sc.blocks, signal }; }

  async function openDxf(file, signal) {
    const head = new Uint8Array(await file.slice(0, 18).arrayBuffer());
    if (String.fromCharCode(...head) === 'AutoCAD Binary DXF') throw fail('Binary DXF cannot be exported yet. Save the drawing as ASCII DXF, or use PNG.');
    const sc = await scan(file, signal);
    if (sc.entStart < 0) throw fail('This DXF file has no ENTITIES section, so there is no drawing to export.');
    const ctx = makeCtx(file, sc, signal);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, count = 0;
    await walk(ctx, sc.entStart, sc.entEnd, ident, 0, async pr => {
      const pts = pr.k === 'poly' ? pr.pts : pr.pts;
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      count++;
    });
    if (!count) throw fail('No drawable geometry was found in this DXF file.');
    return { ctx, sc, bounds: [minX, minY, maxX, maxY], primitives: count };
  }

  function writerFor(out) {
    const buf = new Uint8Array(1 << 16); let n = 0;
    return {
      async str(s) {
        const b = enc.encode(s);
        if (n + b.length > buf.length) { if (n) await out.write(buf.slice(0, n)); n = 0; if (b.length > buf.length) { await out.write(b); return; } }
        buf.set(b, n); n += b.length;
      },
      async flush() { if (n) await out.write(buf.slice(0, n)); n = 0; },
    };
  }

  async function writeSvg(doc, out, o) {
    const [minX, minY, maxX, maxY] = doc.bounds;
    const w = Math.max(1e-6, maxX - minX), h = Math.max(1e-6, maxY - minY), m = Math.max(w, h) * 0.02;
    const vx = minX - m, vy = -(maxY + m), vw = w + 2 * m, vh = h + 2 * m;
    const W = Math.min(4000, Math.max(200, Math.round(vw * 2))), H = Math.max(1, Math.round(W * vh / vw));
    const wr = writerFor(out);
    await wr.str('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="' + fmt(vx) + ' ' + fmt(vy) + ' ' + fmt(vw) + ' ' + fmt(vh) + '">\n');
    await wr.str('<rect x="' + fmt(vx) + '" y="' + fmt(vy) + '" width="' + fmt(vw) + '" height="' + fmt(vh) + '" fill="#ffffff"/>\n');
    await wr.str('<g fill="none" stroke-width="1" stroke-linejoin="round" vector-effect="non-scaling-stroke">\n');
    await walk(doc.ctx, doc.sc.entStart, doc.sc.entEnd, ident, 0, async pr => {
      o.signal?.throwIfAborted(); o.check?.();
      if (pr.k === 'poly') {
        let d = '';
        for (let i = 0; i < pr.pts.length; i += 2) d += (i ? 'L' : 'M') + fmt(pr.pts[i]) + ' ' + fmt(-pr.pts[i + 1]) + ' ';
        await wr.str('<path stroke="' + pr.color + '" d="' + d.trim() + (pr.closed ? ' Z' : '') + '"/>\n');
      } else {
        const x = fmt(pr.pts[0]), y = fmt(-pr.pts[1]);
        await wr.str('<text x="' + x + '" y="' + y + '" font-size="' + fmt(Math.max(1e-6, pr.h)) + '" font-family="sans-serif" fill="' + pr.color + '" stroke="none" transform="rotate(' + fmt(-pr.rot * 180 / Math.PI) + ' ' + x + ' ' + y + ')">' + esc(pr.s) + '</text>\n');
      }
    });
    await wr.str('</g>\n</svg>\n');
    await wr.flush();
  }

  // Vector PDF: content stream is Flate-compressed while it is written; /Length follows as an indirect object.
  async function writePdfCad(doc, out, o) {
    const [minX, minY, maxX, maxY] = doc.bounds;
    const w = Math.max(1e-6, maxX - minX), h = Math.max(1e-6, maxY - minY), m = Math.max(w, h) * 0.02;
    const sc = Math.min(1, 1000 / Math.max(w + 2 * m, h + 2 * m));
    const pw = +((w + 2 * m) * sc).toFixed(3), ph = +((h + 2 * m) * sc).toFixed(3);
    const offs = [0]; let pos = 0;
    const raw = async b => { await out.write(b); pos += b.length; };
    const text = s => raw(enc.encode(s));
    await raw(Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));
    offs[1] = pos; await text('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offs[2] = pos; await text('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
    offs[3] = pos; await text('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n');
    offs[4] = pos; await text('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
    offs[5] = pos; await text('5 0 obj\n<< /Filter /FlateDecode /Length 6 0 R >>\nstream\n');
    const start = pos;
    const cs = new CompressionStream('deflate');
    const sink = new WritableStream({ async write(c) { await out.write(c); pos += c.length; } });
    const piping = cs.readable.pipeTo(sink); piping.catch(() => {});
    const wr = cs.writable.getWriter();
    const wstr = s => wr.write(enc.encode(s));
    const X = x => fmt((x - minX + m) * sc), Y = y => fmt((y - minY + m) * sc);
    try {
      await wstr('q 0.5 w 1 J 1 j\n');
      await walk(doc.ctx, doc.sc.entStart, doc.sc.entEnd, ident, 0, async pr => {
        o.signal?.throwIfAborted(); o.check?.();
        if (pr.k === 'poly') {
          let s = '';
          for (let i = 0; i < pr.pts.length; i += 2) s += X(pr.pts[i]) + ' ' + Y(pr.pts[i + 1]) + (i ? ' l ' : ' m ');
          await wstr(s + (pr.closed ? 'h ' : '') + 'S\n');
        } else {
          const t = pr.s.replace(/[()\\]/g, c => '\\' + c);
          await wstr('BT /F1 ' + fmt(Math.max(1, pr.h * sc)) + ' Tf ' + X(pr.pts[0]) + ' ' + Y(pr.pts[1]) + ' Td (' + t + ') Tj ET\n');
        }
      });
      await wstr('Q\n');
      await wr.close();
      await piping;
    } catch (e) { wr.abort(e).catch(() => {}); throw e; }
    const dataLen = pos - start;
    await text('\nendstream\nendobj\n');
    offs[6] = pos; await text('6 0 obj\n' + dataLen + '\nendobj\n');
    const size = 7, xref = pos;
    let table = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
    for (let n = 1; n < size; n++) table += String(offs[n]).padStart(10, '0') + ' 00000 n \n';
    await text(table);
    await text('trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  }

  const CAD_FORMATS = new Set(['svg', 'pdf']);

  async function convertCad(file, ext, o) {
    const doc = await openDxf(file, o.signal);
    o.progress?.(0);
    if (ext === 'svg') await writeSvg(doc, o.out, o);
    else if (ext === 'pdf') await writePdfCad(doc, o.out, o);
    else throw fail('This CAD output is not available.');
    return { notes: [] };
  }

  const bridge = (g.HMPConvertSaveAs = g.HMPConvertSaveAs || {});
  bridge.handlesCad = (ext, originalExt) => originalExt === 'dxf' && CAD_FORMATS.has(ext);
  bridge.cadStage = async function ({ file, ext, signal, check, progress, createStage, diskOutputs }) {
    const stage = await createStage(ext, 'Streaming ' + ext.toUpperCase() + ' conversion');
    let committed = false, stream = null;
    try {
      stream = await stage.target.createWritable();
      const r = await convertCad(file, ext, { out: stream, signal, check, progress });
      signal.throwIfAborted();
      await stream.close(); stream = null;
      const output = await stage.target.getFile();
      diskOutputs.set(output, stage.cleanup);
      committed = true;
      output.hmpNotes = r.notes;
      return output;
    } finally {
      if (stream) await stream.abort().catch(() => {});
      if (!committed) await stage.cleanup();
    }
  };
  bridge.cadWriteTo = async function ({ file, ext, signal, check, progress, openWritable }) {
    const stream = await openWritable();
    let committed = false, r = { notes: [] };
    try {
      r = await convertCad(file, ext, { out: stream, signal, check, progress });
      signal.throwIfAborted();
      await stream.close(); committed = true;
    } finally { if (!committed) await stream.abort().catch(() => {}); }
    return r;
  };
  g.HMPConvertCad = { convertCad, openDxf };
})(globalThis);
