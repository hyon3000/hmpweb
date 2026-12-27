// Node test of the pure APNG module (visual-viewers/apng-core.js): chunk walk, fcTL / acTL, delay rule, standalone frame
// wrapper and the compositing rules on synthetic chunks.   Run: node test-apng-core.mjs
import zlib from 'node:zlib';
await import('./hmp-crc32.js?v=8886fe34');
await import('./visual-viewers/apng-core.js?v=e8d308bf');
const A = globalThis.HmpApng;
let pass = 0, bad = 0;
const ok = (c, m) => { if (c) pass++; else { bad++; console.log('FAIL ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);

// ---- chunk helpers
const ch = (t, d) => A.makeChunk(t, d);
ok(A.isPngBytes(new Uint8Array(A.SIG.concat([0]))), 'signature');
const c1 = ch('tEXt', Uint8Array.of(1, 2, 3));
eq(c1.length, 15, 'chunk length'); eq(A.u32(c1, 0), 3, 'chunk data length'); eq(A.typeOf(c1, 4), 'tEXt', 'chunk type');
eq(globalThis.HmpCrc32.of(c1.subarray(4, 11)), A.u32(c1, 11), 'chunk CRC matches the shared CRC-32');
// pieces give the same bytes as makeChunk
eq(Array.from(A.concat(A.chunkPieces('IDAT', Uint8Array.of(9, 8, 7)))), Array.from(ch('IDAT', Uint8Array.of(9, 8, 7))), 'chunkPieces = makeChunk');

// ---- acTL / fcTL / delay
eq(A.parseActl(Uint8Array.of(0, 0, 1, 244, 0, 0, 0, 3)), { frames: 500, plays: 3 }, 'acTL');
const fc = new Uint8Array(26); A.put32(fc, 0, 7); A.put32(fc, 4, 30); A.put32(fc, 8, 20); A.put32(fc, 12, 5); A.put32(fc, 16, 6); fc.set([0, 25, 0, 100, 2, 1], 20);
eq(A.parseFctl(fc), { seq: 7, w: 30, h: 20, x: 5, y: 6, num: 25, den: 100, dispose: 2, blend: 1 }, 'fcTL');
eq(A.delayMs(1, 10), 100, '1/10 s'); eq(A.delayMs(30, 0), 300, 'den 0 means 100'); eq(A.delayMs(0, 100), 100, 'zero delay -> 100 ms');
eq(A.delayMs(1, 100), 100, '10 ms -> 100 ms'); eq(A.delayMs(2, 100), 20, '20 ms stays'); eq(A.delayMs(11, 1000), 11, '11 ms stays'); eq(A.delayMs(65535, 1), 65535000, 'long delay');

// ---- a synthetic 2-frame APNG with a default image outside the animation, walked and wrapped
const ihdr = new Uint8Array(13); A.put32(ihdr, 0, 4); A.put32(ihdr, 4, 3); ihdr.set([8, 6, 0, 0, 0], 8);
const raw = (w, h, px) => { const b = new Uint8Array((w * 4 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w * 4; x++) b[y * (w * 4 + 1) + 1 + x] = px[x % 4]; return zlib.deflateSync(b); };
const actl = new Uint8Array(8); A.put32(actl, 0, 2); A.put32(actl, 4, 0);
const fctl = (seq, w, h, x, y) => { const d = new Uint8Array(26); A.put32(d, 0, seq); A.put32(d, 4, w); A.put32(d, 8, h); A.put32(d, 12, x); A.put32(d, 16, y); d.set([0, 1, 0, 10, 0, 0], 20); return d; };
const fdat = (seq, z) => { const d = new Uint8Array(4 + z.length); A.put32(d, 0, seq); d.set(z, 4); return d; };
const file = A.concat([new Uint8Array(A.SIG), ch('IHDR', ihdr), ch('acTL', actl), ch('sRGB', Uint8Array.of(0)), ch('tEXt', Uint8Array.of(65)), ch('IDAT', raw(4, 3, [9, 9, 9, 255])),
  ch('fcTL', fctl(0, 2, 2, 1, 1)), ch('fdAT', fdat(1, raw(2, 2, [200, 0, 0, 255]))), ch('fcTL', fctl(2, 1, 1, 0, 0)), ch('fdAT', fdat(3, raw(1, 1, [0, 0, 200, 255]))), ch('IEND', new Uint8Array(0))]);
const chunks = A.pngChunks(file);
eq(chunks.map(c => c.type), ['IHDR', 'acTL', 'sRGB', 'tEXt', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND'], 'chunk walk');
eq(A.pngChunks(file.subarray(0, file.length - 30)).length < chunks.length, true, 'a cut-off file stops the walk');
const fd = chunks[6];
const png = A.concat(A.framePieces(chunks[0].data, 2, 2, chunks.filter(c => A.SHARED.has(c.type)).map(c => c.raw), [fd.data.subarray(4)]));
const wc = A.pngChunks(png);
eq(wc.map(c => c.type), ['IHDR', 'sRGB', 'IDAT', 'IEND'], 'standalone frame: IHDR, shared chunks (no text), IDAT, IEND');
eq([A.u32(wc[0].data, 0), A.u32(wc[0].data, 4), wc[0].data[8], wc[0].data[9]], [2, 2, 8, 6], 'standalone frame IHDR = frame size, same depth and colour type');
ok(wc.every(c => globalThis.HmpCrc32.of(c.raw.subarray(4, c.raw.length - 4)) === A.u32(c.raw, c.raw.length - 4)), 'all CRCs of the standalone frame are valid');
eq(Array.from(zlib.inflateSync(wc[2].data)), Array.from(zlib.inflateSync(fd.data.subarray(4))), 'IDAT = the fdAT data without its sequence number');

// ---- compositor
const solid = (w, h, c) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) d.set(c, i * 4); return d; };
const px = (cp, W, x, y) => Array.from(cp.canvas.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
const R = [255, 0, 0, 255], G = [0, 255, 0, 255], B = [0, 0, 255, 255], T = [0, 0, 0, 0];
const rect = (x, y, w, h, dispose, blend) => ({ x, y, w, h, dispose, blend });
for (const disp of [0, 1, 2]) for (const bl of [0, 1]) {
  // base: full red; frame 1 (dispose `disp`, blend `bl`) green rect with half-transparent pixel; frame 2 small blue rect
  const c = A.compositor(4, 4); c.apply(rect(0, 0, 4, 4, 0, 0), solid(4, 4, R));
  const half = solid(2, 2, [0, 255, 0, 255]); half.set([0, 255, 0, 128], 0);
  c.apply(rect(1, 1, 2, 2, disp, bl), half);
  const a = px(c, 4, 1, 1), b = px(c, 4, 2, 2);
  if (bl === 0) eq(a, [0, 255, 0, 128], `disp ${disp} source: half pixel replaces`); else eq([a[0] > 100 && a[0] < 140, a[1] > 100 && a[1] < 140, a[3]], [true, true, 255], `disp ${disp} over: red under half green is ~mix, opaque (${a})`);
  eq(b, G, `disp ${disp} bl ${bl}: opaque pixel`);
  c.apply(rect(0, 0, 1, 1, 0, 0), solid(1, 1, B));              // next frame: the previous frame's dispose is applied first
  eq(px(c, 4, 0, 0), B, 'blue drawn');
  const after = px(c, 4, 2, 2);
  eq(after, disp === 0 ? G : disp === 1 ? T : R, `disp ${disp} bl ${bl}: area of frame 1 afterwards`);
  eq(px(c, 4, 3, 3), R, 'outside untouched');
}
// the first frame with dispose PREVIOUS is treated as BACKGROUND
{ const c = A.compositor(2, 2); c.apply(rect(0, 0, 2, 2, 2, 0), solid(2, 2, R)); c.apply(rect(0, 0, 1, 1, 0, 0), solid(1, 1, G)); eq(px(c, 2, 1, 1), T, 'first frame dispose previous = background'); }
// banded drawing equals whole drawing
{ const a = A.compositor(3, 3), b = A.compositor(3, 3), d = new Uint8ClampedArray(3 * 3 * 4).map((_, i) => (i * 37) & 255); a.apply(rect(0, 0, 3, 3, 0, 1), d);
  const f = rect(0, 0, 3, 3, 0, 1); b.begin(f); b.draw(f, d.subarray(0, 12), 0, 1); b.draw(f, d.subarray(12), 1, 2); eq(Array.from(a.canvas), Array.from(b.canvas), 'banded = whole'); }
// frame partly outside the canvas is clipped, never throws
{ const c = A.compositor(2, 2); c.apply(rect(1, 1, 3, 3, 1, 0), solid(3, 3, G)); c.apply(rect(0, 0, 1, 1, 0, 0), solid(1, 1, B)); eq(px(c, 2, 1, 1), T, 'clipped frame disposed'); }
// reset
{ const c = A.compositor(2, 2); c.apply(rect(0, 0, 2, 2, 0, 0), solid(2, 2, R)); c.reset(); eq(px(c, 2, 0, 0), T, 'reset clears'); }
// key frames
ok(A.isKeyFrame(rect(0, 0, 4, 4, 0, 0), 3, 4, 4), 'full source frame is a key frame'); ok(!A.isKeyFrame(rect(0, 0, 4, 4, 0, 1), 3, 4, 4), 'over frame is not');
ok(!A.isKeyFrame(rect(0, 0, 4, 4, 2, 0), 3, 4, 4), 'dispose previous is not'); ok(!A.isKeyFrame(rect(1, 0, 3, 4, 0, 0), 3, 4, 4), 'small frame is not'); ok(A.isKeyFrame(rect(1, 1, 1, 1, 0, 1), 0, 4, 4), 'frame 0 is');
console.log(`apng-core: ${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
