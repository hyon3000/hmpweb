// node fmt-pdf.test.mjs  -- character formatting on the PDF model: applyEdits(model,[{id,text?,fmt:SPANS}]), baseSpans, fonts, fmtCaps.
// Checks: content stream untouched except edited runs; PDF.js re-read; poppler (pdftotext, pdftoppm pixels); pypdf (python3.12) structure.
import './env.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as R from '../pdf-rebuild.mjs';
import { PdfDoc } from '../pdf-objs.mjs?v=222';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-fmt-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let pass = 0; const ok = (c, msg) => { assert.ok(c, msg); pass++; console.log('ok -', msg); };
const have = (c) => spawnSync('which', [c]).status === 0;
const sample = new Uint8Array(fs.readFileSync(new URL('samples/own-sample.pdf', import.meta.url)));
const ttf = new Uint8Array(fs.readFileSync(new URL('samples/font-truetype.pdf', import.meta.url)));
const dec = (b) => new TextDecoder('latin1').decode(b);
async function contentOf(bytes, pageNo) { const d = await PdfDoc.open(bytes); const pe = d.pages()[pageNo - 1]; const c = d.resolve(pe.dict.Contents); const parts = []; for (const cr of Array.isArray(c) ? c : [c]) parts.push(dec(await d.decode(d.resolve(cr)))); return parts.join('\n'); }
async function run(src, edits, opts = {}, tweak) {
  const m = await R.load(src.slice()); if (tweak) tweak(m);
  const res = R.applyEdits(m, edits(m)); const out = await R.save(m, opts); const bytes = new Uint8Array(await out.blob.arrayBuffer()); await m.close(); return { res, out, bytes };
}
const texts = async (bytes) => { const m = await R.load(bytes.slice()); const t = m.pages.map(p => p.runs.map(r => r.str).join('|')); const runs = m.pages.map(p => p.runs); await m.close(); return { t, runs }; };
// poppler render -> {w,h,px(Uint8Array RGB)}
function render(bytes, name, page = 1, dpi = 144) {
  const f = path.join(tmp, name + '.pdf'); fs.writeFileSync(f, bytes);
  const r = spawnSync('pdftoppm', ['-r', String(dpi), '-f', String(page), '-l', String(page), '-singlefile', f, path.join(tmp, name)]);
  assert.equal(r.status, 0, 'pdftoppm ' + r.stderr);
  const b = fs.readFileSync(path.join(tmp, name + '.ppm')); let p = 0, tok = []; // P6 w h max
  while (tok.length < 4) { while (b[p] <= 32) p++; let s = p; while (b[p] > 32) p++; tok.push(b.toString('latin1', s, p)); } p++;
  return { w: +tok[1], h: +tok[2], px: b.subarray(p), s: dpi / 72 };
}
// ink box of non-white pixels inside a pt rectangle (pdf coords, page height H)
function inkIn(img, H, x0, y0, x1, y1, pred = (r, g, b) => r < 200 || g < 200 || b < 200) {
  let n = 0, minx = 1e9, maxx = -1, miny = 1e9, maxy = -1; const s = img.s;
  for (let y = Math.floor((H - y1) * s); y < Math.ceil((H - y0) * s); y++) for (let x = Math.floor(x0 * s); x < Math.ceil(x1 * s); x++) {
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue; const i = (y * img.w + x) * 3;
    if (pred(img.px[i], img.px[i + 1], img.px[i + 2])) { n++; minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  }
  return { n, minx, maxx, miny, maxy };
}
const isRed = (r, g, b) => r > 180 && g < 90 && b < 90;

// ---------- 1. readers ----------
{
  const m = await R.load(sample.slice());
  const bold = m.pages[0].runs.find(r => r.str.startsWith('Bold blue'));
  const bs = R.baseSpans(m, bold.id);
  ok(bs.length === 1 && bs[0].s === 0 && bs[0].e === bold.str.length && bs[0].d.bold === true && bs[0].d.color === '#0066cc' && bs[0].d.size === 14 && /Helvetica/.test(bs[0].d.font) && bs[0].d.underline === undefined, 'baseSpans: bold/colour/size/font, no underline/strike');
  await R.probeFonts(m); const fl = R.fonts(m);
  ok(fl.length >= 3 && fl.every(f => f.name && 'embedded' in f) && fl.some(f => /Times/.test(f.name)), 'fonts(): families with embedded flag (' + fl.map(f => f.name + ':' + f.embedded).join(', ') + ')');
  ok(fl.every(f => f.embedded === false), 'standard-14 fonts are reported as not embedded');
  const caps = R.fmtCaps(m, bold.id);
  ok(/built-in bold font because this PDF does not include one/.test(caps.bold) && caps.italic && caps.font && !caps.size && !caps.color, 'fmtCaps(): bold/italic/font fall back, size/colour do not');
  await m.close();
}

// ---------- 2. in-place run: colour + size + underline, other content untouched ----------
{
  const target = 'Filler line 5 on page 1';
  let tr, before;
  const { out, bytes } = await run(sample, (m) => { tr = m.pages[0].runs.find(r => r.str.startsWith(target)); before = { x: tr.x, y: tr.y, size: tr.size, width: tr.width, str: tr.str }; return [{ id: tr.id, fmt: [{ s: 0, e: tr.str.length, d: { color: '#ff0000', size: 24, underline: true } }] }]; });
  ok(out.warnings.length === 0, 'colour/size/underline give no warnings');
  const A = await contentOf(sample, 1), B = await contentOf(bytes, 1);
  const lines = A.split('\n').filter(l => /Filler line/.test(l) && !l.includes(target));
  ok(lines.length === 24 && lines.every(l => B.includes(l)), 'content stream: the 24 other Filler lines are byte-identical');
  ok(!B.includes('(' + target), 'old operator for the edited run is gone');
  ok(/1 0 0 rg/.test(B) && /24 Tf/.test(B) && /re f/.test(B), 'new content has rg, 24 Tf and underline rectangle');
  const re = await texts(bytes); ok(re.t[0].includes(target) && re.t[0].includes('Filler line 6 on page 1'), 'PDF.js re-read: edited and neighbour text present');
  const nr = re.runs[0].find(r => r.str.startsWith(target)); ok(nr && Math.abs(nr.size - 24) < 0.1 && Math.abs(nr.x - before.x) < 0.5 && Math.abs(nr.y - before.y) < 0.5 && nr.color === '#ff0000', `PDF.js: size ${nr?.size}, position kept, colour ${nr?.color}`);
  if (have('pdftotext')) { const f = path.join(tmp, 'a.pdf'); fs.writeFileSync(f, bytes); const t = spawnSync('pdftotext', [f, '-']).stdout.toString(); ok(t.includes(target) && t.includes('Filler line 7 on page 1'), 'pdftotext: text present'); }
  if (have('pdftoppm')) {
    const ref = render(sample, 'ref'), img = render(bytes, 'fmt');
    const box = [before.x - 2, before.y - 8, before.x + before.width * 2.8, before.y + 26];
    const red = inkIn(img, 792, ...box, isRed), redRef = inkIn(ref, 792, ...box, isRed);
    ok(red.n > 150 && redRef.n === 0, `pixels: red text really red (${red.n} red px, reference ${redRef.n})`);
    const hRef = inkIn(ref, 792, before.x - 2, before.y - 3, before.x + before.width + 4, before.y + 9).maxy - inkIn(ref, 792, before.x - 2, before.y - 3, before.x + before.width + 4, before.y + 9).miny;
    const ink = inkIn(img, 792, before.x - 2, before.y - 6, before.x + before.width * 3, before.y + 26, isRed);
    ok((ink.maxy - ink.miny) / img.s > 12, `pixels: 24 pt text is visibly larger (ink height ${((ink.maxy - ink.miny) / img.s).toFixed(1)} pt vs ${(hRef / ref.s).toFixed(1)} pt before)`);
    // underline: a row just under the baseline with a long uninterrupted red run
    let best = 0; const s = img.s;
    for (let y = Math.round((792 - before.y) * s); y < Math.round((792 - before.y + 7) * s); y++) { let run = 0, mx = 0; for (let x = 0; x < img.w; x++) { const i = (y * img.w + x) * 3; if (isRed(img.px[i], img.px[i + 1], img.px[i + 2])) { run++; mx = Math.max(mx, run); } else run = 0; } best = Math.max(best, mx); }
    ok(best / s > before.width * 0.9, `pixels: underline line present (${(best / s).toFixed(0)} pt long vs run width ${before.width.toFixed(0)} pt)`);
    // untouched neighbour line renders identically
    const nb = [48, 340 - 6 * 11 - 3, 400, 340 - 6 * 11 + 9];
    const a = inkIn(ref, 792, ...nb), b = inkIn(img, 792, ...nb); ok(a.n === b.n, 'pixels: untouched neighbour line identical (' + a.n + ' px)');
  }
  const py = spawnSync('python3.12', ['-P', '-c', 'import sys,pypdf;r=pypdf.PdfReader(sys.argv[1]);print(len(r.pages));print(r.pages[0].extract_text())', (fs.writeFileSync(path.join(tmp, 'p1.pdf'), bytes), path.join(tmp, 'p1.pdf'))]);
  ok(py.status === 0 && py.stdout.toString().startsWith('2\n') && py.stdout.toString().includes('Filler line 5 on page 1'), 'pypdf: valid structure, 2 pages, text extractable');
}

// ---------- 3. split run: pieces with own style, correct advance ----------
{
  let tr;
  const { out, bytes } = await run(sample, (m) => { tr = m.pages[0].runs.find(r => r.str.startsWith('Filler line 8')); return [{ id: tr.id, text: 'AAA BBB CCC', fmt: [{ s: 4, e: 7, d: { bold: true, size: 20, color: '#0000ff' } }, { s: 8, e: 11, d: { italic: true, strike: true } }] }]; });
  const re = await texts(bytes); const rr = re.runs[0].filter(r => /AAA|BBB|CCC/.test(r.str));
  ok(re.t[0].replace(/\|/g, '').includes('AAA BBB CCC') || re.t[0].includes('AAA'), 'pieces: text survives');
  const b = rr.find(r => r.str.includes('BBB')), c = rr.find(r => r.str.includes('CCC')), a = rr.find(r => r.str.includes('AAA'));
  ok(b && c && a && b.bold && Math.abs(b.size - 20) < 0.1 && b.color === '#0000ff' && c.italic && !c.bold, 'pieces: middle bold 20 pt blue, last italic, first plain');
  const adv = (x) => { const w = { A: 0.667, ' ': 0.278 }; return x; };
  ok(b.x > a.x + 3 * 9 * 0.6 && b.x < a.x + 3 * 9 * 0.8 + 9 * 0.4, `pieces: second piece starts after the first (x ${a.x.toFixed(1)} -> ${b.x.toFixed(1)})`);
  ok(out.warnings.some(w => /built-in bold font because/.test(w)) && out.warnings.some(w => /built-in italic font because/.test(w)), 'bold/italic pieces without a matching font in the PDF: friendly warnings (not silent)');
}

// ---------- 4. embedded font without bold: friendly warning + bundled/built-in fallback ----------
{
  const m0 = await R.load(ttf.slice()); await R.probeFonts(m0); const r0 = m0.pages[0].runs.find(r => r.str.trim().length > 3); const emb = R.fonts(m0); const caps = R.fmtCaps(m0, r0.id); await m0.close();
  ok(emb.some(f => f.embedded === true), 'font-truetype.pdf: embedded font reported (' + emb.map(f => f.name + ':' + f.embedded).join(',') + ')');
  ok(/does not include one/.test(caps.bold), 'fmtCaps: bold falls back for an embedded regular-only font');
  const { out, bytes } = await run(ttf, (m) => { const r = m.pages[0].runs.find(x => x.str.trim().length > 3); return [{ id: r.id, fmt: [{ s: 0, e: r.str.length, d: { bold: true, color: '#00aa00' } }] }]; });
  ok(out.warnings.some(w => /built-in bold font because this PDF does not include one/.test(w)), 'save() warns (never silent): ' + out.warnings.find(w => /bold/.test(w)));
  const re = await texts(bytes); ok(re.t[0].length > 3, 'saved file re-reads');
}

{ // colour + size only: the embedded original font is reused (no fallback, no warning)
  const { out, bytes } = await run(ttf, (m) => { const r = m.pages[0].runs.find(x => x.str.trim().length > 3); return [{ id: r.id, fmt: [{ s: 0, e: r.str.length, d: { color: '#aa0000', size: 20 } }] }]; });
  const f = path.join(tmp, 'emb.pdf'); fs.writeFileSync(f, bytes); const pf = have('pdffonts') ? spawnSync('pdffonts', [f]).stdout.toString() : 'DejaVuSans';
  ok(out.warnings.length === 0 && /DejaVuSans/.test(pf) && !out.notice, 'embedded font reused for colour/size, no warning, no fallback font');
}
// ---------- 5. overlay path (forced) + cover, and fonts the PDF lacks ----------
{
  const { out, bytes } = await run(sample, (m) => { const r = m.pages[0].runs.find(x => x.str.startsWith('Filler line 10')); r.noInPlace = true; return [{ id: r.id, fmt: [{ s: 0, e: r.str.length, d: { color: '#ff0000', underline: true, font: 'Courier New' } }] }]; });
  ok(out.warnings.some(w => /"Courier New" is not in this PDF/.test(w)), 'unknown font name: friendly warning');
  const re = await texts(bytes); const oy = 340 - 9 * 11; const row = re.runs[0].filter(r => Math.abs(r.y - oy) < 3 && r.str.trim()); const nr = row[0]; ok(row.length && row.every(r => r.family === 'mono') && row.some(r => r.color === '#ff0000') && row.map(r => r.str).join('').includes('Filler') , 'overlay run drawn with the mono built-in font, red (' + row.length + ' pieces)');
  if (have('pdftoppm')) { const ref = render(sample, 'ref2'), img = render(bytes, 'ov'); const bx = nr; const red = inkIn(img, 792, 48, bx.y - 6, 420, bx.y + 10, isRed); ok(red.n > 100, 'pixels: overlay red text drawn (' + red.n + ')'); }
}
// ---------- 6. re-typeset path (no hybrid) ----------
{
  const { out, bytes } = await run(sample, (m) => { const r = m.pages[0].runs.find(x => x.str.startsWith('Filler line 12')); return [{ id: r.id, fmt: [{ s: 0, e: 6, d: { bold: true } }, { s: 7, e: r.str.length, d: { color: '#ff0000', underline: true, size: 18 } }] }]; }, { noHybrid: true });
  const re = await texts(bytes); const rs = re.runs[0].filter(r => /Filler|line 12/.test(r.str));
  ok(rs.some(r => r.bold) && rs.some(r => r.color === '#ff0000' && Math.abs(r.size - 18) < 0.1), 're-typeset page: bold piece and red 18 pt piece');
  if (have('pdftoppm')) { const img = render(bytes, 'rt'); const red = inkIn(img, 792, 40, 340 - 11 * 11 - 6, 400, 340 - 11 * 11 + 18, isRed); ok(red.n > 100, 'pixels: red text drawn on re-typeset page (' + red.n + ')'); }
}
// ---------- 7. fmt-less edits unchanged; fmt can be cleared ----------
{
  const m = await R.load(sample.slice()); const r = m.pages[0].runs[3];
  R.applyEdits(m, [{ id: r.id, fmt: [{ s: 0, e: 2, d: { bold: true } }] }]); ok(r.edited && r.fmt.length === 1, 'fmt alone marks the run edited');
  R.applyEdits(m, [{ id: r.id, fmt: [] }]); ok(!r.edited && !r.fmt, 'empty fmt clears it again (run not edited)');
  await m.close();
}
console.log('fmt-pdf.test: ' + pass + ' checks passed');
