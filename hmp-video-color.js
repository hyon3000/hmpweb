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
  globalThis.HMPVideoColor = { controls, defaults, filter };
})();
