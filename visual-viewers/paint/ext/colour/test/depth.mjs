// High bit depth to 8 bits: endpoints exact, averages kept (no banding bias), at most one step off, gray / alpha layouts.
import { toRgba8, quantize8, noise, rgba8To16 } from '../depth.mjs?v=0';

export default async function (t) {
  // a 16-bit ramp: every 8-bit output is within one step of the exact value, and the mean of an area equals the exact mean
  const W = 256, H = 64, src = new Uint16Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) src[(y * W + x) * 3 + c] = Math.round(x * 65535 / (W - 1) * 0.37 + 1000 * c);
  const out = toRgba8(src, W, H, { channels: 3 });
  let worst = 0, alphaOk = true, meanErr = 0;
  for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let y = 0; y < H; y++) { const i = (y * W + x); const v = src[i * 3] / 65535 * 255; worst = Math.max(worst, Math.abs(out[i * 4] - v)); sum += out[i * 4]; if (out[i * 4 + 3] !== 255) alphaOk = false; }
    meanErr = Math.max(meanErr, Math.abs(sum / H - src[x * 3] / 65535 * 255));
  }
  t.ok(worst < 1, 'dithered 16-bit ramp: every value within one 8-bit step (worst ' + worst.toFixed(3) + ')');
  t.ok(meanErr < 0.2, 'dithered 16-bit ramp: column means keep the exact level (worst ' + meanErr.toFixed(3) + ')');
  t.ok(alphaOk, 'RGB source gives opaque alpha');
  // endpoints
  const ends = toRgba8(new Uint16Array([0, 65535, 65535, 0]), 2, 1, { channels: 2 });
  t.eq(Array.from(ends), [0, 0, 0, 255, 255, 255, 255, 0], 'gray + alpha: 0 stays 0, full stays 255');
  t.eq([quantize8(0, 3, 4), quantize8(1, 3, 4), quantize8(-0.5, 0, 0), quantize8(7, 0, 0)], [0, 255, 0, 255], 'quantize8 endpoints and clamping');
  let inRange = true; for (let y = 0; y < 70; y++) for (let x = 0; x < 70; x++) for (let c = 0; c < 4; c++) { const v = noise(x, y, c); if (!(v >= 0 && v < 1)) inRange = false; }
  t.ok(inRange, 'thresholds are in [0, 1)');
  // undithered rounding and float input
  const f = toRgba8(new Float32Array([0.5, 0.25, 1.5, 0.75]), 1, 1, { channels: 4, scale: 1, dither: false });
  t.eq(Array.from(f), [128, 64, 255, 191], 'float input without dithering rounds and clamps');
  // 8 -> 16 bits is exact
  const s16 = rgba8To16(new Uint8ClampedArray([0, 128, 255, 7]), 1, 1, 4);
  t.eq(Array.from(s16), [0, 128 * 257, 65535, 7 * 257], '8-bit to 16-bit scales by 257');
}
