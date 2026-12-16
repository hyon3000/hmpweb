// Paged SVG viewer for files above 2 MB (used by cad-viewer-dev2.js).
// The file is indexed once in streamed 4 MB windows. Per drawable the index keeps
// a bbox (4 x Float32), byte start/end (2 x Uint32) and a group id (Int32): 28 bytes.
// Groups keep only their start/end tag text; <defs>-like content is kept as a small
// sanitized prelude string. Each view selects the drawables whose bbox meets the
// viewport and builds one Blob from File.slice() ranges, so bulk bytes are read from
// disk by the browser and never copied into JS memory.
// Frames are drawn through <img>, where scripts and network loads never run. Scripts,
// foreignObject, on* attributes and external hrefs are still removed while indexing.

const SVG_NS = 'http://www.w3.org/2000/svg';
const NOT_SVG = 'This SVG file could not be read: it is not a valid SVG drawing.';
const WIN = 4 << 20, MAX_TAG = 64 << 20;
const MAX_FRAME = 5000, MIN_PX = 0.5, MARGIN_PX = 4;
const PRELUDE_MAX = 4 << 20, ID_MAX = 50000;
const UNK = [-Infinity, -Infinity, Infinity, Infinity];
const CONT = new Set(['g', 'a', 'switch', 'svg']);
const ITEMS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'image', 'text', 'use']);
const PRELUDE = new Set(['defs', 'style', 'symbol', 'clippath', 'mask', 'pattern', 'marker', 'lineargradient', 'radialgradient', 'filter', 'metadata', 'title', 'desc', 'font', 'font-face', 'view', 'cursor']);
const DROP = new Set(['script', 'foreignobject']);
const I6 = [1, 0, 0, 1, 0, 0];
const ATTR_RE = /([^\s=\/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const RE_EVENT = /\s+on[\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const RE_EXT = /\s+(?:xlink:)?href\s*=\s*(?:"(?![#\s]|data:)[^"]*"|'(?![#\s]|data:)[^']*')/gi;
const RE_SCRIPT = /<script\b[^>]*\/>|<script\b[\s\S]*?<\/script\s*>/gi;
const RE_FO = /<foreignObject\b[^>]*\/>|<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi;

// ---- small helpers -------------------------------------------------------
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

// ---- growable index ------------------------------------------------------
class Store {
  constructor() {
    this.n = 0; this.cap = 1 << 12;
    this.bx = new Float32Array(4 * this.cap);
    this.a = new Uint32Array(this.cap); this.b = new Uint32Array(this.cap);
    this.c = new Int32Array(this.cap);
  }
  push(box, a, b, c) {
    if (this.n === this.cap) this.grow();
    const k = this.n++, o = 4 * k;
    this.bx[o] = box[0]; this.bx[o + 1] = box[1]; this.bx[o + 2] = box[2]; this.bx[o + 3] = box[3];
    this.a[k] = a; this.b[k] = b; this.c[k] = c;
    return k;
  }
  setBox(k, box) { const o = 4 * k; this.bx[o] = box[0]; this.bx[o + 1] = box[1]; this.bx[o + 2] = box[2]; this.bx[o + 3] = box[3]; }
  grow() {
    const cap = this.cap * 2;
    const bx = new Float32Array(4 * cap); bx.set(this.bx); this.bx = bx;
    const a = new Uint32Array(cap); a.set(this.a); this.a = a;
    const b = new Uint32Array(cap); b.set(this.b); this.b = b;
    const c = new Int32Array(cap); c.set(this.c); this.c = c;
    this.cap = cap;
  }
}
function newState() {
  return {
    root: false, view: null, W: 0, H: 0, store: new Store(), gp: new Int32Array(256), gA: [], gB: [], gClose: [], ng: 0,
    pre: '', preDropped: 0, skipped: 0, ns: '', clip: [0, 0, 1, 1], patch: new Map(), idMap: new Map(), useRef: new Map(), useM: new Map(), indexing: true,
  };
}
// group start tags are kept as file ranges (not substrings: those would pin the decoded window)
function newGroup(st, parent, a, b, close) {
  const g = st.ng++;
  if (g >= st.gp.length) { const bp = new Int32Array(st.gp.length * 2); bp.set(st.gp); st.gp = bp; }
  st.gp[g] = parent; st.gA.push(a); st.gB.push(b); st.gClose.push(close);
  return g;
}
function addItem(st, it, endAbs) {
  const at = it.at, id = at.id, bytes = endAbs - it.s;
  const lb = geomBox(it.key, at, bytes);
  const tm = parseTransform(at.transform);
  const k = st.store.push(lb ? boxOf(mm(it.m, tm), lb) : UNK, it.s, endAbs, it.ctx);
  if (it.tag !== undefined) st.patch.set(k, [it.tag, it.tagEnd]);
  if (it.key === 'use') {
    const href = at.href ?? at['xlink:href'];
    if (href && href[0] === '#') st.useRef.set(k, href.slice(1));
    st.useM.set(k, mm(it.m, mm(tm, [1, 0, 0, 1, numAttr(at.x, 0) || 0, numAttr(at.y, 0) || 0])));
  }
  if (id !== undefined && st.idMap.size < ID_MAX && !st.idMap.has(id)) st.idMap.set(id, { k, lb, tm });
}
function setupRoot(st, at) {
  const vb = parseVB(at.viewBox);
  const W = dimOf(at.width, vb ? vb[2] : 300), H = dimOf(at.height, vb ? vb[3] : 150);
  if (!(W > 0 && H > 0 && Number.isFinite(W) && Number.isFinite(H))) throw Error('This SVG file has no usable width or height.');
  st.W = W; st.H = H; st.view = viewMap(W, H, vb, at.preserveAspectRatio); st.root = true;
  // copied drawables may use prefixes (xlink:, inkscape:...) declared on the original root
  st.ns = Object.keys(at).filter(k => k.startsWith('xmlns:')).map(k => ` ${k}="${at[k]}"`).join('');
}
async function addPre(st, file, a, b) {
  if (st.pre.length + (b - a) > PRELUDE_MAX) { st.preDropped++; return; }
  st.pre += sanitizeMarkup(await file.slice(a, b).text());
}

// ---- indexing (streamed, window by window) -------------------------------
async function buildIndex(file, st, hooks) {
  const size = file.size, td = new TextDecoder('windows-1252');
  let base = 0, S = '';
  const load = async (at, len) => {
    if (!hooks.alive()) throw Error('Viewer closed.');
    const buf = new Uint8Array(await file.slice(at, Math.min(size, at + len)).arrayBuffer());
    S = td.decode(buf); base = at; // windows-1252 keeps one character per byte, so offsets are byte offsets
    hooks.progress(at / size);
  };
  await load(0, WIN);
  const stack = []; let i = 0, skip = 0, inItem = 0;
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
      if (e) {
        if (e.k === 'x') skip--;
        else if (e.k === 'p') { skip--; await addPre(st, file, e.s, absEnd); }
        else if (e.k === 'i') { inItem--; addItem(st, e.it, absEnd); }
      }
      i = end + 1; continue;
    }
    let ne = lt + 1;
    while (ne < end) { const ch = S.charCodeAt(ne); if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 47) break; ne++; }
    const name = S.slice(lt + 1, ne), selfClose = S.charCodeAt(end - 1) === 47, key = localKey(name);
    const top = stack.length ? stack[stack.length - 1] : null;
    if (!top) { // root element (or stray markup after it)
      if (st.root) { i = end + 1; continue; }
      if (key !== 'svg') throw Error(NOT_SVG);
      const at = attrsOf(S, ne, end);
      if (at.xmlns !== SVG_NS) throw Error(NOT_SVG);
      setupRoot(st, at); hooks.root();
      if (!selfClose) stack.push({ k: 'r', ctx: -1, m: I6, s: abs });
      i = end + 1; continue;
    }
    const pc = top.ctx, pm = top.m;
    if (skip > 0) { if (!selfClose) { stack.push({ k: 'x' }); skip++; } i = end + 1; continue; }
    if (DROP.has(key)) { if (!selfClose) { stack.push({ k: 'x' }); skip++; } i = end + 1; continue; }
    if (PRELUDE.has(key)) {
      if (selfClose) await addPre(st, file, abs, absEnd);
      else { stack.push({ k: 'p', s: abs }); skip++; }
      i = end + 1; continue;
    }
    if (inItem > 0) { if (!selfClose) stack.push({ k: 'o', ctx: pc, m: pm }); i = end + 1; continue; }
    if (CONT.has(key)) {
      const at = attrsOf(S, ne, end);
      if (unsafe(at)) st.skipped++; // group tag is stored sanitized below
      if (!selfClose) {
        const m = key === 'svg' ? mm(pm, nestedMatrix(at)) : mm(pm, parseTransform(at.transform));
        const g = newGroup(st, pc, abs, absEnd, '</' + name + '>');
        stack.push({ k: 'c', ctx: g, m });
      }
      i = end + 1; continue;
    }
    if (ITEMS.has(key)) {
      const at = attrsOf(S, ne, end);
      const it = { key, at, ctx: pc, m: pm, s: abs };
      if (unsafe(at)) { st.skipped++; it.tag = sanitizeMarkup(S.slice(lt, end + 1)); it.tagEnd = absEnd; }
      if (selfClose) addItem(st, it, absEnd);
      else { stack.push({ k: 'i', it }); inItem++; }
      i = end + 1; continue;
    }
    if (!selfClose) stack.push({ k: 'o', ctx: pc, m: pm }); // unknown element: transparent
    i = end + 1;
  }
  if (!st.root) throw Error(NOT_SVG);
  // resolve <use> boxes from their targets (target local box and transform)
  for (const [k, id] of st.useRef) {
    const t = st.idMap.get(id);
    if (!t || !t.lb || st.useRef.has(t.k)) continue;
    st.store.setBox(k, boxOf(mm(st.useM.get(k), t.tm), t.lb));
  }
  st.indexing = false;
  hooks.done();
}

// ---- per-view frame ------------------------------------------------------
// Frame parts are strings or {a, b} byte ranges of the file; materialize() reads the ranges
async function materialize(file, parts) {
  const td = new TextDecoder('utf-8'), out = [];
  let i = 0;
  while (i < parts.length) {
    const p = parts[i];
    if (typeof p === 'string') { out.push(p); i++; continue; }
    let j = i, a = p.a, b = p.b;
    while (j + 1 < parts.length && typeof parts[j + 1] !== 'string' && parts[j + 1].a - b < 65536 && Math.max(b, parts[j + 1].b) - a <= 4 << 20) {
      j++; b = Math.max(b, parts[j].b);
    }
    const u8 = new Uint8Array(await file.slice(a, b).arrayBuffer());
    for (let k = i; k <= j; k++) {
      const t = td.decode(u8.subarray(parts[k].a - a, parts[k].b - a));
      out.push(parts[k].s ? sanitizeMarkup(t) : t);
    }
    i = j + 1;
  }
  return out.join('');
}
function buildFrame(st, cw, ch, x, y, scale, w, h) {
  const { sx, sy, tx, ty, vx, vy } = st.view;
  // visible region in drawing (user) units
  const u0 = (-x / scale - tx) / sx + vx, u1 = ((w - x) / scale - tx) / sx + vx;
  const v0 = (-y / scale - ty) / sy + vy, v1 = ((h - y) / scale - ty) / sy + vy;
  const m = MARGIN_PX / (scale * Math.min(sx, sy));
  const qx0 = u0 - m, qx1 = u1 + m, qy0 = v0 - m, qy1 = v1 + m;
  const store = st.store, BX = store.bx, n = store.n, cand = [];
  for (let k = 0; k < n; k++) {
    const o = 4 * k;
    if (BX[o + 2] < qx0 || BX[o] > qx1 || BX[o + 3] < qy0 || BX[o + 1] > qy1) continue;
    if (Math.max((BX[o + 2] - BX[o]) * sx, (BX[o + 3] - BX[o + 1]) * sy) * scale < MIN_PX) continue;
    cand.push(k);
  }
  let list = cand, budget = false;
  if (cand.length > MAX_FRAME) {
    budget = true;
    const step = Math.ceil(cand.length / MAX_FRAME);
    list = [];
    for (let j = 0; j < cand.length; j += step) list.push(cand[j]);
  }
  const parts = [`<svg xmlns="${SVG_NS}"${st.ns} width="${cw}" height="${ch}" viewBox="${u0} ${v0} ${u1 - u0} ${v1 - v0}" preserveAspectRatio="none">`];
  if (st.pre) parts.push(st.pre);
  // <use> targets that are drawables outside <defs> are emitted once in a <defs> block
  const need = new Set(), work = [];
  for (const k of list) if (st.useRef.has(k)) work.push(k);
  while (work.length) {
    const t = st.idMap.get(st.useRef.get(work.pop()));
    if (!t || need.has(t.k)) continue;
    need.add(t.k);
    if (st.useRef.has(t.k)) work.push(t.k);
  }
  if (need.size) {
    parts.push('<defs>');
    for (const k of [...need].sort((p, q) => p - q)) parts.push({ a: store.a[k], b: store.b[k] });
    parts.push('</defs>');
  }
  // the root viewport clips its content (as the whole-document path does): clip to it in drawing units
  const cxr = (0 - tx) / sx + vx, cyr = (0 - ty) / sy + vy;
  parts.push(`<clipPath id="hmpPagedClip"><rect x="${cxr}" y="${cyr}" width="${st.W / sx}" height="${st.H / sy}"/></clipPath><g clip-path="url(#hmpPagedClip)">`);
  // visible drawables in file order, with their ancestor groups opened and closed minimally
  const open = [], chain = [];
  for (const k of list) {
    chain.length = 0;
    for (let g = store.c[k]; g >= 0; g = st.gp[g]) chain.push(g); // leaf ... root
    let common = 0;
    while (common < open.length && common < chain.length && open[common] === chain[chain.length - 1 - common]) common++;
    while (open.length > common) parts.push(st.gClose[open.pop()]);
    for (let j = common; j < chain.length; j++) { const g = chain[chain.length - 1 - j]; parts.push({ a: st.gA[g], b: st.gB[g], s: 1 }); open.push(g); }
    const pt = st.patch.get(k); // unsafe attributes removed from the start tag only
    if (pt) { parts.push(pt[0]); if (pt[1] < store.b[k]) parts.push({ a: pt[1], b: store.b[k] }); }
    else parts.push({ a: store.a[k], b: store.b[k] });
  }
  while (open.length) parts.push(st.gClose[open.pop()]);
  parts.push('</g></svg>');
  return { parts, count: list.length, budget };
}

// ---- viewer --------------------------------------------------------------
export async function mountPagedSvg(file, container, host) {
  const { canvas, status } = host.makeSurface(container, file.name), ctx = canvas.getContext('2d');
  canvas.style.background = '#fff';
  canvas.dataset.svgPaged = '1';
  let observer, off, closed = false, scale = 1, x = 0, y = 0, generation = 0, raf = 0, activeUrl = null, lastDraw = 0;
  const st = newState();
  const cleanup = () => {
    closed = true; generation++;
    observer?.disconnect(); off?.(); cancelAnimationFrame(raf);
    if (activeUrl) URL.revokeObjectURL(activeUrl);
    canvas.remove(); status.remove();
  };
  function draw() {
    if (closed || !st.root) return;
    cancelAnimationFrame(raf);
    const ticket = ++generation;
    raf = requestAnimationFrame(async () => {
      if (closed || ticket !== generation) return;
      delete canvas.dataset.hmpSaveAsReady;
      const { w, h, d } = host.size(canvas);
      const fr = buildFrame(st, canvas.width, canvas.height, x, y, scale, w, h);
      const text = await materialize(file, fr.parts);
      if (closed || ticket !== generation) return;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      const u = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      activeUrl = u;
      const img = new Image(); img.src = u;
      try {
        await img.decode();
        if (closed || ticket !== generation) return;
        ctx.setTransform(d, 0, 0, d, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
        canvas.dataset.hmpSaveAsReady = 'true';
        canvas.dataset.svgCount = String(fr.count);
        status.textContent = `SVG · 2D · ${Math.round(scale * 100)}% · ${fr.count} of ${st.store.n} shapes${fr.budget ? ' · detail budget' : ''}${st.indexing ? ' · indexing…' : ''}${st.skipped ? ' · ' + st.skipped + ' unsafe attributes removed' : ''}${st.preDropped ? ' · ' + st.preDropped + ' definitions over size limit skipped' : ''} · drag / wheel / double-click fit`;
      } catch (e) {
        if (!closed && ticket === generation) status.textContent = 'SVG viewport render failed.';
      } finally {
        URL.revokeObjectURL(u);
        if (activeUrl === u) activeUrl = null;
      }
    });
  }
  function fit() {
    const { w, h } = host.size(canvas);
    scale = .95 * Math.min(w / st.W, h / st.H);
    x = (w - st.W * scale) / 2; y = (h - st.H * scale) / 2;
    draw();
  }
  try {
    await buildIndex(file, st, {
      alive: () => !closed && container.isConnected,
      root() {
        if (closed) return;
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
      },
      progress(p) {
        status.textContent = `Indexing SVG… ${Math.round(p * 100)}%`;
        const now = performance.now();
        if (now - lastDraw > 1000) { lastDraw = now; draw(); } // each frame costs decode memory: keep progressive frames rare
      },
      done() { draw(); },
    });
    return cleanup;
  } catch (e) {
    cleanup();
    throw e;
  }
}
