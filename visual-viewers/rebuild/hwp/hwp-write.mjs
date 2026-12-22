// MIT License. Copyright (c) HMP Web contributors.
// HWP 5 writer for the rebuild editor: Save As .hwp. It PATCHES the source document instead of building a new one: every stream is copied
// byte for byte, except the body sections that contain an edited paragraph (and DocInfo when the edit made a new character shape or font).
// An edited paragraph gets new PARA_TEXT / PARA_CHAR_SHAPE records and an updated PARA_HEADER; its line layout (PARA_LINE_SEG) is left out so
// Hancom Office lays the lines out again (a paragraph with no line segments is valid; Hancom writes such paragraphs itself).
// Controls inside the paragraph (section / column definitions, tables, pictures ...) are kept as they are. Written from the public
// Hancom "HWP 5.0 file format" description.
import {openCfb} from '../../office-region/cfb-range.mjs?v=2bd701e9';
import {inflate} from '../../office-region/flate.mjs?v=7806cbf2';
import {tidyDeflate} from '../../password/deflate-end.mjs';
import {writeCfb} from '../../password/cfb-write.mjs?v=99facb9a';
import {records, HwpError, LIMITS} from './hwp-reader.mjs?v=cafbacba';
import {encodeRecords, packStream} from './hwp-records.mjs';

const EXT = new Set([1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23]);
const TAG = {IDMAP: 0x11, FACE: 0x13, CHAR: 0x15, PARA: 0x42, TEXT: 0x43, CSHAPE: 0x44};
const dv = b => new DataView(b.buffer, b.byteOffset, b.byteLength);

// PARA_TEXT bytes -> tokens {u: its UTF-16 bytes, ch: the character the reader shows for it (or null), kind: 'c' character, 'x' 8-unit control, 'r' paragraph end, 'o' other}
export function tokenize(d) {
  const n = d.length >> 1, toks = [];
  for (let u = 0; u < n;) {
    const c = d[2 * u] | d[2 * u + 1] << 8; let len = 1, ch = null, kind = 'o';
    if (c >= 32) { ch = String.fromCharCode(c); kind = 'c'; }
    else if (c === 10) { ch = '\n'; kind = 'c'; } else if (c === 24) { ch = '-'; kind = 'c'; } else if (c === 30 || c === 31) { ch = ' '; kind = 'c'; }
    else if (c === 13) kind = 'r';
    else if (c === 9) { ch = '\t'; kind = 'c'; len = 8; }
    else if (EXT.has(c) || (c >= 4 && c <= 8) || c === 19 || c === 20) { kind = 'x'; len = 8; }
    len = Math.min(len, n - u);
    toks.push({u: d.subarray(2 * u, 2 * (u + len)), ch, kind}); u += len;
  }
  return toks;
}
const unitsOf = s => { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[2 * i] = c & 255; o[2 * i + 1] = c >> 8; } return o; };
// new characters -> tokens (a tab is the 8-unit inline control; other control characters are dropped)
function newTokens(s) {
  const out = [];
  for (const ch of s) {
    if (ch === '\t') { const u = new Uint8Array(16); u[0] = 9; u[14] = 9; out.push({u, ch, kind: 'c'}); }
    else if (ch === '\n') out.push({u: unitsOf('\n'), ch, kind: 'c'});
    else if (ch.charCodeAt(0) >= 32) for (let i = 0; i < ch.length; i++) out.push({u: unitsOf(ch[i]), ch: ch[i], kind: 'c'});
  }
  return out;
}
const csList = recs => { const l = []; for (const r of recs) for (let o = 0; o + 8 <= r.d.length; o += 8) l.push([dv(r.d).getUint32(o, true), dv(r.d).getUint32(o + 4, true)]); return l; };

// -> null when the paragraph is unchanged, else {header, text, cshape, drop:[old records]}
function patchPara(p) {
  const s = p._src; if (!s) return null;
  const toks = s.text ? tokenize(s.text.d) : [], shapes = csList(s.cshape);
  const idx = []; let old = '', pos = 0; const oldCs = [];
  toks.forEach((t, i) => {
    if (t.ch !== null) { idx.push(i); old += t.ch; let id = shapes.length ? shapes[0][1] : 0; for (const [q, c] of shapes) { if (q <= pos) id = c; else break; } oldCs.push(id); }
    pos += t.u.length >> 1;
  });
  let now = ''; const newCs = [];
  for (const r of p.runs) if (typeof r.s === 'string') { now += r.s; for (let i = 0; i < r.s.length; i++) newCs.push(r.cs | 0); }
  if (now === old && newCs.length === oldCs.length && newCs.every((c, i) => c === oldCs[i])) return null;
  let a = 0; const m = Math.min(old.length, now.length);
  while (a < m && old[a] === now[a]) a++;
  let b = 0; while (b < m - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++;
  const firstCh = idx.length ? idx[0] : toks.findIndex(t => t.kind === 'r');
  const ins = a > 0 ? idx[a - 1] + 1 : (firstCh >= 0 ? firstCh : toks.length);
  const gone = new Set(idx.slice(a, old.length - b));
  const out = [];
  toks.forEach((t, i) => { if (i === ins) out.push(...newTokens(now.slice(a, now.length - b))); if (!gone.has(i)) out.push(t); });
  if (ins >= toks.length) out.push(...newTokens(now.slice(a, now.length - b)));
  if (!out.some(t => t.kind === 'r')) out.push({u: unitsOf('\r'), ch: null, kind: 'r'});
  // text bytes and the character shape runs (position in UTF-16 units -> shape id)
  let total = 0; for (const t of out) total += t.u.length >> 1;
  const text = new Uint8Array(total * 2), cs = []; let o = 0, u = 0, ci = 0, last = null, prev = p.cs0 | 0;
  for (const t of out) {
    text.set(t.u, o); o += t.u.length;
    const id = t.ch !== null ? (newCs[ci++] ?? prev) : prev; prev = id;
    if (id !== last) { cs.push(u, id); last = id; }
    u += t.u.length >> 1;
  }
  if (!cs.length) cs.push(0, p.cs0 | 0);
  const csb = new Uint8Array(cs.length * 4), cv = dv(csb); cs.forEach((x, i) => cv.setUint32(4 * i, x, true));
  const h = s.h, hd = h.d.slice(), hv = dv(hd), lvl = h.level;
  hv.setUint32(0, ((total | (hv.getUint32(0, true) & 0x80000000)) >>> 0), true);
  if (hd.length >= 18) { hv.setUint16(12, cs.length / 2, true); hv.setUint16(14, 0, true); hv.setUint16(16, 0, true); }
  return {header: {tag: TAG.PARA, level: lvl, d: hd}, text: {tag: TAG.TEXT, level: lvl + 1, d: text}, cshape: {tag: TAG.CSHAPE, level: lvl + 1, d: csb}, drop: [...(s.text ? [s.text] : []), ...s.cshape, ...s.lineseg, ...s.range]};
}
function* walkParas(sec) {
  const rec = function* (p) { yield p; for (const r of p.runs) if (r.tbl) for (const row of r.tbl.rows) for (const c of row) for (const q of c.paras) yield* rec(q); };
  for (const p of sec.blocks) yield* rec(p);
}
// -> new section record list, or null when nothing in it changed
function patchSection(sec) {
  const edits = new Map(), drop = new Set();
  for (const p of walkParas(sec)) { const e = patchPara(p); if (e) { edits.set(p._src.h, e); for (const r of e.drop) drop.add(r); } }
  if (!edits.size) return null;
  const out = [];
  for (const r of sec._recs) {
    if (drop.has(r)) continue;
    const e = edits.get(r);
    if (e) out.push(e.header, e.text, e.cshape); else out.push(r);
  }
  return out;
}
const bgrOf = c => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || ''); return m ? (parseInt(m[3], 16) << 16 | parseInt(m[2], 16) << 8 | parseInt(m[1], 16)) >>> 0 : 0; };
function newCharShape(model, c) {
  const t = model.charShapes[c.from ?? 0] || model.charShapes[0], d = t._d ? t._d.slice() : new Uint8Array(72), v = dv(d);
  if (c.faces) for (let k = 0; k < 7; k++) v.setUint16(2 * k, c.faces[k] | 0, true);
  v.setInt32(42, c.height | 0, true);
  let attr = v.getUint32(46, true);
  const set = (on, was, bits, val) => { if (!!on !== !!was) attr = on ? ((attr & ~bits) | val) >>> 0 : (attr & ~bits) >>> 0; };
  set(c.italic, t.italic, 1, 1); set(c.bold, t.bold, 2, 2); set(c.underline, t.underline, 3 << 2, 1 << 2); set(c.strike, t.strike, 7 << 18, 1 << 18);
  v.setUint32(46, attr, true);
  if (c.color !== t.color) v.setUint32(52, bgrOf(c.color), true);
  return {tag: TAG.CHAR, level: 1, d};
}
function newFace(name) { const d = new Uint8Array(3 + name.length * 2); d[1] = name.length & 255; d[2] = name.length >> 8; d.set(unitsOf(name), 3); return {tag: TAG.FACE, level: 1, d}; }
function patchDocInfo(model, recs) {
  const o = model._orig, extraCs = model.charShapes.length - o.cs;
  const extraFaces = model.fontLangs && o.faces ? model.fontLangs.map((l, k) => l.slice(o.faces[k])) : null;
  const nFaces = extraFaces ? extraFaces.reduce((n, l) => n + l.length, 0) : 0;
  if (extraCs <= 0 && !nFaces) return null;
  const ends = []; if (extraFaces) { let e = 0; for (const n of o.faces) { e += n; ends.push(e); } }
  const addAfter = new Map(); // index (counting FACE records) -> records to add after that one
  if (nFaces && ends.at(-1) > 0) extraFaces.forEach((l, k) => { if (!l.length) return; const at = Math.max(ends[k] - 1, 0), a = addAfter.get(at) || []; a.push(...l.map(newFace)); addAfter.set(at, a); });
  else if (nFaces) return null;
  const out = []; let seen = 0, lastCs = -1;
  recs.forEach((r, i) => { if (r.tag === TAG.CHAR) lastCs = i; });
  recs.forEach((r, i) => {
    if (r.tag === TAG.IDMAP && r.d.length >= 40) {
      const d = r.d.slice(), v = dv(d);
      if (extraFaces) extraFaces.forEach((l, k) => v.setUint32(4 * (k + 1), v.getUint32(4 * (k + 1), true) + l.length, true));
      v.setUint32(36, v.getUint32(36, true) + Math.max(0, extraCs), true);
      out.push({tag: r.tag, level: r.level, d});
    } else out.push(r);
    if (r.tag === TAG.FACE) { const a = addAfter.get(seen); if (a) out.push(...a); seen++; }
    if (i === lastCs) for (let k = o.cs; k < model.charShapes.length; k++) out.push(newCharShape(model, model.charShapes[k]));
  });
  return out;
}
async function readAll(cfb, e, max) { const parts = []; let n = 0; for await (const c of cfb.bytes(e)) { n += c.length; if (n > max) throw new HwpError('too-big', 'This document is too large to edit here, but you can still read it.'); parts.push(c.slice()); } const o = new Uint8Array(n); let p = 0; for (const x of parts) { o.set(x, p); p += x.length; } return o; }

// model (from hwp-reader.mjs, edited by hwp-rebuild.applyEdits) -> Blob of a normal .hwp
export async function writeHwp(model, {signal} = {}) {
  const file = model._file; if (!file) throw new HwpError('input', 'This document cannot be saved as HWP.');
  const cfb = await openCfb(file, signal), streams = [];
  const walk = async (parent, prefix) => {
    for await (const e of cfb.children(parent)) {
      signal?.throwIfAborted(); const path = prefix + e.name;
      if (e.type === 1) { await walk(e, path + '/'); continue; }
      if (e.type === 2) streams.push({name: path, data: await readAll(cfb, e, LIMITS.maxStream * 2)});
    }
  };
  await walk(cfb.root, '');
  const fh = streams.find(s => s.name === 'FileHeader'); if (!fh) throw new HwpError('format', 'This does not look like an HWP 5 document.');
  const compressed = !!(fh.data[36] & 1), unpack = async d => compressed ? inflate(await tidyDeflate(d), {raw: true, max: LIMITS.maxStream}) : d;
  for (const sec of model.sections) {
    signal?.throwIfAborted();
    const out = patchSection(sec); if (!out) continue;
    const s = streams.find(x => x.name === 'BodyText/' + sec._name); if (!s) throw new HwpError('format', 'HWP body text is missing.');
    s.data = await packStream(encodeRecords(out), compressed, 'none');
  }
  const di = streams.find(s => s.name === 'DocInfo');
  if (di && model._orig) { const out = patchDocInfo(model, records(await unpack(di.data))); if (out) di.data = await packStream(encodeRecords(out), compressed, 'none'); }
  return writeCfb(streams);
}
