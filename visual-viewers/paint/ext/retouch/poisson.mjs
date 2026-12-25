// Seamless cloning (Pérez, Gangnet and Blake, "Poisson Image Editing", 2003): pixels copied into a region keep their own
// detail (their gradients) while their colour and brightness bend smoothly to meet the picture around the region, so no
// edge shows. Solved as src + d, where d is the membrane (the smoothest surface) through the differences dst - src on the
// region's edge: coarse to fine, with over-relaxed Gauss-Seidel at each size. Pure: no DOM. Used by the patch tool and
// by content-aware fill's colour adaptation.

// The membrane: unknown pixels (inside = 1) of val (w*h*C floats) become the smoothest interpolation of the known pixels
// around them (Laplace's equation, four neighbours; the picture's own edge is left free). val is changed in place.
// With rhs (w*h*C floats) it solves Poisson's equation instead: the sum of (neighbour - pixel) equals rhs at each pixel.
export function membrane(w, h, inside, val, C, { aborted = null, rhs = null } = {}) {
  let unknown = 0; for (let p = 0; p < w * h; p++) if (inside[p]) unknown++;
  if (!unknown) return val;
  // a smaller copy first (known where any of the four pixels is known), solved the same way, as the starting guess
  if (w > 24 && h > 24 && unknown > 400) {
    const cw = (w + 1) >> 1, ch = (h + 1) >> 1, cin = new Uint8Array(cw * ch), cval = new Float32Array(cw * ch * C), sum = new Float64Array(C);
    const crhs = rhs ? new Float32Array(cw * ch * C) : null;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      let n = 0; sum.fill(0);
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const X = 2 * x + dx, Y = 2 * y + dy; if (X >= w || Y >= h) continue; const p = Y * w + X; if (inside[p]) continue; n++; for (let c = 0; c < C; c++) sum[c] += val[p * C + c]; }
      const q = y * cw + x;
      if (n) for (let c = 0; c < C; c++) cval[q * C + c] = sum[c] / n;
      else { cin[q] = 1; if (crhs) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const X = 2 * x + dx, Y = 2 * y + dy; if (X >= w || Y >= h) continue; const p = Y * w + X; for (let c = 0; c < C; c++) crhs[q * C + c] += rhs[p * C + c]; } } // spacing 2: four times the source
    }
    membrane(cw, ch, cin, cval, C, { aborted, rhs: crhs });
    // bilinear start values from the small solution
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x; if (!inside[p]) continue;
      const fx = Math.min(cw - 1, Math.max(0, (x - 0.5) / 2)), fy = Math.min(ch - 1, Math.max(0, (y - 0.5) / 2)), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
      for (let c = 0; c < C; c++) val[p * C + c] = (cval[(y0 * cw + x0) * C + c] * (1 - ax) + cval[(y0 * cw + x1) * C + c] * ax) * (1 - ay) + (cval[(y1 * cw + x0) * C + c] * (1 - ax) + cval[(y1 * cw + x1) * C + c] * ax) * ay;
    }
  } else {
    // a plain start: the mean of the known edge pixels
    const m = new Float64Array(C); let n = 0;
    for (let p = 0; p < w * h; p++) if (!inside[p]) { const x = p % w, y = (p - x) / w; if ((x > 0 && inside[p - 1]) || (x < w - 1 && inside[p + 1]) || (y > 0 && inside[p - w]) || (y < h - 1 && inside[p + w])) { n++; for (let c = 0; c < C; c++) m[c] += val[p * C + c]; } }
    if (!n) return val; // nothing known around: leave it
    for (let p = 0; p < w * h; p++) if (inside[p]) for (let c = 0; c < C; c++) val[p * C + c] = m[c] / n;
  }
  // over-relaxed Gauss-Seidel on the unknown pixels (listed once with their neighbours)
  const list = new Int32Array(unknown); let k = 0;
  for (let p = 0; p < w * h; p++) if (inside[p]) list[k++] = p;
  // with the smaller solution as the start, a few dozen sweeps settle the fine detail; alone, it needs more
  const coarse = w > 24 && h > 24 && unknown > 400, iters = coarse ? 60 : Math.min(300, Math.max(40, Math.round(6 * Math.sqrt(unknown)))), omega = coarse ? 1.6 : 1.85, acc = new Float64Array(C);
  for (let it = 0; it < iters; it++) {
    if ((it & 15) === 0 && aborted && aborted()) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    for (let i = 0; i < unknown; i++) {
      const p = list[i], x = p % w, y = (p - x) / w; let n = 0; acc.fill(0);
      if (x > 0) { n++; for (let c = 0; c < C; c++) acc[c] += val[(p - 1) * C + c]; }
      if (x < w - 1) { n++; for (let c = 0; c < C; c++) acc[c] += val[(p + 1) * C + c]; }
      if (y > 0) { n++; for (let c = 0; c < C; c++) acc[c] += val[(p - w) * C + c]; }
      if (y < h - 1) { n++; for (let c = 0; c < C; c++) acc[c] += val[(p + w) * C + c]; }
      if (!n) continue;
      if (rhs) for (let c = 0; c < C; c++) { const o = p * C + c; val[o] += omega * ((acc[c] - rhs[o]) / n - val[o]); }
      else for (let c = 0; c < C; c++) { const o = p * C + c; val[o] += omega * (acc[c] / n - val[o]); }
    }
  }
  return val;
}

// dst, src: RGBA pictures of the same size (w x h); region: 0..255 per pixel, how much of src to take (> 0 = in the
// region). Returns dst with src cloned seamlessly into the region; soft region values mix the result in. Transparency
// comes from src inside the region (mixed the same way).
export function seamlessClone(dst, src, region, w, h, { aborted = null } = {}) {
  const N = w * h, inside = new Uint8Array(N), d = new Float32Array(N * 3);
  for (let p = 0; p < N; p++) {
    if (region[p]) { inside[p] = 1; continue; }
    for (let c = 0; c < 3; c++) d[p * 3 + c] = dst[p * 4 + c] - src[p * 4 + c];
  }
  membrane(w, h, inside, d, 3, { aborted });
  const out = new Uint8ClampedArray(dst);
  for (let p = 0; p < N; p++) {
    const r = region[p]; if (!r) continue;
    const k = r / 255;
    for (let c = 0; c < 3; c++) { const v = src[p * 4 + c] + d[p * 3 + c]; out[p * 4 + c] = dst[p * 4 + c] + (v - dst[p * 4 + c]) * k; }
    out[p * 4 + 3] = dst[p * 4 + 3] + (src[p * 4 + 3] - dst[p * 4 + 3]) * k;
  }
  return out;
}
