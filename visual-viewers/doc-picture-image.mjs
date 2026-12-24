// Turns any picture the app can show into PNG or JPEG bytes for the picture placing UI (doc-picture.mjs).
//  - PNG and JPEG are kept byte for byte (only checked, and made smaller when the longest side is over the limit);
//  - everything else (GIF, WebP, AVIF, BMP, TIFF, PSD, SVG, HEIC where the browser can read it...) becomes a PNG.
// Decoders: the browser's own first, then the app's raster module (hmp-convert-img.js: TIFF, PSD, BMP, big PNG), so nothing new is
// written here. A picture is held in memory as one canvas at most MAX_SIDE pixels on its longest side.
export const MAX_SIDE = 4096;
export const MAX_BYTES = 40 * 1024 * 1024; // one picture file; larger files are refused with a friendly note
import { isImageFile } from './doc-picture-keys.mjs?v=a9f103c9';
import { imageInfo } from './rebuild/common/bytes.mjs?v=2922f7f6'; // the shared PNG / JPEG header reader
export { isImageFile };

const friendly = m => Object.assign(new Error(m), { friendly: true });
const NOT_READABLE = "This picture can't be read here. Try a PNG or JPEG copy of it.";

async function viaBrowser(blob) {
  try { const bmp = await createImageBitmap(blob); return { src: bmp, w: bmp.width, h: bmp.height, free: () => bmp.close?.() }; } catch { /* next */ }
  const url = URL.createObjectURL(blob);
  try { // SVG and a few others only load through an <img>
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('img')); i.src = url; });
    const w = img.naturalWidth || 300, h = img.naturalHeight || 150;
    return { src: img, w, h, free: () => {} };
  } catch { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}
// The app's own raster readers (TIFF, PSD, BMP...): rows are copied band by band onto a canvas that is already reduced.
async function viaRaster(file, W0) {
  const C = globalThis.HMPConvertImg; if (!C?.openSource) return null;
  let src; try { src = await C.openSource(file); } catch { return null; }
  const page = await src.open(0).catch(() => null); if (!page) return null;
  try {
    const W = page.width, H = page.height, k = Math.min(1, W0 / Math.max(W, H)), cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k));
    const out = document.createElement('canvas'); out.width = cw; out.height = ch; const o = out.getContext('2d');
    const band = Math.max(1, Math.min(H, Math.floor(8e6 / (W * 4)))), tmp = document.createElement('canvas'), t = tmp.getContext('2d');
    const dst = new Uint8ClampedArray(W * band * 4);
    for (let y0 = 0; y0 < H; y0 += band) {
      const n = Math.min(band, H - y0); await page.rows(y0, n, dst);
      tmp.width = W; tmp.height = n; t.putImageData(new ImageData(dst.subarray(0, W * n * 4), W, n), 0, 0);
      o.drawImage(tmp, 0, 0, W, n, 0, y0 * k, cw, Math.max(1, Math.ceil(n * k) + 1));
    }
    return { canvas: out, w: W, h: H };
  } finally { try { page.close?.(); } catch {} }
}
const toBlob = (cv, type, q) => new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('encode'))), type, q));
// file: File | Blob. Returns { image: {bytes, mime, pxWidth, pxHeight, name}, note } or throws an Error with .friendly = true.
export async function prepareImage(file, name = file?.name || 'picture') {
  if (!file || !file.size) throw friendly(NOT_READABLE);
  if (file.size > MAX_BYTES) throw friendly('This picture file is very large. Please use a smaller copy of it (under 40 MB).');
  const raw = new Uint8Array(await file.arrayBuffer()), info = imageInfo(raw), kind = info && (info.mime === 'image/png' || info.mime === 'image/jpeg') ? info.mime : '';
  if (kind) {
    const sz = { w: info.w, h: info.h };
    if (sz.w > 0 && sz.h > 0 && Math.max(sz.w, sz.h) <= MAX_SIDE) { // keep the bytes exactly as they are, after checking that the browser can read them
      const ok = await viaBrowser(new Blob([raw], { type: kind })); if (ok) { ok.free(); return { image: { bytes: raw, mime: kind, pxWidth: sz.w, pxHeight: sz.h, name }, note: '' }; }
    }
  }
  // Everything else (and big PNG / JPEG): one canvas, at most MAX_SIDE on the long side.
  let canvas, W, H, free = () => {};
  const b = await viaBrowser(file);
  if (b) {
    W = b.w; H = b.h; const k = Math.min(1, MAX_SIDE / Math.max(W, H)), cw = Math.max(1, Math.round(W * k)), ch = Math.max(1, Math.round(H * k));
    canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch; const c = canvas.getContext('2d');
    if (kind === 'image/jpeg') { c.fillStyle = '#fff'; c.fillRect(0, 0, cw, ch); }
    c.drawImage(b.src, 0, 0, cw, ch); free = b.free;
  } else {
    const r = await viaRaster(file, MAX_SIDE); if (!r) throw friendly(NOT_READABLE);
    canvas = r.canvas; W = r.w; H = r.h;
  }
  try {
    const mime = kind === 'image/jpeg' ? 'image/jpeg' : 'image/png', blob = await toBlob(canvas, mime, 0.92);
    const bytes = new Uint8Array(await blob.arrayBuffer()), reduced = canvas.width < W || canvas.height < H;
    return { image: { bytes, mime, pxWidth: canvas.width, pxHeight: canvas.height, name: kind ? name : name.replace(/\.[A-Za-z0-9]+$/, '') + '.png' }, note: reduced ? `This picture was very large, so it was reduced to ${canvas.width} × ${canvas.height} pixels.` : '' };
  } finally { free(); canvas.width = canvas.height = 1; }
}
