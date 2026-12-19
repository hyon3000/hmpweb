// Streaming normalisation test: node tests/stream.test.mjs  (generates a 200,000-measure score on disk, streams it, checks memory)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline';
import * as M from '../score-model.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const staves = [M.defaultStaff(0), M.defaultStaff(1, { clef: 'f' })];
const gen = i => {
  const m = M.newMeasure(i, 2);
  m.v[0][0].push({ k: 'n', p: 'C4', d: 4 }, { k: 'n', p: 'D4', d: 4 }, { k: 'r', d: 2 });
  if (i % 7 === 0) m.v[1][0].push({ k: 'n', p: 'C3', d: 1 });
  if (i === 0) { m.ts = [4, 4]; m.ks = 0; m.tmp = 100; }
  if (i % 500 === 17) m.ks = (i / 500 | 0) % 5 - 2;
  if (i % 777 === 3) m.ts = i % 2 ? [3, 4] : [4, 4];
  if (i % 301 === 5) m.cl = { 1: i % 2 ? 'c' : 'f' };
  if (i % 211 === 9) m.v[0][0].unshift({ k: 'o', t: 'dyn', v: ['p', 'f', 'mf'][i % 3] });
  if (i % 90 === 2) m.v[0][0].unshift({ k: 'o', t: 'hairpin', dir: '<', len: 3840 * 70 });
  if (i % 400 === 8) m.v[0][0].unshift({ k: 'o', t: 'pedalpt', s: i % 800 === 8 ? 'down' : 'up' });
  if (i % 1000 === 11) m.ps = { 0: { vol: 60 + (i / 1000 | 0) % 40 } };
  return m;
};
// 1. equality with normalizeScore on a medium score (blocks of different sizes, state resumed from a keyframe)
{
  const N = 5000, a = { hdr: M.defaultHeader(), staves, measures: Array.from({ length: N }, (_, i) => gen(i)) };
  const b = M.cloneJSON(a); M.normalizeScore(a);
  const S = M.newStreamState(staves); const out = [];
  for (let k = 0; k < N;) { const n = [1, 63, 64, 100, 7][out.length % 5] || 64, blk = b.measures.slice(k, k + n); M.normalizeStream(S, blk); out.push(...blk); k += blk.length; }
  ok(out.length === N && out.every((m, i) => JSON.stringify(m) === JSON.stringify(a.measures[i])), 'normalizeStream equals normalizeScore (' + out.findIndex((m, i) => JSON.stringify(m) !== JSON.stringify(a.measures[i])) + ')');
  // resume in the middle from a keyframe of the normalised result
  const r = M.cloneJSON(a.measures.slice(128 * 5, N)).map(m => { const c = M.cloneJSON(m); if (c.m !== 128 * 5) { /* keep explicit changes only */ } return c; });
  const S2 = M.streamStateAt(r[0], staves), rest = M.cloneJSON(r); M.normalizeStream(S2, rest);
  const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
  const bad = rest.findIndex((m, i) => canon(m) !== canon(r[i])); if (bad >= 0) console.log(JSON.stringify(rest[bad]).slice(0, 300), '\n', JSON.stringify(r[bad]).slice(0, 300));
  ok(bad < 0, 'resume from keyframe state gives identical lines');
}
// 2. 200k measures streamed through a file: flat memory, correct count, valid output
{
  const N = 200000, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmpstream-')), inP = path.join(dir, 'in.hmpscore'), outP = path.join(dir, 'out.hmpscore');
  const w = fs.createWriteStream(inP); const hdr = M.defaultHeader(); hdr.measures = N; hdr.staves = 2;
  w.write(M.lineOf(hdr) + '\n'); for (const s of staves) w.write(M.lineOf(s) + '\n');
  for (let i = 0; i < N; i++) { const m = gen(i); if (i % 64 === 0 && i) { /* stale keyframes: omit the state on purpose */ } w.write(M.lineOf(m) + '\n'); }
  await new Promise(r => w.end(r));
  const rss0 = process.memoryUsage().rss; let peak = rss0;
  const S = M.newStreamState(staves), ow = fs.createWriteStream(outP); let blk = [], count = 0, kfs = 0;
  const flush = async () => { M.normalizeStream(S, blk); const t = blk.map(m => M.lineOf(m) + '\n').join(''); kfs += blk.filter(m => m.kf).length; count += blk.length; blk = []; if (!ow.write(t)) await new Promise(r => ow.once('drain', r)); peak = Math.max(peak, process.memoryUsage().rss); };
  for await (const ln of readline.createInterface({ input: fs.createReadStream(inP), crlfDelay: Infinity })) { const o = M.parseLine(ln); if (o && o.m != null) { blk.push(o); if (blk.length === 64) await flush(); } }
  if (blk.length) await flush(); await new Promise(r => ow.end(r));
  ok(count === N && kfs === Math.ceil(N / 64), 'streamed ' + count + ' measures with ' + kfs + ' keyframes');
  const grow = (peak - rss0) / 1048576; console.log('200k stream: input', (fs.statSync(inP).size / 1048576).toFixed(1), 'MB, rss growth', grow.toFixed(1), 'MB');
  ok(grow < 80, 'memory stays flat during the stream (' + grow.toFixed(1) + ' MB)');
  // spot check: a late keyframe has the carried state
  const lines = []; for await (const ln of readline.createInterface({ input: fs.createReadStream(outP) })) { const o = M.parseLine(ln); if (o && o.m === 150016) lines.push(o); }
  ok(lines.length === 1 && lines[0].kf === 1 && lines[0].ts && lines[0].cl && lines[0].cl[1], 'late keyframe carries state');
  fs.rmSync(dir, { recursive: true });
}
console.log(`stream tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
