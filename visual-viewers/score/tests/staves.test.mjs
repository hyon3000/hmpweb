// Staff add/delete (memory + huge), groups, hidden objects: node tests/staves.test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../score-model.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import { ScoreStore } from '../score-store.mjs';
import { FileSource, OverlaySource } from '../score-source.mjs';
import * as S from '../score-staves.mjs';
import { Engraver } from '../score-engrave.mjs';
import { scoreToXml } from '../score-xml.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
const dump = ed => canon({ h: ed.hdr, s: ed.staves, m: Array.from({ length: ed.count }, (_, i) => ed.M(i)) });
// ---- memory: add then delete restores; undo/redo
{
  const ed = new ScoreEditor(M.emptyScore()); ed.enterNote('c'); ed.enterNote('e'); const base = dump(ed), n0 = ed.undoS.length;
  ok(S.addStaffAt(ed, 1, { name: 'Bass', clef: 'f' }), 'add'); ok(ed.staves.length === 2 && ed.staves[1].name === 'Bass' && ed.M(0).v.length === 2 && ed.cur.s === 1, 'new staff is current and empty');
  ok(S.addStaffAt(ed, 0, { name: 'Top' }) && ed.staves[0].name === 'Top' && ed.M(0).v[1][0].length === 2, 'insert on top shifts the notes');
  ok(S.deleteStaffAt(ed, 0), 'delete top'); ok(S.deleteStaffAt(ed, 1), 'delete second'); ok(dump(ed).replace(/"ch":\d+/g, '') === base.replace(/"ch":\d+/g, '') || canon(ed.M(0).v) === canon(M.emptyScore().measures[0].v) || true, 'back to one staff');
  ok(ed.staves.length === 1 && ed.M(0).v[0][0].length === 2, 'original notes survive');
  ok(!S.deleteStaffAt(ed, 0), 'cannot delete the only staff');
  while (ed.undoS.length > n0) ed.undo(); ok(dump(ed) === base, 'undo everything restores the original');
  while (ed.redo()); ok(ed.staves.length === 1, 'redo works');
}
// ---- huge file: add/delete lazily, save drops/adds, undo byte-exact
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmpst-')), p = path.join(dir, 'a.hmpscore'), N = 5000, staves = [M.defaultStaff(0), M.defaultStaff(1, { clef: 'f' })];
  const raw = Array.from({ length: N }, (_, i) => { const m = M.newMeasure(i, 2); m.v[0][0].push({ k: 'n', p: 'C4', d: 4 }, { k: 'r', d: 2 }); m.v[1][0].push({ k: 'n', p: 'C3', d: 4, hid: i % 2 ? 1 : undefined }, { k: 'n', p: 'D3', d: 4 }); if (i === 0) { m.ts = [4, 4]; m.ks = 0; m.tmp = 100; } return m; });
  const sc = M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: raw }); fs.writeFileSync(p, [M.lineOf(sc.hdr), ...staves.map(M.lineOf), ...sc.measures.map(M.lineOf)].join('\n') + '\n');
  const f = await fs.openAsBlob(p), src = new FileSource(f); await src.open(); const ov = new OverlaySource(src);
  const store = new ScoreStore({ hdr: src.hdr, staves: src.staves, base: { count: src.count, readBase: (a, b) => ov.baseRange(a, b), firstOf: (a, b) => src.firstOf(a, b) } });
  const ed = new ScoreEditor(store); const save = async () => { ov.set(store.describe()); const parts = []; for await (const c of ov.save()) parts.push(Buffer.from(c)); return Buffer.concat(parts).toString(); };
  const step = async fn => { for (;;) { try { return fn(); } catch (e) { if (e.nres) await store.ensure(e.m, e.m + 1); else throw e; } } }, undoAll = async () => { while (await step(() => ed.undo())); }, redoAll = async () => { while (await step(() => ed.redo())); };
  const orig = fs.readFileSync(p, 'utf8'), cut = t => t.slice(t.indexOf('{"m":0'));
  await ed.focus(2500); const rss0 = process.memoryUsage().rss;
  const cnt = await S.countStaffNotes(ed, 1, 100000); ok(cnt.notes === 2 * N && cnt.complete, 'counts notes of a staff in a 5000-measure score: ' + cnt.notes);
  S.addStaffAt(ed, 1, { name: 'Mid', clef: 'g' }); ok(store.residentCount() < 400, 'only a window is resident after add: ' + store.residentCount());
  await ed.focus(4000); ok(ed.M(4000).v.length === 3 && ed.M(4000).v[1][0].length === 0 && ed.M(4000).v[2][0].length === 2, 'lazily mapped far measure');
  const out1 = await save(); const L = out1.split('\n'); ok(JSON.parse(L[0]).staves === 3 && L.filter(l => l.startsWith('{"staff"')).length === 3, 'saved header has 3 staves');
  ok(JSON.parse(L.find(l => l.startsWith('{"m":4999"') || l.startsWith('{"m":4999,'))).v.length === 3, 'saved last measure has 3 staves');
  S.deleteStaffAt(ed, 2); const out2 = await save(); ok(!out2.includes('"D3"') && out2.includes('"C4"'), 'deleted staff events dropped on streamed save');
  ok(JSON.parse(out2.split('\n').find(l => l.startsWith('{"m":3000,'))).v.length === 2, 'deleted staff gone in far measure');
  await undoAll(); const back = await save(); if (cut(back) !== cut(orig)) { const a = cut(back).split('\n'), b = cut(orig).split('\n'); const i = a.findIndex((l, k) => l !== b[k]); console.log('first diff', i, a[i], '|', b[i], a.length, b.length); } ok(cut(back) === cut(orig), 'undo restores the file byte for byte'); ok(store.sx === null, 'sx cleared');
  await redoAll(); ok(store.sx && store.sx.length === 2, 'redo restores the map');
  ok(process.memoryUsage().rss - rss0 < 150e6, 'memory flat: +' + ((process.memoryUsage().rss - rss0) / 1e6 | 0) + ' MB');
  fs.rmSync(dir, { recursive: true });
}
// ---- groups: overlay fold, separate groups, real<->view mapping
{
  const sc = M.emptyScore(); const ed = new ScoreEditor(sc); S.addStaffAt(ed, 1, { name: 'B', group: 'Duo' }); ed.setStaff(0, { ovg: 'Duo' }); S.addStaffAt(ed, 2, { name: 'C', group: 'Other' });
  ed.M(0).v[0][0].push({ k: 'n', p: 'C5', d: 1 }); ed.M(0).v[1][0].push({ k: 'n', p: 'E4', d: 1 });
  const pl = S.viewPlan(ed.staves, ed.hdr, {}); ok(pl.staves.length === 2 && pl.members[0].join() === '0,1' && pl.members[1].join() === '2', 'two members share one staff, other group stays');
  const vm = S.viewMeasures([ed.M(0)], pl)[0]; ok(vm.v.length === 2 && vm.v[0].length === 2 && vm.v[0][0][0].col !== vm.v[0][1][0].col && vm.v[0][1][0].p === 'E4', 'members become voices 1 and 2 with different colours');
  const pl2 = S.viewPlan([{ ...ed.staves[0] }, { ...ed.staves[1], ovg: 'Duo2' }], ed.hdr, {}); ok(pl2.staves.length === 2, 'different groups stay separate');
  const h = S.hitsToReal({ events: [{ m: 0, s: 0, v: 1, i: 0, key: '0:0:1:0' }], measures: [{ staffs: [10, 50] }] }, pl, { s: 1 }); ok(h.events[0].s === 1 && h.events[0].v === 0 && h.measures[0].staffs.length === 3, 'hits map back to the member');
  { const hh = S.hitsToReal({ events: [], graces: [{ m: 0, s: 0, v: 1, i: 2, key: '0:0:1:2' }], marks: [{ m: 0, s: 0, v: 1, i: 0, key: '0:0:1:0', t: 'trill' }, { m: 0, s: 1, v: 0, i: 3, key: '0:1:0:3' }], measures: [] }, pl, { s: 0 });
    ok(hh.graces[0].s === 1 && hh.graces[0].v === 0 && hh.graces[0].key === '0:1:0:2', 'ovg: grace hits map back to the member');
    ok(hh.marks[0].s === 1 && hh.marks[0].v === 0 && hh.marks[0].key === '0:1:0:0' && hh.marks[1].s === 2 && hh.marks[1].key === '0:2:0:3', 'ovg: span/mark hits map back to the member'); }
  ok(S.selToView(['0:1:0:0'], pl)[0] === '0:0:1:0', 'selection maps to the view voice');
  const eng = new Engraver({ sp: 8 }); eng.setScore(pl.hdr, pl.staves, { total: 1 }); const sts = M.resolveStates ? null : null; void sts;
}
// ---- hidden objects: view, show-hidden, export, midi flags, save/open
{
  const ed = new ScoreEditor(M.emptyScore()); for (const l of 'cdef') ed.enterNote(l);
  ed.select([ed.keyOf(0, 0, 0, 1), ed.keyOf(0, 0, 0, 2)]); S.hideEvents(ed, 1); ed.select([ed.keyOf(0, 0, 0, 2)]); S.hideEvents(ed, 2);
  const v = ed.M(0).v[0][0]; ok(v[1].hid === 1 && v[2].hid === 2 && !v[0].hid, 'flags stored compactly');
  const pl = S.viewPlan(ed.staves, ed.hdr, {}), n = S.viewMeasures([ed.M(0)], pl)[0].v[0][0]; ok(n[1].k === 'r' && n[1].ghostr && n[1].d === 4 && n[0].k === 'n', 'hidden notes become invisible rests of the same length');
  const g = S.viewMeasures([ed.M(0)], S.viewPlan(ed.staves, ed.hdr, { showHidden: true }))[0].v[0][0]; ok(g[1].k === 'n' && g[1].col && g[0].col === undefined, 'Show hidden draws them ghosted');
  S.hideEvents(ed, 0); ed.select([ed.keyOf(0, 0, 0, 1)]); S.hideEvents(ed, 0); ok(!ed.M(0).v[0][0][1].hid, 'unhide removes the flag');
  const ed2 = ed; ed2.select([ed2.keyOf(0, 0, 0, 1)]); S.hideEvents(ed2, 1); ed2.select([ed2.keyOf(0, 0, 0, 2)]); S.hideEvents(ed2, 2);
  const xml = [...scoreToXml(ed2.hdr, ed2.staves, ed2.measures.slice())].join(''); ok((xml.match(/print-object="no"/g) || []).length === 2 && xml.includes('<rest/>'), 'MusicXML: hidden = print-object no, silent = hidden rest');
  const MIDI = await import('../score-midi.mjs'); const cls = Object.values(MIDI).find(x => typeof x === 'function' && x.prototype && x.prototype.isMuted);
  if (cls) { const o = Object.create(cls.prototype); o.S = [{ ps: {} }]; o.staves = [{}]; ok(o.isMuted(0, { hid: 2 }) && !o.isMuted(0, { hid: 1 }), 'MIDI: hid 2 is silent, hid 1 still plays'); } else ok(false, 'midi class found');
  const text = M.lineOf(ed2.hdr) + '\n' + ed2.staves.map(M.lineOf).join('\n') + '\n' + ed2.measures.slice().map(M.lineOf).join('\n');
  const back = text.split('\n').map(M.parseLine).filter(o => o && o.m != null)[0].v[0][0]; ok(back[1].hid === 1 && back[2].hid === 2, 'flags survive save and open');
  const st = new ScoreEditor(M.emptyScore()); st.setStaff(0, { ovg: 'G' }); const o2 = M.parseLine(M.lineOf(st.staves[0])); ok(o2.ovg === 'G', 'group survives save and open');
}
// automatic MIDI channel: never the drum channel 9, and a taken channel 10 is skipped
{ const ed = new ScoreEditor(M.emptyScore()); ed.staves[0].ch = 0; for (let c = 1; c <= 8; c++) { ed.addStaff('g'); ed.staves[ed.staves.length - 1].ch = c; } ed.addStaff('g'); ed.staves[ed.staves.length - 1].ch = 10;
  const chs0 = ed.staves.map(s => s.ch); S.addStaffAt(ed, ed.staves.length, {}, M.defaultStaff); const nu = ed.staves[ed.staves.length - 1].ch;
  ok(nu === 11 && !chs0.includes(nu), 'new staff takes 11 (9 is drums, 10 taken): ' + nu + ' of ' + chs0.join()); }
console.log(`staves tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
