// Checks the shared procedural surfaces: repeatable, inside 0..1, real relief, a flat surface leaves the picture alone.
// Run: node visual-viewers/paint/fx/textures.test.mjs
import { texture, relief, TEXTURES } from './textures.mjs?v=3396e62b';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
for (const k of TEXTURES) for (const scale of [25, 100, 400]) {
  const a = texture(k, 97, 61, { scale, seed: 5 }), b = texture(k, 97, 61, { scale, seed: 5 });
  let mn = 1, mx = 0; for (const v of a) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  ok(a.length === 97 * 61, `${k}@${scale}: size`);
  ok(a.every((v, i) => v === b[i]), `${k}@${scale}: same seed gives the same surface`);
  ok(mn >= 0 && mx <= 1, `${k}@${scale}: heights inside 0..1`);
  ok(mx - mn > 0.1, `${k}@${scale}: has relief (${mn.toFixed(2)}..${mx.toFixed(2)})`);
}
ok(texture('sandstone', 50, 50, { seed: 1 }).some((v, i) => v !== texture('sandstone', 50, 50, { seed: 2 })[i]), 'another seed gives another surface');
ok(texture('brick', 1, 1).length === 1 && texture('nothing', 3, 3).length === 9, '1x1 and unknown kinds work');
const pic = { width: 8, height: 8, data: new Uint8ClampedArray(256).map((_, i) => (i % 4 === 3 ? 200 : 120)) };
const flat = relief(pic, new Float32Array(64).fill(0.4), { amount: 100, angle: 30 });
ok(flat.data.every((v, i) => v === pic.data[i]), 'a flat surface leaves the picture unchanged');
const lit = relief(pic, texture('brick', 8, 8, { scale: 10 }), { amount: 100 });
ok(lit.data.some((v, i) => v !== pic.data[i]) && lit.data.every((v, i) => i % 4 !== 3 || v === 200), 'relief shades colours and keeps alpha');
ok(pic.data.every(v => v === 120 || v === 200), 'relief leaves its input unchanged');
for (const k of TEXTURES) {                                   // relief keeps the average brightness of the picture
  const W = 160, H = 120, grey = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : 128)) };
  const out = relief(grey, texture(k, W, H, { seed: 2 }), { amount: 100, angle: 135 });
  let sum = 0; for (let i = 0; i < out.data.length; i += 4) sum += out.data[i];
  const mean = sum / (W * H); ok(Math.abs(mean - 128) < 6, `${k}: relief keeps the average brightness (${mean.toFixed(1)})`);
}
console.log(`paint fx textures: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
