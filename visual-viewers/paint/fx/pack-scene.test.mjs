// Tests of the scene effect pack (lighting, light rays, rainbow, fibres, bokeh, sparkles, water, fog, rain, snow, frames).
// Run: node visual-viewers/paint/fx/pack-scene.test.mjs   Set SCENE_SHEETS=<folder> to also write one PNG per effect for contact sheets.
import * as fx from './index.mjs?v=de288e9c';
import { PACK_META } from './packs.mjs?v=41b35e4d';
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL', msg); } };
const IDS = PACK_META.filter(m => m.mod === 'pack-scene').map(m => m.id);
const run = async (id, img, params = {}, opts = {}) => (await fx.get(id)).apply(img, params, opts);

// ---- test pictures, made in code ----
function noiseOf(x, y, s) { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export function photo(w, h, variant = 0) {
  const d = new Uint8ClampedArray(w * h * 4), S = Math.min(w, h), horizon = h * (variant ? 0.62 : 0.58);
  const sky = variant ? [[20, 24, 60], [200, 110, 90]] : [[70, 130, 210], [210, 230, 250]], gr = variant ? [[40, 50, 40], [20, 25, 25]] : [[90, 140, 70], [60, 100, 50]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; let c;
    if (y < horizon) { const t = y / horizon; c = [0, 1, 2].map(k => sky[0][k] + (sky[1][k] - sky[0][k]) * t); }
    else { const t = (y - horizon) / (h - horizon); c = [0, 1, 2].map(k => gr[0][k] + (gr[1][k] - gr[0][k]) * t); }
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  const blob = (cx, cy, rx, ry, col, soft = 0.25) => {
    for (let y = Math.max(0, Math.floor(cy - ry - 2)); y < Math.min(h, Math.ceil(cy + ry + 2)); y++) for (let x = Math.max(0, Math.floor(cx - rx - 2)); x < Math.min(w, Math.ceil(cx + rx + 2)); x++) {
      const q = Math.hypot((x - cx) / rx, (y - cy) / ry), a = Math.min(1, Math.max(0, (1 - q) / soft)); if (a <= 0) continue;
      const i = (y * w + x) * 4; for (let k = 0; k < 3; k++) d[i + k] += (col[k] - d[i + k]) * a;
    }
  };
  blob(w * 0.82, h * 0.2, S * 0.07, S * 0.07, [255, 250, 220], 0.4);                       // sun
  blob(w * 0.25, h * 0.2, S * 0.18, S * 0.06, [245, 245, 250], 0.9); blob(w * 0.33, h * 0.17, S * 0.12, S * 0.05, [250, 250, 255], 0.9);   // clouds
  blob(w * 0.7, h * 0.58, S * 0.16, S * 0.2, variant ? [60, 60, 70] : [110, 100, 120], 0.3);  // far hill / building
  blob(w * 0.45, h * 0.62, S * 0.2, S * 0.28, [235, 190, 160], 0.06);                       // face
  blob(w * 0.45, h * 0.46, S * 0.2, S * 0.1, [60, 40, 30], 0.3);                            // hair
  blob(w * 0.4, h * 0.6, S * 0.03, S * 0.02, [255, 255, 255], 0.2); blob(w * 0.5, h * 0.6, S * 0.03, S * 0.02, [255, 255, 255], 0.2);
  blob(w * 0.4, h * 0.6, S * 0.012, S * 0.012, [30, 40, 90], 0.3); blob(w * 0.5, h * 0.6, S * 0.012, S * 0.012, [30, 40, 90], 0.3);
  blob(w * 0.45, h * 0.73, S * 0.06, S * 0.02, [170, 70, 80], 0.3);                         // mouth
  blob(w * 0.45, h * 0.84, S * 0.22, S * 0.12, variant ? [120, 40, 40] : [40, 80, 150], 0.1);   // shirt
  for (let k = 0; k < 14; k++) { const x0 = w * 0.04 + k * S * 0.045, y0 = h * 0.9; for (let t = 0; t < S * 0.05; t++) { const x = Math.round(x0 + (k % 3) * t * 0.3), y = Math.round(y0 + t * 0.8 - (k % 2) * t); if (x >= 0 && x < w && y >= 0 && y < h) { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = 245; } } }  // text-like strokes
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, n = (noiseOf(x, y, 5) - 0.5) * 12, f = ((x >> 1) + (y >> 1)) & 1 ? 4 : -4; for (let k = 0; k < 3; k++) d[i + k] += n + (y > horizon ? f : 0); }
  return { width: w, height: h, data: d };
}
const flat = (w, h, c, a = 255) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = a; } return { width: w, height: h, data: d }; };
const mean = (img, x0, y0, x1, y1, ch = -1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * img.width + x) * 4; s += ch < 0 ? (img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3 : img.data[i + ch]; n++; } return s / n; };
const same = (a, b) => a.width === b.width && a.height === b.height && a.data.every((v, i) => v === b.data[i]);
const px = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

// ---- known-pattern checks ----
const P = photo(320, 224, 0), Pold = new Uint8ClampedArray(P.data);
const G = flat(200, 150, [128, 128, 128]);

{ // lighting effects
  const spot = await run('lighting-effects', G, { type: 'spot', position: { x: 0.5, y: 0.1 }, target: { x: 0.5, y: 0.7 }, ambient: 10 });
  const lit = mean(spot, 90, 90, 110, 110), corner = Math.max(mean(spot, 0, 0, 20, 20), mean(spot, 180, 130, 200, 150));
  ok(lit > corner + 40, `spot light: target area (${lit.toFixed(0)}) clearly brighter than the corners (${corner.toFixed(0)})`);
  const left = await run('lighting-effects', G, { type: 'spot', position: { x: 0.1, y: 0.5 }, target: { x: 0.2, y: 0.5 }, ambient: 5 });
  ok(mean(left, 10, 60, 50, 90) > mean(left, 150, 60, 190, 90) + 30, 'spot light aimed left is brighter on the left');
  const pt = await run('lighting-effects', G, { type: 'point', position: { x: 0.5, y: 0.5 }, ambient: 5 });
  ok(mean(pt, 90, 65, 110, 85) > mean(pt, 0, 0, 15, 15) + 30, 'point light: centre brighter than corner');
  const dirG = await run('lighting-effects', G, { type: 'directional', ambient: 20, bumps: 'canvas', bumpDepth: 100, angle: 0, altitude: 30 });
  const dirH = await run('lighting-effects', G, { type: 'directional', ambient: 20, bumps: 'canvas', bumpDepth: 100, angle: 180, altitude: 30 });
  ok(!same(dirG, dirH), 'directional light direction changes the lit bumps');
  const flatDir = await run('lighting-effects', G, { type: 'directional', ambient: 20, angle: 45 });
  ok(Math.abs(mean(flatDir, 0, 0, 10, 10) - mean(flatDir, 190, 140, 200, 150)) < 1.5, 'directional light on a flat picture is even');
  const dark = await run('lighting-effects', G, { intensity: 0, ambient: 50 });
  ok(Math.abs(mean(dark, 0, 0, 200, 150) - 64) < 1.5, 'intensity 0 leaves only the ambient light (50% of 128)');
  const bump = await run('lighting-effects', P, { type: 'point', bumps: 'brightness', bumpDepth: 100 });
  ok(!same(bump, await run('lighting-effects', P, { type: 'point', bumps: 'none' })), 'brightness bumps change the result');
  const red = await run('lighting-effects', G, { type: 'point', color: '#ff0000', position: { x: 0.5, y: 0.5 }, ambient: 0 });
  ok(mean(red, 90, 65, 110, 85, 0) > 4 * mean(red, 90, 65, 110, 85, 2), 'red light is red');
  const half = flat(40, 40, [128, 128, 128], 100);
  ok(px(await run('lighting-effects', half, {}), 5, 5)[3] === 100, 'lighting keeps alpha');
}
{ // light rays
  const dark = flat(200, 150, [10, 10, 10]);
  for (let y = 70; y < 80; y++) for (let x = 50; x < 60; x++) dark.data.set([255, 255, 255, 255], (y * 200 + x) * 4);
  const r = await run('light-rays', dark, { center: { x: 0.8, y: 0.5 }, threshold: 128, length: 80, intensity: 150, color: '#ffffff' });
  const along = mean(r, 30, 72, 40, 78), across = mean(r, 52, 20, 58, 30);
  ok(along > across + 8, `rays stream away from the source: along the ray (${along.toFixed(0)}) > across (${across.toFixed(0)})`);
  ok(mean(r, 30, 72, 40, 78) > mean(dark, 30, 72, 40, 78) + 5, 'rays brighten dark pixels along the line');
  const none = await run('light-rays', dark, { intensity: 0 });
  ok(same(none, dark), 'intensity 0 leaves the picture alone');
  ok(same(await run('light-rays', flat(60, 40, [20, 20, 20]), { threshold: 150 }), flat(60, 40, [20, 20, 20])), 'no bright areas, no rays');
}
{ // rainbow
  const b = flat(200, 150, [60, 60, 60]), r = await run('rainbow', b, { center: { x: 0.5, y: 1 }, size: 60, thickness: 20, opacity: 100, double: false });
  const R = 0.6 * 200;                                        // outer red / inner violet at the arc
  const at = rad => px(r, 100, Math.round(149.5 - rad));
  const out = at(R + 8), inn = at(R - 8);
  ok(out[0] > out[2] + 10 && inn[2] > inn[0] + 10, `red on the outside, blue-violet inside (${out.slice(0, 3)} / ${inn.slice(0, 3)})`);
  ok(px(r, 0, 0)[0] === 60 && px(r, 100, 5)[0] === 60, 'pixels away from the arc are untouched');
  ok(same(await run('rainbow', b, { opacity: 0 }), b), 'opacity 0 draws nothing');
}
{ // fibres
  const f = await run('fibers', flat(160, 120, [0, 0, 0]), { seed: 3 }), f2 = await run('fibers', flat(160, 120, [9, 9, 9]), { seed: 3 }), f3 = await run('fibers', flat(160, 120, [0, 0, 0]), { seed: 4 });
  ok(same(f, f2), 'fibres do not depend on the picture colours, only on its size and the seed'); ok(!same(f, f3), 'another seed gives other fibres');
  let dx = 0, dy = 0; for (let y = 1; y < 119; y++) for (let x = 1; x < 159; x++) { const i = (y * 160 + x) * 4; dx += Math.abs(f.data[i] - f.data[i + 4]); dy += Math.abs(f.data[i] - f.data[i + 640]); }
  ok(dy < dx * 0.6, `fibres run along the picture's height: change down (${dy}) is much less than change across (${dx})`);
  const sd = img => { const m = mean(img, 0, 0, img.width, img.height, 0); let s = 0; for (let i = 0; i < img.data.length; i += 4) s += (img.data[i] - m) ** 2; return Math.sqrt(s / (img.width * img.height)); };
  ok(sd(await run('fibers', G, { variance: 40 })) > sd(await run('fibers', G, { variance: 2 })), 'higher variance means more contrast');
  ok(px(f, 5, 5)[3] === 255, 'fibres are opaque');
}
{ // bokeh
  const b = flat(240, 160, [20, 20, 20]), r = await run('bokeh-lights', b, { count: 25, size: 10, seed: 5 });
  ok(mean(r, 0, 0, 240, 160) > mean(b, 0, 0, 240, 160) + 3, 'bokeh adds light'); ok(same(r, await run('bokeh-lights', b, { count: 25, size: 10, seed: 5 })), 'bokeh repeats with the same seed'); ok(!same(r, await run('bokeh-lights', b, { count: 25, size: 10, seed: 6 })), 'bokeh changes with the seed');
  const w = await run('bokeh-lights', b, { count: 25, size: 10, colors: 'white', seed: 5 });
  let maxSpread = 0; for (let i = 0; i < w.data.length; i += 4) maxSpread = Math.max(maxSpread, Math.abs(w.data[i] - w.data[i + 1]), Math.abs(w.data[i + 1] - w.data[i + 2]));
  ok(maxSpread <= 1, 'white bokeh stays neutral'); ok(same(await run('bokeh-lights', b, { brightness: 0 }), b), 'brightness 0 adds nothing');
  const clear = flat(240, 160, [20, 20, 20], 0); ok(px(await run('bokeh-lights', clear, { count: 30 }), 100, 80)[3] === 0, 'bokeh does not light transparent areas');
}
{ // sparkles
  const b = flat(200, 150, [20, 20, 20]); b.data.set([255, 255, 255, 255], (75 * 200 + 100) * 4);
  const s = await run('sparkles', b, { amount: 5, threshold: 200, size: 100, angle: 0, diagonal: false, seed: 1 });
  ok(mean(s, 100, 62, 101, 70) > 60, 'a star ray rises above the bright spot');
  ok(mean(s, 100, 62, 101, 70) > mean(s, 106, 62, 107, 70) + 20, 'vertical ray is brighter than beside it');
  ok(mean(s, 0, 0, 20, 20) === 20, 'far from the spot nothing changes'); ok(same(s, await run('sparkles', b, { amount: 5, threshold: 200, size: 100, angle: 0, diagonal: false, seed: 1 })), 'sparkles repeat');
  ok(same(await run('sparkles', flat(80, 60, [30, 30, 30]), {}), flat(80, 60, [30, 30, 30])), 'nothing bright, no sparkles');
  const rot = await run('sparkles', b, { amount: 5, threshold: 200, size: 100, angle: 45, diagonal: false, seed: 1 }); ok(mean(rot, 100, 62, 101, 70) < mean(s, 100, 62, 101, 70) - 20, 'turning by 45 degrees moves the ray off the vertical');
}
{ // water reflection
  const r = await run('water-reflection', P, { height: 50, ripples: 0, blur: 0, fade: 100, tintAmount: 0 });
  ok(r.width === P.width && r.height === P.height + Math.round(P.height * 0.5), `water adds the reflection height (${r.height})`);
  ok(same({ width: P.width, height: P.height, data: r.data.subarray(0, P.data.length) }, P), 'the picture itself is untouched above the reflection');
  const j = 0, a = px(r, 100, P.height + j), mirrored = px(P, 100, P.height - 1 - j);
  ok(Math.abs(a[0] - mirrored[0]) < 3 && Math.abs(a[2] - mirrored[2]) < 3, 'first reflected row mirrors the last picture row');
  ok(px(r, 100, P.height + 2)[3] > px(r, 100, r.height - 1)[3] + 100 && px(r, 100, r.height - 1)[3] < 40, 'reflection fades down to transparent');
  const rip = await run('water-reflection', P, { height: 50, ripples: 80, blur: 0, fade: 0, tintAmount: 0 });
  ok(!same(rip, await run('water-reflection', P, { height: 50, ripples: 0, blur: 0, fade: 0, tintAmount: 0 })), 'ripples change the reflection');
  ok(same(rip, await run('water-reflection', P, { height: 50, ripples: 80, blur: 0, fade: 0, tintAmount: 0 })), 'water repeats');
}
{ // fog
  const b = flat(200, 200, [0, 0, 0]), f = await run('fog', b, { color: '#ffffff', density: 80, height: 100, scale: 80, seed: 2 });
  const top = mean(f, 0, 0, 200, 30), mid = mean(f, 0, 85, 200, 115), bot = mean(f, 0, 170, 200, 200);
  ok(top < mid && mid < bot, `fog is thicker lower down (${top.toFixed(0)} < ${mid.toFixed(0)} < ${bot.toFixed(0)})`);
  const low = await run('fog', b, { color: '#ffffff', density: 80, height: 20, scale: 80, seed: 2 });
  ok(mean(low, 0, 0, 200, 100) < mean(f, 0, 0, 200, 100) * 0.5, 'a low fog height keeps the upper half clearer');
  ok(same(await run('fog', b, { density: 0 }), b) || mean(await run('fog', b, { density: 0 }), 0, 0, 200, 200) < 1, 'density 0 makes no fog');
  ok(same(f, await run('fog', b, { color: '#ffffff', density: 80, height: 100, scale: 80, seed: 2 })), 'fog repeats'); ok(!same(f, await run('fog', b, { color: '#ffffff', density: 80, height: 100, scale: 80, seed: 3 })), 'fog changes with the seed');
  ok(px(await run('fog', flat(30, 30, [50, 50, 50], 0), { density: 100 }), 5, 25)[3] === 0, 'fog keeps transparent pixels transparent');
}
const lean = img => { const w = img.width, h = img.height, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && img.data[(y * w + x) * 4] > 40; let dr = 0, dl = 0, n = 0; for (let y = 0; y < h - 8; y++) for (let x = 8; x < w - 8; x++) if (on(x, y)) { n++; if (on(x + 4, y + 7)) dr++; if (on(x - 4, y + 7)) dl++; } return { dr, dl, n }; };
{ // rainbow
  const b = flat(200, 150, [60, 60, 60]), r = await run('rainbow', b, { center: { x: 0.5, y: 1 }, size: 60, thickness: 20, opacity: 100, double: false });
  const R = 0.6 * 200;                                        // outer red / inner violet at the arc
  const at = rad => px(r, 100, Math.round(149.5 - rad));
  const out = at(R + 8), inn = at(R - 8);
  ok(out[0] > out[2] + 10 && inn[2] > inn[0] + 10, `red on the outside, blue-violet inside (${out.slice(0, 3)} / ${inn.slice(0, 3)})`);
  ok(px(r, 0, 0)[0] === 60 && px(r, 100, 5)[0] === 60, 'pixels away from the arc are untouched');
  ok(same(await run('rainbow', b, { opacity: 0 }), b), 'opacity 0 draws nothing');
}
{ // fibres
  const f = await run('fibers', flat(160, 120, [0, 0, 0]), { seed: 3 }), f2 = await run('fibers', flat(160, 120, [9, 9, 9]), { seed: 3 }), f3 = await run('fibers', flat(160, 120, [0, 0, 0]), { seed: 4 });
  ok(same(f, f2), 'fibres do not depend on the picture colours, only on its size and the seed'); ok(!same(f, f3), 'another seed gives other fibres');
  let dx = 0, dy = 0; for (let y = 1; y < 119; y++) for (let x = 1; x < 159; x++) { const i = (y * 160 + x) * 4; dx += Math.abs(f.data[i] - f.data[i + 4]); dy += Math.abs(f.data[i] - f.data[i + 640]); }
  ok(dy < dx * 0.6, `fibres run along the picture's height: change down (${dy}) is much less than change across (${dx})`);
  const sd = img => { const m = mean(img, 0, 0, img.width, img.height, 0); let s = 0; for (let i = 0; i < img.data.length; i += 4) s += (img.data[i] - m) ** 2; return Math.sqrt(s / (img.width * img.height)); };
  ok(sd(await run('fibers', G, { variance: 40 })) > sd(await run('fibers', G, { variance: 2 })), 'higher variance means more contrast');
  ok(px(f, 5, 5)[3] === 255, 'fibres are opaque');
}
{ // bokeh
  const b = flat(240, 160, [20, 20, 20]), r = await run('bokeh-lights', b, { count: 25, size: 10, seed: 5 });
  ok(mean(r, 0, 0, 240, 160) > mean(b, 0, 0, 240, 160) + 3, 'bokeh adds light'); ok(same(r, await run('bokeh-lights', b, { count: 25, size: 10, seed: 5 })), 'bokeh repeats with the same seed'); ok(!same(r, await run('bokeh-lights', b, { count: 25, size: 10, seed: 6 })), 'bokeh changes with the seed');
  const w = await run('bokeh-lights', b, { count: 25, size: 10, colors: 'white', seed: 5 });
  let maxSpread = 0; for (let i = 0; i < w.data.length; i += 4) maxSpread = Math.max(maxSpread, Math.abs(w.data[i] - w.data[i + 1]), Math.abs(w.data[i + 1] - w.data[i + 2]));
  ok(maxSpread <= 1, 'white bokeh stays neutral'); ok(same(await run('bokeh-lights', b, { brightness: 0 }), b), 'brightness 0 adds nothing');
  const clear = flat(240, 160, [20, 20, 20], 0); ok(px(await run('bokeh-lights', clear, { count: 30 }), 100, 80)[3] === 0, 'bokeh does not light transparent areas');
}
{ // sparkles
  const b = flat(200, 150, [20, 20, 20]); b.data.set([255, 255, 255, 255], (75 * 200 + 100) * 4);
  const s = await run('sparkles', b, { amount: 5, threshold: 200, size: 100, angle: 0, diagonal: false, seed: 1 });
  ok(mean(s, 100, 62, 101, 70) > 60, 'a star ray rises above the bright spot');
  ok(mean(s, 100, 62, 101, 70) > mean(s, 106, 62, 107, 70) + 20, 'vertical ray is brighter than beside it');
  ok(mean(s, 0, 0, 20, 20) === 20, 'far from the spot nothing changes'); ok(same(s, await run('sparkles', b, { amount: 5, threshold: 200, size: 100, angle: 0, diagonal: false, seed: 1 })), 'sparkles repeat');
  ok(same(await run('sparkles', flat(80, 60, [30, 30, 30]), {}), flat(80, 60, [30, 30, 30])), 'nothing bright, no sparkles');
  const rot = await run('sparkles', b, { amount: 5, threshold: 200, size: 100, angle: 45, diagonal: false, seed: 1 }); ok(mean(rot, 100, 62, 101, 70) < mean(s, 100, 62, 101, 70) - 20, 'turning by 45 degrees moves the ray off the vertical');
}
{ // water reflection
  const r = await run('water-reflection', P, { height: 50, ripples: 0, blur: 0, fade: 100, tintAmount: 0 });
  ok(r.width === P.width && r.height === P.height + Math.round(P.height * 0.5), `water adds the reflection height (${r.height})`);
  ok(same({ width: P.width, height: P.height, data: r.data.subarray(0, P.data.length) }, P), 'the picture itself is untouched above the reflection');
  const j = 0, a = px(r, 100, P.height + j), mirrored = px(P, 100, P.height - 1 - j);
  ok(Math.abs(a[0] - mirrored[0]) < 3 && Math.abs(a[2] - mirrored[2]) < 3, 'first reflected row mirrors the last picture row');
  ok(px(r, 100, P.height + 2)[3] > px(r, 100, r.height - 1)[3] + 100 && px(r, 100, r.height - 1)[3] < 40, 'reflection fades down to transparent');
  const rip = await run('water-reflection', P, { height: 50, ripples: 80, blur: 0, fade: 0, tintAmount: 0 });
  ok(!same(rip, await run('water-reflection', P, { height: 50, ripples: 0, blur: 0, fade: 0, tintAmount: 0 })), 'ripples change the reflection');
  ok(same(rip, await run('water-reflection', P, { height: 50, ripples: 80, blur: 0, fade: 0, tintAmount: 0 })), 'water repeats');
}
{ // fog
  const b = flat(200, 200, [0, 0, 0]), f = await run('fog', b, { color: '#ffffff', density: 80, height: 100, scale: 80, seed: 2 });
  const top = mean(f, 0, 0, 200, 30), mid = mean(f, 0, 85, 200, 115), bot = mean(f, 0, 170, 200, 200);
  ok(top < mid && mid < bot, `fog is thicker lower down (${top.toFixed(0)} < ${mid.toFixed(0)} < ${bot.toFixed(0)})`);
  const low = await run('fog', b, { color: '#ffffff', density: 80, height: 20, scale: 80, seed: 2 });
  ok(mean(low, 0, 0, 200, 100) < mean(f, 0, 0, 200, 100) * 0.5, 'a low fog height keeps the upper half clearer');
  ok(same(await run('fog', b, { density: 0 }), b) || mean(await run('fog', b, { density: 0 }), 0, 0, 200, 200) < 1, 'density 0 makes no fog');
  ok(same(f, await run('fog', b, { color: '#ffffff', density: 80, height: 100, scale: 80, seed: 2 })), 'fog repeats'); ok(!same(f, await run('fog', b, { color: '#ffffff', density: 80, height: 100, scale: 80, seed: 3 })), 'fog changes with the seed');
  ok(px(await run('fog', flat(30, 30, [50, 50, 50], 0), { density: 100 }), 5, 25)[3] === 0, 'fog keeps transparent pixels transparent');
}
const streakSlope = img => { let sx = 0, sy = 0, n = 0; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4] > 40) { sx += x; sy += y; n++; } const mx = sx / n, my = sy / n; let c = 0, vx = 0, vy = 0; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4] > 40) { c += (x - mx) * (y - my); vx += (x - mx) ** 2; vy += (y - my) ** 2; } return { c: c / n, n }; };
{ // rain
  const b = flat(240, 200, [0, 0, 0]), r1 = await run('rain', b, { angle: 30, wet: 0, opacity: 100, color: '#ffffff', length: 12, density: 30, seed: 1 }), r2 = await run('rain', b, { angle: -30, wet: 0, opacity: 100, color: '#ffffff', length: 12, density: 30, seed: 1 }), r0 = await run('rain', b, { angle: 0, wet: 0, opacity: 100, color: '#ffffff', length: 12, density: 30, seed: 1 });
  const a = lean(r1), c = lean(r2), z = lean(r0);
  ok(a.n > 200 && a.dr > 4 * a.dl, `rain leaning right (+30) goes down-right (${a.dr} vs ${a.dl})`); ok(c.dl > 4 * c.dr, `rain leaning left (-30) goes down-left (${c.dl} vs ${c.dr})`); ok(z.dr < 0.3 * z.n && z.dl < 0.3 * z.n, 'straight rain has no lean');
  ok(lean(await run('rain', b, { angle: 0, wet: 0, opacity: 100, color: '#ffffff', length: 12, density: 80, seed: 1 })).n > z.n * 1.5, 'more density, more rain');
  ok(same(r1, await run('rain', b, { angle: 30, wet: 0, opacity: 100, color: '#ffffff', length: 12, density: 30, seed: 1 })), 'rain repeats'); ok(!same(r1, await run('rain', b, { angle: 30, wet: 0, opacity: 100, color: '#ffffff', length: 12, density: 30, seed: 2 })), 'rain changes with the seed');
  ok(mean(await run('rain', G, { density: 0, wet: 60 }), 0, 0, 200, 150) < 115, 'wet darkening darkens'); ok(same(await run('rain', G, { density: 0, wet: 0 }), G), 'no rain, no wet: nothing changes');
  ok(px(await run('rain', flat(60, 60, [0, 0, 0], 0), { density: 100, opacity: 100 }), 30, 30)[3] === 0, 'rain keeps transparent pixels transparent');
}
{ // snow
  const b = flat(240, 200, [0, 0, 0]), s = await run('snow', b, { density: 50, seed: 1 });
  const lit = img => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 100) n++; return n; };
  ok(lit(s) > 300 && lit(s) < 0.2 * 240 * 200, `snow flakes show (${lit(s)} bright pixels)`); ok(lit(await run('snow', b, { density: 100, seed: 1 })) > lit(s), 'more density, more flakes');
  ok(same(s, await run('snow', b, { density: 50, seed: 1 })), 'snow repeats'); ok(!same(s, await run('snow', b, { density: 50, seed: 2 })), 'snow changes with the seed');
  ok(same(await run('snow', b, { density: 0 }), b), 'density 0, no snow');
  const sizes = new Set(); { const bl = await run('snow', b, { density: 30, blur: 100, size: 60, seed: 4 }), sh = await run('snow', b, { density: 30, blur: 0, size: 60, seed: 4 }); let mb = 0, ms = 0; for (let i = 0; i < bl.data.length; i += 4) { mb = Math.max(mb, bl.data[i]); ms = Math.max(ms, sh.data[i]); } ok(ms > 200, 'sharp flakes are nearly white'); ok(!same(bl, sh), 'blurred flakes differ from sharp ones'); sizes.add(mb); }
  ok(px(await run('snow', flat(60, 60, [0, 0, 0], 0), { density: 100 }), 30, 30)[3] === 0, 'snow keeps transparent pixels transparent');
}
{ // border
  for (const style of ['solid', 'double', 'inner shadow']) {
    const r = await run('border', P, { style, width: 17, color: '#ff0000' });
    ok(r.width === P.width + 34 && r.height === P.height + 34, `border (${style}) adds exactly 2 x width`);
    ok(same({ width: P.width, height: P.height, data: new Uint8ClampedArray(P.data) }, P), 'border input unchanged');
    const o = px(r, 0, 0); ok(o[0] === 255 && o[1] === 0 && o[3] === 255, `border (${style}) corner is the border colour`);
    ok(mean(r, 17 + 60, 17 + 60, 17 + 70, 17 + 70) > 0, 'picture sits inside');
  }
  const s = await run('border', P, { style: 'solid', width: 10, color: '#00ff00' }); let same1 = true; for (let y = 0; y < P.height && same1; y++) for (let x = 0; x < P.width; x++) { const a = px(s, x + 10, y + 10), c = px(P, x, y); if (a[0] !== c[0] || a[1] !== c[1] || a[2] !== c[2]) { same1 = false; break; } }
  ok(same1, 'solid border leaves the picture pixels as they were');
  const dbl = await run('border', G, { style: 'double', width: 30, color: '#ff0000', color2: '#0000ff' }); ok(px(dbl, 15, 100).join() !== px(dbl, 5, 100).join() && px(dbl, 15, 100)[2] > 200, 'double border has a coloured gap line');
  const ish = await run('border', G, { style: 'inner shadow', width: 5, shadow: 20, color: '#ffffff' }); ok(px(ish, 5 + 0, 80)[0] < px(ish, 5 + 25, 80)[0] - 20, 'inner shadow darkens the picture edge');
  ok(same(await run('border', G, { width: 0 }), G), 'width 0 changes nothing');
  ok((await run('border', P, { width: 500 })).width === P.width + 1000, 'a very wide border still works');
}
{ // rounded corners
  const r = await run('rounded-corners', G, { radius: 20 });
  ok(px(r, 0, 0)[3] === 0 && px(r, 199, 0)[3] === 0 && px(r, 0, 149)[3] === 0 && px(r, 199, 149)[3] === 0, 'all four corner pixels are transparent');
  ok(px(r, 100, 75)[3] === 255 && px(r, 100, 0)[3] === 255 && px(r, 0, 75)[3] === 255, 'centre and edge middles stay opaque');
  ok(r.width === 200 && r.height === 150, 'size kept');
  const one = await run('rounded-corners', G, { radius: 20, topLeft: false }); ok(px(one, 0, 0)[3] === 255 && px(one, 199, 0)[3] === 0, 'a corner can be left square');
  const rad = 0.2 * 150; ok(px(r, Math.round(rad * (1 - Math.SQRT1_2)) + 1, Math.round(rad * (1 - Math.SQRT1_2)) + 1)[3] > 200, 'the curve follows a circle of the radius');
  ok(same(await run('rounded-corners', G, { radius: 0 }), G), 'radius 0 changes nothing'); const huge = await run('rounded-corners', G, { radius: 50 }); ok(px(huge, 100, 75)[3] === 255 && px(huge, 0, 0)[3] === 0, 'radius 50% makes a pill');
}
{ // instant photo frame
  const r = await run('instant-frame', G, { size: 8, bottom: 300, shadow: 0, paper: false, color: '#ffffff' });
  const side = Math.round(150 * 0.08), bot = Math.round(side * 3);
  ok(r.width === 200 + 2 * side && r.height === 150 + side + bot, `frame size: ${r.width}x${r.height}`);
  ok(px(r, 2, 2).slice(0, 3).every(v => v === 255), 'frame is white'); ok(px(r, side + 10, side + 10)[0] === 128, 'picture inside the frame');
  ok(px(r, 5, r.height - 3)[0] === 255 && r.height - side - 150 > 2 * side, 'bottom is wider than the sides');
  const sh = await run('instant-frame', G, { size: 8, bottom: 300, shadow: 80, paper: false });
  const M = (sh.width - r.width) / 2; ok(sh.width > r.width && px(sh, 0, 0)[3] < 10 && px(sh, Math.round(sh.width / 2), sh.height - M + 2)[3] > 20 && px(sh, Math.round(sh.width / 2), sh.height - M + 2)[3] > px(sh, Math.round(sh.width / 2), 2)[3], 'a shadow adds a soft transparent margin, darker below the frame');
  const pap = await run('instant-frame', G, { size: 8, shadow: 0, paper: true }); ok(new Set(Array.from({ length: 200 }, (_, i) => pap.data[(2 * pap.width + i) * 4])).size > 2, 'paper grain varies the frame');
}
{ // film strip
  const r = await run('film-strip', G, { size: 10, direction: 'horizontal', film: '#101010', holes: '#ffffff' }), band = 20;
  ok(r.width === 200 && r.height === 150 + 2 * band, `film strip adds the film borders (${r.height})`);
  let hole = 0, film = 0; for (let x = 0; x < 200; x++) { const v = r.data[((band / 2 | 0) * 200 + x) * 4]; if (v > 200) hole++; else if (v < 40) film++; }
  ok(hole > 30 && film > 30, `sprocket holes and film both seen in the border row (${hole} / ${film})`); ok(px(r, 100, band + 10)[0] === 128, 'picture between the borders');
  const v = await run('film-strip', G, { size: 10, direction: 'vertical' }); ok(v.height === 150 && v.width === 150 * 0 + 200 + 2 * Math.round(150 * 0.1), `vertical strip adds borders left and right (${v.width})`);
  const clear = await run('film-strip', G, { size: 10, clearHoles: true }); let tr = 0; for (let x = 0; x < 200; x++) if (clear.data[((band / 2 | 0) * 200 + x) * 4 + 3] === 0) tr++; ok(tr > 30, 'see-through holes are transparent');
}
{ // deckled edge
  const r = await run('deckled-edge', G, { depth: 6, seed: 1 });
  let edgeT = 0, tot = 0; for (let x = 0; x < 200; x++) { tot += 2; if (r.data[x * 4 + 3] < 255) edgeT++; if (r.data[((149 * 200) + x) * 4 + 3] < 255) edgeT++; }
  ok(edgeT > tot * 0.5, `the edge is torn (${edgeT}/${tot} edge pixels partly transparent)`); ok(px(r, 100, 75)[3] === 255 && px(r, 100, 20)[3] === 255, 'inside stays opaque');
  ok(same(r, await run('deckled-edge', G, { depth: 6, seed: 1 })), 'deckled edge repeats'); ok(!same(r, await run('deckled-edge', G, { depth: 6, seed: 2 })), 'deckled edge changes with the seed');
  ok(same(await run('deckled-edge', G, { depth: 0 }), G), 'depth 0 changes nothing');
  const fib = await run('deckled-edge', G, { depth: 6, seed: 1, fibers: true }); let pale = 0; for (let i = 0; i < fib.data.length; i += 4) if (fib.data[i + 3] > 200 && fib.data[i] > 150) pale++; ok(pale > 20, 'pale fibres appear along the tear');
}

// ---- every effect: input unchanged, alpha, 1x1, extreme params ----
const half = flat(24, 16, [90, 120, 200], 128); half.data.set([0, 0, 0, 0], 0);
const EXTREME = {
  'lighting-effects': [{ cone: 85, focus: 100, size: 300, intensity: 300, height: 150, bumps: 'burlap', bumpDepth: 100, shine: 100 }, { cone: 5, focus: 0, size: 5, height: 5, ambient: 0 }],
  'light-rays': [{ threshold: 0, length: 100, intensity: 400 }, { threshold: 254, length: 1 }], rainbow: [{ size: 300, thickness: 60 }, { size: 5, thickness: 2 }], fibers: [{ variance: 64, strength: 64 }, { variance: 1, strength: 1 }],
  'bokeh-lights': [{ count: 300, size: 40, softness: 100 }, { count: 1, size: 1, softness: 0 }], sparkles: [{ amount: 500, threshold: 0, size: 100 }, { amount: 1, size: 1 }],
  'water-reflection': [{ height: 100, ripples: 100, wavelength: 2, blur: 20 }, { height: 5, wavelength: 300 }], fog: [{ density: 100, height: 100, scale: 10 }, { density: 100, height: 1, scale: 1500 }],
  rain: [{ density: 100, length: 100, thickness: 8, angle: 360 }, { density: 100, length: 1, thickness: 0.3, angle: -360 }], snow: [{ density: 100, size: 100, blur: 100 }, { density: 100, size: 1 }],
  border: [{ width: 500, style: 'double' }, { width: 500, style: 'inner shadow', shadow: 200 }], 'rounded-corners': [{ radius: 50 }, { radius: 0.5 }],
  'instant-frame': [{ size: 30, bottom: 600, shadow: 100 }, { size: 1, bottom: 100 }], 'film-strip': [{ size: 30 }, { size: 2, direction: 'vertical' }], 'deckled-edge': [{ depth: 20, roughness: 100 }, { depth: 20, roughness: 1 }],
};
for (const id of IDS) {
  const meta = PACK_META.find(m => m.id === id), inCopy = new Uint8ClampedArray(half.data);
  const out = await run(id, half, {}); ok(half.data.every((v, i) => v === inCopy[i]), `${id}: input unchanged`);
  ok(out.data.length === out.width * out.height * 4 && Number.isFinite(out.data[0]), `${id}: gives a picture on semi-transparent input`);
  if (!meta.sizeChange) ok(out.width === 24 && out.height === 16, `${id}: keeps the size`); else ok(out.width >= 24 && out.height >= 16, `${id}: size change is never smaller`);
  ok(!meta.sizeChange || fx.list().find(m => m.id === id).sizeChange === true, `${id}: sizeChange is in the public list`);
  const one = flat(1, 1, [200, 100, 50]);
  for (const prm of [{}, ...(EXTREME[id] || [])]) {
    try { const o = await run(id, one, prm); ok(o.data.length === o.width * o.height * 4 && o.data.every(Number.isFinite), `${id}: 1x1 works ${JSON.stringify(prm).slice(0, 40)}`); } catch (e) { ok(false, `${id}: 1x1 ${JSON.stringify(prm)} threw ${e.message}`); }
    try { const t0 = performance.now(); const o = await run(id, P, prm); ok(o.data.every(Number.isFinite) && performance.now() - t0 < 20000, `${id}: extreme params ${JSON.stringify(prm).slice(0, 40)} finish`); } catch (e) { ok(false, `${id}: extreme ${JSON.stringify(prm)} threw ${e.message}`); }
  }
  const c = new AbortController(); c.abort(); let aborted = false; try { await run(id, P, {}, { signal: c.signal }); } catch (e) { aborted = e.name === 'AbortError'; } ok(aborted, `${id}: stops when cancelled`);
  const mask = new Uint8Array(24 * 16); const mk = meta.sizeChange ? null : await run(id, half, {}, { mask }); if (mk) ok(same(mk, half), `${id}: a mask of 0 leaves the picture as it was`);
  const sd = await run(id, P, { seed: 7 }), sd2 = await run(id, P, { seed: 7 }); ok(same(sd, sd2), `${id}: same params give the same picture`);
}
ok(P.data.every((v, i) => v === Pold[i]), 'test picture was never changed');

// ---- timing table (never fails) ----
if (!process.env.SCENE_QUICK) {
  const W = 4000, H = 3000, big = photo(W, H, 0), rows = [];
  for (const id of IDS) { const t0 = performance.now(); let o; try { o = await run(id, big, {}); } catch (e) { o = null; } rows.push([id, performance.now() - t0, o ? `${o.width}x${o.height}` : 'failed']); }
  const small = photo(1000, 700, 1), prev = [];
  for (const id of IDS) { const t0 = performance.now(); await run(id, small, {}); prev.push([id, performance.now() - t0]); }
  console.log('\nscene pack timing (defaults)\n  effect                4000x3000 s   1000x700 ms   preview flag');
  rows.forEach(([id, t, sz], i) => console.log(`  ${id.padEnd(20)} ${(t / 1000).toFixed(2).padStart(8)}   ${prev[i][1].toFixed(0).padStart(11)}   ${PACK_META.find(m => m.id === id).preview ? 'preview' : ''}   ${sz}${t > 1500 ? '   SLOW' : ''}`));
}

// ---- contact-sheet pictures ----
function png(img) {
  const { width: w, height: h, data: d } = img, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(d.buffer, d.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); const tb = Buffer.concat([Buffer.from(t), b]), c = Buffer.alloc(4); c.writeUInt32BE(crc(tb)); return Buffer.concat([l, tb, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
if (process.env.SCENE_SHEETS) {
  const dir = process.env.SCENE_SHEETS; mkdirSync(dir, { recursive: true });
  for (const v of [0, 1]) {
    const src = photo(480, 336, v); writeFileSync(`${dir}/src${v}.png`, png(src));
    for (const id of IDS) writeFileSync(`${dir}/v${v}-${id}.png`, png(await run(id, src, {})));
  }
  console.log('wrote sheet pictures to', dir);
}
console.log(`paint fx scene pack: ${IDS.length} effects; ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
