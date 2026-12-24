// MIT License. Copyright (c) HMP Web contributors.
// MOBI / AZW / AZW3 (KF8) / PalmDOC reader written from the public format descriptions (own code, no third-party library).
//   PalmDB header -> record 0 (PalmDOC header, MOBI header, EXTH) -> text records (PalmDOC LZ77 or HUFF/CDIC) -> HTML.
//   MOBI 6: the text is one HTML stream; it is cut into sections at page breaks and every record is decompressed on demand.
//   KF8 (AZW3): flows (FDST) + skeleton/chunk indexes (SKEL, DIV) rebuild each HTML file; pictures and style sheets are records.
// Only the record list and the section boundaries are kept in memory; sections and pictures are decompressed when shown.
// Books with Amazon / Mobipocket DRM are recognised and refused with a friendly note. DRM is never removed or worked around.
import { BookError } from './zip-reader.mjs?v=657d68d4';
import { decodeText, clean } from './xml-lite.mjs?v=680701cc';
import { buildChapter, stripForSearch } from './sanitize.mjs?v=f87f61d5';

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const L1 = new TextDecoder('latin1');
const SOFT_CUT = 160 * 1024; // the PalmDB record count is a 16-bit field (at most 65535 records), so the record table is always small

// ---- PalmDOC (LZ77) ----
export function palmdocInflate(src) {
  const out = new Uint8Array(Math.max(8192, src.length * 8)); let o = 0, i = 0, buf = out;
  const grow = n => { if (o + n > buf.length) { const nb = new Uint8Array(Math.max(buf.length * 2, o + n)); nb.set(buf.subarray(0, o)); buf = nb; } };
  while (i < src.length) {
    const c = src[i++];
    if (c === 0 || (c >= 9 && c <= 0x7f)) { grow(1); buf[o++] = c; }
    else if (c <= 8) { grow(c); for (let k = 0; k < c && i < src.length; k++) buf[o++] = src[i++]; }
    else if (c >= 0xc0) { grow(2); buf[o++] = 32; buf[o++] = c ^ 0x80; }
    else { const m = (c << 8) | (src[i++] ?? 0), dist = (m >> 3) & 0x7ff, len = (m & 7) + 3; grow(len); if (dist === 0 || dist > o) { o += 0; continue; } for (let k = 0; k < len; k++) { buf[o] = buf[o - dist]; o++; } }
  }
  return buf.subarray(0, o);
}

// ---- HUFF / CDIC ----
function makeHuff(huff, cdics) {
  if (L1.decode(huff.subarray(0, 4)) !== 'HUFF') throw new BookError('corrupt', 'This book uses a damaged text table.');
  const off1 = u32(huff, 8), off2 = u32(huff, 12), dict1 = [], mincode = [0], maxcode = [0];
  for (let i = 0; i < 256; i++) { const v = u32(huff, off1 + i * 4), codelen = v & 0x1f, term = v & 0x80; let mc = v >>> 8; if (!codelen) throw new BookError('corrupt', 'damaged text table'); mc = (mc + 1) * 2 ** (32 - codelen) - 1; dict1.push([codelen, term, mc]); }
  for (let l = 1; l <= 32; l++) { mincode[l] = u32(huff, off2 + (l - 1) * 8) * 2 ** (32 - l); maxcode[l] = (u32(huff, off2 + (l - 1) * 8 + 4) + 1) * 2 ** (32 - l) - 1; }
  const dict = [];
  for (const c of cdics) {
    if (L1.decode(c.subarray(0, 4)) !== 'CDIC') throw new BookError('corrupt', 'damaged text table');
    const phrases = u32(c, 8), bits = u32(c, 12), n = Math.min(2 ** bits, phrases - dict.length);
    for (let i = 0; i < n; i++) { const off = u16(c, 16 + i * 2), blen = u16(c, 16 + off); dict.push({ data: c.subarray(18 + off, 18 + off + (blen & 0x7fff)), done: !!(blen & 0x8000), out: null }); }
  }
  function phrase(r) {
    const e = dict[r]; if (!e) return new Uint8Array(0);
    if (e.out) return e.out;
    if (e.done) return (e.out = e.data);
    e.out = new Uint8Array(0); e.out = unpack(e.data); e.done = true; return e.out;
  }
  function unpack(data, depth = 0) {
    if (depth > 24) return new Uint8Array(0);
    const total = data.length * 8; let p = 0; const parts = []; let len = 0;
    const bit32 = pos => { const b = pos >>> 3, sh = pos & 7; let v = ((data[b] ?? 0) * 2 ** 24 + ((data[b + 1] ?? 0) << 16) + ((data[b + 2] ?? 0) << 8) + (data[b + 3] ?? 0)); if (sh) return Math.floor(v * 2 ** sh % 2 ** 32 + (data[b + 4] ?? 0) / 2 ** (8 - sh)); return v; };
    for (;;) {
      const code = bit32(p); let [codelen, term, mc] = dict1[Math.floor(code / 2 ** 24)];
      if (!term) { while (code < mincode[codelen]) codelen++; mc = maxcode[codelen]; }
      if (p + codelen > total) break;
      p += codelen;
      const r = Math.floor((mc - code) / 2 ** (32 - codelen));
      const e = dict[r]; if (!e) break;
      const piece = e.done ? (e.out ||= e.data) : phraseDeep(r, depth); parts.push(piece); len += piece.length;
    }
    const out = new Uint8Array(len); let o = 0; for (const x of parts) { out.set(x, o); o += x.length; } return out;
  }
  function phraseDeep(r, depth) { const e = dict[r]; if (e.out) return e.out; e.out = new Uint8Array(0); e.out = unpack(e.data, depth + 1); e.done = true; return e.out; }
  return data => unpack(data);
}

// ---- helpers for the index (INDX) records ----
const fwdVarint = (b, p) => { let v = 0, n = 0; for (;;) { const c = b[p + n++]; v = v * 128 + (c & 0x7f); if (c & 0x80 || n > 5 || p + n >= b.length) break; } return [v, n]; };
function readTagx(rec) {
  const hl = u32(rec, 4), tx = hl; if (L1.decode(rec.subarray(tx, tx + 4)) !== 'TAGX') return null;
  const first = u32(rec, tx + 4), cbc = u32(rec, tx + 8), tags = [];
  for (let o = tx + 12; o < tx + first; o += 4) tags.push({ tag: rec[o], per: rec[o + 1], mask: rec[o + 2], end: rec[o + 3] });
  return { tags, cbc };
}
function parseEntry(b, tagx, dec) {
  const ll = b[0], label = dec(b.subarray(1, 1 + ll)); let ci = 0; const cbStart = 1 + ll;
  const plan = [];
  for (const t of tagx.tags) {
    if (t.end === 1) { ci++; continue; }
    const cb = b[cbStart + ci] ?? 0; let value = cb & t.mask; if (!value) continue;
    if (value === t.mask) { if ((t.mask & (t.mask - 1)) !== 0) { plan.push({ t, bytes: -1 }); } else plan.push({ t, count: 1 }); }
    else { let m = t.mask; while (!(m & 1)) { m >>= 1; value >>= 1; } plan.push({ t, count: value }); }
  }
  let p = cbStart + tagx.cbc; const tags = {};
  for (const e of plan) if (e.bytes === -1) { const [v, n] = fwdVarint(b, p); p += n; e.bytes = v; }
  for (const e of plan) {
    const vals = [];
    if (e.count != null) for (let i = 0; i < e.count * e.t.per; i++) { const [v, n] = fwdVarint(b, p); p += n; vals.push(v); }
    else { let used = 0; while (used < e.bytes) { const [v, n] = fwdVarint(b, p); p += n; used += n; vals.push(v); } }
    tags[e.t.tag] = vals;
  }
  return { label, tags };
}
function b32(s) { let v = 0; for (const c of s) { const d = '0123456789ABCDEFGHIJKLMNOPQRSTUV'.indexOf(c.toUpperCase()); if (d < 0) return NaN; v = v * 32 + d; } return v; }
const sniffImage = b => b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 ? 'image/gif' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0x42 && b[1] === 0x4d ? 'image/bmp' : (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) ? 'image/webp' : null;

export async function openMobi(file, { signal } = {}) {
  const slice = async (a, z) => new Uint8Array(await file.slice(a, z).arrayBuffer());
  const h = await slice(0, 78); if (h.length < 78) throw new BookError('corrupt', 'This book file is incomplete.');
  const nrec = u16(h, 76); if (!nrec) throw new BookError('corrupt', 'This book file looks damaged.');
  const list = await slice(78, 78 + nrec * 8); if (list.length < nrec * 8) throw new BookError('corrupt', 'This book file is incomplete.');
  const off = new Float64Array(nrec + 1); for (let i = 0; i < nrec; i++) off[i] = u32(list, i * 8); // 8 bytes per record, no object per record
  off[nrec] = file.size;
  for (let i = 0; i < nrec; i++) if (off[i] > off[i + 1] || off[i] > file.size) throw new BookError('corrupt', 'This book file looks damaged or incomplete.');
  const recAbs = async i => { if (i < 0 || i >= nrec) return new Uint8Array(0); return slice(off[i], off[i + 1]); };
  let base = 0; // KF8 inside a combined file starts after the BOUNDARY record
  let r0 = await recAbs(0);
  if (r0.length < 16) throw new BookError('corrupt', 'This book file looks damaged.');
  const hasMobi = r0.length > 24 && L1.decode(r0.subarray(16, 20)) === 'MOBI';
  // EXTH of the first header (KF8 boundary lives there)
  const readExth = (r, hl, flags) => { const ex = new Map(); if (!(flags & 0x40)) return ex; const o = 16 + hl; if (L1.decode(r.subarray(o, o + 4)) !== 'EXTH') return ex; const cnt = u32(r, o + 8); let p = o + 12; for (let i = 0; i < cnt && p + 8 <= r.length; i++) { const t = u32(r, p), l = u32(r, p + 4); if (l < 8) break; (ex.get(t) || ex.set(t, []).get(t)).push(r.subarray(p + 8, p + l)); p += l; } return ex; };
  let hl = hasMobi ? u32(r0, 20) : 0, exth = hasMobi ? readExth(r0, hl, u32(r0, 128)) : new Map();
  if (hasMobi && exth.has(121)) {
    const bi = u32(exth.get(121)[0], 0);
    if (bi > 0 && bi < nrec) { const k = await recAbs(bi); if (k.length > 24 && L1.decode(k.subarray(16, 20)) === 'MOBI' && u32(k, 36) >= 8) { base = bi; r0 = k; hl = u32(r0, 20); exth = readExth(r0, hl, u32(r0, 128)); } }
  }
  const rec = i => recAbs(base + i), nrecLocal = nrec - base;
  const comp = u16(r0, 0), textLen = u32(r0, 4), textCount = u16(r0, 8), recSize = u16(r0, 10) || 4096, enc = u16(r0, 12);
  if (enc !== 0) throw new BookError('drm', 'This book is protected by DRM and cannot be opened.');
  if (hasMobi && hl >= 0xb8 && u32(r0, 0xa8) !== 0xffffffff && u32(r0, 0xac) > 0) throw new BookError('drm', 'This book is protected by DRM and cannot be opened.');
  if (comp !== 1 && comp !== 2 && comp !== 17480) throw new BookError('unsupported', 'This book uses a compression type that is not supported.');
  if (textCount < 1 || textCount >= nrecLocal) throw new BookError('corrupt', 'This book file looks damaged.');
  const version = hasMobi ? u32(r0, 36) : 0, isKf8 = hasMobi && version >= 8, textEnc = hasMobi ? u32(r0, 28) : 1252;
  const firstImage = hasMobi ? u32(r0, 108) : 0xffffffff, flags40 = hasMobi ? u32(r0, 128) : 0;
  const extraFlags = hasMobi && hl >= 0xe4 && version >= 5 ? u16(r0, 0xf2) : 0;
  const encName = textEnc === 65001 ? 'utf-8' : 'windows-1252';
  const dec = b => { try { return new TextDecoder(encName).decode(b); } catch { return L1.decode(b); } };
  const exthStr = t => { const v = exth.get(t)?.[0]; return v ? new TextDecoder(textEnc === 65001 ? 'utf-8' : 'windows-1252').decode(v) : ''; };
  const exthNum = t => { const v = exth.get(t)?.[0]; return v && v.length >= 4 ? u32(v, 0) : null; };
  let fullName = ''; if (hasMobi) { const fo = u32(r0, 84), fl = u32(r0, 88); if (fo && fl && fo + fl <= r0.length) fullName = dec(r0.subarray(fo, fo + fl)); }
  const meta = { title: clean(exthStr(503) || fullName || file.name.replace(/\.[^.]+$/, '')), author: clean(exth.get(100)?.map(v => dec(v)).join(', ') || ''), language: clean(exthStr(524)), publisher: clean(exthStr(101)), description: clean(exthStr(103)).slice(0, 2000) };

  // ---- decompression of text records, on demand ----
  let huffFn = null;
  if (comp === 17480) {
    const hi = u32(r0, 112), hc = u32(r0, 116); if (!hi || hc < 2) throw new BookError('corrupt', 'This book file looks damaged.');
    huffFn = makeHuff(await rec(hi), await Promise.all(Array.from({ length: hc - 1 }, (_, k) => rec(hi + 1 + k))));
  }
  function trailing(r) {
    let n = 0, fl = extraFlags >> 1;
    for (let bit = 1; fl; bit++, fl >>= 1) if (fl & 1) { let size = r.length - n, v = 0, sh = 0, c; do { c = r[size - 1]; v |= (c & 0x7f) << sh; sh += 7; size--; } while (!(c & 0x80) && sh < 28 && size > 0); n += v; }
    if (extraFlags & 1) { const k = r[r.length - n - 1]; if (k != null) n += (k & 3) + 1; }
    return Math.min(n, r.length);
  }
  const cache = new Map();
  async function textRec(k) {
    if (cache.has(k)) return cache.get(k);
    let r = await rec(1 + k); r = r.subarray(0, r.length - trailing(r));
    const out = comp === 1 ? r : comp === 2 ? palmdocInflate(r) : huffFn(r);
    cache.set(k, out); if (cache.size > 6) cache.delete(cache.keys().next().value);
    return out;
  }
  async function textBytes(a, z) { // the decompressed text between byte offsets a and z
    a = Math.max(0, a); z = Math.min(z, textLen || Infinity); const parts = []; let len = 0;
    for (let k = Math.floor(a / recSize); k < textCount && k * recSize < z; k++) {
      const t = await textRec(k), from = Math.max(a, k * recSize) - k * recSize, to = Math.min(z - k * recSize, t.length);
      if (to > from) { parts.push(t.subarray(from, to)); len += to - from; }
    }
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
  }
  const totalText = textLen || textCount * recSize;

  // ---- images ----
  const urls = new Set();
  async function imageBlob(i) { const r = await rec(i); const t = sniffImage(r); return t ? new Blob([r], { type: t }) : null; }
  async function imgUrl(i, mine) { if (!(i >= 0 && i < nrecLocal)) return null; const b = await imageBlob(i); if (!b) return null; const u = URL.createObjectURL(b); urls.add(u); mine.push(u); return u; }
  async function cover() {
    let idx = firstImage !== 0xffffffff ? firstImage + (exthNum(201) ?? 0) : -1;
    if (idx < 0) return null; let b = await imageBlob(idx); if (!b && firstImage !== 0xffffffff) b = await imageBlob(firstImage); return b;
  }

  const MOBI_CSS = 'p{margin:.4em 0}img{max-width:100%;height:auto}blockquote{margin:1em 2em}';
  // ---- plain PalmDOC text (TEXtREAd) ----
  if (!hasMobi) return plainBook();
  return isKf8 ? await kf8Book() : await mobi6Book();

  function revoker(mine) { return () => { for (const u of mine) { URL.revokeObjectURL(u); urls.delete(u); } }; }
  function wrap(sectionsInfo) { return { kind: 'mobi', meta, rtl: /^(ar|he|fa|ur)/i.test(meta.language), cover, dispose() { for (const u of urls) URL.revokeObjectURL(u); urls.clear(); cache.clear(); }, ...sectionsInfo }; }
  async function toDoc(html) { const d = new DOMParser().parseFromString(html, 'text/html'); return d; }

  // ---------------- PalmDOC plain text ----------------
  async function plainBook() {
    const cut = [0]; let pos = 0;
    while (pos < totalText) { let end = Math.min(totalText, pos + 64 * 1024); if (end < totalText) { const t = await textBytes(end, Math.min(totalText, end + 4096)); const nl = t.indexOf(10); end = nl >= 0 ? end + nl + 1 : end; } cut.push(end); pos = end; }
    const chapters = cut.slice(0, -1).map((_, i) => ({ title: 'Part ' + (i + 1) }));
    const txt = async i => decodeText(await textBytes(cut[i], cut[i + 1]), 'windows-1252');
    const bodyOf = async i => { const t = await txt(i); const d = document.implementation.createHTMLDocument(''); for (const line of t.split(/\r?\n|\r/)) { if (!line.trim()) continue; const p = d.createElement('p'); p.textContent = line; d.body.append(p); } return d.body; };
    return wrap({ chapters, toc: [], async chapter(i) { const b = await bodyOf(i); return { body: b, css: 'p{margin:.5em 0}', nodes: () => [...b.childNodes], revoke() { } }; }, searchBody: bodyOf });
  }

  // ---------------- MOBI 6 ----------------
  async function mobi6Book() {
    const bounds = [0], anchors = new Set(), heads = []; let processedTo = 0, lastCut = 0, carry = '';
    const parseHead = (s, abs, h1, endAbs) => { const t = clean(s.replace(/<[^>]*>/g, ' ')); if (t) heads.push({ off: abs, level: Number(h1), title: dec(new TextEncoder().encode(t)).length ? t : t }); };
    for (let k = 0; k < textCount; k++) {
      signal?.throwIfAborted();
      const t = await textRec(k), s = carry + L1.decode(t), abs0 = k * recSize - carry.length, last = k === textCount - 1, limit = last ? s.length : s.length - 600;
      for (const m of s.matchAll(/<mbp:pagebreak\b[^>]*>/gi)) { const a = abs0 + m.index; if (a >= processedTo && m.index < limit) { const e = a + m[0].length; if (e > bounds.at(-1)) { bounds.push(e); lastCut = e; } } }
      for (const m of s.matchAll(/filepos\s*=\s*["']?(\d+)/gi)) { const a = abs0 + m.index; if (a >= processedTo && m.index < limit && anchors.size < 200000) anchors.add(parseInt(m[1], 10)); }
      for (const m of s.matchAll(/<h([1-3])\b[^>]*>([\s\S]{0,400}?)<\/h\1>/gi)) { const a = abs0 + m.index; if (a >= processedTo && m.index < limit && heads.length < 5000) { const tt = clean(L1.decode(new TextEncoder().encode('')) + m[2].replace(/<[^>]*>/g, ' ')); if (tt) heads.push({ off: a, level: Number(m[1]), raw: m[2] }); } }
      for (const m of s.matchAll(/<\/p>|<\/div>|<br\s*\/?>|<\/h[1-6]>/gi)) { const a = abs0 + m.index + m[0].length; if (a >= processedTo && m.index < limit && a - lastCut > SOFT_CUT) { bounds.push(a); lastCut = a; } }
      processedTo = abs0 + limit; carry = last ? '' : s.slice(-600);
      if (k % 64 === 63) await new Promise(r => setTimeout(r, 0));
    }
    if (bounds.at(-1) < totalText) bounds.push(totalText); else bounds[bounds.length - 1] = totalText;
    // drop empty sections
    const cut = [0]; for (const b of bounds.slice(1)) if (b > cut.at(-1)) cut.push(b);
    const N = cut.length - 1;
    const sectionOf = off => { let lo = 0, hi = N - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cut[mid] <= off) lo = mid; else hi = mid - 1; } return lo; };
    // contents: the NCX index when it can be read, otherwise the headings of the text
    let toc = [];
    try { toc = (await readNcx(rec, r0, nrecLocal, dec)).map(e => ({ title: e.title, depth: e.depth, ch: sectionOf(e.pos ?? 0), frag: e.pos != null ? 'fp' + e.pos : '' })); for (const t of toc) if (t.frag) anchors.add(Number(t.frag.slice(2))); } catch { toc = []; }
    if (!toc.length) toc = heads.map(hd => ({ title: clean(dec(Uint8Array.from(hd.raw.replace(/<[^>]*>/g, ' '), c => c.charCodeAt(0) & 255))), depth: hd.level - 1, ch: sectionOf(hd.off), frag: 'fp' + hd.off })).filter(t => t.title).slice(0, 2000);
    for (const t of toc) if (t.frag) anchors.add(Number(t.frag.slice(2)));
    const sortedAnchors = [...anchors].sort((a, b) => a - b);
    const chapters = Array.from({ length: N }, (_, i) => ({ title: '' }));
    for (const t of toc) if (!chapters[t.ch].title) chapters[t.ch].title = t.title;
    async function html(i) {
      const a = cut[i], z = cut[i + 1], bytes = await textBytes(a, z), pieces = []; let from = 0;
      let lo = 0, hi = sortedAnchors.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sortedAnchors[m] < a) lo = m + 1; else hi = m; }
      for (let j = lo; j < sortedAnchors.length && sortedAnchors[j] < z; j++) { let at = sortedAnchors[j] - a; if (bytes[at] !== 0x3c) { const nx = bytes.indexOf(0x3c, at); if (nx < 0 || nx - at > 80) continue; at = nx; } if (at < from) continue; pieces.push(bytes.subarray(from, at), new TextEncoder().encode('<a id="fp' + (a + at) + '"></a>')); from = at; }
      pieces.push(bytes.subarray(from));
      let len = 0; for (const p of pieces) len += p.length; const all = new Uint8Array(len); let o = 0; for (const p of pieces) { all.set(p, o); o += p.length; }
      return dec(all).replace(/filepos\s*=\s*["']?(\d+)["']?/gi, (m0, n) => 'href="hmpfp:' + parseInt(n, 10) + '"').replace(/<\/?mbp:[^>]*>/gi, '');
    }
    return wrap({
      chapters, toc,
      async chapter(i) {
        const doc = await toDoc(await html(i)), mine = [];
        const ctx = { path: '', cssText: async () => null, resUrl: async () => null,
          imgAttr: (e, jobs) => { const ri = e.getAttribute('recindex'); if (ri != null && firstImage !== 0xffffffff) jobs.push(imgUrl(firstImage + parseInt(ri, 10) - 1, mine).then(u => { if (u) e.setAttribute('src', u); })); },
          linkFor: v => { const m = /^hmpfp:(\d+)$/.exec(v); return m ? { ch: sectionOf(Number(m[1])), frag: 'fp' + m[1] } : null; } };
        const out = await buildChapter(doc, ctx);
        return { body: out.body, css: MOBI_CSS + out.css, nodes: () => [...out.body.childNodes], revoke: revoker(mine) };
      },
      async searchBody(i) { const d = await toDoc(await html(i)); stripForSearch(d.body); return d.body; },
      rawHtml: html, rawBytes: textBytes
    });
  }

  // ---------------- KF8 (AZW3) ----------------
  async function kf8Book() {
    // flows (FDST)
    let fdstRec = u32(r0, 0xc0), fdst = null;
    const tryFdst = async i => { if (!(i > 0 && i < nrecLocal)) return null; const r = await rec(i); return L1.decode(r.subarray(0, 4)) === 'FDST' ? r : null; };
    fdst = await tryFdst(fdstRec);
    for (let i = textCount + 1; !fdst && i < Math.min(nrecLocal, textCount + 4000); i++) fdst = await tryFdst(i);
    const flows = []; if (fdst) { const n = u32(fdst, 8); for (let i = 0; i < n && 12 + i * 8 + 8 <= fdst.length; i++) flows.push([u32(fdst, 12 + i * 8), u32(fdst, 16 + i * 8)]); }
    if (!flows.length) flows.push([0, totalText]);
    // indexes
    const idx = { skel: null, chunk: null, ncx: null };
    const seen = new Set();
    for (let o = 0xe8; o <= 0x110 && o + 4 <= r0.length; o += 4) {
      const ri = u32(r0, o); if (ri === 0xffffffff || ri <= 0 || ri >= nrecLocal || seen.has(ri)) continue; seen.add(ri);
      let r; try { r = await rec(ri); } catch { continue; } if (L1.decode(r.subarray(0, 4)) !== 'INDX') continue;
      try { const ix = await readIndex(rec, ri, nrecLocal, dec); if (!ix.entries.length) continue; const l = ix.entries[0].label; if (/^SKEL/.test(l)) idx.skel = ix; else if (/^\d{4,}$/.test(l)) idx.chunk = ix; else if (!idx.ncx && ix.entries.some(e => e.tags[3])) idx.ncx = ix; } catch { /* an index that cannot be read is skipped */ }
    }
    if (!idx.skel || !idx.chunk) return await kf8Fallback();
    const skels = idx.skel.entries.map(e => ({ chunks: e.tags[1]?.[0] ?? 0, start: e.tags[6]?.[0] ?? 0, len: e.tags[6]?.[1] ?? 0 }));
    const chunks = idx.chunk.entries.map(e => ({ insert: parseInt(e.label, 10), file: e.tags[3]?.[0] ?? 0, seq: e.tags[4]?.[0] ?? 0, start: e.tags[6]?.[0] ?? 0, len: e.tags[6]?.[1] ?? 0 }));
    const firstChunk = []; { let c = 0; for (const s of skels) { firstChunk.push(c); c += s.chunks; } }
    const N = skels.length;
    const flowBytes = async n => { const f = flows[n]; return f ? textBytes(f[0], f[1]) : new Uint8Array(0); };
    async function part(i) {
      const s = skels[i], skeleton = await textBytes(s.start, s.start + s.len); let ptr = s.start + s.len; const pieces = [skeleton]; let extra = 0;
      let out = skeleton;
      for (let j = 0; j < s.chunks; j++) {
        const c = chunks[firstChunk[i] + j]; if (!c) break;
        const chunk = await textBytes(ptr, ptr + c.len); ptr += c.len;
        const ins = Math.min(Math.max(0, c.insert - s.start), out.length);
        const merged = new Uint8Array(out.length + chunk.length); merged.set(out.subarray(0, ins)); merged.set(chunk, ins); merged.set(out.subarray(ins), ins + chunk.length); out = merged;
      }
      return out;
    }
    const fixRefs = text => text
      .replace(/kindle:flow:([0-9A-Va-v]+)(?:\?mime=[^"')\s]*)?/g, (m, n) => 'hmpflow:' + b32(n))
      .replace(/kindle:embed:([0-9A-Va-v]+)(?:\?mime=[^"')\s]*)?/g, (m, n) => 'hmpimg:' + b32(n))
      .replace(/kindle:pos:fid:([0-9A-Va-v]+):off:([0-9A-Va-v]+)/g, (m, f, o) => 'hmppos:' + b32(f) + ':' + b32(o));
    const mkCtx = mine => ({
      path: '', cssText: async href => { const m = /^hmpflow:(\d+)/.exec(href); if (!m) return null; return fixRefs(dec(await flowBytes(Number(m[1])))); },
      resUrl: async href => { const m = /^hmpimg:(\d+)/.exec(href); return m ? imgUrl(firstImage + Number(m[1]) - 1, mine) : null; },
      imgAttr: () => { },
      linkFor: v => { const m = /^hmppos:(\d+):(\d+)/.exec(v); if (!m) return null; const c = chunks[Number(m[1])]; return c ? { ch: Math.min(c.file, N - 1), frag: '' } : null; }
    });
    // contents from the NCX index: [fid, offset] -> file
    const toc = []; if (idx.ncx) { try { const es = idx.ncx.entries, texts = idx.ncx.cncx; for (let i = 0; i < es.length; i++) { const e = es[i], lbl = texts(e.tags[3]?.[0]), pos = e.tags[6]; let d = 0, p = e.tags[4]?.[0]; while (p != null && d < 8) { d++; p = es[p]?.tags[4]?.[0]; } const c = pos ? chunks[pos[0]] : null; if (lbl && c) toc.push({ title: clean(lbl), depth: d, ch: Math.min(c.file, N - 1), frag: '' }); } } catch { toc.length = 0; } }
    const chapters = Array.from({ length: N }, () => ({ title: '' })); for (const t of toc) if (!chapters[t.ch].title) chapters[t.ch].title = t.title;
    const textOfPart = async i => dec(await part(i)).replace(/<\/?mbp:[^>]*>/gi, '');
    return wrap({
      chapters, toc,
      async chapter(i) {
        const mine = [], doc = await toDoc(fixRefs(await textOfPart(i)));
        const out = await buildChapter(doc, mkCtx(mine));
        return { body: out.body, css: MOBI_CSS + out.css, nodes: () => [...out.body.childNodes], revoke: revoker(mine) };
      },
      async searchBody(i) { const d = await toDoc(await textOfPart(i)); stripForSearch(d.body); return d.body; },
      rawHtml: async i => fixRefs(await textOfPart(i)), rawBytes: textBytes
    });
    // KF8 indexes missing or unreadable: show the whole main flow as text so the book is still readable
    async function kf8Fallback() { return plainHtmlBook(); }
  }
  // Last resort for any book whose HTML cannot be rebuilt: the tag-stripped text of the main flow in fixed pieces.
  async function plainHtmlBook() {
    const cut = [0]; for (let p = 0; p < totalText;) { p = Math.min(totalText, p + 96 * 1024); cut.push(p); }
    const N = cut.length - 1, bodyOf = async i => { const t = dec(await textBytes(cut[i], cut[i + 1])).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<(?:br|\/p|\/div|\/h[1-6])\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ''); const d = document.implementation.createHTMLDocument(''); for (const line of t.split(/\n+/)) if (line.trim()) { const p = d.createElement('p'); p.textContent = line.trim(); d.body.append(p); } return d.body; };
    return wrap({ chapters: Array.from({ length: N }, (_, i) => ({ title: 'Part ' + (i + 1) })), toc: [], async chapter(i) { const b = await bodyOf(i); return { body: b, css: MOBI_CSS, nodes: () => [...b.childNodes], revoke() { } }; }, searchBody: bodyOf });
  }
}

// ---- INDX reading ----
async function readIndex(rec, ri, nrec, dec) {
  const head = await rec(ri); if (L1.decode(head.subarray(0, 4)) !== 'INDX') throw new Error('no INDX');
  const tagx = readTagx(head); if (!tagx) throw new Error('no TAGX');
  const nIdx = u32(head, 24), cncxN = u32(head, 52), entries = [];
  for (let i = 1; i <= nIdx; i++) {
    const r = await rec(ri + i); if (L1.decode(r.subarray(0, 4)) !== 'INDX') break;
    const idxt = u32(r, 20), cnt = u32(r, 24), offs = [];
    if (L1.decode(r.subarray(idxt, idxt + 4)) !== 'IDXT') continue;
    for (let k = 0; k < cnt; k++) offs.push(u16(r, idxt + 4 + k * 2)); offs.push(idxt);
    for (let k = 0; k < cnt; k++) { const eb = r.subarray(offs[k], offs[k + 1]); try { entries.push(parseEntry(eb, tagx, b => L1.decode(b))); } catch { /* skip a bad entry */ } }
  }
  const cn = []; for (let i = 0; i < cncxN; i++) cn.push(await rec(ri + nIdx + 1 + i));
  const cncx = off => { if (off == null) return ''; const r = cn[off >> 16]; if (!r) return ''; const p = off & 0xffff; const [len, n] = fwdVarint(r, p); return dec(r.subarray(p + n, p + n + len)); };
  return { entries, cncx };
}
async function readNcx(rec, r0, nrec, dec) {
  const ri = u32(r0, 0xf4); if (ri === 0xffffffff || ri <= 0 || ri >= nrec) return [];
  const ix = await readIndex(rec, ri, nrec, dec), es = ix.entries, out = [];
  for (let i = 0; i < es.length; i++) { const e = es[i], title = ix.cncx(e.tags[3]?.[0]); if (!title) continue; let d = 0, p = e.tags[4]?.[0]; while (p != null && d < 8) { d++; p = es[p]?.tags[4]?.[0]; } out.push({ title: clean(title), depth: d, pos: e.tags[1]?.[0] ?? null }); }
  return out;
}
