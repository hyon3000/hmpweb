// APNG reading and writing. HMP's PNG reader only shows the first frame of an animated PNG, so the smallest missing piece is built here:
// the chunk framing (acTL / fcTL / fdAT) and the frame compositing. The pixels themselves are always decoded / encoded by HMP's own PNG code
// (the PNG reader through paint/io/codec.mjs, and the HMPStreamPNG writer).
import { fail } from './util.mjs?v=f3f2b050';
import { decodePng, encodePng, blobBytes } from '../io/codec.mjs?v=582f2b55';

// The pure parts (chunk walk, fcTL, standalone frame, compositor) are the viewer's own: visual-viewers/apng-core.js (globalThis.HmpApng).
// Plain side-effect imports of the two classic scripts, as ext/files/png-codec.mjs does for the CRC: a top-level `await import()`
// here left Paint's worker (paint-worker.mjs loads this file through layers/index.mjs) hanging, so separate / select subject never ended.
import '../../../hmp-crc32.js?v=8886fe34';
import '../../apng-core.js?v=e8d308bf';
const A = globalThis.HmpApng, { u32, put32, pngChunks, concat, SIG } = A;
export const isPngBytes = A.isPngBytes;
export { pngChunks };
const makeChunk = async (type, data) => A.makeChunk(type, data);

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
      const t = A.parseFctl(c.data); cur = { x: t.x, y: t.y, width: t.w, height: t.h, num: t.num, den: t.den, dispose: t.dispose, blend: t.blend, parts: [], isDefault: !seenIdat };
      frames.push(cur);
    } else if (c.type === 'IDAT') { seenIdat = true; if (cur && cur.isDefault && cur.parts) cur.parts.push(c.data); }
    else if (c.type === 'fdAT') { if (cur) cur.parts.push(c.data.subarray(4)); }
    else if (!seenIdat && A.SHARED.has(c.type)) pre.push(c.raw);
  }
  const out = [];
  for (const f of frames) {
    if (!f.parts.length) continue;
    const png = concat(A.framePieces(ihdr.data, f.width, f.height, pre, f.parts));
    const im = await decodePng(png);
    out.push({ x: f.x, y: f.y, width: f.width, height: f.height, delayMs: f.den ? Math.round(1000 * f.num / f.den) : Math.round(10 * f.num), dispose: f.dispose, blend: f.blend, data: im.data });
  }
  const loops = u32(actl.data, 4);
  return { width: W, height: H, frames: out, loops, isAnimated: out.length > 0 };
}
// Composite the frames the way a viewer does (dispose / blend operations); returns full-size RGBA pictures, one per frame.
export function composeApng(a) {
  const comp = A.compositor(a.width, a.height);
  return a.frames.map(f => { comp.apply({ x: f.x, y: f.y, w: f.width, h: f.height, dispose: f.dispose, blend: f.blend }, f.data); return new Uint8ClampedArray(comp.canvas); });
}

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
