// Scene pack, frames: border, rounded corners, instant photo frame, film strip, deckled edge.
import { clamp, hash2, clone, check, parseColor, makeNoise } from './core.mjs?v=7a922d3f';
import { texture, relief } from './textures.mjs?v=3396e62b';
import { sm, transpose, unit } from './pack-scene-util.mjs?v=f0cba998';

const fillRect = (o, W, x0, y0, x1, y1, c, a = 255) => { for (let y = y0; y < y1; y++) for (let x = x0, i = (y * W + x0) * 4; x < x1; x++, i += 4) { o[i] = c[0]; o[i + 1] = c[1]; o[i + 2] = c[2]; o[i + 3] = a; } };
function paste(o, W, img, ox, oy) { const { width: w, height: h, data: d } = img; for (let y = 0; y < h; y++) o.set(d.subarray(y * w * 4, (y + 1) * w * 4), ((y + oy) * W + ox) * 4); }

function border(img, p, opts) {
  check(opts);
  const { width: w, height: h } = img, b = p.width;
  if (b <= 0) return clone(img);
  const W = w + 2 * b, H = h + 2 * b, o = new Uint8ClampedArray(W * H * 4), c1 = parseColor(p.color, [255, 255, 255]), c2 = parseColor(p.color2, [30, 30, 30]);
  fillRect(o, W, 0, 0, W, H, c1);
  if (p.style === 'double') {
    const a = Math.max(1, Math.round(b * 0.4)), g = Math.max(0, Math.round(b * 0.2));
    if (g > 0) { fillRect(o, W, a, a, W - a, H - a, c2); fillRect(o, W, a + g, a + g, W - a - g, H - a - g, c1); }
  }
  paste(o, W, img, b, b);
  if (p.style === 'inner shadow' && p.shadow > 0) {
    const sh = Math.max(1, p.shadow), n = Math.ceil(sh);
    const dark = (x, y) => { const e = Math.min(y, h - 1 - y, x, w - 1 - x), k = Math.pow(1 - clamp((e + 0.5) / sh, 0, 1), 2) * 0.7, i = ((y + b) * W + x + b) * 4; o[i] *= 1 - k; o[i + 1] *= 1 - k; o[i + 2] *= 1 - k; };
    for (let y = 0; y < h; y++) {
      if (y < n || y >= h - n) for (let x = 0; x < w; x++) dark(x, y);
      else { for (let x = 0; x < Math.min(n, w); x++) dark(x, y); for (let x = Math.max(n, w - n); x < w; x++) dark(x, y); }
    }
  }
  return { width: W, height: H, data: o };
}

function roundedCorners(img, p, opts) {
  check(opts);
  const { width: w, height: h } = img, res = clone(img), d = res.data, r = Math.min(p.radius / 100 * Math.min(w, h), Math.min(w, h) / 2);
  if (r <= 0.5) return res;
  const n = Math.ceil(r), on = [p.topLeft, p.topRight, p.bottomLeft, p.bottomRight];
  for (let c = 0; c < 4; c++) {
    if (!on[c]) continue;
    const right = c & 1, bottom = c >> 1;
    for (let j = 0; j < n && j < h; j++) for (let k = 0; k < n && k < w; k++) {
      const dx = r - (k + 0.5), dy = r - (j + 0.5);
      if (dx <= 0 || dy <= 0) continue;
      const cov = clamp(r - Math.hypot(dx, dy) + 0.5, 0, 1);
      if (cov >= 1) continue;
      const x = right ? w - 1 - k : k, y = bottom ? h - 1 - j : j;
      d[(y * w + x) * 4 + 3] *= cov;
    }
  }
  return res;
}

const logistic = x => 1 / (1 + Math.exp(-1.7 * x));
function instantFrame(img, p, opts) {
  check(opts);
  const { width: w, height: h } = img, side = Math.max(1, Math.round(Math.min(w, h) * p.size / 100)), bot = Math.max(side, Math.round(side * p.bottom / 100));
  const fw = w + 2 * side, fh = h + side + bot, shadow = p.shadow / 100, M = shadow > 0 ? Math.round(Math.max(fw, fh) * 0.04) + 1 : 0, W = fw + 2 * M, H = fh + 2 * M;
  const paper = parseColor(p.color, [246, 243, 234]), T = Math.min(512, Math.max(fw, fh)), tile = new Uint8ClampedArray(T * T * 4);
  fillRect(tile, T, 0, 0, T, T, paper);
  const grain = p.paper ? relief({ width: T, height: T, data: tile }, texture('paper', T, T, { scale: 70 * unit(img), seed: 3 }), { amount: 22, angle: 135 }).data : tile;   // one small tile of paper, repeated over the border
  const fr = new Uint8ClampedArray(fw * fh * 4);
  for (let y = 0; y < fh; y++) {
    if ((y & 63) === 0) check(opts);
    const inRow = y >= side && y < side + h;
    for (let x = 0; x < fw; x++) {
      if (inRow && x >= side && x < side + w) { x = side + w - 1; continue; }
      const t = ((y % T) * T + (x % T)) * 4, i = (y * fw + x) * 4; fr[i] = grain[t]; fr[i + 1] = grain[t + 1]; fr[i + 2] = grain[t + 2]; fr[i + 3] = 255;
    }
  }
  paste(fr, fw, img, side, side);
  const o = new Uint8ClampedArray(W * H * 4);
  if (M > 0) {
    const sg = Math.max(1, M * 0.45), oy = M * 0.3;
    for (let y = 0; y < H; y++) {
      if ((y & 63) === 0) check(opts);
      const py = logistic((y + 0.5 - (M + oy)) / sg) - logistic((y + 0.5 - (M + oy + fh)) / sg);
      for (let x = 0; x < W; x++) { const px = logistic((x + 0.5 - M) / sg) - logistic((x + 0.5 - (M + fw)) / sg), i = (y * W + x) * 4; o[i + 3] = clamp(px * py, 0, 1) * shadow * 255 * 0.8; }
    }
  }
  for (let y = 0; y < fh; y++) o.set(fr.subarray(y * fw * 4, (y + 1) * fw * 4), ((y + M) * W + M) * 4);
  return { width: W, height: H, data: o };
}

function filmHorizontal(img, p, opts) {
  check(opts);
  const { width: w, height: h } = img, band = Math.max(3, Math.round(w * p.size / 100)), H = h + 2 * band, o = new Uint8ClampedArray(w * H * 4);
  const film = parseColor(p.film, [20, 17, 15]), hole = parseColor(p.holes, [239, 233, 214]);
  fillRect(o, w, 0, 0, w, H, film);
  paste(o, w, img, 0, band);
  const hl = band * 0.5, hh = band * 0.36, pitch = band * 0.85, rr = hh * 0.3, n = Math.max(1, Math.floor(w / pitch)), x0 = (w - n * pitch) / 2 + pitch / 2;
  for (let k = 0; k < n; k++) {
    const cx = x0 + k * pitch;
    for (const cy of [band / 2, H - band / 2]) {
      for (let y = Math.max(0, Math.floor(cy - hh / 2 - 1)); y <= Math.min(H - 1, Math.ceil(cy + hh / 2 + 1)); y++) for (let x = Math.max(0, Math.floor(cx - hl / 2 - 1)); x <= Math.min(w - 1, Math.ceil(cx + hl / 2 + 1)); x++) {
        const qx = Math.abs(x + 0.5 - cx) - (hl / 2 - rr), qy = Math.abs(y + 0.5 - cy) - (hh / 2 - rr), sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr, cov = clamp(0.5 - sd, 0, 1);
        if (cov <= 0) continue;
        const i = (y * w + x) * 4;
        if (p.clearHoles) o[i + 3] = o[i + 3] * (1 - cov);
        else { o[i] += (hole[0] - o[i]) * cov; o[i + 1] += (hole[1] - o[i + 1]) * cov; o[i + 2] += (hole[2] - o[i + 2]) * cov; }
      }
    }
  }
  return { width: w, height: H, data: o };
}
function filmStrip(img, p, opts) { check(opts); return p.direction === 'vertical' ? transpose(filmHorizontal(transpose(img), p, opts)) : filmHorizontal(img, p, opts); }

function deckled(img, p, opts) {
  const { width: w, height: h } = img, res = clone(img), d = res.data, M = Math.min(w, h), depth = p.depth / 100 * M;
  if (depth <= 0.05) return res;
  const n = makeNoise(p.seed), sc = Math.max(1.5, M * 0.06 * (1.1 - p.roughness / 100)), rim = p.fibers ? Math.max(1.5, depth * 0.35) : 0, band = Math.ceil(depth * 1.1 + rim + 2);
  const tear = (x, y) => depth * clamp(0.5 + 0.9 * n.fbm(x / sc + 3.1, y / sc + 8.7, 4) + 0.25 * (hash2(x, y, p.seed) - 0.5), 0, 1);
  const one = (x, y) => {
    const e = Math.min(x, y, w - 1 - x, h - 1 - y) + 0.5, t = tear(x, y), i = (y * w + x) * 4, cov = sm(t - 0.7, t + 0.7, e);
    if (rim > 0 && e < t + rim) { const k = 0.65 * (1 - clamp((e - t) / rim, 0, 1)) * cov; d[i] += (246 - d[i]) * k; d[i + 1] += (243 - d[i + 1]) * k; d[i + 2] += (234 - d[i + 2]) * k; }
    d[i + 3] *= cov;
  };
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) check(opts);
    if (y < band || y >= h - band) for (let x = 0; x < w; x++) one(x, y);
    else { for (let x = 0; x < Math.min(band, w); x++) one(x, y); for (let x = Math.max(band, w - band); x < w; x++) one(x, y); }
  }
  return res;
}

export const impl = { border, 'rounded-corners': roundedCorners, 'instant-frame': instantFrame, 'film-strip': filmStrip, 'deckled-edge': deckled };
