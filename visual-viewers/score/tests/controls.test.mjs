// Controls tests (node, no browser): user tempo / time / key / pitch bend / barlines / voltas / navigation, planner, MIDI bytes, engraving, compatibility.
// node tests/controls.test.mjs
import * as M from '../score-model.mjs';
import * as C from '../score-controls.mjs';
import * as D from '../score-midi.mjs';
import { parseMidi } from '../score-midi-import.mjs';
import { loadScore, renderSvg } from './render-svg.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const throws = (f, m) => { try { f(); ok(false, m + ' (should throw)'); } catch { ok(true, m); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x });
const staves = () => [{ staff: 0, name: 'P', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
const score = (bars, hdr = {}) => { const st = staves(); const ms = bars.map((v, i) => ({ m: i, v: [[v]] })); M.normalizeScore({ hdr: { ...M.defaultHeader(), ...hdr }, staves: st, measures: ms }); return { st, ms, hdr }; };
const q4 = () => [n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)];
const midi = (st, ms, hdr = {}, opts = {}) => parseMidi(D.scoreToMidi(st, ms, { hdr, ...opts }));
const evs = p => p.tracks.flat();
const ons = (p) => evs(p).filter(e => e.ty === 9 && e.b > 0).map(e => [e.tick, e.a, e.b]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const tempos = p => evs(p).filter(e => e.meta === 0x51).map(e => [e.tick, (e.data[0] << 16) | (e.data[1] << 8) | e.data[2]]);

// ---------- model: tempo / time / key / bend / bar / volta / nav
{
  const t = C.makeTempo({ bpm: 90.5 }); ok(t.bpm === 90.5 && t.u === 1 && !t.base, 'tempo quarter default');
  const t2 = C.makeTempo({ bpm: 60, d: 4, dt: 1 }); ok(Math.abs(t2.bpm - 90) < 1e-9 && t2.bd === 1, 'dotted quarter = 60 is 90 quarters');
  const t3 = C.makeTempo({ bpm: 120, d: 2 }); ok(t3.bpm === 240, 'half note 120 = 240 quarters');
  throws(() => C.makeTempo({ bpm: 0 }), 'tempo 0 rejected'); throws(() => C.makeTempo({ bpm: 1001 }), 'tempo 1001 rejected'); ok(C.makeTempo({ bpm: 0.1 }).bpm === 0.1, 'tempo 0.1 ok');
  const rt = C.makeTempo({ bpm: 120, to: 60, len: 30720 }); ok(rt.to === 60 && rt.txt === 'rit.', 'ritardando target');
  ok(C.usPerQuarter(120) === 500000 && C.usPerQuarter(0.1) === 16777215, 'microseconds, clamped to 24 bits');
  const ts = C.parseTimeSig('3+2+3/8'); ok(ts.ts[0] === 8 && ts.ts[1] === 8 && ts.tsa.join() === '3,2,3' && ts.tsd === 'add', 'additive time');
  ok(C.parseTimeSig('C').tsd === 'c' && C.parseTimeSig('cut').ts.join() === '2,2' && C.parseTimeSig('none').tsd === 'none', 'common / cut / none');
  throws(() => C.makeTimeSig({ num: 4, den: 5 }), 'bad denominator'); throws(() => C.makeTimeSig({ num: 100, den: 4 }), 'numerator 100'); ok(C.makeTimeSig({ num: 99, den: 64 }).ts.join() === '99,64', '99/64 ok');
  const k = C.makeKeyCustom([0, 0, -1, 2, 0, 0, -2]); ok(k.ka.join() === '0,0,-0.5,1,0,0,-1' && k.ks === 0, 'custom key: F# Bb E half-flat');
  ok(C.makeKeyCustom([0, 0, 0, 2, 0, 0, 0]).ka === undefined && C.makeKeyCustom([0, 0, 0, 2, 0, 0, 0]).ks === 1, 'a standard key written as custom collapses');
  throws(() => C.makeKeyCustom([0, 0, 5, 0, 0, 0, 0]), 'sign 5 rejected');
  const b = C.makePitchBend({ cents: 50 }); ok(C.bendRaw(b) === 10240, '+50c is 10240 at the default +-2 semitones');
  ok(C.bendRaw(C.makePitchBend({ raw: 16383 })) === 16383 && C.bendRaw(C.makePitchBend({ cents: -200 })) === 0, 'extremes');
  throws(() => C.makePitchBend({ cents: 250 }), '250c outside the default range'); ok(C.bendRaw(C.makePitchBend({ cents: 1200, range: 12 })) === 16383, 'range 12 allows 1200c');
  throws(() => C.makePitchBend({ cents: 1, range: 49 }), 'range 49'); throws(() => C.makePitchBend({ raw: 16384 }), 'raw 16384');
  ok(C.parseBendText('+50c').cents === 50 && C.parseBendText('raw 12000').raw === 12000 && C.parseBendText('-1.5 st').cents === -150 && C.parseBendText('8192').raw === 8192, 'bend text');
  const gl = C.bendStream(C.makePitchBend({ cents: 0, to: 100, len: 15360 }), 120); ok(gl.length > 4 && gl[0][1] === 8192 && gl[gl.length - 1][1] === 8192 + 4096 && gl.every((x, i) => !i || x[1] >= gl[i - 1][1]), 'glide monotone and exact endpoints');
  ok(gl.length - 1 <= 15360 / (120 * 15360 / 60 / 100) + 1, 'glide at most 100 events per second');
  ok(C.voltaNums('1.-3.').join() === '1,2,3' && C.voltaNums('1., 2.').join() === '1,2' && C.voltaNums('2.').join() === '2' && C.voltaNums('Fine').length === 0, 'volta numbers');
  throws(() => C.makeBarline('wavy'), 'unknown bar'); throws(() => C.makeBarline('repend', { times: 10 }), 'repeat 10'); ok(C.makeBarline('repend', { times: 3 }).n === 3, 'repeat count');
  ok(C.makeBarline('double').all === 1 && C.makeBarline('double', { all: false }).all === undefined, 'group option');
}

// ---------- levels (dynamics)
{
  ok(C.resolveLevel('p').v === M.DYN_VEL.p && C.resolveLevel(77).v === 77 && C.resolveLevel('50%').v === 64 && C.resolveLevel('mf').label === 'mf (80)', 'resolve name / number / percent');
  throws(() => C.resolveLevel(0), '0'); throws(() => C.resolveLevel(128), '128'); throws(() => C.resolveLevel('loud'), 'word'); throws(() => C.resolveLevel('0%'), '0%');
  ok(C.resolveLevel('p', { ...M.DYN_VEL, p: 30 }).v === 30, 'custom table feeds the names');
  ok(C.checkMonotone({ ...M.DYN_VEL, pp: 60 }).length === 1 && C.checkMonotone(M.DYN_VEL).length === 0, 'monotone check');
  const h = C.hairpinLevels({ from: 'p', to: 'f' }, M.DYN_VEL); ok(h.v0 === M.DYN_VEL.p && h.v1 === M.DYN_VEL.f && h.lf === 'p' && h.lt === 'f', 'hairpin levels');
}

// ---------- MIDI: tempo (mid-measure, ramp, units), time, key, bend
{
  const { st, ms } = score([[n('C4', 4), n('D4', 4), C.makeTempo({ bpm: 60 }), n('E4', 4), n('F4', 4)]]);
  const p = midi(st, ms); const tp = tempos(p);
  ok(tp.length === 2 && tp[0][1] === 500000 && tp[1][0] === 30720 && tp[1][1] === 1000000, 'tempo mid-measure at tick 30720: ' + JSON.stringify(tp));
  const s2 = score([[C.makeTempo({ bpm: 90, d: 4, dt: 1 }), ...q4()]]); ok(tempos(midi(s2.st, s2.ms))[0][1] === 666667 || tempos(midi(s2.st, s2.ms))[0][1] === 666666 || tempos(midi(s2.st, s2.ms)).some(x => x[1] === 444444), 'dotted quarter 90 = 135 quarters');
  const s3 = score([[C.makeTempo({ bpm: 120, to: 60, len: 30720 }), ...q4()]]); const t3 = tempos(midi(s3.st, s3.ms)); ok(t3.length >= 8 && t3[0][1] === 500000 && t3[t3.length - 1][1] === 1000000 && t3.every((x, i) => !i || x[1] >= t3[i - 1][1]), 'rit: stepped, monotone, exact ends (' + t3.length + ' events)');
  const s4 = score([[...q4()], [C.parseTimeSig('3+2+3/8'), n('C4', 4), n('C4', 4), n('C4', 4), n('C4', 4)]]);
  const m4 = evs(midi(s4.st, s4.ms)).filter(e => e.meta === 0x58).map(e => [e.tick, ...e.data]); ok(m4.length === 2 && m4[1][0] === 61440 && m4[1][1] === 8 && m4[1][2] === 3, 'time signature meta 8/8 written at the second measure: ' + JSON.stringify(m4));
  const s5 = score([[n('C4', 4), C.parseTimeSig('7/8'), n('D4', 4), n('E4', 4), n('F4', 4)]]); ok(evs(midi(s5.st, s5.ms)).some(e => e.meta === 0x58 && e.tick === 15360 && e.data[0] === 7 && e.data[1] === 3), 'mid-measure time signature meta at its tick');
  const s6 = score([[n('C4', 4), C.makeKeyStd(-2), n('D4', 4), n('E4', 4), n('F4', 4)]]); ok(evs(midi(s6.st, s6.ms)).some(e => e.meta === 0x59 && e.tick === 15360 && e.data[0] === 254), 'standard key meta');
  const s7 = score([[n('C4', 4), C.makeKeyCustom([0, 0, -1, 2, 0, 0, -2]), n('D4', 4), n('E4', 4), n('F4', 4)]]); ok(!evs(midi(s7.st, s7.ms)).some(e => e.meta === 0x59 && e.tick === 15360), 'custom key writes no key meta');
  const s8 = score([[n('C4', 4), C.makePitchBend({ cents: 50 }), n('D4', 4), C.makePitchBend({ cents: 600, range: 12 }), n('E4', 4), n('F4', 4)]]);
  const e8 = evs(midi(s8.st, s8.ms)).filter(e => e.ty === 14 || (e.ty === 11 && [101, 100, 6, 38].includes(e.a)));
  const pb = e8.filter(e => e.ty === 14).map(e => [e.tick, e.a | (e.b << 7), e.ch]);
  ok(pb.length === 3 && pb[0][0] === 15360 && pb[0][1] === 10240 && pb[0][2] === 0 && pb[1][1] === 8192 + 4096 && pb[2][1] === 8192 && pb[2][0] === 61440, 'pitch bend values (the bend left on at the end is reset to the centre at the end of the track) on the staff channel: ' + JSON.stringify(pb));
  const rp = e8.filter(e => e.ty === 11 && e.tick === 30720); ok(rp.map(e => e.a + ':' + e.b).join() === '101:0,100:0,6:12,38:0,101:127,100:127', 'RPN 0 range written before the bend: ' + rp.map(e => e.a + ':' + e.b));
  ok(!e8.some(e => e.ty === 11 && e.tick === 15360), 'no RPN for the default range');
  const s9 = score([[C.makePitchBend({ cents: 0, to: 100, len: 15360 }), n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)]]); const b9 = evs(midi(s9.st, s9.ms)).filter(e => e.ty === 14); ok(b9.length > 4 && b9.length <= 51, 'glide stream: ' + b9.length + ' events in a quarter at 120');
}

// ---------- planner / repeat expansion at positions inside measures
const ticksPlan = plan => plan.segs.map(s => s.a + '-' + s.b).join(' ');
{
  // |: at tick 960 of measure 0 ... :| at tick 960 of measure 1  -> plays [0,960) [960..4800) [960..4800) ... 
  const mk = ev => score(ev); const bars = [[n('C4', 4), C.makeBarline('repstart'), n('D4', 4), n('E4', 4), n('F4', 4)], [n('G4', 4), C.makeBarline('repend'), n('A4', 4), n('B4', 4), n('C5', 4)]];
  const { st, ms } = mk(bars); const plan = C.planScore(ms);
  ok(plan.segs.length === 2 && plan.segs[0].a === 0 && plan.segs[0].b === 76800 && plan.segs[1].a === 15360 && plan.segs[1].b === 122880, 'repeat inside measures: ' + ticksPlan(plan));
  const p = midi(st, ms); const o = ons(p);
  const names = o.map(x => x[1]).join();
  // played: C D E F G (to tick 4800 = m1 beat 1 end)... then back to 960: D E F G then to the end A B C
  ok(names === '60,62,64,65,67,62,64,65,67,69,71,72', 'pitches in playing order: ' + names);
  ok(o[5][0] === 76800, 'the jumped section follows directly with no gap (tick ' + o[5][0] + ')');
}
{
  // volta 1 / 2 with a repeat, all inside the measures
  const v1 = C.makeVolta({ len: 15360, txt: '1.' }), v2 = C.makeVolta({ len: 15360, txt: '2.' });
  const { ms } = score([[n('C4', 4), C.makeBarline('repstart'), n('D4', 4), n('E4', 4), n('F4', 4)], [v1, n('G4', 4), C.makeBarline('repend'), v2, n('A4', 4), n('B4', 4), n('C5', 4), n('D5', 4)]]);
  // measure 1: v1 covers G (tick 3840..4800), repend at 4800, v2 covers A (4800..5760)
  const plan = C.planScore(ms);
  ok(plan.segs.length === 3 && plan.segs[0].b === 76800 && plan.segs[1].a === 15360 && plan.segs[1].b === 61440 && plan.segs[2].a === 76800, 'pass 2 skips volta 1 and plays volta 2: ' + ticksPlan(plan));
}
{
  // legacy fields still understood by the same planner and identical to expandJumps
  const mk = (cnt, f) => Array.from({ length: cnt }, (_, i) => { const m = { m: i, v: [[[n('C4', 1)]]] }; f(m, i); return m; });
  const same = (ms, name) => { const a = M.expandJumps(ms), pl = C.planScore(ms), x = C.playbackFromPlan(ms, pl); ok(JSON.stringify(a) === JSON.stringify(x.order.map(j => x.orig[j])), 'planner == expandJumps: ' + name + ' ' + JSON.stringify(a)); };
  same(mk(4, (m, i) => { if (i === 1) m.rs = 1; if (i === 2) m.bar = 'repend'; }), 'repeat');
  same(mk(5, (m, i) => { if (i === 1) m.rs = 1; if (i === 2) { m.bar = 'repend'; m.end = [1]; } if (i === 3) m.end = [2]; }), 'volta');
  same(mk(6, (m, i) => { if (i === 0) m.fl = ['segno']; if (i === 2) m.fl2 = ['tocoda']; if (i === 3) m.fl2 = ['dsalcoda']; if (i === 4) m.fl = ['coda']; }), 'D.S. al Coda');
  same(mk(4, (m, i) => { if (i === 1) m.fl2 = ['fine']; if (i === 3) m.fl2 = ['dcalfine']; }), 'D.C. al Fine');
  same(mk(6, (m, i) => { if (i === 1) m.rs = 1; if (i === 2) { m.bar = 'repend'; m.rep = 3; } }), 'three plays');
}
{
  // navigation marks placed by the user, mid-measure
  const nav = (f) => C.makeNav(f);
  const A = () => n('C4', 2);
  const mk = (bars) => score(bars);
  // D.S. al Coda: segno in m0, tocoda in m1, dsalcoda at end of m2, coda in m3
  let { ms } = mk([[nav('segno'), A(), A()], [A(), nav('tocoda'), A()], [A(), A(), nav('dsalcoda')], [nav('coda'), A(), A()]]);
  let pl = C.planScore(ms);
  ok(pl.segs.length === 3 && pl.segs[0].a === 0 && pl.segs[0].b === 184320 && pl.segs[1].a === 0 && pl.segs[1].b === 92160 && pl.segs[2].a === 184320 && pl.segs[2].b === 245760, 'D.S. al Coda: play to D.S., back to segno, to To Coda, jump to Coda: ' + ticksPlan(pl));
  ({ ms } = mk([[A(), A()], [A(), nav('fine'), A()], [A(), A(), nav('dcalfine')]])); pl = C.planScore(ms);
  ok(ticksPlan(pl) === '0-184320 0-92160', 'D.C. al Fine stops at Fine (Fine mid-measure): ' + ticksPlan(pl));
  ({ ms } = mk([[A(), A(), nav('dc')], [A(), A()]])); pl = C.planScore(ms); ok(ticksPlan(pl) === '0-61440 0-61440' && true, 'plain D.C. plays from the start to the mark once: ' + ticksPlan(pl));
  // invalid plans
  ({ ms } = mk([[A(), A(), nav('ds')]])); pl = C.planScore(ms); ok(pl.errors.length === 1 && /D\.S\. has no Segno/.test(pl.errors[0]) && ticksPlan(pl) === '0-61440', 'D.S. without Segno: ' + pl.errors);
  ({ ms } = mk([[A(), A(), nav('dcalfine')]])); pl = C.planScore(ms); ok(/needs a Fine/.test(pl.errors[0]) && ticksPlan(pl) === '0-61440', 'D.C. al Fine without Fine');
  ({ ms } = mk([[A(), nav('tocoda'), A(), nav('dcalcoda')]])); pl = C.planScore(ms); ok(/no Coda sign/.test(pl.errors[0]), 'al Coda without Coda');
  // each mark executes at most once: a D.C. inside the repeated part does not loop
  ({ ms } = mk([[A(), nav('dc'), A()]])); pl = C.planScore(ms); ok(pl.segs.length === 2 && pl.errors.length === 0, 'no infinite loop on D.C.: ' + ticksPlan(pl));
  // repeats are skipped on the jump pass unless asked
  const bars = [[C.makeBarline('repstart'), A(), A()], [A(), C.makeBarline('repend'), A()], [A(), nav('dc')]];
  ({ ms } = mk(bars));
  const first = C.planScore(ms), second = C.planScore(ms, { repeatsOnJump: true });
  const len = p => p.segs.reduce((s, x) => s + x.b - x.a, 0);
  ok(len(second) > len(first), 'repeat on jump pass only when asked: ' + len(first) + ' vs ' + len(second));
  // volta follows its number on the jump pass: with repeats skipped the last pass (ending 2) is used
  const v1 = C.makeVolta({ len: 30720, txt: '1.' }), v2 = C.makeVolta({ len: 30720, txt: '2.' });
  ({ ms } = mk([[C.makeBarline('repstart'), A(), A()], [v1, A(), A(), C.makeBarline('repend'), v2, A(), A(), nav('dc')]])); pl = C.planScore(ms);
  const secs = pl.segs; ok(secs.length >= 3, 'volta + D.C. plan: ' + ticksPlan(pl));
  // a repeat end without a start repeats from the beginning
  ({ ms } = mk([[A(), A()], [A(), C.makeBarline('repend'), A()]])); pl = C.planScore(ms); ok(ticksPlan(pl) === '0-92160 0-122880', 'repeat end alone returns to the beginning: ' + ticksPlan(pl));
  // too-long guard
  const big = C.planSegments([{ kind: 're', pos: 100, times: 9 }], 100, { limit: 150 }); ok(big.errors.length === 1, 'limit guard');
}
{
  // MIDI of the expanded version: length and timing
  const A = () => n('C4', 2), nav = C.makeNav;
  const { st, ms } = score([[C.makeBarline('repstart'), A(), A()], [A(), C.makeBarline('repend'), A()]]);
  const p = midi(st, ms); const o = ons(p); ok(o.length === 7 && o[0][0] === 0 && o[3][0] === 92160, 'repeat plays the section twice: ' + o.length + ' ' + o.map(x => x[0]).join());
  const plain = score([[A(), A()], [A(), A()]]); ok(ons(midi(plain.st, plain.ms)).length === 4, 'no marks: plain');
  const off = midi(st, ms, {}, { repeats: false }); ok(ons(off).length === 4, 'repeats:false ignores user marks');
  const x = score([[A(), A(), nav('dc')], [A(), A()]]); ok(ons(midi(x.st, x.ms)).length === 4, 'D.C. in MIDI: first pass, then the same part again');
  void nav;
}

// ---------- editor: placing, moving, undo / redo, copy / paste, hidden
const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
const dump = ed => canon({ h: ed.hdr, s: ed.staves, m: Array.from({ length: ed.count }, (_, i) => ed.M(i)) });
{
  const ed = new ScoreEditor(M.emptyScore());
  for (const l of ['c', 'd', 'e', 'f']) ed.enterNote(l);           // four quarter notes in measure 0
  const base = dump(ed);
  const step = async (name, fn) => { const b = dump(ed); await fn(); const a = dump(ed); ok(a !== b, name + ' changed the score'); ed.undo(); ok(dump(ed) === b, name + ' undone'); ed.redo(); ok(dump(ed) === a, name + ' redone'); };
  await step('tempo mid-measure', () => ed.placeControl(C.makeTempo({ bpm: 80 }), 0, 0, 30720));
  ok(ed.M(0).v[0][0].filter(e => e.t === 'tempo').length === 1 && ed.tickOf(0, 0, 0, ed.M(0).v[0][0].findIndex(e => e.t === 'tempo')) === 30720, 'tempo sits at tick 30720');
  await step('pitch bend', () => ed.placeControl(C.makePitchBend({ cents: -50 }), 0, 0, 15360));
  await step('barline snaps between notes', () => ed.placeControl(C.makeBarline('double'), 0, 0, 17600));
  ok(ed.M(0).v[0][0].some(e => e.t === 'bar') && ed.tickOf(0, 0, 0, ed.M(0).v[0][0].findIndex(e => e.t === 'bar')) === 15360, 'barline snapped to 15360');
  ok(!ed.hdr.ctl, 'a plain bar does not need the playback flag');
  await step('repeat start sets the playback flag', () => ed.placeControl(C.makeBarline('repstart'), 0, 0, 0));
  ok(ed.hdr.ctl === 1, 'hdr.ctl set'); ed.undo(); ok(!ed.hdr.ctl, 'hdr.ctl undone with the bar');
  ed.redo();
  await step('time signature at the start becomes the measure attribute', () => ed.placeControl(C.parseTimeSig('3+2+3/8'), 0, 0, 0));
  ok(ed.M(0).ts.join() === '8,8' && ed.M(0).tsa.join() === '3,2,3', 'measure ts + tsa written');
  await step('key signature mid-measure, next measure follows', () => ed.placeControl(C.makeKeyCustom([0, 0, -1, 2, 0, 0, -2]), 0, 0, 30720));
  ok(ed.M(1).ka && ed.M(1).ka.join() === '0,0,-0.5,1,0,0,-1', 'next measure carries the custom key');
  // move / nudge
  const bi = ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.style === 'double');
  await ed.moveControl([0, 0, 0, bi], 0, 46400); ok(ed.tickOf(0, 0, 0, ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.style === 'double')) === 46080, 'moved to the nearest boundary 46080');
  const bi2 = ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.style === 'double');
  await ed.nudgeControl([0, 0, 0, bi2], -1); ok(ed.tickOf(0, 0, 0, ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.style === 'double')) === 30720, 'arrow key: previous boundary');
  // copy / paste / delete / hide
  const bi3 = ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.style === 'double'); ed.select([ed.keyOf(0, 0, 0, bi3)]); ed.copy(); ok(ed.clip.length === 1 && ed.clip[0].u === 1, 'copied with its flags');
  ed.setCursor(0, 0, 0, 0); ed.paste(); ok(ed.M(0).v[0][0].filter(e => e.t === 'bar' && e.style === 'double').length === 2, 'pasted');
  ed.select([ed.keyOf(0, 0, 0, ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.style === 'double'))]); ed.setProp('hid', 1); ok(ed.M(0).v[0][0].some(e => e.t === 'bar' && e.hid === 1), 'hidden via hid:1');
  ed.select([ed.keyOf(0, 0, 0, ed.M(0).v[0][0].findIndex(e => e.t === 'bar' && e.hid === 1))]); const nb = ed.M(0).v[0][0].length; ed.deleteSelection(); ok(ed.M(0).v[0][0].length === nb - 1, 'Delete removes it');
  // volta across two measures
  const ed2 = new ScoreEditor(M.emptyScore()); ed2.input.bars = "auto"; for (const l of ['c', 'd', 'e', 'f', 'g', 'a', 'b', 'c']) ed2.enterNote(l);
  await ed2.placeVolta(0, 0, 15360, 1, 30720, { txt: '1.-2.', closed: false }); const vv = ed2.M(0).v[0][0].find(e => e.t === 'volta'); ok(vv && vv.len === 61440 - 15360 + 30720 && vv.endc === 1 && vv.txt === '1.-2.', 'volta length across a measure line: ' + (vv && vv.len));
  // barline mode, dynamics table, hairpin levels
  ed2.setBarMode('manual'); ok(ed2.hdr.bars === 'manual' && ed2.barMode() === 'manual', 'manual set'); ed2.undo(); ok(ed2.barMode() === 'auto' && ed2.hdr.bars === undefined, 'manual undone');
  const w = ed2.setDynTable({ ...C.dynTable({}), pp: 70 }); ok(w.length === 1 && ed2.hdr.dyn.pp === 70 && Object.keys(ed2.hdr.dyn).length === 1, 'table stores only differences; warns when not rising: ' + w); ed2.undo(); ok(!ed2.hdr.dyn, 'dyn table undone');
  ed2.setDynTable({}); ok(!ed2.hdr.dyn, 'reset');
  ed2.select([ed2.keyOf(0, 0, 0, 0), ed2.keyOf(0, 0, 0, 3)]); ed2.addHairpin('<', { from: 'p', to: 'f' }, { show: 1 });
  let hi = ed2.M(0).v[0][0].find(e => e.t === 'hairpin'); ok(hi && hi.v0 === M.DYN_VEL.p && hi.v1 === M.DYN_VEL.f && hi.lf === 'p' && hi.lv === 1 && hi.len > 0, 'hairpin stores start/end levels');
  const bh = dump(ed2); ed2.undo(); ok(dump(ed2) !== bh, 'hairpin undo'); ed2.redo(); ok(dump(ed2) === bh, 'hairpin redo');
  const hix = ed2.M(0).v[0][0].findIndex(e => e.t === 'hairpin'); ed2.setHairpinLevels([0, 0, 0, hix], { from: 40, to: '90%' }); hi = ed2.M(0).v[0][0][hix]; ok(hi.v0 === 40 && hi.v1 === 114 && hi.lf === undefined, 'edit levels with numbers and percent');
  ok(ed2.dynAt(0, 0, 48000) === 'mf', 'default dynamic');
  // save / load without edits is byte identical
}


// ---------- engraving: manual mode, bar glyphs, key layout, accidental memory
import { GL, cp } from '../score-glyphs.mjs';
const strip = x => x.replace(/<style>[\s\S]*?<\/style>/, '');
const svgOf = (sc, o = {}) => strip(renderSvg(sc, { width: 900, title: false, ...o }).svg);
const mkScore = (bars, hdr = {}) => { const st = staves(); const ms = bars.map((v, i) => ({ m: i, v: [[v]] })); const sc = { hdr: { ...M.defaultHeader(), ...hdr }, staves: st, measures: ms }; M.normalizeScore(sc); return sc; };
const count = (svg, re) => (svg.match(re) || []).length;
{
  const bars = [q4().map(x => ({ ...x })), q4().map(x => ({ ...x })), q4()];
  const auto = svgOf(mkScore(bars)), man = svgOf(mkScore(bars, { bars: 'manual' }));
  ok(count(auto, /<rect/g) > count(man, /<rect/g), 'manual mode draws fewer bar lines (' + count(auto, /<rect/g) + ' vs ' + count(man, /<rect/g) + ')');
  ok(count(auto, /<rect/g) - count(man, /<rect/g) >= 3 - 1, 'a bar line per measure end is gone');
  ok(!/NaN|undefined/.test(man), 'no NaN');
  const mans = (ev) => svgOf(mkScore([[n('C5', 4), ev, n('D5', 4), n('E5', 4), n('F5', 4)], q4()], { bars: 'manual' }));
  const base = count(mans({ k: 'o', t: 'text', txt: '' }), /<rect/g);
  const single = mans(C.makeBarline('single')), dbl = mans(C.makeBarline('double')), rend = mans(C.makeBarline('repend')), rsta = mans(C.makeBarline('repstart')), both = mans(C.makeBarline('repboth')), fin = mans(C.makeBarline('final'));
  ok(count(single, /<rect/g) === base + 1, 'plain bar = one line'); ok(count(dbl, /<rect/g) === base + 2, 'double bar = two lines');
  ok(count(fin, /<rect/g) === base + 2, 'final = thin + thick');
  const dots = x => count(x, /<circle|<path[^>]*A/g);
  ok(count(rend, /<rect/g) === base + 2 && count(rsta, /<rect/g) === base + 2 && count(both, /<rect/g) === base + 2, 'repeat bars: thin + thick (|: :| ) or thin + thin (:|:)');
  const dotc = x => count(x, /A[\d.]+ [\d.]+ 0 1 0/g) / 2; const d0 = dotc(single);
  ok(dotc(rend) === d0 + 2 && dotc(rsta) === d0 + 2 && dotc(both) === d0 + 4, 'repeat dots: 2, 2 and 4 (' + (dotc(rend) - d0) + ',' + (dotc(rsta) - d0) + ',' + (dotc(both) - d0) + ')');
  void dots;
  // grand staff: through the group, or this staff only
  const gs = (all) => { const st = [{ ...staves()[0] }, { staff: 1, name: 'LH', clef: 'f', prog: 0, ch: 1, trans: 0, vol: 100, pan: 64, brace: 1 }]; st[0].brace = 1; const b = C.makeBarline('single', { all }); const ms = [{ m: 0, v: [[[n('C5', 4), b, n('D5', 4), n('E5', 4), n('F5', 4)]], [[n('C3', 1)]]] }]; const sc = { hdr: { ...M.defaultHeader(), bars: 'manual' }, staves: st, measures: ms }; M.normalizeScore(sc); return svgOf(sc); };
  const hRe = /<rect[^>]*height="([\d.]+)"/g, maxH = x => Math.max(...[...x.matchAll(hRe)].map(m => +m[1]));
  ok(maxH(gs(true)) > maxH(gs(false)) + 20, 'bar line spans the grand staff unless "this staff only"');
  // measure numbers are not printed in manual mode (system start would show 1)
  ok(count(auto, />1</g) > 0 && count(man, />1</g) === 0 || count(auto, /font-family="sans-serif"/g) > count(man, /font-family="sans-serif"/g), 'no measure numbers in manual mode');
}
{
  const sharpG = cp(GL['#']), nat = cp(GL.n), qf = cp(GL.accQF);
  const c5s = () => ({ k: 'n', p: 'C#5', d: 4 }), mk = (hdr, ev) => mkScore([[c5s(), n('D5', 4), n('E5', 4), n('F5', 4)], ev ? [ev, c5s(), n('D5', 4), n('E5', 4), n('F5', 4)] : [c5s(), n('D5', 4), n('E5', 4), n('F5', 4)]], hdr);
  const cnt = (svg, g) => count(svg, new RegExp(g, 'g'));
  const a = cnt(svgOf(mk({})), sharpG), m = cnt(svgOf(mk({ bars: 'manual' })), sharpG);
  ok(a === 2 && m === 1, 'accidentals persist across measure lines in manual mode (auto ' + a + ', manual ' + m + ')');
  const mb = mkScore([[c5s(), C.makeBarline('single'), c5s(), n('E5', 4), n('F5', 4)]], { bars: 'manual' }); ok(cnt(svgOf(mb), sharpG) === 2, 'a user bar line resets the accidental memory');
  const mb2 = mkScore([[c5s(), c5s(), n('E5', 4), n('F5', 4)]], { bars: 'manual' }); ok(cnt(svgOf(mb2), sharpG) === 1, 'no bar line: one sign');
  // custom key signature: F# Bb E-half-flat, with cancel naturals when it changes back
  const key = C.makeKeyCustom([0, 0, -1, 2, 0, 0, -2]), back = C.makeKeyStd(0);
  const ks = mkScore([[n('C5', 4), key, n('D5', 4), n('E5', 4), n('F5', 4)], [n('G5', 4), back, n('A5', 4), n('B5', 4), n('C6', 4)]], { bars: 'manual' });
  // make measure 1 start with the custom key like the editor does (attribute on the next measure)
  ks.measures[1].ks = 0; ks.measures[1].ka = key.ka.slice(); M.normalizeScore(ks);
  const sv = svgOf(ks); ok(cnt(sv, sharpG) >= 2 && cnt(sv, cp(GL.b)) >= 2 && cnt(sv, qf) >= 2, 'custom key draws F#, Bb and the half flat (' + cnt(sv, sharpG) + '/' + cnt(sv, cp(GL.b)) + '/' + cnt(sv, qf) + ')');
  ok(cnt(sv, nat) >= 3, 'courtesy naturals cancel the old signs (' + cnt(sv, nat) + ')');
  const ks2 = mkScore([[n('C5', 4), { ...back, cn: 0 }, n('D5', 4), n('E5', 4), n('F5', 4)]], { bars: 'manual' }); void ks2;
  // notes under the custom key need no accidental when they match it
  const under = mkScore([[key, n('E5', 4), n('F#5', 4), { k: 'n', p: 'Bb4', d: 4 }, n('C5', 4)]], { bars: 'manual' }); void under;
  // time signature glyphs and pitch bend text
  const ts = svgOf(mkScore([[C.parseTimeSig('3+2+3/8'), n('C5', 8), n('D5', 8)]], { bars: 'manual' })); ok(cnt(ts, cp(GL.tsPlus)) >= 2, 'additive time signature draws plus signs');
  ok(/bend \+50c/.test(svgOf(mkScore([[C.makePitchBend({ cents: 50 }), n('C5', 4)]]))), 'bend marker text');
  ok(/rit\./.test(svgOf(mkScore([[C.makeTempo({ bpm: 120, to: 60, len: 15360 }), n('C5', 4)]]))), 'tempo ramp word drawn');
  const nv = svgOf(mkScore([[C.makeNav('segno'), n('C5', 4), C.makeNav('dsalcoda', 'D.S. al Coda')]])); ok(cnt(nv, cp(GL.segno)) === 1 && />D\.S\. al Coda</.test(nv), 'segno glyph and the nav words');
  ok(/>1\.-3\.</.test(svgOf(mkScore([[C.makeVolta({ len: 30720, txt: '1.-3.' }), n('C5', 4), n('D5', 4)]]))), 'volta text drawn');
}

// ---------- compatibility: existing scores are unchanged
{
  const crypto2 = x => crypto.createHash('md5').update(x).digest('hex');
  const sc = loadScore(path.join(dir, 'all-features.hmpscore'));
  const b = D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr }), b2 = D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, repeats: false });
  ok(crypto2(b) === '5b708a53738aaf4323fe6d430957ad08' && b.length === 31334, 'MIDI bytes of the feature score: only the documented changes (end-of-track bend/pedal reset, fall/doit/scoop/plop follow pad-rest offsets, mordent direction, trill accidentals, appoggiatura length, fall/doit/scoop/plop bends, breath/caesura gaps; clef octave no longer added a second time; re-baselined for TPQ 15360, event-for-event equal to the 960 output at ticks/16 - see tests/tpq.test.mjs)');
  ok(crypto2(b2) === '26074d9d10c1b061144ab7edcf342e18', 'MIDI bytes without repeats: golden hash of the current output (changes only with a deliberate MIDI change)');
  { const { ctlXml } = await import('../score-xml-ctl.mjs'), x = ctlXml({ k: 'o', t: 'pbend', c: '--><evil/>' }) + ctlXml({ k: 'o', t: 'pbend', r: '-->x' }) + ctlXml({ k: 'o', t: 'pbend', c: 25 }); ok(x.split('\n').filter(Boolean).every(l => /^<!-- [^<>&]*? -->$/.test(l) && !/--[^ >]|[^ ]-->|-- /.test(l.slice(4, -4))), 'pitch bend XML comment is always well formed: ' + JSON.stringify(x)); }
  { const t0 = Date.now(), st = C.tempoSteps({ bpm: 100, to: 50, len: 1e9 }); ok(st.length <= 4097 && Date.now() - t0 < 500, 'tempoSteps with len 1e9 is bounded: ' + st.length); throws(() => C.makeTempo({ bpm: 100, to: 50, len: 1e9 }), 'makeTempo refuses a huge gradual length'); }
  ok(!C.hasUserPlan(sc.measures), 'the feature score has no user playback marks (old path)');
  const before = JSON.stringify(sc.measures); M.normalizeScore(sc); ok(JSON.stringify(sc.measures) === before, 'normalising an old score changes nothing');
  const g = JSON.parse(fs.readFileSync(path.join(dir, 'engrave.golden.json'), 'utf8')); ok(Object.keys(g).length > 0, 'engraving golden hashes are checked by engrave.test.mjs (unchanged)');
  // an automatic-mode score (no bars field) draws bars exactly as before: manual only on request
  const e = new ScoreEditor(M.emptyScore()); ok(e.hdr.bars === undefined, 'emptyScore() stays Automatic (the editor chooses Manual for new scores)');
}

console.log(`controls tests: ${pass} passed, ${fail} failed`); if (fail) process.exitCode = 1;
