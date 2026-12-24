// Writes the synthetic files test-gcode-ui.py opens: node tools/tests/gcode-ui-files.mjs <dir> [bigMB]
// orca.gcode, prusa.gcode, cura.gcode, pocket.nc, print.bgcode, multi.gcode (colour changes + 2 tools), big.gcode (only when bigMB is given)
import fs from 'node:fs';
import path from 'node:path';
import { genPrint, genNc } from './gcode-gen.mjs';
import { encodeBgcode } from './bgcode-enc.mjs';
const dir = process.argv[2], big = +process.argv[3] || 0; fs.mkdirSync(dir, { recursive: true });
const w = (n, t) => fs.writeFileSync(path.join(dir, n), t);
const o = genPrint({ dialect: 'orca', layers: 12, m600At: -1 });
w('orca.gcode', o.text); w('prusa.gcode', genPrint({ dialect: 'prusa', layers: 10 }).text); w('cura.gcode', genPrint({ dialect: 'cura', layers: 8 }).text);
w('pocket.nc', genNc().text); w('multi.gcode', genPrint({ dialect: 'orca', layers: 12, m600At: 3, toolAt: 5 }).text);
fs.writeFileSync(path.join(dir, 'print.bgcode'), encodeBgcode(genPrint({ dialect: 'prusa', layers: 6 }).text));
w('many.gcode', genPrint({ dialect: 'orca', layers: 60, segs: 120, lines: 30 }).text);
if (big) { const chunk = Buffer.from(genPrint({ dialect: 'orca', layers: 100, segs: 400, lines: 120 }).text), fd = fs.openSync(path.join(dir, 'big.gcode'), 'w'); let n = 0; while (n < big * 1048576) { fs.writeSync(fd, chunk); n += chunk.length; } fs.closeSync(fd); }
console.log(JSON.stringify({ orcaTruth: { feat: o.truth.feat, layers: o.truth.layers.length } }));
