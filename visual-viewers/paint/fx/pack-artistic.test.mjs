// Tests of the artistic effect pack (node, no browser): measured known-pattern checks, seeds, alpha, tiny and extreme values, and a timing table.
// Run: node visual-viewers/paint/fx/pack-artistic.test.mjs     Contact sheets: ARTISTIC_SHEET=<folder> node ... (writes one PNG per effect, source first)
import * as fx from './index.mjs?v=de288e9c';
import { META } from './pack-artistic.meta.mjs?v=9697f370';
import { makePhoto, writePng } from './pack-artistic-samples.mjs';
import fs from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const run = async (id, im, p = {}) => (await fx.get(id)).apply(im, p);
const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const stat = (im, x0, y0, x1, y1) => { let s = 0, s2 = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = lum(im.data, (y * im.width + x) * 4); s += v; s2 += v * v; n++; } const m = s / n; return { mean: m, std: Math.sqrt(Math.max(0, s2 / n - m * m)) }; };
const whole = im => stat(im, 0, 0, im.width, im.height);
const distinct = (im, y) => { const set = new Set(); for (let x = 0; x < im.width; x++) { const i = (y * im.width + x) * 4; set.add(im.data[i] + ',' + im.data[i + 1] + ',' + im.data[i + 2]); } return set.size; };
const noisy = (w, h, base, amp, seed = 1) => img(w, h, (x, y) => { const n = ((Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453) % 1 + 1) % 1; return base.map(v => v + (n - 0.5) * amp); });
const differ = (a, b) => { let s = 0; for (let i = 0; i < a.data.length; i++) s += Math.abs(a.data[i] - b.data[i]); return s / a.data.length; };
const ids = META.map(m => m.id);

ok(ids.length === 15, 'fifteen effects listed, got ' + ids.length);
const listed = new Set(fx.list().map(m => m.id));
for (const id of ids) ok(listed.has(id), id + ' shows up in the library list');
for (const m of META) ok(m.group === 'Artistic' && m.tier === 1, m.id + ' is Artistic, tier 1');

const photo = makePhoto(160, 110, 0), seeded = META.filter(m => m.params.some(p => p.key === 'seed')).map(m => m.id);

// ---------- generic: deterministic, seeds, alpha, tiny, extreme ----------
for (const m of META) {
  const id = m.id, a = await run(id, photo), b = await run(id, photo);
  ok(a.data.every((v, i) => v === b.data[i]), id + ' repeats exactly');
  ok(!a.data.some(Number.isNaN), id + ' has no NaN');
  ok(differ(a, photo) > 1, id + ' really changes the picture');
  if (seeded.includes(id)) { const pp = id === 'paint-daubs' ? { brushType: 'sparkle' } : {}, a0 = await run(id, photo, pp), c = await run(id, photo, { ...pp, seed: 4242 }); ok(differ(a0, c) > 0.1, id + ' differs with another seed'); const c2 = await run(id, photo, { ...pp, seed: 4242 }); ok(differ(c, c2) === 0, id + ' repeats with the same seed'); }
  // alpha: transparent pixels stay transparent and nothing leaks colour; partial alpha stays
  const al = img(40, 30, (x, y) => (x < 10 ? [0, 0, 0, 0] : x < 20 ? [200, 60, 40, 128] : [230, 200, 60, 255]));
  const r = await run(id, al);
  let tOk = true, pOk = true, leak = 0;
  for (let y = 0; y < 30; y++) for (let x = 0; x < 40; x++) { const i = (y * 40 + x) * 4; if (x < 10 && (r.data[i + 3] !== 0 || r.data[i] || r.data[i + 1] || r.data[i + 2])) tOk = false; if (x >= 10 && x < 20 && r.data[i + 3] !== 128) pOk = false; if (x >= 10 && x < 15 && r.data[i] + r.data[i + 1] + r.data[i + 2] < 30) leak++; }
  ok(tOk, id + ' keeps transparent areas transparent'); ok(pOk, id + ' keeps partial alpha'); ok(leak < 10, id + ' does not bleed black from transparent areas (' + leak + ')');
  // tiny and extreme
  const one = img(1, 1, () => [200, 100, 50, 255]), two = img(7, 5, (x, y) => [x * 30, y * 40, 99, 255]);
  const lo = {}, hi = {}; for (const d of m.params) if (d.type === 'number' || d.type === 'int') { lo[d.key] = d.min; hi[d.key] = d.max; }
  for (const p of [{}, lo, hi]) { const t0 = Date.now(), r1 = await run(id, one, p), r2 = await run(id, two, p); ok(r1.data.length === 4 && !r1.data.some(Number.isNaN) && r2.data.length === 140, id + ' works on 1x1 and 7x5'); ok(Date.now() - t0 < 5000, id + ' extreme values do not hang'); }
  for (const p of [lo, hi]) { const r3 = await run(id, photo, p); ok(r3.width === 160 && !r3.data.some(Number.isNaN) && r3.data.every((v, i) => i % 4 !== 3 || v === 255), id + ' extreme values on a picture are sane'); }
  // edges are never black: a flat bright picture has no dark border
  const flat = img(48, 36, () => [220, 200, 180]), rf = await run(id, flat);
  let dark = 0; for (let x = 0; x < 48; x++) for (const y of [0, 35]) if (lum(rf.data, (y * 48 + x) * 4) < 90) dark++;
  for (let y = 0; y < 36; y++) for (const x of [0, 47]) if (lum(rf.data, (y * 48 + x) * 4) < 90) dark++;
  ok(dark === 0 || id === 'neon-glow', id + ' leaves no black border on a flat picture (' + dark + ')');
}

// ---------- known patterns ----------
{
  const grey = v => img(96, 64, () => [v, v, v]);
  // colored pencil: dark areas carry more ink than light ones, light paper stays light and keeps a paper tone
  const cpDark = whole(await run('colored-pencil', grey(70))), cpLight = whole(await run('colored-pencil', grey(235)));
  ok(cpDark.mean < cpLight.mean - 40, 'colored-pencil: dark source is darker than light source (' + cpDark.mean.toFixed(0) + ' vs ' + cpLight.mean.toFixed(0) + ')');
  ok(cpDark.std > cpLight.std + 3, 'colored-pencil: hatching shows in darks (std ' + cpDark.std.toFixed(1) + ' vs ' + cpLight.std.toFixed(1) + ')');
  const pb0 = whole(await run('colored-pencil', grey(240), { paper: 0 })), pb50 = whole(await run('colored-pencil', grey(240), { paper: 50 }));
  ok(pb50.mean > pb0.mean + 15, 'colored-pencil: paper brightness brightens the paper');
  const pw1 = whole(await run('colored-pencil', grey(110), { width: 1 })), pw20 = await run('colored-pencil', grey(110), { width: 20 });
  ok(Math.abs(pw1.std - whole(pw20).std) > 0.5 || differ(await run('colored-pencil', grey(110), { width: 1 }), pw20) > 3, 'colored-pencil: pencil width changes the hatching');
  const pr0 = whole(await run('colored-pencil', grey(110), { pressure: 0 })), pr15 = whole(await run('colored-pencil', grey(110), { pressure: 15 }));
  ok(pr15.mean < pr0.mean - 3, 'colored-pencil: more pressure, more ink');

  // cutout: a smooth ramp becomes a few flat levels
  const ramp = img(120, 40, x => [x * 2, x * 2, x * 2]);
  for (const n of [2, 3, 6]) { const o = await run('cutout', ramp, { levels: n, edgeSimplicity: 2 }); ok(distinct(o, 20) <= n + 2, `cutout: ${n} levels gives at most ${n + 2} colours on a ramp (${distinct(o, 20)})`); }
  const o2 = await run('cutout', ramp, { levels: 2 }), o8 = await run('cutout', ramp, { levels: 8 });
  ok(distinct(o8, 20) > distinct(o2, 20), 'cutout: more levels, more colours');
  const nz = noisy(64, 64, [85, 85, 85], 60), c0 = await run('cutout', nz, { levels: 4, edgeSimplicity: 0 }), c10 = await run('cutout', nz, { levels: 4, edgeSimplicity: 10 });
  ok(whole(c10).std < whole(c0).std * 0.6 + 1, 'cutout: simplicity removes speckles (' + whole(c0).std.toFixed(1) + ' -> ' + whole(c10).std.toFixed(1) + ')');
  const step = img(64, 32, x => (x < 32 ? [30, 30, 30] : [220, 220, 220])), cs = await run('cutout', step, { levels: 4 });
  ok(lum(cs.data, (16 * 64 + 4) * 4) < 70 && lum(cs.data, (16 * 64 + 60) * 4) > 190, 'cutout: the two sides of a step stay dark and light');

  // dry brush: simplifies speckles, keeps a two-tone layout and hue
  const dn = noisy(80, 60, [180, 120, 60], 50), db = await run('dry-brush', dn);
  ok(whole(db).std < whole(dn).std, 'dry-brush: smooths a noisy flat (' + whole(dn).std.toFixed(1) + ' -> ' + whole(db).std.toFixed(1) + ')');
  const dm = db.data; let r = 0, b = 0; for (let i = 0; i < dm.length; i += 4) { r += dm[i]; b += dm[i + 2]; }
  ok(r > b * 1.5, 'dry-brush: keeps the warm colour');
  const two = img(80, 40, x => (x < 40 ? [200, 40, 40] : [40, 40, 200])), dt = await run('dry-brush', two);
  ok(dt.data[(20 * 80 + 8) * 4] > 130 && dt.data[(20 * 80 + 72) * 4 + 2] > 130 && dt.data[(20 * 80 + 8) * 4 + 2] < 110, 'dry-brush: red side stays red, blue side stays blue');
  ok(differ(await run('dry-brush', photo, { size: 0 }), await run('dry-brush', photo, { size: 10 })) > 3, 'dry-brush: brush size matters');

  // film grain: stronger in midtones and darks than in highlights; none at 0
  const g0 = await run('film-grain', grey(128), { grain: 0, area: 0 });
  ok(differ(g0, grey(128)) < 0.6, 'film-grain: grain 0 and highlight area 0 leaves the picture alone');
  const gm = whole(await run('film-grain', grey(110), { grain: 10, area: 0 })), gd = whole(await run('film-grain', grey(40), { grain: 10, area: 0 })), gh = whole(await run('film-grain', grey(245), { grain: 10, area: 0 }));
  ok(gm.std > 3 && gd.std > 2, 'film-grain: grain is visible in mid and dark tones (' + gm.std.toFixed(1) + ', ' + gd.std.toFixed(1) + ')');
  ok(gm.std > gh.std * 1.6, 'film-grain: weaker in the highlights (' + gm.std.toFixed(1) + ' vs ' + gh.std.toFixed(1) + ')');
  const gl = whole(await run('film-grain', grey(110), { grain: 4 })), gh2 = whole(await run('film-grain', grey(110), { grain: 18 }));
  ok(gh2.std > gl.std * 1.8, 'film-grain: grain amount scales the grain');
  const gi0 = whole(await run('film-grain', grey(110), { intensity: 0 })), gi10 = whole(await run('film-grain', grey(110), { intensity: 10 }));
  ok(gi10.std > gi0.std * 1.3, 'film-grain: intensity scales the grain');
  const glow0 = whole(await run('film-grain', grey(225), { grain: 0, area: 0 })), glow20 = whole(await run('film-grain', grey(225), { grain: 0, area: 20 }));
  ok(glow20.mean > glow0.mean + 4, 'film-grain: highlight area brightens light parts');

  // fresco: darker and contrastier than the source
  const fr = await run('fresco', photo);
  ok(whole(fr).mean < whole(photo).mean - 15, 'fresco: darker than the source (' + whole(photo).mean.toFixed(0) + ' -> ' + whole(fr).mean.toFixed(0) + ')');
  ok(differ(await run('fresco', photo, { size: 0 }), await run('fresco', photo, { size: 10 })) > 3, 'fresco: brush size matters');
  ok(differ(await run('fresco', photo, { texture: 1 }), await run('fresco', photo, { texture: 3 })) > 0.5, 'fresco: texture matters');

  // neon glow: a bright line on black glows in the glow colour, far away stays dark
  const line = img(81, 41, (x, y) => (Math.abs(y - 20) <= 1 ? [255, 255, 255] : [0, 0, 0])), ng = await run('neon-glow', line, { color: '#0000ff', size: 8, brightness: 60 });
  const near = (26 * 81 + 40) * 4, far = (2 * 81 + 40) * 4;
  ok(ng.data[near + 2] > ng.data[near] + 25 && ng.data[near + 2] > ng.data[far + 2] + 30, 'neon-glow: glow beside the line is in the glow colour and brighter than far away');
  const ngS = await run('neon-glow', line, { color: '#0000ff', size: 2, brightness: 60 }), ngL = await run('neon-glow', line, { color: '#0000ff', size: 20, brightness: 60 });
  const reach = im => { let n = 0; for (let y = 0; y < 41; y++) if (im.data[(y * 81 + 40) * 4 + 2] > 40) n++; return n; };
  ok(reach(ngL) > reach(ngS) + 3, 'neon-glow: glow size widens the glow (' + reach(ngS) + ' -> ' + reach(ngL) + ' rows)');
  const ngB0 = whole(await run('neon-glow', line, { brightness: 5 })), ngB1 = whole(await run('neon-glow', line, { brightness: 100 }));
  ok(ngB1.mean > ngB0.mean * 1.3, 'neon-glow: brightness raises the glow');
  const ngR = await run('neon-glow', line, { color: '#ff0000', size: 8, brightness: 60 });
  ok(ngR.data[near] > ngR.data[near + 2] + 25, 'neon-glow: colour follows the colour parameter');

  // paint daubs: smooths noise; brush types differ in the ways their names say
  const pn = noisy(80, 60, [140, 110, 90], 50), pd = await run('paint-daubs', pn, { size: 10 });
  ok(whole(pd).std < whole(pn).std * 0.5, 'paint-daubs: smooths speckles (' + whole(pn).std.toFixed(1) + ' -> ' + whole(pd).std.toFixed(1) + ')');
  const slope = im => { let m = 0; const y = 30; for (let x = 1; x < im.width; x++) m = Math.max(m, Math.abs(lum(im.data, (y * im.width + x) * 4) - lum(im.data, (y * im.width + x - 1) * 4))); return m; };
  const edge = img(80, 60, x => (x < 40 ? [40, 40, 40] : [210, 210, 210])), ws = await run('paint-daubs', edge, { brushType: 'wide sharp', size: 12 }), wb = await run('paint-daubs', edge, { brushType: 'wide blurry', size: 12 });
  ok(slope(ws) > slope(wb) + 8, 'paint-daubs: wide sharp has a sharper edge than wide blurry (' + slope(ws).toFixed(0) + ' vs ' + slope(wb).toFixed(0) + ')');
  const lr = whole(await run('paint-daubs', photo, { brushType: 'light rough' })), dr = whole(await run('paint-daubs', photo, { brushType: 'dark rough' }));
  ok(lr.mean > dr.mean + 10, 'paint-daubs: light rough is lighter than dark rough');
  const sp = await run('paint-daubs', photo, { brushType: 'sparkle' }), sm = await run('paint-daubs', photo, { brushType: 'simple' });
  ok(whole(sp).mean > whole(sm).mean + 1, 'paint-daubs: sparkle adds light');
  ok(differ(await run('paint-daubs', photo, { size: 2 }), await run('paint-daubs', photo, { size: 30 })) > 3, 'paint-daubs: brush size matters');
  for (const t of ['simple', 'light rough', 'dark rough', 'wide sharp', 'wide blurry', 'sparkle']) ok(differ(await run('paint-daubs', photo, { brushType: t }), sm) > 0 || t === 'simple', 'paint-daubs: ' + t + ' differs from simple');

  // palette knife: flattens and keeps the layout
  const kn = await run('palette-knife', pn, { size: 8 });
  ok(whole(kn).std < whole(pn).std * 0.6, 'palette-knife: flattens speckles (' + whole(pn).std.toFixed(1) + ' -> ' + whole(kn).std.toFixed(1) + ')');
  const ke = await run('palette-knife', edge, { size: 6 });
  ok(stat(ke, 2, 10, 20, 50).mean < 90 && stat(ke, 60, 10, 78, 50).mean > 160, 'palette-knife: dark and light sides keep their places');
  const k0 = await run('palette-knife', photo, { softness: 0 }), k10 = await run('palette-knife', photo, { softness: 10 });
  const rough = im => { let s = 0; for (let y = 0; y < im.height; y++) for (let x = 1; x < im.width; x++) s += Math.abs(lum(im.data, (y * im.width + x) * 4) - lum(im.data, (y * im.width + x - 1) * 4)); return s; };
  ok(rough(k10) < rough(k0), 'palette-knife: softness smooths the result');
  ok(differ(await run('palette-knife', photo, { size: 4 }), await run('palette-knife', photo, { size: 20 })) > 3 && differ(await run('palette-knife', photo, { detail: 1 }), await run('palette-knife', photo, { detail: 3 })) > 0.5, 'palette-knife: size and detail matter');

  // plastic wrap: flat stays flat, a bump gets a glossy highlight, strength scales it
  const fl = await run('plastic-wrap', grey(120)); ok(whole(fl).std < 1.5, 'plastic-wrap: a flat picture gets no highlights');
  const bump = img(100, 100, (x, y) => { const v = 60 + 150 * Math.exp(-(((x - 50) ** 2 + (y - 50) ** 2) / 500)); return [v, v, v]; });
  const pw = await run('plastic-wrap', bump, { strength: 20 }), pw0 = await run('plastic-wrap', bump, { strength: 0 });
  const mx = im => { let m = 0; for (let i = 0; i < im.data.length; i += 4) m = Math.max(m, im.data[i]); return m; };
  ok(mx(pw) >= 250, 'plastic-wrap: a bump shines (max ' + mx(pw).toFixed(0) + ')');
  ok(whole(pw).mean > whole(pw0).mean + 3, 'plastic-wrap: strength adds gloss');
  ok(whole(pw).std > whole(bump).std * 0.8, 'plastic-wrap: the shape is still readable');
  ok(differ(await run('plastic-wrap', photo, { smoothness: 1 }), await run('plastic-wrap', photo, { smoothness: 15 })) > 3 && differ(await run('plastic-wrap', photo, { detail: 1 }), await run('plastic-wrap', photo, { detail: 15 })) > 3, 'plastic-wrap: smoothness and detail matter');

  // poster edges: few colours plus dark lines at the edges
  const pr = await run('poster-edges', ramp, { posterization: 5, thickness: 0 }), pr0b = await run('poster-edges', ramp, { posterization: 0, thickness: 0 });
  ok(distinct(pr, 20) < distinct(pr0b, 20), 'poster-edges: higher posterization, fewer colours (' + distinct(pr0b, 20) + ' -> ' + distinct(pr, 20) + ')');
  ok(distinct(pr, 20) <= 8, 'poster-edges: a ramp becomes a handful of bands (' + distinct(pr, 20) + ')');
  const pe = await run('poster-edges', edge, { thickness: 2, intensity: 10 });
  let minL = 255; for (let x = 34; x < 46; x++) minL = Math.min(minL, lum(pe.data, (30 * 80 + x) * 4));
  ok(minL < 40, 'poster-edges: a dark line sits on the edge (' + minL.toFixed(0) + ')');
  const pe0 = await run('poster-edges', edge, { thickness: 2, intensity: 0 }); let minL0 = 255; for (let x = 34; x < 46; x++) minL0 = Math.min(minL0, lum(pe0.data, (30 * 80 + x) * 4));
  ok(minL0 > minL + 0 && whole(pe0).mean >= whole(pe).mean, 'poster-edges: intensity 0 draws weaker lines');
  const wid = im => { let n = 0; for (let x = 0; x < 80; x++) if (lum(im.data, (30 * 80 + x) * 4) < 45) n++; return n; };
  ok(wid(await run('poster-edges', edge, { thickness: 10, intensity: 10 })) > wid(await run('poster-edges', edge, { thickness: 0, intensity: 10 })), 'poster-edges: thickness widens the line');
  ok(stat(pe, 2, 10, 20, 50).mean < 70 && stat(pe, 60, 10, 78, 50).mean > 180, 'poster-edges: flat areas keep their tone');

  // rough pastels: every surface, relief and light direction act
  const pastel = {}; for (const t of ['canvas', 'brick', 'burlap', 'sandstone']) pastel[t] = await run('rough-pastels', photo, { texture: t });
  for (const t of ['brick', 'burlap', 'sandstone']) ok(differ(pastel.canvas, pastel[t]) > 1, 'rough-pastels: ' + t + ' differs from canvas');
  ok(differ(await run('rough-pastels', photo, { relief: 0 }), await run('rough-pastels', photo, { relief: 50 })) > 2, 'rough-pastels: relief matters');
  ok(differ(await run('rough-pastels', photo, { light: 'top left' }), await run('rough-pastels', photo, { light: 'bottom right' })) > 1, 'rough-pastels: light direction matters');
  ok(differ(await run('rough-pastels', photo, { scaling: 50 }), await run('rough-pastels', photo, { scaling: 200 })) > 1, 'rough-pastels: scaling matters');
  ok(differ(await run('rough-pastels', photo, { strokeLength: 0 }), await run('rough-pastels', photo, { strokeLength: 40 })) > 2 && differ(await run('rough-pastels', photo, { strokeDetail: 0 }), await run('rough-pastels', photo, { strokeDetail: 20 })) > 1, 'rough-pastels: stroke length and detail matter');
  ok(whole(await run('rough-pastels', grey(128))).std > 2, 'rough-pastels: the surface shows even on a flat picture');
  const pe5 = await run('rough-pastels', edge, { strokeLength: 6 }); ok(stat(pe5, 2, 10, 20, 50).mean < 100 && stat(pe5, 60, 10, 78, 50).mean > 150, 'rough-pastels: dark and light sides keep their places');

  // smudge stick: smears along the 45 degree diagonal
  const dot = img(61, 61, (x, y) => (Math.abs(x - 30) <= 1 && Math.abs(y - 30) <= 1 ? [20, 20, 20] : [235, 235, 235])), sm2 = await run('smudge-stick', dot, { length: 10, area: 0, intensity: 0 });
  const dark = (x, y) => 255 - lum(sm2.data, (y * 61 + x) * 4);
  let up = 0, down = 0; for (let t = 4; t <= 12; t++) { up += dark(30 + t, 30 - t) + dark(30 - t, 30 + t); down += dark(30 + t, 30 + t) + dark(30 - t, 30 - t); }
  ok(up > down * 2 && up > 20, 'smudge-stick: the dark dot is smeared up-right, not the other way (' + up.toFixed(0) + ' vs ' + down.toFixed(0) + ')');
  const sl0 = await run('smudge-stick', dot, { length: 0, area: 0, intensity: 0 }), sl10 = sm2;
  ok(differ(sl0, sl10) > 0.1, 'smudge-stick: stroke length matters');
  const sh0 = whole(await run('smudge-stick', grey(225), { intensity: 0, area: 20 })), sh10 = whole(await run('smudge-stick', grey(225), { intensity: 10, area: 20 }));
  ok(sh10.mean > sh0.mean + 4, 'smudge-stick: intensity brightens the lights (' + sh0.mean.toFixed(0) + ' -> ' + sh10.mean.toFixed(0) + ')');
  const sa0 = whole(await run('smudge-stick', grey(190), { intensity: 10, area: 0 })), sa20 = whole(await run('smudge-stick', grey(190), { intensity: 10, area: 20 }));
  ok(sa20.mean > sa0.mean + 2, 'smudge-stick: a larger highlight area reaches darker tones');

  // sponge: blobby, porous; definition adds contrast
  const gr = img(96, 64, x => [x * 2.5, x * 2.5, x * 2.5]), sg0 = await run('sponge', gr, { definition: 0 }), sg25 = await run('sponge', gr, { definition: 25 });
  ok(whole(sg25).std > whole(sg0).std * 1.05, 'sponge: definition adds contrast (' + whole(sg0).std.toFixed(1) + ' -> ' + whole(sg25).std.toFixed(1) + ')');
  ok(rough(await run('sponge', photo, { smoothness: 15 })) < rough(await run('sponge', photo, { smoothness: 1 })), 'sponge: smoothness softens');
  ok(differ(await run('sponge', photo, { size: 0 }), await run('sponge', photo, { size: 10 })) > 3, 'sponge: brush size matters');
  ok(whole(await run('sponge', pn)).std < whole(pn).std * 0.7, 'sponge: speckles turn into blobs');
  ok(Math.abs(whole(await run('sponge', grey(128))).mean - 128) < 25, 'sponge: keeps the average tone');

  // underpainting: soft, textured
  const un = await run('underpainting', pn, { relief: 0, coverage: 0 });
  ok(whole(un).std < whole(pn).std * 0.5, 'underpainting: smooths speckles');
  const uRel = whole(await run('underpainting', grey(128), { relief: 50, coverage: 0 })), uRel0 = whole(await run('underpainting', grey(128), { relief: 0, coverage: 0 }));
  ok(uRel.std > uRel0.std + 2, 'underpainting: relief shows the surface (' + uRel0.std.toFixed(1) + ' -> ' + uRel.std.toFixed(1) + ')');
  const uc0 = await run('underpainting', grey(60), { coverage: 0, relief: 0 }), uc40 = await run('underpainting', grey(60), { coverage: 40, relief: 0 });
  ok(whole(uc40).mean > whole(uc0).mean + 10, 'underpainting: coverage lets the ground colour through');
  const ut = {}; for (const t of ['canvas', 'brick', 'burlap', 'sandstone']) ut[t] = await run('underpainting', photo, { texture: t });
  for (const t of ['brick', 'burlap', 'sandstone']) ok(differ(ut.canvas, ut[t]) > 0.5, 'underpainting: ' + t + ' differs from canvas');
  ok(differ(await run('underpainting', photo, { size: 0 }), await run('underpainting', photo, { size: 40 })) > 3 && differ(await run('underpainting', photo, { scaling: 50 }), await run('underpainting', photo, { scaling: 200 })) > 0.5, 'underpainting: size and scaling matter');

  // watercolour: soft, light wash, pigment pools at edges, paper shows
  const wn = await run('watercolor', pn, { detail: 4 });
  ok(whole(wn).std < whole(pn).std * 0.6, 'watercolor: smooths speckles');
  const wdk = whole(await run('watercolor', grey(110), { shadow: 0 })); ok(wdk.mean > 110, 'watercolor: a wash is lighter than the source (' + wdk.mean.toFixed(0) + ')');
  const we = await run('watercolor', edge, { shadow: 3 }); let lightSide = 0, lightFar = 0; for (let y = 20; y < 40; y++) { for (let x = 41; x < 45; x++) lightSide += lum(we.data, (y * 80 + x) * 4); for (let x = 66; x < 70; x++) lightFar += lum(we.data, (y * 80 + x) * 4); }
  ok(lightSide < lightFar - 4 * 20 * 2, 'watercolor: pigment pools darker beside an edge (' + (lightSide / 80).toFixed(0) + ' vs ' + (lightFar / 80).toFixed(0) + ')');
  ok(whole(await run('watercolor', grey(180), { texture: 3 })).std > whole(await run('watercolor', grey(180), { texture: 0 })).std + 0.5, 'watercolor: paper texture shows');
  ok(differ(await run('watercolor', photo, { shadow: 0 }), await run('watercolor', photo, { shadow: 10 })) > 1 && differ(await run('watercolor', photo, { detail: 1 }), await run('watercolor', photo, { detail: 14 })) > 3, 'watercolor: shadow and detail matter');
}

// ---------- mask and progress / cancel ----------
for (const id of ['sponge', 'rough-pastels', 'film-grain']) {
  const f = await fx.get(id), a = f.apply(photo, {}), half = f.apply(photo, {}, { mask: new Uint8Array(160 * 110) });
  ok(half.data.every((v, i) => v === photo.data[i]), id + ': mask 0 leaves the picture alone'); ok(a !== photo, id + ': returns a new picture');
  const ctl = new AbortController(); ctl.abort(); let thrown = false; try { f.apply(makePhoto(300, 200, 0), {}, { signal: ctl.signal }); } catch (e) { thrown = e.name === 'AbortError'; }
  ok(thrown, id + ': cancel stops the work');
}

// ---------- timing on 4000x3000 (never fails) ----------
{
  const big = makePhoto(4000, 3000, 0), mid = makePhoto(1000, 700, 0), rows = [];
  for (const m of META) {
    const f = await fx.get(m.id); let t = Date.now(); f.apply(mid, {}); const tm = Date.now() - t; t = Date.now(); f.apply(big, {}); rows.push([m.id, tm, Date.now() - t, m.preview]);
    ok(!m.preview || tm < 300, m.id + ' is marked preview-fast only if it is quick (' + tm + ' ms on 1000x700)');
  }
  console.log('\neffect           1000x700   4000x3000   preview');
  for (const [id, a, b, p] of rows) console.log(id.padEnd(16), String(a).padStart(6) + ' ms', String(b).padStart(8) + ' ms', p ? '  yes' : '  no');
}

if (process.env.ARTISTIC_SHEET) {
  const dir = process.env.ARTISTIC_SHEET, v = +(process.env.ARTISTIC_VARIANT || 0); fs.mkdirSync(dir, { recursive: true });
  const pic = makePhoto(480, 320, v); writePng(dir + '/_src.png', pic);
  for (const m of META) writePng(dir + '/' + m.id + '.png', (await fx.get(m.id)).apply(pic, {}));
}
console.log(`\npaint fx pack-artistic: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
