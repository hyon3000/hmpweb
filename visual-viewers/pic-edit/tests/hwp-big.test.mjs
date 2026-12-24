// A big synthetic binary HWP (default 48 MB for CI; pass MB for a heavy run, e.g. 300): many picture controls over many large picture files.
// Pictures are read from the .hwp one at a time when they are needed (LazyBin), so there is no size limit on them: the test opens it, finds a picture deep inside by the scanner's id,
// moves + resizes it, saves as HWPX, and checks that EVERY picture file in the saved HWPX is byte-identical to the source (no placeholder, nothing dropped).
// A second, smaller file has its picture streams deflated (the usual case in real files). Prints time and peak RSS per step.
// Usage: node hwp-big.test.mjs [MB, default 48] [file to write, default a temp file]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildHwp } from '../../rebuild/tests/make-hwp.mjs';
import * as hwp from '../../rebuild/hwp/hwp-rebuild.mjs';
import { picturesOf, picId } from '../../rebuild/hwp/hwp-pic-edit.mjs';
import { IMG, readParts } from './hwpx-fixture.mjs';

const MB = +(process.argv[2] || 48), out = process.argv[3] || path.join(os.tmpdir(), `hmp-big-${process.pid}.hwp`);
let pass = 0, fails = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
let peak = 0; const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50); tick.unref();
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';
const step = async (name, f) => { peak = 0; const t = Date.now(), r = await f(); peak = Math.max(peak, process.memoryUsage().rss); console.log(`time ${name}: ${((Date.now() - t) / 1000).toFixed(1)} s, peak RSS ${mb(peak)}`); return r; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ~4 MB picture files (a real tiny PNG, then incompressible bytes after IEND, which decoders ignore); every picture control uses one of them
function make(mbSize, compress) {
  const nBins = Math.max(2, Math.floor(mbSize / 4)), pngs = {};
  for (let i = 1; i <= nBins; i++) pngs[i] = Buffer.concat([Buffer.from(IMG.C), crypto.randomBytes(4 * 1048576)]);
  const nPics = nBins * 40, paras = [{ secd: true, ps: 0, text: 'Big document' }];
  for (let i = 0; i < nPics; i++) paras.push({ ps: 0, text: 'Paragraph ' + i, pic: { bin: 1 + i % nBins, w: 4000 + i % 50, h: 4000, attr: 5 << 21, voff: 2000 + (i % 997) * 20, hoff: 2000 + (i % 300) * 50, z: 1 + i % 90, dim: [40, 40], crop: [0, 0, 40, 40] } });
  return { bytes: buildHwp({ compress, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs, sections: [paras] }), hashes: Object.values(pngs).map(sha), nBins, nPics };
}

async function run(label, mbSize, compress, file) {
  const built = await step(`${label}: build ${mbSize} MB HWP`, async () => { const b = make(mbSize, compress); fs.writeFileSync(file, b.bytes); b.bytes = null; return b; });
  const blob = await fs.openAsBlob(file); console.log(`${label}: file ${mb(blob.size)}, ${built.nBins} picture files, ${built.nPics} pictures`);
  const m = await step(`${label}: open (hwp-rebuild.load)`, () => hwp.load(blob));
  const list = picturesOf(m, 0);
  ok(list.length === built.nPics, `${label}: ${list.length} pictures found`);
  ok(m.bin.size === built.nBins && [...m.bin.values()].every((b) => b.blob.lazy), `${label}: ${m.bin.size} picture files, none read yet (lazy)`);
  const target = Math.floor(built.nPics / 2), pic = list[target].run.pic;
  let o;
  await step(`${label}: move + resize picture #${target} and save as HWPX`, async () => {
    o = await hwp.save(m, { title: 't', edits: { pictures: [{ id: picId(0, target), width: 60, height: 50, crop: { l: 0, t: 0, r: 0, b: 0 }, ref: {}, at: { kind: 'page', page: 0, x: 123, y: 234 } }] } });
  });
  const parts = await readParts(new Uint8Array(await o.arrayBuffer()));
  const got = [...parts].filter(([k]) => k.startsWith('BinData/')).map(([, v]) => sha(v));
  ok(got.length === built.nBins && built.hashes.every((h) => got.includes(h)), `${label}: saved ${mb(o.size)}: all ${built.nBins} picture files are there, byte-identical to the source`);
  ok(![...parts.keys()].some((k) => /placeholder/i.test(k)) && [...parts].filter(([k]) => k.startsWith('BinData/')).every(([, v]) => v.length > 1000000), `${label}: no placeholder picture`);
  ok(pic.w === 4000 + target % 50 && pic.place.vertOffset === 2000 + (target % 997) * 20, `${label}: the model is restored after the save (undo)`);
  const sec = new TextDecoder().decode(parts.get('Contents/section0.xml'));
  ok(sec.includes('width="6000" height="5000"') , `${label}: the edit is in the saved section`);
}
await run('plain', MB, false, out);
await run('deflated', Math.min(MB, 16), true, out + '.z');
for (const f of [out, out + '.z']) if (!process.argv[3]) fs.rmSync(f, { force: true });
console.log(`\n${pass} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
