/* HMP vector -> bitmap for Save As (SVG/SVGZ -> PNG, JPG, WebP, BMP). MIT, own code.
   The picture is rasterised by the browser at the target size (never by enlarging a small bitmap). Up to 64 megapixels it is drawn
   once and encoded by the browser; PNG and BMP above that are drawn in horizontal strips and written as a stream. */
(function (g) {
  'use strict';
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const MAX_CANVAS_PX = 64e6, MAX_STRIP_PX = 400e6, MAX_SIDE = 30000, MAX_SVG_BYTES = 96 * 1048576;
  const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (u8, c = 0xffffffff) => { for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return c; };

  async function svgText(file, ext) {
    if (file.size > MAX_SVG_BYTES) throw fail('This SVG file is very large (' + Math.round(file.size / 1048576) + ' MB), so it cannot be turned into a bitmap in the browser. Try a smaller SVG.');
    let buf = new Uint8Array(await file.arrayBuffer());
    if (ext === 'svgz' || (buf[0] === 0x1f && buf[1] === 0x8b)) {
      if (typeof DecompressionStream !== 'function') throw fail('This browser cannot open compressed SVG (SVGZ) for saving. Try another browser or save the file as plain SVG first.');
      buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    }
    return new TextDecoder('utf-8').decode(buf);
  }
  function fixRoot(text, aa) {
    return text.replace(/<svg\b([^>]*)>/i, (m, attrs) => {
      let a = attrs; const vb = /viewBox\s*=\s*["']\s*([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)/i.exec(a);
      if (!/\swidth\s*=/.test(' ' + a) && vb) a += ' width="' + vb[3] + '"'; if (!/\sheight\s*=/.test(' ' + a) && vb) a += ' height="' + vb[4] + '"';
      if (!/xmlns\s*=/.test(a)) a += ' xmlns="http://www.w3.org/2000/svg"';
      if (!aa && !/shape-rendering/.test(a)) a += ' shape-rendering="crispEdges"';
      return '<svg' + a + '>';
    });
  }
  async function load(text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })), img = new Image();
    try { img.src = url; await img.decode(); } catch { URL.revokeObjectURL(url); throw fail('This SVG could not be drawn by the browser, so it cannot be turned into a bitmap.'); }
    return { img, url, w: img.naturalWidth || 300, h: img.naturalHeight || 150 };
  }
  async function probe(file, ext) { const t = await svgText(file, ext), s = await load(fixRoot(t, true)); URL.revokeObjectURL(s.url); return { w: s.w, h: s.h }; }
  function targetSize(w0, h0, o) {
    let W = w0, H = h0;
    if (o.size === 'width') { W = Math.max(1, Math.round(o.width || w0)); H = Math.max(1, Math.round(h0 * W / w0)); }
    else if (o.size === 'dpi') { const k = (o.dpi || 96) / 96; W = Math.max(1, Math.round(w0 * k)); H = Math.max(1, Math.round(h0 * k)); }
    return [W, H];
  }
  const bgOf = o => o.bg === 'white' ? '#ffffff' : o.bg === 'custom' ? (o.color || '#ffffff') : null;

  async function rasterize({ file, ext, opts, signal, progress, out }) {
    const o = opts, fmt = o.format;
    const text = fixRoot(await svgText(file, ext), o.aa !== false), s = await load(text);
    try {
      const [W, H] = targetSize(s.w, s.h, o), px = W * H;
      let bg = bgOf(o); if (!bg && (fmt === 'jpg' || fmt === 'bmp')) bg = '#ffffff';
      if (W > MAX_SIDE || H > MAX_SIDE || px > MAX_STRIP_PX) throw fail('That size is too large (' + W.toLocaleString() + ' x ' + H.toLocaleString() + ' px). The largest size is ' + (MAX_STRIP_PX / 1e6) + ' megapixels with a side of at most ' + MAX_SIDE.toLocaleString() + ' px. Choose a smaller size.');
      if (px > MAX_CANVAS_PX && (fmt === 'jpg' || fmt === 'webp')) throw fail('JPG and WebP files can be at most ' + (MAX_CANVAS_PX / 1e6) + ' megapixels (here ' + Math.round(px / 1e6) + '). Choose PNG or BMP for this size, or a smaller size.');
      const notes = ['Size ' + W.toLocaleString() + ' x ' + H.toLocaleString() + ' px.'];
      if (px <= MAX_CANVAS_PX) {
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d');
        if (!ctx) throw fail('This browser could not create a picture of that size. Choose a smaller size.');
        if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); } ctx.imageSmoothingEnabled = true; ctx.drawImage(s.img, 0, 0, W, H); progress?.(50);
        if (fmt === 'bmp') await writeBmp(ctx, W, H, out, signal, progress);
        else {
          const type = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
          const blob = await new Promise(r => cv.toBlob(r, type, Math.min(1, Math.max(.05, (o.quality || 92) / 100))));
          if (!blob || blob.type !== type) throw fail('The browser could not create this picture format at that size. Try PNG or a smaller size.');
          await out.write(blob);
        }
        cv.width = cv.height = 0; return { notes };
      }
      notes.push('Large picture: drawn and saved in strips.');
      const rows = Math.max(16, Math.min(H, Math.floor(8e6 / W))), cv = document.createElement('canvas'); cv.width = W; cv.height = rows; const ctx = cv.getContext('2d', { willReadFrequently: true });
      const strip = async y0 => { const n = Math.min(rows, H - y0); ctx.clearRect(0, 0, W, rows); if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, n); } ctx.drawImage(s.img, 0, -y0, W, H); return { n, d: ctx.getImageData(0, 0, W, n).data }; };
      if (fmt === 'bmp') await writeBmp(null, W, H, out, signal, progress, strip, rows); else await writePngStrips(W, H, out, signal, progress, strip, rows);
      cv.width = cv.height = 0; return { notes };
    } finally { URL.revokeObjectURL(s.url); }
  }
  async function writeBmp(ctx, W, H, out, signal, progress, strip, rows) {
    const rowBytes = (W * 3 + 3) & ~3, size = 54 + rowBytes * H, head = new DataView(new ArrayBuffer(54));
    head.setUint8(0, 66); head.setUint8(1, 77); head.setUint32(2, size, true); head.setUint32(10, 54, true); head.setUint32(14, 40, true); head.setInt32(18, W, true); head.setInt32(22, -H, true);
    head.setUint16(26, 1, true); head.setUint16(28, 24, true); head.setUint32(34, rowBytes * H, true); head.setInt32(38, 2835, true); head.setInt32(42, 2835, true);
    await out.write(new Uint8Array(head.buffer));
    const step = strip ? rows : Math.max(1, Math.floor(4e6 / W));
    for (let y0 = 0; y0 < H; y0 += step) {
      signal?.throwIfAborted(); let n, d; if (strip) ({ n, d } = await strip(y0)); else { n = Math.min(step, H - y0); d = ctx.getImageData(0, y0, W, n).data; }
      const buf = new Uint8Array(rowBytes * n);
      for (let y = 0; y < n; y++) { let p = y * W * 4, q = y * rowBytes; for (let x = 0; x < W; x++, p += 4, q += 3) { const a = d[p + 3] / 255; buf[q] = d[p + 2] * a + 255 * (1 - a); buf[q + 1] = d[p + 1] * a + 255 * (1 - a); buf[q + 2] = d[p] * a + 255 * (1 - a); } }
      await out.write(buf); progress?.(50 + Math.round(50 * (y0 + n) / H)); await tick();
    }
  }
  async function writePngStrips(W, H, out, signal, progress, strip, rows) {
    if (typeof CompressionStream !== 'function') throw fail('This browser cannot write very large PNG files. Choose a smaller size.');
    const chunk = async (type, data) => { const b = new Uint8Array(data.length + 12), dv = new DataView(b.buffer); dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i); b.set(data, 8); dv.setUint32(8 + data.length, (crc32(b.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0); await out.write(b); };
    await out.write(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    const ih = new DataView(new ArrayBuffer(13)); ih.setUint32(0, W); ih.setUint32(4, H); ih.setUint8(8, 8); ih.setUint8(9, 6); await chunk('IHDR', new Uint8Array(ih.buffer));
    const cs = new CompressionStream('deflate'), w = cs.writable.getWriter(), r = cs.readable.getReader();
    const pump = (async () => { for (;;) { const { done, value } = await r.read(); if (done) break; await chunk('IDAT', value); } })();
    try {
      for (let y0 = 0; y0 < H; y0 += rows) {
        signal?.throwIfAborted(); const { n, d } = await strip(y0), buf = new Uint8Array((W * 4 + 1) * n);
        for (let y = 0; y < n; y++) { buf[y * (W * 4 + 1)] = 0; buf.set(d.subarray(y * W * 4, (y + 1) * W * 4), y * (W * 4 + 1) + 1); }
        await w.write(buf); progress?.(Math.round(100 * (y0 + n) / H)); await tick();
      }
      await w.close(); await pump; await chunk('IEND', new Uint8Array(0));
    } catch (e) { w.abort().catch(() => {}); throw e; }
  }

  g.HMPRasterSvg = { rasterize, probe, targetSize, fail };
})(globalThis);
