// Test pictures made in code (photo-like: sky gradient, soft shapes, a simple face, text-like strokes, fine detail, a little noise) and a tiny PNG writer. Used by the artistic tests and contact sheets.
import zlib from 'node:zlib';
import fs from 'node:fs';
import { hash2, makeNoise } from './core.mjs?v=7a922d3f';

export function makePhoto(w, h, variant = 0) {
  const d = new Uint8ClampedArray(w * h * 4), n = makeNoise(40 + variant), s = Math.min(w, h);
  const sky = variant ? [[250, 190, 120], [90, 60, 140]] : [[70, 130, 220], [200, 225, 250]];
  const blob = (x, y, cx, cy, rx, ry) => { const dx = (x - cx) / rx, dy = (y - cy) / ry, q = dx * dx + dy * dy; return q < 1 ? Math.min(1, (1 - q) * 3) : 0; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, t = y / h;
    let r = sky[0][0] + (sky[1][0] - sky[0][0]) * t, g = sky[0][1] + (sky[1][1] - sky[0][1]) * t, b = sky[0][2] + (sky[1][2] - sky[0][2]) * t;
    const cl = n.fbm(x / (s * 0.25), y / (s * 0.12), 4) * 0.5 + 0.5; if (cl > 0.55 && t < 0.5) { const k = (cl - 0.55) * 2.2; r += (255 - r) * k; g += (255 - g) * k; b += (255 - b) * k; }
    const hill = h * (0.68 + 0.08 * n(x / (s * 0.4), 3.3)); if (y > hill) { const k = 0.5 + 0.5 * n.fbm(x / 9, y / 9, 3); r = 60 + 50 * k; g = (variant ? 90 : 120) + 60 * k; b = 50 + 20 * k; }
    // sun / lamp
    const sn = blob(x, y, w * 0.82, h * 0.2, s * 0.09, s * 0.09); if (sn) { r += (255 - r) * sn; g += (240 - g) * sn; b += (180 - b) * sn; }
    // face
    const fx = w * 0.32, fy = h * 0.55, fr = s * 0.24;
    const face = blob(x, y, fx, fy, fr * 0.8, fr); if (face) { const sh = 1 - 0.25 * ((x - fx) / fr + 0.3); r += (230 * sh - r) * face; g += (180 * sh - g) * face; b += (150 * sh - b) * face; }
    const hair = blob(x, y, fx, fy - fr * 0.75, fr * 0.85, fr * 0.4); if (hair && y < fy - fr * 0.45) { r += (60 - r) * hair; g += (35 - g) * hair; b += (25 - b) * hair; }
    for (const ex of [-0.33, 0.33]) { const e = blob(x, y, fx + ex * fr, fy - fr * 0.12, fr * 0.14, fr * 0.08); if (e) { r += (250 - r) * e; g += (250 - g) * e; b += (250 - b) * e; const p = blob(x, y, fx + ex * fr, fy - fr * 0.12, fr * 0.06, fr * 0.06); if (p) { r += (30 - r) * p; g += (50 - g) * p; b += (90 - b) * p; } } }
    const mo = blob(x, y, fx, fy + fr * 0.5, fr * 0.3, fr * 0.07); if (mo) { r += (170 - r) * mo; g += (50 - g) * mo; b += (60 - b) * mo; }
    const no = blob(x, y, fx, fy + fr * 0.15, fr * 0.07, fr * 0.2); if (no) { r *= 1 - 0.12 * no; g *= 1 - 0.18 * no; b *= 1 - 0.18 * no; }
    // a red building with windows
    const bx0 = w * 0.58, bx1 = w * 0.9, by0 = h * 0.42, by1 = h * 0.8;
    if (x > bx0 && x < bx1 && y > by0 && y < by1) { r = 170; g = 60; b = 50; const wx = ((x - bx0) / (s * 0.07)) % 1, wy = ((y - by0) / (s * 0.08)) % 1; if (wx > 0.2 && wx < 0.75 && wy > 0.25 && wy < 0.8) { r = 240; g = 220; b = 120; } }
    // text-like strokes
    if (y > h * 0.06 && y < h * 0.13 && x > w * 0.06 && x < w * 0.5) { const u = (x - w * 0.06) / (s * 0.035), v = (y - h * 0.06) / (h * 0.07); const gl = Math.floor(u), f = u - gl; if (hash2(gl, 1, 3) > 0.25 && ((f > 0.2 && f < 0.4) || (v > 0.4 && v < 0.6 && f < 0.8 && f > 0.2) || (hash2(gl, 2, 3) > 0.5 && f > 0.6 && f < 0.8))) { r = 20; g = 20; b = 30; } }
    // fine detail: grass-like stripes and a checker patch
    if (y > hill && (x * 7 + y * 3) % 11 < 2) { g += 25; r -= 10; }
    if (x > w * 0.06 && x < w * 0.2 && y > h * 0.8 && y < h * 0.94 && (((x / 6) | 0) + ((y / 6) | 0)) % 2) { r = 240; g = 240; b = 240; }
    const nz = (hash2(x, y, 5) - 0.5) * 10;
    d[i] = r + nz; d[i + 1] = g + nz; d[i + 2] = b + nz; d[i + 3] = 255;
  }
  return { width: w, height: h, data: d };
}

const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function writePng(file, img) {
  const { width: w, height: h, data: d } = img, raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(d.buffer, d.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'ascii'); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
