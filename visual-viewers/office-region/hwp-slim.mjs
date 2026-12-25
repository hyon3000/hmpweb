// Page view of a BIG binary HWP, whatever its size. The rHWP engine parses a whole file in memory and puts every picture it draws into the page SVG as base64, so a file with hundreds of
// megabytes of pictures can neither be loaded nor drawn by it. Instead:
//   slimHwp(file)         -> a small .hwp with the same text and layout (DocInfo, BodyText, ...) where every BinData picture is a tiny marker PNG that names the real picture stream;
//   restorePictures(svg)  -> the page SVG rHWP drew from it, with each marker replaced by the real picture (read from the original file when this page is shown, shrunk to the size it is drawn at).
// The original file is never copied and nothing is written back: pictures are read on demand with the bounded CFB reader (cfb-range.mjs), one at a time.
import {openCfb} from './cfb-range.mjs?v=580cb335';
import {writeCfb} from '../password/cfb-write.mjs?v=2c524455';
import {crc32} from './zip-build.mjs?v=36bc7e2a';
import {deflate, inflate, inflateRaw} from './flate.mjs?v=7806cbf2';
import {imageSize} from '../rebuild/common/bytes.mjs?v=2922f7f6';
const te = new TextEncoder(), td = new TextDecoder();
const MARK = 'hmpbin';

const be32 = n => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
function chunk(type, data) {
  const t = te.encode(type), body = new Uint8Array(4 + data.length); body.set(t); body.set(data, 4);
  return [be32(data.length), body, be32(crc32(body) >>> 0)];
}
let idat = null;
// 1x1 transparent PNG whose tEXt chunk holds the name of the picture stream it stands for
export async function markerPng(name, dims = [1, 1]) {
  idat ||= (await deflate(Uint8Array.of(0, 0, 0, 0, 0))) || Uint8Array.of(0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x05, 0x00, 0x01);
  const ihdr = new Uint8Array(13); ihdr.set(be32(dims[0]), 0); ihdr.set(be32(dims[1]), 4); ihdr.set([8, 6, 0, 0, 0], 8);   // the real pixel size: rHWP works out cropping from it
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), ...chunk('IHDR', ihdr), ...chunk('tEXt', te.encode(MARK + '\0' + name)), ...chunk('IDAT', idat), ...chunk('IEND', new Uint8Array(0))];
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
// the stream name a marker PNG stands for (null for a real picture)
export function markerName(u8) {
  if (u8.length < 60 || u8.length > 400 || u8[1] !== 80) return null;
  let s = ''; for (let i = 33; i < u8.length; i++) s += String.fromCharCode(u8[i]);   // one char per byte (latin1) so offsets stay exact
  const i = s.indexOf('tEXt' + MARK + '\0'), k = s.indexOf('IDAT', i);
  const start = i + 4 + MARK.length + 1, end = k - 8;   // the name ends before the tEXt CRC (4) and the IDAT length (4)
  return i >= 0 && k > 0 && end > start ? td.decode(Uint8Array.from(s.slice(start, end), c => c.charCodeAt(0))) : null;
}

const SIG = u => (u[0] === 0x89 && u[1] === 0x50) || (u[0] === 0xff && u[1] === 0xd8) || (u[0] === 0x47 && u[1] === 0x49) || (u[0] === 0x42 && u[1] === 0x4d) || (u[0] === 0x52 && u[1] === 0x49);
// pixel size of a BinData picture from the first bytes of its stream (raw-deflated streams: only the first part is inflated); null when unknown
async function pictureSize(cfb, e) {
  const st = cfb.stream(e);
  for (const want of [8192, 65536, 262144]) {   // most pictures give their size in the first few KB; read more only when they do not
    const n = Math.min(st.size, want), parts = [];
    for (let p = 0; p < n; p += 65536) parts.push(await st.read(p, Math.min(65536, n - p)));
    let u = new Uint8Array(await new Blob(parts).arrayBuffer());
    if (!SIG(u)) { try { u = await inflate(u, {raw: true, partial: true, max: 1 << 20}); } catch { return null; } }
    const z = imageSize(u); if (z || n >= st.size) return z;
  }
  return null;
}
const CAP = 64 * 1024 * 1024;   // text streams copied into the slim file
/** -> {blob, size, pictures} ; throws when the file cannot be slimmed (not a plain HWP 5, or the text alone is too big for the engine) */
export async function slimHwp(file, {signal, max = CAP} = {}) {
  const cfb = await openCfb(file, signal), streams = []; let total = 0, pictures = 0;
  const readAll = async e => { const parts = []; for await (const b of cfb.bytes(e)) parts.push(b.slice()); return new Blob(parts); };
  const walk = async (parent, prefix) => {
    for await (const e of cfb.children(parent)) {
      signal?.throwIfAborted(); const path = prefix + e.name;
      if (e.type === 1) { await walk(e, path + '/'); continue; }
      if (e.type !== 2) continue;
      if (prefix === 'BinData/') { streams.push({name: path, data: await markerPng(e.name, (await pictureSize(cfb, e).catch(() => null)) || [1, 1])}); pictures++; continue; }
      if (/^(PrvImage|PrvText)$/.test(e.name) || e.size > max) continue;   // not needed to draw pages
      total += e.size; if (total > max) throw Object.assign(new Error('The text part of this HWP is too big for the page view.'), {code: 'too-big'});
      streams.push({name: path, data: await readAll(e)});
    }
  };
  await walk(cfb.root, '');
  if (!streams.some(s => s.name === 'FileHeader') || !streams.some(s => s.name === 'DocInfo')) throw new Error('Not an HWP 5 file');
  const blob = await writeCfb(streams);
  return {blob, size: blob.size, pictures};
}

// ---- restoring the pictures in a page SVG
const RE = /href="data:image\/png;base64,([A-Za-z0-9+/=]{40,400})"/g;
const fromB64 = s => { try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); } catch { return null; } };
const MIME = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp'};
const toDataUrl = async blob => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + btoa(s); };
const FULL = 400 * 1024;   // a picture this small goes in as it is
/**
 * restorer(file, {packed}) -> {restore(svg) -> svg, close()}. packed: the FileHeader compression flag (BinData streams are raw-deflated then).
 * Each picture is shrunk to at most `scale` times the size it is drawn at (the SVG says how big that is), so a page with huge pictures stays light.
 */
export async function pictureRestorer(file, {signal, scale = 2} = {}) {
  const cfb = await openCfb(file, signal), binDir = await cfb.lookup(cfb.root, 'BinData');
  const fh = await cfb.lookup(cfb.root, 'FileHeader'); let packed = false;
  if (fh) { const b = []; for await (const c of cfb.bytes(fh)) b.push(c.slice()); const u = new Uint8Array(await new Blob(b).arrayBuffer()); packed = !!(u[36] & 1); }
  const cache = new Map();   // "name@px" -> data url (small LRU)
  async function real(name) {
    const e = binDir && await cfb.lookup(binDir, name); if (!e || e.type !== 2) return null;
    const parts = []; for await (const c of cfb.bytes(e)) parts.push(c.slice());
    let u = new Uint8Array(await new Blob(parts).arrayBuffer());
    // BinData streams are stored raw-deflated when the BIN_DATA record says so; real pictures never start with these signatures, so look at the bytes
    if (!SIG(u)) { try { u = await inflateRaw(u, 2 * 1024 ** 3); } catch { /* as is */ } }
    void packed;
    return u;
  }
  async function urlFor(name, px) {
    const key = name + '@' + px; if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    const u = await real(name); if (!u) return null;
    const ext = name.split('.').pop().toLowerCase(), type = MIME[ext] || 'image/png'; let url;
    if (u.length <= FULL) url = await toDataUrl(new Blob([u], {type}));
    else {
      try {
        const bmp = await createImageBitmap(new Blob([u], {type})), k = Math.min(1, px / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
        const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), {width: w, height: h});
        cv.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close?.();
        const jpeg = type === 'image/jpeg', out = cv.convertToBlob ? await cv.convertToBlob(jpeg ? {type: 'image/jpeg', quality: 0.9} : {type: 'image/png'}) : await new Promise(r => cv.toBlob(r, jpeg ? 'image/jpeg' : 'image/png', 0.9));
        url = await toDataUrl(out);
      } catch { url = await toDataUrl(new Blob([u], {type})); }   // cannot decode here: hand the picture over whole
    }
    cache.set(key, url); if (cache.size > 64) cache.delete(cache.keys().next().value);
    return url;
  }
  return {
    async restore(svg) {
      const found = new Map();   // marker b64 -> {name, px}
      for (const m of svg.matchAll(/<image\b[^>]*?href="data:image\/png;base64,([A-Za-z0-9+/=]{40,400})"[^>]*>/g)) {
        const tag = m[0], b = fromB64(m[1]); const name = b && markerName(b); if (!name) continue;
        const w = +(/\bwidth="([\d.]+)"/.exec(tag)?.[1] || 0), h = +(/\bheight="([\d.]+)"/.exec(tag)?.[1] || 0);
        const px = Math.min(4096, Math.max(64, Math.ceil(Math.max(w, h) * scale)));
        const old = found.get(m[1]); found.set(m[1], {name, px: Math.max(px, old?.px || 0)});
      }
      if (!found.size) return svg;
      const swap = new Map();
      for (const [b64, {name, px}] of found) { signal?.throwIfAborted(); const url = await urlFor(name, px); if (url) swap.set(b64, url); }
      return svg.replace(RE, (all, b64) => swap.has(b64) ? `href="${swap.get(b64)}"` : all);
    },
    close() { cache.clear(); },
  };
}
