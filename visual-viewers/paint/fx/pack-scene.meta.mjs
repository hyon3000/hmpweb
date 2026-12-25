// The scene effect pack: its list (code in pack-scene.mjs). Build entries with F(id, name, group, 'pack-scene', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, seed } from './meta.mjs?v=ea152cd8';
const M = 'pack-scene';
export const META = [
  // ---- Render and light ----
  F('lighting-effects', 'Lighting effects', 'Render', M, 1, true, [
    choice('type', 'Light type', ['spot', 'point', 'directional'], 'spot'), color('color', 'Light colour', '#fff2d6'), num('intensity', 'Intensity %', 0, 300, 100),
    point('position', 'Light position', 0.25, 0.1), point('target', 'Aim at', 0.5, 0.55), num('height', 'Light height %', 5, 150, 60),
    num('cone', 'Spot width', 5, 85, 50), num('focus', 'Hotspot %', 0, 100, 40), num('size', 'Reach %', 5, 300, 110),
    angle('angle', 'Direction (directional light)', 135), num('altitude', 'Angle above picture (directional light)', 5, 90, 45),
    num('ambient', 'Ambient light %', 0, 100, 35), num('shine', 'Shine %', 0, 100, 20),
    choice('bumps', 'Bumps from', ['none', 'brightness', 'canvas', 'burlap', 'brick', 'sandstone', 'paper'], 'none'), num('bumpDepth', 'Bump depth %', 0, 100, 50), num('bumpScale', 'Surface size %', 20, 400, 100)]),
  F('light-rays', 'Light rays', 'Light', M, 1, true, [point('center', 'Light source', 0.78, 0.12), num('threshold', 'Only brighter than', 0, 254, 150), num('length', 'Length %', 1, 100, 70), num('intensity', 'Intensity %', 0, 400, 100), color('color', 'Tint', '#fff1cc')]),
  F('rainbow', 'Rainbow', 'Render', M, 2, true, [point('center', 'Centre of the arc', 0.5, 1.0), num('size', 'Size %', 5, 300, 62), num('thickness', 'Thickness %', 2, 60, 16), num('opacity', 'Opacity %', 0, 100, 62), bool('double', 'Fainter second rainbow', true)]),
  F('fibers', 'Fibres', 'Render', M, 2, false, [num('variance', 'Variance', 1, 64, 16), num('strength', 'Strength', 1, 64, 4), color('color1', 'Colour 1', '#2e2a26'), color('color2', 'Colour 2', '#e8e2d6'), seed()]),
  F('bokeh-lights', 'Bokeh lights', 'Render', M, 2, true, [int('count', 'How many', 1, 300, 30), num('size', 'Largest size %', 1, 40, 8, 0.5), num('softness', 'Softness %', 0, 100, 35), num('brightness', 'Brightness %', 0, 100, 55), choice('colors', 'Colours', ['colourful', 'warm', 'white', 'from the picture'], 'colourful'), seed()]),
  F('sparkles', 'Sparkles', 'Light', M, 2, true, [int('amount', 'How many', 1, 500, 40), int('threshold', 'Only brighter than', 0, 254, 200), num('size', 'Size', 1, 100, 45), angle('angle', 'Turn', 0), bool('diagonal', 'Extra small diagonal rays', true), color('color', 'Colour', '#fffbe8'), seed()]),
  F('water-reflection', 'Water reflection', 'Render', M, 2, false, [num('height', 'Reflection height %', 5, 100, 55), num('ripples', 'Ripples', 0, 100, 40), num('wavelength', 'Ripple spacing', 2, 300, 24), num('fade', 'Fade out %', 0, 100, 65), num('blur', 'Blur', 0, 20, 1.5, 0.5), color('tint', 'Water colour', '#1f4660'), num('tintAmount', 'Water colour %', 0, 100, 25), seed()], { sizeChange: true }),
  // ---- Weather ----
  F('fog', 'Fog', 'Weather', M, 1, true, [num('density', 'Density %', 0, 100, 55), num('height', 'Height %', 1, 100, 70), num('scale', 'Cloud size', 10, 1500, 260), color('color', 'Colour', '#dde4ea'), seed()]),
  F('rain', 'Rain', 'Weather', M, 1, true, [num('density', 'Density %', 0, 100, 45), num('length', 'Length %', 1, 100, 6, 0.5), num('thickness', 'Thickness', 0.3, 8, 1.2, 0.1), angle('angle', 'Slant (+ leans right)', 15), num('opacity', 'Opacity %', 0, 100, 60), color('color', 'Colour', '#dfe9ff'), num('wet', 'Wet darkening %', 0, 100, 30), seed()]),
  F('snow', 'Snow', 'Weather', M, 1, true, [num('density', 'Density %', 0, 100, 45), num('size', 'Flake size', 1, 100, 30), num('blur', 'Blurred flakes %', 0, 100, 50), num('brightness', 'Brightness %', 0, 100, 90), seed()]),
  // ---- Frames ----
  F('border', 'Border', 'Frame', M, 1, true, [choice('style', 'Style', ['solid', 'double', 'inner shadow'], 'solid'), int('width', 'Width', 0, 500, 20), color('color', 'Colour', '#ffffff'), color('color2', 'Gap colour (double)', '#222222'), num('shadow', 'Shadow depth (inner shadow)', 0, 200, 12)], { sizeChange: true }),
  F('rounded-corners', 'Rounded corners', 'Frame', M, 1, true, [num('radius', 'Radius %', 0, 50, 12, 0.5), bool('topLeft', 'Top left', true), bool('topRight', 'Top right', true), bool('bottomLeft', 'Bottom left', true), bool('bottomRight', 'Bottom right', true)]),
  F('instant-frame', 'Instant photo frame', 'Frame', M, 2, true, [num('size', 'Border width %', 1, 30, 6, 0.5), num('bottom', 'Bottom is wider %', 100, 600, 320), color('color', 'Paper colour', '#f6f3ea'), bool('paper', 'Paper grain', true), num('shadow', 'Shadow %', 0, 100, 45)], { sizeChange: true }),
  F('film-strip', 'Film strip', 'Frame', M, 2, true, [choice('direction', 'Strip runs', ['horizontal', 'vertical'], 'horizontal'), num('size', 'Film border %', 2, 30, 9, 0.5), color('film', 'Film colour', '#14110f'), color('holes', 'Hole colour', '#efe9d6'), bool('clearHoles', 'Holes see-through', false)], { sizeChange: true }),
  F('deckled-edge', 'Deckled edge', 'Frame', M, 2, true, [num('depth', 'Depth %', 0, 20, 3, 0.25), num('roughness', 'Roughness', 1, 100, 55), bool('fibers', 'Pale paper fibres', true), seed()]),
];
