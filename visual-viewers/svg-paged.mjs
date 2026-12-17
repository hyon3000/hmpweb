// Paged SVG viewer for files above 2 MB (used by cad-viewer-dev2.js).
// Indexing runs off the main thread (svg-paged-worker.mjs) in one streamed pass over the File.
// Each drawable costs 20 bytes: byte start and end (Uint32), a conservative quantized bbox
// (4 x Uint16) and one grid link (Uint32). Each group costs 20 bytes; the group of a drawable is
// found by search on group start offsets, so drawables store no group field.
// Drawables are linked into a 2^gb x 2^gb grid over the root viewBox by bbox minimum corner.
// Items that cannot be placed (CSS transforms, boxes outside the viewBox, very large boxes,
// unresolved <use>) sit in a short exact list that is checked on every frame.
// A frame reads the visible cells, samples at most MAX_FRAME drawables, reads only their bytes
// from the File, and draws one Blob. Cells too small to see are merged into density marks.
// Frame resources (Blob URL, Image, ImageBitmap) are released right after drawing.

const SVG_NS = 'http://www.w3.org/2000/svg';
const NOT_SVG = 'This SVG file could not be read: it is not a valid SVG drawing.';
const WIN = 4 << 20, MAX_TAG = 64 << 20;
const CB = 16, CH = 1 << CB, CM = CH - 1; // pool chunk = 65536 items
const NONE = 0xffffffff, QMAX = 65534, QWIDE = 65535;
const MAX_FRAME = 4000, MIN_PX = 0.5, MARGIN_PX = 4, MERGE_PX = 3, BLOCK_PX = 16, WIDE_SPAN = 16;
const PRELUDE_MAX = 4 << 20, ID_MAX = 50000, MAX_GB = 9;
const I6 = [1, 0, 0, 1, 0, 0];
const UNK = [-Infinity, -Infinity, Infinity, Infinity];
const ATTR_RE = /([^\s=\/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const RE_EVENT = /\s+on[\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const RE_EXT = /\s+(?:xlink:)?href\s*=\s*(?:"(?![#\s]|data:)[^"]*"|'(?![#\s]|data:)[^']*')/gi;
const RE_SCRIPT = /<script\b[^>]*\/>|<script\b[\s\S]*?<\/script\s*>/gi;
const RE_FO = /<foreignObject\b[^>]*\/>|<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi;

function mm(m, n) {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}
function boxOf(m, b) {
  if (!b) return UNK;
  const [x0, y0, x1, y1] = b;
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  const pts = [x0, y0, x1, y0, x0, y1, x1, y1];
  for (let j = 0; j < 8; j += 2) {
    const x = pts[j], y = pts[j + 1];
    const X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5];
    if (X < mnx) mnx = X; if (X > mxx) mxx = X;
    if (Y < mny) mny = Y; if (Y > mxy) mxy = Y;
  }
  return [mnx, mny, mxx, mxy];
}
function numAttr(v, d) {
  if (v === undefined) return d;
  if (v.indexOf('%') >= 0) return NaN;
  return parseFloat(v);
}
function dimOf(str, fb) {
  const m = /^\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(str || '');
  if (!m) return fb;
  return Number(m[1]) * ({ pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, px: 1 }[m[2]?.toLowerCase()] || 1);
}
function parseVB(str) {
  const a = (str || '').trim().split(/[\s,]+/).map(Number);
  return a.length === 4 && a[2] > 0 && a[3] > 0 && a.every(Number.isFinite) ? a : null;
}
// viewBox -> viewport mapping: P = s * (u - v) + t
function viewMap(W, H, vb, par) {
  if (!vb) return { sx: 1, sy: 1, tx: 0, ty: 0, vx: 0, vy: 0 };
  const [vx, vy, vw, vh] = vb;
  let sx = W / vw, sy = H / vh, tx = 0, ty = 0;
  const p = (par || '').trim().split(/\s+/);
  const al = p[0] || 'xMidYMid';
  if (al !== 'none') {
    const s = p[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    const ax = /xMin/.test(al) ? 0 : /xMax/.test(al) ? 1 : 0.5;
    const ay = /YMin/.test(al) ? 0 : /YMax/.test(al) ? 1 : 0.5;
    sx = sy = s; tx = (W - vw * s) * ax; ty = (H - vh * s) * ay;
  }
  return { sx, sy, tx, ty, vx, vy };
}
function nestedMatrix(at) {
  const x = numAttr(at.x, 0) || 0, y = numAttr(at.y, 0) || 0;
  const vb = parseVB(at.viewBox);
  if (!vb) return [1, 0, 0, 1, x, y];
  const v = viewMap(dimOf(at.width, vb[2]), dimOf(at.height, vb[3]), vb, at.preserveAspectRatio);
  return mm([1, 0, 0, 1, x, y], [v.sx, 0, 0, v.sy, v.tx - v.sx * v.vx, v.ty - v.sy * v.vy]);
}
function attrsOf(S, a, b) {
  const at = Object.create(null), t = S.slice(a, b);
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(t))) at[m[1]] = m[2] !== undefined ? m[2] : m[3];
  return at;
}
function sanitizeMarkup(t) {
  return t.replace(RE_SCRIPT, '').replace(RE_FO, '').replace(RE_EVENT, '').replace(RE_EXT, '');
}
// ---- byte-level scanner (no per-element objects or strings) ---------------------
// B is the current window of the file. Everything below reads attribute values straight from B
// through the reused typed arrays AS/AE (value start/end per recorded attribute) and writes
// results into reused Float64Arrays.
let B = new Uint8Array(0);
let NUM_END = 0, NS = 0, NE = 0, SELF = false, UNSAFE = false;
const A_D = 0, A_POINTS = 1, A_X = 2, A_Y = 3, A_W = 4, A_H = 5, A_CX = 6, A_CY = 7, A_R = 8, A_RX = 9, A_RY = 10;
const A_X1 = 11, A_Y1 = 12, A_X2 = 13, A_Y2 = 14, A_TR = 15, A_STYLE = 16, A_ID = 17, A_HREF = 18, A_XHREF = 19, A_FS = 20, NATTR = 21;
const AS = new Int32Array(NATTR), AE = new Int32Array(NATTR);
const K_SVG = 1, K_G = 2, K_A = 3, K_SWITCH = 4;
const K_PATH = 10, K_RECT = 11, K_CIRCLE = 12, K_ELLIPSE = 13, K_LINE = 14, K_POLYLINE = 15, K_POLYGON = 16, K_IMAGE = 17, K_TEXT = 18, K_USE = 19;
const K_PRE = 30, K_SYMBOL = 31, K_DROP = 40;

function eqi(a, s) {
  for (let k = 0; k < s.length; k++) if ((B[a + k] | 32) !== s.charCodeAt(k)) return false;
  return true;
}
function eq(a, s) {
  for (let k = 0; k < s.length; k++) if (B[a + k] !== s.charCodeAt(k)) return false;
  return true;
}
// element local name (prefix removed, case-insensitive) -> kind code, 0 when not interesting
function keyOf(a, b) {
  for (let j = a; j < b; j++) if (B[j] === 58) { a = j + 1; break; }
  switch (b - a) {
    case 1: { const c = B[a] | 32; return c === 103 ? K_G : c === 97 ? K_A : 0; }
    case 3: return eqi(a, 'svg') ? K_SVG : eqi(a, 'use') ? K_USE : 0;
    case 4:
      if (eqi(a, 'path')) return K_PATH; if (eqi(a, 'rect')) return K_RECT; if (eqi(a, 'line')) return K_LINE; if (eqi(a, 'text')) return K_TEXT;
      return eqi(a, 'defs') || eqi(a, 'font') || eqi(a, 'view') || eqi(a, 'mask') || eqi(a, 'desc') ? K_PRE : 0;
    case 5:
      if (eqi(a, 'image')) return K_IMAGE;
      return eqi(a, 'style') || eqi(a, 'title') ? K_PRE : 0;
    case 6:
      if (eqi(a, 'circle')) return K_CIRCLE; if (eqi(a, 'switch')) return K_SWITCH; if (eqi(a, 'symbol')) return K_SYMBOL; if (eqi(a, 'script')) return K_DROP;
      return eqi(a, 'filter') || eqi(a, 'marker') || eqi(a, 'cursor') ? K_PRE : 0;
    case 7:
      if (eqi(a, 'ellipse')) return K_ELLIPSE; if (eqi(a, 'polygon')) return K_POLYGON;
      return eqi(a, 'pattern') ? K_PRE : 0;
    case 8:
      if (eqi(a, 'polyline')) return K_POLYLINE;
      return eqi(a, 'metadata') ? K_PRE : 0;
    case 9: return eqi(a, 'clippath') || eqi(a, 'font-face') ? K_PRE : 0;
    case 13: return eqi(a, 'foreignobject') ? K_DROP : 0;
    case 14: return eqi(a, 'lineargradient') || eqi(a, 'radialgradient') ? K_PRE : 0;
  }
  return 0;
}
// attribute name -> recorded attribute id, or -1
function nameId(a, b) {
  const c0 = B[a];
  switch (b - a) {
    case 1: return c0 === 100 ? A_D : c0 === 120 ? A_X : c0 === 121 ? A_Y : c0 === 114 ? A_R : -1;
    case 2: {
      const c1 = B[a + 1];
      if (c0 === 105) return c1 === 100 ? A_ID : -1;
      if (c0 === 99) return c1 === 120 ? A_CX : c1 === 121 ? A_CY : -1;
      if (c0 === 114) return c1 === 120 ? A_RX : c1 === 121 ? A_RY : -1;
      if (c1 === 49 || c1 === 50) return c0 === 120 ? (c1 === 49 ? A_X1 : A_X2) : c0 === 121 ? (c1 === 49 ? A_Y1 : A_Y2) : -1;
      return -1;
    }
    case 4: return eq(a, 'href') ? A_HREF : -1;
    case 5: return eq(a, 'width') ? A_W : eq(a, 'style') ? A_STYLE : -1;
    case 6: return eq(a, 'height') ? A_H : eq(a, 'points') ? A_POINTS : -1;
    case 9: return eq(a, 'transform') ? A_TR : eq(a, 'font-size') ? A_FS : -1;
    case 10: return eq(a, 'xlink:href') ? A_XHREF : -1;
  }
  return -1;
}
// Scans the start tag at B[lt] ('<' + name + attributes). Records the needed attributes in AS/AE, sets NS/NE (name),
// SELF and UNSAFE (event handler or external reference), and returns the index of the closing '>' or -1 if the window ends first.
function scanTag(lt) {
  const L = B.length;
  let p = lt + 1, c;
  while (p < L) { c = B[p]; if (c === 32 || c === 9 || c === 10 || c === 13 || c === 47 || c === 62) break; p++; }
  NS = lt + 1; NE = p; UNSAFE = false; AS.fill(-1);
  for (;;) {
    while (p < L && B[p] <= 32) p++;
    if (p >= L) return -1;
    c = B[p];
    if (c === 62) { SELF = B[p - 1] === 47; return p; }
    if (c === 47) { p++; continue; }
    const a = p;
    while (p < L) { c = B[p]; if (c === 61 || c <= 32 || c === 62 || c === 47) break; p++; }
    const ne = p;
    while (p < L && B[p] <= 32) p++;
    if (p >= L) return -1;
    if (B[p] !== 61) continue;
    p++;
    while (p < L && B[p] <= 32) p++;
    if (p >= L) return -1;
    const q = B[p];
    let vs, ve;
    if (q === 34 || q === 39) { vs = p + 1; ve = B.indexOf(q, vs); if (ve < 0) return -1; p = ve + 1; }
    else { vs = p; while (p < L && (c = B[p]) > 32 && c !== 62) p++; ve = p; if (p >= L) return -1; }
    const id = nameId(a, ne);
    if (id >= 0) { AS[id] = vs; AE[id] = ve; }
    if (ne - a >= 2) {
      if ((B[a] | 32) === 111 && (B[a + 1] | 32) === 110) UNSAFE = true;
      else if (ne - a >= 4 && eqi(ne - 4, 'href') && (ne - a === 4 || B[ne - 5] === 58)) {
        let s = vs;
        while (s < ve && B[s] <= 32) s++;
        if (!(B[s] === 35 && s < ve) && !(ve - s >= 5 && eqi(s, 'data:'))) UNSAFE = true;
      }
    }
  }
}
// index of the '>' of a '<!...' declaration (quote-aware), or -1
function declEnd(lt) {
  let q = 0;
  for (let j = lt + 1; j < B.length; j++) {
    const c = B[j];
    if (q) { if (c === q) q = 0; }
    else if (c === 34 || c === 39) q = c;
    else if (c === 62) return j;
  }
  return -1;
}
// index of the last byte of the terminator s found at or after from, or -1
function findSeq(from, s) {
  const c0 = s.charCodeAt(0), n = s.length;
  let j = B.indexOf(c0, from);
  while (j >= 0) {
    let k = 1;
    while (k < n && B[j + k] === s.charCodeAt(k)) k++;
    if (k === n) return j + n - 1;
    j = B.indexOf(c0, j + 1);
  }
  return -1;
}
const TD = new TextDecoder('windows-1252'); // one character per byte
const strOf = (a, b) => TD.decode(B.subarray(a, b));

// Number at B[p] bounded by e, without allocating. Sets NUM_END; NaN if none.
function numAtB(p, e) {
  let i = p, c = i < e ? B[i] : 0, neg = false, v = 0, digits = 0;
  if (c === 43 || c === 45) { neg = c === 45; i++; }
  while (i < e) { c = B[i]; if (c < 48 || c > 57) break; v = v * 10 + (c - 48); i++; digits++; }
  if (i < e && B[i] === 46) {
    i++; let f = 0.1;
    while (i < e) { c = B[i]; if (c < 48 || c > 57) break; v += (c - 48) * f; f *= 0.1; i++; digits++; }
  }
  if (!digits) { NUM_END = p; return NaN; }
  if (i < e && (B[i] | 32) === 101) {
    let j = i + 1, eneg = false, x = 0, ed = 0;
    c = j < e ? B[j] : 0; if (c === 43 || c === 45) { eneg = c === 45; j++; }
    while (j < e) { c = B[j]; if (c < 48 || c > 57) break; x = x * 10 + (c - 48); j++; ed++; }
    if (ed) { v *= Math.pow(10, eneg ? -x : x); i = j; }
  }
  NUM_END = i;
  return neg ? -v : v;
}
// numeric attribute id (as parseFloat would read it), d when absent, NaN for percentages
function nu(id, d) {
  let p = AS[id];
  if (p < 0) return d;
  const e = AE[id];
  for (let j = p; j < e; j++) if (B[j] === 37) return NaN;
  while (p < e && B[p] <= 32) p++;
  return numAtB(p, e);
}

// ---- transforms ----------------------------------------------------------------
const TM = new Float64Array(6), ARGS = new Float64Array(8), FM = new Float64Array(6);
function cmul(o, a, b, c, d, e, f) { // o = o * [a b c d e f]
  const o0 = o[0], o1 = o[1], o2 = o[2], o3 = o[3], o4 = o[4], o5 = o[5];
  o[0] = o0 * a + o2 * b; o[1] = o1 * a + o3 * b; o[2] = o0 * c + o2 * d; o[3] = o1 * c + o3 * d;
  o[4] = o0 * e + o2 * f + o4; o[5] = o1 * e + o3 * f + o5;
}
function setI(o) { o[0] = 1; o[1] = 0; o[2] = 0; o[3] = 1; o[4] = 0; o[5] = 0; }
// TM = transform attribute value B[p..e) (identity when absent or unreadable); returns true when it is not the identity
function parseTB(id) {
  setI(TM);
  let p = AS[id];
  if (p < 0) return false;
  const e = AE[id];
  let any = false;
  while (p < e) {
    let c = B[p];
    if (!((c | 32) >= 97 && (c | 32) <= 122)) { p++; continue; }
    const a = p;
    while (p < e && (((c = B[p]) | 32) >= 97 && (c | 32) <= 122)) p++;
    const nl = p - a;
    while (p < e && B[p] <= 32) p++;
    if (p >= e || B[p] !== 40) continue;
    p++;
    let n = 0, bad = false;
    for (;;) {
      while (p < e && (B[p] <= 32 || B[p] === 44)) p++;
      if (p >= e) { bad = true; break; }
      if (B[p] === 41) { p++; break; }
      const v = numAtB(p, e);
      if (v !== v) { bad = true; while (p < e && B[p] !== 41) p++; p++; break; }
      p = NUM_END;
      if (n < 8) ARGS[n++] = v;
      if (p < e && B[p] > 32 && B[p] !== 44 && B[p] !== 41) { bad = true; while (p < e && B[p] !== 41) p++; p++; break; }
    }
    if (bad || !n) continue;
    const A = ARGS;
    if (nl === 6 && eqi(a, 'matrix')) { if (n === 6) { cmul(TM, A[0], A[1], A[2], A[3], A[4], A[5]); any = true; } }
    else if (nl === 9 && eqi(a, 'translate')) { cmul(TM, 1, 0, 0, 1, A[0], n > 1 ? A[1] : 0); any = true; }
    else if (nl === 5 && eqi(a, 'scale')) { cmul(TM, A[0], 0, 0, n > 1 ? A[1] : A[0], 0, 0); any = true; }
    else if (nl === 6 && eqi(a, 'rotate')) {
      const r = A[0] * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
      if (n > 2) { cmul(TM, 1, 0, 0, 1, A[1], A[2]); cmul(TM, cs, sn, -sn, cs, 0, 0); cmul(TM, 1, 0, 0, 1, -A[1], -A[2]); }
      else cmul(TM, cs, sn, -sn, cs, 0, 0);
      any = true;
    }
    else if (nl === 5 && eqi(a, 'skewx')) { cmul(TM, 1, 0, Math.tan(A[0] * Math.PI / 180), 1, 0, 0); any = true; }
    else if (nl === 5 && eqi(a, 'skewy')) { cmul(TM, 1, Math.tan(A[0] * Math.PI / 180), 0, 1, 0, 0); any = true; }
  }
  return any;
}
// style attribute mentions "transform" (CSS transforms are not placed in the grid)
function cssT() {
  const p = AS[A_STYLE];
  if (p < 0) return false;
  for (let j = p, e = AE[A_STYLE] - 8; j <= e; j++) if ((B[j] | 32) === 116 && eqi(j, 'transform')) return true;
  return false;
}

// ---- geometry (local box into LB, false when unknown) ------------------------------
const LB = new Float64Array(4);
let ITX = 0, ITY = 0, ITF = 16;
function textLB(bytes) { // conservative: content length is bounded by the element's byte length
  const w = Math.min(bytes, 2000) * ITF * 0.6;
  LB[0] = ITX - w; LB[1] = ITY - 2 * ITF; LB[2] = ITX + w; LB[3] = ITY + 2 * ITF;
}
let PBAD = false, PP = 0, PE = 0, bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
function padd(x, y) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
function psep() { while (PP < PE) { const c = B[PP]; if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) PP++; else break; } }
function pnum() { psep(); const v = numAtB(PP, PE); if (v !== v) { PBAD = true; return 0; } PP = NUM_END; return v; }
function pflag() { psep(); const c = B[PP]; if (PP >= PE || (c !== 48 && c !== 49)) { PBAD = true; return; } PP++; }
function pathBoxB(a, b) {
  PP = a; PE = b; PBAD = false;
  bx0 = Infinity; by0 = Infinity; bx1 = -Infinity; by1 = -Infinity;
  let any = false, cmd = 0, cx = 0, cy = 0, sx = 0, sy = 0, qx = 0, qy = 0, prev = 0;
  for (;;) {
    psep(); if (PP >= PE) break;
    const ch = B[PP];
    if (((ch | 32) >= 97 && (ch | 32) <= 122)) {
      cmd = ch; PP++;
      if (cmd === 90 || cmd === 122) { cx = sx; cy = sy; prev = 0; padd(cx, cy); any = true; continue; }
    } else if (!cmd) return false;
    const rel = cmd >= 97, up = cmd & ~32, ox = rel ? cx : 0, oy = rel ? cy : 0;
    if (up === 77) { const x = pnum() + ox, y = pnum() + oy; cx = sx = x; cy = sy = y; padd(x, y); cmd = rel ? 108 : 76; prev = 0; }
    else if (up === 76) { const x = pnum() + ox, y = pnum() + oy; cx = x; cy = y; padd(x, y); prev = 0; }
    else if (up === 72) { cx = pnum() + ox; padd(cx, cy); prev = 0; }
    else if (up === 86) { cy = pnum() + oy; padd(cx, cy); prev = 0; }
    else if (up === 67 || up === 83) {
      let ax, ay;
      if (up === 67) { ax = pnum() + ox; ay = pnum() + oy; }
      else { ax = prev === 67 ? 2 * cx - qx : cx; ay = prev === 67 ? 2 * cy - qy : cy; }
      const bxx = pnum() + ox, byy = pnum() + oy, x = pnum() + ox, y = pnum() + oy;
      padd(ax, ay); padd(bxx, byy); padd(x, y); qx = bxx; qy = byy; cx = x; cy = y; prev = 67;
    }
    else if (up === 81 || up === 84) {
      let ax, ay;
      if (up === 81) { ax = pnum() + ox; ay = pnum() + oy; }
      else { ax = prev === 81 ? 2 * cx - qx : cx; ay = prev === 81 ? 2 * cy - qy : cy; }
      const x = pnum() + ox, y = pnum() + oy;
      padd(ax, ay); padd(x, y); qx = ax; qy = ay; cx = x; cy = y; prev = 81;
    }
    else if (up === 65) {
      const rx = Math.abs(pnum()), ry = Math.abs(pnum());
      pnum(); pflag(); pflag();
      const x = pnum() + ox, y = pnum() + oy;
      const R = 4 * Math.max(rx, ry, Math.hypot(x - cx, y - cy)); // conservative arc bound
      padd(cx - R, cy - R); padd(cx + R, cy + R); padd(x - R, y - R); padd(x + R, y + R);
      cx = x; cy = y; prev = 0;
    }
    else return false;
    if (PBAD) return false;
    any = true;
  }
  if (!(any && bx0 <= bx1)) return false;
  LB[0] = bx0; LB[1] = by0; LB[2] = bx1; LB[3] = by1;
  return true;
}
function pointsBoxB(a, b) {
  let q = a, a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity, n = 0;
  const sp = () => { while (q < b && (B[q] <= 32 || B[q] === 44)) q++; };
  for (;;) {
    sp(); if (q >= b) break;
    const x = numAtB(q, b); if (x !== x) break;
    q = NUM_END; sp();
    const y = numAtB(q, b); if (y !== y) break;
    q = NUM_END; n++;
    if (x < a0) a0 = x; if (x > a1) a1 = x; if (y < b0) b0 = y; if (y > b1) b1 = y;
  }
  if (!n) return false;
  LB[0] = a0; LB[1] = b0; LB[2] = a1; LB[3] = b1;
  return true;
}
// local bbox of the item in the current attribute slots; false if unknown. For text, tx/ty/fs are
// kept (the box depends on the element's byte length, known at its end tag).
function geomB(key, bytes) {
  let x, y, w, h, r;
  switch (key) {
    case K_RECT: case K_IMAGE: x = nu(A_X, 0); y = nu(A_Y, 0); w = nu(A_W, 0); h = nu(A_H, 0); LB[0] = x; LB[1] = y; LB[2] = x + w; LB[3] = y + h; break;
    case K_CIRCLE: x = nu(A_CX, 0); y = nu(A_CY, 0); r = nu(A_R, 0); LB[0] = x - r; LB[1] = y - r; LB[2] = x + r; LB[3] = y + r; break;
    case K_ELLIPSE: x = nu(A_CX, 0); y = nu(A_CY, 0); w = nu(A_RX, 0); h = nu(A_RY, 0); LB[0] = x - w; LB[1] = y - h; LB[2] = x + w; LB[3] = y + h; break;
    case K_LINE: {
      const x1 = nu(A_X1, 0), y1 = nu(A_Y1, 0), x2 = nu(A_X2, 0), y2 = nu(A_Y2, 0);
      LB[0] = Math.min(x1, x2); LB[1] = Math.min(y1, y2); LB[2] = Math.max(x1, x2); LB[3] = Math.max(y1, y2); break;
    }
    case K_POLYLINE: case K_POLYGON: if (AS[A_POINTS] < 0 || !pointsBoxB(AS[A_POINTS], AE[A_POINTS])) return false; break;
    case K_PATH: if (AS[A_D] < 0 || !pathBoxB(AS[A_D], AE[A_D])) return false; break;
    case K_TEXT: {
      ITX = nu(A_X, 0); ITY = nu(A_Y, 0); ITF = Math.abs(nu(A_FS, 16)) || 16;
      textLB(bytes); break;
    }
    default: return false;
  }
  return Number.isFinite(LB[0]) && Number.isFinite(LB[1]) && Number.isFinite(LB[2]) && Number.isFinite(LB[3]);
}

// ---- pools: fixed-size chunks (no growing JS arrays) ------------------------
function addEntry(ix, a, b) {
  const e = ix.n++, c = e >>> CB, o = e & CM;
  if (o === 0) { ix.A.push(new Uint32Array(CH)); ix.B.push(new Uint32Array(CH)); ix.N.push(new Uint32Array(CH)); ix.Q.push(new Uint16Array(4 * CH)); ix.FB.push(new Float32Array(4 * CH)); }
  ix.A[c][o] = a; ix.B[c][o] = b;
  return e;
}
function addGroup(ix, s, t, parent) {
  const g = ix.ng++, c = g >>> CB, o = g & CM;
  if (o === 0) { ix.GS.push(new Uint32Array(CH)); ix.GT.push(new Uint32Array(CH)); ix.GCS.push(new Uint32Array(CH)); ix.GCE.push(new Uint32Array(CH)); ix.GP.push(new Int32Array(CH)); }
  ix.GS[c][o] = s; ix.GT[c][o] = t; ix.GCS[c][o] = NONE; ix.GCE[c][o] = NONE; ix.GP[c][o] = parent;
  return g;
}
function setClose(ix, g, a, b) { ix.GCS[g >>> CB][g & CM] = a; ix.GCE[g >>> CB][g & CM] = b; }
function addWide(ix, e, box) {
  const w = ix.nw++, c = w >>> CB, o = w & CM;
  if (o === 0) { ix.WB.push(new Float32Array(4 * CH)); ix.WE.push(new Uint32Array(CH)); }
  const b = ix.WB[c];
  b[4 * o] = box[0]; b[4 * o + 1] = box[1]; b[4 * o + 2] = box[2]; b[4 * o + 3] = box[3];
  ix.WE[c][o] = e;
  return w;
}
const cA = (ix, e) => ix.A[e >>> CB][e & CM];
const cB = (ix, e) => ix.B[e >>> CB][e & CM];
const gS = (ix, g) => ix.GS[g >>> CB][g & CM];
const gT = (ix, g) => ix.GT[g >>> CB][g & CM];
const gCS = (ix, g) => ix.GCS[g >>> CB][g & CM];
const gCE = (ix, g) => ix.GCE[g >>> CB][g & CM];
const gP = (ix, g) => ix.GP[g >>> CB][g & CM];

// ---- index build ------------------------------------------------------------
// bbox of a <use> from its target: a drawable (local box + own transform), a symbol (use width/height),
// or unknown (null, which keeps the use in the exact list)
function useBox(useM, t, w, h) {
  if (t.lb) return boxOf(mm(useM, t.tm), t.lb);
  if (t.sym && w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h)) return boxOf(useM, [0, 0, w, h]);
  return null;
}
function resolveUse(ix, e, useM, t, w, h) {
  if (t.k >= 0) ix.useT.set(e, t.k);
  place(ix, e, useBox(useM, t, w, h));
}
// store the exact bbox (Float32); finishGrid quantizes all of them once the grid extents are known
function place(ix, e, box) {
  const b = ix.FB[e >>> CB], o = 4 * (e & CM), bx = box || UNK;
  b[o] = bx[0]; b[o + 1] = bx[1]; b[o + 2] = bx[2]; b[o + 3] = bx[3];
}
function setupRoot(ix, at) {
  const vb = parseVB(at.viewBox);
  const W = dimOf(at.width, vb ? vb[2] : 300), H = dimOf(at.height, vb ? vb[3] : 150);
  if (!(W > 0 && H > 0 && Number.isFinite(W) && Number.isFinite(H))) throw Error('This SVG file has no usable width or height.');
  ix.W = W; ix.H = H; ix.view = viewMap(W, H, vb, at.preserveAspectRatio); ix.root = true;
  // copied drawables may use prefixes (xlink:, inkscape:...) declared on the original root
  ix.ns = Object.keys(at).filter(k => k.startsWith('xmlns:')).map(k => ` ${k}="${at[k]}"`).join('');
  const [x0, y0, vw, vh] = vb || [0, 0, W, H];
  ix.X0 = x0; ix.Y0 = y0; ix.X1 = x0 + vw; ix.Y1 = y0 + vh;
  if (!(ix.X1 > ix.X0)) ix.X1 = ix.X0 + 1;
  if (!(ix.Y1 > ix.Y0)) ix.Y1 = ix.Y0 + 1;
  ix.qx = QMAX / (ix.X1 - ix.X0); ix.qy = QMAX / (ix.Y1 - ix.Y0);
}
async function addPre(ix, file, a, b) {
  if (ix.pre.length + (b - a) > PRELUDE_MAX) { ix.preDropped++; return; }
  ix.pre += sanitizeMarkup(await file.slice(a, b).text());
}
// the grid covers the bulk of the drawables (0.5% to 99.5% of each side), so outliers and a viewBox that
// does not match the content do not spoil culling; whatever falls outside goes to the exact list
function dataExtents(ix) {
  const n = ix.n, stride = Math.max(1, Math.ceil(n / 65536)), a = [[], [], [], []];
  for (let e = 0; e < n; e += stride) {
    const b = ix.FB[e >>> CB], o = 4 * (e & CM);
    if (!(Number.isFinite(b[o]) && Number.isFinite(b[o + 1]) && Number.isFinite(b[o + 2]) && Number.isFinite(b[o + 3]))) continue;
    a[0].push(b[o]); a[1].push(b[o + 1]); a[2].push(b[o + 2]); a[3].push(b[o + 3]);
  }
  if (!a[0].length) return null;
  const s = a.map((v) => Float64Array.from(v).sort()), L = s[0].length;
  const at = (arr, p) => arr[Math.min(L - 1, Math.floor(p * L))];
  let X0 = at(s[0], 0.005), Y0 = at(s[1], 0.005), X1 = at(s[2], 0.995), Y1 = at(s[3], 0.995);
  if (!(X1 > X0)) X1 = X0 + 1;
  if (!(Y1 > Y0)) Y1 = Y0 + 1;
  return { X0, Y0, X1, Y1 };
}
// resolve pending <use> targets, choose the grid extents, quantize every drawable, then link them into cells
function finishGrid(ix) {
  for (const p of ix.pending) {
    const t = ix.idMap.get(p.id);
    if (t) resolveUse(ix, p.e, p.useM, t, p.w, p.h); else place(ix, p.e, null);
  }
  ix.pending = null;
  const n = ix.n;
  const ext = dataExtents(ix);
  if (ext) Object.assign(ix, ext);
  ix.qx = QMAX / (ix.X1 - ix.X0); ix.qy = QMAX / (ix.Y1 - ix.Y0);
  ix.nw = 0; ix.WB = []; ix.WE = [];
  for (let e = 0; e < n; e++) {
    const c = e >>> CB, o = e & CM, b = ix.FB[c], q = ix.Q[c], k = 4 * o;
    const x0 = b[k], y0 = b[k + 1], x1 = b[k + 2], y1 = b[k + 3];
    if (x0 >= ix.X0 && y0 >= ix.Y0 && x1 <= ix.X1 && y1 <= ix.Y1) {
      q[k] = Math.min(QMAX, Math.floor((x0 - ix.X0) * ix.qx));
      q[k + 1] = Math.min(QMAX, Math.floor((y0 - ix.Y0) * ix.qy));
      q[k + 2] = Math.min(QMAX, Math.ceil((x1 - ix.X0) * ix.qx));
      q[k + 3] = Math.min(QMAX, Math.ceil((y1 - ix.Y0) * ix.qy));
      ix.N[c][o] = NONE;
    } else {
      q[k] = QWIDE;
      ix.N[c][o] = addWide(ix, e, [x0, y0, x1, y1]);
    }
  }
  ix.FB = null;
  let gb = 0;
  while (gb < MAX_GB && 8 * 4 ** gb < n) gb++; // about 8 drawables per cell
  const G = 1 << gb, sh = 16 - gb;
  const heads = new Uint32Array(G * G).fill(NONE), cnt = new Uint32Array(G * G);
  let maxSpan = 0;
  for (let e = 0; e < n; e++) {
    const c = e >>> CB, o = e & CM, q = ix.Q[c], k = 4 * o;
    if (q[k] === QWIDE) continue;
    const cx = q[k] >>> sh, cy = q[k + 1] >>> sh;
    const span = Math.max((q[k + 2] >>> sh) - cx, (q[k + 3] >>> sh) - cy);
    if (span > WIDE_SPAN) { // too large for the cell scan: keep it exact in the list
      const box = [ix.X0 + q[k] / ix.qx, ix.Y0 + q[k + 1] / ix.qy, ix.X0 + q[k + 2] / ix.qx, ix.Y0 + q[k + 3] / ix.qy];
      q[k] = QWIDE; ix.N[c][o] = addWide(ix, e, box);
      continue;
    }
    if (span > maxSpan) maxSpan = span;
    const h = cy * G + cx;
    ix.N[c][o] = heads[h]; heads[h] = e; cnt[h]++;
  }
  // density pyramid for LOD merge: pyr[L - 1] counts drawables per 2^L x 2^L block
  const pyr = [];
  let prev = cnt, P = G;
  for (let L = 1; L <= gb; L++) {
    const S2 = P >> 1, cur = new Uint32Array(S2 * S2);
    for (let y = 0; y < S2; y++) for (let x = 0; x < S2; x++) {
      const i0 = 2 * y * P + 2 * x;
      cur[y * S2 + x] = prev[i0] + prev[i0 + 1] + prev[i0 + P] + prev[i0 + P + 1];
    }
    pyr.push(cur); prev = cur; P = S2;
  }
  Object.assign(ix, { G, gb, sh, maxSpan, heads, cnt, pyr });
}

// ---- scanner stack (typed arrays, reused; grows by doubling) --------------------
const KR = 1, KC = 2, KP = 3, KX = 4, KI = 5, KO = 6, KS = 7;
let CAP = 0, SK, SM, SG, SO, SW, SS, SIB, SIT, SKEY, SH, STAG, SID, STM, SHR;
function growStack(n) {
  const old = CAP; CAP = Math.max(256, n);
  const g = (T, k, a) => { const r = new T(CAP * k); if (a) r.set(a); return r; };
  SK = g(Uint8Array, 1, SK); SM = g(Float64Array, 6, SM); SG = g(Int32Array, 1, SG); SO = g(Int32Array, 1, SO); SW = g(Uint8Array, 1, SW);
  SS = g(Float64Array, 1, SS); SIB = g(Float64Array, 8, SIB); SIT = g(Float64Array, 1, SIT); SKEY = g(Uint8Array, 1, SKEY); SH = g(Uint8Array, 1, SH);
  const ga = (a) => { const r = new Array(CAP).fill(null); if (a) for (let i = 0; i < old; i++) r[i] = a[i]; return r; };
  STAG = ga(STAG); SID = ga(SID); STM = ga(STM); SHR = ga(SHR);
}
function push(sp, kind, g, w, s, own) {
  if (sp >= CAP) growStack(2 * CAP);
  SK[sp] = kind; SG[sp] = g; SW[sp] = w ? 1 : 0; SS[sp] = s; SO[sp] = own;
}
function copyM(dst, src) { const a = 6 * dst, b = 6 * src; for (let k = 0; k < 6; k++) SM[a + k] = SM[b + k]; }

// ---- the item in flight (a drawable's start tag has been read; its end tag may come later) -----
const IM = new Float64Array(6); // parent matrix x own transform (for <use>: x translate(x, y))
let IT_KEY = 0, IT_S = 0, IT_W = false, IT_HAS = false, IT_TAG = null, IT_TAGEND = 0, IT_ID = null, IT_TMA = null, IT_HREF = null, IT_UW = NaN, IT_UH = NaN, IT_DEF = false;
function idStr(ix) { // the id attribute as a string when it is to be registered, else null
  if (AS[A_ID] < 0 || ix.idMap.size >= ID_MAX) return null;
  const s = strOf(AS[A_ID], AE[A_ID]);
  return ix.idMap.has(s) ? null : s;
}
function placeBox(ix, e, M, lb) { // exact bbox of lb under M, stored as Float32
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (let j = 0; j < 4; j++) {
    const x = (j & 1) ? lb[2] : lb[0], y = (j & 2) ? lb[3] : lb[1];
    const X = M[0] * x + M[2] * y + M[4], Y = M[1] * x + M[3] * y + M[5];
    if (X < mnx) mnx = X; if (X > mxx) mxx = X;
    if (Y < mny) mny = Y; if (Y > mxy) mxy = Y;
  }
  const b = ix.FB[e >>> CB], o = 4 * (e & CM);
  b[o] = mnx; b[o + 1] = mny; b[o + 2] = mxx; b[o + 3] = mxy;
}
// ix.patch: [sanitized start tag, its end] when the start tag is unsafe; [null, 0] when only the content is (sanitize the whole item)
let CHILD_UNSAFE = false;
function finishItem(ix, endAbs, childUnsafe) {
  const e = addEntry(ix, IT_S, endAbs);
  if (IT_TAG !== null) ix.patch.set(e, [IT_TAG, IT_TAGEND]);
  else if (childUnsafe) ix.patch.set(e, [null, 0]);
  if (IT_KEY === K_USE) {
    const href = IT_HREF;
    if (IT_W || !(href && href.charCodeAt(0) === 35)) place(ix, e, null);
    else {
      const id = href.slice(1), t = ix.idMap.get(id), useM = Array.from(IM);
      if (t) resolveUse(ix, e, useM, t, IT_UW, IT_UH);
      else ix.pending.push({ e, useM, id, w: IT_UW, h: IT_UH }); // target may come later
    }
    if (IT_ID !== null) ix.idMap.set(IT_ID, { k: e, lb: null, tm: I6, sym: false });
    return;
  }
  if (IT_DEF && IT_KEY === K_TEXT && (!IT_W || IT_ID !== null)) {
    textLB(endAbs - IT_S);
    IT_HAS = Number.isFinite(LB[0]) && Number.isFinite(LB[1]) && Number.isFinite(LB[2]) && Number.isFinite(LB[3]);
  }
  if (!IT_W && IT_HAS) placeBox(ix, e, IM, LB); else place(ix, e, null);
  if (IT_ID !== null) ix.idMap.set(IT_ID, { k: e, lb: IT_HAS ? Array.from(LB) : null, tm: IT_TMA, sym: false });
}
function saveItem(sp) {
  SKEY[sp] = IT_KEY; SS[sp] = IT_S; SW[sp] = IT_W ? 1 : 0; SH[sp] = IT_HAS ? 1 : 0; SIT[sp] = IT_TAGEND;
  STAG[sp] = IT_TAG; SID[sp] = IT_ID; STM[sp] = IT_TMA; SHR[sp] = IT_HREF;
  const o = 8 * sp, m = 6 * sp;
  if (IT_KEY === K_TEXT) { SIB[o] = ITX; SIB[o + 1] = ITY; SIB[o + 2] = ITF; }
  else { SIB[o] = LB[0]; SIB[o + 1] = LB[1]; SIB[o + 2] = LB[2]; SIB[o + 3] = LB[3]; }
  SIB[o + 4] = IT_UW; SIB[o + 5] = IT_UH;
  for (let k = 0; k < 6; k++) SM[m + k] = IM[k];
}
function loadItem(sp) {
  IT_KEY = SKEY[sp]; IT_S = SS[sp]; IT_W = SW[sp] === 1; IT_HAS = SH[sp] === 1; IT_TAGEND = SIT[sp];
  IT_TAG = STAG[sp]; IT_ID = SID[sp]; IT_TMA = STM[sp]; IT_HREF = SHR[sp]; IT_DEF = true;
  STAG[sp] = SID[sp] = STM[sp] = SHR[sp] = null;
  const o = 8 * sp, m = 6 * sp;
  if (IT_KEY === K_TEXT) { ITX = SIB[o]; ITY = SIB[o + 1]; ITF = SIB[o + 2]; }
  else { LB[0] = SIB[o]; LB[1] = SIB[o + 1]; LB[2] = SIB[o + 2]; LB[3] = SIB[o + 3]; }
  IT_UW = SIB[o + 4]; IT_UH = SIB[o + 5];
  for (let k = 0; k < 6; k++) IM[k] = SM[m + k];
}

export async function indexSvgFile(file, hooks = {}) {
  const ix = {
    W: 0, H: 0, ns: '', view: null, X0: 0, X1: 1, Y0: 0, Y1: 1, qx: 1, qy: 1, root: false,
    n: 0, A: [], B: [], N: [], Q: [], FB: [], ng: 0, GS: [], GT: [], GCS: [], GCE: [], GP: [],
    nw: 0, WB: [], WE: [], pre: '', preDropped: 0, skipped: 0,
    idMap: new Map(), pending: [], useT: new Map(), patch: new Map(), gUnsafe: new Set(),
    G: 1, gb: 0, sh: 16, maxSpan: 0, heads: null, cnt: null, pyr: [],
  };
  const alive = hooks.alive || (() => true), progress = hooks.progress || (() => {});
  const size = file.size;
  // The file is read through one reused buffer (BYOB stream: no per-window ArrayBuffer garbage). refill(keep) drops
  // the bytes before keep, moves the rest to the front and reads on; B is a view of the valid bytes.
  let base = 0, len = 0, eof = false, buf = new ArrayBuffer(hooks.win || WIN), rd = null, filePos = 0;
  try { if (!hooks.noStream) rd = file.stream().getReader({ mode: 'byob' }); } catch (e) { rd = null; }
  const refill = async (keep, grow) => {
    if (!alive()) throw Error('Viewer closed.');
    B = new Uint8Array(0);
    const tail = len - keep;
    if (grow) { const nb = new ArrayBuffer(Math.min(MAX_TAG, 2 * buf.byteLength)); new Uint8Array(nb).set(new Uint8Array(buf, keep, tail)); buf = nb; }
    else if (tail > 0 && keep > 0) new Uint8Array(buf).copyWithin(0, keep, len);
    base += keep; len = tail;
    while (len < buf.byteLength && !eof) {
      if (rd) {
        const r = await rd.read(new Uint8Array(buf, len, buf.byteLength - len));
        if (r.value) { buf = r.value.buffer; len += r.value.byteLength; }
        if (r.done) eof = true;
      } else {
        const want = Math.min(buf.byteLength - len, size - filePos);
        if (want <= 0) { eof = true; break; }
        new Uint8Array(buf).set(new Uint8Array(await file.slice(filePos, filePos + want).arrayBuffer()), len);
        filePos += want; len += want;
      }
    }
    B = new Uint8Array(buf, 0, len);
    progress(base / size);
  };
  if (!CAP) growStack(256);
  await refill(0, false);
  let sp = 0, i = 0, itemDepth = 0, defDepth = 0;
  try {
    for (;;) {
      const lt = B.indexOf(60, i);
      if (lt < 0) { if (eof) break; await refill(len, false); i = 0; continue; }
      const c1 = lt + 1 < B.length ? B[lt + 1] : 0;
      let end;
      if (c1 === 33) {
        if (B[lt + 2] === 45 && B[lt + 3] === 45) end = findSeq(lt + 4, '-->');
        else if (eq(lt + 2, '[CDATA[')) end = findSeq(lt, ']]>');
        else end = declEnd(lt);
      }
      else if (c1 === 63) end = findSeq(lt + 2, '?>');
      else end = scanTag(lt);
      if (end < 0) {
        if (eof) break;
        const full = lt === 0 && len >= buf.byteLength;
        if (full && len >= MAX_TAG) throw Error('This SVG file has a tag too large to read.');
        await refill(lt, full);
        i = 0; continue;
      }
      if (c1 === 33 || c1 === 63) { if (itemDepth > 0) CHILD_UNSAFE = true; i = end + 1; continue; } // comments, CDATA, doctype, PIs
      const abs = base + lt, absEnd = base + end + 1;
      i = end + 1;
      if (c1 === 47) { // end tag
        if (sp > 0) {
          sp--;
          const k = SK[sp];
          if (k === KC) setClose(ix, SO[sp], abs, absEnd);
          else if (k === KP) { defDepth--; await addPre(ix, file, SS[sp], absEnd); }
          else if (k === KX) defDepth--;
          else if (k === KI) { itemDepth--; loadItem(sp); finishItem(ix, absEnd, CHILD_UNSAFE); }
        }
        continue;
      }
      const selfClose = SELF, key = keyOf(NS, NE);
      if (sp === 0) { // root element (or stray markup after it)
        if (ix.root) continue;
        if (key !== K_SVG) throw Error(NOT_SVG);
        const txt = strOf(NE, end), at = attrsOf(txt, 0, txt.length);
        if (at.xmlns !== SVG_NS) throw Error(NOT_SVG);
        setupRoot(ix, at);
        if (!selfClose) { push(0, KR, -1, false, abs, -1); setI(FM); for (let k = 0; k < 6; k++) SM[k] = FM[k]; sp = 1; }
        continue;
      }
      const top = sp - 1, tk = SK[top];
      if (tk === KS) { if (!selfClose) { push(sp, KS, -1, false, 0, -1); sp++; } continue; }
      if (key === K_DROP) { if (itemDepth > 0) CHILD_UNSAFE = true; if (!selfClose) { push(sp, KS, -1, false, 0, -1); sp++; } continue; }
      const pg = SG[top], pw = SW[top] === 1;
      if (defDepth > 0) { // inside <defs>-like content: nothing is drawn here, ids are kept for <use>
        const id = idStr(ix);
        if (id !== null) {
          let lb = null;
          if (key >= K_PATH && key <= K_TEXT && geomB(key, absEnd - abs)) lb = Array.from(LB);
          parseTB(A_TR);
          ix.idMap.set(id, { k: -1, lb, tm: Array.from(TM), sym: key === K_SYMBOL });
        }
        if (!selfClose) { push(sp, KX, -1, false, abs, -1); sp++; defDepth++; }
        continue;
      }
      if (key === K_PRE || key === K_SYMBOL) {
        const id = idStr(ix);
        if (id !== null) ix.idMap.set(id, { k: -1, lb: null, tm: I6, sym: key === K_SYMBOL });
        if (selfClose) await addPre(ix, file, abs, absEnd);
        else { push(sp, KP, -1, false, abs, -1); sp++; defDepth++; }
        continue;
      }
      if (itemDepth > 0) { // children of an item (text spans, titles) are part of the item's bytes
        if (UNSAFE) CHILD_UNSAFE = true;
        if (!selfClose) { push(sp, KO, pg, pw, abs, -1); copyM(sp, top); sp++; }
        continue;
      }
      if (key >= K_SVG && key <= K_SWITCH) {
        if (UNSAFE) ix.skipped++; // the group start tag is sanitized when a frame is built
        if (!selfClose) {
          const wf = pw || cssT();
          if (key === K_SVG) {
            const txt = strOf(NE, end), m = mm(Array.from(SM.subarray(6 * top, 6 * top + 6)), nestedMatrix(attrsOf(txt, 0, txt.length)));
            push(sp, KC, 0, wf, abs, 0); for (let k = 0; k < 6; k++) SM[6 * sp + k] = m[k];
          } else {
            parseTB(A_TR);
            push(sp, KC, 0, wf, abs, 0);
            for (let k = 0; k < 6; k++) FM[k] = SM[6 * top + k];
            cmul(FM, TM[0], TM[1], TM[2], TM[3], TM[4], TM[5]);
            for (let k = 0; k < 6; k++) SM[6 * sp + k] = FM[k];
          }
          const own = addGroup(ix, abs, absEnd, pg);
          SG[sp] = own; SO[sp] = own; sp++;
          if (UNSAFE) ix.gUnsafe.add(own);
        }
        continue;
      }
      if (key >= K_PATH && key <= K_USE) {
        IT_KEY = key; IT_S = abs; IT_W = pw || cssT(); IT_TAGEND = absEnd; IT_TAG = null; IT_DEF = false;
        if (UNSAFE) { ix.skipped++; IT_TAG = sanitizeMarkup(strOf(lt, end + 1)); }
        const hasTr = parseTB(A_TR);
        for (let k = 0; k < 6; k++) IM[k] = SM[6 * top + k];
        cmul(IM, TM[0], TM[1], TM[2], TM[3], TM[4], TM[5]);
        IT_ID = idStr(ix); IT_TMA = IT_ID !== null ? (hasTr ? Array.from(TM) : I6) : null;
        IT_HAS = false; IT_HREF = null;
        if (key === K_USE) {
          if (!IT_W) {
            const p = AS[A_HREF] >= 0 ? A_HREF : AS[A_XHREF] >= 0 ? A_XHREF : -1;
            if (p >= 0) IT_HREF = strOf(AS[p], AE[p]);
          }
          IT_UW = nu(A_W, NaN); IT_UH = nu(A_H, NaN);
          cmul(IM, 1, 0, 0, 1, nu(A_X, 0) || 0, nu(A_Y, 0) || 0);
        } else if (!IT_W || IT_ID !== null) IT_HAS = geomB(key, selfClose ? absEnd - abs : 0);
        if (selfClose) finishItem(ix, absEnd, false);
        else {
          push(sp, KI, pg, pw, abs, -1);
          saveItem(sp); sp++; itemDepth++; CHILD_UNSAFE = false;
        }
        continue;
      }
      if (!selfClose) { push(sp, KO, pg, pw, abs, -1); copyM(sp, top); sp++; } // unknown: transparent
    }
  } finally { B = new Uint8Array(0); if (rd) rd.cancel().catch(() => {}); }
  if (!ix.root) throw Error(NOT_SVG);
  finishGrid(ix);
  ix.idMap = null;
  return ix;
}

// typed arrays to transfer from the worker (each buffer listed once)
export function transferList(ix) {
  const out = [];
  for (const k of ['A', 'B', 'N', 'Q', 'GS', 'GT', 'GCS', 'GCE', 'GP', 'WB', 'WE', 'pyr']) for (const c of ix[k]) out.push(c.buffer);
  out.push(ix.heads.buffer, ix.cnt.buffer);
  return out;
}

// ---- frame -------------------------------------------------------------------
// innermost group whose start tag precedes pos and whose close tag does not, or -1
function groupAt(ix, pos) {
  let lo = 0, hi = ix.ng - 1, g = -1;
  while (lo <= hi) { const mid = (lo + hi) >>> 1; if (gS(ix, mid) < pos) { g = mid; lo = mid + 1; } else hi = mid - 1; }
  while (g >= 0 && gCS(ix, g) <= pos) g = gP(ix, g);
  return g;
}
function closeOf(ix, g) { return gCS(ix, g) === NONE ? '</g>' : { a: gCS(ix, g), b: gCE(ix, g) }; }
const qLo = (v) => Math.min(QMAX, Math.max(0, Math.floor(v)));
const qHi = (v) => Math.min(QMAX, Math.max(0, Math.ceil(v)));
function frameRegion(ix, x, y, scale, w, h) {
  const { sx, sy, tx, ty, vx, vy } = ix.view;
  const R = {};
  R.u0 = (-x / scale - tx) / sx + vx; R.u1 = ((w - x) / scale - tx) / sx + vx;
  R.v0 = (-y / scale - ty) / sy + vy; R.v1 = ((h - y) / scale - ty) / sy + vy;
  const pxU = scale * Math.min(sx, sy), m = MARGIN_PX / pxU;
  R.r0x = R.u0 - m; R.r1x = R.u1 + m; R.r0y = R.v0 - m; R.r1y = R.v1 + m;
  R.q0x = qLo((R.r0x - ix.X0) * ix.qx); R.q1x = qHi((R.r1x - ix.X0) * ix.qx);
  R.q0y = qLo((R.r0y - ix.Y0) * ix.qy); R.q1y = qHi((R.r1y - ix.Y0) * ix.qy);
  const sh = ix.sh;
  R.ccx0 = R.q0x >>> sh; R.ccx1 = R.q1x >>> sh; R.ccy0 = R.q0y >>> sh; R.ccy1 = R.q1y >>> sh;
  R.cx0 = Math.max(0, R.ccx0 - ix.maxSpan); R.cx1 = Math.min(ix.G - 1, R.ccx1);
  R.cy0 = Math.max(0, R.ccy0 - ix.maxSpan); R.cy1 = Math.min(ix.G - 1, R.ccy1);
  R.minX = MIN_PX / pxU; R.minY = MIN_PX / pxU;
  R.minQx = R.minX * ix.qx; R.minQy = R.minY * ix.qy;
  R.cellPx = Math.min((ix.X1 - ix.X0) / ix.G, (ix.Y1 - ix.Y0) / ix.G) * pxU;
  R.merge = R.cellPx < MERGE_PX ? Math.min(ix.gb, Math.ceil(Math.log2(BLOCK_PX / Math.max(R.cellPx, 1e-9)))) : 0;
  return R;
}
// visit drawables of the grid cells that meet the region and are large enough to see
function scanCells(ix, R, visit) {
  const G = ix.G, heads = ix.heads;
  for (let cy = R.cy0; cy <= R.cy1; cy++) for (let cx = R.cx0; cx <= R.cx1; cx++) {
    for (let e = heads[cy * G + cx]; e !== NONE; e = ix.N[e >>> CB][e & CM]) {
      const q = ix.Q[e >>> CB], k = 4 * (e & CM);
      if (q[k + 2] < R.q0x || q[k] > R.q1x || q[k + 3] < R.q0y || q[k + 1] > R.q1y) continue;
      if (q[k + 2] - q[k] < R.minQx && q[k + 3] - q[k + 1] < R.minQy) continue;
      visit(e);
    }
  }
}
// visit the exact-list drawables (Float32 boxes, drawing units)
function scanWide(ix, R, visit) {
  for (let w = 0; w < ix.nw; w++) {
    const b = ix.WB[w >>> CB], o = 4 * (w & CM);
    if (b[o + 2] < R.r0x || b[o] > R.r1x || b[o + 3] < R.r0y || b[o + 1] > R.r1y) continue;
    if (b[o + 2] - b[o] < R.minX && b[o + 3] - b[o + 1] < R.minY) continue;
    visit(ix.WE[w >>> CB][w & CM]);
  }
}
function emitItem(ix, parts, e) {
  const pt = ix.patch.get(e), b = cB(ix, e);
  if (pt && pt[0] !== null) { parts.push({ a: 0, b: 0, t: pt[0] }); if (pt[1] < b) parts.push({ a: pt[1], b, s: 1 }); }
  else parts.push({ a: cA(ix, e), b, s: pt ? 1 : 0 });
}
function buildFrame(ix, cw, ch, x, y, scale, w, h) {
  const R = frameRegion(ix, x, y, scale, w, h);
  const { sx, sy, tx, ty, vx, vy } = ix.view;
  // pass 1 counts the candidates, pass 2 keeps an even sample of at most MAX_FRAME of them
  let total = 0;
  const count = () => { total++; };
  if (R.merge === 0) scanCells(ix, R, count);
  scanWide(ix, R, count);
  const step = Math.max(1, Math.ceil(total / MAX_FRAME));
  const sel = [];
  let seen = 0;
  const pick = (e) => { if (seen++ % step === 0) sel.push(e); };
  if (R.merge === 0) scanCells(ix, R, pick);
  scanWide(ix, R, pick);
  sel.sort((p, q) => cA(ix, p) - cA(ix, q));
  const parts = [`<svg xmlns="${SVG_NS}"${ix.ns} width="${cw}" height="${ch}" viewBox="${R.u0} ${R.v0} ${R.u1 - R.u0} ${R.v1 - R.v0}" preserveAspectRatio="none">`];
  if (ix.pre) parts.push(ix.pre);
  // drawable <use> targets are emitted once in a <defs> block (the chain of targets is followed)
  const need = new Set(), work = [];
  for (const e of sel) { const t = ix.useT.get(e); if (t !== undefined) work.push(t); }
  while (work.length) {
    const t = work.pop();
    if (need.has(t)) continue;
    need.add(t);
    const u = ix.useT.get(t);
    if (u !== undefined) work.push(u);
  }
  if (need.size) {
    parts.push('<defs>');
    for (const k of [...need].sort((p, q) => p - q)) emitItem(ix, parts, k);
    parts.push('</defs>');
  }
  // the root viewport clips its content (as the whole-document path does): clip to it in drawing units
  const cxr = (0 - tx) / sx + vx, cyr = (0 - ty) / sy + vy;
  parts.push(`<clipPath id="hmpPagedClip"><rect x="${cxr}" y="${cyr}" width="${ix.W / sx}" height="${ix.H / sy}"/></clipPath><g clip-path="url(#hmpPagedClip)">`);
  let marks = 0;
  if (R.merge > 0) { // cells too small to see: one density mark per block
    const L = R.merge, P = ix.G >> L, cnt = ix.pyr[L - 1], bs = 1 << L;
    const cu = (ix.X1 - ix.X0) / ix.G, cv = (ix.Y1 - ix.Y0) / ix.G;
    for (let by = R.ccy0 >> L; by <= R.ccy1 >> L; by++) for (let bx = R.ccx0 >> L; bx <= R.ccx1 >> L; bx++) {
      const c = cnt[by * P + bx];
      if (!c) continue;
      const op = Math.min(0.85, 0.15 + 0.08 * Math.log2(1 + c)).toFixed(3);
      parts.push(`<rect x="${ix.X0 + bx * bs * cu}" y="${ix.Y0 + by * bs * cv}" width="${bs * cu}" height="${bs * cv}" fill="#6b7a90" fill-opacity="${op}"/>`);
      marks++;
    }
  }
  // selected drawables in file order, with their ancestor groups opened and closed minimally
  const open = [], chain = [];
  for (const e of sel) {
    chain.length = 0;
    for (let g = groupAt(ix, cA(ix, e)); g >= 0; g = gP(ix, g)) chain.push(g);
    chain.reverse(); // root .. leaf
    let common = 0;
    while (common < open.length && common < chain.length && open[common] === chain[common]) common++;
    while (open.length > common) parts.push(closeOf(ix, open.pop()));
    for (let j = common; j < chain.length; j++) { const g = chain[j]; parts.push({ a: gS(ix, g), b: gT(ix, g), s: ix.gUnsafe.has(g) ? 1 : 0 }); open.push(g); }
    emitItem(ix, parts, e);
  }
  while (open.length) parts.push(closeOf(ix, open.pop()));
  parts.push('</g></svg>');
  return { parts, count: sel.length, total, budget: step > 1, marks, merge: R.merge, cellPx: R.cellPx };
}
// Read the byte ranges of a frame from the File and join them into one string. Ranges closer than GAP_READ
// bytes are read together. Few reads are plain slices; many scattered reads (a sparse frame over a huge file)
// are served by one sequential pass through a single reused buffer, which costs neither a read per shape nor
// per-read garbage.
const GAP_READ = 4096, RUN_MAX = 1 << 20, SCAN_RUNS = 24, READ_PAR = 16;
async function materialize(file, parts) {
  const td = new TextDecoder('utf-8'), out = new Array(parts.length), runs = [], ranges = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (typeof p === 'string') out[i] = p;
    else if (p.t !== undefined) out[i] = p.t;
    else ranges.push(i);
  }
  ranges.sort((x, y) => parts[x].a - parts[y].a);
  for (const i of ranges) {
    const p = parts[i], r = runs.length ? runs[runs.length - 1] : null;
    if (r && p.a - r.b < GAP_READ && Math.max(r.b, p.b) - r.a <= RUN_MAX) { r.b = Math.max(r.b, p.b); r.ids.push(i); }
    else runs.push({ a: p.a, b: p.b, ids: [i] });
  }
  const fill = (r, u8) => {
    for (const k of r.ids) { const q = parts[k], t = td.decode(u8.subarray(q.a - r.a, q.b - r.a)); out[k] = q.s ? sanitizeMarkup(t) : t; }
  };
  let rd = null;
  if (runs.length > SCAN_RUNS) { try { rd = file.slice(runs[0].a, runs[runs.length - 1].b).stream().getReader({ mode: 'byob' }); } catch (e) { rd = null; } }
  if (rd) {
    const first = runs[0].a;
    let buf = new ArrayBuffer(2 * RUN_MAX), start = first, len = 0, eof = false;
    const more = async () => { // read on into the free tail of the buffer
      const r = await rd.read(new Uint8Array(buf, len, buf.byteLength - len));
      if (r.value) { buf = r.value.buffer; len += r.value.byteLength; }
      if (r.done) eof = true;
    };
    try {
      for (const r of runs) {
        if (r.b - r.a > buf.byteLength) { fill(r, new Uint8Array(await file.slice(r.a, r.b).arrayBuffer())); continue; } // one huge shape
        while (start + len <= r.a && !eof) { start += len; len = 0; await more(); } // skip the gap
        if (r.a > start) { new Uint8Array(buf).copyWithin(0, r.a - start, len); len -= r.a - start; start = r.a; }
        while (len < r.b - r.a && !eof) await more();
        fill(r, new Uint8Array(buf, 0, Math.min(len, r.b - r.a)));
      }
    } finally { rd.cancel().catch(() => {}); }
  } else {
    for (let k = 0; k < runs.length; k += READ_PAR) {
      await Promise.all(runs.slice(k, k + READ_PAR).map(async (r) => fill(r, new Uint8Array(await file.slice(r.a, r.b).arrayBuffer()))));
    }
  }
  return out.join('');
}

export const _probe = { materialize, frameRegion, scanCells, scanWide, groupAt, cA, cB, gS, gT, gCS, gCE, gP, buildFrame };

// ---- viewer ----------------------------------------------------------------------
// index in a Worker when possible; if workers are unavailable or fail, index on this thread
function loadIndex(file, hooks) {
  let settle, fail, cancelled = false, worker = null;
  const done = new Promise((res, rej) => { settle = res; fail = rej; });
  const inThread = () => { indexSvgFile(file, hooks).then(settle, fail); };
  try { worker = new Worker(new URL('./svg-paged-worker.mjs', import.meta.url), { type: 'module' }); }
  catch { inThread(); return { done, cancel() { cancelled = true; } }; }
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'progress') hooks.progress(m.p);
    else if (m.type === 'done') { worker.terminate(); settle(m.ix); }
    else if (m.type === 'error') { worker.terminate(); fail(Error(m.message)); }
  };
  worker.onerror = () => { worker.terminate(); if (!cancelled) inThread(); };
  worker.postMessage({ file });
  return {
    done,
    cancel() { if (cancelled) return; cancelled = true; worker.terminate(); fail(Error('Viewer closed.')); },
  };
}

export async function mountPagedSvg(file, container, host) {
  const { canvas, status } = host.makeSurface(container, file.name), ctx = canvas.getContext('2d');
  canvas.style.background = '#fff';
  canvas.dataset.svgPaged = '1';
  let observer, off, closed = false, scale = 1, x = 0, y = 0, generation = 0, raf = 0, ix = null, cancelLoad = () => {};
  const cleanup = () => {
    if (closed) return;
    closed = true; generation++;
    cancelLoad(); observer?.disconnect(); off?.(); cancelAnimationFrame(raf);
    canvas.remove(); status.remove(); ix = null;
  };
  function draw() {
    if (closed || !ix) return;
    cancelAnimationFrame(raf);
    const ticket = ++generation;
    raf = requestAnimationFrame(async () => {
      if (closed || ticket !== generation) return;
      delete canvas.dataset.hmpSaveAsReady;
      const { w, h, d } = host.size(canvas);
      const fr = buildFrame(ix, canvas.width, canvas.height, x, y, scale, w, h);
      const text = await materialize(file, fr.parts);
      if (closed || ticket !== generation) return;
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      let img = null, bmp = null;
      try {
        img = new Image();
        img.src = url;
        await img.decode();
        if (closed || ticket !== generation) return;
        try { bmp = await createImageBitmap(img); } catch { bmp = null; }
        ctx.setTransform(d, 0, 0, d, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bmp || img, 0, 0, w, h);
        canvas.dataset.hmpSaveAsReady = 'true';
        canvas.dataset.svgCount = String(fr.count);
        status.textContent = `SVG · 2D · ${Math.round(scale * 100)}% · ${fr.count} of ${ix.n} shapes${fr.merge ? ' · merged into ' + fr.marks + ' density marks' : ''}${fr.budget ? ' · detail budget' : ''}${ix.skipped ? ' · ' + ix.skipped + ' unsafe attributes removed' : ''}${ix.preDropped ? ' · ' + ix.preDropped + ' definitions over size limit skipped' : ''} · drag / wheel / double-click fit`;
      } catch (e) {
        if (!closed && ticket === generation) status.textContent = 'SVG viewport render failed.';
      } finally {
        if (bmp) bmp.close();
        if (img) img.src = '';
        URL.revokeObjectURL(url);
      }
    });
  }
  function fit() {
    const { w, h } = host.size(canvas);
    scale = .95 * Math.min(w / ix.W, h / ix.H);
    x = (w - ix.W * scale) / 2; y = (h - ix.H * scale) / 2;
    draw();
  }
  try {
    const load = loadIndex(file, {
      alive: () => !closed && container.isConnected,
      progress: (p) => { status.textContent = `Indexing SVG… ${Math.round(p * 100)}%`; },
    });
    cancelLoad = load.cancel;
    ix = await load.done;
    if (closed) return cleanup;
    fit();
    off = host.controls(canvas, {
      drag(dx, dy) { x += dx; y += dy; draw(); },
      zoom(p, f) {
        const n = Math.max(1e-12, Math.min(1e12, scale * f));
        x = p[0] - (p[0] - x) * n / scale; y = p[1] - (p[1] - y) * n / scale; scale = n; draw();
      },
      fit,
    });
    observer = new ResizeObserver(draw); observer.observe(canvas);
    return cleanup;
  } catch (e) {
    cleanup();
    throw e;
  }
}
