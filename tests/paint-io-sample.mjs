// A deterministic layered sample document for the Paint file-format tests (no randomness).
import { BLENDS } from '../visual-viewers/paint/io/blend.mjs?v=0';
export function pixels(w, h, f) { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return d; }
export function makeSample() {
  const layers = [];
  layers.push({ name: 'Background', x: 0, y: 0, width: 48, height: 32, data: pixels(48, 32, (x, y) => [40 + x * 4, 120 + y * 3, 200 - x * 2, 255]), opacity: 1, visible: true, blend: 'normal' });
  layers.push({ name: 'Sticker ñ 日本', x: -4, y: 3, width: 20, height: 20, data: pixels(20, 20, (x, y) => [250, 10 + x * 5, 10, Math.min(255, 5 + x * 13 + y * 3)]), opacity: 0.6, visible: true, blend: 'multiply', group: ['Folder'] });
  layers.push({ name: 'Inner', x: 20, y: 10, width: 16, height: 14, data: pixels(16, 14, (x, y) => [10 + x * 10, 220, 40 + y * 10, 255]), opacity: 1, visible: true, blend: 'screen', group: ['Folder', 'Nested'],
    mask: { x: 18, y: 9, width: 20, height: 16, data: Uint8Array.from({ length: 320 }, (_, i) => (i % 20) * 12), enabled: true } });
  layers.push({ name: 'Locked, hidden', x: 5, y: 5, width: 8, height: 8, data: pixels(8, 8, (x, y) => [x * 30, y * 30, 99, 200]), opacity: 0.35, visible: false, blend: 'normal', locked: true,
    mask: { x: 5, y: 5, width: 8, height: 8, data: new Uint8Array(64).fill(90), enabled: false } });
  BLENDS.forEach((b, i) => layers.push({ name: 'Mode ' + b, x: (i % 4) * 11 + 2, y: Math.floor(i / 4) * 7 + 1, width: 6, height: 6, data: pixels(6, 6, (x, y) => [30 + i * 14, 255 - x * 30, 60 + y * 30, 255]), opacity: 1, visible: true, blend: b }));
  layers.push({ name: 'After groups', x: 30, y: 20, width: 10, height: 10, data: pixels(10, 10, (x, y) => [255, 255, 0, x * 25]), opacity: 0.8, visible: true, blend: 'normal' });
  return { width: 48, height: 32, resolution: 144, layers };
}
