// MIDI import with and without the player's sheet engine (globalThis.hmpMidiSheetScore). node import-hook.test.mjs
// The hook itself lives in index_dev.html (it returns SM.sheetToScore(...) of the sheet worker's exportScore, or null). Here: the score that comes back
// from the sheet path carries the staccato / portato marks and exports to MIDI with shortened notes; without the hook the plain importer still works.
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { midiToScore, sheetToScore } from '../score-midi-import.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
// a tiny SMF: 8 quarter notes at 480 ppq, each sounding 200 ticks
const vl = v => { const o = [v & 127]; while ((v >>= 7)) o.unshift((v & 127) | 128); return o; };
const ev = []; ev.push({ t: 0, b: [0xFF, 0x58, 4, 4, 2, 24, 8] }); ev.push({ t: 0, b: [0xFF, 0x51, 3, 7, 0xA1, 0x20] });
for (let i = 0; i < 8; i++) { ev.push({ t: i * 480, b: [0x90, 72 + (i & 3), 80], o: 1 }); ev.push({ t: i * 480 + 200, b: [0x80, 72 + (i & 3), 0], o: 0 }); }
ev.sort((a, b) => a.t - b.t || (a.o ?? 0) - (b.o ?? 0)); const tr = []; let last = 0; for (const e of ev) { tr.push(...vl(e.t - last), ...e.b); last = e.t; } tr.push(0, 0xFF, 0x2F, 0);
const smf = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xE0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, tr.length >> 8, tr.length & 255, ...tr]);
// hook-less fallback: the plain importer works and yields notes (no articulation recognition there, by design: one implementation, in the sheet engine)
const plain = midiToScore(smf, 'stac.mid');
ok(plain.measures.length >= 1 && plain.measures[0].v[0][0].some(e => e.k === 'n'), 'fallback importer produces notes');
// hook path: what the sheet engine hands to sheetToScore (shape of scoreExportMeasure)
const chord = (at, art) => ({ at, w: 16, ks: [72], to: [false], lane: 0, up: true, art, bs: undefined });
const sx = { defs: [{ clef: 'treble', ch: 0 }], measures: [0, 1].map(m => ({ num: 4, den: 4, key: 0, minor: false, tempo: 120, scale: 1, staves: [{ chords: [0, 1, 2, 3].map(i => chord(i * 16, m === 0 ? 'staccato' : i < 2 ? 'portato' : undefined)), rests: [], dyn: [] }] })) };
const sc = sheetToScore(sx, smf, 'stac.mid');
const ar = i => sc.measures[i].v[0][0].filter(e => e.k === 'n').map(e => (e.ar || []).join('+'));
ok(ar(0).every(a => a === 'stac'), 'staccato recognised by the sheet engine becomes ar:stac');
ok(ar(1).slice(0, 2).every(a => a === 'ten+stac') && ar(1).slice(2).every(a => a === ''), 'portato becomes ten+stac, plain notes stay unmarked');
ok(!sc.measures[0].v[0][0].some(e => e.k === 'r'), 'no rests between staccato notes');
// export: staccato notes sound at half of the written value, others in full
const out = D.parseMidi ? null : null; void out;
const mid = D.scoreToMidi(sc.staves, sc.measures, { repeats: false }), p = D.parseMidi(mid), on = new Map(), lens = [];
for (const e of p.tracks.flat()) { if (e.ty === 9 && e.b > 0) on.set(e.a, e.tick); else if ((e.ty === 8 || e.ty === 9) && on.has(e.a)) { lens.push(Math.round((e.tick - on.get(e.a)) * 480 / p.div)); on.delete(e.a); } }
ok(lens.slice(0, 4).every(l => Math.abs(l - 240) <= 24), 'exported staccato notes sound about half a quarter (' + lens.slice(0, 4) + ')');
ok(lens.slice(6, 8).every(l => Math.abs(l - 480) <= 24), 'unmarked notes keep their full value (' + lens.slice(6, 8) + ')');
void M;
console.log(`import-hook tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
