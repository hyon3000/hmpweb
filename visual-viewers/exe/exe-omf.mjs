// HMP executable viewer: Intel OMF object modules and OMF libraries (MIT). Parse only; nothing is run.
// Layouts follow the public Intel/TIS OMF 1.1 description (records: type, length, data, checksum).
// Where a detail is recalled rather than checked against the printed spec it is marked "unverified" in the notes.
import { Src, cstr, hex } from './exe-core.mjs?v=eb1f56c6';
import { winList, undecorate, implibHandle, buildImplibTab } from './exe-implib.mjs?v=7172e319';
const REC_CAP = 2000000, SYM_CAP = 1000000, LID_MAX = 4 << 20, SEG_BASE = 4294967296;
const T_NAME = { 0x80: 'THEADR', 0x82: 'LHEADR', 0x88: 'COMENT', 0x8a: 'MODEND', 0x8b: 'MODEND32', 0x8c: 'EXTDEF', 0x8e: 'TYPDEF', 0x90: 'PUBDEF', 0x91: 'PUBDEF32', 0x94: 'LINNUM', 0x95: 'LINNUM32', 0x96: 'LNAMES', 0x98: 'SEGDEF', 0x99: 'SEGDEF32', 0x9a: 'GRPDEF', 0x9c: 'FIXUPP', 0x9d: 'FIXUPP32', 0xa0: 'LEDATA', 0xa1: 'LEDATA32', 0xa2: 'LIDATA', 0xa3: 'LIDATA32', 0xb0: 'COMDEF', 0xb2: 'BAKPAT', 0xb3: 'BAKPAT32', 0xb4: 'LEXTDEF', 0xb5: 'LEXTDEF32', 0xb6: 'LPUBDEF', 0xb7: 'LPUBDEF32', 0xc2: 'COMDAT', 0xc3: 'COMDAT32', 0xc6: 'ALIAS', 0xf0: 'LIBHDR', 0xf1: 'LIBNAM', 0xf2: 'LIBLOC', 0xf3: 'LIBDIC' };
const RN = t => T_NAME[t] || ('Record 0x' + t.toString(16).padStart(2, '0'));
const LOC_SIZE = { 0: 1, 1: 2, 2: 2, 3: 4, 4: 2, 5: 2, 9: 4, 11: 6, 13: 4 };
const LOC_NAME = { 0: 'low byte', 1: '16-bit offset', 2: '16-bit segment base', 3: '16:16 far pointer', 5: '16-bit loader offset', 9: '32-bit offset', 11: '16:32 far pointer', 13: '32-bit loader offset' };
const FRAME_NAME = ['SEGDEF', 'GRPDEF', 'EXTDEF', 'FRAME', 'LOCATION', 'TARGET', '?', '?'];
const COMENT_CLASS = { 0x00: 'Translator', 0x01: 'Copyright', 0x9d: 'Memory model / compiler info', 0x9e: 'DOSSEG flag', 0x9f: 'Default library search', 0xa0: 'Import/export definitions (IMPDEF/EXPDEF)', 0xa1: 'Debug info (CodeView NB0x or other)', 0xa2: 'Linker directive', 0xe9: 'Debug info (Borland, unverified)' };
const COMBINE = { 0: 'private', 2: 'public', 4: 'public', 5: 'stack', 6: 'common', 7: 'public' };
const ALIGN = ['absolute', 'byte', 'word', 'paragraph', 'page', 'dword', '4 KB page', '?'];
const CODE_CLS = /code/i;
const printable = (u, s, e) => { let o = ''; for (let i = s; i < e && i < u.length; i++) o += u[i] >= 32 && u[i] < 127 ? String.fromCharCode(u[i]) : (u[i] === 9 ? ' ' : '.'); return o; };
const u16 = (u, p) => (u[p] | (u[p + 1] << 8)) >>> 0;
const u32 = (u, p) => (u16(u, p) + u16(u, p + 2) * 65536) >>> 0;
// Variable-length OMF index: 1 byte, or 2 bytes when the first byte has bit 7 set.
function idx(u, p) { if (p >= u.length) return [0, p + 1]; if (u[p] & 0x80) return [((u[p] & 0x7f) << 8) | (u[p + 1] | 0), p + 2]; return [u[p], p + 1]; }
// Numeric field used by COMDEF: small value, or 0x81/0x84/0x88 with 2/3/4 bytes.
function num(u, p) { const b = u[p]; if (b === undefined) return [0, p + 1]; if (b < 0x81) return [b, p + 1]; const n = b === 0x81 ? 2 : b === 0x84 ? 3 : b === 0x88 ? 4 : 0; let v = 0; for (let k = 0; k < n; k++) v += (u[p + 1 + k] | 0) * Math.pow(256, k); return [v, p + 1 + n]; }
function lstr(u, p) { const n = u[p] | 0; return [printable(u, p + 1, p + 1 + n), p + 1 + n]; }
const segVA = i => (i - 1) * SEG_BASE;
const ALL_REC_CHK = (u) => { let s = 0; for (let i = 0; i < u.length; i++) s += u[i]; return (s & 255) === 0; };
// ---------- sniffing ----------
export async function omfSniffLib(src, head) {
  if (head[0] !== 0xf0 || src.size < 16) return false;
  const L = u16(head, 1), page = L + 3; if (L < 8 || page < 16 || page > 32768 || (page & (page - 1))) return false;
  if (page > src.size) return false; const rec = await src.read(0, page); if (rec.length < page || !ALL_REC_CHK(rec)) return false;
  const dictOff = u32(rec, 3); return dictOff >= page && dictOff < src.size && dictOff % page === 0;
}
export async function omfSniffObj(src, head) {
  if (head[0] !== 0x80 && head[0] !== 0x82) return false; if (src.size < 5) return false;
  const L = u16(head, 1); if (L < 2 || 3 + L > src.size) return false;
  const rec = await src.read(0, 3 + L); if (rec.length < 3 + L || !ALL_REC_CHK(rec)) return false;
  const nl = rec[3]; if (nl !== L - 2) return false; for (let i = 4; i < 4 + nl; i++) if (rec[i] < 32 || rec[i] > 126) return false;
  const p2 = 3 + L; if (p2 + 3 <= src.size) { const h = await src.read(p2, 3); if ((h[0] & 0x80) === 0 || h[0] > 0xff) return false; }
  return true;
}
// ---------- object module walk ----------
function fixdata(d, p, is32, st) {
  const fd = d[p++] | 0; const F = (fd >> 7) & 1, FM = (fd >> 4) & 7, T = (fd >> 3) & 1, P = (fd >> 2) & 1, TG = fd & 3;
  let frame, target, disp = 0;
  if (F) frame = { m: 'thread', t: FM & 3, d: null }; else { let v = null; if (FM <= 2) [v, p] = idx(d, p); else if (FM === 3) { v = u16(d, p); p += 2; } frame = { m: FM, d: v }; }
  if (T) target = { m: 'thread', t: TG, d: null }; else { let v = null; if (TG <= 2) [v, p] = idx(d, p); else { v = u16(d, p); p += 2; } target = { m: TG, d: v }; }
  if (!P) { disp = is32 ? u32(d, p) : u16(d, p); p += is32 ? 4 : 2; }
  return { next: p, frame: resolveThread(frame, st, 'frame'), target: resolveThread(target, st, 'target'), disp, P };
}
function resolveThread(x, st, which) { if (x.m === 'thread') { const t = (which === 'frame' ? st.thr.frame : st.thr.target)[x.t]; return t ? { m: t.m, d: t.d } : { m: '?', d: null }; } return x; }
function targetDesc(x, st) {
  if (!x) return '?'; if (x.m === 'thread') return 'thread'; const m = x.m;
  if (m === 0) { const s = st.segs[(x.d || 1) - 1]; return 'SEGDEF ' + (s ? (s.name || 'seg' + x.d) : 'seg' + x.d); }
  if (m === 1) { const g = st.grps[(x.d || 1) - 1]; return 'GRPDEF ' + (g ? g.name || 'grp' + x.d : 'grp' + x.d); }
  if (m === 2) { const e = st.exts[(x.d || 1) - 1]; return 'EXTDEF ' + (e ? e.name : '#' + x.d); }
  if (m === 3) return 'FRAME 0x' + (x.d || 0).toString(16);
  return FRAME_NAME[m] || '?';
}
function fixupTxtWithFrame(f, st) { return f.frame.m === 'thread' ? 'thread' : (FRAME_NAME[f.frame.m] || '?') + (f.frame.d != null ? ' ' + (f.frame.m <= 2 ? targetDesc({ m: f.frame.m, d: f.frame.d }, st).split(' ').slice(1).join(' ') : hex(f.frame.d)) : ''); }
function walkFixups(d, is32, st, lastData, recIdx) {
  let p = 0; const n = d.length;
  while (p < n) {
    const b = d[p];
    if (b & 0x80) {
      const loc = (b >> 2) & 0x0f, self = !((b >> 6) & 1), recOff = ((b & 3) << 8) | (d[p + 1] | 0); p += 2;
      const fx = fixdata(d, p, is32, st); p = fx.next;
      if (!lastData) continue;
      const segOff = lastData.off + recOff;
      st.fix.push({ rec: recIdx, seg: lastData.seg, off: segOff, loc, self, frame: fx.frame, target: fx.target, disp: fx.disp, lastKind: lastData.kind });
      if (st.fix.length > REC_CAP) st.capped = true;
    } else {
      const D = (b >> 6) & 1, m = (b >> 2) & 7, t = b & 3; p++;
      let v = null; if (m <= 2) [v, p] = idx(d, p); else if (m === 3) { v = u16(d, p); p += 2; }
      (D ? st.thr.frame : st.thr.target)[t] = { m, d: v };
    }
  }
}
function readFixdataFromBytes(d, st, is32) { return fixdata(d, 0, is32, st); }
async function handleRec(src, st, t, pos, L, rIdx) {
  const dataLen = L - 1;
  const rd = async n => (n > 0 ? src.read(pos + 3, Math.min(n, dataLen)) : new Uint8Array(0));
  switch (t) {
    case 0x80: case 0x82: { const b = await rd(dataLen); const [nm] = lstr(b, 0); if (!st.name) st.name = nm; break; }
    case 0x88: { const b = await rd(Math.min(dataLen, 65536)); const attr = b[0], cls = b[1]; const text = printable(b, 2, b.length); st.comments.push({ cls, attr, text, rec: rIdx, sub: b[2] });
      if (cls === 0xa1 && b[2] === 0x4e && b[3] === 0x42) st.cv++; if (cls === 0xe9) st.tds++; if (cls === 0xa0 && (b[2] === 1 || b[2] === 2)) st.impexp.push({ sub: b[2], text: printable(b, 3, b.length) }); if (cls === 0x9f) st.libs.push(printable(b, 2, b.length)); if (cls === 0x9e) st.dosseg = true; if (cls === 0x00) st.translator = printable(b, 2, b.length); break; }
    case 0x8a: case 0x8b: { const b = await rd(Math.min(dataLen, 64)); st.modEnd = true; if (b[0] & 0x40 && b.length > 1) { try { st.start = readFixdataFromBytes(b.subarray(1), st, t === 0x8b); st.startSeg = st.start.target; } catch (e) { } } st.mainFlag = !!(b[0] & 0x80); break; }
    case 0x8c: case 0xb4: case 0xb5: { const b = await rd(dataLen); let p = 0; const kind = t === 0x8c ? 'EXTDEF' : 'LEXTDEF'; while (p < b.length) { const [nm, q] = lstr(b, p); p = q + 1; st.exts.push({ name: nm, kind }); st.syms.push(kind, nm, 0, 0); st.n.ext++; } break; }
    case 0xb0: { const b = await rd(dataLen); let p = 0; while (p < b.length) { const [nm, q] = lstr(b, p); p = q + 1; const dtype = b[p + 1] | 0; let size = 0; let pp = p + 2; if (dtype === 0x61) { const [c1, a] = num(b, pp); const [c2, bb] = num(b, a); size = c1 * c2; pp = bb; } else { const [c1, a] = num(b, pp); size = c1; pp = a; } p = pp; st.exts.push({ name: nm, kind: 'COMDEF', size }); st.syms.push('COMDEF', nm, 0, size); st.n.ext++; if (p <= 0) break; } break; }
    case 0x90: case 0x91: case 0xb6: case 0xb7: { const b = await rd(dataLen); const w = t & 1; let p = 0; const [, p1] = idx(b, 0); const [seg, p2] = idx(b, p1); p = p2; if (seg === 0) p += 2;
      const kind = (t === 0x90 || t === 0x91) ? 'PUBDEF' : 'LPUBDEF';
      while (p < b.length) { const [nm, q] = lstr(b, p); p = q; const off = w ? u32(b, p) : u16(b, p); p += w ? 4 : 2; p += 1; if (!nm) break;
        st.syms.push(kind, nm, seg, off); st.n.pub++; }
      break; }
    case 0x96: { const b = await rd(dataLen); let p = 0; while (p < b.length) { const [nm, q] = lstr(b, p); st.lnames.push(nm); p = q; if (st.lnames.length > REC_CAP) break; } break; }
    case 0x98: case 0x99: { const b = await rd(dataLen); const w = t === 0x99; const attr = b[0]; let p = 1; const big = (attr >> 1) & 1; let len = w ? u32(b, p) : u16(b, p); p += w ? 4 : 2; if (big && len === 0) len = w ? SEG_BASE : 65536; const A = attr >> 5;
      if (A === 0) p += 3; const [nmI, p2] = idx(b, p); const [clI, p3] = idx(b, p2); const [ovI] = idx(b, p3);
      const name = nmI ? st.lnames[nmI - 1] || '' : '', cls = clI ? st.lnames[clI - 1] || '' : '', ov = ovI ? st.lnames[ovI - 1] || '' : '';
      st.segs.push({ name, cls, ov, len, use32: !!(attr & 1) || w, align: ALIGN[A] || '?', combine: COMBINE[(attr >> 2) & 7] || 'combine ' + ((attr >> 2) & 7), comb: (attr >> 2) & 7, big, code: CODE_CLS.test(cls) || /^_?text$/i.test(name), pieces: 0, ext: 0 });
      break; }
    case 0x9a: { const b = await rd(dataLen); const [gI, p1] = idx(b, 0); const g = { name: gI ? st.lnames[gI - 1] || '' : '', segs: [] }; let p = p1; while (p + 1 < b.length) { if (b[p] === 0xff) { const [sI, q] = idx(b, p + 1); g.segs.push(sI); p = q; } else p++; } st.grps.push(g); break; }
    case 0x9c: case 0x9d: { const is32 = t === 0x9d; const b = await rd(dataLen); walkFixups(b, is32, st, st.last, rIdx); break; }
    case 0xa0: case 0xa1: { const is32 = t === 0xa1; const h = await rd(Math.min(dataLen, 12)); const [seg, p] = idx(h, 0); const off = is32 ? u32(h, p) : u16(h, p); const consumed = p + (is32 ? 4 : 2); const n = dataLen - consumed;
      if (seg > 0 && n >= 0) { st.pieces.push(seg, off, pos + 3 + consumed, n, 0, n); if (st.segs[seg - 1]) st.segs[seg - 1].pieces++; st.last = { seg, off, kind: 'LEDATA' }; st.n.ledata++; st.ledataBytes += n; }
      else st.last = null; break; }
    case 0xa2: case 0xa3: { const is32 = t === 0xa3; const h = await rd(Math.min(dataLen, 12)); const [seg, p] = idx(h, 0); const off = is32 ? u32(h, p) : u16(h, p); const consumed = p + (is32 ? 4 : 2); const n = dataLen - consumed;
      const blk = n > 0 ? await src.read(pos + 3 + consumed, n) : new Uint8Array(0); let size = 0; try { size = lidWalk(blk, 0, is32, null, 0, 0).size; } catch (e) { size = 0; }
      if (seg > 0 && n > 0) { st.pieces.push(seg, off, pos + 3 + consumed, size, is32 ? 2 : 1, n); if (st.segs[seg - 1]) st.segs[seg - 1].pieces++; st.last = { seg, off, kind: 'LIDATA' }; st.n.lidata++; } else st.last = null; break; }
    case 0xb2: case 0xb3: { st.last = null; break; }
    case 0xc2: case 0xc3: { const is32 = t === 0xc3; const h = await rd(Math.min(dataLen, 64)); const attr = h[1] | 0; let p = 3; const off = is32 ? u32(h, p + 0) : u16(h, p); p += is32 ? 4 : 2; const [, pt] = idx(h, p); p = pt; let seg = 0; if ((attr & 0x0f) === 0) { const [, pg] = idx(h, p); const [sg, ps] = idx(h, pg); seg = sg; p = ps; }
      const [nm, pn] = lstr(h, p); const dataStart = pos + 3 + pn; const n = dataLen - pn; st.comdats.push({ name: nm, seg, off }); st.syms.push('COMDAT', nm, seg, off); st.n.comdat++;
      if (seg > 0 && n > 0) { st.pieces.push(seg, off, dataStart, n, 0, n); if (st.segs[seg - 1]) st.segs[seg - 1].pieces++; st.last = { seg, off, kind: 'COMDAT' }; } else st.last = null; break; }
    case 0x94: case 0x95: st.n.linnum++; break;
    case 0x8e: st.n.typdef++; break;
    default: st.unknown.set(t, (st.unknown.get(t) || 0) + 1);
  }
}
// LIDATA block: [repeat count][block count][content]. Block count 0: 1-byte length + bytes (leaf).
// Otherwise block count nested blocks follow; the group is repeated repeat-count times. Writes into out when given.
function lidWalk(b, p, is32, out, w, depth) {
  if (depth > 8 || p + (is32 ? 8 : 4) > b.length) throw new Error('bad LIDATA');
  const rc = is32 ? u32(b, p) : u16(b, p), bc = is32 ? u32(b, p + 4) : u16(b, p + 2); let q = p + (is32 ? 8 : 4);
  if (bc === 0) { const n = b[q] | 0; const size = rc * n; if (out) for (let r = 0; r < rc; r++) for (let k = 0; k < n && w + r * n + k < out.length; k++) out[w + r * n + k] = b[q + 1 + k]; return { size, end: q + 1 + n }; }
  let per = 0, cur = q; for (let k = 0; k < bc && k < 65536 && cur < b.length; k++) { const r = lidWalk(b, cur, is32, out, w + per, depth + 1); per += r.size; cur = r.end; }
  if (out && rc > 1) for (let r = 1; r < rc; r++) for (let k = 0; k < per && w + r * per + k < out.length; k++) out[w + r * per + k] = out[w + k];
  return { size: rc * per, end: cur };
}
// Object module: records index, symbols, segments, fixups, comments. Reads headers only (plus small bodies).
export async function parseOMFObj(src, name) {
  const st = { name: '', lnames: [], segs: [], grps: [], exts: [], syms: [], pieces: [], comdats: [], fix: [], comments: [], impexp: [], libs: [], thr: { frame: [], target: [] }, last: null, start: null, startSeg: null, modEnd: false, mainFlag: false, cv: 0, tds: 0, dosseg: false, translator: '', unknown: new Map(), ledataBytes: 0, capped: false, bad: 0, badAt: -1, n: { pub: 0, ext: 0, ledata: 0, lidata: 0, comdat: 0, linnum: 0, typdef: 0 }, recOff: [], recLen: [], recType: [] };
  const size = src.size; let pos = 0, rIdx = 0;
  while (pos + 3 <= size) {
    const h = await src.read(pos, 3); const t = h[0], L = u16(h, 1);
    if ((t & 0x80) === 0 || L < 1 || pos + 3 + L > size) { st.bad++; st.badAt = pos; break; }
    if (rIdx >= REC_CAP) { st.capped = true; break; }
    st.recOff.push(pos); st.recLen.push(3 + L); st.recType.push(t);
    await handleRec(src, st, t, pos, L, rIdx); rIdx++; pos += 3 + L;
  }
  return buildObjModel(src, name || st.name, st, size);
}
function buildObjModel(src, name, st, size) {
  const M = { format: 'OMF', fmtName: 'OMF object module (Intel OMF' + (st.segs.some(s => s.use32) ? ', 32-bit segments' : ', 16-bit segments') + ')', sections: [], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), info: [], isObj: true, omf: st, entry: 0, imageBase: 0 };
  const firstCode = st.segs.find(s => s.code) || st.segs[0]; M.bits = firstCode && firstCode.use32 ? 32 : 16; M.archKey = M.bits === 32 ? 'x86_32' : 'x86_16';
  M.mixedBits = st.segs.some(s => s.use32) && st.segs.some(s => !s.use32);
  // sections = segments; image = LEDATA/LIDATA/COMDAT pieces placed at segment bases
  const segMax = new Float64Array(st.segs.length + 2);
  for (let k = 0; k < st.pieces.length; k += 6) { const sg = st.pieces[k]; if (sg > 0 && sg < segMax.length) segMax[sg] = Math.max(segMax[sg], st.pieces[k + 1] + st.pieces[k + 3]); }
  const segBase = new Map(); let total = 0;
  for (let i = 0; i < st.segs.length; i++) {
    const s = st.segs[i]; const idx1 = i + 1; const fsize = Math.min(s.len, segMax[idx1]); const va = segVA(idx1);
    M.sections.push({ name: s.name || 'SEG' + idx1, va, vsize: s.len, off: fsize > 0 ? total : 0, fsize, r: true, w: !s.code, x: s.code, nobits: fsize === 0, alloc: true, type: s.cls || '', seg: idx1, kind: '' });
    if (fsize > 0) { segBase.set(idx1, total); total += Math.ceil(fsize / 16) * 16; }
  }
  const starts = [], lens = [], files = [], kinds = [], blens = [];
  for (let k = 0; k < st.pieces.length; k += 6) { const base = segBase.get(st.pieces[k]); if (base === undefined) continue; starts.push(base + st.pieces[k + 1]); lens.push(st.pieces[k + 3]); files.push(st.pieces[k + 2]); kinds.push(st.pieces[k + 4]); blens.push(st.pieces[k + 5]); }
  const order = starts.map((_, i) => i).sort((a, b) => starts[a] - starts[b] || a - b);
  const pS = Float64Array.from(order.map(i => starts[i])), pL = Float64Array.from(order.map(i => lens[i])), pF = Float64Array.from(order.map(i => files[i])), pK = Uint8Array.from(order.map(i => kinds[i])), pB = Float64Array.from(order.map(i => blens[i]));
  const pre = new Float64Array(pS.length); let mx = 0; for (let i = 0; i < pS.length; i++) { mx = Math.max(mx, pS[i] + pL[i]); pre[i] = mx; }
  const img = new OmfImage(src, pS, pL, pF, pK, pB, pre, total);
  M.S = new Src(duckBlob(img)); M.origSrc = src; M.omfImg = img; M.size = size;
  M.symbols = [];
  for (let k = 0; k < st.syms.length; k += 4) { const kind = st.syms[k]; if (kind === 'PUBDEF' || kind === 'LPUBDEF') { const seg = st.syms[k + 2], off = st.syms[k + 3]; const s = st.segs[seg - 1]; M.symbols.push({ va: seg ? segVA(seg) + off : off, size: 0, name: st.syms[k + 1], f: !!(s && s.code) }); } }
  if (st.start && st.start.target && st.start.target.m === 0) M.entry = segVA(st.start.target.d || 1) + (st.start.disp || 0);
  else { const c = M.sections.find(s => s.x); M.entry = c ? c.va : 0; }
  // fixups as disassembly comments, per segment
  const rel = new Map(); for (const f of st.fix) { const seg = f.seg; if (!rel.has(seg)) rel.set(seg, []); const tgt = targetDesc(f.target, st); rel.get(seg).push({ off: f.off, t: f.self ? 'fixup pc-rel' : 'fixup', name: tgt, add: f.disp || 0, rec: f.rec }); }
  for (const a of rel.values()) a.sort((x, y) => x.off - y.off);
  M.relBySeg = rel; M.relocFor = sec => (sec && sec.seg ? rel.get(sec.seg) || null : null); M.relocTypeName = t => String(t);
  M.fmtDetail = name;
  M.info = [['Format', M.fmtName], ['Module name', name || '(none)'], ['Records', String(st.recType.length) + (st.capped ? ' (list capped)' : '')], ['Architecture', M.bits === 32 ? 'x86 (32-bit code)' : 'x86 (16-bit code)'], ['Translator', st.translator || '(none)'], ['Segments', String(st.segs.length)], ['Groups', String(st.grps.length)], ['Public names', String(st.n.pub)], ['External names', String(st.n.ext)], ['COMDAT records', String(st.n.comdat)], ['Fixups', String(st.fix.length)], ['LEDATA / LIDATA records', st.n.ledata + ' / ' + st.n.lidata], ['Default libraries', st.libs.join(', ') || '(none)'], ['DOSSEG', st.dosseg ? 'Yes' : 'No'], ['Main module', st.mainFlag ? 'Yes' : 'No'], ['Start address', st.start ? (st.start.target.m === 0 ? hex(M.entry) : targetDesc(st.start.target, st)) : '(none)'], ['Size', String(size)]];
  if (M.mixedBits) M.warn = 'This module mixes 16-bit and 32-bit segments. Code is shown in the mode of its first code segment; the Segments tab shows each one.';
  if (st.bad) M.warn = 'Reading stopped at offset ' + hex(st.badAt) + ': the record there is damaged or truncated. Records before it are shown.';
  if (st.capped) M.warn = (M.warn ? M.warn + ' ' : '') + 'The list was capped at ' + REC_CAP.toLocaleString() + ' records.';
  M.nFuncs = 0; M.fcount = 0;
  return M;
}
// ---------- image: lazy view over LEDATA/LIDATA/COMDAT pieces ----------
class OmfImage {
  constructor(src, S, L, F, K, B, pre, size) { this.src = src; this.S = S; this.L = L; this.F = F; this.K = K; this.B = B; this.pre = pre; this.size = size; this.cache = new Map(); }
  async read(off, len) {
    off = Math.max(0, Math.floor(off)); len = Math.max(0, Math.min(len, this.size - off)); const out = new Uint8Array(len); if (!len) return out;
    const end = off + len; let lo = 0, hi = this.pre.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.pre[m] > off) hi = m; else lo = m + 1; }
    for (let j = lo; j < this.S.length && this.S[j] < end; j++) {
      const s = this.S[j], n = this.L[j]; if (s + n <= off) continue; const a = Math.max(s, off), b = Math.min(s + n, end);
      if (this.K[j] === 0) { const bytes = await this.src.read(this.F[j] + (a - s), b - a); out.set(bytes.subarray(0, b - a), a - off); }
      else { const ex = await this.expanded(j); for (let k = a - s; k < b - s && k < ex.length; k++) out[s + k - off] = ex[k]; }
    }
    return out;
  }
  async expanded(j) {
    if (this.cache.has(j)) return this.cache.get(j); const n = this.L[j]; let ex = new Uint8Array(0);
    if (n <= LID_MAX) { const blk = await this.src.read(this.F[j], this.B[j]); ex = new Uint8Array(n); try { lidWalk(blk, 0, this.K[j] === 2, ex, 0, 0); } catch (e) { } }
    this.cache.set(j, ex); if (this.cache.size > 8) this.cache.delete(this.cache.keys().next().value); return ex;
  }
}
function duckBlob(img) {
  return { size: img.size, slice(a, b) {
    a = Math.max(0, a); b = Math.min(img.size, b); const n = Math.max(0, b - a);
    return { size: n, async arrayBuffer() { return (await img.read(a, n)).buffer; },
      stream() { let pos = a; return new ReadableStream({ async pull(c) { if (pos >= a + n) { c.close(); return; } const k = Math.min(1 << 20, a + n - pos); const u = await img.read(pos, k); pos += k; c.enqueue(u); } }); } };
  } };
}
// ---------- library ----------
export async function parseOMFLib(src) {
  const h = await src.read(0, 16); const L = u16(h, 1), page = L + 3, dictOff = u32(h, 3), dictBlocks = u16(h, 7), flags = h[9];
  const end = Math.min(dictOff > 0 ? dictOff : src.size, src.size);
  const M = { format: 'OMF', fmtName: 'OMF library (Intel/Microsoft/Borland object library)', isArchive: true, omfLib: true, sections: [], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), info: [], thin: false,
    members: { off: [], size: [], name: [], date: [], dataOff: [], pub: [], ext: [], n: 0 }, done: false, warn: '', pageSize: page, dictOff, dictBlocks, pageIdx: new Map(), dict: null };
  M.archKey = 'x86_16'; M.bits = 16;
  M.info = [['Format', M.fmtName], ['Architecture', 'x86 (each module has its own 16- or 32-bit code; open a module to see it)'], ['Page size', page + ' bytes'], ['Dictionary', hex(dictOff) + ' (' + dictBlocks + ' blocks of 512 bytes)'], ['Case', flags & 1 ? 'case sensitive' : 'case insensitive (flags bit 0 clear)'], ['Size', String(src.size)], ['Note', 'Modules are listed in file order. Symbols come from the library dictionary.']];
  let pos = page; const mm = M.members;
  M.scan = async function (limitMs = 150) {
    const t0 = performance.now();
    while (pos + 3 <= end) {
      if ((await src.read(pos, 1))[0] === 0) { M.done = true; break; } // zero padding (for example a sparse hole) ends the list quietly
      const r = await walkModule(src, pos, end);
      if (!r) { M.done = true; if (pos < end) M.warn = 'Module list stopped at offset ' + hex(pos) + ': the data there is not an OMF module. Modules before it are listed.'; break; }
      const i = mm.n++; mm.off[i] = pos; mm.dataOff[i] = pos; mm.size[i] = r.end - pos; mm.name[i] = r.name; mm.date[i] = 0; mm.pub[i] = r.pub; mm.ext[i] = r.ext; M.pageIdx.set(pos / page, i);
      pos = Math.ceil(r.end / page) * page;
      if (performance.now() - t0 > limitMs) return false;
    }
    M.done = true; return true;
  };
  return M;
}
// Walks one module from its first record until MODEND; returns {end, name, pub, ext} or null.
async function walkModule(src, pos, end) {
  let p = pos, name = '', pub = 0, ext = 0, first = true, n = 0;
  while (p + 3 <= end) {
    const h = await src.read(p, 3); const t = h[0], L = u16(h, 1);
    if (first && t !== 0x80 && t !== 0x82) return null;
    if ((t & 0x80) === 0 || L < 1 || p + 3 + L > end) return null;
    if (first) { const b = await src.read(p + 3, Math.min(L - 1, 260)); name = lstr(b, 0)[0]; first = false; }
    else if (t === 0x90 || t === 0x91 || t === 0xb6 || t === 0xb7) { pub += await countPub(src, p, L, t & 1); }
    else if (t === 0x8c || t === 0xb4 || t === 0xb0) { ext += await countNames(src, p, L, t === 0xb0); }
    if (t === 0x8a || t === 0x8b) return { end: p + 3 + L, name, pub, ext };
    p += 3 + L; if (++n > REC_CAP) return null;
  }
  return null;
}
async function countPub(src, pos, L, w) { const b = await src.read(pos + 3, L - 1); let p = 0; const [, p1] = idx(b, 0); const [seg, p2] = idx(b, p1); p = p2; if (seg === 0) p += 2; let c = 0; while (p < b.length) { const [, q] = lstr(b, p); p = q; p += (w ? 4 : 2) + 1; c++; } return c; }
async function countNames(src, pos, L, com) { const b = await src.read(pos + 3, L - 1); let p = 0, c = 0; while (p < b.length) { const [, q] = lstr(b, p); p = q; if (com) { const dt = b[p + 1] | 0; let pp = p + 2; if (dt === 0x61) { const [, a] = num(b, pp); const [, bb] = num(b, a); pp = bb; } else { const [, a] = num(b, pp); pp = a; } p = pp; } else p += 1; c++; if (c > 1e6) break; } return c; }
// Dictionary (public names -> module page). Built on first use; blocks of 512 bytes, 37 buckets of 2 bytes + free pointer, then entries.
async function buildDict(src, M) {
  if (M.dict) return M.dict; const D = { off: [], page: [], len: [], n: 0, bad: 0 };
  for (let k = 0; k < M.dictBlocks && D.n < 2000000; k++) {
    const base = M.dictOff + k * 512; if (base + 512 > src.size) break; const b = await src.read(base, 512); let p = 76;
    while (p < 512) { const L = b[p] | 0; if (L === 0) { p++; continue; } if (p + 3 + L > 512) { D.bad++; break; } const page = u16(b, p + 1 + L); if (page === 0) { D.bad++; break; } D.off.push(base + p + 1); D.len.push(L); D.page.push(page); D.n++; p += 3 + L; if (D.n >= 2000000) break; }
  }
  M.dict = D; return D;
}
// ---------- sniff-based dispatch helpers ----------
export async function omfMemberInfo(src, M, i) { return { kind: 'OMF module', detail: 'public ' + (M.members.pub[i] ?? 0) + ', external ' + (M.members.ext[i] ?? 0) }; }
export function omfSummary(M) { return { omfLib: !!M.omfLib, omfObj: !!M.omf, importLib: !!M.importLib }; }
// ---------- worker requests ----------
function recRow(st, i, src) { return { i, off: st.recOff[i], type: RN(st.recType[i]), t: st.recType[i], len: st.recLen[i] }; }
async function listRows(M, what, from, count, q, src) {
  const st = M.omf; const qq = (q || '').toLowerCase();
  if (what === 'records') { const total = st.recType.length; const rows = []; for (let i = from; i < Math.min(total, from + count); i++) { const r = recRow(st, i); const chk = await checksumOf(src, r.off, r.len); r.chk = chk; rows.push(r); } return { total, rows }; }
  if (what === 'segments') { const rows = st.segs.map((s, i) => ({ i: i + 1, name: s.name || '(unnamed)', cls: s.cls || '-', ov: s.ov || '-', len: s.len, bits: s.use32 ? 32 : 16, align: s.align, combine: s.combine, va: segVA(i + 1), pieces: s.pieces, group: (st.grps.find(g => g.segs.includes(i + 1)) || {}).name || '' })); return { total: rows.length, rows: rows.slice(from, from + count) }; }
  if (what === 'symbols') { const all = []; for (let k = 0; k < st.syms.length && all.length < SYM_CAP; k += 4) { const kind = st.syms[k], nm = st.syms[k + 1]; if (qq && !nm.toLowerCase().includes(qq)) continue; all.push(k); } return { total: all.length, rows: all.slice(from, from + count).map(k => symRow(st, k)), note: all.length >= SYM_CAP ? 'first ' + SYM_CAP.toLocaleString() + ' listed' : '' }; }
  if (what === 'fixups') { const fx = qq ? st.fix.filter(f => (targetDesc(f.target, st) + ' ' + targetDesc(f.frame, st)).toLowerCase().includes(qq)) : st.fix; return { total: fx.length, rows: fx.slice(from, from + count).map(f => ({ rec: f.rec, seg: segNm(st, f.seg), off: hex(f.off, 4), loc: LOC_NAME[f.loc] || 'location ' + f.loc, mode: f.self ? 'self-relative' : 'segment-relative', frame: fixupFrame(f.frame, st), target: targetDesc(f.target, st), disp: f.disp ? hex(f.disp) : '0' })) }; }
  if (what === 'comments') { return { total: st.comments.length, rows: st.comments.slice(from, from + count).map((c, k) => ({ i: from + k, cls: '0x' + c.cls.toString(16).padStart(2, '0'), what: COMENT_CLASS[c.cls] || 'Class 0x' + c.cls.toString(16), text: c.text.slice(0, 160) })) }; }
  if (what === 'dict') { const D = await buildDict(src, M); const rows = []; const total = D.n; const cnt = Math.min(count, total - from); for (let k = from; k < from + cnt; k++) { const nm = cstr(await src.read(D.off[k], D.len[k]), 0, D.len[k]); const mi = M.pageIdx.get(D.page[k]); rows.push({ name: nm, page: D.page[k], module: mi !== undefined ? M.members.name[mi] : '(page ' + D.page[k] + ')' }); } return { total, rows, note: D.bad ? D.bad + ' damaged entries skipped' : '' }; }
  return { total: 0, rows: [] };
}
function segNm(st, seg) { const s = st.segs[seg - 1]; return s ? (s.name || 'seg' + seg) : (seg ? 'seg' + seg : '-'); }
function fixupFrame(fr, st) { if (!fr) return '-'; if (fr.m === 'thread') return 'thread'; if (fr.m === 4) return 'LOCATION (segment of fixup)'; if (fr.m === 5) return 'TARGET'; return targetDesc(fr, st); }
function symRow(st, k) { const kind = st.syms[k], name = st.syms[k + 1], seg = st.syms[k + 2], off = st.syms[k + 3]; if (kind === 'PUBDEF' || kind === 'LPUBDEF' || kind === 'COMDAT') return { kind, name, seg: segNm(st, seg), where: (seg ? hex(segVA(seg) + off) : hex(off)) + '  (' + segNm(st, seg) + ':' + hex(off, 4) + ')', extra: '' }; if (kind === 'COMDEF') return { kind, name, seg: '-', where: '-', extra: 'size ' + off }; return { kind, name, seg: '-', where: '-', extra: '' }; }
async function checksumOf(src, off, len) { if (len > 65536 + 3) return '?'; const u = await src.read(off, len); if (u.length < len) return 'short'; return ALL_REC_CHK(u) ? 'ok' : 'bad'; }
export async function omfHandle(m, W) {
  const M = W.M; const src = M.origSrc;
  if (m.t === 'omfList') { if (M.omfLib) { if (m.what === 'dict') { return { ok: true, ...(await listRows(M, 'dict', m.from | 0, m.count | 0, m.q, src)) }; } return { ok: true, total: 0, rows: [] }; } if (!M.omf) return { ok: false, err: 'Not an OMF module.' }; return { ok: true, ...(await listRows(M, m.what, m.from | 0, m.count | 0, m.q, src)) }; }
  if (m.t === 'omfDebug') { const st = M.omf; const rows = [['CodeView debug records (COMENT class 0xA1, NB0x)', String(st.cv)], ['Borland debug records (COMENT class 0xE9)', String(st.tds)], ['LINNUM records', String(st.n.linnum)], ['TYPDEF records', String(st.n.typdef)], ['Other COMENT records', String(st.comments.length)]]; for (const [t, n] of st.unknown) rows.push(['Unknown record ' + RN(t), String(n)]); return { ok: true, rows }; }
  return null;
}
// Main-thread side: extra tab list and builders.
export function extraTabList(sum) {
  if (sum.omfLib) return [['members', 'Modules'], ['omfdict', 'Symbols'], ['hdr', 'Info']];
  if (sum.isArchive && sum.importLib) return [['members', 'Members'], ['implib', 'Imports'], ['asyms', 'Symbols'], ['hdr', 'Info']];
  if (sum.omfObj) return [['dis', 'Disassembly'], ['data', 'Data'], ['omfrec', 'Records'], ['omfseg', 'Segments'], ['omfsym', 'Symbols'], ['omffix', 'Fixups'], ['omfcom', 'Comments'], ['omfdbg', 'Debug'], ['hdr', 'Info']];
  return null;
}
const EXTRA_KEYS = new Set(['omfdict', 'implib', 'omfrec', 'omfseg', 'omfsym', 'omffix', 'omfcom', 'omfdbg']);
export const isExtraTab = k => EXTRA_KEYS.has(k);
export function extraBuild(key, p, ctx) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  if (key === 'implib') return buildImplibTab(p, ctx);
  if (key === 'omfdbg') { p.innerHTML = '<div class="scr"><table><tbody class="dbg"></tbody></table></div>'; ctx.ask('omfDebug', {}).then(r => { p.querySelector('.dbg').innerHTML = r.rows.map(([a, b]) => '<tr><td>' + esc(a) + '</td><td class="mono">' + esc(b) + '</td></tr>').join(''); }); return; }
  const cfg = {
    omfrec: { what: 'records', cols: '<span style="width:90px;flex:none">Index</span><span style="width:110px;flex:none">Offset</span><span style="width:140px;flex:none">Type</span><span style="width:90px;flex:none">Length</span><span style="width:90px;flex:none">Checksum</span>', render: r => '<div class="hxe-r"><span style="width:90px;flex:none">' + r.i + '</span><span style="width:110px;flex:none" class="a">' + hex(r.off) + '</span><span style="width:140px;flex:none" class="m">' + esc(r.type) + '</span><span style="width:90px;flex:none">' + r.len + '</span><span style="width:90px;flex:none;color:' + (r.chk === 'ok' ? '#7fb98a' : '#e06c75') + '">' + esc(r.chk) + '</span></div>', filter: false },
    omfseg: { what: 'segments', cols: '<span style="width:60px;flex:none">#</span><span style="width:200px;flex:none">Name</span><span style="width:140px;flex:none">Class</span><span style="width:110px;flex:none">Overlay</span><span style="width:90px;flex:none">Length</span><span style="width:70px;flex:none">USE</span><span style="width:110px;flex:none">Align</span><span style="width:110px;flex:none">Combine</span><span style="width:120px;flex:none">Group</span><span style="flex:1">Address</span>', render: r => '<div class="hxe-r"><span style="width:60px;flex:none">' + r.i + '</span><span style="width:200px;flex:none;overflow:hidden" class="m">' + esc(r.name) + '</span><span style="width:140px;flex:none">' + esc(r.cls) + '</span><span style="width:110px;flex:none">' + esc(r.ov) + '</span><span style="width:90px;flex:none">' + hex(r.len) + '</span><span style="width:70px;flex:none">' + r.bits + '</span><span style="width:110px;flex:none">' + esc(r.align) + '</span><span style="width:110px;flex:none">' + esc(r.combine) + '</span><span style="width:120px;flex:none">' + esc(r.group) + '</span><span class="a" style="flex:1">' + hex(r.va) + '</span></div>', filter: false },
    omfsym: { what: 'symbols', cols: '<span style="width:90px;flex:none">Kind</span><span style="width:320px;flex:none">Name</span><span style="width:140px;flex:none">Segment</span><span style="flex:1">Address / note</span>', render: r => '<div class="hxe-r"><span style="width:90px;flex:none">' + esc(r.kind) + '</span><span style="width:320px;flex:none;overflow:hidden" class="m">' + esc(r.name) + '</span><span style="width:140px;flex:none">' + esc(r.seg) + '</span><span class="c" style="flex:1">' + esc(r.where !== '-' ? r.where : r.extra) + '</span></div>', filter: true },
    omffix: { what: 'fixups', cols: '<span style="width:70px;flex:none">Record</span><span style="width:130px;flex:none">Segment</span><span style="width:100px;flex:none">Location</span><span style="width:170px;flex:none">Size / kind</span><span style="width:130px;flex:none">Mode</span><span style="width:240px;flex:none">Frame</span><span style="width:240px;flex:none">Target</span><span style="flex:1">Displacement</span>', render: r => '<div class="hxe-r"><span style="width:70px;flex:none">' + r.rec + '</span><span style="width:130px;flex:none;overflow:hidden">' + esc(r.seg) + '</span><span style="width:100px;flex:none" class="a">' + esc(r.off) + '</span><span style="width:170px;flex:none;overflow:hidden">' + esc(r.loc) + '</span><span style="width:130px;flex:none">' + esc(r.mode) + '</span><span style="width:240px;flex:none;overflow:hidden">' + esc(r.frame) + '</span><span style="width:240px;flex:none;overflow:hidden" class="m">' + esc(r.target) + '</span><span style="flex:1">' + esc(r.disp) + '</span></div>', filter: true },
    omfcom: { what: 'comments', cols: '<span style="width:70px;flex:none">Class</span><span style="width:300px;flex:none">Meaning</span><span style="flex:1">Text</span>', render: r => '<div class="hxe-r"><span style="width:70px;flex:none">' + esc(r.cls) + '</span><span style="width:300px;flex:none;overflow:hidden">' + esc(r.what) + '</span><span class="c" style="flex:1;overflow:hidden">' + esc(r.text) + '</span></div>', filter: false },
    omfdict: { what: 'dict', cols: '<span style="width:420px;flex:none">Public name</span><span style="width:110px;flex:none">Page</span><span style="flex:1">Defined in module</span>', render: r => '<div class="hxe-r"><span style="width:420px;flex:none;overflow:hidden" class="m">' + esc(r.name) + '</span><span style="width:110px;flex:none">' + r.page + '</span><span class="c" style="flex:1;overflow:hidden">' + esc(r.module) + '</span></div>', filter: true },
  }[key];
  if (!cfg) return;
  p.innerHTML = '<div class="hxe-bar"><span class="chip oc"></span>' + (cfg.filter ? '<input class="oq" placeholder="Filter by name" style="width:220px" aria-label="Filter by name">' : '') + '</div><div class="ol" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>';
  let q = ''; const oc = p.querySelector('.oc'); const holder = p.querySelector('.ol');
  const list = winList(holder, { head: cfg.cols, fetch: async (f, c) => { const r = await ctx.ask('omfList', { what: cfg.what, from: f, count: c, q }); oc.textContent = r.total.toLocaleString() + ' entries' + (r.note ? ' (' + r.note + ')' : ''); return { total: r.total, rows: r.rows }; }, render: cfg.render });
  if (cfg.filter) { let t = 0; p.querySelector('.oq').oninput = e => { clearTimeout(t); t = setTimeout(() => { q = e.target.value.trim(); list.reset(); }, 250); }; }
  return () => list.dispose();
}
