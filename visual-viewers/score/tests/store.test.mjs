// Store / overlay / streamed save tests: node tests/store.test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as M from '../score-model.mjs';
import { ScoreStore } from '../score-store.mjs';
import { FileSource, OverlaySource } from '../score-source.mjs';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
const staves = [M.defaultStaff(0), M.defaultStaff(1, { clef: 'f' })];
const gen = i => {
  const m = M.newMeasure(i, 2);
  m.v[0][0].push({ k: 'n', p: 'C4', d: 4 }, { k: 'n', p: 'D4', d: 4 }, { k: 'r', d: 2 });
  if (i === 0) { m.ts = [4, 4]; m.ks = 0; m.tmp = 100; }
  if (i % 500 === 17) m.ks = (i / 500 | 0) % 5 - 2;
  if (i % 777 === 3) m.ts = i % 2 ? [3, 4] : [4, 4];
  if (i % 301 === 5) m.cl = { 1: i % 2 ? 'c' : 'f' };
  return m;
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmpstore-'));
async function makeFile(N, name) {
  const raw = Array.from({ length: N }, (_, i) => gen(i)), hdr = M.defaultHeader(); hdr.staves = 2;
  const sc = M.normalizeScore({ hdr, staves, measures: M.cloneJSON(raw) });
  const p = path.join(dir, name), lines = [M.lineOf(sc.hdr), ...staves.map(M.lineOf), ...sc.measures.map(M.lineOf)];
  fs.writeFileSync(p, lines.join('\n') + '\n'); return { p, raw, hdr };
}
async function open(p) {
  const f = await fs.openAsBlob(p), src = new FileSource(f); await src.open();
  const ov = new OverlaySource(src);
  const store = new ScoreStore({ hdr: src.hdr, staves: src.staves, base: { count: src.count, readBase: (a, b) => ov.baseRange(a, b), firstOf: (a, b) => src.firstOf(a, b) } });
  return { src, ov, store, f };
}
const sync = (o, sent = new Set()) => { const d = o.store.describe(sent); o.ov.set(JSON.parse(JSON.stringify({ ...d, objs: d.objs }))); return d; };
const saveText = async o => { let s = ''; const parts = []; for await (const c of o.ov.save(1 << 16)) parts.push(typeof c === 'string' ? Buffer.from(c) : Buffer.from(c)); return Buffer.concat(parts).toString(); };
const linesOf = t => t.split('\n').filter(l => l.startsWith('{"m"')).map(l => JSON.parse(l));
const golden = (raw, hdr, edit) => { const ms = M.cloneJSON(raw); const r = edit(ms) || ms; return M.normalizeScore({ hdr: { ...hdr }, staves: M.cloneJSON(staves), measures: r }).measures; };

{ // 1. untouched file: measure part is byte identical
  const { p } = await makeFile(3000, 'a.hmpscore'); const o = await open(p); sync(o);
  const out = await saveText(o), orig = fs.readFileSync(p, 'utf8'), cut = t => t.slice(t.indexOf('{"m":0'));
  ok(cut(out) === cut(orig), 'untouched file saves byte-identical measure lines');
}
{ // 2. edit one note far into the file: only that block differs, the rest identical, result equals normalising the edited score
  const { p, raw, hdr } = await makeFile(3000, 'b.hmpscore'); const o = await open(p);
  await o.store.ensure(1500, 1510); const m = o.store.touch(1503); m.v[0][0].push({ k: 'n', p: 'E5', d: 8 });
  o.store.compact(1500, 1510); sync(o);
  const out = await saveText(o), got = linesOf(out), want = golden(raw, hdr, ms => { ms[1503].v[0][0].push({ k: 'n', p: 'E5', d: 8 }); });
  ok(got.length === 3000 && got.every((x, i) => canon(x) === canon(want[i])), 'single note edit == normalised edited score');
  const origLines = fs.readFileSync(p, 'utf8').split('\n'), outLines = out.split('\n'); let diff = 0; for (let i = 0; i < origLines.length; i++) if (origLines[i] !== outLines[i]) diff++;
  ok(diff <= 1 + 1, 'only the edited line differs from the original (' + diff + ')');
  ok(o.store.residentCount() <= 20, 'resident measures stay small: ' + o.store.residentCount());
}
{ // 3. insert and delete measures, key/time change carried to later keyframes
  const { p, raw, hdr } = await makeFile(3000, 'c.hmpscore'); const o = await open(p);
  o.store.splice(10, 0, [M.newMeasure(10, 2)]); o.store.splice(2000, 3, []);
  sync(o); const out = await saveText(o), got = linesOf(out);
  const want = golden(raw, hdr, ms => { ms.splice(10, 0, M.newMeasure(10, 2)); ms.splice(2000, 3); return ms; });
  { const bad = got.findIndex((x, i) => canon(x) !== canon(want[i])); if (bad >= 0) console.log(bad, canon(got[bad]).slice(0, 400), '\n', canon(want[bad]).slice(0, 400)); ok(got.length === 2998 && bad < 0, 'insert + delete == normalised edited score ' + got.length); }
  // time signature change at measure 5 carried forward
  const o2 = await open(p); await o2.store.ensure(0, 10); const mm = o2.store.touch(5); mm.ts = [2, 4];
  await o2.store.carry(6, 'ts', [3, 4], [2, 4]); o2.store.compact(0, 10); sync(o2);
  const g2 = linesOf(await saveText(o2)), w2 = golden(raw, hdr, ms => { ms[5].ts = [2, 4]; return ms; });
  ok(g2.length === 3000 && g2.every((x, i) => canon(x) === canon(w2[i])), 'time change carried through keyframes (first diff ' + g2.findIndex((x, i) => canon(x) !== canon(w2[i])) + ')');
  // state seen by the viewer (range) after the change
  const r = await o2.ov.range(1000, 1004); ok(r[0].ts && r[0].m === 1000, 'overlay range gives first measure state');
}
{ // 4. undo-like round trip: restore the original JSON and the saved file equals the original again
  const { p } = await makeFile(700, 'd.hmpscore'); const o = await open(p);
  await o.store.ensure(300, 305); const before = JSON.stringify(o.store.at(302)); o.store.touch(302).v[0][0].length = 0; JSON.stringify(o.store.at(302));
  const m = o.store.touch(302); Object.keys(m).forEach(k => delete m[k]); Object.assign(m, JSON.parse(before)); o.store.compact(0, 0); sync(o);
  const out = await saveText(o), orig = fs.readFileSync(p, 'utf8'), cut = t => t.slice(t.indexOf('{"m":0'));
  ok(cut(out) === cut(orig), 'edit then restore gives the original lines');
}
{ // 5. huge: 200k measures, edit near the start and the middle, save streams in flat memory
  const N = 200000, p = path.join(dir, 'big.hmpscore'), w = fs.createWriteStream(p); const hdr = M.defaultHeader(); hdr.staves = 2; hdr.measures = N;
  w.write(M.lineOf(hdr) + '\n'); for (const s of staves) w.write(M.lineOf(s) + '\n'); const S = M.newStreamState(staves); let blk = [];
  const wr = x => new Promise(r => w.write(x, r));
  for (let i = 0; i < N; i++) { blk.push(gen(i)); if (blk.length === 64 || i === N - 1) { M.normalizeStream(S, blk); await wr(blk.map(M.lineOf).join('\n') + '\n'); blk = []; } }
  await new Promise(r => w.end(r));
  const o = await open(p); const rss0 = process.memoryUsage().rss; let peak = rss0; const t0 = Date.now();
  await o.store.ensure(100, 110); o.store.touch(105).v[0][0].push({ k: 'n', p: 'G4', d: 4 }); o.store.splice(150000, 1, []); o.store.compact(100, 110); sync(o);
  const wrf = fs.createWriteStream(path.join(dir, 'big.out')); let n = 0;
  for await (const c of o.ov.save(1 << 20)) { if (!wrf.write(c)) await new Promise(r => wrf.once('drain', r)); peak = Math.max(peak, process.memoryUsage().rss); n++; }
  await new Promise(r => wrf.end(r));
  const grow = (peak - rss0) / 1048576; console.log('200k edit+save:', ((Date.now() - t0) / 1000).toFixed(1), 's, rss growth', grow.toFixed(1), 'MB, out', (fs.statSync(path.join(dir, 'big.out')).size / 1048576).toFixed(1), 'MB');
  ok(grow < 120, 'streamed save keeps memory flat (' + grow.toFixed(1) + ' MB)');
  const f2 = await fs.openAsBlob(path.join(dir, 'big.out')), s2 = new FileSource(f2); await s2.open(); ok(s2.count === N - 1, 'saved file has ' + s2.count + ' measures');
  const mid = await s2.range(105, 106); ok(mid[0].v[0][0].length === 4, 'edit present in the saved file');
}
fs.rmSync(dir, { recursive: true });
console.log(`store tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
