// The strokes effect pack: its list (code in pack-strokes.mjs). Build entries with F(id, name, group, 'pack-strokes', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
const M = 'pack-strokes', B = 'Brush strokes', T = 'Texture', D = 'Distort';
export const META = [
  F('accented-edges', 'Accented edges', B, M, 1, true, [int('width', 'Edge width', 1, 14, 2), int('brightness', 'Edge brightness', 0, 50, 38), int('smoothness', 'Smoothness', 1, 15, 5)]),
  F('angled-strokes', 'Angled strokes', B, M, 1, true, [int('balance', 'Direction balance', 0, 100, 50), int('length', 'Stroke length', 3, 50, 15), int('sharpness', 'Sharpness', 0, 10, 3)]),
  F('crosshatch', 'Crosshatch', B, M, 1, true, [int('length', 'Stroke length', 3, 50, 9), int('sharpness', 'Sharpness', 0, 20, 6), int('strength', 'Strength', 1, 3, 2)]),
  F('dark-strokes', 'Dark strokes', B, M, 1, true, [int('balance', 'Balance', 0, 10, 5), int('black', 'Black intensity', 0, 10, 6), int('white', 'White intensity', 0, 10, 2)]),
  F('ink-outlines', 'Ink outlines', B, M, 1, true, [int('length', 'Stroke length', 1, 50, 4), int('dark', 'Dark intensity', 0, 40, 20), int('light', 'Light intensity', 0, 50, 10)]),
  F('spatter', 'Spatter', B, M, 1, true, [int('radius', 'Spray radius', 0, 25, 10), int('smoothness', 'Smoothness', 1, 15, 5), seed()]),
  F('sprayed-strokes', 'Sprayed strokes', B, M, 1, true, [int('length', 'Stroke length', 0, 20, 12), int('radius', 'Spray radius', 0, 25, 7), choice('direction', 'Stroke direction', ['right diagonal', 'horizontal', 'left diagonal', 'vertical'], 'right diagonal'), seed()]),
  F('sumi-e', 'Sumi-e', B, M, 1, true, [int('width', 'Stroke width', 3, 15, 10), int('pressure', 'Stroke pressure', 0, 15, 2), int('contrast', 'Contrast', 0, 40, 16)]),
  F('craquelure', 'Craquelure', T, M, 1, false, [int('spacing', 'Crack spacing', 2, 100, 15), int('depth', 'Crack depth', 0, 10, 6), int('brightness', 'Crack brightness', 0, 10, 9), seed()]),
  F('grain', 'Grain', T, M, 1, true, [int('intensity', 'Intensity', 0, 100, 40), int('contrast', 'Contrast', 0, 100, 50), choice('type', 'Grain type', ['regular', 'soft', 'sprinkles', 'clumped', 'contrasty', 'enlarged', 'stippled', 'horizontal', 'vertical', 'speckle'], 'regular'), seed()]),
  F('mosaic-tiles', 'Mosaic tiles', T, M, 1, true, [int('size', 'Tile size', 2, 100, 14), int('grout', 'Grout width', 1, 15, 3), int('lighten', 'Lighten grout', 0, 10, 9), seed()]),
  F('patchwork', 'Patchwork', T, M, 1, true, [int('size', 'Square size', 2, 100, 14), int('relief', 'Relief', 0, 25, 8), seed()]),
  F('stained-glass', 'Stained glass', T, M, 1, true, [int('size', 'Cell size', 3, 100, 18), int('border', 'Border thickness', 1, 20, 4), int('light', 'Light intensity', 0, 20, 3), seed()]),
  F('texturizer', 'Texturizer', T, M, 1, true, [choice('texture', 'Texture', ['brick', 'burlap', 'canvas', 'sandstone'], 'canvas'), int('scaling', 'Scaling %', 50, 200, 100), int('relief', 'Relief', 0, 50, 8), choice('light', 'Light direction', ['top', 'top left', 'left', 'bottom left', 'bottom', 'bottom right', 'right', 'top right'], 'top left'), bool('invert', 'Invert')]),
  F('diffuse-glow', 'Diffuse glow', D, M, 1, true, [int('graininess', 'Graininess', 0, 10, 6), int('glow', 'Glow amount', 0, 20, 10), int('clear', 'Clear amount', 0, 20, 15), seed()]),
  F('glass', 'Glass', D, M, 1, true, [int('distortion', 'Distortion', 0, 20, 5), int('smoothness', 'Smoothness', 1, 15, 5), choice('texture', 'Texture', ['frosted', 'blocks', 'canvas', 'tiny lens'], 'frosted'), int('scaling', 'Scaling %', 50, 200, 100), seed()]),
  F('ocean-ripple', 'Ocean ripple', D, M, 1, true, [int('size', 'Ripple size', 1, 15, 9), int('magnitude', 'Ripple magnitude', 0, 20, 9), seed()]),
];
