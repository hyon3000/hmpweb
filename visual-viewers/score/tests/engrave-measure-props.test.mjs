// Engraver honours the measure fields nocnt / mno / mst / mmb / sb / pb (FORMAT.md "Measure properties"); old scores (no such fields) render identically.
import * as M from '../score-model.mjs';
import { renderSvg } from './render-svg.mjs';
import { viewPlan, viewMeasures } from '../score-staves.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const bar = (i, extra = {}, rest = false) => ({ m: i, v: [[rest ? [{ k: 'r', d: 1 }] : [{ k: 'n', p: 'C4', d: 4 }, { k: 'n', p: 'D4', d: 4 }, { k: 'n', p: 'E4', d: 4 }, { k: 'n', p: 'F4', d: 4 }]]], ...extra });
const mk = (n, f, hdr = {}) => M.normalizeScore({ hdr: { hmpscore: 1, page: { num: 'every', ...hdr.page }, ...hdr, page: { num: 'every', ...(hdr.page || {}) } }, staves: [{ clef: 'g', name: 'A' }], measures: Array.from({ length: n }, (_, i) => bar(i, f(i), false)) });
const labels = svg => [...svg.matchAll(/font="[^"]*sans-serif"[^>]*>(\d+)<|<text[^>]*sans-serif[^>]*>(\d+)<\/text>/g)].map(x => x[1] || x[2]);
const lab = sc => { const r = renderSvg(sc, { title: false, width: 4000 }); return { r, l: labels(r.svg) }; };

// plain score: numbers 1..n, no nadj anywhere
const plain = mk(6, () => ({})); const p = lab(plain);
ok(p.l.join() === '1,2,3,4,5,6', 'plain numbering 1..6, got ' + p.l.join());
ok(plain.measures.every(m => m.nadj === undefined), 'no nadj in a plain score');
// nocnt: bar 3 (index 2) is not counted -> 1,2,3,3,4,5
const nc = lab(mk(6, i => (i === 2 ? { nocnt: 1 } : {}))); ok(nc.l.join() === '1,2,3,3,4,5', 'nocnt numbering, got ' + nc.l.join());
// mno: bar index 3 shifted by +10 -> 1,2,3,14,15,16
const mn = lab(mk(6, i => (i === 3 ? { mno: 10 } : {}))); ok(mn.l.join() === '1,2,3,14,15,16', 'mno numbering, got ' + mn.l.join());
// across a block boundary: keyframe carries nadj, a later block starts from it (and the stream normaliser agrees with normalizeScore)
const big = mk(BLOCK_N(), i => (i === 5 ? { nocnt: 1 } : i === 20 ? { mno: 3 } : {}));
function BLOCK_N() { return M.BLOCK * 2 + 3; }
ok(big.measures[M.BLOCK].nadj === 2 && big.measures[M.BLOCK * 2].nadj === 2, 'keyframes carry nadj (-1 + 3)');
const S = M.newStreamState(big.staves), cp = big.measures.map(m => { const c = JSON.parse(JSON.stringify(m)); delete c.kf; delete c.nadj; return c; });
M.normalizeStream(S, cp); ok(cp.every((m, i) => m.nadj === big.measures[i].nadj), 'stream normaliser writes the same nadj');
const eng = new (await import('../score-engrave.mjs')).Engraver({ sp: 8 }); eng.setScore(big.hdr, big.staves, {});
const win = big.measures.slice(M.BLOCK, M.BLOCK * 2 + 3), sts = (await import('../score-engrave.mjs')).resolveStatesX(win, big.staves), pr = eng.prepBlock(win, sts, 0, big.staves);
ok(pr[0].nadj === 2 && pr[5].nadj === 2, 'block 2 starts from the keyframe shift');
// mst: a stretched bar is wider (relative natural width), others unchanged
const base = lab(mk(4, () => ({}))), st = lab(mk(4, i => (i === 1 ? { mst: 2 } : {})));
const w = r => r.hits.measures.map(h => h.x1 - h.x0);
ok(w(st.r)[1] > w(base.r)[1] * 1.3, 'mst=2 widens bar 2'); ok(Math.abs(w(base.r)[0] - w(base.r)[2]) < 1, 'unstretched bars are equal');
const nat = sc => { const e2 = new (eng.constructor)({ sp: 8 }); e2.setScore(sc.hdr, sc.staves, {}); return e2.prepBlock(sc.measures, resolveStatesX(sc.measures, sc.staves), 0, sc.staves).map(q => q.natural); };
import { resolveStatesX } from '../score-engrave.mjs';
const n1 = nat(mk(4, () => ({}))), n2 = nat(mk(4, i => (i === 1 ? { mst: 2 } : {})));
ok(n2[1] > n1[1] && n2[0] === n1[0] && n2[2] === n1[2], 'mst only changes natural width of its own bar');
// mmb: 6 empty bars as one multi-measure rest (6); a break before bar 4 cuts it into 3 + 3
const rests = (extra) => M.normalizeScore({ hdr: { hmpscore: 1 }, staves: [{ clef: 'g' }], measures: Array.from({ length: 6 }, (_, i) => bar(i, i === 0 ? { mmr: 6 } : extra(i), true)) });
const hid = sc => { const e3 = new (eng.constructor)({ sp: 8 }); e3.setScore(sc.hdr, sc.staves, {}); return e3.prepBlock(sc.measures, resolveStatesX(sc.measures, sc.staves), 0, sc.staves).map(q => (q.hidden ? 'h' : q.mmr || '.')).join(''); };
ok(hid(rests(() => ({}))) === '6hhhhh', 'one rest of 6, got ' + hid(rests(() => ({}))));
ok(hid(rests(i => (i === 3 ? { mmb: 1 } : {}))) === '3hh...', 'mmb cuts the rest at bar 4, got ' + hid(rests(i => (i === 3 ? { mmb: 1 } : {}))));
ok(hid(rests(i => (i === 3 ? { mmb: 1, mmr: 3 } : {}))) === '3hh3hh', 'second rest may start after a break, got ' + hid(rests(i => (i === 3 ? { mmb: 1, mmr: 3 } : {}))));
// sb / pb: forced line / page break
const sb = lab(mk(6, i => (i === 3 ? { sb: 1 } : {}), { page: { num: 'every' } })), nb = lab(mk(6, () => ({}))); ok(sb.r.systems === 2 && nb.r.systems === 1, 'sb starts a new system');
const pbl = (() => { const sc = mk(6, i => (i === 3 ? { pb: 1 } : {})); const e = new (eng.constructor)({ sp: 8 }); e.setScore(sc.hdr, sc.staves, {}); const pr2 = e.prepBlock(sc.measures, resolveStatesX(sc.measures, sc.staves), 0, sc.staves); return e.layoutBlock(pr2, sc.staves, 3000, true).map(s => s.pb); })();
ok(pbl.join() === 'false,true', 'pb sets the page-break flag of the system, got ' + pbl.join());
// ghosted hidden marks: only in Show hidden mode
const hv = mk(3, i => (i === 0 ? { ks: 2, ts: [3, 4], tmp: 90, hv: ['k', 't', 'p'] } : {}));
const render = show => { const pl = viewPlan(hv.staves, hv.hdr, { showHidden: show }); return renderSvg({ hdr: hv.hdr, staves: hv.staves, measures: viewMeasures(hv.measures, pl) }, { title: false }).svg; };
const cnt = s => (s.match(/#a3a8ae/g) || []).length;
ok(cnt(render(true)) >= 3 && cnt(render(false)) === 0, 'hidden key/time/tempo ghosted in Show hidden mode only (' + cnt(render(true)) + ')');
const rawSvg = renderSvg(hv, { title: false }).svg; ok(cnt(rawSvg) === 0, 'raw (unplanned) render has no ghost colour');
// hv:['k'] alone: key signature really hidden in view mode (== kd:1 render), ghost (grey) in show mode, plain render has the sharps
{
  const hk = mk(3, i => (i === 0 ? { ks: 2, hv: ['k'] } : {})), kdm = mk(3, i => (i === 0 ? { ks: 2, kd: 1 } : {})), plainK = mk(3, i => (i === 0 ? { ks: 2 } : {}));
  const rk = show => { const pl = viewPlan(hk.staves, hk.hdr, { showHidden: show }); return renderSvg({ hdr: hk.hdr, staves: hk.staves, measures: viewMeasures(hk.measures, pl) }, { title: false }).svg; };
  const svgView = rk(false), svgShow = rk(true), svgKd = renderSvg(kdm, { title: false }).svg, svgPlain = renderSvg(plainK, { title: false }).svg;
  ok(svgView === svgKd && svgView !== svgPlain, 'hv k: key signature absent in view mode');
  ok(cnt(svgShow) >= 2 && cnt(svgView) === 0, 'hv k: key signature drawn grey in show mode (' + cnt(svgShow) + ')');
  ok(hk.measures[1].kd === undefined && viewMeasures(hk.measures, viewPlan(hk.staves, hk.hdr, { showHidden: false }))[1].kd === undefined, 'hv k does not touch the stateful kd');
}
// quarter-tone chord hint: the other heads get small grey dots, never the old teal fill (which looked like a selection colour)
const qc = M.normalizeScore({ hdr: { hmpscore: 1 }, staves: [{ clef: 'g' }], measures: [{ m: 0, v: [[[{ k: 'c', p: ['C4', 'D4'], nd: [{}, { qa: 1 }], d: 4 }, { k: 'r', d: 4 }, { k: 'r', d: 2 }]]] }] });
const qs = renderSvg(qc, { title: false }).svg; ok(!qs.includes('#17898a'), 'no teal hint colour'); ok(qs.includes('#a3a8ae'), 'quarter-tone hint is drawn as grey dots');
console.log(`engrave-measure-props: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
