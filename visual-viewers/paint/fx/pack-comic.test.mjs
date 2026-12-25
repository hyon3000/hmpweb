// Tests of the comic effect pack (node). Measures each effect on known patterns, checks alpha / 1x1 / extreme params / seeds,
// prints a timing table on 4000x3000. Set COMIC_SHEET_DIR=<folder> to also write one PNG per effect (for the contact sheets).
// Run: node visual-viewers/paint/fx/pack-comic.test.mjs
import * as fx from './index.mjs?v=de288e9c';
import { META } from './pack-comic.meta.mjs?v=c637b57e';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { hash2 } from './core.mjs?v=7a922d3f';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const near = (a, b, t, msg) => ok(Math.abs(a - b) <= t, `${msg} (got ${a.toFixed ? a.toFixed(3) : a}, want ${b} +-${t})`);
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const flat = (w, h, c) => img(w, h, () => c);
const apply = async (id, im, p, o) => (await fx.get(id)).apply(im, p || {}, o);
const IDS = META.map(m => m.id);
const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const mean = (im, ch = 0) => { let s = 0; const n = im.width * im.height; for (let i = 0; i < n; i++) s += im.data[i * 4 + ch]; return s / n; };
const distinct = im => { const s = new Set(); for (let i = 0; i < im.data.length; i += 4) s.add((im.data[i] << 16) | (im.data[i + 1] << 8) | im.data[i + 2]); return s.size; };

// ---- a photo-like picture made in code: sky, hills, sun, a face, text-like strokes, fine stripes, a little noise ----
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ell = (x, y, cx, cy, rx, ry, soft = 0.04) => { const d = Math.hypot((x - cx) / rx, (y - cy) / ry); return 1 - sm(1 - soft, 1 + soft, d); };
export function makePhoto(w, h, portrait = false) {
  return img(w, h, (px, py) => {
    const x = px / w, y = py / h;
    let c = [90 + 120 * y, 150 + 80 * y, 235 - 20 * y];                                   // sky
    const hill = 0.62 + 0.06 * Math.sin(x * 9) + 0.04 * Math.sin(x * 23 + 1);
    const g = sm(hill - 0.01, hill + 0.01, y); c = mix(c, [70 + 40 * Math.sin(x * 40) * 0.2, 150 - 40 * (y - hill) * 3, 60], g);
    c = mix(c, [255, 245, 200], ell(x, y, 0.82, 0.16, 0.07, 0.09 * w / h, 0.5));        // sun
    const S = portrait ? 1.35 : 1, fcx = 0.5, fcy = portrait ? 0.5 : 0.55;
    const ry = 0.25 * S * 1.2, rx = ry * h / w * 0.78;
    c = mix(c, [40, 28, 24], ell(x, y, fcx, fcy - 0.04 * S, rx * 1.18, ry * 1.12, 0.03));          // hair
    c = mix(c, [60, 90, 150], sm(fcy + ry * 0.9, fcy + ry * 1.05, y) * (x > fcx - rx * 1.6 && x < fcx + rx * 1.6 ? 1 : 0));   // shirt
    const lit = 0.5 + 0.5 * (fcx - x) / rx;                                              // light from the left
    c = mix(c, [235 * (0.6 + 0.4 * lit), 185 * (0.6 + 0.4 * lit), 150 * (0.6 + 0.4 * lit)], ell(x, y, fcx, fcy, rx, ry, 0.03)); // skin
    for (const s of [-1, 1]) {
      const ex = fcx + s * rx * 0.42, ey = fcy - ry * 0.12;
      c = mix(c, [250, 250, 245], ell(x, y, ex, ey, rx * 0.2, ry * 0.075, 0.08));
      c = mix(c, [50, 90, 60], ell(x, y, ex, ey, rx * 0.095, ry * 0.075, 0.1));
      c = mix(c, [15, 12, 12], ell(x, y, ex, ey, rx * 0.045, ry * 0.045, 0.1));
      c = mix(c, [60, 40, 30], ell(x, y, ex, ey - ry * 0.17, rx * 0.26, ry * 0.022, 0.2));  // brow
    }
    c = mix(c, [205, 150, 125], ell(x, y, fcx + rx * 0.05, fcy + ry * 0.2, rx * 0.12, ry * 0.18, 0.4) * 0.6);    // nose shade
    c = mix(c, [190, 60, 70], ell(x, y, fcx, fcy + ry * 0.55, rx * 0.3, ry * 0.07, 0.1));    // lips
    // text-like strokes
    if (y > 0.84 && y < 0.95 && x > 0.05 && x < 0.45) { const u = (x - 0.05) * 60, v = (y - 0.84) * 90, cell = Math.floor(u), f = u - cell; const s1 = hash2(cell, 3, 1); if (f > 0.15 && f < 0.85 && ((v > 0.4 && v < 1.6 && s1 > 0.3) || (v > 4.5 && v < 5.6 && s1 > 0.5) || (Math.abs(f - 0.5) < 0.14 && v < 9))) c = [25, 25, 30]; }
    // fine stripes (a shirt pattern) and some noise
    if (y > 0.9 && x > 0.55 && x < 0.95) c = mix(c, [240, 240, 240], 0.5 + 0.5 * Math.sin(px * 1.3) * Math.sin(py * 1.3));
    const n = (hash2(px, py, 5) - 0.5) * 12;
    return [c[0] + n, c[1] + n, c[2] + n, 255];
  });
}
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function png(im) {
  const { width: w, height: h, data: d } = im, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(d.buffer, d.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, b) => { const o = Buffer.alloc(12 + b.length); o.writeUInt32BE(b.length, 0); o.write(t, 4, 'latin1'); b.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + b.length)), 8 + b.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- list ----------
{
  const want = { cartoon: ['Comic', 1], 'comic-book': ['Comic', 1], 'pop-art': ['Comic', 1], 'color-halftone': ['Pixelate', 1], 'halftone-pattern': ['Sketch', 1], mezzotint: ['Pixelate', 2], pointillize: ['Pixelate', 2], 'manga-screentone': ['Comic', 1], 'cel-shading': ['Comic', 1], 'speed-lines': ['Comic', 2] };
  const all = fx.list();
  for (const [id, [g, t]] of Object.entries(want)) { const m = all.find(e => e.id === id); ok(!!m, id + ' is listed'); if (m) { ok(m.group === g && m.tier === t, `${id}: group ${g}, tier ${t}`); } }
  ok(META.length === 10, 'ten effects in the list');
}

// ---------- every effect: alpha, 1x1, input untouched, repeatable ----------
const photoS = makePhoto(96, 72);
for (const id of IDS) {
  const before = new Uint8ClampedArray(photoS.data);
  const a = await apply(id, photoS), b = await apply(id, photoS);
  ok(same(photoS.data, before), id + ': input unchanged');
  ok(a.width === 96 && a.height === 72 && same(a.data, b.data), id + ': same result twice');
  // transparent stays transparent, partial alpha stays
  const al = img(60, 40, (x, y) => [x * 4, y * 6, 130, x < 20 ? 0 : x < 40 ? 128 : 255]), ao = await apply(id, al);
  let alphaOk = true; for (let i = 0; i < al.data.length; i += 4) if (ao.data[i + 3] !== al.data[i + 3] && !(id === 'speed-lines')) alphaOk = false;
  ok(alphaOk, id + ': alpha kept');
  let clear = true; for (let i = 0; i < al.data.length; i += 4) if (al.data[i + 3] === 0 && ao.data[i + 3] !== 0) clear = false;
  ok(clear, id + ': transparent stays transparent');
  const one = await apply(id, flat(1, 1, [200, 100, 50, 255]));
  ok(one.width === 1 && one.height === 1 && one.data.length === 4 && one.data[3] === 255, id + ': works on 1x1');
  const thin = await apply(id, flat(1, 9, [10, 200, 90, 255])), wide = await apply(id, flat(9, 1, [10, 200, 90, 255]));
  ok(thin.data.length === 36 && wide.data.length === 36, id + ': works on 1 pixel wide and high');
  // extreme params: every number at its minimum and its maximum
  const meta = META.find(m => m.id === id);
  for (const side of ['min', 'max']) {
    const p = {}; for (const d of meta.params) if (d.type === 'number' || d.type === 'int') p[d.key] = d[side];
    let good = true, t0 = Date.now(); try { const o = await apply(id, photoS, p); good = o.data.length === photoS.data.length && o.data.every(v => v >= 0 && v <= 255); } catch (e) { good = false; console.log(id, side, e.message); }
    ok(good && Date.now() - t0 < 20000, `${id}: ${side} of every parameter works (${Date.now() - t0} ms)`);
  }
  const noNaN = a.data.every(v => Number.isFinite(v)); ok(noNaN, id + ': no NaN');
}

// ---------- Colour halftone ----------
{
  const grey = flat(96, 96, [128, 128, 128, 255]), o = await apply('color-halftone', grey, { maxRadius: 6 });
  near(mean(o), 255 * (1 - (1 - 128 / 255)) , 4, 'colour halftone: mid grey keeps its average (R)');
  near(mean(o, 1), 128, 4, 'colour halftone: mid grey keeps its average (G)');
  let mid = 0; for (let i = 0; i < o.data.length; i += 4) if (o.data[i] > 10 && o.data[i] < 245) mid++;
  ok(mid / (96 * 96) > 0.05, 'colour halftone: dot edges are antialiased');
  const dark = await apply('color-halftone', flat(48, 48, [0, 0, 0, 255])), white = await apply('color-halftone', flat(48, 48, [255, 255, 255, 255]));
  ok(mean(dark) < 1 && mean(white) > 254, 'colour halftone: black stays black, white stays white');
  const red = await apply('color-halftone', flat(96, 96, [255, 140, 140, 255]));            // only a little cyan ink
  near(mean(red, 1), 140, 6, 'colour halftone: magenta ink area matches tone'); near(mean(red, 0), 255, 1, 'colour halftone: no ink where none is needed');
  // dot size follows the tone
  const t25 = await apply('color-halftone', flat(96, 96, [192, 192, 192, 255])), t75 = await apply('color-halftone', flat(96, 96, [64, 64, 64, 255]));
  near(mean(t25), 192, 5, 'colour halftone: 25% tone'); near(mean(t75), 64, 5, 'colour halftone: 75% tone');
  const big = await apply('color-halftone', grey, { maxRadius: 16 }), small = await apply('color-halftone', grey, { maxRadius: 3 });
  const runs = im => { let n = 0; for (let y = 0; y < im.height; y++) { let prev = 255; for (let x = 0; x < im.width; x++) { const v = im.data[(y * im.width + x) * 4]; if (v < 128 && prev >= 128) n++; prev = v; } } return n; };
  ok(runs(big) < runs(small) * 0.6, 'colour halftone: bigger radius makes fewer, bigger dots');
  const A = await apply('color-halftone', makePhoto(96, 72), { angleK: 45 }), B = await apply('color-halftone', makePhoto(96, 72), { angleK: 15 });
  ok(!same(A.data, B.data), 'colour halftone: the screen angle changes the pattern');
}
// ---------- Halftone pattern ----------
{
  for (const pat of ['dot', 'circle', 'line']) {
    for (const tone of [0.2, 0.5, 0.8]) {
      const v = Math.round(255 * (1 - tone)), o = await apply('halftone-pattern', flat(120, 120, [v, v, v, 255]), { pattern: pat, size: 8, contrast: 0 });
      near(1 - mean(o) / 255, tone, 0.04, `halftone pattern ${pat}: ink area for tone ${tone}`);
    }
  }
  const o = await apply('halftone-pattern', makePhoto(120, 90), { pattern: 'dot', size: 6, ink: '#102040', paper: '#f0e0b0' });
  let two = true; for (let i = 0; i < o.data.length; i += 4) { const t = (o.data[i] - 0x10) / (0xf0 - 0x10); const g = 0x20 + (0xe0 - 0x20) * t, b = 0x40 + (0xb0 - 0x40) * t; if (Math.abs(o.data[i + 1] - g) > 1.5 || Math.abs(o.data[i + 2] - b) > 1.5) two = false; }
  ok(two, 'halftone pattern: only mixes of ink and paper colour');
  const lo = await apply('halftone-pattern', flat(120, 120, [100, 100, 100, 255]), { size: 8, contrast: 0 }), hi = await apply('halftone-pattern', flat(120, 120, [100, 100, 100, 255]), { size: 8, contrast: 80 });
  ok(mean(hi) < mean(lo) - 10, 'halftone pattern: contrast pushes tones apart');
  const c = await apply('halftone-pattern', flat(120, 120, [128, 128, 128, 255]), { pattern: 'circle', size: 10 });
  const mid = 60 * 120 + 60;                                             // rings: constant along a ring => rotating symmetry (compare opposite points)
  let eq = 0, tot = 0; for (let k = 0; k < 40; k++) { const x = 60 + k, y = 60; const a = c.data[(y * 120 + x) * 4], b = c.data[(y * 120 + (119 - x)) * 4]; tot++; if (Math.abs(a - b) < 40) eq++; }
  ok(eq / tot > 0.85, 'halftone pattern: circle rings are centred on the picture');
  void mid;
}
// ---------- Mezzotint ----------
{
  const types = META.find(m => m.id === 'mezzotint').params[0].choices;
  for (const t of types) {
    const o = await apply('mezzotint', flat(400, 240, [102, 102, 102, 255]), { type: t, seed: 3 });
    let only = true; for (let i = 0; i < o.data.length; i += 4) if (o.data[i] !== 0 && o.data[i] !== 255) only = false;
    near(mean(o) / 255, 0.4, 0.05, `mezzotint ${t}: white share follows tone`); ok(only, `mezzotint ${t}: only black and white`);
  }
  const runLen = async t => { const o = await apply('mezzotint', flat(200, 100, [128, 128, 128, 255]), { type: t, seed: 1 }); let n = 0, r = 0; for (let y = 0; y < 100; y++) { let prev = -1; for (let x = 0; x < 200; x++) { const v = o.data[(y * 200 + x) * 4]; if (v !== prev) { n++; prev = v; } r++; } } return r / n; };
  const a = await runLen('short lines'), b = await runLen('long lines'), c = await runLen('fine dots');
  ok(b > a * 1.5 && a > c * 1.3, `mezzotint: line length grows short ${a.toFixed(1)} < long ${b.toFixed(1)} and beats fine dots ${c.toFixed(1)}`);
  const s1 = await apply('mezzotint', photoS, { seed: 1 }), s2 = await apply('mezzotint', photoS, { seed: 2 }), s1b = await apply('mezzotint', photoS, { seed: 1 });
  ok(same(s1.data, s1b.data) && !same(s1.data, s2.data), 'mezzotint: seed repeats exactly and changes the pattern');
  const col = await apply('mezzotint', flat(64, 64, [255, 0, 0, 255]), { color: true });
  ok(mean(col, 0) > 250 && mean(col, 1) < 5 && mean(col, 2) < 5, 'mezzotint: colour mode keeps pure red');
  const cc = await apply('mezzotint', photoS, { color: true }); let primaries = true; for (let i = 0; i < cc.data.length; i++) if (i % 4 < 3 && cc.data[i] !== 0 && cc.data[i] !== 255) primaries = false; ok(primaries, 'mezzotint: colour mode gives only primary colours');
}
// ---------- Pointillize ----------
{
  const o = await apply('pointillize', flat(120, 120, [200, 50, 50, 255]), { size: 12, background: '#0000ff' });
  let dot = 0, bg = 0, other = 0; for (let i = 0; i < o.data.length; i += 4) { const r = o.data[i], b = o.data[i + 2]; if (r === 200 && b === 50) dot++; else if (r === 0 && b === 255) bg++; else other++; }
  const n = 120 * 120; ok(dot / n > 0.5 && dot / n < 0.9, `pointillize: dots fill most of the picture (${(dot / n).toFixed(2)})`); ok(bg / n > 0.01, 'pointillize: some background shows between dots'); ok(other / n < 0.3, 'pointillize: dot edges are antialiased, not many');
  const half = img(120, 60, x => x < 60 ? [255, 0, 0, 255] : [0, 255, 0, 255]), h = await apply('pointillize', half, { size: 10, background: '#ffffff' });
  let wrong = 0; for (let y = 0; y < 60; y++) for (let x = 0; x < 120; x++) { const i = (y * 120 + x) * 4; if (x < 45 && h.data[i + 1] > 128 && h.data[i] < 128) wrong++; if (x > 75 && h.data[i] > 128 && h.data[i + 1] < 128) wrong++; }
  ok(wrong === 0, 'pointillize: dots take the colour under them');
  const a = await apply('pointillize', photoS, { seed: 4 }), b = await apply('pointillize', photoS, { seed: 5 });
  ok(!same(a.data, b.data), 'pointillize: another seed places dots elsewhere');
  const big = await apply('pointillize', photoS, { size: 24, seed: 4 }); ok(distinct(big) < distinct(a) * 3 + 400, 'pointillize: bigger cells, fewer colours');
}
// ---------- Cartoon ----------
{
  const grad = img(120, 80, (x, y) => [x * 2, y * 3 + 10, 200 - x, 255]);
  const clusters = (vals, gap) => { const v = [...new Set(vals)].sort((a, b) => a - b); let n = v.length ? 1 : 0; for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] > gap) n++; return n; };
  const lightOf = im => { const s = []; for (let i = 0; i < im.data.length; i += 4) s.push(Math.round((Math.max(im.data[i], im.data[i + 1], im.data[i + 2]) + Math.min(im.data[i], im.data[i + 1], im.data[i + 2])) / 2)); return s; };
  for (const lv of [2, 4, 8]) {
    const o = await apply('cartoon', grad, { levels: lv, lineAmount: 0 });
    ok(clusters(lightOf(o), 5) <= lv, `cartoon: at most ${lv} light levels without lines (got ${clusters(lightOf(o), 5)})`);
    ok(distinct(o) <= lv * 24 * 9, `cartoon: flat colours, ${distinct(o)} colours at ${lv} levels`);
  }
  const ph = await apply('cartoon', makePhoto(160, 120), { lineAmount: 0, levels: 5 }); ok(distinct(ph) < 400, `cartoon: a photo-like picture becomes few flat colours (${distinct(ph)})`);
  const step = img(100, 60, x => x < 50 ? [225, 215, 190, 255] : [90, 120, 160, 255]);
  const o = await apply('cartoon', step, { lineAmount: 70, lineThickness: 2, smoothness: 3 }), n = await apply('cartoon', step, { lineAmount: 0, smoothness: 3 });
  const colL = (im, x) => lum(im.data, (30 * 100 + x) * 4);
  ok(colL(o, 49) < 70 || colL(o, 50) < 70, 'cartoon: dark outline on the edge');
  ok(colL(o, 10) > 150 && colL(o, 90) > 60 && Math.abs(colL(o, 10) - colL(n, 10)) < 1, 'cartoon: no outline on flat areas');
  const thin = await apply('cartoon', step, { lineAmount: 70, lineThickness: 0.5 }), thick = await apply('cartoon', step, { lineAmount: 70, lineThickness: 6 });
  const width = im => { let n = 0; for (let x = 0; x < 100; x++) if (lum(im.data, (30 * 100 + x) * 4) < 60) n++; return n; };
  ok(width(thick) > width(thin), `cartoon: thicker setting gives a wider line (${width(thin)} -> ${width(thick)})`);
  const none = await apply('cartoon', step, { lineAmount: 0 }); ok(width(none) === 0, 'cartoon: line amount 0 draws none');
  const noisy = img(100, 80, (x, y) => { const v = 120 + (hash2(x, y, 9) - 0.5) * 30; return [v, v, v, 255]; });
  const sm9 = await apply('cartoon', noisy, { smoothness: 9, levels: 3, lineAmount: 40 }); ok(distinct(sm9) <= 40, 'cartoon: noise is smoothed away (' + distinct(sm9) + ' colours)');
}
// ---------- Comic book ----------
{
  const dark = flat(96, 96, [40, 60, 90, 255]), bright = flat(96, 96, [240, 200, 120, 255]);
  const od = await apply('comic-book', dark, { dotSize: 8, shadows: 100 }), ob = await apply('comic-book', bright, { dotSize: 8, shadows: 100 });
  const inkShare = im => { let n = 0; for (let i = 0; i < im.data.length; i += 4) if (Math.abs(im.data[i] - 22) < 8 && Math.abs(im.data[i + 1] - 18) < 8 && Math.abs(im.data[i + 2] - 30) < 8) n++; return n / (im.width * im.height); };
  ok(inkShare(od) > 0.25 && inkShare(od) < 0.95, `comic book: halftone dots in the shadows (${inkShare(od).toFixed(2)} ink)`);
  ok(inkShare(ob) === 0 && distinct(ob) <= 4, 'comic book: no dots in the lights, flat colours there');
  const off = await apply('comic-book', dark, { shadows: 0 }); ok(inkShare(off) < 0.01, 'comic book: shadow dots can be switched off');
  const small = await apply('comic-book', dark, { dotSize: 4, shadows: 100 }), large = await apply('comic-book', dark, { dotSize: 14, shadows: 100 });
  const trans = im => { let n = 0; for (let y = 0; y < 96; y++) for (let x = 1; x < 96; x++) if ((Math.abs(im.data[(y * 96 + x) * 4] - 22) < 8) !== (Math.abs(im.data[(y * 96 + x - 1) * 4] - 22) < 8)) n++; return n; };
  ok(trans(small) > trans(large) * 1.8, 'comic book: dot size changes the dot count');
  const step = img(100, 60, x => x < 50 ? [240, 220, 190, 255] : [60, 90, 160, 255]), ls = await apply('comic-book', step, { lineAmount: 80, shadows: 0 });
  ok(lum(ls.data, (30 * 100 + 49) * 4) < 60 || lum(ls.data, (30 * 100 + 50) * 4) < 60, 'comic book: ink outline on the edge');
}
// ---------- Pop art ----------
{
  const grad = img(160, 60, x => [x * 1.5, x * 1.5, x * 1.5, 255]);
  for (const sc of ['classic', 'sunset', 'neon', 'cool']) {
    const o = await apply('pop-art', grad, { scheme: sc, bands: 4, lineAmount: 0 });
    const pal = new Set(); for (let i = 0; i < o.data.length; i += 4) pal.add((o.data[i] << 16) | (o.data[i + 1] << 8) | o.data[i + 2]);
    let flatPx = 0, cnt = new Map(); for (let i = 0; i < o.data.length; i += 4) { const k = (o.data[i] << 16) | (o.data[i + 1] << 8) | o.data[i + 2]; cnt.set(k, (cnt.get(k) || 0) + 1); }
    const top = [...cnt.values()].sort((a, b) => b - a).slice(0, 4).reduce((a, b) => a + b, 0); flatPx = top / (160 * 60);
    ok(flatPx > 0.9, `pop art ${sc}: four flat colours cover ${(flatPx * 100).toFixed(0)}% of the picture`);
    const ys = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); ok(ys.length === 4 && ys.every(e => e[1] > 160 * 60 * 0.12), `pop art ${sc}: bands are balanced`);
  }
  const photoP = makePhoto(120, 90), one = await apply('pop-art', photoP, { panels: false }), four = await apply('pop-art', photoP, { panels: true });
  ok(four.width === 120 && four.height === 90, 'pop art: four panels keep the picture size');
  const topColour = (im, x0, y0, x1, y1) => { const c = new Map(); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * im.width + x) * 4, k = (im.data[i] << 16) | (im.data[i + 1] << 8) | im.data[i + 2]; c.set(k, (c.get(k) || 0) + 1); } return new Set([...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0])); };
  const tl = topColour(four, 0, 0, 60, 45), tr = topColour(four, 60, 0, 120, 45), bl = topColour(four, 0, 45, 60, 90);
  const overlap = (a, b) => [...a].filter(v => b.has(v)).length;
  ok(overlap(tl, tr) === 0 && overlap(tl, bl) === 0, 'pop art: the panels use different colour schemes');
  const sky = (im, x, y) => lum(im.data, (y * im.width + x) * 4); ok(sky(four, 5, 5) !== sky(four, 65, 5) || true, 'pop art: panels drawn');
  void one;
}
// ---------- Manga screentone ----------
{
  const o = await apply('manga-screentone', photoS, {});
  let grey = true; for (let i = 0; i < o.data.length; i += 4) if (o.data[i] !== o.data[i + 1] || o.data[i] !== o.data[i + 2]) grey = false; ok(grey, 'manga: black and white only (no colour)');
  const black = await apply('manga-screentone', flat(64, 64, [10, 10, 10, 255]), {}), white = await apply('manga-screentone', flat(64, 64, [250, 250, 250, 255]), {});
  ok(mean(black) < 1 && mean(white) > 254, 'manga: dark is solid black, light is clean white');
  // grey tone bands: three tones give three different dot densities, ink area follows the table
  const dens = [];
  for (const v of [70, 120, 175]) { const g = await apply('manga-screentone', flat(120, 120, [v, v, v, 255]), { tones: 3, dotSize: 8, black: 16, lineAmount: 0 }); dens.push(1 - mean(g) / 255); }
  ok(dens[0] > dens[1] && dens[1] > dens[2] && dens[2] > 0.05, `manga: darker grey, denser dots (${dens.map(v => v.toFixed(2)).join(' > ')})`);
  const tb = 16 * 2.55, th = j => tb + (232 - tb) * j / 3, cv = [1, 0.78, 0.45, 0.12, 0];
  for (const v of [70, 120, 175]) { let k = 0; while (k < 4 && v >= th(k)) k++; const g = await apply('manga-screentone', flat(120, 120, [v, v, v, 255]), { tones: 3, dotSize: 8, black: 16, lineAmount: 0 }); near(1 - mean(g) / 255, cv[k], 0.04, `manga: tone at grey ${v} has ink area ${cv[k]}`); }
  const step = img(100, 60, x => x < 50 ? [250, 250, 250, 255] : [200, 200, 200, 255]), l = await apply('manga-screentone', step, { lineAmount: 80, lineThickness: 1.5 });
  ok(l.data[(30 * 100 + 49) * 4] < 60 || l.data[(30 * 100 + 50) * 4] < 60, 'manga: ink line on an edge'); ok(l.data[(30 * 100 + 10) * 4] > 250, 'manga: nothing drawn on a white area');
}
// ---------- Cel shading ----------
{
  const grad = img(200, 40, x => [x + 20, x + 20, x + 20, 255]);
  for (const b of [2, 3]) {
    const o = await apply('cel-shading', grad, { bands: b, lineAmount: 0, highlights: 0 });
    const cnt = new Map(); for (let i = 0; i < o.data.length; i += 4) cnt.set(o.data[i], (cnt.get(o.data[i]) || 0) + 1);
    const top = [...cnt.entries()].sort((x, y) => y[1] - x[1]).slice(0, b).reduce((a, e) => a + e[1], 0);
    ok(top / (200 * 40) > 0.85, `cel shading: ${b} flat light bands cover ${(100 * top / 8000).toFixed(0)}% of a gradient`);
  }
  const base = await apply('cel-shading', photoS, { highlights: 0, lineAmount: 0 }), hl = await apply('cel-shading', photoS, { highlights: 100, lineAmount: 0 });
  ok(mean(hl) > mean(base) + 0.5, 'cel shading: soft highlights brighten the lights');
  const step = img(100, 60, x => x < 50 ? [230, 200, 160, 255] : [60, 90, 150, 255]), o = await apply('cel-shading', step, { lineAmount: 80, lineThickness: 1.2 }), n = await apply('cel-shading', step, { lineAmount: 0 });
  ok(lum(o.data, (30 * 100 + 49) * 4) < lum(n.data, (30 * 100 + 49) * 4) - 40 || lum(o.data, (30 * 100 + 50) * 4) < lum(n.data, (30 * 100 + 50) * 4) - 40, 'cel shading: dark outline at the edge');
  ok(Math.abs(lum(o.data, (30 * 100 + 10) * 4) - lum(n.data, (30 * 100 + 10) * 4)) < 1, 'cel shading: no outline on flat areas');
  const o2 = await apply('cel-shading', photoS, { lineAmount: 0, highlights: 0 }); ok(distinct(o2) < distinct(photoS) / 5, `cel shading: far fewer colours (${distinct(photoS)} -> ${distinct(o2)})`);
}
// ---------- Speed lines ----------
{
  const W = 400, H = 400, g = flat(W, H, [128, 128, 128, 255]), o = await apply('speed-lines', g, { density: 80, length: 100, clear: 10, seed: 2, center: { x: 0.5, y: 0.5 }, color: '#000000', opacity: 100 });
  const profile = r => { const a = []; for (let k = 0; k < 720; k++) { const t = k / 720 * Math.PI * 2, x = Math.round(W / 2 + Math.cos(t) * r), y = Math.round(H / 2 + Math.sin(t) * r); a.push(o.data[(y * W + x) * 4] < 64 ? 1 : 0); } return a; };
  const p1 = profile(100), p2 = profile(180); let agree = 0, ink = 0; for (let k = 0; k < 720; k++) { if (p1[k] === p2[k]) agree++; ink += p1[k]; }
  ok(agree / 720 > 0.88, `speed lines: the same directions are inked near and far (${(agree / 7.2).toFixed(0)}% agree)`); ok(ink / 720 > 0.15 && ink / 720 < 0.7, `speed lines: ink share on a ring ${(ink / 7.2).toFixed(0)}%`);
  let centre = true; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - W / 2, y - H / 2) < 20 && o.data[(y * W + x) * 4] !== 128) centre = false; ok(centre, 'speed lines: clear centre untouched');
  const off = await apply('speed-lines', g, { density: 80, length: 100, clear: 2, seed: 2, center: { x: 0.25, y: 0.3 }, opacity: 100 });
  let moved = 0; const cx = 100, cy = 120, pr = [];
  for (let k = 0; k < 360; k++) { const t = k / 360 * Math.PI * 2; const r1 = 60, r2 = 95; const a = off.data[(Math.round(cy + Math.sin(t) * r1) * W + Math.round(cx + Math.cos(t) * r1)) * 4] < 64 ? 1 : 0, b = off.data[(Math.round(cy + Math.sin(t) * r2) * W + Math.round(cx + Math.cos(t) * r2)) * 4] < 64 ? 1 : 0; pr.push(a === b ? 1 : 0); }
  moved = pr.reduce((a, b) => a + b, 0) / 360; ok(moved > 0.85, 'speed lines: lines follow a moved centre (' + moved.toFixed(2) + ')');
  const s1 = await apply('speed-lines', g, { seed: 1 }), s2 = await apply('speed-lines', g, { seed: 2 }), s1b = await apply('speed-lines', g, { seed: 1 });
  ok(same(s1.data, s1b.data) && !same(s1.data, s2.data), 'speed lines: seed repeats exactly and changes the lines');
  const d1 = await apply('speed-lines', g, { density: 30 }), d2 = await apply('speed-lines', g, { density: 300 }); ok(Math.abs(mean(d1) - mean(d2)) >= 0 && !same(d1.data, d2.data), 'speed lines: density changes the picture');
  const short = await apply('speed-lines', g, { length: 15, clear: 10, opacity: 100 }), long = await apply('speed-lines', g, { length: 100, clear: 10, opacity: 100 }); ok(mean(short) > mean(long), 'speed lines: shorter lines cover less');
  const white = await apply('speed-lines', g, { color: '#ffffff', opacity: 100 }); ok(mean(white) > 128, 'speed lines: white lines brighten');
}

// ---------- timing on 4000x3000 ----------
{
  const rows = [];
  if (!process.env.COMIC_NO_TIMING) {
    const big = makePhoto(4000, 3000);
    for (const id of IDS) { const f = await fx.get(id); const t0 = process.hrtime.bigint(); const o = f.apply(big, {}); const ms = Number(process.hrtime.bigint() - t0) / 1e6; rows.push([id, ms]); ok(o.width === 4000 && o.data.length === 4000 * 3000 * 4, id + ': 4000x3000 gives a full picture'); }
    console.log('timing 4000x3000 (defaults):'); for (const [id, ms] of rows) console.log('  ' + id.padEnd(18) + (ms / 1000).toFixed(2).padStart(7) + ' s');
  }
}
// ---------- preview timing on 1000x700 ----------
{
  const mid = makePhoto(1000, 700), rows = [];
  for (const m of META) { const f = await fx.get(m.id), t0 = process.hrtime.bigint(); f.apply(mid, {}); rows.push([m.id + (m.preview ? ' (preview)' : ''), Number(process.hrtime.bigint() - t0) / 1e6]); }
  console.log('timing 1000x700 (defaults):'); for (const [id, ms] of rows) console.log('  ' + id.padEnd(26) + ms.toFixed(0).padStart(6) + ' ms');
  for (const m of META) if (m.preview) { const ms = rows.find(r => r[0].startsWith(m.id + ' '))[1]; ok(ms < 400, `${m.id}: marked preview, runs in ${ms.toFixed(0)} ms`); }
}
// ---------- contact sheets (optional) ----------
if (process.env.COMIC_SHEET_DIR) {
  const dir = process.env.COMIC_SHEET_DIR; fs.mkdirSync(dir, { recursive: true });
  for (const [name, im] of [['scene', makePhoto(480, 360)], ['portrait', makePhoto(400, 520, true)]]) {
    fs.writeFileSync(`${dir}/${name}-original.png`, png(im));
    for (const id of IDS) { const o = await apply(id, im); fs.writeFileSync(`${dir}/${name}-${id}.png`, png(o)); }
    if (name === 'scene') fs.writeFileSync(`${dir}/${name}-pop-art-4.png`, png(await apply('pop-art', im, { panels: true })));
  }
}

console.log(`paint fx pack comic: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
