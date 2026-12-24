/* The video player and media editor share these controls and filter stages. */
(() => {
  'use strict';
  const controls = Object.freeze({
    brightness: { label: 'Brightness', min: 0, max: 200, step: 1, value: 100 },
    contrast: { label: 'Contrast', min: 0, max: 200, step: 1, value: 100 },
    saturation: { label: 'Saturation', min: 0, max: 200, step: 1, value: 100 },
    gamma: { label: 'Gamma', min: 0.2, max: 3, step: 0.05, value: 1 },
    hue: { label: 'Hue', min: -180, max: 180, step: 1, value: 0 },
  });
  const defaults = Object.freeze(Object.fromEntries(Object.entries(controls).map(([key, spec]) => [key, spec.value])));
  function filter(v, gamma) {
    const stages = ['brightness(' + v.brightness + '%)', 'contrast(' + v.contrast + '%)',
      'saturate(' + v.saturation + '%)', 'hue-rotate(' + v.hue + 'deg)'];
    if (v.gamma !== 1 && gamma) {
      for (const channel of gamma.querySelectorAll('feComponentTransfer > *')) channel.setAttribute('exponent', String(1 / v.gamma));
      stages.push('url(#' + gamma.id + ')');
    }
    return stages.join(' ');
  }
  /* Still pictures (image Save As with effects, and Paint): the same five settings, done as the CSS stages brightness,
     contrast, saturate and hue-rotate drawn through canvas ctx.filter, then gamma from a 256-entry table (gamma last, as in
     filter() above). One implementation for every still-picture path: writeRasterPNG and imageBlob in hmp-page-main.js,
     the converter in hmp-convert-img.js, and Paint's adjustments. */
  const stillCss = v => `brightness(${v.brightness / 100}) contrast(${v.contrast / 100}) saturate(${v.saturation / 100}) hue-rotate(${v.hue}deg)`;
  const needsCss = v => v.brightness !== 100 || v.contrast !== 100 || v.saturation !== 100 || v.hue !== 0;
  const NO_FILTER = 'Canvas color filters are not supported by this browser.';
  const friendly = () => Object.assign(new Error(NO_FILTER), { hmpFriendly: true });
  // 255 * (v / 255) ^ (1 / gamma) for v = 0..255, rounded by Uint8ClampedArray; null when gamma changes nothing.
  function gammaTable(gamma) {
    const g = 1 / Math.max(0.01, gamma ?? 1);
    if (g === 1) return null;
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) lut[i] = 255 * Math.pow(i / 255, g);
    return lut;
  }
  function applyTable(px, lut, end = px.length) {
    for (let i = 0; i < end; i += 4) { px[i] = lut[px[i]]; px[i + 1] = lut[px[i + 1]]; px[i + 2] = lut[px[i + 2]]; }
  }
  // Sets the CSS stages on a 2D context; throws a friendly error when the browser ignores canvas filters.
  function setFilter(ctx, css) {
    ctx.filter = css;
    if (!css || !ctx.filter || ctx.filter === 'none') throw friendly();
  }
  const canFilter = () => typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
  // The four CSS stages in plain arithmetic (the Filter Effects definitions), only for browsers without canvas filters.
  function cssPixels(px, end, v) {
    const b = v.brightness / 100, k = v.contrast / 100, s = v.saturation / 100, h = v.hue * Math.PI / 180, co = Math.cos(h), si = Math.sin(h);
    const S = [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s];
    const base = [0.213, 0.715, 0.072, 0.213, 0.715, 0.072, 0.213, 0.715, 0.072], A = [0.787, -0.715, -0.072, -0.213, 0.285, -0.072, -0.213, -0.715, 0.928], Z = [-0.213, -0.715, 0.928, 0.143, 0.140, -0.283, -0.787, 0.715, 0.072];
    const H = base.map((x, i) => x + co * A[i] + si * Z[i]), cl = x => x < 0 ? 0 : x > 1 ? 1 : x;
    for (let i = 0; i < end; i += 4) {
      let r = cl(px[i] / 255 * b), g = cl(px[i + 1] / 255 * b), bl = cl(px[i + 2] / 255 * b);
      r = cl((r - 0.5) * k + 0.5); g = cl((g - 0.5) * k + 0.5); bl = cl((bl - 0.5) * k + 0.5);
      let r2 = cl(S[0] * r + S[1] * g + S[2] * bl), g2 = cl(S[3] * r + S[4] * g + S[5] * bl), b2 = cl(S[6] * r + S[7] * g + S[8] * bl);
      px[i] = 255 * (H[0] * r2 + H[1] * g2 + H[2] * b2); px[i + 1] = 255 * (H[3] * r2 + H[4] * g2 + H[5] * b2); px[i + 2] = 255 * (H[6] * r2 + H[7] * g2 + H[8] * b2);
    }
  }
  // The whole still-picture colour on w x h RGBA pixels (Uint8ClampedArray), in place. scratch: reusable {a, b} canvases.
  // allowFallback: use the arithmetic stages when the browser has no canvas filters (Paint); otherwise throw a friendly error.
  function applyStill(px, w, h, v, scratch = {}, allowFallback = false) {
    const n = w * h * 4;
    if (needsCss(v)) {
      if (!canFilter()) { if (!allowFallback) throw friendly(); cssPixels(px, n, v); }
      else {
        const a = scratch.a ||= document.createElement('canvas'), b = scratch.b ||= document.createElement('canvas');
        if (a.width !== w || a.height !== h) { a.width = w; a.height = h; b.width = w; b.height = h; }
        const ca = a.getContext('2d'), cb = b.getContext('2d');
        ca.putImageData(new ImageData(px.subarray(0, n), w, h), 0, 0);
        cb.clearRect(0, 0, w, h); cb.filter = stillCss(v); cb.drawImage(a, 0, 0); cb.filter = 'none';
        px.set(cb.getImageData(0, 0, w, h).data.subarray(0, n), 0);
      }
    }
    const lut = gammaTable(v.gamma);
    if (lut) applyTable(px, lut, n);
  }
  const still = Object.freeze({ css: stillCss, needsCss, gammaTable, applyTable, setFilter, canFilter, apply: applyStill, NO_FILTER });
  globalThis.HMPVideoColor = { controls, defaults, filter, still };
})();
