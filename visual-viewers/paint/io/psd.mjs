// Photoshop PSD / PSB: layers read and written. The file structure code is the shared parser visual-viewers/psd-parse.js.
import '../../psd-parse.js?v=69539854';
import { friendly, checkBudget, MAX_LAYER_BYTES, TOO_BIG } from './codec.mjs?v=582f2b55';
import { flatten, isBlend } from './blend.mjs?v=e63ca072';

const P = () => globalThis.HMPPsdParse;
const NOT_PSD = 'This file is not a Photoshop picture, or it is damaged.';
const clamp = (v) => v < 0 ? 0 : v > 255 ? 255 : v;

// ======================================================= READ =======================================================
export async function readPsd(file, ext) {
  const p = P(), size = file.size;
  const read = async (at, n) => {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(n) || at < 0 || n < 0 || at + n > size) throw Error('PSD range outside the file');
    return new Uint8Array(await file.slice(at, at + n).arrayBuffer());
  };
  let hdr, where;
  try { hdr = p.parseHeader(await read(0, 26)); where = await p.locate(read, size, hdr); }
  catch { throw friendly(NOT_PSD, 'bad-file'); }
  const { width, height, depth, mode, channels } = hdr, notes = [];
  if (!width || !height) throw friendly(NOT_PSD, 'bad-file');
  if (depth === 32) throw friendly('This Photoshop picture uses 32 bits per colour, which Paint cannot open yet. In Photoshop use Image > Mode > 16 Bits/Channel or 8 Bits/Channel and save it again.', 'unsupported');
  if (depth === 1) throw friendly('This Photoshop picture is a black-and-white bitmap, which Paint cannot open yet. In Photoshop use Image > Mode > Grayscale and save it again.', 'unsupported');
  if (![8, 16].includes(depth)) throw friendly(NOT_PSD, 'bad-file');
  if (width * height * 4 > MAX_LAYER_BYTES) throw friendly(TOO_BIG, 'too-big');
  if (hdr.psb) notes.push('This is a large-document (PSB) file.');
  const doc = { width, height, layers: [], notes };
  // resolution
  try {
    await p.walkResources(read, where.resources.off, where.resources.len, async (id, off, len) => {
      if (id === 1005 && len >= 16) { const r = p.resolutionFrom(await read(off, 16)); if (r && r.x > 0) doc.resolution = Math.round(r.x * 100) / 100; }
    });
  } catch { /* resources are optional */ }
  if (depth === 16) notes.push('This picture has 16 bits per colour; Paint works with 8 bits, so the colours were converted.');
  const info = await p.readLayerInfo(read, size, hdr, where.layers);
  const rgbLike = mode === 3 || mode === 1;
  if (!info.records.length || !rgbLike) {
    if (!rgbLike) notes.push(`This picture uses the ${({ 0: 'Bitmap', 2: 'Indexed Colour', 4: 'CMYK', 7: 'Multichannel', 8: 'Duotone', 9: 'Lab' })[mode] || 'unusual'} colour mode, so it is shown as one flat picture without its layers. Convert it to RGB in Photoshop to keep the layers.`);
    doc.layers.push(await compositeLayer(read, size, hdr, where, info.mergedAlpha));
    return doc;
  }
  // ---- layers ----
  const recs = info.records;
  let total = 0;
  for (const r of recs) { if (r.divider || r.isAdjustment) continue; total += Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top); }
  checkBudget(total);
  // group paths: walk from the top layer down
  const stackOf = new Array(recs.length), stack = [];
  for (let i = recs.length - 1; i >= 0; i--) {
    const r = recs[i];
    if (r.divider === 1 || r.divider === 2) { stack.push({ name: r.name, visible: r.visible, opacity: r.opacity / 255, blend: r.groupBlendKey || r.blendKey }); stackOf[i] = null; }
    else if (r.divider === 3) { stack.pop(); stackOf[i] = null; }
    else stackOf[i] = stack.slice();
  }
  // channel data positions
  let cursor = info.dataStart;
  const unknownBlend = new Set(); let nAdj = 0, nSmart = 0, nFx = 0, nClip = 0, nGroupOpacity = 0, nGroupBlend = 0, nHiddenSkipped = 0;
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i], start = cursor;
    for (const c of r.channels) cursor += c.len;
    if (cursor > size) throw friendly('This Photoshop file is cut short or damaged. The layers before the damage could not be read.', 'damaged');
    if (r.divider) continue;
    if (r.isAdjustment) { nAdj++; continue; }
    const w = Math.max(0, r.right - r.left), h = Math.max(0, r.bottom - r.top);
    const group = stackOf[i], names = group.map(g => g.name);
    let visible = r.visible && group.every(g => g.visible), opacity = r.opacity / 255 * (r.fillOpacity / 255);
    for (const g of group) { if (g.opacity < 1) { opacity *= g.opacity; nGroupOpacity++; } }
    let blend = p.KEY_TO_BLEND[r.blendKey];
    if (!blend) { blend = 'normal'; unknownBlend.add(p.KEY_NAMES[r.blendKey] || r.blendKey.trim()); }
    if (blend !== 'normal' && group.some(g => g.blend && g.blend !== 'pass')) nGroupBlend++;
    if (r.clipping) nClip++;
    if (r.isSmart) nSmart++;
    if (r.hasEffects) nFx++;
    const L = { name: r.name, x: r.left, y: r.top, width: w, height: h, data: null, opacity, visible, blend };
    if (names.length) L.group = names;
    if (r.protect && ((r.protect & 0x80000000) || (r.protect & 2))) L.locked = true;
    // pixels
    const chans = new Map(); let at = start;
    for (const c of r.channels) { chans.set(c.id, { at, len: c.len }); at += c.len; }
    if (w && h) {
      const data = new Uint8ClampedArray(w * h * 4);
      const colorIds = mode === 1 ? [0] : [0, 1, 2];
      for (let k = 0; k < colorIds.length; k++) {
        const ch = chans.get(colorIds[k]); if (!ch || ch.len < 2) { if (k === 0 || mode === 3) continue; continue; }
        const plane = await p.decodeChannel(await read(ch.at, ch.len), w, h, depth, hdr.psb);
        if (mode === 1) { for (let q = 0; q < plane.length; q++) { const v = plane[q]; data[q * 4] = v; data[q * 4 + 1] = v; data[q * 4 + 2] = v; } }
        else for (let q = 0; q < plane.length; q++) data[q * 4 + k] = plane[q];
      }
      const a = chans.get(-1);
      if (a && a.len >= 2) { const plane = await p.decodeChannel(await read(a.at, a.len), w, h, depth, hdr.psb); for (let q = 0; q < plane.length; q++) data[q * 4 + 3] = plane[q]; }
      else for (let q = 0; q < w * h; q++) data[q * 4 + 3] = 255;
      L.data = data;
    } else { L.x = 0; L.y = 0; L.width = 1; L.height = 1; L.data = new Uint8ClampedArray(4); }
    // mask
    const mc = chans.get(-2) || chans.get(-3), m = r.mask;
    if (mc && m && mc.len > 2) {
      const rect = (chans.get(-2) ? m : (m.realRect || m)), mw = rect.right - rect.left, mh = rect.bottom - rect.top;
      if (mw > 0 && mh > 0 && mw * mh <= 2e9 / 8) {
        const plane = await p.decodeChannel(await read(mc.at, mc.len), mw, mh, depth, hdr.psb);
        const def = chans.get(-2) ? m.defaultColor : (m.realDefault ?? 0);
        let mask = { x: rect.left, y: rect.top, width: mw, height: mh, data: plane, enabled: !(m.flags & 2) };
        if (def !== 0 && L.width * L.height > 1) {   // outside the mask rectangle the default shows: widen the mask over the layer
          const x0 = Math.min(rect.left, L.x), y0 = Math.min(rect.top, L.y), x1 = Math.max(rect.left + mw, L.x + L.width), y1 = Math.max(rect.top + mh, L.y + L.height);
          const W = x1 - x0, H = y1 - y0;
          if (W * H <= (L.width * L.height) * 4 + 1e6) {
            const big = new Uint8Array(W * H).fill(def);
            for (let y = 0; y < mh; y++) big.set(plane.subarray(y * mw, (y + 1) * mw), (y + rect.top - y0) * W + (rect.left - x0));
            mask = { x: x0, y: y0, width: W, height: H, data: big, enabled: mask.enabled };
          }
        }
        L.mask = mask;
      }
    }
    if (r.isText) { const t = p.textInfo(r.blocks.TySh || r.blocks.tySh); if (t) L.text = t; }
    doc.layers.push(L);
  }
  if (nAdj) notes.push(`${nAdj} adjustment layer${nAdj > 1 ? 's were' : ' was'} left out (Paint cannot apply Photoshop adjustment layers). The pictures themselves are unchanged.`);
  if (nSmart) notes.push(`${nSmart} smart object${nSmart > 1 ? 's were' : ' was'} opened as ordinary picture layers.`);
  if (nFx) notes.push(`Layer styles (shadows, strokes, glows) on ${nFx} layer${nFx > 1 ? 's' : ''} are not shown.`);
  if (nClip) notes.push(`${nClip} layer${nClip > 1 ? 's use' : ' uses'} a clipping mask, which Paint shows as an ordinary layer.`);
  if (nGroupOpacity) notes.push('Folder opacity was multiplied into the layers inside the folder.');
  if (nGroupBlend) notes.push('Some Photoshop folders are not set to Pass Through. Paint blends the layers inside them directly with the layers below, so the result can look different from Photoshop.');
  if (unknownBlend.size) notes.push(`Blend mode${unknownBlend.size > 1 ? 's' : ''} ${[...unknownBlend].join(', ')} ${unknownBlend.size > 1 ? 'are' : 'is'} not available in Paint; the layer${unknownBlend.size > 1 ? 's use' : ' uses'} Normal instead.`);
  if (!doc.layers.length) doc.layers.push(await compositeLayer(read, size, hdr, where, info.mergedAlpha));
  return doc;
}

// The flat picture of the file (also used for modes whose layers are not read).
async function compositeLayer(read, size, hdr, where, mergedAlpha) {
  const p = P(), { width, height, channels, depth, mode } = hdr, bps = depth / 8;
  checkBudget(width * height * 2);
  const comp = p.u16(await read(where.imageData, 2), 0);
  if (comp > 1) throw friendly('This Photoshop file stores its flat picture in a way Paint cannot read yet.', 'unsupported');
  const idx = await p.indexImageData(read, size, hdr, where.imageData, bps);
  const plane = async (c) => { const out = new Uint8Array(width * height); for (let y = 0; y < height; y++) { const row = await idx.row(c, y); if (bps === 1) out.set(row, y * width); else for (let x = 0; x < width; x++) out[y * width + x] = Math.round((row[2 * x] * 256 + row[2 * x + 1]) / 257); } return out; };
  const data = new Uint8ClampedArray(width * height * 4), n = width * height;
  const base = ({ 1: 1, 2: 1, 3: 3, 4: 4, 7: 1, 8: 1, 9: 3 })[mode] || 1;
  const pl = []; for (let c = 0; c < Math.min(channels, base + 1); c++) pl.push(await plane(c));
  const alpha = mergedAlpha && channels > base ? pl[base] : null;
  let pal = null; if (mode === 2 && where.colorMode.len >= 768) pal = await read(where.colorMode.off, 768);
  for (let i = 0; i < n; i++) {
    let r, g, b;
    if (mode === 3) { r = pl[0][i]; g = pl[1][i]; b = pl[2][i]; }
    else if (mode === 4) { const k = pl[3][i] / 255; r = pl[0][i] * k; g = pl[1][i] * k; b = pl[2][i] * k; }
    else if (mode === 2 && pal) { const v = pl[0][i]; r = pal[v]; g = pal[256 + v]; b = pal[512 + v]; }
    else if (mode === 9) { [r, g, b] = labToRgb(pl[0][i] / 255 * 100, pl[1][i] - 128, pl[2][i] - 128); }
    else { r = g = b = pl[0][i]; }
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = alpha ? alpha[i] : 255;
  }
  return { name: 'Background', x: 0, y: 0, width, height, data, opacity: 1, visible: true, blend: 'normal' };
}
function labToRgb(L, a, b) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200, f = t => t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29);
  const X = .9642 * f(fx), Y = f(fy), Z = .8249 * f(fz);   // D50
  const lin = [3.1338561 * X - 1.6168667 * Y - .4906146 * Z, -.9787684 * X + 1.9161415 * Y + .0334540 * Z, .0719453 * X - .2289914 * Y + 1.4052427 * Z];
  return lin.map(c => clamp(Math.round(255 * (c <= .0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - .055))));
}

// ======================================================= WRITE =======================================================
const enc = new TextEncoder();
const be = (n, bytes) => { const o = new Uint8Array(bytes); for (let i = bytes - 1; i >= 0; i--) { o[i] = n % 256; n = Math.floor(n / 256); } return o; };
const sig = (s) => enc.encode(s);
const pad4 = (b) => { const n = (4 - b.length % 4) % 4; if (!n) return b; const o = new Uint8Array(b.length + n); o.set(b); return o; };
const cat = (arr) => { let n = 0; for (const a of arr) n += a.length; const o = new Uint8Array(n); let p = 0; for (const a of arr) { o.set(a, p); p += a.length; } return o; };
const MAX_PSD = 30000;
export const PSD_TOO_LARGE = 'Photoshop (PSD) files can be at most 30,000 pixels wide or tall. Make the picture smaller, or save it as an ORA file instead.';

function block(key, data, long) { const d = pad4(data); return [sig('8BIM'), sig(key), be(d.length, 4), d]; }
function unicodeName(name) { const u = new Uint8Array(4 + name.length * 2 + 2); u.set(be(name.length + 1, 4)); for (let i = 0; i < name.length; i++) { u[4 + i * 2] = name.charCodeAt(i) >> 8; u[5 + i * 2] = name.charCodeAt(i) & 255; } return u; }
function pascal(name) { let s = ''; for (const ch of name) s += ch.charCodeAt(0) < 128 && ch.charCodeAt(0) >= 32 ? ch : '?'; s = s.slice(0, 31); const o = new Uint8Array(1 + s.length); o[0] = s.length; for (let i = 0; i < s.length; i++) o[1 + i] = s.charCodeAt(i); const n = (4 - o.length % 4) % 4; return n ? cat([o, new Uint8Array(n)]) : o; }
// One channel as it is stored in a layer: u16 compression (1 = RLE), row lengths, rows.
function rleChannel(plane, w, h) {
  const p = P(), rows = [], lens = new Uint8Array(h * 2); let tot = 0;
  for (let y = 0; y < h; y++) { const e = p.packRow(plane.subarray(y * w, (y + 1) * w)); rows.push(e); lens[y * 2] = e.length >> 8; lens[y * 2 + 1] = e.length & 255; tot += e.length; }
  if (rows.some(r => r.length > 65535)) throw Error('row too long');
  const out = new Uint8Array(2 + h * 2 + tot); out[1] = 1; out.set(lens, 2); let o = 2 + h * 2; for (const r of rows) { out.set(r, o); o += r.length; }
  return out;
}
const emptyChannel = () => new Uint8Array(2);

// records: [{head: Uint8Array parts joined, channels: [Uint8Array]}] built bottom -> top
function layerRecord(opts) {
  const { rect, chan, blend, opacity, flags, name, extraBlocks, mask } = opts;
  const parts = [be(rect.top >>> 0, 4), be(rect.left >>> 0, 4), be(rect.bottom >>> 0, 4), be(rect.right >>> 0, 4), be(chan.length, 2)];
  for (const c of chan) parts.push(be(c.id & 0xffff, 2), be(c.data.length, 4));
  parts.push(sig('8BIM'), sig(blend), new Uint8Array([opacity, 0, flags, 0]));
  const maskBytes = mask ? cat([be(mask.top >>> 0, 4), be(mask.left >>> 0, 4), be(mask.bottom >>> 0, 4), be(mask.right >>> 0, 4), new Uint8Array([0, mask.flags, 0, 0])]) : new Uint8Array(0);
  const extra = cat([be(maskBytes.length, 4), maskBytes, be(0, 4), pascal(name), ...extraBlocks.flat()]);
  parts.push(be(extra.length, 4), extra);
  return cat(parts);
}
export async function writePsd(doc) {
  const p = P();
  if (doc.width > MAX_PSD || doc.height > MAX_PSD) throw friendly(PSD_TOO_LARGE, 'too-big');
  let raw = 0; for (const L of doc.layers) raw += L.width * L.height * 4;
  if (raw + doc.width * doc.height * 4 > 1.9 * 1024 ** 3) throw friendly('This picture is too big to save as a Photoshop (PSD) file, which is limited to 2 GB. Save it as an ORA file instead, or flatten some layers.', 'too-big');
  const recs = [], datas = []; let nextId = 1;
  const pushRec = (o, channelData) => { recs.push(layerRecord(o)); for (const c of o.chan) datas.push(c.data); };
  const dividerRec = (name, type, blendKey) => ({ rect: { top: 0, left: 0, bottom: 0, right: 0 }, chan: [-1, 0, 1, 2].map(id => ({ id, data: emptyChannel() })), blend: blendKey, opacity: 255, flags: type === 3 ? 10 : 0, name, mask: null,
    extraBlocks: [block('luni', unicodeName(name)), block('lsct', cat([be(type, 4), sig('8BIM'), sig('pass')])), block('lyid', be(nextId++, 4))] });
  let open = [];
  const closeTo = (n) => { while (open.length > n) { const name = open.pop(); const o = dividerRec(name, 1, 'pass'); pushRec(o); } };
  for (const L of doc.layers) {
    const g = L.group || [];
    let common = 0; while (common < open.length && common < g.length && open[common] === g[common]) common++;
    closeTo(common);
    for (let i = common; i < g.length; i++) { pushRec(dividerRec('</Layer group>', 3, 'norm')); open.push(g[i]); }
    const w = L.width, h = L.height, px = L.data, chan = [];
    const hasPx = w > 0 && h > 0;
    const planes = [3, 0, 1, 2];   // alpha first (-1), then R G B
    const ids = [-1, 0, 1, 2];
    for (let k = 0; k < 4; k++) {
      if (!hasPx) { chan.push({ id: ids[k], data: emptyChannel() }); continue; }
      const plane = new Uint8Array(w * h); for (let q = 0; q < plane.length; q++) plane[q] = px[q * 4 + planes[k]];
      chan.push({ id: ids[k], data: rleChannel(plane, w, h) });
    }
    let mask = null;
    if (L.mask && L.mask.width > 0 && L.mask.height > 0) {
      const m = L.mask; chan.push({ id: -2, data: rleChannel(m.data, m.width, m.height) });
      mask = { top: m.y, left: m.x, bottom: m.y + m.height, right: m.x + m.width, flags: m.enabled === false ? 2 : 0 };
    }
    const blocks = [block('luni', unicodeName(L.name || 'Layer')), block('lyid', be(nextId++, 4))];
    if (L.locked) blocks.push(block('lspf', be(0x80000000, 4)));
    pushRec({ rect: hasPx ? { top: L.y, left: L.x, bottom: L.y + h, right: L.x + w } : { top: 0, left: 0, bottom: 0, right: 0 }, chan, blend: p.BLEND_TO_KEY[isBlend(L.blend) ? L.blend : 'normal'] || 'norm',
      opacity: Math.round(clamp((L.opacity ?? 1) * 255)), flags: L.visible === false ? 2 : 0, name: L.name || 'Layer', mask, extraBlocks: blocks });
  }
  closeTo(0);
  // merged picture
  const flat = flatten(doc), W = doc.width, H = doc.height, mrows = [], mlens = new Uint8Array(4 * H * 2); let mtot = 0, ri = 0;
  for (let c = 0; c < 4; c++) { const ch = [0, 1, 2, 3][c], plane = new Uint8Array(W); for (let y = 0; y < H; y++) { for (let x = 0; x < W; x++) plane[x] = flat[(y * W + x) * 4 + ch]; const e = p.packRow(plane); mrows.push(e); mlens[ri * 2] = e.length >> 8; mlens[ri * 2 + 1] = e.length & 255; ri++; mtot += e.length; } }
  const dpi = doc.resolution > 0 ? doc.resolution : 72, fx = Math.round(dpi * 65536);
  const res = (() => { const r = cat([be(fx, 4), be(1, 2), be(1, 2), be(fx, 4), be(1, 2), be(1, 2)]); return cat([sig('8BIM'), be(1005, 2), new Uint8Array([0, 0]), be(r.length, 4), r]); })();
  const nl = recs.length;
  const info = [be(nl ? 65536 - nl : 0, 2), ...recs, ...datas]; let infoLen = 0; for (const a of info) infoLen += a.length;
  const padInfo = new Uint8Array((4 - infoLen % 4) % 4);
  const layerSection = [be(infoLen + padInfo.length, 4), ...info, padInfo, be(0, 4)];
  let lsLen = 0; for (const a of layerSection) lsLen += a.length;
  const header = cat([sig('8BPS'), be(1, 2), new Uint8Array(6), be(4, 2), be(H, 4), be(W, 4), be(8, 2), be(3, 2), be(0, 4), be(res.length, 4), res, be(lsLen, 4)]);
  const out = [header, ...layerSection, be(1, 2), mlens, ...mrows];
  return new Blob(out, { type: 'image/vnd.adobe.photoshop' });
}
