// Area average (box filter) for huge pictures shown smaller, without a browser.
//  1. The TIFF strip viewer (visual-viewers/raster-region.js) now uses the shared box filter: its pixels are compared with
//     sha256 hashes recorded from the code as it was before (with and without the WASM kernel).
//  2. raster-png-bmp.js, pictures above 16 MP: a view smaller than 100% averages the source pixels under each output
//     pixel. Checked against an exact area average computed here: up to 8x smaller (full-size rows) within 1 level,
//     further out (averaged copies) close to it, never the moire of picked pixels; transparent pixels add no colour;
//     BMP (bottom-up, read by range) gives the same picture as PNG; 100% still shows the pixels themselves.
//     Every PNG colour type and bit depth (with tRNS) averages to the same colours the picked pixels show (pictures
//     made of 2 x 2 blocks, viewed 2x smaller), through a memory stand-in for OPFS; no store is left after closing.
//  3. Pictures up to 16 MP keep the picked pixels exactly.
// Run: node test-raster-box.mjs          Re-record the TIFF hashes (only with the old code!): node test-raster-box.mjs --record OLD-raster-region.js
import vm from 'node:vm';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const here = new URL('.', import.meta.url).pathname;
const rec = process.argv[2] === '--record';
let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const hash = a => crypto.createHash('sha256').update(a).digest('hex').slice(0, 16);
// a memory stand-in for the origin private file system (only what raster-png-bmp.js's row store uses)
function fakeOpfs() {
  const dirs = new Map();
  const dir = () => {
    const files = new Map();
    return {
      async getDirectoryHandle(n, o) { if (!dirs.has(n)) { if (!o?.create) throw new DOMException('missing', 'NotFoundError'); dirs.set(n, dir()); } return dirs.get(n); },
      async getFileHandle(n) {
        if (!files.has(n)) files.set(n, { blob: new Blob([]) }); const f = files.get(n);
        return { async createWritable() { const parts = []; return { async write(b) { parts.push(new Uint8Array(b)); }, async close() { f.blob = new Blob(parts); }, async abort() { } }; }, async getFile() { return new File([f.blob], n); } };
      },
      async removeEntry(n) { dirs.delete(n); files.delete(n); },
    };
  };
  const root = dir();
  return { storage: { getDirectory: async () => root, estimate: async () => ({ quota: 1e12, usage: 0 }) }, stores: () => dirs.size };
}
function mkCtx(files, wasm, opfs) {
  const sb = { Blob, File, TextDecoder, TextEncoder, console, ReadableStream, DecompressionStream, CompressionStream, AbortController, DOMException, queueMicrotask, setTimeout, clearTimeout, WebAssembly, atob, btoa, crypto: globalThis.crypto };
  if (opfs) sb.navigator = opfs;
  sb.document = { currentScript: null }; vm.createContext(sb); sb.globalThis = sb; sb.self = sb;
  if (!wasm) sb.HMP_RASTER_WASM = 'off';
  for (const f of files) vm.runInContext(fs.readFileSync(f, 'utf8'), sb, { filename: f });
  return sb;
}
// the fine test pattern of test-bigimg-zoom.py: green = checkerboards of 64 and 8 px, red and blue = ramps
const G = (x, y) => 40 + 105 * ((((x + 4) >> 6) & 1) ^ (((y + 4) >> 6) & 1)) + 70 * ((((x + 4) >> 3) & 1) ^ (((y + 4) >> 3) & 1));
// exact area average of G over [x0, x0+w) x [y0, y0+h) into cols x rows (alpha = covered part)
function exactBox(W, H, r, pat = G) {
  const out = new Float64Array(r.cols * r.rows * 2), dx = r.w / r.cols, dy = r.h / r.rows;
  const ws = (a, b, n) => { const lo = Math.max(0, Math.floor(a)), hi = Math.min(n, Math.ceil(b)), w = []; for (let k = lo; k < hi; k++) w.push([k, Math.min(b, k + 1) - Math.max(a, k)]); return w; };
  const cx = []; for (let i = 0; i < r.cols; i++) cx.push(ws(r.x + i * dx, r.x + (i + 1) * dx, W));
  for (let j = 0; j < r.rows; j++) {
    const wy = ws(r.y + j * dy, r.y + (j + 1) * dy, H);
    for (let i = 0; i < r.cols; i++) { let s = 0, a = 0; for (const [y, v] of wy) for (const [x, u] of cx[i]) { s += pat(x, y) * u * v; a += u * v; } const q = (j * r.cols + i) * 2; out[q] = a ? s / a : 0; out[q + 1] = a / (dx * dy); }
  }
  return out;
}
function compare(got, want, n, alphaToo = true) {
  let max = 0, sq = 0, m = 0, amax = 0;
  for (let i = 0; i < n; i++) { const a = want[i * 2 + 1]; if (a > .999) { const d = got[i * 4 + 1] - want[i * 2]; max = Math.max(max, Math.abs(d)); sq += d * d; m++; } if (alphaToo) amax = Math.max(amax, Math.abs(got[i * 4 + 3] - 255 * a)); }
  return { max, rms: Math.sqrt(sq / Math.max(1, m)), alpha: amax };
}
// ---------- 1. TIFF strip viewer: same pixels as before ----------
function tiff(W, H) {  // uncompressed chunky 8-bit RGB, 16 rows a strip
  const per = 16, strips = Math.ceil(H / per), entries = 10, ifd = 8, after = ifd + 2 + entries * 12 + 4;
  const bpsAt = after, offAt = bpsAt + 6, cntAt = offAt + strips * 4, data = cntAt + strips * 4, size = data + W * H * 3, b = Buffer.alloc(size);
  b.write('II', 0); b.writeUInt16LE(42, 2); b.writeUInt32LE(ifd, 4); b.writeUInt16LE(entries, ifd);
  const tags = [[256, 4, 1, W], [257, 4, 1, H], [258, 3, 3, bpsAt], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, strips, offAt], [277, 3, 1, 3], [278, 4, 1, per], [279, 4, strips, cntAt], [284, 3, 1, 1]];
  tags.forEach(([t, ty, n, v], i) => { const p = ifd + 2 + i * 12; b.writeUInt16LE(t, p); b.writeUInt16LE(ty, p + 2); b.writeUInt32LE(n, p + 4); if (ty === 3 && n === 1) b.writeUInt16LE(v, p + 8); else b.writeUInt32LE(v, p + 8); });
  for (let k = 0; k < 3; k++) b.writeUInt16LE(8, bpsAt + k * 2);
  for (let s = 0; s < strips; s++) { const rows = Math.min(per, H - s * per); b.writeUInt32LE(data + s * per * W * 3, offAt + s * 4); b.writeUInt32LE(rows * W * 3, cntAt + s * 4); }
  for (let y = 0, o = data; y < H; y++) for (let x = 0; x < W; x++, o += 3) { b[o] = x * 255 / (W - 1) | 0; b[o + 1] = G(x, y); b[o + 2] = (x * 7 + y * 13) & 255; }
  return new File([b], 't.tif');
}
const TIFF_RECTS = [{ x: 100.5, y: 50.25, w: 2000, h: 1500, cols: 1000, rows: 750 }, { x: -30, y: -20, w: 3100, h: 2080, cols: 310, rows: 208 },
  { x: 7.7, y: 3.3, w: 2950, h: 1990, cols: 97, rows: 65 }, { x: 0, y: 0, w: 3000, h: 2000, cols: 600, rows: 400 }, { x: 1234.4, y: 987.6, w: 333.3, h: 222.2, cols: 111, rows: 74 }];
async function tiffHashes(regionFile, wasm) {
  const ctx = mkCtx([here + 'visual-viewers/hmp-raster-wasm.js', regionFile], wasm), t = await ctx.HMPRasterRegion.openTIFF(tiff(3000, 2000));
  const out = []; for (const r of TIFF_RECTS) out.push(hash(await t.render(r)));
  return out;
}
const baselineFile = here + 'tests/raster-box-baseline.json';
if (rec) {
  const old = process.argv[3]; if (!old) { console.log('usage: --record OLD-raster-region.js'); process.exit(2); }
  fs.writeFileSync(baselineFile, JSON.stringify({ tiff: { wasm: await tiffHashes(old, true), js: await tiffHashes(old, false) } }, null, 1) + '\n');
  console.log('recorded', baselineFile); process.exit(0);
}
const base = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
for (const wasm of [true, false]) {
  const got = await tiffHashes(here + 'visual-viewers/raster-region.js', wasm), want = base.tiff[wasm ? 'wasm' : 'js'];
  got.forEach((h, i) => check(h === want[i], `TIFF box reduction ${JSON.stringify(TIFF_RECTS[i])} (${wasm ? 'WASM' : 'JavaScript'}): same pixels as before`));
}
// ---------- 2. huge PNG / BMP ----------
function png(W, H, type, pix, extra = []) {  // pix(x, y, row, o) writes one pixel; filter 0
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], raw = Buffer.alloc(H * (W * bpp + 1));
  for (let y = 0, o = 0; y < H; y++) { raw[o++] = 0; for (let x = 0; x < W; x++, o += bpp) pix(x, y, raw, o); }
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = type;
  return new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))], 'p.png');
}
function bmp24(W, H, topDown) {
  const stride = Math.ceil(W * 3 / 4) * 4, b = Buffer.alloc(54 + stride * H);
  b.write('BM', 0); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(W, 18); b.writeInt32LE(topDown ? -H : H, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  for (let fi = 0; fi < H; fi++) { const y = topDown ? fi : H - 1 - fi; for (let x = 0, o = 54 + fi * stride; x < W; x++, o += 3) b[o] = b[o + 1] = b[o + 2] = G(x, y); }
  return new File([b], 'b.bmp');
}
const gray = (x, y, row, o) => { row[o] = G(x, y); };
for (const wasm of [true, false]) {
  const tag = wasm ? 'WASM' : 'JavaScript', ctx = mkCtx([here + 'hmp-crc32.js', here + 'visual-viewers/hmp-raster-wasm.js', here + 'visual-viewers/raster-region.js', here + 'visual-viewers/raster-png-bmp.js'], wasm);
  const W = 5000, H = 4000, P = await ctx.HMPPngBmp.open(png(W, H, 0, gray));
  const fit = { x: 0, y: 0, w: W, h: H, cols: 500, rows: 400 }, near = { x: 1000.5, y: 700.25, w: 2500, h: 2000, cols: 500, rows: 400 }, far = { x: -50, y: 0, w: W + 100, h: H, cols: 128, rows: 96 };
  const a = await P.render(fit), st = P.stats();
  check(st.copies === '4' && st.boxed === 1, `${tag}: 20 MP PNG makes an averaged copy at 1/4 while decoding (${JSON.stringify(st)})`);
  let c = compare(a, exactBox(W, H, fit), 500 * 400);
  check(c.rms < 8 && c.max < 40, `${tag}: 10x smaller (from the 1/4 copy) is close to the exact area average: rms ${c.rms.toFixed(2)}, max ${c.max.toFixed(1)}`);
  // what picking one pixel gave here: the 8 px checkerboard becomes moire
  let sq = 0; const ex = exactBox(W, H, fit); for (let j = 0; j < 400; j++) for (let i = 0; i < 500; i++) { const d = G(Math.floor((i + .5) * 10), Math.floor((j + .5) * 10)) - ex[(j * 500 + i) * 2]; sq += d * d; }
  const pick = Math.sqrt(sq / 200000); check(c.rms < pick / 4, `${tag}: far below the error of picked pixels (rms ${pick.toFixed(1)})`);
  const b = await P.render(near); c = compare(b, exactBox(W, H, near), 500 * 400);
  check(c.max <= 1 && c.alpha <= 1, `${tag}: 5x smaller (full-size rows) equals the exact area average within 1 level: max ${c.max.toFixed(2)}, alpha ${c.alpha.toFixed(2)}`);
  const f = await P.render(far); c = compare(f, exactBox(W, H, far), 128 * 96);
  check(c.rms < 8 && c.alpha <= 1, `${tag}: 40x smaller, partly outside the picture: rms ${c.rms.toFixed(2)}, edge alpha within ${c.alpha.toFixed(2)}`);
  const one = { x: 2000, y: 1500, w: 300, h: 200, cols: 300, rows: 200 }, o = await P.render(one); let same = true;
  for (let j = 0; j < 200 && same; j++) for (let i = 0; i < 300; i++) if (o[(j * 300 + i) * 4 + 1] !== G(2000 + i, 1500 + j) || o[(j * 300 + i) * 4 + 3] !== 255) { same = false; break; }
  check(same, `${tag}: 100% still shows the pixels themselves`);
  const pv = await P.render({ ...fit, quality: 'preview' }); check(hash(pv) === hash(a), `${tag}: the quick preview uses the same averaged copy`);
  await P.close();
  // BMP, bottom-up and top-down, read by range: the same picture as the PNG
  for (const topDown of [false, true]) {
    const B = await ctx.HMPPngBmp.open(bmp24(W, H, topDown)), ba = await B.render(fit), bb = await B.render(near), bs = B.stats();
    let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(ba[i] - a[i]), Math.abs(bb[i] - b[i]));
    check(bs.copies === '4' && d <= 1, `${tag}: 24-bit BMP ${topDown ? 'top-down' : 'bottom-up'} gives the PNG's picture (max difference ${d}, ${JSON.stringify(bs)})`);
    await B.close();
  }
}
{ // cells that straddle the 4 px blocks of the copy: the two-step average stays close to the exact one
  const ctx = mkCtx([here + 'hmp-crc32.js', here + 'visual-viewers/hmp-raster-wasm.js', here + 'visual-viewers/raster-region.js', here + 'visual-viewers/raster-png-bmp.js'], true);
  const S = (x, y) => G(x + 1, y + 3), P = await ctx.HMPPngBmp.open(png(5000, 4000, 0, (x, y, row, o) => { row[o] = S(x, y); }));
  for (const r of [{ x: 0, y: 0, w: 5000, h: 4000, cols: 500, rows: 400 }, { x: 13.3, y: 7.9, w: 4900, h: 3950, cols: 610, rows: 480 }]) {
    const c = compare(await P.render(r), exactBox(5000, 4000, r, S), r.cols * r.rows);
    check(c.rms < 6, `cells across the copy's blocks, ${(r.w / r.cols).toFixed(2)}x smaller: close to the exact area average (rms ${c.rms.toFixed(2)}, max ${c.max.toFixed(1)})`);
  }
  await P.close();
}
{ // transparency and colour tables (JavaScript conversion paths)
  const ctx = mkCtx([here + 'hmp-crc32.js', here + 'visual-viewers/hmp-raster-wasm.js', here + 'visual-viewers/raster-region.js', here + 'visual-viewers/raster-png-bmp.js'], true);
  const W = 4096, H = 3907;   // 16.0 MP of gray + alpha: 32 MB of rows, still a memory store
  const ga = await ctx.HMPPngBmp.open(png(W, H, 4, (x, y, row, o) => { const t = x < 2048; row[o] = t ? 255 : 50; row[o + 1] = t ? 0 : 255; }));
  const r = { x: 2040, y: 100, w: 16, h: 16, cols: 2, rows: 2 }, g = await ga.render(r);
  check(g[0] === 0 && g[3] === 0 && g[4] === 50 && g[7] === 255, `transparent pixels add no colour (fully clear ${g.slice(0, 4)}, opaque ${g.slice(4, 8)})`);
  const r2 = { x: 2044, y: 100, w: 8, h: 8, cols: 1, rows: 1 }, g2 = await ga.render(r2);
  check(g2[0] === 50 && Math.abs(g2[3] - 128) <= 1, `a half-covered output pixel keeps the opaque colour, half alpha (${g2.slice(0, 4)})`);
  await ga.close();
  const pal = Buffer.from([10, 20, 30, 200, 100, 0]), trns = Buffer.from([255, 0]);
  const pp = await ctx.HMPPngBmp.open(png(4100, 4000, 3, (x, y, row, o) => { row[o] = (x >> 1) & 1; }, [['PLTE', pal], ['tRNS', trns]]));
  const q = await pp.render({ x: 0, y: 0, w: 4100, h: 4000, cols: 410, rows: 400 });
  check(q[0] === 10 && q[1] === 20 && q[2] === 30 && Math.abs(q[3] - 128) <= 1, `colour table with transparency, 10x smaller: half alpha, only the opaque colour (${q.slice(0, 4)})`);
  await pp.close();
}
{ // the averaged copies are optional: when making them fails, the picture still opens and views pick pixels again
  const ctx = mkCtx([here + 'hmp-crc32.js', here + 'visual-viewers/hmp-raster-wasm.js', here + 'visual-viewers/raster-region.js', here + 'visual-viewers/raster-png-bmp.js'], true);
  const real = ctx.HMPRasterRegion.boxReducer; let made = 0;
  ctx.HMPRasterRegion.boxReducer = (...a) => { const b = real(...a); if (made++ === 0) b.line = () => { throw new Error('disk full'); }; return b; };
  const W = 5000, H = 4000, P = await ctx.HMPPngBmp.open(png(W, H, 0, gray)), fit = { x: 0, y: 0, w: W, h: H, cols: 500, rows: 400 }, o = await P.render(fit);
  let same = true; for (let j = 0; j < 400 && same; j++) for (let i = 0; i < 500; i++) if (o[(j * 500 + i) * 4 + 1] !== G(Math.floor((i + .5) * 10), Math.floor((j + .5) * 10))) { same = false; break; }
  const n = await P.render({ x: 1000, y: 700, w: 2500, h: 2000, cols: 500, rows: 400 });
  check(same && P.stats().copies === '' && !P.warnings.length && n[3] === 255, `copies that fail to be made: the picture opens, 10x smaller picks pixels, 5x smaller still averages (${JSON.stringify(P.stats())})`);
  await P.close();
}
{ // every PNG colour type and bit depth: averaging 2 x 2 blocks of one colour gives the colour the picked pixels show
  const opfs = fakeOpfs(), ctx = mkCtx([here + 'hmp-crc32.js', here + 'visual-viewers/hmp-raster-wasm.js', here + 'visual-viewers/raster-region.js', here + 'visual-viewers/raster-png-bmp.js'], true, opfs);
  const W = 4100, H = 3905, CH = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  function pngAny(type, depth, sample, extra = []) {  // sample(bx, by, c) for the 2 x 2 block (bx, by)
    const ch = CH[type], rb = Math.ceil(W * ch * depth / 8), raw = Buffer.alloc(H * (rb + 1));
    for (let y = 0; y < H; y++) {
      const o = y * (rb + 1) + 1, by = y >> 1;
      for (let x = 0; x < W; x++) for (let c = 0; c < ch; c++) {
        const v = sample(x >> 1, by, c), s = x * ch + c;
        if (depth === 8) raw[o + s] = v; else if (depth === 16) { raw[o + 2 * s] = v >> 8; raw[o + 2 * s + 1] = v & 255; }
        else { const bit = s * depth; raw[o + (bit >> 3)] |= v << (8 - depth - (bit & 7)); }
      }
    }
    const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = depth; ihdr[9] = type;
    return new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))], 'm.png');
  }
  const hv = (bx, by, c, m) => ((bx * 7 + by * 13 + c * 5 + ((bx ^ by) & 3) * 11) % (m + 1));
  const pal = Buffer.alloc(256 * 3).map((_, i) => (i * 37 + 11) & 255), trns = Buffer.from(Array.from({ length: 256 }, (_, i) => i % 3 === 0 ? 0 : (i * 53) & 255));
  const cases = [];
  for (const d of [1, 2, 4, 8, 16]) cases.push([`gray ${d}-bit`, 0, d, (bx, by, c) => hv(bx, by, c, (1 << d) - 1)]);
  cases.push(['gray 8-bit, transparent key', 0, 8, (bx, by) => hv(bx, by, 0, 255) & 0xf0, [['tRNS', Buffer.from([0, 0x30])]]]);
  cases.push(['RGB 8-bit, transparent key', 2, 8, (bx, by, c) => (hv(bx, by, 0, 7) === 3 ? [10, 20, 30][c] : hv(bx, by, c, 255)), [['tRNS', Buffer.from([0, 10, 0, 20, 0, 30])]]]);
  cases.push(['RGB 16-bit', 2, 16, (bx, by, c) => hv(bx, by, c, 255) * 257 + ((bx * 31) & 255)]);
  for (const d of [1, 2, 4, 8]) cases.push([`palette ${d}-bit with transparency`, 3, d, (bx, by) => hv(bx, by, 0, (1 << d) - 1), [['PLTE', pal.subarray(0, 3 << d)], ['tRNS', trns.subarray(0, 1 << d)]]]);
  cases.push(['gray + alpha 8-bit', 4, 8, (bx, by, c) => (c ? hv(bx, by, 1, 255) : hv(bx, by, 0, 255))]);
  cases.push(['gray + alpha 16-bit', 4, 16, (bx, by, c) => hv(bx, by, c, 255) * 257]);
  cases.push(['RGBA 8-bit', 6, 8, (bx, by, c) => hv(bx, by, c, 255)]);
  cases.push(['RGBA 16-bit', 6, 16, (bx, by, c) => hv(bx, by, c, 255) * 257 + (bx & 255)]);
  const box = { x: 1000, y: 1000, w: 1024, h: 1024, cols: 512, rows: 512 }, one = { x: 1000, y: 1000, w: 1024, h: 1024, cols: 1024, rows: 1024 };
  for (const [name, type, depth, sample, extra] of cases) {
    const t0 = performance.now(), P = await ctx.HMPPngBmp.open(pngAny(type, depth, sample, extra)), a = await P.render(box), p = await P.render(one), st = P.stats();
    let bad = 0, first = '';
    for (let j = 0; j < 512; j++) for (let i = 0; i < 512; i++) {
      const q = (j * 512 + i) * 4, r = ((2 * j) * 1024 + 2 * i) * 4, al = p[r + 3];
      if (a[q + 3] !== al || (al && (a[q] !== p[r] || a[q + 1] !== p[r + 1] || a[q + 2] !== p[r + 2]))) { if (!bad++) first = `at ${i},${j}: averaged ${a.slice(q, q + 4)} picked ${p.slice(r, r + 4)}`; }
    }
    check(!bad && st.boxed === 1 && st.copies === '4', `${name}: averaged 2x smaller = the picked colours (${bad} differ${first ? ', first ' + first : ''}; ${Math.round(performance.now() - t0)} ms, copies ${st.copies})`);
    await P.close();
  }
  check(opfs.stores() === 0, `no store is left after closing (${opfs.stores()})`);
}
{ // 3. up to 16 MP: picked pixels exactly as before
  const ctx = mkCtx([here + 'hmp-crc32.js', here + 'visual-viewers/hmp-raster-wasm.js', here + 'visual-viewers/raster-region.js', here + 'visual-viewers/raster-png-bmp.js'], true);
  const W = 4000, H = 4000, P = await ctx.HMPPngBmp.open(png(W, H, 0, gray)), r = { x: 3.5, y: 7.25, w: 3990, h: 3980, cols: 798, rows: 796 }, o = await P.render(r);
  let same = true; for (let j = 0; j < r.rows && same; j++) { const Y = Math.floor(r.y + (j + .5) * r.h / r.rows); for (let i = 0; i < r.cols; i++) if (o[(j * r.cols + i) * 4 + 1] !== G(Math.floor(r.x + (i + .5) * r.w / r.cols), Y)) { same = false; break; } }
  check(same && P.stats().boxed === 0 && P.stats().copies === '', '16 MP PNG 5x smaller: the same picked pixels as before, no copies');
  await P.close();
}
console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
