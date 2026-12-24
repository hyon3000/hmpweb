// Paint: the red eye tool and the Red-eye removal effect (checklist item 91).
//
// The tool works like Photoshop's Red Eye tool: click the middle of a red pupil, or drag a box around the eye. The red goes
// out of the pupil and the pupil gets darker, while the white catchlight, the iris, the eyelids and the skin stay as they
// were. Options as in Photoshop: Pupil size (how far around the red spot the fix reaches) and Darken amount, both 50% at
// first, and a button that finds and fixes every red eye in the selection (or in the whole layer when nothing is selected).
// The effect is GIMP's Filters > Enhance > Red Eye Removal: the same automatic fix, with Threshold (higher: paler reds count
// too) and Darken amount. The automatic search keeps only round red spots of a pupil's size, so red clothes, lips and red
// letters stay as they are; with a selection it looks a little beyond it, so a pupil the selection cuts is seen whole, and
// the fix is mixed into the selection (soft edges). Each fix is one undo step; transparency is kept.
// Pure functions (for the tests): redness, findPupil, findPupilInBox, findRedEyes, searchLayer, pupilMask, fixPupil.
import { distanceToZero, check, clamp } from '../../fx/core.mjs?v=0';
import { intersect } from '../../paint-doc.mjs?v=0';
import { wrapHint } from './preview.mjs?v=0';

const MSG = {
  notLayer: 'This tool works on picture layers. Switch off quick mask or mask painting first.',
  none: 'No red eye found here. Click the middle of a red pupil, or drag a box around the eye.',
  box: 'No red eye found in the box. Drag the box around a red pupil, or click the middle of the pupil.',
  big: 'This red patch is too big for a pupil. Drag a box around the eye instead.',
  shape: 'This red patch does not look like a pupil. Click the middle of a red pupil, or drag a box around the eye.',
  outside: 'That eye is outside the selection. Click inside the selection, or deselect first (Ctrl+D).',
  all: 'No red eyes were found. Click a red pupil, or drag a box around the eye.',
  sel: 'No red eyes were found in the selection. Click a red pupil, or drag a box around the eye.',
  hint: 'Click a red pupil, or drag a box around the eye. Not right? Undo, change the settings and click again.',
  stopped: 'Stopped. The picture was not changed.',
};
const MIN_PEAK = 0.36; // a red-eye pupil is at least this red somewhere (skin scores 0.1-0.25, a brown iris 0.25-0.3)
const FLOOR = 0.3;     // a spot never takes in paler pixels than this, so never skin or a brown iris
const now = () => (globalThis.performance ? performance.now() : Date.now());
const pause = () => new Promise(r => setTimeout(r, 0));

/* ===================== how red ===================== */
// How much a colour looks like a red-eye pupil, 0..1: how far red stands above green and blue, as a share of red, with
// orange counting less ((R - max(G, B) - |G - B| / 2) / R), faded out in dark colours, whose hue is mostly noise.
// Skin scores 0.1-0.25, a brown iris 0.25-0.3, red lips 0.45-0.5, a red-eye pupil 0.6-0.85, white, grey and black 0.
export function redness(r, g, b) {
  const m = g > b ? g : b;
  if (r <= m) return 0;
  const q = (r - m - 0.5 * Math.abs(g - b)) / r;
  if (q <= 0) return 0;
  return r >= 80 ? q : r <= 30 ? 0 : q * (r - 30) / 50;
}
// the redness of the pixel at byte offset o, 0..255; see-through pixels count less
const qAt = (d, o) => { const a = d[o + 3]; return a ? Math.round(redness(d[o], d[o + 1], d[o + 2]) * a) : 0; };

/* ===================== red spots and their shapes ===================== */
// Connected red spots (8 neighbours) in q, the redness (0..255) of a w x h rectangle row by row, at level thr. Yields each
// spot's box (x, y, w, h in the rectangle), mask (0/1 per pixel of the box; null for spots bigger than maxArea, which are
// only cleared), area and peak. q is cleared as it goes.
function* spots(q, w, h, thr, maxArea) {
  const st = [];
  let list = new Int32Array(1024);
  thr = Math.max(1, thr); // (cleared pixels are 0, so a level of 0 would never end)
  for (let s = 0; s < q.length; s++) {
    if (q[s] < thr) continue;
    let n = 0, peak = q[s], x0 = w, y0 = h, x1 = -1, y1 = -1;
    q[s] = 0; st.push(s);
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p - x) / w;
      if (n < maxArea) { if (n === list.length) { const b = new Int32Array(n * 2); b.set(list); list = b; } list[n] = p; }
      n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          const k = yy * w + xx, v = q[k];
          if (v >= thr) { if (v > peak) peak = v; q[k] = 0; st.push(k); }
        }
      }
    }
    let mask = null;
    const bw = x1 - x0 + 1;
    if (n <= maxArea) { mask = new Uint8Array(bw * (y1 - y0 + 1)); for (let i = 0; i < n; i++) { const p = list[i], x = p % w; mask[((p - x) / w - y0) * bw + x - x0] = 1; } }
    yield { x: x0, y: y0, w: bw, h: y1 - y0 + 1, mask, area: n, peak };
  }
}
// does spot s (box in rectangle R) touch an edge of R? only edges inside the picture (W x H) when inner is true
const atEdge = (s, R, W, H, inner) => (s.x === 0 && (!inner || R.x > 0)) || (s.y === 0 && (!inner || R.y > 0)) || (s.x + s.w === R.w && (!inner || R.x + R.w < W)) || (s.y + s.h === R.h && (!inner || R.y + R.h < H));

// The pixels connected to (sx, sy) (8 neighbours) whose redness is at least thr (0..255), inside rectangle lim of img.
// Returns null when the spot reaches an edge of lim that is not the picture's edge (it is bigger than allowed), else
// { x, y, w, h, mask } (mask: 0/1 per pixel of the box, in img's coordinates).
function growSpot(img, sx, sy, thr, lim) {
  const W = img.width, H = img.height, d = img.data, lw = lim.w, lh = lim.h, seen = new Uint8Array(lw * lh), list = [];
  const start = (sy - lim.y) * lw + sx - lim.x, st = [start];
  seen[start] = 1;
  let x0 = lw, y0 = lh, x1 = -1, y1 = -1;
  while (st.length) {
    const p = st.pop(), x = p % lw, y = (p - x) / lw;
    if ((x === 0 && lim.x > 0) || (y === 0 && lim.y > 0) || (x === lw - 1 && lim.x + lw < W) || (y === lh - 1 && lim.y + lh < H)) return null;
    list.push(p);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= lh) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= lw) continue;
        const k = yy * lw + xx; if (seen[k]) continue;
        seen[k] = 1;
        if (qAt(d, ((lim.y + yy) * W + lim.x + xx) * 4) >= thr) st.push(k);
      }
    }
  }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(w * h);
  for (const p of list) { const x = p % lw; mask[((p - x) / lw - y0) * w + x - x0] = 1; }
  return { x: lim.x + x0, y: lim.y + y0, w, h, mask };
}

// Fills the holes of a spot (0/1 mask of its w x h box, changed in place): pixels the outside cannot reach through pixels
// outside the spot, such as the white catchlight in a pupil. Then measures what tells a round pupil from other red
// things: area (holes included), holes (their share of it), cx, cy (centre, in the box), r (radius of a circle of that
// area), aspect (long / short axis of the ellipse with the spot's moments), fill (share of the box), iou (overlap with
// that ellipse: 1 for a disc, about 0.83 for a square).
function measure(m, w, h) {
  const W = w + 2, H = h + 2, out = new Uint8Array(W * H), st = [0];
  out[0] = 1;
  const visit = k => { if (out[k]) return; const x = k % W, y = (k - x) / W; if (x && y && x <= w && y <= h && m[(y - 1) * w + x - 1]) return; out[k] = 1; st.push(k); };
  while (st.length) { const p = st.pop(), x = p % W; if (x > 0) visit(p - 1); if (x < W - 1) visit(p + 1); if (p >= W) visit(p - W); if (p < W * (H - 1)) visit(p + W); }
  let n = 0, holes = 0, sx = 0, sy = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    if (!m[k] && !out[(j + 1) * W + i + 1]) { m[k] = 1; holes++; }
    if (m[k]) { n++; sx += i; sy += j; }
  }
  const mx = sx / n, my = sy / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (m[j * w + i]) { const dx = i - mx, dy = j - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  sxx = sxx / n + 1 / 12; syy = syy / n + 1 / 12; sxy /= n;
  const mid = (sxx + syy) / 2, dev = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy), l1 = mid + dev, l2 = Math.max(1e-6, mid - dev);
  // overlap with the ellipse of the same moments (semi-axes 2 sqrt(l))
  const a = 2 * Math.sqrt(l1), b = 2 * Math.sqrt(l2), th = 0.5 * Math.atan2(2 * sxy, sxx - syy), c = Math.cos(th), s = Math.sin(th), e = Math.ceil(a) + 1;
  let inter = 0, uni = 0;
  for (let j = Math.min(0, Math.floor(my - e)); j <= Math.max(h - 1, Math.ceil(my + e)); j++) for (let i = Math.min(0, Math.floor(mx - e)); i <= Math.max(w - 1, Math.ceil(mx + e)); i++) {
    const dx = i - mx, dy = j - my, u = (dx * c + dy * s) / a, v = (dy * c - dx * s) / b, inE = u * u + v * v <= 1, inS = i >= 0 && j >= 0 && i < w && j < h && m[j * w + i] === 1;
    if (inE && inS) inter++;
    if (inE || inS) uni++;
  }
  return { area: n, holes: holes / n, cx: mx, cy: my, r: Math.sqrt(n / Math.PI), aspect: Math.sqrt(l1 / l2), fill: n / (w * h), iou: uni ? inter / uni : 0 };
}

// Round enough for a pupil (for the automatic search)? A pupil may be cut a little by an eyelid; a square, a bar, lips, a
// letter or a ring is not round enough.
function pupilShape(m) {
  if (m.aspect > 2) return false;
  if (m.area < 25) return m.fill >= 0.5;
  return m.fill >= 0.6 && m.fill <= 0.9 && m.iou >= 0.72;
}

// Share of red pixels (redness >= thr, 0..255) in the ring from 1.5 to 2.5 radii around a spot of img. Lips or a pattern on
// a red shirt stay red around their roundest part; a pupil is ringed by the iris and the white of the eye.
function ringRed(img, cx, cy, r, thr) {
  const W = img.width, d = img.data, r1 = 1.5 * r, r2 = 2.5 * r + 1;
  let n = 0, red = 0;
  for (let y = Math.max(0, Math.floor(cy - r2)); y <= Math.min(img.height - 1, Math.ceil(cy + r2)); y++) for (let x = Math.max(0, Math.floor(cx - r2)); x <= Math.min(W - 1, Math.ceil(cx + r2)); x++) {
    const dd = Math.hypot(x - cx, y - cy); if (dd < r1 || dd > r2) continue;
    n++; if (qAt(d, (y * W + x) * 4) >= thr) red++;
  }
  return n ? red / n : 0;
}
// a spot in img's coordinates: { x, y, w, h, data (0/1 per pixel of the box, holes filled), area, cx, cy, r, thr (0..1) }
const toSpot = (ox, oy, s, m, thr) => ({ x: ox + s.x, y: oy + s.y, w: s.w, h: s.h, data: s.mask, area: m.area, cx: ox + s.x + m.cx, cy: oy + s.y + m.cy, r: m.r, thr });

/* ===================== finding red eyes ===================== */
// The red pupil at or near (x, y) of img, for a click. o.radius: how far from the point to look for red (picture pixels;
// about 2% of the picture's long side); o.maxDiameter: the biggest pupil (30% of the short side). The spot is every pixel
// at least half as red as its reddest one, connected to it, with its holes (the catchlight) filled. Returns the spot, or
// { reason: 'none' | 'big' | 'shape' } when there is no red eye there.
export function findPupil(img, x, y, o = {}) {
  const W = img.width, H = img.height, d = img.data, ix = Math.floor(x), iy = Math.floor(y);
  if (!(ix >= 0 && iy >= 0 && ix < W && iy < H)) return { reason: 'none' };
  const rs = Math.max(2, Math.round(o.radius ?? clamp(0.02 * Math.max(W, H), 4, 40)));
  // the reddest pixel near the point (nearer ones count a little more) ...
  let best = 0, sx = -1, sy = -1;
  for (let j = Math.max(0, iy - rs); j <= Math.min(H - 1, iy + rs); j++) for (let i = Math.max(0, ix - rs); i <= Math.min(W - 1, ix + rs); i++) {
    const dd = Math.hypot(i - ix, j - iy); if (dd > rs) continue;
    const v = qAt(d, (j * W + i) * 4) / 255; if (v < MIN_PEAK) continue;
    const s = v * (1 - 0.4 * dd / rs);
    if (s > best) { best = s; sx = i; sy = j; }
  }
  if (sx < 0) return { reason: 'none' };
  // ... then up to the top of its spot
  for (let k = 0; k < 4 * rs; k++) {
    let bx = sx, by = sy, bv = qAt(d, (sy * W + sx) * 4);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = sx + dx, yy = sy + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const v = qAt(d, (yy * W + xx) * 4); if (v > bv) { bv = v; bx = xx; by = yy; }
    }
    if (bx === sx && by === sy) break;
    sx = bx; sy = by;
  }
  const thr = Math.max(Math.round(FLOOR * 255), Math.round(qAt(d, (sy * W + sx) * 4) / 2));
  const maxD = o.maxDiameter ?? Math.max(16, 0.3 * Math.min(W, H)), reach = Math.ceil(maxD);
  const g = growSpot(img, sx, sy, thr, intersect({ x: sx - reach, y: sy - reach, w: 2 * reach + 1, h: 2 * reach + 1 }, { x: 0, y: 0, w: W, h: H }));
  if (!g) return { reason: 'big' };
  const m = measure(g.mask, g.w, g.h);
  if (2 * m.r > maxD) return { reason: 'big' };
  // a pupil may be cut by an eyelid or the picture's edge, but it is no bar, lip, letter or ring
  if (m.holes > 0.4 || m.aspect > 2.5 || (m.area >= 25 && (m.fill < 0.5 || m.iou < 0.6))) return { reason: 'shape' };
  return toSpot(g.x, g.y, { x: 0, y: 0, w: g.w, h: g.h, mask: g.mask }, m, thr / 255);
}

// The red pupils in a box dragged around an eye (or both eyes), box in img's coordinates: its red spots (at least half as
// red as the reddest pixel in the box) that are round enough, biggest and roundest first; spots under a fifth of the
// biggest one are left out. Returns a list of spots (empty: no red eye in the box).
export function findPupilInBox(img, box) {
  const W = img.width, H = img.height, d = img.data, x0 = Math.floor(box.x), y0 = Math.floor(box.y);
  const R = intersect({ x: x0, y: y0, w: Math.ceil(box.x + box.w) - x0, h: Math.ceil(box.y + box.h) - y0 }, { x: 0, y: 0, w: W, h: H });
  if (!R || R.w < 2 || R.h < 2) return [];
  const q = new Uint8Array(R.w * R.h);
  let peak = 0;
  for (let j = 0; j < R.h; j++) for (let i = 0; i < R.w; i++) { const v = qAt(d, ((R.y + j) * W + R.x + i) * 4); q[j * R.w + i] = v; if (v > peak) peak = v; }
  if (peak < MIN_PEAK * 255) return [];
  const thr = Math.max(Math.round(FLOOR * 255), Math.round(peak / 2)), list = [];
  for (const s of spots(q, R.w, R.h, thr, R.w * R.h)) {
    if (s.area < 3) continue;
    const m = measure(s.mask, s.w, s.h);
    if (m.holes > 0.5 || m.aspect > (atEdge(s, R, W, H, false) ? 3.5 : 2.5) || m.fill < 0.3) continue; // a tight box may cut the pupil
    list.push({ ...toSpot(R.x, R.y, s, m, thr / 255), score: m.area * Math.min(1, m.iou + 0.2) });
  }
  const top = Math.max(0, ...list.map(s => s.area));
  return list.filter(s => s.area >= top / 5).sort((a, b) => b.score - a.score);
}

// Every red eye in img (or in rectangle o.rect of it), found by itself: round red spots of a pupil's size, ringed by colours
// that are not red. Spots are always judged whole, so half of the lips or a corner of a red shirt never passes for a
// pupil. sel: the selection, { x, y, w, h, data: Uint8Array 0..255 per pixel of that rectangle, or null for all of it }
// in img's coordinates, or null: then only spots that reach a selected pixel (128 or more) count; search a little beyond
// it (o.rect) so a pupil the selection cuts is seen whole. o: threshold (0..100, as GIMP's: higher takes paler reds too;
// 50 at first), maxDiameter (the biggest pupil; 10% of the long side of the rectangle at first), cut (every edge of the
// rectangle cuts the picture, as when img is the selection's box: spots touching one are not seen whole), signal,
// onProgress, yield (let the page breathe on big pictures). Resolves to a list of spots.
export async function findRedEyes(img, sel = null, o = {}) {
  const W = img.width, H = img.height, d = img.data, R = intersect(o.rect || { x: 0, y: 0, w: W, h: H }, { x: 0, y: 0, w: W, h: H });
  if (!R) return [];
  const t = clamp(Number(o.threshold ?? 50) || 0, 0, 100), thr = Math.round((0.62 - 0.0032 * t) * 255);
  const maxD = o.maxDiameter ?? Math.max(12, 0.1 * Math.max(R.w, R.h));
  const maxArea = Math.ceil(Math.PI * maxD * maxD / 4) + 8, q = new Uint8Array(R.w * R.h);
  let last = now();
  for (let j = 0; j < R.h; j++) {
    if ((j & 31) === 0) { check(o); o.onProgress?.(0.8 * j / R.h); if (o.yield && now() - last > 40) { await pause(); check(o); last = now(); } }
    const row = ((R.y + j) * W + R.x) * 4, mr = j * R.w;
    for (let i = 0; i < R.w; i++) q[mr + i] = qAt(d, row + i * 4);
  }
  const found = [];
  let n = 0;
  for (const s of spots(q, R.w, R.h, thr, maxArea)) {
    if ((++n & 255) === 0) check(o);
    // too small, too pale, or going on beyond the rectangle (so bigger than a pupil, or not seen whole)
    if (!s.mask || s.area < 5 || s.peak < thr + 13 || atEdge(s, R, W, H, !o.cut)) continue;
    const m = measure(s.mask, s.w, s.h);
    if (m.holes > 0.4 || 2 * m.r > maxD || !pupilShape(m)) continue;
    const spot = toSpot(R.x, R.y, s, m, thr / 255);
    if (sel && !inSelection(spot, sel)) continue;
    if (ringRed(img, spot.cx, spot.cy, m.r, Math.round(thr * 0.75)) > 0.3) continue;
    found.push(spot);
  }
  o.onProgress?.(1);
  return found;
}
// does a spot reach a pixel the selection takes (128 or more; without data: any pixel of the selection's rectangle)?
function inSelection(s, sel) {
  for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
    const x = s.x + i - sel.x, y = s.y + j - sel.y;
    if (s.data[j * s.w + i] && x >= 0 && y >= 0 && x < sel.w && y < sel.h && (!sel.data || sel.data[y * sel.w + x] >= 128)) return true;
  }
  return false;
}

// The automatic search over a layer (its own pixels and coordinates) for the red eyes that reach area S of it (the
// selection's box, or the part of the layer on the canvas), with the selection mask over S (or null). It looks a pupil's
// size beyond S, so a pupil cut by the selection or the canvas edge is judged whole; a small selection lets bigger pupils
// count (the eye may fill it, as in a close-up).
export async function searchLayer(layer, S, mask, o = {}) {
  const side = Math.max(layer.width, layer.height), small = mask && S.w * S.h < 0.25 * layer.width * layer.height;
  const maxD = Math.max(12, 0.1 * side, small ? 0.75 * Math.min(S.w, S.h) : 0), m = Math.ceil(maxD) + 2;
  const rect = intersect({ x: S.x - m, y: S.y - m, w: S.w + 2 * m, h: S.h + 2 * m }, { x: 0, y: 0, w: layer.width, h: layer.height });
  return rect ? findRedEyes({ width: layer.width, height: layer.height, data: layer.data }, { ...S, data: mask }, { ...o, rect, maxDiameter: maxD }) : [];
}

/* ===================== fixing ===================== */
// The soft mask of the fix for a spot: the spot grown or shrunk by Pupil size (50%: as found; 100%: half a radius more;
// 1%: half a radius less), with an edge that fades out over `feather` pixels. { x, y, width, height, data (0..255),
// lo, hi } in the spot's coordinates; lo..hi: the redness over which a pixel goes from untouched to fully fixed.
export function pupilMask(spot, { pupilSize = 50, feather = 1.5 } = {}) {
  const grow = (clamp(Number(pupilSize) || 0, 0, 100) / 100 - 0.5) * spot.r, F = Math.max(0.5, feather), pad = Math.ceil(Math.max(0, grow) + F + 1);
  const w = spot.w + 2 * pad, h = spot.h + 2 * pad, inside = new Uint8Array(w * h), outside = new Uint8Array(w * h).fill(1);
  for (let j = 0; j < spot.h; j++) for (let i = 0; i < spot.w; i++) if (spot.data[j * spot.w + i]) { const k = (j + pad) * w + i + pad; inside[k] = 1; outside[k] = 0; }
  const dOut = distanceToZero(outside, w, h), dIn = distanceToZero(inside, w, h), data = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) data[k] = Math.round(255 * clamp((grow + 0.5 + F - (dOut[k] - dIn[k])) / F, 0, 1));
  const thr = Number.isFinite(spot.thr) ? spot.thr : 0.4, lo = Math.max(0.24, 0.7 * thr);
  return { x: spot.x - pad, y: spot.y - pad, width: w, height: h, data, lo, hi: Math.max(lo + 0.06, thr) };
}

// The picture with the red taken out where the masks (one or a list, as pupilMask gives, in img's coordinates) cover it:
// red becomes the mean of green and blue (a neutral grey that keeps the pupil's detail), then everything is darkened by
// Darken amount (0..100%; 100%: nearly black). Each pixel is fixed as much as it is red, so the white catchlight and the
// iris stay as they are; transparency is kept. Returns a new picture.
export function fixPupil(img, masks, { darken = 50 } = {}) {
  const W = img.width, H = img.height, out = { width: W, height: H, data: new Uint8ClampedArray(img.data) }, s = out.data;
  const f = 1 - 0.85 * clamp(Number(darken) || 0, 0, 100) / 100;
  for (const m of [].concat(masks)) {
    const lo = m.lo ?? 0.27, span = Math.max(1e-6, (m.hi ?? 0.4) - lo);
    for (let y = Math.max(0, m.y); y < Math.min(H, m.y + m.height); y++) for (let x = Math.max(0, m.x); x < Math.min(W, m.x + m.width); x++) {
      const c = m.data[(y - m.y) * m.width + x - m.x], o = (y * W + x) * 4;
      if (!c || !s[o + 3]) continue;
      const r = s[o], g = s[o + 1], b = s[o + 2], q = redness(r, g, b);
      if (q <= lo) continue;
      const t = Math.min(1, (q - lo) / span), k = t * t * (3 - 2 * t) * c / 255;
      s[o] = r + k * ((g + b) / 2 * f - r); s[o + 1] = g + k * (g * f - g); s[o + 2] = b + k * (b * f - b);
    }
  }
  return out;
}

/* ===================== the tool ===================== */
const layerPixels = l => ({ width: l.width, height: l.height, data: l.data }); // read only
const fixedNote = n => n === 1 ? 'Red eye fixed.' : `Fixed ${n} red eyes.`;

// Fixes spots found in a layer (in its own coordinates) as one undo step, inside the selection; returns how many.
async function applyFix(paint, layer, found) {
  const pupilSize = Number(paint.settings.get('pupil', 50)), darken = Number(paint.settings.get('darken', 50));
  const all = { x: 0, y: 0, w: layer.width, h: layer.height }, parts = [];
  for (const spot of found) {
    const m = pupilMask(spot, { pupilSize }), r = intersect({ x: m.x, y: m.y, w: m.width, h: m.height }, all);
    if (!r) continue;
    const dr = { x: r.x + layer.x, y: r.y + layer.y, w: r.w, h: r.h };
    if (paint.selection && !reaches(paint.selectionIn(dr), m, r)) continue;
    parts.push({ m: { ...m, x: m.x - r.x, y: m.y - r.y }, dr });
  }
  if (!parts.length) { paint.toast(MSG.outside); return 0; }
  await paint.step('Red eye', () => {
    for (const { m, dr } of parts) {
      const before = paint.read(layer, dr);
      paint.write(layer, paint.limitToSelection(dr, before, fixPupil(before, m, { darken })), dr.x, dr.y);
    }
  });
  return parts.length;
}
// does the selection (sel, over rectangle r) reach a pixel of the fix mask m? (both in the layer's coordinates)
function reaches(sel, m, r) {
  for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) if (sel[j * r.w + i] && m.data[(j + r.y - m.y) * m.width + i + r.x - m.x]) return true;
  return false;
}

// A click (at) or a dragged box (box), in picture coordinates.
async function fixAt(paint, layer, { at, box }) {
  if (!layer || !paint.layers.includes(layer)) return;
  const img = layerPixels(layer);
  let found;
  if (box) {
    found = findPupilInBox(img, { x: box.x - layer.x, y: box.y - layer.y, w: box.w, h: box.h });
    if (!found.length) { paint.toast(MSG.box); return; }
  } else {
    // as far as about 10 screen pixels from the click, so a click a little beside a small pupil still finds it
    const side = Math.max(layer.width, layer.height), base = clamp(0.02 * side, 4, 40);
    const spot = findPupil(img, at.x - layer.x, at.y - layer.y, { radius: clamp(10 / (paint.view.zoom || 1), base, Math.max(base, 0.1 * side)) });
    if (!spot.data) { paint.toast(MSG[spot.reason] || MSG.none); return; }
    found = [spot];
  }
  const n = await applyFix(paint, layer, found);
  if (n) paint.toast(fixedNote(n));
}

// "Fix all red eyes in the selection": the automatic search over the selection, or over the whole layer.
async function fixAll(paint) {
  const t = paint.target();
  if (!t) return;
  if (t.kind !== 'layer') { paint.toast(MSG.notLayer); return; }
  const layer = t.target, sel = paint.selection, sb = sel ? paint.selectionBounds() : null;
  // the part of the layer on the canvas, and in the selection's box (layer coordinates)
  let S = intersect({ x: 0, y: 0, w: layer.width, h: layer.height }, { x: -layer.x, y: -layer.y, w: paint.doc.width, h: paint.doc.height });
  if (S && sel) S = sb ? intersect(S, { x: sb.x - layer.x, y: sb.y - layer.y, w: sb.w, h: sb.h }) : null;
  if (!S) { paint.toast(sel ? MSG.sel : MSG.all); return; }
  const mask = sel ? paint.selectionIn({ x: S.x + layer.x, y: S.y + layer.y, w: S.w, h: S.h }) : null;
  const find = (more = {}) => searchLayer(layer, S, mask, more);
  let found;
  try { found = S.w * S.h > 1.5e6 ? await paint.job('Looking for red eyes…', ({ signal, progress }) => find({ signal, onProgress: progress, yield: true })) : await find(); }
  catch (e) { if (e?.name === 'AbortError') { paint.toast(MSG.stopped); return; } throw e; }
  if (!found.length) { paint.toast(sel ? MSG.sel : MSG.all); return; }
  const n = await applyFix(paint, layer, found);
  if (n) paint.toast(fixedNote(n));
}

class RedEyeTool {
  constructor(paint) { this.paint = paint; this.start = null; this.end = null; this.layer = null; }
  down(p) {
    const paint = this.paint, t = paint.target();
    if (!t) return; // a locked or hidden layer: Paint has said why
    if (t.kind !== 'layer') { paint.toast(MSG.notLayer); return; }
    this.layer = t.target; this.start = { x: p.x, y: p.y }; this.end = null;
  }
  move(p) { if (!this.start) return; this.end = { x: p.x, y: p.y }; this.paint.view.redrawOverlay(); }
  up(p) {
    const s = this.start, layer = this.layer;
    if (!s) return undefined;
    this.cancelDrag();
    const z = this.paint.view.zoom || 1, w = Math.abs(p.x - s.x), h = Math.abs(p.y - s.y);
    return fixAt(this.paint, layer, w * z >= 6 || h * z >= 6 ? { box: { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w, h } } : { at: s });
  }
  cancelDrag() { this.start = null; this.end = null; this.layer = null; this.paint.view.redrawOverlay(); }
  deactivate() { if (this.start) this.cancelDrag(); }
  key(e) { if (e.key === 'Escape' && this.start) { this.cancelDrag(); return true; } return false; }
  // the box being dragged (dashed, like the magnifier's); a plain click shows nothing but the crosshair pointer
  overlay(ctx, v) {
    const s = this.start, e = this.end;
    if (!s || !e || (Math.abs(e.x - s.x) * v.zoom < 6 && Math.abs(e.y - s.y) * v.zoom < 6)) return;
    const x = v.sx(Math.min(s.x, e.x)), y = v.sy(Math.min(s.y, e.y)), w = Math.abs(e.x - s.x) * v.zoom * v.dpr, h = Math.abs(e.y - s.y) * v.zoom * v.dpr;
    ctx.save();
    ctx.lineWidth = v.dpr; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = '#1a73e8'; ctx.setLineDash([4 * v.dpr, 3 * v.dpr]); ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}

export default {
  id: 'retouch.red-eye',
  name: 'Red-eye removal',
  setup(paint) {
    paint.addStyle(new URL('./retouch.css?v=0', import.meta.url).href); // the hint's wrapping in the options bar's More panel
    paint.addTool({
      id: 'red-eye', name: 'Red eye', icon: '👁', cursor: 'crosshair', after: 'heal', group: 'healing', // the healing group: heal, patch, red eye (the patch tool registers after this one)
      create: () => new RedEyeTool(paint),
      options: ui => [
        ui.number({ label: 'Pupil size', key: 'pupil', default: 50, min: 1, max: 100, unit: '%' }),
        ui.number({ label: 'Darken amount', key: 'darken', default: 50, min: 1, max: 100, unit: '%' }),
        ui.button({ label: 'Fix all red eyes in the selection', title: 'Finds and fixes every red eye in the selection, or in the whole layer when nothing is selected. Red clothes and lips are left alone.', run: () => fixAll(paint) }),
        wrapHint(ui.hint(MSG.hint)),
      ],
    });
    paint.addFilter({
      id: 'retouch.red-eye-auto', name: 'Red-eye removal', group: 'Enhance',
      params: [
        { key: 'threshold', label: 'Threshold', type: 'int', min: 0, max: 100, default: 50 },
        { key: 'darken', label: 'Darken amount', type: 'int', min: 0, max: 100, default: 50, unit: '%' },
      ],
      async apply(img, p, { signal, onProgress, paint: api } = {}) {
        const o = { threshold: p.threshold, signal, onProgress, yield: img.width * img.height > 1e6 };
        const l = api?.layer, sb = api?.selection ? api.selectionBounds() : null, r = l && sb ? intersect({ x: l.x, y: l.y, w: l.width, h: l.height }, sb) : null;
        let found;
        if (r && r.w === img.width && r.h === img.height) {
          // img is the selection's box of the layer at full size: search the layer around it, so a pupil the selection
          // cuts is seen whole (Paint mixes the result into the selection afterwards)
          const S = { x: r.x - l.x, y: r.y - l.y, w: r.w, h: r.h };
          found = (await searchLayer(l, S, api.selectionIn(r), o)).map(s => ({ ...s, x: s.x - S.x, y: s.y - S.y, cx: s.cx - S.x, cy: s.cy - S.y }));
        } else found = await findRedEyes(img, null, { ...o, cut: !!r }); // the whole layer, or a smaller copy for the preview
        check(o);
        return found.length ? fixPupil(img, found.map(s => pupilMask(s)), { darken: p.darken }) : { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
      },
    });
  },
};
