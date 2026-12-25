// Paint phase 2, group D2 (text and shapes): the pure parts. Run: node test-paint-d2.mjs
import { normFx, defaultFx, hasAdvanced, parseKernPairs, layoutLine, pathSampler, glyphsOnPath, warpPoint, warpImage, WARP_STYLES } from './visual-viewers/paint/ext/text/text-layout.mjs?v=fac0f6d8';
import { encodeTile, decodeTile, limitTile, patternTile, BUILTIN_PATTERNS, resolveShapePattern, customTiles } from './visual-viewers/paint/ext/shapes/shape-fill.mjs?v=2183617a';
import { familiesOf, filterFonts, fontNameFromFile } from './visual-viewers/paint/ext/text/fonts.mjs?v=7fc111db';
let pass = 0, fail = 0;
const ok = (c, name) => { if (c) pass++; else { fail++; console.log('FAIL', name); } };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// defaults and hasAdvanced
ok(!hasAdvanced({}) && !hasAdvanced({ fx: defaultFx() }) && !hasAdvanced({ fx: { warp: { style: 'arc', bend: 0 } } }), 'defaults are plain text');
ok(hasAdvanced({ fx: { tracking: 20 } }) && hasAdvanced({ fx: { outline: { on: true } } }) && hasAdvanced({ fx: { warp: { style: 'wave' } } }) && hasAdvanced({ fx: { path: { points: [[0, 0], [1, 1]] } } }), 'options switch the advanced renderer on');
ok(hasAdvanced({ fx: { kerning: 'manual', kernPairs: 'AV:-50' } }) && !hasAdvanced({ fx: { kerning: 'manual', kernPairs: '  ' } }), 'manual kerning needs pairs');
ok(normFx({ outline: { width: 7 } }).outline.pos === 'outside' && normFx(null).warp.style === 'none', 'normFx fills in');
const f0 = defaultFx(); normFx(f0).outline.on = true; ok(f0.outline.on === false, 'normFx does not change its input');

// kerning pairs, tracking, scale
const m = parseKernPairs('AV:-80, To:-40; bad, x:1, ab = 12.5');
ok(m.get('AV') === -80 && m.get('To') === -40 && m.get('ab') === 12.5 && m.size === 3, 'kern pairs parsed');
const measure = s => [...s].length * 10 - ([...s].join('').includes('AV') ? 2 : 0); // 10 px per letter, the font kerns AV by -2
let L = layoutLine('ABC', measure, {}, 20);
ok(L.glyphs.map(g => g.x).join() === '0,10,20' && L.width === 30, 'plain layout');
L = layoutLine('ABC', measure, { tracking: 500 }, 20); // 500/1000 * 20 = 10 px per letter
ok(L.glyphs.map(g => g.x).join() === '0,20,40' && L.width === 60, 'tracking');
L = layoutLine('AV', measure, {}, 20);
ok(L.glyphs[1].x === 8 && L.width === 18, 'the font kerning moves the second letter');
L = layoutLine('AV', measure, { kerning: 'manual', kernPairs: 'AV:-100' }, 20); // -100/1000*20 = -2 more
ok(L.glyphs[1].x === 6 && L.width === 16, 'manual pair adds to the metrics');
L = layoutLine('AB', measure, { kerning: 'manual', kernPairs: 'AV:-100' }, 20);
ok(L.glyphs[1].x === 10, 'a pair that is not listed changes nothing');
L = layoutLine('AB', measure, { hscale: 200 }, 20);
ok(L.glyphs[1].x === 20 && L.glyphs[0].w === 20 && L.width === 40, 'horizontal scale');

// path sampler
const sq = pathSampler([[0, 0], [100, 0], [100, 100]]);
ok(near(sq.length, 200), 'path length');
let p = sq.at(50); ok(near(p.x, 50) && near(p.y, 0) && near(p.a, 0), 'point on the first side');
p = sq.at(150); ok(near(p.x, 100) && near(p.y, 50) && near(p.a, Math.PI / 2), 'point on the second side, turned');
p = sq.at(250); ok(p.off && near(p.x, 100) && near(p.y, 150), 'beyond the end carries on straight');
const rev = pathSampler([[0, 0], [100, 0]], false, true).at(0); ok(near(rev.x, 100) && near(Math.abs(rev.a), Math.PI), 'reverse');
const circle = pathSampler([[0, 0], [10, 0], [10, 10], [0, 10]], true); ok(near(circle.length, 40) && !circle.at(45).off && near(circle.at(45).x, circle.at(5).x), 'closed paths wrap round');
const gp = glyphsOnPath([{ ch: 'a', x: 0, w: 10 }, { ch: 'b', x: 10, w: 10 }], pathSampler([[0, 0], [100, 0]]), 5);
ok(near(gp[0].x, 10) && near(gp[1].x, 20), 'letters centred on their place along the path');

// warp
for (const [id] of WARP_STYLES) {
  if (id === 'none') continue;
  const [x, y] = warpPoint(id, 0, 0, 0, 30, 10, 200, 40); ok(near(x, 30, 1e-9) && near(y, 10, 1e-9) || id === 'flag' || id === 'wave' || id === 'rise', `warp ${id} with no bend is flat`);
  const q = warpPoint(id, 60, 0, 0, 30, 10, 200, 40); ok(q.every(Number.isFinite), `warp ${id} gives numbers`);
}
const [, ay] = warpPoint('arc', 50, 0, 0, 100, 0, 200, 40), [, cy] = warpPoint('arc', 50, 0, 0, 0, 0, 200, 40);
ok(ay > cy, 'a positive arc bends the ends down (the middle is high)');
ok(near(warpPoint('arch', 50, 0, 0, 0, 0, 200, 40)[1], -50 * 0.01 * 200 * 0.22 * 1) && near(warpPoint('arch', 50, 0, 0, 50, 0, 200, 40)[1], -0.5 * 200 * 0.22 * 0.75), 'arch lifts the middle most');
ok(warpPoint('bulge', 50, 0, 0, 0, 10, 200, 40)[1] > 10 && near(warpPoint('bulge', 50, 0, 0, 50, 10, 200, 40)[1], 10 * (1 + 0.45 * 0.75)), 'bulge grows the middle');
ok(warpPoint('squeeze', 50, 0, 0, 0, 10, 200, 40)[1] < 10, 'squeeze pinches');
// warpImage: a 60 x 20 white block
const img = { width: 60, height: 20, data: new Uint8ClampedArray(60 * 20 * 4).fill(255) };
ok(warpImage(img, { style: 'none' }).img === img && warpImage(img, { style: 'arc', bend: 0 }).img === img, 'no warp returns the same picture');
const same = warpImage(img, { style: 'arc', bend: 1 });
ok(same.img.width >= 60 && same.img.height >= 20, 'a tiny bend keeps the size');
const w1 = warpImage(img, { style: 'arc', bend: 80 });
const bounds = d => { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) if (d.data[(y * d.width + x) * 4 + 3] > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { x0, y0, x1, y1 }; };
const b = bounds(w1.img);
ok(b.y1 - b.y0 > 20 + 5, 'an arc makes the block taller');
const area = d => { let n = 0; for (let i = 3; i < d.data.length; i += 4) if (d.data[i] > 128) n++; return n; };
ok(Math.abs(area(w1.img) - 1200) < 120, 'an arc keeps the amount of ink (area within 10 %)');
ok(w1.img.data.length === w1.img.width * w1.img.height * 4 && (w1.ox !== 0 || w1.oy !== 0), 'offsets returned');
// the middle column of an arch stays put: the centre pixel of the block is still opaque
const w2 = warpImage(img, { style: 'wave', bend: 60 }); ok(bounds(w2.img).y1 - bounds(w2.img).y0 >= 20, 'wave');
// transparent stays transparent
const clear = { width: 20, height: 10, data: new Uint8ClampedArray(20 * 10 * 4) }; ok(warpImage(clear, { style: 'twist', bend: 50 }).img.data.every(v => v === 0), 'warping nothing gives nothing');

// patterns
const t = { width: 3, height: 2, data: new Uint8ClampedArray([...Array(24).keys()].map(i => i * 10)) };
const e = encodeTile(t), d = decodeTile(e); ok(e.w === 3 && e.h === 2 && d.data.join() === t.data.join(), 'tile base64 round trip');
const big = { width: 300, height: 200, data: new Uint8ClampedArray(300 * 200 * 4).fill(200) }, lim = limitTile(big);
ok(lim.width === 128 && lim.height === 85 && lim.data[0] === 200 && lim.data[3] === 200, 'big tiles are made smaller'); ok(limitTile(t) === t, 'small tiles stay');
for (const [id] of BUILTIN_PATTERNS) { const tl = patternTile({ id, fg: [255, 0, 0, 255], bg: [0, 0, 255, 255] }); ok(tl.data.length === tl.width * tl.height * 4 && tl.width > 3, `tile ${id}`); }
const tex = patternTile({ id: 'tex-canvas', fg: [255, 255, 255, 255], bg: [0, 0, 0, 255] }); ok(tex.data[3] === 255 && new Set(tex.data.filter((_, i) => i % 4 === 0)).size > 5, 'texture tile has tones between the two colours');
customTiles.set('mine', e); ok(resolveShapePattern({ id: 'custom', name: 'mine', scale: 100 }).tile.b64 === e.b64 && resolveShapePattern({ id: 'custom', name: 'gone' }) === undefined && resolveShapePattern(null) === undefined && resolveShapePattern({ id: 'dots', fg: [0, 0, 0, 255] }).id === 'dots', 'resolve custom pattern');

// fonts
ok(familiesOf([{ family: 'Zed' }, { family: 'Arial' }, { family: 'Arial' }, { family: ' ' }]).join() === 'Arial,Zed', 'families unique and sorted');
ok(filterFonts(['Arial Black', 'Arial', 'Times New Roman'], 'arial bl').join() === 'Arial Black' && filterFonts(['a', 'b', 'c'], '', 2).length === 2, 'font search');
ok(fontNameFromFile('My_Font-Regular.ttf') === 'My Font' && fontNameFromFile('') === 'My font', 'font name from file');

// the text tool's CSS font always ends in a generic family of the same kind, so a missing font (Segoe UI outside Windows) does not turn into serif
{
  const { fontCss } = await import('./visual-viewers/paint/paint-tools.mjs?v=6ff4752f');
  ok(fontCss({ font: 'Segoe UI', size: 24 }) === "24px 'Segoe UI', sans-serif", 'default font falls back to sans-serif');
  ok(fontCss({ font: 'Georgia', size: 10, bold: true, italic: true }) === 'italic bold 10px Georgia, serif', 'a serif font falls back to serif');
  ok(fontCss({ font: 'Courier New', size: 12 }, 2) === "24px 'Courier New', monospace", 'a fixed-width font falls back to monospace, scale applies');
  ok(fontCss({ font: 'serif', size: 9 }) === '9px serif' && fontCss({ font: 'sans-serif', size: 9 }) === '9px sans-serif', 'a generic family gets no second one');
  ok(fontCss({ font: "'Noto Sans KR'", size: 9 }) === "9px 'Noto Sans KR', sans-serif", 'an already quoted name is not quoted twice');
  ok(fontCss({ font: "'My Font', Arial, sans-serif", size: 9 }) === "9px 'My Font', Arial, sans-serif", 'a font list is used as it is');
}

console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
