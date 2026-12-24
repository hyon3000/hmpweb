// PNG at full depth: every colour type and depth round trip, Adam7 and all five filters (written here by an independent
// writer on node:zlib), palette / tRNS to 16-bit RGBA, metadata chunks, inserting chunks into a finished PNG, damage.
import zlib from 'node:zlib';
import { decodePng, toRgba16, encodePng, insertPngChunks, pngChunkList, pngChunk, storedZlib, physFromDpi, dpiFromPhys, PNG_LIMITS } from '../png-codec.mjs?v=0';

const CH = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const o = Buffer.alloc(12 + data.length); o.writeUInt32BE(data.length, 0); o.write(type, 4, 'latin1'); Buffer.from(data).copy(o, 8); o.writeUInt32BE(crc32(o.subarray(4, 8 + data.length)), 8 + data.length); return o; };
/** An independent PNG writer: Adam7 or not, filter (row % 5) on every row, any colour type / depth. */
export function testPng({ w, h, ct, depth, samples, interlace = 0, palette = null, trns = null, extra = [] }) {
  const ch = CH[ct], passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const bpp = Math.max(1, (ch * depth) >> 3), out = [];
  let rowNo = 0;
  for (const [xs, ys, dx, dy] of passes) {
    const pw = xs >= w ? 0 : Math.ceil((w - xs) / dx), ph = ys >= h ? 0 : Math.ceil((h - ys) / dy);
    if (!pw || !ph) continue;
    const rb = Math.ceil(pw * ch * depth / 8);
    let prev = new Uint8Array(rb);
    for (let y = 0; y < ph; y++) {
      const raw = new Uint8Array(rb);
      for (let x = 0; x < pw; x++) for (let c = 0; c < ch; c++) {
        const v = samples[((ys + y * dy) * w + xs + x * dx) * ch + c], i = x * ch + c;
        if (depth === 16) { raw[i * 2] = v >> 8; raw[i * 2 + 1] = v & 255; } else if (depth === 8) raw[i] = v;
        else raw[(i * depth) >> 3] |= v << (8 - depth - ((i * depth) & 7));
      }
      const f = rowNo++ % 5, row = new Uint8Array(rb + 1); row[0] = f;
      for (let i = 0; i < rb; i++) {
        const a = i >= bpp ? raw[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c), pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        row[i + 1] = (raw[i] - [0, a, b, (a + b) >> 1, pr][f]) & 255;
      }
      out.push(row); prev = raw;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = ct; ihdr[12] = interlace;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)),
    ...(palette ? [chunk('PLTE', palette)] : []), ...(trns ? [chunk('tRNS', trns)] : []), chunk('IDAT', zlib.deflateSync(Buffer.concat(out))), chunk('IEND', [])]));
}
const rnd = (seed) => () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
function picture(w, h, ch, max, seed = 1) { // gradients plus noise: every filter is useful somewhere
  const r = rnd(seed), s = new (max > 255 ? Uint16Array : Uint8Array)(w * h * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) s[(y * w + x) * ch + c] = Math.min(max, Math.round(((x * (c + 1) + y * 3) / (w + h)) * max * 0.8 + r() * max * 0.2));
  return s;
}
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const idatOf = b => Buffer.concat(pngChunkList(b).chunks.filter(c => c.type === 'IDAT').map(c => Buffer.from(c.data)));

export default async function (t) {
  // 1. every colour type and depth, both through our writer and the independent one (Adam7 and every filter)
  for (const [ct, depths] of [[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]]) for (const depth of depths) {
    const w = 37, h = 23, ch = CH[ct], max = ct === 3 ? Math.min(255, (1 << depth) - 1) : (1 << depth) - 1, s = picture(w, h, ch, max, ct * 31 + depth);
    const pal = ct === 3 ? Uint8Array.from({ length: (max + 1) * 3 }, (_, i) => (i * 53) & 255) : null;
    const mine = await encodePng({ width: w, height: h, colorType: ct, depth, samples: s, palette: pal });
    const d1 = await decodePng(mine);
    t.ok(d1.width === w && d1.height === h && d1.depth === depth && d1.colorType === ct && eq(d1.samples, s) && !d1.warnings.length, `encode/decode ct ${ct} depth ${depth}: samples identical`);
    for (const interlace of [0, 1]) {
      const d2 = await decodePng(testPng({ w, h, ct, depth, samples: s, interlace, palette: pal }));
      t.ok(eq(d2.samples, s) && d2.interlace === interlace && !d2.warnings.length, `independent writer ct ${ct} depth ${depth}${interlace ? ' Adam7' : ''}, all filters: samples identical`);
    }
  }
  // tiny Adam7 pictures (passes without pixels)
  for (const [w, h] of [[1, 1], [2, 1], [1, 5], [3, 3], [9, 2]]) {
    const s = picture(w, h, 4, 65535, w * 7 + h), d = await decodePng(testPng({ w, h, ct: 6, depth: 16, samples: s, interlace: 1 }));
    t.ok(eq(d.samples, s), `Adam7 ${w}x${h} (empty passes) decoded`);
  }
  // 2. to RGBA 16
  {
    const pal = Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255), d = await decodePng(testPng({ w: 4, h: 1, ct: 3, depth: 2, samples: [0, 1, 2, 3], palette: pal, trns: Uint8Array.of(128, 0) }));
    t.eq(Array.from(toRgba16(d).data), [65535, 0, 0, 128 * 257, 0, 65535, 0, 0, 0, 0, 65535, 65535, 0, 0, 0, 65535], 'palette + tRNS to RGBA16 (index past the palette: opaque black)');
    const g = await decodePng(testPng({ w: 4, h: 1, ct: 0, depth: 2, samples: [0, 1, 2, 3], trns: Uint8Array.of(0, 2) }));
    t.eq(Array.from(toRgba16(g).data), [0, 0, 0, 65535, 21845, 21845, 21845, 65535, 43690, 43690, 43690, 0, 65535, 65535, 65535, 65535], '2-bit gray scaled exactly, tRNS level transparent');
    const c = await decodePng(testPng({ w: 2, h: 1, ct: 2, depth: 8, samples: [10, 20, 30, 1, 2, 3], trns: Uint8Array.of(0, 10, 0, 20, 0, 30) }));
    t.eq(Array.from(toRgba16(c).data), [2570, 5140, 7710, 0, 257, 514, 771, 65535], 'RGB tRNS key colour transparent, 8-bit times 257');
    const q = await decodePng(testPng({ w: 1, h: 1, ct: 4, depth: 16, samples: [1234, 4321] }));
    t.eq(Array.from(toRgba16(q).data), [1234, 1234, 1234, 4321], '16-bit gray + alpha passes through');
  }
  // 3. metadata chunks round trip
  const icc = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7) & 255), exif = Uint8Array.of(0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const meta = { iccp: { name: 'Display P3', profile: icc }, phys: physFromDpi(300), exif: Uint8Array.from([0x45, 0x78, 0x69, 0x66, 0, 0, ...exif]),
    text: [{ key: 'Title', value: 'Café' }, { key: 'Author', value: '홍길동' }, { key: ' bad\u0001 key ', value: 'x' }], xmp: '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF/></x:xmpmeta>', gama: 0.45455, chrm: { wx: 0.3127, wy: 0.329, rx: 0.64, ry: 0.33, gx: 0.3, gy: 0.6, bx: 0.15, by: 0.06 } };
  const s16 = picture(20, 10, 3, 65535, 5), withMeta = await encodePng({ width: 20, height: 10, colorType: 2, depth: 16, samples: s16, chunks: meta });
  const m = await decodePng(withMeta), c = m.chunks;
  t.ok(eq(m.samples, s16) && c.iccp?.name === 'Display P3' && eq(c.iccp.profile, icc) && c.srgb === null, 'iCCP written and read back (profile bytes identical, no sRGB with it)');
  t.ok(eq(c.exif, exif), 'eXIf written without "Exif\\0\\0" and read back');
  t.eq(c.text.map(x => [x.key, x.value]), [['Title', 'Café'], ['Author', '홍길동'], ['bad key', 'x']], 'text: Latin-1 as tEXt, other scripts as iTXt, names cleaned');
  t.ok(c.xmp === meta.xmp && c.phys.unit === 1 && Math.abs(dpiFromPhys(c.phys).x - 300) < 0.01 && Math.abs(c.gama - 0.45455) < 1e-9 && Math.abs(c.chrm.gy - 0.6) < 1e-9, 'XMP, pHYs (300 dpi), gAMA, cHRM read back');
  t.ok(dpiFromPhys(c.phys).x === 300 && dpiFromPhys(physFromDpi(72)).x === 72 && dpiFromPhys(physFromDpi(96.5)).x === 96.49 && dpiFromPhys({ x: 3000, y: 3000, unit: 0 }) === null,
    'pHYs back to dpi: 300 and 72 exactly (whole pixels per metre rounded away), 96.5 as 96.49, no unit gives null');
  const order = pngChunkList(withMeta).chunks.map(x => x.type);
  t.ok(order[0] === 'IHDR' && order.indexOf('iCCP') < order.indexOf('IDAT') && order.indexOf('eXIf') < order.indexOf('IDAT') && order.indexOf('pHYs') < order.indexOf('IDAT') && order.at(-1) === 'IEND', 'chunks in PNG order: ' + order.join(' '));
  // palette with alpha, filters
  {
    const pal = Uint8Array.from({ length: 16 * 3 }, (_, i) => (i * 17) & 255), alphas = Uint8Array.from({ length: 16 }, (_, i) => (i < 4 ? i * 60 : 255));
    const idx = Uint8Array.from({ length: 30 * 30 }, (_, i) => (i * 7 + (i / 30 | 0)) % 16), p = await encodePng({ width: 30, height: 30, colorType: 3, depth: 4, samples: idx, palette: pal, trns: alphas });
    const d = await decodePng(p), trnsChunk = pngChunkList(p).chunks.find(x => x.type === 'tRNS');
    t.ok(eq(d.samples, idx) && eq(d.palette, pal) && trnsChunk.data.length === 4 && d.trns.length === 4, '4-bit palette with alpha: indices kept, opaque tail of tRNS not written');
    const rows = zlib.inflateSync(idatOf(p)), rb = Math.ceil(30 * 4 / 8);
    let palFilters = 0; for (let y = 0; y < 30; y++) palFilters += rows[y * (rb + 1)];
    const g = await encodePng({ width: 64, height: 64, colorType: 2, depth: 8, samples: picture(64, 64, 3, 255, 9) }), gr = zlib.inflateSync(idatOf(g)), used = new Set();
    for (let y = 0; y < 64; y++) used.add(gr[y * (64 * 3 + 1)]);
    t.ok(palFilters === 0 && used.size >= 2 && [...used].some(f => f > 0), `filters: palette rows unfiltered, RGB rows adaptive (${[...used].sort().join(',')})`);
  }
  // 4. inserting chunks into a finished PNG keeps its pixel data byte for byte
  {
    const base = await encodePng({ width: 20, height: 10, colorType: 6, depth: 8, samples: picture(20, 10, 4, 255, 3), chunks: { srgb: 0, phys: physFromDpi(72) } });
    const ins = await insertPngChunks(base, { iccp: { name: 'Adobe RGB (1998)', profile: icc }, exif, xmp: '<x/>', phys: physFromDpi(150) });
    const a = await decodePng(base), b = await decodePng(ins), types = pngChunkList(ins).chunks.map(x => x.type);
    t.ok(eq(idatOf(base), idatOf(ins)) && eq(a.samples, b.samples), 'insertPngChunks: IDAT bytes and pixels unchanged');
    t.ok(b.chunks.srgb === null && eq(b.chunks.iccp.profile, icc) && eq(b.chunks.exif, exif) && b.chunks.xmp === '<x/>' && Math.round(dpiFromPhys(b.chunks.phys).x) === 150 && types.filter(x => x === 'pHYs').length === 1, 'insertPngChunks: sRGB replaced by iCCP, EXIF / XMP added, pHYs replaced');
    t.ok(types[1] === 'iCCP' && types.indexOf('IDAT') > types.indexOf('eXIf'), 'insertPngChunks: metadata right after IHDR');
    const again = await insertPngChunks(ins, { xmp: '<y/>' }, { drop: [] }), r = await decodePng(again);
    t.ok(r.chunks.xmp === '<y/>' && pngChunkList(again).chunks.filter(x => x.type === 'iTXt').length === 1 && eq(r.chunks.iccp.profile, icc), 'insertPngChunks: XMP replaced, the rest kept');
  }
  // 5. damage and limits
  {
    const good = await encodePng({ width: 16, height: 16, colorType: 2, depth: 8, samples: picture(16, 16, 3, 255, 4), chunks: { text: [{ key: 'Comment', value: 'hello' }], exif } });
    const bad = good.slice(), tx = pngChunkList(bad).chunks.find(x => x.type === 'tEXt'); bad[tx.at + 10] ^= 0x55;
    const d = await decodePng(bad);
    t.ok(d.chunks.text.length === 0 && eq(d.chunks.exif, exif) && d.warnings.length === 1 && eq(d.samples, picture(16, 16, 3, 255, 4)), 'a damaged text chunk is left out with a note, the picture opens');
    const idat = pngChunkList(good).chunks.find(x => x.type === 'IDAT'), cut = good.slice(0, idat.at + 8 + Math.floor(idat.data.length * 0.6));
    const dc = await decodePng(cut);
    t.ok(dc.width === 16 && dc.warnings.some(w => /cut short/.test(w)) && eq(dc.samples.subarray(0, 16 * 3 * 2), picture(16, 16, 3, 255, 4).subarray(0, 16 * 3 * 2)), 'a cut-short PNG opens with the rows it has');
    await t.throws(() => decodePng(new Uint8Array(40)), 'not a PNG: friendly error', e => e.friendly && e.code === 'bad-file');
    const huge = testPng({ w: 1, h: 1, ct: 6, depth: 16, samples: [1, 2, 3, 4] }), hv = new DataView(huge.buffer); hv.setUint32(16, 100000); hv.setUint32(20, 100000);
    await t.throws(() => decodePng(huge), 'over the memory budget: friendly too-big error before decoding', e => e.friendly && e.code === 'too-big' && /100000 × 100000/.test(e.message));
    await t.throws(() => decodePng(testPng({ w: 64, h: 64, ct: 2, depth: 8, samples: picture(64, 64, 3, 255) }), { maxPixels: 1000 }), 'maxPixels option', e => e.code === 'too-big');
    const noData = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 2, 0, 0, 0])), chunk('IDAT', Buffer.from([1, 2, 3, 4, 5])), chunk('IEND', [])]);
    await t.throws(() => decodePng(new Uint8Array(noData)), 'garbage picture data: friendly damaged error', e => e.friendly && e.code === 'damaged');
    // a compression bomb (far more data than 4 x 4 pixels need) is not inflated
    const bomb = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 2, 0, 0, 0])), chunk('IDAT', zlib.deflateSync(Buffer.alloc(64 << 20))), chunk('IEND', [])]);
    await t.throws(() => decodePng(new Uint8Array(bomb)), 'a compression bomb is refused', e => e.friendly);
    let threw = 0;
    for (let k = 0; k < 120; k++) { const c = good.slice(); for (let j = 0; j < 4; j++) c[33 + ((k * 97 + j * 31) % (c.length - 33))] ^= 1 + k % 255; try { await decodePng(c); } catch (e) { if (!e.friendly) threw++; } }
    t.eq(threw, 0, 'randomly damaged PNGs give friendly errors only');
  }
  // 6. writer details
  t.ok(eq(zlib.inflateSync(Buffer.from(storedZlib(Uint8Array.from({ length: 70000 }, (_, i) => i & 255)))), Uint8Array.from({ length: 70000 }, (_, i) => i & 255)), 'stored zlib fallback is valid zlib');
  t.ok(PNG_LIMITS.maxBytes > 0 && pngChunk('IEND').length === 12, 'limits and chunk helper');
  await t.throws(() => encodePng({ width: 2, height: 2, colorType: 2, depth: 4, samples: new Uint8Array(12) }), 'RGB at 4 bits is refused', e => e.friendly);
}
