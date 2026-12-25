// Quality tests of the Bayer demosaicing (raw-demosaic.mjs): synthetic full-colour ground truth pictures are mosaiced into
// all four Bayer layouts, developed again, and compared as PSNR (in sRGB-encoded values, where errors are visible) against
// the truth, and against plain bilinear interpolation. Also exports the scenes and helpers (the speed / PSNR benchmark and
// the chart picture of the report use them). Run by test-paint-e.mjs.
import { CfaRows } from '../raw-demosaic.mjs?v=0';

export const LAYOUTS = ['RGGB', 'BGGR', 'GRBG', 'GBRG'];
const CODE = { R: 0, G: 1, B: 2 };
export const patOf = name => ({ rows: 2, cols: 2, map: [...name].map(c => CODE[c]) });
const enc = v => { v = v < 0 ? 0 : v > 1 ? 1 : v; return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
const dec = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

// seeded random numbers
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const CHART = [[115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170], [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [8, 133, 161], [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52]].map(c => c.map(v => dec(v / 255)));
export const chartAt = (x, y, w, h) => { const u = x / w * 6.4 - 0.2, v = y / h * 4.4 - 0.2, i = Math.floor(u), j = Math.floor(v); return i < 0 || j < 0 || i > 5 || j > 3 || u - i > 0.86 || v - j > 0.86 ? [0.03, 0.03, 0.03] : CHART[j * 6 + i]; };

// scene name -> (x, y, w, h) -> linear [r, g, b], x and y continuous (pixel i covers i .. i + 1). truth() averages 3 x 3 samples
// per pixel (a box filter, like a lens with a little blur), so edges and stripes are band limited like a real photograph.
export const SCENES = {
  gradient: (x, y, w, h) => { const u = x / w, v = y / h; return [dec(0.1 + 0.8 * u), dec(0.1 + 0.8 * v), dec(0.9 - 0.7 * (u + v) / 2)]; },
  ...Object.fromEntries([0, 22, 45, 67, 90].map(a => [`edge${a}`, (x, y, w, h) => {
    const t = a * Math.PI / 180, d = (x - w / 2 + 0.37) * Math.cos(t) + (y - h / 2 + 0.37) * Math.sin(t); // signed distance from the line (off the pixel grid)
    return d < 0 ? [0.85, 0.65, 0.5] : [0.1, 0.2, 0.15]; // a light and a dark side with a colour shift, as most edges of photographs
  }])),
  stripesH: (x, y) => { const k = Math.sin(y * Math.PI / 2.6) > 0; return k ? [0.8, 0.7, 0.5] : [0.1, 0.15, 0.25]; },     // period 5.2 rows, near Nyquist
  stripesV: (x, y) => { const k = Math.sin(x * Math.PI / 2.6) > 0; return k ? [0.5, 0.75, 0.85] : [0.1, 0.2, 0.2]; },
  stripesGrey: (x, y) => { const v = 0.5 + 0.4 * Math.sin((x * 0.8 + y * 0.6) * Math.PI / 2.3); return [v, v, v]; }, // diagonal grey grating
  chart: chartAt,
  photo: null, // filled below (needs a seeded random field)
};
{ // a photo-like picture: soft colour blobs, hard-edged shapes of random colours and a fine texture
  const R = rng(12345), blobs = Array.from({ length: 14 }, () => ({ x: R(), y: R(), r: 0.08 + R() * 0.2, c: [R(), R(), R()] }));
  const shapes = Array.from({ length: 18 }, () => ({ x: R(), y: R(), r: 0.03 + R() * 0.12, sq: R() < 0.5, a: R() * 3.14, c: [0.05 + R() * 0.9, 0.05 + R() * 0.9, 0.05 + R() * 0.9] }));
  const ph = Array.from({ length: 6 }, () => [R() * 6.28, R() * 6.28, 0.25 + R() * 0.45, R() * 6.28]);
  SCENES.photo = (x, y, w, h) => {
    const u = x / w, v = y / h; let r = 0.35, g = 0.35, b = 0.4, wsum = 1;
    for (const o of blobs) { const d = ((u - o.x) ** 2 + (v - o.y) ** 2) / (o.r * o.r), k = Math.exp(-d); r += o.c[0] * k; g += o.c[1] * k; b += o.c[2] * k; wsum += k; }
    r /= wsum; g /= wsum; b /= wsum;
    for (const o of shapes) {
      const dx = u - o.x, dy = v - o.y, c = Math.cos(o.a), s = Math.sin(o.a), px = dx * c + dy * s, py = -dx * s + dy * c;
      if (o.sq ? Math.abs(px) < o.r && Math.abs(py) < o.r * 0.6 : dx * dx + dy * dy < o.r * o.r) { r = o.c[0]; g = o.c[1]; b = o.c[2]; }
    }
    let tex = 0; for (const [a, c, f, p] of ph) tex += Math.sin(x * f * 1.7 + p) * Math.sin(y * f * 1.3 + c + a) * 0.03;
    const n = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1; // grain
    return [Math.max(0, r + tex + n * 0.01), Math.max(0, g + tex * 0.9 - n * 0.01), Math.max(0, b + tex * 1.1 + n * 0.005)];
  };
}

// ground truth: three Float32Arrays (R, G, B) of w x h
export function truth(scene, w, h, ss = 3) {
  const t = [0, 1, 2].map(() => new Float32Array(w * h)), f = SCENES[scene];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = [0, 0, 0];
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { const c = f(x + (i + 0.5) / ss, y + (j + 0.5) / ss, w, h); a[0] += c[0]; a[1] += c[1]; a[2] += c[2]; }
    for (let p = 0; p < 3; p++) t[p][y * w + x] = Math.min(1, Math.max(0, a[p] / (ss * ss)));
  }
  return t;
}
// mosaic: Float32Array(w * h) holding the colour each position of the layout records
export function mosaic(gt, w, h, layout) { const pat = patOf(layout), m = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = gt[pat.map[(y & 1) * 2 + (x & 1)]][y * w + x]; return m; }
// develop with the module under test: rows in order, planes back as Float32Arrays
export function develop(mos, w, h, layout, Cls = CfaRows) {
  const pat = patOf(layout), cfa = new Cls({ rowOf: y => mos.subarray(y * w, y * w + w), w, h, pat, planes: 3, mul: [1, 1, 1] }), out = [0, 1, 2].map(() => new Float32Array(w * h)), row = [0, 1, 2].map(() => new Float32Array(w));
  for (let y = 0; y < h; y++) { cfa.row(y, row); for (let p = 0; p < 3; p++) out[p].set(row[p], y * w); }
  return out;
}
// plain bilinear (the reference the new method must beat; test code only)
export function bilinear(mos, w, h, layout) {
  const pat = patOf(layout), out = [0, 1, 2].map(() => new Float32Array(w * h)), at = (x, y) => mos[(y < 0 ? -y : y >= h ? 2 * h - 2 - y : y) * w + (x < 0 ? -x : x >= w ? 2 * w - 2 - x : x)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const here = pat.map[(y & 1) * 2 + (x & 1)];
    for (let p = 0; p < 3; p++) {
      if (p === here) { out[p][y * w + x] = mos[y * w + x]; continue; }
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && pat.map[((y + dy) & 1) * 2 + ((x + dx) & 1)] === p) { s += at(x + dx, y + dy); n++; }
      out[p][y * w + x] = s / n;
    }
  }
  return out;
}
// PSNR per channel and overall (peak 1, sRGB-encoded values); the outermost `skip` pixels are left out when asked
export function psnr(a, b, w, h, skip = 0) {
  const per = [], tot = [];
  for (let p = 0; p < 3; p++) { let s = 0, n = 0; for (let y = skip; y < h - skip; y++) for (let x = skip; x < w - skip; x++) { const d = enc(a[p][y * w + x]) - enc(b[p][y * w + x]); s += d * d; n++; } per.push(s / n); tot.push(s / n); }
  const f = m => (m < 1e-12 ? 99 : -10 * Math.log10(m));
  return { r: f(per[0]), g: f(per[1]), b: f(per[2]), all: f((per[0] + per[1] + per[2]) / 3) };
}

// Floors: the lowest of the 4 layouts of each scene measured with the shipped method (96 x 80), minus about 2 dB of room,
// and the margin (dB) by which it must beat bilinear where edges and stripes are the point (measured: 5 to 7 dB, 1.3 on the
// 45 degree edge and 2.1 on the chart of hard random-coloured patches).
const FLOOR = { gradient: 49, edge0: 39, edge22: 39, edge45: 33, edge67: 39, edge90: 39, stripesH: 26, stripesV: 26, stripesGrey: 26, chart: 24, photo: 29 };
const BEAT = { edge0: 3, edge22: 3, edge45: 0.5, edge67: 3, edge90: 3, stripesH: 3, stripesV: 3, stripesGrey: 3, chart: 1 };

export default async function (t) {
  const w = 96, h = 80, res = {};
  for (const scene of Object.keys(SCENES)) {
    const gt = truth(scene, w, h);
    for (const lay of LAYOUTS) {
      const mos = mosaic(gt, w, h, lay), got = psnr(develop(mos, w, h, lay), gt, w, h), bil = psnr(bilinear(mos, w, h, lay), gt, w, h);
      (res[scene] ||= []).push({ lay, got: got.all, bil: bil.all });
      t.ok(got.all >= FLOOR[scene], `${scene} ${lay}: PSNR ${got.all.toFixed(1)} dB (floor ${FLOOR[scene]})`);
      if (BEAT[scene]) t.ok(got.all >= bil.all + BEAT[scene], `${scene} ${lay}: ${(got.all - bil.all).toFixed(1)} dB better than bilinear (needs ${BEAT[scene]})`);
    }
  }
  // a flat picture comes out flat and exact, whatever the layout
  for (const lay of LAYOUTS) {
    const m = new Float32Array(w * h).fill(0.37), out = develop(m, w, h, lay); let worst = 0;
    for (const pl of out) for (let i = 0; i < pl.length; i++) worst = Math.max(worst, Math.abs(pl[i] - 0.37));
    t.ok(worst < 1e-6, `${lay}: a flat picture stays flat (${worst})`);
  }
  // the layouts agree: a picture mosaiced in one layout and shifted gives the same quality in the interior
  { const a = res.photo.map(r => r.got), spread = Math.max(...a) - Math.min(...a); t.ok(spread < 1.5, `the four layouts give about the same quality (spread ${spread.toFixed(2)} dB)`); }
  // borders: the outermost pixels are close to the truth too (no black or wrapped-around edge)
  for (const lay of LAYOUTS) {
    const gt = truth('gradient', w, h), out = develop(mosaic(gt, w, h, lay), w, h, lay); let worst = 0;
    for (let p = 0; p < 3; p++) for (let x = 0; x < w; x++) for (const y of [0, h - 1]) worst = Math.max(worst, Math.abs(out[p][y * w + x] - gt[p][y * w + x]));
    for (let p = 0; p < 3; p++) for (let y = 0; y < h; y++) for (const x of [0, w - 1]) worst = Math.max(worst, Math.abs(out[p][y * w + x] - gt[p][y * w + x]));
    t.ok(worst < 0.03, `${lay}: border pixels of a gradient are right (largest error ${worst.toFixed(4)})`);
  }
  // tiny areas must not throw or give NaN
  for (const [tw, th] of [[1, 1], [2, 2], [3, 5], [7, 3]]) {
    const m = new Float32Array(tw * th).fill(0.5), out = develop(m, tw, th, 'RGGB'); t.ok(out.every(pl => pl.every(v => Number.isFinite(v))), `a ${tw} x ${th} area develops without NaN`);
  }
}
