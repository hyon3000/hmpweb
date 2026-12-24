// Node test (no browser, synthetic data only): G-code taken out of a 3MF "sliced plate" package by entry name, and the plate list of inspectThreeMf.
// Usage: node test-gcode-plates.mjs
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { gcodeSource, parseGcodeBytes, gcodeHasE } from './visual-viewers/cad-assets/extra-geometry.mjs?v=039d8c39';
import { inspectThreeMf } from './visual-viewers/cad-assets/mesh-3mf.mjs?v=9eaa4bb2';
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) { // [name, Buffer, deflate?]
  const parts = [], cd = []; let off = 0;
  for (const [name, data, def] of files) {
    const n = Buffer.from(name), body = def ? zlib.deflateRawSync(data) : data, h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(def ? 8 : 0, 8); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(def ? 8 : 0, 10); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, n, body); cd.push(c, n); off += 30 + n.length + body.length;
  }
  const cdb = Buffer.concat(cd), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdb, e]);
}
const plate = (n, len) => `; HEADER_BLOCK_START\n; plate ${n}\n; ${'x'.repeat(9000)}\nG90\nM83\nG1 X0 Y0 Z0.2\n` + Array.from({ length: len }, (_, i) => `G1 X${i + 1} Y${i % 7} E0.1`).join('\n') + '\n';
const pkg = zip([
  ['3D/3dmodel.model', Buffer.from('<model/>'), true], ['Metadata/plate_10.gcode', Buffer.from(plate(10, 50)), true],
  ['Metadata/plate_2.gcode', Buffer.from(plate(2, 20)), true], ['Metadata/plate_1.gcode', Buffer.from(plate(1, 5)), false],
  ['Metadata/plate_1.png', Buffer.from([137, 80, 78, 71]), false], ['Metadata/plate_1.gcode.md5', Buffer.from('0'), true]]);
const file = new Blob([pkg]); file.name = 'Plate.gcode.3mf';
let ok = 0; const t = (c, m) => { assert.ok(c, m); ok++; console.log('ok   ' + m); };
const info = await inspectThreeMf(file);
t(info.ok, 'package is read');
t(info.gcodes.map(g => g.plate).join() === '1,2,10', 'plates listed in numeric order (1, 2, 10), md5 and png ignored');
t(info.gcode === 'Metadata/plate_1.gcode', 'default plate is plate 1');
for (const [name, moves] of [['Metadata/plate_1.gcode', 5], ['Metadata/plate_2.gcode', 20], ['Metadata/plate_10.gcode', 50]]) {
  const src = await gcodeSource(file, 'zip', name); let n = 0;
  await parseGcodeBytes(src, () => { n++; });
  t(src.name === name && n === moves + 1, `${name}: ${n} moves streamed from the ZIP (long 9000-char comment line ignored)`);
}
const def = await gcodeSource(file, 'zip'); t(/plate_10\.gcode$/.test(def.name), 'without an entry name the largest G-code is used (previous behaviour)');
const empty = new Blob([zip([['3D/3dmodel.model', Buffer.from('<model/>'), true]])]); empty.name = 'e.3mf';
const e = await inspectThreeMf(empty); t(e.ok && e.gcodes.length === 0 && e.gcode === null, 'package without plates has an empty plate list');
const bad = new Blob(['not a zip at all']); bad.name = 'b.3mf'; t((await inspectThreeMf(bad)).ok === false, 'non-ZIP is reported, not thrown');
// extrusion vs travel (kind 1 = works, 0 = travel), used to hide travel moves in the viewer
const kinds = async (text, printer) => { const b = new Blob([text]); b.name = 'k.gcode'; const src = await gcodeSource(b, null); const out = []; await parseGcodeBytes(src, (...a) => out.push(a[6]), () => false, { printer: printer ?? await gcodeHasE(src) }); return out.join(''); };
t(await kinds('M83\nG1 X1 E1\nG1 X2\nG0 X3\nG1 X4 E-1\nG1 X5 E0.5\n') === '10001', 'relative E (M83): extrusion 1, no-E move / G0 / retract-move 0');
t(await kinds('M82\nG92 E0\nG1 X1 E1\nG1 X2 E2\nG1 X3 E1.5\nG92 E0\nG1 X4 E0.3\n') === '11 0 1'.replace(/ /g, ''), 'absolute E (M82) with G92 E0: increases extrude, decreases do not');
t(await kinds('G1 Z5 F600\nG1 X10 Y10 E1\n') === '01', 'printer file: moves before the first E are travel (E seen in the head of the file)');
t(await kinds('G0 X1\nG1 X2 F100\nG2 X3 Y1 I0.5 J0\n') !== '' && (await kinds('G0 X1\nG1 X2 F100\nG1 X3\n')) === '011', 'CNC / laser file without E: G1 works (1), G0 rapid is travel (0)');
t(await kinds('G1 X1 E1 ; (M82)\nG1 X2 E2\n', true) === '11', 'comments do not change E mode');
console.log(`\n${ok} checks passed`);
