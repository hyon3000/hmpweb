// Shared helpers of the Paint file formats: friendly errors, PNG in and out (reusing HMPStreamPNG), memory limits.
export class PaintIoError extends Error { constructor(msg, code) { super(msg); this.friendly = true; this.hmpFriendly = true; this.code = code || 'io'; } }
export const friendly = (msg, code) => new PaintIoError(msg, code);
// Pixel memory a document may use in RAM (all layers, 4 bytes per pixel). Two copies of this are the most that is ever held.
export const MAX_LAYER_BYTES = 1.2 * 1024 * 1024 * 1024;
export const TOO_BIG = 'This picture has too many layer pixels to open in the browser. Flatten or crop it in the program that made it, or save it as PNG, and try again.';

let injected = {};
// Tests (node) can supply decodePng(bytes) -> {width,height,data}. The browser uses the canvas.
export function setCodecs(c) { injected = c || {}; }

const base = (rel) => new URL(rel, import.meta.url);
async function classic(rel, test) { if (test()) return; await import(base(rel).href); }
async function pngEncoder() {
  await classic('../../../hmp-crc32.js?v=0', () => globalThis.HmpCrc32);
  await classic('../../../hmp-stream-png.js?v=0', () => globalThis.HMPStreamPNG);
  return globalThis.HMPStreamPNG;
}
// RGBA (not premultiplied) -> PNG bytes. Exact: no canvas round trip, so colours under low alpha survive.
export async function encodePng(width, height, data) {
  if (injected.encodePng) return injected.encodePng(width, height, data);
  const S = await pngEncoder(), chunks = [];
  await S.encode(width, height, async (x, y, n) => data.subarray((y * width + x) * 4, (y * width + x + n) * 4), (c) => { chunks.push(c.slice ? c.slice() : c); });
  return new Blob(chunks, { type: 'image/png' });
}
// PNG bytes (Blob|Uint8Array) -> {width,height,data: Uint8ClampedArray RGBA}
export async function decodePng(src) {
  if (injected.decodePng) return injected.decodePng(src instanceof Uint8Array ? src : new Uint8Array(await src.arrayBuffer()));
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') throw friendly('This picture could not be opened here because the browser cannot decode PNG images.');
  const blob = src instanceof Blob ? src : new Blob([src], { type: 'image/png' });
  let bmp;
  try { bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
  catch { throw friendly('One of the pictures inside this file is damaged and could not be read.'); }
  const cv = new OffscreenCanvas(bmp.width, bmp.height), cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0);
  const id = cx.getImageData(0, 0, bmp.width, bmp.height); bmp.close?.();
  return { width: id.width, height: id.height, data: id.data };
}
export const blobBytes = async (b) => b instanceof Uint8Array ? b : new Uint8Array(await b.arrayBuffer());
export function checkBudget(totalPixels) { if (totalPixels * 4 > MAX_LAYER_BYTES) throw friendly(TOO_BIG, 'too-big'); }
export const emptyLayerData = () => new Uint8ClampedArray(4);
