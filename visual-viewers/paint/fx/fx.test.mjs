// Tests of the Paint filter library (node, no browser).
import * as fx from './index.mjs?v=de288e9c';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const eq = (a, b, msg) => ok(a === b, `${msg} (got ${a}, want ${b})`);
const near = (a, b, t, msg) => ok(Math.abs(a - b) <= t, `${msg} (got ${a}, want ${b} +-${t})`);
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const px = (im, x, y) => Array.from(im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 4));
const apply = async (id, im, p, o) => (await fx.get(id)).apply(im, p, o);
const photo = img(40, 30, (x, y) => [x * 6, y * 8, (x * 7 + y * 3) & 255, (x > 3 && x < 35 && y > 3 && y < 26) ? 255 : 160]);   // gradient with some transparency
const metas = fx.list();

// ---------- list / meta ----------
{
  ok(metas.length >= 55, 'at least 55 filters, got ' + metas.length);
  const ids = new Set(metas.map(m => m.id));
  eq(ids.size, metas.length, 'ids unique');
  const groups = ['Adjust', 'Blur', 'Sharpen', 'Noise', 'Distort', 'Stylize', 'Render', 'Edge', 'Light', 'Artistic', 'Sketch', 'Brush strokes', 'Texture', 'Comic', 'Pixelate', 'Photo looks', 'Lens', 'Glitch', 'Weather', 'Frame', 'Other'], types = ['number', 'int', 'angle', 'color', 'bool', 'choice', 'levels', 'point', 'text'];
  for (const m of metas) {
    ok(groups.includes(m.group), m.id + ' group');
    ok(typeof m.name === 'string' && m.name.length > 2 && /^[A-Z]/.test(m.name), m.id + ' name');
    ok(typeof m.preview === 'boolean', m.id + ' preview flag');
    const keys = new Set();
    for (const p of m.params) {
      ok(types.includes(p.type) && p.key && p.label && p.default !== undefined, m.id + '.' + p.key + ' param shape');
      ok(!keys.has(p.key), m.id + '.' + p.key + ' key unique'); keys.add(p.key);
      if (p.type === 'choice') ok(p.choices.includes(p.default), m.id + '.' + p.key + ' choice default');
      if (p.type === 'number' || p.type === 'int') ok(p.default >= p.min && p.default <= p.max, m.id + '.' + p.key + ' default in range');
    }
  }
  let thrown = false; try { await fx.get('no-such-filter'); } catch (e) { thrown = /not available/.test(e.message); }
  ok(thrown, 'unknown filter gives a friendly error');
  for (const need of ['levels', 'gaussian-blur', 'median', 'unsharp-mask', 'add-noise', 'twirl', 'clouds', 'drop-shadow', 'stroke', 'bevel-emboss', 'sobel-edges', 'lut-cube']) ok(ids.has(need), 'has ' + need);
}

// ---------- every filter: deterministic, pure, mask, 1x1, extreme values ----------
const hugeParams = m => { const p = {}; for (const d of m.params) if (d.type === 'number' || d.type === 'int') p[d.key] = d.max; return p; };
for (const m of metas) {
  const f = await fx.get(m.id), before = new Uint8ClampedArray(photo.data);
  const a = f.apply(photo, {}), b = f.apply(photo, {});
  ok(same(before, photo.data), m.id + ' leaves its input alone');
  ok(same(a.data, b.data), m.id + ' is deterministic');
  const grows = !!m.sizeChange, whole = r => r.width >= 1 && r.height >= 1 && r.data.length === r.width * r.height * 4;   // sizeChange effects (frames, enlarging) return another size
  ok(grows ? whole(a) : a.width === 40 && a.height === 30 && a.data.length === 40 * 30 * 4, m.id + (grows ? ' gives a whole picture' : ' keeps the size'));
  ok(a !== photo && a.data !== photo.data, m.id + ' returns a new picture');
  // mask: 0 = untouched, 255 = same as no mask, 128 = between (not for sizeChange effects: the library does not mask those)
  if (!grows) {
  const zero = f.apply(photo, {}, { mask: new Uint8Array(1200) });
  ok(same(zero.data, photo.data), m.id + ' mask 0 leaves the picture as it was');
  const full = f.apply(photo, {}, { mask: new Uint8Array(1200).fill(255) });
  ok(same(full.data, a.data), m.id + ' mask 255 equals no mask');
  const half = f.apply(photo, {}, { mask: new Uint8Array(1200).fill(128) });
  let between = true;
  for (let i = 0; i < a.data.length && between; i++) { const lo = Math.min(photo.data[i], a.data[i]) - 2, hi = Math.max(photo.data[i], a.data[i]) + 2; if (i % 4 !== 3 && (half.data[i] < lo || half.data[i] > hi) && photo.data[i + 3] > 0 && a.data[i + 3] > 0 && Math.abs(photo.data[i + 3] - a.data[i + 3]) < 4) between = false; }
  ok(between, m.id + ' half mask lands between source and result');
  }
  // tiny and extreme
  const one = img(1, 1, () => [200, 100, 50, 255]);
  for (const p of [{}, hugeParams(m), Object.fromEntries(m.params.filter(d => d.type === 'number' || d.type === 'int').map(d => [d.key, d.min]))]) {
    const t0 = Date.now();
    const r = f.apply(one, p), r2 = f.apply(img(7, 5, (x, y) => [x * 30, y * 40, 99, 255]), p);
    ok((grows ? whole(r) : r.width === 1 && r.height === 1 && r.data.length === 4) && !r.data.some(Number.isNaN), m.id + ' works on 1x1');
    ok(grows ? whole(r2) : r2.data.length === 140, m.id + ' works on 7x5 with extreme values');
    ok(Date.now() - t0 < 5000, m.id + ' extreme values do not hang (' + (Date.now() - t0) + ' ms)');
  }
  // fully transparent picture must not turn into NaN or colour; alpha stays 0 for filters that do not paint
  const clear = img(9, 9, () => [0, 0, 0, 0]), c = f.apply(clear, {});
  ok(grows ? whole(c) : c.data.length === 324, m.id + ' works on a transparent picture');
  const painters = new Set(['clouds', 'plasma', 'checkerboard', 'grid', 'lens-flare', 'difference-clouds', 'fibers']);   // effects that paint the whole layer
  if (!grows && !painters.has(m.id) && m.id !== 'bevel-emboss') ok(c.data.every((v, i) => i % 4 !== 3 || v === 0) || ['gradient-map', 'color-balance'].includes(m.id), m.id + ' keeps transparent pixels transparent');
}

// ---------- no colour bleeding and no dark edges ----------
{
  const half = img(20, 8, x => (x < 10 ? [0, 0, 0, 0] : [255, 0, 0, 255]));
  const flat = img(16, 12, () => [200, 100, 50, 255]);
  for (const [id, p] of [['gaussian-blur', { radius: 4 }], ['box-blur', { radius: 3 }], ['motion-blur', { angle: 30, distance: 12 }], ['motion-blur', { angle: 0, distance: 12 }], ['radial-blur', { amount: 40 }], ['surface-blur', { radius: 4, threshold: 30 }], ['unsharp-mask', { amount: 150, radius: 3 }]]) {
    const r = await apply(id, half, p);
    let bleed = 0, seen = 0;
    for (let i = 0; i < r.data.length; i += 4) if (r.data[i + 3] > 20) { seen++; if (r.data[i] < 240 || r.data[i + 1] > 15 || r.data[i + 2] > 15) bleed++; }
    ok(seen > 0 && bleed === 0, `${id} does not bleed black into the soft edge (${bleed} bad of ${seen})`);
    const e = await apply(id, flat, p);
    ok(e.data.every((v, i) => Math.abs(v - flat.data[i]) <= 1), `${id} keeps a flat picture flat (no dark edges)`);
  }
  for (const [id, p] of [['median', { radius: 3 }], ['lens-distortion', { amount: 50, zoom: 60 }], ['ripple', { amplitude: 20 }], ['twirl', { angle: 200 }], ['spherize', {}], ['polar-coordinates', {}], ['wave', {}], ['pinch', {}], ['crystallize', { size: 4 }], ['oil-paint', { radius: 3 }], ['diffuse', {}], ['high-pass', {}]]) {
    const e = await apply(id, flat, p);
    const base = id === 'high-pass' ? [128, 128, 128] : [200, 100, 50];
    ok(e.data.every((v, i) => i % 4 === 3 ? v === 255 : Math.abs(v - base[i % 4]) <= 2), `${id} keeps a flat picture flat`);
  }
}

// ---------- known patterns ----------
{
  // gaussian of a dot: symmetric, sums to the same energy, falls off
  const dot = img(41, 41, (x, y) => (x === 20 && y === 20 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  const g = await apply('gaussian-blur', dot, { radius: 3 });
  for (let k = 1; k < 10; k++) { near(px(g, 20 + k, 20)[0], px(g, 20 - k, 20)[0], 1, 'gaussian symmetric x ' + k); near(px(g, 20, 20 + k)[0], px(g, 20, 20 - k)[0], 1, 'gaussian symmetric y ' + k); near(px(g, 20 + k, 20)[0], px(g, 20, 20 + k)[0], 1, 'gaussian isotropic ' + k); }
  ok(px(g, 20, 20)[0] >= px(g, 21, 20)[0] && px(g, 21, 20)[0] >= px(g, 23, 20)[0] && px(g, 23, 20)[0] > px(g, 26, 20)[0] && px(g, 26, 20)[0] >= px(g, 30, 20)[0], 'gaussian falls off');
  let sum = 0; for (let i = 0; i < g.data.length; i += 4) sum += g.data[i];
  near(sum, 255, 255 * 0.12, 'gaussian keeps the energy of the dot');
  const peak = px(g, 20, 20)[0], expect = 255 / (2 * Math.PI * 9);
  near(peak, expect, expect * 0.25, 'gaussian peak matches 1/(2 pi sigma^2)');
  // huge radius
  const huge = await apply('gaussian-blur', photo, { radius: 1000 });
  ok(huge.data.every(v => v >= 0), 'gaussian huge radius ok');
  // box blur of the dot
  const bx = await apply('box-blur', dot, { radius: 2 });
  near(px(bx, 20, 20)[0], 255 / 25, 1, 'box blur centre');
  near(px(bx, 22, 22)[0], 255 / 25, 1, 'box blur corner');
  eq(px(bx, 23, 20)[0], 0, 'box blur stops at its radius');
  // motion blur along x
  const mb = await apply('motion-blur', dot, { angle: 0, distance: 10 });
  ok(px(mb, 24, 20)[0] > 0 && px(mb, 16, 20)[0] > 0 && px(mb, 20, 21)[0] === 0, 'motion blur smears along its angle only');
  const mb2 = await apply('motion-blur', dot, { angle: 45, distance: 12 });
  ok(px(mb2, 24, 16)[0] > 0 && px(mb2, 16, 24)[0] > 0 && px(mb2, 24, 24)[0] === 0, 'motion blur at 45 degrees smears up-right and down-left');
  // median removes a lone speck and keeps a step edge
  const speck = img(15, 15, (x, y) => (x === 7 && y === 7 ? [255, 255, 255, 255] : [10, 10, 10, 255]));
  eq(px(await apply('median', speck, { radius: 1 }), 7, 7)[0], 10, 'median removes a lone speck');
  const step = img(20, 6, x => (x < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const ms = await apply('median', step, { radius: 2 });
  ok(ms.data.every((v, i) => i % 4 === 3 || v === 0 || v === 255) && px(ms, 9, 3)[0] === 0 && px(ms, 10, 3)[0] === 255, 'median keeps a hard edge');
  // surface blur smooths noise but keeps a strong edge
  const nz = img(20, 20, (x, y) => { const e = x < 10 ? 40 : 200, n = ((x * 7 + y * 13) % 5) * 3; return [e + n, e + n, e + n, 255]; });
  const sb = await apply('surface-blur', nz, { radius: 4, threshold: 30 });
  ok(Math.abs(px(sb, 9, 10)[0] - px(sb, 10, 10)[0]) > 140, 'surface blur keeps the edge');
  // levels
  const grey = (v) => img(1, 1, () => [v, v, v, 255]);
  const lv = async (v, rgb) => px(await apply('levels', grey(v), { rgb: { inBlack: 50, inWhite: 200, gamma: 1, outBlack: 0, outWhite: 255, ...rgb } }), 0, 0)[0];
  eq(await lv(50), 0, 'levels input black'); eq(await lv(200), 255, 'levels input white'); near(await lv(125), 127.5, 1, 'levels middle'); eq(await lv(10), 0, 'levels clips below'); eq(await lv(250), 255, 'levels clips above');
  near(await lv(125, { gamma: 2 }), 255 * Math.sqrt(0.5), 1.5, 'levels gamma 2 lifts the middle');
  near(await lv(125, { outBlack: 100, outWhite: 200 }), 150, 1.5, 'levels output range');
  const lc = px(await apply('levels', img(1, 1, () => [100, 100, 100, 255]), { red: { inBlack: 0, inWhite: 100, gamma: 1, outBlack: 0, outWhite: 255 } }), 0, 0);
  eq(lc[0], 255, 'levels single channel maps red'); eq(lc[1], 100, 'levels single channel leaves green');
  // threshold / posterize / channel mixer / black white / gradient map / photo filter
  const th = await apply('threshold', img(2, 1, x => (x ? [130, 130, 130, 255] : [120, 120, 120, 255])), { level: 128 });
  ok(px(th, 0, 0)[0] === 0 && px(th, 1, 0)[0] === 255, 'threshold splits at the level');
  const po = await apply('posterize', img(4, 1, x => [x * 80, x * 80, x * 80, 255]), { levels: 2 });
  ok([0, 1, 2, 3].every(x => px(po, x, 0)[0] === (x * 80 >= 128 ? 255 : 0)), 'posterize to 2 levels');
  const cm = await apply('channel-mixer', img(1, 1, () => [200, 100, 50, 255]), { rr: 0, rg: 0, rb: 100, gg: 0, gr: 100, bb: 100 });
  eq(px(cm, 0, 0).slice(0, 3).join(), '50,200,50', 'channel mixer swaps channels');
  const mono = await apply('channel-mixer', img(1, 1, () => [200, 100, 50, 255]), { rr: 30, rg: 59, rb: 11, mono: true });
  near(px(mono, 0, 0)[0], 0.3 * 200 + 0.59 * 100 + 0.11 * 50, 1.5, 'channel mixer monochrome'); eq(px(mono, 0, 0)[1], px(mono, 0, 0)[0], 'mono is grey');
  const bw = await apply('black-white', img(3, 1, x => [[255, 0, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255]][x]), {});
  eq(px(bw, 0, 0)[0], 102, 'black and white: red uses the red weight'); eq(px(bw, 1, 0)[0], 51, 'black and white: blue uses the blue weight'); eq(px(bw, 2, 0)[0], 255, 'black and white: white stays white');
  const bw2 = await apply('black-white', img(1, 1, () => [255, 0, 0, 255]), { reds: 100 }); eq(px(bw2, 0, 0)[0], 255, 'black and white weights are adjustable');
  const gm = await apply('gradient-map', img(3, 1, x => [[0, 0, 0, 255], [128, 128, 128, 255], [255, 255, 255, 255]][x]), { from: '#ff0000', to: '#0000ff' });
  eq(px(gm, 0, 0).slice(0, 3).join(), '255,0,0', 'gradient map shadows'); eq(px(gm, 2, 0).slice(0, 3).join(), '0,0,255', 'gradient map highlights'); near(px(gm, 1, 0)[0], 127, 2, 'gradient map middle');
  const pf = await apply('photo-filter', grey(100), { color: '#ff0000', density: 100, preserveLuma: false }); ok(px(pf, 0, 0)[0] > 90 && px(pf, 0, 0)[1] === 0, 'photo filter tints');
  const rc = await apply('replace-color', img(2, 1, x => (x ? [0, 0, 255, 255] : [255, 0, 0, 255])), { from: '#ff0000', tolerance: 20, hue: 120 });
  ok(px(rc, 0, 0)[1] > 200 && px(rc, 0, 0)[0] < 30 && px(rc, 1, 0).join() === '0,0,255,255', 'replace colour shifts only the chosen colour');
  // auto levels / contrast / equalize
  const dull = img(16, 1, x => [80 + x * 4, 80 + x * 4, 80 + x * 4, 255]);
  const al = await apply('auto-levels', dull, { clip: 0 }); eq(px(al, 0, 0)[0], 0, 'auto levels black'); eq(px(al, 15, 0)[0], 255, 'auto levels white');
  const ac = await apply('auto-contrast', dull, { clip: 0 }); eq(px(ac, 0, 0)[0], 0, 'auto contrast black'); eq(px(ac, 15, 0)[0], 255, 'auto contrast white');
  const tint = img(8, 1, x => [90 + x * 10, 60 + x * 10, 60 + x * 10, 255]);
  const acl = await apply('auto-color', tint, { clip: 0 }); ok(px(acl, 0, 0)[0] === 0 && px(acl, 7, 0)[0] === 255, 'auto colour stretches every channel');
  const eqz = await apply('equalize', img(8, 1, x => [100 + x, 100 + x, 100 + x, 255]), { mode: 'each colour' }); ok(px(eqz, 0, 0)[0] === 0 && px(eqz, 7, 0)[0] === 255, 'equalize spreads a narrow range');
  // colour balance
  const cbp = await apply('color-balance', grey(128), { midtonesCR: 100, preserveLuma: false }); ok(px(cbp, 0, 0)[0] > 128 + 40, 'colour balance pushes midtones to red');
  const cbs = await apply('color-balance', grey(250), { shadowsCR: 100 }); ok(Math.abs(px(cbs, 0, 0)[0] - 250) <= 3, 'colour balance shadows leave highlights alone');
  const cbl = await apply('color-balance', grey(128), { midtonesCR: 100, preserveLuma: true }); near(0.299 * px(cbl, 0, 0)[0] + 0.587 * px(cbl, 0, 0)[1] + 0.114 * px(cbl, 0, 0)[2], 128, 3, 'colour balance can keep brightness');
  // LUT
  const lines = []; for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${r} ${g} ${b}`);
  const identity = 'TITLE "id"\nLUT_3D_SIZE 2\n' + lines.join('\n');
  const li = await apply('lut-cube', photo, { cube: identity }); ok(li.data.every((v, i) => Math.abs(v - photo.data[i]) <= 1), 'identity .cube changes nothing');
  const swap = 'LUT_3D_SIZE 2\n' + lines.map(l => l.split(' ').reverse().join(' ')).join('\n');
  const ls = await apply('lut-cube', img(1, 1, () => [255, 0, 0, 255]), { cube: swap }); eq(px(ls, 0, 0).slice(0, 3).join(), '0,0,255', 'swap .cube maps red to blue');
  const l1 = await apply('lut-cube', img(1, 1, () => [128, 128, 128, 255]), { cube: 'LUT_1D_SIZE 2\n1 1 1\n0 0 0' }); near(px(l1, 0, 0)[0], 127, 1, '1D .cube inverts');
  ok(same((await apply('lut-cube', photo, { cube: 'garbage' })).data, photo.data), 'a broken .cube leaves the picture alone');
  // sharpen
  const edge = img(20, 1, x => (x < 10 ? [100, 100, 100, 255] : [150, 150, 150, 255]));
  const us = await apply('unsharp-mask', edge, { amount: 200, radius: 2, threshold: 0 });
  ok(px(us, 9, 0)[0] < 100 && px(us, 10, 0)[0] > 150, 'unsharp mask overshoots at an edge');
  const ust = await apply('unsharp-mask', edge, { amount: 200, radius: 2, threshold: 200 }); ok(same(ust.data, edge.data), 'unsharp threshold protects soft detail');
  const hp = await apply('high-pass', edge, { radius: 2 }); ok(Math.abs(px(hp, 2, 0)[0] - 128) <= 1 && px(hp, 10, 0)[0] > 128 && px(hp, 9, 0)[0] < 128, 'high pass is grey on flats');
  // noise
  const flat = img(30, 30, () => [128, 128, 128, 255]);
  const n1 = await apply('add-noise', flat, { amount: 30, seed: 5 }), n2 = await apply('add-noise', flat, { amount: 30, seed: 5 }), n3 = await apply('add-noise', flat, { amount: 30, seed: 6 });
  ok(same(n1.data, n2.data) && !same(n1.data, n3.data), 'noise repeats with the same seed, differs with another');
  let m = 0, v = 0, cnt = 0; for (let i = 0; i < n1.data.length; i += 4) { m += n1.data[i]; cnt++; } m /= cnt; for (let i = 0; i < n1.data.length; i += 4) v += (n1.data[i] - m) ** 2;
  near(m, 128, 3, 'noise keeps the average'); ok(Math.sqrt(v / cnt) > 4, 'noise has spread');
  const nm = await apply('add-noise', flat, { amount: 30, mono: true, seed: 1 }); ok(nm.data.every((x, i) => i % 4 === 3 || x === nm.data[i - (i % 4)]), 'grey noise is the same in every channel');
  const nu = await apply('add-noise', flat, { amount: 50, distribution: 'uniform', seed: 1 }); ok(nu.data.some((x, i) => i % 4 === 0 && x !== 128), 'uniform noise works');
  const dust = img(21, 21, (x, y) => (x === 10 && y === 10 ? [255, 255, 255, 255] : [50, 50, 50, 255]));
  eq(px(await apply('dust-scratches', dust, { radius: 2, threshold: 20 }), 10, 10)[0], 50, 'dust and scratches removes the speck');
  eq(px(await apply('dust-scratches', dust, { radius: 2, threshold: 250 }), 10, 10)[0], 255, 'dust and scratches threshold keeps weaker marks');
  eq(px(await apply('despeckle', dust, { sensitivity: 80 }), 10, 10)[0], 50, 'despeckle removes the speck');
  const noisy = await apply('add-noise', flat, { amount: 60, seed: 3 }), rn = await apply('reduce-noise', noisy, { strength: 80, detail: 0, colorNoise: 0 });
  const sd = im => { let m = 0, c = 0, s = 0; for (let i = 0; i < im.data.length; i += 4) { m += im.data[i]; c++; } m /= c; for (let i = 0; i < im.data.length; i += 4) s += (im.data[i] - m) ** 2; return Math.sqrt(s / c); };
  ok(sd(rn) < sd(noisy) * 0.7, 'reduce noise lowers the spread');
  // distort
  const stripes = img(30, 30, (x, y) => (x % 6 < 3 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  ok(same((await apply('ripple', stripes, { amplitude: 0 })).data, stripes.data), 'ripple of size 0 changes nothing');
  ok(same((await apply('twirl', stripes, { angle: 0 })).data, stripes.data), 'twirl of 0 changes nothing');
  ok(same((await apply('pinch', stripes, { amount: 0 })).data, stripes.data), 'pinch of 0 changes nothing');
  ok(same((await apply('lens-distortion', stripes, { amount: 0, zoom: 100 })).data, stripes.data), 'lens distortion of 0 changes nothing');
  ok(same((await apply('wave', stripes, { ampX: 0, ampY: 0 })).data, stripes.data), 'wave of 0 changes nothing');
  const tw = await apply('twirl', stripes, { angle: 180, radius: 100 }); ok(!same(tw.data, stripes.data) && same(Array.from(px(tw, 0, 0)), Array.from(px(stripes, 0, 0))), 'twirl moves the middle, not the far corner');
  const rp = await apply('ripple', stripes, { amplitude: 6, wavelength: 20 }); ok(!same(rp.data, stripes.data), 'ripple moves pixels');
  const sp = await apply('spherize', stripes, { amount: 100 }); ok(!same(sp.data, stripes.data) && same(px(sp, 0, 0), px(stripes, 0, 0)), 'spherize works inside a circle only');
  const pc = await apply('polar-coordinates', stripes, { mode: 'rectangular to polar' }), pc2 = await apply('polar-coordinates', stripes, { mode: 'polar to rectangular' }); ok(!same(pc.data, pc2.data), 'polar both ways differ');
  const dd = await apply('diffuse', stripes, { distance: 4, seed: 2 }), dd2 = await apply('diffuse', stripes, { distance: 4, seed: 3 }); ok(!same(dd.data, dd2.data), 'diffuse follows its seed');
  // stylize
  const flat128 = img(10, 10, () => [90, 120, 30, 255]);
  const em = await apply('emboss', flat128, {}); ok(em.data.every((v, i) => i % 4 === 3 || v === 128), 'emboss of a flat picture is mid grey');
  const vstep = img(20, 20, x => (x < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const emb = await apply('emboss', vstep, { angle: 0 }); ok(px(emb, 10, 5)[0] > 150 && px(emb, 3, 5)[0] === 128, 'emboss reacts to an edge only');
  const se = await apply('sobel-edges', vstep, {}); ok(px(se, 10, 5)[0] > 200 && px(se, 3, 5)[0] === 0 && px(se, 16, 5)[0] === 0, 'sobel finds the edge');
  const seh = await apply('sobel-edges', vstep, { direction: 'horizontal' }); eq(px(seh, 10, 5)[0], 0, 'sobel horizontal ignores a vertical edge');
  const sev = await apply('sobel-edges', vstep, { direction: 'vertical' }); ok(px(sev, 10, 5)[0] > 200, 'sobel vertical sees it');
  const sei = await apply('sobel-edges', vstep, { invert: true }); eq(px(sei, 3, 5)[0], 255, 'sobel inverted is white on flats');
  const le = await apply('laplace-edges', vstep, {}); ok(px(le, 10, 5)[0] > 100 && px(le, 3, 5)[0] === 0, 'laplace finds the edge');
  const fe = await apply('find-edges', vstep, {}); ok(px(fe, 3, 5)[0] === 255 && px(fe, 10, 5)[0] < 100, 'find edges: white flats, dark lines');
  const ge = await apply('glowing-edges', vstep, {}); ok(px(ge, 10, 5)[0] > 100 && px(ge, 3, 5)[0] === 0, 'glowing edges are bright on black');
  const so = await apply('solarize', img(2, 1, x => (x ? [200, 200, 200, 255] : [50, 50, 50, 255])), { threshold: 128 }); ok(px(so, 0, 0)[0] === 50 && px(so, 1, 0)[0] === 55, 'solarize inverts above the threshold');
  const cr = await apply('crystallize', photo, { size: 8, seed: 1 }), cr2 = await apply('crystallize', photo, { size: 8, seed: 2 }); ok(!same(cr.data, cr2.data), 'crystallize follows its seed');
  const crd = new Set(); for (let i = 0; i < cr.data.length; i += 4) crd.add(cr.data[i] + ',' + cr.data[i + 1] + ',' + cr.data[i + 2]); ok(crd.size < 40 * 30 / 4, 'crystallize makes few flat cells (' + crd.size + ')');
  const op = await apply('oil-paint', vstep, { radius: 3, detail: 0 }); ok(px(op, 3, 5)[0] === 0 && px(op, 16, 5)[0] === 255 && px(op, 9, 5)[0] === 0 && px(op, 10, 5)[0] === 255, 'oil paint keeps a hard edge');
  const wi = await apply('wind', vstep, { direction: 'left', length: 6, sensitivity: 20, seed: 1 }); ok(px(wi, 13, 5)[0] === 255 && px(wi, 8, 5)[0] === 0, 'wind streaks away from the edge');
  const ti = await apply('tiles', photo, { count: 4, offset: 30, seed: 1 }); ok(!same(ti.data, photo.data), 'tiles shift pieces');
  // render
  const cl1 = await apply('clouds', flat, { seed: 1, scale: 30 }), cl2 = await apply('clouds', flat, { seed: 1, scale: 30 }), cl3 = await apply('clouds', flat, { seed: 2, scale: 30 });
  ok(same(cl1.data, cl2.data) && !same(cl1.data, cl3.data), 'clouds repeat with the seed');
  ok(cl1.data.every((v, i) => i % 4 === 3 ? v === 255 : v >= 0 && v <= 255) && new Set(Array.from(cl1.data).filter((v, i) => i % 4 === 0)).size > 10, 'clouds have many tones');
  const clc = await apply('clouds', flat, { seed: 1, fg: '#ff0000', bg: '#ff0000' }); ok(clc.data.every((v, i) => [255, 0, 0, 255][i % 4] === v), 'clouds use the chosen colours');
  const dc = await apply('difference-clouds', flat, { seed: 1 }); ok(!same(dc.data, flat.data), 'difference clouds change the picture');
  const pl = await apply('plasma', flat, { seed: 1 }); ok(new Set(Array.from(pl.data)).size > 30, 'plasma is colourful');
  const cbd = await apply('checkerboard', img(8, 8, () => [0, 0, 0, 255]), { size: 2, color1: '#ffffff', color2: '#ff0000', opacity: 100 });
  eq(px(cbd, 0, 0).join(), '255,255,255,255', 'checkerboard first square'); eq(px(cbd, 2, 0).join(), '255,0,0,255', 'checkerboard second square'); eq(px(cbd, 2, 2).join(), '255,255,255,255', 'checkerboard next row');
  const cbt = await apply('checkerboard', img(4, 4, () => [0, 0, 0, 0]), { size: 2, color1: '#ffffff', color2: '#ff0000', opacity: 50 }); near(px(cbt, 0, 0)[3], 128, 1, 'checkerboard opacity over transparency');
  const gr = await apply('grid', img(10, 10, () => [255, 255, 255, 255]), { size: 5, line: 1, color: '#000000', opacity: 100 }); eq(px(gr, 0, 3)[0], 0, 'grid line'); eq(px(gr, 2, 3)[0], 255, 'grid cell'); eq(px(gr, 7, 5)[0], 0, 'grid second line');
  const lf = await apply('lens-flare', img(40, 40, () => [0, 0, 0, 255]), { center: { x: 0.25, y: 0.25 } }); ok(px(lf, 10, 10)[0] > 150 && px(lf, 39, 0)[0] < px(lf, 10, 10)[0], 'lens flare is brightest at its centre');
  // layer effects
  const sq = img(40, 40, (x, y) => (x >= 12 && x < 28 && y >= 12 && y < 28 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const ds = await apply('drop-shadow', sq, { color: '#000000', opacity: 100, angle: 45, distance: 6, size: 0 });
  eq(px(ds, 20, 20).join(), '255,0,0,255', 'drop shadow keeps the layer on top'); ok(px(ds, 30, 30)[3] === 255 && px(ds, 33, 33)[3] === 0 && px(ds, 28, 30)[3] > 200 && px(ds, 10, 10)[3] === 0, 'drop shadow lies down-right (angle 45)');
  const dsb = await apply('drop-shadow', sq, { color: '#00ff00', opacity: 80, angle: 0, distance: 0, size: 8 }); ok(px(dsb, 30, 20)[3] > 20 && px(dsb, 30, 20)[3] < 200 && px(dsb, 30, 20)[1] === 255 && px(dsb, 30, 20)[0] === 0, 'soft shadow is coloured and partly see-through');
  ok(px(dsb, 20, 3)[3] === 0 || px(dsb, 20, 3)[3] < px(dsb, 20, 10)[3], 'soft shadow fades with distance');
  const ig = await apply('outer-glow', sq, { color: '#ffff00', size: 6, opacity: 100 }); ok(px(ig, 11, 20)[3] > 60 && px(ig, 8, 20)[3] < px(ig, 11, 20)[3] && px(ig, 20, 20).join() === '255,0,0,255' && px(ig, 1, 1)[3] === 0, 'outer glow surrounds the layer');
  const ins = await apply('inner-shadow', sq, { color: '#000000', opacity: 100, angle: 45, distance: 3, size: 0 });
  ok(px(ins, 20, 20).join() === '255,0,0,255' && px(ins, 12, 12)[0] < 50 && px(ins, 27, 27)[0] === 255 && px(ins, 5, 5)[3] === 0, 'inner shadow darkens the near edge, stays inside the layer');
  const ing = await apply('inner-glow', sq, { color: '#ffffff', opacity: 100, size: 6, source: 'edge' }); ok(px(ing, 12, 20)[1] > 100 && px(ing, 20, 20)[1] < px(ing, 12, 20)[1] && px(ing, 5, 5)[3] === 0, 'inner glow is strongest at the edge');
  const stO = await apply('stroke', sq, { color: '#0000ff', size: 3, position: 'outside', opacity: 100 }), stI = await apply('stroke', sq, { color: '#0000ff', size: 3, position: 'inside', opacity: 100 }), stC = await apply('stroke', sq, { color: '#0000ff', size: 4, position: 'center', opacity: 100 });
  ok(px(stO, 10, 20).join() === '0,0,255,255' && px(stO, 8, 20)[3] === 0 && px(stO, 13, 20).join() === '255,0,0,255', 'stroke outside');
  ok(px(stI, 13, 20).join() === '0,0,255,255' && px(stI, 15, 20).join() === '255,0,0,255' && px(stI, 10, 20)[3] === 0, 'stroke inside');
  ok(px(stC, 11, 20).join() === '0,0,255,255' && px(stC, 13, 20).join() === '0,0,255,255' && px(stC, 9, 20)[3] === 0, 'stroke centre');
  const bv = await apply('bevel-emboss', sq, { size: 4, depth: 100, angle: 135, altitude: 30 }); ok(px(bv, 20, 20).join() === '255,0,0,255' && !same(bv.data, sq.data) && px(bv, 5, 5)[3] === 0, 'bevel shades the edges only');
  const m1 = fx.margin('drop-shadow', { angle: 45, distance: 10, size: 5 }); ok(m1.right > m1.left && m1.bottom > m1.top && m1.left >= 0, 'margin tells where the shadow reaches');
  eq(fx.margin('levels', {}).left, 0, 'margin of a plain filter is zero');
}


// ---------- bands: processing in strips gives exactly the same pixels as the whole picture ----------
{
  const { STRIP } = await import('./strips.mjs?v=89dc21cd');
  const tall = img(37, 150, (x, y) => { const inside = Math.hypot(x - 18, y - 70) < 14 || (x > 5 && x < 12 && y > 100 && y < 140); return [x * 6 + (y & 7) * 3, (y * 3) & 255, ((x ^ y) * 5) & 255, inside ? 255 : (x + y) % 11 === 0 ? 120 : 0]; });
  const variants = { 'gaussian-blur': [{ radius: 7 }, { radius: 0.5 }], 'box-blur': [{ radius: 9 }], 'unsharp-mask': [{ radius: 4, amount: 200 }], 'high-pass': [{ radius: 6 }], 'reduce-noise': [{}, { strength: 90 }], 'dust-scratches': [{ radius: 5 }], emboss: [{ height: 9 }], 'glowing-edges': [{ width: 6, smoothness: 9 }], 'drop-shadow': [{ distance: 12, size: 8, spread: 50 }, { angle: 300, distance: 9, size: 5, spread: -50 }], 'inner-shadow': [{ distance: 6, size: 6 }], 'outer-glow': [{ size: 9, spread: 4 }], 'inner-glow': [{ size: 8 }, { size: 8, source: 'center' }], stroke: [{ size: 5, position: 'center' }, { size: 6, position: 'inside' }], 'bevel-emboss': [{ size: 9 }] };
  let n = 0;
  for (const id of Object.keys(STRIP)) {
    const f = await fx.get(id);
    for (const p of variants[id] || [{}]) {
      const whole = f.apply(tall, p, { memoryBudget: 1e12 });
      for (const rows of [16, 40]) {
        const prog = []; const bands = f.apply(tall, p, { stripRows: rows, onProgress: v => prog.push(v) });
        ok(same(whole.data, bands.data), `${id} ${JSON.stringify(p)} in bands of ${rows} rows gives the same pixels`); n++;
        ok(prog.length > 3 && prog[prog.length - 1] === 1, id + ' reports progress per band');
      }
    }
    const ac = new AbortController(); ac.abort(); let stopped = false; try { f.apply(tall, {}, { stripRows: 16, signal: ac.signal }); } catch (e) { stopped = e.name === 'AbortError'; } ok(stopped, id + ' stops between bands');
  }
  ok(n >= 25, 'band equality tried ' + n);
  const small = await apply('gaussian-blur', tall, { radius: 5 }, { memoryBudget: 20000 }); ok(same(small.data, (await apply('gaussian-blur', tall, { radius: 5 })).data), 'a tiny memory budget still gives the same pixels');
  // motion blur: any angle, a flat picture stays flat, a dot becomes a line along the angle
  const dotp = img(61, 61, (x, y) => (x === 30 && y === 30 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  for (const ang of [0, 20, 45, 70, 90, 135, 200, 315]) {
    const r = await apply('motion-blur', dotp, { angle: ang, distance: 24 });
    const rad = ang * Math.PI / 180, ex = 30 + Math.cos(rad) * 8, ey = 30 - Math.sin(rad) * 8, ox = 30 - Math.cos(rad) * 8, oy = 30 + Math.sin(rad) * 8;
    ok(px(r, Math.round(ex), Math.round(ey))[0] > 0 && px(r, Math.round(ox), Math.round(oy))[0] > 0, `motion blur at ${ang} degrees smears along its angle`);
    const side = px(r, Math.round(30 + Math.sin(rad) * 8), Math.round(30 + Math.cos(rad) * 8))[0]; ok(side === 0, `motion blur at ${ang} degrees does not smear across`);
    let e = 0; for (let i = 0; i < r.data.length; i += 4) e += r.data[i]; near(e, 255, 40, `motion blur at ${ang} keeps the energy`);
  }
}

// ---------- histogram ----------
{
  const im = img(4, 1, x => [[0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 128], [10, 20, 30, 0]][x]);
  const h = fx.histogram(im);
  ok(h.r instanceof Uint32Array && h.r.length === 256 && h.luma.length === 256 && h.a.length === 256, 'histogram arrays');
  eq(h.r[0], 1, 'histogram red 0'); eq(h.r[255], 2, 'histogram red 255'); eq(h.g[0], 2, 'histogram green'); eq(h.a[255], 2, 'histogram alpha 255'); eq(h.a[128], 1, 'histogram alpha 128'); eq(h.a[0], 1, 'histogram alpha 0');
  eq(h.luma[0], 1, 'histogram luma black'); eq(h.luma[255], 1, 'histogram luma white'); eq(h.luma[76], 1, 'histogram luma red'); eq(h.luma[18], 1, 'histogram luma of 10,20,30');
  const total = a => a.reduce((s, v) => s + v, 0); eq(total(h.r), 4, 'histogram counts every pixel');
  const hm = fx.histogram(im, new Uint8Array([255, 0, 128, 0])); eq(total(hm.r), 2, 'histogram mask skips masked-out pixels'); eq(hm.r[255], 1, 'histogram mask keeps the others');
}

// ---------- run(): main thread, then a real worker ----------
{
  const progress = []; const r = await fx.run('gaussian-blur', photo, { radius: 3 }, { onProgress: p => progress.push(p) });
  const direct = await apply('gaussian-blur', photo, { radius: 3 });
  ok(same(r.data, direct.data), 'run() on the main thread gives the same pixels as apply()');
  ok(progress.length > 0 && progress[progress.length - 1] === 1, 'run() reports progress up to 1');
  let aborted = false; const ac = new AbortController(); ac.abort(); try { await fx.run('median', photo, {}, { signal: ac.signal }); } catch (e) { aborted = e.name === 'AbortError'; } ok(aborted, 'run() with a cancelled signal stops');
  const rm = await fx.run('threshold', photo, { level: 100 }, { mask: new Uint8Array(1200).fill(0) }); ok(same(rm.data, photo.data), 'run() honours the mask');

  // worker through node:worker_threads, wrapped like a browser Worker
  const here = path.dirname(fileURLToPath(import.meta.url)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paintfx-'));
  const boot = path.join(tmp, 'boot.mjs'); fs.writeFileSync(boot, `import ${JSON.stringify(path.join(here, 'worker.js'))};\n`);
  const adapter = () => {
    const w = new Worker(boot), map = new Map();
    return {
      postMessage: (m, t) => w.postMessage(m, t),
      addEventListener: (t, fn) => { const h = t === 'message' ? d => fn({ data: d }) : e => fn(e); map.set(fn, h); w.on(t, h); },
      removeEventListener: (t, fn) => { const h = map.get(fn); if (h) w.off(t, h); },
      terminate: () => w.terminate(),
    };
  };
  fx.useWorkerFactory(adapter);
  const src = new Uint8ClampedArray(photo.data);
  const prog = []; const wr = await fx.run('unsharp-mask', photo, { amount: 120, radius: 2 }, { onProgress: p => prog.push(p) });
  ok(same(wr.data, (await apply('unsharp-mask', photo, { amount: 120, radius: 2 })).data), 'worker gives the same pixels as the main thread');
  ok(same(photo.data, src), 'worker path leaves the caller\'s picture usable and unchanged');
  const wm = await fx.run('invert-not-there-' + 'x', photo, {}).catch(e => e); ok(wm instanceof Error && !/at /.test(wm.message), 'worker error is a friendly message');
  const mk = new Uint8Array(1200).fill(0); for (let i = 0; i < 600; i++) mk[i] = 255;
  const wmk = await fx.run('threshold', photo, { level: 50 }, { mask: mk }); const dmk = await apply('threshold', photo, { level: 50 }, { mask: mk }); ok(same(wmk.data, dmk.data), 'worker honours the mask');
  const big = img(1500, 1500, (x, y) => [x & 255, y & 255, (x + y) & 255, 255]);
  const ctl = new AbortController(); const t0 = Date.now(); const pr = fx.run('median', big, { radius: 20 }, { signal: ctl.signal }); setTimeout(() => ctl.abort(), 150);
  let ab = false; try { await pr; } catch (e) { ab = e.name === 'AbortError'; } ok(ab && Date.now() - t0 < 4000, 'a running worker job can be cancelled (' + (Date.now() - t0) + ' ms)');
  const again = await fx.run('threshold', photo, { level: 100 }); ok(again.data.length === photo.data.length, 'a new worker starts after a cancel');

  // cancelling one run never ends the others (several runs at once share one worker; a hang shows as a time-out)
  const within = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(new Error('timed out')), ms))]);
  const want = async (id, im, p) => (await apply(id, im, p)).data;
  {
    // a waiting run is cancelled: the running one still finishes with the right pixels
    const ctlB = new AbortController();
    const pa = fx.run('median', photo, { radius: 3 }), pb = fx.run('posterize', photo, { levels: 4 }, { signal: ctlB.signal });
    ctlB.abort();
    const both = await within(Promise.all([pa.catch(e => e), pb.catch(e => e)]), 8000), [ra, rb] = Array.isArray(both) ? both : [both, null];
    ok(rb && rb.name === 'AbortError', 'a waiting run can be cancelled');
    ok(ra && ra.data && same(ra.data, await want('median', photo, { radius: 3 })), 'cancelling a waiting run leaves the running run alone (' + (ra && ra.message || 'done') + ')');
  }
  {
    // the running run is cancelled: the waiting runs still finish, each with its own progress and the right pixels
    const ctlA = new AbortController(), progB = [], progA = [];
    const pa = fx.run('median', big, { radius: 20 }, { signal: ctlA.signal, onProgress: p => progA.push(p) });
    const pb = fx.run('unsharp-mask', photo, { amount: 120, radius: 2 }, { onProgress: p => progB.push(p) });
    const pc = fx.run('threshold', photo, { level: 90 });
    setTimeout(() => ctlA.abort(), 150);
    const t1 = Date.now(), all = await within(Promise.all([pa.catch(e => e), pb.catch(e => e), pc.catch(e => e)]), 15000);
    ok(Array.isArray(all), 'no run is left hanging after a cancel (' + (Date.now() - t1) + ' ms)');
    if (Array.isArray(all)) {
      const [ra, rb, rc] = all;
      ok(ra && ra.name === 'AbortError', 'the cancelled run says it was cancelled');
      ok(rb && rb.data && same(rb.data, await want('unsharp-mask', photo, { amount: 120, radius: 2 })), 'a run waiting behind a cancelled one finishes with the right pixels');
      ok(rc && rc.data && same(rc.data, await want('threshold', photo, { level: 90 })), 'every run waiting behind a cancelled one finishes');
      ok(progB.length > 0 && progB[progB.length - 1] === 1 && progA.every(p => p < 1), 'progress goes to the run it belongs to');
    }
  }
  {
    // many runs, two cancelled at different moments: all the others finish with the right pixels, in order
    const ids = [['threshold', { level: 60 }], ['median', { radius: 6 }], ['posterize', { levels: 3 }], ['gaussian-blur', { radius: 2 }], ['threshold', { level: 160 }]];
    const ctls = ids.map(() => new AbortController()), order = [];
    const ps = ids.map(([id, p], k) => fx.run(id, k === 1 ? big : photo, p, { signal: ctls[k].signal }).then(r => { order.push(k); return r; }, e => e));
    ctls[3].abort(); setTimeout(() => ctls[1].abort(), 60);
    const res = await within(Promise.all(ps), 15000);
    ok(Array.isArray(res), 'five runs with two cancels all settle');
    if (Array.isArray(res)) {
      ok(res[1].name === 'AbortError' && res[3].name === 'AbortError', 'the two cancelled runs say so');
      let good = true; for (const k of [0, 2, 4]) if (!(res[k].data && same(res[k].data, await want(ids[k][0], photo, ids[k][1])))) good = false;
      ok(good, 'the three runs not cancelled give the right pixels');
      ok(order.join() === '0,2,4', 'runs finish in the order they were started: ' + order.join());
    }
  }
  fx.useWorkerFactory(null);
  fs.rmSync(boot); fs.rmdirSync(tmp);
}

console.log(`paint fx: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
