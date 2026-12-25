// Deblurring effects of the sharp pack: Fix blurry photo, Smart sharpen, Shake reduction, Deconvolve (expert).
// All of them work on the luminance (colours keep their chroma), through the FFT deconvolution engine in pack-sharp-core.mjs.
import { clone, check, gaussBuf } from './core.mjs?v=7a922d3f';
import { guidedFilter } from './pack-sharp-local.mjs?v=31d45aef';
import { lumaPlane, applyLuma, makeKernel, gaussKernel, motionKernel, deconvolve, noiseSigma, edgeProfiles, estimateBlurSigma, estimateMotion, affordableIters, smooth, fitKernelSize } from './pack-sharp-core.mjs?v=025af77b';

const lerp = (a, b, t) => a + (b - a) * t;

// Blend a restored luma plane back: out = Y + k * (Z - Y), with a per-pixel factor array optional (tonal fade).
function finish(img, Y, Z, k, fade, opts) {
  const n = Y.length, R = new Float32Array(n);
  for (let p = 0; p < n; p++) R[p] = Y[p] + k * (fade ? fade[p] : 1) * (Z[p] - Y[p]);
  return applyLuma(img, Y, R, opts);
}
// edge-preserving smoothing of the restored plane, as strong as the noise and the Reduce noise setting say (guided filter, radius 2)
function quieten(Z, w, h, sn, dn, opts) {
  if (dn <= 0 || sn <= 0) return Z;
  const e = sn * 5 * dn;
  return guidedFilter(Z, Z, w, h, 2, e * e, opts);
}
// noise-aware regularisation shared by the automatic effects: detail 0..1, denoise 0..1
function regularise(sn, detail, denoise) {
  const f = 1 + denoise * 1.5;
  return { tv: Math.min((lerp(0.009, 0.003, detail) + sn * 0.3) * f, 0.016), nsr: (lerp(0.0022, 0.0004, detail) + (sn * 4) ** 2) * f };
}
const itersFor = (w, h, detail) => affordableIters(w, h, Math.round(lerp(10, 32, detail)));
const progress = (opts, v) => { if (opts && opts.onProgress) opts.onProgress(v); };

export const deblur = {
  'focus-fix'(img, p, opts) {
    const { width: w, height: h } = img;
    const Y = lumaPlane(img); progress(opts, 0.02);
    const sn = noiseSigma(Y, w, h), detail = p.detail / 100, strength = p.strength / 100;
    let sigma, k = 1;
    if (p.blur > 0) sigma = p.blur;
    else {
      const est = estimateBlurSigma(Y, w, h, opts).sigma;               // Gaussian-equivalent edge blur of the whole picture
      sigma = Math.sqrt(Math.max(est * est - 0.5 * 0.5, 0));          // what the camera's own edge softness already accounts for
      k = smooth(0.25, 0.8, sigma);                                     // an already sharp picture is left (almost) alone
    }
    sigma = fitKernelSize('gauss', sigma, w, h);
    if (k <= 0 || strength <= 0 || sigma < 0.25) return clone(img);
    progress(opts, 0.08);
    const reg = regularise(sn, detail, p.denoise / 100);
    const Z = quieten(deconvolve(Y, w, h, { kernel: gaussKernel(sigma), method: 'rl', iters: itersFor(w, h, detail), accel: true, init: 'wiener', guard: 0.2, guardRadius: Math.min(30, Math.ceil(sigma * 2) + 1), ...reg }, opts, 0.1, 0.95), w, h, sn, p.denoise / 100, opts);
    return finish(img, Y, Z, k * strength, null, opts);
  },

  'smart-sharpen'(img, p, opts) {
    const { width: w, height: h } = img;
    const Y = lumaPlane(img);
    if (p.amount <= 0) return clone(img);
    const kernel = p.remove === 'Lens blur' ? makeKernel('disc', fitKernelSize('disc', p.radius, w, h)) : p.remove === 'Motion blur' ? motionKernel(fitKernelSize('motion', p.radius, w, h), p.angle) : gaussKernel(fitKernelSize('gauss', p.radius, w, h));
    const sn = noiseSigma(Y, w, h), reg = regularise(sn, 0.55, p.noise / 100);
    const Z = quieten(deconvolve(Y, w, h, { kernel, method: 'rl', iters: itersFor(w, h, 0.5), accel: true, init: 'wiener', ...reg }, opts, 0.05, 0.95), w, h, sn, p.noise / 100, opts);
    let fade = null;
    if (p.shadowsFade > 0 || p.highlightsFade > 0) {                  // less sharpening in the darkest / lightest tones
      const B = gaussBuf(Float32Array.from(Y), w, h, 1, 2, 2, opts); fade = new Float32Array(w * h);
      const sw = Math.max(p.shadowsWidth / 100, 0.01), hw = Math.max(p.highlightsWidth / 100, 0.01);
      for (let q = 0; q < fade.length; q++) {
        const v = B[q], s = 1 - smooth(0, sw, v), l = smooth(1 - hw, 1, v);
        fade[q] = (1 - p.shadowsFade / 100 * s) * (1 - p.highlightsFade / 100 * l);
      }
    }
    return finish(img, Y, Z, p.amount / 100, fade, opts);
  },

  'shake-reduction'(img, p, opts) {
    const { width: w, height: h } = img;
    const Y = lumaPlane(img); progress(opts, 0.02);
    const detail = 1 - p.smoothing / 100;
    let len = p.length, ang = p.angle, k = 1;
    if (p.length <= 0 || p.autoAngle) {
      const m = estimateMotion(Y, w, h, opts);
      if (p.length <= 0) { len = m.length * 1.05; k = smooth(0.15, 0.45, m.confidence) * smooth(1.5, 3.5, len); }
      if (p.autoAngle) ang = m.angle;
      if (p.length > 0 && p.autoAngle) k = smooth(0.1, 0.3, m.confidence);
    }
    len = fitKernelSize('motion', len, w, h);
    if (k <= 0 || len < 1.5) return clone(img);
    progress(opts, 0.08);
    const sn = noiseSigma(Y, w, h), reg = regularise(sn, detail * 0.8, p.smoothing / 100 * 0.5), art = p.artifacts / 100;
    const Z = quieten(deconvolve(Y, w, h, { kernel: motionKernel(len, ang), method: 'rl', iters: itersFor(w, h, detail), accel: true, init: 'wiener', guard: lerp(0.5, 0.04, art), guardRadius: Math.min(40, Math.max(2, Math.round(len))), ...reg, nsr: reg.nsr * lerp(0.6, 2.5, art) * (1 + len / 12) }, opts, 0.1, 0.95), w, h, sn, p.smoothing / 100 * 0.6, opts);
    return finish(img, Y, Z, k, null, opts);
  },

  'deconvolve'(img, p, opts) {
    const { width: w, height: h } = img;
    const Y = lumaPlane(img);
    const shape = p.shape === 'Disc' ? 'disc' : p.shape === 'Motion' ? 'motion' : 'gauss';
    const kernel = makeKernel(shape, fitKernelSize(shape, p.size, w, h), p.angle);
    const nsr = 1e-6 + (p.noise / 100) ** 2 * 0.2, wiener = p.method === 'Wiener';
    const Z = deconvolve(Y, w, h, { kernel, method: wiener ? 'wiener' : 'rl', iters: Math.max(1, affordableIters(w, h, p.iterations)), accel: true, init: wiener ? 'wiener' : 'observed', nsr, tv: p.regularisation / 100 * 0.02, guard: 0 }, opts, 0.02, 0.97);
    return finish(img, Y, Z, 1, null, opts);
  },
};
void check; void edgeProfiles;
