// Generates tests/all-features.hmpscore: every KINDS entry, every ARTICS id, every HEADS id, every BARS id, every clef id and the
// header/staff/measure options of FORMAT.md, validated with validateScore(sc, true). Usage: node gen-all-features.mjs [out.hmpscore]
import fs from 'node:fs';
import * as M from '../score-model.mjs';
const { KINDS, ARTICS, HEADS, BARS, o } = M;
const staves = [
  { staff: 0, name: 'Piano', abbr: 'Pno', clef: 'g', prog: 0, ch: 0, join: 'brace', connect: 1, lyric: 1 },
  { staff: 1, name: 'Piano LH', abbr: 'LH', clef: 'f', prog: 0, ch: 0, connect: 1 },
  { staff: 2, name: 'Drums', abbr: 'Dr.', clef: 'p', kind: 'perc', ch: 9, perc: { map: { C5: { midi: 38, name: 'Snare', head: 'x' }, F4: { midi: 36, name: 'Kick' }, G5: { midi: 42, name: 'HiHat', head: 'x' }, A5: { midi: 49, name: 'Crash', head: 'circle-x' } } } },
  { staff: 3, name: 'Guitar', abbr: 'Gtr', clef: 'tab', kind: 'tab', tab: { strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'], capo: 0, frets: 24, stems: 1 } },
  { staff: 4, name: 'Slash', abbr: 'Sl.', clef: 'g', kind: 'rhythm' },
  { staff: 5, name: 'Clefs', abbr: 'Clf', clef: 'g' },
  { staff: 6, name: 'Clarinet', abbr: 'Cl.', clef: 'g', trans: -2, tw: { dia: -1, chr: -2 } },
  { staff: 7, name: 'Hidden', abbr: 'H', clef: 'g', vis: 0 },
  { staff: 8, name: 'Ossia', abbr: 'Oss', clef: 'g', size: 70 },
];
const NS = staves.length;
const hdr = { hmpscore: 2, title: 'All Features', subtitle: 'every kind, articulation, head, bar and clef', composer: 'HMP test', lyricist: 'Lyricist', arranger: 'Arranger', copyright: 'Test file, public domain', tpq: 960, block: 64, measures: 0, staves: NS, app: 'gen-all-features',
  page: { size: 'a4', staff: 7, num: 'every', mmr: 1 }, fonts: { title: { size: 20, b: 1 }, lyric: { size: 10 } }, concert: 0,
  groups: [{ name: 'All', staves: [0, 1], style: 'bracket', barlines: 1 }],
  parts: [{ name: 'Piano', staves: [0, 1] }, { name: 'Clarinet', staves: [6], transpose: 1 }],
  frames: [{ page: 1, x: 150, y: 270, w: 50, txt: 'frame text', just: 'r' }], meta: { source: 'generated' } };
const measures = [];
const rest = { k: 'r', d: 1, full: 1 };
function meas(ev = {}, extra = {}) { // ev: {staffIndex: events | [voices]}
  const m = { m: measures.length, v: staves.map((s, i) => { const e = ev[i]; if (!e) return [[{ ...rest }]]; return Array.isArray(e[0]) ? e : [e]; }), ...extra };
  measures.push(m); return m;
}
const n = (p, d = 4, x = {}) => ({ k: 'n', p, d, ...x });
const c = (p, d = 4, x = {}) => ({ k: 'c', p, d, ...x });
const r = (d = 4, x = {}) => ({ k: 'r', d, ...x });
const scale = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
// ---- A: basics, key/time/tempo header, dynamics, text, rehearsal
meas({ 0: [n('C4', 4, { dyn: 'mf', cs: 'C', ly: ['Hel-', 'One'] }), n('D4', 4, { ar: ['stac'], ly: ['lo', 'two_'] }), n('E4', 4, { ar: ['acc'], ly: ['world', 'x'] }), n('F4', 4, { ar: ['ten'], ly: ['_', 'y'] })], 1: [n('C3', 2), n('G3', 2)], 2: [n('G5', 8), n('G5', 8), n('C5', 8), n('G5', 8), n('G5', 8), n('G5', 8), n('F4', 8), n('G5', 8)], 3: [n('E2', 4, { str: 6, fret: 0 }), n('G2', 4), n('A2', 4), n('D3', 4)], 4: [n('C4', 4, { cs: 'Am7' }), n('C4', 4), n('C4', 4), n('C4', 4)], 5: [n('C4', 1)], 6: [n('D4', 4), n('E4', 4), n('F#4', 4), n('G4', 4)] },
  { ts: [4, 4], ks: 0, tmp: 120, tmpt: 'Allegro', tmpb: 4, rs: 1 });
measures[0].v[0][0].unshift(o('rehearsal', { txt: 'A' }), { k: 'x', txt: 'dolce', pos: 'a' });
measures[0].v[0][0].push({ k: 'x', txt: 'cresc.', pos: 'b' });
// ---- accidentals and key changes
meas({ 0: [n('C#4'), n('C#4'), n('Cn4', 4, { fa: 1 }), n('Bb3', 4, { acc: 'par' })], 1: [c(['C3', 'G3', 'Eb4'], 2, { acc: 'show' }), c(['F#3', 'A3', 'C#4'], 2)] });
meas({ 0: [n('Ebb4', 4, { acc: 'cour' }), n('Ex4'), n('F#4', 4, { acc: 'hide' }), n('G4')], 1: [r(1)] });
for (let ks = -7; ks <= 7; ks += 1) meas({ 0: [n(scale[(ks + 7) % 8], 2), n('E4', 2)], 1: [n('C3', 1)], 5: [n('G4', 1)] }, { ks });
meas({ 0: [n('C4', 1)] }, { ks: 3, ka: [0, 0, 1, 0, -1, 0, 0], kt: 'A', km: 'major' });
meas({ 0: [n('D4', 1)] }, { ks: 0, kt: 'C', km: 'minor' });
// ---- time signatures
const tsList = [[[3, 4], null], [[6, 8], null], [[2, 2], 'cut'], [[4, 4], 'c'], [[5, 4], 'num'], [[8, 8], 'add', [3, 2, 3]], [[12, 8], null], [[9, 16], null], [[4, 4], null]];
for (const [ts, tsd, tsa] of tsList) { const cap = ts[0] * 3840 / ts[1]; const extra = { ts }; if (tsd) extra.tsd = tsd; if (tsa) extra.tsa = tsa; const ev = []; let acc = 0; const d = ts[1] >= 8 ? 8 : 4; while (acc + 3840 / d <= cap) { ev.push(n(scale[ev.length % 8], d)); acc += 3840 / d; } meas({ 0: ev, 1: [r(d, { full: 0 })].concat([]) }, extra); measures[measures.length - 1].v[1] = [[{ k: 'r', d: 1, full: 1 }]]; }
// ---- noteheads (every HEADS id) on treble + chord with per-note heads
for (let i = 0; i < HEADS.length; i += 4) meas({ 0: HEADS.slice(i, i + 4).map((h, k) => n(scale[(i + k) % 8], 4, { hd: h })), 1: [c(['C3', 'E3', 'G3'], 1, { nd: [{ hd: HEADS[(i + 1) % HEADS.length] }, { hd: 'x' }, { hd: 'diamond' }] })] }, i === 0 ? { ts: [4, 4] } : {});
// ---- durations incl. breve, longa, 128th, 256th, dots, ghost, cue
meas({ 0: [n('C5', 0.5, { dt: 0 })], 1: [r(0.5)] }, { ts: [2, 1] });
meas({ 0: [n('D5', 0.25)] }, { ts: [4, 1] });
meas({ 0: [n('C4', 4, { dt: 1 }), n('D4', 8), n('E4', 2, { dt: 2 })] }, { ts: [4, 4] });
meas({ 0: [n('C4', 16), n('D4', 16), n('E4', 16), n('F4', 16), n('G4', 32), n('A4', 32), n('B4', 32), n('C5', 32), n('D5', 64), n('E5', 64), n('F5', 128), n('G5', 128), n('A5', 256), n('B5', 256), r(8), r(8), r(4), r(4)].slice(0, 12).concat([r(2)]) });
meas({ 0: [n('E4', 4, { ghost: 1 }), n('F4', 4, { cue: 1, col: '#c02020' }), r(4, { pos: 2 }), r(4, { ghostr: 1 })], 8: [n('G4', 4), n('A4', 4), n('B4', 4), n('C5', 4)] });
// rests of every duration
meas({ 0: [r(1), ], 1: [r(2), r(4), r(8), r(16), r(32), r(64), r(128), r(256)] }, { ts: [4, 4] });
// ---- stems, beams, tuplets, grace, voices, xst
meas({ 0: [n('C4', 8, { st: 'd' }), n('E4', 8, { st: 'd' }), n('G4', 8), n('C5', 8), n('G4', 8, { bs: 's' }), n('E4', 8, { bs: 'e' }), n('C4', 8, { bs: 'n' }), n('D4', 8, { bm: 0 })] });
meas({ 0: [n('C4', 8, { tp: [3, 2], tb: 'b' }), n('D4', 8, { tp: [3, 2] }), n('E4', 8, { tp: [3, 2] }), n('F4', 4, { tp: [3, 2], tb: 'r' }), n('G4', 4, { tp: [3, 2] }), n('A4', 4, { tp: [3, 2] }), n('B4', 16, { tp: [5, 4] }), n('C5', 16, { tp: [5, 4] }), n('B4', 16, { tp: [5, 4] }), n('A4', 16, { tp: [5, 4] }), n('G4', 16, { tp: [5, 4] }), r(4)] });
meas({ 0: [n('C5', 4, { st: 'n' }), { ...n('D4', 16, { gr: 1, gt: 'acc' }) }, n('E4', 4), { ...n('F4', 8, { gr: 1, gt: 'app' }) }, n('G4', 4), n('A4', 4, {}), { ...n('B4', 8, { gr: 1, gt: 'after' }) }] });
meas({ 0: [[n('C5', 2, { st: 'u' }), n('G4', 2, { st: 'u' })], [n('E4', 4, { st: 'd' }), n('C4', 4, { st: 'd' }), n('D4', 2, { st: 'd' })]], 1: [[n('C3', 1)], [n('E2', 1)]] });
meas({ 0: [n('C4', 8), n('G3', 8, { xst: 1 }), n('E4', 8), n('G3', 8, { xst: 1 }), r(2)], 1: [r(2), r(2)] });
meas({ 0: [n('C4', 4, { off: [1, 1], col: '#2060d0' }), n('D4', 4, { sld: 'd', sl: 1 }), n('E4', 4, { sl: -1 }), n('F4', 4, { tie: 1, tied: 'u' })] });
meas({ 0: [n('F4', 4, { tie: 1 }), n('F4', 2, { slp: 'd', sl: 1 }), n('A4', 4, { sl: -1 })] });
// ---- articulations (every ARTICS id), four per measure, alternating stem directions
for (let i = 0; i < ARTICS.length; i += 4) meas({ 0: ARTICS.slice(i, i + 4).map((a, k) => n(scale[(i + k) % 8], 4, { ar: [a], st: (i / 4 + k) % 2 ? 'd' : 'u' })), 4: [c(['C4', 'E4', 'G4'], 1, { ar: [ARTICS[i], 'arp'] })] });
meas({ 0: [n('C4', 4, { ar: ['stac', 'ten'], fg: ['1'], sn: [2] }), c(['C4', 'E4', 'G4'], 4, { fg: ['1', '3', '5'], ar: ['arp-up'] }), n('E4', 4, { dv: 'cresc.' }), n('F4', 4, { ar: ['trem3', 'fer'] })], 1: [r(1)] });
// ---- every kind of the generic event
const sample = {
  ottava: { n: 8, len: 3840 }, hairpin: { dir: '<', from: 'p', to: 'f', len: 3840 }, trill: { len: 3840, acc: 'b' }, pedal: { len: 3840, style: 'ped' }, gliss: { len: 1920, wavy: 1 },
  tremolo: { n: 3, len: 960 }, bracket: { len: 3840, txt: 'rit.' }, volta: { len: 3840, txt: '1.' }, slurx: { len: 1920, up: 1, phrase: 1 }, lyricx: { len: 1920 },
  clef: { c: 'f' }, key: { ks: 2 }, time: { ts: [3, 4] }, tempo: { bpm: 90, base: 4, txt: 'Andante', var: 'rit' }, dyn: { v: 'sfz', pos: 'b' }, text: { txt: 'text kind', pos: 'a', just: 'l', frame: 'box' },
  expr: { txt: 'espressivo', style: 'ensemble' }, pstyle: { style: 'Legato' }, rehearsal: { txt: 'B', box: 1 }, flow: { f: 'segno' }, chord: { s: 'F#m7b5/C', gd: { fr: 3, frets: [-1, 0, 2, 2, 1, 0], barre: { fret: 3, from: 1, to: 5 } } },
  fb: { f: ['6', '4#'] }, breath: { style: 'comma' }, caesura: {}, fermata: { style: 'long' }, mpc: { cc: 7, val: 90 }, instr: { prog: 40, name: 'Violin' }, sysex: { hex: 'F07E7F0901F7' }, swing: { r: 0.6, d: 8 }, human: { tm: 5, vl: 5 },
  pedalpt: { s: 'down' }, bar: { style: 'dashed' }, break: { f: 'nosys' }, fingering: { f: ['1', '2'] }, string: { s: [3] }, bend: { pts: [[0, 0], [0.5, 1]] }, harm: { kind: 'art' }, cue: { txt: 'Fl.' }, fmark: { src: 'x', name: 'mark', txt: 'fmark' },
  end: { of: 'ottava' }, unk: { src: 'nwctxt', raw: '|Foo|Bar:1' },
};
for (const kd of Object.keys(KINDS)) {
  const props = { ...(sample[kd] || {}) }; for (const rq of KINDS[kd].req || []) if (props[rq] === undefined) props[rq] = 1;
  meas({ 0: [o(kd, props), n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)], 1: [o(kd === 'pedal' || kd === 'pedalpt' ? 'pedal' : 'dyn', kd === 'pedal' ? { len: 3840 } : { v: 'p' }), n('C3', 1)] });
}
// open-ended spans closed by an `end` event, mid-measure clef/key/time/bar
meas({ 0: [o('ottava', { n: -8, len: -1 }), n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)] });
meas({ 0: [n('G4', 4), n('A4', 4), o('end', { of: 'ottava' }), n('B4', 4), n('C5', 4)] });
meas({ 0: [n('C4', 4), o('clef', { c: 'f' }), n('C3', 4), o('key', { ks: -3 }), n('Eb3', 4), o('time', { ts: [3, 4] }), n('G3', 4)], 4: [n('C4', 4), o('bar', { style: 'double' }), n('D4', 4), n('E4', 2)] }, { ts: [4, 4] });
meas({ 0: [n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)] }, { ks: 0, ts: [4, 4] });
// ---- barlines (every BARS id) with left bars
BARS.forEach((b, i) => meas({ 0: [n(scale[i % 8], 2), n(scale[(i + 2) % 8], 2)], 1: [n('C3', 1)], 2: [n('C5', 2), n('G5', 2)] }, { bar: b, ...(i === 3 ? { rep: 3 } : {}), ...(i % 5 === 1 ? { bl: 'double' } : {}) }));
// ---- repeats, voltas, flow marks, mmr, pickup, breaks, number override
meas({ 0: [n('C4', 1)] }, { rs: 1 });
meas({ 0: [n('D4', 1)] }, { end: [1], bar: 'repend', endt: '1.-2.' });
meas({ 0: [n('E4', 1)] }, { end: [2], endc: 1 });
meas({ 0: [n('F4', 1)] }, { fl: ['segno'], nn: '99' });
meas({ 0: [n('G4', 1)] }, { fl2: ['dsalcoda'], sb: 1 });
meas({ 0: [n('A4', 1)] }, { fl: ['coda', 'tocoda'] });
meas({ 0: [r(1, { full: 1 })], 1: [r(1, { full: 1 })] }, { mmr: 4 }); for (let i = 0; i < 3; i++) meas({});
meas({ 0: [n('B4', 1)] }, { pb: 1, nn: '' });
meas({ 0: [n('C4', 4)] }, { pick: 1 });
// ---- clef zoo on staff 5 (every clef id incl. octave and explicit lines)
const clefs = ['g', 'f', 'c', 't', 'p', 'g-8', 'g+8', 'g-15', 'g+15', 'f-8', 'f+8', 'c1', 'c2', 'c3', 'c4', 'c5', 'g1', 'f3', 'f5', 'tab', 'n', 'g'];
clefs.forEach((cl, i) => meas({ 5: [n('C4', 2), n('E4', 2)], 0: [n(scale[i % 8], 1)] }, { cl: { 5: cl } }));
// ---- long ties and slurs crossing system breaks
for (let i = 0; i < 14; i++) meas({ 0: [n('E4', 4, i === 0 ? { sl: 1, tie: 1 } : i === 13 ? { sl: -1 } : { tie: i < 12 }), n('E4', 4, { tie: 1 }), n('G4', 4), n('A4', 4)], 1: [n('C3', 1)] });
// ties across barlines and system breaks: the last note of every measure is tied to the first of the next
for (let i = 0; i < 12; i++) meas({ 0: [n('C5', 4), n('D5', 4), n('E5', 4), c(['C5', 'G5'], 4, { tie: 1 })], 1: [n('C3', 2), c(['E3', 'G3'], 2, { nd: [{ tie: 1 }, {}] })] });
meas({ 0: [c(['C5', 'G5'], 1)], 1: [n('C3', 1)] });
// ---- lyrics with hyphen, melisma, elision, 3 verses
meas({ 0: [n('C4', 4, { ly: ['Glo-', 'A-', 'un'] }), n('D4', 4, { ly: ['ri-', 'ma-', 'de'] }), n('E4', 4, { ly: ['a_', 'zing', 'ter~a'] }), n('F4', 4, { ly: ['', 'grace', 'x'] })] });
// ---- end
meas({ 0: [n('C4', 1)] }, { bar: 'final' });
// states and keyframes
const sc = M.normalizeScore({ hdr, staves, measures });
// validateEvent rejects len:-1 (open-ended spans, FORMAT.md) -- reported in REQUESTS.md; tolerate exactly those
const bad = M.validateScore(sc, true).filter(b => !(/: len$/.test(b) && sc.measures[+/^m(\d+)/.exec(b)[1]].v.some(sv => sv.some(v => v.some(e => e.len === -1)))));
if (bad.length) { console.error('validation problems:', bad.slice(0, 10)); process.exit(1); }
const out = [M.lineOf(sc.hdr), ...sc.staves.map(M.lineOf), ...sc.measures.map(M.lineOf)].join('\n') + '\n';
const path = process.argv[2] || new URL('./all-features.hmpscore', import.meta.url).pathname;
fs.writeFileSync(path, out);
console.log('measures', sc.measures.length, 'bytes', out.length, 'kinds', Object.keys(KINDS).length, 'artics', ARTICS.length, 'heads', HEADS.length, 'bars', BARS.length, 'clefs', clefs.length);
