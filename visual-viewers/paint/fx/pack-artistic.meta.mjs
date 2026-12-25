// The artistic effect pack: its list (code in pack-artistic.mjs). Build entries with F(id, name, group, 'pack-artistic', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
const A = (id, name, preview, params) => F(id, name, 'Artistic', 'pack-artistic', 1, preview, params);
const SURFACES = ['canvas', 'brick', 'burlap', 'sandstone'];
const LIGHTS = ['top left', 'top', 'top right', 'left', 'right', 'bottom left', 'bottom', 'bottom right'];
export const META = [
  A('colored-pencil', 'Coloured pencil', false, [int('width', 'Pencil width', 1, 24, 4), int('pressure', 'Stroke pressure', 0, 15, 8), int('paper', 'Paper brightness', 0, 50, 25), seed()]),
  A('cutout', 'Cutout', false, [int('levels', 'Number of levels', 2, 8, 5), int('edgeSimplicity', 'Edge simplicity', 0, 10, 4), int('edgeFidelity', 'Edge fidelity', 1, 3, 2)]),
  A('dry-brush', 'Dry brush', false, [int('size', 'Brush size', 0, 10, 2), int('detail', 'Brush detail', 0, 10, 8), int('texture', 'Texture', 1, 3, 1), seed()]),
  A('film-grain', 'Film grain', true, [int('grain', 'Grain', 0, 20, 6), int('area', 'Highlight area', 0, 20, 10), int('intensity', 'Intensity', 0, 10, 6), seed()]),
  A('fresco', 'Fresco', false, [int('size', 'Brush size', 0, 10, 2), int('detail', 'Brush detail', 0, 10, 6), int('texture', 'Texture', 1, 3, 2), seed()]),
  A('neon-glow', 'Neon glow', true, [num('size', 'Glow size', 1, 50, 8), int('brightness', 'Glow brightness', 0, 100, 40), color('color', 'Glow colour', '#18c0ff')]),
  A('paint-daubs', 'Paint daubs', true, [int('size', 'Brush size', 1, 50, 8), int('sharpness', 'Sharpness', 0, 40, 7), choice('brushType', 'Brush type', ['simple', 'light rough', 'dark rough', 'wide sharp', 'wide blurry', 'sparkle'], 'simple'), seed()]),
  A('palette-knife', 'Palette knife', false, [int('size', 'Stroke size', 1, 50, 9), int('detail', 'Stroke detail', 1, 3, 2), int('softness', 'Softness', 0, 10, 2), seed()]),
  A('plastic-wrap', 'Plastic wrap', true, [int('strength', 'Highlight strength', 0, 20, 15), int('detail', 'Detail', 1, 15, 9), int('smoothness', 'Smoothness', 1, 15, 7)]),
  A('poster-edges', 'Poster edges', false, [int('thickness', 'Edge thickness', 0, 10, 2), int('intensity', 'Edge intensity', 0, 10, 5), int('posterization', 'Posterization', 0, 6, 2)]),
  A('rough-pastels', 'Rough pastels', false, [int('strokeLength', 'Stroke length', 0, 40, 6), int('strokeDetail', 'Stroke detail', 0, 20, 4), choice('texture', 'Texture', SURFACES, 'canvas'), int('scaling', 'Scaling %', 50, 200, 100), int('relief', 'Relief', 0, 50, 14), choice('light', 'Light direction', LIGHTS, 'top left'), seed()]),
  A('smudge-stick', 'Smudge stick', false, [int('length', 'Stroke length', 0, 10, 6), int('area', 'Highlight area', 0, 20, 12), int('intensity', 'Intensity', 0, 10, 5), seed()]),
  A('sponge', 'Sponge', false, [int('size', 'Brush size', 0, 10, 2), int('definition', 'Definition', 0, 25, 12), int('smoothness', 'Smoothness', 1, 15, 5), seed()]),
  A('underpainting', 'Underpainting', false, [int('size', 'Brush size', 0, 40, 6), int('coverage', 'Texture coverage', 0, 40, 20), choice('texture', 'Texture', SURFACES, 'canvas'), int('scaling', 'Scaling %', 50, 200, 100), int('relief', 'Relief', 0, 50, 20), seed()]),
  A('watercolor', 'Watercolour', false, [int('detail', 'Brush detail', 1, 14, 9), int('shadow', 'Shadow intensity', 0, 10, 1), int('texture', 'Texture', 0, 3, 1), seed()]),
];
