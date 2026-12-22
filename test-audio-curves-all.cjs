/* Test for the "change over time" graphs of EVERY audio effect with numeric settings (hmp-audio-dsp.js: CV(), vf(), warpPlan(), tvCascade()).
 * Run: taskset -c 0-15 nice -n 10 node test-audio-curves-all.cjs [old-dsp.js]   (old-dsp.js = the dsp library from before the graphs, for the bit-identical check)
 * 1 every effect: no curve / empty curves => bit-identical to the old library;  2 every curve with a constant value == the fixed setting;
 * 3 ramps measured (speed length = integral, pitch by zero crossings, tempo keeps pitch, reverb mix 0 -> 100 %, filter sweep, echo delay sweep, ...);
 * 4 chunked (long editor) == whole for the stateful effects with the new curves;  5 the curve list of every effect. */
const fs = require('fs'), vm = require('vm'), path = require('path');
const load = (files) => { const c = { console, Math, Float32Array, Float64Array, Uint32Array, Int32Array, Uint8Array, Uint16Array, Map, Set, Promise, setTimeout, Array, Object, Number, String, Infinity, isFinite, TextEncoder, TextDecoder, Blob: class { }, DataView, ArrayBuffer }; c.self = c.globalThis = c; vm.createContext(c); for (const f of files) vm.runInContext(fs.readFileSync(f, 'utf8'), c, { filename: f }); return c; };
const dir = __dirname, oldFile = process.argv[2], base = ['hmp-eq-math.js', 'hmp-curve-eval.js', 'hmp-fft.js', 'hmp-v120-stretch.js'].map(f => path.join(dir, f));
const NEW = load([...base, path.join(dir, 'hmp-audio-dsp.js')]).HmpAudioDsp;
const OLD = oldFile ? load([...base.filter(f => !/curve-eval/.test(f)), oldFile]).HmpAudioDsp : null;
const SR = 44100; let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) fails++; };
let seed = 11; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const noise = (n, nch = 2) => Array.from({ length: nch }, () => Float32Array.from({ length: n }, () => (rnd() * 2 - 1) * 0.6));
const sine = (n, f = 440, nch = 2) => Array.from({ length: nch }, () => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * f * i / SR)));
const copy = c => c.map(x => x.slice());
const dataOf = r => r && r.data ? r.data : r;
const same = (a, b) => a.length === b.length && a.every((x, c) => { if (x.length !== b[c].length) return false; for (let i = 0; i < x.length; i++) if (!Object.is(x[i], b[c][i])) return false; return true; });
const maxDiff = (a, b) => { let m = 0; a.forEach((x, c) => { const n = Math.min(x.length, b[c].length); for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(x[i] - b[c][i])); }); return m; };
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };
const tick = { tick: async () => { } };
async function run(D, id, chs, p, ctx) { const fx = D.EFFECTS[id]; const x = copy(chs); const r = await fx.run(x, SR, Object.assign(D.defaultsOf(id), p), Object.assign({}, tick, ctx || {})); return dataOf(r) || x; }
async function chunked(D, id, chs, p, CH, tailN) {
  const fx = D.EFFECTS[id], N = chs[0].length, carry = {}, outs = chs.map(() => []), pp = Object.assign(D.defaultsOf(id), p, tailN ? { tail: 0 } : {});
  for (let pos = 0; pos < N; pos += CH) { const n = Math.min(CH, N - pos), d = chs.map(x => x.slice(pos, pos + n)); const r = await fx.run(d, SR, pp, { carry, offset: pos, total: N, tick: tick.tick }); (dataOf(r) || d).forEach((x, c) => outs[c].push(x.slice(0, n))); }
  for (let t = 0; t < tailN; t += CH) { const k = Math.min(CH, tailN - t), z = chs.map(() => new Float32Array(k)); const r = await fx.run(z, SR, pp, { carry, offset: N + t, total: N, tick: tick.tick }); (dataOf(r) || z).forEach((x, c) => outs[c].push(x)); }
  return outs.map(a => { const o = new Float32Array(a.reduce((s, x) => s + x.length, 0)); let q = 0; for (const x of a) { o.set(x, q); q += x.length; } return o; });
}
const zc = (x, a, b) => { let z = 0; for (let i = a + 1; i < b; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) z++; return z; };      // zero crossings -> frequency
const freq = (x, a, b) => zc(x, a, b) / 2 / ((b - a) / SR);
const ramp = (a, b) => [{ x: 0, y: a }, { x: 1, y: b }], flat = v => [{ x: 0, y: v }, { x: 1, y: v }];
(async () => {
  const D = NEW, EF = D.EFFECTS;
  // 5. which effects have which curves (printed; effects that cannot be time-varying are listed with the reason)
  const NO = { fadeIn: 'fade shape is already a curve', fadeOut: 'fade shape is already a curve', envelope: 'is itself a graph', invert: 'no number', reverse: 'no number', silence: 'no number', swap: 'no number', toMono: 'no number', toStereo: 'no number', resample: 'changes the sample rate of the whole file', eq: 'is itself a graph (frequency curve)', geq: 'legacy / hidden', peq: 'legacy / hidden', expr: 'a formula can use time itself', dc: 'one constant offset', truncateSilence: 'length-changing analysis', detectSilence: 'analysis only', spectralEdit: 'its time/frequency box is the graph' };
  const list = []; for (const [id, fx] of Object.entries(EF)) { const cs = fx.params.filter(q => q.type === 'curve').map(q => q.id); list.push(id + ': ' + (cs.length ? cs.join(', ') : '(none' + (NO[id] ? ': ' + NO[id] : '') + ')')); }
  console.log(list.join('\n'));
  const MUST = ['amplify', 'normalize', 'pan', 'stereoWidth', 'filter', 'hum', 'compressor', 'limiter', 'gate', 'duck', 'multiband', 'echo', 'reverb', 'chorus', 'flanger', 'vibrato', 'tremolo', 'phaser', 'wah', 'distortion', 'declick', 'declip', 'noiseReduce', 'pitch', 'tempo', 'speed'];
  for (const id of MUST) ok('has curves: ' + id, EF[id].params.some(q => q.type === 'curve'));
  for (const [id, fx] of Object.entries(EF)) for (const q of fx.params.filter(q => q.type === 'curve' && !q.always)) { const b = fx.params.find(x => x.id === q.base); ok('curve ' + id + '.' + q.id + ' has a base setting with the same range', !!b && b.min === q.min && b.max === q.max || id === 'amplify' || id === 'pan' || /mixCurve|depthCurve/.test(q.id), ''); }
  // noise profile for noiseReduce
  const prof = await D.learnNoise(noise(SR, 2), SR, tick);
  const inp = noise(Math.round(SR * 1.5)), tone = sine(Math.round(SR * 1.5), 440);
  // 1. no curve => bit-identical to the old library
  if (OLD) {
    for (const [id, fx] of Object.entries(EF)) {
      if (!fx.run || fx.wholeFile || id === 'expr' || id === 'detectSilence') continue;
      const keys = fx.params.filter(q => q.type === 'curve' && !q.always).map(q => q.id);
      for (const pr of [{}, ...(['filter', 'compressor', 'echo', 'reverb', 'chorus', 'flanger', 'phaser', 'wah', 'distortion', 'tremolo', 'gate', 'limiter', 'duck', 'multiband'].includes(id) ? [{ mix: 80, freq: 3000, q: 2, threshold: -30, ratio: 6, rate: 3, drive: 20, shape: 'hard' }] : [])]) {
        const ctx = { profile: prof }, a = await run(OLD, id, inp, pr, ctx), b = await run(NEW, id, inp, pr, ctx);
        ok('no curve identical: ' + id + ' ' + JSON.stringify(pr), same(a, b));
        const empty = {}; for (const k of keys) empty[k] = []; const c = await run(NEW, id, inp, Object.assign({}, pr, empty), ctx); ok('  empty curve arrays identical: ' + id, same(a, c));
      }
    }
  }
  // 2. every curve held at the value of its setting == the fixed setting (same numbers)
  for (const [id, fx] of Object.entries(EF)) {
    if (!fx.run || fx.wholeFile || id === 'expr' || id === 'detectSilence' || ['pitch', 'tempo', 'speed'].includes(id)) continue;
    const def = D.defaultsOf(id);
    for (const q of fx.params.filter(q => q.type === 'curve' && !q.always && q.base)) {
      const aligned = q.base === 'predelay' ? { predelay: 20 } : {}, v = q.base === 'predelay' ? 20 : def[q.base], pr = Object.assign({ [q.id]: flat(v) }, aligned), ctx = { profile: prof }, a = await run(NEW, id, inp, aligned, ctx), b = await run(NEW, id, inp, pr, ctx); // a pre-delay curve reads a fractional delay line, so compare at a whole number of samples
      const md = maxDiff(a, b); ok('constant curve == setting: ' + id + '.' + q.id, md < 2e-3 && a[0].length === b[0].length, 'max diff ' + md.toExponential(2));
    }
  }
  // 3. ramps
  const L = 4 * SR, s4 = sine(L, 440), n4 = noise(L);
  { // speed: 100 % -> 200 %: output length = integral of 1 / speed = L * ln 2 ; pitch rises 440 -> 880 Hz
    const r = await run(NEW, 'speed', s4, { percentCurve: ramp(100, 200) }), want = L * Math.LN2;
    ok('speed curve 100 -> 200 %: length is the integral', Math.abs(r[0].length - want) / want < 0.002, r[0].length + ' vs ' + want.toFixed(0));
    const f0 = freq(r[0], 0, SR / 4), f1 = freq(r[0], r[0].length - SR / 4, r[0].length);
    ok('speed curve: pitch follows the speed (440 -> ~880 Hz)', Math.abs(f0 - 440 * 1.03) < 25 && Math.abs(f1 - 880 * 0.97) < 40, f0.toFixed(1) + ' Hz at the start, ' + f1.toFixed(1) + ' Hz at the end');
    const c = await run(NEW, 'speed', s4, { percentCurve: flat(150) }), sc = await run(NEW, 'speed', s4, { percent: 150 });
    ok('speed constant curve == fixed speed', Math.abs(c[0].length - sc[0].length) <= 1 && maxDiff(c, sc) < 0.02, 'length ' + c[0].length + ' vs ' + sc[0].length + ', max diff ' + maxDiff(c, sc).toFixed(4));
  }
  { // tempo: same length law, pitch stays 440 Hz
    const r = await run(NEW, 'tempo', s4, { percentCurve: ramp(100, 200) }), want = L * Math.LN2;
    ok('tempo curve 100 -> 200 %: length is the integral', Math.abs(r[0].length - want) / want < 0.002, r[0].length + ' vs ' + want.toFixed(0));
    const f0 = freq(r[0], SR / 4, SR / 2), f1 = freq(r[0], r[0].length - SR / 2, r[0].length - SR / 4);
    ok('tempo curve: pitch unchanged', Math.abs(f0 - 440) < 12 && Math.abs(f1 - 440) < 12, f0.toFixed(1) + ' / ' + f1.toFixed(1) + ' Hz');
    const c = await run(NEW, 'tempo', s4, { percentCurve: flat(125) }), sc = await run(NEW, 'tempo', s4, { percent: 125 });
    ok('tempo constant curve == fixed tempo', Math.abs(c[0].length - sc[0].length) <= 1 && maxDiff(c, sc) < 0.02, 'length ' + c[0].length + ' vs ' + sc[0].length + ', max diff ' + maxDiff(c, sc).toFixed(4));
  }
  { // pitch: +12 semitones = x2 (FFT-free: zero crossings); ramp 0 -> +12; cents curve
    const r = await run(NEW, 'pitch', s4, { semitonesCurve: flat(12) }), sc = await run(NEW, 'pitch', s4, { semitones: 12, cents: 0 });
    ok('pitch +12 semitones by curve: 880 Hz, length kept', Math.abs(freq(r[0], SR, 2 * SR) - 880) < 20 && r[0].length === L, freq(r[0], SR, 2 * SR).toFixed(1) + ' Hz');
    ok('pitch constant curve == fixed pitch (bit-identical)', same(r, sc));
    const q = await run(NEW, 'pitch', s4, { semitonesCurve: ramp(0, 12) }), f0 = freq(q[0], 0, SR / 2), f1 = freq(q[0], L - SR / 2, L);
    ok('pitch ramp 0 -> +12 semitones: 440 -> ~880 Hz', Math.abs(f0 - 440 * Math.pow(2, 0.5 * 0.125 / 1)) < 25 && Math.abs(f1 - 880 * Math.pow(2, -0.5 * 0.125)) < 40 && q[0].length === L, f0.toFixed(1) + ' -> ' + f1.toFixed(1) + ' Hz');
    const ce = await run(NEW, 'pitch', s4, { semitones: 0, cents: 0, centsCurve: flat(100), semitonesCurve: flat(0) }); ok('pitch cents curve +100 = +1 semitone', Math.abs(freq(ce[0], SR, 2 * SR) - 440 * Math.pow(2, 1 / 12)) < 12, freq(ce[0], SR, 2 * SR).toFixed(1) + ' Hz');
  }
  { // reverb mix 0 -> 100 %: the start is the dry sound, the end is wet
    const r = await run(NEW, 'reverb', n4, { mixCurve: ramp(0, 100), tail: 0 }), dry = n4[0];
    let d0 = 0, d1 = 0; for (let i = 0; i < SR / 20; i++) d0 += (r[0][i] - dry[i]) ** 2; for (let i = L - SR / 2; i < L; i++) d1 += (r[0][i] - dry[i]) ** 2;
    ok('reverb mix curve 0 -> 100 %', Math.sqrt(d0 / (SR / 20)) < 0.02 && Math.sqrt(d1 / (SR / 2)) > 0.3, 'start diff ' + Math.sqrt(d0 / (SR / 20)).toFixed(4) + ', end diff ' + Math.sqrt(d1 / (SR / 2)).toFixed(3));
    // decay curve: after a click the ring-out is shorter with decay 0.2 s than with 8 s
    const clickAt = (pos) => { const x = new Float32Array(L); x[pos] = 1; return [x, x.slice()]; };
    const cl = clickAt(Math.round(0.1 * SR)), rShort = await run(NEW, 'reverb', cl, { decay: 0.3, mix: 100, tail: 0 }), rLong = await run(NEW, 'reverb', cl, { decay: 8, mix: 100, tail: 0 });
    const rc = await run(NEW, 'reverb', cl, { decayCurve: ramp(0.2, 8), mix: 100, tail: 0 });
    ok('reverb decay curve sets the ring-out time (curve start ~ short, same click early)', rms(rc[0], Math.round(0.6 * SR), Math.round(1.1 * SR)) < 0.5 * rms(rLong[0], Math.round(0.6 * SR), Math.round(1.1 * SR)) && rms(rShort[0], Math.round(0.6 * SR), Math.round(1.1 * SR)) < rms(rLong[0], Math.round(0.6 * SR), Math.round(1.1 * SR)), '');
    const c2 = await run(NEW, 'reverb', cl, { decayCurve: flat(8), mix: 100, tail: 0 }); ok('reverb decay constant curve == setting', maxDiff(c2, rLong) < 1e-3, maxDiff(c2, rLong).toExponential(2));
    const pd = await run(NEW, 'reverb', cl, { predelayCurve: flat(80), mix: 100, tail: 0 }), pdS = await run(NEW, 'reverb', cl, { predelay: 80, mix: 100, tail: 0 }); ok('reverb pre-delay constant curve == setting', maxDiff(pd, pdS) < 1e-3, maxDiff(pd, pdS).toExponential(2));
  }
  { // filter: low-pass cutoff swept 200 -> 8000 Hz on noise: the high band energy grows
    const r = await run(NEW, 'filter', n4, { type: 'lowpass', freqCurve: ramp(200, 8000) }), hi = (x, a, b) => { const f = new Float32Array(b - a); let p = 0; for (let i = a; i < b; i++) { f[i - a] = x[i] - p; p = x[i]; } return rms(f, 0, f.length); };
    ok('filter cutoff sweep 200 -> 8000 Hz opens up', hi(r[0], L - SR, L) > 8 * hi(r[0], 0, SR / 2), 'hf rms start ' + hi(r[0], 0, SR / 2).toFixed(4) + ', end ' + hi(r[0], L - SR, L).toFixed(4));
  }
  { // echo delay curve 100 -> 500 ms: click at 0.1 s echoes ~0.2 s later, click at 3.5 s ~ delay(x) later
    const x = new Float32Array(L); x[Math.round(0.1 * SR)] = 1; x[Math.round(3.4 * SR)] = 1; const r = await run(NEW, 'echo', [x, x.slice()], { delayCurve: ramp(100, 500), feedback: 0, mix: 100, tail: 1 });
    const peak = (a, b) => { let m = 0, at = a; for (let i = a; i < b; i++) if (Math.abs(r[0][i]) > m && !(Math.abs(i - Math.round(0.1 * SR)) < 5) && !(Math.abs(i - Math.round(3.4 * SR)) < 5)) { m = Math.abs(r[0][i]); at = i; } return at / SR; };
    const e1 = peak(Math.round(0.15 * SR), Math.round(0.4 * SR)), e2 = peak(Math.round(3.5 * SR), Math.round(4.5 * SR)), d1 = 0.1 + 0.4 * (e1 / 4), d2 = 0.1 + 0.4 * (e2 / 4);
    ok('echo delay curve 100 -> 500 ms moves the echoes', Math.abs((e1 - 0.1) - (0.1 + 0.1 * 0.1) / 0.9) < 0.004 && Math.abs((e2 - 3.4) - (0.1 + 0.1 * 3.4) / 0.9) < 0.004 && r[0].length === L + SR, 'echo 1 at ' + e1.toFixed(3) + ' s (delay ' + (e1 - 0.1).toFixed(3) + '), echo 2 at ' + e2.toFixed(3) + ' s (delay ' + (e2 - 3.4).toFixed(3) + ')');
  }
  { // compressor threshold curve 0 -> -40 dB: more gain reduction at the end
    const r = await run(NEW, 'compressor', tone, { thresholdCurve: ramp(0, -40), ratio: 8, makeup: 0 }), a = rms(r[0], 0, SR / 4) / rms(tone[0], 0, SR / 4), b = rms(r[0], tone[0].length - SR / 4, tone[0].length) / rms(tone[0], tone[0].length - SR / 4, tone[0].length);
    ok('compressor threshold curve: louder reduction later', a > 0.95 && b < 0.45, 'gain ' + a.toFixed(3) + ' -> ' + b.toFixed(3));
  }
  { // stereo width curve 100 -> 0: the side signal disappears
    const st = [noise(L, 1)[0], noise(L, 1)[0]], r = await run(NEW, 'stereoWidth', st, { widthCurve: ramp(100, 0) }), side = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += ((x[0][i] - x[1][i]) / 2) ** 2; return Math.sqrt(s / (b - a)); };
    ok('stereo width curve 100 -> 0 %', side(r, L - SR / 10, L) < 0.02 * side(r, 0, SR / 10) + 1e-3 && side(r, 0, SR / 10) > 0.2, 'side ' + side(r, 0, SR / 10).toFixed(3) + ' -> ' + side(r, L - SR / 10, L).toFixed(4));
  }
  { // limiter ceiling curve 0 -> -20 dB: the peaks follow
    const r = await run(NEW, 'limiter', n4, { ceilingCurve: ramp(0, -20), gain: 12 }), pk = (x, a, b) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i])); return m; };
    ok('limiter ceiling curve 0 -> -20 dB', pk(r[0], L - SR / 10, L) < 0.115 && pk(r[0], 0, SR / 10) > 0.5, 'peak ' + pk(r[0], 0, SR / 10).toFixed(3) + ' -> ' + pk(r[0], L - SR / 10, L).toFixed(3));
  }
  { // distortion mix curve 0 -> 100 and drive curve: start is dry * level
    const r = await run(NEW, 'distortion', tone, { mixCurve: ramp(0, 100), level: 0, shape: 'hard', drive: 30 }); ok('distortion mix curve 0 -> 100 %', maxDiff([r[0].subarray(0, 100)], [tone[0].subarray(0, 100)]) < 1e-2 && rms(r[0], tone[0].length - SR / 4, tone[0].length) > 0.9 * 0.99, '');
  }
  { // normalize target curve -20 -> 0 dB: the end is 20 dB louder than the start
    const r = await run(NEW, 'normalize', tone, { mode: 'peak', target: -10, targetCurve: ramp(-20, 0) }), a = rms(r[0], 0, SR / 10), b = rms(r[0], tone[0].length - SR / 10, tone[0].length);
    ok('normalize target curve -20 -> 0 dB', Math.abs(20 * Math.log10(b / a) - 20 * (1 - 0.1 / 1.5)) < 0.3, (20 * Math.log10(b / a)).toFixed(2) + ' dB');
  }
  { // gate threshold curve -90 -> -10 dB on a quiet tone (-30 dB): open at first, closed later
    const q = tone.map(x => x.map(v => v * 0.06)), r = await run(NEW, 'gate', q, { thresholdCurve: ramp(-90, -10), range: 60, ratio: 8 }), a = rms(r[0], SR / 2, SR) / rms(q[0], SR / 2, SR), b = rms(r[0], q[0].length - SR / 10, q[0].length) / rms(q[0], q[0].length - SR / 10, q[0].length);
    ok('gate threshold curve -90 -> -10 dB', a > 0.9 && b < 0.2, 'gain ' + a.toFixed(3) + ' -> ' + b.toFixed(3));
  }
  { // tremolo rate curve 1 -> 20 Hz: count the gain minima
    const one = [new Float32Array(L).fill(0.5), new Float32Array(L).fill(0.5)], r = await run(NEW, 'tremolo', one, { depth: 100, rateCurve: ramp(1, 20) }), mins = (a, b) => { let c = 0; for (let i = a + 1; i < b - 1; i++) if (r[0][i] < r[0][i - 1] && r[0][i] <= r[0][i + 1] && r[0][i] < 0.05) c++; return c; };
    ok('tremolo rate curve 1 -> 20 Hz: pulses per second grow', mins(0, SR) <= 4 && mins(L - SR, L) >= 16, mins(0, SR) + ' per s at the start, ' + mins(L - SR, L) + ' at the end');
  }
  { // vibrato rate / chorus delay / flanger feedback / phaser / wah / declick / declip / hum / duck / multiband / noise reduction: run with a real ramp and check finite, sane output
    const specs = [['vibrato', { rateCurve: ramp(2, 12) }], ['chorus', { rateCurve: ramp(0.2, 6), delayCurve: ramp(10, 30) }], ['flanger', { rateCurve: ramp(0.1, 5), delayCurve: ramp(0.5, 5), feedbackCurve: ramp(0, 80) }], ['phaser', { rateCurve: ramp(0.2, 5), minfCurve: ramp(200, 800), maxfCurve: ramp(2000, 6000), feedbackCurve: ramp(0, 80), mixCurve: ramp(0, 100) }],
      ['wah', { rateCurve: ramp(0.3, 5), minfCurve: ramp(300, 900), maxfCurve: ramp(1500, 4000), qCurve: ramp(1, 8), mixCurve: ramp(0, 100) }], ['declick', { sensCurve: ramp(1, 10), maxlenCurve: ramp(2, 100) }], ['declip', { levelCurve: ramp(80, 100), reduceCurve: ramp(0, 6) }], ['hum', { qCurve: ramp(5, 80) }],
      ['duck', { thresholdCurve: ramp(-60, -10), amountCurve: ramp(0, 30), attackCurve: ramp(5, 100), holdCurve: ramp(0, 500), releaseCurve: ramp(50, 1000) }], ['multiband', { thresholdCurve: ramp(0, -40), ratioCurve: ramp(1, 10), attackCurve: ramp(1, 50), releaseCurve: ramp(20, 400), kneeCurve: ramp(0, 12), g1Curve: ramp(0, 6), g2Curve: ramp(0, -6), g3Curve: ramp(0, 3) }],
      ['noiseReduce', { reductionCurve: ramp(3, 40), sensCurve: ramp(0, 10), smoothCurve: ramp(0, 100) }], ['compressor', { ratioCurve: ramp(1, 20), attackCurve: ramp(1, 100), releaseCurve: ramp(10, 1000), kneeCurve: ramp(0, 12), makeupCurve: ramp(0, 12) }], ['gate', { rangeCurve: ramp(3, 80), ratioCurve: ramp(1, 15), attackCurve: ramp(1, 50), holdCurve: ramp(0, 500), releaseCurve: ramp(10, 500) }],
      ['limiter', { releaseCurve: ramp(5, 500), gainCurve: ramp(0, 20) }], ['distortion', { driveCurve: ramp(0, 40), bitsCurve: ramp(16, 3), levelCurve: ramp(-20, 0), shape: 'crush' }], ['echo', { feedbackCurve: ramp(0, 90) }], ['reverb', { dampCurve: ramp(0, 90) }], ['filter', { qCurve: ramp(0.3, 10), type: 'bandpass', freq: 1500 }]];
    for (const [id, pr] of specs) { const r = await run(NEW, id, n4, pr, { profile: prof }); let fin = true, pk = 0; for (const x of r) for (let i = 0; i < x.length; i += 7) { if (!Number.isFinite(x[i])) fin = false; pk = Math.max(pk, Math.abs(x[i])); } const base = await run(NEW, id, n4, {}, { profile: prof }); ok('ramp runs: ' + id + ' ' + Object.keys(pr).join(','), fin && pk < 20 && (['declick', 'gate'].includes(id) || !same(r, base)), 'peak ' + pk.toFixed(2)); }
  }
  // 4. chunked (long editor) == whole, for the stateful effects with the new curves
  const cin = noise(SR * 3 + 777), CH = 48000 + 1237, cases = [
    ['echo', { delayCurve: ramp(50, 400), feedbackCurve: ramp(10, 70), mixCurve: ramp(20, 90), tail: 0.5 }], ['reverb', { decayCurve: ramp(0.5, 6), dampCurve: ramp(10, 80), predelayCurve: ramp(5, 90), mixCurve: ramp(0, 100), tail: 0.5 }],
    ['chorus', { rateCurve: ramp(0.3, 5), delayCurve: ramp(10, 30), mixCurve: ramp(0, 100) }], ['flanger', { rateCurve: ramp(0.2, 4), delayCurve: ramp(0.5, 6), feedbackCurve: ramp(0, 80) }], ['vibrato', { rateCurve: ramp(2, 10) }],
    ['tremolo', { rateCurve: ramp(1, 15), depthCurve: ramp(20, 100) }], ['phaser', { rateCurve: ramp(0.2, 4), minfCurve: ramp(200, 600), feedbackCurve: ramp(0, 70), mixCurve: ramp(0, 100) }], ['wah', { rateCurve: ramp(0.3, 4), qCurve: ramp(1, 6), mixCurve: ramp(10, 100) }],
    ['duck', { thresholdCurve: ramp(-50, -10), amountCurve: ramp(3, 30), releaseCurve: ramp(50, 900) }]];
  for (const [id, pr] of cases) {
    const tail = pr.tail ? Math.round(pr.tail * SR) : 0, whole = await run(NEW, id, cin, pr), ch = await chunked(NEW, id, cin, pr, CH, tail), md = maxDiff(whole, [ch[0], ch[1]]);
    ok('chunked == whole: ' + id, md < 1e-5 && whole[0].length === ch[0].length, 'max abs diff ' + md.toExponential(2) + ', length ' + ch[0].length);
  }
  { // the time-warp plan in pieces (as the long editor reads it) equals the one-pass plan
    const N = SR * 6 + 123, pl = D.warpPlan('tempo', { percentCurve: ramp(60, 300) }, N), ps = D.warpPlan('pitch', { semitonesCurve: ramp(-5, 7), semitones: 0, cents: 0 }, N);
    let worst = 0, prev = -1; for (let o = 0; o < pl.frames; o += 997) { const p = pl.pos(o); worst = Math.max(worst, prev > p ? 1 : 0); prev = p; }
    ok('tempo plan: monotonic positions, ends at the selection end, ratio 1', worst === 0 && Math.abs(pl.pos(pl.frames - 1) - N) < 400 && pl.ratio(5) === 1 && ps.frames === N && Math.abs(ps.ratio(0) - Math.pow(2, -5 / 12)) < 1e-3 && Math.abs(ps.ratio(N - 1) - Math.pow(2, 7 / 12)) < 1e-3, 'frames ' + pl.frames + ', integral ' + (N * Math.log(300 / 60) / (300 / 60 - 1) * 1).toFixed(0));
  }
  { // 6. range clamping: out-of-range / NaN / Infinity / string curve points give finite output identical to the clamped curve; scalars are clamped too
    const n6 = noise(SR), prof6 = null; let bad = 0, checked = 0;
    for (const [id, fx] of Object.entries(EF)) {
      if (!fx.run || id === 'noiseReduce' || id === 'resample' || id === 'expr') continue;
      for (const q of fx.params.filter(q => q.type === 'curve' && Number.isFinite(q.min) && Number.isFinite(q.max) && !q.always)) {
        const span = q.max - q.min, wild = [{ x: 0, y: q.min - span * 50 }, { x: 0.3, y: NaN }, { x: 0.5, y: q.max + span * 1e6 }, { x: 0.7, y: 'abc' }, { x: 0.8, y: Infinity }, { x: 1, y: -Infinity }, { x: NaN, y: 3 }],
          b = fx.params.find(x => x.id === q.base), def = b ? b.def : (q.min + q.max) / 2, cl = v => Math.min(q.max, Math.max(q.min, v)),
          tame = [{ x: 0, y: q.min }, { x: 0.3, y: def }, { x: 0.5, y: q.max }, { x: 0.7, y: def }, { x: 0.8, y: q.max }, { x: 1, y: q.min }];
        let A, B; try { A = await run(D, id, n6, { [q.id]: wild }); B = await run(D, id, n6, { [q.id]: tame }); } catch (e) { bad++; console.log('  threw ' + id + '.' + q.id + ': ' + e.message); continue; }
        checked++; let fin = true; for (const x of A) for (let i = 0; i < x.length; i += 3) if (!Number.isFinite(x[i])) { fin = false; break; }
        if (!fin || !same(A, B)) { bad++; console.log('  mismatch ' + id + '.' + q.id + ' finite=' + fin + ' diff=' + maxDiff(A, B)); }
      }
      const sc = {}; for (const q of fx.params) if (q.type === 'num') sc[q.id] = q.id === 'tail' ? 0 : -1e9; // far below every minimum
      try { const r = await run(D, id, n6, sc); let fin = true; for (const x of r) for (let i = 0; i < x.length; i += 5) if (!Number.isFinite(x[i])) { fin = false; break; } if (!fin) { bad++; console.log('  scalar NaN ' + id); } } catch (e) { bad++; console.log('  scalar threw ' + id + ': ' + e.message); }
    }
    ok('out-of-range / NaN / Infinity / string curve points: finite and identical to the clamped curve (' + checked + ' curves)', bad === 0 && checked > 30, bad + ' problems');
    const huge = await run(D, 'echo', sine(SR / 2), { delay: 1e12, delayCurve: [{ x: 0, y: 1e12 }, { x: 1, y: 1e12 }], tail: 0 }), rv = await run(D, 'reverb', sine(SR / 2), { predelay: 1e12, predelayCurve: [{ x: 0, y: 1e12 }], tail: 0 });
    ok('huge delay / pre-delay: bounded by the setting maximum, no typed-array error', huge[0].length === SR / 2 && rv[0].length === SR / 2);
  }
  { // speed / tempo curves outside 25-400 % are clamped: output length cannot explode, and equals the clamped-curve plan
    const N = SR * 4, wild = D.warpPlan('speed', { percentCurve: [{ x: 0, y: -50 }, { x: 0.5, y: 0 }, { x: 1, y: 1e9 }] }, N), tame = D.warpPlan('speed', { percentCurve: [{ x: 0, y: 25 }, { x: 0.5, y: 25 }, { x: 1, y: 400 }] }, N), low = D.warpPlan('tempo', { percentCurve: flat(1) }, N), nan = D.warpPlan('tempo', { percentCurve: [{ x: 0, y: NaN }, { x: 1, y: 'x' }] }, N);
    ok('speed curve <= 0 floors at 25 %, >> 400 caps at 400 %', wild.frames === tame.frames && wild.frames <= N * 4 + 1 && low.frames === N * 4, wild.frames + ' vs ' + tame.frames + ', flat 1 % -> ' + low.frames);
    ok('NaN / string speed points use the default (finite plan)', nan && Number.isFinite(nan.frames) && nan.frames > 0, nan && nan.frames);
    const r = await run(D, 'speed', sine(SR), { percentCurve: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }); ok('speed 0 % drawn: output 4x length, finite', r[0].length === SR * 4 && r[0].every(Number.isFinite), r[0].length);
  }
  { // warpPlan memory is constant: at most 65,536 table entries however long, and the same positions as a fine table
    const N = 48000 * 3600 * 24 / 1, plan = D.warpPlan('speed', { percentCurve: ramp(50, 200) }, N), small = D.warpPlan('speed', { percentCurve: ramp(50, 200) }, SR * 60);
    // reference integral of 1 / speed (speed = 0.5 + 1.5 x): output time o(x) = N ln((0.5 + 1.5 x) / 0.5) / 1.5
    const oOf = x => N * Math.log((0.5 + 1.5 * x) / 0.5) / 1.5, ref = oOf(1), e = Math.abs(plan.frames - ref) / ref;
    ok('24 h selection: plan length = integral (rel. error ' + e.toExponential(1) + ')', e < 1e-4);
    let worst = 0; for (const t of [0.1, 0.3, 0.5, 0.8, 0.95]) { const o = plan.frames * t, x = plan.pos(o) / N; worst = Math.max(worst, Math.abs(oOf(x) - o) / SR); }
    ok('24 h plan: position error well under 20 ms', worst < 0.02, (worst * 1000).toFixed(3) + ' ms');
    ok('plan table capped', plan.tableSize <= 65537 && small.tableSize <= 65537 && plan.tableSize > 1000, plan.tableSize + ' entries (' + small.tableSize + ' for 60 s)');
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
