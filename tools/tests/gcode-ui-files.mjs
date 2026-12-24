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
// features12 / features16: one long line per feature name (12 / 16 names, Bottom surface and Internal solid infill both map to libvgcode's SolidInfill)
const NAMES = ['Outer wall', 'Inner wall', 'Bottom surface', 'Internal solid infill', 'Sparse infill', 'Top surface', 'Internal bridge', 'Bridge', 'Gap infill', 'Support', 'Support interface', 'Overhang wall', 'Ironing', 'Brim', 'Skirt', 'Prime tower'];
for (const n of [12, 16]) {
  let t = '; HEADER_BLOCK_START\n; BambuStudio 01.08.00.62\n; total estimated time: 0h 1m 0s\n; HEADER_BLOCK_END\nG90\nM83\nG21\n';
  for (let L = 0; L < 2; L++) { t += `;LAYER_CHANGE\n;Z:${0.2 * (L + 1)}\nG1 Z${0.2 * (L + 1)} F600\n`; NAMES.slice(0, n).forEach((f, i) => { t += `; FEATURE: ${f}\n; LINE_WIDTH: 0.45\n; LAYER_HEIGHT: 0.2\nG1 X10 Y${10 + i * 6 + L} F6000\nG1 X90 Y${10 + i * 6 + L} E4 F1800\n`; }); }
  w(`features${n}.gcode`, t);
}
if (big) { const chunk = Buffer.from(genPrint({ dialect: 'orca', layers: 100, segs: 400, lines: 120 }).text), fd = fs.openSync(path.join(dir, 'big.gcode'), 'w'); let n = 0; while (n < big * 1048576) { fs.writeSync(fd, chunk); n += chunk.length; } fs.closeSync(fd); }
console.log(JSON.stringify({ orcaTruth: { feat: o.truth.feat, layers: o.truth.layers.length } }));
