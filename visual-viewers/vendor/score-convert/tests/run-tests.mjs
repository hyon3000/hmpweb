// Node test runner for the score converter module: `node run-tests.mjs`. Needs Node 20+ (DecompressionStream, global ReadableStream).
globalThis.HMP_SCORE_DEBUG = false;
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { convertLines } from '../gpl/convert.js';
import { exportLines } from '../gpl/export.js';
const dir = path.dirname(fileURLToPath(import.meta.url));
const rd = n => new Uint8Array(fs.readFileSync(path.join(dir, n)));
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async g => { const a = []; for await (const l of g) a.push(l); return a; };
const J = lines => lines.map(l => JSON.parse(l));
const notesOf = (lines, staff) => J(lines).filter(o => o.m !== undefined).flatMap(m => m.v[staff].flat().filter(e => e.k === 'n' || e.k === 'c').map(e => [e.k === 'n' ? e.p : e.p.join('+'), e.d, e.dt || 0, e.tie || 0]));
const streamOf = (u8, n) => new ReadableStream({ start(c) { for (let p = 0; p < u8.length; p += n) c.enqueue(u8.slice(p, p + n)); c.close(); } });

async function errOf(bytes, ext) { try { await all(convertLines(bytes, ext)); return null; } catch (e) { return e.friendly || e.message; } }
// 1. nwctxt
const nw = await all(convertLines(rd('melody.nwctxt'), 'nwctxt'));
const nwj = J(nw);
ok(nwj[0].hmpscore === 2 && nwj[0].staves === 2 && nwj[0].measures === 3 && nwj[0].title === 'Little Test Tune', 'nwctxt header');
ok(nwj[1].name === 'Melody' && nwj[1].prog === 73 && nwj[1].clef === 'g' && nwj[2].clef === 'f', 'nwctxt staff lines');
const n0 = notesOf(nw, 0).map(x => x.join(':')).join(' ');
ok(n0 === 'G4:4:0:0 B4:4:0:0 D5:2:0:1 D5:2:1:0 E#5:4:0:0 F#5:8:0:0 E5:8:0:0 D5+B4+F#5:2:0:0'.replace('D5+B4+F#5', 'F#5+D5+B4'), 'nwctxt staff 1 notes: ' + n0);
const m0 = nwj[3];
ok(m0.ks === 1 && m0.ts[0] === 4 && m0.tmp === 96 && m0.v[0][0][0].ly === 'Hel-' && m0.v[0][0][0].dyn === 'mf', 'nwctxt state, lyric, dynamic');
ok(nwj[1].brace === 1 && nwj[5].v[0][0][0].sl === 1 && nwj[5].v[0][0][1].sl === -1, 'nwctxt brace and slur');
ok(nwj[4].bar === 'double' && nwj[5].bar === 'final' && nwj[5].rs === 1, 'nwctxt barlines');
ok(JSON.stringify(nwj[5].v[1][0][0].tp) === '[3,2]', 'nwctxt triplet');
ok(nwj[3].v[1][0][0].k === 'c' && nwj[3].v[1][0][0].p.length === 3, 'nwctxt chord on bass staff');

// 2. MusicXML (plain, mxl, stream)
const xm = await all(convertLines(rd('melody.musicxml'), 'musicxml'));
const xj = J(xm);
ok(xj[0].staves === 3 && xj[0].measures === 3, 'xml header');
ok(notesOf(xm, 0).map(x => x.join(':')).join(' ') === 'G4:4:0:0 B4:4:0:0 D5:2:0:1 D5:2:1:0 F#5:4:0:0', 'xml staff 1 notes');
ok(xj[4].v[1][0][0].k === 'c' && xj[4].v[2][0][0].p === 'G2', 'xml piano two staves + chord');
ok(xj[4].tmp === 96 && xj[4].v[0][0][0].ly === 'Hel-', 'xml tempo and lyric');
const mx = await all(convertLines(rd('melody.mxl'), 'mxl'));
ok(JSON.stringify(mx) === JSON.stringify(xm), 'mxl equals musicxml');
const xs = await all(convertLines(streamOf(rd('melody.musicxml'), 7), 'xml'));
ok(JSON.stringify(xs) === JSON.stringify(xm), 'xml via 7-byte stream chunks');
const ns = await all(convertLines(streamOf(rd('melody.nwctxt'), 5), 'nwctxt'));
ok(JSON.stringify(ns) === JSON.stringify(nw), 'nwctxt via 5-byte stream chunks');
const ms = await all(convertLines(streamOf(rd('melody.mxl'), 50), 'mxl'));
ok(JSON.stringify(ms) === JSON.stringify(xm), 'mxl via stream');
const tw = await all(convertLines(new TextEncoder().encode('<score-timewise version="3.1"><part-list><score-part id="A"><part-name>X</part-name></score-part></part-list><measure number="1"><part id="A"><attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></part></measure><measure number="2"><part id="A"><note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></part></measure></score-timewise>'), 'xml'));
ok(notesOf(tw, 0).map(x => x[0]).join() === 'C4,D4', 'timewise MusicXML');

// 3. forced disk spill gives identical output
globalThis.HMP_SCORE_SPILL_LIMIT = 200;
ok(JSON.stringify(await all(convertLines(rd('melody.nwctxt'), 'nwctxt'))) === JSON.stringify(nw), 'disk spill path identical');
globalThis.HMP_SCORE_SPILL_LIMIT = 0;

// 4. round trips
const nwBack = await all(exportLines(nw, 'nwctxt'));
const nw2 = await all(convertLines(new TextEncoder().encode(nwBack.join('\n')), 'nwctxt'));
ok(JSON.stringify(notesOf(nw2, 0)) === JSON.stringify(notesOf(nw, 0)) && JSON.stringify(notesOf(nw2, 1)) === JSON.stringify(notesOf(nw, 1)), 'nwctxt -> hmpscore -> nwctxt -> hmpscore notes equal');
ok(nw2.some(l => l.includes('"ly":"Hel-"')) && nw2.some(l => l.includes('"dyn":"mf"')), 'round trip keeps lyric and dynamic');
const xmlBack = await all(exportLines(nw, 'musicxml'));
const nw3 = await all(convertLines(new TextEncoder().encode(xmlBack.join('\n')), 'musicxml'));
ok(JSON.stringify(notesOf(nw3, 0)) === JSON.stringify(notesOf(nw, 0)) && JSON.stringify(notesOf(nw3, 1)) === JSON.stringify(notesOf(nw, 1)), 'hmpscore -> MusicXML -> hmpscore notes equal');
ok(J(nw3)[3].ks === 1 && J(nw3)[3].tmp === 96, 'MusicXML round trip keeps key and tempo');
const xmlBack2 = await all(exportLines(xm, 'musicxml'));
ok((await all(convertLines(new TextEncoder().encode(xmlBack2.join('\n')), 'musicxml'))).length === xm.length, 'xml source -> export -> import same size');

ok(nw2.some(l => l.includes('"sl":1')) && nw2.some(l => l.includes('"sl":-1')), 'round trip keeps slurs');
ok(nw3.some(l => l.includes('"sl":1')), 'MusicXML round trip keeps slurs');
const rp = await all(convertLines(new TextEncoder().encode('!NoteWorthyComposer(2.75)\n|AddStaff|Name:"A"\n|Bar|Style:MasterRepeatOpen\n|Note|Dur:Whole|Pos:0\n|Bar|Style:MasterRepeatClose|Repeat:3\n'), 'nwctxt'));
ok(JSON.parse(rp.at(-1)).bar === 'repend' && JSON.parse(rp.at(-1)).rep === 3 && JSON.parse(rp.at(-1)).rs === 1, 'repeat open/close with count');

// 4b. rich nwctxt: every object maps to model kinds, and survives nwctxt -> hmpscore -> nwctxt -> hmpscore
const rich = await all(convertLines(rd('rich.nwctxt'), 'nwctxt'));
const rj = J(rich);
const evsOf = (j, st = 0) => j.filter(o => o.m !== undefined).flatMap(m => m.v[st].flat(2));
const re = evsOf(rj);
ok(rj[0].hmpscore === 2 && rj[0].copyright2 === 'C2' && rj[0].comments === 'hello' && rj[0].page.numstart === 3 && rj[0].fonts.StaffItalic.i === 1, 'rich: song info, page setup, fonts');
ok(rj[1].abbr === 'Vln.' && rj[1].join === 'bracket' && rj[1].bt === 14 && rj[1].layer === 'Layer1' && rj[1].bank === 0 && rj[1].dynvel.length === 8 && rj[1].ch === 2 && rj[1].clef === 'g-8', 'rich: staff properties and instrument, clef octave');
ok(rj[2].kind === 'perc' && rj[2].ch === 9, 'rich: percussion staff');
const m0r = rj[3];
ok(m0r.kt === 'G' && m0r.tsd === 'c' && m0r.tmp === 126 && m0r.tmpt === 'Andante' && m0r.bar === 'dashed', 'rich: tonic, common time, dotted tempo with text, dashed bar');
ok(re.some(e => e.k === 'o' && e.t === 'flow' && e.f === 'segno') && re.some(e => e.t === 'flow' && e.f === 'dcalcoda'), 'rich: flow marks');
ok(re.some(e => e.k === 'x' && e.txt === 'dolce' && e.pos === 'b' && e.font === 'StaffItalic'), 'rich: text with font and position');
ok(re.some(e => e.hd === 'x') && re.some(e => e.st === 'd' && e.bs === 's') && re.some(e => e.hp === '<') && re.some(e => e.ar && e.ar.includes('fer')) && re.some(e => e.ar && e.ar.includes('acc') && e.sld === 'u'), 'rich: notehead, stem, beam, hairpin, articulations, slur direction');
ok(re.filter(e => e.tg).map(e => e.tg).join('') === 'sme' && re.some(e => e.gr === 1), 'rich: triplet roles and grace');
ok(evsOf(rj).some(e => e.k === 'o' && e.t === 'tempo' && e.var === 'rit') && re.some(e => e.t === 'pedalpt') && re.some(e => e.t === 'mpc' && e.cc === 7 && e.val === 100) && re.some(e => e.t === 'pstyle') && re.some(e => e.t === 'expr' && e.style === 'dynvar'), 'rich: tempo variance, pedal, mpc, performance style, dynamic variance');
ok(re.some(e => e.t === 'unk' && /FutureObject/.test(e.raw)), 'rich: unknown object preserved');
ok(rj[4].v[0].length === 2 && rj[4].v[0][1].some(e => e.k === 'n'), 'rich: second voice from Dur2/Pos2');
ok(rj[4].bar === 'repend' && rj[4].rep === 3, 'rich: repeat count');
ok(rj[3].kf === 1 && rj[3].ka === undefined, 'rich: standard key has no explicit alterations');
const richBack = await all(exportLines(rich, 'nwctxt'));
const rich2 = await all(convertLines(new TextEncoder().encode(richBack.join('\n')), 'nwctxt'));
const r2 = J(rich2), re2 = evsOf(r2);
const sig = (evs, k) => JSON.stringify(evs.filter(e => e.k === 'n' || e.k === 'c').map(e => [e.p, e.d, e.dt || 0, e.tp || 0, e.gr || 0, e[k] || 0]));
ok(sig(re2, 'hd') === sig(re, 'hd'), 'rich round trip: notes, durations, tuplets, grace, noteheads equal');
ok(sig(re2, 'st') === sig(re, 'st') && sig(re2, 'bs') === sig(re, 'bs') && sig(re2, 'sld') === sig(re, 'sld'), 'rich round trip: stems, beams, slur directions');
ok(r2[1].abbr === 'Vln.' && r2[1].join === 'bracket' && r2[1].clef === 'g-8' && r2[3].kt === 'G' && r2[3].tsd === 'c' && r2[3].bar === 'dashed' && r2[3].tmp === 126, 'rich round trip: staff meta, key, time, tempo, bar');
ok(re2.some(e => e.t === 'flow' && e.f === 'segno') && re2.some(e => e.t === 'pedalpt') && re2.some(e => e.t === 'mpc') && re2.some(e => e.t === 'unk') && re2.some(e => e.k === 'x' && e.txt === 'dolce'), 'rich round trip: objects');
ok(r2[0].page.numstart === 3 && r2[0].copyright2 === 'C2' && r2[0].fonts.StaffItalic.face === 'Times New Roman', 'rich round trip: page, copyright, fonts');
ok(r2[4].v[0].length === 2, 'rich round trip: voice 2');

// 4b2. round trips for slurs per voice, voice 2 over a voice-1 rest (RestChord), diminuendo, lyric alignment, Ending text
{
  const txt = ['!NoteWorthyComposer(2.75)', '|SongInfo|Title:"RT"|', '|AddStaff|Name:"A"|', '|StaffInstrument|Name:"P"|Patch:0|Trans:0|', '|Lyrics|Placement:Bottom|Align:Standard Rules|Offset:0|', '|Lyric1|Text:"a b c d"|',
    '|Clef|Type:Treble|', '|TimeSig|Signature:4/4|',
    '|Note|Dur:4th,Slur|Pos:0|Dur2:4th,Slur|Pos2:-4|Opts:Diminuendo=Begin', '|Note|Dur:4th,Slur|Pos:1|Dur2:4th,Slur|Pos2:-3', '|Note|Dur:4th|Pos:2|Dur2:4th|Pos2:-2|Opts:Diminuendo=End', '|RestChord|Dur:4th|Dur2:4th|Pos2:-5', '|Bar|',
    '|Ending|Endings:1,2|Text:"First time"|', '|Note|Dur:Whole|Pos:0', '|Bar|Style:SectionClose'].join('\n');
  const a = J(await all(convertLines(new TextEncoder().encode(txt), 'nwctxt')));
  const evs = j => j.filter(o => o.m !== undefined).flatMap(m => m.v[0].flatMap((vo, vi) => vo.map(e => ({ ...e, vi }))));
  const e1 = evs(a);
  ok(e1.filter(e => e.vi === 1 && e.sl === 1).length === 1 && e1.filter(e => e.vi === 1 && e.sl === -1).length === 1, 'import: voice 2 slur kept (not flattened to voice 1)');
  ok(a.find(o => o.m === 1).end && a.find(o => o.m === 1).endt === 'First time', 'import: Ending text read');
  const back = await all(exportLines(a.map(o => JSON.stringify(o)), 'nwctxt'));
  const b = J(await all(convertLines(new TextEncoder().encode(back.join('\n')), 'nwctxt')));
  const sg = j => JSON.stringify(evs(j).map(e => [e.vi, e.k, e.p, e.d, e.sl || 0, e.hp || 0]));
  ok(sg(a) === sg(b), 'round trip: voices, slurs of both voices, hairpin ends: ' + sg(b));
  ok(back.some(l => /^\|Lyrics\|.*Align:Standard Rules/.test(l)) && back.some(l => /^\|RestChord\|/.test(l)) && back.some(l => /Diminuendo=End/.test(l)) && back.some(l => /\|Text:"First time"/.test(l)), 'export: Lyrics line, RestChord, Diminuendo=End, Ending text');
  ok(b.find(o => o.m === 1).endt === 'First time' && J(await all(convertLines(new TextEncoder().encode(back.join('\n')), 'nwctxt')))[1].lyalign === 'Standard Rules', 'round trip: Ending text and lyric alignment');
}

// 4c. rich MusicXML
const rx = await all(convertLines(rd('rich.musicxml'), 'musicxml'));
const rxj = J(rx), rxe = evsOf(rxj);
ok(rxj[0].arranger === 'Arr' || rxj[0].title === 'Rich XML', 'xml rich: header');
ok(rxj[1].abbr === 'Cl.' && rxj[1].prog === 71 && rxj[1].ch === 2 && rxj[1].clef === 'g-8' && rxj[1].tw && rxj[1].tw.dia === -1 && rxj[1].trans === -2 && rxj[1].vol === 102, 'xml rich: staff abbreviation, midi, clef octave, transposition');
ok(rxj[2].clef === 'tab' && rxj[2].tab && rxj[2].tab.strings.join() === 'E2,A2' && rxj[2].lines === 6, 'xml rich: tab staff');
ok(rxj[3].km === 'minor' && rxj[3].tsd === 'c' && rxj[3].sb === 1 && rxj[4].bar === 'dashed', 'xml rich: mode, common time, system break, dashed bar');
ok(rxe.some(e => e.t === 'rehearsal' && e.txt === 'A') && rxe.some(e => e.t === 'hairpin' && e.len === -1) && rxe.some(e => e.t === 'ottava' && e.n === 8 && e.len === -1) && rxe.some(e => e.t === 'end' && e.of === 'ottava') && rxe.some(e => e.t === 'chord' && e.s === 'Cm7/Eb'), 'xml rich: rehearsal, wedge, octave shift, chord symbol');
ok(rxe.some(e => e.hd === 'x' && e.st === 'd' && e.ar && e.ar.includes('trill') && e.ar.includes('fer')) && rxe.some(e => e.cue === 1 && e.fg && e.fg[0] === '3' && e.str === 2 && e.fret === 5) && rxe.some(e => e.gr === 1 && e.gt === 'acc'), 'xml rich: notehead, stem, ornaments, cue, fingering/string/fret, grace type');
ok(rxe.some(e => e.t === 'flow' && e.f === 'segno') && rxe.some(e => e.t === 'flow' && e.f === 'ds'), 'xml rich: flow');
ok(rxj[3].sp === undefined && rxj[3].kf === 1, 'xml rich: keyframe state present');
const rxBack = await all(exportLines(rx, 'musicxml'));
const rx2 = await all(convertLines(new TextEncoder().encode(rxBack.join('\n')), 'musicxml'));
const rx2e = evsOf(J(rx2));
ok(rx2e.some(e => e.hd === 'x') && rx2e.some(e => e.ar && e.ar.includes('trill')) && rx2e.some(e => e.t === 'rehearsal') && rx2e.some(e => e.t === 'chord') && rx2e.some(e => e.t === 'ottava') && rx2e.some(e => e.t === 'flow' && e.f === 'segno') && J(rx2)[1].clef === 'g-8', 'xml rich round trip keeps noteheads, ornaments, marks, clef');
const nwFromXml = await all(exportLines(rx, 'nwctxt'));
ok(nwFromXml.some(l => l.startsWith('|Clef|Type:Treble|OctaveShift:Octave Down')) && nwFromXml.some(l => l.startsWith('|Flow|Style:Segno')), 'musicxml -> nwctxt keeps clef shift and flow');

// 4d. MuseScore (.mscx / .mscz) and MusicXML writer extras (WP6)
const ms1 = await all(convertLines(rd('sample.mscx'), 'mscx'));
const msj = J(ms1), mse = evsOf(msj);
ok(msj[0].title === 'MS Sample' && msj[0].staves === 3 && msj[0].groups && msj[0].groups[0].style === 'brace', 'mscx: header and bracket group');
ok(msj[1].join === 'brace' && msj[2].clef === 'f' && msj[3].trans === -2 && msj[3].tw.dia === -1 && msj[1].prog === 0, 'mscx: staves, join, clef, transposing instrument');
ok(msj[4].ks === 1 && msj[4].tmp === 96 && msj[5].bar === 'repend' && mse.length > 0, 'mscx: key, tempo, barline');
ok(mse.some(e => e.k === 'n' && e.p === 'G4' && e.sl === 1 && e.ly === 'Hel-' && e.dyn === 'mf') && mse.some(e => e.tie === 1 && e.ar && e.ar[0] === 'stac') && mse.some(e => e.k === 'c'), 'mscx: slur, lyric, dynamic, tie, articulation, chord');
ok(mse.filter(e => e.tp).length === 3 && msj[4].v[0].length === 2, 'mscx: tuplet and second voice');
ok(evsOf(msj, 2).some(e => e.p === 'C4'), 'mscx: written pitch of transposing instrument');
const ms2 = await all(convertLines(rd('sample.mscz'), 'mscz'));
ok(JSON.stringify(ms2) === JSON.stringify(ms1), 'mscz equals mscx');
ok(JSON.stringify(await all(convertLines(streamOf(rd('sample.mscx'), 9), 'mscx'))) === JSON.stringify(ms1), 'mscx via 9-byte chunks');
ok(JSON.stringify(await all(convertLines(rd('sample.mscx'), 'xml'))) === JSON.stringify(ms1), 'mscx sniffed under a wrong extension');
{ // MusicXML writer: spans with len, groups, voices, mmr, page
  const L = [
    { hmpscore: 2, title: 'T', tpq: 960, measures: 3, staves: 3, page: { size: 'a4', orient: 'p', mt: 10, mb: 10, ml: 15, mr: 15, staff: 7 } },
    { staff: 0, name: 'RH', clef: 'g', join: 'brace' }, { staff: 1, name: 'LH', clef: 'f' }, { staff: 2, name: 'Vln', clef: 'g' },
    { m: 0, ts: [4, 4], ks: 0, tmp: 100, cl: { 0: 'g', 1: 'f', 2: 'g' }, kf: 1, mmr: 2, v: [[[{ k: 'o', t: 'hairpin', dir: '<', len: 5760 }, { k: 'n', p: 'C4', d: 2 }, { k: 'n', p: 'D4', d: 2 }], [{ k: 'n', p: 'E3', d: 1 }]], [[{ k: 'r', d: 1, full: 1 }]], [[{ k: 'o', t: 'ottava', n: 8, len: 1920 }, { k: 'n', p: 'C5', d: 4 }, { k: 'n', p: 'D5', d: 4 }, { k: 'n', p: 'E5', d: 2 }]]] },
    { m: 1, v: [[[{ k: 'n', p: 'C4', d: 1 }]], [[{ k: 'r', d: 1, full: 1 }]], [[{ k: 'r', d: 1, full: 1 }]]] },
    { m: 2, v: [[[{ k: 'n', p: 'C4', d: 2 }, { k: 'r', d: 2 }]], [[{ k: 'r', d: 1, full: 1 }]], [[{ k: 'r', d: 1, full: 1 }]]] },
  ].map(o => JSON.stringify(o));
  const xo = (await all(exportLines(L, 'musicxml'))).join('\n');
  ok(/<wedge type="stop"\/>/.test(xo) && /<octave-shift type="stop"\/>/.test(xo), 'musicxml writer: stop marks for spans with len');
  ok(/<part-group type="start" number="1"><group-symbol>brace/.test(xo) && /<part-group type="stop" number="1"\/>/.test(xo), 'musicxml writer: part group from join');
  ok(/<backup><duration>61440<\/duration><\/backup>/.test(xo) && /<multiple-rest>2<\/multiple-rest>/.test(xo) && /<page-height>1697\.14<\/page-height>/.test(xo), 'musicxml writer: backup, multiple rest, page');
  const xb = J(await all(convertLines(new TextEncoder().encode(xo), 'musicxml')));
  ok(xb[0].page.w === 210 && xb[0].page.h === 297 && xb[0].page.size === 'a4' && xb[1].join === 'brace' && xb[4].mmr === 2, 'musicxml writer round trip: page, group, mmr');
  const xe = evsOf(xb, 0);
  ok(xe.some(e => e.t === 'end' && e.of === 'hairpin') && xb[4].v[0].length === 2 && evsOf(xb, 2).some(e => e.t === 'end' && e.of === 'ottava'), 'musicxml writer round trip: span ends, second voice');
}

// 4e. Guitar Pro: .gp3 .gp4 .gp5 (binary, hand-made), .gp (ZIP + GPIF) and .gpx (BCFZ + BCFS)
{
  const g3 = await all(convertLines(rd('sample.gp3'), 'gp3')), g4 = await all(convertLines(rd('sample.gp4'), 'gp4')), g5 = await all(convertLines(rd('sample.gp5'), 'gp5'));
  const gj = J(g3), ge = evsOf(gj, 0), gt = evsOf(gj, 1);
  ok(gj[0].staves === 4 && gj[1].clef === 'g-8' && gj[2].clef === 'tab' && gj[2].kind === 'tab' && gj[2].tab.strings.join() === 'E2,A2,D3,G3,B3,E4' && gj[2].mute === 1, 'gp3: standard + tab staves per track');
  ok(gj[5].tmp === 100 && gj[5].ks === 1 && gj[5].rs === 1 && gj[7].bar === 'repend', 'gp3: tempo, key, repeat open/close');
  ok(ge.some(e => e.k === 'c' && e.p.length === 2) && ge.filter(e => e.tp).length === 3 && ge.some(e => e.dyn === 'mf') && ge.some(e => e.hd === 'x'), 'gp3: chord, triplet, dynamic, dead note');
  ok(gt.some(e => e.str === 1 && e.fret === 3) && gt.some(e => e.nd && e.nd[1].str === 3), 'gp3: tab staff has string and fret');
  ok(ge.some(e => e.tie === 1) && ge.filter(e => e.k === 'n' && e.p === 'A4').length === 2, 'gp3: tie to the next measure');
  ok(JSON.stringify(g4) === JSON.stringify(g3), 'gp4 sample gives the same score as gp3');
  const g5j = J(g5);
  ok(g5j[0].lyricist === 'Lyr' && JSON.stringify(g5j.slice(1)) === JSON.stringify(gj.slice(1)), 'gp5 sample gives the same notes as gp3');
  ok(JSON.stringify(await all(convertLines(streamOf(rd('sample.gp5'), 11), 'gp5'))) === JSON.stringify(g5), 'gp5 via 11-byte chunks');
  const gp = await all(convertLines(rd('sample.gp'), 'gp')), gx = await all(convertLines(rd('sample.gpx'), 'gpx'));
  const pj = J(gp);
  ok(JSON.stringify(gp) === JSON.stringify(gx), 'gpx (BCFZ) equals gp (ZIP) for the same GPIF');
  ok(pj[0].title === 'GPIF Sample' && pj[0].staves === 3 && pj[3].kind === 'perc' && pj[4].tmp === 90 && pj[4].ks === -1 && pj[4].ts[0] === 3 && pj[4].rs === 1 && pj[5].bar === 'repend' && pj[5].rep === 3, 'gpif: header, percussion staff, tempo, key, time, repeats');
  const pe = evsOf(pj, 0), pt = evsOf(pj, 1);
  ok(pe.some(e => e.p === 'G4') && pe.some(e => e.k === 'c') && pe.some(e => e.k === 'r') && pt.some(e => e.str === 1 && e.fret === 5) && evsOf(pj, 2).some(e => e.dt === 1), 'gpif: notes from string and fret, rest, dotted drum note');
  ok(pe.some(e => e.t === 'rehearsal' && e.txt === 'A') && pe.filter(e => e.tie === 1).length === 1, 'gpif: section marker and tie');
  const garbage = new Uint8Array(500).map((_, i) => (i * 13) & 255);
  for (const ext of ['gp3', 'gp5', 'gpx', 'gp', 'mscz', 'musx']) { const e = await errOf(garbage, ext); ok(e && /^This /.test(e), `friendly error for garbage .${ext}: ${e}`); }
  const mx = await errOf(rd('melody.mxl'), 'musx'); ok(mx === null, 'musx with a MusicXML copy inside opens');
}

// 5. errors are friendly
const FRIENDLY = /^This (score file could not be read|NoteWorthy file version is not supported yet)/;
for (const [name, bytes, ext] of [
  ['garbage nwctxt', new Uint8Array(1000).map((_, i) => (i * 37) & 255), 'nwctxt'],
  ['empty', new Uint8Array(0), 'nwctxt'],
  ['truncated xml', new TextEncoder().encode('<score-partwise><part-list><score-part id="P1"'), 'xml'],
  ['not xml', new TextEncoder().encode('hello world'), 'musicxml'],
  ['broken zip', new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), 'mxl'],
  ['unknown ext', rd('melody.nwctxt'), 'abc'],
]) { const e = await errOf(bytes, ext); ok(e && FRIENDLY.test(e), `friendly error for ${name}: ${e}`); }
const old = new TextEncoder().encode('!NoteWorthyComposer(1.75)\n|AddStaff|\n');
ok(/not supported yet/.test(await errOf(old, 'nwctxt') || ''), 'old nwctxt version -> not supported yet');

// 6. binary .nwc: header + zlib body -> friendly "not supported" (unverified layout); zlib text body -> converted
const hdr = new TextEncoder().encode('[NoteWorthy Composer]\x00\x02');
const mk = body => { const z = zlib.deflateSync(Buffer.from(body)); const o = new Uint8Array(hdr.length + z.length); o.set(hdr); o.set(z, hdr.length); return o; };
ok(/not supported yet/.test(await errOf(mk(new Uint8Array(500).map((_, i) => i & 255)), 'nwc') || ''), 'nwc with unknown binary body -> not supported yet');
ok(/not supported yet/.test(await errOf(hdr, 'nwc') || ''), 'nwc header only -> not supported yet');
ok(/not supported yet/.test(await errOf(new Uint8Array([...hdr, 0x78, 0x9c, 1, 2, 3, 4, 5]), 'nwc') || ''), 'nwc with corrupt zlib -> not supported yet');
ok(/not supported yet/.test(await errOf(new TextEncoder().encode('[NoteWorthy Composer]\n plain old file'), 'nwc') || ''), 'nwc without zlib -> not supported yet');
const viaNwc = await all(convertLines(mk(rd('melody.nwctxt')), 'nwc'));
ok(JSON.stringify(viaNwc) === JSON.stringify(nw), 'nwc whose inflated body is nwctxt text converts');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
