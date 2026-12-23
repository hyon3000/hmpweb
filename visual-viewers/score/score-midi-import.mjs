// Standard MIDI File -> score model. MIT, no dependencies.
// Rhythm is quantised per quarter-note window (not with one global grid): every window picks the simplest grid its note onsets and
// ends fit (straight 1/2/4/8, triplet 3/6/12, quintuplet 5/10), so triplets and quintuplets survive next to straight
// notes. Also: grace notes (short notes before a beat, including the pattern this app writes), swing (long-short eighth pairs ->
// staff `swing`), voice separation (up to 8 voices), key / time / tempo maps, pedal CC64 -> pedalpt, CC7/CC10 -> staff volume/pan
// (later changes in `ps`), program changes -> instr, pitch bend / mod wheel / expression -> mpc, lyrics (KAR), markers, drums ->
// percussion staff with a drum map. Transposition is never guessed.
import { GM } from './score-gm.mjs';
import { TPQ, splitLength as splitLengthM, defaultStaff, defaultHeader, normalizeScore, newMeasure, guessKey, spellMidi, pitchStr } from './score-model.mjs?v=ea6c3712';

export function parseMidi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0;
  const tag = () => String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
  if (bytes.length < 14 || tag() !== 'MThd') throw Object.assign(new Error('bad midi'), { friendly: true });
  const hl = dv.getUint32(4), fmt = dv.getUint16(8), nt = dv.getUint16(10); let div = dv.getUint16(12); p = 8 + hl;
  if (div & 0x8000) { const fps = 256 - (div >> 8), sub = div & 255; div = fps >= 24 && fps <= 30 && sub ? Math.max(1, Math.round(fps * sub / 2)) : 480; }   // SMPTE time: ticks per second = fps x sub, shown as ticks per quarter at 120 bpm
  if (!div) div = 480;
  const tracks = [];
  for (let t = 0; t < nt && p + 8 <= bytes.length; t++) {
    const len = dv.getUint32(p + 4); let q = p + 8; const end = Math.min(bytes.length, q + len); p = q + len;
    const evs = []; let tick = 0, run = 0;
    const rv = () => { let v = 0, b; do { b = bytes[q++]; v = (v << 7) | (b & 127); } while (b & 128 && q < end); return v; };
    while (q < end) {
      tick += rv(); let st = bytes[q];
      if (st < 0x80) st = run; else { q++; if (st < 0xF0) run = st; }
      if (st === 0xFF) { const ty = bytes[q++], l = rv(); evs.push({ tick, meta: ty, data: bytes.subarray(q, q + l) }); q += l; if (ty === 0x2F) break; }
      else if (st === 0xF0 || st === 0xF7) { const l = rv(); q += l; }   // not `q += rv()`: the left q would be read before rv() moves it, so the payload would be one byte short
      else { const ty = st >> 4, a = bytes[q++], b = (ty === 12 || ty === 13) ? 0 : bytes[q++]; evs.push({ tick, ty, ch: st & 15, a, b }); }
    }
    tracks.push(evs);
  }
  return { fmt, div, tracks };
}

// ---- quantisation constants
// The whole importer (quantising, swing detection, tuplet fitting) works on a 960-ticks-per-quarter grid; it only emits note values (d/dt), never tick fields, so the finer
// score resolution (TPQ) does not change any of its decisions. These three helpers translate to/from the score model.
const Q = 960, TK = TPQ / Q;
const capacity = ts => Math.round(Q * 4 * ts[0] / ts[1]);
const splitLength = (ticks, pos, beat = Q) => splitLengthM(ticks * TK, pos * TK, beat * TK).map(p => ({ ...p, t: p.t / TK }));
const WIN = Q;                                       // one quarter note per analysis window
const CANDS = [[1, 30], [2, 30], [4, 24], [8, 14], [3, 12], [6, 9], [5, 9], [10, 5], [12, 5]]; // [notes per quarter, tolerance in ticks] (septuplets are left out: their note lengths are not whole ticks)
const TUP = { 3: 2, 6: 4, 12: 8, 5: 4, 10: 8, 7: 4, 14: 8 };       // n in the time of m
const GRACE_MAX = 72, GRACE_TOL = 4;
const DYN_NAMES = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'], DYN_V = [22, 36, 49, 64, 80, 96, 112, 124];
const fitsAll = (n, tol, ps) => { const g = WIN / n; for (const p of ps) if (Math.abs(p - Math.round(p / g) * g) > tol) return false; return true; };
export function pickGrid(on, off) {
  const clean = off.filter(p => p > 0 && p < WIN);
  for (const [n, tol] of CANDS) if (fitsAll(n, tol, on) && fitsAll(n, tol, clean)) return n;
  for (const [n, tol] of CANDS) if (fitsAll(n, tol, on)) return n;
  let minIoi = Infinity; const so = [...on].sort((a, b) => a - b); for (let i = 1; i < so.length; i++) minIoi = Math.min(minIoi, so[i] - so[i - 1]);
  return minIoi < 150 ? 8 : 4;
}
// General MIDI drum notes -> a distinct staff position each
const DRUM_POS = { 35: ['E4', 'Bass Drum 2'], 36: ['F4', 'Bass Drum'], 37: ['B4', 'Side Stick'], 38: ['C5', 'Snare'], 39: ['E5', 'Hand Clap'], 40: ['D5', 'Electric Snare'], 41: ['A4', 'Low Floor Tom'], 42: ['G5', 'Closed Hi-Hat', 'x'], 43: ['G4', 'High Floor Tom'], 44: ['D4', 'Pedal Hi-Hat', 'x'], 45: ['B4x', 'Low Tom'], 46: ['A5', 'Open Hi-Hat', 'x'], 47: ['E5x', 'Low-Mid Tom'], 48: ['F5x', 'Hi-Mid Tom'], 49: ['C6', 'Crash', 'x'], 50: ['G5x', 'High Tom'], 51: ['F5', 'Ride', 'x'], 52: ['D6', 'Chinese Cymbal', 'x'], 53: ['E6', 'Ride Bell', 'x'], 54: ['B5', 'Tambourine'], 55: ['F6', 'Splash', 'x'], 56: ['A6', 'Cowbell'], 57: ['G6', 'Crash 2', 'x'], 59: ['B6', 'Ride 2', 'x'] };
function drumMap(notes) {
  const map = {}, used = new Set(); let spare = 0;
  for (const n of [...new Set(notes)].sort((a, b) => a - b)) {
    let [ps, name, head] = DRUM_POS[n] || [null, 'Drum ' + n];
    if (ps && ps.endsWith('x')) ps = null; // placeholders that clash with the main table; allocate below
    if (!ps || used.has(ps)) { do { const d = 26 + spare++; ps = 'CDEFGAB'[d % 7] + Math.floor(d / 7); } while (used.has(ps)); }
    used.add(ps); map[ps] = { midi: n, name, ...(head ? { head } : {}) };
  }
  return map;
}

export function midiToScore(bytes, name = 'Imported', opts = {}) {
  const maxM = opts.maxMeasures || 5000, { div, tracks } = parseMidi(bytes), scale = Q / div;
  const tsList = [], tempoList = [], keyList = [], lyrics = [], marks = [], texts = [];
  const lanes = new Map(); let title = '', copyright = '';
  const trackNotes = tracks.map(() => 0);
  tracks.forEach((evs, ti) => {
    const open = new Map(); let tname = '';
    const laneOf = [];   // this track's lanes by channel (the lanes map below keeps the global order)
    const lane = (ch) => { const c = laneOf[ch]; if (c) return c; const key = ti + ':' + ch; let L = lanes.get(key); if (!L) lanes.set(key, L = { ti, ch, name: '', prog: null, notes: [], cc: { 64: [], 7: [], 10: [], 1: [], 11: [], 91: [], 93: [], pb: [] }, progs: [] }); laneOf[ch] = L; return L; };
    const finish = (k, t) => { const q = open.get(k); if (!q || !q.length) return; const o = q.shift(); if (!q.length) open.delete(k); const ch = k >> 8, n = k & 255; /* k = channel * 256 + note */ lane(ch).notes.push({ s: o.t, e: Math.max(o.t + 1, t), n, v: o.vel }); trackNotes[ti]++; };
    for (const e of evs) {
      const t = Math.round(e.tick * scale);
      if (e.meta === 0x58 && e.data.length >= 2) tsList.push({ t, ts: [e.data[0], 1 << e.data[1]] });
      else if (e.meta === 0x51 && e.data.length >= 3) tempoList.push({ t, us: e.data[0] << 16 | e.data[1] << 8 | e.data[2] });
      else if (e.meta === 0x59 && e.data.length >= 1) keyList.push({ t, ks: e.data[0] << 24 >> 24, minor: e.data[1] === 1 });
      else if (e.meta === 0x03) { tname = new TextDecoder().decode(e.data); if (ti === 0 && !title) title = tname; }
      else if (e.meta === 0x02) copyright ||= new TextDecoder().decode(e.data);
      else if (e.meta === 0x05) lyrics.push({ t, ti, txt: new TextDecoder().decode(e.data) });
      else if (e.meta === 0x06 || e.meta === 0x07) marks.push({ t, txt: new TextDecoder().decode(e.data) });
      else if (e.meta === 0x01) texts.push({ t, ti, txt: new TextDecoder().decode(e.data) });
      else if (e.ty === 12) { const L = lane(e.ch); L.progs.push({ t, v: e.a }); }
      else if (e.ty === 11) { const L = lane(e.ch), c = L.cc[e.a]; if (c) c.push({ t, v: e.b }); }
      else if (e.ty === 14) { lane(e.ch).cc.pb.push({ t, v: ((e.b << 7) | e.a) - 8192 }); }
      else if (e.ty === 9 && e.b > 0) { const k = e.ch * 256 + e.a; (open.get(k) || open.set(k, []).get(k)).push({ t, vel: e.b }); lane(e.ch).name ||= tname; }
      else if (e.ty === 8 || (e.ty === 9 && e.b === 0)) finish(e.ch * 256 + e.a, t);
    }
    for (const k of [...open.keys()]) while (open.get(k)) finish(k, Math.round(evs[evs.length - 1].tick * scale));
  });
  const used = [...lanes.values()].filter(L => L.notes.length);
  if (!used.length) throw Object.assign(new Error('empty'), { friendly: true, empty: true });
  used.sort((a, b) => a.ti - b.ti || a.ch - b.ch);
  let endTick = 0; for (const L of used) { L.notes.sort((a, b) => a.s - b.s || a.n - b.n); for (const n of L.notes) endTick = Math.max(endTick, n.e); }

  // ---- bars from the time signature map (a change inside a bar takes effect at the next bar line)
  tsList.sort((a, b) => a.t - b.t);
  const bars = []; let tsi = 0, ts = tsList.length && tsList[0].t === 0 ? tsList[0].ts : [4, 4], tpos = 0, truncated = false;
  while (tsi < tsList.length && tsList[tsi].t <= 0) { ts = tsList[tsi].ts; tsi++; }
  while (tpos < endTick) {
    while (tsi < tsList.length && tsList[tsi].t <= tpos) { ts = tsList[tsi].ts; tsi++; }
    if (bars.length >= maxM) { truncated = true; break; }
    const len = capacity(ts); bars.push({ start: tpos, len, ts }); tpos += len;
  }
  if (!bars.length) bars.push({ start: 0, len: capacity(ts), ts });
  const limit = bars[bars.length - 1].start + bars[bars.length - 1].len;
  let barHint = 0;   // most lookups are near the previous one: check that bar and the next before the binary search (same answer: the last bar whose start <= t)
  const barOf = t => { for (let h = barHint; h <= barHint + 1 && h < bars.length; h++) if (bars[h].start <= t && (h + 1 === bars.length || bars[h + 1].start > t)) return (barHint = h); let lo = 0, hi = bars.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bars[mid].start <= t) lo = mid; else hi = mid - 1; } return (barHint = lo); };
  const winStart = t => { const b = bars[barOf(t)]; return b.start + WIN * Math.floor((t - b.start) / WIN); };

  // ---- key
  keyList.sort((a, b) => a.t - b.t);
  let ks0 = keyList.length && keyList[0].t === 0 ? keyList[0].ks : null;
  if (ks0 === null) { const pc = new Array(12).fill(0); for (const L of used) if (L.ch !== 9) for (const n of L.notes.slice(0, 4000)) pc[n.n % 12]++; ks0 = keyList.length ? keyList[0].ks : guessKey(pc); }

  // ---- lanes -> staves
  const staves = [], laneOut = [];
  let anySwing = null;
  for (const L of used) {
    const perc = L.ch === 9, mids = Int16Array.from(L.notes, n => n.n).sort(), med = mids[mids.length >> 1];
    const firstT = L.notes[0].s;
    const prog = (() => { let p = null; for (const x of L.progs) if (x.t <= firstT + 1) p = x.v; return p ?? (L.progs[0]?.v ?? 0); })();
    const iniCC = (c, d) => { let v = null; for (const x of L.cc[c]) if (x.t <= firstT + 1) v = x.v; return v ?? d; };
    const stf = defaultStaff(staves.length, { name: L.name || (perc ? 'Drums' : 'Track ' + (staves.length + 1)), clef: perc ? 'p' : med >= 60 ? 'g' : 'f', prog, ch: L.ch });
    stf.vol = iniCC(7, 100); stf.pan = iniCC(10, 64);
    const rev = iniCC(91, null), cho = iniCC(93, null); if (rev != null) stf.rev = rev; if (cho != null) stf.cho = cho;
    if (perc) { stf.kind = 'perc'; stf.perc = { map: drumMap(L.notes.map(n => n.n)), lines: 5 }; }
    staves.push(stf);
    laneOut.push({ L, stf, perc });
  }
  const lanePos = new Map(); laneOut.forEach((o, i) => lanePos.set(o.L, i));

  // ---- per lane: swing, grace notes, per-window grid, snapping
  for (const o of laneOut) {
    const { L, perc } = o;
    if (!perc) { const r = detectSwing(L.notes, bars, barOf); if (r) { o.swing = r; unswing(L.notes, r, winStart); o.stf.swing = Math.round(r * 100) / 100; anySwing = true; } }
    for (const n of L.notes) n.so = n.s;
    findGraces(L.notes);
    const ev = [];
    for (const n of L.notes) if (!n.gone) ev.push(n);
    // evidence per window
    const win = new Map();
    const W = t => { const k = winStart(t); let w = win.get(k); if (!w) win.set(k, w = { on: [], off: [], n: 0 }); return w; };
    for (const n of ev) { const w = W(n.s); w.on.push(n.s - winStart(n.s)); if (!perc) { const ws = winStart(n.e); if (n.e !== ws) W(n.e).off.push(n.e - ws); } }
    for (const [k, w] of win) w.n = pickGrid(w.on, w.off);
    const snap = t => { const ws = winStart(t), w = win.get(ws); if (!w) return Math.round(t / 120) * 120; const g = WIN / w.n; return Math.round(ws + Math.round((t - ws) / g) * g); };
    for (const n of ev) {
      n.s = snap(n.s); let e = perc ? n.s : snap(n.e);
      const w = win.get(winStart(n.s)); const g = w ? Math.round(WIN / w.n) : 120;
      if (perc) e = n.s + Math.max(120, Math.round((n.e - n.s) / 120) * 120);
      if (e <= n.s) e = n.s + g;
      n.e = e;
    }
    o.ev = ev.filter(n => n.s < limit);
    for (const n of o.ev) if (n.e > limit) n.e = limit;
    // a note must not run over the next onset of the same pitch
    const last = new Map(); for (let i = o.ev.length - 1; i >= 0; i--) { const n = o.ev[i], nx = last.get(n.n); if (nx !== undefined && n.e > nx) n.e = Math.max(n.s + 1, nx); last.set(n.n, n.s); }
  }
  // ---- lyrics (KAR): one per note onset of the lane that carries the melody
  const melodyLane = lyr => {
    const own = laneOut.find(o => o.L.ti === lyr[0].ti && !o.perc && o.ev.length); if (own) return own;
    let best = null, bc = -1; for (const o of laneOut) { if (o.perc) continue; const set = new Set(o.ev.map(n => n.s)); let c = 0; for (const l of lyr) if (set.has(Math.round(l.t))) c++; if (c > bc) { bc = c; best = o; } }
    return best;
  };
  lyrics.sort((a, b) => a.t - b.t);
  if (lyrics.length) {
    const target = melodyLane(lyrics);
    if (target) {
      const texts2 = lyrics.filter(l => !/^[@]/.test(l.txt));
      texts2.forEach((l, i) => {
        let raw = l.txt, nl = /^[\\/]/.test(raw); raw = raw.replace(/^[\\/]+/, '');
        const nxt = texts2[i + 1], endWord = /\s$/.test(raw) || !nxt || /^[\s\\/]/.test(nxt.txt);
        let syl = raw.trim(); if (!syl) return; if (!endWord) syl += '-';
        // nearest onset of the target lane
        let best = null, bd = 241; for (const n of target.ev) { const d = Math.abs(n.so - l.t); if (d < bd) { bd = d; best = n; if (d === 0) break; } }
        if (best) best.ly = syl; void nl;
      });
      target.stf.lyric = 1;
    }
  }

  // ---- build measures
  const measures = bars.map((b, i) => newMeasure(i, staves.length));
  measures[0].ts = bars[0].ts; measures[0].ks = ks0; measures[0].tmp = 120;
  bars.forEach((b, i) => { if (i && (b.ts[0] !== bars[i - 1].ts[0] || b.ts[1] !== bars[i - 1].ts[1])) measures[i].ts = b.ts; });
  // key changes
  let curKs = ks0; const ksAt = new Array(bars.length).fill(ks0);
  { let ki = 0, cur = ks0; for (let i = 0; i < bars.length; i++) { while (ki < keyList.length && keyList[ki].t <= bars[i].start + bars[i].len / 2 && keyList[ki].t < bars[i].start + bars[i].len) { cur = keyList[ki].ks; if (i > 0 || keyList[ki].t > 0) { if (cur !== curKs) { measures[i].ks = cur; if (keyList[ki].minor) measures[i].km = 'minor'; } } curKs = cur; ki++; } ksAt[i] = cur; }
    if (keyList.length && keyList[0].minor) measures[0].km = 'minor'; }
  // tempo per bar (value in force at the bar start); mid-bar changes become tempo objects on staff 0
  tempoList.sort((a, b) => a.t - b.t);
  const bpmOf = us => Math.round(6e7 / us * 100) / 100;
  const startBpm = tempoList.length ? bpmOf(tempoList[0].us) : 120; measures[0].tmp = startBpm;
  const staff0Marks = []; // {t, obj}
  { let ti = 0, cur = startBpm; for (let i = 0; i < bars.length; i++) { const end = bars[i].start + bars[i].len;
    while (ti < tempoList.length && tempoList[ti].t < end) { const b = bpmOf(tempoList[ti].us), t = tempoList[ti].t; ti++; if (Math.abs(b - cur) < 0.5) { cur = b; continue; } if (t <= bars[i].start + 30) measures[i].tmp = b; else if (staff0Marks.length < 2000) staff0Marks.push({ t, obj: { k: 'o', t: 'tempo', bpm: b } }); cur = b; } } }
  for (const mk of marks) if (mk.t < limit && mk.txt.trim()) staff0Marks.push({ t: mk.t, obj: { k: 'o', t: 'rehearsal', txt: mk.txt.trim() } });
  let nText = 0; for (const x of texts) { if (x.t < limit && x.txt.trim() && !/^[@\\/]/.test(x.txt) && nText++ < 300 && trackNotes[x.ti] === 0) staff0Marks.push({ t: x.t, obj: { k: 'o', t: 'text', txt: x.txt.trim(), pos: 'a' } }); }

  laneOut.forEach((o, si) => {
    const marksHere = si === 0 ? staff0Marks.slice() : [];
    controllers(o, marksHere, measures, barOf, bars);
    buildStaff(o, si, measures, bars, barOf, winStartFor(o), ksAt, marksHere);
  });
  dropRestOnlyVoices(measures);
  tidyStaves(staves);
  const hdr = defaultHeader(); hdr.title = (title && title !== 'HMP score' && !/^(Staff|Track)/.test(title)) ? title : name.replace(/\.[^.]*$/, '');
  if (copyright) hdr.copyright = copyright;
  const sc = normalizeScore({ hdr, staves, measures });
  sc.hdr.staves = staves.length;
  const parts = []; if (laneOut.some(o => o.nGrace)) parts.push('grace notes'); if (laneOut.some(o => o.tuplets)) parts.push('tuplets'); if (anySwing) parts.push('swing');
  let note = 'The rhythm was fitted automatically' + (parts.length ? ' (found ' + parts.join(', ') + ')' : '') + '.';
  if (truncated) note = 'Only the first ' + maxM + ' measures were imported. ' + note;
  const drop = laneOut.reduce((a, o) => a + (o.dropped || 0), 0); if (drop) note += ' ' + drop + ' overlapping notes were left out.';
  return { ...sc, note, grid: 0 };
}
const winStartFor = () => null;

// A second, third… voice that holds nothing but rests in a bar is not music: it would draw a stray rest in every bar. Drop it (voice 1 always stays).
export function dropRestOnlyVoices(measures) {
  for (const m of measures) for (const sv of m.v) {
    for (let vi = sv.length - 1; vi >= 1; vi--) if (sv[vi].every(e => e.k === 'r')) sv[vi] = [];
    while (sv.length > 1 && !sv[sv.length - 1].length) sv.pop();
  }
}
// Names and grand-staff braces for the staves of an imported MIDI file. A track name that says nothing about the music (a plugin or host name
// such as "ARIA Player", "Track 3", or one name on several staves) is replaced by the General MIDI instrument; a treble staff directly above a bass
// staff of the same instrument becomes one grand staff (brace; the name is written once). Names a person typed ("Violin", "Right Hand") stay.
const HOST_WORDS = /\b(player|plug-?in|vsti?|kontakt|aria|garritan|sforzando|sampler|synth|midi|out|in|port|channel|ch|untitled|default|instrument|new|track|staff|part|the)\b/gi;
const HOSTISH = { test: n => !String(n).replace(HOST_WORDS, '').replace(/[\s\d.\-_:#]+/g, '') };   // nothing but host / generic words, digits and punctuation
const gmLabel = p => p <= 3 ? 'Piano' : (GM[p] || 'Piano');
export function tidyStaves(staves, { pair = true } = {}) {
  const cnt = new Map(); for (const s of staves) cnt.set(s.name, (cnt.get(s.name) || 0) + 1);
  for (const s of staves) if (s.kind !== 'perc' && (HOSTISH.test(s.name || '') || cnt.get(s.name) > 1)) s.name = gmLabel(s.prog || 0);
  if (pair) for (let i = 0; i + 1 < staves.length; i++) {
    const a = staves[i], b = staves[i + 1];
    if (a.brace && b.kind !== 'perc') { if (a.name === b.name) b.name = ''; i++; continue; }
    if (a.kind !== 'perc' && b.kind !== 'perc' && a.clef === 'g' && b.clef === 'f' && (a.prog || 0) === (b.prog || 0) && !a.brace && (i === 0 || !staves[i - 1].brace)) { a.brace = 1; if (a.name === b.name || HOSTISH.test(b.name || '')) b.name = ''; i++; }
  }
  // the same label on several staves that are not one grand staff: number them
  const seen = new Map(); for (const s of staves) if (s.name) seen.set(s.name, (seen.get(s.name) || 0) + 1);
  const k = new Map(); for (const s of staves) if (s.name && seen.get(s.name) > 1) { const n = (k.get(s.name) || 0) + 1; k.set(s.name, n); s.name += ' ' + n; }
}

// ---- swing: windows with onsets {0, ~2/3} dominate and there are no real triplets or straight eighths
function detectSwing(notes, bars, barOf) {
  const wins = new Map();
  for (const n of notes) { const b = bars[barOf(n.s)], k = b.start + WIN * Math.floor((n.s - b.start) / WIN); (wins.get(k) || wins.set(k, []).get(k)).push(n.s - k); }
  let sw = 0, trip = 0, eighth = 0; const xs = [];
  for (const on of wins.values()) {
    const near = (x, c, tol) => Math.abs(x - c) <= tol;
    const hasLong = on.find(x => x >= 538 && x <= 710 && !near(x, 640, 0) || near(x, 640, 0));
    const has320 = on.some(x => near(x, 320, 22)), has480 = on.some(x => near(x, 480, 22)), has640 = on.some(x => near(x, 640, 22));
    const swingish = on.filter(x => x >= 538 && x <= 710);
    if (has320 && has640) trip++; else if (has480 && !swingish.some(x => !near(x, 480, 22))) eighth++; else if (swingish.length && !has320) { sw++; xs.push(swingish[0]); }
    void hasLong;
  }
  if (sw < 3 || trip > 0.2 * sw || eighth > 0.2 * sw) return 0;
  xs.sort((a, b) => a - b); const r = xs[xs.length >> 1] / WIN;
  return r >= 0.56 && r <= 0.74 ? r : 0;
}
function unswing(notes, r, winStart) {
  const f = (t) => { const ws = winStart(t), p = t - ws, x = r * WIN; return Math.round(ws + (p <= x ? p * 480 / x : 480 + (p - x) * 480 / (WIN - x))); };
  for (const n of notes) { n.s = f(n.s); n.e = Math.max(n.s + 1, f(n.e)); }
}
// ---- grace notes: runs of 1-4 very short notes in front of a longer one
function findGraces(notes) {
  const n = notes.length, dur = x => x.e - x.s;
  const nextAfter = (from, t0, t1, pred) => { for (let k = from; k < n && notes[k].s <= t1; k++) { const b = notes[k]; if (!b.gone && b.s >= t0 && pred(b)) return k; } return -1; };
  for (let i = 0; i < n; i++) {
    const a = notes[i]; if (a.gone || dur(a) > GRACE_MAX) continue;
    const run = [a]; let at = i;
    while (run.length < 5) { const last = run[run.length - 1], k = nextAfter(at + 1, last.e - GRACE_TOL, last.e + GRACE_TOL, b => dur(b) <= GRACE_MAX); if (k < 0) break; run.push(notes[k]); at = k; }
    if (run.length > 4) continue;
    const last = run[run.length - 1], longest = Math.max(...run.map(dur));
    const j = nextAfter(i + 1, last.e - GRACE_TOL, last.e + 70, b => dur(b) >= 3 * longest);
    if (j < 0) continue;
    const main = notes[j], gap = main.s - last.e;
    const strong = t => { const p = t % WIN; return p <= 6 || WIN - p <= 6 || Math.abs(p - 240) <= 6 || Math.abs(p - 480) <= 6 || Math.abs(p - 720) <= 6 || Math.abs(p - 320) <= 6 || Math.abs(p - 640) <= 6; };
    const restore = Math.abs(gap) <= GRACE_TOL && strong(run[0].s) && !strong(main.s);
    const mains = [main]; for (let k = j + 1; k < n && notes[k].s - main.s <= GRACE_TOL; k++) if (!notes[k].gone && Math.abs(notes[k].s - main.s) <= GRACE_TOL) mains.push(notes[k]);
    for (let k = j - 1; k > i && restore; k--) { if (!notes[k].gone && Math.abs(notes[k].s - main.s) <= GRACE_TOL && !mains.includes(notes[k])) mains.push(notes[k]); }
    const origS = main.s;
    if (restore) for (const m of mains) m.s = run[0].s;
    main.gr = run.map(x => x.n); main.so = origS;
    for (const x of run) x.gone = true;
  }
}
function controllers(o, marks, measures, barOf, bars) {
  const { L, stf } = o, firstT = L.notes[0].s, si = stf.staff;
  const edges = (c, f) => { let on = null; for (const x of L.cc[c]) { const d = x.v >= 64; if (on === null) { on = d; if (d && x.t > firstT) f(x.t, true); continue; } if (d !== on) { on = d; f(x.t, d); } } };
  edges(64, (t, down) => { if (t < measures.length * 1e9) marks.push({ t, obj: { k: 'o', t: 'pedalpt', s: down ? 'down' : 'up' }, own: true }); });
  // volume / pan changes after the first note -> measure play state
  for (const [c, key] of [[7, 'vol'], [10, 'pan']]) {
    let cur = stf[key]; const seen = new Map();
    for (const x of L.cc[c]) { if (x.t <= firstT + 1 || x.v === cur) continue; cur = x.v; seen.set(barOf(x.t), x.v); }
    for (const [b, v] of seen) if (b < measures.length) { const m = measures[b]; (m.ps ||= {}); (m.ps[si] ||= {})[key] = v; }
  }
  // program changes after the first note
  let curP = stf.prog; for (const x of L.progs) if (x.t > firstT + 1 && x.v !== curP) { curP = x.v; marks.push({ t: x.t, obj: { k: 'o', t: 'instr', prog: x.v } }); }
  // pitch bend, mod wheel, expression (thinned)
  for (const [c, name] of [['pb', 'pb'], [1, 1], [11, 11]]) {
    let last = null, lt = -1e9, n = 0; const th = c === 'pb' ? 400 : 3, gap = 120;
    for (const x of L.cc[c]) { if (n >= 600) break; if (last !== null && (Math.abs(x.v - last) < th || x.t - lt < gap)) continue; if (last === null && x.v === (c === 'pb' ? 0 : c === 11 ? 127 : 0)) { last = x.v; continue; } marks.push({ t: x.t, obj: { k: 'o', t: 'mpc', cc: name, val: x.v } }); last = x.v; lt = x.t; n++; }
  }
  void bars;
}

// ---- voices, events, measures for one staff
function buildStaff(o, si, measures, bars, barOf, _w, ksAt, marks) {
  const { ev, perc, stf } = o;
  // chords: same start and end
  const groups = new Map(), glist = [];   // start -> (end -> group); glist keeps the order of creation
  for (const n of ev) { let gs = groups.get(n.s); if (!gs) groups.set(n.s, gs = new Map()); let g = gs.get(n.e); if (!g) { gs.set(n.e, g = { s: n.s, e: n.e, ns: [], v: 0, gr: null, ly: null }); glist.push(g); } g.ns.push(n.n); g.v = Math.max(g.v, n.v); if (n.gr && !g.gr) g.gr = n.gr; if (n.ly && !g.ly) g.ly = n.ly; }
  const gtop = new Map(); for (const g of glist) gtop.set(g, Math.max(...g.ns));
  const events = glist.sort((a, b) => a.s - b.s || gtop.get(b) - gtop.get(a));
  const voices = []; let dropped = 0; const MAXV = 8;
  for (const g of events) {
    const top = Math.max(...g.ns);
    let best = null, bd = Infinity;
    for (const v of voices) if (v.end <= g.s) { const d = Math.abs(v.top - top); if (d < bd) { bd = d; best = v; } }
    if (!best && voices.length < MAXV) { voices.push(best = { end: 0, top, evs: [] }); }
    if (!best) { // too many voices: use the voice that frees up first and shorten the event
      const v = voices.reduce((a, b) => a.end <= b.end ? a : b);
      if (v.end + 120 < g.e) { g.s = v.end; best = v; } else { dropped++; continue; }
    }
    best.evs.push(g); best.end = g.e; best.top = top;
  }
  o.dropped = dropped; o.nGrace = ev.some(n => n.gr);
  // dynamics from velocity (voice 0 sets the marks; hysteresis keeps accents from flipping the level)
  const nearest = v => { let bi = 0, bd = 1e9; DYN_V.forEach((x, i) => { const d = Math.abs(x - v); if (d < bd) { bd = d; bi = i; } }); return bi; };
  const all = events.slice();
  let cur = 4; const dynOf = new Map();
  if (!perc) all.forEach((g, i) => { const d = nearest(g.v); if (d !== cur && Math.abs(g.v - DYN_V[cur]) >= 14) { const nx = all[i + 1]; if (!nx || nearest(nx.v) === d || Math.abs(nx.v - DYN_V[cur]) < 14 === false) { cur = d; dynOf.set(g, DYN_NAMES[d]); } } });
  const tup = { n: false };
  voices.forEach((voice, vi) => {
    let pos = 0;
    const mk = vi === 0 ? marks.slice().sort((a, b) => a.t - b.t) : []; let mi = 0;
    const flushMarks = (t) => { while (mi < mk.length && mk[mi].t <= t) { const m = mk[mi++]; const b = Math.min(barOf(Math.max(m.t, pos)), bars.length - 1); const bar = barOf(pos); void b; pushObj(bar, m.obj); } };
    const arr = bi => { const sv = measures[bi].v[si]; while (sv.length <= vi) sv.push([]); return sv[vi]; };
    const pushObj = (bi, obj) => { if (bi >= 0 && bi < measures.length) arr(bi).push(obj); };
    const piece = (bi, e) => arr(bi).push(e);
    const emit = (s, e, kind, pitches, extra) => {
      // split at bar lines, then decompose each part
      let a = s; const total = e - s; let first = true;
      while (a < e) {
        const bi = barOf(a), bar = bars[bi], bEnd = bar.start + bar.len, b = Math.min(e, bEnd);
        const parts = decompose(a - bar.start, b - bar.start, bar.ts, bars[bi].len, kind === 'r' && a === bar.start && b === bEnd && !extra?.noFull);
        const ks = ksAt[bi];
        parts.forEach((pt, k) => {
          const lastPart = b === e && k === parts.length - 1;
          let ob;
          if (kind === 'r') ob = pt.full ? { k: 'r', d: 1, full: 1 } : { k: 'r', d: pt.d, ...(pt.dt ? { dt: pt.dt } : {}) };
          else { const ps = pitches.map(p => perc ? percPitch(stf, p) : pstr(p, ks)); ob = ps.length > 1 ? { k: 'c', p: ps, d: pt.d } : { k: 'n', p: ps[0], d: pt.d }; if (pt.dt) ob.dt = pt.dt; if (!lastPart) ob.tie = 1; }
          if (pt.tp) { ob.tp = pt.tp; tup.n = true; o.tuplets = true; }
          if (first && extra) { if (extra.dyn) ob.dyn = extra.dyn; if (extra.ly) ob.ly = extra.ly; }
          if (kind === 'r' && vi > 0 && !pt.full) ob.ghostr = 1;
          first = false; piece(bi, ob);
        });
        a = b;
      }
      void total;
    };
    for (const g of voice.evs) {
      if (g.s > pos) { flushMarks(pos); emit(pos, g.s, 'r'); pos = g.s; }
      flushMarks(g.s);
      if (g.gr) { const bi = barOf(g.s); for (const gp of g.gr) { const ks = ksAt[bi]; arr(bi).push({ k: 'n', p: perc ? percPitch(stf, gp) : pstr(gp, ks), d: 16, gr: 1, gt: 'acc' }); } }
      emit(g.s, g.e, 'n', [...new Set(g.ns)].sort((a, b) => b - a), { dyn: vi === 0 || true ? dynOf.get(g) : undefined, ly: g.ly });
      pos = g.e;
    }
    const end = bars[bars.length - 1].start + bars[bars.length - 1].len;
    // fill the rest of this voice with rests up to the end of the last bar
    if (pos < end) { flushMarks(pos); emit(pos, end, 'r', null, vi === 0 ? null : { noFull: true }); }
    flushMarks(Infinity);
  });
  if (!voices.length) for (let i = 0; i < measures.length; i++) measures[i].v[si][0].push({ k: 'r', d: 1, full: 1 });
  // bars where a voice has nothing from the start get a plain rest already (emit(pos, g.s))
  // melody events are fully spelled; a staff with no events in a bar already has the full rest
}
const percPitch = (stf, midi) => { for (const [k, v] of Object.entries(stf.perc.map)) if (v.midi === midi) return k; return 'C5'; };
const pstr = (n, ks) => { const p = spellMidi(n, ks); return 'CDEFGAB'[p.step] + ['bb', 'b', '', '#', 'x'][p.alter + 2] + p.oct; };

// ---- note values for [a,b) inside a bar (positions relative to the bar start): straight values or a tuplet class
function decompose(a, b, ts, cap, allowFull) {
  const L = b - a; if (L <= 0) return [];
  if (allowFull && a === 0 && b === cap) return [{ full: 1, d: 1 }];
  const near = (x, g) => Math.abs(x - Math.round(x / g) * g) <= 1.5;
  const beat = (ts[1] === 8 && ts[0] % 3 === 0 && ts[0] >= 6) ? WIN * 3 / 2 : WIN * 4 / ts[1];
  if (near(a, 120) && near(b, 120)) return valueParts(Math.round(L / 120) * 120, a, beat).map(p => ({ d: p.d, dt: p.dt }));
  for (const n of [3, 6, 12, 5, 10]) {
    const g = WIN / n; if (!(near(a, g) && near(b, g))) continue;
    const m = TUP[n], k = Math.max(1, Math.round(L / g)), W = k * (WIN / m), pos = Math.round((a % WIN) / g) * (WIN / m);
    return valueParts(W, pos, WIN).map(p => ({ d: p.d, dt: p.dt, tp: [n, m] }));
  }
  const q = Math.max(60, Math.round(L / 60) * 60); return valueParts(q, a, beat).map(p => ({ d: p.d, dt: p.dt }));
}
void pitchStr;
const VALS = [[3840, 1, 0], [2880, 2, 1], [1920, 2, 0], [1440, 4, 1], [960, 4, 0], [720, 8, 1], [480, 8, 0], [360, 16, 1], [240, 16, 0], [180, 32, 1], [120, 32, 0], [90, 64, 1], [60, 64, 0]];
// note values for a span of `L` ticks that starts `pos` ticks into the bar: one value when it is exact and sensible, otherwise cut at beat lines
function valueParts(L, pos, beat) {
  const one = VALS.find(v => v[0] === L);
  if (one && (pos % Math.min(one[2] ? L * 2 / 3 : L, beat) === 0 || (!one[2] && L * 2 <= beat && pos % beat + L <= beat))) return [{ d: one[1], dt: one[2], t: L }];   // second term: a half-beat value that starts off the grid but stays inside its beat (a syncopated eighth after a sixteenth) is one note, not a dotted note plus a tied sliver
  if (pos % beat && pos % beat + L > beat) { const cut = beat - pos % beat; return [...valueParts(cut, pos, beat), ...valueParts(L - cut, pos + cut, beat)]; }
  const parts = splitLength(L, pos, beat); let sum = 0; for (const p of parts) sum += p.t;
  if (sum === L) return parts;
  const out = []; let rem = L; while (rem >= 60) { const v = VALS.find(x => x[0] <= rem && x[2] === 0); out.push({ d: v[1], dt: 0, t: v[0] }); rem -= v[0]; }
  return out;
}

// ---- Save As from the sheet: the measures the Sheet view shows (rhythm, tuplets, voices, ties, beam groups, stem directions)
// are written as they are. `sx` is the plain data the sheet worker returns with the exportScore option (see scoreExportMeasure in
// index_dev.html). The MIDI file only supplies staff details (instrument, volume, pan, drum names) and the title.
const SHEET_DUR = { 64: [1, 0], 48: [2, 1], 32: [2, 0], 24: [4, 1], 16: [4, 0], 12: [8, 1], 8: [8, 0], 6: [16, 1], 4: [16, 0], 3: [32, 1], 2: [32, 0], 1: [64, 0] };
const SHEET_ART = { staccato: ['stac'], portato: ['ten', 'stac'] };
// The sheet lists two staves (treble and bass) for every channel, whether or not the channel uses both. Tidy that before the staves are built:
//  - a staff that never holds a note is dropped (it would only show bars of rests);
//  - when the file keeps one hand per channel (several channels of the same instrument), the few notes a channel plays on the other clef's staff
//    (a bass line that climbs above middle C) go back onto the channel's main staff, as ledger-line notes, instead of leaving a mostly empty staff.
//    A single channel that plays both hands keeps its grand staff.
const sameTime = (a, b) => a.at < b.at + b.len && b.at < a.at + a.len;
function mergeStaff(A, B) {
  const chords = A.chords.map(c => ({ ...c }));
  for (const b0 of B.chords) {
    const b = { ...b0, ks: b0.ks.slice(), ti: b0.ti.slice(), to: b0.to.slice() };
    const twin = chords.find(c => c.at === b.at && c.len === b.len && c.lane === b.lane && c.w === b.w);
    if (twin) { twin.ks.push(...b.ks); twin.ti.push(...b.ti); twin.to.push(...b.to); twin.ap = twin.ap || b.ap; twin.auto = 1; continue; }
    let lane = b.lane; const clash = l => chords.some(c => c.lane === l && sameTime(c, b));
    while (clash(lane) && lane < 7) lane++;
    const mate = chords.find(c => c.lane === lane); if (mate) b.up = mate.up;
    b.lane = lane; b.auto = 1; chords.push(b);
  }
  const hit = r => B.chords.some(b => sameTime(r, b));
  const rests = A.rests.filter(r => !hit(r) && !(r.full && chords.length));
  const auto = chords.some(c => c.auto); if (auto) for (const c of chords) c.auto = 1;
  return { chords, rests, dyn: A.dyn.concat(B.dyn || []) };
}
export function tidySheet(sx, progOf) {
  const nd = sx.defs.length, cnt = sx.defs.map(() => 0);
  for (const m of sx.measures) m.staves.forEach((s, i) => { cnt[i] += s.chords.length; });
  if (!cnt.some(c => c > 0)) return sx;
  const into = sx.defs.map((d, i) => i), chans = [...new Set(sx.defs.filter(d => d.clef !== 'perc').map(d => d.ch))];
  // an empty staff goes only when other channels play the same instrument (a lone piano keeps its grand staff, even when one hand rests)
  const sib = (ch, prog) => chans.some(c => c !== ch && sx.defs.some((d, i) => d.ch === c && d.clef !== 'perc' && cnt[i] > 0 && progOf(d) === prog));
  const alive = cnt.map((c, i) => c > 0 || sx.defs[i].clef === 'perc' || !sib(sx.defs[i].ch, progOf(sx.defs[i])));
  for (const ch of chans) {
    const idx = sx.defs.map((d, i) => i).filter(i => sx.defs[i].ch === ch && sx.defs[i].clef !== 'perc' && alive[i]);
    if (idx.length !== 2 || sx.defs[idx[0]].clef === sx.defs[idx[1]].clef) continue;
    const [major, minor] = cnt[idx[0]] >= cnt[idx[1]] ? idx : [idx[1], idx[0]];
    const prog = progOf(sx.defs[major]);
    const sibling = chans.some(c => c !== ch && sx.defs.some((d, i) => d.ch === c && d.clef !== 'perc' && alive[i] && progOf(d) === prog));
    if (sibling && cnt[minor] * 4 <= cnt[major]) into[minor] = major;
  }
  const keep = sx.defs.map((d, i) => i).filter(i => alive[i] && into[i] === i);
  if (keep.length === nd) return sx;
  const defs = keep.map(i => sx.defs[i]);
  const measures = sx.measures.map(m => ({ ...m, staves: keep.map(i => { let st = m.staves[i]; for (let j = 0; j < nd; j++) if (j !== i && into[j] === i) st = mergeStaff(st, m.staves[j]); return st; }) }));
  return { ...sx, defs, measures };
}
const SHEET_APPROX_MAX = 0.12;   // above this share of approximate chords the sheet is not trusted
export function sheetToScore(sx0_, bytes, name = 'Imported', opts = {}) {
  // The sheet worker lists a channel's staves bass-first (alphabetical); a score reads treble above bass (and the brace below needs that order).
  // Staves are grouped by General MIDI program (groups in order of first appearance, percussion last); inside a group they read treble, then
  // alto/tenor, then bass (a piano's two channels become one grand staff, whatever their order in the file). 'Right Hand'/'RH' (before) and
  // 'Left Hand'/'LH' (after) break ties between staves of the same clef. Different instruments keep the file's order. Only the staff order changes:
  // each staff keeps its own channel. Measures are re-indexed the same way.
  let sx0 = sx0_, base = null; try { base = midiToScore(bytes, name, { maxMeasures: 1 }); } catch { base = null; }
  const baseOf = d => { const b = base && base.staves.filter(s => s.ch === d.ch); return (b && (d.clef === 'perc' ? b.find(s => s.kind === 'perc') : b.find(s => s.kind !== 'perc'))) || null; };
  const progOf = d => { const t = baseOf(d); return t ? t.prog : 0; };
  // A played-in (not machine-timed) file: the sheet's values are then mostly 'approximate' fits (odd dotted 32nds, slivers), and the plain reader,
  // which fits every beat on its own grid, gives the cleaner score. Mostly-exact sheets are used as they are.
  { let tot = 0, ap = 0; for (const m of sx0.measures) for (const st of m.staves) for (const c of st.chords) { tot++; if (c.ap) ap++; }
    if (tot >= 16 && ap > tot * SHEET_APPROX_MAX) { try { const sc = midiToScore(bytes, name, { maxMeasures: opts.maxMeasures }); sc.note = 'The notes were played in freely, so the rhythm was fitted again beat by beat. ' + (sc.note || ''); return sc; } catch { /* keep the sheet */ } } }
  sx0 = tidySheet(sx0, progOf);
  const rank = c => c === 'treble' ? 0 : c === 'alto' || c === 'tenor' ? 1 : c === 'bass' ? 2 : 3;
  const hand = t => { const n = (t && t.name) || ''; return /\b(right|rh|r\.h)\b/i.test(n) ? 0 : /\b(left|lh|l\.h)\b/i.test(n) ? 2 : 1; };
  const progKey = new Map(), grp = sx0.defs.map(d => { if (d.clef === 'perc') return Infinity; const k = progOf(d); if (!progKey.has(k)) progKey.set(k, progKey.size); return progKey.get(k); });
  // a channel that still has both a treble and a bass staff is a whole keyboard part: its two staves stay together (a channel's treble above its bass, channels in file order)
  const chOrder = []; for (const d of sx0.defs) if (!chOrder.includes(d.ch)) chOrder.push(d.ch);
  const perCh = new Map(); for (const d of sx0.defs) perCh.set(d.ch, (perCh.get(d.ch) || 0) + 1);
  const wholeCh = sx0.defs.map(d => d.clef !== 'perc' && perCh.get(d.ch) > 1);
  const multi = new Set(sx0.defs.map((d, i) => wholeCh[i] ? grp[i] : -1)); multi.delete(-1);
  const order = sx0.defs.map((d, i) => i).sort((x, y) => grp[x] - grp[y] || (multi.has(grp[x]) ? chOrder.indexOf(sx0.defs[x].ch) - chOrder.indexOf(sx0.defs[y].ch) : 0) || rank(sx0.defs[x].clef) - rank(sx0.defs[y].clef) || hand(baseOf(sx0.defs[x])) - hand(baseOf(sx0.defs[y])) || x - y);
  const sx = order.every((v, i) => v === i) ? sx0 : { ...sx0, defs: order.map(i => sx0.defs[i]), measures: sx0.measures.map(m => ({ ...m, staves: order.map(i => m.staves[i]) })) };
  const maxM = opts.maxMeasures || 5000, truncated = sx.measures.length > maxM, src = sx.measures.slice(0, maxM);
  if (!src.length || !sx.defs.length) throw Object.assign(new Error('empty'), { friendly: true, empty: true });
  const used = sx.defs.map(() => new Set());
  src.forEach(m => m.staves.forEach((s, i) => s.chords.forEach(c => c.ks.forEach(k => used[i].add(k)))));
  const staves = [], seen = new Map();
  sx.defs.forEach((d, i) => {
    const perc = d.clef === 'perc', b = base && base.staves.filter(s => s.ch === d.ch);
    const t = (b && (perc ? b.find(s => s.kind === 'perc') : b.find(s => s.kind !== 'perc'))) || null;
    const n = (seen.get(d.ch) || 0) + 1; seen.set(d.ch, n);
    const clef = perc ? 'p' : d.clef === 'bass' ? 'f' : 'g';
    const stf = defaultStaff(i, { name: (t && t.name) || (perc ? 'Drums' : 'Track ' + (i + 1)), clef, prog: t ? t.prog : 0, ch: d.ch });
    if (t) { for (const k of ['vol', 'pan', 'rev', 'cho']) if (t[k] != null) stf[k] = t[k]; }
    if (perc) { stf.kind = 'perc'; const have = t && t.perc && t.perc.map; stf.perc = (have && [...used[i]].every(k => Object.values(have).some(v => v.midi === k))) ? t.perc : { map: drumMap([...used[i]]), lines: 5 }; }
    staves.push(stf);
  });
  for (let i = 0; i + 1 < staves.length; i++) if (sx.defs[i].clef === 'treble' && sx.defs[i + 1].clef === 'bass' && (sx.defs[i].ch === sx.defs[i + 1].ch || (staves[i].prog === staves[i + 1].prog && !wholeCh[order[i]] && !wholeCh[order[i + 1]]))) staves[i].brace = 1;
  tidyStaves(staves);
  const measures = src.map((m, i) => newMeasure(i, staves.length));
  let prev = null, approx = 0, tuplets = false;
  src.forEach((m, mi) => {
    const out = measures[mi], ts = [m.num, m.den], u = 60 / m.scale, cap = capacity(ts), beat = (ts[1] === 8 && ts[0] % 3 === 0 && ts[0] >= 6) ? WIN * 3 / 2 : WIN * 4 / ts[1];
    if (!prev || prev.num !== m.num || prev.den !== m.den) out.ts = ts;
    if (!prev || prev.key !== m.key || prev.minor !== m.minor) { out.ks = m.key; if (m.minor) out.km = 'minor'; }
    if (!prev || Math.abs(prev.tempo - m.tempo) >= 0.5) out.tmp = Math.round(m.tempo * 100) / 100;
    prev = m;
    m.staves.forEach((s, si) => {
      const stf = staves[si], perc = stf.kind === 'perc', ks = m.key;
      const nv = Math.min(8, Math.max(1, ...s.chords.map(c => (c.lane || 0) + 1)));
      const dyns = (s.dyn || []).slice().sort((a, b) => a.at - b.at), allAt = s.chords.slice().sort((a, b) => a.at - b.at);
      const dynOf = new Map(); for (const d of dyns) { const c = allAt.find(x => x.at >= d.at); if (c && !dynOf.has(c)) dynOf.set(c, d.text); }
      // the sheet keeps the played timing (a note a little early or late); the score puts every onset on the grid so no sliver rests appear
      const fine = s.chords.concat(s.rests).some(x => !x.tr && x.w <= 3), g = fine ? 60 : 120, snapT = (at, x, near) => { const t = Math.round(at * u); return x.tr ? t : Math.abs(t - near) <= 90 ? near : Math.round(t / g) * g; };
      const sv = out.v[si]; while (sv.length < nv) sv.push([]);
      for (let vi = 0; vi < nv; vi++) {
        const items = s.chords.filter(c => Math.min(7, c.lane || 0) === vi).map(c => ({ c, at: c.at })).concat(vi === 0 ? s.rests.map(r => ({ r, at: r.at })) : []);
        items.sort((a, b) => a.at - b.at || (a.r ? -1 : 1));
        const voice = sv[vi]; let pos = 0;
        const fill = (to) => { if (to - pos < 30) { pos = to; return; } for (const pt of decompose(pos, to, ts, cap, false)) { const ob = { k: 'r', d: pt.d, ...(pt.dt ? { dt: pt.dt } : {}) }; if (pt.tp) { ob.tp = pt.tp; tuplets = true; } if (vi > 0) ob.ghostr = 1; voice.push(ob); } pos = to; };
        items.forEach((it, idx) => {
          const src = it.c || it.r, w = src.w, st = snapT(it.at, src, pos);
          if (it.r && it.r.full) { if (pos === 0) { voice.push({ k: 'r', d: 1, full: 1 }); pos = cap; } return; }
          const dv = SHEET_DUR[w]; if (!dv || pos >= cap) return;
          if (it.r && st < pos) return; // a rest the previous note's drawn value already covers: the gap is filled below if anything is left
          let next = cap; for (let j = idx + 1; j < items.length; j++) if (items[j].at > it.at && (!it.c || items[j].c)) { next = Math.min(cap, snapT(items[j].at, items[j].c || items[j].r, Math.max(st, pos) + Math.round(w * (src.tr ? 40 : 60)))); break; }
          if (st > pos + 1) fill(Math.min(st, cap));
          const at0 = Math.max(st, pos), tr = src.tr, len = Math.round(w * (tr ? 40 : 60)), slot = next - at0;
          if (slot <= 0) return;
          // the drawn value as the sheet shows it; if that value is longer than the room before the next onset (the sheet rounds
          // long notes up), the room is split into ordinary values instead, so the timing of the measure stays exact
          const left = slot - len, split = left < -1 || (left > 1 && left < 60), parts = split ? decompose(at0, at0 + slot, ts, cap, false) : [{ d: dv[0], dt: dv[1], tp: tr ? [3, 2] : null }];
          if (!parts.length) return;
          const c = it.c, order = c ? c.ks.map((k, j) => j).sort((a, b) => c.ks[b] - c.ks[a]) : null, ps = c ? order.map(j => perc ? percPitch(stf, c.ks[j]) : pstr(c.ks[j], ks)) : null;
          const tos = c ? order.map(j => c.to[j]) : null;
          parts.forEach((pt, pi) => {
            const e = c ? (ps.length > 1 ? { k: 'c', p: ps, d: pt.d } : { k: 'n', p: ps[0], d: pt.d }) : { k: 'r', d: pt.d };
            if (pt.dt) e.dt = pt.dt;
            if (pt.tp) { e.tp = pt.tp; tuplets = true; }
            if (c) {
              const last = pi === parts.length - 1;
              if (!last || tos.every(Boolean)) e.tie = 1; else if (tos.some(Boolean) && ps.length > 1) e.nd = tos.map(x => x ? { tie: 1 } : {});
              if (c.auto) { /* beams decided by the engraver */ } else if (c.bs && !split) e.bs = c.bs; else if (pt.d >= 8) e.bm = 0;
              e.st = c.up ? 'u' : 'd';
              if (pi === 0) {
                const ar = []; if (c.art && SHEET_ART[c.art]) ar.push(...SHEET_ART[c.art]); if (c.fer) ar.push('fer'); if (ar.length) e.ar = ar;
                if (dynOf.has(c)) e.dyn = dynOf.get(c);
                if (c.ap || split) approx++;
              }
            }
            voice.push(e);
          });
          pos = at0 + (split ? slot : len);
        });
        if (pos < cap) fill(cap);
      }
    });
  });
  const hdr = base ? base.hdr : defaultHeader(); if (!base) hdr.title = name.replace(/\.[^.]*$/, '');
  if (approx) hdr.meta = { src: 'midi-sheet', approx: approx };
  const sc = normalizeScore({ hdr, staves, measures });
  sc.hdr.staves = staves.length;
  let note = 'The sheet music was saved exactly as it is shown' + (approx ? ' (approx)' : '') + (tuplets ? ' (with tuplets)' : '') + '.';
  if (truncated) note = 'Only the first ' + maxM + ' measures were converted. ' + note;
  return { ...sc, note, grid: 0 };
}
