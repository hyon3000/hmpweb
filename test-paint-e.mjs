// Node tests of Paint group E (colour and files): colour modes, bit depth, ICC profiles, selective colour, colour to alpha,
// SVG / PDF / XCF / EXR / ICO / TGA / camera raw / AVIF files, metadata. Synthetic data only.
// Each test module lives in visual-viewers/paint/ext/colour/test/ or visual-viewers/paint/ext/files/test/ (kit.mjs is the
// shared helper) and exports `default async function (t)`; t has ok / eq / near / throws.
// Run: node test-paint-e.mjs [name-filter]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeT } from './visual-viewers/paint/ext/colour/test/kit.mjs?v=f3e6f886';

const here = path.dirname(fileURLToPath(import.meta.url)), only = process.argv[2] || '';
const dirs = ['visual-viewers/paint/ext/colour/test', 'visual-viewers/paint/ext/files/test'];
const files = dirs.flatMap(d => fs.existsSync(path.join(here, d)) ? fs.readdirSync(path.join(here, d)).filter(f => f.endsWith('.mjs') && f !== 'kit.mjs').sort().map(f => path.join(here, d, f)) : []);
let pass = 0, fail = 0;
const failed = [];
for (const f of files) {
  const name = path.relative(here, f);
  if (only && !name.includes(only)) continue;
  const t = makeT(), t0 = Date.now();
  try {
    const m = await import(pathToFileURL(f).href + '?v=0');
    if (typeof m.default !== 'function') { t.ok(false, name + ' exports no default test function'); }
    else await m.default(t);
  } catch (e) { t.ok(false, name + ' threw: ' + (e?.stack || e)); }
  console.log(`${t.fail ? 'FAIL' : 'ok  '} ${name}: ${t.pass} passed${t.fail ? ', ' + t.fail + ' failed' : ''} (${Date.now() - t0} ms)`);
  pass += t.pass; fail += t.fail; if (t.fail) failed.push(name);
}
console.log(`\ntest-paint-e: ${pass} passed, ${fail} failed${failed.length ? ' in ' + failed.join(', ') : ''}`);
process.exit(fail ? 1 : 0);
