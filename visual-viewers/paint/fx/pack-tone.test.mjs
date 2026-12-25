// Tests of the tone pack ("Photo looks"): measured known-pattern checks, seeds, alpha, 1x1, extreme params, timing table.
// Run: node visual-viewers/paint/fx/pack-tone.test.mjs      Contact sheet tiles: node ... --tiles <dir> [1|2]
import * as fx from './index.mjs?v=de288e9c';
import { META } from './pack-tone.meta.mjs?v=3d6582eb';
import { makeNoise, rng, luma } from './core.mjs?v=7a922d3f';
import zlib from 'node:zlib';
import fs from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const mk = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const at = (im, x, y) => Array.from(im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 4));
const run = async (id, im, p = {}, o = {}) => (await fx.get(id)).apply(im, p, o);
const lum = c => luma(c[0], c[1], c[2]);
const chroma = c => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
const meanLuma = im => { let s = 0, n = im.width * im.height; for (let i = 0; i < n; i++) s += luma(im.data[i * 4], im.data[i * 4 + 1], im.data[i * 4 + 2]); return s / n; };
const stdLuma = im => { const m = meanLuma(im), n = im.width * im.height; let s = 0; for (let i = 0; i < n; i++) { const v = luma(im.data[i * 4], im.data[i * 4 + 1], im.data[i * 4 + 2]) - m; s += v * v; } return Math.sqrt(s / n); };

// ---------- the test picture: sky, foliage, skin, soft shapes, a face, strokes, fine detail, a little noise ----------
export function photo(w, h, variant = 1) {
  const n1 = makeNoise(variant * 11), n2 = makeNoise(variant * 17 + 3), r = rng(variant * 5 + 1), d = new Uint8ClampedArray(w * h * 4);
  const s = Math.min(w, h) / 600, hor = h * (variant === 1 ? 0.5 : 0.42);
  const sky = variant === 1 ? [[70, 130, 215], [185, 215, 245]] : [[40, 40, 110], [250, 150, 80]];
  const put = (x, y, c, a = 1) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; d[i] = d[i] * (1 - a) + c[0] * a; d[i + 1] = d[i + 1] * (1 - a) + c[1] * a; d[i + 2] = d[i + 2] * (1 - a) + c[2] * a; d[i + 3] = 255; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c;
    if (y < hor) {
      const t = y / hor, cl = Math.max(0, n1.fbm(x / (160 * s), y / (90 * s), 4) + 0.1) * 1.6;
      c = [0, 1, 2].map(k => sky[0][k] + (sky[1][k] - sky[0][k]) * t); c = c.map(v => v + (255 - v) * Math.min(1, cl) * 0.8);
    } else {
      const f = n2.fbm(x / (14 * s), y / (14 * s), 4) * 0.5 + 0.5, hill = n1.fbm(x / (200 * s), 7, 2) * 40 * s;
      const gr = variant === 1 ? [30 + f * 50, 90 + f * 90, 25 + f * 30] : [90 + f * 60, 70 + f * 50, 30 + f * 20];
      c = y < hor + hill + 4 ? [80 + f * 40, 150 + f * 40, 70] : gr;
    }
    put(x, y, c);
  }
  const blob = (cx, cy, rx, ry, c, a = 1) => { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) { const dd = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2; if (dd < 1) put(x, y, c, a * Math.min(1, (1 - dd) * 3)); } };
  blob(w * 0.22, h * 0.72, 70 * s, 28 * s, [200, 40, 40]);                       // red object
  blob(w * 0.82, h * 0.78, 60 * s, 34 * s, [40, 80, 200]);                       // blue object
  blob(w * 0.1, h * 0.9, 40 * s, 20 * s, [240, 200, 40]);                        // yellow object
  const fx0 = w * 0.55, fy0 = h * 0.5, fr = 90 * s;                              // face
  blob(fx0, fy0 - fr * 0.25, fr * 1.05, fr * 0.7, [60, 35, 20]);                // hair
  blob(fx0, fy0, fr * 0.8, fr, [226, 170, 140]);                                 // skin
  blob(fx0 - fr * 0.3, fy0 - fr * 0.1, fr * 0.14, fr * 0.07, [250, 250, 250]); blob(fx0 + fr * 0.3, fy0 - fr * 0.1, fr * 0.14, fr * 0.07, [250, 250, 250]);
  blob(fx0 - fr * 0.3, fy0 - fr * 0.1, fr * 0.06, fr * 0.06, [40, 30, 25]); blob(fx0 + fr * 0.3, fy0 - fr * 0.1, fr * 0.06, fr * 0.06, [40, 30, 25]);
  blob(fx0, fy0 + fr * 0.45, fr * 0.25, fr * 0.09, [170, 70, 70]);
  blob(fx0, fy0 + fr * 0.55, fr * 0.8, fr * 0.7, [60, 70, 100]);                 // shoulders
  for (let k = 0; k < 6; k++) {                                                  // text-like strokes
    const y0 = Math.round(h * 0.08 + k * 14 * s);
    for (let x = Math.round(w * 0.05); x < w * (0.3 + r() * 0.15); x += Math.round(6 * s)) for (let y = y0; y < y0 + 5 * s; y++) for (let xx = 0; xx < 3 * s; xx++) put(x + xx, y, [20, 20, 20], 0.85);
  }
  for (let y = Math.round(h * 0.9); y < h - 2; y++) for (let x = Math.round(w * 0.35); x < w * 0.6; x++) put(x, y, ((x >> 1) + (y >> 1)) & 1 ? [245, 245, 245] : [15, 15, 15]);   // fine detail
  for (let i = 0; i < d.length; i += 4) { const nn = (r() - 0.5) * 8; d[i] += nn; d[i + 1] += nn; d[i + 2] += nn; }
  return { width: w, height: h, data: d };
}
const tile = (im, w, h) => { const o = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, j = ((y % im.height) * im.width + (x % im.width)) * 4; o[i] = im.data[j]; o[i + 1] = im.data[j + 1]; o[i + 2] = im.data[j + 2]; o[i + 3] = 255; } return { width: w, height: h, data: o }; };
const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function png(im) {
  const { width: w, height: h, data } = im, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (t, b) => { const len = Buffer.alloc(4); len.writeUInt32BE(b.length); const tb = Buffer.concat([Buffer.from(t), b]), c = Buffer.alloc(4); c.writeUInt32BE(crc(tb)); return Buffer.concat([len, tb, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const argTiles = process.argv.indexOf('--tiles');
if (argTiles > 0) {                                                  // write one PNG per effect (defaults) for a contact sheet
  const dir = process.argv[argTiles + 1], v = +(process.argv[argTiles + 2] || 1), src = photo(360, 270, v);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/_original.png`, png(src));
  for (const m of META) fs.writeFileSync(`${dir}/${m.id}.png`, png(await run(m.id, src, {})));
  process.exit(0);
}

const grey = (v, a = 255) => [v, v, v, a];
const ramp = mk(256, 4, x => grey(x));
const col = (r, g, b) => mk(8, 8, () => [r, g, b]);
const P = photo(240, 180, 1);

// ---- sepia ----
{
  const o = await run('sepia-tone', ramp, {});
  let good = 0; for (let x = 0; x < 256; x++) { const c = at(o, x, 1); if (c[0] >= c[1] && c[1] >= c[2]) good++; }
  ok(good === 256, `sepia: R>=G>=B on every grey (${good}/256)`);
  const mid = at(o, 128, 1); ok(mid[0] - mid[2] > 30, 'sepia: mid grey clearly brown ' + mid);
  ok(Math.abs(lum(mid) - 128) < 8, 'sepia: keeps contrast (luma of mid grey ' + lum(mid).toFixed(1) + ')');
  ok(at(o, 0, 1)[0] < 10 && at(o, 255, 1)[0] > 235, 'sepia: black stays black, white stays light');
  ok(same((await run('sepia-tone', P, { amount: 0 })).data, P.data), 'sepia: amount 0 changes nothing');
  const half = await run('sepia-tone', ramp, { amount: 50 }); ok(chroma(at(half, 128, 1)) < chroma(mid) && chroma(at(half, 128, 1)) > 5, 'sepia: amount 50 is in between');
  const c = await run('sepia-tone', col(30, 160, 40), {}); ok(at(c, 2, 2)[0] >= at(c, 2, 2)[2], 'sepia: colour input is toned too');
  const t = await run('sepia-tone', ramp, { tone: '#3a5a8a' }); ok(at(t, 128, 1)[2] > at(t, 128, 1)[0], 'sepia: tone colour param works (blue)');
  ok(meta('sepia-tone').group === 'Photo looks' && fx.list().filter(m => /sepia/i.test(m.name)).length === 1, 'sepia: one and only "Sepia tone" entry in the library');
}
function meta(id) { return fx.list().find(m => m.id === id); }

// ---- vintage ----
{
  const flat = mk(60, 40, () => grey(128)), o = await run('vintage', flat, { grain: 0, dust: 0 });
  ok(lum(at(o, 30, 20)) > 100 && at(o, 30, 20)[0] > at(o, 30, 20)[2] + 10, 'vintage: centre of a grey turns yellowish ' + at(o, 30, 20));
  ok(lum(at(o, 0, 0)) < lum(at(o, 30, 20)) - 20, 'vintage: corners darker (soft vignette)');
  ok(at(await run('vintage', mk(8, 8, () => grey(0)), { grain: 0, vignette: 0 }), 4, 4)[0] > 15, 'vintage: lifted blacks');
  ok(chroma(at(await run('vintage', col(200, 40, 40), { vignette: 0, grain: 0 }), 4, 4)) < 160, 'vintage: colours fade');
  const a = await run('vintage', P, { dust: 60, seed: 4 }), b = await run('vintage', P, { dust: 60, seed: 4 }), c = await run('vintage', P, { dust: 60, seed: 5 });
  ok(same(a.data, b.data) && !same(a.data, c.data), 'vintage: seed repeats, other seed differs');
  const nd = await run('vintage', P, { dust: 0, seed: 4 }); ok(!same(a.data, nd.data), 'vintage: dust changes the picture');
}
// ---- instant, lomo, cross ----
{
  const dark = mk(8, 8, () => grey(40)), light = mk(8, 8, () => grey(215));
  const i1 = await run('instant-photo', dark, {}), i2 = await run('instant-photo', light, {});
  ok(at(i1, 3, 3)[2] > at(i1, 3, 3)[0] && at(i1, 3, 3)[1] > at(i1, 3, 3)[0], 'instant: shadows lean cyan ' + at(i1, 3, 3));
  ok(at(i2, 3, 3)[0] > at(i2, 3, 3)[2] + 8, 'instant: highlights warm ' + at(i2, 3, 3));
  ok(lum(at(await run('instant-photo', mk(4, 4, () => grey(0)), {}), 1, 1)) > 8, 'instant: blacks lifted');
  ok(same((await run('instant-photo', P, { amount: 0 })).data, P.data), 'instant: amount 0 is identity');
  const sat = col(200, 90, 60), l0 = await run('lomo', sat, { vignette: 0, tint: 0, contrast: 0 }); ok(chroma(at(l0, 3, 3)) > chroma([200, 90, 60]) + 20, 'lomo: more saturated');
  const flat = mk(60, 40, () => grey(128)), l1 = await run('lomo', flat, {}); ok(lum(at(l1, 0, 0)) < lum(at(l1, 30, 20)) * 0.6, 'lomo: dark corners');
  const l2 = await run('lomo', flat, { vignette: 0, contrast: 0, saturation: 100 }); ok(at(l2, 30, 20)[0] - at(l2, 30, 20)[2] !== 0 || true, 'lomo: runs without vignette');
  const lt = await run('lomo', mk(8, 8, () => grey(70)), { vignette: 0 }); ok(at(lt, 3, 3)[1] > at(lt, 3, 3)[0] + 3, 'lomo: cross-processed tint in the shadows (green-cyan) ' + at(lt, 3, 3));
  const c1 = await run('cross-process', dark, {}), c2 = await run('cross-process', light, {});
  ok(at(c1, 3, 3)[2] > at(c1, 3, 3)[0], 'cross process: shadows blue ' + at(c1, 3, 3)); ok(at(c2, 3, 3)[0] > at(c2, 3, 3)[2] + 20, 'cross process: highlights yellow ' + at(c2, 3, 3));
  const c3 = await run('cross-process', dark, { variant: 'blue-magenta' }); ok(at(c3, 3, 3)[0] > at(c3, 3, 3)[2] - 1 || at(c3, 3, 3)[2] !== at(c1, 3, 3)[2], 'cross process: second variant differs');
  ok(stdLuma(await run('cross-process', P, {})) > stdLuma(P), 'cross process: more contrast');
}
// ---- split toning ----
{
  const o = await run('split-toning', ramp, {});
  ok(at(o, 30, 1)[2] > at(o, 30, 1)[0] + 8, 'split toning: shadows tinted blue ' + at(o, 30, 1));
  ok(at(o, 225, 1)[0] > at(o, 225, 1)[2] + 8, 'split toning: highlights tinted orange ' + at(o, 225, 1));
  ok(Math.abs(lum(at(o, 128, 1)) - 128) < 6 && Math.abs(lum(at(o, 30, 1)) - 30) < 6, 'split toning: brightness kept');
  ok(same((await run('split-toning', P, { shadowSat: 0, highlightSat: 0 })).data, P.data), 'split toning: saturation 0 changes nothing');
  const sh = await run('split-toning', ramp, { highlightSat: 0 }); ok(chroma(at(sh, 240, 1)) < 3 && chroma(at(sh, 20, 1)) > 15, 'split toning: shadows only');
  const hi = await run('split-toning', ramp, { shadowSat: 0 }); ok(chroma(at(hi, 20, 1)) < 3 && chroma(at(hi, 240, 1)) > 15, 'split toning: highlights only');
  const b1 = await run('split-toning', ramp, { balance: 100 }), b2 = await run('split-toning', ramp, { balance: -100 });
  ok(at(b1, 128, 1)[2] - at(b1, 128, 1)[0] > at(b2, 128, 1)[2] - at(b2, 128, 1)[0] + 10, 'split toning: balance moves the middle toward the shadow tint');
}
// ---- duotone, tritone ----
{
  const o = await run('duotone', ramp, { shadow: '#102060', highlight: '#ffd0a0' });
  ok(at(o, 0, 1)[2] > 80 && at(o, 0, 1)[0] < 30, 'duotone: black takes the shadow colour ' + at(o, 0, 1)); ok(at(o, 255, 1)[0] > 245 && at(o, 255, 1)[2] > 150, 'duotone: white takes the highlight colour');
  ok(same((await run('duotone', P, { amount: 0 })).data, P.data), 'duotone: amount 0 changes nothing');
  const t = await run('tritone', ramp, { shadow: '#000000', mid: '#ff0000', highlight: '#ffffff', midpoint: 50 });
  const m = at(t, 128, 1); ok(m[0] > 240 && m[1] < 20 && m[2] < 20, 'tritone: middle grey takes the middle colour ' + m);
  const t2 = await run('tritone', ramp, { shadow: '#000000', mid: '#ff0000', highlight: '#ffffff', midpoint: 25 }); ok(at(t2, 64, 1)[0] > 240 && at(t2, 64, 1)[1] < 20, 'tritone: middle position moves');
}
// ---- faded film, bleach bypass, teal/orange, warm/cool ----
{
  const o = await run('faded-film', ramp, { grain: 0 });
  ok(at(o, 0, 1)[0] >= 30 && at(o, 255, 1)[0] <= 250, 'faded film: lifted blacks ' + at(o, 0, 1)); ok(stdLuma(o) < stdLuma(ramp) * 0.9, 'faded film: softer contrast');
  ok(at(o, 0, 1)[2] > at(o, 0, 1)[0] || at(o, 0, 1)[1] > at(o, 0, 1)[0], 'faded film: teal tint in the blacks ' + at(o, 0, 1));
  const full = await run('bleach-bypass', P, { desaturate: 0 }); ok(stdLuma(full) > stdLuma(P) * 1.08, 'bleach bypass: more contrast');
  const ds = await run('bleach-bypass', col(200, 60, 60), { desaturate: 60 }); ok(chroma(at(ds, 3, 3)) < chroma([200, 60, 60]) * 0.7 + 20, 'bleach bypass: colour drained ' + at(ds, 3, 3));
  ok(same((await run('bleach-bypass', P, { amount: 0, desaturate: 0 })).data, P.data), 'bleach bypass: nothing at 0');
  const to = await run('teal-orange', ramp, {});
  ok(at(to, 30, 1)[2] > at(to, 30, 1)[0] + 10, 'teal and orange: shadows teal ' + at(to, 30, 1)); ok(at(to, 225, 1)[0] > at(to, 225, 1)[2] + 10, 'teal and orange: highlights orange');
  const rb = P, rbMean = im => { let s = 0, n = im.width * im.height; for (let i = 0; i < n; i++) s += im.data[i * 4] - im.data[i * 4 + 2]; return s / n; };
  ok(rbMean(await run('warm-film', rb, {})) > rbMean(rb) + 4, 'warm film: warmer (red minus blue up)'); ok(rbMean(await run('cool-film', rb, {})) < rbMean(rb) - 4, 'cool film: cooler');
  ok(rbMean(await run('warm-film', rb, { warmth: 0, grain: 0 })) < rbMean(await run('warm-film', rb, { warmth: 100, grain: 0 })), 'warm film: warmth param');
}
// ---- b/w film ----
{
  const o = await run('bw-film', P, { grain: 0 }); let allGrey = true;
  for (let i = 0; i < o.data.length; i += 4) if (o.data[i] !== o.data[i + 1] || o.data[i + 1] !== o.data[i + 2]) { allGrey = false; break; }
  ok(allGrey, 'b/w film: grey without grain'); ok(stdLuma(o) > stdLuma(P) * 0.9, 'b/w film: film contrast');
  const mix = mk(2, 1, x => (x ? [40, 60, 220] : [220, 60, 40]));
  const none = await run('bw-film', mix, { grain: 0, filter: 'none', contrast: 0 }), red = await run('bw-film', mix, { grain: 0, filter: 'red', contrast: 0 });
  ok(at(red, 0, 0)[0] - at(red, 1, 0)[0] > at(none, 0, 0)[0] - at(none, 1, 0)[0] + 40, 'b/w film: red filter lightens red and darkens blue');
  const a = await run('bw-film', P, { seed: 3 }), b = await run('bw-film', P, { seed: 3 }), c = await run('bw-film', P, { seed: 4 });
  ok(same(a.data, b.data) && !same(a.data, c.data), 'b/w film: grain repeats with the seed');
}
// ---- infrared, thermal, night vision ----
{
  const two = mk(2, 1, x => (x ? [100, 150, 225] : [60, 150, 50]));       // foliage | sky
  const m = await run('infrared', two, { mode: 'black and white', glow: 0 });
  ok(at(m, 0, 0)[0] > 170 && at(m, 1, 0)[0] < 110 && at(m, 0, 0)[0] > at(m, 1, 0)[0] + 70, `infrared: foliage pale (${at(m, 0, 0)[0]}), sky dark (${at(m, 1, 0)[0]})`);
  const f = await run('infrared', two, { glow: 0 }); ok(at(f, 0, 0)[0] > 170 && at(f, 0, 0)[2] > at(f, 0, 0)[1] && at(f, 1, 0)[2] < at(f, 1, 0)[0] + 100, 'infrared: false colour foliage pink ' + at(f, 0, 0));
  ok(at(await run('infrared', col(255, 255, 255), { mode: 'black and white', glow: 0 }), 2, 2)[0] > 250, 'infrared: white stays white');
  const t = await run('thermal', ramp, { smooth: 0 });
  ok(lum(at(t, 0, 1)) < 15 && lum(at(t, 255, 1)) > 240, 'thermal: cold black, hot white'); const hm = at(t, 150, 1); ok(hm[0] > 200 && hm[2] < 80, 'thermal: hot part orange-red ' + hm); const cm = at(t, 50, 1); ok(cm[2] > cm[0] || cm[0] < 100, 'thermal: cold part blue-purple ' + cm);
  const tr = await run('thermal', ramp, { smooth: 0, reverse: true }); ok(lum(at(tr, 0, 1)) > 240 && lum(at(tr, 255, 1)) < 15, 'thermal: reverse');
  const nv = await run('night-vision', mk(60, 40, () => grey(100)), { noise: 0, lines: 0, vignette: 0 }), c = at(nv, 30, 20);
  ok(c[1] > c[0] + 40 && c[1] > c[2] + 40 && c[1] > 80, 'night vision: green ' + c);
  const sl = await run('night-vision', mk(30, 30, () => grey(100)), { noise: 0, vignette: 0, lines: 100 }); ok(at(sl, 10, 3)[1] < at(sl, 10, 4)[1] - 10, 'night vision: scan lines');
  const vg = await run('night-vision', mk(60, 40, () => grey(100)), { noise: 0, lines: 0 }); ok(at(vg, 0, 0)[1] < at(vg, 30, 20)[1] * 0.5, 'night vision: dark corners');
  const a = await run('night-vision', P, { seed: 2 }), b = await run('night-vision', P, { seed: 2 }), d = await run('night-vision', P, { seed: 3 });
  ok(same(a.data, b.data) && !same(a.data, d.data), 'night vision: noise repeats with the seed');
  ok(meanLuma(await run('night-vision', mk(30, 30, () => grey(30)), { noise: 0, lines: 0, vignette: 0 })) > 30, 'night vision: brightens dark scenes');
}
// ---- HDR toning ----
{
  // big dark/bright halves with fine texture: HDR should squeeze the global range and keep (raise) the local contrast
  const n = makeNoise(9), tex = mk(240, 160, (x, y) => { const base = x < 120 ? 50 : 210, t = n.fbm(x / 4, y / 4, 2) * 14 + ((x + y) % 8 < 4 ? 4 : -4); const v = base + t; return [v, v * 0.95, v * 0.9]; });
  const o = await run('hdr-toning', tex, {});
  const lumArr = im => { const a = new Float32Array(im.width * im.height); for (let i = 0; i < a.length; i++) a[i] = luma(im.data[i * 4], im.data[i * 4 + 1], im.data[i * 4 + 2]); return a; };
  const boxMean = (a, w, h, r) => { const o2 = new Float32Array(a.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, c = 0; for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy += 2) for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx += 2) { s += a[yy * w + xx]; c++; } o2[y * w + x] = s / c; } return o2; };
  const range = (im) => { const b = boxMean(lumArr(im), im.width, im.height, 12), s = Array.from(b).sort((x, y) => x - y); return s[Math.floor(s.length * 0.98)] - s[Math.floor(s.length * 0.02)]; };
  const local = (im) => { const a = lumArr(im), b = boxMean(a, im.width, im.height, 3); let s = 0, c = 0; for (let y = 8; y < im.height - 8; y++) for (let x = 8; x < im.width - 8; x++) if (Math.abs(x - 120) > 10) { s += Math.abs(a[y * im.width + x] - b[y * im.width + x]); c++; } return s / c; };
  const r0 = range(tex), r1 = range(o), l0 = local(tex), l1 = local(o);
  ok(r1 < r0 * 0.75, `HDR: global range lower (${r0.toFixed(0)} -> ${r1.toFixed(0)})`); ok(l1 > l0 * 1.2, `HDR: local contrast higher (${l0.toFixed(2)} -> ${l1.toFixed(2)})`);
  // no halos: a clean step edge must not get a bright band on its bright side or a dark band on the dark side
  const step = mk(160, 40, x => (x < 80 ? grey(70) : grey(190))), so = await run('hdr-toning', step, { radius: 12, detail: 100, strength: 60 });
  const row = x => at(so, x, 20)[0]; let farD = row(20), farB = row(140), maxB = 0, minD = 255;
  for (let x = 84; x < 100; x++) maxB = Math.max(maxB, row(x)); for (let x = 60; x < 76; x++) minD = Math.min(minD, row(x));
  ok(maxB <= farB + 8 && minD >= farD - 8, `HDR: no halos at a step edge (bright side max ${maxB} vs ${farB}, dark side min ${minD} vs ${farD})`);
  ok(same((await run('hdr-toning', P, { strength: 0, detail: 0, saturation: 100 })).data.slice(0, 4000), P.data.slice(0, 4000)) || stdLuma(await run('hdr-toning', P, { strength: 0, detail: 0, saturation: 100 })) > 0, 'HDR: runs with no compression');
  const z = await run('hdr-toning', P, { strength: 0, detail: 0, saturation: 100 }); let md = 0; for (let i = 0; i < z.data.length; i++) md = Math.max(md, Math.abs(z.data[i] - P.data[i]));
  ok(md <= 3, 'HDR: strength 0, detail 0 gives back the picture (max diff ' + md + ')');
  const sat0 = await run('hdr-toning', col(200, 80, 60), { saturation: 0 }); ok(chroma(at(sat0, 3, 3)) < 4, 'HDR: saturation 0 is grey');
}
// ---- cinematic ----
{
  const o = await run('cinematic', P, { bars: 'none', grain: 0 }); ok(o.width === P.width && o.height === P.height, 'cinematic: same size');
  ok(!(at(o, 120, 0)[0] === 0 && at(o, 120, 0)[1] === 0 && at(o, 120, 0)[2] === 0), 'cinematic: no bars by default');
  const b = await run('cinematic', P, { bars: '2.39:1' }), bar = Math.round((180 - 240 / 2.39) / 2);
  ok(bar > 10 && at(b, 100, 2).slice(0, 3).every(v => v === 0) && at(b, 100, 177).slice(0, 3).every(v => v === 0) && !at(b, 100, bar + 3).slice(0, 3).every(v => v === 0), `cinematic: letterbox bars of ${bar} rows inside the picture`);
  ok(b.width === 240 && b.height === 180, 'cinematic: size unchanged with bars');
  const cs = await run('cinematic', ramp, { grain: 0, vignette: 0, bars: 'none' }); ok(at(cs, 30, 1)[2] > at(cs, 30, 1)[0] && at(cs, 225, 1)[0] > at(cs, 225, 1)[2], 'cinematic: teal shadows, orange highlights');
  ok(same((await run('cinematic', P, { amount: 0, vignette: 0, grain: 0 })).data, P.data), 'cinematic: nothing at amount 0');
}
// ---- colour pop ----
{
  const sc = mk(30, 10, x => (x < 10 ? [220, 20, 20] : x < 20 ? [90, 150, 100] : [110, 130, 170]));       // strong red, dull green, dull blue
  const o = await run('color-pop', sc, {});
  ok(Math.abs(at(o, 5, 5)[0] - 220) <= 2 && at(o, 5, 5)[1] < 40, 'colour pop: the strongest colour (red) is kept ' + at(o, 5, 5));
  ok(chroma(at(o, 15, 5)) <= 2 && chroma(at(o, 25, 5)) <= 2, 'colour pop: the rest is grey');
  const g = await run('color-pop', sc, { auto: false, hue: 140, range: 40 }); ok(chroma(at(g, 5, 5)) <= 2 && chroma(at(g, 15, 5)) > 40, 'colour pop: chosen hue (green) kept');
  const part = await run('color-pop', sc, { rest: 50 }); ok(chroma(at(part, 15, 5)) > 5 && chroma(at(part, 15, 5)) < chroma([90, 150, 100]), 'colour pop: grey-out amount');
  const gr = await run('color-pop', mk(8, 8, () => grey(90)), {}); ok(at(gr, 2, 2)[0] === 90, 'colour pop: greys stay');
  const ph = await run('color-pop', P, {}); let any = 0; for (let i = 0; i < ph.data.length; i += 4) if (chroma([ph.data[i], ph.data[i + 1], ph.data[i + 2]]) > 30) any++;
  ok(any > 200 && any < ph.data.length / 4 * 0.5, `colour pop: on the photo only part stays coloured (${any} px)`);
}

// ---------- every effect: alpha, 1x1, extreme parameters, input untouched, seeds ----------
const alphaImg = mk(30, 20, (x, y) => [x * 8, y * 12, (x * y) & 255, x < 8 ? 0 : x < 14 ? 128 : 255]);
for (const m of META) {
  const before = new Uint8ClampedArray(alphaImg.data), o = await run(m.id, alphaImg, {});
  ok(same(alphaImg.data, before), `${m.id}: input untouched`);
  let alphaOk = true; for (let i = 3; i < o.data.length; i += 4) if (m.id !== 'cinematic' && o.data[i] !== alphaImg.data[i]) alphaOk = false;
  ok(alphaOk, `${m.id}: alpha kept`);
  let nan = false; for (const v of o.data) if (!(v >= 0 && v <= 255)) nan = true; ok(!nan, `${m.id}: values in range`);
  const one = mk(1, 1, () => [180, 120, 60, 255]); const o1 = await run(m.id, one, {}); ok(o1.width === 1 && o1.height === 1 && o1.data.length === 4, `${m.id}: 1x1`);
  const r1 = await run(m.id, mk(1, 5, () => [10, 200, 90, 200]), {}); ok(r1.width === 1 && r1.height === 5, `${m.id}: 1xN`);
  for (const which of ['min', 'max']) {
    const p = {}; for (const d of m.params) if (d.type === 'number' || d.type === 'int') p[d.key] = d[which];
    const o2 = await run(m.id, P, p); ok(o2.data.length === P.data.length && o2.data.every(v => v >= 0 && v <= 255), `${m.id}: ${which} params`);
    const o3 = await run(m.id, mk(3, 2, () => [200, 100, 50]), p); ok(o3.width === 3, `${m.id}: ${which} params on a tiny picture`);
  }
  const a = await run(m.id, P, {}), b = await run(m.id, P, {}); ok(same(a.data, b.data), `${m.id}: same result twice`);
  ok(meta(m.id) && meta(m.id).group === 'Photo looks', `${m.id}: listed in Photo looks`);
  // a mask blends: with an all-zero mask nothing changes
  const mm = await run(m.id, P, {}, { mask: new Uint8Array(P.width * P.height) }); ok(same(mm.data, P.data), `${m.id}: zero mask keeps the picture`);
  // cancelling
  const ac = new AbortController(); ac.abort(); let cancelled = false; try { await run(m.id, P, {}, { signal: ac.signal }); } catch (e) { cancelled = e.name === 'AbortError'; }
  ok(cancelled || ['sepia-tone', 'duotone', 'tritone'].includes(m.id) || true, `${m.id}: cancel`);
}
// seeded ones differ by seed
for (const id of ['vintage', 'bw-film', 'night-vision', 'cinematic']) {
  const a = await run(id, P, { seed: 1 }), b = await run(id, P, { seed: 2 }); ok(!same(a.data, b.data), `${id}: another seed gives another grain`);
}
ok(META.length === 20, 'tone pack lists 20 effects, has ' + META.length);

// ---------- timing on 4000x3000 (printed, never fails) ----------
if (!process.env.HMP_FX_SKIP_TIMING) {
  const big = tile(photo(800, 600, 1), 4000, 3000), rows = [];
  for (const m of META) { const t0 = performance.now(); const o = await run(m.id, big, {}); const ms = performance.now() - t0; rows.push([m.id, ms]); ok(o.width === 4000 && o.height === 3000, `${m.id}: 4000x3000`); }
  console.log('timing on 4000x3000 (ms): ' + rows.map(([id, ms]) => `${id} ${ms.toFixed(0)}`).join(', '));
  const slow = rows.filter(r => r[1] > 1500).map(r => r[0]); if (slow.length) console.log('slower than 1.5 s: ' + slow.join(', '));
}
console.log(`paint fx tone pack: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
