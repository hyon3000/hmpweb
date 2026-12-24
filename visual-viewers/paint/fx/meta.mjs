// The list of everything the Paint filter library offers (no code of the filters themselves: those load on demand).
// mod = file that holds the code, tier = how important it is (1 core, 2 common, 3 extra).
export const num = (key, label, min, max, def, step = 1) => ({ key, label, type: 'number', min, max, step, default: def });
export const int = (key, label, min, max, def) => ({ key, label, type: 'int', min, max, step: 1, default: def });
export const angle = (key, label, def = 0) => ({ key, label, type: 'angle', min: -360, max: 360, step: 1, default: def });
export const color = (key, label, def) => ({ key, label, type: 'color', default: def });
export const bool = (key, label, def = false) => ({ key, label, type: 'bool', default: def });
export const choice = (key, label, choices, def) => ({ key, label, type: 'choice', choices, default: def || choices[0] });
export const point = (key, label, x = 0.5, y = 0.5) => ({ key, label, type: 'point', min: 0, max: 1, default: { x, y } });
const ident = { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 };
export const levels = (key, label) => ({ key, label, type: 'levels', min: 0, max: 255, default: { ...ident } });
export const seed = () => int('seed', 'Random seed', 0, 99999, 1);
export const text = (key, label, def = '') => ({ key, label, type: 'text', default: def });
export const F = (id, name, group, mod, tier, preview, params, extra) => ({ id, name, group, params, preview, mod, tier, ...extra });
const cb = (p, name) => [num(p + 'CR', name + ': cyan to red', -100, 100, 0), num(p + 'MG', name + ': magenta to green', -100, 100, 0), num(p + 'YB', name + ': yellow to blue', -100, 100, 0)];
const mix = (o, def) => ['r', 'g', 'b', 'c'].map((s, i) => num(o + s, `${{ r: 'Red', g: 'Green', b: 'Blue' }[o]} channel: ${['red', 'green', 'blue', 'constant'][i]} %`, -200, 200, i === 3 ? 0 : (s === o ? 100 : 0)));
const light = (extra) => [color('color', 'Colour', '#000000'), num('opacity', 'Opacity %', 0, 100, 75), ...extra];

export const META = [
  // ---- Adjust ----
  F('levels', 'Levels', 'Adjust', 'adjust', 1, true, [levels('rgb', 'All channels'), levels('red', 'Red'), levels('green', 'Green'), levels('blue', 'Blue')]),
  F('auto-levels', 'Auto levels', 'Adjust', 'adjust', 1, true, [num('clip', 'Ignore darkest and lightest %', 0, 10, 0.5, 0.1)]),
  F('auto-contrast', 'Auto contrast', 'Adjust', 'adjust', 1, true, [num('clip', 'Ignore darkest and lightest %', 0, 10, 0.5, 0.1)]),
  F('auto-color', 'Auto colour', 'Adjust', 'adjust', 2, true, [num('clip', 'Ignore darkest and lightest %', 0, 10, 0.5, 0.1)]),
  F('equalize', 'Equalize', 'Adjust', 'adjust', 2, true, [choice('mode', 'Work on', ['brightness', 'each colour'])]),
  F('color-balance', 'Colour balance', 'Adjust', 'adjust', 1, true, [...cb('shadows', 'Shadows'), ...cb('midtones', 'Midtones'), ...cb('highlights', 'Highlights'), bool('preserveLuma', 'Keep brightness', true)]),
  F('channel-mixer', 'Channel mixer', 'Adjust', 'adjust', 2, true, [...mix('r'), ...mix('g'), ...mix('b'), bool('mono', 'Black and white (use the red row)')]),
  F('black-white', 'Black and white', 'Adjust', 'adjust', 1, true, [num('reds', 'Reds', -200, 300, 40), num('yellows', 'Yellows', -200, 300, 60), num('greens', 'Greens', -200, 300, 40), num('cyans', 'Cyans', -200, 300, 60), num('blues', 'Blues', -200, 300, 20), num('magentas', 'Magentas', -200, 300, 80), bool('tint', 'Tint'), color('tintColor', 'Tint colour', '#d9b98c')]),
  F('threshold', 'Threshold', 'Adjust', 'adjust', 1, true, [int('level', 'Level', 0, 255, 128)]),
  F('posterize', 'Posterize', 'Adjust', 'adjust', 1, true, [int('levels', 'Levels per colour', 2, 255, 4)]),
  F('photo-filter', 'Photo filter', 'Adjust', 'adjust', 2, true, [color('color', 'Filter colour', '#ec8a00'), num('density', 'Density %', 0, 100, 25), bool('preserveLuma', 'Keep brightness', true)]),
  F('replace-color', 'Replace colour', 'Adjust', 'adjust', 2, true, [color('from', 'Colour to replace', '#ff0000'), num('tolerance', 'Tolerance %', 0, 100, 30), num('hue', 'Hue', -180, 180, 0), num('saturation', 'Saturation', -100, 100, 0), num('lightness', 'Lightness', -100, 100, 0)]),
  F('gradient-map', 'Gradient map', 'Adjust', 'adjust', 2, true, [color('from', 'Shadow colour', '#000000'), color('mid', 'Middle colour', '#808080'), color('to', 'Highlight colour', '#ffffff'), bool('useMid', 'Use middle colour'), bool('reverse', 'Reverse')]),
  F('lut-cube', 'Colour lookup (.cube)', 'Adjust', 'adjust', 3, true, [{ key: 'cube', label: 'LUT file text', type: 'text', default: '' }, num('strength', 'Strength %', 0, 100, 100)]),
  // ---- Blur ----
  F('gaussian-blur', 'Gaussian blur', 'Blur', 'blur', 1, true, [num('radius', 'Radius', 0, 1000, 5, 0.1)]),
  F('box-blur', 'Box blur', 'Blur', 'blur', 1, true, [int('radius', 'Radius', 0, 1000, 5)]),
  F('motion-blur', 'Motion blur', 'Blur', 'blur', 1, true, [angle('angle', 'Angle'), num('distance', 'Distance', 0, 1000, 20)]),
  F('radial-blur', 'Radial blur', 'Blur', 'blur', 2, false, [choice('mode', 'Kind', ['spin', 'zoom']), num('amount', 'Amount', 0, 100, 20), point('center', 'Centre')]),
  F('surface-blur', 'Surface blur (keeps edges)', 'Blur', 'blur', 2, false, [num('radius', 'Radius', 1, 100, 5), num('threshold', 'Threshold', 1, 255, 20)]),
  F('median', 'Median', 'Blur', 'blur', 2, false, [int('radius', 'Radius', 1, 50, 2)]),
  // ---- Sharpen ----
  F('unsharp-mask', 'Unsharp mask', 'Sharpen', 'sharpen', 1, true, [num('amount', 'Amount %', 0, 500, 100), num('radius', 'Radius', 0.1, 250, 1, 0.1), int('threshold', 'Threshold', 0, 255, 0)]),
  F('high-pass', 'High pass', 'Sharpen', 'sharpen', 2, true, [num('radius', 'Radius', 0.1, 250, 5, 0.1)]),
  // ---- Noise ----
  F('add-noise', 'Add noise', 'Noise', 'noise', 1, true, [num('amount', 'Amount %', 0, 400, 25), choice('distribution', 'Kind', ['gaussian', 'uniform']), bool('mono', 'Grey noise only'), seed()]),
  F('reduce-noise', 'Reduce noise', 'Noise', 'noise', 2, false, [num('strength', 'Strength', 0, 100, 50), num('detail', 'Keep detail %', 0, 100, 50), num('colorNoise', 'Reduce colour specks %', 0, 100, 50)]),
  F('despeckle', 'Despeckle', 'Noise', 'noise', 2, true, [num('sensitivity', 'Sensitivity', 0, 100, 50)]),
  F('dust-scratches', 'Dust and scratches', 'Noise', 'noise', 2, false, [int('radius', 'Radius', 1, 50, 2), int('threshold', 'Threshold', 0, 255, 10)]),
  // ---- Distort ----
  F('ripple', 'Ripple', 'Distort', 'distort', 1, true, [num('amplitude', 'Size', 0, 500, 8), num('wavelength', 'Wavelength', 2, 2000, 40), choice('direction', 'Direction', ['both', 'horizontal', 'vertical']), angle('phase', 'Shift')]),
  F('wave', 'Wave', 'Distort', 'distort', 1, true, [num('ampX', 'Sideways size', 0, 500, 10), num('lenX', 'Sideways wavelength', 2, 2000, 60), num('ampY', 'Up-down size', 0, 500, 10), num('lenY', 'Up-down wavelength', 2, 2000, 60), choice('shape', 'Shape', ['sine', 'triangle', 'square']), angle('phase', 'Shift')]),
  F('twirl', 'Twirl', 'Distort', 'distort', 1, true, [num('angle', 'Angle', -1000, 1000, 90), num('radius', 'Radius %', 1, 300, 100), point('center', 'Centre')]),
  F('pinch', 'Pinch', 'Distort', 'distort', 1, true, [num('amount', 'Amount', -100, 100, 50), num('radius', 'Radius %', 1, 300, 100), point('center', 'Centre')]),
  F('spherize', 'Spherize', 'Distort', 'distort', 1, true, [num('amount', 'Amount', -100, 100, 100), choice('mode', 'Mode', ['normal', 'horizontal only', 'vertical only']), point('center', 'Centre')]),
  F('polar-coordinates', 'Polar coordinates', 'Distort', 'distort', 2, true, [choice('mode', 'Convert', ['rectangular to polar', 'polar to rectangular'])]),
  F('lens-distortion', 'Lens distortion', 'Distort', 'distort', 2, true, [num('amount', 'Barrel (+) or pincushion (-)', -100, 100, 30), num('zoom', 'Zoom %', 50, 200, 100)]),
  // ---- Stylize / Edge / Artistic ----
  F('emboss', 'Emboss', 'Stylize', 'stylize', 1, true, [angle('angle', 'Angle', 135), num('height', 'Height', 1, 10, 3, 0.5), num('amount', 'Amount %', 1, 500, 100)]),
  F('solarize', 'Solarize', 'Stylize', 'stylize', 2, true, [int('threshold', 'Threshold', 0, 255, 128)]),
  F('crystallize', 'Crystallize', 'Stylize', 'stylize', 2, false, [int('size', 'Cell size', 3, 300, 20), seed()]),
  F('glowing-edges', 'Glowing edges', 'Stylize', 'stylize', 2, true, [num('width', 'Edge width', 1, 14, 2), num('brightness', 'Brightness', 0, 20, 8), num('smoothness', 'Smoothness', 1, 15, 5)]),
  F('diffuse', 'Diffuse', 'Stylize', 'stylize', 2, true, [int('distance', 'Distance', 1, 100, 3), seed()]),
  F('wind', 'Wind', 'Stylize', 'stylize', 3, true, [choice('direction', 'From', ['left', 'right']), int('length', 'Strength', 1, 300, 20), int('sensitivity', 'Edge sensitivity', 1, 255, 20), seed()]),
  F('tiles', 'Tiles', 'Stylize', 'stylize', 3, true, [int('count', 'Tiles across', 2, 100, 10), num('offset', 'Largest shift %', 0, 99, 10), seed()]),
  F('oil-paint', 'Oil paint', 'Artistic', 'stylize', 2, false, [int('radius', 'Brush size', 1, 30, 4), num('detail', 'Detail', 0, 100, 30)]),
  F('find-edges', 'Find edges', 'Edge', 'stylize', 1, true, []),
  F('sobel-edges', 'Sobel edge detect', 'Edge', 'stylize', 1, true, [choice('direction', 'Direction', ['both', 'horizontal', 'vertical']), num('gain', 'Strength', 0.1, 10, 1, 0.1), bool('invert', 'Dark lines on white')]),
  F('laplace-edges', 'Laplace edge detect', 'Edge', 'stylize', 2, true, [num('gain', 'Strength', 0.1, 10, 1, 0.1), bool('invert', 'Dark lines on white')]),
  // ---- Render ----
  F('clouds', 'Clouds', 'Render', 'render', 1, false, [num('scale', 'Size', 4, 2000, 120), int('detail', 'Detail', 1, 10, 6), color('fg', 'Colour 1', '#000000'), color('bg', 'Colour 2', '#ffffff'), seed()]),
  F('difference-clouds', 'Difference clouds', 'Render', 'render', 2, false, [num('scale', 'Size', 4, 2000, 120), int('detail', 'Detail', 1, 10, 6), seed()]),
  F('plasma', 'Plasma', 'Render', 'render', 2, false, [num('scale', 'Size', 4, 2000, 160), num('turbulence', 'Turbulence', 0, 10, 2, 0.1), seed()]),
  F('checkerboard', 'Checkerboard', 'Render', 'render', 1, true, [int('size', 'Square size', 1, 1000, 16), color('color1', 'Colour 1', '#ffffff'), color('color2', 'Colour 2', '#c0c0c0'), num('opacity', 'Opacity %', 0, 100, 100)]),
  F('grid', 'Grid', 'Render', 'render', 1, true, [int('size', 'Cell size', 2, 2000, 32), int('line', 'Line width', 1, 100, 1), color('color', 'Line colour', '#000000'), num('opacity', 'Opacity %', 0, 100, 60)]),
  F('lens-flare', 'Lens flare', 'Render', 'render', 3, false, [num('brightness', 'Brightness %', 10, 300, 100), point('center', 'Centre', 0.3, 0.3)]),
  // ---- Light (layer effects, work on the layer's alpha) ----
  F('drop-shadow', 'Drop shadow', 'Light', 'light', 1, true, light([angle('angle', 'Angle', 45), num('distance', 'Distance', 0, 500, 8), num('size', 'Softness', 0, 250, 6), num('spread', 'Spread', -100, 100, 0)])),
  F('inner-shadow', 'Inner shadow', 'Light', 'light', 2, true, light([angle('angle', 'Angle', 45), num('distance', 'Distance', 0, 500, 5), num('size', 'Softness', 0, 250, 5), num('spread', 'Spread', -100, 100, 0)])),
  F('outer-glow', 'Outer glow', 'Light', 'light', 2, true, [color('color', 'Colour', '#ffff80'), num('opacity', 'Opacity %', 0, 100, 75), num('size', 'Size', 0, 250, 10), num('spread', 'Spread', 0, 250, 0)]),
  F('inner-glow', 'Inner glow', 'Light', 'light', 2, true, [color('color', 'Colour', '#ffff80'), num('opacity', 'Opacity %', 0, 100, 75), num('size', 'Size', 0, 250, 10), choice('source', 'Glow from', ['edge', 'center'])]),
  F('stroke', 'Stroke', 'Light', 'light', 1, true, [color('color', 'Colour', '#000000'), num('opacity', 'Opacity %', 0, 100, 100), num('size', 'Size', 0, 250, 3), choice('position', 'Position', ['outside', 'inside', 'center'])]),
  F('bevel-emboss', 'Bevel and emboss', 'Light', 'light', 3, true, [num('size', 'Size', 1, 100, 6), num('depth', 'Depth %', 1, 1000, 100), angle('angle', 'Angle', 120), num('altitude', 'Altitude', 5, 90, 30), color('highlight', 'Highlight colour', '#ffffff'), color('shadow', 'Shadow colour', '#000000'), num('opacity', 'Opacity %', 0, 100, 75)]),
];

// Extra room (pixels) a layer effect needs around the layer so its shadow or glow is not cut off.
export function effectMargin(id, p = {}) {
  const m = v => Math.max(0, Math.ceil(Number(v) || 0));
  if (id === 'drop-shadow') { const a = ((p.angle ?? 45) * Math.PI) / 180, d = p.distance ?? 8, dx = Math.cos(a) * d, dy = Math.sin(a) * d, pad = (p.size ?? 6) * 2 + Math.max(0, p.spread ?? 0) * 0.5; return { left: m(pad - dx), right: m(pad + dx), top: m(pad - dy), bottom: m(pad + dy) }; }
  if (id === 'outer-glow') { const pad = m((p.size ?? 10) * 2 + (p.spread ?? 0)); return { left: pad, right: pad, top: pad, bottom: pad }; }
  if (id === 'stroke' && (p.position ?? 'outside') !== 'inside') { const pad = m((p.size ?? 3) + 1); return { left: pad, right: pad, top: pad, bottom: pad }; }
  return { left: 0, right: 0, top: 0, bottom: 0 };
}
