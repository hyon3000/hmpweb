// HMP font reader + subsetter (MIT, HMP-written from the public OpenType / TrueType / CFF (Adobe TN 5176) / PDF specs).
// Reads TTF, OTF (CFF) and TTC. Produces PDF-ready CID font subsets that KEEP original glyph numbering
// (unused glyphs are emptied), so page content can be written before the final subset is known.
import { PdfWriter, pdfNum, pdfName, latin1 } from './pdf-writer.mjs';

const tag = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));

export function parseSfnt(bytes, faceIndex = 0) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let base = 0;
  if (tag(dv, 0) === 'ttcf') { const n = dv.getUint32(8); if (faceIndex >= n) faceIndex = 0; base = dv.getUint32(12 + 4 * faceIndex); }
  const ver = dv.getUint32(base);
  if (!(ver === 0x00010000 || tag(dv, base) === 'OTTO' || tag(dv, base) === 'true')) throw new Error('Not a TrueType/OpenType font');
  const nt = dv.getUint16(base + 4), tables = {};
  for (let i = 0; i < nt; i++) { const o = base + 12 + 16 * i; tables[tag(dv, o)] = { off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) }; }
  const f = { bytes, dv, tables, isCFF: !!tables['CFF '] && !tables.glyf };
  if (!tables.head || !tables.maxp || !tables.cmap || !tables.hhea || !tables.hmtx) throw new Error('Font is missing required tables');
  f.unitsPerEm = dv.getUint16(tables.head.off + 18);
  f.locaFmt = dv.getInt16(tables.head.off + 50);
  f.bbox = [dv.getInt16(tables.head.off + 36), dv.getInt16(tables.head.off + 38), dv.getInt16(tables.head.off + 40), dv.getInt16(tables.head.off + 42)];
  f.numGlyphs = dv.getUint16(tables.maxp.off + 4);
  f.ascent = dv.getInt16(tables.hhea.off + 4); f.descent = dv.getInt16(tables.hhea.off + 6);
  f.numHM = dv.getUint16(tables.hhea.off + 34);
  f.fsType = tables['OS/2'] ? dv.getUint16(tables['OS/2'].off + 8) : 0;
  f.capHeight = tables['OS/2'] && dv.getUint16(tables['OS/2'].off) >= 2 && tables['OS/2'].len >= 90 ? dv.getInt16(tables['OS/2'].off + 88) : Math.round(f.ascent * 0.7);
  f.italicAngle = tables.post ? dv.getInt32(tables.post.off + 4) / 65536 : 0;
  f.name = psName(f);
  f.cmapLookup = makeCmap(f);
  return f;
}
function psName(f) {
  try {
    const t = f.tables.name; if (!t) return 'Font';
    const dv = f.dv, count = dv.getUint16(t.off + 2), so = t.off + dv.getUint16(t.off + 4);
    for (let i = 0; i < count; i++) {
      const o = t.off + 6 + 12 * i, pid = dv.getUint16(o), nid = dv.getUint16(o + 6), len = dv.getUint16(o + 8), off = dv.getUint16(o + 10);
      if (nid === 6) { let s = ''; if (pid === 3 || pid === 0) for (let k = 0; k < len; k += 2) s += String.fromCharCode(dv.getUint16(so + off + k)); else for (let k = 0; k < len; k++) s += String.fromCharCode(dv.getUint8(so + off + k)); return s.replace(/[^A-Za-z0-9-]/g, '') || 'Font'; }
    }
  } catch { /* fall through */ }
  return 'Font';
}
function makeCmap(f) {
  const dv = f.dv, t = f.tables.cmap, n = dv.getUint16(t.off + 2);
  let best = null, bestScore = -1;
  for (let i = 0; i < n; i++) {
    const pid = dv.getUint16(t.off + 4 + 8 * i), eid = dv.getUint16(t.off + 6 + 8 * i), off = t.off + dv.getUint32(t.off + 8 + 8 * i), fmt = dv.getUint16(off);
    const score = (pid === 3 && eid === 10 && fmt === 12) ? 4 : (pid === 0 && fmt === 12) ? 3 : (pid === 3 && eid === 1 && fmt === 4) ? 2 : (pid === 0 && fmt === 4) ? 1 : -1;
    if (score > bestScore) { bestScore = score; best = { off, fmt }; }
  }
  if (!best) return () => 0;
  const { off, fmt } = best;
  if (fmt === 12) {
    const ng = dv.getUint32(off + 12);
    return cp => { let lo = 0, hi = ng - 1; while (lo <= hi) { const m = (lo + hi) >> 1, g = off + 16 + 12 * m, s = dv.getUint32(g), e = dv.getUint32(g + 4); if (cp < s) hi = m - 1; else if (cp > e) lo = m + 1; else return (dv.getUint32(g + 8) + cp - s) >>> 0; } return 0; };
  }
  const segX2 = dv.getUint16(off + 6), endO = off + 14, startO = endO + segX2 + 2, deltaO = startO + segX2, rangeO = deltaO + segX2;
  return cp => {
    if (cp > 0xffff) return 0;
    for (let i = 0; i < segX2; i += 2) {
      if (cp <= dv.getUint16(endO + i)) {
        const s = dv.getUint16(startO + i); if (cp < s) return 0;
        const ro = dv.getUint16(rangeO + i), d = dv.getInt16(deltaO + i);
        if (ro === 0) return (cp + d) & 0xffff;
        const g = dv.getUint16(rangeO + i + ro + 2 * (cp - s)); return g ? (g + d) & 0xffff : 0;
      }
    }
    return 0;
  };
}
export const advanceOf = (f, gid) => f.dv.getUint16(f.tables.hmtx.off + 4 * Math.min(gid, f.numHM - 1));

// ---------- TrueType (glyf) subset: keep numbering, empty unused glyphs ----------
function subsetTrueType(f, used) {
  const dv = f.dv, loca = f.tables.loca, glyf = f.tables.glyf, ng = f.numGlyphs;
  const off = g => f.locaFmt ? dv.getUint32(loca.off + 4 * g) : dv.getUint16(loca.off + 2 * g) * 2;
  const keep = new Set([0]); const stack = [...used];
  while (stack.length) {
    const g = stack.pop(); if (keep.has(g) || g >= ng) continue; keep.add(g);
    const s = off(g), e = off(g + 1); if (e - s < 10) continue;
    const o = glyf.off + s;
    if (dv.getInt16(o) < 0) { // composite
      let p = o + 10, flags;
      do { flags = dv.getUint16(p); const cg = dv.getUint16(p + 2); if (!keep.has(cg)) stack.push(cg); p += 4 + (flags & 1 ? 4 : 2); if (flags & 8) p += 2; else if (flags & 0x40) p += 4; else if (flags & 0x80) p += 8; } while (flags & 0x20);
    }
  }
  const sizes = new Uint32Array(ng + 1); let total = 0;
  for (let g = 0; g < ng; g++) { if (keep.has(g)) { const l = off(g + 1) - off(g); sizes[g] = (l + 3) & ~3; } total += sizes[g]; }
  const newGlyf = new Uint8Array(total), newLoca = new DataView(new ArrayBuffer(4 * (ng + 1)));
  let p = 0;
  for (let g = 0; g < ng; g++) { newLoca.setUint32(4 * g, p); if (sizes[g]) { const l = off(g + 1) - off(g); newGlyf.set(f.bytes.subarray(glyf.off + off(g), glyf.off + off(g) + l), p); p += sizes[g]; } }
  newLoca.setUint32(4 * ng, p);
  const out = { glyf: newGlyf, loca: new Uint8Array(newLoca.buffer) };
  const head = f.bytes.slice(f.tables.head.off, f.tables.head.off + f.tables.head.len); const hdv = new DataView(head.buffer);
  hdv.setUint32(8, 0); hdv.setInt16(50, 1); out.head = head;
  for (const t of ['hhea', 'maxp', 'hmtx', 'cvt ', 'fpgm', 'prep']) if (f.tables[t]) out[t] = f.bytes.slice(f.tables[t].off, f.tables[t].off + f.tables[t].len);
  return buildSfnt(out);
}
function buildSfnt(tabs) {
  const names = Object.keys(tabs).sort(); const n = names.length;
  let sr = 1, es = 0; while (sr * 2 <= n) { sr *= 2; es++; }
  let size = 12 + 16 * n; for (const t of names) size += (tabs[t].length + 3) & ~3;
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x00010000); dv.setUint16(4, n); dv.setUint16(6, sr * 16); dv.setUint16(8, es); dv.setUint16(10, n * 16 - sr * 16);
  let o = 12 + 16 * n, i = 0;
  for (const t of names) {
    const d = tabs[t]; let sum = 0; const padded = new Uint8Array((d.length + 3) & ~3); padded.set(d);
    const pv = new DataView(padded.buffer); for (let k = 0; k < padded.length; k += 4) sum = (sum + pv.getUint32(k)) >>> 0;
    for (let k = 0; k < 4; k++) out[12 + 16 * i + k] = t.charCodeAt(k);
    dv.setUint32(12 + 16 * i + 4, sum); dv.setUint32(12 + 16 * i + 8, o); dv.setUint32(12 + 16 * i + 12, d.length);
    out.set(padded, o); o += padded.length; i++;
  }
  return out;
}

// ---------- CFF subset (CID-keyed or name-keyed): replace unused CharStrings by "endchar", keep layout ----------
function cffIndex(b, o) { // returns {count, offSize, dataStart, offsets(fn), end}
  const count = (b[o] << 8) | b[o + 1]; if (!count) return { count: 0, end: o + 2 };
  const os = b[o + 2], offAt = i => { let v = 0; for (let k = 0; k < os; k++) v = v * 256 + b[o + 3 + i * os + k]; return v; };
  const ds = o + 3 + (count + 1) * os - 1;
  return { count, os, ds, off: offAt, end: ds + offAt(count) };
}
function cffDict(b, s, e) {
  const d = new Map(); let ops = [];
  for (let i = s; i < e;) {
    const v = b[i];
    if (v <= 21) { let op = v; i++; if (v === 12) { op = 1200 + b[i]; i++; } d.set(op, ops); ops = []; }
    else if (v === 28) { ops.push(((b[i + 1] << 8) | b[i + 2]) << 16 >> 16); i += 3; }
    else if (v === 29) { ops.push((b[i + 1] << 24) | (b[i + 2] << 16) | (b[i + 3] << 8) | b[i + 4]); i += 5; }
    else if (v === 30) { i++; while (i < e) { const x = b[i++]; if ((x & 15) === 15 || (x >> 4) === 15) break; } ops.push(0); }
    else if (v >= 32 && v <= 246) { ops.push(v - 139); i++; }
    else if (v >= 247 && v <= 250) { ops.push((v - 247) * 256 + b[i + 1] + 108); i += 2; }
    else if (v >= 251 && v <= 254) { ops.push(-(v - 251) * 256 - b[i + 1] - 108); i += 2; }
    else i++;
  }
  return d;
}
function subsetCFF(f, usedGids) {
  const t = f.tables['CFF '], b = f.bytes.subarray(t.off, t.off + t.len), copy = new Uint8Array(b); // copy: independent of source
  const hdr = copy[2], nameI = cffIndex(copy, hdr), topI = cffIndex(copy, nameI.end);
  const top = cffDict(copy, topI.ds + topI.off(0), topI.ds + topI.off(1));
  const csOff = top.get(17)?.[0]; if (!csOff) throw new Error('CFF without CharStrings');
  const cs = cffIndex(copy, csOff), ng = cs.count;
  const sizeOf = g => cs.off(g + 1) - cs.off(g);
  const keep = new Set([0, ...usedGids]);
  let data = 0; for (let g = 0; g < ng; g++) data += keep.has(g) ? sizeOf(g) : 1;
  let os = 1; while (data + 1 >= 2 ** (8 * os)) os++;
  const need = 3 + (ng + 1) * os + data; const have = cs.end - csOff;
  if (need > have) throw new Error('CFF subset did not shrink');
  const out = new Uint8Array(have); out[0] = ng >> 8; out[1] = ng & 255; out[2] = os;
  const put = (i, v) => { for (let k = os - 1; k >= 0; k--) { out[3 + i * os + k] = v & 255; v = Math.floor(v / 256); } };
  let p = 0, q = 3 + (ng + 1) * os; put(0, 1);
  for (let g = 0; g < ng; g++) {
    if (keep.has(g)) { const l = sizeOf(g); out.set(copy.subarray(cs.ds + cs.off(g), cs.ds + cs.off(g) + l), q); q += l; p += l; } else { out[q++] = 14; p += 1; }
    put(g + 1, p + 1);
  }
  copy.set(out, csOff); // padding zeros after the shorter INDEX compress to almost nothing
  // charset: gid -> cid (CID-keyed) so PDF CIDs match the font program
  const cidKeyed = top.has(1230);
  const cidOfGid = new Uint16Array(ng);
  if (cidKeyed) {
    const co = top.get(15)?.[0] ?? 0;
    if (co > 2) { const fmt = copy[co]; let o = co + 1, g = 1;
      if (fmt === 0) for (; g < ng; g++, o += 2) cidOfGid[g] = (copy[o] << 8) | copy[o + 1];
      else while (g < ng) { const first = (copy[o] << 8) | copy[o + 1]; let nl; if (fmt === 1) { nl = copy[o + 2]; o += 3; } else { nl = (copy[o + 2] << 8) | copy[o + 3]; o += 4; } for (let k = 0; k <= nl && g < ng; k++) cidOfGid[g++] = first + k; } }
    else for (let g = 0; g < ng; g++) cidOfGid[g] = g; // predefined charset: identity (not expected for CID fonts)
  } else for (let g = 0; g < ng; g++) cidOfGid[g] = g;
  return { cff: copy, cidKeyed, cidOfGid };
}

// ---------- PDF font object builder ----------
export class CidFontEmbed {
  constructor(fontBytes, { faceIndex = 0, label = 'HMPF' } = {}) {
    this.f = parseSfnt(fontBytes, faceIndex); this.label = label;
    this.used = new Map(); // gid -> {cid, cps:Set}
    this._cff = null; this._cidMap = null;
    if (this.f.fsType & 0x0002) throw new Error('This font does not allow embedding in documents (licence flag). Choose another font.');
    if (this.f.isCFF) { this._cffInfoPromise = null; }
  }
  get embedWarning() { return (this.f.fsType & 0x000c) ? 'The font allows only preview/edit embedding; check its licence before sharing the result.' : ''; }
  has(cp) { return this.f.cmapLookup(cp) > 0; }
  _cidOf(gid) {
    if (!this.f.isCFF) return gid;
    if (!this._cidMap) { const t = this.f.tables['CFF '], b = this.f.bytes.subarray(t.off, t.off + t.len); const r = subsetCFFmap(b); this._cidMap = r; }
    return this._cidMap[gid] ?? gid;
  }
  // returns {cid} or null
  glyph(cp) { const gid = this.f.cmapLookup(cp); if (!gid) return null; let u = this.used.get(gid); if (!u) { u = { cid: this._cidOf(gid), cps: new Set() }; this.used.set(gid, u); } u.cps.add(cp); return u; }
  advance1000(cp) { const g = this.f.cmapLookup(cp); return g ? advanceOf(this.f, g) * 1000 / this.f.unitsPerEm : 0; }
  async write(w, compress, t0Id) {
    const f = this.f, used = [...this.used.keys()];
    let fontFile, ff3 = false, cidKeyedCff = false;
    if (f.isCFF) { const r = subsetCFF(f, used); fontFile = r.cff; ff3 = true; cidKeyedCff = r.cidKeyed; } else fontFile = subsetTrueType(f, used);
    const base = this.label + '+' + f.name.slice(0, 40);
    const ffId = w.alloc(), fdId = w.alloc(), cidId = w.alloc(), tuId = w.alloc();
    if (!t0Id) t0Id = w.alloc();
    if (ff3) await w.stream(ffId, '/Subtype /CIDFontType0C', fontFile, { compress }); else await w.stream(ffId, '/Length1 ' + fontFile.length, fontFile, { compress });
    const sc = 1000 / f.unitsPerEm, r = v => Math.round(v * sc);
    w.obj(fdId, `<< /Type /FontDescriptor /FontName /${base} /Flags 4 /FontBBox [${f.bbox.map(r).join(' ')}] /ItalicAngle ${pdfNum(f.italicAngle)} /Ascent ${r(f.ascent)} /Descent ${r(f.descent)} /CapHeight ${r(f.capHeight)} /StemV 80 /${ff3 ? 'FontFile3' : 'FontFile2'} ${ffId} 0 R >>`);
    const entries = [...this.used.entries()].map(([gid, u]) => [u.cid, Math.round(advanceOf(f, gid) * sc)]).sort((a, b) => a[0] - b[0]);
    let W = '['; for (const [cid, wd] of entries) W += ` ${cid} [${wd}]`; W += ' ]';
    const sub = ff3 ? 'CIDFontType0' : 'CIDFontType2';
    w.obj(cidId, `<< /Type /Font /Subtype /${sub} /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fdId} 0 R /DW 1000 /W ${W}${ff3 ? '' : ' /CIDToGIDMap /Identity'} >>`);
    w.obj(t0Id, `<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [${cidId} 0 R] /ToUnicode ${tuId} 0 R >>`);
    // ToUnicode: one code point per CID (first code point seen)
    let cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n';
    for (let i = 0; i < entries.length; i += 100) {
      const chunk = entries.slice(i, i + 100); cm += chunk.length + ' beginbfchar\n';
      for (const [cid] of chunk) { const u = [...this.used.values()].find(x => x.cid === cid); const cp = [...u.cps][0]; cm += '<' + cid.toString(16).padStart(4, '0') + '> <' + utf16hex(cp) + '>\n'; }
      cm += 'endbfchar\n';
    }
    cm += 'endcmap CMapName currentdict /CMap defineresource pop end end';
    await w.stream(tuId, '', latin1(cm), { compress });
    return t0Id;
  }
}
function utf16hex(cp) { if (cp > 0xffff) { const v = cp - 0x10000; return (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 1023)).toString(16).padStart(4, '0'); } return cp.toString(16).padStart(4, '0'); }
function subsetCFFmap(b) { // gid -> cid only (no copy of charstrings)
  const hdr = b[2], nameI = cffIndex(b, hdr), topI = cffIndex(b, nameI.end), top = cffDict(b, topI.ds + topI.off(0), topI.ds + topI.off(1));
  const ng = cffIndex(b, top.get(17)[0]).count, m = new Uint16Array(ng);
  if (!top.has(1230)) { for (let g = 0; g < ng; g++) m[g] = g; return m; }
  const co = top.get(15)?.[0] ?? 0; const fmt = b[co]; let o = co + 1, g = 1;
  if (fmt === 0) for (; g < ng; g++, o += 2) m[g] = (b[o] << 8) | b[o + 1];
  else while (g < ng) { const first = (b[o] << 8) | b[o + 1]; let nl; if (fmt === 1) { nl = b[o + 2]; o += 3; } else { nl = (b[o + 2] << 8) | b[o + 3]; o += 4; } for (let k = 0; k <= nl && g < ng; k++) m[g++] = first + k; }
  return m;
}
