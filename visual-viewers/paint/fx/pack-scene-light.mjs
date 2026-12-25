// Scene pack, render and light: lighting effects, light rays, rainbow, fibres, bokeh lights, sparkles, water reflection.
import { clamp, luma, rng, clone, eachRow, check, parseColor, makeNoise, gaussBuf, hsl2rgb, warp, blurRGBA } from './core.mjs?v=7a922d3f';
import { texture } from './textures.mjs?v=3396e62b';
import { sm, screenPx, mixPx, unit } from './pack-scene-util.mjs?v=f0cba998';

// ---------- lighting effects ----------
function heights(img, p, opts) {
  const { width: w, height: h, data: d } = img;
  if (p.bumps === 'none' || p.bumpDepth <= 0) return null;
  if (p.bumps === 'brightness') {
    let f = new Float32Array(w * h);
    for (let i = 0, j = 0; j < f.length; i += 4, j++) f[j] = luma(d[i], d[i + 1], d[i + 2]) / 255;
    return gaussBuf(f, w, h, 1, 1.2, 1.2, opts);
  }
  return texture(p.bumps, w, h, { scale: p.bumpScale, seed: 1 });
}
function lighting(img, p, opts) {
  const { width: w, height: h, data: d } = img, out = new Uint8ClampedArray(d.length), S = Math.max(w, h);
  const H = heights(img, p, opts), kb = p.bumps === 'brightness' ? 24 : 8, depth = (p.bumpDepth / 100) * kb;
  const col = parseColor(p.color, [255, 255, 255]), I = p.intensity / 100, amb = p.ambient / 100;
  const px = p.position.x * w, py = p.position.y * h, pz = (p.height / 100) * S * 0.6 + 1, R = (p.size / 100) * S * 0.6 + 1;
  let tx = p.target.x * w - px, ty = p.target.y * h - py, tz = -pz; { const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l; }
  const cosOut = Math.cos(clamp(p.cone, 1, 89) * Math.PI / 180), cosIn = Math.cos(clamp(p.cone * p.focus / 100, 0, p.cone - 0.5 > 0 ? p.cone - 0.5 : 0) * Math.PI / 180);
  const ar = p.angle * Math.PI / 180, alt = p.altitude * Math.PI / 180, dirL = [Math.cos(ar) * Math.cos(alt), -Math.sin(ar) * Math.cos(alt), Math.sin(alt)];
  const shine = p.shine / 100, spec = 6 + 60 * shine, cR = col[0] / 255, cG = col[1] / 255, cB = col[2] / 255;
  const directional = p.type === 'directional', spot = p.type === 'spot', gain = 1.35;
  const Hp = (x, y) => H[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      let nx = 0, ny = 0, nz = 1;
      if (H) { nx = -(Hp(x + 1, y) - Hp(x - 1, y)) * depth; ny = -(Hp(x, y + 1) - Hp(x, y - 1)) * depth; const l = Math.hypot(nx, ny, 1); nx /= l; ny /= l; nz = 1 / l; }
      let lx, ly, lz, att = 1;
      if (directional) { lx = dirL[0]; ly = dirL[1]; lz = dirL[2]; }
      else {
        lx = px - x; ly = py - y; lz = pz; const dxy2 = lx * lx + ly * ly, l = Math.sqrt(dxy2 + lz * lz); lx /= l; ly /= l; lz /= l;
        const q = dxy2 / (R * R); att = spot ? 1 / (1 + 0.3 * q) : 1 / (1 + 0.7 * q);
        if (spot) att *= sm(cosOut, cosIn > cosOut ? cosIn : cosOut + 1e-4, -(lx * tx + ly * ty + lz * tz));
      }
      const dif = Math.max(0, nx * lx + ny * ly + nz * lz) / Math.max(0.35, directional ? lz : 1);
      let sp = 0;
      if (shine > 0) { const hx = lx, hy = ly, hz = lz + 1, hl = Math.hypot(hx, hy, hz) || 1; sp = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hl), spec) * shine * att; }
      const k = I * att * dif * gain, i = (y * w + x) * 4;
      out[i] = d[i] * (amb + k * cR) + sp * I * col[0] * 0.8; out[i + 1] = d[i + 1] * (amb + k * cG) + sp * I * col[1] * 0.8; out[i + 2] = d[i + 2] * (amb + k * cB) + sp * I * col[2] * 0.8; out[i + 3] = d[i + 3];
    }
  });
  return { width: w, height: h, data: out };
}

// ---------- light rays ----------
function lightRays(img, p, opts) {
  const { width: w, height: h, data: d } = img, res = clone(img), o = res.data;
  const f = Math.max(1, Math.ceil(Math.max(w, h) / 640)), sw = Math.ceil(w / f), sh = Math.ceil(h / f), thr = p.threshold;
  const small = new Float32Array(sw * sh * 3);
  eachRow(sh, opts, sy => {
    for (let sx = 0; sx < sw; sx++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = sy * f; yy < Math.min(h, sy * f + f); yy++) for (let xx = sx * f; xx < Math.min(w, sx * f + f); xx++) {
        const i = (yy * w + xx) * 4, l = luma(d[i], d[i + 1], d[i + 2]), a = d[i + 3] / 255, wt = l > thr ? ((l - thr) / (255 - thr)) * a : 0;
        r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; n++;
      }
      const j = (sy * sw + sx) * 3; small[j] = r / n; small[j + 1] = g / n; small[j + 2] = b / n;
    }
  }, 0, 0.3);
  const rays = new Float32Array(small.length), cx = p.center.x * (sw - 1), cy = p.center.y * (sh - 1), N = 40, len = p.length / 100, decay = 0.965;
  eachRow(sh, opts, y => {
    for (let x = 0; x < sw; x++) {
      const vx = (cx - x) * len, vy = (cy - y) * len;
      let r = 0, g = 0, b = 0, wsum = 0, wt = 1;
      for (let s = 1; s <= N; s++) {
        wt *= decay;
        const sx = clamp(x + vx * s / N, 0, sw - 1), sy = clamp(y + vy * s / N, 0, sh - 1), x0 = sx | 0, y0 = sy | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0, tx = sx - x0, ty = sy - y0;
        const a = (y0 * sw + x0) * 3, bb = (y0 * sw + x1) * 3, c = (y1 * sw + x0) * 3, e = (y1 * sw + x1) * 3, w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
        r += wt * (small[a] * w00 + small[bb] * w10 + small[c] * w01 + small[e] * w11);
        g += wt * (small[a + 1] * w00 + small[bb + 1] * w10 + small[c + 1] * w01 + small[e + 1] * w11);
        b += wt * (small[a + 2] * w00 + small[bb + 2] * w10 + small[c + 2] * w01 + small[e + 2] * w11);
        wsum += wt;
      }
      const j = (y * sw + x) * 3; rays[j] = r / wsum; rays[j + 1] = g / wsum; rays[j + 2] = b / wsum;
    }
  }, 0.3, 0.6);
  const blurred = gaussBuf(rays, sw, sh, 3, 1.2, 1.2, opts), tint = parseColor(p.color, [255, 255, 255]), k = p.intensity / 100 * 1.6 / 255;
  eachRow(h, opts, y => {
    const fy = clamp((y + 0.5) / f - 0.5, 0, sh - 1), y0 = fy | 0, y1 = y0 + 1 < sh ? y0 + 1 : y0, ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = clamp((x + 0.5) / f - 0.5, 0, sw - 1), x0 = fx | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, tx = fx - x0, i = (y * w + x) * 4;
      const a = (y0 * sw + x0) * 3, bb = (y0 * sw + x1) * 3, c = (y1 * sw + x0) * 3, e = (y1 * sw + x1) * 3, w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      const rr = blurred[a] * w00 + blurred[bb] * w10 + blurred[c] * w01 + blurred[e] * w11, gg = blurred[a + 1] * w00 + blurred[bb + 1] * w10 + blurred[c + 1] * w01 + blurred[e + 1] * w11, bl = blurred[a + 2] * w00 + blurred[bb + 2] * w10 + blurred[c + 2] * w01 + blurred[e + 2] * w11;
      const al = d[i + 3] / 255; if (al <= 0) continue;
      o[i] = 255 - (255 - o[i]) * (1 - clamp(rr * tint[0] / 255 * k, 0, 1) * al); o[i + 1] = 255 - (255 - o[i + 1]) * (1 - clamp(gg * tint[1] / 255 * k, 0, 1) * al); o[i + 2] = 255 - (255 - o[i + 2]) * (1 - clamp(bl * tint[2] / 255 * k, 0, 1) * al);
    }
  }, 0.6, 1);
  return res;
}

// ---------- rainbow ----------
const BOW = (() => { const t = new Uint8Array(256 * 3); for (let i = 0; i < 256; i++) { const c = hsl2rgb(270 * (1 - i / 255), 1, 0.5); t[i * 3] = c[0]; t[i * 3 + 1] = c[1]; t[i * 3 + 2] = c[2]; } return t; })();
function rainbow(img, p, opts) {
  const { width: w, height: h } = img, res = clone(img), o = res.data, S = Math.max(w, h), cx = p.center.x * w, cy = p.center.y * h;
  const bows = [{ R: p.size / 100 * S, th: p.thickness / 100 * p.size / 100 * S, op: p.opacity / 100, rev: false }];
  if (p.double) bows.push({ R: bows[0].R * 1.28, th: bows[0].th * 1.2, op: p.opacity / 100 * 0.35, rev: true });
  const reach = Math.max(...bows.map(b => b.R + b.th));
  eachRow(h, opts, y => {
    const dy = y + 0.5 - cy;
    if (Math.abs(dy) > reach) return;
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x + 0.5 - cx, dy);
      for (const b of bows) {
        const t = (r - (b.R - b.th / 2)) / b.th;
        if (t <= 0 || t >= 1) continue;
        const env = Math.pow(Math.sin(Math.PI * t), 0.8) * b.op, j = Math.min(255, Math.round((b.rev ? 1 - t : t) * 255)) * 3;
        screenPx(o, (y * w + x) * 4, BOW[j], BOW[j + 1], BOW[j + 2], env);
      }
    }
  });
  return res;
}

// ---------- fibres ----------
function fibers(img, p, opts) {
  const { width: w, height: h } = img, out = new Uint8ClampedArray(w * h * 4), n = makeNoise(p.seed), n2 = makeNoise(p.seed + 77), s = unit(img);
  const c1 = parseColor(p.color1, [40, 40, 40]), c2 = parseColor(p.color2, [230, 230, 230]), along = 1 / (s * 420 / p.strength), across = 1 / (s * 1.3), gain = 0.9 + p.variance / 14;
  eachRow(h, opts, y => {
    for (let x = 0; x < w; x++) {
      const wob = 3 * n2(x / (90 * s), y / (160 * s)) / s, X = (x + wob) * across, Y = y * along;
      const v = 0.65 * n(X, Y) + 0.35 * n(X * 2.3 + 5.1, Y * 1.7 + 2.2), t = clamp(0.5 + 0.5 * v * gain * 1.6, 0, 1), i = (y * w + x) * 4;
      out[i] = c1[0] + (c2[0] - c1[0]) * t; out[i + 1] = c1[1] + (c2[1] - c1[1]) * t; out[i + 2] = c1[2] + (c2[2] - c1[2]) * t; out[i + 3] = 255;
    }
  });
  return { width: w, height: h, data: out };
}

// ---------- bokeh lights ----------
const WARM = [[255, 214, 150], [255, 180, 110], [255, 236, 190], [255, 150, 90]];
function bokeh(img, p, opts) {
  const { width: w, height: h, data: d } = img, res = clone(img), o = res.data, r = rng(p.seed), M = Math.min(w, h), Rmax = Math.max(1.5, p.size / 100 * M);
  const soft = p.softness / 100, br = p.brightness / 100;
  for (let k = 0; k < p.count; k++) {
    check(opts);
    const cx = r() * w, cy = r() * h, rad = Rmax * (0.3 + 0.7 * Math.pow(r(), 1.5)), op = (0.25 + 0.75 * r()) * br * (0.6 + 0.4 * (rad / Rmax));
    let c;
    if (p.colors === 'white') c = [255, 255, 255];
    else if (p.colors === 'warm') c = WARM[(r() * WARM.length) | 0];
    else if (p.colors === 'from the picture') { const i = ((clamp(cy | 0, 0, h - 1)) * w + clamp(cx | 0, 0, w - 1)) * 4; const m = Math.max(d[i], d[i + 1], d[i + 2], 1); c = [d[i] * 255 / m, d[i + 1] * 255 / m, d[i + 2] * 255 / m]; r(); }
    else c = hsl2rgb(r() * 360, 0.85, 0.65);
    const edge = Math.max(0.7, rad * (0.04 + 0.5 * soft)), x0 = Math.max(0, Math.floor(cx - rad - edge)), x1 = Math.min(w - 1, Math.ceil(cx + rad + edge)), y0 = Math.max(0, Math.floor(cy - rad - edge)), y1 = Math.min(h - 1, Math.ceil(cy + rad + edge));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy), cov = clamp((rad + edge * 0.5 - dist) / edge, 0, 1);
      if (cov <= 0) continue;
      const rim = (1 - soft * 0.7) * 0.7 * sm(0.55, 0.95, dist / rad);
      screenPx(o, (y * w + x) * 4, c[0], c[1], c[2], op * cov * (0.4 + rim));
    }
  }
  return res;
}

// ---------- sparkles ----------
function sparkles(img, p, opts) {
  const { width: w, height: h, data: d } = img, res = clone(img), o = res.data, r = rng(p.seed), M = Math.min(w, h);
  const cell = Math.max(3, Math.round(M / 30)), cw = Math.ceil(w / cell), ch = Math.ceil(h / cell), best = new Float32Array(cw * ch).fill(-1), sum = new Float32Array(cw * ch), bx = new Int32Array(cw * ch), by = new Int32Array(cw * ch);
  eachRow(h, opts, y => {
    const row = (y / cell | 0) * cw;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, l = luma(d[i], d[i + 1], d[i + 2]) * d[i + 3] / 255, c = row + (x / cell | 0);
      sum[c] += l;
      if (l > best[c]) { best[c] = l; bx[c] = x; by[c] = y; }
    }
  });
  const score = new Float32Array(best.length);   // a glint needs to stand out from its surroundings, not just be light
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let m = 0, n = 0;
    for (let j = Math.max(0, cy - 2); j <= Math.min(ch - 1, cy + 2); j++) for (let i2 = Math.max(0, cx - 2); i2 <= Math.min(cw - 1, cx + 2); i2++) { m += sum[j * cw + i2]; n += Math.min(cell, w - i2 * cell) * Math.min(cell, h - j * cell); }
    const c = cy * cw + cx; score[c] = best[c] >= p.threshold && best[c] - m / n > 8 ? best[c] + 2.5 * (best[c] - m / n) : -1;
  }
  const cand = [];
  for (let c = 0; c < best.length; c++) if (score[c] >= 0) cand.push(c);
  cand.sort((a, b) => score[b] - score[a] || a - b);
  const col = parseColor(p.color, [255, 255, 255]), chosen = [], sep = cell * 2.5;
  for (const c of cand) {
    if (chosen.length >= p.amount) break;
    if (chosen.every(q => Math.hypot(bx[q] - bx[c], by[q] - by[c]) > sep)) chosen.push(c);
  }
  const base = p.size / 100 * M * 0.25, rot0 = p.angle * Math.PI / 180;
  for (const c of chosen) {
    check(opts);
    const strength = clamp(0.45 + 0.55 * (best[c] - p.threshold) / Math.max(1, 255 - p.threshold), 0.3, 1), L = Math.max(3, base * (0.6 + 0.6 * r()) * (0.6 + 0.4 * strength)), rot = rot0 + (r() - 0.5) * 0.1;
    const cs = Math.cos(rot), sn = Math.sin(rot), wd = Math.max(0.7, L * 0.018), core = Math.max(1.2, L * 0.11), reach = Math.ceil(L) + 2, cx = bx[c] + 0.5, cy = by[c] + 0.5;
    for (let y = Math.max(0, by[c] - reach); y <= Math.min(h - 1, by[c] + reach); y++) for (let x = Math.max(0, bx[c] - reach); x <= Math.min(w - 1, bx[c] + reach); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, u = dx * cs + dy * sn, v = -dx * sn + dy * cs;
      let k = Math.exp(-(dx * dx + dy * dy) / (core * core));
      const ray = (a, b, len) => { const la = Math.abs(a); return la < len ? Math.exp(-(b * b) / (wd * wd)) * (1 - la / len) ** 2 : 0; };
      k += ray(u, v, L) + ray(v, u, L);
      if (p.diagonal) { const a = (u + v) * 0.7071, b = (u - v) * 0.7071; k += 0.6 * (ray(a, b, L * 0.4) + ray(b, a, L * 0.4)); }
      if (k > 0.004) screenPx(o, (y * w + x) * 4, col[0], col[1], col[2], k * strength);
    }
  }
  return res;
}

// ---------- water reflection ----------
function waterReflection(img, p, opts) {
  const { width: w, height: h, data: d } = img, rh = Math.max(1, Math.round(h * p.height / 100)), n = makeNoise(p.seed);
  const flip = new Uint8ClampedArray(w * rh * 4);
  for (let j = 0; j < rh; j++) { const sy = h - 1 - Math.min(h - 1, j); flip.set(d.subarray(sy * w * 4, (sy + 1) * w * 4), j * w * 4); }
  const s = unit(img), amp = p.ripples / 100 * 14 * s, wl = p.wavelength * s;
  let strip = { width: w, height: rh, data: flip };
  if (amp > 0) strip = warp(strip, (x, y, o) => {
    const t = y / rh, phase = (y / wl) * 6.283 * (1.3 - 0.6 * t) + 2.5 * n(x / (120 * s), y / (30 * s));
    o[0] = x + amp * (0.15 + 1.1 * t) * (Math.sin(phase) + 0.6 * n(x / (40 * s), y / (9 * s)));
    o[1] = y + amp * 0.12 * Math.sin(phase * 0.7 + x / (50 * s));
  }, opts);
  if (p.blur > 0) strip = { width: w, height: rh, data: blurRGBA(strip, p.blur * s * 0.4, p.blur * s, opts) };
  const t = parseColor(p.tint, [30, 70, 100]), ta = p.tintAmount / 100, fade = p.fade / 100, sd = strip.data;
  eachRow(rh, opts, j => {
    const f = j / rh, a = clamp(0.9 - fade * 0.9 * Math.pow(f, 0.85), 0, 1), k = ta * (0.35 + 0.65 * f);
    for (let x = 0; x < w; x++) { const i = (j * w + x) * 4; mixPx(sd, i, t[0], t[1], t[2], k); sd[i + 3] *= a; }
  });
  const out = new Uint8ClampedArray(w * (h + rh) * 4); out.set(d); out.set(sd, d.length);
  return { width: w, height: h + rh, data: out };
}

export const impl = { 'lighting-effects': lighting, 'light-rays': lightRays, rainbow, fibers, 'bokeh-lights': bokeh, sparkles, 'water-reflection': waterReflection };
