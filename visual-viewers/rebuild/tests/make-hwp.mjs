// Authors a small HWP 5.x binary file for the tests (own CFB writer + records), written from the public format description.
import zlib from 'node:zlib';

const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const w16 = s => { const o = []; for (let i = 0; i < s.length; i++) o.push(...u16(s.charCodeAt(i))); return o; };
export function rec(tag, level, data) {
  data = Uint8Array.from(data);
  const head = data.length >= 4095 ? [...u32(tag | level << 10 | 4095 << 20), ...u32(data.length)] : u32(tag | level << 10 | data.length << 20);
  return [...head, ...data];
}
const ctrlId = s => [s.charCodeAt(3), s.charCodeAt(2), s.charCodeAt(1), s.charCodeAt(0)];
const extCtrl = (code, id) => [...u16(code), ...ctrlId(id), 0, 0, 0, 0, 0, 0, 0, 0, ...u16(code)];

// ---- CFB v3 writer --------------------------------------------------------------------------------------------------
export function cfb(tree) {
  // tree: {name, children:[...]} storages or {name, data}
  const entries = [{name: 'Root Entry', type: 5, children: tree}];
  const flat = [entries[0]];
  const assign = (node) => { for (const c of node.children) { c.type = c.children ? 1 : 2; flat.push(c); } for (const c of node.children) if (c.children) assign(c); };
  assign(entries[0]);
  // sibling trees
  const cmp = (a, b) => a.name.length - b.name.length || (a.name.toUpperCase() < b.name.toUpperCase() ? -1 : 1);
  const build = (list) => { if (!list.length) return -1; list = [...list].sort(cmp); const mid = list.length >> 1; const n = list[mid]; n.left = build(list.slice(0, mid)); n.right = build(list.slice(mid + 1)); return flat.indexOf(n); };
  const link = node => { node.child = node.children ? build(node.children) : -1; if (node.children) for (const c of node.children) link(c); };
  link(entries[0]);
  // mini stream
  const mini = [], miniFat = [];
  for (const e of flat) {
    if (e.type !== 2) continue;
    e.data = Uint8Array.from(e.data);
    if (e.data.length < 4096) {
      e.mini = true; e.start = e.data.length ? miniFat.length : 0xfffffffe;
      const n = Math.ceil(e.data.length / 64);
      for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? 0xfffffffe : miniFat.length + 1);
      const padded = new Uint8Array(n * 64); padded.set(e.data); mini.push(padded);
    }
  }
  const miniBytes = Buffer.concat(mini.map(b => Buffer.from(b)));
  // sector layout: [FAT...][miniFAT][dir][miniStream][big streams]
  const nDirSect = Math.ceil(flat.length / 4);
  const nMiniFatSect = Math.ceil(miniFat.length / 128);
  const nMiniSect = Math.ceil(miniBytes.length / 512);
  const big = flat.filter(e => e.type === 2 && !e.mini);
  const bigSects = big.map(e => Math.ceil(e.data.length / 512));
  const fixed = nMiniFatSect + nDirSect + nMiniSect + bigSects.reduce((a, b) => a + b, 0);
  let nFat = 1, nDifat = 0; while (nFat * 128 < fixed + nDifat + nFat) { nFat++; nDifat = nFat > 109 ? Math.ceil((nFat - 109) / 127) : 0; } // files over ~7 MB need DIFAT sectors
  let next = nFat + nDifat; const fat = [];
  const alloc = (n) => { const start = next; for (let i = 0; i < n; i++) fat[next + i] = i === n - 1 ? 0xfffffffe : next + i + 1; next += n; return n ? start : 0xfffffffe; };
  const miniFatStart = alloc(nMiniFatSect), dirStart = alloc(nDirSect), miniStart = alloc(nMiniSect);
  big.forEach((e, i) => { e.start = alloc(bigSects[i]); });
  for (let i = 0; i < nFat; i++) fat[i] = 0xfffffffd;
  for (let i = 0; i < nDifat; i++) fat[nFat + i] = 0xfffffffc;
  const total = next;
  const out = Buffer.alloc((total + 1) * 512, 0);
  const H = Buffer.alloc(512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(H, 0);
  H.writeUInt16LE(0x3e, 24); H.writeUInt16LE(3, 26); H.writeUInt16LE(0xfffe, 28); H.writeUInt16LE(9, 30); H.writeUInt16LE(6, 32);
  H.writeUInt32LE(0, 40); H.writeUInt32LE(nFat, 44); H.writeUInt32LE(dirStart, 48); H.writeUInt32LE(4096, 56);
  H.writeUInt32LE(nMiniFatSect ? miniFatStart : 0xfffffffe, 60); H.writeUInt32LE(nMiniFatSect, 64); H.writeUInt32LE(nDifat ? nFat : 0xfffffffe, 68); H.writeUInt32LE(nDifat, 72);
  for (let i = 0; i < 109; i++) H.writeUInt32LE(i < nFat ? i : 0xffffffff, 76 + 4 * i);
  H.copy(out, 0);
  const sec = i => (i + 1) * 512;
  for (let j = 0; j < nDifat; j++) { for (let k = 0; k < 127; k++) { const id = 109 + j * 127 + k; out.writeUInt32LE(id < nFat ? id : 0xffffffff, sec(nFat + j) + 4 * k); } out.writeUInt32LE(j + 1 < nDifat ? nFat + j + 1 : 0xfffffffe, sec(nFat + j) + 508); }
  for (let i = 0; i < nFat * 128; i++) out.writeUInt32LE(fat[i] === undefined ? 0xffffffff : fat[i] >>> 0, sec(0) + 4 * i);
  for (let i = 0; i < nMiniFatSect * 128; i++) out.writeUInt32LE(miniFat[i] === undefined ? 0xffffffff : miniFat[i], sec(miniFatStart) + 4 * i);
  // directory
  const root = flat[0]; root.start = nMiniSect ? miniStart : 0xfffffffe; root.size = miniBytes.length;
  flat.forEach((e, i) => {
    const b = Buffer.alloc(128, 0), nm = Buffer.from(e.name + '\0', 'utf16le');
    nm.copy(b, 0); b.writeUInt16LE(nm.length, 64); b[66] = e.type; b[67] = 1;
    b.writeInt32LE(e.left ?? -1, 68); b.writeInt32LE(e.right ?? -1, 72); b.writeInt32LE(e.child ?? -1, 76);
    if (e.type === 2) { b.writeUInt32LE(e.mini && !e.data.length ? 0xfffffffe : e.start, 116); b.writeUInt32LE(e.data.length, 120); }
    else if (e.type === 5) { b.writeUInt32LE(e.start, 116); b.writeUInt32LE(e.size, 120); }
    else b.writeUInt32LE(0, 116);
    b.copy(out, sec(dirStart) + i * 128);
  });
  miniBytes.copy(out, sec(miniStart));
  for (const e of big) Buffer.from(e.data).copy(out, sec(e.start));
  return out;
}

// ---- HWP content ----------------------------------------------------------------------------------------------------
// doc: {compress, fonts:[], charShapes:[{face,height,color(BGR int),bold,italic,underline}], paraShapes:[{align}], sections:[[paraSpec]], pngs:{id: Buffer}}
// paraSpec: {ps, text, shapes:[[pos,cs]], table:{rows, cols, cells:[{col,row,paras:[paraSpec]}]}, pic:{bin,w,h}, secd:true}
function para(p, level) {
  const out = [];
  const units = [];
  if (p.secd) { units.push(...extCtrl(2, 'secd'), ...extCtrl(2, 'cold')); }
  if (p.table) units.push(...extCtrl(11, 'tbl '));
  if (p.pic) units.push(...extCtrl(11, 'gso '));
  if (p.obj) units.push(...extCtrl(p.obj.code || 11, p.obj.id)); // other objects: {id:'eqed'|'gso ', w, h, kid: 0x4c|0x54 (child record tag)} or a header/footer {id:'head', code:16}
  units.push(...w16(p.text || ''), ...u16(13));
  const nchars = units.length / 2;
  out.push(...rec(0x42, level, [...u32(nchars), ...u32(0), ...u16(p.ps || 0), 0, 0, ...u16((p.shapes || [[0, 0]]).length), ...u16(0), ...u16(1), ...u32(0)]));
  out.push(...rec(0x43, level + 1, units));
  out.push(...rec(0x44, level + 1, (p.shapes || [[0, 0]]).flatMap(([a, b]) => [...u32(a), ...u32(b)])));
  // line segment: text start, y, line height, text height, baseline, spacing, column start, width, flags (an inline picture makes the line as tall as the picture)
  { const lh = p.pic && (p.pic.attr ?? 1) & 1 ? p.pic.h : 1000; out.push(...rec(0x45, level + 1, [...u32(0), ...u32(0), ...u32(lh), ...u32(lh), ...u32(Math.round(lh * 0.85)), ...u32(600), ...u32(0), ...u32(42520), ...u32(0)])); }
  if (p.secd) {
    out.push(...rec(0x47, level + 1, [...ctrlId('secd'), ...new Array(30).fill(0)]));
    const g = p.page || {}; // optional page definition override {w,h,ml,mr,mt,mb,hd,ft,gutter,attr}
    out.push(...rec(0x49, level + 2, [...u32(g.w ?? 59528), ...u32(g.h ?? 84188), ...u32(g.ml ?? 8504), ...u32(g.mr ?? 8504), ...u32(g.mt ?? 5668), ...u32(g.mb ?? 4252), ...u32(g.hd ?? 4252), ...u32(g.ft ?? 4252), ...u32(g.gutter ?? 0), ...u32(g.attr ?? 0)]));
    out.push(...rec(0x47, level + 1, [...ctrlId('cold'), ...new Array(10).fill(0)]));
  }
  if (p.table) {
    const t = p.table;
    out.push(...rec(0x47, level + 1, [...ctrlId('tbl '), ...u32(0), ...u32(0), ...u32(0), ...u32(30000), ...u32(4000), ...new Array(24).fill(0)]));
    out.push(...rec(0x4d, level + 2, [...u32(0), ...u16(t.rows), ...u16(t.cols), ...u16(0), ...u16(141), ...u16(141), ...u16(141), ...u16(141), ...t.cells.filter(c => c.col === 0).flatMap(() => u16(1000)), ...u16(1)]));
    for (const c of t.cells) {
      out.push(...rec(0x48, level + 2, [...u16(c.paras.length), ...u16(0), ...u32(0), ...u16(c.col), ...u16(c.row), ...u16(c.cs || 1), ...u16(c.rs || 1), ...u32(15000), ...u32(1000), ...u16(141), ...u16(141), ...u16(141), ...u16(141), ...u16(1)]));
      for (const q of c.paras) out.push(...para(q, level + 2));
    }
  }
  if (p.pic) {
    out.push(...rec(0x47, level + 1, [...ctrlId('gso '), ...u32(((p.pic.attr ?? 1) | (4 << 15) | (2 << 18)) >>> 0), ...u32(p.pic.voff || 0), ...u32(p.pic.hoff || 0), ...u32(p.pic.w), ...u32(p.pic.h), ...u32(p.pic.z || 0), ...new Array(20).fill(0)]));   // attr bit 0 = as a character (default); bits 15-17 / 18-19 = width / height absolute (otherwise rHWP reads them as shares of the paper); see hwp-reader pictureOf
    // shape component: the picture's own ids, offset, group level, versions, initial and current size, flip, angle, centre, then the rendering matrices
    // (identity translation, scale and rotation). Without the sizes and matrices rHWP does not know the size of an inline picture.
    const f64 = (x) => [...new Uint8Array(new Float64Array([x]).buffer)], ident = [1, 0, 0, 0, 1, 0].flatMap(f64);
    const sc = p.pic.shape === false ? new Array(20).fill(0)
      : [...ctrlId('$pic'), ...ctrlId('$pic'), ...u32(0), ...u32(0), ...u16(0), ...u16(0), ...u32(p.pic.w), ...u32(p.pic.h), ...u32(p.pic.w), ...u32(p.pic.h), ...u32(0), ...u16(0), ...u32(p.pic.w >> 1), ...u32(p.pic.h >> 1), ...[...u16(1), ...ident, ...ident, ...ident]];
    out.push(...rec(0x4c, level + 2, sc));
    // PICTURE record: border colour / width / attr, 4 corner x and y, crop rectangle (in the picture's own units, imgDim), padding, contrast / brightness / effect,
    // binary id, then border opacity, instance id, effect flags (0) and the picture's full size (imgDim) as rHWP and Hancom write them.
    const P = p.pic, dim = P.dim || [P.w, P.h], crop = P.crop || [0, 0, dim[0], dim[1]], i32 = (n) => u32(n >>> 0);
    const pd = [...u32(0), ...u32(0), ...u32(0), ...[0, P.w, P.w, 0].flatMap(i32), ...[0, 0, P.h, P.h].flatMap(i32), ...crop.flatMap(i32), ...new Array(8).fill(0), 0, 0, 0, ...u16(P.bin), 0, ...u32(0), ...u32(0), ...u32(dim[0]), ...u32(dim[1])];
    out.push(...rec(0x55, level + 2, pd));
  }
  if (p.obj) {
    out.push(...rec(0x47, level + 1, [...ctrlId(p.obj.id), ...u32(0), ...u32(0), ...u32(0), ...u32(p.obj.w || 0), ...u32(p.obj.h || 0), ...new Array(24).fill(0)]));
    if (p.obj.kid) out.push(...rec(p.obj.kid, level + 2, new Array(20).fill(0)));
    // optional nested paragraphs (header/footer text, or a text box under the shape component): LIST + paragraphs
    if (p.obj.paras) { const L = level + (p.obj.kid ? 3 : 2); out.push(...rec(0x48, L, [...u16(p.obj.paras.length), ...new Array(32).fill(0)])); for (const q of p.obj.paras) out.push(...para(q, L)); }
  }
  return out;
}
export function buildHwp(doc) {
  const comp = doc.compress !== false, z = b => comp ? zlib.deflateRawSync(Buffer.from(b)) : Buffer.from(b);
  const header = Buffer.alloc(256, 0); header.write('HWP Document File', 0, 'latin1'); header.writeUInt32LE(0x05000300, 32); header.writeUInt32LE((comp ? 1 : 0) | (doc.flags || 0), 36);
  const di = [];
  di.push(...rec(0x10, 0, [...u16(doc.sectionCount ?? 0), ...new Array(24).fill(0)])); // DOCUMENT_PROPERTIES: section count first
  { const idm = new Array(72).fill(0); (doc.faceCounts || []).forEach((n, i) => idm.splice(4 + 4 * i, 4, ...u32(n))); di.push(...rec(0x11, 0, idm)); } // faceCounts: fonts per language group

  for (const [id, b] of Object.entries(doc.pngs || {})) di.push(...rec(0x12, 1, [...u16(1), ...u16(+id), ...u16(3), ...w16('png')]));
  for (const f of doc.fonts) di.push(...rec(0x13, 1, [0, ...u16(f.length), ...w16(f)]));
  for (const c of doc.charShapes) {
    const d = new Array(72).fill(0); d[0] = c.face & 255; for (let i = 0; i < 7; i++) { d[14 + i] = 100; d[28 + i] = 0; d[21 + i] = 0; d[35 + i] = 100; }
    if (c.faces) c.faces.forEach((f, i) => { d[2 * i] = f & 255; }); // per-language face ids
    const attr = (c.italic ? 1 : 0) | (c.bold ? 2 : 0) | (c.underline ? 1 << 2 : 0);
    d.splice(42, 4, ...u32(c.height)); d.splice(46, 4, ...u32(attr)); d.splice(52, 4, ...u32(c.color || 0));
    di.push(...rec(0x15, 1, d));
  }
  // paraShape: {align, line (legacy value at 24), lineType (legacy attr1 bits 0-1), type3/line3 (5.0.2.5+ attr3 bits 0-4 at 46, value at 50), len}
  for (const p of doc.paraShapes) { const d = new Array(p.len ?? 54).fill(0); d.splice(0, 4, ...u32((p.align ?? 0) << 2 | (p.lineType ?? 0))); d.splice(24, 4, ...u32(p.line ?? 160)); if (p.line3 !== undefined) { d.splice(46, 4, ...u32(p.type3 ?? 0)); d.splice(50, 4, ...u32(p.line3)); } di.push(...rec(0x19, 1, d.slice(0, p.len ?? 54))); }
  const tree = [{name: 'FileHeader', data: header}, {name: 'DocInfo', data: z(di)}];
  if (doc.prvImage) tree.push({name: 'PrvImage', data: doc.prvImage}); // optional first-page thumbnail (a PNG)
  tree.push({name: 'BodyText', children: doc.sections.map((s, i) => ({name: 'Section' + i, data: z(s.flatMap(p => para(p, 0)))}))});
  const ids = Object.keys(doc.pngs || {});
  if (ids.length) tree.push({name: 'BinData', children: ids.map(id => ({name: 'BIN' + (+id).toString(16).toUpperCase().padStart(4, '0') + '.png', data: z(doc.pngs[id])}))});
  return cfb(tree);
}
