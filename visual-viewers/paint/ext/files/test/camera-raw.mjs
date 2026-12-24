// Node tests of camera raw import (checklist 219), run by test-paint-e.mjs. Every file is built here: DNGs (CFA in all
// four Bayer layouts and X-Trans, LinearRaw, 8/12/16-bit and float samples, strips and tiles, uncompressed, lossless JPEG
// (an LJ92 encoder below), deflate with predictors, opcodes, black level patterns, linearization tables) and preview-only
// raw containers (TIFF-based, CR3-like ISO base media, RAF, unknown). No node: imports at the top, so the browser part of
// test-paint-e.py can import makeDng / tiffFile / previewRaw from this file too.
import feature from '../camera-raw.mjs?v=0';
import { headlessApp, apiOf, px } from '../../colour/test/kit.mjs?v=0';
import { RawSession, inspectDng, ljpegInfo, parseOpcodes } from '../raw-dng.mjs?v=0';
import { parseTiff, readTiff, ByteSource, T } from '../raw-tiff.mjs?v=0';
import { findPreviews, jpegFrame } from '../raw-preview.mjs?v=0';
import { xyToTemp, tempToXy, xyToXYZ, inv, mmul, transpose, mvec, diag, D65, D50, colourModel, SRGB_TO_XYZ_D50, srgbEncode, srgbDecode, toneCurve } from '../raw-colour.mjs?v=0';
import { rawOp, makeState } from '../raw-ops.mjs?v=0';
import { orient, NO_PREVIEW } from '../raw-import.mjs?v=0';
import { loadUtif } from '../tiff-codec.mjs?v=0';
import { deflate } from '../../../../office-region/flate.mjs?v=0';

/* ---------- tiny JPEGs (made once with Pillow) ---------- */
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// 48 x 32: left half red, right half blue, white 8 x 8 square at the top left
export const JPEG_A = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAgADADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9/KAP5X6/n8/18CgDwuv98D/DMKACgD3Sv8Dz/cwKACgDwuv98D/DMKACgD3Sv8Dz/cwKACgDwuv98D/DMKACgD3Sv8Dz/cwKACgDwuv98D/DMKACgD//2Q==');
// 16 x 16 green
export const JPEG_B = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCxRRRX87n8fn//2Q==');
// 40 x 24 with EXIF orientation 6: left half yellow, right half black
export const JPEG_C = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAYACgDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9IK/xnP1QKAPyD/4Osf8Amg3/AHNH/uIr+zPojf8AM6/7lv8A3OfK8Tf8uv8At7/20/IOv7MPlQoA/r4r/Gc/VAoA/IP/AIOsf+aDf9zR/wC4iv7M+iN/zOv+5b/3OfK8Tf8ALr/t7/20/IOv7MPlQoA/r4r/ABnP1QKAPyD/AODrH/mg3/c0f+4iv7M+iN/zOv8AuW/9znyvE3/Lr/t7/wBtPyDr+zD5UKAP/9k=');
// 64 x 40 progressive gray 128
export const JPEG_D = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wgARCAAoAEADASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhADEAAAAQAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAFD/2gAIAQEAAQUCI//EABQRAQAAAAAAAAAAAAAAAAAAADD/2gAIAQMBAT8BT//EABQRAQAAAAAAAAAAAAAAAAAAADD/2gAIAQIBAT8BT//EABQQAQAAAAAAAAAAAAAAAAAAAFD/2gAIAQEABj8CI//EABQQAQAAAAAAAAAAAAAAAAAAAFD/2gAIAQEAAT8hI//aAAwDAQACAAMAAAAQAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAMP/aAAgBAwEBPxBP/8QAFBEBAAAAAAAAAAAAAAAAAAAAMP/aAAgBAgEBPxBP/8QAFBABAAAAAAAAAAAAAAAAAAAAUP/aAAgBAQABPxAj/9k=');

/* ---------- a TIFF writer ---------- */
const TSIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const ratio = (v, signed) => { for (const d of [1000000, 10000, 100, 1]) { const p = Math.round(v * d); if (signed ? Math.abs(p) < 2 ** 31 : p >= 0 && p < 2 ** 32) return [p, d]; } return [Math.round(v), 1]; };
function encodeVals(type, vals, le) {
  if (type === 2) { const s = String(vals), b = new Uint8Array(s.length + 1); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
  if (type === 1 || type === 7) return vals instanceof Uint8Array ? vals : Uint8Array.from(vals);
  const b = new Uint8Array(vals.length * TSIZE[type]), dv = new DataView(b.buffer);
  vals.forEach((v, i) => {
    switch (type) {
      case 3: dv.setUint16(i * 2, v, le); break;
      case 8: dv.setInt16(i * 2, v, le); break;
      case 4: case 13: dv.setUint32(i * 4, v, le); break;
      case 9: dv.setInt32(i * 4, v, le); break;
      case 5: { const [p, q] = ratio(v, false); dv.setUint32(i * 8, p, le); dv.setUint32(i * 8 + 4, q, le); break; }
      case 10: { const [p, q] = ratio(v, true); dv.setInt32(i * 8, p, le); dv.setInt32(i * 8 + 4, q, le); break; }
      case 11: dv.setFloat32(i * 4, v, le); break;
      case 12: dv.setFloat64(i * 8, v, le); break;
    }
  });
  return b;
}
export const concat = list => { const out = new Uint8Array(list.reduce((s, b) => s + b.length, 0)); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; };
// chain: [{ tags: [[tag, type, values]], sub: [ifd], strips: [bytes], tiles: [bytes], jpeg: bytes }]: image data first, then
// the directories (children before parents), so every offset is known when a directory is written
export function tiffFile(chain, { le = true } = {}) {
  const parts = []; let pos = 8;
  const push = b => { const at = pos; parts.push(b); pos += b.length; if (pos & 1) { parts.push(new Uint8Array(1)); pos++; } return at; };
  const ifd = (d, next) => {
    const tags = new Map((d.tags || []).map(([tag, type, vals]) => [tag, [type, vals]]));
    if (d.sub?.length) tags.set(330, [4, d.sub.map(s => ifd(s, 0))]);
    if (d.strips) { tags.set(273, [4, d.strips.map(push)]); tags.set(279, [4, d.strips.map(s => s.length)]); }
    if (d.tiles) { tags.set(324, [4, d.tiles.map(push)]); tags.set(325, [4, d.tiles.map(s => s.length)]); }
    if (d.jpeg) { tags.set(513, [4, [push(d.jpeg)]]); tags.set(514, [4, [d.jpeg.length]]); }
    const list = [...tags].sort((a, b) => a[0] - b[0]), n = list.length, at = pos, head = 2 + 12 * n + 4;
    const b = new Uint8Array(head), dv = new DataView(b.buffer), extra = [];
    let dpos = at + head;
    dv.setUint16(0, n, le);
    list.forEach(([tag, [type, vals]], i) => {
      const bytes = encodeVals(type, vals, le), e = 2 + 12 * i;
      dv.setUint16(e, tag, le); dv.setUint16(e + 2, type, le); dv.setUint32(e + 4, bytes.length / TSIZE[type], le);
      if (bytes.length <= 4) b.set(bytes, e + 8); else { dv.setUint32(e + 8, dpos, le); extra.push(bytes); dpos += bytes.length + (bytes.length & 1); }
    });
    dv.setUint32(2 + 12 * n, next, le);
    push(b); for (const x of extra) push(x);
    return at;
  };
  let next = 0;
  for (let i = chain.length - 1; i >= 0; i--) next = ifd(chain[i], next);
  const hdr = new Uint8Array(8), hv = new DataView(hdr.buffer);
  hdr[0] = hdr[1] = le ? 0x49 : 0x4d; hv.setUint16(2, 42, le); hv.setUint32(4, next, le);
  return concat([hdr, ...parts]);
}

/* ---------- lossless JPEG (ITU T.81 process 14) ---------- */
// samples: w x h x comps (row-major, components interleaved); one Huffman table with every difference category coded
// in 5 bits (code = category). restart > 0 writes a DRI segment (Paint refuses those: UTIF ignores restart markers).
export function lj92(samples, w, h, comps, { bits = 16, predictor = 1, restart = 0 } = {}) {
  const out = [0xff, 0xd8], seg = (m, b) => out.push(0xff, m, (b.length + 2) >> 8, (b.length + 2) & 255, ...b);
  const sof = [bits, h >> 8, h & 255, w >> 8, w & 255, comps]; for (let c = 0; c < comps; c++) sof.push(c + 1, 0x11, 0);
  seg(0xc3, sof);
  const counts = new Array(16).fill(0); counts[4] = 17;
  seg(0xc4, [0, ...counts, ...Array.from({ length: 17 }, (_, i) => i)]);
  if (restart) seg(0xdd, [restart >> 8, restart & 255]);
  const sos = [comps]; for (let c = 0; c < comps; c++) sos.push(c + 1, 0);
  seg(0xda, [...sos, predictor, 0, 0]);
  let acc = 0, nb = 0;
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) { acc = (acc << 1) | ((v >> i) & 1); if (++nb === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; nb = 0; } } };
  const at = (x, y, c) => samples[(y * w + x) * comps + c], mask = (1 << bits) - 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < comps; c++) {
    let p;
    if (!x && !y) p = 1 << (bits - 1);
    else if (!y) p = at(x - 1, y, c);
    else if (!x) p = at(x, y - 1, c);
    else { const Ra = at(x - 1, y, c), Rb = at(x, y - 1, c), Rc = at(x - 1, y - 1, c); p = [0, Ra, Rb, Rc, Ra + Rb - Rc, Ra + ((Rb - Rc) >> 1), Rb + ((Ra - Rc) >> 1), (Ra + Rb) >> 1][predictor]; }
    let d = (at(x, y, c) - p) & 0xffff; if (d >= 32768) d -= 65536;
    const s = d === -32768 ? 16 : d === 0 ? 0 : 32 - Math.clz32(Math.abs(d));
    put(s, 5);
    if (s && s < 16) put(d < 0 ? d - 1 + (1 << s) : d, s);
    void mask;
  }
  if (nb) put((1 << (8 - nb)) - 1, 8 - nb);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

/* ---------- synthetic DNGs ---------- */
// sRGB primaries (D65) to XYZ, and a camera that sees g * linear sRGB: ColorMatrix = diag(g) * XYZ_to_sRGB
const P65 = (() => { const P = transpose([[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]].map(([x, y]) => xyToXYZ({ x, y }))), S = mvec(inv(P), xyToXYZ(D65)); return P.map(r => r.map((v, j) => v * S[j])); })();
export const XYZ_TO_SRGB65 = inv(P65);
export const GAINS = [0.5, 1, 0.7];
// the four quarters: gray 0.2, red, a highlight clipped in some camera channels only (1.3), dark blue (linear sRGB)
export const QUARTERS = { gray: [0.2, 0.2, 0.2], red: [0.6, 0.08, 0.06], high: [1.3, 1.3, 1.3], blue: [0.05, 0.1, 0.4] };
export const quarters = (x, y, w, h) => (x < w / 2 ? (y < h / 2 ? QUARTERS.gray : QUARTERS.high) : (y < h / 2 ? QUARTERS.red : QUARTERS.blue));
// a colour chart: the sRGB values of the classic 24 patches (as linear light), 6 x 4 on a dark card
export const CHART = [[115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170], [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [8, 133, 161], [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52]];
const CHART_LIN = CHART.map(c => c.map(v => srgbDecode(v / 255)));
export const chart = (x, y, w, h) => { const u = x / w * 6.4 - 0.2, v = y / h * 4.4 - 0.2, i = Math.floor(u), j = Math.floor(v); return i < 0 || j < 0 || i > 5 || j > 3 || u - i > 0.86 || v - j > 0.86 ? [0.03, 0.03, 0.03] : CHART_LIN[j * 6 + i]; };
// the centre of patch (i, j) as fractions of the picture's width and height
export const chartPatch = (i, j) => [(i + 0.63) / 6.4, (j + 0.63) / 4.4];
const XTRANS = 'GGRGGB GGBGGR BRGRBG GGBGGR GGRGGB RBGBRG'.replace(/ /g, '');
const CFA_CODE = { R: 0, G: 1, B: 2 };
const half = v => { const f = new Float32Array([v]), u = new Uint32Array(f.buffer)[0], s = (u >> 16) & 0x8000, e = ((u >> 23) & 255) - 127 + 15, m = u & 0x7fffff; if (e <= 0) return s; if (e >= 31) return s | 0x7c00; return s | (e << 10) | Math.round(m / 8192); };

// o: { w, h (active size), border: { t, l, b, r }, pattern ('RGGB' ... or 'XTRANS'), linear (LinearRaw), bits, float,
// black, white, blackPattern [rr, rc, values], deltaH, deltaV, linTable (stored -> linear), gains, neutral, whiteXY,
// scene(x, y, w, h) -> linear sRGB, orientation, crop [x, y, w, h], le, compression (1, 7, 8), tiles [tw, th],
// rowsPerStrip, predictor, ljComps, ljPredictor, ljRestart, baseline, cm1, cm2, illum1, illum2, fm1, ops1/2/3 (bytes),
// toneCurve, thumb (true: an RGB thumbnail in IFD 0), preview (JPEG bytes in a preview SubIFD), rawInSub, garbage,
// badPixels [[x, y, value]] (raw coordinates), extra (more raw IFD tags) }. Returns the file bytes (a Promise).
export async function makeDng(o = {}) {
  const w = o.w ?? 64, h = o.h ?? 48, bd = { t: 0, l: 0, b: 0, r: 0, ...(o.border || {}) }, W = w + bd.l + bd.r, H = h + bd.t + bd.b;
  const le = o.le ?? true, linear = !!o.linear, spp = linear ? 3 : 1, flt = !!o.float, bits = o.bits ?? (flt ? 32 : 16);
  const white = o.white ?? (flt ? 1 : 2 ** bits - 1), black = o.black ?? (flt ? 0 : bits >= 12 ? 256 : 4);
  const gains = o.gains || GAINS, scene = o.scene || quarters, pattern = o.pattern || 'RGGB';
  const pat = pattern === 'XTRANS' ? { rows: 6, cols: 6, map: [...XTRANS].map(c => CFA_CODE[c]) } : { rows: 2, cols: 2, map: [...pattern].map(c => CFA_CODE[c]) };
  const [rr, rc, bv] = o.blackPattern || [1, 1, [black]];
  const dH = o.deltaH || null, dV = o.deltaV || null;
  // the black level each pixel gets, and the largest one (the rescaling of the specification)
  const maxDH = Array.from({ length: rc }, (_, c) => (dH ? Math.max(...dH.filter((_, i) => i % rc === c)) : 0));
  const maxDV = Array.from({ length: rr }, (_, r) => (dV ? Math.max(...dV.filter((_, i) => i % rr === r)) : 0));
  let mb = -Infinity; for (let r = 0; r < rr; r++) for (let c = 0; c < rc; c++) mb = Math.max(mb, bv[r * rc + c] + maxDH[c] + maxDV[r]);
  const range = white - mb;
  const stored = new Float64Array(W * H * spp);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ax = x - bd.l, ay = y - bd.t, i = (y * W + x) * spp;
    if (ax < 0 || ay < 0 || ax >= w || ay >= h) { for (let s = 0; s < spp; s++) stored[i + s] = o.garbage ?? white; continue; }
    const rgb = scene(ax, ay, w, h), cam = rgb.map((v, c) => v * gains[c]);
    const blk = bv[(ay % rr) * rc + (ax % rc)] + (dH ? dH[ax] : 0) + (dV ? dV[ay] : 0);
    const vals = linear ? cam : [cam[pat.map[(ay % pat.rows) * pat.cols + (ax % pat.cols)]]];
    vals.forEach((v, s) => { let lin = blk + Math.max(0, v) * range; if (lin > white) lin = white; stored[i + s] = lin; });
  }
  if (o.linTable) { // stored values go through the inverse of the table (12-bit values, table back to 16 bits)
    const tb = o.linTable, inverse = v => { let lo = 0, hi = tb.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (tb[m] < v) lo = m + 1; else hi = m; } return lo > 0 && Math.abs(tb[lo - 1] - v) < Math.abs(tb[lo] - v) ? lo - 1 : lo; };
    for (let i = 0; i < stored.length; i++) stored[i] = inverse(stored[i]);
  }
  for (const [x, y, v] of o.badPixels || []) stored[(y * W + x) * spp] = v;
  // blocks
  const tiles = o.tiles || null, rps = Math.min(H, o.rowsPerStrip || H);
  const blocks = [];
  if (tiles) { const [tw, th] = tiles; for (let ty = 0; ty < H; ty += th) for (let tx = 0; tx < W; tx += tw) blocks.push([tx, ty, tw, th]); }
  else for (let y = 0; y < H; y += rps) blocks.push([0, y, W, Math.min(rps, H - y)]);
  const comp = o.compression || 1, pred = o.predictor || 1;
  const encoded = [];
  for (const [bx, by, bw, bh] of blocks) {
    const s = new Float64Array(bw * bh * spp); // samples of the block (zeros outside the image)
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) for (let c = 0; c < spp; c++) { const X = bx + x, Y = by + y; s[(y * bw + x) * spp + c] = X < W && Y < H ? stored[(Y * W + X) * spp + c] : 0; }
    if (comp === 7) { const k = o.ljComps || 1; encoded.push(lj92(Uint16Array.from(s, v => Math.round(v)), bw / k, bh, k * spp, { bits, predictor: o.ljPredictor || 1, restart: o.ljRestart || 0 })); continue; }
    let bytes;
    if (flt) {
      const B = bits / 8; bytes = new Uint8Array(s.length * B); const dv = new DataView(bytes.buffer);
      const fp = { 3: 1, 34894: 2, 34895: 4 }[pred];
      s.forEach((v, i) => { if (B === 4) dv.setFloat32(i * B, v, fp ? false : le); else dv.setUint16(i * B, half(v), fp ? false : le); });
      if (fp && comp === 8) { // floating point predictor: byte planes, then byte differences
        const row = bw * spp * B, wc = bw * spp, step = fp * spp, out = new Uint8Array(bytes.length);
        for (let y = 0; y < bh; y++) {
          const o2 = y * row;
          for (let k = 0; k < wc; k++) for (let j = 0; j < B; j++) out[o2 + j * wc + k] = bytes[o2 + k * B + j];
          for (let i = row - 1; i >= step; i--) out[o2 + i] = (out[o2 + i] - out[o2 + i - step]) & 255;
        }
        bytes = out;
      }
    } else {
      const ints = Array.from(s, v => Math.round(v));
      const hs = { 2: 1, 34892: 2, 34893: 4 }[pred];
      if (hs && comp === 8) { const row = bw * spp, step = hs * spp, mod = 2 ** bits; for (let y = 0; y < bh; y++) for (let i = row - 1; i >= step; i--) ints[y * row + i] = ((ints[y * row + i] - ints[y * row + i - step]) % mod + mod) % mod; }
      if (bits === 16) { bytes = new Uint8Array(ints.length * 2); const dv = new DataView(bytes.buffer); ints.forEach((v, i) => dv.setUint16(i * 2, v, le)); }
      else if (bits === 8) bytes = Uint8Array.from(ints);
      else if (bits === 32) { bytes = new Uint8Array(ints.length * 4); const dv = new DataView(bytes.buffer); ints.forEach((v, i) => dv.setUint32(i * 4, v, le)); }
      else { // packed, most significant bit first, rows on byte boundaries
        const rowBytes = Math.ceil(bw * spp * bits / 8); bytes = new Uint8Array(rowBytes * bh);
        for (let y = 0; y < bh; y++) { let bit = y * rowBytes * 8; for (let x = 0; x < bw * spp; x++) { const v = ints[y * bw * spp + x]; for (let k = bits - 1; k >= 0; k--, bit++) if ((v >> k) & 1) bytes[bit >> 3] |= 0x80 >> (bit & 7); } }
      }
    }
    if (comp === 8) { const z = await deflate(bytes); if (!z) throw new Error('no CompressionStream'); bytes = z; }
    encoded.push(bytes);
  }
  const R = (tag, type, vals) => [tag, type, vals];
  const raw = {
    tags: [
      R(T.NewSubFileType, 4, [0]), R(T.ImageWidth, 4, [W]), R(T.ImageLength, 4, [H]), R(T.BitsPerSample, 3, new Array(spp).fill(bits)),
      R(T.Compression, 3, [comp]), R(T.Photometric, 3, [linear ? 34892 : 32803]), R(T.SamplesPerPixel, 3, [spp]), R(T.PlanarConfiguration, 3, [1]),
      R(T.WhiteLevel, 4, new Array(spp).fill(flt ? 1 : white)),
      ...(flt ? [R(T.SampleFormat, 3, new Array(spp).fill(3)), R(T.WhiteLevel, 11, new Array(spp).fill(white))] : []),
      ...(pred !== 1 ? [R(T.Predictor, 3, [pred])] : []),
      ...(o.blackPattern || black ? [R(T.BlackLevelRepeatDim, 3, [rr, rc]), R(T.BlackLevel, 5, bv)] : []),
      ...(dH ? [R(T.BlackLevelDeltaH, 10, dH)] : []), ...(dV ? [R(T.BlackLevelDeltaV, 10, dV)] : []),
      ...(o.linTable ? [R(T.LinearizationTable, 3, o.linTable)] : []),
      ...(o.border ? [R(T.ActiveArea, 4, [bd.t, bd.l, bd.t + h, bd.l + w])] : []),
      ...(o.crop ? [R(T.DefaultCropOrigin, 4, [o.crop[0], o.crop[1]]), R(T.DefaultCropSize, 4, [o.crop[2], o.crop[3]])] : []),
      ...(o.defaultScale ? [R(T.DefaultScale, 5, o.defaultScale)] : []),
      ...(linear ? [] : [R(T.CFARepeatPatternDim, 3, [pat.rows, pat.cols]), R(T.CFAPattern, 1, pat.map), R(T.CFAPlaneColor, 1, [0, 1, 2]), R(T.CFALayout, 3, [1])]),
      ...(tiles ? [R(T.TileWidth, 4, [tiles[0]]), R(T.TileLength, 4, [tiles[1]])] : [R(T.RowsPerStrip, 4, [rps])]),
      ...(o.pgtm ? [R(T.ProfileGainTableMap, 7, o.pgtm)] : []),
      ...(o.ops1 ? [R(T.OpcodeList1, 7, o.ops1)] : []), ...(o.ops2 ? [R(T.OpcodeList2, 7, o.ops2)] : []), ...(o.ops3 ? [R(T.OpcodeList3, 7, o.ops3)] : []),
      ...(o.extra || []),
    ],
    ...(tiles ? { tiles: encoded } : { strips: encoded }),
  };
  if (flt) raw.tags = raw.tags.filter(t => !(t[0] === T.WhiteLevel && t[1] === 4));
  const cm1 = o.cm1 || mmul(diag(gains), XYZ_TO_SRGB65);
  const neutral = o.neutral === undefined ? gains : o.neutral;
  const profile = [
    R(T.DNGVersion, 1, [1, 6, 0, 0]), R(T.DNGBackwardVersion, 1, [1, 1, 0, 0]), R(T.Make, 2, 'HMP'), R(T.Model, 2, 'Synthetic'), R(T.UniqueCameraModel, 2, 'HMP Synthetic'),
    R(T.ColorMatrix1, 10, cm1.flat()), R(T.CalibrationIlluminant1, 3, [o.illum1 ?? 21]),
    ...(o.cm2 ? [R(T.ColorMatrix2, 10, o.cm2.flat()), R(T.CalibrationIlluminant2, 3, [o.illum2 ?? 17])] : []),
    ...(o.fm1 ? [R(T.ForwardMatrix1, 10, o.fm1.flat())] : []),
    ...(neutral ? [R(T.AsShotNeutral, 5, neutral)] : []), ...(o.whiteXY ? [R(T.AsShotWhiteXY, 5, o.whiteXY)] : []),
    ...(o.baseline ? [R(T.BaselineExposure, 10, [o.baseline])] : []),
    ...(o.toneCurve ? [R(T.ProfileToneCurve, 11, o.toneCurve)] : []),
    ...(o.orientation ? [R(T.Orientation, 3, [o.orientation])] : []),
  ];
  const subs = [];
  if (o.preview) subs.push({ tags: [R(T.NewSubFileType, 4, [1]), R(T.ImageWidth, 4, [48]), R(T.ImageLength, 4, [32]), R(T.BitsPerSample, 3, [8, 8, 8]), R(T.Compression, 3, [7]), R(T.Photometric, 3, [6]), R(T.SamplesPerPixel, 3, [3]), R(T.RowsPerStrip, 4, [32])], strips: [o.preview] });
  if (o.rawInSub === false) return tiffFile([{ ...raw, tags: [...raw.tags, ...profile], sub: subs }], { le });
  const thumb = o.thumb ? (() => { const t = new Uint8Array(16 * 12 * 3); for (let i = 0; i < 16 * 12; i++) t.set([200, 40, 30], i * 3); return t; })() : null;
  const ifd0 = {
    tags: [R(T.NewSubFileType, 4, [1]), ...profile,
      ...(thumb ? [R(T.ImageWidth, 4, [16]), R(T.ImageLength, 4, [12]), R(T.BitsPerSample, 3, [8, 8, 8]), R(T.Compression, 3, [1]), R(T.Photometric, 3, [2]), R(T.SamplesPerPixel, 3, [3]), R(T.RowsPerStrip, 4, [12]), R(T.PlanarConfiguration, 3, [1])] : [])],
    sub: [raw, ...subs], ...(thumb ? { strips: [thumb] } : {}),
  };
  return tiffFile([ifd0], { le });
}

/* ---------- opcode lists ---------- */
export function opcodeList(ops) {
  const b = new Uint8Array(4 + ops.reduce((s, op) => s + 16 + op.params.length, 0)), dv = new DataView(b.buffer);
  dv.setUint32(0, ops.length); let p = 4;
  for (const op of ops) { dv.setUint32(p, op.id); dv.setUint32(p + 4, 0x01030000); dv.setUint32(p + 8, op.flags || 0); dv.setUint32(p + 12, op.params.length); b.set(op.params, p + 16); p += 16 + op.params.length; }
  return b;
}
const be = (fmt, vals) => { const size = { L: 4, D: 8, F: 4 }; const b = new Uint8Array(fmt.split('').reduce((s, c) => s + size[c], 0)), dv = new DataView(b.buffer); let p = 0; [...fmt].forEach((c, i) => { if (c === 'L') dv.setUint32(p, vals[i]); else if (c === 'D') dv.setFloat64(p, vals[i]); else dv.setFloat32(p, vals[i]); p += size[c]; }); return b; };
// ProfileGainTableMap bytes: gains(j, i) -> the table (N values) of map point row j, column i
export function gainTableMap({ V = 1, H = 1, N = 2, sV = 1, sH = 1, oV = 0, oH = 0, w = [1 / 3, 1 / 3, 1 / 3, 0, 0], gains, le = false }) {
  const b = new Uint8Array(64 + 4 * V * H * N), dv = new DataView(b.buffer);
  dv.setUint32(0, V, le); dv.setUint32(4, H, le); dv.setFloat64(8, sV, le); dv.setFloat64(16, sH, le); dv.setFloat64(24, oV, le); dv.setFloat64(32, oH, le); dv.setUint32(40, N, le);
  w.forEach((v, i) => dv.setFloat32(44 + 4 * i, v, le));
  let p = 64; for (let j = 0; j < V; j++) for (let i = 0; i < H; i++) for (const g of gains(j, i)) { dv.setFloat32(p, g, le); p += 4; }
  return b;
}
export const gainMapOp = (gain, { plane = 0, planes = 1 } = {}) => ({ id: 9, params: concat([be('LLLLLLLL', [0, 0, 0, 0, plane, planes, 1, 1]), be('LL', [2, 2]), be('DDDD', [1, 1, 0, 0]), be('L', [1]), be('FFFF', [gain, gain, gain, gain])]) });

/* ---------- preview-only raw containers ---------- */
const box = (type, ...kids) => { const body = concat(kids), b = new Uint8Array(8 + body.length), dv = new DataView(b.buffer); dv.setUint32(0, b.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i); b.set(body, 8); return b; };
const hexBytes = s => Uint8Array.from(s.match(/../g).map(x => parseInt(x, 16)));
const u32be = (...v) => be('L'.repeat(v.length), v);
// kind: 'tiff' (a NEF-like file: JPEG_B as thumbnail, JPEG_A as a JPEG strip, raw data in a format Paint does not decode),
// 'cr3', 'raf', 'unknown' (JPEG_A inside other bytes), 'none' (no picture at all)
export function previewRaw(kind) {
  let seed = 12345; const rnd = n => Uint8Array.from({ length: n }, () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) & 0xd7); // never 0xFF D8
  if (kind === 'tiff') return tiffFile([{ tags: [[T.Make, 2, 'NIKON CORPORATION'], [T.Model, 2, 'Synthetic'], [T.Orientation, 3, [8]], [T.NewSubFileType, 4, [1]]], jpeg: JPEG_B,
    sub: [{ tags: [[T.NewSubFileType, 4, [1]], [T.Compression, 3, [6]], [T.ImageWidth, 4, [48]], [T.ImageLength, 4, [32]]], strips: [JPEG_A] },
      { tags: [[T.NewSubFileType, 4, [0]], [T.Compression, 3, [34713]], [T.Photometric, 3, [32803]], [T.ImageWidth, 4, [64]], [T.ImageLength, 4, [48]], [T.BitsPerSample, 3, [14]]], strips: [rnd(2000)] }] }]);
  if (kind === 'cr3') {
    const cmt1 = tiffFile([{ tags: [[T.Make, 2, 'Canon'], [T.Orientation, 3, [3]]] }]);
    const ftyp = box('ftyp', new TextEncoder().encode('crx '), u32be(1), new TextEncoder().encode('crx isom'));
    const thmb = box('THMB', u32be(0), be('L', [(16 << 16) | 16]), u32be(JPEG_B.length), u32be(0), JPEG_B);
    const canon = box('uuid', hexBytes('85c0b687820f11e08111f4ce462b6a48'), box('CMT1', cmt1), thmb);
    const prvw = box('uuid', hexBytes('eaf42b5e1c984b88b9fbb7dc406e4d16'), new Uint8Array(8), box('PRVW', u32be(0), new Uint8Array(2), be('L', [(64 << 16) | 40]), new Uint8Array(2), u32be(JPEG_D.length), JPEG_D));
    // moov with one track whose first sample (in mdat) is JPEG_A; the offset is patched once the layout is known
    const make = off => box('moov', canon, box('trak', box('mdia', box('minf', box('stbl', box('stsz', u32be(0), u32be(JPEG_A.length), u32be(1)), box('stco', u32be(0), u32be(1), u32be(off)))))));
    const head = concat([ftyp, make(0), prvw]), mdat = box('mdat', JPEG_A);
    return concat([ftyp, make(head.length + 8), prvw, mdat]);
  }
  if (kind === 'raf') {
    const head = new Uint8Array(160); head.set(new TextEncoder().encode('FUJIFILMCCD-RAW 0201FF383501'));
    new DataView(head.buffer).setUint32(84, 160, false); new DataView(head.buffer).setUint32(88, JPEG_C.length, false);
    return concat([head, JPEG_C, rnd(300)]);
  }
  if (kind === 'unknown') return concat([rnd(1234), JPEG_A, rnd(777)]);
  return rnd(5000);
}

/* ---------- checks ---------- */
const enc8 = v => srgbEncode(Math.max(0, Math.min(1, v))) * 255;
const want8 = rgb => rgb.map(enc8);
const pix = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
const near3 = (t, got, want, tol, msg) => t.near(got, want.map(v => +v.toFixed(1)), tol, msg);
async function render(bytes, opts = { tone: 'linear' }) { const s = await RawSession.open(bytes); return { s, img: await s.render(opts) }; }

export default async function (t) {
  /* --- colour maths --- */
  t.near(xyToTemp(D65).temp, 6504, 6, 'D65 is about 6504 K');
  t.near(xyToTemp({ x: 0.44757, y: 0.40745 }).temp, 2856, 10, 'standard light A is about 2856 K');
  t.near(xyToTemp(D50).temp, 5003, 6, 'D50 is about 5003 K');
  { const r = xyToTemp(tempToXy(5500, 10)); t.near([r.temp, r.tint], [5500, 10], 1, 'temperature and tint go there and back'); }
  { const m = colourModel({ n: 3, cm1: mmul(diag(GAINS), XYZ_TO_SRGB65), t1: 6500 }), xy = m.neutralToXy(GAINS); t.near([xy.x, xy.y], [D65.x, D65.y], 1e-5, 'the camera neutral of D65 gives the D65 white'); t.near(m.neutralFromXy(xy), GAINS, 1e-6, 'and back to the neutral'); }
  { const f = toneCurve(1); t.near(f(1), 1, 1e-9, 'the default tone curve keeps white'); t.ok(f(0.18) > 0.3 && f(0.18) < 0.42 && f(0.005) < 0.005 && f(0.5) > f(0.4), 'the default tone curve: middle tones about 1 EV brighter, deep shadows a little darker, rising: ' + f(0.18).toFixed(3)); let up = true; for (let i = 1; i <= 1000; i++) if (!(f(i / 1000) >= f((i - 1) / 1000))) up = false; t.ok(up, 'the default tone curve never falls'); }
  { const U = await loadUtif(); t.ok(typeof U.LosslessJpegDecode === 'function' && typeof U.JpegDecoder === 'function', "UTIF's decoders load through the shared loader of tiff-codec.mjs"); }

  /* --- TIFF reader --- */
  {
    const b = tiffFile([{ tags: [[T.ImageWidth, 4, [7]], [T.Make, 2, 'Ünï']], sub: [{ tags: [[T.ImageWidth, 3, [9]]] }] }], { le: false }), tf = parseTiff(b);
    t.ok(tf && !tf.le && tf.num(tf.ifds[0], T.ImageWidth) === 7 && tf.ifds[0].sub.length === 1 && tf.num(tf.ifds[0].sub[0], T.ImageWidth) === 9, 'big-endian TIFF with a SubIFD');
    const loop = tiffFile([{ tags: [[T.ImageWidth, 4, [1]]] }]); new DataView(loop.buffer).setUint32(8 + 2 + 12, 8, true); // the IFD points at itself
    t.eq(parseTiff(loop)?.ifds.length, 1, 'a directory loop is read once');
    const big = new Uint8Array(64), dv = new DataView(big.buffer); big.set([0x49, 0x49]); dv.setUint16(2, 43, true); dv.setUint16(4, 8, true); dv.setBigUint64(8, 16n, true);
    dv.setBigUint64(16, 1n, true); dv.setUint16(24, T.ImageWidth, true); dv.setUint16(26, 4, true); dv.setBigUint64(28, 1n, true); dv.setUint32(36, 4242, true);
    t.eq(parseTiff(big)?.num(parseTiff(big).ifds[0], T.ImageWidth), 4242, 'BigTIFF directories');
    const broken = tiffFile([{ tags: [[T.ImageWidth, 4, [5]], [T.ColorMatrix1, 10, [1, 2, 3, 4, 5, 6, 7, 8, 9]]] }]); const tb = parseTiff(broken); const e = tb.ifds[0].tags.get(T.ColorMatrix1);
    new DataView(broken.buffer).setUint32(8 + 2 + 12 + 8, 0x7ffffff0, true); // its value now points outside the file
    t.ok(parseTiff(broken).num(parseTiff(broken).ifds[0], T.ImageWidth) === 5 && !parseTiff(broken).ifds[0].tags.has(T.ColorMatrix1) && e, 'an entry pointing outside the file is skipped, the rest is read');
  }

  /* --- DNG: the basic picture --- */
  const base = await makeDng();
  const { s: s0, img: im0 } = await render(base);
  t.eq([im0.width, im0.height], [64, 48], 'DNG size');
  near3(t, pix(im0, 16, 12), want8(QUARTERS.gray), 1.2, 'gray stays neutral after white balance');
  near3(t, pix(im0, 48, 12), want8(QUARTERS.red), 1.2, 'the red patch is red with the right values');
  near3(t, pix(im0, 48, 36), want8(QUARTERS.blue), 1.2, 'the blue patch');
  t.eq(pix(im0, 16, 36), [255, 255, 255], 'a highlight clipped in some camera channels is white, not magenta');
  t.eq(s0.info().width, 64, 'info has the size');
  t.near(s0.info().temp, 6504, 15, 'as shot white balance of a D65 neutral is about 6500 K');
  { const ev = await s0.render({ tone: 'linear', ev: 1 }); near3(t, pix(ev, 16, 12), want8([0.4, 0.4, 0.4]), 1.2, 'exposure +1 EV doubles the light'); }
  { const d = await s0.render({}); const g = pix(d, 16, 12); t.ok(Math.abs(g[0] - g[2]) <= 1 && g[0] > 155 && g[0] < 185, 'the default look keeps gray neutral and brightens middle tones like cameras do: ' + g); t.eq(pix(d, 16, 36), [255, 255, 255], 'the default look keeps clipped highlights white'); }
  { const b = await render(await makeDng({ baseline: 0.5 })); near3(t, pix(b.img, 16, 12), want8([0.2 * Math.SQRT2, 0.2 * Math.SQRT2, 0.2 * Math.SQRT2]), 1.2, 'BaselineExposure is applied'); }
  for (const pattern of ['BGGR', 'GRBG', 'GBRG']) {
    const { img } = await render(await makeDng({ pattern }));
    near3(t, pix(img, 48, 12), want8(QUARTERS.red), 1.2, `${pattern}: red is red`); near3(t, pix(img, 16, 12), want8(QUARTERS.gray), 1.2, `${pattern}: gray is gray`);
  }
  { const { img } = await render(await makeDng({ pattern: 'XTRANS', w: 72, h: 48 })); near3(t, pix(img, 54, 12), want8(QUARTERS.red), 1.5, 'X-Trans: red'); near3(t, pix(img, 18, 12), want8(QUARTERS.gray), 1.5, 'X-Trans: gray'); t.eq(pix(img, 18, 36), [255, 255, 255], 'X-Trans: highlight white'); }
  { const { img } = await render(await makeDng({ linear: true })); near3(t, pix(img, 48, 12), want8(QUARTERS.red), 1.2, 'LinearRaw: red'); near3(t, pix(img, 16, 12), want8(QUARTERS.gray), 1.2, 'LinearRaw: gray'); }
  { const { img } = await render(await makeDng({ le: false })); t.eq(Array.from(img.data), Array.from(im0.data), 'a big-endian DNG gives the same picture'); }
  { const { img } = await render(await makeDng({ rawInSub: false })); t.eq(Array.from(img.data), Array.from(im0.data), 'raw data in IFD 0 gives the same picture'); }

  {
    const { img } = await render(await makeDng({ w: 256, h: 176, scene: chart }));
    let worst = 0, at = -1;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) { const [fx, fy] = chartPatch(i, j), p = pix(img, Math.floor(fx * 256), Math.floor(fy * 176)), want = CHART[j * 6 + i]; const e = Math.max(...p.map((v, c) => Math.abs(v - want[c]))); if (e > worst) { worst = e; at = j * 6 + i; } }
    t.ok(worst <= 2, `all 24 patches of a colour chart come out with their own sRGB values (largest difference ${worst}, patch ${at + 1})`);
  }

  /* --- geometry --- */
  {
    const { img } = await render(await makeDng({ border: { t: 2, l: 3, b: 2, r: 5 }, garbage: 65535 }));
    t.eq([img.width, img.height], [64, 48], 'ActiveArea: the masked border is left out');
    near3(t, pix(img, 48, 12), want8(QUARTERS.red), 1.2, 'ActiveArea: the colour pattern starts at its top left corner'); near3(t, pix(img, 0, 0), want8(QUARTERS.gray), 1.5, 'ActiveArea: no border pixels at the edge');
  }
  {
    const { img } = await render(await makeDng({ border: { t: 2, l: 3, b: 2, r: 5 }, crop: [2, 4, 56, 40] }));
    t.eq([img.width, img.height], [56, 40], 'DefaultCrop size');
    near3(t, pix(img, 0, 0), want8(QUARTERS.gray), 1.5, 'DefaultCrop: top left is gray'); near3(t, pix(img, 55, 0), want8(QUARTERS.red), 1.5, 'DefaultCrop: top right is red');
    near3(t, pix(img, 26, 16), want8(QUARTERS.gray), 1.5, 'DefaultCrop: origin (2, 4) moves the patches'); near3(t, pix(img, 34, 16), want8(QUARTERS.red), 1.5, 'DefaultCrop: the edge between gray and red is at x = 30'); t.eq(pix(img, 26, 24), [255, 255, 255], 'DefaultCrop: the highlight starts at y = 20');
  }
  {
    const { img } = await render(await makeDng({ orientation: 6 }));
    t.eq([img.width, img.height], [48, 64], 'Orientation 6 turns the picture');
    near3(t, pix(img, 36, 16), want8(QUARTERS.gray), 1.2, 'Orientation 6: gray (top left) goes to the top right');
    near3(t, pix(img, 36, 48), want8(QUARTERS.red), 1.2, 'Orientation 6: red (top right) goes to the bottom right');
    t.eq(pix(img, 12, 16), [255, 255, 255], 'Orientation 6: the highlight (bottom left) goes to the top left');
  }
  for (const [o, x, y] of [[3, 47, 35], [8, 12, 48], [2, 48, 12], [4, 16, 36], [5, 12, 16], [7, 36, 48]]) {
    const { img } = await render(await makeDng({ orientation: o }));
    near3(t, pix(img, x, y), want8(QUARTERS.gray), 1.2, `Orientation ${o}: gray where it belongs`);
  }
  { const { img } = await render(await makeDng({ defaultScale: [2, 1] })); t.eq([img.width, img.height], [128, 48], 'DefaultScale widens the picture'); near3(t, pix(img, 96, 12), want8(QUARTERS.red), 1.2, 'DefaultScale: red'); }

  /* --- storage --- */
  const same = async (o, msg, tol = 0) => {
    const { img } = await render(await makeDng(o));
    if (!tol) return t.eq(Array.from(img.data), Array.from(im0.data), msg);
    let worst = 0; for (let i = 0; i < img.data.length; i++) worst = Math.max(worst, Math.abs(img.data[i] - im0.data[i]));
    return t.ok(worst <= tol, `${msg} (largest difference ${worst})`);
  };
  await same({ rowsPerStrip: 7 }, 'strips of 7 rows');
  await same({ tiles: [16, 16] }, 'tiles of 16 x 16');
  await same({ tiles: [32, 32], border: null, w: 64, h: 48 }, 'tiles over the edge (32 x 32 for 64 x 48)');
  await same({ compression: 7, tiles: [16, 16] }, 'lossless JPEG tiles (1 component, predictor 1) through UTIF');
  await same({ compression: 7, tiles: [16, 16], ljComps: 2, ljPredictor: 6 }, 'lossless JPEG tiles with 2 components and predictor 6');
  await same({ compression: 7, rowsPerStrip: 12 }, 'lossless JPEG strips');
  for (const p of [2, 3, 4, 5, 7]) await same({ compression: 7, tiles: [16, 16], ljComps: 2, ljPredictor: p }, `lossless JPEG predictor ${p} (UTIF's differences, rebuilt here)`);
  { const { img } = await render(await makeDng({ linear: true, compression: 7, tiles: [16, 8], ljPredictor: 7, bits: 12, white: 4095, black: 0 })); near3(t, pix(img, 48, 12), want8(QUARTERS.red), 1.5, 'LinearRaw, 12-bit lossless JPEG with predictor 7 (as iPhones write)'); }
  await same({ compression: 8, tiles: [16, 16], predictor: 2 }, 'deflate tiles with the horizontal predictor');
  await same({ compression: 8, rowsPerStrip: 10, predictor: 34892 }, 'deflate strips with predictor X2');
  await same({ compression: 8, tiles: [32, 16] }, 'deflate without predictor');
  await same({ bits: 12, white: 4095, black: 64 }, 'packed 12-bit samples', 2);
  await same({ bits: 14, white: 16383, black: 512, rowsPerStrip: 5 }, 'packed 14-bit samples in strips', 2);
  await same({ float: true, bits: 32 }, '32-bit float samples', 1);
  await same({ float: true, bits: 16, compression: 8, predictor: 3, tiles: [16, 16] }, '16-bit float samples, deflate with the floating point predictor', 2);
  await same({ float: true, bits: 32, compression: 8, predictor: 34894, rowsPerStrip: 16 }, '32-bit float, floating point predictor X2', 1);
  await same({ blackPattern: [2, 2, [500, 520, 480, 510]], deltaH: Array.from({ length: 64 }, (_, i) => (i % 5) - 2), deltaV: Array.from({ length: 48 }, (_, i) => i % 3) }, 'black level per pattern position with column and row deltas', 1);
  await same({ linTable: Array.from({ length: 4096 }, (_, i) => Math.round((i / 4095) ** 2 * 65535)), bits: 16 }, 'LinearizationTable', 2);
  {
    const blob = new Blob([await makeDng({ w: 256, h: 192, scene: (x, y, w, h) => quarters(x, y, w, h) })]), bytesImg = (await render(new Uint8Array(await blob.arrayBuffer()))).img;
    const { img } = await render(blob);
    t.eq(Array.from(img.data), Array.from(bytesImg.data), 'a DNG read in pieces from a Blob gives the same picture as from bytes');
  }

  {
    // a file is read in pieces: opening reads its directories only, developing reads each byte about once, in small reads
    const bytes = await makeDng({ w: 1200, h: 900, rowsPerStrip: 900 }), blob = new Blob([bytes]), reads = [];
    const file = { size: blob.size, slice: (a, b) => { reads.push(Math.min(b, blob.size) - a); return blob.slice(a, b); } };
    const s = await RawSession.open(file), opened = reads.reduce((x, y) => x + y, 0);
    t.ok(opened < blob.size * 0.1, `opening a ${(blob.size / 1e6).toFixed(1)} MB DNG reads only its directories (${opened} bytes)`);
    reads.length = 0;
    const r = await s.render({ tone: 'linear', maxSide: 300 }), all = reads.reduce((x, y) => x + y, 0), most = Math.max(...reads);
    t.ok(all < blob.size * 1.2 && most <= 1 << 20, `developing reads each byte about once (${(all / blob.size).toFixed(2)} x the file, largest read ${most} bytes)`);
    t.eq([r.width, r.height], [300, 225], 'and gives the smaller copy asked for');
  }

  /* --- opcodes --- */
  { const { img } = await render(await makeDng({ ops2: opcodeList([gainMapOp(0.5, { planes: 1 })]) })); near3(t, pix(img, 16, 12), want8([0.1, 0.1, 0.1]), 1.2, 'GainMap (OpcodeList2) halves the light'); }
  { const { s } = await render(await makeDng({ ops3: opcodeList([{ id: 1, params: new Uint8Array(100) }]) })); t.ok(/lens distortion correction stored in this DNG was not applied/.test(s.notes()[0] || ''), 'an opcode Paint cannot apply gets a note: ' + s.notes()[0]); }
  { const { s } = await render(await makeDng({ ops3: opcodeList([{ id: 1, flags: 1, params: new Uint8Array(100) }]) })); t.eq(s.notes(), [], 'an optional opcode Paint cannot apply is skipped quietly'); }
  { const { img } = await render(await makeDng({ badPixels: [[20, 10, 0], [21, 11, 0]], ops1: opcodeList([{ id: 4, params: be('LL', [0, 0]) }]) })); near3(t, pix(img, 20, 10), want8(QUARTERS.gray), 1.5, 'FixBadPixelsConstant'); }
  { const { img } = await render(await makeDng({ badPixels: [[20, 10, 65535]], ops1: opcodeList([{ id: 5, params: be('LLLLL', [0, 1, 0, 10, 20]) }]) })); near3(t, pix(img, 20, 10), want8(QUARTERS.gray), 1.5, 'FixBadPixelsList'); }

  /* --- ProfileGainTableMap (local tone mapping of phones) --- */
  { const { img } = await render(await makeDng({ pgtm: gainTableMap({ gains: () => [2, 2] }) })); near3(t, pix(img, 16, 12), want8([0.4, 0.4, 0.4]), 1.2, 'ProfileGainTableMap: a gain of 2 everywhere doubles the light'); }
  {
    const { img } = await render(await makeDng({ pgtm: gainTableMap({ H: 2, N: 1, gains: (j, i) => [1 + i] }) }));
    const k = x => 1 + (x + 0.5) / 64;
    near3(t, pix(img, 16, 12), want8(QUARTERS.gray.map(v => v * k(16))), 1.2, 'ProfileGainTableMap: tables blended across the picture (left)');
    near3(t, pix(img, 48, 36), want8(QUARTERS.blue.map(v => v * k(48))), 1.5, 'ProfileGainTableMap: tables blended across the picture (right)');
  }
  for (const le of [false, true]) { const { img } = await render(await makeDng({ pgtm: gainTableMap({ N: 3, gains: () => [3, 2, 1], le }) })); near3(t, pix(img, 16, 12), want8([0.48, 0.48, 0.48]), 1.2, `ProfileGainTableMap: the gain follows the brightness (0.2 -> index 0.6 -> gain 2.4)${le ? ', little-endian map' : ''}`); }
  { const { s } = await render(await makeDng({ pgtm: new Uint8Array(70) })); t.eq(s.plan.colour.pgtm, null, 'a broken ProfileGainTableMap is ignored'); }

  /* --- colour --- */
  { const { img } = await render(await makeDng({ fm1: SRGB_TO_XYZ_D50 })); near3(t, pix(img, 48, 12), want8(QUARTERS.red), 1.2, 'ForwardMatrix: red'); near3(t, pix(img, 16, 12), want8(QUARTERS.gray), 1.2, 'ForwardMatrix: gray'); }
  { const { img } = await render(await makeDng({ cm1: mmul(diag([0.9, 1, 0.3]), XYZ_TO_SRGB65), illum1: 17, cm2: mmul(diag(GAINS), XYZ_TO_SRGB65), illum2: 21 })); near3(t, pix(img, 48, 12), want8(QUARTERS.red), 1.2, 'two calibrations: a daylight white uses the D65 matrix'); }
  { const { img } = await render(await makeDng({ neutral: null, whiteXY: [D65.x, D65.y] })); near3(t, pix(img, 16, 12), want8(QUARTERS.gray), 1.5, 'AsShotWhiteXY in place of AsShotNeutral'); }
  { const { img } = await render(await makeDng({ toneCurve: [0, 0, 1, 1] }), {}); near3(t, pix(img, 16, 12), want8(QUARTERS.gray), 1.2, 'ProfileToneCurve replaces the default look'); }
  {
    const grayWorld = (x, y, w, h) => (x > 58 && y > 42 ? QUARTERS.red : [0.1 + 0.3 * x / w, 0.1 + 0.3 * x / w, 0.1 + 0.3 * x / w]);
    const s = await RawSession.open(await makeDng({ scene: grayWorld, neutral: [1, 1, 1] }));
    const asShot = pix(await s.render({ tone: 'linear' }), 20, 10), auto = pix(await s.render({ tone: 'linear', wb: 'auto' }), 20, 10);
    t.ok(Math.abs(asShot[0] - asShot[2]) > 10, 'a wrong as-shot neutral gives a colour cast: ' + asShot);
    t.ok(Math.abs(auto[0] - auto[1]) <= 4 && Math.abs(auto[2] - auto[1]) <= 4, 'Auto white balance makes the gray world neutral: ' + auto);
    const tung = pix(await s0.render({ tone: 'linear', wb: 'tungsten' }), 16, 12), shade = pix(await s0.render({ tone: 'linear', wb: 'shade' }), 16, 12);
    t.ok(tung[2] > tung[0] + 20, 'Tungsten white balance on daylight is blue: ' + tung);
    t.ok(shade[0] > shade[2] + 5, 'Shade white balance on daylight is warm: ' + shade);
    const custom = await s0.render({ tone: 'linear', wb: { temp: 6504, tint: 0 } }); t.near(custom.wb.temp, 6504, 2, 'a temperature white balance reports itself');
  }

  /* --- smaller copies and previews --- */
  { const r = await s0.render({ tone: 'linear', k: 0.5 }); t.eq([r.width, r.height], [32, 24], 'half size'); near3(t, pix(r, 24, 6), want8(QUARTERS.red), 1.2, 'half size (superpixels): red'); near3(t, pix(r, 8, 6), want8(QUARTERS.gray), 1.2, 'half size: gray'); }
  { const r = await s0.render({ tone: 'linear', k: 0.25 }); t.eq([r.width, r.height], [16, 12], 'quarter size'); near3(t, pix(r, 12, 3), want8(QUARTERS.red), 1.2, 'quarter size: red'); }
  { const r = await s0.render({ tone: 'linear', preview: true, maxSide: 32 }); t.eq([r.width, r.height], [32, 24], 'preview from the small copy'); near3(t, pix(r, 24, 6), want8(QUARTERS.red), 1.5, 'preview: red'); t.eq(pix(r, 8, 18), [255, 255, 255], 'preview: highlight white'); }
  { const r = await (await RawSession.open(await makeDng({ orientation: 6 }))).render({ tone: 'linear', maxSide: 32 }); t.eq([r.width, r.height], [24, 32], 'a smaller copy is turned too'); }

  /* --- lossless JPEG details, unsupported DNGs --- */
  {
    const j = lj92(new Uint16Array([1, 2, 3, 4]), 2, 2, 1, { restart: 1 }); const info = ljpegInfo(j);
    t.eq([info.width, info.height, info.comps, info.precision, info.predictor, info.restart], [2, 2, 1, 16, 1, 1], 'lossless JPEG header');
    t.eq(Array.from((await loadUtif()).LosslessJpegDecode(lj92(new Uint16Array([100, 65535, 0, 40000, 7, 8]), 3, 2, 1))), [100, 65535, 0, 40000, 7, 8], 'the LJ92 encoder of this test and UTIF agree');
    const s = await RawSession.open(await makeDng({ compression: 7, tiles: [16, 16], ljRestart: 4 }));
    await t.throws(() => s.render({}), 'lossless JPEG with restart markers is refused (UTIF would decode it wrongly)', e => /variant/.test(e.unsupported || ''));
    const jxl = await makeDng({ extra: [] }); const tf = parseTiff(jxl); const raw = tf.all.find(d => d.where === 'IFD0.Sub1'); new DataView(jxl.buffer).setUint16(raw.tags.get(T.Compression).pos, 52546, true);
    t.eq(inspectDng(jxl).unsupported, 'it uses JPEG XL compression', 'JPEG XL raw data is reported, not decoded');
    t.eq(inspectDng(tiffFile([{ tags: [[T.ImageWidth, 4, [1]]] }])), null, 'a TIFF without DNGVersion is no DNG');
    t.eq(parseOpcodes(opcodeList([gainMapOp(2)])).map(o => o.id), [9], 'opcode lists are read');
  }

  /* --- previews of other raws --- */
  {
    const f = await findPreviews(previewRaw('tiff'));
    t.eq(f.previews.map(p => [p.kind, p.width, p.height, p.orient]).slice(0, 2), [['jpeg', 48, 32, 8], ['jpeg', 16, 16, 8]], 'TIFF-based raw: the JPEG strip and the thumbnail, largest first, with the orientation of IFD 0');
    const c = await findPreviews(previewRaw('cr3'));
    t.eq(c.previews.map(p => [p.width, p.height, p.where]), [[64, 40, 'PRVW'], [48, 32, 'track'], [16, 16, 'THMB']], 'CR3: PRVW, the JPEG track and THMB');
    t.eq(c.orient, 3, 'CR3: orientation from CMT1');
    const r = await findPreviews(previewRaw('raf'));
    t.eq(r.previews.map(p => [p.width, p.height, p.orient, p.exif.length]), [[40, 24, 6, 1]], "RAF: the embedded JPEG with its own EXIF orientation");
    const u = await findPreviews(previewRaw('unknown'));
    t.eq(u.previews.map(p => [p.offset, p.width, p.where]), [[1234, 48, 'scan']], 'an unknown raw: the JPEG found by scanning');
    t.eq((await findPreviews(previewRaw('none'))).previews, [], 'no JPEG, no preview');
    t.eq(jpegFrame(JPEG_D).progressive, true, 'progressive JPEG frame');
    const blobRaf = await findPreviews(new Blob([previewRaw('raf')])); t.eq(blobRaf.previews[0]?.offset, 160, 'previews found in a Blob too');
  }
  { const a = { width: 2, height: 1, data: new Uint8ClampedArray([1, 1, 1, 255, 2, 2, 2, 255]) }, o6 = orient(a, 6), o8 = orient(a, 8); t.eq([o6.width, o6.height, o6.data[0], o8.data[0]], [1, 2, 1, 2], 'orientation turns pictures with Paint\'s own turns'); }
  {
    const st = makeState();
    t.eq(await rawOp(st, { op: 'render', token: 'x', opts: {} }), { error: 'nocache' }, 'a job without its session asks for the file again');
    const o = await rawOp(st, { op: 'open', file: new Blob([await makeDng({ w: 32, h: 24 })]), token: 'a' });
    t.eq([o.kind, o.info.width, o.info.height], ['dng', 32, 24], 'open job: a DNG session');
    const r = await rawOp(st, { op: 'render', token: 'a', opts: { tone: 'linear' } }); t.eq([r.width, r.height, r.data.length], [32, 24, 32 * 24 * 4], 'render job');
    const p = await rawOp(st, { op: 'open', file: new Blob([previewRaw('raf')]), token: 'b' }); t.eq([p.kind, p.reason, p.previews.length], ['preview', null, 1], 'open job: a raw Paint does not decode gives its previews');
    const j = await rawOp(st, { op: 'jpeg', file: new Blob([previewRaw('raf')]), preview: p.previews[0] }); t.eq([j.width, j.height], [40, 24], "jpeg job: UTIF's decoder");
    t.ok(j.data[0] > 180 && j.data[1] > 170 && j.data[2] < 90 && j.data[(10 * 40 + 35) * 4] < 40, 'jpeg job: yellow left, black right');
  }

  /* --- the feature in Paint (no browser: no window, no worker; the page does the work) --- */
  {
    const app = headlessApp([feature]);
    t.ok(!!apiOf(app, 'files.camera-raw'), 'feature loads');
    for (const e of ['dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', '3fr', 'erf', 'kdc', 'dcr', 'mrw', 'iiq', 'rwl', 'x3f']) if (!app.ext.format(e, 'open')) t.ok(false, 'no format for .' + e);
    t.ok(!!app.ext.format('nef', 'open'), 'every raw extension has the format');
    await app.openFile(new File([await makeDng({ orientation: 6 })], 'photo.dng'));
    t.eq([app.doc.width, app.doc.height, app.fileName], [48, 64, 'photo.dng'], 'a DNG opens in Paint, turned upright');
    const l = app.doc.layers[0], g = px({ width: l.width, height: l.height, data: l.data }, 36, 16);
    t.ok(Math.abs(g[0] - g[2]) <= 2 && g[0] > 110, 'the opened DNG is developed with the default look: ' + g);
    const before = app.notes.length;
    await app.openFile(new File([previewRaw('tiff')], 'camera.nef'));
    t.eq([app.doc.width, app.doc.height], [32, 48], "a NEF opens the camera's preview, turned by its orientation (8)");
    const lp = app.doc.layers[0], P = (x, y) => px({ width: lp.width, height: lp.height, data: lp.data }, x, y);
    t.ok(P(3, 44)[0] > 200 && P(3, 44)[2] > 200, 'orientation 8: the white corner (top left of the JPEG) is at the bottom left: ' + P(3, 44));
    t.ok(P(20, 36)[0] > 150 && P(20, 36)[2] < 100 && P(20, 6)[2] > 150, 'orientation 8: red at the bottom, blue at the top');
    const note = app.notes.slice(before).map(n => n[0]).join(' ');
    t.ok(/camera's own preview of this raw photo \(32 × 48 pixels\); for the full raw data, convert it to DNG with the free Adobe DNG Converter\./.test(note), 'the note says what was opened and how to get the raw data: ' + note);
    await app.openFile(new File([previewRaw('raf')], 'fuji.raf'));
    t.eq([app.doc.width, app.doc.height], [24, 40], "a RAF's JPEG turned by its own EXIF orientation");
    await app.openFile(new File([previewRaw('cr3')], 'canon.cr3'));
    t.eq([app.doc.width, app.doc.height], [64, 40], 'a CR3 opens its PRVW preview');
    const jxl = await makeDng({ preview: JPEG_A, thumb: true }); const tf = parseTiff(jxl); new DataView(jxl.buffer).setUint16(tf.all.find(d => d.where === 'IFD0.Sub1').tags.get(T.Compression).pos, 52546, true);
    const n0 = app.notes.length;
    await app.openFile(new File([jxl], 'new.dng'));
    t.eq([app.doc.width, app.doc.height], [48, 32], 'a DNG with JPEG XL raw data opens its JPEG preview');
    t.ok(/can't decode the raw data of this DNG \(it uses JPEG XL compression\), so it opened the preview stored in the file \(48 × 32 pixels\)/.test(app.notes.slice(n0).map(n => n[0]).join(' ')), 'and says why');
    const thumbOnly = await makeDng({ thumb: true, compression: 7, tiles: [16, 16], ljRestart: 2 });
    await app.openFile(new File([thumbOnly], 'odd.dng'));
    t.eq([app.doc.width, app.doc.height], [16, 12], 'a DNG Paint cannot decode while developing falls back to its RGB thumbnail');
    t.eq(px({ width: 16, height: 12, data: app.doc.layers[0].data }, 5, 5), [200, 40, 30, 255], 'the RGB thumbnail pixels');
    const n1 = app.notes.length;
    await app.openFile(new File([previewRaw('none')], 'nothing.orf'));
    t.ok(app.notes.slice(n1).some(n => n[0] === NO_PREVIEW), 'a raw without any preview gets a friendly message');
    t.eq([app.doc.width, app.doc.height], [16, 12], 'and the picture open before stays');
  }
}
