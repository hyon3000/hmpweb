// node qbalance-test.mjs   (the pixel check needs pdftoppm; it is skipped without it)
// Regression: the overlay cover (a replay of the page graphics clipped to the old words' box, pdf-hybrid renderHybrid) must survive a page
// stream whose q/Q are unbalanced. (1) a q left open at the end of the stream kept the cover's clip active, so a LONGER replacement text was cut
// off at the old words' box; (2) unmatched Q (ignored by viewers) popped the cover's clip, so the page graphics were replayed over the whole page.
import './env.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process'; import * as R from '../pdf-rebuild.mjs';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-qbal-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const lat = s => new Uint8Array(Buffer.from(s, 'latin1'));
function build(content) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', { d: '', data: content }, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const parts = [lat('%PDF-1.5\n')]; let len = 9; const offs = [];
  objs.forEach((o, i) => { offs.push(len); const body = typeof o === 'string' ? o : `<< ${o.d} /Length ${o.data.length} >>\nstream\n${o.data}\nendstream`; const s = lat(`${i + 1} 0 obj\n${body}\nendobj\n`); parts.push(s); len += s.length; });
  const x = offs.length + 1; parts.push(lat(`xref\n0 ${x}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${x} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const page = (pre, post) => `${pre}1 1 0.8 rg 0 0 300 200 re f\n0 g BT /F1 14 Tf 1 0 0 1 60 115 Tm (Original text here) Tj ET\n0 g BT /F1 14 Tf 1 0 0 1 60 40 Tm (Keep me) Tj ET${post}`;
async function edit(buf, text) {
  const m = await R.load(new Uint8Array(buf)); const r = m.pages[0].runs.find(x => x.str.includes('Original')); assert.ok(r, 'run found'); r.noInPlace = true;
  R.applyEdits(m, [{ id: r.id, text }]); const out = await R.save(m, {}); await m.close(); return Buffer.from(await out.blob.arrayBuffer());
}
function streams(buf) { const out = []; for (const m of buf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)endstream/g)) { const b = Buffer.from(m[1], 'latin1'); try { out.push(zlib.inflateSync(b).toString('latin1')); } catch { out.push(m[1]); } } return out; }
// Viewer semantics: q pushes, Q pops (ignored when nothing to pop), "W n" clips the current level. Returns, for each "re f" of the full page, whether a clip was active.
function fullPageFills(s) {
  const t = s.split(/\s+/).filter(Boolean), st = [false]; const res = [];
  for (let i = 0; i < t.length; i++) { const o = t[i];
    if (o === 'q') st.push(st.at(-1)); else if (o === 'Q') { if (st.length > 1) st.pop(); } else if (o === 'W' && t[i + 1] === 'n') st[st.length - 1] = true;
    else if (o === 're' && t[i - 4] === '0' && t[i - 3] === '0' && t[i - 2] === '300' && t[i - 1] === '200' && t[i + 1] === 'f') res.push(st.at(-1)); }
  return { res, depth: st.length - 1, clip: st.at(-1) };
}
// (1) q left open at the end: the longer text must be drawn in full, and the stream must end balanced.
{ const out = await edit(build(page('', '\nq 0.5 0 0 0.5 0 0 cm\n')), 'NEWWORD REPLACEMENT MUCH LONGER TEXT');
  const c = streams(out).find(s => s.includes('NEWWORD') || s.includes('4e4557574f5244')) || streams(out).join('\n');
  const before = c.slice(0, c.lastIndexOf('BT', c.indexOf('/HMPs'))), f = fullPageFills(before);
  ok(!f.clip && f.depth === 1, 'open q: the new text is drawn with no clip and only its own q open (depth ' + f.depth + ', clip ' + f.clip + ')');
  if (spawnSync('pdftoppm', ['-v']).status !== null) {
    fs.writeFileSync(path.join(tmp, 'a.pdf'), out); spawnSync('pdftoppm', ['-r', '72', path.join(tmp, 'a.pdf'), path.join(tmp, 'a')]);
    const b = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find(n => n.endsWith('.ppm')))), m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1')), W = +m[1], d = b.subarray(m[0].length);
    let maxX = 0; for (let y = 72; y < 90; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 3; if (d[k] + d[k + 1] + d[k + 2] < 200) maxX = Math.max(maxX, x); }
    ok(maxX > 250, 'open q: the longer replacement text is not cut at the old words\' box (rightmost ink x=' + maxX + ')');
  }
}
// (2) unmatched Q at the start: the replayed page background stays inside the cover clip.
{ const out = await edit(build(page('Q Q\n', '')), 'NEW'); const all = streams(out).join('\n'), f = fullPageFills(all);
  ok(f.res.length >= 2, 'unmatched Q: the cover replay is present (' + f.res.length + ' full-page fills)');
  ok(f.res.slice(1).every(Boolean), 'unmatched Q: every replayed full-page fill is clipped to the old words\' box ' + JSON.stringify(f.res));
}
console.log(`qbalance-test: ${pass} checks passed`); process.exit(0);
