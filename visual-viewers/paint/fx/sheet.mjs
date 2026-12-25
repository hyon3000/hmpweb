// Contact sheets of every filter at its defaults, on a picture made in code.
//   node sheet.mjs <1|2> <folder> [all]     writes sheet<N>-<page>.png (28 filters a page; "all" adds the effect packs)
import * as fx from './index.mjs?v=de288e9c';
import { META } from './meta.mjs?v=ea152cd8';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { rng } from './core.mjs?v=7a922d3f';

const W = 220, H = 165;
const FONT = { A: '01110,10001,10001,11111,10001,10001,10001', B: '11110,10001,10001,11110,10001,10001,11110', C: '01110,10001,10000,10000,10000,10001,01110', D: '11110,10001,10001,10001,10001,10001,11110', E: '11111,10000,10000,11110,10000,10000,11111', F: '11111,10000,10000,11110,10000,10000,10000', G: '01110,10001,10000,10111,10001,10001,01111', H: '10001,10001,10001,11111,10001,10001,10001', I: '01110,00100,00100,00100,00100,00100,01110', J: '00111,00010,00010,00010,00010,10010,01100', K: '10001,10010,10100,11000,10100,10010,10001', L: '10000,10000,10000,10000,10000,10000,11111', M: '10001,11011,10101,10101,10001,10001,10001', N: '10001,11001,10101,10011,10001,10001,10001', O: '01110,10001,10001,10001,10001,10001,01110', P: '11110,10001,10001,11110,10000,10000,10000', Q: '01110,10001,10001,10001,10101,10010,01101', R: '11110,10001,10001,11110,10100,10010,10001', S: '01111,10000,10000,01110,00001,00001,11110', T: '11111,00100,00100,00100,00100,00100,00100', U: '10001,10001,10001,10001,10001,10001,01110', V: '10001,10001,10001,10001,10001,01010,00100', W: '10001,10001,10001,10101,10101,11011,10001', X: '10001,10001,01010,00100,01010,10001,10001', Y: '10001,10001,01010,00100,00100,00100,00100', Z: '11111,00001,00010,00100,01000,10000,11111', 0: '01110,10001,10011,10101,11001,10001,01110', 1: '00100,01100,00100,00100,00100,00100,01110', 2: '01110,10001,00001,00010,00100,01000,11111', 3: '11110,00001,00001,01110,00001,00001,11110', 4: '00010,00110,01010,10010,11111,00010,00010', 5: '11111,10000,11110,00001,00001,10001,01110', 6: '00110,01000,10000,11110,10001,10001,01110', 7: '11111,00001,00010,00100,01000,01000,01000', 8: '01110,10001,10001,01110,10001,10001,01110', 9: '01110,10001,10001,01111,00001,00010,01100', '-': '00000,00000,00000,11111,00000,00000,00000', '.': '00000,00000,00000,00000,00000,01100,01100' };
function text(img, s, x0, y0, col = [255, 255, 255]) {
  let x = x0;
  for (const ch of s.toUpperCase()) {
    const g = FONT[ch];
    if (g) g.split(',').forEach((row, ry) => [...row].forEach((c, rx) => { if (c === '1') { const i = ((y0 + ry) * img.width + x + rx) * 4; if (i >= 0 && i < img.data.length) { img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255; } } }));
    x += 6;
  }
}
function png(img) {
  const { width: w, height: h, data: d } = img, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(d.buffer, d.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const crcT = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c; }
  const crc = b => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); const tb = Buffer.concat([Buffer.from(t), b]), c = Buffer.alloc(4); c.writeUInt32BE(crc(tb)); return Buffer.concat([l, tb, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// ---- pictures ----
const lerp = (a, b, t) => a + (b - a) * t, mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
function paint(n) {
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }, d = img.data, r = rng(n * 99);
  const put = (x, y, c, a = 1) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * (1 - a) + c[k] * a; d[i + 3] = 255; };
  const ell = (cx, cy, rx, ry, c, soft = 1.5, rot = 0) => { const cs = Math.cos(rot), sn = Math.sin(rot); for (let y = Math.max(0, cy - ry - 4 | 0); y < Math.min(H, cy + ry + 4); y++) for (let x = Math.max(0, cx - rx - 4 | 0); x < Math.min(W, cx + rx + 4); x++) { const u = ((x - cx) * cs + (y - cy) * sn) / rx, v = (-(x - cx) * sn + (y - cy) * cs) / ry, e = (Math.hypot(u, v) - 1) * Math.min(rx, ry); const a = Math.min(1, Math.max(0, 0.5 - e / soft)); if (a > 0) put(x, y, c, a); } };
  const rect = (x0, y0, x1, y1, c, a = 1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) put(x, y, c, a); };
  const line = (x0, y0, x1, y1, c, wd) => { const n2 = Math.ceil(Math.hypot(x1 - x0, y1 - y0)); for (let i = 0; i <= n2; i++) ell(lerp(x0, x1, i / n2), lerp(y0, y1, i / n2), wd, wd, c, 1); };
  if (n === 1) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, mix3([40, 90, 190], [255, 200, 150], Math.pow(y / H, 1.6)));
    ell(170, 95, 40, 40, [255, 240, 200], 25, 0); ell(170, 95, 14, 14, [255, 255, 235], 2);
    for (let x = 0; x < W; x++) { const hy = 110 + Math.sin(x / 19) * 9 + Math.sin(x / 7) * 3; for (let y = hy | 0; y < H; y++) put(x, y, mix3([40, 110, 50], [20, 60, 30], (y - hy) / 60)); }
    for (let i = 0; i < 700; i++) { const x = r() * W | 0, y = 125 + r() * 40 | 0; line(x, y, x + (r() - 0.5) * 3, y - 4 - r() * 5, [90 + r() * 60, 160 + r() * 60, 60], 0.4); }   // fine grass
    rect(8, 12, 100, 44, [235, 225, 195]); rect(8, 12, 100, 14, [120, 90, 60]); rect(8, 42, 100, 44, [120, 90, 60]);
    for (let l = 0; l < 2; l++) for (let k = 0; k < 7; k++) { const x = 14 + k * 12; line(x, 20 + l * 12, x + 5 + (k % 3) * 2, 20 + l * 12 + (k % 2) * 2, [40, 30, 30], 1.1); line(x + 2, 17 + l * 12, x + 2, 29 + l * 12 - (k % 3), [40, 30, 30], 0.9); }
    ell(120, 120, 34, 38, [200, 60, 50], 1.5);                                   // jumper
    ell(120, 78, 26, 32, [235, 190, 160], 2); ell(120, 60, 29, 22, [70, 40, 25], 2, 0); ell(120, 70, 26, 26, [235, 190, 160], 2);
    ell(109, 78, 6, 3.5, [255, 255, 255], 1); ell(131, 78, 6, 3.5, [255, 255, 255], 1); ell(110, 78, 2.6, 2.6, [50, 80, 120], 1); ell(130, 78, 2.6, 2.6, [50, 80, 120], 1); ell(110, 78, 1, 1, [0, 0, 0], 0.8); ell(130, 78, 1, 1, [0, 0, 0], 0.8);
    line(103, 72, 115, 71, [70, 40, 25], 0.9); line(125, 71, 137, 72, [70, 40, 25], 0.9);
    line(120, 80, 118, 90, [210, 150, 130], 1.2); ell(120, 99, 9, 3, [170, 50, 60], 1.2); ell(120, 97.5, 9, 1.5, [190, 70, 80], 1);
    ell(100, 110 - 12 + 12, 12, 5, [200, 60, 50], 1, 0.3);
    rect(150, 130, 210, 160, [60, 60, 70]); for (let y = 134; y < 158; y += 2) rect(152, y, 208, y + 1, [200, 200, 210]);   // fine lines
  } else {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, mix3([10, 12, 40], [70, 40, 90], Math.pow(y / H, 1.2)));
    for (let i = 0; i < 60; i++) ell(r() * W, r() * 70, 0.6, 0.6, [255, 255, 230], 0.8);
    ell(35, 35, 16, 16, [250, 245, 220], 1.5); ell(41, 31, 14, 14, [14, 18, 52], 1.5);
    for (let b = 0; b < 12; b++) { const x0 = b * 19 - 4, hh = 40 + (b * 37 % 55), c = 20 + (b * 13 % 20); rect(x0, H - hh - 20, x0 + 17, H - 20, [c, c, c + 18]); for (let wy = H - hh - 14; wy < H - 26; wy += 7) for (let wx = x0 + 3; wx < x0 + 15; wx += 5) if (((wx * 31 + wy * 17) % 7) < 4) rect(wx, wy, wx + 2, wy + 3, [255, 220, 120]); }
    rect(0, H - 20, W, H, [30, 30, 38]); for (let x = 0; x < W; x += 24) rect(x, H - 11, x + 12, H - 9, [220, 200, 80]);
    for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; ell(165 + Math.cos(a) * 17, 60 + Math.sin(a) * 17, 11, 6, [230 + k * 2, 60 + k * 14, 140 - k * 9], 1.2, a); } ell(165, 60, 9, 9, [255, 210, 40], 1.2);
    line(165, 78, 165, 125, [40, 150, 70], 1.4); ell(155, 100, 10, 4, [40, 150, 70], 1, -0.5);
    rect(8, 78, 96, 100, [230, 230, 230]); for (let l = 0; l < 3; l++) for (let k = 0; k < 18; k++) line(12 + k * 4.6, 84 + l * 6, 12 + k * 4.6 + 2.5 + (k % 3), 84 + l * 6, [30, 30, 40], 0.8);
    ell(60, 125, 20, 20, [225, 175, 140], 1.6); ell(52, 121, 3, 3, [30, 40, 70], 1); ell(68, 121, 3, 3, [30, 40, 70], 1); line(52, 133, 68, 133, [150, 50, 60], 1);
  }
  for (let i = 0; i < d.length; i += 4) { const nz = r.gauss() * 4; d[i] += nz; d[i + 1] += nz; d[i + 2] += nz; }
  return img;
}
function cutout(src) {            // the same picture on a transparent ground, for the layer effects
  const img = { width: W, height: H, data: new Uint8ClampedArray(src.data) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const dd = Math.hypot((x - W / 2) / 70, (y - H / 2) / 52), a = Math.min(1, Math.max(0, (1 - dd) * 30)); img.data[(y * W + x) * 4 + 3] = a * 255; }
  return img;
}
function onChecker(img, x0, y0, out) {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 4, a = img.data[i + 3] / 255, bg = ((x >> 3) + (y >> 3)) & 1 ? 200 : 235, o = ((y0 + y) * out.width + x0 + x) * 4;
    for (let k = 0; k < 3; k++) out.data[o + k] = img.data[i + k] * a + bg * (1 - a); out.data[o + 3] = 255;
  }
}
const which = +process.argv[2] || 1, dir = process.argv[3] || '.', withPacks = process.argv[4] === 'all';
const metas = withPacks ? fx.list() : META;
const photo = paint(which), cut = cutout(photo), PER = 28, COLS = 4, ROWS = 7;
fs.mkdirSync(dir, { recursive: true });
const pages = Math.ceil(metas.length / PER);
for (let pg = 0; pg < pages; pg++) {
  const sheet = { width: COLS * (W + 6) + 6, height: ROWS * (H + 18) + 6, data: new Uint8ClampedArray((COLS * (W + 6) + 6) * (ROWS * (H + 18) + 6) * 4) };
  for (let i = 0; i < sheet.data.length; i += 4) { sheet.data[i] = sheet.data[i + 1] = sheet.data[i + 2] = 40; sheet.data[i + 3] = 255; }
  for (let k = 0; k < PER; k++) {
    const m = metas[pg * PER + k]; if (!m) break;
    const f = await fx.get(m.id), t = performance.now();
    let res; try { res = f.apply(m.group === 'Light' ? cut : photo, {}); } catch (e) { res = photo; console.log('ERROR', m.id, e.message); }
    const x0 = 6 + (k % COLS) * (W + 6), y0 = 6 + Math.floor(k / COLS) * (H + 18);
    onChecker(res.width === W && res.height === H ? res : photo, x0, y0 + 11, sheet);
    text(sheet, m.id.replace(/-/g, ' ').slice(0, 36), x0, y0 + 1);
    console.log(m.id, Math.round(performance.now() - t) + ' ms');
  }
  fs.writeFileSync(path.join(dir, `sheet${which}-${pg + 1}.png`), png(sheet));
}
if (process.argv[5] === 'source') fs.writeFileSync(path.join(dir, `photo${which}.png`), png(photo));
