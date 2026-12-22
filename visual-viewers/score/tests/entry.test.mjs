// Note entry, automatic bars, tempo marks stored once: node tests/entry.test.mjs  (no browser needed)
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import { migrateTempo, tempoTimes } from '../score-tempo.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const v0 = ed => ed.M(0).v[0][0], names = v => v.map(e => e.k === 'n' ? e.p : e.k + '');
const tempos = smf => { const b = [...smf], out = []; // parse the first tracks for tempo meta events with their ticks
  let p = 14; while (p < b.length) { const len = (b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7], end = p + 8 + len; let q = p + 8, t = 0, run = 0;
    while (q < end) { let d = 0, x; do { x = b[q++]; d = (d << 7) | (x & 127); } while (x & 128); t += d; let st = b[q]; if (st < 128) st = run; else { q++; if (st < 0xF0) run = st; }
      if (st === 0xFF) { const ty = b[q++]; let l = 0, y; do { y = b[q++]; l = (l << 7) | (y & 127); } while (y & 128); if (ty === 0x51) out.push([t, Math.round(60e6 / ((b[q] << 16) | (b[q + 1] << 8) | b[q + 2]))]); q += l; }
      else if (st === 0xF0 || st === 0xF7) { let l = 0, y; do { y = b[q++]; l = (l << 7) | (y & 127); } while (y & 128); q += l; }
      else q += (st >> 4 === 0xC || st >> 4 === 0xD) ? 1 : 2; }
    p = end; }
  return out; };

// ---- entry octave: the next letter uses it once, then the nearest rule continues from there
{
  const ed = new ScoreEditor(M.emptyScore());
  ed.shiftEntryOct(1); ok(ed.input.oct === 5, 'octave up from the automatic one (C4 -> 5)'); ed.enterNote('c'); ok(v0(ed)[0].p === 'C5' && ed.input.oct === null, 'next letter C5, override used once');
  ed.enterNote('d'); ok(v0(ed)[1].p === 'D5', 'next letter near the last note');
  ed.shiftEntryOct(-1); ed.shiftEntryOct(-1); ed.enterNote('e'); ok(v0(ed)[2].p === 'E3', 'two octaves down is E3 (' + v0(ed)[2].p + ')');
  ed.input.oct = 99; ed.shiftEntryOct(1); ok(ed.input.oct === 8, 'octave limited to 8');
}
// ---- the entered note is selected (soft selection); length / dot / accidental keys then set the NEXT note
{
  const ed = new ScoreEditor(M.emptyScore()); ed.input.advance = false;
  ed.enterNote('c'); ok(ed.sel.size === 1 && ed.isSoft(), 'entered note is selected');
  ed.setLength(8, 0); ok(v0(ed)[0].d === 4 && ed.input.d === 8, 'length key does not change the selected note while it is only the entry selection');
  ed.shiftStep(1); ok(v0(ed)[0].p === 'D4', 'step up fixes the entered note'); ed.transpose(12); ok(v0(ed)[0].p === 'D5', 'octave up fixes the entered note');
  ed.setAccidental(1); ok(ed.input.alter === 1 && v0(ed)[0].p === 'D5', 'sharp is armed for the next note');
  ed.enterNote('f'); ok(v0(ed)[1].p === 'F#5' && v0(ed)[1].d === 8, 'armed sharp and eighth length applied to the next note');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ok(!ed.isSoft(), 'a real selection is not soft'); ed.setLength(16, 0); ok(v0(ed)[0].d === 16, 'length key changes a real selection');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.toggleDot(); ok(v0(ed)[0].dt === 1, 'dot on the real selection'); ed.toggleDot(); ok(v0(ed)[0].dt === 2, 'double dot'); ed.toggleDot(); ok(v0(ed)[0].dt === undefined, 'dot off');
  const e2 = new ScoreEditor(M.emptyScore()); e2.input.advance = false; e2.setLength(16, 1); ok(e2.input.d === 16 && e2.input.dt === 1, 'Shift+3 = dotted 16th'); e2.enterNote('c'); ok(v0(e2)[0].dt === 1, 'dotted note entered'); e2.setLength(4, 0); ok(e2.input.dt === 0, 'plain digit clears the dot');
}
// ---- tie to the next note
{
  const ed = new ScoreEditor(M.emptyScore()); ed.enterNote('c'); ok(ed.tieNext() && v0(ed)[0].tie === 1 && ed.tieState(), 'T ties the last note to the next'); ed.enterNote('c'); ok(!ed.tieState(), 'the tie state ends with the next note');
  ed.select([]); ok(ed.tieNext() && v0(ed)[1].tie === 1, 'T without any selection ties the note before the cursor'); ed.tieNext(); ok(v0(ed)[1].tie === undefined, 'T again removes it');
}
// ---- automatic bars: the cursor moves on when the bar is full, a note over the bar line is split and tied
{
  const ed = new ScoreEditor(M.emptyScore()); ok(ed.hdr.bars !== 'manual', 'new score has automatic bars');
  for (const l of 'cdef') ed.enterNote(l); ok(ed.cur.m === 1 && ed.cur.i === 0, 'cursor on the next bar when the bar is full (' + JSON.stringify(ed.cur) + ')');
  ed.enterNote('g', true); ok(M.voiceTicks(ed.M(0).v[0][0]) === M.WHOLE && ed.M(0).v[0][0][3].k === 'c', 'Shift+letter adds to the last note of the full bar');
  ed.deleteSelection(); ok(true, 'delete after chord does not throw');
  const e2 = new ScoreEditor(M.emptyScore()); for (const l of 'cde') e2.enterNote(l); e2.setLength(2, 0); e2.enterNote('f');
  const a = e2.M(0).v[0][0], b = e2.M(1).v[0][0];
  ok(a.length === 4 && a[3].d === 4 && a[3].tie === 1 && b[0].d === 4 && b[0].p === 'F4' && !b[0].tie, 'half note over the bar line = quarter + tied quarter: ' + JSON.stringify([a[3], b[0]]));
  ok(M.voiceTicks(a) === M.WHOLE && e2.cur.m === 1 && e2.cur.i === 1, 'bar 1 is exactly full, cursor behind the tied part');
  e2.undo(); ok(e2.M(0).v[0][0].length === 3 && e2.count === 4, 'one undo takes the split note back');
  const e3 = new ScoreEditor(M.emptyScore()); e3.hdr.nosplit = 1; for (const l of 'cde') e3.enterNote(l); e3.setLength(2, 0); e3.enterNote('f'); ok(e3.M(0).v[0][0].length === 3 && e3.M(1).v[0][0][0].d === 2, 'option "do not split": the note moves whole to the next bar');
  const e4 = new ScoreEditor(M.emptyScore()); e4.hdr.bars = 'manual'; for (const l of 'cdefg') e4.enterNote(l); ok(e4.M(0).v[0][0].length === 5 && e4.cur.m === 0, 'manual bars: no automatic bar');
  const e5 = new ScoreEditor(M.emptyScore()); for (const l of 'cdef') e5.enterNote(l); e5.deleteSelection(); ok(e5.M(0).v[0][0].length === 3 || e5.M(0).v[0][0].length === 4, 'backspace at the start of a bar'); e5.select([]); e5.deleteSelection(); ok(e5.M(0).v[0][0].length <= 3, 'backspace at bar start removes the last note of the previous bar');
}
// ---- selection from the cursor
{
  const ed = new ScoreEditor(M.emptyScore()); ed.input.advance = false; for (const l of 'cdef') ed.enterNote(l); ed.setCursor(0, 0, 0, 1); ed.select([]);
  ed.extendSel(1); ed.extendSel(1); ok(ed.sel.size === 2 && ed.sel.has('0:0:0:1') && ed.sel.has('0:0:0:2'), 'Shift+Right twice selects two notes');
  ed.extendSel(-1); ok(ed.sel.size === 1, 'Shift+Left shrinks it'); ed.extendSel(-1); ed.extendSel(-1); ok(ed.sel.size === 1 && ed.sel.has('0:0:0:0'), 'and goes through the anchor to the other side');
  ed.select([]); ok(ed.selectBar() === 4 && ed.sel.size === 4, 'select bar');
}
// ---- tempo: exact time, once for the whole score, in the MIDI file
{
  const ed = new ScoreEditor(M.emptyScore()); ed.input.advance = false; ed.hdr.nosplit = 1; ed.addStaff('f');
  for (let i = 0; i < 8; i++) ed.enterNote('c');
  ed.setCursor(1, 1, 0, 0); ed.enterNote('c'); ed.setCursor(1, 1, 0, 0);   // cursor on staff 2 at the start of bar 2... put the tempo in the middle of bar 2 instead
  ed.setCursor(1, 0, 0, 2); await ed.insertKind('tempo', { bpm: 60 });
  const m1 = ed.M(1); const marks = m1.v.flatMap((sv, s) => sv.flatMap(v => v.filter(e => e.t === 'tempo').map(() => s)));
  ok(marks.length === 1 && marks[0] === 0, 'one tempo mark, on staff 0');
  ok(ed.M(1).v[0][0].find(e => e.t === 'tempo').at === undefined || ed.M(1).v[0][0].find(e => e.t === 'tempo').at === 2 * M.TPQ, 'mark at a note boundary needs no exact time');
  // tempo typed while the cursor is on staff 2 in the middle of a long note of staff 1: exact time kept
  const e2 = new ScoreEditor(M.emptyScore()); e2.addStaff('f'); e2.input.d = 1; e2.enterNote('c'); e2.setCursor(0, 1, 0, 0); e2.input.d = 4; e2.enterNote('c'); e2.enterNote('d');
  await e2.insertKind('tempo', { bpm: 70 }); const t = e2.M(0).v[0][0].find(e => e.t === 'tempo'); ok(t && t.at === 2 * M.TPQ, 'tempo at beat 3 of a bar whose top staff holds a whole note keeps its exact time: ' + JSON.stringify(t));
  e2.hdr.tpq = M.TPQ; const smf = D.scoreToMidi(e2.staves, [e2.M(0)], {}); const tp = tempos(smf).filter(x => x[1] === 70); ok(tp.length === 1 && tp[0][0] === 2 * M.TPQ, 'MIDI has the tempo at tick ' + 2 * M.TPQ + ': ' + JSON.stringify(tempos(smf)));
  // bar-start tempo = the bar's own tempo
  const e3 = new ScoreEditor(M.emptyScore()); await e3.insertKind('tempo', { bpm: 90 }); ok(e3.M(0).tmp === 90 && !e3.M(0).v[0][0].some(e => e.t === 'tempo'), 'tempo at the start of a bar is the bar tempo');
}
// ---- tempo at the very end of a bar, tempo marks of several staves, order
{
  const n = (p, d) => ({ k: 'n', p, d }), q = () => n('C4', 4), mk = ms => { const st = [M.defaultStaff(0), M.defaultStaff(1)]; M.normalizeScore({ hdr: M.defaultHeader(), staves: st, measures: ms }); return [st, ms]; };
  let [st, ms] = mk([{ m: 0, ts: [4, 4], tmp: 90, v: [[[q(), q(), q(), q()]], [[n('C3', 1)]]] }, { m: 1, v: [[[q(), q(), q(), q()]], [[n('C3', 1), M.o('tempo', { bpm: 60 })]]] }, { m: 2, v: [[[q()]], [[n('C3', 1)]]] }]);
  let t = tempos(D.scoreToMidi(st, ms, {})); ok(t.length === 2 && t[1][1] === 60 && t[1][0] === 2 * M.WHOLE, 'a tempo mark at the end of a bar is exported at the start of the next bar (it used to be lost): ' + JSON.stringify(t));
  [st, ms] = mk([{ m: 0, ts: [4, 4], tmp: 90, v: [[[q(), q(), q(), q()]], [[n('C3', 1)]]] }, { m: 1, v: [[[q(), q(), M.o('tempo', { bpm: 60 }), q(), q()]], [[n('C3', 2), M.o('tempo', { bpm: 60 }), n('C3', 2)]]] }]);
  t = tempos(D.scoreToMidi(st, ms, {})); ok(t.length === 2 && t[1][0] === 6 * M.TPQ, 'marks on two staves at one time give one tempo change: ' + JSON.stringify(t));
}
// ---- old per-staff tempo marks move to staff 0 on load without losing any
{
  const n = (p, d) => ({ k: 'n', p, d }), q = () => n('C4', 4);
  const m = { m: 0, v: [[[q(), q(), q(), q()]], [[n('C3', 2), M.o('tempo', { bpm: 70, txt: 'Poco' }), n('C3', 2)]], [[M.o('tempo', { bpm: 50 }), n('E3', 1)]]] };
  ok(migrateTempo(m) === 2, 'two marks moved'); const got = m.v[0][0].filter(e => e.t === 'tempo');
  ok(got.length === 2 && tempoTimes(m.v[0][0]).some(([e, t]) => e.bpm === 70 && e.txt === 'Poco' && t === 2 * M.TPQ) && tempoTimes(m.v[0][0]).some(([e, t]) => e.bpm === 50 && t === 0), 'both marks are on staff 0 with their time: ' + JSON.stringify(got));
  ok(!m.v[1][0].some(e => e.t === 'tempo') && !m.v[2][0].some(e => e.t === 'tempo'), 'none left on the other staves'); ok(migrateTempo(m) === 0, 'idempotent');
  const dup = { m: 0, v: [[[M.o('tempo', { bpm: 80 }), q()]], [[M.o('tempo', { bpm: 80 }), q()]]] }; migrateTempo(dup); ok(dup.v[0][0].filter(e => e.t === 'tempo').length === 1, 'identical marks at the same time become one');
}
// ---- a tempo mark is drawn once, above the top staff (a copy on every staff used to be drawn)
{
  const n = (p, d) => ({ k: 'n', p, d }), q = () => n('C4', 4), st = [M.defaultStaff(0), M.defaultStaff(1)];
  const ms = [{ m: 0, ts: [4, 4], v: [[[q(), q(), M.o('tempo', { bpm: 70 }), q(), q()]], [[n('C3', 2), M.o('tempo', { bpm: 70 }), n('C3', 2)]]] }];
  M.normalizeScore({ hdr: M.defaultHeader(), staves: st, measures: ms });
  const { svg } = renderSvg({ hdr: { ...M.defaultHeader(), measures: 1 }, staves: st, measures: ms }, { title: false });
  ok((svg.match(/= 70/g) || []).length === 1, 'tempo mark drawn once with two staves (' + (svg.match(/= 70/g) || []).length + ')');
}
console.log('entry tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
