// Big-HWP page view (office-region/hwp-slim.mjs): the slim copy keeps the text and names every picture; with the rHWP engine at visual-viewers/vendor/rhwp/rhwp_bg.wasm (not in git)
// the page SVG drawn from the slim copy, with the pictures put back, is IDENTICAL to the one drawn from the whole file (compressed and plain, cropped and not).
import fs from 'node:fs';
import { buildHwp } from '../../rebuild/tests/make-hwp.mjs';
import { IMG } from './hwpx-fixture.mjs';
import { slimHwp, markerPng, markerName, pictureRestorer } from '../../office-region/hwp-slim.mjs';
import { openCfb } from '../../office-region/cfb-range.mjs';
let pass = 0, fails = 0; const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
ok(markerName(await markerPng('BIN00AF.jpg', [4000, 3000])) === 'BIN00AF.jpg', 'a marker names its picture stream');
ok(markerName(Buffer.from(IMG.A)) === null, 'a real picture is not a marker');
const paras = [{ secd: true, ps: 0, text: 'Hi' }, { ps: 0, text: 'x', pic: { bin: 1, w: 6000, h: 8000, attr: 5 << 21, voff: 2000, hoff: 2000, z: 1, dim: [60, 80], crop: [15, 20, 45, 60] } }, { ps: 0, text: 'y', pic: { bin: 2, w: 4000, h: 4000, dim: [80, 60] } }];
const wasm = new URL('../../vendor/rhwp/rhwp_bg.wasm', import.meta.url);
let rh = null; if (fs.existsSync(wasm)) { const m = await import('../../vendor/rhwp/rhwp.js'); await m.default({ module_or_path: fs.readFileSync(wasm) }); rh = m.HwpDocument; } else console.log('(no rHWP engine here: the page comparison is skipped)');
for (const compress of [false, true]) {
  const bytes = buildHwp({ compress, fonts: ['Arial'], charShapes: [{ face: 0, height: 1000, color: 0 }], paraShapes: [{ align: 0, line: 160 }], pngs: { 1: Buffer.from(IMG.B), 2: Buffer.from(IMG.A) }, sections: [paras] });
  const file = new Blob([bytes]), s = await slimHwp(file), label = compress ? 'deflated' : 'plain';
  ok(s.pictures === 2 && s.size < file.size + 4096, `${label}: slim copy has 2 picture markers (${s.size} bytes)`);
  const cfb = await openCfb(s.blob), dir = await cfb.lookup(cfb.root, 'BinData'), e = dir && await cfb.lookup(dir, 'BIN0001.png'); const parts = []; if (e) for await (const c of cfb.bytes(e)) parts.push(c.slice());
  ok(e && markerName(new Uint8Array(await new Blob(parts).arrayBuffer())) === 'BIN0001.png', `${label}: BinData stream is a marker`);
  if (rh) {
    const a = new rh(new Uint8Array(bytes)), b = new rh(new Uint8Array(await s.blob.arrayBuffer())), rs = await pictureRestorer(file);
    ok(a.pageCount() === b.pageCount() && await rs.restore(b.renderPageSvg(0)) === a.renderPageSvg(0), `${label}: slim page + restored pictures == whole-file page`);
  }
}
console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
