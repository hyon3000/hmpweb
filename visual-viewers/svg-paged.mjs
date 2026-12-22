// Paged SVG viewer for files above 2 MB (used by cad-viewer-dev2.js).
// Indexing runs off the main thread (svg-paged-worker.mjs) in one streamed pass over the File.
// Each drawable costs 10 bytes: byte start (Uint32), byte length (Uint16; longer ones are listed apart) and a
// conservative box relative to its grid cell (4 x Uint8). Drawables are sorted by cell of the box minimum corner into a
// 2^gb x 2^gb grid over the viewport (CSR cell offsets); the grid quantizes to 16 bits, so no Float32 box is ever kept
// for the bulk. Each group costs 20 bytes; the group of a drawable is found by search on group start offsets.
// Items that cannot be placed (CSS transforms, boxes outside the grid, boxes over 15 cells (or the file's limit), unresolved <use>) sit in a
// short exact list that is checked on every frame; items wholly outside the viewport are dropped (the frame clips to it).
// While indexing, the worker posts a 64 x 64 density overview that is painted at once; if the drawing fills much less
// than the viewport, a second pass grids the extents of the data instead.
// A frame reads the visible cells, samples at most MAX_FRAME drawables, reads only their bytes from the File (slices
// plus a small LRU of recent texts) and draws one Blob. Cells too small to see are merged into density marks. While a
// frame renders, the previous one is shown transformed; a superseded render stops early.
// Frame resources (Blob URL, Image, ImageBitmap) are released right after drawing.

const SVG_NS = 'http://www.w3.org/2000/svg';
const NOT_SVG = 'This SVG file could not be read: it is not a valid SVG drawing.';
const WIN = 4 << 20, MAX_TAG = 64 << 20;
const CB = 16, CH = 1 << CB, CM = CH - 1; // pool chunk = 65536 items
const NONE = 0xffffffff, QMAX = 65534;
const MAX_FRAME = 4000, MAX_FRAME_BYTES = 1536 << 10, MIN_PX = 0.5, MARGIN_PX = 4, MERGE_PX = 3, BLOCK_PX = 16;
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
// While scanning, drawables are appended in file order: start (Uint32), byte length (Uint16, 65535 = look up
// ix.big) and a conservative box quantized to 4 x Uint16 over the grid extents (14 bytes). finishGrid sorts them into
// the final compact layout (10 bytes each).
function addEntry(ix, a, b, x0, y0, x1, y1) {
  const e = ix.n++, c = e >>> CB, o = e & CM;
  if (o === 0) { ix.S.push(new Uint32Array(CH)); ix.L.push(new Uint16Array(CH)); ix.Q.push(new Uint16Array(4 * CH)); }
  ix.S[c][o] = a;
  const l = b - a;
  if (l < 65535) ix.L[c][o] = l; else { ix.L[c][o] = 65535; ix.big.set(a, b); }
  const q = ix.Q[c], k = 4 * o;
  q[k] = x0; q[k + 1] = y0; q[k + 2] = x1; q[k + 3] = y1;
}
function addGroup(ix, s, t, parent) {
  const g = ix.ng++, c = g >>> CB, o = g & CM;
  if (o === 0) { ix.GS.push(new Uint32Array(CH)); ix.GT.push(new Uint32Array(CH)); ix.GCS.push(new Uint32Array(CH)); ix.GCE.push(new Uint32Array(CH)); ix.GP.push(new Int32Array(CH)); }
  ix.GS[c][o] = s; ix.GT[c][o] = t; ix.GCS[c][o] = NONE; ix.GCE[c][o] = NONE; ix.GP[c][o] = parent;
  return g;
}
function setClose(ix, g, a, b) { ix.GCS[g >>> CB][g & CM] = a; ix.GCE[g >>> CB][g & CM] = b; }
// exact-list item: Float32 box in drawing units, rounded outward
const f32lo = (v) => { const f = Math.fround(v); return f > v ? f - Math.abs(f) * 2.4e-7 : f; };
const f32hi = (v) => { const f = Math.fround(v); return f < v ? f + Math.abs(f) * 2.4e-7 : f; };
function addWide(ix, a, b, x0, y0, x1, y1) {
  const w = ix.nw++, c = w >>> CB, o = w & CM;
  if (o === 0) { ix.WB.push(new Float32Array(4 * CH)); ix.WS.push(new Uint32Array(CH)); ix.WN.push(new Uint32Array(CH)); }
  const bb = ix.WB[c], k = 4 * o;
  bb[k] = f32lo(x0); bb[k + 1] = f32lo(y0); bb[k + 2] = f32hi(x1); bb[k + 3] = f32hi(y1);
  ix.WS[c][o] = a; ix.WN[c][o] = b;
}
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
function resolveUse(ix, a, b, useM, t, w, h, own) {
  const kept = commit(ix, a, b, useBox(useM, t, w, h), true);
  if (t.s >= 0 && (kept || own)) ix.useT.set(a, [t.s, t.en]);
  return kept;
}
// Stores one drawable [a, b) with box bx (drawing units, [x0, y0, x1, y1]) or unknown (null).
// A box inside the grid extents is quantized (outward) into the main list. Everything else goes to the exact list that
// is checked on every frame, except items wholly outside the viewport (never visible: the frame clips to it), which are
// dropped when droppable. Returns false when dropped.
const QS = { v: 0 };
function commit(ix, a, b, bx, droppable) {
  if (bx === null || !(Number.isFinite(bx[0]) && Number.isFinite(bx[1]) && Number.isFinite(bx[2]) && Number.isFinite(bx[3]))) {
    addWide(ix, a, b, -Infinity, -Infinity, Infinity, Infinity); return true;
  }
  const X0 = ix.X0, Y0 = ix.Y0, X1 = ix.X1, Y1 = ix.Y1;
  if (bx[2] < ix.RX0 || bx[0] > ix.RX1 || bx[3] < ix.RY0 || bx[1] > ix.RY1) {
    if (droppable) { ix.dropped++; return false; }
    addWide(ix, a, b, bx[0], bx[1], bx[2], bx[3]); return true;
  }
  if (!ix.clamp && (bx[0] < X0 || bx[1] < Y0 || bx[2] > X1 || bx[3] > Y1)) { addWide(ix, a, b, bx[0], bx[1], bx[2], bx[3]); return true; }
  const qx = ix.qx, qy = ix.qy;
  const q0x = Math.min(QMAX, Math.max(0, Math.floor((bx[0] - X0) * qx)));
  const q0y = Math.min(QMAX, Math.max(0, Math.floor((bx[1] - Y0) * qy)));
  const q1x = Math.min(QMAX, Math.max(q0x, Math.ceil((bx[2] - X0) * qx)));
  const q1y = Math.min(QMAX, Math.max(q0y, Math.ceil((bx[3] - Y0) * qy)));
  addEntry(ix, a, b, q0x, q0y, q1x, q1y);
  ix.dens[(q0y >>> 10) * 64 + (q0x >>> 10)]++;
  return true;
}
function setupRoot(ix, at, ext) {
  const vb = parseVB(at.viewBox);
  const W = dimOf(at.width, vb ? vb[2] : 300), H = dimOf(at.height, vb ? vb[3] : 150);
  if (!(W > 0 && H > 0 && Number.isFinite(W) && Number.isFinite(H))) throw Error('This SVG file has no usable width or height.');
  ix.W = W; ix.H = H; ix.view = viewMap(W, H, vb, at.preserveAspectRatio); ix.root = true;
  // copied drawables may use prefixes (xlink:, inkscape:...) declared on the original root
  ix.ns = Object.keys(at).filter(k => k.startsWith('xmlns:')).map(k => ` ${k}="${at[k]}"`).join('');
  // the viewport in drawing units (what the frame clips to), with a small margin for strokes
  const { sx, sy, tx, ty, vx, vy } = ix.view;
  let u0 = (0 - tx) / sx + vx, u1 = (W - tx) / sx + vx, v0 = (0 - ty) / sy + vy, v1 = (H - ty) / sy + vy;
  const pu = 0.02 * (u1 - u0), pv = 0.02 * (v1 - v0);
  ix.RX0 = u0 - pu; ix.RX1 = u1 + pu; ix.RY0 = v0 - pv; ix.RY1 = v1 + pv;
  if (!(ix.RX1 > ix.RX0)) ix.RX1 = ix.RX0 + 1;
  if (!(ix.RY1 > ix.RY0)) ix.RY1 = ix.RY0 + 1;
  if (ext) { ix.X0 = ext.X0; ix.Y0 = ext.Y0; ix.X1 = ext.X1; ix.Y1 = ext.Y1; ix.clamp = false; }
  else { ix.X0 = ix.RX0; ix.Y0 = ix.RY0; ix.X1 = ix.RX1; ix.Y1 = ix.RY1; ix.clamp = true; }
  ix.qx = QMAX / (ix.X1 - ix.X0); ix.qy = QMAX / (ix.Y1 - ix.Y0);
}
async function addPre(ix, file, a, b) {
  if (ix.pre.length + (b - a) > PRELUDE_MAX) { ix.preDropped++; return; }
  ix.pre += sanitizeMarkup(await file.slice(a, b).text());
}
// When the content fills much less than the viewport (a viewBox that does not match the drawing), a grid over the
// viewport would put most shapes into a few cells: the extents of the bulk of the shapes (0.5% to 99.5% of each side)
// are returned so that a second pass can grid those instead. null when the content fills the viewport.
function dataExtents(ix) {
  const n = ix.n;
  if (n < 20000) return null;
  const stride = Math.max(1, Math.ceil(n / 65536)), m = Math.ceil(n / stride);
  const a = [new Uint16Array(m), new Uint16Array(m), new Uint16Array(m), new Uint16Array(m)];
  let L = 0;
  for (let e = 0; e < n; e += stride, L++) {
    const q = ix.Q[e >>> CB], k = 4 * (e & CM);
    a[0][L] = q[k]; a[1][L] = q[k + 1]; a[2][L] = q[k + 2]; a[3][L] = q[k + 3];
  }
  const s = a.map((v) => v.subarray(0, L).sort());
  const at = (arr, p) => arr[Math.min(L - 1, Math.floor(p * L))];
  const qa = at(s[0], 0.005), qb = at(s[1], 0.005), qc = at(s[2], 0.995), qd = at(s[3], 0.995);
  if (qc - qa > 0.6 * QMAX && qd - qb > 0.6 * QMAX) return null;
  let X0 = ix.X0 + qa / ix.qx, X1 = ix.X0 + qc / ix.qx, Y0 = ix.Y0 + qb / ix.qy, Y1 = ix.Y0 + qd / ix.qy;
  const px = 0.01 * (X1 - X0), py = 0.01 * (Y1 - Y0);
  X0 -= px; X1 += px; Y0 -= py; Y1 += py;
  if (!(X1 > X0)) X1 = X0 + 1;
  if (!(Y1 > Y0)) Y1 = Y0 + 1;
  return { X0, Y0, X1, Y1 };
}
// Resolve pending <use> targets, then sort the drawables by grid cell (counting sort over a 2^gb x 2^gb grid of the
// quantized extents, by minimum corner). Per drawable the final layout keeps the start (Uint32), the length (Uint16) and
// the box relative to its cell (4 x Uint8: minimum corner in 1/256 cell, maximum corner in 1/16 cell from the cell
// origin, both rounded outward): 10 bytes, plus the cell offsets (CSR). Boxes spanning more than 15 cells go to the
// exact list. Scan chunks are released while the sorted arrays are filled.
function finishGrid(ix) {
  for (const p of ix.pending) {
    const t = ix.idMap.get(p.id);
    if (t) resolveUse(ix, p.a, p.b, p.useM, t, p.w, p.h, p.own); else commit(ix, p.a, p.b, null, true);
  }
  ix.pending = null;
  if (!ix.pass2) { const ext = dataExtents(ix); if (ext) { ix.refit = ext; return; } }
  const n = ix.n;
  let gb = 0;
  while (gb < MAX_GB && 8 * 4 ** gb < n) gb++; // about 8 drawables per cell
  const G = 1 << gb, sh = 16 - gb, GG = G * G, mk = (1 << sh) - 1;
  // the maximum corner is stored in 1/2^ub cell (ub 4 .. 0, the finest where 99% of the boxes fit in 255 units); the rest is exact-listed
  const fit = [0, 0, 0, 0, 0];
  for (let c = 0; c * CH < n; c++) {
    const Q = ix.Q[c], top = Math.min(CH, n - c * CH);
    for (let o = 0; o < top; o++) {
      const k = 4 * o, cx = Q[k] >>> sh, cy = Q[k + 1] >>> sh;
      const m16 = Math.max((((Q[k + 2] - (cx << sh)) << 4) + mk) >>> sh, (((Q[k + 3] - (cy << sh)) << 4) + mk) >>> sh);
      for (let ub = 0; ub <= 4; ub++) if (m16 <= (255 << (4 - ub))) fit[ub]++;
    }
  }
  let ub = 0;
  for (let u = 4; u >= 0; u--) if (fit[u] >= 0.99 * n) { ub = u; break; }
  const um = (1 << ub) - 1;
  const cs = new Uint32Array(GG + 1);
  let maxEx = 0, ng = 0;
  for (let c = 0; c * CH < n; c++) {
    const Q = ix.Q[c], top = Math.min(CH, n - c * CH);
    for (let o = 0; o < top; o++) {
      const k = 4 * o, cx = Q[k] >>> sh, cy = Q[k + 1] >>> sh;
      const ex = (((Q[k + 2] - (cx << sh)) << ub) + mk) >>> sh, ey = (((Q[k + 3] - (cy << sh)) << ub) + mk) >>> sh;
      if (ex > 255 || ey > 255) continue;
      if (ex > maxEx) maxEx = ex;
      if (ey > maxEx) maxEx = ey;
      cs[cy * G + cx + 1]++; ng++;
    }
  }
  for (let i = 0; i < GG; i++) cs[i + 1] += cs[i];
  const FS = new Uint32Array(ng), FL = new Uint16Array(ng), FQ = new Uint8Array(4 * ng), pos = cs.slice(0, GG);
  const { X0, Y0, qx, qy } = ix;
  for (let c = 0; c * CH < n; c++) {
    const S = ix.S[c], Lc = ix.L[c], Q = ix.Q[c], top = Math.min(CH, n - c * CH);
    for (let o = 0; o < top; o++) {
      const k = 4 * o, cx = Q[k] >>> sh, cy = Q[k + 1] >>> sh;
      const ex = (((Q[k + 2] - (cx << sh)) << ub) + mk) >>> sh, ey = (((Q[k + 3] - (cy << sh)) << ub) + mk) >>> sh;
      if (ex > 255 || ey > 255) { // too large for the cell scan: keep it in the exact list
        addWide(ix, S[o], Lc[o] === 65535 ? ix.big.get(S[o]) : S[o] + Lc[o], X0 + Q[k] / qx, Y0 + Q[k + 1] / qy, X0 + Q[k + 2] / qx, Y0 + Q[k + 3] / qy);
        continue;
      }
      const p = pos[cy * G + cx]++, j = 4 * p;
      FS[p] = S[o]; FL[p] = Lc[o];
      FQ[j] = ((Q[k] & mk) << 8) >>> sh; FQ[j + 1] = ((Q[k + 1] & mk) << 8) >>> sh; FQ[j + 2] = ex; FQ[j + 3] = ey;
    }
    ix.S[c] = null; ix.L[c] = null; ix.Q[c] = null;
  }
  ix.S = ix.L = ix.Q = null;
  // density pyramid for LOD merge: pyr[L - 1] counts drawables per 2^L x 2^L block
  const pyr = [];
  let prev = new Uint32Array(GG), P = G;
  for (let i = 0; i < GG; i++) prev[i] = cs[i + 1] - cs[i];
  for (let L = 1; L <= gb; L++) {
    const S2 = P >> 1, cur = new Uint32Array(S2 * S2);
    for (let y = 0; y < S2; y++) for (let x = 0; x < S2; x++) {
      const i0 = 2 * y * P + 2 * x;
      cur[y * S2 + x] = prev[i0] + prev[i0 + 1] + prev[i0 + P] + prev[i0 + P + 1];
    }
    pyr.push(cur); prev = cur; P = S2;
  }
  Object.assign(ix, { G, gb, sh, ub, um, maxSpan: Math.ceil(maxEx / (1 << ub)), cs, FS, FL, FQ, nm: ng, count: ng + ix.nw, pyr });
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
const PB = new Float64Array(4);
function boxInto(M, lb) { // exact bbox of lb under M into PB
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (let j = 0; j < 4; j++) {
    const x = (j & 1) ? lb[2] : lb[0], y = (j & 2) ? lb[3] : lb[1];
    const X = M[0] * x + M[2] * y + M[4], Y = M[1] * x + M[3] * y + M[5];
    if (X < mnx) mnx = X; if (X > mxx) mxx = X;
    if (Y < mny) mny = Y; if (Y > mxy) mxy = Y;
  }
  PB[0] = mnx; PB[1] = mny; PB[2] = mxx; PB[3] = mxy;
}
// ix.patch (keyed by the item's start): [sanitized start tag, its end] when the start tag is unsafe; [null, 0] when only the content is (sanitize the whole item)
let CHILD_UNSAFE = false;
function finishItem(ix, endAbs, childUnsafe) {
  const a = IT_S;
  let kept;
  if (IT_KEY === K_USE) {
    const href = IT_HREF;
    if (IT_W || !(href && href.charCodeAt(0) === 35)) kept = commit(ix, a, endAbs, null, true);
    else {
      const id = href.slice(1), t = ix.idMap.get(id), useM = Array.from(IM);
      if (t) kept = resolveUse(ix, a, endAbs, useM, t, IT_UW, IT_UH, IT_ID !== null);
      else { ix.pending.push({ a, b: endAbs, useM, id, w: IT_UW, h: IT_UH, own: IT_ID !== null }); kept = true; } // target may come later
    }
    if (kept || IT_ID !== null) {
      if (IT_TAG !== null) ix.patch.set(a, [IT_TAG, IT_TAGEND]);
      else if (childUnsafe) ix.patch.set(a, [null, 0]);
    }
    if (IT_ID !== null) ix.idMap.set(IT_ID, { s: a, en: endAbs, lb: null, tm: I6, sym: false });
    return;
  }
  if (IT_DEF && IT_KEY === K_TEXT && (!IT_W || IT_ID !== null)) {
    textLB(endAbs - IT_TAGEND);
    IT_HAS = Number.isFinite(LB[0]) && Number.isFinite(LB[1]) && Number.isFinite(LB[2]) && Number.isFinite(LB[3]);
  }
  if (!IT_W && IT_HAS) { boxInto(IM, LB); kept = commit(ix, a, endAbs, PB, true); }  // an id'd item that is dropped is still found by its idMap entry
  else kept = commit(ix, a, endAbs, null, true);
  if (kept || IT_ID !== null) {
    if (IT_TAG !== null) ix.patch.set(a, [IT_TAG, IT_TAGEND]);
    else if (childUnsafe) ix.patch.set(a, [null, 0]);
  }
  if (IT_ID !== null) ix.idMap.set(IT_ID, { s: a, en: endAbs, lb: IT_HAS ? Array.from(LB) : null, tm: IT_TMA, sym: false });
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

async function indexPass(file, hooks, ext) {
  const ix = {
    W: 0, H: 0, ns: '', view: null, X0: 0, X1: 1, Y0: 0, Y1: 1, qx: 1, qy: 1, RX0: 0, RX1: 1, RY0: 0, RY1: 1, clamp: true, root: false,
    n: 0, S: [], L: [], Q: [], big: new Map(), dens: new Uint32Array(4096), dropped: 0, pass2: !!ext, refit: null,
    ng: 0, GS: [], GT: [], GCS: [], GCE: [], GP: [],
    nw: 0, WB: [], WS: [], WN: [], pre: '', preDropped: 0, skipped: 0,
    idMap: new Map(), pending: [], useT: new Map(), patch: new Map(), gUnsafe: new Set(),
    G: 1, gb: 0, sh: 16, ub: 4, um: 15, maxSpan: 0, cs: null, FS: null, FL: null, FQ: null, count: 0, pyr: [],
  };
  const alive = hooks.alive || (() => true), progress = hooks.progress || (() => {}), snapshot = ext ? null : hooks.snapshot;
  let lastSnap = 0;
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
    if (snapshot && ix.root) {
      const now = performance.now();
      if (now - lastSnap > 120) {
        lastSnap = now;
        snapshot({ W: ix.W, H: ix.H, view: ix.view, X0: ix.X0, X1: ix.X1, Y0: ix.Y0, Y1: ix.Y1, dens: ix.dens.slice() });
      }
    }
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
        setupRoot(ix, at, ext);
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
// One pass over the file; a second one only when the drawing fills much less than the viewport (see dataExtents).
export async function indexSvgFile(file, hooks = {}) {
  let ix = await indexPass(file, hooks, null);
  if (ix.refit) {
    const ext = ix.refit;
    ix = null;
    ix = await indexPass(file, hooks, ext);
  }
  return ix;
}

// typed arrays to transfer from the worker (each buffer listed once)
export function transferList(ix) {
  const out = [];
  for (const k of ['WB', 'WS', 'WN', 'GS', 'GT', 'GCS', 'GCE', 'GP', 'pyr']) for (const c of ix[k]) out.push(c.buffer);
  out.push(ix.cs.buffer, ix.FS.buffer, ix.FL.buffer, ix.FQ.buffer);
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
// decoded (outward) quantized box of grid item i of cell (cx, cy) -> BQ
const BQ = new Int32Array(4);
// visit(start, end, size) (size: longer box side in quantized units) for the drawables of the grid cells that meet the region and are large enough to see
function scanCells(ix, R, visit) {
  const G = ix.G, sh = ix.sh, ub = ix.ub, um = ix.um, cs = ix.cs, FQ = ix.FQ, FS = ix.FS, FL = ix.FL;
  for (let cy = R.cy0; cy <= R.cy1; cy++) for (let cx = R.cx0; cx <= R.cx1; cx++) {
    const cell = cy * G + cx, e1 = cs[cell + 1], bx = cx << sh, by = cy << sh;
    for (let i = cs[cell]; i < e1; i++) {
      const k = 4 * i;
      const x0 = bx + ((FQ[k] << sh) >>> 8), y0 = by + ((FQ[k + 1] << sh) >>> 8);
      const x1 = bx + (((FQ[k + 2] << sh) + um) >>> ub), y1 = by + (((FQ[k + 3] << sh) + um) >>> ub);
      if (x1 < R.q0x || x0 > R.q1x || y1 < R.q0y || y0 > R.q1y) continue;
      if (x1 - x0 < R.minQx && y1 - y0 < R.minQy) continue;
      const a = FS[i], l = FL[i], dx = x1 - x0, dy = y1 - y0;
      visit(a, l === 65535 ? ix.big.get(a) : a + l, dx > dy ? dx : dy);
    }
  }
}
// visit the exact-list drawables (Float32 boxes, drawing units)
function scanWide(ix, R, visit) {
  for (let w = 0; w < ix.nw; w++) {
    const b = ix.WB[w >>> CB], o = 4 * (w & CM);
    if (b[o + 2] < R.r0x || b[o] > R.r1x || b[o + 3] < R.r0y || b[o + 1] > R.r1y) continue;
    if (b[o + 2] - b[o] < R.minX && b[o + 3] - b[o + 1] < R.minY) continue;
    const dx = b[o + 2] - b[o], dy = b[o + 3] - b[o + 1];
    visit(ix.WS[w >>> CB][w & CM], ix.WN[w >>> CB][w & CM], Math.min(1e9, (dx > dy ? dx : dy) * ix.qx));
  }
}
function emitItem(ix, parts, a, b) {
  const pt = ix.patch.get(a);
  if (pt && pt[0] !== null) { parts.push({ a: 0, b: 0, t: pt[0] }); if (pt[1] < b) parts.push({ a: pt[1], b, s: 1 }); }
  else parts.push({ a, b, s: pt ? 1 : 0 });
}
function buildFrame(ix, cw, ch, x, y, scale, w, h) {
  const R = frameRegion(ix, x, y, scale, w, h);
  const { sx, sy, tx, ty, vx, vy } = ix.view;
  // pass 1 counts the candidates (and their bytes) per size class; when they exceed the budget (MAX_FRAME shapes,
  // MAX_FRAME_BYTES of markup: a frame is rendered by the browser's SVG engine, whose memory grows with it) the
  // largest ones are kept, and an even sample of the size class at the cut
  let total = 0, tbytes = 0;
  const hc = new Uint32Array(33), hb = new Float64Array(33);
  const count = (a, b, sz) => { total++; tbytes += b - a; const c = 32 - Math.clz32(sz | 0); hc[c]++; hb[c] += b - a; };
  if (R.merge === 0) scanCells(ix, R, count);
  scanWide(ix, R, count);
  let cut = -1, step = 1; // classes above cut are kept whole; class cut every step-th
  const over = total > MAX_FRAME || tbytes > MAX_FRAME_BYTES;
  if (over) {
    let n = 0, by = 0, c = 32;
    for (; c >= 0; c--) {
      if (n + hc[c] > MAX_FRAME || by + hb[c] > MAX_FRAME_BYTES) break;
      n += hc[c]; by += hb[c];
    }
    cut = c;
    if (c >= 0 && hc[c]) step = Math.max(1, Math.ceil(hc[c] / Math.max(1, Math.min(MAX_FRAME - n, Math.floor(hc[c] * (MAX_FRAME_BYTES - by) / Math.max(1, hb[c]))))));
    if (c < 0) cut = -1;
  }
  const sa = [], sb = [];
  let seen = 0;
  const pick = (a, b, sz) => {
    if (over) {
      const c = 32 - Math.clz32(sz | 0);
      if (c < cut || (c === cut && seen++ % step !== 0)) return;
    }
    sa.push(a); sb.push(b);
  };
  if (R.merge === 0) scanCells(ix, R, pick);
  scanWide(ix, R, pick);
  const ord = sa.map((_, i) => i).sort((p, q) => sa[p] - sa[q]);
  const parts = [`<svg xmlns="${SVG_NS}"${ix.ns} width="${cw}" height="${ch}" viewBox="${R.u0} ${R.v0} ${R.u1 - R.u0} ${R.v1 - R.v0}" preserveAspectRatio="none">`];
  if (ix.pre) parts.push(ix.pre);
  // drawable <use> targets are emitted once in a <defs> block (the chain of targets is followed)
  const need = new Map(), work = [];
  for (const j of ord) { const t = ix.useT.get(sa[j]); if (t !== undefined) work.push(t); }
  while (work.length) {
    const t = work.pop();
    if (need.has(t[0])) continue;
    need.set(t[0], t[1]);
    const u = ix.useT.get(t[0]);
    if (u !== undefined) work.push(u);
  }
  if (need.size) {
    parts.push('<defs>');
    for (const [a, b] of [...need].sort((p, q) => p[0] - q[0])) emitItem(ix, parts, a, b);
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
  for (const j of ord) {
    const a = sa[j], b = sb[j];
    chain.length = 0;
    for (let g = groupAt(ix, a); g >= 0; g = gP(ix, g)) chain.push(g);
    chain.reverse(); // root .. leaf
    let common = 0;
    while (common < open.length && common < chain.length && open[common] === chain[common]) common++;
    while (open.length > common) parts.push(closeOf(ix, open.pop()));
    for (let k = common; k < chain.length; k++) { const g = chain[k]; parts.push({ a: gS(ix, g), b: gT(ix, g), s: ix.gUnsafe.has(g) ? 1 : 0 }); open.push(g); }
    emitItem(ix, parts, a, b);
  }
  while (open.length) parts.push(closeOf(ix, open.pop()));
  parts.push('</g></svg>');
  return { parts, count: ord.length, total, budget: over, marks, merge: R.merge, cellPx: R.cellPx };
}
// Read the byte ranges of a frame from the File and join them into one string. Ranges closer than GAP_READ bytes are read
// together, one Blob.slice per run (about 30 microseconds each, 16 to 48 in flight). Texts already read are kept in a
// small LRU cache (rc: { cache, bytes }) keyed by start offset, so a pan re-reads only what is new. Only a frame with
// a very large number of runs is served by one sequential pass through a reused buffer. stale() is polled between reads:
// a superseded frame stops early (null).
const GAP_READ = 4096, RUN_MAX = 1 << 20, STREAM_RUNS = 3000, READ_PAR = 48, CACHE_MAX = 32 << 20, CACHE_ITEM = 128 << 10;
export function newRangeCache() { return { cache: new Map(), bytes: 0 }; }
async function materialize(file, parts, rc, stale) {
  const td = new TextDecoder('utf-8'), out = new Array(parts.length), runs = [], ranges = [];
  rc = rc || newRangeCache();
  const cache = rc.cache;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (typeof p === 'string') out[i] = p;
    else if (p.t !== undefined) out[i] = p.t;
    else {
      const hit = cache.get(p.a);
      if (hit && hit.b === p.b && hit.s === p.s) { cache.delete(p.a); cache.set(p.a, hit); out[i] = hit.t; }
      else ranges.push(i);
    }
  }
  ranges.sort((x, y) => parts[x].a - parts[y].a);
  for (const i of ranges) {
    const p = parts[i], r = runs.length ? runs[runs.length - 1] : null;
    if (r && p.a - r.b < GAP_READ && Math.max(r.b, p.b) - r.a <= RUN_MAX) { r.b = Math.max(r.b, p.b); r.ids.push(i); }
    else runs.push({ a: p.a, b: p.b, ids: [i] });
  }
  const fill = (r, u8) => {
    for (const k of r.ids) {
      const q = parts[k], t0 = td.decode(u8.subarray(q.a - r.a, q.b - r.a)), t = q.s ? sanitizeMarkup(t0) : t0;
      out[k] = t;
      if (q.b - q.a <= CACHE_ITEM) {
        const old = cache.get(q.a);
        if (old) { cache.delete(q.a); rc.bytes -= 2 * old.t.length + 80; }
        cache.set(q.a, { b: q.b, s: q.s, t }); rc.bytes += 2 * t.length + 80;
      }
    }
  };
  let rd = null;
  if (runs.length > STREAM_RUNS) { try { rd = file.slice(runs[0].a, runs[runs.length - 1].b).stream().getReader({ mode: 'byob' }); } catch (e) { rd = null; } }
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
        if (stale && stale()) return null;
        if (r.b - r.a > buf.byteLength) { fill(r, new Uint8Array(await file.slice(r.a, r.b).arrayBuffer())); continue; } // one huge shape
        while (start + len <= r.a && !eof) { start += len; len = 0; await more(); } // skip the gap
        if (r.a > start) { new Uint8Array(buf).copyWithin(0, r.a - start, len); len -= r.a - start; start = r.a; }
        while (len < r.b - r.a && !eof) await more();
        fill(r, new Uint8Array(buf, 0, Math.min(len, r.b - r.a)));
      }
    } finally { rd.cancel().catch(() => {}); }
  } else {
    for (let k = 0; k < runs.length; k += READ_PAR) {
      if (stale && stale()) return null;
      await Promise.all(runs.slice(k, k + READ_PAR).map(async (r) => fill(r, new Uint8Array(await file.slice(r.a, r.b).arrayBuffer()))));
    }
  }
  for (const [k, v] of cache) { // evict the least recently used
    if (rc.bytes <= CACHE_MAX) break;
    cache.delete(k); rc.bytes -= 2 * v.t.length + 80;
  }
  return out.join('');
}

export const _probe = { materialize, frameRegion, scanCells, scanWide, groupAt, gS, gT, gCS, gCE, gP, buildFrame };

// ---- viewer ----------------------------------------------------------------------
// index in a Worker when possible; if workers are unavailable or fail, index on this thread
function loadIndex(file, hooks) {
  let settle, fail, cancelled = false, worker = null;
  const done = new Promise((res, rej) => { settle = res; fail = rej; });
  const inThread = () => { indexSvgFile(file, hooks).then(settle, fail); };
  try { worker = new Worker(new URL('./svg-paged-worker.mjs?v=f6a65419', import.meta.url), { type: 'module' }); }
  catch { inThread(); return { done, cancel() { cancelled = true; } }; }
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'progress') hooks.progress(m.p);
    else if (m.type === 'snap') { if (hooks.snapshot) hooks.snapshot(m.s); }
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
  // the last finished frame (pixels + the view it was drawn for): shown transformed while the next frame renders
  let snap = null, snapState = null;
  const rc = newRangeCache();
  const cleanup = () => {
    if (closed) return;
    closed = true; generation++;
    cancelLoad(); observer?.disconnect(); off?.(); cancelAnimationFrame(raf);
    canvas.remove(); status.remove(); ix = null; snap = null; snapState = null; rc.cache.clear();
  };
  // density overview while indexing continues: one mark per 1/64 of the drawing
  function paintOverview(s) {
    if (closed || ix) return;
    const { w, h, d } = host.size(canvas);
    const sc = .95 * Math.min(w / s.W, h / s.H), ox = (w - s.W * sc) / 2, oy = (h - s.H * sc) / 2;
    ctx.setTransform(d, 0, 0, d, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    const v = s.view, cw = (s.X1 - s.X0) * v.sx * sc / 64, chh = (s.Y1 - s.Y0) * v.sy * sc / 64;
    const px0 = ox + sc * (v.sx * (s.X0 - v.vx) + v.tx), py0 = oy + sc * (v.sy * (s.Y0 - v.vy) + v.ty);
    let max = 0;
    for (let i = 0; i < 4096; i++) if (s.dens[i] > max) max = s.dens[i];
    if (!max) return;
    const lm = Math.log(1 + max);
    ctx.fillStyle = '#6b7a90';
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
      const c = s.dens[j * 64 + i];
      if (!c) continue;
      ctx.globalAlpha = 0.12 + 0.73 * Math.log(1 + c) / lm;
      ctx.fillRect(px0 + i * cw, py0 + j * chh, cw + 0.5, chh + 0.5);
    }
    ctx.globalAlpha = 1;
  }
  function paintPreview() {
    const { w, h, d } = host.size(canvas);
    ctx.setTransform(d, 0, 0, d, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    if (!snap || !snapState || snapState.cw !== canvas.width || snapState.ch !== canvas.height) return;
    const f = scale / snapState.scale;
    if (f > 64 || f < 1 / 64) return;
    ctx.drawImage(snap, x - snapState.x * f, y - snapState.y * f, w * f, h * f);
  }
  function draw() {
    if (closed || !ix) return;
    cancelAnimationFrame(raf);
    const ticket = ++generation;
    raf = requestAnimationFrame(() => { if (!closed && ticket === generation) { if (snap) paintPreview(); render(ticket); } });
  }
  async function render(ticket) {
    const stale = () => closed || ticket !== generation;
    delete canvas.dataset.hmpSaveAsReady;
    const { w, h, d } = host.size(canvas);
    const st = { x, y, scale, cw: canvas.width, ch: canvas.height };
    const fr = buildFrame(ix, st.cw, st.ch, x, y, scale, w, h);
    const text = await materialize(file, fr.parts, rc, stale);
    if (text === null || stale()) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    let img = null, bmp = null;
    try {
      img = new Image();
      img.src = url;
      await img.decode();
      if (closed) return;
      try { bmp = await createImageBitmap(img); } catch { bmp = null; }
      if (!snap) snap = document.createElement('canvas');
      if (snap.width !== st.cw) snap.width = st.cw;
      if (snap.height !== st.ch) snap.height = st.ch;
      const sctx = snap.getContext('2d');
      sctx.setTransform(d, 0, 0, d, 0, 0); sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, w, h);
      sctx.drawImage(bmp || img, 0, 0, w, h);
      snapState = st;
      if (stale()) { paintPreview(); return; } // a newer view was asked for meanwhile: show this frame transformed
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(snap, 0, 0);
      canvas.dataset.hmpSaveAsReady = 'true';
      canvas.dataset.svgCount = String(fr.count);
      status.textContent = `SVG · 2D · ${Math.round(scale * 100)}% · ${fr.count} of ${ix.count} shapes${fr.merge ? ' · merged into ' + fr.marks + ' density marks' : ''}${fr.budget ? ' · detail budget' : ''}${ix.skipped ? ' · ' + ix.skipped + ' unsafe attributes removed' : ''}${ix.preDropped ? ' · ' + ix.preDropped + ' definitions over size limit skipped' : ''} · drag / wheel / double-click fit`;
    } catch (e) {
      if (!closed && !stale()) status.textContent = 'SVG viewport render failed.';
    } finally {
      if (bmp) bmp.close();
      if (img) { img.src = ''; img = null; }
      URL.revokeObjectURL(url);
    }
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
      progress: (p) => { if (!ix) status.textContent = `Indexing SVG… ${Math.round(p * 100)}%`; },
      snapshot: paintOverview,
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
