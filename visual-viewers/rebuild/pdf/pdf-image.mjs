// HMP PDF picture embedding (MIT, HMP-written from ISO 32000-1 image XObjects, the PNG and JPEG file format specifications).
// ONE place that turns a user's PNG / JPEG file into an Image XObject, used by the incremental picture writer (pdf-pictures.mjs),
// the rebuild-on-save writer (pdf-rebuild.mjs) and the DVI-to-PDF writer.
//   JPEG  -> /DCTDecode, the file bytes exactly as given (never re-encoded).
//   PNG   -> without alpha: the IDAT data is re-wrapped as /FlateDecode with /Predictor 15 (no pixel is decoded);
//            with alpha, interlaced or palette+transparency: decoded once to 8-bit RGB + an /SMask.
// `enc(objNum, bytes) -> bytes` (optional) encrypts a stream for a protected file. Everything works in Node and in browsers.
import { latin1, deflate } from './pdf-writer.mjs?v=ead3f090';
import { inflate } from '../../office-region/flate.mjs?v=7806cbf2';

const friendly = (code, msg) => Object.assign(new Error(msg), { code, friendly: true });
const BAD = () => friendly('bad-image', 'This picture could not be read. Please use a PNG or JPEG picture.');
const hex = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, '0'); return s; };

export const sniff = b => (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) ? 'png' : (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) ? 'jpeg' : '';

/** JPEG header: {width, height, comps, bits, adobe}. Only baseline / extended / progressive Huffman files are accepted (what DCTDecode reads). */
export function parseJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw BAD();
  let p = 2, adobe = false, adobeTransform = -1;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xee && len >= 14 && b[p + 4] === 0x41 && b[p + 5] === 0x64 && b[p + 6] === 0x6f && b[p + 7] === 0x62 && b[p + 8] === 0x65) { adobe = true; adobeTransform = b[p + 15]; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (m !== 0xc0 && m !== 0xc1 && m !== 0xc2) throw friendly('bad-image', 'This kind of JPEG picture is not supported. Please use another JPEG or a PNG.');
      return { bits: b[p + 4], height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8], comps: b[p + 9], adobe, adobeTransform };
    }
    if (m === 0xda) break;
    p += 2 + len;
  }
  throw BAD();
}

/** PNG chunks: {width,height,depth,ct,interlace,plte,trns,idat[]} */
export function parsePng(b) {
  if (sniff(b) !== 'png') throw BAD();
  const dv = new DataView(b.buffer, b.byteOffset, b.length); let p = 8; const o = { idat: [], plte: null, trns: null };
  while (p + 8 <= b.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]), d = b.subarray(p + 8, p + 8 + len);
    if (d.length < len) throw BAD();
    if (type === 'IHDR') { o.width = dv.getUint32(p + 8); o.height = dv.getUint32(p + 12); o.depth = b[p + 16]; o.ct = b[p + 17]; o.interlace = b[p + 20]; }
    else if (type === 'PLTE') o.plte = d; else if (type === 'tRNS') o.trns = d; else if (type === 'IDAT') o.idat.push(d); else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!o.width || !o.height || !o.idat.length || ![0, 2, 3, 4, 6].includes(o.ct) || ![1, 2, 4, 8, 16].includes(o.depth)) throw BAD();
  if (o.ct === 3 && !o.plte) throw BAD();
  return o;
}

const CHAN = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
// Decodes any PNG to 8-bit RGB (+ alpha plane or null when every pixel is opaque).
export async function decodePng(png) {
  const { width: W, height: H, depth, ct, plte, trns } = png, ch = CHAN[ct];
  let n = 0; for (const c of png.idat) n += c.length;
  const z = new Uint8Array(n); { let o = 0; for (const c of png.idat) { z.set(c, o); o += c.length; } }
  let raw; try { raw = await inflate(z, { partial: true }); } catch { throw BAD(); }
  const rgb = new Uint8Array(W * H * 3), alpha = new Uint8Array(W * H).fill(255); let anyAlpha = false;
  const bpp = Math.max(1, (ch * depth) >> 3), passes = png.interlace ? ADAM7 : [[0, 0, 1, 1]];
  const maxv = (1 << Math.min(depth, 8)) - 1; let pos = 0;
  const key = trns && (ct === 0 || ct === 2) ? Array.from({ length: ch }, (_, i) => (trns[2 * i] << 8) | trns[2 * i + 1]) : null;
  for (const [xs, ys, dx, dy] of passes) {
    const pw = Math.ceil((W - xs) / dx), ph = Math.ceil((H - ys) / dy); if (pw <= 0 || ph <= 0) continue;
    const rb = (pw * ch * depth + 7) >> 3; let prev = new Uint8Array(rb);
    for (let y = 0; y < ph; y++) {
      if (pos + 1 + rb > raw.length) throw BAD();
      const f = raw[pos], cur = raw.slice(pos + 1, pos + 1 + rb); pos += 1 + rb;
      for (let i = 0; i < rb; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0, bb = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = cur[i];
        if (f === 1) v += a; else if (f === 2) v += bb; else if (f === 3) v += (a + bb) >> 1;
        else if (f === 4) { const pp = a + bb - c, pa = Math.abs(pp - a), pb = Math.abs(pp - bb), pc = Math.abs(pp - c); v += (pa <= pb && pa <= pc) ? a : pb <= pc ? bb : c; }
        cur[i] = v & 255;
      }
      const sample = (x, k) => { // raw sample k of pixel x in this row
        if (depth === 8) return cur[x * ch + k]; if (depth === 16) return (cur[(x * ch + k) * 2] << 8) | cur[(x * ch + k) * 2 + 1];
        const bit = (x * ch + k) * depth; return (cur[bit >> 3] >> (8 - depth - (bit & 7))) & maxv;
      };
      const oy = ys + y * dy;
      for (let x = 0; x < pw; x++) {
        const ox = xs + x * dx, o = oy * W + ox; let r, g, bl, al = 255;
        if (ct === 3) { const i = sample(x, 0); r = plte[i * 3] ?? 0; g = plte[i * 3 + 1] ?? 0; bl = plte[i * 3 + 2] ?? 0; if (trns && i < trns.length) al = trns[i]; }
        else if (ct === 0 || ct === 4) { const s = sample(x, 0), v = depth === 16 ? s >> 8 : depth === 8 ? s : Math.round(s * 255 / maxv); r = g = bl = v; if (ct === 4) { const a = sample(x, 1); al = depth === 16 ? a >> 8 : a; } else if (key && s === key[0]) al = 0; }
        else { const s0 = sample(x, 0), s1 = sample(x, 1), s2 = sample(x, 2); if (depth === 16) { r = s0 >> 8; g = s1 >> 8; bl = s2 >> 8; } else { r = s0; g = s1; bl = s2; } if (ct === 6) { const a = sample(x, 3); al = depth === 16 ? a >> 8 : a; } else if (key && s0 === key[0] && s1 === key[1] && s2 === key[2]) al = 0; }
        rgb[o * 3] = r; rgb[o * 3 + 1] = g; rgb[o * 3 + 2] = bl; if (al !== 255) { alpha[o] = al; anyAlpha = true; }
      }
      prev = cur;
    }
  }
  return { width: W, height: H, rgb, alpha: anyAlpha ? alpha : null };
}

/** Writes a stream object: optional Flate, optional encryption. entries = dictionary text without << >> and /Length. */
export async function putStream(w, id, entries, data, { compress = true, enc = null } = {}) {
  let body = data, filter = '';
  if (compress && data.length > 64) { const z = await deflate(data); if (z && z.length < data.length) { body = z; filter = '/Filter /FlateDecode '; } }
  w.rawStream(id, entries + (entries && filter ? ' ' : '') + filter.trim(), enc ? enc(id, body) : body);
}

/** Embeds `image` ({bytes, mime?, pxWidth?, pxHeight?}) as an Image XObject of writer `w`. Returns {id, width, height} (pixels).
 *  Throws a friendly error (code 'bad-image') for a file that is neither PNG nor JPEG. */
export async function writeImageXObject(w, image, { enc = null, compress = true } = {}) {
  const bytes = image.bytes instanceof Uint8Array ? image.bytes : new Uint8Array(image.bytes), kind = sniff(bytes);
  if (kind === 'jpeg') {
    const j = parseJpeg(bytes), cs = j.comps === 1 ? '/DeviceGray' : j.comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    if (![1, 3, 4].includes(j.comps) || !j.width || !j.height) throw BAD();
    const id = w.alloc();
    w.rawStream(id, `/Type /XObject /Subtype /Image /Width ${j.width} /Height ${j.height} /ColorSpace ${cs} /BitsPerComponent 8${j.comps === 4 && j.adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : ''} /Filter /DCTDecode`, enc ? enc(id, bytes) : bytes);
    return { id, width: j.width, height: j.height };
  }
  if (kind !== 'png') throw BAD();
  const p = parsePng(bytes), simple = !p.interlace && (p.ct === 0 || p.ct === 2 || (p.ct === 3 && !p.trns));
  if (simple) { // no pixel is decoded: the PNG's own compressed rows are a valid Flate + PNG-predictor image
    let n = 0; for (const c of p.idat) n += c.length;
    const z = new Uint8Array(n); { let o = 0; for (const c of p.idat) { z.set(c, o); o += c.length; } }
    const cs = p.ct === 0 ? '/DeviceGray' : p.ct === 2 ? '/DeviceRGB' : `[/Indexed /DeviceRGB ${(p.plte.length / 3 | 0) - 1} <${hex(p.plte.subarray(0, (p.plte.length / 3 | 0) * 3))}>]`;
    let mask = ''; if (p.trns && p.ct === 0 && p.trns.length >= 2) { const v = (p.trns[0] << 8) | p.trns[1]; mask = ` /Mask [${v} ${v}]`; } else if (p.trns && p.ct === 2 && p.trns.length >= 6) { const v = i => (p.trns[2 * i] << 8) | p.trns[2 * i + 1]; mask = ` /Mask [${v(0)} ${v(0)} ${v(1)} ${v(1)} ${v(2)} ${v(2)}]`; }
    const id = w.alloc(), colors = p.ct === 2 ? 3 : 1;
    w.rawStream(id, `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace ${cs} /BitsPerComponent ${p.depth}${mask} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent ${p.depth} /Columns ${p.width} >>`, enc ? enc(id, z) : z);
    return { id, width: p.width, height: p.height };
  }
  const d = await decodePng(p); let sm = 0;
  if (d.alpha) { sm = w.alloc(); await putStream(w, sm, `/Type /XObject /Subtype /Image /Width ${d.width} /Height ${d.height} /ColorSpace /DeviceGray /BitsPerComponent 8`, d.alpha, { compress, enc }); }
  const id = w.alloc();
  await putStream(w, id, `/Type /XObject /Subtype /Image /Width ${d.width} /Height ${d.height} /ColorSpace /DeviceRGB /BitsPerComponent 8${sm ? ' /SMask ' + sm + ' 0 R' : ''}`, d.rgb, { compress, enc });
  return { id, width: d.width, height: d.height };
}

/** Pixels of the RGB(A) canvas data (ImageData-like {width,height,data}) as a lossless image XObject (alpha dropped when opaque). Used for DVI pages in Node. */
export async function writeRgbaXObject(w, img, { enc = null, compress = true } = {}) {
  const { width, height, data } = img, rgb = new Uint8Array(width * height * 3); let alpha = null;
  for (let i = 0, j = 0, k = 0; i < width * height; i++, j += 4, k += 3) { rgb[k] = data[j]; rgb[k + 1] = data[j + 1]; rgb[k + 2] = data[j + 2]; if (data[j + 3] !== 255) (alpha ||= new Uint8Array(width * height).fill(255))[i] = data[j + 3]; }
  let sm = 0;
  if (alpha) { sm = w.alloc(); await putStream(w, sm, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8`, alpha, { compress, enc }); }
  const id = w.alloc();
  await putStream(w, id, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8${sm ? ' /SMask ' + sm + ' 0 R' : ''}`, rgb, { compress, enc });
  return { id, width, height };
}
export { latin1 };
