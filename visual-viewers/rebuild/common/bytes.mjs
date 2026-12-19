// Shared helpers for the rebuild-on-save modules (clean-room, MIT).
// Same error shape as the other rebuild modules: .code is 'too-big' | 'format' | 'protected' | 'corrupt' | 'id' | 'range'.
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
export function imageSize(b) {
  const d = dv(b);
  if (b.length > 24 && d.getUint32(0) === 0x89504e47) return [d.getUint32(16), d.getUint32(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let p = 2; p + 9 < b.length;) {
      if (b[p++] !== 0xff) return null;
      while (b[p] === 0xff) p++;
      const m = b[p++], n = d.getUint16(p);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [d.getUint16(p + 5), d.getUint16(p + 3)];
      p += n;
    }
  }
  if (b[0] === 0x42 && b[1] === 0x4d && b.length > 26) return [d.getInt32(18, true), Math.abs(d.getInt32(22, true))];
  return null;
}
// A DIB (BITMAPINFOHEADER + pixels, no file header) becomes a .bmp by prefixing the 14-byte file header.
export function dibToBmp(dib) {
  const hdr = new Uint8Array(14), d = dv(hdr), h = dv(dib);
  const hs = h.getUint32(0, true), bits = h.getUint16(14, true), used = h.getUint32(32, true);
  const pal = bits <= 8 ? (used || (1 << bits)) * 4 : 0;
  hdr[0] = 0x42; hdr[1] = 0x4d;
  d.setUint32(2, 14 + dib.length, true);
  d.setUint32(10, 14 + hs + pal, true);
  const out = new Uint8Array(14 + dib.length);
  out.set(hdr); out.set(dib, 14);
  return out;
}
export async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('No inflate support');
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
/** One friendly English line for any load failure (never show raw parser errors to users). */
export const friendlyError = (e) => classifyLoadError(e).message;
