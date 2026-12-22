// MIT License. Copyright (c) HMP Web contributors.
// Low-level HWP 5 writing helpers shared by the plain writer (hwp-write.mjs) and the distribution writer (password/hwp-dist.mjs):
// record encoding, CRC-32, and packing a record stream the way Hancom stores it (raw deflate; optional CRC-32 + size trailer).
import {deflate} from '../../office-region/flate.mjs?v=7806cbf2';

let table = null;
export function crc32(u8) {
  if (!table) { table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = table[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// One record: 4-byte header (tag 10 bits, level 10 bits, size 12 bits; size 4095 = "a u32 size follows").
export function encodeRecord(tag, level, d) {
  const big = d.length >= 4095, out = new Uint8Array((big ? 8 : 4) + d.length), v = new DataView(out.buffer);
  v.setUint32(0, ((tag & 1023) | ((level & 1023) << 10) | ((big ? 4095 : d.length) << 20)) >>> 0, true);
  if (big) v.setUint32(4, d.length, true);
  out.set(d, big ? 8 : 4); return out;
}
// records: [{tag, level, d}] -> one Uint8Array
export function encodeRecords(list) {
  const parts = list.map(r => encodeRecord(r.tag, r.level, r.d)); let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
// Deflate "stored" blocks: a valid raw deflate stream without compression (used only when CompressionStream is missing).
function storedDeflate(u8) {
  const blocks = Math.max(1, Math.ceil(u8.length / 65535)), out = new Uint8Array(u8.length + blocks * 5); let o = 0;
  for (let b = 0; b < blocks; b++) { const s = b * 65535, n = Math.min(65535, u8.length - s); out[o++] = b === blocks - 1 ? 1 : 0; out[o++] = n & 255; out[o++] = n >> 8; out[o++] = ~n & 255; out[o++] = (~n >> 8) & 255; out.set(u8.subarray(s, s + n), o); o += n; }
  return out;
}
const pad16 = n => (16 - (n % 16)) % 16;
// raw record bytes -> stored stream bytes.
//   compressed false: the bytes unchanged (aligned: zero-padded to 16 for AES-ECB).
//   compressed true : raw deflate. trailer 'none' = the deflate stream only; 'plain' = + CRC-32 and size (little-endian), as Hancom writes
//   DocInfo and body streams; 'aligned' = the same with deflate, CRC and size each padded to 16 bytes (Hancom's layout inside encrypted streams).
export async function packStream(raw, compressed, trailer = 'none', z0 = null) {
  if (!compressed) { if (trailer !== 'aligned') return raw; const o = new Uint8Array(raw.length + pad16(raw.length)); o.set(raw); return o; }
  const z = z0 || (await deflate(raw, {raw: true})) || storedDeflate(raw);   // z0: the already compressed bytes, when the caller has them
  if (trailer === 'none') return z;
  const aligned = trailer === 'aligned', gap = n => aligned ? pad16(n) : 0;
  const a = z.length + gap(z.length), out = new Uint8Array(a + 4 + gap(4) + 4 + gap(4)), v = new DataView(out.buffer);
  out.set(z); v.setUint32(a, crc32(raw), true); v.setUint32(a + 4 + gap(4), raw.length >>> 0, true);
  return out;
}
