// MIT License. Copyright (c) HMP Web contributors.
// Page sources for comic archives: ZIP (CBZ, through zip-reader.mjs), TAR (CBT) and RAR (CBR, stored members only).
// Each returns {entries:[{name,size}], blob(name,type), text(name)}; only headers are read when opening, member data when a page is shown.
// RAR packed with real compression is detected and reported (code 'rar-packed'): no permissively licensed RAR decompressor is bundled.
import { openZipBook, BookError } from './zip-reader.mjs?v=225';
const L1 = new TextDecoder('latin1'), U8 = new TextDecoder('utf-8');
const slice = async (f, a, z) => new Uint8Array(await f.slice(a, z).arrayBuffer());

export async function openZipArchive(file, o) {
  const z = await openZipBook(file, o);
  return { kind: 'zip', entries: z.names.map(n => ({ name: n, size: z.sizeOf(n) })), blob: (n, t) => z.blob(n, t, 200 * 1024 * 1024), bytes: n => z.bytes(n, 8 * 1024 * 1024) };
}

export async function openTarArchive(file, { signal } = {}) {
  const entries = []; let pos = 0, longName = null, paxName = null;
  while (pos + 512 <= file.size && entries.length < 100000) {
    signal?.throwIfAborted();
    const h = await slice(file, pos, pos + 512); if (h.every(b => b === 0)) break;
    const field = (o, n) => { let e = o; while (e < o + n && h[e]) e++; return U8.decode(h.subarray(o, e)); };
    const size = parseInt(field(124, 12).trim() || '0', 8), type = String.fromCharCode(h[156] || 48);
    if (!Number.isFinite(size) || size < 0) throw new BookError('corrupt', 'This archive looks damaged.');
    let name = field(0, 100); if (/^ustar/.test(field(257, 6)) && field(345, 155)) name = field(345, 155) + '/' + name;
    const data = pos + 512;
    if (type === 'L') longName = U8.decode(await slice(file, data, data + Math.min(size, 4096))).replace(/\0+$/, '');
    else if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(U8.decode(await slice(file, data, data + Math.min(size, 65536)))); if (m) paxName = m[1]; }
    else if (type === '0' || type === '\0') { entries.push({ name: (paxName || longName || name).replace(/^\.\//, ''), size, at: data }); longName = paxName = null; }
    else { longName = paxName = null; }
    pos = data + Math.ceil(size / 512) * 512;
  }
  const map = new Map(entries.map(e => [e.name, e]));
  return { kind: 'tar', entries: entries.map(e => ({ name: e.name, size: e.size })), blob: async (n, t) => { const e = map.get(n); if (!e) throw new BookError('missing', 'A page is missing.'); return file.slice(e.at, e.at + e.size, t); }, bytes: async n => { const e = map.get(n); if (!e || e.size > 8e6) throw new BookError('missing', 'A page is missing.'); return slice(file, e.at, e.at + e.size); } };
}

const vint = (b, p) => { let v = 0, sh = 0, n = 0; for (;;) { const c = b[p + n++]; if (c === undefined) throw new Error('short'); v += (c & 0x7f) * 2 ** sh; sh += 7; if (!(c & 0x80)) break; if (n > 9) throw new Error('vint'); } return [v, n]; };
export async function openRarArchive(file, { signal } = {}) {
  const sig = await slice(file, 0, 8); const v5 = sig[6] === 1;
  if (L1.decode(sig.subarray(0, 4)) !== 'Rar!') throw new BookError('corrupt', 'This archive looks damaged.');
  const entries = []; let pos = v5 ? 8 : 7, packed = false;
  const u16 = (b, o) => b[o] | (b[o + 1] << 8), u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  try {
    while (pos + 7 < file.size && entries.length < 100000) {
      signal?.throwIfAborted();
      const b = await slice(file, pos, Math.min(file.size, pos + 4096));
      if (!v5) {
        const type = b[2], flags = u16(b, 3), hsize = u16(b, 5); if (hsize < 7) break;
        let add = 0;
        if (type === 0x74) {
          const pack = u32(b, 7), unp = u32(b, 11), method = b[25], nl = u16(b, 26); let o = 32, hp = 0, hu = 0;
          if (flags & 0x100) { hp = u32(b, o); hu = u32(b, o + 4); o += 8; }
          if (flags & 4) throw new BookError('encrypted', 'This comic is protected with a password.');
          const nameBytes = b.subarray(o, o + nl), z = nameBytes.indexOf(0), name = (z > 0 ? U8.decode(nameBytes.subarray(0, z)) : U8.decode(nameBytes)).replace(/\\/g, '/');
          const dataLen = pack + hp * 4294967296;
          const isDir = (flags & 0xe0) === 0xe0;
          if (!isDir) { if (method !== 0x30) packed = true; entries.push({ name, size: unp + hu * 4294967296, at: pos + hsize, len: dataLen, stored: method === 0x30 }); }
          add = dataLen;
        } else if (type === 0x7b) break; else if (flags & 0x8000) add = u32(b, 7);
        if (type === 0x73 && (flags & 0x80)) throw new BookError('encrypted', 'This comic is protected with a password.');
        pos += hsize + add;
      } else {
        const [hs, n1] = vint(b, 4), [type, n2] = vint(b, 4 + n1), [fl, n3] = vint(b, 4 + n1 + n2);
        let p = 4 + n1 + n2 + n3, extra = 0, data = 0;
        if (fl & 1) { const [v, n] = vint(b, p); extra = v; p += n; }
        if (fl & 2) { const [v, n] = vint(b, p); data = v; p += n; }
        const hdrEnd = pos + 4 + n1 + hs;
        if (type === 4) throw new BookError('encrypted', 'This comic is protected with a password.');
        if (type === 2) {
          const [ff, a1] = vint(b, p); p += a1; const [unp, a2] = vint(b, p); p += a2; const [, a3] = vint(b, p); p += a3;
          if (ff & 2) p += 4; if (ff & 4) p += 4;
          const [ci, a4] = vint(b, p); p += a4; const [, a5] = vint(b, p); p += a5; const [nl, a6] = vint(b, p); p += a6;
          const name = U8.decode(b.subarray(p, p + nl)), method = (ci >> 7) & 7;
          if (!(ff & 1)) { if (method !== 0) packed = true; entries.push({ name, size: unp, at: hdrEnd, len: data, stored: method === 0 }); }
        } else if (type === 5) break;
        pos = hdrEnd + data;
      }
    }
  } catch (e) { if (e instanceof BookError || e?.name === 'AbortError') throw e; if (!entries.length) throw new BookError('corrupt', 'This archive looks damaged.'); }
  const map = new Map(entries.map(e => [e.name, e]));
  const ensure = n => { const e = map.get(n); if (!e) throw new BookError('missing', 'A page is missing.'); if (!e.stored) throw new BookError('rar-packed', 'This comic uses RAR compression.'); return e; };
  return { kind: 'rar', packed, entries: entries.map(e => ({ name: e.name, size: e.size })), blob: async (n, t) => { const e = ensure(n); return file.slice(e.at, e.at + e.len, t); }, bytes: async n => { const e = ensure(n); return slice(file, e.at, e.at + Math.min(e.len, 8e6)); } };
}
