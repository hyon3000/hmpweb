// Paint layered file formats (visual-viewers/paint/io): PSD and ORA written then read back, GIMP-made XCF and PSD read against
// the pixels GIMP itself exported, the merged picture, limits and friendly messages, damaged files. Node only; GIMP-made fixtures are in tests/fixtures/paint.
// Run: node test-paint-io-roundtrip.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as io from './visual-viewers/paint/io/index.mjs?v=2cdeeeff';
import { flattenJS, thumbnail, BLENDS, maskAt } from './visual-viewers/paint/io/blend.mjs?v=e63ca072';
import { PSD_TOO_LARGE } from './visual-viewers/paint/io/psd.mjs?v=b92ac4f7';
import { TOO_BIG } from './visual-viewers/paint/io/codec.mjs?v=582f2b55';
import { parseXml } from './visual-viewers/paint/io/ora.mjs?v=77ebfca9';
import { readDirectory } from './visual-viewers/doc-edit-zip.mjs?v=677f8fd7';
import { decodePngNode } from './tests/png-node.mjs';
import { makeSample, pixels } from './tests/paint-io-sample.mjs';
import { makePsd } from './tests/psd-synth.mjs';

io.setCodecs({ decodePng: decodePngNode });
let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const here = new URL('.', import.meta.url).pathname;
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const sha = (u8) => crypto.createHash('sha256').update(u8).digest('hex');

check(JSON.stringify(io.formats()) === JSON.stringify({ read: ['psd', 'psb', 'ora', 'xcf'], write: ['psd', 'ora'] }), 'formats() lists what can be read and written');
check(await io.readLayered(new Blob([new Uint8Array(10)]), 'png') === null && await io.readLayered(new Blob([new Uint8Array(10)]), 'docx') === null, 'readLayered returns null for other file types');

// ---------- round trips ----------
const sample = makeSample();
function compare(name, got, want, kind) {
  check(got.width === want.width && got.height === want.height, `${name}: document size ${got.width}x${got.height}`);
  check(Math.abs((got.resolution || 0) - want.resolution) < 0.01, `${name}: resolution ${got.resolution} dpi`);
  check(got.layers.length === want.layers.length, `${name}: ${got.layers.length} layers (expected ${want.layers.length})`);
  let allProps = true, allPix = true, allMasks = true; const msgs = [];
  want.layers.forEach((w, i) => {
    const g = got.layers[i]; if (!g) { allProps = false; return; }
    const props = g.name === w.name && g.x === w.x && g.y === w.y && g.width === w.width && g.height === w.height && Math.abs(g.opacity - w.opacity) <= 1 / 255 + 1e-6 && g.visible === w.visible && g.blend === w.blend && JSON.stringify(g.group || []) === JSON.stringify(w.group || []) && !!g.locked === !!w.locked;
    if (!props) { allProps = false; msgs.push('props of ' + w.name + ': ' + JSON.stringify({ n: g.name, x: g.x, y: g.y, o: g.opacity, v: g.visible, b: g.blend, g: g.group, l: g.locked })); }
    let wd = w.data;
    if (kind === 'ora' && w.mask && w.mask.enabled !== false) { wd = new Uint8ClampedArray(w.data); for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) { const q = (y * w.width + x) * 4 + 3; wd[q] = Math.round(wd[q] * maskAt(w.mask, x + w.x, y + w.y) / 255); } }
    if (!sameBytes(g.data, wd)) { allPix = false; msgs.push('pixels of ' + w.name); }
    if (kind === 'psd') { const a = g.mask, b = w.mask; if (!!a !== !!b || (a && (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height || a.enabled !== (b.enabled !== false) || !sameBytes(a.data, b.data)))) { allMasks = false; msgs.push('mask of ' + w.name); } }
  });
  check(allProps, `${name}: names, offsets (also negative), sizes, opacity, visibility, blend mode, folders, lock all kept` + (allProps ? '' : ' -> ' + msgs.join('; ')));
  check(allPix, `${name}: every layer's pixels are identical (RGBA, not premultiplied)` + (allPix ? '' : ' -> ' + msgs.join('; ')));
  if (kind === 'psd') check(allMasks, `${name}: layer masks kept (rectangle, values, enabled flag)`);
  else check(got.layers.every(l => !l.mask), `${name}: ORA has no masks (they are folded into the layer's transparency)`);
}
const psdBlob = await io.writeLayered(sample, 'psd'), oraBlob = await io.writeLayered(sample, 'ora');
compare('PSD', await io.readLayered(psdBlob, 'psd'), sample, 'psd');
compare('ORA', await io.readLayered(oraBlob, 'ora'), sample, 'ora');
// the merged picture inside the files is the composite of the layers
const flat = flattenJS(sample);
{
  const bytes = new Uint8Array(await psdBlob.arrayBuffer()), P = globalThis.HMPPsdParse;
  const hdr = P.parseHeader(bytes), where = await P.locate(async (p, n) => bytes.subarray(p, p + n), bytes.length, hdr);
  check(hdr.channels === 4 && hdr.depth === 8 && hdr.mode === 3 && hdr.width === 48 && hdr.height === 32, 'PSD header: 8-bit RGB with an alpha channel, right size');
  const idx = await P.indexImageData(async (p, n) => bytes.subarray(p, p + n), bytes.length, hdr, where.imageData, 1);
  check(idx.compressed === 1, 'PSD merged image is stored with PackBits (RLE)');
  let same = true; for (let c = 0; c < 4; c++) for (let y = 0; y < 32 && same; y++) { const row = await idx.row(c, y); for (let x = 0; x < 48; x++) if (row[x] !== flat[(y * 48 + x) * 4 + c]) { same = false; break; } }
  check(same, 'PSD merged image equals the composite of the layers');
  let res = null; await P.walkResources(async (p, n) => bytes.subarray(p, p + n), where.resources.off, where.resources.len, async (id, off, len) => { if (id === 1005) res = P.resolutionFrom(bytes.subarray(off, off + len)); });
  check(res && Math.abs(res.x - 144) < 0.01 && Math.abs(res.y - 144) < 0.01, 'PSD resolution resource 0x03ED holds 144 dpi');
}
// ORA structure
{
  const dir = await readDirectory(oraBlob);
  check(dir.entries[0].name === 'mimetype' && dir.entries[0].method === 0, 'ORA: mimetype is the first entry and is stored uncompressed');
  const names = dir.entries.map(e => e.name);
  check(names.includes('stack.xml') && names.includes('mergedimage.png') && names.includes('Thumbnails/thumbnail.png') && names.some(n => /^data\/.+\.png$/.test(n)), 'ORA: stack.xml, data/*.png, mergedimage.png, Thumbnails/thumbnail.png are present');
  const rd = async (n) => { const { readEntry } = await import('./visual-viewers/doc-edit-zip.mjs?v=677f8fd7'); return readEntry(dir, n); };
  check(new TextDecoder().decode(await rd('mimetype')) === 'image/openraster', 'ORA: mimetype content is image/openraster');
  const xml = new TextDecoder().decode(await rd('stack.xml')), root = parseXml(xml), st = root.kids[0].kids[0];
  check(root.kids[0].attrs.w === '48' && root.kids[0].attrs.h === '32' && st.name === 'stack', 'ORA: stack.xml has the image size and a top stack');
  const nested = st.kids.find(k => k.name === 'stack' && k.attrs.name === 'Folder');
  check(nested && nested.kids.some(k => k.name === 'stack' && k.attrs.name === 'Nested'), 'ORA: folders are nested <stack> elements');
  check(st.kids[0].name === 'layer' && st.kids[0].attrs.name === 'After groups', 'ORA: the top layer is listed first');
  check(st.kids.every(k => k.name !== 'layer' || /^svg:/.test(k.attrs['composite-op'])), 'ORA: composite-op uses svg: names');
  const merged = decodePngNode(await rd('mergedimage.png')), th = decodePngNode(await rd('Thumbnails/thumbnail.png'));
  check(merged.width === 48 && merged.height === 32 && sameBytes(merged.data, flat), 'ORA: mergedimage.png equals the composite of the layers');
  check(Math.max(th.width, th.height) <= 256 && th.width >= 1, 'ORA: thumbnail is at most 256 px');
}
// a big picture gives a thumbnail of at most 256 px
{ const t = thumbnail(new Uint8ClampedArray(1000 * 400 * 4).fill(200), 1000, 400, 256); check(t.width === 256 && t.height === 102, 'thumbnail of 1000x400 is 256x102'); }

// ---------- blend compositor ----------
{
  const one = (b, bg, fg, op = 1) => flattenJS({ width: 1, height: 1, layers: [{ x: 0, y: 0, width: 1, height: 1, data: Uint8ClampedArray.from([...bg, 255]), opacity: 1, visible: true, blend: 'normal' }, { x: 0, y: 0, width: 1, height: 1, data: Uint8ClampedArray.from([...fg, 255]), opacity: op, visible: true, blend: b }] });
  check(sameBytes(one('multiply', [200, 100, 50], [128, 255, 0]), [100, 100, 0, 255]) || Math.abs(one('multiply', [200, 100, 50], [128, 255, 0])[0] - 100) <= 1, 'compositor: multiply');
  check(Math.abs(one('screen', [100, 100, 100], [100, 100, 100])[0] - 161) <= 1, 'compositor: screen');
  check(one('difference', [200, 100, 50], [50, 100, 250])[0] === 150 && one('difference', [200, 100, 50], [50, 100, 250])[2] === 200, 'compositor: difference');
  check(one('normal', [0, 0, 0], [255, 255, 255], 0.5)[0] === 128, 'compositor: 50% opacity');
  check(sameBytes(one('luminosity', [255, 0, 0], [128, 128, 128]).slice(0, 3), [255, 0, 0]) === false, 'compositor: luminosity changes the red');
  check(BLENDS.length === 16, 'there are 16 blend modes');
}

// ---------- GIMP-made files ----------
{
  const want = JSON.parse(fs.readFileSync(here + 'tests/fixtures/paint/layers.json', 'utf8')), gflat = decodePngNode(fs.readFileSync(here + 'tests/fixtures/paint/gimp-flat.png'));
  for (const ext of ['xcf', 'psd']) {
    const d = await io.readLayered(new Blob([fs.readFileSync(here + `tests/fixtures/paint/fixture.${ext}`)]), ext);
    check(d.width === 64 && d.height === 48 && d.resolution === 150, `GIMP ${ext.toUpperCase()}: size 64x48 at 150 dpi`);
    check(d.layers.length === 16, `GIMP ${ext.toUpperCase()}: 16 layers (the groups themselves are not layers)`);
    let same = 0; d.layers.forEach((L, i) => { const w = want[i], b = new Uint8Array(L.data); for (let p = 0; p < b.length; p += 4) if (!b[p + 3]) b[p] = b[p + 1] = b[p + 2] = 0; if (L.width === w.w && L.height === w.h && sha(b) === w.sha) same++; });
    check(same === 16, `GIMP ${ext.toUpperCase()}: pixels of all 16 layers equal the PNGs GIMP exported (${same}/16)`);
    const by = Object.fromEntries(d.layers.map(l => [l.name, l]));
    check(JSON.stringify(by['Deep'].group) === '["Folder A","Sub B"]' && JSON.stringify(by['Inner 1'].group) === '["Folder A"]' && !by['Background'].group, `GIMP ${ext.toUpperCase()}: nested folders Folder A > Sub B`);
    check(by['Inner 1'].opacity.toFixed(2) === '0.80' && by['Mult masked'].opacity.toFixed(2) === '0.70' && by['Hidden'].visible === false, `GIMP ${ext.toUpperCase()}: opacity and visibility`);
    check(by['Inner 2'].blend === 'screen' && by['Mult masked'].blend === 'multiply' && by['Difference'].blend === 'difference' && by['Exclusion'].blend === 'exclusion' && by['Darken only'].blend === 'darken' && by['Lighten only'].blend === 'lighten' && by['HSV hue'].blend === 'hue' && by['Overlay'].blend === 'overlay' && by['Dodge'].blend === 'color-dodge' && by['Burn'].blend === 'color-burn' && by['Hard light'].blend === 'hard-light' && by['Soft light'].blend === 'soft-light', `GIMP ${ext.toUpperCase()}: blend modes mapped`);
    const m = by['Mult masked'].mask; check(m && m.enabled && m.width === 40 && m.height === 30 && m.x === -5 && m.y === 10 && m.data[0] > 100 && m.data[39] < 30 && m.data[0] > m.data[20], `GIMP ${ext.toUpperCase()}: layer mask (gradient) kept`);
    const mine = flattenJS(d); let sum = 0; for (let p = 0; p < 64 * 48; p++) for (let k = 0; k < 3; k++) sum += Math.abs(mine[p * 4 + k] - gflat.data[p * 4 + k]);
    check(sum / (64 * 48 * 3) < 6, `GIMP ${ext.toUpperCase()}: our composite is within a mean of ${(sum / (64 * 48 * 3)).toFixed(2)} grey levels of GIMP's own flattened picture (GIMP computes Dodge and Burn differently)`);
  }
  const x = await io.readLayered(new Blob([fs.readFileSync(here + 'tests/fixtures/paint/fixture.xcf')]), 'xcf');
  check(!x.notes.length, 'GIMP XCF: no notes when everything was kept');
}

// ---------- other PSD kinds, limits, damaged files ----------
const rd = (spec) => io.readLayered(new Blob([makePsd(spec)]), 'psd');
{
  const d = await rd({ width: 6, height: 4, depth: 16, pix: (c, x, y) => (c === 0 ? 65535 : c === 1 ? 32896 : 0) });
  check(d.layers.length === 1 && d.layers[0].data[0] === 255 && d.layers[0].data[1] === 128 && d.layers[0].data[2] === 0 && d.notes.some(n => /16 bits/.test(n)), '16-bit RGB: converted to 8-bit with a note');
  const g = await rd({ width: 5, height: 3, mode: 1, rle: true, pix: (c, x, y) => x * 40 });
  check(g.layers[0].data[4 * 4] === 160 && g.layers[0].data[4 * 4 + 1] === 160 && g.layers[0].data[3] === 255, 'grayscale PSD opens as grey RGB');
  const cmyk = await rd({ width: 2, height: 1, mode: 4, channels: 4, pix: (c, x) => x === 0 ? 255 : (c === 0 ? 0 : 255) });
  check(cmyk.layers.length === 1 && cmyk.layers[0].data[0] === 255 && cmyk.layers[0].data[1] === 255 && cmyk.layers[0].data[2] === 255 && cmyk.layers[0].data[4] === 0 && cmyk.layers[0].data[5] === 255 && /CMYK/.test(cmyk.notes.join(' ')), 'CMYK PSD: shown as its flat picture with a note');
  const p32 = await rd({ width: 4, height: 4, depth: 8, pix: () => 0 }); void p32;
  const rgbaComposite = await rd({ width: 3, height: 2, rle: true, pix: (c, x, y) => c === 3 ? 0 : 50 + c });
  check(rgbaComposite.layers[0].data[3] === 255, 'PSD without layers: one layer from the merged picture');
  let msg = ''; try { await io.readLayered(new Blob([new Uint8Array([1, 2, 3, 4, 5])]), 'psd'); } catch (e) { msg = e.message; }
  check(/not a Photoshop picture/.test(msg) && !/Error|undefined|range/i.test(msg), 'not a PSD: friendly message');
  const full = makePsd({ width: 40, height: 40, rle: true, pix: () => 3 }); msg = ''; try { await io.readLayered(new Blob([full.subarray(0, 120)]), 'psd'); } catch (e) { msg = e.message; }
  check(msg.length > 0 && !/\bat\b.*\d|undefined|TypeError/.test(msg), 'truncated PSD: error is a friendly line, not a raw one (' + msg.slice(0, 60) + ')');
  const huge = new Uint8Array(26 + 4 + 4 + 8 + 2); huge.set([0x38, 0x42, 0x50, 0x53, 0, 2, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0x9c, 0x40, 0, 0, 0x9c, 0x40, 0, 8, 0, 3]);
  msg = ''; try { await io.readLayered(new Blob([huge]), 'psb'); } catch (e) { msg = e.message; }
  check(msg === TOO_BIG, 'PSB of 40000 x 40000 pixels: memory message "' + msg.slice(0, 50) + '..."');
  const bit32 = makePsd({ width: 2, height: 2, depth: 16, pix: () => 1 }); bit32[23] = 32; msg = ''; try { await io.readLayered(new Blob([bit32]), 'psd'); } catch (e) { msg = e.message; }
  check(/32 bits per colour/.test(msg), '32-bit PSD: friendly message');
  msg = ''; try { await io.writeLayered({ width: 30001, height: 10, layers: [] }, 'psd'); } catch (e) { msg = e.message; }
  check(msg === PSD_TOO_LARGE, 'PSD write over 30000 px: "' + msg + '"');
  msg = ''; try { await io.writeLayered(sample, 'tiff'); } catch (e) { msg = e.message; }
  check(/PSD.*ORA/.test(msg), 'unknown save format: friendly message');
  msg = ''; try { await io.readLayered(new Blob([new Uint8Array(500)]), 'ora'); } catch (e) { msg = e.message; }
  check(/OpenRaster file is damaged/.test(msg), 'damaged ORA: friendly message');
  msg = ''; try { await io.readLayered(new Blob([new Uint8Array(500)]), 'xcf'); } catch (e) { msg = e.message; }
  check(/not a GIMP picture/.test(msg), 'damaged XCF: friendly message');
}
// PSD with 30000 wide still writes: layers' own sizes are small
{ const b = await io.writeLayered({ width: 30000, height: 2, layers: [{ name: 'a', x: 0, y: 0, width: 4, height: 2, data: new Uint8ClampedArray(32).fill(9), opacity: 1, visible: true, blend: 'normal' }] }, 'psd'); check(b.size > 1000 && b.size < 2000000, 'PSD of exactly 30000 px width is written (' + b.size + ' bytes)'); }
// text info
{
  const P = globalThis.HMPPsdParse, te = new TextEncoder(), u16 = (s) => { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { o[2 * i] = s.charCodeAt(i) >> 8; o[2 * i + 1] = s.charCodeAt(i) & 255; } return o; };
  const eng = te.encode('<< /FontSet [ << /Name (\\376\\377) >> ] /FontSize 24.0 /FillColor << /Type 1 /Values [ 1.0 1.0 0.0 0.0 ] >> >>');
  const parts = [new Uint8Array(60), te.encode('Txt TEXT'), new Uint8Array([0, 0, 0, 5]), u16('Hello'), te.encode('EngineData'), te.encode('tdta'), new Uint8Array([0, 0, 0, eng.length]), eng];
  const blk = new Uint8Array(parts.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of parts) { blk.set(a, o); o += a.length; }
  const t = P.textInfo(blk); check(t && t.text === 'Hello' && t.size === 24 && t.color === '#ff0000', 'text layer info: text, size and colour are read when simple');
}
console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
