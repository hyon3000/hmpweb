// Peak memory of one filter on a big picture: node mem.mjs <id> <whole|bands> [megapixels]   (run each case in its own process)
import * as fx from './index.mjs?v=de288e9c';
const id = process.argv[2], mode = process.argv[3] || 'bands', mp = +(process.argv[4] || 12), w = 4000, h = Math.round(mp * 1e6 / w);
const PARAMS = { 'gaussian-blur': { radius: 20 }, 'box-blur': { radius: 20 }, 'unsharp-mask': { radius: 3 }, 'high-pass': { radius: 5 }, 'drop-shadow': { size: 20, distance: 20 }, 'reduce-noise': {}, 'dust-scratches': { radius: 3 }, 'glowing-edges': {}, stroke: { size: 6 }, 'bevel-emboss': {}, 'find-edges': {}, emboss: {}, median: { radius: 3 }, 'motion-blur': { angle: 30, distance: 30 } };
const d = new Uint8ClampedArray(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = x & 255; d[i + 1] = y & 255; d[i + 2] = (x + y) & 255; d[i + 3] = Math.hypot(x - w / 2, y - h / 2) < h / 3 ? 255 : 0; }
const f = await fx.get(id); global.gc && global.gc();
const before = process.memoryUsage().rss / 1048576, t = performance.now();
f.apply({ width: w, height: h, data: d }, PARAMS[id] || {}, mode === 'whole' ? { memoryBudget: 1e13 } : {});
const peak = process.resourceUsage().maxRSS / 1024, out = w * h * 4 / 1048576;
console.log(JSON.stringify({ id, mode, mp, seconds: +((performance.now() - t) / 1000).toFixed(2), extraMB: Math.round(peak - before), workingMB: Math.round(peak - before - out) }));
