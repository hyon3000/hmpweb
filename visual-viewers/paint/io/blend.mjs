// Blend names (canvas globalCompositeOperation names) and the layer compositor used for the merged picture of a saved file.
// In a browser the compositor runs on OffscreenCanvas; a small pure-JS compositor (same formulas as the W3C compositing spec)
// is used when there is no canvas (node tests) and it is the reference the browser result is checked against.
export const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
export const isBlend = (b) => BLENDS.includes(b);
export const clamp8 = (v) => v < 0 ? 0 : v > 255 ? 255 : v;

// ---- separable blend functions on 0..1 ----
const sep = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => sep['hard-light'](s, b),
  darken: (b, s) => Math.min(b, s),
  lighten: (b, s) => Math.max(b, s),
  'color-dodge': (b, s) => b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)),
  'color-burn': (b, s) => b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s),
  'hard-light': (b, s) => s <= .5 ? b * 2 * s : sep.screen(b, 2 * s - 1),
  'soft-light': (b, s) => { if (s <= .5) return b - (1 - 2 * s) * b * (1 - b); const d = b <= .25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b); return b + (2 * s - 1) * (d - b); },
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
};
const lum = (r, g, b) => .3 * r + .59 * g + .11 * b;
const clipColor = (c) => { const l = lum(c[0], c[1], c[2]), n = Math.min(c[0], c[1], c[2]), x = Math.max(c[0], c[1], c[2]); if (n < 0) for (let i = 0; i < 3; i++) c[i] = l + (c[i] - l) * l / (l - n); if (x > 1) for (let i = 0; i < 3; i++) c[i] = l + (c[i] - l) * (1 - l) / (x - l); return c; };
const setLum = (c, l) => { const d = l - lum(c[0], c[1], c[2]); return clipColor([c[0] + d, c[1] + d, c[2] + d]); };
const sat = (c) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
const setSat = (c, s) => { const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]), o = [0, 0, 0]; const mn = c[idx[0]], md = c[idx[1]], mx = c[idx[2]]; if (mx > mn) { o[idx[1]] = (md - mn) * s / (mx - mn); o[idx[2]] = s; } return o; };
const nonsep = {
  hue: (cb, cs) => setLum(setSat(cs, sat(cb)), lum(...cb)),
  saturation: (cb, cs) => setLum(setSat(cb, sat(cs)), lum(...cb)),
  color: (cb, cs) => setLum(cs, lum(...cb)),
  luminosity: (cb, cs) => setLum(cb, lum(...cs)),
};
// The mask value at a document pixel (outside the mask rectangle the layer is hidden).
export function maskAt(mask, x, y) {
  if (!mask || mask.enabled === false) return 255;
  const mx = x - mask.x, my = y - mask.y;
  return mx < 0 || my < 0 || mx >= mask.width || my >= mask.height ? 0 : mask.data[my * mask.width + mx];
}
// Pure-JS composite. Returns RGBA (not premultiplied) Uint8ClampedArray width*height*4.
export function flattenJS(doc, opts = {}) {
  const { width: W, height: H } = doc, out = new Float32Array(W * H * 4);   // premultiplied float RGBA
  for (const L of doc.layers) {
    if (L.visible === false) continue;
    const op = isBlend(L.blend) ? L.blend : 'normal', opacity = L.opacity ?? 1;
    const x0 = Math.max(0, L.x), y0 = Math.max(0, L.y), x1 = Math.min(W, L.x + L.width), y1 = Math.min(H, L.y + L.height);
    const mk = L.mask && L.mask.enabled !== false ? L.mask : null;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const si = ((y - L.y) * L.width + (x - L.x)) * 4;
      let as = L.data[si + 3] / 255 * opacity; if (mk) as *= maskAt(mk, x, y) / 255;
      if (as <= 0) continue;
      const di = (y * W + x) * 4, ab = out[di + 3];
      const cs = [L.data[si] / 255, L.data[si + 1] / 255, L.data[si + 2] / 255];
      const cb = ab > 0 ? [out[di] / ab, out[di + 1] / ab, out[di + 2] / ab] : [0, 0, 0];
      let B;
      if (op === 'normal') B = cs; else if (nonsep[op]) B = nonsep[op](cb, cs); else B = [sep[op](cb[0], cs[0]), sep[op](cb[1], cs[1]), sep[op](cb[2], cs[2])];
      const ar = as + ab * (1 - as);
      for (let k = 0; k < 3; k++) out[di + k] = (1 - as) * ab * cb[k] + as * ((1 - ab) * cs[k] + ab * B[k]);
      out[di + 3] = ar;
    }
  }
  const res = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { const a = out[i * 4 + 3]; if (a > 0) { res[i * 4] = Math.round(out[i * 4] / a * 255); res[i * 4 + 1] = Math.round(out[i * 4 + 1] / a * 255); res[i * 4 + 2] = Math.round(out[i * 4 + 2] / a * 255); res[i * 4 + 3] = Math.round(a * 255); } }
  return res;
}
// Canvas composite (browser). Masks are folded into a copy of each layer's alpha first.
export function flattenCanvas(doc) {
  const { width: W, height: H } = doc, cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true });
  for (const L of doc.layers) {
    if (L.visible === false || !L.width || !L.height) continue;
    let px = L.data;
    const mk = L.mask && L.mask.enabled !== false ? L.mask : null;
    if (mk) { px = new Uint8ClampedArray(L.data); for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) { const i = (y * L.width + x) * 4 + 3; px[i] = Math.round(px[i] * maskAt(mk, x + L.x, y + L.y) / 255); } }
    const lc = new OffscreenCanvas(L.width, L.height), lx = lc.getContext('2d');
    lx.putImageData(new ImageData(px, L.width, L.height), 0, 0);
    cx.globalAlpha = L.opacity ?? 1; cx.globalCompositeOperation = isBlend(L.blend) ? (L.blend === 'normal' ? 'source-over' : L.blend) : 'source-over';
    cx.drawImage(lc, L.x, L.y);
  }
  return cx.getImageData(0, 0, W, H).data;
}
export function flatten(doc) { return typeof OffscreenCanvas !== 'undefined' && typeof ImageData !== 'undefined' ? flattenCanvas(doc) : flattenJS(doc); }
// A box-filtered thumbnail no larger than max px on its long side (RGBA).
export function thumbnail(data, w, h, max = 256) {
  const s = Math.min(1, max / Math.max(w, h)), tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s));
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const xa = Math.floor(x * w / tw), xb = Math.max(xa + 1, Math.floor((x + 1) * w / tw)), ya = Math.floor(y * h / th), yb = Math.max(ya + 1, Math.floor((y + 1) * h / th));
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let yy = ya; yy < yb; yy++) for (let xx = xa; xx < xb; xx++) { const i = (yy * w + xx) * 4, al = data[i + 3]; r += data[i] * al; g += data[i + 1] * al; b += data[i + 2] * al; a += al; n++; }
    const o = (y * tw + x) * 4; if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); out[o + 3] = Math.round(a / n); }
  }
  return { width: tw, height: th, data: out };
}
