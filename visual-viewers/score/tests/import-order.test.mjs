// Staff order when a MIDI file is imported through the sheet path (sheetToScore): same General MIDI program on several channels -> one group,
// treble above bass; different instruments keep the file's order; drums last; export keeps each staff's channel. node import-order.test.mjs
import * as D from '../score-midi.mjs';
import { sheetToScore } from '../score-midi-import.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const vl = v => { const o = [v & 127]; while ((v >>= 7)) o.unshift((v & 127) | 128); return o; };
const nm = s => [0xFF, 0x03, s.length, ...Buffer.from(s)];
// one SMF track per channel: [{ch, prog, name, key}] -> a whole note each
const smfOf = parts => {
  const trk = parts.map(({ ch, prog, name, key }) => { const b = [0, ...nm(name || 'T' + ch)]; if (ch !== 9) b.push(0, 0xC0 | ch, prog); b.push(0, 0x90 | ch, key, 80, ...vl(1920), 0x80 | ch, key, 0, 0, 0xFF, 0x2F, 0); return b; });
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, trk.length, 1, 0xE0, ...trk.flatMap(t => [0x4d, 0x54, 0x72, 0x6b, 0, 0, t.length >> 8, t.length & 255, ...t])]);
};
const st = k => ({ chords: [{ at: 0, w: 64, ks: [k], to: [false], lane: 0, up: true }], rests: [], dyn: [] });
const sheet = defs => ({ defs, measures: [{ num: 4, den: 4, key: 0, minor: false, tempo: 120, scale: 1, staves: defs.map(d => st(d.clef === 'bass' ? 48 : d.clef === 'perc' ? 36 : 72)) }] });
const run = (parts, defs) => sheetToScore(sheet(defs), smfOf(parts), 'o.mid');
const sig = sc => sc.staves.map(s => (s.clef === 'p' ? 'd' : s.clef) + s.ch).join();

// piano LH on ch0 + RH on ch1 (same program) -> treble on top
let sc = run([{ ch: 0, prog: 0, name: 'Left Hand', key: 48 }, { ch: 1, prog: 0, name: 'Right Hand', key: 72 }], [{ clef: 'bass', ch: 0 }, { clef: 'treble', ch: 1 }]);
ok(sig(sc) === 'g1,f0', 'piano LH ch0 + RH ch1: treble first (' + sig(sc) + ')');
ok(sc.staves[0].brace === 1, 'grand-staff brace on the treble staff');
// notes follow their staff
const keyOf = (sc, i) => JSON.stringify(sc.measures[0].v[i][0].find(e => e.k === 'n'));
ok(keyOf(sc, 0) !== keyOf(sc, 1), 'staves keep their own notes');
// violin ch0 + cello ch1: original order even with bass first
sc = run([{ ch: 0, prog: 40, key: 48 }, { ch: 1, prog: 42, key: 72 }], [{ clef: 'bass', ch: 0 }, { clef: 'treble', ch: 1 }]);
ok(sig(sc) === 'f0,g1', 'different instruments keep the file order (' + sig(sc) + ')');
ok(!sc.staves[0].brace && !sc.staves[1].brace, 'no brace between different instruments');
// piano pair + drums: drums last (even when listed first)
sc = run([{ ch: 9, prog: 0, key: 36 }, { ch: 0, prog: 0, key: 48 }, { ch: 1, prog: 0, key: 72 }], [{ clef: 'perc', ch: 9 }, { clef: 'bass', ch: 0 }, { clef: 'treble', ch: 1 }]);
ok(sig(sc) === 'g1,f0,d9', 'piano pair then drums (' + sig(sc) + ')');
// group order = first appearance: violin, then a piano pair that arrives as bass, treble
sc = run([{ ch: 0, prog: 40, key: 72 }, { ch: 1, prog: 0, key: 48 }, { ch: 2, prog: 0, key: 72 }], [{ clef: 'treble', ch: 0 }, { clef: 'bass', ch: 1 }, { clef: 'treble', ch: 2 }]);
ok(sig(sc) === 'g0,g2,f1', 'violin first, then the piano group with treble above bass (' + sig(sc) + ')');
// three same-program staves: treble, treble, bass; hand names break the tie between the two trebles
sc = run([{ ch: 0, prog: 0, name: 'LH', key: 48 }, { ch: 1, prog: 0, name: 'Piano 2', key: 72 }, { ch: 2, prog: 0, name: 'RH', key: 72 }], [{ clef: 'bass', ch: 0 }, { clef: 'treble', ch: 1 }, { clef: 'treble', ch: 2 }]);
ok(sig(sc) === 'g2,g1,f0', 'three same-program staves: treble (RH hint) first (' + sig(sc) + ')');
sc = run([{ ch: 0, prog: 0, name: 'A', key: 72 }, { ch: 1, prog: 0, name: 'B', key: 72 }, { ch: 2, prog: 0, name: 'C', key: 48 }], [{ clef: 'treble', ch: 0 }, { clef: 'treble', ch: 1 }, { clef: 'bass', ch: 2 }]);
ok(sig(sc) === 'g0,g1,f2', 'no hints: stable order inside the clef (' + sig(sc) + ')');
// round trip: MIDI export writes each staff's original channel
sc = run([{ ch: 0, prog: 0, name: 'Left Hand', key: 48 }, { ch: 1, prog: 0, name: 'Right Hand', key: 72 }], [{ clef: 'bass', ch: 0 }, { clef: 'treble', ch: 1 }]);
const p = D.parseMidi(D.scoreToMidi(sc.staves, sc.measures, { repeats: false })), seen = new Map();
for (const e of p.tracks.flat()) if (e.ty === 9 && e.b > 0) seen.set(e.a, e.ch);
ok(seen.get(72) === 1 && seen.get(48) === 0, 'export: treble notes stay on ch1, bass notes on ch0 (' + [...seen] + ')');
console.log(`import-order tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
