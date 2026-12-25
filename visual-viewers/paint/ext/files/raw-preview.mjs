// Camera raw: the camera's own previews inside raw files, for the raw formats (and DNG variants) Paint cannot decode.
//   findPreviews(file)   { previews: [...], orient } with the largest first. A preview: { kind: 'jpeg', offset, length,
//                        width, height, orient, exif: [[start, end]] (its EXIF segments, relative to offset) } or
//                        { kind: 'rgb', width, height, strips: [[offset, length]], orient } (a small uncompressed thumbnail)
//     TIFF-based raws (CR2, NEF, NRW, ARW, SRF, SR2, PEF, SRW, ORF, RW2, RWL, 3FR, ERF, KDC, DCR, IIQ, DNG): the
//     JPEGInterchangeFormat of every directory, JPEG strips (Compression 6 / 7), the Panasonic JpgFromRaw tag and
//     uncompressed 8-bit RGB thumbnails; CR3 (ISO base media): the PRVW and THMB boxes and the full-size JPEG track, the
//     orientation from its CMT1 box; RAF: its embedded JPEG; any file (also when the previews found are small): the largest
//     complete JPEG found by scanning (SOI .. EOI). Lossless JPEG (the raw data itself in CR2 / DNG) is never taken.
//   jpegFrame(bytes)     the frame header of a JPEG from its first bytes
// The file is read in pieces (a Blob, or bytes in memory). No DOM; works in pages, workers and Node.
import { ByteSource, readTiff, parseTiff, T } from './raw-tiff.mjs?v=e1288471';

const CHUNK = 4 << 20;
const aborted = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
const PRVW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16', CANON_UUID = '85c0b687820f11e08111f4ce462b6a48';

// { width, height, precision, comps, sof, progressive, orient (own EXIF orientation, 0 = none), exif: [[start, end]],
// sos (offset of the first scan header, -1 when not within b) } or null when b does not start a JPEG frame
export function jpegFrame(b) {
  if (!(b && b.length > 4 && b[0] === 0xff && b[1] === 0xd8)) return null;
  let p = 2; const r = { exif: [], orient: 0, width: 0 };
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
    if (m === 0xd9) return null;
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2) return null;
    if (m === 0xe1 && p + 10 <= b.length && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66 && !b[p + 8] && !b[p + 9]) {
      r.exif.push([p, p + 2 + len]);
      if (!r.orient && p + 2 + len <= b.length) { const t = parseTiff(b.subarray(p + 10, p + 2 + len)); const o = t ? t.num(t.ifds[0], T.Orientation, 0) : 0; if (o >= 1 && o <= 8) r.orient = o; }
    } else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (p + 10 > b.length) break;
      Object.assign(r, { sof: m, precision: b[p + 4], height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8], comps: b[p + 9], progressive: m === 0xc2 });
    } else if (m === 0xda) { r.sos = p; return r.width ? r : null; }
    p += 2 + len;
  }
  return r.width ? { ...r, sos: -1 } : null;
}
// a JPEG any browser (and UTIF's decoder) shows: baseline, extended or progressive Huffman, 8 bits, gray or colour
const usable = f => !!f && (f.sof === 0xc0 || f.sof === 0xc1 || f.sof === 0xc2) && f.precision === 8 && (f.comps === 1 || f.comps === 3) && f.width >= 16 && f.height >= 16;

export async function findPreviews(input, { signal = null } = {}) {
  const src = ByteSource.of(input), out = [];
  let orient = 1;
  const add = async (offset, length, where) => {
    if (!(offset >= 0 && length > 64 && offset + length <= src.length) || out.some(c => c.offset === offset)) return;
    const fr = jpegFrame(await src.read(offset, Math.min(length, 1 << 18)));
    if (usable(fr)) out.push({ kind: 'jpeg', offset, length, width: fr.width, height: fr.height, own: fr.orient, exif: fr.exif, where });
  };
  const head = await src.read(0, Math.min(src.length, 256)), text = (a, n) => String.fromCharCode(...head.subarray(a, a + n));
  if (text(0, 16) === 'FUJIFILMCCD-RAW ' && head.length >= 92) { // Fujifilm RAF: big-endian offset and length of the JPEG
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    await add(dv.getUint32(84, false), dv.getUint32(88, false), 'RAF');
  } else if (text(4, 4) === 'ftyp') {
    orient = await bmff(src, add, signal);
  } else {
    const t = await readTiff(src);
    if (t) {
      await t.loadTags(t.all.filter(d => !d.where.includes('EXIF')));
      const o = t.num(t.ifds[0], T.Orientation, 1); if (o >= 1 && o <= 8) orient = o;
      for (const ifd of t.all) {
        if (signal?.aborted) throw aborted();
        if (ifd.where.includes('EXIF')) continue;
        const jo = t.num(ifd, T.JPEGInterchangeFormat, 0), jl = t.num(ifd, T.JPEGInterchangeFormatLength, 0);
        if (jo > 0 && jl > 0) await add(t.base + jo, jl, ifd.where);
        const comp = t.num(ifd, T.Compression, 0), so = t.nums(ifd, T.StripOffsets, 2), sc = t.nums(ifd, T.StripByteCounts, 2);
        if ((comp === 6 || comp === 7 || comp === 99) && so && sc && so.length === 1) await add(t.base + so[0], sc[0], ifd.where);
        const bps = t.nums(ifd, T.BitsPerSample, 4) || [];
        if (comp === 1 && t.num(ifd, T.Photometric, -1) === 2 && t.num(ifd, T.SamplesPerPixel, 1) === 3 && bps.length && bps.every(v => v === 8) && !t.has(ifd, T.TileWidth) && t.num(ifd, T.PlanarConfiguration, 1) === 1) {
          const w = t.num(ifd, T.ImageWidth, 0), h = t.num(ifd, T.ImageLength, 0), offs = t.nums(ifd, T.StripOffsets), cnts = t.nums(ifd, T.StripByteCounts);
          if (w >= 8 && h >= 8 && w * h <= 16e6 && offs && cnts && offs.length === cnts.length && cnts.reduce((a, b) => a + b, 0) >= w * h * 3) out.push({ kind: 'rgb', width: w, height: h, strips: offs.map((v, i) => [t.base + v, cnts[i]]), where: ifd.where });
        }
      }
      const jr = t.entry(t.ifds[0], T.RW2JpgFromRaw); // Panasonic: the JPEG is the value of tag 0x2e
      if (jr && jr.type === 7) await add(jr.pos, jr.bytes, 'JpgFromRaw');
    }
  }
  if (!out.some(c => c.width * c.height >= 1e6)) await scan(src, add, signal);
  for (const c of out) { c.orient = c.own >= 1 ? c.own : orient; delete c.own; }
  out.sort((a, b) => b.width * b.height - a.width * a.height || (a.kind === 'jpeg' ? -1 : 1));
  return { previews: out.slice(0, 8), orient };
}

/* ---------- CR3 and other ISO base media files ---------- */
async function boxes(src, start, end, fn) {
  let p = start;
  for (let k = 0; p + 8 <= end && k < 4096; k++) {
    const h = await src.read(p, 32), dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = dv.getUint32(0, false), hdr = 8;
    const type = String.fromCharCode(h[4], h[5], h[6], h[7]);
    if (size === 1 && h.length >= 16) { const big = dv.getBigUint64(8, false); size = big > BigInt(Number.MAX_SAFE_INTEGER) ? 0 : Number(big); hdr = 16; }
    else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) break;
    const uuid = type === 'uuid' && h.length >= hdr + 16 ? Array.from(h.subarray(hdr, hdr + 16), v => v.toString(16).padStart(2, '0')).join('') : '';
    if (await fn({ type, uuid, start: p, data: p + hdr + (uuid ? 16 : 0), end: p + size }) === false) return;
    p += size;
  }
}
// the JPEG that starts within the first bytes of a box's payload
async function jpegIn(src, from, end, add, where) {
  const b = await src.read(from, Math.min(64, end - from));
  for (let i = 0; i + 2 < b.length; i++) if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff) { await add(from + i, end - from - i, where); return; }
}
async function bmff(src, add, signal) {
  let orient = 1;
  const trak = async (start, end) => { // a track: the sample of its first chunk (the full-size JPEG in CR3's first track)
    let size = 0, offset = 0;
    const walk = async (s, e) => boxes(src, s, e, async b => {
      if (['mdia', 'minf', 'stbl'].includes(b.type)) await walk(b.data, b.end);
      else if (b.type === 'stsz') { const d = await src.read(b.data, 16), dv = new DataView(d.buffer, d.byteOffset, d.byteLength); size = dv.getUint32(4, false) || (dv.getUint32(8, false) ? dv.getUint32(12, false) : 0); }
      else if (b.type === 'stco' || b.type === 'co64') { const d = await src.read(b.data, 16), dv = new DataView(d.buffer, d.byteOffset, d.byteLength); if (dv.getUint32(4, false)) offset = b.type === 'stco' ? dv.getUint32(8, false) : Number(dv.getBigUint64(8, false)); }
    });
    await walk(start, end);
    if (offset > 0 && size > 0) await add(offset, size, 'track');
  };
  await boxes(src, 0, src.length, async b => {
    if (signal?.aborted) throw aborted();
    if (b.type === 'uuid' && b.uuid === PRVW_UUID) await boxes(src, b.data + 8, b.end, async c => { if (c.type === 'PRVW') await jpegIn(src, c.data, c.end, add, 'PRVW'); });
    else if (b.type === 'moov') await boxes(src, b.data, b.end, async c => {
      if (c.type === 'trak') await trak(c.data, c.end);
      else if (c.type === 'uuid' && c.uuid === CANON_UUID) await boxes(src, c.data, c.end, async d => {
        if (d.type === 'THMB') await jpegIn(src, d.data, d.end, add, 'THMB');
        else if (d.type === 'CMT1' && d.end - d.data < (1 << 20)) { const t = parseTiff(await src.read(d.data, d.end - d.data)); const o = t ? t.num(t.ifds[0], T.Orientation, 0) : 0; if (o >= 1 && o <= 8) orient = o; }
      });
    });
  });
  return orient;
}

/* ---------- any file: scanning for JPEGs ---------- */
async function scan(src, add, signal) {
  const starts = [];
  for (let p = 0; p < src.length && starts.length < 512; p += CHUNK) {
    if (signal?.aborted) throw aborted();
    const b = await src.read(p, Math.min(CHUNK + 2, src.length - p));
    for (let i = b.indexOf(0xd8, 1); i > 0 && i + 1 < b.length; i = b.indexOf(0xd8, i + 1)) if (b[i - 1] === 0xff && b[i + 1] === 0xff && i - 1 < CHUNK) starts.push(p + i - 1);
  }
  const cands = [];
  for (const s of starts) {
    const fr = jpegFrame(await src.read(s, Math.min(1 << 18, src.length - s)));
    if (usable(fr) && fr.sos > 0) cands.push({ s, fr });
  }
  cands.sort((a, b) => b.fr.width * b.fr.height - a.fr.width * a.fr.height);
  let tried = 0;
  for (const { s, fr } of cands) {
    if (signal?.aborted) throw aborted();
    const e = await endOf(src, s + fr.sos + 2);
    if (e > 0) { await add(s, e - s, 'scan'); return; } // the largest complete one
    if (++tried >= 8) return;
  }
}
// the end (after EOI) of the JPEG whose scans start at `from`, or -1 (inside scans, 0xFF is followed by 0x00 or RSTn;
// any other marker belongs to the next scan of a progressive JPEG; EOI ends the picture)
async function endOf(src, from, max = 256 << 20) {
  for (let p = from; p < Math.min(src.length, from + max); p += 1 << 20) {
    const b = await src.read(p, Math.min((1 << 20) + 1, src.length - p));
    for (let i = b.indexOf(0xff); i >= 0 && i + 1 < b.length; i = b.indexOf(0xff, i + 1)) if (b[i + 1] === 0xd9) return p + i + 2;
  }
  return -1;
}
