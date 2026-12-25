// A small grey "picture placeholder" PNG (own code, no dependency), used by the HWP -> HWPX rebuild for objects the HWPX writer
// cannot carry over (drawing shapes, text boxes, equations, OLE objects, charts, pictures in unsupported formats).
// The box is stretched to the object's original size, so the page layout around it does not jump.
import {crc32} from '../../doc-edit-zip.mjs?v=677f8fd7';

const be32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function chunk(type, data) {
  const t = [...type].map(c => c.charCodeAt(0)), body = Uint8Array.from([...t, ...data]);
  return [...be32(data.length), ...body, ...be32(crc32(body) >>> 0)];
}
function adler(b) { let a = 1, s = 0; for (const x of b) { a = (a + x) % 65521; s = (s + a) % 65521; } return ((s << 16) | a) >>> 0; }

let cached = null;
export function placeholderPng() {
  if (cached) return cached;
  const N = 8, raw = [];
  for (let y = 0; y < N; y++) { raw.push(0); for (let x = 0; x < N; x++) { const edge = x === 0 || y === 0 || x === N - 1 || y === N - 1; raw.push(...(edge ? [150, 150, 150] : [232, 232, 232])); } }
  const rb = Uint8Array.from(raw), z = [0x78, 1]; // zlib header + one stored deflate block
  z.push(1, rb.length & 255, rb.length >> 8, ~rb.length & 255, (~rb.length >> 8) & 255, ...rb, ...be32(adler(rb)));
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...be32(N), ...be32(N), 8, 2, 0, 0, 0]), ...chunk('IDAT', z), ...chunk('IEND', [])]);
  return cached = new Blob([png], {type: 'image/png'});
}
