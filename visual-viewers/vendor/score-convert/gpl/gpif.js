// SPDX-License-Identifier: GPL-3.0-or-later
// Guitar Pro 6/7/8 reader: .gp (ZIP holding Content/score.gpif) and .gpx (BCFZ-compressed BCFS file container holding score.gpif).
// Written fresh for HMP from the publicly documented shape of the GPIF XML (id-referenced tables: MasterBars -> Bars -> Voices -> Beats -> Notes,
// plus Rhythms and Tracks) and from hand-made sample files. The tables are referenced by id across the whole file, so they are kept in memory
// in a compact form (documented exception to the flat-memory rule; very large files are refused with a friendly message).
// UNVERIFIED against real files (none were available); see README.
import { ConvertError, BAD_FILE, textChunksOf } from './common.js';
import { Sax } from './xml-sax.js';
import { TabSink } from './tabcommon.js';

const MAX_XML_CHARS = 160 * 1024 * 1024;
const NV = { whole: 1, half: 2, quarter: 4, eighth: 8, '16th': 16, '32nd': 32, '64th': 64, '128th': 128, '256th': 128 };
const UNIT = { 1: 0.5, 2: 1, 3: 1.5, 4: 2, 5: 3 };
const REC = new Set(['Track', 'MasterBar', 'Bar', 'Voice', 'Beat', 'Note', 'Rhythm', 'Automation']);
const DYN_IDX = { PPP: 1, PP: 2, P: 3, MP: 4, MF: 5, F: 6, FF: 7, FFF: 8 };
const ints = s => (String(s || '').match(/-?\d+/g) || []).map(Number);
const kid = (n, name) => n.c.find(x => x.n === name);
const kidText = (n, name) => { const k = kid(n, name); return k ? k.t.trim() : ''; };
function props(n) { // <Properties><Property name="X">children</Property></Properties> -> {X: node}
  const out = {}; const ps = kid(n, 'Properties'); if (ps) for (const p of ps.c) if (p.n === 'Property' && p.a.name) out[p.a.name] = p; return out;
}

export async function* parseGpif(chunks) {
  const info = { title: '', composer: '', lyricist: '', copyright: '', sub: '' };
  const tracks = [], masterBars = [], bars = new Map(), voices = new Map(), beats = new Map(), notes = new Map(), rhythms = new Map(), tempos = [];
  const path = []; let node = null, stack = []; let chars = 0, root = false, acc = '';
  const sax = new Sax({
    open(name, a) {
      path.push(name); acc = '';
      if (name === 'GPIF') root = true;
      if (node) { const n = { n: name, a, c: [], t: '' }; node.c.push(n); stack.push(node); node = n; return; }
      if (REC.has(name) && path.length >= 3) { node = { n: name, a, c: [], t: '' }; stack = []; }
    },
    text(s) { chars += s.length; if (chars > MAX_XML_CHARS) throw new ConvertError('This Guitar Pro file is too large to open here'); if (node) node.t += s; else acc += s; },
    close(name) {
      path.pop();
      if (node && node.n === name && !stack.length) { store(node); node = null; return; }
      if (node) { node = stack.pop(); return; }
      const par = path[path.length - 1];
      if (par === 'Score') { const t = acc.trim(); if (name === 'Title') info.title = t; else if (name === 'SubTitle') info.sub = t; else if (name === 'Music' || name === 'WordsAndMusic') info.composer = info.composer || t; else if (name === 'Words') info.lyricist = t; else if (name === 'Copyright') info.copyright = t; else if (name === 'Artist' && !info.composer) info.artist = t; }
    },
  });
  function store(n) {
    const id = n.a.id;
    switch (n.n) {
      case 'Rhythm': { const pt = kid(n, 'PrimaryTuplet'), ad = kid(n, 'AugmentationDot'); rhythms.set(id, { d: NV[kidText(n, 'NoteValue').toLowerCase()] || 4, dots: ad ? +ad.a.count || 1 : 0, tup: pt && +pt.a.num > 0 && +pt.a.den > 0 && +pt.a.num !== +pt.a.den ? [+pt.a.num, +pt.a.den] : null }); break; }
      case 'Note': {
        const p = props(n), o = {};
        if (p.String) o.s = +kidText(p.String, 'String'); if (p.Fret) o.f = +kidText(p.Fret, 'Fret');
        if (p.Midi) o.midi = +kidText(p.Midi, 'Number');
        else if (p.ConcertPitch || p.Pitch) { const q = p.Pitch || p.ConcertPitch; const st = kidText(q, 'Step'), ac = kidText(q, 'Accidental'), oc = kidText(q, 'Octave'); const si = 'C D E F G A B'.split(' ').indexOf(st); if (si >= 0 && oc !== '') o.midi = (+oc + 1) * 12 + [0, 2, 4, 5, 7, 9, 11][si] + (ac === '#' ? 1 : ac === 'b' ? -1 : 0); }
        const tie = kid(n, 'Tie'); if (tie) { if (tie.a.destination === 'true') o.tied = 1; }
        if (p.Muted) o.dead = 1; if (p.Harmonic || p.HarmonicType) o.harm = 1; if (kid(n, 'Bend') || p.Bended) o.bend = 1;
        const gh = kid(n, 'AntiAccent'); if (gh && /ghost/i.test(gh.t)) o.ghost = 1;
        notes.set(id, o); break;
      }
      case 'Beat': { const r = kid(n, 'Rhythm'); beats.set(id, { r: r ? r.a.ref : null, n: ints(kidText(n, 'Notes')), dyn: kidText(n, 'Dynamic').toUpperCase(), text: kidText(n, 'FreeText'), grace: !!kid(n, 'GraceNotes') }); break; }
      case 'Voice': voices.set(id, ints(kidText(n, 'Beats'))); break;
      case 'Bar': bars.set(id, { v: ints(kidText(n, 'Voices')) }); break;
      case 'MasterBar': {
        const key = kid(n, 'Key'), rep = kid(n, 'Repeat'), sec = kid(n, 'Section');
        const tm = /(\d+)\s*\/\s*(\d+)/.exec(kidText(n, 'Time'));
        masterBars.push({ key: key ? +kidText(key, 'AccidentalCount') || 0 : null, time: tm ? [+tm[1], +tm[2]] : null, bars: ints(kidText(n, 'Bars')), open: rep && rep.a.start === 'true', close: rep && rep.a.end === 'true' ? (+rep.a.count || 2) : 0, ending: ints(kidText(n, 'AlternateEndings')).join(',') || null, dbl: !!kid(n, 'DoubleBar'), marker: sec ? (kidText(sec, 'Letter') || kidText(sec, 'Text')) : null });
        break;
      }
      case 'Automation': if (/^tempo$/i.test(kidText(n, 'Type'))) { const v = (kidText(n, 'Value').match(/[\d.]+/g) || []).map(Number); if (v[0] > 0) tempos.push({ bar: +kidText(n, 'Bar') || 0, pos: +kidText(n, 'Position') || 0, bpm: Math.round(v[0] * (UNIT[v[1]] || 1) * 100) / 100 }); } break;
      case 'Track': {
        const p = props(n), gm = kid(n, 'GeneralMidi'), tr = kid(n, 'Transpose');
        const tun = p.Tuning ? ints(kidText(p.Tuning, 'Pitches')) : [];
        const ins = kid(n, 'Instrument');
        const perc = (gm && /^(9|10)$/.test(kidText(gm, 'PrimaryChannel')) && !tun.length) || (ins && /drum|perc/i.test(ins.a.ref || '') && !tun.length);
        tracks.push({ id, name: kidText(n, 'Name') || 'Track ' + (tracks.length + 1), short: kidText(n, 'ShortName'), tuning: perc ? [] : (tun.length ? tun : [40, 45, 50, 55, 59, 64]), capo: p.CapoFret ? +kidText(p.CapoFret, 'Fret') || 0 : 0, perc: !!perc, prog: gm ? +kidText(gm, 'Program') || 0 : 0, chr: tr ? +kidText(tr, 'Chromatic') || 0 : 0 });
        break;
      }
    }
  }
  let any = false;
  for await (const s of textChunksOf(chunks)) { sax.feed(s); any = true; }
  if (!any || !root || !tracks.length || !masterBars.length) throw new ConvertError(BAD_FILE);
  // track order: MasterTrack lists track ids, but file order is the staff order
  const sink = new TabSink(tracks.map(t => ({ ...t, tuning: t.tuning.slice() })));
  yield { t: 'info', title: info.title, composer: info.composer || info.artist || '', lyricist: info.lyricist, copyright: info.copyright, x: info.sub ? { subtitle: info.sub } : {} };
  for (const it of sink.staffItems()) yield it;
  let curKey = 0;
  for (let mi = 0; mi < masterBars.length; mi++) {
    const mb = masterBars[mi];
    if (mb.key !== null) curKey = mb.key;
    const tp = tempos.find(x => x.bar === mi);
    const hdr = { time: mb.time && (mi === 0 || !sameTime(masterBars[mi - 1], mb) ) ? mb.time : null, key: mb.key !== null && (mi === 0 || masterBars[mi - 1].key !== mb.key) ? mb.key : null, keyNow: curKey, open: mb.open, close: mb.close, ending: mb.ending, dbl: mb.dbl, marker: mb.marker, tempo: tp ? tp.bpm : (mi === 0 ? null : null) };
    if (mi === 0 && !hdr.time) hdr.time = [4, 4];
    const per = tracks.map((tr, ti) => {
      const out = []; const bar = bars.get(String(mb.bars[ti])); if (!bar) return out;
      bar.v.forEach((vid, vi) => {
        if (vid < 0) return; const vb = voices.get(String(vid)); if (!vb) return;
        for (const bid of vb) {
          const b = beats.get(String(bid)); if (!b) continue;
          const r = rhythms.get(String(b.r)) || { d: 4, dots: 0, tup: null };
          const ns = [];
          for (const nid of b.n) {
            const nt = notes.get(String(nid)); if (!nt) continue;
            let midi = nt.midi, str = 1, fret = nt.f || 0;
            if (nt.s !== undefined && !Number.isNaN(nt.s) && tr.tuning.length) { const idx = Math.max(0, Math.min(tr.tuning.length - 1, nt.s)); midi = tr.tuning[idx] + (tr.capo || 0) + fret; str = tr.tuning.length - idx; }
            if (midi === undefined || Number.isNaN(midi)) continue;
            ns.push({ midi, str, fret, tied: !!nt.tied, dead: !!nt.dead, ghost: !!nt.ghost, bend: !!nt.bend, harm: !!nt.harm });
          }
          out.push({ voice: vi + 1, d: r.d, dots: r.dots, tuplet: r.tup, rest: !ns.length, grace: b.grace, notes: ns, text: b.text || '', vel: DYN_IDX[b.dyn] || 0, art: [] });
        }
      });
      return out;
    });
    for (const it of sink.measure(hdr, per)) yield it;
  }
  for (const it of sink.flush()) yield it;
}
const sameTime = (a, b) => a.time && b.time && a.time[0] === b.time[0] && a.time[1] === b.time[1];

// ---- GPX container: BCFZ (bit-packed LZ) -> BCFS (sector file system)
export function bcfzInflate(b) {
  const total = (b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0;
  if (total > 512 * 1024 * 1024) throw new ConvertError('This Guitar Pro file is too large to open here');
  const out = new Uint8Array(total); let n = 0, pos = 8 * 8; const end = b.length * 8;
  const bit = () => { if (pos >= end) throw new ConvertError(BAD_FILE); const v = (b[pos >> 3] >> (7 - (pos & 7))) & 1; pos++; return v; };
  const bits = k => { let v = 0; for (let i = 0; i < k; i++) v = (v << 1) | bit(); return v; };
  const bitsRev = k => { let v = 0; for (let i = 0; i < k; i++) v |= bit() << i; return v; };
  while (n < total) {
    if (bit() === 0) { const size = bitsRev(2); for (let i = 0; i < size && n < total; i++) out[n++] = bits(8); }
    else {
      const w = bits(4), off = bitsRev(w), size = bitsRev(w);
      if (off === 0 || off > n) throw new ConvertError(BAD_FILE);
      const src = n - off, take = Math.min(off, size);
      for (let i = 0; i < take && n < total; i++) out[n++] = out[src + i];
    }
  }
  return out;
}
const i32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) | 0;
export function bcfsFiles(b) {
  const files = new Map();
  for (let off = 0x1000; off + 0x1000 <= b.length; off += 0x1000) {
    if (i32(b, off) !== 2) continue;
    let e = off + 4; while (e < off + 0x84 && b[e]) e++;
    const name = new TextDecoder('latin1').decode(b.subarray(off + 4, e)), size = i32(b, off + 0x8c);
    const parts = []; let got = 0;
    for (let p = off + 0x94; p + 4 <= off + 0x1000; p += 4) { const blk = i32(b, p); if (!blk) break; if (blk * 0x1000 + 0x1000 > b.length) break; const s = b.subarray(blk * 0x1000, blk * 0x1000 + 0x1000); parts.push(s); got += s.length; if (got >= size) break; }
    const data = new Uint8Array(Math.max(0, size)); let q = 0; for (const s of parts) { const k = Math.min(s.length, size - q); data.set(s.subarray(0, k), q); q += k; }
    files.set(name, data);
  }
  return files;
}
export function gpxScoreBytes(bytes) {
  const tag = new TextDecoder('latin1').decode(bytes.subarray(0, 4));
  let b = bytes;
  if (tag === 'BCFZ') b = bcfzInflate(bytes);
  else if (tag !== 'BCFS') throw new ConvertError(BAD_FILE);
  if (new TextDecoder('latin1').decode(b.subarray(0, 4)) !== 'BCFS') throw new ConvertError(BAD_FILE);
  const files = bcfsFiles(b);
  const f = files.get('score.gpif') || [...files].find(([k]) => /\.gpif$/i.test(k))?.[1];
  if (!f) throw new ConvertError(BAD_FILE);
  return f;
}
