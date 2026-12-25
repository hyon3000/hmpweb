// APNG reading and writing. HMP's PNG reader only shows the first frame of an animated PNG, so the smallest missing piece is built here:
// the chunk framing (acTL / fcTL / fdAT) and the frame compositing. The pixels themselves are always decoded / encoded by HMP's own PNG code
// (the PNG reader through paint/io/codec.mjs, and the HMPStreamPNG writer).
import { fail } from './util.mjs?v=f3f2b050';
import { decodePng, encodePng, blobBytes } from '../io/codec.mjs?v=582f2b55';

let crcReady = null;
async function crcLib() {
  if (!crcReady) crcReady = (async () => { if (!globalThis.HmpCrc32) await import(new URL('../../../hmp-crc32.js?v=8886fe34', import.meta.url).href); return globalThis.HmpCrc32; })();
  return crcReady;
}
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const put32 = (b, o, v) => { b[o] = v >>> 24; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; };
const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
export const isPngBytes = b => b.length > 8 && SIG.every((v, i) => b[i] === v);
export function pngChunks(b) {
  const out = []; let o = 8;
  while (o + 12 <= b.length) { const n = u32(b, o), type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]); if (o + 12 + n > b.length) break; out.push({ type, data: b.subarray(o + 8, o + 8 + n), raw: b.subarray(o, o + 12 + n) }); o += 12 + n; if (type === 'IEND') break; }
  return out;
}
async function makeChunk(type, data) {
  const C = await crcLib(), out = new Uint8Array(12 + data.length); put32(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); put32(out, 8 + data.length, (C.update(0xffffffff, out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}
const concat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };

// ---- read ----
// bytes -> { width, height, frames: [{ x, y, width, height, delayMs, dispose, blend, data }], loops, isAnimated }. The frame pictures are decoded by HMP's PNG reader.
export async function readApng(bytes, opts) {
  const ch = pngChunks(bytes), ihdr = ch.find(c => c.type === 'IHDR'), actl = ch.find(c => c.type === 'acTL');
  if (!ihdr) throw fail('This PNG file is damaged, so its frames could not be read.', 'bad-png');
  const W = u32(ihdr.data, 0), H = u32(ihdr.data, 4);
  if (!actl) return { width: W, height: H, frames: [], loops: 0, isAnimated: false };
  const pre = [], frames = []; let cur = null, seenIdat = false;
  for (const c of ch) {
    if (c.type === 'fcTL') {
      const d = c.data; cur = { x: u32(d, 12), y: u32(d, 16), width: u32(d, 4), height: u32(d, 8), num: (d[20] << 8) | d[21], den: (d[22] << 8) | d[23], dispose: d[24], blend: d[25], parts: [], isDefault: !seenIdat };
      frames.push(cur);
    } else if (c.type === 'IDAT') { seenIdat = true; if (cur && cur.isDefault && cur.parts) cur.parts.push(c.data); }
    else if (c.type === 'fdAT') { if (cur) cur.parts.push(c.data.subarray(4)); }
    else if (!seenIdat && c.type !== 'IHDR' && c.type !== 'acTL' && c.type !== 'IEND') pre.push(c.raw);
  }
  const out = [];
  for (const f of frames) {
    if (!f.parts.length) continue;
    const hd = new Uint8Array(ihdr.data); put32(hd, 0, f.width); put32(hd, 4, f.height);
    const png = concat([new Uint8Array(SIG), await makeChunk('IHDR', hd), ...pre, ...(await Promise.all(f.parts.map(p => makeChunk('IDAT', p)))), await makeChunk('IEND', new Uint8Array(0))]);
    const im = await decodePng(png);
    out.push({ x: f.x, y: f.y, width: f.width, height: f.height, delayMs: f.den ? Math.round(1000 * f.num / f.den) : Math.round(10 * f.num), dispose: f.dispose, blend: f.blend, data: im.data });
  }
  const loops = u32(actl.data, 4);
  return { width: W, height: H, frames: out, loops, isAnimated: out.length > 0 };
}
// Composite the frames the way a viewer does (dispose / blend operations); returns full-size RGBA pictures, one per frame.
export function composeApng(a) {
  const { width: W, height: H } = a, canvas = new Uint8ClampedArray(W * H * 4), out = []; let prev = null, snap = null;
  a.frames.forEach((f, k) => {
    if (prev) {                                                  // dispose of the previous frame
      const op = prev.dispose;
      if (op === 1) clearRect(canvas, W, H, prev); else if (op === 2 && snap) canvas.set(snap);
    }
    snap = f.dispose === 2 ? new Uint8ClampedArray(canvas) : null;
    const d = f.data;
    for (let y = 0; y < f.height; y++) {
      const Y = f.y + y; if (Y >= H) break;
      for (let x = 0; x < f.width; x++) {
        const X = f.x + x; if (X >= W) break;
        const s = (y * f.width + x) * 4, t = (Y * W + X) * 4;
        if (f.blend === 0 || d[s + 3] === 255) { canvas[t] = d[s]; canvas[t + 1] = d[s + 1]; canvas[t + 2] = d[s + 2]; canvas[t + 3] = d[s + 3]; }
        else if (d[s + 3] > 0) {
          const sa = d[s + 3] / 255, da = canvas[t + 3] / 255, oa = sa + da * (1 - sa);
          canvas[t] = (d[s] * sa + canvas[t] * da * (1 - sa)) / oa; canvas[t + 1] = (d[s + 1] * sa + canvas[t + 1] * da * (1 - sa)) / oa; canvas[t + 2] = (d[s + 2] * sa + canvas[t + 2] * da * (1 - sa)) / oa; canvas[t + 3] = oa * 255;
        }
      }
    }
    out.push(new Uint8ClampedArray(canvas)); prev = f;
  });
  return out;
}
function clearRect(c, W, H, f) { for (let y = 0; y < f.height; y++) { const Y = f.y + y; if (Y >= H) break; for (let x = 0; x < f.width; x++) { const X = f.x + x; if (X >= W) break; c.fill(0, (Y * W + X) * 4, (Y * W + X) * 4 + 4); } } }

// ---- write ----
// frames: [{ data: RGBA, delayMs }] all width x height. Every frame is stored whole (blend = source, dispose = none): simple and exact.
export async function writeApng(width, height, frames, loops = 0, opts) {
  const parts = [new Uint8Array(SIG)]; let seq = 0, ihdr = null;
  const actl = new Uint8Array(8); put32(actl, 0, frames.length); put32(actl, 4, loops);
  for (let k = 0; k < frames.length; k++) {
    if (opts && opts.signal && opts.signal.aborted) { const e = new Error('Cancelled'); e.name = 'AbortError'; throw e; }
    const blob = await encodePng(width, height, frames[k].data), ch = pngChunks(await blobBytes(blob));
    if (k === 0) { ihdr = ch.find(c => c.type === 'IHDR'); parts.push(ihdr.raw, await makeChunk('acTL', actl)); }
    const fc = new Uint8Array(26); put32(fc, 0, seq++); put32(fc, 4, width); put32(fc, 8, height); put32(fc, 12, 0); put32(fc, 16, 0);
    const ms = Math.max(0, Math.min(65535, Math.round(frames[k].delayMs))); fc[20] = ms >> 8; fc[21] = ms & 255; fc[22] = 1000 >> 8; fc[23] = 1000 & 255; fc[24] = 0; fc[25] = 0;
    parts.push(await makeChunk('fcTL', fc));
    for (const c of ch) {
      if (c.type !== 'IDAT') continue;
      if (k === 0) parts.push(c.raw);
      else { const fd = new Uint8Array(4 + c.data.length); put32(fd, 0, seq++); fd.set(c.data, 4); parts.push(await makeChunk('fdAT', fd)); }
    }
  }
  parts.push(await makeChunk('IEND', new Uint8Array(0)));
  return new Blob(parts, { type: 'image/apng' });
}
