// Picture editing, writers of the flow family (docs/picture-editing.md): doc -> docx, rtf, html, md, txt, tex.
// Run: node visual-viewers/rebuild/tests/test-pic-edit-flow.mjs   (LibreOffice / poppler checks are skipped when soffice or pdftoppm are missing)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as doc from '../doc/doc-rebuild.mjs';
import * as rtf from '../rtf/rtf-rebuild.mjs';
import { saveTextWithPictures } from '../text/text-pictures.mjs';
import { htmlImages, mdImages } from '../text/text-picture-edits.mjs';
import { readDirectory, readEntry } from '../../doc-edit-zip.mjs';
import { makePng, newPic, soffice, render, have, SCRATCH, RED, GREEN, BLUE, YELLOW } from './pic-flow-fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0, passed = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else { passed++; console.log('ok  ', m); } };
const near = (a, b, t = 2) => a != null && Math.abs(a - b) <= t;
const dec = (u8) => new TextDecoder().decode(u8);
const buf = async (b) => Buffer.from(await b.arrayBuffer());
const lo = have('soffice') && have('pdftoppm');
if (!lo) console.log('skip LibreOffice checks: soffice / pdftoppm missing');
const PNG = makePng(100, 60), PNG2 = makePng(60, 60);
const unzip = async (blob) => { const dir = await readDirectory(blob); return async (n) => { const e = await readEntry(dir, n); return e && new Uint8Array(e); }; };

// ================================================================ DOC -> DOCX
{
  const f = path.join(SCRATCH, 'seed.docx');
  const m0 = await doc.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 't1.doc'))]));
  const seed = await doc.save(m0, { pictures: [newPic(PNG, 200, 120, { kind: 'flow', para: 'p0', after: true }), newPic(PNG2, 90, 90, { kind: 'flow', para: 'p1', after: true })] });
  fs.writeFileSync(f, await buf(seed));
  const docPath = lo ? soffice(f, 'doc') : null;
  if (!docPath) console.log('skip: no .doc fixture (soffice missing)');
  else {
    const m = await doc.load(new Blob([fs.readFileSync(docPath)]));
    const { pictureRuns } = await import('../doc/doc-picture-edits.mjs');
    const pics = pictureRuns(m);
    ok(pics.length === 2 && pics.every((p) => p.id && p.picture.width > 0), 'doc: the .doc holds two inline pictures with run ids ' + pics.map((p) => p.id));
    const [a, b] = pics;
    const before = JSON.stringify(m.blocks);
    // resize + crop + move (a page move makes it float at the page place), delete the other
    const out = await doc.save(m, { edits: { pictures: [{ id: a.id, width: 100, height: 60, crop: { l: 0.5, t: 0, r: 0, b: 0 }, at: { kind: 'page', para: 'p3', after: true, page: 0, x: 300, y: 400 } }, { id: b.id, deleted: true }], zorder: [] } });
    ok(JSON.stringify(m.blocks) === before, 'doc: the model is unchanged after saving with edits');
    { // the scanner marks a floating picture drawn in front of the text (wrap none, not behind) as overText; nothing else
      const fm = await doc.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 'pic-flow-float.doc'))])), fr = pictureRuns(fm).filter((p) => p.picture.float);
      ok(fr.length === 2 && fr.every((p) => p.picture.wrap === 'none' && !p.picture.behind), 'doc: both floating pictures of the fixture sit in front of the text (wrap none, not behind)');
      ok(pics.every((p) => !p.picture.float), 'doc: inline pictures are never in front of the text');
    }
    { // paste keeps the kind: a copied inline picture goes into the paragraph, a copied floating one floats, an outside one floats (v245 rule)
      const where = { kind: 'flow', para: 'p0', after: true, page: 0, x: 120, y: 140 };
      const sv = async (at) => dec(await (await unzip(await doc.save(await doc.load(new Blob([fs.readFileSync(docPath)])), { pictures: [newPic(PNG, 80, 60, at)] })))('word/document.xml'));
      const xi = await sv({ ...where, inline: true }), xf = await sv(where);
      const cnt = (x, t) => (x.match(new RegExp('<wp:' + t, 'g')) || []).length;
      ok(cnt(xi, 'anchor') === 0 && cnt(xi, 'inline') === 3, 'doc: a pasted copy of an inline picture is inline, in the paragraph (' + cnt(xi, 'inline') + ' inline, ' + cnt(xi, 'anchor') + ' anchors)');
      ok(cnt(xf, 'anchor') === 1 && cnt(xf, 'inline') === 2, 'doc: a pasted copy of a floating picture, or a dropped one, floats');
      const pc = (x) => (x.match(/<w:p[ >]/g) || []).length, xi0 = await sv({ kind: 'flow', para: 'p0', after: true });
      ok(pc(xi) === pc(xf) && pc(xi0) === pc(xf) + 1, 'doc: the inline paste adds no new paragraph (a plain flow add still does)');
    }
    { // an inline picture moved by the flow kind stays inline (in the paragraph at the drop point)
      const o2 = await doc.save(m, { edits: { pictures: [{ id: a.id, at: { kind: 'flow', para: 'p3', after: true, page: 0, x: 300, y: 400 } }] } });
      const x2 = dec(await (await unzip(o2))('word/document.xml'));
      ok(!/<wp:anchor/.test(x2) && (x2.match(/<wp:inline/g) || []).length === 2, 'doc: a picture moved in the flow stays in a line of text, no floating anchor');
    }
    const z = await unzip(out), xml = dec(await z('word/document.xml'));
    ok((xml.match(/<wp:anchor/g) || []).length === 1 && !/<wp:inline/.test(xml), 'doc: moved picture floats, deleted one is gone');
    ok(/<a:srcRect l="50000" t="0" r="0" b="0"\/>/.test(xml) && /<wp:extent cx="1270000" cy="762000"\/>/.test(xml), 'doc: crop written as a:srcRect, size 100 x 60 pt');
    ok(!(await z('word/media/image2.png')), 'doc: the deleted picture is not in the file any more');
    if (lo) {
      const f2 = path.join(SCRATCH, 'edited.docx'); fs.writeFileSync(f2, await buf(out));
      const r = render(soffice(f2, 'pdf'), 1);
      const gr = r.box(GREEN, 40), bl = r.box(BLUE, 40);
      ok(gr && near(gr.x0, 300, 2) && near(gr.x1, 400, 2) && near(gr.y0, 400, 2) && !bl, 'doc: LibreOffice shows the right half only (green at x 300..400, y 400.., no blue) ' + JSON.stringify(gr));
    }
    // z: two floating new pictures, then the first one to the front
    const k = (key, x, y, rgb) => newPic(makePng(40, 40, [rgb, rgb, rgb, rgb]), 100, 100, { kind: 'flow', para: 'p0', after: true, page: 0, x, y }, { key });
    const redP = k('pic:1', 100, 500, RED), grP = k('pic:2', 130, 520, GREEN);
    const render2 = async (zorder) => { const o = await doc.save(await doc.load(new Blob([fs.readFileSync(docPath)])), { pictures: [redP, grP], edits: { pictures: [], zorder } }); const ff = path.join(SCRATCH, 'z.docx'); fs.writeFileSync(ff, await buf(o)); return render(soffice(ff, 'pdf'), 1); };
    if (lo) {
      let r2 = await render2([]); ok(r2.px(150, 550).join() === GREEN.join(), 'doc: z default, the later picture is on top ' + r2.px(150, 550));
      r2 = await render2([{ page: 0, id: 'pic:2', to: 'back' }]); ok(r2.px(150, 550).join() === RED.join(), 'doc: z back puts the green one behind ' + r2.px(150, 550));
      r2 = await render2([{ page: 0, id: 'pic:1', to: 'front' }]); ok(r2.px(150, 550).join() === RED.join(), 'doc: z front puts the red one on top');
      r2 = await render2([{ page: 0, id: 'pic:2', to: 'back' }, { page: 0, id: 'pic:2', to: { above: 'pic:1' } }]); ok(r2.px(150, 550).join() === GREEN.join(), 'doc: z above ' + r2.px(150, 550));
    }
    // new picture with crop
    const o3 = await doc.save(await doc.load(new Blob([fs.readFileSync(docPath)])), { pictures: [newPic(PNG, 100, 60, { kind: 'flow', para: 'p0', after: true }, { crop: { l: 0.25, t: 0, r: 0.25, b: 0.5 } })] });
    ok(/<a:srcRect l="25000" t="0" r="25000" b="50000"\/>/.test(dec(await (await unzip(o3))('word/document.xml'))), 'doc: new picture crop becomes a:srcRect');
  }
  let e1; try { await doc.save(await doc.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 't1.doc'))])), { edits: { pictures: [{ id: 'p9.r9', deleted: true }] } }); } catch (e) { e1 = e; }
  ok(e1 && e1.code === 'id' && /could not be found/.test(e1.message), 'doc: an unknown picture id gives a friendly error');
}

// ================================================================ RTF
{
  const src = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}}\paperw11906\paperh16838\margl1417\margr1417\margt1417\margb1417
\pard First paragraph\par
\pard Second paragraph\par
\pard Last paragraph\par}`;
  let m = await rtf.load(new Blob([src]));
  const seed = await rtf.save(m, { pictures: [newPic(PNG, 200, 120, { kind: 'flow', para: 'p0', after: true }, { crop: { l: 0.25, t: 0, r: 0, b: 0.5 } }), newPic(PNG2, 90, 90, { kind: 'flow', para: 'p2', after: true })] });
  const seedTxt = (await buf(seed)).toString('latin1');
  ok(/\\piccropl\d+\\piccropt0\\piccropr0\\piccropb\d+/.test(seedTxt), 'rtf: new picture crop written as \\piccrop*');
  m = await rtf.load(seed);
  const { pictureRuns } = await import('../rtf/rtf-picture-edits.mjs');
  let runs = pictureRuns(m);
  ok(runs.length === 2 && runs[0].n === 0 && runs[1].n === 1, 'rtf: pictures numbered 0, 1 (k0, k1)');
  ok(runs[0].run.cr && near(runs[0].run.cr.l, 0.25, 0.01) && near(runs[0].run.cr.b, 0.5, 0.01), 'rtf: the file\'s own crop is read back');
  ok(near(runs[0].run.w * 0.75, 200, 1) && near(runs[0].run.h * 0.75, 120, 1), 'rtf: seen size 200 x 120 pt after reading the crop');
  const before = JSON.stringify(m.paras.map((p) => p.id));
  const out = await rtf.save(m, { edits: { pictures: [{ id: 'k0', width: 50, height: 50, crop: { l: 0, t: 0.5, r: 0.5, b: 0 }, at: { kind: 'flow', para: m.paras.find((p) => rtf.textOf(p) === 'Last paragraph').id, after: true } }, { id: 'k1', deleted: true }], zorder: [] } });
  ok(JSON.stringify(m.paras.map((p) => p.id)) === before, 'rtf: the model is unchanged after saving with edits');
  const m2 = await rtf.load(out);
  runs = pictureRuns(m2);
  ok(runs.length === 1 && runs[0].run.cr && near(runs[0].run.cr.t, 0.5, 0.01) && near(runs[0].run.cr.r, 0.5, 0.01) && near(runs[0].run.w * 0.75, 50, 1), 'rtf: resized to 50 pt, crop top/right 50%, one picture left');
  const seq = m2.blocks.filter((b) => b.t === 'p').map((b) => (b.rs.some((r) => r.img !== undefined) ? 'IMG' : rtf.textOf(b)));
  ok(seq.join('|') === 'First paragraph|Second paragraph|Last paragraph|IMG', 'rtf: moved to its own line after the last paragraph, deleted one gone (' + seq.join('|') + ')');
  const t = (await buf(out)).toString('latin1');
  ok(/\\picscalex101\\picscaley101\\piccropl0\\piccropt\d+\\piccropr\d+\\piccropb0\\picwgoal\d+\\pichgoal\d+/.test(t), 'rtf: goal is the whole picture, crop in twips of the goal (Word rule)');
  const g = /\\piccropt(\d+)\\piccropr(\d+)\\piccropb0\\picwgoal(\d+)\\pichgoal(\d+)/.exec(t);
  ok(g && near((+g[3] - +g[2]) * 1.01 / 20, 50, 1) && near((+g[4] - +g[1]) * 1.01 / 20, 50, 1), 'rtf: (goal - crop) x scale = 50 pt');
  let e1; try { await rtf.save(m, { edits: { pictures: [{ id: 'k9', deleted: true }] } }); } catch (e) { e1 = e; }
  ok(e1 && e1.code === 'id', 'rtf: unknown picture id -> friendly error');
  if (lo) {
    const f = path.join(SCRATCH, 'e.rtf'); fs.writeFileSync(f, await buf(out));
    const pdf = soffice(f, 'pdf'); ok(!!pdf && render(pdf, 1) != null, 'rtf: LibreOffice opens the edited file');
  }
}

// ================================================================ HTML
{
  const uri = (b) => 'data:image/png;base64,' + Buffer.from(b).toString('base64');
  const html = `<!DOCTYPE html>\n<html><body>\n<p>One</p>\n<p><img src="${uri(PNG)}" width="200" height="120" alt="a"></p>\n<p>Two</p>\n<div><img src="${uri(PNG2)}" style="width:90px;border:1px solid red" alt="b"> text</div>\n<p>Three <img src="https://example.invalid/x.png" alt="web"></p>\n<script>var s='<img src=no>';</script>\n<!-- <img src="c"> -->\n</body></html>`;
  const imgs = htmlImages(html);
  ok(imgs.length === 3 && imgs.map((i) => i.id).join() === 'h0,h1,h2', 'html: three pictures found (script and comment skipped)');
  const run = async (list, pics = []) => { const r = await saveTextWithPictures('html', html, pics, { name: 'a.html', edits: { pictures: list, zorder: [] } }); return Buffer.from(await r.blob.arrayBuffer()).toString('utf8'); };
  let o = await run([{ id: 'h0', width: 75, height: 45, crop: { l: 0, t: 0, r: 0, b: 0 } }]);
  ok(o.includes('width="100" height="60"') && !o.includes('width="200"'), 'html: resized to 100 x 60 px');
  ok(o.replace(/<img src="[^"]*PNG1"/, '') && o.includes('<p>Two</p>') && o.includes('https://example.invalid/x.png'), 'html: the rest of the file stays');
  o = await run([{ id: 'h0', width: 75, height: 45, crop: { l: 0.25, t: 0, r: 0.25, b: 0.5 } }]);
  ok(/<span data-hmp-crop="0\.25,0,0\.25,0\.5" data-hmp-size="100,60" style="display:inline-block;overflow:hidden;vertical-align:bottom;width:100px;height:60px"><img [^>]*style="[^"]*width:200px;height:120px[^"]*"/.test(o), 'html: crop = overflow-hidden wrapper around the whole picture');
  const re = htmlImages(o); ok(re[0].wrap && near(re[0].wrap.crop.l, 0.25, 0.001), 'html: the wrapper is recognised again (crop read back)');
  o = await run([{ id: 'h0', width: 75, height: 45, crop: { l: 0, t: 0, r: 0, b: 0 } }].map((e) => ({ ...e })), []);
  const o2 = await (async () => { const r = await saveTextWithPictures('html', o, [], { name: 'a.html', edits: { pictures: [{ id: 'h0', width: 120, height: 72, crop: null }] } }); return Buffer.from(await r.blob.arrayBuffer()).toString('utf8'); })();
  ok(o2.includes('width="160" height="96"'), 'html: edit of an edited file');
  const o3 = await (async () => { const c = await run([{ id: 'h0', width: 75, height: 45, crop: { l: 0.25, t: 0, r: 0.25, b: 0.5 } }]); const r = await saveTextWithPictures('html', c, [], { name: 'a.html', edits: { pictures: [{ id: 'h0', width: 75, height: 45, crop: null }] } }); return Buffer.from(await r.blob.arrayBuffer()).toString('utf8'); })();
  ok(!o3.includes('data-hmp-crop') && /<img [^>]*width="100" height="60"/.test(o3) && !/margin:-/.test(o3), 'html: crop reset removes the wrapper and the offset');
  o = await run([{ id: 'h1', deleted: true }]);
  ok(htmlImages(o).length === 2 && o.includes('<div> text</div>'), 'html: delete removes the tag only');
  o = await run([{ id: 'h0', deleted: true }]);
  ok(!o.includes('<p></p>') && htmlImages(o).length === 2, 'html: delete of a picture alone in its <p> removes the <p> too');
  o = await run([{ id: 'h0', at: { kind: 'flow', para: 4, after: true } }]);
  const order = [...o.matchAll(/<p>(One|Two|Three)|<img src="data:image\/png;base64,([A-Za-z0-9+\/=]{20})/g)].map((x) => x[1] || 'IMG');
  ok(order.join() === 'One,Two,IMG,IMG,Three' || order.join() === 'One,Two,IMG,Three,IMG' || /Two<\/p>\s*<p><img/.test(o), 'html: moved after the paragraph at line 4 (' + order.join() + ')');
  ok(htmlImages(o).length === 3 && !/<p>\s*<\/p>/.test(o), 'html: still three pictures, no empty paragraph');
  o = await run([], [newPic(PNG, 100, 60, { kind: 'flow', para: 'line:2', after: true }, { crop: { l: 0.5, t: 0, r: 0, b: 0 } })]);
  ok(/data-hmp-crop="0\.5,0,0,0"/.test(o), 'html: new picture with crop');
  let e1; try { await run([{ id: 'h9', deleted: true }]); } catch (e) { e1 = e; }
  ok(e1 && e1.code === 'id', 'html: unknown id -> friendly error');
}

// ================================================================ MD
{
  const uri = (b) => 'data:image/png;base64,' + Buffer.from(b).toString('base64');
  const md = `# Title\n\nPara one\n\n![a](${uri(PNG)})\n\nPara two with ![inline](${uri(PNG2)} "tt") image\n\n\`\`\`\n![code](x.png)\n\`\`\`\n\n<img src="https://example.invalid/w.png" width="50" alt="web">\n`;
  const imgs = mdImages(md);
  ok(imgs.length === 3 && imgs.map((i) => i.kind).join() === 'md,md,html', 'md: three pictures found, the one in the code block skipped');
  const run = async (list, pics = []) => { const r = await saveTextWithPictures('md', md, pics, { name: 'a.md', edits: { pictures: list, zorder: [] } }); return Buffer.from(await r.blob.arrayBuffer()).toString('utf8'); };
  let o = await run([{ id: 'm0', width: 75, height: 45 }]);
  ok(/<img src="data:image\/png;base64,[^"]*" alt="a" width="100" height="60">/.test(o) && !o.includes(`![a](`), 'md: a resized picture becomes an <img> with width and height');
  o = await run([{ id: 'm1', deleted: true }]);
  ok(o.includes('Para two with  image') && mdImages(o).length === 2, 'md: delete cuts the picture only');
  o = await run([{ id: 'm1', at: { kind: 'flow', para: 2, after: true } }]);
  ok(/Para one\n\n!\[inline\]\(data:image\/png;base64,[^ ]+ "tt"\)\n\n!\[a\]/.test(o) || /Para one\n\n!\[inline\]/.test(o), 'md: moved after the block at line 2, on its own');
  ok(mdImages(o).length === 3 && o.includes('Para two with  image'), 'md: still three pictures');
  o = await run([], [newPic(PNG, 100, 60, { kind: 'flow', para: 'line:2', after: true }, { crop: { l: 0.5, t: 0, r: 0, b: 0 } })]);
  ok(/<span data-hmp-crop="0\.5,0,0,0"/.test(o), 'md: new picture with crop is an <img> in an overflow-hidden wrapper');
  o = await run([{ id: 'm2', width: 30, height: 20 }]);
  ok(/<img src="https:\/\/example.invalid\/w.png" alt="web" width="40" height="27">/.test(o) || /width="40"/.test(o), 'md: an <img> tag keeps its other attributes when resized');
}

// ================================================================ TXT and TeX: crop of new pictures
{
  const r = await saveTextWithPictures('txt', 'line one\nline two\n', [newPic(PNG, 100, 60, { kind: 'flow', para: 'line:0', after: true }, { crop: { l: 0.5, t: 0, r: 0, b: 0 } })], { name: 'a.txt' });
  const z = await unzip(r.blob);
  ok(r.ext === 'docx' && /<a:srcRect l="50000"/.test(dec(await z('word/document.xml'))), 'txt: saved as docx, crop is a:srcRect');
  const t = await saveTextWithPictures('tex', '\\documentclass{article}\n\\begin{document}\nHello\n\n\\end{document}\n', [newPic(PNG, 100, 60, { kind: 'flow', para: 'line:2', after: true }, { crop: { l: 0.25, t: 0.1, r: 0, b: 0 } })], { name: 'a.tex' });
  const tz = await unzip(t.blob), tex = dec(await tz('a.tex'));
  ok(/\\includegraphics\[width=100pt,trim=\{0\.25\\width 0\\height 0\\width 0\.1\\height\},clip\]/.test(tex), 'tex: crop is trim=l b r t with clip: ' + (tex.match(/\\includegraphics[^\n]*/) || [''])[0]);
  const t2 = await saveTextWithPictures('tex', '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n', [newPic(PNG, 100, 60, { kind: 'flow', para: 'line:2', after: true })], { name: 'a.tex' });
  ok(/\\includegraphics\[width=100pt\]/.test(dec(await (await unzip(t2.blob))('a.tex'))), 'tex: no crop, no trim');
}
// ================================================================ every picture survives a save (EMF / WMF / DIB)
{
  const bytes = fs.readFileSync(path.join(here, 'fixtures', 'pic-flow-meta.doc'));   // synthetic: an EMF, a WMF and two bitmaps (made with LibreOffice)
  const m = await doc.load(new Blob([bytes]));
  const kinds = m.media.map((x) => x.mime).sort().join(',');
  ok(/image\/x-emf/.test(kinds) && /image\/x-wmf/.test(kinds) && m.media.length === 4, 'doc: EMF and WMF are read (not dropped): ' + kinds);
  const out = await doc.save(m, {}), z = await unzip(out);
  const x = dec(await z('word/document.xml')), ct = dec(await z('[Content_Types].xml'));
  ok((x.match(/<a:blip /g) || []).length === 4, 'doc: all 4 pictures are in the docx');
  ok(/image\/x-emf/.test(ct) && /image\/x-wmf/.test(ct), 'doc: content types image/x-emf and image/x-wmf');
  const emf = await z('word/media/' + (x.match(/Target="media\/([^"]+\.emf)"/) || [, ''])[1]) || null;
  const rels = dec(await z('word/_rels/document.xml.rels')), em = (rels.match(/media\/[^"]+\.emf/) || [''])[0];
  const eb = em && await z('word/' + em); ok(eb && eb.length > 100 && eb[0] === 1, 'doc: the EMF bytes are carried as they are');
  // a lazy (big file) model writes the same bytes: the picture is read from the file only when the zip reaches it
  const lazy = await doc.load(new Blob([bytes]));
  for (const mm of lazy.media) { const b = mm.bytes; mm.bytes = null; mm.load = async () => b; }
  const o2 = await doc.save(lazy, {}), z2 = await unzip(o2);
  ok(dec(await z2('word/document.xml')) === x, 'doc: pictures read on demand give the same document');
  // headers and footers (with their pictures) are carried over
  const hm = await doc.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 'pic-flow-header.doc'))]));
  ok(hm.headerFooters.length === 2 && hm.media.length === 1, 'doc: header and footer stories are read, with the header picture');
  const hz = await unzip(await doc.save(hm, {})), hx = dec(await hz('word/header1.xml') || new Uint8Array());
  ok(/Header words/.test(hx) && /<a:blip /.test(hx) && /Footer words/.test(dec(await hz('word/footer2.xml') || new Uint8Array())), 'doc: header / footer parts are written, the picture is in the header');
  ok(/headerReference/.test(dec(await hz('word/document.xml'))) && (await hz('word/_rels/header1.xml.rels')), 'doc: the section points to them, the picture has its relationship');
  // floating pictures of a .doc: read (PlcfSpaMom + drawing layer + BStore), saved as anchors, edited
  const fb = fs.readFileSync(path.join(here, 'fixtures', 'pic-flow-float.doc')), fm = await doc.load(new Blob([fb]));
  const fruns = []; for (const b of fm.blocks) if (b.kind === 'paragraph') for (const r of b.runs) if (r.picture?.float) fruns.push(r.picture);
  ok(fruns.length === 2 && fruns[0].float.x === 3000 && fruns[0].float.y === 2000 && fruns[0].float.relH === 'page' && Math.abs(fruns[0].width - 2000) < 5, 'doc: 2 floating pictures read, place 150 pt / 100 pt from the page corner');
  ok(fruns[1].crop && Math.abs(fruns[1].crop.l - 0.25) < 0.01 && Math.abs(fruns[1].crop.r - 0.25) < 0.01, 'doc: the crop of a floating picture is read');
  const fx = dec(await (await unzip(await doc.save(fm, {})))('word/document.xml'));
  ok((fx.match(/<wp:anchor/g) || []).length === 2 && /<wp:posOffset>1905000</.test(fx) && /<a:srcRect l="25000"/.test(fx), 'doc: floating pictures are saved as anchors with place and crop');
  if (lo) {
    const f3 = path.join(SCRATCH, 'float.docx'); fs.writeFileSync(f3, await buf(await doc.save(fm, {})));
    const r = render(soffice(f3, 'pdf'), 1), rd = r.box(RED, 40), bl = r.box(BLUE, 40);
    ok(rd && near(rd.x0, 150, 2) && near(rd.x1, 250, 2) && near(rd.y0, 100, 2) && near(rd.y1, 150, 2), 'doc: LibreOffice draws the first floating picture at 150,100 size 100 x 50 ' + JSON.stringify(rd));
    ok(bl && near(bl.x0, 300, 2) && near(bl.x1, 400, 2) && near(bl.y0, 200, 2), 'doc: the second one keeps its crop and place ' + JSON.stringify(bl));
    const o2 = await doc.save(fm, { edits: { pictures: [{ id: 'c0', width: 50, height: 25, at: { kind: 'flow', page: 0, x: 40, y: 60 } }, { id: 'c25', deleted: true }], zorder: [] } });
    const f4 = path.join(SCRATCH, 'float2.docx'); fs.writeFileSync(f4, await buf(o2));
    const r2 = render(soffice(f4, 'pdf'), 1), rd2 = r2.box(RED, 40);
    ok(rd2 && near(rd2.x0, 40, 2) && near(rd2.x1, 90, 2) && near(rd2.y0, 60, 2) && !r2.box(BLUE, 40), 'doc: a floating picture moved and resized, the other deleted ' + JSON.stringify(rd2));
  }
  // RTF: a DIB picture is kept
  const dib = Buffer.alloc(40 + 4 * 4 * 3); dib.writeUInt32LE(40, 0); dib.writeInt32LE(4, 4); dib.writeInt32LE(4, 8); dib.writeUInt16LE(1, 12); dib.writeUInt16LE(24, 14); dib.writeUInt32LE(48, 20);
  for (let i = 40; i < dib.length; i += 3) { dib[i] = 255; }
  const src = '{\\rtf1\\ansi {\\pict\\dibitmap0\\picw4\\pich4\\picwgoal600\\pichgoal600 ' + dib.toString('hex') + '}\\par end\\par}';
  const rm = await rtf.load(new Blob([src]));
  const r1 = rm.blobs.length;
  const saved = await rtf.save(rm, {}), txt = dec(new Uint8Array(await saved.arrayBuffer()));
  ok(r1 === 1 && /\\dibitmap0/.test(txt) && txt.includes(dib.toString('hex').slice(0, 80)), 'rtf: a DIB picture is kept on save (bare DIB, same bytes)');
  const rm2 = await rtf.load(new Blob([txt]));
  ok(rm2.blobs.length === 1 && rm2.blobs[0].kind === 'dib', 'rtf: the saved DIB reads again');
}
console.log(fails ? `${fails} FAILED, ${passed} passed` : `all ${passed} passed`);
process.exit(fails ? 1 : 0);
