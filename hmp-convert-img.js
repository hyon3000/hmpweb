/* HMP image converter for Save As: streams image sources into BMP, PNG, TIFF (all pages),
   PDF (one page per image/TIFF page), GIF (single frame) and bounded-size WebP/JPG.
   Bulk pixels only ever live in one reusable band (about 4 MiB of RGBA); tables kept in
   memory are tiny per strip/page (TIFF strip offsets, PDF xref). Output is written to the
   chosen file (File System Access) or to browser-private disk storage (OPFS) and never
   built as one big Blob in JavaScript memory. */
(function (g) {
  'use strict';
  const MiB = 1048576;
  const BAND = 4 * MiB;                       // RGBA bytes held per band (bulk pixel buffer)
  const STRIP = 4 * MiB;                      // TIFF strip target size
  const IDAT_MAX = 65536;
  const BOUND_PX = 40e6;                      // canvas-encoded formats (WebP, JPG) are downscaled above this
  const CANVAS_SIDE = 16384;
  const BIG_TIFF_AT = 3.5e9;                  // above this estimated size, write BigTIFF
  const HANDLED = new Set(['bmp', 'gif', 'jpg', 'pdf', 'png', 'tif', 'webp']);
  const ALWAYS = new Set(['gif', 'pdf', 'webp']);   // never a plain copy of the source
  const enc = new TextEncoder();
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const PNG_SIG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const tick = () => new Promise(resolve => { const c = new MessageChannel(); c.port1.onmessage = () => resolve(); c.port2.postMessage(0); });
  const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
  const over = (c, a) => ((c * a + 255 * (255 - a) + 127) / 255) | 0;
  // Raw decoder errors (range checks, damaged blocks) become one friendly sentence; aborts and friendly errors pass through.
  const friendlyRead = (e, msg) => (e?.name === 'AbortError' || e?.hmpFriendly) ? e : Object.assign(fail(msg), { cause: e });

  async function readBytes(file, pos, n) {
    if (!Number.isSafeInteger(pos) || pos < 0 || pos + n > file.size) throw fail('The file ends early, so it may be damaged.');
    return new Uint8Array(await file.slice(pos, pos + n).arrayBuffer());
  }

  /* ---------- sources ---------- */
  // A source has count, dims[], open(k, signal) -> page; a page has width, height,
  // rows(y0, n, dst, signal) writing RGBA rows 0..n-1 into dst, and close().

  async function openTiffSource(file) {
    const head = await readBytes(file, 0, 16), dv = new DataView(head.buffer);
    const le = head[0] === 0x49;
    const big = dv.getUint16(2, le) === 43;
    if (!big && dv.getUint16(2, le) !== 42) throw fail('This TIFF file header is not valid.');
    const offs = [], seen = new Set();
    let pos = big ? Number(dv.getBigUint64(8, le)) : dv.getUint32(4, le);
    while (pos && !seen.has(pos) && offs.length < 100000) {
      seen.add(pos); offs.push(pos);
      const hd = new DataView((await readBytes(file, pos, big ? 8 : 2)).buffer);
      const n = big ? Number(hd.getBigUint64(0, le)) : hd.getUint16(0, le);
      const at = pos + (big ? 8 : 2) + n * (big ? 20 : 12);
      const nx = new DataView((await readBytes(file, at, big ? 8 : 4)).buffer);
      pos = big ? Number(nx.getBigUint64(0, le)) : nx.getUint32(0, le);
    }
    if (!offs.length) throw fail('No picture was found in this TIFF file.');
    const openIfd = async (ifd, signal) => {
      // Page k is opened by presenting its IFD as the first one; all other offsets stay valid.
      const hl = big ? 16 : 8, hdr = await readBytes(file, 0, hl), hv = new DataView(hdr.buffer);
      if (big) hv.setBigUint64(8, BigInt(ifd), le); else hv.setUint32(4, ifd, le);
      const view = new Blob([hdr, file.slice(hl)]);
      const ac = new AbortController(), onAbort = () => ac.abort();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      try {
        signal?.throwIfAborted();
        const info = await HMPRasterRegion.openTIFF(view, ac.signal);
        return regionPage(info, () => { try { info.close(); } catch {} ac.abort(); });
      } catch (e) { throw friendlyRead(e, 'This TIFF page could not be read. The file may be damaged or use a layout that is not supported.'); }
      finally { if (signal) signal.removeEventListener('abort', onAbort); }
    };
    const dims = [];
    for (const ifd of offs) {
      const p = await openIfd(ifd, null); dims.push({ W: p.width, H: p.height }); p.close();
    }
    return { count: offs.length, dims, warnings: [], open: (k, signal) => openIfd(offs[k], signal) };
  }

  function regionPage(info, close) {
    const W = info.width, H = info.height;
    const cw = Math.min(W, MiB), rh = Math.max(1, Math.floor(MiB / cw));
    return {
      width: W, height: H, notes: info.warnings || [], close,
      async rows(y0, n, dst, signal) {
        for (let x = 0; x < W; x += cw) {
          const w = Math.min(cw, W - x);
          for (let y = 0; y < n; y += rh) {
            const h = Math.min(rh, n - y);
            let px;
            try { px = await info.render({ x, y: y0 + y, w, h, cols: w, rows: h, colorSpace: 'srgb' }, signal); }
            catch (e) { throw friendlyRead(e, 'Part of this picture could not be read, so the file may be damaged.'); }
            for (let r = 0; r < h; r++) dst.set(px.subarray(r * w * 4, r * w * 4 + w * 4), ((y + r) * W + x) * 4);
          }
        }
      }
    };
  }

  async function openPsdSource(file) {
    const ac = new AbortController();
    let info;
    try { info = await HMPRasterRegion.openPSD(file, ac.signal); }
    catch (e) { throw friendlyRead(e, 'This Photoshop file could not be read. The file may be damaged or use a layout that is not supported.'); }
    const dims = [{ W: info.width, H: info.height }];
    const notes = info.warnings || [];
    return {
      count: 1, dims, warnings: notes,
      open: async () => regionPage(info, () => { ac.abort(); })
    };
  }

  function bmpHeader(file, head) {
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const off = dv.getUint32(10, true), hsize = dv.getUint32(14, true);
    if (hsize < 40 || head.length < 54) return null;
    const W = dv.getInt32(18, true), Hr = dv.getInt32(22, true), bpp = dv.getUint16(28, true), comp = dv.getUint32(30, true);
    const used = dv.getUint32(46, true);
    if (W <= 0 || Hr === 0 || !(bpp === 8 || bpp === 24 || bpp === 32)) return null;
    if (comp === 3) {
      // Only the standard BGRA bit masks are decoded; other masks fall back to the browser decoder.
      if (bpp !== 32 || head.length < 66) return null;
      if (dv.getUint32(54, true) !== 0xff0000 || dv.getUint32(58, true) !== 0xff00 || dv.getUint32(62, true) !== 0xff) return null;
    } else if (comp !== 0) return null;
    return { off, hsize, W, H: Math.abs(Hr), top: Hr < 0, bpp, alpha: comp === 3, used };
  }

  async function openBmpSource(file) {
    const head = await readBytes(file, 0, Math.min(file.size, 1078));
    const h = bmpHeader(head, head);
    if (!h || head[0] !== 0x42 || head[1] !== 0x4d) return null;
    const stride = ((h.W * h.bpp + 31) >>> 5) * 4;
    if (h.off + stride * h.H > file.size) return null;
    let palette = null;
    if (h.bpp === 8) palette = head.subarray(14 + h.hsize, 14 + h.hsize + (h.used || 256) * 4);
    const page = {
      width: h.W, height: h.H, notes: [], close() {},
      async rows(y0, n, dst) {
        const first = h.top ? y0 : h.H - y0 - n;
        const data = await readBytes(file, h.off + first * stride, n * stride);
        for (let r = 0; r < n; r++) {
          const storage = h.top ? y0 + r : h.H - 1 - (y0 + r);
          const s = (storage - first) * stride, d = r * h.W * 4;
          if (h.bpp === 8) {
            for (let x = 0; x < h.W; x++) {
              const p = data[s + x] * 4, q = d + x * 4;
              dst[q] = palette[p + 2]; dst[q + 1] = palette[p + 1]; dst[q + 2] = palette[p]; dst[q + 3] = 255;
            }
          } else {
            const bytes = h.bpp / 8;
            for (let x = 0; x < h.W; x++) {
              const p = s + x * bytes, q = d + x * 4;
              dst[q] = data[p + 2]; dst[q + 1] = data[p + 1]; dst[q + 2] = data[p]; dst[q + 3] = h.alpha ? data[p + 3] : 255;
            }
          }
        }
      }
    };
    return { count: 1, dims: [{ W: h.W, H: h.H }], warnings: [], open: async () => page };
  }

  function unfilter(type, raw, cur, prev, bpp) {
    const n = cur.length;
    if (type === 0) { cur.set(raw); return; }
    if (type === 1) { for (let i = 0; i < n; i++) cur[i] = raw[i] + (i >= bpp ? cur[i - bpp] : 0); return; }
    if (type === 2) { for (let i = 0; i < n; i++) cur[i] = raw[i] + prev[i]; return; }
    if (type === 3) { for (let i = 0; i < n; i++) cur[i] = raw[i] + (((i >= bpp ? cur[i - bpp] : 0) + prev[i]) >> 1); return; }
    if (type === 4) {
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        cur[i] = raw[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      return;
    }
    throw fail('This PNG file uses an unknown row filter, so it may be damaged.');
  }

  // Streaming PNG decoder: inflates IDAT chunks on the fly, so memory is one row plus the inflate window.
  async function openPngSource(file) {
    const sig = await readBytes(file, 0, 8);
    if (sig[0] !== 137 || sig[1] !== 80) return null;
    let pos = 8, ihdr = null, plte = null, firstIdat = -1;
    while (pos + 12 <= file.size) {
      const h = await readBytes(file, pos, 8), len = new DataView(h.buffer).getUint32(0), type = ascii(h, 4, 4);
      if (type === 'IHDR') {
        const d = new DataView((await readBytes(file, pos + 8, 13)).buffer);
        ihdr = { W: d.getUint32(0), H: d.getUint32(4), depth: d.getUint8(8), ctype: d.getUint8(9), interlace: d.getUint8(12) };
      } else if (type === 'PLTE') plte = await readBytes(file, pos + 8, len);
      else if (type === 'IDAT') { firstIdat = pos; break; }
      else if (type === 'IEND') break;
      pos += 12 + len;
    }
    if (!ihdr || firstIdat < 0) return null;
    const { W, H, depth, ctype, interlace } = ihdr;
    const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
    if (!ch || interlace !== 0 || !(depth === 8 || (depth === 16 && ctype !== 3)) || (ctype === 3 && !plte)) return null;
    if (!W || !H) return null;
    const step = depth / 8, stride = W * ch * step, bpp = ch * step;
    const page = {
      width: W, height: H, notes: [], close() {}, next: 0, inflated: null, buf: new Uint8Array(0), off: 0,
      prev: new Uint8Array(stride), cur: new Uint8Array(stride),
      async rowsOf(signal) {
        if (this.inflated) return;
        let at = firstIdat;
        const compressed = new ReadableStream({
          async pull(c) {
            while (true) {
              if (at + 12 > file.size) { c.close(); return; }
              const h = await readBytes(file, at, 8), len = new DataView(h.buffer).getUint32(0), type = ascii(h, 4, 4);
              if (type === 'IDAT') { const data = await readBytes(file, at + 8, len); at += 12 + len; c.enqueue(data); return; }
              if (type === 'IEND') { c.close(); return; }
              at += 12 + len;
            }
          }
        });
        this.inflated = compressed.pipeThrough(new DecompressionStream('deflate')).getReader();
      },
      async take(n, signal) {
        while (this.buf.length - this.off < n) {
          signal?.throwIfAborted();
          const r = await this.inflated.read();
          if (r.done) throw fail('The PNG picture data ends early, so the file may be damaged.');
          const rest = this.buf.subarray(this.off), nb = new Uint8Array(rest.length + r.value.length);
          nb.set(rest, 0); nb.set(r.value, rest.length); this.buf = nb; this.off = 0;
        }
        const out = this.buf.subarray(this.off, this.off + n); this.off += n; return out;
      },
      async rows(y0, n, dst, signal) {
        if (y0 !== this.next) throw fail('Internal: PNG rows must be read in order.');
        await this.rowsOf(signal);
        for (let r = 0; r < n; r++) {
          const f = await this.take(stride + 1, signal);
          unfilter(f[0], f.subarray(1), this.cur, this.prev, bpp);
          const cur = this.cur, base = r * W * 4;
          for (let x = 0; x < W; x++) {
            const q = base + x * 4;
            if (ctype === 3) {
              const k = cur[x] * 3;
              dst[q] = plte[k]; dst[q + 1] = plte[k + 1]; dst[q + 2] = plte[k + 2]; dst[q + 3] = 255;
            } else if (ctype === 0 || ctype === 4) {
              const v = cur[x * ch * step];
              dst[q] = dst[q + 1] = dst[q + 2] = v; dst[q + 3] = ctype === 4 ? cur[x * ch * step + step] : 255;
            } else {
              const s = x * ch * step;
              dst[q] = cur[s]; dst[q + 1] = cur[s + step]; dst[q + 2] = cur[s + 2 * step];
              dst[q + 3] = ctype === 6 ? cur[s + 3 * step] : 255;
            }
          }
          const t = this.prev; this.prev = this.cur; this.cur = t;
          this.next++;
        }
      },
      close() { try { this.inflated?.cancel(); } catch {} }
    };
    return { count: 1, dims: [{ W, H }], warnings: [], open: async () => page };
  }

  // Browser-decoded fallback for JPEG, GIF, WebP, AVIF, ICO and other formats the browser decodes.
  async function openDecodedSource(file) {
    const bmp = await createImageBitmap(file);
    const W = bmp.width, H = bmp.height;
    let cv = null, ctx = null;
    const page = {
      width: W, height: H, notes: [], close() { bmp.close(); if (cv) { cv.width = 0; cv.height = 0; } },
      async rows(y0, n, dst) {
        if (!cv) { cv = document.createElement('canvas'); ctx = cv.getContext('2d', { willReadFrequently: true }); }
        cv.width = W; cv.height = n;
        ctx.clearRect(0, 0, W, n);
        ctx.drawImage(bmp, 0, -y0);
        dst.set(ctx.getImageData(0, 0, W, n).data.subarray(0, W * n * 4), 0);
      }
    };
    return { count: 1, dims: [{ W, H }], warnings: [], open: async () => page };
  }

  async function openSource(file) {
    const head = await readBytes(file, 0, Math.min(16, file.size));
    if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) return openTiffSource(file);
    if (head[0] === 0x38 && head[1] === 0x42 && head[2] === 0x50 && head[3] === 0x53) return openPsdSource(file);
    if (head[0] === 0x42 && head[1] === 0x4d) { const s = await openBmpSource(file); if (s) return s; }
    if (head[0] === 137 && head[1] === 80) { const s = await openPngSource(file); if (s) return s; }
    return openDecodedSource(file);
  }

  /* ---------- output helpers ---------- */

  function bandRowsFor(W) { return Math.max(1, Math.floor(BAND / (W * 4))); }

  async function eachBand(page, rowsPer, o, fn) {
    const H = page.height, W = page.width;
    const dst = new Uint8ClampedArray(W * Math.min(H, rowsPer) * 4);
    for (let y0 = 0; y0 < H; y0 += rowsPer) {
      o.signal?.throwIfAborted();
      o.check?.();
      const n = Math.min(rowsPer, H - y0);
      await page.rows(y0, n, dst, o.signal);
      await fn(dst, y0, n);
      o.progress?.(Math.min(100, Math.round(100 * (y0 + n) / H)));
      await tick();
    }
  }

  function chunk(type, data) {
    const out = new Uint8Array(data.length + 12), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    let crc = 0xffffffff;
    for (let i = 4; i < 8 + data.length; i++) crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
    dv.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
    return out;
  }
  const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });

  // Optional graphic effects (same CSS filter model as the Save As effects dialog), applied per band.
  function fxPlan(fx) {
    if (!fx) return null;
    const css = globalThis.HMPImageFxCss?.(fx) || '';
    const needsCSS = fx.brightness !== 100 || fx.contrast !== 100 || fx.saturation !== 100 || fx.hue !== 0;
    const gamma = 1 / Math.max(0.01, fx.gamma ?? 1);
    if (!needsCSS && gamma === 1) return null;
    if (needsCSS && (!css || !document.createElement('canvas').getContext('2d').filter)) throw fail('Canvas color filters are not supported by this browser.');
    return { css: needsCSS ? css : '', gamma: gamma === 1 ? 0 : gamma };
  }
  let fxCanvases = null;
  function applyFx(plan, dst, W, n) {
    if (!plan) return;
    if (plan.css) {
      if (!fxCanvases) fxCanvases = [document.createElement('canvas'), document.createElement('canvas')];
      const [a, b] = fxCanvases;
      if (a.width !== W || a.height !== n) { a.width = W; a.height = n; b.width = W; b.height = n; }
      const ca = a.getContext('2d'), cb = b.getContext('2d');
      ca.putImageData(new ImageData(dst.subarray(0, W * n * 4), W, n), 0, 0);
      cb.clearRect(0, 0, W, n); cb.filter = plan.css; cb.drawImage(a, 0, 0); cb.filter = 'none';
      dst.set(cb.getImageData(0, 0, W, n).data.subarray(0, W * n * 4), 0);
    }
    if (plan.gamma) {
      const lut = new Uint8ClampedArray(256);
      for (let i = 0; i < 256; i++) lut[i] = 255 * Math.pow(i / 255, plan.gamma);
      for (let i = 0; i < W * n * 4; i += 4) { dst[i] = lut[dst[i]]; dst[i + 1] = lut[dst[i + 1]]; dst[i + 2] = lut[dst[i + 2]]; }
    }
  }

  // Writes one raw output chunk; the stream copies bytes at call time, so buffers may be reused.
  async function emit(out, bytes) { if (bytes.length) await out.write(bytes); }

  /* ---------- writers ---------- */

  async function writeBmp(page, out, o) {
    const W = page.width, H = page.height, stride = (W * 3 + 3) & ~3, total = 54 + stride * H;
    if (total > 0xffffffff) throw fail('BMP files cannot be larger than 4 GB. Choose TIFF or PDF for this image.');
    const hd = new Uint8Array(54), dv = new DataView(hd.buffer);
    hd[0] = 0x42; hd[1] = 0x4d; dv.setUint32(2, total, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true);
    dv.setInt32(18, W, true); dv.setInt32(22, -H, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true);
    dv.setUint32(34, stride * H, true); dv.setInt32(38, 2835, true); dv.setInt32(42, 2835, true);
    await emit(out, hd);
    const plan = fxPlan(o.fx), buf = new Uint8Array(stride * bandRowsFor(W));
    await eachBand(page, bandRowsFor(W), o, async (src, y0, n) => {
      applyFx(plan, src, W, n);
      for (let r = 0; r < n; r++) {
        const s = r * W * 4, d = r * stride;
        for (let x = 0; x < W; x++) {
          const p = s + x * 4, q = d + x * 3, a = src[p + 3];
          if (a === 255) { buf[q] = src[p + 2]; buf[q + 1] = src[p + 1]; buf[q + 2] = src[p]; }
          else { buf[q] = over(src[p + 2], a); buf[q + 1] = over(src[p + 1], a); buf[q + 2] = over(src[p], a); }
        }
        buf.fill(0, d + W * 3, d + stride);
      }
      await emit(out, buf.subarray(0, n * stride));
    });
  }

  async function writePng(page, out, o) {
    const W = page.width, H = page.height;
    if (W > 0x7fffffff || H > 0x7fffffff) throw fail('PNG dimensions are too large.');
    const hd = new Uint8Array(13), dv = new DataView(hd.buffer);
    dv.setUint32(0, W); dv.setUint32(4, H); hd[8] = 8; hd[9] = 6;
    await emit(out, PNG_SIG);
    await emit(out, chunk('IHDR', hd));
    const cs = new CompressionStream('deflate');
    const idat = new WritableStream({
      async write(bytes) {
        for (let p = 0; p < bytes.length; p += IDAT_MAX) await emit(out, chunk('IDAT', bytes.subarray(p, p + IDAT_MAX)));
      }
    });
    const piping = cs.readable.pipeTo(idat);
    piping.catch(() => {});
    const w = cs.writable.getWriter();
    const rowLen = W * 4 + 1, rowsPer = bandRowsFor(W), plan = fxPlan(o.fx);
    const fb = new Uint8Array(rowsPer * rowLen);
    try {
      await eachBand(page, rowsPer, o, async (src, y0, n) => {
        applyFx(plan, src, W, n);
        const view = new Uint8Array(src.buffer, src.byteOffset, n * W * 4);
        for (let r = 0; r < n; r++) {
          fb[r * rowLen] = 0;
          fb.set(view.subarray(r * W * 4, (r + 1) * W * 4), r * rowLen + 1);
        }
        await w.write(fb.slice(0, n * rowLen));
      });
      await w.close();
      await piping;
      await emit(out, chunk('IEND', new Uint8Array(0)));
    } catch (e) {
      w.abort(e).catch(() => {});
      throw e;
    }
  }

  // Multi-page TIFF: uncompressed RGBA strips, layout computed up front so the file is written
  // strictly forward. Only per-strip offset/count arrays (tiny) live in memory.
  async function writeTiff(src, pages, out, o) {
    const sum = pages.reduce((s, d) => s + d.W * d.H * 4, 0);
    const big = sum > BIG_TIFF_AT;
    const hl = big ? 16 : 8, esz = big ? 8 : 4, entry = big ? 20 : 12, nEnt = 11;
    const layout = [];
    let pos = hl;
    for (const d of pages) {
      const rps = Math.min(d.H, Math.max(1, Math.floor(STRIP / (d.W * 4)))), strips = Math.ceil(d.H / rps);
      const L = { ...d, rps, strips, dataAt: pos };
      pos += d.W * d.H * 4;
      L.auxAt = pos;
      const aux = 8 + 2 * strips * esz;
      pos += aux + (aux & 1);
      layout.push(L);
    }
    const ifdSize = (big ? 8 : 2) + nEnt * entry + (big ? 8 : 4);
    for (const L of layout) { L.ifdAt = pos; pos += ifdSize + (ifdSize & 1); }
    const hdr = new Uint8Array(hl), hv = new DataView(hdr.buffer);
    hdr[0] = 0x49; hdr[1] = 0x49; hv.setUint16(2, big ? 43 : 42, true);
    if (big) { hv.setUint16(4, 8, true); hv.setUint16(6, 0, true); hv.setBigUint64(8, BigInt(layout[0].ifdAt), true); }
    else hv.setUint32(4, layout[0].ifdAt, true);
    await emit(out, hdr);
    const plan = fxPlan(o.fx);
    for (let k = 0; k < layout.length; k++) {
      const L = layout[k], page = await src.open(k, o.signal);
      try {
        o.pageNo?.(k + 1, layout.length);
        await eachBand(page, L.rps, { ...o, progress: p => o.progress?.(p) }, async (data, y0, n) => {
          applyFx(plan, data, L.W, n);
          await emit(out, new Uint8Array(data.buffer, data.byteOffset, n * L.W * 4));
        });
      } finally { page.close(); }
      // aux: BitsPerSample (8,8,8,8), strip offsets, strip byte counts
      const aux = new Uint8Array(8 + 2 * L.strips * esz + ((8 + 2 * L.strips * esz) & 1)), av = new DataView(aux.buffer);
      for (let i = 0; i < 4; i++) av.setUint16(i * 2, 8, true);
      for (let i = 0; i < L.strips; i++) {
        const rows = Math.min(L.rps, L.H - i * L.rps), off = L.dataAt + i * L.rps * L.W * 4, cnt = rows * L.W * 4;
        if (big) { av.setBigUint64(8 + i * 8, BigInt(off), true); av.setBigUint64(8 + L.strips * 8 + i * 8, BigInt(cnt), true); }
        else { av.setUint32(8 + i * 4, off, true); av.setUint32(8 + L.strips * 4 + i * 4, cnt, true); }
      }
      await emit(out, aux);
    }
    for (let k = 0; k < layout.length; k++) {
      const L = layout[k], ifd = new Uint8Array(ifdSize + (ifdSize & 1)), dv = new DataView(ifd.buffer);
      let p = big ? 8 : 2;
      if (big) dv.setBigUint64(0, BigInt(nEnt), true); else dv.setUint16(0, nEnt, true);
      // ptr: the value field holds an offset (4 bytes classic, 8 bytes BigTIFF); otherwise an inline number.
      const tag = (t, type, count, value, ptr = false) => {
        dv.setUint16(p, t, true); dv.setUint16(p + 2, type, true);
        if (big) dv.setBigUint64(p + 4, BigInt(count), true); else dv.setUint32(p + 4, count, true);
        const v = p + (big ? 12 : 8);
        if (ptr && big) dv.setBigUint64(v, BigInt(value), true);
        else if (ptr || type === 4) dv.setUint32(v, value, true);
        else if (type === 16) dv.setBigUint64(v, BigInt(value), true);
        else dv.setUint16(v, value, true);
        p += entry;
      };
      // One strip: the value is stored inline (TIFF rule for a count of 1); several strips: offset to arrays.
      const one = L.strips === 1, stripBytes = L.W * L.H * 4;
      const longT = big ? 16 : 4;
      tag(256, 4, 1, L.W);
      tag(257, 4, 1, L.H);
      tag(258, 3, 4, L.auxAt, true);
      tag(259, 3, 1, 1);
      tag(262, 3, 1, 2);
      tag(273, longT, L.strips, one ? L.dataAt : L.auxAt + 8, !one);
      tag(277, 3, 1, 4);
      tag(278, 4, 1, L.rps);
      tag(279, longT, L.strips, one ? stripBytes : L.auxAt + 8 + L.strips * esz, !one);
      tag(284, 3, 1, 1);
      tag(338, 3, 1, 2);
      const next = k + 1 < layout.length ? layout[k + 1].ifdAt : 0;
      if (big) dv.setBigUint64(p, BigInt(next), true); else dv.setUint32(p, next, true);
      await emit(out, ifd.subarray(0, ifdSize + (ifdSize & 1)));
    }
  }
  // PDF 1.7: one page per picture at 72 dpi (pixels = points); image data is Flate-compressed
  // while streaming. Objects keep only their byte offset (xref), so memory grows by 20 bytes per object.
  // Large pictures: zlib stream of stored (uncompressed) deflate blocks, written as data arrives.
  // Memory is one 64 KiB block. Firefox's CompressionStream queues its input, which would hold the
  // whole picture in memory (measured ~2.5 GB peak for 1.2 GB of pixels), so huge pictures skip it.
  const STORE_LIMIT = 64 * 1024 * 1024;
  function storedZlib(send) {
    const BLK = 65535, block = new Uint8Array(BLK);
    let n = 0, a = 1, b = 0;
    const flush = async last => {
      await send(Uint8Array.of(last ? 1 : 0, n & 255, n >> 8, (~n) & 255, ((~n) >> 8) & 255));
      await send(block.slice(0, n)); n = 0;
    };
    return {
      async start() { await send(Uint8Array.of(0x78, 0x01)); },
      async write(data) {
        for (let i = 0; i < data.length;) {
          const take = Math.min(BLK - n, data.length - i);
          block.set(data.subarray(i, i + take), n); n += take;
          for (let j = i, e0 = i + take; j < e0;) {          // Adler-32, reduced every 5552 bytes
            const e = Math.min(e0, j + 5552);
            for (; j < e; j++) { a += data[j]; b += a; }
            a %= 65521; b %= 65521;
          }
          i += take;
          if (n === BLK) await flush(false);
        }
      },
      async finish() {
        await flush(true);
        const v = ((b << 16) | a) >>> 0;
        await send(Uint8Array.of(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255));
      },
    };
  }
  async function writePdf(src, pages, out, o) {
    const P = pages.length, plan = fxPlan(o.fx);
    const offs = [0];
    let pos = 0;
    const text = async s => { const b = enc.encode(s); await emit(out, b); pos += b.length; };
    const raw = async b => { await emit(out, b); pos += b.length; };
    await raw(Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));
    offs[1] = pos; await text('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offs[2] = pos;
    await text('2 0 obj\n<< /Type /Pages /Kids [' + pages.map((_, i) => (3 + 4 * i) + ' 0 R').join(' ') + '] /Count ' + P + ' >>\nendobj\n');
    for (let i = 0; i < P; i++) {
      const { W, H } = pages[i], base = 3 + 4 * i;
      const s = Math.min(1, 14400 / Math.max(W, H));
      const pw = +(W * s).toFixed(3), ph = +(H * s).toFixed(3);
      offs[base] = pos;
      await text(base + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] /Resources << /XObject << /Im0 ' + (base + 2) + ' 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ' + (base + 1) + ' 0 R >>\nendobj\n');
      const content = 'q ' + pw + ' 0 0 ' + ph + ' 0 0 cm /Im0 Do Q\n';
      offs[base + 1] = pos;
      await text((base + 1) + ' 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream\nendobj\n');
      offs[base + 2] = pos;
      await text((base + 2) + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ' + (base + 3) + ' 0 R >>\nstream\n');
      const start = pos;
      const page = await src.open(i, o.signal);
      o.pageNo?.(i + 1, P);
      const stored = W * H * 3 > STORE_LIMIT;
      let piping = null, wr = null, z = null;
      if (stored) { z = storedZlib(async c => { await emit(out, c); pos += c.length; }); await z.start(); }
      else {
        const cs = new CompressionStream('deflate');
        const sink = new WritableStream({ async write(c) { await emit(out, c); pos += c.length; } });
        piping = cs.readable.pipeTo(sink);
        piping.catch(() => {});
        wr = cs.writable.getWriter();
      }
      const rgb = new Uint8Array(bandRowsFor(W) * W * 3);
      let dataLen = 0;
      try {
        await eachBand(page, bandRowsFor(W), o, async (data, y0, n) => {
          applyFx(plan, data, W, n);
          for (let p = 0, q = 0, e = n * W * 4; p < e; p += 4, q += 3) {
            const a = data[p + 3];
            if (a === 255) { rgb[q] = data[p]; rgb[q + 1] = data[p + 1]; rgb[q + 2] = data[p + 2]; }
            else { rgb[q] = over(data[p], a); rgb[q + 1] = over(data[p + 1], a); rgb[q + 2] = over(data[p + 2], a); }
          }
          if (stored) await z.write(rgb.subarray(0, n * W * 3)); else await wr.write(rgb.slice(0, n * W * 3));
        });
        if (stored) await z.finish(); else { await wr.close(); await piping; }
        dataLen = pos - start;
      } catch (e) {
        if (wr) wr.abort(e).catch(() => {});
        throw e;
      } finally { page.close(); }
      await text('\nendstream\nendobj\n');
      offs[base + 3] = pos;
      await text((base + 3) + ' 0 obj\n' + dataLen + '\nendobj\n');
    }
    const size = 3 + 4 * P;
    const xref = pos;
    let table = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
    for (let n = 1; n < size; n++) table += String(offs[n]).padStart(10, '0') + ' 00000 n \n';
    await text(table);
    await text('trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  }
  // GIF89a, one frame, fixed 6x6x6 palette (216 colours) with 4x4 ordered dithering; LZW is streamed.
  async function writeGif(page, out, o) {
    const W = page.width, H = page.height;
    if (W > 65535 || H > 65535) throw fail('GIF images are limited to 65535 pixels per side. Choose PNG or TIFF for this image.');
    const hd = new Uint8Array(13 + 768 + 11), dv = new DataView(hd.buffer);
    hd.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    dv.setUint16(6, W, true); dv.setUint16(8, H, true); hd[10] = 0xf7; hd[11] = 0; hd[12] = 0;
    for (let i = 0; i < 216; i++) {
      hd[13 + i * 3] = Math.round(Math.floor(i / 36) * 255 / 5);
      hd[13 + i * 3 + 1] = Math.round(Math.floor(i / 6) % 6 * 255 / 5);
      hd[13 + i * 3 + 2] = Math.round((i % 6) * 255 / 5);
    }
    const ip = 13 + 768;
    hd[ip] = 0x2c; dv.setUint16(ip + 5, W, true); dv.setUint16(ip + 7, H, true); hd[ip + 9] = 0; hd[ip + 10] = 8;
    await emit(out, hd.subarray(0, ip + 11));
    const lzw = makeLzw(out);
    await lzw.begin();
    const plan = fxPlan(o.fx), idx = new Uint8Array(bandRowsFor(W) * W);
    await eachBand(page, bandRowsFor(W), o, async (src, y0, n) => {
      applyFx(plan, src, W, n);
      for (let r = 0; r < n; r++) {
        const y = y0 + r, by = (y & 3) << 2;
        for (let x = 0; x < W; x++) {
          const p = (r * W + x) * 4, a = src[p + 3];
          let R = src[p], G = src[p + 1], B = src[p + 2];
          if (a !== 255) { R = over(R, a); G = over(G, a); B = over(B, a); }
          const t = (BAYER[by | (x & 3)] + 0.5) / 16;
          const ri = Math.min(5, Math.floor(R * 5 / 255 + t)), gi = Math.min(5, Math.floor(G * 5 / 255 + t)), bi = Math.min(5, Math.floor(B * 5 / 255 + t));
          idx[r * W + x] = ri * 36 + gi * 6 + bi;
        }
      }
      lzw.encode(idx, n * W);
      await lzw.flush();
    });
    await lzw.end();
    await emit(out, Uint8Array.of(0x3b));
  }

  function makeLzw(out) {
    const HS = 1 << 14, hkey = new Int32Array(HS), hval = new Int32Array(HS);
    const st = { width: 9, next: 258, prefix: -1, acc: 0, nb: 0 };
    const ob = new Uint8Array(2 * MiB + 4096);   // one band (<= 1M pixels, <= 12 bits each) always fits
    let op = 0;
    const blk = new Uint8Array(255);
    let bl = 0;
    const put = b => {
      blk[bl++] = b;
      if (bl === 255) { ob[op++] = 255; ob.set(blk, op); op += 255; bl = 0; }
    };
    const emitCode = code => {
      st.acc |= code << st.nb; st.nb += st.width;
      while (st.nb >= 8) { put(st.acc & 255); st.acc >>>= 8; st.nb -= 8; }
    };
    const reset = () => { hkey.fill(-1); st.next = 258; st.width = 9; };
    const drain = async () => {
      if (op) { await emit(out, ob.slice(0, op)); op = 0; }
    };
    return {
      async begin() { reset(); emitCode(256); },
      encode(idx, n) {
        for (let i = 0; i < n; i++) {
          const c = idx[i];
          if (st.prefix < 0) { st.prefix = c; continue; }
          const key = (st.prefix << 8) | c;
          let h = Math.imul(key, 0x9e3779b1) >>> 18, found = -1;
          while (hkey[h] !== -1) { if (hkey[h] === key) { found = hval[h]; break; } h = (h + 1) & (HS - 1); }
          if (found >= 0) { st.prefix = found; continue; }
          emitCode(st.prefix);
          hkey[h] = key; hval[h] = st.next; st.next++;
          if (st.next - 1 >= (1 << st.width) && st.width < 12) st.width++;
          st.prefix = c;
          if (st.next >= 4093) { emitCode(256); reset(); }
        }
      },
      async flush() { await drain(); },
      async end() {
        if (st.prefix >= 0) {
          emitCode(st.prefix);
          st.next++;
          if (st.next - 1 >= (1 << st.width) && st.width < 12) st.width++;
        }
        emitCode(257);
        if (st.nb > 0) { put(st.acc & 255); st.acc = 0; st.nb = 0; }
        if (bl) { ob[op++] = bl; ob.set(blk.subarray(0, bl), op); op += bl; bl = 0; }
        ob[op++] = 0;
        await drain();
      }
    };
  }

  // WebP and JPG are encoded by the browser from a canvas, so very large images are downscaled
  // to BOUND_PX; the warning says so. JPG is flattened over white (no transparency).
  async function writeCanvasImage(page, out, o, mime, quality) {
    const W = page.width, H = page.height, px = W * H;
    let tw = W, th = H;
    if (px > BOUND_PX || W > CANVAS_SIDE || H > CANVAS_SIDE) {
      const s = Math.min(1, Math.sqrt(BOUND_PX / px), CANVAS_SIDE / W, CANVAS_SIDE / H);
      tw = Math.max(1, Math.floor(W * s)); th = Math.max(1, Math.floor(H * s));
    }
    const cv = document.createElement('canvas');
    cv.width = tw; cv.height = th;
    const ctx = cv.getContext('2d');
    if (!ctx) throw fail('Could not create an image canvas in this browser.');
    const plan = fxPlan(o.fx), flat = mime === 'image/jpeg';
    if (tw === W && th === H) {
      await eachBand(page, bandRowsFor(W), o, async (src, y0, n) => {
        applyFx(plan, src, W, n);
        if (flat) flatten(src, W * n);
        ctx.putImageData(new ImageData(src.subarray(0, W * n * 4), W, n), 0, y0);
      });
    } else {
      await downscaleInto(page, tw, th, ctx, o, plan, flat);
    }
    const blob = await new Promise((resolve, reject) => cv.toBlob(b => {
      if (b?.size && b.type === mime) resolve(b);
      else reject(fail('The browser could not encode ' + mime.replace('image/', '').toUpperCase() + ' for this image.'));
    }, mime, quality));
    cv.width = 0; cv.height = 0;
    const reader = blob.stream().getReader();
    for (;;) { const r = await reader.read(); if (r.done) break; await emit(out, r.value); }
    return { downscaled: tw !== W || th !== H, width: tw, height: th };
  }

  function flatten(d, count) {
    for (let p = 0; p < count * 4; p += 4) {
      const a = d[p + 3];
      if (a !== 255) { d[p] = over(d[p], a); d[p + 1] = over(d[p + 1], a); d[p + 2] = over(d[p + 2], a); d[p + 3] = 255; }
    }
  }

  async function downscaleInto(page, tw, th, ctx, o, plan, flat) {
    const W = page.width, H = page.height;
    const xmap = new Int32Array(W);
    for (let x = 0; x < W; x++) xmap[x] = Math.min(tw - 1, Math.floor(x * tw / W));
    const jRows = Math.max(1, Math.floor(BAND / (tw * 4 * 2)));
    const srcRows = Math.max(1, Math.floor(BAND / (W * 4)));
    const sum = new Float64Array(jRows * tw * 4), cnt = new Uint32Array(jRows * tw);
    const rowBuf = new Uint8ClampedArray(W * Math.min(srcRows, H) * 4);
    for (let j0 = 0; j0 < th; j0 += jRows) {
      o.signal?.throwIfAborted(); o.check?.();
      const jn = Math.min(jRows, th - j0);
      sum.fill(0, 0, jn * tw * 4); cnt.fill(0, 0, jn * tw);
      const yStart = Math.min(H, Math.ceil(j0 * H / th));
      const yEnd = Math.min(H, Math.ceil((j0 + jn) * H / th));
      for (let y = yStart; y < yEnd; y += srcRows) {
        const n = Math.min(srcRows, yEnd - y);
        await page.rows(y, n, rowBuf, o.signal);
        for (let r = 0; r < n; r++) {
          const j = Math.min(th - 1, Math.floor((y + r) * th / H)) - j0;
          if (j < 0 || j >= jn) continue;
          const base = r * W * 4;
          for (let x = 0; x < W; x++) {
            const q = j * tw + xmap[x], s = base + x * 4, a = rowBuf[s + 3] / 255, k = q * 4;
            sum[k] += rowBuf[s] * a; sum[k + 1] += rowBuf[s + 1] * a; sum[k + 2] += rowBuf[s + 2] * a; sum[k + 3] += rowBuf[s + 3];
            cnt[q]++;
          }
        }
        await tick();
      }
      const band = new Uint8ClampedArray(tw * jn * 4);
      for (let q = 0; q < tw * jn; q++) {
        const c = cnt[q];
        if (!c) continue;
        const k = q * 4, ar = sum[k + 3] / c, a = ar / 255;
        if (a > 0) { band[k] = sum[k] / c / a; band[k + 1] = sum[k + 1] / c / a; band[k + 2] = sum[k + 2] / c / a; }
        band[k + 3] = ar;
      }
      applyFx(plan, band, tw, jn);
      if (flat) flatten(band, tw * jn);
      ctx.putImageData(new ImageData(band, tw, jn), 0, j0);
      o.progress?.(Math.round(100 * (j0 + jn) / th));
      await tick();
    }
  }

  /* ---------- dispatch ---------- */

  async function convertTo(file, ext, o) {
    const src = await openSource(file);
    const notes = [...new Set(src.warnings)];
    const multi = ext === 'tif' || ext === 'pdf';
    const total = src.count;
    if (!multi && total > 1) notes.push('Only page 1 of ' + total + ' was saved, because ' + ext.toUpperCase() + ' holds one picture. Choose TIFF or PDF to keep every page.');
    const dims = src.dims.slice(0, multi ? total : 1);
    let result = null;
    if (ext === 'tif') await writeTiff(src, dims, o.out, o);
    else if (ext === 'pdf') await writePdf(src, dims, o.out, o);
    else {
      const page = await src.open(0, o.signal);
      try {
        if (ext === 'bmp') await writeBmp(page, o.out, o);
        else if (ext === 'png') await writePng(page, o.out, o);
        else if (ext === 'gif') await writeGif(page, o.out, o);
        else if (ext === 'webp') result = await writeCanvasImage(page, o.out, o, 'image/webp', 0.92);
        else if (ext === 'jpg') result = await writeCanvasImage(page, o.out, o, 'image/jpeg', 0.92);
      } finally { page.close(); }
      if (result?.downscaled) notes.push('Very large picture: saved at ' + result.width + ' × ' + result.height + ' px so it fits in memory. Choose TIFF, PNG or PDF to keep full size.');
    }
    return { notes };
  }

  // Filters the format list for the file at hand (a pure function of kind and extension).
  function formatsFor(kind, originalExt, list) {
    if (kind === 'image') return list;
    if (kind === 'cad') return originalExt === 'dxf' ? [...list.filter(f => f === 'png'), 'svg', 'pdf'] : list.filter(f => f === 'png');
    return list;
  }

  const LABEL = { bmp: 'BMP', gif: 'GIF', jpg: 'JPG', pdf: 'PDF', png: 'PNG', tif: 'TIFF', webp: 'WebP' };

  g.HMPConvertImg = { convertTo, openSource, formatsFor, HANDLED, LABEL };
  g.HMPConvertSaveAs = g.HMPConvertSaveAs || {};
  Object.assign(g.HMPConvertSaveAs, {
    handlesImage(ext, originalExt, effects) {
      if (!HANDLED.has(ext)) return false;
      if (effects || ALWAYS.has(ext)) return true;
      return ext !== originalExt || ext === 'tif';
    },
    labelOf: ext => LABEL[ext] || ext.toUpperCase(),
    formatsFor,
    // Streams straight into the user's chosen file.
    async writeTo({ file, ext, settings, signal, check, progress, openWritable }) {
      const stream = await openWritable();
      let committed = false;
      try {
        const r = await convertTo(file, ext, { out: stream, signal, check, progress, fx: settings.effects ? settings.imageFx : null });
        signal.throwIfAborted();
        await stream.close();
        committed = true;
        return r;
      } finally {
        if (!committed) await stream.abort().catch(() => {});
      }
    },
  });
  g.HMPConvertSaveAs.stage = async function ({ file, ext, settings, signal, check, progress, createStage, diskOutputs }) {
    const stage = await createStage(ext, 'Streaming ' + LABEL[ext] + ' conversion');
    let committed = false, stream = null;
    try {
      stream = await stage.target.createWritable();
      const r = await convertTo(file, ext, { out: stream, signal, check, progress, fx: settings.effects ? settings.imageFx : null });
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
})(globalThis);
