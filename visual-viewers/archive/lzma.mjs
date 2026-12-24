// MIT License. Copyright (c) HMP Web contributors.
// Clean-room LZMA and LZMA2 decoders written from the public LZMA specification (Igor Pavlov, public domain). The output is decoded into one
// preallocated buffer that doubles as the dictionary, so the caller must know the unpacked size (7z always does). When the unpacked size is
// bigger than dictionary + slack the buffer is a sliding window instead (dictionary size + slack, never the whole output): the finished part
// is handed out in chunks (lzmaStream / lzma2Stream), the last `dictionary` bytes are moved to the front and decoding goes on.
import { ArchiveError } from './common.mjs?v=8eefb130';
export class LzmaError extends Error { constructor(m = 'corrupt') { super(m); this.name = 'LzmaError'; this.code = 'corrupt'; } }
const IS_MATCH = 0, IS_REP = 192, IS_REP_G0 = 204, IS_REP_G1 = 216, IS_REP_G2 = 228, IS_REP0_LONG = 240, POS_SLOT = 432, SPEC_POS = 688, ALIGN = 803, LEN = 819, REP_LEN = 819 + 514, LITERAL = 1847;
const NEXT_LIT = [0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 4, 5], NEXT_MATCH = [7, 7, 7, 7, 7, 7, 7, 10, 10, 10, 10, 10], NEXT_REP = [8, 8, 8, 8, 8, 8, 8, 11, 11, 11, 11, 11], NEXT_SHORT = [9, 9, 9, 9, 9, 9, 9, 11, 11, 11, 11, 11];
export class LzmaDecoder {
  constructor(out) { this.out = out; this.op = 0; this.state = 0; this.r0 = this.r1 = this.r2 = this.r3 = 0; this.lc = this.lp = this.pb = 0; this.probs = null; this.dictStart = 0; this.ip = 0; this.range = 0; this.code = 0; this.rem = 0; }
  setProps(lc, lp, pb) { if (lc > 8 || lp > 4 || pb > 4) throw new LzmaError(); this.lc = lc; this.lp = lp; this.pb = pb; this.probs = new Uint16Array(LITERAL + (0x300 << (lc + lp))); this.resetState(); }
  resetState() { this.probs.fill(1024); this.state = 0; this.r0 = this.r1 = this.r2 = this.r3 = 0; }
  // Decode one range-coded stream from src[ip..ie) until the output position reaches `limit` (or the end marker). Returns true at the end marker.
  // resume: continue the stream of the previous call (no new 5-byte start); more: the input goes on after ie, so stop with 64 bytes in hand (this.ip is where it stopped).
  decode(src, ip, ie, limit, resume = false, more = false) {
    const out = this.out, P = this.probs, lc = this.lc, lpm = (1 << this.lp) - 1, pbm = (1 << this.pb) - 1;
    let op = this.op, state = this.state, r0 = this.r0, r1 = this.r1, r2 = this.r2, r3 = this.r3;
    let code, range;
    if (resume) { code = this.code; range = this.range; }
    else {
      if (ie - ip < 5 || src[ip] !== 0) throw new LzmaError();
      code = ((src[ip + 1] << 24) | (src[ip + 2] << 16) | (src[ip + 3] << 8) | src[ip + 4]) >>> 0; range = 0xffffffff; ip += 5;
    }
    const ipMax = more ? ie - 64 : Infinity; // a symbol reads at most about 50 bytes
    let rem = resume ? this.rem : 0; // rest of a match that did not fit before `limit` (the window end): finished first
    if (rem > 0) { let n = Math.min(rem, limit - op), s = op - r0 - 1; rem -= n; if (r0 + 1 >= n) { out.copyWithin(op, s, s + n); op += n; } else for (; n > 0; n--) out[op++] = out[s++]; }
    const bit = i => {
      if (range < 0x1000000) { if (ip >= ie) throw new LzmaError(); range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; }
      const p = P[i], bound = (range >>> 11) * p;
      if (code < bound) { range = bound; P[i] = p + ((2048 - p) >>> 5); return 0; }
      range -= bound; code -= bound; P[i] = p - (p >>> 5); return 1;
    };
    const tree = (base, n) => { let m = 1; for (let i = 0; i < n; i++) m = (m << 1) | bit(base + m); return m - (1 << n); };
    const rtree = (base, n) => { let m = 1, s = 0; for (let i = 0; i < n; i++) { const b = bit(base + m); m = (m << 1) | b; s |= b << i; } return s; };
    const direct = n => { let r = 0; for (let i = 0; i < n; i++) { if (range < 0x1000000) { if (ip >= ie) throw new LzmaError(); range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; } range >>>= 1; let b = 0; if (code >= range) { code -= range; b = 1; } r = ((r << 1) | b) >>> 0; } return r; };
    // length coder: choice, choice2, 16 low trees and 16 mid trees (one per position state, 8 slots each) and one 256-slot high tree
    const lenPs = (base, ps) => { if (!bit(base)) return tree(base + 2 + (ps << 3), 3); return bit(base + 1) ? 16 + tree(base + 258, 8) : 8 + tree(base + 130 + (ps << 3), 3); };
    while (op < limit && ip < ipMax) {
      const ps = op & pbm;
      if (!bit(IS_MATCH + (state << 4) + ps)) {
        const prev = op > this.dictStart ? out[op - 1] : 0, lit = LITERAL + 0x300 * ((((op & lpm) << lc) + (prev >> (8 - lc))));
        let sym = 1;
        if (state >= 7) { let mb = out[op - r0 - 1]; do { const m = (mb >> 7) & 1; mb <<= 1; const b = bit(lit + ((1 + m) << 8) + sym); sym = (sym << 1) | b; if (m !== b) break; } while (sym < 0x100); }
        while (sym < 0x100) sym = (sym << 1) | bit(lit + sym);
        out[op++] = sym & 255; state = NEXT_LIT[state]; continue;
      }
      let length;
      if (bit(IS_REP + state)) {
        if (op === this.dictStart) throw new LzmaError();
        if (!bit(IS_REP_G0 + state)) {
          if (!bit(IS_REP0_LONG + (state << 4) + ps)) { out[op] = out[op - r0 - 1]; op++; state = NEXT_SHORT[state]; continue; }
        } else {
          let d; if (!bit(IS_REP_G1 + state)) d = r1; else { if (!bit(IS_REP_G2 + state)) d = r2; else { d = r3; r3 = r2; } r2 = r1; }
          r1 = r0; r0 = d;
        }
        length = lenPs(REP_LEN, ps) + 2; state = NEXT_REP[state];
      } else {
        r3 = r2; r2 = r1; r1 = r0; length = lenPs(LEN, ps) + 2; state = NEXT_MATCH[state];
        const lenState = length - 2 < 4 ? length - 2 : 3, slot = tree(POS_SLOT + (lenState << 6), 6);
        if (slot < 4) r0 = slot;
        else {
          const nd = (slot >> 1) - 1; r0 = ((2 | (slot & 1)) << nd) >>> 0;
          if (slot < 14) r0 += rtree(SPEC_POS + r0 - slot - 1, nd); else { r0 = (r0 + (direct(nd - 4) << 4)) >>> 0; r0 = (r0 + rtree(ALIGN, 4)) >>> 0; if (r0 === 0xffffffff) { this.op = op; this.state = state; this.ip = ip; return true; } }
        }
      }
      if (r0 >= op - this.dictStart) throw new LzmaError();
      let n = Math.min(length, limit - op), s = op - r0 - 1; rem = length - n;
      if (r0 + 1 >= n) { out.copyWithin(op, s, s + n); op += n; } else for (; n > 0; n--) out[op++] = out[s++];
    }
    this.op = op; this.state = state; this.r0 = r0; this.r1 = r1; this.r2 = r2; this.r3 = r3; this.ip = ip; this.code = code; this.range = range; this.rem = rem; return false;
  }
}
const MIB = 1 << 20, MAX_WINDOW = 1024 * MIB; // a dictionary above 1 GiB is refused politely (code 'window-too-big')
// Output window for `size` unpacked bytes: dictionary `dict`, chunk = the most one LZMA2 chunk (or a run of symbols) may add at once.
function makeWindow(dict, size, chunk) {
  const W = Math.max(4096, Math.min(dict, size)), B = Math.min(size, W + Math.max(chunk, 4 * MIB, W >>> 2));
  if (B > MAX_WINDOW + 8 * MIB && B < size) throw new ArchiveError('window-too-big');
  try { return { W, B, out: new Uint8Array(B) }; } catch { throw new ArchiveError('window-too-big'); }
}
// The decoding core is a synchronous generator so that the whole-buffer and the streaming callers share ONE implementation.
// io = { buf, pos, eof, from, to }: buf[pos..] is the unread input. It yields 0 = "give me more input" (the driver appends to buf and may set eof),
// 1 = "win[from..to) is finished output" (the driver takes it before resuming). Returns the window.
function* core(io, kind, props, size, dictSize, whole = false) {
  let dict = dictSize, lc = 0, lp = 0, pb = 0;
  if (kind === 1) {
    if (props.length < 5) throw new LzmaError(); let p = props[0]; if (p >= 225) throw new LzmaError();
    lc = p % 9; p = (p / 9) | 0; lp = p % 5; pb = (p / 5) | 0; dict = (props[1] | (props[2] << 8) | (props[3] << 16) | (props[4] << 24)) >>> 0;
  }
  if (whole) dict = size; // whole-buffer use: the window is the output
  const { W, B, out } = makeWindow(dict, size, kind === 2 ? 2 * MIB + 65536 : 0), d = new LzmaDecoder(out); io.win = out;
  let shift = 0, flushed = 0; // absolute position of out[0]; first byte of out not yet handed out
  const give = function* () { if (d.op > flushed) { io.from = flushed; io.to = d.op; flushed = d.op; yield 1; } };
  const slide = function* () { // the window is full: hand out what is finished, keep the last W bytes
    yield* give(); const cut = (d.op - Math.min(W, d.op)) & ~15, keep = d.op - cut; // cut is a multiple of 16: the position bits (lp, pb <= 4) must not change
    if (cut > 0) { out.copyWithin(0, cut, d.op); shift += cut; d.op = keep; flushed = keep; d.dictStart = Math.max(0, d.dictStart - cut); }
  };
  const have = function* (n) { while (!io.eof && io.buf.length - io.pos < n) yield 0; return io.buf.length - io.pos >= n; };
  if (kind === 1) {
    d.setProps(lc, lp, pb); let resume = false;
    while (shift + d.op < size) {
      yield* have(80);
      if (d.op >= B) yield* slide();
      const limit = Math.min(B, d.op + (size - shift - d.op));
      const end = d.decode(io.buf, io.pos, io.buf.length, limit, resume, !io.eof); resume = true; io.pos = d.ip;
      if (end) break;
      if (d.op < limit && io.eof) throw new LzmaError(); // input ran out
      if (d.op - flushed >= MIB) yield* give();
    }
  } else {
    let havePropsAfterReset = false, needDict = true;
    for (;;) {
      if (!(yield* have(1))) break; const c = io.buf[io.pos]; if (c === 0) { io.pos++; break; }
      if (!(yield* have(6)) && io.buf.length - io.pos < (c < 0x80 ? 3 : 5)) throw new LzmaError();
      let ip = io.pos + 1;
      if (c < 0x80) {
        if (c > 2) throw new LzmaError();
        const n = ((io.buf[ip] << 8) | io.buf[ip + 1]) + 1;
        if (!(yield* have(3 + n))) throw new LzmaError();
        if (c === 1) { d.dictStart = d.op; needDict = false; } else if (needDict) throw new LzmaError();
        if (shift + d.op + n > size) throw new LzmaError();
        if (d.op + n > B) yield* slide();
        out.set(io.buf.subarray(io.pos + 3, io.pos + 3 + n), d.op); d.op += n; io.pos += 3 + n;
      } else {
        const un = (((c & 31) << 16) | (io.buf[ip] << 8) | io.buf[ip + 1]) + 1, pk = ((io.buf[ip + 2] << 8) | io.buf[ip + 3]) + 1, mode = (c >> 5) & 3, hdr = mode >= 2 ? 6 : 5;
        if (!(yield* have(hdr + pk))) throw new LzmaError();
        ip = io.pos + 5; // the driver may have replaced io.buf while we waited
        if (mode === 3) { d.dictStart = d.op; needDict = false; } else if (needDict) throw new LzmaError();
        if (mode >= 2) { let p = io.buf[ip++]; if (p >= 225) throw new LzmaError(); const l = p % 9; p = (p / 9) | 0; if (l + (p % 5) > 4) throw new LzmaError(); d.setProps(l, p % 5, (p / 5) | 0); havePropsAfterReset = true; }
        else if (!havePropsAfterReset) throw new LzmaError();
        else if (mode === 1) d.resetState();
        if (shift + d.op + un > size) throw new LzmaError();
        if (d.op + un > B) yield* slide();
        const target = d.op + un; d.decode(io.buf, ip, ip + pk, target); if (d.op !== target) throw new LzmaError(); io.pos = ip + pk;
      }
      if (d.op - flushed >= MIB) yield* give();
    }
  }
  if (shift + d.op !== size) throw new LzmaError();
  yield* give(); return out;
}
// Whole-buffer use: props = 5 bytes (lc/lp/pb byte + 32-bit dictionary size). Returns a Uint8Array of `size` bytes.
function run(src, kind, props, size, dict) {
  const io = { buf: src, pos: 0, eof: true, from: 0, to: 0 }, it = core(io, kind, props, size, dict, true);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
export const lzmaDecode = (src, props, size) => run(src, 1, props, size, 0);
export const lzma2Decode = (src, size) => run(src, 2, null, size, size);
// Streaming use: input = async iterable of Uint8Array; yields the unpacked bytes in chunks (a chunk is only valid until the next one is requested).
// Memory: dictionary + a few MiB, however large `size` is. Throws ArchiveError('window-too-big') for a dictionary above 1 GiB.
async function* stream(input, kind, props, size, dict) {
  const io = { buf: new Uint8Array(0), pos: 0, eof: false, from: 0, to: 0, win: null }, it = core(io, kind, props, size, dict), src = input[Symbol.asyncIterator]();
  try {
    for (;;) {
      const r = it.next(); if (r.done) return;
      if (r.value === 1) { yield io.win.subarray(io.from, io.to); continue; }
      const n = await src.next(); // r.value === 0: append the next input chunk to the unread rest
      if (n.done) { io.eof = true; continue; }
      const rest = io.buf.length - io.pos, nb = new Uint8Array(rest + n.value.length); nb.set(io.buf.subarray(io.pos)); nb.set(n.value, rest); io.buf = nb; io.pos = 0;
    }
  } finally { await src.return?.(); }
}
export const lzmaStream = (input, props, size) => stream(input, 1, props, size, 0);
export const lzma2Stream = (input, dictProp, size) => stream(input, 2, null, size, dictProp === 40 ? 0xffffffff : dictProp > 40 ? 0 : (2 | (dictProp & 1)) * 2 ** ((dictProp >> 1) + 11));
