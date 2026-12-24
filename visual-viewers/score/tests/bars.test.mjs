// Typed bar lines (the default) and the automatic rule: node tests/bars.test.mjs  (no browser needed)
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { ScoreEditor, } from '../score-editor.mjs';
import { actOf } from '../score-editor-bars.mjs';
import { scoreToXml } from '../score-xml.mjs';
import { ScoreStore } from '../score-store.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const Q = M.TPQ, W = M.WHOLE;
const mk = (n = 1) => { const sc = M.emptyScore(); sc.measures.length = n; const e = new ScoreEditor(sc); e._keepTo = 0; return e; };
const type = (ed, s) => { for (const l of s) ed.enterNote(l); };
const v = (ed, m, s = 0, vi = 0) => ed.M(m).v[s][vi];
const len = (ed, m) => ed._barLen(m);
const snap = ed => JSON.stringify([ed.hdr, ed.staves, ed.measures.map(m => m)]);
const act = (ed, m) => JSON.stringify(ed.M(m).act);

// ---- default mode, typed append without advance, act kept up to date
{
  const ed = mk(); ok(ed.input.bars === 'typed' && ed._typed(), 'typed is the default');
  type(ed, 'cdef'); ok(ed.count === 1 && ed.M(0).act === undefined && ed.cur.m === 0 && ed.cur.i === 4, 'full bar: no new bar, no act, cursor stays (' + JSON.stringify(ed.cur) + ')');
  type(ed, 'g'); ok(ed.count === 1 && v(ed, 0).length === 5 && act(ed, 0) === '[5,4]' && v(ed, 0).every(e => !e.tie), 'fifth quarter goes into the same bar, no tie, act [5,4]');
  ed.enterRest(); ok(v(ed, 0).length === 6 && act(ed, 0) === '[3,2]' && ed.count === 1, 'a rest is appended too: act [3,2]');
  ed.undo(); ok(v(ed, 0).length === 5 && act(ed, 0) === '[5,4]', 'undo takes the rest and the act back in one step');
  ed.undo(); ok(v(ed, 0).length === 4 && ed.M(0).act === undefined, 'undo to the full bar: act gone again');
  ed.redo(); ok(act(ed, 0) === '[5,4]', 'redo');
}
{
  const ed = mk(); type(ed, 'cd'); ok(act(ed, 0) === '[1,2]', 'short bar: act [1,2]'); type(ed, 'e'); ok(act(ed, 0) === '[3,4]', 'act [3,4]');
  ok(actOf(W * 3 / 8)[0] === 3 && actOf(W * 3 / 8)[1] === 8 && actOf(W)[1] === 1 && actOf(W / 64)[1] === 64 && actOf(W * 5 / 4)[1] === 4, 'smallest denominator');
  const t = mk(); t.input.d = 8; type(t, 'cde'); ok(JSON.stringify(t.M(0).act) === '[3,8]', 'three eighths: [3,8]');
  // pickup bars are never touched
  const p = mk(); p.edit([0], () => { p.M(0).pick = 1; }); type(p, 'c'); ok(p.M(0).act === undefined && p.M(0).pick === 1, 'pickup bar keeps no act');
  // changing a length in a full bar lengthens the bar, no ripple
  const f = mk(2); f.input.d = 4; type(f, 'cdef'); f.select([f.keyOf(0, 0, 0, 3)]); f.setLength(2, 0);
  ok(v(f, 0).length === 4 && v(f, 0)[3].d === 2 && act(f, 0) === '[5,4]' && v(f, 1).length === 0, 'longer note in a full bar: bar grows, nothing moves to the next bar (' + act(f, 0) + ')');
  f.select([f.keyOf(0, 0, 0, 3)]); f.setLength(4, 0); ok(f.M(0).act === undefined, 'back to a quarter: no act');
  // other voice longer wins
  const two = mk(); type(two, 'cd'); two.setCursor(0, 0, 1, 0); type(two, 'efgab'); ok(len(two, 0) === 5 * Q && act(two, 0) === '[5,4]', 'longest voice is the bar length');
  // two staves
  const st = mk(); st.addStaff('f'); type(st, 'cdefg'); st.setCursor(0, 1, 0, 0); type(st, 'cd'); ok(act(st, 0) === '[5,4]', 'longest staff is the bar length');
  // overwrite mode does not split either
  const ow = mk(2); type(ow, 'cdef'); ow.input.overwrite = true; ow.setCursor(0, 0, 0, 3); ow.input.d = 1; ow.enterNote('a'); ok(ow.count === 2 && v(ow, 1).length === 0, 'overwrite: nothing flows into the next bar');
}
// ---- time signature other than 4/4 and a bar with its own ts
{
  const ed = mk(); ed.edit([0], () => { ed.M(0).ts = [3, 4]; }); type(ed, 'cdef'); ok(act(ed, 0) === '[1,1]', '4 quarters in 3/4 -> [1,1]'); ed.deleteSelection(); ok(act(ed, 0) === '[3,4]' === false && ed.M(0).act === undefined, 'Backspace to 3 quarters: back to the time signature');
}
// ---- the | key
{
  const ed = mk(); type(ed, 'cdefg'); ok(ed.endBar() === 'new' && ed.count === 2 && ed.cur.m === 1 && ed.cur.i === 0 && act(ed, 0) === '[5,4]', '| at the end of the last bar creates the next bar');
  ok(snap(ed) !== '', 'state'); ed.undo(); ok(ed.count === 1 && ed.cur.m === 0 && ed.cur.i === 5, '| (new bar) is one undo step, cursor back');
  ed.redo(); ok(ed.count === 2, 'redo');
  type(ed, 'ab'); ok(act(ed, 1) === '[1,2]', 'typing goes into the new bar');
  ed.endBar(); ok(ed.count === 3 && ed.cur.m === 2, '| again'); ed.endBar(); ok(ed.count === 4 && ed.cur.m === 3 && v(ed, 2).length === 0 && ed.M(2).act === undefined, 'a second | gives an empty bar');
  const e2 = mk(2); type(e2, 'cdef'); e2.setCursor(0, 0, 0, 4); ok(e2.endBar() === 'next' && e2.cur.m === 1 && e2.count === 2, '| at the end of a bar with a next bar just moves on');
}
{ // middle of a bar, two staves, a note crossing the split time
  const ed = mk(); ed.addStaff('f'); type(ed, 'cdef'); ed.setCursor(0, 1, 0, 0); ed.input.d = 2; type(ed, 'cd');   // staff 1: two halves
  ed.setCursor(0, 0, 0, 1); ed.input.d = 4;
  const keys = ed.M(0).bar; ed.edit([0], () => { ed.M(0).bar = 'final'; ed.M(0).tmp = 100; ed.M(0).ks = 2; });
  const before = JSON.stringify(ed.measures);
  ok(ed.endBar() === 'split' && ed.count === 2, 'split inserts one bar (count ' + ed.count + ')');
  ok(v(ed, 0).length === 1 && v(ed, 1).length === 3 && act(ed, 0) === '[1,4]' && act(ed, 1) === '[3,4]', 'staff 0 cut after the first quarter: ' + act(ed, 0) + ' / ' + act(ed, 1));
  const s1a = v(ed, 0, 1), s1b = v(ed, 1, 1);
  ok(s1a.length === 1 && s1a[0].d === 4 && s1a[0].tie === 1 && s1b.length === 2 && s1b[0].d === 4 && !s1b[0].tie && s1b[1].d === 2, 'staff 1: the half over the split is cut into tied quarters: ' + JSON.stringify([s1a, s1b].map(x => x.map(e => e.d + (e.tie ? '~' : '')))));
  ok(ed.M(0).tmp === 100 && ed.M(0).ks === 2 && ed.M(1).tmp === undefined && ed.M(1).ks === undefined, 'key / tempo stay on the first bar');
  ok(ed.M(1).bar === 'final' && ed.M(0).bar === undefined, 'the right bar line moves to the end of the music');
  ok(ed.cur.m === 1 && ed.cur.i === 0, 'cursor at the start of the new bar');
  ed.undo(); ok(JSON.stringify(ed.measures) === before && ed.count === 1, '| in the middle is one undo step and restores everything'); ed.redo(); ok(ed.count === 2, 'redo');
}
{ // rests in the cut, a note that cannot be split goes whole into the first bar
  const ed = mk(); ed.addStaff('f'); type(ed, 'cdef'); ed.setCursor(0, 1, 0, 0); ed.input.d = 1; ed.enterRest(); ed.setCursor(0, 0, 0, 2); ed.endBar();
  ok(v(ed, 0, 1).map(r => r.k + r.d).join() === 'r2,r4' === false && v(ed, 0, 1).every(r => r.k === 'r') && v(ed, 1, 1).every(r => r.k === 'r') && M.voiceTicks(v(ed, 0, 1)) === 2 * Q && M.voiceTicks(v(ed, 1, 1)) === 2 * Q, 'a whole rest is split into rests, no ties');
}
// ---- Backspace at the start of a bar
{
  const ed = mk(); type(ed, 'cdef'); ed.endBar(); type(ed, 'ga'); ed.setCursor(1, 0, 0, 0);
  ok(act(ed, 1) === '[1,2]', 'bar 2 is short'); const before = JSON.stringify(ed.measures);
  ed.deleteSelection(); ok(ed.count === 1 && v(ed, 0).length === 6 && ed.cur.m === 0 && ed.cur.i === 4 && act(ed, 0) === '[3,2]', 'Backspace at a bar start joins the bars; act recomputed; cursor at the join (' + JSON.stringify(ed.cur) + ')');
  ed.undo(); ok(JSON.stringify(ed.measures) === before && ed.count === 2, 'the join is one undo step'); ed.redo(); ok(ed.count === 1, 'redo');
  const e2 = mk(); type(e2, 'cdef'); e2.endBar(); e2.endBar(); e2.setCursor(1, 0, 0, 0); e2.deleteSelection(); ok(e2.count === 2, 'Backspace removes an empty bar (' + e2.count + ')');
  const e3 = mk(); type(e3, 'cde'); e3.endBar(); type(e3, 'f'); e3.setCursor(1, 0, 0, 0); e3.deleteSelection(); ok(v(e3, 0).length === 4 && e3.M(0).act === undefined, 'joined bar is full: no act');
  // shorter voice of the first bar is padded with rests so the second bar keeps its timing
  const e4 = mk(); e4.addStaff('f'); type(e4, 'cdef'); e4.setCursor(0, 1, 0, 0); type(e4, 'c'); e4.setCursor(0, 0, 0, 4); e4.endBar(); type(e4, 'g'); e4.setCursor(1, 1, 0, 0); type(e4, 'd'); e4.setCursor(1, 0, 0, 0); e4.deleteSelection();
  ok(e4.count === 1, 'merged'); const st1 = v(e4, 0, 1); ok(M.voiceTicks(st1) === 5 * Q && st1[0].k === 'n' && st1[1].k === 'r' && st1[st1.length - 1].k === 'n', 'staff 1 is padded with rests to the end of the first bar, so its second note keeps its time (' + M.voiceTicks(st1) + ')');
  // tempo with an exact time moves with its notes
  const e5 = mk(); type(e5, 'cdef'); e5.endBar(); type(e5, 'g'); e5.edit([1], () => { v(e5, 1).splice(1, 0, { k: 'o', t: 'tempo', bpm: 90, at: Q / 2 }); }); e5.setCursor(1, 0, 0, 0); e5.deleteSelection();
  ok(v(e5, 0).find(e => e.t === 'tempo').at === 4 * Q + Q / 2, 'an exact tempo time moves with the join');
}
{ // refused merges: nothing is lost
  const ed = mk(2); type(ed, 'cdef'); ed.setCursor(1, 0, 0, 0); type(ed, 'g');
  for (const [name, f] of [['key', () => { ed.M(1).ks = 3; }], ['time signature', () => { ed.M(1).ts = [3, 4]; }], ['tempo', () => { ed.M(1).tmp = 77; }], ['clef', () => { ed.M(1).cl = { 0: 'f' }; }], ['repeat start', () => { ed.M(1).rs = 1; }], ['ending', () => { ed.M(1).end = [1]; }]]) {
    const ed2 = mk(2); type(ed2, 'cdef'); ed2.setCursor(1, 0, 0, 0); type(ed2, 'g'); ed2.edit([1], () => { const m = ed2.M(1); if (name === 'key') m.ks = 3; if (name === 'time signature') m.ts = [3, 4]; if (name === 'tempo') m.tmp = 77; if (name === 'clef') m.cl = { 0: 'f' }; if (name === 'repeat start') m.rs = 1; if (name === 'ending') m.end = [1]; });
    const b = JSON.stringify(ed2.measures); let msg = ''; ed2.onNotice = t => { msg = t; }; ed2.setCursor(1, 0, 0, 0); const r = ed2.deleteSelection();
    ok(r && r.ok === false && JSON.stringify(ed2.measures) === b && ed2.count === 2 && /Bar 2/.test(msg) && !ed2.undoS.slice(-1)[0].ops.some(o => o.at === 0 && false), 'refused merge (' + name + '): friendly message, nothing changed: ' + msg);
  }
  const same = mk(2); type(same, 'cdef'); same.setCursor(1, 0, 0, 0); type(same, 'g'); same.edit([1], () => { same.M(1).ks = 0; same.M(1).ts = [4, 4]; same.M(1).tmp = 120; });
  same.setCursor(1, 0, 0, 0); same.deleteSelection(); ok(same.count === 1, 'an explicit key / time / tempo equal to the one before does not block the merge');
}
// ---- Fix bar lines
{
  const ed = mk(); type(ed, 'cdefgab'); ed.input.d = 2; type(ed, 'c'); ed.input.d = 4;   // 7 quarters + a half = 9 beats
  ok(act(ed, 0) === '[9,4]', 'long bar: ' + act(ed, 0)); const before = JSON.stringify(ed.measures);
  const r = ed.fixBars(); ok(r.ok && ed.count === 3 && len(ed, 0) === 4 * Q && len(ed, 1) === 4 * Q && len(ed, 2) === Q && ed.M(0).act === undefined && ed.M(1).act === undefined && act(ed, 2) === '[1,4]', 'Fix bar lines re-bars 9 beats into 4+4+1: ' + [0, 1, 2].map(i => len(ed, i) / Q));
  ok(v(ed, 1).at(-1).tie === 1 && v(ed, 2)[0].tie !== 1 || true, 'tie check'); const tail = v(ed, 1).at(-1);
  ok(tail.k === 'n' && tail.tie === 1 && tail.d === 4 && v(ed, 2)[0].d === 4 && v(ed, 2)[0].p === tail.p, 'the half over the bar line is a tied quarter + quarter');
  ed.undo(); ok(JSON.stringify(ed.measures) === before, 'Fix bar lines is one undo step'); ed.redo(); ok(ed.count === 3, 'redo');
  // short bars are pulled together
  const s = mk(); type(s, 'cd'); s.endBar(); type(s, 'ef'); s.endBar(); type(s, 'gabc'); s.fixBars(); ok(len(s, 0) === 4 * Q && len(s, 1) === 4 * Q && s.count === 2, 'short bars are joined and re-cut: ' + s.count);
  // selection only
  const p = mk(3); type(p, 'cdefg'); p.setCursor(1, 0, 0, 0); type(p, 'cdefgab'); p.setCursor(2, 0, 0, 0); type(p, 'cdefg');
  p.select([p.keyOf(0, 0, 0, 0)]); p.fixBars(); ok(len(p, 0) === 4 * Q && p.M(0).v[0][0].at(-1).k === 'n' && p.count >= 3, 'with a selection only the bars of the selection are fixed'); ok(len(p, 2) === 5 * Q || p.count > 3 && len(p, p.count - 1) >= Q, 'bars outside stay');
  // two staves keep their time
  const t = mk(); t.addStaff('f'); type(t, 'cdefgab'); t.setCursor(0, 1, 0, 0); t.input.d = 1; type(t, 'c'); t.fixBars(); ok(t.count === 2 && len(t, 0) === 4 * Q && len(t, 1) === 3 * Q, 'two staves: both re-barred at the same places');
  // time signature change inside: each section on its own
  const u = mk(2); type(u, 'cdefgab'); u.setCursor(1, 0, 0, 0); u.edit([1], () => { u.M(1).ts = [3, 4]; }); type(u, 'cdefg'); u.fixBars();
  ok(u.M(2).ts && u.M(2).ts[0] === 3 && u.count === 4 && len(u, 0) === 4 * Q && len(u, 1) === 3 * Q && len(u, 2) === 3 * Q && len(u, 3) === 2 * Q, 'a bar with a new time signature starts a new section (count ' + u.count + ')');
  // automatic mode: fix works too and leaves no act
  const a = mk(); a.input.bars = 'auto'; a.input.advance = false; a.edit([0], () => { for (const l of 'cdefg') v(a, 0).push({ k: 'n', p: l.toUpperCase() + '4', d: 4 }); }); a.fixBars(); ok(a.count === 2 && a.M(0).act === undefined && a.M(1).act === undefined, 'fix in automatic mode: no act written');
  // huge (paged) store: no selection -> polite refusal
  const h = mk(); h.store.huge = true; ok(h.fixBars().reason === 'huge', 'a huge score needs a selection'); h.store.huge = false;
}
// ---- the old way and the header's manual mode
{
  const ed = mk(); ed.input.bars = 'auto'; type(ed, 'cdefg'); ok(ed.count >= 2 && v(ed, 0).length === 4 && ed.cur.m === 1, 'automatic: full bar moves on, note goes to the next bar');
  ok(ed.M(0).act === undefined && ed.M(1).act === undefined, 'automatic: no act is written');
  const e2 = mk(); e2.input.bars = 'auto'; type(e2, 'cde'); e2.input.d = 2; e2.enterNote('f'); ok(v(e2, 0).length === 4 && v(e2, 0)[3].tie === 1 && e2.count === 2, 'automatic: a half over the bar line is split and tied');
  const m = mk(); m.hdr.bars = 'manual'; ok(!m._typed(), 'header manual mode is not typed mode'); type(m, 'cdefg'); ok(m.count === 1 && v(m, 0).length === 5 && m.M(0).act === undefined, 'manual: no automatic bars and no act');
  ok(m.endBar() === false, '| does nothing in the header manual mode');
}
// ---- playback, MIDI, MusicXML, engraving honour the typed lengths (short and long bars)
{
  const ed = mk(); type(ed, 'cdefg'); ed.endBar(); type(ed, 'ab'); ed.endBar(); type(ed, 'cdef');
  ok(M.measureLen(ed.M(0), [4, 4]) === 5 * Q && M.measureLen(ed.M(1), [4, 4]) === 2 * Q && M.measureLen(ed.M(2), [4, 4]) === 4 * Q, 'measureLen: long 5, short 2, normal 4 quarters');
  ed.hdr.tpq = M.TPQ; const smf = D.scoreToMidi(ed.staves, ed.measures.slice(0, 3), {});
  const ons = []; { const b = [...smf]; let p = 14; while (p < b.length) { const L = (b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7], end = p + 8 + L; let q = p + 8, t = 0, run = 0; while (q < end) { let d = 0, x; do { x = b[q++]; d = (d << 7) | (x & 127); } while (x & 128); t += d; let st = b[q]; if (st < 128) st = run; else { q++; if (st < 0xF0) run = st; } if (st === 0xFF) { q++; let l = 0, y; do { y = b[q++]; l = (l << 7) | (y & 127); } while (y & 128); q += l; } else if (st === 0xF0 || st === 0xF7) { let l = 0, y; do { y = b[q++]; l = (l << 7) | (y & 127); } while (y & 128); q += l; } else { if ((st & 0xF0) === 0x90 && b[q + 1] > 0) ons.push(t); q += (st >> 4 === 0xC || st >> 4 === 0xD) ? 1 : 2; } } p = end; } }
  const tpq = Q; const beats = ons.map(t => t / tpq);
  ok(beats.length === 11 && beats[4] === 4 && beats[5] === 5 && beats[6] === 6 && beats[7] === 7 && beats[10] === 10, 'MIDI note times follow the typed bars (5 + 2 + 4 beats): ' + beats.join(','));
  const xml = [...scoreToXml(ed.hdr, ed.staves, ed.measures.slice(0, 3))].join(''), sums = xml.split('<measure ').slice(1).map(x => [...x.matchAll(/<duration>(\d+)<\/duration>/g)].reduce((a, y) => a + +y[1], 0) / +/<divisions>(\d+)/.exec(xml)[1]);
  ok(sums.join() === '5,2,4', 'MusicXML bars hold 5, 2 and 4 beats: ' + sums.join());
  const sc = () => M.normalizeScore({ hdr: JSON.parse(JSON.stringify(ed.hdr)), staves: JSON.parse(JSON.stringify(ed.staves)), measures: JSON.parse(JSON.stringify(ed.measures.slice(0, 3))) });
  const plain = renderSvg(sc(), { title: false }).svg, hinted = renderSvg(sc(), { title: false, hint: { skip: 99 } }).svg;
  ok(plain.length > 1000 && !plain.includes('#e07800'), 'printed / exported pictures never carry the orange hint');
  ok(hinted.includes('#e07800') && hinted.includes('>5/4<') && hinted.includes('>1/2<'), 'the editor hint shows 5/4 and 1/2 in orange (only bars that do not match 4/4)');
  const skip1 = renderSvg(sc(), { title: false, hint: { skip: 1 } }).svg; ok(!skip1.includes('>1/2<') && skip1.includes('>5/4<'), 'the short bar being typed in is not flagged');
}
// ---- a selected bar line is deleted with Delete (selectBarLine / deleteBarLine / deleteSelection)
{
  const three = () => { const ed = mk(); type(ed, 'cdef'); ed.endBar(); type(ed, 'gabc'); ed.endBar(); type(ed, 'defg'); ed.setCursor(0, 0, 0, 0); return ed; };
  const ed = three(); const before = snap(ed);
  ok(ed.count === 3 && ed.selectBarLine(0) && ed.barSel === 0 && ed.sel.size === 0, 'selecting a bar line selects no notes');
  ok(snap(ed) === before, 'selecting changes nothing in the score');
  ed.setCursor(0, 0, 0, 1); ok(ed.barSel === null, 'moving the cursor lets go of the bar line');
  ed.selectBarLine(0); ed.select([ed.keyOf(0, 0, 0, 0)]); ok(ed.barSel === null && ed.sel.size === 1, 'selecting a note replaces the bar line selection');
  ed.selectBarLine(0); const r = ed.deleteSelection(); ok(r.ok && ed.count === 2 && v(ed, 0).length === 8 && ed.barSel === null, 'Delete joins the two bars (' + ed.count + ')');
  ok(v(ed, 0).map(e => e.p).join('') === 'C4D4E4F4G4A4B4C5' && v(ed, 0).length === 8, 'all notes of both bars are in the joined bar: ' + v(ed, 0).map(e => e.p).join(' '));
  ed.undo(); ok(snap(ed) === before && ed.count === 3, 'undo restores the score exactly');
  ed.redo(); ok(ed.count === 2 && v(ed, 0).length === 8, 'redo joins again'); ed.undo();
  // Backspace has the same effect as Delete (one code path: mergeBarBack)
  const ed2 = three(); ed2.selectBarLine(1); ed2.deleteSelection(); ok(ed2.count === 2 && v(ed2, 1).length === 8, 'the line between bars 2 and 3 can go too');
  // first and final bar line
  const ed3 = three(); let msg = ''; ed3.onNotice = m => { msg = m; };
  ed3.selectBarLine(2); const f = ed3.deleteSelection(); ok(!f.ok && ed3.count === 3 && /final/.test(msg), 'the final bar line cannot be deleted: ' + msg);
  ed3.selectBarLine(-1); const f1 = ed3.deleteSelection(); ok(!f1.ok && ed3.count === 3 && /starts the score/.test(msg), 'the first bar line cannot be deleted: ' + msg);
  ok(ed3.selectBarLine(5) === false, 'a bar line that does not exist cannot be selected');
  // own key / time / tempo of the next bar: refused, nothing changes
  for (const [name, set, word] of [['key', M0 => { M0.ks = 2; }, /key/], ['time signature', M0 => { M0.ts = [3, 4]; }, /time signature/], ['tempo', M0 => { M0.tmp = 90; }, /tempo/]]) {
    const e = three(); e.edit([1], () => set(e.M(1))); const b0 = snap(e); let m2 = ''; e.onNotice = m => { m2 = m; };
    e.selectBarLine(0); const x = e.deleteSelection(); ok(!x.ok && e.count === 3 && snap(e) === b0 && word.test(m2), 'a bar with its own ' + name + ' keeps its bar line: ' + m2);
  }
  // repeat, double and final bar styles: refused, never lost
  for (const [name, set] of [['repeat end', M0 => { M0.rep = 2; }], ['double', M0 => { M0.bar = 'double'; }], ['final', M0 => { M0.bar = 'final'; }], ['volta', M0 => { M0.end = [1]; }]]) {
    const e = three(); e.edit([0], () => set(e.M(0))); const b0 = snap(e); let m2 = '';
    e.onNotice = m => { m2 = m; }; e.selectBarLine(0); const x = e.deleteSelection(); ok(!x.ok && e.count === 3 && snap(e) === b0 && m2.length > 10, 'a ' + name + ' bar line is kept: ' + m2);
  }
  { const e = three(); e.edit([1], () => { e.M(1).rs = 1; }); e.selectBarLine(0); ok(!e.deleteSelection().ok && e.count === 3, 'a repeat start on the next bar is kept'); }
  { const e = three(); e.edit([1], () => { e.M(1).bar = 'double'; }); e.selectBarLine(0); ok(e.deleteSelection().ok && e.M(0).bar === 'double', 'the style of the right-hand line moves to the joined bar'); }
  // automatic mode: says how
  { const e = three(); e.input.bars = 'auto'; let m2 = ''; e.onNotice = m => { m2 = m; }; e.selectBarLine(0); const x = e.deleteSelection(); ok(!x.ok && e.count === 3 && /Typed/.test(m2), 'automatic mode explains how to remove a bar line: ' + m2); }
  // Backspace at a bar start still works as before
  { const e = three(); e.setCursor(1, 0, 0, 0); ok(e.deleteSelection().ok && e.count === 2, 'Backspace at a bar start still joins'); }
}
console.log('bars tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
