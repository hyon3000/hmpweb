// SPDX-License-Identifier: MIT
// node tests/postprocess.test.mjs
import assert from 'node:assert/strict';
import { ctcDecode, dbBoxes, readingOrder, linesToText, detSize, packPage, unpackPage } from '../ocr-postprocess.mjs';
// CTC: classes = blank,a,b,c ; frames: a a - b b b - - c a(after blank repeats allowed)
const dict = ['a', 'b', 'c'];
const fr = [1, 1, 0, 2, 2, 2, 0, 0, 3, 0, 3];
const T = fr.length, C = 4, d = new Float32Array(T * C);
fr.forEach((k, t) => { d[t * C + k] = 0.9; });
const r = ctcDecode(d, T, C, dict);
assert.equal(r.text, 'abcc'); assert.ok(Math.abs(r.conf - 0.9) < 1e-6);
// DB: two text-line blobs, one weak blob, plus a 3 degree tilted line
const W = 400, H = 300, p = new Float32Array(W * H);
const rect = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) p[y * W + x] = v; };
rect(20, 20, 200, 34, 0.9); rect(20, 60, 180, 74, 0.9); rect(250, 100, 300, 114, 0.4); rect(10, 10, 12, 12, 0.95);
for (let x = 20; x < 300; x++) for (let y = 0; y < 12; y++) p[(200 + Math.round((x - 20) * 0.0524) + y) * W + x] = 0.9;
const boxes = dbBoxes(p, W, H);
assert.equal(boxes.length, 3, 'weak blob and speck rejected: ' + boxes.length);
const tilted = boxes.find((b) => b.cy > 180); assert.ok(Math.abs(tilted.a - 3) < 1.1, 'tilt ' + tilted.a);
const top = boxes.find((b) => b.cy < 40); assert.ok(top.w > 180 && top.h > 14 && top.h < 40, 'unclip ' + top.w + 'x' + top.h);
// reading order: two columns of 3 lines each, plus a heading across both; table row of 3 cells
const mk = (x, y, w, t) => ({ t, cx: x + w / 2, cy: y + 7, w, h: 14, a: 0, c: 1 });
const items = [mk(300, 120, 120, 'R1'), mk(300, 140, 120, 'R2'), mk(300, 160, 120, 'R3'), mk(20, 120, 120, 'L1'), mk(20, 140, 120, 'L2'), mk(20, 160, 120, 'L3'), mk(20, 20, 400, 'TITLE'),
  mk(20, 60, 60, 'c1'), mk(100, 60, 60, 'c2'), mk(180, 60, 60, 'c3')];
const ord = linesToText(readingOrder(items, 440, 200));
assert.equal(ord, 'TITLE\nc1 c2 c3\nL1\nL2\nL3\nR1\nR2\nR3');
assert.deepEqual(detSize(1654, 2339, 1280), { dw: 896, dh: 1280 });
const pk = unpackPage(packPage([{ t: 'x', cx: 50, cy: 20, w: 40, h: 10, a: 1.5, c: 0.93, nl: true }], 100, 200), 100, 200)[0];
assert.ok(Math.abs(pk.cx - 50) < .01 && Math.abs(pk.a - 1.5) < .01 && pk.c === 0.93);
console.log('postprocess tests OK');
