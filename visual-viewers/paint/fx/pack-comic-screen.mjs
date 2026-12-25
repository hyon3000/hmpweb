// The one halftone screen of the comic pack (colour halftone, halftone pattern, comic book and manga screentone use it).
// A screen is a rotated grid of cells. For a tone (ink share 0..1) a dot (or line, or ring) is drawn in each cell with exactly the
// area the tone asks for, antialiased. Tone is read at the cell centre from a reduced copy of the picture (a field).
import { clamp, eachRow } from './core.mjs?v=7a922d3f';

// ---- field: area-averaged reduced copy with nch float channels (straight colour, alpha-weighted) ----
export function reduceField(img, f, opts) {
  const { width: w, height: h, data: d } = img, fw = Math.ceil(w / f), fh = Math.ceil(h / f), F = new Float32Array(fw * fh * 3);
  eachRow(fh, opts, y => {
    for (let x = 0; x < fw; x++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0, r0 = 0, g0 = 0, b0 = 0;
      for (let yy = y * f; yy < Math.min(h, y * f + f); yy++) for (let xx = x * f; xx < Math.min(w, x * f + f); xx++) {
        const i = (yy * w + xx) * 4, al = d[i + 3]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; r0 += d[i]; g0 += d[i + 1]; b0 += d[i + 2]; n++;
      }
      const o = (y * fw + x) * 3;
      if (a > 0) { F[o] = r / a; F[o + 1] = g / a; F[o + 2] = b / a; } else { F[o] = r0 / n; F[o + 1] = g0 / n; F[o + 2] = b0 / n; }
    }
  });
  return { w: fw, h: fh, f, nch: 3, data: F };
}
// new field with nch channels computed from each pixel of another (fn(src, i, out, o))
export function mapField(F, nch, fn) {
  const n = F.w * F.h, out = new Float32Array(n * nch);
  for (let p = 0; p < n; p++) fn(F.data, p * F.nch, out, p * nch);
  return { w: F.w, h: F.h, f: F.f, nch, data: out };
}
export function sampleField(F, ch, x, y) {
  let fx = (x + 0.5) / F.f - 0.5, fy = (y + 0.5) / F.f - 0.5;
  if (fx < 0) fx = 0; else if (fx > F.w - 1) fx = F.w - 1;
  if (fy < 0) fy = 0; else if (fy > F.h - 1) fy = F.h - 1;
  const x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < F.w ? x0 + 1 : x0, y1 = y0 + 1 < F.h ? y0 + 1 : y0, ax = fx - x0, ay = fy - y0, D = F.data, n = F.nch, w = F.w;
  return (D[(y0 * w + x0) * n + ch] * (1 - ax) + D[(y0 * w + x1) * n + ch] * ax) * (1 - ay) + (D[(y1 * w + x0) * n + ch] * (1 - ax) + D[(y1 * w + x1) * n + ch] * ax) * ay;
}
export const fieldStep = cell => Math.max(1, Math.floor(cell / 3));     // reduction so a cell holds about 3 field samples

// ---- the screen ----
// shape: 'dot' (round dots on a rotated grid), 'line' (parallel lines), 'circle' (concentric rings round the picture centre)
export function makeScreen(w, h, angleDeg, cell, shape = 'dot') {
  const a = angleDeg * Math.PI / 180;
  return { c: Math.cos(a), s: Math.sin(a), ox: w / 2, oy: h / 2, cell: Math.max(1, cell), shape, cx: 0, cy: 0, d: 0 };
}
// Find the cell of pixel (x, y): leaves S.cx, S.cy (where to read the tone, in picture pixels) and S.d (distance to the mark centre, pixels).
export function locate(S, x, y) {
  const dx = x + 0.5 - S.ox, dy = y + 0.5 - S.oy, cell = S.cell;
  if (S.shape === 'circle') {
    const rho = Math.sqrt(dx * dx + dy * dy), rc = (Math.floor(rho / cell) + 0.5) * cell, k = rho > 1e-6 ? rc / rho : 0;
    S.cx = S.ox + (rho > 1e-6 ? dx * k : rc); S.cy = S.oy + dy * k; S.d = Math.abs(rho - rc); return;
  }
  const u = dx * S.c + dy * S.s, v = -dx * S.s + dy * S.c;
  const cv = (Math.floor(v / cell) + 0.5) * cell;
  if (S.shape === 'line') { S.cx = S.ox + u * S.c - cv * S.s; S.cy = S.oy + u * S.s + cv * S.c; S.d = Math.abs(v - cv); return; }
  const cu = (Math.floor(u / cell) + 0.5) * cell;
  S.cx = S.ox + cu * S.c - cv * S.s; S.cy = S.oy + cu * S.s + cv * S.c;
  const du = u - cu, dv = v - cv; S.d = Math.sqrt(du * du + dv * dv);
}
// Ink coverage 0..1 of a mark for ink share t at distance d. Area is exact (the paper dot is drawn when t > half).
export function inkAt(S, t, d) {
  if (t <= 0.0005) return 0;
  if (t >= 0.9995) return 1;
  const cell = S.cell;
  if (S.shape === 'dot') {
    if (t <= 0.5) { const r = cell * Math.sqrt(t / Math.PI), v = r - d + 0.5; return v < 0 ? 0 : v > 1 ? 1 : v; }
    const r = cell * Math.sqrt((1 - t) / Math.PI), v = r - d + 0.5; return 1 - (v < 0 ? 0 : v > 1 ? 1 : v);
  }
  const v = t * cell * 0.5 - d + 0.5; return v < 0 ? 0 : v > 1 ? 1 : v;     // line / circle: width t * cell
}
// Smallest sensible cell: dots under 2 px do not read as dots.
export const minCell = c => Math.max(2, c);
export { clamp };
