/* APNG (animated PNG) pure parts, shared by the viewer player (raster-apng.js) and Paint's layers/apng.mjs: PNG chunk walk,
   acTL / fcTL parsing, the delay rule browsers use, wrapping one frame into a tiny standalone PNG (fdAT -> IDAT, shared
   ancillary chunks kept) and the frame compositor (dispose NONE / BACKGROUND / PREVIOUS, blend SOURCE / OVER).
   No DOM and no file access: plain Uint8Arrays, so node tests can run it. Classic script that sets globalThis.HmpApng
   (like hmp-crc32.js, which it needs for chunk CRCs); Paint's ES module loads it with import() for its side effect. */
(function (g) {
  'use strict';
  if (g.HmpApng) return;
  const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const put32 = (b, o, v) => { b[o] = v >>> 24; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; };
  const typeOf = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const isPngBytes = b => b.length > 8 && SIG.every((v, i) => b[i] === v);
  // Chunks that describe how the pixels are to be read; kept in every standalone frame. Text, EXIF and the like are not.
  const SHARED = new Set(['PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP']);
  // Every chunk of a whole PNG held in memory (stops at IEND or at a chunk that is cut off).
  function pngChunks(b) {
    const out = []; let o = 8;
    while (o + 12 <= b.length) {
      const n = u32(b, o), type = typeOf(b, o + 4);
      if (o + 12 + n > b.length) break;
      out.push({ type, data: b.subarray(o + 8, o + 8 + n), raw: b.subarray(o, o + 12 + n) }); o += 12 + n;
      if (type === 'IEND') break;
    }
    return out;
  }
  // One chunk as a new array: length, type, data, CRC.
  function makeChunk(type, data) {
    const C = g.HmpCrc32, out = new Uint8Array(12 + data.length);
    put32(out, 0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8); put32(out, 8 + data.length, C.of(out.subarray(4, 8 + data.length)));
    return out;
  }
  // The pieces of one chunk (header, the caller's data untouched, CRC) for a Blob: no copy of big data.
  function chunkPieces(type, data) {
    const C = g.HmpCrc32, h = new Uint8Array(8), t = h.subarray(4, 8), tail = new Uint8Array(4);
    put32(h, 0, data.length); for (let i = 0; i < 4; i++) t[i] = type.charCodeAt(i);
    put32(tail, 0, (C.update(C.update(0xffffffff, t), data) ^ 0xffffffff) >>> 0);
    return [h, data, tail];
  }
  const parseActl = d => ({ frames: u32(d, 0), plays: u32(d, 4) });
  // fcTL: sequence, width, height, x, y, delay numerator / denominator, dispose op, blend op.
  const parseFctl = d => ({ seq: u32(d, 0), w: u32(d, 4), h: u32(d, 8), x: u32(d, 12), y: u32(d, 16), num: (d[20] << 8) | d[21], den: (d[22] << 8) | d[23], dispose: d[24], blend: d[25] });
  // Delay in ms the way browsers show it: denominator 0 means 100; a delay of 10 ms or less is shown as 100 ms.
  function delayMs(num, den) { const ms = Math.round(1000 * num / (den || 100)); return ms <= 10 ? 100 : ms; }
  // A standalone PNG for one frame as Blob/array pieces: IHDR with the frame size (the animation's bit depth, colour type
  // and interlacing), the shared chunks, then every payload as an IDAT chunk. `shared` = whole raw chunks, `payloads` = compressed data parts.
  function framePieces(ihdrData, w, h, shared, payloads) {
    const hd = new Uint8Array(ihdrData); put32(hd, 0, w); put32(hd, 4, h);
    const out = [new Uint8Array(SIG), makeChunk('IHDR', hd), ...shared];
    for (const p of payloads) out.push(...chunkPieces('IDAT', p));
    out.push(makeChunk('IEND', new Uint8Array(0)));
    return out;
  }
  function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; }
  // Straight-alpha RGBA canvas of W x H and the frame operations. A frame is {x, y, w, h, dispose, blend}; its pixels are
  // w*h*4 RGBA bytes. begin / draw / end let a caller feed a big frame in bands; apply does all three.
  function compositor(W, H) {
    const canvas = new Uint8ClampedArray(W * H * 4);
    let prev = null, snap = null, first = true;
    const clip = f => { const x0 = Math.max(0, f.x), y0 = Math.max(0, f.y); return [x0, y0, Math.min(W, f.x + f.w), Math.min(H, f.y + f.h)]; };
    const api = {
      canvas, width: W, height: H,
      reset() { canvas.fill(0); prev = null; snap = null; first = true; },
      begin(f) {
        if (prev) {                                              // dispose of the previous frame
          const [x0, y0, x1, y1] = clip(prev.f);
          if (prev.op === 1) for (let y = y0; y < y1; y++) canvas.fill(0, (y * W + x0) * 4, (y * W + x1) * 4);
          else if (prev.op === 2 && snap) for (let y = y0; y < y1; y++) canvas.set(snap.subarray((y - y0) * (x1 - x0) * 4, (y - y0 + 1) * (x1 - x0) * 4), (y * W + x0) * 4);
        }
        snap = null;
        let op = f.dispose; if (first && op === 2) op = 1;       // the spec: a first frame "previous" is treated as "background"
        first = false;
        if (op === 2) { const [x0, y0, x1, y1] = clip(f); if (x1 > x0 && y1 > y0) { snap = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4); for (let y = y0; y < y1; y++) snap.set(canvas.subarray((y * W + x0) * 4, (y * W + x1) * 4), (y - y0) * (x1 - x0) * 4); } }
        prev = { f, op };
      },
      // Draws rows r0 .. r0+rows-1 of the frame; `data` holds exactly those rows.
      draw(f, data, r0, rows) {
        const src = f.blend === 0;
        for (let r = 0; r < rows; r++) {
          const Y = f.y + r0 + r; if (Y < 0 || Y >= H) continue;
          for (let c = 0; c < f.w; c++) {
            const X = f.x + c; if (X < 0 || X >= W) continue;
            const s = (r * f.w + c) * 4, t = (Y * W + X) * 4, sa = data[s + 3];
            if (src || sa === 255) { canvas[t] = data[s]; canvas[t + 1] = data[s + 1]; canvas[t + 2] = data[s + 2]; canvas[t + 3] = sa; }
            else if (sa > 0) {
              const a = sa / 255, da = canvas[t + 3] / 255, oa = a + da * (1 - a);
              canvas[t] = (data[s] * a + canvas[t] * da * (1 - a)) / oa; canvas[t + 1] = (data[s + 1] * a + canvas[t + 1] * da * (1 - a)) / oa;
              canvas[t + 2] = (data[s + 2] * a + canvas[t + 2] * da * (1 - a)) / oa; canvas[t + 3] = oa * 255;
            }
          }
        }
      },
      apply(f, data) { api.begin(f); api.draw(f, data, 0, f.h); },
    };
    return api;
  }
  // A frame that needs nothing before it: the first, or one that overwrites the whole canvas and does not use "previous".
  const isKeyFrame = (f, k, W, H) => k === 0 || (f.blend === 0 && f.x <= 0 && f.y <= 0 && f.x + f.w >= W && f.y + f.h >= H && f.dispose !== 2);
  g.HmpApng = { SIG, SHARED, u32, put32, typeOf, isPngBytes, pngChunks, makeChunk, chunkPieces, parseActl, parseFctl, delayMs, framePieces, concat, compositor, isKeyFrame };
})(globalThis);
