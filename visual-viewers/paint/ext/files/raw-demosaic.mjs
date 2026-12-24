// Camera raw: demosaicing of colour filter array (CFA) data, one output row at a time (so a 50-megapixel photo never needs
// a full-size floating point colour copy).
//   - Bayer patterns (any 2 x 2 arrangement with one colour twice on a diagonal): Malvar, He and Cutler, "High-quality
//     linear interpolation for demosaicing of Bayer-patterned color images" (ICASSP 2004), the 5 x 5 gradient-corrected
//     filters of the paper
//   - any other pattern (X-Trans 6 x 6, four-colour 2 x 2, ...): the most frequent colour is interpolated from its
//     neighbours first, then each other colour as a colour difference to it over a 5 x 5 window (smooth, never blocky)
//   - superpixels: one output pixel per pattern block (2 x 2, or 3 x 3 blocks of X-Trans), for previews and small copies
// Input: rowOf(y), the linear values (0..1) of row y (0 .. h - 1) of a w x h area, read in order (the raw is decoded in
// bands, never as a whole), the pattern { rows, cols, map } (map[r * cols + c] is the colour plane at pattern position
// r, c) and the pattern phase of the area's top-left pixel. White balance multipliers are applied on the fly and the values
// clipped at 1 (the camera white), so clipped highlights stay neutral.
// No DOM; works in pages, workers and Node.

// Is this pattern a Bayer pattern? Returns { g, a, b } (the doubled plane and the two others) or null.
export function bayerOf(pat) {
  if (pat.rows !== 2 || pat.cols !== 2) return null;
  const [p00, p01, p10, p11] = pat.map;
  if (p00 === p11 && p01 !== p10 && p01 !== p00 && p10 !== p00) return { g: p00, a: p01, b: p10 };
  if (p01 === p10 && p00 !== p11 && p00 !== p01 && p11 !== p01) return { g: p01, a: p00, b: p11 };
  return null;
}

// Rows of one area. demosaic(y, out) fills out[plane] (Float32Arrays of length w) with row y; rows are asked in order.
export class CfaRows {
  constructor({ rowOf, w, h, pat, phaseX = 0, phaseY = 0, planes, mul }) {
    Object.assign(this, { rowOf, w, h, pat, px: phaseX, py: phaseY, planes, mul: Float32Array.from(mul) });
    this.bayer = bayerOf(pat);
    this.R = this.bayer ? 2 : 3; // rows of context each side
    this.ring = new Map();       // y -> padded white-balanced row (Float32Array(w + 6))
    this.lring = new Map();      // y -> padded guide-colour row (general patterns)
    if (!this.bayer) this.prepareGeneral();
  }
  plane(x, y) { const p = this.pat; return p.map[((y + this.py) % p.rows) * p.cols + (x + this.px) % p.cols]; }
  // a coordinate outside the area, moved back inside by whole pattern periods (keeps the colour at that position)
  wrap(v, n, period) { if (v < 0) return v + period * Math.ceil(-v / period); if (v >= n) return v - period * Math.ceil((v - n + 1) / period); return v; }
  // white-balanced, clipped row y with 3 pixels of padding each side
  wb(y) {
    let r = this.ring.get(y);
    if (r) return r;
    const { w, h, pat, mul } = this, yy = this.wrap(y, h, pat.rows), src = this.rowOf(yy);
    r = new Float32Array(w + 6);
    for (let x = -3; x < w + 3; x++) {
      const xx = x < 0 || x >= w ? this.wrap(x, w, pat.cols) : x, v = src[xx] * mul[this.plane(xx, yy)];
      r[x + 3] = v < 1 ? (v > 0 ? v : 0) : 1;
    }
    this.ring.set(y, r);
    return r;
  }
  drop(y) { for (const k of this.ring.keys()) if (k < y - this.R - 1) this.ring.delete(k); for (const k of this.lring.keys()) if (k < y - 3) this.lring.delete(k); }
  row(y, out) {
    this.drop(y);
    if (this.bayer) this.mhc(y, out); else this.general(y, out);
  }
  // Malvar-He-Cutler
  mhc(y, out) {
    const { w } = this, { g, a, b } = this.bayer;
    const m2 = this.wb(y - 2), m1 = this.wb(y - 1), c0 = this.wb(y), p1 = this.wb(y + 1), p2 = this.wb(y + 2);
    const G = out[g], A = out[a], B = out[b];
    const rowA = (this.plane(0, y) === a || this.plane(1, y) === a); // does row y hold the A colour?
    for (let x = 0; x < w; x++) {
      const i = x + 3, pl = this.plane(x, y), c = c0[i];
      if (pl === g) {
        // green site: the colour of this row horizontally, the other vertically
        const hor = (5 * c + 4 * (c0[i - 1] + c0[i + 1]) - (c0[i - 2] + c0[i + 2]) - (m1[i - 1] + m1[i + 1] + p1[i - 1] + p1[i + 1]) + 0.5 * (m2[i] + p2[i])) * 0.125;
        const ver = (5 * c + 4 * (m1[i] + p1[i]) - (m2[i] + p2[i]) - (m1[i - 1] + m1[i + 1] + p1[i - 1] + p1[i + 1]) + 0.5 * (c0[i - 2] + c0[i + 2])) * 0.125;
        G[x] = c;
        if (rowA) { A[x] = hor; B[x] = ver; } else { B[x] = hor; A[x] = ver; }
      } else {
        const gg = (4 * c + 2 * (c0[i - 1] + c0[i + 1] + m1[i] + p1[i]) - (c0[i - 2] + c0[i + 2] + m2[i] + p2[i])) * 0.125;
        const other = (6 * c + 2 * (m1[i - 1] + m1[i + 1] + p1[i - 1] + p1[i + 1]) - 1.5 * (c0[i - 2] + c0[i + 2] + m2[i] + p2[i])) * 0.125;
        G[x] = gg;
        if (pl === a) { A[x] = c; B[x] = other; } else { B[x] = c; A[x] = other; }
      }
    }
  }
  // general patterns: guide colour first, the others as differences to it
  prepareGeneral() {
    const { pat, planes } = this, count = new Array(planes).fill(0);
    for (const p of pat.map) count[p]++;
    this.L = count.indexOf(Math.max(...count));
    // taps per pattern position: for the guide colour (3 x 3 neighbours) and for each colour (5 x 5)
    this.ltaps = []; this.ctaps = [];
    for (let r = 0; r < pat.rows; r++) for (let c = 0; c < pat.cols; c++) {
      const at = (dx, dy) => pat.map[(((r + dy) % pat.rows) + pat.rows) % pat.rows * pat.cols + ((((c + dx) % pat.cols) + pat.cols) % pat.cols)];
      const lt = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && at(dx, dy) === this.L) lt.push(dx, dy, dx && dy ? 1 : 2);
      if (!lt.length) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if ((dx || dy) && at(dx, dy) === this.L) lt.push(dx, dy, 1 / (dx * dx + dy * dy));
      this.ltaps.push(lt);
      const ct = [];
      for (let p = 0; p < planes; p++) {
        const t = [];
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (at(dx, dy) === p) t.push(dx, dy, 1 / (1 + dx * dx + dy * dy));
        ct.push(t);
      }
      this.ctaps.push(ct);
    }
  }
  pos(x, y) { const p = this.pat; return ((y + this.py) % p.rows) * p.cols + (x + this.px) % p.cols; }
  guide(y) { // the guide colour of row y, padded by 3
    let r = this.lring.get(y);
    if (r) return r;
    const { w, h, pat } = this, yy = this.wrap(y, h, pat.rows), s = [this.wb(yy - 1), this.wb(yy), this.wb(yy + 1)];
    r = new Float32Array(w + 6);
    for (let x = -3; x < w + 3; x++) {
      const xx = x < 0 || x >= w ? this.wrap(x, w, pat.cols) : x, k = this.pos(xx, yy);
      if (pat.map[k] === this.L) { r[x + 3] = s[1][xx + 3]; continue; }
      const t = this.ltaps[k]; let sum = 0, ws = 0;
      for (let j = 0; j < t.length; j += 3) { const dy = t[j + 1], row = dy === 0 ? s[1] : dy < 0 ? (dy === -1 ? s[0] : this.wb(yy + dy)) : (dy === 1 ? s[2] : this.wb(yy + dy)); sum += row[xx + 3 + t[j]] * t[j + 2]; ws += t[j + 2]; }
      r[x + 3] = ws ? sum / ws : s[1][xx + 3];
    }
    this.lring.set(y, r);
    return r;
  }
  general(y, out) {
    const { w, planes, L } = this, c = this.wb(y), lr = [], cr = [];
    for (let dy = -2; dy <= 2; dy++) { lr.push(this.guide(y + dy)); cr.push(this.wb(y + dy)); }
    const Lrow = lr[2];
    for (let x = 0; x < w; x++) {
      const i = x + 3, k = this.pos(x, y), here = this.pat.map[k], lv = Lrow[i];
      out[L][x] = lv;
      for (let p = 0; p < planes; p++) {
        if (p === L) continue;
        if (p === here) { out[p][x] = c[i]; continue; }
        const t = this.ctaps[k][p]; let sum = 0, ws = 0;
        for (let j = 0; j < t.length; j += 3) { const dx = t[j], dy = t[j + 1] + 2, wt = t[j + 2]; sum += (cr[dy][i + dx] - lr[dy][i + dx]) * wt; ws += wt; }
        const v = lv + (ws ? sum / ws : 0);
        out[p][x] = v < 0 ? 0 : v;
      }
    }
  }
}

// Superpixel size of a pattern: the side of the aligned blocks that each hold every colour, or 0.
export function blockOf(pat, planes) {
  for (const b of [2, 3]) {
    if (pat.rows % b || pat.cols % b) continue;
    let ok = true;
    for (let by = 0; by < pat.rows && ok; by += b) for (let bx = 0; bx < pat.cols && ok; bx += b) {
      const seen = new Set();
      for (let y = 0; y < b; y++) for (let x = 0; x < b; x++) seen.add(pat.map[(by + y) * pat.cols + bx + x]);
      if (seen.size !== planes) ok = false;
    }
    if (ok) return b;
  }
  return 0;
}
// One row of superpixels: block row `by` (blocks of side b starting at area pixel x0, y0 aligned to the pattern),
// out[plane][bx] = mean of that colour in the block (white-balanced, clipped at 1).
export function superRow({ rowOf, pat, phaseX, phaseY, planes, mul }, b, x0, y0, by, nb, out, cnt) {
  const y1 = y0 + by * b;
  for (let p = 0; p < planes; p++) out[p].fill(0, 0, nb);
  cnt.fill(0);
  for (let y = y1; y < y1 + b; y++) {
    const src = rowOf(y), pr = ((y + phaseY) % pat.rows) * pat.cols;
    for (let bx = 0; bx < nb; bx++) {
      const x1 = x0 + bx * b;
      for (let x = x1; x < x1 + b; x++) {
        const p = pat.map[pr + (x + phaseX) % pat.cols], v = src[x] * mul[p];
        out[p][bx] += v < 1 ? (v > 0 ? v : 0) : 1;
      }
    }
  }
  // pixels of each colour in a block, for each block position within the pattern
  const across = pat.cols / b, first = ((x0 + phaseX) % pat.cols) / b, inv = [];
  for (let k = 0; k < across; k++) {
    cnt.fill(0);
    for (let y = 0; y < b; y++) for (let x = 0; x < b; x++) cnt[pat.map[((y1 + y + phaseY) % pat.rows) * pat.cols + k * b + x]]++;
    inv.push(Array.from(cnt, c => 1 / (c || 1)));
  }
  for (let bx = 0; bx < nb; bx++) { const k = inv[(first + bx) % across]; for (let p = 0; p < planes; p++) out[p][bx] *= k[p]; }
}
