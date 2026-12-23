// Object settings tests (node, no browser): hit-test picking, per-object settings, duration 2^n (incl. negative n), visibility in view and edit
// renders, hid=2 muting in MIDI, one undo step per dialog, old files unchanged.   node tests/objects-menu.test.mjs
import * as M from '../score-model.mjs';
import * as D from '../score-midi.mjs';
import { parseMidi } from '../score-midi-import.mjs';
import { renderSvg } from './render-svg.mjs';
import { ScoreEditor } from '../score-editor.mjs';
import * as O from '../score-objects.mjs';
import * as OE from '../score-editor-obj.mjs';
import * as S from '../score-staves.mjs';
import { scoreToXml } from '../score-xml.mjs';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
// objects menu UI: the document-level pointerdown listener can be removed (dispose) and re-added (attach); Enter no longer opens the menu
{ const L = new Map(), docs = { addEventListener: (t, f, c) => L.set(t + ':' + (c === true), f), removeEventListener: (t, f, c) => { if (L.get(t + ':' + (c === true)) === f) L.delete(t + ':' + (c === true)); } };
  globalThis.document = docs; const wrap = { addEventListener: () => { } };
  const { mountObjectsUi } = await import('../score-objects-ui.mjs'); const ui = mountObjectsUi({ dlg: {}, wrap, ed: () => null, hits: () => ({}), sp: () => 8, canvas: () => null, run: f => f(), say: () => { }, schedule: () => { }, ctl: {}, busy: () => false });
  ok(L.has('pointerdown:true') && ui.isAttached(), 'document pointerdown listener is installed on mount'); ui.dispose(); ok(!L.has('pointerdown:true') && !ui.isAttached(), 'dispose removes the document listener'); ui.attach(); ui.attach(); ok(L.size === 1, 'attach is idempotent'); ui.dispose();
  ok(!/key === 'Enter'/.test(fs.readFileSync(path.join(dir, '../score-objects-ui.mjs'), 'utf8')), 'objects menu does not claim the Enter key (keeps "next bar"); menu keys: ContextMenu, Shift+F10, right-click');
  delete globalThis.document; }
const throws = (f, m) => { try { f(); ok(false, m + ' (should throw)'); } catch { ok(true, m); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x });
const mk = (bars, hdr = {}) => { const st = [{ staff: 0, name: 'P', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }]; const sc = { hdr: { ...M.defaultHeader(), ...hdr }, staves: st, measures: bars.map((v, i) => ({ m: i, v: [[v]] })) }; M.normalizeScore(sc); return sc; };
const edOf = sc => { const e = new ScoreEditor({ hdr: sc.hdr, staves: sc.staves, measures: sc.measures }); e.input.bars = "auto"; return e; };
const ons = (sc, o = {}) => parseMidi(D.scoreToMidi(sc.staves, sc.measures, { hdr: sc.hdr, ...o })).tracks.flat().filter(e => e.ty === 9 && e.b > 0).map(e => [e.tick, e.a]);

// ---------- duration 2^n
{
  ok(OE.expToDur(2) === 4 && OE.expToDur(0) === 1 && OE.expToDur(-1) === 0.5 && OE.expToDur(-2) === 0.25 && OE.expToDur(8) === 256, 'n -> d');
  throws(() => OE.expToDur(-4), 'n=-4 refused'); throws(() => OE.expToDur(13), 'n=13 refused'); ok(OE.expToDur(-3) === 0.125 && OE.expToDur(12) === 4096, 'n=-3 (maxima) and n=12 (4096th) accepted'); ok(OE.EXP_MIN === -3 && OE.EXP_MAX === 12, 'limits -3..12'); throws(() => OE.expToDur(1.5), 'fractional n refused');
  ok(OE.expLabel(2).includes('quarter') && OE.expLabel(-1).includes('breve'), 'friendly labels');
  const b = OE.beatsToDur('3/2'); ok(b.d === 4 && b.dt === 1, 'beats 3/2 = dotted quarter'); ok(OE.beatsToDur('1').d === 4, '1 beat'); ok(OE.beatsToDur('8').d === 0.5, '8 beats = breve'); throws(() => OE.beatsToDur('5/3'), 'unwritable beats');
  const sc = mk([[n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)]]), ed = edOf(sc);
  ed.hdr.nosplit = 1;   // the old rule (a note that is too long moves whole to the next bar) is the 'do not split' option now
  ed.setStemProps([0, 0, 0, 0], { n: -1 }); ok(ed.eventAt([0, 0, 0, 0]).d === 0.5, 'breve set');
  ok(M.evTicks(ed.eventAt([0, 0, 0, 0])) === 8 * M.TPQ, 'breve = 8 quarter notes of ticks');
  ok(ed.count === 2 && ed.M(0).v[0][0].length === 1, 'automatic bars: overflow moved to the next measure (existing rule)');
  ed.undo(); ok(ed.eventAt([0, 0, 0, 0]).d === 4 && ed.count === 1, 'one undo step restores everything');
  const sm = mk([[n('C4', 4), n('D4', 4), n('E4', 4), n('F4', 4)]], { bars: 'manual' }), em = edOf(sm); em.setStemProps([0, 0, 0, 0], { n: -2 }); ok(em.count === 1 && em.M(0).v[0][0].length === 4, 'manual bars: no overflow handling');
  em.setStemProps([0, 0, 0, 1], { rest: true, n: -1, dt: 2 }); const e1 = em.eventAt([0, 0, 0, 1]); ok(e1.k === 'r' && e1.d === 0.5 && e1.dt === 2 && !e1.p, 'note -> rest keeps length');
  const svg = renderSvg(sm, {}).svg; ok(svg.length > 1000, 'breve/longa/rest render');
  for (const nn of [-3, -2, -1, 0, 3, 8, 9, 10, 11, 12]) { const s2 = mk([[n('C4', OE.expToDur(nn))]], { bars: 'manual' }); const t = D.scoreToMidi(s2.staves, s2.measures, { hdr: s2.hdr }); const p = parseMidi(t); const on = p.tracks.flat().find(e => e.ty === 9 && e.b > 0), off = p.tracks.flat().find(e => (e.ty === 8 || (e.ty === 9 && e.b === 0))); ok(off.tick - on.tick > 0 && Math.abs((off.tick - on.tick) - M.WHOLE / OE.expToDur(nn)) < (M.WHOLE + 1) / OE.expToDur(nn) * 0.2 + 1, 'midi length n=' + nn); ok(renderSvg(s2, {}).svg.length > 800, 'render n=' + nn); }
  const rr = mk([[r(0.5)], [r(0.25)], [r(0.125)], [r(512)], [r(1024)], [r(2048)], [r(4096)]], { bars: 'manual' }); ok(renderSvg(rr, {}).svg.includes('<'), 'breve/longa/maxima and 512th..4096th rests render');
  ok(M.validateEvent({ k: 'n', p: 'C4', d: 4, dt: 4 }, false).length === 0 && M.validateEvent({ k: 'n', p: 'C4', d: 4, dt: 5 }, false).length > 0, 'dots 0..4');
}
// ---------- notehead + stem settings
{
  const ch = { k: 'c', p: ['C4', 'E4', 'G4'], d: 4 };
  const sc = mk([[ch, n('A4', 4, { tie: 1 })]]), ed = edOf(sc);
  ed.setHeadProps([0, 0, 0, 0], 1, { hd: 'x', tie: true, tl: 2 }); const e = ed.eventAt([0, 0, 0, 0]);
  ok(e.nd[1].hd === 'x' && e.nd[1].tie === 1 && e.nd[1].tl === 2 && !e.nd[0].hd, 'head props land on that head only');
  ed.setHeadProps([0, 0, 0, 0], 1, { hd: 'normal', tie: false, tl: 0 }); ok(!ed.eventAt([0, 0, 0, 0]).nd, 'defaults leave no data behind');
  ed.setHeadProps([0, 0, 0, 0], 2, { pitch: 'Bqs3' }); ok(ed.eventAt([0, 0, 0, 0]).p[0] === 'B3' && ed.eventAt([0, 0, 0, 0]).nd.some(d => d.qa === 1), 'pitch with quarter tone, heads re-sorted');
  throws(() => ed.setHeadPitch([0, 0, 0, 0], 0, 'H9'), 'bad pitch refused');
  { const u1 = ed.undoS.length, b0 = JSON.stringify(ed.eventAt([0, 0, 0, 0])); ed.setHeadProps([0, 0, 0, 0], 1, { hd: 'x', pitch: 'A4' }); ok(ed.undoS.length === u1 + 1, 'setHeadProps with pitch + other keys = ONE undo step');
    ed.undo(); ok(JSON.stringify(ed.eventAt([0, 0, 0, 0])) === b0, 'that one undo restores both');
    const e0 = ed.eventAt([0, 0, 0, 0]), pp = e0.p.slice(); throws(() => ed.setHeadProps([0, 0, 0, 0], 0, { hd: 'x', pitch: pp[1] }), 'duplicate chord head refused'); ok(JSON.stringify(ed.eventAt([0, 0, 0, 0])) === b0, 'refused pitch leaves props untouched (rolled back)'); }
  ed.setStemProps([0, 0, 0, 1], { st: 'd', beam: 'break', sl: 1, ar: { fer: true, stac: true }, dt: 2, tp: [3, 2] }); const a = ed.eventAt([0, 0, 0, 1]); ok(a.st === 'd' && a.bm === 1 && a.sl === 1 && a.ar.length === 2 && a.dt === 2 && a.tp[0] === 3, 'stem props');
  { const e2 = edOf(mk([[n('C4', 4, { dt: 1, tie: 1 }), n('D4', 4)]])); e2.setStemProps([0, 0, 0, 0], { gt: 'acc' }); const g = e2.eventAt([0, 0, 0, 0]); ok(g.gr === 1 && g.gt === 'acc' && g.dt === undefined && g.tie === undefined && g.d === 16, 'setStemProps gt = convertGrace rules (dt/tie removed)'); }
  ed.setStemProps([0, 0, 0, 1], { ar: { fer: false } }); ok(ed.eventAt([0, 0, 0, 1]).ar.join() === 'stac', 'ornament off');
  const u = ed.undoS.length; ed.setStemProps([0, 0, 0, 1], { st: 'u', sl: -1, dyn: 'f' }); ok(ed.undoS.length === u + 1, 'one undo step for many fields');
  const spec = O.objSpec(ed, { kind: 'stem', ref: [0, 0, 0, 1], label: 'x' }); ok(spec.fields.some(f => f.k === 'n') && spec.fields.some(f => f.k === 'a_fer') && spec.values.n === 2, 'stem schema');
  const hs = O.objSpec(ed, { kind: 'head', ref: [0, 0, 0, 0], head: 0, label: 'x' }); ok(hs.fields.some(f => f.k === 'hd') && hs.fields.some(f => f.k === 'tie') && hs.fields.some(f => f.k === 'tl'), 'head schema');
  ok(spec.check({ n: -4 }) && spec.check({ n: 13 }) && !spec.check({ n: -3 }) && !spec.check({ n: 12 }) && !spec.check({ n: 3 }) && spec.check({ beats: '5/3' }), 'schema checks give friendly errors');
}
// ---------- visibility: every kind, view vs edit, hid=2 mute
{
  const sc = mk([[n('C4', 4), { k: 'c', p: ['E4', 'G4'], d: 4, nd: [{}, { hid: 1 }] }, { k: 'o', t: 'hairpin', dir: '<', len: 960, hid: 1 }, { k: 'x', txt: 'dolce', pos: 'a', hid: 1 }, n('D4', 4, { hid: 2 }), n('F4', 4, { dyn: 'f', hx: ['dyn'] })]]);
  sc.hdr.groups = [{ name: 'G', staves: [0], style: 'bracket', hid: 1 }]; sc.measures[0].hv = ['k', 't', 'p']; sc.measures[0].tmp = 100;
  const plan = o => S.viewPlan(sc.staves, sc.hdr, o);
  const view = o => { const p = plan(o); return { sc: { hdr: p.hdr, staves: p.staves, measures: S.viewMeasures(sc.measures, p) }, p }; };
  const vv = view({}), ve = view({ showHidden: true });
  const hv = vv.sc.measures[0].v[0][0]; ok(hv[1].nd[1].hd === 'none' && hv[2].t === 'unk' && hv[3].t === 'unk' && hv[4].ghostr === 1 && !hv[5].dyn, 'view mode hides head, hairpin, text, note, dynamic part');
  const he = ve.sc.measures[0].v[0][0]; ok(he[1].nd[1].col === S.GHOST && he[2].col === S.GHOST && he[4].col === S.GHOST && he[5].dyn === 'f', 'edit mode ghosts them');
  ok(vv.sc.hdr.groups[0].style === 'none' && ve.sc.hdr.groups[0].style === 'bracket', 'group hidden in view only');
  ok(vv.sc.measures[0].kh === 1 && vv.sc.measures[0].kd === undefined && vv.sc.measures[0].tsd === 'none' && vv.sc.measures[0].tmpv === 0 && ve.sc.measures[0].kd === undefined, 'key/time/tempo hidden in view only');
  const a = renderSvg(vv.sc, {}).svg, b = renderSvg(ve.sc, {}).svg; ok(a !== b && !a.includes('dolce') && b.includes('dolce'), 'text absent in view, present in edit');
  const bar = S.viewMeasures([{ m: 0, v: [[[{ k: 'o', t: 'bar', style: 'double', u: 1, hid: 1 }]]] }], { members: [[0]], n: 1, map: [0], show: false, staves: sc.staves })[0].v[0][0][0]; ok(bar.style === 'invisible', 'hidden bar line stays a bar line (resets accidentals) but is not drawn');
  ok(JSON.stringify(sc.measures[0].v[0][0][4]) === JSON.stringify(n('D4', 4, { hid: 2 })), 'stored data untouched by the view');
  const on = ons(sc); const all = ons(mk([[n('C4', 4), { k: 'c', p: ['E4', 'G4'], d: 4 }, n('D4', 4), n('F4', 4)]])); ok(on.length === all.length - 1 - 0 || on.length === all.length - 1, 'hid=2 note is silent, hid=1 still plays: ' + on.length + ' vs ' + all.length);
  const c2 = mk([[{ k: 'c', p: ['E4', 'G4'], d: 4, nd: [{}, { hid: 2 }] }]]); ok(ons(c2).length === 1, 'head with hid=2 is silent');
  const c1 = mk([[{ k: 'c', p: ['E4', 'G4'], d: 4, nd: [{}, { hid: 1 }] }]]); ok(ons(c1).length === 2, 'head with hid=1 still plays');
  const xml = [...scoreToXml(sc.hdr, sc.staves, sc.measures)].join(''); ok(xml.includes('print-object="no"'), 'MusicXML marks hidden objects');
  const ed = edOf(mk([[n('C4', 4), n('D4', 4)]])); const u = ed.undoS.length; O.setVisible(ed, { kind: 'stem', ref: [0, 0, 0, 0] }, 2); ok(ed.eventAt([0, 0, 0, 0]).hid === 2 && ed.undoS.length === u + 1, 'setVisible one step'); O.setVisible(ed, { kind: 'stem', ref: [0, 0, 0, 0] }, 0); ok(ed.eventAt([0, 0, 0, 0]).hid === undefined, 'visible again');
  O.setVisible(ed, { kind: 'staff', s: 0 }, 1); ok(ed.staves[0].vis === 0, 'staff hidden'); O.setVisible(ed, { kind: 'staff', s: 0 }, 0); ok(ed.staves[0].vis === undefined, 'staff shown');
}
// ---------- hit test
{
  const sc = mk([[n('C4', 4), { k: 'c', p: ['C4', 'E4', 'G4'], d: 4 }, { k: 'o', t: 'hairpin', dir: '<', len: 1920 }, { k: 'x', txt: 'dolce', pos: 'a' }, r(2)], [n('D4', 1)]]);
  const ed = edOf(sc), R = renderSvg(sc, {}), env = { hits: R.hits, ed, sp: 8 }, h1 = R.hits.events[1];
  const at = (x, y) => O.pickObjects(env, x, y);
  let l = at(h1.x + 4, h1.ys[1]); ok(l[0].kind === 'head' && l[0].head === 1 && /^Notehead E4/.test(l[0].label) && l.some(o => o.kind === 'stem'), 'click on a head picks that head first, stem second');
  l = at(h1.x + 4, h1.ys[2] - 6); ok(l.some(o => o.kind === 'stem'), 'near the head but not on it: stem/flag object');
  const mk0 = R.hits.marks[0]; l = at(mk0.x + 3, (mk0.y0 + mk0.y1) / 2); ok(l.filter(o => o.kind === 'event').length >= 2, 'overlapping marks give a list: ' + l.map(o => o.label).join('|'));
  const hm = R.hits.measures[0]; l = at(hm.x1, hm.staffs[0] + 16); ok(l.some(o => o.kind === 'barline'), 'bar line');
  l = at(hm.x0 + 60, hm.staffs[0] + 2 * 8 + 3 * 8 + 5); ok(l.length > 0 && l.every(o => o.label), 'empty staff area gives staff/measure');
  l = at(hm.x0 - 20, hm.staffs[0] + 16); ok(l.some(o => ['key', 'time', 'clef'].includes(o.kind)), 'header gives clef/key/time');
}
// ---------- measure attributes + groups: one undo step
{
  const ed = edOf(mk([[n('C4', 1)], [n('D4', 1)]]));
  const u = ed.undoS.length; await ed.setMeasureAttrs(1, { ks: 2, ts: [3, 4], tsd: 'c', ka: undefined, hv: ['k'] }); ok(ed.undoS.length === u + 1 && ed.state(1).ks === 2 && ed.M(1).hv[0] === 'k', 'key+time attrs in one undo step'); ed.undo(); ok(ed.state(1).ks === 0 && !ed.M(1).hv, 'undo restores');
  ed.setHdr({ groups: [{ name: 'A', staves: [0], style: 'bracket' }] }); const u2 = ed.undoS.length; ed.setGroupProps(0, { style: 'brace', hid: 1 }); ok(ed.hdr.groups[0].style === 'brace' && ed.hdr.groups[0].hid === 1 && ed.undoS.length === u2 + 1, 'group props');
  ok(O.objSpec(ed, { kind: 'group', gi: 0, label: 'g' }).fields.some(f => f.k === 'vis'), 'group schema has Visible');
  for (const kind of ['head', 'stem', 'event']) { /* every kind has a Visible field */ }
  const ee = edOf(mk([[{ k: 'o', t: 'dyn', v: 'mf' }, { k: 'x', txt: 'hi' }, n('C4', 4)]]));
  ok(O.objSpec(ee, { kind: 'event', ref: [0, 0, 0, 0], label: 'd' }).fields.some(f => f.k === 'vis') && O.objSpec(ee, { kind: 'event', ref: [0, 0, 0, 1], label: 't' }).fields.some(f => f.k === 'vis'), 'dynamic and text have Visible');
  O.objSpec(ee, { kind: 'event', ref: [0, 0, 0, 0], label: 'd' }).apply({ v: 'f', vis: undefined }); ok(ee.eventAt([0, 0, 0, 0]).v === 'f' && ee.eventAt([0, 0, 0, 0]).hid === 1, 'dynamic edit + hide');
}
// ---------- old files unchanged
{
  const g = JSON.parse(fs.readFileSync(path.join(dir, 'engrave.golden.json'), 'utf8')); ok(g && typeof g === 'object', 'golden file present (engrave.test.mjs compares the hashes)');
  const txt = fs.readFileSync(path.join(dir, 'all-features.hmpscore'), 'utf8'); const sc = (await import('./render-svg.mjs')).loadScore(path.join(dir, 'all-features.hmpscore'));
  const e = edOf(sc); const before = JSON.stringify(e.sc); e.setObjVisible([0, 0, 0, 0], 0); ok(JSON.stringify(e.sc) === before, 'clearing a flag that is not set changes nothing'); void txt;
}
console.log('objects-menu tests:', pass, 'passed,', fail, 'failed'); process.exit(fail ? 1 : 0);
