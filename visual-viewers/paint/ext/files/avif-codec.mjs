// Paint's AVIF and HEIC codecs: decoding AVIF (libavif + libaom), decoding HEIC (libhevc + the HEIF reader of avif-heif.mjs),
// encoding AVIF (libavif + libaom), and turning a decoded picture into the 8-bit sRGB Paint edits. No page needed:
// avif-worker.mjs runs these in a worker, the page runs them when no worker can start, and the node tests call them directly.
//   decode(bytes) -> { width, height, data (RGBA: Uint8ClampedArray, or Uint16Array 0..65535 for deeper files), hasAlpha,
//                      icc, cicp: { primaries, transfer, matrix, fullRange }, notes }   (the file's own colours)
//   toSrgb(pic)   -> { img: { width, height, data: Uint8ClampedArray RGBA sRGB }, notes } or, for HDR (PQ / HLG) pictures,
//                    { hdr: { width, height, data: Float32Array RGBA linear light, 1.0 = diffuse white }, notes } for the
//                    HDR toning window
//   encodeAvif(rgba, width, height, options) -> Uint8Array (the .avif file)
// Errors are Errors with friendly: true, a plain message and reason: 'damaged' | 'unsupported' | 'unavailable' (the codec can't
// run here) | 'memory' | 'not-heif'.
import { loadCodec, dropCodec, canRunAvif } from './avif-wasm.mjs?v=d03abbb2';
import { sniff, parseHeif, planPicture, codedNodes, annexB, colourOf, yuvToRgba, applyTransforms, unpremultiply } from './avif-heif.mjs?v=8cef3836';
import { SRGB, colorants, inv3, buildProfile, parseIcc } from '../colour/icc.mjs?v=90be4d52';
import { abortError } from '../../paint-jobs.mjs?v=82fe5375';

export const LIMIT_PIXELS = 120e6; // bigger pictures are refused (decoded whole, they would not fit in memory)
const BIG_MEMORY = 512 * 1024 * 1024; // a codec that grew past this is let go after the job, so its memory comes back
const friendly = (m, extra) => Object.assign(new Error(m), { friendly: true, ...extra });
const TOO_BIG = 'This picture is too big to open here.';

async function codec(name, load) {
  if (name.startsWith('avif') && !canRunAvif()) throw friendly('The AVIF codec cannot run in this browser.', { reason: 'unavailable' });
  try { return await loadCodec(name, { load }); } catch (e) { throw friendly('The picture codec could not start here.', { reason: 'unavailable', detail: String(e?.message || e) }); }
}
const memoryError = e => e instanceof RangeError || /memory|grow|alloc/i.test(String(e?.message || e));

/* ---------- what is in the file ---------- */
// { kind: 'avif' | 'heic' | 'heif' | null, codec: 'av1' | 'hevc' | null, width, height (as shown: after crop and rotation),
//   plan, error (the container could not be read) }
export function probe(bytes) {
  const kind = sniff(bytes);
  if (!kind) return { kind: null, codec: null, width: 0, height: 0, plan: null };
  let plan = null;
  try { plan = planPicture(bytes, parseHeif(bytes)); } catch (e) { return { kind, codec: kind === 'avif' ? 'av1' : kind === 'heic' ? 'hevc' : null, width: 0, height: 0, plan: null, error: e }; }
  let w = plan.width, h = plan.height;
  const clap = plan.transforms.find(t => t.type === 'clap');
  if (clap && clap.wD && clap.hD) { const cw = clap.wN / clap.wD, ch = clap.hN / clap.hD; if (cw >= 1 && ch >= 1 && cw <= w && ch <= h) { w = Math.round(cw); h = Math.round(ch); } }
  const turns = plan.transforms.filter(t => t.type === 'irot').reduce((a, t) => a + t.angle, 0);
  if (turns % 2) [w, h] = [h, w];
  return { kind, codec: plan.codec || (kind === 'avif' ? 'av1' : null), width: w, height: h, plan };
}

// Any HEIF picture: AV1 ones through libavif, HEVC ones through libhevc.
export async function decode(bytes, opts = {}) {
  const p = probe(bytes);
  if (!p.kind) throw friendly('This file is not an AVIF or HEIC picture.', { reason: 'not-heif' });
  if (p.error) throw friendly('This picture file is damaged.', { reason: 'damaged', container: true, codec: p.codec, detail: p.error.message });
  if (p.width * p.height > LIMIT_PIXELS) throw friendly(TOO_BIG, { reason: 'memory', codec: p.codec });
  if (p.codec === 'hevc') return decodeHeic(bytes, { ...opts, plan: p.plan });
  if (p.codec === 'av1') return decodeAvif(bytes, opts);
  throw friendly('This picture uses a kind of compression that Paint cannot read.', { reason: 'unsupported', codec: p.codec });
}

/* ---------- AVIF ---------- */
export async function decodeAvif(bytes, { progress, load } = {}) {
  const c = await codec('avif-dec', load), x = c.x;
  let src = 0, pic = 0;
  progress?.(0.05);
  try {
    src = c.put(bytes);
    pic = x.hmp_avif_decode(src, bytes.length);
    x.hmp_free(src); src = 0;
    if (!pic) {
      const why = c.cstr(x.hmp_last_error());
      throw friendly(/out of memory/i.test(why) ? TOO_BIG : 'This AVIF picture is damaged, or uses a kind of AVIF that Paint cannot read.',
        { reason: /out of memory/i.test(why) ? 'memory' : /not implemented|unsupported/i.test(why) ? 'unsupported' : 'damaged', detail: why });
    }
    progress?.(0.85);
    const f = c.u32().slice(pic >>> 2, (pic >>> 2) + 23);
    const [width, height, depth, hasAlpha, pixels, pixelsSize, iccPtr, iccSize, flags, irot, imir, clapValid, cropX, cropY, cropW, cropH, primaries, transfer, matrix, range, frames, sourceDepth] = f;
    const raw = c.u8().slice(pixels, pixels + pixelsSize).buffer;
    const data = depth === 16 ? new Uint16Array(raw) : new Uint8ClampedArray(raw);
    const icc = iccSize ? c.u8().slice(iccPtr, iccPtr + iccSize) : null;
    x.hmp_picture_free(pic); pic = 0;
    // clean aperture, rotation, mirror (the order MIAF gives); libavif has checked the crop already
    const t = [], notes = [];
    if (flags & 2) { if (clapValid) t.push({ type: 'clap', rect: { x: cropX, y: cropY, w: cropW, h: cropH } }); else notes.push('The picture keeps its full size: its crop setting is not valid.'); }
    if (flags & 4) t.push({ type: 'irot', angle: irot });
    if (flags & 8) t.push({ type: 'imir', axis: imir });
    if (frames > 1) notes.push('This AVIF file is an animation; Paint opened its first picture.');
    const { pic: out } = applyTransforms({ width, height, data }, t);
    progress?.(1);
    return { ...out, depth: depth === 16 ? 16 : 8, sourceDepth, hasAlpha: !!hasAlpha, icc, cicp: { primaries, transfer, matrix, fullRange: !!range }, notes };
  } catch (e) {
    try { if (pic) x.hmp_picture_free(pic); if (src) x.hmp_free(src); } catch { /* the module is dropped below */ }
    dropCodec('avif-dec'); // after a failure, start clean next time
    if (e?.friendly) throw e;
    throw friendly(memoryError(e) ? TOO_BIG : 'This AVIF picture could not be opened here.', { reason: memoryError(e) ? 'memory' : 'damaged', detail: String(e?.message || e) });
  } finally {
    if (c.memoryBytes() > BIG_MEMORY) dropCodec('avif-dec');
  }
}

// Paint's AVIF options -> the encoder's settings. quality 0..100 (as GIMP's AVIF export), speed 0..10 (libaom's: lower is
// slower and a little smaller), lossless, keepAlpha (and whether the picture has transparent parts at all). Colour is kept at
// full resolution (4:4:4, libavif's own default for RGB pictures): halving it (4:2:0) blurs coloured edges and text and saves
// little (see the report of checklist item 211). chroma: '420' halves it anyway (scripts, tests).
export function encoderSettings({ quality = 80, speed = 6, lossless = false, keepAlpha = true, chroma = 'auto' } = {}, transparent = true) {
  const q = Math.max(0, Math.min(100, Math.round(Number(quality) || 0)));
  const s = Math.max(0, Math.min(10, Math.round(Number.isFinite(+speed) ? +speed : 6)));
  return { quality: lossless ? 100 : q, qualityAlpha: 100, speed: s, lossless: !!lossless, alpha: !!keepAlpha && !!transparent, yuv444: !!lossless || chroma !== '420' };
}
export function hasTransparency(rgba) { for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return true; return false; }

// rgba: Uint8Array / Uint8ClampedArray of width x height pixels (straight alpha, sRGB). Returns the AVIF file as a Uint8Array.
export async function encodeAvif(rgba, width, height, options = {}, { progress, load } = {}) {
  if (!(width >= 1 && height >= 1) || rgba.length < width * height * 4) throw friendly('There is no picture to save.', { reason: 'damaged' });
  if (width > 65536 || height > 65536) throw friendly('This picture is too big for an AVIF file.', { reason: 'memory' });
  const s = encoderSettings(options, options.transparent ?? hasTransparency(rgba));
  const c = await codec('avif-enc', load), x = c.x, ptrs = [];
  const TOO_BIG_SAVE = 'This picture is too big to save as AVIF here.';
  c.onProgress = v => progress?.(Math.min(0.99, v));
  try {
    const src = c.put(rgba.length === width * height * 4 ? rgba : rgba.subarray(0, width * height * 4)); ptrs.push(src);
    const icc = options.icc?.length ? c.put(options.icc) : 0; if (icc) ptrs.push(icc);
    const size = x.hmp_malloc(4); if (!size) throw friendly(TOO_BIG_SAVE, { reason: 'memory' }); ptrs.push(size);
    const out = x.hmp_avif_encode(src, width, height, s.quality, s.qualityAlpha, s.speed, s.lossless ? 1 : 0, s.alpha ? 1 : 0, s.yuv444 ? 1 : 0, icc, options.icc?.length || 0, size);
    if (out) ptrs.push(out);
    const n = c.u32()[size >>> 2];
    if (!out || !n) { const why = c.cstr(x.hmp_last_error()); throw friendly(/out of memory/i.test(why) ? TOO_BIG_SAVE : 'The AVIF file could not be made.', { reason: /out of memory/i.test(why) ? 'memory' : 'damaged', detail: why }); }
    const file = c.u8().slice(out, out + n);
    progress?.(1);
    return file;
  } catch (e) {
    dropCodec('avif-enc');
    if (e?.friendly) throw e;
    throw friendly(memoryError(e) ? TOO_BIG_SAVE : 'The AVIF file could not be made.', { reason: memoryError(e) ? 'memory' : 'damaged', detail: String(e?.message || e) });
  } finally {
    c.onProgress = null;
    try { for (const p of ptrs) x.hmp_free(p); } catch { /* dropped above */ }
    if (c.memoryBytes() > BIG_MEMORY) dropCodec('avif-enc');
  }
}

/* ---------- HEIC ---------- */
export async function decodeHeic(bytes, { progress, load, plan = null } = {}) {
  try { plan ||= planPicture(bytes, parseHeif(bytes)); } catch (e) { throw friendly('This HEIC photo is damaged.', { reason: 'damaged', container: true, codec: 'hevc', detail: e.message }); }
  if (plan.codec !== 'hevc') throw friendly('This picture uses a kind of compression that Paint cannot read.', { reason: 'unsupported' });
  if (plan.width * plan.height > LIMIT_PIXELS) throw friendly(TOO_BIG, { reason: 'memory', codec: 'hevc' });
  const c = await codec('hevc', load);
  const total = codedNodes(plan.node).length + (plan.alpha ? codedNodes(plan.alpha).length : 0);
  let done = 0;
  const tick = () => progress?.(0.9 * (++done) / total);
  const decoders = new Map();
  try {
    const vui = {}, notes = [];
    const colour = await renderNode(c, plan.node, decoders, tick, vui, false);
    // alpha: an auxiliary picture whose luma is the alpha
    let alpha = null;
    if (plan.alpha) {
      try {
        const avui = {}, a = await renderNode(c, plan.alpha, decoders, tick, avui, true);
        if (a.kind === 'yuv') alpha = { data: a.frame.y, stride: a.frame.yStride, bitDepth: a.frame.bitDepth, fullRange: avui.present ? !!avui.fullRange : true, width: a.frame.width, height: a.frame.height };
      } catch { notes.push('The transparency of this photo could not be read, so it is shown opaque.'); }
    }
    progress?.(0.92);
    const col = colourOf(plan.colr.nclx, vui);
    let pic;
    if (colour.kind === 'yuv') {
      if (alpha && (alpha.width !== colour.frame.width || alpha.height !== colour.frame.height)) alpha = resizePlane(alpha, colour.frame.width, colour.frame.height);
      pic = { width: colour.frame.width, height: colour.frame.height, data: yuvToRgba(colour.frame, { matrix: col.matrix, fullRange: col.fullRange, alpha }) };
    } else pic = colour.pic; // an overlay, already in RGBA
    if (plan.premultiplied && alpha) unpremultiply(pic);
    const { pic: out, skipped } = applyTransforms(pic, plan.transforms);
    if (skipped) notes.push('The photo keeps its full size: its crop setting is not valid.');
    if (plan.others > 0) notes.push('This file holds more pictures; Paint opened the main one.');
    progress?.(1);
    return { ...out, depth: out.data instanceof Uint16Array ? 16 : 8, hasAlpha: !!alpha, icc: plan.colr.icc || null, cicp: col, notes };
  } catch (e) {
    dropCodec('hevc');
    if (e?.friendly) throw e;
    throw friendly(memoryError(e) ? TOO_BIG : 'This HEIC photo could not be decoded.', { reason: memoryError(e) ? 'memory' : 'unsupported', detail: String(e?.message || e) });
  } finally {
    try { for (const h of decoders.values()) c.x.hmp_hevc_close(h); } catch { /* dropped */ }
    if (c.memoryBytes() > BIG_MEMORY) dropCodec('hevc');
  }
}
function resizePlane(a, w, h) { // nearest neighbour: an alpha picture of another size
  const out = new a.data.constructor(w * h);
  for (let y = 0; y < h; y++) { const sy = Math.min(a.height - 1, Math.floor(y * a.height / h)); for (let x = 0; x < w; x++) out[y * w + x] = a.data[sy * a.stride + Math.min(a.width - 1, Math.floor(x * a.width / w))]; }
  return { ...a, data: out, stride: w, width: w, height: h };
}

// One HEVC picture -> a frame { width, height, bitDepth, chroma, y, u, v, yStride, uvStride, uvWidth, uvHeight, chromaLoc },
// copied out of the module. One decoder per chroma format; libhevc resets between pictures.
function decodeCoded(c, node, decoders, vui) {
  const x = c.x, cfg = node.config, key = cfg.chroma;
  if (!decoders.has(key)) { const h = x.hmp_hevc_open(cfg.chroma); if (!h) throw friendly('The photo decoder could not start.', { reason: 'unavailable', detail: c.cstr(x.hmp_last_error()) }); decoders.set(key, h); }
  const stream = annexB(cfg, node.data), p = c.put(stream);
  let f = 0;
  try { f = x.hmp_hevc_decode(decoders.get(key), p, stream.length); } finally { x.hmp_free(p); }
  if (!f) { const why = c.cstr(x.hmp_last_error()); throw friendly(/memory/i.test(why) ? TOO_BIG : 'This HEIC photo could not be decoded.', { reason: /memory/i.test(why) ? 'memory' : 'unsupported', detail: why }); }
  const [width, height, bitDepth, chroma, yP, uP, vP, yStride, uvStride, uvWidth, uvHeight, vuiPresent, fullRange, primaries, transfer, matrix, locPresent, loc] = c.u32().slice(f >>> 2, (f >>> 2) + 18);
  const px = bitDepth > 8 ? 2 : 1;
  const plane = (ptr, stride, w, h) => {
    const out = px === 2 ? new Uint16Array(w * h) : new Uint8Array(w * h), mem = px === 2 ? c.u16() : c.u8(), base = px === 2 ? ptr >>> 1 : ptr;
    for (let r = 0; r < h; r++) out.set(mem.subarray(base + r * stride, base + r * stride + w), r * w);
    return out;
  };
  const frame = { width, height, bitDepth, chroma, yStride: width, uvStride: uvWidth, uvWidth, uvHeight, chromaLoc: locPresent ? loc : 0 };
  frame.y = plane(yP, yStride, width, height);
  if (chroma) { frame.u = plane(uP, uvStride, uvWidth, uvHeight); frame.v = plane(vP, uvStride, uvWidth, uvHeight); }
  if (!vui.seen) Object.assign(vui, { seen: true, present: !!vuiPresent, fullRange: !!fullRange, primaries, transfer, matrix });
  return frame;
}

// A node of the plan -> { kind: 'yuv', frame } (coded pictures and grids, put together in YUV so the tiles meet without seams)
// or { kind: 'rgba', pic } (overlays and turned identity items, made in RGBA).
async function renderNode(c, node, decoders, tick, vui, alphaOnly) {
  if (node.kind === 'coded') { const frame = decodeCoded(c, node, decoders, vui); tick(); await breathe(); return { kind: 'yuv', frame }; }
  if (node.kind === 'iden') {
    const inner = await renderNode(c, node.node, decoders, tick, vui, alphaOnly);
    if (!node.transforms.length) return inner;
    const pic = inner.kind === 'rgba' ? inner.pic : toRgbaPic(inner.frame, vui, alphaOnly);
    return { kind: 'rgba', pic: applyTransforms(pic, node.transforms).pic };
  }
  if (node.kind === 'grid') {
    let out = null;
    for (let i = 0; i < node.tiles.length; i++) {
      const t = await renderNode(c, node.tiles[i], decoders, tick, vui, alphaOnly);
      if (t.kind !== 'yuv') throw friendly('This HEIC photo uses a kind of tile Paint cannot read.', { reason: 'unsupported' });
      const f = t.frame, row = Math.floor(i / node.cols), col = i % node.cols;
      if (!out) out = blankFrame(node.width, node.height, f, alphaOnly);
      else if (f.bitDepth !== out.bitDepth || (!alphaOnly && f.chroma !== out.chroma)) throw friendly('The tiles of this HEIC photo do not match.', { reason: 'damaged' });
      paste(out, f, col * f.width, row * f.height, alphaOnly);
    }
    return { kind: 'yuv', frame: out };
  }
  if (node.kind === 'iovl') {
    const W = node.width, H = node.height, layers = [];
    for (const l of node.layers) { const r = await renderNode(c, l.node, decoders, tick, vui, alphaOnly); layers.push({ pic: r.kind === 'rgba' ? r.pic : toRgbaPic(r.frame, vui, alphaOnly), x: l.x, y: l.y }); }
    const deep = layers.some(l => l.pic.data instanceof Uint16Array), max = deep ? 65535 : 255, data = deep ? new Uint16Array(W * H * 4) : new Uint8ClampedArray(W * H * 4);
    const fill = node.fill.map(v => deep ? v : Math.round(v / 257));
    for (let i = 0; i < W * H; i++) data.set(fill, i * 4);
    for (const { pic, x, y } of layers) {
      const k = (pic.data instanceof Uint16Array) === deep ? 1 : 257; // an 8-bit layer on a deep canvas
      for (let r = Math.max(0, -y); r < pic.height && y + r < H; r++) for (let q = Math.max(0, -x); q < pic.width && x + q < W; q++) {
        const s = (r * pic.width + q) * 4, o = ((y + r) * W + x + q) * 4, a = pic.data[s + 3] * k / max;
        for (let ch = 0; ch < 3; ch++) data[o + ch] = pic.data[s + ch] * k * a + data[o + ch] * (1 - a);
        data[o + 3] = Math.max(data[o + 3], pic.data[s + 3] * k);
      }
    }
    return { kind: 'rgba', pic: { width: W, height: H, data } };
  }
  throw friendly('This HEIC photo uses a kind of picture Paint cannot read.', { reason: 'unsupported' });
}
function toRgbaPic(frame, vui, alphaOnly) {
  if (alphaOnly) { // an alpha picture that needs its own transform: its luma in every channel
    const W = frame.width, n = W * frame.height, data = new frame.y.constructor(n * 4);
    for (let i = 0; i < n; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = data[i * 4 + 3] = frame.y[Math.floor(i / W) * frame.yStride + (i % W)];
    return { width: W, height: frame.height, data };
  }
  const col = colourOf(null, vui);
  return { width: frame.width, height: frame.height, data: yuvToRgba(frame, { matrix: col.matrix, fullRange: col.fullRange }) };
}
function blankFrame(W, H, like, alphaOnly) {
  const T = like.bitDepth > 8 ? Uint16Array : Uint8Array, chroma = alphaOnly ? 0 : like.chroma;
  const cw = chroma === 3 ? W : (W + 1) >> 1, ch = chroma === 1 ? (H + 1) >> 1 : H, mid = 1 << (like.bitDepth - 1);
  const f = { width: W, height: H, bitDepth: like.bitDepth, chroma, y: new T(W * H), yStride: W, uvStride: chroma ? cw : 0, uvWidth: chroma ? cw : 0, uvHeight: chroma ? ch : 0, chromaLoc: like.chromaLoc };
  if (chroma) { f.u = new T(cw * ch).fill(mid); f.v = new T(cw * ch).fill(mid); }
  return f;
}
function paste(out, f, x0, y0, alphaOnly) {
  const w = Math.min(f.width, out.width - x0), h = Math.min(f.height, out.height - y0);
  if (w <= 0 || h <= 0) return;
  for (let r = 0; r < h; r++) out.y.set(f.y.subarray(r * f.yStride, r * f.yStride + w), (y0 + r) * out.yStride + x0);
  if (alphaOnly || !out.chroma) return;
  const sx = out.chroma === 3 ? 1 : 2, sy = out.chroma === 1 ? 2 : 1;
  const cx0 = Math.floor(x0 / sx), cy0 = Math.floor(y0 / sy), cw = Math.min(f.uvWidth, out.uvWidth - cx0), ch = Math.min(f.uvHeight, out.uvHeight - cy0);
  for (let r = 0; r < ch; r++) {
    out.u.set(f.u.subarray(r * f.uvStride, r * f.uvStride + cw), (cy0 + r) * out.uvStride + cx0);
    out.v.set(f.v.subarray(r * f.uvStride, r * f.uvStride + cw), (cy0 + r) * out.uvStride + cx0);
  }
}
const breathe = () => new Promise(r => setTimeout(r, 0)); // lets the page draw the progress bar between tiles (page fallback)

/* ---------- colours: to the 8-bit sRGB Paint edits ---------- */
// Colour primaries of ITU-T H.273 (as icc.mjs writes them) that differ from sRGB / BT.709 (1) and unspecified (2)
const D65 = [0.3127, 0.3290], ILL_C = [0.310, 0.316];
export const PRIMARIES = {
  4: { white: ILL_C, r: [0.67, 0.33], g: [0.21, 0.71], b: [0.14, 0.08] },                 // BT.470 M
  5: { white: D65, r: [0.64, 0.33], g: [0.29, 0.60], b: [0.15, 0.06] },                   // BT.601 625 lines
  6: { white: D65, r: [0.630, 0.340], g: [0.310, 0.595], b: [0.155, 0.070] },             // BT.601 525 lines
  7: { white: D65, r: [0.630, 0.340], g: [0.310, 0.595], b: [0.155, 0.070] },             // SMPTE 240M
  8: { white: ILL_C, r: [0.681, 0.319], g: [0.243, 0.692], b: [0.145, 0.049] },           // generic film
  9: { white: D65, r: [0.708, 0.292], g: [0.170, 0.797], b: [0.131, 0.046] },             // BT.2020 / BT.2100
  11: { white: [0.314, 0.351], r: [0.680, 0.320], g: [0.265, 0.690], b: [0.150, 0.060] }, // DCI-P3
  12: { white: D65, r: [0.680, 0.320], g: [0.265, 0.690], b: [0.150, 0.060] },            // Display P3
  22: { white: D65, r: [0.630, 0.340], g: [0.295, 0.605], b: [0.155, 0.077] },            // EBU Tech 3213
};
// Transfer characteristics that are plain power curves; the others (BT.709, sRGB, BT.2020 ...) are shown with the sRGB curve
const TC_GAMMA = { 4: 2.2, 5: 2.8, 8: 1, 17: 2.6 };
// A profile for colours that are given as numbers (CICP) and are not sRGB, or null when they are sRGB (or nothing is said).
export function cicpProfile(c) {
  if (!c) return null;
  const prim = PRIMARIES[c.primaries] || null, gamma = TC_GAMMA[c.transfer] || 0;
  if (!prim && !gamma) return null;
  return buildProfile({ desc: 'HEIF picture colours', primaries: prim || SRGB, gamma });
}
export const isHdr = pic => !pic.icc && (pic.cicp?.transfer === 16 || pic.cicp?.transfer === 18);

// The picture's own colours -> { img } (8-bit sRGB, with Little CMS for a profile) or { hdr } (PQ / HLG pictures).
export async function toSrgb(pic, { progress, signal } = {}) {
  const notes = [...(pic.notes || [])], { width, height } = pic, bits = pic.data instanceof Uint16Array ? 16 : 8;
  if (isHdr(pic)) return { hdr: hdrToLinear(pic), notes };
  const icc = pic.icc || cicpProfile(pic.cicp);
  let samples = pic.data, space = 'rgb';
  if (icc && /^gray/i.test(parseIcc(icc)?.space || '')) { // a gray profile: give it the gray channel (and alpha)
    space = 'gray';
    const n = width * height, g = new samples.constructor(n * 2);
    for (let i = 0; i < n; i++) { g[i * 2] = samples[i * 4]; g[i * 2 + 1] = samples[i * 4 + 3]; }
    samples = g;
  }
  const { toSrgb8 } = await import('../colour/cms.mjs?v=d1c07f41');
  const r = await toSrgb8({ samples, width, height, space, bits, alpha: true, icc, signal, progress });
  if (r.note) notes.push(r.note);
  return { img: { width, height, data: r.data }, notes };
}

// PQ (SMPTE ST 2084) and HLG (ARIB STD-B67 / BT.2100) pictures in linear light with 1.0 at diffuse white (203 cd/m², BT.2408),
// in sRGB primaries (values outside sRGB stay, negative or above 1, for the toning). HLG gets the BT.2100 OOTF of a
// 1000 cd/m² display (gamma 1.2).
export function hdrToLinear(pic) {
  const { width: W, height: H, data, cicp } = pic, n = W * H, deep = data instanceof Uint16Array, max = deep ? 65535 : 255;
  const pq = cicp.transfer === 16, src = PRIMARIES[cicp.primaries] || (cicp.primaries === 1 ? SRGB : PRIMARIES[9]);
  const S = colorants(src), M = mul3(inv3(colorants(SRGB)), S), [wr, wg, wb] = S[1];
  const lut = new Float32Array(max + 1);
  const m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875, a = 0.17883277, b = 0.28466892, c = 0.55991073;
  for (let i = 0; i <= max; i++) {
    const e = i / max;
    if (pq) { const p = Math.pow(e, 1 / m2); lut[i] = Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1) * 10000 / 203; }
    else lut[i] = e <= 0.5 ? e * e / 3 : (Math.exp((e - c) / a) + b) / 12; // HLG scene light 0..1
  }
  const out = new Float32Array(n * 4), k = 1000 / 203;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    let r = lut[data[o]], g = lut[data[o + 1]], bl = lut[data[o + 2]];
    if (!pq) { const Y = wr * r + wg * g + wb * bl, f = Y > 0 ? k * Math.pow(Y, 0.2) : 0; r *= f; g *= f; bl *= f; }
    out[o] = M[0][0] * r + M[0][1] * g + M[0][2] * bl;
    out[o + 1] = M[1][0] * r + M[1][1] * g + M[1][2] * bl;
    out[o + 2] = M[2][0] * r + M[2][1] * g + M[2][2] * bl;
    out[o + 3] = data[o + 3] / max;
  }
  return { width: W, height: H, data: out };
}
const mul3 = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));

// The whole way for Paint: file bytes -> { img } or { hdr }, with notes. progress 0..1 over both steps.
export async function decodeForPaint(bytes, { progress, signal, load } = {}) {
  const pic = await decode(bytes, { progress: v => progress?.(0.8 * v), load });
  if (signal?.aborted) throw abortError();
  return toSrgb(pic, { signal, progress: v => progress?.(0.8 + 0.2 * v) });
}
