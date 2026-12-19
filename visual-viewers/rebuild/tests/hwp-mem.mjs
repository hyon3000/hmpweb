// node hwp-mem.mjs <paragraphs> : builds a big HWP in memory-light form, writes it to $OUT/big.hwp, then (in a fresh process step) measures load+edit+save
import {buildHwp} from './make-hwp.mjs';
import * as hwp from '../hwp/hwp-rebuild.mjs';
import fs from 'node:fs';
const f = process.argv[2];
if (process.argv[3] === 'make') {
  const n = +process.argv[4], paras = [];
  let seed = 1; const rnd = () => (seed = seed * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < n; i++) { let t = ''; for (let k = 0; k < 60; k++) t += String.fromCharCode(0xac00 + Math.floor(rnd() * 2000)); paras.push({secd: i === 0, text: t, shapes: [[i === 0 ? 16 : 0, i % 3]]}); }
  fs.writeFileSync(f, buildHwp({fonts: ['Arial'], charShapes: [{face: 0, height: 1000}, {face: 0, height: 1200, bold: true}, {face: 0, height: 900}], paraShapes: [{}], sections: [paras]}));
  console.log('made', fs.statSync(f).size);
} else {
  const t = Date.now(), blob = new Blob([fs.readFileSync(f)]);
  try {
    const m = await hwp.load(blob);
    hwp.applyEdits(m, [{id: '0:3', offset: 0, insert: 'X'}]);
    let n = 0; for await (const c of hwp.saveChunks(m)) n += c.length;
    console.log('paras', m.paras.length, 'out bytes', n, 'ms', Date.now() - t);
  } catch (e) { console.log('refused:', e.code, e.message); }
  console.log('peak RSS MB', Math.round(process.resourceUsage().maxRSS / 1024));
}
