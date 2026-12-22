// Shared helpers for the rebuild-on-save modules (clean-room, MIT).
// Same error shape as the other rebuild modules: .code is 'too-big' | 'format' | 'protected' | 'corrupt' | 'id' | 'range'.
import { inflate as flateInflate } from '../../office-region/flate.mjs?v=7806cbf2';
export class RebuildError extends Error {
  constructor(code, message) { super(message); this.name = 'RebuildError'; this.code = code; }
}
export class EditLimitError extends RebuildError {
  constructor(message) { super('too-big', message); this.name = 'EditLimitError'; this.tooBigNote = message; }
}
/** Wraps any parser failure into a RebuildError with a friendly one-line message. */
export function classifyLoadError(e) {
  if (e instanceof RebuildError) return e;
  const m = String(e?.message ?? e);
  if (/password|protected|encrypt/i.test(m)) return new RebuildError('protected', 'This file is password protected, so it cannot be edited here. You can still view it normally.');
  if (/CFB (header|root|range|truncated)|WordDocument|does not look like|Not a Word|Current User|unsupported format/i.test(m)) return new RebuildError('format', 'This does not look like a file this editor can open. You can still view it normally.');
  return new RebuildError('corrupt', 'This file could not be opened for editing (it may be damaged or use an unsupported variant). You can still view it normally.');
}
export const memPart = (b) => ({ size: b.length, async read(p, n) { return b.subarray(p, p + n); } });
export const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// XML 1.0 forbids most control characters; drop them instead of producing a broken file.
export const xmlText = (s) => xmlEsc(String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, ''));
export function toBlob(x) {
  if (typeof Blob !== 'undefined' && x instanceof Blob) return x;
  if (x instanceof ArrayBuffer) return new Blob([x]);
  if (ArrayBuffer.isView(x)) return new Blob([x]);
  throw new TypeError('Expected a File, Blob or bytes');
}
// Reads a whole CFB stream into memory in 64 KB steps. Only called after the size limit check.
export async function readStream(stream, maxBytes) {
  if (!stream) return null;
  if (stream.size > maxBytes) throw new EditLimitError('This part of the file is too large to edit here.');
  const out = new Uint8Array(stream.size);
  for (let p = 0; p < out.length; p += 65536) out.set(await stream.read(p, Math.min(65536, out.length - p)), p);
  return out;
}
export const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const u16 = (b, p = 0) => dv(b).getUint16(p, true);
export const i16 = (b, p = 0) => dv(b).getInt16(p, true);
export const u32 = (b, p = 0) => dv(b).getUint32(p, true);
export const i32 = (b, p = 0) => dv(b).getInt32(p, true);
/** '#rrggbb' from a Windows COLORREF (0x00bbggrr: red in the low byte). Only the low 24 bits are used. */
export const colorFromBgr = (c) => '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('');
export function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return { mime: 'image/jpeg', ext: 'jpeg' };
  if (b.length > 2 && b[0] === 0x42 && b[1] === 0x4d) return { mime: 'image/bmp', ext: 'bmp' };
  if (b.length > 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { mime: 'image/gif', ext: 'gif' };
  if (b.length > 4 && b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) return { mime: 'image/tiff', ext: 'tiff' };
  if (b.length > 44 && b[40] === 0x20 && b[41] === 0x45 && b[42] === 0x4d && b[43] === 0x46) return { mime: 'image/x-emf', ext: 'emf' };
  if (b.length > 4 && b[0] === 0xd7 && b[1] === 0xcd && b[2] === 0xc6 && b[3] === 0x9a) return { mime: 'image/x-wmf', ext: 'wmf' };
  return null;
}
/**
 * The one image header sniffer: { mime, w, h } for PNG (IHDR), JPEG (any SOF), BMP, GIF and WebP, else null.
 * Every read is bounds-checked, so damaged or hostile bytes give null, never a RangeError.
 */
export function imageInfo(b) {
  if (!b || !ArrayBuffer.isView(b)) return null;
  const n = b.length, d = dv(b), at = (p, k) => p >= 0 && p + k <= n;
  if (n >= 24 && d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a && d.getUint32(12) === 0x49484452) return { mime: 'image/png', w: d.getUint32(16), h: d.getUint32(20) };
  if (n >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let p = 2; p < n;) {
      if (b[p++] !== 0xff) return null;
      while (p < n && b[p] === 0xff) p++;
      if (p >= n) return null;
      const m = b[p++];
      if (m === 0xd9 || m === 0xda) return null; // end of image / start of scan before any frame header
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue; // markers without a length field
      if (!at(p, 2)) return null;
      const len = d.getUint16(p);
      if (len < 2 || !at(p, len)) return null;
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC): length, precision, height, width, components.
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return len >= 8 ? { mime: 'image/jpeg', w: d.getUint16(p + 5), h: d.getUint16(p + 3) } : null;
      p += len;
    }
    return null;
  }
  if (n >= 26 && b[0] === 0x42 && b[1] === 0x4d) {
    const hs = d.getUint32(14, true);
    const w = hs === 12 ? d.getUint16(18, true) : d.getInt32(18, true), h = hs === 12 ? d.getUint16(20, true) : Math.abs(d.getInt32(22, true));
    return w > 0 ? { mime: 'image/bmp', w, h } : null;
  }
  if (n >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { mime: 'image/gif', w: d.getUint16(6, true), h: d.getUint16(8, true) };
  if (n >= 30 && d.getUint32(0) === 0x52494646 && d.getUint32(8) === 0x57454250) {
    const kind = d.getUint32(12);
    if (kind === 0x56503820 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { mime: 'image/webp', w: d.getUint16(26, true) & 0x3fff, h: d.getUint16(28, true) & 0x3fff }; // 'VP8 '
    if (kind === 0x5650384c && b[20] === 0x2f) { const v = d.getUint32(21, true); return { mime: 'image/webp', w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 }; } // 'VP8L'
    if (kind === 0x56503858) return { mime: 'image/webp', w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) }; // 'VP8X'
  }
  return null;
}
/** [width, height] or null (thin wrapper over imageInfo). */
export function imageSize(b) {
  const i = imageInfo(b);
  return i ? [i.w, i.h] : null;
}
// The 14-byte BITMAPFILEHEADER for a DIB of `length` bytes whose first bytes are `head` (only the info header
// is read, so callers that keep the DIB in chunks need not join it). Short or damaged headers read as zeros.
export function bmpFileHeader(head, length) {
  const at = (p, k) => { let v = 0; for (let i = k - 1; i >= 0; i--) v = v * 256 + (p + i < head.length ? head[p + i] : 0); return v; };
  const hs = at(0, 4), core = hs === 12; // BITMAPCOREHEADER: 16-bit sizes and 3-byte palette entries
  const bits = core ? at(10, 2) : at(14, 2), used = core ? 0 : at(32, 4), comp = core ? 0 : at(16, 4);
  // Palette, or the colour table some true-colour DIBs carry (biClrUsed), plus the 3 channel masks of BI_BITFIELDS after a 40-byte header.
  const pal = (used || (bits && bits <= 8 ? 2 ** bits : 0)) * (core ? 3 : 4) + (comp === 3 && hs === 40 ? 12 : 0);
  const hdr = new Uint8Array(14), d = dv(hdr);
  hdr[0] = 0x42; hdr[1] = 0x4d;
  d.setUint32(2, (14 + length) >>> 0, true);
  d.setUint32(10, (14 + hs + pal) >>> 0, true);
  return hdr;
}
// A DIB (BITMAPINFOHEADER + pixels, no file header) becomes a .bmp by prefixing the 14-byte file header.
export function dibToBmp(dib) {
  const out = new Uint8Array(14 + dib.length);
  out.set(bmpFileHeader(dib, dib.length)); out.set(dib, 14);
  return out;
}
export const inflate = (bytes, opts) => flateInflate(bytes, opts);   // zlib framing; shared implementation in office-region/flate.mjs
/** One friendly English line for any load failure (never show raw parser errors to users). */
export const friendlyError = (e) => classifyLoadError(e).message;
