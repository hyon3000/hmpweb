// Makes the synthetic documents of test-pic-edit-flow.py: node pic-flow-make.mjs <outdir>  (a.doc a.rtf a.html a.md and a.pdf of the doc)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as doc from '../doc/doc-rebuild.mjs';
import * as rtf from '../rtf/rtf-rebuild.mjs';
import { makePng, newPic, soffice } from './pic-flow-fixtures.mjs';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const here = path.dirname(fileURLToPath(import.meta.url));
const PNG = makePng(100, 60), PNG2 = makePng(60, 60);
const paras = Array.from({ length: 6 }, (_, i) => `Paragraph number ${i + 1} lorem ipsum dolor sit amet consectetur adipiscing elit`);
// doc: text + two inline pictures (made from a .docx by LibreOffice)
{
  const m = await doc.load(new Blob([fs.readFileSync(path.join(here, 'fixtures', 't1.doc'))]));
  const seed = await doc.save(m, { pictures: [newPic(PNG, 200, 120, { kind: 'flow', para: 'p0', after: true }), newPic(PNG2, 90, 90, { kind: 'flow', para: 'p1', after: true })] });
  const f = path.join(out, 'seed.docx'); fs.writeFileSync(f, Buffer.from(await seed.arrayBuffer()));
  const d = soffice(f, 'doc', out); if (d) fs.renameSync(d, path.join(out, 'a.doc'));
  fs.unlinkSync(f);
}
// rtf: two pictures, the first one cropped
{
  const src = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\paperw11906\\paperh16838\\margl1417\\margr1417\\margt1417\\margb1417\n' + paras.map((p) => `\\pard ${p}\\par\n`).join('') + '}';
  const m = await rtf.load(new Blob([src]));
  const o = await rtf.save(m, { pictures: [newPic(PNG, 200, 120, { kind: 'flow', para: 'p1', after: true }, { crop: { l: 0.25, t: 0, r: 0, b: 0.5 } }), newPic(PNG2, 90, 90, { kind: 'flow', para: 'p3', after: true })] });
  fs.writeFileSync(path.join(out, 'a.rtf'), Buffer.from(await o.arrayBuffer()));
}
const uri = (b) => 'data:image/png;base64,' + Buffer.from(b).toString('base64');
fs.writeFileSync(path.join(out, 'a.html'), `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>t</title></head><body style="margin:20px">\n${paras.slice(0, 2).map((p) => `<p>${p}</p>`).join('\n')}\n<p><img src="${uri(PNG)}" width="200" height="120" alt="a"></p>\n${paras.slice(2, 4).map((p) => `<p>${p}</p>`).join('\n')}\n<p><img src="${uri(PNG2)}" width="90" height="90" alt="b"></p>\n<p>${paras[4]}</p>\n</body></html>\n`);
fs.writeFileSync(path.join(out, 'a.md'), `# Title\n\n${paras[0]}\n\n![a](${uri(PNG)})\n\n${paras[1]}\n\n<img src="${uri(PNG2)}" width="90" height="90" alt="b">\n\n${paras[2]}\n`);
console.log('made', fs.readdirSync(out).join(' '));
