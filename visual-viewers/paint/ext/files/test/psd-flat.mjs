// Flat full-depth Photoshop files: the writer read back (RGB / gray / CMYK, 8 / 16 bits, transparency as one layer, profile,
// resolution, PSB), its layout checked byte by byte and through the shared parser and Paint's PSD reader; the composite
// reader on files built by hand here (32-bit float, Lab, indexed, bitmap, duotone, multichannel, spot channels, Lr16
// transparency, damage, compression it cannot read).
import '../../../../psd-parse.js?v=0';
import { writeFlatPsd, readPsdComposite } from '../psd-flat.mjs?v=0';
import { readPsd } from '../../../io/psd.mjs?v=0';

const P = () => globalThis.HMPPsdParse;
const pic = (n, max, seed = 1) => { const a = new Array(n); let s = seed * 2654435761 >>> 0; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; a[i] = i % 5 < 3 ? (i * 31 + seed) % (max + 1) : (s >>> 8) % (max + 1); } return a; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const cat = (...p) => { const a = p.map(x => x instanceof Uint8Array ? x : Uint8Array.from(x)); const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const be = (v, n) => { const o = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { o[i] = v % 256; v = Math.floor(v / 256); } return o; };
const str = s => Uint8Array.from(s, c => c.charCodeAt(0));
const refused = async (f) => { try { await f(); return false; } catch (e) { return !!e.friendly; } };
const packbits = src => { const o = []; for (let i = 0; i < src.length;) { let r = 1; while (i + r < src.length && r < 128 && src[i + r] === src[i]) r++; if (r > 1) { o.push(257 - r, src[i]); i += r; continue; } let j = i; while (j < src.length && j - i < 128 && !(j + 1 < src.length && src[j + 1] === src[j])) j++; if (j === i) j++; o.push(j - i - 1, ...src.subarray(i, j)); i = j; } return Uint8Array.from(o); };
// An independent PSD builder: planes = stored bytes per channel (rows of rowBytes); comp 0 raw / 1 PackBits / 2 ZIP marker.
function buildPsd({ psb = false, width, height, depth, mode, planes, comp = 0, colorMode = [], resources = [], layers = null }) {
  const rowBytes = depth === 1 ? Math.ceil(width / 8) : width * depth / 8;
  const res = cat(...resources.map(([id, d]) => cat(str('8BIM'), be(id, 2), [0, 0], be(d.length, 4), d, d.length & 1 ? [0] : [])));
  let img;
  if (comp === 1) {
    const rows = planes.map(pl => Array.from({ length: height }, (_, y) => packbits(pl.subarray(y * rowBytes, (y + 1) * rowBytes))));
    img = cat(be(1, 2), ...rows.flat().map(r => be(r.length, psb ? 4 : 2)), ...rows.flat());
  } else img = cat(be(comp, 2), ...planes);
  const lay = layers || new Uint8Array(0);
  return cat(str('8BPS'), be(psb ? 2 : 1, 2), new Uint8Array(6), be(planes.length, 2), be(height, 4), be(width, 4), be(depth, 2), be(mode, 2),
    be(colorMode.length, 4), colorMode, be(res.length, 4), res, be(lay.length, psb ? 8 : 4), lay, img);
}
const planesOf = (samples, nch, n, bytes) => Array.from({ length: nch }, (_, c) => { const o = new Uint8Array(n * bytes); for (let i = 0; i < n; i++) { const v = samples[i * nch + c]; if (bytes === 1) o[i] = v; else { o[i * 2] = v >> 8; o[i * 2 + 1] = v & 255; } } return o; });

export default async function (t) {
  const icc = Uint8Array.from({ length: 777 }, (_, i) => (i * 13) & 255);
  // 1. the writer read back
  for (const mode of ['rgb', 'gray', 'cmyk']) for (const bits of [8, 16]) for (const alpha of [false, true]) {
    const W = 23, H = 17, nch = { rgb: 3, gray: 1, cmyk: 4 }[mode] + (alpha ? 1 : 0), max = bits === 8 ? 255 : 65535;
    const samples = (bits === 8 ? Uint8Array : Uint16Array).from(pic(W * H * nch, max, nch * bits + (alpha ? 1 : 0)));
    const f = await writeFlatPsd({ width: W, height: H, mode, bits, samples, alpha, icc, resolution: { x: 300, y: 200, unit: 'inch' } });
    const r = await readPsdComposite(f);
    t.ok(same(r.samples, samples) && r.samples instanceof (bits === 8 ? Uint8Array : Uint16Array) && r.mode === mode && r.depth === bits && r.alpha === alpha && r.channels === nch &&
      same(r.icc, icc) && r.resolution.x === 300 && r.resolution.y === 200 && !r.warnings.length && !r.psb, `${mode} ${bits}-bit${alpha ? ' with transparency' : ''}: written and read back exactly`);
  }
  // 2. the layout
  {
    const W = 5, H = 3, ink = Uint16Array.from(pic(W * H * 4, 65535, 2)), f = await writeFlatPsd({ width: W, height: H, mode: 'cmyk', bits: 16, samples: ink });
    const hdr = P().parseHeader(f.subarray(0, 26)), where = await P().locate(async (a, n) => f.subarray(a, a + n), f.length, hdr);
    t.ok(hdr.version === 1 && hdr.channels === 4 && hdr.depth === 16 && hdr.mode === 4 && hdr.width === W && hdr.height === H, 'header: PSD, 4 channels, 16 bits, CMYK');
    const cinfo = await P().readLayerInfo(async (a, n) => f.subarray(a, a + n), f.length, hdr, where.layers);
    t.ok(cinfo.count === 1 && !cinfo.mergedAlpha && cinfo.records[0].channels.map(c => c.id).join() === '0,1,2,3', 'CMYK also as one layer (count 1, channels 0-3) so GIMP 2.10 shows it right');
    const noLayer = await writeFlatPsd({ width: W, height: H, mode: 'cmyk', bits: 16, samples: ink, layer: false });
    const wn = await P().locate(async (a, n) => noLayer.subarray(a, a + n), noLayer.length, P().parseHeader(noLayer.subarray(0, 26)));
    t.ok(wn.layers.len === 0 && noLayer.length < f.length * 0.6 && same((await readPsdComposite(noLayer)).samples, ink), 'layer: false gives the merged picture only');
    const at = where.imageData;
    t.ok(f[at] === 0 && f[at + 1] === 0 && ((f[at + 2] << 8) | f[at + 3]) === 65535 - ink[0] && ((f[at + 4] << 8) | f[at + 5]) === 65535 - ink[4], '16-bit merged picture stored raw, CMYK inverted (0 = full ink)');
    const g = await writeFlatPsd({ width: W, height: H, mode: 'gray', samples: new Uint8Array(15).fill(7) });
    const w2 = await P().locate(async (a, n) => g.subarray(a, a + n), g.length, P().parseHeader(g.subarray(0, 26)));
    t.ok(g[w2.imageData + 1] === 1, '8-bit merged picture PackBits-compressed');
    let ids = [];
    await P().walkResources(async (a, n) => f.subarray(a, a + n), where.resources.off, where.resources.len, (id) => { ids.push(id); });
    t.ok(same(ids, [1005]), 'resolution resource written, no profile when none given');
  }
  {
    const W = 9, H = 4, s = Uint8Array.from(pic(W * H * 4, 255, 5)), f = await writeFlatPsd({ width: W, height: H, mode: 'rgb', samples: s, alpha: true, layerName: 'Ébauche ✓ 🎨' });
    const read = async (a, n) => f.subarray(a, a + n), hdr = P().parseHeader(f.subarray(0, 26)), where = await P().locate(read, f.length, hdr);
    const info = await P().readLayerInfo(read, f.length, hdr, where.layers), rec = info.records[0];
    t.ok(info.count === 1 && info.mergedAlpha && same(rec.channels.map(c => c.id), [-1, 0, 1, 2]) && rec.name === 'Ébauche ✓ 🎨' && rec.right === W && rec.bottom === H && rec.blendKey === 'norm' && rec.opacity === 255,
      'transparency: one full-size layer, count -1, channels -1 0 1 2, Unicode name (shared parser)');
    let pos = info.dataStart; const planes = {};
    for (const c of rec.channels) { planes[c.id] = await P().decodeChannel(f.subarray(pos, pos + c.len), W, H, 8, false); pos += c.len; }
    t.ok([0, 1, 2, -1].every((id, k) => same(planes[id], Array.from({ length: W * H }, (_, i) => s[i * 4 + (id < 0 ? 3 : k)]))), 'layer channels hold the picture and its transparency');
    // Paint's own PSD reader opens it as one transparent layer
    const doc = await readPsd(new Blob([f]), 'psd');
    t.ok(doc.layers.length === 1 && same(doc.layers[0].data, s) && doc.width === W, 'paint/io/psd.mjs reads the layer with the same pixels');
    const s16 = Uint16Array.from(pic(W * H * 3, 65535, 6)), doc16 = await readPsd(new Blob([await writeFlatPsd({ width: W, height: H, mode: 'rgb', bits: 16, samples: s16 })]), 'psd');
    t.ok(Array.from({ length: W * H * 3 }, (_, i) => Math.abs(doc16.layers[0].data[(i / 3 | 0) * 4 + i % 3] - s16[i] / 257) <= 0.5).every(Boolean), 'paint/io/psd.mjs reads the 16-bit flat file (as 8 bits)');
    const ink = Uint8Array.from(pic(W * H * 4, 255, 7)), docC = await readPsd(new Blob([await writeFlatPsd({ width: W, height: H, mode: 'cmyk', samples: ink })]), 'psd');
    const px = docC.layers[0].data, k = 1 - ink[3] / 255;
    t.ok(Math.abs(px[0] - (255 - ink[0]) * k) <= 1 && Math.abs(px[1] - (255 - ink[1]) * k) <= 1, 'paint/io/psd.mjs shows the CMYK file with the right colours');
  }
  // 3. resolution in centimetres, PSB, notes
  {
    const r = await readPsdComposite(await writeFlatPsd({ width: 2, height: 2, mode: 'gray', samples: new Uint8Array(4), resolution: { x: 118.11, y: 118.11, unit: 'cm' } }));
    t.ok(Math.abs(r.resolution.x - 300) < 0.01 && r.resolution.unit === 'inch', '118.11 pixels per cm stored as 300 per inch');
    const notes = [], wide = 30001, s = Uint8Array.from({ length: wide * 2 }, (_, i) => (i >> 4) & 255);
    const f = await writeFlatPsd({ width: wide, height: 2, mode: 'gray', samples: s, notes });
    const r2 = await readPsdComposite(f);
    t.ok(P().parseHeader(f.subarray(0, 26)).psb && r2.psb && same(r2.samples, s) && notes.length === 1, 'over 30,000 pixels: PSB chosen by itself (with a note) and read back');
    const sa = Uint16Array.from(pic(6 * 3 * 2, 65535, 9)), fb = await writeFlatPsd({ width: 6, height: 3, mode: 'gray', bits: 16, samples: sa, alpha: true, psb: true });
    const rb = await readPsdComposite(fb), read = async (a, n) => fb.subarray(a, a + n), hdr = P().parseHeader(fb.subarray(0, 26));
    const info = await P().readLayerInfo(read, fb.length, hdr, (await P().locate(read, fb.length, hdr)).layers);
    t.ok(rb.psb && rb.alpha && same(rb.samples, sa) && info.mergedAlpha && info.records.length === 1, 'PSB with a 16-bit transparent layer (8-byte lengths) read by both readers');
  }
  // 4. writer refusals
  t.ok(await refused(() => writeFlatPsd({ width: 2, height: 2, mode: 'lab', samples: new Uint8Array(12) })), 'unknown colour mode refused (friendly)');
  t.ok(await refused(() => writeFlatPsd({ width: 2, height: 2, mode: 'rgb', bits: 32, samples: new Uint8Array(12) })), '32 bits refused (friendly)');
  t.ok(await refused(() => writeFlatPsd({ width: 2, height: 2, mode: 'rgb', samples: new Uint8Array(11) })), 'short samples refused (friendly)');
  t.ok(await refused(() => writeFlatPsd({ width: 300001, height: 1, mode: 'gray', samples: new Uint8Array(300001) })), 'over 300,000 pixels refused (friendly)');

  // 5. the composite reader on files built here
  {
    const W = 7, H = 5, n = W * H;
    const f32 = Array.from({ length: n * 3 }, (_, i) => Math.sin(i) * 2), planes = Array.from({ length: 3 }, (_, c) => { const o = new Uint8Array(n * 4), v = new DataView(o.buffer); for (let i = 0; i < n; i++) v.setFloat32(i * 4, f32[i * 3 + c], false); return o; });
    const r = await readPsdComposite(buildPsd({ width: W, height: H, depth: 32, mode: 3, planes }));
    t.ok(r.depth === 32 && r.samples instanceof Float32Array && same(r.samples, Float32Array.from(f32)), '32-bit float RGB composite');
    const lab = Uint8Array.from(pic(n * 3, 255, 3)), rl = await readPsdComposite(buildPsd({ width: W, height: H, depth: 8, mode: 9, planes: planesOf(lab, 3, n, 1), comp: 1 }));
    t.ok(rl.mode === 'lab' && same(rl.samples, lab), 'Lab 8-bit (PackBits) as stored');
    const pal = Uint8Array.from({ length: 768 }, (_, i) => (i * 7) & 255), ix = Uint8Array.from(pic(n, 255, 4));
    const ri = await readPsdComposite(buildPsd({ width: W, height: H, depth: 8, mode: 2, planes: [ix], colorMode: pal }));
    t.ok(ri.mode === 'indexed' && same(ri.samples, ix) && same(ri.palette, pal), 'indexed: indices and the 256-colour table');
    const bits = Uint8Array.from(pic(n, 1, 5)), packed = new Uint8Array(Math.ceil(W / 8) * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bits[y * W + x]) packed[y * Math.ceil(W / 8) + (x >> 3)] |= 0x80 >> (x & 7);
    const rbm = await readPsdComposite(buildPsd({ width: W, height: H, depth: 1, mode: 0, planes: [packed], comp: 1 }));
    t.ok(rbm.mode === 'bitmap' && same(rbm.samples, bits.map(b => b ? 0 : 255)), 'bitmap: 1 = black, given as 0 / 255');
    const rd = await readPsdComposite(buildPsd({ width: W, height: H, depth: 8, mode: 8, planes: [ix], colorMode: [1, 2, 3, 4] }));
    t.ok(rd.mode === 'duotone' && same(rd.samples, ix) && rd.warnings.length === 1, 'duotone: the gray base with a note');
    const two = Uint16Array.from(pic(n * 2, 65535, 6)), rm = await readPsdComposite(buildPsd({ width: W, height: H, depth: 16, mode: 7, planes: planesOf(two, 2, n, 2) }));
    t.ok(rm.mode === 'multichannel' && rm.channels === 2 && same(rm.samples, two), 'multichannel 16-bit: every channel');
    const rgbs = Uint8Array.from(pic(n * 4, 255, 7)), spot = buildPsd({ width: W, height: H, depth: 8, mode: 3, planes: planesOf(rgbs, 4, n, 1), comp: 1 });
    const rs = await readPsdComposite(spot);
    t.ok(!rs.alpha && rs.channels === 3 && rs.extraChannels === 1 && same(rs.samples, Uint8Array.from({ length: n * 3 }, (_, i) => rgbs[(i / 3 | 0) * 4 + i % 3])) && rs.warnings.length === 1,
      'RGB with an extra channel and no layers: the extra channel is not transparency, left out with a note');
    // 16-bit file from Photoshop: empty layer info, the layers (count -2) in an Lr16 block after the global mask info
    const lr16 = cat(be(0, 4), be(0, 4), str('8BIM'), str('Lr16'), be(4, 4), [0xff, 0xfe, 0, 0]);
    const s16 = Uint16Array.from(pic(n * 4, 65535, 8)), r16 = await readPsdComposite(buildPsd({ width: W, height: H, depth: 16, mode: 3, planes: planesOf(s16, 4, n, 2), layers: lr16 }));
    t.ok(r16.alpha && r16.channels === 4 && same(r16.samples, s16), 'transparency flagged in an Lr16 block (16-bit Photoshop files)');
    const icc2 = Uint8Array.of(1, 2, 3), resol = cat(be(150 * 65536, 4), be(1, 2), be(1, 2), be(150 * 65536, 4), be(1, 2), be(1, 2));
    const rr = await readPsdComposite(new Blob([buildPsd({ width: W, height: H, depth: 8, mode: 1, planes: [ix], resources: [[1005, resol], [1039, icc2]] })]));
    t.ok(same(rr.icc, icc2) && rr.resolution.x === 150 && same(rr.samples, ix), 'profile and resolution resources; a Blob is read too');
  }
  // 6. damage and refusals
  {
    const W = 40, H = 30, s = Uint8Array.from(pic(W * H * 3, 255, 9)), f = await writeFlatPsd({ width: W, height: H, mode: 'rgb', samples: s });
    let raw = 0, warned = 0;
    for (let k = 1; k < 30; k++) { try { const r = await readPsdComposite(f.subarray(0, Math.floor(f.length * (0.6 + k * 0.0133)))); if (r.warnings.length) warned++; } catch (e) { if (!e.friendly) raw++; } }
    let seed = 5;
    for (let k = 0; k < 80; k++) { const m = f.slice(); for (let j = 0; j < 3; j++) { seed = (seed * 1103515245 + 12345) >>> 0; m[seed % m.length] ^= 1 + (seed >>> 24) % 255; } try { await readPsdComposite(m); } catch (e) { if (!e.friendly) raw++; } }
    t.ok(raw === 0 && warned > 10, 'cut and damaged files: no raw errors, missing rows reported as a warning');
    const zip = buildPsd({ width: 2, height: 2, depth: 16, mode: 1, planes: [new Uint8Array(8)], comp: 2 });
    const e1 = await readPsdComposite(zip).catch(e => e);
    t.ok(e1.friendly && e1.code === 'unsupported', 'ZIP-compressed merged picture: friendly unsupported');
    t.ok(await refused(() => readPsdComposite(str('not a photoshop file at all, sorry'))), 'not a PSD: friendly error');
    const e2 = await readPsdComposite(f, { maxPixels: 100 }).catch(e => e);
    t.ok(e2.friendly && e2.code === 'too-big', 'over the pixel budget: friendly too-big');
  }
  { // a Blob (a File): the rows come through a window, not one read per row, and a huge file is never read whole
    class Counted extends Blob {
      constructor(start, size = start.length) { super([]); this.start = start; this.claimed = size; this.read = 0; this.calls = 0; }
      get size() { return this.claimed; }
      slice(a = 0, b = this.claimed) { a = Math.max(0, a); b = Math.min(this.claimed, b); this.read += Math.max(0, b - a); this.calls++; const real = this.start.subarray(Math.min(a, this.start.length), Math.min(b, this.start.length)); if (b - a - real.length > 1 << 26) throw Error('more than 64 MB read at once'); return new Blob([real, new Uint8Array(Math.max(0, b - a - real.length))]); }
      arrayBuffer() { throw Error('the whole file was read'); }
    }
    const W = 120, H = 90;
    for (const bits of [8, 16]) {
      const s = (bits === 8 ? Uint8Array : Uint16Array).from(pic(W * H * 4, bits === 8 ? 255 : 65535, 30 + bits)), f = await writeFlatPsd({ width: W, height: H, mode: 'rgb', bits, samples: s, alpha: true });
      const blob = new Counted(f), r = await readPsdComposite(blob);
      t.ok(same(r.samples, s) && r.alpha && blob.calls < 40, `${bits}-bit RGBA from a Blob: ${blob.calls} reads for ${H * 4} rows`);
    }
    const tooBig = new Counted(buildPsd({ width: 30000, height: 30000, depth: 8, mode: 3, planes: [new Uint8Array(4), new Uint8Array(4), new Uint8Array(4)] }), 5e9);
    const e3 = await readPsdComposite(tooBig).catch(e => e);
    t.ok(e3.friendly && e3.code === 'too-big' && tooBig.read < 65536, `a "5 GB" 30000 x 30000 file refused as too big after reading ${tooBig.read} bytes`);
  }
}
