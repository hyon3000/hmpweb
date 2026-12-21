// Quarter-tone playback and export through pitch bend (mixin for MidiExporter in score-midi.mjs). MIT, no dependencies.
//
// Pitch bend is per MIDI channel, so two notes that sound together with different bend values cannot share a channel. Every note of a
// "microtone-mode" stem (any head of the stem is a quarter tone, see score-accidentals.mjs isMtEvent) is therefore played on a channel
// taken from a pool: all channels except the drum channel 10 (index 9) and the channels the staves use for their ordinary notes.
// Ordinary notes always sit on a staff channel whose bend is never moved, so a plain C and a half-sharp C that sound together are on two
// channels with different bend values. Before each such note the exporter writes (all at the note's start): bank/program/volume/pan copied
// from its staff, the bend range RPN 0 = +-2 semitones, then the bend; after the note off it writes the bend back to the centre (8192)
// in the same event, so a later note on that channel is never bent. When no pool channel is free for the whole note the note is rounded
// to the nearest semitone and played normally; `mtRounded` counts them (the UI shows one friendly line).
import { rpnRange } from './score-controls.mjs?v=220';
import { qaOf, isMtEvent, midiBend, bendOf, semisOf } from './score-accidentals.mjs?v=220';
export const MT_RANGE = 2;                          // semitones of bend range (RPN 0), written before every microtone note
const PRIO = { off: 0, ctl: 1, on: 2 };
const chain = msgs => { const o = []; msgs.forEach((m, i) => { if (i) o.push(0); o.push(...m); }); return o; };   // messages joined by delta time 0
export function installMicro(MidiExporter) {
  const P = MidiExporter.prototype;
  // Does this note play in microtone mode, and with which exact note number / cents? null = ordinary note.
  P.mtHead = function (e, k, pstr, nn) {
    if (!isMtEvent(e)) return null;
    const q = qaOf(e, k), b = midiBend(pstr, q);
    const nnq = nn + (semisOf(q) - b.alterFallback);          // staff transposition / ottava already inside nn
    return { q, nn: Math.max(0, Math.min(127, nnq)), cents: b.cents, round: Math.max(0, Math.min(127, nnq + (b.cents > 0 ? 1 : 0))) };
  };
  // pool channel free for [a, b) (absolute ticks) or -1
  P.mtAlloc = function (a, b) {
    this.mtIv ||= new Map(); this.mtNext ||= 0;
    const used = new Set(this.S.map(S => S.ps.ch & 15)); for (const st of this.staves) used.add((st.ch | 0) & 15);
    const pool = []; for (let c = 0; c < 16; c++) if (c !== 9 && !used.has(c)) pool.push(c);
    for (let n = 0; n < pool.length; n++) {
      const c = pool[(this.mtNext + n) % pool.length], list = this.mtIv.get(c) || [];
      const keep = list.filter(x => x.e + 1 > this.T - 1);        // forget notes that ended before this measure
      this.mtIv.set(c, keep);
      if (keep.some(x => a < x.e + 1 && x.s < b + 1)) continue;
      const iv = { s: a, e: b }; keep.push(iv); this.mtNext = (this.mtNext + n + 1) % pool.length; return { c, iv };
    }
    return null;
  };
  // End of the window / song: a user pitch bend left away from the centre, a changed bend range and the pooled channels' pedal go back to neutral
  P.endReset = function () {
    if (this.dry || !this.trk) return;
    this.S.forEach((S, s) => { const tk = this.trk[s], ch = S.ps.ch & 15, t = this.T + (S.off | 0); if (!tk) return;
      if (S.bendNZ) { tk.add(t, PRIO.ctl, [0xE0 | ch, 0, 0x40]); S.bendNZ = false; }
      if ((S.bendRng || 2) !== 2) { for (const b of rpnRange(ch, 2)) tk.add(t, PRIO.ctl, b); S.bendRng = 2; } });
    for (const [c, s] of this.mtUsed || []) { const tk = this.trk[s]; if (tk) { const t = this.T + (this.S[s].off | 0); tk.add(t, PRIO.ctl, chain([[0xB0 | c, 64, 0], [0xE0 | c, 0, 0x40]])); } }
    this.mtUsed = null;
  };
  // Play one head. Returns true when handled (also for tie continuations, muted dry runs), false when the caller must play the rounded note.
  P.mtPlay = function (x) {
    const { s, S, e, k, ar, st, pstr, hd, T, pos, dur, tail, on, d, on2, len2, vel, tie, emit } = x, so = S.off | 0;
    if (this.dry) return true;
    const key = 'q' + s + ':' + pstr + ':' + hd.q, open = S.tied.get(key);
    if (open && open.end === T + pos) {
      open.end = T + pos + dur - tail; open.touched = true; open.off.t = open.end + so;
      if (!tie) { S.tied.delete(key); open.off.hold = false; open.iv.e = open.end; } else open.off.hold = true;
      return true;
    }
    const t0 = tie ? on : on2, t1 = tie ? on + d : on2 + len2;
    const al = this.mtAlloc(T + so + t0, tie ? Infinity : T + so + t1);
    if (!al) { this.mtRounded = (this.mtRounded | 0) + 1; return false; }
    const c = al.c, p = S.ps, setup = [];
    if (p.bank) setup.push([0xB0 | c, 0, (p.bank >> 7) & 127], [0xB0 | c, 32, p.bank & 127]);
    setup.push([0xC0 | c, p.prog & 127], [0xB0 | c, 7, Math.max(0, Math.min(127, p.vol))], [0xB0 | c, 10, Math.max(0, Math.min(127, p.pan))],
      [0xB0 | c, 101, 0], [0xB0 | c, 100, 0], [0xB0 | c, 6, MT_RANGE], [0xB0 | c, 38, 0], [0xB0 | c, 101, 127], [0xB0 | c, 100, 127]);
    const sf = this.staves[s] || {};   // pedal, reverb and chorus of the staff follow its quarter-tone notes to the pooled channel
    setup.push([0xB0 | c, 64, S.pedal ? 127 : 0]); if (sf.rev != null) setup.push([0xB0 | c, 91, sf.rev & 127]); if (sf.cho != null) setup.push([0xB0 | c, 93, sf.cho & 127]);
    (this.mtUsed ||= new Map()).set(c, s);
    const bv = bendOf(hd.cents, MT_RANGE); setup.push([0xE0 | c, bv & 127, bv >> 7]);
    emit(t0, PRIO.ctl, chain(setup));
    // ornaments (trill, mordent, turn, tremolo) play on the same channel, so every ornament note carries the same bend; fall/doit/scoop/plop are staff-channel gestures and are skipped
    const oar = tie ? [] : (ar || []).filter(g => !(g === 'fall' || g === 'doit' || g === 'scoop' || g === 'plop')), vs = oar.length ? this.orn(oar, pstr, hd.nn, on2, len2, T, s, st, e, false) : null;
    if (vs && vs.length) {
      let last = vs[0]; for (const v of vs) { if (v.t + v.len > last.t + last.len) last = v; emit(v.t, PRIO.on, [0x90 | c, v.n, vel]); }
      for (const v of vs) { const o = [0x80 | c, v.n, 0]; emit(v.t + v.len, PRIO.off, v === last ? chain([o, [0xE0 | c, 0, 0x40]]) : o); }
      return true;
    }
    emit(t0, PRIO.on, [0x90 | c, hd.nn, vel]);
    const off = emit(t1, PRIO.off, chain([[0x80 | c, hd.nn, 0], [0xE0 | c, 0, 0x40]]));   // note off, then bend back to the centre
    if (tie) { off.hold = true; S.tied.set(key, { end: T + pos + dur - tail, off, touched: true, iv: al.iv }); }
    void e; void k;
    return true;
  };
}
