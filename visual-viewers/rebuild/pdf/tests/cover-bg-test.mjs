// node cover-bg-test.mjs   (needs pdftoppm for the pixel checks; they are skipped without it)
// Regression: editing text inside a table cell that has a coloured background must not leave a white box. When an edited run cannot be patched in
// place (overlay path, forced here with r.noInPlace) the old words are covered by a replay of the page's own graphics inside the words' box, so the
// colour / gradient / pattern / picture under the old text is drawn again. Hand-built PDFs, one cell each: solid RGB, CMYK, gray, axial shading,
// tiling pattern, picture, alpha fill over another fill, rotated page, a translucent fill drawn AFTER the text. Every case is edited with a longer, a
// shorter and a Korean text. Reference = the same page generated without any text: inside the cell, no pixel may be white where the reference is
// not, and (short edit) the part of the cell that held only old words must equal the reference.
import './env.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import * as R from '../pdf-rebuild.mjs';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-cover-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let pass = 0, skipped = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const lat = s => new Uint8Array(Buffer.from(s, 'latin1'));
function build(objs) {
  const parts = [lat('%PDF-1.5\n')]; let len = 9; const offs = [];
  objs.forEach((o, i) => { offs.push(len); const body = typeof o === 'string' ? o : `<< ${o.d} /Length ${o.data.length} >>\nstream\n${o.data}\nendstream`; const s = lat(`${i + 1} 0 obj\n${body}\nendobj\n`); parts.push(s); len += s.length; });
  const x = offs.length + 1; parts.push(lat(`xref\n0 ${x}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${x} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const CELL = [50, 100, 200, 40];            // x y w h (the coloured cell); text baseline at (60, 115)
const re = `${CELL.join(' ')} re`;
const TEXT = t => `0 g BT /F1 14 Tf 1 0 0 1 60 115 Tm (${t}) Tj ET`;
const OLD = 'Original text here';
// case: {res: extra resource entries, ext: extra objects (numbered from 6), bg: content before the text, after: content after the text, rotate}
const cases = {
  rgb: { bg: `0.75 0.88 1 rg ${re} f` },
  cmyk: { bg: `0 0.45 0.6 0 k ${re} f` },
  gray: { bg: `0.65 g ${re} f` },
  shading: { res: '/Shading << /Sh1 6 0 R >>', ext: [{ d: '', data: '' }], bg: `q ${re} W n /Sh1 sh Q`, shading: true },
  pattern: { res: '/Pattern << /P1 6 0 R >>', bg: `/Pattern cs /P1 scn ${re} f`, pattern: true },
  image: { res: '/XObject << /Im1 6 0 R >>', bg: 'q 200 0 0 40 50 100 cm /Im1 Do Q', image: true },
  alpha: { res: '/ExtGState << /GA << /ca 0.5 >> >>', bg: `0.2 0.6 0.2 rg ${re} f q /GA gs 1 0.2 0.2 rg 50 100 120 40 re f Q` },
  rotated: { rotate: 90, bg: `1 0.9 0.4 rg ${re} f` },
  after: { res: '/ExtGState << /GA << /ca 0.4 >> >>', bg: '', after: `q /GA gs 0 0.4 1 rg ${re} f Q`, bgFirst: `0.9 0.9 0.5 rg ${re} f` },
};
function pdf(name, withText, text = OLD) {
  const c = cases[name];
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'];
  let res = `/Font << /F1 5 0 R >> ${c.res || ''}`;
  objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] ${c.rotate ? `/Rotate ${c.rotate}` : ''} /Contents 4 0 R /Resources << ${res} >> >>`);
  const content = `${c.bgFirst || ''}\n${c.bg}\n${withText ? TEXT(text) : ''}\n${c.after || ''}`;
  objs.push({ d: '', data: content }); objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  if (c.shading) objs.push('<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [50 0 250 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0.6 0.6] /C1 [0.4 0.6 1] /N 1 >> /Extend [true true] >>');
  if (c.pattern) objs.push({ d: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>', data: '0.9 0.3 0.3 rg 0 0 5 5 re f 0.3 0.3 0.9 rg 5 5 5 5 re f 1 0.9 0.5 rg 5 0 5 5 re f 0.5 1 0.6 rg 0 5 5 5 re f' });
  if (c.image) objs.push({ d: '/Type /XObject /Subtype /Image /Width 4 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode', data: 'FF8080 80FF80 8080FF FFFF80 80FFFF FF80FF C0C0C0 A0D0A0>' });
  return build(objs);
}
if (process.env.DUMP) { fs.writeFileSync(process.env.DUMP, pdf("rgb", true)); process.exit(0); }
const havePdftoppm = spawnSync('pdftoppm', ['-v']).status !== null;
function render(buf, file) { fs.writeFileSync(path.join(tmp, file + '.pdf'), buf); const r = spawnSync('pdftoppm', ['-r', '72', path.join(tmp, file + '.pdf'), path.join(tmp, file)]); if (r.status) throw new Error('pdftoppm: ' + r.stderr); const f = fs.readdirSync(tmp).find(n => n.startsWith(file + '-') && n.endsWith('.ppm')); const b = fs.readFileSync(path.join(tmp, f)); fs.rmSync(path.join(tmp, f));
  const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1')); return { w: +m[1], h: +m[2], d: b.subarray(m[0].length) }; }
// the cell in pixel space (72 dpi: 1 pt = 1 px, y flipped; rotate 90: x' = y, y' = x)
function cellRect(c, w, h) { const [x, y, cw, ch] = CELL; if (c.rotate === 90) return [y, x, ch, cw]; return [x, h - y - ch, cw, ch]; }
function metrics(name, ed, ref) {
  const c = cases[name], [cx, cy, cw, ch] = cellRect(c, ref.w, ref.h); let white = 0, n = 0;
  for (let j = cy; j < cy + ch; j++) for (let i = cx; i < cx + cw; i++) { const k = (j * ref.w + i) * 3; n++;
    if (ed.d[k] >= 250 && ed.d[k + 1] >= 250 && ed.d[k + 2] >= 250 && (ref.d[k] < 235 || ref.d[k + 1] < 235 || ref.d[k + 2] < 235)) white++; }
  return { white, n };
}
function residue(name, ed, ref, x0, x1) { // old-words-only band: same as the reference
  const c = cases[name], [cx, cy, cw, ch] = cellRect(c, ref.w, ref.h); let bad = 0, n = 0;
  const [a, b] = c.rotate === 90 ? [0, 0] : [x0, x1];
  if (c.rotate === 90) return { bad: 0, n: 1 };
  for (let j = cy; j < cy + ch; j++) for (let i = a; i < b; i++) { const k = (j * ref.w + i) * 3; n++; if (Math.max(Math.abs(ed.d[k] - ref.d[k]), Math.abs(ed.d[k + 1] - ref.d[k + 1]), Math.abs(ed.d[k + 2] - ref.d[k + 2])) > 14) bad++; }
  return { bad, n };
}
async function edit(buf, text) {
  const m = await R.load(new Uint8Array(buf)); const r = m.pages[0].runs.find(x => x.str.includes('Original')); assert.ok(r, 'run found'); r.noInPlace = true;
  R.applyEdits(m, [{ id: r.id, text }]); const out = await R.save(m, {}); await m.close(); return Buffer.from(await out.blob.arrayBuffer());
}
for (const name of Object.keys(cases)) {
  for (const [label, text] of [['longer', 'Replacement text that is much longer than before'], ['shorter', 'Hi'], ['korean', '한글 텍스트']]) {
    const out = await edit(pdf(name, true), text);
    ok(out.subarray(0, 5).toString() === '%PDF-', `${name}/${label}: saved`);
    fs.writeFileSync(path.join(tmp, 'tt.pdf'), out); const txt = spawnSync('pdftotext', [path.join(tmp, 'tt.pdf'), '-']);
    if (!txt.error && txt.status === 0 && label !== 'korean') ok(txt.stdout.toString().replace(/\s+/g, ' ').includes(text.slice(0, 12)), `${name}/${label}: pdftotext finds the new text`);
    if (!txt.error && txt.status === 0) ok(!txt.stdout.toString().includes('Original'), `${name}/${label}: the old words are gone from the page text, not just hidden`);
    if (!havePdftoppm) { skipped++; continue; }
    if (process.env.KEEP) fs.copyFileSync(path.join(tmp, 'tt.pdf'), path.join(process.env.KEEP, `${name}-${label}.pdf`));
    const ed = render(out, `${name}-${label}`), ref = render(pdf(name, false), `${name}-ref`);
    const m = metrics(name, ed, ref);
    ok(m.white <= m.n * 0.004, `${name}/${label}: no white box inside the coloured cell (${m.white} white of ${m.n} px)`);
    if (label === 'shorter' && name !== 'rotated') { const r = residue(name, ed, ref, 90, 160); ok(r.bad <= r.n * 0.01, `${name}/shorter: area of the old words equals the plain background (${r.bad} of ${r.n} px differ)`); }
  }
}
// In place (no overlay): the same edit must not need a cover at all and must keep the cell colour.
for (const name of ['rgb', 'cmyk', 'gray', 'shading']) {
  const m = await R.load(new Uint8Array(pdf(name, true))); const r = m.pages[0].runs.find(x => x.str.includes('Original')); R.applyEdits(m, [{ id: r.id, text: 'Edited in place' }]);
  const out = Buffer.from(await (await R.save(m, {})).blob.arrayBuffer()); await m.close();
  if (!havePdftoppm) { skipped++; continue; }
  const ed = render(out, `${name}-inplace`), ref = render(pdf(name, false), `${name}-ref2`), k = metrics(name, ed, ref);
  ok(k.white <= k.n * 0.004, `${name}/in place: no white box (${k.white} of ${k.n} px)`);
}
console.log(`cover-bg-test: ${pass} checks passed` + (skipped ? ` (${skipped} pixel checks skipped: no pdftoppm)` : '')); process.exit(0);
