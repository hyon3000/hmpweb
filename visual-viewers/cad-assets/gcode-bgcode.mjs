// Binary G-code (.bgcode) reader, written from the public file-format description (prusa3d/libbgcode doc/specifications.md: file header, block header,
// block parameters, block types, encodings) and the public MeatPack and heatshrink formats. No libbgcode code is used or ported.
//
// bgcodeSource(file) -> {stream(), enc:'utf-8', size, name, kv:[[key,value]...], bgcode:true}
//   * kv: key/value pairs of the file / printer / print / slicer metadata blocks (INI text): filament colours, times, nozzle ... The processor reads them like header comments.
//   * stream(): a ReadableStream of the decoded G-code text bytes (blocks are read, inflated / unpacked one at a time, thumbnails are skipped), ready for parseGcodeBytes.
// Compression: 0 none, 1 deflate (zlib stream, raw deflate also accepted), 2 heatshrink (window 11, lookahead 4), 3 heatshrink (window 12, lookahead 4).
// G-code encoding: 0 none, 1 MeatPack, 2 MeatPack keeping comment lines (comments are ordinary unpackable characters or sit between 'disable/enable packing' commands: both decode).
const MAGIC = 0x45444347;   // 'GCDE' little endian
const TYPE = { FILE: 0, GCODE: 1, SLICER: 2, PRINTER: 3, PRINT: 4, THUMB: 5 };

export function isBgcodeHeader(b) { return b.length >= 4 && b[0] === 0x47 && b[1] === 0x43 && b[2] === 0x44 && b[3] === 0x45; }

async function inflate(data) {
  for (const fmt of ['deflate', 'deflate-raw']) {
    try { return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream(fmt))).arrayBuffer()); } catch (e) { if (fmt === 'deflate-raw') throw e; }
  }
}
// heatshrink decoder: bits are read MSB first; tag bit 1 = literal byte (8 bits); tag 0 = back-reference: index (W bits, offset = index + 1) then count (L bits, length = count + 1).
export function heatshrinkDecode(inp, outSize, W, Lk) {
  const out = new Uint8Array(outSize); let o = 0, bytePos = 0, bit = 0;
  const bits = n => { let v = 0; for (let i = 0; i < n; i++) { if (bytePos >= inp.length) return -1; v = v << 1 | (inp[bytePos] >> (7 - bit) & 1); if (++bit === 8) { bit = 0; bytePos++; } } return v; };
  while (o < outSize) {
    const tag = bits(1); if (tag < 0) break;
    if (tag === 1) { const v = bits(8); if (v < 0) break; out[o++] = v; }
    else {
      const idx = bits(W); if (idx < 0) break; const cnt = bits(Lk); if (cnt < 0) break;
      const off = idx + 1, len = cnt + 1;
      for (let i = 0; i < len && o < outSize; i++, o++) out[o] = o - off >= 0 ? out[o - off] : 0;
    }
  }
  if (o !== outSize) throw Error('Corrupt heatshrink block');
  return out;
}
// MeatPack: each byte holds two 4-bit codes (low nibble first): 0-9 digits, 10 '.', 11 ' ' (or 'E' in no-spaces mode), 12 '\n', 13 'G', 14 'X', 15 = the real character follows
// the packed byte (unpacked characters appear in order). Two 0xFF bytes announce a command byte: 251 enable packing, 250 disable, 249 reset, 253 toggle, 247 no-spaces on, 246 off.
export class MeatPack {
  constructor() { this.pack = true; this.nosp = false; this.st = 0; this.keep = 0; this.second = 0; }
  _lut(c) { return c < 10 ? 48 + c : c === 10 ? 46 : c === 11 ? (this.nosp ? 69 : 32) : c === 12 ? 10 : c === 13 ? 71 : 88; }
  decode(inp) {
    const out = new Uint8Array(inp.length * 2 + 8); let o = 0;
    for (let i = 0; i < inp.length; i++) {
      const c = inp[i];
      switch (this.st) {
        case 1: if (c === 255) { this.st = 2; } else { out[o++] = c; this.st = 3; } continue;           // after 0xFF: command signal, or both nibbles unpacked
        case 2: this.st = 0; if (c === 251) this.pack = true; else if (c === 250) this.pack = false; else if (c === 249) { this.pack = false; this.nosp = false; } else if (c === 253) this.pack = !this.pack; else if (c === 247) this.nosp = true; else if (c === 246) this.nosp = false; continue;
        case 3: out[o++] = c; this.st = 0; continue;                                                    // second of two unpacked characters
        case 4: out[o++] = c; out[o++] = this.second; this.st = 0; continue;                          // first unpacked, second was packed
        case 5: out[o++] = c; this.st = 0; continue;                                                    // second unpacked
      }
      if (c === 255) { this.st = 1; continue; }
      if (!this.pack) { out[o++] = c; continue; }
      const lo = c & 15, hi = c >> 4;
      if (lo === 15) { this.second = this._lut(hi); this.st = 4; }
      else if (hi === 15) { out[o++] = this._lut(lo); this.st = 5; }
      else { out[o++] = this._lut(lo); out[o++] = this._lut(hi); }
    }
    return out.subarray(0, o);
  }
}
const u16 = (b, o) => b[o] | b[o + 1] << 8, u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
async function readBytes(file, a, n) { return new Uint8Array(await file.slice(a, a + n).arrayBuffer()); }
// Reads one block header at `pos`; returns {type, comp, usz, csz, paramLen, dataAt, next} or null at the end.
async function blockAt(file, pos, cks) {
  if (pos + 8 > file.size) return null;
  const h = await readBytes(file, pos, 12), type = u16(h, 0), comp = u16(h, 2), usz = u32(h, 4), hl = comp ? 12 : 8, csz = comp ? u32(h, 8) : usz;
  if (type > 5 || comp > 3) throw Error('Unknown bgcode block');
  const pl = type === TYPE.THUMB ? 6 : 2, dataAt = pos + hl + pl;
  return { type, comp, usz, csz, hl, pl, dataAt, next: dataAt + csz + cks, pos };
}
async function blockData(file, b) {
  const raw = await readBytes(file, b.dataAt, b.csz);
  if (b.comp === 0) return raw;
  if (b.comp === 1) return inflate(raw);
  return heatshrinkDecode(raw, b.usz, b.comp === 2 ? 11 : 12, 4);
}
function iniPairs(bytes, out) {
  for (const l of new TextDecoder().decode(bytes).split(/\r?\n/)) { const e = l.indexOf('='); if (e > 0) out.push([l.slice(0, e).trim(), l.slice(e + 1).trim()]); }
}
export async function bgcodeSource(file) {
  const h = await readBytes(file, 0, 10);
  if (u32(h, 0) !== MAGIC) throw Error('Not a binary G-code file');
  const version = u32(h, 4), cksType = u16(h, 8), cks = cksType === 1 ? 4 : 0;
  if (version !== 1 || cksType > 1) throw Error('Unsupported binary G-code version');
  const kv = []; let pos = 10, first = null;
  for (;;) {
    const b = await blockAt(file, pos, cks); if (!b) break;
    if (b.type === TYPE.GCODE) { first = b; break; }
    if (b.type !== TYPE.THUMB && b.csz < 8 * 1048576) iniPairs(await blockData(file, b), kv);
    pos = b.next;
  }
  const stream = () => {
    let at = first ? first.pos : file.size; const mp = new MeatPack();
    return new ReadableStream({
      async pull(ctl) {
        for (;;) {
          const b = await blockAt(file, at, cks); if (!b) { ctl.close(); return; }
          at = b.next;
          if (b.type === TYPE.GCODE) {
            const enc = u16(await readBytes(file, b.pos + b.hl, 2), 0), d = await blockData(file, b);
            ctl.enqueue(enc === 0 ? d : mp.decode(d)); return;
          }
          if (b.type !== TYPE.GCODE && b.type !== TYPE.THUMB) { /* trailing metadata: ignored */ }
        }
      },
    });
  };
  return { stream, enc: 'utf-8', size: file.size, name: file.name || 'file.bgcode', kv, bgcode: true };
}
