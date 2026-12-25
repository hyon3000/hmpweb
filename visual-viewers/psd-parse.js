/* The ONE Photoshop (PSD/PSB) structure parser of HMP Web.
   Used by: the PSD viewer (hmp-psd-viewer.js), the bounded raster reader (visual-viewers/raster-region.js, also inside its worker)
   and Paint (visual-viewers/paint/io/psd.mjs, read and write).
   It is a plain script (no import/export) so a classic page script, a worker (importScripts) and an ES module can all use it:
     browser page / worker:  globalThis.HMPPsdParse      node / ES module:  require() or a side-effect import of this file, then globalThis.HMPPsdParse
   Everything reads through  read(position, length) -> Promise<Uint8Array>  so a file is never loaded as a whole.
   Pure structure code: header, section locations, image resources, layer records, PackBits, channel decoding, blend keys. */
(function (g) {
  'use strict';
  if (g.HMPPsdParse) return;
  const u16 = (b, o) => b[o] * 256 + b[o + 1];
  const i16 = (b, o) => { const v = u16(b, o); return v > 32767 ? v - 65536 : v; };
  const u32 = (b, o) => b[o] * 0x1000000 + b[o + 1] * 0x10000 + b[o + 2] * 256 + b[o + 3];
  const i32 = (b, o) => (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]);
  const u64 = (b, o) => { let n = 0; for (let i = 0; i < 8; i++) n = n * 256 + b[o + i]; if (!Number.isSafeInteger(n)) throw Error('PSB offset exceeds safe range'); return n; };
  const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

  // ---- header (26 bytes) ----
  function parseHeader(h) {
    if (!h || h.length < 26) throw Error('Only PSD/PSB files are supported');
    const s = tag(h, 0), version = u16(h, 4);
    if (s !== '8BPS' || ![1, 2].includes(version)) throw Error('Only PSD/PSB files are supported');
    return { version, psb: version === 2, channels: u16(h, 12), height: u32(h, 14), width: u32(h, 18), depth: u16(h, 22), mode: u16(h, 24) };
  }
  // ---- the five sections: where each one starts and how long it is ----
  // read(p,n) -> Uint8Array.  Returns {colorMode:{off,len}, resources:{off,len}, layers:{off,len,lenSize}, imageData:offset}; off = first content byte.
  async function locate(read, size, hdr) {
    let p = 26; const out = {};
    for (let s = 0; s < 3; s++) {
      const wide = hdr.psb && s === 2, w = wide ? 8 : 4, b = await read(p, w), n = wide ? u64(b, 0) : u32(b, 0);
      p += w;
      if (!Number.isSafeInteger(n) || n < 0 || p + n > size) throw Error('PSD section exceeds file bounds');
      out[['colorMode', 'resources', 'layers'][s]] = { off: p, len: n, lenSize: w };
      p += n;
    }
    out.imageData = p;
    return out;
  }
  // ---- PackBits ----
  // Decode one PackBits row of rowBytes bytes (code 128 is a no-op, as in Photoshop's own files).
  function unpackRow(src, rowBytes) {
    const out = new Uint8Array(rowBytes); let i = 0, o = 0;
    while (i < src.length && o < rowBytes) {
      const n = src[i++];
      if (n <= 127) { const k = n + 1; if (i + k > src.length || o + k > rowBytes) throw Error('Invalid PSD RLE row'); out.set(src.subarray(i, i + k), o); i += k; o += k; }
      else if (n >= 129) { const k = 257 - n; if (i >= src.length || o + k > rowBytes) throw Error('Invalid PSD RLE run'); out.fill(src[i++], o, o + k); o += k; }
    }
    if (o !== rowBytes) throw Error('Truncated PSD RLE row');
    return out;
  }
  // Encode one row with PackBits (runs of 2 or more equal bytes, literals up to 128 bytes).
  function packRow(row) {
    const out = []; const n = row.length; let i = 0;
    while (i < n) {
      let run = 1; while (i + run < n && run < 128 && row[i + run] === row[i]) run++;
      if (run >= 2) { out.push(257 - run, row[i]); i += run; continue; }
      let j = i + 1;
      while (j < n && j - i < 128 && !(j + 1 < n && row[j] === row[j + 1])) j++;
      out.push(j - i - 1); for (let k = i; k < j; k++) out.push(row[k]); i = j;
    }
    return Uint8Array.from(out);
  }
  // ---- composite image data (the merged picture), compression 0 (raw) and 1 (RLE) with random row access ----
  async function indexImageData(read, size, hdr, at, depthBytes) {
    const compressed = u16(await read(at, 2), 0);
    if (![0, 1].includes(compressed)) throw Error('Unsupported PSD composite compression');
    const { width, height, channels, psb } = hdr, rowBytes = width * depthBytes;
    if (!Number.isSafeInteger(rowBytes) || rowBytes > 8 * 1024 * 1024) throw Error('PSD row is too large');
    const channelRows = []; let data = at + 2;
    if (compressed === 0) { for (let c = 0; c < channels; c++) { channelRows.push(data); data += rowBytes * height; } }
    else {
      const rl = psb ? 4 : 2, tableBytes = channels * height * rl;
      if (tableBytes > 64 * 1024 * 1024) throw Error('PSD RLE row table is too large');
      const t = await read(data, tableBytes); data += tableBytes;
      for (let c = 0; c < channels; c++) { const rows = []; for (let y = 0; y < height; y++) { const q = (c * height + y) * rl, n = psb ? u32(t, q) : u16(t, q); rows.push([data, n]); data += n; } channelRows.push(rows); }
    }
    if (data > size) throw Error('PSD composite data is truncated');
    return {
      compressed, rowBytes, channelRows,
      async row(c, y) {
        if (compressed === 0) return read(channelRows[c] + y * rowBytes, rowBytes);
        const [off, n] = channelRows[c][y];
        return unpackRow(await read(off, n), rowBytes);
      }
    };
  }
  // ---- image resources (section 2) ----
  // calls cb(id, payloadOffset, length, name) for every 8BIM resource block; read(p,n) as above. The walk stops at the first malformed block.
  async function walkResources(read, p, n, cb) {
    let at = p; const end = p + n; let count = 0;
    while (at + 12 <= end && count++ < 100000) {
      const a = await read(at, 7);
      if (u32(a, 0) !== 0x3842494d) break;
      const id = u16(a, 4), nameLen = a[6], lp = at + 6 + ((1 + nameLen + 1) & ~1);
      if (lp + 4 > end) break;
      const z = u32(await read(lp, 4), 0), payload = lp + 4;
      if (payload + z > end) break;
      await cb(id, payload, z);
      at = payload + z + (z & 1);
    }
  }
  // Fixed-point 16.16 resolution (resource 1005): {x,y} in pixels per inch, or null.
  function resolutionFrom(b) {
    if (!b || b.length < 16) return null;
    const hr = u32(b, 0) / 65536, hu = u16(b, 4), vr = u32(b, 8) / 65536, vu = u16(b, 12);
    const toDpi = (v, u) => u === 2 ? v * 2.54 : v;   // 1 = pixels per inch, 2 = per cm
    return { x: toDpi(hr, hu), y: toDpi(vr, vu) };
  }
  // ---- blend keys <-> canvas globalCompositeOperation names ----
  const KEY_TO_BLEND = {
    'norm': 'normal', 'pass': 'normal', 'mul ': 'multiply', 'scrn': 'screen', 'over': 'overlay', 'dark': 'darken', 'lite': 'lighten',
    'div ': 'color-dodge', 'idiv': 'color-burn', 'hLit': 'hard-light', 'sLit': 'soft-light', 'diff': 'difference', 'smud': 'exclusion',
    'hue ': 'hue', 'sat ': 'saturation', 'colr': 'color', 'lum ': 'luminosity'
  };
  const BLEND_TO_KEY = {}; for (const k of Object.keys(KEY_TO_BLEND)) if (k !== 'pass' && !(KEY_TO_BLEND[k] in BLEND_TO_KEY)) BLEND_TO_KEY[KEY_TO_BLEND[k]] = k;
  const KEY_NAMES = { 'diss': 'Dissolve', 'lbrn': 'Linear Burn', 'lddg': 'Linear Dodge', 'vLit': 'Vivid Light', 'lLit': 'Linear Light', 'pLit': 'Pin Light', 'hMix': 'Hard Mix', 'fsub': 'Subtract', 'fdiv': 'Divide', 'dkCl': 'Darker Color', 'lgCl': 'Lighter Color' };
  // Tagged-block keys of adjustment layers (no pixels of their own).
  const ADJUST = new Set(['brit', 'levl', 'curv', 'expA', 'vibA', 'hue ', 'hue2', 'blnc', 'blwh', 'phfl', 'mixr', 'clrL', 'nvrt', 'post', 'thrs', 'grdm', 'selc', 'SoCo', 'GdFl', 'PtFl']);
  // Keys whose length field is 8 bytes in PSB files.
  const WIDE = new Set(['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD']);

  // ---- layer records ----
  // Parses the layer info block that starts at layers.off (inside section 3). Reads through a growing window of the file;
  // channel pixel data is NOT read here. Returns {count, mergedAlpha, records, dataStart, infoEnd}.
  async function readLayerInfo(read, size, hdr, layers) {
    if (layers.len < layers.lenSize + 2) return { count: 0, mergedAlpha: false, records: [], dataStart: layers.off, infoEnd: layers.off };
    const psb = hdr.psb, base = layers.off, endAll = layers.off + layers.len;
    let win = Math.min(layers.len, 1 << 20);
    for (;;) {
      const buf = await read(base, win);
      try { return parseLayerInfo(buf, base, psb, endAll); }
      catch (e) { if (e instanceof RangeError && win < layers.len) { win = Math.min(layers.len, win * 4); continue; } throw e.name === 'RangeError' ? Error('PSD layer records are truncated') : e; }
    }
  }
  function parseLayerInfo(b, base, psb, endAll) {
    const need = (o, n) => { if (o + n > b.length) throw new RangeError('window'); };
    let o = 0;
    need(0, psb ? 10 : 6);
    const infoLen = psb ? u64(b, 0) : u32(b, 0); o += psb ? 8 : 4;
    let count = i16(b, o); o += 2;
    if (infoLen === 0) return { count: 0, mergedAlpha: false, records: [], dataStart: base + o, infoEnd: base + o };
    const mergedAlpha = count < 0; count = Math.abs(count);
    if (count > 10000000) throw Error('Invalid PSD layer count');
    const records = [];
    for (let r = 0; r < count; r++) {
      need(o, 18);
      const rec = { top: i32(b, o), left: i32(b, o + 4), bottom: i32(b, o + 8), right: i32(b, o + 12), channels: [], keys: new Set(), blocks: {} };
      const nch = u16(b, o + 16); o += 18;
      const cl = psb ? 10 : 6; need(o, nch * cl + 16);
      for (let c = 0; c < nch; c++) { rec.channels.push({ id: i16(b, o), len: psb ? u64(b, o + 2) : u32(b, o + 2) }); o += cl; }
      if (tag(b, o) !== '8BIM') throw Error('Invalid PSD layer record');
      rec.blendKey = tag(b, o + 4); rec.opacity = b[o + 8]; rec.clipping = b[o + 9]; rec.flags = b[o + 10]; o += 16;
      const extraLen = u32(b, o - 4); need(o, extraLen);
      const ex = o, exEnd = o + extraLen; let p = ex;
      // layer mask / adjustment data
      const ml = u32(b, p); p += 4;
      rec.mask = null;
      if (ml >= 18) {
        const m = { top: i32(b, p), left: i32(b, p + 4), bottom: i32(b, p + 8), right: i32(b, p + 12), defaultColor: b[p + 16], flags: b[p + 17] };
        rec.mask = m;
        if (ml >= 36) { // real (vector) mask data follows; the user mask rect above is still the pixel mask unless flags say otherwise
          m.realFlags = b[p + 18]; m.realDefault = b[p + 19];
          m.realRect = { top: i32(b, p + 20), left: i32(b, p + 24), bottom: i32(b, p + 28), right: i32(b, p + 32) };
        }
      }
      p += ml;
      const bl = u32(b, p); p += 4 + bl;               // blending ranges
      const nameLen = b[p], nameBytes = b.subarray(p + 1, p + 1 + nameLen);
      rec.name = latin1(nameBytes); p += (1 + nameLen + 3) & ~3;
      while (p + 12 <= exEnd) {
        const sig = tag(b, p), key = tag(b, p + 4); if (sig !== '8BIM' && sig !== '8B64') break;
        const wide = psb && WIDE.has(key), lenSize = wide ? 8 : 4;
        const len = wide ? u64(b, p + 8) : u32(b, p + 8), ds = p + 8 + lenSize;
        if (ds + len > exEnd) break;
        rec.keys.add(key); rec.blocks[key] = b.subarray(ds, ds + len);
        p = ds + len;
        if (len % 4 && p < exEnd && !isSig(b, p)) { const q = (p + 3) & ~3; if (q <= exEnd && isSig(b, q)) p = q; }   // writers that pad to 4
      }
      o = exEnd;
      finishRecord(rec);
      records.push(rec);
    }
    let dataStart = base + o, total = 0;
    for (const r of records) for (const c of r.channels) total += c.len;
    return { count, mergedAlpha, records, dataStart, infoEnd: base + (psb ? 8 : 4) + infoLen, dataBytes: total };
  }
  const isSig = (b, p) => p + 4 <= b.length && ((b[p] === 0x38 && b[p + 1] === 0x42 && b[p + 2] === 0x49 && b[p + 3] === 0x4d) || (b[p] === 0x38 && b[p + 1] === 0x42 && b[p + 2] === 0x36 && b[p + 3] === 0x34));
  const latin1 = (b) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; };
  const utf16be = (b, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u16(b, i * 2)); return s; };
  function finishRecord(rec) {
    const B = rec.blocks;
    if (B.luni && B.luni.length >= 4) { const n = u32(B.luni, 0); if (4 + n * 2 <= B.luni.length) rec.name = utf16be(B.luni.subarray(4), n).replace(/\0+$/, ''); }
    rec.visible = !(rec.flags & 2);
    rec.divider = 0; // 0 normal layer, 1 open folder, 2 closed folder, 3 end of a folder (bounding divider)
    if (B.lsct && B.lsct.length >= 4) { rec.divider = u32(B.lsct, 0); if (B.lsct.length >= 12 && tag(B.lsct, 4) === '8BIM') rec.groupBlendKey = tag(B.lsct, 8); }
    if (B.iOpa && B.iOpa.length >= 1) rec.fillOpacity = B.iOpa[0]; else rec.fillOpacity = 255;
    if (B.lspf && B.lspf.length >= 4) rec.protect = u32(B.lspf, 0);
    rec.isAdjustment = [...rec.keys].some(k => ADJUST.has(k));
    rec.isSmart = rec.keys.has('SoLd') || rec.keys.has('PlLd') || rec.keys.has('SoLE');
    rec.isText = rec.keys.has('TySh') || rec.keys.has('tySh');
    rec.hasEffects = rec.keys.has('lfx2') || rec.keys.has('lrFX') || rec.keys.has('lmfx');
    rec.isShape = rec.keys.has('vscg') || rec.keys.has('vmsk') || rec.keys.has('vsms');
  }
  // ---- channel data ----
  // bytes = the whole channel block as stored (2-byte compression + data). Returns 8-bit samples, width*height.
  async function decodeChannel(bytes, width, height, depth, psb) {
    if (bytes.length < 2) throw Error('PSD channel is truncated');
    const comp = u16(bytes, 0), bps = depth === 16 ? 2 : depth === 8 ? 1 : 0;
    if (!bps) throw Error('PSD bit depth ' + depth + ' is not supported');
    const rowBytes = width * bps; let plane;
    if (comp === 0) { plane = bytes.subarray(2, 2 + rowBytes * height); if (plane.length < rowBytes * height) throw Error('PSD channel is truncated'); }
    else if (comp === 1) {
      const rl = psb ? 4 : 2; let tbl = 2, data = 2 + height * rl; plane = new Uint8Array(rowBytes * height);
      if (data > bytes.length) throw Error('PSD channel is truncated');
      for (let y = 0; y < height; y++) { const n = psb ? u32(bytes, tbl + y * 4) : u16(bytes, tbl + y * 2); if (data + n > bytes.length) throw Error('PSD channel is truncated'); plane.set(unpackRow(bytes.subarray(data, data + n), rowBytes), y * rowBytes); data += n; }
    } else if (comp === 2 || comp === 3) {
      const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter();
      w.write(bytes.subarray(2)).catch(() => { }); w.close().catch(() => { });
      const chunks = []; const r = ds.readable.getReader(); let tot = 0;
      for (;;) { const { value, done } = await r.read(); if (done) break; chunks.push(value); tot += value.length; if (tot > rowBytes * height + 16) break; }
      plane = new Uint8Array(rowBytes * height); let o = 0; for (const c of chunks) { const m = Math.min(c.length, plane.length - o); plane.set(c.subarray(0, m), o); o += m; }
      if (o < plane.length) throw Error('PSD channel is truncated');
      if (comp === 3) {
        for (let y = 0; y < height; y++) {
          const s = y * rowBytes;
          if (bps === 1) for (let x = 1; x < width; x++) plane[s + x] = (plane[s + x] + plane[s + x - 1]) & 255;
          else for (let x = 1; x < width; x++) { const v = ((plane[s + x * 2] << 8 | plane[s + x * 2 + 1]) + (plane[s + x * 2 - 2] << 8 | plane[s + x * 2 - 1])) & 65535; plane[s + x * 2] = v >> 8; plane[s + x * 2 + 1] = v & 255; }
        }
      }
    } else throw Error('Unsupported PSD compression');
    if (bps === 1) return plane;
    const out = new Uint8Array(width * height);
    for (let i = 0; i < out.length; i++) out[i] = Math.round((plane[i * 2] * 256 + plane[i * 2 + 1]) / 257);
    return out;
  }
  // ---- text layer info (best effort) ----
  function textInfo(block) {
    if (!block || block.length < 60) return null;
    const find = (s) => { outer: for (let i = 0; i + s.length <= block.length; i++) { for (let k = 0; k < s.length; k++) if (block[i + k] !== s.charCodeAt(k)) continue outer; return i; } return -1; };
    const t = find('Txt TEXT'); if (t < 0) return null;
    const n = u32(block, t + 8); if (!(n >= 0 && t + 12 + n * 2 <= block.length)) return null;
    const text = utf16be(block.subarray(t + 12), n).replace(/\0+$/, '').replace(/\r\n?/g, '\n');
    const info = { text, font: 'sans-serif', size: 0, color: '#000000' };
    const e = find('EngineData'); let eng = '';
    if (e >= 0) { const L = u32(block, e + 10 + 4); if (e + 18 + L <= block.length && L < 1 << 22) eng = latin1(block.subarray(e + 18, e + 18 + L)); }
    const fs = /\/FontSize ([0-9.]+)/.exec(eng); if (fs) info.size = parseFloat(fs[1]);
    if (block.length >= 8 + 48) { const dv = new DataView(block.buffer, block.byteOffset, block.byteLength); const yy = dv.getFloat64(2 + 24 + 0 * 8 + 0, false); /* xx xy yx yy tx ty */ const m = dv.getFloat64(2 + 24, false); if (m > 0.05 && m < 50 && info.size) info.size = Math.round(info.size * m * 100) / 100; void yy; }
    const fc = /\/FillColor\s*<<\s*\/Type \d+\s*\/Values \[\s*([0-9.\- ]+)\]/.exec(eng);
    if (fc) { const v = fc[1].trim().split(/\s+/).map(Number); if (v.length >= 4) { const h = x => ('0' + Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16)).slice(-2); info.color = '#' + h(v[1]) + h(v[2]) + h(v[3]); } }
    const fn = /\/FontSet\s*\[[\s\S]*?\/Name \(((?:\\.|[^\\)])*)\)/.exec(eng);
    if (fn) { let s = fn[1].replace(/\\(.)/g, '$1'); if (s.charCodeAt(0) === 0xfe && s.charCodeAt(1) === 0xff) { let r = ''; for (let i = 2; i + 1 < s.length; i += 2) r += String.fromCharCode(s.charCodeAt(i) * 256 + s.charCodeAt(i + 1)); s = r; } if (s) info.font = s; }
    return info;
  }

  g.HMPPsdParse = { parseHeader, locate, unpackRow, packRow, indexImageData, walkResources, resolutionFrom, readLayerInfo, decodeChannel, textInfo, KEY_TO_BLEND, BLEND_TO_KEY, KEY_NAMES, u16, u32, i16, i32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.HMPPsdParse;
})(globalThis);
