// Playback extras: node tests/playback-ext.test.mjs  (byte-level checks on the exported MIDI; no browser needed)
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { createHash } from 'node:crypto';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x }), o = (t, x = {}) => ({ k: 'o', t, ...x });
const stv = () => [{ staff: 0, name: 'RH', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
const mk = (voice, extra = {}) => { const ms = [{ m: 0, v: [[voice]], ts: [4, 4], ks: 0, tmp: 120, ...extra }]; M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms }); return ms; };
const exp = (ms, opts = {}) => D.scoreToMidi(stv(), ms, { repeats: false, ...opts });
const md5 = b => createHash('md5').update(b).digest('hex');
// tiny SMF reader -> per track [{t, b:[bytes]}]
function read(b) {
  let p = 14; const tr = [];
  while (p < b.length) {
    const len = (b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]; let q = p + 8; const end = q + len, ev = []; let t = 0, rs = 0;
    const vlq = () => { let v = 0, c; do { c = b[q++]; v = (v << 7) | (c & 127); } while (c & 128); return v; };
    while (q < end) {
      t += vlq(); let s = b[q]; if (s & 128) { q++; rs = s; } else s = rs;
      if (s === 0xFF) { const ty = b[q++], l = vlq(); ev.push({ t, b: [0xFF, ty, ...b.slice(q, q + l)] }); q += l; }
      else if (s === 0xF0) { const l = vlq(); q += l; }
      else { const k = (s & 0xF0) === 0xC0 || (s & 0xF0) === 0xD0 ? 1 : 2; ev.push({ t, b: [s, ...b.slice(q, q + k)] }); q += k; }
    }
    tr.push(ev); p = end;
  }
  return tr;
}
const ons = (tr, ch = 0) => tr.filter(e => e.b[0] === (0x90 | ch) && e.b[2] > 0);
const tempos = tr => tr.filter(e => e.b[0] === 0xFF && e.b[1] === 0x51).map(e => ({ t: e.t, bpm: Math.round(6e7 / ((e.b[2] << 16) | (e.b[3] << 8) | e.b[4])) }));
const base = () => mk([n('C5', 4), n('D5', 4), n('E5', 4), n('F5', 4)]);
const eighths = () => mk([n('C5', 8), n('D5', 8), n('E5', 8), n('F5', 8), n('G5', 8), n('A5', 8), n('B5', 8), n('C6', 8)]);
const DEF = {};   // explicit pbSettings keep the tests independent of any localStorage

// ---- defaults leave the bytes identical (old goldens)
{
  const a = exp(base()), b = exp(base(), { pbSettings: DEF }), c = exp(base(), { pbSettings: { metro: 0, speed: 100, swing: 50, human: 0, fermata: 1, fermataFactor: 2, ornaments: 1, pedal: 1, countIn: 0 } });
  ok(md5(a) === md5(b) && md5(a) === md5(c), 'defaults: identical bytes');
  ok(md5(a) === md5(exp(base(), { pbOff: true })), 'pbOff: identical bytes');
  const a2 = exp(base(), { playback: true, pbSettings: DEF }); ok(md5(a) === md5(a2), 'playback:true with defaults: identical bytes');
}
// ---- metronome
{
  const t = read(exp(base(), { playback: true, pbSettings: { metro: 1 } })), cl = ons(t[0], 9);
  ok(cl.length === 4, 'metronome: 4 clicks in 4/4 (' + cl.length + ')');
  ok(cl[0].b[1] === 76 && cl[1].b[1] === 77 && cl[0].b[2] > cl[1].b[2], 'metronome: accent on beat 1');
  ok(cl.map(e => e.t).join() === '0,15360,30720,46080', 'metronome: on the beats');
  const six = mk([n('C5', 4, { dt: 1 }), n('C5', 4, { dt: 1 })], { ts: [6, 8] });
  ok(ons(read(exp(six, { playback: true, pbSettings: { metro: 1 } }))[0], 9).length === 2, 'metronome: 6/8 clicks twice');
  ok(ons(read(exp(base(), { pbSettings: { metro: 1 } }))[0], 9).length === 0, 'metronome: not in an export');
  const v = ons(read(exp(base(), { playback: true, pbSettings: { metro: 1, metroVol: 40 } }))[0], 9); ok(v[0].b[2] === 40, 'metronome: volume');
}
// ---- count-in
{
  const t = read(exp(base(), { playback: true, pbSettings: { countIn: 2 } })), cl = ons(t[0], 9), nt = ons(t[1]);
  ok(cl.length === 8, 'count-in: 2 bars = 8 clicks'); ok(nt[0].t === 122880, 'count-in: music starts after 2 bars (' + nt[0].t + ')');
  ok(tempos(t[0])[0].t === 0 && tempos(t[0])[0].bpm === 120, 'count-in: tempo at 0');
  ok(ons(read(exp(base(), { pbSettings: { countIn: 1 } }))[0], 9).length === 0, 'count-in: not exported by default');
  const e = read(exp(base(), { pbSettings: { countIn: 1, countInExport: 1 } })); ok(ons(e[0], 9).length === 4 && ons(e[1])[0].t === 61440, 'count-in: exported when asked');
  ok(ons(read(exp(base(), { playback: true, pbChain: true, pbSettings: { countIn: 2 } }))[0], 9).length === 0, 'count-in: not on a chained window');
  const sec = D.scoreToMidi; void sec;
}
// ---- speed
{
  const t = read(exp(base(), { playback: true, pbSettings: { speed: 200 } })); ok(tempos(t[0])[0].bpm === 240, 'speed 200%: tempo 240');
  const h = read(exp(base(), { playback: true, pbSettings: { speed: 50 } })); ok(tempos(h[0])[0].bpm === 60, 'speed 50%: tempo 60');
  ok(ons(h[1]).map(e => e.b[1]).join() === ons(read(exp(base()))[1]).map(e => e.b[1]).join() && ons(h[1]).map(e => e.t).join() === ons(read(exp(base()))[1]).map(e => e.t).join(), 'speed: notes and ticks unchanged');
  ok(md5(exp(base(), { pbSettings: { speed: 200 } })) === md5(exp(base())), 'speed: not in an export');
}
// ---- swing
{
  const t = ons(read(exp(eighths(), { pbSettings: { swing: 67 } }))[1]); ok(t[1].t === 7680 + Math.round(15360 * 0.17), 'swing 67%: off-beat eighth is late (' + t[1].t + ')');
  const st = ons(read(exp(eighths(), { pbSettings: { swing: 67, swingUnit: 16 } }))[1]); ok(st[1].t === 7680, 'swing unit 16 leaves eighths');
  ok(ons(read(exp(eighths()))[1])[1].t === 7680, 'no swing: straight');
}
// ---- humanize (deterministic)
{
  const a = exp(eighths(), { pbSettings: { human: 100, humanVel: 100 } }), b = exp(eighths(), { pbSettings: { human: 100, humanVel: 100 } });
  ok(md5(a) === md5(b), 'humanize: deterministic'); ok(md5(a) !== md5(exp(eighths())), 'humanize: changes the file');
  const t = ons(read(a)[1]); ok(new Set(t.map(e => e.b[2])).size > 1, 'humanize: velocities vary'); ok(t.every((e, i) => Math.abs(e.t - i * 7680) <= 960), 'humanize: timing within the limit');
}
// ---- fermata
{
  const fm = () => mk([n('C5', 4, { ar: ['fer'] }), n('D5', 4), n('E5', 4), n('F5', 4)]);
  const t = tempos(read(exp(fm()))[0]), t3 = tempos(read(exp(fm(), { pbSettings: { fermataFactor: 3 } }))[0]), t0 = tempos(read(exp(fm(), { pbSettings: { fermata: 0 } }))[0]);
  ok(t[0].bpm === 60, 'fermata default 2x: tempo halves'); ok(t3[0].bpm === 40, 'fermata factor 3 (x1.5 of fer=2 -> ' + t3[0].bpm + ')' ) ;
  ok(t0.length === 1 && t0[0].bpm === 120, 'fermata off');
}
// ---- tempo words
{
  const w = () => mk([n('C5', 4), o('text', { txt: 'rit.' }), n('D5', 4), n('E5', 4), n('F5', 4)]);
  ok(tempos(read(exp(w()))[0]).length === 1, 'tempo words off by default');
  const w3 = w(); w3.push({ m: 1, v: [[[n('C5', 1)]]] }); M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: w3 });
  const t = tempos(read(exp(w3, { pbSettings: { tempoWords: 1, ritAmount: 25, ritBars: 1 } }))[0]);
  ok(t.length > 2 && t[t.length - 1].bpm === 90 && t[1].bpm < 120, 'rit.: steps down to 90 (' + t.map(x => x.bpm) + ')');
  const w2 = mk([n('C5', 4), o('text', { txt: 'rit.' }), n('D5', 4), n('E5', 4), n('F5', 4)]); w2.push({ m: 1, v: [[[o('text', { txt: 'a tempo' }), n('C5', 1)]]] });
  M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: w2 });
  const ta = tempos(read(exp(w2, { pbSettings: { tempoWords: 1, ritBars: 2 } }))[0]); ok(ta[ta.length - 1].bpm === 120 && ta[ta.length - 1].t === 61440, 'a tempo: back to 120 at the bar (' + JSON.stringify(ta[ta.length - 1]) + ')');
  const ac = tempos(read(exp(mk([o('text', { txt: 'accel.' }), n('C5', 1)]), { pbSettings: { tempoWords: 1 } }))[0]); ok(ac[ac.length - 1].bpm > 120, 'accel.: speeds up');
}
// ---- dynamic words
{
  const d = ws => mk([o('dyn', { v: 'p' }), n('C5', 4), o('text', { txt: ws }), n('D5', 4), n('E5', 4), n('F5', 4)]);
  const v0 = ons(read(exp(d('cresc.')))[1]).map(e => e.b[2]), v1 = ons(read(exp(d('cresc.'), { pbSettings: { dynWords: 1 } }))[1]).map(e => e.b[2]);
  ok(v0.every(x => x === v0[0]), 'cresc. word off: flat'); ok(v1[3] > v1[1] && v1[1] >= v1[0], 'cresc. word: velocities rise (' + v1 + ')');
  const v2 = ons(read(exp(d('dim.'), { pbSettings: { dynWords: 1 } }))[1]).map(e => e.b[2]); ok(v2[3] < v2[1], 'dim. word: velocities fall (' + v2 + ')');
}
// ---- glissando as pitch bend
{
  const g = () => mk([o('gliss', { len: 15360 }), n('C5', 4), n('G5', 4), r(2)]);
  const off = read(exp(g()))[1].filter(e => (e.b[0] & 0xF0) === 0xE0), on = read(exp(g(), { pbSettings: { gliss: 1 } }))[1].filter(e => (e.b[0] & 0xF0) === 0xE0);
  ok(off.length === 0, 'gliss off: no bend'); ok(on.length > 3, 'gliss on: bend stream (' + on.length + ')');
  const last = on[on.length - 1]; ok(last.b[1] === 0 && last.b[2] === 64, 'gliss: bend reset to centre');
}
// ---- ornaments switch, pedal switch, grace length
{
  const tr = () => mk([n('C5', 1, { ar: ['trill'] })]);
  ok(ons(read(exp(tr()))[1]).length > 4, 'trill alternates'); ok(ons(read(exp(tr(), { pbSettings: { ornaments: 0 } }))[1]).length === 1, 'ornaments off: plain note');
  const pd = () => mk([o('pedalpt', { s: 'down' }), n('C5', 2), o('pedalpt', { s: 'up' }), n('D5', 2)]);
  const cc = t => t.filter(e => (e.b[0] & 0xF0) === 0xB0 && e.b[1] === 64);
  ok(cc(read(exp(pd()))[1]).length === 2, 'pedal CC64 events'); ok(cc(read(exp(pd(), { pbSettings: { pedal: 0 } }))[1]).length === 0, 'pedal off');
  const gr = () => mk([n('D5', 16, { gr: 1 }), n('C5', 2), r(2)]); const g1 = ons(read(exp(gr(), { pbSettings: { graceTicks: 120 } }))[1]);
  ok(g1[1].t === 1920, 'grace length setting (' + g1[1].t + ')');
}
// ---- mid-staff sound change switch
{
  const ins = () => mk([n('C5', 4), o('instr', { prog: 40 }), n('D5', 4), r(2)]); const pc = t => t.filter(e => (e.b[0] & 0xF0) === 0xC0);
  ok(pc(read(exp(ins()))[1]).length === 2, 'program change at its time'); ok(pc(read(exp(ins(), { pbSettings: { instr: 0 } }))[1]).length === 1, 'instr off');
}
// ---- settings: normalize / loop
{
  const P = await import('../score-playback-ext.mjs');
  ok(P.normalize({ speed: 999, countIn: 9, swing: 10, metroSound: 'x' }).speed === 200 && P.normalize({ countIn: 9 }).countIn === 2 && P.normalize({ swing: 10 }).swing === 50 && P.normalize({ metroSound: 'x' }).metroSound === 'wood', 'normalize clamps');
  ok(P.loopRange({ loop: 1, loopFrom: 3, loopTo: 5 }, 10, 0).b === 4 && P.loopRange({ loop: 1, loopFrom: 3, loopTo: 5 }, 10, 7) === null && P.loopRange({ loop: 0 }, 10, 0) === null, 'loopRange');
}
// ---- block export (the player path) gets the same options
{
  const ms = base(), res = await D.scoreToMidiBlob({ staves: stv(), hdr: M.defaultHeader(), count: ms.length, read: async (a, b) => ms.slice(a, b), opts: { playback: true, pbSettings: { countIn: 1, speed: 200 } } });
  const t = read(new Uint8Array(await res.blob.arrayBuffer())); ok(ons(t[0], 9).length === 4 && tempos(t[0])[0].bpm === 240, 'blob export: count-in + speed');
  ok(Math.abs(res.index[0].sec - 1) < 1e-6, 'blob export: index seconds include the count-in (' + res.index[0].sec + ')');
}
// exported MIDI is deterministic: saved user prefs (swing, grace ticks, ornaments off ...) only change the PLAYER or an explicit 'include playback options' export
{ const PB = await import('../score-playback-ext.mjs'), store = new Map(); globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const tr = () => mk([n('C5', 8, { ar: ['trill'] }), n('D5', 8), n('E5', 8, { gr: 1, gt: 'acc' }), n('F5', 4), r(2)]);
  const none = md5(exp(tr(), { pbOff: true })); PB.save({ ...PB.DEFAULTS, ornaments: false, swing: 66, graceTicks: 120, human: 20 });
  ok(md5(exp(tr())) === none && md5(exp(tr(), {})) === none, 'plain export ignores the saved Playback prefs');
  ok(md5(exp(tr(), { playback: true })) !== none, 'the player still uses the prefs');
  ok(md5(exp(tr(), { pbPrefs: true })) !== none, 'explicit pbPrefs export includes them');
  const A = await import('../score-export-audio.mjs'); ok(A.defaultAudioOptions().pbPrefs === false && A.normalizeAudioOptions({}).pbPrefs === false && A.normalizeAudioOptions({ pbPrefs: 1 }).pbPrefs === true, 'audio export: prefs only on explicit request');
  PB.save({ ...PB.DEFAULTS, countInExport: true, countIn: 2 }); ok(md5(exp(tr())) === none, 'countInExport pref alone no longer changes plain MIDI export'); ok(md5(exp(tr(), { pbPrefs: true })) !== none, 'countInExport honoured when explicitly included');
  delete globalThis.localStorage; }
// fall/doit on a staff with pad rests (np:1) follows the staff's own clock (S.off)
{
  const ms = [{ m: 0, v: [[[r(4, { np: 1 }), r(4, { np: 1 }), r(4, { np: 1 }), r(4, { np: 1 })]]], ts: [4, 4], ks: 0, tmp: 120 }, { m: 1, v: [[[n('C5', 1, { ar: ['fall'] })]]], ts: [4, 4], ks: 0, tmp: 120 }];
  M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms });
  const t = read(D.scoreToMidi(stv(), ms, { repeats: false }))[1], on = ons(t, 0)[0], bends = t.filter(e => e.b[0] === 0xE0 && !(e.b[1] === 0 && e.b[2] === 0x40));
  ok(on && bends.length > 0 && bends.every(e => e.t >= on.t && e.t <= on.t + 61456), 'fall on a pad-rest staff: bends sit inside the note (note ' + (on && on.t) + ', first bend ' + (bends[0] && bends[0].t) + ')');
}
// quarter-tone notes: ornaments play (on the pooled channel), pedal/reverb/chorus follow, bends return to the centre; a user bend never leaks past the end
{
  const stq = () => [{ staff: 0, name: 'RH', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64, rev: 50, cho: 30 }];
  const e = n('C5', 1, { ar: ['trill'], qa: 1 }); const ms = [{ m: 0, v: [[[o('pedalpt', { s: 'down' }), e]]], ts: [4, 4], ks: 0, tmp: 120 }];
  M.normalizeScore({ hdr: M.defaultHeader(), staves: stq(), measures: ms });
  const t = read(D.scoreToMidi(stq(), ms, { repeats: false }))[1], chs = new Set(t.filter(x => (x.b[0] & 0xF0) === 0x90 && x.b[2] > 0).map(x => x.b[0] & 15)), c = [...chs][0];
  ok(chs.size === 1 && c !== 0 && ons(t, c).length > 4, 'quarter-tone trill plays its ornament notes on one pooled channel (' + ons(t, c).length + ' notes)');
  const cc = k => t.filter(x => x.b[0] === (0xB0 | c) && x.b[1] === k);
  ok(cc(91)[0]?.b[2] === 50 && cc(93)[0]?.b[2] === 30 && cc(64).some(x => x.b[2] === 127), 'pedal, reverb and chorus are copied to the pooled channel');
  const bl = t.filter(x => x.b[0] === (0xE0 | c)); ok(bl.length >= 2 && bl[0].b[2] !== 0x40 || bl[0].b[1] !== 0, 'bend set before the note') ; ok(bl[bl.length - 1].b[1] === 0 && bl[bl.length - 1].b[2] === 0x40, 'bend of the pooled channel ends at the centre');
  ok(cc(64).at(-1).b[2] === 0, 'pedal of the pooled channel is released at the end');
  const ms2 = [{ m: 0, v: [[[o('pbend', { r: 12000, u: 1 }), n('C5', 1)]]], ts: [4, 4], ks: 0, tmp: 120 }]; M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms2 });
  const t2 = read(D.scoreToMidi(stv(), ms2, { repeats: false }))[1], b2 = t2.filter(x => x.b[0] === 0xE0);
  ok(b2.length >= 2 && b2.at(-1).b[1] === 0 && b2.at(-1).b[2] === 0x40, 'a user pitch bend left off-centre is reset at the end of the track');
}
console.log(fail ? 'FAILED' : 'ok', pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
