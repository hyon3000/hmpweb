// Tests of the Paint layer library (node, no browser, synthetic pictures only).  Run: node visual-viewers/paint/layers/layers.test.mjs
import * as L from './index.mjs?v=0d84e39a';
import { setCodecs } from '../io/codec.mjs?v=582f2b55';
import { decodePngNode } from '../../../tests/png-node.mjs';
import { readDirectory, readEntry } from '../../doc-edit-zip.mjs?v=677f8fd7';
import { img, scene, iou, maxDiff, meanDiff, sharpness, detail } from './testkit.mjs?v=b579dc9e';
import { gaussBuf } from '../fx/core.mjs?v=7a922d3f';

setCodecs({ decodePng: decodePngNode });
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL ' + msg); } };
const near = (a, b, t, msg) => ok(Math.abs(a - b) <= t, `${msg} (got ${a}, want ${b} +-${t})`);
const section = s => console.log('--- ' + s);

// straight-alpha "over" of layers (bottom first) onto a transparent canvas
function flatten(layers, W, H) {
  const out = new Float64Array(W * H * 4);       // premultiplied 0..255
  for (const l of layers) {
    if (l.visible === false) continue;
    for (let y = 0; y < l.height; y++) for (let x = 0; x < l.width; x++) {
      const X = x + l.x, Y = y + l.y; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const s = (y * l.width + x) * 4, t = (Y * W + X) * 4, a = l.data[s + 3] / 255 * (l.opacity ?? 1);
      for (let c = 0; c < 3; c++) out[t + c] = l.data[s + c] * a + out[t + c] * (1 - a);
      out[t + 3] = a * 255 + out[t + 3] * (1 - a);
    }
  }
  const d = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) { const a = out[p * 4 + 3] / 255; d[p * 4 + 3] = out[p * 4 + 3]; for (let c = 0; c < 3; c++) d[p * 4 + c] = a > 0 ? out[p * 4 + c] / a : 0; }
  return { width: W, height: H, data: d };
}
// like maxDiff but colour only where alpha is not (nearly) zero
function compDiff(a, b) { let m = 0; for (let i = 0; i < a.data.length; i += 4) { const al = Math.max(a.data[i + 3], b.data[i + 3]); m = Math.max(m, Math.abs(a.data[i + 3] - b.data[i + 3])); if (al > 3) for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a.data[i + c] - b.data[i + c]) * (Math.min(a.data[i + 3], b.data[i + 3]) / 255)); } return m; }
const isLayer = l => l && typeof l.name === 'string' && Number.isInteger(l.x) && Number.isInteger(l.y) && l.width > 0 && l.height > 0 && l.data instanceof Uint8ClampedArray && l.data.length === l.width * l.height * 4 && l.opacity === 1 && l.visible === true && l.blend === 'normal';

// ---------- a known 4-colour picture with antialiased edges ----------
const COLS = [[230, 40, 40], [30, 90, 220], [240, 220, 30], [250, 250, 250]];
const W4 = 120, H4 = 90;
const four = img(W4, H4, (x, y) => {                       // white paper, red disc, blue bar, yellow square; edges antialiased by 4x4 supersampling
  let acc = [0, 0, 0];
  for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
    const px = x + (sx + 0.5) / 4, py = y + (sy + 0.5) / 4;
    const c = Math.hypot(px - 35, py - 40) < 22 ? COLS[0] : (px > 60 && px < 110 && py > 12 && py < 30) ? COLS[1] : (px > 70 && px < 100 && py > 50 && py < 80) ? COLS[2] : COLS[3];
    acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
  }
  return acc.map(v => Math.round(v / 16));
});

section('separateColors');
for (const method of ['median-cut', 'k-means']) {
  const r = L.separateColors(four, { count: 4, method });
  ok(r.layers.length === 4 && r.palette.length === 4, `${method}: 4 layers and 4 palette colours (${r.layers.length}/${r.palette.length})`);
  ok(r.layers.every(isLayer), `${method}: plain layer objects`);
  let worst = 0; for (const t of COLS) worst = Math.max(worst, Math.min(...r.palette.map(p => Math.max(...p.rgb.map((v, i) => Math.abs(v - t[i]))))));
  ok(worst <= (method === 'k-means' ? 3 : 6), `${method}: palette within ${worst} levels of the true colours`);
  ok(r.palette[0].color === '#fafafa' || r.palette[0].rgb.every(v => v > 240), `${method}: the biggest colour (paper) is the bottom layer`);
  const back = flatten(r.layers, W4, H4), d = compDiff(back, four);
  ok(d <= 4, `${method}: layers composite back to the picture (max diff ${d})`);
  ok(r.layers.some(l => { let soft = 0; for (let i = 3; i < l.data.length; i += 4) if (l.data[i] > 10 && l.data[i] < 245) soft++; return soft > 20; }), `${method}: antialiased edges stay as partial alpha`);
}
{
  const hard = L.separateColors(four, { count: 4, method: 'k-means', smoothEdges: false });
  ok(hard.layers.every(l => { for (let i = 3; i < l.data.length; i += 4) if (l.data[i] !== 0 && l.data[i] !== 255) return false; return true; }), 'smoothEdges:false gives hard (0 or 255) alpha only');
  const speck = new Uint8ClampedArray(four.data); speck.set([0, 255, 0, 255], 4 * (5 * W4 + 5));     // one green pixel
  const s1 = L.separateColors({ width: W4, height: H4, data: speck }, { count: 5, method: 'k-means', minArea: 20 });
  ok(!s1.palette.some(p => p.rgb[1] > 200 && p.rgb[0] < 60 && p.rgb[2] < 60), `minArea drops a colour that covers only a speck (palette ${s1.palette.map(p => p.color).join(' ')})`);
}
{
  const half = img(40, 30, (x, y) => [200, 30, 30, y < 15 ? 255 : 128]);
  const r = L.separateColors(half, { count: 2, method: 'k-means' });
  ok(compDiff(flatten(r.layers, 40, 30), half) <= 3, 'semi-transparent pictures composite back too');
}

section('separateTones');
{
  const grad = img(64, 48, (x, y) => [x * 4, (x * 3 + y * 2) & 255, 255 - x * 4, y < 40 ? 255 : 100]);
  for (const bands of [3, 5]) {
    const t = L.separateTones(grad, { bands });
    ok(t.length === bands + 1 && t.every(isLayer), `bands ${bands}: ${bands} tone layers plus the base`);
    const d = compDiff(flatten(t, 64, 48), grad);
    ok(d <= 2, `bands ${bands}: composites back within ${d} levels`);
  }
  const t3 = L.separateTones(grad, { bands: 3, base: false });
  ok(t3.map(l => l.name).join() === 'Shadows,Midtones,Highlights', 'three bands are named Shadows, Midtones, Highlights');
  const meanA = l => { let s = 0; for (let i = 0; i < l.data.length; i += 4) { s += l.data[i + 3] * (0.299 * l.data[i] + 0.587 * l.data[i + 1] + 0.114 * l.data[i + 2]); } return s / (l.data.reduce((a, v, i) => a + (i % 4 === 3 ? v : 0), 0) || 1); };
  ok(meanA(t3[0]) < meanA(t3[1]) && meanA(t3[1]) < meanA(t3[2]), 'shadows layer is darker than midtones, which is darker than highlights');
}

section('separateObjects');
{
  const blobs = img(100, 80, (x, y) => (Math.hypot(x - 20, y - 20) < 10 || (x >= 50 && x < 70 && y >= 10 && y < 25) || (x >= 30 && x < 45 && y >= 50 && y < 70 && !(x >= 35 && x < 40 && y >= 55 && y < 65))) ? [200, 60, 20, 255] : [0, 0, 0, 0]);
  const r = L.separateObjects(blobs, {});
  ok(r.length === 3 && r.every(isLayer), `transparent background: 3 blobs give 3 layers (${r.length})`);
  const pos = r.map(l => `${l.x},${l.y},${l.width},${l.height}`);
  ok(pos.includes('11,11,19,19') && pos.includes('50,10,20,15') && pos.includes('30,50,15,20'), 'each blob is trimmed and sits at its own x/y: ' + pos.join(' | '));
  const back = flatten(r, 100, 80); ok(compDiff(back, blobs) === 0, 'the object layers composite back to the picture');
  const donut = r.find(l => l.x === 30); let holeAlpha = donut.data[((60 - 50) * 15 + (37 - 30)) * 4 + 3]; ok(holeAlpha === 0, 'a hole inside a blob stays a hole when the picture was transparent');
  const opaque = img(100, 80, (x, y) => { const c = blobs.data.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 4); return c[3] ? [c[0], c[1], c[2]] : [250, 250, 240]; });
  const r2 = L.separateObjects(opaque, { tolerance: 20 });
  ok(r2.length === 3 && r2.map(l => `${l.x},${l.y}`).sort().join('|') === ['11,11', '50,10', '30,50'].sort().join('|'), `opaque picture, background found by itself: 3 layers at the right places (${r2.length})`);
  ok(r2.background === '#fafaf0', 'the background colour that was found is reported: ' + r2.background);
  const r3 = L.separateObjects(opaque, { background: '#fafaf0', tolerance: 20, minArea: 302 });
  ok(r3.length === 1 && r3[0].x === 11, `minArea 302 leaves only the disc, the one blob bigger than that (${r3.length})`);
  const r4 = L.separateObjects(opaque, { tolerance: 20, maxObjects: 2 }); ok(r4.length === 2 && r4.notes.length === 1, 'maxObjects keeps only the biggest ones and says so: ' + r4.notes.join(' '));
  ok(L.separateObjects(img(10, 10, () => [9, 9, 9, 255]), {}).length === 0, 'an all-background picture gives no layers (and a note)');
}

section('separateTiles');
{
  const p = img(37, 23, (x, y) => [x * 6, y * 10, (x + y) * 4, 255]);
  const t = L.separateTiles(p, { rows: 3, cols: 4 });
  ok(t.length === 12 && t.every(isLayer), '3 x 4 tiles = 12 layers');
  ok(maxDiff(flatten(t, 37, 23).data, p.data) === 0, 'tiles cover the picture exactly');
  let area = 0; for (const l of t) area += l.width * l.height; ok(area === 37 * 23, 'tile areas add up to the picture area (no overlap)');
  const o = L.separateTiles(p, { rows: 2, cols: 2, overlap: 3 });
  ok(maxDiff(flatten(o, 37, 23).data, p.data) === 0 && o[0].width === Math.floor(37 / 2) + 3, 'overlap makes tiles bigger but still composites back exactly');
}

section('decompose / compose');
{
  const photo = img(64, 48, (x, y) => [(x * 4 + (y * 7) % 31) & 255, (y * 5 + x * 2) & 255, 255 - ((x * y) & 255)]);
  for (const x of [0, 1, 2]) for (const y of [0, 1]) { void x; void y; }
  photo.data.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255, 255, 128, 0, 255], 0);    // corner cases: pure colours, black, white, grey
  for (const [mode, tol] of [['rgb', 1], ['hsv', 1], ['hsl', 1], ['cmyk', 1], ['ycbcr', 1], ['lab', 2]]) {
    const layers = L.decompose(photo, mode), expect = { rgb: 3, hsv: 3, hsl: 3, cmyk: 4, ycbcr: 3, lab: 3 }[mode];
    ok(layers.length === expect && layers.every(isLayer), `${mode}: ${expect} layers`);
    ok(layers.every(l => { for (let i = 0; i < l.data.length; i += 4) if (l.data[i] !== l.data[i + 1] || l.data[i] !== l.data[i + 2] || l.data[i + 3] !== 255) return false; return true; }), `${mode}: layers are opaque greys`);
    const back = L.compose(layers, mode), d = maxDiff(back.data, photo.data);
    ok(d <= tol, `${mode}: round trip within ${d} (allowed ${tol})`);
    // layers copied without the 16-bit side data (what Paint does when it copies layers) still come back within a few levels
    const plain = layers.map(l => ({ ...l, hi16: undefined })), d8 = maxDiff(L.compose(plain, mode).data, photo.data);
    ok(d8 <= (mode === 'hsv' || mode === 'hsl' ? 8 : mode === 'lab' ? 25 : 3), `${mode}: from plain 8-bit layers within ${d8}`);
  }
  const semi = img(20, 20, (x, y) => [x * 12, y * 12, 100, (x * 13) & 255]);
  for (const mode of ['rgb', 'hsv', 'lab', 'cmyk']) {
    const layers = L.decompose(semi, mode); ok(layers.length === L.channelNames(mode).length + 1 && layers[layers.length - 1].name === 'Alpha', `${mode}: a see-through picture gets an extra Alpha layer`);
    const d = maxDiff(L.compose(layers, mode).data, semi.data); ok(d <= (mode === 'lab' ? 2 : 1), `${mode}: alpha round trip (${d})`);
  }
  const rgba = L.decompose(semi, 'rgba'); ok(rgba.length === 4 && maxDiff(L.compose(rgba, 'rgba').data, semi.data) <= 1, 'rgba: 4 layers, round trip');
  const al = L.decompose(semi, 'alpha'); ok(al.length === 1 && al[0].data[(1 * 20 + 5) * 4] === ((5 * 13) & 255), 'alpha: one layer with the alpha values');
  let thrown = ''; try { L.compose([al[0]], 'rgb'); } catch (e) { thrown = e.message; } ok(/3 layers/.test(thrown), 'too few layers gives a friendly message: ' + thrown);
  const edited = L.decompose(photo, 'hsv'); for (let i = 0; i < edited[2].data.length; i += 4) { edited[2].data[i] = edited[2].data[i + 1] = edited[2].data[i + 2] = Math.min(255, edited[2].data[i] + 30); }
  const ed = L.compose(edited, 'hsv'); ok(ed.data[(10 * 64 + 10) * 4] > 0 && maxDiff(ed.data, photo.data) > 10, 'an edited channel layer changes the result (edits are not ignored)');
}

section('extractSubject / decontaminate / colorRange');
{
  for (const kind of ['disc', 'figure']) {
    const { img: pic, truth } = scene(360, 270, kind, kind === 'disc' ? 5 : 8);
    for (const [label, o] of [['no box', {}], ['box', { rect: { x: 30, y: 4, width: 300, height: 262 } }]]) {
      const r = L.extractSubject(pic, o);
      const v = iou(r.mask, truth); ok(v >= 0.9, `${kind}, ${label}: IoU ${v.toFixed(3)} >= 0.9`);
      let soft = 0; for (const m of r.mask) if (m > 10 && m < 245) soft++;
      ok(soft >= 80, `${kind}, ${label}: a soft edge band is present (${soft} soft pixels)`);
      ok(r.mask instanceof Uint8Array && r.mask.length === 360 * 270 && r.bounds && r.bounds.width > 20, `${kind}, ${label}: mask and bounds returned`);
    }
  }
  const { img: pic, truth } = scene(360, 270, 'figure', 8);
  const marks = L.extractSubject(pic, { fgMarks: [{ x: 180, y: 135, radius: 6 }, { x: 180, y: 70, radius: 5 }], bgMarks: [{ x: 20, y: 20, radius: 8 }, { x: 340, y: 250, radius: 8 }, { x: 60, y: 200, radius: 8 }] });
  ok(iou(marks.mask, truth) >= 0.9, `figure, with brush marks only: IoU ${iou(marks.mask, truth).toFixed(3)}`);
  let msg = ''; try { L.extractSubject(img(40, 40, () => [10, 10, 10, 0]), {}); } catch (e) { msg = e.message; } ok(/subject|background/i.test(msg) && !/undefined|TypeError/.test(msg), 'an empty picture gives a friendly message: ' + msg);
  const ctl = new AbortController(); ctl.abort(); let aborted = false; try { L.extractSubject(pic, { signal: ctl.signal }); } catch (e) { aborted = e.name === 'AbortError'; } ok(aborted, 'a cancelled run stops with AbortError');

  // decontaminate: a yellow subject over blue, edge pixels carry blue
  const fg = [240, 200, 30], bg = [20, 60, 220], W = 80, H = 60, alpha = new Uint8Array(W * H), comp = img(W, H, (x, y) => { const a = Math.max(0, Math.min(1, 0.5 + (30 - Math.hypot(x - 40, y - 30)) / 3)); alpha[y * W + x] = Math.round(a * 255); return [0, 1, 2].map(c => fg[c] * a + bg[c] * (1 - a)); });
  const dec = L.decontaminate(comp, alpha, { amount: 1 });
  const edgeErr = (im) => { let s = 0, n = 0; for (let p = 0; p < W * H; p++) if (alpha[p] > 120 && alpha[p] < 250) { for (let c = 0; c < 3; c++) s += Math.abs(im.data[p * 4 + c] - fg[c]); n++; } return s / n / 3; };
  ok(edgeErr(dec) < edgeErr(comp) * 0.35, `decontaminate pulls edge colours toward the subject (error ${edgeErr(comp).toFixed(1)} -> ${edgeErr(dec).toFixed(1)})`);
  ok(dec.data[(30 * W + 40) * 4 + 3] === 255 && dec.data[3] === 0, 'decontaminate gives the cut-out its alpha from the mask');
  const half = L.decontaminate(comp, alpha, { amount: 0.5 }); ok(edgeErr(half) < edgeErr(comp) && edgeErr(half) > edgeErr(dec), 'amount 0.5 is in between');

  // colorRange
  const cr = img(60, 20, (x, y) => x < 20 ? [220, 30, 30] : x < 40 ? [30, 40, 200] : [225, 170, 140]);
  const m1 = L.colorRange(cr, { colors: ['#dc1e1e'], fuzziness: 30 });
  ok(m1[10] === 255 && m1[30] === 0 && m1[50] === 0, 'colorRange picks every pixel of the chosen colour everywhere, not only the connected one');
  const two = L.colorRange(cr, { colors: ['#dc1e1e', '#1e28c8'], fuzziness: 30 }); ok(two[10] === 255 && two[30] === 255 && two[50] === 0, 'several colours are joined');
  const sk = L.colorRange(cr, { range: 'skin' }); ok(sk[50] > 200 && sk[10] < 30 && sk[30] < 30, `skin range selects the skin tone (${sk[50]}/${sk[10]}/${sk[30]})`);
  const gr = img(30, 4, x => [x * 8, x * 8, x * 8]), sh = L.colorRange(gr, { range: 'shadows' }), hi = L.colorRange(gr, { range: 'highlights' }), mid = L.colorRange(gr, { range: 'midtones' });
  ok(sh[0] === 255 && sh[29] === 0 && hi[29] === 255 && hi[0] === 0 && mid[14] > 200 && mid[0] < 30, 'shadows / midtones / highlights ranges');
  ok(L.colorRange(cr, {}).every(v => v === 0), 'no colour and no range selects nothing');
  const softer = L.colorRange(img(10, 1, x => [220 - x * 5, 30, 30]), { colors: ['#dc1e1e'], fuzziness: 60 }); ok(softer[0] === 255 && softer[9] < 255 && softer[9] > 0 || softer[9] === 0, 'the selection fades out softly');
}

section('align');
{
  const F = detail(3), W = 320, H = 240, cx = W / 2, cy = H / 2;
  const mk = (t, gain = 1, bias = 0, gamma = 1) => img(W, H, (x, y) => { const a = t.angle * Math.PI / 180, px = x + .5 - cx, py = y + .5 - cy; return F(cx + t.scale * (Math.cos(a) * px - Math.sin(a) * py) + t.dx, cy + t.scale * (Math.sin(a) * px + Math.cos(a) * py) + t.dy).map(v => 255 * Math.pow(Math.max(0, Math.min(1, (v * gain + bias) / 255)), gamma)); });
  const ref = mk({ dx: 0, dy: 0, angle: 0, scale: 1 });
  const cases = [
    [{ dx: 7.3, dy: -4.6, angle: 0, scale: 1 }, 'move', 1, 0, 1], [{ dx: -12, dy: 9.5, angle: 0, scale: 1 }, 'move', 0.6, 30, 1],
    [{ dx: 5, dy: -3, angle: 3.7, scale: 1 }, 'move+rotate', 1, 0, 1], [{ dx: -9, dy: 6, angle: -7, scale: 1 }, 'move+rotate', 0.7, 20, 1],
    [{ dx: 11, dy: 4, angle: 2.2, scale: 1 }, 'move+rotate', 1, 0, 1.6], [{ dx: 4, dy: 5, angle: 2, scale: 1.04 }, 'move+rotate+scale', 1, 0, 1],
  ];
  for (const [t, allow, g, b, gm] of cases) {
    const res = L.align([ref, mk(t, g, b, gm)], { allow })[1];
    near(res.dx, t.dx, 0.5, `${allow} dx (gain ${g}, gamma ${gm})`); near(res.dy, t.dy, 0.5, `${allow} dy`); near(res.angle, t.angle, 0.5, `${allow} angle`); near(res.scale, t.scale, 0.01, `${allow} scale`);
  }
  const t = { dx: 6.5, dy: -5, angle: 2.5, scale: 1 }, src = mk(t), res = L.align([ref, src], { allow: 'move+rotate' }), back = L.applyAlign({ name: 's', x: 0, y: 0, width: W, height: H, data: src.data, opacity: 1, visible: true, blend: 'normal' }, res[1]);
  let s = 0, n = 0; for (let y = 30; y < H - 30; y++) for (let x = 30; x < W - 30; x++) { const i = (y * W + x) * 4; s += Math.abs(back.data[i] - ref.data[i]); n++; }
  ok(s / n < 3.5 && isLayer(back), `applyAlign puts the picture back on the reference (mean error ${(s / n).toFixed(2)} levels)`);
  ok(back.data[(100 * W + 0) * 4 + 3] === 0 && back.data[(100 * W + W / 2) * 4 + 3] === 255, 'applyAlign leaves what comes in from outside the picture transparent');
  ok(res[0].dx === 0 && res[0].angle === 0 && res[0].scale === 1, 'the reference gets the identity transform');
  const three = L.align([ref, mk({ dx: 3, dy: 2, angle: 0, scale: 1 }), mk({ dx: -4, dy: 1, angle: 0, scale: 1 })], { reference: 1, allow: 'move' });
  near(three[0].dx, -3, 0.5, 'a different reference layer works (dx)'); near(three[2].dx, -7, 0.5, 'a different reference layer works (dx 2)');
  let m = ''; try { L.align([ref], {}); } catch (e) { m = e.message; } ok(/at least two/.test(m), 'one picture gives a friendly message: ' + m);
}

section('stacks');
{
  const F = detail(9), W = 300, H = 200;
  const orig = img(W, H, (x, y) => F(x * 1.3, y * 1.3).map(c => c + ((x * 7 + y * 13) % 17) * 1.5 + (((x >> 2) + (y >> 2)) & 1) * 20));
  const blurHalf = left => { const out = new Uint8ClampedArray(orig.data); for (let c = 0; c < 3; c++) { const ch = new Float32Array(W * H); for (let i = 0; i < W * H; i++) ch[i] = orig.data[i * 4 + c]; const b = gaussBuf(ch, W, H, 1, 3, 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x < W / 2) === left) out[(y * W + x) * 4 + c] = b[y * W + x]; } return { width: W, height: H, data: out }; };
  const A = blurHalf(true), B = blurHalf(false), fs = L.focusStack([A, B], {});
  for (const [nm, r] of [['left', [8, 0, W / 2 - 8, H]], ['right', [W / 2 + 8, 0, W - 8, H]]]) {
    const a = sharpness(A, ...r), b = sharpness(B, ...r), f = sharpness(fs, ...r), best = Math.max(a, b);
    ok(f > Math.min(a, b) * 1.3 && f >= best * 0.97, `focusStack ${nm} half: sharpness ${f.toFixed(1)} vs inputs ${a.toFixed(1)} / ${b.toFixed(1)}`);
  }
  ok(sharpness(fs) > sharpness(A) * 1.15 && sharpness(fs) > sharpness(B) * 1.15, `focusStack is measurably sharper over the whole picture than either input (${sharpness(fs).toFixed(1)} vs ${sharpness(A).toFixed(1)} / ${sharpness(B).toFixed(1)})`);
  ok(meanDiff(fs.data, orig.data) < 3, `focusStack is close to the all-sharp original (mean diff ${meanDiff(fs.data, orig.data).toFixed(2)})`);
  let seam = 0; for (let y = 5; y < H - 5; y++) { const i = (y * W + W / 2) * 4, j = (y * W + W / 2 - 4) * 4; seam = Math.max(seam, Math.abs(fs.data[i] - orig.data[i]), Math.abs(fs.data[j] - orig.data[j])); }
  ok(seam < 30, `no visible seam where the sharp halves meet (max error there ${seam.toFixed(0)})`);
  const g = e => img(W, H, (x, y) => { const i = (y * W + x) * 4; return [0, 1, 2].map(c => 255 * Math.pow(orig.data[i + c] / 255, e)); });
  const dark = g(1.9), bright = g(0.55), ef = L.exposureFusion([dark, bright], {});
  const dE = meanDiff(ef.data, orig.data);
  ok(dE < 9 && dE < meanDiff(dark.data, orig.data) * 0.5 && dE < meanDiff(bright.data, orig.data) * 0.5, `exposureFusion lands near the original (mean diff ${dE.toFixed(2)}; inputs ${meanDiff(dark.data, orig.data).toFixed(1)} / ${meanDiff(bright.data, orig.data).toFixed(1)})`);
  // median of five frames, an object in only one of them
  const bgf = img(80, 60, (x, y) => [40 + x, 90 + y, 150]), frames = [0, 1, 2, 3, 4].map(k => { const f = { width: 80, height: 60, data: new Uint8ClampedArray(bgf.data) }; for (let c = 0; c < f.data.length; c += 4) { f.data[c] += (k % 3) - 1; } if (k === 2) for (let y = 20; y < 40; y++) for (let x = 30; x < 50; x++) f.data.set([255, 0, 0, 255], (y * 80 + x) * 4); return f; });
  const med = L.stackMedian(frames), mean = L.stackMean(frames);
  ok(maxDiff(med.data, bgf.data) <= 1, `the median stack removes an object that is in one frame of five (max diff ${maxDiff(med.data, bgf.data)})`);
  ok(mean.data[(30 * 80 + 40) * 4] > 100, 'the mean stack keeps a ghost of it (which is why the median exists)');
  const noisy = [0, 1, 2, 3, 4, 5, 6, 7].map(k => { const r = (s => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)(k + 1); return img(60, 40, () => [100 + (r() - 0.5) * 60, 100 + (r() - 0.5) * 60, 100 + (r() - 0.5) * 60]); });
  const mn = L.stackMean(noisy); let sd0 = 0, sd1 = 0; for (let i = 0; i < 60 * 40; i++) { sd0 += (noisy[0].data[i * 4] - 100) ** 2; sd1 += (mn.data[i * 4] - 100) ** 2; }
  ok(Math.sqrt(sd1) < Math.sqrt(sd0) * 0.5, 'the mean of 8 noisy shots is much less noisy than one');
  let e1 = ''; try { L.focusStack([A, img(10, 10, () => [0, 0, 0])], {}); } catch (e) { e1 = e.message; } ok(/same size/.test(e1), 'different sizes give a friendly message: ' + e1);
  const seen = []; L.focusStack([A, B], { onProgress: f => seen.push(f) }); ok(seen.length > 2 && seen[seen.length - 1] === 1, 'progress is reported up to 1');
}

section('frames <-> layers');
{
  const W = 48, H = 36, mkFrame = k => ({ name: 'f' + k, x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, blend: 'normal', data: img(W, H, (x, y) => (x - 10 - k * 12) ** 2 + (y - 18) ** 2 < 100 ? [220, 40 + k * 60, 30] : [20, 30, 120]).data });
  const frames = [0, 1, 2].map(mkFrame), delays = [100, 250, 400];
  const gif = await L.layersToAnimation(frames, { format: 'gif', delays, loop: 0 });
  ok(gif instanceof Blob && gif.type === 'image/gif' && gif.size > 100, `GIF written (${gif.size} bytes)`);
  const head = new Uint8Array(await gif.slice(0, 6).arrayBuffer()); ok(String.fromCharCode(...head) === 'GIF89a', 'GIF89a header');
  const back = await L.framesToLayers(gif, 'gif');
  ok(back.layers.length === 3 && back.layers.every(isLayer), `GIF: 3 frames read back (${back.layers.length}) by ${back.decoder}`);
  ok(JSON.stringify(back.delays) === JSON.stringify([100, 250, 400]), 'GIF: delays round trip ' + JSON.stringify(back.delays));
  let worst = 0; back.layers.forEach((l, k) => { worst = Math.max(worst, meanDiff(l.data, frames[k].data)); });
  ok(worst < 3 && back.layers.every((l, k) => l.width === W && l.height === H), `GIF: frames come back with small colour error (mean ${worst.toFixed(2)})`);
  const tr = frames.map((f, k) => { const d = new Uint8ClampedArray(f.data); for (let y = 0; y < H; y++) for (let x = 0; x < 10 + k; x++) d[(y * W + x) * 4 + 3] = 0; return { ...f, data: d }; });
  const gif2 = await L.layersToAnimation(tr, { format: 'gif', delays: 120 }), back2 = await L.framesToLayers(gif2, 'gif');
  ok(back2.layers.length === 3 && back2.layers.every((l, k) => l.data[3] === 0 && l.data[((5 * W) + 20) * 4 + 3] === 255), 'GIF with transparent pixels: transparency kept in every frame');
  const once = new Uint8Array(await (await L.layersToAnimation(frames, { format: 'gif', loop: 1 })).arrayBuffer()); ok(!String.fromCharCode(...once).includes('NETSCAPE'), 'loop:1 writes no looping block (plays once)');
  const apng = await L.layersToAnimation(frames, { format: 'apng', delays, loop: 0 });
  ok(apng.size > 100, `APNG written (${apng.size} bytes)`);
  const ab = await L.framesToLayers(apng, 'apng');
  ok(ab.layers.length === 3 && JSON.stringify(ab.delays) === JSON.stringify(delays), `APNG: 3 frames and delays round trip (${JSON.stringify(ab.delays)})`);
  ok(ab.layers.every((l, k) => maxDiff(l.data, frames[k].data) === 0), 'APNG: every frame is pixel-exact');
  ok(ab.decoder.includes('PNG'), 'APNG: decoder reported: ' + ab.decoder);
  // an APNG whose frames are only the changed rectangle, with dispose = background (made by hand): exercises the compositing
  const { composeApng } = await import('./apng.mjs?v=ba8efa12');
  const rect = (x, y, w, h, c, dispose, blend) => ({ x, y, width: w, height: h, dispose, blend, delayMs: 50, data: new Uint8ClampedArray(w * h * 4).map((_, i) => i % 4 === 3 ? 255 : c[i % 4]) });
  const comp = composeApng({ width: 10, height: 10, frames: [rect(0, 0, 10, 10, [10, 10, 10], 0, 0), rect(2, 2, 4, 4, [200, 0, 0], 1, 0), rect(5, 5, 3, 3, [0, 200, 0], 2, 0), rect(0, 0, 2, 2, [0, 0, 200], 0, 0)] });
  const at = (k, x, y) => Array.from(comp[k].slice((y * 10 + x) * 4, (y * 10 + x) * 4 + 3)).join();
  ok(at(1, 3, 3) === '200,0,0' && at(2, 3, 3) === '0,0,0' && at(2, 6, 6) === '0,200,0' && at(3, 6, 6) === '10,10,10' && at(3, 0, 0) === '0,0,200', 'APNG compositing: dispose-to-background and dispose-to-previous are applied');
  const still = await L.framesToLayers(await L.layersToAnimation([frames[0]], { format: 'apng' }), 'png'); ok(still.layers.length === 1 && still.notes.length >= 1, 'a one-frame PNG opens as one layer with a note: ' + still.notes.join(' '));
  let msg = ''; try { await L.framesToLayers(new Uint8Array([1, 2, 3, 4]), 'bin'); } catch (e) { msg = e.message; } ok(/not an animated/.test(msg), 'a non-picture gives a friendly message: ' + msg);
  let msg2 = ''; try { await L.layersToAnimation([], { format: 'gif' }); } catch (e) { msg2 = e.message; } ok(/no visible layers/.test(msg2), 'no layers gives a friendly message: ' + msg2);
  const hid = await L.layersToAnimation([frames[0], { ...frames[1], visible: false }, frames[2]], { format: 'apng' }); ok((await L.framesToLayers(hid, 'png')).layers.length === 2, 'hidden layers are not frames');
  const big = [0, 1].map(k => ({ name: 'o', x: k * 10, y: k * 5, width: 20, height: 20, opacity: 1, visible: true, blend: 'normal', data: new Uint8ClampedArray(20 * 20 * 4).fill(200) }));
  const ob = await L.framesToLayers(await L.layersToAnimation(big, { format: 'apng' }), 'png'); ok(ob.layers[0].width === 30 && ob.layers[0].height === 25, 'layers at different places make frames the size of all of them together');
}

section('exportLayers');
{
  const mk = (name, w, h, c) => ({ name, x: 3, y: 4, width: w, height: h, opacity: 1, visible: true, blend: 'normal', data: img(w, h, () => c).data });
  const edge = mk('Edge: <a>/b?', 12, 8, [10, 20, 30]); for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) if (x < 3 || x > 8 || y < 2) edge.data[(y * 12 + x) * 4 + 3] = 0;
  const layers = [mk('Background', 16, 10, [255, 0, 0, 255]), mk('Background', 6, 6, [0, 255, 0, 255]), edge, mk('', 4, 4, [1, 2, 3, 255]), mk('../../etc/passwd', 4, 4, [9, 9, 9, 255])];
  const z = await L.exportLayers(layers, {});
  const dir = await readDirectory(z), names = [...dir.byName.keys()];
  ok(names.length === 5 && names.join() === ['01_Background.png', '02_Background.png', '03_Edge-a-b.png', '04_layer-4.png', '05_etc-passwd.png'].join(), 'zip lists numbered, safe file names: ' + names.join(' '));
  ok(names.every(n => /^[0-9]{2}_[A-Za-z0-9._-]+\.png$/.test(n) && !n.includes('..')), 'no path tricks or odd characters in the names');
  let allOk = true; for (let i = 0; i < 5; i++) { const png = decodePngNode(await readEntry(dir, names[i])); if (png.width !== layers[i].width || png.height !== layers[i].height || maxDiff(png.data, layers[i].data) !== 0) allOk = false; }
  ok(allOk, 'each PNG decodes to exactly its layer');
  const zt = await L.exportLayers(layers, { trim: true, names: ['one', 'two', null] }), dt = await readDirectory(zt), nt = [...dt.byName.keys()];
  ok(nt[0] === '01_one.png' && nt[1] === '02_two.png' && nt[2] === '03_Edge-a-b.png', 'names option renames layers: ' + nt.join(' '));
  const pt = decodePngNode(await readEntry(dt, nt[2])); ok(pt.width === 6 && pt.height === 6, `trim crops to the visible part (${pt.width}x${pt.height})`);
  const many = Array.from({ length: 120 }, (_, i) => mk('L', 2, 2, [i, 0, 0, 255])), zm = await readDirectory(await L.exportLayers(many, {})); ok(zm.byName.has('001_L.png') && zm.byName.has('120_L.png'), 'numbers are padded to the layer count');
  let m = ''; try { await L.exportLayers([], {}); } catch (e) { m = e.message; } ok(/no layers/.test(m), 'no layers gives a friendly message: ' + m);
}

section('library surface');
{
  const names = ['separateColors', 'separateTones', 'separateObjects', 'separateTiles', 'decompose', 'compose', 'extractSubject', 'decontaminate', 'colorRange', 'align', 'applyAlign', 'focusStack', 'exposureFusion', 'stackMedian', 'stackMean', 'framesToLayers', 'layersToAnimation', 'exportLayers'];
  ok(names.every(n => typeof L[n] === 'function'), 'every promised function is exported');
  ok(L.OPERATIONS.length >= 17 && L.OPERATIONS.every(o => o.id && o.name && o.group), 'OPERATIONS lists menu entries');
  ok(names.filter(n => n in L).every(n => L.OPERATIONS.some(o => o.id === n) || n === 'applyAlign'), 'every function is described in OPERATIONS');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
