// Shared by the node and browser checks: one synthetic picture, and a checksum of the pixels a filter makes from it.
export function synth(w = 96, h = 64) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = (x * 255 / w) | 0; d[i + 1] = (y * 255 / h) | 0; d[i + 2] = (x * 7 + y * 13) & 255; d[i + 3] = x > 8 && x < w - 8 ? 255 : 200; }
  return { width: w, height: h, data: d };
}
export function checksum(data) { let a = 2166136261; for (let i = 0; i < data.length; i++) a = Math.imul(a ^ data[i], 16777619) >>> 0; return a; }
export const CASES = [['gaussian-blur', { radius: 4 }], ['median', { radius: 2 }], ['clouds', { seed: 7, scale: 30 }]];
