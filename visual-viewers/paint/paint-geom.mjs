// Paint: picture geometry on plain RGBA images { width, height, data: Uint8ClampedArray } (not premultiplied).
// Rotate by any angle, scale, skew, free transform (affine) and perspective, with nearest, bilinear, bicubic or Lanczos
// resampling. Pure functions without DOM, so they run in pages, workers and Node tests alike.
//
// Conventions: pixel (i, j) covers [i, i+1) x [j, j+1); its centre is (i + 0.5, j + 0.5). A matrix is the canvas
// setTransform order [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. Positive angles turn clockwise on screen
// (y grows downward). Resampling is done on premultiplied colour, so transparent edges never get dark fringes.
// When the picture is made smaller, the kernel is widened by the reduction factor, so small results do not alias.

export const FILTERS = Object.freeze([
  { id: 'bicubic', name: 'Smooth (bicubic)' },
  { id: 'lanczos', name: 'Sharp and smooth (Lanczos)' },
  { id: 'bilinear', name: 'Fast (bilinear)' },
  { id: 'nearest', name: 'Pixel art (nearest neighbour)' },
]);

// The four bytes r, g, b, a as one Uint32 in this machine's byte order (for fast fills).
const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
export const packRGBA = c => LITTLE ? ((c[3] << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0 : ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
export const makeImage = (width, height, fill) => {
  const img = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  if (fill && fill[3]) new Uint32Array(img.data.buffer).fill(packRGBA(fill));
  return img;
};
export const cloneImage = img => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
const u32 = img => new Uint32Array(img.data.buffer, img.data.byteOffset, img.width * img.height);

// The rectangle x, y, w, h of img as a new image; parts outside img are transparent.
export function cropImage(img, x, y, w, h) {
  const out = makeImage(w, h), W = img.width, H = img.height;
  const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + w), y1 = Math.min(H, y + h);
  if (x1 <= x0 || y1 <= y0) return out;
  for (let j = y0; j < y1; j++) out.data.set(img.data.subarray((j * W + x0) * 4, (j * W + x1) * 4), ((j - y) * w + (x0 - x)) * 4);
  return out;
}

export function flipH(img) {
  const { width: W, height: H } = img, s = u32(img), out = makeImage(W, H), d = u32(out);
  for (let j = 0; j < H; j++) { const r = j * W; for (let i = 0; i < W; i++) d[r + W - 1 - i] = s[r + i]; }
  return out;
}
export function flipV(img) {
  const { width: W, height: H, data: s } = img, out = makeImage(W, H), row = W * 4;
  for (let j = 0; j < H; j++) out.data.set(s.subarray(j * row, (j + 1) * row), (H - 1 - j) * row);
  return out;
}
// Lossless quarter turns, clockwise: turns = 1 (90 degrees right), 2 (180) or 3 (90 degrees left).
export function rotate90(img, turns) {
  turns = ((turns % 4) + 4) % 4;
  if (!turns) return cloneImage(img);
  const { width: W, height: H } = img, s = u32(img);
  const OW = turns === 2 ? W : H, OH = turns === 2 ? H : W, out = makeImage(OW, OH), d = u32(out);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const v = s[j * W + i];
    if (turns === 1) d[i * OW + (H - 1 - j)] = v;
    else if (turns === 2) d[(H - 1 - j) * OW + (W - 1 - i)] = v;
    else d[(W - 1 - i) * OW + j] = v;
  }
  return out;
}

/* ---------- matrices ---------- */
export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);
// m1 first, then m2. (Not named `then`: a module exporting `then` cannot be loaded with `await import()`.)
export const andThen = (m1, m2) => [
  m2[0] * m1[0] + m2[2] * m1[1], m2[1] * m1[0] + m2[3] * m1[1],
  m2[0] * m1[2] + m2[2] * m1[3], m2[1] * m1[2] + m2[3] * m1[3],
  m2[0] * m1[4] + m2[2] * m1[5] + m2[4], m2[1] * m1[4] + m2[3] * m1[5] + m2[5]];
// chain(a, b, c): a first, then b, then c.
export const chain = (...ms) => ms.reduce((acc, m) => andThen(acc, m), IDENTITY);
export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const scaling = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
export function rotation(deg) {
  const turns = deg / 90;
  if (Number.isInteger(turns)) { const k = ((turns % 4) + 4) % 4, c = [1, 0, -1, 0][k], s = [0, 1, 0, -1][k]; return [c, s, -s, c, 0, 0]; } // exact quarter turns
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [c, s, -s, c, 0, 0];
}
// Skew: degX tilts vertical lines (x' = x + tan(degX) * y), degY tilts horizontal lines (y' = y + tan(degY) * x).
export const skewing = (degX, degY) => [1, Math.tan(degY * Math.PI / 180), Math.tan(degX * Math.PI / 180), 1, 0, 0];
export function invert(m) {
  const [a, b, c, d, e, f] = m, det = a * d - b * c;
  if (!det || !Number.isFinite(det)) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// Bounding box of the rectangle (0,0)-(w,h) after m.
export function bounds(w, h, m) {
  const pts = [apply(m, 0, 0), apply(m, w, 0), apply(m, w, h), apply(m, 0, h)];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
// Integer pixel box around continuous bounds; values within 1e-6 of an integer are not grown by a whole pixel.
export const pixelBox = b => {
  const x = Math.floor(b.x0 + 1e-6), y = Math.floor(b.y0 + 1e-6);
  return { x, y, w: Math.max(1, Math.ceil(b.x1 - 1e-6) - x), h: Math.max(1, Math.ceil(b.y1 - 1e-6) - y) };
};
// Angle (degrees), scale x/y and horizontal skew of a matrix's linear part (m = scale, then skew x, then rotate).
export function decompose(m) {
  const [a, b, c, d] = m, sx = Math.hypot(a, b), rot = Math.atan2(b, a), det = a * d - b * c;
  const sy = det / (sx || 1), shear = (a * c + b * d) / (det || 1);
  return { angle: rot * 180 / Math.PI, scaleX: sx, scaleY: sy, skewX: Math.atan(shear) * 180 / Math.PI };
}

/* ---------- kernels ---------- */
const LUT_N = 2048;
const KERNELS = {
  bilinear: { r: 1, f: x => 1 - x },
  // Keys cubic, a = -0.5 (Catmull-Rom): the usual "bicubic"
  bicubic: { r: 2, f: x => x < 1 ? (1.5 * x - 2.5) * x * x + 1 : ((-0.5 * x + 2.5) * x - 4) * x + 2 },
  lanczos: { r: 3, f: x => { if (x < 1e-7) return 1; const p = Math.PI * x; return 3 * Math.sin(p) * Math.sin(p / 3) / (p * p); } },
};
function kernel(id) {
  const k = KERNELS[id];
  if (!k || k.lut) return k;
  k.lut = new Float32Array(LUT_N + 1); // lut[i] = f(i * r / LUT_N); the last entry (x = r) stays 0
  for (let i = 0; i < LUT_N; i++) k.lut[i] = k.f(i * k.r / LUT_N);
  k.scale = LUT_N / k.r;
  return k;
}

/* ---------- the sampler ---------- */
// Fills rows y0..y1-1 of out by sampling src through map (output pixel centre -> source point).
// map(x, y, p) writes the source point into p[0], p[1] and the footprint (source pixels per output pixel along the
// source x and y axes) into p[2], p[3]. edge: 'background' (outside = background colour) or 'clamp' (repeat the border).
function sampleRows(src, out, y0, y1, map, filter, bg, edge) {
  const W = src.width, H = src.height, S = src.data, OW = out.width, D = out.data;
  const bgA = bg[3], bgR = bg[0] * bgA, bgG = bg[1] * bgA, bgB = bg[2] * bgA, clamp = edge === 'clamp';
  const p = [0, 0, 1, 1];
  const K = filter === 'nearest' ? null : kernel(filter) || kernel('bicubic');
  for (let y = y0; y < y1; y++) {
    let o = y * OW * 4;
    for (let x = 0; x < OW; x++, o += 4) {
      map(x + 0.5, y + 0.5, p);
      const px = p[0], py = p[1];
      if (!K) {
        let i = Math.floor(px + 1e-9), j = Math.floor(py + 1e-9);
        if (clamp) { i = i < 0 ? 0 : i >= W ? W - 1 : i; j = j < 0 ? 0 : j >= H ? H - 1 : j; }
        if (i >= 0 && i < W && j >= 0 && j < H) { const s = (j * W + i) * 4; D[o] = S[s]; D[o + 1] = S[s + 1]; D[o + 2] = S[s + 2]; D[o + 3] = S[s + 3]; }
        else { D[o] = bg[0]; D[o + 1] = bg[1]; D[o + 2] = bg[2]; D[o + 3] = bg[3]; }
        continue;
      }
      const fx = p[2] > 1 ? p[2] : 1, fy = p[3] > 1 ? p[3] : 1, rx = K.r * fx, ry = K.r * fy;
      if (!clamp && (px + rx <= 0 || px - rx >= W || py + ry <= 0 || py - ry >= H)) { D[o] = bg[0]; D[o + 1] = bg[1]; D[o + 2] = bg[2]; D[o + 3] = bg[3]; continue; }
      const i0 = Math.ceil(px - rx - 0.5), i1 = Math.floor(px + rx - 0.5), j0 = Math.ceil(py - ry - 0.5), j1 = Math.floor(py + ry - 0.5);
      const lut = K.lut, sx = K.scale / fx, sy = K.scale / fy;
      let sr = 0, sg = 0, sb = 0, sa = 0, sw = 0;
      for (let j = j0; j <= j1; j++) {
        const ky = Math.abs(j + 0.5 - py) * sy;
        if (ky >= LUT_N) continue;
        const wy = lut[ky | 0];
        if (wy === 0) continue;
        let jj = j, inY = j >= 0 && j < H;
        if (clamp && !inY) { jj = j < 0 ? 0 : H - 1; inY = true; }
        for (let i = i0; i <= i1; i++) {
          const kx = Math.abs(i + 0.5 - px) * sx;
          if (kx >= LUT_N) continue;
          const w = wy * lut[kx | 0];
          if (w === 0) continue;
          sw += w;
          let ii = i, inX = i >= 0 && i < W;
          if (clamp && !inX) { ii = i < 0 ? 0 : W - 1; inX = true; }
          if (inY && inX) {
            const s = (jj * W + ii) * 4, a = S[s + 3];
            if (a) { const wa = w * a; sr += wa * S[s]; sg += wa * S[s + 1]; sb += wa * S[s + 2]; sa += wa; }
          } else if (bgA) { sr += w * bgR; sg += w * bgG; sb += w * bgB; sa += w * bgA; }
        }
      }
      const alpha = sw > 0 ? sa / sw : 0;
      if (alpha < 0.5) { D[o] = D[o + 1] = D[o + 2] = D[o + 3] = 0; continue; }
      D[o] = sr / sa; D[o + 1] = sg / sa; D[o + 2] = sb / sa; D[o + 3] = alpha; // Uint8ClampedArray rounds and clamps
    }
  }
}

// Runs fn(y0, y1) over all rows; with opts.async a promise that yields to the page between bands (and reports progress).
function rows(height, fn, opts) {
  if (!opts.async) { fn(0, height); return null; }
  const band = Math.max(1, Math.floor(3e5 / Math.max(1, opts.width || 1)));
  return (async () => {
    for (let y = 0; y < height; y += band) {
      opts.signal?.throwIfAborted?.();
      fn(y, Math.min(height, y + band));
      opts.onProgress?.(Math.min(1, (y + band) / height));
      await new Promise(r => setTimeout(r, 0));
    }
  })();
}
const finish = (done, value) => done ? done.then(() => value) : value;

/* ---------- public transforms ---------- */
// Applies m (source -> destination) to img. The result covers rect (destination pixels {x, y, w, h}) or, by default, the
// transformed picture's bounding box. Returns { img, x, y } where x, y is the result's top-left in destination pixels.
// opts: filter, background [r,g,b,a] (default transparent), edge 'background' | 'clamp', async, onProgress, signal.
export function affine(img, m, opts = {}) {
  const inv = invert(m);
  const rect = opts.rect || pixelBox(bounds(img.width, img.height, m));
  const out = makeImage(rect.w, rect.h), result = { img: out, x: rect.x, y: rect.y };
  if (!inv) return opts.async ? Promise.resolve(result) : result;
  const [a, b, c, d, e, f] = inv, fx = Math.hypot(a, c), fy = Math.hypot(b, d), ox = rect.x, oy = rect.y;
  const map = (x, y, p) => { const X = x + ox, Y = y + oy; p[0] = a * X + c * Y + e; p[1] = b * X + d * Y + f; p[2] = fx; p[3] = fy; };
  const bg = opts.background || [0, 0, 0, 0], filter = opts.filter || 'bicubic', edge = opts.edge || 'background';
  return finish(rows(rect.h, (y0, y1) => sampleRows(img, out, y0, y1, map, filter, bg, edge), { ...opts, width: rect.w }), result);
}

// Size of a w x h picture turned by deg, in whole pixels.
export function rotatedSize(w, h, deg) {
  const b = bounds(w, h, rotation(deg));
  return pixelBox({ x0: 0, y0: 0, x1: b.x1 - b.x0, y1: b.y1 - b.y0 });
}
// Matrix that turns a w x h picture by deg about its centre into a frame of size out (default: the grown frame).
export function rotateMatrix(w, h, deg, out = rotatedSize(w, h, deg)) {
  return chain(translate(-w / 2, -h / 2), rotation(deg), translate(out.w / 2, out.h / 2));
}

// Rotates by any angle (degrees, clockwise). Multiples of 90 are lossless quarter turns.
// opts: filter, background, grow (canvas grows to fit, default true), async, onProgress.
export function rotate(img, deg, opts = {}) {
  const grow = opts.grow !== false, q = ((deg % 360) + 360) % 360;
  if (q % 90 === 0 && (grow || q === 0 || q === 180 || img.width === img.height)) {
    const out = rotate90(img, q / 90);
    return opts.async ? Promise.resolve(out) : out;
  }
  const size = grow ? rotatedSize(img.width, img.height, deg) : { w: img.width, h: img.height };
  const r = affine(img, rotateMatrix(img.width, img.height, deg, size), { ...opts, rect: { x: 0, y: 0, w: size.w, h: size.h } });
  return r.then ? r.then(x => x.img) : r.img;
}

// New size w x h (any factor). Borders repeat the edge pixels, so an opaque picture stays opaque.
export function resize(img, w, h, opts = {}) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  const r = affine(img, scaling(w / img.width, h / img.height), { ...opts, edge: 'clamp', rect: { x: 0, y: 0, w, h } });
  return r.then ? r.then(x => x.img) : r.img;
}

// Skew by degX horizontally and degY vertically (degrees, -89..89); the canvas grows to fit unless opts.grow === false.
export function skew(img, degX, degY, opts = {}) {
  const W = img.width, H = img.height;
  let m = chain(translate(-W / 2, -H / 2), skewing(degX, degY)), rect;
  if (opts.grow === false) { m = andThen(m, translate(W / 2, H / 2)); rect = { x: 0, y: 0, w: W, h: H }; }
  else { const b = bounds(W, H, m); m = andThen(m, translate(-b.x0, -b.y0)); rect = pixelBox({ x0: 0, y0: 0, x1: b.x1 - b.x0, y1: b.y1 - b.y0 }); }
  const r = affine(img, m, { ...opts, rect });
  return r.then ? r.then(x => x.img) : r.img;
}

/* ---------- perspective ---------- */
// Homography (3x3, row-major, h[8] = 1) that maps the 4 points src[k] to dst[k]; null if degenerate.
export function homography(src, dst) {
  const A = [], B = [];
  for (let k = 0; k < 4; k++) {
    const [x, y] = src[k], [u, v] = dst[k];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
  }
  for (let c = 0; c < 8; c++) { // Gauss-Jordan with partial pivoting
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; if (!f) continue; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; B[r] -= f * B[c]; }
  }
  return [...B.map((b, i) => b / A[i][i]), 1];
}
export const project = (h, x, y) => { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };
// true when the 4 points form a convex, non-degenerate quadrilateral (either winding)
export function convex(q) {
  let sign = 0;
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4], c = q[(k + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) return false;
    if (!sign) sign = Math.sign(z); else if (Math.sign(z) !== sign) return false;
  }
  return true;
}
// Maps the picture's corners (top-left, top-right, bottom-right, bottom-left) to quad (destination points).
// Returns { img, x, y } like affine(), or null when the quad is not usable (crossed or flat).
export function perspective(img, quad, opts = {}) {
  const W = img.width, H = img.height, inv = homography(quad, [[0, 0], [W, 0], [W, H], [0, H]]);
  if (!inv || !convex(quad)) return null;
  const xs = quad.map(q => q[0]), ys = quad.map(q => q[1]);
  const rect = opts.rect || pixelBox({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
  const out = makeImage(rect.w, rect.h), ox = rect.x, oy = rect.y, result = { img: out, x: rect.x, y: rect.y };
  const map = (x, y, p) => {
    const X = x + ox, Y = y + oy, s = project(inv, X, Y), sx = project(inv, X + 1, Y), sy = project(inv, X, Y + 1);
    p[0] = s[0]; p[1] = s[1];
    p[2] = Math.hypot(sx[0] - s[0], sy[0] - s[0]); p[3] = Math.hypot(sx[1] - s[1], sy[1] - s[1]);
  };
  return finish(rows(rect.h, (y0, y1) => sampleRows(img, out, y0, y1, map, opts.filter || 'bicubic', opts.background || [0, 0, 0, 0], 'background'), { ...opts, width: rect.w }), result);
}
