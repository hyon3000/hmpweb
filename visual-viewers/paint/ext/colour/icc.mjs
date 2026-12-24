// ICC colour profiles in plain JavaScript (no WebAssembly): read what Paint needs from a profile, recognise sRGB, build
// small sRGB / gray / RGB profiles to embed in saved files, and convert pixels of matrix/TRC RGB and gray profiles to
// sRGB (the fallback when Little CMS can't load; cms.mjs uses Little CMS first). ICC.1:2001-04 (v2) and ICC.1:2010 (v4).

export const D50 = [0.9642, 1, 0.8249];
const BRADFORD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
export const SRGB = { white: [0.3127, 0.3290], r: [0.64, 0.33], g: [0.30, 0.60], b: [0.15, 0.06] };
export const ADOBE_RGB = { white: [0.3127, 0.3290], r: [0.64, 0.33], g: [0.21, 0.71], b: [0.15, 0.06] };
export const ADOBE_GAMMA = 563 / 256; // 2.19921875

/* ---------- small maths ---------- */
const mul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
const mulv = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
export function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [[A / det, (c * h - b * i) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, (c * d - a * f) / det], [C / det, (b * g - a * h) / det, (a * e - b * d) / det]];
}
const xyToXYZ = ([x, y]) => [x / y, 1, (1 - x - y) / y];
// Bradford adaptation from white XYZ ws to wd
export function bradford(ws, wd) {
  const s = mulv(BRADFORD, ws), d = mulv(BRADFORD, wd);
  return mul(mul(inv3(BRADFORD), [[d[0] / s[0], 0, 0], [0, d[1] / s[1], 0], [0, 0, d[2] / s[2]]]), BRADFORD);
}
// Linear RGB -> XYZ (D50, Bradford-adapted as ICC profiles store it) for primaries { white, r, g, b } (xy)
export function colorants({ white, r, g, b }) {
  const W = xyToXYZ(white), P = [r, g, b].map(xyToXYZ), Pm = [0, 1, 2].map(i => P.map(p => p[i]));
  const S = mulv(inv3(Pm), W), M = Pm.map(row => row.map((v, j) => v * S[j]));
  return mul(bradford(W, D50), M);
}
export const srgbDecode = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
export const srgbEncode = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
// The luminance weights of sRGB in linear light (the Y row of its D50 matrix, as GIMP / babl and ICC conversions use)
export const SRGB_Y = colorants(SRGB)[1];

/* ---------- reading ---------- */
const sig = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
const s15 = (dv, o) => dv.getInt32(o) / 65536;

// bytes -> { size, version, cls, space, pcs, intent, desc, copyright, white, colorants, trc, matrixShaper, lut, tags } or null
export function parseIcc(bytes) {
  try {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length < 132) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (sig(dv, 36) !== 'acsp') return null;
    const n = dv.getUint32(128), tags = new Map();
    if (n > 1000 || 132 + n * 12 > u8.length) return null;
    for (let i = 0; i < n; i++) { const o = 132 + i * 12, off = dv.getUint32(o + 4), len = dv.getUint32(o + 8); if (off + len <= u8.length && len >= 8) tags.set(sig(dv, o), { off, len }); }
    const tag = s => tags.get(s);
    const p = {
      size: dv.getUint32(0), version: dv.getUint8(8) + (dv.getUint8(9) >> 4) / 10, cls: sig(dv, 12), space: sig(dv, 16).trim(), pcs: sig(dv, 20).trim(), intent: dv.getUint32(64),
      tags: [...tags.keys()], desc: text(dv, tag('desc')), copyright: text(dv, tag('cprt')), white: xyz(dv, tag('wtpt')), colorants: null, trc: null, lut: ['A2B0', 'A2B1', 'B2A0'].some(s => tags.has(s)),
    };
    if (p.space === 'RGB') {
      const c = ['rXYZ', 'gXYZ', 'bXYZ'].map(s => xyz(dv, tag(s))), t = ['rTRC', 'gTRC', 'bTRC'].map(s => curve(dv, tag(s)));
      if (c.every(Boolean)) p.colorants = [0, 1, 2].map(i => c.map(v => v[i]));
      if (t.every(Boolean)) p.trc = t;
    } else if (p.space === 'GRAY') { const t = curve(dv, tag('kTRC')); if (t) p.trc = [t]; }
    p.matrixShaper = p.pcs === 'XYZ' && !!p.trc && (p.space === 'GRAY' || (p.space === 'RGB' && !!p.colorants));
    return p;
  } catch { return null; }
}
function xyz(dv, t) { if (!t || t.len < 20 || sig(dv, t.off) !== 'XYZ ') return null; return [s15(dv, t.off + 8), s15(dv, t.off + 12), s15(dv, t.off + 16)]; }
function text(dv, t) {
  if (!t) return '';
  const type = sig(dv, t.off);
  if (type === 'desc') { const n = dv.getUint32(t.off + 8); let s = ''; for (let i = 0; i < n - 1 && 12 + i < t.len; i++) s += String.fromCharCode(dv.getUint8(t.off + 12 + i)); return s.trim(); }
  if (type === 'text') { let s = ''; for (let i = 8; i < t.len; i++) { const c = dv.getUint8(t.off + i); if (!c) break; s += String.fromCharCode(c); } return s.trim(); }
  if (type === 'mluc') {
    const count = dv.getUint32(t.off + 8), size = dv.getUint32(t.off + 12);
    let pick = 0;
    for (let i = 0; i < count; i++) { const lang = sig(dv, t.off + 16 + i * size).slice(0, 2); if (lang === 'en') { pick = i; break; } }
    if (!count) return '';
    const r = t.off + 16 + pick * size, len = dv.getUint32(r + 4), off = dv.getUint32(r + 8);
    let s = ''; for (let i = 0; i + 1 < len; i += 2) s += String.fromCharCode(dv.getUint16(t.off + off + i));
    return s.replace(/\0+$/, '').trim();
  }
  return '';
}
// A tone curve: { kind: 'gamma', g } | { kind: 'table', t: Float64Array } | { kind: 'para', type, p } | { kind: 'identity' }
function curve(dv, t) {
  if (!t) return null;
  const type = sig(dv, t.off);
  if (type === 'curv') {
    const n = dv.getUint32(t.off + 8);
    if (n === 0) return { kind: 'identity' };
    if (n === 1) return { kind: 'gamma', g: dv.getUint16(t.off + 12) / 256 };
    if (12 + n * 2 > t.len) return null;
    const tab = new Float64Array(n); for (let i = 0; i < n; i++) tab[i] = dv.getUint16(t.off + 12 + i * 2) / 65535;
    return { kind: 'table', t: tab };
  }
  if (type === 'para') {
    const ty = dv.getUint16(t.off + 8), cnt = [1, 3, 4, 5, 7][ty];
    if (cnt === undefined || 12 + cnt * 4 > t.len) return null;
    const p = []; for (let i = 0; i < cnt; i++) p.push(s15(dv, t.off + 12 + i * 4));
    return { kind: 'para', type: ty, p };
  }
  return null;
}
// Device value 0..1 -> linear 0..1 through a curve
export function evalCurve(c, x) {
  x = x < 0 ? 0 : x > 1 ? 1 : x;
  switch (c.kind) {
    case 'identity': return x;
    case 'gamma': return x ** c.g;
    case 'table': { const t = c.t, f = x * (t.length - 1), i = Math.min(t.length - 2, Math.floor(f)); return t[i] + (t[i + 1] - t[i]) * (f - i); }
    case 'para': {
      const [g, a = 1, b = 0, cc = 0, d = 0, e = 0, f = 0] = c.p;
      switch (c.type) {
        case 0: return x ** g;
        case 1: return x >= -b / a ? Math.max(0, a * x + b) ** g : 0;
        case 2: return x >= -b / a ? Math.max(0, a * x + b) ** g + cc : cc;
        case 3: return x >= d ? Math.max(0, a * x + b) ** g : cc * x;
        case 4: return x >= d ? Math.max(0, a * x + b) ** g + e : cc * x + f;
      }
    }
  }
  return x;
}

// Is this (parsed) profile sRGB? Same colorants (within 0.002) and the sRGB tone curve (within half an 8-bit step).
export function isSrgb(p) {
  if (!p || p.space !== 'RGB' || !p.matrixShaper) return false;
  const ref = colorants(SRGB);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(p.colorants[i][j] - ref[i][j]) > 0.002) return false;
  return p.trc.every(c => sameCurve(c, srgbDecode));
}
// gray profiles whose curve is the sRGB curve: their values are sRGB grays already
export function isSrgbGray(p) { return !!p && p.space === 'GRAY' && !!p.trc && sameCurve(p.trc[0], srgbDecode); }
function sameCurve(c, fn) { for (let i = 0; i <= 64; i++) { const x = i / 64; if (Math.abs(srgbEncode(evalCurve(c, x)) - srgbEncode(fn(x))) > 0.5 / 255) return false; } return true; }
// A short name of a profile for people ("Adobe RGB (1998)", "sRGB IEC61966-2.1"), '' when none
export const profileName = bytes => parseIcc(bytes)?.desc || '';

/* ---------- writing (v2.1 profiles: the most widely read; 'curv' tables) ---------- */
// rgb: { desc, primaries: { white, r, g, b }, gamma? (else the sRGB curve) }; gray: { desc, gray: true, gamma? }
export function buildProfile({ desc, primaries = SRGB, gamma = 0, gray = false, copyright = 'No copyright, use freely' }) {
  const curveFn = gamma ? x => x ** gamma : srgbDecode;
  const cv = gamma ? curv1(gamma) : curvTable(curveFn, 1024);
  const tags = [['desc', descTag(desc)], ['cprt', textTag(copyright)]];
  const whiteXYZ = xyToXYZ(primaries.white);
  tags.push(['wtpt', xyzTag(gray ? D50 : whiteXYZ)]);
  if (gray) tags.push(['kTRC', cv]);
  else {
    const m = colorants(primaries);
    tags.push(['rXYZ', xyzTag([m[0][0], m[1][0], m[2][0]])], ['gXYZ', xyzTag([m[0][1], m[1][1], m[2][1]])], ['bXYZ', xyzTag([m[0][2], m[1][2], m[2][2]])]);
    tags.push(['rTRC', cv], ['gTRC', cv], ['bTRC', cv]); // the same curve: written once, three entries point at it
  }
  // layout: header, tag table, then each distinct tag body on a 4-byte boundary
  const bodies = [], where = new Map();
  let off = 128 + 4 + tags.length * 12;
  for (const [, b] of tags) { if (where.has(b)) continue; where.set(b, off); bodies.push([off, b]); off += (b.length + 3) & ~3; }
  const out = new Uint8Array(off), dv = new DataView(out.buffer);
  dv.setUint32(0, off); dv.setUint32(8, 0x02100000); setSig(dv, 12, 'mntr'); setSig(dv, 16, gray ? 'GRAY' : 'RGB '); setSig(dv, 20, 'XYZ ');
  [2026, 1, 1, 0, 0, 0].forEach((v, i) => dv.setUint16(24 + i * 2, v)); setSig(dv, 36, 'acsp');
  dv.setInt32(68, Math.round(D50[0] * 65536)); dv.setInt32(72, 65536); dv.setInt32(76, Math.round(D50[2] * 65536));
  dv.setUint32(128, tags.length);
  tags.forEach(([s, b], i) => { setSig(dv, 132 + i * 12, s); dv.setUint32(136 + i * 12, where.get(b)); dv.setUint32(140 + i * 12, b.length); });
  for (const [o, b] of bodies) out.set(b, o);
  return out;
}
const setSig = (dv, o, s) => { for (let i = 0; i < 4; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
function descTag(s) { const a = ascii(s), b = new Uint8Array(12 + a.length + 1 + 4 + 4 + 2 + 1 + 67), dv = new DataView(b.buffer); setSig(dv, 0, 'desc'); dv.setUint32(8, a.length + 1); b.set(a, 12); return b; }
function textTag(s) { const a = ascii(s), b = new Uint8Array(8 + a.length + 1), dv = new DataView(b.buffer); setSig(dv, 0, 'text'); b.set(a, 8); return b; }
function xyzTag(v) { const b = new Uint8Array(20), dv = new DataView(b.buffer); setSig(dv, 0, 'XYZ '); v.forEach((x, i) => dv.setInt32(8 + i * 4, Math.round(x * 65536))); return b; }
function curv1(g) { const b = new Uint8Array(14), dv = new DataView(b.buffer); setSig(dv, 0, 'curv'); dv.setUint32(8, 1); dv.setUint16(12, Math.round(g * 256)); return b; }
function curvTable(fn, n) { const b = new Uint8Array(12 + n * 2), dv = new DataView(b.buffer); setSig(dv, 0, 'curv'); dv.setUint32(8, n); for (let i = 0; i < n; i++) dv.setUint16(12 + i * 2, Math.round(Math.min(1, Math.max(0, fn(i / (n - 1)))) * 65535)); return b; }
const ascii = s => Uint8Array.from(String(s), c => { const k = c.charCodeAt(0); return k < 128 ? k : 63; });

let srgbBytes = null, grayBytes = null;
// The sRGB profile Paint embeds in saved files (v2.1, about 3 KB, readable everywhere)
export const srgbProfile = () => srgbBytes ||= buildProfile({ desc: 'sRGB IEC61966-2.1' });
// A gray profile with the sRGB curve (the grays of an sRGB picture)
export const graySrgbProfile = () => grayBytes ||= buildProfile({ desc: 'Gray (sRGB curve)', gray: true });

/* ---------- the plain JavaScript converter (matrix/TRC RGB and gray profiles to sRGB) ---------- */
// For a parsed matrix/TRC profile: convert(src, n, { bits, stride, alpha }) -> Uint16Array RGBA (sRGB, 16-bit)
// src: interleaved samples (Uint8Array / Uint16Array / Float32Array 0..1 for bits 32), stride channels per pixel,
// alpha: index of the alpha channel in a pixel or -1.
export function shaperToSrgb(p) {
  if (!p?.matrixShaper) return null;
  const gray = p.space === 'GRAY';
  const M = gray ? null : mul(inv3(colorants(SRGB)), p.colorants); // device linear -> sRGB linear (both D50-adapted)
  // gray: Y relative to the white -> the same Y in sRGB is the gray R = G = B
  const enc = new Uint16Array(65536); for (let i = 0; i < 65536; i++) enc[i] = Math.round(srgbEncode(i / 65535) * 65535);
  const encode = v => enc[v <= 0 ? 0 : v >= 1 ? 65535 : Math.round(v * 65535)];
  return (src, n, { bits = 8, stride = gray ? 1 : 3, alpha = -1 } = {}) => {
    const out = new Uint16Array(n * 4), max = bits === 16 ? 65535 : 255, float = bits === 32;
    const tabs = float ? null : p.trc.map(c => { const t = new Float32Array(max + 1); for (let i = 0; i <= max; i++) t[i] = evalCurve(c, i / max); return t; });
    const lin = (ch, v) => float ? evalCurve(p.trc[ch], v) : tabs[ch][v];
    for (let i = 0, s = 0, o = 0; i < n; i++, s += stride, o += 4) {
      if (gray) { const g = encode(lin(0, src[s])); out[o] = out[o + 1] = out[o + 2] = g; }
      else {
        const r = lin(0, src[s]), g = lin(1, src[s + 1]), b = lin(2, src[s + 2]);
        out[o] = encode(M[0][0] * r + M[0][1] * g + M[0][2] * b);
        out[o + 1] = encode(M[1][0] * r + M[1][1] * g + M[1][2] * b);
        out[o + 2] = encode(M[2][0] * r + M[2][1] * g + M[2][2] * b);
      }
      out[o + 3] = alpha < 0 ? 65535 : float ? Math.round(Math.min(1, Math.max(0, src[s + alpha])) * 65535) : Math.round(src[s + alpha] * 65535 / max);
    }
    return out;
  };
}
