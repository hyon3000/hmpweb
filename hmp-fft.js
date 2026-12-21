/* The one FFT of HMP Web (pure, dependency free). Loads as a classic script, with importScripts in workers, with audioWorklet.addModule,
 * in Node (vm context) and, through a side-effect import, in ES modules; it defines globalThis.HmpFft.
 *   fft(re, im, inverse)   in-place complex radix-2 FFT of Float64Array (or Float32Array) pairs, n a power of two; inverse = true is the unscaled inverse.
 *   tables(n)              cached {n, rev, swaps, wr, wi}: bit reversal and per-stage twiddles (stage with half-size h uses wr[h + j], wi[h + j], j < h).
 *   magnitudes(re, im, out)  out[k] = hypot(re[k], im[k]) for k <= n/2. */
(function (g) {
  'use strict';
  const cache = new Map();
  function tables(n) {
    let t = cache.get(n); if (t) return t;
    if (!(n >= 2) || (n & (n - 1))) throw new Error('FFT size must be a power of two');
    const bits = Math.round(Math.log2(n)), rev = new Uint32Array(n), wr = new Float64Array(n), wi = new Float64Array(n), sw = [];
    for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; if (r > i) sw.push(i, r); }
    for (let h = 1; h < n; h <<= 1) for (let j = 0; j < h; j++) { const a = Math.PI * j / h; wr[h + j] = Math.cos(a); wi[h + j] = Math.sin(a); }   // exp(+i*pi*j/h); the forward transform uses its conjugate
    t = { n, rev, swaps: Uint32Array.from(sw), wr, wi }; cache.set(n, t); return t;
  }
  function fft(re, im, inverse) {
    const n = re.length, t = tables(n), sw = t.swaps, wr = t.wr, wi = t.wi, s = inverse ? 1 : -1;
    for (let k = 0; k < sw.length; k += 2) { const i = sw[k], j = sw[k + 1]; let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; }
    if (n === 2) { const a = re[0], b = re[1], c = im[0], d = im[1]; re[0] = a + b; re[1] = a - b; im[0] = c + d; im[1] = c - d; return; }
    // stages 1 and 2 together: no multiplications (twiddles 1 and +-i)
    for (let i = 0; i < n; i += 4) {
      const a = re[i] + re[i + 1], b = re[i] - re[i + 1], c = re[i + 2] + re[i + 3], d = re[i + 2] - re[i + 3];
      const e = im[i] + im[i + 1], f = im[i] - im[i + 1], g2 = im[i + 2] + im[i + 3], h2 = im[i + 2] - im[i + 3];
      re[i] = a + c; re[i + 2] = a - c; im[i] = e + g2; im[i + 2] = e - g2;
      re[i + 1] = b - s * h2; re[i + 3] = b + s * h2; im[i + 1] = f + s * d; im[i + 3] = f - s * d;
    }
    for (let half = 4; half < n; half <<= 1) {
      const size = half << 1;
      if (half <= 16) {   // short blocks: keep one twiddle in registers and walk all blocks
        for (let j = 0; j < half; j++) {
          const c = wr[half + j], d = s * wi[half + j];
          for (let a = j; a < n; a += size) {
            const b = a + half, tr = re[b] * c - im[b] * d, ti = re[b] * d + im[b] * c;
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
        continue;
      }
      for (let i = 0; i < n; i += size) {
        for (let j = 0; j < half; j++) {
          const c = wr[half + j], d = s * wi[half + j], a = i + j, b = a + half;
          const tr = re[b] * c - im[b] * d, ti = re[b] * d + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }
  function magnitudes(re, im, out) { const h = re.length >> 1; for (let k = 0; k <= h; k++) out[k] = Math.hypot(re[k], im[k]); return out; }
  g.HmpFft = { fft, tables, magnitudes };
})(typeof globalThis !== 'undefined' ? globalThis : self);
