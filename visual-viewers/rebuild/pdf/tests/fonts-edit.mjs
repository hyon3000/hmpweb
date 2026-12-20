// node fonts-edit.mjs in.pdf out.pdf "old=>new" [--font=file.ttf]   (manual helper: edit one word, Save As, print stats)
import './env.mjs'; import fs from 'node:fs'; import * as R from '../pdf-rebuild.mjs';
const [inp, out, ed, ...rest] = process.argv.slice(2); const [a, b] = ed.split('=>');
const m = await R.load(new Uint8Array(fs.readFileSync(inp)));
const run = m.pages[0].runs.find(r => r.str.includes(a)); if (!run) throw new Error('word not found');
R.applyEdits(m, [{ id: run.id, text: run.str.replace(a, b) }]);
const f = rest.find(x => x.startsWith('--font=')); console.log('check', await R.checkFonts(m));
const r = await R.save(m, f ? { cjkFont: new Uint8Array(fs.readFileSync(f.slice(7))) } : {});
fs.writeFileSync(out, new Uint8Array(await r.blob.arrayBuffer())); console.log(JSON.stringify({ ...r.stats, log: undefined }), r.stats.log, r.notice, r.warnings); await m.close();
