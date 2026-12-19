import './env.mjs';
import fs from 'node:fs';
import * as R from '../pdf-rebuild.mjs';
const [,, input, out, ...flags] = process.argv;
const fontArg = flags.find(f => f.startsWith('--font='))?.slice(7);
const t0 = Date.now();
const m = await R.load(new Uint8Array(fs.readFileSync(input)), { limits: process.env.HMP_MAXPAGES ? { maxPages: +process.env.HMP_MAXPAGES, maxRuns: 1e7 } : {} });
console.log('editable', m.editable, 'pages', m.pages.length, 'runs', m.pages.reduce((a, p) => a + p.runs.length, 0), 'needsFont', m.needsFont, 'unsupported', JSON.stringify(m.pages.map(p => p.unsupported).filter(u => Object.keys(u).length)));
console.log(m.pages[0].runs.slice(0, 3).map(r => [r.id, r.str.slice(0, 30), r.family, r.bold, r.color, r.ord]));
if (flags.includes('--edit')) { const r0 = m.pages[0].runs[0]; console.log(R.applyEdits(m, [{ id: r0.id, text: 'EDITED ' + (fontArg ? '한글 테스트 ' : '') + r0.str }, { page: 1, add: { x: 72, y: 40, size: 14, text: 'Added line ' + (fontArg ? '추가된 문장' : ''), color: '#cc0000' } }])); }
const res = await R.save(m, { cjkFont: fontArg ? new Uint8Array(fs.readFileSync(fontArg)) : null, faceIndex: 1 });
fs.writeFileSync(out, Buffer.from(await res.blob.arrayBuffer()));
console.log(JSON.stringify(res.stats), res.warnings, (Date.now() - t0) + 'ms', 'rss MB', Math.round(process.memoryUsage().rss / 1e6));
await m.close(); process.exit(0);
