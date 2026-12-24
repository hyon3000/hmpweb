// The PSD viewer (hmp-psd-viewer.js) and the bounded raster reader (visual-viewers/raster-region.js) now share ONE parser
// (visual-viewers/psd-parse.js). This test proves the pixels did not change: synthetic PSDs are rendered through both readers and
// compared with sha256 hashes recorded from the code as it was BEFORE the refactor (tests/psd-viewer-baseline.json).
// Run: node test-psd-viewer-same-pixels.mjs          Re-record (only with the old code!): node test-psd-viewer-same-pixels.mjs --record <old-viewer.js> <old-raster-region.js>
import vm from 'node:vm';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { makePsd, resourceBlock } from './tests/psd-synth.mjs';
const here = new URL('.', import.meta.url).pathname;
const rec = process.argv[2] === '--record';
let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const hash = a => crypto.createHash('sha256').update(a).digest('hex');
const mkCtx = (extra = []) => {
  const sb = { Blob, TextDecoder, TextEncoder, console, setInterval() { }, addEventListener() { }, removeEventListener() { }, ReadableStream, DecompressionStream, CompressionStream, AbortController, queueMicrotask, setTimeout, Promise };
  sb.document = { readyState: 'complete', getElementById() { return null; }, addEventListener() { } };
  vm.createContext(sb); sb.globalThis = sb; sb.self = sb;
  for (const f of extra) vm.runInContext(fs.readFileSync(f, 'utf8'), sb, { filename: f });
  return sb;
};
// deterministic pictures
const grad = (c, x, y) => (x * 7 + y * 13 + c * 61 + ((x >> 3) & 1) * 40) & 255;
const flat = (c, x, y) => (y < 20 ? 200 : x < 30 ? 10 : 90 + c) & 255;
const sixteen = (c, x, y) => (x * 311 + y * 517 + c * 4001) & 65535;
const res = resourceBlock(1005, new Uint8Array([0, 72, 0, 0, 0, 1, 0, 1, 0, 72, 0, 0, 0, 1, 0, 1]));
const cases = [
  ['rgb8 raw', { width: 70, height: 45, pix: grad }],
  ['rgb8 rle', { width: 70, height: 45, rle: true, pix: flat }],
  ['rgb8 rle noisy', { width: 64, height: 33, rle: true, pix: grad }],
  ['gray8 raw', { width: 50, height: 40, mode: 1, pix: grad }],
  ['gray8 rle', { width: 50, height: 40, mode: 1, rle: true, pix: flat }],
  ['rgb16 raw', { width: 40, height: 30, depth: 16, pix: sixteen }],
  ['rgb16 rle', { width: 40, height: 30, depth: 16, rle: true, pix: sixteen }],
  ['rgba8 rle + resources + layer filler', { width: 66, height: 31, channels: 4, rle: true, pix: grad, resources: res, layerFiller: new Uint8Array([0, 0, 0, 8, 0, 1, 0, 0, 0, 0, 0, 0]), colorMode: new Uint8Array(5) }],
  ['psb rgb8 rle', { width: 55, height: 28, psb: true, rle: true, pix: flat, layerFiller: new Uint8Array(10) }],
  ['psb rgb8 raw', { width: 55, height: 28, psb: true, pix: grad }],
];
const rects = w => [{ x: 0, y: 0, w, h: 0, cols: 0, rows: 0 }];
const viewRects = (w, h) => [
  { x: 0, y: 0, w, h, cols: w, rows: h },
  { x: 0, y: 0, w, h, cols: Math.max(1, w >> 2), rows: Math.max(1, h >> 2) },
  { x: 3, y: 2, w: w - 6, h: h - 5, cols: 33, rows: 21 },
  { x: -5, y: -5, w: w + 12, h: h + 12, cols: 40, rows: 40 },
];
async function runViewer(ctx, bytes, w, h) {
  const out = [];
  const info = await ctx.hmpPsd.open(new Blob([bytes]));
  for (const r of viewRects(w, h)) out.push(hash(await info.render(r)));
  return out;
}
async function runRaster(ctx, bytes, w, h) {
  const out = [];
  const info = await ctx.HMPRasterRegion.openPSD(new Blob([bytes]), new AbortController().signal);
  out.push(info.width + 'x' + info.height + ' ' + info.format);
  for (const r of viewRects(w, h)) out.push(hash(await info.render(r, new AbortController().signal)));
  await info.close();
  return out;
}
async function all(viewerFile, rasterFile, withParser) {
  const pre = withParser ? [here + 'visual-viewers/psd-parse.js'] : [];
  const v = mkCtx([...pre, viewerFile]), r = mkCtx([...pre, rasterFile]);
  const res = {};
  for (const [name, spec] of cases) {
    const bytes = makePsd(spec);
    const row = {};
    try { row.viewer = (spec.depth === 16 || spec.channels === 4 || true) ? await runViewer(v, bytes, spec.width, spec.height) : null; } catch (e) { row.viewer = 'error'; }
    try { row.raster = await runRaster(r, bytes, spec.width, spec.height); } catch (e) { row.raster = 'error: ' + e.message.slice(0, 60); }
    res[name] = row;
  }
  // damaged files must still fail (both readers)
  for (const [name, mut] of [['truncated', b => b.subarray(0, b.length - 40)], ['bad signature', b => { const c = b.slice(); c[0] = 0x41; return c; }]]) {
    const bytes = mut(makePsd(cases[1][1])); const row = {};
    try { await runViewer(v, bytes, 70, 45); row.viewer = 'opened'; } catch { row.viewer = 'rejected'; }
    try { await runRaster(r, bytes, 70, 45); row.raster = 'opened'; } catch { row.raster = 'rejected'; }
    res['damaged: ' + name] = row;
  }
  return res;
}
const baseFile = here + 'tests/psd-viewer-baseline.json';
if (rec) {
  const got = await all(process.argv[3], process.argv[4], false);
  fs.writeFileSync(baseFile, JSON.stringify(got, null, 1)); console.log('recorded ' + Object.keys(got).length + ' cases'); process.exit(0);
}
const want = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
const got = await all(here + 'hmp-psd-viewer.js', here + 'visual-viewers/raster-region.js', true);
for (const k of Object.keys(want)) {
  check(JSON.stringify(got[k]?.viewer) === JSON.stringify(want[k].viewer), `viewer: ${k} gives the same pixels as before` + (want[k].viewer === 'error' ? ' (error before and after)' : ''));
  check(JSON.stringify(got[k]?.raster) === JSON.stringify(want[k].raster), `raster-region: ${k} gives the same pixels as before` + (typeof want[k].raster === 'string' ? ' (' + want[k].raster + ')' : ''));
}
// the structure parser exists exactly once: neither reader keeps its own copy of the section walk or PackBits loop
const viewerSrc = fs.readFileSync(here + 'hmp-psd-viewer.js', 'utf8'), rasterSrc = fs.readFileSync(here + 'visual-viewers/raster-region.js', 'utf8');
check(!/\b8BPS\b|0x3842494d|0x38425053/.test(viewerSrc + rasterSrc), 'no PSD signature parsing is left in the viewer or the raster reader');
check(/HMPPsdParse/.test(viewerSrc) && /HMPPsdParse/.test(rasterSrc), 'both readers call the shared HMPPsdParse module');
console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
