// The comic effect pack: its list (code in pack-comic.mjs). Build entries with F(id, name, group, 'pack-comic', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
const M = 'pack-comic';
const lines = (th, am) => [num('lineThickness', 'Line thickness', 0.5, 10, th, 0.5), num('lineAmount', 'Line amount', 0, 100, am)];

export const META = [
  F('cartoon', 'Cartoon', 'Comic', M, 1, false, [int('smoothness', 'Smoothness', 1, 10, 4), int('levels', 'Light levels', 2, 16, 5), ...lines(2, 60), color('lineColor', 'Line colour', '#16121e')]),
  F('comic-book', 'Comic book', 'Comic', M, 1, false, [int('smoothness', 'Smoothness', 1, 10, 3), int('levels', 'Light levels', 2, 6, 3), ...lines(2, 55), int('dotSize', 'Dot size', 3, 40, 7), num('shadows', 'Shadow dots %', 0, 100, 70)]),
  F('pop-art', 'Pop art', 'Comic', M, 1, false, [choice('scheme', 'Colour scheme', ['classic', 'sunset', 'neon', 'cool'], 'classic'), int('bands', 'Colours', 3, 5, 4), bool('panels', 'Four panels, four colour schemes'), int('smoothness', 'Smoothness', 1, 10, 4), num('lineAmount', 'Line amount', 0, 100, 40)]),
  F('color-halftone', 'Colour halftone', 'Pixelate', M, 1, false, [int('maxRadius', 'Maximum radius', 2, 64, 6), angle('angleC', 'Cyan screen angle', 108), angle('angleM', 'Magenta screen angle', 162), angle('angleY', 'Yellow screen angle', 90), angle('angleK', 'Black screen angle', 45)]),
  F('halftone-pattern', 'Halftone pattern', 'Sketch', M, 1, true, [choice('pattern', 'Pattern', ['dot', 'circle', 'line'], 'dot'), int('size', 'Size', 2, 60, 8), num('contrast', 'Contrast', 0, 100, 30), color('ink', 'Ink colour', '#000000'), color('paper', 'Paper colour', '#ffffff')]),
  F('mezzotint', 'Mezzotint', 'Pixelate', M, 2, true, [choice('type', 'Type', ['fine dots', 'medium dots', 'grainy dots', 'coarse dots', 'short lines', 'medium lines', 'long lines', 'short strokes', 'medium strokes', 'long strokes'], 'medium dots'), bool('color', 'Keep colours (red, green, blue)'), seed()]),
  F('pointillize', 'Pointillize', 'Pixelate', M, 2, true, [int('size', 'Cell size', 3, 200, 12), color('background', 'Background colour', '#ffffff'), seed()]),
  F('manga-screentone', 'Manga screentone', 'Comic', M, 1, false, [int('smoothness', 'Smoothness', 1, 10, 3), int('tones', 'Grey tones', 1, 5, 3), int('dotSize', 'Dot size', 3, 30, 6), angle('angle', 'Screen angle', 45), num('black', 'Solid black shadows %', 0, 60, 16), ...lines(1.5, 60)]),
  F('cel-shading', 'Cel shading (anime)', 'Comic', M, 1, false, [int('smoothness', 'Smoothness', 1, 10, 4), int('bands', 'Light bands', 2, 3, 3), num('shade', 'Shading strength %', 0, 100, 80), num('highlights', 'Soft highlights %', 0, 100, 40), ...lines(1.2, 50)]),
  F('speed-lines', 'Speed lines', 'Comic', M, 2, true, [int('density', 'Density (lines)', 10, 600, 140), num('length', 'Length %', 5, 100, 70), num('clear', 'Clear centre %', 0, 90, 30), point('center', 'Centre'), color('color', 'Line colour', '#000000'), num('opacity', 'Opacity %', 0, 100, 85), seed()]),
];
