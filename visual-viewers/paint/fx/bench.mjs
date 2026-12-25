// Speed check: node visual-viewers/paint/fx/bench.mjs   (4000 x 3000 picture)
import * as fx from './index.mjs?v=de288e9c';
const w = 4000, h = 3000, d = new Uint8ClampedArray(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = (x * 255 / w) | 0; d[i + 1] = (y * 255 / h) | 0; d[i + 2] = ((x * 7 + y * 13) & 255); d[i + 3] = 255; }
const img = { width: w, height: h, data: d };
const cases = [['gaussian-blur', { radius: 20 }], ['median', { radius: 3 }], ['unsharp-mask', { amount: 100, radius: 2 }], ['levels', { rgb: { inBlack: 20, inWhite: 230, gamma: 1.2, outBlack: 0, outWhite: 255 } }], ['motion-blur', { angle: 30, distance: 30 }], ['twirl', { angle: 90 }], ['drop-shadow', { size: 20, distance: 20 }]];
for (const [id, p] of (process.argv[2] ? cases.filter(c => c[0] === process.argv[2]) : cases)) {
  const f = await fx.get(id), t = performance.now();
  f.apply(img, p);
  console.log(`${id} ${JSON.stringify(p).slice(0, 40)}: ${((performance.now() - t) / 1000).toFixed(2)} s`);
}
