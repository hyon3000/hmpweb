// node visual-viewers/rebuild/tests/fmt-rebuild.test.mjs   (OUT=<dir> keeps the saved files; external PDF checks run when soffice + poppler exist)
// Character formatting (applyEdits {id, fmt: SPANS}) for the rebuild models: rtf, hwp(->hwpx), doc(->docx), ppt(->pptx).
// Each case applies formats to a partial range, saves, reads the saved file back with an independent parser and checks that the
// formatting is on exactly that range and everything else stays as it was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as rtf from '../rtf/rtf-rebuild.mjs';
import * as hwp from '../hwp/hwp-rebuild.mjs';
import * as doc from '../doc/doc-rebuild.mjs';
import * as ppt from '../ppt/ppt-rebuild.mjs';
import {readDirectory, readEntry} from '../../doc-edit-zip.mjs';
import {PROPS} from '../common/charfmt.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'fmt-rebuild-'));
fs.mkdirSync(OUT, {recursive: true});
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const blobOf = f => new Blob([fs.readFileSync(path.join(here, f))]);
const DELTA = {bold: true, italic: true, underline: true, strike: true, size: 20, color: '#ff0000', font: 'Courier New'};

// spans -> one object per character; merge a delta over a range
const perChar = (spans, n) => { const a = Array.from({length: n}, () => ({})); for (const s of spans) for (let i = s.s; i < Math.min(s.e, n); i++) a[i] = {...s.d}; return a; };
function expected(base, s, e, d) { return base.map((x, i) => (i >= s && i < e ? {...x, ...d} : x)); }
function compare(tag, exp, got, s, e) {
  let bad = 0, first = '';
  exp.forEach((x, i) => {
    for (const k of PROPS) {
      let w = x[k], g = got[i]?.[k];
      if (w === undefined) continue;
      if (k === 'color') { w = w === 'auto' ? 'auto' : w.toLowerCase(); g = !g ? 'auto' : g.toLowerCase(); }
      if (k === 'font' && typeof w === 'string') { w = w.toLowerCase(); g = (g || '').toLowerCase(); }
      if (w !== g) { bad++; if (!first) first = `char ${i} ${k}: expected ${w} got ${g}`; }
    }
  });
  ok(bad === 0, `${tag}: formatting exactly on [${s},${e}) and nothing else changed${first ? ' (' + first + ')' : ''}`);
}
const fmtSpans = (s, e, d = DELTA) => [{s, e, d}];

// ---- RTF ----
const rtfSrc = String.raw`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fnil Times New Roman;}{\f1\fswiss Arial;}}{\colortbl;\red0\green128\blue0;}
\paperw11906\paperh16838\margl1417\margr1417\margt1417\margb1417
\pard\fs32\b Heading line\b0\par
\pard Plain text, {\i italic words} and {\f1\fs20\ul small Arial} then \cf1 green\cf0  and more plain text here.\par
\pard Third paragraph stays unchanged.\par
}`;
let outFiles = {};
{
  const m = await rtf.load(new Blob([rtfSrc]));
  const id = 'p1', text = rtf.paragraphs(m).find(p => p.id === id).text, s = 6, e = 31;
  const base = perChar(rtf.baseSpans(m, id), text.length), other = perChar(rtf.baseSpans(m, 'p2'), 10);
  ok(base.length === text.length && base[0].size === 16 && base[0].font === 'Times New Roman', 'rtf: baseSpans reads size/font defaults');
  ok(rtf.fonts(m).includes('Arial') && rtf.fonts(m).includes('Times New Roman'), 'rtf: fonts()');
  const plain = Buffer.from(await (await rtf.save(m)).arrayBuffer());
  fs.writeFileSync(path.join(OUT, 'rtf-plain.rtf'), plain);
  rtf.applyEdits(m, [{id, fmt: fmtSpans(s, e)}, {id: 'p0', fmt: fmtSpans(0, 4, {bold: false})}]);
  const out = Buffer.from(await (await rtf.save(m)).arrayBuffer());
  fs.writeFileSync(path.join(OUT, 'rtf-fmt.rtf'), out);
  const t = out.toString('latin1');
  ok(!/[\x80-\xff]/.test(t) && t.includes('\\fs40') && t.includes('Courier New') && /\\red255\\green0\\blue0;/.test(t) && t.includes('\\strike') && t.includes('\\ul'), 'rtf: output has \\fs40, new font and colour table entries, \\strike, \\ul');
  const m2 = await rtf.load(new Blob([out]));
  compare('rtf p1', expected(base, s, e, DELTA), perChar(rtf.baseSpans(m2, id), text.length), s, e);
  ok(perChar(rtf.baseSpans(m2, 'p0'), 12)[0].bold === false && perChar(rtf.baseSpans(m2, 'p0'), 12)[5].bold === true, 'rtf: p0 bold switched off on the range only');
  ok(JSON.stringify(perChar(rtf.baseSpans(m2, 'p2'), 10)) === JSON.stringify(other), 'rtf: untouched paragraph identical');
  ok(rtf.paragraphs(m2).map(p => p.text).join('|') === rtf.paragraphs(await rtf.load(new Blob([plain]))).map(p => p.text).join('|'), 'rtf: text unchanged');
  // text edit + fmt in one call (offsets in the edited text)
  const m3 = await rtf.load(new Blob([rtfSrc]));
  rtf.applyEdits(m3, [{id, offset: 0, remove: 5, insert: 'ABCDEFGH', fmt: fmtSpans(0, 8, {color: '#0000ff'})}]);
  const m4 = await rtf.load(await rtf.save(m3));
  const g = perChar(rtf.baseSpans(m4, id), 40);
  ok(rtf.paragraphs(m4).find(p => p.id === id).text.startsWith('ABCDEFGH') && g[7].color === '#0000ff' && g[8].color !== '#0000ff', 'rtf: text edit + fmt in the same call');
  outFiles.rtf = ['rtf-plain.rtf', 'rtf-fmt.rtf'];
}

// ---- zip helpers (independent reader of what the writers produced) ----
async function unzipText(blob, name) { const dir = await readDirectory(blob); return new TextDecoder().decode(await readEntry(dir, name, 64 << 20)); }
const xmlUnesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// ---- HWP -> HWPX ----
{
  const m = await hwp.load(blobOf('sample.hwp'));
  const id = '0:1', text = hwp.paragraphs(m).find(p => p.id === id).text, s = 5, e = 25;
  const base = perChar(hwp.baseSpans(m, id), text.length);
  const nShapes = m.charShapes.length;
  const plain = await hwp.save(m);
  hwp.applyEdits(m, [{id, fmt: fmtSpans(s, e)}, {id: '0:0', fmt: fmtSpans(1, 3, {size: 20.5, color: '#00ff00'})}]);
  ok(m.charShapes.length > nShapes && m.fonts.includes('Courier New') && hwp.fonts(m).includes('Courier New'), 'hwp: new charShapes and font added to the model');
  const out = await hwp.save(m);
  fs.writeFileSync(path.join(OUT, 'hwp-plain.hwpx'), Buffer.from(await plain.arrayBuffer()));
  fs.writeFileSync(path.join(OUT, 'hwp-fmt.hwpx'), Buffer.from(await out.arrayBuffer()));
  const readBack = async (blob, pid, len) => {
    const head = await unzipText(blob, 'Contents/header.xml'), sec = await unzipText(blob, 'Contents/section0.xml');
    const faces = {}; for (const fm of head.matchAll(/<hh:fontface lang="(\w+)"[^>]*>(.*?)<\/hh:fontface>/g)) faces[fm[1]] = [...fm[2].matchAll(/<hh:font id="(\d+)" face="([^"]*)"/g)].map(x => xmlUnesc(x[2]));
    const cp = {}; for (const c of head.matchAll(/<hh:charPr id="(\d+)" height="(\d+)" textColor="([^"]*)"[^>]*>(.*?)<\/hh:charPr>/g)) {
      const b = c[4], fr = k => +new RegExp(`<hh:fontRef [^>]*${k}="(\\d+)"`).exec(b)[1];
      cp[c[1]] = {size: c[2] / 100, color: c[3], bold: b.includes('<hh:bold/>'), italic: b.includes('<hh:italic/>'), underline: !/<hh:underline type="NONE"/.test(b), strike: !/<hh:strikeout shape="NONE"/.test(b), hangul: faces.HANGUL[fr('hangul')], latin: faces.LATIN[fr('latin')]};
    }
    const target = hwp.paragraphs(m).find(p => p.id === pid).text;
    for (const chunk of sec.split('</hp:p>')) {
      const runs = [...chunk.matchAll(/<hp:run charPrIDRef="(\d+)"><hp:t>([^<]*)<\/hp:t><\/hp:run>/g)].map(x => [x[1], xmlUnesc(x[2])]);
      if (runs.map(r => r[1]).join('') !== target) continue;
      const res = [];
      for (const [c, t] of runs) for (const ch of t) { const p = cp[c], f = /[가-힯]/.test(ch) ? p.hangul : p.latin; for (let k = 0; k < ch.length; k++) res.push({bold: p.bold, italic: p.italic, underline: p.underline, strike: p.strike, size: p.size, color: p.color, font: f}); }
      return res;
    }
    return null;
  };
  const got = await readBack(out, id, text.length), got0 = await readBack(plain, id, text.length);
  ok(got && got.length === text.length, 'hwpx: paragraph found in the saved file');
  // hwp font faces: the delta's font is applied to every language, so latin/hangul chars both read Courier New
  compare('hwpx 0:1', expected(base, s, e, DELTA), got, s, e);
  compare('hwpx 0:1 (no fmt) round trip', base, got0, 0, 0);
  const t0 = hwp.paragraphs(m).find(p => p.id === '0:0').text, b0 = perChar(hwp.baseSpans(await hwp.load(blobOf('sample.hwp')), '0:0'), t0.length);
  compare('hwpx 0:0', expected(b0, 1, 3, {size: 20.5, color: '#00ff00'}), await readBack(out, '0:0', t0.length), 1, 3);
  const h = await unzipText(out, 'Contents/header.xml');
  ok(/charProperties itemCnt="(\d+)"/.exec(h)[1] == m.charShapes.length && /fontface lang="LATIN" fontCnt="\d+"/.test(h), 'hwpx: charProperties itemCnt matches');
  outFiles.hwpx = ['hwp-plain.hwpx', 'hwp-fmt.hwpx'];
}

// ---- DOC -> DOCX ----
{
  const m = await doc.load(blobOf('fixtures/t1.doc'));
  const id = 'p1', text = doc.paragraphs(m).find(p => p.id === id).text, s = 10, e = 30;
  const base = perChar(doc.baseSpans(m, id), text.length);
  const plain = await doc.save(m);
  const baseOther = JSON.stringify(doc.baseSpans(m, 'p2'));
  ok(doc.fonts(m).length > 0, 'doc: fonts()');
  doc.applyEdits(m, [{id, fmt: fmtSpans(s, e)}, {id: 'p0', fmt: fmtSpans(0, 4, {bold: false, color: '#0000ff'})}]);
  ok(JSON.stringify(doc.baseSpans(m, 'p2')) === baseOther, 'doc: other paragraph untouched');
  const out = await doc.save(m);
  fs.writeFileSync(path.join(OUT, 'doc-plain.docx'), Buffer.from(await plain.arrayBuffer()));
  fs.writeFileSync(path.join(OUT, 'doc-fmt.docx'), Buffer.from(await out.arrayBuffer()));
  const readBack = async (blob, ordinal, len) => {
    const x = await unzipText(blob, 'word/document.xml');
    const ps = [...x.matchAll(/<w:p>(.*?)<\/w:p>/g)].map(p => p[1]).filter(p => /<w:t[ >]/.test(p));
    const res = [];
    for (const r of ps[ordinal].matchAll(/<w:r>(<w:rPr>(.*?)<\/w:rPr>)?(.*?)<\/w:r>/g)) {
      const pr = r[2] || '', on = k => new RegExp(`<w:${k}/>`).test(pr), t = [...r[3].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(y => xmlUnesc(y[1])).join('');
      const d = {bold: on('b'), italic: on('i'), underline: /<w:u w:val="(?!none)/.test(pr), strike: on('strike'), size: /<w:sz w:val="(\d+)"/.test(pr) ? +/<w:sz w:val="(\d+)"/.exec(pr)[1] / 2 : undefined, color: /<w:color w:val="(\w+)"/.test(pr) ? '#' + /<w:color w:val="(\w+)"/.exec(pr)[1] : 'auto', font: /w:ascii="([^"]*)"/.test(pr) ? /w:ascii="([^"]*)"/.exec(pr)[1] : undefined};
      for (let k = 0; k < t.length; k++) res.push(d);
    }
    return res;
  };
  const got = await readBack(out, 1, text.length);
  compare('docx p1', expected(base, s, e, DELTA), got, s, e);
  const g0 = await readBack(out, 0, 16);
  ok(g0[0].bold === false && g0[0].color.toLowerCase() === '#0000ff' && g0[5].bold === true, 'docx: heading bold switched off only on the range (explicit w:b w:val=0)');
  compare('docx p1 (no fmt) round trip', base, await readBack(plain, 1, text.length), 0, 0);
  outFiles.docx = ['doc-plain.docx', 'doc-fmt.docx'];
}

// ---- PPT -> PPTX ----
{
  const m = await ppt.load(blobOf('fixtures/t1.ppt'));
  const id = 's0.sh1.p1', text = ppt.paragraphs(m).find(p => p.id === id).text, s = 6, e = 11;
  const base = perChar(ppt.baseSpans(m, id), text.length);
  const plain = await ppt.save(m);
  ppt.applyEdits(m, [{id, fmt: fmtSpans(s, e)}]);
  const out = await ppt.save(m);
  fs.writeFileSync(path.join(OUT, 'ppt-plain.pptx'), Buffer.from(await plain.arrayBuffer()));
  fs.writeFileSync(path.join(OUT, 'ppt-fmt.pptx'), Buffer.from(await out.arrayBuffer()));
  const readBack = async (blob) => {
    const x = await unzipText(blob, 'ppt/slides/slide1.xml');
    for (const p of x.matchAll(/<a:p>(.*?)<\/a:p>/g)) {
      const res = [];
      for (const r of p[1].matchAll(/<a:r><a:rPr ([^>]*?)(\/>|>(.*?)<\/a:rPr>)<a:t>([^<]*)<\/a:t><\/a:r>/g)) {
        const at = r[1], inner = r[3] || '', t = xmlUnesc(r[4]);
        const d = {bold: /\bb="1"/.test(at), italic: /\bi="1"/.test(at), underline: /\bu="sng"/.test(at), strike: /strike="sngStrike"/.test(at), size: /\bsz="(\d+)"/.test(at) ? +/\bsz="(\d+)"/.exec(at)[1] / 100 : undefined, color: /srgbClr val="(\w+)"/.test(inner) ? '#' + /srgbClr val="(\w+)"/.exec(inner)[1] : 'auto', font: /<a:latin typeface="([^"]*)"/.test(inner) ? /<a:latin typeface="([^"]*)"/.exec(inner)[1] : undefined};
        for (let k = 0; k < t.length; k++) res.push(d);
      }
      if (res.length === text.length && res.map(() => 0).length && p[1].includes(text.slice(0, 5))) return res;
      if (res.length && xmlUnesc([...p[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(y => y[1]).join('')) === text) return res;
    }
    return null;
  };
  const got = await readBack(out);
  ok(got && got.length === text.length, 'pptx: paragraph found in the saved file');
  if (got) compare('pptx', expected(base, s, e, DELTA), got, s, e);
  const g2 = await readBack(plain); if (g2) compare('pptx (no fmt) round trip', base, g2, 0, 0);
  outFiles.pptx = ['ppt-plain.pptx', 'ppt-fmt.pptx'];
}

// ---- external validation: LibreOffice -> PDF -> poppler ----
const have = c => spawnSync('which', [c]).status === 0;
if (have('soffice') && have('pdftotext') && have('pdftoppm') && !process.env.NO_SOFFICE) {
  const profile = path.join(OUT, 'lo-profile');
  const pdf = f => {
    const r = spawnSync('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', OUT, path.join(OUT, f)], {timeout: 120000});
    const p = path.join(OUT, f.replace(/\.\w+$/, '.pdf')); return r.status === 0 && fs.existsSync(p) ? p : null;
  };
  const red = p => {
    const r = spawnSync('pdftoppm', ['-r', '80', '-png', p, p.replace(/\.pdf$/, '')]); if (r.status) return null;
    const png = p.replace(/\.pdf$/, '') + (fs.existsSync(p.replace(/\.pdf$/, '') + '-1.png') ? '-1.png' : '-01.png');
    const ppm = spawnSync('pdftoppm', ['-r', '80', '-f', '1', '-l', '1', p], {maxBuffer: 1 << 28}).stdout; // P6
    let i = 0, nl = 0; while (nl < 3) if (ppm[i++] === 10) nl++;
    let n = 0; for (let k = i; k + 2 < ppm.length; k += 3) if (ppm[k] > 200 && ppm[k + 1] < 60 && ppm[k + 2] < 60) n++;
    try { fs.unlinkSync(png); } catch {}
    return n;
  };
  const maxH = (p, word) => { const t = spawnSync('pdftotext', ['-bbox', '-f', '1', '-l', '1', p, '-']).stdout.toString(); let h = 0; for (const w of t.matchAll(/yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)</g)) if (w[3].replace(/\W/g, '') === word) h = Math.max(h, w[2] - w[1]); return h; };
  const chars = t => [...t.replace(/\s+/g, '')].sort().join('');
  const text = p => spawnSync('pdftotext', ['-f', '1', '-l', '1', p, '-']).stdout.toString();
  const WORD = {rtf: 'italic', docx: 'with', pptx: 'white'};
  for (const [kind, [a, b]] of Object.entries(outFiles)) {
    const pa = pdf(a), pb = pa && pdf(b);
    if (!pa || !pb) { console.log('skip', kind, '(LibreOffice cannot open this kind of file here)'); continue; }
    const ra = red(pa), rb = red(pb), ha = maxH(pa, WORD[kind]), hb = maxH(pb, WORD[kind]);
    console.log(kind, 'red px', ra, '->', rb, ' word height', ha.toFixed(1), '->', hb.toFixed(1));
    ok(rb > ra + 50, `${kind}: LibreOffice renders more red pixels (${ra} -> ${rb})`);
    ok(ha > 0 && hb > ha + 1, `${kind}: LibreOffice renders a taller formatted word (${ha.toFixed(1)} -> ${hb.toFixed(1)} pt)`);
    ok(chars(text(pa)) === chars(text(pb)), `${kind}: same characters in the PDF before and after formatting`);
  }
} else console.log('skip external checks (soffice / poppler missing)');
console.log(fail ? `${fail} FAILED` : 'all passed', '- files in', OUT);
process.exit(fail ? 1 : 0);
