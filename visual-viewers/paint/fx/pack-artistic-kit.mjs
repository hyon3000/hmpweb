// Private helpers of the artistic pack: transparent-area fill, small plane tools and the stroke painter that several effects share.
import { gaussBuf, blurRGBA, clamp, hash2, rng, makeNoise, check, eachRow } from './core.mjs?v=7a922d3f';

export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const LIGHTS = ['top left', 'top', 'top right', 'left', 'right', 'bottom left', 'bottom', 'bottom right'];
const LIGHT_DEG = { 'top left': 135, top: 90, 'top right': 45, left: 180, right: 0, 'bottom left': 225, bottom: 270, 'bottom right': 315 };
export const lightDeg = name => (name in LIGHT_DEG ? LIGHT_DEG[name] : 135);

export function lumaPlane(d) { const n = d.length >> 2, L = new Float32Array(n); for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; return L; }
export function blurPlane(plane, w, h, sigma, opts) { const c = Float32Array.from(plane); return sigma > 0.3 ? gaussBuf(c, w, h, 1, sigma, sigma, opts) : c; }

// An opaque-looking copy of the picture: colour under transparent pixels is borrowed from the nearest solid colour, so nothing bleeds black.
export function solid(img, opts) {
  const d = img.data, out = new Uint8ClampedArray(d);
  let partial = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) { partial = true; break; }
  if (!partial) return out;
  for (const s of [2, 10, 40]) {
    const b = blurRGBA(img, s, s, opts);
    let left = false;
    for (let i = 0; i < d.length; i += 4) {
      if (out[i + 3] === 255 && d[i + 3] !== 0) continue;
      if (d[i + 3] === 0 && b[i + 3] > 0) { out[i] = b[i]; out[i + 1] = b[i + 1]; out[i + 2] = b[i + 2]; out[i + 3] = 255; }
      else if (d[i + 3] === 0) left = true;
    }
    if (!left) break;
  }
  for (let i = 3; i < d.length; i += 4) out[i] = 255;
  return out;
}
// Give the finished colours the picture's own alpha again (fully transparent stays 0).
export function finish(img, out) {
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) { if (d[i] === 0) out[i - 3] = out[i - 2] = out[i - 1] = out[i] = 0; else out[i] = d[i]; }
  return { width: img.width, height: img.height, data: out };
}
export const asImg = (w, h, data) => ({ width: w, height: h, data });

// smooth 2D value noise 0..1 from the integer hash (no tables)
export function vnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), e = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v;
}

// ---- the stroke painter ----
// src: solid RGBA. o = { passes: [{ len, wid, cover, keep, skip }], angleMode: 'edge'|'fixed'|'random', angle (rad), jitter (0..1), seed, shape: 'ellipse'|'flat',
//   soft (edge softness), bristle, dry (gaps along the stroke), ridge (light/dark rim, with o.light in degrees), holes {scale, level}, grain {plane, pressure}, base (RGBA to paint on) }
// Strokes are visited in random order, each takes its colour from the picture under its centre (keep = share of the picture's own detail left inside it).
export function paintStrokes(src, w, h, o, opts) {
  const out = new Uint8ClampedArray(o.base || src), L = lumaPlane(src), seed = o.seed | 0, rnd = rng(seed + 11), noise = makeNoise(seed + 3);
  const lr = ((o.light ?? 135) * Math.PI) / 180, lx = Math.cos(lr), ly = -Math.sin(lr);
  const flat = o.shape === 'flat', ridge = o.ridge || 0, bristle = o.bristle || 0, dry = o.dry || 0, soft = o.soft ?? 6, holes = o.holes, grain = o.grain;
  const view = { width: w, height: h, data: src };
  let id = 0;
  for (let pi = 0; pi < o.passes.length; pi++) {
    check(opts);
    const ps = o.passes[pi], A = Math.max(1, ps.len / 2), B = Math.max(0.6, ps.wid / 2), keep = ps.keep ?? 0, cover = ps.cover ?? 2;
    const sp = Math.max(1.5, Math.sqrt(Math.PI * A * B / cover)), gw = Math.max(1, Math.ceil(w / sp)), gh = Math.max(1, Math.ceil(h / sp)), n = gw * gh;
    const Ls = blurPlane(L, w, h, Math.max(1, B * 1.2), opts), col = blurRGBA(view, Math.max(0.5, B * 0.5), Math.max(0.5, B * 0.5), opts);
    const order = new Uint32Array(n); for (let i = 0; i < n; i++) order[i] = i;
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
    const at = (x, y) => Ls[(y < 0 ? 0 : y >= h ? h - 1 : y | 0) * w + (x < 0 ? 0 : x >= w ? w - 1 : x | 0)];
    const step = Math.max(1, B);
    for (let k = 0; k < n; k++) {
      if ((k & 8191) === 0) { check(opts); if (opts && opts.onProgress) opts.onProgress((pi + k / n) / o.passes.length); }
      const cell = order[k], gx = cell % gw, gy = (cell / gw) | 0, sid = ++id;
      const cx = Math.min(w - 1, (gx + hash2(gx, gy, seed)) * sp), cy = Math.min(h - 1, (gy + hash2(gx, gy, seed + 5)) * sp), ci = ((cy | 0) * w + (cx | 0)) * 4;
      if (col[ci + 3] < 128) continue;
      if (ps.skip) { const lo = 0.299 * out[ci] + 0.587 * out[ci + 1] + 0.114 * out[ci + 2]; if (Math.abs(lo - L[(cy | 0) * w + (cx | 0)]) < ps.skip) continue; }
      // direction
      let th = (o.angle || 0) + (o.jitter ?? 0.3) * (hash2(gx, gy, seed + 9) - 0.5) * Math.PI;
      if (o.angleMode === 'random') th = hash2(gx, gy, seed + 9) * Math.PI;
      else if (o.angleMode === 'edge') {
        const ex = at(cx + step, cy) - at(cx - step, cy), ey = at(cx, cy + step) - at(cx, cy - step), mag = Math.hypot(ex, ey), m = mag / (mag + 5);
        if (m > 0.02) {
          let tx = -ey / mag, ty = ex / mag; const bx = Math.cos(th), by = Math.sin(th);
          if (tx * bx + ty * by < 0) { tx = -tx; ty = -ty; }
          th = Math.atan2(ty * m + by * (1 - m), tx * m + bx * (1 - m));
        }
      }
      const lenK = 0.75 + 0.5 * hash2(gx, gy, seed + 21), a = A * lenK, b = B * (0.85 + 0.3 * hash2(gx, gy, seed + 22));
      const c = Math.cos(th), s = Math.sin(th), ext = Math.ceil(Math.abs(c) * a + Math.abs(s) * b + 1), exv = Math.ceil(Math.abs(s) * a + Math.abs(c) * b + 1);
      const x0 = Math.max(0, Math.floor(cx - ext)), x1 = Math.min(w - 1, Math.ceil(cx + ext)), y0 = Math.max(0, Math.floor(cy - exv)), y1 = Math.min(h - 1, Math.ceil(cy + exv));
      const sr = col[ci], sg = col[ci + 1], sb = col[ci + 2], press = grain ? grain.pressure * (0.75 + 0.5 * hash2(gx, gy, seed + 33)) : 0;
      const nl = (-s) * lx + c * ly;                                      // how much the stroke's side faces the light
      const jr = (hash2(gx, gy, seed + 40) - 0.5) * (o.tint || 0) * 255, jg = (hash2(gx, gy, seed + 41) - 0.5) * (o.tint || 0) * 255, jb = (hash2(gx, gy, seed + 42) - 0.5) * (o.tint || 0) * 255;
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx, u = (dx * c + dy * s) / a, v = (-dx * s + dy * c) / b;
          let q;
          if (flat) { const uu = u * u, vv = v * v; q = uu * uu + vv * vv; } else q = u * u + v * v;
          if (q >= 1) continue;
          const p = y * w + x, i = p * 4;
          let al = Math.min(1, (1 - q) * soft);
          if (holes && vnoise(x / holes.scale, y / holes.scale, seed + 77) < holes.level) continue;
          let mod = 1;
          if (bristle || dry) {
            const li = Math.floor(v * b / 0.9 + 0.5), hb = hash2(li, sid, seed + 55);
            mod += (hb - 0.5) * bristle * 2;
            if (dry && hb < dry * (0.25 + 0.75 * smoothstep(-0.3, 1, u))) continue;
          }
          if (grain) { const tv = grain.plane[p]; al *= smoothstep(0, 0.12, tv - (1 - press)); if (al <= 0) continue; }
          let r = sr, g = sg, bl = sb;
          if (keep > 0) { r += (src[i] - r) * keep; g += (src[i + 1] - g) * keep; bl += (src[i + 2] - bl) * keep; }
          r += jr; g += jg; bl += jb;
          if (ridge) {
            const rim = smoothstep(0.55, 1, flat ? Math.sqrt(Math.sqrt(q)) : Math.sqrt(q)), side = v * nl;     // side: -1..1 across the stroke, signed by the light
            mod += ridge * (side * 0.55 - rim * 0.35);
          }
          r *= mod; g *= mod; bl *= mod;
          out[i] += (r - out[i]) * al; out[i + 1] += (g - out[i + 1]) * al; out[i + 2] += (bl - out[i + 2]) * al;
        }
      }
    }
  }
  return out;
}
