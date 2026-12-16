// HMP legacy Adobe Illustrator (.ai) and EPS viewer: PostScript-subset drawings (Illustrator 3-8, EPS,
// and PostScript-headed Illustrator files). The file is streamed in 256 KiB slices into a small chunk index
// (byte range, bounding box and graphics-state snapshot per chunk). Drawing re-reads only the chunks that
// touch the visible tiles, so memory does not grow with the number of objects.
const SLICE = 256 * 1024;
const CHUNK_TARGET = 128 * 1024;
const TOKEN_MAX = 256;
const STR_MAX = 4096;
const COM_MAX = 512;
const MAX_STACK = 4096;
const TILE_CSS = 256;
const MAX_TILES = 64;
const OPS_CACHE = 12;
const ARR = Object.freeze({ mark: '[' });
const ESC = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
const RE_BEGIN = /^%+(?:AI\d*_)?(?:Begin(\w+)|(\w+?)Begin)\b/;
const RE_BBOX = /^%%BoundingBox:\s*([-+.\d]+)\s+([-+.\d]+)\s+([-+.\d]+)\s+([-+.\d]+)/;
// Data blocks (pictures, gradients, patterns, fonts, prologue and setup) are skipped up to their End marker.
const SKIP = new Set(['Data', 'Preview', 'Prolog', 'Setup', 'Resource', 'Document', 'Raster', 'Gradient', 'Pattern',
  'Image', 'Thumbnail', 'Blend', 'Mesh', 'Sample', 'PrivateData', 'Bitmap', 'Graphic', 'Script', 'Font']);
const RASTER = new Set(['Raster', 'Image', 'Thumbnail', 'Bitmap']);
const GRADIENT = new Set(['Gradient', 'Pattern', 'Blend', 'Mesh']);
const CAPS = ['butt', 'round', 'square'];
const JOINS = ['miter', 'round', 'bevel'];
const OPS = ['m', 'l', 'c', 'v', 'y', 'h', 'H', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's', 'n', 'W', 'W*', 'q', 'Q',
  'cm', 'w', 'J', 'j', 'M', 'd', 'g', 'G', 'k', 'K', 'rg', 'RG', 'Lb', 'Ln', 'u', 'U', 'BT', 'ET', 'Tf', 'Tm', 'Td',
  'TD', 'Tx', 'Tj', 'TJ', 'TO', 'Tp'];
const O = Object.fromEntries(OPS.map((s, i) => [s, i + 1]));
const pk = s => { let v = s.length << 24; for (let i = 0; i < s.length; i++) v |= s.charCodeAt(i) << (16 - 8 * i); return v; };
const OPCODE = new Map(OPS.map((s, i) => [pk(s), i + 1]));
const IDENT = () => [1, 0, 0, 1, 0, 0];

export const AI_MSG = {
  notAi: 'This file could not be read as an Illustrator (.ai) drawing. Re-save it from Illustrator as PDF or SVG and open that copy.',
  previewOnly: 'This EPS file has only a small picture preview, which HMP cannot show. Save it again as PDF or SVG and open that copy.',
  privateOnly: 'This Illustrator file was saved without a preview that HMP can show. Re-save it in Illustrator with PDF Compatible File turned on.',
  empty: 'This file has no drawing that HMP can show.',
  failed: 'This Illustrator file could not be displayed here. Re-save it from Illustrator as PDF and open that copy.',
};
function friendly(msg) { const e = new Error(msg); e.hmpFriendly = true; return e; }
const tick = () => new Promise(r => setTimeout(r, 0));
function latin1(u, a = 0, b = u.length) { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(u[i]); return s; }
function fin(v) { return typeof v === 'number' && Number.isFinite(v); }
function cssFamily(name) {
  const n = (name || '').toLowerCase();
  if (/courier|mono|consol/.test(n)) return 'monospace';
  if (/times|georgia|garamond|serif|cambria|minion|book|palat/.test(n) && !/sans/.test(n)) return 'serif';
  return 'sans-serif';
}
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const css = (r, g, b) => `rgb(${Math.round(clamp01(r) * 255)},${Math.round(clamp01(g) * 255)},${Math.round(clamp01(b) * 255)})`;
const grayCss = v => { const g = clamp01(v); return css(g, g, g); };
const cmykCss = (c, m, y, k) => { c = clamp01(c); m = clamp01(m); y = clamp01(y); k = clamp01(k); return css((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)); };
function mul(M, C) {
  return [M[0] * C[0] + M[1] * C[2], M[0] * C[1] + M[1] * C[3], M[2] * C[0] + M[3] * C[2], M[2] * C[1] + M[3] * C[3],
    M[4] * C[0] + M[5] * C[2] + C[4], M[4] * C[1] + M[5] * C[3] + C[5]];
}
function parseNum(t, n) {
  if (n === 0) return NaN;
  let i = 0, neg = false;
  if (t[0] === 45 || t[0] === 43) { neg = t[0] === 45; i = 1; }
  let v = 0, fr = 0, fd = 0, digits = 0, frac = false;
  for (; i < n; i++) {
    const c = t[i];
    if (c >= 48 && c <= 57) { if (frac) { fr = fr * 10 + (c - 48); fd++; } else v = v * 10 + (c - 48); digits++; }
    else if (c === 46 && !frac) frac = true;
    else break;
  }
  if (i < n) { const x = Number(latin1(t, 0, n)); return Number.isFinite(x) ? x : NaN; }
  if (digits === 0) return NaN;
  const r = v + (fd ? fr / Math.pow(10, fd) : 0);
  return neg ? -r : r;
}
function keyOf(t, n) { let v = n << 24; if (n > 0) v |= t[0] << 16; if (n > 1) v |= t[1] << 8; if (n > 2) v |= t[2]; return v; }
const hit = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

// Streaming scanner for the PostScript subset used by Illustrator 3-8 and EPS. The same code runs in
// index mode (sink records chunk bounds) and render mode (sink records draw operations for one chunk).
class PsScan {
  constructor(sink, st) {
    this.sink = sink;
    this.gs = st.gs;
    this.gstack = st.gstack.slice();
    this.layerHidden = !!st.layerHidden;
    this.stk = [];
    this.tok = new Uint8Array(TOKEN_MAX); this.tokLen = 0; this.tokOver = false;
    this.inStr = false; this.sDepth = 0; this.sBuf = new Uint8Array(STR_MAX); this.sLen = 0; this.sEsc = 0; this.sOct = 0; this.sOctN = 0;
    this.inHex = false; this.brace = 0;
    this.inCom = false; this.com = new Uint8Array(COM_MAX); this.comLen = 0;
    this.skipEnd = null; this.skipBytes = 0; this.lineStart = true;
    this.path = new Float32Array(512); this.plen = 0;
    this.ux = 0; this.uy = 0; this.sux = 0; this.suy = 0;
    this.bx0 = Infinity; this.by0 = Infinity; this.bx1 = -Infinity; this.by1 = -Infinity;
    this.pendClip = 0;
    this.lineHook = null;
  }
  snapshot() { return { gs: this.gs, gstack: this.gstack.slice(), layerHidden: this.layerHidden }; }
  clean() {
    return this.stk.length === 0 && this.plen === 0 && this.pendClip === 0 && this.brace === 0 && !this.inStr && !this.inHex &&
      this.skipEnd === null && this.skipBytes === 0 && !this.inCom && this.tokLen === 0 && !this.tokOver;
  }
  scale() { const m = this.gs.ctm; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; }
  feed(u, base) {
    const n = u.length;
    for (let i = 0; i < n; i++) {
      const c = u[i];
      if (this.inCom) {
        if (c === 10 || c === 13) {
          this.inCom = false; this.comDone(); this.lineStart = true;
          if (this.lineHook) this.lineHook(this, base + i + 1);
        } else if (this.comLen < COM_MAX) this.com[this.comLen++] = c;
        continue;
      }
      if (this.skipBytes > 0) { this.skipBytes--; continue; }
      if (this.inStr) { this.strByte(c); continue; }
      if (this.inHex) { if (c === 62) this.inHex = false; continue; }
      if (this.skipEnd !== null) {
        if (c === 10 || c === 13) this.lineStart = true;
        else { if (c === 37 && this.lineStart) { this.inCom = true; this.com[0] = c; this.comLen = 1; } this.lineStart = false; }
        continue;
      }
      if (this.brace > 0) {
        if (c === 123) this.brace++;
        else if (c === 125) this.brace--;
        else if (c === 40) { this.inStr = true; this.sDepth = 1; this.sLen = 0; this.sEsc = 0; }
        else if (c === 37) { this.inCom = true; this.com[0] = c; this.comLen = 1; }
        continue;
      }
      if (c === 10 || c === 13 || c === 32 || c === 9 || c === 12 || c === 0) {
        if (this.tokLen || this.tokOver) this.flushTok();
        if (c === 10 || c === 13) { this.lineStart = true; if (this.lineHook) this.lineHook(this, base + i + 1); }
        continue;
      }
      this.lineStart = false;
      switch (c) {
        case 37: if (this.tokLen || this.tokOver) this.flushTok(); this.inCom = true; this.com[0] = c; this.comLen = 1; break;
        case 40: if (this.tokLen || this.tokOver) this.flushTok(); this.inStr = true; this.sDepth = 1; this.sLen = 0; this.sEsc = 0; break;
        case 60: if (this.tokLen || this.tokOver) this.flushTok(); if (i + 1 < n && u[i + 1] === 60) i++; else this.inHex = true; break;
        case 62: if (this.tokLen || this.tokOver) this.flushTok(); if (i + 1 < n && u[i + 1] === 62) i++; break;
        case 91: if (this.tokLen || this.tokOver) this.flushTok(); this.stk.push(ARR); break;
        case 93: if (this.tokLen || this.tokOver) this.flushTok(); this.closeArr(); break;
        case 123: if (this.tokLen || this.tokOver) this.flushTok(); this.brace = 1; break;
        case 125: case 41: if (this.tokLen || this.tokOver) this.flushTok(); break;
        case 47: if (this.tokLen || this.tokOver) this.flushTok(); this.tok[0] = c; this.tokLen = 1; break;
        default: if (this.tokLen < TOKEN_MAX) this.tok[this.tokLen++] = c; else this.tokOver = true;
      }
    }
  }
  eof() {
    if (this.inCom) { this.inCom = false; this.comDone(); }
    if (this.tokLen || this.tokOver) this.flushTok();
  }
  strByte(c) {
    if (this.sEsc === 1) {
      if (c >= 48 && c <= 55) { this.sEsc = 2; this.sOct = c - 48; this.sOctN = 1; return; }
      this.sEsc = 0; this.sPut(ESC[c] ?? c); return;
    }
    if (this.sEsc === 2) {
      if (c >= 48 && c <= 55 && this.sOctN < 3) {
        this.sOct = this.sOct * 8 + (c - 48); this.sOctN++;
        if (this.sOctN === 3) { this.sPut(this.sOct & 255); this.sEsc = 0; }
        return;
      }
      this.sPut(this.sOct & 255); this.sEsc = 0;
    }
    if (c === 92) { this.sEsc = 1; return; }
    if (c === 40) { this.sDepth++; this.sPut(c); return; }
    if (c === 41) {
      if (--this.sDepth === 0) {
        this.inStr = false;
        if (this.brace === 0) this.stk.push({ s: latin1(this.sBuf, 0, this.sLen) });
        return;
      }
      this.sPut(c); return;
    }
    this.sPut(c);
  }
  sPut(b) { if (this.sLen < STR_MAX) this.sBuf[this.sLen++] = b; }
  closeArr() {
    const st = this.stk;
    let k = st.length - 1;
    while (k >= 0 && st[k] !== ARR) k--;
    if (k < 0) return;
    const items = st.splice(k).slice(1);
    st.push({ a: items });
  }
  flushTok() {
    const n = this.tokLen, t = this.tok;
    this.tokLen = 0;
    if (this.tokOver) { this.tokOver = false; this.stk.length = 0; return; }
    if (this.brace > 0) return;
    if (t[0] === 47) { if (n > 0) this.stk.push({ n: latin1(t, 1, n) }); return; }
    const v = parseNum(t, n);
    if (v === v) { if (this.stk.length < MAX_STACK) this.stk.push(v); return; }
    this.op(OPCODE.get(keyOf(t, n)) || 0);
  }
  comDone() {
    const n = this.comLen; this.comLen = 0;
    if (this.skipEnd !== null) { if (latin1(this.com, 0, n).includes(this.skipEnd)) this.skipEnd = null; return; }
    if (this.brace > 0) return;
    const t = latin1(this.com, 0, n);
    if (t.startsWith('%%BoundingBox:')) {
      const m = RE_BBOX.exec(t);
      if (m && this.sink.bbox) this.sink.bbox(+m[1], +m[2], +m[3], +m[4]);
      return;
    }
    const m = RE_BEGIN.exec(t);
    if (!m) return;
    const suffix = m[2] !== undefined, fam = suffix ? m[2] : m[1];
    if (fam === 'Binary') { const k = parseInt(t.slice(t.indexOf(':') + 1), 10); if (k > 0) this.skipBytes = k; return; }
    if (!SKIP.has(fam)) return;
    this.skipEnd = suffix ? fam + 'End' : 'End' + fam;
    if (this.sink.note) {
      if (RASTER.has(fam)) this.sink.note('raster');
      else if (GRADIENT.has(fam)) this.sink.note('gradient');
      else if (fam === 'PrivateData') this.sink.note('private');
    }
  }
  tf(ux, uy) { const m = this.gs.ctm; return [m[0] * ux + m[2] * uy + m[4], m[1] * ux + m[3] * uy + m[5]]; }
  ensure(k) {
    if (this.plen + k <= this.path.length) return;
    const b = new Float32Array(Math.max(this.path.length * 2, this.plen + k));
    b.set(this.path.subarray(0, this.plen));
    this.path = b;
  }
  ext(X, Y) {
    if (X < this.bx0) this.bx0 = X; if (X > this.bx1) this.bx1 = X;
    if (Y < this.by0) this.by0 = Y; if (Y > this.by1) this.by1 = Y;
  }
  move(ux, uy) {
    if (!fin(ux) || !fin(uy)) return;
    const [X, Y] = this.tf(ux, uy);
    this.ensure(3);
    const p = this.path; p[this.plen++] = 0; p[this.plen++] = X; p[this.plen++] = Y;
    this.ext(X, Y); this.ux = ux; this.uy = uy; this.sux = ux; this.suy = uy;
  }
  line(ux, uy) {
    if (!fin(ux) || !fin(uy) || this.plen === 0) return;
    const [X, Y] = this.tf(ux, uy);
    this.ensure(3);
    const p = this.path; p[this.plen++] = 1; p[this.plen++] = X; p[this.plen++] = Y;
    this.ext(X, Y); this.ux = ux; this.uy = uy;
  }
  curve(x1, y1, x2, y2, x3, y3) {
    if (this.plen === 0) return;
    if (![x1, y1, x2, y2, x3, y3].every(fin)) return;
    const a = this.tf(x1, y1), b = this.tf(x2, y2), c = this.tf(x3, y3);
    this.ensure(7);
    const p = this.path; p[this.plen++] = 2;
    p[this.plen++] = a[0]; p[this.plen++] = a[1]; p[this.plen++] = b[0]; p[this.plen++] = b[1]; p[this.plen++] = c[0]; p[this.plen++] = c[1];
    this.ext(a[0], a[1]); this.ext(b[0], b[1]); this.ext(c[0], c[1]);
    this.ux = x3; this.uy = y3;
  }
  close() { if (this.plen === 0) return; this.ensure(1); this.path[this.plen++] = 3; this.ux = this.sux; this.uy = this.suy; }
  resetPath() { this.plen = 0; this.bx0 = Infinity; this.by0 = Infinity; this.bx1 = -Infinity; this.by1 = -Infinity; }
  paint(fill, stroke, eo) {
    if (this.plen > 0 && !this.layerHidden) this.sink.paint(this, fill, stroke, eo);
    if (this.pendClip && this.plen > 0) {
      const id = this.sink.clip(this, this.pendClip === 2);
      this.gs = { ...this.gs, clip: this.gs.clip.concat([id]) };
    }
    this.pendClip = 0;
    this.resetPath();
  }
  text(str) {
    if (this.layerHidden) return;
    const g = this.gs, tm = g.tm, m = g.ctm;
    const X = m[0] * tm[4] + m[2] * tm[5] + m[4], Y = m[1] * tm[4] + m[3] * tm[5] + m[5];
    const tdet = Math.sqrt(Math.abs(tm[0] * tm[3] - tm[1] * tm[2])) || 1;
    const size = g.fs * tdet * this.scale();
    if (this.sink.text && fin(size) && size > 0) this.sink.text(this, X, Y, size, str, g.fill, g.font);
  }
  op(code) {
    const st = this.stk, N = st.length;
    const x = k => st[N - k];
    switch (code) {
      case O.m: if (N >= 2) this.move(x(2), x(1)); break;
      case O.l: if (N >= 2) this.line(x(2), x(1)); break;
      case O.c: if (N >= 6) this.curve(x(6), x(5), x(4), x(3), x(2), x(1)); break;
      case O.v: if (N >= 4) this.curve(this.ux, this.uy, x(4), x(3), x(2), x(1)); break;
      case O.y: if (N >= 4) this.curve(x(4), x(3), x(2), x(1), x(2), x(1)); break;
      case O.h: case O.H: this.close(); break;
      case O.f: case O.F: this.paint(true, false, false); break;
      case O['f*']: this.paint(true, false, true); break;
      case O.B: this.paint(true, true, false); break;
      case O['B*']: this.paint(true, true, true); break;
      case O.b: this.close(); this.paint(true, true, false); break;
      case O['b*']: this.close(); this.paint(true, true, true); break;
      case O.S: this.paint(false, true, false); break;
      case O.s: this.close(); this.paint(false, true, false); break;
      case O.n: this.paint(false, false, false); break;
      case O.W: this.pendClip = 1; break;
      case O['W*']: this.pendClip = 2; break;
      case O.q: if (this.gstack.length < MAX_STACK) this.gstack.push(this.gs); break;
      case O.Q: if (this.gstack.length) this.gs = this.gstack.pop(); break;
      case O.cm: if (N >= 6) this.gs = { ...this.gs, ctm: mul([x(6), x(5), x(4), x(3), x(2), x(1)], this.gs.ctm) }; break;
      case O.w: if (N >= 1 && fin(x(1))) this.gs = { ...this.gs, lw: x(1) }; break;
      case O.J: if (N >= 1 && fin(x(1))) this.gs = { ...this.gs, cap: x(1) | 0 }; break;
      case O.j: if (N >= 1 && fin(x(1))) this.gs = { ...this.gs, join: x(1) | 0 }; break;
      case O.M: if (N >= 1 && fin(x(1))) this.gs = { ...this.gs, miter: x(1) }; break;
      case O.d: if (N >= 2 && st[N - 2] && st[N - 2].a) this.gs = { ...this.gs, dash: st[N - 2].a.filter(fin), dashPh: fin(x(1)) ? x(1) : 0 }; break;
      case O.g: if (N >= 1 && fin(x(1))) this.gs = { ...this.gs, fill: grayCss(x(1)) }; break;
      case O.G: if (N >= 1 && fin(x(1))) this.gs = { ...this.gs, stroke: grayCss(x(1)) }; break;
      case O.k: if (N >= 4) this.gs = { ...this.gs, fill: cmykCss(x(4), x(3), x(2), x(1)) }; break;
      case O.K: if (N >= 4) this.gs = { ...this.gs, stroke: cmykCss(x(4), x(3), x(2), x(1)) }; break;
      case O.rg: if (N >= 3) this.gs = { ...this.gs, fill: css(x(3), x(2), x(1)) }; break;
      case O.RG: if (N >= 3) this.gs = { ...this.gs, stroke: css(x(3), x(2), x(1)) }; break;
      case O.Lb: this.layerHidden = N > 0 && typeof st[0] === 'number' && st[0] === 0; break;
      case O.Tf: if (N >= 2 && typeof x(1) === 'number') this.gs = { ...this.gs, fs: x(1), font: (st[N - 2] && st[N - 2].n) || this.gs.font }; break;
      case O.Tm: if (N >= 6) this.gs = { ...this.gs, tm: [x(6), x(5), x(4), x(3), x(2), x(1)] }; break;
      case O.Td: case O.TD: if (N >= 2 && fin(x(2)) && fin(x(1))) {
        const t = this.gs.tm, tx = x(2), ty = x(1);
        this.gs = { ...this.gs, tm: [t[0], t[1], t[2], t[3], t[4] + tx * t[0] + ty * t[2], t[5] + tx * t[1] + ty * t[3]] };
      } break;
      case O.BT: this.gs = { ...this.gs, tm: IDENT() }; break;
      case O.Tx: case O.Tj: if (N >= 1 && st[N - 1].s !== undefined) this.text(st[N - 1].s); break;
      case O.TJ: if (N >= 1 && st[N - 1].a) { let s = ''; for (const it of st[N - 1].a) if (it && it.s !== undefined) s += it.s; if (s) this.text(s); } break;
      default: break;
    }
    st.length = 0;
  }
}

const initialState = () => ({
  gs: { ctm: IDENT(), fill: 'rgb(0,0,0)', stroke: 'rgb(0,0,0)', lw: 1, cap: 0, join: 0, miter: 10, dash: null, dashPh: 0,
    clip: [], tm: IDENT(), fs: 12, font: 'Helvetica' },
  gstack: [], layerHidden: false,
});

function paintGeometry(sc, stroke) {
  const s = sc.scale(), g = sc.gs;
  const inf = stroke ? g.lw * s : 0;
  return [sc.bx0 - inf, sc.by0 - inf, sc.bx1 + inf, sc.by1 + inf];
}

// Index pass: records chunk bounds, bounding boxes, clip table and the document box.
export async function buildIndex(blob, { signal, onProgress } = {}) {
  const clips = [], chunks = [], counts = { paints: 0, texts: 0, raster: 0, gradient: 0, private: 0 };
  let docBox = null, cur = null;
  const st = initialState();
  const sc = new PsScan({
    bbox(x0, y0, x1, y1) { if (!docBox && x1 > x0 && y1 > y0) docBox = [x0, y0, x1, y1]; },
    note(kind) { counts[kind] = (counts[kind] || 0) + 1; },
    paint(s, fill, stroke) {
      const b = paintGeometry(s, stroke);
      if (!(fin(b[0]) && fin(b[2]))) return;
      cur.bb = cur.bb || [Infinity, Infinity, -Infinity, -Infinity];
      const bb = cur.bb;
      bb[0] = Math.min(bb[0], b[0]); bb[1] = Math.min(bb[1], b[1]); bb[2] = Math.max(bb[2], b[2]); bb[3] = Math.max(bb[3], b[3]);
      counts.paints++;
    },
    clip(s, eo) { const id = clips.length; clips.push({ eo, cmds: s.path.slice(0, s.plen) }); cur.clipIds.push(id); return id; },
    text(s, X, Y, size, str) {
      cur.bb = cur.bb || [Infinity, Infinity, -Infinity, -Infinity];
      const bb = cur.bb;
      bb[0] = Math.min(bb[0], X); bb[1] = Math.min(bb[1], Y - size * 0.3);
      bb[2] = Math.max(bb[2], X + size * 0.6 * str.length); bb[3] = Math.max(bb[3], Y + size);
      counts.texts++;
    },
  }, st);
  cur = { s: 0, bb: null, clipIds: [], snap: sc.snapshot() };
  const closeChunk = (pos) => {
    if (cur.bb) chunks.push({ s: cur.s, e: pos, bb: cur.bb, clipIds: cur.clipIds, snap: cur.snap });
    cur = { s: pos, bb: null, clipIds: [], snap: sc.snapshot() };
  };
  sc.lineHook = (s, pos) => { if (pos - cur.s >= CHUNK_TARGET && s.clean()) closeChunk(pos); };
  const total = blob.size;
  for (let p = 0; p < total; p += SLICE) {
    signal?.throwIfAborted();
    const u = new Uint8Array(await blob.slice(p, Math.min(total, p + SLICE)).arrayBuffer());
    sc.feed(u, p);
    if ((p / SLICE) % 8 === 7) { onProgress?.(p / total); await tick(); }
  }
  sc.eof();
  if (cur.bb) chunks.push({ s: cur.s, e: total, bb: cur.bb, clipIds: cur.clipIds, snap: cur.snap });
  let union = null;
  for (const ch of chunks) {
    if (!union) union = ch.bb.slice();
    else { union[0] = Math.min(union[0], ch.bb[0]); union[1] = Math.min(union[1], ch.bb[1]); union[2] = Math.max(union[2], ch.bb[2]); union[3] = Math.max(union[3], ch.bb[3]); }
  }
  const tailStart = Math.max(0, total - 4096);
  const tail = latin1(new Uint8Array(await blob.slice(tailStart).arrayBuffer()));
  const truncated = !(tail.includes('%%EOF') || tail.includes('showpage') || tail.includes('%%Trailer'));
  return { chunks, clips, counts, docBox: docBox || union || [0, 0, 612, 792], truncated, size: total };
}

// Signature of the first bytes: DOS EPS (binary header), PostScript (possibly after junk), or PDF.
export function aiSignature(head) {
  if (!head || head.length < 4) return { kind: 'none' };
  if (head[0] === 0xC5 && head[1] === 0xD0 && head[2] === 0xD3 && head[3] === 0xC6) {
    if (head.length < 12) return { kind: 'none' };
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    return { kind: 'dos', psOff: dv.getUint32(4, true), psLen: dv.getUint32(8, true) };
  }
  const t = latin1(head, 0, Math.min(head.length, 1024));
  let i = t.indexOf('%!PS');
  if (i >= 0) return { kind: 'ps', off: i };
  i = t.indexOf('%PDF-');
  if (i >= 0) return { kind: 'pdf', off: i };
  return { kind: 'none' };
}

// Router hook (index_dev.html): true when the bytes look like a PostScript-based Illustrator/EPS file.
export function aiRouteOk(head) {
  const s = aiSignature(head);
  return s.kind === 'ps' || (s.kind === 'dos' && s.psLen > 0);
}

function indexOfBytes(u, needle) {
  const n = needle.length;
  outer: for (let i = 0; i + n <= u.length; i++) {
    for (let j = 0; j < n; j++) if (u[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

async function findEmbeddedPdf(file, signal) {
  const needle = [0x25, 0x50, 0x44, 0x46, 0x2D]; // %PDF-
  const total = file.size;
  for (let p = 0; p < total; p += SLICE - 8) {
    signal?.throwIfAborted();
    const u = new Uint8Array(await file.slice(p, Math.min(total, p + SLICE)).arrayBuffer());
    const k = indexOfBytes(u, needle);
    if (k >= 0) return p + k;
    if (p + SLICE >= total) break;
  }
  return -1;
}

// Viewer mount for .ai and .eps files that are not PDF. Returns a cleanup function.
export async function mountAiLegacyFile(file, container, { signal, pdfMount } = {}) {
  signal?.throwIfAborted();
  if (!file || !file.size) throw friendly(AI_MSG.empty);
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const sig = aiSignature(head);
  if (sig.kind === 'pdf' && pdfMount) return pdfMount(file.slice(sig.off), container, { signal });
  let blob;
  if (sig.kind === 'dos') {
    if (!sig.psLen || sig.psOff + sig.psLen > file.size) throw friendly(AI_MSG.previewOnly);
    blob = file.slice(sig.psOff, sig.psOff + sig.psLen);
  } else if (sig.kind === 'ps') blob = sig.off ? file.slice(sig.off) : file;
  else throw friendly(AI_MSG.notAi);

  const root = document.createElement('section');
  Object.assign(root.style, { display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minHeight: '0', minWidth: '0', overflow: 'hidden', background: '#5f6368', font: '13px system-ui,sans-serif' });
  const bar = document.createElement('div');
  Object.assign(bar.style, { display: 'flex', alignItems: 'center', gap: '6px', padding: '5px', color: '#fff', flex: '0 0 auto', flexWrap: 'wrap' });
  const status = document.createElement('span'); status.setAttribute('role', 'status'); status.style.overflowWrap = 'anywhere';
  const stage = document.createElement('div');
  Object.assign(stage.style, { position: 'relative', flex: '1 1 0', minHeight: '0', minWidth: '0', overflow: 'hidden' });
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', top: '0', left: '0', width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' });
  const button = (text, action) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.style.color = '#111'; b.addEventListener('click', action); bar.append(b); return b; };
  const fitBtn = button('Fit to window', () => fit());
  button('+', () => zoomAt(W / 2, H / 2, 1.25));
  button('−', () => zoomAt(W / 2, H / 2, 0.8));
  bar.append(status);
  stage.append(canvas);
  root.append(bar, stage);
  let disposed = false, idx = null, clips = null, chunks = null, docBox = null, ro = null, drag = null, busy = false;
  let W = 1, H = 1, PR = 1, scale = 1, cx = 0, cy = 0;
  const clipPaths = new Map(), opsCache = new Map(), tiles = new Map();
  const abort = () => cleanup();
  function cleanup() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', abort);
    ro?.disconnect();
    tiles.clear(); opsCache.clear(); clipPaths.clear();
    root.remove();
  }
  container.append(root);
  signal?.addEventListener('abort', abort, { once: true });

  try {
    status.textContent = `${file.name} — reading…`;
    idx = await buildIndex(blob, { signal, onProgress: f => { if (!disposed) status.textContent = `${file.name} — reading ${Math.round(f * 100)}%`; } });
  } catch (error) {
    cleanup();
    if (error?.name === 'AbortError') throw error;
    if (error?.hmpFriendly) throw error;
    throw friendly(AI_MSG.failed);
  }
  if (disposed) throw friendly(AI_MSG.failed);
  if (idx.counts.paints + idx.counts.texts === 0) {
    cleanup();
    const pdfAt = await findEmbeddedPdf(file, signal);
    if (pdfAt >= 0 && pdfMount) return pdfMount(file.slice(pdfAt), container, { signal });
    throw friendly(idx.counts.private ? AI_MSG.privateOnly : AI_MSG.empty);
  }

  clips = idx.clips; chunks = idx.chunks; docBox = idx.docBox;

  function buildPath(cmds) {
    const p = new Path2D();
    let i = 0;
    const n = cmds.length;
    while (i < n) {
      const c = cmds[i++];
      if (c === 0) { p.moveTo(cmds[i], cmds[i + 1]); i += 2; }
      else if (c === 1) { p.lineTo(cmds[i], cmds[i + 1]); i += 2; }
      else if (c === 2) { p.bezierCurveTo(cmds[i], cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4], cmds[i + 5]); i += 6; }
      else if (c === 3) p.closePath();
      else break;
    }
    return p;
  }
  function clipPath(id) {
    let p = clipPaths.get(id);
    if (!p) { p = buildPath(clips[id].cmds); clipPaths.set(id, p); }
    return p;
  }
  function drawOp(g, op, S) {
    g.save();
    for (const id of op.clip) if (id !== undefined && clips[id]) g.clip(clipPath(id), clips[id].eo ? 'evenodd' : 'nonzero');
    if (op.k === 0) {
      const p = op.p || (op.p = buildPath(op.cmds));
      if (op.fill) { g.fillStyle = op.fill; g.fill(p, op.eo ? 'evenodd' : 'nonzero'); }
      if (op.stroke) {
        g.strokeStyle = op.stroke;
        g.lineWidth = Math.max(op.lw, 1 / S);
        g.lineCap = CAPS[op.cap] || 'butt';
        g.lineJoin = JOINS[op.join] || 'miter';
        g.miterLimit = op.miter > 0 ? op.miter : 10;
        g.setLineDash(op.dash && op.dash.length ? op.dash : []);
        g.lineDashOffset = op.dashPh || 0;
        g.stroke(p);
      }
    } else {
      g.fillStyle = op.fill;
      g.font = `${op.size}px ${cssFamily(op.font)}`;
      g.translate(op.x, op.y);
      g.scale(1, -1);
      g.fillText(op.str, 0, 0);
    }
    g.restore();
  }
  // Operations of one chunk, re-read from the file on demand (LRU of OPS_CACHE chunks).
  async function opsOf(ch) {
    let v = opsCache.get(ch);
    if (v) { opsCache.delete(ch); opsCache.set(ch, v); return v; }
    const bytes = new Uint8Array(await blob.slice(ch.s, ch.e).arrayBuffer());
    const out = [];
    let ci = 0;
    const sc2 = new PsScan({
      paint(s, fill, stroke, eo) {
        const g = s.gs, k = s.scale();
        const b = paintGeometry(s, stroke);
        out.push({
          k: 0, cmds: s.path.slice(0, s.plen), fill: fill ? g.fill : null, stroke: stroke ? g.stroke : null, eo,
          lw: g.lw * k, cap: g.cap, join: g.join, miter: g.miter, dash: g.dash ? g.dash.map(v => v * k) : null,
          dashPh: g.dashPh * k, clip: g.clip, bb: b, p: null,
        });
      },
      clip() { return ch.clipIds[ci++]; },
      text(s, X, Y, size, str, fill, font) {
        out.push({ k: 1, x: X, y: Y, size, str, fill, font, clip: s.gs.clip, bb: [X, Y - size * 0.3, X + size * 0.6 * str.length, Y + size] });
      },
    }, ch.snap);
    sc2.feed(bytes, ch.s);
    sc2.eof();
    v = out;
    opsCache.set(ch, v);
    if (opsCache.size > OPS_CACHE) opsCache.delete(opsCache.keys().next().value);
    return v;
  }
  async function renderBatch(list, S, T) {
    busy = true;
    try {
      const tcs = list.map(t => {
        const c = document.createElement('canvas');
        c.width = c.height = Math.round(TILE_CSS * PR);
        const g = c.getContext('2d');
        g.setTransform(S, 0, 0, -S, -(t.i * T) * S, ((t.j + 1) * T) * S);
        const rect = [t.i * T, t.j * T, (t.i + 1) * T, (t.j + 1) * T];
        g.fillStyle = '#fff';
        const x0 = Math.max(rect[0], docBox[0]), x1 = Math.min(rect[2], docBox[2]), y0 = Math.max(rect[1], docBox[1]), y1 = Math.min(rect[3], docBox[3]);
        if (x1 > x0 && y1 > y0) g.fillRect(x0, y0, x1 - x0, y1 - y0);
        return { key: t.key, g, c, rect };
      });
      const union = [Math.min(...tcs.map(t => t.rect[0])), Math.min(...tcs.map(t => t.rect[1])), Math.max(...tcs.map(t => t.rect[2])), Math.max(...tcs.map(t => t.rect[3]))];
      let n = 0;
      for (const ch of chunks) {
        if (disposed) return;
        if (!hit(ch.bb, union)) continue;
        const ops = await opsOf(ch);
        for (const t of tcs) {
          if (!hit(ch.bb, t.rect)) continue;
          for (const op of ops) if (hit(op.bb, t.rect)) drawOp(t.g, op, S);
        }
        if (++n % 8 === 0) { await tick(); if (disposed) return; }
      }
      for (const t of tcs) tiles.set(t.key, t.c);
      while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value);
    } finally {
      busy = false;
      if (!disposed) draw();
    }
  }
  function draw() {
    if (disposed || !idx) return;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(PR, 0, 0, PR, 0, 0);
    ctx.fillStyle = '#5f6368';
    ctx.fillRect(0, 0, W, H);
    const vx0 = cx - W / (2 * scale), vx1 = cx + W / (2 * scale), vy0 = cy - H / (2 * scale), vy1 = cy + H / (2 * scale);
    const T = TILE_CSS / scale, S = scale * PR;
    const i0 = Math.floor(vx0 / T), i1 = Math.floor(vx1 / T), j0 = Math.floor(vy0 / T), j1 = Math.floor(vy1 / T);
    const missing = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = `${scale.toPrecision(10)}|${i}|${j}`;
      const X = Math.round(i * TILE_CSS - vx0 * scale), Y = Math.round(vy1 * scale - (j + 1) * TILE_CSS);
      const t = tiles.get(key);
      if (t) { tiles.delete(key); tiles.set(key, t); ctx.drawImage(t, X, Y, TILE_CSS, TILE_CSS); }
      else missing.push({ key, i, j });
    }
    if (missing.length && !busy) renderBatch(missing.slice(0, 40), S, T).catch(e => { if (!disposed) { status.textContent = AI_MSG.failed; console.debug('AI viewer draw:', e); } });
    else if (!busy) status.textContent = `${file.name} — ${idx.counts.paints} shapes${idx.counts.texts ? '' : ''}${notes()}`;
    else status.textContent = `${file.name} — drawing…`;
  }
  function notes() {
    const out = [];
    if (idx.counts.raster) out.push('Pictures in this file are not shown');
    if (idx.truncated) out.push('The file ends early, so part of the drawing may be missing');
    return out.length ? ' — ' + out.join('. ') + '.' : '';
  }
  function zoomAt(px, py, f) {
    if (!idx) return;
    const s2 = Math.min(1e4, Math.max(1e-4, scale * f));
    const dx = cx - W / (2 * scale) + px / scale, dy = cy + H / (2 * scale) - py / scale;
    scale = s2;
    cx = dx - px / s2 + W / (2 * s2);
    cy = dy + py / s2 - H / (2 * s2);
    draw();
  }
  function fit() {
    if (!idx) return;
    const bw = docBox[2] - docBox[0], bh = docBox[3] - docBox[1];
    const s = Math.min(W / (bw || 1), H / (bh || 1)) * 0.92;
    scale = fin(s) && s > 0 ? s : 1;
    cx = (docBox[0] + docBox[2]) / 2; cy = (docBox[1] + docBox[3]) / 2;
    draw();
  }
  function resize() {
    if (disposed) return;
    const r = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    PR = Math.min(globalThis.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * PR); canvas.height = Math.round(H * PR);
    draw();
  }
  ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  ro?.observe(stage);
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointermove', e => {
    if (!drag || !idx) return;
    cx -= (e.clientX - drag.x) / scale; cy -= (e.clientY - drag.y) / scale;
    drag = { x: e.clientX, y: e.clientY };
    draw();
  });
  const endDrag = () => { drag = null; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', e => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  void fitBtn;
  resize();
  fit();
  status.textContent = `${file.name} — ${idx.counts.paints} shapes${notes()}`;
  return cleanup;
}
