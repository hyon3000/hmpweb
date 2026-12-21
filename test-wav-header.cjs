// Byte-identity of the shared WAV header writer against the former per-file copies (copied verbatim below).
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const c = {}; c.self = c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(__dirname, 'hmp-wav-header.js'), 'utf8'), c);
const W = c.HmpWavHeader;
const eq = (a, b, m) => { assert.strictEqual(Buffer.from(a).toString('hex'), Buffer.from(b).toString('hex'), m); };
// old hmp-stream-wav header (PCM16)
function oldStream(frames, rate, channels) { const data = frames * channels * 2, rf64 = data + 36 > 0xffffffff, n = rf64 ? 80 : 44; const b = new Uint8Array(n), d = new DataView(b.buffer), str = (p, s) => { for (let i = 0; i < s.length; i++) b[p + i] = s.charCodeAt(i) }, u32 = (p, v) => d.setUint32(p, v, true), u16 = (p, v) => d.setUint16(p, v, true);
  str(0, rf64 ? 'RF64' : 'RIFF'); u32(4, rf64 ? 0xffffffff : data + 36); str(8, 'WAVE'); let p = 12;
  if (rf64) { str(p, 'ds64'); u32(p + 4, 28); d.setBigUint64(p + 8, BigInt(data + n - 8), true); d.setBigUint64(p + 16, BigInt(data), true); d.setBigUint64(p + 24, BigInt(frames), true); u32(p + 32, 0); p += 36; }
  str(p, 'fmt '); u32(p + 4, 16); u16(p + 8, 1); u16(p + 10, channels); u32(p + 12, rate); u32(p + 16, rate * channels * 2); u16(p + 20, channels * 2); u16(p + 22, 16); str(p + 24, 'data'); u32(p + 28, rf64 ? 0xffffffff : data); return b; }
function oldStore(N, nch, sr, bits, metaLen, forced) { const float = bits === 32, bps = bits / 8, dataBytes = N * nch * bps, pad = dataBytes & 1;
  const rf64 = !!forced || 36 + dataBytes + pad + metaLen > 4294967000, hl = rf64 ? 80 : 44, totalSize = hl - 8 + dataBytes + pad + metaLen;
  const head = new DataView(new ArrayBuffer(hl)), tx = (o, s) => { for (let i = 0; i < 4; i++) head.setUint8(o + i, s.charCodeAt(i)); };
  let o0 = 0; if (rf64) { tx(0, 'RF64'); head.setUint32(4, 0xFFFFFFFF, true); tx(8, 'WAVE'); tx(12, 'ds64'); head.setUint32(16, 28, true); head.setBigUint64(20, BigInt(totalSize), true); head.setBigUint64(28, BigInt(dataBytes), true); head.setBigUint64(36, BigInt(N), true); head.setUint32(44, 0, true); o0 = 36; }
  else { tx(0, 'RIFF'); head.setUint32(4, totalSize, true); tx(8, 'WAVE'); }
  tx(o0 + 12, 'fmt '); head.setUint32(o0 + 16, 16, true); head.setUint16(o0 + 20, float ? 3 : 1, true); head.setUint16(o0 + 22, nch, true); head.setUint32(o0 + 24, sr, true); head.setUint32(o0 + 28, sr * nch * bps, true); head.setUint16(o0 + 32, nch * bps, true); head.setUint16(o0 + 34, bits, true); tx(o0 + 36, 'data'); head.setUint32(o0 + 40, rf64 ? 0xFFFFFFFF : dataBytes, true);
  return new Uint8Array(head.buffer); }
function oldEnc(n, nc, sr, bits, metaLen) { const bps = bits / 8, dataBytes = n * nc * bps, float = bits === 32; const head = new DataView(new ArrayBuffer(44)), tx = (o, s) => { for (let i = 0; i < 4; i++) head.setUint8(o + i, s.charCodeAt(i)); };
  const total = 36 + dataBytes + (dataBytes & 1) + metaLen;
  tx(0, 'RIFF'); head.setUint32(4, total, true); tx(8, 'WAVE'); tx(12, 'fmt '); head.setUint32(16, 16, true); head.setUint16(20, float ? 3 : 1, true); head.setUint16(22, nc, true); head.setUint32(24, sr, true); head.setUint32(28, sr * nc * bps, true); head.setUint16(32, nc * bps, true); head.setUint16(34, bits, true); tx(36, 'data'); head.setUint32(40, dataBytes, true); return new Uint8Array(head.buffer); }
function oldRec(data, rate, ch) { const b = new ArrayBuffer(44), v = new DataView(b); const tag = (o, t) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + data, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, data, true); return new Uint8Array(b); }
let n = 0;
for (const frames of [1, 777, 44100 * 60, 2 ** 31]) for (const rate of [8000, 44100, 48000, 96000]) for (const ch of [1, 2]) { // stream: RF64 only when huge
  eq(W.make({ frames, rate, channels: ch, rf64: frames * ch * 2 + 36 > 0xffffffff }), oldStream(frames, rate, ch), 'stream'); n++;
  const data = frames * ch * 2; if (data + 36 <= 0xffffffff) { eq(W.make({ dataBytes: data, rate, channels: ch }), oldRec(data, rate, ch), 'rec'); n++; } }
for (const bits of [8, 16, 24, 32]) for (const nch of [1, 2, 6]) for (const N of [1, 1001, 12345678]) for (const metaLen of [0, 100]) {
  const dataBytes = N * nch * bits / 8, pad = dataBytes & 1;
  eq(W.make({ frames: N, rate: 48000, channels: nch, bits, float: bits === 32, extra: pad + metaLen }), oldEnc(N, nch, 48000, bits, metaLen), 'enc'); n++;
  for (const forced of [false, true]) { const rf64 = forced || 36 + dataBytes + pad + metaLen > 4294967000; eq(W.make({ frames: N, rate: 48000, channels: nch, bits, float: bits === 32, extra: pad + metaLen, rf64 }), oldStore(N, nch, 48000, bits, metaLen, forced), 'store'); n++; } }
eq(W.make({ frames: 2 ** 31, rate: 48000, channels: 2, bits: 24, extra: 1, rf64: true }), oldStore(2 ** 31, 2, 48000, 24, 0, false).length ? oldStore(2 ** 31, 2, 48000, 24, 1 - ((2 ** 31 * 6) & 1), false) : null, 'big store'); n++;
console.log('wav header tests: ' + n + ' byte-identical comparisons passed');
// junk option: 80-byte plain header, same fields as RF64's layout, data starts at 80; default output unchanged (checked above)
{ const h = W.make({ dataBytes: 1000, rate: 44100, channels: 2, junk: true }), d = new DataView(h.buffer), tag = p => String.fromCharCode(...h.slice(p, p + 4));
  assert.strictEqual(h.length, 80); assert.strictEqual(tag(0), 'RIFF'); assert.strictEqual(d.getUint32(4, true), 72 + 1000); assert.strictEqual(tag(12), 'JUNK'); assert.strictEqual(tag(48), 'fmt '); assert.strictEqual(tag(72), 'data'); assert.strictEqual(d.getUint32(76, true), 1000);
  const r = W.make({ dataBytes: 1000, rate: 44100, channels: 2, junk: true, rf64: true }); assert.strictEqual(Buffer.from(r).toString('hex'), Buffer.from(W.make({ dataBytes: 1000, rate: 44100, channels: 2, rf64: true })).toString('hex'));
  const big = W.make({ dataBytes: 5e9, rate: 48000, channels: 2, rf64: true }), bd = new DataView(big.buffer); assert.strictEqual(tag.call ? String.fromCharCode(...big.slice(0, 4)) : '', 'RF64'); assert.strictEqual(Number(bd.getBigUint64(28, true)), 5e9);
  console.log('junk / RF64 recorder header checks passed'); }
