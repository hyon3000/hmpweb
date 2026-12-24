// Writes the synthetic files the browser test opens: node make-fixtures.mjs <dir>
//   lines.hwpx / nolines.hwpx (+ _resized _cropped _moved _front variants: pic-edit/hwpx.mjs applied), a.hwp (binary, with pictures) and a_edited.hwpx (a.hwp saved with edits)
import fs from 'node:fs';
import path from 'node:path';
import { makeHwpx, makeHwpxSame, readParts, IMG } from './hwpx-fixture.mjs';
import { applyEdits } from '../hwpx.mjs';
import { zipBlob } from '../../rebuild/common/zip-writer.mjs';
import { buildHwp } from '../../rebuild/tests/make-hwp.mjs';
import * as hwp from '../../rebuild/hwp/hwp-rebuild.mjs';
import { picId } from '../../rebuild/hwp/hwp-pic-edit.mjs';

const dir = process.argv[2]; fs.mkdirSync(dir, { recursive: true });
const S = 'Contents/section0.xml', id = (n) => `${S}#${n}`, nocrop = { l: 0, t: 0, r: 0, b: 0 };
const VARIANTS = {
  resized: { pictures: [{ id: id(0), ref: {}, width: 216, height: 162, crop: nocrop }], zorder: [] },
  cropped: { pictures: [{ id: id(1), ref: {}, width: 45, height: 120, crop: { l: 0.5, t: 0, r: 0, b: 0 } }], zorder: [] },
  moved: { pictures: [{ id: id(0), ref: {}, width: 144, height: 108, crop: nocrop, at: { kind: 'page', page: 0, x: 50, y: 60 } }, { id: id(2), ref: {}, width: 72, height: 72, crop: nocrop, at: { kind: 'page', page: 0, x: 400, y: 100 } }], zorder: [] },
  front: { pictures: [], zorder: [{ page: 0, id: id(0), to: 'front' }] },
  deleted: { pictures: [{ id: id(1), ref: {}, width: 90, height: 120, crop: nocrop, deleted: true }], zorder: [] },
};
const zip = async (map) => new Uint8Array(await (await zipBlob([...map].map(([name, data]) => ({ name, data, store: name === 'mimetype' || /^BinData\//.test(name) })), 'application/hwp+zip')).arrayBuffer());
for (const lines of [true, false]) {
  const base = await makeHwpx({ lines }), tag = lines ? 'lines' : 'nolines';
  fs.writeFileSync(path.join(dir, `${tag}.hwpx`), base);
  for (const [name, edits] of Object.entries(VARIANTS)) {
    const parts = await readParts(base), out = new Map(parts);
    await applyEdits({ kind: 'hwpx', getPart: async (n) => out.get(n) ?? null, setPart: (n, v) => out.set(n, typeof v === 'string' ? new TextEncoder().encode(v) : v), removePart: (n) => out.delete(n), names: [...parts.keys()], parts: [S], edits, added: [] });
    fs.writeFileSync(path.join(dir, `${tag}_${name}.hwpx`), await zip(out));
  }
}
const doc = {
  compress: true, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs: { 1: IMG.A, 2: IMG.B, 3: IMG.C },
  sections: [[
    { secd: true, ps: 0, text: 'Title of the HWP document' },
    { ps: 0, text: 'First paragraph', pic: { bin: 1, w: 14400, h: 10800, attr: 5 << 21, voff: 20000, hoff: 10000, z: 3 } },
    { ps: 0, text: 'Second paragraph', pic: { bin: 2, w: 9000, h: 12000, attr: 5 << 21, voff: 26000, hoff: 18000, z: 5 } },
    { ps: 0, text: 'Third paragraph', pic: { bin: 3, w: 7200, h: 7200, attr: 5 << 21, voff: 15000, hoff: 30000, z: 1 } },   // (rHWP draws a bare inline picture of this synthetic file at the wrong size: C floats here; the inline flag is tested in hwp-edit.test.mjs)
    { ps: 0, text: 'Last paragraph' },
  ]],
};
const bytes = buildHwp(doc);
fs.writeFileSync(path.join(dir, 'a.hwp'), bytes);
const m = await hwp.load(new Blob([bytes]));
const out = await hwp.save(m, { title: 't', edits: { pictures: [{ id: picId(0, 0), ref: {}, width: 216, height: 162, crop: nocrop }, { id: picId(0, 2), ref: {}, width: 72, height: 72, crop: nocrop, at: { kind: 'page', page: 0, x: 400, y: 100 } }], zorder: [{ page: 0, id: picId(0, 0), to: 'front' }] } });
fs.writeFileSync(path.join(dir, 'a_edited.hwpx'), new Uint8Array(await out.arrayBuffer()));
// crop.hwp: two pictures cut on the right / bottom and on all sides (rHWP's own drawing is the reference for the crop rule)
{
  const F = 5 << 21, d = { compress: true, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs: { 2: IMG.B },
    sections: [[{ secd: true, ps: 0, text: 'T' },
      { ps: 0, text: 'a', pic: { bin: 2, w: 4500, h: 6000, attr: F, voff: 5000, hoff: 5000, dim: [6000, 8000], crop: [0, 0, 4500, 6000] } },
      { ps: 0, text: 'b', pic: { bin: 2, w: 3000, h: 4000, attr: F, voff: 5000, hoff: 20000, dim: [6000, 8000], crop: [1500, 2000, 4500, 6000] } }]] };
  fs.writeFileSync(path.join(dir, 'crop.hwp'), buildHwp(d));
}
// three identical pictures on one page: floats (document order differs from left-to-right order) and inline, as HWPX and as binary HWP
fs.writeFileSync(path.join(dir, 'same_float.hwpx'), await makeHwpxSame({ kind: 'float' }));
fs.writeFileSync(path.join(dir, 'same_inline.hwpx'), await makeHwpxSame({ kind: 'inline' }));
{
  const F = 5 << 21, mk = (pics) => buildHwp({ compress: true, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs: { 3: IMG.C },
    sections: [[{ secd: true, ps: 0, text: 'Identical' }, ...pics.map((pc, i) => ({ ps: 0, text: 'P' + (i + 1), pic: { bin: 3, w: 7200, h: 7200, ...pc } }))]] });
  fs.writeFileSync(path.join(dir, 'same_float.hwp'), mk([[400, 100], [100, 100], [250, 100]].map(([x, y]) => ({ attr: F, hoff: x * 100, voff: y * 100 }))));
  fs.writeFileSync(path.join(dir, 'same_inline.hwp'), mk([{}, {}, {}]));
}
console.log('fixtures in', dir);
