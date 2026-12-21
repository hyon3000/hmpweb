// Tick resolution (TPQ 15360) and note lengths n=-3..12: node tests/tpq.test.mjs  (no browser)
// Covers: constants, durations of every n, rendering of every n, old-file migration (tpq 960 / none -> 15360), save/load round trip,
// MIDI export timing equality, MIDI division, very long scores (exact tick arithmetic, no 32-bit overflow, VLQ gap limit), MIDI import round trip.
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { parseMidi, midiToScore } from '../score-midi-import.mjs';
import { FileSource, MemSource } from '../score-source.mjs';
import { scoreToXml } from '../score-xml.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x });
const stv = () => [{ staff: 0, name: 'P', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
const mkScore = (voices, o = {}) => { const ms = voices.map((v, i) => ({ m: i, v: [[v]], ...(i === 0 ? { ts: [4, 4], ks: 0, tmp: 120 } : {}) })); return M.normalizeScore({ hdr: { ...M.defaultHeader(), bars: 'manual' }, staves: stv(), measures: ms, ...o }); };
const NS = [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// ---- constants and durations
ok(M.TPQ === 15360 && M.WHOLE === 61440, 'TPQ 15360, WHOLE 61440');
ok(M.TPQ <= 32767 && Number.isInteger(M.TPQ / 1024 / 15) , 'valid MIDI division');
ok(M.DURATIONS.length === 16 && M.DURATIONS[0] === 0.125 && M.DURATIONS[15] === 4096, 'DURATIONS cover n=-3..12');
for (const k of NS) {
  const d = 2 ** k, t = M.evTicks({ k: 'n', p: 'C4', d });
  ok(t === M.WHOLE / d && Number.isInteger(t), 'n=' + k + ' is ' + M.WHOLE / d + ' ticks (got ' + t + ')');
  ok(M.validateEvent({ k: 'n', p: 'C4', d }, true).length === 0, 'n=' + k + ' validates');
  ok(Number.isInteger(M.evTicks({ k: 'n', p: 'C4', d, tp: [3, 2] })) || k > 11, 'triplet of n=' + k + ' whole ticks');
}
ok(M.evTicks({ k: 'n', p: 'C4', d: 4096, tp: [5, 4] }) === 12 && M.evTicks({ k: 'n', p: 'C4', d: 4096, tp: [3, 2] }) === 10, 'quintuplet / triplet of a 4096th are whole ticks');
ok(M.evTicks({ k: 'n', p: 'C4', d: 0.125 }) === 8 * M.WHOLE, 'maxima = 8 wholes');

// ---- rendering never throws, for every n, as note / rest / beamed run / chord / dotted / with accidentals
for (const k of NS) {
  const d = 2 ** k;
  try {
    const sc = mkScore([[n('C5', d), n('D5', d, { dt: 1 }), r(d), { k: 'c', p: ['C4', 'E4', 'G4'], d }, n('F#4', d, { st: 'd' })], [n('C5', Math.max(8, d)), n('D5', Math.max(8, d)), n('E5', Math.max(8, d)), n('F5', Math.max(8, d))], [r(d, { full: 1 })]]);
    const out = renderSvg(sc, { width: 900 }).svg;
    ok(out.length > 800, 'render n=' + k);
  } catch (e) { ok(false, 'render n=' + k + ' threw: ' + e.message); }
}
{ // 5+ beam lines in one beamed group and a flagged single of each deep value
  const sc = mkScore([[n('C5', 512), n('D5', 1024), n('E5', 2048), n('F5', 4096)], [n('C5', 4096), n('D5', 4096), n('E5', 4096), n('F5', 4096)]]);
  ok(renderSvg(sc, { width: 900 }).svg.length > 800, 'beams with 7..10 lines render');
}

// ---- migration of old files
const oldFile = [
  { hmpscore: 1, title: 't', composer: '', tpq: 960, block: 64, measures: 2, staves: 1, app: 'old' },
  stv()[0],
  { m: 0, ts: [4, 4], ks: 0, tmp: 120, v: [[[{ k: 'o', t: 'tempo', bpm: 100, to: 60, len: 1920 }, { k: 'o', t: 'hairpin', dir: '<', len: 3840 }, n('C5', 4), n('D5', 4, { ply: { delay: 30 } }), { k: 'o', t: 'pedal', len: 960, ch: [240, 480] }, { k: 'o', t: 'mpc', cc: 7, val: 90, ramp: 480 }, r(4)]]] },
  { m: 1, v: [[[{ k: 'o', t: 'ottava', n: 8, len: 960 }, { k: 'o', t: 'trill', len: -1 }, r(1, { full: 1 })]]] },
].map(o => JSON.stringify(o)).join('\n') + '\n';
const noTpq = oldFile.replace('"tpq":960,', '');
const readText = async txt => { const fs = new FileSource(new Blob([txt])); await fs.open(); const ms = await fs.range(0, fs.count); return { hdr: fs.hdr, ms }; };
for (const [label, txt] of [['tpq 960', oldFile], ['no tpq field', noTpq]]) {
  const { hdr, ms } = await readText(txt), v = ms[0].v[0][0];
  ok(hdr.tpq === M.TPQ, label + ': header upgraded to ' + M.TPQ + ' (got ' + hdr.tpq + ')');
  ok(v[0].len === 1920 * 16 && v[1].len === 3840 * 16, label + ': spanner / tempo len scaled x16 (' + v[0].len + ',' + v[1].len + ')');
  ok(v[3].ply.delay === 30 * 16 && v[4].len === 960 * 16 && v[4].ch.join() === '3840,7680' && v[5].ramp === 480 * 16, label + ': delay, pedal ch, ramp scaled');
  ok(ms[1].v[0][0][0].len === 960 * 16 && ms[1].v[0][0][1].len === -1, label + ': open-ended len -1 stays -1');
  ok(M.voiceTicks(v) === 3 * M.TPQ, label + ': note values are not ticks and stay as they are (3 quarters)');
}
{ // a current-format file is untouched (idempotent)
  const cur = oldFile.replace('"tpq":960', '"tpq":15360').replace(/"len":1920/g, '"len":30720');
  const { ms } = await readText(cur); ok(ms[0].v[0][0][0].len === 30720, 'current file: ticks not scaled again');
  const a = await readText(oldFile); const text = [JSON.stringify(a.hdr), JSON.stringify(stv()[0]), ...a.ms.map(m => JSON.stringify(m))].join('\n') + '\n';
  const b = await readText(text); ok(JSON.stringify(b.ms) === JSON.stringify(a.ms) && b.hdr.tpq === M.TPQ, 'save -> load round trip keeps every tick exactly');
}
{ // in-memory upgrade helper
  const sc = { hdr: { hmpscore: 1, tpq: 960 }, staves: stv(), measures: [{ m: 0, v: [[[{ k: 'o', t: 'ottava', n: 8, len: 960 }, r(1)]]] }] };
  M.upgradeScore(sc); ok(sc.hdr.tpq === 15360 && sc.measures[0].v[0][0][0].len === 15360, 'upgradeScore'); M.upgradeScore(sc); ok(sc.measures[0].v[0][0][0].len === 15360, 'upgradeScore is idempotent');
  const kf = { m: 0, sp: [{ st: 0, v: 0, t: 'pedal', len: 1920 }], v: [[[]]] }; M.scaleMeasureTicks(kf, 16); ok(kf.sp[0].len === 30720, 'keyframe sp len scaled');
}

// ---- MIDI export: timing equals evTicks; division valid; old file exports the same seconds as before
const parse = bytes => parseMidi(bytes);
{
  const notes = NS.filter(k => k <= 12).map(k => n('C5', 2 ** k)), sc = mkScore(notes.map(e => [e]));
  const bytes = D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, repeats: false }), p = parse(bytes);
  ok(p.div === 15360 && p.div <= 32767, 'MIDI division ' + p.div);
  const all = p.tracks.flat(), ons = all.filter(e => e.ty === 9 && e.b > 0), offs = all.filter(e => e.ty === 8 || (e.ty === 9 && e.b === 0));
  ok(ons.length === NS.length, 'one note-on per n');
  let good = true; ons.forEach((e, i) => { const off = offs.find(o => o.a === e.a && o.tick > e.tick), want = M.evTicks(notes[i]); if (!off || Math.abs(off.tick - e.tick - want) > 1) good = false; });
  ok(good, 'MIDI note length equals evTicks for n=-3..12 (within the 1-tick release gap)');
}
{ // the same piece as an old (960) and a new file gives the same MIDI event stream, ticks x16
  const hdr = { hmpscore: 1, tpq: 960 }, old = { hdr, staves: stv(), measures: [{ m: 0, ts: [4, 4], ks: 0, tmp: 120, v: [[[{ k: 'o', t: 'hairpin', dir: '<', len: 1920 }, n('C5', 4), n('D5', 4), n('E5', 2)]]] }, { m: 1, v: [[[n('F5', 1)]]] }] };
  const cur = JSON.parse(JSON.stringify(old)); cur.hdr.tpq = 15360; cur.measures[0].v[0][0][0].len = 1920 * 16;
  M.upgradeScore(old); M.normalizeScore(old); M.normalizeScore(cur);
  const a = D.scoreToMidi(old.staves, old.measures, { hdr: old.hdr, repeats: false }), b = D.scoreToMidi(cur.staves, cur.measures, { hdr: cur.hdr, repeats: false });
  ok(a.length === b.length && a.every((x, i) => x === b[i]), 'migrated old file exports byte-identical MIDI to the native file');
}
{ // swing / grace / ornament constants keep their musical size (they are scaled by TPQ/960)
  const sc = mkScore([[n('D5', 16, { gr: 1, gt: 'acc' }), n('C5', 4), r(4), r(2)]]), p = parse(D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, repeats: false }));
  const on = p.tracks.flat().filter(e => e.ty === 9 && e.b > 0); ok(on.length === 2 && on[1].tick === 60 * 16, 'acciaccatura still steals 1/16 of a 960-quarter: ' + (on[1] && on[1].tick));
}

// ---- MIDI import round trip (the importer quantises on a 960 grid internally)
{
  const sc = mkScore([[n('C5', 4), n('D5', 8), n('E5', 8), n('F5', 2, { dt: 0 })], [n('G4', 8, { tp: [3, 2] }), n('A4', 8, { tp: [3, 2] }), n('B4', 8, { tp: [3, 2] }), n('C5', 4), n('D5', 2)]]);
  const back = midiToScore(D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, repeats: false }), 'x.mid');
  const ev = m => (back.measures[m].v[0][0] || []).filter(e => e.k === 'n' || e.k === 'r').map(e => e.k + (e.p || '') + e.d + (e.dt ? '.' : '') + (e.tp ? 't' : ''));
  ok(ev(0).join() === 'nC54,nD58,nE58,nF52' || ev(0).join().startsWith('nC54,nD58,nE58,nF52'), 'import: straight bar survives the 15360 division: ' + ev(0));
  ok(ev(1).slice(0, 3).join() === 'nG48t,nA48t,nB48t', 'import: triplet survives: ' + ev(1));
  ok(back.hdr.tpq === M.TPQ, 'imported score has the current tpq');
}

// ---- MusicXML: divisions = TPQ, durations exact
{
  const sc = mkScore([[n('C5', 0.125), r(4096, {})], [n('C5', 1024), n('D5', 2048)]]); const x = [...scoreToXml(sc.hdr, sc.staves, sc.measures)].join('');
  ok(x.includes('<divisions>15360</divisions>') && x.includes('<duration>' + 8 * 61440 + '</duration>') && x.includes('<type>maxima</type>') && x.includes('<duration>15</duration>'), 'MusicXML: divisions 15360, maxima and 4096th durations exact');
}

// ---- long scores: exact tick arithmetic, no 32-bit / Float32 loss
{
  const N = 20000, ms = []; for (let i = 0; i < N; i++) ms.push({ m: i, v: [[[n('C5', 4), r(4), r(2)]]], ...(i === 0 ? { ts: [4, 4], ks: 0, tmp: 120 } : {}) });
  const sc = M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms });
  let total = 0; for (const m of sc.measures) total += M.voiceTicks(m.v[0][0]); ok(total === N * M.WHOLE && total > 2 ** 30 && total < 2 ** 31, '20000 bars add up exactly: ' + total);
  ok(Math.fround(total) !== total || total % 8 === 0, 'sanity: the total is beyond Float32 exactness for odd values');
  const b = D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, repeats: false }), p = parse(b), ons = p.tracks.flat().filter(e => e.ty === 9 && e.b > 0);
  ok(p.div === 15360 && ons.length === N && ons[N - 1].tick === (N - 1) * M.WHOLE && ons[N - 2].tick === (N - 2) * M.WHOLE, 'sync export: last note-on of 20000 bars at exact tick ' + ons[N - 1].tick);
  // block export (large count): the exporter picks a coarser division so absolute ticks stay far below 2^31, and the time stays right
  const read = async (a, c) => sc.measures.slice(a, c).map(x => JSON.parse(JSON.stringify(x)));
  const big = await D.scoreToMidiBlob({ staves: sc.staves, hdr: sc.hdr, count: N, read, opts: { repeats: false } }), bp = parse(new Uint8Array(await big.blob.arrayBuffer()));
  const bo = bp.tracks.flat().filter(e => e.ty === 9 && e.b > 0);
  ok(bp.div === 3840 && bo.length === N && bo[N - 1].tick === (N - 1) * M.WHOLE / 4, 'blob export of 20000 bars: division ' + bp.div + ', last note-on tick ' + bo[N - 1].tick);
  const secs = (bo[N - 1].tick / bp.div) * 0.5; ok(Math.abs(secs - (N - 1) * 2) < 1e-6, 'blob export: last note sounds at exactly ' + (N - 1) * 2 + ' s (' + secs + ')');
  const small = await D.scoreToMidiBlob({ staves: sc.staves, hdr: sc.hdr, count: 4000, read, opts: { repeats: false } }), sp = parse(new Uint8Array(await small.blob.arrayBuffer()));
  ok(sp.div === 15360, 'blob export of a normal score keeps division 15360');
}
{ // a silence longer than a MIDI delta-time can hold (0x0FFFFFFF ticks) is bridged, not corrupted
  const ms = []; for (let i = 0; i < 60; i++) ms.push({ m: i, v: [[[r(1, { full: 1 })]]], ...(i === 0 ? { ts: [99, 1], ks: 0, tmp: 120 } : {}) }); ms.push({ m: 60, v: [[[n('C5', 4), r(1)]]] });
  const sc = M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms });
  const p = parse(D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, repeats: false })), on = p.tracks.flat().find(e => e.ty === 9 && e.b > 0);
  ok(on && on.tick === 60 * 99 * M.WHOLE && on.tick > 0x0FFFFFFF, 'note after a 0x0FFFFFFF+ tick gap sits at the exact tick ' + (on && on.tick));
}
{ // the file source keeps ticks as plain Numbers: a spanner longer than 2^31 ticks survives load and scaling
  const big = { m: 0, v: [[[{ k: 'o', t: 'ottava', n: 8, len: 2 ** 31 }, r(1)]]] }; M.scaleMeasureTicks(big, 16); ok(big.v[0][0][0].len === 2 ** 35, 'ticks beyond 2^31 scale exactly (no int32)');
}

console.log('tpq tests: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
