/* Pixel-based looks for the media editor: exposure, temperature, tint, highlights, shadows, vibrance, master curve,
 * grayscale, sepia, invert, blur, sharpen, vignette, pixelate, mirror, flip and chroma key.
 * Preview and export both call process() on the same ImageData (no CSS filters), so they show the same picture.
 * Everything is O(pixels) with fixed scratch buffers: memory stays flat while playing or exporting. */
(() => {
  'use strict';
  const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
  // Numeric looks (all can be keyframed) and their default / slider range.
  const SPEC = {
    exposure: { label: 'Exposure (EV)', min: -3, max: 3, step: 0.05, value: 0 },
    temperature: { label: 'Temperature (cool to warm)', min: -100, max: 100, step: 1, value: 0 },
    tint: { label: 'Tint (green to magenta)', min: -100, max: 100, step: 1, value: 0 },
    highlights: { label: 'Highlights', min: -100, max: 100, step: 1, value: 0 },
    shadows: { label: 'Shadows', min: -100, max: 100, step: 1, value: 0 },
    vibrance: { label: 'Vibrance', min: -100, max: 100, step: 1, value: 0 },
    grayscale: { label: 'Grayscale (%)', min: 0, max: 100, step: 1, value: 0 },
    sepia: { label: 'Sepia (%)', min: 0, max: 100, step: 1, value: 0 },
    invert: { label: 'Invert (%)', min: 0, max: 100, step: 1, value: 0 },
    blur: { label: 'Blur (px)', min: 0, max: 40, step: 1, value: 0 },
    sharpen: { label: 'Sharpen (%)', min: 0, max: 100, step: 1, value: 0 },
    vignette: { label: 'Vignette (%)', min: 0, max: 100, step: 1, value: 0 },
    pixelate: { label: 'Pixelate (block px)', min: 0, max: 64, step: 1, value: 0 },
    keyTolerance: { label: 'Key tolerance (%)', min: 0, max: 100, step: 1, value: 40 },
    keySpill: { label: 'Key spill removal (%)', min: 0, max: 100, step: 1, value: 50 },
  };
  const KEYS = Object.keys(SPEC);
  const S_CURVE = [{ x: 0, y: 0 }, { x: 0.25, y: 0.18 }, { x: 0.75, y: 0.82 }, { x: 1, y: 1 }];
  const PRESETS = [
    ['none', 'No filter', {}],
    ['grayscale', 'Grayscale', { grayscale: 100 }],
    ['sepia', 'Sepia', { sepia: 100 }],
    ['vintage', 'Vintage', { sepia: 45, vignette: 45, shadows: 20, temperature: 15 }],
    ['cool', 'Cool', { temperature: -40, tint: -5 }],
    ['warm', 'Warm', { temperature: 40, tint: 5 }],
    ['contrast', 'High contrast', { curve: S_CURVE }],
    ['blur', 'Blur', { blur: 8 }],
    ['sharpen', 'Sharpen', { sharpen: 60 }],
    ['vignette', 'Vignette', { vignette: 70 }],
    ['pixelate', 'Pixelate', { pixelate: 12 }],
    ['mirror', 'Mirror (left-right)', { mirror: true }],
    ['flip', 'Flip (upside down)', { flip: true }],
    ['invert', 'Invert', { invert: 100 }],
    ['keygreen', 'Green screen (chroma key)', { key: 'green', keyTolerance: 40, keySpill: 50 }],
    ['keyblue', 'Blue screen (chroma key)', { key: 'blue', keyTolerance: 40, keySpill: 50 }],
  ];
  const defaults = () => Object.fromEntries(KEYS.map(k => [k, SPEC[k].value]));
  const hasLook = look => !!look && (look.mirror || look.flip || (look.key && look.key !== 'off') || look.curve?.length ||
    KEYS.some(k => look[k] !== undefined && look[k] !== SPEC[k].value && !(k.startsWith('key') && !look.key)));
  // Effective parameters at one moment. get(key) returns the (possibly keyframed) number for a numeric key.
  function params(look, get) {
    const p = { key: look?.key && look.key !== 'off' ? look.key : 'off', mirror: !!look?.mirror, flip: !!look?.flip, curve: look?.curve?.length ? look.curve : null };
    for (const k of KEYS) { const v = get ? get(k) : look?.[k]; p[k] = Number.isFinite(v) ? clamp(v, SPEC[k].min, SPEC[k].max) : SPEC[k].value; }
    return p;
  }
  const colourActive = p => p.exposure || p.temperature || p.tint || p.highlights || p.shadows || p.vibrance || p.curve || p.grayscale || p.sepia || p.invert;
  const active = p => !!(p && (p.mirror || p.flip || p.key !== 'off' || p.blur >= 1 || p.sharpen || p.vignette || p.pixelate >= 2 || colourActive(p)));
  // Piecewise-linear master curve with flat ends (the same line the curve graph draws).
  function curveValue(points, x) {
    if (x <= points[0].x) return points[0].y;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (x <= b.x) return b.x === a.x ? b.y : a.y + (b.y - a.y) * ((x - a.x) / (b.x - a.x));
    }
    return points.at(-1).y;
  }
  // Three 256-entry lookup tables (R, G, B): exposure, white balance, shadows/highlights, master curve.
  function makeLuts(p) {
    const gain = [1 + 0.3 * p.temperature / 100, 1 - 0.3 * p.tint / 100, 1 - 0.3 * p.temperature / 100];
    const ev = Math.pow(2, p.exposure), sh = p.shadows / 100 * 0.35, hl = p.highlights / 100 * 0.35;
    return gain.map(g => {
      const lut = new Uint8Array(256);
      for (let v = 0; v < 256; v++) {
        let x = clamp(v / 255 * ev * g, 0, 1);
        x = clamp(x + sh * x * (1 - x) * (1 - x) + hl * x * x * (1 - x), 0, 1);
        if (p.curve) x = clamp(curveValue(p.curve, x), 0, 1);
        lut[v] = Math.round(x * 255);
      }
      return lut;
    });
  }
  const mul = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
  // Grayscale, sepia and invert as one 3x3 matrix plus offset (the CSS definitions).
  function makeMatrix(p) {
    const g = p.grayscale / 100, s = p.sepia / 100, a = p.invert / 100;
    const gray = [0.2126 + 0.7874 * (1 - g), 0.7152 - 0.7152 * (1 - g), 0.0722 - 0.0722 * (1 - g),
      0.2126 - 0.2126 * (1 - g), 0.7152 + 0.2848 * (1 - g), 0.0722 - 0.0722 * (1 - g),
      0.2126 - 0.2126 * (1 - g), 0.7152 - 0.7152 * (1 - g), 0.0722 + 0.9278 * (1 - g)];
    const sep = [0.393 + 0.607 * (1 - s), 0.769 - 0.769 * (1 - s), 0.189 - 0.189 * (1 - s),
      0.349 - 0.349 * (1 - s), 0.686 + 0.314 * (1 - s), 0.168 - 0.168 * (1 - s),
      0.272 - 0.272 * (1 - s), 0.534 - 0.534 * (1 - s), 0.131 + 0.869 * (1 - s)];
    const m = mul(sep, gray).map(v => v * (1 - 2 * a));
    return { m, off: 255 * a };
  }
  // Moving average with clamped edges; (sum + half) / count in integers, one pass along rows or columns of the RGB channels.
  function boxPass(src, dst, w, h, r, horizontal) {
    const count = 2 * r + 1, half = count >> 1;
    const lines = horizontal ? h : w, len = horizontal ? w : h;
    const step = horizontal ? 4 : 4 * w, lineStep = horizontal ? 4 * w : 4;
    for (let line = 0; line < lines; line++) {
      const base = line * lineStep, last = base + (len - 1) * step;
      let s0 = 0, s1 = 0, s2 = 0;
      for (let k = -r; k <= r; k++) { const o = base + clamp(k, 0, len - 1) * step; s0 += src[o]; s1 += src[o + 1]; s2 += src[o + 2]; }
      for (let i = 0, o = base; i < len; i++, o += step) {
        dst[o] = ((s0 + half) / count) | 0; dst[o + 1] = ((s1 + half) / count) | 0; dst[o + 2] = ((s2 + half) / count) | 0;
        const add = i + r + 1 < len ? o + (r + 1) * step : last, drop = i - r >= 0 ? o - r * step : base;
        s0 += src[add] - src[drop]; s1 += src[add + 1] - src[drop + 1]; s2 += src[add + 2] - src[drop + 2];
      }
    }
  }
  const scratch = { a: null, b: null };
  function buffers(n) {
    if (!scratch.a || scratch.a.length < n) { scratch.a = new Uint8Array(n); scratch.b = new Uint8Array(n); }
    return scratch;
  }
  // Three box blurs per direction ~ a gaussian. The alpha channel is left alone.
  function blur(d, w, h, radius) {
    const { a, b } = buffers(d.length);
    a.set(d);
    for (let k = 0; k < 3; k++) { boxPass(a, b, w, h, radius, true); boxPass(b, a, w, h, radius, false); }
    for (let i = 0; i < d.length; i += 4) { d[i] = a[i]; d[i + 1] = a[i + 1]; d[i + 2] = a[i + 2]; }
  }
  function sharpen(d, w, h, amount) {
    const { a, b } = buffers(d.length);
    a.set(d);
    boxPass(a, b, w, h, 1, true); boxPass(b, a, w, h, 1, false);
    const k = amount / 50;
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = d[i + c] + k * (d[i + c] - a[i + c]);
  }
  function chromaKey(d, p) {
    const green = p.key === 'green', lo = 0.35 * (1 - p.keyTolerance / 100), hi = lo + 0.15, spill = p.keySpill / 100;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const main = green ? g : b, other = green ? Math.max(r, b) : Math.max(r, g);
      const dom = (main - other) / 255;
      const k = clamp((dom - lo) / (hi - lo), 0, 1);
      d[i + 3] = Math.round(d[i + 3] * (1 - k));
      if (main > other && spill > 0) d[i + (green ? 1 : 2)] = main - spill * (main - other);
    }
  }
  function colour(d, p) {
    const [lr, lg, lb] = makeLuts(p), { m, off } = makeMatrix(p);
    const matrix = p.grayscale || p.sepia || p.invert, vib = p.vibrance / 100;
    const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7], m8 = m[8];
    for (let i = 0; i < d.length; i += 4) {
      let r = lr[d[i]], g = lg[d[i + 1]], b = lb[d[i + 2]];
      if (vib) {
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const f = vib > 0 ? 1 + vib * (1 - (mx ? (mx - mn) / mx : 0)) : 1 + vib;
        r = grey + (r - grey) * f; g = grey + (g - grey) * f; b = grey + (b - grey) * f;
      }
      if (matrix) {
        const nr = m0 * r + m1 * g + m2 * b + off, ng = m3 * r + m4 * g + m5 * b + off, nb = m6 * r + m7 * g + m8 * b + off;
        r = nr; g = ng; b = nb;
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
  function vignette(d, w, h, amount) {
    const a = amount / 100, xs = new Float32Array(w);
    for (let x = 0; x < w; x++) { const dx = (x + 0.5 - w / 2) / (w / 2); xs[x] = dx * dx; }
    for (let y = 0; y < h; y++) {
      const dy = (y + 0.5 - h / 2) / (h / 2), dy2 = dy * dy;
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const u = clamp((Math.sqrt(xs[x] + dy2) / Math.SQRT2 - 0.35) / 0.65, 0, 1), f = 1 - a * u * u;
        d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
      }
    }
  }
  // Average of every block x block square (edge blocks use the pixels they have), rounded to the nearest level.
  function pixelate(d, w, h, block) {
    for (let by = 0; by < h; by += block) {
      const bh = Math.min(block, h - by);
      for (let bx = 0; bx < w; bx += block) {
        const bw = Math.min(block, w - bx), n = bw * bh;
        let r = 0, g = 0, b = 0, a = 0;
        for (let y = by; y < by + bh; y++) for (let x = bx, i = (y * w + bx) * 4; x < bx + bw; x++, i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3]; }
        r = Math.floor((r + n / 2) / n); g = Math.floor((g + n / 2) / n); b = Math.floor((b + n / 2) / n); a = Math.floor((a + n / 2) / n);
        for (let y = by; y < by + bh; y++) for (let x = bx, i = (y * w + bx) * 4; x < bx + bw; x++, i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; }
      }
    }
  }
  // Order: pixelate, chroma key, blur, sharpen, colour, vignette. (Mirror and flip happen while the layer is drawn.)
  function process(img, w, h, p) {
    const d = img.data;
    if (p.pixelate >= 2) pixelate(d, w, h, Math.round(p.pixelate));
    if (p.key !== 'off') chromaKey(d, p);
    if (p.blur >= 1) blur(d, w, h, Math.max(1, Math.round(p.blur / 2)));
    if (p.sharpen) sharpen(d, w, h, p.sharpen);
    if (colourActive(p)) colour(d, p);
    if (p.vignette) vignette(d, w, h, p.vignette);
    return img;
  }
  // Presets replace the whole look.
  function applyPreset(name) {
    const preset = PRESETS.find(entry => entry[0] === name);
    if (!preset) return null;
    const look = { ...preset[2] };
    if (look.curve) look.curve = look.curve.map(pt => ({ ...pt }));
    return Object.keys(look).length ? look : null;
  }
  const CURVES = [['none', 'Straight line (no change)', null], ['contrast', 'More contrast (S-curve)', S_CURVE],
    ['lighten', 'Lighten', [{ x: 0, y: 0 }, { x: 0.5, y: 0.65 }, { x: 1, y: 1 }]], ['darken', 'Darken', [{ x: 0, y: 0 }, { x: 0.5, y: 0.35 }, { x: 1, y: 1 }]],
    ['fade', 'Faded blacks', [{ x: 0, y: 0.1 }, { x: 1, y: 1 }]]];
  // Frees the blur scratch buffers (they keep the size of the largest picture processed; Paint calls this after big pictures).
  const release = () => { scratch.a = scratch.b = null; };
  // Added to the object the page script made earlier (createMediaEffects, eqBins for the media editor's sound), never replacing it.
  globalThis.HMPEditorFx = Object.assign(globalThis.HMPEditorFx || {}, { SPEC, KEYS, PRESETS, CURVES, defaults, hasLook, params, active, process, makeLuts, makeMatrix, curveValue, applyPreset, clamp, release });
})();
