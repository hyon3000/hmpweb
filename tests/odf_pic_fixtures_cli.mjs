// Writes the synthetic ODF picture fixtures: node tests/odf_pic_fixtures_cli.mjs <outdir>   (used by test-pic-edit-odf.py)
import fs from 'node:fs'; import path from 'node:path';
import { makeFile, flatXml, P2 } from './odf_pic_fixtures.mjs';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
for (const ext of ['odt', 'odp', 'odg']) { fs.writeFileSync(path.join(out, 'fx.' + ext), makeFile(ext)); fs.writeFileSync(path.join(out, 'fx.fod' + ext[2]), flatXml(ext)); }
fs.writeFileSync(path.join(out, 'fx43.odp'), makeFile('odp', { w: '25.4cm', h: '19.05cm' }));
fs.writeFileSync(path.join(out, 'fx169.odp'), makeFile('odp', { w: '28cm', h: '15.75cm' }));
