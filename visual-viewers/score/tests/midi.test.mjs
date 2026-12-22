// MIDI export / import tests: node tests/midi.test.mjs  (no browser needed)
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x }), o = M.o;
const T3 = (p, d = 8) => n(p, d, { tp: [3, 2] });
const key = a => a.join(',');
const same = (a, b) => a.length === b.length && a.every((x, i) => key(x) === key(b[i]));
const mkStaves = () => [{ staff: 0, name: 'RH', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }, { staff: 1, name: 'LH', clef: 'f', prog: 32, ch: 1, trans: 0, vol: 100, pan: 64 }];
const norm = (staves, measures) => { M.normalizeScore({ hdr: M.defaultHeader(), staves, measures }); return measures; };
const rt = (staves, measures, opts = {}) => { const smf = D.scoreToMidi(staves, measures, { repeats: false, ...opts }); const sc = D.midiToScore(smf, 'x.mid'); return { smf, sc, a: D.noteList(measures, staves), b: D.noteList(sc.measures, sc.staves) }; };
const bar = (v0, v1, x = {}) => ({ m: 0, v: [[v0, ...(x.extra ? [x.extra] : [])], [v1]], ...x.o });

// ---------- WP4: the mixed triplet / quintuplet / sextuplet / grace test piece must round-trip exactly
{
  const st = mkStaves(), ms = [];
  ms.push(bar([n('C5', 4), T3('D5'), T3('E5'), T3('F5'), n('G5', 4), n('A5', 8), n('B5', 8)], [n('C3', 2), n('G3', 2)], { o: { ts: [4, 4], ks: 0, tmp: 96 } }));
  ms.push(bar([T3('C5', 4), T3('E5', 4), T3('G5', 4), n('C6', 2)], [n('F2', 1)]));
  ms.push(bar([n('E5', 4), n('B4', 16, { gr: 1 }), n('C5', 4), n('D5', 16, { gr: 1 }), n('E5', 16, { gr: 1 }), n('F5', 4), { k: 'c', p: ['C4', 'E4', 'G4'], d: 4 }], [n('C3', 4), n('E3', 4), n('G3', 4), n('C4', 4)]));
  const q5 = p => n(p, 16, { tp: [5, 4] }), s6 = p => n(p, 16, { tp: [6, 4] });
  ms.push(bar([q5('C5'), q5('D5'), q5('E5'), q5('F5'), q5('G5'), s6('A5'), s6('B5'), s6('C6'), s6('B5'), s6('A5'), s6('G5'), n('F5', 4), r(4)], [n('F3', 2, { dt: 1 }), n('G3', 4)]));
  ms.push(bar([n('A4', 2, { dt: 1, tie: 1 }), n('A4', 8), r(8)], [r(1, { full: 1 })]));
  ms.push(bar([n('A4', 4), r(8), n('B4', 8), n('C5', 4, { dt: 1 })], [n('D3', 2), n('A3', 2)], { o: { bar: 'final' } }));
  norm(st, ms);
  const { a, b, sc } = rt(st, ms);
  ok(same(a, b), 'mixed piece: note lists equal after MIDI round trip (' + a.length + ' vs ' + b.length + ')');
  ok(sc.measures.length === 6, 'mixed piece: 6 measures back');
  ok(sc.measures[0].v[0][0].some(e => e.tp && e.tp[0] === 3), 'triplets are notated as triplets');
  ok(sc.measures[3].v[0][0].some(e => e.tp && e.tp[0] === 5), 'quintuplets are notated as quintuplets');
  ok(sc.measures[2].v[0][0].filter(e => e.gr).length === 3, 'grace notes recovered as grace notes: ' + sc.measures[2].v[0][0].filter(e => e.gr).length);
  ok(sc.measures[0].tmp === 96, 'tempo kept');
}
// swing: long-short eighth pairs come back as straight eighths plus staff swing
{
  const st = [mkStaves()[0]], ms = [];
  for (let i = 0; i < 4; i++) ms.push({ m: i, v: [[[n('C5', 8), n('D5', 8), n('E5', 8), n('F5', 8), n('G5', 8), n('A5', 8), n('B5', 8), n('C6', 8)]]] });
  norm(st, ms); st[0].swing = 2 / 3;
  const { a, b, sc } = rt(st, ms); st[0].swing = 0;
  const plain = D.noteList(ms, st);
  ok(same(plain, b), 'swing: unswung notes equal after round trip');
  ok(sc.staves[0].swing > 0.65 && sc.staves[0].swing < 0.68, 'swing ratio detected: ' + sc.staves[0].swing);
  void a;
  // real triplets must stay triplets
  const ms2 = []; for (let i = 0; i < 4; i++) ms2.push({ m: i, v: [[[T3('C5'), T3('D5'), T3('E5'), T3('F5'), T3('G5'), T3('A5'), n('B5', 4), n('C6', 4)]]] });
  norm(st, ms2); const r2 = rt(st, ms2);
  ok(same(r2.a, r2.b) && !(r2.sc.staves[0].swing > 0), 'triplets are not mistaken for swing');
}
// drums, chords with different lengths (voices), 3/4 and 6/8, more than 4 voices
{
  const st = [{ staff: 0, name: 'Drums', clef: 'p', kind: 'perc', prog: 0, ch: 9, trans: 0, vol: 100, pan: 64, perc: { map: { F4: { midi: 36 }, C5: { midi: 38 }, G5: { midi: 42 } } } }];
  const hat = n('G5', 8), kick = n('F4', 4), sn = n('C5', 4);
  const ms = [{ m: 0, v: [[[{ k: 'c', p: ['G5', 'F4'], d: 8 }, hat, { k: 'c', p: ['G5', 'C5'], d: 8 }, hat, { k: 'c', p: ['G5', 'F4'], d: 8 }, hat, { k: 'c', p: ['G5', 'C5'], d: 8 }, hat]]] }];
  norm(st, ms); void kick; void sn;
  const { a, b, sc } = rt(st, ms);
  ok(same(a, b), 'drums: note lists equal'); ok(sc.staves[0].clef === 'p' && sc.staves[0].perc.map, 'drums: percussion staff with drum map');
  const st2 = [mkStaves()[0]], ms2 = [{ m: 0, ts: [3, 4], v: [[[n('C5', 4), n('E5', 4), n('G5', 4)], [n('C4', 2, { dt: 1 })], [n('E4', 4), n('G4', 2)]]] }, { m: 1, v: [[[n('A4', 2, { dt: 1 })]]] }];
  norm(st2, ms2); const r2 = rt(st2, ms2);
  ok(same(r2.a, r2.b), 'voices in 3/4: note lists equal'); ok(r2.sc.measures[0].ts?.join() === '3,4', '3/4 kept');
  const st3 = [mkStaves()[0]], ms3 = [{ m: 0, ts: [6, 8], v: [[[n('C5', 4, { dt: 1 }), n('D5', 8), n('E5', 8), n('F5', 8)]]] }];
  norm(st3, ms3); const r3 = rt(st3, ms3); ok(same(r3.a, r3.b), '6/8 round trip');
}

// import details: lyrics, pedal, key, marker, volume change, program change, bend
{
  const st = [{ ...mkStaves()[0], vol: 90 }];
  const ms = [{ m: 0, ts: [4, 4], ks: 2, tmp: 90, v: [[[n('F#5', 4, { ly: ['Hel-'] }), n('G5', 4, { ly: ['lo'] }), o('pedalpt', { s: 'down' }), n('A5', 4), o('pedalpt', { s: 'up' }), o('rehearsal', { txt: 'B' }), n('B5', 4)]]] },
    { m: 1, v: [[[o('instr', { prog: 40, vol: 70 }), o('mpc', { cc: 'pb', val: 2000 }), n('C#6', 2), n('D6', 2)]]] }];
  norm(st, ms);
  const { sc, a, b } = rt(st, ms);
  const m0 = sc.measures[0].v[0][0];
  ok(same(a, b), 'details piece: notes equal');
  ok(sc.measures[0].ks === 2 && sc.measures[0].tmp === 90, 'key and tempo imported');
  ok(m0.find(e => e.k === 'n' && e.p === 'F#5')?.ly === 'Hel-' && m0.find(e => e.k === 'n' && e.p === 'G5')?.ly === 'lo', 'KAR lyrics back as syllables');
  ok(m0.some(e => e.t === 'pedalpt' && e.s === 'down') && m0.some(e => e.t === 'pedalpt' && e.s === 'up'), 'pedal CC64 -> pedalpt');
  ok(m0.some(e => e.t === 'rehearsal' && e.txt === 'B'), 'marker -> rehearsal mark');
  const m1 = sc.measures[1].v[0][0];
  ok(m1.some(e => e.t === 'instr' && e.prog === 40), 'program change -> instr'); ok(sc.measures[1].ps?.[0]?.vol === 70, 'later CC7 -> measure play state'); ok(sc.staves[0].vol === 90, 'initial volume kept on the staff');
  ok(m1.some(e => e.t === 'mpc' && e.cc === 'pb'), 'pitch bend -> mpc');
}
// ---------- WP3: event expansion, checked on the raw MIDI
const parse = bytes => D.parseMidi(bytes);
const events = (smf, trk, f) => parse(smf).tracks[trk].filter(f);
{
  const st = [mkStaves()[0]];
  const ms = [{ m: 0, ts: [4, 4], ks: 0, tmp: 120, v: [[[n('C5', 4, { dyn: 'pp' }), n('C5', 4, { dyn: 'ff' }), o('pedalpt', { s: 'down' }), n('E5', 4, { ar: ['stac'] }), o('pedalpt', { s: 'up' }), n('G5', 4, { ar: ['trill'] })]]] },
    { m: 1, v: [[[n('C5', 4, { hp: '<' }), n('D5', 4), n('E5', 4, { dyn: 'f' }), n('F5', 4)]]] }];
  norm(st, ms);
  const smf = D.scoreToMidi(st, ms, {});
  const ons = events(smf, 1, e => e.ty === 9 && e.b > 0);
  ok(ons[0].b < ons[1].b, 'dynamics change velocity: pp ' + ons[0].b + ' < ff ' + ons[1].b);
  const ped = events(smf, 1, e => e.ty === 11 && e.a === 64);
  ok(ped.length === 2 && ped[0].b === 127 && ped[1].b === 0, 'pedal CC64 down/up');
  const e3 = ons.find((e, i) => i === 2), off3 = events(smf, 1, e => e.ty === 8 && e.a === ons[2].a)[0];
  ok(off3.tick - e3.tick === 7680, 'staccato halves the length');
  const trill = ons.filter(e => e.a === 79 || e.a === 81); ok(trill.length >= 6, 'trill expanded into notes: ' + trill.length);
  const ramp = ons.slice(-4).map(e => e.b); ok(ramp[1] < ramp[0] && ramp[1] > ramp[2], 'hairpin ramps velocity down to the next dynamic ' + ramp);
  const m2 = D.scoreToMidi(st, ms, {}); ok(m2.length === smf.length, 'deterministic');
}
{ // tempo change, fermata stretch, time signature, key, lyrics, markers, mute/solo, ottava, graces, tremolo, arpeggio
  const st = [{ ...mkStaves()[0], solo: 0 }, { ...mkStaves()[1], mute: 1 }];
  const ms = [{ m: 0, ts: [4, 4], ks: 2, tmp: 100, v: [[[n('C5', 4, { ly: ['Hel-'] }), n('D5', 4, { ly: ['lo'] }), n('E5', 4, { ar: ['fer'] }), n('F5', 4)]], [[n('C3', 1)]]] },
    { m: 1, tmp: 140, ts: [3, 4], ks: -1, v: [[[o('ottava', { n: 8, len: 30720 }), n('C5', 2), n('C5', 4), o('rehearsal', { txt: 'A' })]], [[n('C3', 2, { dt: 1 })]]] },
    { m: 2, v: [[[n('A4', 8, { gr: 1 }), n('C5', 4, { ar: ['trem2'] }), { k: 'c', p: ['C4', 'E4', 'G4'], d: 4, ar: ['arp'] }, r(4)]], [[r(2, { dt: 1 })]]] }];
  norm(st, ms);
  const smf = D.scoreToMidi(st, ms, {}), p = parse(smf);
  ok(p.tracks.length === 3, 'one track per staff plus the conductor');
  const tempos = p.tracks[0].filter(e => e.meta === 0x51); ok(tempos.length >= 4, 'tempo, fermata slow-down and restore: ' + tempos.length);
  ok(p.tracks[0].some(e => e.meta === 0x58 && e.data[0] === 3), '3/4 time signature'); ok(p.tracks[0].filter(e => e.meta === 0x59).length === 3 - 1 + 0 || p.tracks[0].filter(e => e.meta === 0x59).length >= 2, 'key signatures');
  ok(p.tracks[0].some(e => e.meta === 0x06 && new TextDecoder().decode(e.data) === 'A'), 'rehearsal mark as MIDI marker');
  const ly = p.tracks[1].filter(e => e.meta === 0x05).map(e => new TextDecoder().decode(e.data)); ok(ly.join('|') === 'Hel|lo ', 'KAR lyrics: ' + ly.join('|'));
  ok(!p.tracks[2].some(e => e.ty === 9), 'muted staff makes no notes');
  const on1 = p.tracks[1].filter(e => e.ty === 9 && e.b > 0 && e.tick >= 61440 && e.tick < 61440 + 30720);
  ok(on1[0].a === 72 + 12 - 0 || on1[0].a === 84, 'ottava 8va raises the pitch: ' + on1[0]?.a);
  const m2 = p.tracks[1].filter(e => e.ty === 9 && e.b > 0 && e.tick >= 61440 + 46080);
  ok(m2.length >= 6, 'grace, tremolo, arpeggio expand to notes: ' + m2.length);
  // solo
  const st2 = [{ ...mkStaves()[0], solo: 1 }, mkStaves()[1]]; const smf2 = D.scoreToMidi(st2, norm(st2, [{ m: 0, v: [[[n('C5', 1)]], [[n('C3', 1)]]] }]), {});
  ok(!parse(smf2).tracks[2].some(e => e.ty === 9) && parse(smf2).tracks[1].some(e => e.ty === 9), 'solo silences the other staves');
}
// repeats + jumps: lazy order equals expandJumps on many random structures
{
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let bad = 0;
  for (let k = 0; k < 400; k++) {
    const N = 4 + Math.floor(rnd() * 12), ms = [];
    for (let i = 0; i < N; i++) { const m = { m: i, v: [[[]]] }; if (rnd() < 0.15) m.rs = 1; if (rnd() < 0.2) { m.bar = 'repend'; if (rnd() < 0.3) m.rep = 3; } if (rnd() < 0.12) m.end = rnd() < 0.5 ? [1] : [2]; if (rnd() < 0.06) m.fl = ['segno']; if (rnd() < 0.06) m.fl2 = ['fine']; if (rnd() < 0.05) m.fl2 = ['tocoda']; if (rnd() < 0.05) m.fl = ['coda']; ms.push(m); }
    if (rnd() < 0.6) ms[N - 1 - Math.floor(rnd() * 3)].fl2 = [['dc', 'ds', 'dcalfine', 'dsalfine', 'dcalcoda', 'dsalcoda'][Math.floor(rnd() * 6)]];
    const want = M.expandJumps(ms, 5000), got = [];
    for await (const i of D.playOrder(0, N - 1, async i => D.measureMeta(ms[i]), { limit: 5000 })) got.push(i);
    if (want.join() !== got.join()) { bad++; if (bad < 4) console.log('order mismatch', JSON.stringify(ms.map(m => ({ ...m, v: undefined }))), want.join(), '|', got.join()); }
  }
  ok(bad === 0, 'lazy playback order equals expandJumps on 400 random scores (' + bad + ' differ)');
}
// ---------- block export equals in-memory export; from-window; locate; index
const makeBlocks = (N, stv) => {
  const S = M.newStreamState(stv); const blocks = [];
  for (let b = 0; b * M.BLOCK < N; b++) {
    const ms = []; for (let i = b * M.BLOCK; i < Math.min(N, (b + 1) * M.BLOCK); i++) { const p = ['C4', 'E4', 'G4', 'B4'][i % 4];
      ms.push({ m: i, v: [[[n(p, 4, { dyn: i % 8 === 0 ? 'p' : i % 8 === 4 ? 'f' : undefined, tie: i % 5 === 0 ? 1 : undefined }), n(p, 4, i % 5 === 0 ? {} : {}), n('D5', 8), n('E5', 8), r(4)]], [[n('C3', 1)]]], ...(i === 100 ? { tmp: 150 } : {}), ...(i % 50 === 49 ? { bar: 'repend' } : {}) }); }
    M.normalizeStream(S, ms); blocks.push(ms);
  }
  return blocks;
};
{
  const stv = mkStaves(), N = 200, blocks = makeBlocks(N, stv), flat = blocks.flat();
  const read = async (a, b) => JSON.parse(JSON.stringify(flat.slice(a, b)));
  const sync = D.scoreToMidi(stv, JSON.parse(JSON.stringify(flat)), {});
  const res = await D.scoreToMidiBlob({ staves: stv, count: N, read });
  const asyncBytes = new Uint8Array(await res.blob.arrayBuffer());
  ok(asyncBytes.length === sync.length && asyncBytes.every((x, i) => x === sync[i]), 'block export equals in-memory export (' + asyncBytes.length + ' bytes)');
  ok(res.measures > N, 'repeats played: ' + res.measures); ok(res.index.length >= 3, 'time index entries ' + res.index.length);
  const part = await D.scoreToMidiBlob({ staves: stv, count: N, read, from: 70, to: 140 });
  const pp = parse(new Uint8Array(await part.blob.arrayBuffer()));
  ok(pp.tracks[1].some(e => e.ty === 9), 'window export from the middle has notes');
  ok(part.measures >= 70, 'window plays its measures: ' + part.measures);
  const mid = await D.locate(res.index, res.seconds / 2, { staves: stv, count: N, read });
  ok(mid >= 0 && mid < N, 'locate gives a measure: ' + mid);
}
// memory: 120k measures streamed without keeping them
{
  const stv = mkStaves(), N = +(process.env.BIGN || 120000); global.gc?.();
  const S = M.newStreamState(stv);
  const read = async (a, b) => { const ms = []; for (let i = a; i < b; i++) ms.push({ m: i, v: [[[n('C5', 4), n('D5', 4, { dyn: 'mf' }), n('E5', 8), n('F5', 8), r(4)]], [[n('C3', 1)]]] }); const s0 = M.streamStateAt({ m: a, ts: [4, 4], ks: 0, tmp: 120, cl: { 0: 'g', 1: 'f' }, kf: 1 }, stv); M.normalizeStream(s0, ms); return ms; };
  void S; let peak = 0; const t = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 20);
  const base = process.memoryUsage().heapUsed;
  const t0 = Date.now(); const res = await D.scoreToMidiBlob({ staves: stv, count: N, read, opts: { repeats: false } }); clearInterval(t);
  peak = Math.max(peak, process.memoryUsage().heapUsed);
  console.log('stream export: ' + N + ' measures, ' + (res.size / 1048576).toFixed(1) + ' MB output, ' + (Date.now() - t0) + ' ms, heap growth ' + ((peak - base) / 1048576).toFixed(1) + ' MB');
  ok(res.measures === N, 'all 120k measures exported'); ok(peak - base < 60 * 1048576, 'heap stays flat during 120k-measure export');
}
// sysex inside a track: the importer must skip exactly its payload (regression: `q += rv()` landed one byte short and garbled every later delta)
{
  const { parseMidi } = await import('../score-midi-import.mjs');
  const trk = [0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0, 0x00, 0xF0, 0x05, 0x7E, 0x7F, 0x09, 0x01, 0xF7, 0x00, 0xF7, 0x02, 0x01, 0xF7, 0x60, 0x90, 62, 100, 0x60, 0x80, 62, 0, 0x00, 0xFF, 0x2F, 0x00];
  const f = new Uint8Array([0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xE0, 0x4D, 0x54, 0x72, 0x6B, 0, 0, 0, trk.length, ...trk]);
  const ev = parseMidi(f).tracks[0].filter(e => e.ty !== undefined).map(e => e.tick + ':' + e.ty + ':' + e.a);
  ok(ev.join() === '0:9:60,96:8:60,192:9:62,288:8:62', 'sysex (F0 and F7 forms) is skipped exactly: ' + ev);
}
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
