// Shared helpers of the picture-editing tests for the flow family (doc, rtf, html, md, txt, tex): synthetic pictures, soffice and poppler.
// Nothing here reads a user file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

export const SCRATCH = process.env.PIC_FLOW_SCRATCH || fs.mkdtempSync(path.join(os.tmpdir(), 'pic-flow-'));
fs.mkdirSync(SCRATCH, { recursive: true });
export const have = (cmd) => spawnSync('which', [cmd]).status === 0;

/** w x h PNG made of 4 colour quadrants (top-left red, top-right green, bottom-left blue, bottom-right yellow) so crops can be read from pixels. */
export function makePng(w, h, quad = [[255, 0, 0], [0, 200, 0], [0, 0, 255], [255, 255, 0]]) {
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(zlib.crc32(o.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = quad[(y >= h / 2 ? 2 : 0) + (x >= w / 2 ? 1 : 0)]; const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
export const newPic = (bytes, wPt, hPt, at, extra = {}) => ({ image: { bytes, mime: 'image/png', pxWidth: 100, pxHeight: 100, name: 'p.png' }, width: wPt, height: hPt, at, ...extra });

/** soffice --convert-to; returns the output path or null. */
export function soffice(file, to, outdir = SCRATCH) {
  if (!have('soffice')) return null;
  const prof = path.join(SCRATCH, 'lo-profile');
  spawnSync('taskset', ['-c', '0-15', 'nice', '-n', '10', 'soffice', '-env:UserInstallation=file://' + prof, '--headless', '--convert-to', to, '--outdir', outdir, file], { timeout: 240000 });
  const out = path.join(outdir, path.basename(file).replace(/\.[^.]+$/, '') + '.' + to.split(':')[0]);
  return fs.existsSync(out) ? out : null;
}
/** One PDF page rendered to PPM by pdftoppm at 72 dpi (1 px = 1 pt); returns {w,h,px(x,y)->[r,g,b]}. */
export function render(pdf, page = 1, dpi = 72) {
  const base = path.join(SCRATCH, 'r' + Math.random().toString(36).slice(2));
  spawnSync('pdftoppm', ['-r', String(dpi), '-f', String(page), '-l', String(page), '-singlefile', pdf, base]);
  const f = base + '.ppm'; if (!fs.existsSync(f)) return null;
  const b = fs.readFileSync(f); fs.unlinkSync(f);
  let i = 0; const tok = () => { while (b[i] <= 32) i++; let s = ''; while (b[i] > 32) s += String.fromCharCode(b[i++]); return s; };
  tok(); const w = +tok(), h = +tok(); tok(); i++;
  return { w, h, px: (x, y) => { const o = i + (Math.round(y) * w + Math.round(x)) * 3; return [b[o], b[o + 1], b[o + 2]]; },
    // bounding box of pixels near a colour
    box: (rgb, t = 60) => { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = i + (y * w + x) * 3; if (Math.abs(b[o] - rgb[0]) < t && Math.abs(b[o + 1] - rgb[1]) < t && Math.abs(b[o + 2] - rgb[2]) < t) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } } return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }; } };
}
export const RED = [255, 0, 0], GREEN = [0, 200, 0], BLUE = [0, 0, 255], YELLOW = [255, 255, 0];
