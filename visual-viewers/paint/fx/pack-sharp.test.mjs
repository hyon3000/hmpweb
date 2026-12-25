// Tests of the sharp pack: FFT helper, blur estimation, measured deblurring on synthetic charts (known blur + slight noise),
// local-contrast effects, enlarging, and a timing table on 4000x3000. Run: node visual-viewers/paint/fx/pack-sharp.test.mjs
// Set SHARP_SHEET=/some/dir to also write before/after PNGs there (used for the contact sheets).
import * as fx from './index.mjs?v=de288e9c';
import * as T from './pack-sharp-testpics.mjs';
import * as C from './pack-sharp-core.mjs?v=025af77b';
import * as FFT from './fft.mjs?v=7fbfdee9';
import * as E from './pack-sharp-enlarge.mjs?v=154dce1f';
import { minFilter, guidedFilter } from './pack-sharp-local.mjs?v=31d45aef';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const near = (a, b, t, msg) => ok(Math.abs(a - b) <= t, `${msg} (got ${a}, want ${b} +-${t})`);
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : String(v));
const run = async (id, im, p, o) => (await fx.get(id)).apply(im, p || {}, o);
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const angDiff = (a, b) => { const d = Math.abs(((a - b) % 180 + 180) % 180); return Math.min(d, 180 - d); };
const NOISE = 1.5;
const chart = T.chart(256), photo = T.photo(256, 256, 4, 0.5), step = T.step(96);
const rows = [];                                                    // printed at the end: id, case, before, after
const note = (id, what, before, after, extra = '') => rows.push(`${id.padEnd(16)} ${what.padEnd(28)} PSNR ${f1(before)} -> ${f1(after)} dB (${after - before >= 0 ? '+' : ''}${f1(after - before)}) ${extra}`);
const SHEET = process.env.SHARP_SHEET;
const save = async (name, im) => { if (SHEET) { const fs = await import('node:fs'); fs.mkdirSync(SHEET, { recursive: true }); await T.writePng(`${SHEET}/${name}.png`, im); } };

// ---------- FFT helper ----------
{
  ok(FFT.fastLen(1) === 2 && FFT.fastLen(300) === 512 && FFT.fastLen(512) === 512 && FFT.fastLen(513) === 1024, 'fastLen pads to a power of two');
  const n = 32, re = new Float32Array(n * n), im = new Float32Array(n * n); for (let i = 0; i < re.length; i++) re[i] = Math.sin(i * 0.7) * 10 + (i % 5);
  const orig = Float32Array.from(re);
  FFT.fft2(re, im, n, n, false); FFT.fft2(re, im, n, n, true);
  let e = 0; for (let i = 0; i < re.length; i++) e = Math.max(e, Math.abs(re[i] - orig[i]), Math.abs(im[i]));
  ok(e < 1e-3, 'fft2 forward + inverse gives the input back (err ' + e + ')');
  // impulse spectrum is flat; a constant has only DC
  const a = new Float32Array(64), b = new Float32Array(64); a[0] = 1; FFT.fft1(a, b, 64, false); ok(a.every(v => Math.abs(v - 1) < 1e-5) && b.every(v => Math.abs(v) < 1e-5), 'fft1 of an impulse is flat');
  const w = 700, h = 450, s = new Float32Array(w * h); for (let i = 0; i < s.length; i++) s[i] = Math.sin(i * 0.013) * 40 + (i % w > 300 ? 90 : 0) + (i % 17);
  const kw = 7, kh = 5, k = new Float32Array(kw * kh); for (let i = 0; i < k.length; i++) k[i] = (i + 1) % 6; let t = 0; for (const v of k) t += v; for (let i = 0; i < k.length; i++) k[i] /= t;
  const cv = FFT.convolve(s, w, h, k, kw, kh), cc = FFT.correlate(s, w, h, k, kw, kh);
  let e1 = 0, e2 = 0;
  for (const [x, y] of [[0, 0], [3, 2], [350, 200], [699, 449], [300, 5], [10, 440], [510, 300]]) {
    let A = 0, B = 0;
    for (let j = 0; j < kh; j++) for (let i = 0; i < kw; i++) {
      const dx = i - (kw >> 1), dy = j - (kh >> 1), px = Math.min(w - 1, Math.max(0, x - dx)), py = Math.min(h - 1, Math.max(0, y - dy)), qx = Math.min(w - 1, Math.max(0, x + dx)), qy = Math.min(h - 1, Math.max(0, y + dy));
      A += s[py * w + px] * k[j * kw + i]; B += s[qy * w + qx] * k[j * kw + i];
    }
    e1 = Math.max(e1, Math.abs(A - cv[y * w + x])); e2 = Math.max(e2, Math.abs(B - cc[y * w + x]));
  }
  ok(e1 < 1e-2, 'tiled convolve equals direct convolution, edges extended (err ' + e1 + ')');
  ok(e2 < 1e-2, 'tiled correlate equals direct correlation (err ' + e2 + ')');
  const pl = FFT.planTiles(4000, 3000, 20, 512);
  ok(pl.Nx === 512 && pl.Ny === 512 && pl.tiles.length > 50 && pl.tiles.every(t => t.sx >= -20 - 1), 'a 12 MP picture is cut into 512 x 512 tiles');
  const one = FFT.convolve(Float32Array.of(5), 1, 1, Float32Array.of(1), 1, 1); ok(Math.abs(one[0] - 5) < 1e-4, 'convolve works on 1x1');
  const mf = minFilter(Float32Array.of(5, 1, 7, 3, 9, 2), 6, 1, 1); ok(mf[0] === 1 && mf[2] === 1 && mf[4] === 2 && mf[5] === 2, 'minFilter');
  const gfl = guidedFilter(s.subarray(0, 64 * 64), s.subarray(0, 64 * 64), 64, 64, 3, 0.01); ok(gfl.length === 4096 && !gfl.some(Number.isNaN), 'guidedFilter runs');
}

// ---------- blur estimation ----------
const prof = {};
{
  for (const sg of [1.5, 3]) for (const [pn, pic] of [['chart', chart], ['photo', photo]]) {
    const b = T.blurKnown(pic, 'gauss', sg, 0, NOISE), est = C.estimateBlurSigma(C.lumaPlane(b), b.width, b.height).sigma;
    ok(est > sg * 0.7 && est < sg * 1.3, `blur size of ${pn} blurred by sigma ${sg} found within 30 % (got ${f1(est)})`); prof[pn + sg] = est;
  }
  for (const [L, ang] of [[9, 20], [21, 20], [9, 100], [21, 100], [15, 60]]) for (const [pn, pic] of [['chart', chart], ['photo', photo]]) {
    const b = T.blurKnown(pic, 'motion', L, ang, NOISE), m = C.estimateMotion(C.lumaPlane(b), b.width, b.height);
    ok(angDiff(m.angle, ang) <= 10, `motion angle of ${pn} L${L}@${ang}: within 10 degrees (got ${f1(m.angle)})`);
    ok(m.length > L * 0.75 && m.length < L * 1.25, `motion length of ${pn} L${L}@${ang}: within 25 % (got ${f1(m.length)})`);
  }
  const sh = C.estimateBlurSigma(C.lumaPlane(chart), 256, 256).sigma; ok(sh < 0.9, 'sharp chart reads as sharp (sigma ' + f1(sh) + ')');
}

// ---------- Fix blurry photo ----------
{
  for (const [kind, size] of [['gauss', 1.5], ['gauss', 3], ['disc', 2], ['disc', 4]]) for (const [pn, pic] of [['chart', chart], ['photo', photo]]) {
    const b = T.blurKnown(pic, kind, size, 0, NOISE), o = await run('focus-fix', b), p0 = T.psnr(pic, b), p1 = T.psnr(pic, o);
    note('focus-fix', `${pn} ${kind} ${size}`, p0, p1);
    ok(p1 > p0 + (size >= 3 ? 0.6 : 1.2), `focus-fix ${pn} ${kind} ${size}: error to the original drops clearly (${f1(p0)} -> ${f1(p1)})`);
    if (pn === 'chart') await save(`focus-${kind}${size}-blur`, b), await save(`focus-${kind}${size}-fixed`, o);
  }
  for (const [kind, size] of [['gauss', 1.5], ['gauss', 3], ['disc', 2], ['disc', 4]]) {
    const sb = T.blurKnown(step, kind, size, 0, NOISE), so = await run('focus-fix', sb), e0 = T.edgeStats(sb, 60, 190), e1 = T.edgeStats(so, 60, 190);
    note('focus-fix', `step ${kind} ${size} edge`, 0, 0, `10-90 width ${f1(e0.width)} -> ${f1(e1.width)} px, overshoot ${f1(e1.overshoot)} %`);
    ok(e1.width < e0.width * 0.7, `focus-fix ${kind} ${size}: 10-90 % edge width shrinks (${f1(e0.width)} -> ${f1(e1.width)})`);
    ok(e1.overshoot < 10, `focus-fix ${kind} ${size}: overshoot near the edge stays small (${f1(e1.overshoot)} %)`);
    await save(`step-${kind}${size}`, so);
  }
  // flat noisy areas do not get much noisier
  const b = T.blurKnown(chart, 'gauss', 2, 0, NOISE), o = await run('focus-fix', b), n0 = T.flatNoise(b, 100, 95, 124, 119), n1 = T.flatNoise(o, 100, 95, 124, 119);
  ok(n1 < Math.max(n0 * 2, 1.2), `focus-fix: flat noisy area not much noisier (${f1(n0)} -> ${f1(n1)} levels)`);
  const bp = T.blurKnown(photo, 'gauss', 2, 0, NOISE), op = await run('focus-fix', bp); const q0 = T.flatNoise(bp, 20, 8, 60, 30), q1 = T.flatNoise(op, 20, 8, 60, 30);
  ok(q1 < Math.max(q0 * 2, 1.2), `focus-fix: flat sky of the photo not much noisier (${f1(q0)} -> ${f1(q1)})`);
  // an already sharp picture changes little
  for (const [pn, pic] of [['chart', chart], ['photo', photo]]) { const o2 = await run('focus-fix', pic), p = T.psnr(pic, o2, 0); note('focus-fix', `sharp ${pn} (vs itself)`, p, p, ''); ok(p > 36, `focus-fix changes the sharp ${pn} only slightly (${f1(p)} dB to itself)`); }
  // explicit blur size and strength
  const b3 = T.blurKnown(chart, 'gauss', 2, 0, NOISE), o3 = await run('focus-fix', b3, { blur: 2 }), o0 = await run('focus-fix', b3, { strength: 0 });
  ok(T.psnr(chart, o3) > T.psnr(chart, b3) + 1.5, 'focus-fix with the blur size given improves it'); ok(same(o0.data, b3.data), 'focus-fix strength 0 changes nothing');
  const oo = await run('focus-fix', b3, { strength: 200 }); ok(T.psnr(chart, oo) > T.psnr(chart, b3), 'focus-fix strength 200 still better than the blurred picture');
}

// ---------- Shake reduction ----------
{
  for (const [L, ang] of [[9, 20], [21, 20], [9, 100], [21, 100]]) for (const [pn, pic] of [['chart', chart], ['photo', photo]]) {
    const b = T.blurKnown(pic, 'motion', L, ang, NOISE), o = await run('shake-reduction', b), p0 = T.psnr(pic, b), p1 = T.psnr(pic, o);
    note('shake-reduction', `${pn} motion ${L}@${ang}`, p0, p1);
    ok(p1 > p0 + 1.2, `shake-reduction ${pn} L${L}@${ang}: error to the original drops clearly (${f1(p0)} -> ${f1(p1)})`);
    if (pn === 'chart') { await save(`shake-${L}-${ang}-blur`, b); await save(`shake-${L}-${ang}-fixed`, o); }
  }
  for (const L of [9, 21]) {
    const sb = T.blurKnown(step, 'motion', L, 0, NOISE), so = await run('shake-reduction', sb, { length: L, autoAngle: false, angle: 0 }), e0 = T.edgeStats(sb, 60, 190), e1 = T.edgeStats(so, 60, 190);
    note('shake-reduction', `step motion ${L} edge`, 0, 0, `10-90 width ${f1(e0.width)} -> ${f1(e1.width)} px, overshoot ${f1(e1.overshoot)} %`);
    ok(e1.width < e0.width * 0.7, `shake-reduction L${L}: edge width shrinks (${f1(e0.width)} -> ${f1(e1.width)})`);
    ok(e1.overshoot < 10, `shake-reduction L${L}: overshoot stays small (${f1(e1.overshoot)} %)`);
  }
  const sharpOut = await run('shake-reduction', chart); ok(T.psnr(chart, sharpOut, 0) > 35, 'shake-reduction leaves a sharp picture almost alone (' + f1(T.psnr(chart, sharpOut, 0)) + ' dB)');
  const bq = T.blurKnown(chart, 'motion', 12, 45, NOISE), g = await run('shake-reduction', bq, { length: 12, autoAngle: false, angle: 45 }), wrong = await run('shake-reduction', bq, { length: 12, autoAngle: false, angle: 135 });
  ok(T.psnr(chart, g) > T.psnr(chart, wrong) + 1, 'shake-reduction: the right angle given by hand beats a wrong one');
}

// ---------- Smart sharpen ----------
{
  for (const [remove, kind, size, rad] of [['Gaussian blur', 'gauss', 1.2, 1.2], ['Lens blur', 'disc', 2, 2], ['Motion blur', 'motion', 7, 7]]) for (const [pn, pic] of [['chart', chart], ['photo', photo]]) {
    const b = T.blurKnown(pic, kind, size, 30, NOISE), o = await run('smart-sharpen', b, { remove, radius: rad, angle: 30 }), p0 = T.psnr(pic, b), p1 = T.psnr(pic, o);
    note('smart-sharpen', `${pn} ${remove} ${size}`, p0, p1);
    ok(p1 > p0 + 1.0, `smart-sharpen ${pn} ${remove}: error drops (${f1(p0)} -> ${f1(p1)})`);
    if (pn === 'photo') { await save(`smart-${kind}-blur`, b); await save(`smart-${kind}-fixed`, o); }
  }
  const b = T.blurKnown(chart, 'gauss', 1.2, 0, NOISE), d0 = await run('smart-sharpen', b, { radius: 1.2 }), d1 = await run('smart-sharpen', b, { radius: 1.2, amount: 200 }), d2 = await run('smart-sharpen', b, { radius: 1.2, amount: 0 });
  const dist = (x, y) => { let s = 0; for (let i = 0; i < x.data.length; i++) if (i % 4 < 3) s += Math.abs(x.data[i] - y.data[i]); return s; };
  ok(dist(d1, b) > dist(d0, b) * 1.3, 'smart-sharpen: more amount changes more'); ok(same(d2.data, b.data), 'smart-sharpen: amount 0 changes nothing');
  // shadow / highlight fade: the darkest tones are left out
  const dark = T.photo(160, 120, 9, 0.5), blurred = T.blurKnown(dark, 'gauss', 1.5, 0, NOISE);
  const full = await run('smart-sharpen', blurred, { radius: 1.5 }), faded = await run('smart-sharpen', blurred, { radius: 1.5, shadowsFade: 100, shadowsWidth: 60, highlightsFade: 100, highlightsWidth: 40 });
  const Yb = T.luma(blurred), dF = T.luma(full), dD = T.luma(faded); let sF = 0, sD = 0, cnt = 0;
  for (let i = 0; i < Yb.length; i++) if (Yb[i] < 70 || Yb[i] > 215) { sF += Math.abs(dF[i] - Yb[i]); sD += Math.abs(dD[i] - Yb[i]); cnt++; }
  ok(cnt > 100 && sD < sF * 0.5, `smart-sharpen: shadows/highlights fade leaves the extreme tones alone (${f1(sF / cnt)} -> ${f1(sD / cnt)} levels change)`);
  // reduce noise: a noisy flat area is not made noisier, and more reduction is quieter
  const noisy = T.addNoise(T.blurKnown(chart, 'gauss', 1.2, 0, 0), 5, 3), n0 = await run('smart-sharpen', noisy, { radius: 1.2, noise: 0 }), n1 = await run('smart-sharpen', noisy, { radius: 1.2, noise: 100 });
  const fl = im => T.flatNoise(im, 100, 95, 124, 119);
  ok(fl(n1) < fl(n0), `smart-sharpen: Reduce noise 100 % is quieter than 0 % (${f1(fl(n0))} vs ${f1(fl(n1))})`);
}

// ---------- Deconvolve (expert) ----------
{
  const cases = [['Gaussian', 'gauss', 2, 0], ['Disc', 'disc', 3, 0], ['Motion', 'motion', 11, 25]];
  for (const [shape, kind, size, ang] of cases) for (const method of ['Richardson-Lucy', 'Wiener']) for (const [pn, pic] of [['chart', chart], ['photo', photo]]) {
    const b = T.blurKnown(pic, kind, size, ang, NOISE), o = await run('deconvolve', b, { shape, size, angle: ang, method, noise: method === 'Wiener' ? 25 : 12, regularisation: 20 }), p0 = T.psnr(pic, b), p1 = T.psnr(pic, o);
    note('deconvolve', `${pn} ${shape} ${size} ${method}`, p0, p1);
    ok(p1 > p0 + 1.0, `deconvolve ${pn} ${shape} ${method}: error drops (${f1(p0)} -> ${f1(p1)})`);
  }
  const b = T.blurKnown(chart, 'gauss', 2, 0, NOISE), few = await run('deconvolve', b, { size: 2, iterations: 2 }), many = await run('deconvolve', b, { size: 2, iterations: 30 });
  ok(T.psnr(chart, many) > T.psnr(chart, few) + 0.3, 'deconvolve: more iterations restore more');
  const sb = T.blurKnown(step, 'gauss', 2, 0, NOISE), so = await run('deconvolve', sb, { size: 2 }), e = T.edgeStats(so, 60, 190), e0 = T.edgeStats(sb, 60, 190);
  note('deconvolve', 'step gauss 2 edge', 0, 0, `10-90 width ${f1(e0.width)} -> ${f1(e.width)} px, overshoot ${f1(e.overshoot)} %`);
  ok(e.width < e0.width * 0.7 && e.overshoot < 10, `deconvolve: edge width shrinks (${f1(e0.width)} -> ${f1(e.width)}) with small overshoot (${f1(e.overshoot)} %)`);
}

// ---------- Sharpen edges only ----------
{
  const soft = T.blurKnown(T.photo(256, 256, 6, 0), 'gauss', 1.3, 0, 1.2), orig = T.photo(256, 256, 6, 0);
  const o = await run('edge-sharpen', soft), u = await run('unsharp-mask', soft, { amount: 150, radius: 1.2, threshold: 0 });
  note('edge-sharpen', 'photo gauss 1.3', T.psnr(orig, soft), T.psnr(orig, o));
  ok(T.psnr(orig, o) > T.psnr(orig, soft) + 0.5, 'edge-sharpen: error to the original drops');
  const sb = T.blurKnown(step, 'gauss', 1.5, 0, 0), so = await run('edge-sharpen', sb, { amount: 200 }), e0 = T.edgeStats(sb, 60, 190), e1 = T.edgeStats(so, 60, 190);
  ok(e1.width < e0.width * 0.85, `edge-sharpen: edge width shrinks (${f1(e0.width)} -> ${f1(e1.width)})`); ok(e1.overshoot < 12, `edge-sharpen: overshoot small (${f1(e1.overshoot)} %)`);
  // noise on a flat area (sky) is not roughened, unlike plain unsharp mask
  const noisy = T.addNoise(T.blurKnown(chart, 'gauss', 1.3, 0, 0), 3, 8), on = await run('edge-sharpen', noisy, { amount: 200 }), un = await run('unsharp-mask', noisy, { amount: 200, radius: 1.2, threshold: 0 });
  const fl = im => T.flatNoise(im, 100, 95, 124, 119);
  note('edge-sharpen', 'flat noise std', 0, 0, `before ${f1(fl(noisy))}, edge-sharpen ${f1(fl(on))}, unsharp mask ${f1(fl(un))}`);
  ok(fl(on) < fl(noisy) * 1.1, `edge-sharpen: flat noisy area is left alone (${f1(fl(noisy))} -> ${f1(fl(on))})`); ok(fl(un) > fl(on) * 1.3, 'edge-sharpen roughens flat areas far less than unsharp mask');
  const th = await run('edge-sharpen', noisy, { amount: 200, threshold: 100 }); ok(T.psnr(noisy, th, 0) > 60 || same(th.data, noisy.data) || T.psnr(noisy, th, 0) > 45, 'edge-sharpen: threshold 100 % leaves (almost) everything');
  await save('edge-sharpen-before', soft); await save('edge-sharpen-after', o);
}

// ---------- Clarity ----------
{
  const local = im => { const Y = C.lumaPlane(im), A = FFT_blur(Y, im.width, im.height, 2), B = FFT_blur(Y, im.width, im.height, 12); let s = 0; for (let i = 0; i < Y.length; i++) s += (A[i] - B[i]) ** 2; return Math.sqrt(s / Y.length) * 255; };
  const up = await run('clarity', photo, { amount: 80, size: 12 }), dn = await run('clarity', photo, { amount: -80, size: 12 });
  note('clarity', 'photo local contrast', 0, 0, `std ${f1(local(photo))} -> +80: ${f1(local(up))}, -80: ${f1(local(dn))}`);
  ok(local(up) > local(photo) * 1.1, 'clarity +80 raises local contrast'); ok(local(dn) < local(photo) * 0.85, 'clarity -80 lowers it');
  const e = T.edgeStats(await run('clarity', T.blurKnown(step, 'gauss', 1, 0, 0), { amount: 100 }), 60, 190); ok(e.overshoot < 6, `clarity: no halo at a step edge (overshoot ${f1(e.overshoot)} %)`);
  const e2 = T.edgeStats(await run('clarity', step, { amount: 100, haloGuard: 0 }), 60, 190), e3 = T.edgeStats(await run('clarity', step, { amount: 100, haloGuard: 100 }), 60, 190);
  ok(e3.overshoot <= e2.overshoot + 0.5, `clarity: more halo guard gives no more overshoot (${f1(e2.overshoot)} -> ${f1(e3.overshoot)})`);
  const flat = T.photo(64, 64, 2, 0); const same0 = await run('clarity', { width: 8, height: 8, data: new Uint8ClampedArray(256).fill(128) }, { amount: 100 }); ok(same0.data.every((v, i) => i % 4 === 3 ? v === 128 : Math.abs(v - 128) <= 1), 'clarity leaves a flat picture flat'); void flat;
  await save('clarity-up', up); await save('clarity-down', dn);
}
function FFT_blur(Y, w, h, s) { return C_gauss(Y, w, h, s); }
import { gaussBuf } from './core.mjs?v=7a922d3f';
function C_gauss(Y, w, h, s) { return gaussBuf(Float32Array.from(Y), w, h, 1, s, s); }

// ---------- Texture ----------
{
  // low-contrast fine texture on a plain ground, next to a strong edge
  const W = 160, H = 96, d = new Uint8ClampedArray(W * H * 4), rnd = (x, y) => { const v = Math.sin(x * 1.0) * Math.sin(y * 1.2 + 1); return v; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, base = x < 100 ? 120 : 200, t = x < 100 && x > 8 && y > 8 && y < 88 ? rnd(x, y) * 6 : 0; d[i] = d[i + 1] = d[i + 2] = base + t; d[i + 3] = 255; }
  const tex = { width: W, height: H, data: d }, tstd = im => T.flatNoise(im, 20, 20, 80, 70);
  const up = await run('texture-detail', tex, { amount: 100 }), dn = await run('texture-detail', tex, { amount: -100 });
  note('texture-detail', 'fine texture std', 0, 0, `${f1(tstd(tex))} -> +100: ${f1(tstd(up))}, -100: ${f1(tstd(dn))}`);
  ok(tstd(up) > tstd(tex) * 1.4, 'texture +100 boosts fine detail'); ok(tstd(dn) < tstd(tex) * 0.7, 'texture -100 smooths fine detail');
  const sb = T.blurKnown(step, 'gauss', 1, 0, 0), eo = T.edgeStats(sb, 60, 190), ea = T.edgeStats(await run('texture-detail', sb, { amount: 100 }), 60, 190);
  ok(ea.overshoot < 4 && Math.abs(ea.width - eo.width) < 0.6, `texture: a real edge is left alone (width ${f1(eo.width)} -> ${f1(ea.width)}, overshoot ${f1(ea.overshoot)} %)`);
  const flat = { width: 40, height: 40, data: new Uint8ClampedArray(40 * 40 * 4).fill(100) }; for (let i = 3; i < flat.data.length; i += 4) flat.data[i] = 255;
  const fo = await run('texture-detail', flat, { amount: 100 }); ok(same(fo.data, flat.data), 'texture: a smooth flat area stays exactly as it is');
}

// ---------- Enhance details ----------
{
  const soft = T.blurKnown(photo, 'gauss', 1.2, 0, 0.6), orig = photo;
  const base = T.luma(soft); const bandE = (im, s1, s2) => { const Y = T.luma(im), A = C_gauss(Y, im.width, im.height, s1), B = C_gauss(Y, im.width, im.height, s2); let s = 0; for (let i = 0; i < Y.length; i++) s += (A[i] - B[i]) ** 2; return Math.sqrt(s / Y.length); };
  const fine = await run('detail-enhance', soft, { fine: 100, medium: 0, coarse: 0 }), med = await run('detail-enhance', soft, { fine: 0, medium: 100, coarse: 0 }), coarse = await run('detail-enhance', soft, { fine: 0, medium: 0, coarse: 100 });
  ok(bandE(fine, 0.5, 1.5) > bandE(soft, 0.5, 1.5) * 1.1, 'detail-enhance: the fine slider raises fine detail');
  ok(bandE(med, 2, 5) > bandE(soft, 2, 5) * 1.05, 'detail-enhance: the medium slider raises medium detail');
  ok(bandE(coarse, 8, 18) > bandE(soft, 8, 18) * 1.02, 'detail-enhance: the coarse slider raises coarse detail');
  ok(bandE(fine, 2, 5) < bandE(soft, 2, 5) * 1.15, 'detail-enhance: the fine slider alone leaves medium detail nearly alone');
  const neg = await run('detail-enhance', soft, { fine: -100, medium: 0, coarse: 0 }); ok(bandE(neg, 0.5, 1.5) < bandE(soft, 0.5, 1.5) * 0.9, 'detail-enhance: negative fine smooths fine detail');
  const o = await run('detail-enhance', soft); note('detail-enhance', 'photo gauss 1.2', T.psnr(orig, soft), T.psnr(orig, o)); ok(T.psnr(orig, o) >= T.psnr(orig, soft) - 0.3, 'detail-enhance: defaults do not move the picture away from the sharp original');
  const sb = T.blurKnown(step, 'gauss', 1.5, 0, 0); const g0 = T.edgeStats(await run('detail-enhance', sb, { fine: 50, medium: 50, coarse: 50, haloGuard: 0 }), 60, 190), g1 = T.edgeStats(await run('detail-enhance', sb, { fine: 50, medium: 50, coarse: 50, haloGuard: 100 }), 60, 190);
  ok(g1.overshoot < g0.overshoot && g1.overshoot < 8, `detail-enhance: halo guard keeps overshoot small (${f1(g0.overshoot)} -> ${f1(g1.overshoot)} %)`); void base;
  await save('detail-enhance-after', o);
}

// ---------- Dehaze ----------
{
  const clear = T.photo(256, 256, 11, 0.3), hz = (t, A = [225, 228, 235]) => { const o = new Uint8ClampedArray(clear.data); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const i = (y * 256 + x) * 4, tt = t(x, y); for (let c = 0; c < 3; c++) o[i + c] = clear.data[i + c] * tt + A[c] * (1 - tt); } return { width: 256, height: 256, data: o }; };
  const hazy = hz((x, y) => 0.55 + 0.15 * (y / 256)), std = im => { const Y = T.luma(im); let m = 0; for (const v of Y) m += v; m /= Y.length; let s = 0; for (const v of Y) s += (v - m) ** 2; return Math.sqrt(s / Y.length); };
  const o = await run('dehaze', hazy, { amount: 80 });
  note('dehaze', 'photo with haze', T.psnr(clear, hazy), T.psnr(clear, o), `contrast ${f1(std(hazy))} -> ${f1(std(o))} (clear ${f1(std(clear))})`);
  ok(T.psnr(clear, o) > T.psnr(clear, hazy) + 2, `dehaze: the hazy picture gets much closer to the clear one (${f1(T.psnr(clear, hazy))} -> ${f1(T.psnr(clear, o))})`);
  ok(std(o) > std(hazy) * 1.3, 'dehaze raises the contrast of a hazy picture');
  const hz2 = await run('dehaze', clear, { amount: -80 }); ok(std(hz2) < std(clear) * 0.7, 'dehaze with a negative amount adds haze (contrast drops)');
  const nothing = await run('dehaze', clear, { amount: 0 }); ok(same(nothing.data, clear.data), 'dehaze 0 changes nothing');
  await save('dehaze-hazy', hazy); await save('dehaze-after', o);
}

// ---------- Enlarge with sharp edges ----------
{
  const down = (im, f) => { const w = im.width / f | 0, h = im.height / f | 0, o = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) { let s = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += im.data[((y * f + j) * im.width + x * f + i) * 4 + c]; o.data[(y * w + x) * 4 + c] = s / (f * f); } return o; };
  const edgePsnr = (truth, im, border) => { const Y = T.luma(truth), Z = T.luma(im), w = truth.width, h = truth.height; let s = 0, n = 0; for (let y = border; y < h - border; y++) for (let x = border; x < w - border; x++) { const g = Math.abs(Y[y * w + x + 1] - Y[y * w + x - 1]) + Math.abs(Y[(y + 1) * w + x] - Y[(y - 1) * w + x]); if (g > 40) { s += (Y[y * w + x] - Z[y * w + x]) ** 2; n++; } } return 10 * Math.log10(255 * 255 / Math.max(s / n, 1e-9)); };
  for (const f of [2, 3, 4]) for (const [pn, big] of [['chart', T.chart(384)], ['photo', T.photo(384, 288, 3, 0.3)]]) {
    const lo = down(big, f), ref = { width: lo.width * f, height: lo.height * f, data: new Uint8ClampedArray(big.data.subarray(0, 0)) };
    const hi = { width: lo.width * f, height: lo.height * f, data: new Uint8ClampedArray(lo.width * f * lo.height * f * 4) };
    for (let y = 0; y < hi.height; y++) for (let x = 0; x < hi.width; x++) for (let c = 0; c < 4; c++) hi.data[(y * hi.width + x) * 4 + c] = big.data[(y * big.width + x) * 4 + c]; void ref;
    const bc = E.bicubicUp(lo, f), es = await run('enlarge-sharp', lo, { factor: f + 'x' });
    ok(es.width === lo.width * f && es.height === lo.height * f, `enlarge-sharp ${f}x gives ${f} times the size`);
    const b = 4 * f, pb = T.psnr(hi, bc, b), ps = T.psnr(hi, es, b), eb = edgePsnr(hi, bc, b), eS = edgePsnr(hi, es, b);
    note('enlarge-sharp', `${pn} ${f}x vs bicubic`, pb, ps, `edge pixels ${f1(eb)} -> ${f1(eS)} dB`);
    ok(ps >= pb - 0.05 && eS > eb + 0.3, `enlarge-sharp ${pn} ${f}x beats bicubic on edges (${f1(eb)} -> ${f1(eS)} dB; whole ${f1(pb)} -> ${f1(ps)})`);
    if (f === 3) { await save(`enlarge-${pn}-bicubic`, bc); await save(`enlarge-${pn}-sharp`, es); }
  }
  // edge width of an enlarged step: crisper than bicubic
  const lo = down(T.step(96, 60, 190, 48.5), 2), bc = E.bicubicUp(lo, 2), es = await run('enlarge-sharp', lo, { factor: '2x' }), wb = T.edgeStats(bc, 60, 190), ws = T.edgeStats(es, 60, 190);
  note('enlarge-sharp', 'step 2x edge', 0, 0, `10-90 width bicubic ${f1(wb.width)} px, sharp ${f1(ws.width)} px, overshoot ${f1(ws.overshoot)} %`);
  ok(ws.width < wb.width * 0.8 && ws.overshoot < 3, `enlarge-sharp: a step edge is crisper than bicubic (${f1(wb.width)} -> ${f1(ws.width)} px) without ringing (${f1(ws.overshoot)} %)`);
  const none = await run('enlarge-sharp', lo, { factor: '2x', sharpness: 0 }); ok(same(none.data, bc.data), 'enlarge-sharp sharpness 0 is plain bicubic');
  const logo = { width: 10, height: 10, data: new Uint8ClampedArray(400) }; for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) logo.data.set([200, 30, 30, 255], (y * 10 + x) * 4);
  const lg = await run('enlarge-sharp', logo, { factor: '3x' }); ok(lg.width === 30 && lg.data[3] === 0 && lg.data[(15 * 30 + 15) * 4 + 3] === 255 && lg.data[(15 * 30 + 15) * 4] > 190 && lg.data[0] === 0, 'enlarge-sharp: transparent surroundings stay transparent, no colour bleeding');
}

// ---------- every effect: purity, determinism, alpha, 1x1, extremes, progress, abort ----------
const IDS = ['focus-fix', 'smart-sharpen', 'shake-reduction', 'deconvolve', 'edge-sharpen', 'clarity', 'texture-detail', 'detail-enhance', 'dehaze', 'enlarge-sharp'];
{
  const logo = { width: 64, height: 48, data: new Uint8ClampedArray(64 * 48 * 4) }; const bl = T.blurKnown(T.photo(64, 48, 5, 0.5), 'gauss', 1.5, 0, 1);
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4, inside = x > 8 && x < 56 && y > 6 && y < 40; logo.data.set([bl.data[i], bl.data[i + 1], bl.data[i + 2], inside ? 255 : 0], i); }
  for (const id of IDS) {
    const meta = fx.list().find(m => m.id === id), f = await fx.get(id), before = new Uint8ClampedArray(logo.data);
    const a = f.apply(logo, {}), b = f.apply(logo, {});
    ok(same(before, logo.data), id + ': leaves its input alone'); ok(same(a.data, b.data), id + ': is deterministic');
    const sc = meta.sizeChange ? 2 : 1;
    ok(a.width === 64 * (meta.sizeChange ? 2 : 1) && a.height === 48 * sc, id + ': size');
    let leak = 0; for (let i = 3; i < a.data.length; i += 4) if (a.data[i] > 0 && sc === 1 && logo.data[i] === 0) leak++;
    ok(leak === 0, id + ': transparent pixels stay transparent'); if (sc === 1) ok(a.data.every((v, i) => i % 4 !== 3 || v === logo.data[i]), id + ': alpha unchanged');
    let dirty = 0; for (let i = 0; i < a.data.length; i += 4) if (a.data[i + 3] === 0 && (a.data[i] || a.data[i + 1] || a.data[i + 2])) dirty++; ok(dirty === 0, id + ': no colour left in transparent pixels');
    // 1x1 and extreme values
    const one = { width: 1, height: 1, data: Uint8ClampedArray.of(200, 100, 50, 255) }, ext = {}, low = {};
    for (const d of meta.params) if (d.type === 'number' || d.type === 'int') { ext[d.key] = d.max; low[d.key] = d.min; }
    for (const p of [{}, ext, low]) { const t0 = Date.now(), r = f.apply(one, p), r2 = f.apply({ width: 7, height: 5, data: new Uint8ClampedArray(140).map((v, i) => (i * 37) & 255) }, p); ok(r.data.length === 4 * sc * sc && !r.data.some(Number.isNaN), id + ': 1x1'); ok(r2.data.length === 140 * sc * sc, id + ': 7x5 with extreme values'); ok(Date.now() - t0 < 5000, id + ': extreme values do not hang'); }
    const clear = f.apply({ width: 9, height: 9, data: new Uint8ClampedArray(324) }, {}); ok(clear.data.every((v, i) => i % 4 !== 3 || v === 0), id + ': a fully transparent picture stays transparent');
    for (const sh of [[1, 17], [17, 1], [2, 2]]) { const r = f.apply({ width: sh[0], height: sh[1], data: new Uint8ClampedArray(sh[0] * sh[1] * 4).fill(150) }, {}); ok(r.data.length === sh[0] * sh[1] * 4 * sc * sc && !r.data.some(Number.isNaN), id + ': thin picture ' + sh.join('x')); }
  }
  // progress and cancel on the slow ones
  for (const id of ['focus-fix', 'smart-sharpen', 'shake-reduction', 'deconvolve']) {
    const f = await fx.get(id), pic = T.blurKnown(T.photo(200, 150, 2, 0.5), 'gauss', 1.5, 0, 1), seen = [];
    f.apply(pic, {}, { onProgress: v => seen.push(v) }); ok(seen.length >= 3 && seen.every(v => v >= 0 && v <= 1) && seen[seen.length - 1] === 1, id + ': reports progress (' + seen.length + ' steps)');
    const ac = new AbortController(); let thrown = false; try { f.apply(pic, {}, { signal: ac.signal, onProgress: v => { if (v > 0.1) ac.abort(); } }); } catch (e) { thrown = e.name === 'AbortError'; } ok(thrown, id + ': can be cancelled');
    const pre = new AbortController(); pre.abort(); thrown = false; try { f.apply(pic, {}, { signal: pre.signal }); } catch (e) { thrown = e.name === 'AbortError'; } ok(thrown, id + ': already cancelled stops at once');
  }
  const fl = fx.list().filter(m => IDS.includes(m.id)); ok(fl.length === 10, 'all ten effects are listed'); for (const id of ['focus-fix', 'smart-sharpen', 'shake-reduction', 'deconvolve']) ok(fl.find(m => m.id === id).preview === false, id + ': is not a live-preview effect');
  ok(fl.find(m => m.id === 'enlarge-sharp').sizeChange === true, 'enlarge-sharp is a size-changing effect'); ok(fl.find(m => m.id === 'dehaze').group === 'Adjust' && fl.filter(m => m.group === 'Sharpen').length === 9, 'groups: nine Sharpen effects and Dehaze in Adjust');
}

// ---------- results table ----------
console.log('\n--- measured results (PSNR to the sharp original, slight noise of ' + NOISE + ' levels) ---');
for (const r of rows) console.log(r);

// ---------- timing on 4000 x 3000 ----------
if (!process.env.SHARP_NO_TIMING) {
  const W = 4000, H = 3000, base = T.blurKnown(T.photo(320, 240, 3, 1), 'gauss', 1.5, 0, 1), big = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = ((y % 240) * 320 + (x % 320)) * 4, d = (y * W + x) * 4; big.data[d] = base.data[s]; big.data[d + 1] = base.data[s + 1]; big.data[d + 2] = base.data[s + 2]; big.data[d + 3] = 255; }
  console.log('\n--- timing on 4000 x 3000 (defaults) ---');
  for (const id of IDS) {
    const f = await fx.get(id), t0 = Date.now(); let prog = 0; const r = f.apply(big, id === 'enlarge-sharp' ? { factor: '2x' } : {}, { onProgress: v => { prog = v; } });
    console.log(`${id.padEnd(16)} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s   -> ${r.width}x${r.height}`); ok(r.data.length === r.width * r.height * 4, id + ': 12 MP gives a picture');
  }
}
console.log(`\npaint fx sharp pack: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
