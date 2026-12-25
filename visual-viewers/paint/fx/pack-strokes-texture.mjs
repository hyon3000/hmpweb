// Strokes pack, Texture: craquelure, grain, mosaic tiles, patchwork, stained glass, texturizer.
import { check, eachRow, hash2, makeNoise, blurRGBA, distanceToZero, toPremul } from './core.mjs?v=7a922d3f';
import { impl as stylize } from './stylize.mjs?v=a5154a5a';
import { texture, relief } from './textures.mjs?v=3396e62b';
import { smooth, blurPlane, lineBlur } from './pack-strokes-util.mjs?v=7dbcba63';

const out4 = img => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data.length) });

// Cell borders: crystallize (stylize.mjs) averages every pixel's coordinates inside its cell, so a picture of coordinates
// comes back constant inside a cell and different in the next one. Where it changes, there is a border. No second cell code.
function cellBorders(w, h, size, seed, opts) {
  const coord = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, c = coord.data;
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w * 4; x < w; x++, i += 4) { c[i] = x % 251; c[i + 1] = y % 241; c[i + 2] = (x * 3 + y * 5) % 239; c[i + 3] = 255; }
  const cc = stylize.crystallize(coord, { size: Math.max(3, size), seed }, opts).data, border = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = x + 1 < w ? i + 4 : i, b = y + 1 < h ? i + w * 4 : i;
      if (cc[i] !== cc[r] || cc[i + 1] !== cc[r + 1] || cc[i + 2] !== cc[r + 2] || cc[i] !== cc[b] || cc[i + 1] !== cc[b + 1] || cc[i + 2] !== cc[b + 2]) border[y * w + x] = 1;
    }
  }
  return border;
}
function bilerp(P, w, h, x, y) {
  x = x < 0 ? 0 : x > w - 1 ? w - 1 : x; y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
  return (P[y0 * w + x0] * (1 - fx) + P[y0 * w + x1] * fx) * (1 - fy) + (P[y1 * w + x0] * (1 - fx) + P[y1 * w + x1] * fx) * fy;
}

const LIGHTS = { top: 90, 'top left': 135, left: 180, 'bottom left': 225, bottom: 270, 'bottom right': 315, right: 0, 'top right': 45 };
export const LIGHT_NAMES = Object.keys(LIGHTS);

// ---- grain patterns: planes of 0..1 around 0.5 ----
function noisePlane(w, h, seed, tri) {
  const n = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++) n[o + x] = tri ? (hash2(x, y, seed) + hash2(x, y, seed + 9001)) * 0.5 : hash2(x, y, seed);
  return n;
}
function grainPattern(type, w, h, seed, opts) {
  let n;
  const stretch = (P, f) => { for (let i = 0; i < P.length; i++) P[i] = 0.5 + (P[i] - 0.5) * f; return P; };
  switch (type) {
    case 'soft': return stretch(blurPlane(noisePlane(w, h, seed, true), w, h, 1.1, opts), 3.2);
    case 'sprinkles': n = noisePlane(w, h, seed); for (let i = 0; i < n.length; i++) { const r = n[i]; n[i] = r > 0.955 ? 0.6 + 0.4 * (r - 0.955) / 0.045 : 0.5 + (r - 0.5) * 0.12; } return n;
    case 'clumped': n = stretch(blurPlane(noisePlane(w, h, seed, true), w, h, 1.7, opts), 7); for (let i = 0; i < n.length; i++) n[i] = smooth(0.2, 0.8, n[i]); return n;
    case 'contrasty': n = noisePlane(w, h, seed, true); for (let i = 0; i < n.length; i++) n[i] = smooth(0.4, 0.6, n[i]) * 0.9 + 0.05; return n;
    case 'enlarged': {
      const S = 3.2, gw = Math.ceil(w / S) + 2, g = new Float32Array(gw * (Math.ceil(h / S) + 2));
      for (let j = 0; j < g.length / gw; j++) for (let i = 0; i < gw; i++) g[j * gw + i] = hash2(i, j, seed);
      n = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) n[y * w + x] = bilerp(g, gw, g.length / gw, x / S, y / S);
      return stretch(n, 1.8);
    }
    case 'stippled': n = noisePlane(w, h, seed); for (let i = 0; i < n.length; i++) { const r = n[i]; n[i] = r < 0.06 ? 0.0 : 0.5 + (r - 0.5) * 0.1; } return n;
    case 'horizontal': n = noisePlane(w, h, seed, true); lineBlur(n, w, h, 1, 5, 1, 0, opts); return stretch(n, 2.6);
    case 'vertical': n = noisePlane(w, h, seed, true); lineBlur(n, w, h, 1, 5, 0, 1, opts); return stretch(n, 2.6);
    case 'speckle': n = noisePlane(w, h, seed); for (let i = 0; i < n.length; i++) { const r = n[i]; n[i] = r < 0.03 ? 0.05 : r > 0.97 ? 0.95 : 0.5 + (r - 0.5) * 0.1; } return n;
    default: return noisePlane(w, h, seed, true);                                     // regular
  }
}
export const GRAIN_TYPES = ['regular', 'soft', 'sprinkles', 'clumped', 'contrasty', 'enlarged', 'stippled', 'horizontal', 'vertical', 'speckle'];

export const impl = {
  craquelure(img, p, opts) {
    const { width: w, height: h } = img, size = p.spacing;
    const border = cellBorders(w, h, size, p.seed, opts);
    const D = distanceToZero(border.map(v => (v ? 0 : 1)), w, h, opts);
    // cracks wander: look the distance up at a slightly displaced place
    const n = makeNoise(p.seed + 3), amp = size * 0.35, sc = size * 1.3, H = new Float32Array(w * h), width = 0.8 + size / 40;
    const core = new Float32Array(w * h);
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w; x < w; x++, q++) {
        const dx = amp * n(x / sc, y / sc) + amp * 0.25 * n(x / (sc * 0.3) + 5, y / (sc * 0.3)), dy = amp * n(x / sc + 50, y / sc) + amp * 0.25 * n(x / (sc * 0.3), y / (sc * 0.3) + 9);
        const dist = bilerp(D, w, h, x + dx, y + dy);
        H[q] = smooth(0, width * 2.2, dist) * 0.96 + 0.04 * n.fbm(x / 6, y / 6, 2) + 0.04;
        core[q] = 1 - smooth(width * 0.15, width * 0.9, dist);
      }
    }, 0, 0.9);
    const o = relief(img, H, { amount: Math.min(100, p.depth * 6), angle: 135 }), od = o.data, k = p.brightness / 10;
    for (let q = 0, i = 0; q < w * h; q++, i += 4) {
      const c = core[q] * (0.55 + 0.3 * k);
      od[i] += (235 - od[i]) * c * k; od[i + 1] += (232 - od[i + 1]) * c * k; od[i + 2] += (222 - od[i + 2]) * c * k;
      if (core[q] > 0 && k < 0.5) { const dkn = core[q] * (0.5 - k); od[i] *= 1 - dkn; od[i + 1] *= 1 - dkn; od[i + 2] *= 1 - dkn; }
    }
    return o;
  },

  grain(img, p, opts) {
    const { width: w, height: h, data: d } = img, pat = grainPattern(p.type, w, h, p.seed, opts), o = out4(img), od = o.data;
    const f = 0.2 + p.contrast / 62.5, a = p.intensity * 2.6;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const dv = (pat[q] - 0.5) * f * a;
        od[i] = d[i] + dv; od[i + 1] = d[i + 1] + dv; od[i + 2] = d[i + 2] + dv; od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  'mosaic-tiles'(img, p, opts) {
    const { width: w, height: h, data: d } = img, s = p.size, g = p.grout, n = makeNoise(p.seed), H = new Float32Array(w * h), E = new Float32Array(w * h), V = new Float32Array(w * h);
    const bevel = Math.max(1, s * 0.1), warp = s * 0.2, sc = s * 2.2;
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w; x < w; x++, q++) {
        const ux = x + warp * n(x / sc, y / sc), uy = y + warp * n(x / sc + 17.3, y / sc + 4.1);
        const i = Math.floor(ux / s), j = Math.floor(uy / s), fx = ux - i * s, fy = uy - j * s;
        const edge = Math.min(fx, s - fx, fy, s - fy);
        E[q] = edge - g * 0.5; H[q] = smooth(g * 0.5, g * 0.5 + bevel, edge); V[q] = 0.93 + 0.14 * hash2(i, j, p.seed);
      }
    }, 0, 0.7);
    const o = relief(img, H, { amount: 80, angle: 135 }), od = o.data, lift = p.lighten / 10, gv = 95 + 150 * lift;
    for (let q = 0, i = 0; q < w * h; q++, i += 4) {
      const gm = 1 - smooth(-0.7, 0.9, E[q]);
      const v = V[q], gn = gv * (0.93 + 0.14 * hash2(q % w, (q / w) | 0, p.seed + 1));
      od[i] = od[i] * v * (1 - gm) + gn * gm; od[i + 1] = od[i + 1] * v * (1 - gm) + gn * gm * 0.99; od[i + 2] = od[i + 2] * v * (1 - gm) + gn * gm * 0.96;
    }
    return o;
  },

  patchwork(img, p, opts) {
    const { width: w, height: h, data: d } = img, s = Math.max(1, Math.round(p.size)), o = out4(img), od = o.data, H = new Float32Array(w * h);
    for (let by = 0; by < h; by += s) {
      check(opts);
      const y1 = Math.min(h, by + s);
      for (let bx = 0; bx < w; bx += s) {
        const x1 = Math.min(w, bx + s);
        let r = 0, g = 0, b = 0, a = 0, cnt = 0;
        for (let y = by; y < y1; y++) for (let x = bx, i = (y * w + bx) * 4; x < x1; x++, i += 4) { const k = d[i + 3]; r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; a += k; cnt++; }
        const bi = Math.floor(bx / s), bj = Math.floor(by / s), hv = hash2(bi, bj, p.seed), tone = 0.95 + 0.1 * hv;
        const cr = a > 0 ? r / a * tone : 0, cg = a > 0 ? g / a * tone : 0, cb = a > 0 ? b / a * tone : 0, ca = a / cnt;
        for (let y = by; y < y1; y++) for (let x = bx, i = (y * w + bx) * 4, q = y * w + bx; x < x1; x++, i += 4, q++) { od[i] = cr; od[i + 1] = cg; od[i + 2] = cb; od[i + 3] = ca; H[q] = hv; }
      }
    }
    return relief(o, H, { amount: Math.min(100, p.relief * 4), angle: 135 });
  },

  'stained-glass'(img, p, opts) {
    const { width: w, height: h } = img, size = p.size;
    const S = stylize.crystallize(img, { size: Math.max(3, size), seed: p.seed }, opts), sd = S.data;
    const border = cellBorders(w, h, size, p.seed, opts), D = distanceToZero(border.map(v => (v ? 0 : 1)), w, h, opts);
    const t = p.border * 0.5, li = p.light * 0.05, reach = Math.max(3, size * 0.5);
    eachRow(h, opts, y => {
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const dd = D[q], lead = 1 - smooth(t - 0.7, t + 0.7, dd);
        const centre = smooth(t, t + reach, dd), mult = (0.86 + 0.14 * smooth(t, t + reach * 0.4, dd)) * (1 + li * centre * 1.4);
        const lv = 24 + 10 * smooth(t - 0.7, t + 0.2, dd) ;
        for (let c = 0; c < 3; c++) sd[i + c] = sd[i + c] * mult * (1 - lead) + lv * lead;
      }
    });
    return S;
  },

  texturizer(img, p, opts) {
    const { width: w, height: h } = img;
    check(opts);
    const tex = texture(p.texture, w, h, { scale: p.scaling, seed: 1 });
    check(opts);
    return relief(img, tex, { amount: Math.min(100, p.relief * 4), angle: LIGHTS[p.light] ?? 135, invert: p.invert });
  },
};
