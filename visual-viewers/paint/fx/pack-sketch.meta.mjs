// The sketch effect pack: its list (code in pack-sketch.mjs). Build entries with F(id, name, group, 'pack-sketch', tier, preview, params).
import { F, num, int, angle, color, bool, choice, seed } from './meta.mjs?v=ea152cd8';
const G = 'Sketch', M = 'pack-sketch';
const ink = (def = '#000000') => color('ink', 'Ink colour', def);
const paper = (def = '#ffffff') => color('paper', 'Paper colour', def);
const lightDir = (def = 135) => angle('light', 'Light direction', def);
export const META = [
  F('bas-relief', 'Bas relief', G, M, 1, true, [int('detail', 'Detail', 1, 15, 13), int('smoothness', 'Smoothness', 1, 15, 3), lightDir(), ink(), paper()]),
  F('chalk-charcoal', 'Chalk & charcoal', G, M, 1, false, [int('charcoal', 'Charcoal area', 0, 20, 6), int('chalk', 'Chalk area', 0, 20, 6), int('pressure', 'Stroke pressure', 0, 5, 2), ink(), paper(), seed()]),
  F('charcoal', 'Charcoal', G, M, 1, false, [int('thickness', 'Charcoal thickness', 1, 7, 1), int('detail', 'Detail', 0, 5, 5), int('balance', 'Light/dark balance', 0, 100, 50), ink(), paper(), seed()]),
  F('chrome', 'Chrome', G, M, 1, true, [int('detail', 'Detail', 0, 10, 4), int('smoothness', 'Smoothness', 0, 10, 7), ink('#1a1d24'), paper('#f2f6fa')]),
  F('conte-crayon', 'Conté crayon', G, M, 1, false, [int('fg', 'Foreground level', 1, 15, 11), int('bg', 'Background level', 1, 15, 7), choice('texture', 'Texture', ['Canvas', 'Brick', 'Burlap', 'Sandstone'], 'Canvas'), num('scaling', 'Scaling %', 50, 200, 100), int('relief', 'Relief', 0, 50, 4), lightDir(), ink(), paper(), seed()]),
  F('graphic-pen', 'Graphic pen', G, M, 1, true, [int('length', 'Stroke length', 1, 15, 15), int('balance', 'Light/dark balance', 0, 100, 50), choice('direction', 'Stroke direction', ['Right diagonal', 'Left diagonal', 'Horizontal', 'Vertical'], 'Right diagonal'), num('spacing', 'Line spacing', 2, 20, 4, 0.5), ink(), paper(), seed()]),
  F('note-paper', 'Note paper', G, M, 1, false, [int('balance', 'Image balance', 0, 50, 25), int('grain', 'Graininess', 0, 20, 10), int('relief', 'Relief', 0, 25, 11), ink(), paper(), seed()]),
  F('photocopy', 'Photocopy', G, M, 1, true, [int('detail', 'Detail', 1, 24, 7), int('darkness', 'Darkness', 1, 50, 7), ink(), paper()]),
  F('plaster', 'Plaster', G, M, 1, true, [int('balance', 'Image balance', 0, 50, 25), int('smoothness', 'Smoothness', 1, 15, 2), lightDir(315), ink(), paper()]),
  F('reticulation', 'Reticulation', G, M, 1, true, [int('density', 'Density', 0, 50, 12), int('black', 'Black level', 0, 100, 40), int('white', 'White level', 0, 50, 5), ink(), paper(), seed()]),
  F('stamp', 'Stamp', G, M, 1, true, [int('balance', 'Light/dark balance', 0, 50, 25), int('smoothness', 'Smoothness', 1, 50, 5), ink(), paper()]),
  F('torn-edges', 'Torn edges', G, M, 1, true, [int('balance', 'Image balance', 0, 50, 25), int('smoothness', 'Smoothness', 1, 15, 11), int('contrast', 'Contrast', 1, 25, 17), num('rough', 'Ragged edge %', 0, 100, 50), ink(), paper(), seed()]),
  F('water-paper', 'Water paper', G, M, 1, false, [int('fibre', 'Fibre length', 3, 50, 15), int('brightness', 'Brightness', 0, 100, 60), int('contrast', 'Contrast', 0, 100, 80), seed()]),
  F('pencil-sketch', 'Pencil sketch', G, M, 1, false, [num('line', 'Line strength', 1, 20, 6, 0.5), num('shading', 'Shading %', 0, 100, 40), num('paper', 'Paper texture %', 0, 100, 30), num('hardness', 'Pencil hardness', 0, 100, 50), ink('#1c1c1c'), color('paperColor', 'Paper colour', '#fbfaf6')]),
  F('color-sketch', 'Colour sketch', G, M, 1, false, [num('line', 'Line strength', 1, 20, 6, 0.5), num('shading', 'Shading %', 0, 100, 30), num('color', 'Colour strength %', 0, 100, 65), num('paper', 'Paper texture %', 0, 100, 30)]),
  F('ink-drawing', 'Ink drawing', G, M, 1, true, [num('detail', 'Detail (higher = fewer lines)', 0.3, 6, 1.3, 0.1), num('strength', 'Line strength', 0.2, 6, 1.5, 0.1), num('thickness', 'Line thickness', 0, 6, 1, 0.1), num('hatching', 'Hatching in shadows %', 0, 100, 40), ink('#101018'), paper('#fdfcf8')]),
  F('blueprint', 'Blueprint', G, M, 1, true, [num('detail', 'Detail (higher = fewer lines)', 0.3, 6, 1, 0.1), num('strength', 'Line strength', 0.2, 6, 1.5, 0.1), num('fill', 'Picture showing through %', 0, 100, 20), bool('grid', 'Grid', true), int('gridSize', 'Grid size', 4, 200, 24), color('line', 'Line colour', '#ffffff'), color('blue', 'Blueprint colour', '#1c4f9f')]),
  F('engraving', 'Engraving', G, M, 2, true, [num('spacing', 'Line spacing', 2, 20, 4, 0.5), angle('angle', 'Line angle', 20), num('thickness', 'Line thickness %', 30, 160, 100), num('wave', 'Waviness %', 0, 100, 30), bool('cross', 'Cross-hatch the darkest parts', true), ink('#14110d'), paper('#f6f1e4')]),
];
