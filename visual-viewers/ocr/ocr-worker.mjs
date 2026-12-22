// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// OCR worker: PaddleOCR PP-OCRv5 mobile detection + Korean/English recognition (Apache-2.0 models, see
// assets/ocr/README and THIRD_PARTY_NOTICES.md) on onnxruntime-web. WebGPU execution provider first, automatic
// fallback to the WASM (SIMD + threads) backend of the same models. One page at a time; nothing is kept between pages.
// Messages in : {op:'init', base, prefer:'auto'|'webgpu'|'wasm'}   {op:'page', id, bitmap, maxSide}   {op:'close'}
// Messages out: {op:'dl', loaded, total}  {op:'ready', backend, info}  {op:'result', id, w, h, lines, ms}  {op:'error', id?, message}
import { detSize, ctcDecode, dbBoxes, readingOrder } from './ocr-postprocess.mjs?v=a2fed132';

const CACHE = 'hmp-ocr-v1';
const FILES = { det: 'paddle/det.onnx', rec: 'paddle/rec-korean.onnx', dict: 'paddle/dict-korean.txt', wasm: 'ort/ort-wasm-simd-threaded.jsep.wasm' };
const SIZES = { det: 4826518, rec: 13418787, dict: 47450, wasm: 23824254 };
let ort = null, base = '', detS = null, recS = null, dict = [], backend = '', cacheDead = false;
let provider = 'wasm';

async function cachedFetch(key, onBytes) {
  const url = new URL(FILES[key], base).href;
  let cache = null;
  try { cache = cacheDead ? null : await caches.open(CACHE); } catch { cacheDead = true; }
  let res = cache ? await cache.match(url).catch(() => null) : null;
  if (res) { const b = await res.arrayBuffer(); if (b.byteLength === SIZES[key]) { onBytes(b.byteLength); return b; } await cache.delete(url).catch(() => {}); } // a damaged cached copy is fetched again
  res = await fetch(url);
  if (!res.ok) throw new Error('download ' + res.status);
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onBytes(value.length); }
  if (got !== SIZES[key]) throw new Error('download size ' + got); // a truncated file or an error page must never be cached
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  if (cache) { try { await cache.put(url, new Response(buf.buffer.slice(0), { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* quota: fine */ } }
  return buf.buffer;
}

async function makeSessions(prefer) {
  let wantGpu = prefer !== 'wasm' && typeof navigator !== 'undefined' && !!navigator.gpu;
  if (wantGpu) { try { wantGpu = !!(await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })); } catch { wantGpu = false; } }
  const attempt = async (ep) => {
    const opt = { executionProviders: [ep], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
    const d = await ort.InferenceSession.create(new Uint8Array(models.det), opt);
    let r; try { r = await ort.InferenceSession.create(new Uint8Array(models.rec), opt); } catch (e) { try { await d.release(); } catch { /* gone */ } throw e; }
    return [d, r];
  };
  if (wantGpu) {
    try { [detS, recS] = await attempt('webgpu'); provider = 'webgpu'; return; } catch (e) { console.debug('WebGPU unavailable, using WASM:', e); }
  }
  [detS, recS] = await attempt('wasm'); provider = 'wasm';
}
let models = {};

async function init({ base: b, prefer = 'auto' }) {
  base = b;
  let loaded = 0; const total = Object.values(SIZES).reduce((a, c) => a + c, 0);
  const prog = (n) => { loaded += n; postMessage({ op: 'dl', loaded, total }); };
  const wasmBin = await cachedFetch('wasm', prog);
  models.det = await cachedFetch('det', prog);
  models.rec = await cachedFetch('rec', prog);
  dict = new TextDecoder().decode(await cachedFetch('dict', prog)).split('\n');
  dict.push(' ');
  ort = await import(new URL('ort/ort.all.min.mjs', base).href);
  const env = ort.env.wasm;
  env.wasmBinary = wasmBin;
  env.wasmPaths = { mjs: new URL('ort/ort-wasm-simd-threaded.jsep.mjs', base).href };
  env.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) >> 1)) : 1;
  env.proxy = false;
  await makeSessions(prefer);
  models = {}; // the sessions own their copies now
  backend = provider + (provider === 'wasm' ? '/' + env.numThreads + 'T' : '');
  postMessage({ op: 'ready', backend, info: { crossOriginIsolated: !!self.crossOriginIsolated } });
}

// ---- image helpers -----------------------------------------------------------------------------------------------
function grayOf(bitmap) {
  const w = bitmap.width, h = bitmap.height, c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0);
  const d = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  c.width = 1; c.height = 1;
  return { g: out, w, h };
}
function resizeGray(src, sw, sh, dw, dh) { // box filter (area average), separable enough for 1-2x reductions
  const out = new Float32Array(dw * dh), fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.min(sh, Math.floor((y + 1) * fy)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.min(sw, Math.floor((x + 1) * fx)));
      let s = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) { const r = yy * sw; for (let xx = x0; xx < x1; xx++) { s += src[r + xx]; n++; } }
      out[y * dw + x] = s / n;
    }
  }
  return out;
}
function bilinear(src, sw, sh, x, y) {
  if (x < 0) x = 0; else if (x > sw - 1) x = sw - 1;
  if (y < 0) y = 0; else if (y > sh - 1) y = sh - 1;
  const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
  const a = src[y0 * sw + x0], b = src[y0 * sw + x1], c = src[y1 * sw + x0], d = src[y1 * sw + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
/** Straighten one text line into a 48 px tall strip (values 0..255). Supersamples when the line is much taller than 48. */
function cropLine(img, box) {
  const H = 48, ratio = box.w / box.h;
  const W = Math.max(16, Math.min(3200, Math.ceil(H * ratio)));
  const out = new Float32Array(W * H);
  const r = (box.a || 0) * Math.PI / 180, co = Math.cos(r), si = Math.sin(r);
  const kx = box.w / W, ky = box.h / H, ss = Math.max(1, Math.min(3, Math.round(Math.max(kx, ky))));
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    let s = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const lu = (u + (i + .5) / ss - W / 2) * kx, lv = (v + (j + .5) / ss - H / 2) * ky;
      s += bilinear(img.g, img.w, img.h, box.cx + lu * co - lv * si, box.cy + lu * si + lv * co);
    }
    out[v * W + u] = s / (ss * ss);
  }
  return { W, data: out };
}

// ---- pipeline -------------------------------------------------------------------------------------------------------
async function runPage({ id, bitmap, maxSide = 1280, minConf = 0.45 }) {
  const t0 = performance.now();
  const img = grayOf(bitmap);
  const pw = img.w, ph = img.h;
  bitmap.close?.();
  const { dw, dh } = detSize(pw, ph, maxSide);
  const small = resizeGray(img.g, pw, ph, dw, dh);
  const x = new Float32Array(3 * dw * dh), plane = dw * dh;
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0; i < plane; i++) { const v = small[i] / 255; x[i] = (v - mean[0]) / std[0]; x[plane + i] = (v - mean[1]) / std[1]; x[2 * plane + i] = (v - mean[2]) / std[2]; }
  const dOut = await detS.run({ [detS.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, dh, dw]) });
  const prob = dOut[detS.outputNames[0]];
  const probData = await prob.getData();
  const ow = prob.dims[3], oh = prob.dims[2];
  const t1 = performance.now();
  const sx = pw / ow, sy = ph / oh;
  const boxes = dbBoxes(probData, ow, oh).map((b) => ({ cx: b.cx * sx, cy: b.cy * sy, w: b.w * sx, h: b.h * sy, a: b.a, s: b.s }));
  prob.dispose?.();
  // recognise: crops sorted by width, batches padded to the widest crop of the batch (bucketed to 32 for stable shapes)
  const crops = boxes.map((b, i) => ({ i, b, ...cropLine(img, b) })).sort((p, q) => p.W - q.W);
  const res = new Array(boxes.length);
  for (let s = 0; s < crops.length; s += 8) {
    const batch = crops.slice(s, s + 8), Wm = Math.ceil(batch[batch.length - 1].W / 32) * 32;
    const t = new Float32Array(batch.length * 3 * 48 * Wm); // zeros = mid grey after (x/255-.5)/.5, the pad value Paddle uses
    batch.forEach((c, k) => {
      for (let ch = 0; ch < 3; ch++) { const o = (k * 3 + ch) * 48 * Wm; for (let yy = 0; yy < 48; yy++) for (let xx = 0; xx < c.W; xx++) t[o + yy * Wm + xx] = c.data[yy * c.W + xx] / 127.5 - 1; }
    });
    const out = await recS.run({ [recS.inputNames[0]]: new ort.Tensor('float32', t, [batch.length, 3, 48, Wm]) });
    const o = out[recS.outputNames[0]], [B, T, C] = o.dims, d = await o.getData();
    batch.forEach((c, k) => {
      const Tuse = Math.min(T, Math.ceil(c.W / Wm * T) + 1);
      res[c.i] = ctcDecode(d, Tuse, C, dict, k * T * C);
    });
    o.dispose?.();
  }
  const lines = [];
  boxes.forEach((b, i) => { const r = res[i]; if (r && r.text.trim() && r.conf >= minConf) lines.push({ t: r.text, cx: b.cx, cy: b.cy, w: b.w, h: b.h, a: b.a, c: r.conf }); });
  const ordered = readingOrder(lines, pw, ph);
  postMessage({ op: 'result', id, w: pw, h: ph, lines: ordered, ms: { det: Math.round(t1 - t0), rec: Math.round(performance.now() - t1), boxes: boxes.length } });
}

let chain = Promise.resolve();
self.onmessage = (e) => {
  const m = e.data;
  chain = chain.then(async () => {
    try {
      if (m.op === 'init') await init(m);
      else if (m.op === 'page') {
        try { await runPage(m); }
        catch (err) { // a WebGPU op or device problem: rebuild the same models on WASM once and retry (the bitmap is closed, so ask for a resend)
          if (provider === 'webgpu') { models = {}; throw Object.assign(new Error('gpu'), { gpu: true, cause: err }); }
          throw err;
        }
      } else if (m.op === 'close') { await detS?.release?.(); await recS?.release?.(); self.close(); }
    } catch (err) { postMessage({ op: 'error', id: m.id, gpu: !!err.gpu, message: String(err?.cause?.message || err?.message || err) }); }
  });
};
