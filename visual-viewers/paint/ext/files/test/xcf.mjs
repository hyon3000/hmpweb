// GIMP XCF save (checklist 213). io/xcf.mjs writeXcf -> readXcf round trip of everything the io contract has (all blends,
// masks enabled / disabled / larger / smaller / beside the layer / with a background, nested and sibling folders and back to
// the top level, Unicode and empty names, negative offsets, 1x1, transparent and empty layers, 130x70 and 200x130 (partial tiles,
// GIMP's empty levels), exact pixels, resolution) plus the extras (locks, clipping groups, active layer, 64-bit offsets).
// An independent walker written here checks the file as GIMP reads it: pointers, GIMP's property order and sizes, the tree
// with its item paths, the tile tables, and decodes every tile itself. Then Cancel, progress, big and many-layer pictures, and
// the feature files.xcf through a headless Paint window (paint.files.encode / decode, notes, Save as list, canvas, Cancel).
// xcfCases() and gimpExpect() are shared with test-paint-e-gimp.py (GIMP opens the same files).
import { writeXcf, readXcf, XCF_MODE_OF } from '../../../io/xcf.mjs?v=0';
import { BLENDS, flattenJS } from '../../../io/blend.mjs?v=0';
import { createLayer } from '../../../paint-doc.mjs?v=0';
import { saveFormats } from '../../../paint-files.mjs?v=0';
import { makeSample, pixels } from '../../../../../tests/paint-io-sample.mjs?v=0';
import { headlessApp, apiOf } from '../../colour/test/kit.mjs?v=0';
import xcfFeature from '../xcf-save.mjs?v=0';

/* ---------------- cases (also opened by GIMP in test-paint-e-gimp.py) ---------------- */
const hash = (x, y, k) => { let h = (x * 374761393 + y * 668265263 + k * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; };
const sq = (name, x, y, w, h, rgb, extra = {}) => ({ name, x, y, width: w, height: h, data: pixels(w, h, (i, j) => [rgb[0], rgb[1], rgb[2], 255 - ((i + j) % 3) * 40]), opacity: 1, visible: true, blend: 'normal', ...extra });
const solid = (name, x, y, w, h, f, extra = {}) => ({ name, x, y, width: w, height: h, data: pixels(w, h, f), opacity: 1, visible: true, blend: 'normal', ...extra });
const mk = (x, y, w, h, f, extra = {}) => ({ x, y, width: w, height: h, data: Uint8Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))), enabled: true, ...extra });

export function xcfCases() {
  const cases = [{ name: 'sample', doc: makeSample() }];
  cases.push({ name: 'groups', doc: { width: 64, height: 48, resolution: 72, layers: [
    sq('Bottom', 0, 0, 64, 48, [200, 200, 200]),
    sq('A one', 2, 2, 10, 10, [255, 0, 0], { group: ['A'] }),
    sq('A B one', 6, 6, 12, 8, [0, 255, 0], { group: ['A', 'B'], blend: 'multiply' }),
    sq('A B two', 10, 4, 8, 12, [0, 0, 255], { group: ['A', 'B'], opacity: 0.5 }),
    sq('A C one', 20, 3, 9, 9, [255, 255, 0], { group: ['A', 'C'], blend: 'screen' }),
    sq('A two', 30, 2, 7, 7, [0, 255, 255], { group: ['A'] }),
    sq('Middle', 25, 20, 14, 10, [255, 0, 255]),
    sq('D one', 40, 25, 10, 10, [128, 64, 0], { group: ['D'] }),
    sq('D E F deep', 44, 30, 18, 16, [0, 128, 64], { group: ['D', 'E', 'F'], blend: 'overlay' }),
    sq('A again', 3, 30, 12, 12, [64, 0, 128], { group: ['A'] }),
    sq('Top', -5, 40, 20, 12, [10, 20, 30], { opacity: 0.75 }),
  ] } });
  cases.push({ name: 'masks', doc: { width: 48, height: 40, resolution: 300, layers: [
    sq('Ground', 0, 0, 48, 40, [90, 90, 90]),
    { ...sq('Larger mask', 4, 4, 10, 8, [255, 60, 0]), mask: mk(1, 1, 16, 14, (x, y) => (x * 16 + y * 5) & 255) },
    { ...sq('Smaller mask', 16, 2, 20, 16, [0, 160, 255]), mask: mk(22, 6, 8, 6, (x) => 120 + x * 10) },
    { ...sq('Shifted, off', -3, -2, 12, 12, [0, 200, 0]), mask: mk(3, 1, 12, 12, (x) => x * 20, { enabled: false }) },
    { ...sq('Background 255', 20, 22, 14, 10, [255, 255, 0]), mask: mk(24, 24, 6, 4, () => 30, { background: 255 }) },
    { ...sq('Mask elsewhere', 36, 28, 8, 8, [255, 0, 255]), mask: mk(0, 0, 4, 4, () => 255) },
    { ...sq('Same box', 2, 26, 10, 10, [0, 0, 0]), mask: mk(2, 26, 10, 10, (x, y) => (x + y) * 12) },
  ] } });
  cases.push({ name: 'sizes', doc: { width: 150, height: 100, layers: [
    solid('Wide 200x130', -30, -20, 200, 130, (x, y) => [x & 255, y, 128, (x + y) % 2 ? 255 : 128], { opacity: 0.5 }),
    solid('Noise 130x70', 7, 9, 130, 70, (x, y) => { const h = hash(x, y, 1); return x < 40 ? [h & 255, (h >> 8) & 255, (h >> 16) & 255, (h >>> 24) | 1] : y < 30 ? [10, 20, 30, 255] : [(x * 2) & 255, (y * 3) & 255, (x ^ y) & 255, 255 - x]; }),
    solid('One pixel', 149, 99, 1, 1, () => [1, 2, 3, 4]),
    solid('Clear', 10, 10, 20, 20, () => [0, 0, 0, 0]),
    { name: 'Empty', x: 5, y: 6, width: 0, height: 0, data: new Uint8ClampedArray(0), opacity: 1, visible: true, blend: 'normal' },
    solid('Far away', -500, 300, 16, 16, (x, y) => [x * 16, y * 16, 0, 255]),
  ] } });
  cases.push({ name: 'props', doc: { width: 32, height: 32, resolution: 96, active: 2, layers: [
    sq('Opacity 0', 0, 0, 8, 8, [255, 0, 0], { opacity: 0 }),
    sq('Opacity third', 8, 0, 8, 8, [0, 255, 0], { opacity: 1 / 3 }),
    sq('🎨 Paint 레이어', 16, 0, 8, 8, [0, 0, 255], { opacity: 0.25 }),
    sq('', 24, 0, 8, 8, [9, 9, 9]),
    sq('Long ' + 'x'.repeat(300), 0, 8, 8, 8, [1, 2, 3]),
    sq('Locked', 8, 8, 8, 8, [50, 50, 50], { locked: true }),
    sq('Alpha locked', 16, 8, 8, 8, [60, 60, 60], { lockAlpha: true }),
    sq('Pixels locked', 24, 8, 8, 8, [70, 70, 70], { lockPixels: true }),
    sq('Position locked', 0, 16, 8, 8, [80, 80, 80], { lockPosition: true }),
    sq('שכבה hidden', 8, 16, 8, 8, [90, 90, 90], { visible: false }),
  ] } });
  const disc = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r ? [30, 90, 200, 255] : [0, 0, 0, 0];
  cases.push({ name: 'clip', doc: { width: 48, height: 32, layers: [
    solid('Paper', 0, 0, 48, 32, (x, y) => [240, 235 - y, 220, 255]),
    solid('Base', 4, 4, 20, 20, disc(10, 10, 9)),
    solid('Clipped stripes', 0, 0, 48, 32, (x) => (x >> 2) % 2 ? [255, 200, 0, 255] : [0, 0, 0, 0], { clip: true }),
    { ...solid('Clipped, masked', 10, 8, 20, 12, () => [200, 0, 80, 255], { clip: true, opacity: 0.6 }), mask: mk(10, 8, 20, 12, (x) => x * 12) },
    solid('Hidden base', 28, 4, 16, 12, () => [0, 0, 0, 255], { visible: false }),
    solid('Clipped to hidden', 26, 2, 20, 16, () => [255, 0, 0, 255], { clip: true }),
    solid('Multiply base', 28, 18, 18, 12, (x, y) => [255, 128 + x * 4, 64, 255], { blend: 'multiply', opacity: 0.7, group: ['Folder'] }),
    solid('Clipped to multiply', 24, 16, 12, 16, () => [0, 120, 255, 255], { clip: true }),
    solid('After', 0, 26, 10, 6, () => [0, 0, 0, 255], { group: ['Folder'] }),
  ] } });
  cases.push({ name: 'wide', doc: makeSample(), opts: { wide: true } });
  return cases;
}

/* ---------------- what GIMP must see (an independent model of the file, top first, a group before its children) ---------------- */
export const GIMP_MODE = { normal: 28, multiply: 30, screen: 31, overlay: 23, darken: 35, lighten: 36, 'color-dodge': 42, 'color-burn': 43, 'hard-light': 44, 'soft-light': 45, difference: 32, exclusion: 52, hue: 24, saturation: 25, color: 26, luminosity: 27 };
const cleanName = (s, dflt) => String(s ?? '').replace(/\0/g, '') || dflt;
const boxOf = (L) => { const w = Math.round(L.width) || 0, h = Math.round(L.height) || 0; return w > 0 && h > 0 ? { x: L.x, y: L.y, w, h } : { x: L.x, y: L.y, w: 1, h: 1 }; };
/** The mask GIMP gets: the layer's box; outside the mask's own box its background (0 when it has none). */
export function maskInBox(m, L) {
  const b = boxOf(L), out = new Uint8Array(b.w * b.h);
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) { const X = b.x + x - m.x, Y = b.y + y - m.y; out[y * b.w + x] = X >= 0 && Y >= 0 && X < m.width && Y < m.height ? m.data[Y * m.width + X] : (m.background ?? 0); }
  return out;
}
/** { items: [{ kind, name, depth, visible, opacity (0..100), mode, composite, x, y, w, h, lockContent, lockPosition, lockAlpha,
 *  mask: { enabled, data } | null, layer: index | -1 }], active: name, activeLayer: index, resolution } */
export function gimpExpect(doc) {
  const Ls = doc.layers, info = [];
  let cur = -1;
  for (let i = 0; i < Ls.length; i++) {
    const L = Ls[i];
    if (L.clip && cur >= 0) { info.push({ folders: info[cur].folders, base: cur, role: 'clipped' }); continue; }
    const folders = Array.isArray(L.group) ? L.group.map(String) : [];
    if (Ls[i + 1]?.clip) { cur = i; info.push({ folders, base: i, role: 'base' }); } else { cur = -1; info.push({ folders, base: -1, role: 'plain' }); }
  }
  const items = [], stack = [];
  for (let i = Ls.length - 1; i >= 0; i--) {
    const L = Ls[i], f = info[i], keys = f.folders.map(n => 'f:' + n), names = [...f.folders];
    if (f.role !== 'plain') { keys.push('c:' + f.base); names.push(cleanName(Ls[f.base].name, 'Layer') + ' (clipping)'); }
    let c = 0; while (c < stack.length && c < keys.length && stack[c].key === keys[c]) c++;
    stack.length = c;
    for (let k = c; k < keys.length; k++) {
      const clipGroup = keys[k].startsWith('c:'), B = clipGroup ? Ls[f.base] : null;
      const g = { kind: 'group', name: cleanName(names[k], 'Group'), depth: k, visible: !B || B.visible !== false, opacity: B ? (B.opacity ?? 1) * 100 : 100, mode: B ? GIMP_MODE[B.blend] || 28 : 61, composite: B ? 1 : 0,
        x: 0, y: 0, w: 0, h: 0, box: null, lockContent: false, lockPosition: false, lockAlpha: false, mask: null, layer: -1 };
      items.push(g); stack.push({ key: keys[k], item: g });
    }
    const b = boxOf(L), own = f.role !== 'base';
    items.push({ kind: 'layer', name: cleanName(L.name, 'Layer'), depth: keys.length, visible: !own || L.visible !== false, opacity: own ? (L.opacity ?? 1) * 100 : 100,
      mode: f.role === 'plain' ? GIMP_MODE[L.blend] || 28 : 28, composite: f.role === 'clipped' ? 2 : 1, x: b.x, y: b.y, w: b.w, h: b.h,
      lockContent: !!(L.locked || L.lockPixels), lockPosition: !!(L.locked || L.lockPosition), lockAlpha: !!L.lockAlpha,
      mask: L.mask ? { enabled: L.mask.enabled !== false, data: maskInBox(L.mask, L) } : null, layer: i });
    for (const s of stack) { const q = s.item.box; s.item.box = q ? { x0: Math.min(q.x0, b.x), y0: Math.min(q.y0, b.y), x1: Math.max(q.x1, b.x + b.w), y1: Math.max(q.y1, b.y + b.h) } : { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }; }
  }
  for (const it of items) { if (it.box) Object.assign(it, { x: it.box.x0, y: it.box.y0, w: it.box.x1 - it.box.x0, h: it.box.y1 - it.box.y0 }); delete it.box; }
  const activeLayer = Number.isInteger(doc.active) ? doc.active : Ls.length - 1;
  const res = doc.resolution > 0 ? Math.max(0.005, Math.min(1048576, doc.resolution)) : 72;
  return { items, active: cleanName(Ls[activeLayer].name, 'Layer'), activeLayer, resolution: res };
}
/** The picture as Paint shows it (clipped layers drawn source-atop on their base, then mixed with the base's mode and opacity;
 *  masks with their background), from blend.mjs flattenJS: what GIMP's flattened picture should look like. */
export function paintFlat(doc) {
  const W = doc.width, H = doc.height, out = [];
  const boxMask = (L) => L.mask ? { x: L.x, y: L.y, width: boxOf(L).w, height: boxOf(L).h, data: maskInBox(L.mask, L), enabled: L.mask.enabled !== false } : undefined;
  for (let i = 0; i < doc.layers.length; i++) {
    const L = doc.layers[i];
    if (!(L.width > 0 && L.height > 0)) continue;
    if (!doc.layers[i + 1]?.clip) { out.push({ ...L, mask: boxMask(L) }); continue; }
    // a clipping run: base (opacity 1, its mask) then the clipped layers source-atop, premultiplied, in document pixels
    const g = new Float32Array(W * H * 4), put = (M, atop) => {
      if (M.visible === false || !(M.width > 0)) return;
      const mm = boxMask(M), op = atop ? M.opacity ?? 1 : 1;
      for (let y = Math.max(0, M.y); y < Math.min(H, M.y + M.height); y++) for (let x = Math.max(0, M.x); x < Math.min(W, M.x + M.width); x++) {
        const s = ((y - M.y) * M.width + (x - M.x)) * 4, d = (y * W + x) * 4;
        let a = M.data[s + 3] / 255 * op; if (mm && mm.enabled) a *= mm.data[(y - M.y) * M.width + (x - M.x)] / 255;
        const ab = g[d + 3];
        for (let k = 0; k < 3; k++) g[d + k] = atop ? M.data[s + k] / 255 * a * ab + g[d + k] * (1 - a) : M.data[s + k] / 255 * a + g[d + k] * (1 - a);
        if (!atop) g[d + 3] = a + ab * (1 - a);
      }
    };
    put(L, false);
    let j = i + 1; for (; j < doc.layers.length && doc.layers[j].clip; j++) put(doc.layers[j], true);
    const data = new Uint8ClampedArray(W * H * 4);
    for (let p = 0; p < W * H; p++) { const a = g[p * 4 + 3]; if (a > 0) { for (let k = 0; k < 3; k++) data[p * 4 + k] = Math.round(g[p * 4 + k] / a * 255); data[p * 4 + 3] = Math.round(a * 255); } }
    out.push({ name: L.name, x: 0, y: 0, width: W, height: H, data, opacity: L.opacity ?? 1, visible: L.visible !== false, blend: L.blend });
    i = j - 1;
  }
  return flattenJS({ width: W, height: H, layers: out });
}

/* ---------------- an independent XCF walker: the file as GIMP 2.10 reads it ---------------- */
const LAYER_ORDER = [29, 30, 2, 6, 33, 8, 9, 34, 28, 10, 32, 11, 12, 13, 15, 7, 37, 36, 35, 31, 0];   // xcf_save_layer_props
const MASK_ORDER = [6, 33, 8, 9, 34, 28, 32, 14, 16, 38, 0];   // xcf_save_channel_props
const NEEDED = [6, 33, 8, 9, 34, 28, 10, 32, 11, 12, 13, 15, 7, 37, 36, 35, 0];
const SIZE = { 0: 0, 2: 0, 6: 4, 7: 4, 8: 4, 9: 4, 10: 4, 11: 4, 12: 4, 13: 4, 14: 4, 15: 8, 16: 3, 17: 1, 19: 8, 22: 4, 28: 4, 29: 0, 31: 4, 32: 4, 33: 4, 34: 4, 35: 4, 36: 4, 37: 4, 38: 12 };
const levelsOf = (s) => { let n = 1; while (s > 64) { s = Math.floor(s / 2); n++; } return n; };
function rleDecode(b, at, n, bpp) {   // one tile: returns { data, used }
  const out = new Uint8Array(n * bpp); let i = at;
  for (let c = 0; c < bpp; c++) for (let o = 0; o < n;) {
    const v = b[i++];
    if (v < 128) { let len = v + 1; if (v === 127) { len = (b[i] << 8) | b[i + 1]; i += 2; } const x = b[i++]; if (o + len > n) throw Error('run too long'); for (let k = 0; k < len; k++) out[(o + k) * bpp + c] = x; o += len; }
    else { let len = 256 - v; if (v === 128) { len = (b[i] << 8) | b[i + 1]; i += 2; } if (o + len > n || i + len > b.length) throw Error('literal too long'); for (let k = 0; k < len; k++) out[(o + k) * bpp + c] = b[i + k]; i += len; o += len; }
  }
  return { data: out, used: i - at };
}
export function walkXcf(bytes, { decode = true } = {}) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), bad = [], td = new TextDecoder('utf-8', { fatal: true });
  const magic = String.fromCharCode(...bytes.subarray(0, 14));
  if (!/^gimp xcf v\d{3}\0$/.test(magic)) return { bad: ['magic ' + JSON.stringify(magic)] };
  const version = +magic.slice(10, 13), ps = version >= 11 ? 8 : 4;
  let pos = 14;
  const u32 = () => { const x = v.getUint32(pos); pos += 4; return x; };
  const i32 = (at) => v.getInt32(at);
  const ptr = () => { const x = ps === 8 ? Number(v.getBigUint64(pos)) : v.getUint32(pos); pos += ps; return x; };
  const str = () => { const n = u32(); if (!n) return ''; if (bytes[pos + n - 1] !== 0) bad.push('a string without its closing zero'); const s = td.decode(bytes.subarray(pos, pos + n - 1)); pos += n; return s; };
  const props = (order, what) => {
    const out = [];
    for (;;) {
      const type = u32(), n = u32();
      if (SIZE[type] !== undefined && SIZE[type] !== n) bad.push(`${what}: property ${type} has ${n} bytes, GIMP reads ${SIZE[type]}`);
      if (type === 30 && n % 4) bad.push(`${what}: item path of ${n} bytes`);
      out.push({ type, n, at: pos }); pos += n;
      if (type === 0) break;
      if (out.length > 64) { bad.push(what + ': endless properties'); break; }
    }
    if (order) { const idx = out.map(p => order.indexOf(p.type)); if (idx.some(k => k < 0) || idx.some((k, j) => j && k <= idx[j - 1])) bad.push(`${what}: property order ${out.map(p => p.type).join(',')} is not GIMP's`); }
    return out;
  };
  const fwd = (p, what) => { if (!(p >= pos && p < bytes.length)) bad.push(`${what}: pointer ${p} does not point forward inside the file (at ${pos})`); };
  const W = u32(), H = u32(), base = u32(), precision = version >= 4 ? u32() : 0;
  const image = props(null, 'image');
  const layerPtrs = []; for (let p; (p = ptr());) layerPtrs.push(p);
  const channelPtrs = []; for (let p; (p = ptr());) channelPtrs.push(p);
  const hier = (w, h, bpp, what) => {
    const hw = u32(), hh = u32(), hb = u32();
    if (hw !== w || hh !== h || hb !== bpp) bad.push(`${what}: hierarchy ${hw}x${hh}x${hb}, want ${w}x${h}x${bpp}`);
    const lv = []; for (let p; (p = ptr());) lv.push(p);
    const want = Math.max(levelsOf(w), levelsOf(h));
    if (lv.length !== want) bad.push(`${what}: ${lv.length} levels, GIMP writes ${want}`);
    fwd(lv[0], what + ' level'); pos = lv[0];
    const lw = u32(), lh = u32(); if (lw !== w || lh !== h) bad.push(`${what}: level ${lw}x${lh}`);
    const tiles = []; for (let p; (p = ptr());) tiles.push(p);
    const tx = Math.ceil(w / 64), ty = Math.ceil(h / 64);
    if (tiles.length !== tx * ty) bad.push(`${what}: ${tiles.length} tiles, want ${tx * ty}`);
    if (tiles[0] !== pos) bad.push(`${what}: the tiles do not follow their table`);
    const data = decode ? new Uint8Array(w * h * bpp) : null; let end = tiles[0];
    for (let t = 0; t < tiles.length; t++) {
      const tw = Math.min(64, w - (t % tx) * 64), th = Math.min(64, h - Math.floor(t / tx) * 64);
      if (tiles[t] !== end) bad.push(`${what}: tile ${t} is not right after the one before`);
      if (!decode) { end = tiles[t + 1] ?? end; continue; }
      let r; try { r = rleDecode(bytes, tiles[t], tw * th, bpp); } catch (e) { bad.push(`${what}: tile ${t}: ${e.message}`); return null; }
      if (r.used > 64 * 64 * bpp * 1.5) bad.push(`${what}: tile ${t} has ${r.used} bytes, more than GIMP reads`);
      for (let y = 0; y < th; y++) data.set(r.data.subarray(y * tw * bpp, (y + 1) * tw * bpp), ((Math.floor(t / tx) * 64 + y) * w + (t % tx) * 64) * bpp);
      end = tiles[t] + r.used;
    }
    pos = end;
    let dw = w, dh = h;
    for (let k = 1; k < lv.length; k++) {
      if (decode && lv[k] !== pos) bad.push(`${what}: empty level ${k} is not where GIMP puts it`);
      pos = lv[k]; dw = Math.floor(dw / 2); dh = Math.floor(dh / 2);
      const a = u32(), b2 = u32(), z = u32();
      if (a !== dw || b2 !== dh || z !== 0) bad.push(`${what}: empty level ${k} is ${a}x${b2} (${z}), want ${dw}x${dh} (0)`);
    }
    return { levels: lv.length, tiles: tiles.length, data, end: pos };
  };
  const items = [];
  for (const lp of layerPtrs) {
    fwd(lp, 'layer'); pos = lp;
    const w = u32(), h = u32(), type = u32(), name = str(), pr = props(LAYER_ORDER, 'layer ' + name), hp = ptr(), mp = ptr();
    const has = (t) => pr.find(p => p.type === t), it = { name, w, h, type, props: pr, has, group: !!has(29) };
    for (const t of NEEDED) if (!has(t)) bad.push(`layer ${name}: property ${t} missing`);
    if (has(29) && !has(31)) bad.push(`group ${name}: no group flags`);
    it.u32 = (t) => { const p = has(t); return p ? v.getUint32(p.at) : undefined; };
    it.i32 = (t) => { const p = has(t); return p ? i32(p.at) : undefined; };
    it.f32 = (t) => { const p = has(t); return p ? v.getFloat32(p.at) : undefined; };
    it.offsets = has(15) ? [i32(has(15).at), i32(has(15).at + 4)] : null;
    it.path = has(30) ? Array.from({ length: has(30).n / 4 }, (_, k) => v.getUint32(has(30).at + k * 4)) : null;
    fwd(hp, 'layer ' + name); pos = hp; it.hier = hier(w, h, 4, 'layer ' + name);
    if (mp) {
      fwd(mp, 'mask of ' + name); pos = mp;
      const mw = u32(), mh = u32(), mname = str(), mpr = props(MASK_ORDER, 'mask ' + mname), mhp = ptr();
      if (mw !== w || mh !== h) bad.push(`mask of ${name} is ${mw}x${mh}, the layer ${w}x${h}`);
      fwd(mhp, 'mask hierarchy of ' + name); pos = mhp;
      it.mask = { name: mname, props: mpr, hier: hier(mw, mh, 1, 'mask of ' + name) };
    }
    items.push(it);
  }
  return { bad, version, ps, W, H, base, precision, image, items, channels: channelPtrs.length, size: bytes.length };
}

/* ---------------- helpers ---------------- */
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const f6 = (x) => Math.round(Math.fround(Math.max(0, Math.min(1, x))) * 1e6) / 1e6;
// readXcf's view of a written document, worked out from the document alone (cases without clipping)
function expectRead(doc) {
  return doc.layers.map((L) => {
    const b = boxOf(L), empty = !(Math.round(L.width) > 0 && Math.round(L.height) > 0);
    const o = { name: cleanName(L.name, 'Layer'), x: b.x, y: b.y, width: b.w, height: b.h, opacity: f6(L.opacity ?? 1), visible: L.visible !== false, blend: BLENDS.includes(L.blend) ? L.blend : 'normal' };
    if (L.group?.length) o.group = L.group;
    if (L.locked || L.lockPixels) o.locked = true;
    o.data = empty ? new Uint8ClampedArray(4) : L.data;
    if (L.mask) o.mask = { x: b.x, y: b.y, width: b.w, height: b.h, data: maskInBox(L.mask, L), enabled: L.mask.enabled !== false };
    return o;
  });
}
function compareDocs(got, want) {   // [differences]
  const out = [];
  if (got.length !== want.length) return ['layer count ' + got.length + ' != ' + want.length];
  want.forEach((w, i) => {
    const g = got[i], tag = `layer ${i} (${w.name.slice(0, 20)})`;
    for (const k of ['name', 'x', 'y', 'width', 'height', 'opacity', 'visible', 'blend']) if (g[k] !== w[k]) out.push(`${tag} ${k}: ${g[k]} != ${w[k]}`);
    if (JSON.stringify(g.group || []) !== JSON.stringify(w.group || [])) out.push(`${tag} group: ${JSON.stringify(g.group)} != ${JSON.stringify(w.group)}`);
    if (!!g.locked !== !!w.locked) out.push(`${tag} locked`);
    if (!same(g.data, w.data)) out.push(`${tag} pixels differ`);
    if (!!g.mask !== !!w.mask) out.push(`${tag} mask presence`);
    else if (w.mask) {
      for (const k of ['x', 'y', 'width', 'height', 'enabled']) if (g.mask[k] !== w.mask[k]) out.push(`${tag} mask ${k}: ${g.mask[k]} != ${w.mask[k]}`);
      if (!same(g.mask.data, w.mask.data)) out.push(`${tag} mask pixels differ`);
    }
  });
  return out;
}
// the walker's tree against gimpExpect: names, depth, kinds, properties, item paths, pixels, masks
function compareTree(walk, doc) {
  const want = gimpExpect(doc).items, out = [], counters = [];
  if (walk.items.length !== want.length) return [`${walk.items.length} items, want ${want.length}`];
  walk.items.forEach((it, k) => {
    const w = want[k], tag = `item ${k} (${w.name.slice(0, 20)})`;
    if (it.name !== w.name) out.push(`${tag} name ${it.name}`);
    if (it.group !== (w.kind === 'group')) out.push(`${tag} kind`);
    const depth = it.path ? it.path.length - 1 : 0;
    if (depth !== w.depth) out.push(`${tag} depth ${depth} != ${w.depth}`);
    counters.length = w.depth + 1; const idx = counters[w.depth] = (counters[w.depth] ?? -1) + 1;
    if (it.path && it.path.at(-1) !== idx) out.push(`${tag} item path ${it.path}`);
    if (Math.abs(it.f32(33) * 100 - w.opacity) > 1e-4 || it.u32(6) !== Math.floor(w.opacity / 100 * 255.999)) out.push(`${tag} opacity ${it.f32(33)} / ${it.u32(6)}`);
    if (it.u32(8) !== (w.visible ? 1 : 0)) out.push(`${tag} visible`);
    if (it.u32(7) !== w.mode) out.push(`${tag} mode ${it.u32(7)} != ${w.mode}`);
    if (it.i32(35) !== (w.composite === 0 ? -1 : w.composite)) out.push(`${tag} composite ${it.i32(35)}`);
    if (it.i32(36) !== 2) out.push(`${tag} composite space ${it.i32(36)}`);
    if (JSON.stringify(it.offsets) !== JSON.stringify([w.x, w.y]) || it.w !== w.w || it.h !== w.h) out.push(`${tag} box ${it.offsets} ${it.w}x${it.h} != ${w.x},${w.y} ${w.w}x${w.h}`);
    if (it.u32(28) !== +w.lockContent || it.u32(32) !== +w.lockPosition || it.u32(10) !== +w.lockAlpha) out.push(`${tag} locks`);
    if (!!it.mask !== !!w.mask || it.u32(11) !== (w.mask?.enabled ? 1 : 0)) out.push(`${tag} mask / apply mask`);
    if (w.layer >= 0 && it.hier?.data) {
      const L = doc.layers[w.layer], want4 = Math.round(L.width) > 0 && Math.round(L.height) > 0 ? L.data : new Uint8ClampedArray(4);
      if (!same(it.hier.data, want4)) out.push(`${tag} decoded pixels differ`);
    }
    if (w.kind === 'group' && it.hier?.data && it.hier.data.some(x => x)) out.push(`${tag} group pixels are not transparent`);
    if (w.mask && it.mask?.hier?.data && !same(it.mask.hier.data, w.mask.data)) out.push(`${tag} decoded mask differs`);
  });
  return out;
}
const sentence = (s) => typeof s === 'string' && /^[A-Z].*\.$/.test(s) && !/\.\s/.test(s.slice(0, -1));

/* ---------------- the test ---------------- */
export default async function (t) {
  // ---- mode table
  t.eq(Object.keys(XCF_MODE_OF).sort(), [...BLENDS].sort(), 'every Paint blend has a GIMP mode');
  t.eq(Object.fromEntries(BLENDS.map(b => [b, XCF_MODE_OF[b][0]])), GIMP_MODE, 'blend -> GIMP 2.10 mode table (as GIMP\'s own PSD import)');

  // ---- every case: structure (walker), tree, round trip through readXcf
  for (const c of xcfCases()) {
    const blob = await writeXcf(c.doc, c.opts), b = await bytesOf(blob), w = walkXcf(b);
    const want = c.opts?.wide ? 11 : 10;
    t.eq(w.bad, [], `${c.name}: the file is laid out as GIMP reads it`);
    t.ok(w.version === want && w.precision === 150 && w.base === 0 && w.channels === 0 && w.W === c.doc.width && w.H === c.doc.height, `${c.name}: header v0${want}, RGB, 8-bit gamma (${w.version}, ${w.precision})`);
    t.eq(w.image.map(p => p.type), [17, 19, 22, 0], `${c.name}: image properties compression, resolution, unit, end`);
    const res = new DataView(b.buffer, w.image[1].at, 8);
    t.ok(b[w.image[0].at] === 1 && new DataView(b.buffer).getUint32(w.image[2].at) === 1 && res.getFloat32(0) === Math.fround(gimpExpect(c.doc).resolution) && res.getFloat32(4) === res.getFloat32(0), `${c.name}: RLE, resolution ${gimpExpect(c.doc).resolution} dpi, unit inches`);
    t.eq(compareTree(w, c.doc), [], `${c.name}: GIMP's tree (groups, item paths, properties, decoded pixels and masks)`);
    t.eq(w.items.filter(i => i.has(2)).map(i => i.name), [gimpExpect(c.doc).active], `${c.name}: one active layer`);
    const r = await readXcf(blob);
    t.eq(r.resolution, c.doc.resolution > 0 ? c.doc.resolution : 72, `${c.name}: resolution read back`);
    if (c.name !== 'clip') { t.eq(compareDocs(r.layers, expectRead(c.doc)), [], `${c.name}: readXcf gives back every layer exactly`); t.eq(r.notes, [], `${c.name}: no notes when read back`); }
    else {
      const names = r.layers.map(l => l.name + ':' + (l.group || []).join('/'));
      t.eq(names, ['Paper:', 'Base:Base (clipping)', 'Clipped stripes:Base (clipping)', 'Clipped, masked:Base (clipping)', 'Hidden base:Hidden base (clipping)', 'Clipped to hidden:Hidden base (clipping)', 'Multiply base:Folder/Multiply base (clipping)', 'Clipped to multiply:Folder/Multiply base (clipping)', 'After:Folder'], 'clip: each clipping run is a group "<base> (clipping)" (inside the base\'s folder)');
      const by = Object.fromEntries(r.layers.map(l => [l.name, l]));
      t.ok(by['Multiply base'].blend === 'multiply' && Math.abs(by['Multiply base'].opacity - 0.7) < 1e-6 && by['Clipped to multiply'].blend === 'multiply' && Math.abs(by['Clipped to multiply'].opacity - 0.7) < 1e-6, 'clip: read back, the group\'s mode and opacity go to its layers');
      t.ok(!by['Hidden base'].visible && !by['Clipped to hidden'].visible && by['Clipped, masked'].mask && Math.abs(by['Clipped, masked'].opacity - 0.6) < 1e-6, 'clip: hidden base hides its clipped layers; masks and opacity kept');
      t.ok(r.notes.some(n => /clipped to the layers below/.test(n)) && r.notes.every(sentence), 'clip: reading back tells that Paint shows them unclipped ' + JSON.stringify(r.notes));
    }
  }
  t.ok(xcfCases().find(c => c.name === 'wide') && (await writeXcf(makeSample())).size < (await writeXcf(makeSample(), { wide: true })).size, '64-bit offsets (v011) only when asked or past 4 GB');

  // ---- a GIMP-made file still reads as before (reader changes: LCH modes, float opacity)
  const fx = await import('node:fs').then(fs => fs.readFileSync(new URL('../../../../../tests/fixtures/paint/fixture.xcf', import.meta.url)));
  const gx = await readXcf(new Blob([fx]));
  t.ok(gx.layers.length === 16 && gx.notes.length === 0, 'GIMP-made fixture.xcf still reads (16 layers, no notes)');

  // ---- reader: LCH modes and pass-through rules of GIMP files
  {
    const d = makeSample(); const r = await readXcf(await writeXcf(d));
    t.eq(r.layers.filter(l => /^Mode /.test(l.name)).map(l => l.blend), BLENDS, 'all 16 blends come back (LCH 24..27 -> hue / saturation / color / luminosity)');
  }

  // ---- RLE: the worst case still fits GIMP's limit; long runs and literals
  {
    const w = 131, h = 64, d = pixels(w, h, (x, y) => { const k = x % 131; return k < 128 ? [hash(x, y, 2) & 255, hash(x, y, 3) & 255, hash(x, y, 4) & 255, hash(x, y, 5) & 255] : [7, 7, 7, 7]; });
    const doc = { width: w, height: h, layers: [{ name: 'Worst', x: 0, y: 0, width: w, height: h, data: d, opacity: 1, visible: true, blend: 'normal' }] };
    const b = await bytesOf(await writeXcf(doc)), wk = walkXcf(b);
    t.eq(wk.bad, [], 'RLE worst case (128 literals + 3 equal, over and over): decodes and fits GIMP\'s tile limit');
    t.ok(same(wk.items[0].hier.data, d), 'RLE worst case: exact pixels');
    const flat = await bytesOf(await writeXcf({ width: 640, height: 640, layers: [{ name: 'Flat', x: 0, y: 0, width: 640, height: 640, data: new Uint8ClampedArray(640 * 640 * 4).fill(200), opacity: 1, visible: true, blend: 'normal' }] }));
    t.ok(flat.length < 640 * 640 * 4 / 200, `RLE: a flat 640x640 layer takes ${flat.length} bytes`);
  }

  // ---- errors, Cancel, progress
  await t.throws(() => writeXcf({ width: 10, height: 10, layers: [] }), 'nothing to save: a friendly message', e => e.friendly && /nothing to save/.test(e.message));
  await t.throws(() => writeXcf({ width: 600000, height: 10, layers: [sq('a', 0, 0, 1, 1, [0, 0, 0])] }), 'too big for GIMP: a friendly message', e => e.friendly && /too big/.test(e.message));
  {
    const ac = new AbortController(); ac.abort();
    await t.throws(() => writeXcf(makeSample(), { signal: ac.signal }), 'Cancel before the start stops at once', e => e.name === 'AbortError');
    const noise = (k) => solid('Noise ' + k, k * 10, k * 7, 1000, 800, (x, y) => { const q = hash(x, y, 9 + k); return [q & 255, q >> 8 & 255, q >> 16 & 255, 255]; });
    const big = { width: 1100, height: 900, layers: [noise(0), noise(1), noise(2)] };
    const ac2 = new AbortController(); let calls = 0;
    await t.throws(() => writeXcf(big, { signal: ac2.signal, onProgress: () => { if (++calls === 1) ac2.abort(); } }), 'Cancel in the middle stops with AbortError', e => e.name === 'AbortError');
    const seen = []; await writeXcf(big, { onProgress: v => seen.push(v) });
    t.ok(seen.length >= 4 && seen.every((v, i) => !i || v >= seen[i - 1]) && seen.at(-1) === 1 && seen.at(-2) < 1, `progress rises to 1 (${seen.length} steps)`);
  }

  // ---- big and many layers: time and structure
  {
    const W = 2600, H = 1800, layers = [
      solid('Gradient', 0, 0, W, H, (x, y) => [x & 255, y & 255, (x + y) & 255, 255]),
      solid('Half clear', -37, 21, 2001, 1333, (x, y) => (x + y) % 3 ? [0, 0, 0, 0] : [255, 0, 0, 128]),
    ];
    for (let i = 0; i < 400; i++) layers.push(sq('Small ' + i, (i * 37) % W, (i * 53) % H, 5 + (i % 7), 3 + (i % 5), [i & 255, 255 - (i & 255), 128], { group: i % 50 < 25 ? ['Folder ' + Math.floor(i / 50)] : undefined, mask: i % 9 ? undefined : mk((i * 37) % W, (i * 53) % H, 3, 3, () => 200) }));
    const doc = { width: W, height: H, resolution: 300, layers }, t0 = Date.now(), blob = await writeXcf(doc), ms = Date.now() - t0;
    const b = await bytesOf(blob), wk = walkXcf(b, { decode: false });
    t.ok(wk.bad.length === 0 && wk.items.length === 402 + 8, `big picture (${W}x${H}, 402 layers, 8 folders): written in ${ms} ms, ${(b.length / 1e6).toFixed(1)} MB, laid out as GIMP reads it ${wk.bad.slice(0, 3)}`);
    t.ok(ms < 20000, 'big picture: written in reasonable time');
    const r = await readXcf(blob);
    t.ok(same(r.layers[0].data, layers[0].data) && same(r.layers[1].data, layers[1].data) && r.layers.length === 402, 'big picture: read back exactly');
  }

  // ---- the feature through a headless Paint window
  const adjType = { id: 'test.adj', name: 'Test layer type', setup(p) { p.addLayerType({ type: 'test-adj', pixels: false, draw() {} }); } };
  const app = headlessApp([xcfFeature, adjType], { w: 40, h: 30 }), paint = apiOf(app, 'files.xcf');
  t.ok(paint && app.ext.format('xcf', 'save') && !app.ext.format('xcf', 'open'), 'files.xcf saves .xcf and leaves opening to Paint\'s own reader');
  const row = saveFormats(app).find(r => r[0] === 'xcf');
  t.ok(row && `${row[1]} (.${row[0]})` === 'GIMP picture (keeps layers) (.xcf)' && row[2] === 'image/x-xcf' && row[3]?.layered === true, 'Save as lists "GIMP picture (keeps layers) (.xcf)" as a layered type');
  {
    const L = app.doc.layers, add = (l) => { L.push(l); return l; };
    const lay = (name, x, y, w, h, rgba, extra = {}) => Object.assign(createLayer(w, h, { name, x, y, fill: rgba }), extra);
    add(lay('Styled', 2, 2, 6, 6, [255, 0, 0, 255], { styles: [{ id: 'test-style', on: true, params: {} }] }));
    add(lay('Faded fill', 10, 2, 6, 6, [0, 255, 0, 200], { fill: 0.5 }));
    add(lay('Words', 18, 2, 6, 6, [0, 0, 255, 255], { text: { text: 'Hi', font: 'sans-serif', size: 12, color: '#000000' } }));
    add(lay('Clip base', 2, 12, 10, 10, [10, 10, 10, 255]));
    add(lay('Clipped', 4, 14, 10, 10, [200, 100, 0, 255], { clip: true }));
    add(lay('Adjust', 0, 0, 40, 30, [0, 0, 0, 0], { ext: { type: 'test-adj' } }));
    add(lay('Clipped to adjust', 0, 0, 5, 5, [9, 9, 9, 255], { clip: true }));
    const masked = add(lay('Masked', 20, 12, 12, 10, [50, 60, 70, 255], { mask: { x: 22, y: 14, width: 4, height: 3, data: new Uint8Array(12).fill(77), enabled: true, background: 255 } }));
    add(lay('Locks', 30, 2, 6, 6, [1, 1, 1, 255], { lockAlpha: true, lockPosition: true }));
    add(lay('Hue', 30, 20, 6, 6, [255, 255, 0, 255], { blend: 'hue' }));
    app.active = L.indexOf(masked);
    app.renderStyles = async (l) => ({ x: l.x - 1, y: l.y - 1, img: { width: l.width + 2, height: l.height + 2, data: new Uint8ClampedArray((l.width + 2) * (l.height + 2) * 4).fill(99) } });
    const r = await paint.files.encode('xcf');
    t.ok(r?.blob?.type === 'image/x-xcf' && r.blob.size > 0, 'feature: paint.files.encode("xcf") makes a GIMP file');
    const wk = walkXcf(await bytesOf(r.blob));
    t.eq(wk.bad, [], 'feature: the file is laid out as GIMP reads it');
    t.eq(wk.items.filter(i => i.has(2)).map(i => i.name), ['Masked'], 'feature: the active layer is GIMP\'s active layer');
    const lk = wk.items.find(i => i.name === 'Locks');
    t.ok(lk.u32(10) === 1 && lk.u32(32) === 1 && lk.u32(28) === 0, 'feature: alpha and position locks are saved');
    const d = await readXcf(r.blob), by = Object.fromEntries(d.layers.map(l => [l.name, l]));
    t.eq(d.layers.map(l => l.name), ['Background', 'Styled', 'Faded fill', 'Words', 'Clip base', 'Clipped', 'Masked', 'Locks', 'Hue'], 'feature: layers saved in order; the special layer (and what is clipped to it) left out');
    t.ok(by.Styled.width === 8 && by.Styled.x === 1 && by.Styled.data[0] === 99, 'feature: layer styles saved drawn into the pixels (docForSaving)');
    t.ok(by['Faded fill'].data[3] === 100 && by['Faded fill'].data[1] === 255, 'feature: fill opacity drawn into the pixels (alpha 200 x 0.5 = 100)');
    t.ok(L.find(l => l.name === 'Faded fill').data[3] === 200 && L.find(l => l.name === 'Faded fill').fill === 0.5, 'feature: saving leaves the picture itself as it was');
    t.ok(JSON.stringify(by.Clipped.group) === '["Clip base (clipping)"]' && JSON.stringify(by['Clip base'].group) === '["Clip base (clipping)"]', 'feature: the clipped layer and its base saved as GIMP\'s clipping group');
    const m = by.Masked.mask;
    t.ok(m && m.x === 20 && m.y === 12 && m.width === 12 && m.height === 10 && m.data[0] === 255 && m.data[2 * 12 + 2] === 77 && m.data[4 * 12 + 5] === 77 && m.data[9 * 12 + 11] === 255, 'feature: an editor mask with a background covers the layer box (outside its box: the background)');
    t.ok(by.Hue.blend === 'hue' && by.Background.data[0] === 255, 'feature: modes and pixels kept');
    t.eq(r.notes.length, 6, 'feature: six notes (styles, fill, special layers, clipping, text, GIMP mixes Hue differently) ' + JSON.stringify(r.notes));
    t.ok(r.notes.every(sentence), 'feature: every note is one plain sentence');
    t.ok(/Layer styles/.test(r.notes.join(' ')) && /Fill opacity/.test(r.notes.join(' ')) && /adjustment layers/.test(r.notes.join(' ')) && /clipp/.test(r.notes.join(' ')) && /Text layers/.test(r.notes.join(' ')) && /Hue mode/.test(r.notes.join(' ')), 'feature: the notes name what changed');
    const back = await paint.files.decode(new File([r.blob], 'saved.xcf'));
    t.ok(back?.doc?.layers.length === 9 && back.doc.layers[6].name === 'Masked' && back.doc.layers[6].mask, 'feature: paint.files.decode opens the saved file with the same layers');
    // canvas: one layer
    const cv = { width: 3, height: 2, getContext: () => ({ getImageData: () => ({ data: Uint8ClampedArray.from({ length: 24 }, (_, i) => i * 10) }) }) };
    const rc = await paint.files.encode('xcf', { canvas: cv }), dc = await readXcf(rc.blob);
    t.ok(dc.layers.length === 1 && dc.width === 3 && dc.height === 2 && dc.layers[0].name === 'Background' && dc.layers[0].data[23] === 230 && rc.notes.length === 0, 'feature: with a canvas, one layer from it');
    // Cancel: nothing saved, a short note
    const keep = app.progress; app.progress = (title, onCancel) => { onCancel?.(); return { set() {}, done() {} }; };
    const rx = await paint.files.encode('xcf');
    app.progress = keep;
    t.ok(rx === null && app.notes.some(n => n[0] === 'Saving was stopped, so nothing was saved.'), 'feature: Cancel returns null (nothing saved) and says so');
    // a failure inside: a friendly message
    const dfs = app.docForSaving; app.docForSaving = async () => { throw new Error('boom'); };
    const warn = console.warn; console.warn = () => {};
    await t.throws(() => paint.files.encode('xcf'), 'feature: an unexpected failure becomes a friendly message', e => e.friendly && /could not be made/.test(e.message));
    console.warn = warn; app.docForSaving = dfs;
  }
  {
    const app2 = headlessApp([xcfFeature, adjType], { w: 10, h: 10 }), p2 = apiOf(app2, 'files.xcf');
    app2.doc.layers[0].ext = { type: 'test-adj' };
    await t.throws(() => p2.files.encode('xcf'), 'feature: a picture of only special layers gets a friendly message', e => e.friendly && /PNG/.test(e.message));
  }
}
