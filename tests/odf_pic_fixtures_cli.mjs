// Writes the synthetic ODF picture fixtures: node tests/odf_pic_fixtures_cli.mjs <outdir>   (used by test-pic-edit-odf.py)
import fs from 'node:fs'; import path from 'node:path';
import { makeFile, flatXml, makeZip, P2, readZip as readZip0, dec as dec0 } from './odf_pic_fixtures.mjs';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
for (const ext of ['odt', 'odp', 'odg']) { fs.writeFileSync(path.join(out, 'fx.' + ext), makeFile(ext)); fs.writeFileSync(path.join(out, 'fx.fod' + ext[2]), flatXml(ext)); }
fs.writeFileSync(path.join(out, 'fx43.odp'), makeFile('odp', { w: '25.4cm', h: '19.05cm' }));
fs.writeFileSync(path.join(out, 'fx169.odp'), makeFile('odp', { w: '28cm', h: '15.75cm' }));
// ov.odp: the Title text box lies UNDER picture B (B is drawn in front of it), for the overText checks
{
  const files = readZip0(makeFile('odp')), x = dec0.decode(files.get('content.xml')), m = /<draw:frame draw:name="Title"[\s\S]*?<\/draw:frame>/.exec(x);
  const title = m[0].replace('svg:x="1cm"', 'svg:x="1cm"').replace('svg:y="12cm"', 'svg:y="3cm"'), y = x.replace(m[0], '').replace(/(<draw:page [^>]*>)/, '$1' + title);
  const entries = [['mimetype', 'application/vnd.oasis.opendocument.presentation', true]]; for (const [n, b] of files) if (n !== 'mimetype') entries.push([n, n === 'content.xml' ? Buffer.from(y) : b]);
  fs.writeFileSync(path.join(out, 'ov.odp'), makeZip(entries));
}
import { noPicFile, noPicFlat } from './odf_pic_fixtures.mjs';
for (const ext of ['odt', 'odp', 'odg']) { fs.writeFileSync(path.join(out, 'np.' + ext), noPicFile(ext)); fs.writeFileSync(path.join(out, 'np.fod' + ext[2]), noPicFlat(ext)); }
// the document after a save with edits (what a user gets from Save As): A and B moved into paragraph 1 (100, 20 / 110, 30 from it), A brought to front
import { applyEdits } from '../visual-viewers/pic-edit/odf.mjs?v=0';
import { readZip } from './odf_pic_fixtures.mjs';
{
  const files = readZip(makeFile('odt')), parts = new Map(), CM = 72 / 2.54, part = { tops: [[1, 0]], textLeft: 0 };
  const E = (id, x, y) => ({ id, ref: { part }, width: 4 * CM, height: 3 * CM, crop: { l: 0, t: 0, r: 0, b: 0 }, at: { kind: 'flow', page: 0, x, y } });
  await applyEdits({ kind: 'odf', getPart: async n => files.get(n) ?? null, setPart: (n, v) => parts.set(n, v), edits: { pictures: [E('p3:0|A', 100, 20), E('p3:1|B', 110, 30)], zorder: [{ page: 0, id: 'p3:0|A', to: 'front' }] }, added: [] });
  const entries = [['mimetype', 'application/vnd.oasis.opendocument.text', true]]; for (const [n, b] of files) if (n !== 'mimetype') entries.push([n, parts.has(n) ? parts.get(n) : b]);
  fs.writeFileSync(path.join(out, 'moved.odt'), makeZip(entries));
}
