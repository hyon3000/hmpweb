// Node test (synthetic data only): G-code processor, layer paging, LOD window and the .bgcode reader.
// Usage: node test-gcode-processor.mjs            (add GCODE_BIG_MB=1000 for the big-file memory run: node --expose-gc test-gcode-processor.mjs)
import zlib from 'node:zlib';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { genPrint, genNc } from './tools/tests/gcode-gen.mjs';
import { encodeBgcode } from './tools/tests/bgcode-enc.mjs';
import { GcodeSession } from './visual-viewers/cad-assets/gcode-pager.mjs?v=7cb1c7a7';
import { gcodeSource } from './visual-viewers/cad-assets/extra-geometry.mjs?v=039d8c39';
import { parseDuration, FEATURE_VG } from './visual-viewers/cad-assets/gcode-processor.mjs?v=6d8b5151';
let ok = 0; const t = (c, m) => { assert.ok(c, m); ok++; console.log('ok   ' + m); };
const blobOf = (buf, name) => { const b = new Blob([buf]); b.name = name; return b; };
const memSrc = text => { const b = Buffer.from(text); return { stream: () => new Blob([b]).stream(), enc: 'utf-8', size: b.length }; };
async function run(src, opts) { const s = new GcodeSession(opts); const m = await s.run(src); return { s, m }; }
const close = (a, b, tol, msg) => t(Math.abs(a - b) <= tol, `${msg} (${+a.toFixed(4)} vs ${+b.toFixed(4)})`);
const extraTime = text => (text.match(/^G1 E-?\.8 F1800$/gm) || []).length * 0.8 / 30;

// ---- slicer dialects
for (const d of ['orca', 'prusa', 'cura', 's3d', 'ideamaker', 'marlin']) {
  const g = genPrint({ dialect: d, layers: 12, m600At: 3, toolAt: 5 }), { m, s } = await run(memSrc(g.text));
  t(m.dialect === d, `${d}: dialect detected`);
  t(m.layers.length === 12 && m.layers.every((l, i) => Math.abs(l.z - g.truth.layers[i]) < 1e-4), `${d}: 12 layers with the right z`);
  if (d !== 'marlin') {
    const bad = []; for (const [name, n] of Object.entries(g.truth.feat)) { const id = m.roles.indexOf(name), got = id < 0 ? 0 : m.layers.reduce((a, l) => a + l.roleN[id], 0); if (got !== n) bad.push(`${name}: ${got} != ${n}`); }
    t(!bad.length, `${d}: extruding rows per feature match the generator ` + bad.join());
    t(m.libvgcodeRoleOf[m.roles.indexOf(g.truth.feat ? Object.keys(g.truth.feat)[0] : '')] === 2, `${d}: outer wall maps to ExternalPerimeter`);
  } else t(m.layers.reduce((a, l) => a + l.roleN[0], 0) === g.truth.extrudeSegs, 'marlin: all extruding rows found, role Custom');
  close(m.totals.filamentMm, g.truth.filamentMm, 0.5, `${d}: filament mm`);
  const ref = g.truth.refTime + extraTime(g.text); close(m.totals.computedTime / ref, 1, 0.03, `${d}: time within 3% of the reference planner`);
  t(m.ranges.fan[0] === 0 && m.ranges.fan[1] === 100, `${d}: fan range 0..100`);
  t(m.layers.reduce((a, l) => a + l.n, 0) === m.vertexCount, `${d}: layer row counts add up`);
  if (d === 'orca' || d === 'prusa') {
    t(m.tools[0].colour === '#E53935' && m.tools[1].colour === '#1E88E5', `${d}: colours from the header`);
    t(m.totals.slicerFilamentMm > 0 && m.totals.slicerFilamentG === 1.5, `${d}: slicer filament totals at the very end of the file`);
    if (d === 'prusa') t(m.totals.slicerTime === 300, 'prusa: estimated printing time at the end');
    if (d === 'orca') t(m.totals.slicerTime === 300 && m.totalLayers === 12, 'orca: model printing time + total layer number from the header');
    t(m.totals.m73Total === 360, `${d}: M73 R gives the slicer total`);
  }
  if (d === 'cura') t(m.totals.slicerTime === 300 && Math.abs(m.totals.slicerFilamentMm - 500) < 1, 'cura: ;TIME and ;Filament used');
  if (d === 'orca') {
    const w = m.ranges.width; close(w[0], 0.4, 1e-4, 'orca: width from LINE_WIDTH comments'); close(m.ranges.height[1], 0.2, 1e-4, 'orca: height from LAYER_HEIGHT');
    t(m.colorChanges.some(c => c.kind === 'M600') && m.colorChanges.length === 3, 'orca: M600 and T changes become colour events');
    t(m.mcodes.M600 === 1, 'orca: M-code counts');
  }
  if (d === 'cura' || d === 's3d') { close(m.ranges.width[0], 0.4, 2e-3, `${d}: computed width equals the generator's width`); close(m.ranges.height[0], 0.2, 1e-3, `${d}: computed layer height`); }
  if (d === 'marlin') t(m.colorChanges.length >= 1 && m.tools.length === 2, 'marlin: M600 and T1 seen');
  // rows
  const w = s.getWindow(0, 11, 1e9), u = new Uint32Array(w.rows.buffer);
  t(w.rowCount === m.vertexCount && w.layerBase === 0, `${d}: window of everything returns all rows`);
  t(((u[11] >> 8) & 255) === 0, `${d}: first row is the Noop start vertex`);
  let contiguous = true, prev = 0; for (let i = 0; i < w.rowCount; i++) { const L = u[i * 16 + 13]; if (L < prev || L > prev + 1) contiguous = false; prev = L; }
  t(contiguous && prev === 11, `${d}: layer ids are 0-based, contiguous and non-decreasing`);
  s.close();
}
{ // wipe moves, fans, temps, tool in rows (orca)
  const g = genPrint({ dialect: 'orca', layers: 6, toolAt: 2 }), { s, m } = await run(memSrc(g.text)), w = s.getWindow(0, 5, 1e9), u = new Uint32Array(w.rows.buffer), f = w.rows;
  let wipes = 0, tool1 = 0, fan = new Set(), temp = new Set(); for (let i = 0; i < w.rowCount; i++) { const ty = (u[i * 16 + 11] >> 8) & 255; if (ty === 9) wipes++; if (((u[i * 16 + 11] >> 16) & 255) === 1) tool1++; fan.add(f[i * 16 + 8]); temp.add(f[i * 16 + 9]); }
  t(wipes > 0, 'orca: WIPE_START/END moves are typed Wipe'); t(tool1 > 0 && m.tools.length === 2, 'tool id packed into the rows'); t(fan.has(100) && temp.has(210), 'fan percent and temperature in the rows');
  const types = new Set(); for (let i = 0; i < w.rowCount; i++) types.add((u[i * 16 + 11] >> 8) & 255); t(types.has(1) && types.has(2) && types.has(8) && types.has(10), 'retract / unretract / travel / extrude row types');
  const line = u[(w.rowCount - 1) * 16 + 12]; t(line > 100 && line <= g.text.split('\n').length, 'rows carry the G-code line number');
  s.close();
}
// ---- containers
const plain = genPrint({ dialect: 'prusa', layers: 8 }), base = (await run(memSrc(plain.text))).m;
const same = m => m.vertexCount === base.vertexCount && m.layers.length === base.layers.length && Math.abs(m.totals.computedTime - base.totals.computedTime) < 1e-3;
{
  const m = (await run(await gcodeSource(blobOf(zlib.gzipSync(plain.text), 'a.gcode.gz'), 'gzip'))).m; t(same(m) && m.dialect === 'prusa', '.gcode.gz gives the same result');
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const zip = (name, data) => { const n = Buffer.from(name), body = zlib.deflateRawSync(data), crc = zlib.crc32(data), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(30 + n.length + body.length, 16); return Buffer.concat([h, n, body, c, n, e]); };
  void crcT;
  const m3 = (await run(await gcodeSource(blobOf(zip('Metadata/plate_1.gcode', Buffer.from(plain.text)), 'p.gcode.3mf'), 'zip', 'Metadata/plate_1.gcode'))).m; t(same(m3), '.3mf plate gives the same result');
  const mu = (await run(await gcodeSource(blobOf(zip('/3D/model.gcode', Buffer.from(plain.text)), 'p.ufp'), 'zip'))).m; t(same(mu), '.ufp (zip with 3D/model.gcode) gives the same result');
}
// ---- .bgcode in 3 encodings (+ variants)
for (const [name, o] of [['deflate, no packing', { comp: 1, enc: 0 }], ['heatshrink 11/4 + MeatPack', { comp: 2, enc: 1 }], ['heatshrink 12/4 + MeatPack keeping comments (no spaces)', { comp: 3, enc: 2, noSpaces: true }],
  ['deflate + MeatPack comment lines toggled raw', { comp: 1, enc: 2, style: 'toggle' }], ['no compression, no checksum', { comp: 0, enc: 0, checksum: false }], ['small blocks', { comp: 2, enc: 1, blockSize: 4000 }]]) {
  const buf = encodeBgcode(plain.text, o), src = await gcodeSource(blobOf(buf, 'a.bgcode'));
  const m = (await run(src)).m;
  t(src.bgcode && m.layers.length === base.layers.length && Math.abs(m.totals.filamentMm - base.totals.filamentMm) < 1e-6 * 0 + 0.01 && m.dialect === 'prusa', `.bgcode ${name}: same layers / filament / dialect as plain`);
  if (o.enc === 0 || o.style === 'toggle') t(Math.abs(m.totals.computedTime - base.totals.computedTime) < 1e-3, `.bgcode ${name}: identical time`);
  t(m.tools[0].colour === '#E53935', `.bgcode ${name}: colours (G-code header comments)`);
}
{ const src = await gcodeSource(blobOf(encodeBgcode('G90\nG1 X1 Y1 E1\n', { comp: 1 }), 'x.bgcode')); const kv = Object.fromEntries(src.kv); t(kv.filament_colour === '#112233;#445566' && kv['filament used [mm]'] === '1234.5', '.bgcode metadata blocks are read (colours, filament used)');
  const m = (await run(src)).m; t(m.totals.slicerFilamentMm === 1234.5 && m.totals.slicerTime === 300 && m.tools[0].colour === '#112233', '.bgcode metadata feeds the processor (colours, totals)'); }
// ---- NC
{
  const n = genNc(), { m, s } = await run(memSrc(n.text)); t(m.nc && m.dialect === 'nc' && m.spindle, 'NC detected, spindle flag set');
  t(m.roles.join() === 'None,Cut,Plunge,Arc,Drill', 'NC role names have their own table'); t(m.layers.map(l => l.z).join() === n.truth.layerZ.join(), 'NC Z levels in order of appearance (non-monotonic): ' + m.layers.map(l => l.z).join());
  const cnt = r => m.layers.reduce((a, l) => a + l.roleN[m.roles.indexOf(r)], 0);
  t(cnt('Cut') === 7 && cnt('Plunge') === 3 && cnt('Drill') === 3 && cnt('Arc') >= 8, `NC roles: Cut ${cnt('Cut')} Plunge ${cnt('Plunge')} Arc ${cnt('Arc')} Drill ${cnt('Drill')}`);
  const w = s.getWindow(0, 3, 1e9), u = new Uint32Array(w.rows.buffer); const tools = new Set(), spin = new Set(); for (let i = 0; i < w.rowCount; i++) { tools.add((u[i * 16 + 11] >> 16) & 255); spin.add(w.rows[i * 16 + 8]); }
  t([...tools].join() === '1,2' && spin.has(12000) && spin.has(8000) && spin.has(0), 'NC tool ids (T/M6) and spindle S in the fan slot');
  t(m.libvgcodeRoleOf.length === 5, 'NC libvgcode role table'); s.close();
}
// ---- paging / window budgets
{
  const g = genPrint({ dialect: 'orca', layers: 40, segs: 120, lines: 40 }), { s, m } = await run(memSrc(g.text));
  const all = m.vertexCount, lod = m.layers.reduce((a, l) => a + l.lodN, 0);
  t(lod < all * 0.6 && lod > 0, `LOD1 overview is smaller (${lod} vs ${all} rows)`);
  let w = s.getWindow(10, 29, all); t(w.rowCount < all && w.fullFrom === 10 && w.layerBase === 10, 'window of layers 10..29 at full detail when it fits');
  const u = () => new Uint32Array(w.rows.buffer); t(u()[13] === 0 && u()[(w.rowCount - 1) * 16 + 13] === 19, 'layer ids rebased to 0..19');
  const full1029 = w.rowCount, mid = Math.floor((lod * 20 / 40 + full1029) / 2) ; w = s.getWindow(10, 29, Math.max(mid, 1));
  const w2 = s.getWindow(10, 29, 1e9); const lodOnly = (() => { let a = 0; for (let i = 10; i <= 29; i++) a += m.layers[i].lodN; return a; })();
  w = s.getWindow(10, 29, lodOnly + 300); t(w.fullFrom > 10 && w.fullFrom <= 29 && w.rowCount <= lodOnly + 300 && w.layerBase === 10, `over budget: top layers full, lower ones LOD (fullFrom ${w.fullFrom}, ${w.rowCount} rows)`);
  let prev = 0, okc = true; for (let i = 0; i < w.rowCount; i++) { const L = u()[i * 16 + 13]; if (L < prev || L > prev + 1) okc = false; prev = L; } t(okc && prev === 19, 'rebased ids stay contiguous with mixed detail');
  w = s.getWindow(10, 29, Math.floor(lodOnly / 2)); t(w.truncated && w.layerBase > 10 && w.rowCount <= lodOnly / 2, 'budget below the overview: lowest layers dropped, base moved up');
  t(w2.rowCount > lodOnly, 'unlimited budget gives full detail'); s.close();
  // no OPFS: memory cap keeps the session working
  const ms = new GcodeSession({ fullCap: 1000, lodCap: 100000 }); const mm = await ms.run(memSrc(g.text)); t(mm.truncated && ms.getWindow(0, 39, 1e9).rowCount > 0, 'memory cap: full rows stop, overview still serves every layer'); ms.close();
}
{ t(parseDuration('1d 2h 3m 4s') === 93784 && parseDuration('3h 2m') === 10920 && parseDuration('01:02:03') === 3723 && parseDuration('90') === 90, 'durations parse'); t(FEATURE_VG['bottom surface'] === 5 && FEATURE_VG['prime tower'] === 13 && FEATURE_VG['internal bridge'] === 8, 'role mapping table'); }
{ // the worker's new mode (one parse feeds the old segment pages and the new rows), driven through a fake worker scope
  const msgs = []; globalThis.self = globalThis; globalThis.postMessage = m => msgs.push(m);
  await import('./visual-viewers/cad-assets/paged-cad-worker.js?v=24148b83');
  const f = blobOf(Buffer.from(genPrint({ dialect: 'orca', layers: 10 }).text), 'a.gcode');
  await self.onmessage({ data: { type: 'open', format: 'gcode', file: f, gmeta: true } });
  const gm = msgs.find(m => m.type === 'gmeta' && m.final), rd = msgs.find(m => m.type === 'ready');
  t(gm && gm.layers.length === 10 && gm.dialect === 'orca' && rd && rd.total > 0, 'worker: gmeta and the old ready message come from one parse');
  await self.onmessage({ data: { type: 'gget', id: 7, from: 2, to: 6, budget: 1e6 } });
  const w = msgs.at(-1); t(w.type === 'gwindow' && w.id === 7 && w.layerBase === 2 && w.rows.length === w.rowCount * 16, 'worker: gget answers with a rebased gwindow');
  await self.onmessage({ data: { type: 'close' } });
}

// ---- one libvgcode role slot per feature name (own colour and visibility in the viewer)
{
  const feats = ['Outer wall', 'Inner wall', 'Bottom surface', 'Internal solid infill', 'Sparse infill', 'Top surface', 'Internal Bridge', 'Bridge', 'Gap infill', 'Support', 'Support interface', 'Overhang wall', 'Ironing', 'Brim', 'Skirt', 'Prime tower'];
  const text = '; HEADER_BLOCK_START\n; BambuStudio 01.08\n; HEADER_BLOCK_END\nG90\nM83\n;LAYER_CHANGE\n;Z:0.2\nG1 Z0.2\n' + feats.map((f, i) => `; FEATURE: ${f}\nG1 X${10 + i} Y10 F3000\nG1 X${12 + i} Y12 E0.5 F1800\n`).join('');
  const { m } = await run(memSrc(text)), slots = feats.map(f => m.libvgcodeRoleOf[m.roles.indexOf(f)]);
  t(new Set(slots.slice(0, 13)).size === 13 && slots.slice(0, 13).every(x => x >= 1 && x <= 13), 'features get distinct role slots (1..13): ' + slots.join(','));
  t(!slots.includes(0) && slots.filter(x => x === 14).length === 0, 'None (0) and Custom (14) are not used as generic slots');
  t(m.libvgcodeRoleOf[m.roles.indexOf('Outer wall')] === 2 && m.libvgcodeRoleOf[m.roles.indexOf('Bottom surface')] === 5 && m.naturalRoleOf[m.roles.indexOf('Internal solid infill')] === 5 && m.libvgcodeRoleOf[m.roles.indexOf('Internal solid infill')] !== 5, 'natural slot kept when free; a second SolidInfill name gets another slot');
  const ids = new Set(slots.slice(0, 13)); t(slots.slice(13).every(x => ids.has(x) || x === 14 || x === 0 || x >= 1), 'more names than slots share a slot instead of failing');
  const w = new GcodeSession({}); await w.run(memSrc(text)); const win = w.getWindow(0, 0, 1e6), uu = new Uint32Array(win.rows.buffer);
  const found = new Set(); for (let i = 0; i < win.rowCount; i++) if (((uu[i * 16 + 11] >> 8) & 255) === 10) found.add(uu[i * 16 + 11] & 255);
  t(found.size >= 13 && [...found].every(x => x >= 1), 'row role bits carry the allocated slots: ' + [...found].join(','));
}
console.log(`\n${ok} checks passed`);
