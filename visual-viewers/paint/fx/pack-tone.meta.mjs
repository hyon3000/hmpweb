// The tone effect pack: its list (code in pack-tone.mjs). Build entries with F(id, name, group, 'pack-tone', tier, preview, params).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
const G = 'Photo looks', M = 'pack-tone';
const amount = (def = 100) => num('amount', 'Amount %', 0, 100, def);
const grainP = def => num('grain', 'Film grain %', 0, 100, def);
export const META = [
  F('sepia-tone', 'Sepia tone', G, M, 1, true, [amount(100), color('tone', 'Tone colour', '#704214'), bool('keepContrast', 'Keep contrast', true)]),
  F('vintage', 'Old photo', G, M, 1, true, [num('fade', 'Faded colours %', 0, 100, 50), num('yellowing', 'Yellowing %', 0, 100, 50), num('vignette', 'Soft vignette %', 0, 100, 40), grainP(25), num('dust', 'Dust and scratches %', 0, 100, 0), seed()]),
  F('instant-photo', 'Instant photo look', G, M, 1, true, [num('fade', 'Faded blacks %', 0, 100, 40), num('warmth', 'Warmth %', 0, 100, 50), num('saturation', 'Saturation %', 0, 200, 110), num('contrast', 'Contrast %', 0, 100, 40), amount(100)]),
  F('lomo', 'Lomo', G, M, 1, true, [num('saturation', 'Saturation %', 0, 250, 140), num('contrast', 'Contrast %', 0, 100, 50), num('tint', 'Cross-processed tint %', 0, 100, 50), num('vignette', 'Dark corners %', 0, 100, 70), amount(100)]),
  F('cross-process', 'Cross process', G, M, 1, true, [choice('variant', 'Variant', ['yellow-green', 'blue-magenta']), num('saturation', 'Saturation %', 0, 250, 120), amount(100)]),
  F('split-toning', 'Split toning', G, M, 1, true, [angle('shadowHue', 'Shadow hue', 215), num('shadowSat', 'Shadow saturation %', 0, 100, 40), angle('highlightHue', 'Highlight hue', 40), num('highlightSat', 'Highlight saturation %', 0, 100, 40), num('balance', 'Balance', -100, 100, 0)]),
  F('duotone', 'Duotone', G, M, 1, true, [color('shadow', 'Shadow colour', '#14124a'), color('highlight', 'Highlight colour', '#ffd0a0'), amount(100)]),
  F('tritone', 'Tritone', G, M, 1, true, [color('shadow', 'Shadow colour', '#0b0b30'), color('mid', 'Middle colour', '#b0306a'), color('highlight', 'Highlight colour', '#ffe9b0'), num('midpoint', 'Middle position %', 5, 95, 50), amount(100)]),
  F('faded-film', 'Faded film (matte)', G, M, 1, true, [num('fade', 'Lifted blacks %', 0, 100, 45), num('softness', 'Soft contrast %', 0, 100, 40), color('tint', 'Tint colour', '#3d6b78'), num('tintAmount', 'Tint %', 0, 100, 40), grainP(0)]),
  F('bleach-bypass', 'Bleach bypass', G, M, 1, true, [amount(100), num('desaturate', 'Desaturate %', 0, 100, 40)]),
  F('teal-orange', 'Teal and orange', G, M, 1, true, [amount(100), num('contrast', 'Contrast %', 0, 100, 25), num('saturation', 'Saturation %', 0, 200, 110)]),
  F('warm-film', 'Warm film', G, M, 1, true, [num('warmth', 'Warmth %', 0, 100, 50), num('fade', 'Faded blacks %', 0, 100, 20), num('saturation', 'Saturation %', 0, 200, 108), grainP(15)]),
  F('cool-film', 'Cool film', G, M, 1, true, [num('coolness', 'Coolness %', 0, 100, 50), num('fade', 'Faded blacks %', 0, 100, 20), num('saturation', 'Saturation %', 0, 200, 92), grainP(15)]),
  F('bw-film', 'Black and white film', G, M, 1, true, [choice('filter', 'Colour filter', ['none', 'yellow', 'orange', 'red', 'green', 'blue']), num('contrast', 'Contrast %', 0, 100, 45), grainP(25), seed()]),
  F('infrared', 'Infrared', G, M, 2, true, [choice('mode', 'Look', ['false colour', 'black and white']), num('glow', 'Glow %', 0, 100, 25)]),
  F('thermal', 'Thermal camera', G, M, 2, true, [choice('palette', 'Colours', ['iron', 'rainbow']), num('smooth', 'Smoothing', 0, 20, 1.5, 0.5), bool('reverse', 'Reverse')]),
  F('night-vision', 'Night vision', G, M, 2, true, [num('gain', 'Brightness', 50, 400, 160), num('noise', 'Noise %', 0, 100, 35), num('lines', 'Scan lines %', 0, 100, 30), num('vignette', 'Dark corners %', 0, 100, 70), seed()]),
  F('hdr-toning', 'HDR toning', G, M, 1, false, [num('strength', 'Strength %', 0, 100, 60), num('detail', 'Detail %', 0, 300, 100), num('radius', 'Radius', 1, 300, 20), num('saturation', 'Saturation %', 0, 200, 110)]),
  F('cinematic', 'Cinematic', G, M, 1, true, [amount(100), choice('bars', 'Letterbox bars', ['none', '2.39:1', '1.85:1', '16:9']), num('vignette', 'Dark corners %', 0, 100, 25), grainP(10), seed()]),
  F('color-pop', 'Colour pop (keep one colour)', G, M, 1, true, [bool('auto', 'Pick the strongest colour', true), angle('hue', 'Colour to keep (hue)', 0), num('range', 'Range', 5, 180, 35), num('softness', 'Softness', 0, 90, 25), num('rest', 'Grey out the rest %', 0, 100, 100)]),
];
