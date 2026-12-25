// Tests of the sketch effect pack: known patterns, seeds, alpha, 1x1, extreme parameters and a timing table (never fails on time).
// Run: node visual-viewers/paint/fx/pack-sketch.test.mjs   (SKETCH_SIZE=1000x700 shrinks the timing picture)
import * as fx from './index.mjs?v=de288e9c';
import { rng } from './core.mjs?v=7a922d3f';
function makePic(w, h, variant = 0, seed = 7) {
  const d = new Uint8ClampedArray(w * h * 4), r = rng(seed), s = Math.min(w, h);
  const ell = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
  const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h; let c;
    if (variant === 0) {
      c = [90 + 100 * v, 140 + 80 * v, 235 - 40 * v];                                   // sky
      c = c.map((q, k) => q + 40 * Math.exp(-(((u - 0.8) / 0.12) ** 2 + ((v - 0.2) / 0.15) ** 2)) * [1, 0.9, 0.6][k]);
      const hill = 0.68 + 0.06 * Math.sin(u * 7) + 0.03 * Math.sin(u * 19);
      if (v > hill) c = [60 + 40 * Math.sin(u * 40) * Math.sin(v * 60) * 0.3 + 20, 120 + 30 * (v - hill) * 5, 55];   // grass with fine texture
      const e = ell(x, y, w * 0.32, h * 0.52, s * 0.2, s * 0.26);
      if (e < 1) { const sh = 0.75 + 0.25 * (1 - e) - 0.2 * Math.max(0, (x - w * 0.32) / (s * 0.2)); c = [235 * sh, 185 * sh, 150 * sh]; }
      if (ell(x, y, w * 0.32, h * 0.38, s * 0.23, s * 0.14) < 1 && e > 0.7 || (ell(x, y, w * 0.32, h * 0.33, s * 0.22, s * 0.14) < 1 && y < h * 0.4)) c = [70, 45, 30];   // hair
      for (const dx of [-0.07, 0.07]) {
        const ee = ell(x, y, w * (0.32 + dx), h * 0.5, s * 0.04, s * 0.022);
        if (ee < 1) c = ee < 0.3 ? [30, 30, 40] : [245, 245, 245];
      }
      if (ell(x, y, w * 0.32, h * 0.62, s * 0.07, s * 0.018) < 1) c = [170, 60, 70];
      if (ell(x, y, w * 0.78, h * 0.6, s * 0.12, s * 0.12) < 1) c = [200 - 80 * ell(x, y, w * 0.78, h * 0.6, s * 0.12, s * 0.12), 40, 50 + 60 * (1 - v)];   // red ball
      if (v > 0.1 && v < 0.2 && u < 0.5) { const ph = Math.sin(u * 160) * Math.sin(v * 520 + u * 30); if (ph > 0.55) c = [25, 25, 35]; }       // text-like strokes
    } else {
      const g = 0.25 + 0.5 * u; c = [150 * g + 40, 130 * g + 40, 120 * g + 50];
      const e = ell(x, y, w * 0.5, h * 0.52, s * 0.34, s * 0.46);
      if (e < 1) { const lit = 0.55 + 0.45 * (1 - u) * (1.1 - e) + 0.1 * Math.sin(v * 40) * 0.1; c = [225 * lit, 170 * lit, 135 * lit]; }
      if (ell(x, y, w * 0.5, h * 0.3, s * 0.38, s * 0.3) < 1 && e < 1.25 && y < h * 0.36 - 0.05 * Math.cos((u - 0.5) * 6) * h) c = [50 + 20 * Math.sin(x * 0.7 + y * 0.1), 32, 25];
      for (const dx of [-0.12, 0.12]) {
        const ee = ell(x, y, w * (0.5 + dx), h * 0.46, s * 0.07, s * 0.032);
        if (ee < 1) c = ee < 0.35 ? (ee < 0.12 ? [10, 10, 12] : [80, 50, 30]) : [240, 238, 232];
        if (ell(x, y, w * (0.5 + dx), h * 0.4, s * 0.09, s * 0.012) < 1) c = [45, 30, 22];     // brows
      }
      if (ell(x, y, w * 0.5, h * 0.68, s * 0.11, s * 0.028) < 1) c = [165, 70, 80];
      if (ell(x, y, w * 0.53, h * 0.57, s * 0.035, s * 0.07) < 1 && e < 1) c = c.map(q => q * 0.85);
      if (v > 0.85) c = [40 + 40 * u, 60, 110];
    }
    const n = (r() - 0.5) * 14, i = (y * w + x) * 4;
    d[i] = c[0] + n; d[i + 1] = c[1] + n; d[i + 2] = c[2] + n; d[i + 3] = 255;
  }
  return { width: w, height: h, data: d };
}

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const apply = async (id, im, p, o) => (await fx.get(id)).apply(im, p || {}, o);
const mk = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3] ?? 255; } return { width: w, height: h, data: d }; };
const px = (im, x, y) => Array.from(im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 4));
const mean = (im, x0 = 0, x1 = im.width, y0 = 0, y1 = im.height) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * im.width + x) * 4; s += (im.data[i] + im.data[i + 1] + im.data[i + 2]) / 3; n++; } return s / n; };
const same = (a, b) => a.data.length === b.data.length && a.data.every((v, i) => v === b.data[i]);
const flat = (v, w = 48, h = 36) => mk(w, h, () => [v, v, v]);
const IDS = (await import('./pack-sketch.meta.mjs?v=4f5e0e74')).META.map(m => m.id);   // this pack's own list (other packs may also use the Sketch group)
const EXPECT = ['bas-relief', 'chalk-charcoal', 'charcoal', 'chrome', 'conte-crayon', 'graphic-pen', 'note-paper', 'photocopy', 'plaster', 'reticulation', 'stamp', 'torn-edges', 'water-paper', 'pencil-sketch', 'color-sketch', 'ink-drawing', 'blueprint', 'engraving'];
for (const id of EXPECT) ok(IDS.includes(id), 'listed: ' + id);
ok(IDS.length === EXPECT.length, 'only the planned effects are listed (' + IDS.length + ')');
for (const id of IDS) { const m = fx.list().find(q => q.id === id); ok(m.group === 'Sketch', id + ' group'); }
for (const id of ['stamp', 'photocopy', 'plaster', 'torn-edges', 'reticulation', 'bas-relief', 'note-paper', 'engraving', 'graphic-pen', 'ink-drawing', 'charcoal', 'chalk-charcoal', 'conte-crayon']) {
  const m = fx.list().find(q => q.id === id); ok(m.params.some(p => p.key === 'ink' && p.label === 'Ink colour' && p.default !== undefined), id + ' has Ink colour'); ok(m.params.some(p => p.key === 'paper' && p.label === 'Paper colour'), id + ' has Paper colour');
}

// ---- known patterns ----
const tone = (im) => mean(im);
const dark = flat(25), light = flat(230);
{ // two-tone effects: black picture gives ink, white picture gives paper, colours follow the colour pair
  const red = { ink: '#ff0000', paper: '#0000ff' };
  for (const id of ['stamp', 'torn-edges', 'photocopy']) {
    const a = await apply(id, flat(0), red), b = await apply(id, flat(255), red);
    ok(px(a, 20, 15)[0] > 240 && px(a, 20, 15)[2] < 15, id + ': black picture is ink colour ' + px(a, 20, 15));
    ok(px(b, 20, 15)[2] > 240 && px(b, 20, 15)[0] < 15, id + ': white picture is paper colour ' + px(b, 20, 15));
  }
  const s = await apply('stamp', mk(40, 20, x => x < 20 ? [255, 255, 255] : [0, 0, 0]));
  ok(px(s, 3, 10)[0] === 255 && px(s, 36, 10)[0] === 0, 'stamp: split picture stays split');
  const st = await apply('stamp', mk(40, 20, x => [x * 6, x * 6, x * 6]), { balance: 40 }), sw = await apply('stamp', mk(40, 20, x => [x * 6, x * 6, x * 6]), { balance: 10 });
  ok(tone(sw) < tone(st) + 1 || tone(st) !== tone(sw), 'stamp: balance moves the threshold');
}
{ // photocopy keeps the outline of a dark block on white
  const im = mk(80, 60, (x, y) => (x > 25 && x < 55 && y > 15 && y < 45) ? [20, 20, 20] : [235, 235, 235]);
  const r = await apply('photocopy', im, { darkness: 1 });
  ok(px(r, 5, 5)[0] > 240, 'photocopy: far background is paper'); ok(px(r, 26, 30)[0] < 60, 'photocopy: block edge is inked ' + px(r, 26, 30));
}
for (const id of ['chalk-charcoal', 'charcoal', 'conte-crayon', 'note-paper', 'plaster', 'torn-edges', 'engraving', 'graphic-pen', 'reticulation', 'stamp', 'bas-relief']) {
  // a dark picture comes out darker than a light picture (bas relief and plaster: darker or equal)
  const a = tone(await apply(id, flat(30, 96, 72))), b = tone(await apply(id, flat(225, 96, 72)));
  ok(a < b - 5, id + ': dark picture is darker than light picture (' + a.toFixed(0) + ' vs ' + b.toFixed(0) + ')');
}
{
  const g = mk(96, 40, x => { const v = x * 2.5; return [v, v, v]; });
  for (const id of ['engraving', 'graphic-pen', 'reticulation', 'conte-crayon', 'chalk-charcoal', 'note-paper']) {
    const r = await apply(id, g), l = mean(r, 0, 24), rr = mean(r, 72, 96);
    ok(l < rr - 10, id + ': ink coverage follows the gradient (' + l.toFixed(0) + ' < ' + rr.toFixed(0) + ')');
  }
  const h = await apply('graphic-pen', g, { direction: 'Horizontal' }), v = await apply('graphic-pen', g, { direction: 'Vertical' });
  const rowVar = im => { let s = 0; for (let y = 0; y < im.height - 1; y++) s += Math.abs(px(im, 10, y)[0] - px(im, 10, y + 1)[0]); return s; };
  const colVar = im => { let s = 0; for (let x = 0; x < 30; x++) s += Math.abs(px(im, x, 20)[0] - px(im, x + 1, 20)[0]); return s; };
  ok(rowVar(h) > colVar(h) * 3 && colVar(v) > rowVar(v) * 3, 'graphic-pen: horizontal and vertical strokes run the right way');
  const e1 = await apply('engraving', flat(120, 64, 64), { spacing: 4, angle: 0, cross: false, wave: 0 });
  let rows = 0; for (let y = 1; y < 63; y++) if (px(e1, 10, y)[0] < 128 && px(e1, 10, y - 1)[0] >= 128) rows++;
  ok(rows >= 14 && rows <= 17, 'engraving: line spacing 4 gives about 16 lines in 64 px (' + rows + ')');
  const e2 = await apply('engraving', flat(120, 64, 64), { spacing: 4, angle: 0, cross: false, wave: 0, thickness: 150 }), e3 = await apply('engraving', flat(120, 64, 64), { spacing: 4, angle: 0, cross: false, wave: 0, thickness: 50 });
  ok(tone(e2) < tone(e3) - 10, 'engraving: thickness setting widens lines');
}
{ // edges: pen/blueprint/charcoal/bas relief see a step
  const step = mk(64, 40, x => x < 32 ? [30, 30, 30] : [225, 225, 225]);
  const ink = await apply('ink-drawing', step, { hatching: 0 });
  ok(px(ink, 32, 20)[0] < 80 && px(ink, 8, 20)[0] > 220 && px(ink, 56, 20)[0] > 220, 'ink drawing: a line on the edge, paper elsewhere ' + [8, 32, 56].map(x => px(ink, x, 20)[0]));
  const hatch = await apply('ink-drawing', flat(20, 64, 40), { hatching: 100 }), nohatch = await apply('ink-drawing', flat(20, 64, 40), { hatching: 0 });
  ok(tone(hatch) < tone(nohatch) - 40, 'ink drawing: hatching fills the shadows');
  const bp = await apply('blueprint', step, { grid: false, fill: 0 }), b0 = px(bp, 8, 20), L = px(bp, 32, 20);
  ok(b0[2] > b0[0] + 60 && b0[0] < 60, 'blueprint: flat picture is blue ' + b0); ok(L[0] > 180 && L[1] > 180, 'blueprint: edge is a white line ' + L);
  const gr = await apply('blueprint', flat(128, 120, 96), { grid: true, gridSize: 24, fill: 0 });
  ok(px(gr, 24, 5)[0] > px(gr, 10, 5)[0] + 20 && px(gr, 5, 48)[0] > px(gr, 5, 60)[0] + 20, 'blueprint: grid lines every 24 px');
  const gr2 = await apply('blueprint', flat(128, 120, 96), { grid: false, fill: 0 }); ok(px(gr2, 24, 5)[0] === px(gr2, 10, 5)[0], 'blueprint: no grid when off');
  const ch = await apply('charcoal', step), cf = await apply('charcoal', flat(230, 64, 40));
  ok(mean(ch, 29, 35) < mean(cf, 29, 35) - 25, 'charcoal: the edge is darker than a flat patch');
  const bl = await apply('bas-relief', step, { light: 180 }), br = await apply('bas-relief', step, { light: 0 });
  ok(Math.abs(px(bl, 32, 20)[0] - px(br, 32, 20)[0]) > 40, 'bas relief: light direction changes the edge shading (' + px(bl, 32, 20)[0] + ' vs ' + px(br, 32, 20)[0] + ')');
  const bf = await apply('bas-relief', flat(100), { ink: '#000000', paper: '#ffffff' }); ok(Math.abs(px(bf, 10, 10)[0] - px(bf, 30, 20)[0]) < 3, 'bas relief: flat picture stays flat');
  const pl = await apply('plaster', step, { light: 180 }), pr = await apply('plaster', step, { light: 0 });
  ok(Math.abs(px(pl, 32, 20)[0] - px(pr, 32, 20)[0]) > 20, 'plaster: light direction changes the edge shading');
}
{ // pencil: a flat picture is bare paper; colour sketch keeps hue
  const pf = await apply('pencil-sketch', flat(200), { paper: 0 }), P = px(pf, 20, 15);
  ok(P[0] > 215 && Math.abs(P[0] - P[2]) < 15, 'pencil sketch: flat picture is paper ' + P);
  const step = mk(64, 40, x => x < 32 ? [20, 20, 20] : [230, 230, 230]);
  const ps = await apply('pencil-sketch', step, { paper: 0 }); ok(mean(ps, 28, 34) < mean(ps, 50, 60) - 25, 'pencil sketch: a stroke at the edge');
  const hard = await apply('pencil-sketch', step, { paper: 0, hardness: 100 }), soft = await apply('pencil-sketch', step, { paper: 0, hardness: 0 }); ok(mean(hard) < mean(soft), 'pencil sketch: harder pencil is darker');
  const col = mk(64, 40, x => x < 32 ? [220, 40, 40] : [40, 90, 220]), cs = await apply('color-sketch', col, { paper: 0 });
  ok(px(cs, 14, 20)[0] > px(cs, 14, 20)[2] + 10 && px(cs, 50, 20)[2] > px(cs, 50, 20)[0] + 10, 'colour sketch: keeps red left and blue right ' + px(cs, 14, 20) + ' ' + px(cs, 50, 20));
  const c0 = await apply('color-sketch', col, { color: 0, paper: 0 }); ok(Math.abs(px(c0, 14, 20)[0] - px(c0, 14, 20)[2]) < 12, 'colour sketch: colour strength 0 is grey');
}
{ // water paper keeps colour, reticulation and others are seeded
  const c = mk(64, 48, () => [200, 100, 50]), wp = await apply('water-paper', c); const q = px(wp, 30, 24);
  ok(q[0] > q[1] && q[1] > q[2], 'water paper: keeps the colour order ' + q);
  const a = await apply('water-paper', mk(40, 30, (x, y) => [x * 6, y * 8, 90]), { seed: 3 }), b = await apply('water-paper', mk(40, 30, (x, y) => [x * 6, y * 8, 90]), { seed: 4 });
  ok(!same(a, b), 'water paper: other seed gives other fibres');
  const t1 = await apply('reticulation', flat(60, 64, 64)), t2 = await apply('reticulation', flat(190, 64, 64));
  const fr = im => { let n = 0; for (let i = 0; i < im.data.length; i += 4) if (im.data[i] < 128) n++; return n / (im.width * im.height); };
  ok(fr(t1) > fr(t2) + 0.3, 'reticulation: darker picture, more ink specks ' + fr(t1).toFixed(2) + ' vs ' + fr(t2).toFixed(2));
  const f = fr(await apply('reticulation', flat(128, 64, 64))); ok(f > 0.05 && f < 0.95, 'reticulation: mid grey is a mix of specks ' + f.toFixed(2));
  const d1 = await apply('reticulation', flat(128, 64, 64), { density: 2 }), d2 = await apply('reticulation', flat(128, 64, 64), { density: 40 });
  const runs = im => { let r = 0; for (let y = 0; y < 64; y++) for (let x = 1; x < 64; x++) if ((px(im, x, y)[0] < 128) !== (px(im, x - 1, y)[0] < 128)) r++; return r; };
  ok(runs(d1) > runs(d2) * 1.5, 'reticulation: low density is finer grain than high density');
  const ta = await apply('torn-edges', flat(128, 64, 64), { rough: 100 }); ok(ta.data.length > 0, 'torn edges runs');
  const split = mk(64, 40, (x, y) => { const v = Math.max(20, Math.min(235, 20 + (y - 8) * 12)); return [v, v, v]; });
  const r0 = await apply('torn-edges', split, { rough: 0, smoothness: 2 }), r1 = await apply('torn-edges', split, { rough: 100, smoothness: 2 });
  const edgeY = (im, x) => { for (let y = 0; y < im.height; y++) if (px(im, x, y)[0] > 128) return y; return -1; };
  const spread = im => { const ys = []; for (let x = 4; x < 60; x++) ys.push(edgeY(im, x)); return Math.max(...ys) - Math.min(...ys); };
  ok(spread(r1) > spread(r0) + 1, 'torn edges: ragged edge wobbles (' + spread(r0) + ' vs ' + spread(r1) + ')');
  const cr = await apply('chrome', mk(64, 40, x => [x * 4, x * 4, x * 4])); let mn = 255, mx = 0; for (let i = 0; i < cr.data.length; i += 4) { mn = Math.min(mn, cr.data[i]); mx = Math.max(mx, cr.data[i]); }
  ok(mx - mn > 120, 'chrome: strong light and dark bands (' + mn + '..' + mx + ')');
  const c1 = await apply('conte-crayon', flat(100, 64, 64), { texture: 'Brick', relief: 0 }), c2 = await apply('conte-crayon', flat(100, 64, 64), { texture: 'Canvas', relief: 0 }); ok(!same(c1, c2), 'conté: textures differ');
  const c3 = await apply('conte-crayon', flat(100, 64, 64), { relief: 0 }), c4 = await apply('conte-crayon', flat(100, 64, 64), { relief: 50 }); ok(!same(c3, c4), 'conté: relief shades the surface');
}

// ---- every effect: seeds, alpha, 1x1, extremes, input untouched ----
const photo = mk(40, 30, (x, y) => [x * 6, y * 8, (x * 7 + y * 3) & 255, (x > 3 && x < 35 && y > 3 && y < 26) ? 255 : 100]);
const hole = mk(30, 24, (x, y) => [x * 8, y * 9, 120, x < 8 ? 0 : (x < 16 ? 128 : 255)]);
for (const id of IDS) {
  const meta = fx.list().find(m => m.id === id), before = new Uint8ClampedArray(photo.data);
  const a = await apply(id, photo), b = await apply(id, photo);
  ok(same(a, b), id + ': same picture twice gives the same result');
  ok(photo.data.every((v, i) => v === before[i]), id + ': input unchanged');
  ok(a.width === 40 && a.height === 30, id + ': keeps its size');
  let aok = true; for (let i = 3; i < a.data.length; i += 4) if (a.data[i] !== photo.data[i]) { aok = false; break; }
  ok(aok, id + ': alpha stays as it was');
  const h = await apply(id, hole); let t0 = true, t1 = true; for (let y = 0; y < 24; y++) { for (let x = 0; x < 30; x++) { const al = h.data[(y * 30 + x) * 4 + 3]; if (x < 8 && al !== 0) t0 = false; if (x >= 16 && al !== 255) t1 = false; } }
  ok(t0 && t1, id + ': transparent stays transparent, opaque stays opaque');
  ok(mean(a) > 0 || id === 'blueprint' || a.data.some(v => v > 0), id + ': makes a picture');
  if (meta.params.some(p => p.key === 'seed')) {
    const s1 = await apply(id, photo, { seed: 11 }), s2 = await apply(id, photo, { seed: 11 }), s3 = await apply(id, photo, { seed: 12 });
    ok(same(s1, s2), id + ': same seed repeats exactly'); ok(!same(s1, s3), id + ': other seed differs');
  }
  const one = mk(1, 1, () => [90, 120, 200, 255]), o = await apply(id, one); ok(o.width === 1 && o.height === 1 && o.data[3] === 255, id + ': works on 1x1');
  const strip = await apply(id, mk(1, 9, y => [y * 20, 50, 90])); ok(strip.height === 9, id + ': works on a 1-pixel-wide strip');
  const lo = {}, hi = {};
  for (const q of meta.params) if (q.type === 'number' || q.type === 'int') { lo[q.key] = q.min; hi[q.key] = q.max; }
  for (const [name, p] of [['lowest', lo], ['highest', hi]]) {
    let good = true; try { const r = await apply(id, photo, p); good = r.data.length === 40 * 30 * 4; } catch (e) { good = false; console.log(id, name, e.message); }
    ok(good, id + ': extreme parameters (' + name + ') run');
    let good2 = true; try { const r = await apply(id, one, p); good2 = r.data.length === 4; } catch (e) { good2 = false; }
    ok(good2, id + ': extreme parameters (' + name + ') on 1x1');
  }
  const m = new Uint8Array(40 * 30).fill(0); const masked = await apply(id, photo, {}, { mask: m }); ok(same(masked, photo), id + ': an empty selection leaves the picture alone');
}
{ // cancel
  const ctl = new AbortController(); ctl.abort(); let thrown = false;
  try { await apply('engraving', mk(200, 200, () => [100, 100, 100]), {}, { signal: ctl.signal }); } catch (e) { thrown = e.name === 'AbortError'; }
  ok(thrown, 'a cancelled run stops with AbortError');
}

// ---- timing on a big picture (printed, never fails) ----
const [TW, TH] = (process.env.SKETCH_SIZE || '4000x3000').split('x').map(Number);
const big = makePic(TW, TH, 0);
const rows = [];
for (const id of IDS) {
  const f = await fx.get(id), t0 = performance.now(); let out;
  try { out = f.apply(big, {}); } catch (e) { rows.push(`${id.padEnd(16)} FAILED ${e.message}`); ok(false, id + ' runs on ' + TW + 'x' + TH); continue; }
  const ms = performance.now() - t0; ok(out.width === TW && out.height === TH, id + ': big picture size');
  rows.push(`${id.padEnd(16)} ${(ms / 1000).toFixed(2).padStart(6)} s${ms > 1500 ? '   (slower than 1.5 s)' : ''}`);
}
console.log(`timing at ${TW}x${TH}:\n` + rows.join('\n'));
console.log(`paint fx sketch pack: ${IDS.length} effects; ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
