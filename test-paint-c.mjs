// Paint group C (non-destructive editing, visual-viewers/paint/ext/live): the parts that need no browser.
// - adjustment kinds and live filters: colour filters really change each pixel on its own (the screen and the live filters
//   redo only the changed part, which is only right for those); mixing (blend, opacity, mask); filter chains, the part of a
//   chain, filter masks that follow the layer; unknown filters are skipped
// - smart objects: the transform for a moved layer, Float settings from a matrix and back, lossless scale down and up,
//   a flipped picture as a flipped transform, a smart object made of several layers
// - .hmpaint project files: every kind of layer and document data written and read back exactly, data of a newer Paint
//   kept unchanged, damaged files give a friendly message
// - snapshots kept per document
// Synthetic data only.  Run: node test-paint-c.mjs
import { setCodecs } from './visual-viewers/paint/io/codec.mjs?v=582f2b55';
import { decodePngNode } from './tests/png-node.mjs';
import * as fx from './visual-viewers/paint/fx/index.mjs?v=de288e9c';
import { createLayer } from './visual-viewers/paint/paint-doc.mjs?v=87b894ff';
import { chain, translate, scaling, skewing, rotation, flipH as geomFlipH } from './visual-viewers/paint/paint-geom.mjs?v=30277c2e';
import { mixResult, diffBox, unite, historyKey, copyImage, cutImage, loadRunner } from './visual-viewers/paint/ext/live/common.mjs?v=983fb691';
import { KINDS, resolveKind, kindRunner, defaultParams } from './visual-viewers/paint/ext/live/adjust-kinds.mjs?v=cac34fbf';
import { runChainSync, maskAt, pointFilter, activeFilters } from './visual-viewers/paint/ext/live/live-render.mjs?v=5a8b5697';
import { effective, floatParams, renderSmart, contentImage } from './visual-viewers/paint/ext/live/smart.mjs?v=dd2345c0';
import { writeProject, readProject, MIME, KEPT } from './visual-viewers/paint/ext/live/hmpaint-io.mjs?v=5096d1f6';
import { snapshotsOf, setSnapshots } from './visual-viewers/paint/ext/live/snapshots.mjs?v=30a4bfda';
import { readDirectory } from './visual-viewers/doc-edit-zip.mjs?v=677f8fd7';

setCodecs({ decodePng: decodePngNode }); // (PNG writing is the real HMPStreamPNG)
let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL', msg); } };
const maxDiff = (a, b) => { if (a.length !== b.length) return Infinity; let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i])); return d; };
const picture = (w, h, seed = 1) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const x = i % w, y = (i / w) | 0; d[i * 4] = (x * 7 + seed * 13) % 256; d[i * 4 + 1] = (y * 9 + x * 3) % 256; d[i * 4 + 2] = (x * y + seed) % 256; d[i * 4 + 3] = 255; } return { width: w, height: h, data: d }; };
const app = {}; // the parts of Paint the runners look at (none needed for library filters)
const list = fx.list().map(m => ({ ...m, source: 'fx' }));
const byId = id => list.find(e => e.id === id);
const midParams = e => { const P = {}; for (const p of e.params || []) P[p.key] = (p.type === 'number' || p.type === 'int') && p.max > p.min ? (p.type === 'int' ? Math.round(p.min + (p.max - p.min) * 0.7) : p.min + (p.max - p.min) * 0.7) : p.default && typeof p.default === 'object' ? JSON.parse(JSON.stringify(p.default)) : p.default; return P; };

/* ---------- colour filters are per pixel (what the partial redraws rely on) ---------- */
{
  const img = picture(61, 47, 3); for (let i = 0; i < 61 * 47; i++) img.data[i * 4 + 3] = 100 + (i % 156);
  let n = 0;
  for (const e of list) {
    if (!pointFilter(e)) continue;
    const f = await fx.get(e.id), P = midParams(e);
    const full = f.apply(copyImage(img), P, {}), part = f.apply(cutImage(img, 10, 7, 23, 19), P, {});
    check(maxDiff(cutImage(full, 10, 7, 23, 19).data, part.data) === 0, `${e.id}: a part of the picture changes as in the whole (per-pixel filter)`); n++;
  }
  check(n >= 10, `colour filters checked: ${n}`);
  check(!pointFilter(byId('gaussian-blur')) && !pointFilter(byId('dehaze')) && !pointFilter(byId('auto-levels')), 'blur, dehaze and auto levels are not treated as per-pixel');
}

/* ---------- adjustment kinds ---------- */
{
  const img = picture(40, 30, 5);
  const kinds = KINDS.filter(Boolean);
  check(kinds.length >= 16, `adjustment kinds in the menu: ${kinds.length}`);
  for (const k of kinds) {
    const r = resolveKind(k.kind, list);
    if (!r) { check(k.kind === 'selective-color' || k.kind === 'lookup' || String(k.effect || '').startsWith('hmp:'), `${k.kind}: unavailable only when its code is not on this page (HMP adjustments, group E, looks)`); continue; }
    for (const e of r.effects) await loadRunner(app, e);
    const run = kindRunner(app, r, defaultParams(r.params));
    const out = run(copyImage(img));
    check(out && out.width === 40 && out.height === 30, `${k.kind}: runs on the picture`);
    let alpha = true; for (let i = 3; i < out.data.length; i += 4) if (out.data[i] !== 255) { alpha = false; break; }
    check(alpha, `${k.kind}: keeps the picture's transparency`);
  }
  const lookup = resolveKind('lookup', list);
  check(lookup && lookup.params.some(p => p.key === 'cube'), 'colour lookup offers a .cube file (library LUT)');
}

/* ---------- mixing ---------- */
{
  const a = { width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255]) };
  const b = { width: 2, height: 1, data: new Uint8ClampedArray([200, 200, 200, 255, 0, 0, 0, 255]) };
  check(mixResult(a, b) === b, 'full opacity, normal: the filtered picture itself');
  const half = mixResult(a, b, { opacity: 0.5 });
  check(Math.abs(half.data[0] - 100) <= 1 && Math.abs(half.data[4] - 50) <= 1 && a.data[0] === 0, 'opacity 50 %: half way, the input is not changed');
  const masked = mixResult(a, b, { mask: new Uint8Array([255, 0]) });
  check(masked.data[0] === 200 && masked.data[4] === 100, 'a mask limits the filter');
  const mul = mixResult({ width: 1, height: 1, data: new Uint8ClampedArray([200, 100, 50, 255]) }, { width: 1, height: 1, data: new Uint8ClampedArray([128, 128, 128, 255]) }, { blend: 'multiply' });
  check(Math.abs(mul.data[0] - 100) <= 1 && Math.abs(mul.data[1] - 50) <= 1, 'blend mode multiply');
}

/* ---------- live filter chains ---------- */
{
  for (const id of ['posterize', 'threshold', 'gaussian-blur', 'levels']) await loadRunner(app, byId(id));
  const L = { x: 10, y: 5, width: 30, height: 20, data: picture(30, 20, 7).data };
  const post = { id: 'posterize', name: 'Posterize', params: { levels: 3 }, on: true, blend: 'normal', opacity: 1 };
  const blur = { id: 'gaussian-blur', name: 'Blur', params: { radius: 2 }, on: true, blend: 'normal', opacity: 1 };
  const out = runChainSync(app, L, [post], list);
  const ref = (await fx.get('posterize')).apply(copyImage(L), { levels: 3 }, {});
  check(out && out.x === 10 && out.y === 5 && maxDiff(out.data, ref.data) === 0, 'one filter: the same as applying it');
  const two = runChainSync(app, L, [post, blur], list);
  const ref2 = (await fx.get('gaussian-blur')).apply(ref, { radius: 2 }, {});
  check(two && two.width >= 30 && two.height >= 20, 'a blur gets room round the layer');
  const inner = cutImage({ width: two.width, height: two.height, data: two.data }, 10 - two.x, 5 - two.y, 30, 20);
  check(maxDiff(cutImage(inner, 4, 4, 22, 12).data, cutImage(ref2, 4, 4, 22, 12).data) <= 2, 'two filters run in order (posterize, then blur)');
  const part = runChainSync(app, L, [post], list, { region: { x: 15, y: 8, w: 9, h: 7 } });
  check(part && maxDiff(part.data, cutImage(ref, 5, 3, 9, 7).data) === 0, 'a part of the chain (colour filters) equals that part of the whole');
  check(maxDiff(runChainSync(app, L, [{ id: 'not-an-effect', params: {}, on: true }, post], list).data, ref.data) === 0, 'a filter this Paint does not have is skipped');
  check(activeFilters({ ext: { live: { filters: [post, { ...blur, on: false }] } } }).length === 1, 'a filter that is turned off is not run');
  const half = runChainSync(app, L, [{ ...post, opacity: 0.5 }], list), mid = (L.data[0] + ref.data[0]) / 2;
  check(Math.abs(half.data[0] - mid) <= 1, 'filter opacity 50 %');
  // filter mask: in picture pixels; it follows the layer when the layer moves (same size)
  const mask = { x: 10, y: 5, width: 30, height: 20, data: new Uint8Array(600) }; for (let y = 0; y < 20; y++) for (let x = 0; x < 15; x++) mask.data[y * 30 + x] = 255;
  const withMask = runChainSync(app, L, [{ ...post, mask }], list, { anchor: { x: 10, y: 5, w: 30, h: 20 } });
  check(withMask.data[0] === ref.data[0] && withMask.data[(0 * 30 + 20) * 4] === L.data[(0 * 30 + 20) * 4], 'a filter mask: only the left half changes');
  const moved = { ...L, x: 40, y: 25 };
  const m2 = maskAt({ mask }, moved, { x: 10, y: 5, w: 30, h: 20 });
  check(m2.x === 40 && m2.y === 25, 'the filter mask moves with its layer');
  const grown = { ...L, width: 31 };
  check(maskAt({ mask }, grown, { x: 10, y: 5, w: 30, h: 20 }).x === 10, 'a layer that changed size keeps the mask where it was');
}

/* ---------- small helpers ---------- */
{
  const a = new Uint32Array(50), b = new Uint32Array(50); b[23] = 5; b[37] = 1;
  const box = diffBox(a, b, 10, 5);
  check(box && box.x === 3 && box.y === 2 && box.w === 5 && box.h === 2, 'diffBox finds the changed rectangle');
  check(diffBox(a, a, 10, 5) === null, 'no change: no rectangle');
  check(JSON.stringify(unite({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 1, w: 1, h: 4 })) === JSON.stringify({ x: 0, y: 0, w: 6, h: 5 }), 'unite');
  const s1 = {}, s2 = {}, h = { index: 1, steps: [s1] };
  const k1 = historyKey(h); h.steps.push(s2); h.index = 2;
  check(k1 !== historyKey(h), 'the history key changes with each step');
}

/* ---------- smart objects ---------- */
{
  const content = { width: 40, height: 30, layers: [createLayer(40, 30, { name: 'c', data: picture(40, 30, 9).data })] };
  const S = { content, m: translate(20, 10), quad: null, at: { x: 20, y: 10 } };
  const l = { x: 25, y: 13, width: 40, height: 30, ext: { type: 'smart', smart: S } };
  check(effective(l).m[4] === 25 && effective(l).m[5] === 13, 'a moved smart object: the transform moves with it');
  // Float settings from a matrix and back
  let worst = 0;
  for (const [sx, sy, skx, ang] of [[0.5, 0.5, 0, 0], [1.3, 0.7, 12, 33], [-1, 1, 0, 90], [0.25, -2, -20, -151]]) {
    const m = chain(translate(-20, -15), scaling(sx, sy), skewing(skx, 0), rotation(ang), translate(70, 40));
    const p = floatParams(m, 40, 30), back = chain(translate(-20, -15), scaling(p.sx, p.sy), skewing(p.skx, p.sky), rotation(p.angle), translate(p.cx, p.cy));
    worst = Math.max(worst, ...m.map((v, i) => Math.abs(v - back[i])));
  }
  check(worst < 1e-9, 'Float settings from a matrix give the same matrix back (' + worst.toExponential(1) + ')');
  // lossless: made small, then back to the original size, from the original
  const small = { ...S, m: chain(translate(-20, -15), scaling(0.25), translate(40, 25)), at: { x: 0, y: 0 } };
  const r1 = renderSmart(null, { x: 0, y: 0 }, small);
  check(r1.img.width <= 11 && r1.img.height <= 9, 'scaled to 25 %');
  const back = { ...S, m: chain(translate(-20, -15), scaling(1), translate(40, 25)), at: { x: 0, y: 0 } };
  const r2 = renderSmart(null, { x: 0, y: 0 }, back);
  check(r2.x === 20 && r2.y === 10 && maxDiff(r2.img.data, content.layers[0].data) === 0, 'back to 100 %: exactly the original pixels (nothing lost)');
  // a whole-picture flip is a flipped transform
  const W = 100, turned = { ...S, m: chain(translate(-20, -15), rotation(30), translate(50, 40)), at: { x: 0, y: 0 } };
  const a = renderSmart(null, { x: 0, y: 0 }, turned), flipped = { ...turned, m: chain(turned.m, [-1, 0, 0, 1, W, 0]) };
  const b = renderSmart(null, { x: 0, y: 0 }, flipped), fa = geomFlipH(a.img);
  check(b.x === W - a.x - a.img.width && maxDiff(b.img.data, fa.data) <= 2, 'Flip horizontal of the picture = the flipped transform of the original');
  // several layers (no browser: Paint's plain flatten)
  const two = { width: 4, height: 2, layers: [createLayer(4, 2, { name: 'a', data: new Uint8ClampedArray(32).fill(255) }), Object.assign(createLayer(2, 2, { name: 'b', x: 2, data: new Uint8ClampedArray(16).map((v, i) => i % 4 === 3 ? 255 : 0) }), { opacity: 1 })] };
  const ci = contentImage(null, two);
  check(ci.width === 4 && ci.data[0] === 255 && ci.data[2 * 4] === 0, 'a smart object of several layers shows them drawn together');
}

/* ---------- .hmpaint project files ---------- */
const sameValue = (a, b, path = '') => {
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return a?.constructor === b?.constructor && a.length === b.length && maxDiff(a, b) === 0 ? null : path + ' (binary)';
  if (a instanceof ArrayBuffer) return b instanceof ArrayBuffer && maxDiff(new Uint8Array(a), new Uint8Array(b)) === 0 ? null : path;
  if (a instanceof Map) return b instanceof Map ? sameValue([...a], [...b], path) : path;
  if (a instanceof Set) return b instanceof Set ? sameValue([...a], [...b], path) : path;
  if (a instanceof Date) return b instanceof Date && +a === +b ? null : path;
  if (typeof a === 'number' && Number.isNaN(a)) return Number.isNaN(b) ? null : path;
  if (a === null || typeof a !== 'object') return Object.is(a, b) ? null : path + ` (${String(a)} / ${String(b)})`;
  if (Array.isArray(a) !== Array.isArray(b) || !b || typeof b !== 'object') return path + ' (type)';
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some(k => !kb.includes(k))) return path + ' (keys ' + ka.join(',') + ' / ' + kb.join(',') + ')';
  for (const k of ka) { const r = sameValue(a[k], b[k], path + '.' + k); if (r) return r; }
  return null;
};
{
  const W = 64, H = 48, lay = (name, w, h, seed, extra = {}) => Object.assign(createLayer(w, h, { name, data: picture(w, h, seed).data }), extra);
  const mask = (w, h, bg = 0) => ({ x: 3, y: 2, width: w, height: h, data: new Uint8Array(w * h).map((v, i) => (i * 7) % 256), background: bg, enabled: true });
  const low = lay('low alpha', W, H, 2); for (let i = 3; i < low.data.length; i += 4) low.data[i] = 1 + (i % 5); // colours under nearly no alpha
  const inner = lay('inside', 20, 16, 11, { text: { content: 'Hi', x: 2, y: 3, size: 12, font: 'Arial', color: [1, 2, 3, 255], path: { points: [[0, 0], [5, 5]] } } });
  const nested = { type: 'smart', smart: { content: { width: 8, height: 8, resolution: 72, layers: [lay('deep', 8, 8, 4)] }, m: [1, 0, 0, 1, 1, 1], quad: null, at: { x: 1, y: 1 } } };
  const doc = {
    width: W, height: H, resolution: 150,
    layers: [
      lay('Background', W, H, 1, { locked: true }),
      low,
      lay('masked', 30, 20, 3, { x: 5, y: 6, mask: mask(30, 20, 255), blend: 'multiply', opacity: 0.4, visible: false, group: ['Folder', 'Inner'], lockAlpha: true, lockPixels: true, lockPosition: true, fill: 0.5, link: 'L1' }),
      lay('styled', 10, 10, 5, { styles: { shadow: { on: true, color: [0, 0, 0, 128], x: 3, y: 4, blur: 5 }, stroke: { on: false } }, clip: true, hi16: new Uint16Array([1, 65535, 300, 7]) }),
      lay('text', 12, 8, 6, { text: { content: '안녕 text', x: 1, y: 2, size: 16, font: 'Noto Sans KR', bold: true, warp: { style: 'arc', bend: 30 } } }),
      lay('shape', 9, 9, 7, { shape: { id: 'polygon', p: [[1, 1], [8, 2], [4, 8]], closed: true, outline: 'fg', fillMode: 'solid' } }),
      Object.assign(createLayer(1, 1, { name: 'Curves 1' }), { mask: { x: 0, y: 0, width: W, height: H, data: new Uint8Array(W * H).fill(255), background: 255, enabled: false }, ext: { type: 'adjust', adjust: { kind: 'curves', params: { points: [[0, 0], [128, 160], [255, 255]], channel: 'rgb' } } } }),
      lay('live', 16, 16, 8, { ext: { type: 'live', live: { filters: [{ id: 'gaussian-blur', name: 'Blur', params: { radius: 3 }, on: true, blend: 'screen', opacity: 0.7, mask: { x: 0, y: 0, width: 16, height: 16, data: new Uint8Array(256).fill(9) } }, { id: 'from-the-future', name: '?', params: { q: [1, { z: null }] }, on: false }], anchor: { x: 0, y: 0, w: 16, h: 16 } } } }),
      lay('Smart object', 20, 16, 10, { x: 7, y: 9, ext: { type: 'smart', smart: { content: { width: 20, height: 16, resolution: 150, layers: [inner, Object.assign(lay('nested', 8, 8, 12), { ext: nested })] }, m: [0.5, 0.1, -0.1, 0.5, 7, 9], quad: [[7, 9], [20, 9], [21, 20], [6, 22]], at: { x: 7, y: 9 } }, live: { filters: [], anchor: null } } }),
      lay('future layer', 4, 4, 13, { futureThing: { a: [1, 2, { b: new Float32Array([0.5, -1.25]) }], when: new Date(1700000000000), tags: new Set(['x', 'y']), map: new Map([['k', 1]]), $odd: '$png', nan: NaN, inf: -Infinity, none: undefined } }),
    ],
    ext: { colourMode: 'rgb', future: { list: [new Int16Array([-3, 4])], deep: { x: 1 } } },
    channels: [{ name: 'Selection 1', mask: { width: W, height: H, data: new Uint8Array(W * H).map((v, i) => i % 256) } }],
  };
  const snap = [{ name: 'Before', time: 1700000000001, doc: { width: W, height: H, resolution: 150, layers: [lay('old', W, H, 20)], ext: { colourMode: 'rgb' } } }];
  const project = { doc, active: 4, paths: [{ name: 'Path 1', closed: true, points: [{ x: 1, y: 2, in: [0, 1], out: [2, 3] }] }], guides: [{ axis: 'x', pos: 10 }, { axis: 'y', pos: 20.5 }], snapshots: snap, extra: { newerThing: { v: 2, data: new Uint8Array([9, 8, 7]) } } };
  const blob = await writeProject(project);
  check(blob.type === MIME && blob.size > 1000, 'the project is written (' + blob.size + ' bytes)');
  const dir = await readDirectory(blob);
  check(dir.entries[0].name === 'mimetype' && dir.entries[0].method === 0 && dir.byName.has('document.json') && [...dir.byName.keys()].some(n => n.startsWith('pictures/') && n.endsWith('.png')), 'inside: mimetype first (stored), document.json, PNG pictures');
  const back = await readProject(blob);
  const diffDoc = sameValue(doc, back.doc, 'doc');
  check(!diffDoc, 'every layer kind and the document data come back exactly' + (diffDoc ? ': ' + diffDoc : ''));
  check(!sameValue(project.paths, back.paths) && !sameValue(project.guides, back.guides) && !sameValue(snap, back.snapshots) && back.active === 4, 'paths, guides, snapshots and the active layer come back');
  check(!sameValue(project.extra, back.extra), 'data a newer Paint wrote at the top is kept');
  check(back.doc.layers[1].data[3] === low.data[3] && back.doc.layers[1].data[0] === low.data[0] && back.doc.layers[1].data[4] === low.data[4], 'colours under nearly no alpha are kept exactly');
  check(back.doc.layers[0].data instanceof Uint8ClampedArray && back.doc.layers[2].mask.data instanceof Uint8Array, 'pixels and masks come back as Paint keeps them');
  // written again: the same document.json (nothing changed on the way)
  const blob2 = await writeProject({ ...back, extra: back.extra });
  const td = new TextDecoder(), j1 = td.decode(await (await import('./visual-viewers/doc-edit-zip.mjs?v=677f8fd7')).readEntry(dir, 'document.json')), dir2 = await readDirectory(blob2);
  const j2 = td.decode(await (await import('./visual-viewers/doc-edit-zip.mjs?v=677f8fd7')).readEntry(dir2, 'document.json'));
  check(j1 === j2, 'saved again without changes: the same document.json');
  // damaged and newer files
  let msg = '';
  try { await readProject(new Blob([new Uint8Array(100)])); } catch (e) { msg = e.friendly ? e.message : 'not friendly: ' + e.message; }
  check(/damaged/.test(msg), 'a damaged file: a friendly message');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try { await readProject(new Blob([bytes.subarray(0, bytes.length - 200)])); msg = 'opened'; } catch (e) { msg = e.friendly ? e.message : 'not friendly: ' + e.message; }
  check(/damaged/.test(msg), 'a cut-off file: a friendly message');
  const { zipBlob } = await import('./visual-viewers/rebuild/common/zip-writer.mjs?v=0c7a7ca7');
  const newer = await zipBlob([{ name: 'mimetype', data: new TextEncoder().encode(MIME), store: true }, { name: 'document.json', data: new TextEncoder().encode(JSON.stringify({ format: 'hmpaint', version: 99, doc: { width: 1, height: 1, layers: [{ name: 'a', x: 0, y: 0, width: 1, height: 1, data: { $bin: 'data/0001.bin', type: 'Uint8ClampedArray' }, opacity: 1, visible: true }] }, hologram: { depth: 3 } })) }, { name: 'data/0001.bin', data: new Uint8Array([1, 2, 3, 4]) }], MIME);
  const nb = await readProject(newer);
  check(nb.notes.length === 1 && /newer/.test(nb.notes[0]) && nb.extra.hologram?.depth === 3 && nb.doc.layers[0].data[2] === 3, 'a project of a newer Paint opens with a note and keeps what it does not know');
  check(Array.isArray(back.kept) && back.kept.length === 0, 'a project of this Paint has no files it does not use');
  // a newer Paint's own kind of value (a "$" tag this version does not know) and files: written back exactly as they were read
  const tag = { $hologram: 'pictures/0001.png', depth: [1, 2, { $$plain: 1 }], inner: { $png: 'pictures/0001.png', type: 'Uint8ClampedArray' } };
  const pngA = new Uint8Array([137, 80, 78, 71, 1, 2, 3]), orphan = new Uint8Array([9, 8, 7]);
  const man3 = { format: 'hmpaint', version: 7, doc: { width: 1, height: 1, ext: { deep: tag }, layers: [{ name: 'a', x: 0, y: 0, width: 1, height: 1, data: { $bin: 'data/0001.bin', type: 'Uint8ClampedArray' }, opacity: 1, visible: true, ext: { future: tag } }] }, laser: { $beam: 'data/0009.bin' } };
  const newer3 = await zipBlob([{ name: 'mimetype', data: new TextEncoder().encode(MIME), store: true }, { name: 'document.json', data: new TextEncoder().encode(JSON.stringify(man3)) },
    { name: 'data/0001.bin', data: new Uint8Array([5, 6, 7, 8]) }, { name: 'pictures/0001.png', data: pngA, store: true }, { name: 'data/0009.bin', data: orphan }, { name: 'extra/notes.txt', data: new TextEncoder().encode('kept') }], MIME);
  const n3 = await readProject(newer3);
  check(n3.doc.layers[0].data[1] === 6 && !sameValue(n3.doc.layers[0].ext.future, { [KEPT]: tag }), 'a value of a kind this Paint does not know is kept as it was read');
  const again = await writeProject({ ...n3, doc: n3.doc }), dir3 = await readDirectory(again), { readEntry: re } = await import('./visual-viewers/doc-edit-zip.mjs?v=677f8fd7');
  const man4 = JSON.parse(td.decode(await re(dir3, 'document.json')));
  check(JSON.stringify(man4.doc.layers[0].ext.future) === JSON.stringify(tag) && JSON.stringify(man4.doc.ext.deep) === JSON.stringify(tag) && JSON.stringify(man4.laser) === JSON.stringify(man3.laser), 'written again: the newer Paint\'s values are exactly as they were');
  const f1 = await re(dir3, 'pictures/0001.png'), f2 = await re(dir3, 'data/0009.bin'), f3 = await re(dir3, 'extra/notes.txt'), own = man4.doc.layers[0].data.$png || man4.doc.layers[0].data.$bin;
  check(f1 && f1.join() === pngA.join() && f2 && f2.join() === orphan.join() && f3 && td.decode(f3) === 'kept', 'the files those values name, and files this Paint does not use, are kept under their own names');
  const n4 = await readProject(again);
  check(n4.doc.layers[0].data.join() === '5,6,7,8' && own && own !== 'pictures/0001.png' && own !== 'data/0009.bin' && n4.kept.length === 3, 'this Paint\'s own pixels get a file name of their own (no clash with kept files), and it all reads back the same');
}

/* ---------- snapshots per document ---------- */
{
  const d1 = {}, d2 = {};
  setSnapshots(d1, [{ name: 'A', doc: { layers: [] } }]);
  check(snapshotsOf(d1).length === 1 && snapshotsOf(d2).length === 0, 'snapshots belong to their document');
  setSnapshots(d1, []);
  check(snapshotsOf(d1).length === 0, 'the last snapshot deleted');
}

console.log(`test-paint-c: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
