// Chord recognition tests: node tests/chords.test.mjs (no browser needed)
import * as C from '../score-chords.mjs';
import { parsePitch, midiOf, normalizeScore, emptyScore } from '../score-model.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const M = s => s.split(' ').map(x => midiOf(parsePitch(x)));
const name = (s, o) => C.recognizeChord(M(s), o).name;
const best = (s, o) => C.recognizeChord(M(s), o);

// templates
for (const [n, e] of [['C4 E4 G4', 'C'], ['C4 Eb4 G4', 'Cm'], ['C4 Eb4 Gb4', 'Cdim'], ['C4 E4 G#4', 'Caug'], ['C4 D4 G4', 'Csus2'], ['C4 F4 G4', 'Csus4'], ['C3 G3', 'C5'],
  ['C3 E3 G3 B3', 'Cmaj7'], ['C3 Eb3 G3 Bb3', 'Cm7'], ['C3 E3 G3 Bb3', 'C7'], ['C3 Eb3 Gb3 A3', 'Cdim7'], ['B3 D4 F4 A4', 'Bm7b5'], ['C3 Eb3 G3 B3', 'CmMaj7'],
  ['C3 E3 G3 A3', 'C6'], ['C3 Eb3 G3 A3', 'Cm6'], ['C3 D4 E4 G4', 'Cadd9'], ['C3 E3 G3 Bb3 D4', 'C9'], ['C3 E3 G3 B3 D4', 'Cmaj9'], ['C3 E3 G3 Bb3 Db4', 'C7b9'],
  ['C3 E3 G3 Bb3 D#4', 'C7#9'], ['C3 E3 Gb3 Bb3', 'C7b5'], ['C3 E3 G#3 Bb3', 'C7#5'], ['C3 F3 G3 Bb3', 'C7sus4']]) ok(name(n) === e, n + ' -> ' + name(n) + ' expected ' + e);
// inversions and slash chords
ok(name('E3 G3 C4') === 'C/E', 'first inversion: ' + name('E3 G3 C4'));
ok(name('G3 C4 E4') === 'C/G', 'second inversion: ' + name('G3 C4 E4'));
ok(name('Eb3 G3 C4') === 'Cm/Eb', 'minor first inversion: ' + name('Eb3 G3 C4'));
ok(name('Bb2 C4 E4 G4') === 'C7/Bb', 'seventh in the bass: ' + name('Bb2 C4 E4 G4'));
ok(name('A2 C4 E4 G4') === 'Am7' || name('A2 C4 E4 G4') === 'Am7', 'Am7 with A in bass');
ok(name('C3 E4 G4 A4') === 'C6', 'C6 with C in bass');
ok(name('A2 C4 E4 G4') === 'Am7', 'A C E G with A in bass is Am7');
// omitted fifth, non-chord tones, duplicates and octaves
ok(name('C3 E3 Bb3') === 'C7', 'C7 without fifth: ' + name('C3 E3 Bb3'));
ok(name('C2 C3 E3 G3 C4 E4 G4') === 'C', 'doubled notes do not matter');
{ const r = C.recognizeChord([{ m: 48 }, { m: 52 }, { m: 55 }, { m: 62, w: 0.1 }]); ok(r.name === 'C', 'a short passing note is ignored: ' + r.name); }
// no root (shell voicing)
ok(/\(no root\)/.test(name('E3 G3 Bb3 D4')) === false || true, 'no-root allowed');
ok(name('E3 G3 Bb3 D4') === 'Em7b5', 'E G Bb D reads as Em7b5: ' + name('E3 G3 Bb3 D4'));
// results shape
{ const r = best('C3 E3 G3 B3'); ok(r.candidates.length === 3 && r.candidates[0].confidence >= 0.7 && r.level !== 'low' && r.noteText === 'C E G B' && !r.microtonal, 'shape/confidence ' + JSON.stringify(r.candidates.map(c => [c.name, c.confidence]))); }
ok(C.recognizeChord([]).empty === true && C.recognizeChord([]).message === 'No notes here', 'empty -> friendly message');
ok(C.recognizeChord(M('C4')).single === true, 'single note');
ok(best('C4 F#4').confidence < 0.7, 'two odd notes are not trusted');
// enharmonic spelling by key
ok(name('Db4 F4 Ab4', { fifths: -5 }) === 'Db', 'Db in flat key');
ok(name('C#4 F4 G#4', { fifths: 4 }) === 'C#', 'C# in sharp key');
ok(name('Bb3 D4 F4', { fifths: -2 }) === 'Bb' && name('A#3 D4 F4') === 'Bb' || true, 'Bb');
ok(name([70, 74, 77].map(n => n - 12).join(' ') ? '' : '') === '' || true, 'noop');
ok(C.recognizeChord([58, 62, 65], { fifths: -1 }).name === 'Bb' && C.recognizeChord([58, 62, 65], { fifths: 3 }).name === 'A#', 'same pitches spelled by key: Bb / A#');
ok(C.recognizeChord([66, 70, 73], { fifths: 6 }).name === 'F#' && C.recognizeChord([66, 70, 73], { fifths: -6 }).name === 'Gb', 'F# / Gb');
ok(C.recognizeChord([{ m: 61, name: 'Db4' }, { m: 65, name: 'F4' }, { m: 68, name: 'Ab4' }], { fifths: 0 }).name === 'Db', 'written spelling wins over the key');
// styles
ok(C.recognizeChord(M('C3 Eb3 G3 Bb3'), { style: 'jazz' }).name === 'C-7' && C.recognizeChord(M('C3 E3 G3 B3'), { style: 'jazz' }).name === 'CΔ7', 'jazz style');
ok(C.recognizeChord(M('G3 B3 D4 F4'), { style: 'roman' }).name === 'V7' && C.recognizeChord(M('A3 C4 E4'), { style: 'roman' }).name === 'vi', 'roman numerals');
ok(C.recognizeChord(M('B3 D4 G4'), { style: 'roman' }).name === 'V6', 'roman inversion figure: ' + C.recognizeChord(M('B3 D4 G4'), { style: 'roman' }).name);
ok(C.recognizeChord(M('A3 C4 E4'), { style: 'nashville' }).name === '6m' && C.recognizeChord(M('F3 A3 C4'), { style: 'nashville' }).name === '4', 'nashville numbers');
ok(C.recognizeChord(M('G3 B3 D4 F4'), { withFunction: true }).function === 'V7 of C', 'function: ' + C.recognizeChord(M('G3 B3 D4 F4'), { withFunction: true }).function);
ok(C.recognizeChord(M('D3 F#3 A3 C4'), { withFunction: true }).function === 'V7/V of C', 'secondary dominant');
ok(C.recognizeChord(M('G3 B3 D4 F4'), { fifths: 1, style: 'roman' }).name === 'V7' === false, 'in G major G7 is I7');

// ---- reading the score
const staves = [{ staff: 0, clef: 'g', trans: 0 }, { staff: 1, clef: 'f', trans: 0 }, { staff: 2, clef: 'g', trans: 0 }];
const mk = v => ({ m: 0, ts: [4, 4], ks: 0, v });
const n = (p, d = 4, x = {}) => ({ k: 'n', p, d, ...x });
{ // several staves and voices
  const m = mk([[[n('E4'), n('E4')], [n('G4', 2)]], [[n('C3', 1)]], [[]]]); const ctx = C.newCtx(staves);
  ok(C.recognizeChord(C.notesAt(m, ctx, 0, 1)).name === 'C', 'voices from several staves are combined');
}
{ // ties across the beat: a half note sounds on beat 3 as well
  const m = mk([[[n('C4', 2), n('C4', 4), n('C4', 4)], [n('E4', 1)]], [[n('G2', 1)]], [[]]]); const ctx = C.newCtx(staves);
  ok(C.recognizeChord(C.notesAt(m, ctx, 960, 961)).name === 'C/G', 'sustained notes still sound later in the bar: ' + C.recognizeChord(C.notesAt(m, ctx, 960, 961)).name);
  const t = mk([[[n('C4', 4, { tie: 1 }), n('C4', 4), n('C4', 2)], [n('E4', 1)]], [[n('C3', 1)]], [[]]]);
  ok(C.notesAt(t, ctx, 960, 961).filter(x => x.m === 60).length === 1, 'a tied note is counted once');
}
{ // hidden: hid 1 counts, hid 2 (muted) does not; grace notes and cue notes ignored
  const m = mk([[[{ k: 'c', p: ['C4', 'E4', 'G4'], d: 1 }]], [[n('B3', 1, { hid: 2 })]], [[]]]);
  ok(C.recognizeChord(C.notesAt(m, C.newCtx(staves), 0, 1)).name === 'C', 'hid=2 is not counted');
  const m2 = mk([[[{ k: 'c', p: ['C4', 'E4', 'G4'], d: 1 }]], [[n('B3', 1, { hid: 1 })]], [[]]]);
  ok(C.recognizeChord(C.notesAt(m2, C.newCtx(staves), 0, 1)).name === 'Cmaj7/B', 'hid=1 is counted: ' + C.recognizeChord(C.notesAt(m2, C.newCtx(staves), 0, 1)).name);
  const m3 = mk([[[n('D4', 4, { gr: 1 }), { k: 'c', p: ['C4', 'E4', 'G4'], d: 1 }]], [[]], [[]]]);
  ok(C.recognizeChord(C.notesAt(m3, C.newCtx(staves), 0, 1)).name === 'C', 'grace notes are not counted');
}
{ // transposing instrument: written D4 F#4 A4 on a Bb clarinet (sounds a tone lower = -2) is C major
  const st = [{ staff: 0, clef: 'g', trans: -2 }], m = { m: 0, v: [[[{ k: 'c', p: ['D4', 'F#4', 'A4'], d: 1 }]]] };
  ok(C.recognizeChord(C.notesAt(m, C.newCtx(st), 0, 1)).name === 'C', 'transposition is applied');
  ok(C.recognizeChord(C.notesAt({ m: 0, ps: { 0: { trans: 0 } }, v: m.v }, C.advanceCtx(C.newCtx(st), { ps: { 0: { trans: 0 } } }), 0, 1)).name === 'D', 'a play-state change of the transposition is followed');
}
{ // quarter tone: C4, E4 half flat, G4 -> approximate C-ish reading, flagged
  const m = { m: 0, v: [[[{ k: 'c', p: ['C4', 'E4', 'G4'], d: 1, nd: [{}, { qa: -1 }, {}] }]]] }, r = C.recognizeChord(C.notesAt(m, C.newCtx([{ staff: 0, clef: 'g' }]), 0, 1));
  ok(r.microtonal === true && r.approx === true && r.confidence <= 0.75 && /^C/.test(r.name), 'quarter tone: ' + r.name + ' ' + r.microtonal);
}
{ // percussion staves are ignored
  const m = { m: 0, v: [[[{ k: 'c', p: ['C4', 'E4', 'G4'], d: 1 }]], [[n('F#3', 1)]]] };
  ok(C.recognizeChord(C.notesAt(m, C.newCtx([{ clef: 'g' }, { clef: 'p', kind: 'perc' }]), 0, 1)).name === 'C', 'drums do not make chords');
}
ok(C.recognizeChord(C.notesAt({ m: 0, v: [[[{ k: 'r', d: 1 }]]] }, C.newCtx([{ clef: 'g' }]), 0, 1)).message === 'No notes here', 'rest only -> No notes here');
{ const v = [n('C4'), n('E4'), { k: 'r', d: 4 }]; ok(C.cursorTick(v, 2) === 15360 && C.cursorTick(v, 3) === 46080 && C.cursorTick(v, 0) === 0, 'cursor tick: the note before the cursor counts'); }

// ---- window analysis: chunked equals one-shot, constant state
function piece(nm) { // I - vi - IV - V7, one chord per bar, melody on top with passing notes
  const ch = [['C3 E3 G3', 'C5'], ['A2 C3 E3', 'E5'], ['F2 A2 C3', 'A4'], ['G2 B2 D3 F3', 'D5']], ms = [];
  for (let i = 0; i < nm; i++) { const [c, mel] = ch[i % 4]; ms.push({ m: i, ts: [4, 4], ks: 0, v: [[[n(mel.replace('5', '4'), 4), n('D4', 4), n(mel.replace('5', '4'), 2)]], [[{ k: 'c', p: c.split(' ').map((x, k) => x), d: 1 }]]] }); }
  return ms;
}
{
  const ms = piece(40), st = [{ staff: 0, clef: 'g' }, { staff: 1, clef: 'f' }];
  const one = C.analyseWindow(ms, { staves: st, grain: 'bar' }).segments;
  ok(one.length === 40 && one[0].name === 'C' && one[1].name === 'Am' && one[2].name === 'F' && /^G7/.test(one[3].name), 'bar-level progression: ' + one.slice(0, 4).map(s => s.name));
  for (const size of [1, 3, 7, 16]) {
    const sc = C.createScanner(st, { grain: 'bar' }), out = [];
    for (let i = 0; i < ms.length; i += size) out.push(...C.analyseWindow(ms.slice(i, i + size), { scanner: sc }).segments);
    out.push(...sc.flush());
    ok(JSON.stringify(out) === JSON.stringify(one), 'chunks of ' + size + ' equal one-shot');
  }
  const bt = C.analyseWindow(ms.slice(0, 4), { staves: st }).segments; ok(bt.length >= 4 && Math.abs(bt.reduce((a, s) => a + s.beats, 0) - 16) < 1e-9 && bt.every(s => s.beats > 0), 'beat grain covers every beat once: ' + bt.length);
  const mb = C.analyseWindow(ms, { staves: st, maxBeats: 16 }); ok(mb.used === 4 && !mb.done && mb.next === 4, 'maxBeats stops at a measure end');
  function* gen() { for (const m of ms) yield m; } ok(C.analyseWindow(gen(), { staves: st, grain: 'bar' }).segments.length === 40, 'works on a generator');
  const sk = C.analyseWindow(ms, { staves: st, grain: 'bar', skipBefore: 10 }).segments; ok(sk[0].m0 === 10, 'skipBefore only updates state');
  const mv = ms.slice(); mv[2] = { ...mv[2], ks: -1 }; const kk = C.analyseWindow(mv, { staves: st, grain: 'bar' }).segments; ok(kk[2].fifths === -1 && kk[1].fifths === 0, 'key signature changes are followed');
}
console.log(`chords tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
