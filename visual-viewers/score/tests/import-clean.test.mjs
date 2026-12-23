// A played-in piano MIDI must import as a clean score: no stray rest-only voices, one braced "Piano" grand staff instead of a plugin name
// twice, sensible values for off-grid notes, and (sheet path) hands that live on two channels stay two staves. All fixtures are generated here.
// node import-clean.test.mjs
import { midiToScore, sheetToScore, tidyStaves, dropRestOnlyVoices } from '../score-midi-import.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const vl = v => { const o = [v & 127]; while ((v >>= 7)) o.unshift((v & 127) | 128); return o; };
const txt = (ty, s) => [0xFF, ty, s.length, ...Buffer.from(s)];
// one SMF track per entry {name, ch, prog, notes:[[tick, len, key]]}, 480 ticks per quarter
const smf = parts => {
  const trk = parts.map(({ name, ch = 0, prog = 0, notes }) => {
    const ev = []; for (const [t, l, k] of notes) { ev.push([t, 1, [0x90 | ch, k, 80]]); ev.push([t + l, 0, [0x80 | ch, k, 0]]); }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const b = [0, ...txt(3, name || 'T'), 0, 0xC0 | ch, prog]; let last = 0;
    for (const [t, , d] of ev) { b.push(...vl(t - last), ...d); last = t; }
    b.push(0, 0xFF, 0x2F, 0); return b;
  });
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, trk.length, 1, 0xE0, ...trk.flatMap(t => [0x4d, 0x54, 0x72, 0x6b, t.length >>> 24, (t.length >> 16) & 255, (t.length >> 8) & 255, t.length & 255, ...t])]);
};
const B = 1920;   // one 4/4 bar in ticks
const restOnly = v => v.every(e => e.k === 'r');
const bars = sc => sc.measures;
const noteCount = (sc, si) => sc.measures.reduce((a, m) => a + m.v[si].flat().filter(e => e.k === 'n' || e.k === 'c').length, 0);
const dur = e => (4 / e.d) * (e.dt ? 1.5 : 1);
const barSum = (m, si, vi) => m.v[si][vi].filter(e => !e.gr).reduce((a, e) => a + (e.full ? 4 : dur(e)), 0);

// 1. a second voice that exists only in one bar must not leave a rest-only voice in the other bars
{
  const notes = []; for (let b = 0; b < 6; b++) for (let i = 0; i < 4; i++) notes.push([b * B + i * 480, 480, 72 + i]);
  notes.push([2 * B + 100, 1700, 60]);   // a long held note under bar 3: forces a second voice there only
  const sc = midiToScore(smf([{ name: 'x', notes }]), 'a.mid');
  const extra = bars(sc).map((m, i) => [i, m.v[0].length]);
  ok(bars(sc).every((m, i) => i === 2 || m.v[0].length === 1), 'no second voice outside the bar that needs it (' + extra.map(x => x.join(':')) + ')');
  ok(bars(sc)[2].v[0].length >= 2 && !restOnly(bars(sc)[2].v[0][1]), 'the bar that needs two voices keeps its real second voice');
  ok(bars(sc).every(m => m.v[0].every((v, vi) => vi === 0 || !restOnly(v) || !v.length)), 'no rest-only voice anywhere');
}
// 1b. the helper itself (also used by the staff-building code)
{
  const ms = [{ v: [[[{ k: 'n', p: 'C4', d: 4 }], [{ k: 'r', d: 1, full: 1 }]]] }, { v: [[[{ k: 'r', d: 1, full: 1 }], [{ k: 'r', d: 1, full: 1 }], [{ k: 'n', p: 'C4', d: 4 }]]] }];
  dropRestOnlyVoices(ms);
  ok(ms[0].v[0].length === 1, 'trailing rest-only voice removed'); ok(ms[1].v[0].length === 3 && ms[1].v[0][1].length === 0 && ms[1].v[0][0].length === 1, 'a rest-only voice before a real one becomes an empty placeholder');
}
// 2. staff names and brace
{
  const hi = [], lo = []; for (let b = 0; b < 2; b++) for (let i = 0; i < 4; i++) { hi.push([b * B + i * 480, 480, 76]); lo.push([b * B + i * 480, 480, 40]); }
  let sc = midiToScore(smf([{ name: 'ARIA Player', ch: 0, notes: hi }, { name: 'ARIA Player', ch: 1, notes: lo }]), 'p.mid');
  ok(sc.staves.length === 2 && sc.staves[0].clef === 'g' && sc.staves[1].clef === 'f', 'treble then bass staff');
  ok(sc.staves[0].brace === 1, 'treble and bass of one piano are braced into a grand staff');
  ok(sc.staves[0].name === 'Piano' && sc.staves[1].name === '', 'a plugin name on both staves becomes "Piano" once (' + JSON.stringify(sc.staves.map(s => s.name)) + ')');
  sc = midiToScore(smf([{ name: 'Right Hand', ch: 0, notes: hi }, { name: 'Left Hand', ch: 1, notes: lo }]), 'p.mid');
  ok(sc.staves[0].name === 'Right Hand' && sc.staves[1].name === 'Left Hand', 'names a person typed stay');
  sc = midiToScore(smf([{ name: 'Strings', ch: 0, prog: 40, notes: hi }, { name: 'Strings', ch: 1, prog: 42, notes: lo }]), 'p.mid');
  ok(sc.staves[0].name === 'Violin' && sc.staves[1].name === 'Cello' && !sc.staves[0].brace, 'different instruments with the same track name get their own instrument names, no brace (' + JSON.stringify(sc.staves.map(s => s.name)) + ')');
  sc = midiToScore(smf([{ name: 'Track 1', ch: 0, prog: 40, notes: hi }, { name: 'Track 2', ch: 1, prog: 40, notes: lo }]), 'p.mid');
  ok(!sc.staves[0].brace || sc.staves[0].clef === 'g', 'two violins');
  const tv = [{ name: 'a', prog: 0, kind: 'perc', clef: 'p' }];
  tidyStaves(tv); ok(tv[0].name === 'a', 'percussion staves keep their name');
}
// 3. a syncopated eighth inside a beat is one eighth, not a dotted sixteenth tied to a thirty-second
{
  const notes = [[0, 120, 72], [120, 240, 74], [360, 120, 76], [480, 480, 77], [960, 960, 79]];   // 16th, 8th, 16th, quarter, half
  const sc = midiToScore(smf([{ name: 'x', notes }]), 's.mid'), v = sc.measures[0].v[0][0].filter(e => e.k !== 'r');
  ok(v.map(e => e.d + (e.dt ? '.' : '') + (e.tie ? '~' : '')).join() === '16,8,16,4,2', 'sixteenth, eighth, sixteenth, quarter, half (' + v.map(e => e.d + (e.dt ? '.' : '') + (e.tie ? '~' : '')) + ')');
}
// 4. sheet path: hands on two channels
const ch = (at, k, extra = {}) => ({ at, len: 8, w: 8, ks: [k], ti: [0], to: [0], lane: 0, up: 1, ap: 0, ...extra });
const eighths = (ks, jitter = 0) => ks.map((k, i) => ch(i * 8 + (i && jitter ? jitter : 0), k));
const sheetM = staves => ({ num: 4, den: 4, key: 0, minor: false, tempo: 120, scale: 1, units: 64, staves });
const st = (chords, rests = []) => ({ chords, rests: rests.length ? rests : chords.length ? [] : [{ at: 0, len: 64, w: 64, tr: 0, full: 1 }], dyn: [] });
const defs4 = [{ ch: 0, clef: 'bass' }, { ch: 0, clef: 'treble' }, { ch: 1, clef: 'bass' }, { ch: 1, clef: 'treble' }];
const notesBar = (ks) => ks.map((k, i) => ch(i * 8, k));
const sx = nb => ({ defs: defs4, measures: Array.from({ length: nb }, (_, b) => sheetM([
  st(b === 0 ? [ch(0, 50, { w: 4, len: 4 })] : []),                                   // ch0 bass: one stray note
  st(notesBar([76, 74, 72, 71, 76, 74, 72, 71]).slice(b === 0 ? 1 : 0)),               // ch0 treble: the right hand
  st(notesBar([40, 47, 52, 47, 40, 47, 52, 47])),                                      // ch1 bass: the left hand
  st(b === 0 ? [] : [ch(0, 62, { w: 4, len: 4 })]),                                     // ch1 treble: one stray note
])) });
{
  const two = smf([{ name: 'ARIA Player', ch: 0, notes: [[0, 480, 76]] }, { name: 'ARIA Player', ch: 1, notes: [[0, 480, 40]] }]);
  const sc = sheetToScore(sx(3), two, 'h.mid');
  ok(sc.staves.length === 2 && sc.staves[0].clef === 'g' && sc.staves[1].clef === 'f', 'hands on two channels: two staves, not four (' + sc.staves.map(s => s.clef + s.ch) + ')');
  ok(sc.staves[0].ch === 0 && sc.staves[1].ch === 1 && sc.staves[0].brace === 1, 'channels kept, braced');
  ok(sc.staves[0].name === 'Piano' && sc.staves[1].name === '', 'named Piano once');
  ok(noteCount(sc, 0) >= 7 + 8 * 2 + 1 - 1 && noteCount(sc, 1) >= 8 * 3 + 1, 'stray notes of the other clef moved onto the channel staff, none lost (' + noteCount(sc, 0) + ',' + noteCount(sc, 1) + ')');
  ok(sc.measures.every(m => m.v.every((_, si) => barSum(m, si, 0) === 4)), 'every voice fills its bar exactly');
}
// a lone piano channel keeps a grand staff even when the left hand is silent
{
  const one = smf([{ name: 'p', ch: 0, notes: [[0, 480, 76]] }]);
  const sc = sheetToScore({ defs: [{ ch: 0, clef: 'bass' }, { ch: 0, clef: 'treble' }], measures: [sheetM([st([]), st(notesBar([76, 74, 72, 71, 76, 74, 72, 71]))])] }, one, 'o.mid');
  ok(sc.staves.length === 2 && sc.staves[0].brace === 1 && sc.staves[0].clef === 'g', 'single piano channel keeps treble + bass with a brace');
}
// 5. sheet timing a little off the grid: no sliver rests, no thirty-second-note fragments
{
  const two = smf([{ name: 'p', ch: 0, notes: [[0, 480, 76]] }]);
  const mk = () => sheetM([st([]), st([ch(0, 76), ch(9, 74), ch(17, 72), ch(25, 71), ch(32, 76), ch(41, 74), ch(48, 72), ch(57, 71)])]);
  const sc = sheetToScore({ defs: [{ ch: 0, clef: 'bass' }, { ch: 0, clef: 'treble' }], measures: [mk(), mk()] }, two, 'j.mid');
  const v = sc.measures[0].v[0][0];
  ok(v.length === 8 && v.every(e => e.k === 'n' && e.d === 8), 'jittered eighths become eight clean eighth notes (' + v.map(e => e.k + e.d) + ')');
}
// 6. a mostly "approximate" sheet (a played-in file) falls back to the plain reader's per-beat fitting
{
  const notes = []; for (let b = 0; b < 4; b++) for (let i = 0; i < 8; i++) notes.push([b * B + i * 240, 230, 72 + (i % 4)]);
  const bytes = smf([{ name: 'p', ch: 0, notes }]);
  const bad = Array.from({ length: 4 }, () => sheetM([st([]), st([...Array(8)].map((_, i) => ch(i * 8, 72, { ap: 1, w: 3, len: 3 })))]));
  const sc = sheetToScore({ defs: [{ ch: 0, clef: 'bass' }, { ch: 0, clef: 'treble' }], measures: bad }, bytes, 'f.mid');
  ok(/played in freely/.test(sc.note), 'mostly approximate sheet -> plain reader (' + sc.note + ')');
  const v = sc.measures[0].v[0][0];
  ok(v.length === 8 && v.every(e => e.d === 8), 'the plain reader finds the eighths');
}
console.log(`import-clean tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
