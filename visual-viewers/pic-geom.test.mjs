// node visual-viewers/pic-geom.test.mjs -> the maths of the picture editing UI (resize, crop, stacking commands)
import { resizeBox, cropBy, clampCrop, imageInBox, applyOps, zCommand, canZ, overlapping, isCropped, sameCrop } from './pic-geom.mjs?v=276631fc';
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log('FAIL', n); } };
const eq = (a, b, n) => ok(JSON.stringify(a) === JSON.stringify(b), n + ' ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b));
const near = (a, b, n, e = 1e-6) => ok(Math.abs(a - b) < e, n + ' ' + a + ' vs ' + b);
const r0 = { left: 100, top: 100, width: 200, height: 100 };
let r = resizeBox(r0, 'se', 40, 0); near(r.width, 240, 'se width'); near(r.height, 120, 'se keeps shape'); near(r.left, 100, 'se left'); near(r.top, 100, 'se top');
r = resizeBox(r0, 'nw', -40, 0); near(r.width, 240, 'nw width'); near(r.left, 60, 'nw moves left'); near(r.top, 80, 'nw moves up');
r = resizeBox(r0, 'se', 40, 0, { free: true }); near(r.width, 240, 'free width'); near(r.height, 100, 'free height');
r = resizeBox(r0, 'e', 50, 0); near(r.width, 250, 'edge e'); near(r.height, 100, 'edge e keeps height');
r = resizeBox(r0, 'w', 50, 0); near(r.left, 150, 'edge w moves left side'); near(r.width, 150, 'edge w width');
r = resizeBox(r0, 'nw', -40, 0, { pin: true }); near(r.left, 100, 'pinned left'); near(r.top, 100, 'pinned top');
r = resizeBox(r0, 'se', -500, -500); ok(r.width >= 12 && r.height >= 6, 'never vanishes');
// crop
let c = { l: 0, t: 0, r: 0, b: 0 }, box = { left: 0, top: 0, width: 200, height: 100 };
let k = cropBy(box, c, 'w', 20, 0); near(k.crop.l, 0.1, 'crop l'); near(k.box.left, 20, 'box left follows'); near(k.box.width, 180, 'box width'); near(imageInBox(k.box, k.crop).width, 200, 'full width stays');
k = cropBy(box, c, 'e', -40, 0); near(k.crop.r, 0.2, 'crop r'); near(k.box.width, 160, 'box width r');
k = cropBy(box, c, 'se', -20, -10); near(k.crop.r, 0.1, 'se r'); near(k.crop.b, 0.1, 'se b');
k = cropBy(box, c, 'w', 400, 0); near(k.crop.l, 0.95, 'crop limited to 95%');
k = cropBy({ left: 20, top: 0, width: 180, height: 100 }, { l: 0.1, t: 0, r: 0, b: 0 }, 'w', -50, 0); near(k.crop.l, 0, 'crop given back, not past the edge'); near(k.box.left, 0, 'box back');
eq(clampCrop({ l: 0.9, r: 0.9, t: 0, b: 0 }).l + clampCrop({ l: 0.9, r: 0.9 }).r <= 0.95 + 1e-9, true, 'clampCrop');
ok(!isCropped({ l: 0, t: 0, r: 0, b: 0 }) && isCropped({ l: 0.1, t: 0, r: 0, b: 0 }) && sameCrop({ l: 0.1 }, { l: 0.10001 }), 'isCropped / sameCrop');
// z
eq(applyOps(['a', 'b', 'c'], [{ id: 'a', to: 'front' }]), ['b', 'c', 'a'], 'front');
eq(applyOps(['a', 'b', 'c'], [{ id: 'c', to: 'back' }]), ['c', 'a', 'b'], 'back');
eq(applyOps(['a', 'b', 'c'], [{ id: 'a', to: { above: 'b' } }]), ['b', 'a', 'c'], 'above');
eq(applyOps(['a', 'b', 'c'], [{ id: 'c', to: { below: 'b' } }]), ['a', 'c', 'b'], 'below');
eq(applyOps(['a', 'b'], [{ id: 'x', to: 'front' }, { id: 'a', to: { above: 'zz' } }]), ['a', 'b'], 'unknown ids ignored');
const rects = new Map([['a', { left: 0, top: 0, width: 100, height: 100 }], ['b', { left: 500, top: 0, width: 10, height: 10 }], ['c', { left: 50, top: 50, width: 100, height: 100 }]]);
eq(zCommand('forward', 'a', ['a', 'b', 'c'], rects), { id: 'a', to: { above: 'c' } }, 'forward skips the picture that does not overlap');
eq(zCommand('forward', 'b', ['a', 'b', 'c'], rects), { id: 'b', to: { above: 'c' } }, 'forward with no overlap: next in the order');
eq(zCommand('backward', 'c', ['a', 'b', 'c'], rects), { id: 'c', to: { below: 'a' } }, 'backward overlapping below');
eq(zCommand('front', 'c', ['a', 'b', 'c'], rects), null, 'front of the top does nothing');
eq(zCommand('back', 'c', ['a', 'b', 'c'], rects), { id: 'c', to: 'back' }, 'back');
ok(canZ('front', 'a', ['a', 'b']) && !canZ('back', 'a', ['a', 'b']) && !canZ('forward', 'b', ['a', 'b']), 'canZ');
eq(overlapping('a', ['a', 'b', 'c'], rects), ['c'], 'overlapping');
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
