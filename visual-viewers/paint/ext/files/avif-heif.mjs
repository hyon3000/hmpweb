// HEIF container (ISO/IEC 23008-12) for Paint's AVIF and HEIC files: reading the boxes, the plan of the main picture
// (one coded picture, a grid of tiles, an overlay or an identity item, its alpha picture, crop / rotation / mirror, colour
// information), HEVC samples as an Annex-B stream, YUV to RGB, and the picture operations the plan needs. Pure
// JavaScript without the page: the worker, the page and the node tests use it. AV1 pictures are decoded by libavif (it reads
// the container itself); this file reads AVIF only to know its size before decoding.
export const HEVC_TYPES = ['hvc1'];
const DERIVED = ['grid', 'iovl', 'iden'];
const ALPHA_URNS = ['urn:mpeg:mpegB:cicp:systems:auxiliary:alpha', 'urn:mpeg:hevc:2015:auxid:1'];
const bad = msg => Object.assign(new Error(msg), { heif: true });

/* ---------- reading ---------- */
class Reader {
  constructor(u8, start = 0, end = u8.length) { this.u8 = u8; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); this.p = start; this.end = end; }
  need(n) { if (this.p + n > this.end) throw bad('The file ends too early.'); }
  u8_() { this.need(1); return this.u8[this.p++]; }
  u16() { this.need(2); const v = this.dv.getUint16(this.p); this.p += 2; return v; }
  u32() { this.need(4); const v = this.dv.getUint32(this.p); this.p += 4; return v; }
  u64() { const hi = this.u32(), lo = this.u32(); return hi * 4294967296 + lo; }
  uN(bytes) { return bytes === 0 ? 0 : bytes === 1 ? this.u8_() : bytes === 2 ? this.u16() : bytes === 4 ? this.u32() : bytes === 8 ? this.u64() : (() => { throw bad('A field size is not valid.'); })(); }
  fourcc() { this.need(4); const s = String.fromCharCode(...this.u8.subarray(this.p, this.p + 4)); this.p += 4; return s; }
  cstr() { let e = this.p; while (e < this.end && this.u8[e]) e++; const s = new TextDecoder().decode(this.u8.subarray(this.p, e)); this.p = Math.min(this.end, e + 1); return s; }
  bytes(n) { this.need(n); const b = this.u8.subarray(this.p, this.p + n); this.p += n; return b; }
}
// The boxes between start and end: [{ type, start (of the content), end, size }]
export function boxes(u8, start = 0, end = u8.length) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    const dv = new DataView(u8.buffer, u8.byteOffset + p, Math.min(16, end - p));
    let size = dv.getUint32(0), head = 8;
    const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
    if (size === 1) { if (p + 16 > end) break; size = dv.getUint32(8) * 4294967296 + dv.getUint32(12); head = 16; }
    else if (size === 0) size = end - p;
    if (size < head || p + size > end) { if (type === 'mdat' || p + head <= end) out.push({ type, start: p + head, end, size: end - p, cut: true }); break; }
    out.push({ type, start: p + head, end: p + size, size });
    p += size;
  }
  return out;
}

// What kind of HEIF file this is, from its ftyp box: 'avif', 'heic' or 'heif' (another HEIF), or null.
export function sniff(u8) {
  if (!u8 || u8.length < 12) return null;
  const b = boxes(u8, 0, Math.min(u8.length, 4096))[0];
  if (!b || b.type !== 'ftyp' || b.end - b.start < 8) return null;
  const brands = [];
  for (let p = b.start; p + 4 <= b.end; p += 4) if (p !== b.start + 4) brands.push(String.fromCharCode(...u8.subarray(p, p + 4)));
  if (brands.some(x => x === 'avif' || x === 'avis')) return 'avif';
  if (brands.some(x => /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs)$/.test(x))) return 'heic';
  if (brands.some(x => x === 'mif1' || x === 'msf1' || x === 'miaf')) return 'heif';
  return null;
}

function fullBox(r) { const v = r.u32(); return { version: v >>> 24, flags: v & 0xffffff }; }

// Reads the boxes of a HEIF file: { brands, primary, items: Map(id -> item), idat, hasMoov }.
// item: { id, type, name, hidden, props: [{ type, essential, ... }], refs: { dimg: [ids], auxl: [ids], ... }, extents, method }
export function parseHeif(u8) {
  const top = boxes(u8);
  const ftyp = top.find(b => b.type === 'ftyp');
  if (!ftyp) throw bad('This is not a HEIF file.');
  const brands = [];
  for (let p = ftyp.start; p + 4 <= ftyp.end; p += 4) if (p !== ftyp.start + 4) brands.push(String.fromCharCode(...u8.subarray(p, p + 4)));
  const meta = top.find(b => b.type === 'meta');
  const out = { brands, primary: 0, items: new Map(), idat: null, hasMoov: top.some(b => b.type === 'moov') };
  if (!meta) return out;
  const inner = boxes(u8, meta.start + 4, meta.end); // meta is a full box
  const props = [], assoc = [];
  for (const b of inner) {
    const r = new Reader(u8, b.start, b.end);
    if (b.type === 'pitm') { const { version } = fullBox(r); out.primary = version === 0 ? r.u16() : r.u32(); }
    else if (b.type === 'iinf') {
      const { version } = fullBox(r), n = version === 0 ? r.u16() : r.u32();
      for (const e of boxes(u8, r.p, b.end).filter(x => x.type === 'infe').slice(0, n)) {
        const q = new Reader(u8, e.start, e.end), fb = fullBox(q);
        if (fb.version < 2) continue; // old item infos have no type
        const id = fb.version === 2 ? q.u16() : q.u32();
        q.u16(); // protection index
        const type = q.fourcc(), name = q.p < q.end ? q.cstr() : '';
        const it = item(out, id);
        Object.assign(it, { type, name, hidden: !!(fb.flags & 1) });
      }
    } else if (b.type === 'iloc') {
      const { version } = fullBox(r);
      const s1 = r.u8_(), s2 = r.u8_(), offSize = s1 >> 4, lenSize = s1 & 15, baseSize = s2 >> 4, idxSize = version >= 1 ? s2 & 15 : 0;
      const n = version < 2 ? r.u16() : r.u32();
      for (let i = 0; i < n; i++) {
        const id = version < 2 ? r.u16() : r.u32();
        const method = version >= 1 ? r.u16() & 15 : 0;
        r.u16(); // data reference index
        const base = r.uN(baseSize), count = r.u16(), extents = [];
        for (let k = 0; k < count; k++) { if (idxSize) r.uN(idxSize); const off = r.uN(offSize), len = r.uN(lenSize); extents.push([base + off, len]); }
        Object.assign(item(out, id), { extents, method });
      }
    } else if (b.type === 'iref') {
      const { version } = fullBox(r);
      for (const e of boxes(u8, r.p, b.end)) {
        const q = new Reader(u8, e.start, e.end), from = version === 0 ? q.u16() : q.u32(), n = q.u16(), to = [];
        for (let k = 0; k < n; k++) to.push(version === 0 ? q.u16() : q.u32());
        const it = item(out, from);
        (it.refs[e.type] ||= []).push(...to);
      }
    } else if (b.type === 'iprp') {
      for (const c of boxes(u8, b.start, b.end)) {
        if (c.type === 'ipco') for (const p of boxes(u8, c.start, c.end)) props.push(readProp(u8, p));
        else if (c.type === 'ipma') {
          const q = new Reader(u8, c.start, c.end), fb = fullBox(q), n = q.u32();
          for (let i = 0; i < n; i++) {
            const id = fb.version < 1 ? q.u16() : q.u32(), k = q.u8_(), list = [];
            for (let j = 0; j < k; j++) {
              if (fb.flags & 1) { const v = q.u16(); list.push([v & 0x7fff, !!(v & 0x8000)]); } else { const v = q.u8_(); list.push([v & 0x7f, !!(v & 0x80)]); }
            }
            assoc.push([id, list]);
          }
        }
      }
    } else if (b.type === 'idat') out.idat = u8.subarray(b.start, b.end);
  }
  for (const [id, list] of assoc) {
    const it = item(out, id);
    for (const [index, essential] of list) { const p = props[index - 1]; if (index > 0 && p) it.props.push({ ...p, essential }); }
  }
  return out;
}
function item(h, id) {
  if (!h.items.has(id)) h.items.set(id, { id, type: '', name: '', hidden: false, props: [], refs: {}, extents: [], method: 0 });
  return h.items.get(id);
}
function readProp(u8, b) {
  const r = new Reader(u8, b.start, b.end), p = { type: b.type };
  try {
    if (b.type === 'ispe') { fullBox(r); p.width = r.u32(); p.height = r.u32(); }
    else if (b.type === 'irot') p.angle = r.u8_() & 3;
    else if (b.type === 'imir') p.axis = r.u8_() & 1;
    else if (b.type === 'clap') { p.wN = r.u32(); p.wD = r.u32(); p.hN = r.u32(); p.hD = r.u32(); p.xN = r.u32() | 0; p.xD = r.u32(); p.yN = r.u32() | 0; p.yD = r.u32(); }
    else if (b.type === 'pixi') { fullBox(r); const n = r.u8_(); p.depths = []; for (let i = 0; i < n; i++) p.depths.push(r.u8_()); }
    else if (b.type === 'auxC') { fullBox(r); p.urn = r.cstr(); }
    else if (b.type === 'colr') {
      p.kind = r.fourcc();
      if (p.kind === 'nclx') { p.primaries = r.u16(); p.transfer = r.u16(); p.matrix = r.u16(); p.fullRange = !!(r.u8_() & 0x80); }
      else if (p.kind === 'prof' || p.kind === 'rICC') p.icc = u8.slice(r.p, b.end);
    } else if (b.type === 'hvcC') Object.assign(p, readHvcC(u8.subarray(b.start, b.end)));
    else if (b.type === 'av1C') { p.raw = u8.subarray(b.start, b.end); }
    else if (b.type === 'pasp') { p.h = r.u32(); p.v = r.u32(); }
  } catch { p.broken = true; }
  return p;
}
// hvcC (ISO/IEC 14496-15 8.3.3): chroma format, bit depths, NAL length size and the parameter set NAL units
export function readHvcC(u8) {
  const r = new Reader(u8);
  r.u8_(); // configurationVersion
  r.p += 1 + 4 + 6 + 1 + 2 + 1; // profile, compatibility, constraints, level, min_spatial_segmentation, parallelism
  const chroma = r.u8_() & 3, depthY = (r.u8_() & 7) + 8, depthC = (r.u8_() & 7) + 8;
  r.u16(); // avgFrameRate
  const lengthSize = (r.u8_() & 3) + 1, arrays = r.u8_(), nals = [];
  for (let a = 0; a < arrays; a++) {
    const type = r.u8_() & 63, n = r.u16();
    for (let k = 0; k < n; k++) { const len = r.u16(); nals.push({ type, data: r.bytes(len) }); }
  }
  return { chroma, depthY, depthC, lengthSize, nals };
}

// The bytes of an item (from the file or from idat), or null when they are not in the file.
export function itemData(u8, heif, it) {
  if (!it || !it.extents.length) return null;
  const src = it.method === 1 ? heif.idat : it.method === 0 ? u8 : null;
  if (!src) return null;
  let n = 0;
  for (const [off, len] of it.extents) { if (off + (len || src.length - off) > src.length) return null; n += len || src.length - off; }
  if (it.extents.length === 1) { const [off, len] = it.extents[0]; return src.subarray(off, off + (len || src.length - off)); }
  const out = new Uint8Array(n);
  let at = 0;
  for (const [off, len] of it.extents) { const l = len || src.length - off; out.set(src.subarray(off, off + l), at); at += l; }
  return out;
}
const prop = (it, type) => it?.props.find(p => p.type === type) || null;

/* ---------- the plan of the main picture ---------- */
// What to decode and how to put it together: { codec: 'hevc' | 'av1' | null, width, height, node, alpha, premultiplied,
// transforms: [{ type: 'clap' | 'irot' | 'imir', ... }], colr: { icc } and / or { nclx }, others (more top-level pictures) }
// node: { kind: 'coded', item, config, data } | { kind: 'grid', rows, cols, width, height, tiles: [node] } |
//       { kind: 'iovl', width, height, fill: [r, g, b, a] (16-bit), layers: [{ node, x, y }] } | { kind: 'iden', node }
export function planPicture(u8, heif) {
  const items = heif.items;
  let primary = items.get(heif.primary);
  if (!primary || !primary.type) {
    // no pitm: the first visible picture that is not an auxiliary or thumbnail
    const used = new Set([...items.values()].flatMap(i => [...(i.refs.auxl || []), ...(i.refs.thmb || [])].length ? [i.id] : []));
    primary = [...items.values()].find(i => !i.hidden && !used.has(i.id) && (HEVC_TYPES.includes(i.type) || i.type === 'av01' || DERIVED.includes(i.type))) || null;
  }
  if (!primary) throw bad(heif.hasMoov ? 'This file only has a picture sequence.' : 'The file has no picture.');
  const node = buildNode(u8, heif, primary, 0);
  if (node.kind === 'iden') node.transforms = []; // the main picture's own crop / rotation / mirror are plan.transforms below
  const size = prop(primary, 'ispe');
  const plan = { codec: codecOf(node), width: size?.width || node.width || 0, height: size?.height || node.height || 0, node, alpha: null, premultiplied: false, transforms: [], colr: {}, others: 0 };
  // the picture's own transforms, in the order of its properties (MIAF: clean aperture, rotation, mirror)
  for (const p of primary.props) if (p.type === 'clap' || p.type === 'irot' || p.type === 'imir') plan.transforms.push(p);
  for (const p of primary.props.filter(x => x.type === 'colr')) { if (p.icc) plan.colr.icc = p.icc; if (p.kind === 'nclx') plan.colr.nclx = p; }
  // colour information of a grid or identity item may sit on its first coded picture
  if (!plan.colr.icc && !plan.colr.nclx) { const c = firstCoded(node); for (const p of (c?.item.props || []).filter(x => x.type === 'colr')) { if (p.icc) plan.colr.icc = p.icc; if (p.kind === 'nclx') plan.colr.nclx = p; } }
  // the alpha picture: an auxiliary picture (auxl reference to the main one) with the alpha URN
  for (const it of items.values()) {
    if (!(it.refs.auxl || []).includes(primary.id)) continue;
    const aux = prop(it, 'auxC');
    if (!aux || !ALPHA_URNS.includes(aux.urn)) continue;
    try { plan.alpha = buildNode(u8, heif, it, 0); } catch { plan.alpha = null; }
    plan.premultiplied = (primary.refs.prem || []).includes(it.id);
    break;
  }
  // other top-level pictures (not tiles, alpha, thumbnails or depth maps): told to the person
  const inner = new Set();
  for (const it of items.values()) { for (const k of ['dimg', 'auxl', 'thmb', 'cdsc', 'base']) for (const id of it.refs[k] || []) inner.add(k === 'dimg' ? id : it.id); }
  plan.others = [...items.values()].filter(i => i.id !== primary.id && !i.hidden && !inner.has(i.id) && (HEVC_TYPES.includes(i.type) || i.type === 'av01' || DERIVED.includes(i.type))).length;
  return plan;
}
function codecOf(node) { const c = firstCoded(node); return !c ? null : HEVC_TYPES.includes(c.item.type) ? 'hevc' : c.item.type === 'av01' ? 'av1' : null; }
function firstCoded(node) { return !node ? null : node.kind === 'coded' ? node : node.kind === 'grid' ? firstCoded(node.tiles[0]) : node.kind === 'iovl' ? firstCoded(node.layers[0]?.node) : firstCoded(node.node); }
function buildNode(u8, heif, it, depth) {
  if (depth > 4) throw bad('The picture is put together in too many steps.');
  const size = prop(it, 'ispe');
  if (HEVC_TYPES.includes(it.type) || it.type === 'av01') {
    const config = it.type === 'av01' ? prop(it, 'av1C') : prop(it, 'hvcC');
    if (!config || config.broken) throw bad('A picture in the file has no decoder settings.');
    const data = itemData(u8, heif, it);
    if (!data) throw bad('A picture in the file has no data.');
    return { kind: 'coded', item: it, config, data, width: size?.width || 0, height: size?.height || 0 };
  }
  const data = itemData(u8, heif, it), refs = (it.refs.dimg || []).map(id => heif.items.get(id));
  if (refs.some(x => !x)) throw bad('A part of the picture is missing.');
  if (it.type === 'grid') {
    if (!data || data.length < 8) throw bad('The picture grid is damaged.');
    const r = new Reader(data); r.u8_(); const flags = r.u8_(), rows = r.u8_() + 1, cols = r.u8_() + 1, wide = flags & 1;
    const width = wide ? r.u32() : r.u16(), height = wide ? r.u32() : r.u16();
    if (refs.length < rows * cols) throw bad('The picture grid is missing tiles.');
    return { kind: 'grid', item: it, rows, cols, width, height, tiles: refs.slice(0, rows * cols).map(x => buildNode(u8, heif, x, depth + 1)) };
  }
  if (it.type === 'iovl') {
    if (!data || data.length < 12) throw bad('The picture overlay is damaged.');
    const r = new Reader(data); r.u8_(); const flags = r.u8_(), wide = flags & 1, fill = [r.u16(), r.u16(), r.u16(), r.u16()];
    const width = wide ? r.u32() : r.u16(), height = wide ? r.u32() : r.u16(), layers = [];
    for (const ref of refs) { const x = wide ? r.u32() | 0 : (r.u16() << 16) >> 16, y = wide ? r.u32() | 0 : (r.u16() << 16) >> 16; layers.push({ node: buildNode(u8, heif, ref, depth + 1), x, y }); }
    return { kind: 'iovl', item: it, width, height, fill, layers };
  }
  if (it.type === 'iden') {
    if (refs.length !== 1) throw bad('The picture is damaged.');
    const n = buildNode(u8, heif, refs[0], depth + 1), t = it.props.filter(p => p.type === 'clap' || p.type === 'irot' || p.type === 'imir');
    return { kind: 'iden', item: it, node: n, transforms: t, width: size?.width || 0, height: size?.height || 0 };
  }
  throw bad('This kind of picture (' + it.type + ') cannot be read here.');
}
export const codedNodes = node => !node ? [] : node.kind === 'coded' ? [node] : node.kind === 'grid' ? node.tiles.flatMap(codedNodes) : node.kind === 'iovl' ? node.layers.flatMap(l => codedNodes(l.node)) : codedNodes(node.node);

/* ---------- HEVC samples ---------- */
// An HEVC picture item as an Annex-B stream: the parameter sets of hvcC, then the sample's NAL units, each after a start code.
export function annexB(hvcC, sample) {
  const parts = [], start = [0, 0, 0, 1];
  let n = 0;
  for (const nal of hvcC.nals) { parts.push(nal.data); n += nal.data.length + 4; }
  const units = [];
  for (let p = 0; p + hvcC.lengthSize <= sample.length;) {
    let len = 0;
    for (let k = 0; k < hvcC.lengthSize; k++) len = len * 256 + sample[p + k];
    p += hvcC.lengthSize;
    if (len === 0) continue;
    if (p + len > sample.length) len = sample.length - p; // a cut sample: decode what is there
    units.push(sample.subarray(p, p + len)); n += len + 4; p += len;
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const u of [...parts, ...units]) { out.set(start, at); out.set(u, at + 4); at += u.length + 4; }
  return out;
}

/* ---------- YUV to RGB ---------- */
// Matrix coefficients (ITU-T H.273): [Kr, Kb]; 0 is identity (GBR), 8 YCgCo.
const KRKB = { 1: [0.2126, 0.0722], 4: [0.30, 0.11], 5: [0.299, 0.114], 6: [0.299, 0.114], 7: [0.212, 0.087], 9: [0.2627, 0.0593], 10: [0.2627, 0.0593] };
// The colour information to use: the colr nclx box first, then the stream's own (VUI), then BT.601 limited range
// (the HEVC default when nothing is said).
export function colourOf(nclx, vui) {
  if (nclx) return { primaries: nclx.primaries, transfer: nclx.transfer, matrix: nclx.matrix, fullRange: !!nclx.fullRange };
  if (vui && vui.present) return { primaries: vui.primaries, transfer: vui.transfer, matrix: vui.matrix, fullRange: !!vui.fullRange };
  return { primaries: 2, transfer: 2, matrix: 6, fullRange: false };
}
// frame: { width, height, bitDepth, chroma (0..3), y, u, v (Uint8Array / Uint16Array), yStride, uvStride, chromaLoc }
// -> RGBA: Uint8ClampedArray (8-bit streams) or Uint16Array 0..65535 (deeper streams). alpha: an optional plane
// { data, stride, bitDepth, fullRange } of the same size, used as the 4th channel.
export function yuvToRgba(frame, { matrix = 6, fullRange = false, alpha = null } = {}) {
  const { width: W, height: H, bitDepth, chroma } = frame, max = (1 << bitDepth) - 1, deep = bitDepth > 8;
  const out = deep ? new Uint16Array(W * H * 4) : new Uint8ClampedArray(W * H * 4), outMax = deep ? 65535 : 255;
  const s = outMax / max; // scale to the output range
  // limited range: Y 16..235, C 16..240 (scaled to the bit depth)
  const k = 1 << (bitDepth - 8), yOff = fullRange ? 0 : 16 * k, yScale = fullRange ? 1 : 255 / 219, cScale = fullRange ? 1 : 255 / 224, mid = 1 << (bitDepth - 1);
  const id = matrix === 0, ycgco = matrix === 8, [kr, kb] = KRKB[matrix] || KRKB[6], kg = 1 - kr - kb;
  const rv = 2 * (1 - kr), bu = 2 * (1 - kb), gu = -bu * kb / kg, gv = -rv * kr / kg;
  const cw = chroma === 3 ? W : (W + 1) >> 1, ch = chroma === 1 ? (H + 1) >> 1 : H;
  const sx = chroma === 1 || chroma === 2 ? 2 : 1, sy = chroma === 1 ? 2 : 1;
  const centred = frame.chromaLoc === 1 || frame.chromaLoc === 3 || frame.chromaLoc === 5; // horizontally between luma samples
  const vCentred = chroma === 1 && !(frame.chromaLoc === 2 || frame.chromaLoc === 3); // vertically between rows (types 0, 1, 4, 5)
  const U = frame.u, V = frame.v, Y = frame.y, ys = frame.yStride, cs = frame.uvStride;
  const ux = new Float32Array(W), x0s = new Int32Array(W), x1s = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    let fx = sx === 1 ? x : centred ? (x - 0.5) / 2 : x / 2;
    fx = Math.max(0, Math.min(cw - 1, fx));
    x0s[x] = Math.floor(fx); x1s[x] = Math.min(cw - 1, x0s[x] + 1); ux[x] = fx - x0s[x];
  }
  const A = alpha, aMax = A ? (1 << A.bitDepth) - 1 : 1, aOff = A && !A.fullRange ? 16 << (A.bitDepth - 8) : 0, aScale = A ? (A.fullRange ? 1 : 255 / 219) * outMax / aMax : 0;
  for (let y = 0; y < H; y++) {
    let fy = sy === 1 ? y : vCentred ? (y - 0.5) / 2 : y / 2;
    fy = Math.max(0, Math.min(ch - 1, fy));
    const y0 = Math.floor(fy), y1 = Math.min(ch - 1, y0 + 1), wy = fy - y0, r0 = y0 * cs, r1 = y1 * cs;
    for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      const yy = Y[y * ys + x];
      let u = mid, v = mid;
      if (chroma) {
        const a = x0s[x], b = x1s[x], wx = ux[x];
        u = (U[r0 + a] * (1 - wx) + U[r0 + b] * wx) * (1 - wy) + (U[r1 + a] * (1 - wx) + U[r1 + b] * wx) * wy;
        v = (V[r0 + a] * (1 - wx) + V[r0 + b] * wx) * (1 - wy) + (V[r1 + a] * (1 - wx) + V[r1 + b] * wx) * wy;
      }
      let r, g, b;
      if (id) { g = (yy - yOff) * yScale; b = (u - yOff) * yScale; r = (v - yOff) * yScale; } // GBR: Y = G, U = B, V = R
      else {
        const L = (yy - yOff) * yScale, Cb = (u - mid) * cScale, Cr = (v - mid) * cScale;
        if (ycgco) { const t = L - Cb; g = L + Cb; b = t - Cr; r = t + Cr; }
        else { r = L + rv * Cr; g = L + gu * Cb + gv * Cr; b = L + bu * Cb; }
      }
      r *= s; g *= s; b *= s;
      out[o] = r < 0 ? 0 : r > outMax ? outMax : r + (deep ? 0.5 : 0);
      out[o + 1] = g < 0 ? 0 : g > outMax ? outMax : g + (deep ? 0.5 : 0);
      out[o + 2] = b < 0 ? 0 : b > outMax ? outMax : b + (deep ? 0.5 : 0);
      if (A) { const av = (A.data[y * A.stride + x] - aOff) * aScale; out[o + 3] = av < 0 ? 0 : av > outMax ? outMax : av + (deep ? 0.5 : 0); }
      else out[o + 3] = outMax;
    }
  }
  return out;
}

/* ---------- picture operations (RGBA, 8 or 16-bit) ---------- */
// pic: { width, height, data } with data a Uint8ClampedArray or Uint16Array of RGBA
const like = (data, n) => new data.constructor(n);
export function crop(pic, x, y, w, h) {
  const { width: W, data } = pic, out = like(data, w * h * 4);
  for (let r = 0; r < h; r++) out.set(data.subarray(((y + r) * W + x) * 4, ((y + r) * W + x + w) * 4), r * w * 4);
  return { width: w, height: h, data: out };
}
// quarter turns anti-clockwise (irot)
export function rotate(pic, quarters) {
  const q = ((quarters % 4) + 4) % 4;
  if (!q) return pic;
  const { width: W, height: H, data } = pic, w = q === 2 ? W : H, h = q === 2 ? H : W, out = like(data, W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // anti-clockwise by 90: (x, y) -> (y, W - 1 - x); by 180: (W - 1 - x, H - 1 - y); by 270: (H - 1 - y, x)
    const nx = q === 1 ? y : q === 2 ? W - 1 - x : H - 1 - y, ny = q === 1 ? W - 1 - x : q === 2 ? H - 1 - y : x, i = (y * W + x) * 4, o = (ny * w + nx) * 4;
    out[o] = data[i]; out[o + 1] = data[i + 1]; out[o + 2] = data[i + 2]; out[o + 3] = data[i + 3];
  }
  return { width: w, height: h, data: out };
}
// imir: axis 0 exchanges top and bottom, axis 1 exchanges left and right (ISO/IEC 23008-12:2022, as libavif and libheif)
export function mirror(pic, axis) {
  const { width: W, height: H, data } = pic, out = like(data, W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = axis === 1 ? W - 1 - x : x, sy = axis === 1 ? y : H - 1 - y, i = (sy * W + sx) * 4, o = (y * W + x) * 4;
    out[o] = data[i]; out[o + 1] = data[i + 1]; out[o + 2] = data[i + 2]; out[o + 3] = data[i + 3];
  }
  return { width: W, height: H, data: out };
}
// The crop of a clean aperture box (clap) on a W x H picture, or null when it is not valid (then it is left out).
export function clapRect(c, W, H) {
  if (!c || !c.wD || !c.hD || !c.xD || !c.yD) return null;
  const w = c.wN / c.wD, h = c.hN / c.hD, cx = c.xN / c.xD + (W - 1) / 2, cy = c.yN / c.yD + (H - 1) / 2;
  const x = cx - (w - 1) / 2, y = cy - (h - 1) / 2;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (w < 1 || h < 1 || x < 0 || y < 0 || x + w > W || y + h > H) return null;
  return { x, y, w, h };
}
// Applies clap / irot / imir in their order. Returns { pic, skipped } (skipped: a crop that was not valid).
export function applyTransforms(pic, transforms) {
  let skipped = false;
  for (const t of transforms || []) {
    if (t.type === 'clap') { const r = t.rect || clapRect(t, pic.width, pic.height); if (r) pic = crop(pic, r.x, r.y, r.w, r.h); else skipped = true; }
    else if (t.type === 'irot') pic = rotate(pic, t.angle);
    else if (t.type === 'imir') pic = mirror(pic, t.axis);
  }
  return { pic, skipped };
}
// Straight alpha from premultiplied colour (the prem reference)
export function unpremultiply(pic) {
  const d = pic.data, max = d instanceof Uint16Array ? 65535 : 255;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0 || a === max) continue;
    for (let c = 0; c < 3; c++) d[i + c] = Math.min(max, Math.round(d[i + c] * max / a));
  }
  return pic;
}
