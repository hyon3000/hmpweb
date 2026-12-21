// Quarter-tone / double / triple accidentals: model, pitch maths, editor rule, MIDI bytes (pitch bend), MusicXML, engraver. node tests/accidentals.test.mjs
import path from 'node:path'; import { fileURLToPath } from 'node:url';
import * as M from '../score-model.mjs';
import * as A from '../score-accidentals.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import { scoreToMidi } from '../score-midi.mjs';
import { scoreToXml } from '../score-xml.mjs';
import { GL, cp } from '../score-glyphs.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const dir = path.dirname(fileURLToPath(import.meta.url)); void dir;
const clone = o => JSON.parse(JSON.stringify(o));

// ---- parsing names, storage, old files unchanged
ok(A.qaParse('qs') === 1 && A.qaParse('tqs') === 3 && A.qaParse('qf') === -1 && A.qaParse('tqf') === -3 && A.qaParse('x') === 4 && A.qaParse('bb') === -4 && A.qaParse('###') === 6 && A.qaParse('bbb') === -6 && A.qaParse(5) === null && A.qaParse('zz') === null, 'qaParse names');
{
  const e = { k: 'n', p: 'C4', d: 4 }; A.setHead(e, 0, 2); ok(JSON.stringify(e) === '{"k":"n","p":"C#4","d":4}', 'semitone sharp stays plain (no qa)');
  A.setHead(e, 0, -4); ok(e.p === 'Cbb4' && e.qa === undefined, 'double flat stays plain');
  A.setHead(e, 0, 1); ok(e.p === 'C4' && e.qa === 1, 'half sharp: fallback C4 + qa 1');
  A.setHead(e, 0, 3); ok(e.p === 'C#4' && e.qa === 3, 'three-quarter sharp: fallback C#4');
  A.setHead(e, 0, -3); ok(e.p === 'Cb4' && e.qa === -3, 'three-quarter flat fallback Cb4');
  A.setHead(e, 0, 6); ok(e.p === 'Cx4' && e.qa === 6, 'triple sharp fallback Cx4 + qa');
  A.setHead(e, 0, -6); ok(e.p === 'Cbb4' && e.qa === -6, 'triple flat fallback Cbb4');
  A.setHead(e, 0, 0); ok(JSON.stringify(e) === '{"k":"n","p":"C4","d":4}', 'natural clears qa');
  ok(M.validateEvent({ k: 'n', p: 'C4', qa: 1, d: 4 }, true).length === 0, 'validateEvent accepts qa (old validator sees plain pitch)');
}
// ---- pitch maths on all steps: note + cents/100 == natural + q/2
{
  let bad = 0;
  for (let step = 0; step < 7; step++) for (const q of A.QA_LIST) {
    const nat = 12 * 5 + [0, 2, 4, 5, 7, 9, 11][step], pstr = M.STEPS[step] + '4', b = A.midiBend(pstr, q);
    if (Math.abs(b.note + b.cents / 100 - (nat + q / 2)) > 1e-9 || Math.abs(b.cents) > 50) bad++;
    const e = { k: 'n', p: pstr, d: 4 }; A.setHead(e, 0, q); if (A.qaOf(e, 0) !== q) bad++;
    const t = A.parseText(A.pitchText(e, 0)); if (!t || t.q !== q || t.step !== step) bad++;
  }
  ok(bad === 0, 'pitch maths + text round trip on all steps and signs');
  ok(A.bendOf(50) === 10240 && A.bendOf(-50) === 6144 && A.bendOf(0) === 8192, 'bend values for +-50 cents at +-2 semitones');
  ok(A.stepWhole(0, 1) === 2 && A.stepWhole(2, 1) === 4 && A.stepWhole(4, 1) === 6 && A.stepWhole(6, 1) === 6 && A.stepWhole(1, 1) === 2 && A.stepWhole(-1, 1) === 0 && A.stepWhole(0, -1) === -2, '+/- step through whole signs');
  ok(A.stepFull(0, 1) === 1 && A.stepFull(4, 1) === 6 && A.stepFull(-4, -1) === -6, '*// step by quarter tones skipping 5');
}
// ---- stem rule: flag propagation and clearing
{
  const e = { k: 'c', p: ['C4', 'E4', 'G4'], d: 4 };
  A.setHead(e, 1, 1); ok(e.nd.length === 3 && e.nd.every(n => n.mt === 1) && e.nd[1].qa === 1 && e.nd[0].qa === undefined, 'one quarter-tone head flags every head');
  A.setHead(e, 0, 2); ok(e.nd.every(n => n.mt === 1), 'other head edits keep the flag');
  A.setHead(e, 1, 0); ok(e.nd === undefined || e.nd.every(n => n.mt === undefined && n.qa === undefined), 'removing the last quarter tone clears the flags');
  ok(A.isMtEvent({ k: 'c', p: ['C4', 'E4'], nd: [{}, { qa: -3 }] }) && !A.isMtEvent({ k: 'c', p: ['C4', 'E4'], nd: [{ qa: 6 }, {}] }), 'triple sign is not microtonal, three-quarter is');
  const m = { m: 0, v: [[[{ k: 'c', p: ['C4', 'E4'], nd: [{ mt: 1 }, {}] }, { k: 'c', p: ['C4', 'E4'], nd: [{}, { qa: 1 }] }]]] };
  A.syncMeasure(m); ok(m.v[0][0][0].nd === undefined && m.v[0][0][1].nd.every(n => n.mt === 1), 'syncMeasure repairs stale and missing flags on load');
}
// ---- editor: rule enforced, undo/redo, copy/paste, chord entry, text pitches
{
  const ed = new ScoreEditor(M.emptyScore());
  ed.enterNote('c'); ed.enterNote('e', true); ed.enterNote('g', true);
  const ev = () => ed.M(0).v[0][0][0], ref = [0, 0, 0, 0];
  ed.setHeadAccidental(ref, 1, 1);
  ok(ev().nd.every(n => n.mt === 1) && ev().nd[1].qa === 1, 'editor: one head to half sharp flags the siblings');
  ed.undo(); ok(ev().nd === undefined, 'undo removes qa and flags'); ed.redo(); ok(ev().nd && ev().nd.every(n => n.mt === 1), 'redo restores them');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.copy(); ed.setCursor(0, 0, 0, 1); ed.paste(); const pasted = ed.M(0).v[0][0][1] || ed.M(1)?.v[0][0][0];
  ok(pasted && pasted.nd && pasted.nd.every(n => n.mt === 1) && pasted.nd[1].qa === 1, 'copy/paste keeps qa and flags');
  // adding a head to a microtonal chord inherits the flag; heads stay sorted with nd aligned
  const ed2 = new ScoreEditor(M.emptyScore()); ed2.input.qa = 1; ed2.enterNote('d'); ed2.input.qa = null; ed2.enterNote('b', true, 4);
  const e2 = ed2.M(0).v[0][0][0]; ok(e2.k === 'c' && e2.nd.length === e2.p.length && e2.nd.every(n => n.mt === 1) && e2.nd.filter(n => n.qa === 1).length === 1, 'new head inherits the microtone flag: ' + JSON.stringify(e2));
  ok(ed2.M(0).v[0][0][0].p.length === 2 && M.validateEvent(e2, true).length === 0, 'valid chord after adding a head');
  // keys: + steps natural -> sharp -> double -> triple, - goes back; * quarter step
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.setAccidentalQ(0); ed.select([ed.keyOf(0, 0, 0, 0)]);
  ed.stepAccidental(1); ok(A.qaOf(ev(), 0) === 2, '+ once = sharp'); ed.select([ed.keyOf(0, 0, 0, 0)]); ed.stepAccidental(1); ok(A.qaOf(ev(), 0) === 4, '+ twice = double sharp');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.stepAccidental(1); ok(A.qaOf(ev(), 0) === 6, '+ three times = triple sharp');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.stepAccidental(-1, false); ok(A.qaOf(ev(), 0) === 4, '/ steps down');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.setAccidental(0); ok(ev().nd === undefined || ev().nd.every(n => n.qa === undefined), 'natural (=) clears quarter tones');
  ed.setPitches([0, 0, 0, 0], ['Dqs4', 'G3', 'Etqf4']); ok(JSON.stringify(ev().p) === '["G3","D4","Eb4"]' && A.qaOf(ev(), 1) === 1 && A.qaOf(ev(), 2) === -3 && ev().nd.every(n => n.mt === 1), 'setPitches with text keeps signs and flags');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.transpose(1); ok(M.validateEvent(ev(), true).length === 0 && A.qaOf(ev(), 1) !== undefined, 'transpose keeps a valid chord');
}
// ---- MIDI bytes
const parseSmf = u8 => { // independent SMF parser -> tracks of {t, ch, ty ('on','off','pb','cc','pc'), a, b}
  let p = 14; const trk = [];
  while (p < u8.length) { const len = (u8[p + 4] << 24 | u8[p + 5] << 16 | u8[p + 6] << 8 | u8[p + 7]) >>> 0; let q = p + 8; const end = q + len, ev = []; let t = 0, rs = 0;
    while (q < end) { let d = 0, b; do { b = u8[q++]; d = d << 7 | b & 127; } while (b & 128); t += d; let st = u8[q]; if (st === 0xFF) { const l = u8[q + 2]; q += 3 + l; continue; } if (st === 0xF0) { q += 2 + u8[q + 1]; continue; } if (st & 128) { rs = st; q++; } else st = rs; const hi = st >> 4, ch = st & 15;
      if (hi === 0x9) { const v = u8[q + 1]; ev.push({ t, ch, ty: v ? 'on' : 'off', a: u8[q], b: v }); q += 2; } else if (hi === 0x8) { ev.push({ t, ch, ty: 'off', a: u8[q], b: u8[q + 1] }); q += 2; } else if (hi === 0xE) { ev.push({ t, ch, ty: 'pb', a: u8[q] | u8[q + 1] << 7 }); q += 2; } else if (hi === 0xB) { ev.push({ t, ch, ty: 'cc', a: u8[q], b: u8[q + 1] }); q += 2; } else if (hi === 0xC) { ev.push({ t, ch, ty: 'pc', a: u8[q] }); q += 1; } else q += hi === 0xD ? 1 : 2; }
    trk.push(ev); p = end; }
  return trk.flat().sort((a, b) => a.t - b.t);
};
const mk = (staves, voices, ts = [4, 4]) => { const sc = M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: [{ m: 0, ts, v: voices }] }); return sc; };
const stf = (o = {}) => M.defaultStaff(0, { ch: 0, prog: 24, ...o });
const play = sc => { const u = scoreToMidi(sc.staves, sc.measures, { repeats: false }); return { ev: parseSmf(u), u }; };
{ // 1. plain C4 in voice 1 and half-sharp C4 in voice 2 together
  const sc = mk([stf()], [[[{ k: 'n', p: 'C4', d: 2 }, { k: 'n', p: 'D4', d: 2 }], [{ k: 'n', p: 'C4', qa: 1, d: 2 }, { k: 'n', p: 'C4', d: 2 }]]]);
  const { ev } = play(sc), ons = ev.filter(e => e.ty === 'on' && e.t === 0);
  const plain = ons.find(e => e.ch === 0), micro = ons.find(e => e.ch !== 0);
  ok(ons.length === 2 && plain && micro && plain.ch !== micro.ch, 'plain C4 and half-sharp C4 sound together on two channels');
  ok(plain && plain.a === 60 && micro.a === 60, 'both are note 60');
  const pb = ev.filter(e => e.ty === 'pb' && e.ch === micro.ch), bendAt = pb.find(e => e.t === 0);
  ok(bendAt && bendAt.a === 10240, 'half sharp = +50 cents = 10240 at +-2 semitones: ' + (bendAt && bendAt.a));
  ok(!ev.some(e => e.ty === 'pb' && e.ch === plain.ch), 'the plain note channel is never bent');
  const rpn = ev.filter(e => e.ty === 'cc' && e.ch === micro.ch && e.t === 0).map(e => e.a + ':' + e.b);
  ok(rpn.includes('101:0') && rpn.includes('100:0') && rpn.includes('6:2') && rpn.includes('38:0'), 'RPN 0 bend range +-2 written before the note: ' + rpn);
  ok(ev.some(e => e.ty === 'pc' && e.ch === micro.ch && e.a === 24), 'instrument (program 24) copied to the microtone channel');
  const off = ev.find(e => e.ty === 'off' && e.ch === micro.ch && e.a === 60), after = pb.find(e => e.t >= off.t && e.a === 8192);
  ok(off && after && after.t === off.t, 'bend centred right after the microtone note off');
  const later = ev.filter(e => e.ty === 'on' && e.ch === micro.ch && e.t > off.t); ok(!later.length, 'no later plain note on the bent channel (it is not a staff channel)');
  ok(ev.filter(e => e.ty === 'on' && e.a === 62).length === 1 && ev.find(e => e.ty === 'on' && e.a === 62).ch === 0, 'later non-microtonal notes use the staff channel');
  // restore order check on every pool channel: last pb is centre and each note-on is preceded by its bend
  const chans = new Set(ev.filter(e => e.ty === 'pb').map(e => e.ch)); let okR = true;
  for (const c of chans) { const l = ev.filter(e => e.ty === 'pb' && e.ch === c); if (l[l.length - 1].a !== 8192) okR = false; }
  ok(okR, 'every bent channel ends at the centre');
}
{ // 2. the owner rule in MIDI: chord C4 E4 G4 with one half-flat head -> all three on separate channels with bends 8192 / 8192-ish
  const sc = mk([stf()], [[[{ k: 'c', p: ['C4', 'E4', 'G4'], nd: [{}, { qa: -1 }, {}], d: 4 }]]]);
  const { ev } = play(sc), ons = ev.filter(e => e.ty === 'on');
  ok(ons.length === 3 && new Set(ons.map(e => e.ch)).size === 3 && !ons.some(e => e.ch === 0), 'quarter-tone chord: three notes on three pool channels');
  const bendOf = ch => ev.find(e => e.ty === 'pb' && e.ch === ch && e.t === 0).a;
  const byNote = Object.fromEntries(ons.map(o => [o.a, bendOf(o.ch)]));
  ok(byNote[60] === 8192 && byNote[67] === 8192 && byNote[64] === 6144, 'plain heads of a quarter-tone chord get bend 0 (centre), half flat E gets -50 cents: ' + JSON.stringify(byNote));
  const sc2 = mk([stf()], [[[{ k: 'c', p: ['C4', 'E4', 'G4'], d: 4 }]]]); ok(!play(sc2).ev.some(e => e.ty === 'pb'), 'ordinary chord: no pitch bend at all (unchanged)');
}
{ // 3. exhaustion: 16 microtone heads at once, one staff on channel 0 -> 14 pool channels, the rest rounded
  const ps = [], nd = []; for (let i = 0; i < 16; i++) { ps.push(M.STEPS[i % 7] + (3 + Math.floor(i / 7))); nd.push(i === 0 ? { qa: 1 } : {}); }
  const sc = mk([stf()], [[[{ k: 'c', p: ps, nd, d: 4 }]]]); const u = scoreToMidi(sc.staves, sc.measures, { repeats: false }), ev = parseSmf(u);
  const ons = ev.filter(e => e.ty === 'on'); ok(ons.length === 16, 'all 16 notes still sound'); ok(u.mtRounded === 2, 'two notes rounded when the 14 pool channels are taken: ' + u.mtRounded);
  ok(!ons.some(e => e.ch === 9), 'drum channel never used'); ok(ons.filter(e => e.ch === 0).length === 2, 'rounded notes played normally on the staff channel');
}
{ // 4. tie of a quarter-tone note keeps one channel and one bend
  const sc = mk([stf()], [[[{ k: 'n', p: 'D4', qa: -1, d: 2, tie: 1 }, { k: 'n', p: 'D4', qa: -1, d: 2 }]]]); const { ev } = play(sc), ons = ev.filter(e => e.ty === 'on');
  ok(ons.length === 1 && ev.filter(e => e.ty === 'off').length === 1, 'tied quarter-tone note sounds once');
  ok(ev.find(e => e.ty === 'off').t === 61440, 'tie extends the note to the end');
}
{ // 5. two staves with own channels: microtones avoid both
  const sc = mk([stf(), M.defaultStaff(1, { ch: 1, prog: 40 })], [[[{ k: 'n', p: 'C4', qa: 1, d: 4 }]], [[{ k: 'n', p: 'E4', qa: 3, d: 4 }]]]); const { ev } = play(sc), ons = ev.filter(e => e.ty === 'on');
  ok(ons.length === 2 && ons.every(e => e.ch > 1 && e.ch !== 9) && ons[0].ch !== ons[1].ch, 'channels avoid staff channels and 10');
  const e4 = ons.find(e => e.a === 65); ok(e4 && ev.find(e => e.ty === 'pb' && e.ch === e4.ch && e.t === 0).a === 10240, 'three-quarter sharp E: note F4 (65) + 50 cents');
}
// ---- MusicXML
{
  const sc = mk([stf()], [[[{ k: 'c', p: ['C4', 'E4', 'G4', 'A4'], nd: [{ qa: 1 }, { qa: -3 }, { qa: 6 }, {}], d: 4 }, { k: 'n', p: 'D4', qa: 3, d: 4 }, { k: 'n', p: 'F#4', d: 4 }, { k: 'n', p: 'Bbb4', d: 4 }]]]);
  const xml = [...scoreToXml(sc.hdr, sc.staves, sc.measures)].join('');
  const notes = [...xml.matchAll(/<pitch><step>(\w)<\/step>(?:<alter>([-\d.]+)<\/alter>)?<octave>(\d)<\/octave><\/pitch>[\s\S]*?(?:<accidental>([\w-]+)<\/accidental>)?<(?:time-modification|stem|notations|\/note)/g)];
  ok(xml.includes('<alter>0.5</alter>') && xml.includes('<alter>-1.5</alter>') && xml.includes('<alter>1.5</alter>') && xml.includes('<alter>3</alter>'), 'MusicXML alter values 0.5 / -1.5 / 1.5 / 3');
  for (const n of ['quarter-sharp', 'three-quarters-flat', 'three-quarters-sharp', 'triple-sharp']) ok(xml.includes('<accidental>' + n + '</accidental>'), 'accidental ' + n);
  ok(!/<accidental>sharp<\/accidental>/.test(xml) && xml.includes('<alter>1</alter>') && xml.includes('<alter>-2</alter>'), 'ordinary signs written as before (alter only)');
  void notes;
  // read back: alter + accidental -> q for every value
  let bad = 0; for (const q of A.QA_LIST) { const x = A.xmlAccidental(q), r = A.qaFromXml(A.xmlAlter(q), x); if (r !== q) bad++; }
  ok(bad === 0, 'MusicXML alter/accidental round trip for every sign'); ok(A.qaFromXml('0.3') === null && A.qaFromXml(2, 'sharp-sharp') === 4 && A.qaFromXml(-2, 'flat-flat') === -4, 'odd alter rejected, sharp-sharp / flat-flat read');
}
// ---- engraver
const draw = (staff, ms) => renderSvg(M.normalizeScore({ hdr: M.defaultHeader(), staves: [staff], measures: ms }), { title: false }).svg.replace(/<style>[\s\S]*?<\/style>/, '');
const count = (svg, code) => svg.split(cp(code)).length - 1;
{
  const all = [{ q: 1, g: GL.accQS }, { q: 3, g: GL.accTQS }, { q: -1, g: GL.accQF }, { q: -3, g: GL.accTQF }, { q: 6, g: GL.accTS }, { q: -6, g: GL.accTF }, { q: 4, g: GL.x }, { q: -4, g: GL.bb }, { q: 2, g: GL['#'] }, { q: -2, g: GL.b }];
  for (const { q, g } of all) { const e = { k: 'n', p: 'F4', d: 4 }; A.setHead(e, 0, q); const svg = draw(M.defaultStaff(0), [{ m: 0, v: [[[e]]] }]); ok(count(svg, g) === 1 && !/NaN|undefined/.test(svg), 'glyph for q=' + q); }
  // chord with seconds: every sign appears once, no NaN; seconds displacement keeps working
  const ch = { k: 'c', p: ['C4', 'D4', 'E4', 'F4', 'G4', 'A4'], d: 2 }; [1, 3, -1, -3, 6, -6].forEach((q, k) => A.setHead(ch, k, q));
  const svg = draw(M.defaultStaff(0), [{ m: 0, v: [[[ch]]] }]);
  ok([GL.accQS, GL.accTQS, GL.accQF, GL.accTQF, GL.accTS, GL.accTF].every(g => count(svg, g) === 1) && !/NaN|undefined/.test(svg), 'chord with seconds and all new signs: each glyph once');
  ok(svg.split('#a3a8ae').length - 1 > 0 && !svg.includes('#17898a'), 'the plain heads of a quarter-tone chord get the grey dotted hint (no teal): ' + (svg.split('#a3a8ae').length - 1));
  const ch2 = { k: 'c', p: ['C4', 'E4', 'G4'], d: 2 }; A.setHead(ch2, 1, 1); const s2 = draw(M.defaultStaff(0), [{ m: 0, v: [[[ch2]]] }]);
  ok(!s2.includes('#17898a') && s2.split('#a3a8ae').length - 1 > 0, 'hint: the plain heads of a quarter-tone chord carry the dotted hint');
  // measure memory: same quarter tone twice -> one sign; then natural -> natural sign; a quarter tone in another octave needs its own sign
  const a = { k: 'n', p: 'F4', d: 4 }, b = { k: 'n', p: 'F4', d: 4 }, c = { k: 'n', p: 'F4', d: 4 }, d = { k: 'n', p: 'F5', d: 4 }; A.setHead(a, 0, 1); A.setHead(b, 0, 1); A.setHead(d, 0, 1);
  const svg3 = draw(M.defaultStaff(0), [{ m: 0, v: [[[a, b, c, d]]] }]);
  ok(count(svg3, GL.accQS) === 2 && count(svg3, GL.n) === 1, 'accidental memory: second same quarter tone silent, natural cancels, other octave signed: qs=' + count(svg3, GL.accQS) + ' n=' + count(svg3, GL.n));
  // key signature context: F double sharp in G major needs its sign, and C## in D major
  const f = { k: 'n', p: 'F#4', d: 4 }, f2 = { k: 'n', p: 'Fx4', d: 4 }; const svg4 = draw(M.defaultStaff(0), [{ m: 0, ks: 1, v: [[[f, f2]]] }]);
  ok(count(svg4, GL.x) === 1 && count(svg4, GL['#']) === 1, 'double sharp in a key signature context: x once; key sharp + no repeat for F#');
}
console.log('accidentals tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
