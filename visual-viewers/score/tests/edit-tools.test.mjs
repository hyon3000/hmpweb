// Edit tools (no DOM): node tests/edit-tools.test.mjs
import * as M from '../score-model.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import * as T from '../score-edit-tools.mjs';
import * as P from '../score-measure-props.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
const dump = ed => canon({ h: ed.hdr, s: ed.staves, m: Array.from({ length: ed.count }, (_, i) => ed.M(i)) });
const mk = (names, d = 4) => { const ed = new ScoreEditor(M.emptyScore()); ed.input.bars = "auto"; ed.input.d = d; for (const n of names) ed.enterName(n); return ed; };
const sel = (ed, ...idx) => ed.select(idx.map(i => ed.keyOf(0, 0, 0, i)));
const selAll = ed => { const k = []; ed.M(0).v[0][0].forEach((e, i) => k.push(ed.keyOf(0, 0, 0, i))); ed.select(k); };
const V = (ed, m = 0, s = 0, v = 0) => ed.M(m).v[s][v];
const bars = ed => { for (let m = 0; m < ed.count; m++) for (const sv of ed.M(m).v) for (const v of sv) { const t = M.voiceTicks(v); if (t > M.capacity(ed.M(m).act || ed.state(m).ts) && !ed.M(m).pick) return false; } return true; };
// one-step undo helper: run op, check changed, one undo restores, redo re-applies
const step = (ed, name, fn) => { const b = dump(ed); const r = fn(); const a = dump(ed); ok(a !== b, name + ' changed the score'); ed.undo(); ok(dump(ed) === b, name + ' undone in ONE step'); ed.redo(); ok(dump(ed) === a, name + ' redo'); ed.undo(); ed.redo(); return r; };

// interval above/below
{ const ed = mk(['c4', 'e4']); selAll(ed); step(ed, 'third above', () => T.addInterval(ed, 3, 1)); ok(V(ed)[0].k === 'c' && V(ed)[0].p.join() === 'C4,E4' && V(ed)[1].p.join() === 'E4,G4', 'third above: ' + JSON.stringify(V(ed)));
  selAll(ed); T.addInterval(ed, 9, -1); ok(V(ed)[0].p[0] === 'B2', 'ninth below C4 = B2: ' + V(ed)[0].p); }
{ const ed = mk(['d4']); await ed.setAttr('ks', 1, 0); sel(ed, 0); T.addInterval(ed, 3, 1); ok(V(ed)[0].p.join() === 'D4,F#4', 'key-aware third (F#): ' + V(ed)[0].p); }
// transpose by interval
{ const ed = mk(['g4']); sel(ed, 0); step(ed, 'major third', () => T.transposeInterval(ed, 'M', 3, 1)); ok(V(ed)[0].p === 'B4', 'G+M3=B'); sel(ed, 0); T.transposeInterval(ed, 'm', 3, 1); ok(V(ed)[0].p === 'D5', 'B+m3=D'); ed.select([ed.keyOf(0, 0, 0, 0)]); T.transposeInterval(ed, 'A', 4, 1); ok(V(ed)[0].p === 'G#5', 'D+A4=G#: ' + V(ed)[0].p); }
// retrograde + ties/slurs
{ const ed = mk(['c4', 'd4', 'e4', 'f4']); V(ed)[0].tie = 1; V(ed)[1].sl = 1; V(ed)[3].sl = -1; selAll(ed); step(ed, 'retrograde', () => T.retrograde(ed));
  const v = V(ed); ok(v.map(e => e.p).join() === 'F4,E4,D4,C4', 'retrograde order'); ok(v[3].tie === undefined && v[0].tie === undefined, 'tie to outside removed'); ok(v[0].sl === 1 && v[2].sl === -1, 'slur ends swapped'); ok(bars(ed), 'bar totals'); }
{ const ed = mk(['c4', 'c4']); V(ed)[0].tie = 1; V(ed).push({ k: 'n', p: 'D4', d: 4 }, { k: 'r', d: 4 }); V(ed)[2].tie = undefined; selAll(ed); T.retrograde(ed); ok(V(ed)[2].tie === 1 && M.voiceTicks(V(ed)) === 61440, 'tie moved with the pair: ' + canon(V(ed))); }
// retro across bar line
{ const ed = mk(['c4', 'd4', 'e4', 'f4', 'g4', 'a4', 'b4', 'c5']); ok(ed.count >= 2, 'two bars'); ed.select([ed.keyOf(0, 0, 0, 2), ed.keyOf(0, 0, 0, 3), ed.keyOf(1, 0, 0, 0), ed.keyOf(1, 0, 0, 1)]); T.retrograde(ed);
  ok(V(ed, 0).map(e => e.p).join() === 'C4,D4,B4,A4'.replace('B4,A4', 'A4,G4') || V(ed, 0).map(e => e.p).join() === 'C4,D4,A4,G4', 'across bar: ' + V(ed, 0).map(e => e.p) + ' | ' + V(ed, 1).map(e => e.p)); ok(bars(ed), 'bars ok'); }
// invert + retro invert
{ const ed = mk(['c4', 'e4', 'g4']); selAll(ed); step(ed, 'invert', () => T.invert(ed)); ok(V(ed).map(e => e.p).join() === 'C4,A3,F3', 'invert: ' + V(ed).map(e => e.p)); selAll(ed); T.retroInvert(ed); ok(V(ed).map(e => e.p).join() === 'G4,E4,C4', 'retro-invert: ' + V(ed).map(e => e.p)); }
// reset positions
{ const ed = mk(['c4', 'd4']); V(ed)[0].off = [1, 2]; V(ed)[1].off = [0, 1]; ed.M(0).mst = 2; selAll(ed); step(ed, 'reset positions', () => T.resetPositions(ed)); ok(!V(ed)[0].off && !V(ed)[1].off && ed.M(0).mst === undefined, 'offsets cleared'); }
// swap voices
{ const ed = mk(['c4', 'd4']); ed.select([ed.keyOf(0, 0, 0, 0)]); ed.moveToVoice(1); ed.select([ed.keyOf(0, 0, 0, 0)]); const a0 = canon(V(ed, 0, 0, 0)), a1 = canon(V(ed, 0, 0, 1)); step(ed, 'swap voices', () => T.swapVoices(ed, 0, 1)); ok(canon(V(ed, 0, 0, 0)) === a1 && canon(V(ed, 0, 0, 1)) === a0, 'voices swapped'); }
// force duration
{ const ed = mk(['c4', 'd4', 'e4', 'f4']); sel(ed, 0); step(ed, 'force eighth', () => T.forceDuration(ed, 8)); ok(V(ed)[0].d === 8 && V(ed)[1].k === 'r' && V(ed)[1].d === 8 && M.voiceTicks(V(ed)) === 61440, 'shorter fills rests: ' + canon(V(ed)));
  ed.select([ed.keyOf(0, 0, 0, 0)]); T.forceDuration(ed, 2); ok(V(ed)[0].d === 2 && M.voiceTicks(V(ed)) === 61440 && bars(ed), 'longer overwrites: ' + canon(V(ed))); }
// repeat selection
{ const ed = mk(['c4', 'd4']); selAll(ed); step(ed, 'repeat x2', () => T.repeatSelection(ed, 2)); const ps = [0, 1].flatMap(m => V(ed, m).filter(e => e.k === 'n').map(e => e.p)).join(); ok(ps === 'C4,D4,C4,D4,C4,D4', 'repeat copies: ' + ps); ok(bars(ed), 'bars ok'); }
{ const ed = mk(['c4', 'd4', 'e4', 'f4']); selAll(ed); T.repeatSelection(ed, 2); ok(ed.count === 4 && V(ed, 1).map(e => e.p).join() === 'C4,D4,E4,F4', 'repeat adds measures at the end: ' + ed.count); }
// explode / implode
{ const ed = mk(['c4']); ed.enterPitch('E4', true); ed.enterPitch('G4', true); ed.enterName('d4'); ed.enterPitch('F4', true); ed.addStaff('g'); ed.addStaff('g'); ed.undoS.length = 0; ed.select([ed.keyOf(0, 0, 0, 0), ed.keyOf(0, 0, 0, 1)]);
  const before = dump(ed); const r = T.explode(ed); ok(r.ok && r.staves === 3, 'explode ok ' + JSON.stringify(r)); ok(V(ed, 0, 0)[0].p === 'G4' && V(ed, 0, 1)[0].p === 'E4' && V(ed, 0, 2)[0].p === 'C4', 'explode notes down'); ok(V(ed, 0, 2)[1].k === 'r' || V(ed, 0, 2)[1].p === 'D4', 'short chord gets rest or note'); ok(ed.undoS.length === 1, 'explode = one undo step');
  ed.undo(); ok(dump(ed) === before, 'explode undone');
  ed.redo(); ed.select([ed.keyOf(0, 0, 0, 0), ed.keyOf(0, 1, 0, 0), ed.keyOf(0, 2, 0, 0)]); const q = T.implode(ed); ok(q.ok && V(ed, 0, 0)[0].p.join() === 'C4,E4,G4', 'implode back to chord: ' + canon(V(ed, 0, 0)[0])); ed.undo(); }
{ const ed = mk(['c4']); ed.enterPitch('E4', true); ed.select([ed.keyOf(0, 0, 0, 0)]); const r = T.explode(ed); ok(r.ok && ed.staves.length === 2, 'explode adds a staff when none below'); ed.undo(); ok(ed.staves.length === 1, 'staff add undone'); }
// implode voices
{ const ed = mk(['c4', 'd4']); ed.select([ed.keyOf(0, 0, 0, 1)]); ed.moveToVoice(1); ed.select([ed.keyOf(0, 0, 0, 0)]); const r = T.implode(ed); ok(r.ok, 'implode voices'); ok(ed.M(0).v[0].length === 1, 'empty voice removed'); }
// slash fill
{ const ed = mk(['c4']); ed.select([ed.keyOf(0, 0, 0, 0)]); step(ed, 'slash fill', () => T.fillSlash(ed)); ok(V(ed).length === 4 && V(ed).every(e => e.hd === 'slash' && e.p === 'B4' && e.d === 4), 'four slashes on the middle line: ' + canon(V(ed)[0])); const e2 = mk(['c4', 'd4']); selAll(e2); T.rhythmSlashes(e2); ok(V(e2).every(e => e.hd === 'slash'), 'rhythm slashes'); }
// filters
{ const ed = mk(['c4', 'd4', 'c4', 'e4']); V(ed)[1].d = 4; V(ed)[3].ar = ['stac']; V(ed)[2].ly = ['la']; sel(ed, 0); ok(T.selectSimilar(ed, 'pitch') === 2, 'same pitch'); sel(ed, 0); ok(T.selectSimilar(ed, 'length') === 4, 'same length'); sel(ed, 0); ok(T.selectSimilar(ed, 'voice') === 4, 'same voice');
  ed.sel.clear(); ok(T.filterSelection(ed, { kinds: ['articulations'] }) === 1, 'filter: articulations'); ed.sel.clear(); ok(T.filterSelection(ed, { kinds: ['lyrics'] }) === 1, 'filter: lyrics'); ed.sel.clear(); ok(T.filterSelection(ed, { voices: [1], kinds: ['notes'] }) === 0, 'filter: voice 2 empty'); }
// measure properties
{ const ed = new ScoreEditor(M.emptyScore()); ed.input.bars = "auto"; ed.input.d = 4; ed.enterName('r'); ed.fillRests(0); const r = P.setMeasureProps(ed, 0, 0, { act: [3, 4] }); ok(r.ok && M.voiceTicks(V(ed)) === 46080 && M.measureLen(ed.M(0), [4, 4]) === 46080, 'bar shortened to 3/4');
  ok(P.setMeasureProps(ed, 0, 0, { act: [6, 4] }).ok && M.voiceTicks(V(ed)) === 92160, 'bar lengthened gets rests'); const e2 = mk(['c4', 'd4', 'e4', 'f4']); ok(!P.setMeasureProps(e2, 0, 0, { act: [2, 4] }).ok && V(e2).length === 4, 'notes in the way refuse');
  ok(P.setMeasureProps(ed, 0, 0, { nocnt: 1, mno: 3, mst: 1.5, sb: 1, mmb: 1, rep: 3 }).ok && ed.M(0).nocnt === 1 && ed.M(0).mno === 3 && ed.M(0).mst === 1.5 && ed.M(0).mmb === 1 && ed.M(0).rep === 3, 'flags set'); ed.undo(); ok(ed.M(0).nocnt === undefined, 'props undone in one step'); }
// insert / delete measures & time
{ const ed = mk(['c4']); const b = dump(ed); step(ed, 'insert 2 measures', () => P.insertMeasures(ed, 2, 0)); ok(ed.count === 6, 'measures inserted'); P.insertMeasures(ed, 1, -1); ok(ed.M(0).ts && !ed.M(1).ts, 'start insert moves key/time to the new first bar'); ed.undo(); ed.undo();
  ok(dump(ed) === b, 'all undone'); P.insertTime(ed, 2, 4, 0); ok(ed.M(1).act[0] === 2 && M.voiceTicks(V(ed, 1)) === 30720, 'insert 2 beats'); ed.undo();
  const d0 = ed.count; const r = await P.deleteMeasures(ed, 1, 2); ok(r.ok && ed.count === d0 - 2, 'delete measures'); ed.undo(); ok(ed.count === d0, 'delete measures = one undo'); }
{ const ed = new ScoreEditor(M.emptyScore()); ed.fillRests(0); const r = P.deleteTime(ed, 1, 4, 0); ok(r.ok && M.voiceTicks(V(ed)) === 46080 && ed.M(0).act.join() === '3,4', 'delete time = shorter bar: ' + canon(V(ed))); }
// bar numbering (keyframe nadj) stays right after structure edits: 300 bars, nocnt on bar 3, insert / delete / remove / paste
{
  const sc = M.normalizeScore({ hdr: { hmpscore: 1 }, staves: [{ clef: 'g' }], measures: Array.from({ length: 300 }, (_, i) => ({ m: i, v: [[[{ k: 'r', d: 1 }]]] })) });
  const ed = new ScoreEditor(sc); P.setMeasureProps(ed, 2, 2, { nocnt: 1 });
  const fresh = () => { const cp = M.normalizeScore({ hdr: JSON.parse(JSON.stringify(ed.hdr)), staves: JSON.parse(JSON.stringify(ed.staves)), measures: Array.from({ length: ed.count }, (_, i) => { const c = JSON.parse(JSON.stringify(ed.M(i))); delete c.kf; delete c.nadj; return c; }) }); return cp.measures; };
  const same = () => { const f = fresh(); let run = 0; for (let i = 0; i < ed.count; i++) { const mm = ed.M(i); if ((mm.nadj || mm.kf || i % 64 === 0) && (mm.nadj || 0) !== run) return 'running shift bar ' + i + ': ' + (mm.nadj || 0) + ' vs ' + run; run += (mm.mno || 0) - (mm.nocnt ? 1 : 0); }
    for (let i = 0; i < ed.count; i += 64) if ((ed.M(i).nadj || 0) !== (f[i].nadj || 0)) return 'bar ' + i + ': ' + (ed.M(i).nadj || 0) + ' vs ' + (f[i].nadj || 0); return ''; };
  ok(same() === '' && ed.M(64).nadj === -1, 'nadj right after setting nocnt: ' + same());
  P.insertMeasures(ed, 3, 0); ok(same() === '' && ed.M(64).nadj === -1, 'insertMeasures keeps nadj: ' + same());
  ed.undo(); ok(same() === '', 'undo of insert restores nadj: ' + same());
  P.insertMeasures(ed, 70, 10); ok(same() === '', 'insert of 70 bars after the nocnt bar: ' + same());
  await P.deleteMeasures(ed, 0, 3); ok(same() === '', 'deleteMeasures (removes the nocnt bar) keeps nadj: ' + same());
  await ed.removeMeasure(0); ok(same() === '', 'removeMeasure keeps nadj: ' + same());
  const e2 = new ScoreEditor(sc2()); P.setMeasureProps(e2, 70, 70, { mno: 5 }); function sc2() { return M.normalizeScore({ hdr: { hmpscore: 1 }, staves: [{ clef: 'g' }], measures: Array.from({ length: 300 }, (_, i) => ({ m: i, v: [[[{ k: 'r', d: 1 }]]] })) }); }
  ok(e2.M(128).nadj === 5, 'mno in block 2 reaches later keyframes'); P.insertMeasures(e2, 2, 0); ok(e2.M(128).nadj === 5 && e2.M(192).nadj === 5, 'insert before the mno bar keeps the shift on later keyframes');
}
// writeStream: an event longer than a bar is cut at every bar line it crosses (three bars here), pieces tied, total length kept
{ const ed = new ScoreEditor(M.emptyScore()); ed.edit([], () => { ed.splice(1, 0, [M.newMeasure(1, ed.staves.length), M.newMeasure(2, ed.staves.length)]); });
  const L = T.layoutOf(ed, 0, 2); T.writeStream(ed, L, 0, 0, [{ e: { k: 'n', p: 'C4', d: 2 }, t: 30720, l: 3 * 61440 - 30720 - 15360 }, { e: { k: 'r', d: 4 }, t: 3 * 61440 - 15360, l: 15360 }]);
  const lens = [0, 1, 2].map(m => M.voiceTicks(ed.M(m).v[0][0])), notes = [0, 1, 2].flatMap(m => ed.M(m).v[0][0].filter(e => e.k === 'n'));
  ok(ed.count >= 3 && lens.every(l => l <= 61440) && notes.length >= 3 && notes.slice(0, -1).every(e => e.tie), 'writeStream cuts an event at two bar lines: ' + JSON.stringify(lens)); }
// old goldens untouched: a score without act renders the same length
ok(M.measureLen({ v: [[[{ k: 'r', d: 1 }]]] }, [4, 4]) === 61440, 'measureLen unchanged without act');
console.log(fail ? 'edit-tools: ' + fail + ' FAILED, ' + pass + ' passed' : 'edit-tools: ' + pass + ' passed'); process.exit(fail ? 1 : 0);
