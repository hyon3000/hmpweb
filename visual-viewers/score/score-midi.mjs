// Standard MIDI File export (and re-export of the importer) for the score model. MIT, no dependencies.
//
// Export works block by block (BLOCK = 64 measures): the exporter takes one measure at a time in playback order, keeps only the
// running state (dynamics, ramps, pedal, ottava, ties, program state) and a few pending events, and appends bytes to per-track
// chunk lists that are turned into Blobs as they grow. So a score of any length can be exported or played, memory does not grow
// with the number of measures (the output file itself is of course proportional).
//   scoreToMidi(staves, measures, opts)         whole array in memory -> Uint8Array (kept for the editor)
//   scoreToMidiBlob({staves, hdr, count, read, from, to, opts})   async, block reader -> { blob, index, seconds, measures }
// Also here: noteList (round trip checks), playOrder (lazy repeat / jump order), locate (seconds -> measure).
import { TPQ, WHOLE, BLOCK, parsePitch, midiOf, evTicks, playTicks, measureLen, resolveStates, expandJumps, keyAlters, clefInfo, ottavaSemis, staffInit, DYN_VEL } from './score-model.mjs?v=ea6c3712';
import { installMicro } from './score-midi-micro.mjs?v=8bc36d7c';
import { applyPlayback, installPlaybackExt } from './score-playback-ext.mjs?v=cd337aef';
import { userPlayback, tempoSteps, usPerQuarter, bendRaw, bendTargetRaw, bendStream, bendBytes, rpnRange } from './score-controls.mjs?v=132fbd1f';
export { parseMidi, midiToScore } from './score-midi-import.mjs?v=bab3afe9';

// MIDI variable-length quantity (max 0x0FFFFFFF). Plain arithmetic, not 32-bit bit operations: tick deltas of long scores can exceed 2^31 at TPQ 15360 before the VLQ limit is hit.
const VLQ_MAX = 0x0FFFFFFF;
const vlq = n => { n = Math.max(0, Math.min(VLQ_MAX, Math.floor(n))); const b = [n % 128]; n = Math.floor(n / 128); while (n > 0) { b.unshift((n % 128) + 128); n = Math.floor(n / 128); } return b; };
const K = TPQ / 960;   // every tick constant below is written for 960 ticks per quarter and scaled by K
const u32 = n => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];
const u16 = n => [n >> 8 & 255, n & 255];
const enc = new TextEncoder();
const str = s => [...enc.encode(s)];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const DYN_ORDER = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
const meta = (type, bytes) => [0xFF, type, ...vlq(bytes.length), ...bytes];
const textMeta = (type, s) => meta(type, str(s));
const GRACE = 60 * K;       // ticks of one grace note; the importer recognises exactly this pattern
const PRIO = { off: 0, ctl: 1, on: 2 };
// midiOf(parsePitch(s)) memoised per pitch string (parsePitch runs a regex and allocates; a score uses only a few dozen distinct strings)
const MIDI_OF = new Map();
const midiOfStr = s => { let v = MIDI_OF.get(s); if (v === undefined) { if (MIDI_OF.size > 4096) MIDI_OF.clear(); v = midiOf(parsePitch(s)); MIDI_OF.set(s, v); } return v; };

// ---------- a track: pending events + encoded chunks (Blobs once they get big, so the JS heap stays flat)
class Track {
  constructor(blob = true, f = 1) { this.blob = blob; this.f = f; this.pend = []; this.last = 0; this.chunks = []; this.bytes = 0; this.buf = new Uint8Array(32768); this.n = 0; this.parts = []; this.partBytes = 0; this.total = 0; }
  add(t, prio, bytes) { const e = { t, prio, bytes }; this.pend.push(e); return e; }
  push(b) { if (this.n >= this.buf.length) this.spill(); this.buf[this.n++] = b; }
  spill() { if (!this.n) return; this.parts.push(this.buf.slice(0, this.n)); this.partBytes += this.n; this.total += this.n; this.n = 0; if (this.blob && this.partBytes > 1 << 20) { this.chunks.push(new Blob(this.parts)); this.parts = []; this.partBytes = 0; } }
  write(bytes) { for (let i = 0, L = bytes.length; i < L; i++) { if (this.n >= this.buf.length) this.spill(); this.buf[this.n++] = bytes[i]; } }
  // vlq(n) written straight into the buffer (same bytes as write(vlq(n)), no temporary arrays); n is clamped to 28 bits first, so 32-bit operations are safe
  wvlq(n) { n = Math.max(0, Math.min(VLQ_MAX, Math.floor(n))) | 0; if (n >= 0x200000) this.push(n >>> 21 | 128); if (n >= 0x4000) this.push(n >>> 14 & 127 | 128); if (n >= 0x80) this.push(n >>> 7 & 127 | 128); this.push(n & 127); }
  // write every pending event with t < limit (all when limit is Infinity), in time order
  flush(limit) {
    const out = [], keep = [];
    for (const e of this.pend) (e.t < limit ? out : keep).push(e);
    this.pend = keep;
    // most measures emit their events already in order: sort only when a pair is out of order (an ordered array is one run, which sort leaves unchanged anyway)
    for (let i = 1; i < out.length; i++) { const a = out[i - 1], b = out[i]; if ((a.t - b.t || a.prio - b.prio) > 0) { out.sort((a, b) => a.t - b.t || a.prio - b.prio); break; } }
    for (const e of out) {
      const tt = Math.round(e.t * this.f);   // f < 1 only for very long scores (see MidiExporter.div)
      let dt = Math.max(0, tt - this.last);   // a gap longer than a VLQ can hold is bridged with empty sequencer-specific meta events
      while (dt > VLQ_MAX) { this.write(vlq(VLQ_MAX)); this.write([0xFF, 0x7F, 0]); dt -= VLQ_MAX; }
      this.wvlq(dt); this.write(e.bytes); this.last = Math.max(this.last, tt);
    }
  }
  finish() { this.flush(Infinity); this.write([0, 0xFF, 0x2F, 0]); this.spill(); if (this.parts.length) { if (this.blob) this.chunks.push(new Blob(this.parts)); else this.chunks.push(...this.parts); this.parts = []; } return this.total; }
  // header bytes for a prefix written before the first event (name, program, ...)
  prefix(bytes) { const n = this.n; void n; this.write(bytes); }
}

// ---------- the exporter
export class MidiExporter {
  constructor(staves, hdr = {}, opts = {}) {
    // MIDI division: TPQ (15360, valid: <= 32767). Absolute ticks of very long scores would pass what 32-bit readers can hold (2^31 = ~35,000 bars of 4/4 at 15360),
    // so the exporter is told by scoreToMidiBlob to write a coarser division for them (3840 above 8000 measures, 960 above 100000); event times are rounded to it.
    this.div = opts.midiDiv || TPQ; const f = this.div / TPQ;
    this.staves = staves; this.hdr = hdr || {}; this.opts = opts; this.cond = new Track(opts.raw !== true, f); this.trk = staves.map(() => new Track(opts.raw !== true, f));
    this.T = 0; this.sec = 0; this.lastTickT = 0; this.lastBpmEff = 0; this.dry = false; this.played = 0; this.index = [];
    this.lastTs = null; this.lastKs = undefined; this.base = null; this.prevIdx = -2;
    this.anySolo = staves.some(s => s.solo);
    this.swingAll = this.hdr.swing || 0;
    this.S = staves.map(stf => ({ ps: { ...staffInit(stf) }, v: 80, ramp: null, pedal: 0, ott: [], tied: new Map(), swing: stf.swing || 0, perc: stf.clef === 'p' || stf.kind === 'perc', dv: Array.isArray(stf.dynvel) && stf.dynvel.length >= 8 ? stf.dynvel : null, lastDyn: null }));
    this.rng = 12345;
    this.started = false;
    for (const st of this.S) if (st.dv) st.v = st.dv[DYN_ORDER.indexOf('mf')] ?? st.v; // a staff with its own dynamic table starts at ITS mf (NWC DynVel), not the global one
  }
  // initial track headers; called once before the first emitted measure (after an optional dry run, so ps reflects the window start)
  start() {
    if (this.started) return; this.started = true;
    const title = this.opts.title || this.hdr.title || 'HMP score';
    this.cond.write([0, ...textMeta(3, title)]);
    if (this.hdr.copyright) this.cond.write([0, ...textMeta(2, this.hdr.copyright)]);
    this.staves.forEach((stf, s) => {
      const t = this.trk[s], p = this.S[s].ps, ch = p.ch & 15;
      t.write([0, ...textMeta(3, stf.name || 'Staff')]);
      if (p.bank) t.write([0, 0xB0 | ch, 0, (p.bank >> 7) & 127, 0, 0xB0 | ch, 32, p.bank & 127]);
      t.write([0, 0xC0 | ch, p.prog & 127, 0, 0xB0 | ch, 7, clamp(p.vol, 0, 127), 0, 0xB0 | ch, 10, clamp(p.pan, 0, 127)]);
      if (stf.rev != null) t.write([0, 0xB0 | ch, 91, stf.rev & 127]);
      if (stf.cho != null) t.write([0, 0xB0 | ch, 93, stf.cho & 127]);
    });
  }
  rand() { this.rng = (this.rng * 1103515245 + 12345) & 0x7fffffff; return this.rng / 0x7fffffff * 2 - 1; }
  velTable(s) { const dv = this.S[s].dv, hd = this.hdr.dyn; return n => dv ? dv[DYN_ORDER.indexOf(n)] ?? (hd && hd[n]) ?? DYN_VEL[n] : (hd && hd[n]) ?? DYN_VEL[n]; }
  keyframeSeed(m) { // a keyframe measure carries the running state at its start
    if (m.ps) for (const k in m.ps) if (this.S[k]) Object.assign(this.S[k].ps, m.ps[k]);
    if (m.dy) for (const k in m.dy) if (this.S[k]) { const v = this.velTable(+k)(m.dy[k]); if (v) this.S[k].v = v; }
    if (m.pd) for (const k in m.pd) if (this.S[k]) this.S[k].pedal = m.pd[k] ? 1 : 0;
    if (m.sp) for (const o of m.sp) { const S = this.S[o.st]; if (S && o.t === 'ottava') S.ott.push({ from: -1, to: o.len < 0 ? Infinity : o.len, n: o.n, open: o.len < 0 }); }
  }
  // drop everything emitted so far (used after the dry run that only builds the running state)
  resetOutput() {
    this.cond = new Track(this.opts.raw !== true, this.div / TPQ); this.trk = this.staves.map(() => new Track(this.opts.raw !== true, this.div / TPQ)); this.T = 0; this.sec = 0; this.lastTickT = 0; this.lastBpmEff = 0;
    this.played = 0; this.index = []; this.lastTs = null; this.lastKs = undefined; this.prevIdx = -2;
    for (const S of this.S) { S.off = 0; S.tied.clear(); S.ott = S.ott.map(o => ({ ...o, from: -1, to: o.to === Infinity ? Infinity : o.to })); S.ramp = null; }
  }
  midiPitch(s, st, pstr, t, perc) {
    const stf = this.staves[s], S = this.S[s];
    if (perc) { const mp = stf.perc?.map?.[pstr]; if (mp && mp.midi != null) return clamp(mp.midi, 0, 127); return clamp(midiOfStr(pstr), 0, 127); }
    let n = midiOfStr(pstr) + (S.ps.trans | 0);
    // the stored pitch is the sounding pitch at its staff position, the clef octave (g-8 ...) only shifts where it is drawn (clefInfo().mid), so it is NOT added again here
    for (const o of S.ott) if (t >= o.from && t < o.to) n += ottavaSemis(o.n);
    return clamp(n, 0, 127);
  }
  isMuted(s, e) { return !!(this.S[s].ps.mute || (this.anySolo && !this.staves[s].solo) || e?.ply?.mute || e?.hid === 2); }
  velAt(s, t) {
    const S = this.S[s], r = S.ramp; if (!r) return S.v;
    if (t >= r.t1) return r.v1; if (t <= r.t0) return r.v0;
    return Math.round(r.v0 + (r.v1 - r.v0) * (t - r.t0) / (r.t1 - r.t0));
  }
  // ---- one measure. m = measure, st = its resolved state (ts, ks, tmp, clefs), idx = original measure index
  measure(m, st, idx) {
    const T = this.T, len = measureLen(m, st.ts), cap = len, tr = this.trk, cond = this.cond;
    const dry = this.dry; if (!dry) this.start();
    const continuous = idx === this.prevIdx + 1; this.prevIdx = idx;
    if (!this.lastTs || this.lastTs[0] !== st.ts[0] || this.lastTs[1] !== st.ts[1]) { cond.add(T, PRIO.ctl, meta(0x58, [st.ts[0], Math.round(Math.log2(st.ts[1])), 24, 8])); this.lastTs = st.ts.slice(); }
    if (this.lastKs !== st.ks) { cond.add(T, PRIO.ctl, meta(0x59, [st.ks & 255, m.km === 'minor' ? 1 : 0])); this.lastKs = st.ks; }
    if (m.tmp || !continuous || this.base == null) this.base = st.tmp;
    // swing ratio for this measure per staff
    const mSwing = m.swing || this.swingAll;
    const tl = [{ t: 0, bpm: this.base }]; const ferm = []; // tempo timeline inside this measure, fermata intervals
    if (m.ps) this.S.forEach((S, s) => { const c = m.ps[s]; if (!c) return; this.applyPs(s, T, c); });
    for (const S of this.S) { for (const x of S.tied.values()) x.touched = false; }
    for (let s = 0; s < this.staves.length; s++) {
      const stf = this.staves[s], S = this.S[s], track = tr[s], perc = S.perc, ch = () => S.ps.ch & 15;
      const swing = S.swing || mSwing || 0;
      const voices = m.v[s] || [];
      for (let vi = 0; vi < voices.length; vi++) {
        const voice = voices[vi]; let pos = 0, gq = [];
        const emit = (t, prio, bytes) => { if (!dry) return track.add(T + (S.off || 0) + t, prio, bytes); return null; };   // S.off: this staff's own clock vs the bar grid (pad rests, see below)
        const setDyn = name => { const v = this.velTable(s)(name); if (v) { S.v = v; S.ramp = null; S.lastDyn = name; } };
        for (let i = 0; i < voice.length; i++) {
          const e = voice[i];
          if (e.k === 'o') { pos = this.object(e, s, T, pos, cap, tl, voice, i, emit, setDyn, ferm, len); continue; }
          if (e.k === 'x') continue;
          if (e.dyn) setDyn(e.dyn);
          if (e.hp === '<' || e.hp === '>') this.startRamp(s, T + pos, e.hp, voice, i, len - pos, T, e.hpl);
          if (e.gr) { if (e.gt !== 'after') gq.push(e); continue; }
          let dur = evTicks(e);
          // grace notes before this event take their time from it
          let steal = 0, g0 = pos; let gdur = 0;
          if (gq.length) {   // grace notes before this event: on the beat they steal time from it (an appoggiatura half of it), or sound just before the beat
            const base = this.opts.graceTicks || GRACE, n = gq.length, short = Math.max(1, Math.min(base, Math.floor(dur / 2 / n) || GRACE));
            gdur = short;
            if (this.opts.graceBefore && T + pos >= short * n) { g0 = pos - short * n; }
            else {
              if (gq[0].gt === 'app' && this.opts.graceApp !== 0 && dur > 0) gdur = Math.max(1, Math.floor(dur * (e.dt ? 2 / 3 : 1 / 2) / n));
              if (dur > 0) { steal = gdur * n; if (steal >= dur) steal = 0; }
            }
          }
          gq.forEach((g, k) => { const gt = g0 + k * gdur; const pl = g.k === 'n' ? [g.p] : g.p || []; for (const p of pl) { const nn = this.midiPitch(s, st, p, T + gt, perc); if (!this.isMuted(s, g)) { emit(gt, PRIO.on, [0x90 | ch(), nn, this.velAt(s, T + gt)]); emit(gt + gdur - 1, PRIO.off, [0x80 | ch(), nn, 0]); } } });
          gq = [];
          if (e.k === 'r') { if (e.ar && e.ar.some(a => /^fer/.test(a))) ferm.push({ t0: pos, t1: pos + dur, f: playTicks(e) / (dur || 1) * (this.opts.fermataFactor ? this.opts.fermataFactor / 2 : 1) }); pos += dur; continue; }
          if (e.k !== 'n' && e.k !== 'c') continue;
          // after-graces at the tail of this note
          let tail = 0, tailG = [];
          for (let j = i + 1; j < voice.length && voice[j].gr && voice[j].gt === 'after'; j++) tailG.push(voice[j]);
          if (tailG.length) { const gd = Math.max(1, Math.min(this.opts.graceTicks || GRACE, Math.floor(dur / 2 / tailG.length))); tail = gd * tailG.length; tailG.forEach((g, k) => { const gt = pos + dur - tail + k * gd; const pl = g.k === 'n' ? [g.p] : g.p || []; for (const p of pl) { const nn = this.midiPitch(s, st, p, T + gt, perc); if (!this.isMuted(s, g)) { emit(gt, PRIO.on, [0x90 | ch(), nn, this.velAt(s, T + gt)]); emit(gt + gd - 1, PRIO.off, [0x80 | ch(), nn, 0]); } } }); }
          let on = pos + steal, d = dur - steal - tail; if (d <= 0) { d = dur; on = pos; }
          // swing: eighth (or sixteenth) pairs without tuplet
          if (swing > 0.505 && !e.tp && (e.d === 8 || e.d === 16) && (!this.opts.swingUnit || e.d === this.opts.swingUnit) && !e.dt) {
            const u = WHOLE / e.d, pair = 2 * u, ph = ((T + pos) % pair);
            if (ph === 0) { /* first of pair, keeps its start, longer */ if (this.pairNext(voice, i, u)) d = Math.round(pair * swing) - steal; }
            else if (ph === u) { const sh = Math.round(pair * (swing - 0.5)); on += sh; d = Math.max(1, d - sh); }
          }
          if (e.ply?.delay) on += e.ply.delay;
          if (this.opts.human !== false && this.hdr.human && !perc) { const h = this.hdr.human; if (h.t) on = Math.max(pos, on + Math.round(this.rand() * h.t * K)); }
          let vel = e.vel ?? this.velAt(s, T + pos);
          if (this.hdr.human?.v && e.vel == null) vel = clamp(vel + Math.round(this.rand() * this.hdr.human.v), 1, 127);
          const ar = e.ar || [];
          if (ar.includes('acc') || ar.includes('marc') || ar.includes('sfz-mark')) vel += 20; else if (ar.includes('stress')) vel += 12; else if (ar.includes('unstress') || ar.includes('ghost')) vel -= 20;
          if (e.dyn === 'sfz' || e.dyn === 'sf' || e.dyn === 'rfz') vel += 10;
          vel = clamp(Math.round(vel), 1, 127);
          let playLen = d;
          if (ar.includes('stac') || ar.includes('stacc')) playLen = Math.max(1, Math.round(d * 0.5)); else if (ar.includes('portato')) playLen = Math.max(1, Math.round(d * 0.75));
          if (ar.length && (ar.includes('breath') || ar.includes('caesura')) && this.opts.orn !== false) playLen = Math.max(1, Math.min(playLen, d - Math.min((ar.includes('caesura') ? 480 : 120) * K, Math.floor(d / 2))));   // breath / caesura: a short gap at the end of the note
          if (e.ply?.len != null) playLen = Math.max(1, Math.round(d * e.ply.len));
          const fer = ar.find(a => /^fer/.test(a)); if (fer) ferm.push({ t0: pos, t1: pos + dur, f: playTicks(e) / (dur || 1) * (this.opts.fermataFactor ? this.opts.fermataFactor / 2 : 1) });
          const pitches = e.k === 'n' ? [e.p] : e.p;
          const muted = this.isMuted(s, e);
          // arpeggio: spread the chord up
          const arp = ar.includes('arp') || ar.includes('arp-up') || ar.includes('arp-down');
          let order = pitches.map((p, k) => k);
          if (arp && pitches.length > 1) { order.sort((a, b) => midiOf(parsePitch(pitches[a])) - midiOf(parsePitch(pitches[b]))); if (ar.includes('arp-down')) order.reverse(); }
          order.forEach((k, rank) => {
            const nd = e.nd?.[k] || (e.k === 'n' ? e : {});
            const tie = (e.tie || nd.tie) ? 1 : 0, mute = muted || nd.mute || (e.k === 'c' && nd.hid === 2);
            let nn = this.midiPitch(s, st, pitches[k], T + on, perc);
            // quarter-tone stem: every head goes through the per-note-channel pitch-bend path (score-midi-micro.mjs)
            const mh = perc ? null : this.mtHead(e, k, pitches[k], nn);
            if (mh) { if (mute) return; if (this.mtPlay({ s, S, e, k, ar, st, pstr: pitches[k], hd: mh, T, pos, dur, tail, on, d, on2: on + (arp && pitches.length > 1 ? Math.min(Math.floor(d / 2 / pitches.length), this.opts.arpTicks || 60 * K) * rank : 0), len2: Math.max(1, playLen - (arp && pitches.length > 1 ? Math.min(Math.floor(d / 2 / pitches.length), this.opts.arpTicks || 60) * rank : 0)), vel, tie, emit })) return; nn = mh.round; }
            const key = ch() * 128 + nn, open = S.tied.get(key);   // number key (channel, note); the quarter-tone path uses its own 'q...' string keys in the same map
            const aoff = arp && pitches.length > 1 ? Math.min(Math.floor(d / 2 / pitches.length), this.opts.arpTicks || 60 * K) * rank : 0;
            if (open && open.end === T + pos) { // continuation of a tied note
              open.end = T + pos + dur - tail; open.touched = true; if (open.off) open.off.t = open.end + (S.off || 0);
              if (!tie) { S.tied.delete(key); if (open.off) open.off.hold = false; } else if (open.off) open.off.hold = true;
              return;
            }
            if (mute) return;
            if (tie) { const off = emit(on + d, PRIO.off, [0x80 | ch(), nn, 0]); if (off) off.hold = true; emit(on, PRIO.on, [0x90 | ch(), nn, vel]); S.tied.set(key, { end: T + pos + dur - tail, off, touched: true }); return; }
            const on2 = on + aoff, len2 = Math.max(1, playLen - aoff);
            const vs = this.orn(ar, pitches[k], nn, on2, len2, T, s, st, e, perc);
            if (vs) { for (const x of vs) { emit(x.t, PRIO.on, [0x90 | ch(), x.n, vel]); emit(x.t + x.len, PRIO.off, [0x80 | ch(), x.n, 0]); } }
            else { emit(on2, PRIO.on, [0x90 | ch(), nn, vel]); emit(on2 + len2, PRIO.off, [0x80 | ch(), nn, 0]); }
          });
          if (e.ly && !dry) { const l = Array.isArray(e.ly) ? e.ly[0] : e.ly; if (l) { const syl = String(l); const hy = /-$/.test(syl), mel = /_$/.test(syl); const txt = syl.replace(/[-_]$/, '').replace(/~/g, ' '); track.add(T + pos, PRIO.ctl, textMeta(5, hy ? txt : mel ? txt + ' ' : txt + ' ')); } }
          pos += dur;
        }
      }
      // pad rests (np:1, written by the converters where a staff's own bar is shorter than the bar grid, e.g. NWC staves have independent barlines) are bar-grid filler, not time:
      // the staff's later bars start that much earlier, like in the source program where every staff runs on its own accumulated length
      let pad = 0; for (const v of voices) { let t = 0; for (const e of v) if (e.k === 'r' && e.np) t += e.full ? len : evTicks(e); pad = Math.max(pad, Math.min(t, len)); }
      if (pad) S.off = (S.off || 0) - pad;
      for (const [k, x] of S.tied) if (!x.touched) { S.tied.delete(k); if (x.off) x.off.hold = false; if (x.iv) x.iv.e = x.end; }
    }
    // tempo events of this measure: base tempo, o tempo events, fermata stretch
    this.emitTempo(T, tl, ferm, len, idx);
    this.T = T + len;
    if (!dry) tr.forEach((t, s) => t.flush(this.T + (this.S[s].off || 0)));   // a staff running on its own clock (S.off) is final only up to its own time
    if (!dry) { cond.flush(this.T); }
    for (const S of this.S) S.ott = S.ott.filter(o => o.to > this.T);
    return len;
  }
  pairNext(voice, i, u) { const n = voice[i + 1]; return n && n.k !== 'o' && n.k !== 'x' && !n.gr && n.d === voice[i].d && !n.tp && !n.dt; }
  applyPs(s, T, c) {
    const S = this.S[s], p = S.ps, tk = this.trk[s], ch = p.ch & 15; if (this.dry) { Object.assign(p, c); return; }
    const w = (prio, b) => tk.add(T, prio, b);
    if (c.ch != null) p.ch = c.ch; const ch2 = p.ch & 15;
    if (c.bank != null && c.bank !== p.bank) { w(PRIO.ctl, [0xB0 | ch2, 0, (c.bank >> 7) & 127]); w(PRIO.ctl, [0xB0 | ch2, 32, c.bank & 127]); }
    if (c.prog != null) w(PRIO.ctl, [0xC0 | ch2, c.prog & 127]);
    if (c.vol != null) w(PRIO.ctl, [0xB0 | ch2, 7, clamp(c.vol, 0, 127)]);
    if (c.pan != null) w(PRIO.ctl, [0xB0 | ch2, 10, clamp(c.pan, 0, 127)]);
    Object.assign(p, c); void ch;
  }
  startRamp(s, tAbs, dir, voice, i, remain, T, hpl) {
    const S = this.S[s]; let t1 = null, target = null;
    if (hpl > 0) t1 = tAbs + hpl;
    let acc = evTicks(voice[i]);
    for (let j = i + 1; j < voice.length; j++) { const f = voice[j]; if (f.k === 'o' && f.t === 'dyn' && f.v && target == null) target = this.velTable(s)(f.v); if (f.dyn && target == null) target = this.velTable(s)(f.dyn); if (f.hp === 'e' || f.dyn || (f.k === 'o' && f.t === 'dyn')) { if (t1 == null) t1 = tAbs + acc; break; } acc += evTicks(f); }
    if (t1 == null) t1 = tAbs + remain;
    const v0 = this.velAt(s, tAbs); const v1 = target ?? clamp(v0 + (dir === '<' ? 28 : -28), 20, 127);
    S.v = v0; S.ramp = { t0: tAbs, t1: Math.max(t1, tAbs + 1), v0, v1 };
  }
  // zero-duration objects; returns the new pos
  object(e, s, T, pos, cap, tl, voice, i, emit, setDyn, ferm, len) {
    const S = this.S[s], ch = S.ps.ch & 15, t = e.t;
    const ps = pos;
    switch (t) {
      case 'dyn': if (e.v) setDyn(e.v); if (e.vel) { S.v = e.vel; S.ramp = null; } break;
      case 'hairpin': { const dir = e.dir; if (dir === '<' || dir === '>') { const v0 = e.v0 > 0 ? e.v0 : this.velAt(s, T + ps), v1 = e.v1 > 0 ? e.v1 : e.to ? (this.velTable(s)(e.to) ?? v0) : clamp(v0 + (dir === '<' ? 28 : -28), 20, 127); const l = e.len > 0 ? e.len : len - ps; S.ramp = { t0: T + ps, t1: T + ps + l, v0, v1 }; S.v = v0; } break; }
      case 'time': if (e.ts && e.u === 1 && !this.dry) { this.cond.add(T + ps, PRIO.ctl, meta(0x58, [e.ts[0] & 255, Math.round(Math.log2(e.ts[1])), 24, 8])); this.lastTs = e.ts.slice(); } break;
      case 'key': if (e.u === 1 && !e.ka && !this.dry) { this.cond.add(T + ps, PRIO.ctl, meta(0x59, [(e.ks | 0) & 255, 0])); this.lastKs = e.ks | 0; } break;
      case 'pbend': { // user pitch bend: always on the staff's OWN channel (quarter-tone notes use their own pooled channels and are not affected)
        const want = e.rng || 2; if (want !== (S.bendRng || 2)) { for (const b of rpnRange(ch, want)) emit(ps, PRIO.ctl, b); S.bendRng = want; }
        const bpm = tl[tl.length - 1].bpm || 120; for (const [dt, raw] of bendStream(e, bpm)) { emit(ps + dt, PRIO.ctl, bendBytes(ch, raw)); S.bendNZ = Math.round(raw) !== 8192; } break; }
      case 'ottava': S.ott.push({ from: T + ps, to: e.len > 0 ? T + ps + e.len : Infinity, n: e.n, open: !(e.len > 0) }); break;
      case 'end': if (e.of === 'ottava') { for (let k = S.ott.length - 1; k >= 0; k--) if (S.ott[k].open) { S.ott[k].to = T + ps; S.ott[k].open = false; break; } } break;
      case 'pedalpt': { const dn = e.s === 'down', up = e.s === 'up'; if (up || e.s === 'change') emit(ps, PRIO.ctl, [0xB0 | ch, 64, 0]); if (dn || e.s === 'change') emit(e.s === 'change' ? ps + 1 : ps, PRIO.ctl, [0xB0 | ch, 64, 127]); S.pedal = up ? 0 : 1; break; }
      case 'pedal': { emit(ps, PRIO.ctl, [0xB0 | ch, 64, 127]); if (e.len > 0) emit(ps + e.len, PRIO.ctl, [0xB0 | ch, 64, 0]); if (Array.isArray(e.ch)) for (const c of e.ch) { emit(ps + c, PRIO.ctl, [0xB0 | ch, 64, 0]); emit(ps + c + 1, PRIO.ctl, [0xB0 | ch, 64, 127]); } break; }
      case 'mpc': {
        const cc = e.cc, val = e.val ?? 0;
        const send = (tt, v) => { if (cc === 'pb') { const x = clamp(Math.round(v) + (v >= -8192 && v <= 8191 ? 8192 : 0), 0, 16383); emit(tt, PRIO.ctl, [0xE0 | ch, x & 127, x >> 7]); } else if (cc === 'pc') emit(tt, PRIO.ctl, [0xC0 | ch, v & 127]); else if (cc === 'at') emit(tt, PRIO.ctl, [0xD0 | ch, clamp(v, 0, 127)]); else if (typeof cc === 'number') emit(tt, PRIO.ctl, [0xB0 | ch, cc & 127, clamp(Math.round(v), 0, 127)]); };
        if (e.ramp > 0 && e.from != null) { const n = Math.max(1, Math.ceil(e.ramp / (120 * K))); for (let k = 0; k <= n; k++) send(ps + Math.round(e.ramp * k / n), e.from + (val - e.from) * k / n); } else send(ps, val);
        break;
      }
      case 'instr': { const c = {}; for (const k of ['prog', 'bank', 'ch', 'vol', 'pan', 'trans']) if (e[k] != null) c[k] = e[k]; this.applyPsAt(s, T + ps, c, emit, ps); break; }
      case 'sysex': { const hex = String(e.hex || '').replace(/[^0-9a-fA-F]/g, ''); const b = []; for (let k = 0; k + 1 < hex.length; k += 2) b.push(parseInt(hex.substr(k, 2), 16)); if (b.length) { if (b[0] !== 0xF0) b.unshift(0xF0); const body = b.slice(1); if (body[body.length - 1] !== 0xF7) body.push(0xF7); emit(ps, PRIO.ctl, [0xF0, ...vlq(body.length), ...body]); } break; }
      case 'swing': if (e.r) S.swing = e.r; break;
      case 'tempo': {
        if (e.bpm > 0) { const tp = Math.max(0, Math.min(len, e.at != null ? e.at : ps)), entry = { t: tp, bpm: e.bpm }; if (e.to > 0 && e.len > 0) { for (const st of tempoSteps(e)) tl.push({ t: tp + st.t, bpm: st.bpm }); } else if (e.len > 0 && /rit|accel/.test(e.var || '')) { const from = tl[tl.length - 1].bpm, n = Math.min(4096, Math.max(1, Math.ceil(e.len / (240 * K)))); for (let k = 1; k <= n; k++) tl.push({ t: tp + Math.round(e.len * k / n), bpm: from + (e.bpm - from) * k / n }); } else tl.push(entry); }   // every tempo mark of every staff is exported at its exact time
        break;
      }
      case 'fermata': { const nx = voice.slice(i + 1).find(x => x.k !== 'o' && x.k !== 'x' && !x.gr); if (nx) ferm.push({ t0: ps, t1: ps + evTicks(nx), f: e.hold || this.opts.fermataFactor || 2 }); break; }
      case 'rehearsal': if (e.txt && !this.dry) this.cond.add(T + ps, PRIO.ctl, textMeta(6, String(e.txt))); break;
      case 'text': case 'expr': if (e.txt && !this.dry && this.opts.text !== false) this.trk[s].add(T + ps, PRIO.ctl, textMeta(1, String(e.txt))); break;
      default: break;
    }
    return pos;
  }
  applyPsAt(s, tAbs, c, emit, ps) {
    const S = this.S[s], p = S.ps; if (c.ch != null) p.ch = c.ch; const ch2 = p.ch & 15;
    if (c.bank != null && c.bank !== p.bank) { emit(ps, PRIO.ctl, [0xB0 | ch2, 0, (c.bank >> 7) & 127]); emit(ps, PRIO.ctl, [0xB0 | ch2, 32, c.bank & 127]); }
    if (c.prog != null) emit(ps, PRIO.ctl, [0xC0 | ch2, c.prog & 127]);
    if (c.vol != null) emit(ps, PRIO.ctl, [0xB0 | ch2, 7, clamp(c.vol, 0, 127)]);
    if (c.pan != null) emit(ps, PRIO.ctl, [0xB0 | ch2, 10, clamp(c.pan, 0, 127)]);
    Object.assign(p, c); void tAbs;
  }
  // ornaments expand into several short notes: returns [{t,n,len}] (t relative to measure start) or null
  orn(ar, pstr, nn, on, len, T, s, st, e, perc) {
    if (perc || !ar.length) return null;
    const p = parsePitch(pstr), ks = st.ks, alt = keyAlters(ks);
    const neigh = (dir, forced) => { let step = p.step + dir, oct = p.oct; if (step > 6) { step = 0; oct++; } if (step < 0) { step = 6; oct--; } const m = midiOf({ step, alter: forced !== undefined ? forced : alt[step], oct }); return clamp(nn + (m - midiOf({ step: p.step, alter: alt[p.step], oct: p.oct })), 0, 127); };
    const trem = ar.find(a => /^trem[1-5]$/.test(a));
    const unit = Math.min(120 * K, Math.floor(len / 4));
    if (ar.some(a => /^trill/.test(a)) && len >= 240 * K) {
      // upper note: the one in the key, or the written accidental of trill-flat / trill-sharp / trill-nat
      const up = neigh(1, ar.includes('trill-flat') ? -1 : ar.includes('trill-sharp') ? 1 : ar.includes('trill-nat') ? 0 : undefined); const u = this.opts.trillTicks || 120 * K, out = [], sw = this.opts.trillUpper ? 1 : 0; let k = 0;
      for (let x = 0; x + u <= len + 1; x += u, k++) out.push({ t: on + x, n: (k + sw) % 2 ? up : nn, len: Math.min(u, len - x) });
      return out;
    }
    if ((ar.includes('mord') || ar.includes('prall') || ar.includes('mord-inv')) && len >= 240 * K) { const o = ar.includes('mord') ? neigh(-1) : neigh(1); return [{ t: on, n: nn, len: unit }, { t: on + unit, n: o, len: unit }, { t: on + 2 * unit, n: nn, len: len - 2 * unit }]; }
    if ((ar.includes('turn') || ar.includes('turn-inv')) && len >= 480 * K) { const a = neigh(1), b = neigh(-1), q = Math.floor(len / 4), seq = ar.includes('turn-inv') ? [b, nn, a, nn] : [a, nn, b, nn]; return seq.map((n, k) => ({ t: on + q * k, n, len: k === 3 ? len - 3 * q : q })); }
    if (trem) { const n = +trem[4], u = 480 * K / (1 << (n - 1)); if (len >= 2 * u) { const out = []; for (let x = 0; x + u <= len + 1; x += u) out.push({ t: on + x, n: nn, len: Math.min(u, len - x) }); return out; } }
    void T; void s; void e;
    return null;
  }
  emitTempo(T, tl, ferm, len, idx) {
    const cond = this.cond;
    tl = tl.map((x, k) => [x, k]).sort((a, b) => a[0].t - b[0].t || a[1] - b[1]).map(x => x[0]);   // marks of different staves arrive in staff order, not in time order
    const pts = new Set(tl.map(x => x.t)); for (const f of ferm) { pts.add(f.t0); pts.add(f.t1); } pts.add(0);
    const at = t => { let b = tl[0].bpm; for (const x of tl) if (x.t <= t) b = x.bpm; return b; };
    const factor = t => { let f = 1; if (this.opts.fermata === false) return 1; for (const x of ferm) if (t >= x.t0 && t < x.t1 && x.f > f) f = x.f; return f; };
    // seconds at measure start
    if (this.lastBpmEff) this.sec += (T - this.lastTickT) * 60 / (this.lastBpmEff * TPQ); this.lastTickT = T;
    if (this.played % BLOCK === 0 && !this.dry) this.index.push({ i: this.played, m: idx, tick: T, sec: this.sec });
    this.played++;
    for (const t of [...pts].sort((a, b) => a - b)) {
      if (t >= len && t !== 0 && !(t === len && tl.some(x => x.t === len))) continue;   // a tempo mark at the very end of the bar is exported at the start of the next one (it used to be dropped)
      const bpm = at(t) / factor(t) * (this.opts.speed || 1), abs = T + t;
      if (Math.abs(bpm - this.lastBpmEff) > 1e-9) {
        if (this.lastBpmEff) this.sec += (abs - this.lastTickT) * 60 / (this.lastBpmEff * TPQ); this.lastTickT = abs;
        const us = usPerQuarter(bpm); cond.add(abs, PRIO.ctl - 0.5, meta(0x51, [us >> 16 & 255, us >> 8 & 255, us & 255])); this.lastBpmEff = bpm;
      }
    }
    if (!this.lastBpmEff) this.lastBpmEff = at(0) * (this.opts.speed || 1);
    this.base = at(len) > 0 && tl.length > 1 ? at(len) : this.base;
  }
  // finished: Blob parts (header, per-track header + body blobs) and total size
  finish() {
    this.endReset();   // pitch bend / pedal never leak past the end of a window or song (score-midi-micro.mjs)
    this.cond.finish(); const tracks = [this.cond, ...this.trk]; tracks.forEach((t, k) => { if (k) t.finish(); });
    const head = new Uint8Array([...str('MThd'), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(this.div)]);
    const parts = [head]; let size = head.length;
    for (const t of tracks) { parts.push(new Uint8Array([...str('MTrk'), ...u32(t.total)]), ...t.chunks); size += 8 + t.total; }
    return { parts, size, index: this.index, seconds: this.lastBpmEff ? this.sec + (this.T - this.lastTickT) * 60 / (this.lastBpmEff * TPQ) : 0, measures: this.played, mtRounded: this.mtRounded | 0 };
  }
}
installMicro(MidiExporter);
installPlaybackExt(MidiExporter);

// ---------- in-memory export (editor, tests). measures: array (already limited), staves, opts {repeats:false, title, fermata, text}
export function scoreToMidi(staves, measures, opts = {}) {
  { const r = applyPlayback(opts.hdr || {}, opts); opts = r.opts; if (r.hdr !== (opts.hdr || {})) opts = { ...opts, hdr: r.hdr }; }
  const sts = resolveStates(measures, staves);
  const up = opts.repeats === false ? null : userPlayback(measures, opts.hdr || {}, opts);
  if (up) { measures = up.pm; sts.length = 0; sts.push(...resolveStates(measures, staves)); }
  const order = opts.repeats === false ? measures.map((_, i) => i) : up ? up.order : expandJumps(measures, 200000);
  const ex = new MidiExporter(staves, opts.hdr || {}, { ...opts, raw: true });
  if (measures.length && measures[0].kf) ex.keyframeSeed(measures[0]);
  for (const mi of order) ex.measure(measures[mi], sts[mi], up ? up.orig[mi] : mi);
  const r = ex.finish(), out = new Uint8Array(r.size); let o = 0;
  for (const p of r.parts) { if (p instanceof Uint8Array) { out.set(p, o); o += p.length; } else throw new Error('blob in sync export: too large; use scoreToMidiBlob'); }
  out.mtRounded = ex.mtRounded | 0;
  return out;
}

// ---------- lazy playback order (same result as expandJumps, but reads measure markers through meta(i) -> Promise|object, so
// it never needs the whole score). meta(i) returns {rs, bar, rep, end, marks:[[name, where]...]} for measure i.
export async function* playOrder(first, last, meta, opts = {}) {
  const jumps = opts.jumps !== false;
  const repeats = async function* (from, to, noRepeat) {
    if (noRepeat) { for (let i = from; i <= to; i++) yield i; return; }
    let i = from, start = from, pass = 1, prevEnd = false, voltaMax = -1, guard = 0, n = 0;
    while (i <= to && n < (opts.limit || 1e9) && guard++ < (opts.limit || 1e9) * 4) {
      const m = await meta(i);
      if (m.end && !m.end.includes(pass)) { voltaMax = Math.max(voltaMax, i); i++; prevEnd = true; continue; }
      if (!m.end && prevEnd && i > voltaMax) { pass = 1; prevEnd = false; }
      if (m.rs) start = i;
      yield i; n++;
      if (m.end) { prevEnd = true; voltaMax = Math.max(voltaMax, i); }
      if (m.bar === 'repend' || m.bar === 'repboth') { const times = m.rep || 2; if (pass < times) { pass++; i = start; continue; } pass = 1; start = i + 1; }
      i++;
    }
  };
  if (!jumps) { yield* repeats(first, last, false); return; }
  const marksOf = async i => (await meta(i)).marks || [];
  const find = async (name, from) => { for (let i = from; i <= last; i++) if ((await marksOf(i)).some(x => x[0] === name)) return i; return -1; };
  let jIdx = -1, jName = null;
  for (let k = first; k <= last; k++) { const j = (await marksOf(k)).find(x => /^(dc|ds)/.test(x[0])); if (j) { jIdx = k; jName = j[0]; break; } }
  if (jIdx < 0) { yield* repeats(first, last, false); return; }
  yield* repeats(first, jIdx, false);
  const target = jName.startsWith('dc') ? first : Math.max(first, await find('segno', first));
  const toCoda = /alcoda/i.test(jName), toFine = /alfine/i.test(jName);
  const fineAt = await find('fine', target), codaFrom = await find('tocoda', target);
  const stop = toFine && fineAt >= 0 ? fineAt : toCoda && codaFrom >= 0 ? codaFrom : jIdx;
  yield* repeats(target, stop, true);
  if (toCoda && codaFrom >= 0) { const c = await find('coda', stop + 1); yield* repeats(c >= 0 ? c : jIdx + 1, last, true); }
}
export const measureMeta = m => { const marks = [...(m.fl || []).map(f => [f, 0]), ...(m.fl2 || []).map(f => [f, 1])]; for (const sv of m.v || []) for (const v of sv) for (const e of v) if (e.k === 'o' && e.t === 'flow') marks.push([e.f, 1]); return { rs: m.rs, bar: m.bar, rep: m.rep, end: m.end, marks }; };

// ---------- block export. read(a, b) -> Promise<measure[]> for measures a..b-1 (a is a multiple of BLOCK so the first measure is a keyframe).
// Returns {blob, size, index, seconds, measures}; `index` has one entry per 64 played measures: {i: playedIndex, m: measureIndex, tick, sec}.
export async function scoreToMidiBlob({ staves, hdr = {}, count, read, from = 0, to = count, opts = {} }) {
  { const r = applyPlayback(hdr, opts); hdr = r.hdr; opts = r.opts; }
  let blk = -1, ms = null, sts = null;
  const load = async b => { if (b === blk) return; const a = b * BLOCK; ms = await read(a, Math.min(count, a + BLOCK)); sts = resolveStates(ms, staves); blk = b; };
  const get = async i => { await load(Math.floor(i / BLOCK)); return [ms[i % BLOCK], sts[i % BLOCK]]; };
  const ex = new MidiExporter(staves, hdr, { ...opts, midiDiv: opts.midiDiv || (count > 100000 ? TPQ / 16 : count > 8000 ? TPQ / 4 : TPQ) });
  const last = Math.min(count, to) - 1;
  if (from > 0) { // dry run from the keyframe to build the running state at `from`
    const kf = Math.floor(from / BLOCK) * BLOCK; ex.dry = true; const [m0] = await get(kf); ex.keyframeSeed(m0);
    for (let i = kf; i < from; i++) { const [m, st] = await get(i); ex.measure(m, st, i); }
    ex.dry = false; ex.resetOutput();
  } else if (count) { const [m0] = await get(0); if (m0.kf) ex.keyframeSeed(m0); }
  // user repeats / voltas / D.C. / D.S. at time positions (score header flag ctl:1): needs the whole score, so only for scores that fit comfortably in memory
  let up = null;
  if (opts.repeats !== false && hdr.ctl && count <= 4096) { const all = []; for (let a = 0; a < count; a += BLOCK) all.push(...await read(a, Math.min(count, a + BLOCK))); up = userPlayback(all, hdr, opts); if (up) { up.sts = resolveStates(up.pm, staves); } }
  if (up && from > 0) { const k = up.order.findIndex(j => up.orig[j] === from); if (k > 0) up.order = up.order.slice(k); }
  if (up) { const o = []; for (const j of up.order) o.push(j); const n = o.length; let cnt = 0; for (const j of o) { ex.measure(up.pm[j], up.sts[j], up.orig[j]); if (++cnt >= (opts.maxMeasures || Infinity) || opts.signal?.aborted) break; } void n; const r = ex.finish(); return { blob: new Blob(r.parts, { type: 'audio/midi' }), size: r.size, index: r.index, seconds: r.seconds, measures: r.measures, mtRounded: r.mtRounded, plan: up.errors, full: true }; }
  const order = opts.repeats === false ? (async function* () { for (let i = from; i <= last; i++) yield i; })() : playOrder(from, last, async i => measureMeta((await get(i))[0]), { jumps: from === 0 });
  const cap = opts.maxMeasures || Infinity; let n = 0;
  for await (const i of order) { const [m, st] = await get(i); ex.measure(m, st, i); if (++n >= cap) break; if (opts.signal?.aborted) break; }
  const r = ex.finish();
  return { blob: new Blob(r.parts, { type: 'audio/midi' }), size: r.size, index: r.index, seconds: r.seconds, measures: r.measures, mtRounded: r.mtRounded };
}
// which measure sounds at `sec`? Uses the sparse index from scoreToMidiBlob, then walks forward through measure lengths and tempos (read as above).
export async function locate(idx, sec, { staves, count, read, speed = 1 }) {
  if (!idx?.length) return 0;
  let e = idx[0]; for (const x of idx) if (x.sec <= sec) e = x; else break;
  let blk = -1, ms = null, sts = null;
  let i = e.m, t = e.sec, played = 0;
  while (i < count && played < BLOCK + 1) {
    const b = Math.floor(i / BLOCK); if (b !== blk) { const a = b * BLOCK; ms = await read(a, Math.min(count, a + BLOCK)); sts = resolveStates(ms, staves); blk = b; }
    const m = ms[i % BLOCK], st = sts[i % BLOCK], dur = measureLen(m, st.ts) * 60 / (st.tmp * speed * TPQ);
    if (t + dur > sec) return i; t += dur; i++; played++;
  }
  return Math.min(i, count - 1);
}

// flat note list for round-trip comparison: [midi, startTick, durTicks, ch] (grace notes have duration 0 and the start of the note they precede)
export function noteList(measures, staves) {
  const sts = resolveStates(measures, staves), out = []; let T = 0;
  const open = [];
  for (let mi = 0; mi < measures.length; mi++) {
    const m = measures[mi], len = measureLen(m, sts[mi].ts);
    staves.forEach((stf, s) => (m.v[s] || []).forEach(voice => {
      let t = T;
      for (const e of voice) {
        if (e.k === 'n' || e.k === 'c') for (const p of (e.k === 'n' ? [e.p] : e.p)) {
          const perc = stf.clef === 'p', mp = perc ? stf.perc?.map?.[p] : null;
          const n = mp && mp.midi != null ? mp.midi : midiOf(parsePitch(p)) + (perc ? 0 : stf.trans || 0), d = evTicks(e);
          const prev = open.findIndex(o => o.n === n && o.s === stf.ch && o.end === t);
          if (prev >= 0) { open[prev].d += d; open[prev].end += d; if (!e.tie) { out.push([n, open[prev].t, open[prev].d, stf.ch]); open.splice(prev, 1); } }
          else if (e.tie) open.push({ n, s: stf.ch, t, d, end: t + d });
          else out.push([n, t, d, stf.ch]);
        }
        t += evTicks(e);
      }
    }));
    T += len;
  }
  for (const o of open) out.push([o.n, o.t, o.d, o.s]);
  return out.sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[3] - b[3] || a[2] - b[2]);
}
