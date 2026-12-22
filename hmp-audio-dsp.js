/* promotion safety: a page that does not list hmp-fft.js yet (older index.html) still gets it while the parser is running */
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpFft)document.write('<script src="hmp-fft.js?v=d5e19c29"><\/script>');
/* HMP audio DSP library: pure functions on arrays of Float32Array (one per channel).
 * Loaded by the audio editor worker (importScripts) and by the audio editor panel (for effect metadata).
 * Every effect: EFFECTS[id] = { name, group, desc, params:[...], run: async (chs, sr, p, ctx) }.
 *   chs  = array of Float32Array views of the selected range (modified in place when run() returns undefined)
 *   run() may return new Float32Array[] (different length: replaces the range) or {data, tail:n} (first length
 *   samples replace the range, the extra samples are mixed onto the audio that follows, e.g. reverb tails).
 *   ctx.tick(f) = await-able progress + cancel point; ctx.profile = learned noise profile; ctx.markers = output.
 * No DOM, no Web Audio: runs identically in a Worker, a page or a test harness. */
(function (g) {
  'use strict';
  const TAU = Math.PI * 2;
  const dbToLin = d => Math.pow(10, d / 20);
  const linToDb = x => 20 * Math.log10(Math.max(x, 1e-12));
  // Amplitude -> dB with the clamp chosen by the caller: values <= min give `below` (default -Infinity). lin2db(x) = plain 20 log10 (0 -> -Infinity); the callers' former one-liners all map onto it.
  // The one time label: [h:]m:ss[.fff]. Rounds as a whole (59.9996 s -> 1:00.000, never 0:60.000); negative / non-finite -> 0.
  // o.hours = false folds hours into minutes; o.padMinutes = always two-digit minutes (mm:ss).
  const formatClock = (seconds, decimals = 3, o = {}) => {
    const unit = 10 ** decimals, t = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * unit) : 0, whole = Math.floor(t / unit), frac = t % unit;
    const hours = o.hours !== false, h = hours ? Math.floor(whole / 3600) : 0, m = hours ? Math.floor(whole / 60) % 60 : Math.floor(whole / 60), s = whole % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : o.padMinutes ? String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0') + (decimals ? '.' + String(frac).padStart(decimals, '0') : '');
  };
  const lin2db = (x, min = 0, below = -Infinity) => x > min ? 20 * Math.log10(x) : below;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const SLICE = 1 << 16;

  // ---------------------------------------------------------------- FFT
  const fft = (re, im, inverse) => g.HmpFft.fft(re, im, inverse);   // the one FFT: hmp-fft.js (looked up per call, so a late-loaded script works too)
  const hannWindow = n => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(TAU * (i + 0.5) / n));
  const sqrtHann = n => Float64Array.from({ length: n }, (_, i) => Math.sin(Math.PI * (i + 0.5) / n));

  // ---------------------------------------------------------------- biquads (RBJ cookbook)
  function biquad(type, f0, sr, Q, gainDb) {
    f0 = clamp(f0, 1, sr * 0.499); Q = Math.max(Q || 0.7071, 0.05);
    const A = Math.pow(10, (gainDb || 0) / 40), w = TAU * f0 / sr, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * Q);
    let b0, b1, b2, a0, a1, a2;
    switch (type) {
      case 'lowpass': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'highpass': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'bandpass': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
      case 'peaking': b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; break;
      case 'lowshelf': { const s = 2 * Math.sqrt(A) * al;
        b0 = A * ((A + 1) - (A - 1) * cw + s); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - s);
        a0 = (A + 1) + (A - 1) * cw + s; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - s; break; }
      case 'highshelf': { const s = 2 * Math.sqrt(A) * al;
        b0 = A * ((A + 1) + (A - 1) * cw + s); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - s);
        a0 = (A + 1) - (A - 1) * cw + s; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - s; break; }
      default: throw new Error('unknown filter ' + type);
    }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  function biquadMagnitudeDb(c, f, sr) {
    const w = TAU * f / sr, cw = Math.cos(w), sw = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = c.b0 + c.b1 * cw + c.b2 * c2, ni = -(c.b1 * sw + c.b2 * s2);
    const dr = 1 + c.a1 * cw + c.a2 * c2, di = -(c.a1 * sw + c.a2 * s2);
    return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
  }
  // Stateful cascade; process(arr, from, to) filters in place and keeps state between calls.
  function cascade(coefs) {
    const z1 = new Float64Array(coefs.length), z2 = new Float64Array(coefs.length);
    return {
      process(x, from = 0, to = x.length) {
        for (let k = 0; k < coefs.length; k++) {
          const { b0, b1, b2, a1, a2 } = coefs[k];
          let s1 = z1[k], s2 = z2[k];
          for (let i = from; i < to; i++) { const v = x[i], y = b0 * v + s1; s1 = b1 * v - a1 * y + s2; s2 = b2 * v - a2 * y; x[i] = y; }
          z1[k] = s1; z2[k] = s2;
        }
      },
    };
  }
  async function eachSlice(chs, ctx, fn) {
    const n = chs[0].length;
    for (let a = 0; a < n; a += SLICE) { fn(a, Math.min(n, a + SLICE)); await ctx.tick(a / n); }
  }

  // ---------------------------------------------------------------- analysis helpers
  function peakOf(chs) { let m = 0; for (const x of chs) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > m) m = v; } return m; }
  function rmsOf(chs) { let s = 0, n = 0; for (const x of chs) { for (let i = 0; i < x.length; i++) s += x[i] * x[i]; n += x.length; } return n ? Math.sqrt(s / n) : 0; }
  function meanOf(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i]; return x.length ? s / x.length : 0; }

  // BS.1770-4 integrated loudness. Returns {lufs, momentaryMax, shortTermMax, truePeakDb?, lra}.
  function kWeighting(sr) {
    let K = Math.tan(Math.PI * 1681.9744509555319 / sr), Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416), Q = 0.7071752369554196;
    let a0 = 1 + K / Q + K * K;
    const shelf = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
    K = Math.tan(Math.PI * 38.13547087602444 / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
    const hp = { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
    return [shelf, hp];
  }
  // Streaming BS.1770-4 meter. Like ffmpeg's ebur128 the K-weighting always runs at 48 kHz (other rates are resampled first),
  // 100 ms sub-blocks are summed over channels (weight 1), 400 ms blocks = 4 sub-blocks (75 % overlap).
  // push() accepts chunks of any length (best: multiples of `unit` samples); memory is O(duration / 100 ms).
  function LoudMeter(sr, nch) {
    const R = 48000, gcd = (a, b) => b ? gcd(b, a % b) : a, g = gcd(Math.round(sr), R);
    this.unit = Math.round(sr) / g; this.sr = sr; this.nch = nch; this.sub = []; let acc = 0, cnt = 0;
    const flt = []; for (let c = 0; c < nch; c++) flt.push(cascade(kWeighting(R)));
    this.push = function (chs) {
      const ys = chs.map((x, c) => { const y = Float64Array.from(sr === R ? x : resampleChannel(x, sr, R, 'fast')); flt[c].process(y); return y; });
      const n = ys[0].length;
      for (let i = 0; i < n; i++) { let t = 0; for (let c = 0; c < ys.length; c++) t += ys[c][i] * ys[c][i]; acc += t; if (++cnt === 4800) { this.sub.push(acc / 4800); acc = 0; cnt = 0; } }
    };
    this.finish = function () {
      const sub = this.sub, loud = e => -0.691 + 10 * Math.log10(Math.max(e, 1e-20)), none = { lufs: -Infinity, momentaryMax: -Infinity, shortTermMax: -Infinity, lra: 0 };
      if (sub.length < 4) return none;
      const pre = new Float64Array(sub.length + 1); for (let i = 0; i < sub.length; i++) pre[i + 1] = pre[i] + sub[i];
      const blocks = []; for (let a = 0; a + 4 <= sub.length; a++) blocks.push((pre[a + 4] - pre[a]) / 4);
      let momentaryMax = -Infinity; for (const e of blocks) momentaryMax = Math.max(momentaryMax, loud(e));
      const abs = blocks.filter(e => loud(e) > -70);
      if (!abs.length) return { lufs: -Infinity, momentaryMax, shortTermMax: -Infinity, lra: 0 };
      const gate = loud(abs.reduce((s, e) => s + e, 0) / abs.length) - 10, rel = abs.filter(e => loud(e) > gate);
      const lufs = rel.length ? loud(rel.reduce((s, e) => s + e, 0) / rel.length) : -Infinity;
      const st = []; for (let a = 0; a + 30 <= sub.length; a += 10) st.push(loud((pre[a + 30] - pre[a]) / 30));
      let shortTermMax = -Infinity; for (const v of st) if (v > shortTermMax) shortTermMax = v;
      let lra = 0; const stAbs = st.filter(v => v > -70);
      if (stAbs.length > 1) {
        const mean = 10 * Math.log10(stAbs.reduce((s, v) => s + Math.pow(10, v / 10), 0) / stAbs.length) - 20;
        const sorted = stAbs.filter(v => v > mean).sort((a, b) => a - b);
        if (sorted.length > 1) lra = sorted[Math.floor(0.95 * (sorted.length - 1))] - sorted[Math.floor(0.1 * (sorted.length - 1))];
      }
      return { lufs, momentaryMax, shortTermMax, lra };
    };
  }
  async function loudness(chs, sr, ctx) {
    ctx = ctx || { tick: async () => {} };
    const m = new LoudMeter(sr, chs.length), n = chs[0].length, step = m.unit * Math.max(1, Math.round(10 * sr / m.unit));
    for (let a = 0; a < n; a += step) { m.push(chs.map(x => x.subarray(a, Math.min(n, a + step)))); await ctx.tick(a / n); }
    return m.finish();
  }

  // Basic statistics for one channel array.
  function channelStats(x, sr) {
    let peak = 0, sum = 0, sq = 0, clipped = 0, peakAt = 0, run = 0, zero = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i], a = Math.abs(v);
      if (a > peak) { peak = a; peakAt = i; }
      sum += v; sq += v * v;
      if (a >= 0.9999) { run++; if (run === 2) clipped += 2; else if (run > 2) clipped++; } else run = 0;
      if (a === 0) zero++;
    }
    const n = Math.max(1, x.length), rms = Math.sqrt(sq / n);
    return { peak, peakDb: linToDb(peak), peakAt, rms, rmsDb: linToDb(rms), dc: sum / n, clipped, crestDb: linToDb(peak) - linToDb(rms), zeroSamples: zero, length: x.length, seconds: x.length / sr };
  }

  // Averaged power spectrum (dB) of a signal range, Hann window.
  function spectrum(x, sr, size = 4096) {
    size = Math.min(1 << Math.floor(Math.log2(Math.max(64, x.length))), size);
    const win = hannWindow(size), re = new Float64Array(size), im = new Float64Array(size), acc = new Float64Array(size / 2 + 1);
    const hop = size / 2; let frames = 0, wsum = 0;
    for (let i = 0; i < size; i++) wsum += win[i] * win[i];
    for (let a = 0; a + size <= x.length || frames === 0; a += hop) {
      for (let i = 0; i < size; i++) { re[i] = (x[a + i] || 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k <= size / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
      frames++;
      if (a + size > x.length) break;
    }
    const db = new Float32Array(size / 2 + 1); let cg = 0; for (let i = 0; i < size; i++) cg += win[i];
    for (let k = 0; k <= size / 2; k++) db[k] = 10 * Math.log10(Math.max(4 * acc[k] / frames / (cg * cg), 1e-20)); // sine of amplitude A -> 20log10(A)
    return { db, binHz: sr / size, size };
  }

  // ---------------------------------------------------------------- resampling (Kaiser windowed sinc)
  function bessel0(x) { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; if (t < 1e-14 * s) break; } return s; }
  function sincTable(fc, zc, beta) { // Kaiser-windowed sinc, cutoff fc (fraction of the input Nyquist), zc zero crossings; PER entries per sample of distance
    const half = Math.ceil(zc / fc), PER = 256, table = new Float64Array(half * PER + 2), i0 = bessel0(beta);
    for (let i = 0; i < table.length; i++) {
      const d = i / PER, u = d / half;
      const w = u >= 1 ? 0 : bessel0(beta * Math.sqrt(1 - u * u)) / i0;
      const arg = Math.PI * fc * d;
      table[i] = (d === 0 ? fc : Math.sin(arg) / (Math.PI * d)) * w;
    }
    return { table, half, PER };
  }
  function resampleChannel(x, from, to, quality) {
    if (from === to) return Float32Array.from(x);
    const ratio = to / from, outLen = Math.max(1, Math.round(x.length * ratio));
    const fc = Math.min(1, ratio) * 0.985; // cutoff as a fraction of the input Nyquist
    const zc = quality === 'fast' ? 8 : quality === 'best' ? 32 : 16;
    const beta = quality === 'fast' ? 6 : 9, { table, half, PER } = sincTable(fc, zc, beta);
    const out = new Float32Array(outLen), step = from / to, n = x.length;
    for (let o = 0; o < outLen; o++) {
      const c = o * step, ci = Math.floor(c);
      let acc = 0;
      for (let i = ci - half + 1; i <= ci + half; i++) {
        if (i < 0 || i >= n) continue;
        const d = Math.abs(i - c) * PER, k = d | 0, f = d - k;
        acc += x[i] * (table[k] * (1 - f) + table[k + 1] * f);
      }
      out[o] = acc;
    }
    return out;
  }

  // ---------------------------------------------------------------- random / dither
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  // Quantise to an integer grid of `bits` with optional TPDF dither (returns integers in [-2^(b-1), 2^(b-1)-1]).
  // dither: false | true (TPDF) | 'shaped' (TPDF + 2nd-order noise shaping: rounding noise moves from the mid range up to the highest
  // frequencies, noise transfer 1 - z^-1 + 0.5 z^-2). `ns` = {e1,e2} carries the shaper state across blocks.
  function quantize(x, bits, dither, rand, ns) {
    const max = Math.pow(2, bits - 1), out = new Int32Array(x.length), r = rand || Math.random, shaped = dither === 'shaped';
    let e1 = shaped && ns ? ns.e1 || 0 : 0, e2 = shaped && ns ? ns.e2 || 0 : 0;
    for (let i = 0; i < x.length; i++) {
      let v = x[i] * max;
      if (shaped) { const u = v - (e1 - 0.5 * e2), t = u + (r() - r()), q = Math.round(t), c = q > max - 1 ? max - 1 : q < -max ? -max : q; e2 = e1; e1 = Math.max(-2, Math.min(2, c - t)); out[i] = c; continue; }
      if (dither) v += r() - r();
      v = Math.round(v);
      out[i] = v > max - 1 ? max - 1 : v < -max ? -max : v;
    }
    if (shaped && ns) { ns.e1 = e1; ns.e2 = e2; }
    return out;
  }

  // Interleave + quantise one chunk of channels (x[c] = Float32Array of m samples) into WAV sample bytes (8 / 16 / 24-bit PCM or 32-bit float, little endian).
  // The one packing routine of the WAV writers (audio editor save, long-file export). ns[c] = per-channel noise-shaping state (see quantize).
  const LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  function packPcm(x, m, bits, dither, rand, ns) {
    const nc = x.length, bps = bits / 8, buf = new ArrayBuffer(m * nc * bps), float = bits === 32;
    const f32 = float && LE ? new Float32Array(buf) : null, i16 = bits === 16 && LE ? new Int16Array(buf) : null, u8 = new Uint8Array(buf), v = f32 || i16 ? null : new DataView(buf);
    for (let c = 0; c < nc; c++) {
      const xc = x[c];
      if (float) { if (f32) for (let i = 0, o = c; i < m; i++, o += nc) f32[o] = xc[i]; else for (let i = 0; i < m; i++) v.setFloat32((i * nc + c) * 4, xc[i], true); continue; }
      const q = quantize(xc.length === m ? xc : xc.subarray(0, m), bits, dither, rand, ns && ns[c]);
      if (i16) for (let i = 0, o = c; i < m; i++, o += nc) i16[o] = q[i];
      else if (bits === 16) for (let i = 0; i < m; i++) v.setInt16((i * nc + c) * 2, q[i], true);
      else if (bits === 8) for (let i = 0, o = c; i < m; i++, o += nc) u8[o] = q[i] + 128;
      else for (let i = 0, o = c * 3; i < m; i++, o += nc * 3) { const s = q[i]; u8[o] = s & 255; u8[o + 1] = (s >> 8) & 255; u8[o + 2] = (s >> 16) & 255; }
    }
    return buf;
  }

  // ---------------------------------------------------------------- interpolation tools
  function hermite(y0, y1, y2, y3, t) { // cubic through y1..y2
    const c0 = y1, c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * t + c2) * t + c1) * t + c0;
  }
  function repairRun(x, a, b) { // replace x[a..b) by cubic interpolation from the neighbours
    const n = x.length, i1 = Math.max(0, a - 1), i2 = Math.min(n - 1, b), i0 = Math.max(0, i1 - 1), i3 = Math.min(n - 1, i2 + 1);
    const span = i2 - i1;
    const y0 = x[i0], y1 = x[i1], y2 = x[i2], y3 = x[i3];
    for (let i = a; i < b; i++) x[i] = hermite(y0, y1, y2, y3, (i - i1) / span);
  }

  // ---------------------------------------------------------------- STFT processor (sqrt-hann, 75 % overlap)
  // frameFn(re, im, frameIndex, channel) edits the spectrum in place. Returns a new Float32Array.
  async function stftProcess(x, size, frameFn, ctx, channel) {
    const hop = size / 4, win = sqrtHann(size), n = x.length, out = new Float32Array(n);
    const re = new Float64Array(size), im = new Float64Array(size);
    let f = 0;
    for (let pos = -(size - hop); pos < n; pos += hop, f++) {
      for (let i = 0; i < size; i++) { const j = pos + i; re[i] = j >= 0 && j < n ? x[j] * win[i] : 0; im[i] = 0; }
      fft(re, im);
      frameFn(re, im, f, channel);
      fft(re, im, true);
      for (let i = 0; i < size; i++) { const j = pos + i; if (j >= 0 && j < n) out[j] += re[i] * win[i] / (size * 2); }
      if ((f & 63) === 63) await ctx.tick(Math.max(0, pos) / n);
    }
    return out;
  }
  const fftSizeFor = sr => sr > 50000 ? 4096 : 2048;

  // ---------------------------------------------------------------- effect parameter helpers
  const P = {
    num: (id, label, min, max, def, o = {}) => ({ id, label, type: 'num', min, max, def, step: o.step ?? (max - min > 50 ? 1 : 0.1), unit: o.unit || '', hint: o.hint || '' }),
    sel: (id, label, options, def, hint) => ({ id, label, type: 'sel', options, def: def ?? options[0][0], hint: hint || '' }),
    bool: (id, label, def, hint) => ({ id, label, type: 'bool', def: !!def, hint: hint || '' }),
    text: (id, label, def, hint) => ({ id, label, type: 'text', def, hint: hint || '' }),
    // Optional curve over the selection (see hmp-curve-eval.js): [{x: 0..1 of the selection, y: value in the units of `base`, m?}]. Empty = not used.
    curve: (id, label, o) => ({ id, label, type: 'curve', def: [], min: o.min, max: o.max, unit: o.unit || '', base: o.base || '', noun: o.noun || '', always: !!o.always, seed: o.seed || null, syncText: o.syncText || '', hint: o.hint || '' }),
  };
  // per-sample value function for a curve param (null = no curve, keep the fixed value); total = length of the whole selection
  // A curve array that went through clampParams carries lo / hi (the setting's min / max, non-enumerable): every sample is clamped into that range, so no effect can see NaN / Inf / out-of-range values.
  const curveOf = (pts, ctx, n) => { if (!(pts && pts.length && g.HmpCurve)) return null; const f = g.HmpCurve.perSample(pts, ctx.total || n), lo = pts.lo, hi = pts.hi; return f && lo !== undefined ? i => { const v = f(i); return v < lo ? lo : v > hi ? hi : v; } : f; };
  // clampParams(defs, p): copy of p where every numeric setting is inside its [min, max] (not a number -> the setting's default) and every curve array has clean points
  // (y clamped to the range of its setting, a point whose y is not a number gets the setting's default, a point whose x is not a number is dropped). Used by add() for every effect and by warpPlan.
  const clampParams = (defs, p) => {
    const q = Object.assign({}, p), num = (v, d) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && !Number.isNaN(+v) ? +v : d; // +-Infinity is clamped to the range, NaN / text -> default
    for (const d of defs) {
      if (d.type === 'num' && d.id in q) { const v = num(q[d.id], d.def); q[d.id] = v < d.min ? d.min : v > d.max ? d.max : v; }
      else if (d.type === 'curve' && Array.isArray(q[d.id])) {
        const b = defs.find(x => x.id === d.base), def = b ? b.def : Number.isFinite(d.min) && Number.isFinite(d.max) ? (d.min + d.max) / 2 : 0, ok = Number.isFinite(d.min) && Number.isFinite(d.max);
        const pts = g.HmpCurve.clean(q[d.id].map(o => { const y = num(o && o.y, def); return o && typeof o === 'object' ? { x: o.x, y: ok ? (y < d.min ? d.min : y > d.max ? d.max : y) : y, m: o.m } : null; }).filter(Boolean));
        if (ok) Object.defineProperties(pts, { lo: { value: d.min }, hi: { value: d.max } });
        q[d.id] = pts;
      }
    }
    return q;
  };
  // The numeric setting `id` as a per-sample function f(i) (i = index inside this block, ctx.offset = where the block starts in the selection):
  // its "over time" curve p[id + 'Curve'] (value in the setting's own units) or, without points, the fixed p[id]. f.v tells whether a curve is used.
  const vf = (p, id, ctx, n) => { const c = curveOf(p[id + 'Curve'], ctx, n), o = (ctx && ctx.offset) || 0, f = c ? i => c(i + o) : () => p[id]; f.v = !!c; return f; };
  // CV(params, ids, over): adds one optional "over time" curve per numeric setting in ids (same range and unit as the setting; over[id] may override label / min / max / noun).
  const CV = (params, ids, over = {}) => params.concat(ids.map(id => { const q = params.find(x => x.id === id), o = over[id] || {}; return P.curve(id + 'Curve', o.label || q.label + ' over time', Object.assign({ min: q.min, max: q.max, unit: q.unit, base: id, noun: q.label.toLowerCase() }, o)); }));
  // LFO phase (cycles) at sample i from a rate curve: the running sum of rate(i) / sr, kept in S.ph between blocks. Call once per sample, in order.
  const lfoAdvance = (rateF, sr, S) => i => { const v = S.ph || 0; S.ph = v + rateF(i) / sr; return v; };
  // Cascade of biquads whose coefficients follow a curve: coefsAt(i) -> the stage coefficients at block index i; refreshed every TVB samples on a grid fixed to the
  // selection (off = block start inside it), so chunked runs match one pass. Same filter maths as cascade().
  const TVB = 32;
  function tvCascade(coefsAt, off) {
    const live = coefsAt(0).slice(), casc = cascade(live);
    return { process(x, from = 0, to = x.length) {
      for (let a = from; a < to;) { const abs = a + off, blk = abs - (abs % TVB), e = Math.min(to, a + (blk + TVB - abs)), nc = coefsAt(blk + (TVB >> 1) - off); for (let k = 0; k < live.length; k++) live[k] = nc[k]; casc.process(x, a, e); a = e; }
    } };
  }
  const EFFECTS = {};
  const add = (id, group, name, desc, params, run, extra) => { EFFECTS[id] = Object.assign({ id, group, name, desc, params, run: run && g.HmpCurve ? (chs, sr, p, ctx) => run(chs, sr, clampParams(params, p), ctx) : run }, extra); };
  const maskPeak = chs => peakOf(chs);

  // ---------------------------------------------------------------- BASIC LEVEL / EDIT EFFECTS
  function curveShape(kind, t) { // t in 0..1 rising 0 -> 1
    switch (kind) {
      case 'exp': return t * t * t;
      case 'log': return 1 - (1 - t) * (1 - t) * (1 - t);
      case 'scurve': return 0.5 - 0.5 * Math.cos(Math.PI * t);
      case 'power': return Math.sin(t * Math.PI / 2);
      default: return t;
    }
  }
  const FADE_OPTIONS = [['linear', 'Straight line'], ['scurve', 'Smooth (S-curve)'], ['power', 'Equal power'], ['exp', 'Slow start'], ['log', 'Fast start']];

  add('amplify', 'Volume', 'Amplify', 'Make the selection louder or quieter. Positive numbers are louder, negative are quieter.',
    [P.num('db', 'Change (dB)', -60, 40, 6, { unit: 'dB' }), P.curve('dbCurve', 'Change (dB) over time', { min: -60, max: 24, unit: 'dB', base: 'db', noun: 'volume' })],
    async (chs, sr, p, ctx) => { const cf = curveOf(p.dbCurve, ctx, chs[0].length); if (cf) { const o = ctx.offset || 0; await eachSlice(chs, ctx, (a, b) => { for (let i = a; i < b; i++) { const k = dbToLin(cf(i + o)); for (const x of chs) x[i] *= k; } }); return; } const k = dbToLin(p.db); await eachSlice(chs, ctx, (a, b) => { for (const x of chs) for (let i = a; i < b; i++) x[i] *= k; }); });

  add('normalize', 'Volume', 'Normalize', 'Set the loudest point (or the average loudness) to a target level.',
    CV([P.sel('mode', 'Measure', [['peak', 'Loudest peak'], ['rms', 'Average level (RMS)'], ['lufs', 'Loudness (LUFS)']], 'peak'),
     P.num('target', 'Target (dB / LUFS)', -60, 0, -1, { unit: 'dB' }),
     P.bool('linked', 'Keep left/right balance', true)], ['target']),
    async (chs, sr, p, ctx) => {
      const gains = [];
      const measure = async xs => p.mode === 'peak' ? peakOf(xs) : p.mode === 'rms' ? rmsOf(xs) : null;
      const groups = p.linked || chs.length === 1 ? [chs] : chs.map(c => [c]);
      for (const grp of groups) {
        let gain;
        if (p.mode === 'lufs') { const l = await loudness(grp, sr, ctx); gain = isFinite(l.lufs) ? dbToLin(p.target - l.lufs) : 1; }
        else { const m = await measure(grp); gain = m > 1e-9 ? dbToLin(p.target) / m : 1; }
        gains.push(gain);
      }
      const tf = curveOf(p.targetCurve, ctx, chs[0].length), to = ctx.offset || 0; // a target curve moves the gain with the target (relative to the fixed target)
      await eachSlice(chs, ctx, (a, b) => { chs.forEach((x, c) => { const k = gains[groups.length === 1 ? 0 : c]; if (tf) { for (let i = a; i < b; i++) x[i] *= k * dbToLin(tf(i + to) - p.target); return; } for (let i = a; i < b; i++) x[i] *= k; }); });
    });

  add('fadeIn', 'Volume', 'Fade in', 'Start silent and rise to full volume across the selection.',
    [P.sel('shape', 'Shape', FADE_OPTIONS, 'linear')],
    async (chs, sr, p, ctx) => { const n = ctx.total || chs[0].length, o = ctx.offset || 0; await eachSlice(chs, ctx, (a, b) => { for (const x of chs) for (let i = a; i < b; i++) x[i] *= curveShape(p.shape, (i + o + 0.5) / n); }); });
  add('fadeOut', 'Volume', 'Fade out', 'Fall from full volume to silence across the selection.',
    [P.sel('shape', 'Shape', FADE_OPTIONS, 'linear')],
    async (chs, sr, p, ctx) => { const n = ctx.total || chs[0].length, o = ctx.offset || 0; await eachSlice(chs, ctx, (a, b) => { for (const x of chs) for (let i = a; i < b; i++) x[i] *= curveShape(p.shape, 1 - (i + o + 0.5) / n); }); });

  function parseEnvelope(text) { // "0=0, 1.5=-12, 3=0"  (seconds from the start of the selection = dB)
    const pts = [];
    for (const part of String(text).split(/[;,\n]+/)) {
      const m = /^\s*(-?[\d.]+)\s*[=:@]\s*(-?[\d.]+|-inf|mute)\s*(?:db)?\s*$/i.exec(part);
      if (!m) { if (part.trim()) throw new Error('Could not read "' + part.trim() + '". Use pairs like  1.5 = -6 dB'); continue; }
      pts.push([Number(m[1]), /inf|mute/i.test(m[2]) ? -120 : Number(m[2])]);
    }
    pts.sort((a, b) => a[0] - b[0]);
    return pts;
  }
  add('envelope', 'Volume', 'Volume envelope', 'Draw a volume curve: type points as "time in seconds = dB", separated by commas. Values between points are blended smoothly.',
    [{ ...P.text('points', 'Points', '0 = 0, 1 = -12, 2 = 0', 'Example: 0 = -60, 2 = 0, 8 = 0, 10 = -60'), hidden: true }, P.curve('curve', 'Volume (dB)', { min: -60, max: 12, unit: 'dB', always: true, syncText: 'points', seed: [{ x: 0, y: 0 }, { x: 0.5, y: -12 }, { x: 1, y: 0 }] })],
    async (chs, sr, p, ctx) => {
      const cf = curveOf(p.curve, ctx, chs[0].length); // the drawn graph (x = fraction of the selection) wins; older ops only have the text
      if (cf) { const o = ctx.offset || 0; await eachSlice(chs, ctx, (a, b) => { for (let i = a; i < b; i++) { const k = dbToLin(cf(i + o)); for (const x of chs) x[i] *= k; } }); return; }
      const pts = parseEnvelope(p.points); if (!pts.length) return;
      const gainAt = t => { if (t <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const [t0, d0] = pts[i - 1], [t1, d1] = pts[i]; return d0 + (d1 - d0) * (t1 > t0 ? (t - t0) / (t1 - t0) : 1); } return pts.at(-1)[1]; };
      await eachSlice(chs, ctx, (a, b) => { const o = ctx.offset || 0; for (const x of chs) for (let i = a; i < b; i++) x[i] *= dbToLin(gainAt((i + o) / sr)); });
    });

  add('invert', 'Edit', 'Invert (flip polarity)', 'Flip the waveform upside down. Sounds the same alone; useful for fixing out-of-phase recordings.', [],
    async (chs, sr, p, ctx) => { await eachSlice(chs, ctx, (a, b) => { for (const x of chs) for (let i = a; i < b; i++) x[i] = -x[i]; }); });
  add('reverse', 'Edit', 'Reverse', 'Play the selection backwards.', [],
    async (chs) => { for (const x of chs) x.reverse(); });
  add('dc', 'Repair', 'Remove DC offset', 'Remove a constant shift that pushes the waveform off centre and wastes headroom.',
    [P.sel('mode', 'Method', [['auto', 'Measure and remove'], ['manual', 'Use a number'], ['highpass', 'Gentle high-pass filter (10 Hz)']], 'auto'),
     P.num('offset', 'Offset to remove (%)', -50, 50, 0, { unit: '%', step: 0.01 })],
    async (chs, sr, p, ctx) => {
      if (p.mode === 'highpass') { for (const x of chs) { const f = cascade([biquad('highpass', 10, sr, 0.7071)]); await eachSlice([x], ctx, (a, b) => f.process(x, a, b)); } return; }
      for (const x of chs) { const off = p.mode === 'auto' ? meanOf(x) : p.offset / 100; await eachSlice([x], ctx, (a, b) => { for (let i = a; i < b; i++) x[i] -= off; }); }
    });
  add('pan', 'Channels', 'Pan / balance', 'Move the sound between the left and right speakers (stereo only).',
    [P.num('pan', 'Position (-100 left … +100 right)', -100, 100, 0, { unit: '' }), P.sel('law', 'Type', [['power', 'Keep loudness steady'], ['linear', 'Simple balance']], 'power'),
     P.curve('panCurve', 'Position over time', { min: -100, max: 100, unit: '', base: 'pan', noun: 'position' })],
    async (chs, sr, p, ctx) => {
      if (chs.length < 2) return;
      const cf = curveOf(p.panCurve, ctx, chs[0].length);
      if (cf) { const o = ctx.offset || 0, lin = p.law === 'linear'; await eachSlice(chs, ctx, (a, b) => { for (let i = a; i < b; i++) { const t = Math.max(-1, Math.min(1, cf(i + o) / 100)); let gl, gr; if (lin) { gl = t > 0 ? 1 - t : 1; gr = t < 0 ? 1 + t : 1; } else { const th = (t + 1) * Math.PI / 4; gl = Math.cos(th) * Math.SQRT2; gr = Math.sin(th) * Math.SQRT2; } chs[0][i] *= gl; chs[1][i] *= gr; } }); return; }
      const t = p.pan / 100;
      let gl, gr;
      if (p.law === 'linear') { gl = t > 0 ? 1 - t : 1; gr = t < 0 ? 1 + t : 1; }
      else { const th = (t + 1) * Math.PI / 4; gl = Math.cos(th) * Math.SQRT2; gr = Math.sin(th) * Math.SQRT2; }
      await eachSlice(chs, ctx, (a, b) => { for (let i = a; i < b; i++) { chs[0][i] *= gl; chs[1][i] *= gr; } });
    });
  add('swap', 'Channels', 'Swap left and right', 'Exchange the two channels (stereo only).', [],
    async (chs) => { if (chs.length >= 2) { const t = chs[0].slice(); chs[0].set(chs[1]); chs[1].set(t); } });
  add('stereoWidth', 'Channels', 'Stereo width', 'Make the stereo image narrower (0 %) or wider (up to 200 %). 0 % is mono.',
    CV([P.num('width', 'Width (%)', 0, 200, 100, { unit: '%' })], ['width']),
    async (chs, sr, p, ctx) => { if (chs.length < 2) return; const k = p.width / 100, wF = vf(p, 'width', ctx, chs[0].length); await eachSlice(chs, ctx, (a, b) => { for (let i = a; i < b; i++) { const m = (chs[0][i] + chs[1][i]) / 2, s = (chs[0][i] - chs[1][i]) / 2 * (wF.v ? wF(i) / 100 : k); chs[0][i] = m + s; chs[1][i] = m - s; } }); });

  // ---------------------------------------------------------------- FILTERS & EQ
  add('filter', 'Filters & EQ', 'Filter', 'Remove or keep part of the frequency range: low-pass keeps bass, high-pass keeps treble, band-pass keeps a band, notch removes a band.',
    CV([P.sel('type', 'Type', [['lowpass', 'Low-pass (cut treble)'], ['highpass', 'High-pass (cut bass)'], ['bandpass', 'Band-pass'], ['notch', 'Notch (cut a narrow band)']], 'lowpass'),
     P.num('freq', 'Frequency (Hz)', 20, 20000, 1000, { unit: 'Hz', step: 1 }), P.num('q', 'Sharpness (Q)', 0.1, 20, 0.707, { step: 0.01 }),
     P.sel('slope', 'Steepness', [['1', '12 dB per octave'], ['2', '24 dB per octave'], ['4', '48 dB per octave']], '1')], ['freq', 'q']),
    async (chs, sr, p, ctx) => {
      const n = +p.slope, mk = (f, q) => { const cs = []; for (let i = 0; i < n; i++) cs.push(biquad(p.type, f, sr, n > 1 && (p.type === 'lowpass' || p.type === 'highpass') ? 0.7071 : q)); return cs; };
      const fF = vf(p, 'freq', ctx, chs[0].length), qF = vf(p, 'q', ctx, chs[0].length);
      if (fF.v || qF.v) { const off = ctx.offset || 0; for (const x of chs) { const t = tvCascade(i => mk(fF(i), qF(i)), off); await eachSlice([x], ctx, (a, b) => t.process(x, a, b)); } return; }
      const cs = mk(p.freq, p.q);
      for (const x of chs) { const f = cascade(cs); await eachSlice([x], ctx, (a, b) => f.process(x, a, b)); }
    });

  // Equalizer with any number of points: the SAME maths as the playback "FFT Equalizer" (hmp-eq-math.js: log-frequency axis, straight lines in dB
  // between points, gain bins of an FFT of size eqFftSize) applied by the same sqrt-Hann, 50 % overlap STFT. Zero phase, no filter ringing.
  // Frames sit on a grid of hop-size multiples counted from the start of the edited range (ctx.offset = where this piece starts inside the
  // range), so cutting a long sound into pieces gives bit-identical output to one pass. The output replaces the input in place.
  async function eqProcess(chs, sr, pts, ctx) {
    const M = g.HmpEqMath; if (!M) throw new Error('The equalizer maths is not loaded.');
    pts = M.cleanPoints(pts); if (!pts.some(p => Math.abs(p.db) > 1e-8)) return;
    const n = M.eqFftSize(sr), h = n >> 1, gain = M.eqBins(pts, n, sr), win = sqrtHann(n), L = chs[0].length, off = (ctx && ctx.offset) || 0, inv = 1 / n;
    const s0 = Math.ceil((off - n + 1) / h) * h, frames = Math.max(0, Math.ceil((off + L - s0) / h));
    const re = new Float64Array(n), im = new Float64Array(n), tail = new Float64Array(h);
    for (const x of chs) {
      tail.fill(0); let k = 0;
      for (let s = s0; s < off + L; s += h, k++) {
        const i0 = s - off;
        for (let i = 0; i < n; i++) { const j = i0 + i; re[i] = j >= 0 && j < L ? x[j] * win[i] : 0; }
        im.fill(0); fft(re, im, false);
        for (let b = 0; b <= h; b++) { const gv = gain[b]; re[b] *= gv; im[b] *= gv; if (b && b < h) { re[n - b] *= gv; im[n - b] *= gv; } }
        fft(re, im, true);
        for (let i = 0; i < h; i++) { const j = i0 + i, v = tail[i] + re[i] * inv * win[i]; if (j >= 0 && j < L) x[j] = v; tail[i] = re[i + h] * inv * win[i + h]; }
        if ((k & 63) === 63 && ctx && ctx.tick) await ctx.tick(k / frames);
      }
    }
  }
  add('eq', 'Filters & EQ', 'Equalizer', 'Shape the sound with a curve: click an empty spot to add a point, drag a point to move it, click a point to select it and press Delete (or Remove point) to remove it. It is the same equalizer as in Play Settings.',
    [{ id: 'points', label: 'Curve', type: 'eq', def: [], hint: '' }],
    async (chs, sr, p, ctx) => { await eqProcess(chs, sr, p.points, ctx); });
  const EQ_BANDS = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  add('geq', 'Filters & EQ', 'Graphic equalizer (10 bands)', 'Boost or cut ten frequency bands, like the sliders on a stereo equalizer.',
    EQ_BANDS.map((f, i) => P.num('b' + i, (f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz'), -24, 24, 0, { unit: 'dB', step: 0.5 })),
    async (chs, sr, p, ctx) => {
      const cs = []; EQ_BANDS.forEach((f, i) => { if (Math.abs(p['b' + i]) > 0.01 && f < sr * 0.45) cs.push(biquad('peaking', f, sr, 1.414, p['b' + i])); });
      if (!cs.length) return;
      for (const x of chs) { const f = cascade(cs); await eachSlice([x], ctx, (a, b) => f.process(x, a, b)); }
    }, { hidden: true }); // legacy: kept so old operations and presets still run; the visible effect is 'eq'
  const peq = [];
  for (let b = 1; b <= 4; b++) peq.push(P.sel('t' + b, 'Band ' + b + ' type', [['off', 'Off'], ['peaking', 'Bell'], ['lowshelf', 'Low shelf'], ['highshelf', 'High shelf'], ['lowpass', 'Low-pass'], ['highpass', 'High-pass'], ['notch', 'Notch']], b === 1 ? 'peaking' : 'off'),
    P.num('f' + b, 'Band ' + b + ' frequency (Hz)', 20, 20000, [100, 500, 2000, 8000][b - 1], { unit: 'Hz', step: 1 }),
    P.num('g' + b, 'Band ' + b + ' gain (dB)', -24, 24, 0, { unit: 'dB', step: 0.5 }), P.num('q' + b, 'Band ' + b + ' width (Q)', 0.1, 20, 1, { step: 0.05 }));
  add('peq', 'Filters & EQ', 'Parametric equalizer (4 bands)', 'Precise tone shaping: pick a frequency, how much to boost or cut, and how wide the change is. Includes shelves.',
    peq, async (chs, sr, p, ctx) => {
      const cs = []; for (let b = 1; b <= 4; b++) if (p['t' + b] !== 'off') cs.push(biquad(p['t' + b], p['f' + b], sr, p['q' + b], p['g' + b]));
      if (!cs.length) return;
      for (const x of chs) { const f = cascade(cs); await eachSlice([x], ctx, (a, b) => f.process(x, a, b)); }
    }, { hidden: true }); // legacy, see geq
  add('hum', 'Repair', 'Remove hum (50 / 60 Hz)', 'Remove mains hum and its harmonics with very narrow notch filters.',
    CV([P.sel('base', 'Mains frequency', [['50', '50 Hz (Europe, Asia)'], ['60', '60 Hz (Americas, Korea)']], '60'), P.num('harmonics', 'Harmonics to remove', 1, 12, 4, { step: 1 }), P.num('q', 'Narrowness (Q)', 5, 80, 30, { step: 1 })], ['q']),
    async (chs, sr, p, ctx) => {
      const hs = []; for (let h = 1; h <= p.harmonics; h++) if (+p.base * h < sr * 0.45) hs.push(+p.base * h);
      const mk = q => hs.map(f => biquad('notch', f, sr, q)), qF = vf(p, 'q', ctx, chs[0].length);
      if (qF.v) { const off = ctx.offset || 0; for (const x of chs) { const t = tvCascade(i => mk(qF(i)), off); await eachSlice([x], ctx, (a, b) => t.process(x, a, b)); } return; }
      const cs = mk(p.q);
      for (const x of chs) { const f = cascade(cs); await eachSlice([x], ctx, (a, b) => f.process(x, a, b)); }
    });

  // ---------------------------------------------------------------- DYNAMICS
  // Envelope follower with separate attack / release (linear domain), linked across channels.
  const pole = (ms, sr) => Math.exp(-1 / Math.max(1, sr * ms / 1000));   // one-pole smoothing coefficient for a time constant in ms (attack / release)
  function followerCoefs(sr, attackMs, releaseMs) { return [pole(attackMs, sr), pole(releaseMs, sr)]; }
  function compressorGainDb(levelDb, T, R, W) {
    const o = levelDb - T;
    if (2 * o < -W) return 0;
    if (2 * Math.abs(o) <= W) return (1 / R - 1) * (o + W / 2) * (o + W / 2) / (2 * W);
    return (1 / R - 1) * o;
  }
  add('compressor', 'Dynamics', 'Compressor', 'Make loud parts quieter so the overall sound is more even. Raise "Makeup gain" to make the result louder again.',
    CV([P.num('threshold', 'Threshold (dB)', -60, 0, -20, { unit: 'dB' }), P.num('ratio', 'Ratio (x : 1)', 1, 30, 4, { step: 0.1 }),
     P.num('attack', 'Attack (ms)', 0.1, 200, 5, { unit: 'ms' }), P.num('release', 'Release (ms)', 5, 2000, 120, { unit: 'ms' }),
     P.num('knee', 'Soft knee (dB)', 0, 24, 0, { unit: 'dB' }), P.num('makeup', 'Makeup gain (dB)', 0, 36, 0, { unit: 'dB' })], ['threshold', 'ratio', 'attack', 'release', 'knee', 'makeup']),
    async (chs, sr, p, ctx) => {
      // Peak detector = sliding maximum over 10 ms (exact peak for any tone >= 50 Hz, no ripple), static curve in dB,
      // then attack/release smoothing of the gain change in dB (so steady tones sit exactly on the static curve).
      let [ac, rc] = followerCoefs(sr, p.attack, p.release), mk = dbToLin(p.makeup); const n = chs[0].length, thF = vf(p, 'threshold', ctx, n), raF = vf(p, 'ratio', ctx, n), atF = vf(p, 'attack', ctx, n), reF = vf(p, 'release', ctx, n), knF = vf(p, 'knee', ctx, n), mkF = vf(p, 'makeup', ctx, n);
      const Wd = Math.max(1, Math.round(sr * 0.01)), dqi = new Int32Array(Wd + 1), dqv = new Float32Array(Wd + 1); let h = 0, t = 0, gdb = 0, pos = 0;
      const cap = Wd + 1;
      await eachSlice(chs, ctx, (a, b) => {
        for (let i = a; i < b; i++) {
          let v = 0; for (const x of chs) { const q = Math.abs(x[i]); if (q > v) v = q; }
          while (t > h && dqv[(t - 1) % cap] <= v) t--;
          dqv[t % cap] = v; dqi[t % cap] = pos; t++;
          while (dqi[h % cap] <= pos - Wd) h++;
          if (atF.v || reF.v) [ac, rc] = followerCoefs(sr, atF(i), reF(i));
          if (mkF.v) mk = dbToLin(mkF(i));
          const tgt = compressorGainDb(linToDb(dqv[h % cap]), thF(i), raF(i), knF(i));
          gdb = tgt < gdb ? ac * gdb + (1 - ac) * tgt : rc * gdb + (1 - rc) * tgt;
          const g = dbToLin(gdb) * mk;
          for (const x of chs) x[i] *= g;
          pos++;
        }
      });
    }, { analytic: compressorGainDb });

  add('limiter', 'Dynamics', 'Limiter', 'Stop the sound from ever going above a ceiling, with a short look-ahead so there is no harsh distortion.',
    CV([P.num('ceiling', 'Ceiling (dB)', -30, 0, -1, { unit: 'dB' }), P.num('lookahead', 'Look-ahead (ms)', 0.5, 20, 5, { unit: 'ms' }), P.num('release', 'Release (ms)', 5, 1000, 80, { unit: 'ms' }),
     P.num('gain', 'Input gain (dB)', 0, 30, 0, { unit: 'dB' })], ['ceiling', 'release', 'gain']),
    async (chs, sr, p, ctx) => {
      const n = chs[0].length, L = Math.max(1, Math.round(sr * p.lookahead / 1000)), ceil = dbToLin(p.ceiling), pre = dbToLin(p.gain);
      const ceF = vf(p, 'ceiling', ctx, n), gaF = vf(p, 'gain', ctx, n), reF = vf(p, 'release', ctx, n), ceAt = ceF.v ? i => dbToLin(ceF(i)) : null;
      if (gaF.v) { for (const x of chs) for (let i = 0; i < n; i++) x[i] *= dbToLin(gaF(i)); } else for (const x of chs) for (let i = 0; i < n; i++) x[i] *= pre;
      const gr = new Float32Array(n);
      for (let i = 0; i < n; i++) { let v = 0; for (const x of chs) { const t = Math.abs(x[i]); if (t > v) v = t; } const cl = ceAt ? ceAt(i) : ceil; gr[i] = v > cl ? cl / v : 1; }
      await ctx.tick(0.1);
      // sliding minimum over (2L-1) then moving average over (2L-1): result <= gr everywhere
      const W = 2 * L - 1, mn = new Float32Array(n), dq = new Int32Array(n + 1); let h = 0, t = 0;
      for (let i = 0; i < n + L - 1; i++) {
        if (i < n) { while (t > h && gr[dq[t - 1]] >= gr[i]) t--; dq[t++] = i; }
        const c = i - (L - 1); // centre
        while (t > h && dq[h] < c - (L - 1)) h++;
        if (c >= 0) mn[c] = gr[dq[h]];
      }
      await ctx.tick(0.4);
      const pre1 = new Float64Array(n + 1); for (let i = 0; i < n; i++) pre1[i + 1] = pre1[i] + mn[i];
      const rc = pole(p.release, sr); let r = 1;
      for (let i = 0; i < n; i++) {
        const lo = Math.max(0, i - (L - 1)), hi = Math.min(n, i + L);
        // average of window of mn, edges padded with 1
        const s = pre1[hi] - pre1[lo] + Math.max(0, L - 1 - i) * mn[0] + Math.max(0, i + L - n) * mn[n - 1];
        const gAvg = s / W;
        r = Math.min(gAvg, 1 - (1 - r) * (reF.v ? pole(reF(i), sr) : rc));
        const gg = Math.min(gAvg, r);
        for (const x of chs) x[i] *= gg;
        if ((i & 0xffff) === 0xffff) await ctx.tick(0.4 + 0.6 * i / n);
      }
      // safety net for rounding
      for (const x of chs) for (let i = 0; i < n; i++) { const cl = ceAt ? ceAt(i) : ceil; if (x[i] > cl) x[i] = cl; else if (x[i] < -cl) x[i] = -cl; }
    });

  add('gate', 'Dynamics', 'Noise gate / expander', 'Quiet the sound whenever it falls below a level, so background noise between words or notes disappears.',
    CV([P.num('threshold', 'Open above (dB)', -90, 0, -45, { unit: 'dB' }), P.num('range', 'Reduce by up to (dB)', 3, 90, 60, { unit: 'dB' }),
     P.num('ratio', 'Ratio (x : 1)', 1, 20, 8, { step: 0.5 }), P.num('attack', 'Attack (ms)', 0.1, 100, 2, { unit: 'ms' }),
     P.num('hold', 'Hold (ms)', 0, 1000, 50, { unit: 'ms' }), P.num('release', 'Release (ms)', 5, 2000, 150, { unit: 'ms' })], ['threshold', 'range', 'ratio', 'attack', 'hold', 'release']),
    async (chs, sr, p, ctx) => {
      let [dummy, rc] = followerCoefs(sr, 1, p.release), ac = pole(p.attack, sr), holdN = Math.round(sr * p.hold / 1000); const gn = chs[0].length, thF = vf(p, 'threshold', ctx, gn), rgF = vf(p, 'range', ctx, gn), raF = vf(p, 'ratio', ctx, gn), atF = vf(p, 'attack', ctx, gn), hoF = vf(p, 'hold', ctx, gn), reF = vf(p, 'release', ctx, gn);
      const detA = Math.exp(-1 / Math.max(1, sr * 0.002)), detR = Math.exp(-1 / Math.max(1, sr * 0.02));
      let env = 0, gain = 1, hold = 0;
      await eachSlice(chs, ctx, (a, b) => {
        for (let i = a; i < b; i++) {
          let v = 0; for (const x of chs) { const t = Math.abs(x[i]); if (t > v) v = t; }
          env = v > env ? detA * env + (1 - detA) * v : detR * env + (1 - detR) * v;
          if (atF.v) ac = pole(atF(i), sr); if (reF.v) rc = pole(reF(i), sr); if (hoF.v) holdN = Math.round(sr * hoF(i) / 1000);
          const ld = linToDb(env), th = thF(i); let targetDb = 0;
          if (ld < th) { hold = Math.max(0, hold - 1); if (hold > 0) targetDb = 0; else targetDb = -Math.min(rgF(i), (th - ld) * (raF(i) - 1)); }
          else hold = holdN;
          const tg = dbToLin(targetDb);
          gain = tg > gain ? ac * gain + (1 - ac) * tg : rc * gain + (1 - rc) * tg;
          for (const x of chs) x[i] *= gain;
        }
      });
    });
  // gain starts at 0 would mute the first ms: initialise from first sample instead (see wrapper below)

  // ---------------------------------------------------------------- TIME-BASED EFFECTS
  // Fractional delay line read with cubic interpolation.
  function makeDelay(maxSamples) {
    const size = 1 << Math.ceil(Math.log2(maxSamples + 8)), mask = size - 1, buf = new Float32Array(size); let w = 0;
    return { buf, write(v) { buf[w & mask] = v; w++; }, read(d) { const pos = w - 1 - d, i = Math.floor(pos), f = pos - i; return hermite(buf[(i - 1) & mask], buf[i & mask], buf[(i + 1) & mask], buf[(i + 2) & mask], f); } };
  }
  add('echo', 'Time effects', 'Echo / delay', 'Repeat the sound after a short wait, getting quieter each time.',
    CV([P.num('delay', 'Delay (ms)', 10, 2000, 350, { unit: 'ms', step: 1 }), P.num('feedback', 'Repeats (%)', 0, 95, 40, { unit: '%' }),
     P.num('mix', 'Echo level (%)', 0, 100, 50, { unit: '%' }), P.num('tail', 'Let echoes fade after the end (s)', 0, 10, 2, { unit: 's' }),
     P.curve('mixCurve', 'Echo level (%) over time', { min: 0, max: 100, unit: '%', base: 'mix', noun: 'mix' })], ['delay', 'feedback']),
    async (chs, sr, p, ctx) => {
      const n = chs[0].length, tailN = Math.round(p.tail * sr), total = n + tailN, D = Math.max(1, Math.round(p.delay * sr / 1000)), mixF = curveOf(p.mixCurve, ctx, n), eo = ctx.offset || 0;
      const dF = vf(p, 'delay', ctx, n), fbF = vf(p, 'feedback', ctx, n), maxD = dF.v ? Math.ceil(Math.max(p.delay, g.HmpCurve.maxY(p.delayCurve, 0)) * sr / 1000) + 8 : 0; // a delay curve reads the echo from a fractional delay line
      const out = chs.map(() => new Float32Array(total)), fb = p.feedback / 100, mix = p.mix / 100;
      for (let c = 0; c < chs.length; c++) {
        const mk = () => dF.v ? { dl: makeDelay(maxD) } : { buf: new Float32Array(D), w: 0 }, st = ctx.carry ? (ctx.carry[c] ||= mk()) : mk(), dl = st.dl, buf = st.buf, o = out[c], x = chs[c]; let w = st.w; // ctx.carry: state kept between chunks (long audio editor)
        for (let i = 0; i < total; i++) {
          const d = dl ? dl.read(Math.max(0, dF(i) * sr / 1000 - 1)) : buf[w], inp = i < n ? x[i] : 0, f = fbF.v ? fbF(i) / 100 : fb;
          if (dl) dl.write(inp + d * f); else { buf[w] = inp + d * f; if (++w === D) w = 0; }
          o[i] = inp + d * (mixF ? mixF(i + eo) / 100 : mix);
          if ((i & 0xffff) === 0xffff) await ctx.tick(i / total);
        }
        st.w = w;
      }
      return { data: out, length: n };
    });

  const COMB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], ALLP = [556, 441, 341, 225];
  add('reverb', 'Time effects', 'Reverb', 'Add the sound of a room or hall. Longer decay = bigger space.',
    CV([P.num('decay', 'Decay time (s)', 0.2, 12, 2, { unit: 's' }), P.num('damp', 'Soften the highs (%)', 0, 95, 30, { unit: '%' }),
     P.num('predelay', 'Pre-delay (ms)', 0, 200, 15, { unit: 'ms' }), P.num('mix', 'Reverb level (%)', 0, 100, 30, { unit: '%' }),
     P.num('tail', 'Let it ring after the end (s)', 0, 12, 2, { unit: 's' }),
     P.curve('mixCurve', 'Reverb level (%) over time', { min: 0, max: 100, unit: '%', base: 'mix', noun: 'mix' })], ['decay', 'damp', 'predelay']),
    async (chs, sr, p, ctx) => {
      const wetF = curveOf(p.mixCurve, ctx, chs[0].length), ro = ctx.offset || 0;
      const n = chs[0].length, tailN = Math.round(p.tail * sr), total = n + tailN, scale = sr / 44100, pre = Math.round(p.predelay * sr / 1000);
      const deF = vf(p, 'decay', ctx, n), daF = vf(p, 'damp', ctx, n), prF = vf(p, 'predelay', ctx, n), maxPre = prF.v ? Math.ceil(Math.max(p.predelay, g.HmpCurve.maxY(p.predelayCurve, 0)) * sr / 1000) + 2 : 0;
      const out = chs.map(() => new Float32Array(total)), damp = p.damp / 100, wet = p.mix / 100;
      for (let c = 0; c < chs.length; c++) {
        const spread = c * 23, mk = () => ({ combs: COMB.map(d => { const len = Math.max(8, Math.round((d + spread) * scale)); return { buf: new Float32Array(len), len, i: 0, st: 0, g: Math.pow(10, -3 * len / (sr * p.decay)) }; }),
          aps: ALLP.map(d => { const len = Math.max(4, Math.round((d + spread) * scale)); return { buf: new Float32Array(len), len, i: 0 }; }), dl: new Float32Array(pre + 1), dw: 0 });
        const S = ctx.carry ? (ctx.carry[c] ||= mk()) : mk(), combs = S.combs, aps = S.aps, x = chs[c], o = out[c], dl = S.dl; let dw = S.dw;
        if (prF.v && !S.pd) S.pd = makeDelay(maxPre + 8); const pd = prF.v ? S.pd : null; // a pre-delay curve uses a fractional delay line
        for (let i = 0; i < total; i++) {
          const dry = i < n ? x[i] : 0;
          let inp; if (pd) { pd.write(dry); inp = pd.read(Math.max(0, prF(i) * sr / 1000)); } else { dl[dw] = dry; inp = dl[(dw + 1) % dl.length]; dw = (dw + 1) % dl.length; }
          if (deF.v && (!S.gset || ((i + ro) & 31) === 0)) { S.gset = true; for (const cb of combs) cb.g = Math.pow(10, -3 * cb.len / (sr * Math.max(0.05, deF(i)))); } // comb feedback follows the decay curve (refreshed every 32 samples)
          const dm = daF.v ? daF(i) / 100 : damp;
          let s = 0;
          for (const cb of combs) { const y = cb.buf[cb.i]; cb.st = y * (1 - dm) + cb.st * dm; cb.buf[cb.i] = inp * 0.125 + cb.st * cb.g; if (++cb.i === cb.len) cb.i = 0; s += y; }
          for (const ap of aps) { const b = ap.buf[ap.i]; ap.buf[ap.i] = s + b * 0.5; s = b - s * 0.5; if (++ap.i === ap.len) ap.i = 0; }
          const w = wetF ? wetF(i + ro) / 100 : wet;
          o[i] = dry * (1 - w) + s * w * 2.2;
          if ((i & 0xffff) === 0xffff) await ctx.tick(i / total);
        }
        S.dw = dw;
      }
      return { data: out, length: n };
    });

  function modDelayEffect(kind) {
    return async (chs, sr, p, ctx) => {
      const mix = p.mix / 100, n = chs[0].length, mixF = kind === 'vibrato' ? null : curveOf(p.mixCurve, ctx, n), depF = curveOf(p.depthCurve, ctx, n);
      const rateF = vf(p, 'rate', ctx, n), delF = kind === 'vibrato' ? null : vf(p, 'delay', ctx, n), fbF = kind === 'flanger' ? vf(p, 'feedback', ctx, n) : null;
      for (let c = 0; c < chs.length; c++) {
        const base = kind === 'chorus' ? p.delay : kind === 'flanger' ? p.delay : p.depth + 1; // ms
        const depth = p.depth, depMax = depF ? Math.max(depth, g.HmpCurve.maxY(p.depthCurve, 0)) : depth, baseMax = delF && delF.v ? Math.max(base, g.HmpCurve.maxY(p.delayCurve, 0)) : base;
        const maxD = Math.ceil((baseMax + depMax + (kind === 'vibrato' ? depMax - depth : 0) + 2) * sr / 1000) + 8, dl = makeDelay(maxD), x = chs[c];
        const ph = c * Math.PI / 2, fb = (p.feedback || 0) / 100, off = ctx.offset || 0, S = ctx.carry ? (ctx.carry[c] ||= { dl, last: 0 }) : { dl, last: 0 }; let last = S.last; const dl2 = S.dl, adv = rateF.v ? lfoAdvance(rateF, sr, S) : null;
        for (let i = 0; i < n; i++) {
          const lfo = 0.5 + 0.5 * Math.sin((adv ? TAU * adv(i) : TAU * p.rate * (i + off) / sr) + ph);
          const dep = depF ? Math.max(0, depF(i + off)) : depth, bs = depF && kind === 'vibrato' ? dep + 1 : delF && delF.v ? delF(i) : base, mx = mixF ? mixF(i + off) / 100 : mix, fbv = fbF && fbF.v ? fbF(i) / 100 : fb;
          const d = (bs - (kind === 'chorus' ? dep * 0.5 : 0) + dep * lfo) * sr / 1000;
          dl2.write(x[i] + last * fbv);
          const wet = dl2.read(Math.max(1, d)); last = wet;
          x[i] = kind === 'vibrato' ? wet : kind === 'chorus' ? x[i] * (1 - mx) + wet * mx : (x[i] + wet * mx) / (1 + mx);
          if ((i & 0xffff) === 0xffff) await ctx.tick(i / n);
        }
        S.last = last;
      }
    };
  }
  add('chorus', 'Time effects', 'Chorus', 'Thicken the sound so it seems played by several voices.',
    CV([P.num('rate', 'Speed (Hz)', 0.05, 10, 0.8, { unit: 'Hz', step: 0.05 }), P.num('depth', 'Depth (ms)', 0.5, 15, 4, { unit: 'ms' }), P.num('delay', 'Base delay (ms)', 5, 40, 20, { unit: 'ms' }), P.num('mix', 'Effect level (%)', 0, 100, 50, { unit: '%' }),
     P.curve('mixCurve', 'Effect level (%) over time', { min: 0, max: 100, unit: '%', base: 'mix', noun: 'mix' }), P.curve('depthCurve', 'Depth (ms) over time', { min: 0.5, max: 15, unit: 'ms', base: 'depth', noun: 'depth' })], ['rate', 'delay']),
    modDelayEffect('chorus'));
  add('flanger', 'Time effects', 'Flanger', 'A sweeping, jet-plane whoosh.',
    CV([P.num('rate', 'Speed (Hz)', 0.05, 10, 0.3, { unit: 'Hz', step: 0.05 }), P.num('depth', 'Depth (ms)', 0.2, 8, 3, { unit: 'ms' }), P.num('delay', 'Base delay (ms)', 0.1, 10, 1, { unit: 'ms', step: 0.1 }),
     P.num('feedback', 'Resonance (%)', 0, 90, 40, { unit: '%' }), P.num('mix', 'Effect level (%)', 0, 100, 50, { unit: '%' }),
     P.curve('mixCurve', 'Effect level (%) over time', { min: 0, max: 100, unit: '%', base: 'mix', noun: 'mix' }), P.curve('depthCurve', 'Depth (ms) over time', { min: 0.2, max: 8, unit: 'ms', base: 'depth', noun: 'depth' })], ['rate', 'delay', 'feedback']),
    modDelayEffect('flanger'));
  add('vibrato', 'Time effects', 'Vibrato', 'Make the pitch wobble up and down, like a singer or a violin.',
    CV([P.num('rate', 'Speed (Hz)', 0.5, 15, 5.5, { unit: 'Hz', step: 0.1 }), P.num('depth', 'Depth (ms)', 0.1, 6, 1.5, { unit: 'ms', step: 0.1 }), P.num('mix', 'Effect level (%)', 100, 100, 100, { unit: '%' }),
     P.curve('depthCurve', 'Depth (ms) over time', { min: 0.1, max: 6, unit: 'ms', base: 'depth', noun: 'depth' })], ['rate']),
    modDelayEffect('vibrato'));
  add('tremolo', 'Time effects', 'Tremolo', 'Make the volume pulse up and down.',
    CV([P.num('rate', 'Speed (Hz)', 0.1, 30, 5, { unit: 'Hz', step: 0.1 }), P.num('depth', 'Depth (%)', 0, 100, 60, { unit: '%' }),
     P.curve('depthCurve', 'Depth (%) over time', { min: 0, max: 100, unit: '%', base: 'depth', noun: 'depth' })], ['rate']),
    async (chs, sr, p, ctx) => {
      const d = p.depth / 100, df = curveOf(p.depthCurve, ctx, chs[0].length), rf = vf(p, 'rate', ctx, chs[0].length), S = ctx.carry ? (ctx.carry.trem ||= {}) : {}, adv = rf.v ? lfoAdvance(rf, sr, S) : null;
      await eachSlice(chs, ctx, (a, b) => { const o = ctx.offset || 0;
        if (df || adv) { for (let i = a; i < b; i++) { const dd = df ? df(i + o) / 100 : d, k = 1 - dd * 0.5 * (1 - Math.cos(adv ? TAU * adv(i) : TAU * p.rate * (i + o) / sr)); for (const x of chs) x[i] *= k; } return; }
        for (const x of chs) for (let i = a; i < b; i++) x[i] *= 1 - d * 0.5 * (1 - Math.cos(TAU * p.rate * (i + o) / sr)); });
    });
  add('phaser', 'Time effects', 'Phaser', 'A swirling, watery sweep.',
    CV([P.num('rate', 'Speed (Hz)', 0.05, 10, 0.5, { unit: 'Hz', step: 0.05 }), P.num('stages', 'Stages', 2, 12, 6, { step: 2 }), P.num('minf', 'Lowest sweep (Hz)', 100, 2000, 300, { unit: 'Hz', step: 10 }), P.num('maxf', 'Highest sweep (Hz)', 500, 8000, 3000, { unit: 'Hz', step: 10 }),
     P.num('feedback', 'Resonance (%)', 0, 90, 50, { unit: '%' }), P.num('mix', 'Effect level (%)', 0, 100, 50, { unit: '%' })], ['rate', 'minf', 'maxf', 'feedback', 'mix']),
    async (chs, sr, p, ctx) => {
      const n = chs[0].length, st = Math.round(p.stages), mix = p.mix / 100, fb = p.feedback / 100, lo = Math.log(p.minf), hi = Math.log(Math.max(p.maxf, p.minf + 1));
      const rateF = vf(p, 'rate', ctx, n), loF = vf(p, 'minf', ctx, n), hiF = vf(p, 'maxf', ctx, n), fbF = vf(p, 'feedback', ctx, n), mxF = vf(p, 'mix', ctx, n);
      for (let c = 0; c < chs.length; c++) {
        const x = chs[c], off = ctx.offset || 0, S = ctx.carry ? (ctx.carry[c] ||= { zs: new Float64Array(st), last: 0 }) : { zs: new Float64Array(st), last: 0 }, zs = S.zs; let last = S.last; const adv = rateF.v ? lfoAdvance(rateF, sr, S) : null;
        for (let i = 0; i < n; i++) {
          const mnf = loF(i), l0 = loF.v ? Math.log(mnf) : lo, h0 = loF.v || hiF.v ? Math.log(Math.max(hiF(i), mnf + 1)) : hi, fbv = fbF.v ? fbF(i) / 100 : fb, mxv = mxF.v ? mxF(i) / 100 : mix;
          const f = Math.exp(l0 + (h0 - l0) * (0.5 + 0.5 * Math.sin((adv ? TAU * adv(i) : TAU * p.rate * (i + off) / sr) + c * 1.0))), tn = Math.tan(Math.PI * Math.min(f, sr * 0.45) / sr), a = (tn - 1) / (tn + 1);
          let v = x[i] + last * fbv;
          for (let s = 0; s < st; s++) { const y = a * v + zs[s]; zs[s] = v - a * y; v = y; }
          last = v; x[i] = x[i] * (1 - mxv * 0.5) + v * mxv * 0.5;
          if ((i & 0xffff) === 0xffff) await ctx.tick(i / n);
        }
        S.last = last;
      }
    });
  add('wah', 'Time effects', 'Wah-wah', 'A "wow-wow" tone sweep, like a guitar wah pedal.',
    CV([P.num('rate', 'Speed (Hz)', 0.1, 10, 1.5, { unit: 'Hz', step: 0.1 }), P.num('minf', 'Lowest (Hz)', 200, 1500, 400, { unit: 'Hz', step: 10 }), P.num('maxf', 'Highest (Hz)', 800, 5000, 2200, { unit: 'Hz', step: 10 }), P.num('q', 'Sharpness (Q)', 0.5, 10, 3, { step: 0.1 }), P.num('mix', 'Effect level (%)', 0, 100, 80, { unit: '%' })], ['rate', 'minf', 'maxf', 'q', 'mix']),
    async (chs, sr, p, ctx) => {
      const n = chs[0].length, q = 1 / p.q, mix = p.mix / 100, lo = Math.log(p.minf), hi = Math.log(Math.max(p.maxf, p.minf + 1));
      const rateF = vf(p, 'rate', ctx, n), loF = vf(p, 'minf', ctx, n), hiF = vf(p, 'maxf', ctx, n), qF = vf(p, 'q', ctx, n), mxF = vf(p, 'mix', ctx, n);
      for (let c = 0; c < chs.length; c++) {
        const x = chs[c], off = ctx.offset || 0, S = ctx.carry ? (ctx.carry[c] ||= { lowS: 0, bandS: 0 }) : { lowS: 0, bandS: 0 }; let lowS = S.lowS, bandS = S.bandS; const adv = rateF.v ? lfoAdvance(rateF, sr, S) : null;
        for (let i = 0; i < n; i++) {
          const mnf = loF(i), l0 = loF.v ? Math.log(mnf) : lo, h0 = loF.v || hiF.v ? Math.log(Math.max(hiF(i), mnf + 1)) : hi, qv = qF.v ? 1 / qF(i) : q, mxv = mxF.v ? mxF(i) / 100 : mix;
          const f = Math.exp(l0 + (h0 - l0) * (0.5 + 0.5 * Math.sin(adv ? TAU * adv(i) : TAU * p.rate * (i + off) / sr))), F = 2 * Math.sin(Math.PI * f / sr);
          const hp = x[i] - lowS - qv * bandS; bandS += F * hp; lowS += F * bandS;
          x[i] = x[i] * (1 - mxv) + bandS * mxv * 1.5;
          if ((i & 0xffff) === 0xffff) await ctx.tick(i / n);
        }
        S.lowS = lowS; S.bandS = bandS;
      }
    });
  add('distortion', 'Time effects', 'Distortion / overdrive', 'Add grit and crunch. Soft = warm tube-like, Hard = fuzzy, Crush = lo-fi digital.',
    CV([P.sel('shape', 'Style', [['soft', 'Soft (warm)'], ['hard', 'Hard clip'], ['fold', 'Wave fold'], ['crush', 'Bit crush']], 'soft'), P.num('drive', 'Drive (dB)', 0, 40, 12, { unit: 'dB' }),
     P.num('bits', 'Crush: bits', 2, 16, 8, { step: 1 }), P.num('level', 'Output level (dB)', -30, 6, -6, { unit: 'dB' }), P.num('mix', 'Effect level (%)', 0, 100, 100, { unit: '%' })], ['drive', 'bits', 'level', 'mix']),
    async (chs, sr, p, ctx) => {
      const k0 = dbToLin(p.drive), lv0 = dbToLin(p.level), mix0 = p.mix / 100, steps0 = Math.pow(2, p.bits - 1), norm0 = Math.tanh(k0), n = chs[0].length;
      const drF = vf(p, 'drive', ctx, n), lvF = vf(p, 'level', ctx, n), mxF = vf(p, 'mix', ctx, n), btF = vf(p, 'bits', ctx, n);
      await eachSlice(chs, ctx, (a, b) => { for (const x of chs) for (let i = a; i < b; i++) {
        const k = drF.v ? dbToLin(drF(i)) : k0, norm = drF.v ? Math.tanh(k) : norm0, lv = lvF.v ? dbToLin(lvF(i)) : lv0, mix = mxF.v ? mxF(i) / 100 : mix0, steps = btF.v ? Math.pow(2, Math.round(btF(i)) - 1) : steps0;
        const v = x[i] * k; let y;
        if (p.shape === 'soft') y = Math.tanh(v) / (norm || 1);
        else if (p.shape === 'hard') y = clamp(v, -1, 1);
        else if (p.shape === 'fold') { y = v; while (y > 1 || y < -1) y = y > 1 ? 2 - y : -2 - y; }
        else y = Math.round(clamp(x[i], -1, 1) * steps) / steps;
        x[i] = (x[i] * (1 - mix) + y * mix) * lv;
      } });
    });


  // ---------------------------------------------------------------- LENGTH-CHANGING EDITS
  add('silence', 'Edit', 'Silence', 'Replace the selection with silence (the length stays the same).', [],
    async (chs) => { for (const x of chs) x.fill(0); });

  // Detect silent spans: runs of >= minLen consecutive samples where every channel is within the threshold.
  function findSilence(chs, thresholdLin, minLen) {
    const n = chs[0].length, spans = []; let start = -1;
    for (let i = 0; i <= n; i++) {
      let quiet = i < n;
      if (quiet) for (const x of chs) if (Math.abs(x[i]) > thresholdLin) { quiet = false; break; }
      if (quiet) { if (start < 0) start = i; }
      else if (start >= 0) { if (i - start >= minLen) spans.push([start, i]); start = -1; }
    }
    return spans;
  }
  add('truncateSilence', 'Repair', 'Truncate silence', 'Shorten long quiet gaps so they last no longer than you choose (great for speech and recordings).',
    [P.num('threshold', 'Counts as silence below (dB)', -90, -10, -50, { unit: 'dB' }), P.num('minlen', 'Only gaps longer than (ms)', 10, 5000, 300, { unit: 'ms', step: 1 }),
     P.num('keep', 'Shorten each gap to (ms)', 0, 2000, 100, { unit: 'ms', step: 1 })],
    async (chs, sr, p, ctx) => {
      const minLen = Math.round(p.minlen * sr / 1000), keep = Math.min(Math.round(p.keep * sr / 1000), minLen);
      const spans = findSilence(chs, dbToLin(p.threshold), minLen);
      await ctx.tick(0.3);
      const n = chs[0].length; let total = n;
      const cuts = spans.filter(([a, b]) => b - a > keep).map(([a, b]) => { const rem = b - a - keep, front = Math.floor(keep / 2); total -= rem; return [a + front, a + front + rem]; });
      const out = chs.map(() => new Float32Array(total)); let r = 0, w = 0;
      for (const [a, b] of cuts.concat([[n, n]])) { for (let c = 0; c < chs.length; c++) out[c].set(chs[c].subarray(r, a), w); w += a - r; r = b; }
      ctx.removed = n - total; ctx.regions = cuts.length;
      return out;
    });
  add('detectSilence', 'Analyze', 'Find silences and add markers', 'Put a marker at the middle of every quiet gap so you can see or jump to them. Does not change the sound.',
    [P.num('threshold', 'Counts as silence below (dB)', -90, -10, -50, { unit: 'dB' }), P.num('minlen', 'Only gaps longer than (ms)', 10, 5000, 500, { unit: 'ms', step: 1 })],
    async (chs, sr, p, ctx) => {
      const spans = findSilence(chs, dbToLin(p.threshold), Math.round(p.minlen * sr / 1000));
      ctx.markers = spans.map(([a, b], i) => ({ pos: Math.round((a + b) / 2), label: 'Silence ' + (i + 1) }));
      ctx.noChange = true;
    });

  // ---------------------------------------------------------------- REPAIR
  add('duck', 'Dynamics', 'Ducking (lower the music when the voice is loud)', 'Lower the volume by a set amount while the trigger sound in the same file is louder than the trigger level, then bring it back smoothly. For a voice on the left and music on the right, trigger on "Left" and lower "The other channels". With "All channels" everything is lowered while the sound is loud.',
    CV([P.sel('trigger', 'Trigger sound', [['mix', 'All channels'], ['left', 'Left channel'], ['right', 'Right channel']], 'mix'), P.sel('target', 'Lower', [['all', 'All channels'], ['others', 'The other channels (not the trigger)']], 'all'),
     P.num('threshold', 'Trigger level (dB)', -80, 0, -30, { unit: 'dB' }), P.num('amount', 'Lower by (dB)', 0, 60, 12, { unit: 'dB' }),
     P.num('attack', 'Lower within (ms)', 1, 1000, 30, { unit: 'ms' }), P.num('hold', 'Keep lowered for at least (ms)', 0, 3000, 400, { unit: 'ms' }), P.num('release', 'Come back within (ms)', 10, 5000, 600, { unit: 'ms' })], ['threshold', 'amount', 'attack', 'hold', 'release']),
    async (chs, sr, p, ctx) => {
      const n = chs[0].length, nc = chs.length, S = ctx.carry ? (ctx.carry.duck ||= { env: 0, g: 0, hold: 0, gain: 1 }) : { env: 0, g: 0, hold: 0, gain: 1 };
      const thF = vf(p, 'threshold', ctx, n), amF = vf(p, 'amount', ctx, n), atF = vf(p, 'attack', ctx, n), hoF = vf(p, 'hold', ctx, n), reF = vf(p, 'release', ctx, n);
      let thr = dbToLin(p.threshold), aC = 1 - Math.exp(-1 / (Math.max(1, p.attack) * 0.001 * sr)), rC = 1 - Math.exp(-1 / (Math.max(1, p.release) * 0.001 * sr)), dec = Math.exp(-1 / (0.005 * sr)), holdN = Math.round(p.hold * sr / 1000), amt = -p.amount;
      const trig = p.trigger === 'left' ? [0] : p.trigger === 'right' ? [nc - 1] : chs.map((_, c) => c), tset = new Set(trig);
      const tgt = p.target === 'others' && p.trigger !== 'mix' && nc > 1 ? chs.map((_, c) => c).filter(c => !tset.has(c)) : chs.map((_, c) => c);
      let { env, g, hold, gain } = S;
      for (let i = 0; i < n; i++) {
        if (thF.v) thr = dbToLin(thF(i)); if (amF.v) amt = -amF(i); if (hoF.v) holdN = Math.round(hoF(i) * sr / 1000);
        if (atF.v) aC = 1 - Math.exp(-1 / (Math.max(1, atF(i)) * 0.001 * sr)); if (reF.v) rC = 1 - Math.exp(-1 / (Math.max(1, reF(i)) * 0.001 * sr));
        let lv = 0; for (let k = 0; k < trig.length; k++) { const v = chs[trig[k]][i], av = v < 0 ? -v : v; if (av > lv) lv = av; }
        env = lv > env ? lv : env * dec;
        if (env > thr) hold = holdN; else if (hold > 0) hold--;
        const target = env > thr || hold > 0 ? amt : 0;
        if (g !== target) { g += (target - g) * (target < g ? aC : rC); if (Math.abs(target - g) < 1e-4) g = target; gain = Math.pow(10, g / 20); }
        if (gain !== 1) for (let k = 0; k < tgt.length; k++) chs[tgt[k]][i] *= gain;
        if ((i & 0xffff) === 0xffff) await ctx.tick(i / n);
      }
      S.env = env; S.g = g; S.hold = hold; S.gain = gain;
    });
  add('declick', 'Repair', 'Remove clicks and pops', 'Find short sharp crackles (vinyl pops, mouth clicks, digital glitches) and smooth them over.',
    CV([P.num('sens', 'Sensitivity (1 gentle … 10 aggressive)', 1, 10, 6, { step: 0.5 }), P.num('maxlen', 'Longest click to fix (samples)', 2, 200, 40, { unit: '', step: 1 })], ['sens', 'maxlen']),
    async (chs, sr, p, ctx) => {
      const thr = 14 - p.sens, win = Math.max(256, Math.round(sr / 40)), seF = vf(p, 'sens', ctx, chs[0].length), mlF = vf(p, 'maxlen', ctx, chs[0].length); let count = 0;
      for (const x of chs) {
        const n = x.length, r = new Float32Array(n);
        for (let i = 2; i < n; i++) r[i] = x[i] - 2 * x[i - 1] + x[i - 2];
        // local scale = mean |r| in a window (robust enough: clicks are rare)
        const pre = new Float64Array(n + 1); for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + Math.abs(r[i]);
        const flagged = new Uint8Array(n);
        for (let i = 2; i < n; i++) {
          const lo = Math.max(0, i - win), hi = Math.min(n, i + win), mean = (pre[hi] - pre[lo]) / (hi - lo);
          if (Math.abs(r[i]) > (seF.v ? 14 - seF(i) : thr) * Math.max(mean, 1e-4)) { flagged[i] = 1; flagged[i - 1] = 1; flagged[i - 2] = 1; }
        }
        let i = 0;
        while (i < n) {
          if (!flagged[i]) { i++; continue; }
          let j = i; while (j < n && flagged[j]) j++;
          const a = Math.max(0, i - 1), b = Math.min(n, j + 1);
          if (b - a <= (mlF.v ? mlF(a) : p.maxlen) && a > 0 && b < n) { repairRun(x, a, b); count++; }
          i = j + 1;
          if ((i & 0x3ffff) === 0) await ctx.tick(i / n);
        }
      }
      ctx.repaired = count;
    });
  add('declip', 'Repair', 'Repair clipped peaks', 'Rebuild the flattened tops of waveforms that were recorded too loud.',
    CV([P.num('level', 'Clipping level (% of the highest peak)', 80, 100, 99, { unit: '%', step: 0.5 }), P.num('reduce', 'Lower the result by (dB)', 0, 12, 3, { unit: 'dB' })], ['level', 'reduce']),
    async (chs, sr, p, ctx) => {
      const peak = peakOf(chs); if (peak <= 0) return;
      const lim = peak * p.level / 100, k = dbToLin(-p.reduce), lvF = vf(p, 'level', ctx, chs[0].length), rdF = vf(p, 'reduce', ctx, chs[0].length), limAt = i => lvF.v ? peak * lvF(i) / 100 : lim; let count = 0;
      for (const x of chs) {
        const n = x.length; let i = 0;
        while (i < n) {
          if (Math.abs(x[i]) < limAt(i)) { i++; continue; }
          const sgn = Math.sign(x[i]); let j = i; while (j < n && Math.abs(x[j]) >= limAt(j) && Math.sign(x[j]) === sgn) j++;
          if (j - i >= 2 && j - i < sr / 200 && i > 1 && j < n - 1) {
            // cubic through two samples on each side, using slopes, then enforce at least the clip level
            const a = i - 1, b = j, y0 = x[a - 1], y1 = x[a], y2 = x[b], y3 = x[Math.min(n - 1, b + 1)], span = b - a;
            const m0 = (y1 - y0), m1 = (y3 - y2);
            for (let q = i; q < j; q++) {
              const t = (q - a) / span, h00 = 2 * t * t * t - 3 * t * t + 1, h10 = t * t * t - 2 * t * t + t, h01 = -2 * t * t * t + 3 * t * t, h11 = t * t * t - t * t;
              const v = h00 * y1 + h10 * span * m0 + h01 * y2 + h11 * span * m1;
              x[q] = sgn > 0 ? Math.max(v, x[q]) : Math.min(v, x[q]);
            }
            count++;
          }
          i = j + 1;
        }
        for (let q = 0; q < n; q++) x[q] *= rdF.v ? dbToLin(-rdF(q)) : k;
      }
      ctx.repaired = count;
    });
  add('noiseReduce', 'Repair', 'Noise reduction', 'Remove steady background noise (hiss, fans, hum). First select a quiet part that contains only the noise and press "Learn noise", then select the sound and apply.',
    CV([P.num('reduction', 'Noise reduction (dB)', 3, 60, 18, { unit: 'dB' }), P.num('sens', 'Sensitivity (0 gentle … 10 strong)', 0, 10, 5, { step: 0.5 }), P.num('smooth', 'Smoothing (%)', 0, 100, 50, { unit: '%' }), P.bool('residue', 'Listen to what is removed', false)], ['reduction', 'sens', 'smooth']),
    async (chs, sr, p, ctx) => {
      if (!ctx.profile) throw new Error('First select a section with only background noise and press "Learn noise".');
      const size = fftSizeFor(sr), nb = size / 2 + 1, floorG = dbToLin(-p.reduction), alpha = 1 + p.sens * 0.35, relG = Math.exp(-1 / ((sr * 0.06) / (size / 4)));
      const rdF = vf(p, 'reduction', ctx, chs[0].length), seF = vf(p, 'sens', ctx, chs[0].length), smF = vf(p, 'smooth', ctx, chs[0].length);
      for (let c = 0; c < chs.length; c++) {
        const prof = ctx.profile.mags[Math.min(c, ctx.profile.mags.length - 1)], x = chs[c], orig = p.residue ? x.slice() : null;
        if (ctx.profile.size !== size) throw new Error('The noise sample was taken at a different sample rate. Learn the noise again.');
        const gPrev = new Float64Array(nb).fill(1), g = new Float64Array(nb);
        const out = await stftProcess(x, size, (re, im, fr) => {
          const ci = Math.max(0, -(size - size / 4) + fr * (size / 4) + size / 2), fl = rdF.v ? dbToLin(-rdF(ci)) : floorG, al = seF.v ? 1 + seF(ci) * 0.35 : alpha; // curve values at the centre of this frame
          for (let k = 0; k < nb; k++) { const m = Math.hypot(re[k], im[k]) + 1e-20; g[k] = Math.max(fl, 1 - al * prof[k] / m); }
          const s = (smF.v ? smF(ci) : p.smooth) / 100;
          for (let k = 0; k < nb; k++) {
            let v = g[k]; if (s > 0 && k > 0 && k < nb - 1) v = g[k] * (1 - s * 0.5) + (g[k - 1] + g[k + 1]) * 0.25 * s;
            v = Math.max(v, gPrev[k] * (s > 0 ? relG : 0)); gPrev[k] = v; g[k] = v;
          }
          for (let k = 0; k < nb; k++) { re[k] *= g[k]; im[k] *= g[k]; if (k > 0 && k < size / 2) { re[size - k] *= g[k]; im[size - k] *= g[k]; } }
        }, ctx, c);
        if (orig) for (let i = 0; i < x.length; i++) x[i] = orig[i] - out[i]; else x.set(out);
      }
    });
  // Learn a profile: mean magnitude per FFT bin over the region (per channel).
  async function learnNoise(chs, sr, ctx) {
    const size = fftSizeFor(sr), nb = size / 2 + 1, hop = size / 4, win = sqrtHann(size), re = new Float64Array(size), im = new Float64Array(size), mags = [];
    for (const x of chs) {
      const acc = new Float64Array(nb); let frames = 0;
      for (let pos = 0; pos + size <= x.length; pos += hop) {
        for (let i = 0; i < size; i++) { re[i] = x[pos + i] * win[i]; im[i] = 0; }
        fft(re, im); for (let k = 0; k < nb; k++) acc[k] += Math.hypot(re[k], im[k]); frames++;
      }
      if (!frames) throw new Error('That selection is too short. Choose at least ' + (size / sr * 1000 | 0) + ' ms of pure noise.');
      mags.push(Float32Array.from(acc, v => v / frames));
      await ctx.tick(0.5);
    }
    return { size, mags, sampleRate: sr };
  }

  // ---------------------------------------------------------------- SPECTRAL EDIT
  add('spectralEdit', 'Spectral', 'Spectral edit (time + frequency box)', 'Reduce or remove sound inside a rectangle of time and pitch, for example one whistle, hum or chirp, without touching the rest.',
    [P.num('f1', 'Lowest frequency (Hz)', 20, 24000, 1000, { unit: 'Hz', step: 1 }), P.num('f2', 'Highest frequency (Hz)', 20, 24000, 3000, { unit: 'Hz', step: 1 }),
     P.num('db', 'Change (dB, -120 = remove)', -120, 24, -60, { unit: 'dB' })],
    async (chs, sr, p, ctx) => {
      const size = 4096, nb = size / 2 + 1, bin = sr / size, k1 = Math.max(0, Math.floor(Math.min(p.f1, p.f2) / bin)), k2 = Math.min(nb - 1, Math.ceil(Math.max(p.f1, p.f2) / bin));
      const g = dbToLin(p.db), edge = 2; // soften the box edges over 2 bins
      for (let c = 0; c < chs.length; c++) {
        const out = await stftProcess(chs[c], size, (re, im) => {
          for (let k = Math.max(0, k1 - edge); k <= Math.min(nb - 1, k2 + edge); k++) {
            const w = k < k1 ? (k - (k1 - edge) + 1) / (edge + 1) : k > k2 ? ((k2 + edge) - k + 1) / (edge + 1) : 1, gg = 1 + (g - 1) * w;
            re[k] *= gg; im[k] *= gg; if (k > 0 && k < size / 2) { re[size - k] *= gg; im[size - k] *= gg; }
          }
        }, ctx, c);
        chs[c].set(out);
      }
    });

  // ---------------------------------------------------------------- SPEED / PITCH (existing HMPMediaStretch, public API only)
  // Time-varying speed / pitch. warpPlan returns null when no curve is drawn (the fixed setting is used, exactly as before); otherwise an object that maps OUTPUT
  // samples to the source: pos(o) = source sample (fractional) read for output sample o, speed(o) = source samples per output sample there, ratio(o) = pitch ratio,
  // frames = output length. The speed curve is a function of the position along the ORIGINAL selection (x = 0..1), so the output length is the integral of 1 / speed.
  // The table has one entry per WSTEP source samples, so memory stays tiny for long sounds.
  const WSTEP = 1024, WMAX = 65536;
  function warpPlan(kind, p, N) {
    const C = g.HmpCurve; if (C && EFFECTS[kind]) p = clampParams(EFFECTS[kind].params, p); // same range limits as the effect itself (speed / tempo 25-400 %)
    const ST = Math.max(WSTEP, Math.ceil(N / WMAX)), has = a => Array.isArray(a) && a.length > 0, pitch = kind === 'pitch';
    if (!C || !(pitch ? has(p.semitonesCurve) || has(p.centsCurve) : has(p.percentCurve))) return null;
    const den = Math.max(1, N - 1), ev = a => has(a) ? C.evaluator(a) : null, spF = pitch ? null : ev(p.percentCurve), semF = pitch ? ev(p.semitonesCurve) : null, cenF = pitch ? ev(p.centsCurve) : null;
    const M = pitch ? 0 : Math.ceil(N / ST), cum = pitch ? null : new Float64Array(M + 1);
    if (cum) for (let k = 0; k < M; k++) { const a = k * ST, b = Math.min(N, a + ST); cum[k + 1] = cum[k] + (b - a) / Math.max(0.01, spF((a + b) / 2 / den) / 100); }
    const frames = cum ? Math.max(1, Math.round(cum[M])) : N; let k = 0;
    const seg = o => { if (!(cum[k] <= o && o < cum[k + 1])) { let lo = 0, hi = M - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= o) lo = m; else hi = m - 1; } k = lo; } return k; };
    const speed = o => { if (!cum) return 1; const s = seg(Math.max(0, Math.min(o, cum[M] - 1e-9))); return (Math.min(N, (s + 1) * ST) - s * ST) / Math.max(1e-9, cum[s + 1] - cum[s]); };
    const pos = o => { if (!cum) return o; if (o <= 0) return 0; if (o >= cum[M]) return N; const s = seg(o); return s * ST + (o - cum[s]) * speed(o); };
    const semis = s => (semF ? semF(s / den) : p.semitones) + (cenF ? cenF(s / den) : p.cents) / 100, ratio = pitch ? o => Math.pow(2, semis(pos(o)) / 12) : () => 1;
    const maxSemi = pitch ? (has(p.semitonesCurve) ? C.maxY(p.semitonesCurve, -Infinity) : p.semitones) + (has(p.centsCurve) ? C.maxY(p.centsCurve, -Infinity) : p.cents) / 100 : 0;
    // the stretch engine's `timing` for output samples o0 .. o0 + n, reading a source window that starts at sample wlo
    return { frames, tableSize: cum ? cum.length : 0, pos, speed, ratio, maxRatio: Math.pow(2, maxSemi / 12), timing: (o0, wlo, n) => ({ frames: n, pitch: c => ratio(o0 + c), position: c => pos(o0 + c) - wlo }) };
  }
  function stretchRun(chs, sr, speed, semitones, ctx, plan) {
    const S = g.HMPMediaStretch; if (!S) throw new Error('The time-stretch engine is not loaded.');
    return (async () => {
      const st = plan ? new S(chs, sr, 0, 1, 0, plan.timing(0, 0, plan.frames)) : new S(chs, sr, 0, speed, semitones), total = st.total, out = chs.map(() => new Float32Array(total)); let done = 0;
      while (done < total) { const cnt = Math.min(1 << 14, total - done), blk = st.read(cnt); for (let c = 0; c < out.length; c++) out[c].set(blk[c], done); done += cnt; await ctx.tick(done / total); }
      return out;
    })();
  }
  add('pitch', 'Pitch & speed', 'Change pitch (keep length)', 'Make the sound higher or lower without changing how long it lasts. 12 semitones = one octave.',
    CV([P.num('semitones', 'Semitones', -24, 24, 2, { step: 0.01 }), P.num('cents', 'Fine tune (cents)', -100, 100, 0, { step: 1 })], ['semitones', 'cents']),
    async (chs, sr, p, ctx) => stretchRun(chs, sr, 1, p.semitones + p.cents / 100, ctx, warpPlan('pitch', p, chs[0].length)));
  add('tempo', 'Pitch & speed', 'Change tempo (keep pitch)', 'Make the sound faster or slower without changing its pitch.',
    CV([P.num('percent', 'Speed (%)', 25, 400, 125, { unit: '%', step: 1 })], ['percent'], { percent: { label: 'Speed (%) over time (along the original selection)' } }),
    async (chs, sr, p, ctx) => stretchRun(chs, sr, p.percent / 100, 0, ctx, warpPlan('tempo', p, chs[0].length)));
  add('speed', 'Pitch & speed', 'Change speed (pitch follows, like tape)', 'Play faster or slower: pitch rises and falls with the speed, like a record or tape.',
    CV([P.num('percent', 'Speed (%)', 25, 400, 150, { unit: '%', step: 1 })], ['percent'], { percent: { label: 'Speed (%) over time (along the original selection)' } }),
    async (chs, sr, p, ctx) => { const plan = warpPlan('speed', p, chs[0].length); if (plan) return resampleWarp(chs, plan, ctx); const s = p.percent / 100; return resampleChannelsKeepRate(chs, s, ctx); });
  async function resampleChannelsKeepRate(chs, s, ctx) { // read at speed s: resample so that duration/s with same rate label
    const from = 1000000, to = Math.round(1000000 / s); const out = [];
    for (const x of chs) { out.push(resampleChannel(x, from, to, 'fast')); await ctx.tick(0.5); }
    return out;
  }
  // Variable-rate resampling (tape): output sample o is the source interpolated at plan.pos(o) with the same Kaiser-sinc kernel as resampleChannel ('fast'),
  // its cutoff lowered where the source is read faster than it was recorded (no aliasing).
  async function resampleWarp(chs, plan, ctx) {
    const zc = 8, { table, PER } = sincTable(1, zc, 6), out = [];
    for (let c = 0; c < chs.length; c++) {
      const x = chs[c], n = x.length, o = new Float32Array(plan.frames);
      for (let k = 0; k < plan.frames; k++) {
        const pc = plan.pos(k), fc = Math.min(1, 1 / Math.max(1e-3, plan.speed(k))) * 0.985, H = Math.ceil(zc / fc), ci = Math.floor(pc); let acc = 0;
        for (let i = ci - H + 1; i <= ci + H; i++) { if (i < 0 || i >= n) continue; const d = Math.abs(i - pc) * fc * PER, kk = d | 0; if (kk + 1 >= table.length) continue; const f = d - kk; acc += x[i] * fc * (table[kk] * (1 - f) + table[kk + 1] * f); }
        o[k] = acc;
        if ((k & 0xffff) === 0xffff) await ctx.tick((c + k / plan.frames) / chs.length);
      }
      out.push(o);
    }
    return out;
  }
  add('resample', 'Format', 'Change sample rate', 'Convert the audio to a different sample rate (for example 48000 to 44100 Hz) with high-quality filtering.',
    [P.sel('rate', 'New sample rate', [['8000', '8,000 Hz'], ['11025', '11,025 Hz'], ['16000', '16,000 Hz'], ['22050', '22,050 Hz'], ['32000', '32,000 Hz'], ['44100', '44,100 Hz'], ['48000', '48,000 Hz'], ['88200', '88,200 Hz'], ['96000', '96,000 Hz']], '44100'),
     P.sel('quality', 'Quality', [['fast', 'Fast'], ['normal', 'Good'], ['best', 'Best']], 'normal')],
    null, { wholeFile: true });
  add('toMono', 'Channels', 'Convert to mono', 'Mix all channels into one.',
    [P.sel('mode', 'Use', [['mix', 'Mix of all channels'], ['left', 'Left only'], ['right', 'Right only']], 'mix')], null, { wholeFile: true });
  add('toStereo', 'Channels', 'Convert to stereo', 'Copy a mono sound into two identical channels.', [], null, { wholeFile: true });

  // ---------------------------------------------------------------- MULTIBAND COMPRESSOR
  // Linkwitz-Riley 4th-order crossovers (flat when the bands are added back), one compressor per band (levels linked across channels).
  // thr / ratio / knee / attMs / relMs / mk (linear makeup gain) are numbers, or functions f(i) of the sample index (a curve, see vf).
  function compressSync(chs, sr, thr, ratio, knee, attMs, relMs, mk) {
    const F = v => typeof v === 'function' ? v : null, tF = F(thr), rF = F(ratio), kF = F(knee), aF = F(attMs), lF = F(relMs), mF = F(mk);
    let [ac, rc] = followerCoefs(sr, aF ? aF(0) : attMs, lF ? lF(0) : relMs), mkv = mF ? mF(0) : mk; const n = chs[0].length, Wd = Math.max(1, Math.round(sr * 0.01)), cap = Wd + 1, dqi = new Int32Array(cap), dqv = new Float32Array(cap);
    let h = 0, t = 0, gdb = 0;
    for (let i = 0; i < n; i++) {
      let v = 0; for (const x of chs) { const q = Math.abs(x[i]); if (q > v) v = q; }
      while (t > h && dqv[(t - 1) % cap] <= v) t--;
      dqv[t % cap] = v; dqi[t % cap] = i; t++;
      while (dqi[h % cap] <= i - Wd) h++;
      if (aF || lF) [ac, rc] = followerCoefs(sr, aF ? aF(i) : attMs, lF ? lF(i) : relMs);
      if (mF) mkv = mF(i);
      const tgt = compressorGainDb(linToDb(dqv[h % cap]), tF ? tF(i) : thr, rF ? rF(i) : ratio, kF ? kF(i) : knee);
      gdb = tgt < gdb ? ac * gdb + (1 - ac) * tgt : rc * gdb + (1 - rc) * tgt;
      const g = dbToLin(gdb) * mkv; for (const x of chs) x[i] *= g;
    }
  }
  const lr4 = (type, f, sr) => cascade([biquad(type, f, sr, 0.70710678), biquad(type, f, sr, 0.70710678)]);
  function splitBands(x, freqs, sr) { // -> Float32Array[] low..high, phase aligned
    if (!freqs.length) return [x];
    const f = freqs[0], lo = Float32Array.from(x), hi = Float32Array.from(x); lr4('lowpass', f, sr).process(lo); lr4('highpass', f, sr).process(hi);
    let low = lo; for (const g of freqs.slice(1)) { const a = Float32Array.from(low), b = Float32Array.from(low); lr4('lowpass', g, sr).process(a); lr4('highpass', g, sr).process(b); for (let i = 0; i < a.length; i++) a[i] += b[i]; low = a; }
    return [low, ...splitBands(hi, freqs.slice(1), sr)];
  }
  add('multiband', 'Dynamics', 'Multiband compressor', 'Compress the bass, middle and treble separately so a loud kick drum does not squash the voice. Each band has its own gain trim.',
    CV([P.sel('bands', 'Bands', [['2', '2 bands'], ['3', '3 bands'], ['4', '4 bands']], '3'), P.num('x1', 'Crossover 1 (Hz)', 40, 2000, 200, { unit: 'Hz', step: 1 }), P.num('x2', 'Crossover 2 (Hz)', 200, 8000, 2000, { unit: 'Hz', step: 1 }), P.num('x3', 'Crossover 3 (Hz)', 1000, 18000, 6000, { unit: 'Hz', step: 1 }),
     P.num('threshold', 'Threshold (dB)', -60, 0, -24, { unit: 'dB' }), P.num('ratio', 'Ratio (x : 1)', 1, 30, 3, { step: 0.1 }), P.num('attack', 'Attack (ms)', 0.1, 200, 10, { unit: 'ms' }), P.num('release', 'Release (ms)', 5, 2000, 120, { unit: 'ms' }),
     P.num('knee', 'Soft knee (dB)', 0, 24, 6, { unit: 'dB' }), P.num('g1', 'Band 1 gain (dB)', -24, 24, 0, { unit: 'dB' }), P.num('g2', 'Band 2 gain (dB)', -24, 24, 0, { unit: 'dB' }), P.num('g3', 'Band 3 gain (dB)', -24, 24, 0, { unit: 'dB' }), P.num('g4', 'Band 4 gain (dB)', -24, 24, 0, { unit: 'dB' })], ['threshold', 'ratio', 'attack', 'release', 'knee', 'g1', 'g2', 'g3', 'g4']),
    async (chs, sr, p, ctx) => {
      const nb = +p.bands, freqs = [p.x1, p.x2, p.x3].slice(0, nb - 1).map(f => Math.min(f, sr * 0.45)).sort((a, b) => a - b), trims = [p.g1, p.g2, p.g3, p.g4];
      for (let c = 0; c < chs.length; c++) chs[c].__bands = splitBands(chs[c], freqs, sr);
      await ctx.tick(0.3);
      for (let k = 0; k < nb; k++) {
        const band = chs.map(x => x.__bands[k]), cf = id => { const f = vf(p, id, ctx, band[0].length); return f.v ? f : p[id]; }, tf = vf(p, 'g' + (k + 1), ctx, band[0].length);
        compressSync(band, sr, cf('threshold'), cf('ratio'), cf('knee'), cf('attack'), cf('release'), tf.v ? i => dbToLin(tf(i)) : dbToLin(trims[k]));
        await ctx.tick(0.3 + 0.7 * (k + 1) / nb);
      }
      for (const x of chs) { const bs = x.__bands; delete x.__bands; for (let i = 0; i < x.length; i++) { let s = 0; for (let k = 0; k < nb; k++) s += bs[k][i]; x[i] = s; } }
    });

  // ---------------------------------------------------------------- WAV extra chunks (markers, regions, loop points)
  // meta = {markers:[{pos,label}], regions:[{start,end,label}], loop:{start,end}|null, sr}. Returns bytes of 'cue ' + 'LIST adtl' (labl, ltxt) + 'smpl' chunks.
  function wavMetaChunks(meta) {
    const pts = []; (meta.markers || []).forEach(m => pts.push({ pos: m.pos, label: m.label || '', len: 0 })); (meta.regions || []).forEach(r => pts.push({ pos: r.start, label: r.label || '', len: Math.max(0, r.end - r.start) }));
    const parts = [], chunk = (id, body) => { const o = new Uint8Array(8 + body.length + (body.length & 1)), v = new DataView(o.buffer); for (let i = 0; i < 4; i++) o[i] = id.charCodeAt(i); v.setUint32(4, body.length, true); o.set(body, 8); return o; };
    if (pts.length) {
      const cue = new Uint8Array(4 + pts.length * 24), cv = new DataView(cue.buffer); cv.setUint32(0, pts.length, true);
      pts.forEach((m, i) => { const o = 4 + i * 24; cv.setUint32(o, i + 1, true); cv.setUint32(o + 4, m.pos, true); 'data'.split('').forEach((c, k) => { cue[o + 8 + k] = c.charCodeAt(0); }); cv.setUint32(o + 12, 0, true); cv.setUint32(o + 16, 0, true); cv.setUint32(o + 20, m.pos, true); });
      parts.push(chunk('cue ', cue));
      const subs = []; pts.forEach((m, i) => {
        const txt = new TextEncoder().encode(m.label + '\0'), lb = new Uint8Array(4 + txt.length); new DataView(lb.buffer).setUint32(0, i + 1, true); lb.set(txt, 4); subs.push(chunk('labl', lb));
        if (m.len) { const lt = new Uint8Array(20), lv = new DataView(lt.buffer); lv.setUint32(0, i + 1, true); lv.setUint32(4, m.len, true); 'rgn '.split('').forEach((c, k) => { lt[8 + k] = c.charCodeAt(0); }); subs.push(chunk('ltxt', lt)); }
      });
      const body = new Uint8Array(4 + subs.reduce((s, c) => s + c.length, 0)); 'adtl'.split('').forEach((c, k) => { body[k] = c.charCodeAt(0); }); let q = 4; for (const c of subs) { body.set(c, q); q += c.length; }
      parts.push(chunk('LIST', body));
    }
    if (meta.loop && meta.loop.end > meta.loop.start) {
      const sm = new Uint8Array(36 + 24), v = new DataView(sm.buffer); v.setUint32(4, 0, true); v.setUint32(8, Math.round(1e9 / (meta.sr || 44100)), true); v.setUint32(12, 60, true); v.setUint32(28, 1, true);
      v.setUint32(36, 0, true); v.setUint32(40, 0, true); v.setUint32(44, meta.loop.start, true); v.setUint32(48, Math.max(meta.loop.start, meta.loop.end - 1), true); parts.push(chunk('smpl', sm));
    }
    const out = new Uint8Array(parts.reduce((s, c) => s + c.length, 0)); let q = 0; for (const c of parts) { out.set(c, q); q += c.length; } return out;
  }
  // chunks = [{id, data:Uint8Array}] (cue, LIST, smpl) -> {markers, regions, loop}
  function parseWavMeta(chunks) {
    const res = { markers: [], regions: [], loop: null }, cues = new Map(), labels = new Map(), lens = new Map(), dec = new TextDecoder();
    for (const ch of chunks) {
      const d = ch.data, v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (ch.id === 'cue ' && d.length >= 4) { const n = v.getUint32(0, true); for (let i = 0; i < n && 4 + i * 24 + 24 <= d.length; i++) cues.set(v.getUint32(4 + i * 24, true), v.getUint32(4 + i * 24 + 20, true)); }
      else if (ch.id === 'smpl' && d.length >= 60 && v.getUint32(28, true) >= 1) res.loop = { start: v.getUint32(44, true), end: v.getUint32(48, true) + 1 };
      else if (ch.id === 'LIST' && d.length >= 4 && dec.decode(d.subarray(0, 4)) === 'adtl') {
        let p = 4; while (p + 8 <= d.length) { const id = dec.decode(d.subarray(p, p + 4)), sz = v.getUint32(p + 4, true);
          if (id === 'labl' && sz >= 4) labels.set(v.getUint32(p + 8, true), dec.decode(d.subarray(p + 12, p + 8 + sz)).replace(/\0+$/, ''));
          else if (id === 'ltxt' && sz >= 8) lens.set(v.getUint32(p + 8, true), v.getUint32(p + 12, true));
          p += 8 + sz + (sz & 1); }
      }
    }
    for (const [id, pos] of cues) { const label = labels.get(id) || ''; if (lens.get(id)) res.regions.push({ start: pos, end: pos + lens.get(id), label }); else res.markers.push({ pos, label: label || 'Marker' }); }
    return res;
  }
  // Store-only ZIP (no compression) so several WAV files can be offered as one download.
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8, crc = 0) { crc = ~crc >>> 0; for (let i = 0; i < u8.length; i++) crc = CRC_T[(crc ^ u8[i]) & 255] ^ (crc >>> 8); return ~crc >>> 0; }
  function zipStore(files) { // files = [{name, data:Uint8Array}] -> Blob
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true);
      parts.push(h.buffer, nm, f.data);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      central.push(c.buffer, nm); off += 30 + nm.length + f.data.length;
    }
    const csz = central.reduce((s, b) => s + (b.byteLength ?? b.length), 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csz, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, e.buffer], { type: 'application/zip' });
  }

  // ---------------------------------------------------------------- GENERATORS
  function generate(kind, sr, p, rand) {
    const n = Math.max(1, Math.round(p.duration * sr)), x = new Float32Array(n), amp = dbToLin(p.level ?? -6);
    if (kind === 'silence') return [x];
    if (kind === 'tone') {
      const f = p.freq, f2 = p.freq2 ?? f;
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const fi = p.sweep ? f * Math.pow(f2 / f, i / n) : f; ph += fi / sr; const t = ph - Math.floor(ph);
        x[i] = amp * (p.wave === 'square' ? (t < 0.5 ? 1 : -1) : p.wave === 'saw' ? 2 * t - 1 : p.wave === 'triangle' ? 4 * Math.abs(t - 0.5) - 1 : Math.sin(TAU * ph));
      }
    } else if (kind === 'noise') {
      const r = rand || Math.random; let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, brown = 0;
      for (let i = 0; i < n; i++) {
        const w = r() * 2 - 1; let v = w;
        if (p.color === 'pink') { b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; v = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; }
        else if (p.color === 'brown') { brown = (brown + 0.02 * w) / 1.02; v = brown * 3.5; }
        x[i] = amp * v;
      }
    } else if (kind === 'dtmf') {
      const rows = [697, 770, 852, 941], cols = [1209, 1336, 1477, 1633], keys = '123A456B789C*0#D'; let pos = 0;
      const tone = Math.round(sr * p.toneMs / 1000), gap = Math.round(sr * p.gapMs / 1000), out = new Float32Array(Math.max(1, (tone + gap) * String(p.digits).length));
      for (const ch of String(p.digits).toUpperCase()) {
        const k = keys.indexOf(ch); if (k < 0) continue; const fr = rows[k >> 2], fc = cols[k & 3];
        for (let i = 0; i < tone; i++) out[pos + i] = amp * 0.5 * (Math.sin(TAU * fr * i / sr) + Math.sin(TAU * fc * i / sr));
        pos += tone + gap;
      }
      return [out.subarray(0, Math.max(1, pos))];
    }
    return [x];
  }
  const GENERATORS = {
    tone: { name: 'Tone', params: [P.sel('wave', 'Wave', [['sine', 'Sine'], ['square', 'Square'], ['saw', 'Sawtooth'], ['triangle', 'Triangle']], 'sine'), P.num('freq', 'Frequency (Hz)', 20, 20000, 440, { unit: 'Hz', step: 1 }), P.bool('sweep', 'Sweep to the next frequency', false), P.num('freq2', 'End frequency (Hz)', 20, 20000, 2000, { unit: 'Hz', step: 1 }), P.num('duration', 'Length (s)', 0.01, 600, 3, { unit: 's' }), P.num('level', 'Level (dB)', -90, 0, -6, { unit: 'dB' })] },
    noise: { name: 'Noise', params: [P.sel('color', 'Colour', [['white', 'White (hiss)'], ['pink', 'Pink (natural)'], ['brown', 'Brown (rumble)']], 'white'), P.num('duration', 'Length (s)', 0.01, 600, 3, { unit: 's' }), P.num('level', 'Level (dB)', -90, 0, -12, { unit: 'dB' })] },
    silence: { name: 'Silence', params: [P.num('duration', 'Length (s)', 0.01, 3600, 1, { unit: 's' })] },
    dtmf: { name: 'Phone dial tones (DTMF)', params: [P.text('digits', 'Digits', '5551234', '0-9, *, #, A-D'), P.num('toneMs', 'Tone length (ms)', 20, 1000, 120, { unit: 'ms', step: 1 }), P.num('gapMs', 'Gap (ms)', 0, 1000, 80, { unit: 'ms', step: 1 }), P.num('level', 'Level (dB)', -90, 0, -6, { unit: 'dB' })] },
  };

  // ---------------------------------------------------------------- EXPRESSION (formula) effect and generator; the formula engine is hmp-equation.js
  const exprEngine = () => { const E = g.HmpEquation; if (!E) throw new Error('The formula engine could not be loaded.'); return E; };
  add('expr', 'Expression', 'Expression (formula)', 'Changes the sound with a formula (opened from the Expression panel).',
    [P.text('expr', 'Formula', 'x', 'Use x for the input sound'), P.num('gainDb', 'Volume (dB)', -60, 24, 0, { unit: 'dB', step: 0.5 }), P.text('seed', 'Noise seed', '', 'Optional'), P.bool('clamp', 'Keep between -1 and 1', false)],
    async (chs, sr, p, ctx) => {
      const carry = (ctx && ctx.carry) || {}, n = chs[0].length, off = (ctx && ctx.offset) || 0, total = (ctx && ctx.total) || n;
      if (!carry.runner) { const r = exprEngine().createRunner(p.expr, { sr, nch: chs.length, len: total, seed: p.seed, clamp: p.clamp }); if (r.error) throw new Error(r.error); carry.runner = r; carry.gain = Math.pow(10, (+p.gainDb || 0) / 20); }
      const out = chs.map(() => new Float32Array(n)), B = 1 << 16, gn = carry.gain;
      for (let s = 0; s < n; s += B) {
        const m = Math.min(B, n - s), o = out.map(x => x.subarray(s, s + m)); carry.runner.process(chs.map(x => x.subarray(s, s + m)), o, m, off + s);
        if (gn !== 1) for (const x of o) for (let i = 0; i < m; i++) x[i] *= gn;
        if (ctx && ctx.tick) await ctx.tick((s + m) / n);
      }
      if (ctx) ctx.bad = carry.runner.bad(); return out;
    }, { hidden: true });
  // Generate `total` frames from a formula (no input), chunk by chunk: cb(planarChunk, pos, count) is awaited for every chunk.
  async function exprGenerate(p, sr, nch, total, cb, tick) {
    const r = exprEngine().createRunner(p.expr, { sr, nch, len: total, seed: p.seed, clamp: p.clamp }); if (r.error) throw new Error(r.error);
    const gn = Math.pow(10, (+p.gainDb || 0) / 20), B = 1 << 16;
    for (let pos = 0; pos < total; pos += B) {
      const m = Math.min(B, total - pos), out = Array.from({ length: nch }, () => new Float32Array(m)); r.process(null, out, m, pos);
      if (gn !== 1) for (const x of out) for (let i = 0; i < m; i++) x[i] *= gn;
      await cb(out, pos, m); if (tick) await tick((pos + m) / total);
    }
    return { bad: r.bad() };
  }

  function defaultsOf(id) { const o = {}; for (const q of (EFFECTS[id] || GENERATORS[id]).params) o[q.id] = Array.isArray(q.def) ? q.def.map(v => ({ ...v })) : q.def; return o; }

  g.HmpAudioDsp = {
    EFFECTS, GENERATORS, P, defaultsOf, fft, hannWindow, biquad, biquadMagnitudeDb, cascade, dbToLin, linToDb, lin2db, formatClock, peakOf, rmsOf, meanOf, loudness, LoudMeter, channelStats, spectrum,
    exprGenerate, resampleChannel, quantize, wavMetaChunks, parseWavMeta, zipStore, crc32, compressSync, rng, packPcm, findSilence, parseEnvelope, learnNoise, generate, stftProcess, compressorGainDb, hermite, curveOf, warpPlan, EQ_BANDS, fftSizeFor, kWeighting, eqProcess,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
