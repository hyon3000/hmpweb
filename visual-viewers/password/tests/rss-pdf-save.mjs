// SPDX-License-Identifier: MIT
// Memory check of the big-PDF saves: node rss-pdf-save.mjs encrypt|ocr [mode]. Builds a sparse ~1 GB synthetic PDF (100 pages with a 10 MB image each),
// runs the save in THIS process and prints idle and peak RSS. mode "old" runs the old in-memory writer for the comparison (needs the old copies _old-encrypt.mjs / _old-ocr.mjs from git, not committed).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { bigPdf } from './pdf-fixtures.mjs';
const [, , what = 'encrypt', mode = 'new'] = process.argv, pages = +(process.env.PAGES || 100), mb = +(process.env.IMG_MB || 10);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-rss-')), big = path.join(tmp, 'big.pdf'), outp = path.join(tmp, 'out.pdf');
const size = bigPdf(big, { pages, imgBytes: mb * 1048576 }); const file = await fs.openAsBlob(big);
const rss = () => process.memoryUsage().rss / 1048576; let peak = 0; const t = setInterval(() => { peak = Math.max(peak, rss()); }, 20);
await new Promise(r => setTimeout(r, 200)); const idle = rss(); peak = idle; const t0 = Date.now();
let outBytes = 0;
if (what === 'encrypt') {
  const { encryptPdf } = mode === 'old' ? await import('../_old-encrypt.mjs') : await import('../pdf-encrypt.mjs');
  let fd; const sinkFor = async () => ({ write: async u => { if (fd === undefined) fd = fs.openSync(outp, 'w'); fs.writeSync(fd, u); }, finish: async ty => { fs.closeSync(fd); return fs.openAsBlob(outp, { type: ty }); }, abort: async () => { } });
  try { const r = mode === 'old' ? await encryptPdf(file, 'pw', {}) : await encryptPdf(file, 'pw', { sinkFor }); outBytes = r.size; } catch (e) { console.log('error: ' + e.message); }
} else {
  const { writeOcrText } = await import(mode === 'old' ? '../../ocr/_old-ocr.mjs' : '../../ocr/ocr-pdf-write.mjs');
  const r = await writeOcrText(file, { getPage: async () => ({ lines: [{ t: 'Scanned words ' + 'x'.repeat(40), x: 100, y: 150, w: 150, h: 12, a: 0, c: .9 }] }), loadEditFont: async () => new Uint8Array(0) });
  outBytes = r.blob.size; if (r.written !== pages) console.log('written ' + r.written);
}
clearInterval(t); peak = Math.max(peak, rss());
console.log(`${what} ${mode}: file ${(size / 1048576).toFixed(0)} MiB, output ${(outBytes / 1048576).toFixed(0)} MiB, ${Date.now() - t0} ms, RSS idle ${idle.toFixed(0)} MiB, peak ${peak.toFixed(0)} MiB, peak-idle ${(peak - idle).toFixed(0)} MiB`);
fs.rmSync(big, { force: true }); fs.rmSync(outp, { force: true }); fs.rmdirSync(tmp);
