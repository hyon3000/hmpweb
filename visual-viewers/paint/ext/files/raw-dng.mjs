// Camera raw: DNG decoding (Adobe Digital Negative specification 1.6) to an 8-bit sRGB picture.
//   inspectDng(tiff)         the plan: raw IFD (NewSubFileType 0, also inside SubIFDs), CFA or LinearRaw, sizes, crop,
//                            orientation, colour tags; or { unsupported: 'reason' } for a DNG Paint cannot decode
//   RawSession.open(file)    reads only the directories (the file is read in pieces: a 1 GB DNG never sits in memory)
//   session.render(opts)     streams the raw in bands of rows: strips or tiles (uncompressed, lossless JPEG through
//                            UTIF.js, deflate with every DNG predictor, lossy JPEG), OpcodeList1, linearization
//                            (LinearizationTable, BlackLevel and its deltas, WhiteLevel; chapter 5), OpcodeList2, white
//                            balance (as shot / auto / presets), demosaicing (raw-demosaic.mjs), OpcodeList3, smaller copies
//                            by area averaging, camera -> XYZ D50 -> linear sRGB (chapter 6, raw-colour.mjs), exposure
//                            (BaselineExposure + EV), ProfileGainTableMap, tone curve keeping the hue, sRGB transfer,
//                            dithering to 8 bits
//                            (colour/depth.mjs), DefaultScale and Orientation
//   session.render({ preview: true, maxSide })   the same from a small copy kept after the first pass (fast previews)
// Used by raw-worker.mjs and, when no worker can start, on the page. No DOM.
import { ByteSource, readTiff, parseTiff, T } from './raw-tiff.mjs?v=e1288471';
import { inflate } from '../../../office-region/flate.mjs?v=7806cbf2';
import { colourModel, rows, mmul, diag, mvec, XYZ_D50_TO_SRGB, XYZ_D50_TO_RIMM, D55, tempToXy, xyToTemp, illuminantTemp, toneCurve, cubicSpline, table, srgbEncode } from './raw-colour.mjs?v=f068bf91';
import { CfaRows, blockOf, superRow } from './raw-demosaic.mjs?v=d7de9997';
import { noise } from '../colour/depth.mjs?v=4914c719';

export const unsupported = reason => Object.assign(new Error('Unsupported DNG: ' + reason), { unsupported: reason });
const aborted = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
// White balance presets (temperature K, tint) as Adobe's raw converters name them
export const WB_PRESETS = { daylight: [5500, 10], cloudy: [6500, 10], shade: [7500, 10], tungsten: [2850, 0], fluorescent: [3800, 21], flash: [5500, 0] };
const PREVIEW_SIDE = 1024;   // long side of the small copy kept for previews and Auto white balance
const MAX_BLOCK = 768 << 20; // most bytes one decoded strip or tile may take

/* ---------- the plan ---------- */
// tiff: a parsed TIFF (raw-tiff.mjs) with the values of VALUE_TAGS loaded, or bytes in memory. Null when it is no DNG.
export function inspectDng(tiff) {
  const t = tiff && tiff.ifds ? tiff : parseTiff(tiff);
  if (!t) return null;
  const ifd0 = t.ifds[0];
  if (!t.has(ifd0, T.DNGVersion)) return null;
  let raw = null, best = -1;
  for (const ifd of t.all) {
    if (ifd.where.includes('EXIF')) continue;
    const ph = t.num(ifd, T.Photometric, -1);
    if (t.num(ifd, T.NewSubFileType, 0) !== 0 || (ph !== 32803 && ph !== 34892)) continue;
    const a = t.num(ifd, T.ImageWidth, 0) * t.num(ifd, T.ImageLength, 0);
    if (a > best) { best = a; raw = ifd; }
  }
  if (!raw) return { unsupported: 'it holds no raw picture Paint can find' };
  const w = t.num(raw, T.ImageWidth, 0), h = t.num(raw, T.ImageLength, 0), spp = t.num(raw, T.SamplesPerPixel, 1);
  const bpsAll = t.nums(raw, T.BitsPerSample, 8) || [16], bps = bpsAll[0], sf = t.num(raw, T.SampleFormat, 1);
  const comp = t.num(raw, T.Compression, 1), pred = t.num(raw, T.Predictor, 1), photometric = t.num(raw, T.Photometric);
  const planar = t.num(raw, T.PlanarConfiguration, 1), isCfa = photometric === 32803;
  if (!(w > 0 && h > 0) || w * h > 2e9) return { unsupported: 'its size is not readable' };
  if (![1, 7, 8, 34892].includes(comp)) return { unsupported: comp === 52546 ? 'it uses JPEG XL compression' : 'it uses a compression Paint does not know' };
  if (!(spp >= 1 && spp <= 4) || (spp > 1 && planar !== 1)) return { unsupported: 'its colour planes are stored separately' };
  if (bpsAll.some(b => b !== bps)) return { unsupported: 'its samples have different bit depths' };
  if (sf === 3 ? ![16, 24, 32].includes(bps) : (sf !== 1 || bps < 1 || bps > 32)) return { unsupported: 'it uses an unusual sample format' };
  if (comp === 34892 && bps !== 8) return { unsupported: 'it uses an unusual lossy JPEG' };
  if (comp === 7 && (sf === 3 || bps > 16)) return { unsupported: 'it uses an unusual lossless JPEG' };
  let cfa = null, planes = spp;
  if (isCfa) {
    if (spp !== 1) return { unsupported: 'it uses an unusual sample layout' };
    if (t.num(raw, T.CFALayout, 1) !== 1) return { unsupported: 'it uses a staggered sensor layout' };
    const dim = t.nums(raw, T.CFARepeatPatternDim, 2) || [2, 2], pat = t.nums(raw, T.CFAPattern, 64), pc = t.nums(raw, T.CFAPlaneColor, 8) || [0, 1, 2];
    const [cr, cc] = dim;
    if (!(cr > 0 && cc > 0 && cr <= 8 && cc <= 8) || !pat || pat.length < cr * cc) return { unsupported: 'its colour filter pattern is missing' };
    const map = pat.slice(0, cr * cc).map(v => pc.indexOf(v));
    planes = pc.length;
    if (map.some(p => p < 0) || new Set(map).size !== planes) return { unsupported: 'it uses an unusual colour filter pattern' };
    cfa = { rows: cr, cols: cc, map };
  } else if (spp !== 1 && spp !== 3 && spp !== 4) return { unsupported: 'it uses an unusual number of colours' };
  if (planes === 2 || planes > 4) return { unsupported: 'it uses an unusual number of colours' };
  let tiles = null, strips = null, bw, bh, count0;
  if (t.has(raw, T.TileWidth)) {
    const tw = t.num(raw, T.TileWidth, 0), th = t.num(raw, T.TileLength, 0), offsets = t.nums(raw, T.TileOffsets), counts = t.nums(raw, T.TileByteCounts);
    const need = Math.ceil(w / tw) * Math.ceil(h / th);
    if (!(tw > 0 && th > 0) || !offsets || !counts || offsets.length < need || counts.length < need) return { unsupported: 'its raw data is not readable' };
    tiles = { tw, th, offsets, counts }; bw = tw; bh = th; count0 = counts[0];
  } else {
    const offsets = t.nums(raw, T.StripOffsets), counts = t.nums(raw, T.StripByteCounts), rps = Math.min(h, t.num(raw, T.RowsPerStrip, h) || h);
    if (!offsets || !counts || offsets.length < Math.ceil(h / rps) || counts.length < offsets.length) return { unsupported: 'its raw data is not readable' };
    strips = { rps, offsets, counts }; bw = w; bh = rps; count0 = counts[0];
  }
  if (comp !== 1 && bw * bh * spp * Math.ceil(bps / 8) > MAX_BLOCK) return { unsupported: 'its raw data is stored in one very big compressed piece' };
  // a few writers store 10 to 14-bit samples unpacked in 16 bits while saying the smaller depth
  const store16 = comp === 1 && sf === 1 && bps > 8 && bps < 16 && count0 >= bw * Math.min(bh, h) * spp * 2;
  // linearization (chapter 5)
  const lin = t.nums(raw, T.LinearizationTable, 65536);
  const [rr, rc] = (t.nums(raw, T.BlackLevelRepeatDim, 2) || [1, 1]).map(v => Math.max(1, Math.min(16, v | 0)));
  const bl = t.nums(raw, T.BlackLevel, rr * rc * spp) || [0], black = [];
  for (let i = 0; i < rr * rc * spp; i++) black.push(Number.isFinite(bl[i]) ? bl[i] : bl.length === 1 ? bl[0] : 0);
  const defWhite = sf === 3 ? 1 : 2 ** bps - 1, wl = t.nums(raw, T.WhiteLevel, spp);
  const white = Array.from({ length: spp }, (_, s) => (wl && wl.length ? (wl[s] ?? wl[0]) : defWhite));
  const a = t.nums(raw, T.ActiveArea, 4);
  const aa = a && a[2] > a[0] && a[3] > a[1] && a[2] <= h && a[3] <= w ? { t: a[0], l: a[1], b: a[2], r: a[3] } : { t: 0, l: 0, b: h, r: w };
  const aw = aa.r - aa.l, ah = aa.b - aa.t;
  const dH = t.nums(raw, T.BlackLevelDeltaH, aw), dV = t.nums(raw, T.BlackLevelDeltaV, ah);
  const co = t.nums(raw, T.DefaultCropOrigin, 2) || [0, 0], cs = t.nums(raw, T.DefaultCropSize, 2) || [aw, ah];
  let cx = Math.max(0, Math.round(co[0])), cy = Math.max(0, Math.round(co[1])), cw = Math.round(cs[0]), ch = Math.round(cs[1]);
  if (!(cw > 0 && ch > 0) || cx + cw > aw || cy + ch > ah) { cx = 0; cy = 0; cw = aw; ch = ah; }
  const ds = t.nums(raw, T.DefaultScale, 2) || [1, 1], scale = ds.map(v => (v > 0.1 && v < 10 ? v : 1));
  let orient = t.num(ifd0, T.Orientation, 0) || t.num(raw, T.Orientation, 1);
  if (!(orient >= 1 && orient <= 8)) orient = 1;
  const op = tag => { const e = raw.tags.get(tag); return e && e.bytes >= 4 ? { pos: e.pos, len: e.bytes } : null; };
  // colour (chapter 6): the primary camera profile is in IFD 0
  const n = planes, m = (tag, r, c) => rows(t.nums(ifd0, tag, r * c), r, c);
  const colour = {
    n,
    cm1: m(T.ColorMatrix1, n, 3), cm2: m(T.ColorMatrix2, n, 3), fm1: m(T.ForwardMatrix1, 3, n), fm2: m(T.ForwardMatrix2, 3, n),
    rm1: m(T.ReductionMatrix1, 3, n), rm2: m(T.ReductionMatrix2, 3, n), cc1: null, cc2: null,
    ab: t.nums(ifd0, T.AnalogBalance, n), t1: illuminantTemp(t.num(ifd0, T.CalibrationIlluminant1, 0)), t2: illuminantTemp(t.num(ifd0, T.CalibrationIlluminant2, 0)),
    asShotNeutral: t.nums(ifd0, T.AsShotNeutral, n), asShotXy: t.nums(ifd0, T.AsShotWhiteXY, 2),
    baseline: t.num(ifd0, T.BaselineExposure, 0) + t.num(ifd0, T.BaselineExposureOffset, 0), tone: null,
  };
  colour.pgtm = n === 3 ? parseGainTableMap(t.bytes(raw, T.ProfileGainTableMap) || t.bytes(ifd0, T.ProfileGainTableMap)) : null;
  if (t.str(ifd0, T.CameraCalibrationSignature) === t.str(ifd0, T.ProfileCalibrationSignature)) { colour.cc1 = m(T.CameraCalibration1, n, n); colour.cc2 = m(T.CameraCalibration2, n, n); }
  const tc = t.nums(ifd0, T.ProfileToneCurve, 2 * 8192);
  if (tc && tc.length >= 4) { const pts = []; for (let i = 0; i + 1 < tc.length; i += 2) if (!pts.length || tc[i] > pts[pts.length - 1][0]) pts.push([tc[i], tc[i + 1]]); if (pts.length >= 2) colour.tone = pts; }
  if (n >= 3 && !colour.cm1) return { unsupported: 'it has no colour information' };
  const outW = Math.max(1, Math.round(cw * scale[0])), outH = Math.max(1, Math.round(ch * scale[1]));
  return {
    le: t.le, width: w, height: h, spp, bps, sf, comp, pred, photometric, cfa, planes, tiles, strips, store16,
    lin: lin && lin.length ? lin : null, black: { rr, rc, v: black }, dH: dH && dH.length ? dH : null, dV: dV && dV.length ? dV : null, white,
    aa, crop: { x: aa.l + cx, y: aa.t + cy, w: cw, h: ch }, scale, orient,
    ops: { 1: op(T.OpcodeList1), 2: op(T.OpcodeList2), 3: op(T.OpcodeList3) }, colour,
    outW, outH, dispW: orient >= 5 ? outH : outW, dispH: orient >= 5 ? outW : outH,
    make: t.str(ifd0, T.Make), model: t.str(ifd0, T.UniqueCameraModel) || t.str(ifd0, T.Model),
  };
}

// ProfileGainTableMap (DNG 1.6, written by phones such as iPhones for their local tone mapping): MapPointsV x MapPointsH
// gain tables of MapPointsN points over the ActiveArea, looked up by a weighted mix of the RIMM values. The values are
// read big-endian like opcode lists; a map that only makes sense the other way round is read little-endian.
export function parseGainTableMap(b) {
  if (!b || b.length < 64) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (const le of [false, true]) {
    const V = dv.getUint32(0, le), H = dv.getUint32(4, le), N = dv.getUint32(40, le);
    if (!(V >= 1 && H >= 1 && N >= 1 && V * H * N <= 1 << 22 && 64 + 4 * V * H * N <= b.length)) continue;
    const sV = dv.getFloat64(8, le), sH = dv.getFloat64(16, le), oV = dv.getFloat64(24, le), oH = dv.getFloat64(32, le);
    if (![sV, sH, oV, oH].every(Number.isFinite) || (V > 1 && !(sV > 0)) || (H > 1 && !(sH > 0))) continue;
    const w = [0, 1, 2, 3, 4].map(i => dv.getFloat32(44 + 4 * i, le)), g = new Float32Array(V * H * N);
    for (let i = 0; i < g.length; i++) g[i] = dv.getFloat32(64 + 4 * i, le);
    if (w.every(Number.isFinite) && g.every(v => v >= 0 && v < 1e6)) return { V, H, N, sV, sH, oV, oH, w, g };
  }
  return null;
}

/* ---------- reading samples ---------- */
const half = h => { const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 0 ? s * f * 2 ** -24 : e === 31 ? (f ? NaN : s * Infinity) : s * (1 + f / 1024) * 2 ** (e - 15); };
const fp24 = v => { const s = v >> 23 ? -1 : 1, e = (v >> 16) & 127, f = v & 0xffff; return e === 0 ? s * f * 2 ** -78 : e === 127 ? (f ? NaN : s * Infinity) : s * (1 + f / 65536) * 2 ** (e - 63); };

// Samples of bw x bh pixels (spp each) from bytes b, rows starting on byte boundaries; bits = the stored depth.
function unpack(b, plan, bw, bh, littleEndian, bits = plan.bps, floatShuffled = false) {
  const { spp, sf } = plan, n = bw * bh * spp, out = sf === 3 ? new Float32Array(n) : bits <= 8 ? new Uint8Array(n) : bits <= 16 ? new Uint16Array(n) : new Uint32Array(n);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), rowSamples = bw * spp;
  if (floatShuffled) { // already turned into big-endian bytes per sample by the floating point predictor
    const B = bits / 8;
    for (let i = 0; i < n && (i + 1) * B <= b.length; i++) {
      const p = i * B;
      out[i] = B === 4 ? dv.getFloat32(p, false) : B === 2 ? half(dv.getUint16(p, false)) : fp24((b[p] << 16) | (b[p + 1] << 8) | b[p + 2]);
    }
    return out;
  }
  if (bits === 8) { out.set(b.subarray(0, Math.min(n, b.length))); return out; }
  if (bits === 16 || bits === 32 || (sf === 3 && bits === 24)) {
    const B = bits / 8, max = Math.min(n, Math.floor(b.length / B));
    for (let i = 0; i < max; i++) {
      const p = i * B;
      out[i] = sf === 3 ? (B === 4 ? dv.getFloat32(p, littleEndian) : B === 2 ? half(dv.getUint16(p, littleEndian)) : fp24(littleEndian ? (b[p + 2] << 16) | (b[p + 1] << 8) | b[p] : (b[p] << 16) | (b[p + 1] << 8) | b[p + 2]))
        : B === 2 ? dv.getUint16(p, littleEndian) : dv.getUint32(p, littleEndian);
    }
    return out;
  }
  // other bit depths: packed, most significant bit first (DNG requires FillOrder 1 even in little-endian files)
  const rowBytes = Math.ceil(rowSamples * bits / 8);
  for (let y = 0; y < bh; y++) {
    let bit = y * rowBytes * 8; const end = Math.min(b.length * 8, (y + 1) * rowBytes * 8);
    for (let x = 0; x < rowSamples; x++, bit += bits) {
      if (bit + bits > end) break;
      let v = 0, need = bits, p = bit;
      while (need > 0) { const byte = b[p >> 3], avail = 8 - (p & 7), take = Math.min(avail, need); v = v * (1 << take) + ((byte >> (avail - take)) & ((1 << take) - 1)); need -= take; p += take; }
      out[y * rowSamples + x] = v;
    }
  }
  return out;
}
// Undo a horizontal differencing predictor on integer samples (2, 34892 X2, 34893 X4), per row.
function undoPredictor(s, bw, bh, spp, stride, bits) {
  const row = bw * spp, step = stride * spp, mod = 2 ** Math.min(32, bits);
  for (let y = 0; y < bh; y++) { const o = y * row; for (let i = step; i < row; i++) s[o + i] = (s[o + i] + s[o + i - step]) % mod; }
}
// Undo the floating point predictor (3, 34894 X2, 34895 X4; Adobe Photoshop TIFF technical note 3): byte differencing,
// then the byte planes back into big-endian samples.
function undoFloatPredictor(b, bw, bh, spp, stride, B) {
  const row = bw * spp * B, out = new Uint8Array(b.length), step = stride * spp, wc = bw * spp;
  for (let y = 0; y < bh; y++) {
    const o = y * row; if (o + row > b.length) break;
    for (let i = step; i < row; i++) b[o + i] = (b[o + i] + b[o + i - step]) & 255;
    for (let k = 0; k < wc; k++) for (let j = 0; j < B; j++) out[o + k * B + j] = b[o + j * wc + k];
  }
  return out;
}
// The header of a lossless JPEG stream: { width, height, comps, precision, predictor, restart, pt }, { lossy } or null.
export function ljpegInfo(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2, info = { restart: 0 };
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1]; if (m === 0xff) { p++; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { if (m !== 0xc3) return { lossy: true }; info = { ...info, precision: b[p + 4], height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8], comps: b[p + 9] }; }
    else if (m === 0xdd) info.restart = (b[p + 4] << 8) | b[p + 5];
    else if (m === 0xda) { const ns = b[p + 4], q = p + 5 + ns * 2; info.predictor = b[q]; info.pt = b[q + 2] & 15; return info.width ? info : null; }
    p += 2 + len;
  }
  return null;
}

// Lossless JPEG through UTIF.LosslessJpegDecode. UTIF rebuilds the samples with predictor 1 for every predictor but 6; its
// decoded differences are right all the same (the first row and column use the same predictors in every mode), so the
// samples inside are rebuilt here with the stream's real predictor (2 to 5, and 7, which iPhone DNGs use).
export function ljpegDecode(UT, b, info = ljpegInfo(b)) {
  const out = UT.LosslessJpegDecode(b), p = info?.predictor;
  if (!info || p === 1 || p === 6) return out;
  const E = info.comps, X = info.width * E, mask = out instanceof Uint16Array ? 0xffff : 0xff, row = new Int32Array(X);
  for (let y = 1; y < info.height; y++) {
    const o = y * X;
    if (o + X > out.length) break;
    for (let i = 0; i < X; i++) row[i] = out[o + i];
    for (let i = E; i < X; i++) {
      const d = row[i] - row[i - E], Ra = out[o + i - E], Rb = out[o + i - X], Rc = out[o + i - E - X];
      const pr = p === 2 ? Rb : p === 3 ? Rc : p === 4 ? Ra + Rb - Rc : p === 5 ? Ra + ((Rb - Rc) >> 1) : p === 7 ? (Ra + Rb) >> 1 : Ra;
      out[o + i] = (pr + d) & mask;
    }
  }
  return out;
}

/* ---------- opcode lists (chapter 7) ---------- */
export function parseOpcodes(b) {
  const list = [];
  if (!b || b.length < 4) return list;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), count = dv.getUint32(0, false);
  let p = 4;
  for (let i = 0; i < count && p + 16 <= b.length; i++) {
    const id = dv.getUint32(p, false), flags = dv.getUint32(p + 8, false), size = dv.getUint32(p + 12, false);
    if (p + 16 + size > b.length) break;
    list.push({ id, optional: !!(flags & 1), dv: new DataView(b.buffer, b.byteOffset + p + 16, size) });
    p += 16 + size;
  }
  return list;
}
const WHOLE = { t: 0, l: 0, b: 0, r: 0, plane: 0, planes: 65535, rp: 1, cp: 1 };
const area = dv => ({ t: dv.getUint32(0), l: dv.getUint32(4), b: dv.getUint32(8), r: dv.getUint32(12), plane: dv.getUint32(16), planes: dv.getUint32(20), rp: Math.max(1, dv.getUint32(24)), cp: Math.max(1, dv.getUint32(28)) });
// GainMap: { a: area, gain(row, col, plane) } for an image of W x H (bilinear inside the map, edges replicated)
function gainMap(dv, W, H) {
  const a = area(dv), pv = dv.getUint32(32), ph = dv.getUint32(36), sv = dv.getFloat64(40), sh = dv.getFloat64(48), ov = dv.getFloat64(56), oh = dv.getFloat64(64), mp = dv.getUint32(72);
  if (!(pv > 0 && ph > 0 && mp > 0) || 76 + pv * ph * mp * 4 > dv.byteLength) return null;
  const g = new Float32Array(pv * ph * mp); for (let i = 0; i < g.length; i++) g[i] = dv.getFloat32(76 + i * 4);
  const idx = (v, n, sp, o, size) => { const f = sp > 0 ? ((v + 0.5) / size - o) / sp : 0; if (!(f > 0)) return [0, 0, 0]; if (f >= n - 1) return [n - 1, n - 1, 0]; const i = Math.floor(f); return [i, i + 1, f - i]; };
  return { a, gain(row, col, plane) {
    const mpl = Math.min(plane, mp - 1), [r0, r1, fr] = idx(row, pv, sv, ov, H), [c0, c1, fc] = idx(col, ph, sh, oh, W);
    const at = (r, c) => g[(r * ph + c) * mp + mpl];
    return (at(r0, c0) * (1 - fc) + at(r0, c1) * fc) * (1 - fr) + (at(r1, c0) * (1 - fc) + at(r1, c1) * fc) * fr;
  } };
}
// FixVignetteRadial: gain(row, col) = 1 + k0 r^2 + k1 r^4 + ... (r = 1 at the image corner farthest from the centre)
function vignette(dv, W, H) {
  const k = [0, 8, 16, 24, 32].map(o => dv.getFloat64(o)), cx = dv.getFloat64(40) * (W - 1), cy = dv.getFloat64(48) * (H - 1);
  const mx = Math.max(cx, W - 1 - cx), my = Math.max(cy, H - 1 - cy), m2 = mx * mx + my * my || 1;
  return (row, col) => { const r2 = ((col - cx) ** 2 + (row - cy) ** 2) / m2; return 1 + r2 * (k[0] + r2 * (k[1] + r2 * (k[2] + r2 * (k[3] + r2 * k[4])))); };
}
// The per-pixel opcodes as { area, fn(value, row, col, plane) }; unit = value of 1.0 (65535 for stored 16-bit values).
function pixelOp(op, W, H, unit, top) {
  const dv = op.dv, clip = v => (v > 0 ? (v < top ? v : top) : 0);
  switch (op.id) {
    case 9: { const g = gainMap(dv, W, H); return g && { area: g.a, fn: (v, r, c, p) => clip(v * g.gain(r, c, p)) }; }
    case 3: { const g = vignette(dv, W, H); return { area: WHOLE, fn: (v, r, c) => clip(v * g(r, c)) }; }
    case 7: {
      const a = area(dv), n = dv.getUint32(32); if (!n || 36 + 2 * n > dv.byteLength) return null;
      const tb = new Float64Array(n); for (let k = 0; k < n; k++) tb[k] = dv.getUint16(36 + 2 * k);
      const s = unit === 1 ? 65535 : 1; // stored integers index the table directly; linear values through 16 bits
      return { area: a, fn: v => tb[Math.min(n - 1, Math.max(0, Math.round(v * s)))] / s };
    }
    case 8: {
      const a = area(dv), d = Math.min(8, dv.getUint32(32)), c = []; for (let k = 0; k <= d; k++) c.push(dv.getFloat64(36 + 8 * k));
      return { area: a, fn: v => { const x = v / unit; let y = 0; for (let k = d; k >= 0; k--) y = y * x + c[k]; return clip(y * unit); } };
    }
    case 10: case 11: case 12: case 13: {
      const a = area(dv), n = dv.getUint32(32); if (36 + 4 * n > dv.byteLength) return null;
      const vals = new Float32Array(n); for (let k = 0; k < n; k++) vals[k] = dv.getFloat32(36 + 4 * k);
      const perRow = op.id === 10 || op.id === 12, add = op.id <= 11;
      return { area: a, fn: (v, r, c) => { const k = perRow ? Math.floor((r - a.t) / a.rp) : Math.floor((c - a.l) / a.cp); if (!(k >= 0 && k < n)) return v; return clip(add ? v + vals[k] * unit : v * vals[k]); } };
    }
  }
  return null;
}
const PIXEL_OPS = new Set([3, 7, 8, 9, 10, 11, 12, 13]);
const OPNAMES = { 1: 'lens distortion correction', 14: 'lens distortion correction', 2: 'fisheye correction', 6: 'trimming' };

/* ---------- rows of linear values, decoded band by band ---------- */
class RowStore {
  constructor(s) { this.s = s; this.bands = []; this.next = s.R.y0; this.width = s.Rw * s.plan.spp; }
  // makes rows up to y (raw coordinates) ready
  async ensure(y) {
    const s = this.s, { R } = s, P = s.plan;
    y = Math.min(y, R.y1 - 1);
    while (this.next <= y) {
      const th = P.tiles ? P.tiles.th : 0;
      let y1 = th && th <= 512 ? (Math.floor(this.next / th) + 1) * th : this.next + 128;
      y1 = Math.min(R.y1, y1);
      this.bands.push({ y0: this.next, y1, data: await s.band(this.next, y1) });
      this.next = y1;
    }
    while (this.bands.length > 1 && this.bands[0].y1 < y - 64) this.bands.shift();
  }
  row(y) {
    for (const b of this.bands) if (y >= b.y0 && y < b.y1) return b.data.subarray((y - b.y0) * this.width, (y - b.y0 + 1) * this.width);
    return this.zero ||= new Float32Array(this.width);
  }
}

/* ---------- the session ---------- */
export class RawSession {
  // input: a File / Blob (read in pieces) or bytes; throws unsupported() for a DNG Paint cannot decode
  static async open(input) {
    const src = ByteSource.of(input), t = await readTiff(src);
    if (!t || !t.has(t.ifds[0], T.DNGVersion)) throw Object.assign(unsupported('this is not a DNG file'), { notDng: true });
    await t.loadTags(t.all.filter(d => !d.where.includes('EXIF')));
    const plan = inspectDng(t);
    if (!plan || plan.unsupported) throw unsupported(plan?.unsupported || 'this is not a DNG file');
    const s = new RawSession(src, plan);
    await s.init();
    return s;
  }
  constructor(src, plan) {
    this.src = src; this.plan = plan; this.skipped = new Set(); this.cache = new Map();
    const { aa, crop } = plan, M = 4; // a few pixels around the crop, for demosaicing at its edges
    const R = this.R = { x0: Math.max(aa.l, crop.x - M), y0: Math.max(aa.t, crop.y - M), x1: Math.min(aa.r, crop.x + crop.w + M), y1: Math.min(aa.b, crop.y + crop.h + M) };
    this.Rw = R.x1 - R.x0; this.Rh = R.y1 - R.y0;
  }
  async init() {
    const P = this.plan;
    if (P.comp === 7 || P.comp === 34892) this.UT = await (await import('./tiff-codec.mjs?v=a903b772')).loadUtif(); // UTIF.js, shared with the TIFF reader
    this.ops = {};
    for (const k of [1, 2, 3]) {
      const r = P.ops[k];
      this.ops[k] = r ? parseOpcodes(await this.src.read(r.pos, r.len)) : [];
      for (const op of this.ops[k]) if (!PIXEL_OPS.has(op.id) && !(k === 1 && (op.id === 4 || op.id === 5) && P.cfa) && !op.optional) this.skipped.add(OPNAMES[op.id] || 'a correction');
    }
    if (P.planes >= 3) this.model = colourModel(P.colour);
  }
  info() {
    const P = this.plan, wb = this.whiteBalanceSync('as-shot');
    return { width: P.dispW, height: P.dispH, make: P.make, model: P.model, temp: Math.round(wb.temp), tint: Math.round(wb.tint), colour: P.planes >= 3 };
  }
  notes() { const k = [...this.skipped]; return k.length ? ['The ' + k.join(' and ') + ' stored in this DNG ' + (k.length > 1 ? 'were' : 'was') + ' not applied.'] : []; }

  // the strips or tiles that hold rows [y0, y1) of the area
  blocksFor(y0, y1) {
    const P = this.plan, R = this.R, out = [];
    if (P.tiles) {
      const { tw, th } = P.tiles, across = Math.ceil(P.width / tw);
      for (let ty = Math.floor(y0 / th); ty * th < y1; ty++) for (let tx = Math.floor(R.x0 / tw); tx * tw < R.x1; tx++) { const i = ty * across + tx; out.push({ i, x: tx * tw, y: ty * th, w: tw, h: th, off: P.tiles.offsets[i], len: P.tiles.counts[i] }); }
    } else {
      const { rps } = P.strips;
      for (let k = Math.floor(y0 / rps); k * rps < y1; k++) out.push({ i: k, x: 0, y: k * rps, w: P.width, h: Math.min(rps, P.height - k * rps), off: P.strips.offsets[k], len: P.strips.counts[k] });
    }
    return out;
  }
  // stored values of rows [y0, y1) (columns of the area) as Float32Array; missing data reads as 0
  async samples(y0, y1) {
    const P = this.plan, { R, Rw } = this, spp = P.spp, out = new Float32Array((y1 - y0) * Rw * spp);
    for (const [i, c] of this.cache) if (c.bottom <= y0) this.cache.delete(i);
    for (const bk of this.blocksFor(y0, y1)) {
      const a = Math.max(y0, bk.y), b = Math.min(y1, bk.y + bk.h), x0 = Math.max(bk.x, R.x0), x1 = Math.min(bk.x + bk.w, R.x1);
      if (b <= a || x1 <= x0) continue;
      const got = await this.blockRows(bk, a, b);
      if (!got) continue;
      for (let y = a; y < b; y++) {
        const s0 = ((y - got.y) * bk.w + (x0 - bk.x)) * spp;
        if (s0 >= got.data.length) break;
        out.set(got.data.subarray(s0, Math.min(got.data.length, s0 + (x1 - x0) * spp)), ((y - y0) * Rw + (x0 - R.x0)) * spp);
      }
    }
    return out;
  }
  async blockRows(bk, a, b) {
    const P = this.plan;
    if (!(bk.off > 0) || !(bk.len > 0) || bk.off >= this.src.length) return null;
    if (P.comp === 1 && !P.tiles) { // uncompressed strips: only the rows needed, straight from the file
      const bits = P.store16 ? 16 : P.bps, rowBytes = Math.ceil(bk.w * P.spp * bits / 8), start = (a - bk.y) * rowBytes;
      if (start >= bk.len) return null;
      const bytes = await this.src.read(bk.off + start, Math.min((b - a) * rowBytes, bk.len - start));
      return { y: a, data: unpack(bytes, P, bk.w, b - a, P.le, bits) };
    }
    let c = this.cache.get(bk.i);
    if (!c) {
      const data = await this.decodeBlock(bk);
      if (!data) return null;
      this.cache.set(bk.i, c = { y: bk.y, data, bottom: bk.y + bk.h });
    }
    return c;
  }
  // every sample of one strip or tile (bk.w x bk.h x spp), or null when its data cannot be read
  async decodeBlock(bk) {
    const P = this.plan, b = await this.src.read(bk.off, bk.len), need = bk.w * bk.h * P.spp;
    if (P.comp === 1) return unpack(b, P, bk.w, bk.h, P.le, P.store16 ? 16 : P.bps);
    if (P.comp === 8) {
      const B = P.sf === 3 ? P.bps / 8 : 0, expect = Math.ceil(bk.w * P.spp * P.bps / 8) * bk.h;
      let raw;
      try { raw = await inflate(b, { max: expect + 64, partial: true }); } catch { return null; }
      const fstride = { 3: 1, 34894: 2, 34895: 4 }[P.pred];
      if (fstride && B) return unpack(undoFloatPredictor(raw, bk.w, bk.h, P.spp, fstride, B), P, bk.w, bk.h, P.le, P.bps, true);
      const s = unpack(raw, P, bk.w, bk.h, P.le);
      const hs = { 2: 1, 34892: 2, 34893: 4 }[P.pred];
      if (hs && !B) undoPredictor(s, bk.w, bk.h, P.spp, hs, P.bps);
      return s;
    }
    if (P.comp === 7) {
      const info = ljpegInfo(b);
      if (!info || info.lossy) throw unsupported('it uses an unusual lossless JPEG');
      if (info.restart || info.pt || !(info.predictor >= 1 && info.predictor <= 7)) throw unsupported('it uses a lossless JPEG variant Paint does not decode yet');
      let out;
      try { out = ljpegDecode(this.UT, b, info); } catch { return null; }
      if (out.length >= need) return out.length === need ? out : out.subarray(0, need);
      const pad = new Uint16Array(need); pad.set(out); return pad;
    }
    if (P.comp === 34892) {
      try {
        const d = new this.UT.JpegDecoder(); d.parse(b);
        const px = d.getData(d.width, d.height), out = new Uint8Array(need), comps = Math.round(px.length / (d.width * d.height)) || 1;
        for (let y = 0; y < Math.min(bk.h, d.height); y++) for (let x = 0; x < Math.min(bk.w, d.width); x++) for (let c = 0; c < P.spp; c++) out[(y * bk.w + x) * P.spp + c] = px[(y * d.width + x) * comps + Math.min(c, comps - 1)];
        return out;
      } catch { return null; }
    }
    return null;
  }
  // linear values (0..1) of rows [y0, y1): OpcodeList1, linearization, OpcodeList2
  async band(y0, y1) {
    const data = await this.samples(y0, y1);
    this.applyOps(1, data, y0, y1);
    this.linearize(data, y0, y1);
    this.applyOps(2, data, y0, y1);
    return data;
  }
  // chapter 5: LinearizationTable, black level (pattern + column and row deltas; pattern origin = ActiveArea top-left),
  // rescaling by 1 / (WhiteLevel - largest black level of the plane), clipping to 0..1
  linearize(data, y0, y1) {
    const P = this.plan, { aa, spp, black: { rr, rc, v: bl }, dH, dV, white, lin, sf } = P, { R, Rw } = this;
    if (!this.lz) {
      const maxDH = new Float64Array(rc), maxDV = new Float64Array(rr);
      if (dH) { maxDH.fill(-Infinity); dH.forEach((v, i) => { maxDH[i % rc] = Math.max(maxDH[i % rc], v); }); }
      if (dV) { maxDV.fill(-Infinity); dV.forEach((v, i) => { maxDV[i % rr] = Math.max(maxDV[i % rr], v); }); }
      for (let i = 0; i < rc; i++) if (!Number.isFinite(maxDH[i])) maxDH[i] = 0;
      for (let i = 0; i < rr; i++) if (!Number.isFinite(maxDV[i])) maxDV[i] = 0;
      const scale = new Float64Array(spp);
      for (let s = 0; s < spp; s++) {
        let mb = -Infinity;
        for (let r = 0; r < rr; r++) for (let c = 0; c < rc; c++) mb = Math.max(mb, bl[(r * rc + c) * spp + s] + maxDH[c] + maxDV[r]);
        scale[s] = white[s] > mb ? 1 / (white[s] - mb) : 1 / (white[s] || 1);
      }
      // the black level of each column of the area, for each row of the black pattern
      const colBlack = [];
      for (let r = 0; r < rr; r++) {
        const cb = new Float32Array(Rw * spp);
        for (let x = 0; x < Rw; x++) { const ax = x + R.x0 - aa.l, d = dH ? (dH[ax] || 0) : 0, pc = (r * rc + ax % rc) * spp; for (let s = 0; s < spp; s++) cb[x * spp + s] = bl[pc + s] + d; }
        colBlack.push(cb);
      }
      this.lz = { scale, colBlack, L: lin && sf !== 3 ? Float64Array.from(lin) : null };
    }
    const { scale, colBlack, L } = this.lz, last = L ? L.length - 1 : 0, W = Rw * spp;
    for (let y = y0; y < y1; y++) {
      const ay = y - aa.t, cb = colBlack[ay % rr], dv = dV ? (dV[ay] || 0) : 0, o = (y - y0) * W;
      for (let i = 0; i < W; i++) {
        let v = data[o + i];
        if (L) v = L[v < last ? (v > 0 ? Math.round(v) : 0) : last];
        v = (v - cb[i] - dv) * scale[spp === 1 ? 0 : i % spp];
        data[o + i] = v > 0 ? (v < 1 ? v : 1) : 0;
      }
    }
  }
  // OpcodeList1 (stored values, raw image coordinates) and OpcodeList2 (linear values, ActiveArea coordinates) on a band
  applyOps(which, data, y0, y1) {
    const list = this.ops[which];
    if (!list.length) return;
    const P = this.plan, { R, Rw } = this, spp = P.spp, ox = which === 1 ? 0 : P.aa.l, oy = which === 1 ? 0 : P.aa.t;
    const W = which === 1 ? P.width : P.aa.r - P.aa.l, H = which === 1 ? P.height : P.aa.b - P.aa.t;
    const unit = which === 1 ? (P.sf === 3 ? 1 : P.bps > 16 ? 0xffffffff : 65535) : 1;
    for (const op of list) {
      if (op.id === 4 || op.id === 5) { if (which === 1 && P.cfa) { try { this.fixBadPixels(op, data, y0, y1); } catch { /* broken list: skipped */ } } continue; }
      let f = null;
      try { f = pixelOp(op, W, H, unit, unit); } catch { f = null; }
      if (!f) continue;
      const a = f.area, all = !(a.b > a.t && a.r > a.l), T0 = all ? 0 : a.t, B0 = all ? H : a.b, L0 = all ? 0 : a.l, R0 = all ? W : a.r;
      const r0 = y0 - oy, r1 = y1 - oy, c0 = R.x0 - ox, c1 = R.x1 - ox, p1 = Math.min(spp, a.plane + Math.max(1, a.planes));
      for (let row = Math.max(r0, T0); row < Math.min(r1, B0); row++) {
        if ((row - T0) % a.rp) continue;
        const o = (row - r0) * Rw;
        for (let col = Math.max(c0, L0); col < Math.min(c1, R0); col++) {
          if ((col - L0) % a.cp) continue;
          const i = (o + col - c0) * spp;
          for (let p = a.plane; p < p1; p++) data[i + p] = f.fn(data[i + p], row, col, p);
        }
      }
    }
  }
  // FixBadPixelsConstant / FixBadPixelsList: the mean of the nearest pixels of the same colour
  fixBadPixels(op, data, y0, y1) {
    const { R, Rw } = this, dv = op.dv, rowsN = y1 - y0, bad = [];
    if (op.id === 4) { const k = dv.getUint32(0); for (let i = 0; i < data.length; i++) if (data[i] === k) bad.push(i); }
    else {
      const np = dv.getUint32(4), nr = dv.getUint32(8), add = (row, col) => { const y = row - y0, x = col - R.x0; if (y >= 0 && y < rowsN && x >= 0 && x < Rw) bad.push(y * Rw + x); };
      for (let k = 0; k < np; k++) add(dv.getUint32(12 + 8 * k), dv.getUint32(16 + 8 * k));
      for (let k = 0, o = 12 + 8 * np; k < nr; k++, o += 16) {
        const t = dv.getUint32(o), l = dv.getUint32(o + 4), b = dv.getUint32(o + 8), r = dv.getUint32(o + 12);
        for (let row = Math.max(t, y0); row < Math.min(b, y1); row++) for (let col = Math.max(l, R.x0); col < Math.min(r, R.x1); col++) add(row, col);
      }
    }
    if (!bad.length) return;
    const isBad = new Set(bad), taps = [[-2, 0], [2, 0], [0, -2], [0, 2], [-2, -2], [2, 2], [-2, 2], [2, -2]];
    for (const i of bad) {
      const y = Math.floor(i / Rw), x = i % Rw; let s = 0, n = 0;
      for (const [dx, dy] of taps) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= Rw || yy >= rowsN) continue; const j = yy * Rw + xx; if (isBad.has(j)) continue; s += data[j]; n++; }
      if (n) data[i] = s / n;
    }
  }

  /* ----- white balance ----- */
  // { xy, neutral (largest = 1), temp, tint } for 'as-shot', a preset name, { temp, tint } or a camera neutral
  whiteBalanceSync(wb, neutralIn = null) {
    const P = this.plan, C = P.colour;
    if (P.planes < 3) return { xy: null, neutral: [1], temp: 0, tint: 0 };
    const model = this.model, norm = v => { const m = Math.max(...v); return v.map(x => Math.min(1, Math.max(0.001, x / m))); };
    let xy = null, neutral = neutralIn;
    if (!neutral) {
      if (wb && typeof wb === 'object' && wb.temp > 0) xy = tempToXy(wb.temp, wb.tint || 0);
      else if (WB_PRESETS[wb]) xy = tempToXy(...WB_PRESETS[wb]);
      else {
        const a = C.asShotNeutral;
        if (a && a.length === P.planes && a.every(v => v > 0)) neutral = norm(a);
        else if (C.asShotXy && C.asShotXy[0] > 0 && C.asShotXy[1] > 0) xy = { x: C.asShotXy[0], y: C.asShotXy[1] };
        else xy = D55;
      }
    }
    if (neutral) xy = model.neutralToXy(neutral); else neutral = model.neutralFromXy(xy);
    const { temp, tint } = xyToTemp(xy);
    return { xy, neutral, temp, tint };
  }
  async whiteBalance(wb, ctx) {
    if (wb === 'auto' && this.plan.planes >= 3) { const n = await this.autoNeutral(ctx); if (n) return this.whiteBalanceSync(null, n); }
    return this.whiteBalanceSync(wb === 'auto' ? 'as-shot' : wb);
  }
  // camera neutral of "Auto": grey world over the small copy, leaving out nearly clipped and very dark pixels
  async autoNeutral(ctx) {
    const sm = await this.small(ctx), n = this.plan.planes, sum = new Float64Array(n), d = sm.data;
    let cnt = 0;
    for (let i = 0; i < sm.w * sm.h; i++) {
      let hi = 0; for (let p = 0; p < n; p++) hi = Math.max(hi, d[i * n + p]);
      if (hi >= 0.95 || hi < 0.02) continue;
      for (let p = 0; p < n; p++) sum[p] += d[i * n + p];
      cnt++;
    }
    const m = Math.max(...sum);
    return cnt && m > 0 && sum.every(v => v > 0) ? Array.from(sum, v => Math.min(1, Math.max(0.001, v / m))) : null;
  }

  /* ----- rendering ----- */
  // the small copy (camera values, linear, no white balance; DefaultScale applied, not oriented), made once
  async small(ctx = {}) {
    if (this.smallImg) return this.smallImg;
    const P = this.plan, n = P.planes, k = Math.min(1, PREVIEW_SIDE / Math.max(P.outW, P.outH));
    const w = Math.max(1, Math.round(P.outW * k)), h = Math.max(1, Math.round(P.outH * k)), data = new Float32Array(w * h * n);
    await this.stream({ ow: w, oh: h, mul: new Array(n).fill(1) }, ctx, (ty, row) => data.set(row, ty * w * n));
    return (this.smallImg = { w, h, data });
  }
  // Streams the picture (crop and DefaultScale) at ow x oh: camera values white-balanced by mul and clipped at the camera
  // white (clipped highlights stay neutral), OpcodeList3 applied, then resampled; emit(ty, row) gets each output row
  // (planes interleaved).
  async stream({ ow, oh, mul }, { onProgress = null, signal = null } = {}, emit) {
    const P = this.plan, { R, Rw, Rh } = this, n = P.planes, spp = P.spp, c = P.crop;
    const b = P.cfa ? blockOf(P.cfa, n) : 0;
    const phaseX = P.cfa ? (R.x0 - P.aa.l) % P.cfa.cols : 0, phaseY = P.cfa ? (R.y0 - P.aa.t) % P.cfa.rows : 0;
    const superpixel = b > 0 && ow <= Math.floor(c.w / b) && oh <= Math.floor(c.h / b);
    const cx = c.x - R.x0, cy = c.y - R.y0;
    let sx0 = cx, sy0 = cy, sw = c.w, sh = c.h;
    if (superpixel) { // whole pattern blocks inside the crop
      sx0 = cx + ((b - ((cx + phaseX) % b)) % b); sy0 = cy + ((b - ((cy + phaseY) % b)) % b);
      sw = Math.floor((cx + c.w - sx0) / b); sh = Math.floor((cy + c.h - sy0) / b);
    }
    const store = new RowStore(this), rowOf = y => store.row(R.y0 + y);
    const rs = new Resampler(sw, sh, ow, oh, n, emit);
    const planes = Array.from({ length: n }, () => new Float32Array(P.cfa && !superpixel ? Rw : sw)), line = new Float32Array(sw * n), cnt = new Float64Array(n);
    const cfa = P.cfa && !superpixel ? new CfaRows({ rowOf, w: Rw, h: Rh, pat: P.cfa, phaseX, phaseY, planes: n, mul }) : null;
    const sp = { rowOf, pat: P.cfa, phaseX, phaseY, planes: n, mul };
    // OpcodeList3 (ActiveArea coordinates, after demosaicing)
    const W3 = P.aa.r - P.aa.l, H3 = P.aa.b - P.aa.t, ops3 = [];
    for (const op of this.ops[3]) { let f = null; try { f = pixelOp(op, W3, H3, 1, 1); } catch { f = null; } if (f) ops3.push(f); }
    for (let sy = 0; sy < sh; sy++) {
      if (signal?.aborted) throw aborted();
      let xoff = 0, ay;
      if (superpixel) { const top = sy0 + sy * b; await store.ensure(R.y0 + top + b - 1); superRow(sp, b, sx0, sy0, sy, sw, planes, cnt); ay = top + (b - 1) / 2; }
      else if (cfa) { const y = sy0 + sy; await store.ensure(R.y0 + Math.min(Rh - 1, y + 3)); cfa.row(y, planes); xoff = sx0; ay = y; }
      else {
        const y = sy0 + sy; await store.ensure(R.y0 + y); const src = rowOf(y);
        for (let x = 0; x < sw; x++) for (let p = 0; p < n; p++) { const v = src[(sx0 + x) * spp + p] * mul[p]; planes[p][x] = v < 1 ? (v > 0 ? v : 0) : 1; }
        ay = y;
      }
      for (let p = 0; p < n; p++) { const pl = planes[p]; for (let x = 0; x < sw; x++) line[x * n + p] = pl[x + xoff]; }
      if (ops3.length) {
        const row = Math.round(ay + R.y0 - P.aa.t);
        for (const f of ops3) {
          const a = f.area, all = !(a.b > a.t && a.r > a.l);
          if (!all && (row < a.t || row >= a.b || (row - a.t) % a.rp)) continue;
          for (let x = 0; x < sw; x++) {
            const col = Math.round((superpixel ? sx0 + x * b + (b - 1) / 2 : sx0 + x) + R.x0 - P.aa.l);
            if (!all && (col < a.l || col >= a.r || (col - a.l) % a.cp)) continue;
            for (let p = a.plane; p < Math.min(n, a.plane + Math.max(1, a.planes)); p++) line[x * n + p] = f.fn(line[x * n + p], row, col, p);
          }
        }
      }
      rs.push(line);
      if (onProgress && (sy & 15) === 15) onProgress((sy + 1) / sh);
    }
  }
  // camera values (white-balanced) -> linear sRGB with the exposure gain
  outMatrix(wb, gain) {
    const n = this.plan.planes;
    if (n < 3) return [[gain], [gain], [gain]];
    const M = this.model.cameraToXYZ(wb.xy, wb.neutral);
    if (!M || M.some(r => r.some(v => !Number.isFinite(v)))) throw unsupported('its colour matrices cannot be used');
    const Mwb = mmul(M, diag(wb.neutral)), Y = mvec(Mwb, new Array(n).fill(1))[1];
    return mmul(XYZ_D50_TO_SRGB, Mwb).map(r => r.map(v => v * gain / (Y > 0 ? Y : 1)));
  }
  // The ProfileGainTableMap for an ow x oh rendering of the crop: row(ty) blends the tables of that row, gain(x, r, g, b)
  // gives the gain of a pixel from its white-balanced camera values. Null without a map.
  gainTables(wb, ow, oh) {
    const P = this.plan, map = P.colour.pgtm;
    if (!map || P.planes !== 3) return null;
    // white-balanced camera values -> RIMM after BaselineExposure (the table input ignores the user's Exposure)
    const Mwb = mmul(this.model.cameraToXYZ(wb.xy, wb.neutral), diag(wb.neutral)), Y = mvec(Mwb, [1, 1, 1])[1] || 1;
    const M = mmul(XYZ_D50_TO_RIMM, Mwb).map(r => r.map(v => v * 2 ** (P.colour.baseline || 0) / Y));
    if (M.some(r => r.some(v => !Number.isFinite(v)))) return null;
    const { V, H, N, sV, sH, oV, oH, w, g } = map, HN = H * N, cur = new Float32Array(HN), c = P.crop;
    const aw = P.aa.r - P.aa.l, ah = P.aa.b - P.aa.t, hx = new Int32Array(ow), fx = new Float32Array(ow);
    for (let x = 0; x < ow; x++) {
      const u = (c.x - P.aa.l + (x + 0.5) * c.w / ow) / aw, p = H > 1 ? Math.min(H - 1, Math.max(0, (u - oH) / sH)) : 0;
      hx[x] = Math.max(0, Math.min(H - 2, Math.floor(p))); fx[x] = H > 1 ? p - hx[x] : 0;
    }
    const [m0, m1, m2] = M;
    return {
      row(ty) {
        const v = (c.y - P.aa.t + (ty + 0.5) * c.h / oh) / ah, q = V > 1 ? Math.min(V - 1, Math.max(0, (v - oV) / sV)) : 0;
        const j0 = Math.max(0, Math.min(V - 2, Math.floor(q))), fy = V > 1 ? q - j0 : 0, j1 = V > 1 ? j0 + 1 : j0;
        for (let i = 0; i < HN; i++) cur[i] = g[j0 * HN + i] * (1 - fy) + g[j1 * HN + i] * fy;
      },
      gain(x, a, b, d) {
        const R = m0[0] * a + m0[1] * b + m0[2] * d, G = m1[0] * a + m1[1] * b + m1[2] * d, B = m2[0] * a + m2[1] * b + m2[2] * d;
        let t = w[0] * R + w[1] * G + w[2] * B + w[3] * Math.min(R, G, B) + w[4] * Math.max(R, G, B);
        t = t > 0 ? (t < 1 ? t : 1) : 0;
        let f = t * N; if (f > N - 1) f = N - 1; // "multiply the table input value by MapPointsN"
        const i0 = f | 0, i1 = i0 + 1 < N ? i0 + 1 : i0, k = f - i0, h0 = hx[x] * N, h1 = H > 1 ? h0 + N : h0;
        const g0 = cur[h0 + i0] + (cur[h0 + i1] - cur[h0 + i0]) * k, g1 = cur[h1 + i0] + (cur[h1 + i1] - cur[h1 + i0]) * k;
        return g0 + (g1 - g0) * fx[x];
      },
    };
  }
  // opts: { wb: 'as-shot' | 'auto' | preset name | { temp, tint }, ev, k (size factor <= 1), maxSide, tone: 'linear',
  // preview: true (from the small copy) }. Returns { width, height, data (RGBA, oriented), wb: { temp, tint }, notes }.
  async render(opts = {}, ctx = {}) {
    const P = this.plan, n = P.planes;
    const wb = await this.whiteBalance(opts.wb || 'as-shot', ctx);
    const gain = 2 ** ((P.colour.baseline || 0) + (Number(opts.ev) || 0));
    const Mo = this.outMatrix(wb, gain), mul = wb.neutral.map(v => 1 / v);
    let k = Math.min(1, opts.k > 0 ? opts.k : 1);
    if (opts.maxSide > 0) k = Math.min(k, opts.maxSide / Math.max(P.outW, P.outH));
    const ow = Math.max(1, Math.round(P.outW * k)), oh = Math.max(1, Math.round(P.outH * k));
    const out = writer(ow, oh, P.orient, n, Mo, gain, opts.tone === 'linear' ? 'linear' : P.colour.tone ? cubicSpline(P.colour.tone) : null, this.gainTables(wb, ow, oh));
    if (opts.preview) {
      const sm = await this.small(ctx), rs = new Resampler(sm.w, sm.h, ow, oh, n, out.row), line = new Float32Array(sm.w * n);
      for (let y = 0; y < sm.h; y++) {
        for (let i = 0; i < sm.w * n; i++) { const v = sm.data[y * sm.w * n + i] * mul[i % n]; line[i] = v < 1 ? (v > 0 ? v : 0) : 1; }
        rs.push(line);
      }
    } else await this.stream({ ow, oh, mul }, ctx, out.row);
    return { width: out.fw, height: out.fh, data: out.data, wb: { temp: Math.round(wb.temp), tint: Math.round(wb.tint) }, notes: this.notes() };
  }
}

const lut = (t, f, n) => { if (!(f > 0)) return t[0]; if (f >= n) return t[n]; const i = f | 0, a = f - i; return t[i] + (t[i + 1] - t[i]) * a; };
const q8 = (v, x, y, c) => { if (!(v > 0)) return 0; if (v >= 1) return 255; const r = Math.floor(v * 255 + noise(x, y, c)); return r > 255 ? 255 : r; };
// The last step of every output pixel: camera planes -> linear sRGB, the ProfileGainTableMap gain (gt), out-of-gamut
// colours towards grey of the same brightness, tone curve on the largest and smallest channel (the hue stays), sRGB
// transfer, dithering to 8 bits, and the orientation. row(ty, line) takes rows 0 .. oh - 1 of ow pixels (n planes each).
function writer(ow, oh, o, n, Mo, gain, curve, gt = null) {
  const fw = o >= 5 ? oh : ow, fh = o >= 5 ? ow : oh, data = new Uint8ClampedArray(fw * fh * 4);
  const top = Math.max(1, gain), TN = 4096, tl = table(toneCurve(top, curve), top, TN), en = table(srgbEncode, 1, TN), kT = TN / top;
  const m = Mo.map(r => Float64Array.from(r));
  const row = (ty, line) => {
    let idx, step;
    switch (o) {
      case 2: idx = (ty * fw + ow - 1) * 4; step = -4; break;
      case 3: idx = ((oh - 1 - ty) * fw + ow - 1) * 4; step = -4; break;
      case 4: idx = (oh - 1 - ty) * fw * 4; step = 4; break;
      case 5: idx = ty * 4; step = fw * 4; break;
      case 6: idx = (oh - 1 - ty) * 4; step = fw * 4; break;
      case 7: idx = ((ow - 1) * fw + oh - 1 - ty) * 4; step = -fw * 4; break;
      case 8: idx = ((ow - 1) * fw + ty) * 4; step = -fw * 4; break;
      default: idx = ty * fw * 4; step = 4;
    }
    if (gt) gt.row(ty);
    for (let x = 0; x < ow; x++, idx += step) {
      let r, g, b;
      if (n === 3) {
        const a = line[x * 3], bb = line[x * 3 + 1], c = line[x * 3 + 2]; r = m[0][0] * a + m[0][1] * bb + m[0][2] * c; g = m[1][0] * a + m[1][1] * bb + m[1][2] * c; b = m[2][0] * a + m[2][1] * bb + m[2][2] * c;
        if (gt) { const k = gt.gain(x, a, bb, c); r *= k; g *= k; b *= k; }
      }
      else { r = g = b = 0; for (let p = 0; p < n; p++) { const v = line[x * n + p]; r += m[0][p] * v; g += m[1][p] * v; b += m[2][p] * v; } }
      let mn = Math.min(r, g, b);
      if (mn < 0) {
        const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (Y <= 0) r = g = b = 0; else { const f = Y / (Y - mn); r = Y + (r - Y) * f; g = Y + (g - Y) * f; b = Y + (b - Y) * f; }
        mn = Math.min(r, g, b);
      }
      const mx = Math.max(r, g, b), tmx = lut(tl, mx * kT, TN), tmn = lut(tl, mn * kT, TN);
      if (mx - mn > 1e-9) { const f = (tmx - tmn) / (mx - mn); r = tmn + (r - mn) * f; g = tmn + (g - mn) * f; b = tmn + (b - mn) * f; } else r = g = b = tmx;
      data[idx] = q8(lut(en, r * TN, TN), x, ty, 0); data[idx + 1] = q8(lut(en, g * TN, TN), x, ty, 1); data[idx + 2] = q8(lut(en, b * TN, TN), x, ty, 2); data[idx + 3] = 255;
    }
  };
  return { fw, fh, data, row };
}

// Resampling rows of ch floats per pixel from sw x sh to tw x th: area averaging when smaller, linear interpolation when
// bigger (DefaultScale above 1). Rows are pushed in order; emit(ty, row) gets each finished row.
export class Resampler {
  constructor(sw, sh, tw, th, ch, emit) {
    Object.assign(this, { sw, sh, tw, th, ch, emit, sy: 0 });
    this.same = sw === tw && sh === th;
    if (this.same) return;
    this.h = taps(sw, tw); const v = taps(sh, th);
    this.vin = Array.from({ length: sh }, () => []); this.last = new Int32Array(th).fill(-1);
    v.forEach((list, ty) => { for (const [s, w] of list) { this.vin[s].push(ty, w); this.last[ty] = Math.max(this.last[ty], s); } });
    this.acc = new Map(); this.hrow = new Float32Array(tw * ch);
  }
  push(row) {
    const sy = this.sy++;
    if (this.same) { this.emit(sy, row); return; }
    const { tw, ch, h, hrow } = this;
    for (let tx = 0; tx < tw; tx++) {
      const o = tx * ch; for (let c = 0; c < ch; c++) hrow[o + c] = 0;
      for (const [s, w] of h[tx]) for (let c = 0; c < ch; c++) hrow[o + c] += row[s * ch + c] * w;
    }
    const list = this.vin[sy] || [];
    for (let j = 0; j < list.length; j += 2) {
      const ty = list[j], w = list[j + 1];
      let a = this.acc.get(ty); if (!a) { a = new Float32Array(tw * ch); this.acc.set(ty, a); }
      for (let i = 0; i < a.length; i++) a[i] += hrow[i] * w;
      if (this.last[ty] === sy) { this.emit(ty, a); this.acc.delete(ty); }
    }
  }
}
// for each of n output pixels: [[source index, weight], ...] (weights add up to 1)
function taps(m, n) {
  const out = [];
  if (n <= m) {
    const s = m / n;
    for (let o = 0; o < n; o++) { const a = o * s, b = a + s, list = []; for (let i = Math.floor(a); i < Math.min(m, Math.ceil(b)); i++) { const w = Math.min(b, i + 1) - Math.max(a, i); if (w > 1e-9) list.push([i, w / s]); } out.push(list); }
  } else {
    for (let o = 0; o < n; o++) { const c = (o + 0.5) * m / n - 0.5, i = Math.floor(c), f = c - i, i0 = Math.max(0, Math.min(m - 1, i)), i1 = Math.max(0, Math.min(m - 1, i + 1)); out.push(i0 === i1 ? [[i0, 1]] : [[i0, 1 - f], [i1, f]]); }
  }
  return out;
}
