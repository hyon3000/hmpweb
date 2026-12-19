// SPDX-License-Identifier: GPL-3.0-or-later
// Shared builder for tablature sources (Guitar Pro): one track becomes a standard staff plus a tab staff (percussion: standard staff only).
// Input is a neutral "beat" list per track and measure; output is the neutral items of musicxml.js. Written fresh for HMP.
import { WHOLE, spellMidi } from './common.js';

const TYPE_OF = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th', 128: '128th' };
const DYN_OF = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
export const dynOfIndex = i => DYN_OF[Math.max(0, Math.min(7, i - 1))];
const nameOf = midi => { const p = spellMidi(midi, false); return p.step + (p.alt > 0 ? '#' : '') + p.oct; };

// track: {name, short, tuning:[midi lowest..highest], capo, perc, prog, vol, pan, trans}
export class TabSink {
  constructor(tracks) {
    this.tracks = tracks; this.held = null; this.n = 0; this.last = tracks.map(() => ({})); this.dyn = tracks.map(() => 'f');
  }
  staffItems() {
    const out = [];
    this.tracks.forEach((tr, k) => {
      const base = tr.name || ('Track ' + (k + 1));
      const bass = !tr.perc && tr.tuning && tr.tuning.length && tr.tuning[0] < 41 && tr.tuning.length <= 5;
      const clef = tr.perc ? { sign: 'percussion', line: 3, oct: 0 } : bass ? { sign: 'F', line: 4, oct: -1 } : { sign: 'G', line: 2, oct: -1 };
      const x = {}; if (tr.short) x.abbr = tr.short; if (tr.vol !== undefined) x.vol = tr.vol; if (tr.pan !== undefined) x.pan = tr.pan;
      if (!tr.perc) x.connect = 1;
      out.push({ t: 'staff', id: 2 * k, name: base, clef, patch: tr.prog || 0, transpose: 0, instrument: base, group: 'T' + k, x });
      if (!tr.perc) out.push({ t: 'staff', id: 2 * k + 1, name: base + ' (tab)', clef: { sign: 'TAB', line: 5, oct: 0 }, patch: tr.prog || 0, transpose: 0, instrument: base, group: 'T' + k,
        x: { mute: 1, tab: { strings: tr.tuning.map(nameOf), capo: tr.capo || 0 }, lines: tr.tuning.length } });
    });
    return out;
  }
  // hdr: {time:[n,d]|null, key:int|null, open:bool, close:plays|0, ending:'1'|null, dbl:bool, marker:'A'|null, tempo:bpm|null}
  // beats[k]: list of {voice, d, dots, tuplet:[a,b]|null, rest, grace, notes:[{midi,str,fret,tie,dead,ghost,bend,harm,tied}], text, vel, art:[]}
  measure(hdr, beats) {
    const items = [];
    this.tracks.forEach((tr, k) => {
      const flats = (hdr.keyNow ?? 0) < 0;
      const mk = (id) => { const m = { t: 'm', staff: id, n: this.n, time: null, key: null, tempo: null, clef: null, bar: null, barL: null, ending: null, events: [], x: {} };
        if (hdr.time) m.time = hdr.time.slice(); if (hdr.key !== null && hdr.key !== undefined) m.key = hdr.key;
        if (hdr.tempo) m.tempo = { bpm: hdr.tempo, base: 'quarter', dots: 0 };
        if (hdr.open) m.barL = 'repeat-start'; if (hdr.close) { m.bar = 'repeat-end'; if (hdr.close > 2) m.rep = hdr.close; } else if (hdr.dbl) m.bar = 'double';
        if (hdr.ending) m.ending = hdr.ending;
        return m; };
      const ms = mk(2 * k), mt = tr.perc ? null : mk(2 * k + 1);
      const cur = {};
      for (const b of beats[k] || []) {
        const v = b.voice || 1; const at = cur[v] || 0;
        let dur = 0;
        if (!b.grace) { dur = WHOLE / b.d; let add = dur; for (let i = 0; i < (b.dots || 0); i++) { add /= 2; dur += add; } if (b.tuplet) dur = dur * b.tuplet[1] / b.tuplet[0]; dur = Math.round(dur); }
        const type = TYPE_OF[b.d] || 'quarter';
        const mkEv = (tab) => {
          const ev = { at, dur, k: b.rest || !b.notes.length ? 'rest' : 'note', type, dots: b.dots || 0, tuplet: b.tuplet && !b.grace ? b.tuplet : null, voice: v };
          if (b.grace) { ev.grace = true; ev.gtype = 'acc'; }
          if (ev.k === 'note') {
            ev.pitches = b.notes.map(nt => { const p = spellMidi(nt.midi, flats); if (nt.tie) p.tie = 1; if (nt.dead) p.hd = 'x'; if (nt.ghost) p.ghost = 1; if (nt.bend) p.bend = 1; if (nt.harm) p.harm = 1;
              if (tab) { p.fret = nt.fret; p.str = nt.str; } return p; });
            if (b.art && b.art.length) ev.art = b.art;
          }
          return ev;
        };
        const e1 = mkEv(false); ms.events.push(e1);
        let e2 = null; if (mt) { e2 = mkEv(true); mt.events.push(e2); }
        if (e1.k === 'note') {
          if (b.vel) { const d = dynOfIndex(b.vel); if (d !== this.dyn[k]) { this.dyn[k] = d; ms.events.push({ at, k: 'dyn', v: d }); } }
          // ties: a destination note marks the previous note on the same string as tied to it
          b.notes.forEach((nt, i) => { const last = this.last[k][nt.str]; if (nt.tied && last) { last.s.tie = 1; if (last.t) last.t.tie = 1; } this.last[k][nt.str] = { s: e1.pitches[i], t: e2 && e2.pitches[i] }; });
        }
        if (b.text) ms.events.push({ at, k: 'text', v: b.text });
        if (!b.grace) cur[v] = at + dur;
      }
      if (hdr.marker) ms.events.push({ at: 0, k: 'o', o: { t: 'rehearsal', txt: hdr.marker } });
      items.push(ms); if (mt) items.push(mt);
    });
    this.n++;
    const out = this.held || []; this.held = items; return out;
  }
  flush() { const o = this.held || []; this.held = null; return o; }
}
