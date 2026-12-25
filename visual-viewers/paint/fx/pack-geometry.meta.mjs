// The geometry effect pack: its list (code in pack-geometry.mjs). Build entries with F(id, name, group, 'pack-geometry', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
const G = 'pack-geometry';
const SHARPEN = '0 0 0 0 0\n0 0 -1 0 0\n0 -1 5 -1 0\n0 0 -1 0 0\n0 0 0 0 0';
export const META = [
  // ---- Distort ----
  F('kaleidoscope', 'Kaleidoscope', 'Distort', G, 1, true, [int('segments', 'Mirrors', 2, 32, 6), angle('rotation', 'Turn'), point('center', 'Centre'), num('zoom', 'Zoom %', 25, 400, 100)]),
  F('mirror', 'Mirror', 'Distort', G, 1, true, [choice('mode', 'Mirror', ['left to right', 'right to left', 'top to bottom', 'bottom to top', 'four ways']), num('axis', 'Mirror line position %', 0, 100, 50)]),
  F('shear', 'Shear', 'Distort', G, 1, true, [num('amount', 'Amount', -100, 100, 40), choice('curve', 'Curve', ['arc', 'S', 'wave']), choice('direction', 'Bend', ['sideways', 'up-down']), choice('edges', 'Empty edges', ['wrap around', 'repeat edge'])]),
  F('zigzag', 'Zigzag', 'Distort', G, 1, true, [choice('style', 'Style', ['around centre', 'out from centre', 'pond ripples']), num('amount', 'Amount', -100, 100, 40), int('ridges', 'Ridges', 1, 60, 8), point('center', 'Centre')]),
  F('displace', 'Displace', 'Distort', G, 1, true, [choice('source', 'Push by', ['picture brightness', 'noise']), num('hscale', 'Sideways push', -300, 300, 20), num('vscale', 'Up-down push', -300, 300, 20), num('smooth', 'Smooth the brightness map', 0, 30, 2, 0.5), num('noiseSize', 'Noise size', 2, 500, 60), seed()]),
  F('droste', 'Droste spiral', 'Distort', G, 3, false, [num('shrink', 'Shrink per turn', 1.5, 64, 8, 0.5), int('arms', 'Spiral arms (0 = rings)', -4, 4, 1), angle('rotation', 'Turn'), point('center', 'Centre')]),
  // ---- Pixelate ----
  F('pixel-art', 'Pixel art', 'Pixelate', G, 1, true, [int('size', 'Pixel size', 1, 128, 8), int('colors', 'Colours', 2, 64, 16), bool('dither', 'Dither', false), bool('outline', 'Dark outline', false)]),
  F('dither', 'Dithering', 'Pixelate', G, 1, true, [choice('method', 'Method', ['floyd-steinberg', 'atkinson', 'bayer 2x2', 'bayer 4x4', 'bayer 8x8', 'blue noise'], 'floyd-steinberg'), choice('palette', 'Colours', ['black and white', '4 greys', '8 colours', '16 colours', 'web-safe', 'from picture'], 'from picture'), int('colors', 'Number of colours (from picture)', 2, 64, 16), int('size', 'Dot size', 1, 16, 1)]),
  F('facet', 'Facet', 'Pixelate', G, 2, false, [int('size', 'Clump size', 1, 12, 4)]),
  F('fragment', 'Fragment', 'Pixelate', G, 2, true, [int('distance', 'Distance', 1, 200, 5)]),
  // ---- Stylize ----
  F('ascii-art', 'Text art (ASCII)', 'Stylize', G, 1, true, [int('size', 'Letter size', 4, 40, 10), choice('mode', 'Letters', ['colour', 'mono']), choice('background', 'Background', ['black', 'white', 'transparent'])]),
  F('low-poly', 'Low poly', 'Stylize', G, 1, true, [int('size', 'Triangle size', 8, 200, 30), num('edge', 'Follow the detail %', 0, 100, 60), seed()]),
  F('trace-contour', 'Trace contour', 'Stylize', G, 2, true, [int('level', 'Level', 0, 255, 128), choice('edge', 'Edge', ['lower', 'upper'])]),
  F('extrude', 'Extrude', 'Stylize', G, 3, true, [choice('type', 'Shape', ['blocks', 'pyramids']), int('size', 'Size', 4, 100, 20), int('depth', 'Depth', 0, 100, 40), choice('height', 'Height from', ['random', 'level-based']), seed()]),
  // ---- Other ----
  F('offset', 'Offset', 'Other', G, 1, true, [int('x', 'Shift right (px)', -20000, 20000, 50), int('y', 'Shift down (px)', -20000, 20000, 30), choice('edges', 'Empty areas', ['wrap around', 'repeat edge', 'transparent'])]),
  F('maximum', 'Maximum (spread light)', 'Other', G, 2, true, [int('radius', 'Radius', 1, 40, 2), choice('shape', 'Shape', ['round', 'square'])]),
  F('minimum', 'Minimum (spread dark)', 'Other', G, 2, true, [int('radius', 'Radius', 1, 40, 2), choice('shape', 'Shape', ['round', 'square'])]),
  F('custom-kernel', 'Custom filter', 'Other', G, 2, true, [text('kernel', 'Weights (5 rows of 5 numbers)', SHARPEN), num('scale', 'Scale (0 = automatic)', 0, 1000, 1, 0.1), num('offset', 'Offset', -255, 255, 0)]),
  F('seamless', 'Make seamless tile', 'Other', G, 2, true, [num('blend', 'Blend width %', 5, 100, 50), choice('direction', 'Make seamless', ['both ways', 'sideways only', 'up-down only'])]),
];

