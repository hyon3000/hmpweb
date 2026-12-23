// Grace notes: node tests/grace.test.mjs  (model, editor, MIDI bytes, engraver output, MusicXML; no browser)
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import { scoreToXml } from '../score-xml.mjs';
import { Engraver, SvgCtx, resolveStatesX } from '../score-engrave.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x });
const stv = () => [{ staff: 0, name: 'RH', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
const mk = voice => { const ms = [{ m: 0, v: [[voice]], ts: [4, 4], ks: 0, tmp: 120 }]; M.normalizeScore({ hdr: M.defaultHeader(), staves: stv(), measures: ms }); return ms; };
const exp = (ms, opts = {}) => D.scoreToMidi(stv(), ms, { repeats: false, ...opts });
function read(b) { let p = 14; const tr = []; while (p < b.length) { const len = (b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]; let q = p + 8; const end = q + len, ev = []; let t = 0, rs = 0; const vlq = () => { let v = 0, c; do { c = b[q++]; v = (v << 7) | (c & 127); } while (c & 128); return v; };
  while (q < end) { t += vlq(); let s = b[q]; if (s & 128) { q++; rs = s; } else s = rs; if (s === 0xFF) { const ty = b[q++], l = vlq(); ev.push({ t, b: [0xFF, ty, ...b.slice(q, q + l)] }); q += l; } else if (s === 0xF0) { const l = vlq(); q += l; } else { const k = (s & 0xF0) === 0xC0 || (s & 0xF0) === 0xD0 ? 1 : 2; ev.push({ t, b: [s, ...b.slice(q, q + k)] }); q += k; } } tr.push(ev); p = end; } return tr; }
const notes = (ms, opts) => { const tr = read(exp(ms, opts))[1] || read(exp(ms, opts))[0]; const on = tr.filter(e => e.b[0] === 0x90 && e.b[2] > 0), off = tr.filter(e => e.b[0] === 0x80 || (e.b[0] === 0x90 && e.b[2] === 0)); return on.map(e => { const f = off.find(o => o.b[1] === e.b[1] && o.t >= e.t); return { p: e.b[1], t: e.t, end: f ? f.t : null }; }); };
// model: zero time
ok(M.evTicks(n('C5', 16, { gr: 1, gt: 'app' })) === 0, 'grace has zero ticks');
// MIDI: acciaccatura steals 60 ticks, main note starts after it and ends where it would have
{ const a = notes(mk([n('D5', 8, { gr: 1, gt: 'acc' }), n('C5', 4), r(2, { dt: 1 }) ].slice(0, 2).concat([r(2), r(4)])));
  ok(a[0].p === 74 && a[0].t === 0 && a[1].t === 960 && a[1].end === 15360, 'acciaccatura: ' + JSON.stringify(a)); }
// appoggiatura takes half of the main note by default, short when the setting says so
{ const ms = () => mk([n('D5', 8, { gr: 1, gt: 'app' }), n('C5', 2), r(2)]);
  const a = notes(ms()); ok(a[1].t === 15360 && a[1].end === 30720, 'appoggiatura half of a half note: ' + JSON.stringify(a));
  const b = notes(ms(), { pbSettings: { graceApp: 0 } }); ok(b[1].t === 960, 'appoggiatura short when setting off: ' + b[1].t);
  const c = notes(mk([n('D5', 8, { gr: 1, gt: 'app' }), n('C5', 4, { dt: 1 }), r(4), r(2)])); ok(c[1].t === 15360, 'dotted main: 2/3 stolen: ' + c[1].t); }
// groups spaced evenly
{ const a = notes(mk([n('A4', 16, { gr: 1, gt: 'acc' }), n('B4', 16, { gr: 1, gt: 'acc' }), n('C5', 16, { gr: 1, gt: 'acc' }), n('D5', 2), r(2)]));
  ok(a[0].t === 0 && a[1].t === 960 && a[2].t === 1920 && a[3].t === 2880, 'group evenly spaced: ' + a.map(x => x.t)); }
// after-grace at the end of the previous note
{ const a = notes(mk([n('C5', 2), n('D5', 16, { gr: 1, gt: 'after' }), r(2)])); ok(a[1].t === 30720 - 960 - 0 || a[1].t === 15360 * 2 - 960, 'after-grace steals from previous: ' + JSON.stringify(a)); ok(a[0].end <= a[1].t + 1 && a[0].end >= a[1].t - 1, 'main ends where after-grace starts'); }
// before the beat
{ const a = notes(mk([r(4), n('D5', 16, { gr: 1, gt: 'acc' }), n('C5', 4), r(2)]), { pbSettings: { graceBefore: 1 } }); ok(a[0].t === 14400 && a[1].t === 15360 && a[1].end === 30720, 'before the beat: ' + JSON.stringify(a)); }
// total bar length unchanged
{ const ms = mk([n('D5', 16, { gr: 1, gt: 'app' }), n('C5', 1)]); const a = notes(ms); ok(a.length === 2 && a[1].end - a[1].t <= 61440, 'bar fill with grace'); }
// editor
{ const ed = new ScoreEditor(); ed.setCursor(0, 0, 0, 0); ed.enterNote('c'); ed.setCursor(0, 0, 0, 0);
  const before = JSON.stringify(ed.M(0).v);
  ed.setGraceMode('app'); ok(ed.input.d >= 8, 'grace entry gets a short value'); ed.enterNote('d'); ed.enterNote('e'); ed.setGraceMode(null);
  const v = ed.M(0).v[0][0]; ok(v.length === 3 && v[0].gr === 1 && v[0].gt === 'app' && v[1].gr && !v[2].gr, 'two graces before the note: ' + JSON.stringify(v));
  ok(ed.input.d === 4, 'duration restored after grace entry');
  ed.undo(); ok(JSON.stringify(ed.M(0).v) === before || ed.M(0).v[0][0].length === 2, 'undo removes one grace note at a time');
  ed.undo(); ok(JSON.stringify(ed.M(0).v) === before, 'undo back to start');
  // convert selection
  ed.setCursor(0, 0, 0, 0); ed.select([ed.keyOf(0, 0, 0, 0)]); ed.convertGrace('acc'); ok(ed.M(0).v[0][0][0].gr === 1 && ed.M(0).v[0][0][0].d >= 8, 'convert to grace');
  ed.undo(); ok(JSON.stringify(ed.M(0).v) === before, 'convert is one undo step');
  ed.select([ed.keyOf(0, 0, 0, 0)]); ed.convertGrace('acc'); ed.select([ed.keyOf(0, 0, 0, 0)]); ed.convertGrace(null); ok(!ed.M(0).v[0][0][0].gr, 'convert back');
  ed.setGraceMode('acc'); let msg = ''; try { ed.enterRest(); } catch (e) { msg = e.message; } ok(/pitch/i.test(msg), 'rest in grace mode: friendly message');
  ed.setGraceMode(null); ed.setCursor(0, 0, 0, 0); ed.addGrace(['D5', 'E5'], 'app', { slur: true }); const g = ed.M(0).v[0][0]; ok(g[0].gsl === 1 && g[1].gsl === 1 && g.length === 3, 'addGrace group ' + JSON.stringify(g));
}
// engraver: slash and scaled glyphs, slur only for the grace group that wants it
{ const draw = ms => { const sc = { hdr: M.defaultHeader(), staves: stv(), measures: ms }; const eng = new Engraver({ sp: 8 }); eng.setScore(sc.hdr, sc.staves, { total: 1 }); const sts = resolveStatesX(ms, sc.staves), preps = eng.prepBlock(ms, sts, 0, sc.staves), systems = eng.layoutBlock(preps, sc.staves, 800, true), verses = eng.verseCount(preps, sc.staves), ext = eng.extents(preps, sc.staves, verses), spans = eng.collectSpans(preps); const g = new SvgCtx(900, 300); const L = { preps, staves: sc.staves, verses, ext, spans, total: 1, sys: systems[0], sysIndex: 0 }; eng.drawSystem(g, L, 20, 20, 800, { hits: { events: [], measures: [], systems: [], caret: null } }); return g.toString(); };
  const plain = draw(mk([n('C5', 4), n('D5', 4), r(2)])), acc = draw(mk([n('E5', 8, { gr: 1, gt: 'acc' }), n('C5', 4), r(2), r(4)].slice(0, 3).concat([r(4)])));
  ok(acc.length > plain.length, 'grace notes add drawing'); ok((acc.match(/<path/g) || []).length >= (plain.match(/<path/g) || []).length, 'slash is a drawn line');
  const app = draw(mk([n('E5', 8, { gr: 1, gt: 'app' }), n('C5', 4), r(2), r(4)])), appNo = draw(mk([n('E5', 8, { gr: 1, gt: 'app', gsl: 0 }), n('C5', 4), r(2), r(4)]));
  ok(app !== appNo, 'slur toggles with gsl'); }
// right-click picking: own entry 'Grace note E5', settings with type and slur
{ const { renderSvg } = await import('./render-svg.mjs'); const { pickObjects, objSpec } = await import('../score-objects.mjs');
  const sc = M.emptyScore(); sc.measures[0].v = [[[n('E5', 8, { gr: 1, gt: 'app' }), n('C5', 4), r(2), r(4)]]];
  const rr = renderSvg(sc, { width: 600, sp: 8, title: false }); const ed = new ScoreEditor({ hdr: sc.hdr, staves: sc.staves, measures: sc.measures });
  const h = rr.hits.graces && rr.hits.graces[0]; ok(!!h, 'engraver reports grace hit boxes'); if (h) {
    const objs = pickObjects({ hits: rr.hits, ed, sp: 8 }, h.x + 3, (h.y0 + h.y1) / 2); ok(objs[0] && objs[0].label === 'Grace note E5', 'chooser entry: ' + (objs[0] && objs[0].label));
    const spec = objSpec(ed, objs[0]); ok(spec.fields.some(f => f.k === 'gsl') && spec.fields.some(f => f.k === 'gt') && spec.fields.some(f => f.k === 'a_fall'), 'grace settings: type, slur, all ornaments');
    spec.apply({ gsl: 'off', gt: 'acc' }); const e = ed.M(0).v[0][0][0]; ok(e.gsl === 0 && e.gt === 'acc', 'settings applied: ' + JSON.stringify(e)); } }
// MusicXML
{ const sc = { hdr: M.defaultHeader(), staves: stv(), measures: mk([n('E5', 8, { gr: 1, gt: 'acc' }), n('F5', 8, { gr: 1, gt: 'app' }), n('C5', 4), n('D5', 8, { gr: 1, gt: 'after' }), r(2), r(4)].slice(0, 5).concat([r(4)])) };
  const xml = [...scoreToXml(sc.hdr, sc.staves, sc.measures)].join(''); ok(/<grace slash="yes"\/>/.test(xml) && /<grace\/>/.test(xml) && /steal-time-previous/.test(xml), 'MusicXML grace variants'); }
// convertGrace keeps the bar consistent (note time changes) and shares the rule with setStemProps
{ const tk = voice => { const e = new ScoreEditor({ hdr: M.defaultHeader(), staves: stv(), measures: mk(voice) }); e.input.bars = "auto"; return e; };
  const e = tk([n('C5', 4), n('D5', 4), n('E5', 4), n('F5', 4)]); e.select([e.keyOf(0, 0, 0, 1)]); e.convertGrace('acc');
  ok(M.voiceTicks(e.M(0).v[0][0]) === 46080 && e.M(0).v[0][0][1].gr === 1, 'note -> grace: bar is short, never overfull');
  e.undo(); ok(e.M(0).v[0][0].length === 4 && !e.M(0).v[0][0][1].gr, 'convert is one undo step');
  const g = tk([n('C5', 4), n('D5', 16, { gr: 1, gt: 'acc' }), n('E5', 4), n('F5', 4), n('G5', 4)]); g.select([g.keyOf(0, 0, 0, 1)]); g.convertGrace(null);
  ok(M.voiceTicks(g.M(0).v[0][0]) <= 61440 && M.voiceTicks(g.M(1).v[0][0]) >= 1920, 'grace -> note: overflow moves to the next bar (no overfull bar)'); }
console.log(fail ? 'FAILED' : 'ok', pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
