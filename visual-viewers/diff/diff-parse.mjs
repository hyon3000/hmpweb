// MIT License. Copyright (c) HMP Web contributors.
// Diff parsing core (pure, no DOM): a streaming line indexer that never keeps the lines (compact per-file / per-chunk
// records only), plus the lazy decoders used for the few chunks that are on screen. Formats: unified (git, svn, diff -u,
// format-patch / git log -p preambles), context (-c), normal (ed style), combined (diff --cc).
export const S_M = 0, S_A = 1, S_D = 2, S_R = 3, S_C = 4;
export const F_BIN = 8, F_MODE = 16, F_COMB = 32, F_CTX = 64, F_NORM = 128, F_EMPTY = 256, F_MAIL = 512, F_BAD = 1024;
export const B_HH = 1, B_FIRST = 2, B_STUB = 4, B_COMB = 8, B_CTX = 16, B_NORM = 32, B_BAD = 64;
export const SPLIT = 1000, HARD = 5000;
const dec = new TextDecoder('utf-8'), enc = new TextEncoder();
const UNI = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
const NORMAL = /^(\d+)(?:,(\d+))?([acd])(\d+)(?:,(\d+))?$/;
const R_OLD = /^\*\*\* (\d+)(?:,(\d+))? \*\*\*\*$/, R_NEW = /^--- (\d+)(?:,(\d+))? ----$/;
const MAILFROM = /^From [0-9a-f]{7,40} /;
const HDR_EXT = ['index ', 'old mode', 'new mode', 'deleted file mode', 'new file mode', 'similarity index', 'dissimilarity index', 'rename from', 'rename to', 'copy from', 'copy to', 'mode '];

// Largest k <= end so that bytes[0, k) does not stop inside a UTF-8 sequence (a cut there would decode as U+FFFD and shift byte offsets).
export function utf8Cut(bytes, end = bytes.length) { for (let i = end - 1; i >= 0 && i >= end - 4; i--) { const b = bytes[i]; if ((b & 0xc0) !== 0x80) { const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1; return end - i < need ? i : end; } } return end; }
export function u8len(s) { let n = s.length; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 0x7f) { if (c < 0x800) n += 1; else if (c >= 0xd800 && c < 0xdc00) { n += 2; i++; } else n += 2; } } return n; }

export function sniffDiff(text) {
  if (/^diff --git /m.test(text) || /^diff --(cc|combined) /m.test(text)) return true;
  if (/^Index: .+\r?\n={5,}/m.test(text)) return true;
  if (/^--- .+\r?\n\+\+\+ .+\r?\n@@ -\d/m.test(text)) return true;
  if (/^\*\*\* .+\r?\n--- .+\r?\n\*{15}/m.test(text)) return true;
  if (/^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m.test(text) && /^[-+ ]/m.test(text)) return true;
  if (/^\d+(,\d+)?[acd]\d+(,\d+)?\r?\n[<>] /m.test(text)) return true;
  return false;
}

function unq(s) {
  if (!s.includes('\\')) return s;
  const a = Array.from(s), out = [], map = { n: 10, t: 9, '"': 34, '\\': 92, r: 13, a: 7, b: 8, f: 12, v: 11 };
  for (let i = 0; i < a.length; i++) {
    const ch = a[i];
    if (ch === '\\' && i + 1 < a.length) {
      const o = a.slice(i + 1, i + 4).join('');
      if (/^[0-7]{3}$/.test(o)) { out.push(parseInt(o, 8)); i += 3; continue; }
      if (a[i + 1] in map) { out.push(map[a[i + 1]]); i++; continue; }
    }
    for (const b of enc.encode(ch)) out.push(b);
  }
  return dec.decode(new Uint8Array(out));
}
function marker(x) { // text after '--- ' / '+++ ' / '*** '
  x = x.replace(/\r$/, ''); if (x[0] === '"') { const m = /^"((?:[^"\\]|\\.)*)"/.exec(x); if (m) return unq(m[1]); }
  x = x.split('\t')[0]; if (/^\/dev\/null/.test(x)) return null; return x.replace(/\s+$/, '');
}
function gitPair(r) {
  let m = /^"a\/((?:[^"\\]|\\.)*)" "b\/((?:[^"\\]|\\.)*)"$/.exec(r); if (m) return [unq(m[1]), unq(m[2])];
  m = /^a\/(.*) b\/\1$/.exec(r); if (m) return [m[1], m[1]];
  m = /^a\/(.+?) b\/(.+)$/.exec(r); if (m) return [m[1], m[2]];
  return [r, r];
}
// Header lines of one file -> { o, n, status, bin, modes, sim, idx, comb, ctx, disp }
export function parseHeader(lines) {
  let o = null, n = null, st = S_M, bin = false, modes = null, sim = 0, idx = '', comb = false, ctx = false, git = false, minus, plus, haveMinus = false, ro = null, rn = null, isNew = false, isDel = false, mo = null, mn = null;
  for (const L0 of lines) {
    const L = L0.replace(/\r$/, '');
    if (L.startsWith('diff --git ')) { git = true; [o, n] = gitPair(L.slice(11)); }
    else if (/^diff --(cc|combined) /.test(L)) { comb = true; o = n = unq(L.replace(/^diff --(cc|combined) /, '')); }
    else if (L.startsWith('diff ')) { const tk = L.split(/\s+/).slice(1).filter(x => x[0] !== '-'); if (tk.length >= 2) { o = tk[tk.length - 2]; n = tk[tk.length - 1]; } }
    else if (L.startsWith('Index: ')) { o = n = L.slice(7).trim(); }
    else if (L.startsWith('rename from ')) { ro = unq(L.slice(12)); st = S_R; }
    else if (L.startsWith('rename to ')) rn = unq(L.slice(10));
    else if (L.startsWith('copy from ')) { ro = unq(L.slice(10)); st = S_C; }
    else if (L.startsWith('copy to ')) rn = unq(L.slice(8));
    else if (L.startsWith('new file mode')) { isNew = true; mn = L.slice(14).trim(); }
    else if (L.startsWith('deleted file mode')) { isDel = true; mo = L.slice(18).trim(); }
    else if (L.startsWith('old mode')) mo = L.slice(9).trim();
    else if (L.startsWith('new mode')) mn = L.slice(9).trim();
    else if (L.startsWith('similarity index')) sim = parseInt(L.slice(17)) || 0;
    else if (L.startsWith('index ')) idx = L.slice(6).trim();
    else if (L.startsWith('Binary files ')) { bin = true; const m = /^Binary files (.*) and (.*) differ$/.exec(L); if (m && o === null) { o = m[1]; n = m[2]; } }
    else if (L.startsWith('Binary file ')) bin = true;
    else if (L.startsWith('GIT binary patch')) bin = true;
    else if (L.startsWith('*** ') && !haveMinus) { ctx = true; haveMinus = true; minus = marker(L.slice(4)); }
    else if (L.startsWith('--- ') && ctx && minus !== undefined && plus === undefined) plus = marker(L.slice(4));
    else if (L.startsWith('--- ') && !haveMinus) { haveMinus = true; minus = marker(L.slice(4)); }
    else if (L.startsWith('+++ ') && haveMinus) plus = marker(L.slice(4));
  }
  const strip = (p, pre) => (p && p.startsWith(pre) ? p.slice(2) : p);
  if (haveMinus || plus !== undefined) {
    const both = (minus && minus.startsWith('a/') || minus === null) && (plus && plus.startsWith('b/') || plus === null) && !(minus === null && plus === null);
    if (git || both) { minus = strip(minus, 'a/'); plus = strip(plus, 'b/'); }
    if (minus === null && plus) { st = S_A; n = plus; o = null; }
    else if (plus === null && minus) { st = S_D; o = minus; n = null; }
    else if (!git || (minus && plus)) { if (minus) o = minus; if (plus) n = plus; }
  }
  if (isNew && st === S_M) st = S_A; if (isDel && st === S_M) st = S_D;
  if (ro && rn) { o = ro; n = rn; }
  if (git && st === S_A && !n) n = o; if (git && st === S_D && !o) o = n;
  if (o == null && n != null && st !== S_A) o = n; if (n == null && o != null && st !== S_D) n = o;
  if (mo && mn && mo !== mn) modes = [mo, mn];
  const path = n ?? o ?? '(patch)';
  const disp = (st === S_R || st === S_C) && o !== n ? o + ' → ' + n : st === S_D ? (o ?? path) : path;
  return { o, n, status: st, bin, modes, sim, idx, comb, ctx, git, disp, path: st === S_D ? (o ?? path) : path };
}

const keyOf = s => s.replace(/\s+/g, '');
// Pair the deleted and added lines of one change run. keys = whitespace-stripped lines. Returns ops [type,di,ai]: 0 = equal (ignored whitespace), 1 = del, 2 = add.
export function layoutRun(dk, ak, ws) {
  const D = dk.length, A = ak.length, ops = [];
  let pairs = [];
  if (ws && D && A) {
    if (D <= 300 && A <= 300) {
      const w = A + 1, L = new Uint16Array((D + 1) * w);
      for (let i = D - 1; i >= 0; i--) for (let j = A - 1; j >= 0; j--) L[i * w + j] = dk[i] === ak[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      let i = 0, j = 0; while (i < D && j < A) { if (dk[i] === ak[j]) { pairs.push(i, j); i++; j++; } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++; }
    } else for (let i = 0; i < Math.min(D, A); i++) if (dk[i] === ak[i]) pairs.push(i, i);
  }
  let pi = 0, pj = 0;
  for (let q = 0; q < pairs.length; q += 2) { const mi = pairs[q], mj = pairs[q + 1]; for (; pi < mi; pi++) ops.push([1, pi, -1]); for (; pj < mj; pj++) ops.push([2, -1, pj]); ops.push([0, mi, mj]); pi = mi + 1; pj = mj + 1; }
  for (; pi < D; pi++) ops.push([1, pi, -1]); for (; pj < A; pj++) ops.push([2, -1, pj]);
  return ops;
}
export function opsCounts(ops) {
  let add = 0, del = 0, side = 0, d = 0, a = 0;
  for (const o of ops) { if (o[0] === 0) { side += Math.max(d, a) + 1; d = a = 0; } else if (o[0] === 1) { del++; d++; } else { add++; a++; } }
  return { add, del, rows: ops.length, side: side + Math.max(d, a) };
}

const OUT = 0, HDR = 1, AFTER = 2, HUNK = 3, CX = 4, NM = 5, CC = 6, BIN = 7;
const COLS_F = ['off', 'end', 'add', 'del', 'flags', 'hdr', 'preOff', 'preLen', 'b0', 'bn'], COLS_B = ['off', 'len', 'file', 'os', 'ns', 'rows', 'side', 'add', 'del', 'flags'];
export class Indexer {
  constructor({ ws = false, maxNames = 50000 } = {}) {
    this.ws = ws; this.maxNames = maxNames; this.nFiles = 0; this.nBlocks = 0; this.totAdd = 0; this.totDel = 0; this.mails = 0; this.bad = 0;
    this.st = OUT; this.cur = null; this.ck = null; this.prevEnd = 0; this.pend = null; this.preMail = false; this.preText = false;
    this.resetBatch();
  }
  resetBatch() { this.f = {}; this.b = {}; for (const k of COLS_F) this.f[k] = []; for (const k of COLS_B) this.b[k] = []; this.names = []; }
  ready() { return this.f.off.length >= 2048 || this.b.off.length >= 8192; }
  drain() {
    const out = { files: {}, blocks: {}, names: this.names, firstFile: this.nFiles - this.f.off.length, firstBlock: this.nBlocks - this.b.off.length };
    for (const k of COLS_F) out.files[k] = (k === 'off' || k === 'end' || k === 'preOff') ? Float64Array.from(this.f[k]) : Uint32Array.from(this.f[k]);
    for (const k of COLS_B) out.blocks[k] = k === 'off' ? Float64Array.from(this.b[k]) : Uint32Array.from(this.b[k]);
    this.resetBatch(); return out;
  }
  // ---- file / chunk records ----
  startFile(tentative, off, len, line, ordinary = true) {
    this.closeFile();
    let preOff = this.prevEnd, preLen = Math.max(0, off - preOff); if (preLen > 1048576) { preOff = off - 1048576; preLen = 1048576; }
    this.cur = { off, hdr: line == null ? [] : [line], tentative, cend: off + len, hdrLen: len, hdrFixed: false, nb: 0, b0: this.nBlocks, add: 0, del: 0, bin: false, hunks: 0, hasMinus: false, bad: false, comb: false, ctx: false, norm: false, preOff, preLen, preMail: this.preMail, preText: this.preText };
    this.preMail = false; this.preText = false; this.st = HDR;
  }
  addHdr(line, off, len) { const c = this.cur; if (c.hdr.length < 60) c.hdr.push(line.length > 4096 ? line.slice(0, 4096) : line); c.cend = off + len; if (!c.hdrFixed) c.hdrLen = c.cend - c.off; }
  newBlock(off, flags, os, ns) {
    const c = this.cur; if (c.nb === 0 && !(flags & B_STUB)) flags |= B_FIRST;
    this.ck = { off, end: off, os, ns, rows: 0, side: 0, add: 0, del: 0, flags, runD: 0, runA: 0, dk: [], ak: [], ctxRun: 0 };
  }
  closeRun() {
    const k = this.ck; if (!k || (!k.runD && !k.runA)) return;
    if (this.ws && k.runD && k.runA) { const o = opsCounts(layoutRun(k.dk, k.ak, true)); k.add += o.add; k.del += o.del; k.rows += o.rows; k.side += o.side; }
    else { k.add += k.runA; k.del += k.runD; k.rows += k.runA + k.runD; k.side += Math.max(k.runA, k.runD); }
    k.runD = k.runA = 0; k.dk.length = 0; k.ak.length = 0;
  }
  closeChunk() {
    const k = this.ck; if (!k) return; this.closeRun(); this.ck = null;
    const b = this.b, c = this.cur;
    b.off.push(k.off); b.len.push(Math.max(0, k.end - k.off)); b.file.push(this.nFiles); b.os.push(k.os); b.ns.push(k.ns); b.rows.push(k.rows); b.side.push(k.side); b.add.push(k.add); b.del.push(k.del); b.flags.push(k.flags);
    c.add += k.add; c.del += k.del; c.nb++; this.nBlocks++; c.cend = Math.max(c.cend, k.end);
  }
  closeFile() {
    const c = this.cur; if (!c) return; this.closeChunk(); this.pend = null;
    const hasHdrFile = c.hdr.some(l => l.startsWith('---') || l.startsWith('***') || l.startsWith('Binary') || l.startsWith('GIT'));
    if (c.tentative && !c.hunks && !c.bin && !hasHdrFile) { this.cur = null; this.preText = true; this.st = OUT; return; }
    const h = parseHeader(c.hdr);
    let fl = h.status | (h.bin || c.bin ? F_BIN : 0) | (h.modes ? F_MODE : 0) | (c.comb || h.comb ? F_COMB : 0) | (c.ctx ? F_CTX : 0) | (c.norm ? F_NORM : 0) | (c.bad ? F_BAD : 0);
    if (c.preMail) fl |= F_MAIL, this.mails++;
    if (c.bad) this.bad++;
    if (!c.nb) { fl |= F_EMPTY; const f = c.hdrLen; this.newBlock(c.off, B_STUB | B_FIRST, 0, 0); this.ck.end = c.off + f; this.closeChunkRaw(c); }
    const f = this.f; f.off.push(c.off); f.end.push(c.cend); f.add.push(c.add); f.del.push(c.del); f.flags.push(fl); f.hdr.push(Math.min(c.hdrLen, 0xffffffff)); f.preOff.push(c.preOff); f.preLen.push(c.preLen); f.b0.push(c.b0); f.bn.push(c.nb);
    if (this.nFiles < this.maxNames) this.names.push(h.o !== h.n && h.o != null && h.n != null && (h.status === S_R || h.status === S_C) ? h.o + '\u0000' + h.n : h.path); else this.names.push(null);
    this.cur = null; this.nFiles++; this.totAdd += c.add; this.totDel += c.del; this.prevEnd = c.cend; this.st = OUT;
  }
  closeChunkRaw(c) { const k = this.ck; this.ck = null; const b = this.b; b.off.push(k.off); b.len.push(k.end - k.off); b.file.push(this.nFiles); b.os.push(0); b.ns.push(0); b.rows.push(0); b.side.push(0); b.add.push(0); b.del.push(0); b.flags.push(k.flags); c.nb++; this.nBlocks++; }
  other(t, s, e) {
    if (s === e) return; this.preText = true; const c = t.charCodeAt(s);
    if (c === 70 && MAILFROM.test(t.slice(s, s + 60)) || c === 83 && t.startsWith('Subject: ', s) || c === 99 && /^commit [0-9a-f]{7,40}/.test(t.slice(s, s + 60)) || c === 65 && t.startsWith('Author: ', s)) this.preMail = true;
  }
  ensureFile(off, len) { if (!this.cur) { this.startFile(false, off, 0, null); this.cur.hdrFixed = true; this.cur.hdrLen = 0; this.cur.cend = off; } }
  beginHunk(off, flags, os, ns) {
    this.closeChunk(); const c = this.cur; c.hunks++; if (!c.hdrFixed) { c.hdrFixed = true; c.hdrLen = Math.max(0, off - c.off); }
    this.newBlock(off, flags, os, ns);
  }
  endBody() { this.closeChunk(); this.st = AFTER; }
  // ---- main entry: one line. t = text, [s,e) the line without \r\n, off/len = byte offset and length incl. newline ----
  feed(t, s, e, off, len) {
    if (e > s && t.charCodeAt(e - 1) === 13) e--;
    const p = this.pend;
    if (p) {
      this.pend = null;
      if ((p.k === 45 && t.startsWith('+++ ', s)) || (p.k === 42 && t.startsWith('--- ', s))) { if (this.st >= HUNK && this.st !== BIN) this.endBody(); this.pair(p, t.slice(s, e), off, len); return; }
      if (this.st === HUNK) this.uni(p.line, 0, p.line.length, p.off, p.len, 1); else this.other(p.line, 0, p.line.length);
    }
    switch (this.st) {
      case HUNK: if (this.uni(t, s, e, off, len, -1)) return; this.endBody(); break;
      case CX: if (this.cx(t, s, e, off, len)) return; this.endBody(); break;
      case NM: if (this.nm(t, s, e, off, len)) return; this.endBody(); break;
      case CC: if (this.cc(t, s, e, off, len)) return; this.endBody(); break;
      case BIN: if (!this.isStart(t, s, e)) { this.cur.cend = off + len; return; } this.closeFile(); break;
    }
    this.line(t, s, e, off, len);
  }
  isStart(t, s, e) { const c = s < e ? t.charCodeAt(s) : -1; return (c === 100 && t.startsWith('diff ', s)) || (c === 73 && t.startsWith('Index: ', s)) || (c === 70 && MAILFROM.test(t.slice(s, s + 60))); }
  pair(p, plus, off, len) {
    const c = this.cur;
    if (this.st === HDR && c && !c.hasMinus && !c.hunks) { this.addHdr(p.line, p.off, p.len); this.addHdr(plus, off, len); c.hasMinus = true; if (p.k === 42) c.ctx = true; }
    else { this.startFile(false, p.off, p.len, p.line); this.addHdr(plus, off, len); this.cur.hasMinus = true; if (p.k === 42) this.cur.ctx = true; }
    this.st = HDR;
  }
  line(t, s, e, off, len) {
    const c = s < e ? t.charCodeAt(s) : -1, end = off + len;
    if (c === 100 && t.startsWith('diff ', s)) {
      const L = t.slice(s, e);
      if (L.startsWith('diff --git ')) { this.startFile(false, off, len, L); return; }
      if (/^diff --(cc|combined) /.test(L)) { this.startFile(false, off, len, L); this.cur.comb = true; return; }
      if (/^diff (-\S+ )*\S+ \S+/.test(L)) { this.startFile(true, off, len, L); return; }
    } else if (c === 73 && t.startsWith('Index: ', s)) { this.startFile(true, off, len, t.slice(s, e)); return; }
    else if (c === 64) { if (this.hunkHdr(t, s, e, off, len)) return; }
    else if (c === 45 && t.startsWith('--- ', s)) { this.pend = { k: 45, line: t.slice(s, e), off, len }; return; }
    else if (c === 42) {
      if (t.startsWith('***************', s)) { this.ensureFile(off, len); this.beginHunk(off, B_HH | B_CTX, 0, 0); this.cur.ctx = true; this.st = CX; this.ck.cend = end; this.ck.end = end; this.cur.cend = end; return; }
      if (t.startsWith('*** ', s)) { this.pend = { k: 42, line: t.slice(s, e), off, len }; return; }
    } else if (c === 66 && /^Binary files? /.test(t.slice(s, s + 14)) && /( differ| matches)$/.test(t.slice(s, e))) { this.ensureFile(off, len); this.addHdr(t.slice(s, e), off, len); this.cur.bin = true; this.st = BIN; return; }
    else if (c === 71 && t.startsWith('GIT binary patch', s)) { this.ensureFile(off, len); this.addHdr(t.slice(s, e), off, len); this.cur.bin = true; this.st = BIN; return; }
    else if (c >= 48 && c <= 57) {
      const m = NORMAL.exec(t.slice(s, e));
      if (m) { this.beginNm(m, off, len); return; }
    }
    if (this.st === HDR) {
      if (c === 61 && t.startsWith('=====', s)) { this.addHdr(t.slice(s, e), off, len); return; }
      const L = t.slice(s, Math.min(e, s + 20));
      if (HDR_EXT.some(x => L.startsWith(x))) { this.addHdr(t.slice(s, e), off, len); return; }
      if (s === e) return;
      this.closeFile();
    }
    this.other(t, s, e);
  }
  hunkHdr(t, s, e, off, len) {
    const L = t.slice(s, e); let m = UNI.exec(L);
    if (m) {
      this.ensureFile(off, len); this.beginHunk(off, B_HH, +m[1], +m[3]);
      this.rOld = m[2] === undefined ? 1 : +m[2]; this.rNew = m[4] === undefined ? 1 : +m[4]; this.oL = +m[1]; this.nL = +m[3];
      this.ck.end = off + len; this.cur.cend = off + len; this.st = HUNK; return true;
    }
    m = /^(@@@+) (.*?) \1/.exec(L);
    if (m) {
      const n = m[1].length - 1, plus = / \+(\d+)(?:,(\d+))?/.exec(m[2]);
      this.ensureFile(off, len); this.beginHunk(off, B_HH | B_COMB, 0, plus ? +plus[1] : 1); this.cur.comb = true; this.pw = n;
      this.ck.end = off + len; this.cur.cend = off + len; this.st = CC; return true;
    }
    return false;
  }
  beginNm(m, off, len) {
    this.ensureFile(off, len); const os = +m[1], ns = +m[4]; this.beginHunk(off, B_HH | B_NORM, os, ns); this.cur.norm = true;
    this.ck.end = off + len; this.cur.cend = off + len; this.st = NM;
  }
  uni(t, s, e, off, len, force) {
    const k0 = this.ck, c = s < e ? t.charCodeAt(s) : -1, exp = this.rOld > 0 || this.rNew > 0, end = off + len; let k = force;
    if (k < 0) {
      if (c === 92) { k0.end = end; this.cur.cend = end; return true; }
      if (c === 32 || (c === -1 && exp)) k = 0;
      else if (c === 43) k = 2;
      else if (c === 45) {
        if (!exp) { const n = e - s; if ((n === 3 && t.startsWith('-- ', s)) || (n === 2 && t.startsWith('--', s))) return false; if (n >= 4 && t.startsWith('--- ', s)) { this.pend = { k: 45, line: t.slice(s, e), off, len }; return true; } }
        k = 1;
      } else return false;
    }
    if (!exp) { k0.flags |= B_BAD; this.cur.bad = true; }
    const rows = k0.rows + k0.runD + k0.runA;
    if (rows >= SPLIT && ((k === 0 && k0.ctxRun >= 8) || rows >= HARD)) { const flags = 0, os = this.oL, ns = this.nL; this.closeChunk(); this.newBlock(off, flags, os, ns); }
    const ck = this.ck;
    if (k === 0) { this.closeRun(); ck.rows++; ck.side++; ck.ctxRun++; this.rOld--; this.rNew--; this.oL++; this.nL++; }
    else if (k === 1) { ck.runD++; ck.ctxRun = 0; this.rOld--; this.oL++; if (this.ws) ck.dk.push(keyOf(t.slice(s + 1, e))); }
    else { ck.runA++; ck.ctxRun = 0; this.rNew--; this.nL++; if (this.ws) ck.ak.push(keyOf(t.slice(s + 1, e))); }
    ck.end = end; this.cur.cend = end; return true;
  }
  cx(t, s, e, off, len) {
    const c = s < e ? t.charCodeAt(s) : -1, k = this.ck, end = off + len;
    if (c === 42) { if (t.startsWith('***************', s)) return false; const m = R_OLD.exec(t.slice(s, e)); if (!m) return false; k.os = +m[1]; this.sec = 0; k.end = end; this.cur.cend = end; return true; }
    if (c === 45 && t.endsWith(' ----') && e - s < 40) { const m = R_NEW.exec(t.slice(s, e)); if (m) { k.ns = +m[1]; this.sec = 1; k.end = end; this.cur.cend = end; return true; } }
    if (c !== 32 && c !== 45 && c !== 43 && c !== 33 && c !== -1) return false;
    if (this.sec === 0) { if (c === 45 || c === 33) { k.runD++; } else { this.closeRun(); k.rows++; k.side++; } }
    else if (c === 43 || c === 33) k.runA++;
    k.end = end; this.cur.cend = end; return true;
  }
  nm(t, s, e, off, len) {
    const c = s < e ? t.charCodeAt(s) : -1, k = this.ck, end = off + len;
    if (c === 60 && t.charCodeAt(s + 1) === 32) k.runD++; else if (c === 62 && t.charCodeAt(s + 1) === 32) k.runA++;
    else if (c === 92 || (c === 45 && e - s === 3)) { /* separator or no-newline marker */ } else return false;
    k.end = end; this.cur.cend = end; return true;
  }
  cc(t, s, e, off, len) {
    const n = this.pw, k = this.ck, end = off + len; if (e - s < n) return false;
    let del = false, add = false;
    for (let i = 0; i < n; i++) { const c = t.charCodeAt(s + i); if (c === 45) del = true; else if (c === 43) add = true; else if (c !== 32) return false; }
    if (del) k.runD++; else if (add) k.runA++; else { this.closeRun(); k.rows++; k.side++; }
    k.end = end; this.cur.cend = end; return true;
  }
  finish() { if (this.pend) { const p = this.pend; this.pend = null; if (this.st === HUNK) this.uni(p.line, 0, p.line.length, p.off, p.len, 1); } if (this.st >= HUNK && this.st !== BIN) this.endBody(); this.closeFile(); }
}
// Convenience for tests / small inputs: index a whole string (offsets are byte offsets).
export function indexText(text, opts) {
  const ix = new Indexer(opts), buf = enc.encode(text); let pos = 0, cs = 0;
  const all = { files: [], blocks: [], names: [] };
  const take = () => { const d = ix.drain(); const n = d.files.off.length, nb = d.blocks.off.length; for (let i = 0; i < n; i++) { const o = {}; for (const k in d.files) o[k] = d.files[k][i]; o.name = d.names[i]; all.files.push(o); } for (let i = 0; i < nb; i++) { const o = {}; for (const k in d.blocks) o[k] = d.blocks[k][i]; all.blocks.push(o); } };
  const lines = text.split('\n'); if (lines[lines.length - 1] === '') lines.pop();
  for (const L of lines) { const len = u8len(L) + 1; ix.feed(L, 0, L.length, pos, len); pos += len; }
  ix.finish(); take(); all.totAdd = ix.totAdd; all.totDel = ix.totDel; all.bad = ix.bad; void cs; void buf; return all;
}

// ---- lazy decoding of one chunk -> rows ----
// row: { k: 0 ctx | 1 del | 2 add | 3 note, o, n (line numbers or 0), t text, off (byte offset), nn (no newline at end), p (combined prefix) }
export function decodeBlock(text, meta) {
  const lines = text.split('\n'); if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let pos = meta.off; const rows = []; let head = null, i = 0;
  const L = n => { let s = lines[n]; const l = u8len(s) + 1; if (s.endsWith('\r')) s = s.slice(0, -1); return [s, l]; };
  const f = meta.flags;
  if (f & B_CTX) {
    let [s, l] = L(0); pos += l; i = 1; const oldR = [], newR = []; let os = meta.os, ns = meta.ns, sec = 0;
    for (; i < lines.length; i++) {
      [s, l] = L(i); const m1 = R_OLD.exec(s), m2 = R_NEW.exec(s);
      if (m1) { os = +m1[1]; sec = 0; head = { os, ns }; pos += l; continue; }
      if (m2) { ns = +m2[1]; sec = 1; pos += l; continue; }
      (sec ? newR : oldR).push({ c: s[0] || ' ', t: s.slice(2), off: pos }); pos += l;
    }
    head = { os, ns, fn: '', oc: 0, nc: 0, label: 'Lines ' + os };
    let a = 0, b = 0, ol = os, nl = ns;
    const O = oldR, N = newR;
    while (a < O.length || b < N.length) {
      let prog = false;
      if (a < O.length && O[a].c !== ' ') { while (a < O.length && O[a].c !== ' ') { const x = O[a++]; rows.push({ k: 1, o: ol++, n: 0, t: x.t, off: x.off }); } prog = true; }
      if (b < N.length && N[b].c !== ' ') { while (b < N.length && N[b].c !== ' ') { const x = N[b++]; rows.push({ k: 2, o: 0, n: nl++, t: x.t, off: x.off }); } prog = true; }
      if (prog) continue;
      if (a < O.length) { const x = O[a++]; rows.push({ k: 0, o: ol++, n: nl++, t: x.t, off: x.off }); if (b < N.length) b++; continue; }
      if (b < N.length) { const x = N[b++]; rows.push({ k: 0, o: ol++, n: nl++, t: x.t, off: x.off }); }
    }
    head.oc = ol - os; head.nc = nl - ns; return { rows, head };
  }
  if (f & B_NORM) {
    const [s0, l0] = L(0); const m = NORMAL.exec(s0); pos += l0; i = 1;
    let ol = m ? +m[1] : 1, nl = m ? +m[4] : 1;
    head = { os: ol, ns: nl, fn: '', label: 'Lines ' + (m ? m[1] + (m[2] ? '–' + m[2] : '') : '?') + (m ? ' → ' + m[4] + (m[5] ? '–' + m[5] : '') : '') };
    for (; i < lines.length; i++) { const [s, l] = L(i); const c = s[0];
      if (c === '<') rows.push({ k: 1, o: ol++, n: 0, t: s.slice(2), off: pos }); else if (c === '>') rows.push({ k: 2, o: 0, n: nl++, t: s.slice(2), off: pos }); else if (c === '\\' && rows.length) rows[rows.length - 1].nn = true;
      pos += l; }
    return { rows, head };
  }
  if (f & B_COMB) {
    const [s0, l0] = L(0); const m = /^(@@@+) (.*?) \1 ?(.*)$/.exec(s0); const w = m ? m[1].length - 1 : 2; pos += l0; i = 1; let nl = meta.ns;
    head = { os: 0, ns: nl, fn: m ? m[3] : '', label: 'Combined diff ' + (m ? m[2] : '') };
    for (; i < lines.length; i++) { const [s, l] = L(i); const p = s.slice(0, w), t = s.slice(w); const del = p.includes('-'), add = p.includes('+');
      if (s[0] === '\\') { if (rows.length) rows[rows.length - 1].nn = true; } else rows.push({ k: del ? 1 : add ? 2 : 0, o: 0, n: del ? 0 : nl++, t, off: pos, p });
      pos += l; }
    return { rows, head };
  }
  let ol = meta.os, nl = meta.ns;
  if (f & B_HH) {
    const [s0, l0] = L(0); const m = UNI.exec(s0); pos += l0; i = 1;
    if (m) { ol = +m[1]; nl = +m[3]; const oc = m[2] === undefined ? 1 : +m[2], nc = m[4] === undefined ? 1 : +m[4]; head = { os: ol, ns: nl, oc, nc, fn: m[5] || '', label: nc ? 'Lines ' + nl + (nc > 1 ? '–' + (nl + nc - 1) : '') : 'Line ' + ol + ' (removed)' }; }
  }
  for (; i < lines.length; i++) {
    const [s, l] = L(i); const c = s.charCodeAt(0);
    if (c === 92) { if (rows.length) rows[rows.length - 1].nn = true; }
    else if (c === 43) rows.push({ k: 2, o: 0, n: nl++, t: s.slice(1), off: pos });
    else if (c === 45) rows.push({ k: 1, o: ol++, n: 0, t: s.slice(1), off: pos });
    else rows.push({ k: 0, o: ol++, n: nl++, t: c === 32 ? s.slice(1) : s, off: pos });
    pos += l;
  }
  return { rows, head };
}

// ---- display items from rows (shared by unified and side-by-side) ----
// returns items: { u: [rowObj,...] for unified order (with .m ws-matched flag via k=0), s: [[left,right],...] side pairs }
export function layoutRows(rows, ws) {
  const uni = [], side = [];
  let i = 0;
  while (i < rows.length) {
    const r = rows[i];
    if (r.k === 0 || r.k === 3) { uni.push(r); side.push([r, r]); i++; continue; }
    const D = [], A = []; let j = i;
    while (j < rows.length && rows[j].k !== 0 && rows[j].k !== 3) { (rows[j].k === 1 ? D : A).push(rows[j]); j++; }
    const ops = layoutRun(ws ? D.map(x => keyOf(x.t)) : [], ws ? A.map(x => keyOf(x.t)) : [], ws);
    if (!ws || !D.length || !A.length) { for (const d of D) uni.push(d); for (const a of A) uni.push(a); for (let q = 0; q < Math.max(D.length, A.length); q++) side.push([D[q] || null, A[q] || null]); }
    else {
      let sd = [], sa = []; const flush = () => { for (let q = 0; q < Math.max(sd.length, sa.length); q++) side.push([sd[q] || null, sa[q] || null]); sd = []; sa = []; };
      for (const [ty, di, ai] of ops) {
        if (ty === 1) { uni.push(D[di]); sd.push(D[di]); } else if (ty === 2) { uni.push(A[ai]); sa.push(A[ai]); }
        else { flush(); const d = D[di], a = A[ai], m = { k: 0, o: d.o, n: a.n, t: a.t, off: a.off, ws: true, nn: a.nn }; uni.push(m); side.push([m, m]); }
      }
      flush();
    }
    i = j;
  }
  return { uni, side };
}

// ---- format-patch / git log -p header card ----
function qdec(s) {
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (m, cs, e, d) => {
    try { let bytes; if (/b/i.test(e)) { const b = atob(d); bytes = Uint8Array.from(b, c => c.charCodeAt(0)); } else { const a = []; d = d.replace(/_/g, ' '); for (let i = 0; i < d.length; i++) { if (d[i] === '=' && /^[0-9a-f]{2}$/i.test(d.slice(i + 1, i + 3))) { a.push(parseInt(d.slice(i + 1, i + 3), 16)); i += 2; } else a.push(...enc.encode(d[i])); } bytes = Uint8Array.from(a); } return new TextDecoder(cs).decode(bytes); } catch { return m; }
  }).replace(/\?=\s+=\?/g, '');
}
export function parseMail(text) {
  const lines = text.split('\n').map(l => l.replace(/\r$/, ''));
  let st = 0; for (let i = lines.length - 1; i >= 0; i--) if (MAILFROM.test(lines[i]) || /^commit [0-9a-f]{7,40}/.test(lines[i])) { st = i; break; }
  const hd = {}; let i = st, key = '', commit = false; const first = lines[i] || '';
  if (/^commit /.test(first)) { commit = true; hd.commit = first.slice(7, 47); }
  i++;
  for (; i < lines.length && lines[i] !== ''; i++) {
    const m = /^([A-Za-z-]+):\s?(.*)$/.exec(lines[i]);
    if (/^[ \t]/.test(lines[i]) && key) hd[key] += ' ' + lines[i].trim(); else if (m) { key = m[1].toLowerCase(); if (!(key in hd)) hd[key] = m[2]; }
  }
  i++;
  const body = []; let stat = [];
  for (; i < lines.length; i++) { if (!commit && lines[i] === '---') { i++; break; } body.push(commit ? lines[i].replace(/^ {4}/, '') : lines[i]); }
  if (!commit) for (; i < lines.length && stat.length < 400; i++) stat.push(lines[i]); else { /* log -p: stat follows the message */ }
  while (body.length && body[body.length - 1] === '') body.pop(); while (stat.length && stat[stat.length - 1] === '') stat.pop();
  let subject = hd.subject !== undefined ? qdec(hd.subject) : null;
  if (commit && subject === null) { subject = body[0] || ''; body.shift(); while (body[0] === '') body.shift(); }
  const from = hd.from !== undefined ? qdec(hd.from) : hd.author !== undefined ? qdec(hd.author) : null;
  if (subject === null && from === null) return null;
  const tag = /^\[(PATCH[^\]]*)\]\s*/.exec(subject || ''); if (tag) subject = subject.slice(tag[0].length);
  return { subject: subject || '', tag: tag ? tag[1] : '', from: from || '', date: hd.date || '', commit: hd.commit || '', body: body.join('\n'), stat: stat.join('\n') };
}
