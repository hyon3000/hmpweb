// The sharp effect pack: its list (code in pack-sharp.mjs and the pack-sharp-*.mjs files beside it).
import { F, num, int, angle, color, bool, choice, point, levels, seed, text } from './meta.mjs?v=ea152cd8';
export const META = [
  F('focus-fix', 'Fix blurry photo', 'Sharpen', 'pack-sharp', 1, false, [
    num('strength', 'Strength %', 0, 200, 100), num('blur', 'Blur size in pixels (0 = find it automatically)', 0, 30, 0, 0.1),
    num('detail', 'Smooth to detailed', 0, 100, 50), num('denoise', 'Reduce noise %', 0, 100, 30)]),
  F('smart-sharpen', 'Smart sharpen', 'Sharpen', 'pack-sharp', 1, false, [
    choice('remove', 'Remove', ['Gaussian blur', 'Lens blur', 'Motion blur'], 'Gaussian blur'), num('amount', 'Amount %', 0, 500, 100), num('radius', 'Radius in pixels (sigma, disc radius or motion length)', 0.1, 40, 1, 0.1),
    angle('angle', 'Motion angle', 0), num('noise', 'Reduce noise %', 0, 100, 10),
    num('shadowsFade', 'Shadows: fade %', 0, 100, 0), num('shadowsWidth', 'Shadows: tonal width %', 1, 100, 50),
    num('highlightsFade', 'Highlights: fade %', 0, 100, 0), num('highlightsWidth', 'Highlights: tonal width %', 1, 100, 50)]),
  F('shake-reduction', 'Shake reduction', 'Sharpen', 'pack-sharp', 2, false, [
    num('length', 'Blur trace length in pixels (0 = find it automatically)', 0, 100, 0, 0.5), bool('autoAngle', 'Find the direction automatically', true), angle('angle', 'Direction', 0),
    num('smoothing', 'Smoothing %', 0, 100, 30), num('artifacts', 'Artifact suppression %', 0, 100, 50)]),
  F('deconvolve', 'Deconvolve (expert)', 'Sharpen', 'pack-sharp', 2, false, [
    choice('shape', 'Blur shape', ['Gaussian', 'Disc', 'Motion'], 'Gaussian'), num('size', 'Size (sigma, radius or length in pixels)', 0.3, 60, 2, 0.1), angle('angle', 'Motion direction', 0),
    choice('method', 'Method', ['Richardson-Lucy', 'Wiener'], 'Richardson-Lucy'), int('iterations', 'Iterations', 1, 100, 20),
    num('regularisation', 'Regularisation %', 0, 100, 20), num('noise', 'Noise level %', 0, 100, 10)]),
  F('edge-sharpen', 'Sharpen edges only', 'Sharpen', 'pack-sharp', 1, false, [
    num('amount', 'Amount %', 0, 500, 150), num('radius', 'Radius in pixels', 0.1, 20, 1.2, 0.1),
    num('threshold', 'Edge threshold %', 0, 100, 8), num('softness', 'Mask softness %', 0, 100, 50)]),
  F('clarity', 'Clarity', 'Sharpen', 'pack-sharp', 1, false, [
    num('amount', 'Amount (negative softens)', -100, 100, 40), num('size', 'Size in pixels', 2, 200, 25), num('haloGuard', 'Halo guard %', 0, 100, 60)]),
  F('texture-detail', 'Texture', 'Sharpen', 'pack-sharp', 2, false, [
    num('amount', 'Amount (negative smooths)', -100, 100, 50), num('size', 'Detail size in pixels', 0.5, 8, 1.5, 0.1)]),
  F('detail-enhance', 'Enhance details', 'Sharpen', 'pack-sharp', 2, false, [
    num('fine', 'Fine detail %', -100, 100, 40), num('medium', 'Medium detail %', -100, 100, 30), num('coarse', 'Coarse detail %', -100, 100, 15), num('haloGuard', 'Halo guard %', 0, 100, 60)]),
  F('dehaze', 'Dehaze', 'Adjust', 'pack-sharp', 2, false, [
    num('amount', 'Amount (negative adds haze)', -100, 100, 50), num('size', 'Patch size in pixels', 3, 60, 15, 1)]),
  F('enlarge-sharp', 'Enlarge with sharp edges', 'Sharpen', 'pack-sharp', 3, false, [
    choice('factor', 'Enlarge by', ['2x', '3x', '4x'], '2x'), num('sharpness', 'Edge crispness %', 0, 100, 50)], { sizeChange: true }),
];
