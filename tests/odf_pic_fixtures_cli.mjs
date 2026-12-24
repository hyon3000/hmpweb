// Writes the synthetic ODF picture fixtures: node tests/odf_pic_fixtures_cli.mjs <outdir>   (used by test-pic-edit-odf.py)
import fs from 'node:fs'; import path from 'node:path';
import { makeFile, flatXml } from './odf_pic_fixtures.mjs';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
for (const ext of ['odt', 'odp', 'odg']) { fs.writeFileSync(path.join(out, 'fx.' + ext), makeFile(ext)); fs.writeFileSync(path.join(out, 'fx.fod' + ext[2]), flatXml(ext)); }
