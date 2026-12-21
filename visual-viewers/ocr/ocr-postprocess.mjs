// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Pure post-processing for the PP-OCRv5 text recogniser (no DOM, no ONNX): DB box extraction, CTC decoding,
// line grouping and reading order. Runs in the OCR worker and in plain node (tests/postprocess.test.mjs).
// A "line" is {t:text, cx, cy, w, h, a:angleDegrees, c:confidence 0..1}; coordinates are in whatever pixel
// space the caller used (the engine normalises them to the page afterwards).

/** Image size handed to the detector: long side <= maxSide, both sides multiples of 32 (never upscales). */
export function detSize(w, h, maxSide = 1280) {
  const s = Math.min(1, maxSide / Math.max(w, h));
  const r32 = (v) => Math.max(32, Math.round((v * s) / 32) * 32);
  return { dw: r32(w), dh: r32(h) };
}

/** CTC greedy decode. logits: Float32Array [T*C] of probabilities (or scores); index 0 is the blank.
 * dict: array of characters for indices 1..C-1 (the engine appends the space). Returns {text, conf}. */
export function ctcDecode(data, T, C, dict, offset = 0) {
  let prev = -1, text = '', sum = 0, n = 0;
  for (let t = 0; t < T; t++) {
    const base = offset + t * C;
    let best = 0, bv = data[base];
    for (let c = 1; c < C; c++) { const v = data[base + c]; if (v > bv) { bv = v; best = c; } }
    if (best !== 0 && best !== prev) { text += dict[best - 1] ?? ''; sum += bv; n++; }
    prev = best;
  }
  return { text, conf: n ? sum / n : 0 };
}

/** Disjoint-set connected components (8-connected) over prob > thresh. Returns components with bbox, area, mean prob
 * and up to `maxPts` sampled pixel coordinates (for the angle fit). */
export function components(prob, w, h, thresh = 0.3, maxPts = 1500) {
  const lab = new Int32Array(w * h);
  const parent = [0];
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  let next = 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!(prob[i] > thresh)) continue;
      let l = 0;
      const nb = [x > 0 ? lab[i - 1] : 0, y > 0 ? lab[i - w] : 0, y > 0 && x > 0 ? lab[i - w - 1] : 0, y > 0 && x < w - 1 ? lab[i - w + 1] : 0];
      for (const v of nb) if (v) { const r = find(v); if (!l) l = r; else if (r !== l) { if (r < l) { parent[l] = r; l = r; } else parent[r] = l; } }
      if (!l) { l = next; parent[next++] = l; }
      lab[i] = l;
    }
  }
  const comps = new Map();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, v = lab[i];
      if (!v) continue;
      const r = find(v);
      let c = comps.get(r);
      if (!c) comps.set(r, c = { x0: x, y0: y, x1: x, y1: y, n: 0, s: 0, pts: [], seen: 0 });
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      c.n++; c.s += prob[i];
      // reservoir-ish thinning: keep roughly maxPts points without knowing the final count
      if (c.pts.length < maxPts * 2) c.pts.push(x, y); else if ((c.seen++ & 7) === 0) { const k = (c.seen * 2654435761 >>> 0) % (c.pts.length / 2); c.pts[k * 2] = x; c.pts[k * 2 + 1] = y; }
    }
  }
  return [...comps.values()];
}

/** Minimum-area rectangle with a small tilt: searches -12..12 degrees. Returns {cx, cy, w, h, a} (a in degrees, text direction). */
export function tiltRect(pts, bbox) {
  const n = pts.length / 2;
  const fit = (deg) => {
    const rad = deg * Math.PI / 180, co = Math.cos(rad), si = Math.sin(rad);
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (let i = 0; i < n; i++) { const x = pts[2 * i], y = pts[2 * i + 1], u = x * co + y * si, v = -x * si + y * co; if (u < a) a = u; if (u > b) b = u; if (v < c) c = v; if (v > d) d = v; }
    return { area: (b - a + 1) * (d - c + 1), a, b, c, d, co, si, deg };
  };
  let best = fit(0);
  if (n > 8 && bbox.x1 - bbox.x0 > 2.5 * (bbox.y1 - bbox.y0)) {
    for (let deg = -12; deg <= 12; deg += 1) { const f = fit(deg); if (f.area < best.area * 0.995) best = f; }
    const base = best.deg;
    for (let deg = base - 0.75; deg <= base + 0.75; deg += 0.25) { const f = fit(deg); if (f.area < best.area) best = f; }
  }
  const u = (best.a + best.b) / 2, v = (best.c + best.d) / 2;
  return { cx: u * best.co - v * best.si, cy: u * best.si + v * best.co, w: best.b - best.a + 1, h: best.d - best.c + 1, a: best.deg };
}

/** DB post-processing. prob is the detector's probability map (w x h). Boxes are returned in map pixels, already unclipped.
 * (Paddle: distance = area * unclipRatio / perimeter.) */
export function dbBoxes(prob, w, h, { thresh = 0.3, boxThresh = 0.6, unclip = 1.5, minSize = 3, maxBoxes = 1500 } = {}) {
  const out = [];
  for (const c of components(prob, w, h, thresh)) {
    if (c.n < 6) continue;
    const mean = c.s / c.n;
    if (mean < boxThresh) continue;
    const r = tiltRect(c.pts, c);
    if (Math.min(r.w, r.h) < minSize) continue;
    const d = (r.w * r.h * unclip) / (2 * (r.w + r.h));
    out.push({ cx: r.cx, cy: r.cy, w: r.w + 2 * d, h: r.h + 2 * d, a: r.a, s: mean });
    if (out.length >= maxBoxes) break;
  }
  return out;
}

const aabb = (b) => { const r = (b.a || 0) * Math.PI / 180, ca = Math.abs(Math.cos(r)), sa = Math.abs(Math.sin(r)); const hw = (b.w * ca + b.h * sa) / 2, hh = (b.w * sa + b.h * ca) / 2; return { x0: b.cx - hw, x1: b.cx + hw, y0: b.cy - hh, y1: b.cy + hh }; };

/** Reading order by recursive XY-cut: columns first (wide vertical gaps), then top to bottom, then left to right within
 * a row. Returns the same objects, ordered, each with `nl` = true when it starts a new text line (false when it
 * continues the previous box on the same row, e.g. table cells). */
export function readingOrder(items, pageW, pageH) {
  const boxes = items.map((it) => ({ it, r: aabb(it) }));
  const res = [];
  const gapX = Math.max(pageW * 0.025, 12);
  const cut = (set, depth) => {
    if (set.length <= 1 || depth > 8) { rows(set); return; }
    // vertical cut = columns: look for an x gap that no box crosses, with both sides holding several boxes
    const xs = [...set].sort((a, b) => a.r.x0 - b.r.x0);
    let reach = xs[0].r.x1, split = -1, widest = 0;
    for (let i = 1; i < xs.length; i++) {
      const gap = xs[i].r.x0 - reach;
      if (gap > gapX && gap > widest && i >= 2 && xs.length - i >= 2 && colLike(xs.slice(0, i)) && colLike(xs.slice(i)) && wide(xs.slice(0, i)) && wide(xs.slice(i))) { split = i; widest = gap; }
      reach = Math.max(reach, xs[i].r.x1);
    }
    if (split > 0) { cut(xs.slice(0, split), depth + 1); cut(xs.slice(split), depth + 1); return; }
    // horizontal cut: a y band that no box crosses separates a title / table row from what follows
    const ys = [...set].sort((a, b) => a.r.y0 - b.r.y0);
    let bottom = ys[0].r.y1;
    for (let i = 1; i < ys.length; i++) {
      if (ys[i].r.y0 > bottom) { cut(ys.slice(0, i), depth + 1); cut(ys.slice(i), depth + 1); return; }
      bottom = Math.max(bottom, ys[i].r.y1);
    }
    rows(set);
  };
  // a "column" must stack at least two boxes vertically, otherwise table cells on one row would be read down first
  const colLike = (s) => { const ys = [...s].sort((a, b) => a.r.y0 - b.r.y0); for (let i = 1; i < ys.length; i++) if (ys[i].r.y0 > ys[i - 1].r.y1 - 0.2 * (ys[i - 1].r.y1 - ys[i - 1].r.y0)) return true; return false; };
  const wide = (s) => s.some((b) => b.r.x1 - b.r.x0 >= pageW * 0.2);
  const rows = (set) => {
    const ys = [...set].sort((a, b) => (a.r.y0 + a.r.y1) - (b.r.y0 + b.r.y1));
    let row = [], rowC = 0, rowH = 0;
    const flush = () => { row.sort((a, b) => a.r.x0 - b.r.x0).forEach((b, i) => { b.it.nl = i === 0; res.push(b.it); }); row = []; };
    for (const b of ys) {
      const c = (b.r.y0 + b.r.y1) / 2, hh = b.r.y1 - b.r.y0;
      if (row.length && Math.abs(c - rowC) > 0.5 * Math.min(rowH, hh)) flush();
      if (!row.length) { rowC = c; rowH = hh; } else { rowC = (rowC * row.length + c) / (row.length + 1); rowH = Math.min(rowH, hh); }
      row.push(b);
    }
    flush();
  };
  cut(boxes, 0);
  return res;
}

/** Plain text of an ordered result: spaces inside a row, newline between rows. */
export function linesToText(lines) {
  let s = '';
  lines.forEach((l, i) => { s += (i ? (l.nl === false ? ' ' : '\n') : '') + l.t; });
  return s;
}

/** Compact, resolution independent storage: fractions of the page (x/w, y/h) as integers 0..10000. */
export function packPage(lines, pw, ph) {
  return lines.map((l) => [l.t, Math.round(l.cx / pw * 1e4), Math.round(l.cy / ph * 1e4), Math.round(l.w / pw * 1e4), Math.round(l.h / ph * 1e4), Math.round((l.a || 0) * 100), Math.round(l.c * 100), l.nl === false ? 0 : 1]);
}
export function unpackPage(rows, pw, ph) {
  return rows.map((r) => ({ t: r[0], cx: r[1] / 1e4 * pw, cy: r[2] / 1e4 * ph, w: r[3] / 1e4 * pw, h: r[4] / 1e4 * ph, a: r[5] / 100, c: r[6] / 100, nl: r[7] !== 0 }));
}
