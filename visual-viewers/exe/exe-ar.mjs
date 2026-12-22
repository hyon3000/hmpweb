import { SV, cstr, hex, ts } from './exe-core.mjs?v=eb1f56c6';
const MAG = '!<arch>\n', THIN = '!<thin>\n';
export async function arSniff(src) { const m = await src.read(0, 8); const s = String.fromCharCode(...m); return s === MAG ? 'ar' : s === THIN ? 'thin' : null; }
const num = (u, o, n, radix = 10) => parseInt(cstr(u, o, n).trim() || '0', radix) || 0;
export async function parseAR(src, onProgress) {
  const kind = await arSniff(src); if (!kind) return null;
  const M = { format: 'AR', fmtName: kind === 'thin' ? 'GNU thin archive' : 'ar archive (static library)', sections: [], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), info: [], isArchive: true, thin: kind === 'thin', members: { off: [], size: [], name: [], date: [], dataOff: [], n: 0 }, symIdx: null, done: false };
  M.info = [['Format', M.fmtName], ['Size', String(src.size)]]; if (kind === 'thin') M.info.push(['Note', 'Thin archive: members are stored in other files, so only their names are listed.']);
  let longNames = null, symOff = null, pos = 8; const mm = M.members;
  M.scan = async function (limitMs = 150) {
    const t0 = performance.now();
    while (pos + 60 <= src.size) {
      const h = await src.read(pos, 60); if (h.length < 60 || h[58] !== 0x60 || h[59] !== 0x0a) { M.done = true; M.warn = 'The archive ends unexpectedly or has a damaged member header at ' + hex(pos) + '.'; break; }
      let name = cstr(h, 0, 16).trimEnd(); const date = num(h, 16, 12), size = num(h, 48, 10); let dataOff = pos + 60, dsize = size, special = '';
      if (name === '/' || name === '/SYM64/') special = 'symtab'; else if (name === '//') special = 'longnames';
      else if (/^#1\/\d+$/.test(name)) { const nl = Math.min(parseInt(name.slice(3)), Math.max(0, size)); const nb = await src.read(dataOff, Math.min(nl, 1024)); name = cstr(nb, 0, Math.min(nl, 1024)); dataOff += nl; dsize -= nl; if (/^__\.SYMDEF/.test(name)) special = 'symtab'; }
      else if (/^\/\d+$/.test(name) && longNames) { name = cstr(longNames, parseInt(name.slice(1)), 512); if (name.endsWith('/')) name = name.slice(0, -1); }
      else if (name.endsWith('/')) name = name.slice(0, -1);
      if (special === 'longnames') { longNames = (await src.read(dataOff, Math.min(dsize, 16 << 20))).map(c => c === 10 ? 0 : c); /* '\n' ends a name; bytes stay as they are (TextDecoder 'latin1' is windows-1252) */ }
      else if (special === 'symtab') { if (!M.symTabs) M.symTabs = []; M.symTabs.push({ off: dataOff, size: Math.max(0, Math.min(dsize, src.size - dataOff)), name }); }
      else { const i = mm.n++; mm.off[i] = pos; mm.size[i] = M.thin ? 0 : Math.max(0, dsize); mm.name[i] = name; mm.date[i] = date; mm.dataOff[i] = dataOff; }
      pos = M.thin ? dataOff : dataOff + dsize; if (!M.thin && (pos & 1)) pos++;
      if (performance.now() - t0 > limitMs) { onProgress && onProgress(pos / src.size, mm.n); return false; }
    }
    M.done = true; return true;
  };
  await M.scan(80);
  return M;
}
// Read the first symbol table (GNU/MSVC '/' member, big-endian) as [{name, memberOffset}] page
export async function arSymbols(src, M, from, count) {
  const st = M.symTabs && M.symTabs[0]; if (!st) return { total: 0, rows: [] };
  if (!M.symIndex) { const h = await src.read(st.off, 4); const D = new SV(h.buffer, h.byteOffset); const n = D.getUint32(0, false);
    if (n < 0 || n > 20_000_000 || 4 + n * 4 > st.size) return { total: 0, rows: [] };
    const strStart = st.off + 4 + n * 4; const offs = new Float64Array(n); const nameOff = new Float64Array(n); let p = strStart; const end = st.off + st.size;
    for (let b = 0; b < n; b += 100000) { const c = Math.min(100000, n - b); const u = await src.dv(st.off + 4 + b * 4, c * 4); for (let i = 0; i < c; i++) offs[b + i] = u.getUint32(i * 4, false); }
    let k = 0; while (p < end && k < n) { const blk = await src.read(p, Math.min(1 << 20, end - p)); let s = 0; for (let i = 0; i < blk.length; i++) if (blk[i] === 0) { nameOff[k++] = p + s; s = i + 1; if (k >= n) break; } if (!blk.length) break; p += s || blk.length; }
    M.symIndex = { n: k, offs, nameOff }; }
  const S = M.symIndex; const rows = []; const mm = M.members;
  for (let i = from; i < Math.min(S.n, from + count); i++) { const nb = await src.read(S.nameOff[i], 300); const mo = S.offs[i]; let lo = 0, hi = mm.n - 1, mi = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (mm.off[m] === mo) { mi = m; break; } if (mm.off[m] < mo) lo = m + 1; else hi = m - 1; } rows.push({ name: cstr(nb, 0, 300), member: mi, memberName: mi >= 0 ? mm.name[mi] : hex(mo) }); }
  return { total: S.n, rows };
}
const IMPTYPE = ['CODE', 'DATA', 'CONST'], NAMETYPE = ['ORDINAL', 'NAME', 'NAME_NOPREFIX', 'NAME_UNDECORATE'];
const MACHN = { 0x14c: 'i386', 0x8664: 'x64', 0x1c4: 'ARMNT', 0xaa64: 'ARM64', 0x1c0: 'ARM' };
export async function arMemberInfo(src, M, i) {
  const mm = M.members; const b = await src.read(mm.dataOff[i], Math.min(mm.size[i], 400)); if (M.thin) return { kind: 'external file', detail: '' };
  const D = new SV(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 20 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) return { kind: 'ELF object', detail: 'machine ' + D.getUint16(18, b[5] === 1) };
  if (b.length >= 20 && D.getUint16(0, true) === 0 && D.getUint16(2, true) === 0xffff) { const sym = cstr(b, 20, 200), dll = cstr(b, 20 + sym.length + 1, 200); const w = D.getUint16(18, true); return { kind: 'import', detail: dll + '!' + sym + '  (' + IMPTYPE[w & 3] + ', ' + NAMETYPE[(w >> 2) & 7] + ', ' + (D.getUint16(6, true) === 0xaa64 ? 'ARM64' : MACHN[D.getUint16(6, true)] || '') + ', ' + ((w >> 2 & 7) === 0 ? 'ordinal ' : 'hint ') + D.getUint16(16, true) + ')', imp: { dll, sym } }; }
  const mg = b.length >= 4 ? D.getUint32(0, true) : 0; if (mg === 0xfeedfacf || mg === 0xfeedface) return { kind: 'Mach-O object', detail: '' };
  if (b.length >= 20 && MACHN[D.getUint16(0, true)] && D.getUint16(2, true) < 4000 && (D.getUint16(2, true) > 0)) return { kind: 'COFF object', detail: MACHN[D.getUint16(0, true)] + ', ' + D.getUint16(2, true) + ' sections' };
  if (b.length >= 4 && b[0] === 0x4d && b[1] === 0x5a) return { kind: 'PE image', detail: '' };
  return { kind: 'data', detail: '' };
}
