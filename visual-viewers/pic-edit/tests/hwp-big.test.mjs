// A big synthetic binary HWP (default 24 MB for CI; pass MB for a heavy run, e.g. 300): many picture controls over many large picture files.
// Opens it with the rebuild reader, finds a picture deep inside by the scanner's id, moves + resizes it, saves it as HWPX, and prints time and peak RSS per step.
// Usage: node hwp-big.test.mjs [MB, default 24] [file to write, default a temp file]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildHwp } from '../../rebuild/tests/make-hwp.mjs';
import * as hwp from '../../rebuild/hwp/hwp-rebuild.mjs';
import { picturesOf, picId } from '../../rebuild/hwp/hwp-pic-edit.mjs';
import { IMG } from './hwpx-fixture.mjs';


const MB = +(process.argv[2] || 24), out = process.argv[3] || path.join(os.tmpdir(), `hmp-big-${process.pid}.hwp`);
let pass = 0, fails = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
let peak = 0; const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50); tick.unref();
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';
const step = async (name, f) => { peak = 0; const t = Date.now(), r = await f(); peak = Math.max(peak, process.memoryUsage().rss); console.log(`time ${name}: ${((Date.now() - t) / 1000).toFixed(1)} s, peak RSS ${mb(peak)}`); return r; };

// ---- build: ~4 MB picture files (a real tiny PNG, then incompressible bytes after IEND, which decoders ignore), every picture control uses one of them ----
const nBins = Math.max(2, Math.floor(MB / 4)), pngs = {}, perBin = 4 * 1048576;
for (let i = 1; i <= nBins; i++) pngs[i] = Buffer.concat([Buffer.from(IMG.C), crypto.randomBytes(perBin)]);
const nPics = nBins * 40, paras = [{ secd: true, ps: 0, text: 'Big document' }];
for (let i = 0; i < nPics; i++) paras.push({ ps: 0, text: 'Paragraph ' + i, pic: { bin: 1 + i % nBins, w: 4000 + i % 50, h: 4000, attr: 5 << 21, voff: 2000 + (i % 400) * 50, hoff: 2000 + (i % 300) * 50, z: 1 + i % 90, dim: [40, 40], crop: [0, 0, 40, 40] } });
await step(`build ${MB} MB HWP (${nBins} picture files, ${nPics} pictures)`, async () => { fs.writeFileSync(out, buildHwp({ compress: false, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs, sections: [paras] })); });
for (const k of Object.keys(pngs)) delete pngs[k];
const file = await fs.openAsBlob(out); console.log(`file ${mb(file.size)}`);

// The editing reader refuses files over LIMITS.maxFile (32 MB), streams over 48 MB and picture files over 24 MB in all: as a friendly "too large to edit" (the picture scanner then
// leaves the pictures uneditable, copy only). HMP_LIFT_LIMITS=1 lifts the limits, to measure what the whole-model load would cost.
const lift = !!process.env.HMP_LIFT_LIMITS;
if (lift) {   // the same module instance hwp-rebuild uses (its import carries a ?v= tag)
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '../../rebuild/hwp'), tag = /from '\.\/hwp-reader\.mjs(\?v=[^']*)'/.exec(fs.readFileSync(path.join(dir, 'hwp-rebuild.mjs'), 'utf8'))?.[1] || '';
  const { LIMITS } = await import(path.join(dir, 'hwp-reader.mjs') + tag);
  Object.assign(LIMITS, { maxFile: 1e12, maxStream: 1e12, maxBin: 1e12, maxParas: 1e9 });
}
let m;
try { m = await step('open (hwp-rebuild.load)', () => hwp.load(file)); } catch (e) {
  ok(MB > 32 && /too large to edit/.test(e.message) && e.code === 'too-big', `open: ${MB} MB is refused with the friendly message "${e.message}" (pictures stay copy-only)`);
  if (!process.argv[3]) fs.rmSync(out, { force: true }); console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
}
const list = await step('find all pictures', async () => picturesOf(m, 0));
ok(list.length === nPics, `${list.length} pictures found`);
const target = Math.floor(nPics / 2), id = picId(0, target), pic = list[target].run.pic;
let n = 0, bins = 0;
await step(`move + resize picture #${target} and save as HWPX`, async () => {
  const o = await hwp.save(m, { title: 't', edits: { pictures: [{ id, width: 60, height: 50, crop: { l: 0, t: 0, r: 0, b: 0 }, ref: {}, at: { kind: 'page', page: 0, x: 123, y: 234 } }] } });
  n = o.size;
  if (MB <= 64) { const { readParts } = await import('./hwpx-fixture.mjs'); const parts = await readParts(new Uint8Array(await o.arrayBuffer())); bins = [...parts.keys()].filter((k) => k.startsWith('BinData/')).length; }
});
ok(n > file.size * 0.75 && (MB > 64 || bins === nBins), `saved: ${mb(n)}, ${bins || '?'} picture files (all ${nBins} kept)`);
ok(pic.w === 4000 + target % 50 && pic.place.vertOffset === 2000 + (target % 400) * 50, 'the model is restored after the save (undo)');
if (!process.argv[3]) fs.rmSync(out, { force: true });
console.log(`\n${pass} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
