// node rtf-mem.mjs <file.rtf> : load + edit + save, prints peak RSS
import {load, save, applyEdits} from '../rtf/rtf-rebuild.mjs';
import fs from 'node:fs';
const f = process.argv[2];
const t = Date.now();
const blob = new Blob([fs.readFileSync(f)]); // test harness only: a Blob backed by disk would be used in the browser
try {
  const m = await load(blob);
  applyEdits(m, [{id: 'p0', offset: 0, insert: 'X'}]);
  let n = 0;
  const {saveChunks} = await import('../rtf/rtf-rebuild.mjs');
  for await (const c of saveChunks(m)) n += c.length;
  console.log('paras', m.paras.length, 'out chars', n, 'ms', Date.now() - t);
} catch (e) { console.log('refused:', e.code, e.message, 'ms', Date.now() - t); }
console.log('peak RSS MB', Math.round(process.resourceUsage().maxRSS / 1024));
