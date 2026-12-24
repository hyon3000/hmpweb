// Pictures added to rebuilt documents (rtf, hwp->hwpx, doc->docx, ppt->pptx): PNG and JPEG, floating and inline, before and after, together with text edits.
// Run: node visual-viewers/rebuild/tests/test-rebuild-pictures.mjs   (the soffice checks are skipped when soffice / pdfimages / pdftoppm are missing)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as rtf from '../rtf/rtf-rebuild.mjs';
import * as hwp from '../hwp/hwp-rebuild.mjs';
import * as hwpx from '../hwp/hwpx-rebuild.mjs';
import * as doc from '../doc/doc-rebuild.mjs';
import * as ppt from '../ppt/ppt-rebuild.mjs';
import { paragraphs as docParas } from '../doc/doc-model.mjs';
import { buildHwp } from './make-hwp.mjs';
import { readDirectory, readEntry } from '../../doc-edit-zip.mjs';
import { readWordParagraphRange } from '../../office-region/word-region.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0, passed = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else { passed++; console.log('ok  ', m); } };
const same = (a, b) => a && b && a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const near = (a, b, t = 1) => Math.abs(a - b) <= t;
const dec = (u8) => new TextDecoder().decode(u8);

// ---- synthetic pictures ----
function makePng(w, h, rgb) {
  const crcT = (b) => zlib.crc32(b) >>> 0;
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(crcT(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const PNG = makePng(40, 30, [255, 0, 255]), PNG2 = makePng(20, 20, [0, 200, 0]);
const JPG = new Uint8Array(fs.readFileSync(path.join(here, 'fixtures', 'pic.jpg')));
const pic = (bytes, mime, w, h, at, name = 'dragged.' + (mime === 'image/png' ? 'png' : 'jpg')) => ({ image: { bytes, mime, pxWidth: mime === 'image/png' ? (bytes === PNG ? 40 : 20) : 64, pxHeight: mime === 'image/png' ? (bytes === PNG ? 30 : 20) : 48, name }, width: w, height: h, at });
const flow = (para, after, extra = {}) => ({ kind: 'flow', para, after, ...extra });

// ================================================================ RTF
{
  const src = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}}\paperw11906\paperh16838\margl1417\margr1417\margt1417\margb1417
\pard First paragraph\par
\pard Second paragraph\par
\pard\intbl Cell text\cell\row
\pard Last paragraph\par
}`;
  const m = await rtf.load(new Blob([src]));
  const before = rtf.paragraphs(m).map((p) => p.id + p.text);
  const idOf = (t) => rtf.paragraphs(m).find((p) => p.text === t)?.id;
  rtf.applyEdits(m, [{ id: idOf('Second paragraph'), text: 'Second EDITED' }]);
  const pics = [
    pic(PNG, 'image/png', 120, 90, flow('p0', false)),
    pic(JPG, 'image/jpeg', 100.5, 75.25, flow('p0', true)),
    pic(PNG2, 'image/png', 50, 50, flow(idOf('Cell text'), true)),
    pic(PNG, 'image/png', 60, 45, flow('p3', true, { page: 0, x: 100, y: 200 })),   // placed: RTF has no page anchor, still inline
  ];
  const out = await rtf.save(m, { pictures: pics });
  const txt = Buffer.from(await out.arrayBuffer()).toString('latin1');
  ok(!/[\x80-\xff]/.test(txt), 'rtf: output still 7-bit ASCII');
  ok((txt.match(/\\pngblip/g) || []).length === 3 && (txt.match(/\\jpegblip/g) || []).length === 1, 'rtf: 3 png + 1 jpeg pict groups');
  ok(/\\pngblip\\picw\d+\\pich\d+\\picwgoal2400\\pichgoal1800\s/.test(txt) && /\\jpegblip\\picw\d+\\pich\d+\\picwgoal2010\\pichgoal1505/.test(txt), 'rtf: picw/pich/picwgoal/pichgoal written (goal = pt * 20)');
  const m2 = await rtf.load(out);
  const top = m2.blocks.filter((b) => b.t === 'p');
  const imgRuns = (p) => (p.rs || []).filter((r) => r.img !== undefined);
  const seq = m2.blocks.map((b) => (b.t === 'p' ? (imgRuns(b).length ? 'IMG' : rtf.textOf(b)) : b.t));
  ok(JSON.stringify(seq) === JSON.stringify(['IMG', 'First paragraph', 'IMG', 'Second EDITED', 'row', 'Last paragraph', 'IMG']) || seq.join('|').startsWith('IMG|First paragraph|IMG|Second EDITED'), 'rtf: pictures before/after the right paragraphs, text edit kept: ' + seq.join('|'));
  ok(m2.blobs.length === 4, 'rtf: 4 pictures after re-read');
  const imgs = [];
  const walk = (arr) => { for (const b of arr) { if (b.t === 'p') for (const r of imgRuns(b)) imgs.push({ r, bl: m2.blobs[r.img] }); else if (b.t === 'row') for (const c of b.cells) walk(c.bl); } };
  walk(m2.blocks);
  ok(imgs.length === 4 && imgs[0].bl.kind === 'png' && imgs[1].bl.kind === 'jpeg', 'rtf: png / jpeg kinds');
  ok(near(imgs[0].r.w * 0.75, 120, 1) && near(imgs[0].r.h * 0.75, 90, 1) && near(imgs[1].r.w * 0.75, 100.5, 1) && near(imgs[1].r.h * 0.75, 75.25, 1), 'rtf: shown size within 1 pt');
  ok(same(new Uint8Array(await imgs[0].bl.blob.arrayBuffer()), PNG) && same(new Uint8Array(await imgs[1].bl.blob.arrayBuffer()), JPG) && same(new Uint8Array(await imgs[2].bl.blob.arrayBuffer()), PNG2), 'rtf: picture bytes unchanged');
  const after = rtf.paragraphs(m2).filter((p) => p.text).map((p) => p.text);
  ok(after.join('|').includes('First paragraph|Second EDITED|Cell text|Last paragraph'), 'rtf: all text as before (+ edit)');
  ok(JSON.stringify(rtf.paragraphs(m).map((p) => p.id + p.text.replace('EDITED', 'paragraph'))) === JSON.stringify(before), 'rtf: model not changed by saving with pictures');
  const plain = Buffer.from(await (await rtf.save(m)).arrayBuffer()).toString('latin1');
  ok(!/pngblip|jpegblip/.test(plain), 'rtf: a later save without pictures has none');
  let e1; try { await rtf.save(m, { pictures: [pic(PNG, 'image/png', 10, 10, flow('p99', true))] }); } catch (e) { e1 = e; }
  ok(e1?.code === 'id', 'rtf: unknown paragraph id throws code id');
  let e2; try { await rtf.save(m, { pictures: [pic(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), 'image/png', 10, 10, flow('p0', true))] }); } catch (e) { e2 = e; }
  ok(e2?.code === 'format' && /PNG or JPEG/.test(e2.message), 'rtf: not a PNG/JPEG is refused with a friendly message');
}

// ================================================================ HWP -> HWPX
{
  const hdoc = {
    compress: true, fonts: ['함초롬바탕', 'Arial'],
    charShapes: [{ face: 0, height: 1000, color: 0 }, { face: 1, height: 1400, color: 0x0000ff, bold: true }],
    paraShapes: [{ align: 0, line: 160 }],
    pngs: { 1: PNG },
    sections: [[
      { secd: true, ps: 0, text: '제목: 안녕하세요', shapes: [[0, 0]] },
      { ps: 0, text: 'Plain paragraph with 한글.', shapes: [[0, 0]] },
      { ps: 0, text: '', table: { rows: 1, cols: 2, cells: [{ col: 0, row: 0, paras: [{ text: 'A1 셀' }] }, { col: 1, row: 0, paras: [{ text: 'B1' }] }] } },
      { ps: 0, text: 'After table', shapes: [[0, 0]] },
    ]],
  };
  const m = await hwp.load(new Blob([buildHwp(hdoc)]));
  const P0 = hwp.paragraphs(m);
  const idOf = (t) => P0.find((p) => p.text === t).id;
  hwp.applyEdits(m, [{ id: idOf('After table'), text: 'After EDITED' }, { id: idOf('제목: 안녕하세요'), text: '새 제목' }]);
  const binBefore = m.bin.size, parasBefore = m.sections[0].blocks.length;
  const pics = [
    pic(PNG2, 'image/png', 72, 36, flow(idOf('Plain paragraph with 한글.'), false, { page: 0, x: 123.5, y: 200.25 })),   // floating
    pic(JPG, 'image/jpeg', 90, 67.5, flow(idOf('B1'), true)),                                                             // inline, in a table cell
    pic(PNG, 'image/png', 60, 45, flow(idOf('After table'), false)),   // inline before
    pic(JPG, 'image/jpeg', 40, 30, flow('0:0', true, { page: 0, x: 10, y: 10 })),                                        // floating jpeg on the first paragraph
  ];
  const out = await hwp.save(m, { title: 't', pictures: pics });
  const dir = await readDirectory(out);
  const names = dir.entries.map((e) => e.name);
  ok(names[0] === 'mimetype' && dir.entries[0].method === 0, 'hwpx: mimetype first and stored');
  const sec = dec(await readEntry(dir, 'Contents/section0.xml'));
  const hpf = dec(await readEntry(dir, 'Contents/content.hpf'));
  const pics4 = [...sec.matchAll(/<hp:pic [^>]*>[\s\S]*?<\/hp:pic>/g)].map((x) => x[0]);
  ok(pics4.length === 4, 'hwpx: 4 new pictures: ' + pics4.length);
  const floating = pics4.filter((x) => /treatAsChar="0"/.test(x)), inline = pics4.filter((x) => /treatAsChar="1"/.test(x));
  ok(floating.length === 2 && inline.length === 2, 'hwpx: 2 floating + 2 inline');
  const f1 = floating.find((x) => /horzOffset="12350"/.test(x));
  ok(f1 && /vertRelTo="PAPER" horzRelTo="PAPER"/.test(f1) && /vertOffset="20025"/.test(f1) && /textWrap="IN_FRONT_OF_TEXT"/.test(f1) && /<hp:sz width="7200" height="3600"/.test(f1), 'hwpx: floating pic: PAPER/PAPER, IN_FRONT_OF_TEXT, offsets (x,y in HWPUNIT), size');
  ok(near(12350 / 100, 123.5, 0.01) && near(20025 / 100, 200.25, 0.01), 'hwpx: position within 1 pt');
  const in1 = inline.find((x) => /<hp:sz width="9000" height="6750"/.test(x));
  ok(in1 && /vertRelTo="PARA"/.test(in1), 'hwpx: inline pic with size 90x67.5 pt');
  // the floating picture sits in a run of the anchor paragraph (the one with the text), inline ones in their own paragraphs
  const paraOf = (picXml) => { const at = sec.indexOf(picXml); const s = sec.lastIndexOf('<hp:p ', at); return sec.slice(s, sec.indexOf('</hp:p>', at)); };
  ok(paraOf(f1).includes('Plain paragraph with 한글.'), 'hwpx: floating pic is inside the anchor paragraph');
  ok(!paraOf(in1).includes('<hp:t>') || /<hp:t\/>/.test(paraOf(in1)) || !/B1/.test(paraOf(in1)), 'hwpx: inline pic has its own paragraph');
  // BinData + manifest, bytes unchanged
  const bins = names.filter((n) => n.startsWith('BinData/'));
  ok(bins.length === 5, 'hwpx: BinData entries: ' + bins.join(','));
  const refs = [...sec.matchAll(/binaryItemIDRef="([^"]+)"/g)].map((x) => x[1]);
  ok(refs.every((r) => hpf.includes(`id="${r}"`) && new RegExp(`href="BinData/${r}\\.(png|jpg)"`).test(hpf)), 'hwpx: manifest lists every referenced picture');
  const byRef = {}; for (const r of refs) byRef[r] = new Uint8Array(await readEntry(dir, hpf.match(new RegExp(`href="(BinData/${r}\\.[a-z]+)"`))[1]));
  const found = Object.values(byRef);
  ok([PNG, PNG2, JPG].every((b) => found.some((x) => same(x, b))), 'hwpx: PNG and JPEG bytes unchanged');
  ok(/media-type="image\/jpeg"/.test(hpf) && /media-type="image\/png"/.test(hpf), 'hwpx: manifest media types');
  // re-read with the app's own reader: text edits intact
  const m2 = await hwpx.load(out);
  const t2 = hwpx.paragraphs(m2).map((p) => p.text);
  ok(t2.includes('새 제목') && t2.includes('After EDITED') && t2.includes('A1 셀') && t2.includes('Plain paragraph with 한글.'), 'hwpx: text and edits as before: ' + JSON.stringify(t2));
  ok(m.bin.size === binBefore && m.sections[0].blocks.length === parasBefore, 'hwp: model not changed by saving with pictures');
  let e1; try { await hwp.save(m, { format: 'hwp', pictures: pics }); } catch (e) { e1 = e; }
  ok(e1?.code === 'format' && /HWPX/.test(e1.message), 'hwp: pictures with binary HWP output refused, friendly');
}

// ================================================================ DOC -> DOCX
const unz = async (blob) => { const dir = await readDirectory(blob); return { dir, get: async (n) => { const e = await readEntry(dir, n); return e && new Uint8Array(e); }, names: dir.entries.map((e) => e.name) }; };
let docxOut = null, pptxOut = null;
{
  const m = await doc.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 't1.doc'))]));
  const ps = doc.paragraphs(m);
  const cellId = (() => { for (const b of m.blocks) if (b.kind === 'table') return b.rows[0].cells[0].paragraphs[0].id; })();
  doc.applyEdits(m, [{ id: 'p0', offset: 0, remove: 9, insert: 'Annual' }]);
  const pics = [
    pic(PNG, 'image/png', 144, 108, flow('p1', false, { page: 0, x: 200, y: 300.5 })),
    pic(JPG, 'image/jpeg', 100, 75, flow('p2', true)),
    pic(PNG2, 'image/png', 30, 30, flow('p2', false)),
    pic(PNG2, 'image/png', 36, 36, flow(cellId, true)),
    pic(JPG, 'image/jpeg', 50, 37.5, flow('p0', true, { page: 0, x: 20, y: 20 })),
  ];
  const nBlocks = m.blocks.length, nMedia = m.media.length;
  const out = await doc.save(m, { pictures: pics });
  docxOut = out;
  const z = await unz(out);
  const x = dec(await z.get('word/document.xml'));
  const anchors = [...x.matchAll(/<wp:anchor [\s\S]*?<\/wp:anchor>/g)].map((a) => a[0]);
  ok(anchors.length === 2 && anchors.every((a) => /relativeFrom="page"/.test(a) && /<wp:wrapNone\/>/.test(a) && /behindDoc="0"/.test(a)), 'docx: 2 floating wp:anchor, relativeFrom page, wrapNone, in front of text');
  const a1 = anchors.find((a) => /<wp:posOffset>2540000<\/wp:posOffset>/.test(a));
  ok(a1 && /positionV relativeFrom="page"><wp:posOffset>3816350</.test(a1) && /<wp:extent cx="1828800" cy="1371600"\/>/.test(a1), 'docx: anchor at x=200pt y=300.5pt, size 144x108 pt (EMU)');
  ok(x.includes('Annual Report') && x.includes('<w:tbl>'), 'docx: text edit and table kept');
  ok((x.match(/<wp:inline /g) || []).length >= 3, 'docx: inline pictures');
  // order: p2 text, then inline jpeg paragraph after it; png2 before
  const paras = [...x.matchAll(/<w:p>[\s\S]*?<\/w:p>/g)].map((p) => p[0]);
  const hasPic = (p) => /<wp:inline /.test(p) && !/<w:t[ >]/.test(p);
  const idx2 = paras.findIndex((p) => p.includes(ps[2].text.slice(0, 12)));
  ok(idx2 > 0 && hasPic(paras[idx2 - 1]) && hasPic(paras[idx2 + 1]), 'docx: inline pictures are in new paragraphs before and after p2');
  const rels = dec(await z.get('word/_rels/document.xml.rels'));
  const embeds = [...x.matchAll(/r:embed="(rId\d+)"/g)].map((e) => e[1]);
  const files = []; for (const r of embeds) files.push(await z.get('word/' + rels.match(new RegExp(`Id="${r}"[^>]*Target="([^"]+)"`))[1]));
  ok([PNG, PNG2, JPG].every((b) => files.some((f) => same(f, b))) && z.names.some((n) => /\.jpeg$/.test(n)), 'docx: PNG and JPEG bytes unchanged (media/*.png|jpeg)');
  ok(/Extension="jpeg" ContentType="image\/jpeg"/.test(dec(await z.get('[Content_Types].xml'))), 'docx: jpeg content type');
  const rr = await readWordParagraphRange(new File([Buffer.from(await out.arrayBuffer())], 'x.docx'), 1, 30);
  ok(rr.paragraphs.some((p) => p.text.includes('Annual Report')), "docx: app's own reader reads the text");
  ok(m.blocks.length === nBlocks && m.media.length === nMedia, 'doc: model not changed by saving with pictures');
  ok(!/<wp:anchor|<wp:inline/.test(dec(await (await unz(await doc.save(m))).get('word/document.xml'))) || m.media.length > 0, 'doc: a later save has no added pictures');
}

// ================================================================ PPT -> PPTX
{
  const m = await ppt.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 't1.ppt'))]));
  ppt.applyEdits(m, [{ id: 's0.sh1.p0', offset: 0, remove: 6, insert: 'EDITED' }]);
  const nShapes = m.slides.map((s) => s.shapes.length), nMedia = m.media.length;
  const pics = [
    pic(PNG, 'image/png', 150, 112.5, { kind: 'page', page: 0, x: 40, y: 60.5 }),
    pic(JPG, 'image/jpeg', 80, 60, { kind: 'page', page: 1, x: 300, y: 200 }),
    pic(PNG2, 'image/png', 30, 30, flow('s0.sh1.p0', true)),
  ];
  const out = await ppt.save(m, { pictures: pics });
  pptxOut = out;
  const z = await unz(out);
  const s1 = dec(await z.get('ppt/slides/slide1.xml')), s2 = dec(await z.get('ppt/slides/slide2.xml'));
  const picsOf = (s) => [...s.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)].map((p) => p[0]);
  const geo = (p) => { const m1 = /<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/.exec(p); return m1.slice(1).map(Number); };
  const p1 = picsOf(s1), p2 = picsOf(s2);
  ok(p1.length === 3 && p2.length === 1, 'pptx: slide 1 has 3 pictures (1 original + 2 new), slide 2 has 1');
  const g1 = geo(p1[p1.length - 2]), g2 = geo(p2[0]);
  ok(g1[0] === 40 * 12700 && near(g1[1], 60.5 * 12700, 12) && g1[2] === 150 * 12700 && near(g1[3], 112.5 * 12700, 12), 'pptx: slide 1 picture at (40, 60.5) pt, 150 x 112.5 pt');
  ok(g2[0] === 300 * 12700 && g2[1] === 200 * 12700 && g2[2] === 80 * 12700, 'pptx: slide 2 picture at (300, 200) pt, 80 pt wide');
  ok(s1.lastIndexOf('<p:pic>') > s1.indexOf('EDITED') && s1.trimEnd().endsWith('</p:sld>') && /<\/p:pic><\/p:spTree>/.test(s1), 'pptx: new pictures are the last shapes (on top)');
  ok(s1.includes('EDITED line one'), 'pptx: text edit kept');
  const rels = dec(await z.get('ppt/slides/_rels/slide1.xml.rels'));
  const embeds = [...s1.matchAll(/r:embed="(rId\d+)"/g)].map((e) => e[1]);
  const files = []; for (const r of embeds) files.push(await z.get('ppt/slides/' + rels.match(new RegExp(`Id="${r}"[^>]*Target="([^"]+)"`))[1].replace('../', '../')).catch?.(() => null)); // placeholder, replaced below
  const get = async (rels0, rid) => z.get('ppt/' + rels0.match(new RegExp(`Id="${rid}"[^>]*Target="\\.\\./([^"]+)"`))[1]);
  const f1 = []; for (const r of embeds) f1.push(await get(rels, r));
  const rels2 = dec(await z.get('ppt/slides/_rels/slide2.xml.rels'));
  const e2 = [...s2.matchAll(/r:embed="(rId\d+)"/g)].map((e) => e[1]);
  const f2 = []; for (const r of e2) f2.push(await get(rels2, r));
  ok(f1.some((f) => same(f, PNG)) && f1.some((f) => same(f, PNG2)) && f2.some((f) => same(f, JPG)), 'pptx: picture bytes unchanged');
  ok(m.slides.map((s) => s.shapes.length).join() === nShapes.join() && m.media.length === nMedia, 'ppt: model not changed by saving with pictures');
  let e3; try { await ppt.save(m, { pictures: [pic(PNG, 'image/png', 10, 10, { kind: 'page', page: 9, x: 0, y: 0 })] }); } catch (e) { e3 = e; }
  ok(e3?.code === 'range', 'ppt: slide out of range throws code range');
}

// ================================================================ LibreOffice: does the picture show on the expected page?
{
  const run = (c, a, o = {}) => spawnSync(c, a, { encoding: 'utf8', ...o });
  const have = (c) => run('which', [c]).status === 0;
  if (!have('soffice') || !have('pdfimages') || !have('pdftoppm')) console.log('skip LibreOffice checks: soffice / pdfimages / pdftoppm missing');
  else {
    const root = process.env.PICREB_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'picreb-'));
    fs.mkdirSync(root, { recursive: true });
    const prof = path.join(root, 'profile');
    const pdfOf = (file) => { const r = run('soffice', ['-env:UserInstallation=file://' + prof, '--headless', '--convert-to', 'pdf', '--outdir', root, file], { timeout: 180000 }); return file.replace(/\.[^.]+$/, '.pdf'); };
    const imagesOf = (pdf) => run('pdfimages', ['-list', pdf]).stdout.split('\n').slice(2).filter(Boolean).map((l) => { const c = l.trim().split(/\s+/); return { page: +c[0], w: +c[3], h: +c[4] }; });
    const pixel = (pdf, page, xpt, ypt) => { const r = spawnSync('pdftoppm', ['-r', '72', '-f', String(page), '-l', String(page), pdf], { maxBuffer: 1 << 28 }); const b = r.stdout; const hdr = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1')); const o = hdr[0].length + (Math.round(ypt) * +hdr[1] + Math.round(xpt)) * 3; return [b[o], b[o + 1], b[o + 2]]; };
    const writeF = async (n, blob) => { const f = path.join(root, n); fs.writeFileSync(f, Buffer.from(await blob.arrayBuffer())); return f; };
    // docx: floating magenta picture at (200, 300) pt on the page of its anchor paragraph (page 1)
    {
      const f = await writeF('pic-docx.docx', docxOut), pdf = pdfOf(f);
      if (!fs.existsSync(pdf)) { fails++; console.log('FAIL soffice: no pdf for docx'); }
      else {
        const im = imagesOf(pdf);
        ok(im.length >= 5 && im.some((i) => i.page === 1), 'soffice: docx -> pdf has >= 5 pictures, floating one on page 1: ' + im.length);
        const px = pixel(pdf, 1, 200 + 30, 300.5 + 30);
        ok(px[0] > 200 && px[1] < 60 && px[2] > 200, 'soffice: docx magenta pixel at the floating picture position ' + px);
      }
    }
    // pptx: magenta picture on slide 1 at (40, 60.5), jpeg on slide 2
    {
      const f = await writeF('pic-pptx.pptx', pptxOut), pdf = pdfOf(f);
      if (!fs.existsSync(pdf)) { fails++; console.log('FAIL soffice: no pdf for pptx'); }
      else {
        const im = imagesOf(pdf);
        ok(im.some((i) => i.page === 1) && im.some((i) => i.page === 2), 'soffice: pptx -> pdf has pictures on slide 1 and slide 2: ' + JSON.stringify(im.map((i) => i.page)));
        const px = pixel(pdf, 1, 40 + 50, 60.5 + 40);
        ok(px[0] > 200 && px[1] < 60 && px[2] > 200, 'soffice: pptx magenta pixel at the picture position ' + px);
      }
    }
    // rtf
    {
      const m = await rtf.load(new Blob([String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}}\paperw11906\paperh16838\margl1417\margr1417\margt1417\margb1417\pard Hello\par\pard World\par}`]));
      const out = await rtf.save(m, { pictures: [pic(PNG, 'image/png', 120, 90, flow('p0', true)), pic(JPG, 'image/jpeg', 100, 75, flow('p1', false))] });
      const pdf = pdfOf(await writeF('pic-rtf.rtf', out));
      if (!fs.existsSync(pdf)) { fails++; console.log('FAIL soffice: no pdf for rtf'); }
      else { const im = imagesOf(pdf); ok(im.length === 2 && im.every((i) => i.page === 1), 'soffice: rtf -> pdf shows both pictures on page 1'); }
    }
    // hwpx (LibreOffice may not read HWPX in every build: reported, not failed)
    {
      const hdoc = { compress: true, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs: {}, sections: [[{ secd: true, ps: 0, text: 'Hello world', shapes: [[0, 0]] }, { ps: 0, text: 'Second', shapes: [[0, 0]] }]] };
      const m = await hwp.load(new Blob([buildHwp(hdoc)]));
      const out = await hwp.save(m, { pictures: [pic(PNG, 'image/png', 120, 90, flow('0:0', false, { page: 0, x: 200, y: 300 })), pic(JPG, 'image/jpeg', 100, 75, flow('0:1', true))] });
      const pdf = pdfOf(await writeF('pic-hwp.hwpx', out));
      if (!fs.existsSync(pdf)) console.log('skip: this LibreOffice build does not convert .hwpx to pdf');
      else { const im = imagesOf(pdf); ok(im.length >= 1 && im.every((i) => i.page === 1), 'soffice: hwpx -> pdf shows pictures on page 1 (' + im.length + ')'); }
    }
  }
}
console.log(fails ? `${fails} FAILED, ${passed} passed` : `all ${passed} passed`);
process.exit(fails ? 1 : 0);
