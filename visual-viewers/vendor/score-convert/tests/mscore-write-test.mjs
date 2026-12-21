// MuseScore writer tests: export (.mscx / .mscz) -> own reader -> same structure; XML well-formedness. Run: node mscore-write-test.mjs
globalThis.HMP_SCORE_DEBUG = false;
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { convertLines } from '../gpl/convert.js';
import { exportLines } from '../gpl/export.js';
import { Sax } from '../gpl/xml-sax.js';
const dir = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async g => { const a = []; for await (const l of g) a.push(l); return a; };
const enc = s => new TextEncoder().encode(s);

// synthetic score in .hmpscore form (2 staves, voices, tuplet, ties, slurs, hairpin, ottava, volta, repeats, lyrics, jumps, quarter tone, transposing)
const L = [];
L.push(JSON.stringify({ hmpscore: 2, title: 'Round <Trip> & "Co"', composer: 'C. Omposer', tpq: 960, block: 64, measures: 5, staves: 3, app: 'test', page: { size: 'a4', orient: 'p', staff: 7 } }));
L.push(JSON.stringify({ staff: 0, name: 'Piano', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64, brace: 1 }));
L.push(JSON.stringify({ staff: 1, name: 'Piano LH', clef: 'f', prog: 0, ch: 1, trans: 0, vol: 100, pan: 64 }));
L.push(JSON.stringify({ staff: 2, name: 'Clarinet', clef: 'g', prog: 71, ch: 2, trans: -2, tw: { dia: -1, chr: -2 }, vol: 90, pan: 30 }));
const n = (p, d, x = {}) => Object.assign({ k: 'n', p, d }, x);
const r = (d, x = {}) => Object.assign({ k: 'r', d }, x);
const M = [
  { m: 0, ts: [4, 4], ks: 2, tmp: 96, cl: { 0: 'g', 1: 'f', 2: 'g' }, kf: 1, v: [
    [[n('C5', 4, { dyn: 'mf', sl: 1, ly: 'Hel-', tie: 1 }), n('C5', 4, { sl: -1, ly: 'lo' }), { k: 'o', t: 'hairpin', dir: '<', len: 1920 }, n('E5', 8, { tp: [3, 2], ar: ['stac'] }), n('F#5', 8, { tp: [3, 2] }), n('G5', 8, { tp: [3, 2] }), n('A5', 4, { gr: 1, gt: 'acc' }), n('A5', 4, { ar: ['fer'] })], [r(2), n('G3', 2, { hd: 'x' })]],
    [[{ k: 'c', p: ['C3', 'E3', 'G3'], d: 1 }]],
    [[n('D5', 4), n('E5', 4), r(2)]],
  ] },
  { m: 1, rs: 1, v: [
    [[{ k: 'o', t: 'ottava', n: 8, len: 1920 }, n('C5', 4), n('D5', 4), n('E5', 4), n('F5', 4), { k: 'x', txt: 'dolce', pos: 'a' }]],
    [[r(1, { full: 1 })]],
    [[r(1, { full: 1 })]],
  ] },
  { m: 2, end: [1], bar: 'repend', rep: 2, v: [
    [[n('G4', 2, { dt: 1, tie: 1 }), n('G4', 4)]],
    [[n('C3', 1)]],
    [[r(1, { full: 1 })]],
  ] },
  { m: 3, end: [2], v: [
    [[n('Dqs4', 2), n('A4', 2)].map(e => e.p === 'Dqs4' ? n('D4', 2, { qa: -1 }) : e)],
    [[r(1, { full: 1 })]],
    [[r(1, { full: 1 })]],
  ], fl: ['segno'] },
  { m: 4, bar: 'final', v: [
    [[n('C5', 1)], [r(2), n('E4', 2)]],
    [[r(1, { full: 1 })]],
    [[r(1, { full: 1 })]],
  ] },
];
for (const m of M) L.push(JSON.stringify(m));

const norm = j => {
  const o = [];
  for (const m of j.filter(x => x.m !== undefined)) m.v.forEach((sv, si) => sv.forEach((voice, vi) => {
    for (const e of voice) { if (e.k === 'n' || e.k === 'c' || e.k === 'r') { const f = { m: m.m, si, vi, k: e.k, p: e.p && (Array.isArray(e.p) ? e.p.slice().sort().join('+') : e.p), d: e.d, dt: e.dt || 0, tp: e.tp ? e.tp.join(':') : '', tie: e.tie ? 1 : 0, sl: e.sl || 0, gr: e.gr ? 1 : 0, ly: e.ly || '', dyn: e.dyn || '', qa: e.qa || 0 }; if (e.k === 'r' && e.full) f.d = 'full'; o.push(JSON.stringify(f)); } }
  }));
  return o;
};
const run = async (lines, label) => {
  const xml = (await all(exportLines(lines, 'mscx'))).join('\n');
  // well-formedness via the streaming parser (balanced, matching names)
  const stack = []; let bad = '';
  const sax = new Sax({ open(n) { stack.push(n); }, close(n) { const t = stack.pop(); if (t !== n) bad = `${t} vs ${n}`; }, text() {} });
  try { sax.feed(xml); } catch (e) { bad = String(e); }
  ok(!bad && !stack.length, label + ' xml balanced ' + bad);
  ok(/<museScore version="4\./.test(xml), label + ' version 4.x');
  return xml;
};
const xml = await run(L, 'synthetic');
fs.writeFileSync(process.env.HMP_MSCX_OUT || '/dev/null', xml);
const back = (await all(convertLines(enc(xml), 'mscx'))).map(l => JSON.parse(l));
const a = norm(L.map(l => JSON.parse(l))), b = norm(back);
// the reader splits nothing: event lists must match, except that rests/padding may differ
const strip = x => x.filter(s => !/"k":"r"/.test(s));
const sa = strip(a), sb = strip(b);
ok(sa.length === sb.length, `same number of notes ${sa.length} vs ${sb.length}`);
for (let i = 0; i < Math.min(sa.length, sb.length); i++) if (sa[i] !== sb[i]) { ok(false, `note ${i}: ${sa[i]} != ${sb[i]}`); break; }
ok(back[0].title === 'Round <Trip> & "Co"' && back[0].composer === 'C. Omposer', 'title/composer round trip: ' + back[0].title);
ok(back[0].staves === 3, 'three staves');
ok(back[3].trans === -2 && back[3].prog === 71 && back[3].vol === 90 && back[3].pan === 30, 'clarinet instrument values ' + JSON.stringify(back[3]));
ok(back[1].join === 'brace' || back[0].groups, 'brace group');
ok(back[2].clef === 'f', 'bass clef');
const bm = k => back.find(o => o.m === k);
ok(bm(0).ks === 2 && bm(0).ts[0] === 4 && bm(0).tmp === 96, 'key/time/tempo');
ok(bm(1).rs === 1 && bm(2).bar === 'repend' && JSON.stringify(bm(2).end) === '[1]' && JSON.stringify(bm(3).end) === '[2]', 'repeats and voltas');
ok(bm(4).bar === 'final', 'final bar');
ok(bm(0).v[0][0].some(e => e.t === 'hairpin') && bm(0).v[0][0].some(e => e.t === 'end' && e.of === 'hairpin') || bm(1).v[0][0].some(e => e.t === 'end' && e.of === 'hairpin'), 'hairpin written as spanner');
ok(bm(1).v[0][0].some(e => e.t === 'ottava' && e.n === 8), 'ottava');
const p1 = bm(1).v[0][0].filter(e => e.k === 'n').map(e => e.p).join(',');
ok(p1 === 'C5,D5,E5,F5', 'ottava notes keep written pitch ' + p1);
ok(bm(0).v[0][0].some(e => e.dyn === 'mf'), 'dynamic');
ok(bm(3).v[0][0].some(e => e.qa === -1), 'quarter tone survives');
ok(bm(0).v[0][0].some(e => e.ar && e.ar.includes('fer')), 'fermata');
ok(bm(0).v[0][0].some(e => e.gr && e.gt === 'acc'), 'grace');
ok(bm(0).v[2] && bm(0).v[2][0][0].p === 'D5', 'transposed staff written pitch');
ok(bm(4).v[0].length === 2, 'second voice survives');
ok(back.some(o => o.m === 3 && o.v[0][0].some(e => e.t === 'flow' && e.f === 'segno')), 'segno marker');
ok(back.some(o => o.m === 1 && o.v[0][0].some(e => e.k === 'x' && e.txt === 'dolce')), 'text');
// the written file reads back unchanged after a second round trip
const xml2 = (await all(exportLines((await all(convertLines(enc(xml), 'mscx'))), 'mscx'))).join('\n');
const back2 = (await all(convertLines(enc(xml2), 'mscx'))).map(l => JSON.parse(l));
ok(JSON.stringify(norm(back2)) === JSON.stringify(norm(back)), 'second round trip is stable');

// .mscz: zip with container.xml and the score, readable by the own reader and by node's unzip
const zb64 = (await all(exportLines(L, 'mscz'))).filter(l => !l.startsWith('#warn:')).join('');
const zbytes = new Uint8Array(Buffer.from(zb64, 'base64'));
ok(zbytes[0] === 0x50 && zbytes[1] === 0x4b, 'mscz is a zip');
const zback = (await all(convertLines(zbytes, 'mscz'))).map(l => JSON.parse(l));
ok(JSON.stringify(norm(zback)) === JSON.stringify(norm(back)), 'mscz reads back like the mscx');
const tmp = path.join(process.env.TMPDIR || '/tmp', 'hmp-ms-' + process.pid + '.mscz');
fs.writeFileSync(tmp, zbytes);
import { execFileSync } from 'node:child_process';
try { const lst = execFileSync('python3.12', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print(",".join(z.namelist()));import xml.dom.minidom as m;[m.parseString(z.read(n)) for n in z.namelist()]', tmp]).toString(); ok(/^None\nMETA-INF\/container.xml,/.test(lst), 'python zip + xml parse ok: ' + lst.trim()); } catch (e) { ok(false, 'python zipfile check ' + e.message); }
fs.unlinkSync(tmp);

// existing samples: sample.mscx / rich.musicxml / melody.nwctxt convert -> export -> import without failure and with the same note count
for (const [f, ext] of [['sample.mscx', 'mscx'], ['rich.musicxml', 'musicxml'], ['melody.nwctxt', 'nwctxt']]) {
  const src = (await all(convertLines(new Uint8Array(fs.readFileSync(path.join(dir, f))), ext)));
  const x = await run(src, f);
  const rb = (await all(convertLines(enc(x), 'mscx'))).map(l => JSON.parse(l));
  const cnt = j => j.filter(o => o.m !== undefined).flatMap(m => m.v.flatMap(sv => sv.flat())).filter(e => (e.k === 'n' || e.k === 'c') && !e.gr).length;
  const c0 = cnt(src.map(l => JSON.parse(l))), c1 = cnt(rb);
  ok(c0 === c1, `${f}: note count ${c0} -> ${c1}`);
}
// garbage input still gives the friendly error
try { await all(exportLines(['not json'], 'mscx')); ok(false, 'garbage should fail'); } catch (e) { ok(/^This /.test(e.friendly || ''), 'friendly error for garbage'); }
console.log(`mscore-write: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
