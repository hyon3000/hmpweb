// Spacing regression: alternating notes and rests (and dotted values, accidentals) must never run into each other, however narrow the line is.
import * as M from '../score-model.mjs';
import { renderSvg } from './render-svg.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x }), r = (d, x = {}) => ({ k: 'r', d, ...x });
const alt = (d, pit, x = {}) => Array.from({ length: d }, (_, i) => i % 2 ? r(d, x.dt ? { dt: x.dt } : {}) : n(pit[(i >> 1) % pit.length], d, x));
const build = (v, ts = [4, 4]) => { const st = [{ staff: 0, name: 'A', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }], ms = [{ m: 0, v: [[v]], ts, ks: 0, tmp: 100 }]; const hdr = M.defaultHeader(); M.normalizeScore({ hdr, staves: st, measures: ms }); return { hdr, staves: st, measures: ms }; };
const cases = { quarters: alt(4, ['C5', 'D5']), eighths: alt(8, ['C5', 'D5']), sixteenths: alt(16, ['C5', 'D5']), accidentals: alt(8, ['C#5', 'Db5', 'F#5']), dotted: [n('C5', 8, { dt: 1 }), r(16), n('D5', 8, { dt: 1 }), r(16), n('E5', 8, { dt: 1 }), r(16), n('F5', 8, { dt: 1 }), r(16), n('G5', 8, { dt: 1 }), r(16)], dottedRests: [n('C5', 8), r(8, { dt: 1 }), n('D5', 16), r(8, { dt: 1 }), n('C5', 8), r(8, { dt: 1 })] };
const sp = 8;
for (const [name, v] of Object.entries(cases)) for (const w of [250, 400, 900]) {
  const ev = renderSvg(build(v), { width: w, sp }).hits.events.filter(e => e.m === 0).sort((a, b) => a.x - b.x);
  let min = 1e9; for (let i = 1; i < ev.length; i++) min = Math.min(min, (ev[i].x - ev[i - 1].x) / sp);
  ok(min >= 2.4, `${name} @${w}px: neighbouring columns at least 2.4 sp apart (got ${min.toFixed(2)})`);
}
// a dotted value is never closer to the next column than its head plus dots
{ const ev = renderSvg(build([n('C5', 8, { dt: 2 }), r(16)]), { width: 900, sp }).hits.events.filter(e => e.m === 0).sort((a, b) => a.x - b.x); ok((ev[1].x - ev[0].x) / sp >= 1.18 + 0.4 + 1.2, 'double-dotted note: room for both dots'); }
console.log(`spacing tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
