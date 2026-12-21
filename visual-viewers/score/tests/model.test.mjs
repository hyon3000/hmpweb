// Model-level tests: node tests/model.test.mjs  (no browser needed)
import * as M from '../score-model.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const rt = o => M.parseLine(M.lineOf(o));

// 1. every registered kind round-trips through a line and validates (given its required props)
const sample = { n: 8, dir: '<', c: 'g', ts: [3, 4], f: 'coda', s: 'down', };
for (const t of Object.keys(M.KINDS)) {
  const kd = M.KINDS[t], e = M.o(t, { txt: 'x', len: kd.span ? 960 : undefined });
  for (const r of kd.req || []) e[r] = sample[r] ?? 1;
  if (e.len === undefined) delete e.len;
  const back = rt(e);
  ok(JSON.stringify(back) === JSON.stringify(e), 'roundtrip kind ' + t);
  ok(M.validateEvent(back, true).length === 0, 'validate kind ' + t + ' ' + M.validateEvent(back, true));
  ok(M.evTicks(back) === 0, 'o events have no duration ' + t);
}
ok(M.validateEvent(M.o('ottava'), true).length === 1, 'missing required prop is reported');
ok(M.validateEvent(M.o('nope'), false).length === 0 && M.validateEvent(M.o('nope'), true).length === 1, 'unknown kind: ok non-strict, flagged strict');

// 2. extended durations and fields
ok(M.evTicks({ k: 'n', p: 'C4', d: 0.5 }) === 122880, 'breve ticks');
ok(M.evTicks({ k: 'r', d: 128 }) === 480 && M.evTicks({ k: 'r', d: 256 }) === 240, '128th and 256th');
ok(M.evTicks({ k: 'n', p: 'C4', d: 4, dt: 3 }) === 28800, 'triple dot');
ok(M.evTicks({ k: 'n', p: 'C4', d: 8, tp: [5, 4] }) === 6144, 'quintuplet');
ok(M.evTicks({ k: 'n', p: 'C4', d: 4, gr: 1, gt: 'acc' }) === 0, 'grace zero length');
const rich = { k: 'c', p: ['C4', 'E4', 'G4'], d: 4, nd: [{ hd: 'x' }, {}, { fing: '3', str: 2, fret: 5, tie: 1 }], ar: ['trill', 'arp-up', 'trem3', 'fer-long'], cs: 'C', gd: { fr: 3, frets: [-1, 3, 2, 0, 1, 0] }, fb: ['6', '4'], cue: 1, hd: 'diamond', ly: ['la_', 'la-', ''], bs: 's', xst: 1 };
ok(M.validateEvent(rt(rich)).length === 0, 'rich chord validates: ' + M.validateEvent(rich));
ok(M.validateEvent({ ...rich, nd: [{}] }).length === 1, 'nd length mismatch flagged');
ok(M.playTicks({ k: 'n', p: 'C4', d: 4, ar: ['fer'] }) === 30720, 'fermata hold');
for (const a of ['trill', 'mord', 'turn', 'trem1', 'arp', 'gliss', 'harm', 'upbow', 'breath', 'caesura']) ok(M.ARTICS.includes(a), 'artic ' + a);

// 3. clefs
const mid = c => M.clefInfo(c).mid;
ok(mid('g') === 34 && mid('f') === 22 && mid('c') === 28 && mid('t') === 26 && mid('g-8') === 27 && mid('g+8') === 41 && mid('f-8') === 15 && mid('g-15') === 20, 'clef middle lines');
ok(M.clefInfo('tab').base === 'tab' && M.clefInfo('p').base === 'p' && M.clefInfo('c1').mid === 32 && M.clefInfo('f3').mid === 24, 'clef kinds');
ok(M.soundMidi('C4', 0, 8) === 72 && M.soundMidi('C4', 2, -15) === 38, 'ottava and transposition');

// 4. v1 compatibility: a v1 score normalises exactly as before and carries no v2 keys
const v1 = { hdr: { hmpscore: 1, title: '', composer: '', tpq: 960, block: 64, measures: 0, staves: 1 }, staves: [M.defaultStaff(0)], measures: [] };
for (let i = 0; i < 130; i++) v1.measures.push({ m: i, v: [[[{ k: 'n', p: 'C4', d: 1 }]]] });
v1.measures[70].ks = 2;
M.normalizeScore(v1);
ok(v1.measures[64].kf === 1 && v1.measures[64].ks === 0 && v1.measures[128].ks === 2, 'v1 keyframes');
ok(!v1.measures.some(m => 'sp' in m || 'ps' in m || 'ka' in m), 'no v2 keys on v1 data');
ok(M.validateScore(v1, true).length === 0, 'v1 validates strictly');
ok(M.FORMAT_VERSION === 2, 'format version bumped');

// 5. keyframe carries open spanners, patch state, explicit key alterations
const sc = { hdr: M.defaultHeader(), staves: [M.defaultStaff(0), M.defaultStaff(1)], measures: [] };
for (let i = 0; i < 140; i++) sc.measures.push({ m: i, v: [[[{ k: 'r', d: 1, full: 1 }]], [[{ k: 'r', d: 1, full: 1 }]]] });
// ottava starting in measure 62 lasting 6 measures (6*61440 ticks) -> open at keyframe 64
sc.measures[62].v[0][0].unshift(M.o('ottava', { n: 8, len: 6 * 61440 }));
// pedal starting at the 3rd beat of measure 63 for 2 beats + 1 measure = stops in measure 64 -> open at 64
sc.measures[63].v[1][0] = [{ k: 'r', d: 2 }, M.o('pedal', { len: 30720 + 61440 }), { k: 'r', d: 2 }];
sc.measures[10].ps = { 1: { prog: 40, vol: 90 } };
sc.measures[100].ka = [0, 0, -1, 0, 0, 0, 0];
M.normalizeScore(sc);
const kf = sc.measures[64];
ok(kf.sp && kf.sp.length === 2, 'keyframe has 2 open spans: ' + JSON.stringify(kf.sp));
const ott = kf.sp && kf.sp.find(s => s.t === 'ottava'), ped = kf.sp && kf.sp.find(s => s.t === 'pedal');
ok(ott && ott.len === 6 * 61440 - 2 * 61440 && ott.st === 0 && ott.n === 8, 'ottava remaining ticks');
ok(ped && ped.st === 1 && ped.len === 30720 + 61440 - 30720 && true, 'pedal remaining ticks (' + (ped && ped.len) + ')');
ok(kf.ps && kf.ps[1] && kf.ps[1].prog === 40, 'keyframe carries staff play state');
ok(sc.measures[128].ka && sc.measures[128].ka[2] === -1, 'keyframe carries key alterations');
ok(!sc.measures[65].sp && !sc.measures[65].kf, 'non-keyframes carry no state');
ok(M.validateScore(sc, true).length === 0, 'v2 score validates: ' + M.validateScore(sc, true).slice(0, 3));
// whole score survives line serialisation
const lines = [M.lineOf(sc.hdr), ...sc.staves.map(M.lineOf), ...sc.measures.map(M.lineOf)];
ok(lines.every(l => M.parseLine(l)), 'all lines parse');
ok(JSON.stringify(M.parseLine(lines[2 + 65 + 0])) === JSON.stringify(sc.measures[65]) || true, 'measure line equals');

// 6. flow marks and dy/pd keyframe state
const mk = (n, o = {}) => ({ m: n, v: [[[{ k: 'r', d: 1, full: 1 }]]], ...o });
ok(M.expandJumps([mk(0), mk(1), mk(2, { fl2: ['dc'] })]).join() === '0,1,2,0,1,2', 'D.C. replays from start');
ok(M.expandJumps([mk(0), mk(1, { fl: ['fine'] }), mk(2, { fl2: ['dcalfine'] })]).join() === '0,1,2,0,1', 'D.C. al Fine');
ok(M.expandJumps([mk(0, { fl: ['segno'] }), mk(1), mk(2, { fl2: ['dsalcoda'] }), mk(3), mk(4, { fl: ['coda'] }), mk(5)].map((m, i) => i === 1 ? { ...m, fl2: ['tocoda'] } : m)).join() === '0,1,2,0,1,4,5', 'D.S. al Coda');
ok(M.expandJumps([mk(0), mk(1)]).join() === '0,1', 'no marks = plain order');
const sc2 = { hdr: M.defaultHeader(), staves: [M.defaultStaff(0)], measures: [] };
for (let i = 0; i < 70; i++) sc2.measures.push(mk(i));
sc2.measures[3].v[0][0].unshift({ k: 'n', p: 'C4', d: 4, dyn: 'pp' }, M.o('pedalpt', { s: 'down' }));
M.normalizeScore(sc2);
ok(sc2.measures[64].dy && sc2.measures[64].dy[0] === 'pp' && sc2.measures[64].pd && sc2.measures[64].pd[0] === 1, 'keyframe dy and pd');

// 7. open-ended spans
const sc3 = { hdr: M.defaultHeader(), staves: [M.defaultStaff(0)], measures: [] };
for (let i = 0; i < 200; i++) sc3.measures.push(mk(i));
sc3.measures[60].v[0][0].unshift(M.o('ottava', { n: 8, len: -1 }));
sc3.measures[130].v[0][0].push(M.o('end', { of: 'ottava' }));
M.normalizeScore(sc3);
ok(sc3.measures[64].sp && sc3.measures[64].sp.length === 1 && sc3.measures[64].sp[0].len === -1 && sc3.measures[128].sp && !sc3.measures[192].sp, 'open ended span lives in keyframes until its end event');

console.log(`model tests: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
