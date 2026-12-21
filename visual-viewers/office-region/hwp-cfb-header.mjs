// ONE HWP 5 FileHeader check and ONE record-header decoder (own MIT code from the public HWP 5.0 format description).
// Shared by hwp-preview, hwp-region, hwp-section-package and the rebuild reader (rebuild/hwp/hwp-reader.mjs).
//   FileHeader: 32 bytes signature "HWP Document File" (zero padded), u32 version at 32, u32 properties at 36.
//   properties bit 0 compressed, 1 password, 2 distribution document, 4 DRM, 8 public-key encryption, 10 certificate DRM.
export const HWP_SIGNATURE = 'HWP Document File';
export const HWP_COMPRESSED = 1;
export const HWP_PASSWORD_MASK = (1 << 1) | (1 << 8);
export const HWP_LOCKED_MASK = (1 << 2) | (1 << 4) | (1 << 10);
const MESSAGES = {format: 'Not an HWP 5 document', protected: 'Protected HWP', locked: 'Protected HWP'};
// checkHwpHeader(bytes, fail?) -> {version, flags, compressed}
//   fail(code) is called with 'format' (no signature / short header), 'protected' (password) or 'locked' (distribution, DRM,
//   certificate DRM) and must throw, so every caller keeps its own friendly message. Default: Error with a short message.
export function checkHwpHeader(b, fail = code => { throw new Error(MESSAGES[code]); }) {
  if (!(b && b.length >= 40) || String.fromCharCode(...b.subarray(0, 17)) !== HWP_SIGNATURE) fail('format');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), version = v.getUint32(32, true), flags = v.getUint32(36, true);
  if (flags & HWP_PASSWORD_MASK) fail('protected');
  if (flags & HWP_LOCKED_MASK) fail('locked');
  return {version, flags, compressed: !!(flags & HWP_COMPRESSED)};
}
// Record header: u32 = tag (bits 0-9) | level (bits 10-19) | size (bits 20-31); size 4095 means a u32 size follows.
export const HWP_EXT_SIZE = 4095;
export const recordHeader = v => ({tag: v & 1023, level: (v >>> 10) & 1023, size: v >>> 20});
// Whole-buffer form: the record at byte p, or null when the header or its data runs past the end.
export function recordAt(u8, p) {
  if (p + 4 > u8.length) return null;
  const d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), r = recordHeader(d.getUint32(p, true));
  let start = p + 4;
  if (r.size === HWP_EXT_SIZE) { if (start + 4 > u8.length) return null; r.size = d.getUint32(start, true); start += 4; }
  if (start + r.size > u8.length) return null;
  r.start = start; r.end = start + r.size;
  return r;
}
