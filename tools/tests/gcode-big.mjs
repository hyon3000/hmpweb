// Big-file run for the G-code processor (not part of the CI list): node --expose-gc tools/tests/gcode-big.mjs <MB> [dir]
// Writes a synthetic Orca-style file of about <MB> megabytes, streams it through GcodeSession with file-backed row stores (the OPFS stand-in) and prints speed and memory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { genPrint } from './gcode-gen.mjs';
import { GcodeSession } from '../../visual-viewers/cad-assets/gcode-pager.mjs';
const mb = +process.argv[2] || 20, dir = fs.mkdtempSync(path.join(process.argv[3] || os.tmpdir(), 'gcodebig-'));
const hwm = () => +/VmHWM:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1] / 1024, rss = () => process.memoryUsage().rss / 1048576;
const chunk = genPrint({ dialect: 'orca', layers: 100, segs: 400, lines: 120 }).text, file = path.join(dir, 'big.gcode');
{ const fd = fs.openSync(file, 'w'); let n = 0; const b = Buffer.from(chunk); while (n < mb * 1048576) { fs.writeSync(fd, b); n += b.length; } fs.closeSync(fd); }
const size = fs.statSync(file).size;
const handle = name => { const fd = fs.openSync(path.join(dir, name), 'w+'); return { write: (u8, { at }) => fs.writeSync(fd, u8, 0, u8.length, at), read: (u8, { at }) => fs.readSync(fd, u8, 0, u8.length, at), truncate: n => fs.ftruncateSync(fd, n), close: () => fs.closeSync(fd) }; };
const before = { rss: rss(), hwm: hwm() }, t0 = performance.now();
const s = new GcodeSession({ fullHandle: handle('rows'), lodHandle: handle('lod') });
let peak = 0; const tick = setInterval(() => { peak = Math.max(peak, rss()); }, 200);
const m = await s.run({ stream: () => Readable.toWeb(fs.createReadStream(file)), enc: 'utf-8', size });
clearInterval(tick); const sec = (performance.now() - t0) / 1000;
const w0 = performance.now(), w = s.getWindow(m.layers.length - 30, m.layers.length - 1, 2e6);
console.log(JSON.stringify({ fileMB: +(size / 1048576).toFixed(1), seconds: +sec.toFixed(1), MBps: +(size / 1048576 / sec).toFixed(1), rows: m.vertexCount, layers: m.layers.length, rowsFileMB: +(m.vertexCount * 64 / 1048576).toFixed(0),
  lodRows: m.layers.reduce((a, l) => a + l.lodN, 0), rssStartMB: +before.rss.toFixed(0), rssPeakSampledMB: +peak.toFixed(0), VmHWM_MB: +hwm().toFixed(0), rssEndMB: +rss().toFixed(0), windowMs: +(performance.now() - w0).toFixed(0), windowRows: w.rowCount }));
s.close(); fs.rmSync(dir, { recursive: true, force: true });
