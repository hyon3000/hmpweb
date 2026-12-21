// SPDX-License-Identifier: GPL-3.0-or-later
// Binary NoteWorthy Composer (.nwc) reader for the 2.0x file family. Written fresh for HMP: the layout below was derived only by analysing
// private sample files and by logic (bar lengths must add up, lyric counts, key signatures, pitch ranges); no existing converter or viewer
// code for this format was read, copied, translated or ported. See ../NWC-BINARY-NOTES.md for the validated and the guessed parts.
//
// Pipeline: container (plain, or "[NWZ]" + zlib) -> classic stream ("[NoteWorthy ArtWare]" ... "[NoteWorthy Composer]") -> header, fonts,
// then staff after staff: staff header, lyric blocks, object records. Every record is turned into one line of the documented .nwctxt text
// grammar and fed to the existing text reader (parseNwctxt), so everything downstream is shared. Records are read with a small pull
// buffer, so memory stays flat for any file size; only the current record, one staff header and one lyric block are held.
//
// Files saved by NoteWorthy 2.75 carry the .nwctxt text itself inside the container: those are detected and passed straight through.
//
// Anything that is not understood ends the parse with the friendly error "This NoteWorthy file version is not supported yet"
// (when nothing was decoded) or ends the score at that point (when earlier records were decoded). Never a raw exception.
import { ConvertError, NWC_UNSUPPORTED, BAD_FILE, chunkIter } from './common.js';
import { parseNwctxt } from './nwctxt.js';
import { findSkip, endingLine, SKIP_WARNING } from './nwc-binary-ext.js';

const CLASSIC = '[NoteWorthy Composer]';
const TEXT_MAGIC = '!NoteWorthyComposer(';
const enc = new TextEncoder();
let dec1252;
try { dec1252 = new TextDecoder('windows-1252'); } catch { dec1252 = new TextDecoder('latin1'); }

class Unsupported extends Error {}

// ---------- pull reader over an async iterable of Uint8Array ----------
class Reader {
  constructor(it, first) { this.it = it; this.buf = first || new Uint8Array(0); this.p = 0; this.eof = false; }
  async fill(n) {
    while (this.buf.length - this.p < n && !this.eof) {
      let r;
      try { r = await this.it.next(); } catch (e) { throw e instanceof ConvertError ? e : new ConvertError(BAD_FILE); }
      if (r.done) { this.eof = true; break; }
      const v = r.value; if (!v || !v.length) continue;
      if (this.p >= this.buf.length) { this.buf = v; this.p = 0; }
      else { const rest = this.buf.length - this.p, nb = new Uint8Array(rest + v.length); nb.set(this.buf.subarray(this.p)); nb.set(v, rest); this.buf = nb; this.p = 0; }
    }
    return this.buf.length - this.p >= n;
  }
  async peek(n) { await this.fill(n); return this.buf.subarray(this.p, Math.min(this.buf.length, this.p + n)); }
  async take(n) { if (!(await this.fill(n))) throw new ConvertError(BAD_FILE); const o = this.buf.slice(this.p, this.p + n); this.p += n; return o; }
  async skip(n) { if (!(await this.fill(n))) throw new ConvertError(BAD_FILE); this.p += n; }
  async u8() { await this.skip(1); return this.buf[this.p - 1]; }
  async u16() { const b = await this.take(2); return b[0] | (b[1] << 8); }
  async i16() { const v = await this.u16(); return (v << 16) >> 16; }
  async cbytes() { // NUL terminated byte string (terminator consumed, not returned)
    for (let scanned = 0; ;) {
      const i = this.buf.indexOf(0, this.p + scanned);
      if (i >= 0) { const s = this.buf.slice(this.p, i); this.p = i + 1; return s; }
      const avail = this.buf.length - this.p;
      if (this.eof || avail > 1 << 20) throw new ConvertError(BAD_FILE);
      scanned = avail; await this.fill(avail + 1);
      if (this.buf.length - this.p === avail) throw new ConvertError(BAD_FILE);
    }
  }
  async cstr() { return dec1252.decode(await this.cbytes()); }
}

// ---------- container ----------
function zlibAt(h, from, to) {
  for (let i = from; i + 1 < Math.min(h.length, to); i++) if (h[i] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(h[i + 1]) && ((h[i] << 8) | h[i + 1]) % 31 === 0) return i;
  return -1;
}
function inflated(first, it) {
  if (typeof DecompressionStream === 'undefined') throw new ConvertError(NWC_UNSUPPORTED);
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter(), reader = ds.readable.getReader();
  let stop = false;
  (async () => { // feed compressed chunks as they arrive; errors surface on the reading side
    try {
      if (first.length) await w.write(first);
      for (;;) { const r = await it.next(); if (r.done || stop) break; await w.write(r.value); }
      await w.close();
    } catch { try { await w.abort(); } catch { /* ignore */ } }
  })().catch(() => {});
  return (async function* () {
    try { for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; } }
    catch { throw new ConvertError(NWC_UNSUPPORTED); }
    finally { stop = true; try { await reader.cancel(); } catch { /* ignore */ } }
  })();
}
const ascii = (u8, a, b) => { let s = ''; for (let i = a; i < b && i < u8.length; i++) s += String.fromCharCode(u8[i]); return s; };

// ---------- tables (validated ones are marked in NWC-BINARY-NOTES.md) ----------
const DUR = ['Whole', 'Half', '4th', '8th', '16th', '32nd', '64th'];
const DYN = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
const DYNVEL = [10, 30, 45, 60, 75, 92, 108, 127];
const CLEF = ['Treble', 'Bass', 'Alto', 'Tenor'];
const BAR = ['', 'Double', 'SectionOpen', 'SectionClose', 'LocalRepeatOpen', 'LocalRepeatClose', 'MasterRepeatOpen', 'MasterRepeatClose'];
const BASE = ['Eighth', 'Eighth Dotted', 'Quarter', 'Quarter Dotted', 'Half', 'Half Dotted'];
const FLOW = ['Coda', 'Segno', 'Fine', 'ToCoda', 'DaCapo', 'DCalCoda', 'DCalFine', 'DalSegno', 'DSalCoda', 'DSalFine'];
const FONTS = ['StaffItalic', 'StaffBold', 'StaffLyric', 'PageTitleText', 'PageText', 'PageSmallText', 'User1', 'User2', 'User3', 'User4', 'User5', 'User6'];
const ACC = ['#', 'b', 'n', 'x', 'v'];
const SHARPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'], FLATS = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
const q = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n|\r|\n/g, '\\n') + '"';
const i8 = v => (v << 24) >> 24;
const u16at = (b, i) => b[i] | (b[i + 1] << 8);

function keySig(flats, sharps) {
  const out = [];
  for (const L of SHARPS) if (sharps >> ((L.charCodeAt(0) - 65 + 7 - 0) % 7 === 0 ? 0 : 0) & 0) out.push(L); // placeholder never used
  out.length = 0;
  const bit = L => (L.charCodeAt(0) - 65); // A=0 .. G=6, bit i <-> letter 'A'+i (validated with three keys)
  for (const L of SHARPS) if ((sharps >> bit(L)) & 1) out.push(L + '#');
  for (const L of FLATS) if ((flats >> bit(L)) & 1) out.push(L + 'b');
  return out.join(',');
}
const posOf = b => {
  const a = ACC[b[10] & 7] || '';
  return a + i8(b[9]) + ((b[10] & 0x40) ? '^' : '');
};
const durOf = b => (DUR[b[3] & 7] || '4th') + ((b[7] & 4) ? ',Dotted' : '');
const stemOpt = b => { const s = b[5] & 0x30; return s === 0x10 ? '|Opts:Stem=Up' : s === 0x20 ? '|Opts:Stem=Down' : ''; };

// Record decoders: object type id -> (record bytes in normal layout, extra) => nwctxt line(s) or ''. Types that are read by length only
// (instrument change, pedal, MPC, tempo/dynamic variance, performance style) decode to nothing yet.
export const RECORD_DECODERS = {
  0: b => `|Clef|Type:${CLEF[u16at(b, 3)] || 'Treble'}` + ((u16at(b, 5) === 1) ? '|OctaveShift:Octave Up' : (u16at(b, 5) === 2) ? '|OctaveShift:Octave Down' : ''),
  1: b => { const s = keySig(u16at(b, 3), u16at(b, 5)); return `|Key|Signature:${s || 'C'}`; },
  2: b => {
    const st = b[3] & 0x7f, name = BAR[st];
    let l = '|Bar'; if (name) l += `|Style:${name}`;
    if ((st === 5 || st === 7) && b[4] >= 2) l += `|Repeat:${b[4]}`;
    if (b[3] & 0x80) l += '|SysBreak:Y';
    return l;
  },
  5: b => {
    const n = u16at(b, 3), d = 1 << Math.min(u16at(b, 5), 6), st = u16at(b, 7);
    return `|TimeSig|Signature:${(st === 1 && n === 4 && d === 4) ? 'Common' : (st === 2 && n === 2 && d === 2) ? 'AllaBreve' : n + '/' + d}`;
  },
  6: (b, e) => `|Tempo|Tempo:${u16at(b, 5)}|Base:${BASE[b[7]] || 'Quarter'}` + (e.str ? `|Text:${q(e.str)}` : '') + `|Pos:${i8(b[3])}`,
  7: b => {
    let s = b[5]; if (s > 7) { const v = u16at(b, 6); let best = 4, d = 1e9; DYNVEL.forEach((x, i) => { if (Math.abs(x - v) < d) { d = Math.abs(x - v); best = i; } }); s = best; }
    return `|Dynamic|Style:${DYN[s]}|Pos:${i8(b[3])}`;
  },
  8: b => `|Note|Dur:${durOf(b)}|Pos:${posOf(b)}${stemOpt(b)}`,
  9: b => `|Rest|Dur:${durOf(b)}${stemOpt(b) ? '' : ''}`,
  10: (b, e) => `|Chord|Dur:${durOf(b)}|Pos:${e.members.map(posOf).join(',')}${stemOpt(b)}`,
  12: b => FLOW[u16at(b, 5)] ? `|Flow|Style:${FLOW[u16at(b, 5)]}|Pos:${i8(b[3])}` : '',
  17: (b, e) => `|Text|Text:${q(e.str)}|Font:${FONTS[b[5]] || 'StaffItalic'}|Pos:${i8(b[3])}`,
};
const SKIPPED = new Set([4, 11, 13, 14, 15, 16]);

// ---------- era (differences between the saved-by builds seen) ----------
function eraOf(b0, minor) {
  const v22 = minor >= 2;
  return {
    v22,
    lines: v22 || b0 >= 75,            // staff header carries a lines byte
    lhn: (!v22 && b0 < 70) ? 6 : 7,     // lyric header length
    nl: (!v22 && b0 < 75) ? 13 : 11,    // note/rest record length
    b1: v22 && b0 === 1,                // earliest 2.02 build seen (one sample): different staff header
    old: !v22 && b0 < 70,               // records lack the byte after the type id
  };
}

// Reads one object record; returns {t, b (normal layout), str?, members?} or throws Unsupported.
async function readObj(r, E) {
  const t = u16at(await r.peek(2), 0);
  const sh = E.old ? 1 : 0;
  const norm = raw => { if (!sh) return raw; const nb = new Uint8Array(raw.length + 1); nb[0] = raw[0]; nb[1] = raw[1]; nb.set(raw.subarray(2), 3); return nb; };
  const fixed = n => r.take(n - sh).then(norm);
  switch (t) {
    case 0: return { t, b: await fixed(7) };
    case 1: return { t, b: await fixed(13) };
    case 2: return { t, b: await fixed(5) };
    case 4: return { t, b: await fixed(11) };
    case 5: return { t, b: await fixed(9) };
    case 6: { const b = await fixed(8); return { t, b, str: await r.cstr() }; }
    case 7: return { t, b: await fixed(10) };
    case 9: return { t, b: await fixed(11) };
    case 8: {
      let raw = await r.take(E.nl - sh);
      if (raw[10 - sh] & 0x40) { const extra = await r.take(1); const n2 = new Uint8Array(raw.length + 1); n2.set(raw); n2[raw.length] = extra[0]; raw = n2; }
      return { t, b: norm(raw) };
    }
    case 10: {
      const head = E.old ? 16 : E.nl === 13 ? 17 : 11 + 0;
      const hb = await r.take(E.old ? 16 : E.nl === 13 ? 17 : 13);
      const count = E.old ? u16at(hb, 14) : E.nl === 13 ? u16at(hb, 15) : u16at(hb, 11);
      void head;
      const members = [];
      for (let i = 0; i < count; i++) {
        const raw = await r.take(E.nl - sh);
        members.push(norm(raw));
      }
      const hn = norm(hb.subarray(0, E.old ? 10 : 11));
      return { t, b: hn, members };
    }
    case 11: return { t, b: await fixed(6) };
    case 12: return { t, b: await fixed(E.old ? 9 : 7) };
    case 13: return { t, b: await fixed(37) };
    case 14: return { t, b: await fixed(7) };
    case 15: return { t, b: await fixed(6) };
    case 16: return { t, b: await fixed(6) };
    case 17: { const b = await fixed(6); return { t, b, str: await r.cstr() }; }
    default: { // unknown record type (Ending, rest chord, newer types): never truncate the score. Find its length and skip it.
      const win = await r.peek(300), sk = findSkip(win, E);
      if (!sk) throw new Unsupported('record type ' + t);
      const raw = await r.take(sk.n);
      return { t, b: raw, skipped: true, end: !!sk.end, resync: sk.resync };
    }
  }
}

// ---------- lyric block text ----------
function lyricText(blk) {
  const toks = []; let s = 2;
  while (s < blk.length) { let e = blk.indexOf(0, s); if (e < 0) e = blk.length; if (e === s) break; toks.push(dec1252.decode(blk.subarray(s, e))); s = e + 1; }
  let out = '', lineStart = true;
  for (let i = 0; i < toks.length; i++) {
    let t = toks[i];
    if (t[0] === '\r') { out += ' '; t = t.slice(1); lineStart = true; }
    else if (t[0] === ' ') { out += ' '; t = t.slice(1); }
    else if (t[0] === '-' && i > 0) { out += '-'; t = t.slice(1); }
    if (i === 0) lineStart = true;
    if (lineStart && /^\d+\.\s*/.test(t) || (lineStart && /^\d+$/.test(t))) t = t.replace(/^\d+\.?\s*/, ''); // verse numbers are not syllables
    lineStart = false;
    if (!t) continue;
    out += t.replace(/\\/g, '\\\\').replace(/-/g, '\\-').replace(/\s+/g, ' '.length ? '_' : '_');
  }
  return out.trim();
}

// ---------- classic stream -> nwctxt text ----------
async function* classicToText(r, info) {
  const emit = []; let size = 0;
  const flush = function* (force) { if (emit.length && (force || size > 32768)) { yield enc.encode(emit.join('\n') + '\n'); emit.length = 0; size = 0; } };
  const put = l => { if (l) { emit.push(l); size += l.length + 1; } };
  let decoded = 0;

  const head = await r.peek(1024);
  if (ascii(head, 0, TEXT_MAGIC.length) === TEXT_MAGIC) { info.kind = 'text'; for (;;) { const c = await r.peek(1 << 16); if (!c.length) break; const o = c.slice(); r.p += o.length; yield o; } return; }
  const at = ascii(head, 0, head.length).indexOf(CLASSIC);
  if (at < 0) throw new ConvertError(NWC_UNSUPPORTED);
  await r.skip(at + CLASSIC.length + 1);
  const b0 = await r.u8(), minor = await r.u8(), major = await r.u8();
  info.version = { b0, major, minor };
  if (major !== 2 || minor > 2) throw new ConvertError(NWC_UNSUPPORTED);
  await r.skip(3);
  // NoteWorthy 2.75 stores the .nwctxt text inside: pass it through unchanged.
  const ahead = await r.peek(400);
  const ti = ascii(ahead, 0, ahead.length).indexOf(TEXT_MAGIC);
  if (ti >= 0) {
    info.kind = 'embedded-text';
    await r.skip(ti);
    for (;;) { const c = await r.peek(1 << 16); if (!c.length) break; const o = c.slice(); r.p += o.length; yield o; }
    return;
  }
  const E = eraOf(b0, minor);
  info.era = E;
  await r.cbytes(); await r.cbytes(); await r.skip(10); // registered user name and key
  const sg = { title: await r.cstr(), author: await r.cstr() };
  if (E.v22) sg.lyricist = await r.cstr();
  sg.c1 = await r.cstr(); sg.c2 = await r.cstr(); sg.comments = await r.cstr();
  await r.cbytes(); await r.cbytes(); await r.skip(4); await r.cbytes(); // page flags, paper tag, flags, margins text (not used)
  await r.skip(E.v22 ? 37 : 36);
  const staffSize = await r.u16();
  put('!NoteWorthyComposer(2.75)');
  put(`|SongInfo|Title:${q(sg.title)}|Author:${q(sg.author)}|Lyricist:${q(sg.lyricist || '')}|Copyright1:${q(sg.c1)}|Copyright2:${q(sg.c2)}` + (sg.comments ? `|Comments:${q(sg.comments)}` : ''));
  if (staffSize >= 1 && staffSize <= 64) put(`|PgSetup|StaffSize:${staffSize}`);
  // fonts: name\0, style, size, 0, 0 (10 or 12 of them)
  for (let i = 0; i < 16; i++) {
    const h = await r.peek(64); let e = 0;
    while (e < h.length && e < 48 && h[e] >= 0x20 && h[e] < 0x7f) e++;
    if (e === 0 || h[e] !== 0 || e + 4 >= h.length || !(h[e + 1] < 8 && h[e + 2] > 0 && h[e + 2] < 100 && h[e + 3] === 0 && h[e + 4] <= 2)) break; // last byte = character set (2 = symbol, e.g. the music font)
    const name = ascii(h, 0, e), style = h[e + 1], size = h[e + 2];
    await r.skip(e + 5);
    if (FONTS[i]) put(`|Font|Style:${FONTS[i]}|Typeface:${q(name)}|Size:${size}|Bold:${style & 1 ? 'Y' : 'N'}|Italic:${style & 2 ? 'Y' : 'N'}|CharSet:0`);
  }
  await r.skip(E.v22 ? 5 : 4);
  const nstaves = await r.u16();
  if (!nstaves || nstaves > 256) throw new ConvertError(NWC_UNSUPPORTED);

  for (let si = 0; si < nstaves; si++) {
    try {
      if (E.v22 && !E.b1) await r.skip(4);
      const name = await r.cstr(), group = await r.cstr();
      if (E.b1) { await r.skip(1); await r.cstr(); } // build 1 (one sample): a style word ("Hidden") sits before the 11 bytes
      await r.skip(11);
      const patch = await r.u16();
      let dynvel = null; if (E.v22) dynvel = [...await r.take(8)];
      const chan = await r.u16(), top = await r.i16(), bot = await r.u16();
      await r.skip(E.lines ? 2 : 1);
      const x = await r.take(7); // [b2][trans i16][volume][?][pan][?]
      const trans = i8(x[1]) | (x[2] << 8) ? ((x[1] | (x[2] << 8)) << 16) >> 16 : 0, vol = x[3], pan = x[5];
      const lh = await r.take(E.lhn);
      const hasLy = E.lhn === 6 ? (lh[0] | lh[1]) : (lh[1] | lh[2]);
      const nLy = E.lhn === 6 ? u16at(lh, 2) : u16at(lh, 3);
      const lyr = [];
      if (hasLy) {
        await r.skip(2); const bs = await r.u16(); await r.skip(2);
        for (let k = 0; k < Math.max(1, nLy); k++) lyr.push(lyricText(await r.take(bs + 4)));
      }
      const N = await r.u16();
      put(`|AddStaff|Name:${q(name)}|Group:${q(group || 'Standard')}`);
      put(`|StaffProperties|Visible:Y|BoundaryTop:${Math.abs(top)}|BoundaryBottom:${bot}|Lines:5`);
      put(`|StaffProperties|Muted:N|Volume:${vol}|StereoPan:${pan}` + (chan > 0 && chan <= 16 ? `|Channel:${chan}` : ''));
      put(`|StaffInstrument|Patch:${patch}|Trans:${trans}|DynVel:${(dynvel || DYNVEL).join(',')}`);
      if (lyr.some(Boolean)) { put('|Lyrics|Placement:Bottom|Align:Standard Rules|Offset:0'); lyr.forEach((t, k) => { if (t) put(`|Lyric${k + 1}|Text:${q(t.replace(/_/g, ' '))}`); }); }
      const cnt = Math.max(0, N - 2); // the stored count is the number of records plus two
      for (let k = 0; k < cnt; k++) {
        if (si === nstaves - 1 && (await r.peek(2)).length < 2) break; // oldest builds store a larger count than records present
        let o;
        try { o = await readObj(r, E); } catch (e2) { if (si === nstaves - 1 && r.eof && e2 instanceof ConvertError) break; throw e2; }
        if (o.skipped) {
          if (o.t === 3 && !o.resync) { const l = endingLine(o.b); if (l) { put(l); decoded++; continue; } }
          info.skipped = (info.skipped || 0) + 1; if (o.end) break; decoded++; continue;
        }
        const f = RECORD_DECODERS[o.t];
        if (f) { put(f(o.b, o)); decoded++; } else if (SKIPPED.has(o.t)) decoded++;
        yield* flush(false);
      }
    } catch (e) {
      if (e instanceof Unsupported || (e instanceof ConvertError && decoded > 0)) { yield* flush(true); if (decoded === 0) throw new ConvertError(NWC_UNSUPPORTED); info.truncated = true; return; }
      throw e;
    }
    yield* flush(false);
  }
  yield* flush(true);
  if (decoded === 0) throw new ConvertError(NWC_UNSUPPORTED);
}

export async function* parseNwcBinary(chunks, info = {}) {
  const it = chunks[Symbol.asyncIterator] ? chunks[Symbol.asyncIterator]() : chunkIter(chunks)[Symbol.asyncIterator]();
  const raw = new Reader(it);
  const head = await raw.peek(64);
  const h0 = ascii(head, 0, 5);
  let stream;
  if (h0 === '[NWZ]') {
    const z = zlibAt(head, 5, 24);
    if (z < 0) throw new ConvertError(NWC_UNSUPPORTED);
    await raw.skip(z);
    stream = inflated(raw.buf.subarray(raw.p), it);
    raw.p = raw.buf.length;
  } else if (ascii(head, 0, 20) === '[NoteWorthy ArtWare]') {
    stream = (async function* () { for (;;) { const c = await raw.peek(1 << 16); if (!c.length) return; const o = c.slice(); raw.p += o.length; yield o; } })();
  } else {
    const z = zlibAt(head, 0, 64);
    if (z < 0) throw new ConvertError(NWC_UNSUPPORTED);
    await raw.skip(z);
    stream = inflated(raw.buf.subarray(raw.p), it);
    raw.p = raw.buf.length;
  }
  const r = new Reader(stream);
  try {
    yield* parseNwctxt(classicToText(r, info));
    if (info.skipped || info.truncated) yield { t: 'warn', msg: SKIP_WARNING };
  } catch (e) {
    if (e instanceof ConvertError) throw e;
    throw new ConvertError(NWC_UNSUPPORTED);
  }
}
