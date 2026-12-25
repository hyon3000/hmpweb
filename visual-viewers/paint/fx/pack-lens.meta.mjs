// The lens effect pack: its list (code in pack-lens.mjs). Build entries with F(id, name, group, 'pack-lens', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
const M = 'pack-lens';
export const META = [
  F('tilt-shift', 'Tilt-shift (miniature)', 'Blur', M, 1, false, [
    point('center', 'Band position', 0.5, 0.55), angle('angle', 'Band angle', 0),
    num('size', 'Band size %', 0, 100, 22, 1), num('transition', 'Transition %', 0, 100, 30, 1),
    num('blur', 'Blur amount', 0, 200, 14, 0.5), num('saturation', 'Toy colour boost %', 0, 100, 30, 1), num('contrast', 'Toy contrast boost %', 0, 100, 15, 1)]),
  F('lens-blur', 'Lens blur (bokeh)', 'Blur', M, 1, false, [
    num('radius', 'Radius', 0, 200, 12, 0.5), choice('shape', 'Iris shape', ['circle', 'hexagon', 'octagon'], 'hexagon'),
    angle('rotation', 'Blade rotation', 0), num('brightness', 'Highlight brightness', 0, 100, 50, 1), num('threshold', 'Highlight threshold', 0, 255, 215, 1),
    num('noise', 'Noise', 0, 100, 3, 1), seed()]),
  F('iris-blur', 'Iris blur', 'Blur', M, 1, false, [
    point('center', 'Centre', 0.5, 0.5), num('size', 'Sharp area size %', 5, 150, 45, 1), num('roundness', 'Roundness %', 20, 100, 75, 1),
    angle('angle', 'Angle', 0), num('feather', 'Feather %', 0, 100, 45, 1), num('blur', 'Blur amount', 0, 200, 14, 0.5)]),
  F('field-blur', 'Field blur', 'Blur', M, 2, false, [
    point('p1', 'Point 1', 0.5, 0.25), num('amount1', 'Point 1 blur', 0, 200, 0, 0.5),
    point('p2', 'Point 2', 0.5, 0.85), num('amount2', 'Point 2 blur', 0, 200, 16, 0.5)]),
  F('motion-trail', 'Motion trail (echo)', 'Blur', M, 2, false, [
    int('count', 'Copies', 1, 60, 8), num('distance', 'Length', 0, 1000, 60, 1), angle('angle', 'Direction', 0),
    num('strength', 'Strength %', 0, 100, 60, 1), num('fade', 'Fade %', 0, 100, 50, 1), choice('mode', 'Mode', ['ghost', 'lighter'], 'ghost')]),
  F('orton', 'Orton glow (dreamy)', 'Photo looks', M, 1, false, [
    num('radius', 'Glow radius', 0, 200, 14, 0.5), num('amount', 'Amount %', 0, 100, 60, 1), num('exposure', 'Overexposure (stops)', 0, 3, 1, 0.05),
    num('saturation', 'Colour boost %', 0, 100, 25, 1)]),
  F('soft-focus', 'Soft focus', 'Photo looks', M, 1, true, [
    num('radius', 'Softness', 0, 200, 8, 0.5), num('amount', 'Amount %', 0, 100, 55, 1), num('glow', 'Highlight glow %', 0, 100, 60, 1)]),
  F('light-leak', 'Light leak', 'Photo looks', M, 2, true, [
    int('count', 'Number of leaks', 1, 8, 3), num('size', 'Size %', 5, 150, 55, 1), num('intensity', 'Intensity %', 0, 100, 70, 1),
    num('warmth', 'Warmth %', 0, 100, 60, 1), seed()]),
  F('bloom', 'Bloom', 'Light', M, 1, false, [
    num('threshold', 'Threshold', 0, 255, 200, 1), num('radius', 'Radius', 0, 200, 16, 0.5), num('intensity', 'Intensity %', 0, 300, 90, 1),
    color('tint', 'Glow colour', '#ffffff')]),
  F('anamorphic-streaks', 'Anamorphic streaks', 'Light', M, 3, false, [
    num('threshold', 'Threshold', 0, 255, 225, 1), num('length', 'Length', 1, 2000, 200, 1), num('thickness', 'Thickness', 0, 40, 2, 0.5),
    num('intensity', 'Intensity %', 0, 400, 120, 1), color('tint', 'Streak colour', '#4a7dff')]),
  F('chromatic-aberration', 'Chromatic aberration', 'Lens', M, 1, false, [
    num('amount', 'Amount (px at corner)', 0, 100, 6, 0.1), point('center', 'Centre', 0.5, 0.5), num('falloff', 'Falloff', 0.5, 4, 1.5, 0.1)]),
  F('glitch', 'Glitch', 'Glitch', M, 1, true, [
    num('split', 'RGB split %', 0, 20, 1.2, 0.1), int('slices', 'Slice shifts', 0, 100, 8), num('shift', 'Slice shift %', 0, 60, 8, 0.5),
    int('blocks', 'Corrupted blocks', 0, 300, 6), num('noise', 'Noise lines %', 0, 100, 20, 1), seed()]),
  F('vhs', 'VHS tape', 'Glitch', M, 1, true, [
    num('bleed', 'Colour bleeding', 0, 100, 40, 1), num('softness', 'Soft detail', 0, 20, 1.5, 0.1), num('wobble', 'Tracking wobble', 0, 100, 50, 1),
    num('lines', 'Noise lines %', 0, 100, 40, 1), num('noise', 'Static noise %', 0, 100, 20, 1), seed()]),
  F('crt', 'CRT screen', 'Glitch', M, 2, false, [
    num('scanlines', 'Scanlines %', 0, 100, 45, 1), num('mask', 'RGB mask %', 0, 100, 25, 1), num('bloom', 'Bloom %', 0, 100, 35, 1),
    num('curvature', 'Curvature %', 0, 100, 25, 1), num('lineSize', 'Line size (0 = auto)', 0, 64, 0, 1)]),
  F('pixel-sort', 'Pixel sorting', 'Glitch', M, 2, true, [
    choice('direction', 'Direction', ['left to right', 'right to left', 'top to bottom', 'bottom to top'], 'left to right'),
    choice('by', 'Sort by', ['brightness', 'hue', 'saturation', 'red', 'green', 'blue'], 'brightness'),
    num('lower', 'Lower threshold', 0, 255, 70, 1), num('upper', 'Upper threshold', 0, 255, 220, 1)]),
];
