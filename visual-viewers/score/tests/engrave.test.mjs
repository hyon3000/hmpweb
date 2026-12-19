// Engraver tests (node, no browser): renders tests/all-features.hmpscore to SVG and checks coverage and golden hashes.
// `node engrave.test.mjs` verifies; `node engrave.test.mjs --update` rewrites engrave.golden.json (do this after an intended change and eyeball the screenshots).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as M from '../score-model.mjs';
import { ARTIC_SPEC, headCode, GL, cp } from '../score-glyphs.mjs';
import { loadScore, renderSvg } from './render-svg.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url)), gold = path.join(dir, 'engrave.golden.json');
const sc = loadScore(path.join(dir, 'all-features.hmpscore'));
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
// the SVG without the embedded font (the font bytes are not part of the engraving)
const strip = s => s.replace(/<style>[\s\S]*?<\/style>/, '');
const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const ranges = [[0, 12], [12, 40], [40, 62], [62, 100], [100, 140], [140, 188]];
const hashes = {}, all = [];
for (const [a, z] of ranges) {
  const r = renderSvg(sc, { from: a, to: z }), svg = strip(r.svg); all.push(svg); hashes[a + '-' + z] = md5(svg);
  ok(!/NaN|undefined|Infinity/.test(svg), `no NaN/undefined in measures ${a}-${z}`);
  ok(r.systems > 0, `systems for ${a}-${z}`);
}
const full = all.join('\n');
// every glyph of the tables appears somewhere in the output (each ARTICS id, head, clef)
const missing = [];
for (const id of M.ARTICS) { const s = ARTIC_SPEC[id]; if (!s) { missing.push('no spec ' + id); continue; } if (s.g && !full.includes(cp(s.g[0])) && !full.includes(cp(s.g[1]))) missing.push('glyph ' + id); if (s.t && !full.includes('>' + s.t + '<')) missing.push('text ' + id); }
ok(!missing.length, 'all ARTICS drawn: ' + missing.join(','));
const hm = M.HEADS.filter(h => h !== 'none' && h !== 'cue' && !full.includes(cp(headCode(h, 4))) && !full.includes(cp(headCode(h, 2))));
ok(!hm.length, 'all HEADS drawn: ' + hm.join(','));
for (const [n, c] of Object.entries({ gClef: GL.gClef, fClef: GL.fClef, cClef: GL.cClef, pClef: GL.pClef, tabClef: GL.tabClef, gClef8vb: GL.gClef8vb, gClef8va: GL.gClef8va, gClef15mb: GL.gClef15mb, gClef15ma: GL.gClef15ma, fClef8vb: GL.fClef8vb, fClef8va: GL.fClef8va })) ok(full.includes(cp(c)), 'clef glyph ' + n);
for (const [n, c] of Object.entries({ segno: GL.segno, coda: GL.coda, natural: GL.n, doubleSharp: GL.x, doubleFlat: GL.bb, trill: GL.trill, pedal: GL.pedPed, common: GL.comm, cut: GL.cut, breve: GL.hBreve, r128: GL.r128 })) ok(full.includes(cp(c)), 'glyph ' + n);
// spanner text: ottava, tuplet numbers, volta, tempo, chord symbol, figured bass, rehearsal
for (const t of ['>8va<', '>8vb<', '>Allegro<', '>1.-2.<']) ok(full.includes(t), 'text ' + t);
// ties / slurs continue across system ends: count filled crescents (Q paths) is larger with continuation than without
const r1 = renderSvg(sc, { from: 160, to: 175, staves: [0] });
ok((r1.svg.match(/Q/g) || []).length > 20, 'ties and slurs drawn');
// concert pitch changes the output for the transposing staff only
const a = renderSvg(sc, { from: 0, to: 4, staves: [6] }), b = renderSvg(sc, { from: 0, to: 4, staves: [6], concert: true });
ok(strip(a.svg) !== strip(b.svg), 'concert pitch differs');
// hidden staff (vis:0) draws nothing: its name never appears
ok(!/>Hidden</.test(full), 'hidden staff not drawn');
// spacing: stgap / sa / sb / exact move the staves by exactly the specified amount (staff spaces)
{
  const base = { ...sc, staves: sc.staves.map(x => ({ ...x, hideEmpty: undefined, vis: undefined, kind: undefined, bt: undefined, bb: undefined })) }, SP = 8;
  const tops = (hdrPage, st) => { const r = renderSvg({ ...base, hdr: { ...base.hdr, page: { ...(base.hdr.page || {}), ...hdrPage }, groups: undefined }, staves: st || base.staves }, { from: 0, to: 4, sp: SP, title: false }); return r.hits.systems[0].tops; };
  const gap = t => [t[1] - t[0], t[2] - t[1]], h = 4 * SP;
  const t20 = tops({ stgap: 20, exact: 1 }), t24 = tops({ stgap: 24, exact: 1 });
  ok(Math.abs(gap(t20)[0] - (20 + 4) * SP) < 1e-6 && Math.abs(gap(t24)[0] - gap(t20)[0] - 4 * SP) < 1e-6 && Math.abs(gap(t24)[1] - gap(t20)[1] - 4 * SP) < 1e-6, 'stgap (exact) moves each staff by the specified amount');
  const t0 = tops({ stgap: 0 }), tA = tops({});
  ok(gap(t0)[0] > h && gap(t0)[0] < gap(tA)[0], 'stgap 0 is tighter than automatic but keeps clear space');
  ok(Math.abs(tops({ stgap: 1 })[1] - t0[1]) < 1e-6 || tops({ stgap: 1 })[1] >= t0[1], 'a small stgap never goes below the content minimum');
  const sa = base.staves.map((x, i) => i === 1 ? { ...x, sa: 9 } : x), tS = tops({ exact: 1 }, sa);
  ok(Math.abs((tS[1] - tS[0]) - (9 + 4) * SP) < 1e-6, 'staff sa sets the gap above that staff exactly');
  const sb = base.staves.map((x, i) => i === 1 ? { ...x, sb: 7 } : x), tB = tops({ exact: 1 }, sb);
  ok(Math.abs((tB[2] - tB[1]) - (7 + 4) * SP) < 1e-6, 'staff sb sets the gap below that staff exactly');
  const sysh = v => renderSvg({ ...base, hdr: { ...base.hdr, page: { sysgap: v } } }, { from: 0, to: 4, title: false }).height;
  ok(sysh(0) >= 0, 'sysgap renders');
}
// golden hashes
if (process.argv.includes('--update')) { fs.writeFileSync(gold, JSON.stringify(hashes, null, 1) + '\n'); console.log('golden updated'); }
else if (fs.existsSync(gold)) { const g = JSON.parse(fs.readFileSync(gold, 'utf8')); for (const k of Object.keys(hashes)) ok(g[k] === hashes[k], 'golden hash ' + k + ' (run with --update after an intended change)'); }
console.log(`engrave tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
