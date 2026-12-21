/* Regression + numeric test for the audio editors' "over time" curves (hmp-curve-eval.js + hmp-audio-dsp.js).
 * Run: taskset -c 0-2 nice -n 19 node test-audio-curves.cjs [old-dsp.js]   (old-dsp.js = the pre-curve hmp-audio-dsp.js for the bit-identical check) */
const fs = require('fs'), vm = require('vm'), path = require('path');
const load = (files) => { const c = { console, Math, Float32Array, Float64Array, Uint32Array, Int32Array, Uint8Array, Uint16Array, Map, Set, Promise, setTimeout }; c.self = c.globalThis = c; vm.createContext(c); for (const f of files) vm.runInContext(fs.readFileSync(f, 'utf8'), c, { filename: f }); return c; };
const dir = __dirname, oldFile = process.argv[2];
const NEW = load(['hmp-eq-math.js', 'hmp-curve-eval.js', 'hmp-fft.js', 'hmp-audio-dsp.js'].map(f => path.join(dir, f))).HmpAudioDsp;
const OLD = oldFile ? load([path.join(dir, 'hmp-eq-math.js'), path.join(dir, 'hmp-fft.js'), oldFile]).HmpAudioDsp : null;
const SR = 44100; let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) fails++; };
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const noise = (n, nch = 2) => Array.from({ length: nch }, () => Float32Array.from({ length: n }, () => rnd() * 2 - 1));
const sine = (n, f = 440, nch = 2) => Array.from({ length: nch }, () => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * f * i / SR)));
const copy = c => c.map(x => x.slice());
const dataOf = r => r && r.data ? r.data : r;
const same = (a, b) => a.length === b.length && a.every((x, c) => { if (x.length !== b[c].length) return false; for (let i = 0; i < x.length; i++) if (!Object.is(x[i], b[c][i])) return false; return true; });
const maxDiff = (a, b) => { let m = 0; a.forEach((x, c) => { const n = Math.min(x.length, b[c].length); for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(x[i] - b[c][i])); }); return m; };
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const db = v => 20 * Math.log10(v);
async function run(D, id, chs, p, ctx) { const fx = D.EFFECTS[id]; const x = copy(chs); const r = await fx.run(x, SR, Object.assign(D.defaultsOf(id), p), ctx || { tick: async () => { } }); return dataOf(r) || x; }
// the long editor's loop: chunks with a carried state; echo/reverb get a silent tail with the same carry
async function chunked(D, id, chs, p, CH, tailN) {
  const fx = D.EFFECTS[id], N = chs[0].length, carry = {}, outs = chs.map(() => []), pp = Object.assign(D.defaultsOf(id), p, tailN ? { tail: 0 } : {});
  for (let pos = 0; pos < N; pos += CH) { const n = Math.min(CH, N - pos), d = chs.map(x => x.slice(pos, pos + n)); const r = await fx.run(d, SR, pp, { carry, offset: pos, total: N, tick: async () => { } }); (dataOf(r) || d).forEach((x, c) => outs[c].push(x.slice(0, n))); }
  for (let t = 0; t < tailN; t += CH) { const k = Math.min(CH, tailN - t), z = chs.map(() => new Float32Array(k)); const r = await fx.run(z, SR, pp, { carry, offset: N + t, total: N, tick: async () => { } }); (dataOf(r) || z).forEach((x, c) => outs[c].push(x.slice(0, k))); }
  return outs.map(a => { const o = new Float32Array(a.reduce((s, x) => s + x.length, 0)); let q = 0; for (const x of a) { o.set(x, q); q += x.length; } return o; });
}
(async () => {
  // 1. no curve => bit-identical to the old library
  if (OLD) {
    const inp = noise(SR * 2);
    for (const [id, pr] of [['amplify', {}], ['amplify', { db: -7.5 }], ['envelope', {}], ['pan', {}], ['pan', { pan: 63, law: 'linear' }], ['echo', {}], ['echo', { mix: 80, feedback: 70 }], ['reverb', {}], ['chorus', {}], ['chorus', { mix: 90, depth: 9 }], ['flanger', {}], ['vibrato', {}], ['vibrato', { depth: 4 }], ['tremolo', {}], ['tremolo', { depth: 100, rate: 9 }]]) {
      const a = await run(OLD, id, inp, pr), b = await run(NEW, id, inp, pr);
      ok('no-curve identical: ' + id + ' ' + JSON.stringify(pr), same(a, b));
      const c = await run(NEW, id, inp, Object.assign({}, pr, { dbCurve: [], panCurve: [], mixCurve: [], depthCurve: [], curve: [] })); ok('  empty arrays identical: ' + id, same(a, c));
    }
  }
  // 2. amplify curve 0 dB -> -20 dB over 10 s: RMS per second follows the curve
  const L = 10 * SR, s10 = sine(L);
  let r = await run(NEW, 'amplify', s10, { dbCurve: [{ x: 0, y: 0 }, { x: 1, y: -20 }] });
  let worst = 0; for (let s = 0; s < 10; s++) { const mid = (s + 0.5) / 10 * (L - 1) / (L - 1), want = -20 * mid; worst = Math.max(worst, Math.abs(db(rms(r[0], s * SR, (s + 1) * SR) / rms(s10[0], s * SR, (s + 1) * SR)) - want)); }
  ok('amplify curve follows 0 -> -20 dB', worst < 0.3, 'max error ' + worst.toFixed(3) + ' dB');
  r = await run(NEW, 'amplify', s10, { dbCurve: [{ x: 0, y: 0, m: 's' }, { x: .5, y: -20 }, { x: 1, y: -20 }] }); ok('step shape holds then jumps', Math.abs(db(rms(r[0], SR, 2 * SR) / rms(s10[0], SR, 2 * SR))) < 0.05 && Math.abs(db(rms(r[0], 7 * SR, 8 * SR) / rms(s10[0], 7 * SR, 8 * SR)) + 20) < 0.05);
  // envelope curve vs old text envelope (same shape): same numbers
  if (OLD) { const a = await run(OLD, 'envelope', s10, { points: '0 = 0, 5 = -20, 10 = -6' }), b = await run(NEW, 'envelope', s10, { points: '', curve: [{ x: 0, y: 0 }, { x: .5, y: -20 }, { x: 1, y: -6 }] }); ok('envelope curve == old text envelope', maxDiff(a, b) < 2e-4, 'max diff ' + maxDiff(a, b).toExponential(2)); }
  const old2 = await run(NEW, 'envelope', s10, { points: '0 = 0, 5 = -20, 10 = -6' }); ok('envelope old text params still work', old2[0] !== undefined && Math.abs(db(rms(old2[0], 4.9 * SR | 0, 5 * SR | 0) / 0.3535)) > 15);
  // 3. pan curve L -> R (equal power)
  r = await run(NEW, 'pan', sine(L), { panCurve: [{ x: 0, y: -100 }, { x: 1, y: 100 }] });
  const l0 = rms(r[0], 0, SR / 2), r0 = rms(r[1], 0, SR / 2), l1 = rms(r[0], L - SR / 2, L), r1 = rms(r[1], L - SR / 2, L), mid = rms(r[0], L / 2 - 2000, L / 2 + 2000) / rms(r[1], L / 2 - 2000, L / 2 + 2000);
  ok('pan curve L -> R', l0 > 10 * r0 && r1 > 10 * l0 * 0 + 10 * l1 && Math.abs(mid - 1) < 0.02 && true, `start L/R ${(l0 / r0).toFixed(1)}, end R/L ${(r1 / l1).toFixed(1)}, centre L/R ${mid.toFixed(3)}`);
  { const p0 = (await run(NEW, 'pan', sine(L), { panCurve: [{ x: 0, y: 0 }, { x: 1, y: 0 }] })); const e = Math.hypot(rms(p0[0], 0, SR), rms(p0[1], 0, SR)), e1 = Math.hypot(rms(r[0], 4 * SR, 5 * SR), rms(r[1], 4 * SR, 5 * SR)); ok('pan equal power (constant total)', Math.abs(e / e1 - 1) < 0.02, (e / e1).toFixed(3)); }
  // 4. chorus mix 0 -> 100 %: dry at start, wet at the end (difference vs dry)
  const nz = noise(L); r = await run(NEW, 'chorus', nz, { mixCurve: [{ x: 0, y: 0 }, { x: 1, y: 100 }] });
  const dd = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += (r[0][i] - nz[0][i]) ** 2; return Math.sqrt(s / (b - a)); };
  ok('chorus mix curve 0 -> 100 %', dd(0, SR / 20) < 0.02 && dd(L - SR, L) > 0.5, `first 50 ms diff ${dd(0, SR / 20).toFixed(4)}, last second diff ${dd(L - SR, L).toFixed(3)}`);
  // 5. chunked == whole (numerically) for every streamed curve effect
  const inp = noise(SR * 3 + 777), CH = 48000 + 1237;
  const cases = [['amplify', { dbCurve: [{ x: 0, y: 6 }, { x: .4, y: -30 }, { x: 1, y: 0, m: 'c' }] }], ['pan', { panCurve: [{ x: 0, y: -100 }, { x: 1, y: 100 }] }], ['envelope', { curve: [{ x: 0, y: -40 }, { x: .5, y: 0 }, { x: 1, y: -40 }] }],
    ['tremolo', { depthCurve: [{ x: 0, y: 0 }, { x: 1, y: 100 }] }], ['chorus', { mixCurve: [{ x: 0, y: 0 }, { x: 1, y: 100 }], depthCurve: [{ x: 0, y: 1 }, { x: 1, y: 12, m: 'c' }] }],
    ['flanger', { mixCurve: [{ x: 0, y: 0 }, { x: 1, y: 100 }], depthCurve: [{ x: 0, y: .5 }, { x: 1, y: 7 }] }], ['vibrato', { depthCurve: [{ x: 0, y: .2 }, { x: 1, y: 5 }] }],
    ['echo', { mixCurve: [{ x: 0, y: 0 }, { x: 1, y: 100 }], tail: 0.5 }], ['reverb', { mixCurve: [{ x: 0, y: 0 }, { x: 1, y: 100 }], tail: 0.5 }]];
  for (const [id, pr] of cases) {
    const tail = pr.tail ? Math.round(pr.tail * SR) : 0, whole = await run(NEW, id, inp, pr), ch = await chunked(NEW, id, inp, pr, CH, tail);
    const md = maxDiff(whole, [ch[0], ch[1]]); ok('chunked == whole: ' + id, md < 1e-6 && whole[0].length === ch[0].length, 'max abs diff ' + md.toExponential(2) + ', length ' + ch[0].length);
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
