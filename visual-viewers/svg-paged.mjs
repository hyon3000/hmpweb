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
const CONT = new Set(['g', 'a', 'switch', 'svg']);
const ITEMS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'image', 'text', 'use']);
const PRELUDE = new Set(['defs', 'style', 'symbol', 'clippath', 'mask', 'pattern', 'marker', 'lineargradient', 'radialgradient', 'filter', 'metadata', 'title', 'desc', 'font', 'font-face', 'view', 'cursor']);
const DROP = new Set(['script', 'foreignobject']);
const I6 = [1, 0, 0, 1, 0, 0];
const UNK = [-Infinity, -Infinity, Infinity, Infinity];
const SKIP = { k: 's', m: I6, g: -1, w: false, s: 0, it: null, own: -1 };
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
function parseTransform(s) {
  let m = I6;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let k;
  while ((k = re.exec(s))) {
    const a = k[2].trim().split(/[\s,]+/).map(Number);
    let t = null;
    switch (k[1]) {
      case 'matrix': if (a.length === 6) t = a; break;
      case 'translate': t = [1, 0, 0, 1, a[0], a[1] ?? 0]; break;
      case 'scale': t = [a[0], 0, 0, a[1] ?? a[0], 0, 0]; break;
      case 'rotate': {
        const r = a[0] * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
        t = [c, sn, -sn, c, 0, 0];
        if (a.length > 2) t = mm(mm([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX': t = [1, 0, Math.tan(a[0] * Math.PI / 180), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan(a[0] * Math.PI / 180), 0, 1, 0, 0]; break;
    }
    if (t && t.every(Number.isFinite)) m = mm(m, t);
  }
  return m;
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
function localKey(name) {
  const c = name.indexOf(':');
  return (c < 0 ? name : name.slice(c + 1)).toLowerCase();
}
function attrsOf(S, a, b) {
  const at = Object.create(null), t = S.slice(a, b);
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(t))) at[m[1]] = m[2] !== undefined ? m[2] : m[3];
  return at;
}
function unsafe(at) {
  for (const k in at) {
    if (/^on/i.test(k)) return true;
    if (/(^|:)href$/i.test(k)) {
      const v = at[k].trim();
      if (!(v[0] === '#' || /^data:/i.test(v))) return true;
    }
  }
  return false;
}
function sanitizeMarkup(t) {
  return t.replace(RE_SCRIPT, '').replace(RE_FO, '').replace(RE_EVENT, '').replace(RE_EXT, '');
}
// index of the '>' that ends the tag starting at S[lt] (quote-aware), or -1
function tagEnd(S, lt) {
  let q = 0;
  for (let j = lt + 1; j < S.length; j++) {
    const c = S.charCodeAt(j);
    if (q) { if (c === q) q = 0; }
    else if (c === 34 || c === 39) q = c;
    else if (c === 62) return j;
  }
  return -1;
}

// ---- geometry ------------------------------------------------------------
function pathBox(d) {
  if (!d) return null;
  const L = d.length;
  let p = 0, any = false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  const sep = () => { while (p < L) { const c = d.charCodeAt(p); if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) p++; else break; } };
  const num = () => { sep(); const v = numAt(d, p); if (Number.isNaN(v)) throw 0; p = NUM_END; return v; };
  const flag = () => { sep(); const c = d[p]; if (c !== '0' && c !== '1') throw 0; p++; };
  let cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, qx = 0, qy = 0, prev = '';
  try {
    for (;;) {
      sep(); if (p >= L) break;
      const ch = d[p];
      if (/[a-zA-Z]/.test(ch)) {
        cmd = ch; p++;
        if (cmd === 'Z' || cmd === 'z') { cx = sx; cy = sy; prev = ''; add(cx, cy); any = true; continue; }
      } else if (!cmd) return null;
      const up = cmd.toUpperCase(), rel = cmd !== up, ox = rel ? cx : 0, oy = rel ? cy : 0;
      if (up === 'M') { const x = num() + ox, y = num() + oy; cx = sx = x; cy = sy = y; add(x, y); cmd = rel ? 'l' : 'L'; prev = ''; }
      else if (up === 'L') { const x = num() + ox, y = num() + oy; cx = x; cy = y; add(x, y); prev = ''; }
      else if (up === 'H') { cx = num() + ox; add(cx, cy); prev = ''; }
      else if (up === 'V') { cy = num() + oy; add(cx, cy); prev = ''; }
      else if (up === 'C' || up === 'S') {
        let ax, ay;
        if (up === 'C') { ax = num() + ox; ay = num() + oy; }
        else { ax = prev === 'C' ? 2 * cx - qx : cx; ay = prev === 'C' ? 2 * cy - qy : cy; }
        const bx = num() + ox, by = num() + oy, x = num() + ox, y = num() + oy;
        add(ax, ay); add(bx, by); add(x, y); qx = bx; qy = by; cx = x; cy = y; prev = 'C';
      }
      else if (up === 'Q' || up === 'T') {
        let ax, ay;
        if (up === 'Q') { ax = num() + ox; ay = num() + oy; }
        else { ax = prev === 'Q' ? 2 * cx - qx : cx; ay = prev === 'Q' ? 2 * cy - qy : cy; }
        const x = num() + ox, y = num() + oy;
        add(ax, ay); add(x, y); qx = ax; qy = ay; cx = x; cy = y; prev = 'Q';
      }
      else if (up === 'A') {
        const rx = Math.abs(num()), ry = Math.abs(num());
        num(); flag(); flag();
        const x = num() + ox, y = num() + oy;
        const R = 4 * Math.max(rx, ry, Math.hypot(x - cx, y - cy)); // conservative arc bound
        add(cx - R, cy - R); add(cx + R, cy + R); add(x - R, y - R); add(x + R, y + R);
        cx = x; cy = y; prev = '';
      }
      else return null;
      any = true;
    }
  } catch (e) { return null; }
  return any && x0 <= x1 ? [x0, y0, x1, y1] : null;
}
// Number at s[p] without allocating (path data is the bulk of a CAD SVG). Sets NUM_END; NaN if none.
let NUM_END = 0;
function numAt(s, p) {
  const L = s.length; let i = p, c = s.charCodeAt(i), neg = false, v = 0, digits = 0;
  if (c === 43 || c === 45) { neg = c === 45; i++; }
  while (i < L) { c = s.charCodeAt(i); if (c < 48 || c > 57) break; v = v * 10 + (c - 48); i++; digits++; }
  if (i < L && s.charCodeAt(i) === 46) {
    i++; let f = 0.1;
    while (i < L) { c = s.charCodeAt(i); if (c < 48 || c > 57) break; v += (c - 48) * f; f *= 0.1; i++; digits++; }
  }
  if (!digits) { NUM_END = p; return NaN; }
  if (i < L && (s.charCodeAt(i) | 32) === 101) {
    let j = i + 1, eneg = false, e = 0, ed = 0;
    c = s.charCodeAt(j); if (c === 43 || c === 45) { eneg = c === 45; j++; }
    while (j < L) { c = s.charCodeAt(j); if (c < 48 || c > 57) break; e = e * 10 + (c - 48); j++; ed++; }
    if (ed) { v *= Math.pow(10, eneg ? -e : e); i = j; }
  }
  NUM_END = i;
  return neg ? -v : v;
}
// bbox in the element's own user space (before its transform attribute), or null if unknown
function geomBox(key, at, bytes) {
  let b = null;
  switch (key) {
    case 'rect': case 'image': {
      const x = numAttr(at.x, 0), y = numAttr(at.y, 0), w = numAttr(at.width, 0), h = numAttr(at.height, 0);
      b = [x, y, x + w, y + h]; break;
    }
    case 'circle': {
      const cx = numAttr(at.cx, 0), cy = numAttr(at.cy, 0), r = numAttr(at.r, 0);
      b = [cx - r, cy - r, cx + r, cy + r]; break;
    }
    case 'ellipse': {
      const cx = numAttr(at.cx, 0), cy = numAttr(at.cy, 0), rx = numAttr(at.rx, 0), ry = numAttr(at.ry, 0);
      b = [cx - rx, cy - ry, cx + rx, cy + ry]; break;
    }
    case 'line': {
      const x1 = numAttr(at.x1, 0), y1 = numAttr(at.y1, 0), x2 = numAttr(at.x2, 0), y2 = numAttr(at.y2, 0);
      b = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]; break;
    }
    case 'polyline': case 'polygon': {
      const pts = at.points || '';
      let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity, q = 0, n = 0;
      for (;;) {
        while (q < pts.length && /[\s,]/.test(pts[q])) q++;
        if (q >= pts.length) break;
        const x = numAt(pts, q); if (Number.isNaN(x)) break;
        q = NUM_END; while (q < pts.length && /[\s,]/.test(pts[q])) q++;
        const y = numAt(pts, q); if (Number.isNaN(y)) break;
        q = NUM_END; n++;
        if (x < a0) a0 = x; if (x > a1) a1 = x; if (y < b0) b0 = y; if (y > b1) b1 = y;
      }
      if (n) b = [a0, b0, a1, b1];
      break;
    }
    case 'path': b = pathBox(at.d); break;
    case 'text': {
      // conservative: content length is bounded by the element's byte length
      const x = numAttr(at.x, 0), y = numAttr(at.y, 0);
      const fs = Math.abs(numAttr(at['font-size'], 16)) || 16;
      const w = Math.min(bytes, 2000) * fs * 0.6;
      b = [x - w, y - 2 * fs, x + w, y + 2 * fs]; break;
    }
  }
  return b && b.every(Number.isFinite) ? b : null;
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
function cssTransform(at) { return at.style !== undefined && /transform/i.test(at.style); }
function copyStr(s) { // a fresh string: a substring would keep the whole decoded window alive
  if (s.length > 8192) return s;
  const codes = new Array(s.length);
  for (let i = 0; i < s.length; i++) codes[i] = s.charCodeAt(i);
  return String.fromCharCode.apply(null, codes);
}
function registerId(ix, id, val) {
  if (ix.idMap.size < ID_MAX && !ix.idMap.has(id)) ix.idMap.set(copyStr(id), val);
}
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
function addItem(ix, it, endAbs) {
  const at = it.at, e = addEntry(ix, it.s, endAbs);
  if (it.tag !== null) ix.patch.set(e, [it.tag, it.tagEnd]);
  if (it.key === 'use') {
    const href = at.href ?? at['xlink:href'];
    const useM = mm(it.m, mm(parseTransform(at.transform), [1, 0, 0, 1, numAttr(at.x, 0) || 0, numAttr(at.y, 0) || 0]));
    const w = numAttr(at.width, NaN), h = numAttr(at.height, NaN);
    if (it.w || !(href && href[0] === '#')) place(ix, e, null);
    else {
      const t = ix.idMap.get(href.slice(1));
      if (t) resolveUse(ix, e, useM, t, w, h);
      else ix.pending.push({ e, useM, id: copyStr(href.slice(1)), w, h }); // target may come later
    }
    if (at.id !== undefined) registerId(ix, at.id, { k: e, lb: null, tm: I6, sym: false });
    return;
  }
  const lb = geomBox(it.key, at, endAbs - it.s);
  place(ix, e, !it.w && lb ? boxOf(mm(it.m, parseTransform(at.transform)), lb) : null);
  if (at.id !== undefined) registerId(ix, at.id, { k: e, lb, tm: parseTransform(at.transform), sym: false });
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

export async function indexSvgFile(file, hooks = {}) {
  const ix = {
    W: 0, H: 0, ns: '', view: null, X0: 0, X1: 1, Y0: 0, Y1: 1, qx: 1, qy: 1, root: false,
    n: 0, A: [], B: [], N: [], Q: [], FB: [], ng: 0, GS: [], GT: [], GCS: [], GCE: [], GP: [],
    nw: 0, WB: [], WE: [], pre: '', preDropped: 0, skipped: 0,
    idMap: new Map(), pending: [], useT: new Map(), patch: new Map(),
    G: 1, gb: 0, sh: 16, maxSpan: 0, heads: null, cnt: null, pyr: [],
  };
  const alive = hooks.alive || (() => true), progress = hooks.progress || (() => {});
  const size = file.size, td = new TextDecoder('windows-1252');
  let base = 0, S = '';
  const load = async (at, len) => {
    if (!alive()) throw Error('Viewer closed.');
    const buf = new Uint8Array(await file.slice(at, Math.min(size, at + len)).arrayBuffer());
    S = td.decode(buf); base = at; // windows-1252 keeps one character per byte, so offsets are byte offsets
    progress(at / size);
  };
  await load(0, WIN);
  const stack = [];
  let i = 0, itemDepth = 0, defDepth = 0;
  for (;;) {
    const lt = S.indexOf('<', i);
    if (lt < 0) { if (base + S.length >= size) break; await load(base + S.length, WIN); i = 0; continue; }
    const c1 = S.charCodeAt(lt + 1);
    let end;
    if (S.startsWith('<!--', lt)) { const j = S.indexOf('-->', lt + 4); end = j < 0 ? -1 : j + 2; }
    else if (S.startsWith('<![CDATA[', lt)) { const j = S.indexOf(']]>', lt); end = j < 0 ? -1 : j + 2; }
    else if (c1 === 63) { const j = S.indexOf('?>', lt + 2); end = j < 0 ? -1 : j + 1; }
    else end = tagEnd(S, lt);
    if (end < 0) {
      if (base + S.length >= size) break;
      if (lt === 0 && S.length >= MAX_TAG) throw Error('This SVG file has a tag too large to read.');
      await load(base + lt, Math.min(MAX_TAG, Math.max(WIN, 2 * (S.length - lt))));
      i = 0; continue;
    }
    if (c1 === 33 || c1 === 63) { i = end + 1; continue; } // comments, CDATA, doctype, PIs
    const abs = base + lt, absEnd = base + end + 1;
    if (c1 === 47) { // end tag
      const e = stack.pop();
      if (e !== undefined) {
        if (e.k === 'c') setClose(ix, e.own, abs, absEnd);
        else if (e.k === 'p') { defDepth--; await addPre(ix, file, e.s, absEnd); }
        else if (e.k === 'x') defDepth--;
        else if (e.k === 'i') { itemDepth--; addItem(ix, e.it, absEnd); }
      }
      i = end + 1; continue;
    }
    let ne = lt + 1;
    while (ne < end) { const ch = S.charCodeAt(ne); if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 47) break; ne++; }
    const name = S.slice(lt + 1, ne), selfClose = S.charCodeAt(end - 1) === 47, key = localKey(name);
    const top = stack.length ? stack[stack.length - 1] : null;
    if (!top) { // root element (or stray markup after it)
      if (ix.root) { i = end + 1; continue; }
      if (key !== 'svg') throw Error(NOT_SVG);
      const at = attrsOf(S, ne, end);
      if (at.xmlns !== SVG_NS) throw Error(NOT_SVG);
      setupRoot(ix, at);
      if (!selfClose) stack.push({ k: 'r', m: I6, g: -1, w: false, s: abs, it: null, own: -1 });
      i = end + 1; continue;
    }
    if (top.k === 's') { if (!selfClose) stack.push(SKIP); i = end + 1; continue; }
    if (DROP.has(key)) { if (!selfClose) stack.push(SKIP); i = end + 1; continue; }
    const pm = top.m, pg = top.g, pw = top.w;
    if (defDepth > 0) { // inside <defs>-like content: nothing is drawn here, ids are kept for <use>
      const at = attrsOf(S, ne, end);
      if (at.id !== undefined) registerId(ix, at.id, { k: -1, lb: ITEMS.has(key) ? geomBox(key, at, absEnd - abs) : null, tm: parseTransform(at.transform), sym: key === 'symbol' });
      if (!selfClose) { stack.push({ k: 'x', m: I6, g: -1, w: false, s: abs, it: null, own: -1 }); defDepth++; }
      i = end + 1; continue;
    }
    if (PRELUDE.has(key)) {
      const at = attrsOf(S, ne, end);
      if (at.id !== undefined) registerId(ix, at.id, { k: -1, lb: null, tm: I6, sym: key === 'symbol' });
      if (selfClose) await addPre(ix, file, abs, absEnd);
      else { stack.push({ k: 'p', m: I6, g: -1, w: false, s: abs, it: null, own: -1 }); defDepth++; }
      i = end + 1; continue;
    }
    if (itemDepth > 0) { // children of an item (text spans, titles) are part of the item's bytes
      if (!selfClose) stack.push({ k: 'o', m: pm, g: pg, w: pw, s: abs, it: null, own: -1 });
      i = end + 1; continue;
    }
    if (CONT.has(key)) {
      const at = attrsOf(S, ne, end);
      if (unsafe(at)) ix.skipped++; // the group start tag is sanitized when a frame is built
      if (!selfClose) {
        const m = key === 'svg' ? mm(pm, nestedMatrix(at)) : mm(pm, parseTransform(at.transform));
        const own = addGroup(ix, abs, absEnd, pg);
        stack.push({ k: 'c', m, g: own, w: pw || cssTransform(at), s: abs, it: null, own });
      }
      i = end + 1; continue;
    }
    if (ITEMS.has(key)) {
      const at = attrsOf(S, ne, end);
      const it = { key, at, m: pm, g: pg, w: pw || cssTransform(at), s: abs, tag: null, tagEnd: absEnd };
      if (unsafe(at)) { ix.skipped++; it.tag = sanitizeMarkup(S.slice(lt, end + 1)); }
      if (selfClose) addItem(ix, it, absEnd);
      else { stack.push({ k: 'i', m: pm, g: pg, w: pw, s: abs, it, own: -1 }); itemDepth++; }
      i = end + 1; continue;
    }
    if (!selfClose) stack.push({ k: 'o', m: pm, g: pg, w: pw, s: abs, it: null, own: -1 }); // unknown: transparent
    i = end + 1;
  }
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
  if (pt) { parts.push({ a: 0, b: 0, t: pt[0] }); if (pt[1] < b) parts.push({ a: pt[1], b, s: 1 }); }
  else parts.push({ a: cA(ix, e), b, s: 1 });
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
    for (let j = common; j < chain.length; j++) { const g = chain[j]; parts.push({ a: gS(ix, g), b: gT(ix, g), s: 1 }); open.push(g); }
    emitItem(ix, parts, e);
  }
  while (open.length) parts.push(closeOf(ix, open.pop()));
  parts.push('</g></svg>');
  return { parts, count: sel.length, total, budget: step > 1, marks, merge: R.merge, cellPx: R.cellPx };
}
// read the byte ranges of a frame from the File (coalesced) and join them into one string
async function materialize(file, parts) {
  const td = new TextDecoder('utf-8'), out = [];
  let i = 0;
  while (i < parts.length) {
    const p = parts[i];
    if (typeof p === 'string') { out.push(p); i++; continue; }
    if (p.t !== undefined) { out.push(p.t); i++; continue; }
    let j = i, a = p.a, b = p.b;
    while (j + 1 < parts.length && typeof parts[j + 1] !== 'string' && parts[j + 1].t === undefined && parts[j + 1].a - b < 65536 && Math.max(b, parts[j + 1].b) - a <= 4 << 20) {
      j++; b = Math.max(b, parts[j].b);
    }
    const u8 = new Uint8Array(await file.slice(a, b).arrayBuffer());
    for (let k = i; k <= j; k++) {
      const q = parts[k];
      if (typeof q === 'string') { out.push(q); continue; }
      const t = td.decode(u8.subarray(q.a - a, q.b - a));
      out.push(q.s ? sanitizeMarkup(t) : t);
    }
    i = j + 1;
  }
  return out.join('');
}

export const _probe = { frameRegion, scanCells, scanWide, groupAt, cA, cB, gS, gT, gCS, gCE, gP, buildFrame, materialize };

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
