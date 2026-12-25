// Animation <-> layers. framesToLayers opens an animated GIF / APNG / animated WebP with HMP's own decoders (raster-gif.js, raster-webp-anim.js,
// raster-png-bmp.js through paint/io/codec.mjs); layersToAnimation writes layers as the frames of a GIF or APNG.
import { check, makeLayer, fail, progress } from './util.mjs?v=f3f2b050';
import { readApng, composeApng, writeApng, isPngBytes } from './apng.mjs?v=ba8efa12';
import { writeGif } from './gif-writer.mjs?v=875de81f';
import { decodePng, blobBytes } from '../io/codec.mjs?v=582f2b55';

const MAX_BYTES = 1.0 * 1024 * 1024 * 1024;
const classic = async (rel, test) => { if (test()) return; await import(new URL(rel, import.meta.url).href); };
const toBlob = async (src) => src instanceof Blob ? src : src instanceof ArrayBuffer ? new Blob([src]) : ArrayBuffer.isView(src) ? new Blob([src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)]) : null;
const kindOf = (b, ext) => {
  const s = String.fromCharCode(...b.subarray(0, 6)), webp = b.length > 12 && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP';
  if (s === 'GIF87a' || s === 'GIF89a') return 'gif'; if (isPngBytes(b)) return 'png'; if (webp) return 'webp';
  const e = String(ext || '').toLowerCase().replace(/^\./, ''); return e === 'apng' ? 'png' : e;
};
async function readStrips(info, W, H, opts) {                // a full-size picture from a viewer object, in strips (it renders at most 1 MP at a time)
  const out = new Uint8ClampedArray(W * H * 4), rows = Math.max(1, Math.floor(1048576 / W));
  for (let y = 0; y < H; y += rows) { check(opts); const r = Math.min(rows, H - y), px = await info.render({ x: 0, y, w: W, h: r, cols: W, rows: r }); out.set(px, y * W * 4); }
  return out;
}
const overBudget = (n, W, H) => (n + 1) * W * H * 4 > MAX_BYTES;

export async function framesToLayers(fileOrBytes, ext, opts = {}) {
  const blob = await toBlob(fileOrBytes);
  if (!blob) throw fail('This file could not be read as an animated picture.', 'bad-input');
  const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer()), kind = kindOf(head, ext), notes = [];
  const layers = [], delays = []; let decoder = '', loop = 0;
  const add = (data, W, H, ms) => { layers.push(makeLayer(`Frame ${layers.length + 1} (${ms} ms)`, 0, 0, W, H, data)); delays.push(ms); };
  if (kind === 'gif') {
    await classic('../../raster-gif.js?v=59ac2b8a', () => globalThis.HMPGif);
    decoder = 'HMPGif (raster-gif.js)';
    const info = await globalThis.HMPGif.open(blob, opts.signal);
    try {
      const W = info.width, H = info.height;
      if (info.canAnimate) await info.indexTo(1e9);
      const count = info.canAnimate ? Math.max(1, info.frameCount) : 1;
      if (!info.canAnimate) notes.push('This GIF is too big to take apart frame by frame here, so only its first picture was opened.');
      for (let k = 0; k < count; k++) {
        check(opts); progress(opts, k / count);
        if (overBudget(layers.length, W, H)) { notes.push(`There were more frames than fit in memory, so the first ${layers.length} were opened.`); break; }
        if (k > 0) await info.seekTo(k);
        add(await readStrips(info, W, H, opts), W, H, Math.round(info.delayMs()));
      }
    } finally { await info.close?.(); }
  } else if (kind === 'webp') {
    await classic('../../raster-webp-anim.js?v=c52ff48f', () => globalThis.HMPWebpAnim);
    decoder = 'HMPWebpAnim (raster-webp-anim.js)';
    let info = null; try { info = await globalThis.HMPWebpAnim.open(blob, opts.signal); } catch { info = null; }
    if (info) {
      try {
        const W = info.width, H = info.height; await info.indexTo(1e9);
        const count = Math.max(1, info.frameCount); loop = info.loopCount || 0;
        if (info.stats && info.stats().scale > 1) notes.push('This animated WebP is very large, so its frames were opened at a reduced size.');
        const cw = info.stats ? info.stats().workWidth || W : W, ch = info.stats ? info.stats().workHeight || H : H;
        for (let k = 0; k < count; k++) {
          check(opts); progress(opts, k / count);
          if (overBudget(layers.length, cw, ch)) { notes.push(`There were more frames than fit in memory, so the first ${layers.length} were opened.`); break; }
          if (k > 0) await info.seekTo(k); else await info.seekTo(0);
          const px = await readStrips(info, W, H, opts); add(px, W, H, Math.round(info.holdMs()));
        }
      } finally { await info.close?.(); }
    } else {                                                       // not animated (or not readable by the player): a single picture through the browser
      if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') throw fail('This WebP picture could not be opened here because this browser cannot read WebP files.', 'no-webp');
      const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none' }), cv = new OffscreenCanvas(bmp.width, bmp.height), cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(bmp, 0, 0); const id = cx.getImageData(0, 0, bmp.width, bmp.height); bmp.close?.();
      add(id.data, id.width, id.height, 100); decoder = 'the browser (this WebP is not animated)'; notes.push('This WebP is not animated, so it was opened as one layer.');
    }
  } else if (kind === 'png') {
    decoder = 'HMP PNG reader (paint/io/codec.mjs) with the APNG frame chunks read in paint/layers/apng.mjs';
    const bytes = await blobBytes(blob), a = await readApng(bytes, opts);
    if (!a.isAnimated) {
      const im = await decodePng(bytes); add(im.data, im.width, im.height, 100); notes.push('This PNG is not animated, so it was opened as one layer.');
    } else {
      loop = a.loops;
      if (overBudget(a.frames.length, a.width, a.height)) notes.push('This animation is very large; opening it may use a lot of memory.');
      const full = composeApng(a);
      full.forEach((d, k) => add(d, a.width, a.height, a.frames[k].delayMs));
    }
  } else throw fail('This is not an animated GIF, PNG or WebP picture, so it cannot be split into frames.', 'not-animated');
  if (layers.length === 1 && !notes.length) notes.push('This picture has only one frame.');
  progress(opts, 1);
  return { layers, delays, notes, decoder, loop, width: layers[0].width, height: layers[0].height };
}

// Put each layer on a canvas the size of all of them together (or o.width x o.height); one full picture per visible layer.
function renderFrames(layers, o) {
  const vis = layers.filter(l => l && l.visible !== false);
  if (!vis.length) throw fail('There are no visible layers to turn into an animation.', 'no-layers');
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of vis) { x0 = Math.min(x0, l.x || 0); y0 = Math.min(y0, l.y || 0); x1 = Math.max(x1, (l.x || 0) + l.width); y1 = Math.max(y1, (l.y || 0) + l.height); }
  const ox = o.width ? 0 : x0, oy = o.height ? 0 : y0, W = Math.round(o.width || x1 - x0), H = Math.round(o.height || y1 - y0);
  if (!(W > 0 && H > 0)) throw fail('The animation would be empty.', 'no-layers');
  return { W, H, frames: vis.map(l => {
    const data = new Uint8ClampedArray(W * H * 4), op = l.opacity ?? 1, lx = (l.x || 0) - ox, ly = (l.y || 0) - oy;
    for (let y = 0; y < l.height; y++) { const Y = y + ly; if (Y < 0 || Y >= H) continue; for (let x = 0; x < l.width; x++) { const X = x + lx; if (X < 0 || X >= W) continue; const s = (y * l.width + x) * 4, t = (Y * W + X) * 4; data[t] = l.data[s]; data[t + 1] = l.data[s + 1]; data[t + 2] = l.data[s + 2]; data[t + 3] = l.data[s + 3] * op; } }
    return data;
  }) };
}
export async function layersToAnimation(layers, o = {}, opts = o) {
  const format = String(o.format || 'gif').toLowerCase();
  if (format !== 'gif' && format !== 'apng') throw fail('Animations can be saved as GIF or APNG.', 'bad-format');
  const { W, H, frames } = renderFrames(layers, o), vis = layers.filter(l => l && l.visible !== false);
  const delay = k => { const d = Array.isArray(o.delays) ? o.delays[k] : o.delays; const v = Number(d); return Number.isFinite(v) && v > 0 ? v : 100; };
  const fr = frames.map((data, k) => ({ data, delayMs: delay(vis.length ? k : 0) }));
  const loops = o.loop === undefined ? 0 : Math.max(0, o.loop | 0);
  return format === 'gif' ? writeGif(W, H, fr, { loops, dither: o.dither !== false }, opts) : writeApng(W, H, fr, loops, opts);
}
