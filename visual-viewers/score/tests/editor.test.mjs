// Editor operations (no DOM): node tests/editor.test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../score-model.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import { ScoreStore } from '../score-store.mjs';
import { FileSource, OverlaySource } from '../score-source.mjs';
import { recordToEvents, parseTyped } from '../score-piano.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
const dump = ed => canon({ h: ed.hdr, s: ed.staves, m: Array.from({ length: ed.count }, (_, i) => ed.M(i)) });

// ---- in-memory editing and undo of every kind of change
{
  const ed = new ScoreEditor(M.emptyScore()); const base = dump(ed); let n = 0; const step = (name, fn) => { const before = dump(ed); fn(); const mid = dump(ed); ok(mid !== before, name + ' changed something'); ed.undo(); ok(dump(ed) === before, name + ' undo restores'); ed.redo(); ok(dump(ed) === mid, name + ' redo reapplies'); n++; };
  ed.enterNote('c'); ed.enterNote('e'); ed.enterNote('g', true);
  ok(ed.M(0).v[0][0].length === 2 && ed.M(0).v[0][0][1].k === 'c', 'notes and chord entered');
  step('enter rest', () => ed.enterRest());
  step('insert dynamic', () => ed.insertKind('dyn', { v: 'mf' }));
  step('insert unknown kind', () => ed.insertKind('mystery', { a: 1, b: [1, 2] }));
  ed.setCursor(0, 0, 0, 0); ed.select([ed.keyOf(0, 0, 0, 0)]);
  step('set head', () => ed.setHead('x')); ed.select([ed.keyOf(0, 0, 0, 0)]);
  step('toggle art', () => ed.toggleArt('trill')); ed.select([ed.keyOf(0, 0, 0, 0)]);
  step('free property', () => ed.setProp('col', '#ff0000')); ed.select([ed.keyOf(0, 0, 0, 0), ed.keyOf(0, 0, 0, 1)]);
  step('span', () => ed.addSpan('hairpin', { dir: '<' }));
  ok(ed.M(0).v[0][0].some(e => e.t === 'hairpin' && e.len > 0), 'hairpin has a length');
  ed.select([ed.keyOf(0, 0, 0, 1)]); step('transpose', () => ed.transpose(1)); ed.select([ed.keyOf(0, 0, 0, 1)]); step('respell', () => ed.respell()); ed.select([ed.keyOf(0, 0, 0, 1)]); step('cross staff', () => ed.setCrossStaff(1));
  step('add measure', () => ed.addMeasure(1)); step('hdr', () => ed.setHdr({ title: 'T', page: { size: 'letter' } })); step('staff props', () => ed.setStaff(0, { name: 'Flute', tab: { capo: 2 }, vol: 80 }));
  step('add staff', () => ed.addStaff('f')); step('measure props', () => ed.setMeasure(0, { sb: 1, endt: '1.' }));
  step('fill rests', () => ed.fillRests(1));
  await ed.setAttr('ks', 2, 1); ok(ed.state(1).ks === 2 && ed.state(0).ks === 0, 'key change from measure 1'); ed.undo(); ok(ed.state(1).ks === 0, 'key change undone');
  await ed.setAttr('ts', [3, 4], 1); ok(ed.state(2).ts[0] === 3, 'time change propagates'); ed.undo();
  const c0 = ed.count; await ed.removeMeasure(2); ok(ed.count === c0 - 1, 'measure removed'); ed.undo(); ok(ed.count === c0, 'remove measure undone');
  while (ed.undo()); ok(dump(ed) === base, 'undo everything gives the original score');
  // overwrite mode: replaces without changing the bar length
  const e2 = new ScoreEditor(M.emptyScore()); e2.input.d = 4; for (const l of 'cdef') e2.enterNote(l);
  e2.setCursor(0, 0, 0, 1); e2.input.overwrite = true; e2.input.d = 2; e2.enterNote('g');
  const v = e2.M(0).v[0][0]; ok(M.voiceTicks(v) === 61440 && v[1].p.startsWith('G') && v[1].d === 2, 'overwrite keeps the bar length: ' + JSON.stringify(v.map(e => e.k + (e.p || '') + e.d)));
  // paste in overwrite mode keeps zero-length marks inside the replaced span, and the leftover rests are grouped from the real position
  { const src = new ScoreEditor(M.emptyScore()); src.input.d = 2; src.enterNote('c'); src.select([src.keyOf(0, 0, 0, 0)]); src.copy();
    const e6 = new ScoreEditor(M.emptyScore()); e6.input.d = 4; for (const l of 'cdef') e6.enterNote(l); e6.setCursor(0, 0, 0, 1); e6.insertKind('dyn', { v: 'mf' });
    const n0 = e6.M(0).v[0][0].length; e6.setCursor(0, 0, 0, 0); e6.clip = src.clip; e6.input.overwrite = true; e6.paste();
    const v6 = e6.M(0).v[0][0]; ok(n0 === 5 && v6.some(e => e.t === 'dyn') && M.voiceTicks(v6) === 61440, 'overwrite paste keeps the dynamic and the bar length: ' + JSON.stringify(v6.map(e => e.k + (e.t || e.p || '') + (e.d || '')))); }
  // voices
  const e3 = new ScoreEditor(M.emptyScore()); for (const l of 'cdef') e3.enterNote(l); e3.select([e3.keyOf(0, 0, 0, 1)]); ok(e3.moveToVoice(1), 'move to voice 2'); ok(M.voiceTicks(e3.M(0).v[0][1]) === 61440 && M.voiceTicks(e3.M(0).v[0][0]) === 61440, 'both voices keep the bar length');
  ok(e3.mergeVoices(0, 0, 1) >= 1, 'merge voices into chords');
  // typed names and fret/drum entry
  const e4 = new ScoreEditor(M.emptyScore()); ok(e4.enterName('c#4') && e4.enterName('r') && !e4.enterName('zz'), 'name typing'); ok(e4.M(0).v[0][0][0].p === 'C#4', 'typed pitch');
  e4.staves[0].kind = 'tab'; e4.enterFret(1, 3); ok(e4.M(0).v[0][0].at(-1).fret === 3 && e4.M(0).v[0][0].at(-1).p === 'G4', 'fret 3 on the top string is G4: ' + e4.M(0).v[0][0].at(-1).p);
  ok(e4.enterDrum(38), 'drum note');
  // generic JSON edit and validation of what editing produces
  ok(M.validateScore({ hdr: e3.hdr, staves: e3.staves, measures: e3.measures.slice() }, false).length === 0, 'edited score validates');
  // recording quantiser
  const ev = recordToEvents([{ midi: 60, t: 0, d: 480 }, { midi: 64, t: 500, d: 470 }, { midi: 67, t: 500, d: 470 }, { midi: 62, t: 1500, d: 480 }], { tempo: 120, grid: 7680, pos: 0, cap: 61440 });
  ok(ev[0].p === 'C4' && ev[1].k === 'c' && ev[2].k === 'r' && ev[3].p === 'D4', 'recording quantises: ' + ev.map(e => e.k + (e.p || '')).join(' '));
  const ev2 = recordToEvents([{ midi: 60, t: 0, d: 3900 }], { tempo: 60, grid: 61440, pos: 48000, cap: 61440 }); ok(ev2.some(e => e.tie), 'long note is tied over the bar line');
  ok(parseTyped('c4 [c4 e4] r').length === 3 && parseTyped('c4 q9').error === 'q9', 'typed names parse');
}
// ---- huge: edit through the store on a file; undo restores the file byte for byte
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmped-')), p = path.join(dir, 'a.hmpscore'), N = 5000, staves = [M.defaultStaff(0)];
  const raw = Array.from({ length: N }, (_, i) => { const m = M.newMeasure(i, 1); m.v[0][0].push({ k: 'n', p: 'C4', d: 4 }, { k: 'n', p: 'D4', d: 4 }, { k: 'r', d: 2 }); if (i === 0) { m.ts = [4, 4]; m.ks = 0; m.tmp = 100; } return m; });
  const sc = M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: raw }); fs.writeFileSync(p, [M.lineOf(sc.hdr), ...staves.map(M.lineOf), ...sc.measures.map(M.lineOf)].join('\n') + '\n');
  const f = await fs.openAsBlob(p), src = new FileSource(f); await src.open(); const ov = new OverlaySource(src);
  const store = new ScoreStore({ hdr: src.hdr, staves: src.staves, base: { count: src.count, readBase: (a, b) => ov.baseRange(a, b), firstOf: (a, b) => src.firstOf(a, b) } });
  const ed = new ScoreEditor(store); const save = async () => { ov.set(store.describe()); const parts = []; for await (const c of ov.save()) parts.push(Buffer.from(c)); return Buffer.concat(parts).toString(); };
  const cut = t => t.slice(t.indexOf('{"m":0')), orig = fs.readFileSync(p, 'utf8');
  await ed.focus(3000); ed.setCursor(3000, 0, 0, 1); ed.enterNote('e'); ed.enterRest(); await ed.setAttr('ks', 3, 3000); await ed.focus(100); ed.setCursor(100, 0, 0, 0); ed.insertKind('text', { txt: 'hi' }); await ed.removeMeasure(10);
  ok(store.residentCount() < 400, 'resident measures stay bounded: ' + store.residentCount());
  const out1 = await save(); ok(out1 !== orig, 'edited file differs'); ok(out1.split('\n').filter(l => l.startsWith('{"m"')).length === N - 1, 'one measure fewer');
  let n = 0; while (ed.undo()) n++; ok(n === 5, 'five undo steps: ' + n);
  ok(cut(await save()) === cut(orig), 'undoing everything restores the file byte for byte');
  while (ed.redo()); ok(cut(await save()) === cut(out1), 'redo gives the edited file again');
  fs.rmSync(dir, { recursive: true });
}
// short / long (act) bars: note entry, fillRests and reflow use the bar's own length, not the time signature
{
  const mkAct = (act, n) => { const e = new ScoreEditor(M.emptyScore()); e.input.bars = "auto"; e.input.d = 4; e.edit([0], () => { e.M(0).act = act; }); for (let i = 0; i < n; i++) e.enterName('c4'); return e; };
  const e3 = mkAct([3, 4], 4); ok(M.voiceTicks(e3.M(0).v[0][0]) === 46080 && e3.M(0).v[0][0].length === 3 && e3.count >= 2 && e3.M(1).v[0][0].length === 1, '3/4 act bar in 4/4: 4th quarter flows to the next bar');
  const e5 = mkAct([5, 4], 5); ok(e5.M(0).v[0][0].length === 5 && M.voiceTicks(e5.M(0).v[0][0]) === 76800 && (e5.count === 1 || !e5.M(1).v[0][0].length), '5/4 act bar in 4/4: five quarters stay in the bar');
  const f = new ScoreEditor(M.emptyScore()); f.edit([0], () => { f.M(0).act = [3, 4]; f.M(0).v[0][0] = []; }); f.fillRests(0); ok(M.voiceTicks(f.M(0).v[0][0]) === 46080, 'fillRests fills only to the actual length');
  const mn = new ScoreEditor(M.emptyScore()); mn.setBarMode('manual'); mn.input.d = 4; for (let i = 0; i < 5; i++) mn.enterName('c4'); ok(mn.M(0).v[0][0].length === 5 && mn.M(1).v[0][0].length === 0 && mn.cur.m === 0, 'manual bars: _put does not reflow');
}
console.log(`editor tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
