// Minimal .bgcode WRITER for tests, written from the public format description (file header, block header / parameters / data / CRC32, deflate, heatshrink,
// MeatPack). It is only meant to exercise the reader in visual-viewers/cad-assets/gcode-bgcode.mjs.
import zlib from 'node:zlib';
const le = (n, bytes) => { const b = Buffer.alloc(bytes); b.writeUIntLE(n, 0, bytes); return b; };
function heatshrinkEncode(inp, W, L) {
  const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(v >> i & 1); };
  const win = 1 << W, maxLen = 1 << L;
  for (let i = 0; i < inp.length;) {
    let best = 0, bo = 0;
    for (let o = 1; o <= Math.min(win, i); o++) { let l = 0; while (l < maxLen && i + l < inp.length && inp[i + l - o] === inp[i + l]) l++; if (l > best) { best = l; bo = o; if (l === maxLen) break; } }
    if (best >= 3) { put(0, 1); put(bo - 1, W); put(best - 1, L); i += best; } else { put(1, 1); put(inp[i], 8); i++; }
  }
  const out = Buffer.alloc(Math.ceil(bits.length / 8)); bits.forEach((b, i) => { if (b) out[i >> 3] |= 0x80 >> (i & 7); }); return out;
}
const PACK = new Map([...'0123456789'].map((c, i) => [c.charCodeAt(0), i]).concat([[46, 10], [10, 12], [71, 13], [88, 14]]));
// style: 'plain' packs everything (comment characters become escaped characters); 'toggle' writes comment lines raw between disable/enable commands. noSpaces drops spaces of code lines.
function meatpack(text, { noSpaces = false, style = 'plain' } = {}) {
  const out = [Buffer.from([255, 255, 251])]; if (noSpaces) out.push(Buffer.from([255, 255, 247]));
  const code = noSpaces ? 69 : 32; const map = new Map(PACK); map.set(code, 11);
  const lines = text.split('\n'); if (lines[lines.length - 1] === '') lines.pop();
  let cur = [];
  const flushPacked = () => {
    if (cur.length % 2) cur.push(10);
    const b = [];
    for (let i = 0; i < cur.length; i += 2) {
      const a = cur[i], c = cur[i + 1], pa = map.get(a), pc = map.get(c);
      if (pa !== undefined && pc !== undefined) b.push(pa | pc << 4);
      else if (pa === undefined && pc !== undefined) b.push(0x0f | pc << 4, a);
      else if (pa !== undefined && pc === undefined) b.push(pa | 0xf0, c);
      else b.push(0xff, a, c);
    }
    out.push(Buffer.from(b)); cur = [];
  };
  for (let l of lines) {
    const comment = l.trimStart().startsWith(';');
    if (comment && style === 'toggle') { flushPacked(); out.push(Buffer.from([255, 255, 250]), Buffer.from(l + '\n'), Buffer.from([255, 255, 251])); continue; }
    if (noSpaces && !comment) l = l.replace(/ /g, '');
    for (const ch of Buffer.from(l + '\n')) cur.push(ch);
    if (cur.length % 2 === 0) {/* keep going */}
  }
  flushPacked(); return Buffer.concat(out);
}
// opts: {comp: 0..3 (data compression), enc: 0|1|2 (gcode encoding), style, noSpaces, checksum, blockSize}
export function encodeBgcode(gcode, opts = {}) {
  const { comp = 1, enc = 0, checksum = true, blockSize = 65536, kv = {} } = opts, parts = [Buffer.concat([Buffer.from('GCDE'), le(1, 4), le(checksum ? 1 : 0, 2)])];
  const block = (type, params, data, c) => {
    let body = data; if (c === 1) body = zlib.deflateSync(data); else if (c === 2) body = heatshrinkEncode(data, 11, 4); else if (c === 3) body = heatshrinkEncode(data, 12, 4);
    const head = c ? Buffer.concat([le(type, 2), le(c, 2), le(data.length, 4), le(body.length, 4)]) : Buffer.concat([le(type, 2), le(0, 2), le(data.length, 4)]);
    const b = Buffer.concat([head, params, body]); parts.push(b); if (checksum) parts.push(le(zlib.crc32(b), 4));
  };
  const ini = o => Buffer.from(Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  block(0, le(0, 2), ini({ Producer: 'Test 1.0' }), 0);
  block(3, le(0, 2), ini({ printer_model: 'TESTPRINTER', nozzle_diameter: '0.4', ...kv.printer }), 0);
  block(5, Buffer.concat([le(0, 2), le(16, 2), le(16, 2)]), Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]), 0);
  block(4, le(0, 2), ini({ 'filament used [mm]': '1234.5', 'filament used [g]': '3.7', 'estimated printing time (normal mode)': '0h 5m 0s', ...kv.print }), 1);
  block(2, le(0, 2), ini({ filament_colour: '#112233;#445566', filament_diameter: '1.75', ...kv.slicer }), comp);
  const src = Buffer.from(gcode);
  for (let i = 0; i < src.length; i += blockSize) {
    let end = Math.min(src.length, i + blockSize); if (end < src.length) { const nl = src.lastIndexOf(10, end - 1); if (nl > i) end = nl + 1; }
    const chunk = src.subarray(i, end); i = end - blockSize;
    block(1, le(enc, 2), enc ? meatpack(chunk.toString('latin1'), { noSpaces: opts.noSpaces, style: opts.style }) : chunk, comp);
  }
  return Buffer.concat(parts);
}
