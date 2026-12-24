// MIT License. Copyright (c) HMP Web contributors.
// DjVu container (no DOM): finds the pages of a single-page or bundled multi-page file and decodes one page at a time.
// Only the 16-byte header, the page directory (DIRM) and the page being shown are read, so a book of any size opens at once.
// Written from the public DjVu v3 specification. Pages: bilevel JB2 mask (Sjbz, with shared symbol dictionaries Djbz) and, when
// present, IW44 wavelet images (see djvu-iw44.mjs). A page type that cannot be drawn yet reports `unsupported`.
import { bzzDecode } from './djvu-bzz.mjs';
import { jb2Decode } from './djvu-jb2.mjs';

export class DjvuError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }
const A = (b, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]); return s; };
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const bytes = async (f, a, z) => new Uint8Array(await f.slice(a, Math.min(z, f.size)).arrayBuffer());
const MAX_CHUNK = 256 * 1024 * 1024, MAX_PAGES = 2e6; // MAX_CHUNK: one JB2 stream (Sjbz / Djbz) is decoded from a single buffer. Photo layers are never read.
// DIRM counts pages in 16 bits, so MAX_PAGES only matters for files without a directory (their FORMs are then listed one by one).

// chunks of one FORM body: [{id, at, size}] (at = offset of the data inside `b`)
function chunksOf(b, from = 12) {
  const out = []; let p = from;
  while (p + 8 <= b.length) { const id = A(b, p, 4), size = u32(b, p + 4); if (p + 8 + size > b.length + 1) break; out.push({ id, at: p + 8, size: Math.min(size, b.length - p - 8) }); p += 8 + size + (size & 1); }
  return out;
}

// Chunk headers of one FORM, read through a sliding 64 KiB window of the file: [{id, at, size}] with ABSOLUTE offsets.
async function scanChunks(file, from, end, signal) {
  const out = []; let p = from, base = -1, win = new Uint8Array(0);
  while (p + 8 <= end && out.length < 100000) {
    signal?.throwIfAborted();
    if (base < 0 || p < base || p + 8 > base + win.length) { base = p; win = await bytes(file, p, Math.min(end, p + 65536)); if (win.length < 8) break; }
    const q = p - base, id = A(win, q, 4), size = u32(win, q + 4);
    if (p + 8 + size > end + 1) break;
    out.push({ id, at: p + 8, size: Math.min(size, end - p - 8) }); p += 8 + size + (size & 1);
  }
  return out;
}
const chunkBytes = (file, c) => { if (c.size > MAX_CHUNK) throw new DjvuError('too-big', 'This page is too large to open here.'); return bytes(file, c.at, c.at + c.size); };

export async function openDjvu(file, { signal } = {}) {
  const head = await bytes(file, 0, 16);
  if (A(head, 0, 8) !== 'AT&TFORM' || file.size < 16) throw new DjvuError('corrupt', 'This does not look like a DjVu file.');
  const kind = A(head, 12, 4);
  let pages = [], comps = [], idToComp = new Map();   // pages: [{at, size}], comps: [{at,size,type,id}]
  if (kind === 'DJVU' || kind === 'PM44' || kind === 'BM44') pages.push({ at: 4, size: file.size - 4, single: true });
  else if (kind === 'DJVM') {
    // children of the outer FORM: DIRM first, then the FORMs
    const forms = [];
    let p = 16, dirm = null, dirmDone = false;
    const end = Math.min(file.size, 12 + u32(head, 8));
    while (p + 12 <= end && forms.length < MAX_PAGES) {
      signal?.throwIfAborted();
      const h = await bytes(file, p, p + 12), id = A(h, 0, 4), size = u32(h, 4);
      if (id === 'DIRM' && !dirm) dirm = { at: p + 8, size };
      else if (id === 'FORM') forms.push({ at: p, size: size + 8, type: A(h, 8, 4) });
      // a directory with offsets lets the loop stop early (below)
      if (dirm && !dirmDone) {
        dirmDone = true;
        const d = await bytes(file, dirm.at, dirm.at + Math.min(dirm.size, 3 + 4 * 2e6 + 1));
        const bundled = d[0] & 0x80, n = u16(d, 1);
        if (!bundled) throw new DjvuError('indirect', 'This DjVu book is stored as many separate files, so it cannot be opened from one file.');
        if (n > MAX_PAGES) throw new DjvuError('corrupt', 'This DjVu file looks damaged.');
        const offs = []; for (let i = 0; i < n; i++) offs.push(u32(d, 3 + 4 * i));
        let meta;
        try { meta = bzzDecode(d.subarray(3 + 4 * n)); } catch { meta = null; }
        if (meta && meta.length >= 4 * n) {
          const flags = meta.subarray(3 * n, 4 * n); let q = 4 * n; const ids = [];
          for (let i = 0; i < n; i++) {
            const rd = () => { let s = q; while (q < meta.length && meta[q]) q++; const t = new TextDecoder().decode(meta.subarray(s, q)); q++; return t; };
            const id = rd(); if (flags[i] & 0x80) rd(); if (flags[i] & 0x40) rd(); ids.push(id);
          }
          for (let i = 0; i < n; i++) {
            const size = i + 1 < n ? offs[i + 1] - offs[i] : end - offs[i]; // upper bound; the FORM header gives the real size
            comps.push({ at: offs[i], size, type: flags[i] & 0x3f, id: ids[i] }); idToComp.set(ids[i], i);
          }
        }
        if (comps.length) { pages = comps.filter(c => c.type === 1); break; }
      }
      p += 8 + size + (size & 1);
    }
    if (!comps.length) { // no usable directory: every FORM:DJVU is a page, every FORM:DJVI a shared part (found by order)
      pages = forms.filter(f => f.type === 'DJVU'); comps = forms.map(f => ({ at: f.at, size: f.size, type: f.type === 'DJVU' ? 1 : 0, id: '' }));
    }
  } else throw new DjvuError('corrupt', 'This does not look like a DjVu file.');
  if (!pages.length) throw new DjvuError('empty', 'No pages were found in this DjVu file.');

  const dictCache = new Map();
  // The chunks of a component FORM (a page or a shared DJVI part); only the header words are read here.
  async function formChunks(c) {
    const h = await bytes(file, c.at, c.at + 12);
    const size = A(h, 0, 4) === 'FORM' ? u32(h, 4) + 8 : c.size;
    return scanChunks(file, c.at + 12, Math.min(file.size, c.at + size), signal);
  }
  async function dictFor(id, depth) {
    if (depth > 3) return null;
    if (dictCache.has(id)) return dictCache.get(id);
    let ci = idToComp.get(id); if (ci == null) ci = comps.findIndex(c => c.type === 0 || c.type === 'DJVI');
    if (ci == null || ci < 0) return null;
    const ch = await formChunks(comps[ci]), dj = ch.find(c => c.id === 'Djbz');
    let inh = null; const inc = ch.find(c => c.id === 'INCL'); if (inc) inh = await dictFor(A(await bytes(file, inc.at, inc.at + inc.size), 0, inc.size).trim(), depth + 1);
    const d = dj ? jb2Decode(await chunkBytes(file, dj), { shared: inh, dictOnly: true }) : inh;
    dictCache.set(id, d); while (dictCache.size > 4) dictCache.delete(dictCache.keys().next().value);
    return d;
  }
  // One page: {width, height, dpi, mask: {bits (1 = black, top row first)}|{counts, scale, rw, rh} (very large page, reduced)|null, layers: ['BG44', ...], unsupported: string|null}
  // Only the chunks that are drawn (INFO, Djbz, INCL, Sjbz) are read, so a page with big photo layers costs nothing extra.
  async function page(i) {
    const pg = pages[i]; if (!pg) throw new DjvuError('missing', 'That page is missing.');
    const ch = pg.single ? await scanChunks(file, 16, Math.min(file.size, 12 + u32(head, 8)), signal) : await formChunks(pg);
    const info = ch.find(c => c.id === 'INFO');
    let width = 0, height = 0, dpi = 300;
    if (info && info.size >= 10) { const b = await bytes(file, info.at, info.at + 10); width = u16(b, 0); height = u16(b, 2); dpi = (b[6] | (b[7] << 8)) || 300; }
    const layers = ch.map(c => c.id).filter(id => /^(BG44|FG44|BM44|PM44|FGbz|BGjp|FGjp|Smmr)$/.test(id));
    const sj = ch.find(c => c.id === 'Sjbz');
    let mask = null, shared = null;
    if (sj) {
      const dj = ch.find(c => c.id === 'Djbz');
      if (dj) shared = jb2Decode(await chunkBytes(file, dj), { dictOnly: true });
      else { const inc = ch.find(c => c.id === 'INCL'); if (inc) shared = await dictFor(A(await bytes(file, inc.at, inc.at + inc.size), 0, inc.size).trim(), 0); }
      const data = await chunkBytes(file, sj);
      try { mask = jb2Decode(data, { shared }); }
      catch (e) { throw new DjvuError('corrupt', 'This page could not be decoded.'); }
      if (!width) { width = mask.width; height = mask.height; }
    }
    let unsupported = null;
    if (!mask && layers.length) unsupported = 'photo';
    else if (!mask) unsupported = 'empty';
    return { width, height, dpi, mask, layers, unsupported, chunks: ch.map(c => c.id) };
  }
  return { kind, count: pages.length, page, pagesInfo: pages, comps };
}
