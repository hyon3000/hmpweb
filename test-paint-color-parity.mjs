// Paint reuses HMP's picture adjustments; the still-picture colour code moved into hmp-video-color.js (HMPVideoColor.still)
// and the three old copies (writeRasterPNG and imageBlob in hmp-page-main.js, fxPlan/applyFx in hmp-convert-img.js) now call
// it. This test proves the shared code gives exactly what the old inline code gave, and that Paint's adjustments give
// exactly what HMPEditorFx.process gives.  Run: node test-paint-color-parity.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL', msg); } };

vm.runInThisContext(fs.readFileSync(path.join(here, 'hmp-video-color.js'), 'utf8'));
vm.runInThisContext(fs.readFileSync(path.join(here, 'hmp-editor-fx.js'), 'utf8'));
const S = globalThis.HMPVideoColor.still, L = globalThis.HMPEditorFx;
check(S && typeof S.css === 'function', 'HMPVideoColor.still exists');

// 1. CSS stages: the old template of index_dev.html (HMPImageFxCss) and of the three copies.
const oldCss = v => `brightness(${v.brightness / 100}) contrast(${v.contrast / 100}) saturate(${v.saturation / 100}) hue-rotate(${v.hue}deg)`;
const oldNeeds = fx => fx.brightness !== 100 || fx.contrast !== 100 || fx.saturation !== 100 || fx.hue !== 0;
let seed = 99;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
let cssSame = 0, needSame = 0, N = 2000;
for (let k = 0; k < N; k++) {
  const v = { brightness: Math.round(rnd() * 200), contrast: Math.round(rnd() * 200), saturation: Math.round(rnd() * 200), hue: Math.round(rnd() * 360 - 180), gamma: 1 };
  if (k % 7 === 0) v.brightness = 100;
  if (k % 11 === 0) Object.assign(v, { brightness: 100, contrast: 100, saturation: 100, hue: 0 });
  if (S.css(v) === oldCss(v)) cssSame++;
  if (S.needsCss(v) === oldNeeds(v)) needSame++;
}
check(cssSame === N, `css string equals the old one (${cssSame}/${N})`);
check(needSame === N, `needsCss equals the old condition (${needSame}/${N})`);

// 2. Gamma: old per-pixel formula (writeRasterPNG / imageBlob) and old LUT (converter) against the shared table.
const gammas = [0, 0.005, 0.01, 0.2, 0.25, 0.5, 0.75, 0.95, 1, 1.05, 1.5, 2, 2.2, 2.5, 3];
for (let g = 0.2; g <= 3.0001; g += 0.05) gammas.push(+g.toFixed(2));
for (let k = 0; k < 50; k++) gammas.push(0.2 + rnd() * 2.8);
let tableSame = 0, convSame = 0, nullSame = 0;
for (const gamma of gammas) {
  // old writeRasterPNG: gamma=1/Math.max(.01,fx.gamma??1); pixels[i+c]=255*Math.pow(pixels[i+c]/255,gamma) in Uint8ClampedArray
  const old = new Uint8ClampedArray(256 * 4), gOld = 1 / Math.max(.01, gamma ?? 1);
  for (let i = 0; i < 256; i++) old.set([i, 255 - i, (i * 7) & 255, 200], i * 4);
  const shared = Uint8ClampedArray.from(old);
  if (gOld !== 1) for (let i = 0; i < old.length; i += 4) for (let c = 0; c < 3; c++) old[i + c] = 255 * Math.pow(old[i + c] / 255, gOld);
  const lut = S.gammaTable(gamma);
  if ((lut === null) === (gOld === 1)) nullSame++;
  if (lut) S.applyTable(shared, lut);
  if (old.every((x, i) => x === shared[i])) tableSame++;
  // old converter LUT: lut[i] = 255 * Math.pow(i / 255, plan.gamma)
  const convLut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) convLut[i] = 255 * Math.pow(i / 255, gOld);
  if (!lut ? gOld === 1 : convLut.every((x, i) => x === lut[i])) convSame++;
}
check(tableSame === gammas.length, `gamma table equals the old per-pixel formula (${tableSame}/${gammas.length})`);
check(convSame === gammas.length, `gamma table equals the old converter table (${convSame}/${gammas.length})`);
check(nullSame === gammas.length, `no table exactly when the old code skipped gamma (${nullSame}/${gammas.length})`);

// 3. apply() without canvas filters only runs gamma when the CSS stages are neutral (no document needed).
{
  const px = new Uint8ClampedArray(64 * 4).map((_, i) => (i * 37) & 255), ref = Uint8ClampedArray.from(px);
  S.apply(px, 8, 8, { brightness: 100, contrast: 100, saturation: 100, hue: 0, gamma: 1.8 });
  const lut = S.gammaTable(1.8); S.applyTable(ref, lut);
  check(px.every((x, i) => x === ref[i]), 'apply() with only gamma equals the table');
  let threw = false;
  try { S.apply(new Uint8ClampedArray(16), 2, 2, { brightness: 120, contrast: 100, saturation: 100, hue: 0, gamma: 1 }); } catch (e) { threw = e.message === S.NO_FILTER; }
  check(threw, 'apply() without canvas filters throws the old friendly message when no fallback is allowed');
  // the arithmetic fallback (Paint only): neutral values leave pixels alone, brightness 50% halves
  const q = new Uint8ClampedArray([200, 100, 50, 255, 0, 0, 0, 0]);
  S.apply(q, 2, 1, { brightness: 50, contrast: 100, saturation: 100, hue: 0, gamma: 1 }, {}, true);
  check(Math.abs(q[0] - 100) <= 1 && Math.abs(q[1] - 50) <= 1 && Math.abs(q[2] - 25) <= 1 && q[3] === 255, 'fallback brightness 50% halves the colour ' + [...q.slice(0, 4)]);
  const gq = new Uint8ClampedArray([200, 100, 50, 255]);
  S.apply(gq, 1, 1, { brightness: 100, contrast: 100, saturation: 0, hue: 0, gamma: 1 }, {}, true);
  check(Math.abs(gq[0] - gq[1]) <= 1 && Math.abs(gq[1] - gq[2]) <= 1, 'fallback saturation 0 gives grey ' + [...gq.slice(0, 3)]);
  const hq = new Uint8ClampedArray([255, 0, 0, 255]);
  S.apply(hq, 1, 1, { brightness: 100, contrast: 100, saturation: 100, hue: 120, gamma: 1 }, {}, true);
  check(hq[1] > hq[0] && hq[1] > hq[2], 'fallback hue 120 turns red towards green ' + [...hq.slice(0, 3)]);
}

// 4. Paint's adjustments = HMPEditorFx.process with the same parameters, pixel for pixel.
const adjust = await import('./visual-viewers/paint/paint-adjust.mjs?v=f7dce328');
const list = adjust.hmpList();
check(list.length >= 18 && list.every(a => a.available), `HMP adjustments listed and available (${list.length})`);
const W = 37, H = 23;
const picture = () => { const d = new Uint8ClampedArray(W * H * 4); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) d.set([(i * 7) & 255, (j * 11) & 255, ((i + j) * 5) & 255, (i * j) % 3 ? 255 : 128], (j * W + i) * 4); return { width: W, height: H, data: d }; };
let looksSame = 0, looksTotal = 0;
for (const meta of list.filter(a => a.kind === 'look')) {
  const tries = meta.id === 'hmp:look' ? meta.params[0].choices.map(([id]) => ({ preset: id })) : meta.id === 'hmp:curves' ? L.CURVES.filter(([id]) => id !== 'none').map(([, , pts]) => ({ curve: pts })) : [adjust.defaultsOf(meta), Object.fromEntries(meta.params.filter(p => p.type === 'int' || p.type === 'number').map(p => [p.key, p.min + (p.max - p.min) * 0.3]))];
  for (const params of tries) {
    looksTotal++;
    const a = picture(), b = picture();
    adjust.runHmp(meta, a, params);
    let look;
    if (meta.id === 'hmp:look') look = L.applyPreset(params.preset);
    else if (meta.id === 'hmp:curves') look = { curve: adjust.normCurve(params.curve) };
    else if (meta.id === 'hmp:chroma-key') look = { key: params.key || 'green', keyTolerance: params.keyTolerance, keySpill: params.keySpill };
    else look = { ...adjust.defaultsOf(meta), ...params };
    const fp = L.params(look); fp.mirror = false; fp.flip = false;
    if (L.active(fp)) L.process(b, W, H, fp);
    const same = a.data.every((x, i) => x === b.data[i]);
    const changed = a.data.some((x, i) => x !== picture().data[i]);
    const neutral = !L.active(fp); // e.g. exposure 0: nothing to change
    if (same && (changed || neutral || meta.id === 'hmp:chroma-key')) looksSame++; else console.log('  differs or unchanged:', meta.id, JSON.stringify(params).slice(0, 80), 'same', same, 'changed', changed);
  }
}
check(looksSame === looksTotal, `Paint looks equal HMPEditorFx.process and change the picture (${looksSame}/${looksTotal})`);
// release() frees the scratch buffers and processing still gives the same pixels afterwards
{
  const meta = list.find(a => a.id === 'hmp:blur'), a = picture(), b = picture();
  adjust.runHmp(meta, a, { blur: 5 }); L.release(); adjust.runHmp(meta, b, { blur: 5 });
  check(a.data.every((x, i) => x === b.data[i]), 'HMPEditorFx.release() keeps results identical');
}
// soft-mask blending
{
  const o = picture(), a = picture(); for (let i = 0; i < a.data.length; i++) a.data[i] = 255 - a.data[i];
  const m = new Uint8Array(W * H); m[0] = 255; m[1] = 128;
  adjust.blendByMask(o, a, m);
  check(a.data[0] === 255 - o.data[0] && a.data[8] === o.data[8] && Math.abs(a.data[4] - (o.data[4] + (255 - 2 * o.data[4]) * 128 / 255)) <= 1, 'adjustment limited by a soft selection');
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
