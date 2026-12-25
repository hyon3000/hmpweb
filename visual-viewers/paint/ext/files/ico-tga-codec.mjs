// Paint: Windows icons (.ico, written) and TGA pictures (.tga, read and written). Pure code without DOM (page, workers, Node).
//   icoFile(entries) -> Uint8Array. entries: [{ size, png: Uint8Array }] (kept as PNG, used for 256) or [{ size, rgba }]
//     (a 32-bit BMP: BITMAPINFOHEADER, BGRA rows from the bottom, then the 1-bit AND mask of fully transparent pixels).
//   tgaParts(img, { rle, signal, onProgress }) -> Promise<Uint8Array[]> (the file in pieces, for a Blob); tgaFile() -> one
//     Uint8Array. 32-bit with alpha, 24-bit when every pixel is opaque; top-left origin; RLE packets never cross a row;
//     TGA 2.0 extension area (alpha kind) and footer.
//   readTgaInfo(input) -> { width, height, type, depth, ... } from the header and footer.
//   readTga(input, { scale, signal, onProgress }) -> { width, height, data: Uint8ClampedArray RGBA, notes }. Types 1, 2, 3
//     (colour-mapped, true-colour, gray) and 9, 10, 11 (their RLE forms); 8, 15, 16, 24 and 32 bits; colour maps of 15, 16,
//     24 and 32 bits; both origins. input: File, Blob or bytes; a file is read in windows, row by row, so a big one is never
//     read whole; scale < 1 makes a smaller copy on the way (area average).
// Format: Truevision TGA File Format Specification 2.0 (1989).
import { sourceOf } from './exr-source.mjs?v=6b7a604d'; // windowed reading of a File, Blob or bytes (shared with the EXR reader)

const friendly = (m, code = 'tga') => Object.assign(new Error(m), { friendly: true, hmpFriendly: true, code });
const abort = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
const DAMAGED = 'This TGA file is damaged or incomplete, so it cannot be opened.';
const yieldNow = () => new Promise(r => setTimeout(r, 0));

/* ---------- ICO ---------- */
export function icoFile(entries) {
  const imgs = entries.map(e => e.png ? e.png : bmpEntry(e.size, e.rgba));
  const n = entries.length, out = new Uint8Array(6 + 16 * n + imgs.reduce((s, b) => s + b.length, 0)), dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, n, true);
  let off = 6 + 16 * n;
  entries.forEach((e, i) => {
    const p = 6 + 16 * i, s = e.size >= 256 ? 0 : e.size; // 0 means 256
    out[p] = s; out[p + 1] = s; out[p + 2] = 0; out[p + 3] = 0;
    dv.setUint16(p + 4, 1, true); dv.setUint16(p + 6, 32, true); dv.setUint32(p + 8, imgs[i].length, true); dv.setUint32(p + 12, off, true);
    out.set(imgs[i], off); off += imgs[i].length;
  });
  return out;
}
// a 32-bit icon image: header, colour rows from the bottom, AND mask (1 = fully transparent)
function bmpEntry(size, rgba) {
  const xor = size * size * 4, maskRow = ((size + 31) >> 5) * 4, and = maskRow * size, out = new Uint8Array(40 + xor + and), dv = new DataView(out.buffer);
  dv.setUint32(0, 40, true); dv.setInt32(4, size, true); dv.setInt32(8, size * 2, true); dv.setUint16(12, 1, true); dv.setUint16(14, 32, true);
  dv.setUint32(16, 0, true); dv.setUint32(20, xor + and, true);
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4, row = 40 + y * size * 4, m = 40 + xor + y * maskRow;
    for (let x = 0; x < size; x++) {
      const s = src + x * 4, d = row + x * 4, a = rgba[s + 3];
      if (a) { out[d] = rgba[s + 2]; out[d + 1] = rgba[s + 1]; out[d + 2] = rgba[s]; out[d + 3] = a; }
      else out[m + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

/* ---------- TGA writing ---------- */
const SOFTWARE = 'HMP Paint';
export async function tgaParts(img, { rle = false, signal = null, onProgress = null } = {}) {
  const W = img.width, H = img.height, src = img.data;
  if (!(W >= 1 && H >= 1)) throw friendly('There is no picture to save.');
  if (W > 65535 || H > 65535) throw friendly('TGA pictures can be at most 65,535 pixels wide and high. Make the picture smaller first, or save it as PNG.');
  let alpha = false;
  for (let i = 3; i < src.length; i += 4) if (src[i] !== 255) { alpha = true; break; }
  const bpp = alpha ? 4 : 3, head = new Uint8Array(18), hv = new DataView(head.buffer);
  head[2] = rle ? 10 : 2; hv.setUint16(12, W, true); hv.setUint16(14, H, true); head[16] = bpp * 8; head[17] = (alpha ? 8 : 0) | 0x20; // top-left origin
  const parts = [head], band = Math.max(1, Math.floor((1 << 20) / (W * bpp))); // about 1 MB per part
  const buf = new Uint8Array(band * (W * bpp + Math.ceil(W / 128))); // the worst case of RLE: raw packets of 128 pixels
  let o = 0, total = 18;
  const same = (a, b) => src[a] === src[b] && src[a + 1] === src[b + 1] && src[a + 2] === src[b + 2] && (!alpha || src[a + 3] === src[b + 3]);
  const put = s => { buf[o++] = src[s + 2]; buf[o++] = src[s + 1]; buf[o++] = src[s]; if (alpha) buf[o++] = src[s + 3]; };
  for (let y = 0; y < H; y++) {
    const r = y * W * 4;
    if (!rle) {
      for (let x = 0, s = r; x < W; x++, s += 4) put(s);
    } else {
      for (let x = 0; x < W;) {
        let run = 1;
        while (x + run < W && run < 128 && same(r + x * 4, r + (x + run) * 4)) run++;
        if (run >= 2) { buf[o++] = 0x80 | (run - 1); put(r + x * 4); x += run; continue; }
        let n = 1; // raw pixels up to the next run of two or more
        while (x + n < W && n < 128 && !(x + n + 1 < W && same(r + (x + n) * 4, r + (x + n + 1) * 4))) n++;
        buf[o++] = n - 1;
        for (let k = 0; k < n; k++) put(r + (x + k) * 4);
        x += n;
      }
    }
    if ((y + 1) % band === 0 || y === H - 1) {
      parts.push(buf.slice(0, o)); total += o; o = 0;
      if (signal?.aborted) throw abort();
      onProgress?.((y + 1) / H);
      if (y < H - 1) await yieldNow();
    }
  }
  // TGA 2.0: extension area (495 bytes) and footer (26 bytes)
  const ext = new Uint8Array(495), ev = new DataView(ext.buffer);
  ev.setUint16(0, 495, true);
  for (let i = 0; i < SOFTWARE.length; i++) ext[426 + i] = SOFTWARE.charCodeAt(i);
  ext[469] = 0x20; // software version letter: none
  ext[494] = alpha ? 3 : 0; // attributes type: 3 = alpha (not premultiplied), 0 = no alpha
  const foot = new Uint8Array(26), fv = new DataView(foot.buffer);
  fv.setUint32(0, total, true);
  for (let i = 0; i < 17; i++) foot[8 + i] = 'TRUEVISION-XFILE.'.charCodeAt(i);
  parts.push(ext, foot);
  return parts;
}
export async function tgaFile(img, opts) {
  const parts = await tgaParts(img, opts), out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ---------- TGA reading ---------- */
// random access to a file: bytes, or a Blob / File read in windows

const TYPES = { 1: 'map', 2: 'rgb', 3: 'gray', 9: 'map', 10: 'rgb', 11: 'gray' };
export function tgaHeader(b) {
  if (b.length < 18) throw friendly(DAMAGED, 'damaged');
  const dv = new DataView(b.buffer, b.byteOffset, 18), type = b[2], depth = b[16], d = b[17];
  const h = { idLength: b[0], cmapType: b[1], type, rle: type >= 9, kind: TYPES[type], cmapFirst: dv.getUint16(3, true), cmapLength: dv.getUint16(5, true), cmapDepth: b[7],
    width: dv.getUint16(12, true), height: dv.getUint16(14, true), depth, alphaBits: d & 15, rightToLeft: !!(d & 0x10), topToBottom: !!(d & 0x20) };
  if (type === 32 || type === 33) throw friendly('This TGA file uses an old kind of compression that Paint cannot read. Save it again as an ordinary TGA or PNG file.', 'compression');
  if (!h.kind) throw friendly('This file is not a TGA picture that Paint can read.', 'not-tga');
  const okDepth = h.kind === 'map' ? depth === 8 || depth === 16 : h.kind === 'gray' ? depth === 8 || depth === 16 : [15, 16, 24, 32].includes(depth);
  if (!okDepth || !h.width || !h.height || (h.kind === 'map' && (h.cmapType !== 1 || ![15, 16, 24, 32].includes(h.cmapDepth) || !h.cmapLength))) throw friendly('This file is not a TGA picture that Paint can read.', 'not-tga');
  h.bpp = (depth + 7) >> 3; h.cmapBpp = h.cmapType === 1 ? (h.cmapDepth + 7) >> 3 : 0;
  h.dataStart = 18 + h.idLength + (h.cmapType === 1 ? h.cmapLength * h.cmapBpp : 0);
  return h;
}

/** Header, footer and extension area of a TGA file. */
export async function readTgaInfo(input) { return infoOf(sourceOf(input)); }
async function infoOf(src) {
  const h = tgaHeader(await src.read(0, 18));
  if (h.dataStart > src.size) throw friendly(DAMAGED, 'damaged');
  h.attributes = -1; // TGA 2.0: what the alpha bits hold (0 none, 1-2 undefined, 3 alpha, 4 premultiplied alpha)
  if (src.size >= 18 + 26) {
    const f = (await src.read(src.size - 26, 26)).slice();
    if (String.fromCharCode(...f.subarray(8, 24)) === 'TRUEVISION-XFILE') {
      const extAt = new DataView(f.buffer).getUint32(0, true);
      if (extAt >= 18 && extAt + 495 <= src.size - 26) { const e = await src.read(extAt, 495); if (e[0] | (e[1] << 8)) h.attributes = e[494]; }
    }
  }
  // which pixels carry transparency
  const bits = h.kind === 'map' ? h.cmapDepth : h.depth;
  let alpha = bits === 32 || (bits === 16 && h.kind !== 'gray' && h.alphaBits >= 1) || (h.kind === 'gray' && h.depth === 16);
  if (h.attributes === 0 || h.attributes === 1 || h.attributes === 2) alpha = false;
  h.alpha = alpha ? (h.attributes === 4 ? 'premultiplied' : 'straight') : 'none';
  return h;
}

// a pixel decoder for the header: (bytes, at, out, o) writes RGBA; colour-mapped pixels look into the map
function pixelReader(h, cmap) {
  const useAlpha = h.alpha !== 'none';
  const five = v => (v << 3) | (v >> 2);
  const rgb16 = (lo, hi, out, o, withAlpha) => { const v = lo | (hi << 8); out[o] = five((v >> 10) & 31); out[o + 1] = five((v >> 5) & 31); out[o + 2] = five(v & 31); out[o + 3] = withAlpha ? (v & 0x8000 ? 255 : 0) : 255; };
  if (h.kind === 'map') {
    const first = h.cmapFirst, n = h.cmapLength;
    if (h.depth === 8) return (b, i, out, o) => { const k = b[i] - first; if (k >= 0 && k < n) { out[o] = cmap[k * 4]; out[o + 1] = cmap[k * 4 + 1]; out[o + 2] = cmap[k * 4 + 2]; out[o + 3] = cmap[k * 4 + 3]; } else { out[o] = out[o + 1] = out[o + 2] = 0; out[o + 3] = 255; } };
    return (b, i, out, o) => { const k = (b[i] | (b[i + 1] << 8)) - first; if (k >= 0 && k < n) { out[o] = cmap[k * 4]; out[o + 1] = cmap[k * 4 + 1]; out[o + 2] = cmap[k * 4 + 2]; out[o + 3] = cmap[k * 4 + 3]; } else { out[o] = out[o + 1] = out[o + 2] = 0; out[o + 3] = 255; } };
  }
  if (h.kind === 'gray') {
    if (h.depth === 8) return (b, i, out, o) => { out[o] = out[o + 1] = out[o + 2] = b[i]; out[o + 3] = 255; };
    return (b, i, out, o) => { out[o] = out[o + 1] = out[o + 2] = b[i]; out[o + 3] = useAlpha ? b[i + 1] : 255; };
  }
  if (h.depth === 32) return (b, i, out, o) => { out[o] = b[i + 2]; out[o + 1] = b[i + 1]; out[o + 2] = b[i]; out[o + 3] = useAlpha ? b[i + 3] : 255; };
  if (h.depth === 24) return (b, i, out, o) => { out[o] = b[i + 2]; out[o + 1] = b[i + 1]; out[o + 2] = b[i]; out[o + 3] = 255; };
  return (b, i, out, o) => rgb16(b[i], b[i + 1], out, o, useAlpha && h.depth === 16);
}
function colourMap(h, bytes) {
  const n = h.cmapLength, map = new Uint8Array(n * 4), useAlpha = h.alpha !== 'none', five = v => (v << 3) | (v >> 2);
  for (let k = 0; k < n; k++) {
    const i = k * h.cmapBpp, o = k * 4;
    if (h.cmapDepth >= 24) { map[o] = bytes[i + 2]; map[o + 1] = bytes[i + 1]; map[o + 2] = bytes[i]; map[o + 3] = h.cmapDepth === 32 && useAlpha ? bytes[i + 3] : 255; }
    else { const v = bytes[i] | (bytes[i + 1] << 8); map[o] = five((v >> 10) & 31); map[o + 1] = five((v >> 5) & 31); map[o + 2] = five(v & 31); map[o + 3] = useAlpha && h.cmapDepth === 16 ? (v & 0x8000 ? 255 : 0) : 255; }
  }
  return map;
}

/** Reads a TGA picture (see the top of this file). */
export async function readTga(input, { scale = 1, signal = null, onProgress = null, windowBytes = 8 << 20 } = {}) {
  const src = sourceOf(input, windowBytes), h = await infoOf(src);
  let r = await decode(src, h, scale, signal, onProgress);
  if (h.alpha !== 'none' && !r.anyAlpha && h.attributes < 3) { // every pixel "fully transparent" and the file does not say its alpha is real: the bits hold nothing, so show the colours
    if (!r.shrink) { const d = r.data; for (let i = 3; i < d.length; i += 4) d[i] = 255; }
    else r = await decode(src, { ...h, alpha: 'none' }, scale, signal, onProgress);
  }
  return { width: r.width, height: r.height, data: r.data, notes: r.notes };
}

async function decode(src, h, scale, signal, onProgress) {
  const W = h.width, H = h.height, bpp = h.bpp;
  let cmap = null;
  if (h.kind === 'map') {
    const m = await src.read(18 + h.idLength, h.cmapLength * h.cmapBpp);
    if (m.length < h.cmapLength * h.cmapBpp) throw friendly(DAMAGED, 'damaged');
    cmap = colourMap(h, m);
  }
  const px = pixelReader(h, cmap), premul = h.alpha === 'premultiplied', useAlpha = h.alpha !== 'none';
  const k = Math.min(1, scale > 0 ? scale : 1), OW = Math.max(1, Math.round(W * k)), OH = Math.max(1, Math.round(H * k)), shrink = OW !== W || OH !== H;
  const data = new Uint8ClampedArray(OW * OH * 4), row = new Uint8Array(W * 4);
  let acc = null, xBin = null, yBin = null;
  if (shrink) {
    acc = new Float32Array(OW * OH * 4); xBin = new Int32Array(W); yBin = new Int32Array(H);
    for (let x = 0; x < W; x++) xBin[x] = Math.min(OW - 1, Math.floor(x * OW / W));
    for (let y = 0; y < H; y++) yBin[y] = Math.min(OH - 1, Math.floor(y * OH / H));
  }
  let anyAlpha = !useAlpha, pos = h.dataStart, short = false;
  // RLE state (packets may run on into the next row in older files)
  let left = 0, isRun = false;
  const runPx = new Uint8Array(4);
  const rowBytes = W * bpp, chunk = Math.max(513, Math.min(1 << 20, rowBytes * 2));
  let buf = new Uint8Array(0), bufAt = 0; // RLE: the bytes from pos on, refilled when fewer than a packet remain
  const need = async n => {
    if (buf.length - (pos - bufAt) >= n) return true;
    buf = (await src.read(pos, Math.max(n, chunk))).slice(); bufAt = pos;
    return buf.length >= n;
  };
  let lastYield = Date.now();
  for (let r = 0; r < H; r++) {
    if (!short) {
      if (!h.rle) {
        const b = await src.read(pos, rowBytes);
        if (b.length < rowBytes) { short = true; row.fill(0); } else for (let x = 0, i = 0; x < W; x++, i += bpp) px(b, i, row, x * 4);
        pos += rowBytes;
      } else {
        for (let x = 0; x < W && !short;) {
          if (!left) {
            if (!await need(1 + bpp)) { short = true; break; }
            const c = buf[pos - bufAt]; pos++;
            isRun = !!(c & 0x80); left = (c & 127) + 1;
            if (isRun) { px(buf, pos - bufAt, runPx, 0); pos += bpp; }
          }
          const n = Math.min(left, W - x);
          if (isRun) { for (let j = 0; j < n; j++) row.set(runPx, (x + j) * 4); }
          else {
            if (!await need(n * bpp)) { short = true; break; }
            for (let j = 0, i = pos - bufAt; j < n; j++, i += bpp) px(buf, i, row, (x + j) * 4);
            pos += n * bpp;
          }
          left -= n; x += n;
        }
        if (short) row.fill(0); // the rest of the picture is missing: left transparent
      }
    }
    const y = h.topToBottom ? r : H - 1 - r;
    if (!anyAlpha && !short) for (let i = 3; i < row.length; i += 4) if (row[i]) { anyAlpha = true; break; }
    if (!shrink) {
      const o = y * W * 4;
      if (h.rightToLeft) { for (let x = 0; x < W; x++) { const s = (W - 1 - x) * 4; data[o + x * 4] = row[s]; data[o + x * 4 + 1] = row[s + 1]; data[o + x * 4 + 2] = row[s + 2]; data[o + x * 4 + 3] = row[s + 3]; } }
      else data.set(row, o);
      if (premul) for (let i = o; i < o + W * 4; i += 4) { const a = data[i + 3]; if (a && a < 255) { data[i] = data[i] * 255 / a; data[i + 1] = data[i + 1] * 255 / a; data[i + 2] = data[i + 2] * 255 / a; } }
    } else {
      const base = yBin[y] * OW;
      for (let x = 0; x < W; x++) {
        const s = (h.rightToLeft ? W - 1 - x : x) * 4, a = row[s + 3], w = premul ? 255 : a, d = (base + xBin[x]) * 4;
        acc[d] += row[s] * w; acc[d + 1] += row[s + 1] * w; acc[d + 2] += row[s + 2] * w; acc[d + 3] += a;
      }
    }
    if (Date.now() - lastYield > 40) {
      if (signal?.aborted) throw abort();
      onProgress?.((r + 1) / H);
      await yieldNow(); lastYield = Date.now();
    }
  }
  if (short && pos <= h.dataStart) throw friendly(DAMAGED, 'damaged');
  if (shrink) {
    const cx = new Float64Array(OW), cy = new Float64Array(OH);
    for (let x = 0; x < W; x++) cx[xBin[x]]++;
    for (let y = 0; y < H; y++) cy[yBin[y]]++;
    for (let Y = 0, d = 0; Y < OH; Y++) for (let X = 0; X < OW; X++, d += 4) {
      const A = acc[d + 3];
      if (A > 0) { data[d] = acc[d] / A; data[d + 1] = acc[d + 1] / A; data[d + 2] = acc[d + 2] / A; data[d + 3] = A / (cx[X] * cy[Y]); }
    }
  }
  return { width: OW, height: OH, data, anyAlpha, shrink, notes: short ? ['Part of the picture was missing in the file; it is left transparent.'] : [] };
}
