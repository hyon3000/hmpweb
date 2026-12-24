// HMP: finds the image paints of a PDF page and rewrites them (MIT, HMP-written from ISO 32000-1: content streams, graphics state, form XObjects, inline images).
//
// A "paint" is one image shown on a page: `/Name Do` of an Image XObject, or an inline image (BI ... EI). Paints are numbered in painting order, k = 0, 1, 2 ...,
// walking the page content and entering Form XObjects at their `Do` (depth first). Image masks count too. The picture scanner (pic-scan/pdf.mjs) numbers the
// paints of PDF.js' operator list the same way, so the id "<page>:<k>:<w>x<h>" names the same paint in both.
//
//   walkPage(env, pageBytes, pageRes, targets) -> { splices, xoAdds, found }
//     Walks the page, finds the paints named in `targets` (Map k -> {w, h, remove}) and returns what to change:
//     the byte ranges of the page stream to replace (the paint itself, or the name of a Form XObject that now has a private copy),
//     the XObject names to add to the page's resources, and for every wanted paint where it can be painted again (found).
//   applySplices(bytes, splices) -> bytes
import { Lexer, parseValue, Ref, Name, Op, Str, serValue } from './pdf-objs.mjs?v=d7a6faf0';

export const friendlyErr = (code, msg) => Object.assign(new Error(msg), { code, friendly: true });
const WS = c => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
const latin1 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return s; };

// ---------------------------------------------------------------- matrices ([a b c d e f], PDF row-vector convention: point' = point x M)
export const IDENT = [1, 0, 0, 1, 0, 0];
/** mul(m, n): apply m first, then n (the PDF `cm` rule is  newCTM = mul(cm, ctm)). */
export const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
export function inv(m) {
  const det = m[0] * m[3] - m[1] * m[2]; if (!det || !Number.isFinite(det)) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(m[4] * a + m[5] * c), -(m[4] * b + m[5] * d)];
}
export const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];

/** User space (page default, /Rotate, box origin) -> pt from the top-left of the page as SHOWN, with /UserUnit (the inverse of pdf-pictures.mjs pictureMatrix). g = pageGeometry(). */
export function userToShown(g, x, y) {
  const [x0, y0, x1, y1] = g.box, uu = g.userUnit; let u, v;
  if (g.rotate === 0) { u = x - x0; v = y1 - y; } else if (g.rotate === 90) { u = y - y0; v = x - x0; } else if (g.rotate === 180) { u = x1 - x; v = y - y0; } else { u = y1 - y; v = x1 - x; }
  return [u * uu, v * uu];
}
/** A move of (du, dv) pt as shown -> the same move in page user space. */
export function shownDeltaToUser(g, du, dv) {
  const uu = g.userUnit; du /= uu; dv /= uu;
  return g.rotate === 0 ? [du, -dv] : g.rotate === 90 ? [dv, du] : g.rotate === 180 ? [-du, dv] : [-dv, -du];
}
/** The box of an image (unit square under ctm) as shown: {x, y, w, h, upright, rotation}. upright = not turned, not mirrored, not skewed. */
export function imageShown(g, ctm) {
  const p0 = userToShown(g, ...apply(ctm, 0, 0)), p1 = userToShown(g, ...apply(ctm, 1, 0)), p2 = userToShown(g, ...apply(ctm, 0, 1)), p3 = userToShown(g, ...apply(ctm, 1, 1));
  const xs = [p0[0], p1[0], p2[0], p3[0]], ys = [p0[1], p1[1], p2[1], p3[1]], x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  const ex = [p1[0] - p0[0], p1[1] - p0[1]], ey = [p2[0] - p0[0], p2[1] - p0[1]], tol = 0.01 * Math.max(w, h, 1e-6);
  const upright = ex[0] > 0 && ey[1] < 0 && Math.abs(ex[1]) < tol && Math.abs(ey[0]) < tol;
  const rotation = ((Math.atan2(ex[1], ex[0]) * 180 / Math.PI) % 360 + 360) % 360;
  return { x, y, w, h, upright, rotation, mirrored: ex[0] * ey[1] - ex[1] * ey[0] > 0 };
}

// ---------------------------------------------------------------- tokenising a content stream
/** Yields { o, a, s, e }: operator, operands, start of the first operand (or of the operator), end of the operator.
 *  Inline images: o 'BI' with a = [dict], plus ds (data start) and de (end of EI). */
export function* contentOps(b) {
  const lx = new Lexer(b, 0); let a = [], s = -1, pe = -1;
  for (;;) {
    lx.skipWs(); const at = lx.p; let t;
    try { t = lx.next(); } catch { return; }
    if (t === undefined) return;
    if (t instanceof Op) {
      const o = t.o;
      if (o === '[' || o === '<<') { let v; try { v = parseValue(lx, false, t); } catch { return; } if (s < 0) s = at; a.push(v); pe = lx.p; continue; }
      if (o === 'true' || o === 'false' || o === 'null') { if (s < 0) s = at; a.push(o === 'true' ? true : o === 'false' ? false : null); pe = lx.p; continue; }
      if (o === 'BI') {
        const dict = Object.create(null);
        for (;;) {
          const k = lx.next(); if (k === undefined) return; if (k instanceof Op && k.o === 'ID') break;
          if (!(k instanceof Name)) continue; let v; try { v = parseValue(lx, false); } catch { return; } dict[k.n] = v;
        }
        let ds = lx.p; if (b[ds] === 13 && b[ds + 1] === 10) ds += 2; else if (WS(b[ds])) ds++;
        const de = inlineEnd(b, ds, dict), eiEnd = de + 2 <= b.length ? de + 2 : b.length;
        lx.p = eiEnd; yield { o: 'BI', a: [dict], s: s < 0 ? at : s, e: eiEnd, ds, de };
        a = []; s = -1; pe = -1; continue;
      }
      yield { o, a, s: s < 0 ? at : s, e: lx.p, pe }; a = []; s = -1; pe = -1; continue;
    }
    if (s < 0) s = at; a.push(t); pe = lx.p;
  }
}
const ABBR = { W: 'Width', H: 'Height', IM: 'ImageMask', BPC: 'BitsPerComponent', CS: 'ColorSpace', F: 'Filter', D: 'Decode', DP: 'DecodeParms', I: 'Interpolate' };
export const inlineKey = (d, k) => { for (const x in ABBR) if (ABBR[x] === k) return d[x] ?? d[k]; return d[k]; };
const CSN = { G: 1, RGB: 3, CMYK: 4, DeviceGray: 1, DeviceRGB: 3, DeviceCMYK: 4, I: 1, Indexed: 1 };
/** Index of the `E` of the EI that ends an inline image whose data starts at ds. */
function inlineEnd(b, ds, dict) {
  const w = +inlineKey(dict, 'Width'), h = +inlineKey(dict, 'Height'), filter = inlineKey(dict, 'Filter');
  if (!filter && w > 0 && h > 0) { // raw samples: the length is known
    const im = inlineKey(dict, 'ImageMask') === true; let cs = inlineKey(dict, 'ColorSpace'); if (Array.isArray(cs)) cs = cs[0]; const n = im ? 1 : CSN[cs?.n];
    const bpc = im ? 1 : +inlineKey(dict, 'BitsPerComponent') || 8;
    if (n) { let p = ds + Math.ceil(w * n * bpc / 8) * h; while (p < b.length && WS(b[p])) p++; if (b[p] === 69 && b[p + 1] === 73) return p; }
  }
  for (let i = ds; i + 1 < b.length; i++) {
    if (b[i] !== 69 || b[i + 1] !== 73) continue;
    if (i > ds && !WS(b[i - 1])) continue; if (i + 2 < b.length && !WS(b[i + 2])) continue;
    let ok = true; for (let j = i + 2, n = 0; j < b.length && n < 6; j++, n++) { const c = b[j]; if (!(WS(c) || (c >= 32 && c < 127))) { ok = false; break; } }
    if (ok) return i;
  }
  return b.length;
}

export const applySplices = (bytes, splices) => {
  const list = splices.map((x, i) => ({ ...x, i })).sort((x, y) => x.s - y.s || (x.e - x.s) - (y.e - y.s) || x.i - y.i);
  const parts = []; let p = 0;
  for (const x of list) { if (x.s < p) throw friendlyErr('overlap', 'This picture could not be edited in this PDF.'); parts.push(bytes.subarray(p, x.s)); if (x.text) parts.push(typeof x.text === 'string' ? Uint8Array.from(x.text, c => c.charCodeAt(0) & 255) : x.text); p = x.e; }
  parts.push(bytes.subarray(p));
  const out = new Uint8Array(parts.reduce((n, u) => n + u.length, 0)); let o = 0; for (const u of parts) { out.set(u, o); o += u.length; }
  return out;
};

// ---------------------------------------------------------------- the walk
/** env = {
 *    pdf,                              PdfFile
 *    streamBytes(ref) -> Promise<Uint8Array>   decoded (and decrypted) bytes of a stream object, with {dict, num, gen}
 *    alloc() -> number                 new object number
 *    putForm(num, dictText, bytes)     writes a Form XObject copy
 *    max: number                       highest k wanted (the walk stops once every target has been found)
 *  }  targets: Map k -> { w, h } */
export async function walkPage(env, bytes, res, targets) {
  const st = { k: 0, left: targets.size, found: new Map(), depth: 0, taken: new Set(), seq: 0 };
  const top = await walkStream(env, st, bytes, res, IDENT, null, targets);
  return { splices: top.splices, xoAdds: top.xoAdds, found: st.found };
}
const newName = (st, xo, pfx) => { let n; do { n = 'Hmp' + pfx + (++st.seq); } while (n in xo || st.taken.has(n)); st.taken.add(n); return n; };

async function walkStream(env, st, bytes, res, ctm0, host, targets) {
  const { pdf } = env, r = x => pdf.res(x);
  const xo0 = (await r(res?.XObject)) || {}, splices = [], xoAdds = new Map();
  let ctm = ctm0; const stack = [], frames = [{ open: -1, ctmOuter: ctm0, clipped: false, closePos: null }];
  const points = (ev) => { // where this paint (or form) can be painted again without inheriting a clip: before / after
    let j = frames.findIndex(f => f.clipped);
    if (j < 0) return { clipped: false, before: { pos: ev.s, ctm }, after: { pos: ev.e, ctm } };
    if (j === 0) return { clipped: true, before: { pos: -1, ctm: IDENT }, after: { pos: Infinity, ctm: IDENT } };
    const f = frames[j];
    return { clipped: true, before: { pos: f.open, ctm: f.ctmOuter }, after: { get pos() { return f.closePos ?? Infinity; }, get ctm() { return f.closePos == null ? IDENT : f.ctmOuter; } } };
  };
  for (const ev of contentOps(bytes)) {
    if (st.left <= 0) break;
    switch (ev.o) {
      case 'q': frames.push({ open: ev.s, ctmOuter: ctm, clipped: false, closePos: null }); stack.push(ctm); break;
      case 'Q': if (frames.length > 1) { frames.pop().closePos = ev.e; ctm = stack.pop(); } break;
      case 'cm': if (ev.a.length >= 6 && ev.a.slice(-6).every(Number.isFinite)) ctm = mul(ev.a.slice(-6), ctm); break;
      case 'W': case 'W*': frames[frames.length - 1].clipped = true; break;
      case 'BI': {
        const k = st.k++, t = targets.get(k); if (!t) break;
        const w = +inlineKey(ev.a[0], 'Width'), h = +inlineKey(ev.a[0], 'Height');
        if (t.w !== w || t.h !== h) throw changed();
        if (t.remove) splices.push({ s: ev.s, e: ev.e, text: '' });
        st.left--; st.found.set(k, { k, inline: bytes.slice(ev.s, ev.e), ctm, pts: host || points(ev), span: { s: ev.s, e: ev.e }, splices, level: st.depth, clipped: frames.some(f => f.clipped) || (host || points(ev)).clipped });
        break;
      }
      case 'Do': {
        const nm = ev.a[ev.a.length - 1]; if (!(nm instanceof Name)) break;
        const ref = xo0[nm.n], obj = await r(ref); if (!obj?.dict) break;
        const sub = (await r(obj.dict.Subtype))?.n;
        if (sub === 'Image') {
          const k = st.k++, t = targets.get(k); if (!t) break;
          const w = Number(await r(obj.dict.Width)), h = Number(await r(obj.dict.Height));
          if (t.w !== w || t.h !== h) throw changed();
          if (t.remove) splices.push({ s: ev.s, e: ev.e, text: '' });
          st.left--; st.found.set(k, { k, ref, ctm, pts: host || points(ev), span: { s: ev.s, e: ev.e }, splices, level: st.depth, xo: xo0, clipped: frames.some(f => f.clipped) || (host || points(ev)).clipped });
        } else if (sub === 'Form' && st.depth < 6) {
          const m = (await r(obj.dict.Matrix)), mm = Array.isArray(m) && m.length >= 6 ? await Promise.all(m.slice(0, 6).map(r)) : IDENT, fctm = mul(mm.every(Number.isFinite) ? mm : IDENT, ctm);
          const fres = (await r(obj.dict.Resources)) || res, fb = await env.streamBytes(ref, obj);
          // the Do of this form is the place where its pictures can be painted again from the page
          const myHost = host || points(ev), before = st.found.size; st.depth++;
          let sub2; try { sub2 = await walkStream(env, st, fb, fres, fctm, myHost, targets); } finally { st.depth--; }
          if (sub2.splices.length || sub2.xoAdds.size) { // a private copy of the form, used by this one Do
            const own = await r(obj.dict.Resources), nr = { ...(own || res || {}) }, nxo = { ...((await r(nr.XObject)) || {}) }; for (const [n, rf] of sub2.xoAdds) nxo[n] = rf; nr.XObject = nxo;
            const num = env.alloc(), nn = newName(st, xo0, 'Fm');
            let entries = ''; for (const key in obj.dict) { if (/^(Length|Filter|DecodeParms|DP|F|DL|Resources)$/.test(key)) continue; entries += '/' + key.replace(/[^A-Za-z0-9._+-]/g, c => '#' + c.charCodeAt(0).toString(16).padStart(2, '0')) + ' ' + serValue(obj.dict[key]) + ' '; }
            entries += '/Resources ' + serValue(nr);
            await env.putForm(num, entries, applySplices(fb, sub2.splices));
            splices.push({ s: ev.s, e: ev.pe, text: '/' + nn }); xoAdds.set(nn, new Ref(num, 0));
          }
          void before;
        }
        break;
      }
      default: break;
    }
  }
  return { splices, xoAdds };
}
const changed = () => friendlyErr('changed', 'This picture is no longer where it was in the PDF. Please open the file again and retry.');
export { latin1, Str };
