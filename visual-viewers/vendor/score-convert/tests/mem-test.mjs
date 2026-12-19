// Peak-memory check: node mem-test.mjs <file.nwctxt>. Streams the file through the converter, prints lines/bytes out and VmHWM/RSS.
import fs from 'node:fs';
import { convertLines } from '../gpl/convert.js';
const f = process.argv[2], ext = f.split('.').pop();
const rs = fs.createReadStream(f, { highWaterMark: 1 << 20 });
const t0 = Date.now(); let n = 0, bytes = 0;
for await (const l of convertLines(rs, ext)) { n++; bytes += l.length; }
const st = fs.readFileSync('/proc/self/status', 'utf8');
const g = k => +(new RegExp(k + ':\\s+(\\d+)').exec(st)[1]) / 1024;
console.log(JSON.stringify({ file: f, inMB: +(fs.statSync(f).size / 1048576).toFixed(1), lines: n, outMB: +(bytes / 1048576).toFixed(1), peakRSS_MB: +g('VmHWM').toFixed(1), rss_MB: +g('VmRSS').toFixed(1), sec: (Date.now() - t0) / 1000 }));
