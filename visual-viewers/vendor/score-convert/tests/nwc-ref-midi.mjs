// TEST-ONLY independent "oracle" for what NoteWorthy Composer's own MIDI export is documented / known to do, written straight from .nwctxt text
// without using any code of the converter or of the player. Real NWC-app MIDI files were NOT available when this was written, so every rule below is
// marked  [doc]  (public NWC documentation / nwctxt grammar) or  [assumed]  (common knowledge, unverified). See NWC-COVERAGE.md "MIDI oracle".
// refEvents(text, opts) -> sorted [tick(960/quarter), ch, type, a, b] ; type: 'on' 'off' 'prog' 'tempo' 'cc'
const NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], PC = [0, 2, 4, 5, 7, 9, 11];
const MID = { treble: 34, bass: 22, alto: 28, tenor: 26, percussion: 34 }; // diatonic index of the middle line (octave*7+step), B4 = 34 [doc]
const DYN = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
const BASEQ = { whole: 4, half: 2, quarter: 1, '4th': 1, eighth: 0.5, '8th': 0.5, '16th': 0.25 };
function segs(line) { const p = []; let cur = '', q = false; for (let i = 1; i < line.length; i++) { const c = line[i]; if (c === '\\') { cur += c + line[++i]; continue; } if (c === '"') q = !q; if (c === '|' && !q) { p.push(cur); cur = ''; continue; } cur += c; } if (cur) p.push(cur); const f = {}; for (const s of p.slice(1)) { const k = s.indexOf(':'); f[k < 0 ? s : s.slice(0, k)] = k < 0 ? '' : s.slice(k + 1).replace(/^"|"$/g, ''); } return [p[0], f]; }
function durOf(d) {
  const t = String(d).split(',').map(x => x.trim().toLowerCase()); const base = { whole: 1, half: 2, '4th': 4, '8th': 8, '16th': 16, '32nd': 32, '64th': 64 };
  let bi = t.findIndex(x => base[x]); if (bi < 0) bi = 0; let q = 4 / base[t[bi]]; const mods = t.filter((_, i) => i !== bi);
  if (mods.includes('dotted')) q *= 1.5; else if (mods.includes('dbldotted')) q *= 1.75;
  const tm = mods.find(x => /^(triplet|quad|quint|sext|sept)/.test(x)); if (tm) q *= { triplet: 2 / 3, quad: 3 / 4, quint: 4 / 5, sext: 4 / 6, sept: 4 / 7 }[tm.match(/^(triplet|quad|quint|sext|sept)/)[1]];
  return { q, grace: mods.includes('grace'), mods };
}
export function refEvents(text, o = {}) {
  const dyn0 = o.initialDyn ?? 'mf'; // [assumed] a staff starts at mf until the first Dynamic object
  const ev = []; let staff = -1, S = null; const lines = text.split(/\r?\n/);
  const add = (t, ch, type, a, b) => ev.push([Math.round(t * 960), ch, type, a, b ?? 0]);
  const flushStaff = () => { if (S && S.open) for (const [m, x] of S.open) add(x.end, S.ch, 'off', m); };
  const DV = [10, 23, 36, 49, 62, 75, 88, 101];
  for (const raw of lines) {
    const line = raw.trim(); if (line[0] !== '|') continue; const [name, f] = segs(line);
    if (name === 'AddStaff') { flushStaff(); staff++; S = { t: 0, clef: 'treble', shift: 0, key: [0, 0, 0, 0, 0, 0, 0], acc: new Map(), ch: staff, dv: DV.slice(), dyn: dyn0, open: new Map(), pend: null, trans: 0 }; continue; }
    if (!S) { continue; }
    if (name === 'StaffProperties') { if (f.Channel !== undefined) S.ch = +f.Channel - 1; if (f.Volume !== undefined) { S.vol = +f.Volume; } if (f.StereoPan !== undefined) S.pan = +f.StereoPan; if (f.Muted && /^y/i.test(f.Muted)) S.muted = true; }
    else if (name === 'StaffInstrument') { if (f.DynVel) S.dv = f.DynVel.split(',').map(Number); S.patch = +f.Patch || 0; S.trans = +f.Trans || 0; S.started = false; }
    else if (name === 'Instrument') { add(S.t, S.ch, 'prog', +f.Patch || 0); } // [doc] a mid-staff instrument change sends a program change at its position
    else if (name === 'Clef') { S.clef = (f.Type || 'Treble').toLowerCase(); const s = (f.OctaveShift || '').toLowerCase(); S.shift = s.includes('up') ? 1 : s.includes('down') ? -1 : 0; }
    else if (name === 'Key') { const a = [0, 0, 0, 0, 0, 0, 0]; for (const t of String(f.Signature || '').split(',')) { const m = /^([A-G])([#b])$/.exec(t.trim()); if (m) a[NAMES.indexOf(m[1])] = m[2] === '#' ? 1 : -1; } S.key = a; }
    else if (name === 'Bar') { S.barT = S.t; S.acc.clear(); if (o.bars) (o.bars[staff] ||= []).push(S.t); }
    else if (name === 'Tempo') { const b = String(f.Base || 'Quarter').toLowerCase(); const bq = (BASEQ[b.split(',')[0]] ?? 1) * (/dotted/.test(b) ? 1.5 : 1); add(S.t, 0, 'tempo', Math.round(+f.Tempo * bq)); } // [doc] tempo in quarter notes per minute scaled by the base note
    else if (name === 'Dynamic') { if (DYN.includes((f.Style || '').toLowerCase())) S.dyn = f.Style.toLowerCase(); }
    else if (name === 'SustainPedal') { add(S.t, S.ch, 'cc', 64, /released/i.test(f.Status || '') ? 0 : 127); } // [assumed] pedal -> CC64
    else if (name === 'TimeSig') { const g = String(f.Signature || '4/4'); S.ts = g === 'Common' ? 4 : g === 'AllaBreve' ? 4 : (() => { const m = /^(\d+)\/(\d+)$/.exec(g); return m ? m[1] * 4 / m[2] : 4; })(); }
    else if (name === 'Rest') {
      for (const [mm, x] of S.open) if (x.end <= S.t) { add(x.end, S.ch, 'off', mm); S.open.delete(mm); }
      let q = durOf(f.Dur).q;
      // [assumed] a whole rest that is the first thing of a bar shorter than 4 quarters is a full-bar rest and lasts the bar (opts.fullBarRest = false: literal 4 quarters)
      if (o.fullBarRest !== false && /^whole$/i.test(String(f.Dur).split(',')[0]) && S.ts && S.ts < 4 && S.t === (S.barT ?? 0)) { q = S.ts; if (o.fbr) o.fbr.n++; }
      S.t += q; S.pend = null;
    }
    else if (name === 'Note' || name === 'Chord' || name === 'RestChord') {
      const d = durOf(f.Dur); const toks = name === 'RestChord' ? [] : String(f.Pos || '').split(',');
      // [doc] a second note group (Pos2 with its own Dur2) starts together with the first and may be longer or shorter; the time only advances by Dur
      const grp = toks.map(tk => [tk, d]); if (f.Pos2 !== undefined) { const d2 = durOf(f.Dur2 || f.Dur); for (const tk of String(f.Pos2).split(',')) grp.push([tk, d2]); }
      if (!S.started) { S.started = true; add(0, S.ch, 'prog', S.patch || 0); }
      const vel = S.dv[DYN.indexOf(S.dyn)] ?? 64;
      const tiedNow = [], touched = new Set();
      for (const [mm, x] of S.open) if (x.end < S.t) { add(x.end, S.ch, 'off', mm); S.open.delete(mm); } // a tie nothing continues ends at its own end
      for (const [tk, d] of grp) {
        const m = /^([#bnxv]*)(-?\d+)(.*)$/.exec(tk.trim()); if (!m) continue;
        const dia = MID[S.clef] + S.shift * 7 + +m[2]; const step = ((dia % 7) + 7) % 7; const oct = Math.floor(dia / 7);
        let alt = S.key[step]; if (m[1]) { alt = { '#': 1, b: -1, n: 0, x: 2, v: -2 }[m[1].slice(-1)]; S.acc.set(dia, alt); } else if (S.acc.has(dia)) alt = S.acc.get(dia);
        const midi = 12 * (oct + 1) + PC[step] + alt + S.trans * 0; const tie = m[3].includes('^');
        if (d.grace) continue; // grace notes: not modelled (see report)
        const cont = S.open.get(midi);
        if (cont && cont.end === S.t) { touched.add(midi); cont.end = S.t + d.q; if (!tie) { add(cont.end, S.ch, 'off', midi); S.open.delete(midi); } continue; }
        add(S.t, S.ch, 'on', midi, vel);
        if (tie) S.open.set(midi, { end: S.t + d.q }); else add(S.t + d.q, S.ch, 'off', midi);
        tiedNow.push(midi);
      }
      for (const [mm, x] of S.open) if (x.end <= S.t && !touched.has(mm)) { add(x.end, S.ch, 'off', mm); S.open.delete(mm); }
      if (!durOf(f.Dur).grace) S.t += durOf(f.Dur).q;
    }
  }
  flushStaff();
  return ev.sort((a, b) => a[0] - b[0] || a[2].localeCompare(b[2]) || a[1] - b[1] || a[3] - b[3]);
}
// minimal SMF reader -> same event shape (ticks rescaled to 960 per quarter)
export function midiEvents(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let p = 14; const tpq = dv.getUint16(12); const nt = dv.getUint16(10); const ev = [];
  for (let t = 0; t < nt; t++) {
    p += 4; const len = dv.getUint32(p); p += 4; const end = p + len; let tick = 0, rs = 0;
    const vlq = () => { let v = 0, b; do { b = u8[p++]; v = (v << 7) | (b & 127); } while (b & 128); return v; };
    while (p < end) {
      tick += vlq(); let s = u8[p]; if (s < 128) s = rs; else { p++; if (s < 0xf0) rs = s; }
      const T = Math.round(tick * 960 / tpq);
      if (s === 0xff) { const ty = u8[p++], l = vlq(); if (ty === 0x51) ev.push([T, 0, 'tempo', Math.round(60000000 / ((u8[p] << 16) | (u8[p + 1] << 8) | u8[p + 2]))]); p += l; }
      else if (s === 0xf0 || s === 0xf7) { const n = vlq(); p += n; }
      else { const k = s & 0xf0, ch = s & 15; const a = u8[p++], b = (k === 0xc0 || k === 0xd0) ? 0 : u8[p++];
        if (k === 0x90 && b > 0) ev.push([T, ch, 'on', a, b]); else if (k === 0x80 || k === 0x90) ev.push([T, ch, 'off', a, 0]); else if (k === 0xc0) ev.push([T, ch, 'prog', a, 0]); else if (k === 0xb0) ev.push([T, ch, 'cc', a, b]); }
    }
    p = end;
  }
  return ev.sort((a, b) => a[0] - b[0] || a[2].localeCompare(b[2]) || a[1] - b[1] || a[3] - b[3]);
}
