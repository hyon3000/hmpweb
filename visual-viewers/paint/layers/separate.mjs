// Separate a picture into layers: by colour (screen-print style), by tone, by object, or into tiles.
// Every function returns layers bottom to top; putting them on top of each other gives the picture back.
import { check, makeLayer, trimmedLayer, checkImg, fail, progress, parseColor, cropData } from './util.mjs?v=f3f2b050';
import { histogram, medianCut, kmeans, hex } from './quantize.mjs?v=cf527279';

const clampInt = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };

// ---------------- colours ----------------
export function separateColors(img, o = {}, opts = o) {
  checkImg(img);
  const { width: w, height: h, data: d } = img, n = w * h;
  const count = clampInt(o.count, 2, 64, 6), method = o.method === 'k-means' ? 'k-means' : 'median-cut', smooth = o.smoothEdges !== false, minArea = Math.max(0, o.minArea | 0);
  const H = histogram(d, w, h, {}, opts);
  if (!H.counts.length) throw fail('This picture has no visible colour to separate.', 'empty');
  let pal = medianCut(H, count, opts); if (method === 'k-means') pal = kmeans(H, pal, 14, opts);
  let K = pal.length;
  const c1 = new Uint8Array(n), c2 = new Uint8Array(n), tw = new Uint8Array(n);   // nearest colour, second colour, weight of the second (0..255)
  const classify = () => {
    K = pal.length;
    const P = new Float64Array(K * 3); for (let j = 0; j < K; j++) { P[j * 3] = pal[j][0]; P[j * 3 + 1] = pal[j][1]; P[j * 3 + 2] = pal[j][2]; }
    let lr = -1, lg = -1, lb = -1, a1 = 0, a2 = 0, at = 0; const nd = new Float64Array(5), ni = new Int32Array(5);
    for (let p = 0; p < n; p++) {
      if ((p & 0xffff) === 0) { check(opts); progress(opts, p / n * 0.5); }
      const i = p * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      if (r === lr && g === lg && b === lb) { c1[p] = a1; c2[p] = a2; tw[p] = at; continue; }
      lr = r; lg = g; lb = b;
      // the few palette colours nearest to this pixel
      const NN = K < 5 ? K : 5; let nc = 0;
      for (let j = 0; j < K; j++) {
        const dr = r - P[j * 3], dg = g - P[j * 3 + 1], db = b - P[j * 3 + 2], dd = dr * dr + dg * dg + db * db;
        if (nc < NN || dd < nd[nc - 1]) { let q = nc < NN ? nc++ : nc - 1; while (q > 0 && nd[q - 1] > dd) { nd[q] = nd[q - 1]; ni[q] = ni[q - 1]; q--; } nd[q] = dd; ni[q] = j; }
      }
      const bj = ni[0], bd = nd[0]; a1 = bj; a2 = bj; at = 0;
      if (smooth && bd > 0.5 && nc > 1) {                       // is the pixel a blend of two palette colours? (the pair whose line passes closest to it)
        let best = bd * 0.3, pa = -1, pb = -1, bt = 0;
        for (let u = 0; u < nc; u++) for (let v = u + 1; v < nc; v++) {
          const A = ni[u], B = ni[v], ax = P[A * 3], ay = P[A * 3 + 1], az = P[A * 3 + 2], ex = P[B * 3] - ax, ey = P[B * 3 + 1] - ay, ez = P[B * 3 + 2] - az, ee = ex * ex + ey * ey + ez * ez; if (ee < 1) continue;
          const t = ((r - ax) * ex + (g - ay) * ey + (b - az) * ez) / ee; if (t < 0.02 || t > 0.98) continue;
          const rx = r - ax - t * ex, ry = g - ay - t * ey, rz = b - az - t * ez, res = rx * rx + ry * ry + rz * rz;
          if (res < best) { best = res; pa = A; pb = B; bt = t; }
        }
        if (pa >= 0) { a1 = pa; a2 = pb; at = Math.round(bt * 255); if (at === 0) a2 = a1; }
      }
      c1[p] = a1; c2[p] = a2; tw[p] = at;
    }
  };
  classify();
  if (minArea > 0) {                                           // colours that cover too little are dropped and their pixels go to the next nearest colour
    for (let round = 0; round < 4 && pal.length > 1; round++) {
      const cnt = new Float64Array(pal.length); for (let p = 0; p < n; p++) cnt[c1[p]]++;
      const keep = pal.filter((_, j) => cnt[j] >= minArea); if (keep.length === pal.length || !keep.length) break;
      pal = keep; classify();
    }
  }
  const cnt = new Float64Array(K); for (let p = 0; p < n; p++) cnt[c1[p]]++;
  const order = Array.from({ length: K }, (_, j) => j).sort((a, b) => cnt[b] - cnt[a]);   // biggest colour is the bottom layer
  const rank = new Int32Array(K); order.forEach((j, r) => { rank[j] = r; });
  const alphaL = order.map(() => new Uint8ClampedArray(n));
  for (let p = 0; p < n; p++) {
    if ((p & 0xffff) === 0) check(opts);
    const a = d[p * 4 + 3] / 255; if (a === 0) continue;
    const A = c1[p], B = c2[p];
    if (A === B) { alphaL[rank[A]][p] = d[p * 4 + 3]; continue; }
    const t = tw[p] / 255;                                    // pixel = (1-t) * A + t * B
    const rA = rank[A], rB = rank[B], hi = rA > rB ? A : B, lo = rA > rB ? B : A, wHi = hi === B ? t : 1 - t;
    const beta = wHi * a, gamma = (a - beta) / (1 - beta);
    alphaL[rank[hi]][p] = Math.round(beta * 255); alphaL[rank[lo]][p] = Math.round(gamma * 255);
  }
  const layers = order.map((j, r) => {
    const data = new Uint8ClampedArray(n * 4), col = pal[j].map(v => Math.round(v)), al = alphaL[r];
    for (let p = 0; p < n; p++) { const i = p * 4; data[i] = col[0]; data[i + 1] = col[1]; data[i + 2] = col[2]; data[i + 3] = al[p]; }
    return trimmedLayer(`Color ${r + 1} (${hex(col)})`, data, w, h);
  });
  const palette = order.map(j => ({ color: hex(pal[j]), rgb: pal[j].map(v => Math.round(v)), count: cnt[j], fraction: cnt[j] / n }));
  progress(opts, 1);
  return { layers, palette };
}

// ---------------- tones ----------------
export function separateTones(img, o = {}, opts = o) {
  checkImg(img);
  const { width: w, height: h, data: d } = img, n = w * h, N = clampInt(o.bands, 2, 9, 3), base = o.base !== false;
  const names = N === 3 ? ['Shadows', 'Midtones', 'Highlights'] : Array.from({ length: N }, (_, i) => `Tone ${i + 1} of ${N}`);
  const out = names.map(() => new Uint8ClampedArray(n * 4)), baseData = base ? new Uint8ClampedArray(n * 4) : null, wt = new Float64Array(N);
  for (let p = 0; p < n; p++) {
    if ((p & 0xffff) === 0) { check(opts); progress(opts, p / n); }
    const i = p * 4, r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3] / 255, L = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    let keepProd = 1;
    for (let k = 0; k < N; k++) {
      let x = 1 - Math.abs(L - k / (N - 1)) * (N - 1); x = x < 0 ? 0 : x; wt[k] = x * x * (3 - 2 * x);
      const al = Math.round(wt[k] * a * 255), q = out[k]; q[i] = r; q[i + 1] = g; q[i + 2] = b; q[i + 3] = al;
      keepProd *= 1 - al / 255;
    }
    if (base) {
      const T = 1 - keepProd; let ab = 1 - T < 1e-6 ? a : (a - T) / (1 - T); if (ab < 0) ab = 0;
      baseData[i] = r; baseData[i + 1] = g; baseData[i + 2] = b; baseData[i + 3] = Math.round(ab * 255);
    }
  }
  const layers = out.map((data, k) => makeLayer(names[k], 0, 0, w, h, data));
  if (base) layers.unshift(makeLayer('Picture (base)', 0, 0, w, h, baseData));
  return layers;
}

// ---------------- objects ----------------
export function separateObjects(img, o = {}, opts = o) {
  checkImg(img);
  const { width: w, height: h, data: d } = img, n = w * h, thr = clampInt(o.alphaThreshold, 0, 254, 8), tol = Math.max(0, Number(o.tolerance) || 32), minArea = o.minArea === undefined ? 16 : Math.max(1, o.minArea | 0), maxObjects = clampInt(o.maxObjects, 1, 5000, 256);
  const notes = []; let hasTransparent = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] <= thr) { hasTransparent = true; break; }
  const bgMode = o.background === undefined ? 'auto' : o.background;
  let useColor = false, bg = [255, 255, 255];
  if (typeof bgMode === 'string' && bgMode !== 'auto') { useColor = true; bg = parseColor(bgMode, [255, 255, 255]); }
  else if (!hasTransparent) {                                // an opaque picture: the background is the commonest border colour
    useColor = true; const m = new Map();
    const add = p => { const i = p * 4, k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3), e = m.get(k); if (e) { e.n++; e.r += d[i]; e.g += d[i + 1]; e.b += d[i + 2]; } else m.set(k, { n: 1, r: d[i], g: d[i + 1], b: d[i + 2] }); };
    for (let x = 0; x < w; x++) { add(x); add((h - 1) * w + x); } for (let y = 1; y < h - 1; y++) { add(y * w); add(y * w + w - 1); }
    let best = null; for (const e of m.values()) if (!best || e.n > best.n) best = e;
    bg = [best.r / best.n, best.g / best.n, best.b / best.n];
  }
  // background = transparent pixels, plus (colour mode) pixels of the background colour that are connected to the picture's edge
  const isBg = new Uint8Array(n), tol2 = tol * tol;
  const near = p => { const i = p * 4, dr = d[i] - bg[0], dg = d[i + 1] - bg[1], db = d[i + 2] - bg[2]; return d[i + 3] <= thr || (useColor && dr * dr + dg * dg + db * db <= tol2); };
  if (!useColor) { for (let p = 0; p < n; p++) if (d[p * 4 + 3] <= thr) isBg[p] = 1; }
  else {
    const q = new Int32Array(n); let qh = 0, qt = 0;
    const seed = p => { if (!isBg[p] && near(p)) { isBg[p] = 1; q[qt++] = p; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); } for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (qh < qt) {
      if ((qh & 0xffff) === 0) check(opts);
      const p = q[qh++], x = p % w;
      if (x > 0) seed(p - 1); if (x < w - 1) seed(p + 1); if (p >= w) seed(p - w); if (p < n - w) seed(p + w);
    }
    for (let p = 0; p < n; p++) if (d[p * 4 + 3] <= thr) isBg[p] = 1;
  }
  // connected components of everything else (8 neighbours), union-find on row runs
  const lab = new Int32Array(n), parent = [0]; let next = 1;
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) { check(opts); progress(opts, y / h * 0.5); }
    for (let x = 0; x < w; x++) {
      const p = y * w + x; if (isBg[p]) continue;
      let m = 0;
      const tryN = q => { const l = lab[q]; if (!l) return; const r = find(l); if (!m) m = r; else if (r !== m) { if (r < m) { parent[m] = r; m = r; } else parent[r] = m; } };
      if (x > 0) tryN(p - 1);
      if (y > 0) { tryN(p - w); if (x > 0) tryN(p - w - 1); if (x < w - 1) tryN(p - w + 1); }
      if (!m) { m = next++; parent.push(m); }
      lab[p] = m;
    }
  }
  const root = new Int32Array(next); for (let i = 1; i < next; i++) root[i] = find(i);
  const bx0 = new Int32Array(next).fill(w), by0 = new Int32Array(next).fill(h), bx1 = new Int32Array(next).fill(-1), by1 = new Int32Array(next).fill(-1), area = new Float64Array(next);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = lab[y * w + x]; if (!l) continue; const r = root[l]; area[r]++;
    if (x < bx0[r]) bx0[r] = x; if (x > bx1[r]) bx1[r] = x; if (y < by0[r]) by0[r] = y; if (y > by1[r]) by1[r] = y;
  }
  let ids = []; for (let i = 1; i < next; i++) if (root[i] === i && area[i] >= minArea) ids.push(i);
  if (ids.length > maxObjects) { ids.sort((a, b) => area[b] - area[a]); notes.push(`There are more than ${maxObjects} separate parts in this picture, so only the ${maxObjects} biggest were made into layers.`); ids = ids.slice(0, maxObjects); }
  ids.sort((a, b) => by0[a] - by0[b] || bx0[a] - bx0[b]);          // reading order
  const layers = ids.map((id, k) => {
    check(opts);
    const x = bx0[id], y = by0[id], lw = bx1[id] - x + 1, lh = by1[id] - y + 1, data = new Uint8ClampedArray(lw * lh * 4);
    for (let yy = 0; yy < lh; yy++) for (let xx = 0; xx < lw; xx++) {
      const l = lab[(y + yy) * w + x + xx]; if (!l || root[l] !== id) continue;
      const s = ((y + yy) * w + x + xx) * 4, t = (yy * lw + xx) * 4; data[t] = d[s]; data[t + 1] = d[s + 1]; data[t + 2] = d[s + 2]; data[t + 3] = useColor ? 255 : d[s + 3];
    }
    return makeLayer(`Object ${k + 1}`, x, y, lw, lh, data);
  });
  if (!layers.length) notes.push('No separate parts were found: the whole picture looks like background.');
  layers.notes = notes; layers.background = useColor ? '#' + bg.map(v => Math.round(v).toString(16).padStart(2, '0')).join('') : null;
  progress(opts, 1);
  return layers;
}

// ---------------- tiles ----------------
export function separateTiles(img, o = {}, opts = o) {
  checkImg(img);
  const { width: w, height: h, data: d } = img, rows = clampInt(o.rows, 1, h, 2), cols = clampInt(o.cols, 1, w, 2), ov = Math.max(0, o.overlap | 0), layers = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    check(opts);
    const x0 = Math.max(0, Math.floor(c * w / cols) - ov), x1 = Math.min(w, Math.floor((c + 1) * w / cols) + ov), y0 = Math.max(0, Math.floor(r * h / rows) - ov), y1 = Math.min(h, Math.floor((r + 1) * h / rows) + ov);
    const rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    layers.push(makeLayer(`Tile ${r + 1}-${c + 1}`, x0, y0, rect.width, rect.height, cropData(d, w, rect)));
    progress(opts, (r * cols + c + 1) / (rows * cols));
  }
  return layers;
}
