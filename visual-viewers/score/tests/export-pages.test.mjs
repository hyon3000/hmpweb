// Page-accurate export: node tests/export-pages.test.mjs   (PDF is parsed back with the repo's PDF reader; SVG/PNG-less checks, no browser)
import '../../rebuild/pdf/tests/env.mjs';
import fs from 'node:fs';
import * as R from '../../rebuild/pdf/pdf-rebuild.mjs';
import * as M from '../score-model.mjs';
import { loadScore } from './render-svg.mjs';
import { exportScore, countPages, parsePageRange, normalizeExportOptions } from '../score-export-pages.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const asset = f => new Uint8Array(fs.readFileSync(new URL('../../../assets/fonts/' + f, import.meta.url)));
const fonts = { otf: async () => asset('Bravura.otf'), woff2: async () => asset('Bravura.woff2') };
const docOf = (sc, title) => ({ hdr: { ...sc.hdr, ...(title ? { title, composer: 'A. Composer' } : {}) }, staves: sc.staves, count: sc.measures.length, read: async (a, b) => sc.measures.slice(a, b) });
// a long one-staff score: 60 measures of eighth notes; measure 20 carries a page-break flag, measure 10 a system break
const staves = [M.defaultStaff(0, { name: 'P', clef: 'g' })], ms = [];
for (let i = 0; i < 60; i++) { const m = M.newMeasure(i, 1); m.ts = [4, 4]; m.ks = 0; m.tmp = 120; m.v[0][0] = ['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B4', 'C5'].map((p, k) => ({ k: 'n', p, d: 8, ...(i === 5 && k === 3 ? { hid: 1 } : {}) })); ms.push(m); }
const sc = { hdr: M.defaultHeader(), staves, measures: M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: ms }).measures };
const doc = docOf(sc, 'Test Piece');
ok(JSON.stringify(parsePageRange('1-3, 5, 8-')) !== '' && parsePageRange('1-3, 5, 8-').test(9) && !parsePageRange('1-3, 5').test(4) && parsePageRange('x').all, 'page range parser');
const o0 = normalizeExportOptions({ size: 'letter', ml: 500, mr: 500, dpi: 9999 }, doc.hdr);
ok(Math.abs(normalizeExportOptions({ size: 'letter', orient: 'l' }, doc.hdr).wmm - 279.4) < 0.01 && o0.dpi === 600 && o0.notes.length === 1, 'options: letter landscape, dpi clamped, huge margin reduced with a note');
const n = await countPages(doc, { size: 'a4' }); ok(n >= 2, 'long score has several A4 pages: ' + n);
const nl = await countPages(doc, { size: 'a4', scale: 50 }); ok(nl < n, 'smaller scale -> fewer pages (' + nl + ' < ' + n + ')');
const nc = await countPages(doc, { size: 'custom', w: 400, h: 600 }); ok(nc <= n, 'custom bigger paper -> not more pages');
// PDF
const r = await exportScore(doc, { format: 'pdf', size: 'a4' }, { fonts });
const bytes = new Uint8Array(await r.blob.arrayBuffer()); const head = String.fromCharCode(...bytes.slice(0, 8));
ok(head.startsWith('%PDF-1.5') && r.pages === n && r.written === n, 'PDF written with all pages');
const m = await R.load(bytes.slice()); const txt = m.pages.map(p => p.runs.map(x => x.str).join(' ')).join('\n');
ok(m.pages.length === n, 'PDF.js reads back ' + m.pages.length + ' pages');
ok(/Test Piece/.test(txt) && /A\. Composer/.test(txt), 'title and composer text present');
ok(/\b2\b/.test(m.pages[1].runs.map(x => x.str).join(' ')), 'page 2 shows its page number');
const mb = m.pages[0].mediabox || m.pages[0].view; if (mb) ok(Math.abs((mb[2] - mb[0]) - 595.28) < 1, 'MediaBox is A4 width (' + (mb[2] - mb[0]) + ')'); else ok(true, 'mediabox n/a');
await m.close();
const raw = new TextDecoder('latin1').decode(bytes); ok(/CIDFontType0/.test(raw) && /HMPB\+Bravura/.test(raw), 'Bravura subset embedded');
ok(bytes.length < 400000, 'PDF is small thanks to the subset: ' + bytes.length);
const r2 = await exportScore(doc, { format: 'pdf', pages: '2' }, { fonts }); const m2 = await R.load(new Uint8Array(await r2.blob.arrayBuffer())); ok(m2.pages.length === 1 && r2.pages >= 2, 'page range 2 writes one page'); await m2.close();
const r3 = await exportScore(doc, { format: 'pdf', pages: '99' }, { fonts }); ok(!r3.blob && r3.notes.some(s => /no pages/.test(s)), 'empty range degrades to a friendly note');
// SVG, per page, one at a time
const files = []; const rs = await exportScore(doc, { format: 'svg', pages: '1-2' }, { fonts, onPage: f => files.push(f) });
ok(files.length === 2 && /<svg/.test(files[0].text) && files[0].name.endsWith('-p1.svg') && /Test Piece/.test(files[0].text), 'SVG pages 1-2 with title');
ok(/width="793\.7|width="794"/.test(files[0].text) || /width="79[34]/.test(files[0].text), 'SVG page is A4 wide at 96 dpi');
// hidden objects are omitted: measure 6 note hidden -> fewer paths than if shown
const cnt = s => (s.match(/<path/g) || []).length;
const sc2 = { ...sc, measures: sc.measures.map(x => ({ ...x, v: x.v.map(sv => sv.map(v => v.map(e => { const c = { ...e }; delete c.hid; return c; }))) })) };
const f2 = []; await exportScore(docOf(sc2, 'Test Piece'), { format: 'svg', pages: '1' }, { fonts, onPage: f => f2.push(f) });
ok(f2[0].text !== files[0].text && cnt(f2[0].text) > cnt(files[0].text), 'a hidden note is not drawn in the export');
// page break flag honoured
const brk = { ...sc, measures: sc.measures.map((x, i) => i === 3 ? { ...x, pb: 1 } : x) };
const nb = await countPages(docOf(brk, 'T'), { size: 'a4' }); ok(nb > n, 'a forced page break (pb flag) adds a page: ' + nb + ' vs ' + n);
// abort
const ac = new AbortController(); ac.abort(); let aborted = false; try { await exportScore(doc, { format: 'pdf' }, { fonts, signal: ac.signal }); } catch (e) { aborted = e.name === 'AbortError'; } ok(aborted, 'cancel works');
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
