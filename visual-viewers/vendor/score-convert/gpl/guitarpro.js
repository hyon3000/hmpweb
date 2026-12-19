// SPDX-License-Identifier: GPL-3.0-or-later
// Guitar Pro 3 / 4 / 5 binary reader (.gp3 .gp4 .gp5). Written fresh for HMP from the publicly documented layout (version string, song info,
// MIDI channel table, measure headers, tracks, then measure-major beat data) and from hand-made sample files; no existing reader code was consulted.
// The whole file is held in memory (these files are small). Where the layout differs between program versions the reader tries the known
// variants and keeps the first one that parses the file to its very end, so a wrong guess never produces a half-read score silently.
// UNVERIFIED against real files (none were available); see README.
import { ConvertError, BAD_FILE } from './common.js';
import { TabSink } from './tabcommon.js';

class Bad extends Error {}
class R {
  constructor(b, p = 0) { this.b = b; this.p = p; }
  need(n) { if (this.p + n > this.b.length || n < 0) throw new Bad('eof'); }
  u8() { this.need(1); return this.b[this.p++]; }
  i8() { const v = this.u8(); return v > 127 ? v - 256 : v; }
  i16() { this.need(2); const v = this.b[this.p] | (this.b[this.p + 1] << 8); this.p += 2; return v; }
  i32() { this.need(4); const b = this.b, p = this.p; this.p += 4; return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)); }
  skip(n) { this.need(n); this.p += n; }
  str(n) { this.need(n); const s = new TextDecoder('latin1').decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s; }
  byteSize(size) { const n = this.u8(); const s = this.str(size); return s.slice(0, Math.min(n, size)); } // 1 length byte + `size` bytes
  intByteSize() { const size = this.i32(); if (size < 1 || size > 100000) throw new Bad('str'); return this.byteSize(size - 1); }
  intSize() { const n = this.i32(); if (n < 0 || n > 100000) throw new Bad('str'); return this.str(n); }
}

const TUPLETS = { 3: [3, 2], 5: [5, 4], 6: [6, 4], 7: [7, 4], 9: [9, 8], 10: [10, 8], 11: [11, 8], 12: [12, 8], 13: [13, 8] };

function channelsOk(b, p) {
  if (p + 768 + 8 > b.length) return false;
  const r = new R(b, p);
  for (let i = 0; i < 64; i++) {
    const prog = r.i32(); if (prog < 0 || prog > 127) return false;
    for (let k = 0; k < 6; k++) if (r.u8() > 127) return false;
    r.skip(2);
  }
  const mc = r.i32(), tc = r.i32();
  return mc >= 1 && mc < 4000000 && tc >= 1 && tc <= 64;
}

// opt: {alt:0|1 (GP5 measure header order), f2:0|1 (GP5 beat flags2 extra byte), post:0|1|2 (blank bytes after the tracks), chord:0|1}
function parse(b, opt, sink) {
  const r = new R(b);
  const verStr = r.byteSize(30);
  const mv = /v(\d)\.(\d+)/.exec(verStr); if (!mv) throw new Bad('ver');
  const ver = +mv[1], minor = +mv[2];
  if (ver < 3 || ver > 5) throw new Bad('ver');
  const info = {};
  const names = ver >= 5 ? ['title', 'subtitle', 'artist', 'album', 'words', 'music', 'copyright', 'tab', 'instr'] : ['title', 'subtitle', 'artist', 'album', 'words', 'copyright', 'tab', 'instr'];
  for (const k of names) info[k] = r.intByteSize();
  info.composer = ver >= 5 ? (info.music || info.words) : info.words;
  const nn = r.i32(); if (nn < 0 || nn > 1000) throw new Bad('notes'); for (let i = 0; i < nn; i++) r.intByteSize();
  if (ver < 5) r.u8(); // triplet feel
  if (ver >= 4) { r.i32(); for (let i = 0; i < 5; i++) { r.i32(); r.intSize(); } }
  // locate the MIDI channel table
  let ct = -1; const r0 = r.p;
  for (let q = r0; q < Math.min(b.length - 800, r0 + 4096); q++) if (channelsOk(b, q)) { ct = q; break; }
  if (ct < 0) throw new Bad('channels');
  let tempo = 120, key = 0;
  const back = ver === 3 ? 8 : ver === 4 ? 9 : minor >= 10 ? 13 : 12;
  if (ct - back >= r0) { const tr = new R(b, ct - back); const t = tr.i32(); if (t >= 20 && t <= 500) { tempo = t; key = tr.i8(); if (key < -7 || key > 7) key = 0; } }
  const rc = new R(b, ct); const chan = [];
  for (let i = 0; i < 64; i++) { const prog = rc.i32(); const vol = rc.u8(), bal = rc.u8(); rc.skip(6); chan.push({ prog, vol, bal }); }
  r.p = ct + 768;
  const nMeas = r.i32(), nTr = r.i32();
  // measure headers
  const heads = [];
  let ts = [4, 4], curKey = key;
  for (let i = 0; i < nMeas; i++) {
    if (ver >= 5 && i > 0) r.skip(1);
    const f = r.u8(); const h = { time: null, key: null, open: !!(f & 4), close: 0, ending: null, dbl: !!(f & 0x80), marker: null, tempo: null };
    if (f & 1) ts = [r.u8(), ts[1]]; if (f & 2) ts = [ts[0], r.u8()];
    if (f & 3) h.time = ts.slice();
    if (ver < 5) {
      if (f & 8) h.close = r.i8() + 1;
      if (f & 0x10) h.ending = String(r.u8());
      if (f & 0x20) { h.marker = r.intByteSize(); r.skip(4); }
      if (f & 0x40) { const k = r.i8(); r.u8(); curKey = k; h.key = k; }
    } else {
      if (f & 8) h.close = r.i8();
      const alt = () => { if (f & 0x10) { const v = r.u8(); const nums = []; for (let k = 0; k < 8; k++) if (v & (1 << k)) nums.push(k + 1); h.ending = nums.join(',') || null; } };
      if (opt.alt === 0) { if (f & 0x20) { h.marker = r.intByteSize(); r.skip(4); } if (f & 0x40) { const k = r.i8(); r.u8(); curKey = k; h.key = k; } alt(); }
      else { alt(); if (f & 0x20) { h.marker = r.intByteSize(); r.skip(4); } if (f & 0x40) { const k = r.i8(); r.u8(); curKey = k; h.key = k; } }
      if (f & 3) r.skip(4);
      if (!(f & 0x10)) r.skip(1);
      r.u8(); // triplet feel
    }
    if (h.close && h.close < 2 && ver < 5) h.close = 2;
    h.keyNow = curKey; h.first = i === 0;
    heads.push(h);
  }
  // tracks
  const tracks = [];
  for (let i = 0; i < nTr; i++) {
    if (ver >= 5 && (i === 0 || minor === 0)) r.skip(1);
    const f = r.u8(); const name = r.byteSize(40);
    const ns = r.i32(); if (ns < 1 || ns > 7) throw new Bad('strings');
    const tun = []; for (let k = 0; k < 7; k++) { const v = r.i32(); if (k < ns) tun.push(v); }
    r.i32(); const ch = r.i32(); r.i32(); r.i32(); const capo = r.i32(); r.skip(4);
    if (ver >= 5) { r.skip(minor >= 10 ? 49 : 44); if (minor >= 10) { r.intByteSize(); r.intByteSize(); } }
    const c = chan[Math.max(0, Math.min(63, ch - 1))] || { prog: 0, vol: 100, bal: 64 };
    const perc = !!(f & 1);
    tracks.push({ name, short: '', tuning: tun.slice().reverse(), tunHigh: tun, capo: Math.max(0, capo), perc, prog: perc ? 0 : c.prog, vol: c.vol > 15 ? c.vol : Math.min(127, c.vol * 8), pan: c.bal > 15 ? c.bal : Math.min(127, c.bal * 8), strings: ns });
  }
  if (ver >= 5) r.skip(opt.post);
  if (sink) sink.begin({ info, tempo, tracks, nMeas });
  // measure data
  const dynState = [];
  for (let mi = 0; mi < nMeas; mi++) {
    const per = [];
    for (let t = 0; t < nTr; t++) {
      const tr = tracks[t]; const beats = [];
      const voices = ver >= 5 ? 2 : 1;
      for (let v = 1; v <= voices; v++) {
        const cnt = r.i32(); if (cnt < 0 || cnt > 4096) throw new Bad('beats');
        for (let i = 0; i < cnt; i++) beats.push(readBeat(r, ver, minor, opt, tr, v, dynState, t));
      }
      if (ver >= 5) r.u8();
      per.push(beats);
    }
    if (sink) { const h = heads[mi]; if (mi === 0) h.tempo = tempo; sink.measure(h, per); }
  }
  return { info, tempo, tracks, nMeas, end: r.p };
}

function readBeat(r, ver, minor, opt, tr, voice, dynState, ti) {
  const f = r.u8();
  const beat = { voice, rest: false, notes: [], d: 4, dots: f & 1 ? 1 : 0, tuplet: null, art: [] };
  let status = 0;
  if (f & 0x40) status = r.u8();
  beat.rest = f & 0x40 ? true : false;
  const dv = r.i8(); if (dv < -2 || dv > 6) throw new Bad('dur');
  beat.d = 1 << (dv + 2);
  if (f & 0x20) { const n = r.i32(); beat.tuplet = TUPLETS[n] || null; if (!TUPLETS[n] && n !== 1) throw new Bad('tuplet'); }
  if (f & 2) readChord(r, ver, opt);
  if (f & 4) beat.text = r.intByteSize();
  if (f & 8) readBeatEffects(r, ver, beat);
  if (f & 0x10) readMix(r, ver, minor);
  const sf = r.u8();
  for (let i = 0; i < 7; i++) if (sf & (1 << (6 - i))) { if (i >= tr.strings) throw new Bad('string'); beat.notes.push(readNote(r, ver, tr, i, beat, dynState, ti)); }
  if (ver >= 5) { const f2 = r.i16(); if (opt.f2 && (f2 & 0x0800)) r.skip(1); }
  if (status === 0 && (f & 0x40)) beat.rest = true; else if (!(f & 0x40)) beat.rest = beat.notes.length === 0;
  if (beat.notes.length) beat.rest = false;
  return beat;
}

function readNote(r, ver, tr, si, beat, dynState, ti) {
  const f = r.u8();
  const nt = { str: si + 1, fret: 0, tie: false, tied: false, dead: false, ghost: !!(f & 4), midi: 0 };
  let type = 1;
  if (f & 0x20) type = r.u8();
  if (f & 1 && ver < 5) { r.i8(); r.i8(); }
  if (f & 0x10) { const v = r.i8(); if (v >= 1 && v <= 8) beat.vel = v; }
  if (f & 0x20) nt.fret = r.i8();
  if (f & 0x80) { r.i8(); r.i8(); }
  if (ver >= 5) { if (f & 1) r.skip(8); r.u8(); }
  if (f & 8) readNoteEffects(r, ver, nt, beat);
  if (type === 2) nt.tied = true; else if (type === 3) nt.dead = true;
  if (nt.fret < 0 || nt.fret > 99) throw new Bad('fret');
  nt.midi = tr.tunHigh[si] + tr.capo + nt.fret;
  if (nt.tied) { const prev = dynState[ti] && dynState[ti][si]; if (prev !== undefined) nt.midi = prev; }
  (dynState[ti] ||= {})[si] = nt.midi;
  return nt;
}

function readBend(r) { r.i8(); r.i32(); const n = r.i32(); if (n < 0 || n > 100) throw new Bad('bend'); for (let i = 0; i < n; i++) { r.i32(); r.i32(); r.u8(); } }

function readNoteEffects(r, ver, nt, beat) {
  const f1 = r.u8(); const f2 = ver >= 4 ? r.u8() : 0;
  if (f1 & 1) { readBend(r); nt.bend = true; }
  if (f1 & 0x10) { r.u8(); r.u8(); r.u8(); r.u8(); if (ver >= 5) r.u8(); }
  if (ver === 3) { if (f1 & 4) beat.art.push('slide'); return; }
  if (f2 & 1) beat.art.push('staccato');
  if (f2 & 4) r.u8();
  if (f2 & 8) { r.u8(); beat.art.push('slide'); }
  if (f2 & 0x10) {
    const t = r.i8(); nt.harm = true;
    if (ver >= 5) { if (t === 2) r.skip(3); else if (t === 3) r.u8(); }
  }
  if (f2 & 0x20) { r.u8(); r.u8(); beat.art.push('trill'); }
}

function readBeatEffects(r, ver, beat) {
  const f1 = r.u8(); const f2 = ver >= 4 ? r.u8() : 0;
  if (ver === 3) {
    if (f1 & 0x20) { const e = r.u8(); if (e === 0) r.i32(); }
    if (f1 & 0x40) { r.u8(); r.u8(); }
    return;
  }
  if (f1 & 0x20) r.u8();
  if (f2 & 4) readBend(r);
  if (f1 & 0x40) { r.u8(); r.u8(); }
  if (f2 & 2) r.u8();
}

function readMix(r, ver, minor) {
  r.i8(); // instrument
  if (ver >= 5) r.skip(minor >= 10 ? 16 : 15);
  const vals = []; for (let i = 0; i < 6; i++) vals.push(r.i8()); // volume balance chorus reverb phaser tremolo
  if (ver >= 5) r.intByteSize();
  const tempo = r.i32();
  for (let i = 0; i < 6; i++) if (vals[i] >= 0) r.u8();
  if (tempo >= 0) { r.u8(); if (ver >= 5 && minor >= 10) r.u8(); }
  if (ver >= 4) r.u8();
  if (ver >= 5) { r.u8(); if (minor >= 10) { r.intByteSize(); r.intByteSize(); } }
}

function readChord(r, ver, opt) {
  const nf = r.u8();
  if (!(nf & 1)) { // old format
    r.intByteSize(); const first = r.i32(); if (first) for (let i = 0; i < 6; i++) r.i32();
    return;
  }
  if (ver === 3) {
    r.u8(); r.skip(3); r.i32(); r.i32(); r.i32(); r.i32(); r.i32(); r.u8(); r.byteSize(22); r.i32(); r.i32(); r.i32();
    r.i32(); for (let i = 0; i < 6; i++) r.i32();
    r.i32(); r.skip(5 * 4 * 0); for (let i = 0; i < 2; i++) { r.i32(); r.i32(); r.i32(); }
    r.skip(7); r.skip(1); r.skip(7);
    return;
  }
  if (ver === 4 || opt.chord === 0) {
    r.u8(); r.skip(3); r.u8(); r.u8(); r.u8(); r.i32(); r.i32(); r.u8(); r.byteSize(22); r.u8(); r.u8(); r.u8();
    r.i32(); for (let i = 0; i < 7; i++) r.i32();
    r.u8(); r.skip(15); r.skip(7); r.skip(1); r.skip(7); r.u8();
    return;
  }
  r.skip(16); r.byteSize(21); r.skip(4); r.i32(); for (let i = 0; i < 7; i++) r.i32();
  r.u8(); r.skip(15); r.skip(7); r.skip(1); r.skip(7); r.u8();
}

export function* parseGuitarPro(bytes) {
  const b = bytes;
  const variants = [];
  const ver = /v(\d)\./.exec(new TextDecoder('latin1').decode(b.subarray(1, 31)));
  const major = ver ? +ver[1] : 0;
  if (major === 5) { for (const alt of [0, 1]) for (const f2 of [1, 0]) for (const post of [1, 2, 0]) for (const chord of [1, 0]) variants.push({ alt, f2, post, chord }); }
  else if (major === 3 || major === 4) variants.push({ alt: 0, f2: 0, post: 0, chord: 0 });
  else throw new ConvertError('This Guitar Pro file version is not supported yet');
  let good = null;
  for (const v of variants) { try { const s = parse(b, v, null); if (globalThis.HMP_GP_DEBUG) console.log('variant ok', JSON.stringify(v), s.end, b.length); if (b.length - s.end < 16) { good = v; break; } } catch (e) { if (globalThis.HMP_GP_DEBUG) console.log('variant fail', JSON.stringify(v), e.message, e.stack.split('\n')[1]); if (!(e instanceof Bad) && !(e instanceof RangeError)) throw e; } }
  if (!good) throw new ConvertError('This Guitar Pro file could not be read; please export it as MusicXML from Guitar Pro');
  let sink = null; const out = [];
  const feed = {
    begin(s) { sink = new TabSink(s.tracks); out.push({ t: 'info', title: s.info.title, composer: s.info.composer, lyricist: s.info.words !== s.info.composer ? s.info.words : '', copyright: s.info.copyright, x: s.info.subtitle ? { subtitle: s.info.subtitle } : {} }); for (const it of sink.staffItems()) out.push(it); },
    measure(h, per) { for (const it of sink.measure(h, per)) out.push(it); },
  };
  parse(b, good, feed);
  for (const it of sink.flush()) out.push(it);
  for (const it of out) yield it;
}
