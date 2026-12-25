// Strokes pack, Distort: diffuse glow, glass, ocean ripple.
import { blurRGBA, eachRow, hash2, makeNoise, warp } from './core.mjs?v=7a922d3f';
import { texture } from './textures.mjs?v=3396e62b';
import { smooth, blurPlane, lumaPlane } from './pack-strokes-util.mjs?v=7dbcba63';

// height maps for glass: planes with spread about 0.25
function glassHeights(kind, w, h, scale, seed, opts) {
  const H = new Float32Array(w * h), s = Math.max(0.1, scale / 100);
  if (kind === 'canvas') return texture('canvas', w, h, { scale, seed: 1 });
  if (kind === 'frosted') { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) H[y * w + x] = hash2(x, y, seed); return blurPlane(H, w, h, 2.0 * s, opts); }
  const b = (kind === 'blocks' ? 26 : 11) * s;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = (x % b) / b, fy = (y % b) / b;
    if (kind === 'blocks') H[y * w + x] = smooth(0, 0.28, Math.min(fx, 1 - fx, fy, 1 - fy));
    else { const u = fx * 2 - 1, v = fy * 2 - 1, r2 = u * u + v * v; H[y * w + x] = r2 < 1 ? Math.sqrt(1 - r2) : 0; }
  }
  return H;
}

export const impl = {
  'diffuse-glow'(img, p, opts) {
    const { width: w, height: h, data: d } = img, o = { width: w, height: h, data: new Uint8ClampedArray(d.length) }, od = o.data;
    const sigma = 2 + p.glow * 0.7, B = blurRGBA(img, sigma, sigma, opts), L = blurPlane(lumaPlane(d), w, h, 0.7, opts);
    const gr = p.graininess / 10, clearF = p.clear / 20 * 0.85, ga = p.glow / 20, cx = (w - 1) / 2, cy = (h - 1) / 2, rx = Math.max(1, w / 2), ry = Math.max(1, h / 2);
    eachRow(h, opts, y => {
      const dy = (y - cy) / ry;
      for (let x = 0, q = y * w, i = q * 4; x < w; x++, q++, i += 4) {
        const dx = (x - cx) / rx, r = Math.sqrt(dx * dx + dy * dy) / 1.2;
        const wgt = smooth(clearF * 0.7 - 0.35, clearF * 0.7 + 0.4, r) * ga;
        const grain = (hash2(x, y, p.seed) + hash2(x, y, p.seed + 7) - 1) * gr * 70 * (0.35 + 0.65 * smooth(60, 200, L[q]));
        for (let c = 0; c < 3; c++) {
          let v = d[i + c] + grain;
          const bl = B[i + c] * wgt * 0.9;                                      // screen the blurred picture over itself
          v = 255 - (255 - v) * (255 - bl) / 255;
          v += (255 - v) * wgt * 0.28;                                          // a white veil toward the edges
          od[i + c] = v;
        }
        od[i + 3] = d[i + 3];
      }
    });
    return o;
  },

  glass(img, p, opts) {
    const { width: w, height: h } = img, H = glassHeights(p.texture, w, h, p.scaling, p.seed, opts);
    const Hs = blurPlane(H, w, h, (p.smoothness - 1) * 0.4, opts);
    // the same displacement strength whatever the surface: gradient scaled by how rough the surface is
    let gs = 0, gc = 0;
    for (let y = 1; y < h - 1; y += Math.max(1, Math.floor(h / 40))) for (let x = 1; x < w - 1; x += Math.max(1, Math.floor(w / 40))) { gs += Math.abs(Hs[y * w + x + 1] - Hs[y * w + x - 1]) + Math.abs(Hs[(y + 1) * w + x] - Hs[(y - 1) * w + x]); gc++; }
    const grad = gc ? gs / gc / 2 : 0, k = grad > 1e-6 ? p.distortion * 0.35 / grad : 0;
    return warp(img, (x, y, o) => {
      const xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : w - 1, ym = y > 0 ? y - 1 : 0, yp = y < h - 1 ? y + 1 : h - 1;
      o[0] = x + (Hs[y * w + xp] - Hs[y * w + xm]) * k; o[1] = y + (Hs[yp * w + x] - Hs[ym * w + x]) * k;
    }, opts);
  },

  'ocean-ripple'(img, p, opts) {
    const n = makeNoise(p.seed), sc = Math.max(2, p.size * 3.4), A = p.magnitude * 1.2;
    return warp(img, (x, y, o) => {
      o[0] = x + A * n.fbm(x / sc, y / sc, 2); o[1] = y + A * n.fbm(x / sc + 31.7, y / sc + 12.3, 2);
    }, opts);
  },
};
