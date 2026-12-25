// Tests of the strokes effect pack (node, no browser). Run: node visual-viewers/paint/fx/pack-strokes.test.mjs
// Extra: `--dump <dir> [photo|still]` writes every effect with its defaults as raw RGBA files + manifest.json (for contact sheets).
import * as fx from './index.mjs?v=de288e9c';
import fs from 'node:fs';
import path from 'node:path';
import { PACK_META } from './packs.mjs?v=41b35e4d';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const mk = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; };
const run = async (id, im, p, o) => (await fx.get(id)).apply(im, p, o);
const IDS = PACK_META.filter(m => m.mod === 'pack-strokes').map(m => m.id);
const rnd = (() => { let s = 12345; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();

// ---------- a photo-like test picture made in code ----------
function photo(w, h, variant = 'photo') {
  const d = new Float32Array(w * h * 3), S = Math.min(w, h);
  const put = (x, y, r, g, b, a) => { const i = (y * w + x) * 3; d[i] += (r - d[i]) * a; d[i + 1] += (g - d[i + 1]) * a; d[i + 2] += (b - d[i + 2]) * a; };
  const ell = (cx, cy, rx, ry, col, soft = 1.5, rot = 0) => {
    const c = Math.cos(rot), s = Math.sin(rot), R = Math.max(rx, ry) + soft + 2;
    for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(h, Math.ceil(cy + R)); y++) for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(w, Math.ceil(cx + R)); x++) {
      const dx = x - cx, dy = y - cy, u = (dx * c + dy * s) / rx, v = (-dx * s + dy * c) / ry, r = Math.sqrt(u * u + v * v), e = (1 - r) * Math.min(rx, ry) / soft;
      const a = e <= 0 ? 0 : e >= 1 ? 1 : e; if (a > 0) put(x, y, col[0], col[1], col[2], a * (col[3] ?? 1));
    }
  };
  const line = (x0, y0, x1, y1, wd, col) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)); for (let t = 0; t <= n; t++) ell(x0 + (x1 - x0) * t / n, y0 + (y1 - y0) * t / n, wd, wd, col, 1); };
  if (variant === 'photo') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = y / h; put(x, y, 70 + 140 * t, 130 + 90 * t, 220 - 10 * t, 1); }
    ell(w * 0.82, h * 0.2, S * 0.1, S * 0.1, [255, 240, 190], S * 0.05); ell(w * 0.25, h * 0.18, S * 0.18, S * 0.06, [250, 250, 255, 0.8], S * 0.04); ell(w * 0.6, h * 0.12, S * 0.14, S * 0.04, [250, 250, 255, 0.7], S * 0.04);
    ell(w * 0.2, h * 0.95, w * 0.5, h * 0.35, [60, 130, 70], S * 0.03); ell(w * 0.85, h * 1.0, w * 0.5, h * 0.3, [40, 100, 60], S * 0.03);
    for (let y = Math.floor(h * 0.78); y < h; y++) for (let x = 0; x < w; x++) put(x, y, 90 + 40 * Math.sin(x * 0.2 + y * 0.5), 140, 80, 0.5);
    const fx0 = w * 0.5, fy0 = h * 0.52, fr = S * 0.26;
    ell(fx0, fy0 + fr * 1.7, fr * 1.4, fr * 0.9, [190, 40, 50], S * 0.01);                                  // shirt
    ell(fx0, fy0 + fr * 1.05, fr * 0.2, fr * 0.35, [215, 160, 125], S * 0.01);                              // neck
    ell(fx0, fy0 - fr * 0.1, fr * 0.95, fr * 1.05, [50, 30, 20], S * 0.01);                                // hair
    ell(fx0, fy0 + fr * 0.1, fr * 0.78, fr, [232, 182, 148], S * 0.012);                                    // face
    ell(fx0 - fr * 0.3, fy0 - fr * 0.05, fr * 0.16, fr * 0.09, [250, 250, 250], 1); ell(fx0 + fr * 0.3, fy0 - fr * 0.05, fr * 0.16, fr * 0.09, [250, 250, 250], 1);
    ell(fx0 - fr * 0.3, fy0 - fr * 0.05, fr * 0.075, fr * 0.075, [40, 70, 130], 1); ell(fx0 + fr * 0.3, fy0 - fr * 0.05, fr * 0.075, fr * 0.075, [40, 70, 130], 1);
    line(fx0 - fr * 0.45, fy0 - fr * 0.25, fx0 - fr * 0.15, fy0 - fr * 0.28, Math.max(1, S * 0.006), [50, 30, 20]); line(fx0 + fr * 0.15, fy0 - fr * 0.28, fx0 + fr * 0.45, fy0 - fr * 0.25, Math.max(1, S * 0.006), [50, 30, 20]);
    ell(fx0, fy0 + fr * 0.2, fr * 0.07, fr * 0.14, [210, 150, 120], 1.5);
    ell(fx0, fy0 + fr * 0.55, fr * 0.28, fr * 0.1, [170, 50, 60], 1.5);
    for (let k = 0; k < 6; k++) line(w * 0.06 + k * S * 0.045, h * 0.62, w * 0.06 + k * S * 0.045 + S * 0.02, h * 0.82, Math.max(1, S * 0.008), [30, 30, 40]);   // text-like strokes
    for (let k = 0; k < 4; k++) line(w * 0.06, h * 0.66 + k * S * 0.045, w * 0.06 + S * (0.2 + 0.03 * k), h * 0.66 + k * S * 0.045, Math.max(1, S * 0.006), [30, 30, 40]);
    for (let y = Math.floor(h * 0.05); y < h * 0.3; y++) for (let x = Math.floor(w * 0.04); x < w * 0.2; x++) if (((x >> 2) + (y >> 2)) & 1) put(x, y, 235, 235, 235, 0.55);   // fine detail
  } else {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = x / w; put(x, y, 230 - 80 * t, 200 - 40 * t, 150 + 60 * t, 1); }
    for (let y = Math.floor(h * 0.6); y < h; y++) for (let x = 0; x < w; x++) put(x, y, (Math.floor(x / (S * 0.04)) & 1) ? 150 : 90, 40, 50, 1);
    ell(w * 0.3, h * 0.55, S * 0.22, S * 0.22, [220, 60, 40], S * 0.01); ell(w * 0.5, h * 0.5, S * 0.17, S * 0.17, [250, 200, 60], S * 0.01); ell(w * 0.7, h * 0.58, S * 0.2, S * 0.2, [60, 140, 190], S * 0.01);
    ell(w * 0.27, h * 0.5, S * 0.05, S * 0.04, [255, 255, 255, 0.5], S * 0.03, 0.5);
    for (let k = 0; k < 12; k++) line(w * 0.1 + k * S * 0.05, h * 0.1, w * 0.1 + k * S * 0.05 + S * 0.03 * Math.sin(k), h * 0.3, Math.max(1, S * 0.007), [40, 40, 60]);
    ell(w * 0.85, h * 0.2, S * 0.1, S * 0.1, [255, 255, 240], S * 0.06);
  }
  return mk(w, h, (x, y) => { const i = (y * w + x) * 3, n = (rnd() - 0.5) * 10; return [d[i] + n, d[i + 1] + n, d[i + 2] + n]; });
}

// ---------- dump mode (contact sheets) ----------
const di = process.argv.indexOf('--dump');
if (di > 0) {
  const dir = process.argv[di + 1], variant = process.argv[di + 2] || 'photo', W = +(process.argv[di + 3] || 360), H = +(process.argv[di + 4] || 270);
  fs.mkdirSync(dir, { recursive: true });
  const src = photo(W, H, variant), man = { width: W, height: H, items: [] };
  fs.writeFileSync(path.join(dir, 'source.rgba'), src.data); man.items.push({ id: 'source', name: 'Original' });
  for (const m of PACK_META.filter(m => m.mod === 'pack-strokes')) { const r = await run(m.id, src, {}); fs.writeFileSync(path.join(dir, m.id + '.rgba'), r.data); man.items.push({ id: m.id, name: m.name }); }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(man));
  process.exit(0);
}

const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const mean = (im, x0, y0, x1, y1, f = lum) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += f(im.data, (y * im.width + x) * 4); n++; } return s / n; };
const sd = (im, x0, y0, x1, y1) => { const m = mean(im, x0, y0, x1, y1); let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += (lum(im.data, (y * im.width + x) * 4) - m) ** 2; n++; } return Math.sqrt(s / n); };
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.data.length; i += 4) s += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]); return s / (a.data.length / 4 * 3); };

const P = photo(160, 120);
const grey = mk(80, 60, () => [128, 128, 128]);
const hbar = mk(80, 60, (x, y) => [y < 30 ? 40 : 215, y < 30 ? 40 : 215, y < 30 ? 40 : 215]);    // dark top half, bright bottom half
const vedge = mk(80, 60, x => (x < 40 ? [30, 30, 30] : [225, 225, 225]));                        // vertical edge
const ramp = mk(120, 20, x => [x * 2, x * 2, x * 2]);
const dots = mk(80, 60, (x, y) => (((x >> 1) + (y >> 1)) & 1 ? [250, 250, 250] : [10, 10, 10]));

// ---------- listing ----------
ok(IDS.length === 17, `17 effects listed, got ${IDS.length}`);
for (const id of ['accented-edges', 'angled-strokes', 'crosshatch', 'dark-strokes', 'ink-outlines', 'spatter', 'sprayed-strokes', 'sumi-e', 'craquelure', 'grain', 'mosaic-tiles', 'patchwork', 'stained-glass', 'texturizer', 'diffuse-glow', 'glass', 'ocean-ripple']) ok(IDS.includes(id), 'has ' + id);
for (const m of PACK_META.filter(m => m.mod === 'pack-strokes')) ok(['Brush strokes', 'Texture', 'Distort'].includes(m.group), m.id + ' group');

// ---------- known-pattern checks ----------
{
  // accented edges: white edge at the vertical edge, flat areas untouched
  const o = await run('accented-edges', vedge, { width: 2, brightness: 50, smoothness: 3 });
  ok(mean(o, 38, 20, 42, 40) > mean(vedge, 38, 20, 42, 40) + 40, 'accented-edges: edge brighter');
  ok(Math.abs(mean(o, 5, 5, 20, 55) - 30) < 3 && Math.abs(mean(o, 60, 5, 75, 55) - 225) < 3, 'accented-edges: flat areas stay');
  const k = await run('accented-edges', vedge, { width: 2, brightness: 0, smoothness: 3 });
  ok(mean(k, 38, 20, 42, 40) < 100, 'accented-edges: brightness 0 gives dark edge');
}
{
  // angled strokes: smoothing along a diagonal, a '/' line survives when strokes run '/' (dark areas) and dies in the other direction
  const slash = mk(60, 60, (x, y) => (Math.abs(x + y - 60) < 2 ? [20, 20, 20] : [200, 200, 200]));   // '/' line on light ground
  const bal = await run('angled-strokes', slash, { balance: 100, length: 15, sharpness: 0 });         // all dark-side: '\' strokes
  const bal0 = await run('angled-strokes', slash, { balance: 0, length: 15, sharpness: 0 });          // all light-side: '/' strokes
  const lineAt = im => mean(im, 28, 28, 32, 32);
  ok(lineAt(bal0) < lineAt(bal) - 30, `angled-strokes: stroke direction follows the balance (${lineAt(bal0).toFixed(0)} vs ${lineAt(bal).toFixed(0)})`);
  const flat = await run('angled-strokes', grey, {});
  ok(Math.abs(mean(flat, 10, 10, 70, 50) - 128) < 8, 'angled-strokes: flat grey stays grey');
}
{
  const o = await run('crosshatch', hbar, { length: 9, sharpness: 6, strength: 3 });
  ok(mean(o, 0, 5, 80, 25) < mean(hbar, 0, 5, 80, 25) - 5 && sd(o, 0, 5, 80, 25) > 3, 'crosshatch: dark area gets hatching');
  ok(mean(o, 0, 35, 80, 58) > 190, 'crosshatch: light area stays light');
  const w1 = await run('crosshatch', hbar, { length: 9, sharpness: 6, strength: 1 }), w3 = o;
  ok(mean(w3, 0, 5, 80, 25) < mean(w1, 0, 5, 80, 25), 'crosshatch: strength 3 is darker than 1');
}
{
  const o = await run('dark-strokes', hbar, { balance: 5, black: 10, white: 10 }), z = await run('dark-strokes', hbar, { balance: 5, black: 0, white: 0 });
  ok(mean(o, 0, 5, 80, 25) < mean(z, 0, 5, 80, 25) - 3, 'dark-strokes: black strokes darken the dark area');
  ok(mean(o, 0, 35, 80, 58) > mean(z, 0, 35, 80, 58) + 2, 'dark-strokes: white strokes lighten the light area');
  ok(mean(z, 0, 5, 80, 25) > 20 && Math.abs(mean(z, 0, 35, 80, 58) - 215) < 12, 'dark-strokes: zero intensity leaves tones about as they were');
}
{
  const o = await run('ink-outlines', vedge, { length: 4, dark: 40, light: 0 });
  ok(mean(o, 38, 20, 42, 40) < 150 || sd(o, 36, 20, 44, 40) > 20, 'ink-outlines: an ink line sits on the edge');
  ok(mean(o, 60, 5, 75, 55) > 200, 'ink-outlines: flat light area stays light');
  const l = await run('ink-outlines', vedge, { length: 4, dark: 0, light: 50 });
  ok(mean(l, 5, 5, 20, 55) > 60, 'ink-outlines: light intensity lifts the dark area');
}
{
  const o = await run('spatter', vedge, { radius: 8, smoothness: 3, seed: 3 }), o0 = await run('spatter', vedge, { radius: 0, smoothness: 3, seed: 3 });
  let rough = 0; for (let y = 5; y < 55; y++) { let x = 0; while (x < 80 && lum(o.data, (y * 80 + x) * 4) < 128) x++; rough += Math.abs(x - 40); }
  let rough0 = 0; for (let y = 5; y < 55; y++) { let x = 0; while (x < 80 && lum(o0.data, (y * 80 + x) * 4) < 128) x++; rough0 += Math.abs(x - 40); }
  ok(rough > rough0 + 20, `spatter: edge gets rough (${rough} vs ${rough0})`);
  ok(Math.abs(mean(o, 0, 5, 20, 55) - 30) < 6, 'spatter: far from the edge nothing moves');
}
{
  const hs = await run('sprayed-strokes', dots, { length: 12, radius: 0, direction: 'horizontal', seed: 1 }), vs = await run('sprayed-strokes', dots, { length: 12, radius: 0, direction: 'vertical', seed: 1 });
  const stripes = mk(60, 60, x => (x & 2 ? [250, 250, 250] : [10, 10, 10]));               // vertical stripes
  const a = await run('sprayed-strokes', stripes, { length: 12, radius: 0, direction: 'vertical' }), b = await run('sprayed-strokes', stripes, { length: 12, radius: 0, direction: 'horizontal' });
  ok(sd(a, 10, 10, 50, 50) > sd(b, 10, 10, 50, 50) + 40, `sprayed-strokes: strokes along the stripes keep them, across wash them out (${sd(a, 10, 10, 50, 50).toFixed(0)} vs ${sd(b, 10, 10, 50, 50).toFixed(0)})`);
  ok(hs && vs, 'sprayed-strokes: runs');
  const r0 = await run('sprayed-strokes', vedge, { length: 0, radius: 6, direction: 'horizontal', seed: 2 });
  let moved = 0; for (let y = 5; y < 55; y++) for (let x = 34; x < 46; x++) if (Math.abs(lum(r0.data, (y * 80 + x) * 4) - lum(vedge.data, (y * 80 + x) * 4)) > 50) moved++;
  ok(moved > 10, 'sprayed-strokes: spray scatters pixels at the edge');
}
{
  const o = await run('sumi-e', P, { width: 10, pressure: 2, contrast: 16 });
  let chroma = 0; for (let i = 0; i < o.data.length; i += 4) chroma = Math.max(chroma, Math.abs(o.data[i] - o.data[i + 2]));
  ok(chroma < 40, 'sumi-e: black ink on warm paper, no colours');
  const dk = await run('sumi-e', hbar, { width: 5, pressure: 2, contrast: 16 });
  ok(mean(dk, 0, 5, 80, 20) < 80 && mean(dk, 0, 40, 80, 58) > 200, 'sumi-e: dark becomes black ink, light stays paper');
  const hi = await run('sumi-e', hbar, { width: 5, pressure: 15, contrast: 16 }), lo = await run('sumi-e', P, { width: 5, pressure: 0, contrast: 16 }), hi2 = await run('sumi-e', P, { width: 5, pressure: 15, contrast: 16 });
  ok(mean(hi2, 0, 0, 160, 120) < mean(lo, 0, 0, 160, 120), 'sumi-e: more pressure gives more ink');
  ok(hi, 'sumi-e: runs');
}
{
  const o = await run('craquelure', grey, { spacing: 15, depth: 6, brightness: 9, seed: 1 }), big = mk(160, 120, () => [128, 128, 128]), ob = await run('craquelure', big, { spacing: 15, depth: 6, brightness: 9, seed: 1 });
  ok(sd(ob, 0, 0, 160, 120) > 5, `craquelure: the plain grey picture gets cracks (sd ${sd(ob, 0, 0, 160, 120).toFixed(1)})`);
  const wide = await run('craquelure', big, { spacing: 40, depth: 6, brightness: 9, seed: 1 });
  const ext = im => { let n = 0; for (let i = 0; i < im.data.length; i += 4) if (Math.abs(im.data[i] - 128) > 14) n++; return n; };
  ok(ext(ob) > ext(wide), `craquelure: smaller spacing means more cracks (${ext(ob)} vs ${ext(wide)})`);
  ok(o, 'craquelure: runs');
  const flat = await run('craquelure', big, { spacing: 15, depth: 0, brightness: 5, seed: 1 });
  ok(sd(flat, 0, 0, 160, 120) < 12, 'craquelure: depth 0 and neutral brightness has no strong cracks');
}
{
  const g0 = await run('grain', grey, { intensity: 0, contrast: 50, type: 'regular', seed: 1 });
  ok(same(g0.data, grey.data), 'grain: intensity 0 changes nothing');
  const sdOf = async type => sd(await run('grain', mk(80, 60, () => [128, 128, 128]), { intensity: 50, contrast: 50, type, seed: 4 }), 0, 0, 80, 60);
  const types = ['regular', 'soft', 'sprinkles', 'clumped', 'contrasty', 'enlarged', 'stippled', 'horizontal', 'vertical', 'speckle'], S = {};
  for (const t of types) { S[t] = await sdOf(t); ok(S[t] > 2, `grain ${t}: adds grain (sd ${S[t].toFixed(1)})`); }
  ok(S.contrasty > S.regular, 'grain: contrasty is harsher than regular');
  const hor = await run('grain', grey, { intensity: 60, contrast: 50, type: 'horizontal', seed: 2 }), ver = await run('grain', grey, { intensity: 60, contrast: 50, type: 'vertical', seed: 2 });
  const rowCorr = im => { let s = 0, n = 0; for (let y = 5; y < 55; y++) for (let x = 5; x < 70; x++) { s += (im.data[(y * 80 + x) * 4] - 128) * (im.data[(y * 80 + x + 1) * 4] - 128); n++; } return s / n; };
  const colCorr = im => { let s = 0, n = 0; for (let y = 5; y < 55; y++) for (let x = 5; x < 70; x++) { s += (im.data[(y * 80 + x) * 4] - 128) * (im.data[((y + 1) * 80 + x) * 4] - 128); n++; } return s / n; };
  ok(rowCorr(hor) > colCorr(hor) * 2 && colCorr(ver) > rowCorr(ver) * 2, 'grain: horizontal / vertical grains stretch the right way');
  const st = await run('grain', grey, { intensity: 60, contrast: 50, type: 'stippled', seed: 2 });
  let darkn = 0, light = 0; for (let i = 0; i < st.data.length; i += 4) { if (st.data[i] < 100) darkn++; if (st.data[i] > 160) light++; }
  ok(darkn > 20 && light < darkn / 4, 'grain: stippled is dark dots');
}
{
  const o = await run('mosaic-tiles', mk(120, 120, () => [100, 130, 160]), { size: 20, grout: 3, lighten: 10, seed: 1 }), d0 = await run('mosaic-tiles', mk(120, 120, () => [100, 130, 160]), { size: 20, grout: 3, lighten: 0, seed: 1 });
  let light = 0, light0 = 0; for (let i = 0; i < o.data.length; i += 4) { if (o.data[i] > 190) light++; if (d0.data[i] > 190) light0++; }
  ok(light > 200 && light0 === 0, `mosaic-tiles: light grout lines appear only when lightened (${light} / ${light0})`);
  const a = await run('mosaic-tiles', mk(120, 120, () => [100, 130, 160]), { size: 20, grout: 1, lighten: 10, seed: 1 }), b = await run('mosaic-tiles', mk(120, 120, () => [100, 130, 160]), { size: 20, grout: 8, lighten: 10, seed: 1 });
  const cnt = im => { let n = 0; for (let i = 0; i < im.data.length; i += 4) if (im.data[i] > 190) n++; return n; };
  ok(cnt(b) > cnt(a) * 1.8, `mosaic-tiles: wider grout covers more (${cnt(a)} -> ${cnt(b)})`);
}
{
  const half = mk(64, 64, x => (x < 32 ? [220, 40, 40] : [40, 40, 220]));
  const o = await run('patchwork', half, { size: 8, relief: 0, seed: 1 });
  ok(mean(o, 2, 2, 28, 60, (d, i) => d[i]) > 190 && mean(o, 36, 2, 62, 60, (d, i) => d[i + 2]) > 190, 'patchwork: squares keep the colour of their area');
  const flatSq = (im, bx, by, s) => { const v = []; for (let y = by; y < by + s; y++) for (let x = bx; x < bx + s; x++) v.push(im.data[(y * im.width + x) * 4]); return Math.max(...v) - Math.min(...v); };
  ok(flatSq(o, 8, 8, 8) < 2, 'patchwork: with no relief every square is one flat colour');
  const r = await run('patchwork', half, { size: 8, relief: 25, seed: 1 });
  ok(diff(r, o) > 1, 'patchwork: relief shades the square edges');
}
{
  const o = await run('stained-glass', P, { size: 16, border: 4, light: 3, seed: 1 });
  let dark = 0; for (let i = 0; i < o.data.length; i += 4) if (lum(o.data, i) < 45) dark++;
  const frac = dark / (o.width * o.height);
  ok(frac > 0.04 && frac < 0.5, `stained-glass: leaded borders cover part of the picture (${(frac * 100).toFixed(0)} %)`);
  const thin = await run('stained-glass', P, { size: 16, border: 1, light: 3, seed: 1 }), thick = await run('stained-glass', P, { size: 16, border: 10, light: 3, seed: 1 });
  const dk = im => { let n = 0; for (let i = 0; i < im.data.length; i += 4) if (lum(im.data, i) < 45) n++; return n; };
  ok(dk(thick) > dk(thin) * 2, `stained-glass: thicker border, more lead (${dk(thin)} -> ${dk(thick)})`);
  const l0 = await run('stained-glass', P, { size: 16, border: 4, light: 0, seed: 1 }), l20 = await run('stained-glass', P, { size: 16, border: 4, light: 20, seed: 1 });
  ok(mean(l20, 0, 0, 160, 120) > mean(l0, 0, 0, 160, 120) + 3, 'stained-glass: light intensity brightens the cells');
  const cells = new Set(); const cc = await run('stained-glass', P, { size: 16, border: 1, light: 0, seed: 1 });
  for (let y = 0; y < 120; y += 3) for (let x = 0; x < 160; x += 3) cells.add(cc.data[(y * 160 + x) * 4] + ',' + cc.data[(y * 160 + x) * 4 + 1]);
  ok(cells.size > 40, 'stained-glass: many separate cells');
}
{
  const kinds = ['brick', 'burlap', 'canvas', 'sandstone'], res = {};
  for (const k of kinds) { const o = await run('texturizer', grey, { texture: k, scaling: 100, relief: 12, light: 'top left', invert: false }); res[k] = sd(o, 0, 0, 80, 60); ok(res[k] > 1.5, `texturizer ${k}: surface shows (sd ${res[k].toFixed(1)})`); }
  const a = await run('texturizer', grey, { texture: 'canvas', scaling: 100, relief: 12, light: 'top left', invert: false }), b = await run('texturizer', grey, { texture: 'canvas', scaling: 100, relief: 12, light: 'top left', invert: true }), c = await run('texturizer', grey, { texture: 'canvas', scaling: 100, relief: 12, light: 'bottom right', invert: false });
  ok(Math.abs(mean(a, 0, 0, 80, 60) - 128) < 20, 'texturizer: stays near the picture brightness on average');
  let anti = 0; for (let i = 0; i < a.data.length; i += 4) anti += (a.data[i] - 128) * (b.data[i] - 128); ok(anti < 0, 'texturizer: invert flips the relief');
  let anti2 = 0; for (let i = 0; i < a.data.length; i += 4) anti2 += (a.data[i] - 128) * (c.data[i] - 128); ok(anti2 < 0, 'texturizer: opposite light flips the relief');
  const z = await run('texturizer', grey, { texture: 'canvas', scaling: 100, relief: 0, light: 'top left', invert: false });
  ok(same(z.data, grey.data), 'texturizer: relief 0 leaves the picture');
}
{
  const o = await run('diffuse-glow', mk(100, 100, () => [90, 90, 90]), { graininess: 6, glow: 10, clear: 15, seed: 1 });
  const edge = mean(o, 0, 0, 10, 10), centre = mean(o, 45, 45, 55, 55);
  ok(edge > centre + 5, `diffuse-glow: stronger glow toward the edges (${edge.toFixed(0)} vs ${centre.toFixed(0)})`);
  ok(sd(o, 40, 40, 60, 60) > 1 || sd(o, 0, 0, 20, 20) > 2, 'diffuse-glow: grain is visible');
  const clear = await run('diffuse-glow', mk(100, 100, () => [90, 90, 90]), { graininess: 0, glow: 10, clear: 20, seed: 1 }), cl0 = await run('diffuse-glow', mk(100, 100, () => [90, 90, 90]), { graininess: 0, glow: 10, clear: 0, seed: 1 });
  ok(mean(cl0, 40, 40, 60, 60) > mean(clear, 40, 40, 60, 60) + 3, 'diffuse-glow: clear amount keeps the middle clean');
  const none = await run('diffuse-glow', grey, { graininess: 0, glow: 0, clear: 15, seed: 1 });
  ok(same(none.data, grey.data), 'diffuse-glow: no glow, no graininess changes nothing');
}
{
  const o = await run('glass', vedge, { distortion: 10, smoothness: 3, texture: 'frosted', scaling: 100, seed: 1 });
  ok(diff(o, vedge) > 2, 'glass: the picture is displaced');
  let rough = 0; for (let y = 5; y < 55; y++) { let x = 0; while (x < 80 && lum(o.data, (y * 80 + x) * 4) < 128) x++; rough += Math.abs(x - 40); }
  ok(rough > 20, `glass: the straight edge wobbles (${rough})`);
  const z = await run('glass', vedge, { distortion: 0, smoothness: 3, texture: 'blocks', scaling: 100, seed: 1 });
  ok(same(z.data, vedge.data), 'glass: distortion 0 changes nothing');
  for (const t of ['frosted', 'blocks', 'canvas', 'tiny lens']) { const r = await run('glass', P, { distortion: 8, smoothness: 3, texture: t, scaling: 100, seed: 1 }); ok(diff(r, P) > 1, `glass ${t}: displaces`); }
}
{
  const o = await run('ocean-ripple', vedge, { size: 9, magnitude: 9, seed: 1 });
  let rough = 0; for (let y = 5; y < 55; y++) { let x = 0; while (x < 80 && lum(o.data, (y * 80 + x) * 4) < 128) x++; rough += Math.abs(x - 40); }
  ok(rough > 25, `ocean-ripple: the edge ripples (${rough})`);
  const z = await run('ocean-ripple', vedge, { size: 9, magnitude: 0, seed: 1 });
  ok(same(z.data, vedge.data), 'ocean-ripple: magnitude 0 changes nothing');
  ok(mean(o, 0, 0, 80, 60) > 100 && mean(o, 0, 0, 80, 60) < 140, 'ocean-ripple: brightness stays');
}

// ---------- determinism, input kept, alpha, tiny and extreme ----------
const alphaPic = mk(180, 40, (x, y) => [x * 1.4, y * 6, 120, x < 60 ? 0 : x < 120 ? 128 : 255]);
const seeded = new Set(['spatter', 'sprayed-strokes', 'craquelure', 'grain', 'mosaic-tiles', 'patchwork', 'stained-glass', 'diffuse-glow', 'glass', 'ocean-ripple']);
for (const id of IDS) {
  const before = new Uint8ClampedArray(P.data), a = await run(id, P, {}), b = await run(id, P, {});
  ok(same(a.data, b.data), id + ': same input, same result');
  ok(same(P.data, before), id + ': input unchanged');
  ok(a.width === P.width && a.height === P.height && a.data.length === P.data.length, id + ': keeps the size');
  ok(diff(a, P) > 0.5, id + ': changes the picture');
  if (seeded.has(id)) { const c = await run(id, P, { seed: 77 }), e = await run(id, P, { seed: 78 }); ok(!same(c.data, e.data) || id === 'patchwork' && false, id + ': another seed, another result'); const c2 = await run(id, P, { seed: 77 }); ok(same(c.data, c2.data), id + ': seed repeats'); }
  // alpha: fully transparent stays transparent; alpha is never invented
  const t = await run(id, alphaPic, {});
  let bad = 0; for (let y = 0; y < 40; y++) for (let x = 0; x < 180; x++) { const i = (y * 180 + x) * 4; if (x < 36 && t.data[i + 3] > 2) bad++; if (x >= 144 && t.data[i + 3] < 250) bad++; }
  ok(bad < 180 * 40 * 0.01, `${id}: transparent area stays transparent, opaque stays opaque (${bad} off)`);
  for (let i = 0; i < t.data.length; i++) if (!Number.isFinite(t.data[i])) { ok(false, id + ': finite output'); break; }
  // 1x1 and thin pictures
  for (const [w, h] of [[1, 1], [1, 9], [9, 1], [3, 2]]) {
    const tiny = mk(w, h, (x, y) => [200 - x * 10, 90 + y * 5, 40, 255]);
    try { const r = await run(id, tiny, {}); ok(r.width === w && r.height === h && r.data.length === w * h * 4, `${id}: ${w}x${h} works`); } catch (e) { ok(false, `${id}: ${w}x${h} throws ${e.message}`); }
  }
  // extreme params: every number at its minimum and at its maximum, on a small and a mid picture
  const meta = PACK_META.find(m => m.id === id);
  for (const pick of ['min', 'max']) {
    const params = {}; for (const d of meta.params) if (d.type === 'number' || d.type === 'int') params[d.key] = pick === 'min' ? d.min : d.max;
    for (const im of [mk(7, 5, (x, y) => [x * 30, y * 40, 100]), mk(90, 70, (x, y) => [x * 2, y * 3, (x ^ y) * 4])]) {
      const t0 = Date.now();
      try { const r = await run(id, im, params); ok(r.data.length === im.data.length, `${id}: ${pick} params on ${im.width}x${im.height}`); } catch (e) { ok(false, `${id}: ${pick} params throw ${e.message}`); }
      ok(Date.now() - t0 < 8000, `${id}: ${pick} params do not hang`);
    }
  }
  for (const d of meta.params) if (d.type === 'choice') for (const c of d.choices) { try { const r = await run(id, P, { [d.key]: c }); ok(r.data.length === P.data.length, `${id}: ${d.key}=${c}`); } catch (e) { ok(false, `${id}: ${d.key}=${c} throws ${e.message}`); } }
}
{
  // a mask keeps part of the picture, and cancelling works
  const mask = new Uint8Array(160 * 120); for (let i = 0; i < mask.length; i++) mask[i] = (i % 160) < 80 ? 255 : 0;
  const o = await run('crosshatch', P, {}, { mask }); let same2 = true; for (let y = 0; y < 120 && same2; y++) for (let x = 80; x < 160; x++) { const i = (y * 160 + x) * 4; if (o.data[i] !== P.data[i]) { same2 = false; break; } }
  ok(same2, 'crosshatch: masked half is untouched');
  const ac = new AbortController(); ac.abort(); let cancelled = false;
  try { await run('stained-glass', P, {}, { signal: ac.signal }); } catch (e) { cancelled = e.name === 'AbortError'; }
  ok(cancelled, 'stained-glass: can be cancelled');
}

// ---------- timing table on 4000x3000 ----------
if (!process.argv.includes('--no-timing')) {
  const big = photo(4000, 3000);
  console.log('\ntiming on 4000x3000 (node, one thread):');
  for (const id of IDS) { const t0 = performance.now(); await run(id, big, {}); const ms = performance.now() - t0; console.log(`  ${id.padEnd(18)} ${(ms / 1000).toFixed(2)} s${ms > 1500 ? '   (slower than 1.5 s)' : ''}`); }
  const mid = photo(1000, 700);
  console.log('\ntiming on 1000x700 (preview budget 150 ms):');
  for (const m of PACK_META.filter(m => m.mod === 'pack-strokes')) { const t0 = performance.now(); await run(m.id, mid, {}); const ms = performance.now() - t0; console.log(`  ${m.id.padEnd(18)} ${ms.toFixed(0).padStart(5)} ms   preview flag ${m.preview}${m.preview && ms > 150 ? '   <-- too slow for preview' : ''}`); }
}

console.log(`paint fx strokes pack: ${IDS.length} effects; ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
